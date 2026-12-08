// The insurance and agreement step after booking (src/lib/trip-requirements.ts):
// the deadline, readiness for every status, the reminders the sweep sends, the
// one email a late booking gets, and an owner canceling under the guest's
// own terms.

import { describe, expect, it } from 'vitest'
import { h, at, signIn, emailsTo, emailSubjects, ADMIN_EMAIL } from './harness'
import { world, paidTrip, unpaidCheckout, pay, readyTrip, bookingRow, GUEST, ADMIN, GUEST_EMAIL, CAR } from './fixtures'
import { Constants } from '../src/lib/database.types'
import {
    currentInsurance,
    requirementsDeadline,
    requirementsNoticesDue,
    tripReadiness,
    REQUIREMENTS_DUE_AFTER_BOOKING_HOURS,
    REQUIREMENTS_DUE_AFTER_BOOKING_FAR_HOURS,
    REQUIREMENTS_DUE_BEFORE_PICKUP_HOURS,
    FAR_PICKUP_DAYS,
} from '../src/lib/trip-requirements'
import { runPaymentsSweep } from '../src/lib/payments.server'
import { cancelBooking, confirmBooking, previewCancellation } from '../src/lib/db'
import { reviewInsurance, signRentalAgreement, submitInsurance } from '../src/lib/trip-documents'
import { SIGNATURE } from './signature'

const HOUR = 3_600_000
const db = () => h.db as any
const iso = (ms: number) => new Date(ms).toISOString()

describe('currentInsurance', () => {
    it('is the newest submission, whatever its status or policy end', () => {
        const old = { id: 'a', created_at: '2026-11-01T00:00:00Z', status: 'verified', policy_end_date: '2027-12-31' }
        const newer = { id: 'b', created_at: '2026-12-01T00:00:00Z', status: 'submitted', policy_end_date: null }
        expect(currentInsurance([old, newer])?.id).toBe('b')
        expect(currentInsurance([newer, old])?.id).toBe('b')
        expect(currentInsurance([])).toBeNull()
        // A tie (a frozen test clock) goes to the later row.
        expect(currentInsurance([old, { ...old, id: 'c' }])?.id).toBe('c')
    })
})

describe('requirementsDeadline', () => {
    const booked = new Date('2026-12-01T12:00:00Z')
    it('is 24 hours after booking for a trip a few days away', () => {
        const start = new Date('2026-12-05T15:00:00Z')
        expect(requirementsDeadline(booked, start).getTime() - booked.getTime()).toBe(REQUIREMENTS_DUE_AFTER_BOOKING_HOURS * HOUR)
    })
    it('is 48 hours after booking once pickup is 7 days or more away', () => {
        const justUnder = new Date(booked.getTime() + FAR_PICKUP_DAYS * 24 * HOUR - 1)
        const exactly = new Date(booked.getTime() + FAR_PICKUP_DAYS * 24 * HOUR)
        const weeks = new Date('2026-12-20T15:00:00Z')
        expect(requirementsDeadline(booked, justUnder).getTime() - booked.getTime()).toBe(REQUIREMENTS_DUE_AFTER_BOOKING_HOURS * HOUR)
        expect(requirementsDeadline(booked, exactly).getTime() - booked.getTime()).toBe(REQUIREMENTS_DUE_AFTER_BOOKING_FAR_HOURS * HOUR)
        expect(requirementsDeadline(booked, weeks).getTime() - booked.getTime()).toBe(REQUIREMENTS_DUE_AFTER_BOOKING_FAR_HOURS * HOUR)
    })
    it('is 12 hours before pickup when that comes sooner', () => {
        const start = new Date(booked.getTime() + 30 * HOUR)
        expect(start.getTime() - requirementsDeadline(booked, start).getTime()).toBe(REQUIREMENTS_DUE_BEFORE_PICKUP_HOURS * HOUR)
    })
    it('is never less than 6 hours after booking while pickup is further off than 12', () => {
        const start = new Date(booked.getTime() + 13 * HOUR)
        expect(requirementsDeadline(booked, start).getTime()).toBe(booked.getTime() + 6 * HOUR)
    })
    it('is pickup itself for a trip booked inside 12 hours', () => {
        const start = new Date(booked.getTime() + 3 * HOUR)
        expect(requirementsDeadline(booked, start)).toEqual(start)
    })
    it('is never after pickup', () => {
        for (let lead = 1; lead < 80; lead++) {
            const start = new Date(booked.getTime() + lead * HOUR)
            expect(requirementsDeadline(booked, start).getTime()).toBeLessThanOrEqual(start.getTime())
            expect(requirementsDeadline(booked, start).getTime()).toBeGreaterThan(booked.getTime())
        }
    })
})

describe('tripReadiness', () => {
    const insurance = { id: 'i1', status: 'verified' }
    it('applies to confirmed trips only, for every status there is', () => {
        for (const status of Constants.public.Enums.booking_status) {
            const r = tripReadiness({ booking: { status, insurance_id: 'i1' }, insurance, renterSigned: true })
            expect(r).toBe(status === 'confirmed' ? 'ready' : 'not-applicable')
        }
    })
    it('needs the insurance this trip points at, not some other submission', () => {
        expect(tripReadiness({ booking: { status: 'confirmed', insurance_id: 'i2' }, insurance, renterSigned: true })).toBe('needs-insurance')
        expect(tripReadiness({ booking: { status: 'confirmed', insurance_id: null }, insurance: null, renterSigned: false })).toBe('needs-insurance')
    })
    it('goes back to needs-insurance on a rejection, and waits on the signature and the review', () => {
        const b = { status: 'confirmed', insurance_id: 'i1' }
        expect(tripReadiness({ booking: b, insurance: { id: 'i1', status: 'rejected' }, renterSigned: true })).toBe('needs-insurance')
        expect(tripReadiness({ booking: b, insurance: { id: 'i1', status: 'submitted' }, renterSigned: false })).toBe('needs-signature')
        expect(tripReadiness({ booking: b, insurance: { id: 'i1', status: 'submitted' }, renterSigned: true })).toBe('verifying')
    })
})

describe('requirementsNoticesDue', () => {
    const booked = Date.parse('2026-12-01T12:00:00Z')
    const trip = (o: Partial<Parameters<typeof requirementsNoticesDue>[0]> = {}) => ({
        // 5 days out: the 24-hour deadline (7+ days gets 48, tested above).
        status: 'confirmed', created_at: iso(booked), start_time: iso(booked + 5 * 24 * HOUR),
        requirements_reminded_at: null, requirements_final_notice_at: null,
        requirements_overdue_alerted_at: null, requirements_pickup_alerted_at: null, ...o,
    })
    it('reminds at 2 hours, finally 6 hours before the deadline, then tells the owners', () => {
        expect(requirementsNoticesDue(trip(), 'needs-insurance', new Date(booked + HOUR))).toEqual([])
        expect(requirementsNoticesDue(trip(), 'needs-insurance', new Date(booked + 2 * HOUR))).toEqual(['first'])
        expect(requirementsNoticesDue(trip({ requirements_reminded_at: 'x' }), 'needs-insurance', new Date(booked + 18 * HOUR))).toEqual(['final'])
        expect(requirementsNoticesDue(trip({ requirements_reminded_at: 'x', requirements_final_notice_at: 'x' }), 'needs-signature', new Date(booked + 24 * HOUR))).toEqual(['overdue'])
    })
    it('sends nothing once the renter has done their part, or for a trip that is not confirmed', () => {
        expect(requirementsNoticesDue(trip(), 'verifying', new Date(booked + 30 * HOUR))).toEqual([])
        expect(requirementsNoticesDue(trip({ status: 'canceled' }), 'needs-insurance', new Date(booked + 30 * HOUR))).toEqual([])
    })
    it('tells the owners 2 hours before a pickup that is not ready, verifying included', () => {
        const start = booked + 5 * 24 * HOUR
        expect(requirementsNoticesDue(trip({ requirements_reminded_at: 'x', requirements_final_notice_at: 'x', requirements_overdue_alerted_at: 'x' }), 'verifying', new Date(start - 2 * HOUR))).toEqual(['pickup'])
        expect(requirementsNoticesDue(trip(), 'ready', new Date(start - HOUR))).toEqual([])
    })
})

describe('the reminders in the payments sweep', () => {
    const BOOKED = '2026-12-01T12:00:00Z'
    // 4 days out, so the deadline is 24 hours after booking.
    const START = '2026-12-05T15:00:00Z'
    const END = '2026-12-07T15:00:00Z'
    const setup = () => {
        world(BOOKED)
        const { booking } = paidTrip({ start: START, end: END, bookedAt: BOOKED })
        return booking
    }
    const guestSubjects = () => emailsTo(GUEST_EMAIL).map(e => e.subject)

    it('sends the first reminder once, even with two sweeps racing', async () => {
        setup()
        at('2026-12-01T14:05:00Z')
        await Promise.all([runPaymentsSweep(db()), runPaymentsSweep(db())])
        await runPaymentsSweep(db())
        expect(guestSubjects()).toEqual(['One step left for your trip — Bluefin'])
    })

    it('tries again on the next run if the email fails', async () => {
        const booking = setup()
        at('2026-12-01T14:05:00Z')
        h.failNextEmails = 1
        const first = await runPaymentsSweep(db())
        expect(first.errors.join()).toMatch(/requirements first/)
        expect(bookingRow(booking.id).requirements_reminded_at).toBeNull()
        await runPaymentsSweep(db())
        expect(guestSubjects()).toHaveLength(1)
    })

    it('sends the last reminder, then alerts the owners at the deadline and before pickup, and stops once it is done', async () => {
        const booking = setup()
        at('2026-12-02T06:30:00Z') // 5.5 hours before the deadline: the final stands in for the first
        await runPaymentsSweep(db())
        expect(guestSubjects()).toEqual([expect.stringMatching(/^Last reminder/)])

        at('2026-12-02T12:05:00Z')
        await runPaymentsSweep(db())
        expect(emailsTo(ADMIN_EMAIL).map(e => e.subject)).toEqual([expect.stringMatching(/Insurance not done/)])

        at('2026-12-05T13:10:00Z')
        await runPaymentsSweep(db())
        expect(emailsTo(ADMIN_EMAIL).at(-1)!.subject).toMatch(/Not ready for pickup in 2h/)
        await runPaymentsSweep(db())
        expect(emailsTo(ADMIN_EMAIL)).toHaveLength(2)
        expect(bookingRow(booking.id).requirements_pickup_alerted_at).not.toBeNull()
    })

    it('says nothing about a trip that is ready', async () => {
        const booking = setup()
        readyTrip(booking)
        at('2026-12-02T13:00:00Z')
        await runPaymentsSweep(db())
        expect(h.emails.filter(e => /reminder|One step|Insurance not done/.test(e.subject))).toEqual([])
    })
})

describe('the emails at booking', () => {
    it('a trip booked inside a day of pickup gets one email: booked, the hold, and the step left, with no code', async () => {
        world('2026-12-04T15:00:00Z')
        h.db.insert('car_secrets', { car_id: CAR, lockbox_code: '4821' })
        const { booking, intent } = unpaidCheckout({ start: '2026-12-05T15:00:00Z', end: '2026-12-07T15:00:00Z', createdAt: '2026-12-04T14:50:00Z' })
        pay(intent.id)
        signIn(GUEST)
        await confirmBooking({ data: { bookingId: booking.id, paymentIntentId: intent.id } })
        expect(h.db.rows('booking_charges').filter(c => c.kind === 'deposit' && c.status === 'authorized')).toHaveLength(1)

        // The sweep and a webhook replay find nothing more to say.
        await runPaymentsSweep(db())
        const toGuest = emailsTo(GUEST_EMAIL)
        expect(toGuest.map(e => e.subject)).toEqual([expect.stringMatching(/is booked/)])
        expect(toGuest[0]!.text).toContain('security hold')
        expect(toGuest[0]!.text).toContain('ONE STEP LEFT')
        expect(toGuest[0]!.text).not.toContain('4821')

        // The code goes out once, with the approval.
        const path = `users/${GUEST}/u/1.pdf`
        h.db.bucket('insurance-documents').set(path, new Uint8Array([1]))
        await submitInsurance({ data: { bookingId: booking.id, company: 'Acme', policyNumber: 'P-1', contactName: null, contactPhone: '800-555-0100', proofKind: 'declarations', paths: [path], authorized: true } })
        await signRentalAgreement({ data: { bookingId: booking.id, name: 'Gina Guest', signature: SIGNATURE, consent: true } })
        signIn(ADMIN)
        await reviewInsurance({ data: { bookingId: booking.id, decision: 'verify', policyEndDate: '2027-06-01' } })
        const withCode = emailsTo(GUEST_EMAIL).filter(e => e.text?.includes('(4821)'))
        expect(withCode.map(e => e.subject)).toEqual([expect.stringMatching(/is ready/)])
    })

    it('a trip booked weeks out gets the step in its welcome email, and the code with the hold once approved', async () => {
        world('2026-12-01T12:00:00Z')
        h.db.insert('car_secrets', { car_id: CAR, lockbox_code: '4821' })
        const { booking, intent } = unpaidCheckout({ start: '2026-12-20T15:00:00Z', end: '2026-12-22T15:00:00Z', createdAt: '2026-12-01T11:50:00Z' })
        pay(intent.id)
        signIn(GUEST)
        await confirmBooking({ data: { bookingId: booking.id, paymentIntentId: intent.id } })
        expect(emailsTo(GUEST_EMAIL)[0]!.text).toContain('ONE STEP LEFT')
        expect(emailsTo(GUEST_EMAIL)[0]!.text).not.toContain('security hold')

        readyTrip(bookingRow(booking.id))
        at('2026-12-19T15:30:00Z')
        await runPaymentsSweep(db())
        const hold = emailsTo(GUEST_EMAIL).find(e => /is ready/.test(e.subject))
        expect(hold?.text).toContain('(4821)')
    })

    it('approval before the hold says the trip is ready and that the code comes with the hold', async () => {
        world('2026-12-01T12:00:00Z')
        h.db.insert('car_secrets', { car_id: CAR, lockbox_code: '4821' })
        const { booking } = paidTrip({ start: '2026-12-20T15:00:00Z', end: '2026-12-22T15:00:00Z', bookedAt: '2026-12-01T12:00:00Z' })
        signIn(GUEST)
        const path = `users/${GUEST}/u/1.pdf`
        h.db.bucket('insurance-documents').set(path, new Uint8Array([1]))
        await submitInsurance({ data: { bookingId: booking.id, company: 'Acme', policyNumber: 'P-1', contactName: null, contactPhone: '800-555-0100', proofKind: 'declarations', paths: [path], authorized: true } })
        await signRentalAgreement({ data: { bookingId: booking.id, name: 'Gina Guest', signature: SIGNATURE, consent: true } })
        signIn(ADMIN)
        await reviewInsurance({ data: { bookingId: booking.id, decision: 'verify', policyEndDate: '2027-06-01' } })

        const ready = emailsTo(GUEST_EMAIL).filter(e => /all set/.test(e.subject))
        expect(ready).toHaveLength(1)
        expect(ready[0]!.text).not.toContain('4821')
        expect(ready[0]!.text).toMatch(/security hold/)
    })

    it('the hold email holds back the code, and says why, while the insurance is outstanding', async () => {
        world('2026-12-01T12:00:00Z')
        h.db.insert('car_secrets', { car_id: CAR, lockbox_code: '4821' })
        paidTrip({ start: '2026-12-20T15:00:00Z', end: '2026-12-22T15:00:00Z', bookedAt: '2026-12-01T12:00:00Z' })
        at('2026-12-19T15:30:00Z')
        await runPaymentsSweep(db())
        const hold = emailsTo(GUEST_EMAIL).find(e => /security hold is placed/.test(e.subject))
        expect(hold?.text).not.toContain('4821')
        expect(hold?.text).toContain("once we've verified your insurance")
    })
})

describe("canceling under the guest's own terms", () => {
    // Non-refundable, booked well before, canceled after the free window: the
    // guest's own cancellation gets nothing back.
    const scenario = async (who: 'guest' | 'admin', terms?: 'guest' | 'business') => {
        world('2026-12-05T12:00:00Z')
        const { booking, intent } = paidTrip({ start: '2026-12-10T15:00:00Z', end: '2026-12-12T15:00:00Z', bookedAt: '2026-12-01T12:00:00Z', rate: 'non-refundable' })
        signIn(who === 'guest' ? GUEST : ADMIN)
        const preview = await previewCancellation({ data: { bookingId: booking.id, terms } })
        await cancelBooking({ data: { bookingId: booking.id, terms } })
        return { preview, refunded: h.stripe.refundedOn(intent.id), row: bookingRow(booking.id) }
    }

    it('refunds exactly what the guest would have got canceling themselves', async () => {
        const guest = await scenario('guest')
        const ours = await scenario('admin', 'guest')
        expect(ours.refunded).toBe(guest.refunded)
        expect(ours.preview.outcome).toEqual(guest.preview.outcome)
        expect(ours.row).toMatchObject({ canceled_by: 'admin', cancellation_terms: 'guest' })
    })

    it('still refunds in full when we cancel for our own reasons', async () => {
        const ours = await scenario('admin', 'business')
        expect(ours.refunded).toBe(Number(ours.row.total_price))
        expect(ours.row.cancellation_terms).toBe('business')
    })

    it('ignores the option from a guest', async () => {
        const guest = await scenario('guest', 'business')
        expect(guest.row.cancellation_terms).toBeNull()
        expect(guest.refunded).toBe(0)
    })

    it('tells the guest it was refunded under the cancellation policy', async () => {
        await scenario('admin', 'guest')
        const email = emailsTo(GUEST_EMAIL).at(-1)!
        expect(email.text).toMatch(/under our cancellation policy/)
        expect(emailSubjects().length).toBeGreaterThan(0)
    })
})
