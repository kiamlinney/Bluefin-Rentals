// The CRM says everything about a customer (Liam, 2026-12-08: "The CRM should
// say everything about a customer and be extensive"). Until then it had no
// insurance, no rental agreements and no trips they drove on, though all three
// were in the database.
//
// So every table that records something about a person, by a `user_id` or
// `signer_user_id` column, must be read by the CRM (src/lib/crm.ts), or be
// listed below with the reason it isn't. A new table of customer data fails
// here until it has a place on /admin/customers/$userId.

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const ROOT = new URL('..', import.meta.url).pathname
const TYPES = readFileSync(`${ROOT}src/lib/database.types.ts`, 'utf8')
const CRM = readFileSync(`${ROOT}src/lib/crm.ts`, 'utf8')

const NOT_CUSTOMER_DATA: Record<string, string> = {
    login_usernames: "the owners' own sign-in names, never a customer's",
}

/** Public tables whose Row has a column naming the person it's about. */
function tablesAboutAPerson(): string[] {
    const tables = TYPES.slice(TYPES.indexOf('Tables: {'), TYPES.indexOf('Views: {'))
    const found: string[] = []
    for (const m of tables.matchAll(/\n {6}([a-z_]+): \{\n {8}Row: \{([\s\S]*?)\n {8}\}/g)) {
        if (/\n {10}(user_id|signer_user_id):/.test(m[2])) found.push(m[1])
    }
    return found
}

describe('the CRM', () => {
    it('reads every table that records something about a customer', () => {
        const tables = tablesAboutAPerson()
        // The parse itself works: these are known to hold a user id.
        expect(tables).toEqual(expect.arrayContaining(['bookings', 'customer_insurance', 'rental_agreements', 'booking_additional_drivers']))
        const missing = tables.filter(t => !NOT_CUSTOMER_DATA[t] && !CRM.includes(`from('${t}')`))
        expect(missing).toEqual([])
    })
})
