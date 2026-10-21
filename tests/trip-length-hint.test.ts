// The car page's "return by … for a shorter trip" hint (src/lib/trip-length-hint.ts).
// A trip is billed in whole 24-hour periods from pickup, so an hour past a
// day boundary costs a whole day. The hint names the boundary and the saving,
// and the saving has to be exactly what checkout would charge less.

import { describe, expect, it } from 'vitest'
import { calculateTripPrice, NO_PRICING_RULES, type TripQuoteInput } from '../src/lib/pricing'
import { SHORT_LAST_DAY_HOURS, shorterTripHint } from '../src/lib/trip-length-hint'

const trip = (endDate: string, endTime: string, extra: Partial<TripQuoteInput> = {}): TripQuoteInput => ({
    startDate: '2026-11-03', startTime: '10:00', endDate, endTime,
    basePricePerDay: 60, today: '2026-10-01', pricingRules: NO_PRICING_RULES,
    ...extra,
})

describe('shorterTripHint', () => {
    it('suggests returning at the pickup time when the trip is an hour past a day', () => {
        // Tue 10:00 to Fri 11:00 is 3 days and an hour, billed as 4.
        const input = trip('2026-11-06', '11:00')
        expect(calculateTripPrice(input).billableDays).toBe(4)

        const hint = shorterTripHint(input)
        expect(hint).toMatchObject({ endDate: '2026-11-06', endTime: '10:00', billableDays: 3 })
    })

    it('quotes the saving checkout would actually give, tax included', () => {
        const input = trip('2026-11-06', '11:00', { pickupFee: 100, pickupFeeLabel: 'Airport pickup' })
        const hint = shorterTripHint(input)!
        const shorter = calculateTripPrice({ ...input, endDate: hint.endDate, endTime: hint.endTime })
        expect(hint.saving).toBe(Math.round((calculateTripPrice(input).total - shorter.total) * 100) / 100)
        expect(hint.saving).toBeGreaterThan(0)
    })

    it('says nothing on an exact day boundary', () => {
        expect(shorterTripHint(trip('2026-11-06', '10:00'))).toBeNull()
    })

    it(`says nothing once the last day is more than ${SHORT_LAST_DAY_HOURS} hours in`, () => {
        expect(shorterTripHint(trip('2026-11-06', '13:00'))).not.toBeNull()
        expect(shorterTripHint(trip('2026-11-06', '13:30'))).toBeNull()
    })

    it('never suggests going under the one-day minimum', () => {
        // 1 day and an hour: the suggestion is the 1-day trip, never zero.
        expect(shorterTripHint(trip('2026-11-04', '11:00'))?.billableDays).toBe(1)
    })

    it('waits for a complete trip', () => {
        expect(shorterTripHint(trip('2026-11-06', ''))).toBeNull()
        expect(shorterTripHint({ ...trip('2026-11-06', '11:00'), startDate: '' })).toBeNull()
    })
})
