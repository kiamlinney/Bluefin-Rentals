// Emails about a trip's insurance and rental agreement (trip-requirements.ts):
// the guest's reminders, "you're all set", a rejected submission, and the
// owners' alerts.
//
// Server-only. Each send is claimed first, on a bookings column, or is called
// only by whoever just won a conditional update, so none sends twice. None
// throw, except the reminder sender, whose caller (the sweep) releases its
// claim on a failure so the next run tries again.

import type { SupabaseClient } from '@supabase/supabase-js'
import { carName, firstName, longDateTime, SITE_URL } from './email-template'
import { loadBooking, render, send, sendAdminAlert, tripRows } from './charge-email'
import { depositStateFor, guestLockboxCode } from './lockbox.server'
import { depositPlaceAt } from './deposit.ts'
import { readinessOf, type TripRequirementsState } from './trip-requirements.server'
import type { RequirementsNotice } from './trip-requirements.ts'

type AdminClient = SupabaseClient<any, any, any>

function hoursUntil(iso: string, now = new Date()): number {
    return Math.max(0, Math.round((new Date(iso).getTime() - now.getTime()) / 3_600_000))
}

/**
 * A reminder to the guest (first, final) or an alert to the owners (overdue,
 * pickup). The sweep has claimed the column already; this throws on a failed
 * guest send so the claim is released.
 */
export async function sendRequirementsNotice(
    admin: AdminClient,
    bookingId: string,
    notice: RequirementsNotice,
    state: TripRequirementsState,
): Promise<void> {
    const booking = await loadBooking(admin, bookingId)
    if (!booking) return
    const guest = booking.profiles?.full_name ?? 'The guest'
    const ref = `#${booking.id.slice(0, 8).toUpperCase()}`

    if (notice === 'overdue') {
        await sendAdminAlert(admin, {
            subject: `Insurance not done: ${ref}`,
            bookingId,
            lines: [
                `${guest} hasn't added their insurance and signed the rental agreement for the ${carName(booking.cars)}, and the deadline (${longDateTime(state.deadline)}) has passed.`,
                `Pickup is ${longDateTime(booking.start_time)}. Contact them, or cancel the trip: the reservation's Cancel trip offers "Insurance or agreement not done", which refunds under the guest's own cancellation terms.`,
            ],
        })
        return
    }
    if (notice === 'pickup') {
        const what = state.readiness === 'verifying'
            ? 'their insurance is waiting for you to verify it'
            : "they haven't added their insurance and signed the rental agreement"
        await sendAdminAlert(admin, {
            subject: `Not ready for pickup in ${hoursUntil(booking.start_time)}h: ${ref}`,
            bookingId,
            lines: [
                `${guest}'s trip in the ${carName(booking.cars)} starts ${longDateTime(booking.start_time)}, and ${what}.`,
                'They do not have the lockbox code, and will not get it until the trip is ready.',
            ],
        })
        return
    }

    const final = notice === 'final'
    await send(booking.profiles?.email, final
        ? `Last reminder: add your insurance by ${longDateTime(state.deadline)} — Bluefin`
        : 'One step left for your trip — Bluefin', render({
        heading: final ? 'Your trip needs your insurance' : 'One step left for your trip',
        intro: [
            `Hi ${firstName(booking.profiles?.full_name ?? null)}, your ${carName(booking.cars)} is booked, but before you can pick it up we need proof of your auto insurance and your signed rental agreement.`,
            `Please do both on your trip page by ${longDateTime(state.deadline)}. If it isn't done by then, we cancel the trip under our cancellation policy.`,
            "Don't have your declarations page handy? You can send a photo of your insurance card and your agent's phone number instead, and we'll call them.",
        ],
        action: { href: `${SITE_URL}/trips/${booking.id}`, text: 'Add insurance and sign' },
        rows: tripRows(booking),
        footerNote: 'Questions? Just reply to this email.',
    }))
}

/**
 * The trip is ready: insurance verified and agreement signed. Carries the
 * lockbox code if the deposit hold is in too; otherwise says when it comes.
 * Claimed on bookings.ready_notified_at, so it goes once whoever calls it.
 */
export async function sendTripReadyEmail(admin: AdminClient, bookingId: string): Promise<void> {
    let claimed = false
    try {
        if (await readinessOf(admin, bookingId) !== 'ready') return
        const { data: row } = await admin
            .from('bookings')
            .update({ ready_notified_at: new Date().toISOString() })
            .eq('id', bookingId)
            .eq('status', 'confirmed')
            .is('ready_notified_at', null)
            .select('id')
            .maybeSingle()
        if (!row) return
        claimed = true

        const booking = await loadBooking(admin, bookingId)
        if (!booking || new Date(booking.end_time) <= new Date()) return
        const code = await guestLockboxCode(admin, booking)
        const deposit = await depositStateFor(admin, booking)
        const gateOpen = deposit === 'held' || deposit === 'waived'
        const codeLine = code
            ? `Your lockbox code is (${code}). Enter it into the lock box mounted on the driver side window to get the key.`
            : gateOpen
                ? 'We will send you the lockbox code before your trip starts.'
                : new Date() < depositPlaceAt(new Date(booking.start_time))
                    ? "We'll send your lockbox code with your security hold, the day before your trip."
                    : "We'll send your lockbox code as soon as your security hold is on your card."
        await send(booking.profiles?.email, gateOpen
            ? `Your ${carName(booking.cars)} is ready — Bluefin`
            : "You're all set for your trip — Bluefin", render({
            heading: "You're all set",
            intro: [
                `Hi ${firstName(booking.profiles?.full_name ?? null)}, we've verified your insurance and your rental agreement is signed. Your trip is ready.`,
                codeLine,
            ],
            action: { href: `${SITE_URL}/trips/${booking.id}`, text: 'View your trip' },
            rows: tripRows(booking),
            footerNote: 'Questions? Just reply to this email.',
        }))
    } catch (err: any) {
        console.error(`[email] trip ready email failed for ${bookingId}:`, err?.message || err)
        if (claimed) {
            await admin.from('bookings').update({ ready_notified_at: null }).eq('id', bookingId)
                .then(undefined, (e: any) => console.error('[email] failed to release claim:', e?.message))
        }
    }
}

/** The owners couldn't verify the submission. Sent once, by the review that won. */
export async function sendInsuranceRejectedEmail(admin: AdminClient, bookingId: string, reason: string): Promise<void> {
    try {
        const booking = await loadBooking(admin, bookingId)
        if (!booking) return
        await send(booking.profiles?.email, "We couldn't verify your insurance — Bluefin", render({
            heading: "We couldn't verify your insurance",
            intro: [
                `Hi ${firstName(booking.profiles?.full_name ?? null)}, we weren't able to verify the insurance you added for your ${carName(booking.cars)}.`,
                `Why: ${reason}`,
                'Please add it again from your trip page, or reply to this email if you think we got it wrong.',
            ],
            action: { href: `${SITE_URL}/trips/${booking.id}`, text: 'Add insurance' },
            rows: tripRows(booking),
            footerNote: 'Questions? Just reply to this email.',
        }))
    } catch (err: any) {
        console.error(`[email] insurance rejected email failed for ${bookingId}:`, err?.message || err)
    }
}

/** Tells the owners there's a submission to verify (or that one was reused). */
export async function notifyOwnersInsuranceSubmitted(
    admin: AdminClient,
    bookingId: string,
    { reused }: { reused: boolean },
): Promise<void> {
    const booking = await loadBooking(admin, bookingId)
    if (!booking) return
    const guest = booking.profiles?.full_name ?? 'A guest'
    const ref = `#${booking.id.slice(0, 8).toUpperCase()}`
    if (reused) {
        await sendAdminAlert(admin, {
            subject: `Insurance reused: ${ref}`,
            bookingId,
            lines: [
                `${guest} used the insurance you already verified (its policy period covers this trip) and signed the rental agreement for the ${carName(booking.cars)}. Nothing to do.`,
            ],
        })
        return
    }
    await sendAdminAlert(admin, {
        subject: `Verify insurance: pickup in ${hoursUntil(booking.start_time)}h (${ref})`,
        bookingId,
        lines: [
            `${guest} added their insurance and signed the rental agreement for the ${carName(booking.cars)}, starting ${longDateTime(booking.start_time)}.`,
            "Check the declarations page (or call the agent), then approve it on the reservation. They don't get the lockbox code until you do.",
        ],
    })
}
