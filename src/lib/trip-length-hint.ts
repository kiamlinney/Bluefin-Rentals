// "Return by 10:00 AM and this is a 3-day trip." A trip is billed in whole
// 24-hour periods from pickup (pricing.ts#calculateTripPrice), so running an
// hour past the last full day adds a whole day to the price. The car page
// used to do that silently; this works out whether the guest is just past a
// day boundary and what returning on it would save.
//
// Pure and isomorphic like pricing.ts, so the saving it quotes is computed by
// the same calculateTripPrice the checkout charges with.

import { addDays, calculateTripPrice, getTripDurationMinutes, type TripQuoteInput } from './pricing.ts'

/** How far into a billed day still counts as "just past" the previous one.
 *  A UI judgement, not a price rule: 20 hours into a day is a day the guest
 *  meant to book. */
export const SHORT_LAST_DAY_HOURS = 3

export type ShorterTripHint = {
    endDate: string   // 'YYYY-MM-DD'
    endTime: string   // 'H:mm', always the pickup time
    billableDays: number
    /** What returning then saves, tax included. Always > 0. */
    saving: number
}

export function shorterTripHint(input: TripQuoteInput): ShorterTripHint | null {
    const { startDate, startTime, endDate, endTime } = input
    if (!startDate || !endDate || !startTime || !endTime) return null

    const minutes = getTripDurationMinutes(startDate, startTime, endDate, endTime)
    const fullDays = Math.floor(minutes / (24 * 60))
    const overMinutes = minutes - fullDays * 24 * 60

    // Exactly on a boundary, or well into the last day: nothing to suggest.
    if (overMinutes === 0 || overMinutes > SHORT_LAST_DAY_HOURS * 60) return null
    // One day is the minimum trip, so a 1-day-and-a-bit trip can't get shorter.
    if (fullDays < 1) return null

    // The billed period runs 24 hours from pickup, so the boundary is the
    // pickup time of day. That slot is always inside opening hours (pickup
    // already is), and returning earlier can never collide with another trip.
    const shorterEnd = addDays(startDate, fullDays)
    const current = calculateTripPrice(input)
    const shorter = calculateTripPrice({ ...input, endDate: shorterEnd, endTime: startTime })

    const saving = Math.round((current.total - shorter.total) * 100) / 100
    // A shorter trip can lose a length discount and cost about the same; only
    // suggest it when it's actually cheaper.
    if (saving <= 0) return null

    return { endDate: shorterEnd, endTime: startTime, billableDays: shorter.billableDays, saving }
}
