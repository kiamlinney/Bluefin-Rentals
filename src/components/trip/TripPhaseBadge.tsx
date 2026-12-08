import { cn } from '@/lib/utils'
import { TRIP_PHASE_LABEL, type TripPhase } from '@/lib/booking-status'

// One colour per trip state, on the guest's trip page and every owners' page
// (Liam approved the preview on 2026-12-08). Before this, each page picked its
// own: an ended trip was blue on one page and grey on the next, and an
// in-progress trip was red on the owners' list and on a customer's page, the
// colour that elsewhere means canceled or an error.
//
// All from DESIGN.md's palette: Pine Tint for a live trip, Birch Shade for a
// finished one (`bg-subtle`, which turns neutral inside .admin-shell), Alert
// Red on Alert Tint for canceled, Amber for waiting on payment.
export const TRIP_PHASE_COLORS: Record<TripPhase, string> = {
    upcoming: 'bg-pine-50 text-pine-700',
    'in-progress': 'bg-pine-50 text-pine-700',
    ended: 'bg-subtle text-ink',
    canceled: 'bg-red-50 text-red-700',
    'awaiting-payment': 'bg-amber-100 text-amber-800',
    // A checkout that lapsed unpaid: never a trip, so the quietest chip.
    'not-paid': 'bg-subtle text-muted',
}

/** The uppercase pill at the top of both trip pages' status cards. */
export function TripPhaseBadge({ phase, className }: { phase: TripPhase; className?: string }) {
    return (
        <span className={cn('inline-block w-fit text-xs font-bold px-3 py-1 rounded-full', TRIP_PHASE_COLORS[phase], className)}>
            {TRIP_PHASE_LABEL[phase].toUpperCase()}
        </span>
    )
}
