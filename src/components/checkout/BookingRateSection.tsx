import { useState } from 'react'
import {
    FREE_CANCELLATION_HOURS,
    bookingRateLabel,
    type BookingRate,
} from '@/lib/booking-rate.ts'
import {
    LATE_BOOKING_GRACE_HOURS,
    LATE_BOOKING_WINDOW_HOURS,
    effectiveFreeCancellationDeadline,
} from '@/lib/cancellation-policy.ts'
import { formatBusinessDateTime } from '@/lib/dates.ts'
import { cn } from '@/lib/utils.ts'
import { optionRowClass, RadioDot } from './RadioDot'
import { BookingRateInfoModal } from './BookingRateInfoModal'

const formatMoney = (amount: number): string => `$${amount.toFixed(2)}`

export function BookingRateSection({
    value,
    onChange,
    tripStart,
    bookedAt,
    refundableOffered,
    totals,
    disabled = false,
}: {
    value: BookingRate
    onChange: (rate: BookingRate) => void
    tripStart: Date
    /** When the booking counts as made: its row's created_at once there is one. */
    bookedAt: Date
    /** False inside 24 hours of pickup (refundableRateOffered): one line, no choice. */
    refundableOffered: boolean
    /** What each option costs — both quoted by calculateTripPrice upstream, so
     *  the two prices differ only by the rate and cannot drift apart. */
    totals: Record<BookingRate, number>
    /** Off while the price is being updated, so two changes can't race. */
    disabled?: boolean
}) {
    const [showInfo, setShowInfo] = useState(false)

    // Every deadline here is effectiveFreeCancellationDeadline, the one
    // cancelBooking enforces. The refundable line once used the plain "24 hours
    // before pickup" rule, which skips the late-booking grace: on a trip booked
    // 10 hours ahead it promised a deadline 14 hours in the past (2026-12-02).
    const refundableDeadline = effectiveFreeCancellationDeadline('refundable', { bookedAt, tripStart })

    // The non-refundable window is NOT a flat 24 hours. It's capped so it can
    // never outlast the refundable one — otherwise the cheaper rate would be
    // more forgiving than the one being upsold, which is what happens on any
    // booking made less than ~48h ahead. See effectiveFreeCancellationDeadline.
    //
    // So the deadline is shown as a date rather than a duration. On a trip
    // booked well in advance it lands 24h from now and reads as before; on a
    // same-day booking it lands an hour out, and saying "24 hours" there would
    // be a promise this code does not keep.
    const nonRefundableDeadline = effectiveFreeCancellationDeadline('non-refundable', { bookedAt, tripStart })
    const shortWindow =
        nonRefundableDeadline.getTime() - bookedAt.getTime() < FREE_CANCELLATION_HOURS * 60 * 60 * 1000 - 60_000

    // Inside 24 hours of pickup there's nothing to choose: the refundable rate
    // sells "cancel free until 24 hours before pickup", which no longer exists.
    // The trip is booked non-refundable with the late-booking grace, said in one
    // line, as Turo does (decided 2026-12-03).
    if (!refundableOffered) {
        return (
            <section className="mb-8" aria-labelledby="cancellation-heading">
                <h2 id="cancellation-heading" className="text-2xl font-bold text-ink mb-4">Cancellation</h2>
                <div className="bg-surface border border-line rounded-2xl p-4">
                    <p className="text-ink font-medium">
                        Free cancellation until {formatBusinessDateTime(nonRefundableDeadline)}
                    </p>
                    <p className="text-sm text-muted mt-1">
                        Your trip starts within {LATE_BOOKING_WINDOW_HOURS} hours, so you can cancel
                        for a full refund for {LATE_BOOKING_GRACE_HOURS} hour
                        {LATE_BOOKING_GRACE_HOURS === 1 ? '' : 's'} after booking. After that, the
                        trip is non-refundable.
                    </p>
                    {/* A new tab, like the rate dialog's link: reading the
                        policy shouldn't unmount a checkout holding a payment. */}
                    <a
                        href="/policies/cancellation"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-1.5 inline-block text-sm text-muted underline hover:no-underline"
                    >
                        Cancellation policy
                    </a>
                </div>
            </section>
        )
    }

    return (
        <fieldset className="mb-8">
            <legend className="text-2xl font-bold text-ink mb-4">Booking rate</legend>

            <div className="bg-surface border border-line rounded-2xl divide-y divide-line">
                {(['non-refundable', 'refundable'] as const).map((rate) => {
                    const checked = value === rate
                    return (
                        <label
                            key={rate}
                            className={cn(
                                optionRowClass,
                                checked && 'bg-pine-50',
                                // No cursor change while it's briefly off
                                // (Liam: never add anything to the cursor).
                                disabled ? 'opacity-75' : 'cursor-pointer',
                            )}
                        >
                            <input
                                type="radio"
                                name="bookingRate"
                                className="sr-only"
                                checked={checked}
                                onChange={() => onChange(rate)}
                                disabled={disabled}
                            />
                            <RadioDot checked={checked} />

                            <div className="flex-1 min-w-0">
                                <div className="flex justify-between items-baseline gap-4">
                                    <span className="text-ink font-medium">
                                        {bookingRateLabel(rate)}
                                    </span>
                                    <span className="font-bold text-ink whitespace-nowrap">
                                        {formatMoney(totals[rate])}
                                    </span>
                                </div>

                                {rate === 'non-refundable' ? (
                                    <>
                                        <p className="text-sm text-muted mt-1">
                                            {shortWindow ? (
                                                <>
                                                    Cancel for free until{' '}
                                                    {formatBusinessDateTime(nonRefundableDeadline)}.
                                                </>
                                            ) : (
                                                <>Cancel for free for {FREE_CANCELLATION_HOURS} hours.</>
                                            )}{' '}
                                            After that, the trip is non-refundable.
                                        </p>
                                        {/* Not nested in the <label>'s click
                                            target by accident — stopPropagation
                                            keeps opening the modal from also
                                            selecting this option. */}
                                        <button
                                            type="button"
                                            onClick={(e) => {
                                                e.preventDefault()
                                                e.stopPropagation()
                                                setShowInfo(true)
                                            }}
                                            className="mt-1.5 text-sm text-muted underline hover:no-underline cursor-pointer"
                                        >
                                            Learn more
                                        </button>
                                    </>
                                ) : (
                                    // No "$0 due now" claim here: checkout charges
                                    // in full on the next step, and deferred
                                    // payment doesn't exist yet.
                                    //
                                    // With the time: the window closes at the
                                    // trip's start hour, so "before Nov 8" alone
                                    // read as the whole of Nov 7.
                                    <p className="text-sm text-muted mt-1">
                                        Cancel for free until{' '}
                                        {formatBusinessDateTime(refundableDeadline, {
                                            weekday: 'short',
                                            month: 'short',
                                            day: 'numeric',
                                        })}
                                        .
                                    </p>
                                )}
                            </div>
                        </label>
                    )
                })}
            </div>

            {showInfo && <BookingRateInfoModal onClose={() => setShowInfo(false)} />}
        </fieldset>
    )
}