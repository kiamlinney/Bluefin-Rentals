// Verification for src/lib/tax.ts and how tax threads through pricing,
// receipts and refunds.
//
//   node --experimental-strip-types scripts/verify-tax.ts
//
// Plain script: prints each check, exits non-zero on failure. What it checks is
// arithmetic against the constants — it can't tell you whether a rate or a
// taxability rule is legally right. That is ImportantFiles/tax-todo.md.

import {
    calculateTax,
    displayTaxLines,
    isShortTermRental,
    RENTAL_FEE_APPLIES,
    SHORT_TERM_MAX_DAYS,
    TAXABILITY,
    taxJurisdictionForPickup,
} from '../src/lib/tax.ts'
import { calculateTripPrice, NO_PRICING_RULES } from '../src/lib/pricing.ts'
import { storedQuote } from '../src/lib/receipt.ts'
import { refundForCancellation } from '../src/lib/cancellation-policy.ts'

const results: boolean[] = []
const pass = (ok: boolean, name: string, detail = '') => {
    results.push(ok)
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}`)
    if (!ok && detail) console.log(`        ${detail}`)
}
const eq = (a: number, b: number) => Math.abs(a - b) < 0.005

console.log('Rates')
{
    const short = { shortTermRental: true } as const
    const sp = calculateTax([{ taxKey: 'trip', amount: 100 }], { jurisdiction: 'st-paul', ...short })
    // 9.875% sales tax (state 6.875 + city 1.5 + Ramsey transit 0.5 + Metro
    // transportation 0.75 + Metro housing 0.25) rounded once, plus 9.2% rental tax
    pass(eq(sp.total, 9.88 + 9.2), 'St. Paul, $100 short-term rental: 19.08', `${sp.total}`)
    pass(sp.lines.length === 6 && sp.lines.every(l => l.taxableAmount === 100), 'one line per tax, each on the whole base')

    const mpls = calculateTax([{ taxKey: 'trip', amount: 100 }], { jurisdiction: 'minneapolis', ...short })
    pass(eq(mpls.total, 9.03 + 9.2), 'Minneapolis (9.025%): 18.23', `${mpls.total}`)

    const msp = calculateTax([{ taxKey: 'trip', amount: 100 }], { jurisdiction: 'hennepin-county', ...short })
    pass(eq(msp.total, 8.53 + 9.2), 'MSP airport, Hennepin County (8.525%): 17.73', `${msp.total}`)

    const old = calculateTax([{ taxKey: 'trip', amount: 100 }], { jurisdiction: 'hennepin-msp', ...short })
    pass(eq(old.total, msp.total), "a quote stored with an old id ('hennepin-msp') is taxed as its area")

    // Rounded once at the combined rate (the Department's rule, tax-todo item 7):
    // $10 at 9.875% is 99 cents. Rounding each slice separately made it $1.00.
    const ten = calculateTax([{ taxKey: 'trip', amount: 10 }], { jurisdiction: 'st-paul', shortTermRental: false })
    pass(eq(ten.total, 0.99), '$10 in St. Paul: sales tax 0.99, rounded once', `${ten.total}`)
    const odd = calculateTax([{ taxKey: 'trip', amount: 123.45 }], { jurisdiction: 'st-paul', ...short })
    const sales = odd.lines.filter(l => l.id !== 'mn-rental-tax').reduce((s, l) => s + l.amount, 0)
    pass(eq(sales, 12.19) && odd.lines.every(l => Number.isInteger(Math.round(l.amount * 1e6) / 1e4)),
        '$123.45: the sales tax slices are whole cents adding to 12.19', `${sales}`)

    pass(!RENTAL_FEE_APPLIES && !sp.lines.some(l => l.id === 'mn-rental-fee'), 'the 5% rental fee is not charged (exempt, per RENTAL_FEE_APPLIES)')
}

console.log('\nWhat is taxed')
{
    const ctx = { jurisdiction: 'st-paul' as const, shortTermRental: true }
    pass(calculateTax([{ taxKey: 'damage', amount: 500 }], ctx).total === 0, 'damage reimbursement: not taxed')
    pass(calculateTax([{ taxKey: 'tolls', amount: 12 }], ctx).total === 0, 'tolls: not taxed')
    pass(calculateTax([{ taxKey: 'mileage', amount: 50 }], ctx).total > 0, 'mileage overage: taxed')
    const mixed = calculateTax([{ taxKey: 'trip', amount: 100 }, { taxKey: 'tolls', amount: 50 }], ctx)
    pass(mixed.lines[0]?.taxableAmount === 100, 'untaxed lines are left out of the base')
    pass(calculateTax([{ taxKey: 'unknown-thing', amount: 10 }], ctx).total === 0, 'an unknown kind is not taxed (as "other")')

    // Everything paid to us for the rental is taxed at the full rate; only
    // reimbursements, pass-throughs and the agreement's costs aren't
    // (decisions-log 113). A new key fails here until someone decides it.
    const UNTAXED = ['tolls', 'damage', 'other']
    for (const key of Object.keys(TAXABILITY)) {
        const tax = calculateTax([{ taxKey: key, amount: 100 }], ctx)
        const fullRate = tax.lines.length === calculateTax([{ taxKey: 'trip', amount: 100 }], ctx).lines.length
        pass(UNTAXED.includes(key) ? tax.total === 0 : tax.total > 0 && fullRate,
            `${key}: ${UNTAXED.includes(key) ? 'not taxed' : 'taxed, rental tax included'}`)
    }
}

console.log('\nShort-term rentals')
{
    pass(isShortTermRental(SHORT_TERM_MAX_DAYS) && !isShortTermRental(SHORT_TERM_MAX_DAYS + 1), `${SHORT_TERM_MAX_DAYS} days is short-term, ${SHORT_TERM_MAX_DAYS + 1} is not`)
    const long = calculateTax([{ taxKey: 'trip', amount: 100 }], { jurisdiction: 'st-paul', shortTermRental: false })
    pass(!long.lines.some(l => l.id === 'mn-rental-tax') && long.lines.every(l => l.placeholder), 'a long rental: sales tax only, flagged as unconfirmed')
}

console.log('\nWhere the car is picked up')
{
    pass(taxJurisdictionForPickup({ kind: 'home' }) === 'st-paul', 'home base -> St. Paul')
    pass(taxJurisdictionForPickup({ kind: 'listed', id: 'grand-hotel' }) === 'minneapolis', 'Grand Hotel -> Minneapolis')
    pass(taxJurisdictionForPickup({ kind: 'listed', id: 'msp' }) === 'hennepin-county', 'MSP -> Hennepin County (no city tax)')
    pass(taxJurisdictionForPickup({ kind: 'delivery', taxArea: 'roseville' }) === 'roseville', "delivery -> the address's own area")
    pass(taxJurisdictionForPickup({ kind: 'delivery' }) === 'st-paul', 'delivery not yet looked up -> home base')
}

console.log('\nIn a quote')
{
    const q = calculateTripPrice({
        startDate: '2026-11-02', startTime: '10:00', endDate: '2026-11-04', endTime: '10:00',
        basePricePerDay: 100, today: '2026-10-01', taxJurisdiction: 'st-paul', pricingRules: NO_PRICING_RULES,
    })
    pass(eq(q.preTaxTotal, 200) && eq(q.taxTotal, 38.15) && eq(q.total, 238.15),
        'a $200 trip in Saint Paul: 200 + 38.15 tax = 238.15', JSON.stringify({ pre: q.preTaxTotal, tax: q.taxTotal, total: q.total }))
    pass(eq(q.taxLines.reduce((s, l) => s + l.amount, 0), q.taxTotal), 'the tax lines add up to the tax total')
}

console.log('\nBookings from before tax')
{
    const legacy = storedQuote({ price_quote: {
        version: 1, billableDays: 2, days: [], subtotal: 200, discountPercent: 0, discountLabel: null, discountAmount: 0,
        extraDiscountPercent: 0, extraDiscountLabel: null, extraDiscountAmount: 0, surchargePercent: 0, surchargeLabel: null,
        surchargeAmount: 0, bookingRate: 'non-refundable', refundableSurchargeAmount: 0, refundableSurchargeLabel: null,
        pickupFee: 0, pickupFeeLabel: null, extras: [], extrasTotal: 0, total: 200,
    } } as any)!
    pass(legacy.taxTotal === 0 && legacy.taxLines.length === 0 && legacy.preTaxTotal === 200,
        'a version 1 quote reads as untaxed, its total unchanged')
}

console.log('\nRefunds')
{
    const q = calculateTripPrice({
        startDate: '2026-11-02', startTime: '10:00', endDate: '2026-11-06', endTime: '10:00',
        basePricePerDay: 100, today: '2026-10-01', bookingRate: 'refundable', taxJurisdiction: 'st-paul', pricingRules: NO_PRICING_RULES,
    })
    // Late refundable cancellation: one day's fee kept, premium kept.
    const outcome = refundForCancellation({
        rate: 'refundable',
        bookedAt: new Date('2026-10-01T15:00:00Z'),
        tripStart: new Date('2026-11-02T15:00:00Z'),
        tripEnd: new Date('2026-11-06T15:00:00Z'),
        quote: q,
        totalPaid: q.total,
        now: new Date('2026-11-02T03:00:00Z'),
    })
    const preTaxRefund = q.preTaxTotal - q.refundableSurchargeAmount - outcome.cancellationFee
    const expected = Math.round((preTaxRefund + q.taxTotal * preTaxRefund / q.preTaxTotal) * 100) / 100
    pass(outcome.kind === 'partial' && eq(outcome.refundAmount, expected),
        'a partial refund returns the tax on the refunded share', `${outcome.refundAmount} vs ${expected}`)
}

console.log('\nHow tax is shown')
{
    // The trip that raised it: $176.73 picked up at the home base.
    const tax = calculateTax([{ taxKey: 'trip', amount: 176.73 }], { jurisdiction: 'st-paul', shortTermRental: true })
    const shown = displayTaxLines(tax.lines)
    pass(shown.length === 2, 'Saint Paul shows two lines, not five', shown.map(l => l.label).join(' | '))
    pass(shown[0]?.label === 'Sales tax (9.875%)' && eq(shown[0].amount, 17.45),
        'the four sales tax slices show as one: Sales tax (9.875%) $17.45', `${shown[0]?.label} ${shown[0]?.amount}`)
    pass(shown[1]?.label === 'Minnesota rental vehicle tax (9.2%)' && eq(shown[1].amount, 16.26),
        'the rental tax stays its own line: $16.26', `${shown[1]?.label} ${shown[1]?.amount}`)
    pass(eq(shown.reduce((s, l) => s + l.amount, 0), tax.total), 'grouping never changes the total charged')

    const mpls = displayTaxLines(calculateTax([{ taxKey: 'trip', amount: 100 }], { jurisdiction: 'minneapolis', shortTermRental: true }).lines)
    pass(mpls[0]?.label === 'Sales tax (9.025%)', 'Minneapolis sales tax shows as 9.025%', `${mpls[0]?.label}`)
}

const failed = results.filter(r => !r).length
console.log(`\n${results.length - failed}/${results.length} passed\n`)
process.exit(failed === 0 ? 0 : 1)
