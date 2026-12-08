// The admin tax report (/admin/business/tax-information): the CSV rows the
// return is filed from, the gross sales, and the month summaries the page leads
// with. The summaries are a different view of the same rows, so a month's "You
// owe" must always equal the sum of the CSV's Net tax for that month.
//
// The rules (tax-todo.md item 7, answered 2026-12-07): a refund counts in the
// month it was given, not the sale's; gross sales include untaxed sales.

import { describe, expect, it } from 'vitest'
import { calculateTax, type TaxContext } from '../src/lib/tax'
import { roundMoney } from '../src/lib/money'
import {
    buildSalesTotals,
    buildTaxMonths,
    buildTaxReport,
    salesTotalsCsv,
    taxReportCsv,
    type TaxedSale,
    type TaxRefund,
} from '../src/lib/tax-report'

function sale(
    month: string,
    source: TaxedSale['source'],
    reference: string,
    amount: number,
    context: TaxContext,
    taxKey = 'trip',
): TaxedSale {
    const tax = calculateTax([{ taxKey, amount }], context)
    return {
        month,
        source,
        reference,
        bookingId: `booking-${reference}`,
        date: `${month}-15T12:00:00Z`,
        jurisdiction: context.jurisdiction,
        total: roundMoney(amount + tax.total),
        refunded: 0,
        taxLines: tax.lines,
    }
}

function refund(month: string, reference: string, of: TaxedSale, amount: number): TaxRefund {
    of.refunded = roundMoney(of.refunded + amount)
    return { month, date: `${month}-20T12:00:00Z`, reference, amount, sale: of }
}

const ST_PAUL: TaxContext = { jurisdiction: 'st-paul', shortTermRental: true, date: '2026-10-15' }
const MINNEAPOLIS: TaxContext = { jurisdiction: 'minneapolis', shortTermRental: true, date: '2026-10-15' }

// October: a St. Paul trip; a Minneapolis trip refunded 60% in November; a
// 30-day trip (no rental tax); a trip partly refunded the same month.
// November: a mileage overage; a damage charge (untaxed); and the full refund
// of a September trip, which isn't among this year's report's sales.
const A = sale('2026-10', 'checkout', 'a', 400, ST_PAUL)
const B = sale('2026-10', 'checkout', 'b', 250, MINNEAPOLIS)
const C = sale('2026-10', 'checkout', 'c', 3000, { ...ST_PAUL, shortTermRental: false })
const E = sale('2026-10', 'checkout', 'e', 123.45, ST_PAUL)
const D = sale('2026-11', 'charge', 'd', 50, ST_PAUL, 'mileage')
const G = sale('2026-11', 'charge', 'g', 300, ST_PAUL, 'damage')
const SEPTEMBER = sale('2026-09', 'checkout', 'h', 200, ST_PAUL)

const SALES = [A, B, C, E, D, G]
const REFUNDS = [
    refund('2026-10', 're_e', E, 33.33),
    refund('2026-11', 're_b', B, 177.34),
    refund('2026-11', 're_h', SEPTEMBER, SEPTEMBER.total),
]

const rows = buildTaxReport(SALES, REFUNDS)
const months = buildTaxMonths(SALES, REFUNDS)
const month = (m: string) => months.find(x => x.month === m)!
const sum = (ns: number[]) => roundMoney(ns.reduce((a, b) => a + b, 0))

describe('the sales tax on these sales (rounded once at the combined rate)', () => {
    it('matches the arithmetic by hand', () => {
        // 400 × 9.875% = 39.50, × 9.2% = 36.80
        expect(A.total).toBe(476.3)
        // 250 × 9.025% = 22.5625 → 22.56, + 23.00
        expect(B.total).toBe(295.56)
        // 123.45 × 9.875% = 12.19 (rounding each slice gave 12.20), + 11.36
        expect(E.total).toBe(147)
        expect(G.taxLines).toEqual([])
    })
})

describe('tax CSV', () => {
    it('has a row per month, place and tax, with refunds in the month they were given', () => {
        const csv = taxReportCsv(rows).split('\n')
        expect(csv[0]).toBe('Month,Place,Tax,Rate,Taxable sales,Taxable refunds,Net taxable sales,Tax collected,Tax refunded,Net tax')
        // October: Minneapolis was sold, nothing refunded yet.
        expect(csv).toContain('2026-10,Minneapolis (Hennepin County),Minnesota sales tax,6.875%,250.00,0.00,250.00,17.19,0.00,17.19')
        // November: 60% of it refunded, with nothing sold there that month.
        expect(csv).toContain('2026-11,Minneapolis (Hennepin County),Minnesota sales tax,6.875%,0.00,150.00,-150.00,0.00,10.31,-10.31')
        // The September trip's full refund lands in November, St. Paul.
        expect(csv).toContain('2026-11,St. Paul (Ramsey County),Minnesota rental vehicle tax,9.2%,50.00,200.00,-150.00,4.60,18.40,-13.80')
    })

    it('never counts a refund in the sale’s month', () => {
        const octoberMinneapolis = rows.filter(r => r.month === '2026-10' && r.jurisdiction === 'minneapolis')
        expect(octoberMinneapolis.every(r => r.refunded === 0)).toBe(true)
        const novemberMinneapolis = rows.filter(r => r.month === '2026-11' && r.jurisdiction === 'minneapolis')
        const bTax = sum(B.taxLines.map(l => l.amount))
        expect(Math.abs(sum(novemberMinneapolis.map(r => r.refunded)) - bTax * 0.6)).toBeLessThanOrEqual(0.01 * novemberMinneapolis.length)
    })

    it('leaves the untaxed damage charge out of the tax rows', () => {
        expect(rows.filter(r => r.month === '2026-11' && r.jurisdiction === 'st-paul' && r.taxId === 'mn-sales')[0]!.taxable).toBe(50)
    })
})

describe('gross sales', () => {
    const totals = buildSalesTotals(SALES, REFUNDS)

    it('include every sale before tax, taxed or not, and subtract refunds in the month given', () => {
        expect(totals).toEqual([
            // 400 + 250 + 3000 + 123.45; E's refund is 33.33/147 of 123.45 = 27.99.
            { month: '2026-10', grossSales: 3773.45, refunds: 27.99, netSales: 3745.46, taxableSales: 3745.46, untaxedSales: 0 },
            // 50 mileage + 300 damage; refunds: 60% of 250 and all of 200.
            { month: '2026-11', grossSales: 350, refunds: 350, netSales: 0, taxableSales: -300, untaxedSales: 300 },
        ])
    })

    it('as a CSV', () => {
        expect(salesTotalsCsv(totals)).toBe([
            'Month,Gross sales,Refunds given,Net sales,Taxable sales,Untaxed sales',
            '2026-10,3773.45,27.99,3745.46,3745.46,0.00',
            '2026-11,350.00,350.00,0.00,-300.00,300.00',
        ].join('\n'))
    })
})

describe('tax report month summaries', () => {
    it("each month's You owe, charged and given back are the CSV rows' totals", () => {
        expect(months.map(m => m.month)).toEqual(['2026-10', '2026-11'])
        for (const m of months) {
            const csv = rows.filter(r => r.month === m.month)
            expect(m.owed).toBe(sum(csv.map(r => r.net)))
            expect(m.collected).toBe(sum(csv.map(r => r.collected)))
            expect(m.refunded).toBe(sum(csv.map(r => r.refunded)))
            expect(sum(m.places.flatMap(p => p.lines.map(l => l.owed)))).toBe(m.owed)
        }
        // October: every tax collected, less E's same-month refund share.
        const octoberTax = sum([A, B, C, E].map(s => sum(s.taxLines.map(l => l.amount))))
        expect(month('2026-10').collected).toBe(octoberTax)
        expect(octoberTax).toBe(441.66)
    })

    it('shows the sales taxed once per place, not once per tax', () => {
        const stPaul = month('2026-10').places.find(p => p.jurisdiction === 'st-paul')!
        // 400 + 3000 + 123.45, the state sales tax's base; the 30-day trip has no rental tax line.
        expect(stPaul.rentalPriceTaxed).toBe(3523.45)
        // State, city, Ramsey transit, Metro transportation, Metro housing, rental tax.
        expect(stPaul.rows).toHaveLength(6)
    })

    it('groups the slices of sales tax into one line, at the combined rate, before the rental tax', () => {
        const stPaul = month('2026-10').places.find(p => p.jurisdiction === 'st-paul')!
        expect(stPaul.lines.map(l => [l.id, l.rate])).toEqual([['sales-tax', 0.09875], ['mn-rental-tax', 0.092]])
        expect(month('2026-10').places.find(p => p.jurisdiction === 'minneapolis')!.lines[0]!.rate).toBe(0.09025)
        expect(stPaul.rows.find(r => r.taxId === 'st-paul-city')!.rate).toBe(0.015)
    })

    it('lists the sales and the refunds given each month, a refund on an earlier sale included', () => {
        const october = month('2026-10')
        const november = month('2026-11')
        expect([october.bookingCount, october.chargeCount]).toEqual([4, 0])
        expect([november.bookingCount, november.chargeCount]).toEqual([0, 2])
        expect(october.refunds.map(r => r.reference)).toEqual(['re_e'])
        expect(november.refunds.map(r => r.reference)).toEqual(['re_b', 're_h'])
        const h = november.refunds.find(r => r.reference === 're_h')!
        expect(h.sale.month).toBe('2026-09')
        expect(h.taxRefunded).toBe(38.15)
        expect(november.sales.find(s => s.reference === 'g')!.taxCharged).toBe(0)
        expect(october.totals.grossSales).toBe(3773.45)
    })

    it('leaves a sale refunded in full in the same month owing nothing', () => {
        const full = sale('2026-12', 'checkout', 'f', 200, ST_PAUL)
        const [december] = buildTaxMonths([full], [refund('2026-12', 're_f', full, full.total)])
        expect(december!.owed).toBe(0)
        expect(december!.totals.netSales).toBe(0)
        expect(december!.places[0]!.rentalPriceTaxed).toBe(200)
    })
})
