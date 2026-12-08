import { useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { UserPlus, X } from 'lucide-react'
import { removeAdditionalDriver, resendDriverInvite } from '@/lib/db'
import {
    DRIVER_STATUS_LABEL,
    MAX_ADDITIONAL_DRIVERS,
    type DriverStatus,
    type TripDriver,
} from '@/lib/additional-drivers.ts'
import { formatBusinessDateTime } from '@/lib/dates'
import { cn } from '@/lib/utils'
import { TripSection } from './TripSection'
import { AddDriverDialog } from './AddDriverDialog'
import { Busy, Spinner } from '@/components/Spinner'

// Extra drivers on a trip, shown to both sides.
//
// `voice` swaps the copy rather than the component: the guest is told what
// their driver may do, the host is told what to check at pickup. One component
// so the two views cannot disagree about who is on a trip.

const STATUS_TONE: Record<DriverStatus, string> = {
    verified: 'bg-pine-50 text-pine-700 border-pine-500/30',
    invited: 'bg-subtle text-muted border-line',
    'needs-licence': 'bg-amber-50 text-amber-800 border-amber-200',
    'too-young': 'bg-red-50 text-red-800 border-red-200',
    blocked: 'bg-red-50 text-red-800 border-red-200',
}

function StatusChip({ status }: { status: DriverStatus }) {
    return (
        <span className={cn('inline-block mt-1 text-xs font-semibold border rounded-full px-2 py-0.5', STATUS_TONE[status])}>
            {DRIVER_STATUS_LABEL[status]}
        </span>
    )
}

export function AdditionalDriversSection({
    bookingId,
    drivers,
    voice,
    canManage,
    tripStart,
}: {
    bookingId: string
    drivers: TripDriver[]
    voice: 'guest' | 'host'
    /** False once the trip has started, or for a trip that isn't confirmed. */
    canManage: boolean
    tripStart: string
}) {
    const router = useRouter()
    const [adding, setAdding] = useState(false)
    const [removingId, setRemovingId] = useState<string | null>(null)
    const [confirmingId, setConfirmingId] = useState<string | null>(null)
    const [resendingId, setResendingId] = useState<string | null>(null)
    const [notice, setNotice] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)

    const remove = async (driverId: string) => {
        if (removingId) return
        setRemovingId(driverId)
        setError(null)
        setNotice(null)
        try {
            await removeAdditionalDriver({ data: { driverId } })
            // invalidate() rather than a reload: the loader refetches and the
            // list re-renders in place, keeping scroll position.
            await router.invalidate()
        } catch (e: unknown) {
            setError(e instanceof Error ? e.message : 'Could not remove that driver.')
        } finally {
            setRemovingId(null)
            setConfirmingId(null)
        }
    }

    const resend = async (driver: TripDriver) => {
        setResendingId(driver.id)
        setError(null)
        setNotice(null)
        try {
            await resendDriverInvite({ data: { driverId: driver.id } })
            setNotice(`A new invite is on its way to ${driver.email}. The old link no longer works.`)
            await router.invalidate()
        } catch (e: unknown) {
            setError(e instanceof Error ? e.message : 'Could not send the invite.')
        } finally {
            setResendingId(null)
        }
    }

    const atLimit = drivers.length >= MAX_ADDITIONAL_DRIVERS

    return (
        <TripSection
            title="Additional drivers"
            action={
                voice === 'guest' && canManage && !atLimit ? (
                    <button
                        type="button"
                        onClick={() => setAdding(true)}
                        className="inline-flex items-center gap-1.5 text-sm font-semibold text-pine-500 hover:underline cursor-pointer"
                    >
                        <UserPlus size={14} />
                        Add a driver
                    </button>
                ) : undefined
            }
        >
            <p className="text-sm text-muted">
                {voice === 'guest'
                    ? "Each driver verifies their own licence from the link we email them, before the trip starts. Until then they can't drive. They can't pick the car up or drop it off without you: you must be present for pickup and drop-off."
                    : "Only a driver marked Licence verified may drive. Check each licence at pickup against the name and date of birth here."}
            </p>

            {drivers.length === 0 ? (
                <p className="text-ink">
                    {voice === 'guest' ? 'No one else is on this trip.' : '- -'}
                </p>
            ) : (
                <ul className="divide-y divide-line border border-line rounded-xl mt-2">
                    {drivers.map((driver) => (
                        <li key={driver.id} className="flex items-center justify-between gap-4 px-4 py-3">
                            <div className="min-w-0">
                                <p className="text-ink font-medium truncate">{driver.full_name}</p>
                                <p className="text-sm text-muted truncate">{driver.email}</p>
                                {/* Only the host needs the date of birth — it's
                                    what they check the licence against. The guest
                                    typed it and doesn't need it read back. */}
                                {voice === 'host' && (
                                    <p className="text-sm text-muted">Born {driver.date_of_birth}</p>
                                )}
                                <StatusChip status={driver.status} />
                                {driver.status === 'invited' && (
                                    <p className="text-xs text-muted mt-1">
                                        {driver.invite_sent_at
                                            ? `Invite emailed ${formatBusinessDateTime(driver.invite_sent_at)}.`
                                            : "The invite email didn't go out. Send it again."}
                                        {canManage && (
                                            <>
                                                {' '}
                                                <button
                                                    type="button"
                                                    onClick={() => resend(driver)}
                                                    disabled={resendingId === driver.id}
                                                    className="font-semibold text-pine-500 hover:underline cursor-pointer disabled:opacity-50"
                                                >
                                                    <Busy on={resendingId === driver.id} size={12}>{resendingId === driver.id ? 'Sending…' : 'Resend invite'}</Busy>
                                                </button>
                                            </>
                                        )}
                                    </p>
                                )}
                            </div>

                            {/* The X asks first, in the row itself (Liam,
                                2026-12-04: removing at a tap felt abrupt). The
                                row stays, its button spinning, until the list
                                has refreshed without it. */}
                            {canManage && voice === 'guest' && (
                                confirmingId === driver.id || removingId === driver.id ? (
                                    <div className="shrink-0 flex items-center gap-3 text-sm">
                                        <button
                                            type="button"
                                            onClick={() => remove(driver.id)}
                                            disabled={removingId === driver.id}
                                            className="inline-flex items-center gap-1.5 font-semibold text-red-700 hover:underline cursor-pointer disabled:opacity-60"
                                        >
                                            {removingId === driver.id && <Spinner size={14} />}
                                            {removingId === driver.id ? 'Removing…' : 'Remove'}
                                        </button>
                                        {removingId !== driver.id && (
                                            <button
                                                type="button"
                                                onClick={() => setConfirmingId(null)}
                                                className="font-semibold text-muted hover:underline cursor-pointer"
                                            >
                                                Keep
                                            </button>
                                        )}
                                    </div>
                                ) : (
                                    <button
                                        type="button"
                                        onClick={() => setConfirmingId(driver.id)}
                                        disabled={removingId !== null}
                                        aria-label={`Remove ${driver.full_name}`}
                                        className="shrink-0 text-muted hover:text-red-700 transition-colors cursor-pointer disabled:opacity-50"
                                    >
                                        <X size={18} />
                                    </button>
                                )
                            )}
                        </li>
                    ))}
                </ul>
            )}

            {atLimit && voice === 'guest' && canManage && (
                <p className="text-sm text-muted">
                    That's the maximum of {MAX_ADDITIONAL_DRIVERS} extra drivers for a trip.
                </p>
            )}

            {notice && <p className="text-sm text-muted">{notice}</p>}
            {error && <p className="text-sm text-red-700">{error}</p>}

            {adding && (
                <AddDriverDialog
                    bookingId={bookingId}
                    tripStart={tripStart}
                    onClose={() => setAdding(false)}
                    onAdded={async () => {
                        // Refresh, then close: the new driver is on the list
                        // the moment the dialog goes.
                        await router.invalidate()
                        setAdding(false)
                    }}
                />
            )}
        </TripSection>
    )
}
