// The speed check: how many rounds of requests the owners' main pages take.
//
// Not milliseconds. Those change with the wifi, the laptop and how busy
// GitHub's machines are, so a time limit either fails at random or is set so
// loose it catches nothing. A round is a set of requests that go out together;
// a page needs a second round only when a request waits for another to come
// back first. That number doesn't change with the network, and it's exactly
// what made the reservation page slow: ten requests, one after another, ten
// rounds (2026-12-09). Each round costs a full trip to the database and back.
//
// Each page's limit is the fewest rounds it can take: a second round only
// where a request really needs an earlier answer (the trip's flags need the
// trips). A change that adds a round fails here; if it's needed, raise the
// limit in the same change and say why.
//
// Runs with the smoke suite (npm run test:smoke), on every push, against the
// local database. Never against the live site: it creates accounts.

import { createClient } from '@supabase/supabase-js'
import { expect, test, type Locator, type Page, type Request } from '@playwright/test'
import { localSupabase } from './env.ts'

const local = localSupabase()
const db = createClient(local.url, local.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } })
const PASSWORD = 'e2e-password-123'

async function createAccount(name: string, isAdmin: boolean) {
    const email = `${name.toLowerCase()}-${Date.now()}@example.com`
    const { data, error } = await db.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
    if (error || !data.user) throw error ?? new Error('createUser returned no user')
    const { error: profileError } = await db.from('profiles')
        .update({ full_name: `${name} Test`, is_admin: isAdmin }).eq('id', data.user.id)
    if (profileError) throw profileError
    return { id: data.user.id, email }
}

/**
 * The rounds a set of requests took: the longest chain in which each request
 * started only after the one before it had come back.
 */
function roundsOf(requests: { start: number; end: number }[]): number {
    const sorted = [...requests].sort((a, b) => a.start - b.start)
    const depth: number[] = []
    sorted.forEach((r, i) => {
        const before = sorted.slice(0, i).filter((q, j) => q.end <= r.start && depth[j] !== undefined)
        depth[i] = 1 + Math.max(0, ...before.map(q => depth[sorted.indexOf(q)]!))
    })
    return Math.max(0, ...depth)
}

/** Records the server function requests from now until the page goes quiet. */
function recordServerFns(page: Page) {
    const seen = new Map<Request, { start: number; end: number }>()
    const onRequest = (r: Request) => {
        if (r.url().includes('/_serverFn/')) seen.set(r, { start: Date.now(), end: Infinity })
    }
    const onDone = (r: Request) => { const s = seen.get(r); if (s) s.end = Date.now() }
    page.on('request', onRequest)
    page.on('requestfinished', onDone)
    page.on('requestfailed', onDone)
    return {
        async stop() {
            // Quiet: nothing in flight and nothing new for half a second.
            await expect.poll(() => [...seen.values()].every(s => s.end !== Infinity), { timeout: 30_000 }).toBe(true)
            let count = -1
            while (count !== seen.size) { count = seen.size; await page.waitForTimeout(500) }
            page.off('request', onRequest)
            page.off('requestfinished', onDone)
            page.off('requestfailed', onDone)
            return [...seen.values()]
        },
    }
}

/**
 * Clicks the way a person does: the pointer rests on the link first. The
 * router preloads a hovered link after 50ms (`defaultPreload: 'intent'`), and
 * the click then uses that preload. Playwright's own click hovers and clicks in
 * the same instant, so the preload fired 50ms *after* the click and loaded the
 * page a second time: a round no one using the site sees, failing the check on
 * some runs and not others (2026-12-09).
 */
async function clickLikeAPerson(page: Page, link: Locator) {
    await link.hover()
    await page.waitForTimeout(150)
    await link.click()
}

async function measure(page: Page, go: () => Promise<void>, arrived: () => Promise<void>) {
    // Start from quiet, so nothing still loading from before (a preload set
    // off by where the pointer happened to rest) is counted as this page's.
    // In CI on 2026-12-09 the pointer was left over a trip card after sign-in,
    // the trip preloaded, and its second round landed in Calendar's count.
    await recordServerFns(page).stop()
    const recording = recordServerFns(page)
    await go()
    await arrived()
    const requests = await recording.stop()
    return { rounds: roundsOf(requests), count: requests.length }
}

test('the owners\' pages load in as few rounds of requests as they can', async ({ page }) => {
    const owner = await createAccount('Olive', true)
    const guest = await createAccount('Gina', false)
    // One upcoming confirmed trip, so Booked has a card and the trip page exists.
    const start = new Date(Date.now() + 10 * 24 * 3600 * 1000)
    start.setUTCHours(17, 0, 0, 0)
    const end = new Date(start.getTime() + 2 * 24 * 3600 * 1000)
    const { data: booking, error } = await db.from('bookings').insert({
        car_id: 1, user_id: guest.id, start_time: start.toISOString(), end_time: end.toISOString(),
        status: 'confirmed', total_price: 120, booking_rate: 'non-refundable', pickup_location: 'Home base',
    }).select('id').single()
    if (error || !booking) throw error ?? new Error('booking insert returned nothing')

    await page.goto('/login?redirect=/admin/trips/booked')
    await page.getByRole('tab', { name: 'Log in' }).click()
    await page.getByLabel('Email').fill(owner.email)
    await page.getByLabel('Password').fill(PASSWORD)
    await page.getByRole('button', { name: 'Log in', exact: true }).click()
    await expect(page).toHaveURL(/\/admin\/trips\/booked/)
    await expect(page.getByText('Gina Test').first()).toBeVisible()
    // The pointer is still where "Log in" was, which on some screens is over a
    // trip card, and a hovered link preloads. Park it in the corner.
    await page.mouse.move(0, 0)

    const nav = page.getByRole('navigation').first()
    const pages = [
        {
            name: 'Calendar', limit: 1,
            go: () => clickLikeAPerson(page, nav.getByRole('link', { name: 'Calendar', exact: true })),
            arrived: () => expect(page).toHaveURL(/\/admin\/calendar/),
        },
        {
            // The guest flags and insurance status need the trips first.
            // Booked was loaded at sign-in, seconds ago, and the router keeps
            // a page fresh for 5 seconds (defaultStaleTime), so wait that out
            // to measure a real load.
            name: 'Booked', limit: 2,
            go: async () => {
                await page.waitForTimeout(5_500)
                await clickLikeAPerson(page, nav.getByRole('link', { name: 'Booked', exact: true }))
            },
            arrived: () => expect(page.getByText('Gina Test').first()).toBeVisible(),
        },
        {
            // The car's prices and the guest's flags need the booking first.
            name: 'A trip', limit: 2,
            go: () => clickLikeAPerson(page, page.locator(`a[href$="/admin/reservation/${booking.id}"]`).first()),
            arrived: () => expect(page).toHaveURL(new RegExp(`/admin/reservation/${booking.id}`)),
        },
        {
            name: 'Customers', limit: 1,
            go: () => clickLikeAPerson(page, nav.getByRole('link', { name: 'Customers', exact: true })),
            arrived: () => expect(page).toHaveURL(/\/admin\/customers/),
        },
    ]

    const results: string[] = []
    for (const p of pages) {
        // The production build names each function by a hash; to see which
        // ones wait on which, open the page on the dev server, where the
        // request addresses carry the names.
        const { rounds, count } = await measure(page, p.go, p.arrived)
        results.push(`${p.name}: ${count} requests in ${rounds} round(s), limit ${p.limit}`)
        expect.soft(rounds, `${p.name}: ${count} requests took ${rounds} rounds (limit ${p.limit})`).toBeLessThanOrEqual(p.limit)
        // A page that made no requests was served from the router's cache,
        // and measured nothing.
        expect.soft(count, `${p.name} loaded from the cache, so nothing was measured`).toBeGreaterThan(0)
    }
    console.log(results.join('\n'))
})
