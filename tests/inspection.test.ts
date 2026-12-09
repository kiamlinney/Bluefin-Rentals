// The owners' pickup and return checks (src/lib/inspection.ts, the rules;
// inspection.server.ts, recording one; inspections.ts, the server functions):
// the odometer rules, miles and overage, the fuel flag, the deposit decision,
// and the agreement versions they produce.

import { describe, expect, it } from 'vitest'
import { h, at, signIn, emailsTo } from './harness'
import { world, paidTrip, depositHold, readyTrip, bookingRow, chargeRow, GUEST, ADMIN, GUEST_EMAIL, CAR } from './fixtures'
import {
    fuelShort,
    inspectionClosedReason,
    inspectionDue,
    inspectionProblem,
    returnFindings,
    PICKUP_CHECK_OPENS_HOURS,
} from '../src/lib/inspection'
import { agreementCloseout, agreementMoney } from '../src/lib/rental-agreement'
import { DEPOSIT_AMOUNT } from '../src/lib/deposit'

const RELEASED = `${agreementMoney(DEPOSIT_AMOUNT)} released`
import { getPickupRecord, getTripInspections, saveTripInspection } from '../src/lib/inspections'
import { createAdjustmentCharge, releaseDepositHold, syncChargeFromIntent } from '../src/lib/payments.server'
import { toChargeRow } from '../src/lib/charges'

const loadedCharge = (id: string) => toChargeRow(chargeRow(id))

const db = () => h.db as any
const START = '2026-12-10T16:00:00Z'
const END = '2026-12-12T16:00:00Z'

describe('inspectionProblem', () => {
    const ok = { carLastOdometer: 40_000, pickupOdometer: null, allowLower: false }
    const pickup = (odometer: number, fuel = 'F') => ({ kind: 'pickup' as const, odometer, fuel, damageNotes: '' })

    it('refuses a pickup reading below the car\'s last one, unless it is a correction', () => {
        expect(inspectionProblem(pickup(39_999), ok)).toMatch(/lower than this car's last reading/)
        expect(inspectionProblem(pickup(39_999), { ...ok, allowLower: true })).toBeNull()
        expect(inspectionProblem(pickup(40_000), ok)).toBeNull()
    })
    it('refuses an empty odometer, which arrives as 0', () => {
        expect(inspectionProblem(pickup(0), { ...ok, carLastOdometer: null })).toMatch(/Enter the odometer/)
        expect(inspectionProblem(pickup(Number('')), { ...ok, carLastOdometer: null })).toMatch(/Enter the odometer/)
    })
    it('refuses a typo, a fraction and a missing fuel level', () => {
        expect(inspectionProblem(pickup(41_000_000), ok)).toMatch(/too high/)
        expect(inspectionProblem(pickup(40_000.5), ok)).toMatch(/whole number/)
        expect(inspectionProblem(pickup(40_100, 'half'), ok)).toMatch(/fuel/)
    })
    it('needs the pickup check, a reading at least as high, and a time for the return', () => {
        const ret = (odometer: number, returnedAt: string | null = END) => ({ kind: 'return' as const, odometer, fuel: 'F', damageNotes: '', returnedAt })
        expect(inspectionProblem(ret(40_500), ok)).toMatch(/pickup check first/)
        expect(inspectionProblem(ret(40_050), { ...ok, pickupOdometer: 40_100 })).toMatch(/lower than the pickup/)
        expect(inspectionProblem(ret(40_500, null), { ...ok, pickupOdometer: 40_100 })).toMatch(/came back/)
        expect(inspectionProblem(ret(40_500), { ...ok, pickupOdometer: 40_100 })).toBeNull()
    })
    it('refuses a corrected pickup reading above the trip\'s return reading', () => {
        expect(inspectionProblem(pickup(40_600), { ...ok, returnOdometer: 40_500 })).toMatch(/higher than this trip's return/)
    })
})

describe('inspectionClosedReason', () => {
    const booking = { status: 'confirmed', start_time: START }
    it(`opens the pickup check ${PICKUP_CHECK_OPENS_HOURS} hours before the trip, and the return once it starts`, () => {
        const before = new Date(Date.parse(START) - (PICKUP_CHECK_OPENS_HOURS * 3_600_000 + 60_000))
        const open = new Date(Date.parse(START) - PICKUP_CHECK_OPENS_HOURS * 3_600_000)
        expect(inspectionClosedReason('pickup', booking, false, before)).toMatch(/opens/)
        expect(inspectionClosedReason('pickup', booking, false, open)).toBeNull()
        expect(inspectionClosedReason('return', booking, true, open)).toMatch(/started/)
        expect(inspectionClosedReason('return', booking, false, new Date(END))).toMatch(/pickup check first/)
        expect(inspectionClosedReason('return', booking, true, new Date(END))).toBeNull()
    })
    it('lets a completed trip be corrected, and nothing else', () => {
        for (const status of ['pending', 'canceled', 'expired', 'failed']) {
            expect(inspectionClosedReason('pickup', { status, start_time: START }, false, new Date(START))).not.toBeNull()
        }
        expect(inspectionClosedReason('return', { status: 'completed', start_time: START }, true, new Date(END))).toBeNull()
    })
})

describe('inspectionDue', () => {
    const rec = { odometer: 40_000 }
    const open = { pickup: null, return: null }
    const midTrip = new Date(Date.parse(START) + 3_600_000)
    it('is due while the pickup check is open and unsaved', () => {
        expect(inspectionDue({ pickup: null, return: null, closed: open }, END, midTrip)).toBe(true)
        expect(inspectionDue({ pickup: null, return: null, closed: { pickup: 'opens later', return: 'x' } }, END, midTrip)).toBe(false)
    })
    it('is not due mid-trip once the pickup is saved, and due again from the end until the return is saved', () => {
        expect(inspectionDue({ pickup: rec, return: null, closed: open }, END, midTrip)).toBe(false)
        expect(inspectionDue({ pickup: rec, return: null, closed: open }, END, new Date(END))).toBe(true)
        expect(inspectionDue({ pickup: rec, return: rec, closed: open }, END, new Date(END))).toBe(false)
    })
})

describe('returnFindings', () => {
    const base = {
        pickupOdometer: 40_000, returnOdometer: 40_700, fuelOut: 'F', fuelIn: 'F', milesIncluded: 600,
        perMileFee: 0.5, unlimitedMileage: false, prepaidRefuel: false, returnedAt: END, tripEnd: END,
    }
    it('works out miles and the overage at the trip\'s rate', () => {
        expect(returnFindings(base)).toEqual({ milesDriven: 700, excessMiles: 100, overageFee: 50, refuelOwed: false, late: false })
    })
    it('charges no overage on unlimited mileage', () => {
        expect(returnFindings({ ...base, unlimitedMileage: true })).toMatchObject({ milesDriven: 700, excessMiles: 0, overageFee: 0 })
    })
    it('flags a refuel only when the tank came back lower and fuel wasn\'t prepaid', () => {
        expect(returnFindings({ ...base, fuelIn: '3/4' }).refuelOwed).toBe(true)
        expect(returnFindings({ ...base, fuelIn: '3/4', prepaidRefuel: true }).refuelOwed).toBe(false)
        expect(fuelShort('1/2', 'F')).toBe(false)
    })
    it('says when the car came back late', () => {
        expect(returnFindings({ ...base, returnedAt: '2026-12-12T16:01:00Z' }).late).toBe(true)
    })
})

describe('agreementCloseout', () => {
    const charge = (o: Record<string, unknown>) => ({
        kind: 'adjustment', category: 'damage', status: 'succeeded', amount: 0, tax_amount: 0, amount_captured: 0,
        amount_refunded: 0, created_at: '2026-12-12T18:00:00Z', settled_at: '2026-12-12T18:00:00Z', ...o,
    }) as any
    it('sorts owners\' charges into the boxes, counts a kept deposit, and shows what is owed', () => {
        const c = agreementCloseout([
            charge({ category: 'mileage', amount: 50, tax_amount: 3.5, amount_captured: 53.5 }),
            charge({ category: 'fuel', amount: 40 }),
            charge({ category: 'damage', amount: 200, status: 'requires_payment', settled_at: null }),
            charge({ kind: 'deposit', category: null, amount: 250, amount_captured: 100, status: 'succeeded' }),
            charge({ category: 'tolls', amount: 10, status: 'failed' }),
        ], { depositWaived: false })
        expect(c).toMatchObject({ excessMilesCharge: 50, gas: 40, otherCharges: 300, tax: 3.5, totalDue: 393.5, owes: 200, deposit: '$100.00 kept', paidInFullAt: null })
    })
    it('reads a released or waived hold, and dates a trip paid in full', () => {
        expect(agreementCloseout([charge({ kind: 'deposit', category: null, amount: 250, status: 'canceled' })], { depositWaived: false }).deposit).toBe('$250.00 released')
        expect(agreementCloseout([], { depositWaived: true }).deposit).toBe('Waived')
        expect(agreementCloseout([charge({ amount: 20, amount_refunded: 5 })], { depositWaived: false })).toMatchObject({ refund: 5, owes: 0, paidInFullAt: '2026-12-12T18:00:00Z' })
    })
})

describe('recording the checks', () => {
    function trip() {
        world('2026-12-09T20:00:00Z')
        const { booking } = paidTrip({ start: START, end: END, bookedAt: '2026-12-01T16:00:00Z' })
        readyTrip(booking)
        signIn(ADMIN)
        return booking
    }
    const save = (bookingId: string, o: Record<string, unknown>) =>
        saveTripInspection({ data: { bookingId, kind: 'pickup', odometer: 40_000, fuel: 'F', damageNotes: '', ...o } as any })
    const versions = (bookingId: string) => h.db.rows('rental_agreements').filter(r => r.booking_id === bookingId && r.role === 'renter')

    it('records both checks, writes miles driven, and adds an amendment and a close-out', async () => {
        const booking = trip()
        await save(booking.id, { damageNotes: 'Scuff, rear bumper' })
        const amendment = versions(booking.id).at(-1)!
        expect(amendment.kind).toBe('amendment')
        expect(amendment.fields.text['Miles Out']).toBe('40,000')
        expect(amendment.fields.checks).toContain('Gas Out F')

        at(END)
        await save(booking.id, { kind: 'return', odometer: 40_720, fuel: '3/4', returnedAt: END })
        expect(bookingRow(booking.id).miles_driven).toBe(720)
        const closeout = versions(booking.id).at(-1)!
        expect(closeout.kind).toBe('closeout')
        expect(closeout.fields.text).toMatchObject({ 'Miles In': '40,720', 'Total Miles': '720' })
        expect(closeout.fields.text['TOTAL DUE']).toBe('$0.00')
    })

    it('corrects a check in place, and moves miles driven with it', async () => {
        const booking = trip()
        await save(booking.id, {})
        at(END)
        await save(booking.id, { kind: 'return', odometer: 40_700, returnedAt: END })
        await save(booking.id, { odometer: 40_100 })
        expect(h.db.rows('trip_inspections').filter(r => r.booking_id === booking.id)).toHaveLength(2)
        expect(bookingRow(booking.id).miles_driven).toBe(600)
    })

    it('refuses the pickup check too early, and a return before the pickup', async () => {
        const booking = trip()
        at('2026-12-07T12:00:00Z')
        await expect(save(booking.id, {})).rejects.toThrow(/opens/)
        at(END)
        await expect(save(booking.id, { kind: 'return', odometer: 40_700, returnedAt: END })).rejects.toThrow(/pickup check first/)
    })

    it('starts the next trip from the car\'s last reading and damage', async () => {
        const first = trip()
        await save(first.id, { damageNotes: 'Chip, windshield' })
        at(END)
        await save(first.id, { kind: 'return', odometer: 40_500, returnedAt: END, damageNotes: 'Chip, windshield\nScratch, driver door' })

        const { booking: next } = paidTrip({ start: '2026-12-14T16:00:00Z', end: '2026-12-15T16:00:00Z', bookedAt: '2026-12-01T16:00:00Z' })
        const view = await getTripInspections({ data: next.id })
        expect(view).toMatchObject({ carLastOdometer: 40_500, knownDamage: 'Chip, windshield\nScratch, driver door' })
        at('2026-12-13T16:00:00Z')
        await expect(save(next.id, { odometer: 40_400 })).rejects.toThrow(/lower than this car's last reading/)
        await save(next.id, { odometer: 40_400, allowLower: true })
    })

    it('"All good" releases the hold once, even pressed twice, and emails the guest once', async () => {
        const booking = trip()
        const { charge } = depositHold(booking)
        await save(booking.id, {})
        at(END)
        const ret = { kind: 'return', odometer: 40_300, returnedAt: END, deposit: 'release' }
        const [a, b] = await Promise.all([save(booking.id, ret), save(booking.id, ret)])
        expect([a.deposit, b.deposit].sort()).toEqual(['no-hold', 'released'])
        expect(chargeRow(charge.id).status).toBe('canceled')
        expect(emailsTo(GUEST_EMAIL).filter(e => /released/i.test(e.subject))).toHaveLength(1)
        // However the two saves interleave, the last close-out shows the release.
        expect(versions(booking.id).filter(v => v.kind === 'closeout').at(-1)!.fields.text['Deposit']).toBe(RELEASED)
    })

    it('"All good" pressed once writes one close-out, showing the hold released', async () => {
        // Until 2026-12-04 a return wrote two, a second apart ("held", then
        // "released"), and the owners' list filled with near-copies.
        const booking = trip()
        depositHold(booking)
        await save(booking.id, {})
        at(END)
        await save(booking.id, { kind: 'return', odometer: 40_300, returnedAt: END, deposit: 'release' })
        expect(versions(booking.id).filter(v => v.kind === 'closeout').map(v => v.fields.text['Deposit']))
            .toEqual([RELEASED])
    })

    it('a return with no hold to decide writes one close-out too, and a correction adds one with the new reading', async () => {
        const booking = trip()
        await save(booking.id, {})
        at(END)
        await save(booking.id, { kind: 'return', odometer: 40_300, returnedAt: END })
        expect(versions(booking.id).filter(v => v.kind === 'closeout')).toHaveLength(1)
        await save(booking.id, { kind: 'return', odometer: 40_350, returnedAt: END })
        const closeouts = versions(booking.id).filter(v => v.kind === 'closeout')
        expect(closeouts).toHaveLength(2)
        expect(JSON.stringify(closeouts.at(-1)!.fields)).toContain('40,350')
    })

    it('updates the close-out when the hold is released later from the deposit section', async () => {
        const booking = trip()
        const { charge } = depositHold(booking)
        await save(booking.id, {})
        at(END)
        await save(booking.id, { kind: 'return', odometer: 40_300, returnedAt: END })
        await releaseDepositHold(db(), loadedCharge(charge.id), { notifyGuest: false })
        expect(versions(booking.id).at(-1)!.fields.text['Deposit']).toBe(RELEASED)
    })

    it('"Keep the hold" keeps it on the card and tells the guest', async () => {
        const booking = trip()
        const { charge } = depositHold(booking)
        await save(booking.id, {})
        at(END)
        const result = await save(booking.id, { kind: 'return', odometer: 40_300, returnedAt: END, deposit: 'keep', damageNotes: 'Dent, rear door' })
        expect(result.deposit).toBe('kept')
        expect(chargeRow(charge.id)).toMatchObject({ status: 'authorized', keep_holding: true })
        expect(emailsTo(GUEST_EMAIL)).toHaveLength(1)
    })

    it('says there is no hold when it was waived', async () => {
        const booking = trip()
        h.db.find('bookings', booking.id)!.deposit_waived_at = '2026-12-01T16:00:00Z'
        await save(booking.id, {})
        at(END)
        const result = await save(booking.id, { kind: 'return', odometer: 40_300, returnedAt: END, deposit: 'release' })
        expect(result.deposit).toBe('no-hold')
        expect(versions(booking.id).at(-1)!.fields.text['Deposit']).toBe('Waived')
    })

    it('adds a close-out version when an owner\'s charge is paid after the return', async () => {
        const booking = trip()
        await save(booking.id, {})
        at(END)
        await save(booking.id, { kind: 'return', odometer: 40_900, returnedAt: END })
        const before = versions(booking.id).length
        await createAdjustmentCharge(db(), { bookingId: booking.id, category: 'mileage', description: '300 miles over', amount: 150, createdBy: ADMIN })
        const last = versions(booking.id).at(-1)!
        expect(versions(booking.id).length).toBe(before + 1)
        expect(last.kind).toBe('closeout')
        expect(last.fields.text['Excess Miles_2']).toBe('$150.00')

        // Syncing the same charge again changes nothing, so no new version.
        const adj = h.db.rows('booking_charges').find(c => c.kind === 'adjustment')!
        await syncChargeFromIntent(db(), h.stripe.intents.get(adj.stripe_payment_intent_id) as any)
        expect(versions(booking.id).length).toBe(before + 1)
    })

    it('is for owners only; the guest sees the pickup record', async () => {
        const booking = trip()
        signIn(GUEST)
        await expect(save(booking.id, {})).rejects.toThrow(/Not authorized/)
        await expect(getTripInspections({ data: booking.id })).rejects.toThrow(/Not authorized/)
        expect(await getPickupRecord({ data: booking.id })).toBeNull()
        signIn(ADMIN)
        await save(booking.id, { damageNotes: 'Scuff, rear bumper' })
        signIn(GUEST)
        expect(await getPickupRecord({ data: booking.id })).toMatchObject({ odometer: 40_000, fuel: 'F', damageNotes: 'Scuff, rear bumper' })
        expect(CAR).toBeDefined()
    })
})
