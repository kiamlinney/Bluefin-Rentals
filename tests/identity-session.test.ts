// Starting ID verification as an ordinary guest.
//
// The page that Stripe returns the guest to finds their verification by the
// session id stored on their profile (IdentityStep → finalizeIdentitySession).
// That column is guarded: profiles_guard_server_columns refuses a non-admin's
// own change to it. createIdentitySession used to write it with the guest's
// own client and ignore the error, so for every guest (but never for an
// admin, which is who rehearsed it) the id was never stored, and coming back
// from Stripe said "Verification session not found" (found 2026-10-28).

import { describe, expect, it } from 'vitest'
import { h, signIn } from './harness'
import { world, GUEST, ADMIN } from './fixtures'
import { createIdentitySession, finalizeIdentitySession, saveDriverInfo } from '../src/lib/db'

const NOW = '2026-10-28T17:00:00Z'
const RETURN = 'https://test.bluefin/checkout/5?verificationReturn=true'
const profile = (id: string) => h.db.rows('profiles').find(p => p.id === id)!

describe('createIdentitySession', () => {
    it("stores the session on a guest's profile, though the guest can't write that column", async () => {
        world(NOW)
        signIn(GUEST)
        const { sessionId } = await createIdentitySession({ data: { returnUrl: RETURN } })
        expect(profile(GUEST).stripe_identity_session_id).toBe(sessionId)
    })

    it('lets the guest finish once Stripe has verified it', async () => {
        world(NOW)
        signIn(GUEST)
        const { sessionId } = await createIdentitySession({ data: { returnUrl: RETURN } })
        h.stripe.identitySessions.get(sessionId)!.status = 'verified'

        const stored = profile(GUEST).stripe_identity_session_id
        const result = await finalizeIdentitySession({ data: { sessionId: stored } })
        expect(result).toMatchObject({ verified: true })
        expect(profile(GUEST).identity_verified).toBe(true)
    })

    it('resumes an unfinished session instead of starting another', async () => {
        world(NOW)
        signIn(GUEST)
        const first = await createIdentitySession({ data: { returnUrl: RETURN } })
        const again = await createIdentitySession({ data: { returnUrl: RETURN } })
        expect(again.sessionId).toBe(first.sessionId)
        expect(h.stripe.identityCreated).toHaveLength(1)
    })

    it('works for an admin as it always did', async () => {
        world(NOW)
        signIn(ADMIN)
        const { sessionId } = await createIdentitySession({ data: { returnUrl: RETURN } })
        expect(profile(ADMIN).stripe_identity_session_id).toBe(sessionId)
    })
})

describe('the profiles guard, as the fake models it', () => {
    it("refuses a guest's own write to a server-managed column", async () => {
        world(NOW)
        signIn(GUEST)
        const { getSupabaseServerClient } = await import('../src/lib/supabase.server')
        const { error } = await getSupabaseServerClient()
            .from('profiles').update({ identity_verified: true }).eq('id', GUEST)
        expect(error?.message).toMatch(/server-managed/)
        expect(profile(GUEST).identity_verified).not.toBe(true)
    })

    it('still lets a guest save their own details', async () => {
        world(NOW)
        signIn(GUEST)
        await saveDriverInfo({ data: {
            fullName: 'Gina Guest', dateOfBirth: '1990-04-02', email: 'gina@test.bluefin', phone: '6125550100',
            address: '1 Main St', city: 'Saint Paul', state: 'MN', zip: '55102',
        } })
        expect(profile(GUEST).address).toBe('1 Main St')
    })
})
