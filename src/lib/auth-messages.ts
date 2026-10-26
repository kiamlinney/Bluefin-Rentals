// The words the sign-in, sign-up and password reset forms show. Pure, so the
// forms and the server agree on the password rule.
//
// Supabase's own error messages are written for developers ("Invalid login
// credentials", "User already registered"). The server functions pass them on
// unchanged (tests/login.test.ts pins that), and the forms translate them here.

/** Supabase's minimum (Authentication → Policies). Stated under the field so
 *  nobody learns it from an error. */
export const MIN_PASSWORD_LENGTH = 6

export const PASSWORD_HINT = `At least ${MIN_PASSWORD_LENGTH} characters.`

export const RESET_LINK_INVALID =
    'This reset link has expired or was already used.'

/** The same answer whether or not the account exists, so the form can't be
 *  used to find out who has one. */
export const RESET_SENT =
    "If there's an account for that email, we've sent it a link to choose a new password. It works for an hour."

export function friendlyAuthError(message: string | undefined, fallback: string): string {
    const m = (message ?? '').toLowerCase()
    if (m.includes('invalid login credentials')) {
        return "That email and password don't match. Try again, or reset your password."
    }
    if (m.includes('already registered') || m.includes('already been registered')) {
        return 'There’s already an account with this email. Log in instead.'
    }
    if (m.includes('password should be')) {
        return `Your password needs to be at least ${MIN_PASSWORD_LENGTH} characters.`
    }
    if (m.includes('rate limit') || m.includes('too many')) {
        return 'Too many tries in a row. Wait a minute, then try again.'
    }
    if (m.includes('invalid') && m.includes('email')) {
        return 'That doesn’t look like an email address.'
    }
    return message?.trim() ? message : fallback
}

/** A redirect we'll follow after a reset: a path on this site, never another
 *  origin ("//evil.example" is protocol-relative, so it's refused too). */
export function safeRedirectPath(path: string | undefined | null): string | null {
    if (!path || !path.startsWith('/') || path.startsWith('//')) return null
    return path
}
