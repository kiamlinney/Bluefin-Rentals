import { createServerFn } from '@tanstack/react-start'
import { notFound } from '@tanstack/react-router'
import { getSupabaseServerClient } from './supabase.server'
import { createClient } from '@supabase/supabase-js';
import Stripe from 'stripe'
import { auth as googleAuth, gmail as gmailApi } from '@googleapis/gmail'
import {
    buildOverrideMap,
    calculateTripPrice,
    daysBetween,
    timeToMinutes,
    todayInBusinessTz,
    type TripQuote,
} from './pricing'
import { flagTuroSwap, runTuroSync, TURO_SYNC_CATCHUP_LOOKBACK_DAYS } from './turo-sync.server'
import { assignTuroTripCar as assignTuroTripCarOnServer, turoSwapOptions } from './turo-swap.server'
import { assertBookingAccess, getServiceRoleClient, requireAdmin, requireUser } from './access.server'
import { assertCarIsAvailable, assertCarIsListed, extensionHoldRows, findCarConflict, PENDING_HOLD_MS } from './availability.server'
import { assertNotBlocked, CustomerBlockedError } from './blocks.server'
import { assertMeetsMinimumAge, dateOfBirthFor } from './eligibility.server'
import { loadPricingRules } from './pricing-rules.server'
import { distanceFeeForTrip } from './distance'
import { recordVerifiedIdentity } from './identity.server'
import { cancelsAsBusiness, holdHasLapsed, refundsAsBusiness, type CancellationTerms } from './booking-status.ts'
import { DEFAULT_BOOKING_RATE, type BookingRate } from './booking-rate.ts'
import { bookableRate, cancelDecisionFor, laterChargesRefundTotal, refundForCancellation } from './cancellation-policy.ts'
// Pure module — safe to import here without dragging anything into the browser
// bundle. It owns the one narrowing of a stored price_quote.
import { storedQuote } from './receipt'
import { checkoutIntentAmountUpdatable } from './checkout-intent'
import { checkoutOnlyExtraIds, resolveExtras } from './extras'
import { ageRefusal, DRIVER_COLUMNS, MAX_ADDITIONAL_DRIVERS, validateDriver, type TripDriver } from './additional-drivers'
import {
    acceptInvite,
    INVITE_RESEND_COOLDOWN_MS,
    issueDriverInvite,
    loadDriverInvite,
    withDriverStatuses,
} from './driver-invites.server'
import { notifyAdminDriverAdded } from './additional-driver-email'
import { sendExtrasRequestedEmail } from './extras-email'

// Same bounding reasoning as MAX_CANCELLATION_REASON: free text from a guest
// that ends up in the owners' inbox.
const MAX_EXTRAS_MESSAGE = 1000
import {
    DEFAULT_PICKUP,
    DELIVERY_RADIUS_MILES,
    findPickupLocation,
    milesFromHomeBase,
    resolvePickup,
    type ResolvedPickup,
} from './pickup'
import { exampleTripFor, FEATURED_WINDOW_DAYS } from './homepage'
import { geocodeAddresses } from './geocode'
import { taxAreaAt } from './tax-areas.server'
import {
    LEAD_TIME_RULE,
    MIN_LEAD_TIME_HOURS,
    buildAvailabilityMap,
    isBusinessSlot,
    nearestBookableTrip,
    searchProblem,
    searchRangeIsBookable,
    startableDayCount,
    toOccupiedSpans,
    type SearchProblem,
    type UnavailabilityRow,
} from './availability'
import { BOOKING_EMAIL_SELECT, sendBookingConfirmedEmail } from './booking-email'
import { WELCOME_EMAIL_SELECT, sendWelcomeEmail } from './welcome-email'
import { TRIP_MESSAGE_EMAIL_SELECT, sendTripMessageEmail } from './trip-message-email'
import { guestLockboxCode, lockboxCodeForCar } from './lockbox.server'
import { findSwapCandidates, performVehicleSwap, withVehicleSwaps } from './vehicle-swap.server'
import {
    chargeExtraForGuest,
    completeCancellation,
    confirmPaidCheckout,
    getOrCreateCustomer,
    holdExtraRequest,
    laterChargesFor,
    originalEndTime,
    settleExtraDecision,
} from './payments.server'
// TEMPORARY pre-launch stop — delete with src/lib/bookings-paused.ts.
import { BOOKINGS_PAUSED, BOOKINGS_PAUSED_MESSAGE } from './bookings-paused'
import {
    REVIEWER_NAME_MAX,
    firstName,
    isValidRating,
    validateReviewBody,
} from './reviews'
import type { AdminReview, Car, PublicReview, ReviewableTrip } from '../types'

// Fetches all cars that are available
export const getCars = createServerFn({ method: 'GET' })
    .handler(async () => {
        const supabase = getSupabaseServerClient()
        const { data, error } = await supabase
            .from('cars')
            .select('*')
            .eq('is_available', true)
            .order('make', { ascending: true })
            .order('model', { ascending: true })
            .order('year', { ascending: true })

        if (error) throw new Error(error.message)
        return data
    })

// Every car, listed or not, for the admin calendar. getCars above is the public
// fleet and leaves unlisted cars out, which used to make them vanish from the
// calendar too.
export const getAdminCars = createServerFn({ method: 'GET' })
    .handler(async () => {
        await requireAdmin()
        const { data, error } = await getSupabaseServerClient()
            .from('cars')
            .select('*')
            .order('make', { ascending: true })
            .order('model', { ascending: true })
            .order('year', { ascending: true })

        if (error) throw new Error(error.message)
        return data
    })

// Bridge for the Car Details Page
export const getCarById = createServerFn({ method: 'GET' })
    .inputValidator((carId: string) => carId)
    .handler(async ({ data: carId }) => {
        const supabase = getSupabaseServerClient()
        const { data, error } = await supabase
            .from('cars')
            .select('*')
            .eq('id', parseInt(carId, 10))
            .single()

        // No such car (an edited or stale link) is a 404 page, not "something
        // went wrong". Any other error still is one.
        if (error?.code === 'PGRST116') throw notFound()
        if (error) throw new Error("Car not found")
        return data
    })

export const getBookedDates = createServerFn({ method: 'GET' })
    .inputValidator((carId: string) => carId)
    .handler(async ({ data: carId }) => {
        const supabase = getSupabaseServerClient();
        const viewerId = (await supabase.auth.getUser()).data.user?.id
        // This endpoint is public (no auth check), so car_blocked_dates and
        // turo_bookings — both admin-only tables under RLS — are read with the
        // service-role client. Only start/end are selected, never renter_name.
        return loadUnavailabilityRows(getServiceRoleClient(), parseInt(carId, 10), viewerId)
    });

// Everything that makes a car unavailable, tagged by source. It's the question
// the booking calendar (getBookedDates), the homepage's featured cars
// (getFeaturedCars) and fleet search (searchFleet) all ask, and it lives in one
// place so they can't disagree about which dates are open.
//
// Asked for the whole fleet at once: five queries, all sent together, however
// many cars. Until 2026-12-09 it went one car at a time, five queries per car in
// two rounds each, about 55 requests per homepage visit and 1.5s on the dev
// server (the slow-request log found it).
async function loadUnavailabilityByCar(
    supabaseAdmin: ReturnType<typeof getServiceRoleClient>,
    carIds: readonly number[],
    viewerId: string | undefined,
): Promise<Map<number, UnavailabilityRow[]>> {
        const byCar = new Map<number, UnavailabilityRow[]>(carIds.map(id => [id, []]))
        if (carIds.length === 0) return byCar
        const ids = [...carIds]

        // Confirmed trips: what the public get_car_unavailability function
        // returns, read here with the service role instead (it takes one car
        // at a time). Only start/end leave this function.
        //
        // Live holds too: assertCarIsAvailable refuses a range held by a live
        // `pending` row, so a hold the calendar can't see is a date shown as
        // open that fails at the payment step, and it "fixes itself" an hour
        // later when the hold lapses. The two have to be asked the same
        // question. (They were never added to get_car_unavailability: it's
        // SECURITY DEFINER and public, and would leak in-progress checkouts to
        // anonymous callers with no way to scope them to a viewer.)
        //
        // The viewer's own holds are deliberately excluded. They're already
        // invisible to them at checkout (see assertCarIsAvailable's viewerId),
        // and greying out the dates a customer is in the middle of booking
        // would read as the car being taken by someone else.
        const holdCutoff = new Date(Date.now() - PENDING_HOLD_MS).toISOString()

        let heldQuery = supabaseAdmin
            .from('bookings')
            .select('car_id, start_time, end_time')
            .in('car_id', ids)
            .eq('status', 'pending')
            .gte('created_at', holdCutoff)
        if (viewerId) heldQuery = heldQuery.neq('user_id', viewerId)

        const [confirmed, { data: blocked }, { data: turo }, { data: held }, extensionHolds] = await Promise.all([
            supabaseAdmin
                .from('bookings')
                .select('car_id, start_time, end_time')
                .in('car_id', ids)
                .eq('status', 'confirmed'),
            supabaseAdmin
                .from('car_blocked_dates')
                .select('car_id, start_date, end_date')
                .in('car_id', ids),
            supabaseAdmin
                .from('turo_bookings')
                .select('car_id, start_time, end_time')
                .in('car_id', ids),
            heldQuery,
            // An extension being paid for or awaiting an owner holds its added
            // time, and assertCarIsAvailable refuses it. The calendar has to say
            // so too, or it offers dates checkout then turns down. Swallowed on
            // failure like the queries above: a calendar that's slightly too
            // open is recoverable at checkout, one that won't load isn't.
            extensionHoldRows(supabaseAdmin, ids).catch(err => {
                console.error('Error fetching extension holds:', err?.message || err)
                return []
            }),
        ])

        // As before: if the trips can't be read, it's logged and every car
        // comes back with no rows, so the calendar shows it open. Checkout's
        // assertCarIsAvailable still refuses a taken range.
        if (confirmed.error) {
            console.error('Error fetching booked dates:', confirmed.error)
            return byCar
        }

        const add = (carId: number, row: UnavailabilityRow) => byCar.get(Number(carId))?.push(row)

        // Tagged by source rather than flattened into one shape. The booking
        // widget applies a turnaround buffer to real trips but not to admin
        // blocks, and it can't make that distinction after the fact.
        //
        // Blocks also keep their native date-only form. They used to be
        // converted here into `${b.start_date}T00:00:00` — a string with no zone
        // suffix, which `new Date()` reads as *browser-local* midnight and so
        // shifted a block a day earlier for anyone east of Central. There's no
        // instant in a blocked date to begin with; handing over the keys lets
        // src/lib/availability.ts treat it as the calendar range it actually is.
        for (const b of confirmed.data ?? []) add(b.car_id, { kind: 'booking', start_time: b.start_time, end_time: b.end_time })
        // Tagged 'booking' like a confirmed trip: a hold occupies the car
        // the same way, turnaround buffer included, for as long as it lasts.
        for (const b of held ?? []) add(b.car_id, { kind: 'booking', start_time: b.start_time, end_time: b.end_time })
        // The added time of another trip's in-progress extension. Tagged
        // 'booking' for the same reason: it's a trip, buffer and all.
        for (const b of extensionHolds) add(b.car_id, { kind: 'booking', start_time: b.start_time, end_time: b.end_time })
        for (const t of turo ?? []) add(t.car_id, { kind: 'turo', start_time: t.start_time, end_time: t.end_time })
        for (const b of blocked ?? []) add(b.car_id, { kind: 'block', start_date: b.start_date, end_date: b.end_date })
        return byCar
}

/** One car's rows (the car page's calendar). */
async function loadUnavailabilityRows(
    supabaseAdmin: ReturnType<typeof getServiceRoleClient>,
    carIdNum: number,
    viewerId: string | undefined,
): Promise<UnavailabilityRow[]> {
    return (await loadUnavailabilityByCar(supabaseAdmin, [carIdNum], viewerId)).get(carIdNum) ?? []
}

const FEATURED_CAR_COUNT = 3

// The homepage's featured cars, each with a real EXAMPLE_TRIP_DAYS trip it can
// take this week, priced in full. Only cars with such a trip qualify; of those,
// the ones that could be picked up on the most of the next FEATURED_WINDOW_DAYS
// days are featured (ties go to the cheaper car), then shown cheapest trip
// first. Availability goes through loadUnavailabilityRows and the calendar's
// own availability map, so a car featured as open is open on the car page too —
// holds, Turo trips, admin blocks and turnaround all included.
//
// The total is calculateTripPrice with exactly the car page's inputs for those
// dates and times before the guest changes anything: the home base (no fee, its
// tax), the default rate, no extras, the car's overrides and the pricing rules.
// The card links there with those dates, so the car page opens on the same
// figure. If the rules or overrides can't be read, nothing is featured: a price
// we can't stand behind is worse than an empty section.
export const getFeaturedCars = createServerFn({ method: 'GET' })
    .handler(async () => {
        const supabase = getSupabaseServerClient()
        const supabaseAdmin = getServiceRoleClient()
        const now = new Date()
        const todayKey = todayInBusinessTz(now)

        // Two rounds. First everything that doesn't need the car list (who's
        // looking, the pricing rules, the price overrides) alongside it; then
        // the whole fleet's availability at once.
        const [{ data: cars, error }, viewerId, quoteInputs] = await Promise.all([
            supabase.from('cars').select('*').eq('is_available', true),
            supabase.auth.getUser().then(r => r.data.user?.id),
            loadQuoteInputs(supabaseAdmin, todayKey),
        ])

        if (error) throw new Error(error.message)
        if (!cars || cars.length === 0) return []

        const price = (car: (typeof cars)[number]) => Number(car.price_per_day)
        // id breaks price ties.
        const cheaper = (a: (typeof cars)[number], b: (typeof cars)[number]) =>
            price(a) - price(b) || a.id - b.id

        const unavailability = await loadUnavailabilityByCar(supabaseAdmin, cars.map(c => c.id), viewerId)
        const ranked = cars.map(car => {
            const map = buildAvailabilityMap(toOccupiedSpans(unavailability.get(car.id) ?? []))
            return {
                car,
                trip: exampleTripFor(map, now),
                openDays: startableDayCount(map, todayKey, FEATURED_WINDOW_DAYS, now),
            }
        })

        const featured = ranked
            .flatMap(r => (r.trip ? [{ ...r, trip: r.trip }] : []))
            .sort((a, b) => b.openDays - a.openDays || cheaper(a.car, b.car))
            .slice(0, FEATURED_CAR_COUNT)
        if (featured.length === 0) return []

        const quotes = quoteCarPageTrips(quoteInputs, featured, todayKey)
        if (!quotes) return []
        return featured
            .flatMap(({ car, trip }) => {
                const quote = quotes.get(car.id)
                return quote ? [{ car, trip: { ...trip, ...quote } }] : []
            })
            .sort((a, b) => a.trip.total - b.trip.total || a.car.id - b.car.id)
    });

type TripTimes = { start: string; end: string; startTime: string; endTime: string }
export type TripTotal = { billableDays: number; total: number }

// What each car's page quotes for a trip when it opens on those dates and times,
// before the guest changes anything: calculateTripPrice with the home base (no
// fee, its tax), the default rate, no extras, the car's overrides and the
// pricing rules. The homepage's featured cars and /fleet's search both show
// it, and both link to the car page with the same trip, so the card and the car
// page show one figure. Change what the car page opens on and this changes with
// it. Null if the rules or overrides can't be read: callers then show no total
// rather than a price we can't stand behind.
//
// The rules and overrides come from loadQuoteInputs, started by the caller
// alongside its first query, so they cost no extra round of waiting.
type QuoteInputs = {
    pricingRules: Awaited<ReturnType<typeof loadPricingRules>>
    overrideRows: { car_id: number; date: string; price: number }[]
} | null

// Every car's overrides from today on: a small table, and reading it whole
// means it doesn't wait for the car list.
async function loadQuoteInputs(supabaseAdmin: ReturnType<typeof getServiceRoleClient>, todayKey: string): Promise<QuoteInputs> {
    const [pricingRules, overrides] = await Promise.all([
        loadPricingRules(supabaseAdmin).catch(err => {
            console.error('quoteCarPageTrips: pricing rules unavailable:', err)
            return null
        }),
        supabaseAdmin.from('car_price_overrides').select('car_id, date, price').gte('date', todayKey),
    ])
    if (!pricingRules) return null
    if (overrides.error) {
        console.error('quoteCarPageTrips: price overrides unavailable:', overrides.error)
        return null
    }
    return { pricingRules, overrideRows: overrides.data ?? [] }
}

function quoteCarPageTrips(
    inputs: QuoteInputs,
    items: { car: { id: number; price_per_day: number | string }; trip: TripTimes }[],
    todayKey: string,
): Map<number, TripTotal> | null {
    if (!inputs) return null
    const { pricingRules, overrideRows } = inputs

    const home = resolvePickup(DEFAULT_PICKUP)
    const result = new Map<number, TripTotal>()
    for (const { car, trip } of items) {
        const quote = calculateTripPrice({
            startDate: trip.start,
            startTime: trip.startTime,
            endDate: trip.end,
            endTime: trip.endTime,
            basePricePerDay: Number(car.price_per_day),
            overrides: buildOverrideMap(overrideRows.filter(o => o.car_id === car.id)),
            pricingRules,
            today: todayKey,
            pickupFee: home.fee,
            pickupFeeLabel: home.feeLabel,
            taxJurisdiction: home.taxJurisdiction,
        })
        // An empty quote (a trip that doesn't price) is no total, not $0.
        if (quote.total > 0) result.set(car.id, { billableDays: quote.billableDays, total: quote.total })
    }
    return result
}

// Per-day price overrides for one car, used by the booking widget to quote a
// trip. Like getBookedDates this endpoint is public, and car_price_overrides is
// admin-only under RLS, so it's read with the service-role client. Scoped to a
// single car and to today forward — past overrides can't affect a new booking.
export const getCarPriceOverrides = createServerFn({ method: 'GET' })
    .inputValidator((carId: string) => carId)
    .handler(async ({ data: carId }) => {
        const carIdNum = parseInt(carId, 10)
        if (!Number.isFinite(carIdNum)) return []

        const supabaseAdmin = createClient(
            process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL!,
            process.env.SUPABASE_SERVICE_ROLE_KEY!,
            { auth: { persistSession: false, autoRefreshToken: false } }
        )

        const { data, error } = await supabaseAdmin
            .from('car_price_overrides')
            .select('date, price')
            .eq('car_id', carIdNum)
            .gte('date', todayInBusinessTz())
            .order('date', { ascending: true })

        if (error) {
            console.error('Error fetching price overrides:', error)
            return []
        }

        return (data ?? []) as { date: string; price: number }[]
    });

// No apiVersion: the SDK sends the version it was built for (2026-03-25.dahlia
// for stripe v21), which is also the version the webhook destination delivers.
// The old '2023-10-16' pin claimed to match the account and didn't.
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)

const MS_PER_HOUR = 60 * 60 * 1000

// PENDING_HOLD_MS lives in src/lib/availability.server.ts with
// assertCarIsAvailable, the enforcement point that reads it.

// A trip may not start sooner than MIN_LEAD_TIME_HOURS from now.
//
// The booking widget already greys out the slots this rejects, but it is not the
// enforcement point — server functions can be called directly, a checkout tab can
// sit open past the cutoff, and every one of these values arrives through an
// editable URL. This is the rule; the widget is the courtesy.
function assertStartIsBookable(startTimeIso: string) {
    const start = new Date(startTimeIso).getTime()
    if (Number.isNaN(start)) throw new Error('Invalid start time')

    if (start < Date.now() + MIN_LEAD_TIME_HOURS * MS_PER_HOUR) {
        throw new Error(`${LEAD_TIME_RULE}. Please choose a later start time.`)
    }
}

// assertCarIsAvailable — the authoritative conflict check — lives in
// src/lib/availability.server.ts, shared with trip extensions.

// The pickup selection as it arrives from the browser: loose, optional fields
// pulled straight off URL search params. Nothing here is trusted.
//
// Note what is absent: coordinates. The picker has them — it needs them to show
// a live distance and fee — but they stay in React state and never enter the
// URL, because the server would have to throw them away regardless. See below.
type PickupInput = {
    pickupKind?: 'home' | 'listed' | 'delivery'
    pickupId?: string
    pickupAddress?: string
}

// Turns that untrusted bag of params into a priced, verified pickup.
//
// ── Why the server geocodes rather than accepting coordinates ────────────────
// The obvious shortcut is to let the client send the lat/lng it already resolved
// and measure those against the home base. But coordinates travelling through an
// editable URL are just numbers the caller chose: nothing would stop a request
// pairing "1 Main St, Duluth" with a point two blocks from the lot. The radius
// check would pass, the fee would be $120, and the host would be committed to a
// 150-mile drive. A check that runs on the caller's own numbers is theatre.
//
// So the *address string* — the thing that will be printed on the reservation and
// actually driven to — is what gets geocoded here. That costs one Mapbox call per
// checkout, negligible beside the Stripe round trip on the same request, and it
// is what makes the radius rule binding. Same principle as `totalPrice` further
// down: values from the browser are display hints, and anything deciding money or
// obligations is recomputed server-side.
//
// ── Why the geocoder's output is discarded ──────────────────────────────────
// Only the *verdict* survives this function — in range or not. The coordinates
// and Mapbox's normalized label are read, used, and dropped; what gets stored is
// the address string the customer submitted.
//
// That's a licensing constraint, not a stylistic one. Mapbox distinguishes
// temporary geocoding (the default, and what the 100k/month free tier covers)
// from permanent geocoding, and temporary results may not be cached or persisted
// at all — writing Mapbox's formatted address into bookings.pickup_location would
// require permanent geocoding, which is separately billed and needs a card on
// file. Treating the lookup as a pure validator keeps this inside temporary use.
//
// It's also the better answer for deliveries independently of licensing: a
// geocoder returns the building, and the customer's own text is where the
// apartment number, gate code or "side door" lives — exactly the details that
// matter to someone actually dropping off a car.
async function resolvePickupOnServer(input: PickupInput): Promise<ResolvedPickup> {
    const kind = input.pickupKind ?? 'home'

    if (kind === 'home') return resolvePickup({ kind: 'home' })

    if (kind === 'listed') {
        // Resolved by id against the same table the widget rendered from, so the
        // stored pickup_location string is one this codebase wrote — never one
        // the customer typed. resolvePickup returns an error for an unknown id;
        // it's surfaced rather than defaulted, since quietly moving someone's
        // airport pickup to the lot is worse than making them pick again.
        if (!input.pickupId || !findPickupLocation(input.pickupId)) {
            throw new Error('That pickup location is no longer available. Please choose another.')
        }
        return resolvePickup({ kind: 'listed', id: input.pickupId })
    }

    const address = input.pickupAddress?.trim()
    if (!address) throw new Error('A delivery address is required for this pickup option.')

    // Geocoding the customer's text, not a suggestion id, is what lets them
    // refine it — "2033 Sargent Ave, Saint Paul, MN 55105, Apt 4B" still resolves
    // to the building. It also means an address edited past recognition after the
    // picker verified it gets caught right here rather than at the kerb.
    const [best] = await geocodeAddresses(address)

    if (!best) {
        throw new Error('We could not verify that delivery address. Please check it and try again.')
    }

    const miles = milesFromHomeBase(best)
    if (miles > DELIVERY_RADIUS_MILES) {
        throw new Error(
            `Delivery is only available within ${DELIVERY_RADIUS_MILES} miles — that address is ${miles} miles away.`,
        )
    }

    // `best` has served its entire purpose and goes no further: it decided the
    // question above, and nothing derived from it is returned or stored. The
    // selection is rebuilt from the customer's own address text, with the verified
    // coordinates attached only so resolvePickup can re-apply the radius rule
    // from a single code path — they die with this function's scope.
    // The delivery address's own sales tax area (§ 297A.668 subd. 2(c): taxed
    // where the customer receives the car), from the Department's boundaries.
    // Every address within the radius is inside one; a miss would mean the
    // snapshot no longer covers it, so it's logged and taxed at the home base.
    const taxArea = taxAreaAt(best)
    if (!taxArea) console.error(`[tax] No sales tax area at ${best.lat},${best.lng}; taxed at the home base's rates`)

    const resolved = resolvePickup({
        kind: 'delivery',
        address,
        lat: best.lat,
        lng: best.lng,
        taxArea: taxArea ?? undefined,
    })

    // Belt and braces, but cheap, and it guarantees the fee and the eligibility
    // decision can never come from two different implementations of the rule.
    if (resolved.error) throw new Error(resolved.error)
    return resolved
}

/**
 * A delivery pickup as the server will charge it: verified, with its fee and
 * its sales tax area. The checkout page quotes from this, because the URL
 * carries only the address text: resolved in the browser, a delivery had no
 * coordinates, so the summary left out the delivery fee (the charge was right).
 * Public like the address search; it only reads Mapbox and the boundaries.
 */
export const getDeliveryPickup = createServerFn({ method: 'GET' })
    .inputValidator((address: string) => address)
    .handler(async ({ data: address }): Promise<ResolvedPickup | { error: string }> => {
        try {
            return await resolvePickupOnServer({ pickupKind: 'delivery', pickupAddress: address })
        } catch (error) {
            return { error: error instanceof Error ? error.message : 'We could not verify that delivery address.' }
        }
    })

// Recomputes what a trip costs from data only the server can vouch for: the
// car's base rate and its price overrides, both read with the service-role
// client (car_price_overrides is admin-only under RLS). The client sends a
// price too, but it arrives via URL search params and is never trusted — this
// is what actually gets charged.
//
// The wall-clock strings (startDate/startTime) are what pricing needs, because
// overrides are keyed by calendar date and an ISO instant's calendar date
// depends on the reader's timezone. They're cross-checked against the ISO
// interval below so a caller can't quote a cheap two-day range while reserving
// three weeks.
async function quoteTripOnServer(input: {
    carId: number
    startDateLocal: string
    startTimeLocal: string
    endDateLocal: string
    endTimeLocal: string
    startTimeIso: string
    endTimeIso: string
    // Already verified by resolvePickupOnServer. Passed in rather than resolved
    // here so the geocoder round trip happens once, before this function's own
    // parallel Supabase reads, instead of being buried inside the pricing path.
    pickup: ResolvedPickup
    bookingRate: BookingRate
    // Ids as requested. calculateTripPrice prices them from the catalogue and
    // drops anything it doesn't recognise, so this needs no validation here.
    extraIds: string[]
}): Promise<TripQuote & { mileageRate: number }> {
    const isoDurationMs = new Date(input.endTimeIso).getTime() - new Date(input.startTimeIso).getTime()

    const supabaseAdmin = createClient(
        process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL!,
        process.env.SUPABASE_SERVICE_ROLE_KEY!,
        { auth: { persistSession: false, autoRefreshToken: false } }
    )

    const [{ data: car, error: carErr }, { data: overrideRows, error: ovErr }, pricingRules] = await Promise.all([
        supabaseAdmin
            .from('cars')
            .select('price_per_day, distance_fee')
            .eq('id', input.carId)
            .single(),
        supabaseAdmin
            .from('car_price_overrides')
            .select('date, price')
            .eq('car_id', input.carId)
            .gte('date', input.startDateLocal)
            .lte('date', input.endDateLocal),
        // The same rules the car page and checkout priced the trip with
        // (getPricingRules), read fresh.
        loadPricingRules(supabaseAdmin),
    ])

    if (carErr || !car) throw new Error('Car not found')
    if (ovErr) throw new Error(ovErr.message)

    const quote = calculateTripPrice({
        startDate: input.startDateLocal,
        startTime: input.startTimeLocal,
        endDate: input.endDateLocal,
        endTime: input.endTimeLocal,
        basePricePerDay: Number(car.price_per_day),
        overrides: buildOverrideMap(overrideRows ?? []),
        pricingRules,
        // The fee comes from the server's own resolution of the pickup, not from
        // anything the client sent — same principle as the base rate and the
        // overrides above, both of which are read here rather than accepted.
        pickupFee: input.pickup.fee,
        pickupFeeLabel: input.pickup.feeLabel,
        bookingRate: input.bookingRate,
        extraIds: input.extraIds,
        // Local sales tax by where the car is picked up, from the same server-
        // side resolution as the fee.
        taxJurisdiction: input.pickup.taxJurisdiction,
    })

    if (quote.billableDays < 1) throw new Error('Minimum trip duration is 24 hours')

    // The wall-clock range and the ISO range must describe the same trip. Their
    // durations are compared rather than their absolute instants because we
    // don't know the customer's UTC offset — but an offset cancels out of a
    // duration. The 2-hour tolerance absorbs a DST transition inside the trip;
    // anything larger means the two ranges genuinely disagree, which is how a
    // tampered request would look: a cheap two-day quote reserving three weeks.
    const localDurationMs =
        (daysBetween(input.startDateLocal, input.endDateLocal) * 24 * 60 +
            timeToMinutes(input.endTimeLocal) - timeToMinutes(input.startTimeLocal)) * 60 * 1000

    if (Math.abs(isoDurationMs - localDurationMs) > 2 * MS_PER_HOUR) {
        throw new Error('Trip dates are inconsistent. Please reselect your dates.')
    }

    // The per-mile rate for driving past the allowance, as the car page and
    // checkout showed it. Stored in price_quote with everything else, because
    // it's computed from the car's price_per_day and distance_fee, which the
    // owners can now change from the Vehicles page: read live, a later edit
    // would re-rate the mileage on every trip already booked (receipt.ts#mileageRateFor).
    return { ...quote, mileageRate: distanceFeeForTrip(car, quote, Number(car.price_per_day)) }
}

// ── Payment methods: cards only ───────────────────────────────────────────────
//
// Decided 2026-09-25: every booking is paid by card (including Apple Pay and
// Google Pay, which are cards), and the card is saved. Two things need a card on
// file after checkout — the security deposit hold before pickup, and any charge
// after it — and neither works on the methods this used to offer behind "Other
// payment options": Affirm can't be saved at all, and none of Cash App, Amazon
// Pay or Klarna can hold a deposit for a trip's length. Policy:
// ImportantFiles/payments-overview.md.
//
// PaymentElement shows exactly the methods the PaymentIntent permits; there is
// no client-side filter for it. Naming 'card' is also what keeps Stripe's
// automatic payment methods from turning the step back into an accordion of
// everything enabled in the dashboard.
//
// us_bank_account (ACH) is deliberately left out, and must not be added back
// without first changing how bookings hold a car. ACH sits in `processing` for
// ~4 business days, far beyond PENDING_HOLD_MS: the hold lapses, the sweep marks
// the row `expired`, someone else books those dates, and when the debit finally
// clears the webhook's `payment_intent.succeeded` revives the expired row to
// `confirmed` — two paid bookings on one car. (Reviving expired rows is correct
// for a late *card* payment.) It can also bounce after the guest has driven off.
// Every method here must settle within the hold.
const PAYMENT_METHOD_TYPES = ['card']

// Whether an existing checkout intent is one this code would create today: card
// only, for this customer, saving the card. An intent from before card saving —
// or from the old "Other payment options" — fails this and is rebuilt, so no
// booking can be paid without its card being kept.
//
// automatic_payment_methods is checked first. An intent created without either
// parameter gets APM enabled by default, and APM keeps deciding what the
// Element shows no matter what payment_method_types says.
function intentIsCurrent(intent: Stripe.PaymentIntent, customerId: string): boolean {
    if (intent.automatic_payment_methods?.enabled) return false
    if (intent.setup_future_usage !== 'off_session') return false
    if ((typeof intent.customer === 'string' ? intent.customer : intent.customer?.id) !== customerId) return false

    // Stripe attaches 'link' to card intents on its own; it isn't a choice
    // anyone made here, so it shouldn't count as a mismatch and force a rebuild.
    const current = (intent.payment_method_types ?? []).filter(t => t !== 'link')
    return current.length === 1 && current[0] === 'card'
}

// The checkout PaymentIntent's shared parameters. `setup_future_usage` is what
// saves the card to the guest's Stripe customer when the payment succeeds —
// and it can only be set here, on the payment the guest consents to, which is
// why the checkout agreement says so (PaymentStep.tsx).
function checkoutIntentParams(
    customerId: string,
    metadata: Record<string, string>,
): Pick<Stripe.PaymentIntentCreateParams, 'currency' | 'customer' | 'setup_future_usage' | 'payment_method_types' | 'metadata'> {
    return {
        currency: 'usd',
        customer: customerId,
        setup_future_usage: 'off_session',
        payment_method_types: PAYMENT_METHOD_TYPES,
        // `kind` tells the webhook this is the checkout charge rather than one
        // of the later ledger charges (src/lib/payments.server.ts).
        metadata: { kind: 'trip', ...metadata },
    }
}

// Returns a current intent for this booking at the row's amount: the existing
// one, the existing one with its amount changed, or a replacement.
//
// Rebuild rather than update when anything but the amount is wrong, because
// automatic_payment_methods and customer can't be changed on an intent the way
// this needs.
//
// The booking row is repointed at the replacement in the same breath:
// stripe_payment_intent_id holds exactly one id, and an orphaned intent that
// nothing references is one that can be paid without confirming any booking.
async function intentForBooking(
    booking: { id: string; total_price: number | string; car_id: number; user_id: string; start_time: string; end_time: string; pickup_location: string | null; stripe_payment_intent_id: string },
    customerId: string,
) {
    const amount = Math.round(Number(booking.total_price) * 100)

    const existing = await stripe.paymentIntents.retrieve(booking.stripe_payment_intent_id)

    // The amount check is not paranoia — it's load-bearing since the booking
    // rate arrived. That's the one checkout input that re-prices a booking
    // *after* the row exists, and without this an intent created for the
    // non-refundable total would be handed back unchanged for a refundable
    // booking: the customer picks the flexible option and is quietly charged
    // the cheaper one. The row is the source of truth; this makes the intent
    // agree with it.
    if (intentIsCurrent(existing, customerId) && existing.amount === amount) return existing

    // Only the amount is wrong, and the payment hasn't started: change it in
    // place. The client secret stays the same, so the card form on the page
    // isn't rebuilt and the card the guest typed survives
    // (src/lib/checkout-intent.ts).
    //
    // No idempotency key, on purpose. Setting an amount is safe to repeat, and a
    // retry of the same change already stops at the equality check above. A key
    // naming the amount broke checkout: an extra ticked on, off and on again sent
    // the first key a second time, Stripe replayed its old answer without
    // applying it, and the intent stayed at the previous total. The pay-time
    // check then refused every Book press for the key's 24 hours
    // (rehearsal Test 21, 2026-12-02).
    if (intentIsCurrent(existing, customerId) && checkoutIntentAmountUpdatable(existing.status)) {
        return await stripe.paymentIntents.update(existing.id, { amount })
    }

    const replacement = await stripe.paymentIntents.create({
        // Copied from the row, which the caller has already re-priced if it
        // needed re-pricing. This function reconciles the intent to the row; it
        // never re-quotes on its own.
        amount,
        ...checkoutIntentParams(customerId, {
            carId: String(booking.car_id),
            userId: booking.user_id,
            startTime: booking.start_time,
            endTime: booking.end_time,
            pickupLocation: booking.pickup_location ?? '',
        }),
    })

    if (!replacement.client_secret) throw new Error('Failed to create payment intent')

    const supabaseAdmin = getServiceRoleClient()
    const { error } = await supabaseAdmin
        .from('bookings')
        .update({ stripe_payment_intent_id: replacement.id })
        .eq('id', booking.id)

    if (error) throw new Error(error.message)

    // Only after the row points at the replacement. Canceling first would leave
    // a window where a failed update strands the booking on a dead intent.
    // Best-effort: an intent Stripe considers uncancellable is abandoned
    // instead, which costs nothing since it was never confirmed.
    try {
        await stripe.paymentIntents.cancel(existing.id)
    } catch {
        // ignore — the replacement is already live and recorded
    }

    return replacement
}

export const createCheckoutSession = createServerFn({ method: 'POST' })
    .inputValidator((input: {
        carId: string
        startTime: string
        endTime: string
        // Wall-clock trip range as the customer picked it, used for pricing.
        // Separate from startTime/endTime above, which are UTC ISO instants.
        startDateLocal: string
        startTimeLocal: string
        endDateLocal: string
        endTimeLocal: string
        totalPrice: number
        // Display string only. Kept in the signature because the checkout page
        // still sends it and it's useful in the mismatch log below, but nothing
        // is priced or stored from it — see resolvePickupOnServer.
        pickupLocation: string
        // The structured selection, re-resolved server-side. `pickupKind` is
        // optional so a request from before this change (an in-flight checkout
        // during a deploy) falls back to the free home-base pickup rather than
        // failing outright.
        pickupKind?: 'home' | 'listed' | 'delivery'
        pickupId?: string
        pickupAddress?: string
        bookingId?: string // optional
        // Accepted and ignored. Checkout used to offer "Other payment options"
        // and a checkout page loaded before this deploy still sends it; every
        // intent is card-only now (PAYMENT_METHOD_TYPES).
        paymentMode?: string
        // Which cancellation terms the trip is priced under. Optional so an
        // in-flight checkout during a deploy falls back to the anchor rate
        // rather than failing, and the anchor is the cheaper of the two, so the
        // fallback can never overcharge.
        bookingRate?: BookingRate
        // Extra ids only — never amounts. Re-priced here from the catalogue in
        // src/lib/extras.ts, exactly as the pickup fee is re-resolved, so a
        // hand-edited request can select a different extra but never invent a
        // different price for one. Optional for the same back-compat reason as
        // the two above; absent means no extras, which can't overcharge.
        extras?: string[]
    }) => input)
    .handler(async ({ data }) => {
        // TEMPORARY pre-launch stop — see src/lib/bookings-paused.ts for how to
        // remove it. First thing in the handler on purpose: everything below
        // either creates a PaymentIntent or a `pending` row, and a paused site
        // should leave neither behind. Hiding the button client-side is not
        // enough, since server functions are callable directly.
        if (BOOKINGS_PAUSED) throw new Error(BOOKINGS_PAUSED_MESSAGE)

        const supabase = getSupabaseServerClient()
        const authResult = await supabase.auth.getUser()
        const user = authResult.data.user
        if (!user) throw new Error('Not authenticated')

        const carIdNum = Number.parseInt(data.carId, 10)

        // Checked here, before either resume path below, rather than alongside
        // the other sanity checks further down.
        //
        // Both of those paths hand back a Stripe client secret and return, so
        // anything validated after them isn't validated at all for a resumed
        // booking. That's fine for price — the PaymentIntent is already locked to
        // an amount this server computed — but not for time: a pending booking
        // made two hours ago for a trip starting soon would otherwise still be
        // payable, and a car booked by someone else in the meantime would still
        // take the money.
        assertStartIsBookable(data.startTime)

        // Booking rows are written with the service-role client, after the checks
        // in this function. Guests can no longer insert or update bookings through
        // their own client at all: that policy let a guest PATCH any column of
        // their own row with the anon key (see
        // supabase/migrations/20260927120000_payments_ledger.sql).
        const supabaseAdmin = getServiceRoleClient()

        // Before either resume path, which would otherwise hand a blocked
        // customer the client secret of a checkout they started earlier.
        await assertNotBlocked(supabaseAdmin, user.id)

        // Every renter must be MIN_DRIVER_AGE_YEARS on the day the trip starts.
        // Before the resume paths for the same reason as the block check; the
        // bookingId path checks again against its own row's start.
        await assertMeetsMinimumAge(supabaseAdmin, user.id, data.startTime)

        // An unlisted car's page still loads from an old link, so checkout is
        // where it's actually refused. Before the resume paths for the same
        // reason as the block check. (The bookingId path checks its own row's
        // car too, since that needn't be this one.)
        if (!Number.isFinite(carIdNum)) throw new Error('Invalid car id')
        await assertCarIsListed(supabaseAdmin, carIdNum)

        // The guest's Stripe customer, which the card is saved to when this
        // payment succeeds. Created on first checkout.
        const customerId = await getOrCreateCustomer(supabaseAdmin, user.id)

        // If we have bookingId, use directly
        if (data.bookingId) {
            const { data: existing } = await supabase
                .from('bookings')
                .select('*')
                .eq('id', data.bookingId)
                .eq('status', 'pending')
                .maybeSingle()

            // A pending booking with no intent id isn't reusable — there's nothing
            // to hand back. Off-platform bookings entered by hand have no Stripe
            // intent at all, so this is a real case, not a defensive check.
            // Falling through creates a fresh booking + intent instead of calling
            // Stripe with null, which threw.
            if (existing?.stripe_payment_intent_id) {
                // The row's own times, not data.startTime — those arrive through an
                // editable URL and needn't describe the booking being resumed.
                assertStartIsBookable(existing.start_time)
                await assertMeetsMinimumAge(supabaseAdmin, user.id, existing.start_time)
                await assertCarIsListed(supabaseAdmin, existing.car_id)
                await assertCarIsAvailable(
                    existing.car_id,
                    existing.start_time,
                    existing.end_time,
                    { excludeBookingId: existing.id, viewerId: user.id },
                )

                // No re-pricing here, unlike the dedup path below. This row was
                // reached by id rather than by matching the trip range, so
                // `data` needn't describe it — the comment above says as much —
                // and re-quoting from fields that may belong to a different trip
                // would be worse than not re-quoting at all.
                //
                // The consequence is that a rate toggle on a resumed booking
                // can't be honoured here, so the row's own rate is returned and
                // the client snaps its selection back to it. Showing the truth
                // beats silently pricing one rate and booking another.
                const intent = await intentForBooking(
                    { ...existing, stripe_payment_intent_id: existing.stripe_payment_intent_id },
                    customerId,
                )
                return {
                    clientSecret: intent.client_secret,
                    bookingId: existing.id,
                    totalPrice: Number(existing.total_price),
                    bookingRate: existing.booking_rate as BookingRate,
                    // When this booking counts as made, for every cancellation
                    // rule: the page measures its deadlines from it.
                    bookedAt: existing.created_at,
                    // The row's own extras, for the same reason as the rate: not
                    // re-priced here, so what's returned is what this booking is
                    // actually paying for, and the checkboxes follow it.
                    extras: storedQuote(existing)?.extras.map(e => e.id) ?? [],
                }
            }
        }

        // Checking for an existing pending booking for this exact car and user, preventing duplicates
        const { data: existingBooking } = await supabase
            .from('bookings')
            .select('*')
            .eq('car_id', carIdNum)
            .eq('user_id', user.id)
            .eq('status', 'pending')
            .eq('start_time', data.startTime)
            .eq('end_time', data.endTime)
            .maybeSingle()

        // If exists, retrieve existing Stripe intent instead of creating new one.
        // Same guard as above — no intent id means nothing to reuse.
        if (existingBooking?.stripe_payment_intent_id) {
            await assertCarIsAvailable(carIdNum, data.startTime, data.endTime, {
                excludeBookingId: existingBooking.id,
                viewerId: user.id,
            })

            // Re-price when the customer has changed the booking rate since this
            // pending row was created.
            //
            // The dedup query above matches on car, user and the exact trip
            // range — deliberately not on the rate, since one customer picking
            // between two rates for one trip should not leave two pending rows
            // holding the same car. But that means this row can be priced for a
            // rate the customer is no longer choosing, and returning its stored
            // total was exactly the bug: pick Refundable, see the non-refundable
            // price, get charged it, and end up with a non-refundable booking.
            //
            // Safe to re-quote from `data` here specifically because the query
            // matched on data.startTime/endTime, so the request describes this
            // very row's trip. (The bookingId path above has no such guarantee,
            // which is why it doesn't do this.)
            // Measured from this hold's own created_at, as its cancellation will
            // be: inside 24 hours of pickup there is no refundable rate.
            const requestedRate = bookableRate(data.bookingRate ?? DEFAULT_BOOKING_RATE, {
                bookedAt: new Date(existingBooking.created_at),
                tripStart: new Date(existingBooking.start_time),
            })

            // Extras are re-priced for exactly the same reason the rate is, and
            // the failure is the same one: tick a $240 extra on a trip that
            // already has a pending row, and without this the summary updates
            // while the stored intent still charges the old total.
            //
            // Compared as canonical id lists — resolveExtras drops unknowns and
            // fixes the order, so the comparison can't trip over ordering or a
            // stray id. The day count is irrelevant to the comparison, hence 1.
            const canonical = (ids: string[]) =>
                resolveExtras(ids, 1).items.map(item => item.id).join(',')
            const extrasChanged =
                canonical(data.extras ?? []) !==
                canonical(storedQuote(existingBooking)?.extras.map(e => e.id) ?? [])

            let bookingRow = existingBooking
            if (existingBooking.booking_rate !== requestedRate || extrasChanged) {
                const pickup = await resolvePickupOnServer(data)
                const requote = await quoteTripOnServer({
                    carId: carIdNum,
                    startDateLocal: data.startDateLocal,
                    startTimeLocal: data.startTimeLocal,
                    endDateLocal: data.endDateLocal,
                    endTimeLocal: data.endTimeLocal,
                    startTimeIso: data.startTime,
                    endTimeIso: data.endTime,
                    pickup,
                    bookingRate: requestedRate,
                    extraIds: data.extras ?? [],
                })

                // The row is updated before the intent is reconciled, because
                // intentForBooking reads the amount off the row — see there.
                const { data: repriced, error: repriceErr } = await supabaseAdmin
                    .from('bookings')
                    .update({
                        total_price: requote.total,
                        booking_rate: requote.bookingRate,
                        pickup_location: pickup.bookingLabel,
                        // Moves with total_price, always. The snapshot is
                        // immutable once the trip is paid for, but this row is
                        // still `pending` and being re-quoted — leaving the old
                        // breakdown here would describe a rate the guest just
                        // switched away from, and every refund computed from it
                        // would be wrong by the premium.
                        price_quote: { version: 2, ...requote },
                    })
                    .eq('id', existingBooking.id)
                    .eq('user_id', user.id)
                    .eq('status', 'pending')
                    .select()
                    .single()

                if (repriceErr) throw new Error(repriceErr.message)
                bookingRow = repriced

                // The quote just changed, so the mirror has to follow it — a
                // pending booking can be re-quoted repeatedly before payment.
                await syncCheckoutExtras(supabaseAdmin, existingBooking.id, requote.extras)
            }

            const intent = await intentForBooking(
                { ...bookingRow, stripe_payment_intent_id: existingBooking.stripe_payment_intent_id },
                customerId,
            )
            return {
                clientSecret: intent.client_secret,
                bookingId: bookingRow.id,
                totalPrice: Number(bookingRow.total_price),
                bookingRate: bookingRow.booking_rate as BookingRate,
                bookedAt: bookingRow.created_at,
                // Off the row, which is now re-priced if the selection changed.
                extras: storedQuote(bookingRow)?.extras.map(e => e.id) ?? [],
            }
        }

        const start = new Date(data.startTime)
        const end = new Date(data.endTime)

        if (isNaN(start.getTime()) || isNaN(end.getTime())) {
            throw new Error('Invalid start or end time')
        }
        if (end <= start) {
            throw new Error('End time must be after start time')
        }
        if (!Number.isFinite(carIdNum)) {
            throw new Error('Invalid car id')
        }

        await assertCarIsAvailable(carIdNum, data.startTime, data.endTime, {
            viewerId: user.id,
        })

        // Resolved before the quote because it can reject the whole booking: an
        // out-of-area delivery address should fail here, not after a Stripe
        // PaymentIntent has been created for it.
        const pickup = await resolvePickupOnServer(data)

        // The price is recomputed here rather than taken from data.totalPrice.
        // That value reaches us through URL search params the customer can edit,
        // so it's treated as a display hint only — quote.total is what Stripe
        // charges and what the booking row records. The pickup fee inside that
        // quote is subject to exactly the same rule.
        const quote = await quoteTripOnServer({
            carId: carIdNum,
            startDateLocal: data.startDateLocal,
            startTimeLocal: data.startTimeLocal,
            endDateLocal: data.endDateLocal,
            endTimeLocal: data.endTimeLocal,
            startTimeIso: data.startTime,
            endTimeIso: data.endTime,
            pickup,
            // Inside 24 hours of pickup there is no refundable rate
            // (refundableRateOffered); the row's created_at is now.
            bookingRate: bookableRate(data.bookingRate ?? DEFAULT_BOOKING_RATE, {
                bookedAt: new Date(),
                tripStart: start,
            }),
            extraIds: data.extras ?? [],
        })

        // A mismatch is either tampering or genuine drift between the widget's
        // quote and the server's — both are worth seeing in the logs.
        // Compared before tax: the car page's figure never includes tax.
        if (Math.abs(quote.preTaxTotal - data.totalPrice) > 0.01) {
            console.warn(
                `[pricing] client/server total mismatch — charging server price. ` +
                `car=${carIdNum} user=${user.id} client=${data.totalPrice} server=${quote.preTaxTotal} (pre-tax)`
            )
        }

        const paymentIntent = await stripe.paymentIntents.create({
            amount: Math.round(quote.total * 100),
            ...checkoutIntentParams(customerId, {
                carId: data.carId,
                userId: user.id,
                startTime: data.startTime,
                endTime: data.endTime,
                pickupLocation: pickup.bookingLabel,
            }),
        })

        // paymentIntent.client_secret can theoretically be null if the
        // payment intent is in a state that doesn't need one — guard it
        if (!paymentIntent.client_secret) {
            throw new Error('Failed to create payment intent')
        }

        const { data: booking, error } = await supabaseAdmin
            .from('bookings')
            .insert({
                car_id: carIdNum,
                user_id: user.id,
                start_time: data.startTime,
                end_time: data.endTime,
                total_price: quote.total,
                // pickup.bookingLabel, not data.pickupLocation. Two reasons, and
                // the second is the important one:
                //
                // 1. For the home base this is the full street address, while the
                //    customer only ever saw "Saint Paul, MN 55105" — the exact
                //    address is deliberately withheld until a booking exists.
                // 2. It's a string this codebase produced from a verified id or a
                //    geocoded result. data.pickupLocation is whatever was in the
                //    URL, and it ends up on the admin reservation screen, in the
                //    confirmation page and in the host's trip list — none of which
                //    should be rendering unvalidated text from a query param.
                pickup_location: pickup.bookingLabel,
                // Stored alongside total_price because the total alone can't say
                // which terms produced it, and the cancellation the guest was
                // promised depends on that.
                booking_rate: quote.bookingRate,
                // The whole quote, kept because total_price cannot be divided
                // back into days: discount tiers, the same-day surcharge and
                // per-date overrides all mean total/days is not what any
                // particular day cost — and a partial refund retains exactly
                // "one day's average cost".
                //
                // Written once and never updated. See the migration: this is a
                // snapshot of what the guest agreed to, not a cache of what the
                // price list currently says.
                // version 2: carries tax (taxJurisdiction, taxLines, taxTotal,
                // preTaxTotal). storedQuote reads a version 1 as untaxed.
                price_quote: { version: 2, ...quote },
                stripe_payment_intent_id: paymentIntent.id,
                status: 'pending',
            })
            .select()
            .single()

        if (error) throw new Error(error.message)

        // Mirror into booking_extras so both reservation pages have one place to
        // read "what does this trip have". price_quote above stays the frozen
        // pricing record the refund math reads.
        await syncCheckoutExtras(supabaseAdmin, booking!.id, quote.extras)

        // After the null check above, TS now knows booking is not null
        return {
            clientSecret: paymentIntent.client_secret,
            bookingId: booking!.id,
            totalPrice: quote.total,
            bookingRate: quote.bookingRate,
            bookedAt: booking!.created_at,
            // The server's resolution, not the request's — unknown ids were
            // dropped during pricing, so this is what the guest is paying for.
            extras: quote.extras.map(e => e.id),
        }
    })

export type CheckoutRefusal = { kind: 'blocked' | 'too-young'; message: string }

// Whether the signed-in guest can book a trip starting at `startTime`, asked
// before checkout shows a price, so a guest we'll refuse is told at the start
// rather than after the ID check.
//
// The same two checks createCheckoutSession makes, with the same messages.
// That's still the enforcement: this only decides what the page shows. So it
// fails open (null) when it can't read, and createCheckoutSession, which
// fails closed, refuses later. A missing date of birth isn't a refusal here:
// the guest hasn't reached the step that asks for it.
export const getCheckoutEligibility = createServerFn({ method: 'GET' })
    .inputValidator((input: { startTime: string }) => input)
    .handler(async ({ data }): Promise<CheckoutRefusal | null> => {
        const { user } = await requireUser()
        const admin = getServiceRoleClient()
        try {
            await assertNotBlocked(admin, user.id)
        } catch (e) {
            if (e instanceof CustomerBlockedError) return { kind: 'blocked', message: e.message }
            console.warn('[checkout] eligibility: block check failed', e)
            return null
        }
        try {
            const dob = await dateOfBirthFor(admin, user.id)
            const refusal = dob ? ageRefusal(dob, data.startTime, 'you') : null
            return refusal ? { kind: 'too-young', message: refusal } : null
        } catch (e) {
            console.warn('[checkout] eligibility: age check failed', e)
            return null
        }
    })

/**
 * Asked by the payment step immediately before it sends the card to Stripe.
 *
 * A checkout holds the car for an hour. A guest who leaves the tab open longer
 * and then pays could be paying for dates somebody else booked in the meantime.
 * The webhook catches that and refunds them (confirmPaidCheckout), but it's far
 * better never to take the money: so once the hold has lapsed, the dates are
 * checked again here, and if they've gone the intent is canceled and the guest
 * is told before anything is charged.
 *
 * This narrows the window to the seconds between this check and the payment;
 * the webhook's refund is what covers those seconds.
 */
export const checkCheckoutStillBookable = createServerFn({ method: 'POST' })
    .inputValidator((bookingId: string) => bookingId)
    .handler(async ({ data: bookingId }) => {
        const { supabaseAdmin } = await assertBookingAccess(bookingId)
        const { data: row, error } = await supabaseAdmin
            .from('bookings')
            .select('id, status, car_id, user_id, start_time, end_time, created_at, stripe_payment_intent_id')
            .eq('id', bookingId)
            .single()
        if (error || !row) throw new Error('Booking not found')

        // Paid already (a double click): nothing to check, the page carries on.
        if (row.status === 'confirmed') return { ok: true as const }
        if (row.status !== 'pending' && row.status !== 'expired') {
            throw new Error('This checkout is no longer active. Please start your booking again.')
        }
        if (!holdHasLapsed(row.status, row.created_at, new Date(), PENDING_HOLD_MS)) return { ok: true as const }

        const conflict = await findCarConflict(row.car_id, row.start_time, row.end_time, {
            excludeBookingId: row.id,
            viewerId: row.user_id,
        })
        if (!conflict) return { ok: true as const }

        // Gone. Make sure this checkout can't be paid from any other tab either.
        if (row.stripe_payment_intent_id) {
            await stripe.paymentIntents.cancel(row.stripe_payment_intent_id).catch(() => undefined)
        }
        if (row.status === 'pending') {
            await supabaseAdmin.from('bookings').update({ status: 'expired' }).eq('id', row.id).eq('status', 'pending')
        }
        throw new Error(
            'Sorry, while this page was open someone else booked this car for some of these dates. ' +
            "You haven't been charged. Please choose other dates or another car.",
        )
    })

export const confirmBooking = createServerFn({ method: 'POST' })
    .inputValidator((input: {
        bookingId: string
        paymentIntentId: string
    }) => input)
    .handler(async ({ data }) => {
        // Already self-limiting — the update below only matches a row whose
        // stored intent is the one Stripe just confirmed as succeeded — but
        // every other booking-scoped function authorizes, so this one does too.
        const { supabaseAdmin } = await assertBookingAccess(data.bookingId)

        const paymentIntent = await stripe.paymentIntents.retrieve(data.paymentIntentId)

        if (paymentIntent.status !== 'succeeded') {
            throw new Error('Payment not completed')
        }

        // The webhook's own confirmation (confirmPaidCheckout), not a copy of
        // it. This used to update whatever row matched, and it is callable
        // directly: a guest could cancel inside the free window, take the full
        // refund, then call this with their (succeeded) intent and flip the trip
        // back to confirmed — deposit hold, welcome email and lockbox code
        // included, refund kept.
        const { result, bookingId } = await confirmPaidCheckout(supabaseAdmin, data.paymentIntentId)

        // The intent id arrives from the browser, so it must be this booking's.
        if (bookingId !== data.bookingId) throw new Error('Payment does not belong to this booking')
        if (result === 'left') throw new Error('This booking can no longer be confirmed.')

        // 'refunded-conflict': paid after the hold lapsed, for dates booked by
        // someone else meanwhile. Refunded already; the page says so.
        return { status: result }
    })

// Re-sends the admin booking email for an existing booking, ignoring
// admin_notified_at. Exists so the template can be checked without paying for a
// trip. Admin-only and checked here rather than at the route: server functions
// are callable directly.
export const sendTestBookingEmail = createServerFn({ method: 'POST' })
    // `template` defaults to 'admin' so the existing call site in
    // admin/trips/booked.tsx keeps working untouched.
    .inputValidator((input: { bookingId: string; template?: 'admin' | 'guest' | 'return' | 'post-trip' }) => input)
    .handler(async ({ data }) => {
        const supabase = getSupabaseServerClient()
        const authResult = await supabase.auth.getUser()
        const user = authResult.data.user
        if (!user) throw new Error('Not authenticated')

        const { data: profile } = await supabase
            .from('profiles').select('is_admin').eq('id', user.id).single()
        if (!profile?.is_admin) throw new Error('Not authorized')

        const supabaseAdmin = getServiceRoleClient()

        // Each template needs different columns, so the select follows the
        // choice rather than fetching a union of both.
        if (data.template === 'guest') {
            const { data: booking, error } = await supabaseAdmin
                .from('bookings')
                .select(WELCOME_EMAIL_SELECT)
                .eq('id', data.bookingId)
                .single()

            if (error || !booking) throw new Error('Booking not found')

            const row = booking as any
            const lockboxCode = await lockboxCodeForCar(supabaseAdmin, row.car_id)
            await sendWelcomeEmail(row, lockboxCode, { isTest: true })
            return { sent: true }
        }

        // The two the sweep sends later, to the booking's guest like the
        // welcome email, whatever the trip's status or timing.
        if (data.template === 'return' || data.template === 'post-trip') {
            const { data: booking, error } = await supabaseAdmin
                .from('bookings')
                .select(TRIP_MESSAGE_EMAIL_SELECT)
                .eq('id', data.bookingId)
                .single()

            if (error || !booking) throw new Error('Booking not found')

            const row = booking as any
            const lockboxCode = data.template === 'return' ? await lockboxCodeForCar(supabaseAdmin, row.car_id) : null
            await sendTripMessageEmail(row, data.template, lockboxCode, { isTest: true })
            return { sent: true }
        }

        const { data: booking, error } = await supabaseAdmin
            .from('bookings')
            .select(BOOKING_EMAIL_SELECT)
            .eq('id', data.bookingId)
            .single()

        if (error || !booking) throw new Error('Booking not found')

        // Unlike notifyAdminBookingConfirmed this one throws, so a broken
        // refresh token or malformed template surfaces to whoever is testing.
        await sendBookingConfirmedEmail(booking as any, { isTest: true })
        return { sent: true }
    })

// A free-text reason is the one thing a guest can add, so it's the one thing
// bounded here. Stored verbatim and escaped at render — it reaches the host's
// inbox, so it is never interpolated raw.
const MAX_CANCELLATION_REASON = 500

function normalizeReason(reason: string | undefined): string | null {
    const trimmed = (reason ?? '').trim()
    return trimmed ? trimmed.slice(0, MAX_CANCELLATION_REASON) : null
}

// The paymentIntentId the caller used to pass is gone on purpose. This function
// runs as the service role and issues real refunds, so it takes exactly one
// thing from the client — which booking, plus an optional reason — and reads
// everything it acts on from the row itself. In particular the refund amount is
// derived here and never accepted from the browser.
//
// ── Why the order below is the order below ───────────────────────────────────
//
// The old version refunded first and updated the row afterwards, without
// checking whether the update succeeded. That leaves the worst possible failure
// available: money returned to the guest against a booking still marked
// confirmed, holding the car, with no record that anything happened.
//
// So the row transition is claimed FIRST, conditionally, and the refund follows.
// If the refund then fails the claim is released and the error surfaces — the
// guest sees a retryable failure instead of a silently half-finished
// cancellation. The idempotency key means that retry cannot double-refund.
export const cancelBooking = createServerFn({ method: 'POST' })
    .inputValidator((input: { bookingId: string; reason?: string; terms?: CancellationTerms }) => input)
    .handler(async ({ data }) => {
        // Admin, or the renter on this booking. Without this, knowing a booking
        // UUID was enough to cancel the trip and refund the charge.
        const { isAdmin: callerIsAdmin, user, supabaseAdmin } = await assertBookingAccess(data.bookingId)

        const { data: existing, error: readErr } = await supabaseAdmin
            .from('bookings')
            .select('status, user_id, stripe_payment_intent_id, booking_rate, created_at, start_time, end_time, total_price, price_quote')
            .eq('id', data.bookingId)
            .single()

        if (readErr) throw new Error(readErr.message)
        if (!existing) throw new Error('Booking not found')

        // An owner canceling their own booking is the guest on it.
        const isAdmin = cancelsAsBusiness(callerIsAdmin, user.id, existing.user_id)

        // Only a live trip or a live hold can be canceled. The claim below is
        // pinned to whatever status was read, so without this it happily
        // claimed a row that was already `canceled` and ran the refund again:
        // after the idempotency key's 24 hours Stripe refuses a second refund,
        // and the failure path below "restores" the row to `confirmed` —
        // reviving a canceled, refunded trip onto the calendar. A `completed`
        // trip would have been refunded in full on an owner's click.
        const decision = cancelDecisionFor(existing.status)
        if (decision === 'refuse') throw new Error('This trip has already been completed, so it can no longer be canceled.')
        if (decision === 'already-done') return { success: true, alreadyCanceled: true, outcome: null }

        // A `pending` row is a soft hold that was never charged. Everything the
        // confirmed path does — score the dates against the policy, quote a
        // refund, tell both sides a trip was called off — is about money that
        // changed hands, and none of it did here. Treating the two the same is
        // what sent a host-and-guest cancellation email for a checkout somebody
        // simply walked away from.
        const isPending = decision === 'discard-hold'

        // Claim the transition. Conditional on the status still being one we can
        // cancel, so two concurrent calls — a double-clicked button, a retried
        // request — cannot both proceed to the refund: Postgres serializes them
        // and only the first gets a row back. Same trick as the email claim in
        // notifyAdminBookingConfirmed.
        //
        // `.eq(existing.status)` rather than `.in(['pending','confirmed'])`: just
        // as strong a claim, but it also pins the branch below to the status
        // actually read. With `.in`, a row that flipped pending → confirmed
        // between the read and the claim would be canceled down the pending
        // path — no refund, no emails, money kept. Now that caller loses the
        // claim and correctly reports the booking as already handled.
        const { data: claimed, error: claimErr } = await supabaseAdmin
            .from('bookings')
            .update({
                // An abandoned checkout the guest closed by hand is still an
                // abandoned checkout, not a canceled trip. `expired` is the
                // status getUserBookings already filters out, so it leaves their
                // trip list instead of sitting in it as a "canceled" trip that
                // never happened. canceled_at/canceled_by still get written, so
                // this stays distinguishable from a sweep expiry.
                status: isPending ? 'expired' : 'canceled',
                canceled_at: new Date().toISOString(),
                canceled_by: isAdmin ? 'admin' : 'guest',
                cancellation_reason: normalizeReason(data.reason),
                // Only an owner chooses: a guest's own cancellation is on their
                // terms anyway (booking-status.ts#refundsAsBusiness).
                cancellation_terms: isAdmin ? (data.terms === 'guest' ? 'guest' : 'business') : null,
            })
            .eq('id', data.bookingId)
            .eq('status', existing.status)
            .select('id, status')
            .maybeSingle()

        if (claimErr) throw new Error(claimErr.message)
        // Lost the race to another cancel, the webhook or the sweep. Not an
        // error: the caller's intent — this trip should not happen — already holds.
        if (!claimed) return { success: true, alreadyCanceled: true, outcome: null }

        const releaseClaim = async (to: 'pending' | 'confirmed') => {
            await supabaseAdmin
                .from('bookings')
                .update({ status: to, canceled_at: null, canceled_by: null, cancellation_reason: null, cancellation_terms: null })
                .eq('id', data.bookingId)
                .then(undefined, (e: any) =>
                    console.error('[cancel] failed to release claim:', e?.message))
        }

        // A pending row was never charged, so there is nothing to refund — but
        // its PaymentIntent is still payable, and a guest returning to a stale
        // checkout tab could pay for a trip that no longer exists. Cancel the
        // intent so that cannot happen.
        //
        // Note this row is marked, not deleted. Deleting it would orphan the
        // intent entirely: the webhook matches on payment intent id with no
        // status filter, so a surviving row is what lets a late payment heal
        // into a confirmed booking instead of vanishing. See CLAUDE.md.
        if (isPending) {
            if (existing.stripe_payment_intent_id) {
                try {
                    await stripe.paymentIntents.cancel(existing.stripe_payment_intent_id)
                } catch (err: any) {
                    // Already succeeded, already canceled, or otherwise not
                    // cancelable. Not fatal — the booking is canceled either way,
                    // and a succeeded intent will be reconciled by the webhook.
                    console.warn('[cancel] could not cancel payment intent:', err?.message)
                }
            }

            // Deliberately no notifyBookingCanceled. Nothing was charged, nothing
            // was promised to anyone, and no refund was computed — a "your trip
            // was canceled" email here describes a trip that never existed. The
            // host learns nothing from it either: the car was never really off
            // the market beyond the hold.
            return { success: true, alreadyCanceled: false, outcome: null }
        }

        // The refund the policy gives (computed as of canceled_at, just written),
        // the later charges settled, both emails. The same function the payments
        // sweep runs for a cancellation that didn't finish, so the two can't
        // differ. It throws only when the checkout refund fails, before any money
        // has moved — so putting the booking back is always safe here. Better a
        // retryable error than a trip marked canceled that quietly kept the money.
        let done: Awaited<ReturnType<typeof completeCancellation>>
        try {
            done = await completeCancellation(supabaseAdmin, data.bookingId)
        } catch (err: any) {
            console.error('[cancel] could not complete the cancellation:', err?.message)
            await releaseClaim('confirmed')
            throw new Error('Could not process refund through Stripe. Nothing was changed — please try again.')
        }

        return { success: true, alreadyCanceled: false, outcome: done?.outcome ?? null, laterRefund: done?.laterRefund ?? 0 }
})

// Read-only companion to cancelBooking: what WOULD happen if this booking were
// canceled right now.
//
// The dialog could compute this itself — refundForCancellation is isomorphic on
// purpose — but it would have to be handed created_at, booking_rate and the
// whole price_quote to do it, and those aren't all on the row the my-bookings
// list already loads. Asking the server keeps the quoted figure and the charged
// figure derived from the same place.
export const previewCancellation = createServerFn({ method: 'GET' })
    .inputValidator((input: { bookingId: string; terms?: CancellationTerms }) => input)
    .handler(async ({ data }) => {
        const { isAdmin: callerIsAdmin, user, supabaseAdmin } = await assertBookingAccess(data.bookingId)

        const { data: booking, error } = await supabaseAdmin
            .from('bookings')
            .select('status, user_id, booking_rate, created_at, start_time, end_time, total_price, price_quote')
            .eq('id', data.bookingId)
            .single()

        if (error || !booking) throw new Error('Booking not found')

        // Same rule as cancelBooking, or the dialog quotes one refund and the
        // cancel pays another.
        const isAdmin = cancelsAsBusiness(callerIsAdmin, user.id, booking.user_id)
        const asBusiness = refundsAsBusiness(
            isAdmin ? 'admin' : 'guest',
            isAdmin ? (data.terms === 'guest' ? 'guest' : 'business') : null,
        )

        const bookedEnd = await originalEndTime(supabaseAdmin, data.bookingId, booking.end_time)

        const outcome = refundForCancellation({
            rate: (booking.booking_rate ?? DEFAULT_BOOKING_RATE) as BookingRate,
            bookedAt: new Date(booking.created_at),
            tripStart: new Date(booking.start_time),
            tripEnd: new Date(bookedEnd),
            // Same narrowing as cancelBooking — the preview has to arrive at the
            // figure cancelBooking will, or the dialog quotes one number and the
            // card is refunded another.
            quote: storedQuote(booking),
            totalPaid: Number(booking.total_price),
            byAdmin: asBusiness,
        })

        // What comes back for extensions and later extras, from the same rule
        // cancelBooking applies — so the dialog quotes what is actually paid.
        const laterRefund = booking.status === 'confirmed'
            ? laterChargesRefundTotal(outcome, await laterChargesFor(supabaseAdmin, data.bookingId))
            : 0

        // A pending row was never charged, so no refund figure should be shown
        // for it however the policy scores the dates.
        return {
            outcome: booking.status === 'pending'
                ? { ...outcome, kind: 'none' as const, refundAmount: 0, cancellationFee: 0, retainedPremium: 0 }
                : outcome,
            laterRefund,
            wasCharged: booking.status === 'confirmed',
            // An owner canceling someone else's trip, and whether it's refunded
            // in full (not under the guest's own terms).
            byAdmin: isAdmin,
            asBusiness,
        }
    })

// The profile columns the reservation and trip pages actually render. This was
// `profiles(*)`, which shipped the renter's date of birth, home address, and
// stripe_identity_session_id to the browser on every load — none of which any
// page displays. Widen it only alongside a matching change to
// BookingWithDetails in src/types.ts.
const BOOKING_PROFILE_COLUMNS =
    'id, full_name, email, phone, num_trips, created_at, identity_verified'

export const getBookingById = createServerFn({ method: 'GET' })
    .inputValidator((bookingId: string) => bookingId)
    .handler(async ({ data: bookingId }) => {
        // Authorize before reading rather than leaning on RLS. This function is
        // reachable directly as a server function, and it embeds another user's
        // profile — so "the policy would have blocked it" is not a defense worth
        // betting the renter's contact details on.
        const { supabaseAdmin } = await assertBookingAccess(bookingId)

        // trip_media(count) rides along so the reservation page can label the
        // Trip Photos section without a second round trip.
        const { data, error } = await supabaseAdmin
            .from('bookings')
            .select(`*, cars(*), profiles(${BOOKING_PROFILE_COLUMNS}), trip_media(count)`)
            .eq('id', bookingId)
            .single()

        if (error) throw new Error('Booking not found')
        // The swap history and the car the trip was priced on, which is where
        // its per-mile rate still comes from after a swap (buildReceipt).
        return withVehicleSwaps(supabaseAdmin, data)
    })

// What the trip page is allowed to say about the money, as opposed to what the
// bookings row happens to hold. `unpaid` is the one worth naming: a `pending`
// row whose intent still wants a payment method is an abandoned checkout, not a
// failure, and it gets a "finish checkout" path rather than an error.
export type TripPaymentState =
    | 'confirmed'
    | 'processing'
    | 'unpaid'
    | 'failed'
    | 'canceled'
    | 'completed'

export type TripPaymentCard = {
    brand: string | null
    last4: string | null
    receiptUrl: string | null
}

// Terminal states are read off the row. Once a booking is canceled or completed,
// what the PaymentIntent says no longer changes what the page should show — and
// a refunded booking must never be talked back into looking confirmed.
function terminalStateOf(status: string): TripPaymentState | null {
    if (status === 'canceled') return 'canceled'
    if (status === 'completed') return 'completed'
    if (status === 'failed') return 'failed'
    return null
}

/**
 * Loader for the guest trip page. Same authorization as getBookingById, plus a
 * payment state that has actually been checked against Stripe rather than
 * inferred from the row.
 *
 * The row alone is not enough to render this page honestly: the webhook is the
 * source of truth for confirmation, and until it lands (or if it never does) a
 * paid booking still reads `pending`. The old booking-confirmed page skipped
 * this entirely and told everyone "You're all set!".
 */
export const getTripForGuest = createServerFn({ method: 'GET' })
    .inputValidator((bookingId: string) => bookingId)
    .handler(async ({ data: bookingId }) => {
        const { supabaseAdmin, isAdmin } = await assertBookingAccess(bookingId)

        const { data: row, error } = await supabaseAdmin
            .from('bookings')
            .select(`*, cars(*), profiles(${BOOKING_PROFILE_COLUMNS}), trip_media(count)`)
            .eq('id', bookingId)
            .single()

        if (error || !row) throw new Error('Booking not found')
        // Same additions as getBookingById: the swap history and the car the
        // trip was priced on.
        const booking = await withVehicleSwaps(supabaseAdmin, row)

        const terminal = terminalStateOf(booking.status)

        // The car's current lockbox code, for the welcome message on the page.
        //
        // Read here rather than sent to the browser with the car, because
        // car_secrets is service-role only — this function has already
        // authorized the caller, the public car queries have not.
        //
        // Gated on a live, paid trip: the code opens a real car, so there is no
        // reason to keep serving it once the trip has ended, and none to serve
        // it before the booking is paid for. Reading it fresh each load also
        // means a rotated code is correct on the page even when the emailed one
        // has gone stale.
        //
        // A guest also only gets it once the trip's security deposit hold is on
        // their card, or an owner waived it (src/lib/lockbox.server.ts). Owners
        // always see it.
        const codeFor = (row: typeof booking) =>
            isAdmin
                ? row.status === 'confirmed' && new Date(row.end_time) > new Date()
                    ? lockboxCodeForCar(supabaseAdmin, row.car_id)
                    : Promise.resolve(null)
                : guestLockboxCode(supabaseAdmin, row)
        const lockboxCode = await codeFor(booking)

        // Hand-entered off-platform bookings never had an intent, so there is
        // nothing to verify and nothing to put on a receipt.
        if (!booking.stripe_payment_intent_id) {
            return {
                booking,
                isAdmin,
                lockboxCode,
                paymentState: terminal ?? (booking.status === 'confirmed' ? 'confirmed' : 'unpaid'),
                card: null as TripPaymentCard | null,
            }
        }

        let intent: Stripe.PaymentIntent
        try {
            // One retrieve serves both jobs: the status the page gates on, and
            // the card and receipt link the receipt block renders.
            intent = await stripe.paymentIntents.retrieve(booking.stripe_payment_intent_id, {
                expand: ['latest_charge'],
            })
        } catch (err: any) {
            // Stripe being unreachable should not take the page down — the trip
            // details are still worth showing. Fall back to the row, which is
            // the pessimistic read.
            console.error('Could not retrieve PaymentIntent for booking', bookingId, err?.message)
            return {
                booking,
                isAdmin,
                lockboxCode,
                paymentState: terminal ?? (booking.status === 'confirmed' ? 'confirmed' : 'processing'),
                card: null as TripPaymentCard | null,
            }
        }

        const charge = intent.latest_charge as Stripe.Charge | null
        const card: TripPaymentCard | null = charge
            ? {
                brand: charge.payment_method_details?.card?.brand ?? null,
                last4: charge.payment_method_details?.card?.last4 ?? null,
                receiptUrl: charge.receipt_url ?? null,
            }
            : null

        if (terminal) return { booking, isAdmin, lockboxCode, paymentState: terminal, card }

        let paymentState: TripPaymentState
        switch (intent.status) {
            case 'succeeded':
                paymentState = 'confirmed'
                break
            case 'processing':
            case 'requires_action':
            case 'requires_confirmation':
            case 'requires_capture':
                paymentState = 'processing'
                break
            case 'requires_payment_method':
                paymentState = 'unpaid'
                break
            case 'canceled':
                paymentState = 'canceled'
                break
            default:
                paymentState = 'processing'
        }

        // The webhook normally does this. When it is late, delayed, or was never
        // delivered, the guest is sitting on the page watching a paid booking
        // claim to be pending — so close the gap here too. Still narrow enough
        // that it can never revive a row that genuinely moved on: `canceled`,
        // `failed` and `completed` are all excluded.
        //
        // `expired` is included on purpose. It means the hold was reaped as an
        // abandoned checkout — but Stripe is saying the money arrived, and a
        // paid trip is a real trip whatever housekeeping assumed — unless its
        // dates were booked by someone else after the hold lapsed, in which
        // case the payment is refunded instead (confirmPaidCheckout, the same
        // function the webhook uses).
        let currentLockboxCode = lockboxCode
        if (paymentState === 'confirmed' && booking.status !== 'confirmed') {
            try {
                const { result } = await confirmPaidCheckout(supabaseAdmin, booking.stripe_payment_intent_id)
                if (result === 'confirmed') {
                    booking.status = 'confirmed'
                    // The code was skipped above while this row still read
                    // pending. Fetch it now rather than making the guest reload
                    // to see the message they were just emailed.
                    currentLockboxCode = await codeFor(booking)
                } else if (result === 'refunded-conflict') {
                    booking.status = 'canceled'
                    booking.canceled_by = 'system'
                    paymentState = 'canceled'
                }
            } catch (err: any) {
                console.error('Could not confirm booking from trip page', bookingId, err?.message)
            }
        }

        return { booking, isAdmin, lockboxCode: currentLockboxCode, paymentState, card }
    })

// Fetches current user profile's row
export const getProfile = createServerFn({ method: 'GET' })
    .handler(async () => {
        const supabase = getSupabaseServerClient()
        const authResult = await supabase.auth.getUser()
        const user = authResult.data.user
        if (!user) throw new Error('Not authenticated')

        const { data } = await supabase
            .from('profiles')
            .select('*')
            .eq('id', user.id)
            .single()

        return data // null if no profile row exists yet
    })

// ---- Profile ----------------------------------------------------------------------------

// What the profile pages read. Deliberately narrower than `*`: is_admin, the
// home address and stripe_identity_session_id are all on this table and none of
// them are rendered, and the guest page serializes whatever comes back into the
// browser. Keep in step with UserProfileView in src/types.ts.
const PROFILE_VIEW_COLUMNS =
    'id, full_name, email, phone, date_of_birth, num_trips, created_at, identity_verified'

// Fetches one profile for /profile. A guest reads only their own; an admin may
// read anyone's (the CRM, /admin/customers, has its own fuller read).
//
// RLS already draws that line (profiles_select_owner_or_admin in schema.sql),
// but the check below is not redundant — server functions are callable directly,
// not just through a loader, and a policy that silently returns zero rows is a
// worse failure than an explicit throw.
export const getUserProfile = createServerFn({ method: 'GET' })
    .inputValidator((userId: string) => userId)
    .handler(async ({ data: userId }) => {
        const supabase = getSupabaseServerClient()
        const authResult = await supabase.auth.getUser()
        const user = authResult.data.user
        if (!user) throw new Error('Not authenticated')

        const { data: viewer } = await supabase
            .from('profiles')
            .select('is_admin')
            .eq('id', user.id)
            .single()

        const isAdminViewer = Boolean(viewer?.is_admin)
        if (!isAdminViewer && userId !== user.id) throw new Error('Not authorized')

        const { data, error } = await supabase
            .from('profiles')
            .select(PROFILE_VIEW_COLUMNS)
            .eq('id', userId)
            .maybeSingle()

        if (error) throw new Error(error.message)
        if (!data) throw new Error('User not found')

        return { profile: data, isAdminViewer }
    })

// Saves driver info to the profile.
// Uses upsert so it works whether the row exists or not.
export const saveDriverInfo = createServerFn({ method: 'POST' })
    .inputValidator((input: {
        fullName: string
        dateOfBirth: string
        email: string
        phone: string
        address: string
        city: string
        state: string
        zip: string
    }) => input)
    .handler(async ({ data }) => {
        const supabase = getSupabaseServerClient()
        const authResult = await supabase.auth.getUser()
        const user = authResult.data.user
        if (!user) throw new Error('Not authenticated')

        const { error } = await supabase
            .from('profiles')
            .upsert({
                id: user.id,
                full_name: data.fullName,
                date_of_birth: data.dateOfBirth,
                email: data.email,
                phone: data.phone,
                address: data.address,
                city: data.city,
                state: data.state,
                zip: data.zip,
            })

        if (error) throw new Error(error.message)
    })

// ---- Stripe ----------------------------------------------------------------------------

// The documents Stripe Identity may verify: a driver's licence only (Liam,
// 2026-10-13). An ID card or passport proves who someone is, not that they may
// drive. Stated in the terms ("Who can rent") and the checkout's ID step.
const IDENTITY_DOCUMENT_TYPES = ['driving_license'] as const

// Creates a Stripe Identity Verification Session.
// Stripe returns a URL — we redirect the user there for the actual scan.
// The `return_url` is where Stripe sends the user after they finish.
export const createIdentitySession = createServerFn({ method: 'POST' })
    .inputValidator((input: { returnUrl: string }) => input)
    .handler(async ({ data }) => {
        const supabase = getSupabaseServerClient()
        const authResult = await supabase.auth.getUser()
        const user = authResult.data.user
        if (!user) throw new Error('Not authenticated')

        // Verifying only leads to booking, and a blocked account can't book.
        await assertNotBlocked(getServiceRoleClient(), user.id)

        // Check if user already has an identity session
        const { data: profile } = await supabase
            .from('profiles')
            .select('stripe_identity_session_id')
            .eq('id', user.id)
            .single()

        if(profile?.stripe_identity_session_id) {
            const existingSession = await stripe.identity.verificationSessions.retrieve(
                profile.stripe_identity_session_id
            )

            // 'requires_input' meaning user has not finished yet, return them to the same identity session id.
            // Only if it was opened under the current document rule: one from
            // before 2026-10-13 also accepts ID cards, so a fresh one is made.
            const allowed = existingSession.options?.document?.allowed_types
            const sameRule = allowed?.length === IDENTITY_DOCUMENT_TYPES.length &&
                IDENTITY_DOCUMENT_TYPES.every(t => allowed.includes(t))
            if (existingSession.status === 'requires_input' && existingSession.url && sameRule) {
                return { url: existingSession.url, sessionId: existingSession.id }
            }
        }

        // Create the verification session with Stripe
        // 'document' type means a document scan + selfie match
        const session = await stripe.identity.verificationSessions.create({
            type: 'document',
            metadata: { userId: user.id },
            options: {
                document: {
                    allowed_types: [...IDENTITY_DOCUMENT_TYPES],
                    require_live_capture: true,   // no uploaded photos
                    require_matching_selfie: true, // selfie must match document
                },
            },
            return_url: data.returnUrl,
        })

        // Store the session ID on the profile, which is how the page Stripe
        // returns the guest to finds this verification. Service role: the
        // column is server-managed (profiles_guard_server_columns refuses a
        // guest's own write to it). This used the guest's client and ignored
        // the error, so for every non-admin the id was never stored and the
        // return page said "Verification session not found" (2026-10-28).
        const { error: storeErr } = await getServiceRoleClient()
            .from('profiles')
            .update({ stripe_identity_session_id: session.id })
            .eq('id', user.id)
        if (storeErr) throw new Error(`Couldn't start verification: ${storeErr.message}`)

        // client_secret is what Stripe uses for its hosted verification modal
        return { url: session.url, sessionId: session.id }
    })

// Finalizes identity verification. Changes user's identity verification boolean to true if verified
export const finalizeIdentitySession = createServerFn({ method: 'POST' })
    .inputValidator((input: { sessionId: string }) => input)
    .handler(async ({ data }) => {
        const supabase = getSupabaseServerClient()
        const auth = await supabase.auth.getUser()
        const user = auth.data.user
        if (!user) throw new Error('Not authenticated')

        // Retrieve status from Stripe
        const session = await stripe.identity.verificationSessions.retrieve(data.sessionId)

        // The session id arrives from the browser, so being logged in is not
        // enough — without this, passing someone else's verified session id
        // marks your own profile as identity-verified. createIdentitySession
        // stamps metadata.userId at creation for exactly this check.
        if (session.metadata?.userId !== user.id) {
            throw new Error('Not authorized')
        }

        if (session.status === 'verified') {
            const supabaseAdmin = createClient(
                process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL!,
                process.env.SUPABASE_SERVICE_ROLE_KEY!,
                { auth: { persistSession: false, autoRefreshToken: false } }
            )

            await supabaseAdmin
                .from('profiles')
                .update({
                    identity_verified: true,
                    identity_verified_at: new Date().toISOString(),
                    stripe_identity_session_id: session.id
                })
                .eq('id', user.id)

            // The licence copy for the CRM. Best-effort here: the webhook for the
            // same verification does it too, and retries until it works.
            await recordVerifiedIdentity(supabaseAdmin, session.id)
                .catch((err: any) => console.error('[identity] record on finalize failed:', err?.message || err))

            return { verified: true }
        }

        return { verified: false, status: session.status }
    })

// Fetches all confirmed, canceled, or completed bookings for the logged-in user
export const getUserBookings = createServerFn({ method: 'GET' })
    .handler(async () => {
        const supabase = getSupabaseServerClient()
        const authResult = await supabase.auth.getUser()
        const user = authResult.data.user
        if (!user) throw new Error('Not authenticated')

        // This used to delete the caller's abandoned pending rows before
        // reading. That cleanup now lives in expire_stale_pending_bookings(),
        // run by pg_cron alongside auto_complete_bookings — it covers every
        // account rather than only whoever happened to open this page, and it
        // marks rows `expired` instead of deleting them, which is what keeps a
        // late payment from being charged against a booking that no longer
        // exists. See the migration for the full reasoning.
        //
        // Nothing here depended on that delete for correctness: a stale hold
        // stops blocking the car at read time (PENDING_HOLD_MS), not when the
        // row is reaped.
        const { data, error } = await supabase
            .from('bookings')
            .select('*, cars(*)') // Joins the cars table
            .eq('user_id', user.id)
            // An abandoned checkout isn't a trip. It's kept in the table so a
            // late payment can still find it, but showing someone a row per
            // tab they closed would make the list unreadable.
            .neq('status', 'expired')
            .order('start_time', { ascending: false }) // Newest first

        if (error) throw new Error(error.message)
        return data || []
    })

// Fetches all confirmed bookings for every user
export const getConfirmedBookings = createServerFn({ method: 'GET' })
    .handler(async () => {
        const supabase = getSupabaseServerClient()
        const authResult = await supabase.auth.getUser()
        const user = authResult.data.user
        if (!user) throw new Error('Not authenticated')

        const { data: profile } = await supabase
            .from('profiles')
            .select('is_admin')
            .eq('id', user.id)
            .single()

        if (!profile?.is_admin) throw new Error('Not authorized')

        const { data, error } = await supabase
            .from('bookings')
            .select('*, cars(*), profiles(full_name, email, id)')
            .eq('status', 'confirmed')
            .order('start_time', { ascending: true })

        if (error) throw new Error(error.message)
        return data || []
    })

export const getTuroBookings = createServerFn({ method: 'GET' })
    .inputValidator((input: { startDate: string; endDate: string }) => input)
    .handler(async ({ data: range }) => {
        const supabase = getSupabaseServerClient()
        const authResult = await supabase.auth.getUser()
        const user = authResult.data.user
        if (!user) throw new Error('Not authenticated')

        const { data: profile } = await supabase
            .from('profiles')
            .select('is_admin')
            .eq('id', user.id)
            .single()

        if (!profile?.is_admin) throw new Error('Not authorized')

        const { data, error } = await supabase
            .from('turo_bookings')
            .select('*')
            .lte('start_time', range.endDate)
            .gte('end_time', range.startDate)
            .order('start_time', { ascending: true })

        if (error) throw new Error(error.message)
        return data || []
    })

// Fetches all past bookings for every user, bookings with the status completed or canceled
export const getPastBookings = createServerFn({ method: 'GET' })
    .handler(async () => {
        const supabase = getSupabaseServerClient()
        const authResult = await supabase.auth.getUser()
        const user = authResult.data.user
        if (!user) throw new Error('Not authenticated')

        const { data: profile } = await supabase
            .from('profiles')
            .select('is_admin')
            .eq('id', user.id)
            .single()

        if (!profile?.is_admin) throw new Error('Not authorized')

        const { data, error } = await supabase
            .from('bookings')
            .select('*, cars(*), profiles(full_name, email, id)')
            .in('status', ['completed', 'canceled'])
            .order('start_time', { ascending: true })

        if (error) throw new Error(error.message)
        return data || []
    })

// Fetches all price overrides for all cars within a date range
// Called in calendar.tsx loader alongside getCars and getCalendarBookings
export const getPriceOverrides = createServerFn({ method: 'GET' })
    .inputValidator((input: { startDate: string; endDate: string }) => input)
    .handler(async ({ data }) => {
        const supabase = getSupabaseServerClient()
        const authResult = await supabase.auth.getUser()
        const user = authResult.data.user
        if (!user) throw new Error('Not authenticated')

        const { data: profile } = await supabase
            .from('profiles').select('is_admin').eq('id', user.id).single()
        if (!profile?.is_admin) throw new Error('Not authorized')

        const { data: overrides, error } = await supabase
            .from('car_price_overrides')
            .select('car_id, date, price')
            .gte('date', data.startDate)
            .lte('date', data.endDate)

        if (error) throw new Error(error.message)
        return overrides || []
    })

// Upserts price overrides for multiple cells at once
// Uses supabase's upsert with onConflict so existing overrides for a
// car and date combination are updated rather than causing a duplicate error
export const upsertPriceOverrides = createServerFn({ method: 'POST' })
    .inputValidator((input: {
        overrides: { carId: number; date: string; price: number }[]
    }) => input)
    .handler(async ({ data }) => {
        const supabase = getSupabaseServerClient()
        const authResult = await supabase.auth.getUser()
        const user = authResult.data.user
        if (!user) throw new Error('Not authenticated')

        const { data: profile } = await supabase
            .from('profiles').select('is_admin').eq('id', user.id).single()
        if (!profile?.is_admin) throw new Error('Not authorized')

        const rows = data.overrides.map(o => ({
            car_id: o.carId,
            date: o.date,
            price: o.price,
            updated_at: new Date().toISOString(),
        }))

        const { error } = await supabase
            .from('car_price_overrides')
            .upsert(rows, { onConflict: 'car_id,date' })

        if (error) throw new Error(error.message)
        return { updated: rows.length }
    })

export const getBlockedDates = createServerFn({ method: 'GET' })
    .inputValidator((input: { startDate: string; endDate: string }) => input)
    .handler(async ({ data }) => {
        const supabase = getSupabaseServerClient()
        const authResult = await supabase.auth.getUser()
        const user = authResult.data.user
        if (!user) throw new Error('Not authenticated')

        const { data: profile } = await supabase
            .from('profiles').select('is_admin').eq('id', user.id).single()
        if (!profile?.is_admin) throw new Error('Not authorized')

        const { data: blocked, error} = await supabase
            .from('car_blocked_dates')
            .select('id, car_id, start_date, end_date, reason, created_at')
            .lte('start_date', data.endDate)
            .gte('end_date', data.startDate)
        if (error) throw new Error(error.message)

        return blocked || []
    })

export const createBlockedDates = createServerFn({ method: 'POST' })
    .inputValidator((input: {
        blocks: { carId: number; startDate: string; endDate: string; reason?: string }[]
    }) => input)
    .handler(async ({ data }) => {
        const supabase = getSupabaseServerClient()
        const authResult = await supabase.auth.getUser()
        const user = authResult.data.user
        if (!user) throw new Error('Not authenticated')

        const { data: profile } = await supabase
            .from('profiles').select('is_admin').eq('id', user.id).single()
        if (!profile?.is_admin) throw new Error('Not authorized')

        const rows = data.blocks.map(b => ({
            car_id: b.carId,
            start_date: b.startDate,
            end_date: b.endDate,
            reason: b.reason ?? null,
        }))
        // .select() so the real uuids come back with the insert. Without it the
        // caller has no id to hand to deleteBlockedDate and has to invent one,
        // which then fails the uuid cast on the way back in.
        const { data: inserted, error } = await supabase
            .from('car_blocked_dates')
            .insert(rows)
            .select('id, car_id, start_date, end_date, reason, created_at')

        if (error) throw new Error(error.message)
        return { created: inserted?.length ?? 0, blocks: inserted ?? [] }
    })

export const deleteBlockedDate = createServerFn({ method: 'POST' })
    .inputValidator((blockId: string) => blockId)
    .handler(async ({ data: blockId }) => {
        const supabase = getSupabaseServerClient()
        const authResult = await supabase.auth.getUser()
        const user = authResult.data.user
        if (!user) throw new Error('Not authenticated')

        const { data: profile } = await supabase
            .from('profiles').select('is_admin').eq('id', user.id).single()
        if (!profile?.is_admin) throw new Error('Not authorized')

        // Ask for the deleted row back and treat an empty result as
        // the failure it is. Since a delete that matches nothing is not an error in Supabase
        const { data: deleted, error } = await supabase
            .from('car_blocked_dates')
            .delete()
            .eq('id', blockId)
            .select('id')
        if (error) throw new Error(error.message)
        if (!deleted || deleted.length === 0) throw new Error('Block not found or already removed')
        return { deleted: blockId }
    })

type FleetSearchInput = { start?: string; end?: string; startTime?: string; endTime?: string }

// A car free for the search, with its car-page total once the search has both
// times, or a car that's taken, with the nearest trip of the same length it
// could take instead.
export type FreeFleetCar = Car & { trip?: TripTimes & TripTotal }
export type BookedFleetCar = Car & { nextFree?: { start: string; end: string } }
export type FleetSearchResult = {
    free: FreeFleetCar[]
    booked: BookedFleetCar[]
    /** Set when the dates themselves can't be booked; `free` is then every car, undated. */
    problem: SearchProblem | null
}

// One order for every state of /fleet, so cars don't jump around as the search
// changes: cheapest first, then by name.
async function listedCarsByPrice(supabase: ReturnType<typeof getSupabaseServerClient>) {
    const { data, error } = await supabase
        .from('cars')
        .select('*')
        .eq('is_available', true)
        .order('price_per_day', { ascending: true })
        .order('make', { ascending: true })
        .order('model', { ascending: true })
        .order('year', { ascending: true })
    if (error) throw new Error(error.message)
    return data ?? []
}

// `start`/`end` are business-timezone date keys (YYYY-MM-DD), both inclusive.
async function searchFleetCars(data: FleetSearchInput): Promise<FleetSearchResult> {
    const supabase = getSupabaseServerClient()
    if (!data.start || !data.end) return { free: await listedCarsByPrice(supabase), booked: [], problem: null }

    const dateKey = /^\d{4}-\d{2}-\d{2}$/
    if (!dateKey.test(data.start) || !dateKey.test(data.end)) throw new Error('Choose valid dates')
    // Times are optional; one that's given must be a real slot.
    for (const time of [data.startTime, data.endTime]) {
        if (time !== undefined && !isBusinessSlot(time)) throw new Error('Choose valid times')
    }

    // Dates no car could take (past, reversed, under 24 hours, too late
    // today) are answered before reading anyone's calendar: every car,
    // undated, and the reason.
    const now = new Date()
    const { start, end, startTime, endTime } = data
    const problem = searchProblem(start, startTime, end, endTime, now)
    if (problem) return { free: await listedCarsByPrice(supabase), booked: [], problem }

    // Through loadUnavailabilityByCar and the calendar's map, the same
    // way getFeaturedCars does. This used to call the get_available_cars
    // SQL function as the visitor, whose RLS hides other people's
    // bookings, admin blocks and Turo trips — so for every customer it
    // excluded nothing and listed every car as free.
    //
    // Two rounds, like getFeaturedCars: the cars, the viewer and (with both
    // times, when cards show a total) the pricing inputs together, then the
    // whole fleet's availability at once.
    const supabaseAdmin = getServiceRoleClient()
    const priced = Boolean(startTime && endTime)
    const [cars, viewerId, quoteInputs] = await Promise.all([
        listedCarsByPrice(supabase),
        supabase.auth.getUser().then(r => r.data.user?.id),
        priced ? loadQuoteInputs(supabaseAdmin, todayInBusinessTz(now)) : Promise.resolve(null),
    ])
    const unavailability = await loadUnavailabilityByCar(supabaseAdmin, cars.map(c => c.id), viewerId)
    const maps = cars.map(car => buildAvailabilityMap(toOccupiedSpans(unavailability.get(car.id) ?? [])))
    const isFree = maps.map(map => searchRangeIsBookable(start, startTime, end, endTime, map, now))
    const available = cars.filter((_, i) => isFree[i])
    const booked: BookedFleetCar[] = cars.flatMap((car, i) => {
        if (isFree[i]) return []
        const nextFree = nearestBookableTrip(start, startTime, end, endTime, maps[i]!, now)
        return [nextFree ? { ...car, nextFree } : car]
    })

    // With both times the trip is fully described, so each card can
    // show what its car page will quote for it (quoteCarPageTrips).
    // Dates alone can't be priced: the times decide the billable days.
    if (!startTime || !endTime || available.length === 0) return { free: available, booked, problem: null }
    const trip = { start, end, startTime, endTime }
    const quotes = quoteCarPageTrips(
        quoteInputs,
        available.map(car => ({ car, trip })),
        todayInBusinessTz(now),
    )
    const free = available.map(car => {
        const quote = quotes?.get(car.id)
        return quote ? { ...car, trip: { ...trip, ...quote } } : car
    })
    return { free, booked, problem: null }
}

// The cars free for a search, cheapest first. Dates no car could take have none.
export const getAvailableCars = createServerFn({ method: 'GET' })
    .inputValidator((input: FleetSearchInput) => input)
    .handler(async ({ data }) => {
        const result = await searchFleetCars(data)
        return result.problem ? [] : result.free
    })

// What /fleet shows: the free cars, then the taken ones, or, when the dates
// themselves can't be booked (in the past, under 24 hours, too late today),
// why not, with every car undated.
export const searchFleet = createServerFn({ method: 'GET' })
    .inputValidator((input: FleetSearchInput) => input)
    .handler(async ({ data }): Promise<FleetSearchResult> => searchFleetCars(data))

// The Turo sync lives in turo-sync.server.ts
export const syncTuroBookings = createServerFn({ method: 'POST' })
    .handler(async () => {
        await requireAdmin()
        // A manual run is the catch-up, so it searches the longer window. Service
        // role, like the cron route: the overlap alerts it records have no
        // policies, so an admin's own session can't write them.
        return runTuroSync(getServiceRoleClient(), TURO_SYNC_CATCHUP_LOOKBACK_DAYS)
    })

// The cars a swapped Turo trip could be on, with what each would clash with.
export const getTuroSwapOptions = createServerFn({ method: 'GET' })
    .inputValidator((turoBookingId: string) => turoBookingId)
    .handler(async ({ data: turoBookingId }) => {
        await requireAdmin()
        return turoSwapOptions(getServiceRoleClient(), turoBookingId)
    })

// Dev server only: acts as if Turo had just emailed "X accepted your vehicle
// swap request" for this trip, through the same code the sync runs. The trip
// is flagged, the IMPORTANT email goes to the owners, and the "which car?"
// dialog opens on the calendar and the Booked tab. Picking the trip's current
// car settles it with nothing moved. Refused in a production build
// (import.meta.env.DEV is compiled to false), because the live database is
// shared with the laptop and a preview there would email the owners about a
// swap that never happened.
export const previewTuroSwap = createServerFn({ method: 'POST' })
    .inputValidator((turoBookingId: string) => turoBookingId)
    .handler(async ({ data: turoBookingId }) => {
        if (!import.meta.env.DEV) throw new Error('Swap previews only run on the dev server.')
        await requireAdmin()
        const supabase = getServiceRoleClient()

        const { data: trip, error } = await supabase
            .from('turo_bookings').select('turo_trip_id').eq('id', turoBookingId).maybeSingle()
        if (error) throw new Error(error.message)
        if (!trip) throw new Error('That Turo trip is no longer on the calendar.')
        if (!trip.turo_trip_id) throw new Error('That Turo trip has no reservation id, so Turo could never email a swap for it.')

        const { data: cars } = await supabase.from('cars').select('id, year, make, model, license_plate')
        return flagTuroSwap(
            supabase,
            { turoTripId: trip.turo_trip_id, acceptedAt: new Date().toISOString() },
            new Map((cars ?? []).map(car => [car.id, car])),
        )
    })

// An owner saying which car a swapped Turo trip is on now.
export const assignTuroTripCar = createServerFn({ method: 'POST' })
    .inputValidator((input: { turoBookingId: string; carId: number }) => {
        if (typeof input?.turoBookingId !== 'string' || !Number.isInteger(input?.carId)) {
            throw new Error('A Turo trip and a car are required')
        }
        return { turoBookingId: input.turoBookingId, carId: input.carId }
    })
    .handler(async ({ data }) => {
        await requireAdmin()
        return assignTuroTripCarOnServer(getServiceRoleClient(), data)
    })

export const inspectTuroEmail = createServerFn({ method: 'GET' })
    .inputValidator((messageId: string) => messageId)
    .handler(async ({ data: messageId }) => {
        // Admin-only. This had no check at all until 2026-10-07: anyone, signed
        // in or not, could read any message in the business inbox by id. The
        // only caller is a commented-out debugging panel on /admin/trips/booked,
        // but a server function is callable directly whether or not a page uses it.
        await requireAdmin()

        const { GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN } = process.env
        if (!GMAIL_CLIENT_ID || !GMAIL_CLIENT_SECRET || !GMAIL_REFRESH_TOKEN) {
            throw new Error(
                'Missing Gmail envs: ' +
                (!GMAIL_CLIENT_ID ? 'GMAIL_CLIENT_ID ' : '') +
                (!GMAIL_CLIENT_SECRET ? 'GMAIL_CLIENT_SECRET ' : '') +
                (!GMAIL_REFRESH_TOKEN ? 'GMAIL_REFRESH_TOKEN ' : '')
            )
        }

        const oauth2Client = new googleAuth.OAuth2(GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET)
        oauth2Client.setCredentials({ refresh_token: GMAIL_REFRESH_TOKEN })
        const gmail = gmailApi({ version: 'v1', auth: oauth2Client })

        try {
            const message = await gmail.users.messages.get({ userId: 'me', id: messageId, format: 'full' })

            function decodeBody(data?: string | null): string | null {
                if (!data) return null
                // Gmail uses base64url. Normalize to base64 for Node.
                const normalized = data.replace(/-/g, '+').replace(/_/g, '/')
                try {
                    return Buffer.from(normalized, 'base64').toString('utf-8')
                } catch (e) {
                    console.warn('Failed to decode body for message', messageId, e)
                    return null
                }
            }

            function findPlainText(payload: any): string | null {
                if (!payload) return null
                if (payload.mimeType === 'text/plain' && payload.body?.data) {
                    return decodeBody(payload.body.data)
                }
                if (payload.parts) {
                    for (const part of payload.parts) {
                        const result = findPlainText(part)
                        if (result) return result
                    }
                }
                return null
            }

            const subject = message.data.payload?.headers?.find(h => h.name === 'Subject')?.value
            const plainText = findPlainText(message.data.payload)

            return {
                subject,
                snippet: message.data.snippet,
                plainText: plainText?.slice(0, 3000) ?? null,
            }
        } catch (e: any) {
            console.error('inspectTuroEmail error:', e?.response?.data || e?.message || e)
            const err = e?.response?.data?.error || e?.message || 'Unknown Gmail error'
            const desc = e?.response?.data?.error_description
            throw new Error(desc ? `${err}: ${desc}` : err)
        }
    })

// ---- Trip media -------------------------------------------------------------------------

export const TRIP_MEDIA_BUCKET = 'trip-media'

// Guests can't upload trip photos for now (2026-10-20): the owners found it
// unnecessary, and the photos that matter are the ones we take. Guests still
// see ours on their trip. Flip this to bring guest uploads back; the photos
// page, both upload functions below, and the guest copy (trip page, terms,
// privacy policy) all key off it or say so.
export const GUEST_TRIP_MEDIA_UPLOADS_ENABLED = false

// Thrown server-side too, because the upload functions are callable directly.
function assertCanUploadTripMedia(access: { isAdmin: boolean }) {
    if (!access.isAdmin && !GUEST_TRIP_MEDIA_UPLOADS_ENABLED) {
        throw new Error('Only Bluefin can add trip photos')
    }
}

// Signed read URLs are handed to the browser and used for the life of a page
// view. An hour outlasts any realistic session on the photos page.
const TRIP_MEDIA_URL_TTL_SECONDS = 60 * 60

type TripMediaKind = 'photo' | 'video'

// getServiceRoleClient and assertBookingAccess live in src/lib/access.server.ts,
// shared with the payment server functions in src/lib/payments.ts.

// Editing or removing one item is narrower than reading the set: booking access
// alone would let a renter delete the host's photos of the damage they caused.
// Admins act on anything; everyone else only on what they uploaded.
async function assertMediaOwnership(media: { booking_id: string; uploaded_by: string | null }) {
    const access = await assertBookingAccess(media.booking_id)

    if (!access.isAdmin && media.uploaded_by !== access.user.id) {
        throw new Error('Not authorized')
    }

    return access
}

// Turns stored rows into rows the browser can render, by signing every full-size
// and thumbnail path in a single round trip.
async function withSignedUrls(supabaseAdmin: ReturnType<typeof getServiceRoleClient>, rows: any[]) {
    if (rows.length === 0) return []

    const paths = rows.flatMap(row =>
        row.thumb_path ? [row.storage_path, row.thumb_path] : [row.storage_path]
    )

    const { data: signed, error } = await supabaseAdmin
        .storage
        .from(TRIP_MEDIA_BUCKET)
        .createSignedUrls(paths, TRIP_MEDIA_URL_TTL_SECONDS)

    if (error) throw new Error(error.message)

    // createSignedUrls returns results in request order, but each entry also
    // carries its path, so match on that rather than trusting the ordering.
    const urlByPath = new Map<string, string>()
    for (const entry of signed ?? []) {
        if (entry.path && entry.signedUrl) urlByPath.set(entry.path, entry.signedUrl)
    }

    return rows.map(row => ({
        ...row,
        url: urlByPath.get(row.storage_path) ?? null,
        // Items whose thumbnail could not be generated (HEIC, odd codecs) fall
        // back to the full-size URL so the tile still renders.
        thumbUrl: (row.thumb_path ? urlByPath.get(row.thumb_path) : null)
            ?? urlByPath.get(row.storage_path)
            ?? null,
    }))
}

export const getTripMedia = createServerFn({ method: 'GET' })
    .inputValidator((bookingId: string) => bookingId)
    .handler(async ({ data: bookingId }) => {
        const { supabaseAdmin } = await assertBookingAccess(bookingId)

        const { data, error } = await supabaseAdmin
            .from('trip_media')
            .select('*, profiles:uploaded_by(full_name)')
            .eq('booking_id', bookingId)
            .order('created_at', { ascending: true })

        if (error) throw new Error(error.message)
        return withSignedUrls(supabaseAdmin, data ?? [])
    })

// Step one of the upload: hand the browser a signed URL per file so the bytes
// go straight to storage. Server functions serialize their input as JSON, so a
// 100-photo batch (let alone a video) can never be routed through one.
export const createTripMediaUploadUrls = createServerFn({ method: 'POST' })
    .inputValidator((input: {
        bookingId: string
        files: { ext: string; withThumb: boolean }[]
    }) => input)
    .handler(async ({ data }) => {
        const access = await assertBookingAccess(data.bookingId)
        assertCanUploadTripMedia(access)
        const { supabaseAdmin } = access

        if (data.files.length === 0) return []
        if (data.files.length > 200) throw new Error('Too many files in one batch')

        return Promise.all(data.files.map(async file => {
            const id = crypto.randomUUID()
            // Extensions come from the browser; keep them to a safe shape so
            // they can't escape the booking's folder.
            const ext = file.ext.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5) || 'bin'
            const path = `bookings/${data.bookingId}/${id}.${ext}`
            const thumbPath = file.withThumb ? `bookings/${data.bookingId}/thumbs/${id}.jpg` : null

            const storage = supabaseAdmin.storage.from(TRIP_MEDIA_BUCKET)

            const [full, thumb] = await Promise.all([
                storage.createSignedUploadUrl(path, { upsert: true }),
                thumbPath
                    ? storage.createSignedUploadUrl(thumbPath, { upsert: true })
                    : Promise.resolve(null),
            ])

            if (full.error) throw new Error(full.error.message)
            if (thumb?.error) throw new Error(thumb.error.message)

            return {
                id,
                path,
                token: full.data.token,
                thumbPath,
                thumbToken: thumb?.data.token ?? null,
            }
        }))
    })

// Step two: the browser confirms the bytes landed, and only then does a row
// appear. A failed upload leaves an orphaned object rather than a broken tile.
export const recordTripMedia = createServerFn({ method: 'POST' })
    .inputValidator((input: {
        bookingId: string
        items: {
            id: string
            kind: TripMediaKind
            storagePath: string
            thumbPath: string | null
            mimeType: string
            sizeBytes: number
            width: number | null
            height: number | null
            durationSeconds: number | null
        }[]
    }) => input)
    .handler(async ({ data }) => {
        const access = await assertBookingAccess(data.bookingId)
        assertCanUploadTripMedia(access)
        const { user, supabaseAdmin } = access

        if (data.items.length === 0) return []

        const rows = data.items.map(item => {
            // Never trust a client-supplied path: rebuild it from the id so a
            // caller cannot write a row pointing at another booking's folder.
            const expectedPrefix = `bookings/${data.bookingId}/`
            // `..` too: "bookings/<this>/../<other>/x.jpg" passes the prefix test.
            if (!item.storagePath.startsWith(expectedPrefix) || item.storagePath.includes('..')) {
                throw new Error('Invalid storage path')
            }
            if (item.thumbPath && (!item.thumbPath.startsWith(expectedPrefix) || item.thumbPath.includes('..'))) {
                throw new Error('Invalid thumbnail path')
            }

            return {
                id: item.id,
                booking_id: data.bookingId,
                kind: item.kind,
                storage_path: item.storagePath,
                thumb_path: item.thumbPath,
                mime_type: item.mimeType,
                size_bytes: item.sizeBytes,
                width: item.width,
                height: item.height,
                duration_seconds: item.durationSeconds,
                uploaded_by: user.id,
            }
        })

        const { data: inserted, error } = await supabaseAdmin
            .from('trip_media')
            .insert(rows)
            .select('*, profiles:uploaded_by(full_name)')

        if (error) throw new Error(error.message)
        return withSignedUrls(supabaseAdmin, inserted ?? [])
    })

export const updateTripMediaCaption = createServerFn({ method: 'POST' })
    .inputValidator((input: { mediaId: string; caption: string }) => input)
    .handler(async ({ data }) => {
        const supabaseAdmin = getServiceRoleClient()

        const { data: media, error: findErr } = await supabaseAdmin
            .from('trip_media')
            .select('booking_id, uploaded_by')
            .eq('id', data.mediaId)
            .single()

        if (findErr || !media) throw new Error('Photo not found')
        await assertMediaOwnership(media)

        const caption = data.caption.trim().slice(0, 200)

        const { error } = await supabaseAdmin
            .from('trip_media')
            .update({ caption: caption || null })
            .eq('id', data.mediaId)

        if (error) throw new Error(error.message)
        return { caption: caption || null }
    })

export const deleteTripMedia = createServerFn({ method: 'POST' })
    .inputValidator((mediaId: string) => mediaId)
    .handler(async ({ data: mediaId }) => {
        const supabaseAdmin = getServiceRoleClient()

        const { data: media, error: findErr } = await supabaseAdmin
            .from('trip_media')
            .select('booking_id, storage_path, thumb_path, uploaded_by')
            .eq('id', mediaId)
            .single()

        if (findErr || !media) throw new Error('Photo not found')
        await assertMediaOwnership(media)

        const paths = [media.storage_path, media.thumb_path].filter(Boolean) as string[]
        const { error: removeErr } = await supabaseAdmin
            .storage
            .from(TRIP_MEDIA_BUCKET)
            .remove(paths)

        // A missing object should not strand the row — drop the row either way,
        // but surface anything else that went wrong.
        if (removeErr && !/not found/i.test(removeErr.message)) {
            throw new Error(removeErr.message)
        }

        const { error } = await supabaseAdmin.from('trip_media').delete().eq('id', mediaId)
        if (error) throw new Error(error.message)

        return { deleted: mediaId }
    })

// ---- Ratings & reviews ------------------------------------------------------------------
//
// A review hangs off a completed booking. The client only ever names the
// booking; car_id and user_id are copied off the row server-side, so a guest
// can't attach a review to a car they didn't rent. Every write goes through the
// service-role client after the checks below — the table has no write policies
// (supabase/migrations/20260918120000_reviews.sql).

// What the public pages read. user_id and booking_id stay server-side: they're
// needed to work out `is_mine`, not to render anything.
const PUBLIC_REVIEW_COLUMNS =
    'id, car_id, rating, body, reviewer_name, source, created_at, edited_at, cars(id, year, make, model)'

type ReviewInput = { rating: number; body: string }

function cleanReviewInput(input: ReviewInput): ReviewInput {
    if (!isValidRating(input.rating)) throw new Error('Choose a rating from 1 to 5 stars')
    const checked = validateReviewBody(input.body ?? '')
    if (!checked.ok) throw new Error(checked.error)
    return { rating: input.rating, body: checked.body }
}

// Every visible review, newest first — all of them for /reviews, or one car's
// for its fleet page. Public: logged-out visitors read these too.
export const getReviews = createServerFn({ method: 'GET' })
    .inputValidator((input: { carId?: number } | undefined) => input ?? {})
    .handler(async ({ data }) => {
        const supabase = getSupabaseServerClient()
        const { data: auth } = await supabase.auth.getUser()
        const viewerId = auth.user?.id ?? null

        let query = getServiceRoleClient()
            .from('reviews')
            .select(`${PUBLIC_REVIEW_COLUMNS}, user_id`)
            .is('removed_at', null)
            .order('created_at', { ascending: false })

        if (data.carId !== undefined) query = query.eq('car_id', data.carId)

        const { data: rows, error } = await query
        if (error) throw new Error(error.message)

        return (rows ?? []).map(({ user_id, ...review }) => ({
            ...review,
            is_mine: viewerId !== null && user_id === viewerId,
        })) as unknown as PublicReview[]
    })

// The caller's completed trips that don't have a review yet — what "Write a
// review" offers. A trip whose review an admin removed stays excluded: the row
// still exists, and the unique booking_id would refuse a second one anyway.
export const getReviewableTrips = createServerFn({ method: 'GET' })
    .handler(async () => {
        const supabase = getSupabaseServerClient()
        const { data: auth } = await supabase.auth.getUser()
        if (!auth.user) return [] as ReviewableTrip[]

        const supabaseAdmin = getServiceRoleClient()
        const { data: bookings, error } = await supabaseAdmin
            .from('bookings')
            .select('id, start_time, end_time, cars(id, year, make, model)')
            .eq('user_id', auth.user.id)
            .eq('status', 'completed')
            .order('end_time', { ascending: false })

        if (error) throw new Error(error.message)
        if (!bookings?.length) return [] as ReviewableTrip[]

        const { data: reviewed, error: reviewErr } = await supabaseAdmin
            .from('reviews')
            .select('booking_id')
            .in('booking_id', bookings.map((b) => b.id))

        if (reviewErr) throw new Error(reviewErr.message)
        const taken = new Set((reviewed ?? []).map((r) => r.booking_id))

        return bookings.filter((b) => !taken.has(b.id)) as unknown as ReviewableTrip[]
    })

// The review on one booking, for the trip page. Same access rule as the rest of
// that page: the renter or an admin.
export const getBookingReview = createServerFn({ method: 'GET' })
    .inputValidator((bookingId: string) => bookingId)
    .handler(async ({ data: bookingId }) => {
        const { user, supabaseAdmin } = await assertBookingAccess(bookingId)

        const { data, error } = await supabaseAdmin
            .from('reviews')
            .select(`${PUBLIC_REVIEW_COLUMNS}, user_id, removed_at`)
            .eq('booking_id', bookingId)
            .maybeSingle()

        if (error) throw new Error(error.message)
        if (!data) return null

        const { user_id, removed_at, ...review } = data
        return {
            ...review,
            is_mine: user_id === user.id,
            removed: removed_at !== null,
        } as unknown as PublicReview & { removed: boolean }
    })

export const createReview = createServerFn({ method: 'POST' })
    .inputValidator((input: ReviewInput & { bookingId: string }) => input)
    .handler(async ({ data }) => {
        const { user, supabase } = await requireUser()
        const { rating, body } = cleanReviewInput(data)

        const supabaseAdmin = getServiceRoleClient()
        await assertNotBlocked(supabaseAdmin, user.id)
        const { data: booking } = await supabaseAdmin
            .from('bookings')
            .select('id, car_id, user_id, status')
            .eq('id', data.bookingId)
            .maybeSingle()

        // One message for "not yours" and "doesn't exist", so this can't be used
        // to probe other people's booking ids.
        if (!booking || booking.user_id !== user.id) throw new Error('Trip not found')
        if (booking.status !== 'completed') {
            throw new Error('You can review a trip once it has been completed')
        }

        const { data: profile } = await supabase
            .from('profiles').select('full_name').eq('id', user.id).single()

        const { data: inserted, error } = await supabaseAdmin
            .from('reviews')
            .insert({
                booking_id: booking.id,
                car_id: booking.car_id,
                user_id: user.id,
                reviewer_name: firstName(profile?.full_name),
                rating,
                body,
                source: 'bluefin',
            })
            .select('id')
            .single()

        // The unique booking_id is the real guard against a second review; this
        // just turns its violation into a sentence.
        if (error?.code === '23505') throw new Error('You have already reviewed this trip')
        if (error) throw new Error(error.message)
        return { id: inserted.id }
    })

// Guests may edit their own review; the public pages then show "Edited".
export const updateReview = createServerFn({ method: 'POST' })
    .inputValidator((input: ReviewInput & { reviewId: string }) => input)
    .handler(async ({ data }) => {
        const { user } = await requireUser()
        const { rating, body } = cleanReviewInput(data)

        const { data: updated, error } = await getServiceRoleClient()
            .from('reviews')
            .update({ rating, body, edited_at: new Date().toISOString() })
            .eq('id', data.reviewId)
            .eq('user_id', user.id)
            .eq('source', 'bluefin')
            .is('removed_at', null)
            .select('id')

        if (error) throw new Error(error.message)
        if (!updated?.length) throw new Error('Review not found')
        return { id: data.reviewId }
    })

// A guest deleting their own review really deletes it, which frees the trip to
// be reviewed again. Contrast adminRemoveReview.
export const deleteMyReview = createServerFn({ method: 'POST' })
    .inputValidator((reviewId: string) => reviewId)
    .handler(async ({ data: reviewId }) => {
        const { user } = await requireUser()

        const { data: deleted, error } = await getServiceRoleClient()
            .from('reviews')
            .delete()
            .eq('id', reviewId)
            .eq('user_id', user.id)
            .is('removed_at', null)
            .select('id')

        if (error) throw new Error(error.message)
        if (!deleted?.length) throw new Error('Review not found')
        return { deleted: reviewId }
    })

// Everything the admin ratings page shows: visible reviews with the car's plate,
// the completed-trip count for the stats row, and the fleet for the import form.
export const getAdminReviews = createServerFn({ method: 'GET' })
    .handler(async () => {
        await requireAdmin()
        const supabaseAdmin = getServiceRoleClient()

        const [reviewsRes, tripsRes, carsRes] = await Promise.all([
            supabaseAdmin
                .from('reviews')
                .select('id, car_id, rating, body, reviewer_name, source, created_at, edited_at, booking_id, user_id, cars(id, year, make, model, license_plate)')
                .is('removed_at', null)
                .order('created_at', { ascending: false }),
            supabaseAdmin
                .from('bookings')
                .select('id', { count: 'exact', head: true })
                .eq('status', 'completed'),
            supabaseAdmin
                .from('cars')
                .select('id, year, make, model, license_plate, is_available')
                .order('is_available', { ascending: false })
                .order('make')
                .order('model'),
        ])

        if (reviewsRes.error) throw new Error(reviewsRes.error.message)
        if (tripsRes.error) throw new Error(tripsRes.error.message)
        if (carsRes.error) throw new Error(carsRes.error.message)

        return {
            reviews: (reviewsRes.data ?? []) as unknown as AdminReview[],
            completedTrips: tripsRes.count ?? 0,
            cars: carsRes.data ?? [],
        }
    })

// Admin removal hides the review but keeps the row, so the booking stays
// reviewed and the same review can't simply be posted again.
export const adminRemoveReview = createServerFn({ method: 'POST' })
    .inputValidator((reviewId: string) => reviewId)
    .handler(async ({ data: reviewId }) => {
        await requireAdmin()

        const { data: removed, error } = await getServiceRoleClient()
            .from('reviews')
            .update({ removed_at: new Date().toISOString() })
            .eq('id', reviewId)
            .is('removed_at', null)
            .select('id')

        if (error) throw new Error(error.message)
        if (!removed?.length) throw new Error('Review not found or already removed')
        return { removed: reviewId }
    })

// Hand-entered reviews carried over from Turo. They have no booking or user on
// this site, which the table's check constraint allows only for source 'turo'.
export const adminImportReview = createServerFn({ method: 'POST' })
    .inputValidator((input: ReviewInput & { carId: number; reviewerName: string; reviewedOn: string }) => input)
    .handler(async ({ data }) => {
        await requireAdmin()
        const { rating, body } = cleanReviewInput(data)

        const reviewerName = data.reviewerName.trim().slice(0, REVIEWER_NAME_MAX)
        if (!reviewerName) throw new Error('Enter the renter’s name')
        if (!/^\d{4}-\d{2}-\d{2}$/.test(data.reviewedOn)) throw new Error('Enter the review date')

        const { data: inserted, error } = await getServiceRoleClient()
            .from('reviews')
            .insert({
                car_id: data.carId,
                reviewer_name: reviewerName,
                rating,
                body,
                source: 'turo',
                // Noon business time, so the stored instant can't slide onto a
                // neighbouring day whichever zone it's later rendered in.
                created_at: `${data.reviewedOn}T12:00:00-05:00`,
            })
            .select('id')
            .single()

        if (error) throw new Error(error.message)
        return { id: inserted.id }
    })
// ── Additional drivers ───────────────────────────────────────────────────────
//
// A second person allowed to drive on a booking. The renter adds them (name,
// email, date of birth); the driver is emailed an invite, signs in or creates an
// account, and verifies their own licence through Stripe Identity
// (src/lib/driver-invites.server.ts). Until they're verified they may not
// drive. The licence is still checked in person at pickup.
//
// Each function does its own access check rather than leaning on the route, the
// same rule every other privileged function here follows: server functions are
// callable directly.

export const getAdditionalDrivers = createServerFn({ method: 'GET' })
    .inputValidator((bookingId: string) => bookingId)
    .handler(async ({ data: bookingId }): Promise<TripDriver[]> => {
        const { supabaseAdmin } = await assertBookingAccess(bookingId)

        const [{ data, error }, { data: booking, error: bookingErr }] = await Promise.all([
            supabaseAdmin
                .from('booking_additional_drivers')
                .select(`${DRIVER_COLUMNS}, user_id`)
                .eq('booking_id', bookingId)
                .order('created_at', { ascending: true }),
            supabaseAdmin.from('bookings').select('start_time').eq('id', bookingId).single(),
        ])

        if (error) throw new Error(error.message)
        if (bookingErr || !booking) throw new Error('Booking not found')
        return withDriverStatuses(supabaseAdmin, data ?? [], booking.start_time)
    })

export const addAdditionalDriver = createServerFn({ method: 'POST' })
    .inputValidator((input: {
        bookingId: string
        fullName: string
        email: string
        dateOfBirth: string
    }) => input)
    .handler(async ({ data }) => {
        const { user, isAdmin, supabaseAdmin } = await assertBookingAccess(data.bookingId)

        const { data: booking, error: readErr } = await supabaseAdmin
            .from('bookings')
            .select('status, start_time')
            .eq('id', data.bookingId)
            .single()

        if (readErr || !booking) throw new Error('Booking not found')

        // Only on a trip that is actually happening. Adding a driver to an
        // unpaid hold or a canceled trip means nothing, and would leave rows
        // behind describing people on trips that never ran.
        if (booking.status !== 'confirmed') {
            throw new Error('Drivers can only be added to a confirmed trip.')
        }

        // Once the car has been handed over, who is on the trip is settled in
        // person. An admin can still correct the record afterwards.
        if (!isAdmin && new Date(booking.start_time) <= new Date()) {
            throw new Error('Drivers must be added before the trip starts.')
        }

        const validation = validateDriver({
            fullName: data.fullName,
            email: data.email,
            dateOfBirth: data.dateOfBirth,
        }, booking.start_time)
        if (!validation.ok) throw new Error(validation.error)

        // Counted rather than enforced by the database, so the guest gets a
        // sentence explaining the limit instead of a constraint violation.
        const { count, error: countErr } = await supabaseAdmin
            .from('booking_additional_drivers')
            .select('id', { count: 'exact', head: true })
            .eq('booking_id', data.bookingId)

        if (countErr) throw new Error(countErr.message)
        if ((count ?? 0) >= MAX_ADDITIONAL_DRIVERS) {
            throw new Error(`You can add up to ${MAX_ADDITIONAL_DRIVERS} extra drivers to a trip.`)
        }

        const { data: inserted, error } = await supabaseAdmin
            .from('booking_additional_drivers')
            .insert({
                booking_id: data.bookingId,
                full_name: validation.value.fullName,
                email: validation.value.email,
                date_of_birth: validation.value.dateOfBirth,
                created_by: user.id,
            })
            .select(DRIVER_COLUMNS)
            .single()

        // 23505 is the unique index on (booking_id, lower(email)) — the same
        // person added twice, which is a message rather than a failure.
        if (error) {
            if ((error as any).code === '23505') {
                throw new Error('That driver has already been added to this trip.')
            }
            throw new Error(error.message)
        }

        // After the insert and never awaited for its success: the driver is on
        // the trip whether or not the email lands, and notifyAdminDriverAdded
        // swallows its own errors.
        await notifyAdminDriverAdded(supabaseAdmin, data.bookingId, validation.value)

        // The driver's invite. Like the owners' email, never fails the insert:
        // "Resend invite" on the trip page covers a send that didn't go.
        const inviteSent = await issueDriverInvite(supabaseAdmin, inserted.id)

        return { ...inserted, status: 'invited' as const, inviteSent }
    })

// The renter (or an owner) sends the driver a fresh invite. The old link stops
// working, because the token rotates.
export const resendDriverInvite = createServerFn({ method: 'POST' })
    .inputValidator((input: { driverId: string }) => input)
    .handler(async ({ data }) => {
        const supabaseAdmin = getServiceRoleClient()

        // Read the row first to find its booking, then authorize against that,
        // for the same reason as removeAdditionalDriver.
        const { data: driver, error: readErr } = await supabaseAdmin
            .from('booking_additional_drivers')
            .select('id, booking_id, user_id, invite_sent_at')
            .eq('id', data.driverId)
            .single()
        if (readErr || !driver) throw new Error('Driver not found')

        const { isAdmin } = await assertBookingAccess(driver.booking_id)

        const { data: booking } = await supabaseAdmin
            .from('bookings').select('status, start_time').eq('id', driver.booking_id).single()
        if (!booking || booking.status !== 'confirmed') throw new Error('Invites can only be sent for a confirmed trip.')
        if (!isAdmin && new Date(booking.start_time) <= new Date()) {
            throw new Error('Invites can only be sent before the trip starts.')
        }
        if (driver.user_id) throw new Error('This driver has already accepted their invite.')
        if (driver.invite_sent_at && Date.now() - new Date(driver.invite_sent_at).getTime() < INVITE_RESEND_COOLDOWN_MS) {
            throw new Error('An invite was just sent. Wait a minute before sending another.')
        }

        const sent = await issueDriverInvite(supabaseAdmin, driver.id)
        if (!sent) throw new Error("The invite couldn't be sent. Try again in a few minutes.")
        return { sent }
    })

// What the invite page shows the signed-in visitor holding the link.
export const getDriverInvite = createServerFn({ method: 'GET' })
    .inputValidator((token: string) => token)
    .handler(async ({ data: token }) => {
        const { user } = await requireUser()
        return loadDriverInvite(getServiceRoleClient(), token, user.id)
    })

export const acceptDriverInvite = createServerFn({ method: 'POST' })
    .inputValidator((input: { token: string }) => input)
    .handler(async ({ data }) => {
        const { user } = await requireUser()
        return acceptInvite(getServiceRoleClient(), data.token, user.id)
    })

export const removeAdditionalDriver = createServerFn({ method: 'POST' })
    .inputValidator((input: { driverId: string }) => input)
    .handler(async ({ data }) => {
        const supabaseAdmin = getServiceRoleClient()

        // Read the row first to find which booking it belongs to, then authorize
        // against that. Without this step, knowing a driver id would be enough
        // to delete a driver off somebody else's trip.
        const { data: driver, error: readErr } = await supabaseAdmin
            .from('booking_additional_drivers')
            .select('id, booking_id')
            .eq('id', data.driverId)
            .maybeSingle()

        if (readErr) throw new Error(readErr.message)
        // Already gone: a second press, or another tab, got there first. That's
        // the outcome asked for, so it isn't an error (it used to show
        // "Driver not found" in red after a removal that had worked). Says
        // nothing about any other trip: there's no row to describe.
        if (!driver) return { success: true }

        const { isAdmin } = await assertBookingAccess(driver.booking_id)

        const { data: booking } = await supabaseAdmin
            .from('bookings')
            .select('start_time')
            .eq('id', driver.booking_id)
            .single()

        if (!isAdmin && booking && new Date(booking.start_time) <= new Date()) {
            throw new Error('Drivers cannot be removed once the trip has started.')
        }

        const { error } = await supabaseAdmin
            .from('booking_additional_drivers')
            .delete()
            .eq('id', data.driverId)

        if (error) throw new Error(error.message)
        return { success: true }
    })

// ── Post-booking extras requests ─────────────────────────────────────────────
//
// A guest asking for extras on a trip they've already paid for. A request with a
// hold behind it: the saved card is held for each extra, an owner approves
// (captured) or declines (released). Each is its own ledger charge — no change
// to total_price and, the important one, no change to price_quote, so the
// refund arithmetic in cancellation-policy.ts keeps describing exactly what the
// checkout charged.
// ── booking_extras helpers ───────────────────────────────────────────────────
//
// booking_extras is "what does this trip have now"; bookings.price_quote is the
// frozen record of what was quoted and charged at booking. Refunds read the
// latter, pages read the former. See the migration for why they're separate.

export type TripExtraStatus = 'approved' | 'requested' | 'declined'

export type TripExtraRow = {
    id: string
    extra_id: string
    name: string
    billing: 'per-trip' | 'per-day'
    unit_price: number
    quantity: number
    amount: number
    source: 'checkout' | 'post-booking'
    status: TripExtraStatus
    charged: boolean
    /** The hold/charge behind a post-booking extra; null at checkout and for requests from before holds. */
    charge_id: string | null
    created_at: string
    decided_at: string | null
}

async function loadTripExtras(
    supabaseAdmin: ReturnType<typeof getServiceRoleClient>,
    bookingId: string,
): Promise<TripExtraRow[]> {
    const { data, error } = await supabaseAdmin
        .from('booking_extras')
        .select('id, extra_id, name, billing, unit_price, quantity, amount, source, status, charged, charge_id, created_at, decided_at')
        .eq('booking_id', bookingId)
        // Declined rows are history, not part of the trip. Kept in the table so
        // the answer is on record and the partial unique index lets the guest
        // ask again, but no page lists them.
        .neq('status', 'declined')
        .order('created_at', { ascending: true })

    if (error) throw new Error(error.message)
    // numeric comes back as a string from PostgREST depending on the driver.
    return (data ?? []).map(row => ({
        ...row,
        unit_price: Number(row.unit_price),
        amount: Number(row.amount),
    })) as TripExtraRow[]
}

/**
 * Mirrors the extras in a fresh or re-quoted booking into booking_extras.
 *
 * Delete-then-insert of the `checkout` rows only, because a pending booking can
 * be re-quoted any number of times before payment and the row set has to follow
 * the quote exactly. Post-booking rows are never touched — they describe a
 * different transaction and are not part of any quote.
 *
 * Best-effort: the booking and its PaymentIntent are already correct, and
 * price_quote remains the authority on what was charged. Failing a checkout
 * over a mirror table would be the tail wagging the dog.
 */
async function syncCheckoutExtras(
    supabaseAdmin: ReturnType<typeof getServiceRoleClient>,
    bookingId: string,
    extras: { id: string; name: string; billing: 'per-trip' | 'per-day'; unitPrice: number; quantity: number; amount: number }[],
): Promise<void> {
    try {
        await supabaseAdmin
            .from('booking_extras')
            .delete()
            .eq('booking_id', bookingId)
            .eq('source', 'checkout')

        if (extras.length === 0) return

        await supabaseAdmin.from('booking_extras').insert(extras.map(extra => ({
            booking_id: bookingId,
            extra_id: extra.id,
            name: extra.name,
            billing: extra.billing,
            unit_price: extra.unitPrice,
            quantity: extra.quantity,
            amount: extra.amount,
            source: 'checkout',
            charged: true,
        })))
    } catch (err: any) {
        console.error('[extras] could not sync checkout extras:', err?.message || err)
    }
}

export const requestTripExtras = createServerFn({ method: 'POST' })
    .inputValidator((input: {
        bookingId: string
        extraIds: string[]
        message?: string
    }) => input)
    .handler(async ({ data }) => {
        const { supabaseAdmin, user, isAdmin } = await assertBookingAccess(data.bookingId)
        // A guest asking for something new. An owner acting on the trip isn't.
        if (!isAdmin) await assertNotBlocked(supabaseAdmin, user.id)

        const { data: booking, error } = await supabaseAdmin
            .from('bookings')
            .select('status, start_time, price_quote')
            .eq('id', data.bookingId)
            .single()

        if (error || !booking) throw new Error('Booking not found')
        if (booking.status !== 'confirmed') {
            throw new Error('Extras can only be added to a confirmed trip.')
        }
        // Gated on start_time, not end_time. Extras are handed over at pickup
        // and settled there, so a request made mid-trip has no moment to be
        // fulfilled in — and unlimited mileage asked for after the driving is
        // done is a way to rewrite the mileage bill after the fact.
        if (new Date(booking.start_time) <= new Date()) {
            throw new Error('Extras have to be requested before the trip starts. Give us a call and we will sort it out.')
        }

        // Priced server-side even though nothing is charged, so the figure the
        // owners see is one this code produced rather than one the browser
        // asserted. Billable days come off the stored quote.
        const quote = storedQuote(booking)
        const billableDays = quote?.billableDays ?? 1

        // Checkout-only extras are refused outright, not merely hidden on the
        // form. Unlimited mileage is the one: it rewrites how the trip is
        // billed, so requesting it after the trip is priced is a way to erase a
        // mileage bill that is already coming.
        const checkoutOnly = new Set(checkoutOnlyExtraIds())
        if (data.extraIds.some(id => checkoutOnly.has(id))) {
            throw new Error('That extra can only be added when you book the trip.')
        }

        // Already on the trip or already asked for. Declined rows are excluded
        // by loadTripExtras, so a previous "no" doesn't block asking again.
        const existing = await loadTripExtras(supabaseAdmin, data.bookingId)
        const taken = new Set(existing.map(extra => extra.extra_id))
        const wanted = data.extraIds.filter(id => !taken.has(id))

        const { items } = resolveExtras(wanted, billableDays)

        if (items.length === 0) {
            throw new Error(
                data.extraIds.some(id => taken.has(id))
                    ? 'Those extras are already on this trip.'
                    : 'Choose at least one extra.',
            )
        }

        // Decided 2026-09-25: the card on file is HELD for each extra when it's
        // requested, charged when an owner approves, released if they decline
        // (ImportantFiles/charges-and-invoicing.md). One hold per extra,
        // because each is answered on its own and a hold captures only once.
        //
        // status 'requested': asked for, not yet on the trip. price_quote is
        // untouched — the checkout record never changes — and the charge, if
        // approved, is its own ledger row with its own receipt.
        //
        // A hold that the bank wants the guest to authenticate comes back as an
        // action for the page to run; one that's declined refuses that extra
        // outright rather than recording a request nobody can pay for.
        const requested: string[] = []
        const actions: { chargeId: string; clientSecret: string }[] = []
        const errors: string[] = []

        for (const item of items) {
            let attempt
            try {
                attempt = await holdExtraRequest(supabaseAdmin, {
                    bookingId: data.bookingId,
                    extra: item,
                    createdBy: user.id,
                })
            } catch (err: any) {
                // No card on the trip — nothing will hold, so stop here.
                throw new Error(err?.message || 'Could not hold your card for that extra.')
            }

            const held = attempt.charge.status === 'authorized'
            if (!held && !attempt.needsAction) {
                await settleExtraDecision(supabaseAdmin, attempt.charge.id, false)
                errors.push(`${item.name}: ${attempt.error ?? 'your card was declined'}`)
                continue
            }

            const { error: insertErr } = await supabaseAdmin
                .from('booking_extras')
                .insert({
                    booking_id: data.bookingId,
                    extra_id: item.id,
                    name: item.name,
                    billing: item.billing,
                    unit_price: item.unitPrice,
                    quantity: item.quantity,
                    amount: item.amount,
                    source: 'post-booking',
                    status: 'requested',
                    charged: false,
                    charge_id: attempt.charge.id,
                })

            if (insertErr) {
                // Already asked for (a second tab, a retry): let the new hold go.
                await settleExtraDecision(supabaseAdmin, attempt.charge.id, false)
                if ((insertErr as any).code === '23505') {
                    errors.push(`${item.name} is already on this trip.`)
                    continue
                }
                throw new Error(insertErr.message)
            }

            requested.push(item.name)
            if (attempt.needsAction && attempt.clientSecret) {
                actions.push({ chargeId: attempt.charge.id, clientSecret: attempt.clientSecret })
            }
        }

        if (requested.length === 0) throw new Error(errors[0] ?? 'Choose at least one extra.')

        const message = (data.message ?? '').trim().slice(0, MAX_EXTRAS_MESSAGE) || null

        // Best-effort: the request is recorded whether or not Gmail is
        // reachable, and the owners will see it on the reservation page either
        // way. Failing the call over a mail outage would tell the guest their
        // request didn't go through when it did.
        try {
            await sendExtrasRequestedEmail(
                supabaseAdmin,
                data.bookingId,
                items.filter(item => requested.includes(item.name)),
                message,
            )
        } catch (err: any) {
            console.error('[email] extras-requested notification failed:', err?.message || err)
        }

        return { requested: requested.length, actions, errors }
    })

/**
 * The owners answering an extras request.
 *
 * Admin-only and checked here rather than at the route: server functions are
 * callable directly, and this is the difference between a guest asking for
 * something and it being on their trip.
 */
export const decideTripExtra = createServerFn({ method: 'POST' })
    .inputValidator((input: { extraId: string; approve: boolean }) => input)
    .handler(async ({ data }) => {
        await requireAdmin()
        const supabaseAdmin = getServiceRoleClient()

        // Conditional on it still being 'requested', so a double-clicked button
        // or two open tabs can't flip an already-answered request back and
        // forth. Same claim pattern as cancelBooking.
        const { data: updated, error } = await supabaseAdmin
            .from('booking_extras')
            .update({
                status: data.approve ? 'approved' : 'declined',
                decided_at: new Date().toISOString(),
            })
            .eq('id', data.extraId)
            .eq('status', 'requested')
            .select('id, booking_id, name, status, charge_id')
            .maybeSingle()

        if (error) throw new Error(error.message)
        // Lost the race, or it was already answered. Not an error: the caller's
        // intent already holds.
        if (!updated) return { alreadyDecided: true }

        // The money follows the answer: approve captures the hold placed when the
        // guest asked, decline releases it. A request from before holds existed
        // has no charge and is settled in person, as it always was.
        if (updated.charge_id) {
            try {
                await settleExtraDecision(supabaseAdmin, updated.charge_id, data.approve)
            } catch (err: any) {
                // Put the request back: an approval that couldn't be charged
                // shouldn't leave the extra looking paid for.
                await supabaseAdmin
                    .from('booking_extras')
                    .update({ status: 'requested', decided_at: null })
                    .eq('id', updated.id)
                throw new Error(err?.message || 'Could not charge the hold for that extra.')
            }
        }

        return { alreadyDecided: false, status: updated.status }
    })

/**
 * An owner adding extras to a guest's trip because the guest asked (by text or
 * call). No request and no hold: each extra goes straight onto the trip and is
 * charged to the card on file, off-session. The reservation page warns the
 * owner before they confirm.
 *
 * Admin-only, checked here: server functions are callable directly. Checkout-
 * only extras (unlimited mileage) are refused for owners too, because they
 * rewrite how the trip is billed rather than adding something to it. Unlike a
 * guest's request this works once the trip has started, since an owner can
 * hand over a child seat or sell a prepaid tank mid-trip.
 */
export const addTripExtrasForGuest = createServerFn({ method: 'POST' })
    .inputValidator((input: { bookingId: string; extraIds: string[] }) => input)
    .handler(async ({ data }) => {
        const { user } = await requireAdmin()
        const supabaseAdmin = getServiceRoleClient()

        const { data: booking, error } = await supabaseAdmin
            .from('bookings')
            .select('status, price_quote')
            .eq('id', data.bookingId)
            .single()
        if (error || !booking) throw new Error('Booking not found')
        if (booking.status !== 'confirmed') {
            throw new Error('Extras can only be added to a confirmed trip.')
        }

        const checkoutOnly = new Set(checkoutOnlyExtraIds())
        if (data.extraIds.some(id => checkoutOnly.has(id))) {
            throw new Error('That extra can only be added at checkout.')
        }

        const existing = await loadTripExtras(supabaseAdmin, data.bookingId)
        const taken = new Set(existing.map(extra => extra.extra_id))
        const { items } = resolveExtras(
            data.extraIds.filter(id => !taken.has(id)),
            storedQuote(booking)?.billableDays ?? 1,
        )
        if (items.length === 0) {
            throw new Error(
                data.extraIds.some(id => taken.has(id))
                    ? 'Those extras are already on this trip.'
                    : 'Choose at least one extra.',
            )
        }

        const added: string[] = []
        const awaitingPayment: string[] = []
        const errors: string[] = []

        for (const item of items) {
            // The row goes in first, approved, so the one-per-trip index claims
            // the extra before any money moves: a double click or a second tab
            // gets a duplicate-key error here instead of a second charge.
            const { data: row, error: insertErr } = await supabaseAdmin
                .from('booking_extras')
                .insert({
                    booking_id: data.bookingId,
                    extra_id: item.id,
                    name: item.name,
                    billing: item.billing,
                    unit_price: item.unitPrice,
                    quantity: item.quantity,
                    amount: item.amount,
                    source: 'post-booking',
                    status: 'approved',
                    charged: false,
                    decided_at: new Date().toISOString(),
                })
                .select('id')
                .single()
            if (insertErr || !row) {
                if ((insertErr as any)?.code === '23505') {
                    errors.push(`${item.name} is already on this trip.`)
                    continue
                }
                throw new Error(insertErr?.message ?? 'Could not add that extra.')
            }

            // Takes it back off the trip when nothing was charged for it.
            // Declined rather than deleted, like any other "no", so it can be
            // added again.
            const withdraw = () => supabaseAdmin
                .from('booking_extras')
                .update({ status: 'declined' })
                .eq('id', row.id)

            let attempt
            try {
                attempt = await chargeExtraForGuest(supabaseAdmin, {
                    bookingId: data.bookingId,
                    extra: item,
                    createdBy: user.id,
                    onCharge: async (chargeId) => {
                        await supabaseAdmin.from('booking_extras').update({ charge_id: chargeId }).eq('id', row.id)
                    },
                })
            } catch (err: any) {
                await withdraw()
                throw new Error(err?.message || 'Could not charge for that extra.')
            }

            if (attempt.charge.status === 'failed' || attempt.charge.status === 'canceled') {
                await withdraw()
                errors.push(`${item.name}: ${attempt.error ?? 'the card could not be charged'}`)
            } else if (attempt.charge.status === 'requires_payment') {
                // Declined off-session: the guest has been emailed a pay link,
                // and the extra stays on the trip until they pay it.
                awaitingPayment.push(item.name)
            } else {
                added.push(item.name)
            }
        }

        return { added, awaitingPayment, errors }
    })

/**
 * The cars a trip could be swapped onto: listed, and free for the whole trip.
 * Admin-only, checked here — server functions are callable directly. The rules
 * are in vehicle-swap.server.ts.
 */
export const getSwapCandidates = createServerFn({ method: 'GET' })
    .inputValidator((bookingId: string) => bookingId)
    .handler(async ({ data: bookingId }) => {
        await requireAdmin()
        return findSwapCandidates(getServiceRoleClient(), bookingId)
    })

/** Moves a trip that hasn't started onto another car and emails the guest why. */
export const swapBookingVehicle = createServerFn({ method: 'POST' })
    .inputValidator((input: { bookingId: string; toCarId: number; reason: string }) => input)
    .handler(async ({ data }) => {
        const { user } = await requireAdmin()
        return performVehicleSwap(getServiceRoleClient(), {
            bookingId: data.bookingId,
            toCarId: Number(data.toCarId),
            reason: String(data.reason ?? ''),
            adminId: user.id,
        })
    })

/** Every extra currently on a trip, checkout and post-booking alike. */
export const getTripExtras = createServerFn({ method: 'GET' })
    .inputValidator((bookingId: string) => bookingId)
    .handler(async ({ data: bookingId }) => {
        const { supabaseAdmin } = await assertBookingAccess(bookingId)
        return loadTripExtras(supabaseAdmin, bookingId)
    })

/**
 * The car's current lockbox code for one booking.
 *
 * Its own function rather than a field on getBookingById, because that one is
 * also the loader for the photos page and shouldn't be shipping door codes to
 * render a photo grid. Guarded by assertBookingAccess like everything else
 * here, then read with the service-role client — car_secrets is granted to no
 * client role at all.
 *
 * Null once the trip has ended, matching getTripForGuest: the code opens a real
 * car, and there is no reason to keep serving it for a trip that is over.
 *
 * The admin reservation page is the intended caller, but a guest can call a
 * server function directly — so a guest gets the same deposit-gated answer as
 * on their trip page (src/lib/lockbox.server.ts), never the raw code.
 */
export const getTripLockboxCode = createServerFn({ method: 'GET' })
    .inputValidator((bookingId: string) => bookingId)
    .handler(async ({ data: bookingId }) => {
        const { supabaseAdmin, isAdmin } = await assertBookingAccess(bookingId)

        const { data: booking } = await supabaseAdmin
            .from('bookings')
            .select('id, car_id, status, start_time, end_time, deposit_waived_at')
            .eq('id', bookingId)
            .single()

        if (!booking) return null
        if (!isAdmin) return guestLockboxCode(supabaseAdmin, booking)
        if (booking.status !== 'confirmed') return null
        if (new Date(booking.end_time) <= new Date()) return null

        return lockboxCodeForCar(supabaseAdmin, booking.car_id)
    })
