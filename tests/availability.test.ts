// What /fleet's date search lists (getAvailableCars), and the rule under it
// (dateRangeIsBookable). It used to call a SQL function under the visitor's
// RLS, which couldn't see anyone else's bookings and listed every car as free.

import { describe, expect, it } from 'vitest'
import { h, signIn } from './harness'
import { world, paidTrip, unpaidCheckout, CAR, GUEST, OTHER_GUEST } from './fixtures'
import { getAvailableCars, searchFleet } from '../src/lib/db'
import {
    buildAvailabilityMap,
    businessTimeSlots,
    dateRangeIsBookable,
    findTripConflict,
    isBusinessSlot,
    nearestBookableTrip,
    searchProblem,
    searchRangeIsBookable,
    toOccupiedSpans,
} from '../src/lib/availability'
import { addDays } from '../src/lib/pricing'

const NOW = '2026-10-10T17:00:00Z' // noon Central
const listed = async (start: string, end: string, times: { startTime?: string; endTime?: string } = {}) =>
    ((await getAvailableCars({ data: { start, end, ...times } })) as { id: number }[]).map(c => c.id).sort()

describe('the /fleet date search', () => {
    it('hides a car that is booked, on a Turo trip, or blocked, for anyone searching', async () => {
        world(NOW)
        paidTrip({ start: '2026-10-14T15:00:00Z', end: '2026-10-17T15:00:00Z', bookedAt: NOW, userId: OTHER_GUEST })
        signIn(null)

        expect(await listed('2026-10-15', '2026-10-16')).toEqual([7])
        expect(await listed('2026-10-20', '2026-10-21')).toEqual([CAR, 7])

        h.db.insert('turo_bookings', { car_id: 7, start_time: '2026-10-20T15:00:00Z', end_time: '2026-10-22T15:00:00Z', turo_trip_id: 't1' })
        expect(await listed('2026-10-21', '2026-10-22')).toEqual([CAR])

        h.db.insert('car_blocked_dates', { car_id: CAR, start_date: '2026-10-21', end_date: '2026-10-21' })
        expect(await listed('2026-10-21', '2026-10-22')).toEqual([])
    })

    it('respects another guest’s live checkout hold, but not your own', async () => {
        world(NOW)
        unpaidCheckout({ start: '2026-10-14T15:00:00Z', end: '2026-10-16T15:00:00Z', createdAt: '2026-10-10T16:45:00Z', userId: GUEST })

        signIn(OTHER_GUEST)
        expect(await listed('2026-10-14', '2026-10-15')).toEqual([7])
        signIn(GUEST)
        expect(await listed('2026-10-14', '2026-10-15')).toEqual([CAR, 7])
    })

    it('ignores a checkout hold that has lapsed, and cars taken off the site', async () => {
        world(NOW)
        unpaidCheckout({ start: '2026-10-14T15:00:00Z', end: '2026-10-16T15:00:00Z', createdAt: '2026-10-10T14:00:00Z', userId: GUEST })
        h.db.rows('cars').find(c => c.id === 7)!.is_available = false
        signIn(OTHER_GUEST)
        expect(await listed('2026-10-14', '2026-10-15')).toEqual([CAR])
    })

    it('rejects malformed dates instead of guessing', async () => {
        world(NOW)
        await expect(getAvailableCars({ data: { start: '2026-10-15T00:00:00Z', end: '2026-10-16' } })).rejects.toThrow('valid dates')
    })

    it('narrows by the search bar’s optional times', async () => {
        world(NOW)
        // Returns 10am Central on the 16th, so with the turnaround the car can
        // go out again from 1pm that day.
        paidTrip({ start: '2026-10-14T15:00:00Z', end: '2026-10-16T15:00:00Z', bookedAt: NOW, userId: OTHER_GUEST })
        signIn(null)

        expect(await listed('2026-10-16', '2026-10-18')).toEqual([CAR, 7])
        expect(await listed('2026-10-16', '2026-10-18', { startTime: '10:00' })).toEqual([7])
        expect(await listed('2026-10-16', '2026-10-18', { startTime: '13:00' })).toEqual([CAR, 7])
        expect(await listed('2026-10-16', '2026-10-18', { startTime: '13:00', endTime: '15:00' })).toEqual([CAR, 7])
    })

    it('rejects a time that isn’t one of our slots', async () => {
        world(NOW)
        await expect(listed('2026-10-15', '2026-10-16', { startTime: '10:15' })).rejects.toThrow('valid times')
        await expect(listed('2026-10-15', '2026-10-16', { endTime: '3:00' })).rejects.toThrow('valid times')
    })
})

describe('what /fleet shows for a search (searchFleet)', () => {
    const ids = (cars: { id: number }[]) => cars.map(c => c.id).sort()

    it('lists the taken cars too, each with the nearest trip it could take', async () => {
        world(NOW)
        paidTrip({ start: '2026-10-14T15:00:00Z', end: '2026-10-17T15:00:00Z', bookedAt: NOW, userId: OTHER_GUEST })
        signIn(null)

        const result = await searchFleet({ data: { start: '2026-10-15', end: '2026-10-16', startTime: '10:00', endTime: '10:00' } })
        expect(result.problem).toBeNull()
        expect(ids(result.free)).toEqual([7])
        expect(result.booked.map(c => [c.id, c.nextFree])).toEqual([
            // Out from 10 AM on the 14th, so three days earlier is the nearest that
            // fits; three days later the car is still out.
            [CAR, { start: '2026-10-12', end: '2026-10-13' }],
        ])
    })

    it('says what’s wrong with dates no car could take, and shows every car undated', async () => {
        world(NOW)
        paidTrip({ start: '2026-10-14T15:00:00Z', end: '2026-10-17T15:00:00Z', bookedAt: NOW, userId: OTHER_GUEST })
        signIn(null)

        for (const [data, kind] of [
            [{ start: '2026-10-09', end: '2026-10-12' }, 'past'],
            [{ start: '2026-10-16', end: '2026-10-15' }, 'reversed'],
            [{ start: '2026-10-15', end: '2026-10-15' }, 'too-short'],
            [{ start: '2026-10-10', end: '2026-10-12', startTime: '13:00' }, 'too-soon'],
        ] as const) {
            const result = await searchFleet({ data })
            expect(result.problem?.kind, JSON.stringify(data)).toBe(kind)
            expect(ids(result.free)).toEqual([CAR, 7])
            expect(result.free.some(c => 'trip' in c)).toBe(false)
            expect(result.booked).toEqual([])
            // Asked only for free cars, there are none.
            expect(await getAvailableCars({ data })).toEqual([])
        }
    })

    it('without dates, is every listed car, cheapest first', async () => {
        world(NOW)
        signIn(null)
        const result = await searchFleet({ data: {} })
        const prices = result.free.map(c => Number(c.price_per_day))
        expect(prices).toEqual([...prices].sort((a, b) => a - b))
        expect(ids(result.free)).toEqual([CAR, 7])
    })
})

describe('searchRangeIsBookable', () => {
    const map = (rows: Parameters<typeof toOccupiedSpans>[0]) => buildAvailabilityMap(toOccupiedSpans(rows))
    const now = new Date(NOW)
    // Back from a trip at 10am Central on the 16th; out on the next at 3pm on the 20th.
    const m = map([
        { kind: 'booking', start_time: '2026-10-14T15:00:00Z', end_time: '2026-10-16T15:00:00Z' },
        { kind: 'booking', start_time: '2026-10-20T20:00:00Z', end_time: '2026-10-22T20:00:00Z' },
    ])

    it('without times, answers exactly what dateRangeIsBookable does', () => {
        for (let s = 0; s < 16; s++) {
            for (let len = -1; len < 8; len++) {
                const start = addDays('2026-10-09', s)
                const end = addDays(start, len)
                expect(searchRangeIsBookable(start, undefined, end, undefined, m, now), `${start} → ${end}`)
                    .toBe(dateRangeIsBookable(start, end, m, now))
            }
        }
    })

    it('holds a start time to the turnaround after the previous trip', () => {
        expect(searchRangeIsBookable('2026-10-16', '12:30', '2026-10-18', undefined, m, now)).toBe(false)
        expect(searchRangeIsBookable('2026-10-16', '13:00', '2026-10-18', undefined, m, now)).toBe(true)
    })

    it('holds an end time to the turnaround before the next trip', () => {
        expect(searchRangeIsBookable('2026-10-18', undefined, '2026-10-20', '12:30', m, now)).toBe(false)
        expect(searchRangeIsBookable('2026-10-18', undefined, '2026-10-20', '12:00', m, now)).toBe(true)
    })

    it('holds a start time today to the lead time', () => {
        // Noon now, so 3pm is the earliest start today.
        expect(searchRangeIsBookable('2026-10-10', '14:30', '2026-10-12', undefined, m, now)).toBe(false)
        expect(searchRangeIsBookable('2026-10-10', '15:00', '2026-10-12', undefined, m, now)).toBe(true)
    })

    it('with both times, is the car page’s own check', () => {
        for (const [start, startTime, end, endTime] of [
            ['2026-10-16', '13:00', '2026-10-20', '12:00'],
            ['2026-10-16', '12:00', '2026-10-20', '12:00'],
            ['2026-10-16', '13:00', '2026-10-20', '13:00'],
            ['2026-10-17', '10:00', '2026-10-23', '10:00'],
        ]) {
            expect(searchRangeIsBookable(start, startTime, end, endTime, m, now))
                .toBe(findTripConflict(start, startTime, end, endTime, m, now) === null)
        }
    })

    it('needs at least 24 hours, as the car page does', () => {
        const free = map([])
        // A same-day trip is never 24 hours: we close at 11 PM.
        expect(searchRangeIsBookable('2026-10-15', undefined, '2026-10-15', undefined, free, now)).toBe(false)
        expect(searchRangeIsBookable('2026-10-15', '10:00', '2026-10-15', '23:00', free, now)).toBe(false)
        // 2 PM to 10 AM the next day is 20 hours.
        expect(searchRangeIsBookable('2026-10-15', '14:00', '2026-10-16', '10:00', free, now)).toBe(false)
        expect(searchRangeIsBookable('2026-10-15', '14:00', '2026-10-16', '14:00', free, now)).toBe(true)
        // Without times, the most forgiving pair decides.
        expect(searchRangeIsBookable('2026-10-15', '14:00', '2026-10-16', undefined, free, now)).toBe(true)
        expect(searchRangeIsBookable('2026-10-15', undefined, '2026-10-16', '10:00', free, now)).toBe(true)
    })

    it('counts the turnaround when it decides a trip is long enough', () => {
        // Back at 10 AM on the 16th, so the earliest start is 1 PM; out again at 3 PM
        // on the 17th, so the latest return is noon. 23 hours at best.
        const tight = map([
            { kind: 'booking', start_time: '2026-10-14T15:00:00Z', end_time: '2026-10-16T15:00:00Z' },
            { kind: 'booking', start_time: '2026-10-17T20:00:00Z', end_time: '2026-10-19T20:00:00Z' },
        ])
        expect(searchRangeIsBookable('2026-10-16', undefined, '2026-10-17', undefined, tight, now)).toBe(false)
        expect(dateRangeIsBookable('2026-10-16', '2026-10-17', tight, now)).toBe(false)
    })
})

describe('searchProblem', () => {
    const now = new Date(NOW) // noon Central on the 10th, so 3 PM is the earliest start today

    it('names what is wrong with the search itself', () => {
        expect(searchProblem('2026-10-09', undefined, '2026-10-12', undefined, now)).toEqual({ kind: 'past' })
        expect(searchProblem('2026-10-15', undefined, '2026-10-14', undefined, now)).toEqual({ kind: 'reversed' })
        expect(searchProblem('2026-10-15', undefined, '2026-10-15', undefined, now)).toEqual({ kind: 'too-short' })
        expect(searchProblem('2026-10-15', '14:00', '2026-10-16', '10:00', now)).toEqual({ kind: 'too-short' })
        expect(searchProblem('2026-10-10', '14:00', '2026-10-12', undefined, now)).toEqual({ kind: 'too-soon', earliestStart: 900 })
    })

    it('knows when today’s pickups are over', () => {
        const late = new Date('2026-10-11T02:30:00Z') // 9:30 PM Central on the 10th
        expect(searchProblem('2026-10-10', undefined, '2026-10-12', undefined, late)).toEqual({ kind: 'today-closed' })
    })

    it('finds nothing wrong with a search a car could take', () => {
        expect(searchProblem('2026-10-10', undefined, '2026-10-11', undefined, now)).toBeNull()
        expect(searchProblem('2026-10-10', '15:00', '2026-10-11', '15:00', now)).toBeNull()
        expect(searchProblem('2026-10-15', '14:00', '2026-10-16', '14:00', now)).toBeNull()
    })

    it('agrees with searchRangeIsBookable on a free car', () => {
        const free = buildAvailabilityMap(toOccupiedSpans([]))
        const times = [undefined, '10:00', '14:00', '23:00']
        for (let s = -1; s < 4; s++) {
            for (let len = -1; len < 3; len++) {
                for (const startTime of times) {
                    for (const endTime of times) {
                        const start = addDays('2026-10-10', s)
                        const end = addDays(start, len)
                        expect(searchProblem(start, startTime, end, endTime, now) === null, `${start} ${startTime} → ${end} ${endTime}`)
                            .toBe(searchRangeIsBookable(start, startTime, end, endTime, free, now))
                    }
                }
            }
        }
    })
})

describe('nearestBookableTrip', () => {
    const now = new Date(NOW)
    const m = buildAvailabilityMap(toOccupiedSpans([
        { kind: 'booking', start_time: '2026-10-14T15:00:00Z', end_time: '2026-10-18T15:00:00Z' },
    ]))

    it('offers the nearest trip of the same length and times', () => {
        // The 15th–17th is taken; three days later the car is back and turned around.
        expect(nearestBookableTrip('2026-10-15', '10:00', '2026-10-17', '10:00', m, now, 30))
            .toEqual({ start: '2026-10-11', end: '2026-10-13' })
        // From today there's no earlier room, so it looks later.
        expect(nearestBookableTrip('2026-10-13', '13:00', '2026-10-16', '13:00', m, now, 30))
            .toEqual({ start: '2026-10-18', end: '2026-10-21' })
    })

    it('gives up past its window', () => {
        expect(nearestBookableTrip('2026-10-15', '10:00', '2026-10-17', '10:00', m, now, 1)).toBeNull()
    })
})

describe('the search bar’s time slots', () => {
    it('runs from opening to closing, spelled the way the car page spells them', () => {
        const slots = businessTimeSlots()
        expect(slots[0]).toEqual({ value: '10:00', label: '10:00 AM', minutes: 600 })
        expect(slots.at(-1)).toEqual({ value: '23:00', label: '11:00 PM', minutes: 1380 })
        expect(slots.every(s => isBusinessSlot(s.value))).toBe(true)
    })

    it('accepts only those slots from a URL', () => {
        // '10:60' is 11:00 by arithmetic, but not a spelling the dropdown emits.
        for (const bad of ['9:30', '23:30', '10:15', '10:60', '010:00', '10:0', '', 'noon', 600, undefined]) {
            expect(isBusinessSlot(bad), String(bad)).toBe(false)
        }
    })
})

describe('dateRangeIsBookable', () => {
    const map = (rows: Parameters<typeof toOccupiedSpans>[0]) => buildAvailabilityMap(toOccupiedSpans(rows))
    const now = new Date(NOW)

    it('needs the whole trip free, with the turnaround either side', () => {
        // A trip ending 9pm Central on the 15th: the 15th can't host a start.
        const m = map([{ kind: 'booking', start_time: '2026-10-13T15:00:00Z', end_time: '2026-10-16T02:00:00Z' }])
        expect(dateRangeIsBookable('2026-10-14', '2026-10-14', m, now)).toBe(false)
        expect(dateRangeIsBookable('2026-10-15', '2026-10-15', m, now)).toBe(false)
        expect(dateRangeIsBookable('2026-10-16', '2026-10-18', m, now)).toBe(true)
        // It starts at 10am on the 13th, the moment we open, so with the 3-hour
        // turnaround nothing can be returned that day; the 12th is fine.
        expect(dateRangeIsBookable('2026-10-11', '2026-10-13', m, now)).toBe(false)
        expect(dateRangeIsBookable('2026-10-11', '2026-10-12', m, now)).toBe(true)
        expect(dateRangeIsBookable('2026-10-11', '2026-10-17', m, now)).toBe(false) // straddles it
    })

    it('refuses dates in the past and a range that ends before it starts', () => {
        const m = map([])
        expect(dateRangeIsBookable('2026-10-09', '2026-10-12', m, now)).toBe(false)
        expect(dateRangeIsBookable('2026-10-15', '2026-10-14', m, now)).toBe(false)
        expect(dateRangeIsBookable('2026-10-15', '2026-10-15', m, now)).toBe(false) // under 24 hours
        expect(dateRangeIsBookable('2026-10-15', '2026-10-16', m, now)).toBe(true)
    })

    it('treats an admin block as whole days, free again the day after', () => {
        const m = map([{ kind: 'block', start_date: '2026-10-15', end_date: '2026-10-16' }])
        expect(dateRangeIsBookable('2026-10-16', '2026-10-16', m, now)).toBe(false)
        expect(dateRangeIsBookable('2026-10-17', '2026-10-18', m, now)).toBe(true)
    })
})
