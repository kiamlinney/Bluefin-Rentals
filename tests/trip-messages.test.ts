// The guest's trip messages (src/lib/trip-messages.ts): which pickup gets which
// text, when the return and post-trip messages are due, and the sweep sending
// each exactly once (src/lib/trip-message-email.ts, runPaymentsSweep steps 7-8).

import { describe, expect, it } from 'vitest'
import { h, emailsTo } from './harness'
import { world, paidTrip, depositHold, readyTrip, bookingRow, CAR, GUEST_EMAIL } from './fixtures'
import { Constants } from '../src/lib/database.types'
import { HOME_BASE, PICKUP_LOCATIONS } from '../src/lib/pickup'
import {
    buildPickupMessage,
    buildPostTripMessage,
    buildReturnMessage,
    pickupMessageKind,
    pickupPreview,
    returnMessageDueAt,
    tripMessageDue,
    tripMessageText,
    POST_TRIP_MESSAGE_WINDOW_DAYS,
    type TripMessageContext,
} from '../src/lib/trip-messages'
import { notifyGuestTripMessage } from '../src/lib/trip-message-email'
import { runPaymentsSweep } from '../src/lib/payments.server'

const db = () => h.db as any
const DELIVERY = '1600 Grand Avenue, Saint Paul, MN 55105'
const PICKUPS = [HOME_BASE.fullAddress, ...PICKUP_LOCATIONS.map(l => l.bookingLabel), DELIVERY]

const ctx = (o: Partial<TripMessageContext> = {}): TripMessageContext => ({
    guestFullName: 'Gina Guest',
    carMake: 'Jeep',
    pickupLocation: HOME_BASE.fullAddress,
    startTime: '2026-10-20T15:00:00Z',
    endTime: '2026-10-24T15:00:00Z',
    lockboxCode: '4821',
    prepaidFuel: false,
    ...o,
})

const BUILDERS = { pickup: buildPickupMessage, return: buildReturnMessage, 'post-trip': buildPostTripMessage }

describe('which messages a pickup gets', () => {
    it('reads the kind off the stored pickup_location', () => {
        expect(pickupMessageKind(HOME_BASE.fullAddress)).toBe('home')
        expect(pickupMessageKind('Home base')).toBe('home')
        expect(pickupMessageKind('')).toBe('home')
        expect(pickupMessageKind(null)).toBe('home')
        for (const location of PICKUP_LOCATIONS) {
            expect(pickupMessageKind(location.bookingLabel)).toBe(location.kind)
        }
        expect(pickupMessageKind(DELIVERY)).toBe('delivery')
    })

    it('gives the airport, hotel, light rail, home base and delivery each their own instructions', () => {
        const texts = PICKUPS.map(p => tripMessageText(buildPickupMessage(ctx({ pickupLocation: p }))))
        expect(new Set(texts).size).toBe(PICKUPS.length)
        expect(tripMessageText(buildPickupMessage(ctx({ pickupLocation: 'MSP - Minneapolis, MN' })))).toContain('Red Parking Ramp')
        expect(tripMessageText(buildReturnMessage(ctx({ pickupLocation: 'MSP - Minneapolis, MN' })))).toContain('Glumack')
    })
})

// The car page's "How pickup works" block summarises the pickup message, so
// each fact it repeats has to be one the message actually gives.
describe('the car page pickup preview', () => {
    const message = (pickupLocation: string) => tripMessageText(buildPickupMessage(ctx({ pickupLocation })))

    it('agrees with the airport message on which ramp, for which terminal', () => {
        const preview = pickupPreview('airport')!
        const email = message('MSP - Minneapolis, MN')
        expect(preview.body).toMatch(/Red Ramp.*Terminal 1/)
        expect(preview.body).toMatch(/Purple Ramp.*Terminal 2/)
        expect(email).toMatch(/Terminal 1[\s\S]*Red Parking Ramp/)
        expect(email).toMatch(/Terminal 2[\s\S]*Purple Ramp/)
    })

    it('agrees with the home and delivery messages', () => {
        expect(pickupPreview('home')!.body).toMatch(/street/)
        expect(message(HOME_BASE.fullAddress)).toMatch(/parked on the street/)
        expect(pickupPreview('home')!.body).toMatch(/lock box on the driver side window/)
        expect(message(HOME_BASE.fullAddress)).toMatch(/lock box mounted on the driver side window/)
        expect(pickupPreview('delivery')!.body).toMatch(/day before your trip/)
        expect(message(DELIVERY)).toMatch(/day before your trip/)
    })

    it('says nothing for the hotel and light rail, whose messages are still drafts', () => {
        expect(pickupPreview('hotel')).toBeNull()
        expect(pickupPreview('transit')).toBeNull()
    })

    it('never mentions Turo', () => {
        for (const kind of ['home', 'airport', 'hotel', 'transit', 'delivery'] as const) {
            const preview = pickupPreview(kind)
            expect(`${preview?.title ?? ''} ${preview?.body ?? ''}`).not.toMatch(/turo/i)
        }
    })
})

describe('what the messages say', () => {
    it('never mentions Turo, never prints a gap, for every pickup, code and fuel case', () => {
        for (const pickupLocation of PICKUPS) {
            for (const lockboxCode of ['4821', null]) {
                for (const prepaidFuel of [true, false]) {
                    for (const guestFullName of ['Gina Guest', null]) {
                        for (const build of Object.values(BUILDERS)) {
                            const text = tripMessageText(build(ctx({ pickupLocation, lockboxCode, prepaidFuel, guestFullName })))
                            expect(text).not.toMatch(/turo/i)
                            expect(text).not.toMatch(/null|undefined|\{|\}|Guest First Name|Vehicle Make/)
                            expect(text).not.toMatch(/  /)
                        }
                    }
                }
            }
        }
    })

    it('fills in the guest, the car, the date and the delivery address', () => {
        const airport = tripMessageText(buildPickupMessage(ctx({ pickupLocation: 'MSP - Minneapolis, MN' })))
        expect(airport).toContain('Greetings Gina,')
        expect(airport).toContain('The Jeep will be ready to go for your trip on Tuesday, October 20.')

        const delivery = buildPickupMessage(ctx({ pickupLocation: DELIVERY }))
        expect(tripMessageText(delivery)).toContain(DELIVERY)
        expect(tripMessageText(buildReturnMessage(ctx({ pickupLocation: DELIVERY })))).toContain(`collecting the Jeep from:\n• ${DELIVERY}`)
    })

    it("uses the car's own lockbox code, and none it doesn't have", () => {
        const home = tripMessageText(buildPickupMessage(ctx({ lockboxCode: '4821' })))
        expect(home).toContain('(4821)')
        expect(home).not.toContain('2034')
        expect(tripMessageText(buildPickupMessage(ctx({ lockboxCode: null })))).toContain('We will send you the code before your trip starts.')

        const airportReturn = (code: string | null) =>
            tripMessageText(buildReturnMessage(ctx({ pickupLocation: 'MSP - Minneapolis, MN', lockboxCode: code })))
        expect(airportReturn('4821')).toContain('Enter the code (4821)')
        expect(airportReturn(null)).toContain('Enter the same code you used at pick up')
    })

    it("doesn't ask a guest who prepaid for fuel to refill", () => {
        for (const pickupLocation of PICKUPS) {
            const prepaid = tripMessageText(buildReturnMessage(ctx({ pickupLocation, prepaidFuel: true })))
            expect(prepaid).not.toContain('same level of fuel')
        }
        const airport = tripMessageText(buildReturnMessage(ctx({ pickupLocation: 'MSP - Minneapolis, MN', prepaidFuel: true })))
        expect(airport).toContain('You prepaid for fuel')
    })
})

describe('when the return and post-trip messages are due', () => {
    const START = '2026-10-20T15:00:00Z'
    const END = '2026-10-24T15:00:00Z' // 4 days: 3/4 is 2026-10-23T15:00Z
    const trip = (status: string, o: Record<string, string | null> = {}) => ({
        status, start_time: START, end_time: END, return_notified_at: null, post_trip_notified_at: null, ...o,
    })

    it('puts the return message at 3/4 of the trip, on its current end', () => {
        expect(returnMessageDueAt(START, END).toISOString()).toBe('2026-10-23T15:00:00.000Z')
        // An extension by a day moves it 18 hours later.
        expect(returnMessageDueAt(START, '2026-10-25T15:00:00Z').toISOString()).toBe('2026-10-24T09:00:00.000Z')
    })

    it('sends the return message only between 3/4 and the end, once', () => {
        expect(tripMessageDue(trip('confirmed'), new Date('2026-10-23T14:59:00Z'))).toBeNull()
        expect(tripMessageDue(trip('confirmed'), new Date('2026-10-23T15:00:00Z'))).toBe('return')
        expect(tripMessageDue(trip('confirmed'), new Date('2026-10-24T14:59:00Z'))).toBe('return')
        expect(tripMessageDue(trip('confirmed'), new Date(END))).toBeNull()
        expect(tripMessageDue(trip('confirmed', { return_notified_at: '2026-10-23T15:00:00Z' }), new Date('2026-10-23T16:00:00Z'))).toBeNull()
    })

    it(`sends the thank-you to completed trips that ended in the last ${POST_TRIP_MESSAGE_WINDOW_DAYS} days, once`, () => {
        expect(tripMessageDue(trip('completed'), new Date('2026-10-24T16:00:00Z'))).toBe('post-trip')
        expect(tripMessageDue(trip('completed'), new Date('2026-10-31T14:59:00Z'))).toBe('post-trip')
        expect(tripMessageDue(trip('completed'), new Date('2026-10-31T15:00:00Z'))).toBeNull()
        expect(tripMessageDue(trip('completed', { post_trip_notified_at: '2026-10-24T16:00:00Z' }), new Date('2026-10-25T00:00:00Z'))).toBeNull()
    })

    it('owes each status exactly what was decided', () => {
        const expected: Record<string, { during: string | null; after: string | null }> = {
            confirmed: { during: 'return', after: null },
            completed: { during: null, after: 'post-trip' },
            pending: { during: null, after: null },
            expired: { during: null, after: null },
            failed: { during: null, after: null },
            canceled: { during: null, after: null },
        }
        for (const status of Constants.public.Enums.booking_status) {
            expect(expected[status], `no decision for status "${status}"`).toBeDefined()
            expect(tripMessageDue(trip(status), new Date('2026-10-24T00:00:00Z'))).toBe(expected[status].during)
            expect(tripMessageDue(trip(status), new Date('2026-10-25T00:00:00Z'))).toBe(expected[status].after)
        }
    })
})

describe('the sweep sends them', () => {
    const START = '2026-10-20T15:00:00Z'
    const END = '2026-10-24T15:00:00Z'
    const BOOKED = '2026-10-01T15:00:00Z'
    const returnEmails = () => emailsTo(GUEST_EMAIL).filter(e => e.subject.startsWith('Return instructions'))
    const thankYous = () => emailsTo(GUEST_EMAIL).filter(e => e.subject.startsWith('Thanks for your trip'))

    it('sends the return message once 3/4 of the trip has gone by, and only once', async () => {
        world('2026-10-23T14:00:00Z')
        const { booking } = paidTrip({ start: START, end: END, bookedAt: BOOKED })

        await runPaymentsSweep(db(), new Date('2026-10-23T14:00:00Z'))
        expect(returnEmails()).toHaveLength(0)

        const sweep = await runPaymentsSweep(db(), new Date('2026-10-23T15:10:00Z'))
        expect(sweep.returnMessagesSent).toBe(1)
        expect(returnEmails()).toHaveLength(1)
        expect(bookingRow(booking.id).return_notified_at).toBe('2026-10-23T15:10:00.000Z')

        await runPaymentsSweep(db(), new Date('2026-10-23T15:25:00Z'))
        expect(returnEmails()).toHaveLength(1)
    })

    it('sends nothing to a canceled trip, or after the trip has ended', async () => {
        world('2026-10-23T16:00:00Z')
        paidTrip({ start: START, end: END, bookedAt: BOOKED, status: 'canceled' })
        paidTrip({ start: '2026-10-19T15:00:00Z', end: '2026-10-23T15:00:00Z', bookedAt: BOOKED, carId: 7 })

        const sweep = await runPaymentsSweep(db(), new Date('2026-10-23T16:00:00Z'))
        expect(sweep.returnMessagesSent).toBe(0)
        expect(returnEmails()).toHaveLength(0)
    })

    it('tries again on the next run when Gmail fails', async () => {
        world('2026-10-23T15:10:00Z')
        const { booking } = paidTrip({ start: START, end: END, bookedAt: BOOKED })
        depositHold(booking) // so the sweep's hold step sends nothing first

        h.failNextEmails = 1
        await runPaymentsSweep(db(), new Date('2026-10-23T15:10:00Z'))
        expect(returnEmails()).toHaveLength(0)
        expect(bookingRow(booking.id).return_notified_at).toBeNull()

        await runPaymentsSweep(db(), new Date('2026-10-23T15:25:00Z'))
        expect(returnEmails()).toHaveLength(1)
    })

    it('waits for a moved end: an extension made before 3/4 pushes the message back', async () => {
        world('2026-10-23T15:10:00Z')
        const { booking } = paidTrip({ start: START, end: '2026-10-25T15:00:00Z', bookedAt: BOOKED })

        await runPaymentsSweep(db(), new Date('2026-10-23T15:10:00Z')) // 3/4 of the longer trip is 10-24 09:00
        expect(returnEmails()).toHaveLength(0)
        expect(bookingRow(booking.id).return_notified_at).toBeNull()

        await runPaymentsSweep(db(), new Date('2026-10-24T09:05:00Z'))
        expect(returnEmails()).toHaveLength(1)
    })

    it('sends the thank-you once a trip is completed, once, and not to old trips', async () => {
        world('2026-10-24T16:00:00Z')
        const { booking } = paidTrip({ start: START, end: END, bookedAt: BOOKED, status: 'completed' })
        paidTrip({ start: '2026-10-10T15:00:00Z', end: '2026-10-14T15:00:00Z', bookedAt: BOOKED, status: 'completed', carId: 7 })
        // Ended, but the hourly job hasn't marked it completed yet.
        paidTrip({ start: '2026-10-20T16:00:00Z', end: '2026-10-24T15:30:00Z', bookedAt: BOOKED, carId: 7 })

        const sweep = await runPaymentsSweep(db(), new Date('2026-10-24T16:00:00Z'))
        expect(sweep.postTripMessagesSent).toBe(1)
        expect(thankYous()).toHaveLength(1)
        expect(thankYous()[0].text).toContain('leave a review')
        expect(thankYous()[0].html).toContain(`/trips/${booking.id}`)

        await runPaymentsSweep(db(), new Date('2026-10-24T16:15:00Z'))
        expect(thankYous()).toHaveLength(1)
    })

    it('claims each message itself, whoever calls it: once, on time, and only for a live trip', async () => {
        world('2026-10-23T15:10:00Z')
        const { booking } = paidTrip({ start: START, end: END, bookedAt: BOOKED })
        const canceled = paidTrip({ start: START, end: END, bookedAt: BOOKED, status: 'canceled', carId: 7 })

        // Too early, even when asked directly; the claim is let go.
        expect(await notifyGuestTripMessage(db(), booking.id, 'return', new Date('2026-10-22T15:00:00Z'))).toBe(false)
        expect(bookingRow(booking.id).return_notified_at).toBeNull()
        // A canceled trip is never owed it.
        expect(await notifyGuestTripMessage(db(), canceled.booking.id, 'return', new Date('2026-10-23T15:10:00Z'))).toBe(false)
        // A confirmed trip isn't owed the thank-you.
        expect(await notifyGuestTripMessage(db(), booking.id, 'post-trip', new Date('2026-10-23T15:10:00Z'))).toBe(false)

        expect(await notifyGuestTripMessage(db(), booking.id, 'return', new Date('2026-10-23T15:10:00Z'))).toBe(true)
        expect(await notifyGuestTripMessage(db(), booking.id, 'return', new Date('2026-10-23T15:11:00Z'))).toBe(false)
        expect(returnEmails()).toHaveLength(1)
    })

    it("gives the airport return the car's code only once the deposit hold is on", async () => {
        world('2026-10-23T15:10:00Z')
        h.db.insert('car_secrets', { car_id: CAR, lockbox_code: '4821' })
        const { booking } = paidTrip({ start: START, end: END, bookedAt: BOOKED })
        h.db.find('bookings', booking.id)!.pickup_location = 'MSP - Minneapolis, MN'

        expect(await notifyGuestTripMessage(db(), booking.id, 'return', new Date('2026-10-23T15:10:00Z'))).toBe(true)
        expect(returnEmails()[0].text).not.toContain('4821')
        expect(returnEmails()[0].text).toContain('Enter the same code you used at pick up')

        h.db.find('bookings', booking.id)!.return_notified_at = null
        depositHold(booking)
        readyTrip(booking)
        await notifyGuestTripMessage(db(), booking.id, 'return', new Date('2026-10-23T15:20:00Z'))
        expect(returnEmails()[1].text).toContain('Enter the code (4821)')
    })
})
