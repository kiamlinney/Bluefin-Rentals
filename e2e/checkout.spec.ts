// A real checkout, start to finish, in a real browser: car page → Continue →
// sign in at checkout → add an extra → pay in the e2e Stripe sandbox. Then the
// booking row and the PaymentIntent are read back and compared with what the
// page showed.
//
// Each step guards a bug that once shipped and that no Vitest suite can see,
// because it lives in the browser:
// - signing in at checkout must keep the trip in the URL (an absolute redirect
//   once sent sign-ups to /fleet and lost it);
// - a verified guest must land on the payment step, not step 1 (CheckoutFlow's
//   `key` remount);
// - the total on the button must follow the extras, and Stripe must charge that
//   total (initKey: leave an amount input out and Stripe charges the previous
//   total while the page shows the new one);
// - changing an extra after typing the card must keep the card and the ticked
//   terms box (the intent's amount is updated in place, not rebuilt).
//
// Needs the local database (npx supabase start --workdir e2e) and `.env.e2e`
// with the e2e sandbox's keys. Local only for now, not in CI.

import { execFileSync } from 'node:child_process'
import { createClient } from '@supabase/supabase-js'
import { expect, test, type Frame, type Locator, type Page } from '@playwright/test'
import Stripe from 'stripe'
import { e2eStripe, localSupabase, ROOT } from './env.ts'
import { carPageUrl, testTrip } from './trip.ts'

const CAR_PATH = '/fleet/2013-honda-civic-1' // seeded in e2e/supabase/seed.sql
const PASSWORD = 'e2e-password-123'

const stripeKeys = e2eStripe()
const local = localSupabase()
const admin = createClient(local.url, local.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
})
const stripe = new Stripe(stripeKeys.secretKey)

// Two Stripe round trips (the extra re-creates the PaymentIntent) plus 3D Secure.
test.describe.configure({ timeout: 150_000 })

test.beforeAll(() => {
    if (!stripeKeys.real) {
        throw new Error(
            'The checkout test needs the e2e Stripe sandbox. Put E2E_STRIPE_SECRET_KEY and ' +
            'E2E_STRIPE_PUBLISHABLE_KEY in .env.e2e (see .env.e2e.example).',
        )
    }
    // A clean database every run, so earlier runs' bookings don't hold the car.
    execFileSync('npx', ['supabase', 'db', 'reset', '--local', '--workdir', 'e2e'], {
        cwd: ROOT,
        stdio: 'ignore',
    })
})

// A guest who has already verified their licence, as if Stripe Identity had
// come back verified. The guard trigger lets the service role set that.
async function createVerifiedGuest(): Promise<string> {
    const email = `guest-${Date.now()}@example.com`
    const { data, error } = await admin.auth.admin.createUser({
        email,
        password: PASSWORD,
        email_confirm: true,
    })
    if (error || !data.user) throw error ?? new Error('createUser returned no user')
    const { error: profileError } = await admin.from('profiles').update({
        full_name: 'Test Guest',
        phone: '6125550100',
        date_of_birth: '1990-01-01',
        identity_verified: true,
        identity_verified_at: new Date().toISOString(),
    }).eq('id', data.user.id)
    if (profileError) throw profileError
    return email
}

function dollars(text: string | null): number {
    const match = text?.match(/\$([\d,]+\.\d{2})/)
    if (!match) throw new Error(`No dollar amount in ${JSON.stringify(text)}`)
    return Number(match[1]!.replace(/,/g, ''))
}

const bookButton = (page: Page) => page.getByRole('button', { name: /^Book trip · \$/ })
const refuelExtra = (page: Page) => page.getByRole('checkbox', { name: /Prepaid refuel/ })

// Stripe renders into several iframes, some sharing a title and some hidden,
// and their names and nesting change between releases. So frames are found by
// what's inside them rather than by attributes.
async function findFrame(
    page: Page,
    has: (frame: Frame) => Locator,
    what: string,
    timeout = 20_000,
): Promise<Frame> {
    let found: Frame | undefined
    await expect.poll(async () => {
        for (const frame of page.frames()) {
            const target = has(frame)
            if (await target.count() && await target.first().isVisible()) {
                found = frame
                return true
            }
        }
        return false
    }, { timeout, message: what }).toBe(true)
    return found!
}

// Stripe's payment form: the card fields, or the collapsed "Card" row that
// opens them.
const paymentFrame = (page: Page) =>
    findFrame(
        page,
        frame => frame.getByPlaceholder('1234 1234 1234 1234')
            .or(frame.getByRole('button', { name: 'Card', exact: true })),
        "Stripe's payment form",
    )

// The payment form with the card fields showing.
async function openCardForm(page: Page): Promise<Frame> {
    const form = await paymentFrame(page)
    const cardNumber = form.getByPlaceholder('1234 1234 1234 1234')
    // Give the fields a moment to draw before deciding: clicking Card while it
    // is already opening would close it again.
    try {
        await cardNumber.waitFor({ state: 'visible', timeout: 5_000 })
    } catch {
        await form.getByRole('button', { name: 'Card', exact: true }).click()
        await cardNumber.waitFor({ state: 'visible' })
    }
    return form
}

// The PaymentIntent for the current selection has arrived: the extras are
// clickable again (ExtrasSection is disabled while createCheckoutSession runs)
// and Stripe's payment form is showing. The Book button stays disabled until
// the terms box is ticked, so it can't be the signal.
async function paymentReady(page: Page) {
    await expect(refuelExtra(page)).toBeEnabled({ timeout: 20_000 })
    await paymentFrame(page)
}

async function bookTotal(page: Page): Promise<number> {
    return dollars(await bookButton(page).textContent())
}

// Cards only. Stripe adds Link to a card-only intent by itself, and Link brings
// a "Bank" option; paymentElementOptions turns Link off. The e2e sandbox keeps
// Link switched on in its Dashboard, so this fails if the code stops doing so.
async function expectCardsOnly(page: Page) {
    const form = await openCardForm(page)
    await expect(form.getByRole('button', { name: /Bank/ })).toHaveCount(0)
    await expect(form.getByText(/\bLink\b/)).toHaveCount(0)
}

async function fillCard(page: Page, number: string) {
    const form = await openCardForm(page)
    await form.getByPlaceholder('1234 1234 1234 1234').fill(number)
    await form.getByPlaceholder('MM / YY').fill('12 / 34')
    await form.getByPlaceholder('CVC').fill('123')
    const zip = form.getByPlaceholder('12345')
    if (await zip.isVisible()) await zip.fill('55101')
}

// Stripe's 3D Secure test page sits a few iframes deep.
async function complete3ds(page: Page) {
    const challenge = await findFrame(
        page, frame => frame.getByRole('button', { name: /complete/i }), '3D Secure challenge', 30_000,
    )
    // Pressed again until the challenge goes. On 2026-10-26 an immediate press
    // was ignored on every run and the checkout waited for good, while a press
    // after a 3-second pause went through.
    const complete = challenge.getByRole('button', { name: /complete/i }).first()
    await expect(async () => {
        if (await complete.isVisible()) await complete.click({ timeout: 2_000 })
        await expect(complete).toBeHidden({ timeout: 3_000 })
    }).toPass({ timeout: 30_000 })
}

async function checkout(page: Page, card: string, opts: { threeDs?: boolean } = {}) {
    // Browser errors and warnings in the run's output, Stripe.js's included:
    // the first place to look when a step here times out.
    page.on('console', msg => {
        if (msg.type() === 'error' || msg.type() === 'warning') console.log(`[browser] ${msg.text()}`)
    })
    const email = await createVerifiedGuest()
    const trip = testTrip(opts.threeDs ? 21 : 14)

    // The car page with the trip filled in, as /fleet links to it.
    await page.goto(carPageUrl(CAR_PATH, trip))
    const carTotal = dollars(
        await page.getByText('total with tax').locator('xpath=preceding-sibling::span').textContent(),
    )
    await page.getByRole('button', { name: 'Continue', exact: true }).click()

    // Signed out: the checkout asks for an account and keeps the trip.
    await expect(page.getByRole('heading', { name: 'Almost there' })).toBeVisible()
    await page.getByRole('tab', { name: 'Log in' }).click()
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Password').fill(PASSWORD)
    await page.getByRole('button', { name: 'Log in', exact: true }).click()

    // Verified already, so straight to payment, with the trip still in the URL.
    await expect(bookButton(page)).toBeVisible({ timeout: 20_000 })
    expect(new URL(page.url()).searchParams.get('startDate')).toBe(trip.start)
    expect(new URL(page.url()).searchParams.get('endDate')).toBe(trip.end)
    await paymentReady(page)
    expect(await bookTotal(page), 'checkout total = car page total').toBe(carTotal)

    // The card goes in first, and the terms box is ticked, before the guest
    // changes their mind about an extra.
    await expectCardsOnly(page)
    await fillCard(page, card)
    const terms = page.getByRole('checkbox', { name: /I agree to the terms of service/ })
    await terms.check()

    // An extra moves the total. The PaymentIntent's amount changes in place, so
    // the card form isn't rebuilt: the card typed above and the ticked box both
    // survive (before 2026-10-26 the form remounted and wiped them).
    const before = await bookTotal(page)
    // The input itself is sr-only; a guest clicks the row around it. Scrolled
    // to first, as a guest scrolls up to it: clicked straight from the bottom
    // of the page (after ticking the terms box), no event reached the page and
    // focus ended up inside Stripe's card iframe, so the row never got it.
    const refuelRow = page.locator('label').filter({ has: refuelExtra(page) })
    await refuelRow.scrollIntoViewIfNeeded()
    await refuelRow.click()
    await expect(refuelExtra(page)).toBeChecked()
    await expect.poll(() => bookTotal(page), { message: 'total after adding an extra' })
        .toBeGreaterThan(before)
    await paymentReady(page)
    const withRefuel = await bookTotal(page)

    // Off and on again, as a guest comparing prices does. The second "on" is the
    // same change as the first, so it must still reach Stripe: until 2026-12-02
    // it reused the first update's idempotency key, Stripe replayed the old answer,
    // and the intent stayed at the no-refuel amount (rehearsal Test 21).
    await refuelRow.click()
    await expect(refuelExtra(page)).not.toBeChecked()
    await expect.poll(() => bookTotal(page), { message: 'total after removing the extra' }).toBe(before)
    await paymentReady(page)
    await refuelRow.click()
    await expect(refuelExtra(page)).toBeChecked()
    await expect.poll(() => bookTotal(page), { message: 'total after adding it again' }).toBe(withRefuel)
    await paymentReady(page)
    const shown = await bookTotal(page)

    const form = await paymentFrame(page)
    await expect(form.getByPlaceholder('1234 1234 1234 1234'), 'the card survives an extra').not.toHaveValue('')
    await expect(terms, 'consent survives an extra').toBeChecked()
    await expect(bookButton(page)).toBeEnabled()
    await bookButton(page).click()
    if (opts.threeDs) await complete3ds(page)

    // The trip page takes ?booked=1 back off the address once it has shown it.
    await page.waitForURL(/\/trips\/[0-9a-f-]{36}/, { timeout: 60_000 })
    const bookingId = new URL(page.url()).pathname.split('/')[2]!

    // What was stored and what Stripe took both match the button.
    await expect.poll(async () => {
        const { data } = await admin.from('bookings').select('status').eq('id', bookingId).single()
        return data?.status
    }, { message: 'booking confirmed', timeout: 30_000 }).toBe('confirmed')

    const { data: booking } = await admin
        .from('bookings')
        .select('stripe_payment_intent_id, price_quote')
        .eq('id', bookingId)
        .single()
    const quote = booking!.price_quote as { total: number; extras?: { id: string }[] }
    expect(quote.extras?.map(extra => extra.id)).toEqual(['prepaid-refuel'])
    expect(quote.total).toBe(shown)

    const intent = await stripe.paymentIntents.retrieve(booking!.stripe_payment_intent_id!)
    expect(intent.status).toBe('succeeded')
    expect(intent.amount, 'Stripe charged the total on the button').toBe(Math.round(shown * 100))
}

test('a verified guest books and pays, and Stripe charges the total shown', async ({ page }) => {
    await checkout(page, '4242424242424242')
})

test('a card that asks for 3D Secure books the same way', async ({ page }) => {
    await checkout(page, '4000002760003184', { threeDs: true })
})
