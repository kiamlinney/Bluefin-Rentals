// Who may drive: the minimum age, checked on the server.
//
// The rule itself is pure (src/lib/additional-drivers.ts#ageRefusal) so the
// checkout form can say the same thing before a round trip. This is the check
// that counts.
//
// Called where something new starts (checkout, adding or accepting a driver),
// never on a confirmation path or a pay link: a trip that has been paid for is
// settled by the owners, not refused after the money moved.
//
// Server-only (.server.ts), for the same bundling reason as access.server.ts.

import type { SupabaseClient } from '@supabase/supabase-js'
import { ageRefusal } from './additional-drivers.ts'

type AdminClient = SupabaseClient<any, any, any>

/** Thrown by assertMeetsMinimumAge. The message is the one the guest sees. */
export class UnderMinimumAgeError extends Error {}

/**
 * The date of birth to judge someone by: the one on their verified licence when
 * we kept it (customer_identities.dob, read with the restricted key inside
 * Stripe's 48 hours), otherwise the one they typed into their profile. A typed
 * date can be wrong; the licence check at pickup is the backstop for those.
 */
export async function dateOfBirthFor(admin: AdminClient, userId: string): Promise<string | null> {
    const [identity, profile] = await Promise.all([
        admin.from('customer_identities').select('dob').eq('user_id', userId).maybeSingle(),
        admin.from('profiles').select('date_of_birth').eq('id', userId).maybeSingle(),
    ])
    // Fails closed, like the block check: an unreadable profile isn't a pass.
    if (identity.error) throw new Error(`Couldn't check your age: ${identity.error.message}`)
    if (profile.error) throw new Error(`Couldn't check your age: ${profile.error.message}`)

    const verified = (identity.data?.dob ?? '').trim()
    if (verified) return verified
    const typed = (profile.data?.date_of_birth ?? '').trim()
    return typed || null
}

/** Refuses anyone under MIN_DRIVER_AGE_YEARS on the day the trip starts. */
export async function assertMeetsMinimumAge(admin: AdminClient, userId: string, tripStart: string | Date): Promise<void> {
    const refusal = ageRefusal(await dateOfBirthFor(admin, userId), tripStart, 'you')
    if (refusal) throw new UnderMinimumAgeError(refusal)
}
