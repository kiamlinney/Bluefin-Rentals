// The local sales tax areas (tax-areas.generated.ts, from the Department of
// Revenue's quarterly boundary layer) and the lookup that taxes a delivery at
// its address's rates (tax-todo.md item 3, § 297A.668 subd. 2(c)).
//
// Every point below was checked against the Department's own layer
// (locgnrl_sales_usetax_areas_2026Q4) on 2026-12-08.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { TAX_AREA_BOX, TAX_AREA_QUARTERS } from '../src/lib/tax-areas.generated'
import { taxAreaAt } from '../src/lib/tax-areas.server'
import {
    calculateTax,
    combinedSalesTaxRate,
    MN_STATE_SALES_TAX,
    normalizeTaxJurisdiction,
    sumTaxRates,
    taxDateToday,
    taxJurisdictionForPickup,
    taxQuarterFor,
} from '../src/lib/tax'
import { checkoutPickup, DELIVERY_FEE, DELIVERY_RADIUS_MILES, HOME_BASE, milesFromHomeBase, PICKUP_LOCATIONS, resolvePickup } from '../src/lib/pickup'
import { getDeliveryPickup } from '../src/lib/db'

// The listed pickups' positions (not stored in pickup.ts, which only needs their ids).
const LISTED_AT: Record<string, { lat: number; lng: number }> = {
    'grand-hotel': { lat: 44.9770, lng: -93.2694 },
    msp: { lat: 44.8813, lng: -93.2050 },
    'msp-light-rail': { lat: 44.8807, lng: -93.2046 },
}

// Addresses within the delivery radius, and the area the Department puts each in.
const DELIVERIES: [string, { lat: number; lng: number }, string, number][] = [
    ['Roseville City Hall', { lat: 45.0187, lng: -93.1530 }, 'roseville', 0.08875],
    ['West St. Paul', { lat: 44.8996, lng: -93.0878 }, 'west-st-paul', 0.08625],
    ['Golden Valley', { lat: 44.9930, lng: -93.3550 }, 'golden-valley', 0.09775],
    ['Lauderdale (Ramsey County, no city tax)', { lat: 44.9988, lng: -93.2056 }, 'ramsey-county', 0.08375],
    ['Mendota Heights (Dakota County, no city tax)', { lat: 44.8890, lng: -93.1617 }, 'dakota-county', 0.08125],
    ['St. Louis Park (Hennepin County, no city tax)', { lat: 44.9480, lng: -93.3480 }, 'hennepin-county', 0.08525],
]

describe('the tax area snapshot', () => {
    it('still covers today: run `npm run tax-areas` when the Department publishes a new quarter', () => {
        const newest = TAX_AREA_QUARTERS[TAX_AREA_QUARTERS.length - 1]!
        expect(newest.endsOn >= taxDateToday(), `the newest quarter (${newest.quarter}) ended on ${newest.endsOn}`).toBe(true)
        expect(taxQuarterFor(taxDateToday()).current).toBe(true)
    })

    it("has the state rate tax.ts charges, and each area's rates add up", () => {
        for (const quarter of TAX_AREA_QUARTERS) {
            expect(quarter.stateRate).toBe(MN_STATE_SALES_TAX.rate)
            for (const area of quarter.areas) {
                expect(area.local.length).toBeGreaterThan(0)
                // Every area here is in the seven-county metro.
                expect(area.local.map(r => r.id)).toEqual(expect.arrayContaining(['metro-area-transportation', 'metro-area-tax-for-housing']))
            }
        }
    })

    it('was clipped to a box that still holds the whole delivery radius', () => {
        const latMiles = 69.05
        const lngMiles = 69.17 * Math.cos(HOME_BASE.lat * Math.PI / 180)
        expect((HOME_BASE.lat - TAX_AREA_BOX.south) * latMiles).toBeGreaterThan(DELIVERY_RADIUS_MILES)
        expect((TAX_AREA_BOX.north - HOME_BASE.lat) * latMiles).toBeGreaterThan(DELIVERY_RADIUS_MILES)
        expect((HOME_BASE.lng - TAX_AREA_BOX.west) * lngMiles).toBeGreaterThan(DELIVERY_RADIUS_MILES)
        expect((TAX_AREA_BOX.east - HOME_BASE.lng) * lngMiles).toBeGreaterThan(DELIVERY_RADIUS_MILES)
    })

    it('puts every point within the delivery radius in exactly one area', () => {
        let checked = 0
        for (let dLat = -0.15; dLat <= 0.15; dLat += 0.01) {
            for (let dLng = -0.21; dLng <= 0.21; dLng += 0.01) {
                const point = { lat: HOME_BASE.lat + dLat, lng: HOME_BASE.lng + dLng }
                if (milesFromHomeBase(point) > DELIVERY_RADIUS_MILES) continue
                checked++
                expect(taxAreaAt(point), `${point.lat},${point.lng}`).not.toBeNull()
            }
        }
        expect(checked).toBeGreaterThan(500)
    })
})

describe('where a rental is taxed', () => {
    it('the home base and each listed pickup are in the area tax.ts gives them', () => {
        expect(taxAreaAt(HOME_BASE)).toBe('st-paul')
        expect(taxJurisdictionForPickup({ kind: 'home' })).toBe('st-paul')
        for (const location of PICKUP_LOCATIONS) {
            const at = LISTED_AT[location.id]
            expect(at, `${location.id} needs a position in LISTED_AT`).toBeDefined()
            expect(taxJurisdictionForPickup({ kind: 'listed', id: location.id })).toBe(taxAreaAt(at!))
        }
    })

    it('at the rates the Department publishes for them', () => {
        expect(combinedSalesTaxRate('st-paul')).toBe(0.09875)
        expect(combinedSalesTaxRate('minneapolis')).toBe(0.09025)
        expect(combinedSalesTaxRate('hennepin-county')).toBe(0.08525)
    })

    it.each(DELIVERIES)("a delivery to %s is taxed at that address's rate", (_name, point, area, rate) => {
        expect(taxAreaAt(point)).toBe(area)
        expect(combinedSalesTaxRate(area)).toBe(rate)
        const pickup = resolvePickup({ kind: 'delivery', address: 'x', ...point, taxArea: area })
        expect(pickup.taxJurisdiction).toBe(area)
        const tax = calculateTax([{ taxKey: 'trip', amount: 200 }], { jurisdiction: pickup.taxJurisdiction, shortTermRental: false })
        expect(tax.total).toBe(Math.round(200 * rate * 100) / 100)
    })

    it('reads quotes stored with the old ids, and an unknown id as the home base', () => {
        expect(normalizeTaxJurisdiction('saint-paul')).toBe('st-paul')
        expect(normalizeTaxJurisdiction('hennepin-msp')).toBe('hennepin-county')
        expect(normalizeTaxJurisdiction('atlantis')).toBe('st-paul')
        expect(normalizeTaxJurisdiction(undefined)).toBe('st-paul')
    })

    it('uses the rates of the quarter the sale is in, flagged when outside the snapshot', () => {
        const first = TAX_AREA_QUARTERS[0]!
        expect(taxQuarterFor(first.startsOn).quarter.quarter).toBe(first.quarter)
        const later = calculateTax([{ taxKey: 'trip', amount: 100 }], { jurisdiction: 'st-paul', shortTermRental: true, date: '2099-01-01' })
        expect(later.lines.every(l => l.placeholder)).toBe(true)
        const now = calculateTax([{ taxKey: 'trip', amount: 100 }], { jurisdiction: 'st-paul', shortTermRental: true })
        expect(now.lines.find(l => l.id === 'st-paul-city')!.placeholder).toBe(false)
    })
})

describe('sales tax is rounded once, at the combined rate', () => {
    it('every slice is whole cents, and they add up to the single rounding', () => {
        for (let cents = 1; cents <= 50_000; cents += 7) {
            const base = cents / 100
            const tax = calculateTax([{ taxKey: 'trip', amount: base }], { jurisdiction: 'st-paul', shortTermRental: false })
            const sum = Math.round(tax.lines.reduce((s, l) => s + l.amount, 0) * 100)
            expect(sum).toBe(Math.round(base * sumTaxRates(tax.lines.map(l => l.rate)) * 100))
            for (const line of tax.lines) expect(Math.abs(line.amount * 100 - Math.round(line.amount * 100))).toBeLessThan(1e-6)
        }
    })

    it('$10 in St. Paul is 99 cents (rounding each slice gave $1.00)', () => {
        expect(calculateTax([{ taxKey: 'trip', amount: 10 }], { jurisdiction: 'st-paul', shortTermRental: false }).total).toBe(0.99)
    })
})

describe('checkout quotes a delivery from the server', () => {
    afterEach(() => {
        vi.unstubAllGlobals()
        delete process.env.MAPBOX_TOKEN
    })

    const mapbox = (point: { lat: number; lng: number }) => vi.fn(async () => new Response(JSON.stringify({
        features: [{ id: 'f1', properties: { full_address: '2660 Civic Center Dr, Roseville, Minnesota 55113', coordinates: { latitude: point.lat, longitude: point.lng } } }],
    })))

    it("with the delivery fee and the address's own tax area", async () => {
        process.env.MAPBOX_TOKEN = 'test'
        vi.stubGlobal('fetch', mapbox({ lat: 45.0187, lng: -93.1530 }))
        const pickup = await getDeliveryPickup({ data: '2660 Civic Center Dr, Roseville, MN 55113, Suite 2' })
        expect(pickup).toMatchObject({ fee: DELIVERY_FEE, taxJurisdiction: 'roseville', error: null })
    })

    it('and the checkout page prices from that, not from the bare address in its URL', async () => {
        process.env.MAPBOX_TOKEN = 'test'
        vi.stubGlobal('fetch', mapbox({ lat: 45.0187, lng: -93.1530 }))
        const fromServer = await getDeliveryPickup({ data: '2660 Civic Center Dr, Roseville, MN 55113' })
        const selection = { kind: 'delivery' as const, address: '2660 Civic Center Dr, Roseville, MN 55113' }
        // The bare address alone has no coordinates: no fee, home base tax.
        expect(resolvePickup(selection)).toMatchObject({ fee: 0, taxJurisdiction: 'st-paul' })
        expect(checkoutPickup(selection, fromServer)).toMatchObject({ fee: DELIVERY_FEE, taxJurisdiction: 'roseville', error: null })
        // A refusal from the server leaves the page's own (refusing) resolution.
        expect(checkoutPickup(selection, { error: 'too far' }).error).not.toBeNull()
        expect(checkoutPickup({ kind: 'home' }, fromServer).taxJurisdiction).toBe('st-paul')
    })

    it('and says why when the address is out of range', async () => {
        process.env.MAPBOX_TOKEN = 'test'
        vi.stubGlobal('fetch', mapbox({ lat: 45.5, lng: -93.1720 }))
        const pickup = await getDeliveryPickup({ data: 'far away' })
        expect(pickup).toHaveProperty('error', expect.stringContaining('miles away'))
    })
})
