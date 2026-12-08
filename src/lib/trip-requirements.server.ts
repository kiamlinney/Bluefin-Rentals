// Reading a trip's readiness from the database (trip-requirements.ts has the
// rule), and the sweep step that sends its reminders.
//
// Server-only: every caller has already checked who may see the trip.

import type { SupabaseClient } from '@supabase/supabase-js'
import {
    requirementsDeadline,
    requirementsNoticesDue,
    requirementsOverdue,
    tripReadiness,
    type RequirementsNotice,
    type TripReadiness,
} from './trip-requirements.ts'

type AdminClient = SupabaseClient<any, any, any>

export type InsuranceRow = {
    id: string
    user_id: string
    company: string
    policy_number: string
    contact_name: string | null
    contact_phone: string
    proof_kind: 'declarations' | 'card'
    document_paths: string[]
    status: 'submitted' | 'verified' | 'rejected'
    policy_end_date: string | null
    reviewed_by: string | null
    reviewed_at: string | null
    rejection_reason: string | null
    owner_document_path: string | null
    created_at: string
}

export const INSURANCE_SELECT =
    'id, user_id, company, policy_number, contact_name, contact_phone, proof_kind, document_paths, status, ' +
    'policy_end_date, reviewed_by, reviewed_at, rejection_reason, owner_document_path, created_at'

export const INSURANCE_DOCUMENTS_BUCKET = 'insurance-documents'
const DOCUMENT_URL_TTL_SECONDS = 600

export type InsuranceDocumentLink = { label: string; url: string; isPdf: boolean }

/**
 * Short-lived links to a submission's files, the renter's and any we added,
 * for the reservation page's review and the customer's CRM page. Owners only.
 */
export async function insuranceDocumentLinks(admin: AdminClient, row: InsuranceRow): Promise<InsuranceDocumentLink[]> {
    const paths = [...row.document_paths, ...(row.owner_document_path ? [row.owner_document_path] : [])]
    if (paths.length === 0) return []
    const { data, error } = await admin.storage.from(INSURANCE_DOCUMENTS_BUCKET).createSignedUrls(paths, DOCUMENT_URL_TTL_SECONDS)
    if (error) throw new Error(error.message)
    const byPath = new Map<string, string>((data ?? []).filter((e: any) => e.path && e.signedUrl).map((e: any) => [e.path, e.signedUrl]))
    return paths.flatMap((path, i) => {
        const url = byPath.get(path)
        if (!url) return []
        const label = path === row.owner_document_path
            ? 'Declarations page (added by us)'
            : row.proof_kind === 'declarations'
                ? (row.document_paths.length > 1 ? `Declarations page, file ${i + 1}` : 'Declarations page')
                : (i === 0 ? 'Insurance card, front' : 'Insurance card, back')
        return [{ label, url, isPdf: path.endsWith('.pdf') }]
    })
}

export type RequirementsBooking = {
    id: string
    user_id: string
    status: string
    created_at: string
    start_time: string
    end_time: string
    insurance_id: string | null
}

export const REQUIREMENTS_BOOKING_SELECT = 'id, user_id, status, created_at, start_time, end_time, insurance_id'

export type TripRequirementsState = {
    readiness: TripReadiness
    deadline: string
    overdue: boolean
    insurance: InsuranceRow | null
    renterSigned: boolean
}

export async function loadInsurance(admin: AdminClient, insuranceId: string | null): Promise<InsuranceRow | null> {
    if (!insuranceId) return null
    const { data, error } = await admin.from('customer_insurance').select(INSURANCE_SELECT).eq('id', insuranceId).maybeSingle()
    if (error) throw new Error(error.message)
    return (data as unknown as InsuranceRow) ?? null
}

/** Whether the renter has signed the agreement for this submission. */
export async function renterHasSigned(admin: AdminClient, bookingId: string, insuranceId: string | null): Promise<boolean> {
    if (!insuranceId) return false
    const { data, error } = await admin
        .from('rental_agreements')
        .select('id')
        .eq('booking_id', bookingId)
        .eq('role', 'renter')
        .eq('kind', 'signed')
        .eq('insurance_id', insuranceId)
        .limit(1)
    if (error) throw new Error(error.message)
    return (data?.length ?? 0) > 0
}

export async function requirementsFor(
    admin: AdminClient,
    booking: RequirementsBooking,
    now: Date = new Date(),
): Promise<TripRequirementsState> {
    const [insurance, renterSigned] = await Promise.all([
        loadInsurance(admin, booking.insurance_id),
        renterHasSigned(admin, booking.id, booking.insurance_id),
    ])
    const readiness = tripReadiness({ booking, insurance, renterSigned })
    return {
        readiness,
        deadline: requirementsDeadline(new Date(booking.created_at), new Date(booking.start_time)).toISOString(),
        overdue: requirementsOverdue(readiness, booking, now),
        insurance,
        renterSigned,
    }
}

export async function loadRequirementsBooking(admin: AdminClient, bookingId: string): Promise<RequirementsBooking | null> {
    const { data, error } = await admin.from('bookings').select(REQUIREMENTS_BOOKING_SELECT).eq('id', bookingId).maybeSingle()
    if (error) throw new Error(error.message)
    return (data as unknown as RequirementsBooking) ?? null
}

/** The readiness of a trip by id. Reads fail closed: an error means not ready. */
export async function readinessOf(admin: AdminClient, bookingId: string): Promise<TripReadiness> {
    try {
        const booking = await loadRequirementsBooking(admin, bookingId)
        if (!booking) return 'not-applicable'
        return (await requirementsFor(admin, booking)).readiness
    } catch (err: any) {
        console.error(`[requirements] could not read readiness for ${bookingId}:`, err?.message || err)
        return 'needs-insurance'
    }
}

/** Readiness for many trips at once, for the trip lists. */
export async function readinessForMany(
    admin: AdminClient,
    bookings: { id: string; status: string; insurance_id: string | null }[],
): Promise<Map<string, TripReadiness>> {
    const result = new Map<string, TripReadiness>()
    const live = bookings.filter(b => b.status === 'confirmed')
    for (const b of bookings) if (b.status !== 'confirmed') result.set(b.id, 'not-applicable')
    if (live.length === 0) return result

    const insuranceIds = [...new Set(live.map(b => b.insurance_id).filter((id): id is string => !!id))]
    const [{ data: insurance }, { data: signed }] = await Promise.all([
        insuranceIds.length
            ? admin.from('customer_insurance').select('id, status').in('id', insuranceIds)
            : Promise.resolve({ data: [] as { id: string; status: string }[] }),
        admin.from('rental_agreements').select('booking_id, insurance_id')
            .in('booking_id', live.map(b => b.id)).eq('role', 'renter').eq('kind', 'signed'),
    ])
    const byId = new Map((insurance ?? []).map((r: any) => [r.id as string, r as { id: string; status: string }]))
    const signedKeys = new Set((signed ?? []).map((r: any) => `${r.booking_id}:${r.insurance_id}`))
    for (const b of live) {
        result.set(b.id, tripReadiness({
            booking: b,
            insurance: b.insurance_id ? byId.get(b.insurance_id) ?? null : null,
            renterSigned: b.insurance_id ? signedKeys.has(`${b.id}:${b.insurance_id}`) : false,
        }))
    }
    return result
}

// ── The sweep ───────────────────────────────────────────────────────────────

const NOTICE_COLUMN: Record<RequirementsNotice, string> = {
    first: 'requirements_reminded_at',
    final: 'requirements_final_notice_at',
    overdue: 'requirements_overdue_alerted_at',
    pickup: 'requirements_pickup_alerted_at',
}

export type NoticeSender = (admin: AdminClient, bookingId: string, notice: RequirementsNotice, state: TripRequirementsState) => Promise<void>

/**
 * Sends each reminder and owner alert that's due, at most once: the column is
 * claimed before sending (a second sweep, or two racing, find it set), and
 * released if the email fails so the next sweep tries again.
 */
export async function sendRequirementsNotices(
    admin: AdminClient,
    send: NoticeSender,
    now: Date = new Date(),
): Promise<{ sent: number; errors: string[] }> {
    const errors: string[] = []
    let sent = 0
    const { data: trips, error } = await admin
        .from('bookings')
        .select(`${REQUIREMENTS_BOOKING_SELECT}, requirements_reminded_at, requirements_final_notice_at, ` +
            'requirements_overdue_alerted_at, requirements_pickup_alerted_at')
        .eq('status', 'confirmed')
        .gt('start_time', now.toISOString())
        .is('requirements_pickup_alerted_at', null)
    if (error) return { sent, errors: [`requirements: ${error.message}`] }

    for (const trip of (trips ?? []) as any[]) {
        try {
            const state = await requirementsFor(admin, trip, now)
            for (const notice of requirementsNoticesDue(trip, state.readiness, now)) {
                const column = NOTICE_COLUMN[notice]
                const { data: claimed } = await admin
                    .from('bookings')
                    .update({
                        [column]: now.toISOString(),
                        // The last reminder stands in for the first if both are due.
                        ...(notice === 'final' ? { requirements_reminded_at: trip.requirements_reminded_at ?? now.toISOString() } : {}),
                    })
                    .eq('id', trip.id)
                    .is(column, null)
                    .select('id')
                    .maybeSingle()
                if (!claimed) continue
                try {
                    await send(admin, trip.id, notice, state)
                    sent++
                } catch (err: any) {
                    await admin.from('bookings').update({ [column]: null }).eq('id', trip.id)
                    errors.push(`requirements ${notice} ${trip.id}: ${err?.message ?? err}`)
                }
            }
        } catch (err: any) {
            errors.push(`requirements ${trip.id}: ${err?.message ?? err}`)
        }
    }
    return { sent, errors }
}
