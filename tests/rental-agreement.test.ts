// The rental agreement: GMI's B-105 filled in (src/lib/rental-agreement.ts),
// drawn and stored (rental-agreement.server.ts), and signed through the trip
// page's server functions (trip-documents.ts).

import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { PDFDocument } from 'pdf-lib'
import { imagesIn } from './pdf-images'
import { SIGNATURE } from './signature'
import { h, signIn } from './harness'
import { world, paidTrip, GUEST, ADMIN, OTHER_GUEST, CAR } from './fixtures'
import {
    B105_CHECKBOXES,
    B105_TEXT_FIELDS,
    B105_UNUSED_FIELDS,
    agreementMoney,
    agreementTerms,
    rentalAgreementForm,
    splitName,
    type AgreementData,
} from '../src/lib/rental-agreement'
import {
    boxText,
    buildAgreementPdf,
    loadAgreementData,
    pdfSafe,
    RENTAL_AGREEMENTS_BUCKET,
    signaturePath,
    signaturePngFromDataUrl,
} from '../src/lib/rental-agreement.server'
import { SMOKING_FEE_MINIMUM } from '../src/lib/charges'
import { calculateTripPrice } from '../src/lib/pricing'
import { MIN_DRIVER_AGE_YEARS } from '../src/lib/additional-drivers'
import {
    getTripRequirements,
    reuseInsurance,
    reviewInsurance,
    signRentalAgreement,
    submitInsurance,
} from '../src/lib/trip-documents'
import { guestLockboxCode } from '../src/lib/lockbox.server'
import { performVehicleSwap } from '../src/lib/vehicle-swap.server'
import { startExtension } from '../src/lib/payments.server'

const TEMPLATE = new URL('../src/assets/rental-agreement/b105.pdf', import.meta.url)

function sampleData(over: Partial<AgreementData> = {}): AgreementData {
    return {
        bookingId: 'abcdef12-0000-4000-8000-000000000001',
        company: { legalName: 'Bluefin Rentals LLC', cityLine: 'Saint Paul, MN 55105', phone: '(612) 718-5602', email: 'x@y.z', website: 'test.bluefin' },
        renter: {
            firstName: 'GINA MARIE', lastName: 'GUEST', fullName: 'Gina Guest',
            address: { line1: '1 Main St', city: 'Saint Paul', state: 'MN', zip: '55105' },
            phone: '6125550100', licenseNumber: 'G123', licenseExpiry: '2030-04-02', licenseState: 'MN', dob: '1990-04-02',
        },
        driver: null,
        otherDrivers: [],
        insurance: { company: 'Acme Mutual', policyNumber: 'POL-9876', contactName: null, contactPhone: '800-555-0100' },
        vehicle: { unit: '5', makeModel: 'Jeep Cherokee', year: 2018, color: 'Blue', vin: '1C4PJMCS0JD000000', plate: 'ABC123' },
        replacement: null,
        tripStart: '2026-12-10T16:00:00Z',
        bookedEnd: '2026-12-12T16:00:00Z',
        extension: null,
        pickupLocation: 'Home base',
        mileage: { unlimited: false, milesIncluded: 400, perDay: 200, perMileFee: 0.35 },
        rental: { billableDays: 2, averageDayRate: 60, extrasAndFees: 0, tax: 22.89, total: 142.89, hasDrivers: false },
        card: { brand: 'visa', last4: '4242' },
        termsVersion: 'test-1',
        pickup: null,
        return: null,
        closeout: null,
        ...over,
    }
}

describe('the B-105 template', () => {
    it('has every field the mapping fills, and nothing the mapping has forgotten', async () => {
        const doc = await PDFDocument.load(readFileSync(TEMPLATE))
        const names = doc.getForm().getFields().map(f => f.getName())
        const known = new Set<string>([...B105_TEXT_FIELDS, ...B105_UNUSED_FIELDS, ...B105_CHECKBOXES])
        for (const name of [...B105_TEXT_FIELDS, ...B105_CHECKBOXES]) expect(names).toContain(name)
        // A field GMI adds in a new revision shows up here, so someone decides what goes in it.
        expect(names.filter(n => !known.has(n))).toEqual([])
    })
})

describe('rentalAgreementForm', () => {
    it('fills the renter from the licence, splitting the middle name', () => {
        const f = rentalAgreementForm(sampleData()).text
        expect([f['First Name'], f['MI'], f['Last Name']]).toEqual(['GINA', 'M', 'GUEST'])
        expect(f['Exp Date']).toBe('04/02/2030')
        expect(f['Date of Birth']).toBe('04/02/1990')
        expect(f['Drivers License No']).toBe('G123')
    })

    it('falls back to the profile name when the licence gave none', () => {
        expect(splitName({ ...sampleData().renter, firstName: null, lastName: null, fullName: 'Ana B Cruz' }))
            .toEqual({ first: 'Ana', middleInitial: 'B', last: 'Cruz' })
    })

    it("puts the insurer's number in Phone, or the agent's beside the agent", () => {
        expect(rentalAgreementForm(sampleData()).text['Phone']).toBe('800-555-0100')
        const agent = rentalAgreementForm(sampleData({ insurance: { company: 'A', policyNumber: 'P', contactName: 'Sam Agent', contactPhone: '612-555-0111' } })).text
        expect([agent['Agent'], agent['Phone_2'], agent['Phone']]).toEqual(['Sam Agent', '612-555-0111', ''])
    })

    it('states the mileage, or Unlimited', () => {
        const f = rentalAgreementForm(sampleData()).text
        expect([f['Free Miles'], f['Miles Free Per Day'], f['additional rate of']]).toEqual(['400', '200', '0.35'])
        const u = rentalAgreementForm(sampleData({ mileage: { unlimited: true, milesIncluded: 400, perDay: 200, perMileFee: 0.35 } })).text
        expect(u['Free Miles']).toBe('Unlimited')
    })

    it('fills the checks and works out the miles once both are in', () => {
        const form = rentalAgreementForm(sampleData({
            pickup: { odometer: 50000, fuel: 'F', damageNotes: 'Scratch on rear bumper', returnedAt: null },
            return: { odometer: 50450, fuel: '3/4', damageNotes: null, returnedAt: '2026-12-12T16:30:00Z' },
        }))
        expect(form.text['Miles Out']).toBe('50,000')
        expect(form.text['Total Miles']).toBe('450')
        expect(form.text['Excess Miles']).toBe('50')
        expect(form.checks).toEqual(['Gas Out F', 'Gas In 3/4'])
        expect(form.damage).toBe('Scratch on rear bumper')
    })

    it('names the rental company, which B-105 page 1 has no field for', () => {
        expect(rentalAgreementForm(sampleData()).companyLines).toContain('Bluefin Rentals LLC')
    })
})

const GINA_SIGNS = { name: 'Gina Guest', email: 'g@x', signedAt: '2026-12-03T17:00:00Z', ip: '1.2.3.4', userAgent: 'test', role: 'renter' as const, driverId: null }

describe('buildAgreementPdf', () => {
    it('builds a flattened PDF: page 1 filled, our terms, the signature record', async () => {
        const bytes = await buildAgreementPdf(sampleData(), { signers: [{ ...GINA_SIGNS, png: signaturePngFromDataUrl(SIGNATURE) }] })
        const doc = await PDFDocument.load(bytes)
        expect(doc.getPageCount()).toBe(3)
        expect(doc.getForm().getFields()).toHaveLength(0)
    })

    it('has no signature record until someone signs', async () => {
        expect((await PDFDocument.load(await buildAgreementPdf(sampleData(), { preview: true }))).getPageCount()).toBe(2)
    })

    // To look at a filled copy: AGREEMENT_PREVIEW=/some/file.pdf npx vitest run tests/rental-agreement.test.ts
    it.runIf(!!process.env.AGREEMENT_PREVIEW)('writes a filled sample for checking by eye', async () => {
        const { writeFileSync } = await import('node:fs')
        const png = signaturePngFromDataUrl(process.env.AGREEMENT_SIGNATURE ?? SIGNATURE)
        const data = sampleData({
            driver: { ...sampleData().renter, firstName: 'DAN', lastName: 'DRIVER', licenseNumber: 'D555' },
            otherDrivers: ['Ed Extra'],
            rental: { billableDays: 2, averageDayRate: 60, extrasAndFees: 25, tax: 22.89, total: 167.89, hasDrivers: true },
            extension: { end: '2026-12-13T16:00:00Z', amount: 64.5 },
            replacement: { unit: '7', makeModel: 'Toyota Camry', year: 2020, color: 'White', vin: '4T1B11HK0LU000000', plate: 'XYZ789' },
            pickup: { odometer: 50000, fuel: 'F', damageNotes: 'Scratch on rear bumper\nChip in windshield', returnedAt: null },
            return: { odometer: 50450, fuel: '3/4', damageNotes: null, returnedAt: '2026-12-12T16:30:00Z' },
            closeout: { excessMilesCharge: 17.5, otherCharges: 0, gas: 30, credits: 0, taxable: 47.5, tax: 4.2, totalDue: 51.7, deposit: '$250 hold, released', refund: 0, owes: 0, paidInFullAt: '2026-12-13T16:00:00Z' },
        })
        writeFileSync(process.env.AGREEMENT_PREVIEW!, await buildAgreementPdf(data, {
            agent: 'Approved by Olive Owner for Bluefin Rentals LLC, Dec 4, 2026',
            blockDriverId: 'dan',
            signers: [
                { ...GINA_SIGNS, png },
                { ...GINA_SIGNS, name: 'Dan Driver', role: 'driver', driverId: 'dan', png },
                { ...GINA_SIGNS, name: 'Ed Extra', role: 'driver', driverId: 'ed', png },
            ],
        }))
    })

    it('copes with names outside the PDF fonts', async () => {
        expect(pdfSafe('Zoë Łukasz 李')).toBe('Zoe ukasz ')
        await buildAgreementPdf(sampleData({ renter: { ...sampleData().renter, firstName: 'Łukasz', lastName: '李' } }))
    })

    it('draws the renter and the first driver on page 1, and every signature on page 3', async () => {
        const png = signaturePngFromDataUrl(SIGNATURE)
        const bytes = await buildAgreementPdf(sampleData(), {
            blockDriverId: 'dan',
            signers: [
                { ...GINA_SIGNS, png },
                { ...GINA_SIGNS, name: 'Dan Driver', role: 'driver', driverId: 'dan', png },
                { ...GINA_SIGNS, name: 'Ed Extra', role: 'driver', driverId: 'ed', png },
            ],
        })
        expect(await imagesIn(bytes, 0)).toBe(2)
        expect(await imagesIn(bytes, 2)).toBe(3)
    })

    it("writes a signature in its box only when its drawing wasn't kept", () => {
        const png = signaturePngFromDataUrl(SIGNATURE)
        expect(boxText({ signers: [{ ...GINA_SIGNS, png }] }).renter).toBeNull()
        expect(boxText({ signers: [{ ...GINA_SIGNS, png: null }] }).renter).toMatch(/Signed electronically by Gina Guest/)
    })
})

describe("page 1's Day rate", () => {
    it("is the trip's average day price: weekend and busy days in, extras and the pickup fee out", async () => {
        world('2026-12-04T15:00:00Z')
        // Fri 10am to Mon 10am Central: billed Fri and Sat (weekend, x1.5) and
        // Sun (a busy day, x1.4), on a $60 car, with a child seat.
        const quote = calculateTripPrice({
            startDate: '2026-12-11', startTime: '10:00', endDate: '2026-12-14', endTime: '10:00',
            basePricePerDay: 60,
            pricingRules: { busyMultiplier: 1.4, slowMultiplier: 1, weekendMultiplier: 1.5, weekendDays: [5, 6], periods: [{ kind: 'busy', startDate: '2026-12-13', endDate: '2026-12-13' }] },
            bookingRate: 'non-refundable',
            extraIds: ['child-seat'],
            today: '2026-11-01',
        })
        const { booking } = paidTrip({ start: '2026-12-11T16:00:00Z', end: '2026-12-14T16:00:00Z', bookedAt: '2026-12-04T15:00:00Z' })
        Object.assign(h.db.find('bookings', booking.id)!, { price_quote: { version: 2, ...quote }, total_price: quote.total })

        const { data } = await loadAgreementData(h.db as any, booking.id)
        const days = data.rental.billableDays
        const tripDays = quote.preTaxTotal - quote.extrasTotal - quote.pickupFee
        expect(days).toBe(3)
        expect(quote.extrasTotal).toBeGreaterThan(0)
        expect(data.rental.averageDayRate).not.toBe(60)
        // Rounded to the cent, so days x rate is within half a cent a day.
        expect(Math.abs(data.rental.averageDayRate * days - tripDays)).toBeLessThanOrEqual(days * 0.005 + 1e-9)
        expect(rentalAgreementForm(data).text['NotesPayment Information']).toContain("Day rate is the trip's average over 3 days.")
    })
})

describe('the terms on page 2', () => {
    const terms = agreementTerms({ legalName: 'Bluefin Rentals LLC', website: 'test.bluefin', termsVersion: 'v9' })
    const text = terms.map(t => `${t.number}. ${t.heading} ${t.body}`).join('\n')

    it("keep B-105's eleven sections, in order", () => {
        expect(terms.map(t => t.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
    })

    it('name us, the minimum age and the terms version from the code', () => {
        expect(text).toContain('"We", "our" or "us" means Bluefin Rentals LLC.')
        expect(text).toContain(`IS AT LEAST AGE ${MIN_DRIVER_AGE_YEARS}`)
        expect(text).toContain('(version v9,')
        expect(text).toContain('the Terms of Service govern')
    })

    it('carry the edits: no rental office, no returned-check fee, no $350 cleaning cap', () => {
        expect(text).not.toMatch(/rental office|returned unpaid|\$350|reverse side|on the reverse/)
        expect(text).toContain('including rideshare and delivery driving')
        expect(text).toContain(`at least ${agreementMoney(SMOKING_FEE_MINIMUM).replace(/\.00$/, '')}`)
        expect(text).toMatch(/loss of use, diminished value/)
        expect(text).toContain('caused by a pet')
    })
})

// ── The flow: insurance, signature, the owners' review, the code ────────────

const START = '2026-12-10T16:00:00Z'
const END = '2026-12-12T16:00:00Z'

function bookedTrip(o: { bookedAt?: string; start?: string; end?: string; status?: string } = {}) {
    const { booking } = paidTrip({ start: o.start ?? START, end: o.end ?? END, bookedAt: o.bookedAt ?? '2026-12-03T16:00:00Z', status: o.status })
    h.db.find('bookings', booking.id)!.deposit_waived_at = '2026-12-03T16:00:00Z'
    return booking
}

async function addInsurance(bookingId: string, over: Partial<Parameters<typeof submitInsurance>[0]['data']> = {}) {
    const path = `users/${GUEST}/upload-1/1.pdf`
    h.db.bucket('insurance-documents').set(path, new Uint8Array([1]))
    return submitInsurance({
        data: {
            bookingId, company: 'Acme Mutual', policyNumber: 'POL-9876', contactName: null,
            contactPhone: '800-555-0100', proofKind: 'declarations', paths: [path], authorized: true, ...over,
        },
    })
}

const sign = (bookingId: string) =>
    signRentalAgreement({ data: { bookingId, name: 'Gina Guest', signature: SIGNATURE, consent: true } })

const lockbox = (bookingId: string) => guestLockboxCode(h.db as any, h.db.find('bookings', bookingId) as any)

/** How many drawn signatures a stored version has on a page. */
const imagesOn = (pdfPath: string, pageIndex: number) => imagesIn(h.db.bucket(RENTAL_AGREEMENTS_BUCKET).get(pdfPath)!, pageIndex)

describe('insurance and the rental agreement', () => {
    function setup() {
        world('2026-12-04T15:00:00Z')
        h.db.insert('car_secrets', { car_id: CAR, lockbox_code: '4821' })
        signIn(GUEST)
        return bookedTrip()
    }

    it('withholds the code until the insurance is verified and the agreement signed', async () => {
        const booking = setup()
        expect((await getTripRequirements({ data: booking.id })).readiness).toBe('needs-insurance')
        expect(await lockbox(booking.id)).toBeNull()

        await addInsurance(booking.id)
        expect((await getTripRequirements({ data: booking.id })).readiness).toBe('needs-signature')
        await sign(booking.id)
        expect((await getTripRequirements({ data: booking.id })).readiness).toBe('verifying')
        expect(await lockbox(booking.id)).toBeNull()

        signIn(ADMIN)
        await reviewInsurance({ data: { bookingId: booking.id, decision: 'verify', policyEndDate: '2027-06-01' } })
        expect((await getTripRequirements({ data: booking.id })).readiness).toBe('ready')
        expect(await lockbox(booking.id)).toBe('4821')
    })

    it('adds a version with the replacement car after a swap, and with the new end after an extension', async () => {
        const booking = setup()
        await addInsurance(booking.id)
        await sign(booking.id)
        const signedBefore = structuredClone(h.db.rows('rental_agreements')[0])

        await performVehicleSwap(h.db as any, { bookingId: booking.id, toCarId: 7, reason: 'The Jeep needs a new tyre.', adminId: ADMIN })
        const afterSwap = h.db.rows('rental_agreements').at(-1)!
        expect(afterSwap).toMatchObject({ kind: 'amendment', role: 'renter', created_by: ADMIN })
        expect(afterSwap.fields.text['Make  Model_2']).toMatch(/Camry/)
        // The renter's signature is carried onto the new version, drawn as signed.
        expect(afterSwap.fields.text['Customers Signature X']).toBeUndefined()
        expect(await imagesOn(afterSwap.pdf_path, 0)).toBe(1)

        await startExtension(h.db as any, {
            bookingId: booking.id, newEndDate: '2026-12-13', newEndTime: '10:00', createdBy: GUEST, callerIsAdmin: false,
        })
        const afterExtension = h.db.rows('rental_agreements').at(-1)!
        expect(afterExtension.kind).toBe('amendment')
        expect(afterExtension.fields.text['Extend To Date']).toMatch(/Dec 13/)
        expect(afterExtension.fields.text['Extended Rate']).toMatch(/^\$/)

        // The signed version itself never changes.
        expect(h.db.rows('rental_agreements')[0]).toEqual(signedBefore)
    })

    it('adds no version for a swap before the renter has signed', async () => {
        const booking = setup()
        await performVehicleSwap(h.db as any, { bookingId: booking.id, toCarId: 7, reason: 'The Jeep needs a new tyre.', adminId: ADMIN })
        expect(h.db.rows('rental_agreements')).toHaveLength(0)
    })

    it('stores the signed PDF and a countersigned version on approval, never rewriting one', async () => {
        const booking = setup()
        await addInsurance(booking.id)
        await sign(booking.id)
        const [signed] = h.db.rows('rental_agreements')
        expect(signed).toMatchObject({ kind: 'signed', role: 'renter', signed_name: 'Gina Guest', signer_ip: '203.0.113.7' })
        const stored = h.db.bucket(RENTAL_AGREEMENTS_BUCKET).get(signed!.pdf_path)!
        expect((await PDFDocument.load(stored)).getPageCount()).toBe(3)
        // The drawing is kept on its own, for every later version to draw.
        expect(h.db.bucket(RENTAL_AGREEMENTS_BUCKET).get(signaturePath(booking.id, signed!.id))).toEqual(signaturePngFromDataUrl(SIGNATURE))

        signIn(ADMIN)
        await reviewInsurance({ data: { bookingId: booking.id, decision: 'verify', policyEndDate: '2027-06-01' } })
        expect(h.db.rows('rental_agreements').map(r => r.kind)).toEqual(['signed', 'countersigned'])
        expect(h.db.bucket(RENTAL_AGREEMENTS_BUCKET).get(signed!.pdf_path)).toBe(stored)
    })

    it("shows the guest only the current version, with the approval drawn beside their signature; the owners every one", async () => {
        const booking = setup()
        await addInsurance(booking.id)
        await sign(booking.id)
        signIn(ADMIN)
        await reviewInsurance({ data: { bookingId: booking.id, decision: 'verify', policyEndDate: '2027-06-01' } })
        const [signed, approved] = h.db.rows('rental_agreements')

        // The approved version carries the renter's drawing, not a typed line.
        expect(approved!.fields.text['Customers Signature X']).toBeUndefined()
        expect(approved!.fields.text['Agents Signature X']).toMatch(/^Approved by /)
        expect(await imagesOn(approved!.pdf_path, 0)).toBe(1)

        expect((await getTripRequirements({ data: booking.id })).agreements.map(a => a.id)).toEqual([signed!.id, approved!.id])
        signIn(GUEST)
        expect((await getTripRequirements({ data: booking.id })).agreements.map(a => a.id)).toEqual([approved!.id])
    })

    it('emails the owners on signing and the guest once, with the code, on approval', async () => {
        const booking = setup()
        await addInsurance(booking.id)
        await sign(booking.id)
        expect(h.emails.map(e => e.subject)).toEqual([expect.stringMatching(/^\[Bluefin\] Verify insurance/)])

        signIn(ADMIN)
        await reviewInsurance({ data: { bookingId: booking.id, decision: 'verify', policyEndDate: '2027-06-01' } })
        await reviewInsurance({ data: { bookingId: booking.id, decision: 'verify', policyEndDate: '2027-06-01' } })
        const toGuest = h.emails.filter(e => e.to === 'gina@test.bluefin')
        expect(toGuest).toHaveLength(1)
        expect(toGuest[0]!.subject).toMatch(/is ready/)
        expect(toGuest[0]!.text).toContain('(4821)')
    })

    it('signs once, even twice in a row', async () => {
        const booking = setup()
        await addInsurance(booking.id)
        await Promise.all([sign(booking.id), sign(booking.id)])
        expect(h.db.rows('rental_agreements').filter(r => r.kind === 'signed')).toHaveLength(1)
        // One PDF and one drawing: the loser's files are removed.
        expect(h.db.bucket(RENTAL_AGREEMENTS_BUCKET).size).toBe(2)
    })

    it('lets only the renter sign, and only an active trip', async () => {
        const booking = setup()
        await expect(sign(booking.id)).rejects.toThrow(/insurance first/)
        await addInsurance(booking.id)
        signIn(ADMIN)
        await expect(sign(booking.id)).rejects.toThrow(/Only the renter/)
        signIn(OTHER_GUEST)
        await expect(sign(booking.id)).rejects.toThrow(/Not authorized/)
        signIn(GUEST)
        h.db.find('bookings', booking.id)!.status = 'canceled'
        await expect(sign(booking.id)).rejects.toThrow(/no longer active/)
        await expect(signRentalAgreement({ data: { bookingId: booking.id, name: 'Gina', signature: SIGNATURE, consent: true } })).rejects.toThrow()
    })

    it('refuses an upload path outside the renter\'s folder', async () => {
        const booking = setup()
        await expect(addInsurance(booking.id, { paths: [`users/${OTHER_GUEST}/x/1.pdf`] })).rejects.toThrow(/Invalid file/)
        await expect(addInsurance(booking.id, { paths: [`users/${GUEST}/../${OTHER_GUEST}/1.pdf`] })).rejects.toThrow(/Invalid file/)
        await expect(addInsurance(booking.id, { authorized: false })).rejects.toThrow(/contact your insurer/)
    })

    it('a rejection emails the reason and asks again; a new submission is signed afresh', async () => {
        const booking = setup()
        await addInsurance(booking.id)
        await sign(booking.id)
        signIn(ADMIN)
        await reviewInsurance({ data: { bookingId: booking.id, decision: 'reject', reason: 'The policy has lapsed.' } })
        expect(h.emails.at(-1)!.text).toContain('The policy has lapsed.')
        signIn(GUEST)
        const view = await getTripRequirements({ data: booking.id })
        expect(view.readiness).toBe('needs-insurance')
        expect(view.insurance?.rejectionReason).toBe('The policy has lapsed.')

        await addInsurance(booking.id, { policyNumber: 'NEW-1' })
        expect((await getTripRequirements({ data: booking.id })).readiness).toBe('needs-signature')
        await sign(booking.id)
        expect(h.db.rows('rental_agreements').filter(r => r.kind === 'signed')).toHaveLength(2)
    })

    it('asks before approving a policy that ends before the trip does', async () => {
        const booking = setup()
        await addInsurance(booking.id)
        signIn(ADMIN)
        expect(await reviewInsurance({ data: { bookingId: booking.id, decision: 'verify', policyEndDate: '2026-12-11' } }))
            .toEqual({ needsConfirmation: expect.any(String) })
        expect(h.db.rows('customer_insurance')[0]!.status).toBe('submitted')
        await reviewInsurance({ data: { bookingId: booking.id, decision: 'verify', policyEndDate: '2026-12-11', endsBeforeTripConfirmed: true } })
        expect(h.db.rows('customer_insurance')[0]!.status).toBe('verified')
    })

    it('reuses verified insurance whose policy period covers the next trip, without another review', async () => {
        const first = setup()
        await addInsurance(first.id)
        await sign(first.id)
        signIn(ADMIN)
        await reviewInsurance({ data: { bookingId: first.id, decision: 'verify', policyEndDate: '2027-01-31' } })

        signIn(GUEST)
        const next = bookedTrip({ start: '2027-01-20T16:00:00Z', end: '2027-01-22T16:00:00Z', bookedAt: '2026-12-04T15:00:00Z' })
        const view = await getTripRequirements({ data: next.id })
        expect(view.reusable?.policyLast4).toBe('9876')
        await reuseInsurance({ data: { bookingId: next.id, insuranceId: view.reusable!.id } })
        await sign(next.id)
        expect((await getTripRequirements({ data: next.id })).readiness).toBe('ready')
        expect(h.emails.some(e => /Insurance reused/.test(e.subject))).toBe(true)

        // Not past the policy's end.
        const later = bookedTrip({ start: '2027-02-20T16:00:00Z', end: '2027-02-22T16:00:00Z', bookedAt: '2026-12-04T15:00:00Z' })
        expect((await getTripRequirements({ data: later.id })).reusable).toBeNull()
        await expect(reuseInsurance({ data: { bookingId: later.id, insuranceId: view.reusable!.id } })).rejects.toThrow(/doesn't cover/)
    })

    // Liam, 2026-12-08: "No, it's changed" left the old policy verified, and reuse
    // took the verified policy ending last, so the next trip could offer back the
    // policy the guest had just said changed.
    it('offers only the newest policy: a replaced one is never offered again, even if it runs longer', async () => {
        const first = setup()
        await addInsurance(first.id, { policyNumber: 'OLD-0001' })
        await sign(first.id)
        signIn(ADMIN)
        await reviewInsurance({ data: { bookingId: first.id, decision: 'verify', policyEndDate: '2027-06-30' } })

        // Second trip: "No, it's changed", a new policy, verified with an earlier end.
        signIn(GUEST)
        const second = bookedTrip({ start: '2027-01-20T16:00:00Z', end: '2027-01-22T16:00:00Z', bookedAt: '2026-12-04T15:00:00Z' })
        expect((await getTripRequirements({ data: second.id })).reusable?.policyLast4).toBe('0001')
        await addInsurance(second.id, { policyNumber: 'NEW-0002' })
        const newId = h.db.find('bookings', second.id)!.insurance_id as string

        // While the new one waits for review, nothing is offered, and the old one can't be forced.
        const third = bookedTrip({ start: '2027-03-01T16:00:00Z', end: '2027-03-03T16:00:00Z', bookedAt: '2026-12-04T15:00:00Z' })
        expect((await getTripRequirements({ data: third.id })).reusable).toBeNull()
        const oldId = h.db.find('bookings', first.id)!.insurance_id as string
        await expect(reuseInsurance({ data: { bookingId: third.id, insuranceId: oldId } })).rejects.toThrow(/doesn't cover/)

        await sign(second.id)
        signIn(ADMIN)
        await reviewInsurance({ data: { bookingId: second.id, decision: 'verify', policyEndDate: '2027-04-30' } })
        signIn(GUEST)
        const view = await getTripRequirements({ data: third.id })
        expect(view.reusable?.id).toBe(newId)
        expect(view.reusable?.policyLast4).toBe('0002')

        // The first trip keeps the policy it was approved on.
        expect(h.db.find('bookings', first.id)!.insurance_id).toBe(oldId)
    })

    it('offers nothing after we reject the newest proof, not the older verified policy', async () => {
        const first = setup()
        await addInsurance(first.id, { policyNumber: 'OLD-0001' })
        await sign(first.id)
        signIn(ADMIN)
        await reviewInsurance({ data: { bookingId: first.id, decision: 'verify', policyEndDate: '2027-06-30' } })

        signIn(GUEST)
        const second = bookedTrip({ start: '2027-01-20T16:00:00Z', end: '2027-01-22T16:00:00Z', bookedAt: '2026-12-04T15:00:00Z' })
        await addInsurance(second.id, { policyNumber: 'NEW-0002' })
        signIn(ADMIN)
        await reviewInsurance({ data: { bookingId: second.id, decision: 'reject', reason: 'Not your name on it.' } })

        signIn(GUEST)
        expect((await getTripRequirements({ data: second.id })).reusable).toBeNull()
    })
})
