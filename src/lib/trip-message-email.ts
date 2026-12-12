// The return-instructions and post-trip emails, and the message card every
// guest message email shares (welcome-email.ts renders its pickup message with
// it too).
//
// The payments sweep sends both (runPaymentsSweep). The text is
// src/lib/trip-messages.ts, which the trip page renders as well.
//
// Server-only. The return message reads car_secrets, which no client role can see.

import type { SupabaseClient } from '@supabase/supabase-js'
import { sendEmail } from './email'
import { guestLockboxCode } from './lockbox.server'
import {
    buildTripMessage,
    tripMessageContext,
    tripMessageDue,
    tripMessageText,
    type TripMessage,
} from './trip-messages.ts'
import {
    INK,
    LINE,
    MUTED,
    SITE_URL,
    button,
    carName,
    escapeHtml,
    longDateTime,
    paragraph,
    section,
    shell,
} from './email-template'

type AdminClient = SupabaseClient<any, any, any>

// Untyped service-role clients, as in welcome-email.ts: the join shape is
// described here rather than inferred.
export type TripMessageEmailRow = {
    id: string
    car_id: number
    status: string
    start_time: string
    end_time: string
    pickup_location: string | null
    price_quote: { extras?: { id: string }[] | null } | null
    deposit_waived_at: string | null
    return_notified_at: string | null
    post_trip_notified_at: string | null
    cars: { year: number; make: string; model: string; trim: string | null; image_url: string | null } | null
    profiles: { full_name: string | null; email: string | null } | null
}

export const TRIP_MESSAGE_EMAIL_SELECT =
    'id, car_id, status, start_time, end_time, pickup_location, price_quote, deposit_waived_at, ' +
    'return_notified_at, post_trip_notified_at, ' +
    'cars(year, make, model, trim, image_url), ' +
    'profiles(full_name, email)'

const LINE_STYLE = `font:400 15px/1.55 Helvetica,Arial,sans-serif;color:${INK}`

/**
 * The message as a bordered card, so it reads as a note from a person, which
 * is what it was when the owners sent it by hand, rather than as system output.
 */
export function messageCardHtml(message: TripMessage): string {
    const blocks = message.blocks
        .map(block => {
            if (block.type === 'text') {
                return `<p style="margin:0 0 10px;${LINE_STYLE}">${escapeHtml(block.text)}</p>`
            }
            const tag = block.ordered ? 'ol' : 'ul'
            const items = block.items.map(item => `<li style="margin:0 0 4px;${LINE_STYLE}">${escapeHtml(item)}</li>`).join('')
            return `<${tag} style="margin:0 0 10px;padding-left:22px">${items}</${tag}>`
        })
        .join('')

    return `
    <tr><td style="padding:24px 24px 0">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
               style="border:1px solid ${LINE};border-radius:12px">
            <tr><td style="padding:18px 20px">
                ${blocks}
                ${message.signoff ? `<p style="margin:14px 0 0;font:400 15px/1.55 Helvetica,Arial,sans-serif;color:${MUTED}">${escapeHtml(message.signoff)}</p>` : ''}
            </td></tr>
        </table>
    </td></tr>`
}

type LaterKind = 'return' | 'post-trip'

const COPY: Record<LaterKind, {
    subject: (row: TripMessageEmailRow) => string
    heading: string
    intro: (row: TripMessageEmailRow) => string
    button: string
}> = {
    'return': {
        subject: row => `Return instructions for your ${carName(row.cars)} — Bluefin Rentals`,
        heading: 'Returning your car',
        intro: row => `Your ${escapeHtml(carName(row.cars))} is due back <strong>${escapeHtml(longDateTime(row.end_time))}</strong>.`,
        button: 'View your trip',
    },
    'post-trip': {
        subject: () => 'Thanks for your trip — Bluefin Rentals',
        heading: 'Thanks for your trip',
        intro: row => `Your trip in the ${escapeHtml(carName(row.cars))} is complete.`,
        button: 'Leave a review',
    },
}

function buildHtml(row: TripMessageEmailRow, kind: LaterKind, message: TripMessage): string {
    const copy = COPY[kind]
    const bodyRows = `
    <tr><td align="center" style="padding:28px 24px 0;text-align:center">
        <h1 style="margin:0 0 16px;font:700 24px/1.3 Helvetica,Arial,sans-serif;color:${INK};text-align:center">${copy.heading}</h1>
        ${paragraph(copy.intro(row))}
    </td></tr>
${messageCardHtml(message)}

    <tr><td style="padding:24px 24px 0" align="center">${button(`${SITE_URL}/trips/${row.id}`, copy.button)}</td></tr>

    <tr><td style="padding:24px">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
            ${section('Reservation ID', `#${escapeHtml(row.id.slice(0, 8).toUpperCase())}`)}
            ${kind === 'return' ? section('Drop-off location', escapeHtml(row.pickup_location || 'Home base')) : ''}
        </table>
    </td></tr>
`
    return shell({ bodyRows, footerNote: 'Questions about your trip? Just reply to this email.' })
}

function buildText(row: TripMessageEmailRow, message: TripMessage): string {
    return [
        tripMessageText(message),
        '',
        `Reservation #${row.id}`,
        `${SITE_URL}/trips/${row.id}`,
    ].join('\n')
}

/**
 * Sends one of the two later messages. Exported for the admin test trigger,
 * which re-sends regardless of the claim; `isTest` gates the subject prefix.
 */
export async function sendTripMessageEmail(
    row: TripMessageEmailRow,
    kind: LaterKind,
    lockboxCode: string | null,
    { isTest = true }: { isTest?: boolean } = {},
): Promise<void> {
    const to = row.profiles?.email
    if (!to) {
        console.warn(`[email] no guest email on booking ${row.id}; ${kind} message skipped`)
        return
    }
    const message = buildTripMessage(kind, tripMessageContext(row, lockboxCode))
    await sendEmail({
        to,
        subject: `${isTest ? 'TEST: ' : ''}${COPY[kind].subject(row)}`,
        html: buildHtml(row, kind, message),
        text: buildText(row, message),
    })
}

const CLAIM_COLUMN: Record<LaterKind, 'return_notified_at' | 'post_trip_notified_at'> = {
    'return': 'return_notified_at',
    'post-trip': 'post_trip_notified_at',
}

/**
 * Sends a booking's return or post-trip message, at most once ever. Returns
 * whether this call sent it.
 *
 * The same claim as notifyGuestBookingConfirmed: a conditional update on the
 * message's own column, so of two sweeps running at once only one gets the
 * row back. The claim also re-checks the status, which a cancellation or the
 * hourly completion job may have changed since the sweep read it, and then
 * tripMessageDue confirms the timing against the row as it is now (an
 * extension may have moved the end).
 *
 * Never throws. A failed send releases the claim so the next sweep retries.
 */
export async function notifyGuestTripMessage(
    admin: AdminClient,
    bookingId: string,
    kind: LaterKind,
    now: Date = new Date(),
): Promise<boolean> {
    const column = CLAIM_COLUMN[kind]
    const release = () =>
        admin
            .from('bookings')
            .update({ [column]: null })
            .eq('id', bookingId)
            .then(undefined, (e: any) => console.error(`[email] failed to release ${kind} claim:`, e?.message))

    let claimed = false
    try {
        const { data, error } = await admin
            .from('bookings')
            .update({ [column]: now.toISOString() })
            .eq('id', bookingId)
            .eq('status', kind === 'return' ? 'confirmed' : 'completed')
            .is(column, null)
            .select(TRIP_MESSAGE_EMAIL_SELECT)
            .maybeSingle()

        if (error) throw error
        if (!data) return false // already sent, or no longer owed

        claimed = true
        const row = data as unknown as TripMessageEmailRow
        if (tripMessageDue({ ...row, [column]: null }, now) !== kind) {
            await release()
            return false
        }

        // Through the deposit gate, like the welcome email. The airport return
        // repeats the code; anywhere else it isn't printed.
        const lockboxCode = kind === 'return'
            ? await guestLockboxCode(admin, { ...row, deposit_waived_at: row.deposit_waived_at ?? null }, now)
            : null
        await sendTripMessageEmail(row, kind, lockboxCode, { isTest: false })
        console.log(`[email] guest ${kind} message sent for ${bookingId}`)
        return true
    } catch (err: any) {
        console.error(`[email] guest ${kind} message failed for ${bookingId}:`, err?.message || err)
        if (claimed) await release()
        return false
    }
}
