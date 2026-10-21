// Trip dates and URLs for the browser tests.

// A date key (YYYY-MM-DD) `daysAhead` days from today, on this machine's clock.
export function dateKeyFromToday(daysAhead: number): string {
    const date = new Date()
    date.setDate(date.getDate() + daysAhead)
    return date.toLocaleDateString('en-CA')
}

export type TestTrip = { start: string; end: string; startTime: string; endTime: string }

// A two-day trip far enough out that no lead-time rule applies, at slots inside
// opening hours (BUSINESS_OPEN_MINUTES–BUSINESS_CLOSE_MINUTES).
export function testTrip(daysAhead = 14): TestTrip {
    return {
        start: dateKeyFromToday(daysAhead),
        end: dateKeyFromToday(daysAhead + 2),
        startTime: '11:00',
        endTime: '11:00',
    }
}

// The car page with a trip filled in: what /fleet's cards link to.
export function carPageUrl(carPath: string, trip: TestTrip): string {
    return `${carPath}?${new URLSearchParams(trip)}`
}

// The checkout address the car page's Continue produces (fleet/$carSlug.tsx,
// handleContinue), for a home-base pickup. `subtotal` is only a display hint;
// the server re-prices it.
export function checkoutUrl(carId: string, trip: TestTrip): string {
    const search = new URLSearchParams({
        startDate: trip.start,
        endDate: trip.end,
        startTime: trip.startTime,
        endTime: trip.endTime,
        totalDays: '2',
        subtotal: '0',
        pickupLocation: 'Home base',
        pickupKind: 'home',
    })
    return `/checkout/${carId}?${search}`
}
