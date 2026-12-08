import { createFileRoute, Link, useNavigate, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { z } from 'zod'
import {
    GUEST_TRIP_MEDIA_UPLOADS_ENABLED,
    getAdditionalDrivers,
    getBookingReview,
    getTripExtras,
    getTripForGuest,
} from '@/lib/db'
import { ReviewItem } from '@/components/reviews/ReviewList'
import { ReviewDialog } from '@/components/reviews/ReviewDialog'
import { CancelTripDialog } from '@/components/CancelTripDialog'
import { buildReceipt } from '@/lib/receipt'
import { bookingRateLabel } from '@/lib/booking-rate'
import { effectiveFreeCancellationDeadline } from '@/lib/cancellation-policy'
import { hasUnlimitedMileage } from '@/lib/extras'
import { formatMiles } from '@/lib/distance'
import { carSlug } from '@/lib/slug'
import { carMainImageUrl } from '@/lib/car-images'
import {
    formatBusinessDateTime,
    getRelativeTimeString,
} from '@/lib/dates'
import { TripSection } from '@/components/trip/TripSection'
import { TripDatesBlock } from '@/components/trip/TripDatesBlock'
import { GetDirectionsLink, TripLocation } from '@/components/trip/TripLocation'
import { TripPaymentSection } from '@/components/trip/TripPaymentSection'
import { AdditionalDriversSection } from '@/components/trip/AdditionalDriversSection'
import { TripExtrasSection } from '@/components/trip/TripExtrasSection'
import { BookedTripModal } from '@/components/trip/BookedTripModal'
import { TripMessages } from '@/components/trip/TripMessages'
import { TripChargesSection } from '@/components/trip/TripChargesSection'
import { TripDepositSection } from '@/components/trip/TripDepositSection'
import { TripExtensionsSection } from '@/components/trip/TripExtensionsSection'
import { ExtendTripDialog } from '@/components/trip/ExtendTripDialog'
import { TripVehicleSwapSection } from '@/components/trip/TripVehicleSwapSection'
import { getTripPayments } from '@/lib/payments'
import { paidAfterCheckout } from '@/lib/charges'
import { tripPhase } from '@/lib/booking-status'
import { TripPhaseBadge } from '@/components/trip/TripPhaseBadge'
import { BUSINESS, CONTACT_PHONE, CONTACT_SMS_HREF } from '@/lib/business'
import { getPickupRecord } from '@/lib/inspections'
import { DEPOSIT_PLACE_BEFORE_HOURS } from '@/lib/deposit'
import { SIGNED_OUT } from '@/lib/signed-out'
import { getTripRequirements } from '@/lib/trip-documents'
import { GUEST_READINESS_LABEL, renterMustAct } from '@/lib/trip-requirements'
import { requirementsCardShown, TripInsuranceSummary, TripRequirementsGuest } from '@/components/trip/TripRequirementsGuest'

// The guest's permanent page for one trip. This replaced /booking-confirmed,
// which was a one-shot receipt with no authorization of its own and no idea
// whether the payment had actually gone through.
//
// Confirmation is a state of this page rather than a page of its own — the same
// URL serves the moment after checkout, the week before pickup, and the year
// after the trip ended. `?booked=1` is what distinguishes "just arrived from
// checkout" from "opened this from Trips", and nothing else depends on it.
//
// Laid out as the host's reservation page is, because a guest asking "what did
// I actually book?" wants the same facts the host has. The two share their
// section components; what differs is voice and what each side may do.
export const Route = createFileRoute('/_authed/trips/$bookingId')({
    validateSearch: z.object({
        booked: z.literal('1').optional(),
    }),
    loader: async ({ params, context }) => {
        // Every guest email links here, often opened while signed out.
        if (!context.isLoggedIn) return SIGNED_OUT
        const [trip, review, drivers, extras, payments, requirements, pickupRecord] = await Promise.all([
            getTripForGuest({ data: params.bookingId }),
            getBookingReview({ data: params.bookingId }),
            getAdditionalDrivers({ data: params.bookingId }),
            getTripExtras({ data: params.bookingId }),
            getTripPayments({ data: params.bookingId }),
            getTripRequirements({ data: params.bookingId }),
            getPickupRecord({ data: params.bookingId }),
        ])
        return { ...trip, review, drivers, extras, payments, requirements, pickupRecord }
    },
    component: TripPage,
})

function TripPage() {
    const { booking, paymentState, card, review, isAdmin, drivers, extras, lockboxCode, payments, requirements, pickupRecord } =
        Route.useLoaderData()
    const { booked } = Route.useSearch()
    const router = useRouter()
    const navigate = useNavigate()

    const car = booking.cars

    const startDate = new Date(booking.start_time)
    const endDate = new Date(booking.end_time)
    const now = new Date()

    const hasStarted = now >= startDate
    const hasEnded = now >= endDate

    // getTripForGuest selects trip_media(count), which PostgREST returns as a
    // one-element array of aggregates.
    const mediaCount = booking.trip_media?.[0]?.count ?? 0

    const isPaid = paymentState === 'confirmed' || paymentState === 'completed'
    const isCanceled = booking.status === 'canceled'
    const phase = tripPhase(booking, now)

    const receipt = buildReceipt(booking, car)
    const unlimitedMiles = hasUnlimitedMileage(receipt.quote)

    // Kept on live state rather than stripped on mount, so a guest who arrives
    // while the payment is still `processing` still gets the modal once the
    // poll in TripPaymentSection flips it to confirmed.
    const [modalDismissed, setModalDismissed] = useState(false)
    const showBookedModal = booked === '1' && paymentState === 'confirmed' && !modalDismissed

    const [canceling, setCanceling] = useState(false)
    const [extending, setExtending] = useState(false)
    const [notice, setNotice] = useState<string | null>(null)

    const canCancel = booking.status === 'confirmed' && !hasEnded
    // Up to the trip's last minute. Inside the last hour it becomes a request
    // the owners answer; after the end it's a late return (extensions.md).
    const canExtend = booking.status === 'confirmed' && isPaid && !hasEnded
    const openExtension = payments.extensions.some(e => e.status === 'pending' || e.status === 'requested')

    // What the guest has paid since checkout, net of refunds — including any part
    // of a deposit that was kept. The checkout receipt itself never changes
    // (charges.ts); the totals on this page are that plus this.
    const paidSinceCheckout = paidAfterCheckout([...payments.charges, ...payments.deposit.history])
    const totalPaid = Math.round((Number(booking.total_price) + paidSinceCheckout) * 100) / 100
    const canManageDrivers = booking.status === 'confirmed' && !hasStarted

    const cancelDeadline = effectiveFreeCancellationDeadline(booking.booking_rate, {
        bookedAt: new Date(booking.created_at),
        tripStart: startDate,
    })

    const title = phase === 'canceled' ? 'Canceled trip' : phase === 'ended' ? 'Past trip' : 'Booked trip'

    return (
        // py-24 is navbar clearance on desktop; a phone doesn't need 6rem of it
        // above the fold, so the top padding is halved there.
        <div className="min-h-screen pt-20 pb-16 md:py-24 px-4 md:px-8">
            <div className="max-w-5xl mx-auto">

                {/* ── Header ──────────────────────────────────────────────── */}
                {/* Stacked on a phone: the title and the car name side by side
                    squeezed both into two or three words per line. The thumbnail
                    leads on mobile because it identifies the trip faster than
                    the words do. */}
                <div className="flex flex-col-reverse gap-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6 pb-5 sm:pb-6 border-b border-line">
                    <h1 className="text-2xl sm:text-3xl md:text-4xl font-bold text-ink">{title}</h1>

                    <div className="flex items-center gap-3 sm:gap-4 shrink-0">
                        <img
                            src={carMainImageUrl(car.id)}
                            alt={`${car.make} ${car.model} ${car.year}`}
                            className="w-20 h-14 sm:w-28 sm:h-20 object-cover rounded-xl border border-line sm:order-2"
                            decoding="async"
                        />
                        <div className="min-w-0 sm:text-right sm:order-1">
                            <p className="font-semibold text-ink truncate">
                                {car.make} {car.model} {car.year}
                            </p>
                            <Link
                                to="/fleet/$carSlug"
                                params={{ carSlug: carSlug(car) }}
                                className="text-sm font-semibold text-pine-500 hover:underline"
                            >
                                View car details
                            </Link>
                        </div>
                    </div>
                </div>

                {/* The insurance and agreement step, above everything while
                    it's to do: nothing else on the page matters until it is.
                    Once ready it moves into the list (TripInsuranceSummary). */}
                {isPaid && !hasEnded && requirementsCardShown(requirements) && (
                    <div className="pt-6 sm:pt-8">
                        <TripRequirementsGuest bookingId={booking.id} view={requirements} />
                    </div>
                )}

                {/* The action card comes first on a phone — canceling, adding
                    extras and the countdown are what someone opens this page
                    for, and burying them under ten reference sections means
                    scrolling past all of it every time. */}
                <div className="grid gap-8 lg:gap-10 lg:grid-cols-[1fr_320px] lg:items-start pt-6 sm:pt-8">

                    {/* ── Left: the trip itself ───────────────────────────── */}
                    <div className="space-y-7 sm:space-y-8 min-w-0 order-2 lg:order-1">

                        <TripSection title="Your trip">
                            <TripDatesBlock
                                start={booking.start_time}
                                end={booking.end_time}
                                struck={isCanceled}
                            />
                        </TripSection>

                        <TripSection
                            title="Location"
                            action={!isCanceled && <GetDirectionsLink pickupLocation={booking.pickup_location} />}
                        >
                            <TripLocation pickupLocation={booking.pickup_location} struck={isCanceled} />
                        </TripSection>

                        <TripVehicleSwapSection swaps={booking.vehicle_swaps} voice="guest" />

                        {/* What we recorded when the car was handed over (the
                            owners' pickup check, inspection.ts). High on the
                            page: the guest reads it standing at the car, and
                            it was missed further down (Test 28, 2026-12-04). */}
                        {pickupRecord && (
                            <TripSection title="The car at pickup">
                                <p className="text-lg text-ink">
                                    {pickupRecord.odometer.toLocaleString('en-US')} miles · fuel {pickupRecord.fuel === 'F' ? 'full' : pickupRecord.fuel === 'E' ? 'empty' : pickupRecord.fuel}
                                </p>
                                {pickupRecord.damageNotes ? (
                                    <>
                                        <p className="text-sm text-muted mt-1">Damage we've already noted:</p>
                                        <ul className="text-sm text-ink list-disc pl-5">
                                            {pickupRecord.damageNotes.split('\n').map(l => l.trim()).filter(Boolean).map(line => (
                                                <li key={line}>{line}</li>
                                            ))}
                                        </ul>
                                    </>
                                ) : (
                                    <p className="text-sm text-ink mt-1">No damage noted.</p>
                                )}
                                <p className="text-sm text-muted max-w-md mt-2">
                                    Spot anything not listed?{' '}
                                    <a href={CONTACT_SMS_HREF} className="font-semibold text-pine-500 hover:underline">Text us</a> at {CONTACT_PHONE} before you drive.
                                </p>
                            </TripSection>
                        )}

                        <TripSection title="Total miles included">
                            <p className="text-lg text-ink">
                                {unlimitedMiles ? 'Unlimited' : `${formatMiles(receipt.milesIncluded)} miles`}
                            </p>
                            <p className="text-sm text-muted max-w-md">
                                {unlimitedMiles
                                    ? 'You added unlimited mileage to this trip, so there is no per-mile charge however far you drive.'
                                    : `If you exceed ${formatMiles(receipt.milesIncluded)} miles total, you'll be charged $${receipt.perMileFee.toFixed(2)} for each additional mile.`}
                            </p>
                        </TripSection>

                        <TripSection title="Total cost">
                            <p className="text-lg text-ink">${totalPaid.toFixed(2)}</p>
                            {paidSinceCheckout > 0 && (
                                <p className="text-sm text-muted">
                                    ${Number(booking.total_price).toFixed(2)} at booking, plus $
                                    {paidSinceCheckout.toFixed(2)} in charges since.
                                </p>
                            )}
                            <Link
                                to="/trips/$bookingId/receipt"
                                params={{ bookingId: booking.id }}
                                className="inline-block text-sm font-semibold text-pine-500 hover:underline"
                            >
                                View detailed receipt
                            </Link>
                        </TripSection>

                        <TripDepositSection
                            bookingId={booking.id}
                            deposit={payments.deposit}
                            card={payments.card}
                            hasCard={payments.hasCard}
                            voice="guest"
                            tripStart={booking.start_time}
                            tripEnd={booking.end_time}
                            active={isPaid && booking.status === 'confirmed'}
                            onChanged={() => router.invalidate()}
                        />

                        <TripExtensionsSection
                            extensions={payments.extensions}
                            voice="guest"
                            onChanged={() => router.invalidate()}
                        />

                        <TripChargesSection
                            bookingId={booking.id}
                            charges={payments.charges}
                            voice="guest"
                            onChanged={() => router.invalidate()}
                        />

                        <TripSection
                            title="Cancellation policy"
                            action={
                                <Link
                                    to="/policies/cancellation"
                                    className="text-sm font-semibold text-pine-500 hover:underline"
                                >
                                    Learn more
                                </Link>
                            }
                        >
                            <p className="text-lg text-ink">{bookingRateLabel(booking.booking_rate)}</p>
                            {/* Interpolated from the same helper the checkout
                                page and the policy page use, so the date shown
                                here is the date actually enforced. */}
                            <p className="text-sm text-muted max-w-md">
                                Free cancellation until {formatBusinessDateTime(cancelDeadline)}.
                            </p>
                        </TripSection>

                        {/* The finished insurance step: the policy we verified and
                            the signed agreement. Here, not at the top, once
                            there's nothing left to do. */}
                        {!(isPaid && !hasEnded && requirementsCardShown(requirements)) && (
                            <TripInsuranceSummary view={requirements} />
                        )}

                        {/* Present and deliberately empty: BlueFin has no
                            protection product yet. Worded as a plain statement
                            rather than "coming soon", because a heading with
                            nothing under it on a rental reservation reads as
                            though coverage is included and merely unlisted. */}
                        <TripSection title="Protection options">
                            <p className="text-sm text-muted max-w-md">
                                No protection plan is included with this trip. Your own auto
                                insurance covers it, which is why we verify it before pickup.
                            </p>
                        </TripSection>

                        <TripSection title="License plate">
                            <p className="text-lg text-ink">{car.license_plate ?? '- -'}</p>
                        </TripSection>

                        <TripSection
                            title={`Trip photos${mediaCount > 0 ? ` (${mediaCount})` : ''}`}
                            action={
                                GUEST_TRIP_MEDIA_UPLOADS_ENABLED ? (
                                    <Link
                                        to="/trips/$bookingId/photos"
                                        params={{ bookingId: booking.id }}
                                        className="text-sm font-semibold text-pine-500 hover:underline"
                                    >
                                        {mediaCount > 0 ? 'View and add more' : 'Add photos'}
                                    </Link>
                                ) : mediaCount > 0 ? (
                                    <Link
                                        to="/trips/$bookingId/photos"
                                        params={{ bookingId: booking.id }}
                                        className="text-sm font-semibold text-pine-500 hover:underline"
                                    >
                                        View
                                    </Link>
                                ) : undefined
                            }
                        >
                            <p className="text-sm text-muted max-w-md">
                                {GUEST_TRIP_MEDIA_UPLOADS_ENABLED
                                    ? 'Photos and videos of the car, shared with Bluefin. Taking a few at pickup and drop-off is your record of its condition.'
                                    : 'Photos and videos we take of the car at pickup and return, as the record of its condition.'}
                            </p>
                        </TripSection>

                        <TripExtrasSection
                            bookingId={booking.id}
                            extras={extras}
                            voice="guest"
                            canRequestMore={isPaid && !hasStarted}
                        />

                        <AdditionalDriversSection
                            bookingId={booking.id}
                            drivers={drivers}
                            voice="guest"
                            canManage={canManageDrivers}
                            tripStart={booking.start_time}
                        />

                        {/* Only once the trip is paid for — the message carries
                            arrival instructions for a car that isn't reserved
                            until then. */}
                        {isPaid && (
                            <TripMessages booking={booking} lockboxCode={lockboxCode} />
                        )}

                        {booking.status === 'completed' && (
                            <TripReview booking={booking} review={review} isAdmin={isAdmin} />
                        )}
                    </div>

                    {/* ── Right: state and what you can do about it ───────── */}
                    <div className="space-y-5 sm:space-y-6 order-1 lg:order-2 lg:sticky lg:top-6">

                        <div className="bg-surface border border-line rounded-2xl p-5 sm:p-6 space-y-4">
                            <div className="flex flex-wrap gap-2">
                                {/* Keyed by phase, not status: a trip that has ended reads
                                    "Completed" from the moment it ends, not an hour later. */}
                                <TripPhaseBadge phase={phase} />
                                {/* "Ready for pickup" only until pickup: during the trip,
                                    "In progress" says it. A trip that started without
                                    being ready still shows what's missing. */}
                                {isPaid && !hasEnded && requirements.readiness !== 'not-applicable'
                                    && !(hasStarted && requirements.readiness === 'ready') && (
                                    <a
                                        href="#insurance"
                                        className={`inline-block text-xs font-bold px-3 py-1 rounded-full ${renterMustAct(requirements.readiness) ? 'bg-amber-300/60 text-ink' : 'bg-subtle text-ink'}`}
                                    >
                                        {GUEST_READINESS_LABEL[requirements.readiness].toUpperCase()}
                                    </a>
                                )}
                            </div>

                            {isCanceled ? (
                                booking.canceled_by === 'system' ? (
                                    // A payment that arrived after the checkout's
                                    // hold lapsed, for dates booked meanwhile.
                                    <p className="text-ink">
                                        Someone else booked this car for these dates while your checkout was open,
                                        so we couldn't confirm this trip. We've refunded your payment in full.
                                    </p>
                                ) : (
                                    <p className="text-ink">This trip was canceled.</p>
                                )
                            ) : isPaid && !hasEnded ? (
                                <>
                                    <p className="text-ink">
                                        {hasStarted ? (
                                            <>Your trip ends in{' '}
                                                <span className="font-bold">{getRelativeTimeString(endDate, now)}</span>.
                                            </>
                                        ) : (
                                            <>Your trip starts in{' '}
                                                <span className="font-bold">{getRelativeTimeString(startDate, now)}</span>.
                                            </>
                                        )}
                                    </p>
                                    {GUEST_TRIP_MEDIA_UPLOADS_ENABLED && (
                                        <p className="text-sm text-muted">
                                            {hasStarted
                                                ? 'Take photos of the car before you hand it back — they’re your record of how you returned it.'
                                                : 'Take a few photos of the car when you pick it up, so its condition at handover is on record.'}
                                        </p>
                                    )}
                                    {/* The code is what a guest opens this page for
                                        at the car, and it used to be only in the
                                        last section (critique, 2026-12-07).
                                        lockboxCode is already gated
                                        (guestLockboxCode): null until the hold is
                                        in and the trip is ready. While it isn't
                                        ready, the insurance card above says why. */}
                                    {lockboxCode ? (
                                        <div className="border-t border-line pt-4 space-y-1">
                                            <p className="text-xs font-bold uppercase tracking-wider text-muted">Lockbox code</p>
                                            <p className="text-3xl font-bold tracking-wider text-ink">{lockboxCode}</p>
                                            <a href="#messages" className="inline-block text-sm font-semibold text-pine-500 hover:underline">
                                                {hasStarted ? 'Trip messages' : 'Pickup instructions'}
                                            </a>
                                        </div>
                                    ) : requirements.readiness === 'ready' || requirements.readiness === 'not-applicable' ? (
                                        <p className="text-sm text-muted">
                                            Your lockbox code arrives by email once your security hold is in place, about{' '}
                                            {DEPOSIT_PLACE_BEFORE_HOURS} hours before pickup.
                                        </p>
                                    ) : null}
                                </>
                            ) : phase === 'ended' ? (
                                // Used to fall through to nothing: just a badge.
                                <>
                                    <p className="text-ink">
                                        Your trip ended{' '}
                                        <span className="font-bold">{formatBusinessDateTime(endDate)}</span>.
                                        Thanks for driving with {BUSINESS.name}.
                                    </p>
                                    <p className="text-sm text-muted">
                                        Your receipt is below, along with anything charged or refunded since
                                        you booked.
                                    </p>
                                    <Link
                                        to="/trips/$bookingId/receipt"
                                        params={{ bookingId: booking.id }}
                                        className="block w-full text-center px-4 py-2.5 rounded-xl border border-line text-ink text-sm font-bold hover:bg-subtle transition-colors"
                                    >
                                        View receipt
                                    </Link>
                                </>
                            ) : null}

                            {notice && <p className="text-sm text-pine-700">{notice}</p>}

                            {canExtend && (
                                <button
                                    type="button"
                                    onClick={() => setExtending(true)}
                                    disabled={openExtension}
                                    className="w-full px-4 py-2.5 rounded-xl bg-brand text-on-brand text-sm font-bold hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                    {openExtension ? 'Extension in progress' : 'Extend trip'}
                                </button>
                            )}

                            {isPaid && !hasStarted && (
                                <Link
                                    to="/trips/$bookingId/extras"
                                    params={{ bookingId: booking.id }}
                                    className="block w-full text-center px-4 py-2.5 rounded-xl border border-line text-ink text-sm font-bold hover:bg-subtle transition-colors"
                                >
                                    Request extras
                                </Link>
                            )}

                            {/* Canceling lives here now rather than on the
                                my-bookings card: it belongs with the trip it
                                cancels, next to the policy that governs it. */}
                            {canCancel && (
                                <button
                                    type="button"
                                    onClick={() => setCanceling(true)}
                                    className="w-full px-4 py-2.5 rounded-xl border border-line text-red-700 text-sm font-bold hover:bg-red-50 hover:border-red-700 transition-colors cursor-pointer"
                                >
                                    Cancel trip
                                </button>
                            )}
                        </div>

                        <TripPaymentSection
                            paymentState={paymentState}
                            booking={booking}
                            card={card}
                            onRecheck={() => router.invalidate()}
                            paidAfterBooking={paidSinceCheckout}
                        />

                        <p className="text-xs font-bold uppercase tracking-wider text-muted">
                            Reservation #{booking.id.slice(0, 8).toUpperCase()}
                        </p>

                        <Link
                            to="/trips"
                            className="block text-muted hover:text-ink text-sm transition-colors"
                        >
                            All my trips →
                        </Link>
                    </div>
                </div>
            </div>

            {showBookedModal && (
                <BookedTripModal
                    car={car}
                    startTime={booking.start_time}
                    endTime={booking.end_time}
                    pickupLocation={booking.pickup_location}
                    stepLeft={renterMustAct(requirements.readiness)}
                    onClose={() => {
                        setModalDismissed(true)
                        // Drop the param so a refresh doesn't re-open it. The
                        // local flag above still does the work — this only keeps
                        // the URL honest about what it's showing.
                        void navigate({
                            to: '.',
                            search: ({ booked: _booked, ...rest }) => rest,
                            replace: true,
                        })
                    }}
                />
            )}

            {extending && (
                <ExtendTripDialog
                    bookingId={booking.id}
                    currentEnd={booking.end_time}
                    onClose={() => setExtending(false)}
                    onDone={async (message) => {
                        // Refresh, then close: the dialog's button spins until
                        // the page shows the new end.
                        await router.invalidate()
                        setExtending(false)
                        setNotice(message)
                    }}
                />
            )}

            {canceling && (
                <CancelTripDialog
                    bookingId={booking.id}
                    totalPaid={Number(booking.total_price)}
                    onClose={() => setCanceling(false)}
                    onCanceled={async () => {
                        await router.invalidate()
                        setCanceling(false)
                    }}
                />
            )}
        </div>
    )
}

type TripData = ReturnType<typeof Route.useLoaderData>

// Completed trips only
function TripReview({
    booking,
    review,
    isAdmin,
}: {
    booking: TripData['booking']
    review: TripData['review']
    isAdmin: boolean
}) {
    const router = useRouter()
    const [writing, setWriting] = useState(false)

    if (review?.removed) {
        return (
            <TripSection title="Your review">
                <p className="text-sm text-muted">This review was removed by Bluefin.</p>
            </TripSection>
        )
    }

    if (review) {
        return (
            <TripSection title={review.is_mine ? 'Your review' : 'Guest review'}>
                <ReviewItem review={review} />
            </TripSection>
        )
    }

    if (isAdmin) return null

    return (
        <TripSection title="How was your trip?">
            <div className="flex items-center justify-between gap-4">
                <p className="text-sm text-muted">
                    Your review is shown on this car’s page and helps other guests choose.
                </p>
                <button
                    onClick={() => setWriting(true)}
                    className="shrink-0 px-4 py-2 rounded-lg bg-brand text-on-brand text-sm font-semibold hover:opacity-90 transition-opacity cursor-pointer"
                >
                    Write a review
                </button>
            </div>

            {writing && (
                <ReviewDialog
                    mode="create"
                    trips={[{
                        id: booking.id,
                        start_time: booking.start_time,
                        end_time: booking.end_time,
                        cars: booking.cars,
                    }]}
                    onClose={() => setWriting(false)}
                    onSaved={async () => {
                        await router.invalidate()
                        setWriting(false)
                    }}
                />
            )}
        </TripSection>
    )
}
