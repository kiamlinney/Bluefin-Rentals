// Changing an extra or the rate on the payment step changes the total. The
// checkout PaymentIntent must follow it, and while the payment hasn't started
// it must follow it in place: same intent, same client secret, so the card form
// on the page stays mounted and the card the guest typed survives.
//
// What would go wrong without each rule:
// - no update: the intent is rebuilt, the secret changes, the page remounts the
//   card form and wipes the card (what the 2026-10-26 checkout critique found);
// - updating in any status: a payment already under way (3D Secure, processing)
//   could have its amount moved underneath it;
// - updating a stale intent: one made for another customer, or without the saved
//   card setup, would be kept instead of rebuilt.

import { describe, expect, it } from 'vitest'
import Stripe from 'stripe'
import { h, signIn } from './harness'
import { world, paidTrip, GUEST, OTHER_GUEST } from './fixtures'
import { createCheckoutSession, getCheckoutEligibility } from '../src/lib/db'
import { checkoutIntentAmountUpdatable } from '../src/lib/checkout-intent'
import { CAR_TAKEN_MESSAGE, needsNewTripTimes } from '../src/lib/availability'

const NOW = '2026-10-10T17:00:00Z'
const START = '2026-10-20T15:00:00Z'

const checkout = (extras: string[] = [], bookingRate?: 'refundable' | 'non-refundable') => ({
    carId: '5',
    startTime: START,
    endTime: '2026-10-23T15:00:00Z',
    startDateLocal: '2026-10-20',
    startTimeLocal: '10:00',
    endDateLocal: '2026-10-23',
    endTimeLocal: '10:00',
    totalPrice: 0,
    pickupLocation: 'Home base',
    extras,
    bookingRate,
})

// Every status Stripe documents for a PaymentIntent. A new one fails the
// exhaustive switch in checkout-intent.ts at type-check time.
const STATUSES: Stripe.PaymentIntent.Status[] = [
    'requires_payment_method', 'requires_confirmation', 'requires_action',
    'processing', 'requires_capture', 'succeeded', 'canceled',
]

describe('checkoutIntentAmountUpdatable', () => {
    it('allows a new amount only before the payment is confirmed', () => {
        expect(STATUSES.filter(checkoutIntentAmountUpdatable)).toEqual([
            'requires_payment_method', 'requires_confirmation',
        ])
    })
})

describe('re-pricing a checkout', () => {
    it('changes the amount on the same intent when an extra is added, keeping the client secret', async () => {
        world(NOW)
        signIn(GUEST)
        const first = await createCheckoutSession({ data: checkout() })
        const booking = h.db.find('bookings', first.bookingId)!
        const intentId = booking.stripe_payment_intent_id

        const second = await createCheckoutSession({ data: checkout(['child-seat']) })

        expect(second.bookingId).toBe(first.bookingId)
        expect(second.clientSecret).toBe(first.clientSecret)
        expect(h.db.find('bookings', first.bookingId)!.stripe_payment_intent_id).toBe(intentId)
        expect(second.totalPrice).toBeGreaterThan(first.totalPrice)
        // What Stripe will charge is the new total, to the cent.
        expect(h.stripe.intents.get(intentId)!.amount).toBe(Math.round(second.totalPrice * 100))
        expect(h.stripe.intents.size).toBe(1)
    })

    it('follows a rate change the same way, and back again', async () => {
        world(NOW)
        signIn(GUEST)
        const first = await createCheckoutSession({ data: checkout() })
        const refundable = await createCheckoutSession({ data: checkout([], 'refundable') })
        const back = await createCheckoutSession({ data: checkout([], 'non-refundable') })
        const intentId = h.db.find('bookings', first.bookingId)!.stripe_payment_intent_id

        expect(refundable.clientSecret).toBe(first.clientSecret)
        expect(refundable.totalPrice).toBeGreaterThan(first.totalPrice)
        expect(back.totalPrice).toBe(first.totalPrice)
        expect(h.stripe.intents.get(intentId)!.amount).toBe(Math.round(first.totalPrice * 100))
    })

    it('rebuilds the intent instead once the payment is under way (3D Secure)', async () => {
        world(NOW)
        signIn(GUEST)
        const first = await createCheckoutSession({ data: checkout() })
        const oldId = h.db.find('bookings', first.bookingId)!.stripe_payment_intent_id
        h.stripe.intents.get(oldId)!.status = 'requires_action'

        const second = await createCheckoutSession({ data: checkout(['child-seat']) })
        const newId = h.db.find('bookings', first.bookingId)!.stripe_payment_intent_id

        expect(newId).not.toBe(oldId)
        expect(second.clientSecret).not.toBe(undefined)
        // The old intent's amount was never touched.
        expect(h.stripe.intents.get(oldId)!.amount).toBe(Math.round(first.totalPrice * 100))
        expect(h.stripe.intents.get(newId)!.amount).toBe(Math.round(second.totalPrice * 100))
        expect(h.stripe.calls).not.toContain(`paymentIntents.update:${oldId}`)
    })

    it('rebuilds an intent that is stale for another reason, even before payment', async () => {
        world(NOW)
        signIn(GUEST)
        const first = await createCheckoutSession({ data: checkout() })
        const oldId = h.db.find('bookings', first.bookingId)!.stripe_payment_intent_id
        // Made before card saving: can't be updated into one that saves the card.
        h.stripe.intents.get(oldId)!.setup_future_usage = null

        await createCheckoutSession({ data: checkout(['child-seat']) })

        expect(h.db.find('bookings', first.bookingId)!.stripe_payment_intent_id).not.toBe(oldId)
        expect(h.stripe.intents.get(oldId)!.status).toBe('canceled')
    })

    // Rehearsal Test 21, 2026-12-02: a guest ticked the child seat on, off and
    // on again. The third update reused the first one's idempotency key
    // (it named only the amount), so Stripe replayed the old answer and left
    // the intent at the no-seat amount. The pay-time check then refused every
    // Book press, and refreshing re-sent the same ignored update for 24 hours.
    it('follows an extra toggled on, off and on again', async () => {
        world(NOW)
        signIn(GUEST)
        const first = await createCheckoutSession({ data: checkout() })
        await createCheckoutSession({ data: checkout(['child-seat']) })
        await createCheckoutSession({ data: checkout() })
        const again = await createCheckoutSession({ data: checkout(['child-seat']) })

        const intentId = h.db.find('bookings', first.bookingId)!.stripe_payment_intent_id
        expect(h.stripe.intents.get(intentId)!.amount).toBe(Math.round(again.totalPrice * 100))
    })

    it('makes one update when the same change is sent twice', async () => {
        world(NOW)
        signIn(GUEST)
        await createCheckoutSession({ data: checkout() })
        const a = await createCheckoutSession({ data: checkout(['child-seat']) })
        const b = await createCheckoutSession({ data: checkout(['child-seat']) })
        expect(b.totalPrice).toBe(a.totalPrice)
        expect(h.stripe.calls.filter(c => c.startsWith('paymentIntents.update')).length).toBe(1)
    })
})

// Inside 24 hours of pickup there is no rate choice (decided 2026-12-03): the
// trip is booked at the non-refundable price, whatever the request says. The
// page hides the choice, but a request can still ask for refundable (an old
// tab, a hand-edited URL), so the server decides.
describe('a trip booked within 24 hours of pickup', () => {
    // NOW is 12:00 Central on Oct 10. Pickup at 10:00 the next day: 22 hours out.
    const soon = (bookingRate: 'refundable' | 'non-refundable', extras: string[] = []) => ({
        ...checkout(extras, bookingRate),
        startTime: '2026-10-11T15:00:00Z',
        endTime: '2026-10-14T15:00:00Z',
        startDateLocal: '2026-10-11',
        endDateLocal: '2026-10-14',
    })

    it('is booked non-refundable at the non-refundable price when refundable is asked for', async () => {
        world(NOW)
        signIn(GUEST)
        const asked = await createCheckoutSession({ data: soon('refundable') })
        const row = h.db.find('bookings', asked.bookingId)!

        expect(asked.bookingRate).toBe('non-refundable')
        expect(row.booking_rate).toBe('non-refundable')
        expect(row.price_quote.refundableSurchargeAmount).toBe(0)
        expect(h.stripe.intents.get(row.stripe_payment_intent_id)!.amount)
            .toBe(Math.round(asked.totalPrice * 100))
    })

    it('stays non-refundable when an open checkout asks to switch', async () => {
        world(NOW)
        signIn(GUEST)
        const first = await createCheckoutSession({ data: soon('non-refundable') })
        const switched = await createCheckoutSession({ data: soon('refundable') })

        expect(switched.bookingId).toBe(first.bookingId)
        expect(switched.bookingRate).toBe('non-refundable')
        expect(switched.totalPrice).toBe(first.totalPrice)
        expect(h.db.find('bookings', first.bookingId)!.booking_rate).toBe('non-refundable')
    })

    it('still offers refundable to a trip booked more than 24 hours ahead', async () => {
        world(NOW)
        signIn(GUEST)
        const result = await createCheckoutSession({ data: checkout([], 'refundable') })
        expect(result.bookingRate).toBe('refundable')
    })
})

// Checkout offers "Choose other dates" instead of "Try again" for these: asking
// again for the same trip is refused the same way.
describe('needsNewTripTimes', () => {
    it('recognises the refusal for dates someone else has booked', async () => {
        world(NOW)
        paidTrip({ start: START, end: '2026-10-23T15:00:00Z', bookedAt: NOW, userId: OTHER_GUEST })
        signIn(GUEST)
        const message = await createCheckoutSession({ data: checkout() }).then(() => '', (e: Error) => e.message)
        expect(message).toBe(CAR_TAKEN_MESSAGE)
        expect(needsNewTripTimes(message)).toBe(true)
    })

    it('recognises a trip too close to another one', async () => {
        world(NOW)
        // Returned an hour before our pickup: inside the turnaround buffer.
        paidTrip({ start: '2026-10-17T15:00:00Z', end: '2026-10-20T14:00:00Z', bookedAt: NOW, userId: OTHER_GUEST })
        signIn(GUEST)
        const message = await createCheckoutSession({ data: checkout() }).then(() => '', (e: Error) => e.message)
        expect(needsNewTripTimes(message)).toBe(true)
    })

    it('recognises a start inside the lead time', async () => {
        world('2026-10-20T14:00:00Z')
        signIn(GUEST)
        const message = await createCheckoutSession({ data: checkout() }).then(() => '', (e: Error) => e.message)
        expect(needsNewTripTimes(message)).toBe(true)
    })

    it("doesn't claim a refusal new dates wouldn't fix", () => {
        expect(needsNewTripTimes('Failed to create payment intent')).toBe(false)
        expect(needsNewTripTimes(null)).toBe(false)
    })
})

describe('getCheckoutEligibility', () => {
    it('passes an adult with no block', async () => {
        world(NOW)
        signIn(GUEST)
        expect(await getCheckoutEligibility({ data: { startTime: START } })).toBeNull()
    })

    it('refuses a blocked guest with the message checkout would give', async () => {
        world(NOW)
        signIn(GUEST)
        h.db.insert('customer_blocks', { user_id: GUEST, reason: 'test', source: 'manual', lifted_at: null })
        const refusal = await getCheckoutEligibility({ data: { startTime: START } })
        expect(refusal?.kind).toBe('blocked')
        await expect(createCheckoutSession({ data: checkout() })).rejects.toThrow(refusal!.message)
    })

    it('refuses a guest under the minimum age with the message checkout would give', async () => {
        world(NOW)
        signIn(GUEST)
        h.db.rows('profiles').find(p => p.id === GUEST)!.date_of_birth = '2004-01-01'
        const refusal = await getCheckoutEligibility({ data: { startTime: START } })
        expect(refusal?.kind).toBe('too-young')
        await expect(createCheckoutSession({ data: checkout() })).rejects.toThrow(refusal!.message)
    })

    it("doesn't refuse a guest who hasn't given a date of birth yet", async () => {
        world(NOW)
        signIn(GUEST)
        h.db.rows('profiles').find(p => p.id === GUEST)!.date_of_birth = null
        expect(await getCheckoutEligibility({ data: { startTime: START } })).toBeNull()
    })
})
