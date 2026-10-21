// What the homepage says about trips and prices, worked out from the same
// constants checkout charges with. Pure and isomorphic: getFeaturedCars picks
// each car's example trip with it on the server, and the page builds its copy
// with it, so a changed discount tier or lead time changes the homepage too.

import {
    BUSINESS_OPEN_MINUTES,
    findTripConflict,
    MIN_LEAD_TIME_HOURS,
    slotValue,
    type AvailabilityMap,
} from './availability.ts'
import {
    addDays,
    DISCOUNT_TIERS,
    LONG_DURATION_DISCOUNT,
    SAME_DAY_SURCHARGE,
    todayInBusinessTz,
} from './pricing.ts'
import { DEPOSIT_PLACE_BEFORE_HOURS, DEPOSIT_RELEASE_AFTER_HOURS } from './deposit.ts'

// Every featured car shows a trip of this length, so the cards compare
// directly. Three days is also where the first length discount starts.
export const EXAMPLE_TRIP_DAYS = 3

// "Available this week": an example trip starts on one of the next 7 days.
export const FEATURED_WINDOW_DAYS = 7

export type ExampleTrip = {
    start: string      // 'YYYY-MM-DD'
    end: string
    startTime: string  // 'H:mm', the car page's search param format
    endTime: string
}

// The earliest EXAMPLE_TRIP_DAYS trip this car can take, picked up and
// returned at opening time, starting tomorrow at the soonest and within
// FEATURED_WINDOW_DAYS. Null when no such trip fits, which keeps the car off
// the homepage rather than showing it with a shorter trip.
//
// Never today: a trip starting today carries the same-day surcharge, and an
// example that's dearer than the next morning's would be the wrong one to show.
// Same open-to-open times on both ends, so the trip is exactly
// EXAMPLE_TRIP_DAYS × 24 hours and bills that many days. findTripConflict is
// the car page's own check, so a trip shown here is one the car page accepts.
export function exampleTripFor(map: AvailabilityMap, now: Date = new Date()): ExampleTrip | null {
    const today = todayInBusinessTz(now)
    const time = slotValue(BUSINESS_OPEN_MINUTES)
    for (let i = 1; i <= FEATURED_WINDOW_DAYS; i++) {
        const start = addDays(today, i)
        const end = addDays(start, EXAMPLE_TRIP_DAYS)
        if (findTripConflict(start, time, end, time, map, now) === null) {
            return { start, end, startTime: time, endTime: time }
        }
    }
    return null
}

const percent = (fraction: number) => `${Math.round(fraction * 100)}%`

// "3 days", "a week", "two weeks", "30 days".
const WEEK_WORDS = ['', 'a week', 'two weeks', 'three weeks', 'four weeks']
function dayCount(days: number): string {
    if (days % 7 === 0 && WEEK_WORDS[days / 7]) return WEEK_WORDS[days / 7]!
    return `${days} days`
}

// "5% off from 3 days, 10% from a week, 15% from two weeks and 20% from three
// weeks. From 30 days, another 5% comes off on top, about 24% in all."
export function discountSummary(): string {
    const tiers = [...DISCOUNT_TIERS].sort((a, b) => a.minDays - b.minDays)
    const parts = tiers.map((tier, i) =>
        i === 0
            ? `${percent(tier.percent)} off from ${dayCount(tier.minDays)}`
            : `${percent(tier.percent)} from ${dayCount(tier.minDays)}`,
    )
    const list = parts.length > 1
        ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
        : parts[0] ?? ''

    const longTier = [...tiers].reverse().find(t => LONG_DURATION_DISCOUNT.minDays >= t.minDays)
    const combined = 1 - (1 - (longTier?.percent ?? 0)) * (1 - LONG_DURATION_DISCOUNT.percent)
    return `${list}. From ${dayCount(LONG_DURATION_DISCOUNT.minDays)}, another ` +
        `${percent(LONG_DURATION_DISCOUNT.percent)} comes off on top, about ${percent(combined)} in all.`
}

// "a day", "2 days", "36 hours".
function hoursPhrase(hours: number): string {
    if (hours === 24) return 'a day'
    if (hours % 24 === 0) return `${hours / 24} days`
    return `${hours} hours`
}

// "About 10 minutes from MSP" -> "about 10 minutes from MSP", leaving the
// acronym alone.
export function lowerFirst(text: string): string {
    return text.charAt(0).toLowerCase() + text.slice(1)
}

export const FEATURED_REVIEW_COUNT = 3
// Long enough to say something about the trip: "Great!" doesn't.
export const FEATURED_REVIEW_MIN_LENGTH = 40

// The reviews quoted on the homepage: the newest four- and five-star ones with
// something to say. The rating summary beside them counts every review, so the
// selection never changes the score a guest sees.
export function featuredReviews<R extends { rating: number; body: string | null }>(newestFirst: R[]): R[] {
    return newestFirst
        .filter(r => r.rating >= 4 && (r.body?.trim().length ?? 0) >= FEATURED_REVIEW_MIN_LENGTH)
        .slice(0, FEATURED_REVIEW_COUNT)
}

export const DEPOSIT_PLACED_PHRASE = hoursPhrase(DEPOSIT_PLACE_BEFORE_HOURS)
export const DEPOSIT_RELEASED_PHRASE = `${DEPOSIT_RELEASE_AFTER_HOURS} hours`
export const LEAD_TIME_PHRASE = `${MIN_LEAD_TIME_HOURS} hours`
export const SAME_DAY_PERCENT = percent(SAME_DAY_SURCHARGE.percent)
