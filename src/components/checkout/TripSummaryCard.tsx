import { useId, useState } from 'react'
import { CalendarDays, ChevronDown, MapPin, Tag } from 'lucide-react'
import { CONTACT_PHONE, CONTACT_SMS_HREF, HOSTS } from '@/lib/business.ts'
import type { DayAdjustment, QuoteDay, TripQuote } from '@/lib/pricing.ts'
import { timeToMinutes } from '@/lib/pricing.ts'
import { formatDateKey, formatMinutesOfDay } from '@/lib/dates.ts'
import type { CheckoutSearch } from '@/lib/checkout-search.ts'
import { distanceFeeForTrip, formatMiles, milesIncluded } from '@/lib/distance.ts'
import { hasUnlimitedMileage } from '@/lib/extras.ts'
import type { Car } from '@/types.ts'
import { carMainImageUrl } from '@/lib/car-images.ts'
import { displayTaxLines } from '@/lib/tax.ts'

// ── Tax ───────────────────────────────────────────────────────────────────────
//
// Itemised from quote.taxLines, which calculateTripPrice produced — the same
// function the server charges with — so the lines here add up to the Trip total
// below, which is the exact amount of the PaymentIntent. Grouped by
// displayTaxLines into sales tax and the rental tax, as the receipt prints
// them. Rules and sources: src/lib/tax.ts.
//
// The breakdown stays itemised here, in the summary itself. A clickable total
// opening the car page's PriceBreakdown dialog was tried on 2026-10-28 and
// taken back the same day (Liam).

const formatMoney = (amount: number): string => `$${amount.toFixed(2)}`

const formatPercent = (percent: number): string => `${Math.round(percent * 100)}%`

// "Includes weekend and busy-period prices", or null when no day was adjusted.
function adjustedDaysNote(days: QuoteDay[]): string | null {
    const kinds = new Set(days.flatMap(d => d.adjustments ?? []))
    if (kinds.size === 0) return null
    const names = (['weekend', 'busy', 'slow'] as DayAdjustment[])
        .filter(k => kinds.has(k))
        .map(k => ({ weekend: 'weekend', busy: 'busy-period', slow: 'slow-period' })[k])
    return `Includes ${names.join(' and ')} prices`
}

// "Fri, Sep 4 at 10:00 AM".
//
// formatDateKey, not `new Date(...)`: these are 'YYYY-MM-DD' search params with
// no instant in them, and the Date constructor reads a date-only string as UTC
// midnight — which renders as the day before in every US timezone. That's what
// made this summary disagree with both the picker the customer just used and
// the dates the server actually booked.
function formatWhen(dateKey: string, time: string): string {
    const day = formatDateKey(dateKey, { weekday: 'short', month: 'short', day: 'numeric' })
    return `${day} at ${formatMinutesOfDay(timeToMinutes(time))}`
}

function Row({
    label,
    value,
    tone = 'default',
}: {
    label: React.ReactNode
    value: React.ReactNode
    tone?: 'default' | 'green'
}) {
    // Proportional figures, no tabular-nums: Mona Sans's tabular zero is
    // slashed (DESIGN.md, "The Proportional Figures Rule").
    return (
        <div className="flex justify-between items-baseline gap-4 text-sm">
            <span className={tone === 'green' ? 'text-pine-700' : 'text-muted'}>{label}</span>
            <span
                className={`font-medium whitespace-nowrap ${
                    tone === 'green' ? 'text-pine-700' : 'text-ink'
                }`}
            >
                {value}
            </span>
        </div>
    )
}

// "Nov 9 – 11" or "Oct 30 – Nov 2", for the folded phone row.
function shortRange(startKey: string, endKey: string): string {
    const sameMonth = startKey.slice(0, 7) === endKey.slice(0, 7)
    const start = formatDateKey(startKey, { month: 'short', day: 'numeric' })
    const end = formatDateKey(endKey, sameMonth ? { day: 'numeric' } : { month: 'short', day: 'numeric' })
    return `${start} – ${end}`
}

export function TripSummaryCard({
    car,
    carId,
    search,
    quote,
    total,
}: {
    car: Car
    carId: string
    search: CheckoutSearch
    quote: TripQuote
    /** What the customer is actually charged — the server's total once it has
     *  arrived, the local quote before that. */
    total: number
}) {
    const savings = quote.discountAmount + quote.extraDiscountAmount

    // Gates the distance rows below. Read off the quote rather than the URL so
    // it can only be true once the extra is actually priced into the total.
    const unlimitedMiles = hasUnlimitedMileage(quote)

    // Below `lg` the card folds to one row, so the step, not a receipt, is the
    // first thing on a phone screen. The full card measured ~735px in a 664px
    // viewport. From `lg` up it's always open, beside the form.
    const [open, setOpen] = useState(false)
    const bodyId = useId()

    // Make Model Year with no trim, as everywhere a guest sees a car.
    const name = (
        <>
            <span className="font-bold">{car.make} {car.model}</span> {car.year}
        </>
    )

    return (
        <div className="bg-surface border border-line rounded-2xl">
            <button
                type="button"
                onClick={() => setOpen(o => !o)}
                aria-expanded={open}
                aria-controls={bodyId}
                className="lg:hidden w-full flex items-center gap-3 p-4 text-left cursor-pointer"
            >
                <img
                    src={carMainImageUrl(carId)}
                    alt=""
                    className="w-14 h-10 object-cover rounded-md flex-shrink-0"
                    decoding="async"
                />
                <span className="flex-1 min-w-0">
                    <span className="block text-sm text-ink truncate">{name}</span>
                    <span className="block text-sm text-muted">{shortRange(search.startDate, search.endDate)}</span>
                </span>
                <span className="text-right">
                    <span className="block text-base font-bold text-ink">{formatMoney(total)}</span>
                    <span className="flex items-center justify-end gap-0.5 text-xs text-muted">
                        {open ? 'Hide details' : 'Details'}
                        <ChevronDown size={14} aria-hidden="true" className={open ? 'rotate-180 transition-transform' : 'transition-transform'} />
                    </span>
                </span>
            </button>

            <div id={bodyId} className={`${open ? 'block' : 'hidden'} lg:block p-5 border-t border-line lg:border-t-0`}>
            {/* ── Car ─────────────────────────────────────────────────────── */}
            <div className="hidden lg:flex gap-4 items-start">
                <p className="flex-1 min-w-0 text-ink leading-tight">{name}</p>
                <img
                    src={carMainImageUrl(carId)}
                    alt=""
                    className="w-24 h-16 object-cover rounded-lg flex-shrink-0"
                    loading="lazy"
                    decoding="async"
                />
            </div>

            {/* ── When & where ────────────────────────────────────────────── */}
            <div className="lg:mt-5 space-y-3">
                <div className="flex gap-3">
                    <CalendarDays size={18} aria-hidden="true" className="text-muted flex-shrink-0 mt-0.5" />
                    <div className="text-sm text-ink leading-relaxed">
                        <p>{formatWhen(search.startDate, search.startTime)}</p>
                        <p>{formatWhen(search.endDate, search.endTime)}</p>
                    </div>
                </div>
                <div className="flex gap-3">
                    <MapPin size={18} aria-hidden="true" className="text-muted flex-shrink-0 mt-0.5" />
                    <p className="text-sm text-ink">{search.pickupLocation}</p>
                </div>
            </div>

            {/* ── Price breakdown ─────────────────────────────────────────── */}
            {/* Row order mirrors the arithmetic in calculateTripPrice, so the
                column reads top to bottom as the total being built: subtotal,
                then what comes off it, then what goes on top. */}
            <div className="mt-5 pt-5 border-t border-line space-y-2.5">
                <Row
                    label={`${quote.billableDays} ${quote.billableDays === 1 ? 'day' : 'days'}`}
                    value={formatMoney(quote.subtotal)}
                />
                {/* Daily prices vary by date (pricing.ts#dailyPrice); say so when
                    this trip's do, so a higher total than the car page's "/ day"
                    figure isn't a surprise. */}
                {adjustedDaysNote(quote.days) && (
                    <p className="-mt-1.5 text-xs text-muted">{adjustedDaysNote(quote.days)}</p>
                )}

                {quote.discountAmount > 0 && (
                    <Row
                        tone="green"
                        label={`${quote.discountLabel} (${formatPercent(quote.discountPercent)})`}
                        value={`−${formatMoney(quote.discountAmount)}`}
                    />
                )}

                {quote.extraDiscountAmount > 0 && (
                    <Row
                        tone="green"
                        label={`${quote.extraDiscountLabel} (${formatPercent(quote.extraDiscountPercent)})`}
                        value={`−${formatMoney(quote.extraDiscountAmount)}`}
                    />
                )}

                {quote.surchargeAmount > 0 && (
                    <Row
                        label={`${quote.surchargeLabel} (${formatPercent(quote.surchargePercent)})`}
                        value={`+${formatMoney(quote.surchargeAmount)}`}
                    />
                )}

                {quote.refundableSurchargeAmount > 0 && (
                    <Row
                        label={quote.refundableSurchargeLabel}
                        value={`+${formatMoney(quote.refundableSurchargeAmount)}`}
                    />
                )}

                {quote.pickupFee > 0 && (
                    <Row label={quote.pickupFeeLabel} value={`+${formatMoney(quote.pickupFee)}`} />
                )}

                {/* Alongside the pickup fee rather than up with the discounts,
                    because that's where they sit in the arithmetic: added last,
                    never discounted. Each carries its own snapshotted name, so
                    an extra retired from the catalogue still renders. */}
                {quote.extras.map((extra) => (
                    <Row
                        key={extra.id}
                        label={
                            extra.billing === 'per-day'
                                ? `${extra.name} (${extra.quantity} ${extra.quantity === 1 ? 'day' : 'days'})`
                                : extra.name
                        }
                        value={`+${formatMoney(extra.amount)}`}
                    />
                ))}

                {displayTaxLines(quote.taxLines).map((tax) => (
                    <Row
                        key={tax.id}
                        label={tax.label}
                        value={`+${formatMoney(tax.amount)}`}
                    />
                ))}

                {/* Not a price line — it sits below the taxes and above the
                    Trip total divider, and never enters the total. The overage
                    is settled after the trip against a real odometer reading. */}
                <div>
                    <Row
                        label="Distance included"
                        value={
                            unlimitedMiles
                                ? 'Unlimited'
                                : `${formatMiles(milesIncluded(quote.billableDays))} miles`
                        }
                    />
                    {/* Suppressed outright when the guest bought unlimited
                        mileage. Quoting a per-mile charge under an allowance
                        they paid to remove is the one thing this row must never
                        do — it's the charge they were sold out of. */}
                    {!unlimitedMiles && (
                        <p className="text-xs text-muted mt-1">
                            Over that, ${distanceFeeForTrip(car, quote, Number(car.price_per_day)).toFixed(2)} a mile.
                        </p>
                    )}
                </div>
            </div>

            {/* ── Total ───────────────────────────────────────────────────── */}
            <div className="mt-5 pt-5 border-t border-line flex justify-between items-baseline">
                <span className="font-bold text-ink">Trip total</span>
                <span className="text-xl font-bold text-ink">{formatMoney(total)}</span>
            </div>

            {savings > 0 && (
                <div className="mt-5 flex gap-3 items-start bg-pine-50 rounded-xl p-4">
                    <Tag size={18} aria-hidden="true" className="text-pine-500 flex-shrink-0 mt-0.5" />
                    <div>
                        <p className="text-sm font-bold text-pine-700">
                            You're saving {formatMoney(savings)}
                        </p>
                        <p className="text-xs text-pine-700 mt-0.5">
                            {[quote.discountLabel, quote.extraDiscountLabel]
                                .filter(Boolean)
                                .join(' and ')}{' '}
                            applied.
                        </p>
                    </div>
                </div>
            )}

            {/* ── Your hosts ──────────────────────────────────────────────── */}
            {/* The one place checkout names the owners and how to reach
                them (Liam, 2026-10-28: once is enough, not in the header too). */}
            <div className="mt-5 pt-5 border-t border-line flex items-center gap-3">
                <img
                    src="/owners-thumb.jpg"
                    alt="Jed and Nick, the owners of Bluefin Rentals."
                    width={240}
                    height={178}
                    loading="lazy"
                    className="w-12 h-9 flex-shrink-0 rounded-md object-cover"
                />
                <p className="text-sm text-muted">
                    You're booking with {HOSTS}. Questions?{' '}
                    <a href={CONTACT_SMS_HREF} className="text-ink underline underline-offset-2 hover:text-muted whitespace-nowrap">
                        Text {CONTACT_PHONE}
                    </a>
                </p>
            </div>
            </div>
        </div>
    )
}
