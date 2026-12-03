// Verification for src/lib/cancellation-policy.ts — the refund arithmetic.
//
//   npx tsx scripts/verify-cancellation-policy.ts
//   (or: node --experimental-strip-types scripts/verify-cancellation-policy.ts)
//
// There is no test framework in this repo, so this is a plain script: it prints
// a table and exits non-zero on failure. It exists because this module decides
// how much of a customer's money to give back, a mistake is a real financial
// error rather than a rendering glitch, and the rules are subtle enough that
// one already slipped through — see the INVARIANT section at the bottom.
//
// No network, no database, no Stripe. Pure arithmetic.

import {
    refundForCancellation,
    effectiveFreeCancellationDeadline,
    laterChargeRefund,
    laterChargesRefundTotal,
    cancelDecisionFor,
    ledgerActionOnCancel,
    refundableRateOffered,
    bookableRate,
    type CancelDecision,
    type LaterCharge,
    type LedgerAction,
    type RefundInput,
} from '../src/lib/cancellation-policy.ts'
import type { ChargeKind, ChargeStatus } from '../src/lib/charges.ts'
import { Constants } from '../src/lib/database.types.ts'
import type { TripQuote } from '../src/lib/pricing.ts'
import type { BookingRate } from '../src/lib/booking-rate.ts'

const H = 60 * 60 * 1000
const D = 24 * H

const results: boolean[] = []
const pass = (ok: boolean, name: string, detail = '') => {
    results.push(ok)
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}`)
    if (detail) console.log(`        ${detail}`)
}

/** A quote whose parts add up, so the fee basis is exercised for real. */
function quote(o: {
    rate: BookingRate; days: number; subtotal: number
    discount?: number; surcharge?: number; premium?: number; pickup?: number
    extras?: number
}): TripQuote {
    const discount = o.discount ?? 0
    const surcharge = o.surcharge ?? 0
    const premium = o.premium ?? 0
    const pickup = o.pickup ?? 0
    const extras = o.extras ?? 0
    return {
        extras: extras
            ? [{ id: 'prepaid-refuel', name: 'Prepaid refuel', billing: 'per-trip' as const,
                 unitPrice: extras, quantity: 1, amount: extras }]
            : [],
        extrasTotal: extras,
        days: [], billableDays: o.days, subtotal: o.subtotal,
        discountPercent: 0, discountLabel: null, discountAmount: discount,
        extraDiscountPercent: 0, extraDiscountLabel: null, extraDiscountAmount: 0,
        surchargePercent: 0, surchargeLabel: null, surchargeAmount: surcharge,
        bookingRate: o.rate,
        refundableSurchargeAmount: premium, refundableSurchargeLabel: premium ? 'Refundable rate' : null,
        pickupFee: pickup, pickupFeeLabel: pickup ? 'Delivery' : null,
        total: o.subtotal - discount + surcharge + premium + pickup + extras,
    } as TripQuote
}

/**
 * A quote as stored before extras existed — no `extras` key at all. Typed
 * through `any` deliberately: the point is to exercise the row shape that is
 * actually in the database, which no longer satisfies TripQuote.
 */
function legacyQuote(o: Parameters<typeof quote>[0]): TripQuote {
    const { extras, extrasTotal, ...rest } = quote(o) as any
    return rest as TripQuote
}

// ── The reference trip ───────────────────────────────────────────────────────
// 5 days, $250 subtotal, $25 discount, $30 delivery, refundable (+$22.50).
// tripPrice $225 -> $45/day. Total $277.50.
const Q5 = quote({ rate: 'refundable', days: 5, subtotal: 250, discount: 25, premium: 22.5, pickup: 30 })
const START = new Date('2026-10-01T15:00:00Z')
const END = new Date('2026-10-06T15:00:00Z')

function run(name: string, over: Partial<RefundInput>, expect: Record<string, unknown>) {
    const base: RefundInput = {
        rate: 'refundable', bookedAt: new Date('2026-09-01T12:00:00Z'),
        tripStart: START, tripEnd: END, quote: Q5, totalPaid: 277.5,
    }
    const got = refundForCancellation({ ...base, ...over })
    const bad = Object.entries(expect).filter(([k, v]) => (got as any)[k] !== v)
    pass(bad.length === 0, name,
        `kind=${got.kind} refund=${got.refundAmount} fee=${got.cancellationFee} premium=${got.retainedPremium} reason=${got.reason}` +
        (bad.length ? `\n        expected ` + bad.map(([k, v]) => `${k}=${v}`).join(', ') : ''))
}

console.log('\n=== FREE WINDOW ===')
run('refundable, 25h before start -> full', { now: new Date(START.getTime() - 25 * H) },
    { kind: 'full', refundAmount: 277.5, reason: 'within-free-window' })
run('refundable, 23h before start -> partial (1-day fee)', { now: new Date(START.getTime() - 23 * H) },
    { kind: 'partial', refundAmount: 210, cancellationFee: 45, retainedPremium: 22.5 })

const booked = new Date('2026-09-01T12:00:00Z')
run('non-refundable, 23h after booking -> full', { rate: 'non-refundable', now: new Date(booked.getTime() + 23 * H) },
    { kind: 'full', refundAmount: 277.5, reason: 'non-refundable-grace' })
run('non-refundable, 25h after booking -> none', { rate: 'non-refundable', now: new Date(booked.getTime() + 25 * H) },
    { kind: 'none', refundAmount: 0, reason: 'non-refundable' })

console.log('\n=== LATE BOOKING (inside the 24h window) ===')
const late = new Date(START.getTime() - 12 * H)
run('booked 12h ahead, cancelled 30min later -> full', { bookedAt: late, now: new Date(late.getTime() + 30 * 60000) },
    { kind: 'full', reason: 'late-booking-grace' })
run('booked 12h ahead, cancelled 90min later -> partial', { bookedAt: late, now: new Date(late.getTime() + 90 * 60000) },
    { kind: 'partial', refundAmount: 210, cancellationFee: 45 })

console.log('\n=== FEE TIERS ===')
// 2 days, $100 subtotal, no delivery, +$10 premium -> $50/day, half-day fee $25.
const Q2 = quote({ rate: 'refundable', days: 2, subtotal: 100, premium: 10 })
run('2-day trip past window -> HALF-day fee', {
    quote: Q2, totalPaid: 110, tripEnd: new Date(START.getTime() + 2 * D),
    now: new Date(START.getTime() - 2 * H),
}, { kind: 'partial', cancellationFee: 25, refundAmount: 75, retainedPremium: 10 })
run('3-day trip past window -> FULL-day fee', {
    quote: quote({ rate: 'refundable', days: 3, subtotal: 150 }), totalPaid: 150,
    tripEnd: new Date(START.getTime() + 3 * D), now: new Date(START.getTime() - 2 * H),
}, { kind: 'partial', cancellationFee: 50, refundAmount: 100 })

console.log('\n=== DELIVERY FEE IS REFUNDED IN FULL (divergence from Turo) ===')
run('delivery fee returns whole on a partial refund', { now: new Date(START.getTime() - 23 * H) },
    { refundAmount: 210 })
pass(210 === 225 - 45 + 30, 'refund = tripPrice - fee + delivery', '225 - 45 + 30 = 210')

console.log('\n=== EXTRAS ARE REFUNDED IN FULL ===')
// Same reasoning as the delivery fee: a prepaid tank or a child seat is a
// service rendered during a trip, so a trip that never runs bought none of it.
// This section exists because the refund used to be computed from named quote
// fields only, which silently omitted extras and short-changed the guest by
// exactly the amount they spent on them.
const Q5X = quote({ rate: 'refundable', days: 5, subtotal: 250, discount: 25, premium: 22.5, pickup: 30, extras: 45 })
run('extras return whole on a partial refund', {
    quote: Q5X, totalPaid: 322.5, now: new Date(START.getTime() - 23 * H),
}, { kind: 'partial', refundAmount: 255, cancellationFee: 45, retainedPremium: 22.5 })
pass(255 === 225 - 45 + 30 + 45, 'refund = tripPrice - fee + delivery + extras', '225 - 45 + 30 + 45 = 255')

// The cancellation fee is a fraction of the trip, so buying extras must not
// make it larger — otherwise the extras would partly pay for their own refund.
run('extras do not inflate the cancellation fee', {
    quote: Q5X, totalPaid: 322.5, now: new Date(START.getTime() - 23 * H),
}, { cancellationFee: 45 })

// Extras are excluded from the free-window path too — that refunds everything
// regardless, and must not stop at the pre-extras total.
run('free window refunds the extras as well', {
    quote: Q5X, totalPaid: 322.5, now: new Date(START.getTime() - 25 * H),
}, { kind: 'full', refundAmount: 322.5 })

console.log('\n=== LEGACY QUOTES WITHOUT AN EXTRAS KEY ===')
// Rows written before extras existed have no `extras` key. feeBasis must treat
// that as zero rather than NaN — a NaN refund propagates to Math.round and then
// to a Stripe amount, which is the worst possible place to find out.
const QLegacy = legacyQuote({ rate: 'refundable', days: 5, subtotal: 250, discount: 25, premium: 22.5, pickup: 30 })
run('missing extras key behaves as zero, not NaN', {
    quote: QLegacy, totalPaid: 277.5, now: new Date(START.getTime() - 23 * H),
}, { kind: 'partial', refundAmount: 210, cancellationFee: 45 })

console.log('\n=== TRIP STARTED / ADMIN ===')
run('at trip start -> none', { now: START }, { kind: 'none', reason: 'after-trip-start' })
run('after trip start -> none', { now: new Date(START.getTime() + H) }, { kind: 'none', reason: 'after-trip-start' })
run('admin past window -> full', { now: new Date(START.getTime() - H), byAdmin: true },
    { kind: 'full', refundAmount: 277.5, reason: 'admin-initiated' })
run('admin, non-refundable past grace -> full', { rate: 'non-refundable', byAdmin: true, now: new Date(START.getTime() - H) },
    { kind: 'full', refundAmount: 277.5, reason: 'admin-initiated' })
run('admin, after trip start -> full', { byAdmin: true, now: new Date(START.getTime() + D) },
    { kind: 'full', reason: 'admin-initiated' })

console.log('\n=== LEGACY ROWS (no price_quote) ===')
run('null quote -> estimated partial', { quote: null, now: new Date(START.getTime() - 2 * H) },
    { kind: 'partial', estimated: true, cancellationFee: 55.5, refundAmount: 222 })
run('zero total -> no negative refund', { totalPaid: 0, quote: null, now: new Date(START.getTime() - 2 * H) },
    { refundAmount: 0 })

console.log('\n=== DEADLINE CLAMP ===')
const veryLate = new Date(START.getTime() - 2 * H)
const dl = effectiveFreeCancellationDeadline('non-refundable', { bookedAt: veryLate, tripStart: START })
pass(dl.getTime() <= START.getTime(), 'grace never lands past trip start',
    `deadline=${dl.toISOString()} tripStart=${START.toISOString()}`)

// ── The invariant that caught a real inversion ───────────────────────────────
//
// Non-refundable's grace runs 24h from BOOKING; refundable's deadline runs 24h
// before TRIP START. Before effectiveFreeCancellationDeadline capped the former
// by the latter, they crossed on any booking made under ~48h ahead, and the
// guest who paid REFUNDABLE_SURCHARGE for flexibility got a SMALLER share back
// than one who hadn't. 21 of 67 sampled live scenarios were inverted, including
// every same-day booking.
console.log('\n=== INVARIANT: refundable is never worse than non-refundable ===')
let inversions = 0
let checked = 0
const worst: string[] = []
for (const leadH of [3, 4, 6, 8, 12, 16, 20, 23, 24, 25, 26, 30, 36, 42, 47, 48, 50, 60, 72, 96, 120, 240]) {
    for (const cancelH of [0.1, 0.5, 1, 1.5, 2, 3, 5, 8, 10, 15, 20, 23, 24, 25, 30, 40, 47, 60, 100]) {
        const bookedAt = new Date('2026-09-10T12:00:00Z')
        const tripStart = new Date(bookedAt.getTime() + leadH * H)
        const tripEnd = new Date(tripStart.getTime() + 8 * H)
        const now = new Date(bookedAt.getTime() + cancelH * H)
        if (now >= tripStart) continue

        const nr = refundForCancellation({
            rate: 'non-refundable', bookedAt, tripStart, tripEnd,
            quote: quote({ rate: 'non-refundable', days: 1, subtotal: 120 }), totalPaid: 120, now,
        })
        const r = refundForCancellation({
            rate: 'refundable', bookedAt, tripStart, tripEnd,
            quote: quote({ rate: 'refundable', days: 1, subtotal: 120, premium: 12 }), totalPaid: 132, now,
        })
        checked++
        // Compare as a share of what each guest actually paid.
        if (r.refundAmount / 132 < nr.refundAmount / 120 - 1e-9) {
            inversions++
            if (worst.length < 3) {
                worst.push(`booked ${leadH}h ahead, cancelled ${cancelH}h later: ` +
                    `non-refundable $${nr.refundAmount.toFixed(2)} (${(nr.refundAmount / 120 * 100).toFixed(0)}%) vs ` +
                    `refundable $${r.refundAmount.toFixed(2)} (${(r.refundAmount / 132 * 100).toFixed(0)}%)`)
            }
        }
    }
}
pass(inversions === 0, `no inversion across ${checked} lead-time x cancel-time combinations`,
    inversions ? worst.join('\n        ') : `${checked} combinations checked`)

// ── Which rates checkout offers (refundableRateOffered, bookableRate) ───────
// Decided 2026-12-03: inside 24 hours of pickup there is no choice, the trip is
// booked non-refundable with the one-hour grace (as Turo does).

{
    console.log('\nWhich rates checkout offers')
    const tripStart = new Date('2026-12-03T16:00:00Z')
    const ahead = (hours: number) => ({ bookedAt: new Date(tripStart.getTime() - hours * H), tripStart })
    pass(refundableRateOffered(ahead(48)), 'two days ahead: refundable offered')
    pass(refundableRateOffered(ahead(24)), 'exactly 24 hours ahead: refundable offered')
    pass(!refundableRateOffered(ahead(23.99)), 'just inside 24 hours: not offered')
    pass(!refundableRateOffered(ahead(10.4)), 'the 2026-12-02 rehearsal booking (10.4h ahead): not offered')
    pass(bookableRate('refundable', ahead(10)) === 'non-refundable', 'a late request for refundable is booked non-refundable')
    pass(bookableRate('refundable', ahead(30)) === 'refundable', 'an early request for refundable is honoured')
    pass(bookableRate('non-refundable', ahead(30)) === 'non-refundable', 'non-refundable is always honoured')
    // Whenever refundable isn't offered, the one window left is the late-booking
    // grace, so the single line checkout shows is the deadline enforced.
    let wrong = 0
    for (let hours = 0.5; hours < 24; hours += 0.5) {
        const times = ahead(hours)
        const deadline = effectiveFreeCancellationDeadline('non-refundable', times).getTime()
        const grace = Math.min(times.bookedAt.getTime() + H, tripStart.getTime())
        if (refundableRateOffered(times) || deadline !== grace) wrong++
    }
    pass(wrong === 0, 'every lead under 24h: no choice, and the free window is the 1-hour grace')
}

// ── Charges made after booking (laterChargeRefund) ──────────────────────────
// Extensions follow the trip's outcome; later extras follow the checkout-extras
// rule. ImportantFiles/cancellation-and-refunds.md.
console.log('\nLater charges')
{
    const extension: LaterCharge = {
        id: 'e', kind: 'extension', amount: 110, tax: 0, captured: 110, refunded: 0, refundablePremium: 10,
    }
    const extra: LaterCharge = {
        id: 'x', kind: 'extra', amount: 25, tax: 0, captured: 25, refunded: 0, refundablePremium: 0,
    }
    pass(laterChargeRefund({ kind: 'full' }, extension) === 110, 'extension, trip refunded in full -> all back')
    pass(laterChargeRefund({ kind: 'none' }, extension) === 0, 'extension, trip refunded nothing -> nothing back')
    pass(laterChargeRefund({ kind: 'partial' }, extension) === 100,
        'extension, late refundable cancellation -> all but its refundable premium')
    pass(laterChargeRefund({ kind: 'partial' }, extra) === 25, 'later extra, partial -> in full (as checkout extras)')
    pass(laterChargeRefund({ kind: 'none' }, extra) === 0, 'later extra, none -> nothing (as checkout extras)')
    pass(laterChargeRefund({ kind: 'full' }, { ...extension, refunded: 40 }) === 70,
        'never refunds more than is left on the charge')
    pass(laterChargeRefund({ kind: 'partial' }, { ...extension, tax: 11, captured: 121 }) === 110,
        'partial keeps the premium and the tax on it: 121 - (10 x 1.1) = 110')
    pass(laterChargesRefundTotal({ kind: 'full' }, [extension, extra]) === 135, 'totals add up')
}

// ── Which bookings can be cancelled (cancelDecisionFor) ─────────────────────
// Every status a booking can hold. A cancelled trip being cancellable again is
// what let a second click revive a refunded trip to `confirmed` (2026-10-06).
console.log('\nCancellable statuses')
{
    // Keyed by the generated enum, so a new booking status fails here until
    // someone decides whether it can be cancelled.
    const expected: Record<(typeof Constants.public.Enums.booking_status)[number], CancelDecision> = {
        confirmed: 'cancel-trip',
        pending: 'discard-hold',
        canceled: 'already-done',
        expired: 'already-done',
        failed: 'already-done',
        completed: 'refuse',
    }
    for (const status of Constants.public.Enums.booking_status) {
        const want = expected[status]
        const got = cancelDecisionFor(status)
        pass(got === want, `${status} -> ${want}`, got === want ? '' : `got ${got}`)
    }
}

// ── What a cancellation does to each ledger row (ledgerActionOnCancel) ──────
// Every kind × status. The rows that matter most: nothing unfinished may be
// left payable (it could land on the card after the trip is off), a deposit on
// the card is released, owners' charges are never touched.
console.log('\nLedger rows on cancellation')
{
    const kinds: ChargeKind[] = ['deposit', 'extension', 'extra', 'adjustment']
    const statuses: ChargeStatus[] = ['requires_payment', 'processing', 'authorized', 'succeeded', 'failed', 'canceled']
    const want = (kind: ChargeKind, status: ChargeStatus): LedgerAction => {
        if (kind === 'adjustment') return 'leave'
        if (status === 'failed' || status === 'canceled') return 'leave'
        if (kind === 'deposit') {
            if (status === 'authorized') return 'release-hold'
            if (status === 'succeeded') return 'leave' // captured: the owners kept it on purpose
            return 'abandon'
        }
        return status === 'succeeded' ? 'refund' : 'abandon'
    }
    let wrong = 0
    for (const kind of kinds) {
        for (const status of statuses) {
            const got = ledgerActionOnCancel({ kind, status })
            const expect = want(kind, status)
            if (got !== expect) {
                wrong++
                pass(false, `${kind} ${status} -> ${expect}`, `got ${got}`)
            }
        }
    }
    pass(wrong === 0, `all ${kinds.length * statuses.length} kind x status combinations`)
    pass(ledgerActionOnCancel({ kind: 'deposit', status: 'requires_payment' }) === 'abandon',
        'deposit waiting on 3D Secure is cancelled, not left payable')
    pass(ledgerActionOnCancel({ kind: 'adjustment', status: 'requires_payment' }) === 'leave',
        "owners' unpaid charge is left alone (refunded or waived by hand)")
}

const failed = results.filter(r => !r).length
console.log(`\n${results.length - failed}/${results.length} passed\n`)
process.exit(failed === 0 ? 0 : 1)