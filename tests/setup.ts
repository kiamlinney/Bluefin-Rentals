// Points the real server modules at the fakes in tests/harness.ts.
//
// What is replaced, and nothing else:
//   - Stripe            → FakeStripe   (no network, no money)
//   - Supabase clients  → FakeDb       (both the service-role and the cookie client)
//   - Gmail (sendEmail) → recorded in h.emails (h.failNextEmails makes sends fail),
//                         and saved to disk for `npm run emails` (tests/email-previews.ts)
//   - Gmail (reading)   → FakeGmail, for the Turo sync
//   - createServerFn    → calls the handler directly, so server functions are
//                         tested exactly as the browser or a direct caller sees them
//
// The code under test — db.ts, payments.server.ts, the webhook, the emails'
// queries and templates — is the real code.

import { vi } from 'vitest'
import { h, ADMIN_EMAIL, SERVER_FN } from './harness'
import { recordEmailPreview } from './email-previews'

process.env.STRIPE_SECRET_KEY = 'sk_test_fake'
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_fake'
process.env.SUPABASE_URL = 'http://fake.supabase'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-fake'
process.env.ADMIN_NOTIFICATION_EMAIL = ADMIN_EMAIL
process.env.SITE_URL = 'https://test.bluefin'

// A stand-in that always forwards to the current test's fake, because modules
// create their clients once, at import, and outlive any one test.
const live = <T extends object>(pick: () => T): T =>
    new Proxy({} as T, {
        get: (_, key) => {
            const target = pick() as any
            const value = target[key]
            return typeof value === 'function' ? value.bind(target) : value
        },
    })

vi.mock('stripe', () => {
    function Stripe() {
        return live(() => h.stripe)
    }
    return { default: Stripe }
})

vi.mock('@supabase/supabase-js', () => ({
    createClient: () => live(() => h.db),
}))

// The cookie client acts as the signed-in user, so the profiles guard trigger
// applies to its writes (tests/fakes/supabase.ts#asUser).
vi.mock('../src/lib/supabase.server', () => ({
    getSupabaseServerClient: () => live(() => h.db.asUser()),
}))

// The signer's address and browser, recorded on a signed agreement.
vi.mock('../src/lib/request-meta.server', () => ({
    requestMeta: () => ({ ip: '203.0.113.7', userAgent: 'vitest' }),
}))

vi.mock('../src/lib/email', () => ({
    sendEmail: async (msg: { to: string; subject: string; text?: string; html?: string; priority?: 'high' }) => {
        if (h.failNextEmails > 0) {
            h.failNextEmails--
            throw new Error('fake gmail: send refused')
        }
        h.emails.push({ to: msg.to, subject: msg.subject, text: msg.text, html: msg.html, priority: msg.priority })
        recordEmailPreview(msg)
    },
}))

// Only the Turo sync reads Gmail through @googleapis/gmail directly (sending is
// sendEmail, above).
vi.mock('@googleapis/gmail', () => ({
    auth: { OAuth2: class { setCredentials() {} } },
    gmail: () => live(() => h.gmail),
}))

vi.mock('@tanstack/react-start', () => ({
    createServerFn: () => {
        let validate: ((input: any) => any) | null = null
        const builder: any = {
            // A function, or a schema like auth.ts's zod objects (as TanStack accepts both).
            inputValidator(fn: ((input: any) => any) | { parse: (input: any) => any }) {
                validate = typeof fn === 'function' ? fn : input => fn.parse(input)
                return builder
            },
            middleware() {
                return builder
            },
            handler(fn: (ctx: { data: any }) => any) {
                // async, so a refused input rejects the way a real server function call does.
                const call = async (arg?: { data?: any }) => fn({ data: validate ? validate(arg?.data) : arg?.data })
                // Marked so tests/server-fn-access.test.ts can find every server function.
                return Object.assign(call, { [SERVER_FN]: true })
            },
        }
        return builder
    },
}))
