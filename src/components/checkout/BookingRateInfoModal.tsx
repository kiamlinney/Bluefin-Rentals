import { CircleCheck, CircleX } from 'lucide-react'
import { FREE_CANCELLATION_HOURS } from '@/lib/booking-rate.ts'
import { ModalShell, primaryButtonClass } from '@/components/trip/ModalShell'

// Explains the non-refundable terms, on the shared dialog frame (Escape,
// focus in and back out, scroll lock).
//
// Only the non-refundable option offers this; refundable states its one rule
// ("cancel free until X") inline, and a modal to repeat it would be noise.
//
// Every claim here is one the code keeps (src/lib/cancellation-policy.ts). Two
// were removed on 2026-10-26 because nothing behind them exists: an
// "extenuating circumstances policy", and "trip changes allowed" (there is no
// trip-change feature, only extensions).

function Rule({
    when,
    verdict,
    points,
}: {
    when: string
    verdict: string
    points: { ok: boolean; text: string }[]
}) {
    return (
        <div className="grid grid-cols-1 sm:grid-cols-[9rem_1fr] gap-2 sm:gap-4 p-4">
            <div>
                <p className="font-bold text-ink text-sm">{when.split('\n')[0]}</p>
                <p className="text-sm text-muted">{when.split('\n')[1]}</p>
            </div>
            <div>
                <p className="font-bold text-ink text-sm">{verdict}</p>
                <ul className="mt-2 space-y-1.5">
                    {points.map(({ ok, text }) => (
                        <li key={text} className="flex items-start gap-2 text-sm text-muted">
                            {ok ? (
                                <CircleCheck size={16} aria-hidden="true" className="text-pine-500 flex-shrink-0 mt-0.5" />
                            ) : (
                                <CircleX size={16} aria-hidden="true" className="text-muted flex-shrink-0 mt-0.5" />
                            )}
                            <span>{text}</span>
                        </li>
                    ))}
                </ul>
            </div>
        </div>
    )
}

export function BookingRateInfoModal({ onClose }: { onClose: () => void }) {
    return (
        <ModalShell
            title="Non-refundable trips"
            onClose={onClose}
            footer={
                <button type="button" onClick={onClose} className={primaryButtonClass}>
                    Done
                </button>
            }
        >
            <p className="text-muted leading-relaxed">
                A non-refundable trip can be canceled for a full refund for {FREE_CANCELLATION_HOURS}{' '}
                hours after booking, or until {FREE_CANCELLATION_HOURS} hours before pickup if that
                comes first. After that, canceling doesn't get a refund.
            </p>

            <div className="rounded-xl bg-subtle border border-line divide-y divide-line">
                {/* "or before pickup" carries the cap: the free window
                    closes at whichever comes first, so on a trip booked
                    close to its start it can be much shorter than 24h.
                    See effectiveFreeCancellationDeadline. */}
                <Rule
                    when={`Within\n${FREE_CANCELLATION_HOURS} hours of booking`}
                    verdict="Full refund"
                    points={[{ ok: true, text: 'Cancel for a full refund' }]}
                />
                <Rule
                    when={`After that,\nor near pickup`}
                    verdict="No refund"
                    points={[{ ok: false, text: 'Canceling gets no refund' }]}
                />
            </div>

            <p className="text-muted">You can extend your trip anytime, subject to availability.</p>

            {/* Opens in a new tab rather than a <Link>: the point is to
                read the policy without unmounting a checkout that may
                already hold a PaymentIntent. */}
            <a
                href="/policies/cancellation"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-block text-sm text-ink font-medium underline underline-offset-2 hover:text-muted"
            >
                Read the cancellation policy
            </a>
        </ModalShell>
    )
}
