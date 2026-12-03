// Stripe.js in the browser: one instance, one theme, shared by every page that
// takes a card — checkout, the pay page, updating a trip's card and extending
// a trip.
import { loadStripe, type StripePaymentElementOptions } from '@stripe/stripe-js'
import { REFUSED_CARD_FUNDING } from './card-funding'

// loadStripe is called once at module level — NOT inside a component.
// If it were inside a component, a new Stripe instance would be created
// on every render, which breaks the Elements context and causes payment
// initialization to restart repeatedly.
export const stripePromise = loadStripe(import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY)

// Stripe's own inputs, themed to match the rest of the site rather than
// Stripe's defaults. Defined at module level so the object identity is stable —
// passing a fresh appearance object on every render remounts the iframe.
//
// Stripe renders in an iframe and takes literal colours, so these can't use the
// Tailwind tokens. Each is copied from the palette in src/index.css — keep them
// in step if that palette changes.
export const stripeAppearance = {
    theme: 'stripe' as const,
    variables: {
        colorPrimary: '#152110',       // pine-900 / brand — focus rings, accents
        colorBackground: '#ffffff',    // surface
        colorText: '#1f2a1c',          // ink-900 / ink
        colorTextSecondary: '#5d6558', // ink-600 / muted
        colorDanger: '#b91c1c',        // red-700
        fontFamily: 'Mona Sans, ui-sans-serif, system-ui, sans-serif',
        borderRadius: '10px',
        spacingUnit: '4px',
    },
    rules: {
        '.Input': {
            border: '1px solid #dcd7ca', // cream-300 / line, same as the site's own inputs
            boxShadow: 'none',
        },
        '.Input:focus': {
            border: '1px solid #152110',
            boxShadow: 'none',
        },
    },
}

// The options every Elements group on the site takes, beside its client secret,
// so the three forms that take a card can't drift apart.
//
// Credit cards only (src/lib/card-funding.ts): the card form refuses debit and
// prepaid cards as they're typed. This is a browser check, and Stripe's form
// lets through a card whose type it can't tell, so the server has the last
// word (recordBookingPaymentMethod). `disallowedCardFundingTypes` is in
// Stripe.js but not yet in @stripe/stripe-js's types, so it isn't typed here.
export const cardElementsOptions = {
    appearance: stripeAppearance,
    disallowedCardFundingTypes: [...REFUSED_CARD_FUNDING],
}

// The options every PaymentElement on the site takes. Module level for the
// same identity reason as the appearance above.
//
// Link is off: we take cards only. Stripe adds Link to card-only intents on its
// own, and Link brings its bank-account option ("Bank", sometimes with a cash
// back badge). Turning Link off in each Stripe account's Dashboard (Settings →
// Payment methods) is the other half; this covers an account where it was
// left on.
//
// Google Pay is off too: Stripe can't stop a debit card being picked from it
// (it can from Apple Pay), so it was the easy way round credit cards only.
// Apple Pay shows when the device supports it.
export const paymentElementOptions: StripePaymentElementOptions = {
    wallets: { applePay: 'auto', googlePay: 'never', link: 'never' },
}