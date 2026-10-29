import {createFileRoute, Link, notFound, redirect, useNavigate} from "@tanstack/react-router"
import { getCarById } from "@/lib/db.ts";
import { useCallback, useEffect, useRef, useMemo, useState } from "react";
import { z } from "zod";
import { Users, Fuel, Gauge, ThumbsUp, Settings2, ChevronDown, Star, Images, CarFront, Plane, MapPinned } from "lucide-react";
import { getBookedDates, getCarPriceOverrides, getReviews } from "@/lib/db.ts";
import { formatAverage, summarizeRatings } from "@/lib/reviews.ts";
import { RatingSummary } from "@/components/reviews/RatingSummary.tsx";
import { ReviewList } from "@/components/reviews/ReviewList.tsx";
import { carMainImageUrl, carPhotoUrl } from "@/lib/car-images.ts";
import { CarPhoto } from "@/components/CarPhoto.tsx";
import {
    addDays,
    buildOverrideMap,
    calculateTripPrice,
    dateKeyToLocalDate,
    getTripDurationMinutes,
    timeToMinutes,
    toDateKey,
    todayInBusinessTz,
    type PriceOverrides,
} from "@/lib/pricing.ts";
import { formatDateKey, formatMinutesOfDay } from "@/lib/dates.ts";
import {
    BUSINESS_CLOSE_MINUTES,
    BUSINESS_OPEN_MINUTES,
    MIN_LEAD_TIME_HOURS,
    SLOT_MINUTES,
    UNLISTED_CAR_MESSAGE,
    buildAvailabilityMap,
    dayWindow,
    earliestStartMinutesFor,
    earliestStartMinutesToday,
    findTripConflict,
    isBusinessSlot,
    latestEndMinutesFor,
    toOccupiedSpans,
    type AvailabilityMap,
    type DateSpan,
    type TripConflict,
} from "@/lib/availability.ts";
import { TripCalendar } from "@/components/TripCalendar.tsx";
import { PriceBreakdown } from "@/components/PriceBreakdown.tsx";
import { PhotoGallery } from "@/components/PhotoGallery.tsx";
import { PickupLocationPicker } from "@/components/PickupLocationPicker.tsx";
import { FieldAlert } from "@/components/FieldAlert.tsx";
import { shorterTripHint } from "@/lib/trip-length-hint.ts";
import { DEFAULT_PICKUP, findPickupLocation, resolvePickup, type PickupSelection } from "@/lib/pickup.ts";
import { pickupPreview } from "@/lib/trip-messages.ts";
import { DEFAULT_BOOKING_RATE } from "@/lib/booking-rate.ts";
import {
    MILES_INCLUDED_PER_DAY,
    distanceFeeForTrip,
    formatMiles,
    maxDistanceFee,
    milesIncluded,
} from "@/lib/distance.ts";
import { carSlug, parseCarIdFromSlug } from "@/lib/slug.ts";
import { absoluteUrl } from "@/lib/site.ts";
import { CONTACT_PHONE, CONTACT_SMS_HREF, DEFAULT_OG_IMAGE, HOSTS } from "@/lib/business.ts";
import { getPricingRules } from "@/lib/pricing-rules.ts";

// Optional because most visitors arrive without dates. `.catch(undefined)` so a
// hand-mangled URL renders an empty picker instead of an error boundary.
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/
// Times are optional in the search bar; only an exact slot within opening
// hours gets through.
const slotParam = z.string().refine(isBusinessSlot).optional().catch(undefined)
const carSearchSchema = z.object({
    start: z.string().regex(DATE_KEY).optional().catch(undefined),
    end: z.string().regex(DATE_KEY).optional().catch(undefined),
    startTime: slotParam,
    endTime: slotParam,
})

export const Route = createFileRoute("/fleet/$carSlug")({
    validateSearch: carSearchSchema,
    loader: async ({ params }) => {
        const carId = parseCarIdFromSlug(params.carSlug)
        if (!carId) throw notFound()

        const car = await getCarById({ data: carId })

        // One car, one indexable URL. A bare id or a stale name still resolves,
        // then permanently redirects to the current spelling.
        const canonical = carSlug(car)
        if (params.carSlug !== canonical) {
            throw redirect({
                to: "/fleet/$carSlug",
                params: { carSlug: canonical },
                search: (prev) => prev,
                statusCode: 301,
            })
        }

        // pricingRules: the busy, slow and weekend multipliers every quote is
        // priced with, the same ones checkout and the server use.
        const [reviews, pricingRules] = await Promise.all([
            getReviews({ data: { carId: car.id } }),
            getPricingRules(),
        ])
        return { car, reviews, pricingRules }
    },

    // Meta tag generation to optimize SEO
    head: ({ loaderData }) => ({
        links: loaderData
            ? [{ rel: "canonical", href: absoluteUrl(`/fleet/${carSlug(loaderData.car)}`) }]
            : [],
        scripts: [
            {
                type: "application/ld+json",
                children: JSON.stringify({
                    "@context": "https://schema.org",
                    "@type": "Car",
                    "name": `${loaderData?.car.make} ${loaderData?.car.model} ${loaderData?.car.year}`,
                    "offers": {
                        "@type": "Offer",
                        "price": loaderData?.car.price_per_day,
                        "priceCurrency": "USD",
                        "availability": loaderData?.car.is_available === false
                            ? "https://schema.org/OutOfStock"
                            : "https://schema.org/InStock"
                    },
                    "vehicleTransmission": loaderData?.car.transmission,
                    "fuelType": loaderData?.car.fuel_type,
                    "seatingCapacity": loaderData?.car.num_seats,
                })
            }
        ],
        meta: [
            { title: `${loaderData?.car.make} ${loaderData?.car.model} ${loaderData?.car.year} rental in Saint Paul, MN | Bluefin Rentals` },
            { name: "description", content: `Rent this ${loaderData?.car.make} ${loaderData?.car.model} ${loaderData?.car.year} in Saint Paul. Featuring ${loaderData?.car.num_seats} seats, ${loaderData?.car.mpg} MPG.` },
            { property: "og:title", content: `${loaderData?.car.make} ${loaderData?.car.model} ${loaderData?.car.year} Rental - Bluefin Rentals` },
            { property: "og:description", content: `Rent a ${loaderData?.car.make} ${loaderData?.car.model} ${loaderData?.car.year} in Saint Paul, MN for $${loaderData?.car.price_per_day}/day.` },
            { property: "og:type", content: "website" },
            { property: "og:image", content: loaderData ? carMainImageUrl(loaderData.car.id) : DEFAULT_OG_IMAGE },
            // An unlisted car's page stays up for old links, but it shouldn't
            // be found in search while it can't be booked.
            ...(loaderData?.car.is_available === false ? [{ name: "robots", content: "noindex" }] : []),
        ],
    }),
    component: CarDetails,
})

type TimeOption = { value: string; label: string; disabled: boolean };

// Controlled open state, so the page can chain the two dropdowns: picking a
// start time opens the end one, the same hand-off the date calendars do.
function TimeDropdown({ value, onChange, options, isOpen, onOpenChange, note }: {
    value: string;
    onChange: (v: string) => void;
    options: TimeOption[];
    isOpen: boolean;
    onOpenChange: (open: boolean) => void;
    /** Why part of the day is greyed out, when another trip or the lead time
     *  is the reason. Opening hours need no note: the list starts and ends
     *  there. */
    note?: string | null;
}) {
    const ref = useRef<HTMLDivElement>(null);

    // `mousedown`, like TripCalendar: when the start dropdown opens this one
    // from its option's click, that mousedown is already over by the time the
    // listener attaches, so it doesn't immediately close again.
    useEffect(() => {
        if (!isOpen) return;
        function handleClick(e: MouseEvent) {
            if (ref.current && !ref.current.contains(e.target as Node)) {
                onOpenChange(false);
            }
        }
        function handleKey(e: KeyboardEvent) {
            if (e.key === "Escape") onOpenChange(false);
        }
        document.addEventListener("mousedown", handleClick);
        document.addEventListener("keydown", handleKey);
        return () => {
            document.removeEventListener("mousedown", handleClick);
            document.removeEventListener("keydown", handleKey);
        };
    }, [isOpen, onOpenChange]);

    const selected = options.find(o => o.value === value);

    const scrollRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const list = scrollRef.current;
        if (!isOpen || !list) return;

        // Find the selected button, or fall back to the first enabled one
        const selected = list.querySelector<HTMLElement>('[data-selected="true"]');
        const firstEnabled = list.querySelector<HTMLElement>('[data-disabled="false"]');
        const target = selected ?? firstEnabled;

        if (target) {
            list.scrollTop = target.offsetTop - (list.clientHeight - target.offsetHeight) / 2;
        }
    }, [isOpen]);

    return (
        <div ref={ref} className="relative flex-1">
            <button
                type="button"
                onClick={() => onOpenChange(!isOpen)}
                aria-expanded={isOpen}
                className="w-full flex items-center justify-between border border-line rounded-lg px-4 py-3 text-sm hover:border-ink-400 transition-colors cursor-pointer"
            >
                <span>{selected?.label ?? "Select Time"}</span>
                <ChevronDown size={14} className={`text-muted transition-transform duration-150 ${isOpen ? "rotate-180" : ""}`} />
            </button>

            {isOpen && (
                <div
                    ref={scrollRef}
                    className="absolute top-full left-0 right-0 mt-1 z-[120] bg-surface border border-line rounded-lg shadow-lg max-h-96 overflow-y-scroll time-dropdown-scroll"
                >
                    {/* Sticky, so the reason stays in view while the list is
                        scrolled to the first free slot. */}
                    {note && (
                        <p className="sticky top-0 z-10 bg-subtle border-b border-line px-3 py-2 text-xs text-muted">
                            {note}
                        </p>
                    )}
                    {options.map(opt => (
                        <button
                            key={opt.value}
                            type="button"
                            data-selected={opt.value === value ? "true" : "false"}
                            data-disabled={opt.disabled ? "true" : "false"}
                            // Native disabled takes an unavailable slot out of the
                            // tab order and announces it as unavailable; before,
                            // keyboard users tabbed through every dead slot.
                            disabled={opt.disabled}
                            aria-current={opt.value === value ? "true" : undefined}
                            onClick={() => {
                                // Close before onChange, so a caller that opens
                                // another dropdown in onChange isn't overridden.
                                if (!opt.disabled) { onOpenChange(false); onChange(opt.value); }
                            }}
                            className={[
                                // 44px tall below lg, for a thumb; desktop keeps
                                // the tighter list.
                                "w-full text-left px-3 py-3 lg:py-2 text-sm",
                                opt.disabled
                                    ? "text-ink-400 cursor-not-allowed"
                                    : opt.value === value
                                        ? "bg-subtle font-semibold cursor-pointer"
                                        : "hover:bg-subtle cursor-pointer"
                            ].join(" ")}
                        >
                            {opt.label}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}

// Goes through src/lib/dates.ts rather than `new Date(key)`: a 'YYYY-MM-DD'
// string parses as UTC midnight and renders as the previous day west of
// Greenwich.
const formatDayKey = (key: string) =>
    formatDateKey(key, { month: "short", day: "numeric" });

// "Aug 12, Aug 13 and 2 more days" — name the days that actually collide so the
// customer can see which end of their range to move, without listing thirty.
const unavailableMessage = (keys: string[]) => {
    const shown = keys.slice(0, 3).map(formatDayKey);
    const rest = keys.length - shown.length;
    const list =
        rest > 0
            ? `${shown.join(", ")} and ${rest} more day${rest > 1 ? "s" : ""}`
            : shown.length > 1
                ? `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`
                : shown[0];
    return `This car is already booked on ${list}. Please choose different dates.`;
};

// Every conflict names the fix, not just the problem. "Unavailable" sends a
// customer looking for another car; "the earliest you can start is 1:00 PM"
// sends them to the dropdown three inches away.
const conflictMessage = (conflict: TripConflict): string => {
    switch (conflict.kind) {
        case "lead-time":
            return conflict.earliestStart === null
                ? `Trips must start at least ${MIN_LEAD_TIME_HOURS} hours from now, so today is fully booked. Please choose a later date.`
                : `Trips must start at least ${MIN_LEAD_TIME_HOURS} hours from now. The earliest start today is ${formatMinutesOfDay(conflict.earliestStart)}.`;
        case "start-too-early":
            return `This car is returning from another trip on ${formatDayKey(conflict.dateKey)}. The earliest you can start that day is ${formatMinutesOfDay(conflict.earliestStart)}.`;
        case "end-too-late":
            return `Another trip starts on ${formatDayKey(conflict.dateKey)}, so this car must be back by ${formatMinutesOfDay(conflict.latestEnd)} that day.`;
        case "days-unavailable":
            return unavailableMessage(conflict.dateKeys);
    }
};

// Pinned locale: with dates prefilled from the URL these labels now render on
// the server too, and Node's default locale needn't match the browser's.
// "3:00 PM" that never wraps as "3:00 / PM" in the narrow time list's note.
const noBreakTime = (minutes: number) => formatMinutesOfDay(minutes).replace(" ", " ");

// "Tue, Nov 3": the weekday matters more to a renter than the year.
const formatTriggerDate = (d: Date) =>
    d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

function CarDetails() {
    const { car, reviews, pricingRules } = Route.useLoaderData()
    // The owners can unlist a car from the Vehicles page. Its page stays up for
    // old links, but the booking widget and the phone bar give way to a notice,
    // and checkout refuses it anyway (assertCarIsListed).
    const isListed = car.is_available !== false
    const reviewSummary = useMemo(() => summarizeRatings(reviews.map((r) => r.rating)), [reviews])
    // The rest of the page works in ids; the slug is only ever a URL concern.
    const carId = String(car.id)
    const search = Route.useSearch()
    const navigate = useNavigate()
    const [showGallery, setShowGallery] = useState(false);
    // "" until the customer picks one. These used to default to 10:00 AM and
    // 10:00 PM, which made it easy to check out on times nobody chose. A time
    // picked in the search bar arrives in the URL and counts as chosen; if this
    // car can't do it, the clearing effects below empty it once availability loads.
    const [startTime, setStartTime] = useState(() => search.startTime ?? "");
    const [endTime, setEndTime] = useState(() => search.endTime ?? "");
    // One selection, replacing the two independent checkboxes and free-text field
    // this widget used to carry. Those three could disagree — both boxes ticked,
    // or a box ticked *and* an address typed — and the conflict was resolved
    // invisibly by the ordering of a ternary chain in handleContinue. A single
    // discriminated union (src/lib/pickup.ts) makes that state impossible to
    // reach rather than merely unlikely.
    const [pickup, setPickup] = useState<PickupSelection>(DEFAULT_PICKUP);

    // Per-day free windows rather than a list of dead days — see
    // src/lib/availability.ts. This is what lets a trip start at 1pm on a day
    // another trip returned at 10am.
    const [availability, setAvailability] = useState<AvailabilityMap>(() => new Map());
    const [availabilityLoaded, setAvailabilityLoaded] = useState(false);

    // The 3-hour lead time is measured against a moving target, so `now` can't
    // be read once at render. Without this tick a widget left open on a phone
    // crosses the cutoff and keeps offering a slot the server will reject.
    const [now, setNow] = useState(() => new Date());
    useEffect(() => {
        const id = setInterval(() => setNow(new Date()), 60_000);
        return () => clearInterval(id);
    }, []);
    const [priceOverrides, setPriceOverrides] = useState<PriceOverrides>({});
    const [showPriceDetails, setShowPriceDetails] = useState(false);

    // Seeded from the search bar's dates via the URL. Lazy initialisers, not a
    // binding: once the widget is mounted the customer's own edits win, since
    // these are the very fields they're editing.
    const [startDate, setStartDate] = useState<Date | undefined>(
        () => dateKeyToLocalDate(search.start) ?? undefined,
    );
    const [endDate, setEndDate] = useState<Date | undefined>(
        () => dateKeyToLocalDate(search.end) ?? undefined,
    );
    const [isStartCalendarOpen, setIsStartCalendarOpen] = useState(false);
    const [isEndCalendarOpen, setIsEndCalendarOpen] = useState(false);
    const startTriggerRef = useRef<HTMLButtonElement>(null);
    const endTriggerRef = useRef<HTMLButtonElement>(null);

    // Calendar Functionality -------------------------------------------------------------------------------------------
    // Outside-click and Escape live inside TripCalendar, which is why there are
    // no listeners here. These only keep the two popovers mutually exclusive.
    const toggleStartCalendar = () => {
        setIsStartCalendarOpen(o => !o);
        setIsEndCalendarOpen(false);
    };
    const toggleEndCalendar = () => {
        setIsEndCalendarOpen(o => !o);
        setIsStartCalendarOpen(false);
    };

    const closeStartCalendar = useCallback(() => setIsStartCalendarOpen(false), []);
    const closeEndCalendar = useCallback(() => setIsEndCalendarOpen(false), []);

    const handleStartSelect = useCallback((date: Date) => {
        setStartDate(date);
        // A start after the current end invalidates that end, so it's cleared —
        // and a cleared or absent end is exactly the case where the customer
        // still owes us an end date, so we open that calendar for them. Merely
        // nudging the start of an already-valid range leaves it closed.
        const needsEnd = !endDate || date > endDate;
        if (endDate && date > endDate) setEndDate(undefined);
        setIsStartCalendarOpen(false);
        setIsEndCalendarOpen(needsEnd);
    }, [endDate]);

    const handleEndSelect = useCallback((date: Date) => {
        setEndDate(date);
        setIsEndCalendarOpen(false);
    }, []);

    // Which time dropdown is open, if either. One value rather than two flags,
    // so the two can never be open at once.
    const [openTime, setOpenTime] = useState<"start" | "end" | null>(null);

    // Closing only clears the flag if this dropdown still owns it — a close
    // that lands after the other dropdown opened mustn't shut that one.
    const setStartTimeOpen = useCallback(
        (open: boolean) => setOpenTime(cur => (open ? "start" : cur === "start" ? null : cur)),
        [],
    );
    const setEndTimeOpen = useCallback(
        (open: boolean) => setOpenTime(cur => (open ? "end" : cur === "end" ? null : cur)),
        [],
    );

    // Same hand-off as the calendars: choosing a start time opens the end one,
    // but only while the end time is still owed. Adjusting the start of a trip
    // that already has both leaves the end alone.
    const handleStartTimeSelect = useCallback((value: string) => {
        setStartTime(value);
        if (endTime === "") setOpenTime("end");
    }, [endTime]);

    // ------------------------------------------------------------------------------------------------------------------------

    // Business hours now come from src/lib/availability.ts, which is also where
    // the "earliest start today" math reads them — the two can't disagree about
    // when closing is, which matters because one greys out slots and the other
    // decides whether today is bookable at all.
    const baseTimeOptions = useMemo(() => {
        return Array.from({ length: (24 * 60) / SLOT_MINUTES }, (_, i) => {
            const totalMinutes = i * SLOT_MINUTES; // starts at midnight (0 min)
            const hour = Math.floor(totalMinutes / 60);
            const min = totalMinutes % 60;
            const minStr = min === 0 ? "00" : "30";
            const period = hour >= 12 ? "PM" : "AM";
            const displayHour = hour % 12 === 0 ? 12 : hour % 12;

            const outOfHours =
                totalMinutes < BUSINESS_OPEN_MINUTES || totalMinutes > BUSINESS_CLOSE_MINUTES;

            return {
                value: `${hour}:${minStr}`,
                label: `${displayHour}:${minStr} ${period}`,
                disabled: outOfHours,
            };
        });
    }, []);

    const isSameDay = useMemo(() => {
        if (!startDate || !endDate) return false;
        const f = startDate;
        const t = endDate;
        return (
            f.getFullYear() === t.getFullYear() &&
            f.getMonth() === t.getMonth() &&
            f.getDate() === t.getDate()
        );
    }, [startDate, endDate]);

    // The earliest a trip may begin on the chosen start day, and the latest it
    // may end on the chosen end day. Both fold together everything that
    // constrains that day: the turnaround buffer around neighbouring trips, and
    // — for today only — the 3-hour lead time.
    const earliestStart = useMemo(() => {
        if (!startDate) return BUSINESS_OPEN_MINUTES;
        return dayWindow(availability, toDateKey(startDate)).earliestStart;
    }, [startDate, availability]);

    const latestEnd = useMemo(() => {
        if (!endDate) return BUSINESS_CLOSE_MINUTES;
        return dayWindow(availability, toDateKey(endDate)).latestEnd;
    }, [endDate, availability]);

    // Null once the lead time pushes past closing, i.e. today is spent.
    const leadTimeFloor = useMemo(
        () => (startDate && toDateKey(startDate) === todayInBusinessTz(now)
            ? earliestStartMinutesToday(now)
            : null),
        [startDate, now],
    );

    // Start options: on same-day trips disable slots >= endTime; always disable
    // anything before the day's earliest start or before the lead-time floor.
    const startTimeOptions = useMemo(() => {
        const endMinutes = timeToMinutes(endTime);
        const floor = Math.max(earliestStart, leadTimeFloor ?? 0);
        const todayIsSpent = startDate != null
            && toDateKey(startDate) === todayInBusinessTz(now)
            && leadTimeFloor === null;

        return baseTimeOptions.map(t => {
            const minutes = timeToMinutes(t.value);
            return {
                ...t,
                disabled:
                    t.disabled
                    || todayIsSpent
                    || minutes < floor
                    // Guarded on endTime: an unchosen "" parses as midnight,
                    // which would disable every slot on a same-day trip.
                    || (isSameDay && endTime !== "" && minutes >= endMinutes),
            };
        });
    }, [isSameDay, endTime, baseTimeOptions, earliestStart, leadTimeFloor, startDate, now]);

    // Why the start list is partly greyed out: the short form of conflictMessage,
    // which says it in full if a blocked time is chosen anyway. Short because on
    // a phone the list is half the screen wide.
    const startTimeNote = useMemo(() => {
        if (!startDate) return null;
        const lead = leadTimeFloor ?? 0;
        if (lead > BUSINESS_OPEN_MINUTES && lead >= earliestStart) {
            return `Trips start at least ${MIN_LEAD_TIME_HOURS} hours ahead. Earliest today: ${noBreakTime(lead)}.`;
        }
        if (earliestStart > BUSINESS_OPEN_MINUTES && earliestStart <= BUSINESS_CLOSE_MINUTES) {
            return `Back from another trip that day. Earliest start: ${noBreakTime(earliestStart)}.`;
        }
        return null;
    }, [startDate, leadTimeFloor, earliestStart]);

    const endTimeNote = useMemo(() => {
        if (!endDate) return null;
        if (latestEnd < BUSINESS_CLOSE_MINUTES && latestEnd >= BUSINESS_OPEN_MINUTES) {
            return `Another trip starts that day. Back by ${noBreakTime(latestEnd)}.`;
        }
        return null;
    }, [endDate, latestEnd]);

    // End options: on same-day trips disable slots <= startTime; always disable
    // anything after the day's latest end.
    const endTimeOptions = useMemo(() => {
        const startMinutes = timeToMinutes(startTime);
        return baseTimeOptions.map(t => {
            const minutes = timeToMinutes(t.value);
            return {
                ...t,
                disabled:
                    t.disabled
                    || minutes > latestEnd
                    || (isSameDay && startTime !== "" && minutes <= startMinutes),
            };
        });
    }, [isSameDay, startTime, baseTimeOptions, latestEnd]);

    // Changing the date can strand a chosen time — pick 10:00 AM, then move the
    // start to a day whose first free slot is 1:00 PM. That time is now one the
    // dropdown renders as disabled and the server would reject, so it's cleared
    // back to "Select Time". Not snapped to the nearest free slot: times are
    // always the customer's explicit choice, never one we filled in for them.
    //
    // Guarded on availabilityLoaded so the empty initial map doesn't count as
    // "everything is free" and wave through a time that's actually taken.
    useEffect(() => {
        if (!availabilityLoaded || !startTime) return;
        const current = startTimeOptions.find(o => o.value === startTime);
        if (!current || current.disabled) setStartTime("");
    }, [availabilityLoaded, startTimeOptions, startTime]);

    useEffect(() => {
        if (!availabilityLoaded || !endTime) return;
        const current = endTimeOptions.find(o => o.value === endTime);
        if (!current || current.disabled) setEndTime("");
    }, [availabilityLoaded, endTimeOptions, endTime]);

    // Both ends of the trip fully chosen. Everything below that prices or checks
    // the trip waits on this: an unchosen time is "", which timeToMinutes would
    // quietly read as midnight.
    const tripComplete = !!startDate && !!endDate && startTime !== "" && endTime !== "";

    // Duration comes from the pricing module rather than local Date math so the
    // 24-hour minimum enforced here is measured exactly the way billing measures
    // it — no chance of the button enabling a trip the server then rejects.
    const totalDurationDays = useMemo(() => {
        if (!tripComplete || !startDate || !endDate) return 0;
        return getTripDurationMinutes(
            toDateKey(startDate), startTime, toDateKey(endDate), endTime,
        ) / (60 * 24);
    }, [tripComplete, startDate, endDate, startTime, endTime]);

    // What the chosen pickup costs, what to call it, and whether it can be booked
    // at all. Resolved from the same table the server re-resolves against, so the
    // fee shown here is the fee charged — see src/lib/pickup.ts.
    const resolvedPickup = useMemo(() => resolvePickup(pickup), [pickup]);

    // "How pickup works" for the chosen pickup, with the picker's own icon for it.
    // An unknown listed id (a stale link) shows nothing rather than guessing.
    const pickupHowTo = useMemo(() => {
        if (pickup.kind === "listed") {
            const location = findPickupLocation(pickup.id);
            const preview = location ? pickupPreview(location.kind) : null;
            return preview && { ...preview, icon: Plane };
        }
        const preview = pickupPreview(pickup.kind);
        return preview && { ...preview, icon: pickup.kind === "delivery" ? MapPinned : CarFront };
    }, [pickup]);

    // The trip's price, resolved per day against the admin's price overrides and
    // then discounted by duration. calculateTripPrice is the same function the
    // server runs in createCheckoutSession, so what's quoted here is what gets
    // charged — see src/lib/pricing.ts.
    // Blank dates until the trip is complete, which calculateTripPrice answers
    // with an empty quote — so no total shows until the times are chosen.
    const quote = useMemo(() => calculateTripPrice({
        startDate: tripComplete && startDate ? toDateKey(startDate) : "",
        startTime,
        endDate: tripComplete && endDate ? toDateKey(endDate) : "",
        endTime,
        // Postgres `numeric` can arrive as a string depending on how PostgREST
        // serializes it — Number() keeps the arithmetic from concatenating.
        basePricePerDay: Number(car.price_per_day),
        overrides: priceOverrides,
        pricingRules,
        // Feeding the fee through the quote rather than adding it to the total
        // afterwards is what makes it show up everywhere for free: the "$X total"
        // button, the Continue navigation and the price-details modal all read
        // `quote`, and none of them needed changing.
        pickupFee: resolvedPickup.fee,
        pickupFeeLabel: resolvedPickup.feeLabel,
        taxJurisdiction: resolvedPickup.taxJurisdiction,
    }), [tripComplete, startDate, endDate, startTime, endTime, car.price_per_day, priceOverrides, pricingRules, resolvedPickup]);

    const totalDays = quote.billableDays;
    // The car page leads with the total including tax, the figure checkout opens
    // on (default rate, no extras). It used to show "before tax", which hid 19%
    // until checkout and made the price you see not the price you pay.
    // Pre-tax, for the checkout link only: createCheckoutSession compares the
    // client's figure before tax.
    const subtotal = quote.preTaxTotal;
    const savings = quote.discountAmount + quote.extraDiscountAmount;
    const savingsLabel = [quote.discountLabel, quote.extraDiscountLabel]
        .filter(Boolean)
        .join(" + ");

    // An hour past a day boundary bills a whole extra day; say so, and offer the
    // boundary. Same calculateTripPrice inputs as `quote`.
    const shorterTrip = useMemo(() => shorterTripHint({
        startDate: tripComplete && startDate ? toDateKey(startDate) : "",
        startTime,
        endDate: tripComplete && endDate ? toDateKey(endDate) : "",
        endTime,
        basePricePerDay: Number(car.price_per_day),
        overrides: priceOverrides,
        pricingRules,
        pickupFee: resolvedPickup.fee,
        pickupFeeLabel: resolvedPickup.feeLabel,
        taxJurisdiction: resolvedPickup.taxJurisdiction,
    }), [tripComplete, startDate, endDate, startTime, endTime, car.price_per_day, priceOverrides, pricingRules, resolvedPickup]);

    // Falls as the trip lengthens, because it's derived from the trip's average
    // daily price — see src/lib/distance.ts. With no dates picked this is the
    // car's stored ceiling, which is what the undated copy below quotes.
    const distanceFee = useMemo(
        () => distanceFeeForTrip(car, quote, Number(car.price_per_day)),
        [car, quote],
    );

    // Which days can't host a start, and which can't host an end
    const unselectableStartDays = useMemo<DateSpan[]>(() => {
        const spans: DateSpan[] = [];
        for (const key of availability.keys()) {
            if (earliestStartMinutesFor(key, availability, now) !== null) continue;
            const date = dateKeyToLocalDate(key);
            if (date) spans.push({ from: date, to: date });
        }
        return spans;
    }, [availability, now]);

    const unselectableEndDays = useMemo<DateSpan[]>(() => {
        const spans: DateSpan[] = [];
        for (const key of availability.keys()) {
            if (latestEndMinutesFor(key, availability) !== null) continue;
            const date = dateKeyToLocalDate(key);
            if (date) spans.push({ from: date, to: date });
        }
        return spans;
    }, [availability]);

    // The floor for the start calendar. Passing this explicitly also pins the
    // floor to the business day: TripCalendar's own default is the *browser's*
    // local midnight, which is a different day for a customer in Hawaii.
    const earliestSelectableDay = useMemo(() => {
        const todayKey = todayInBusinessTz(now);
        const key = earliestStartMinutesToday(now) === null ? addDays(todayKey, 1) : todayKey;
        return dateKeyToLocalDate(key) ?? undefined;
    }, [now]);

    // Both pickers already refuse a booked day as an *endpoint*, but nothing
    // stopped a start before a booked block and an end after it — the whole
    // block sat inside the range and the trip only failed at the Stripe payment
    // step, after driver info and identity verification.
    const conflict = useMemo(() => {
        if (!tripComplete || !startDate || !endDate) return null;
        return findTripConflict(
            toDateKey(startDate), startTime, toDateKey(endDate), endTime, availability, now,
        );
    }, [tripComplete, startDate, endDate, startTime, endTime, availability, now]);

    // One message at a time, duration first: a sub-24h range is fixable by
    // nudging a time, and its conflicting-days list would be a confusing single
    // day. An unavailable range always needs different dates, so it comes last.
    const tripError = useMemo(() => {
        if (!tripComplete) return null;
        if (totalDurationDays < 1) return "Minimum trip duration is 24 hours. Please adjust your dates or times.";
        if (conflict) return conflictMessage(conflict);
        return null;
    }, [tripComplete, totalDurationDays, conflict]);

    // A total is shown (widget box, phone bar) only for a bookable trip.
    const tripPriced = totalDays > 0 && !tripError;

    // The pickup error blocks Continue whether or not dates are picked: an
    // out-of-area or unverified delivery address is just as wrong on an empty
    // calendar. PickupLocationPicker shows it, next to the control that fixes it.
    const pickupError = resolvedPickup.error;

    // While the delivery address panel is open the pickup is still being chosen;
    // Continue would otherwise book the previous pickup from under it.
    const [editingDelivery, setEditingDelivery] = useState(false);

    // availabilityLoaded closes the window where a range prefilled from the
    // search bar could reach checkout before we know what's booked.
    const isButtonDisabled =
        !tripComplete || !availabilityLoaded || tripError !== null || pickupError !== null || editingDelivery;

    useEffect(() => {
        async function fetchAvailability() {
            const [bookings, overrides] = await Promise.all([
                getBookedDates({ data: carId }),
                getCarPriceOverrides({ data: carId }),
            ]);

            setPriceOverrides(buildOverrideMap(overrides));

            // The clock times survive this time. They used to be collapsed to
            // whole days here, which is what made same-day handoff impossible —
            // nothing downstream could know a trip returned at 10am. Everything
            // that decides *which* day a time belongs to happens in business
            // time inside toOccupiedSpans, not in the visitor's zone.
            setAvailability(buildAvailabilityMap(toOccupiedSpans(bookings)));
        }
        void fetchAvailability().finally(() => setAvailabilityLoaded(true));
    }, [carId]);

    const handleContinue = () => {
        // Same condition the button uses; the date checks are repeated only so
        // TypeScript narrows them for the search params below.
        if (isButtonDisabled || !startDate || !endDate) return;

        void navigate({
            to: '/checkout/$carId',
            params: { carId },
            search: {
                startDate: startDate.toLocaleDateString('en-CA'),
                endDate: endDate.toLocaleDateString('en-CA'),
                startTime,
                endTime,
                totalDays,
                subtotal,
                // Two representations of the same choice, deliberately.
                //
                // `pickupLocation` is the human-readable string the checkout page
                // prints in its trip summary. It's for reading, not for deciding:
                // every one of these params is in the URL and therefore editable,
                // so a fee derived from this string would be a fee the customer
                // can rewrite.
                //
                // The structured fields below are what the server re-resolves
                // against src/lib/pickup.ts to recompute the real fee — the same
                // reason `subtotal` is treated as a display hint and re-priced in
                // createCheckoutSession.
                // The delivery coordinates deliberately stay behind. This page
                // needed them to price and pre-validate the choice, but the
                // server geocodes the address text rather than trusting numbers
                // it was handed — so sending them would only add a field a
                // customer could edit and nothing would read.
                pickupLocation: resolvedPickup.label,
                pickupKind: pickup.kind,
                pickupId: pickup.kind === 'listed' ? pickup.id : undefined,
                pickupAddress: pickup.kind === 'delivery' ? pickup.address : undefined,
                // Seeded, not chosen: the rate is picked on the checkout page.
                // `subtotal` above is the anchor-rate total, so the two agree.
                bookingRate: DEFAULT_BOOKING_RATE,
            }
        })
    }

    // The phone bar's button. Until the trip is fully chosen it leads to
    // whatever is still owed rather than sitting there disabled — the bar is
    // always on screen, the booking fields may not be. A missing date opens
    // its calendar; a missing time scrolls the "Your trip" section into view
    // and opens that time's dropdown (they open in place, not as a sheet).
    // It used to only scroll, so a second tap did nothing new.
    const needsDates = !startDate || !endDate;
    const needsTimes = !needsDates && !tripComplete;
    const tripSectionRef = useRef<HTMLDivElement>(null);
    const handleMobileAction = () => {
        if (!startDate) toggleStartCalendar();
        else if (!endDate) toggleEndCalendar();
        else if (needsTimes) {
            tripSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
            setOpenTime(startTime === "" ? "start" : "end");
        }
        else handleContinue();
    };
    const mobileActionEnabled = needsDates || needsTimes || !isButtonDisabled;

    // Stable so PhotoGallery's keydown listener doesn't resubscribe each render.
    const closeGallery = useCallback(() => setShowGallery(false), []);

    const images = car.gallery_images || [];
    const PREFERRED_ORDER = ["Safety", "Device connectivity", "Convenience", "Additional features"];

  
    const features = (car.features ?? {}) as Record<string, unknown>;

    return (
        <div className="container mx-auto px-4 md:px-8 lg:py-8">
            {/* Info & Specs. Below lg the photo comes first (order-1) and the
                title and specs follow it; from lg the title sits above the
                photo grid as before. */}
            <div className="flex-1">
                <div className="flex flex-col">
                <div className="order-2 lg:order-1">
                    <h1 className="mt-4 lg:mt-12 text-3xl lg:text-4xl leading-tight tracking-tight text-balance">
                        {car.make} {car.model} <span className="text-muted lg:text-ink">{car.year}</span>
                    </h1>

                    {reviewSummary.count > 0 && (
                        <p className="mt-1 flex items-center gap-1 text-sm text-muted">
                            <Star size={14} className="fill-current text-ink" />
                            <span className="font-semibold text-ink">{formatAverage(reviewSummary.average)}</span>
                            ({reviewSummary.count} review{reviewSummary.count === 1 ? "" : "s"})
                        </p>
                    )}

                    {/* Spec Badges */}
                    <div className="flex flex-wrap gap-2 lg:gap-4 mt-4 lg:mt-6">
                        <div className="flex items-center gap-1.5 lg:gap-2 bg-subtle px-3 py-1.5 lg:px-4 lg:py-2 rounded-lg text-xs lg:text-sm">
                            <Users size={16} /> {car.num_seats} seats
                        </div>
                        <div className="flex items-center gap-1.5 lg:gap-2 bg-subtle px-3 py-1.5 lg:px-4 lg:py-2 rounded-lg text-xs lg:text-sm">
                            <Fuel size={16} /> {car.fuel_type}
                        </div>
                        <div className="flex items-center gap-1.5 lg:gap-2 bg-subtle px-3 py-1.5 lg:px-4 lg:py-2 rounded-lg text-xs lg:text-sm">
                            <Gauge size={16} /> {car.mpg} MPG
                        </div>
                        <div className="flex items-center gap-1.5 lg:gap-2 bg-subtle px-3 py-1.5 lg:px-4 lg:py-2 rounded-lg text-xs lg:text-sm">
                            <Settings2 size={16} /> <span>{car.transmission}<span className="hidden lg:inline"> transmission</span></span>
                        </div>
                    </div>
                </div>


                <div className="relative order-1 lg:order-2 -mx-4 md:-mx-8 lg:mx-0 lg:mt-6 grid grid-cols-1 lg:grid-cols-4 gap-2 lg:rounded-lg overflow-hidden group cursor-pointer"
                     onClick={() => setShowGallery(true)}>

                    <div className="lg:col-span-2 lg:row-span-2 relative aspect-[5/3] lg:aspect-auto lg:h-[400px]" >
                        {/* The corners below stay plain <img>: at 196px tall the
                            standard copy is already sharp at double density. */}
                        <CarPhoto
                            carId={carId}
                            fileName="main.avif"
                            className="w-full h-full object-cover"
                            alt={`${car.make} ${car.model} ${car.year} rental - main view`}
                            fetchPriority="high"
                            decoding="async"
                        />
                    </div>

                    {/* Top Left Image */}
                    <div className="hidden lg:block h-[196px] border border-line">
                        <img
                            src={carPhotoUrl(carId, "top_left")}
                            className="w-full h-full object-cover"
                            alt={`${car.make} ${car.model} ${car.year} rental - front interior view`}
                            decoding="async"
                            // These four are `hidden lg:block`. Without lazy the
                            // browser fetches them on phones too, where they never
                            // render — 280-600KB a visit. Lazy skips them below the
                            // breakpoint and still loads them on desktop, where they
                            // sit in the opening viewport.
                            loading="lazy"
                        />
                    </div>

                    {/* Top Right Image */}
                    <div className="hidden lg:block h-[196px] border border-line">
                        <img
                            src={carPhotoUrl(carId, "top_right")}
                            className="w-full h-full object-cover"
                            alt={`${car.make} ${car.model} ${car.year} rental - back view`}
                            decoding="async"
                            loading="lazy"
                        />
                    </div>

                    {/* Bottom Left Image */}
                    <div className="hidden lg:block h-[196px] border border-line">
                        <img
                            src={carPhotoUrl(carId, "bottom_left")}
                            className="w-full h-full object-cover"
                            alt={`${car.make} ${car.model} ${car.year} rental - front view`}
                            decoding="async"
                            loading="lazy"
                        />
                    </div>

                    {/* Bottom Right Image */}
                    <div className="hidden lg:block h-[196px] border border-line">
                        <img
                            src={carPhotoUrl(carId, "bottom_right")}
                            className="w-full h-full object-cover"
                            alt={`${car.make} ${car.model} ${car.year} rental - back interior view`}
                            decoding="async"
                            loading="lazy"
                        />
                    </div>

                    {/* Pinned to the bottom-right of the whole block: the main
                        photo on a phone, the last tile of the grid on desktop.
                        The grid's own onClick already opens the gallery; this
                        is the visible, labelled way in. */}
                    <button
                        type="button"
                        className="absolute bottom-3 right-3 lg:bottom-4 lg:right-4 flex items-center gap-1.5 rounded-lg bg-surface/95 text-ink text-sm font-semibold px-3 py-1.5 shadow-md hover:bg-surface transition-colors cursor-pointer"
                    >
                        <Images size={16} />
                        {images.length > 0 ? `View ${images.length} photos` : "View photos"}
                    </button>
                </div>
                </div>

                {/* The line */}
                <hr className="my-5 lg:my-6 border-line" />

                <div className="lg:mt-10 flex flex-col lg:flex-row gap-8 lg:gap-12">

                    <div className="flex-1">
                        <h2 className="text-xl lg:text-2xl font-bold mb-4 lg:mb-6">Vehicle Features</h2>

                        <div className="grid grid-cols-2 gap-y-6 gap-x-6 lg:gap-x-12 text-sm lg:text-base">
                            {PREFERRED_ORDER.map((category) => {
                                const raw = features[category];
                                const list = Array.isArray(raw)
                                    ? raw.filter((f): f is string => typeof f === 'string')
                                    : [];
                                if (list.length === 0) return null;

                                return (
                                    <div key={category}>
                                        <h3 className="font-bold text-base lg:text-lg mb-2 lg:mb-3">{category}</h3>
                                        <ul className="space-y-1.5 lg:space-y-2">
                                            {list.map((feature) => (
                                                <li key={feature} className="text-muted font-medium">
                                                    {feature}
                                                </li>
                                            ))}
                                        </ul>
                                    </div>
                                );
                            })}
                        </div>

                        {/*<h2 className="text-2xl font-bold mt-6">Convenience</h2>*/}
                        {/*<h2 className="text-2xl font-bold mt-6">Peace of mind</h2>*/}
                        {/*<h2 className="text-2xl font-bold mt-6">Road rules</h2>*/}

                        <hr className="my-6" />

                        <h2 className="text-xl lg:text-2xl font-bold mt-6">
                            Ratings and reviews
                        </h2>

                        {reviews.length > 0 ? (
                            <div className="mt-6 space-y-10">
                                <RatingSummary
                                    summary={reviewSummary}
                                    includesTuro={reviews.some((r) => r.source === 'turo')}
                                />
                                <ReviewList reviews={reviews} />
                            </div>
                        ) : (
                            <p className="mt-4 text-muted">No reviews for this car yet.</p>
                        )}

                        <Link
                            to="/reviews"
                            className="inline-block mt-6 text-sm font-semibold text-ink underline"
                        >
                            See reviews across our whole fleet
                        </Link>

                    </div>

                    {/* -------------------------------- Booking Widget --------------------------------  */}
                    {/* order-first below lg: on a phone "Your trip" follows the
                        specs directly */}
                    <div className="order-first lg:order-none w-full lg:w-[400px] flex flex-col gap-8 lg:self-start">
                            {/* Shown signed in or not: anyone can price a trip
                                and press Continue. Checkout sits under _authed,
                                which asks a signed-out visitor to sign in there
                                and then carries on with the same trip.

                                Below lg this is a plain section rather than a
                                floating card; the phone bar at the bottom of the
                                page carries the price and the Continue button. */}
                            {!isListed ? (
                                <div className="rounded-xl border border-line bg-surface p-6">
                                    <p className="text-lg font-bold">{UNLISTED_CAR_MESSAGE}</p>
                                    <p className="mt-2 text-sm text-muted">
                                        The rest of our fleet is ready to book.
                                    </p>
                                    <Link
                                        to="/fleet"
                                        className="mt-4 inline-block rounded-lg bg-brand px-5 py-3 font-semibold text-on-brand hover:bg-pine-800"
                                    >
                                        See available cars
                                    </Link>
                                </div>
                            ) : (
                            <div className="z-10 lg:rounded-xl lg:border lg:border-line lg:bg-surface lg:shadow-xl">
                                {/* Not sticky, on purpose (2026-10-20). The info blocks
                                    below would scroll up under it, and with the delivery
                                    panel open it's taller than a laptop screen, so its
                                    bottom would be unreachable. Phones get the sticky bar. */}
                                <div className="lg:p-6 relative">
                                    {/* scroll-mt clears the sticky navbar when the
                                        phone bar scrolls here. */}
                                    <div ref={tripSectionRef} className="scroll-mt-20" />
                                    <h2 className="lg:hidden text-xl font-bold mb-4">Your trip</h2>

                                    {/* The daily rate gives way to the trip box once a
                                        trip is priced, as the phone bar does: the base
                                        rate above a total that includes weekend days
                                        and tax read as two prices that disagree. */}
                                    {!tripPriced && (
                                        <>
                                            <div className="hidden lg:flex items-baseline gap-1">
                                                <span className="text-2xl font-bold">${car.price_per_day}</span>
                                                <span className="text-muted font-medium mb-4">/ day</span>
                                            </div>

                                            <hr className="hidden lg:block border-line" />
                                        </>
                                    )}

                                    {/* Hidden while the trip is invalid (under 24 hours,
                                        or clashing): a price for a trip that can't be
                                        booked reads as an offer. */}
                                    {tripPriced && (
                                        <button
                                            type="button"
                                            onClick={() => setShowPriceDetails(true)}
                                            className="hidden w-full p-3 bg-subtle rounded-lg lg:flex justify-between items-center border border-line hover:bg-cream-200 transition-colors cursor-pointer"
                                        >
                                            <span className="text-left">
                                                <span className="flex items-center gap-1.5 font-bold">
                                                    {totalDays}-day trip
                                                    <ChevronDown size={14} className="text-muted" />
                                                </span>
                                                {/* The saving rides in the box as a pill, in the
                                                    refund badge's colours. It used to be a
                                                    struck-through "was" price that left out the
                                                    pickup fee, so with an airport pickup the
                                                    crossed-out figure was lower than the real one. */}
                                                {savings > 0 && (
                                                    <span className="mt-1.5 inline-block rounded-full bg-pine-500/15 px-2.5 py-0.5 text-xs font-semibold text-pine-700">
                                                        {savingsLabel} −${savings.toFixed(2)}
                                                    </span>
                                                )}
                                            </span>
                                            <span className="text-right">
                                                <span className="block font-bold">${quote.total.toFixed(2)}</span>
                                                <span className="block text-xs text-muted">total with tax</span>
                                            </span>
                                        </button>
                                    )}

                                    <div className="hidden lg:block mb-6" />

                                    <div className="space-y-4 lg:mb-6">

                                        {/* Trip start row */}
                                        <div className="relative">

                                            <label className="block text-sm mb-1.5">Trip start</label>

                                            <div className="flex gap-3">
                                                <button
                                                    ref={startTriggerRef}
                                                    onClick={toggleStartCalendar}
                                                    className="flex-[1.3] flex items-center justify-between border border-line rounded-lg px-4 py-3 text-sm hover:border-ink-400 transition-colors cursor-pointer"
                                                >
                                                    <span>{startDate ? formatTriggerDate(startDate) : "Select Date"}</span>
                                                    <ChevronDown size={14} className="text-muted" />
                                                </button>

                                                <TimeDropdown
                                                    value={startTime}
                                                    onChange={handleStartTimeSelect}
                                                    options={startTimeOptions}
                                                    isOpen={openTime === "start"}
                                                    onOpenChange={setStartTimeOpen}
                                                    note={startTimeNote}
                                                />
                                            </div>

                                                <TripCalendar
                                                    mode="start"
                                                    open={isStartCalendarOpen}
                                                    onClose={closeStartCalendar}
                                                    triggerRef={startTriggerRef}
                                                    startDate={startDate}
                                                    endDate={endDate}
                                                    onSelectStart={handleStartSelect}
                                                    unavailableRanges={unselectableStartDays}
                                                    minDate={earliestSelectableDay}
                                                />
                                        </div>


                                        {/* Trip end row */}
                                        <div className="relative">

                                            <label className="block text-sm mb-1.5">Trip end</label>

                                            <div className="flex gap-3">
                                                <button
                                                    ref={endTriggerRef}
                                                    onClick={toggleEndCalendar}
                                                    className="flex-[1.3] flex items-center justify-between border border-line rounded-lg px-4 py-3 text-sm hover:border-ink-400 transition-colors cursor-pointer"
                                                >
                                                    <span>{endDate ? formatTriggerDate(endDate) : "Select Date"}</span>
                                                    <ChevronDown size={14} className="text-muted" />
                                                </button>

                                                <TimeDropdown
                                                    value={endTime}
                                                    onChange={setEndTime}
                                                    options={endTimeOptions}
                                                    isOpen={openTime === "end"}
                                                    onOpenChange={setEndTimeOpen}
                                                    note={endTimeNote}
                                                />
                                            </div>

                                                {/* Gets startDate too, so the chosen start shows as the head of
                                                    the range here rather than the grid looking untouched. */}
                                                <TripCalendar
                                                    mode="end"
                                                    open={isEndCalendarOpen}
                                                    onClose={closeEndCalendar}
                                                    triggerRef={endTriggerRef}
                                                    startDate={startDate}
                                                    endDate={endDate}
                                                    onSelectEnd={handleEndSelect}
                                                    unavailableRanges={unselectableEndDays}
                                                    minDate={earliestSelectableDay}
                                                />
                                        </div>

                                        {shorterTrip && !tripError && (
                                            <p className="rounded-xl bg-subtle px-3 py-2.5 text-sm text-ink">
                                                Return by {formatMinutesOfDay(timeToMinutes(shorterTrip.endTime))} on{" "}
                                                {formatDateKey(shorterTrip.endDate, { weekday: "short", month: "short", day: "numeric" })}{" "}
                                                and it's a {shorterTrip.billableDays}-day trip,{" "}
                                                <span className="font-medium text-pine-700">
                                                    saving ${shorterTrip.saving.toFixed(2)}
                                                </span>.{" "}
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setEndDate(dateKeyToLocalDate(shorterTrip.endDate) ?? endDate);
                                                        setEndTime(shorterTrip.endTime);
                                                    }}
                                                    className="font-semibold underline underline-offset-2 hover:text-pine-700 cursor-pointer"
                                                >
                                                    Use that time
                                                </button>
                                            </p>
                                        )}

                                        <hr className="border-line" />

                                        <PickupLocationPicker
                                            value={pickup}
                                            onChange={setPickup}
                                            onEditingDeliveryChange={setEditingDelivery}
                                        />

                                        <hr className="border-line" />

                                    </div>

                                    {tripError && <FieldAlert className="mt-4 lg:mt-0 mb-3">{tripError}</FieldAlert>}

                                    <button
                                        onClick={handleContinue}
                                        disabled={isButtonDisabled}
                                        className={[
                                            "hidden lg:block bg-brand text-on-brand rounded-lg w-full text-lg py-6 shadow-lg transition-all hover:bg-pine-800",
                                            isButtonDisabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"
                                        ].join(" ")}
                                    >
                                        Continue
                                    </button>
                                </div>
                            </div>
                            )}


                        <div className="lg:mt-4 space-y-4 relative">
                            <div className="space-y-3">
                                <p className="text-lg font-bold">Cancellation policy</p>
                                <div className="flex items-start gap-3">
                                    <ThumbsUp size={22} className="flex-shrink-0 mt-0.5" />
                                    <div>
                                        <p className="text-base">
                                            Free cancellation
                                        </p>

                                        <p className="text-sm text-muted mt-0.5">
                                            Full refund within 24 hours of booking. More flexible options available at checkout.
                                            View the full policy {' '}
                                            <Link
                                                to="/policies/cancellation"
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="underline cursor-pointer hover:text-ink"
                                            >
                                               here
                                            </Link>

                                        </p>
                                    </div>
                                </div>
                            </div>

                            <div className="space-y-3">
                                <p className="text-lg font-bold">Distance included</p>
                                <div className="flex items-start gap-3">
                                    <Gauge size={22} className="flex-shrink-0 mt-0.5" />
                                    <div>
                                        <p className="text-base">
                                            {totalDays > 0
                                                ? `${formatMiles(milesIncluded(totalDays))} mi`
                                                : `${MILES_INCLUDED_PER_DAY} miles / day`}
                                        </p>
                                        {/* "from" only while undated: the rate
                                            can still drop once a range is
                                            picked, never rise. */}
                                        <p className="text-sm text-muted mt-0.5">
                                            {totalDays > 0
                                                ? `$${distanceFee.toFixed(2)}/mi fee for additional miles driven`
                                                : `from $${maxDistanceFee(car).toFixed(2)}/mi for additional miles driven`}
                                        </p>
                                    </div>
                                </div>
                            </div>

                            {/* Follows the pickup chosen in the card. The text is
                                trip-messages.ts#pickupPreview, beside the email it
                                summarises; hotel and light rail have none yet. */}
                            {pickupHowTo && (
                                <div className="space-y-3">
                                    <p className="text-lg font-bold">How pickup works</p>
                                    <div className="flex items-start gap-3">
                                        <pickupHowTo.icon size={22} className="flex-shrink-0 mt-0.5" />
                                        <div>
                                            <p className="text-base">{pickupHowTo.title}</p>
                                            <p className="text-sm text-muted mt-0.5">{pickupHowTo.body}</p>
                                        </div>
                                    </div>
                                </div>
                            )}

                            <div className="space-y-3">
                                <p className="text-lg font-bold">Your hosts</p>
                                <div className="flex items-start gap-3">
                                    {/* A crop of /owners.jpg (the about page's photo)
                                        at thumbnail size: 11KB instead of 390KB. */}
                                    <img
                                        src="/owners-thumb.jpg"
                                        alt="Jed and Nick, the owners of Bluefin Rentals."
                                        width={240}
                                        height={178}
                                        loading="lazy"
                                        className="w-16 h-12 flex-shrink-0 rounded-lg object-cover"
                                    />
                                    <div>
                                        <p className="text-base">{HOSTS}</p>
                                        <p className="text-sm text-muted mt-0.5">
                                            Questions go straight to us. {" "}
                                            <a
                                                href={CONTACT_SMS_HREF}
                                                className="underline underline-offset-2 hover:text-ink whitespace-nowrap"
                                            >
                                                {CONTACT_PHONE}
                                            </a>
                                        </p>
                                    </div>
                                </div>
                            </div>

                            {/*TODO: Complete insurance information*/}
                            {/*<p className="text-lg font-bold">Insurance & protection</p>*/}
                        </div>
                    </div>
                </div>
            </div>

            {/* Phone booking bar. sticky rather than fixed: it rides the bottom
                of the screen while the car page is in view, then settles at the
                end of it, so it never covers the site footer. mt-10 is the gap
                it leaves above itself once settled. The negative margins cancel
                the container's padding so it runs edge to edge.
                transform-gpu and the total's key are for iOS Safari: changing the
                pickup collapses its panel above, and Safari left the old total
                painted on this sticky bar until the next scroll, while Details
                already showed the new one. Its own layer, and a fresh node for
                each total, make it repaint at once. */}
            {isListed && (
            <div className="lg:hidden sticky bottom-0 z-40 mt-10 -mx-4 md:-mx-8 border-t border-line bg-surface px-4 md:px-8 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex items-center justify-between gap-4 shadow-[0_-4px_16px_rgba(0,0,0,0.06)] transform-gpu">
                {tripPriced ? (
                    <button
                        type="button"
                        onClick={() => setShowPriceDetails(true)}
                        className="min-w-0 text-left cursor-pointer"
                    >
                        <span key={quote.total.toFixed(2)} className="block text-lg font-bold">
                            ${quote.total.toFixed(2)}
                        </span>
                        <span className="block text-xs text-muted">
                            {totalDays}-day trip · with tax · <span className="underline underline-offset-2">Details</span>
                        </span>
                    </button>
                ) : (
                    <div className="flex items-baseline gap-1">
                        <span className="text-lg font-bold">${car.price_per_day}</span>
                        <span className="text-sm text-muted font-medium">/ day</span>
                    </div>
                )}

                <button
                    type="button"
                    onClick={handleMobileAction}
                    disabled={!mobileActionEnabled}
                    className={[
                        "flex-shrink-0 bg-brand text-on-brand rounded-lg px-6 py-3 font-semibold shadow-md transition-colors hover:bg-pine-800",
                        mobileActionEnabled ? "cursor-pointer" : "opacity-50 cursor-not-allowed",
                    ].join(" ")}
                >
                    {needsDates ? "Select dates" : needsTimes ? "Select times" : "Continue"}
                </button>
            </div>
            )}

            {/* Rendered outside the booking card so its backdrop covers the page
                rather than sitting inside the card's stacking context. */}
            {showPriceDetails && totalDays > 0 && (
                <PriceBreakdown
                    quote={quote}
                    title={`${car.make} ${car.model} ${car.year}`}
                    onClose={() => setShowPriceDetails(false)}
                />
            )}

            {showGallery && (
                <PhotoGallery
                    title={`${car.make} ${car.model} ${car.year}`}
                    carId={carId}
                    images={images}
                    onClose={closeGallery}
                />
            )}
        </div>
    )
}