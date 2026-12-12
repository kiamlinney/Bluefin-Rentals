// The "your trip is booked" email the guest gets when their payment clears.
//
// Counterpart to booking-email.ts, which tells the owners. Same chrome and the
// same at-most-once claim mechanism, a different recipient and different prose:
// this one is arrival instructions, not a sales notification.
//
// Server-only. It reads car_secrets, which no client role can see.

import type { SupabaseClient } from '@supabase/supabase-js'
import { sendEmail } from './email'
import { buildPickupMessage, tripMessageContext, tripMessageText } from './trip-messages.ts'
import { messageCardHtml } from './trip-message-email'
import { guestLockboxCode } from './lockbox.server'
import { requirementsFor, type RequirementsBooking } from './trip-requirements.server'
import { renterMustAct } from './trip-requirements.ts'
import { DEPOSIT_RELEASE_AFTER_HOURS, formatDepositAmount } from './deposit.ts'
import {
    INK,
    SHORT_DATE,
    SITE_URL,
    button,
    carCard,
    carName,
    escapeHtml,
    formatBusinessDate,
    formatBusinessTime,
    longDateTime,
    money,
    paragraph,
    section,
    shell,
    statCell,
} from './email-template'

// Untyped service-role clients, same as booking-email.ts — the join shape is
// described here rather than inferred.
type WelcomeEmailRow = {
    id: string
    car_id: number
    start_time: string
    end_time: string
    total_price: number | string
    pickup_location: string | null
    price_quote?: unknown
    deposit_waived_at?: string | null
    cars: { year: number; make: string; model: string; trim: string | null; image_url: string | null } | null
    profiles: { full_name: string | null; email: string | null } | null
}

export const WELCOME_EMAIL_SELECT =
    'id, car_id, start_time, end_time, total_price, pickup_location, price_quote, deposit_waived_at, ' +
    'user_id, status, created_at, insurance_id, ' +
    'cars(year, make, model, trim, image_url), ' +
    'profiles(full_name, email)'

/**
 * What else the booking email says, beyond the trip and pickup instructions.
 *
 * Since 2026-12-03 this is the one email a guest gets at booking, whenever they
 * book. A trip booked inside a day of pickup has its deposit hold placed during
 * confirmation, and that used to arrive as a second email in the same second
 * (with a third, the code, close behind). Now the hold is a paragraph here.
 */
export type WelcomeExtras = {
    /** The deposit hold, when it's already on the card. */
    hold: { amount: string } | null
    /** The insurance and agreement step, while it's still to do. */
    requirements: { deadline: string } | null
}

const NO_EXTRAS: WelcomeExtras = { hold: null, requirements: null }

export function requirementsLines(deadline: string): { heading: string; lines: string[] } {
    return {
        heading: 'One step left',
        lines: [
            `Before you can pick up the car, add proof of your auto insurance and sign your rental agreement on your trip page by ${longDateTime(deadline)}. It takes a few minutes.`,
            "We check every renter's insurance ourselves, and we send your lockbox code once we have. If it isn't done by then, or we can't verify your insurance, we cancel the trip under our cancellation policy.",
        ],
    }
}

export function holdLine(amount: string): string {
    return `We've also placed a ${amount} security hold on your card. It's a hold, not a charge: the money stays in your account, set aside until we've inspected the car after you return it. We release it then, and no later than ${DEPOSIT_RELEASE_AFTER_HOURS} hours after you return it.`
}

function buildHtml(booking: WelcomeEmailRow, lockboxCode: string | null, extras: WelcomeExtras = NO_EXTRAS): string {
    const car = booking.cars
    const tripUrl = `${SITE_URL}/trips/${booking.id}`
    const sentAt = String(Date.now())

    // Which instructions depends on where the car is picked up
    // (trip-messages.ts#pickupMessageKind).
    const message = buildPickupMessage(tripMessageContext(booking, lockboxCode))
    const step = extras.requirements ? requirementsLines(extras.requirements.deadline) : null

    const bodyRows = `
    <tr><td align="center" style="padding:28px 24px 0;text-align:center">
        <h1 style="margin:0 0 16px;font:700 24px/1.3 Helvetica,Arial,sans-serif;color:${INK};text-align:center">Your trip is booked</h1>
        ${paragraph(`Your ${escapeHtml(carName(car))} is reserved from
            <strong>${escapeHtml(longDateTime(booking.start_time))}</strong> to <strong>${escapeHtml(longDateTime(booking.end_time))}.</strong>`)}
        ${extras.hold ? paragraph(escapeHtml(holdLine(extras.hold.amount))) : ''}
    </td></tr>
${step ? `
    <tr><td style="padding:16px 24px 0">
        <div class="bf-box" style="border:2px solid ${INK};border-radius:8px;padding:16px 18px">
            <h2 style="margin:0 0 8px;font:700 18px/1.3 Helvetica,Arial,sans-serif;color:${INK}">${escapeHtml(step.heading)}</h2>
            ${step.lines.map(l => paragraph(escapeHtml(l))).join('')}
        </div>
    </td></tr>
    <tr><td style="padding:16px 24px 0" align="center">${button(tripUrl, 'Add insurance and sign')}</td></tr>` : ''}
${carCard({
        captionLabel: 'Booked trip',
        car,
        sentAt,
        statsRowHtml: `
                    ${statCell('Trip start', formatBusinessDate(booking.start_time, SHORT_DATE), formatBusinessTime(booking.start_time).toLowerCase())}
                    ${statCell('Trip end', formatBusinessDate(booking.end_time, SHORT_DATE), formatBusinessTime(booking.end_time).toLowerCase())}
                    ${statCell('Total paid', money(booking.total_price), 'paid in full')}`,
    })}

${messageCardHtml(message)}

    ${step ? '' : `<tr><td style="padding:24px 24px 0" align="center">${button(tripUrl, 'View your trip')}</td></tr>`}

    <tr><td style="padding:24px">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
            ${section('Reservation ID', `#${escapeHtml(booking.id.slice(0, 8).toUpperCase())}`)}
            ${section('Pickup location', escapeHtml(booking.pickup_location || 'Home base'))}
        </table>
    </td></tr>
`

    return shell({
        bodyRows,
        footerNote: 'Questions about your trip? Just reply to this email.',
    })
}

function buildText(booking: WelcomeEmailRow, lockboxCode: string | null, extras: WelcomeExtras = NO_EXTRAS): string {
    const message = buildPickupMessage(tripMessageContext(booking, lockboxCode))
    const step = extras.requirements ? requirementsLines(extras.requirements.deadline) : null

    return [
        `Your ${carName(booking.cars)} is booked.`,
        '',
        `Trip start:  ${longDateTime(booking.start_time)}`,
        `Trip end:    ${longDateTime(booking.end_time)}`,
        `Pickup:      ${booking.pickup_location || 'Home base'}`,
        `Total paid:  ${money(booking.total_price)}`,
        '',
        ...(extras.hold ? [holdLine(extras.hold.amount), ''] : []),
        ...(step ? [step.heading.toUpperCase(), ...step.lines, `${SITE_URL}/trips/${booking.id}`, ''] : []),
        tripMessageText(message),
        '',
        `Reservation #${booking.id}`,
        `${SITE_URL}/trips/${booking.id}`,
    ].join('\n')
}

/**
 * Exported for the admin test trigger, which re-sends an already-sent email.
 *
 * `isTest` gates the subject prefix.
 */
export async function sendWelcomeEmail(
    booking: WelcomeEmailRow,
    lockboxCode: string | null,
    { isTest = true, extras = NO_EXTRAS }: { isTest?: boolean; extras?: WelcomeExtras } = {},
): Promise<void> {
    const to = booking.profiles?.email
    if (!to) {
        // Nothing to do and nothing to retry. Logged rather than thrown so a
        // profile with no email can't make Stripe retry the webhook forever.
        console.warn(`[email] no guest email on booking ${booking.id}; welcome email skipped`)
        return
    }

    await sendEmail({
        to,
        subject: `${isTest ? 'TEST: ' : ''}Your ${carName(booking.cars)} is booked — Bluefin Rentals`,
        html: buildHtml(booking, lockboxCode, extras),
        text: buildText(booking, lockboxCode, extras),
    })
}

/**
 * Sends the guest welcome email for a booking, at most once ever.
 *
 * Exactly the shape of notifyAdminBookingConfirmed, with guest_notified_at as
 * the claim column: three paths confirm a booking and Stripe retries webhooks,
 * so all of them call this and the database decides who actually sends. The
 * update below only matches a row whose guest_notified_at is still null, so one
 * caller gets a row back and the rest no-op.
 *
 * Never throws. A failed email must not un-confirm a paid booking or make
 * Stripe retry the webhook — it releases the claim and gives up.
 */
export async function notifyGuestBookingConfirmed(
    supabaseAdmin: SupabaseClient<any, any, any>,
    bookingId: string,
): Promise<void> {
    let claimed = false
    let claimedHoldId: string | null = null
    try {
        const { data: booking, error } = await supabaseAdmin
            .from('bookings')
            .update({ guest_notified_at: new Date().toISOString() })
            .eq('id', bookingId)
            .eq('status', 'confirmed')
            .is('guest_notified_at', null)
            .select(WELCOME_EMAIL_SELECT)
            .maybeSingle()

        if (error) throw error
        if (!booking) return // already claimed by another path, or not confirmed

        claimed = true
        const row = booking as unknown as WelcomeEmailRow
        // Through the gate, not straight from car_secrets: the code is only
        // given out once the trip's security hold is on the card and the
        // renter's insurance is verified and agreement signed. A new booking
        // never has the second, so this is null today; the code arrives with
        // whichever email opens the gate last ("hold placed" or "you're all set").
        const lockboxCode = await guestLockboxCode(supabaseAdmin, {
            ...row,
            status: 'confirmed',
            deposit_waived_at: row.deposit_waived_at ?? null,
        })

        // A hold placed during confirmation (a trip inside a day of pickup) is
        // announced here, and its own email is claimed so it never sends
        // (charge-email.ts#sendDepositHeldEmail).
        const { data: hold } = await supabaseAdmin
            .from('booking_charges')
            .update({ receipt_sent_at: new Date().toISOString() })
            .eq('booking_id', bookingId)
            .eq('kind', 'deposit')
            .eq('status', 'authorized')
            .is('receipt_sent_at', null)
            .select('id, amount')
            .maybeSingle()
        if (hold) claimedHoldId = hold.id as string

        const state = await requirementsFor(supabaseAdmin, row as unknown as RequirementsBooking)
        await sendWelcomeEmail(row, lockboxCode, {
            isTest: false,
            extras: {
                hold: hold ? { amount: formatDepositAmount(Number(hold.amount)) } : null,
                requirements: renterMustAct(state.readiness) ? { deadline: state.deadline } : null,
            },
        })
        console.log(`[email] guest welcome email sent for ${bookingId}`)
    } catch (err: any) {
        console.error(`[email] guest welcome email failed for ${bookingId}:`, err?.message || err)

        if (claimedHoldId) {
            await supabaseAdmin
                .from('booking_charges')
                .update({ receipt_sent_at: null })
                .eq('id', claimedHoldId)
                .then(undefined, (e: any) => console.error('[email] failed to release hold claim:', e?.message))
        }
        if (claimed) {
            // Release the claim so a later confirmation path can retry.
            await supabaseAdmin
                .from('bookings')
                .update({ guest_notified_at: null })
                .eq('id', bookingId)
                .then(undefined, (e: any) => console.error('[email] failed to release claim:', e?.message))
        }
    }
}
