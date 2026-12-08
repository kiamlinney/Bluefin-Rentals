// Who may drive (Liam, 2026-10-20): everyone at least MIN_DRIVER_AGE_YEARS on
// the day the trip starts, and every additional driver verifying their own
// licence from an emailed invite. Plus the smoking and pet-hair fees.

import { afterEach, describe, expect, it } from 'vitest'
import { h, signIn, emailsTo } from './harness'
import { world, paidTrip, unpaidCheckout, pay, bookingRow, GUEST, OTHER_GUEST, ADMIN } from './fixtures'
import {
    acceptDriverInvite,
    addAdditionalDriver,
    confirmBooking,
    createCheckoutSession,
    getAdditionalDrivers,
    getDriverInvite,
    removeAdditionalDriver,
    resendDriverInvite,
} from '../src/lib/db'
import { blockCustomer } from '../src/lib/crm'
import {
    ageRefusal,
    driverStatus,
    MIN_DRIVER_AGE_YEARS,
    type DriverStatus,
    type DriverStatusInput,
} from '../src/lib/additional-drivers'
import { acceptInvite, INVITE_NOT_FOUND_MESSAGE } from '../src/lib/driver-invites.server'
import { getDriverAgreement, signDriverAgreement } from '../src/lib/trip-documents'
import { readyTrip } from './fixtures'
import { SIGNATURE } from './signature'
import { imagesIn } from './pdf-images'
import { RENTAL_AGREEMENTS_BUCKET, recordAgreementChange } from '../src/lib/rental-agreement.server'
import { createAdjustmentCharge } from '../src/lib/payments.server'
import { chargeCategoryDefaultAmount, PET_HAIR_FEE_MINIMUM, SMOKING_FEE_MINIMUM } from '../src/lib/charges'
import { calculateTax, TAXABILITY, taxContextFromQuote } from '../src/lib/tax'

const db = () => h.db as any
const NOW = '2026-10-10T17:00:00Z'
const BOOKED = '2026-10-01T15:00:00Z'
const START = '2026-10-20T15:00:00Z' // 10am Central, Oct 20
const END = '2026-10-23T15:00:00Z'
const DRIVER_EMAIL = 'dana@example.com'

const profile = (id: string) => h.db.find('profiles', id)!

const checkoutInput = () => ({
    carId: '5',
    startTime: START,
    endTime: END,
    startDateLocal: '2026-10-20',
    startTimeLocal: '10:00',
    endDateLocal: '2026-10-23',
    endTimeLocal: '10:00',
    totalPrice: 0,
    pickupLocation: 'Home base',
})

const addDana = (bookingId: string, dateOfBirth = '1990-04-02') =>
    addAdditionalDriver({ data: { bookingId, fullName: 'Dana Driver', email: DRIVER_EMAIL, dateOfBirth } })

/** The secret from the latest invite email to Dana. */
function inviteToken(): string {
    const sent = emailsTo(DRIVER_EMAIL)
    const text = sent[sent.length - 1]!.text!
    return /\/drivers\/([A-Za-z0-9_-]+)/.exec(text)![1]!
}

/** A confirmed future trip of Gina's, with Dana invited. */
async function tripWithInvite() {
    world(NOW)
    const trip = paidTrip({ start: START, end: END, bookedAt: BOOKED })
    signIn(GUEST)
    const driver = await addDana(trip.booking.id)
    return { ...trip, driver, token: inviteToken() }
}

afterEach(() => {
    delete process.env.TZ
})

// ── The age rule ─────────────────────────────────────────────────────────────

describe('the minimum age', () => {
    it('is 25', () => {
        expect(MIN_DRIVER_AGE_YEARS).toBe(25)
    })

    it('is measured on the trip start date: a 25th birthday that day passes, the day before fails', () => {
        expect(ageRefusal('2001-10-20', START)).toBeNull()
        expect(ageRefusal('2001-10-21', START)).toMatch(/at least 25/)
    })

    it("uses the start date at the lot, not in UTC: an 11pm pickup is still the day before", () => {
        // A server runs in UTC, where an 11pm Central pickup is already the next day.
        process.env.TZ = 'UTC'
        const elevenPmOct19 = '2026-10-20T04:00:00Z'
        expect(ageRefusal('2001-10-20', elevenPmOct19)).toMatch(/at least 25/)
    })

    it('treats an empty or malformed date of birth as missing', () => {
        expect(ageRefusal('', START)).toMatch(/date of birth/)
        expect(ageRefusal(null, START)).toMatch(/date of birth/)
        expect(ageRefusal('20/10/2001', START, 'driver')).toMatch(/date of birth/)
    })
})

describe('checkout refuses a renter under the minimum age', () => {
    it('refuses on the typed date of birth', async () => {
        world(NOW)
        profile(GUEST).date_of_birth = '2001-10-21'
        signIn(GUEST)
        await expect(createCheckoutSession({ data: checkoutInput() })).rejects.toThrow(/at least 25/)
        expect(h.db.rows('bookings')).toHaveLength(0)
        expect(h.stripe.intents.size).toBe(0)
    })

    it('refuses with no date of birth at all, including the empty string the column defaults to', async () => {
        world(NOW)
        profile(GUEST).date_of_birth = ''
        signIn(GUEST)
        await expect(createCheckoutSession({ data: checkoutInput() })).rejects.toThrow(/date of birth/)
    })

    it('judges by the verified licence when we kept one, whatever the profile says', async () => {
        world(NOW)
        signIn(GUEST)
        h.db.insert('customer_identities', { user_id: GUEST, dob: '2002-01-01' })
        await expect(createCheckoutSession({ data: checkoutInput() })).rejects.toThrow(/at least 25/)

        profile(GUEST).date_of_birth = '2005-01-01'
        h.db.find('customer_identities', h.db.rows('customer_identities')[0]!.id)!.dob = '1990-04-02'
        await expect(createCheckoutSession({ data: checkoutInput() })).resolves.toMatchObject({ bookingId: expect.any(String) })
    })

    it("refuses on the resume path by the pending row's own start, not the dates in the URL", async () => {
        world(NOW)
        const started = unpaidCheckout({ start: START, end: END, createdAt: '2026-10-10T16:45:00Z' })
        // 24 on the row's start (Oct 20), 25 by the date an edited URL claims (Nov 20).
        profile(GUEST).date_of_birth = '2001-11-01'
        signIn(GUEST)
        const edited = { ...checkoutInput(), startTime: '2026-11-20T15:00:00Z', endTime: '2026-11-23T15:00:00Z', bookingId: started.booking.id }
        await expect(createCheckoutSession({ data: edited })).rejects.toThrow(/at least 25/)
    })

    it('never stands between a payment that went through and its booking', async () => {
        world(NOW)
        const { booking, intent } = unpaidCheckout({ start: START, end: END, createdAt: '2026-10-10T16:45:00Z' })
        pay(intent.id)
        profile(GUEST).date_of_birth = '2001-10-21'
        signIn(GUEST)
        await confirmBooking({ data: { bookingId: booking.id, paymentIntentId: intent.id } })
        expect(bookingRow(booking.id).status).toBe('confirmed')
    })
})

// ── Adding a driver ──────────────────────────────────────────────────────────

describe('adding a driver', () => {
    it('refuses a driver under 25 on the trip start date', async () => {
        world(NOW)
        const { booking } = paidTrip({ start: START, end: END, bookedAt: BOOKED })
        signIn(GUEST)
        await expect(addDana(booking.id, '2001-10-21')).rejects.toThrow(/at least 25/)
        await expect(addDana(booking.id, '2001-10-20')).resolves.toMatchObject({ status: 'invited' })
    })

    it('emails the driver an invite, and stores only a hash of the link', async () => {
        const { driver, token } = await tripWithInvite()
        expect(emailsTo(DRIVER_EMAIL).map(e => e.subject)).toEqual(['Gina added you as a driver on a Bluefin trip'])
        const row = h.db.find('booking_additional_drivers', driver.id)!
        expect(row.invite_token_hash).toMatch(/^[0-9a-f]{64}$/)
        expect(row.invite_token_hash).not.toContain(token)
        expect(row.invite_sent_at).toBeTruthy()
        expect(driver.inviteSent).toBe(true)
    })

    it('shows the driver as invited on the trip page, without their user id', async () => {
        const { booking } = await tripWithInvite()
        const drivers = await getAdditionalDrivers({ data: booking.id })
        expect(drivers.map(d => d.status)).toEqual(['invited'])
        expect(drivers[0]).not.toHaveProperty('user_id')
    })

    it('removing a driver twice is fine: the second press finds them gone and says so quietly', async () => {
        const { booking, driver } = await tripWithInvite()
        await expect(removeAdditionalDriver({ data: { driverId: driver.id } })).resolves.toEqual({ success: true })
        await expect(removeAdditionalDriver({ data: { driverId: driver.id } })).resolves.toEqual({ success: true })
        expect(await getAdditionalDrivers({ data: booking.id })).toEqual([])
    })

    it("still can't remove a driver from someone else's trip", async () => {
        const { driver } = await tripWithInvite()
        signIn(OTHER_GUEST)
        await expect(removeAdditionalDriver({ data: { driverId: driver.id } })).rejects.toThrow()
        expect(h.db.find('booking_additional_drivers', driver.id)).toBeTruthy()
    })
})

// ── The driver's own rental agreement ────────────────────────────────────────

describe("the driver's rental agreement", () => {
    const signAsDana = (token: string) =>
        signDriverAgreement({ data: { token, name: 'Dana Driver', signature: SIGNATURE, consent: true } })

    async function acceptedDana() {
        const trip = await tripWithInvite()
        // Gina's private details, which Dana's copy must leave out.
        Object.assign(profile(GUEST), { address: '12 Elm St', city: 'Saint Paul', state: 'MN', zip: '55105', phone: '651-555-0199' })
        h.db.insert('customer_identities', { user_id: GUEST, first_name: 'GINA', last_name: 'GUEST', document_number: 'L123456789', dob: '1985-11-30', verified_at: BOOKED })
        readyTrip(trip.booking)
        signIn(OTHER_GUEST)
        await acceptDriverInvite({ data: { token: trip.token } })
        return trip
    }

    it('waits for the licence, then signs once, as the driver', async () => {
        const { booking, driver, token } = await acceptedDana()
        expect(await getDriverAgreement({ data: token })).toMatchObject({ canSign: false, signed: null })
        await expect(signAsDana(token)).rejects.toThrow(/Verify your licence/)

        profile(OTHER_GUEST).identity_verified = true
        expect(await getDriverAgreement({ data: token })).toMatchObject({ canSign: true })
        await Promise.all([signAsDana(token), signAsDana(token)])

        const mine = h.db.rows('rental_agreements').filter(r => r.role === 'driver')
        expect(mine).toHaveLength(1)
        expect(mine[0]).toMatchObject({ booking_id: booking.id, driver_id: driver.id, signer_user_id: OTHER_GUEST, kind: 'signed', signed_name: 'Dana Driver' })
        expect((await getDriverAgreement({ data: token })).signed).not.toBeNull()
    })

    it("signs the trip's one agreement: the renter's details and signature, and Dana's, on the same version", async () => {
        const { booking, token } = await acceptedDana()
        profile(OTHER_GUEST).identity_verified = true
        const { summary } = await getDriverAgreement({ data: token })
        expect(summary).toContainEqual({ label: 'You', value: 'Dana Driver' })
        await signAsDana(token)

        const version = h.db.rows('rental_agreements').at(-1)!
        expect(version).toMatchObject({ role: 'driver', kind: 'signed' })
        // The whole contract: the renter's details, and Dana in the driver block.
        expect(version.fields.text['Home Address']).toBe('12 Elm St')
        expect(version.fields.text['First Name_2']).toBe('Dana')
        // Gina signed before drawings were kept (readyTrip), so hers is written
        // out; Dana's is drawn in her box.
        expect(version.fields.text['Customers Signature X']).toMatch(/Signed electronically by Gina Guest/)
        expect(version.fields.text['2nd Drivers Signature X']).toBeUndefined()
        const pdf = () => h.db.bucket(RENTAL_AGREEMENTS_BUCKET).get(h.db.rows('rental_agreements').at(-1)!.pdf_path)!
        expect(await imagesIn(pdf(), 0)).toBe(1)

        // A later change (the pickup check, a swap…) carries both on.
        await recordAgreementChange(db(), booking.id, 'amendment')
        const later = h.db.rows('rental_agreements').at(-1)!
        expect(later).toMatchObject({ role: 'renter', kind: 'amendment' })
        expect(later.fields.text['Customers Signature X']).toMatch(/Gina Guest/)
        expect(await imagesIn(pdf(), 0)).toBe(1)

        // Dana's page links the current version, not the one she signed.
        expect((await getDriverAgreement({ data: token })).signed?.url).toContain(later.pdf_path)
    })

    it('refuses anyone but the account that accepted the invite', async () => {
        const { token } = await acceptedDana()
        profile(OTHER_GUEST).identity_verified = true
        signIn(GUEST)
        await expect(getDriverAgreement({ data: token })).rejects.toThrow(/account that accepted/)
        await expect(signAsDana(token)).rejects.toThrow(/account that accepted/)
        expect(h.db.rows('rental_agreements').filter(r => r.role === 'driver')).toHaveLength(0)
    })
})

// ── Accepting an invite ──────────────────────────────────────────────────────

describe('accepting an invite', () => {
    it('records the signed-in account, then walks through the licence check', async () => {
        const { booking, driver, token } = await tripWithInvite()
        signIn(OTHER_GUEST)
        const before = await getDriverInvite({ data: token })
        expect(before).toMatchObject({ found: true, open: true, acceptedByViewer: false, renterFirstName: 'Gina' })

        await acceptDriverInvite({ data: { token } })
        expect(h.db.find('booking_additional_drivers', driver.id)!.user_id).toBe(OTHER_GUEST)
        expect(await getDriverInvite({ data: token })).toMatchObject({ acceptedByViewer: true, status: 'needs-licence' })

        profile(OTHER_GUEST).identity_verified = true
        expect(await getDriverInvite({ data: token })).toMatchObject({ status: 'verified' })
        signIn(GUEST)
        expect((await getAdditionalDrivers({ data: booking.id })).map(d => d.status)).toEqual(['verified'])
    })

    it('refuses a link that was never issued', async () => {
        await tripWithInvite()
        signIn(OTHER_GUEST)
        await expect(acceptDriverInvite({ data: { token: 'not-a-real-token' } })).rejects.toThrow(INVITE_NOT_FOUND_MESSAGE)
        expect(await getDriverInvite({ data: 'not-a-real-token' })).toEqual({ found: false })
    })

    it("won't let the renter accept their own driver's invite", async () => {
        const { driver, token } = await tripWithInvite()
        signIn(GUEST)
        await expect(acceptDriverInvite({ data: { token } })).rejects.toThrow(/renter/)
        expect(h.db.find('booking_additional_drivers', driver.id)!.user_id ?? null).toBeNull()
    })

    it('refuses a blocked account', async () => {
        const { driver, token } = await tripWithInvite()
        signIn(ADMIN)
        await blockCustomer({ data: { userId: OTHER_GUEST, reason: 'Smoke damage' } })
        signIn(OTHER_GUEST)
        await expect(acceptDriverInvite({ data: { token } })).rejects.toThrow()
        expect(h.db.find('booking_additional_drivers', driver.id)!.user_id ?? null).toBeNull()
    })

    it("refuses an account whose own date of birth is under 25", async () => {
        const { token } = await tripWithInvite()
        profile(OTHER_GUEST).date_of_birth = '2003-01-01'
        signIn(OTHER_GUEST)
        await expect(acceptDriverInvite({ data: { token } })).rejects.toThrow(/at least 25/)
    })

    it('lets exactly one account win when two accept at the same moment', async () => {
        const { driver, token } = await tripWithInvite()
        // Both read the row before either writes: only the conditional claim
        // stops the second overwriting the first.
        const results = await Promise.allSettled([
            acceptInvite(db(), token, OTHER_GUEST, new Date(NOW)),
            acceptInvite(db(), token, ADMIN, new Date(NOW)),
        ])
        expect(results.map(r => r.status)).toEqual(['fulfilled', 'rejected'])
        expect(h.db.find('booking_additional_drivers', driver.id)!.user_id).toBe(OTHER_GUEST)
    })

    it('is a no-op for the same account twice, and refuses a second account afterwards', async () => {
        const { driver, token } = await tripWithInvite()
        signIn(OTHER_GUEST)
        await expect(acceptDriverInvite({ data: { token } })).resolves.toEqual({ alreadyAccepted: false })
        await expect(acceptDriverInvite({ data: { token } })).resolves.toEqual({ alreadyAccepted: true })

        signIn(ADMIN)
        await expect(acceptDriverInvite({ data: { token } })).rejects.toThrow(/already accepted/)
        expect(h.db.find('booking_additional_drivers', driver.id)!.user_id).toBe(OTHER_GUEST)
        expect(await getDriverInvite({ data: token })).toMatchObject({ acceptedBySomeoneElse: true })
    })

    it('closes once the trip has started or is no longer booked', async () => {
        const { booking, token } = await tripWithInvite()
        bookingRow(booking.id).status = 'canceled'
        signIn(OTHER_GUEST)
        await expect(acceptDriverInvite({ data: { token } })).rejects.toThrow(/closed/)
        expect(await getDriverInvite({ data: token })).toMatchObject({ open: false })
    })

    it('reports a block or a too-young verified licence on the trip pages', async () => {
        const { booking, token } = await tripWithInvite()
        signIn(OTHER_GUEST)
        await acceptDriverInvite({ data: { token } })
        profile(OTHER_GUEST).identity_verified = true
        h.db.insert('customer_identities', { user_id: OTHER_GUEST, dob: '2002-06-01' })

        signIn(GUEST)
        expect((await getAdditionalDrivers({ data: booking.id }))[0]!.status).toBe('too-young')

        signIn(ADMIN)
        await blockCustomer({ data: { userId: OTHER_GUEST, reason: 'Smoke damage' } })
        expect((await getAdditionalDrivers({ data: booking.id }))[0]!.status).toBe('blocked')
    })
})

// ── Resending ────────────────────────────────────────────────────────────────

describe('resending an invite', () => {
    it('sends a new link and kills the old one', async () => {
        const { driver, token } = await tripWithInvite()
        h.db.find('booking_additional_drivers', driver.id)!.invite_sent_at = '2026-10-10T16:00:00Z'
        await resendDriverInvite({ data: { driverId: driver.id } })
        const fresh = inviteToken()
        expect(fresh).not.toBe(token)

        signIn(OTHER_GUEST)
        expect(await getDriverInvite({ data: token })).toEqual({ found: false })
        await expect(acceptDriverInvite({ data: { token: fresh } })).resolves.toEqual({ alreadyAccepted: false })
    })

    it('refuses a second send inside a minute, so a double click keeps the first link working', async () => {
        const { driver } = await tripWithInvite()
        await expect(resendDriverInvite({ data: { driverId: driver.id } })).rejects.toThrow(/Wait a minute/)
        expect(emailsTo(DRIVER_EMAIL)).toHaveLength(1)
    })

    it("is only for the trip's renter or an owner, and not once accepted", async () => {
        const { driver, token } = await tripWithInvite()
        h.db.find('booking_additional_drivers', driver.id)!.invite_sent_at = '2026-10-10T16:00:00Z'
        signIn(OTHER_GUEST)
        await expect(resendDriverInvite({ data: { driverId: driver.id } })).rejects.toThrow('Not authorized')

        await acceptDriverInvite({ data: { token } })
        signIn(GUEST)
        await expect(resendDriverInvite({ data: { driverId: driver.id } })).rejects.toThrow(/already accepted/)
    })
})

// ── The status rule ──────────────────────────────────────────────────────────

describe('driverStatus', () => {
    const base: DriverStatusInput = { userId: 'u1', identityVerified: true, verifiedDateOfBirth: '1990-01-01', blocked: false, tripStart: START }
    const cases: [string, Partial<DriverStatusInput>, DriverStatus][] = [
        ['nobody has accepted', { userId: null }, 'invited'],
        ['accepted, not verified', { identityVerified: false }, 'needs-licence'],
        ['verified', {}, 'verified'],
        ['verified with no DOB kept (no restricted key)', { verifiedDateOfBirth: null }, 'verified'],
        ['verified licence under 25', { verifiedDateOfBirth: '2002-01-01' }, 'too-young'],
        ['blocked outranks everything', { blocked: true, identityVerified: false }, 'blocked'],
    ]
    for (const [name, input, expected] of cases) {
        it(name, () => expect(driverStatus({ ...base, ...input })).toBe(expected))
    }
})

// ── The smoking and pet-hair fees ────────────────────────────────────────────

describe('smoking and pet-hair fees', () => {
    const UNDER_WAY = '2026-10-09T15:00:00Z'
    const charge = (bookingId: string, category: string, amount: number) =>
        createAdjustmentCharge(db(), { bookingId, category, description: 'Cleaning after the trip', amount, createdBy: ADMIN })

    it('start the form at the $250 the terms state, and only the form', () => {
        expect(SMOKING_FEE_MINIMUM).toBe(250)
        expect(PET_HAIR_FEE_MINIMUM).toBe(250)
        expect(chargeCategoryDefaultAmount('smoking')).toBe(250)
        expect(chargeCategoryDefaultAmount('pet-hair')).toBe(250)
        expect(chargeCategoryDefaultAmount('cleaning')).toBeNull()
    })

    it('can be charged at any amount, less than $250 included: owners decide (Liam)', async () => {
        world(NOW)
        const { booking } = paidTrip({ start: UNDER_WAY, end: END, bookedAt: BOOKED })
        const discounted = await charge(booking.id, 'smoking', 100)
        expect(discounted.charge.status).toBe('succeeded')
        expect(discounted.charge.amount).toBe(100)
    })

    it('are taxed as cleaning (decisions-log 113)', async () => {
        world(NOW)
        const { booking, quote } = paidTrip({ start: UNDER_WAY, end: END, bookedAt: BOOKED })
        const smoking = await charge(booking.id, 'smoking', 250)
        const petHair = await charge(booking.id, 'pet-hair', 300)
        expect(smoking.charge.status).toBe('succeeded')
        const context = taxContextFromQuote(quote)
        expect(smoking.charge.tax_amount).toBeGreaterThan(0)
        expect(smoking.charge.tax_amount).toBe(calculateTax([{ taxKey: 'cleaning', amount: 250 }], context).total)
        expect(petHair.charge.tax_amount).toBe(calculateTax([{ taxKey: 'cleaning', amount: 300 }], context).total)
    })

    it('follow whatever is decided for cleaning, not the catch-all', async () => {
        // If cleaning ever stops being taxed, these fees must stop with it,
        // rather than fall through to "Other".
        world(NOW)
        const { booking } = paidTrip({ start: UNDER_WAY, end: END, bookedAt: BOOKED })
        const cleaning = TAXABILITY.cleaning!
        TAXABILITY.cleaning = { ...cleaning, taxable: false }
        try {
            const smoking = await charge(booking.id, 'smoking', 250)
            expect(smoking.charge.tax_amount).toBe(0)
        } finally {
            TAXABILITY.cleaning = cleaning
        }
    })
})
