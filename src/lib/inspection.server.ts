// Recording the owners' pickup and return checks (inspection.ts has the rules).
//
// A check is one row per trip and kind in trip_inspections; saving again
// corrects it. What follows a save:
//   - both readings in → bookings.miles_driven, which the reservation page's
//     overage and the "Charge guest" mileage pre-fill already read;
//   - a new version of the signed rental agreement: an amendment with Miles
//     Out, Gas Out and the damage after the pickup check, the close-out with
//     Miles In, Gas In, the time in and the Rental Return block after the
//     return check;
//   - on the return check, if the owner chose: the deposit hold released
//     ("All good") or kept ("Keep the hold"), through the same functions the
//     deposit section's buttons use.
//
// Server-only, and every caller is an admin (inspections.ts#saveTripInspection).

import type { SupabaseClient } from '@supabase/supabase-js'
import {
    inspectionClosedReason,
    inspectionProblem,
    milesDriven,
    type InspectionKind,
} from './inspection.ts'
import { CHARGE_SELECT, toChargeRow } from './charges.ts'
import { agreementCloseout, closeoutText } from './rental-agreement.ts'
import { recordAgreementChange } from './rental-agreement.server'
import { releaseDepositHold, setDepositKeepHolding } from './payments.server'

type AdminClient = SupabaseClient<any, any, any>

export type InspectionRow = {
    id: string
    booking_id: string
    car_id: number
    kind: InspectionKind
    odometer: number
    fuel: string
    damage_notes: string | null
    returned_at: string | null
    recorded_by: string
    recorded_at: string
}

export const INSPECTION_SELECT = 'id, booking_id, car_id, kind, odometer, fuel, damage_notes, returned_at, recorded_by, recorded_at'

export async function loadInspections(
    admin: AdminClient,
    bookingId: string,
): Promise<{ pickup: InspectionRow | null; return: InspectionRow | null }> {
    const { data, error } = await admin.from('trip_inspections').select(INSPECTION_SELECT).eq('booking_id', bookingId)
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as InspectionRow[]
    return { pickup: rows.find(r => r.kind === 'pickup') ?? null, return: rows.find(r => r.kind === 'return') ?? null }
}

/**
 * What the car's earlier trips recorded: its highest odometer reading, and the
 * damage noted at its most recent check, which the next pickup check starts
 * from (damage carries forward until it's repaired and taken off the list).
 */
export async function carHistory(
    admin: AdminClient,
    carId: number,
    exceptBookingId: string,
): Promise<{ lastOdometer: number | null; knownDamage: string | null }> {
    const { data, error } = await admin
        .from('trip_inspections')
        .select('booking_id, odometer, damage_notes, recorded_at')
        .eq('car_id', carId)
        .neq('booking_id', exceptBookingId)
        .order('recorded_at', { ascending: false })
        .limit(50)
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as { odometer: number; damage_notes: string | null }[]
    return {
        lastOdometer: rows.length ? Math.max(...rows.map(r => r.odometer)) : null,
        knownDamage: rows[0]?.damage_notes ?? null,
    }
}

export type DepositDecision = 'release' | 'keep'

export type RecordInspectionInput = {
    bookingId: string
    kind: InspectionKind
    odometer: number
    fuel: string
    damageNotes: string
    returnedAt?: string | null
    /** The owner confirms a reading lower than the car's last one is right. */
    allowLower?: boolean
    /** Return check only: what to do with the deposit hold. */
    deposit?: DepositDecision | null
    adminId: string
}

export type RecordInspectionResult = {
    inspection: InspectionRow
    milesDriven: number | null
    /** What happened to the deposit hold, when the owner chose. */
    deposit: 'released' | 'kept' | 'no-hold' | null
}

export async function recordInspection(
    admin: AdminClient,
    input: RecordInspectionInput,
    now: Date = new Date(),
): Promise<RecordInspectionResult> {
    const { data: booking, error } = await admin
        .from('bookings')
        .select('id, status, car_id, start_time, end_time, deposit_waived_at')
        .eq('id', input.bookingId)
        .maybeSingle()
    if (error) throw new Error(error.message)
    if (!booking) throw new Error('Booking not found')

    const existing = await loadInspections(admin, booking.id)
    const closed = inspectionClosedReason(input.kind, booking, !!existing.pickup, now)
    if (closed) throw new Error(closed)

    const history = await carHistory(admin, booking.car_id, booking.id)
    const damageNotes = input.damageNotes.trim()
    const problem = inspectionProblem(
        { kind: input.kind, odometer: input.odometer, fuel: input.fuel, damageNotes, returnedAt: input.returnedAt ?? null },
        {
            carLastOdometer: history.lastOdometer,
            pickupOdometer: existing.pickup?.odometer ?? null,
            returnOdometer: existing.return?.odometer ?? null,
            allowLower: !!input.allowLower,
        },
    )
    if (problem) throw new Error(problem)

    const values = {
        booking_id: booking.id,
        car_id: booking.car_id,
        kind: input.kind,
        odometer: input.odometer,
        fuel: input.fuel,
        damage_notes: damageNotes || null,
        returned_at: input.kind === 'return' ? new Date(input.returnedAt!).toISOString() : null,
        recorded_by: input.adminId,
        recorded_at: now.toISOString(),
    }
    const inspection = await saveRow(admin, values, existing[input.kind]?.id ?? null)

    // Miles driven, from whichever readings are in now.
    const pickupOdometer = input.kind === 'pickup' ? input.odometer : existing.pickup?.odometer ?? null
    const returnOdometer = input.kind === 'return' ? input.odometer : existing.return?.odometer ?? null
    const driven = milesDriven(pickupOdometer, returnOdometer)
    if (driven != null) {
        const { error: milesError } = await admin.from('bookings').update({ miles_driven: driven }).eq('id', booking.id)
        if (milesError) throw new Error(`The check was saved, but miles driven wasn't: ${milesError.message}`)
    }

    let deposit: RecordInspectionResult['deposit'] = null
    if (input.kind === 'pickup') {
        await recordAgreementChange(admin, booking.id, 'amendment', { createdBy: input.adminId })
    } else {
        // The deposit first, then one close-out that shows how it ended up.
        // A release writes that close-out itself (releaseDepositHold →
        // refreshCloseout, the return row being saved by now), and the refresh
        // here then finds nothing new. Writing one before the deposit too, as
        // until 2026-12-04, gave every return two close-outs a second apart
        // ("held", then "released"). A correction always writes: its readings
        // changed even when the money didn't.
        if (input.deposit) deposit = await decideDeposit(admin, booking.id, input.deposit)
        await refreshCloseout(admin, booking.id, { createdBy: input.adminId, force: !!existing.return })
    }

    return { inspection, milesDriven: driven, deposit }
}

/** Insert, or update the trip's row for this kind (a correction). */
async function saveRow(admin: AdminClient, values: Omit<InspectionRow, 'id'>, existingId: string | null): Promise<InspectionRow> {
    if (!existingId) {
        const { data, error } = await admin.from('trip_inspections').insert(values).select(INSPECTION_SELECT).single()
        if (!error && data) return data as InspectionRow
        // Another owner saved the same check a moment ago: this save corrects it.
        if (error?.code !== '23505') throw new Error(error?.message ?? 'Could not save the check')
    }
    const query = admin.from('trip_inspections').update(values)
    const { data, error } = await (existingId
        ? query.eq('id', existingId)
        : query.eq('booking_id', values.booking_id).eq('kind', values.kind)
    ).select(INSPECTION_SELECT).single()
    if (error || !data) throw new Error(error?.message ?? 'Could not save the check')
    return data as InspectionRow
}

async function decideDeposit(admin: AdminClient, bookingId: string, decision: DepositDecision) {
    const { data, error } = await admin
        .from('booking_charges')
        .select(CHARGE_SELECT)
        .eq('booking_id', bookingId)
        .eq('kind', 'deposit')
        .eq('status', 'authorized')
        .order('created_at', { ascending: false })
        .limit(1)
    if (error) throw new Error(error.message)
    const row = data?.[0]
    if (!row) return 'no-hold' as const
    const charge = toChargeRow(row)
    if (decision === 'release') {
        await releaseDepositHold(admin, charge, { notifyGuest: true })
        return 'released' as const
    }
    // Already kept is fine: the switch is conditional, so the guest is emailed once.
    await setDepositKeepHolding(admin, charge, true)
    return 'kept' as const
}

/**
 * After a charge settles on a returned trip (an owner's charge paid, a deposit
 * kept or released, a refund), a new close-out version with the money as it
 * now stands. Only when the block actually changed, so a release the return
 * check itself made doesn't produce a second identical copy. Never throws.
 */
export async function refreshCloseout(
    admin: AdminClient,
    bookingId: string,
    opts: { createdBy?: string | null; force?: boolean } = {},
): Promise<void> {
    try {
        const { return: returned } = await loadInspections(admin, bookingId)
        if (!returned) return
        const { data: booking } = await admin.from('bookings').select('deposit_waived_at').eq('id', bookingId).maybeSingle()
        const closeout = await closeoutFor(admin, bookingId, !!booking?.deposit_waived_at)
        // Oldest first and the last taken, not newest first with a limit: two
        // versions written in the same instant then still come out in the
        // order they were written. A trip has a handful of close-outs at most.
        const { data: closeouts } = await admin
            .from('rental_agreements')
            .select('fields, created_at')
            .eq('booking_id', bookingId)
            .eq('role', 'renter')
            .eq('kind', 'closeout')
            .order('created_at', { ascending: true })
        const last = closeouts?.at(-1)
        const before = (last?.fields as { text?: Record<string, string> } | undefined)?.text ?? {}
        const after = closeoutText(closeout)
        const keys = new Set([...Object.keys(after), 'Date Paid In Full'])
        if (!opts.force && last && [...keys].every(k => (before[k] ?? '') === (after[k] ?? ''))) return
        await recordAgreementChange(admin, bookingId, 'closeout', { closeout, createdBy: opts.createdBy ?? undefined })
    } catch (err: any) {
        console.error(`[inspection] could not refresh the close-out for ${bookingId}:`, err?.message || err)
    }
}

/** The Rental Return block, from the trip's charges as they stand. */
export async function closeoutFor(admin: AdminClient, bookingId: string, depositWaived: boolean) {
    const { data, error } = await admin.from('booking_charges').select(CHARGE_SELECT).eq('booking_id', bookingId)
    if (error) throw new Error(error.message)
    return agreementCloseout((data ?? []).map(toChargeRow), { depositWaived })
}
