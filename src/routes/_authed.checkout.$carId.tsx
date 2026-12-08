import { createFileRoute, redirect, useLocation, useNavigate, useRouter } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { stripePromise } from '@/lib/stripe-client'
import {
    getCarById,
    getCarPriceOverrides,
    getProfile,
    createCheckoutSession,
    getCheckoutEligibility,
    getDeliveryPickup,
    type CheckoutRefusal as Refusal,
} from '@/lib/db'
import {
    buildOverrideMap,
    calculateTripPrice,
    wallClockToUtcIso,
} from '@/lib/pricing'
import { getPricingRules } from '@/lib/pricing-rules'
import { carSlug } from '@/lib/slug'
import { checkoutPickup, type PickupSelection } from '@/lib/pickup'
import { checkoutSearchSchema, type Step } from '@/lib/checkout-search'
import type { BookingRate } from '@/lib/booking-rate'
import { refundableRateOffered } from '@/lib/cancellation-policy'
import { parseExtraIds, serializeExtraIds } from '@/lib/extras'
import { BookingRateSection } from '@/components/checkout/BookingRateSection'
import { ExtrasSection } from '@/components/checkout/ExtrasSection'
import { CheckoutHeader } from '@/components/checkout/CheckoutHeader'
import { StepIndicator } from '@/components/checkout/StepIndicator'
import { TripSummaryCard } from '@/components/checkout/TripSummaryCard'
import { DriverInfoStep } from '@/components/checkout/DriverInfoStep'
import { IdentityStep } from '@/components/checkout/IdentityStep'
import { PaymentSection } from '@/components/checkout/PaymentSection'
import { CheckoutRefusal } from '@/components/checkout/CheckoutRefusal'
import { LoginOrSignUp } from '@/components/LoginOrSignUp'

// Stripe.js and its theme are shared with every other page that takes a card.

export const Route = createFileRoute('/_authed/checkout/$carId')({
    validateSearch: checkoutSearchSchema,
    head: () => ({ meta: [{ title: 'Checkout | Bluefin Rentals' }] }),
    // Only what the eligibility check and a delivery need. A rate or extras
    // change mustn't re-run the loader.
    loaderDeps: ({ search }) => ({
        startDate: search.startDate,
        startTime: search.startTime,
        deliveryAddress: search.pickupKind === 'delivery' ? search.pickupAddress : undefined,
    }),
    loader: async ({ params, context, deps }) => {
        // Promise.all fetches all three in parallel — faster than awaiting
        // sequentially. If any throws, the loader fails and TanStack Router
        // shows the errorComponent rather than rendering a broken checkout.
        //
        // priceOverrides is here so the trip summary can show a real breakdown.
        //
        // Signed-out visitors do reach this route now — the car page lets
        // anyone press Continue, and _authed shows them the sign-in form in
        // place of the checkout. getProfile throws without a session, so it's
        // skipped for them; signing in invalidates the router and re-runs this
        // loader with the real profile.
        //
        // pricingRules are the same rules the server prices the charge with
        // (src/lib/pricing.ts, "Automatic pricing rules"), so the summary shows
        // what Stripe will take.
        //
        // refusal: whether we'd refuse this guest anyway (blocked, or under the
        // minimum age on the trip's start), asked up front so they're told
        // before the ID check rather than under "Payment" after it.
        //
        // delivery: a delivery pickup as the server will charge it (fee and
        // sales tax area). The URL holds only the address text, and the tax
        // boundaries are server-only.
        const [car, profile, priceOverrides, pricingRules, refusal, delivery] = await Promise.all([
            getCarById({ data: params.carId }),
            context.isLoggedIn ? getProfile() : Promise.resolve(null),
            getCarPriceOverrides({ data: params.carId }),
            getPricingRules(),
            context.isLoggedIn
                ? getCheckoutEligibility({ data: { startTime: buildDateTime(deps.startDate, deps.startTime) } })
                : Promise.resolve(null),
            deps.deliveryAddress ? getDeliveryPickup({ data: deps.deliveryAddress }) : Promise.resolve(null),
        ])
        // An unlisted car can't be booked (createCheckoutSession refuses it);
        // its page says so, so that's where a stale checkout link goes.
        if (car.is_available === false) {
            throw redirect({ to: '/fleet/$carSlug', params: { carSlug: carSlug(car) } })
        }
        return { car, profile, priceOverrides, pricingRules, refusal, delivery }
    },
    component: CheckoutPage,
})

// ── Utility: buildDateTime ────────────────────────────────────────────────────
//
// Combines a date string (YYYY-MM-DD or full ISO) with an HH:mm time string
// into a UTC ISO string. Defined outside the component so it's created once
// at module load time, not re-created on every render.
//
// The time is resolved in the business's timezone, not the browser's. A pickup
// slot of "10:00" means 10am at the lot in Saint Paul — booking from California
// used to store that as 10am Pacific, i.e. noon Central, silently shifting the
// reservation two hours and (on late-evening slots) onto the wrong day.

const buildDateTime = (dateInput: string, time: string): string =>
    wallClockToUtcIso(dateInput.slice(0, 10), time)

// ── CheckoutPage ──────────────────────────────────────────────────────────────
//
// CheckoutFlow seeds its state once at mount (the starting step,
// currentProfile, the driver form), so it must first mount with the real
// profile. It used to mount on the signed-out load's data (profile: null)
// when someone signed in here, and kept that null for good: a returning,
// ID-verified customer was sent back to step 1 with a blank form. It's still
// keyed on the profile, so signing in as someone else starts it afresh.
//
// Signed out, the page shows the sign-in form beside the trip itself
// (CheckoutSignIn), rather than _authed's bare form: "your trip is saved" is
// easier to believe when you can see it.
//
// Decided by the loader's profile, not by _authed's isLoggedIn. _authed's
// beforeLoad runs again on every navigation, ticking an extra included, and
// switching on its context swapped the checkout out and back in mid-change:
// the card form was rebuilt and the typed card lost. The profile changes only
// when the loader re-runs, which after a sign-in is router.invalidate(), so
// CheckoutFlow first mounts with the real profile.

function CheckoutPage() {
    const { profile } = Route.useLoaderData()
    if (!profile) return <CheckoutSignIn />
    return <CheckoutFlow key={profile.id} />
}

// ── The itemised quote behind the summary card ────────────────────────────────
//
// Rebuilt here from the same inputs the server uses, not read off the URL.
// The pickup selection is reconstructed from the structured search params
// and resolved through the same table src/lib/db.ts re-resolves against, and
// calculateTripPrice is literally the function the server runs — so the
// itemisation shown here is the arithmetic that produces the charge.
//
// This mirrors the car page (src/routes/fleet/$carSlug.tsx), which quotes the
// same trip the same way; the two must not be allowed to drift.
function useCheckoutQuote(rate?: BookingRate) {
    const { car, priceOverrides, pricingRules, delivery } = Route.useLoaderData()
    const search = Route.useSearch()
    const bookingRate = rate ?? search.bookingRate

    const pickupSelection = useMemo<PickupSelection>(() => {
        if (search.pickupKind === 'listed' && search.pickupId) {
            return { kind: 'listed', id: search.pickupId }
        }
        if (search.pickupKind === 'delivery' && search.pickupAddress) {
            return { kind: 'delivery', address: search.pickupAddress }
        }
        return { kind: 'home' }
    }, [search.pickupKind, search.pickupId, search.pickupAddress])

    // A delivery comes from the server (the loader), with its fee and tax area.
    const resolvedPickup = useMemo(() => checkoutPickup(pickupSelection, delivery), [pickupSelection, delivery])

    const overrides = useMemo(() => buildOverrideMap(priceOverrides), [priceOverrides])

    // The URL is the source of truth for the selection, same as bookingRate, so
    // a refresh mid-checkout keeps the extras. parseExtraIds owns the decoding.
    const selectedExtras = useMemo(() => parseExtraIds(search.extras), [search.extras])

    // Both rates are quoted, not just the selected one: the booking-rate radio
    // prints a price against each option, and quoting them through the same
    // function with the same inputs is what guarantees they differ only by the
    // rate. Pure arithmetic, no I/O, so doing it twice costs nothing.
    const quoteFor = useMemo(() => (bookingRate: BookingRate) => calculateTripPrice({
        startDate: search.startDate.slice(0, 10),
        startTime: search.startTime,
        endDate: search.endDate.slice(0, 10),
        endTime: search.endTime,
        // Postgres `numeric` can arrive as a string depending on how PostgREST
        // serializes it — Number() keeps the arithmetic from concatenating.
        basePricePerDay: Number(car.price_per_day),
        overrides,
        pricingRules,
        pickupFee: resolvedPickup.fee,
        pickupFeeLabel: resolvedPickup.feeLabel,
        taxJurisdiction: resolvedPickup.taxJurisdiction,
        bookingRate,
        // Priced into both rate quotes, so the radio compares like with like:
        // leaving extras out of one side would make the cheaper rate look
        // cheaper by the price of a child seat.
        extraIds: selectedExtras,
    }), [search.startDate, search.startTime, search.endDate, search.endTime, car.price_per_day, overrides, pricingRules, resolvedPickup, selectedExtras])

    const quote = useMemo(() => quoteFor(bookingRate), [quoteFor, bookingRate])

    return { quote, quoteFor, selectedExtras }
}

// Back to the car page: through history, which restores the car page's dates,
// times and pickup from its own URL, or straight there from a pasted link
// with no history to go back through.
function useBackToCar() {
    const { car } = Route.useLoaderData()
    const router = useRouter()
    const navigate = useNavigate()
    return () => {
        if (window.history.length > 1) {
            router.history.back()
        } else {
            void navigate({ to: '/fleet/$carSlug', params: { carSlug: carSlug(car) } })
        }
    }
}

// ── Signed out ────────────────────────────────────────────────────────────────

function CheckoutSignIn() {
    const { car } = Route.useLoaderData()
    const { carId } = Route.useParams()
    const search = Route.useSearch()
    const { quote } = useCheckoutQuote()
    const backToCar = useBackToCar()
    // The router's href is path + search ("/checkout/11?startDate=…"), never
    // the absolute URL: the forms only follow redirects starting with "/", and
    // an absolute one once sent sign-ups to /fleet and lost their trip.
    const current = useLocation({ select: (location) => location.href })

    return (
        <div className="min-h-screen bg-page text-ink">
            <CheckoutHeader onBack={backToCar} backLabel="Back to the car" />
            <div className="max-w-6xl mx-auto px-4 pt-4 pb-8 sm:py-8 grid gap-4 sm:gap-8 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start">
                <div className="order-2 lg:order-1 min-w-0">
                    <h1 className="text-3xl sm:text-4xl tracking-tight text-ink">Almost there</h1>
                    <p className="mt-2 mb-6 text-muted">
                        Sign in or create an account to book. Your trip is saved{' '}
                        <span className="lg:hidden">above</span>
                        <span className="hidden lg:inline">on the right</span>.
                    </p>
                    <LoginOrSignUp redirect={current} variant="embedded" />
                </div>
                <aside className="order-1 lg:order-2 lg:sticky lg:top-20">
                    <TripSummaryCard car={car} carId={carId} search={search} quote={quote} total={quote.total} />
                </aside>
            </div>
        </div>
    )
}

function CheckoutFlow() {
    const { car, profile: initialProfile, refusal: initialRefusal } = Route.useLoaderData()
    const { carId } = Route.useParams()
    const search = Route.useSearch()
    const navigate = useNavigate()

    // When set, the steps are replaced by CheckoutRefusal. From the loader, or
    // from a refusal createCheckoutSession made later (a licence's date of
    // birth can differ from the one typed in step 1).
    const [refusal, setRefusal] = useState<Refusal | null>(initialRefusal)

    // currentProfile is kept in local state so that completing steps 1 and 2
    // can optimistically update the profile without a full page reload or
    // re-loader. This avoids a round-trip to Supabase between steps.
    const [currentProfile, setCurrentProfile] = useState(initialProfile)

    // Determine the starting step based on what the user has already completed.
    // This is a function (not a value) because useState accepts a lazy initializer:
    // React calls it once on mount and never again, which is what we want.
    const getInitialStep = (): Step => {
        if (currentProfile?.identity_verified) return 'payment'
        if (currentProfile?.full_name) return 'identity'
        return 'driver-info'
    }

    const [step, setStep] = useState<Step>(getInitialStep)

    // Hard server-side guard backup: even if client-side state says 'payment',
    // if identity_verified is false the user is kicked back to the identity step.
    // The real guard is in createCheckoutSession on the server, which checks
    // identity_verified before creating the PaymentIntent — this is just a UI
    // safety net to prevent showing the payment form to unverified users.
    useEffect(() => {
        if (step === 'payment' && !currentProfile?.identity_verified) {
            setStep('identity')
        }
    }, [step, currentProfile])

    // Whether the guest filled in step 1 on this visit, so Back from the ID
    // step returns to it rather than leaving checkout.
    const [cameThroughDriverInfo, setCameThroughDriverInfo] = useState(false)

    const [clientSecret, setClientSecret] = useState<string | null>(null)
    // The secret as of the last answer, read inside the effect below.
    const clientSecretRef = useRef<string | null>(null)
    const [bookingId, setBookingId] = useState<string | null>(null)
    const [paymentError, setPaymentError] = useState<string | null>(null)
    // A createCheckoutSession call is in flight: the first one, or a re-price.
    const [isLoading, setIsLoading] = useState(false)
    // Bumped when the PaymentIntent's amount changed in place, so the mounted
    // card form refreshes instead of being rebuilt (PaymentStep).
    const [amountVersion, setAmountVersion] = useState(0)
    // Bumped by "Try again" after a failed call, to ask again for the same selection.
    const [retryCount, setRetryCount] = useState(0)

    // Held here rather than in PaymentStep, so a rebuilt card form doesn't
    // silently untick it. The guest agrees to "the total shown", which is the
    // figure on the Book button they then press.
    const [agreedToTerms, setAgreedToTerms] = useState(false)

    // When the booking counts as made (its row's created_at), once the server
    // has answered. Until then, now. Every cancellation deadline is measured
    // from it, so the page shows the one cancelBooking will enforce.
    const [bookedAt, setBookedAt] = useState<string | null>(null)
    const tripStart = useMemo(
        () => new Date(wallClockToUtcIso(search.startDate.slice(0, 10), search.startTime)),
        [search.startDate, search.startTime],
    )
    const timing = { bookedAt: bookedAt ? new Date(bookedAt) : new Date(), tripStart }

    // Inside 24 hours of pickup there is no rate choice: the trip is booked
    // non-refundable, whatever the URL says (decided 2026-12-03, as Turo does).
    // The server applies the same rule (bookableRate); this keeps the summary,
    // the Book button and the request on the price it will charge.
    const refundableOffered = refundableRateOffered(timing)
    const bookingRate: BookingRate = refundableOffered ? search.bookingRate : 'non-refundable'

    const { quote, quoteFor, selectedExtras } = useCheckoutQuote(bookingRate)

    const rateTotals = useMemo(() => ({
        'non-refundable': quoteFor('non-refundable').total,
        refundable: quoteFor('refundable').total,
    }), [quoteFor])

    // The rate lives in the URL so it survives a refresh mid-checkout. `replace`
    // so toggling the radio doesn't stack history entries the back button then
    // has to walk through.
    const setBookingRate = (bookingRate: BookingRate) => {
        void navigate({ to: '.', search: (prev) => ({ ...prev, bookingRate }), replace: true })
    }

    // Same treatment as the rate: in the URL, `replace` so ticking boxes doesn't
    // fill the back button with history entries.
    const setExtras = (ids: string[]) => {
        void navigate({
            to: '.',
            search: (prev) => ({ ...prev, extras: serializeExtraIds(ids) }),
            replace: true,
        })
    }

    // Every input that changes what Stripe charges, in one string. Declared here
    // because two things key off it: the PaymentIntent refetch below, and the
    // server total just under this — they must agree on what "the current
    // selection" means, or one of them goes stale while the other doesn't.
    //
    // bookingRate and the extras each decide its amount.
    const initKey = `${bookingRate}:${search.extras ?? ''}`

    // The price the server actually charged. createCheckoutSession recomputes the
    // real total and returns it, and that's the number shown everywhere once it
    // arrives. Before then the local quote stands in — computed from the same
    // override rows the server reads, unlike search.subtotal, which is only a
    // hint travelling through an address bar the customer can edit.
    // Held with the inputs it was quoted for, not as a bare number. A total
    // alone outlives the choice that produced it: switching rates left the
    // previous rate's figure on screen — it wins over `quote` — until the
    // refetch landed, and if the server declined to re-price it never went away
    // at all.
    //
    // Keyed on initKey rather than on bookingRate alone, so every input that
    // changes the charged amount invalidates it. When extras were added, a
    // rate-only key would have reintroduced exactly the bug above: tick a $240
    // extra and the old total stays on screen until the server answers.
    const [serverQuote, setServerQuote] = useState<
        { total: number; key: string } | null
    >(null)

    // Only trusted while it still describes the current selection; otherwise the
    // local quote stands in, which is computed from the same override rows the
    // server reads and lands on the same number.
    const inSync = serverQuote !== null && serverQuote.key === initKey
    const displayTotal = inSync ? serverQuote.total : quote.total

    // Prevents double-invocation from React Strict Mode. In development, React
    // deliberately calls effects twice to surface bugs; without a guard, two
    // PaymentIntents and two pending booking rows would be created. The ref
    // persists across re-renders without causing them.
    //
    // It stores what it ran for rather than a bare boolean, so changing any
    // input that changes the PaymentIntent refetches — the same protection, one
    // notch less blunt. That input list is initKey, declared above.
    //
    // Leaving an amount input out of it is the worst bug available here: the
    // control would move, the summary would update, and Stripe would quietly
    // charge the previous total.
    const initializedFor = useRef<string | null>(null)

    useEffect(() => {
        const runKey = `${initKey}#${retryCount}`
        if (step !== 'payment' || refusal || initializedFor.current === runKey) return
        initializedFor.current = runKey

        const init = async () => {
            setIsLoading(true)
            // The card form stays mounted while this runs: until the answer
            // comes back the selection isn't `inSync`, and PaymentStep won't
            // let anyone pay. That used to be done by dropping the client
            // secret, which rebuilt the form and wiped the typed card.
            setPaymentError(null)
            try {
                const result = await createCheckoutSession({
                    data: {
                        carId,
                        startTime: buildDateTime(search.startDate, search.startTime),
                        endTime: buildDateTime(search.endDate, search.endTime),
                        // The wall-clock range is sent alongside the ISO instants
                        // because pricing is keyed by calendar date — an instant's
                        // date depends on whose timezone reads it, and the server's
                        // may not be the customer's.
                        startDateLocal: search.startDate.slice(0, 10),
                        startTimeLocal: search.startTime,
                        endDateLocal: search.endDate.slice(0, 10),
                        endTimeLocal: search.endTime,
                        totalPrice: search.subtotal,
                        pickupLocation: search.pickupLocation,
                        pickupKind: search.pickupKind,
                        pickupId: search.pickupId,
                        pickupAddress: search.pickupAddress,
                        bookingId: search.bookingId,
                        bookingRate,
                        // Ids only. The server re-prices them from its own
                        // catalogue — an amount from here would be a price the
                        // customer could edit in the address bar.
                        extras: selectedExtras,
                    }
                })
                // The same secret means the intent's amount was changed in
                // place: refresh the mounted form. A new one is a rebuilt
                // intent, and PaymentSection remounts on it.
                if (result.clientSecret === clientSecretRef.current) setAmountVersion(v => v + 1)
                clientSecretRef.current = result.clientSecret
                setClientSecret(result.clientSecret)
                setBookingId(result.bookingId)
                setServerQuote({ total: result.totalPrice, key: initKey })
                setBookedAt(result.bookedAt)

                // The server has the last word on which rate this booking is
                // actually on. It can decline to change one — a resumed booking
                // reached by id can't be safely re-priced — and when it does,
                // the radio has to move back rather than advertise terms the
                // booking doesn't have.
                if (result.bookingRate !== search.bookingRate) {
                    void navigate({
                        to: '.',
                        search: (prev) => ({ ...prev, bookingRate: result.bookingRate }),
                        replace: true,
                    })
                }

                // Same last-word rule for extras. A booking resumed by id can't
                // be re-priced from this request, so the server may hand back the
                // row's own extras instead of the ones just ticked — and the
                // checkboxes have to follow, rather than advertising an extra
                // this booking isn't paying for.
                const returned = serializeExtraIds(result.extras)
                if (returned !== (search.extras ?? undefined)) {
                    void navigate({
                        to: '.',
                        search: (prev) => ({ ...prev, extras: returned }),
                        replace: true,
                    })
                }
            } catch (e: unknown) {
                // A refusal we'd have shown up front (the licence's date of
                // birth can differ from the typed one) takes over the page.
                const found = await getCheckoutEligibility({
                    data: { startTime: buildDateTime(search.startDate, search.startTime) },
                }).catch(() => null)
                if (found) {
                    setRefusal(found)
                } else {
                    setPaymentError(e instanceof Error ? e.message : "We couldn't set up the payment.")
                }
            } finally {
                setIsLoading(false)
            }
        }
        void init()
    }, [step, initKey, retryCount, refusal])

    // Back steps back inside checkout where there's a step to go back to,
    // otherwise to the car page.
    const backToCar = useBackToCar()
    const canStepBack = step === 'identity' && cameThroughDriverInfo && !refusal
    const handleBack = canStepBack ? () => setStep('driver-info') : backToCar

    return (
        // The site's cream page, with white cards, like every other page
        // (Liam, 2026-10-26). It used to be plain white, which read as a
        // different site at the moment of paying. Still no navbar, so there's
        // nothing to click off to but the owners' number.
        <div className="min-h-screen bg-page text-ink">
            <CheckoutHeader
                onBack={handleBack}
                backLabel={canStepBack ? 'Back to your info' : 'Back to the car'}
            />

            <div className="max-w-6xl mx-auto px-4 pt-4 pb-8 sm:py-8 grid gap-4 sm:gap-8 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start">

                {/* ── Left: the steps, scrolling with the page ─────────────── */}
                <div className="order-2 lg:order-1 min-w-0">
                    {refusal ? (
                        <CheckoutRefusal refusal={refusal} />
                    ) : (
                    <>
                    <StepIndicator current={step} />

                    {step === 'driver-info' && (
                        <DriverInfoStep
                            existingProfile={currentProfile}
                            tripStart={buildDateTime(search.startDate, search.startTime)}
                            onComplete={(saved) => {
                                // What was just saved, so getInitialStep() sees a
                                // full_name and Back from the ID step shows the
                                // form filled in, not blank.
                                setCurrentProfile(prev => ({
                                    ...prev,
                                    full_name: saved.fullName,
                                    date_of_birth: saved.dateOfBirth,
                                    email: saved.email,
                                    phone: saved.phone,
                                    address: saved.address,
                                    city: saved.city,
                                    state: saved.state,
                                    zip: saved.zip,
                                } as typeof prev))
                                setCameThroughDriverInfo(true)
                                setStep('identity')
                            }}
                        />
                    )}

                    {step === 'identity' && (
                        <IdentityStep
                            // Every current search param, so the guest lands back
                            // on the same checkout state after the scan.
                            returnPath={`/checkout/${carId}?${new URLSearchParams(
                                Object.entries(search).map(([k, v]) => [k, String(v)]),
                            ).toString()}`}
                            onComplete={() => {
                                // Optimistically mark verified so the hard guard
                                // (useEffect above) doesn't kick us back to identity
                                setCurrentProfile(prev => ({ ...prev, identity_verified: true } as typeof prev))
                                setStep('payment')
                            }}
                        />
                    )}

                    {/* Rate, then extras, then the card: every choice that
                        changes the total sits above the form that pays it. */}
                    {step === 'payment' && (
                        <BookingRateSection
                            value={bookingRate}
                            onChange={setBookingRate}
                            tripStart={tripStart}
                            bookedAt={timing.bookedAt}
                            refundableOffered={refundableOffered}
                            totals={rateTotals}
                            // Switching mid-fetch would race two
                            // createCheckoutSession calls against one another.
                            disabled={isLoading}
                        />
                    )}

                    {step === 'payment' && (
                        <ExtrasSection
                            value={selectedExtras}
                            onChange={setExtras}
                            billableDays={quote.billableDays}
                            // Same reason as the rate above: switching mid-fetch
                            // would race two createCheckoutSession calls.
                            disabled={isLoading}
                        />
                    )}

                    {step === 'payment' && (
                        <PaymentSection
                            stripePromise={stripePromise}
                            loading={isLoading}
                            error={paymentError}
                            onRetry={() => setRetryCount(n => n + 1)}
                            clientSecret={clientSecret}
                            bookingId={bookingId}
                            total={displayTotal}
                            inSync={inSync && !isLoading}
                            amountVersion={amountVersion}
                            agreedToTerms={agreedToTerms}
                            onAgreedChange={setAgreedToTerms}
                            onChooseOtherDates={backToCar}
                        />
                    )}
                    </>
                    )}
                </div>

                {/* ── Right: the summary, pinned ───────────────────────────── */}
                {/* Sticky on the page's own scroll rather than an independently
                    scrolling pane: same result (summary stays, form moves under
                    it) without nesting a scroll container that fights the page
                    on touch devices. Above the form on mobile, where a pinned
                    card would eat the viewport. */}
                <aside className="order-1 lg:order-2 lg:sticky lg:top-20">
                    <TripSummaryCard
                        car={car}
                        carId={carId}
                        search={search}
                        quote={quote}
                        total={displayTotal}
                    />
                </aside>
            </div>
        </div>
    )
}