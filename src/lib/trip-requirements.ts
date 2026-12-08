// What a booked trip still needs before the car can be handed over: proof of
// the renter's auto insurance, checked by the owners, and the signed rental
// agreement.
//
// Decided 2026-12-03 (ImportantFiles/decisions-log.md). Checkout doesn't ask
// for insurance, because checking it takes a person during business hours.
// After booking, the trip page asks the renter for their declarations page (or
// a card photo and their agent's number), and the filled-in agreement to sign.
// The owners verify the insurance by hand. Until they have, and the agreement is
// signed, the lockbox code is withheld (lockbox.server.ts#guestLockboxCode).
// A trip whose renter never does it is canceled by the owners under the
// guest's own cancellation terms (booking-status.ts#refundsAsBusiness).
//
// This is a readiness, worked out on each load, not a booking status. The trip
// stays `confirmed`: it is paid and its dates are held, and the calendar,
// availability, cancellation, the deposit and the status trigger all go by
// that. Same pattern as tripPhase and driverStatus.
//
// Pure and isomorphic: the trip page, the reservation page, the trip lists,
// the reminder sweep and the lockbox gate all read it.

export const MS_PER_HOUR = 60 * 60 * 1000

// ═══════════════════════════════════════════════════════════════════════════
// The deadline and reminders. Liam chose the deadline on 2026-12-03; the
// reminder times and the minimum were filled in around it (decisions log,
// Proposed).
// ═══════════════════════════════════════════════════════════════════════════

/** Due this long after booking… */
export const REQUIREMENTS_DUE_AFTER_BOOKING_HOURS = 24
/**
 * …or this long, when pickup is at least FAR_PICKUP_DAYS after booking (Liam,
 * 2026-12-04): a trip weeks away has time to be canceled and re-listed, so the
 * renter gets longer to find their declarations page.
 */
export const REQUIREMENTS_DUE_AFTER_BOOKING_FAR_HOURS = 48
export const FAR_PICKUP_DAYS = 7
/** …or this long before pickup, if that's sooner. */
export const REQUIREMENTS_DUE_BEFORE_PICKUP_HOURS = 12
/**
 * Never less than this after booking, so a trip booked 13 hours ahead isn't due
 * an hour later. A trip booked less than REQUIREMENTS_DUE_BEFORE_PICKUP_HOURS
 * ahead is due by pickup instead.
 */
export const REQUIREMENTS_MIN_HOURS_AFTER_BOOKING = 6
/** The first reminder, if nothing has been done by then. */
export const FIRST_REMINDER_AFTER_HOURS = 2
/** The last reminder, this long before the deadline. */
export const FINAL_NOTICE_BEFORE_DEADLINE_HOURS = 6
/** The owners are told a trip isn't ready this long before pickup. */
export const PICKUP_ALERT_BEFORE_HOURS = 2

/**
 * When the renter must have added their insurance and signed by.
 *
 * 24 hours after booking (48 when pickup is 7 or more days away), or 12 hours
 * before pickup if that's sooner, but never less than 6 hours after booking. A
 * trip booked less than 12 hours before pickup is due by pickup.
 */
export function requirementsDeadline(bookedAt: Date, tripStart: Date): Date {
    const beforePickup = tripStart.getTime() - REQUIREMENTS_DUE_BEFORE_PICKUP_HOURS * MS_PER_HOUR
    if (beforePickup <= bookedAt.getTime()) return tripStart
    const far = tripStart.getTime() - bookedAt.getTime() >= FAR_PICKUP_DAYS * 24 * MS_PER_HOUR
    const dueAfter = far ? REQUIREMENTS_DUE_AFTER_BOOKING_FAR_HOURS : REQUIREMENTS_DUE_AFTER_BOOKING_HOURS
    const afterBooking = bookedAt.getTime() + dueAfter * MS_PER_HOUR
    const floor = bookedAt.getTime() + REQUIREMENTS_MIN_HOURS_AFTER_BOOKING * MS_PER_HOUR
    return new Date(Math.min(tripStart.getTime(), Math.min(afterBooking, Math.max(beforePickup, floor))))
}

// ═══════════════════════════════════════════════════════════════════════════
// Readiness
// ═══════════════════════════════════════════════════════════════════════════

export type InsuranceStatus = 'submitted' | 'verified' | 'rejected'
export const INSURANCE_STATUSES: readonly InsuranceStatus[] = ['submitted', 'verified', 'rejected']

export type TripReadiness =
    /** Not a booked trip (pending, canceled, completed…): nothing to do. */
    | 'not-applicable'
    /** No insurance yet, or the owners rejected what was sent. */
    | 'needs-insurance'
    /** Insurance sent, agreement not signed. */
    | 'needs-signature'
    /** Sent and signed; the owners haven't verified the insurance yet. */
    | 'verifying'
    /** Verified and signed. The lockbox code can be released. */
    | 'ready'

export type ReadinessInput = {
    booking: { status: string; insurance_id: string | null }
    /** The submission booking.insurance_id points at, if any. */
    insurance: { id: string; status: string } | null
    /** Whether the renter has signed the agreement for that submission. */
    renterSigned: boolean
}

export function tripReadiness({ booking, insurance, renterSigned }: ReadinessInput): TripReadiness {
    // Only a booked trip is waiting on anything. A completed trip is finished
    // whether or not it was ever made ready (trips booked before this existed),
    // and a canceled one is gone.
    if (booking.status !== 'confirmed') return 'not-applicable'
    if (!booking.insurance_id || !insurance || insurance.id !== booking.insurance_id) return 'needs-insurance'
    if (insurance.status === 'rejected') return 'needs-insurance'
    if (!renterSigned) return 'needs-signature'
    return insurance.status === 'verified' ? 'ready' : 'verifying'
}

/** Whether the renter still has something to do. */
export function renterMustAct(readiness: TripReadiness): boolean {
    return readiness === 'needs-insurance' || readiness === 'needs-signature'
}

/** Past the deadline with the renter's part still undone. */
export function requirementsOverdue(
    readiness: TripReadiness,
    booking: { created_at: string; start_time: string },
    now: Date = new Date(),
): boolean {
    if (!renterMustAct(readiness)) return false
    return now >= requirementsDeadline(new Date(booking.created_at), new Date(booking.start_time))
}

/** What the guest sees beside "Upcoming". */
export const GUEST_READINESS_LABEL: Record<TripReadiness, string> = {
    'not-applicable': '',
    'needs-insurance': 'Action needed',
    'needs-signature': 'Action needed',
    verifying: 'Verifying insurance',
    ready: 'Ready for pickup',
}

/** What the owners see. "Verify insurance" is their to-do. */
export const OWNER_READINESS_LABEL: Record<TripReadiness, string> = {
    'not-applicable': '',
    'needs-insurance': 'Awaiting insurance',
    'needs-signature': 'Awaiting signature',
    verifying: 'Verify insurance',
    ready: 'Ready',
}

// ═══════════════════════════════════════════════════════════════════════════
// Reuse
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Whether a verified submission covers a trip ending on `tripEndDateKey`
 * (YYYY-MM-DD, the lot's date), so a returning renter needn't send it again.
 * policy_end_date is the last day of the policy period on the declarations
 * page; the trip must end on or before it.
 */
export function insuranceCovers(
    insurance: { status: string; policy_end_date: string | null },
    tripEndDateKey: string,
): boolean {
    return insurance.status === 'verified'
        && insurance.policy_end_date != null
        && insurance.policy_end_date >= tripEndDateKey
}

/**
 * A renter's current insurance: their newest submission, whatever its state
 * (Liam, 2026-12-08). Sending a new policy ("No, it's changed") replaces every
 * earlier one, verified or not. Only the current one may be reused, and only
 * once verified: until then, or if it was rejected, nothing is offered and the
 * renter sends proof again. Trips already approved on an older policy keep it.
 *
 * Before this, reuse took the verified policy ending last, so a guest could be
 * offered the policy they had just said changed, or an old one after we
 * rejected their new proof.
 *
 * `rows` in any order; ties on created_at (only under a frozen test clock)
 * go to the later row.
 */
export function currentInsurance<T extends { created_at: string }>(rows: readonly T[]): T | null {
    let current: T | null = null
    for (const row of rows) if (!current || row.created_at >= current.created_at) current = row
    return current
}

// ═══════════════════════════════════════════════════════════════════════════
// Reminders (the payments sweep)
// ═══════════════════════════════════════════════════════════════════════════

export type RequirementsNotice =
    /** To the renter: a reminder. */
    | 'first'
    /** To the renter: the last reminder before the deadline. */
    | 'final'
    /** To the owners: the deadline passed with nothing done. */
    | 'overdue'
    /** To the owners: pickup is close and the trip isn't ready. */
    | 'pickup'

export type NoticeBooking = {
    status: string
    created_at: string
    start_time: string
    requirements_reminded_at: string | null
    requirements_final_notice_at: string | null
    requirements_overdue_alerted_at: string | null
    requirements_pickup_alerted_at: string | null
}

/**
 * Which notices are due for a trip now, each sent at most once (the sweep
 * claims its column first). The last reminder replaces the first if both fall
 * due together, so a renter never gets two in one sweep.
 */
export function requirementsNoticesDue(
    booking: NoticeBooking,
    readiness: TripReadiness,
    now: Date = new Date(),
): RequirementsNotice[] {
    if (booking.status !== 'confirmed' || readiness === 'not-applicable' || readiness === 'ready') return []
    const start = new Date(booking.start_time)
    if (now >= start) return []

    const notices: RequirementsNotice[] = []
    const bookedAt = new Date(booking.created_at)
    const deadline = requirementsDeadline(bookedAt, start)

    if (renterMustAct(readiness)) {
        if (now >= deadline) {
            if (!booking.requirements_overdue_alerted_at) notices.push('overdue')
        } else if (now.getTime() >= deadline.getTime() - FINAL_NOTICE_BEFORE_DEADLINE_HOURS * MS_PER_HOUR) {
            // Not straight after booking: the booking email already says it.
            const sinceBooking = now.getTime() - bookedAt.getTime()
            if (!booking.requirements_final_notice_at && sinceBooking >= FIRST_REMINDER_AFTER_HOURS * MS_PER_HOUR) {
                notices.push('final')
            }
        } else if (
            !booking.requirements_reminded_at
            && now.getTime() >= bookedAt.getTime() + FIRST_REMINDER_AFTER_HOURS * MS_PER_HOUR
        ) {
            notices.push('first')
        }
    }

    if (
        !booking.requirements_pickup_alerted_at
        && now.getTime() >= start.getTime() - PICKUP_ALERT_BEFORE_HOURS * MS_PER_HOUR
    ) {
        notices.push('pickup')
    }
    return notices
}
