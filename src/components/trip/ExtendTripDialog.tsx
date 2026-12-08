import { useEffect, useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { finishChargePayment, quoteTripExtension, requestTripExtension } from '@/lib/payments'
import { stripePromise } from '@/lib/stripe-client'
import { BUSINESS_CLOSE_MINUTES, BUSINESS_OPEN_MINUTES, SLOT_MINUTES } from '@/lib/availability'
import { EXTENSION_REQUEST_CUTOFF_MINUTES } from '@/lib/extension'
import { displayTaxLines } from '@/lib/tax'
import { businessDateKey, formatBusinessDateTime, formatMinutesOfDay } from '@/lib/dates'
import { DialogError, ModalShell, Money, dialogInputClass, primaryButtonClass, secondaryButtonClass } from './ModalShell'
import { OwnerChargeWarning } from '@/components/admin/OwnerChargeWarning'
import { DatePicker } from '@/components/DatePicker'
import { dateKeyToLocalDate } from '@/lib/pricing'
import { Busy } from '@/components/Spinner'

// Extending a trip (ImportantFiles/extensions.md).
//
// Every figure shown is the server's: quoteTripExtension runs the exact function
// requestTripExtension charges with, so the preview is the price. Nothing about
// the price is sent back up — only the new end.

type Preview = Awaited<ReturnType<typeof quoteTripExtension>>

const TIME_OPTIONS: { value: string; label: string }[] = (() => {
    const options = []
    for (let m = BUSINESS_OPEN_MINUTES; m <= BUSINESS_CLOSE_MINUTES; m += SLOT_MINUTES) {
        options.push({ value: `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`, label: formatMinutesOfDay(m) })
    }
    return options
})()

export function ExtendTripDialog({
    bookingId,
    currentEnd,
    forGuest,
    onClose,
    onDone,
}: {
    bookingId: string
    currentEnd: string
    /**
     * Set when an owner extends a guest's trip from the reservation page. The
     * server applies it outright (never a last-hour request) and charges the
     * card off-session, so the dialog warns first.
     */
    forGuest?: { name: string }
    onClose: () => void
    /** Awaited: the button keeps spinning until the page has refreshed. */
    onDone: (message: string) => void | Promise<unknown>
}) {
    const minDate = useMemo(() => businessDateKey(currentEnd), [currentEnd])
    const [date, setDate] = useState(minDate)
    const [time, setTime] = useState('')
    const [preview, setPreview] = useState<Preview | null>(null)
    const [quoting, setQuoting] = useState(false)
    const [working, setWorking] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [payLinkChargeId, setPayLinkChargeId] = useState<string | null>(null)

    // Re-quote whenever the choice changes. Stale answers are dropped so a slow
    // response can't overwrite the price for a newer choice.
    useEffect(() => {
        if (!date || !time) {
            setPreview(null)
            return
        }
        let current = true
        setQuoting(true)
        setError(null)
        quoteTripExtension({ data: { bookingId, newEndDate: date, newEndTime: time } })
            .then(p => { if (current) setPreview(p) })
            .catch((e: unknown) => {
                if (!current) return
                setPreview(null)
                setError(e instanceof Error ? e.message : 'Could not price that extension.')
            })
            .finally(() => { if (current) setQuoting(false) })
        return () => { current = false }
    }, [bookingId, date, time])

    const confirm = async () => {
        if (!preview) return
        setWorking(true)
        setError(null)
        try {
            const result = await requestTripExtension({ data: { bookingId, newEndDate: date, newEndTime: time } })
            let extension = result.extension

            if (result.needsAction && result.clientSecret && extension.charge_id) {
                const stripe = await stripePromise
                if (!stripe) throw new Error('Could not load the payment form.')
                const { error: actionError } = await stripe.handleNextAction({ clientSecret: result.clientSecret })
                const finished = await finishChargePayment({ data: { bookingId, chargeId: extension.charge_id } })
                if (finished.extension) extension = finished.extension
                if (actionError) {
                    setPayLinkChargeId(extension.charge_id)
                    throw new Error(actionError.message ?? 'Your bank did not approve the payment.')
                }
            } else if (result.error) {
                if (forGuest) {
                    // Off-session: the guest has already been emailed a pay link.
                    // The pay page is theirs to use, not ours.
                    await onDone(`${forGuest.name}'s card was declined (${result.error}). They've been emailed a link to pay, and the added time is held for an hour.`)
                    return
                }
                if (extension.charge_id) setPayLinkChargeId(extension.charge_id)
                throw new Error(result.error)
            }

            const newEnd = formatBusinessDateTime(extension.to_end_time)
            // Awaited: the button spins until the page shows the new end.
            if (forGuest) {
                await onDone(extension.status === 'confirmed'
                    ? `Extended. The trip now ends ${newEnd}, and ${forGuest.name} has been emailed.`
                    : 'The extension is being processed. This page will update.')
            } else if (extension.status === 'confirmed') {
                await onDone(`Your trip now ends ${newEnd}.`)
            } else if (extension.status === 'requested') {
                await onDone(`Request sent. Your card is held for $${Number(extension.amount).toFixed(2)} until Bluefin answers; nothing is charged if they decline.`)
            } else {
                await onDone('Your extension is being processed. This page will update.')
            }
        } catch (e: unknown) {
            setError(e instanceof Error ? e.message : 'The extension did not go through.')
            setWorking(false)
        }
    }

    const quote = preview?.quote

    return (
        <ModalShell
            title={forGuest ? `Extend ${forGuest.name}'s trip` : 'Extend your trip'}
            onClose={onClose}
            busy={working}
            footer={
                <>
                    <button type="button" onClick={onClose} disabled={working} className={secondaryButtonClass}>
                        Cancel
                    </button>
                    <button
                        type="button"
                        onClick={confirm}
                        disabled={!preview || quoting || working}
                        className={primaryButtonClass}
                    >
                        <Busy on={working}>
                            {working
                                ? 'Working…'
                                : !preview
                                    ? 'Extend trip'
                                    : preview.mode === 'request'
                                        ? `Request · hold $${preview.total.toFixed(2)}`
                                        : preview.total > 0
                                            ? `Extend · ${forGuest ? 'charge' : 'pay'} $${preview.total.toFixed(2)}`
                                            : 'Extend · no charge'}
                        </Busy>
                    </button>
                </>
            }
        >
            {forGuest ? (
                <p className="text-sm text-muted">
                    The trip ends {formatBusinessDateTime(currentEnd)}. Choose a new return time. If the car
                    is free the whole way, the trip is extended straight away and {forGuest.name} is emailed.
                </p>
            ) : (
                <p className="text-sm text-muted">
                    Your trip ends {formatBusinessDateTime(currentEnd)}. Choose a new return time. If the car
                    is free the whole way, the extension is confirmed straight away and charged to your card
                    on file.
                </p>
            )}

            <div className="grid grid-cols-2 gap-3">
                <div>
                    <span className="block text-sm font-semibold text-ink mb-1.5">Return date</span>
                    <DatePicker
                        className={dialogInputClass}
                        ariaLabel="Return date"
                        sheetTitle="Return date"
                        minDate={dateKeyToLocalDate(minDate) ?? undefined}
                        value={date}
                        onChange={setDate}
                        disabled={working}
                    />
                </div>
                <label className="block">
                    <span className="block text-sm font-semibold text-ink mb-1.5">Return time</span>
                    <select
                        className={dialogInputClass}
                        value={time}
                        onChange={(e) => setTime(e.target.value)}
                        disabled={working}
                    >
                        <option value="">Select time</option>
                        {TIME_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                </label>
            </div>

            {quoting && <p className="text-sm text-muted">Checking availability and price…</p>}

            {preview && quote && !quoting && (
                <div className="border border-line rounded-xl p-4 space-y-2 text-sm">
                    {preview.mode === 'request' && (
                        <p className="text-ink bg-subtle rounded-lg p-3">
                            Your trip ends within {EXTENSION_REQUEST_CUTOFF_MINUTES} minutes, so this is sent to
                            Bluefin as a request. Your card is held for the amount below and only charged if
                            they approve.
                        </p>
                    )}
                    {quote.days.length === 0 ? (
                        <p className="text-muted">
                            The extra time falls inside a day {forGuest ? 'that\'s' : 'you\'ve'} already paid
                            for, so there's nothing to charge.
                        </p>
                    ) : (
                        <>
                            <Row label={`${quote.days.length} added ${quote.days.length === 1 ? 'day' : 'days'}`} amount={quote.subtotal} />
                            {quote.discountAmount > 0 && <Row label={quote.discountLabel ?? 'Discount'} amount={-quote.discountAmount} />}
                            {quote.extraDiscountAmount > 0 && <Row label={quote.extraDiscountLabel ?? 'Discount'} amount={-quote.extraDiscountAmount} />}
                            {quote.refundableSurchargeAmount > 0 && <Row label={quote.refundableSurchargeLabel ?? 'Refundable rate'} amount={quote.refundableSurchargeAmount} />}
                            {quote.extras.map(extra => (
                                <Row key={extra.id} label={`${extra.name} (${extra.quantity} days)`} amount={extra.amount} />
                            ))}
                            {displayTaxLines(preview.taxLines).map(tax =><Row key={tax.id} label={tax.label} amount={tax.amount} />)}
                            <div className="border-t border-line pt-2 flex justify-between font-bold text-ink">
                                <span>Total</span>
                                <Money amount={preview.total} />
                            </div>
                        </>
                    )}
                </div>
            )}

            {forGuest && (!preview || preview.total > 0) && (
                <OwnerChargeWarning guestName={forGuest.name} amount={preview?.total ?? null} />
            )}

            <DialogError message={error} />

            {payLinkChargeId && (
                <Link
                    to="/trips/$bookingId/pay/$chargeId"
                    params={{ bookingId, chargeId: payLinkChargeId }}
                    className="block text-sm font-semibold text-pine-500 hover:underline"
                >
                    Pay with a different card →
                </Link>
            )}
        </ModalShell>
    )
}

function Row({ label, amount }: { label: string; amount: number }) {
    return (
        <div className="flex justify-between gap-4">
            <span className="text-muted">{label}</span>
            <Money amount={amount} className="text-ink" />
        </div>
    )
}