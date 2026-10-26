import { Mail, MessageSquare, Phone } from 'lucide-react'
import type { CheckoutRefusal as Refusal } from '@/lib/db'
import { CONTACT_EMAIL, CONTACT_PHONE, CONTACT_PHONE_HREF, CONTACT_SMS_HREF } from '@/lib/business'
import { MIN_DRIVER_AGE_YEARS } from '@/lib/additional-drivers'

// In place of the checkout steps when we'd refuse the booking anyway: an
// account that's blocked, or a renter under MIN_DRIVER_AGE_YEARS on the trip's
// start (getCheckoutEligibility). Shown before the ID check and before any
// payment form, rather than as a red line under "Payment" after both. The
// server's own message says why; this adds who to talk to.
export function CheckoutRefusal({ refusal }: { refusal: Refusal }) {
    const heading = refusal.kind === 'too-young'
        ? `Drivers need to be ${MIN_DRIVER_AGE_YEARS} or older`
        : "We can't take this booking"

    return (
        <section aria-labelledby="refusal-heading" className="bg-surface border border-line rounded-2xl p-6 sm:p-8">
            <h2 id="refusal-heading" className="text-2xl font-bold text-ink text-balance">{heading}</h2>
            <p className="mt-3 text-muted max-w-prose">{refusal.message}</p>
            {refusal.kind === 'too-young' && (
                <p className="mt-3 text-muted max-w-prose">
                    If your date of birth is wrong on your profile, or you'd like to talk it through,
                    get in touch. It's us you'll reach, not a call center.
                </p>
            )}

            <div className="mt-6 flex flex-wrap gap-3">
                <a href={CONTACT_SMS_HREF} className="inline-flex items-center gap-2 rounded-full bg-brand px-5 py-2.5 font-medium text-on-brand hover:bg-pine-950 transition-colors">
                    <MessageSquare size={16} aria-hidden="true" />
                    Text {CONTACT_PHONE}
                </a>
                <a href={CONTACT_PHONE_HREF} className="inline-flex items-center gap-2 rounded-lg border border-ink px-5 py-2.5 text-sm font-medium text-ink hover:bg-subtle transition-colors">
                    <Phone size={16} aria-hidden="true" />
                    Call
                </a>
                <a href={`mailto:${CONTACT_EMAIL}`} className="inline-flex items-center gap-2 rounded-lg border border-ink px-5 py-2.5 text-sm font-medium text-ink hover:bg-subtle transition-colors">
                    <Mail size={16} aria-hidden="true" />
                    Email
                </a>
            </div>
        </section>
    )
}
