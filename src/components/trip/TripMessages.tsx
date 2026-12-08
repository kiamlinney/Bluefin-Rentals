import { buildTripMessage, tripMessageContext, type TripMessage, type TripMessageKind } from '@/lib/trip-messages.ts'
import { formatBusinessDate } from '@/lib/dates.ts'
import { CONTACT_EMAIL, CONTACT_PHONE, CONTACT_PHONE_HREF } from '@/lib/business.ts'
import { TripSection } from './TripSection'

// The messages a guest has been sent about this trip, shown read-only on the
// trip page: pickup instructions, then the return instructions and the
// thank-you once the sweep has sent them.
//
// Built from the same trip-messages.ts the emails use, so a guest reading the
// page and the email side by side sees identical instructions. The lockbox
// code comes from the server fresh on every load, which means a rotated code is
// right here even when the emailed one has gone stale.
//
// No compose box: messaging through the site isn't a feature yet, and an input
// that silently goes nowhere is worse than no input. The footer says how to
// actually reach a human.

const SENT_FORMAT = { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' } as const

export type TripMessagesBooking = {
    created_at: string
    start_time: string
    end_time: string
    pickup_location: string | null
    price_quote: unknown
    guest_notified_at: string | null
    return_notified_at: string | null
    post_trip_notified_at: string | null
    cars: { make: string } | null
    profiles: { full_name: string | null } | null
}

export function TripMessages({
    booking,
    lockboxCode,
}: {
    booking: TripMessagesBooking
    lockboxCode: string | null
}) {
    const context = tripMessageContext(booking, lockboxCode)

    // The pickup message went out with the confirmation; trips from before the
    // claim column existed fall back to when they were booked.
    const sent: { kind: TripMessageKind; at: string }[] = [
        { kind: 'pickup', at: booking.guest_notified_at ?? booking.created_at },
        ...(booking.return_notified_at ? [{ kind: 'return' as const, at: booking.return_notified_at }] : []),
        ...(booking.post_trip_notified_at ? [{ kind: 'post-trip' as const, at: booking.post_trip_notified_at }] : []),
    ]

    return (
        // #messages: the guest's status card links here from the lockbox code.
        <TripSection title="Messages" id="messages">
            {sent.map(({ kind, at }) => (
                <div key={kind} className="space-y-3">
                    <p className="text-center text-xs font-bold uppercase tracking-wider text-muted py-1">
                        {formatBusinessDate(at, SENT_FORMAT)}
                    </p>
                    <MessageCard message={buildTripMessage(kind, context)} />
                </div>
            ))}

            {/* Both from BUSINESS constants — see src/lib/business.ts. Typing a
                phone number into a page is how one of them ends up stale. */}
            <p className="text-sm text-muted">
                Need something else?{' '}
                <a href={`mailto:${CONTACT_EMAIL}`} className="text-pine-500 hover:underline">
                    Email us
                </a>{' '}
                or call{' '}
                <a href={CONTACT_PHONE_HREF} className="text-pine-500 hover:underline">
                    {CONTACT_PHONE}
                </a>
                .
            </p>
        </TripSection>
    )
}

function MessageCard({ message }: { message: TripMessage }) {
    return (
        <div className="border border-line rounded-xl p-4 bg-subtle space-y-2">
            {message.blocks.map((block, i) => {
                if (block.type === 'text') {
                    return (
                        <p key={i} className="text-ink leading-relaxed">
                            {block.text}
                        </p>
                    )
                }
                const List = block.ordered ? 'ol' : 'ul'
                return (
                    <List key={i} className={`${block.ordered ? 'list-decimal' : 'list-disc'} pl-5 space-y-1 text-ink leading-relaxed`}>
                        {block.items.map((item, j) => (
                            <li key={j}>{item}</li>
                        ))}
                    </List>
                )
            })}
            {message.signoff && <p className="text-ink leading-relaxed pt-1">{message.signoff}</p>}
        </div>
    )
}
