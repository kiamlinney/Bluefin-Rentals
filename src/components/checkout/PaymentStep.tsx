import { useEffect, useRef, useState } from 'react'
import {Link, useNavigate} from '@tanstack/react-router'
import { PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js'
import { checkCheckoutStillBookable, confirmBooking } from '@/lib/db'
import { BUSINESS, CONTACT_PHONE } from '@/lib/business'
import { formatDepositAmount } from '@/lib/deposit'
import { paymentElementOptions } from '@/lib/stripe-client'
import { CREDIT_CARDS_ONLY_MESSAGE } from '@/lib/card-funding'
import { FieldAlert } from '@/components/FieldAlert.tsx'
import { Spinner } from '@/components/Spinner.tsx'
import { CAR_TAKEN_MESSAGE, needsNewTripTimes } from '@/lib/availability'
import { cn } from '@/lib/utils.ts'
// TEMPORARY pre-launch stop — delete with src/lib/bookings-paused.ts.
import { BOOKINGS_PAUSED, BOOKINGS_PAUSED_MESSAGE } from '@/lib/bookings-paused'

// Must be a child of <Elements> — useStripe() and useElements() only work
// inside the Elements provider tree. PaymentSection owns the heading above
// this, outside the Elements boundary.

// What a payment that came back without an error, but not paid, means for the
// guest. Stripe's own status names ("requires_action") were shown before.
function unfinishedPaymentMessage(status: string, bookingId: string): string {
    switch (status) {
        case 'processing':
            return "Your payment is processing. Don't pay again: we'll email you as soon as it clears."
        case 'requires_action':
            return "Your bank still needs you to confirm this payment. Press Book again to finish. You haven't been charged."
        case 'requires_payment_method':
        case 'requires_confirmation':
            return "The payment didn't go through, and you haven't been charged. Please try again."
        default:
            return `Something unexpected happened with this payment. Before trying again, text us at ${CONTACT_PHONE} with your booking reference, ${bookingId}.`
    }
}

export function PaymentStep({
    bookingId,
    clientSecret,
    total,
    inSync,
    amountVersion,
    agreedToTerms,
    onAgreedChange,
    onChooseOtherDates,
    onResync,
}: {
    bookingId: string
    clientSecret: string
    /** What the button says and the intent must charge, in dollars. */
    total: number
    /** The server has priced the current selection. Until then, no paying. */
    inSync: boolean
    /** Bumped each time the intent's amount changed in place. */
    amountVersion: number
    // Held by the page, not here: it survives a rebuilt card form, so changing
    // an extra no longer silently unticks it.
    agreedToTerms: boolean
    onAgreedChange: (agreed: boolean) => void
    /** Back to the car page, for a refusal only new dates can fix. */
    onChooseOtherDates: () => void
    /** Asks the server to price the selection again and bring the intent in line. */
    onResync?: () => void
}) {
    const stripe = useStripe()
    const elements = useElements()
    const navigate = useNavigate()
    const [processing, setProcessing] = useState(false)
    const [error, setError] = useState<string | null>(null)

    // The intent's amount changed on the server; tell the mounted form, so
    // what it shows (a wallet sheet's total) and what it confirms agree. The
    // card the guest typed stays. Book waits for it.
    const [refreshing, setRefreshing] = useState(false)
    const seenVersion = useRef(amountVersion)
    useEffect(() => {
        if (!elements || amountVersion === seenVersion.current) return
        seenVersion.current = amountVersion
        setRefreshing(true)
        setError(null)
        void elements.fetchUpdates().finally(() => setRefreshing(false))
    }, [elements, amountVersion])

    const updating = !inSync || refreshing

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        // stripe and elements are null during the initial render before Stripe.js
        // has loaded. The submit button is already disabled in this state, but
        // the guard here prevents any edge-case double-submit.
        if (!stripe || !elements || updating) return

        setProcessing(true)
        setError(null)

        // elements.submit() validates the form client-side and performs any
        // preliminary tokenization. It does NOT charge the card.
        // Errors here are things like incomplete card number, expired date, etc.
        const { error: submitError } = await elements.submit()
        if (submitError) {
            setError(submitError.message ?? 'Please check your card details.')
            setProcessing(false)
            return
        }

        // The last check before money moves: the intent charges exactly what
        // the button says. Every path above keeps them equal; this makes the
        // one bug that matters most here ("Stripe charged the previous total")
        // impossible to ship silently.
        const { paymentIntent: current } = await stripe.retrievePaymentIntent(clientSecret)
        // On a mismatch, ask the server to bring the intent in line straight
        // away, so pressing Book again works. Without this, a guest whose intent
        // had fallen behind (rehearsal Test 21, 2026-12-02) was refused on every
        // press and every refresh.
        if (current && current.amount !== Math.round(total * 100)) {
            setError('Your total just changed. Check it, then press Book again.')
            setProcessing(false)
            onResync?.()
            return
        }

        // A checkout holds the car for an hour. If this page sat open past
        // that and someone else booked the dates meanwhile, stop here, before
        // the card is charged, rather than charging and refunding.
        try {
            await checkCheckoutStillBookable({ data: bookingId })
        } catch (e: unknown) {
            setError(e instanceof Error ? e.message : `${CAR_TAKEN_MESSAGE} You haven't been charged.`)
            setProcessing(false)
            return
        }

        // stripe.confirmPayment() actually charges the card using the
        // PaymentIntent identified by the clientSecret that was passed to
        // the <Elements> provider above.
        //
        // redirect: 'if_required' handles 3D Secure inline when possible.
        // return_url is the fallback for cards that require a full browser
        // redirect for 3DS — Stripe sends the user back here after authentication.
        // Without it, those payments fail silently with no error shown. The trip
        // page re-checks the PaymentIntent against Stripe on arrival, so a guest
        // coming back through this path never has to trust the row's status.
        const { error: stripeError, paymentIntent } = await stripe.confirmPayment({
            elements,
            redirect: 'if_required',
            confirmParams: {
                return_url: `${window.location.origin}/trips/${bookingId}?booked=1`,
            },
        })

        if (stripeError) {
            // stripeError.message comes directly from Stripe and is already
            // user-friendly ("Your card was declined", "Insufficient funds", etc.)
            setError(stripeError.message ?? 'Payment failed. Please try again.')
            setProcessing(false)
            return
        }

        if (paymentIntent?.status === 'succeeded') {
            try {
                // Verify on the server: confirmBooking re-fetches the PaymentIntent
                // from Stripe directly to confirm it's genuinely succeeded before
                // updating the booking row to 'confirmed'. This prevents a malicious
                // user from calling confirmBooking with a fake paymentIntentId.
                const confirmed = await confirmBooking({
                    data: {
                        bookingId,
                        paymentIntentId: paymentIntent.id,
                    }
                })
                // Paid in the seconds after the check above, for dates
                // someone else had just booked: the payment was refunded.
                if (confirmed.status === 'refunded-conflict') {
                    setError(
                        'Sorry, someone else booked this car for these dates just before your payment went ' +
                        "through. We've refunded you in full and emailed you the details. Please choose other " +
                        'dates or another car.',
                    )
                    setProcessing(false)
                    return
                }
                void navigate({
                    to: '/trips/$bookingId',
                    params: { bookingId },
                    search: { booked: '1' },
                })
            } catch (e: unknown) {
                // Payment went through on Stripe's side but the DB update failed.
                // The webhook (payment_intent.succeeded) will catch this as a backup
                // and set status to 'confirmed' even if we never reach this navigate.
                setError(
                    "Your payment went through, but we couldn't finish the booking on our side. Don't pay " +
                    `again: text us at ${CONTACT_PHONE} with your booking reference, ${bookingId}, and we'll sort it out.`,
                )
                setProcessing(false)
            }
            return
        }

        // Any non-succeeded status that slips through without a stripeError.
        // Without this branch the button sits on "Processing payment..." forever
        // with nothing shown and no way out — which is exactly what happened when
        // PaymentElement had fields.billingDetails set to 'never' (see below).
        //
        // Statuses that reach here: 'requires_action' (3DS not completed inline),
        // 'requires_confirmation', 'processing' (bank processing). Rare with
        // redirect: 'if_required', but they must be handled gracefully.
        setError(
            paymentIntent
                ? unfinishedPaymentMessage(paymentIntent.status, bookingId)
                : "The payment didn't go through, and you haven't been charged. Please try again.",
        )
        setProcessing(false)
    }

    return (
        <form onSubmit={handleSubmit}>
            <div className="bg-surface border border-line rounded-2xl p-4 sm:p-6">
                {/*
                    PaymentElement renders the card input form styled using the
                    appearance config passed to <Elements> in the route file.

                    Do NOT add fields.billingDetails: 'never' here. That tells Stripe
                    "I will provide this data myself in confirmPayment's confirmParams" —
                    and unless those details are actually supplied, Stripe returns a
                    non-succeeded paymentIntent with no stripeError, which is the
                    infinite "Processing payment..." state.

                    Likewise no layout: 'accordion' — that enables Stripe Link's
                    "Save my information for faster checkout" promotional section. The
                    default 'tabs' layout does not. Link itself is turned off in
                    paymentElementOptions (src/lib/stripe-client.ts), and should be off
                    in each Stripe account's Dashboard too.

                    There is no method chooser above these fields because the intent
                    permits exactly one family of methods — see PAYMENT_METHOD_TYPES in
                    src/lib/db.ts. In card mode that means the card fields render bare,
                    which is the whole point; nothing here filters them.

                    Apple Pay shows automatically when the device and browser support
                    it. Google Pay is off, and debit and prepaid cards are refused
                    (credit cards only, see cardElementsOptions in stripe-client.ts).
                */}
                <PaymentElement options={paymentElementOptions} />
                <p className="text-xs text-muted mt-3">{CREDIT_CARDS_ONLY_MESSAGE}</p>
            </div>

            {/* Said before paying, because it can cost the guest their trip:
                insurance is checked after booking (trip-requirements.ts), and a
                trip without it is canceled under the guest's own cancellation
                terms (decided 2026-12-03; terms §12). */}
            <p className="text-sm text-ink mt-6">
                <strong>After booking:</strong> you'll add proof of your auto insurance and sign
                the rental agreement on your trip page. If that isn't done by the deadline, or we
                can't verify your insurance, we cancel the trip under the cancellation policy.
            </p>

            <label className="flex items-start gap-3 mt-4 cursor-pointer">
                <input
                    type="checkbox"
                    checked={agreedToTerms}
                    onChange={(e) => onAgreedChange(e.target.checked)}
                    className="mt-0.5 w-5 h-5 rounded border-line accent-brand cursor-pointer flex-shrink-0"
                />
                {/* This sentence is the guest's consent to their card being saved
                    and charged after checkout — the only moment that consent can
                    be given (setup_future_usage is set on this payment, in
                    createCheckoutSession). Every number is interpolated, never
                    typed. Kept short on purpose (Liam, 2026-12-04): it names the
                    trip, the hold and later charges, and the terms say when and
                    what. What it covers is set out in full on /policies/terms
                    and in ImportantFiles/payments-overview.md; change them
                    together. */}
                <span className="text-sm text-muted">
                    I agree to the{' '}
                    <Link
                        to="/policies/terms"
                        target="_blank"
                        rel="noopener noreferrer"
                        className={policyLinkClass}
                    >
                        terms of service
                    </Link>

                    {' '}and{' '}

                    <Link
                        to="/policies/cancellation"
                        target="_blank"
                        rel="noopener noreferrer"
                        className={policyLinkClass}
                    >
                     cancellation policy
                    </Link>, and authorize {BUSINESS.name} to charge this card for this trip, a{' '}
                    {formatDepositAmount()} refundable security hold, and any later charges under
                    the terms.
                </span>
            </label>

            {error && (
                <FieldAlert className="mt-4">
                    {error}
                    {needsNewTripTimes(error) && (
                        <>
                            {' '}
                            <button type="button" onClick={onChooseOtherDates} className={alertActionClass}>
                                Choose other dates
                            </button>
                        </>
                    )}
                </FieldAlert>
            )}

            {/* TEMPORARY pre-launch stop — delete this whole conditional, keeping
                the button, and remove the import above. See
                src/lib/bookings-paused.ts. createCheckoutSession refuses too, so
                this notice is the courtesy, not the enforcement. */}
            {BOOKINGS_PAUSED ? (
                <div className="mt-6 rounded-xl border border-line bg-subtle p-4">
                    <p className="font-bold text-ink">Not quite open yet</p>
                    <p className="text-sm text-muted mt-1">{BOOKINGS_PAUSED_MESSAGE}</p>
                </div>
            ) : (
                // Sticky at the bottom of a phone screen, like the car page's
                // bar, so the total and the button are in reach without
                // scrolling past the consent text. In the page's flow from `lg` up.
                <div className="sticky bottom-0 z-20 -mx-4 mt-6 px-4 py-3 bg-page shadow-[0_-4px_16px_rgba(0,0,0,0.06)] lg:static lg:mx-0 lg:px-0 lg:py-0 lg:bg-transparent lg:shadow-none">
                    <button
                        type="submit"
                        disabled={!stripe || processing || updating || !agreedToTerms}
                        className={cn(
                            'w-full flex items-center justify-center gap-2 rounded-lg bg-brand py-4 text-lg font-bold text-on-brand shadow-lg transition-colors cursor-pointer',
                            'hover:bg-pine-800 disabled:cursor-not-allowed disabled:opacity-50',
                        )}
                    >
                        {(processing || updating) && <Spinner size={18} />}
                        {processing
                            ? 'Paying…'
                            : updating
                                ? 'Updating your total…'
                                : `Book trip · $${total.toFixed(2)}`}
                    </button>
                </div>
            )}

            {/*<p className="text-center text-muted text-xs mt-3">Secured by Stripe</p>*/}
        </form>
    )
}

const policyLinkClass = 'underline underline-offset-2 cursor-pointer text-ink hover:text-muted'

/** A link-style action inside a FieldAlert ("Try again", "Choose other dates"). */
export const alertActionClass = 'font-semibold underline underline-offset-2 cursor-pointer'