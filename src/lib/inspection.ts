// The owners' pickup and return checks: odometer, fuel and damage at hand-off
// and return (decided 2026-12-03). They fill the rental agreement's Miles
// Out/In, Gas Out/In and damage lines, give bookings.miles_driven its value,
// and the return check is where the deposit hold is released or kept.
//
// Pure and isomorphic: the reservation page checks the form with the same
// rules the server enforces (inspection.server.ts).

import { calculateOverage } from './distance.ts'

/** The fuel boxes the rental agreement prints, emptiest first. */
export const FUEL_LEVELS = ['E', '1/8', '1/4', '3/8', '1/2', '5/8', '3/4', '7/8', 'F'] as const
export type FuelLevel = (typeof FUEL_LEVELS)[number]

export function isFuelLevel(value: unknown): value is FuelLevel {
    return typeof value === 'string' && (FUEL_LEVELS as readonly string[]).includes(value)
}

export type InspectionKind = 'pickup' | 'return'

/** Longest damage list an owner can type, in characters. */
export const MAX_DAMAGE_NOTES = 2000

/** An odometer no car reaches, to catch a typo with an extra digit. */
export const MAX_ODOMETER = 2_000_000

export type InspectionInput = {
    kind: InspectionKind
    odometer: number
    fuel: string
    damageNotes: string
    /** Return check only. */
    returnedAt?: string | null
}

/**
 * Why a check can't be saved, or null.
 *
 * `carLastOdometer` is the car's highest reading on record before this trip;
 * `pickupOdometer` is this trip's pickup reading (for a return check). Going
 * backwards is refused unless the owner says it's a correction, because a
 * mistyped reading would otherwise bill the guest for thousands of miles, or
 * none.
 */
export function inspectionProblem(
    input: InspectionInput,
    context: {
        carLastOdometer: number | null
        pickupOdometer: number | null
        /** This trip's return reading, when correcting the pickup check after it. */
        returnOdometer?: number | null
        allowLower: boolean
    },
): string | null {
    if (!Number.isInteger(input.odometer) || input.odometer < 0) return 'Enter the odometer as a whole number of miles.'
    // No rental car reads 0: it's an empty box (Number('') is 0), and saving
    // it would bill the whole odometer as miles driven on the return.
    if (input.odometer === 0) return 'Enter the odometer reading.'
    if (input.odometer > MAX_ODOMETER) return 'That odometer reading looks too high. Check the number of digits.'
    if (!isFuelLevel(input.fuel)) return 'Choose the fuel level.'
    if (input.damageNotes.length > MAX_DAMAGE_NOTES) return `Keep the damage notes under ${MAX_DAMAGE_NOTES} characters.`
    if (input.kind === 'pickup' && context.returnOdometer != null && input.odometer > context.returnOdometer) {
        return `That's higher than this trip's return reading (${context.returnOdometer.toLocaleString('en-US')}).`
    }
    if (input.kind === 'return') {
        if (context.pickupOdometer == null) return 'Record the pickup check first.'
        if (input.odometer < context.pickupOdometer) {
            return `The return reading is lower than the pickup reading (${context.pickupOdometer.toLocaleString('en-US')}).`
        }
        if (!input.returnedAt || Number.isNaN(new Date(input.returnedAt).getTime())) return 'Enter when the car came back.'
    } else if (!context.allowLower && context.carLastOdometer != null && input.odometer < context.carLastOdometer) {
        return `That's lower than this car's last reading (${context.carLastOdometer.toLocaleString('en-US')}). Tick "correcting an earlier reading" if it's right.`
    }
    return null
}

/** The pickup check opens this long before the trip starts (cars are often prepared the day before). */
export const PICKUP_CHECK_OPENS_HOURS = 48

/**
 * Why a check can't be recorded on this trip yet, or null. A correction (the
 * row already exists) follows the same rule, so a finished trip's checks can
 * still be fixed.
 */
export function inspectionClosedReason(
    kind: InspectionKind,
    booking: { status: string; start_time: string },
    hasPickupCheck: boolean,
    now: Date = new Date(),
): string | null {
    if (booking.status !== 'confirmed' && booking.status !== 'completed') return 'Only a booked trip has pickup and return checks.'
    const start = new Date(booking.start_time).getTime()
    if (kind === 'pickup') {
        if (now.getTime() < start - PICKUP_CHECK_OPENS_HOURS * 3_600_000) {
            return `The pickup check opens ${PICKUP_CHECK_OPENS_HOURS} hours before the trip starts.`
        }
        return null
    }
    if (!hasPickupCheck) return 'Record the pickup check first.'
    if (now.getTime() < start) return 'The return check opens once the trip has started.'
    return null
}

/**
 * Whether a check is waiting on the owners, for the dot on the reservation
 * page's Checks tab. The pickup check is due from the moment it opens (48
 * hours before the start) until it's saved. The return check opens at the
 * start, but it's only due once the trip has ended: before then the car is
 * still out, and a dot for the whole trip would mean nothing.
 */
export function inspectionDue(
    view: { pickup: unknown; return: unknown; closed: Record<InspectionKind, string | null> },
    tripEnd: string,
    now: Date = new Date(),
): boolean {
    if (!view.pickup && view.closed.pickup === null) return true
    return !view.return && view.closed.return === null && now.getTime() >= new Date(tripEnd).getTime()
}

/** Miles driven on a trip, once both readings are in. */
export function milesDriven(pickupOdometer: number | null, returnOdometer: number | null): number | null {
    if (pickupOdometer == null || returnOdometer == null) return null
    return Math.max(0, returnOdometer - pickupOdometer)
}

/** Whether the car came back with less fuel than it left with. */
export function fuelShort(out: string | null, back: string | null): boolean {
    if (!isFuelLevel(out) || !isFuelLevel(back)) return false
    return FUEL_LEVELS.indexOf(back) < FUEL_LEVELS.indexOf(out)
}

/**
 * What the return check found, for the reservation page and the close-out
 * agreement: miles, the overage at the trip's frozen rate, whether a refuel is
 * owed, whether it was late. Nothing here is charged automatically: the owners
 * charge through "Charge guest", which the overage pre-fills.
 */
export function returnFindings(input: {
    pickupOdometer: number
    returnOdometer: number
    fuelOut: string
    fuelIn: string
    milesIncluded: number
    perMileFee: number
    unlimitedMileage: boolean
    prepaidRefuel: boolean
    returnedAt: string
    tripEnd: string
}) {
    const driven = milesDriven(input.pickupOdometer, input.returnOdometer) ?? 0
    const overage = input.unlimitedMileage
        ? { milesOver: 0, amount: 0 }
        : calculateOverage(driven, input.milesIncluded, input.perMileFee)
    return {
        milesDriven: driven,
        excessMiles: overage.milesOver,
        overageFee: overage.amount,
        refuelOwed: !input.prepaidRefuel && fuelShort(input.fuelOut, input.fuelIn),
        late: new Date(input.returnedAt) > new Date(input.tripEnd),
    }
}
