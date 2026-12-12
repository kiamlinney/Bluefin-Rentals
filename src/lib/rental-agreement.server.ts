// The rental agreement as a PDF: GMI's B-105 page 1 filled in from the
// database, our edited terms, and the signature record. rental-agreement.ts
// decides what goes in every box; this reads the data, draws it, and stores
// each version (never rewriting one: a signed document is a record, like
// price_quote).
//
// One contract per trip. Every signature's drawing is kept as its own file
// (signaturePath), so each new version draws every signature given so far: the
// renter's and the first driver's in their boxes on page 1, any further
// driver's on page 3. The newest version is the complete one.
//
// Server-only.

import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib'
import b105DataUrl from '../assets/rental-agreement/b105.pdf?inline'
import { TEXT_LOGO, type LogoPaths } from './logo-paths'
import {
    AGREEMENT_TERMS_IS_DRAFT,
    B105_TEXT_FIELDS,
    COMPANY_BOX,
    DAMAGE_LINES,
    FOOTER_BOX,
    RENTAL_ROW_LABEL_X,
    RENTAL_ROW_LABEL_Y,
    SIGNATURE_BOXES,
    SIGNING_CONSENT,
    TITLE_BOX,
    agreementDateTime,
    agreementFooter,
    agreementTerms,
    agreementTitle,
    rentalAgreementForm,
    signedLine,
    type AgreementData,
    type AgreementForm,
    type AgreementPerson,
    type AgreementSignatures,
    type AgreementVehicle,
} from './rental-agreement.ts'
import { BUSINESS, CONTACT_EMAIL, CONTACT_PHONE } from './business.ts'
import { SITE_URL } from './email-template'
import { TERMS_VERSION } from './policies.ts'
import { mileageRateFor, buildReceipt, storedQuote } from './receipt.ts'
import { MILES_INCLUDED_PER_DAY } from './distance.ts'
import { hasUnlimitedMileage } from './extras.ts'
import { loadVehicleSwaps } from './vehicle-swap.server.ts'
import { getStripe } from './payments.server.ts'
import { loadInsurance } from './trip-requirements.server.ts'
import { isFuelLevel } from './inspection.ts'
import type { Car } from '@/types.ts'

type AdminClient = SupabaseClient<any, any, any>

export const RENTAL_AGREEMENTS_BUCKET = 'rental-agreements'

/** Where a signature's drawing is kept: beside its version's PDF, named by that version's id. */
export function signaturePath(bookingId: string, agreementId: string): string {
    return `bookings/${bookingId}/signatures/${agreementId}.png`
}

export type AgreementKind = 'signed' | 'countersigned' | 'amendment' | 'closeout'
export type AgreementRole = 'renter' | 'driver'

export type AgreementRow = {
    id: string
    booking_id: string
    role: AgreementRole
    driver_id: string | null
    signer_user_id: string
    kind: AgreementKind
    insurance_id: string | null
    pdf_path: string
    pdf_sha256: string
    terms_version: string
    signed_name: string | null
    signed_at: string | null
    signer_ip: string | null
    signer_user_agent: string | null
    created_by: string | null
    created_at: string
}

export const AGREEMENT_SELECT =
    'id, booking_id, role, driver_id, signer_user_id, kind, insurance_id, pdf_path, pdf_sha256, terms_version, ' +
    'signed_name, signed_at, signer_ip, signer_user_agent, created_by, created_at'

// ── Reading the trip ────────────────────────────────────────────────────────

const BOOKING_SELECT =
    'id, user_id, car_id, status, created_at, start_time, end_time, total_price, refunded_amount, price_quote, ' +
    'pickup_location, insurance_id, payment_method_id, ' +
    'cars(*), profiles(full_name, phone, address, city, state, zip, email)'

type IdentityRow = {
    first_name: string | null
    last_name: string | null
    dob: string | null
    license_number: string | null
    expiration_date: string | null
    issuing_state: string | null
    address: { line1?: string | null; city?: string | null; state?: string | null; postal_code?: string | null } | null
}

async function identityFor(admin: AdminClient, userId: string | null): Promise<IdentityRow | null> {
    if (!userId) return null
    const { data } = await admin
        .from('customer_identities')
        .select('first_name, last_name, dob, license_number, expiration_date, issuing_state, address, verified_at')
        .eq('user_id', userId)
        .order('verified_at', { ascending: false })
        .limit(1)
    return (data?.[0] as IdentityRow | undefined) ?? null
}

function person(
    identity: IdentityRow | null,
    fallback: { fullName: string | null; line1?: string | null; city?: string | null; state?: string | null; zip?: string | null; phone?: string | null; dob?: string | null },
): AgreementPerson {
    // The address typed at checkout first (it's where they live now); the
    // licence's if none was typed.
    const typed = !!(fallback.line1 || fallback.city)
    const licence = identity?.address ?? null
    return {
        firstName: identity?.first_name ?? null,
        lastName: identity?.last_name ?? null,
        fullName: fallback.fullName,
        address: typed
            ? { line1: fallback.line1 ?? null, city: fallback.city ?? null, state: fallback.state ?? null, zip: fallback.zip ?? null }
            : { line1: licence?.line1 ?? null, city: licence?.city ?? null, state: licence?.state ?? null, zip: licence?.postal_code ?? null },
        phone: fallback.phone ?? null,
        licenseNumber: identity?.license_number ?? null,
        licenseExpiry: identity?.expiration_date ?? null,
        licenseState: identity?.issuing_state ?? null,
        dob: identity?.dob ?? fallback.dob ?? null,
    }
}

async function vehicle(admin: AdminClient, car: Car | null): Promise<AgreementVehicle> {
    if (!car) return { unit: '', makeModel: '', year: null, color: null, vin: null, plate: null }
    const { data: secret } = await admin.from('car_secrets').select('vin').eq('car_id', car.id).maybeSingle()
    return {
        unit: String(car.id),
        makeModel: `${car.make} ${car.model}`,
        year: car.year ?? null,
        color: car.color ?? null,
        vin: (secret?.vin as string | null) ?? null,
        plate: car.license_plate ?? null,
    }
}

/**
 * Everything the agreement shows for this trip, read fresh. `drivers` is every
 * additional driver in the order added: the first fills the form's Additional
 * Driver block, the rest are named in the notes and sign on page 3.
 */
export async function loadAgreementData(
    admin: AdminClient,
    bookingId: string,
): Promise<{ data: AgreementData; booking: any; drivers: { id: string; fullName: string }[] }> {
    const { data: booking, error } = await admin.from('bookings').select(BOOKING_SELECT).eq('id', bookingId).maybeSingle()
    if (error) throw new Error(error.message)
    if (!booking) throw new Error('Booking not found')
    const b = booking as any
    const profile = b.profiles ?? {}

    const [identity, insurance, swaps, drivers, extensions, inspections] = await Promise.all([
        identityFor(admin, b.user_id),
        loadInsurance(admin, b.insurance_id),
        loadVehicleSwaps(admin, b.id),
        admin.from('booking_additional_drivers').select('id, full_name, date_of_birth, user_id, created_at')
            .eq('booking_id', b.id).order('created_at', { ascending: true }),
        admin.from('booking_extensions').select('from_end_time, to_end_time, amount, status, created_at')
            .eq('booking_id', b.id).eq('status', 'confirmed').order('created_at', { ascending: true }),
        admin.from('trip_inspections').select('kind, odometer, fuel, damage_notes, returned_at')
            .eq('booking_id', b.id),
    ])

    const currentCar = b.cars as Car | null
    const originalCar = swaps.pricingCar ?? currentCar
    const swapped = !!swaps.pricingCar && swaps.pricingCar.id !== currentCar?.id

    // The form has one Additional Driver block: the first driver added. The
    // rest are listed in the notes.
    const driverRows = (drivers.data ?? []) as { id: string; full_name: string; date_of_birth: string; user_id: string | null }[]
    const shown = driverRows[0] ?? null
    const driverIdentity = shown ? await identityFor(admin, shown.user_id) : null

    const quote = storedQuote(b)
    const receipt = buildReceipt({ ...b, pricing_car: swaps.pricingCar }, (originalCar ?? currentCar) as Car)
    const perMileFee = originalCar ? mileageRateFor({ ...b, pricing_car: swaps.pricingCar }, originalCar, quote) : 0
    const tripDayTotal = quote
        ? Math.max(0, quote.preTaxTotal - quote.extrasTotal - quote.pickupFee)
        : Number(b.total_price)
    const billableDays = quote?.billableDays ?? receipt.billableDays

    const ext = (extensions.data ?? []) as { from_end_time: string; to_end_time: string; amount: number | string }[]
    const bookedEnd = ext[0]?.from_end_time ?? b.end_time

    let card: AgreementData['card'] = null
    if (b.payment_method_id) {
        try {
            const pm = await getStripe().paymentMethods.retrieve(b.payment_method_id)
            if (pm.card) card = { brand: pm.card.brand, last4: pm.card.last4 }
        } catch (err: any) {
            console.warn('[agreement] could not read the saved card:', err?.message)
        }
    }

    const insp = (inspections.data ?? []) as { kind: string; odometer: number; fuel: string; damage_notes: string | null; returned_at: string | null }[]
    const toInspection = (kind: string) => {
        const row = insp.find(r => r.kind === kind)
        return row && isFuelLevel(row.fuel)
            ? { odometer: row.odometer, fuel: row.fuel, damageNotes: row.damage_notes, returnedAt: row.returned_at }
            : null
    }

    const data: AgreementData = {
        bookingId: b.id,
        company: {
            legalName: BUSINESS.legalName,
            cityLine: `${BUSINESS.city}, ${BUSINESS.region} ${BUSINESS.postalCode}`,
            phone: CONTACT_PHONE,
            email: CONTACT_EMAIL,
            website: SITE_URL.replace(/^https?:\/\//, ''),
        },
        renter: person(identity, {
            fullName: profile.full_name ?? null,
            line1: profile.address, city: profile.city, state: profile.state, zip: profile.zip,
            phone: profile.phone,
        }),
        driver: shown
            ? person(driverIdentity, { fullName: shown.full_name, dob: shown.date_of_birth })
            : null,
        otherDrivers: driverRows.filter(d => d !== shown).map(d => d.full_name),
        insurance: insurance
            ? { company: insurance.company, policyNumber: insurance.policy_number, contactName: insurance.contact_name, contactPhone: insurance.contact_phone }
            : null,
        vehicle: await vehicle(admin, originalCar),
        replacement: swapped ? await vehicle(admin, currentCar) : null,
        tripStart: b.start_time,
        bookedEnd,
        extension: ext.length
            ? { end: ext[ext.length - 1]!.to_end_time, amount: ext.reduce((s, e) => s + Number(e.amount), 0) }
            : null,
        pickupLocation: b.pickup_location || 'Home base',
        mileage: {
            unlimited: hasUnlimitedMileage(quote),
            milesIncluded: receipt.milesIncluded,
            perDay: MILES_INCLUDED_PER_DAY,
            perMileFee,
        },
        rental: {
            billableDays,
            averageDayRate: billableDays > 0 ? Math.round((tripDayTotal / billableDays) * 100) / 100 : tripDayTotal,
            extrasAndFees: quote ? quote.extrasTotal + quote.pickupFee : 0,
            tax: quote?.taxTotal ?? 0,
            total: Number(b.total_price),
            hasDrivers: driverRows.length > 0,
        },
        card,
        termsVersion: TERMS_VERSION,
        pickup: toInspection('pickup'),
        return: toInspection('return'),
        closeout: null,
    }
    return { data, booking: b, drivers: driverRows.map(d => ({ id: d.id, fullName: d.full_name })) }
}

// ── Drawing ─────────────────────────────────────────────────────────────────

let templateBytes: Uint8Array | null = null
function template(): Uint8Array {
    if (!templateBytes) {
        const base64 = b105DataUrl.slice(b105DataUrl.indexOf(',') + 1)
        templateBytes = new Uint8Array(Buffer.from(base64, 'base64'))
    }
    return templateBytes
}

/**
 * The standard PDF fonts only cover Latin-1 (WinAnsi). A name with other
 * letters would make pdf-lib throw, so they're folded to the nearest plain
 * letter or dropped. The database keeps the original.
 */
export function pdfSafe(text: string): string {
    return text
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[‘’]/g, "'")
        .replace(/[“”]/g, '"')
        .replace(/[^\x09\x0a\x0d\x20-\x7e -ÿ–—•·…]/g, '')
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
    const lines: string[] = []
    for (const paragraph of text.split('\n')) {
        let line = ''
        for (const word of paragraph.split(/\s+/)) {
            const next = line ? `${line} ${word}` : word
            if (font.widthOfTextAtSize(next, size) > width && line) {
                lines.push(line)
                line = word
            } else line = next
        }
        lines.push(line)
    }
    return lines
}

function drawLines(page: PDFPage, lines: string[], o: { x: number; y: number; font: PDFFont; size: number; leading?: number }): number {
    let y = o.y
    for (const line of lines) {
        page.drawText(line, { x: o.x, y, size: o.size, font: o.font, color: rgb(0, 0, 0) })
        y -= o.leading ?? o.size * 1.35
    }
    return y
}

export type SignatureRecord = {
    name: string
    email: string | null
    signedAt: string
    ip: string | null
    userAgent: string | null
    role: AgreementRole
}

/** One signature on the trip's agreement: who, when, and the drawing if it was kept. */
export type AgreementSigner = SignatureRecord & {
    /** For a driver, which one (booking_additional_drivers.id). */
    driverId: string | null
    /** The drawing as signed; null for a signature given before drawings were kept (2026-12-07). */
    png: Uint8Array | null
}

export type BuildOptions = {
    /** Every signature so far: the renter's first, then the drivers' in the order they were added. */
    signers?: AgreementSigner[]
    /** Which driver's signature goes in page 1's box: the one in the Additional Driver block. */
    blockDriverId?: string | null
    /** The owners' approval, written in the agent's box. */
    agent?: string | null
    /** Printed across the top of a preview, so it can't pass for a signed copy. */
    preview?: boolean
}

/**
 * What page 1's signature boxes say as text: the agent's approval, and any
 * signature in a box whose drawing wasn't kept. A drawn one is left blank here
 * and drawn over the box.
 */
export function boxText(o: Pick<BuildOptions, 'signers' | 'blockDriverId' | 'agent'>): AgreementSignatures {
    const renter = o.signers?.find(s => s.role === 'renter')
    const driver = o.signers?.find(s => s.role === 'driver' && s.driverId === o.blockDriverId)
    return {
        renter: renter && !renter.png ? signedLine(renter.name, renter.signedAt) : null,
        driver: driver && !driver.png ? signedLine(driver.name, driver.signedAt) : null,
        agent: o.agent ?? null,
    }
}

/** The form's values for these signatures, and their hash for the signature record. */
export function agreementFields(data: AgreementData, options: BuildOptions): { fields: AgreementForm; fieldsHash: string } {
    const fields = rentalAgreementForm(data, boxText(options))
    return { fields, fieldsHash: sha256(JSON.stringify(fields)) }
}

type Run = { text: string; font: PDFFont }

/** Mixed-font text (a bold heading running into its paragraph), wrapped to a width. */
function wrapRuns(runs: Run[], size: number, width: number): Run[][] {
    const lines: Run[][] = []
    let line: Run[] = []
    let lineWidth = 0
    const space = (font: PDFFont) => font.widthOfTextAtSize(' ', size)
    for (const run of runs) {
        for (const word of run.text.split(/\s+/).filter(Boolean)) {
            const w = run.font.widthOfTextAtSize(word, size)
            const gap = line.length ? space(run.font) : 0
            if (line.length && lineWidth + gap + w > width) {
                lines.push(line)
                line = []
                lineWidth = 0
            }
            line.push({ text: word, font: run.font })
            lineWidth += (line.length > 1 ? space(run.font) : 0) + w
        }
    }
    if (line.length) lines.push(line)
    return lines
}

function drawRunLine(page: PDFPage, line: Run[], x: number, y: number, size: number) {
    let cx = x
    line.forEach((word, i) => {
        if (i > 0) cx += word.font.widthOfTextAtSize(' ', size)
        page.drawText(word.text, { x: cx, y, size, font: word.font, color: rgb(0, 0, 0) })
        cx += word.font.widthOfTextAtSize(word.text, size)
    })
}

/** Page geometry for our pages: GMI's page 2 margins. */
const PAGE = { width: 612, height: 792, left: 27, right: 585, top: 750, bottom: 40 } as const

// Draws a logo as vector paths, so it stays sharp at any zoom and in print.
// pdf-lib reads SVG path data with y running down from (x, y), so `y` is the
// logo's top edge.
function drawLogo(page: PDFPage, logo: LogoPaths, o: { right: number; top: number; height: number }) {
    const scale = o.height / logo.height
    const x = o.right - logo.width * scale
    for (const d of logo.paths) page.drawSvgPath(d, { x, y: o.top, scale, color: rgb(0, 0, 0) })
}

export async function buildAgreementPdf(data: AgreementData, options: BuildOptions = {}): Promise<Uint8Array> {
    const doc = await PDFDocument.load(template())
    const helvetica = await doc.embedFont(StandardFonts.Helvetica)
    const bold = await doc.embedFont(StandardFonts.HelveticaBold)
    const form = doc.getForm()
    const { fields: filled, fieldsHash } = agreementFields(data, options)
    const signers = options.signers ?? []

    for (const name of B105_TEXT_FIELDS) {
        const value = filled.text[name]
        if (!value) continue
        const field = form.getTextField(name)
        if (name === 'NotesPayment Information') field.setFontSize(8)
        // Shrink to fit rather than cut off.
        if (name === 'Deposit' || name === 'Extend To Date') field.setFontSize(0)
        field.setText(pdfSafe(value))
    }
    for (const name of filled.checks) form.getCheckBox(name).check()
    form.updateFieldAppearances(helvetica)
    form.flatten()

    const [page1] = doc.getPages()
    if (!page1) throw new Error('The rental agreement template has no pages')
    const white = rgb(1, 1, 1)

    // Our title over GMI's, and our number in the footer's last instruction.
    {
        const [cx, cy, cw, ch] = TITLE_BOX.cover
        page1.drawRectangle({ x: cx, y: cy, width: cw, height: ch, color: white })
        page1.drawText(pdfSafe(agreementTitle(data.company.legalName)), { x: TITLE_BOX.x, y: TITLE_BOX.baseline, size: TITLE_BOX.size, font: bold })
    }
    {
        const [fx, fy, fw, fh] = FOOTER_BOX.cover
        page1.drawRectangle({ x: fx, y: fy, width: fw, height: fh, color: white })
        const text = pdfSafe(agreementFooter(data.company.phone))
        let size: number = FOOTER_BOX.size
        while (bold.widthOfTextAtSize(text, size) > FOOTER_BOX.right - FOOTER_BOX.minX && size > 5) size -= 0.25
        page1.drawText(text, { x: FOOTER_BOX.right - bold.widthOfTextAtSize(text, size), y: FOOTER_BOX.baseline, size, font: bold })
    }

    // The rental company, in the empty box under the insurance block.
    let y = COMPANY_BOX.top
    filled.companyLines.forEach((line, i) => {
        page1.drawText(pdfSafe(line), { x: COMPANY_BOX.x + 6, y, size: i === 0 ? 8 : i === 1 ? 11 : 9, font: i === 1 ? bold : helvetica })
        y -= i === 0 ? 14 : 13
    })

    // The damage list, on the ruled lines; past the fourth line it continues
    // on the signature page (page 3).
    const damageLines = wrap(pdfSafe(filled.damage), helvetica, 8, DAMAGE_LINES.width)
    const fits = damageLines.length <= DAMAGE_LINES.baselines.length
    const shown = fits ? damageLines : [...damageLines.slice(0, DAMAGE_LINES.baselines.length - 1), '(continued on page 3)']
    shown.forEach((line, i) => {
        page1.drawText(line, { x: DAMAGE_LINES.x, y: DAMAGE_LINES.baselines[i]!, size: 8, font: helvetica })
    })

    // Labels for the RENTAL block's three unlabelled rows.
    filled.rentalRowLabels.forEach((label, i) => {
        const size = 8
        const w = helvetica.widthOfTextAtSize(label, size)
        page1.drawText(label, { x: RENTAL_ROW_LABEL_X + 64 - w, y: RENTAL_ROW_LABEL_Y[i]!, size, font: helvetica })
    })

    // Drawn signatures in their boxes on page 1: the renter's, and the driver
    // in the Additional Driver block. A signature with no drawing kept is
    // written in its box instead (boxText).
    const inBox: [keyof typeof SIGNATURE_BOXES, AgreementSigner | undefined][] = [
        ['renter', signers.find(s => s.role === 'renter')],
        ['driver', signers.find(s => s.role === 'driver' && s.driverId === options.blockDriverId)],
    ]
    for (const [box, signer] of inBox) {
        if (!signer?.png) continue
        const [x, by, w, h] = SIGNATURE_BOXES[box]
        const image = await doc.embedPng(signer.png)
        const scale = Math.min((w - 24) / image.width, (h - 2) / image.height)
        page1.drawImage(image, { x: x + 20, y: by + 1, width: image.width * scale, height: image.height * scale })
    }

    if (options.preview) {
        page1.drawText('PREVIEW — NOT SIGNED', { x: 300, y: 772, size: 12, font: bold, color: rgb(0.7, 0.1, 0.1) })
    }

    // Page 2: our edit of B-105's terms, in place of GMI's printed page.
    if (doc.getPageCount() > 1) doc.removePage(1)
    const SIZE = 7.6
    const LEADING = 9.3
    let termsPage = doc.insertPage(1, [PAGE.width, PAGE.height])
    let pageIndex = 1
    let ty: number = PAGE.top
    const heading = 'Terms and Conditions'
    termsPage.drawText(heading, { x: (PAGE.width - bold.widthOfTextAtSize(heading, 12)) / 2, y: ty, size: 12, font: bold })
    ty -= 18
    if (AGREEMENT_TERMS_IS_DRAFT) {
        termsPage.drawText('DRAFT: our edit of these terms is waiting on review by our lawyer.', { x: PAGE.left, y: ty, size: SIZE, font: bold })
        ty -= LEADING + 4
    }
    for (const term of agreementTerms({ legalName: data.company.legalName, website: data.company.website, termsVersion: data.termsVersion })) {
        const lines = wrapRuns([
            { text: `${term.number}. ${term.heading}`, font: bold },
            { text: pdfSafe(term.body), font: helvetica },
        ], SIZE, PAGE.right - PAGE.left)
        for (const line of lines) {
            if (ty < PAGE.bottom) {
                termsPage = doc.insertPage(++pageIndex, [PAGE.width, PAGE.height])
                ty = PAGE.top
            }
            drawRunLine(termsPage, line, PAGE.left, ty, SIZE)
            ty -= LEADING
        }
        ty -= 4
    }
    termsPage.drawText('Based on FORM B-105 REV 2023', { x: PAGE.left, y: 22, size: 7, font: helvetica })

    // Page 3: the signature record, once anyone has signed. Every signature,
    // with its drawing; a driver past the first signs here, not on page 1.
    if (signers.length > 0 || !fits) {
        let record = doc.addPage([PAGE.width, PAGE.height])
        let cy = 740
        const room = (needed: number) => {
            if (cy - needed < PAGE.bottom) {
                record = doc.addPage([PAGE.width, PAGE.height])
                cy = 740
            }
        }
        const row = (label: string, value: string) => {
            room(14)
            record.drawText(label, { x: 54, y: cy, size: 9, font: bold })
            cy = drawLines(record, wrap(pdfSafe(value), helvetica, 9.5, 360), { x: 200, y: cy, font: helvetica, size: 9.5 }) - 4
        }

        // Our logo top right, its foot level with the heading (chosen
        // 2026-12-10). Only here: page 1 stays the bare form.
        drawLogo(record, TEXT_LOGO, { right: PAGE.width - 54, top: cy + 30, height: 30 })
        record.drawText('Signatures', { x: 54, y: cy, size: 16, font: bold })
        cy -= 18
        record.drawText(pdfSafe(`${agreementTitle(data.company.legalName)} · Reservation #${data.bookingId.slice(0, 8).toUpperCase()}`), { x: 54, y: cy, size: 10, font: helvetica })
        cy -= 26

        for (const signer of signers) {
            room(110)
            const title = signer.role === 'renter'
                ? 'Renter'
                : signer.driverId === options.blockDriverId ? 'Additional driver (page 1)' : 'Additional driver'
            record.drawText(pdfSafe(`${title}: ${signer.name}`), { x: 54, y: cy, size: 11, font: bold })
            cy -= 8
            if (signer.png) {
                const image = await doc.embedPng(signer.png)
                const scale = Math.min(220 / image.width, 46 / image.height)
                record.drawImage(image, { x: 200, y: cy - image.height * scale, width: image.width * scale, height: image.height * scale })
                record.drawLine({ start: { x: 200, y: cy - 48 }, end: { x: 440, y: cy - 48 }, thickness: 0.5, color: rgb(0.6, 0.6, 0.6) })
                cy -= 60
            } else {
                cy -= 14
                row('Signature', 'Signed electronically; the drawing is on the version signed then.')
            }
            row('Account email', signer.email ?? '')
            row('Signed at', `${agreementDateTime(signer.signedAt)} (${signer.signedAt})`)
            row('IP address', signer.ip ?? 'not recorded')
            row('Browser', signer.userAgent ?? 'not recorded')
            cy -= 12
        }

        if (options.agent) {
            room(30)
            row('For us', options.agent)
            cy -= 8
        }
        row('Terms version', data.termsVersion)
        row('Agreement data hash (SHA-256)', fieldsHash)
        row('Consent', `Each signer ticked: "${SIGNING_CONSENT}"`)

        if (!fits) {
            room(40)
            cy -= 10
            record.drawText('Damage noted at pickup (continued from page 1)', { x: 54, y: cy, size: 10.5, font: bold })
            cy = drawLines(record, wrap(pdfSafe(filled.damage), helvetica, 10, 504), { x: 54, y: cy - 16, font: helvetica, size: 10 })
        }
    }

    return doc.save()
}

// ── Versions ────────────────────────────────────────────────────────────────

function sha256(bytes: Uint8Array | string): string {
    return createHash('sha256').update(bytes).digest('hex')
}

export async function loadAgreements(admin: AdminClient, bookingId: string): Promise<AgreementRow[]> {
    const { data, error } = await admin
        .from('rental_agreements')
        .select(AGREEMENT_SELECT)
        .eq('booking_id', bookingId)
        .order('created_at', { ascending: true })
    if (error) throw new Error(error.message)
    return (data ?? []) as unknown as AgreementRow[]
}

/** The renter's signature on this trip's current insurance, if given. */
export function renterSignature(rows: AgreementRow[], insuranceId: string | null): AgreementRow | null {
    return rows.find(r => r.kind === 'signed' && r.role === 'renter' && r.insurance_id === insuranceId) ?? null
}

export class AlreadySignedError extends Error {
    constructor() {
        super('This agreement is already signed.')
    }
}

/**
 * Every signature on the trip's agreement so far, drawings included: the
 * renter's for the current insurance submission, then each driver still on the
 * trip, in the order they were added. A drawing that can't be read (versions
 * signed before 2026-12-07 kept none) is written out instead.
 */
export async function loadSigners(
    admin: AdminClient,
    rows: AgreementRow[],
    o: { insuranceId: string | null; driverIds: string[] },
): Promise<AgreementSigner[]> {
    const renter = renterSignature(rows, o.insuranceId)
    const drivers = o.driverIds
        .map(id => rows.find(r => r.kind === 'signed' && r.role === 'driver' && r.driver_id === id))
        .filter((r): r is AgreementRow => !!r)
    const signed = [...(renter ? [renter] : []), ...drivers]
    if (signed.length === 0) return []

    const { data: profiles } = await admin.from('profiles').select('id, email').in('id', signed.map(r => r.signer_user_id))
    const emails = new Map(((profiles ?? []) as { id: string; email: string | null }[]).map(p => [p.id, p.email]))
    const storage = admin.storage.from(RENTAL_AGREEMENTS_BUCKET)

    return Promise.all(signed.map(async (r): Promise<AgreementSigner> => {
        const { data: blob } = await storage.download(signaturePath(r.booking_id, r.id))
        return {
            name: r.signed_name ?? '',
            email: emails.get(r.signer_user_id) ?? null,
            signedAt: r.signed_at ?? r.created_at,
            ip: r.signer_ip,
            userAgent: r.signer_user_agent,
            role: r.role,
            driverId: r.driver_id,
            png: blob ? new Uint8Array(await blob.arrayBuffer()) : null,
        }
    }))
}

/**
 * The owners' line in the agent's box: from the approval of the current
 * insurance submission, as it was written then.
 */
async function approvalLine(admin: AdminClient, rows: AgreementRow[], insuranceId: string | null): Promise<string | null> {
    const approval = [...rows].reverse().find(r => r.kind === 'countersigned' && r.insurance_id === insuranceId)
    if (!approval) return null
    const { data } = await admin.from('rental_agreements').select('fields').eq('id', approval.id).maybeSingle()
    const written = (data as { fields?: { text?: Record<string, string> } } | null)?.fields?.text?.['Agents Signature X']
    return written || `Approved by ${BUSINESS.legalName}, ${agreementDateTime(approval.created_at)}`
}

/**
 * Builds, stores and records one version of the trip's agreement, carrying
 * every signature given so far, plus `signature` if this version is someone
 * signing. The PDF (and the new drawing) go up first under a fresh id; if the
 * row can't be written (a second signature racing this one hits the unique
 * index) the files are removed again.
 */
export async function createAgreementVersion(
    admin: AdminClient,
    o: {
        bookingId: string
        kind: AgreementKind
        role: AgreementRole
        driverId?: string | null
        signerUserId: string
        createdBy?: string | null
        /** For kind 'signed': the new signature. */
        signature?: (SignatureRecord & { png: Uint8Array }) | null
        /** The owners' approval line; read off the latest approval when left out. */
        agent?: string | null
        closeout?: AgreementData['closeout']
    },
): Promise<AgreementRow> {
    const { data, booking, drivers } = await loadAgreementData(admin, o.bookingId)
    if (o.closeout) data.closeout = o.closeout
    const rows = await loadAgreements(admin, o.bookingId)
    const driverIds = drivers.map(d => d.id)
    const signers = await loadSigners(admin, rows, { insuranceId: booking.insurance_id, driverIds })
    if (o.signature) {
        const mine: AgreementSigner = { ...o.signature, role: o.role, driverId: o.role === 'driver' ? o.driverId ?? null : null }
        const others = signers.filter(s => !(s.role === mine.role && s.driverId === mine.driverId))
        // Renter first, then drivers in the order added.
        signers.splice(0, signers.length, ...[...others, mine].sort((a, b) => rank(a) - rank(b)))
    }
    function rank(s: AgreementSigner): number {
        return s.role === 'renter' ? -1 : driverIds.indexOf(s.driverId ?? '')
    }
    const options: BuildOptions = {
        signers,
        blockDriverId: driverIds[0] ?? null,
        agent: o.agent !== undefined ? o.agent : await approvalLine(admin, rows, booking.insurance_id),
    }
    const { fields } = agreementFields(data, options)
    const pdf = await buildAgreementPdf(data, options)

    const id = crypto.randomUUID()
    const path = `bookings/${o.bookingId}/${id}.pdf`
    const drawing = o.signature ? signaturePath(o.bookingId, id) : null
    const storage = admin.storage.from(RENTAL_AGREEMENTS_BUCKET)
    const { error: uploadError } = await storage.upload(path, pdf, { contentType: 'application/pdf', upsert: false })
    if (uploadError) throw new Error(uploadError.message)
    if (drawing && o.signature) {
        const { error: drawingError } = await storage.upload(drawing, o.signature.png, { contentType: 'image/png', upsert: false })
        if (drawingError) {
            await storage.remove([path]).then(undefined, () => {})
            throw new Error(drawingError.message)
        }
    }

    const { data: row, error } = await admin
        .from('rental_agreements')
        .insert({
            id,
            booking_id: o.bookingId,
            role: o.role,
            driver_id: o.role === 'driver' ? o.driverId : null,
            signer_user_id: o.signerUserId,
            kind: o.kind,
            insurance_id: o.role === 'renter' ? booking.insurance_id : null,
            pdf_path: path,
            pdf_sha256: sha256(pdf),
            fields,
            terms_version: data.termsVersion,
            signed_name: o.signature?.name ?? null,
            signed_at: o.signature?.signedAt ?? null,
            signer_ip: o.signature?.ip ?? null,
            signer_user_agent: o.signature?.userAgent ?? null,
            created_by: o.createdBy ?? null,
        })
        .select(AGREEMENT_SELECT)
        .single()
    if (error || !row) {
        await storage.remove(drawing ? [path, drawing] : [path]).then(undefined, () => {})
        if (error?.code === '23505') throw new AlreadySignedError()
        throw new Error(error?.message ?? 'Could not save the agreement')
    }
    return row as unknown as AgreementRow
}

/**
 * A new version after something changed (approval, a swap, an extension, the
 * checks), carrying every signature given so far, drawn. Never throws: a
 * failed regeneration must not undo the change that caused it.
 */
export async function recordAgreementChange(
    admin: AdminClient,
    bookingId: string,
    kind: Exclude<AgreementKind, 'signed'>,
    o: { createdBy?: string | null; agent?: string | null; closeout?: AgreementData['closeout'] } = {},
): Promise<AgreementRow | null> {
    try {
        const { data: b } = await admin.from('bookings').select('user_id, insurance_id').eq('id', bookingId).maybeSingle()
        if (!b) return null
        const rows = await loadAgreements(admin, bookingId)
        if (!renterSignature(rows, b.insurance_id)) return null // the renter hasn't signed: their signature picks the change up
        return await createAgreementVersion(admin, {
            bookingId,
            kind,
            role: 'renter',
            signerUserId: b.user_id,
            createdBy: o.createdBy ?? null,
            ...(o.agent !== undefined ? { agent: o.agent } : {}),
            closeout: o.closeout ?? null,
        })
    } catch (err: any) {
        console.error(`[agreement] could not record a ${kind} version for ${bookingId}:`, err?.message || err)
        return null
    }
}

/** Short-lived links to stored versions. */
export async function signedAgreementUrls(admin: AdminClient, paths: string[], ttlSeconds = 600): Promise<Map<string, string>> {
    const map = new Map<string, string>()
    if (paths.length === 0) return map
    const { data, error } = await admin.storage.from(RENTAL_AGREEMENTS_BUCKET).createSignedUrls(paths, ttlSeconds)
    if (error) throw new Error(error.message)
    for (const entry of data ?? []) if (entry.path && entry.signedUrl) map.set(entry.path, entry.signedUrl)
    return map
}

/** A data: PNG from the signature pad, as bytes. Refuses anything else. */
export function signaturePngFromDataUrl(dataUrl: string): Uint8Array {
    const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl)
    if (!m) throw new Error('Add your signature: draw it, or upload an image of it.')
    const bytes = new Uint8Array(Buffer.from(m[1]!, 'base64'))
    if (bytes.length < 200) throw new Error('Add your signature: draw it, or upload an image of it.')
    if (bytes.length > 500_000) throw new Error('That signature is too large. Clear it and try again.')
    // The PNG signature bytes.
    if (bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) throw new Error('Add your signature: draw it, or upload an image of it.')
    return bytes
}
