import { createFileRoute, Link, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { acceptDriverInvite, getDriverInvite } from '@/lib/db'
import { SIGNED_OUT } from '@/lib/signed-out'
import { MIN_DRIVER_AGE_YEARS } from '@/lib/additional-drivers'
import { CONTACT_PHONE, CONTACT_PHONE_HREF } from '@/lib/business'
import { carName } from '@/lib/email-template'
import { formatBusinessDateTime } from '@/lib/dates'
import { IdentityStep } from '@/components/checkout/IdentityStep'
import { DialogError, primaryButtonClass } from '@/components/trip/ModalShell'

// The driver invite: /drivers/{token}.
//
// Where an additional driver lands from the invite email. Behind sign-in, so
// `_authed` shows the sign-in or sign-up form first and brings them back here.
// Then: accept (records their account on the trip), then verify their licence
// with the same Stripe Identity step checkout uses. The page shows only the
// car and the dates: no lockbox code, no address, nothing about money.
//
// The token is the secret. Only its hash is stored, and it rotates when the
// renter resends, so an old link shows "no longer valid".
export const Route = createFileRoute('/_authed/drivers/$token')({
    head: () => ({ meta: [{ title: 'Driver invite | Bluefin Rentals' }, { name: 'robots', content: 'noindex, nofollow' }] }),
    // Emailed, so usually opened signed out.
    loader: ({ params, context }) => {
        if (!context.isLoggedIn) return SIGNED_OUT
        return getDriverInvite({ data: params.token })
    },
    component: DriverInvitePage,
})

function Card({ children }: { children: React.ReactNode }) {
    return <div className="bg-surface border border-line rounded-2xl p-6 space-y-3">{children}</div>
}

function DriverInvitePage() {
    const invite = Route.useLoaderData()
    const { token } = Route.useParams()
    const router = useRouter()
    const [working, setWorking] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const accept = async () => {
        setWorking(true)
        setError(null)
        try {
            await acceptDriverInvite({ data: { token } })
            await router.invalidate()
        } catch (e: unknown) {
            setError(e instanceof Error ? e.message : 'Could not accept the invite.')
        } finally {
            setWorking(false)
        }
    }

    let body: React.ReactNode
    if (!invite.found) {
        body = (
            <Card>
                <h1 className="text-2xl font-bold text-ink">This link no longer works</h1>
                <p className="text-sm text-muted">
                    It may have been replaced by a newer invite. Ask the person who added you to send it again
                    from their trip page.
                </p>
            </Card>
        )
    } else {
        const trip = (
            <p className="text-sm text-muted">
                {carName(invite.car)}, {formatBusinessDateTime(invite.start)} to {formatBusinessDateTime(invite.end)}
            </p>
        )

        if (invite.viewerIsRenter) {
            body = (
                <Card>
                    <h1 className="text-2xl font-bold text-ink">This is your own trip</h1>
                    {trip}
                    <p className="text-sm text-muted">
                        You're the renter, so you don't need a driver invite. This link is for {invite.driverName}:
                        they should open it signed in to their own account.
                    </p>
                    <Link to="/trips" className="inline-block text-sm font-semibold text-pine-500 hover:underline">Your trips</Link>
                </Card>
            )
        } else if (invite.acceptedBySomeoneElse) {
            body = (
                <Card>
                    <h1 className="text-2xl font-bold text-ink">Already accepted</h1>
                    {trip}
                    <p className="text-sm text-muted">
                        Another account has accepted this invite. If that wasn't you, ask {invite.renterFirstName} to
                        remove the driver and add you again.
                    </p>
                </Card>
            )
        } else if (!invite.acceptedByViewer) {
            body = invite.open ? (
                <Card>
                    <p className="text-xs font-bold uppercase tracking-wider text-muted">Driver invite</p>
                    <h1 className="text-2xl font-bold text-ink">
                        {invite.renterFirstName} added you as a driver
                    </h1>
                    {trip}
                    <p className="text-sm text-ink">
                        To drive on this trip, accept and then verify your driver's licence. You need to be at
                        least {MIN_DRIVER_AGE_YEARS} on the day the trip starts. {invite.renterFirstName} has to be
                        there for pickup and drop-off.
                    </p>
                    <DialogError message={error} />
                    <button type="button" className={primaryButtonClass} disabled={working} onClick={accept}>
                        {working ? 'Accepting…' : 'Accept and continue'}
                    </button>
                </Card>
            ) : (
                <Card>
                    <h1 className="text-2xl font-bold text-ink">This invite has closed</h1>
                    {trip}
                    <p className="text-sm text-muted">The trip has started or is no longer booked.</p>
                </Card>
            )
        } else if (invite.status === 'needs-licence') {
            body = (
                <>
                    <Card>
                        <p className="text-xs font-bold uppercase tracking-wider text-muted">Driver invite accepted</p>
                        {trip}
                    </Card>
                    <IdentityStep
                        returnPath={`/drivers/${encodeURIComponent(token)}`}
                        description="Verify your driver's license before the trip starts. You'll need the license and a quick selfie. You only do this once for every trip. Powered by Stripe Identity."
                        onComplete={() => void router.invalidate()}
                    />
                </>
            )
        } else if (invite.status === 'verified') {
            body = (
                <Card>
                    <p className="text-xs font-bold uppercase tracking-wider text-muted">You're all set</p>
                    <h1 className="text-2xl font-bold text-ink">Your licence is verified</h1>
                    {trip}
                    <p className="text-sm text-ink">
                        You can drive on this trip. Bring your licence: we may check it at pickup.{' '}
                        {invite.renterFirstName} has to be there for pickup and drop-off.
                    </p>
                </Card>
            )
        } else if (invite.status === 'too-young') {
            body = (
                <Card>
                    <h1 className="text-2xl font-bold text-ink">You can't drive on this trip</h1>
                    {trip}
                    <p className="text-sm text-muted">
                        Every driver must be at least {MIN_DRIVER_AGE_YEARS} on the day the trip starts, and your
                        verified licence says you won't be yet.
                    </p>
                </Card>
            )
        } else {
            body = (
                <Card>
                    <h1 className="text-2xl font-bold text-ink">We can't add you as a driver</h1>
                    {trip}
                    <p className="text-sm text-muted">
                        Call or text us at <a href={CONTACT_PHONE_HREF} className="underline text-pine-500">{CONTACT_PHONE}</a> if
                        you think this is a mistake.
                    </p>
                </Card>
            )
        }
    }

    return (
        <div className="min-h-screen px-4 py-24 md:px-8">
            <div className="mx-auto max-w-lg space-y-6">{body}</div>
        </div>
    )
}
