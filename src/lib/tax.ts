// Tax on rentals, and on every charge after checkout.
//
// Pure and isomorphic like pricing.ts: the checkout summary, the server that
// charges, the receipt and the refund all compute tax here, so none of them can
// disagree about it.
//
// ═══════════════════════════════════════════════════════════════════════════
// ▶▶ READ BEFORE TAKING REAL PAYMENTS ◀◀
//
// As of 2026-09-27 there is no accountant, and several facts below are
// PLACEHOLDERS — best readings of public sources, marked `confirmed: false`.
// Every one is listed, with how to answer it, in ImportantFiles/tax-todo.md,
// and the full reasoning with sources is in ImportantFiles/tax.md.
// When an answer comes in: change the constant here, set `confirmed: true`, and
// update both documents (scripts/verify-policy-docs.ts checks the numbers).
// ═══════════════════════════════════════════════════════════════════════════
//
// ── Why this isn't Stripe Tax ────────────────────────────────────────────────
// Stripe Tax calculates Minnesota sales tax, but not the 9.2% Motor Vehicle
// Rental Tax; it has no product tax code for vehicle rental; and it taxes by
// where the customer lives, while a rental is taxed where the car is picked up.
// https://docs.stripe.com/tax/supported-countries/united-states/collect-tax.md?tax-jurisdiction-united-states=minnesota
// https://docs.stripe.com/tax/tax-codes.md
//
// ── What Minnesota charges on a short-term vehicle rental ────────────────────
// Short-Term Rentals, MN Dept of Revenue:
//   https://www.revenue.state.mn.us/guide/short-term-rentals-0
//   - the general state sales tax, plus any local sales taxes;
//   - a 9.2% Motor Vehicle Rental Tax, on the same amount as the sales tax;
//   - a 5% Motor Vehicle Rental Fee, unless the business had no more than 20
//     vehicles available for rent, or $50,000 or less in fee-subject receipts,
//     in the prior calendar year;
//   - "short-term" means a lease "under an agreement for 28 days or less".
// Statute: https://www.revisor.mn.gov/statutes/cite/297A.64

import { roundMoney } from './money.ts'
import { TAX_AREA_QUARTERS, type TaxAreaQuarter } from './tax-areas.generated.ts'

// Turns every tax off at once — the calculation returns no lines. Left on:
// the owners decided (2026-09-27) to collect with the best available figures
// rather than none, and bookings are paused until launch anyway.
export const TAX_ENABLED = true

// False until an accountant (or the owners, from the Department of Revenue)
// has confirmed everything marked `confirmed: false` below. Nothing reads it to
// change behaviour; it is the flag the go-live checklist and
// scripts/verify-policy-docs.ts point at.
export const TAX_CONFIG_REVIEWED = false

export type TaxRate = {
    id: string
    label: string
    rate: number
    source: string
    confirmed: boolean
}

// ── State taxes ──────────────────────────────────────────────────────────────

/** Minnesota general sales tax. */
export const MN_STATE_SALES_TAX: TaxRate = {
    id: 'mn-sales',
    label: 'Minnesota sales tax',
    rate: 0.06875,
    source: 'https://www.revenue.state.mn.us/sites/default/files/2026-08/local-sales-and-use-tax-rate-guide-2026-q4.pdf',
    confirmed: true,
}

/** Motor Vehicle Rental Tax — short-term rentals only, same base as sales tax. */
export const MN_RENTAL_MOTOR_VEHICLE_TAX: TaxRate = {
    id: 'mn-rental-tax',
    label: 'Minnesota rental vehicle tax',
    rate: 0.092,
    source: 'https://www.revenue.state.mn.us/guide/short-term-rentals-0',
    confirmed: true,
}

/** Motor Vehicle Rental Fee — see RENTAL_FEE_APPLIES. */
export const MN_RENTAL_VEHICLE_FEE: TaxRate = {
    id: 'mn-rental-fee',
    label: 'Minnesota rental vehicle fee',
    rate: 0.05,
    source: 'https://www.revenue.state.mn.us/guide/short-term-rentals-0',
    confirmed: true,
}

// ▶ PLACEHOLDER. We believe Bluefin is exempt (no more than 20 vehicles
// for rent, or $50,000 or less in fee-subject receipts in the prior year), so
// the 5% fee is not charged. Re-check every January: the test is on the prior
// calendar year, so growth can end the exemption. tax-todo.md, item 2.
export const RENTAL_FEE_APPLIES = false

// ▶ PLACEHOLDER as to how it's applied. "Short-term" is an agreement for 28
// days or less. Read literally, a trip booked for longer is not a short-term
// rental and carries no rental tax (sales tax still applies) — but the
// Department also says the tax applies to "daily or weekly" rentals even when
// kept past 28 days, so an extension never changes a trip's classification:
// it's decided by the length booked. tax-todo.md, item 5.
export const SHORT_TERM_MAX_DAYS = 28

// ── Local taxes, by where the car is handed over ─────────────────────────────
//
// From the Department of Revenue's own boundary data, one snapshot per quarter
// (tax-areas.generated.ts, refreshed by `npm run tax-areas`; tests fail once the
// newest quarter has ended). Each area carries every local rate that applies
// inside it: city, county, county transit, and the Metro Area taxes (0.75%
// transportation + 0.25% housing). The state rate is added separately.
//
// A rental is taxed where the customer receives the car (§ 297A.668 subd. 4(b)
// and 2(c); tax-todo.md item 3): the pickup place, or the delivery address,
// looked up in the Department's polygons (tax-areas.server.ts). Rates are the
// quarter of the sale's date, so a December booking for a January trip is taxed
// at December's rates.
//
// Checked 2026-12-08 against the Department's layer: the home base is in St.
// Paul (9.875%), the Grand Hotel in Minneapolis (9.025%), and MSP's terminals
// and light-rail stop in Hennepin County outside any taxing city (8.525%).

/** An area id from tax-areas.generated.ts, e.g. 'st-paul', 'minneapolis', 'hennepin-county'. */
export type TaxJurisdictionId = string

export type TaxJurisdiction = {
    id: TaxJurisdictionId
    name: string
    county: string
    /** Local sales taxes only; the state rate is added separately. */
    local: TaxRate[]
}

export const DEFAULT_TAX_JURISDICTION: TaxJurisdictionId = 'st-paul'

// Ids stored on quotes before 2026-12-08, when there were three hand-typed
// jurisdictions. Only test bookings carry them.
const LEGACY_JURISDICTION_IDS: Record<string, TaxJurisdictionId> = {
    'saint-paul': 'st-paul',
    'hennepin-msp': 'hennepin-county',
}

/** Today in the business's timezone (pricing.ts's BUSINESS_TIMEZONE; pricing imports this file). */
export function taxDateToday(now: Date = new Date()): string {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

/**
 * The snapshot quarter for a sale date. `current` is false when the date falls
 * outside every quarter in the snapshot: then the nearest one is used and the
 * tax lines are marked placeholders.
 */
export function taxQuarterFor(date: string): { quarter: TaxAreaQuarter; current: boolean } {
    const exact = TAX_AREA_QUARTERS.find(q => q.startsOn <= date && date <= q.endsOn)
    if (exact) return { quarter: exact, current: true }
    const first = TAX_AREA_QUARTERS[0]!
    const last = TAX_AREA_QUARTERS[TAX_AREA_QUARTERS.length - 1]!
    return { quarter: date < first.startsOn ? first : last, current: false }
}

/** A stored or supplied id as a known area: old ids are mapped, unknown ones fall back to the home base. */
export function normalizeTaxJurisdiction(value: unknown): TaxJurisdictionId {
    if (typeof value !== 'string') return DEFAULT_TAX_JURISDICTION
    const id = LEGACY_JURISDICTION_IDS[value] ?? value
    return TAX_AREA_QUARTERS.some(q => q.areas.some(a => a.id === id)) ? id : DEFAULT_TAX_JURISDICTION
}

export function isTaxJurisdiction(value: unknown): value is TaxJurisdictionId {
    return typeof value === 'string' && normalizeTaxJurisdiction(value) === (LEGACY_JURISDICTION_IDS[value] ?? value)
}

/** An area's rates on a date. An area missing from that quarter uses the nearest quarter that has it. */
export function taxJurisdiction(id: TaxJurisdictionId, date: string = taxDateToday()): TaxJurisdiction & { current: boolean } {
    const known = normalizeTaxJurisdiction(id)
    const { quarter, current } = taxQuarterFor(date)
    const area = quarter.areas.find(a => a.id === known)
        ?? [...TAX_AREA_QUARTERS].reverse().flatMap(q => q.areas).find(a => a.id === known)!
    return {
        id: area.id,
        name: area.name,
        county: area.county,
        current: current && quarter.areas.includes(area),
        local: area.local.map(rate => ({ ...rate, source: quarter.source, confirmed: true })),
    }
}

/** "St. Paul", or "Hennepin County (no city sales tax)" for a county's area outside any taxing city. */
export function taxJurisdictionName(id: unknown): string {
    if (typeof id !== 'string') return 'Unknown'
    const known = LEGACY_JURISDICTION_IDS[id] ?? id
    const area = [...TAX_AREA_QUARTERS].reverse().flatMap(q => q.areas).find(a => a.id === known)
    if (!area) return id
    return area.name.endsWith(' County') ? `${area.name} (no city sales tax)` : `${area.name} (${area.county} County)`
}

/** State plus local sales tax for an area: 0.09875 at the home base. */
export function combinedSalesTaxRate(id: TaxJurisdictionId, date: string = taxDateToday()): number {
    const { quarter } = taxQuarterFor(date)
    return sumTaxRates([quarter.stateRate, ...taxJurisdiction(id, date).local.map(r => r.rate)])
}

/**
 * The jurisdiction for a pickup, by the same selection pickup.ts resolves.
 * Listed places carry their area (pickup.ts, checked against the polygons by
 * tests/tax-areas.test.ts). A delivery carries the area its address was found
 * in, which only the server can look up; until it has one, the home base's.
 */
export function taxJurisdictionForPickup(
    selection: { kind: 'home' } | { kind: 'listed'; id: string } | { kind: 'delivery'; taxArea?: string },
): TaxJurisdictionId {
    if (selection.kind === 'listed') {
        if (selection.id === 'grand-hotel') return 'minneapolis'
        if (selection.id === 'msp' || selection.id === 'msp-light-rail') return 'hennepin-county'
    }
    if (selection.kind === 'delivery' && selection.taxArea) return normalizeTaxJurisdiction(selection.taxArea)
    return DEFAULT_TAX_JURISDICTION
}

// ── What's taxable ───────────────────────────────────────────────────────────
//
// Minnesota taxes "the total amount of consideration paid by the customer to
// the lessor", the same base for sales tax, the 9.2% rental tax and the 5% fee
// (Revenue Notice #06-08, as modified 2025-09-08). Its only stated exclusions
// are damage waivers and optional accident insurance, which we don't sell. So
// everything we charge for the rental is taxed at the full rate; only
// reimbursements and pass-throughs aren't (Liam, 2026-12-07, decisions-log
// 113, replacing row 104's "only the rental"). `confirmed: false` marks a
// reading no source states outright. tax-todo.md, item 4.

export type Taxability = { taxable: boolean; confirmed: boolean; reason: string }

export const TAXABILITY: Record<string, Taxability> = {
    // The same-day surcharge and the refundable-rate premium are inside this
    // line (pricing.ts), so they're taxed as rental price.
    trip: { taxable: true, confirmed: true, reason: 'The rental of the vehicle itself — the thing the rental taxes are on.' },
    // Every pickup fee, not just delivery: the airport, hotel and train station
    // fees are under this key too (pricing.ts passes quote.pickupFee here).
    delivery: { taxable: true, confirmed: true, reason: 'The Department: "Delivery charges are part of the sales price, even if separately stated", pick-up charges included.' },
    'extra:unlimited-mileage': { taxable: true, confirmed: true, reason: 'Paid to us for the rental’s miles.' },
    mileage: { taxable: true, confirmed: true, reason: 'Paid to us for the rental’s miles.' },
    'late-return': { taxable: true, confirmed: true, reason: 'Paying for more rental time.' },
    'extra:child-seat': { taxable: true, confirmed: false, reason: 'Paid to us with the rental. It may owe sales tax only (the rental tax is on the vehicle), so confirm.' },
    'extra:prepaid-refuel': { taxable: true, confirmed: false, reason: 'Paid to us with the rental. Motor fuel is generally exempt from sales tax, so this may not be.' },
    fuel: { taxable: true, confirmed: false, reason: 'Paid to us for the rental; may be exempt as fuel.' },
    cleaning: { taxable: true, confirmed: false, reason: 'Paid to us in connection with the rental. Smoking and pet hair are taxed as cleaning.' },
    tolls: { taxable: false, confirmed: false, reason: 'A pass-through of a government charge, not a sale.' },
    damage: { taxable: false, confirmed: false, reason: 'Reimbursement for damage, not a sale.' },
    // The rental agreement's recovery, collection and attorney costs and its
    // late fee on unpaid amounts go here, and interest isn't part of a sales
    // price, so "Other" stays untaxed.
    other: { taxable: false, confirmed: false, reason: 'Costs and interest under the rental agreement, not a sale. An owner billing for more rental time picks Late return.' },
}

export function isTaxable(taxKey: string): boolean {
    return (TAXABILITY[taxKey] ?? TAXABILITY.other!).taxable
}

// ── Calculation ──────────────────────────────────────────────────────────────

/** A priced line to be taxed, keyed by what kind of thing it is. */
export type TaxableLine = {
    /** A key of TAXABILITY, e.g. 'trip', 'damage', 'extra:child-seat'. */
    taxKey: string
    amount: number
}

/** One tax line on a quote or charge, snapshotted like QuoteDay.price. */
export type TaxLine = {
    /** Stable key, e.g. 'mn-sales'. */
    id: string
    /** As printed: "Minnesota sales tax". */
    label: string
    /** 0.06875 for 6.875%. */
    rate: number
    /** The amount this rate was applied to. */
    taxableAmount: number
    amount: number
    /** True while the rate or its application is unconfirmed (tax-todo.md). */
    placeholder: boolean
}

export type TaxContext = {
    jurisdiction: TaxJurisdictionId
    /** Whether the booking is a short-term rental (SHORT_TERM_MAX_DAYS). */
    shortTermRental: boolean
    /** The sale's date (YYYY-MM-DD, business time), which picks the quarter's rates. Today if left out. */
    date?: string
}

export function isShortTermRental(bookedBillableDays: number): boolean {
    return bookedBillableDays <= SHORT_TERM_MAX_DAYS
}

/**
 * Splits a sales tax that was rounded once across its slices (state, city,
 * county…), so the stored lines add up to it exactly. Each slice gets its
 * exact share in whole cents, and the cents left over go to the slices with the
 * largest remainders (the earlier slice on a tie).
 */
function allocateCents(totalCents: number, exact: number[]): number[] {
    const scaled = exact.map(x => Math.round(x * 100 * 1e6) / 1e6)
    const floors = scaled.map(Math.floor)
    let left = totalCents - floors.reduce((sum, c) => sum + c, 0)
    const order = scaled
        .map((x, i) => ({ i, remainder: x - floors[i]! }))
        .sort((p, q) => q.remainder - p.remainder || p.i - q.i)
    for (const { i } of order) {
        if (left <= 0) break
        floors[i]! += 1
        left -= 1
    }
    return floors
}

/**
 * The tax on a set of lines. Every charge and quote goes through this one
 * function, so the rules live in one place.
 *
 * Sales tax is one rate: the state rate plus every local rate, applied to the
 * taxable total and rounded once, as the Department says to ("Combine the state
 * general tax rate and all applicable local tax rates … Apply the total rate";
 * tax-todo.md item 7, answered 2026-12-07). It's still stored per slice, because
 * the return asks for each local tax, with the cents split so the slices add up
 * to the single rounding. The rental tax (and fee) are separate taxes, each
 * rounded on its own.
 */
export function calculateTax(lines: TaxableLine[], context: TaxContext): { lines: TaxLine[]; total: number } {
    if (!TAX_ENABLED) return { lines: [], total: 0 }

    const base = roundMoney(lines.filter(line => isTaxable(line.taxKey)).reduce((sum, line) => sum + line.amount, 0))
    if (base <= 0) return { lines: [], total: 0 }

    const anyUnconfirmedTaxability = lines.some(line => line.amount > 0 && !(TAXABILITY[line.taxKey]?.confirmed ?? false))
    const jurisdiction = taxJurisdiction(context.jurisdiction, context.date ?? taxDateToday())
    // A long trip's classification (no rental tax) is itself unconfirmed, and
    // so are rates from outside the snapshot's quarters.
    const placeholder = (rate: TaxRate) =>
        !rate.confirmed || anyUnconfirmedTaxability || !context.shortTermRental || !jurisdiction.current

    const salesRates: TaxRate[] = [MN_STATE_SALES_TAX, ...jurisdiction.local]
    const salesTotal = roundMoney(base * sumTaxRates(salesRates.map(r => r.rate)))
    const salesCents = allocateCents(Math.round(salesTotal * 100), salesRates.map(r => base * r.rate))
    const taxLines: TaxLine[] = salesRates.map((rate, i) => ({
        id: rate.id,
        label: rate.label,
        rate: rate.rate,
        taxableAmount: base,
        amount: salesCents[i]! / 100,
        placeholder: placeholder(rate),
    }))

    if (context.shortTermRental) {
        const separate = [MN_RENTAL_MOTOR_VEHICLE_TAX, ...(RENTAL_FEE_APPLIES ? [MN_RENTAL_VEHICLE_FEE] : [])]
        for (const rate of separate) {
            taxLines.push({
                id: rate.id,
                label: rate.label,
                rate: rate.rate,
                taxableAmount: base,
                amount: roundMoney(base * rate.rate),
                placeholder: placeholder(rate),
            })
        }
    }

    return { lines: taxLines, total: roundMoney(taxLines.reduce((sum, line) => sum + line.amount, 0)) }
}

/**
 * The tax context a booking was quoted under, read off its stored quote, so
 * every later charge on the trip is taxed in the same place. The rates are the
 * later charge's own date's.
 */
export function taxContextFromQuote(quote: { taxJurisdiction?: unknown; billableDays?: number } | null | undefined): TaxContext {
    return {
        jurisdiction: normalizeTaxJurisdiction(quote?.taxJurisdiction),
        shortTermRental: isShortTermRental(quote?.billableDays ?? 1),
    }
}

// ── How tax is shown ─────────────────────────────────────────────────────────
//
// Stored and filed per rate (the return reports each local tax by
// jurisdiction, and tax-report.ts reads the stored lines), but shown to people
// as the three taxes a guest would recognise from any rental counter: one sales
// tax, the rental tax, and the rental fee when it applies. The four slices of a
// Saint Paul sales tax are one 9.875% rate, and listing them separately read as
// four taxes piled on top of each other.

/** A tax line as a guest or owner sees it: several stored lines, grouped. */
export type DisplayTaxLine = {
    id: string
    /** With its rate, as printed: "Sales tax (9.875%)". */
    label: string
    rate: number
    amount: number
}

/** 0.09875 → "9.875%". */
export function formatTaxRate(rate: number): string {
    return `${(rate * 100).toFixed(3).replace(/\.?0+$/, '')}%`
}

// Stored ids that are not sales tax. Every other id — the state rate and each
// local one — is a slice of the sales tax. Read off the id rather than a flag on
// the line, so receipts snapshotted before this grouping existed group too.
const SEPARATELY_SHOWN: Record<string, string> = {
    [MN_RENTAL_MOTOR_VEHICLE_TAX.id]: MN_RENTAL_MOTOR_VEHICLE_TAX.label,
    [MN_RENTAL_VEHICLE_FEE.id]: MN_RENTAL_VEHICLE_FEE.label,
}

/** Which displayed tax a stored line belongs to: the sales tax, or the rental tax or fee. */
export function taxDisplayGroup(id: string): { id: string; label: string } {
    const separate = SEPARATELY_SHOWN[id]
    return separate ? { id, label: separate } : { id: 'sales-tax', label: 'Sales tax' }
}

/** Rates summed in floating point; 0.06875 + 0.01 + 0.015 + 0.005 must come out as 0.09875. */
export function sumTaxRates(rates: number[]): number {
    return Math.round(rates.reduce((sum, rate) => sum + rate, 0) * 1e6) / 1e6
}

/** Groups stored tax lines for display: sales tax first, then the rental tax and fee. */
export function displayTaxLines(lines: Pick<TaxLine, 'id' | 'rate' | 'amount'>[]): DisplayTaxLine[] {
    const groups = new Map<string, { label: string; rates: number[]; amount: number }>()
    for (const line of lines) {
        const { id, label } = taxDisplayGroup(line.id)
        const group = groups.get(id) ?? { label, rates: [], amount: 0 }
        group.rates.push(line.rate)
        group.amount += line.amount
        groups.set(id, group)
    }
    return [...groups.entries()].map(([id, group]) => {
        const rate = sumTaxRates(group.rates)
        return { id, label: `${group.label} (${formatTaxRate(rate)})`, rate, amount: roundMoney(group.amount) }
    })
}

/** "Taxes (est.)" rows collapse to one line on narrow summaries. */
export function taxTotalOf(lines: TaxLine[]): number {
    return roundMoney(lines.reduce((sum, line) => sum + line.amount, 0))
}
