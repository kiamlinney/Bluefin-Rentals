// The invite an additional driver gets: a link to verify their own licence.
//
// Sent when a guest adds the driver, and again on "Resend invite" (with a new
// link, since the token rotates). No claim column: each send is its own event,
// and the caller records invite_sent_at only after a send succeeds. Never
// throws; returns whether the email went.

import { sendEmail } from './email'
import { MIN_DRIVER_AGE_YEARS } from './additional-drivers'
import {
    INK,
    SITE_URL,
    button,
    carName,
    escapeHtml,
    firstName,
    longDateTime,
    paragraph,
    shell,
} from './email-template'

export type DriverInviteDetails = {
    to: string
    driverName: string
    renterName: string | null
    car: { year: number; make: string; model: string; trim: string | null } | null
    start: string
    end: string
    /** The secret from the link, not its hash. */
    token: string
}

export function driverInviteUrl(token: string): string {
    return `${SITE_URL}/drivers/${encodeURIComponent(token)}`
}

export async function sendDriverInvite(invite: DriverInviteDetails): Promise<boolean> {
    try {
        const renter = invite.renterName?.trim() || 'A guest'
        const renterFirst = invite.renterName ? firstName(invite.renterName) : 'A guest'
        const car = carName(invite.car)
        const url = driverInviteUrl(invite.token)
        const when = `${longDateTime(invite.start)} to ${longDateTime(invite.end)}`
        const requirement = `You must be at least ${MIN_DRIVER_AGE_YEARS} years old on the day the trip starts, with a valid driver's licence.`

        const bodyRows = `
    <tr><td align="center" style="padding:28px 24px 0;text-align:center">
        <h1 style="margin:0 0 16px;font:700 24px/1.3 Helvetica,Arial,sans-serif;color:${INK};text-align:center">You've been added as a driver</h1>
        ${paragraph(`Hi ${escapeHtml(firstName(invite.driverName))}, ${escapeHtml(renter)} added you as a driver on their
            ${escapeHtml(car)} trip, ${escapeHtml(when)}.`)}
        ${paragraph(`To drive, verify your driver's licence before the trip starts. Sign in or create a Bluefin account,
            then photograph your licence and take a quick selfie. It takes a couple of minutes.`)}
        ${paragraph(escapeHtml(requirement))}
    </td></tr>

    <tr><td style="padding:24px" align="center">${button(url, 'Verify your licence')}</td></tr>

    <tr><td align="center" style="padding:0 24px 24px;text-align:center">
        ${paragraph("If you weren't expecting this, you can ignore it.")}
    </td></tr>
`

        await sendEmail({
            to: invite.to,
            subject: `${renterFirst} added you as a driver on a Bluefin trip`,
            html: shell({ bodyRows, footerNote: 'Sent because a guest added you as a driver on their trip.' }),
            text: [
                `Hi ${firstName(invite.driverName)},`,
                '',
                `${renter} added you as a driver on their ${car} trip, ${when}.`,
                '',
                "To drive, verify your driver's licence before the trip starts. Sign in or create a Bluefin account, then photograph your licence and take a quick selfie:",
                url,
                '',
                requirement,
                '',
                "If you weren't expecting this, you can ignore it.",
            ].join('\n'),
        })
        return true
    } catch (err: any) {
        console.error(`[email] driver invite to ${invite.to} failed:`, err?.message || err)
        return false
    }
}
