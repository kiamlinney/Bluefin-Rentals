// Signs-in for looking at checkout by hand (an /impeccable critique, a
// screenshot): one account per state the checkout page can open in, in the
// local test database. Checkout picks its step from the signed-in profile, not
// the URL (getInitialStep in _authed.checkout.$carId.tsx), so each step needs
// its own account.
//
//   node --experimental-strip-types --no-warnings e2e/critique-accounts.ts
//
// Then serve the site on :4173 (node --experimental-strip-types e2e/server.ts)
// and sign in at the printed checkout address. Running it again resets the
// accounts, so a step that was completed goes back to where it started.

import { createClient } from '@supabase/supabase-js'
import { E2E_ORIGIN, localSupabase } from './env.ts'
import { checkoutUrl, testTrip } from './trip.ts'

const PASSWORD = 'e2e-password-123'
const DOMAIN = 'critique.example.com'

const local = localSupabase()
if (!['127.0.0.1', 'localhost'].includes(new URL(local.url).hostname)) {
    throw new Error(`Refusing to create accounts in a non-local database: ${local.url}`)
}
const admin = createClient(local.url, local.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
})

const ADDRESS = { phone: '6125550100', address: '123 Main St', city: 'Saint Paul', state: 'MN', zip: '55102' }
const verified = () => ({ identity_verified: true, identity_verified_at: new Date().toISOString() })

// A date of birth that makes the guest 22 on the trip's start.
const youngDob = () => {
    const date = new Date()
    date.setFullYear(date.getFullYear() - 22)
    return date.toLocaleDateString('en-CA')
}

type Account = { name: string; opens: string; profile: Record<string, unknown>; blocked?: boolean }

const ACCOUNTS: Account[] = [
    { name: 'new', opens: 'step 1, driver info (blank form)', profile: {} },
    {
        name: 'named',
        opens: 'step 2, ID verification',
        profile: { full_name: 'Casey Named', date_of_birth: '1990-01-01', ...ADDRESS },
    },
    {
        name: 'verified',
        opens: 'step 3, payment',
        profile: { full_name: 'Robin Verified', date_of_birth: '1990-01-01', ...ADDRESS, ...verified() },
    },
    {
        name: 'young',
        opens: 'payment, refused: under the minimum age',
        profile: { full_name: 'Jamie Young', date_of_birth: youngDob(), ...ADDRESS, ...verified() },
    },
    {
        name: 'blocked',
        opens: 'payment, refused: blocked',
        profile: { full_name: 'Alex Blocked', date_of_birth: '1990-01-01', ...ADDRESS, ...verified() },
        blocked: true,
    },
]

const { data: existing, error: listError } = await admin.auth.admin.listUsers({ perPage: 1000 })
if (listError) throw listError

// Every profile column a step reads, blank, so an account that went through a
// step before starts it again.
const BLANK_PROFILE = {
    full_name: null, date_of_birth: null, phone: null, address: null, city: null, state: null, zip: null,
    identity_verified: false, identity_verified_at: null,
}

for (const account of ACCOUNTS) {
    const email = `${account.name}@${DOMAIN}`
    // Reset in place rather than deleted: an account that opened the payment
    // step has a pending booking, which the delete would trip over.
    let userId = existing.users.find(user => user.email === email)?.id
    if (userId) {
        const { error } = await admin.auth.admin.updateUserById(userId, { password: PASSWORD })
        if (error) throw error
    } else {
        const { data, error } = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        if (error || !data.user) throw error ?? new Error('createUser returned no user')
        userId = data.user.id
    }
    const { error: profileError } = await admin.from('profiles')
        .update({ ...BLANK_PROFILE, ...account.profile })
        .eq('id', userId)
    if (profileError) throw profileError

    await admin.from('customer_blocks').delete().eq('user_id', userId)
    if (account.blocked) {
        const { error: blockError } = await admin.from('customer_blocks').insert({
            user_id: userId,
            reason: 'Test account for looking at checkout',
        })
        if (blockError) throw blockError
    }
}

console.log(`Checkout: ${E2E_ORIGIN}${checkoutUrl('1', testTrip())}`)
console.log(`Password for every account: ${PASSWORD}`)
for (const account of ACCOUNTS) console.log(`  ${account.name}@${DOMAIN}  →  ${account.opens}`)
