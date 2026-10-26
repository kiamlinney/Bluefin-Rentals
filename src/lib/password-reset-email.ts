// The "choose a new password" email.
//
// Sent through our own Gmail (email.ts), not Supabase's mailer: Supabase's
// built-in email only delivers to the project's own team, so guests would
// never get it. The link is made by password-reset.server.ts. Never throws;
// returns whether the email went.

import { sendEmail } from './email'
import { button, escapeHtml, INK, paragraph, shell } from './email-template'

export async function sendPasswordResetEmail({ to, url }: { to: string; url: string }): Promise<boolean> {
    try {
        const bodyRows = `
    <tr><td align="center" style="padding:28px 24px 0;text-align:center">
        <h1 style="margin:0 0 16px;font:700 24px/1.3 Helvetica,Arial,sans-serif;color:${INK};text-align:center">Choose a new password</h1>
        ${paragraph(`Someone asked to reset the password for the Bluefin account ${escapeHtml(to)}.
            The link below works for an hour, once.`)}
    </td></tr>

    <tr><td style="padding:24px" align="center">${button(url, 'Choose a new password')}</td></tr>

    <tr><td align="center" style="padding:0 24px 24px;text-align:center">
        ${paragraph("If it wasn't you, ignore this email. Your password stays as it is.")}
    </td></tr>
`

        await sendEmail({
            to,
            subject: 'Reset your Bluefin password',
            html: shell({ bodyRows, footerNote: 'Sent because a password reset was requested for this account.' }),
            text: [
                `Someone asked to reset the password for the Bluefin account ${to}.`,
                'Choose a new password here (the link works for an hour, once):',
                url,
                '',
                "If it wasn't you, ignore this email. Your password stays as it is.",
            ].join('\n'),
        })
        return true
    } catch (err: any) {
        console.error(`[email] password reset to ${to} failed:`, err?.message || err)
        return false
    }
}
