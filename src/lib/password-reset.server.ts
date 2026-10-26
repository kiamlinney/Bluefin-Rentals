// Forgotten passwords.
//
// The link is made with the service role (auth.admin.generateLink), which
// creates a one-time recovery token without Supabase sending anything, and we
// email it ourselves (password-reset-email.ts). The page it opens,
// /reset-password, trades the token for a session (verifyOtp) and sets the new
// password on that session.
//
// Sending never says whether the account exists: an unknown email or username
// gets the same answer as a real one, and nothing is sent.
//
// Server-only (.server.ts), for the same bundling reason as access.server.ts.

import { getServiceRoleClient } from './access.server.ts'
import { emailForLogin } from './login.server.ts'
import { getSupabaseServerClient } from './supabase.server.ts'
import { SITE_URL } from './email-template.ts'
import { sendPasswordResetEmail } from './password-reset-email.ts'
import { MIN_PASSWORD_LENGTH, RESET_LINK_INVALID, safeRedirectPath } from './auth-messages.ts'

/** One email a minute per address, so the form can't flood someone's inbox. */
export const RESET_COOLDOWN_MS = 60_000

// In memory: the site runs as one process, and a restart forgetting a minute
// of history costs at most one extra email.
const lastSentAt = new Map<string, number>()

export function resetPasswordResetCooldownsForTests() {
    lastSentAt.clear()
}

export function passwordResetUrl(tokenHash: string, next?: string | null): string {
    const params = new URLSearchParams({ token: tokenHash })
    const safe = safeRedirectPath(next)
    if (safe) params.set('next', safe)
    return `${SITE_URL}/reset-password?${params}`
}

/** Emails a reset link if the account exists. Resolves the same way either way. */
export async function sendPasswordReset(identifier: string, next?: string | null): Promise<void> {
    let email: string
    try {
        email = await emailForLogin(identifier)
    } catch {
        return
    }

    const key = email.trim().toLowerCase()
    const now = Date.now()
    const last = lastSentAt.get(key)
    if (last !== undefined && now - last < RESET_COOLDOWN_MS) return
    lastSentAt.set(key, now)

    const admin = getServiceRoleClient()
    const { data, error } = await admin.auth.admin.generateLink({ type: 'recovery', email })
    const tokenHash = data?.properties?.hashed_token
    if (error || !tokenHash) {
        // An address with no account lands here too. Say nothing either way.
        if (error && !/not found/i.test(error.message)) {
            console.error('[auth] password reset link failed:', error.message)
        }
        return
    }

    const sent = await sendPasswordResetEmail({ to: email, url: passwordResetUrl(tokenHash, next) })
    // A failed send shouldn't make them wait a minute to try again.
    if (!sent) lastSentAt.delete(key)
}

/** Signs in with the emailed token and sets the new password. */
export async function resetPasswordWithToken(tokenHash: string, password: string): Promise<void> {
    // Checked before the token is used: a token is good once, and spending it
    // on a password Supabase then refuses would strand the guest.
    if (password.length < MIN_PASSWORD_LENGTH) {
        throw new Error(`Your password needs to be at least ${MIN_PASSWORD_LENGTH} characters.`)
    }

    const supabase = getSupabaseServerClient()
    const { error } = await supabase.auth.verifyOtp({ type: 'recovery', token_hash: tokenHash })
    if (error) throw new Error(RESET_LINK_INVALID)

    const { error: updateErr } = await supabase.auth.updateUser({ password })
    if (updateErr) throw new Error(updateErr.message)
}
