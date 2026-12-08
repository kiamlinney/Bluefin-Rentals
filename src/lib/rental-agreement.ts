// The rental agreement: GMI's form B-105, filled in from the trip, with our
// edited terms.
//
// The owners' insurer, GMI, supplied the form (src/assets/rental-agreement/b105.pdf)
// and said we may edit it (2026-12-04). Three pages:
//   1. GMI's page 1, filled in here, titled with our name, its footer pointing at us;
//   2. B-105's terms as we edited them (agreementTerms below), in place of GMI's page 2;
//   3. the signature record: every signature, and the drawn ones as drawn.
// What we changed and why is ImportantFiles/rental-agreement.md.
//
// One contract per trip (Liam, 2026-12-07): the renter and every additional
// driver sign the same document, and each new version carries every signature.
//
// This module is pure and isomorphic: it decides what goes in every box. The
// trip page shows the same values as an HTML summary before signing (so the
// two can't disagree), and rental-agreement.server.ts draws them into the PDF.
// The server builds the data itself from the database; nothing a browser sends
// becomes a field.

import { formatBusinessDate, formatBusinessDateTime } from './dates.ts'
import { FUEL_LEVELS, type FuelLevel } from './inspection.ts'
import {
    LATE_PAYMENT_FEE_PERCENT_PER_MONTH,
    PET_HAIR_FEE_MINIMUM,
    RECOVERY_FEE_BASE,
    RECOVERY_FEE_PER_MILE,
    SMOKING_FEE_MINIMUM,
    type ChargeRow,
} from './charges.ts'
import { MIN_DRIVER_AGE_YEARS } from './additional-drivers.ts'

// ── The form's fields ───────────────────────────────────────────────────────

/** Every text field on B-105 page 1 that we fill, by its name in the PDF. */
export const B105_TEXT_FIELDS = [
    'CONTRACT',
    'Last Name', 'First Name', 'MI', 'Home Address', 'City', 'State', 'Zip',
    'Home Phone', 'Business Phone', 'Employer', 'City_2', 'State_2',
    'Drivers License No', 'Exp Date', 'State_3', 'Cell Phone', 'Date of Birth',
    'Last Name_2', 'First Name_2', 'Address', 'City_3', 'State_4', 'Zip_2',
    'Drivers License No_2', 'Exp Date_2', 'Date of Birth_2',
    'Insurance Company', 'Phone', 'Agent', 'Phone_2',
    'Extend To Date', 'Extended Rate', 'NotesPayment Information',
    'Unit Number', 'Make  Model', 'Color', 'VIN', 'Tag Number',
    'Make  Model_2', 'Color_2', 'Tag Number_2', 'VIN_2',
    'Date  Time Out', 'Date Due In', 'Date  Time In',
    'Miles In', 'Miles Out', 'Total Miles', 'Free Miles', 'Excess Miles',
    'Mile Radius', 'Miles Free Per Day', 'additional rate of',
    'Day', 'Week', 'Hours', '2nd Driver', 'RENTALRow6', 'RENTALRow7', 'RENTALRow8',
    'has no damage except 1',
    'Excess Miles_2', 'Other Charges', 'Gas', 'Minus Credits', 'Taxable Charges', 'Tax',
    'TOTAL DUE', 'Deposit', 'Refund', 'Customer Owes', 'Date Paid In Full',
    'Customers Signature X', '2nd Drivers Signature X', 'Agents Signature X',
] as const
export type B105TextField = (typeof B105_TEXT_FIELDS)[number]

/**
 * Fields on the form we never fill. The three hidden ones belong to a
 * protection plan ("RCP") this version of the form doesn't print, and we don't
 * sell one. "RCP PER" is the "PER" row of the rental block.
 */
export const B105_UNUSED_FIELDS = [
    'RCP PER', 'through this car rental company for', 'Customer Signature RCP', 'Costomer Signature NO RPC',
] as const

export function gasCheckbox(which: 'Out' | 'In', level: FuelLevel): string {
    return `Gas ${which} ${level}`
}
export const B105_CHECKBOXES = [
    ...FUEL_LEVELS.map(l => gasCheckbox('Out', l)),
    ...FUEL_LEVELS.map(l => gasCheckbox('In', l)),
]

/** Where the signatures go on page 1, as [x, y, width, height] in points. */
export const SIGNATURE_BOXES = {
    renter: [322, 103, 262, 26],
    driver: [322, 69, 262, 23],
    agent: [321, 34, 264, 21],
} as const

/**
 * The empty box on the left of page 1, under the insurance block: the space a
 * protection plan section would use on other versions of the form. We print
 * the rental company there, because B-105 page 2 defines "we" as "the business
 * named on the reverse side" and page 1 has no field for it.
 */
export const COMPANY_BOX = { x: 33, top: 440, width: 250, bottom: 205 } as const

/**
 * The four ruled lines under "has no damage except:". The form's own field
 * there is one box whose text doesn't sit on the rules, so the damage list is
 * drawn on them instead, one item a line, and the field is left empty.
 */
export const DAMAGE_LINES = { x: 312, width: 122, baselines: [302, 286, 270, 254] } as const

/** The three unlabelled rows at the bottom of the RENTAL block: label column x, and each row's y. */
export const RENTAL_ROW_LABEL_X = 443
export const RENTAL_ROW_LABEL_Y = [476, 454, 434] as const

/**
 * Page 1's printed title ("US Choice Auto Rental Systems Rental Contract"),
 * covered and replaced with ours: [x, y, width, height] of the cover, and the
 * baseline to write on. Measured off the template at 3x.
 */
export const TITLE_BOX = { cover: [24, 752, 216, 20], x: 26, baseline: 759, size: 13 } as const

/**
 * Page 1's footer line ("… THEN CALL RENTAL OFFICE"), covered and replaced so
 * it gives our number. Right-aligned where GMI's ends; "FORM B-105 REV 2023" to
 * its left stays.
 */
// `right` is 5pt inside GMI's edge: the standard fonts aren't embedded, and a
// viewer's stand-in Helvetica (macOS's) set it about that much wider.
export const FOOTER_BOX = { cover: [140, 18, 450, 13], right: 580, minX: 140, baseline: 21.5, size: 7.5 } as const

export function agreementTitle(legalName: string): string {
    return `${legalName} Rental Agreement`
}

export function agreementFooter(phone: string): string {
    return `IN CASE OF ACCIDENT CALL POLICE, CALL YOUR INSURANCE COMPANY, THEN TEXT OR CALL US AT ${phone}`
}

// ── What goes in ────────────────────────────────────────────────────────────

export type AgreementPerson = {
    firstName: string | null
    lastName: string | null
    /** Used when the licence name isn't there yet. */
    fullName: string | null
    address: { line1: string | null; city: string | null; state: string | null; zip: string | null }
    phone: string | null
    licenseNumber: string | null
    /** YYYY-MM-DD */
    licenseExpiry: string | null
    licenseState: string | null
    /** YYYY-MM-DD */
    dob: string | null
}

export type AgreementVehicle = {
    unit: string
    makeModel: string
    year: number | null
    color: string | null
    vin: string | null
    plate: string | null
}

export type AgreementInspection = {
    odometer: number
    fuel: FuelLevel
    damageNotes: string | null
    /** Return check only. */
    returnedAt: string | null
}

export type AgreementCloseout = {
    excessMilesCharge: number
    otherCharges: number
    gas: number
    credits: number
    taxable: number
    tax: number
    totalDue: number
    deposit: string
    refund: number
    owes: number
    /** ISO, when nothing was left owing. */
    paidInFullAt: string | null
}

export type AgreementData = {
    bookingId: string
    company: { legalName: string; cityLine: string; phone: string; email: string; website: string }
    renter: AgreementPerson
    /** The first driver added (if any): the form's Additional Driver block. */
    driver: AgreementPerson | null
    /** Everyone else on the trip, by name. The form has room for one driver; they sign on page 3. */
    otherDrivers: string[]
    insurance: { company: string; policyNumber: string; contactName: string | null; contactPhone: string } | null
    vehicle: AgreementVehicle
    /** The car the trip was moved to, after a swap. */
    replacement: AgreementVehicle | null
    tripStart: string
    /** The end as booked; an extension goes in its own box. */
    bookedEnd: string
    extension: { end: string; amount: number } | null
    pickupLocation: string
    mileage: { unlimited: boolean; milesIncluded: number; perDay: number; perMileFee: number }
    rental: {
        billableDays: number
        /** The trip's day prices after discounts, divided by its days. */
        averageDayRate: number
        extrasAndFees: number
        tax: number
        total: number
        hasDrivers: boolean
    }
    card: { brand: string; last4: string } | null
    termsVersion: string
    pickup: AgreementInspection | null
    return: AgreementInspection | null
    closeout: AgreementCloseout | null
}

/** The Rental Return block's fields, as printed. */
export function closeoutText(c: AgreementCloseout): Record<string, string> {
    const text: Record<string, string> = {
        'Excess Miles_2': agreementMoney(c.excessMilesCharge),
        'Other Charges': agreementMoney(c.otherCharges),
        'Gas': agreementMoney(c.gas),
        'Minus Credits': c.credits > 0 ? `-${agreementMoney(c.credits)}` : agreementMoney(0),
        'Taxable Charges': agreementMoney(c.taxable),
        'Tax': agreementMoney(c.tax),
        'TOTAL DUE': agreementMoney(c.totalDue),
        'Deposit': c.deposit,
        'Refund': agreementMoney(c.refund),
        'Customer Owes': agreementMoney(c.owes),
    }
    if (c.paidInFullAt) text['Date Paid In Full'] = formatBusinessDate(c.paidInFullAt, { month: 'short', day: 'numeric', year: 'numeric' })
    return text
}

/**
 * The rental agreement's "Rental Return" block from the trip's charges after
 * checkout (booking_charges). Only what was actually charged: owners' charges
 * by category (mileage → Excess Miles, fuel → Gas, the rest → Other Charges)
 * and any deposit kept. "Refund" is what was refunded of those; "Customer
 * Owes" is what's still unpaid on a pay link. The checkout itself is in the
 * RENTAL block and the notes, so it isn't counted again here.
 */
export function agreementCloseout(
    charges: Pick<ChargeRow, 'kind' | 'category' | 'status' | 'amount' | 'tax_amount' | 'amount_captured' | 'amount_refunded' | 'created_at' | 'settled_at'>[],
    options: { depositWaived: boolean },
): AgreementCloseout {
    const cents = (n: number) => Math.round(n * 100)
    const dollars = (c: number) => c / 100
    const owed = (s: string) => s === 'requires_payment' || s === 'processing'
    const billed = charges.filter(c => c.kind === 'adjustment' && (c.status === 'succeeded' || owed(c.status)))
    const sum = (rows: typeof billed, f: (c: (typeof billed)[number]) => number) => rows.reduce((s, c) => s + cents(f(c)), 0)

    const deposits = charges.filter(c => c.kind === 'deposit').sort((a, b) => a.created_at.localeCompare(b.created_at))
    const kept = deposits.filter(c => c.status === 'succeeded')
    const keptCents = kept.reduce((s, c) => s + cents(c.amount_captured), 0)
    const latest = deposits.filter(c => ['authorized', 'succeeded', 'canceled'].includes(c.status)).at(-1)
    const depositText = options.depositWaived ? 'Waived'
        : kept.length ? `${agreementMoney(dollars(keptCents))} kept`
            : latest?.status === 'authorized' ? `${agreementMoney(latest.amount)} held`
                : latest?.status === 'canceled' ? `${agreementMoney(latest.amount)} released`
                    : 'None'

    const excess = sum(billed.filter(c => c.category === 'mileage'), c => c.amount)
    const gas = sum(billed.filter(c => c.category === 'fuel'), c => c.amount)
    const other = sum(billed.filter(c => c.category !== 'mileage' && c.category !== 'fuel'), c => c.amount) + keptCents
    const taxable = sum(billed.filter(c => c.tax_amount > 0), c => c.amount)
    const tax = sum(billed, c => c.tax_amount)
    const refund = sum(billed, c => c.amount_refunded)
    const owes = sum(billed.filter(c => owed(c.status)), c => c.amount + c.tax_amount)
    const paid = [...billed.filter(c => c.status === 'succeeded'), ...kept].map(c => c.settled_at).filter((d): d is string => !!d).sort()

    return {
        excessMilesCharge: dollars(excess),
        otherCharges: dollars(other),
        gas: dollars(gas),
        credits: 0,
        taxable: dollars(taxable),
        tax: dollars(tax),
        totalDue: dollars(excess + gas + other + tax),
        deposit: depositText,
        refund: dollars(refund),
        owes: dollars(owes),
        paidInFullAt: owes === 0 && paid.length > 0 ? paid.at(-1)! : null,
    }
}

/**
 * Text for the signature boxes on page 1: the owners' approval line, and a
 * signature given before drawings were kept (2026-12-07), written out. A drawn
 * signature is drawn in its box instead.
 */
export type AgreementSignatures = {
    renter?: string | null
    driver?: string | null
    agent?: string | null
}

// ── Formatting ──────────────────────────────────────────────────────────────

export function agreementMoney(amount: number): string {
    return `$${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/** "06/30/2029" from "2029-06-30", the way the form's date boxes read. */
export function agreementDate(key: string | null): string {
    if (!key) return ''
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(key)
    return m ? `${m[2]}/${m[3]}/${m[1]}` : key
}

/** "Dec 5, 2026, 10:00 AM" in the lot's time zone. */
export function agreementDateTime(iso: string): string {
    return formatBusinessDateTime(iso, { month: 'short', day: 'numeric', year: 'numeric' })
}

function miles(n: number): string {
    return n.toLocaleString('en-US')
}

/** First name, middle initial, last name, from what the licence gave us. */
export function splitName(person: AgreementPerson): { first: string; middleInitial: string; last: string } {
    if (person.firstName || person.lastName) {
        const [first = '', ...middle] = (person.firstName ?? '').trim().split(/\s+/)
        return { first, middleInitial: middle[0]?.[0] ?? '', last: (person.lastName ?? '').trim() }
    }
    const parts = (person.fullName ?? '').trim().split(/\s+/).filter(Boolean)
    if (parts.length <= 1) return { first: parts[0] ?? '', middleInitial: '', last: '' }
    return {
        first: parts[0] ?? '',
        middleInitial: parts.length > 2 ? (parts[1]?.[0] ?? '') : '',
        last: parts[parts.length - 1] ?? '',
    }
}

function vehicleName(v: AgreementVehicle): string {
    return v.year ? `${v.makeModel} ${v.year}` : v.makeModel
}

// ── The fields ──────────────────────────────────────────────────────────────

export type AgreementForm = {
    text: Partial<Record<B105TextField, string>>
    /** Checkbox names to tick. */
    checks: string[]
    /** What goes on the damage lines (DAMAGE_LINES), one item a line. */
    damage: string
    /** The rental company box (COMPANY_BOX), one line per entry. */
    companyLines: string[]
    /** Labels for RENTALRow6–8. */
    rentalRowLabels: [string, string, string]
}

/**
 * Every value on page 1. `signatures` are written as text, for versions after
 * the one signed (the signed one carries the drawn signature instead).
 */
export function rentalAgreementForm(data: AgreementData, signatures: AgreementSignatures = {}): AgreementForm {
    const text: Partial<Record<B105TextField, string>> = {}
    const renter = splitName(data.renter)

    text['CONTRACT'] = data.bookingId.slice(0, 8).toUpperCase()

    // Customer
    text['Last Name'] = renter.last
    text['First Name'] = renter.first
    text['MI'] = renter.middleInitial
    text['Home Address'] = data.renter.address.line1 ?? ''
    text['City'] = data.renter.address.city ?? ''
    text['State'] = data.renter.address.state ?? ''
    text['Zip'] = data.renter.address.zip ?? ''
    text['Home Phone'] = data.renter.phone ?? ''
    text['Cell Phone'] = data.renter.phone ?? ''
    text['Drivers License No'] = data.renter.licenseNumber ?? ''
    text['Exp Date'] = agreementDate(data.renter.licenseExpiry)
    text['State_3'] = data.renter.licenseState ?? ''
    text['Date of Birth'] = agreementDate(data.renter.dob)

    // Additional driver
    if (data.driver) {
        const d = splitName(data.driver)
        text['Last Name_2'] = d.last
        text['First Name_2'] = d.middleInitial ? `${d.first} ${d.middleInitial}` : d.first
        text['Address'] = data.driver.address.line1 ?? ''
        text['City_3'] = data.driver.address.city ?? ''
        text['State_4'] = data.driver.address.state ?? ''
        text['Zip_2'] = data.driver.address.zip ?? ''
        text['Drivers License No_2'] = data.driver.licenseNumber ?? ''
        text['Exp Date_2'] = agreementDate(data.driver.licenseExpiry)
        text['Date of Birth_2'] = agreementDate(data.driver.dob)
    }

    // Insurance
    if (data.insurance) {
        text['Insurance Company'] = data.insurance.company
        text['Phone'] = data.insurance.contactName ? '' : data.insurance.contactPhone
        text['Agent'] = data.insurance.contactName ?? ''
        text['Phone_2'] = data.insurance.contactName ? data.insurance.contactPhone : ''
    }

    // Vehicle
    text['Unit Number'] = data.vehicle.unit
    text['Make  Model'] = vehicleName(data.vehicle)
    text['Color'] = data.vehicle.color ?? ''
    text['VIN'] = data.vehicle.vin ?? ''
    text['Tag Number'] = data.vehicle.plate ?? ''
    if (data.replacement) {
        text['Make  Model_2'] = vehicleName(data.replacement)
        text['Color_2'] = data.replacement.color ?? ''
        text['VIN_2'] = data.replacement.vin ?? ''
        text['Tag Number_2'] = data.replacement.plate ?? ''
    }

    // Dates
    text['Date  Time Out'] = agreementDateTime(data.tripStart)
    text['Date Due In'] = agreementDateTime(data.bookedEnd)
    if (data.extension) {
        // No year: the box is short, and the trip's dates are beside it.
        text['Extend To Date'] = formatBusinessDateTime(data.extension.end)
        text['Extended Rate'] = agreementMoney(data.extension.amount)
    }

    // Mileage
    if (data.mileage.unlimited) {
        text['Free Miles'] = 'Unlimited'
        text['Miles Free Per Day'] = 'Unlimited'
        text['additional rate of'] = '0.00'
    } else {
        text['Free Miles'] = miles(data.mileage.milesIncluded)
        text['Miles Free Per Day'] = miles(data.mileage.perDay)
        text['additional rate of'] = data.mileage.perMileFee.toFixed(2)
    }

    // Rental
    text['Day'] = agreementMoney(data.rental.averageDayRate)
    if (data.rental.hasDrivers) text['2nd Driver'] = 'No charge'
    text['RENTALRow6'] = String(data.rental.billableDays)
    text['RENTALRow7'] = agreementMoney(data.rental.extrasAndFees)
    text['RENTALRow8'] = agreementMoney(data.rental.total)

    // Pickup check
    const checks: string[] = []
    let damage: string
    if (data.pickup) {
        text['Miles Out'] = miles(data.pickup.odometer)
        checks.push(gasCheckbox('Out', data.pickup.fuel))
        damage = data.pickup.damageNotes?.trim() || 'None noted.'
    } else {
        damage = 'See the pre-trip photos on the trip page.'
    }

    // Return check
    if (data.return) {
        text['Miles In'] = miles(data.return.odometer)
        checks.push(gasCheckbox('In', data.return.fuel))
        if (data.return.returnedAt) text['Date  Time In'] = agreementDateTime(data.return.returnedAt)
        if (data.pickup) {
            const driven = Math.max(0, data.return.odometer - data.pickup.odometer)
            text['Total Miles'] = miles(driven)
            text['Excess Miles'] = data.mileage.unlimited
                ? '0'
                : miles(Math.max(0, driven - data.mileage.milesIncluded))
        }
    }

    // Rental return (the close-out version)
    if (data.closeout) Object.assign(text, closeoutText(data.closeout))

    // Notes
    const notes: string[] = [`Reservation #${data.bookingId.slice(0, 8).toUpperCase()}. Pickup: ${data.pickupLocation}.`]
    if (data.insurance?.policyNumber) notes.push(`Insurance policy no. ${data.insurance.policyNumber}.`)
    if (data.otherDrivers.length > 0) notes.push(`Also authorized to drive (signing on page 3): ${data.otherDrivers.join(', ')}.`)
    notes.push(`Paid at booking: ${agreementMoney(data.rental.total)} incl. ${agreementMoney(data.rental.tax)} tax` +
        (data.card ? `, ${capitalize(data.card.brand)} ending ${data.card.last4}.` : '.'))
    notes.push(`Day rate is the trip's average over ${data.rental.billableDays} ${data.rental.billableDays === 1 ? 'day' : 'days'}.`)
    notes.push(`Terms of service and cancellation policy version ${data.termsVersion} apply (page 2, section 10).`)
    text['NotesPayment Information'] = notes.join('\n')

    if (signatures.renter) text['Customers Signature X'] = signatures.renter
    if (signatures.driver) text['2nd Drivers Signature X'] = signatures.driver
    if (signatures.agent) text['Agents Signature X'] = signatures.agent

    return {
        text,
        checks,
        damage,
        companyLines: [
            'Rental company ("we", "us")',
            data.company.legalName,
            data.company.cityLine,
            `${data.company.phone} · ${data.company.email}`,
            data.company.website,
        ],
        rentalRowLabels: ['Days', 'Extras & fees', 'Paid (with tax)'],
    }
}

function capitalize(s: string): string {
    return s.charAt(0).toUpperCase() + s.slice(1)
}

/** "Signed electronically by Jane Doe, Dec 4, 2026, 9:12 AM", for a signature with no drawing kept. */
export function signedLine(name: string, at: string): string {
    return `Signed electronically by ${name}, ${agreementDateTime(at)}`
}

/**
 * The agreement's main facts as label/value rows, for the trip page before
 * signing. Read off the same form values as the PDF, so the two match.
 */
export function agreementSummary(data: AgreementData): { label: string; value: string }[] {
    const f = rentalAgreementForm(data).text
    const name = [f['First Name'], f['MI'], f['Last Name']].filter(Boolean).join(' ')
    const address = [f['Home Address'], [f['City'], f['State'], f['Zip']].filter(Boolean).join(' ')].filter(Boolean).join(', ')
    const rows: { label: string; value: string }[] = [
        { label: 'Renter', value: name || 'Not on file' },
        { label: 'Address', value: address || 'Not on file' },
        { label: "Driver's licence", value: f['Drivers License No'] ? `${f['State_3'] ?? ''} ${f['Drivers License No']}, expires ${f['Exp Date'] ?? ''}`.trim() : 'From your ID check' },
        { label: 'Date of birth', value: f['Date of Birth'] || 'Not on file' },
        { label: 'Vehicle', value: [f['Make  Model'], f['Color'], f['Tag Number'] ? `plate ${f['Tag Number']}` : ''].filter(Boolean).join(', ') },
        { label: 'Pickup', value: `${f['Date  Time Out']} at ${data.pickupLocation}` },
        { label: 'Return', value: f['Date Due In'] ?? '' },
        {
            label: 'Mileage',
            value: data.mileage.unlimited
                ? 'Unlimited'
                : `${f['Free Miles']} miles included (${f['Miles Free Per Day']} a day), then $${f['additional rate of']} a mile`,
        },
        { label: 'Insurance', value: data.insurance ? `${data.insurance.company}, policy ${data.insurance.policyNumber}` : 'Not added yet' },
        { label: 'Paid', value: `${agreementMoney(data.rental.total)} including ${agreementMoney(data.rental.tax)} tax` },
    ]
    if (data.driver) rows.splice(4, 0, { label: 'Additional driver', value: [f['First Name_2'], f['Last Name_2']].filter(Boolean).join(' ') })
    return rows
}

/**
 * What an additional driver checks before signing. They sign the trip's one
 * agreement (the full PDF is a link away); this is the part about them.
 */
export function driverAgreementSummary(data: AgreementData, you: string): { label: string; value: string }[] {
    const f = rentalAgreementForm(data).text
    const renter = [f['First Name'], f['Last Name']].filter(Boolean).join(' ') || data.renter.fullName || ''
    return [
        { label: 'You', value: you },
        { label: 'Renter', value: renter },
        { label: 'Vehicle', value: [f['Make  Model'], f['Color'], f['Tag Number'] ? `plate ${f['Tag Number']}` : ''].filter(Boolean).join(', ') },
        { label: 'Pickup', value: `${f['Date  Time Out']} at ${data.pickupLocation}` },
        { label: 'Return', value: f['Date Due In'] ?? '' },
        { label: "Renter's insurance", value: data.insurance?.company ?? 'Not added yet' },
    ]
}

/**
 * The box the renter ticks to sign. Quoted word for word on the signature
 * record, so the trip page and the PDF read it from here.
 */
export const SIGNING_CONSENT =
    "I've read and agree to this rental agreement. I agree to sign it electronically, and my typed name and signature count as my handwritten signature."

// ── The terms (page 2) ──────────────────────────────────────────────────────

/**
 * Our edit of the terms is a draft until the owners' lawyer has read it
 * (LR-RENTAL-AGREEMENT in ImportantFiles/policy-review.md); page 2 says so on
 * the page itself, so a draft can't pass for the final one.
 */
export const AGREEMENT_TERMS_IS_DRAFT = true

export type AgreementTerm = { number: number; heading: string; body: string }

/**
 * B-105's terms and conditions as we edited them (GMI said we may, 2026-12-04).
 * GMI's numbering and wording are kept except where they didn't fit how we
 * rent; each change is in ImportantFiles/rental-agreement.md, "What we changed
 * and why". Bold passages in GMI's form are kept in capitals, as page 2 is set
 * in one weight.
 */
export function agreementTerms(o: { legalName: string; website: string; termsVersion: string }): AgreementTerm[] {
    const fee = (n: number) => agreementMoney(n).replace(/\.00$/, '')
    const feeFloors = SMOKING_FEE_MINIMUM === PET_HAIR_FEE_MINIMUM
        ? `at least ${fee(SMOKING_FEE_MINIMUM)} each`
        : `at least ${fee(SMOKING_FEE_MINIMUM)} and ${fee(PET_HAIR_FEE_MINIMUM)}`
    return [
        {
            number: 1,
            heading: 'Definitions.',
            body:
                '"Agreement" means all terms and conditions on every page of this form, and the terms named in section 10. ' +
                '"You" or "your" means the person identified as the customer elsewhere in this Agreement, any person signing this Agreement, any Authorized Driver and any person or organization to whom charges are billed by us at its or the customer\'s direction. ' +
                'All persons referred to as "you" or "your" are jointly and severally bound by this Agreement. ' +
                `"We", "our" or "us" means ${o.legalName}. ` +
                `"Authorized Driver" means the renter and any additional driver listed by us on this Agreement, provided that person has a valid driver's license and IS AT LEAST AGE ${MIN_DRIVER_AGE_YEARS}. Only Authorized Drivers may operate the Vehicle. ` +
                '"Vehicle" means the automobile or truck identified in this Agreement and any vehicle we substitute for it, and all its tires, tools, accessories, equipment, keys and vehicle documents. ' +
                '"Physical Damage" means damage to, or loss of, the Vehicle caused by collision or upset; it does not include comprehensive damage or loss, such as: loss of the Vehicle due to theft; vandalism; act of nature; riot or civil disturbance; hail, flood; or, fire. Physical Damage excludes interior burn holes, window stars or cracks not caused by collision or upset. ' +
                '"Loss of use" means the loss of our ability to use the Vehicle for any purpose caused by damage or loss during this rental. Loss of use is calculated by multiplying the number of days from the date the Vehicle is damaged or lost until it is repaired or replaced, times the daily rental rate.',
        },
        {
            number: 2,
            heading: 'Rental, Indemnity and Warranties.',
            body:
                'This is a contract for the rental of the Vehicle. We may repossess the Vehicle at your expense without notice to you, if the Vehicle is abandoned or used in violation of law or this Agreement. ' +
                'You agree to indemnify us, defend us and hold us harmless from all claims, liability, costs and attorney fees we incur resulting from, or arising out of, this rental and your use of the Vehicle. ' +
                'WE MAKE NO WARRANTIES, EXPRESS, IMPLIED OR APPARENT, REGARDING THE VEHICLE, NO WARRANTY OF MERCHANTABILITY AND NO WARRANTY THAT THE VEHICLE IS FIT FOR A PARTICULAR PURPOSE.',
        },
        {
            number: 3,
            heading: 'Condition and Return of Vehicle.',
            body:
                'You must return the Vehicle to the return location in your booking, on the date and time specified in this Agreement, and in the same condition that you received it, except for ordinary wear. ' +
                'You remain responsible for the safety of, and any damage to, or loss of, the Vehicle until it is back at that location, locked, with the keys returned as we instructed you. ' +
                'Service to the Vehicle or replacement of parts or accessories during the rental must have our prior approval. You must check and maintain all fluid levels.',
        },
        {
            number: 4,
            heading: 'Responsibility for Damage or Loss; Reporting to Police.',
            body:
                'You are responsible for all loss or theft of, or damage to, the Vehicle, which includes the cost of repair, or the actual cash retail value of the Vehicle on the date of the loss if the Vehicle is not repairable or if we elect not to repair the vehicle, plus loss of use, diminished value of the Vehicle caused by damage to it or repair of it, and our administrative expenses incurred processing the claim. ' +
                'This includes damage caused by a pet or other animal carried in the Vehicle. ' +
                'You must report all accidents or incidents of theft and vandalism to us and the police as soon as you discover them.',
        },
        {
            number: 5,
            heading: 'Breach of Agreement:',
            body:
                'the acts listed here are prohibited uses of the rental vehicle. Any loss or damage that (a) is caused by anyone who is not an Authorized Driver, or by anyone whose driving license is suspended in any jurisdiction; ' +
                '(b) is caused by anyone under the influence of prescription or non-prescription drugs or alcohol; ' +
                '(c) is caused by anyone who obtained the Vehicle or extended the rental period by giving us false, fraudulent or misleading information; ' +
                '(d) occurs while the Vehicle is used in furtherance of any illegal purpose or under any circumstance that would constitute a violation of law, other than a minor traffic violation; ' +
                '(e) occurs while carrying persons or property for hire, including rideshare and delivery driving, or while pushing or towing anything, or in any race, speed test or contest; ' +
                '(f) occurs while teaching anyone to drive; ' +
                '(g) occurs while carrying dangerous or hazardous items or illegal material in or on the Vehicle; ' +
                '(h) occurs outside the geographic limitations indicated on page 1; ' +
                '(i) occurs when it is loaded beyond its capacity; ' +
                '(j) occurs as a result of driving the Vehicle on unpaved roads; ' +
                '(k) occurs while transporting more persons than the Vehicle has seat belts, or while carrying persons outside the passenger compartment; ' +
                '(l) occurs while transporting children without approved child safety seats as required by law; ' +
                '(m) occurs and the odometer has been tampered with or disconnected; ' +
                '(n) occurs when the vehicle\'s fluid levels are low, or it is otherwise reasonable to expect you to know that further operation would damage the vehicle; ' +
                '(o) results from inadequately secured cargo; ' +
                '(p) where applicable, is caused by anyone who lacks experience operating a manual transmission; ' +
                '(q) is a result of your willful, wanton or reckless act or misconduct; ' +
                '(r) occurs and you fail to summon the police to any accident involving personal injury or property damage; or, ' +
                '(s) is caused by an animal transported in the Vehicle; breach this agreement. ' +
                'You waive all recourse against us for any criminal reports or prosecutions that we take against you that arise out of your breach of this agreement.',
        },
        {
            number: 6,
            heading: 'Insurance.',
            body:
                'You are responsible for all damage or loss you cause to others. You agree to provide auto liability, collision and comprehensive insurance covering you, us and the Vehicle. ' +
                'Where state law requires us to provide auto liability insurance, or if you have no auto liability insurance, we provide auto liability insurance (the "Policy") that is secondary to any other valid and collectible insurance whether primary, secondary, excess or contingent. ' +
                'The Policy provides bodily injury and property damage liability coverage with limits no higher than minimum levels prescribed by the vehicular financial responsibility laws of the state whose laws apply to the loss. ' +
                'You and we reject PIP, medical payments, no-fault and uninsured and under-insured motorist coverage, where permitted by law. ' +
                'The Policy is void if you violate the terms of this Agreement, or if you fail to cooperate in any loss investigation conducted by us or our insurer.',
        },
        {
            number: 7,
            heading: 'Charges.',
            body:
                'You will pay us, or the appropriate government authorities, on demand all charges due us under this Agreement, including, but not limited to: ' +
                '(a) time and mileage for the period you keep the Vehicle, or a mileage charged based on our experience if the odometer is tampered with or disconnected; ' +
                '(b) charges for additional drivers; ' +
                '(c) optional products and services you purchased; ' +
                '(d) fuel, if you return the Vehicle with less fuel than when rented; ' +
                '(e) applicable taxes; ' +
                '(f) all parking, traffic and toll violations, fines, penalties, forfeitures, court costs, towing, impound and storage charges and other expenses involving the Vehicle assessed against us or the vehicle, unless these expenses are our fault; ' +
                `(g) ${fee(RECOVERY_FEE_BASE)}, plus ${fee(RECOVERY_FEE_PER_MILE)}/mile for every mile between the renting location and the place where the Vehicle is returned, repossessed or abandoned, plus all other expenses we incur in locating and recovering the Vehicle if you fail to return it or if we elect to repossess the Vehicle under the terms of this Agreement; ` +
                '(h) all costs, including pre- and post-judgment attorney fees, we incur collecting payment from you or otherwise enforcing our rights under this Agreement; ' +
                `(i) a ${LATE_PAYMENT_FEE_PERCENT_PER_MONTH}% per month late payment fee, or the maximum amount allowed by law (if less than ${LATE_PAYMENT_FEE_PERCENT_PER_MONTH}%) on all amounts past due; and ` +
                `(j) the cost of cleaning the Vehicle if it is returned substantially less clean than when rented, and the smoking and excess pet hair fees in our Terms of Service (${feeFloors}).`,
        },
        {
            number: 8,
            heading: 'Security Hold.',
            body: 'We may use your security hold (deposit) to pay any amounts owed to us under this Agreement.',
        },
        {
            number: 9,
            heading: 'Your Property.',
            body:
                'You release us, our agents and employees from all claims for loss of, or damage to, your personal property (including a vehicle) or that of any other person, that we received, handled or stored, or that was left or carried in or on the Vehicle or in any service vehicle or in our offices, whether or not the loss or damage was caused by our negligence or was otherwise our responsibility.',
        },
        {
            number: 10,
            heading: 'Modifications.',
            body:
                'No term of this Agreement can be waived or modified except in writing from us, including by email or text message. ' +
                'You may extend the rental period through your trip page or by asking us; you do not need to return the Vehicle to extend. Each extension is confirmed by email and is part of this Agreement. ' +
                `This Agreement, together with the Terms of Service and Cancellation Policy you accepted when booking (version ${o.termsVersion}, at ${o.website}/policies/terms and ${o.website}/policies/cancellation), constitutes the entire agreement between you and us. ` +
                'Those terms set out, among other things, how you authorized us to charge your card on file, the security hold, extensions, extras, cancellations and refunds. ' +
                'Where this Agreement and the Terms of Service differ, the Terms of Service govern. ' +
                'All prior representations and agreements between you and us regarding this rental are void.',
        },
        {
            number: 11,
            heading: 'Miscellaneous.',
            body:
                'A waiver by us of any breach of this Agreement is not a waiver of any additional breach or waiver of the performance of your obligations under this Agreement. ' +
                'Our acceptance of payment from you or our failure, refusal or neglect to exercise any of our rights under this Agreement does not constitute a waiver of any other provision of this Agreement. ' +
                'Unless prohibited by law, you release us from any liability for consequential, special or punitive damages in connection with this rental or the reservation of a vehicle. ' +
                'If any provision of this Agreement is deemed void or unenforceable, the remaining provisions are valid and enforceable. ' +
                'Signatures on this Agreement are electronic: each signer agreed to sign electronically and to receive this Agreement electronically, and the record of each signature is on page 3.',
        },
    ]
}
