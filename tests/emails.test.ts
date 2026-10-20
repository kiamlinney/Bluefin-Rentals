// Emails no other suite sends, so `npm run emails` can show every email the
// site sends (scripts/email-previews.mjs lists any it still can't). Each test
// also checks the email goes to the right person.

import { describe, expect, it } from 'vitest'
import { h, signIn, emailsTo, ADMIN_EMAIL } from './harness'
import { world, paidTrip, paidCharge, bookingRow, CAR, GUEST, ADMIN, GUEST_EMAIL } from './fixtures'
import { HOME_BASE, PICKUP_LOCATIONS } from '../src/lib/pickup'
import { submitContactMessage } from '../src/lib/contact'
import { addAdditionalDriver } from '../src/lib/db'
import { ensureDepositHold, loadCharge, refundCharge } from '../src/lib/payments.server'
import { performVehicleSwap } from '../src/lib/vehicle-swap.server'
import { notifyGuestBookingConfirmed } from '../src/lib/welcome-email'
import { notifyAdminBookingConfirmed } from '../src/lib/booking-email'
import { notifyGuestTripMessage } from '../src/lib/trip-message-email'

const db = () => h.db as any
const NOW = '2026-10-10T17:00:00Z'
const BOOKED = '2026-10-01T15:00:00Z'
const subjects = (to: string) => emailsTo(to).map(e => e.subject)

describe('emails to the owners', () => {
    // Until 2026-10-19 every real one was subject "TEST: …": the send function
    // defaults to the test prefix and this caller never turned it off.
    it('tells the owners a trip is booked, without the test prefix', async () => {
        world(NOW)
        const { booking } = paidTrip({ start: '2026-10-20T15:00:00Z', end: '2026-10-23T15:00:00Z', bookedAt: BOOKED })
        h.db.find('bookings', booking.id)!.admin_notified_at = null
        await notifyAdminBookingConfirmed(db(), booking.id)
        expect(subjects(ADMIN_EMAIL)).toEqual(["Bluefin - Gina's trip with your Jeep Cherokee 2018 is booked!"])
    })

    it('forwards the contact form, with the reply going to the visitor', async () => {
        world(NOW)
        await submitContactMessage({ data: { name: 'Pat Visitor', email: 'pat@example.com', message: 'Do you deliver to Edina?' } })
        expect(subjects(ADMIN_EMAIL)).toEqual(['Contact form: Pat Visitor'])
        expect(emailsTo(ADMIN_EMAIL)[0].text).toContain('Do you deliver to Edina?')
    })

    it('tells the owners when a guest adds a driver', async () => {
        world(NOW)
        const { booking } = paidTrip({ start: '2026-10-20T15:00:00Z', end: '2026-10-23T15:00:00Z', bookedAt: BOOKED })
        signIn(GUEST)
        await addAdditionalDriver({ data: { bookingId: booking.id, fullName: 'Dana Driver', email: 'dana@example.com', dateOfBirth: '1990-04-02' } })
        expect(subjects(ADMIN_EMAIL)).toEqual(['Bluefin - Gina added a driver to their Jeep Cherokee 2018 trip'])
    })
})

describe('emails about money', () => {
    it('tells the guest and the owners when an owner refunds a charge', async () => {
        world(NOW)
        const { booking } = paidTrip({ start: '2026-10-05T15:00:00Z', end: '2026-10-08T15:00:00Z', bookedAt: BOOKED, status: 'completed' })
        const { charge } = paidCharge(booking, 'adjustment', 100)
        await refundCharge(db(), (await loadCharge(db(), charge.id))!, 40, 'Goodwill', { notify: true })
        expect(subjects(GUEST_EMAIL).some(s => s.includes('$40.00'))).toBe(true)
        expect(subjects(ADMIN_EMAIL)).toEqual(['[Bluefin] Refunded $40.00: Damage'])
    })

    it('tells the guest and the owners when the deposit hold is declined', async () => {
        world(NOW)
        const { booking } = paidTrip({ start: '2026-10-11T15:00:00Z', end: '2026-10-14T15:00:00Z', bookedAt: BOOKED })
        h.db.find('bookings', booking.id)!.payment_method_id = 'pm_decline'
        expect((await ensureDepositHold(db(), booking.id)).state).toBe('declined')
        expect(emailsTo(GUEST_EMAIL)).toHaveLength(1)
        expect(subjects(ADMIN_EMAIL)).toEqual(['[Bluefin] Deposit hold declined — Jeep Cherokee 2018'])
    })
})

describe('emails about the trip', () => {
    it('tells the guest when their trip moves to another car', async () => {
        world(NOW)
        const { booking } = paidTrip({ start: '2026-10-20T15:00:00Z', end: '2026-10-23T15:00:00Z', bookedAt: BOOKED })
        const result = await performVehicleSwap(db(), { bookingId: booking.id, toCarId: 7, reason: 'The Jeep needs a new tyre.', adminId: ADMIN })
        expect(result.emailSent).toBe(true)
        expect(bookingRow(booking.id).car_id).toBe(7)
        expect(subjects(GUEST_EMAIL)).toEqual(["Bluefin - Your trip's vehicle has changed to a Toyota Camry 2020"])
    })

    // Each pickup has its own pickup and return wording, so each is sent once
    // here: through the real claim, as confirmation and the sweep send them.
    const PICKUPS = [
        { label: 'home base', stored: HOME_BASE.fullAddress, says: 'parked on the street near the pick up address' },
        ...PICKUP_LOCATIONS.map(l => ({ label: l.subtitle.toLowerCase(), stored: l.bookingLabel, says: l.kind === 'airport' ? 'Terminal 1' : l.bookingLabel })),
        { label: 'delivery', stored: '1600 Grand Avenue, Saint Paul, MN 55105', says: 'We will be delivering' },
    ]

    for (const pickup of PICKUPS) {
        it(`sends the ${pickup.label} pickup, return and thank-you messages`, async () => {
            world('2026-10-23T15:10:00Z')
            h.db.insert('car_secrets', { car_id: CAR, lockbox_code: '4821' })
            const { booking } = paidTrip({ start: '2026-10-20T15:00:00Z', end: '2026-10-24T15:00:00Z', bookedAt: BOOKED })
            const row = h.db.find('bookings', booking.id)!
            row.pickup_location = pickup.stored
            row.guest_notified_at = null

            await notifyGuestBookingConfirmed(db(), booking.id)
            expect(emailsTo(GUEST_EMAIL)[0].text).toContain(pickup.says)

            expect(await notifyGuestTripMessage(db(), booking.id, 'return', new Date('2026-10-23T15:10:00Z'))).toBe(true)

            row.status = 'completed'
            expect(await notifyGuestTripMessage(db(), booking.id, 'post-trip', new Date('2026-10-24T16:00:00Z'))).toBe(true)

            expect(subjects(GUEST_EMAIL)).toEqual([
                'Your Jeep Cherokee 2018 is booked — Bluefin Rentals',
                'Return instructions for your Jeep Cherokee 2018 — Bluefin Rentals',
                'Thanks for your trip — Bluefin Rentals',
            ])
        })
    }
})
