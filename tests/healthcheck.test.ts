// The scheduled jobs report to healthchecks.io (src/lib/healthcheck.server.ts),
// so a broken job alerts us without going through our own Gmail. Written after
// the Gmail token was revoked on 2026-11-30 and the Turo sync failed unnoticed.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from './harness'
import { world } from './fixtures'
import { pingHealthcheck, turoSyncFailureReason } from '../src/lib/healthcheck.server'
import { Route as TuroCron } from '../src/routes/api/cron/sync-turo'
import { Route as PaymentsCron } from '../src/routes/api/cron/payments'

const NOW = '2026-12-01T17:00:00Z'
const SECRET = 'cron-secret-test'
const TURO_CHECK = 'https://hc-ping.com/turo-check'
const SWEEP_CHECK = 'https://hc-ping.com/sweep-check'

let fetchMock: ReturnType<typeof vi.fn>
const pings = () => fetchMock.mock.calls.map(([url, init]) => ({ url: String(url), body: String(init?.body ?? '') }))

async function cron(route: unknown, path: string) {
    const post = (route as any).options.server.handlers.POST
    const request = new Request(`https://test.bluefin${path}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${SECRET}` },
    })
    return post({ request }) as Promise<Response>
}

/** Gmail refusing the token, as Google does once the password has changed. */
function revokeGmail() {
    h.gmail.users.messages.list = async () => {
        throw new Error('invalid_grant')
    }
}

beforeEach(() => {
    world(NOW)
    fetchMock = vi.fn(async () => new Response('OK'))
    vi.stubGlobal('fetch', fetchMock)
    process.env.CRON_SECRET = SECRET
    process.env.HEALTHCHECK_TURO_SYNC_URL = TURO_CHECK
    process.env.HEALTHCHECK_PAYMENTS_SWEEP_URL = SWEEP_CHECK
})

afterEach(() => {
    vi.unstubAllGlobals()
    delete process.env.CRON_SECRET
    delete process.env.HEALTHCHECK_TURO_SYNC_URL
    delete process.env.HEALTHCHECK_PAYMENTS_SWEEP_URL
})

describe('the Turo sync reports to its check', () => {
    it('pings success after a run that worked', async () => {
        const res = await cron(TuroCron, '/api/cron/sync-turo')

        expect(res.status).toBe(200)
        expect(pings()).toEqual([{ url: TURO_CHECK, body: '' }])
    })

    it('pings failure with what to do when Gmail access is revoked', async () => {
        revokeGmail()

        const res = await cron(TuroCron, '/api/cron/sync-turo')

        expect(res.status).toBe(500)
        expect(pings()).toHaveLength(1)
        expect(pings()[0].url).toBe(`${TURO_CHECK}/fail`)
        expect(pings()[0].body).toContain('GMAIL_REFRESH_TOKEN')
        expect(pings()[0].body).toContain('gmail-refresh-token.mjs')
    })

    it("doesn't ping an unauthorised call", async () => {
        const post = (TuroCron as any).options.server.handlers.POST
        const res = await post({ request: new Request('https://test.bluefin/api/cron/sync-turo', { method: 'POST' }) })

        expect(res.status).toBe(401)
        expect(pings()).toEqual([])
    })

    it("doesn't ping at all without a check URL (a laptop)", async () => {
        delete process.env.HEALTHCHECK_TURO_SYNC_URL
        revokeGmail()

        await cron(TuroCron, '/api/cron/sync-turo')

        expect(pings()).toEqual([])
    })

    it('still answers when healthchecks.io is unreachable', async () => {
        fetchMock.mockRejectedValue(new Error('network down'))

        const res = await cron(TuroCron, '/api/cron/sync-turo')

        expect(res.status).toBe(200)
    })

    // 2026-12-03: about one run in six failed with a bare "Could not load cars",
    // because the code dropped Supabase's error. The cause has to reach the
    // stored response (net._http_response), and must not reach healthchecks.io.
    it("keeps the database's own error when a read fails, out of the ping", async () => {
        const realFrom = h.db.from.bind(h.db)
        const failedRead = { data: null, error: { message: 'TypeError: fetch failed', details: 'ECONNRESET', hint: '', code: '' } }
        vi.spyOn(h.db, 'from').mockImplementation(((table: string) =>
            table === 'cars'
                ? { select: () => Promise.resolve(failedRead) }
                : realFrom(table)) as any)

        const res = await cron(TuroCron, '/api/cron/sync-turo')
        const body = await res.text()

        expect(res.status).toBe(500)
        expect(body).toBe('Turo sync failed: Could not load cars: TypeError: fetch failed | ECONNRESET')
        expect(pings()).toHaveLength(1)
        expect(pings()[0].url).toBe(`${TURO_CHECK}/fail`)
        expect(pings()[0].body).not.toContain('ECONNRESET')
    })
})

describe('the payments sweep reports to its own check', () => {
    it('pings success after a clean sweep', async () => {
        const res = await cron(PaymentsCron, '/api/cron/payments')

        expect(res.status).toBe(200)
        expect(pings()).toEqual([{ url: SWEEP_CHECK, body: '' }])
    })

    it('pings failure when the sweep finished with errors, without the details', async () => {
        h.db.from = () => {
            throw new Error('booking 7f3c… could not be read')
        }

        const res = await cron(PaymentsCron, '/api/cron/payments')

        expect(res.status).toBe(200)
        expect(pings()).toHaveLength(1)
        expect(pings()[0].url).toBe(`${SWEEP_CHECK}/fail`)
        expect(pings()[0].body).toMatch(/finished with \d+ error/)
        expect(pings()[0].body).not.toContain('7f3c')
    })
})

describe('pingHealthcheck', () => {
    it('adds /fail once, even when the URL ends in a slash', async () => {
        await pingHealthcheck(`${TURO_CHECK}/`, { ok: false, reason: 'x' })

        expect(pings()[0].url).toBe(`${TURO_CHECK}/fail`)
    })

    it('never sends the raw error of an unknown failure', () => {
        const reason = turoSyncFailureReason('duplicate key value violates unique constraint (turo_trip_id)=(62239424)')

        expect(reason).not.toContain('62239424')
        expect(reason).toContain("Railway's logs")
    })
})
