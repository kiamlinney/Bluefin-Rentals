// Pickup & return locations — the single source of truth for where a car can be
// collected and what that costs.
//
// This module is deliberately pure and isomorphic, for exactly the same reason
// src/lib/pricing.ts is: no React, no Supabase, no Node/browser globals. The
// booking widget (src/components/PickupLocationPicker.tsx) and the server
// (createCheckoutSession in src/lib/db.ts) both import resolvePickup, so the fee
// the customer is quoted and the fee Stripe charges are produced by the same
// function and cannot drift apart. If the two ever disagreed, the customer would
// see one number on the car page and a different one on their card statement.
//
// ── Why a structured selection instead of a string ───────────────────────────
// The pickup choice reaches checkout through URL search params, which the
// customer can edit freely. The previous design passed only the human-readable
// address string and derived everything from it; pricing off that string would
// mean `?pickupLocation=Free%20pickup` is a $120 discount. Everything here is
// keyed by an id that the server re-resolves against the tables below, and the
// display string is *derived* from the id rather than trusted as input.

import { taxJurisdictionForPickup, type TaxJurisdictionId } from './tax.ts'

// ── Home base ────────────────────────────────────────────────────────────────

// Where the fleet actually lives, and the origin every delivery distance is
// measured from.
//
// `label` and `fullAddress` are deliberately different strings. Before a booking
// exists the customer sees only the area and ZIP (it's a residence).
// `fullAddress` is what gets written to bookings.pickup_location once money has
// changed hands, which is what the admin screens and the confirmation email read,
// so `label` is display only and safe to reword.
//
// `fromAirport` is the owners' own line from /about ("our home base 10 minutes
// from MSP"). It's what lets a visitor flying in weigh the free home base
// against the paid airport pickup.
//
// The coordinates are the geocoded position of that address. They're hardcoded
// rather than looked up at runtime because the home base does not move, and a
// geocoder outage must not be able to break the radius check.
export const HOME_BASE = {
    label: 'Our home base in Saint Paul, MN 55105',
    area: 'Saint Paul',
    fromAirport: 'About 10 minutes from MSP',
    fullAddress: '2033 Sargent Avenue, Saint Paul, MN 55105',
    lat: 44.9345,
    lng: -93.1720,
} as const

// ── Listed pickup locations ──────────────────────────────────────────────────

export type PickupLocationKind = 'airport' | 'hotel' | 'transit'

export type PickupLocation = {
    /** Stable id. This is what travels through search params and gets re-resolved
     *  server-side, so renaming a location is safe but changing an id is not —
     *  an in-flight checkout would resolve to "unknown location". */
    id: string
    kind: PickupLocationKind
    /** Primary line in the picker. */
    name: string
    /** Secondary line — "Airport", "Hotel", "Train station". */
    subtitle: string
    /** Third line. Omitted for MSP, whose name already says where it is. */
    address?: string
    /** What lands in bookings.pickup_location. See the warning below. */
    bookingLabel: string
    /** Flat fee for meeting the guest here, in dollars. */
    fee: number
    /** The line it gets on the quote and receipt. */
    feeLabel: string
}

// Every listed spot costs the same today. One constant so the docs can tag it;
// a location that ever needs its own price just sets `fee` to something else.
export const LISTED_PICKUP_FEE = 100

// The rows shown under "Pickup locations". Order here is render order.
//
// ⚠️  bookingLabel for `msp` is frozen at exactly 'MSP - Minneapolis, MN'.
// src/routes/admin/reservation.$bookingId.tsx string-compares
// booking.pickup_location against that literal to decide whether a reservation
// renders with the plane icon or the generic car icon. Changing `name` is
// harmless — it's display only — but changing this constant would silently
// downgrade every future airport reservation in the admin view, with no error
// anywhere to point at the cause. If it ever does need to change, that
// comparison has to change with it (and ideally become a lookup against this
// table rather than a literal).
export const PICKUP_LOCATIONS: PickupLocation[] = [
    {
        id: 'msp',
        kind: 'airport',
        name: 'Minneapolis–Saint Paul International Airport',
        subtitle: 'Airport',
        bookingLabel: 'MSP - Minneapolis, MN',
        fee: LISTED_PICKUP_FEE,
        feeLabel: 'Airport pickup',
    },
    {
        id: 'grand-hotel',
        kind: 'hotel',
        name: 'The Grand Hotel Minneapolis',
        subtitle: 'Hotel',
        address: '615 2nd Avenue South, Minneapolis, MN 55402',
        bookingLabel: 'The Grand Hotel Minneapolis, 615 2nd Avenue South, Minneapolis, MN 55402',
        fee: LISTED_PICKUP_FEE,
        feeLabel: 'Hotel pickup',
    },
    {
        id: 'msp-light-rail',
        kind: 'transit',
        // Was the airport's full name, so the picker showed two "…International
        // Airport" rows. Display only; bookingLabel is unchanged.
        name: 'MSP Airport light-rail station',
        subtitle: 'Train station',
        address: 'Fort Snelling Unorganized Territory, MN 55111',
        bookingLabel: 'MSP Light Rail Station, Fort Snelling Unorganized Territory, MN 55111',
        fee: LISTED_PICKUP_FEE,
        feeLabel: 'Train station pickup',
    },
]

export function findPickupLocation(id: string): PickupLocation | undefined {
    return PICKUP_LOCATIONS.find(location => location.id === id)
}

// ── Delivery ─────────────────────────────────────────────────────────────────

// Only the home base is free; listed spots carry their own `fee` above.

// Flat rather than per-mile
export const DELIVERY_FEE = 120
export const DELIVERY_FEE_LABEL = 'Delivery'

// The service-area boundary. Outside this delivery isn't offered at all
export const DELIVERY_RADIUS_MILES = 10

// ── Distance ─────────────────────────────────────────────────────────────────

export type LatLng = { lat: number; lng: number }

const EARTH_RADIUS_MILES = 3958.8

const toRadians = (degrees: number) => (degrees * Math.PI) / 180

// Great-circle distance between two points, in miles.
//
// Straight-line, not driving distance. The 10-mile rule is a service-area
// boundary rather than a drive-time estimate, and straight-line has three
// properties that matter here: it's free, it's deterministic (the same address
// always yields the same answer, so a customer can't get a different verdict on
// a retry), and it needs no second API call on the checkout path. If road
// distance turns out to be materially longer in some direction, the fix is to
// tune DELIVERY_RADIUS_MILES, not to add a routing dependency.
export function haversineMiles(a: LatLng, b: LatLng): number {
    const dLat = toRadians(b.lat - a.lat)
    const dLng = toRadians(b.lng - a.lng)
    const lat1 = toRadians(a.lat)
    const lat2 = toRadians(b.lat)

    const h =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2

    return 2 * EARTH_RADIUS_MILES * Math.asin(Math.sqrt(h))
}

// Distance from the home base, rounded to one decimal — the precision the UI
// shows ("3.2 miles away"). Rounding lives here rather than in the component so
// the number the customer reads and the number the radius check uses are the
// same one; rounding only at display time would let 10.04 miles render as
// "10.0 miles away" next to a rejection message.
export function milesFromHomeBase(point: LatLng): number {
    return Math.round(haversineMiles(HOME_BASE, point) * 10) / 10
}

export function isWithinDeliveryRadius(point: LatLng): boolean {
    return milesFromHomeBase(point) <= DELIVERY_RADIUS_MILES
}

// ── Selection ────────────────────────────────────────────────────────────────

export type PickupSelection =
    | { kind: 'home' }
    | { kind: 'listed'; id: string }
    // Coordinates are optional because "delivery chosen, address not yet
    // verified" is a state the customer genuinely passes through — they're
    // mid-way through typing, or they've edited a confirmed address past
    // recognition. Without a way to represent it, the picker would have to keep
    // reporting the *previous* verified address while the field says something
    // else, and the card above would quote $120 for somewhere the customer has
    // already typed over. Absent coordinates resolve to an error, which blocks
    // Continue until the address is confirmed again.
    //
    // They're display-side only either way: the server geocodes the address text
    // itself and never reads these (see resolvePickupOnServer in src/lib/db.ts).
    //
    // taxArea is the local sales tax area the address is in (tax.ts), found by
    // the server's address search, since the boundaries are server-only. Same
    // rule: display only, the server looks it up again before charging.
    | { kind: 'delivery'; address: string; lat?: number; lng?: number; taxArea?: string }

export const DEFAULT_PICKUP: PickupSelection = { kind: 'home' }

export type ResolvedPickup = {
    /** What the customer sees in the collapsed summary and on the checkout page. */
    label: string
    /** What gets written to bookings.pickup_location. Differs from `label` for the
     *  home base, where the street address is only revealed after booking. */
    bookingLabel: string
    fee: number
    feeLabel: string | null
    /** Non-null when the selection cannot be booked as-is. The car page surfaces
     *  this as its validation message and keeps Continue disabled. */
    error: string | null
    /** Whose local sales tax applies — where the car is picked up (tax.ts). */
    taxJurisdiction: TaxJurisdictionId
}

// Turns a selection into the three things every caller needs: what to show, what
// to store, and what to charge.
//
// It returns an `error` instead of throwing because both callers want to keep
// going when a selection is bad: the widget needs to render the message next to
// a disabled button, and the server wants to log the attempt before rejecting
// it. A thrown error at the widget would take out the whole car page.
//
// Also says whose local sales tax applies, so every quote — widget, checkout,
// server — taxes the pickup the same way.
export function resolvePickup(selection: PickupSelection): ResolvedPickup {
    return { ...resolvePickupParts(selection), taxJurisdiction: taxJurisdictionForPickup(selection) }
}

/**
 * The pickup checkout quotes. Checkout's URL carries a delivery's address text
 * only, so resolved here it has no coordinates and prices as unverified (no
 * fee, the home base's tax). The server's resolution (getDeliveryPickup in
 * db.ts, from the checkout loader) is used instead whenever it succeeded.
 * Tests `error`'s value, not its presence: a good ResolvedPickup has `error: null`.
 */
export function checkoutPickup(
    selection: PickupSelection,
    fromServer: ResolvedPickup | { error: string } | null | undefined,
): ResolvedPickup {
    if (selection.kind === 'delivery' && fromServer && !fromServer.error) return fromServer as ResolvedPickup
    return resolvePickup(selection)
}

function resolvePickupParts(selection: PickupSelection): Omit<ResolvedPickup, 'taxJurisdiction'> {
    if (selection.kind === 'home') {
        return {
            label: HOME_BASE.label,
            bookingLabel: HOME_BASE.fullAddress,
            fee: 0,
            feeLabel: null,
            error: null,
        }
    }

    if (selection.kind === 'listed') {
        const location = findPickupLocation(selection.id)

        // An unknown id means a stale link or a hand-edited URL — a location that
        // was removed from the table above, most likely. Falling back to the home
        // base silently would move someone's airport pickup across town without
        // telling them, so this is an error the customer has to resolve.
        if (!location) {
            return {
                label: '',
                bookingLabel: '',
                fee: 0,
                feeLabel: null,
                error: 'That pickup location is no longer available. Please choose another.',
            }
        }

        return {
            label: location.name,
            bookingLabel: location.bookingLabel,
            fee: location.fee,
            feeLabel: location.feeLabel,
            error: null,
        }
    }

    // Delivery. The address is the customer's own text, so it's the one variant
    // that can be structurally valid and still unbookable.
    //
    // The two failure modes below are deliberately separate messages. "No address
    // yet" and "that address is too far" call for completely different actions,
    // and collapsing them into one string would tell a customer whose address was
    // rejected for distance to go and enter an address they can plainly see they
    // already entered.

    //
    // Both stay on. They were once commented out because the car page showed
    // them while the customer was still typing; the picker now holds its error
    // until its panel is closed. Without them a blank or unverified address
    // priced a delivery fee and enabled Continue, and only the server's re-geocode
    // refused it, after sign-in and ID verification.
    if (!selection.address.trim()) {
        return {
            label: '',
            bookingLabel: '',
            fee: 0,
            feeLabel: null,
            error: 'Please enter a delivery address.',
        }
    }

    // Missing or unusable coordinates mean the address hasn't been confirmed
    // against the geocoder yet — typed but not picked, or picked and then edited
    // beyond recognition. It shows as text in the field but must not price or
    // book until it's been verified.
    if (!Number.isFinite(selection.lat) || !Number.isFinite(selection.lng)) {
        return {
            label: selection.address,
            bookingLabel: '',
            fee: 0,
            feeLabel: null,
            error: `Please pick your address from the suggestions so we can check it's within ${DELIVERY_RADIUS_MILES} miles.`,
        }
    }

    const miles = milesFromHomeBase({ lat: selection.lat!, lng: selection.lng! })

    if (miles > DELIVERY_RADIUS_MILES) {
        return {
            label: selection.address,
            bookingLabel: selection.address,
            // Deliberately no fee on the rejected path. If this returned
            // DELIVERY_FEE the quote would briefly show a $120 line for a trip
            // that can't be booked, which reads as "pay more and we'll do it".
            fee: 0,
            feeLabel: null,
            error: `Delivery is only available within ${DELIVERY_RADIUS_MILES} miles of our home base in ${HOME_BASE.area} — this address is ${miles} miles away.`,
        }
    }

    return {
        label: selection.address,
        bookingLabel: selection.address,
        fee: DELIVERY_FEE,
        feeLabel: DELIVERY_FEE_LABEL,
        error: null,
    }
}