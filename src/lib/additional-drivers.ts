// Additional drivers on a booking.
//
// Pure and isomorphic like reviews.ts, so the dialog can reject bad input
// before a round trip and the server can reject it again without a second
// implementation of the rules. The server's copy is the one that counts — the
// dialog's is a courtesy.

import { businessDateKey, type Instant } from './dates.ts'
import { dateKeyToLocalDate } from './pricing.ts'

export const MAX_ADDITIONAL_DRIVERS = 3

// The minimum age for everyone who drives: the renter and every additional
// driver (Liam, 2026-10-20). Measured on the day the trip starts, so someone
// who turns 25 before pickup can book. Checked at checkout (renter), when a
// driver is added, and again on the driver's verified licence.
export const MIN_DRIVER_AGE_YEARS = 25

export const DRIVER_NAME_MAX = 80
export const DRIVER_EMAIL_MAX = 254

export type DriverInput = {
    fullName: string
    email: string
    /** 'YYYY-MM-DD', the same shape BirthdayPicker and profiles.date_of_birth use. */
    dateOfBirth: string
}

/**
 * A driver as the pages render one.
 *
 * Deliberately narrower than the table row: `created_by` is a user id that no
 * page displays, and shipping it to the browser would be the same mistake
 * BOOKING_PROFILE_COLUMNS exists to correct. The server functions select
 * exactly these columns.
 */
export type TripDriver = {
    id: string
    booking_id: string
    full_name: string
    email: string
    date_of_birth: string
    created_at: string
    invite_sent_at: string | null
    /** Worked out on the server by driverStatus; never a stored column. */
    status: DriverStatus
}

/** The columns the server functions select for a TripDriver (status is added after). */
export const DRIVER_COLUMNS = 'id, booking_id, full_name, email, date_of_birth, created_at, invite_sent_at'

// ── Verification ─────────────────────────────────────────────────────────────
//
// An additional driver verifies their own licence (Liam, 2026-10-20): the
// invite email links to /drivers/$token, where they sign in or create an
// account, accept, and go through the same Stripe Identity check the renter
// does. Until they are 'verified' they may not drive.

export type DriverStatus =
    /** The invite hasn't been accepted by anyone yet. */
    | 'invited'
    /** Accepted, but that account hasn't verified a licence. */
    | 'needs-licence'
    /** Accepted and verified, but the licence says they're under the minimum age. */
    | 'too-young'
    /** The accepting account is blocked. */
    | 'blocked'
    | 'verified'

export type DriverStatusInput = {
    /** booking_additional_drivers.user_id: who accepted, if anyone. */
    userId: string | null
    /** That account's profiles.identity_verified. */
    identityVerified: boolean
    /** The DOB on their verified licence (customer_identities.dob), when we kept it. */
    verifiedDateOfBirth: string | null
    /** Whether that account has an active block. */
    blocked: boolean
    tripStart: Instant
}

/**
 * Where a driver is in verifying. The one place the order of the checks lives:
 * a block outranks everything, and the age is judged on the licence when we
 * have it (the date the renter typed was checked when the driver was added).
 */
export function driverStatus(input: DriverStatusInput): DriverStatus {
    if (!input.userId) return 'invited'
    if (input.blocked) return 'blocked'
    if (!input.identityVerified) return 'needs-licence'
    const verifiedDob = (input.verifiedDateOfBirth ?? '').trim()
    if (verifiedDob && ageRefusal(verifiedDob, input.tripStart, 'driver')) return 'too-young'
    return 'verified'
}

export const DRIVER_STATUS_LABEL: Record<DriverStatus, string> = {
    invited: 'Invite sent',
    'needs-licence': 'Licence not verified yet',
    'too-young': `Under ${MIN_DRIVER_AGE_YEARS}, can't drive`,
    blocked: 'Not allowed to drive',
    verified: 'Licence verified',
}

export type DriverValidation =
    | { ok: true; value: DriverInput }
    | { ok: false; error: string }

/** Whole years old on `asOf`. Calendar arithmetic, no timezone dependence. */
export function driverAge(dateOfBirth: string, asOf: Date = new Date()): number {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateOfBirth)
    if (!match) return NaN

    const [, y, m, d] = match.map(Number) as [unknown, number, number, number]
    let age = asOf.getFullYear() - y
    // Birthday hasn't come round yet this year.
    if (asOf.getMonth() + 1 < m || (asOf.getMonth() + 1 === m && asOf.getDate() < d)) age -= 1
    return age
}

/**
 * Whole years old on the trip's start date at the lot, not in UTC: an 11pm
 * pickup is already the next day in UTC, which would let someone through a
 * day before their birthday.
 */
export function ageOnTripStart(dateOfBirth: string, tripStart: Instant): number {
    const day = dateKeyToLocalDate(businessDateKey(tripStart))
    return day ? driverAge(dateOfBirth, day) : NaN
}

/**
 * Why someone born on `dateOfBirth` can't drive a trip starting at `tripStart`,
 * or null if they can. An empty or malformed date counts as missing: text
 * columns here default to '' rather than null.
 *
 * `who` only changes the wording: 'you' for the renter, 'driver' for someone
 * they're adding.
 */
export function ageRefusal(
    dateOfBirth: string | null | undefined,
    tripStart: Instant,
    who: 'you' | 'driver' = 'you',
): string | null {
    const age = ageOnTripStart((dateOfBirth ?? '').trim(), tripStart)
    if (!Number.isFinite(age)) {
        return who === 'you' ? 'Add your date of birth to book.' : "Enter the driver's date of birth."
    }
    if (age < MIN_DRIVER_AGE_YEARS) {
        return who === 'you'
            ? `You must be at least ${MIN_DRIVER_AGE_YEARS} years old on the day your trip starts to rent a car.`
            : `Drivers must be at least ${MIN_DRIVER_AGE_YEARS} years old on the day the trip starts.`
    }
    return null
}

// Deliberately loose. An email is verified by mail reaching it, not by a regex,
// and the elaborate ones reject addresses that genuinely work.
function looksLikeEmail(value: string): boolean {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
}

/** `tripStart` is when the age is measured (its date at the lot). */
export function validateDriver(input: DriverInput, tripStart: Instant = new Date()): DriverValidation {
    const fullName = input.fullName.trim()
    const email = input.email.trim().toLowerCase()
    const dateOfBirth = input.dateOfBirth.trim()

    if (fullName.length < 2) return { ok: false, error: "Enter the driver's full name." }
    if (fullName.length > DRIVER_NAME_MAX) {
        return { ok: false, error: `Name must be ${DRIVER_NAME_MAX} characters or fewer.` }
    }

    if (!looksLikeEmail(email)) return { ok: false, error: 'Enter a valid email address.' }
    if (email.length > DRIVER_EMAIL_MAX) {
        return { ok: false, error: 'That email address is too long.' }
    }

    const tooYoung = ageRefusal(dateOfBirth, tripStart, 'driver')
    if (tooYoung) return { ok: false, error: tooYoung }
    // Not a real rule, just a typo guard — a 1902 birth year is a slipped digit.
    if (ageOnTripStart(dateOfBirth, tripStart) > 110) return { ok: false, error: 'Check the date of birth.' }

    // Normalized, so the caller stores the trimmed and lowercased forms the
    // unique index is built on rather than whatever was typed.
    return { ok: true, value: { fullName, email, dateOfBirth } }
}
