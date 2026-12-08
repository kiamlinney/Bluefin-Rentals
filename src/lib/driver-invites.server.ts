// Additional drivers verifying their own licence: the server half.
//
// Adding a driver mints a secret, stores only its sha256 and emails the
// driver a link carrying the secret (/drivers/$token). The driver signs in or
// creates an account and accepts, which records their user id on the row.
// From there they go through the ordinary Stripe Identity flow on their own
// account (createIdentitySession / finalizeIdentitySession / the webhook), so
// licence-match blocking and the CRM record work for them unchanged.
//
// Where a driver stands is never stored: driverStatus works it out from the
// accepting account each time a page loads, so a licence verified, a block
// lifted or a block added shows up straight away.
//
// Server-only (.server.ts), for the same bundling reason as access.server.ts.

import { createHash, randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
    ageRefusal,
    driverStatus,
    type DriverStatus,
    type TripDriver,
} from './additional-drivers.ts'
import { assertNotBlocked, loadActiveBlocks } from './blocks.server'
import { dateOfBirthFor } from './eligibility.server'
import { DRIVER_EMAIL_SELECT } from './additional-driver-email'
import { sendDriverInvite } from './driver-invite-email'
import { firstName } from './email-template'

type AdminClient = SupabaseClient<any, any, any>

/** A resend inside this window is refused, so a double click doesn't kill the first link. */
export const INVITE_RESEND_COOLDOWN_MS = 60_000

export const INVITE_NOT_FOUND_MESSAGE = 'This invite link is no longer valid. Ask the renter to send you a new one.'

export function hashInviteToken(token: string): string {
    return createHash('sha256').update(token).digest('hex')
}

export function mintInviteToken(): { token: string; hash: string } {
    const token = randomBytes(32).toString('base64url')
    return { token, hash: hashInviteToken(token) }
}

type DriverEmailBooking = {
    id: string
    start_time: string
    end_time: string
    cars: { year: number; make: string; model: string; trim: string | null } | null
    profiles: { full_name: string | null } | null
}

/**
 * Puts a fresh token on the driver's row and emails them the link. Returns
 * whether the email went. Never throws: the driver is on the trip whether or
 * not the invite lands, and "Resend invite" is there for the times it didn't.
 *
 * The rotation is conditional on the hash it read, so two sends racing (two
 * tabs) can't both email a link: the loser's token was never stored, and it
 * sends nothing.
 */
export async function issueDriverInvite(admin: AdminClient, driverId: string): Promise<boolean> {
    try {
        const { data: driver, error: readErr } = await admin
            .from('booking_additional_drivers')
            .select('id, booking_id, full_name, email, invite_token_hash')
            .eq('id', driverId)
            .single()
        if (readErr || !driver) throw readErr ?? new Error('Driver not found')

        const { data: bookingData, error: bookingErr } = await admin
            .from('bookings').select(DRIVER_EMAIL_SELECT).eq('id', driver.booking_id).single()
        if (bookingErr || !bookingData) throw bookingErr ?? new Error('Booking not found')
        const booking = bookingData as unknown as DriverEmailBooking

        const { token, hash } = mintInviteToken()
        let claim = admin.from('booking_additional_drivers').update({ invite_token_hash: hash }).eq('id', driverId)
        claim = driver.invite_token_hash == null ? claim.is('invite_token_hash', null) : claim.eq('invite_token_hash', driver.invite_token_hash)
        const { data: claimed, error: claimErr } = await claim.select('id')
        if (claimErr) throw claimErr
        if (!claimed?.length) return false // another send rotated it first

        const sent = await sendDriverInvite({
            to: driver.email,
            driverName: driver.full_name,
            renterName: booking.profiles?.full_name ?? null,
            car: booking.cars,
            start: booking.start_time,
            end: booking.end_time,
            token,
        })
        if (sent) {
            await admin.from('booking_additional_drivers')
                .update({ invite_sent_at: new Date().toISOString() })
                .eq('id', driverId)
        }
        return sent
    } catch (err: any) {
        console.error(`[drivers] invite for ${driverId} failed:`, err?.message || err)
        return false
    }
}

type DriverRow = Omit<TripDriver, 'status'> & { user_id: string | null }

/**
 * Each driver as the trip pages show them, with their status worked out from
 * the account that accepted. Fails closed on the block check like everything
 * else that reads the blocklist.
 */
export async function withDriverStatuses(
    admin: AdminClient,
    rows: DriverRow[],
    tripStart: string,
): Promise<TripDriver[]> {
    const userIds = [...new Set(rows.map(r => r.user_id).filter((id): id is string => Boolean(id)))]

    const verified = new Map<string, boolean>()
    const dobs = new Map<string, string | null>()
    const blocked = new Map<string, boolean>()
    if (userIds.length > 0) {
        const [profiles, identities] = await Promise.all([
            admin.from('profiles').select('id, identity_verified').in('id', userIds),
            admin.from('customer_identities').select('user_id, dob').in('user_id', userIds),
        ])
        if (profiles.error) throw new Error(profiles.error.message)
        if (identities.error) throw new Error(identities.error.message)
        for (const p of profiles.data ?? []) verified.set(p.id, Boolean(p.identity_verified))
        for (const i of identities.data ?? []) dobs.set(i.user_id, i.dob ?? null)
        // At most MAX_ADDITIONAL_DRIVERS of these, and loadActiveBlocks is what
        // matches a block by licence as well as by account.
        await Promise.all(userIds.map(async id => {
            blocked.set(id, (await loadActiveBlocks(admin, id)).length > 0)
        }))
    }

    return rows.map(({ user_id, ...driver }) => ({
        ...driver,
        status: driverStatus({
            userId: user_id,
            identityVerified: user_id ? verified.get(user_id) ?? false : false,
            verifiedDateOfBirth: user_id ? dobs.get(user_id) ?? null : null,
            blocked: user_id ? blocked.get(user_id) ?? false : false,
            tripStart,
        }),
    }))
}

// ── The invite page ──────────────────────────────────────────────────────────

/** What /drivers/$token shows. Deliberately thin: no lockbox, no address, no money. */
export type DriverInviteView =
    | { found: false }
    | {
        found: true
        driverName: string
        renterFirstName: string
        car: DriverEmailBooking['cars']
        start: string
        end: string
        /** False once the trip is canceled, completed, or has started. */
        open: boolean
        viewerIsRenter: boolean
        acceptedByViewer: boolean
        acceptedBySomeoneElse: boolean
        /** The viewer's own status on this trip, once they've accepted. */
        status: DriverStatus | null
    }

async function findInvite(admin: AdminClient, token: string) {
    if (!token) return null
    const { data, error } = await admin
        .from('booking_additional_drivers')
        .select('id, booking_id, full_name, email, date_of_birth, created_at, invite_sent_at, user_id')
        .eq('invite_token_hash', hashInviteToken(token))
        .maybeSingle()
    if (error) throw new Error(error.message)
    return data as DriverRow | null
}

async function inviteBooking(admin: AdminClient, bookingId: string) {
    const { data, error } = await admin
        .from('bookings')
        .select('id, user_id, status, start_time, end_time, cars(year, make, model, trim), profiles(full_name)')
        .eq('id', bookingId)
        .single()
    if (error || !data) throw new Error('Booking not found')
    return data as unknown as DriverEmailBooking & { user_id: string; status: string }
}

function inviteIsOpen(booking: { status: string; start_time: string }, now: Date): boolean {
    return booking.status === 'confirmed' && new Date(booking.start_time) > now
}

export async function loadDriverInvite(
    admin: AdminClient,
    token: string,
    viewerId: string,
    now: Date = new Date(),
): Promise<DriverInviteView> {
    const driver = await findInvite(admin, token)
    if (!driver) return { found: false }
    const booking = await inviteBooking(admin, driver.booking_id)

    const acceptedByViewer = driver.user_id === viewerId
    const status = acceptedByViewer
        ? (await withDriverStatuses(admin, [driver], booking.start_time))[0]!.status
        : null

    return {
        found: true,
        driverName: driver.full_name,
        renterFirstName: firstName(booking.profiles?.full_name ?? null),
        car: booking.cars,
        start: booking.start_time,
        end: booking.end_time,
        open: inviteIsOpen(booking, now),
        viewerIsRenter: booking.user_id === viewerId,
        acceptedByViewer,
        acceptedBySomeoneElse: Boolean(driver.user_id) && !acceptedByViewer,
        status,
    }
}

/**
 * The invite's driver row, if the viewer is the account that accepted it, with
 * their status and the trip. For the driver signing their rental agreement:
 * the token finds the row, and only the accepting account may act on it.
 */
export async function acceptedDriverFor(
    admin: AdminClient,
    token: string,
    viewerId: string,
    now: Date = new Date(),
): Promise<{ driverId: string; bookingId: string; status: DriverStatus; open: boolean } | null> {
    const driver = await findInvite(admin, token)
    if (!driver || driver.user_id !== viewerId) return null
    const booking = await inviteBooking(admin, driver.booking_id)
    const [withStatus] = await withDriverStatuses(admin, [driver], booking.start_time)
    return { driverId: driver.id, bookingId: driver.booking_id, status: withStatus!.status, open: inviteIsOpen(booking, now) }
}

/**
 * Records the signed-in account as this invite's driver. The token is what
 * grants it, not the email address: the link may be opened from whichever
 * account the driver already has.
 *
 * Claimed conditionally on user_id being null, so two accounts opening the same
 * link can't both become the driver. Accepting twice from the same account is
 * a no-op.
 */
export async function acceptInvite(
    admin: AdminClient,
    token: string,
    userId: string,
    now: Date = new Date(),
): Promise<{ alreadyAccepted: boolean }> {
    const driver = await findInvite(admin, token)
    if (!driver) throw new Error(INVITE_NOT_FOUND_MESSAGE)
    if (driver.user_id === userId) return { alreadyAccepted: true }
    if (driver.user_id) throw new Error('Someone else has already accepted this invite.')

    const booking = await inviteBooking(admin, driver.booking_id)
    if (booking.user_id === userId) {
        throw new Error("You're the renter on this trip, so you don't need a driver invite.")
    }
    if (!inviteIsOpen(booking, now)) {
        throw new Error('This trip has already started or is no longer booked, so the invite has closed.')
    }

    await assertNotBlocked(admin, userId)
    // The renter typed a date of birth that passed; the account's own (from a
    // verified licence when we have it) gets the same check.
    const dob = await dateOfBirthFor(admin, userId)
    if (dob) {
        const tooYoung = ageRefusal(dob, booking.start_time, 'driver')
        if (tooYoung) throw new Error(tooYoung)
    }

    const { data: claimed, error } = await admin
        .from('booking_additional_drivers')
        .update({ user_id: userId, accepted_at: now.toISOString() })
        .eq('id', driver.id)
        .is('user_id', null)
        .select('id')

    if (error) {
        // booking_additional_drivers_user_idx: this account already holds
        // another invite on the same trip.
        if ((error as any).code === '23505') throw new Error("You're already a driver on this trip.")
        throw new Error(error.message)
    }
    if (!claimed?.length) {
        const again = await findInvite(admin, token)
        if (again?.user_id === userId) return { alreadyAccepted: true }
        throw new Error('Someone else has already accepted this invite.')
    }
    return { alreadyAccepted: false }
}
