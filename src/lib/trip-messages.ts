// The three messages a guest gets over a trip: pickup instructions when the
// payment clears, return instructions once 3/4 of the trip has gone by, and a
// thank-you once it's over. Each depends on where the car was picked up.
//
// Pure and isomorphic on purpose: every message is sent as an email from the
// server and shown read-only on the trip page in the browser, and those two have
// to say exactly the same thing. A guest who reads the page and the email side
// by side and finds different pickup instructions has no way to know which is
// right.
//
// The wording is the owners', from the messages they used to send by hand,
// apart from the hotel, light rail and delivery-return messages, which follow
// the same pattern. None of them mentions Turo: these guests booked with us,
// and tests/trip-messages.test.ts fails if one ever does.

import type { Database } from './database.types.ts'
import { HOME_BASE, PICKUP_LOCATIONS, type PickupLocationKind } from './pickup.ts'
import { formatBusinessDate, formatBusinessTime } from './dates.ts'
import { CONTACT_PHONE } from './business.ts'
import { ownedExtraIds } from './extras.ts'

type BookingStatus = Database['public']['Enums']['booking_status']

// ── Shape ────────────────────────────────────────────────────────────────────

export type MessageBlock =
    | { type: 'text'; text: string }
    | { type: 'list'; items: string[]; ordered?: boolean }

export type TripMessageKind = 'pickup' | 'return' | 'post-trip'

export type TripMessage = {
    kind: TripMessageKind
    blocks: MessageBlock[]
    /** Null where the owners' message has none. */
    signoff: string | null
}

export type TripMessageContext = {
    /** The guest's full name; only the first word is used. */
    guestFullName: string | null
    carMake: string
    /** bookings.pickup_location, exactly as stored. */
    pickupLocation: string | null
    startTime: string
    endTime: string
    /**
     * The car's lockbox code, or null when there is none or the guest may not
     * have it yet (lockbox.server.ts#guestLockboxCode).
     *
     * Null drops the code sentences rather than printing a gap or the word
     * "null". A guest told the code is "null" thinks the system is broken.
     */
    lockboxCode: string | null
    /** The trip bought the prepaid-refuel extra (hasPrepaidFuel). */
    prepaidFuel: boolean
}

const SIGNOFF_NICK_AND_JED = 'Best, Nick and Jed with Bluefin Rentals.'
const SIGNOFF_JED_AND_NICK = 'Best, Jed and Nick with Bluefin Rentals.'

const text = (value: string): MessageBlock => ({ type: 'text', text: value })
const list = (items: string[], ordered = false): MessageBlock => ({ type: 'list', items, ordered })

function guestFirstName(fullName: string | null): string {
    return fullName?.trim().split(/\s+/)[0] ?? ''
}

const DAY_FORMAT = { weekday: 'long', month: 'long', day: 'numeric' } as const

// ── Which pickup a booking is ───────────────────────────────────────────────

export type PickupMessageKind = 'home' | PickupLocationKind | 'delivery'

/**
 * Which set of messages a booking gets, from the pickup_location it stored.
 *
 * Bookings keep only that string, so this is a lookup against the same table
 * the string was written from: the home base's address, a listed location's
 * bookingLabel, and anything else is a delivery address the guest typed.
 * Renaming a location's bookingLabel therefore moves its older bookings onto
 * the delivery messages.
 */
export function pickupMessageKind(pickupLocation: string | null): PickupMessageKind {
    const stored = pickupLocation?.trim() ?? ''
    // 'Home base' is what pages print when the column is empty, and what the
    // earliest bookings stored.
    if (!stored || stored === HOME_BASE.fullAddress || stored === 'Home base') return 'home'
    const listed = PICKUP_LOCATIONS.find(location => location.bookingLabel === stored)
    return listed ? listed.kind : 'delivery'
}

export function hasPrepaidFuel(quote: { extras?: { id: string }[] | null } | null | undefined): boolean {
    return ownedExtraIds(quote).includes('prepaid-refuel')
}

/** What the builders need, read off a booking row. Shared by the emails and
 *  the trip page so both describe the same trip. */
export function tripMessageContext(
    row: {
        start_time: string
        end_time: string
        pickup_location: string | null
        price_quote?: unknown
        cars: { make: string } | null
        profiles: { full_name: string | null } | null
    },
    lockboxCode: string | null,
): TripMessageContext {
    return {
        guestFullName: row.profiles?.full_name ?? null,
        carMake: row.cars?.make ?? 'car',
        pickupLocation: row.pickup_location,
        startTime: row.start_time,
        endTime: row.end_time,
        lockboxCode,
        prepaidFuel: hasPrepaidFuel(row.price_quote as { extras?: { id: string }[] } | null),
    }
}

function fuelLine(prepaidFuel: boolean): string {
    return prepaidFuel
        ? "You prepaid for fuel, so there's no need to refill the tank."
        : 'Please return the vehicle at the same level of fuel you picked it up with.'
}

// ── Pickup ──────────────────────────────────────────────────────────────────

function lockboxPickupBlocks(lockboxCode: string | null): MessageBlock[] {
    if (lockboxCode) {
        return [
            text('Once you arrive, unlock the vehicle by entering the 4 digit code into the lock box mounted on the driver side window.'),
            text(`The code to enter is (${lockboxCode})`),
            text('Please put the lock box somewhere safe for the duration of your trip.'),
        ]
    }
    // Still says where the key is and that a code is coming, so the message
    // stands on its own instead of silently omitting the whole arrival step.
    return [
        text('Once you arrive, the vehicle unlocks from the lock box mounted on the driver side window. We will send you the code before your trip starts.'),
        text('Please put the lock box somewhere safe for the duration of your trip.'),
    ]
}

/**
 * Added 2026-12-03 with the owners' pickup check (inspection.ts): the trip page
 * lists the damage we recorded at handover, and anything missing from it
 * should reach us before the guest drives, not at return. Our wording, not
 * the owners'; waiting on their review with the rest of this change.
 */
function conditionCheckBlock(): MessageBlock {
    return text(`Before you drive, look the car over against the damage listed on your trip page. Spot anything not listed? Text us at ${CONTACT_PHONE} before you drive.`)
}

export function buildPickupMessage(ctx: TripMessageContext): TripMessage {
    const name = guestFirstName(ctx.guestFullName)
    const kind = pickupMessageKind(ctx.pickupLocation)

    if (kind === 'airport') {
        return {
            kind: 'pickup',
            blocks: [
                text(`Greetings${name ? ` ${name}` : ''},`),
                text(`Thank you for booking with us! We appreciate your business and look forward to hosting your upcoming trip. The ${ctx.carMake} will be ready to go for your trip on ${formatBusinessDate(ctx.startTime, DAY_FORMAT)}.`),
                text('Please provide the following information to help us better coordinate pick up/return. Just reply to this email, or text us at ' + CONTACT_PHONE + '.'),
                list([
                    'Flight number and airline you will be traveling with.',
                    'Return flight airline (if different from arrival flight).',
                ]),
                text('Shown below is a brief overview of the pick up process.'),
                text('If you are flying into Terminal 1'),
                list([
                    'From baggage claim, take the escalator down to level T and follow signs to the "Red Parking Ramp".',
                    'You will take a short tram ride and exit at the first stop for the Red Ramp.',
                    'Take the elevator to level 6.',
                    'Details such as the vehicle\'s specific location, how to gain entry, and how to exit the parking ramp will be provided the day of your trip once the vehicle is parked.',
                ], true),
                text('If you are flying into Terminal 2'),
                list([
                    'After collecting your luggage, look for and follow the signs directing you toward "Parking" or "Ground Transport Center".',
                    'Take the elevators or escalators up from the baggage claim area to Level 3.',
                    'Once on Level 3, enter the skyway and follow the signs leading you into the Purple Ramp.',
                    'Use the stairs or elevators inside the parking ramp to get to the level provided by us.',
                ], true),
                text('Details such as the vehicle\'s specific location, how to gain entry, and how to exit the parking ramp will be provided the day of your trip once the vehicle is parked.'),
                conditionCheckBlock(),
                text('Please feel free to reach out if you have any further questions in the meantime!'),
            ],
            signoff: SIGNOFF_JED_AND_NICK,
        }
    }

    if (kind === 'delivery') {
        return {
            kind: 'pickup',
            blocks: [
                text(`Greetings${name ? ` ${name}` : ''}, thank you for booking with us. We look forward to hosting your upcoming trip. The ${ctx.carMake} will be ready to go for your trip.`),
                text(`We will be delivering the ${ctx.carMake} to your provided location as shown below:`),
                list([ctx.pickupLocation ?? '']),
                conditionCheckBlock(),
                text('Please feel free to ask any questions you may have about your booking in the meantime. We will reach out to coordinate drop off the day before your trip!'),
            ],
            signoff: 'Best, Jed and Nick.',
        }
    }

    // Home base, and the hotel and light rail station, which follow it: the car
    // is left on the street with the lock box on it. Away from home base we
    // haven't parked it yet when this goes out, so the exact spot follows on the
    // day, as it does at the airport.
    const where = kind === 'home'
        ? [text('For pick up, the vehicle will be parked on the street near the pick up address.')]
        : [
            text(`For pick up, the vehicle will be parked near ${ctx.pickupLocation}.`),
            text("We will send you the vehicle's exact location the day of your trip once it's parked."),
        ]

    return {
        kind: 'pickup',
        blocks: [
            text(`Thank you for booking with us${name ? ` ${name}` : ''}.`),
            text('We look forward to hosting your upcoming trip!'),
            ...where,
            ...lockboxPickupBlocks(ctx.lockboxCode),
            conditionCheckBlock(),
            text("From here, you can complete the check in process and you're good to go!"),
            text('Feel free to reach out with any further questions.'),
        ],
        signoff: SIGNOFF_NICK_AND_JED,
    }
}

// ── Before booking ───────────────────────────────────────────────────────────

/**
 * The car page's "How pickup works" block: the pickup message's facts in a
 * sentence or two, before anything is booked. It lives here, beside the
 * message it summarises, so the page can't promise something the email doesn't.
 *
 * null for the hotel and light rail: their messages are drafts still waiting
 * on the owners' review, and the page says nothing rather than repeat a draft.
 */
export function pickupPreview(kind: PickupMessageKind): { title: string; body: string } | null {
    switch (kind) {
        case 'home':
            return {
                title: 'Self-serve from our home base',
                body: 'The car is parked on the street near the address we send once you book. You unlock it from the lock box on the driver side window, with a code we send before your trip.',
            }
        case 'airport':
            return {
                title: 'Waiting for you at MSP',
                body: 'We park the car in the airport parking ramp: the Red Ramp if you fly into Terminal 1, the Purple Ramp for Terminal 2. We send its exact spot, how to get in and how to exit the ramp on the day of your trip.',
            }
        case 'delivery':
            return {
                title: 'Brought to your address',
                body: 'We deliver the car to the address you give us and reach out the day before your trip to arrange drop off.',
            }
        default:
            return null
    }
}

// ── Return ──────────────────────────────────────────────────────────────────

export function buildReturnMessage(ctx: TripMessageContext): TripMessage {
    const name = guestFirstName(ctx.guestFullName)
    const kind = pickupMessageKind(ctx.pickupLocation)
    const reportSpot = `Once you've parked, reply to this email or text us at ${CONTACT_PHONE} with where you left the vehicle.`

    if (kind === 'airport') {
        const lockbox = ctx.lockboxCode
            ? `Enter the code (${ctx.lockboxCode}) to unlock, put the keys inside and lock the box and close it.`
            : 'Enter the same code you used at pick up to unlock, put the keys inside and lock the box and close it.'
        return {
            kind: 'return',
            blocks: [
                text(`Greetings${name ? ` ${name}` : ''}, thank you again for renting with us, we strive to provide 5 star experiences for all of our guests and hope your trip with our ${ctx.carMake} has been great.`),
                text('Just a few things to note before drop off.'),
                list([
                    fuelLine(ctx.prepaidFuel),
                    'Please remove any personal belongings or garbage from the vehicle.',
                ]),
                text('Listed below are instructions for airport drop off.'),
                text('If you are flying out of Terminal 1 (Aer Lingus, Air Canada, Air France, Alaska Airlines, American Airlines, Delta Air Lines, Denver Air Connection, Discover Airlines, KLM, Spirit Airlines, United Airlines, and WestJet)'),
                list([
                    'From MN-5, take the exit at Terminal 1, continue onto Glumack.',
                    'As you enter keep in the left lane.',
                    'Follow signs for "Parking".',
                    'Pull a ticket at the entrance of the Red Parking Ramp.',
                    'Drive to Level 6 and park in any available spot.',
                    'If the sign when entering parking indicates level 6 is full, please choose a parking level with open spaces.',
                ]),
                text('If you are flying out of Terminal 2 (Allegiant Air, Condor, Frontier, Icelandair, JetBlue, Southwest Airlines, and Sun Country Airlines)'),
                list([
                    'Follow directions to Terminal 2.',
                    'Stay to the left towards parking (follow signs).',
                    'Take the left two lanes for short term parking.',
                    'Pull a ticket at the entrance by pressing the screen, followed by pressing the green button for ticket.',
                    'Park in the purple ramp on any level (numbers indicate how many open spaces).',
                ]),
                text(`Once you've parked, reply to this email or text us at ${CONTACT_PHONE} with the location of the vehicle, including the name or number of the section and/or parking stall.`),
                text(`Please use the lockbox provided, mount the lock box on the driver side window and roll it up. ${lockbox}`),
                text('Let us know if you have any questions!'),
            ],
            signoff: 'Best, Bluefin Rentals Team.',
        }
    }

    if (kind === 'delivery') {
        // We collect the car where we delivered it, and arrange the handover
        // with the guest then, so this gives no lock box steps of its own.
        return {
            kind: 'return',
            blocks: [
                text(`Hello${name ? ` ${name}` : ''},`),
                text(`We hope you're enjoying your trip with our ${ctx.carMake}. As your trip wraps up on ${formatBusinessDate(ctx.endTime, DAY_FORMAT)} at ${formatBusinessTime(ctx.endTime)}, we will reach out to arrange collecting the ${ctx.carMake} from:`),
                list([ctx.pickupLocation ?? '']),
                text('Just a few things to note before then.'),
                list([
                    fuelLine(ctx.prepaidFuel),
                    'Please remove any personal belongings or garbage from the vehicle.',
                ]),
                text('Thank you again for booking with Bluefin, we hope to see you again!'),
            ],
            signoff: 'Best, Jed and Nick.',
        }
    }

    if (kind === 'home') {
        return {
            kind: 'return',
            blocks: [
                text(`Hello${name ? ` ${name}` : ''},`),
                text(`I hope you enjoyed your trip with our ${ctx.carMake}.`),
                text('For drop off, instructions are provided below:'),
                list([
                    'Please park on either side of the street near the drop off location.',
                    'Please lock the keys in the lock box provided and leave on the driver side window.',
                ]),
                text('Thank you again for booking with Bluefin, we hope to see you again!'),
            ],
            signoff: null,
        }
    }

    // The hotel and the light rail station: the home-base return, at that spot.
    return {
        kind: 'return',
        blocks: [
            text(`Hello${name ? ` ${name}` : ''},`),
            text(`I hope you enjoyed your trip with our ${ctx.carMake}.`),
            text('For drop off, instructions are provided below:'),
            list([
                `Please park near ${ctx.pickupLocation}.`,
                fuelLine(ctx.prepaidFuel),
                'Please remove any personal belongings or garbage from the vehicle.',
                'Please lock the keys in the lock box provided and leave it on the driver side window.',
            ]),
            text(reportSpot),
            text('Thank you again for booking with Bluefin, we hope to see you again!'),
        ],
        signoff: SIGNOFF_NICK_AND_JED,
    }
}

// ── After the trip ──────────────────────────────────────────────────────────

export function buildPostTripMessage(ctx: TripMessageContext): TripMessage {
    const name = guestFirstName(ctx.guestFullName)
    return {
        kind: 'post-trip',
        blocks: [
            text(`Thank you again for booking${name ? `, ${name}` : ''}.`),
            text('We appreciate your business and hope to see you again for your future trips in MSP.'),
            text('5 star reviews are extremely helpful to us as a small business.'),
            text('We would be very grateful if you could take a few moments to leave a review of your trip on your trip page.'),
        ],
        signoff: 'All the best, Nick and Jed with Bluefin Rentals.',
    }
}

export function buildTripMessage(kind: TripMessageKind, ctx: TripMessageContext): TripMessage {
    if (kind === 'return') return buildReturnMessage(ctx)
    if (kind === 'post-trip') return buildPostTripMessage(ctx)
    return buildPickupMessage(ctx)
}

/** The message as plain text, for the email's text/plain alternative. */
export function tripMessageText(message: TripMessage): string {
    const lines = message.blocks.flatMap(block =>
        block.type === 'text'
            ? [block.text]
            : block.items.map((item, i) => `${block.ordered ? `${i + 1}.` : '•'} ${item}`),
    )
    return [...lines, ...(message.signoff ? ['', message.signoff] : [])].join('\n')
}

// ── When they go out ────────────────────────────────────────────────────────

/** How far through a trip the return message goes out. */
export const RETURN_MESSAGE_AT_FRACTION = 0.75

/**
 * How long after a trip ends the thank-you may still go out. It waits for the
 * hourly job to mark the trip completed (up to 48 hours with an extension
 * request open); past this it's skipped, so turning the message on never
 * writes to every guest who ever finished a trip.
 */
export const POST_TRIP_MESSAGE_WINDOW_DAYS = 7

/** When the return message is due. Measured on the trip's current end, so an
 *  extension moves it. */
export function returnMessageDueAt(startTime: string, endTime: string): Date {
    const start = new Date(startTime).getTime()
    const end = new Date(endTime).getTime()
    return new Date(start + RETURN_MESSAGE_AT_FRACTION * (end - start))
}

export type TripMessageBooking = {
    status: string
    start_time: string
    end_time: string
    return_notified_at: string | null
    post_trip_notified_at: string | null
}

// Which message each status can be owed. A Record, so a new status fails the
// type-check until someone decides.
const MESSAGE_FOR_STATUS: Record<BookingStatus, 'return' | 'post-trip' | null> = {
    confirmed: 'return',
    completed: 'post-trip',
    pending: null,
    expired: null,
    failed: null,
    canceled: null,
}

/**
 * The message a booking is owed right now, if any.
 *
 * Return: a confirmed trip past its 3/4 mark and not yet over. A trip whose
 * end has passed gets the thank-you instead; return instructions after the
 * car is back would only confuse.
 * Post-trip: a completed trip that ended within POST_TRIP_MESSAGE_WINDOW_DAYS.
 * A canceled trip gets neither.
 */
export function tripMessageDue(booking: TripMessageBooking, now: Date): 'return' | 'post-trip' | null {
    const owed = MESSAGE_FOR_STATUS[booking.status as BookingStatus] ?? null
    const end = new Date(booking.end_time)

    if (owed === 'return') {
        if (booking.return_notified_at) return null
        if (now >= end) return null
        return now >= returnMessageDueAt(booking.start_time, booking.end_time) ? 'return' : null
    }
    if (owed === 'post-trip') {
        if (booking.post_trip_notified_at) return null
        const windowStart = now.getTime() - POST_TRIP_MESSAGE_WINDOW_DAYS * 24 * 60 * 60 * 1000
        return end.getTime() > windowStart && end <= now ? 'post-trip' : null
    }
    return null
}
