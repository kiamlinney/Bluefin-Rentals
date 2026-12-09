import {createFileRoute, Link, useRouter} from '@tanstack/react-router'
import {getAdditionalDrivers, getBookingById, getCarPriceOverrides, getTripExtras, getTripLockboxCode} from "@/lib/db.ts";
import {AdditionalDriversSection} from "@/components/trip/AdditionalDriversSection";
import {TripExtrasSection} from "@/components/trip/TripExtrasSection";
import {TripMessages} from "@/components/trip/TripMessages";
import {
    businessDateKey,
    businessWallClockTime,
    formatBusinessDate,
    formatBusinessDateTime,
    formatBusinessTime,
    getRelativeTimeString,
} from "@/lib/dates.ts";
import {bookingRateLabel} from "@/lib/booking-rate.ts";
import {effectiveFreeCancellationDeadline} from "@/lib/cancellation-policy.ts";
import { Plane, CarFront, Check, X, ArrowRight, ChevronDown, Phone, MessageSquare, Mail} from 'lucide-react';
import {useState, type ReactNode} from "react";
import {displayName, firstName, formatPhone} from "@/lib/profile.ts";
import {carMainImageUrl} from "@/lib/car-images.ts";
import {carSlug} from "@/lib/slug.ts";
import {buildOverrideMap, calculateTripPrice, NO_PRICING_RULES} from "@/lib/pricing.ts";
import {calculateOverage, distanceFeeForTrip, formatMiles, milesIncluded} from "@/lib/distance.ts";
import {hasUnlimitedMileage} from "@/lib/extras.ts";
import {buildReceipt} from "@/lib/receipt.ts";
import {money} from "@/lib/email-template.ts";
import {getTripPayments} from "@/lib/payments";
import {ownerChargeBlockedReason, paidAfterCheckout} from "@/lib/charges";
import {taxContextFromQuote} from "@/lib/tax";
import {TripChargesSection} from "@/components/trip/TripChargesSection";
import {TripDepositSection} from "@/components/trip/TripDepositSection";
import {TripExtensionsSection} from "@/components/trip/TripExtensionsSection";
import {ExtensionRequestModal} from "@/components/admin/ExtensionRequestModal";
import {SwapVehicleModal} from "@/components/admin/SwapVehicleModal";
import {CancelTripModal} from "@/components/admin/CancelTripModal";
import {AddExtrasModal} from "@/components/admin/AddExtrasModal";
import {ExtendTripDialog} from "@/components/trip/ExtendTripDialog";
import {tripPhase} from "@/lib/booking-status";
import {TripPhaseBadge} from "@/components/trip/TripPhaseBadge";
import {getCustomerFlags} from "@/lib/crm";
import {CustomerFlags} from "@/components/admin/CustomerFlags";
import {TripVehicleSwapSection} from "@/components/trip/TripVehicleSwapSection";
import {getTripRequirements} from "@/lib/trip-documents";
import {InsuranceReviewSection} from "@/components/admin/InsuranceReviewSection";
import {TripInspectionSection} from "@/components/admin/TripInspectionSection";
import {getTripInspections} from "@/lib/inspections";
import {inspectionDue} from "@/lib/inspection";
import {hasPrepaidFuel} from "@/lib/trip-messages";
import {isAirportPickup} from "@/components/trip/TripLocation";
import {SHORT_TRIP_DAYS} from "@/lib/cancellation-policy.ts";

export const Route = createFileRoute('/admin/reservation/$bookingId')({
    loader: async ({ params }) => {
        // All at once. Only the price overrides (the car the trip was priced
        // on, which after a swap isn't the current one) and the customer's
        // flags need the booking first, so they chain off it; everything else
        // goes by the booking id. One after another, these ten calls took
        // about 5 seconds on the dev server (2026-12-09); together, about 1.
        const id = params.bookingId
        const bookingP = getBookingById({ data: id })
        const [booking, priceOverrides, flags, drivers, lockboxCode, extras, payments, requirements, inspections] = await Promise.all([
            bookingP,
            bookingP.then(b => getCarPriceOverrides({ data: String((b.pricing_car ?? b.cars).id) })),
            bookingP.then(async b => (await getCustomerFlags({ data: [b.user_id] }))[b.user_id] ?? { tags: [], blocked: false }),
            getAdditionalDrivers({ data: id }),
            getTripLockboxCode({ data: id }),
            getTripExtras({ data: id }),
            getTripPayments({ data: id }),
            getTripRequirements({ data: id }),
            getTripInspections({ data: id }),
        ])
        return { booking, priceOverrides, drivers, lockboxCode, extras, payments, flags, requirements, inspections }
    },
    component: ReservationDetailsPage,
})

// Below lg the page is split into tabs, Turo-style; from lg up every section
// shows in the two columns as before. Pure CSS: a section outside the active
// tab is `hidden lg:block`, so it stays mounted and keeps its state.
type Tab = 'details' | 'checks' | 'guest' | 'messages'

function ReservationDetailsPage() {
    const { booking, priceOverrides, drivers, lockboxCode, extras, payments, flags, requirements, inspections } = Route.useLoaderData()
    const car = booking.cars
    const profile = booking.profiles
    // Shared with the trip list and the profile pages, so the same renter reads
    // the same way everywhere.
    const renterName = displayName(profile)

    // Status and clock together (tripPhase), the same as the guest's page: a
    // trip that has ended reads as ended before the hourly job marks it
    // completed, and a canceled one never counts down.
    const phase = tripPhase(booking)
    const isCanceled = phase === 'canceled'
    // A checkout that was abandoned or declined: never a trip at all.
    const isUnpaid = phase === 'not-paid'

    // getBookingById selects trip_media(count), which Supabase returns as a
    // one-element array of aggregates.
    const mediaCount = booking.trip_media?.[0]?.count ?? 0

    const now = new Date()
    const startDate = new Date(booking.start_time)
    const endDate = new Date(booking.end_time)

    // profiles.created_at is nullable, unlike bookings.created_at.
    const createdAt = profile.created_at ? new Date(profile.created_at) : null

    // ── Mileage ──────────────────────────────────────────────────────────────
    // The rate falls with trip length (src/lib/distance.ts), so this needs the
    // trip's quote, not just its dates — and the quote it needs is the one the
    // guest was actually charged against.
    //
    // buildReceipt reads that off bookings.price_quote, which is also what the
    // receipt page prints. Recomputing here instead would price the trip against
    // *today's* per-day overrides, so editing a September price in the calendar
    // would change the allowance shown for a trip that was booked in August —
    // and this page and the receipt it links to would disagree about the same
    // trip.
    const receipt = buildReceipt(booking, car)

    // Only for bookings predating the price_quote column, which have no snapshot
    // to read. Recomputing is wrong in principle and right in practice here: the
    // alternative for a legacy row is no mileage figure at all.
    //
    // The stored timestamps are UTC instants and calculateTripPrice wants
    // wall-clock strings, so they go through businessDateKey/businessWallClockTime
    // — the same pair buildCheckoutSearch uses, for the same reason. Slicing the
    // ISO string would take the *UTC* day, which is the next day for a
    // late-evening Central return and would bill an extra 200 miles.
    //
    // No pickup fee: it doesn't enter the ratio, and the row stores only the
    // rendered location string so the selection can't be reconstructed anyway
    // (see the known gap in src/lib/checkout-search.ts).
    //
    // Against the car the trip was priced on, which after a swap isn't the
    // current one — same rule buildReceipt follows.
    const pricingCar = booking.pricing_car ?? car
    const fallbackQuote = receipt.quote
        ? null
        : calculateTripPrice({
            startDate: businessDateKey(startDate),
            startTime: businessWallClockTime(startDate),
            endDate: businessDateKey(endDate),
            endTime: businessWallClockTime(endDate),
            basePricePerDay: Number(pricingCar.price_per_day),
            overrides: buildOverrideMap(priceOverrides),
            // These rows predate the automatic pricing rules too.
            pricingRules: NO_PRICING_RULES,
        })

    // What the guest was told about canceling — and, since cancelBooking now
    // enforces the policy, also the rule it applies. effectiveFreeCancellation-
    // Deadline rather than freeCancellationDeadline: the raw helper doesn't
    // know about the late-booking grace or the cap that keeps non-refundable
    // from outlasting refundable, so on a short-lead booking it would show a
    // later deadline than the one actually enforced.
    // What this trip has actually brought in: the checkout less its refund, plus
    // every charge since net of its refunds (a kept deposit included). The
    // checkout total alone overstated a canceled trip and understated an
    // extended one.
    const checkoutRefunded = Number(booking.refunded_amount) || 0
    const later = paidAfterCheckout([...payments.charges, ...payments.deposit.history])
    const earnings = {
        checkoutRefunded,
        later,
        total: Math.round((Number(booking.total_price) - checkoutRefunded + later) * 100) / 100,
    }

    const cancelDeadline = effectiveFreeCancellationDeadline(booking.booking_rate, {
        bookedAt: new Date(booking.created_at),
        tripStart: startDate,
    })

    const totalMilesIncluded = fallbackQuote
        ? milesIncluded(fallbackQuote.billableDays)
        : receipt.milesIncluded
    const perMileFee = fallbackQuote
        ? distanceFeeForTrip(pricingCar, fallbackQuote, Number(pricingCar.price_per_day))
        : receipt.perMileFee
    // An unlimited-mileage trip has no allowance to exceed, so there is nothing
    // to charge however far it was driven. Zeroed here rather than hidden at
    // render, so no figure exists to be read off the page and billed by hand.
    const unlimitedMiles = hasUnlimitedMileage(receipt.quote)
    const overage = unlimitedMiles
        ? { milesOver: 0, amount: 0 }
        : calculateOverage(booking.miles_driven ?? 0, totalMilesIncluded, perMileFee)

    // The phone column is nullable and free-form — it's whatever the renter typed,
    // so it isn't guaranteed to be 10 digits. The old version sliced blindly,
    // which turned a 7-digit or already-formatted number into nonsense like
    // "555-123-" rather than just showing what was stored.
    const numberFormatted = formatPhone(profile.phone)

    const formatTime = (date: Date): string => formatBusinessTime(date)

    const formatDate = (date: Date): string =>
        formatBusinessDate(date, { weekday: 'long', month: 'long', day: 'numeric' })

    const formatDateYear = (date: Date): string =>
        formatBusinessDate(date, { month: 'long', year: 'numeric' })

    const startsIn = getRelativeTimeString(startDate, now)
    const endsIn = getRelativeTimeString(endDate, now)

    const hasStarted = now >= startDate

    const router = useRouter()

    const [swapping, setSwapping] = useState(false)
    const [canceling, setCanceling] = useState(false)
    const [extending, setExtending] = useState(false)
    const [addingExtras, setAddingExtras] = useState(false)
    const [notice, setNotice] = useState<string | null>(null)
    // One "Charge guest" dialog, opened from the Additional charges section, the
    // trip card's "Charge guest" mid-trip, or "Charge for incidentals" once it ends.
    const [charging, setCharging] = useState(false)
    const chargeBlockedReason = ownerChargeBlockedReason(booking, now)

    // Changes we make for a guest who asked by text or call: no request for
    // anyone to approve, charged to their card on the spot (the dialogs warn
    // first). Confirmed trips that haven't ended, the same as the guest's own
    // Extend button; extras also work mid-trip.
    const canActForGuest = booking.status === 'confirmed' && phase !== 'ended'
    const openExtension = payments.extensions.some(e => e.status === 'pending' || e.status === 'requested')
    const tripActions = canActForGuest && (
        <>
            <button
                onClick={() => setExtending(true)}
                disabled={openExtension}
                className="w-full py-2.5 border border-gray-300 rounded-lg text-sm font-semibold text-gray-700 hover:bg-gray-50 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
                {openExtension ? 'Extension in progress' : 'Extend trip'}
            </button>
            <button
                onClick={() => setAddingExtras(true)}
                className="w-full py-2.5 border border-gray-300 rounded-lg text-sm font-semibold text-gray-700 hover:bg-gray-50 transition-colors cursor-pointer"
            >
                Add extras
            </button>
        </>
    )
    // Outside "Change trip", so it still shows once the buttons fold away.
    const noticeLine = notice && <p className="text-sm text-gray-700">{notice}</p>

    const insuranceReview = (
        <InsuranceReviewSection
            bookingId={booking.id}
            view={requirements}
            tripEnd={booking.end_time}
            guestName={firstName(profile)}
        />
    )
    const insuranceFirst = requirements.readiness === 'verifying' || requirements.overdue

    // Tappable, for an owner calling a guest from the car. They looked like
    // links before and weren't.
    const phoneHref = profile.phone ? profile.phone.replace(/[^\d+]/g, '') : null

    const pageTitle = isCanceled ? 'Canceled trip'
        : phase === 'ended' ? 'Past trip'
        : phase === 'awaiting-payment' ? 'Unpaid hold'
        : isUnpaid ? 'Abandoned checkout'
        : 'Booked trip'

    // ── Phone tabs ───────────────────────────────────────────────────────────
    // Checks only for a trip that has them, Messages only once some were sent.
    // Guest carries a dot while the insurance waits on us, since on a phone it
    // no longer leads the page; Checks carries one while a check is due
    // (inspectionDue: the pickup once open, the return once the trip has ended).
    const hasChecks = !isCanceled && !isUnpaid
    const hasMessages = booking.status === 'confirmed' || booking.status === 'completed'
    const tabs: { id: Tab; label: string; dot?: boolean }[] = [
        { id: 'details', label: 'Details' },
        ...(hasChecks ? [{ id: 'checks' as const, label: 'Checks', dot: inspectionDue(inspections, booking.end_time, now) }] : []),
        { id: 'guest', label: 'Guest', dot: insuranceFirst },
        ...(hasMessages ? [{ id: 'messages' as const, label: 'Messages' }] : []),
    ]
    const [chosenTab, setTab] = useState<Tab>('details')
    // A tab that went away (the trip was canceled while it was open) falls back to Details.
    const tab = tabs.some(t => t.id === chosenTab) ? chosenTab : 'details'
    const onTab = (t: Tab) => (tab === t ? '' : 'hidden lg:block')

    // "Change trip" folds the status card's buttons away on a phone; from lg
    // up they always show and the toggle doesn't render.
    const [changeOpen, setChangeOpen] = useState(false)
    const changeTrip = (buttons: ReactNode) => (
        <>
            <button
                type="button"
                onClick={() => setChangeOpen(o => !o)}
                aria-expanded={changeOpen}
                className="lg:hidden w-full py-2.5 border border-gray-300 rounded-lg text-sm font-semibold text-gray-700 hover:bg-gray-50 transition-colors cursor-pointer flex items-center justify-center gap-1.5"
            >
                Change trip
                <ChevronDown size={16} className={changeOpen ? 'rotate-180 transition-transform' : 'transition-transform'} aria-hidden="true" />
            </button>
            <div className={changeOpen ? 'flex flex-col gap-y-2' : 'hidden lg:flex lg:flex-col lg:gap-y-2'}>
                {buttons}
            </div>
        </>
    )

    const shortDate = (date: Date): string =>
        formatBusinessDate(date, { weekday: 'short', month: 'short', day: 'numeric' })

    return (
        <div className="pt-3 pb-8 md:pb-16 lg:pt-16 px-4 md:px-8">
            <div className="max-w-5xl mx-auto">

                {/* Phones: a centred title, then the tabs, which stay at the
                    top while the page scrolls (a direct child of this tall
                    container, so the sticky never runs out). */}
                <div className="lg:hidden text-center">
                    <h1 className="text-lg font-bold text-black">{pageTitle}</h1>
                    <p className="text-sm text-gray-500">{renterName}</p>
                </div>
                <nav
                    aria-label="Reservation sections"
                    className="lg:hidden sticky top-0 z-20 -mx-4 md:-mx-8 mt-2 mb-6 flex bg-white border-b border-gray-200"
                >
                    {tabs.map(t => (
                        <button
                            key={t.id}
                            type="button"
                            onClick={() => setTab(t.id)}
                            aria-current={tab === t.id ? 'page' : undefined}
                            className={[
                                'flex-1 -mb-px py-3 border-b-2 text-xs font-bold uppercase tracking-wider cursor-pointer',
                                tab === t.id ? 'border-gray-900 text-gray-900' : 'border-transparent text-gray-400',
                            ].join(' ')}
                        >
                            {t.label}
                            {t.dot && (
                                <span className="ml-1 inline-block w-1.5 h-1.5 rounded-full bg-amber-500 align-middle" aria-label="needs attention" />
                            )}
                        </button>
                    ))}
                </nav>

                {/* Phones, Details tab: the car, then the dates, short. */}
                {tab === 'details' && (
                    <div className="lg:hidden mb-8 space-y-5">
                        <div className="flex items-center gap-4 pb-5 border-b border-gray-200">
                            <img
                                src={carMainImageUrl(car.id)}
                                alt={`${car.make} ${car.model} ${car.year}`}
                                className="w-28 h-18 object-cover rounded-lg shrink-0"
                                decoding="async"
                            />
                            <div className="min-w-0">
                                <p className="font-semibold text-gray-900">{car.make} {car.model} {car.year}</p>
                                <Link
                                    to="/fleet/$carSlug"
                                    params={{ carSlug: carSlug(car) }}
                                    className="text-sm font-semibold text-emerald-700 hover:underline cursor-pointer"
                                >
                                    View car details
                                </Link>
                            </div>
                        </div>
                        <section className="pb-5 border-b border-gray-200">
                            <h3 className="text-xs font-bold uppercase tracking-wider text-black">
                                {renterName?.split(' ')[0]}'s Trip
                            </h3>
                            <div className="mt-2 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
                                <div>
                                    <div className="text-lg font-bold">{shortDate(startDate)}</div>
                                    <div className="text-sm text-gray-500">{formatTime(startDate)}</div>
                                </div>
                                <ArrowRight size={18} className="text-gray-400" aria-hidden="true" />
                                <div className="text-right">
                                    <div className="text-lg font-bold">{shortDate(endDate)}</div>
                                    <div className="text-sm text-gray-500">{formatTime(endDate)}</div>
                                </div>
                            </div>
                        </section>
                    </div>
                )}

                {/* Car Title & Thumbnail Grid Header - from lg up only; phones get the block above */}
                <header className="hidden lg:flex flex-col-reverse gap-4 sm:flex-row sm:justify-between sm:items-start border-b border-gray-300 pb-4 mb-8">
                    <div>
                        <h1 className="sm:mb-6 text-3xl sm:text-4xl text-black tracking-tight font-bold">
                            {pageTitle}
                        </h1>
                    </div>
                    <div className="flex flex-row-reverse sm:flex-row items-center justify-end gap-3 sm:text-right">
                        <div>
                            <h2 className="text-sm font-semibold text-gray-800">
                                {car.make} {car.model} {car.year}
                            </h2>
                            <Link
                                to="/fleet/$carSlug"
                                params={{ carSlug: carSlug(car) }}
                                className="text-sm font-semibold text-emerald-700 hover:underline cursor-pointer">
                                View car details
                            </Link>
                        </div>
                        <img
                            src={carMainImageUrl(car.id)}
                            alt={`${car.make} ${car.model} ${car.year}`}
                            className="w-28 h-18 object-cover rounded-md border border-gray-100 shrink-0"
                            decoding="async"
                        />
                    </div>
                </header>

                {/* The Two Columns */}
                {/* In large screens, right column takes up 360px, left column takes up the rest, (1 fractional unit) */}
                <div className="grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-2 lg:gap-12 items-start">

                    {/* LEFT COLUMN, 1fr width. Second on a phone: the status
                        card, its actions and the renter's contact details come
                        first, as on the guest page (critique, 2026-12-07). They
                        were below all of this. */}
                    <div className="space-y-8 min-w-0 order-2 lg:order-1">
                        {/* The owners' own task, first while it's waiting on
                            them: verifying holds up the guest's code, and an
                            overdue trip needs a decision. */}
                        {insuranceFirst && <div className={onTab('guest')}>{insuranceReview}</div>}

                        {/* Each run of sections sits in a wrapper for its phone
                            tab. empty:hidden keeps a wrapper whose sections all
                            rendered nothing from adding a gap on desktop. */}
                        <div className={`space-y-8 empty:hidden ${onTab('details')}`}>
                        {/* Date/Time Banner - from lg up; phones show the short dates at the top */}
                        <section className="hidden lg:flex flex-wrap items-center gap-x-4 gap-y-2 sm:gap-6 border-b border-gray-200 pb-6">
                            <div>
                                <span className="text-xs font-bold uppercase tracking-wider text-black">
                                    {renterName?.split(' ')[0]}'s Trip
                                </span>
                                <div className="text-lg font-bold mt-0.5">{formatDate(startDate)}</div>
                                <div className="text-sm text-gray-500">{formatTime(startDate)}</div>
                            </div>
                            {/* Dash and spacer label only line up when the dates sit side by side */}
                            <div className="hidden sm:block h-0.5 w-8 bg-gray-400 " />
                            <div>
                                <span className="hidden sm:inline text-xs font-bold uppercase tracking-wider text-gray-400 invisible">
                                    End
                                </span>
                                <div className="text-lg font-bold mt-0.5">{formatDate(endDate)}</div>
                                <div className="text-sm text-gray-500">{formatTime(endDate)}</div>
                            </div>
                        </section>

                        {/* Location Panel */}
                        <section className="space-y-2">
                            <h3 className="text-xs font-bold uppercase tracking-wider text-black">Location</h3>
                            <div className="flex items-center gap-3 text-sm text-gray-500">
                                {isAirportPickup(booking.pickup_location) ? (
                                    <div className="flex items-center gap-2">
                                        <div className="p-2 border border-gray-700 rounded-full bg-gray-50 text-gray-700">
                                            <Plane size={20}/>
                                        </div>
                                        <p>Minneapolis−Saint Paul International Airport</p>
                                    </div>
                                ) : (
                                    <div className="flex items-center gap-2 text-gray-800">
                                        <div className="p-2 border border-gray-700 rounded-full bg-gray-50">
                                            <CarFront size={20}/>
                                        </div>
                                        <p>{booking.pickup_location}</p>
                                    </div>
                                )}

                            </div>
                        </section>

                        <TripVehicleSwapSection swaps={booking.vehicle_swaps} voice="host" />

                        <section className="space-y-1">
                            <h3 className="text-xs font-bold uppercase tracking-wider text-black">Total Earnings</h3>
                            <p className="text-lg text-gray-700">{money(earnings.total)}</p>
                            {(earnings.checkoutRefunded > 0 || earnings.later > 0) && (
                                <p className="text-sm text-gray-500">
                                    {money(booking.total_price)} at booking
                                    {earnings.checkoutRefunded > 0 && <>, less {money(earnings.checkoutRefunded)} refunded</>}
                                    {earnings.later > 0 && <>, plus {money(earnings.later)} in charges since</>}
                                </p>
                            )}
                            <Link
                                to="/trips/$bookingId/receipt"
                                params={{ bookingId: booking.id }}
                                className="text-sm font-semibold text-emerald-700 hover:underline cursor-pointer block pt-1"
                            >
                                View detailed receipt
                            </Link>
                        </section>

                        <section className="space-y-1">
                            <h3 className="text-xs font-bold uppercase tracking-wider text-black">Total Miles Included</h3>
                            <p className="text-lg text-gray-700">
                                {unlimitedMiles ? 'Unlimited' : `${formatMiles(totalMilesIncluded)} miles`}
                            </p>
                            <p className="text-sm text-gray-500 max-w-md">
                                {unlimitedMiles ? (
                                    <>
                                        {renterName?.split(' ')[0]} added unlimited mileage to this trip.
                                        No per-mile charge applies, however far it was driven.
                                    </>
                                ) : (
                                    <>
                                        {renterName?.split(' ')[0]} can be charged ${perMileFee.toFixed(2)} for every mile
                                        over the total included for the trip.
                                    </>
                                )}
                            </p>
                        </section>

                        <section className="space-y-1">
                            <h3 className="text-xs font-bold uppercase tracking-wider text-black">Miles Driven</h3>
                            {/* Written by the return check (TripInspectionSection). */}
                            {booking.miles_driven ? (
                                <p className="text-lg text-gray-500">{formatMiles(booking.miles_driven)} miles</p>
                            ) : (
                                <p className="text-lg text-gray-500">- -</p>
                            )}
                            {/* Only when there is one — a "0 miles over" line is noise. */}
                            {overage.milesOver > 0 && (
                                <p className="text-sm font-semibold text-amber-700">
                                    {formatMiles(overage.milesOver)} miles over · ${overage.amount.toFixed(2)} due
                                </p>
                            )}
                        </section>
                        </div>

                        {hasChecks && (
                            <div className={onTab('checks')}>
                            <TripInspectionSection
                                bookingId={booking.id}
                                view={inspections}
                                tripEnd={booking.end_time}
                                guestName={renterName?.split(' ')[0] ?? 'The guest'}
                                mileage={{ milesIncluded: totalMilesIncluded, perMileFee, unlimited: unlimitedMiles }}
                                prepaidRefuel={hasPrepaidFuel(receipt.quote)}
                                depositHeld={payments.deposit.charge?.status === 'authorized'}
                                mediaCount={mediaCount}
                            />
                            </div>
                        )}

                        {/* A last-hour request is time-sensitive, so it's put in
                            front of the owner the first time they open this
                            page after it arrives (once per request, per browser).
                            Outside every tab wrapper, so no phone tab hides it. */}
                        <ExtensionRequestModal
                            extension={payments.extensions.find(e => e.status === 'requested') ?? null}
                            guestName={renterName}
                            onDecided={() => router.invalidate()}
                        />

                        <div className={`space-y-8 empty:hidden ${onTab('details')}`}>
                        {/* Money after checkout: the same components the guest
                            sees, with the owner's controls. */}
                        <TripDepositSection
                            bookingId={booking.id}
                            deposit={payments.deposit}
                            card={payments.card}
                            hasCard={payments.hasCard}
                            voice="host"
                            tripStart={booking.start_time}
                            tripEnd={booking.end_time}
                            active={booking.status === 'confirmed'}
                            onChanged={() => router.invalidate()}
                        />

                        <TripExtensionsSection
                            extensions={payments.extensions}
                            voice="host"
                            onChanged={() => router.invalidate()}
                        />

                        <TripChargesSection
                            bookingId={booking.id}
                            charges={payments.charges}
                            voice="host"
                            // The server's rule: confirmed, completed, or
                            // canceled once the guest already had the car,
                            // and only from pickup on.
                            chargeBlockedReason={chargeBlockedReason}
                            hasCard={payments.hasCard}
                            // The one pre-filled amount: the overage at the per-mile
                            // rate the guest was shown when booking. The owner still
                            // confirms it.
                            suggestedMileage={overage.amount > 0 ? {
                                amount: overage.amount,
                                description: `${formatMiles(overage.milesOver)} miles over the ${formatMiles(totalMilesIncluded)}-mile allowance, at $${perMileFee.toFixed(2)} per mile`,
                            } : null}
                            taxContext={taxContextFromQuote(receipt.quote)}
                            charging={charging}
                            onChargingChange={setCharging}
                            onChanged={() => router.invalidate()}
                        />

                        <section className="space-y-1">
                            <h3 className="text-xs font-bold uppercase tracking-wider text-black">Cancellation Policy</h3>
                            <p className="text-lg text-gray-700">{bookingRateLabel(booking.booking_rate)}</p>
                            {/* The deadline is stated as a datetime rather than
                                "24 hours after booking", because it isn't always
                                24 hours: a trip booked close to its own start
                                gets a shorter window, and non-refundable is
                                capped so it can't outlast refundable. */}
                            <p className="text-sm text-gray-500 max-w-md">
                                {new Date() < cancelDeadline
                                    ? `Free cancellation until ${formatBusinessDateTime(cancelDeadline)}.`
                                    : `Free cancellation ended ${formatBusinessDateTime(cancelDeadline)}.`}
                                {booking.booking_rate === 'refundable'
                                    ? ` After that, a cancellation fee of one day (or half a day on trips of ${SHORT_TRIP_DAYS} days or less) is retained.`
                                    : ' After that, no refund is issued.'}
                            </p>
                        </section>
                        </div>

                        {!insuranceFirst && <div className={onTab('guest')}>{insuranceReview}</div>}

                        <div className={`space-y-8 empty:hidden ${onTab('details')}`}>
                        {/* On a live trip the photos link sits in the pickup and
                            return checks (TripInspectionSection), where they're
                            taken. A canceled or unpaid trip has no checks, so
                            any photos it has are reached from here. */}
                        {(isCanceled || isUnpaid) && mediaCount > 0 && (
                            <section className="space-y-1">
                                <h3 className="text-xs font-bold uppercase tracking-wider text-black">
                                    Trip Photos ({mediaCount})
                                </h3>
                                <Link
                                    to="/trips/$bookingId/photos"
                                    params={{ bookingId: booking.id }}
                                    className="text-sm font-semibold text-emerald-700 hover:underline cursor-pointer block pt-1"
                                >
                                    View
                                </Link>
                            </section>
                        )}

                        {/* The rest of this column is the guest page's own
                            components, so the two sides cannot disagree about
                            what is on a trip. voice="host" swaps the copy and
                            drops the controls the guest owns. They re-theme to
                            the admin greys on their own — .admin-shell
                            redefines the semantic colour tokens. */}
                        <TripExtrasSection
                            bookingId={booking.id}
                            extras={extras}
                            voice="host"
                            canRequestMore={false}
                        />
                        </div>

                        <div className={`empty:hidden ${onTab('guest')}`}>
                        <AdditionalDriversSection
                            bookingId={booking.id}
                            drivers={drivers}
                            voice="host"
                            canManage={false}
                            tripStart={booking.start_time}
                        />
                        </div>

                        {/* The exact messages the guest was sent, lockbox code
                            included — so when they call about one, the answer
                            is on screen rather than in an inbox. */}
                        {hasMessages && (
                            <div className={onTab('messages')}>
                                <TripMessages booking={booking} lockboxCode={lockboxCode} />
                            </div>
                        )}
                    </div>

                    {/* RIGHT COLUMN, 360px width*/}
                    {/* Holds only Details and Guest sections, so on the other
                        phone tabs it's hidden whole rather than left as an
                        empty grid cell with a gap under it. */}
                    <div className={`lg:sticky lg:top-6 space-y-6 order-1 lg:order-2 ${tab === 'details' || tab === 'guest' ? '' : 'hidden lg:block'}`}>

                        {/* Countdown Banner */}
                        {/* Status comes before the clock. This card used to
                            branch on the time alone, so a trip canceled before
                            its start date still counted down to pickup and
                            still offered Cancel Trip. */}
                        <div className={`border border-gray-200 rounded-xl p-4 lg:p-5 bg-white shadow-sm space-y-4 ${onTab('details')}`}>
                            {isCanceled ? (
                                <div className="space-y-3">
                                    <TripPhaseBadge phase="canceled" />
                                    <p className="text-sm text-gray-700 leading-relaxed">
                                        {booking.canceled_by === 'admin'
                                            ? 'You canceled this trip'
                                            : booking.canceled_by === 'system'
                                                ? `${firstName(profile)} paid after their checkout hold had lapsed, and the dates had been booked by then, so the payment was refunded automatically`
                                                : `${firstName(profile)} canceled this trip`}
                                        {booking.canceled_at && (
                                            <> on <span className="font-semibold">{formatBusinessDateTime(new Date(booking.canceled_at))}</span></>
                                        )}.
                                    </p>
                                    <p className="text-sm text-gray-500">
                                        {earnings.checkoutRefunded > 0
                                            ? `${money(earnings.checkoutRefunded)} of the ${money(booking.total_price)} trip was refunded.`
                                            : 'Nothing was refunded for the trip.'}
                                    </p>
                                    {booking.cancellation_reason && (
                                        <figure className="border-l-2 border-gray-300 pl-3">
                                            <blockquote className="text-sm text-gray-700 whitespace-pre-line">
                                                {booking.cancellation_reason}
                                            </blockquote>
                                            <figcaption className="text-xs text-gray-500 mt-1">
                                                {booking.canceled_by === 'admin'
                                                    ? 'Your reason'
                                                    : booking.canceled_by === 'system'
                                                        ? 'What was taken'
                                                        : `${firstName(profile)}'s reason`}
                                            </figcaption>
                                        </figure>
                                    )}
                                </div>
                            ) : isUnpaid ? (
                                <p className="text-sm text-gray-700 leading-relaxed">
                                    This checkout was never paid for, so it isn't a trip and doesn't hold the car.
                                </p>
                            ) : phase === 'ended' ? (
                                <div className="flex flex-col gap-y-3">
                                    <TripPhaseBadge phase="ended" />
                                    <p className="text-sm text-gray-700 leading-relaxed">
                                        This trip ended{' '}
                                        <span className="font-semibold">{formatBusinessDateTime(endDate)}</span>.
                                    </p>
                                    {!chargeBlockedReason && (
                                        <button
                                            type="button"
                                            onClick={() => setCharging(true)}
                                            className="w-full py-2.5 border border-gray-300 rounded-lg text-sm font-semibold text-gray-700 hover:bg-gray-50 transition-colors cursor-pointer"
                                        >
                                            Charge for incidentals
                                        </button>
                                    )}
                                </div>
                            ) : hasStarted ? (
                                <div className="flex flex-col gap-y-2">
                                    <p className="text-sm text-gray-700 leading-relaxed">
                                        This trip ends in <span className="font-semibold">{endsIn}.</span>
                                    </p>
                                    {(canActForGuest || !chargeBlockedReason) && changeTrip(<>
                                        {tripActions}
                                        {/* Charges open at pickup, so a cost that
                                            comes up mid-trip can be billed now. */}
                                        {!chargeBlockedReason && (
                                            <button
                                                type="button"
                                                onClick={() => setCharging(true)}
                                                className="w-full py-2.5 border border-gray-300 rounded-lg text-sm font-semibold text-gray-700 hover:bg-gray-50 transition-colors cursor-pointer"
                                            >
                                                Charge guest
                                            </button>
                                        )}
                                    </>)}
                                    {noticeLine}
                                </div>
                            ) : (
                                <div className="flex flex-col gap-y-2">
                                    <p className="text-sm text-gray-700 leading-relaxed">
                                        This trip starts in <span className="font-semibold">{startsIn}.</span>
                                    </p>
                                    {(canActForGuest || booking.status === 'confirmed' || booking.status === 'pending') && changeTrip(<>
                                        {tripActions}
                                        {/* Confirmed only: a pending hold isn't a trip
                                            yet, and the server refuses it too. */}
                                        {booking.status === 'confirmed' && (
                                            <button
                                                onClick={() => setSwapping(true)}
                                                className="w-full py-2.5 border border-gray-300 rounded-lg text-sm font-semibold text-gray-700 hover:bg-gray-50 transition-colors cursor-pointer"
                                            >
                                                Swap vehicle
                                            </button>
                                        )}
                                        {/* Confirmed trips and pending holds only —
                                            the server refuses anything else. The
                                            dialog explains which of the two it is. */}
                                        {(booking.status === 'confirmed' || booking.status === 'pending') && (
                                            <button
                                                onClick={() => setCanceling(true)}
                                                className="w-full py-2.5 border border-gray-300 rounded-lg text-sm font-semibold text-red-700 hover:bg-red-50 transition-colors cursor-pointer"
                                            >
                                                {booking.status === 'pending' ? 'Discard hold' : 'Cancel trip'}
                                            </button>
                                        )}
                                    </>)}
                                    {noticeLine}
                                    {swapping && (
                                        <SwapVehicleModal
                                            bookingId={booking.id}
                                            currentCar={car}
                                            guestName={firstName(profile)}
                                            onClose={() => setSwapping(false)}
                                            onSwapped={() => router.invalidate()}
                                        />
                                    )}
                                    {canceling && (
                                        <CancelTripModal
                                            bookingId={booking.id}
                                            isHold={booking.status === 'pending'}
                                            guestName={firstName(profile)}
                                            rateLabel={bookingRateLabel(booking.booking_rate)}
                                            // Past the deadline, the likely reason is the missing insurance.
                                            initialTerms={requirements.overdue ? 'guest' : 'business'}
                                            onClose={() => setCanceling(false)}
                                            onCanceled={() => router.invalidate()}
                                        />
                                    )}
                                </div>
                            )}

                            {extending && (
                                <ExtendTripDialog
                                    bookingId={booking.id}
                                    currentEnd={booking.end_time}
                                    forGuest={{ name: firstName(profile) }}
                                    onClose={() => setExtending(false)}
                                    onDone={async (message) => {
                                        await router.invalidate()
                                        setExtending(false)
                                        setNotice(message)
                                    }}
                                />
                            )}
                            {addingExtras && (
                                <AddExtrasModal
                                    bookingId={booking.id}
                                    guestName={firstName(profile)}
                                    ownedExtraIds={extras.map(e => e.extra_id)}
                                    billableDays={receipt.quote?.billableDays ?? 1}
                                    taxContext={taxContextFromQuote(receipt.quote)}
                                    onClose={() => setAddingExtras(false)}
                                    onDone={async (message) => {
                                        await router.invalidate()
                                        setAddingExtras(false)
                                        setNotice(message)
                                    }}
                                />
                            )}

                        </div>

                        {/* Renter Profile */}
                        <div className={`border border-gray-200 rounded-xl p-5 bg-white shadow-sm space-y-4 ${onTab('guest')}`}>
                            <div className="flex items-center gap-3">
                                {/* Avatar and name link separately rather than
                                    wrapping the whole block, so the trips and
                                    joined lines stay non-interactive. */}
                                <Link
                                    to="/admin/customers/$userId"
                                    params={{ userId: profile.id }}
                                    className="w-16 h-16 text-2xl lg:w-12 lg:h-12 lg:text-lg shrink-0 rounded-full bg-gray-100 hover:bg-gray-200 transition-colors flex items-center justify-center text-gray-500 font-bold"
                                >
                                    {renterName[0]?.toUpperCase() ?? 'G'}
                                </Link>
                                <div>
                                    <Link
                                        to="/admin/customers/$userId"
                                        params={{ userId: profile.id }}
                                        className="text-lg lg:text-base font-bold text-gray-900 hover:underline"
                                    >
                                        {renterName}
                                    </Link>
                                    <CustomerFlags tags={flags.tags} blocked={flags.blocked} className="my-1" />
                                    {(profile.num_trips ?? 0) > 0 && (
                                        <p className="text-sm text-gray-500">{profile.num_trips} trips</p>
                                    )}
                                    {createdAt && (
                                        <p className="text-sm text-gray-500">Joined {formatDateYear(createdAt)}</p>
                                    )}
                                </div>
                            </div>

                            {/* Phones: big tap targets to reach the guest from
                                the car. The rows below still show the number and
                                address themselves. */}
                            <div className="lg:hidden grid grid-cols-3 gap-2">
                                {[
                                    { label: 'Call', href: phoneHref && `tel:${phoneHref}`, Icon: Phone },
                                    { label: 'Text', href: phoneHref && `sms:${phoneHref}`, Icon: MessageSquare },
                                    { label: 'Email', href: profile.email && `mailto:${profile.email}`, Icon: Mail },
                                ].map(({ label, href, Icon }) => href ? (
                                    <a
                                        key={label}
                                        href={href}
                                        className="flex flex-col items-center gap-1 py-3 border border-gray-300 rounded-lg text-sm font-semibold text-gray-700 hover:bg-gray-50"
                                    >
                                        <Icon size={18} aria-hidden="true" />
                                        {label}
                                    </a>
                                ) : (
                                    <span
                                        key={label}
                                        className="flex flex-col items-center gap-1 py-3 border border-gray-200 rounded-lg text-sm font-semibold text-gray-300"
                                    >
                                        <Icon size={18} aria-hidden="true" />
                                        {label}
                                    </span>
                                ))}
                            </div>

                            <hr className="border-gray-100" />

                            {/* Verification Checkmarks Stack */}
                            <div className="space-y-3">
                                <div className="flex justify-between items-center text-sm">

                                    {profile.identity_verified ? (
                                        <div className="flex items-center gap-2">
                                            <span className="text-gray-600">Driver's license verified</span>
                                            <span className="text-emerald-700 font-bold"><Check size={16} aria-hidden="true"/></span>
                                            {/* The licence photos and details are on the customer's CRM page. */}
                                            <Link
                                                to="/admin/customers/$userId"
                                                params={{ userId: booking.user_id }}
                                                className="justify-end text-emerald-700 font-bold hover:underline"
                                            >
                                                View
                                            </Link>
                                        </div>

                                    ) : (
                                        <div className="flex items-center gap-2">
                                            <span className="text-gray-600">Driver's license not verified</span>
                                            <span className="text-red-800 font-bold"><X size={16} aria-hidden="true"/></span>
                                        </div>
                                    )}

                                </div>
                                <hr className="border-gray-100" />
                                <div className="flex justify-between items-center gap-3 text-sm">
                                    <span className="text-gray-600">Phone number</span>
                                    {phoneHref ? (
                                        <span className="flex items-center gap-3">
                                            <a href={`tel:${phoneHref}`} className="text-emerald-700 hover:underline">
                                                {numberFormatted ?? profile.phone}
                                            </a>
                                        </span>
                                    ) : (
                                        <span className="text-gray-500">Not provided</span>
                                    )}
                                </div>
                                <div className="flex justify-between items-center gap-3 text-sm">
                                    <span className="text-gray-600">Email address</span>
                                    {profile.email ? (
                                        <a href={`mailto:${profile.email}`} className="text-emerald-700 hover:underline truncate min-w-0">
                                            {profile.email}
                                        </a>
                                    ) : (
                                        <span className="text-gray-500">Not provided</span>
                                    )}
                                </div>

                            </div>

                            {/* Phones: everything else we hold about them is on the CRM page. */}
                            <Link
                                to="/admin/customers/$userId"
                                params={{ userId: profile.id }}
                                className="lg:hidden block w-full py-2.5 border border-gray-300 rounded-lg text-center text-sm font-semibold text-gray-700 hover:bg-gray-50"
                            >
                                Full customer profile
                            </Link>
                        </div>

                        <p className="hidden lg:block text-center text-xs text-black font-semibold uppercase">reservation #{booking.id}</p>
                    </div>

                </div>

                {/* Phones: at the very bottom of every tab. */}
                <p className="lg:hidden mt-10 text-center text-xs text-black font-semibold uppercase">reservation #{booking.id}</p>


            </div>
        </div>
    )
}