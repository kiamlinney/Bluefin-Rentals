// Credit cards only (src/lib/card-funding.ts). The card forms refuse debit and
// prepaid cards in the browser; this is the server's half: a card that isn't
// credit never becomes the trip's card on file, so the hold never goes on it.
// All three ways a card reaches a trip are covered: checkout, "Update card",
// and the pay link.

import { describe, expect, it } from 'vitest'
import { h, signIn } from './harness'
import { world, paidTrip, paidCharge, unpaidCheckout, pay, bookingRow, GUEST } from './fixtures'
import { confirmBooking } from '../src/lib/db'
import { ensureDepositHold, finishCardUpdate, loadCharge, refreshCharge } from '../src/lib/payments.server'
import { CREDIT_CARDS_ONLY_MESSAGE, isCreditCard } from '../src/lib/card-funding'

const NOW = '2026-10-10T17:00:00Z'
const SOON_START = '2026-10-11T15:00:00Z'   // inside the deposit window
const SOON_END = '2026-10-14T15:00:00Z'
const BOOKED = '2026-10-01T15:00:00Z'
const db = () => h.db as any
const NOT_CREDIT = ['pm_debit', 'pm_prepaid', 'pm_unknown']

const cardUpdate = (bookingId: string, paymentMethod: string) => ({
    id: 'seti_test',
    status: 'succeeded',
    metadata: { kind: 'card-update', bookingId },
    payment_method: paymentMethod,
    customer: 'cus_test',
}) as any

describe('credit cards only', () => {
    it('passes a card only when Stripe says it is credit', () => {
        expect(isCreditCard('credit')).toBe(true)
        for (const funding of ['debit', 'prepaid', 'unknown', '', null, undefined]) {
            expect(isCreditCard(funding)).toBe(false)
        }
    })

    it.each(NOT_CREDIT)('confirms a checkout paid with %s, but keeps no card and places no hold on it', async pm => {
        world(NOW)
        const { booking, intent } = unpaidCheckout({ start: SOON_START, end: SOON_END, createdAt: '2026-10-10T16:40:00Z' })
        h.stripe.intents.get(intent.id)!.payment_method = pm
        pay(intent.id)
        signIn(GUEST)

        expect((await confirmBooking({ data: { bookingId: booking.id, paymentIntentId: intent.id } })).status).toBe('confirmed')

        expect(bookingRow(booking.id).payment_method_id).toBeFalsy()
        expect((await ensureDepositHold(db(), booking.id)).state).toBe('no-card')
        expect(h.db.rows('booking_charges')).toHaveLength(0)
    })

    it.each(NOT_CREDIT)('refuses %s as the new card on a trip, and keeps the old one', async pm => {
        world(NOW)
        const { booking } = paidTrip({ start: SOON_START, end: SOON_END, bookedAt: BOOKED })

        await expect(finishCardUpdate(db(), booking.id, cardUpdate(booking.id, pm))).rejects.toThrow(CREDIT_CARDS_ONLY_MESSAGE)

        expect(bookingRow(booking.id).payment_method_id).toBe('pm_ok')
        expect(h.db.rows('booking_charges')).toHaveLength(0)
    })

    it('takes a credit card as the new card on a trip, and places the hold on it', async () => {
        world(NOW)
        const { booking } = paidTrip({ start: SOON_START, end: SOON_END, bookedAt: BOOKED })

        expect((await finishCardUpdate(db(), booking.id, cardUpdate(booking.id, 'pm_new'))).state).toBe('placed')

        expect(bookingRow(booking.id).payment_method_id).toBe('pm_new')
    })

    it.each([
        ['pm_debit', 'pm_ok'],
        ['pm_new', 'pm_new'],
    ])('a pay-link payment with %s leaves %s as the card on file', async (paidWith, onFile) => {
        world(NOW)
        const { booking } = paidTrip({ start: SOON_START, end: SOON_END, bookedAt: BOOKED })
        const { charge, intent } = paidCharge(booking, 'adjustment', 50)
        h.stripe.intents.get(intent.id)!.payment_method = paidWith

        await refreshCharge(db(), (await loadCharge(db(), charge.id))!)

        expect(bookingRow(booking.id).payment_method_id).toBe(onFile)
    })
})
