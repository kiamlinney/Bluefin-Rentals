// FAQ content, shared by the /faq page and its FAQPage structured data.
//
// Every answer below is derived from a rule that actually exists in the code
// (pricing.ts, availability.ts, pickup.ts). 
import { DELIVERY_FEE, DELIVERY_RADIUS_MILES, LISTED_PICKUP_FEE } from './pickup'
import { MIN_LEAD_TIME_HOURS } from './availability'
import { BUSINESS, DAILY_HOURS } from './business'
import { DEPOSIT_PLACE_BEFORE_HOURS, DEPOSIT_RELEASE_AFTER_HOURS, formatDepositAmount } from './deposit'
import { MAX_ADDITIONAL_DRIVERS, MIN_DRIVER_AGE_YEARS } from './additional-drivers'
import { PET_HAIR_FEE_MINIMUM, SMOKING_FEE_MINIMUM } from './charges'
import {
    FAR_PICKUP_DAYS,
    REQUIREMENTS_DUE_AFTER_BOOKING_FAR_HOURS,
    REQUIREMENTS_DUE_AFTER_BOOKING_HOURS,
    REQUIREMENTS_DUE_BEFORE_PICKUP_HOURS,
} from './trip-requirements'

export type FaqItem = { question: string; answer: string }

const money = (n: number) => `$${n}`

export const FAQS: FaqItem[] = [
    {
        question: 'How far in advance do I need to book?',
        answer: `Bookings must start at least ${MIN_LEAD_TIME_HOURS} hours from now, so same-day rentals are fine as long as there's ${MIN_LEAD_TIME_HOURS} hours' notice. The booking calendar only offers times that meet this.`,
    },
    {
        question: 'What are your pickup and return hours?',
        answer: `${DAILY_HOURS}, every day. Pickups and returns can be booked on the hour or half hour in that window.`,
    },
    {
        question: 'Where do I pick up the car?',
        answer: `Picking up from our home base in ${BUSINESS.city}, ${BUSINESS.region} ${BUSINESS.postalCode} is free; the exact address is sent once your booking is confirmed. We can also meet you at MSP airport, the MSP light rail station or the Grand Hotel Minneapolis for a flat ${money(LISTED_PICKUP_FEE)}.`,
    },
    {
        question: 'Do you deliver the car to me?',
        answer: `Yes. We deliver anywhere within ${DELIVERY_RADIUS_MILES} miles of our Saint Paul home base for a flat ${money(DELIVERY_FEE)} fee, which covers both drop-off and collection. Choose "Enter delivery address" under the pickup location on the car's page and we'll confirm whether it's in range.`,
    },
    {
        question: 'Do you offer discounts for longer trips?',
        answer:
            'Yes, and they apply automatically — 5% off from 3 days, 10% off from a week, 15% from two weeks, and 20% from three weeks. Trips of 30 days or more take a further 5% off the discounted rate, for about 24% total.',
    },
    {
        question: 'Does it cost more to book a car for today?',
        answer:
            'Trips starting the same day carry a 5% surcharge, shown in the price breakdown before you pay. Booking a day ahead avoids it.',
    },
    {
        question: 'What do I need in order to book?',
        answer:
            "A valid driver's license and a credit card. We don't accept debit or prepaid cards. Your license is verified through Stripe Identity during checkout — you'll photograph the front and back and take a selfie, and it's usually confirmed within a minute.",
    },
    {
        question: 'What is the minimum age to rent?',
        answer:
            `${MIN_DRIVER_AGE_YEARS}. You, and every additional driver, must be at least ${MIN_DRIVER_AGE_YEARS} years old on the day the trip starts.`,
    },
    {
        question: 'Can I add a second driver?',
        answer:
            `Yes, up to ${MAX_ADDITIONAL_DRIVERS} per trip, from your trip page before the trip starts. We email each driver a link to verify their own driver's license, the same way you did. They need to finish that before the trip starts, and they must be at least ${MIN_DRIVER_AGE_YEARS} too.`,
    },
    {
        question: 'Are pets or smoking allowed in the car?',
        answer:
            `Pets are welcome, but if the car comes back with excessive animal hair we charge a cleaning fee of at least $${PET_HAIR_FEE_MINIMUM}. Smoking and vaping aren't allowed. A car returned smelling of smoke, or with ash or burns, is charged a smoking fee of at least $${SMOKING_FEE_MINIMUM}. Either fee can be more if the cleaning costs more.`,
    },
    // Card saving and the deposit: ImportantFiles/payments-overview.md and
    // deposit.md, and the payment and deposit sections of /policies/terms.
    {
        question: 'When am I charged?',
        answer:
            `The full trip total is charged when you book, through Stripe, and your card is saved to the trip. About ${DEPOSIT_PLACE_BEFORE_HOURS} hours before pickup we place a refundable ${formatDepositAmount()} security hold on it. After booking, the card is only charged for things you ask for, like an extension or extras, or for costs from the trip such as damage, mileage over your allowance, fuel or tolls, and you get a receipt for each. Stripe stores the card; we never see the full number.`,
    },
    {
        question: 'Is a security deposit required?',
        answer:
            `Yes. About ${DEPOSIT_PLACE_BEFORE_HOURS} hours before pickup we place a ${formatDepositAmount()} hold on your card. It's a hold, not a charge, and we release it once we've inspected the car, no later than ${DEPOSIT_RELEASE_AFTER_HOURS} hours after you return it, unless it's needed to cover damage or other costs from the trip. The lockbox code is sent once the hold is in place and we've verified your insurance.`,
    },
    // The insurance step: src/lib/trip-requirements.ts, terms "Insurance and
    // protection". The coverage required was decided 2026-12-04.
    {
        question: 'Do I need my own insurance, or is coverage included?',
        answer:
            `You need your own personal auto insurance, with liability, collision and comprehensive coverage; no protection plan is included and we don't sell one. After booking, your trip page asks for your policy's declarations page (or a photo of your insurance card and your agent's number) and has you sign the rental agreement. It's due ${REQUIREMENTS_DUE_AFTER_BOOKING_HOURS} hours after booking (${REQUIREMENTS_DUE_AFTER_BOOKING_FAR_HOURS} hours if pickup is ${FAR_PICKUP_DAYS} or more days away), or ${REQUIREMENTS_DUE_BEFORE_PICKUP_HOURS} hours before pickup if that's sooner. We verify your insurance before pickup, and the lockbox code is only sent once we have. If it isn't done in time or we can't verify it, we cancel the trip under the cancellation policy, as if you had canceled it yourself. If we verified your insurance for an earlier trip and the policy still covers the new one, you won't need to send it again.`,
    },
]

// ─────────────────────────────────────────────────────────────────────────────
// NOT YET PUBLISHED — these need real answers from the business before they go
// on the page. Move an entry into FAQS above once its answer is confirmed;
// don't guess, since these are the terms customers will hold you to.
export const PENDING_FAQS: string[] = [
    'Is there a mileage limit?',
    'What is the cancellation policy?',
    'What is the fuel policy?',
]

export function faqJsonLd() {
    return {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: FAQS.map(({ question, answer }) => ({
            '@type': 'Question',
            name: question,
            acceptedAnswer: { '@type': 'Answer', text: answer },
        })),
    }
}