// "Forgot your password?"
//
// What matters: a real account gets one link, by our own email, that signs it
// in once and sets the new password; an unknown address or username gets the
// same answer and no email (so the form can't find out who has an account);
// the link can't be reused; a too-short password doesn't spend the link; and a
// link can only send someone back to a page on this site.

import { beforeEach, describe, expect, it } from 'vitest'
import { at, emailsTo, h, reset } from './harness'
import { loginUser, requestPasswordReset, resetPassword } from '../src/lib/auth'
import { passwordResetUrl, resetPasswordResetCooldownsForTests, RESET_COOLDOWN_MS } from '../src/lib/password-reset.server'
import { RESET_LINK_INVALID, safeRedirectPath } from '../src/lib/auth-messages'

const NOW = '2026-10-26T17:00:00Z'
const GUEST = { id: '00000000-0000-4000-8000-0000000000b1', email: 'guest@example.com', password: 'old-pass' }
const NICK = { id: '00000000-0000-4000-8000-0000000000b2', email: 'bluefinbiz+nick@gmail.com', password: 'nick-pass' }

beforeEach(() => {
    reset(NOW, { login_usernames: [{ username: 'nick', user_id: NICK.id }] })
    h.db.authUsers = [{ ...GUEST }, { ...NICK }]
    resetPasswordResetCooldownsForTests()
})

/** The token out of the link in the last email to `to`. */
function tokenSentTo(to: string): string {
    const mail = emailsTo(to).at(-1)
    const link = mail?.text?.match(/https:\/\/test\.bluefin\/reset-password\?\S+/)?.[0]
    if (!link) throw new Error(`no reset link emailed to ${to}`)
    return new URL(link).searchParams.get('token')!
}

describe('requestPasswordReset', () => {
    it('emails a real account one link', async () => {
        await requestPasswordReset({ data: { identifier: GUEST.email } })
        expect(emailsTo(GUEST.email).map(e => e.subject)).toEqual(['Reset your Bluefin password'])
    })

    it('answers an unknown email or username the same way, and sends nothing', async () => {
        await expect(requestPasswordReset({ data: { identifier: 'nobody@example.com' } })).resolves.toBeUndefined()
        await expect(requestPasswordReset({ data: { identifier: 'nobody' } })).resolves.toBeUndefined()
        expect(h.emails).toEqual([])
    })

    it("takes an owner's username, and sends to that account's email", async () => {
        await requestPasswordReset({ data: { identifier: 'Nick' } })
        expect(emailsTo(NICK.email)).toHaveLength(1)
    })

    it('sends one email a minute per address', async () => {
        await requestPasswordReset({ data: { identifier: GUEST.email } })
        await requestPasswordReset({ data: { identifier: 'GUEST@example.com' } })
        expect(emailsTo(GUEST.email)).toHaveLength(1)
        at(new Date(Date.parse(NOW) + RESET_COOLDOWN_MS + 1).toISOString())
        await requestPasswordReset({ data: { identifier: GUEST.email } })
        expect(emailsTo(GUEST.email)).toHaveLength(2)
    })

    it("doesn't make them wait when the email failed to send", async () => {
        h.failNextEmails = 1
        await requestPasswordReset({ data: { identifier: GUEST.email } })
        await requestPasswordReset({ data: { identifier: GUEST.email } })
        expect(emailsTo(GUEST.email)).toHaveLength(1)
    })

    it('carries a page on this site to come back to, and nothing else', async () => {
        await requestPasswordReset({ data: { identifier: GUEST.email, next: '/checkout/5?startDate=2026-11-09' } })
        const link = emailsTo(GUEST.email)[0]!.text!.match(/https:\/\/test\.bluefin\/reset-password\?\S+/)![0]
        expect(new URL(link).searchParams.get('next')).toBe('/checkout/5?startDate=2026-11-09')

        expect(new URL(passwordResetUrl('t', 'https://evil.example/x')).searchParams.get('next')).toBeNull()
        expect(new URL(passwordResetUrl('t', '//evil.example/x')).searchParams.get('next')).toBeNull()
        expect(safeRedirectPath('/trips')).toBe('/trips')
    })
})

describe('resetPassword', () => {
    it('sets the new password and signs them in', async () => {
        await requestPasswordReset({ data: { identifier: GUEST.email } })
        await resetPassword({ data: { token: tokenSentTo(GUEST.email), password: 'new-pass' } })

        expect(h.db.user?.id).toBe(GUEST.id)
        h.db.user = null
        await expect(loginUser({ data: { identifier: GUEST.email, password: 'old-pass' } })).rejects.toThrow()
        expect((await loginUser({ data: { identifier: GUEST.email, password: 'new-pass' } })).id).toBe(GUEST.id)
    })

    it('refuses a link used once already', async () => {
        await requestPasswordReset({ data: { identifier: GUEST.email } })
        const token = tokenSentTo(GUEST.email)
        await resetPassword({ data: { token, password: 'new-pass' } })
        await expect(resetPassword({ data: { token, password: 'other-pass' } })).rejects.toThrow(RESET_LINK_INVALID)
    })

    it("refuses a short password without spending the link", async () => {
        await requestPasswordReset({ data: { identifier: GUEST.email } })
        const token = tokenSentTo(GUEST.email)
        await expect(resetPassword({ data: { token, password: '123' } })).rejects.toThrow(/at least 6/)
        await resetPassword({ data: { token, password: 'long-enough' } })
        expect(h.db.user?.id).toBe(GUEST.id)
    })

    it('refuses a made-up token', async () => {
        await expect(resetPassword({ data: { token: 'nope', password: 'new-pass' } })).rejects.toThrow(RESET_LINK_INVALID)
        expect(h.db.user).toBeNull()
    })
})
