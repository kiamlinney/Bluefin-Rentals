// Read-only checks that the site a guest opens works: the build is served, its
// CSS and JS load, pages render without errors, and signed-out visitors get the
// sign-in form rather than a 500. Nothing here signs in or writes anything, so
// it is safe to run against the live site (npm run test:smoke:live).
//
// What it exists to catch, from things that have happened:
// - the srvx --static path: SSR answered 200 while every asset 404'd and the
//   site rendered as unstyled HTML;
// - _authed loaders throwing for signed-out visitors: a 500 behind a
//   correct-looking sign-in form.

import { expect, test, type Page } from '@playwright/test'
import { checkoutUrl, testTrip } from './trip.ts'

// A preconnect is the browser warming up a connection it might use later; when
// it fails, the browser connects normally when it does. Playwright's Linux WebKit
// (GitHub's CI machines) rejects api.stripe.com's certificate for Stripe.js's
// preconnect, "Unacceptable TLS certificate", which Safari and Chrome don't.
// A real failure to load Stripe.js shows up as its own error.
const HARMLESS_CONSOLE_ERRORS = [/^Failed to preconnect to /]

// Collects what went wrong while a page loaded: console errors, uncaught
// exceptions, and same-origin requests that failed.
function watchForErrors(page: Page) {
    const problems: string[] = []
    const origin = new URL(test.info().project.use.baseURL!).origin
    page.on('console', msg => {
        if (msg.type() !== 'error') return
        if (HARMLESS_CONSOLE_ERRORS.some(pattern => pattern.test(msg.text()))) return
        problems.push(`console: ${msg.text()}`)
    })
    page.on('pageerror', err => problems.push(`uncaught: ${err.message}`))
    page.on('response', res => {
        if (res.url().startsWith(origin) && res.status() >= 400) {
            problems.push(`${res.status()} ${res.url()}`)
        }
    })
    page.on('requestfailed', req => {
        if (req.url().startsWith(origin)) problems.push(`failed: ${req.url()}`)
    })
    return problems
}

async function open(page: Page, path: string) {
    const response = await page.goto(path)
    expect(response?.status(), `${path} status`).toBe(200)
    await page.waitForLoadState('networkidle')
}

// The stylesheet reached the page: an unstyled body has a transparent
// background and the browser's default serif.
async function expectStyled(page: Page) {
    const body = await page.evaluate(() => {
        const style = getComputedStyle(document.body)
        return { background: style.backgroundColor, font: style.fontFamily }
    })
    expect(body.background).not.toBe('rgba(0, 0, 0, 0)')
    expect(body.font).toContain('Mona Sans')
}

async function expectNoHorizontalScroll(page: Page) {
    const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
    )
    expect(overflow, 'page is wider than the screen').toBeLessThanOrEqual(0)
}

async function firstCarPath(page: Page): Promise<string> {
    await open(page, '/fleet')
    const href = await page.locator('a[href^="/fleet/"]').first().getAttribute('href')
    expect(href, 'a car on /fleet').toBeTruthy()
    return href!.split('?')[0]!
}

const PUBLIC_PAGES = ['/', '/fleet', '/faq', '/about', '/policies/terms', '/policies/cancellation']

for (const path of PUBLIC_PAGES) {
    test(`${path} loads, styled, without errors`, async ({ page }) => {
        const problems = watchForErrors(page)
        await open(page, path)
        await expectStyled(page)
        await expectNoHorizontalScroll(page)
        expect(problems).toEqual([])
    })
}

// server/start.mjs. Until 2026-12-09 the server sent no cache header at all, so
// every page load downloaded the whole bundle again (0 of 18 files reused on
// the live homepage). Pages themselves must never be cached: they're per visitor.
test('built files are cached, pages are not', async ({ request }) => {
    const home = await request.get('/')
    expect(home.headers()['cache-control'], 'the homepage').toBeUndefined()
    const html = await home.text()
    const asset = html.match(/\/assets\/[^"'\s>]+\.js/)?.[0]
    expect(asset, 'a built script on the homepage').toBeTruthy()
    const script = await request.get(asset!)
    expect(script.status()).toBe(200)
    expect(script.headers()['cache-control']).toBe('public, max-age=31536000, immutable')
    const still = await request.get('/background-poster.webp')
    expect(still.headers()['cache-control']).toBe('public, max-age=86400')
    const missing = await request.get('/assets/no-such-file.js')
    expect(missing.status()).toBe(404)
    expect(missing.headers()['cache-control'], 'a missing file').toBeUndefined()
})

test('a car page loads, styled, without errors', async ({ page }) => {
    const carPath = await firstCarPath(page)
    const problems = watchForErrors(page)
    await open(page, carPath)
    await expectStyled(page)
    await expectNoHorizontalScroll(page)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(problems).toEqual([])
})

test('the car page walks a phone through "Select dates"', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'the sticky booking bar is phone-only')
    const carPath = await firstCarPath(page)
    await open(page, carPath)
    await expect(page.getByRole('button', { name: 'Select dates' })).toBeVisible()
})

// A trip link from an email, opened by someone who isn't signed in. Every
// _authed page must answer 200 with the sign-in form, not throw in its loader.
const SIGNED_OUT_PAGES = [
    '/trips',
    '/trips/00000000-0000-4000-8000-000000000000',
    '/trips/00000000-0000-4000-8000-000000000000/receipt',
    '/profile',
]

for (const path of SIGNED_OUT_PAGES) {
    test(`${path} signed out shows the sign-in form`, async ({ page }) => {
        const problems = watchForErrors(page)
        await open(page, path)
        await expectStyled(page)
        await expect(page.getByLabel('Password')).toBeVisible()
        expect(problems).toEqual([])
    })
}

test('checkout signed out keeps the trip and asks to sign in', async ({ page }) => {
    const carPath = await firstCarPath(page)
    const carId = carPath.split('-').pop()!
    const problems = watchForErrors(page)
    await open(page, checkoutUrl(carId, testTrip()))
    await expect(page.getByRole('heading', { name: 'Almost there' })).toBeVisible()
    await expect(page.getByLabel('Password')).toBeVisible()
    // The trip is shown beside the form, not just promised.
    await expect(page.getByText('Trip total')).toBeAttached()
    expect(problems).toEqual([])
})

// The error page (src/components/ErrorPage.tsx): a link that goes nowhere is a
// 404 with "Let's head back"; a page that breaks while loading is a 500 with our
// own wording, never the raw error. Both styled, inside the site's layout.
const MISSING_PAGES = [
    '/no-such-page',
    // A car link with its id edited: used to be a 500.
    '/fleet/jeep-cherokee-2018-99999',
]

for (const path of MISSING_PAGES) {
    test(`${path} is the not-found page`, async ({ page }) => {
        const response = await page.goto(path)
        expect(response?.status()).toBe(404)
        await expectStyled(page)
        await expect(page.getByRole('heading', { name: 'Let’s head back' })).toBeVisible()
        await expect(page.getByRole('link', { name: 'Back to the homepage' })).toHaveAttribute('href', '/')
        // The solid navbar, not the homepage's see-through one: white text on
        // cream, because the root route's pathname is "/" too.
        const navBackground = await page.locator('nav').first()
            .evaluate(nav => getComputedStyle(nav).backgroundColor)
        expect(navBackground).not.toBe('rgba(0, 0, 0, 0)')
        await expectNoHorizontalScroll(page)
    })
}

test('a page that breaks shows our error page, not the raw error', async ({ page }) => {
    // Checkout with its trip deleted from the address: the search params fail
    // validation while the page loads.
    const response = await page.goto('/checkout/1')
    expect(response?.status()).toBe(500)
    await expectStyled(page)
    await expect(page.getByRole('heading', { name: 'Something went wrong on our end' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
    await expect(page.locator('pre')).toHaveCount(0)
})

// Where admin.tsx sends a signed-in guest: the same layout, our wording.
test('/403 is the owners-only page', async ({ page }) => {
    await open(page, '/403')
    await expectStyled(page)
    await expect(page.getByRole('heading', { name: 'This page is for our team' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Back to the homepage' })).toHaveAttribute('href', '/')
    await expectNoHorizontalScroll(page)
})

test('/admin sends a signed-out visitor to /login', async ({ page }) => {
    await page.goto('/admin')
    await expect(page).toHaveURL(/\/login/)
    await expect(page.getByLabel('Password')).toBeVisible()
})
