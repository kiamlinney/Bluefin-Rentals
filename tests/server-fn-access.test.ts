// The security sweep: who may call each of the site's server functions and API
// routes, written down, and checked by calling every one of them.
//
// A server function is reachable by anyone who can send a request: the browser
// calls them by URL, so a page that never shows a button doesn't stop a direct
// call. Each one has to check the caller itself (CLAUDE.md, "Auth &
// authorization layers"). Until this sweep nothing checked that it did:
// `inspectTuroEmail` let anyone read the business inbox until 2026-10-07.
//
// So every server function must appear in ACCESS below, saying who may call it:
//
//   anyone     no sign-in needed. Needs a reason, because it's the exception.
//   signed-in  any signed-in account, about its own things. Refuses a signed-out caller.
//   renter     the guest whose trip (or photo, driver) it is, or an owner.
//              Refuses a signed-out caller and any other guest.
//   own        only the person it belongs to (their review, their identity
//              check); owners are refused too. Some of these answer "not
//              found" rather than "not authorized", so as not to say whether
//              someone else's exists: `says` lists that wording.
//   driver     the account that accepted a driver invite. Refuses a signed-out
//              caller and any other account.
//   owner      owners only. Refuses a signed-out caller and every guest.
//
// For each, the test calls the real function as each kind of caller, against
// the fake database, and checks the refusals happen. It also checks the right
// caller is NOT refused, which proves the refusal came from the access check
// and not from a missing row or a bad input.
//
// A new server function fails this test until it's added here. That's the
// point: someone has to decide who may call it.

import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { h, signIn, SERVER_FN } from './harness'
import { world, paidTrip, depositHold, GUEST, OTHER_GUEST, ADMIN, CAR } from './fixtures'
import { hashInviteToken } from '../src/lib/driver-invites.server'

type Who = 'anyone' | 'signed-in' | 'renter' | 'own' | 'driver' | 'owner'
type Ids = { booking: string; charge: string; driver: string; media: string; review: string; turo: string; identity: string }
type Entry = { who: Who; why?: string; input?: (ids: Ids) => unknown; says?: RegExp }

const anyone = (why: string): Entry => ({ who: 'anyone', why })
const signedIn = (input?: Entry['input']): Entry => ({ who: 'signed-in', input })
const renter = (input?: Entry['input']): Entry => ({ who: 'renter', input })
const own = (input: Entry['input'], says?: RegExp): Entry => ({ who: 'own', input, says })
const driver = (input?: Entry['input']): Entry => ({ who: 'driver', input })
const owner = (input?: Entry['input']): Entry => ({ who: 'owner', input })

const TOKEN = 'invite-token-for-the-sweep'

// Keyed "file#function". The input is what a real caller would send; without
// one, the function gets the trip's booking id.
const ACCESS: Record<string, Entry> = {
    // ── Signing in ──────────────────────────────────────────────────────────
    'auth.ts#getUser': anyone('Says who is signed in; nobody, when nobody is.'),
    'auth.ts#getUserWithProfile': anyone('Says who is signed in; nobody, when nobody is.'),
    'auth.ts#loginUser': anyone('Signing in.'),
    'auth.ts#signUpUser': anyone('Creating an account.'),
    'auth.ts#requestPasswordReset': anyone('"Forgot password" sends a link to the account\'s own email.'),
    'auth.ts#resetPassword': anyone('Works only inside the session the emailed link opened.'),
    'auth.ts#logoutUser': anyone('Signs out whoever calls it.'),
    'contact.ts#submitContactMessage': anyone('The contact form.'),

    // ── The public site ─────────────────────────────────────────────────────
    'db.ts#getCars': anyone('The fleet page: listed cars only.'),
    'db.ts#getCarById': anyone('A car page.'),
    'db.ts#getFeaturedCars': anyone('The homepage.'),
    'db.ts#getBookedDates': anyone('A car page\'s calendar: which days are taken, not by whom.'),
    'db.ts#getCarPriceOverrides': anyone('A car page\'s day prices.'),
    'db.ts#getDeliveryPickup': anyone('Prices a delivery address on the car page, before signing in.'),
    'db.ts#getAvailableCars': anyone('Fleet search.'),
    'db.ts#searchFleet': anyone('Fleet search.'),
    'db.ts#getReviews': anyone('The public reviews.'),
    'db.ts#getReviewableTrips': anyone('Empty when signed out; otherwise only the caller\'s own completed trips.'),
    'geocode.ts#searchAddresses': anyone('Address suggestions while typing a delivery address.'),
    'pricing-rules.ts#getPricingRules': anyone('Every car page prices days with these.'),

    // ── A signed-in guest's own account ─────────────────────────────────────
    'db.ts#createCheckoutSession': signedIn(() => ({ carId: String(CAR) })),
    'db.ts#getCheckoutEligibility': signedIn(() => ({ startTime: '2026-12-20T17:00:00Z' })),
    'db.ts#getProfile': signedIn(),
    'db.ts#saveDriverInfo': signedIn(() => ({ fullName: 'Gina Guest' })),
    'db.ts#createIdentitySession': signedIn(() => ({ returnUrl: '/trips' })),
    'db.ts#getUserBookings': signedIn(),
    // The invite link's token is the key: whoever holds it may accept it.
    'db.ts#getDriverInvite': signedIn(() => TOKEN),
    'db.ts#acceptDriverInvite': signedIn(() => ({ token: TOKEN })),

    // ── A guest's own trip (or an owner) ────────────────────────────────────
    'db.ts#checkCheckoutStillBookable': renter(),
    'db.ts#confirmBooking': renter(ids => ({ bookingId: ids.booking, paymentIntentId: 'pi_none' })),
    'db.ts#cancelBooking': renter(ids => ({ bookingId: ids.booking })),
    'db.ts#previewCancellation': renter(ids => ({ bookingId: ids.booking })),
    'db.ts#getBookingById': renter(),
    'db.ts#getTripForGuest': renter(),
    'db.ts#getUserProfile': renter(() => GUEST),
    'db.ts#getTripMedia': renter(),
    'db.ts#createTripMediaUploadUrls': renter(ids => ({ bookingId: ids.booking, files: [] })),
    'db.ts#recordTripMedia': renter(ids => ({ bookingId: ids.booking, items: [] })),
    'db.ts#updateTripMediaCaption': renter(ids => ({ mediaId: ids.media, caption: 'Front bumper' })),
    'db.ts#deleteTripMedia': renter(ids => ids.media),
    'db.ts#getBookingReview': renter(),
    'db.ts#getAdditionalDrivers': renter(),
    'db.ts#addAdditionalDriver': renter(ids => ({ bookingId: ids.booking, fullName: 'Sam Second', email: 'sam@test.bluefin', dateOfBirth: '1990-01-01' })),
    'db.ts#resendDriverInvite': renter(ids => ({ driverId: ids.driver })),
    'db.ts#removeAdditionalDriver': renter(ids => ({ driverId: ids.driver })),
    'db.ts#requestTripExtras': renter(ids => ({ bookingId: ids.booking, extraIds: [] })),
    'db.ts#getTripExtras': renter(),
    'db.ts#getTripLockboxCode': renter(),
    'inspections.ts#getPickupRecord': renter(),
    'payments.ts#getTripPayments': renter(),
    'payments.ts#quoteTripExtension': renter(ids => ({ bookingId: ids.booking, newEndDate: '2026-12-13', newEndTime: '11:00' })),
    'payments.ts#requestTripExtension': renter(ids => ({ bookingId: ids.booking, newEndDate: '2026-12-13', newEndTime: '11:00' })),
    'payments.ts#getChargePayLink': renter(ids => ({ bookingId: ids.booking, chargeId: ids.charge })),
    'payments.ts#finishChargePayment': renter(ids => ({ bookingId: ids.booking, chargeId: ids.charge })),
    'payments.ts#startTripCardUpdate': renter(),
    'payments.ts#finishTripCardUpdate': renter(ids => ({ bookingId: ids.booking, setupIntentId: 'seti_none' })),
    'trip-documents.ts#getTripRequirements': renter(),
    'trip-documents.ts#createInsuranceUploadUrls': renter(ids => ({ bookingId: ids.booking, files: [{ ext: 'jpg' }] })),
    'trip-documents.ts#submitInsurance': renter(ids => ({ bookingId: ids.booking, paths: [] })),
    'trip-documents.ts#reuseInsurance': renter(ids => ({ bookingId: ids.booking, insuranceId: 'none' })),
    'trip-documents.ts#previewRentalAgreement': renter(),
    'trip-documents.ts#signRentalAgreement': renter(ids => ({ bookingId: ids.booking, name: 'Gina Guest', signature: '', consent: true })),

    // ── Only the person it belongs to ───────────────────────────────────────
    // Owners remove a review with adminRemoveReview instead.
    'db.ts#createReview': own(ids => ({ bookingId: ids.booking, rating: 5, body: 'Great car' }), /^Trip not found$/),
    'db.ts#updateReview': own(ids => ({ reviewId: ids.review, rating: 4, body: 'Good car' }), /^Review not found$/),
    'db.ts#deleteMyReview': own(ids => ids.review, /^Review not found$/),
    'db.ts#finalizeIdentitySession': own(ids => ({ sessionId: ids.identity })),

    // ── An invited driver ───────────────────────────────────────────────────
    'trip-documents.ts#getDriverAgreement': driver(() => TOKEN),
    'trip-documents.ts#previewDriverAgreement': driver(() => TOKEN),
    'trip-documents.ts#signDriverAgreement': driver(() => ({ token: TOKEN, name: 'Dana Driver', signature: '', consent: true })),

    // ── Owners only ─────────────────────────────────────────────────────────
    'crm.ts#listCustomers': owner(),
    'crm.ts#getCustomer': owner(() => GUEST),
    'crm.ts#getCustomerFlags': owner(() => [GUEST]),
    'crm.ts#addCustomerNote': owner(),
    'crm.ts#deleteCustomerNote': owner(),
    'crm.ts#setCustomerTags': owner(),
    'crm.ts#blockCustomer': owner(),
    'crm.ts#unblockCustomer': owner(),
    'crm.ts#getCustomerIdentityImages': owner(),
    'crm.ts#refreshCustomerIdentity': owner(),
    'crm.ts#setCustomerLicenseNumber': owner(),
    'db.ts#getAdminCars': owner(),
    'db.ts#sendTestBookingEmail': owner(),
    'db.ts#getConfirmedBookings': owner(),
    'db.ts#getTuroBookings': owner(() => ({ startDate: '2026-12-01', endDate: '2027-01-01' })),
    'db.ts#getPastBookings': owner(),
    'db.ts#getPriceOverrides': owner(),
    'db.ts#upsertPriceOverrides': owner(),
    'db.ts#getBlockedDates': owner(),
    'db.ts#createBlockedDates': owner(),
    'db.ts#deleteBlockedDate': owner(),
    'db.ts#syncTuroBookings': owner(),
    'db.ts#getTuroSwapOptions': owner(),
    'db.ts#previewTuroSwap': owner(),
    'db.ts#assignTuroTripCar': owner(ids => ({ turoBookingId: ids.turo, carId: CAR })),
    'db.ts#inspectTuroEmail': owner(() => 'msg_none'),
    'db.ts#getAdminReviews': owner(),
    'db.ts#adminRemoveReview': owner(ids => ids.review),
    'db.ts#adminImportReview': owner(),
    'db.ts#decideTripExtra': owner(),
    'db.ts#addTripExtrasForGuest': owner(),
    'db.ts#getSwapCandidates': owner(),
    'db.ts#swapBookingVehicle': owner(),
    'inspections.ts#getTripInspections': owner(),
    'inspections.ts#saveTripInspection': owner(),
    'payments.ts#decideTripExtension': owner(),
    'payments.ts#createTripCharge': owner(),
    'payments.ts#refundTripCharge': owner(ids => ({ chargeId: ids.charge, amount: 1, reason: '' })),
    'payments.ts#captureTripDeposit': owner(ids => ({ chargeId: ids.charge, amount: 1, reason: '' })),
    'payments.ts#releaseTripDeposit': owner(ids => ids.charge),
    'payments.ts#setDepositKeepHolding': owner(ids => ({ chargeId: ids.charge, keep: true })),
    'payments.ts#setDepositWaived': owner(),
    'payments.ts#getTaxSales': owner(),
    'payments.ts#placeTripDeposit': owner(),
    'pricing-rules.ts#getPricingRulesAdmin': owner(),
    'pricing-rules.ts#setPricingSettings': owner(),
    'pricing-rules.ts#savePricingPeriod': owner(),
    'pricing-rules.ts#deletePricingPeriod': owner(),
    'trip-documents.ts#getTripsReadiness': owner(ids => [ids.booking]),
    'trip-documents.ts#createOwnerInsuranceUploadUrl': owner(),
    'trip-documents.ts#reviewInsurance': owner(),
    'vehicles.ts#listVehicles': owner(),
    'vehicles.ts#getVehicle': owner(() => CAR),
    'vehicles.ts#setVehicleListed': owner(() => ({ carId: CAR, listed: true })),
    'vehicles.ts#setVehiclePricing': owner(),
    'vehicles.ts#setVehicleLockboxCode': owner(),
}

// What a refusal says. Anything else (a missing row, a bad input) isn't a
// refusal, so it can't pass for one.
const REFUSED = /^(Not authenticated|Not authorized|Open this invite signed in to the account that accepted it\.)$/

const DRIVER = '00000000-0000-4000-8000-0000000000dd'

/** One upcoming paid trip of Gina's, with one of everything a function might be asked about. */
function trip(): Ids {
    world('2026-12-01T12:00:00Z')
    const { booking } = paidTrip({ start: '2026-12-10T17:00:00Z', end: '2026-12-12T17:00:00Z', bookedAt: '2026-11-20T12:00:00Z' })
    const { charge } = depositHold(booking)
    h.db.insert('profiles', { id: DRIVER, full_name: 'Dana Driver', email: 'dana@test.bluefin', date_of_birth: '1985-01-01', is_admin: false })
    const invited = h.db.insert('booking_additional_drivers', {
        booking_id: booking.id, full_name: 'Dana Driver', email: 'dana@test.bluefin', date_of_birth: '1985-01-01',
        user_id: DRIVER, accepted_at: '2026-11-21T12:00:00Z', invite_token_hash: hashInviteToken(TOKEN),
    })
    const media = h.db.insert('trip_media', { booking_id: booking.id, uploaded_by: GUEST, kind: 'photo', storage_path: 'x.jpg', thumb_path: null })
    const review = h.db.insert('reviews', { booking_id: booking.id, user_id: GUEST, car_id: CAR, rating: 5, body: 'Great', source: 'bluefin' })
    const turo = h.db.insert('turo_bookings', { car_id: CAR, start_time: '2026-12-20T15:00:00Z', end_time: '2026-12-22T15:00:00Z', turo_trip_id: 't-sweep' })
    const identity = h.stripe.seedVerifiedIdentity({ userId: GUEST, licenseNumber: 'S000-0000-0000' })
    return { booking: booking.id, charge: charge.id, driver: invited.id, media: media.id, review: review.id, turo: turo.id, identity }
}

/** Calls the function as `caller` in a fresh world, and gives back what it threw, if anything. */
async function callAs(fn: (arg: { data: unknown }) => Promise<unknown>, entry: Entry, caller: string | null): Promise<string | null> {
    const ids = trip()
    signIn(caller)
    try {
        await fn({ data: entry.input ? entry.input(ids) : ids.booking })
        return null
    } catch (e: unknown) {
        return e instanceof Error ? e.message : String(e)
    }
}

// ── Finding every server function ───────────────────────────────────────────

function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap(name => {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) return sourceFiles(path)
        return /\.tsx?$/.test(name) && !name.endsWith('.gen.ts') ? [path] : []
    })
}

const filesWithServerFns = sourceFiles('src').filter(f => readFileSync(f, 'utf8').includes('createServerFn('))

async function findServerFns() {
    const found: { key: string; fn: (arg: { data: unknown }) => Promise<unknown> }[] = []
    for (const file of filesWithServerFns) {
        const mod = await import(`../${file}`)
        for (const [name, value] of Object.entries(mod)) {
            if (typeof value === 'function' && (value as any)[SERVER_FN]) {
                found.push({ key: `${relative('src/lib', file)}#${name}`, fn: value as any })
            }
        }
    }
    return found
}

const serverFns = await findServerFns()

describe('every server function says who may call it', () => {
    it('finds every server function in the code, all exported from src/lib', () => {
        // One createServerFn( per server function. A count that doesn't match
        // means one isn't exported (so this sweep can't reach it), or lives
        // outside src/lib, where route files may export only Route.
        const written = filesWithServerFns.reduce((n, f) => n + readFileSync(f, 'utf8').split('createServerFn(').length - 1, 0)
        expect(filesWithServerFns.every(f => f.startsWith(join('src', 'lib')))).toBe(true)
        expect(serverFns.length).toBe(written)
        expect(serverFns.length).toBeGreaterThan(100)
    })

    it('has an entry for each one, and none for a function that no longer exists', () => {
        const keys = serverFns.map(s => s.key).sort()
        const missing = keys.filter(k => !(k in ACCESS))
        const stale = Object.keys(ACCESS).filter(k => !keys.includes(k))
        expect(missing, 'New server functions: add each to ACCESS in tests/server-fn-access.test.ts, saying who may call it').toEqual([])
        expect(stale, 'Listed in ACCESS but gone from the code: remove them').toEqual([])
    })

    it('gives a reason for every function open to anyone', () => {
        const unexplained = Object.entries(ACCESS).filter(([, e]) => e.who === 'anyone' && !e.why?.trim())
        expect(unexplained.map(([k]) => k)).toEqual([])
    })
})

describe('each server function refuses the callers it should', () => {
    for (const { key, fn } of serverFns) {
        const entry = ACCESS[key]
        if (!entry || entry.who === 'anyone') continue

        it(`${key} (${entry.who})`, async () => {
            const says = entry.says
            const refused = (msg: string | null) => msg !== null && (REFUSED.test(msg) || (!!says && says.test(msg)))
            const expectRefused = async (caller: string | null, label: string) => {
                const msg = await callAs(fn, entry, caller)
                expect(refused(msg), `${label} got through (${msg ?? 'no error'})`).toBe(true)
            }

            // Everyone but "anyone" must turn a signed-out caller away.
            expect(await callAs(fn, entry, null), 'signed out').toMatch(REFUSED)

            if (entry.who === 'own') {
                await expectRefused(OTHER_GUEST, 'another guest')
                await expectRefused(ADMIN, 'an owner')
                expect(refused(await callAs(fn, entry, GUEST)), 'the person it belongs to was refused').toBe(false)
            }

            if (entry.who === 'signed-in') {
                expect(refused(await callAs(fn, entry, GUEST)), 'a signed-in guest was refused').toBe(false)
            }
            if (entry.who === 'renter') {
                expect(await callAs(fn, entry, OTHER_GUEST), 'another guest').toMatch(REFUSED)
                expect(refused(await callAs(fn, entry, GUEST)), 'the renter was refused').toBe(false)
                expect(refused(await callAs(fn, entry, ADMIN)), 'an owner was refused').toBe(false)
            }
            if (entry.who === 'driver') {
                expect(await callAs(fn, entry, OTHER_GUEST), 'another account').toMatch(REFUSED)
                expect(await callAs(fn, entry, GUEST), 'the renter, who isn\'t the driver').toMatch(REFUSED)
                expect(refused(await callAs(fn, entry, DRIVER)), 'the driver was refused').toBe(false)
            }
            if (entry.who === 'owner') {
                expect(await callAs(fn, entry, GUEST), 'a guest').toMatch(REFUSED)
                expect(refused(await callAs(fn, entry, ADMIN)), 'an owner was refused').toBe(false)
            }
        })
    }
})

// ── API routes ──────────────────────────────────────────────────────────────
//
// The other way in: URLs with their own request handlers. Each is protected by
// something other than a sign-in, and must refuse a request without it.

const API_ROUTES: Record<string, string> = {
    'src/routes/api/cron/payments.ts': 'CRON_SECRET as a bearer token',
    'src/routes/api/cron/sync-turo.ts': 'CRON_SECRET as a bearer token',
    'src/routes/api/stripe-webhook.ts': 'Stripe\'s signature on the request body',
    'src/routes/robots[.]txt.ts': 'Public: the robots file.',
    'src/routes/sitemap[.]xml.ts': 'Public: the sitemap.',
}

describe('every API route is protected', () => {
    it('lists every route with its own request handlers', () => {
        const routes = sourceFiles('src/routes').filter(f => /handlers:\s*{/.test(readFileSync(f, 'utf8'))).sort()
        expect(routes, 'New API route: add it to API_ROUTES in tests/server-fn-access.test.ts, with what protects it').toEqual(Object.keys(API_ROUTES).sort())
    })

    for (const path of ['src/routes/api/cron/payments.ts', 'src/routes/api/cron/sync-turo.ts']) {
        it(`${path} refuses a request without the secret, or with the wrong one`, async () => {
            trip()
            process.env.CRON_SECRET = 'the-real-secret'
            const { Route } = await import(`../${path}`)
            const post = (Route as any).options.server.handlers.POST
            for (const authorization of [null, 'Bearer wrong-secret', 'the-real-secret']) {
                const headers = authorization ? { authorization } : undefined
                const res: Response = await post({ request: new Request('https://test.bluefin/x', { method: 'POST', headers }) })
                expect(res.status, `authorization: ${authorization}`).toBe(401)
            }
            delete process.env.CRON_SECRET
        })
    }

    it('the Stripe webhook refuses a request Stripe didn\'t sign', async () => {
        trip()
        const { Route } = await import('../src/routes/api/stripe-webhook')
        const post = (Route as any).options.server.handlers.POST
        const body = JSON.stringify({ id: 'evt_forged', type: 'payment_intent.succeeded', data: { object: {} } })
        for (const headers of [undefined, { 'stripe-signature': 'forged' }]) {
            const res: Response = await post({ request: new Request('https://test.bluefin/api/stripe-webhook', { method: 'POST', headers, body }) })
            expect(res.status).toBe(400)
        }
    })
})
