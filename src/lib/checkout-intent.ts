// When the checkout PaymentIntent's amount can be changed in place.
//
// A guest who changes an extra or the booking rate on the payment step changes
// what the trip costs. The booking row is re-priced first (createCheckoutSession),
// then intentForBooking makes the intent agree with it. Updating the amount keeps
// the intent's client secret, so the card form on the page stays mounted and the
// card the guest typed survives; the page calls elements.fetchUpdates() to pick
// up the new amount. Rebuilding the intent replaced the secret, which remounted
// the form and wiped the card.
//
// Stripe lets the amount change only before the payment is confirmed. Every
// other status keeps the old rule: build a replacement and repoint the row.
//
// Pure, so the rule is tested against every status Stripe has
// (tests/checkout-intent.test.ts).

import type Stripe from 'stripe'

export function checkoutIntentAmountUpdatable(status: Stripe.PaymentIntent.Status): boolean {
    switch (status) {
        case 'requires_payment_method':
        case 'requires_confirmation':
            return true
        // Mid-confirmation (3D Secure), paying, paid, held or gone: changing the
        // amount here would race a payment that is already under way.
        case 'requires_action':
        case 'processing':
        case 'requires_capture':
        case 'succeeded':
        case 'canceled':
            return false
    }
}
