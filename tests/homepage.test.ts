// The homepage's "Available this week" cars (getFeaturedCars) and the price
// copy under them (src/lib/homepage.ts). Each featured car shows a real
// EXAMPLE_TRIP_DAYS trip and its total, tax included, and the card links to
// the car page with that trip, so the total has to be exactly what the car
// page quotes for it (Liam, 2026-10-21).

import { describe, expect, it } from 'vitest'
import { h, signIn } from './harness'
import { world, paidTrip, setPricingRules, CAR, OTHER_GUEST } from './fixtures'
import { getAvailableCars, getFeaturedCars } from '../src/lib/db'
import { getPricingRules } from '../src/lib/pricing-rules'
import { buildOverrideMap, calculateTripPrice, DISCOUNT_TIERS, LONG_DURATION_DISCOUNT } from '../src/lib/pricing'
import { DEFAULT_PICKUP, resolvePickup } from '../src/lib/pickup'
import { ratingsByCar } from '../src/lib/reviews'
import {
    discountSummary,
    EXAMPLE_TRIP_DAYS,
    featuredReviews,
    FEATURED_REVIEW_COUNT,
    lowerFirst,
} from '../src/lib/homepage'

// Saturday 10 October 2026, noon Central. Tomorrow is the 11th.
const NOW = '2026-10-10T17:00:00Z'

type Featured = Awaited<ReturnType<typeof getFeaturedCars>>[number]
const featured = async () => (await getFeaturedCars()) as Featured[]

// What the car page quotes when it opens on this trip: the home base, the
// default rate, no extras, the car's overrides and the pricing rules.
async function carPageTotal(f: Featured) {
    const home = resolvePickup(DEFAULT_PICKUP)
    const overrides = buildOverrideMap(h.db.rows('car_price_overrides').filter(o => o.car_id === f.car.id) as never)
    return calculateTripPrice({
        startDate: f.trip.start,
        startTime: f.trip.startTime,
        endDate: f.trip.end,
        endTime: f.trip.endTime,
        basePricePerDay: Number(f.car.price_per_day),
        overrides,
        pricingRules: await getPricingRules(),
        pickupFee: home.fee,
        pickupFeeLabel: home.feeLabel,
        taxJurisdiction: home.taxJurisdiction,
    }).total
}

describe('the featured cars’ example trips', () => {
    it('is a 3-day trip from tomorrow at opening, never today', async () => {
        world(NOW)
        signIn(null)

        const cars = await featured()
        expect(cars.map(f => f.car.id).sort()).toEqual([CAR, 7])
        for (const f of cars) {
            // Today still has slots left (it's noon), but a trip starting today
            // carries the same-day surcharge.
            expect(f.trip).toMatchObject({ start: '2026-10-11', end: '2026-10-14', startTime: '10:00', endTime: '10:00' })
            expect(f.trip.billableDays).toBe(EXAMPLE_TRIP_DAYS)
        }
    })

    it('doesn’t start today even when a 10am start is still bookable', async () => {
        // 6am Central: the lead time would allow 10am today, which would add
        // the same-day surcharge to the example.
        world('2026-10-10T11:00:00Z')
        signIn(null)
        for (const f of await featured()) expect(f.trip.start).toBe('2026-10-11')
    })

    it('is priced exactly as the car page prices it, tax, rules and overrides included', async () => {
        world(NOW)
        setPricingRules({ weekend: 1.5, weekendDays: [0, 6] })
        h.db.insert('car_price_overrides', { car_id: CAR, date: '2026-10-12', price: 99 })
        signIn(null)

        const cars = await featured()
        const jeep = cars.find(f => f.car.id === CAR)!
        const camry = cars.find(f => f.car.id === 7)!

        expect(jeep.trip.total).toBe(await carPageTotal(jeep))
        expect(camry.trip.total).toBe(await carPageTotal(camry))
        // Sunday at 1.5x, then the override: $90 + $99 + $60, less 5% for three
        // days, plus tax. Not the base $180, and not before tax.
        const preTax = (90 + 99 + 60) * 0.95
        expect(jeep.trip.total).toBeGreaterThan(preTax)
        expect(jeep.trip.total).not.toBe(camry.trip.total)
    })

    it('starts later when the car is out tomorrow, turnaround included', async () => {
        world(NOW)
        // Back at 10am Central on the 12th; with the turnaround it can't go
        // out again at 10am that day, so the first trip starts on the 13th.
        paidTrip({ start: '2026-10-11T15:00:00Z', end: '2026-10-12T15:00:00Z', bookedAt: NOW, userId: OTHER_GUEST })
        signIn(null)

        const jeep = (await featured()).find(f => f.car.id === CAR)!
        expect(jeep.trip).toMatchObject({ start: '2026-10-13', end: '2026-10-16' })
    })

    it('leaves out a car with no 3-day gap this week', async () => {
        world(NOW)
        h.db.insert('car_blocked_dates', { car_id: 7, start_date: '2026-10-12', end_date: '2026-10-17' })
        signIn(null)

        expect((await featured()).map(f => f.car.id)).toEqual([CAR])
    })

    it('shows the cheapest trip first', async () => {
        world(NOW)
        signIn(null)
        const totals = (await featured()).map(f => f.trip.total)
        expect(totals).toEqual([...totals].sort((a, b) => a - b))
    })

    it('features nothing rather than a price it can’t stand behind', async () => {
        world(NOW)
        h.db.tables.pricing_settings = []
        signIn(null)
        expect(await featured()).toEqual([])
    })
})

describe('/fleet’s trip totals', () => {
    type Listed = Featured['car'] & { trip?: Featured['trip'] }
    const search = async (data: { start: string; end: string; startTime?: string; endTime?: string }) =>
        (await getAvailableCars({ data })) as Listed[]

    it('shows each car’s car-page total once the search has dates and both times', async () => {
        world(NOW)
        setPricingRules({ weekend: 1.5, weekendDays: [0, 6] })
        h.db.insert('car_price_overrides', { car_id: 7, date: '2026-10-16', price: 80 })
        signIn(null)

        // A Thursday-noon pickup returned Sunday at 2pm: four billable days,
        // the last one a weekend day.
        const cars = await search({ start: '2026-10-15', end: '2026-10-18', startTime: '12:00', endTime: '14:00' })
        expect(cars).toHaveLength(2)
        for (const car of cars) {
            expect(car.trip).toMatchObject({ start: '2026-10-15', end: '2026-10-18', startTime: '12:00', endTime: '14:00', billableDays: 4 })
            expect(car.trip!.total).toBe(await carPageTotal({ car, trip: car.trip! }))
        }
    })

    it('shows no total without both times, which decide the billable days', async () => {
        world(NOW)
        signIn(null)
        for (const car of await search({ start: '2026-10-15', end: '2026-10-18' })) expect(car.trip).toBeUndefined()
        for (const car of await search({ start: '2026-10-15', end: '2026-10-18', startTime: '12:00' })) expect(car.trip).toBeUndefined()
    })

    it('still lists the cars, without totals, if the pricing rules can’t be read', async () => {
        world(NOW)
        h.db.tables.pricing_settings = []
        signIn(null)
        const cars = await search({ start: '2026-10-15', end: '2026-10-18', startTime: '12:00', endTime: '12:00' })
        expect(cars.map(c => c.id).sort()).toEqual([CAR, 7])
        expect(cars.every(c => c.trip === undefined)).toBe(true)
    })
})

// The homepage and /fleet ask about every car's calendar. Until 2026-12-09 they
// asked one car at a time, five queries per car, and the homepage took 1.5s
// (the slow-request log found it). The fleet growing must not add queries.
describe('the whole fleet’s availability, read at once', () => {
    const SEARCH = { start: '2026-10-15', end: '2026-10-18', startTime: '12:00', endTime: '12:00' }

    async function queriesFor(run: () => Promise<unknown>) {
        const before = h.db.log.length
        await run()
        return h.db.log.length - before
    }

    function addCars(count: number) {
        for (let i = 0; i < count; i++) {
            const id = 100 + i
            h.db.insert('cars', { id, make: 'Honda', model: 'Civic', year: 2015, trim: null, image_url: null, price_per_day: 50 + i, is_available: true })
            // Each with a trip, a hold, a Turo trip and a block, so every
            // source of unavailability has rows on every car.
            paidTrip({ carId: id, start: '2026-10-20T15:00:00Z', end: '2026-10-22T15:00:00Z', bookedAt: '2026-10-01T15:00:00Z' })
            h.db.insert('bookings', { car_id: id, user_id: OTHER_GUEST, start_time: '2026-10-23T15:00:00Z', end_time: '2026-10-24T15:00:00Z', created_at: NOW, status: 'pending' })
            h.db.insert('turo_bookings', { car_id: id, start_time: '2026-10-25T15:00:00Z', end_time: '2026-10-26T15:00:00Z' })
            h.db.insert('car_blocked_dates', { car_id: id, start_date: '2026-10-28', end_date: '2026-10-29' })
        }
    }

    it('takes as many queries for twelve cars as for two', async () => {
        world(NOW)
        signIn(null)
        const homepage = await queriesFor(() => getFeaturedCars())
        const search = await queriesFor(() => getAvailableCars({ data: SEARCH }))

        addCars(10)
        expect(await queriesFor(() => getFeaturedCars())).toBe(homepage)
        expect(await queriesFor(() => getAvailableCars({ data: SEARCH }))).toBe(search)
    })

    it('still puts each car’s trips on that car alone', async () => {
        world(NOW)
        signIn(null)
        addCars(2)
        // A trip on car 100 over the search; car 101's are elsewhere.
        paidTrip({ carId: 100, start: '2026-10-15T17:00:00Z', end: '2026-10-18T17:00:00Z', bookedAt: '2026-10-01T15:00:00Z' })
        const free = ((await getAvailableCars({ data: SEARCH })) as { id: number }[]).map(c => c.id).sort((a, b) => a - b)
        expect(free).toEqual([7, CAR, 101].sort((a, b) => a - b))
    })
})

describe('the homepage’s price copy', () => {
    it('states every discount tier from the constants', () => {
        const text = discountSummary()
        for (const tier of DISCOUNT_TIERS) expect(text).toContain(`${Math.round(tier.percent * 100)}%`)
        expect(text).toContain(`From ${LONG_DURATION_DISCOUNT.minDays} days`)
        // 20% then a further 5% off that.
        expect(text).toContain('about 24% in all')
        expect(text).toMatch(/^5% off from 3 days, 10% from a week, 15% from two weeks and 20% from three weeks\./)
    })

    it('leaves an acronym alone when lowering the first letter', () => {
        expect(lowerFirst('About 10 minutes from MSP')).toBe('about 10 minutes from MSP')
    })
})

describe('each car card’s rating', () => {
    it('averages that car’s reviews only, and skips cars with none', () => {
        const ratings = ratingsByCar([
            { car_id: 3, rating: 5 },
            { car_id: 3, rating: 4 },
            { car_id: 4, rating: 5 },
            { car_id: null, rating: 1 },
        ])
        expect(ratings.get(3)).toEqual({ average: 4.5, count: 2 })
        expect(ratings.get(4)).toEqual({ average: 5, count: 1 })
        expect(ratings.has(5)).toBe(false)
    })
})

describe('the reviews quoted on the homepage', () => {
    const review = (id: number, rating: number, body: string) => ({ id, rating, body })
    const long = 'Friendly service and great communication. Super easy.'

    it('quotes the newest good reviews that say something', () => {
        const picked = featuredReviews([
            review(1, 5, 'Great!'),
            review(2, 3, long),
            review(3, 5, long),
            review(4, 4, long),
            review(5, 5, long),
            review(6, 5, long),
        ])
        expect(picked.map(r => r.id)).toEqual([3, 4, 5])
        expect(picked).toHaveLength(FEATURED_REVIEW_COUNT)
    })
})
