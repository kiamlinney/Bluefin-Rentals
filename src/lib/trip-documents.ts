// Server functions for a trip's insurance and rental agreement
// (trip-requirements.ts has the rules, rental-agreement.ts the contract).
//
// Thin createServerFn wrappers, each authorizing first, like payments.ts. The
// logic they call lives in .server.ts modules, which a browser page must never
// import.

import { createServerFn } from '@tanstack/react-start'
import { assertBookingAccess, getServiceRoleClient, requireAdmin, requireUser } from './access.server'
import {
    INSURANCE_DOCUMENTS_BUCKET,
    INSURANCE_SELECT,
    insuranceDocumentLinks,
    loadRequirementsBooking,
    readinessForMany,
    requirementsFor,
    type InsuranceRow,
} from './trip-requirements.server'
import { currentInsurance, insuranceCovers, requirementsOverdue, type TripReadiness } from './trip-requirements.ts'
import {
    AlreadySignedError,
    buildAgreementPdf,
    createAgreementVersion,
    loadAgreementData,
    loadAgreements,
    recordAgreementChange,
    signaturePngFromDataUrl,
    signedAgreementUrls,
} from './rental-agreement.server'
import { agreementSummary, driverAgreementSummary } from './rental-agreement.ts'
import { acceptedDriverFor } from './driver-invites.server'
import { requestMeta } from './request-meta.server'
import {
    notifyOwnersInsuranceSubmitted,
    sendInsuranceRejectedEmail,
    sendTripReadyEmail,
} from './requirements-email'
import { businessDateKey, formatBusinessDate } from './dates.ts'
import { BUSINESS } from './business.ts'

/** How many files one submission may have (a declarations page, or a card's two sides). */
export const MAX_INSURANCE_FILES = 3
const DOCUMENT_EXTENSIONS = ['jpg', 'pdf'] as const

// ── What the pages see ──────────────────────────────────────────────────────

export type InsuranceView = {
    id: string
    company: string
    /** The last four characters; the whole number is for the owners only. */
    policyLast4: string
    contactName: string | null
    contactPhone: string
    proofKind: 'declarations' | 'card'
    status: InsuranceRow['status']
    rejectionReason: string | null
    policyEndDate: string | null
    submittedAt: string
}

export type AgreementView = {
    id: string
    kind: 'signed' | 'countersigned' | 'amendment' | 'closeout'
    role: 'renter' | 'driver'
    createdAt: string
    signedName: string | null
    url: string | null
}

export type TripRequirementsView = {
    readiness: TripReadiness
    deadline: string
    overdue: boolean
    isRenter: boolean
    insurance: InsuranceView | null
    /** A verified policy of this renter's that covers this trip, offered for reuse. */
    reusable: { id: string; company: string; policyLast4: string; policyEndDate: string } | null
    renterSigned: boolean
    agreements: AgreementView[]
    /** The agreement's main facts, while it's waiting to be signed. */
    summary: { label: string; value: string }[] | null
    /** Owners only. */
    review: {
        policyNumber: string
        documents: { label: string; url: string; isPdf: boolean }[]
        reviewedAt: string | null
    } | null
}

function last4(policy: string): string {
    return policy.replace(/\s+/g, '').slice(-4)
}

function toInsuranceView(row: InsuranceRow): InsuranceView {
    return {
        id: row.id,
        company: row.company,
        policyLast4: last4(row.policy_number),
        contactName: row.contact_name,
        contactPhone: row.contact_phone,
        proofKind: row.proof_kind,
        status: row.status,
        rejectionReason: row.rejection_reason,
        policyEndDate: row.policy_end_date,
        submittedAt: row.created_at,
    }
}

async function reusableInsurance(
    admin: ReturnType<typeof getServiceRoleClient>,
    userId: string,
    tripEnd: string,
): Promise<InsuranceRow | null> {
    // Only the newest submission counts (currentInsurance): an older verified
    // policy the renter has since replaced is never offered again.
    const { data, error } = await admin
        .from('customer_insurance')
        .select(INSURANCE_SELECT)
        .eq('user_id', userId)
        .order('created_at', { ascending: true })
    if (error) throw new Error(error.message)
    const row = currentInsurance((data ?? []) as unknown as InsuranceRow[])
    return row && insuranceCovers(row, businessDateKey(tripEnd)) ? row : null
}

export const getTripRequirements = createServerFn({ method: 'GET' })
    .inputValidator((bookingId: string) => bookingId)
    .handler(async ({ data: bookingId }): Promise<TripRequirementsView> => {
        const { user, isAdmin, supabaseAdmin } = await assertBookingAccess(bookingId)
        const booking = await loadRequirementsBooking(supabaseAdmin, bookingId)
        if (!booking) throw new Error('Booking not found')
        const state = await requirementsFor(supabaseAdmin, booking)

        const agreements = await loadAgreements(supabaseAdmin, bookingId)
        // One contract per trip, and the newest version is the complete one
        // (every signature, every change). Guests see that; the owners see
        // the earlier versions too.
        const visible = isAdmin ? agreements : agreements.slice(-1)
        const urls = await signedAgreementUrls(supabaseAdmin, visible.map(a => a.pdf_path))

        const reusable = state.readiness === 'needs-insurance'
            ? await reusableInsurance(supabaseAdmin, booking.user_id, booking.end_time)
            : null

        let summary: TripRequirementsView['summary'] = null
        if (state.readiness === 'needs-signature') {
            const { data } = await loadAgreementData(supabaseAdmin, bookingId)
            summary = agreementSummary(data)
        }

        return {
            readiness: state.readiness,
            deadline: state.deadline,
            overdue: state.overdue,
            isRenter: user.id === booking.user_id,
            insurance: state.insurance ? toInsuranceView(state.insurance) : null,
            reusable: reusable && reusable.policy_end_date
                ? { id: reusable.id, company: reusable.company, policyLast4: last4(reusable.policy_number), policyEndDate: reusable.policy_end_date }
                : null,
            renterSigned: state.renterSigned,
            agreements: visible.map(a => ({
                id: a.id,
                kind: a.kind,
                role: a.role,
                createdAt: a.created_at,
                signedName: a.signed_name,
                url: urls.get(a.pdf_path) ?? null,
            })),
            summary,
            review: isAdmin && state.insurance
                ? {
                    policyNumber: state.insurance.policy_number,
                    documents: await insuranceDocumentLinks(supabaseAdmin, state.insurance),
                    reviewedAt: state.insurance.reviewed_at,
                }
                : null,
        }
    })

/** Readiness of each trip on the owners' Booked list, with whether it's overdue. */
export const getTripsReadiness = createServerFn({ method: 'POST' })
    .inputValidator((bookingIds: string[]) => bookingIds)
    .handler(async ({ data: bookingIds }): Promise<Record<string, { readiness: TripReadiness; overdue: boolean }>> => {
        await requireAdmin()
        const supabaseAdmin = getServiceRoleClient()
        if (bookingIds.length === 0) return {}
        const { data, error } = await supabaseAdmin
            .from('bookings')
            .select('id, status, insurance_id, created_at, start_time, end_time')
            .in('id', bookingIds.slice(0, 500))
        if (error) throw new Error(error.message)
        const rows = (data ?? []) as { id: string; status: string; insurance_id: string | null; created_at: string; start_time: string; end_time: string }[]
        const map = await readinessForMany(supabaseAdmin, rows)
        const now = new Date()
        return Object.fromEntries(rows.map(b => {
            const readiness = map.get(b.id) ?? 'not-applicable'
            return [b.id, { readiness, overdue: requirementsOverdue(readiness, b, now) }]
        }))
    })

// ── The guest's step ────────────────────────────────────────────────────────

/** Refuses a change to a trip that's over, canceled, or already through review. */
async function editableTrip(bookingId: string, admin: ReturnType<typeof getServiceRoleClient>) {
    const booking = await loadRequirementsBooking(admin, bookingId)
    if (!booking) throw new Error('Booking not found')
    if (booking.status !== 'confirmed') throw new Error('This trip is no longer active.')
    if (new Date(booking.end_time) <= new Date()) throw new Error('This trip has ended.')
    const state = await requirementsFor(admin, booking)
    return { booking, state }
}

/**
 * Step one of an upload: a signed URL per file, so the bytes go straight to
 * storage (the trip-media pattern). Images are re-encoded to JPEG in the
 * browser first, which also strips their location data.
 */
export const createInsuranceUploadUrls = createServerFn({ method: 'POST' })
    .inputValidator((input: { bookingId: string; files: { ext: string }[] }) => input)
    .handler(async ({ data }) => {
        const { supabaseAdmin, bookingUserId } = await assertBookingAccess(data.bookingId)
        const { state } = await editableTrip(data.bookingId, supabaseAdmin)
        if (state.readiness === 'verifying' || state.readiness === 'ready') {
            throw new Error("Your insurance is already in. Text us if it's changed.")
        }
        if (data.files.length === 0 || data.files.length > MAX_INSURANCE_FILES) {
            throw new Error(`Add between 1 and ${MAX_INSURANCE_FILES} files.`)
        }
        const uploadId = crypto.randomUUID()
        const storage = supabaseAdmin.storage.from(INSURANCE_DOCUMENTS_BUCKET)
        return Promise.all(data.files.map(async (file, i) => {
            const ext = (DOCUMENT_EXTENSIONS as readonly string[]).includes(file.ext) ? file.ext : 'jpg'
            const path = `users/${bookingUserId}/${uploadId}/${i + 1}.${ext}`
            const { data: signed, error } = await storage.createSignedUploadUrl(path)
            if (error || !signed) throw new Error(error?.message ?? 'Could not start the upload')
            return { path, token: signed.token }
        }))
    })

export type InsuranceSubmission = {
    bookingId: string
    company: string
    policyNumber: string
    contactName: string | null
    contactPhone: string
    proofKind: 'declarations' | 'card'
    paths: string[]
    authorized: boolean
}

/** Why a submission can't be accepted, or null. Pure, so the form checks the same. */
export function insuranceSubmissionProblem(s: Omit<InsuranceSubmission, 'bookingId' | 'paths'> & { fileCount: number }): string | null {
    if (s.company.trim().length < 2) return 'Enter your insurance company.'
    if (s.company.length > 120) return 'That insurance company name is too long.'
    if (s.policyNumber.trim().length < 3) return 'Enter your policy number.'
    if (s.policyNumber.length > 60) return 'That policy number is too long.'
    if (s.contactPhone.replace(/\D/g, '').length < 10) return "Enter your agent's or insurer's phone number, with area code."
    if (s.contactPhone.length > 40) return 'That phone number is too long.'
    if (s.proofKind === 'card' && !(s.contactName ?? '').trim()) return "Enter your agent's name (or your insurer's, if you don't have an agent), so we can call them."
    if ((s.contactName ?? '').length > 120) return 'That name is too long.'
    if (s.fileCount < 1) return s.proofKind === 'declarations' ? 'Add your declarations page.' : 'Add a photo of your insurance card.'
    if (s.fileCount > MAX_INSURANCE_FILES) return `Add at most ${MAX_INSURANCE_FILES} files.`
    // Pressing submit is the authorization: the sentence beside the button
    // says so (Liam, 2026-12-04, replacing a separate tick).
    if (!s.authorized) return 'We need your permission to contact your insurer.'
    return null
}

export const submitInsurance = createServerFn({ method: 'POST' })
    .inputValidator((input: InsuranceSubmission) => input)
    .handler(async ({ data }) => {
        const { user, supabaseAdmin, bookingUserId } = await assertBookingAccess(data.bookingId)
        const problem = insuranceSubmissionProblem({ ...data, fileCount: data.paths.length })
        if (problem) throw new Error(problem)
        const prefix = `users/${bookingUserId}/`
        for (const path of data.paths) {
            if (!path.startsWith(prefix) || path.includes('..')) throw new Error('Invalid file')
        }

        const { state } = await editableTrip(data.bookingId, supabaseAdmin)
        if (state.readiness === 'verifying' || state.readiness === 'ready') {
            throw new Error("Your insurance is already in. Text us if it's changed.")
        }

        const { data: row, error } = await supabaseAdmin
            .from('customer_insurance')
            .insert({
                user_id: bookingUserId,
                company: data.company.trim(),
                policy_number: data.policyNumber.trim(),
                contact_name: data.contactName?.trim() || null,
                contact_phone: data.contactPhone.trim(),
                proof_kind: data.proofKind,
                document_paths: data.paths,
                status: 'submitted',
                submitted_by: user.id,
            })
            .select('id')
            .single()
        if (error || !row) throw new Error(error?.message ?? 'Could not save your insurance')

        const { data: moved, error: linkError } = await supabaseAdmin
            .from('bookings')
            .update({ insurance_id: row.id })
            .eq('id', data.bookingId)
            .eq('status', 'confirmed')
            .select('id')
            .maybeSingle()
        if (linkError) throw new Error(linkError.message)
        if (!moved) throw new Error('This trip is no longer active.')
        return { insuranceId: row.id as string }
    })

/** "Still insured with …": links the renter's verified policy to this trip. */
export const reuseInsurance = createServerFn({ method: 'POST' })
    .inputValidator((input: { bookingId: string; insuranceId: string }) => input)
    .handler(async ({ data }) => {
        const { supabaseAdmin } = await assertBookingAccess(data.bookingId)
        const { booking, state } = await editableTrip(data.bookingId, supabaseAdmin)
        if (state.readiness !== 'needs-insurance') throw new Error('Your insurance is already in.')
        const reusable = await reusableInsurance(supabaseAdmin, booking.user_id, booking.end_time)
        if (!reusable || reusable.id !== data.insuranceId) {
            throw new Error("That policy doesn't cover this trip's dates. Add your current insurance instead.")
        }
        const { error } = await supabaseAdmin
            .from('bookings')
            .update({ insurance_id: reusable.id })
            .eq('id', data.bookingId)
            .eq('status', 'confirmed')
        if (error) throw new Error(error.message)
        return { insuranceId: reusable.id }
    })

/** The filled-in agreement as it will be signed, marked as a preview. */
export const previewRentalAgreement = createServerFn({ method: 'GET' })
    .inputValidator((bookingId: string) => bookingId)
    .handler(async ({ data: bookingId }) => {
        const { supabaseAdmin } = await assertBookingAccess(bookingId)
        const { data } = await loadAgreementData(supabaseAdmin, bookingId)
        const pdf = await buildAgreementPdf(data, { preview: true })
        return { base64: Buffer.from(pdf).toString('base64') }
    })

export const signRentalAgreement = createServerFn({ method: 'POST' })
    .inputValidator((input: { bookingId: string; name: string; signature: string; consent: boolean }) => input)
    .handler(async ({ data }) => {
        const { user, supabaseAdmin, bookingUserId } = await assertBookingAccess(data.bookingId)
        // A signature is the renter's own: an owner can't sign for them.
        if (user.id !== bookingUserId) throw new Error('Only the renter can sign their rental agreement.')
        if (!data.consent) throw new Error('Tick the box to agree to sign electronically.')
        const name = data.name.trim().replace(/\s+/g, ' ')
        if (name.length < 3 || !name.includes(' ')) throw new Error('Type your full name.')
        if (name.length > 120) throw new Error('That name is too long.')
        const png = signaturePngFromDataUrl(data.signature)

        const { state } = await editableTrip(data.bookingId, supabaseAdmin)
        if (state.readiness === 'needs-insurance') throw new Error('Add your insurance first.')
        if (state.renterSigned) return { readiness: state.readiness }

        const { data: profile } = await supabaseAdmin.from('profiles').select('email').eq('id', user.id).maybeSingle()
        const meta = requestMeta()
        try {
            await createAgreementVersion(supabaseAdmin, {
                bookingId: data.bookingId,
                kind: 'signed',
                role: 'renter',
                signerUserId: user.id,
                signature: {
                    name,
                    email: (profile?.email as string | null) ?? user.email ?? null,
                    signedAt: new Date().toISOString(),
                    ip: meta.ip,
                    userAgent: meta.userAgent,
                    role: 'renter',
                    png,
                },
            })
        } catch (err) {
            // A second tab got there first: that signature stands.
            if (!(err instanceof AlreadySignedError)) throw err
        }

        const booking = await loadRequirementsBooking(supabaseAdmin, data.bookingId)
        if (!booking) throw new Error('Booking not found')
        const after = await requirementsFor(supabaseAdmin, booking)
        if (after.readiness === 'ready') {
            // Insurance the owners verified already (this trip, or an earlier
            // one whose policy period covers it): countersigned on that approval.
            const reviewedAt = after.insurance?.reviewed_at ?? null
            await recordAgreementChange(supabaseAdmin, data.bookingId, 'countersigned', {
                agent: `Insurance verified by ${BUSINESS.legalName}${reviewedAt ? `, ${formatBusinessDate(reviewedAt, { month: 'short', day: 'numeric', year: 'numeric' })}` : ''}`,
            })
            await sendTripReadyEmail(supabaseAdmin, data.bookingId)
            // Verified before this trip was booked: reused, so the owners hear
            // about it once. Verified for this trip already: they know.
            if (reviewedAt && reviewedAt < booking.created_at) {
                await notifyOwnersInsuranceSubmitted(supabaseAdmin, data.bookingId, { reused: true })
            }
        } else {
            await notifyOwnersInsuranceSubmitted(supabaseAdmin, data.bookingId, { reused: false })
        }
        return { readiness: after.readiness }
    })

// ── An additional driver's signature ────────────────────────────────────────
//
// Each driver signs the trip's one agreement from their invite page, once
// their licence is verified (Liam, 2026-12-07: one shared contract, every
// signature on it). It doesn't gate the trip's readiness or the lockbox code:
// those follow the renter, who must be at pickup. A driver sees the current
// version, as the renter does.

export type DriverAgreementView = {
    /** A verified driver on a trip that hasn't started: they can sign. */
    canSign: boolean
    signed: { signedAt: string | null; url: string | null } | null
    summary: { label: string; value: string }[] | null
}

async function driverForAgreement(token: string) {
    const { user } = await requireUser()
    const supabaseAdmin = getServiceRoleClient()
    const driver = await acceptedDriverFor(supabaseAdmin, token, user.id)
    if (!driver) throw new Error('Open this invite signed in to the account that accepted it.')
    return { user, supabaseAdmin, driver }
}

async function driverSignature(supabaseAdmin: ReturnType<typeof getServiceRoleClient>, bookingId: string, driverId: string) {
    const rows = await loadAgreements(supabaseAdmin, bookingId)
    return rows.find(r => r.role === 'driver' && r.kind === 'signed' && r.driver_id === driverId) ?? null
}

export const getDriverAgreement = createServerFn({ method: 'GET' })
    .inputValidator((token: string) => token)
    .handler(async ({ data: token }): Promise<DriverAgreementView> => {
        const { supabaseAdmin, driver } = await driverForAgreement(token)
        const rows = await loadAgreements(supabaseAdmin, driver.bookingId)
        const mine = rows.find(r => r.role === 'driver' && r.kind === 'signed' && r.driver_id === driver.driverId)
        if (mine) {
            const current = rows.at(-1)!
            const urls = await signedAgreementUrls(supabaseAdmin, [current.pdf_path])
            return { canSign: false, signed: { signedAt: mine.signed_at, url: urls.get(current.pdf_path) ?? null }, summary: null }
        }
        if (driver.status !== 'verified' || !driver.open) return { canSign: false, signed: null, summary: null }
        const { data, drivers } = await loadAgreementData(supabaseAdmin, driver.bookingId)
        const you = drivers.find(d => d.id === driver.driverId)?.fullName ?? ''
        return { canSign: true, signed: null, summary: driverAgreementSummary(data, you) }
    })

export const previewDriverAgreement = createServerFn({ method: 'GET' })
    .inputValidator((token: string) => token)
    .handler(async ({ data: token }) => {
        const { supabaseAdmin, driver } = await driverForAgreement(token)
        if (driver.status !== 'verified') throw new Error('Verify your licence first.')
        const { data } = await loadAgreementData(supabaseAdmin, driver.bookingId)
        const pdf = await buildAgreementPdf(data, { preview: true })
        return { base64: Buffer.from(pdf).toString('base64') }
    })

export const signDriverAgreement = createServerFn({ method: 'POST' })
    .inputValidator((input: { token: string; name: string; signature: string; consent: boolean }) => input)
    .handler(async ({ data }) => {
        const { user, supabaseAdmin, driver } = await driverForAgreement(data.token)
        if (driver.status !== 'verified') throw new Error('Verify your licence first.')
        if (!driver.open) throw new Error('This trip has started or is no longer booked.')
        if (!data.consent) throw new Error('Tick the box to agree to sign electronically.')
        const name = data.name.trim().replace(/\s+/g, ' ')
        if (name.length < 3 || !name.includes(' ')) throw new Error('Type your full name.')
        if (name.length > 120) throw new Error('That name is too long.')
        const png = signaturePngFromDataUrl(data.signature)

        if (await driverSignature(supabaseAdmin, driver.bookingId, driver.driverId)) return { signed: true }

        const { data: profile } = await supabaseAdmin.from('profiles').select('email').eq('id', user.id).maybeSingle()
        const meta = requestMeta()
        try {
            await createAgreementVersion(supabaseAdmin, {
                bookingId: driver.bookingId,
                kind: 'signed',
                role: 'driver',
                driverId: driver.driverId,
                signerUserId: user.id,
                signature: {
                    name,
                    email: (profile?.email as string | null) ?? user.email ?? null,
                    signedAt: new Date().toISOString(),
                    ip: meta.ip,
                    userAgent: meta.userAgent,
                    role: 'driver',
                    png,
                },
            })
        } catch (err) {
            if (!(err instanceof AlreadySignedError)) throw err
        }
        return { signed: true }
    })

// ── The owners' review ──────────────────────────────────────────────────────

/** A signed URL for the owners to upload a declarations page the agent emailed them. */
export const createOwnerInsuranceUploadUrl = createServerFn({ method: 'POST' })
    .inputValidator((input: { bookingId: string; ext: string }) => input)
    .handler(async ({ data }) => {
        await requireAdmin()
        const supabaseAdmin = getServiceRoleClient()
        const booking = await loadRequirementsBooking(supabaseAdmin, data.bookingId)
        if (!booking) throw new Error('Booking not found')
        const ext = data.ext === 'pdf' ? 'pdf' : 'jpg'
        const path = `users/${booking.user_id}/owner/${crypto.randomUUID()}.${ext}`
        const { data: signed, error } = await supabaseAdmin.storage.from(INSURANCE_DOCUMENTS_BUCKET).createSignedUploadUrl(path)
        if (error || !signed) throw new Error(error?.message ?? 'Could not start the upload')
        return { path, token: signed.token }
    })

export type InsuranceReview =
    | { bookingId: string; decision: 'verify'; policyEndDate: string; ownerDocumentPath?: string | null; endsBeforeTripConfirmed?: boolean }
    | { bookingId: string; decision: 'reject'; reason: string }

export const reviewInsurance = createServerFn({ method: 'POST' })
    .inputValidator((input: InsuranceReview) => input)
    .handler(async ({ data }) => {
        const { user } = await requireAdmin()
        const supabaseAdmin = getServiceRoleClient()
        const booking = await loadRequirementsBooking(supabaseAdmin, data.bookingId)
        if (!booking) throw new Error('Booking not found')
        if (!booking.insurance_id) throw new Error('This trip has no insurance to review yet.')
        const now = new Date().toISOString()

        if (data.decision === 'verify') {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(data.policyEndDate)) throw new Error('Enter the date the policy period ends, from the declarations page.')
            // The rule is "active through the trip's end". An owner who knows
            // better (a renewal already issued) can still approve: asked first.
            if (data.policyEndDate < businessDateKey(booking.end_time) && !data.endsBeforeTripConfirmed) {
                return { needsConfirmation: 'That policy period ends before the trip does.' as const }
            }
            if (data.ownerDocumentPath && (!data.ownerDocumentPath.startsWith(`users/${booking.user_id}/owner/`) || data.ownerDocumentPath.includes('..'))) {
                throw new Error('Invalid file')
            }
            const { data: row, error } = await supabaseAdmin
                .from('customer_insurance')
                .update({
                    status: 'verified',
                    policy_end_date: data.policyEndDate,
                    reviewed_by: user.id,
                    reviewed_at: now,
                    rejection_reason: null,
                    ...(data.ownerDocumentPath ? { owner_document_path: data.ownerDocumentPath } : {}),
                })
                .eq('id', booking.insurance_id)
                .in('status', ['submitted', 'rejected'])
                .select('id')
                .maybeSingle()
            if (error) throw new Error(error.message)
            if (!row) return { done: 'already' as const }

            const { data: reviewer } = await supabaseAdmin.from('profiles').select('full_name').eq('id', user.id).maybeSingle()
            await recordAgreementChange(supabaseAdmin, data.bookingId, 'countersigned', {
                createdBy: user.id,
                agent: `Approved by ${reviewer?.full_name ?? BUSINESS.legalName} for ${BUSINESS.legalName}, ${formatBusinessDate(now, { month: 'short', day: 'numeric', year: 'numeric' })}`,
            })
            await sendTripReadyEmail(supabaseAdmin, data.bookingId)
            return { done: 'verified' as const }
        }

        const reason = data.reason.trim()
        if (reason.length < 3) throw new Error('Say why, so the guest knows what to fix.')
        if (reason.length > 500) throw new Error('Keep the reason under 500 characters.')
        const { data: row, error } = await supabaseAdmin
            .from('customer_insurance')
            .update({ status: 'rejected', rejection_reason: reason, reviewed_by: user.id, reviewed_at: now })
            .eq('id', booking.insurance_id)
            .in('status', ['submitted', 'verified'])
            .select('id')
            .maybeSingle()
        if (error) throw new Error(error.message)
        if (!row) return { done: 'already' as const }
        // A trip that was ready isn't any more: the code is withheld again, and
        // a later approval sends "you're all set" afresh.
        await supabaseAdmin.from('bookings').update({ ready_notified_at: null }).eq('id', data.bookingId)
        await sendInsuranceRejectedEmail(supabaseAdmin, data.bookingId, reason)
        return { done: 'rejected' as const }
    })
