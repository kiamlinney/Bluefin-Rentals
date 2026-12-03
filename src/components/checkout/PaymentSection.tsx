import { Elements } from '@stripe/react-stripe-js'
import type { Stripe } from '@stripe/stripe-js'
import { FieldAlert } from '@/components/FieldAlert.tsx'
import { needsNewTripTimes } from '@/lib/availability'
import { cardElementsOptions } from '@/lib/stripe-client'
import { alertActionClass, PaymentStep } from './PaymentStep'

// Credit cards only (and Apple Pay): no debit or prepaid cards, see
// src/lib/card-funding.ts. There used to be a "Choose
// when to pay" chooser here with Cash App, Amazon Pay, Affirm and Klarna behind
// it; it went when checkout started saving the card for the deposit hold and
// later charges, which those methods can't support. See PAYMENT_METHOD_TYPES in
// src/lib/db.ts.
//
// The card form stays mounted while the total changes. Changing an extra or the
// rate updates the PaymentIntent's amount in place (db.ts#intentForBooking), so
// the client secret, and with it this Elements instance, survives; PaymentStep
// refreshes the amount (`amountVersion`). Only a rebuilt intent, which has a new
// secret, remounts it.

export function PaymentSection({
    stripePromise,
    loading,
    error,
    onRetry,
    clientSecret,
    bookingId,
    total,
    inSync,
    amountVersion,
    agreedToTerms,
    onAgreedChange,
    onChooseOtherDates,
}: {
    stripePromise: Promise<Stripe | null>
    /** The first PaymentIntent is still being made. */
    loading: boolean
    error: string | null
    /** Shown with the error when asking again could help. */
    onRetry?: () => void
    clientSecret: string | null
    bookingId: string | null
    total: number
    /** The server has priced the current selection, so the intent's amount is `total`. */
    inSync: boolean
    /** Bumped each time the intent's amount changed in place. */
    amountVersion: number
    agreedToTerms: boolean
    onAgreedChange: (agreed: boolean) => void
    /** Back to the car page, for a refusal only new dates can fix. */
    onChooseOtherDates: () => void
}) {
    return (
        <section aria-labelledby="payment-heading">
            <h2 id="payment-heading" className="text-2xl font-bold text-ink mb-4">Payment</h2>

            {error && (
                <FieldAlert className="mb-4">
                    {error}{' '}
                    {/* Taken dates (or times too close to another trip) can't
                        be fixed by asking again; the car page can pick new ones. */}
                    {needsNewTripTimes(error) ? (
                        <button type="button" onClick={onChooseOtherDates} className={alertActionClass}>
                            Choose other dates
                        </button>
                    ) : onRetry && (
                        <button type="button" onClick={onRetry} className={alertActionClass}>
                            Try again
                        </button>
                    )}
                </FieldAlert>
            )}

            {/* The card form's height, held while the first intent is made, so
                the page doesn't jump when Stripe's fields arrive. */}
            {!clientSecret && loading && (
                <div
                    role="status"
                    className="bg-surface border border-line rounded-2xl p-6 h-56 flex items-center justify-center text-sm text-muted"
                >
                    Preparing the card form…
                </div>
            )}

            {clientSecret && bookingId && (
                // key on the secret: a rebuilt PaymentIntent needs a fresh
                // Elements instance. Stripe.js will not re-point a mounted
                // Element at a different intent.
                <Elements key={clientSecret} stripe={stripePromise} options={{ clientSecret, ...cardElementsOptions }}>
                    <PaymentStep
                        bookingId={bookingId}
                        clientSecret={clientSecret}
                        total={total}
                        inSync={inSync}
                        amountVersion={amountVersion}
                        agreedToTerms={agreedToTerms}
                        onAgreedChange={onAgreedChange}
                        onChooseOtherDates={onChooseOtherDates}
                        onResync={onRetry}
                    />
                </Elements>
            )}
        </section>
    )
}
