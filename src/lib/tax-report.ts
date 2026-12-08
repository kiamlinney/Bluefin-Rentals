// The tax report: what was sold, what tax was collected, and what was refunded,
// month by month — the figures a Minnesota sales tax return is filed from.
//
// Pure: it takes the rows the server reads (checkout quotes, ledger charges, and
// Stripe's refunds) and adds them up, so the arithmetic can't differ between the
// page and its CSVs. The page's month summaries (buildTaxMonths) are built from
// the same rows as the tax CSV (buildTaxReport), so "You owe" is always the sum
// of the CSV's Net tax.
//
// Conventions (ImportantFiles/tax-todo.md, item 7, answered 2026-12-07):
//   - a sale counts in the month it was paid: a checkout in the month the
//     booking was made, a later charge in the month it settled;
//   - a refund counts in the month it was given, not the month of the sale.
//     The Department: subtract "cash or credit refunds given to customers" on the
//     current period's return; amending is for mistakes. A refund returns tax in
//     proportion to the share of the payment refunded;
//   - gross sales are every sale, taxed or not ("Include all taxable and exempt
//     sales … Do not include sales tax"), so damage, tolls and kept deposits are in.

import { taxDisplayGroup, sumTaxRates, taxJurisdictionName, MN_STATE_SALES_TAX, type TaxLine } from './tax.ts'
import { roundMoney } from './money.ts'

export type TaxedSale = {
    /** 'YYYY-MM', in the business's timezone. */
    month: string
    source: 'checkout' | 'charge'
    /** The booking id for a checkout, the charge id for a later charge. */
    reference: string
    bookingId: string
    /** When it was paid (ISO): the booking's creation, or the charge's settlement. */
    date: string
    jurisdiction: string
    /** What the customer paid, tax included. */
    total: number
    /** Refunded so far, whenever. Shown in the list only; refunds are counted from TaxRefund. */
    refunded: number
    /** Empty for an untaxed sale (damage, tolls…), which still counts in gross sales. */
    taxLines: TaxLine[]
}

/** One refund, in the month it was given, carrying the sale it returns money from. */
export type TaxRefund = {
    /** 'YYYY-MM' the refund was given, business timezone. */
    month: string
    /** When it was given (ISO). */
    date: string
    /** Stripe's refund id. */
    reference: string
    /** Tax included, like the sale's total. */
    amount: number
    sale: Pick<TaxedSale, 'month' | 'source' | 'reference' | 'bookingId' | 'jurisdiction' | 'total' | 'taxLines'>
}

export type TaxReportRow = {
    month: string
    taxId: string
    label: string
    /** 0.015 for 1.5%. */
    rate: number
    jurisdiction: string
    /** The taxable sales this rate was charged on, in the month. */
    taxable: number
    /** The taxable part of the refunds given in the month. */
    taxableRefunded: number
    collected: number
    refunded: number
    net: number
}

/** The share of a payment a refund gives back, 0 to 1. Its tax comes back in the same proportion. */
function shareOf(refund: Pick<TaxRefund, 'amount' | 'sale'>): number {
    return refund.sale.total > 0 ? Math.min(1, Math.max(0, refund.amount / refund.sale.total)) : 0
}

function taxOf(sale: Pick<TaxedSale, 'taxLines'>): number {
    return roundMoney(sale.taxLines.reduce((sum, line) => sum + line.amount, 0))
}

/** The taxed part of a sale: every tax shares one base, so it's the largest line's. */
function taxableOf(sale: Pick<TaxedSale, 'taxLines'>): number {
    return sale.taxLines.reduce((max, line) => Math.max(max, line.taxableAmount), 0)
}

export function buildTaxReport(sales: TaxedSale[], refunds: TaxRefund[] = []): TaxReportRow[] {
    const rows = new Map<string, TaxReportRow>()
    const rowFor = (month: string, jurisdiction: string, line: TaxLine) => {
        const key = `${month}|${line.id}|${jurisdiction}`
        const row = rows.get(key) ?? {
            month,
            taxId: line.id,
            label: line.label,
            rate: line.rate,
            jurisdiction,
            taxable: 0,
            taxableRefunded: 0,
            collected: 0,
            refunded: 0,
            net: 0,
        }
        rows.set(key, row)
        return row
    }

    for (const sale of sales) {
        for (const line of sale.taxLines) {
            const row = rowFor(sale.month, sale.jurisdiction, line)
            row.taxable = roundMoney(row.taxable + line.taxableAmount)
            row.collected = roundMoney(row.collected + line.amount)
            row.net = roundMoney(row.collected - row.refunded)
        }
    }
    for (const refund of refunds) {
        const share = shareOf(refund)
        for (const line of refund.sale.taxLines) {
            const row = rowFor(refund.month, refund.sale.jurisdiction, line)
            row.taxableRefunded = roundMoney(row.taxableRefunded + line.taxableAmount * share)
            row.refunded = roundMoney(row.refunded + line.amount * share)
            row.net = roundMoney(row.collected - row.refunded)
        }
    }

    return [...rows.values()].sort((a, b) =>
        a.month.localeCompare(b.month) || a.jurisdiction.localeCompare(b.jurisdiction) || a.taxId.localeCompare(b.taxId))
}

function csv(rows: (string | number)[][]): string {
    const escape = (value: string | number) => {
        const s = String(value)
        return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
    }
    return rows.map(cols => cols.map(escape).join(',')).join('\n')
}

const pct = (rate: number) => `${(rate * 100).toFixed(3).replace(/\.?0+$/, '')}%`

/** The tax CSV: one row per month, place and tax. */
export function taxReportCsv(rows: TaxReportRow[]): string {
    return csv([
        ['Month', 'Place', 'Tax', 'Rate', 'Taxable sales', 'Taxable refunds', 'Net taxable sales', 'Tax collected', 'Tax refunded', 'Net tax'],
        ...rows.map(r => [
            r.month,
            taxJurisdictionName(r.jurisdiction),
            r.label,
            pct(r.rate),
            r.taxable.toFixed(2),
            r.taxableRefunded.toFixed(2),
            roundMoney(r.taxable - r.taxableRefunded).toFixed(2),
            r.collected.toFixed(2),
            r.refunded.toFixed(2),
            r.net.toFixed(2),
        ]),
    ])
}

// ── Gross sales ──────────────────────────────────────────────────────────────

/** A month's sales before tax, taxed or not, and the refunds given in it. */
export type SalesTotals = {
    month: string
    /** Everything sold, before tax: the return's gross sales, before refunds. */
    grossSales: number
    /** The pre-tax part of the refunds given this month. */
    refunds: number
    netSales: number
    /** Of the net: sales that carried tax. */
    taxableSales: number
    /** Of the net: sales that didn't (damage, tolls, Other, kept deposits). */
    untaxedSales: number
}

export function buildSalesTotals(sales: TaxedSale[], refunds: TaxRefund[] = []): SalesTotals[] {
    const months = new Map<string, SalesTotals>()
    const totalsFor = (month: string) => {
        const t = months.get(month) ?? { month, grossSales: 0, refunds: 0, netSales: 0, taxableSales: 0, untaxedSales: 0 }
        months.set(month, t)
        return t
    }
    const add = (t: SalesTotals, preTax: number, taxable: number, sign: 1 | -1) => {
        if (sign === 1) t.grossSales = roundMoney(t.grossSales + preTax)
        else t.refunds = roundMoney(t.refunds + preTax)
        t.netSales = roundMoney(t.grossSales - t.refunds)
        t.taxableSales = roundMoney(t.taxableSales + sign * taxable)
        t.untaxedSales = roundMoney(t.netSales - t.taxableSales)
    }

    for (const sale of sales) {
        add(totalsFor(sale.month), roundMoney(sale.total - taxOf(sale)), taxableOf(sale), 1)
    }
    for (const refund of refunds) {
        const share = shareOf(refund)
        const preTax = roundMoney(refund.sale.total - taxOf(refund.sale))
        add(totalsFor(refund.month), roundMoney(preTax * share), roundMoney(taxableOf(refund.sale) * share), -1)
    }
    return [...months.values()].sort((a, b) => a.month.localeCompare(b.month))
}

/** The sales CSV: one row per month. */
export function salesTotalsCsv(totals: SalesTotals[]): string {
    return csv([
        ['Month', 'Gross sales', 'Refunds given', 'Net sales', 'Taxable sales', 'Untaxed sales'],
        ...totals.map(t => [t.month, t.grossSales.toFixed(2), t.refunds.toFixed(2), t.netSales.toFixed(2), t.taxableSales.toFixed(2), t.untaxedSales.toFixed(2)]),
    ])
}

// ── The page's month summaries ───────────────────────────────────────────────

/** One tax as a person reads it (sales tax, rental tax), for one place and month. */
export type TaxSummaryLine = {
    id: string
    label: string
    rate: number
    collected: number
    refunded: number
    owed: number
}

export type TaxPlace = {
    jurisdiction: string
    /**
     * The sales these taxes were charged on this month, before refunds — once,
     * not once per tax. Every taxed sale carries the state sales tax, so its base
     * is the whole amount; the rental tax's can be smaller (trips over 28 days).
     */
    rentalPriceTaxed: number
    lines: TaxSummaryLine[]
    /** The CSV's rows for this place and month, for the "for the tax form" breakdown. */
    rows: TaxReportRow[]
}

export type TaxSaleSummary = TaxedSale & { taxCharged: number }
export type TaxRefundSummary = TaxRefund & { taxRefunded: number }

export type TaxMonth = {
    month: string
    collected: number
    refunded: number
    owed: number
    bookingCount: number
    chargeCount: number
    places: TaxPlace[]
    sales: TaxSaleSummary[]
    refunds: TaxRefundSummary[]
    totals: SalesTotals
}

export function summarizeSale(sale: TaxedSale): TaxSaleSummary {
    return { ...sale, taxCharged: taxOf(sale) }
}

/**
 * One refund's own tax, for the list behind a month. Rounded once per refund,
 * so the list can differ from the month's total by a cent; the month total
 * (from the CSV's rows) is the figure that's filed.
 */
export function summarizeRefund(refund: TaxRefund): TaxRefundSummary {
    return { ...refund, taxRefunded: roundMoney(taxOf(refund.sale) * shareOf(refund)) }
}

function summarizePlace(jurisdiction: string, rows: TaxReportRow[]): TaxPlace {
    const groups = new Map<string, { label: string; rows: TaxReportRow[] }>()
    for (const row of rows) {
        const { id, label } = taxDisplayGroup(row.taxId)
        const group = groups.get(id) ?? { label, rows: [] }
        group.rows.push(row)
        groups.set(id, group)
    }
    const lines = [...groups.entries()].map(([id, group]) => {
        const collected = roundMoney(group.rows.reduce((sum, r) => sum + r.collected, 0))
        const refunded = roundMoney(group.rows.reduce((sum, r) => sum + r.refunded, 0))
        return { id, label: group.label, rate: sumTaxRates(group.rows.map(r => r.rate)), collected, refunded, owed: roundMoney(collected - refunded) }
    })
    // Sales tax first, as on a receipt.
    lines.sort((a, b) => Number(b.id === 'sales-tax') - Number(a.id === 'sales-tax'))
    const stateRow = rows.find(r => r.taxId === MN_STATE_SALES_TAX.id)
    const rentalPriceTaxed = stateRow?.taxable ?? Math.max(0, ...rows.map(r => r.taxable))
    return { jurisdiction, rentalPriceTaxed, lines, rows }
}

const EMPTY_TOTALS = (month: string): SalesTotals => ({ month, grossSales: 0, refunds: 0, netSales: 0, taxableSales: 0, untaxedSales: 0 })

/** The report grouped for the page: per month, what's owed, by place, the sales and refunds behind it, and gross sales. */
export function buildTaxMonths(sales: TaxedSale[], refunds: TaxRefund[] = []): TaxMonth[] {
    const rows = buildTaxReport(sales, refunds)
    const totals = buildSalesTotals(sales, refunds)
    const months = [...new Set([...rows.map(r => r.month), ...totals.map(t => t.month)])].sort()

    return months.map(month => {
        const monthRows = rows.filter(r => r.month === month)
        const monthSales = sales
            .filter(s => s.month === month)
            .map(summarizeSale)
            .sort((a, b) => a.date.localeCompare(b.date))
        const places = [...new Set(monthRows.map(r => r.jurisdiction))]
            .map(jurisdiction => summarizePlace(jurisdiction, monthRows.filter(r => r.jurisdiction === jurisdiction)))
        const collected = roundMoney(monthRows.reduce((sum, r) => sum + r.collected, 0))
        const refunded = roundMoney(monthRows.reduce((sum, r) => sum + r.refunded, 0))
        return {
            month,
            collected,
            refunded,
            owed: roundMoney(collected - refunded),
            bookingCount: monthSales.filter(s => s.source === 'checkout').length,
            chargeCount: monthSales.filter(s => s.source === 'charge').length,
            places,
            sales: monthSales,
            refunds: refunds.filter(r => r.month === month).map(summarizeRefund).sort((a, b) => a.date.localeCompare(b.date)),
            totals: totals.find(t => t.month === month) ?? EMPTY_TOTALS(month),
        }
    })
}
