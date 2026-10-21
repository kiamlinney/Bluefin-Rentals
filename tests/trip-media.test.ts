// Trip photos: guests can't upload for now (GUEST_TRIP_MEDIA_UPLOADS_ENABLED),
// so the photos page hides the button for them. The upload functions are
// callable directly, though, so the server has to refuse a guest on its own.

import { describe, expect, it } from 'vitest'
import { signIn } from './harness'
import { world, paidTrip, GUEST, ADMIN } from './fixtures'
import { createTripMediaUploadUrls, GUEST_TRIP_MEDIA_UPLOADS_ENABLED, recordTripMedia } from '../src/lib/db'

const NOW = '2026-10-10T17:00:00Z'
const START = '2026-10-20T15:00:00Z'
const END = '2026-10-23T15:00:00Z'

function setup() {
    world(NOW)
    const { booking } = paidTrip({ start: START, end: END, bookedAt: '2026-10-01T15:00:00Z' })
    return booking.id as string
}

describe('trip media uploads', () => {
    it('are off for guests', () => {
        expect(GUEST_TRIP_MEDIA_UPLOADS_ENABLED).toBe(false)
    })

    it('refuse a guest asking for upload URLs on their own trip', async () => {
        const bookingId = setup()
        signIn(GUEST)
        await expect(createTripMediaUploadUrls({ data: { bookingId, files: [] } }))
            .rejects.toThrow('Only Bluefin can add trip photos')
    })

    it('refuse a guest recording media on their own trip', async () => {
        const bookingId = setup()
        signIn(GUEST)
        await expect(recordTripMedia({ data: { bookingId, items: [] } }))
            .rejects.toThrow('Only Bluefin can add trip photos')
    })

    it('still let an owner upload', async () => {
        const bookingId = setup()
        signIn(ADMIN)
        await expect(createTripMediaUploadUrls({ data: { bookingId, files: [] } })).resolves.toEqual([])
        await expect(recordTripMedia({ data: { bookingId, items: [] } })).resolves.toEqual([])
    })
})
