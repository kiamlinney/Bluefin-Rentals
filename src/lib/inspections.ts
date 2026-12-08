// Server functions for the pickup and return checks (inspection.server.ts has
// the work, inspection.ts the rules). Each authorizes first. Imported by
// browser pages, so it re-exports nothing from a .server module.

import { createServerFn } from '@tanstack/react-start'
import { assertBookingAccess, getServiceRoleClient, requireAdmin } from './access.server'
import { carHistory, loadInspections, recordInspection, type DepositDecision } from './inspection.server'
import { inspectionClosedReason, type InspectionKind } from './inspection.ts'

export type InspectionView = {
    odometer: number
    fuel: string
    damageNotes: string | null
    returnedAt: string | null
    recordedAt: string
}

export type TripInspectionsView = {
    pickup: InspectionView | null
    return: InspectionView | null
    /** The car's highest reading from earlier trips, to start the pickup form from. */
    carLastOdometer: number | null
    /** Damage noted at the car's most recent check, carried into the pickup form. */
    knownDamage: string | null
    /** Why each check can't be recorded yet, or null. */
    closed: Record<InspectionKind, string | null>
}

const toView = (row: { odometer: number; fuel: string; damage_notes: string | null; returned_at: string | null; recorded_at: string } | null): InspectionView | null =>
    row ? { odometer: row.odometer, fuel: row.fuel, damageNotes: row.damage_notes, returnedAt: row.returned_at, recordedAt: row.recorded_at } : null

export const getTripInspections = createServerFn({ method: 'GET' })
    .inputValidator((bookingId: string) => bookingId)
    .handler(async ({ data: bookingId }): Promise<TripInspectionsView> => {
        await requireAdmin()
        const supabaseAdmin = getServiceRoleClient()
        const { data: booking, error } = await supabaseAdmin
            .from('bookings').select('id, status, car_id, start_time').eq('id', bookingId).maybeSingle()
        if (error) throw new Error(error.message)
        if (!booking) throw new Error('Booking not found')
        const [checks, history] = await Promise.all([
            loadInspections(supabaseAdmin, bookingId),
            carHistory(supabaseAdmin, booking.car_id, bookingId),
        ])
        return {
            pickup: toView(checks.pickup),
            return: toView(checks.return),
            carLastOdometer: history.lastOdometer,
            knownDamage: history.knownDamage,
            closed: {
                pickup: inspectionClosedReason('pickup', booking, !!checks.pickup),
                return: inspectionClosedReason('return', booking, !!checks.pickup),
            },
        }
    })

export const saveTripInspection = createServerFn({ method: 'POST' })
    .inputValidator((input: {
        bookingId: string
        kind: InspectionKind
        odometer: number
        fuel: string
        damageNotes: string
        returnedAt?: string | null
        allowLower?: boolean
        deposit?: DepositDecision | null
    }) => input)
    .handler(async ({ data }) => {
        const { user } = await requireAdmin()
        const result = await recordInspection(getServiceRoleClient(), {
            bookingId: data.bookingId,
            kind: data.kind === 'return' ? 'return' : 'pickup',
            odometer: Number(data.odometer),
            fuel: String(data.fuel),
            damageNotes: String(data.damageNotes ?? ''),
            returnedAt: data.returnedAt ?? null,
            allowLower: !!data.allowLower,
            deposit: data.deposit === 'release' || data.deposit === 'keep' ? data.deposit : null,
            adminId: user.id,
        })
        return { milesDriven: result.milesDriven, deposit: result.deposit }
    })

/** The pickup check, for the guest's trip page: the car's condition as handed over. */
export const getPickupRecord = createServerFn({ method: 'GET' })
    .inputValidator((bookingId: string) => bookingId)
    .handler(async ({ data: bookingId }): Promise<InspectionView | null> => {
        const { supabaseAdmin } = await assertBookingAccess(bookingId)
        const { pickup } = await loadInspections(supabaseAdmin, bookingId)
        return toView(pickup)
    })
