import { type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { CalendarDays, Star } from "lucide-react";
import { Car } from "../types";
import { carSlug } from "../lib/slug";
import { carMainImageUrl } from "../lib/car-images";
import { cn } from "../lib/utils";
import { formatTripDays } from "../lib/dates";
import { to12Hour } from "../lib/business";
import { formatAverage, SHOW_RATINGS_ON_CAR_CARDS, type CarRating } from "../lib/reviews";
import { carSpecs } from "../lib/car-specs";

// Dates come in as a prop rather than via useSearch so the card stays usable
// outside the fleet route, and so the hand-off is visible at the call site.
type CarCardSearch = { start?: string; end?: string; startTime?: string; endTime?: string }

// A real trip this car can take, priced in full (getFeaturedCars). The
// homepage shows it in place of the daily rate.
export type CarCardTrip = {
    start: string
    end: string
    startTime: string
    endTime: string
    billableDays: number
    total: number
}

type CarCardProps = {
    car: Car
    search?: CarCardSearch
    trip?: CarCardTrip
    rating?: CarRating
    /** Off on /fleet, where every card shares the search's dates and the page states them once. */
    showDates?: boolean
    /**
     * Taken for the search's dates. The card is muted and, when the car has
     * one, offers the nearest trip of the same length and links to it.
     */
    booked?: { nextFree?: { start: string; end: string } }
    className?: string
}

// The card's price: the figure, with what it is in small type underneath
// ("before tax", "tax included"), so the label costs no width beside it.
function Price({ children, label, className }: { children: ReactNode; label: string; className?: string }) {
    return (
        <p className="shrink-0 whitespace-nowrap text-right leading-tight">
            <span className={cn("block text-lg", className)}>{children}</span>
            <span className="block text-xs text-muted">{label}</span>
        </p>
    );
}

// The fleet and homepage card: photo, then make, model and year, the specs
// (and the dates, when the card carries its own) beside the price. No trim:
// it's on the car page, and on a card it only pushed the name onto two lines.
const CarCard = ({ car, search, trip, rating, showDates = true, booked, className }: CarCardProps) => {
    // A trip carries its own dates and times, so the car page opens on that
    // exact trip and quotes the same total. A taken car links to the trip it
    // could take instead, or to its page with no dates when it has none.
    const dates = booked
        ? booked.nextFree && { ...search, ...booked.nextFree }
        : trip ?? search;
    const hasDates = Boolean(dates?.start && dates?.end);
    const dateLine = showDates && hasDates && !booked;
    const times = dates?.startTime && dates?.endTime
        ? dates.startTime === dates.endTime
            ? to12Hour(dates.startTime)
            : `${to12Hour(dates.startTime)} to ${to12Hour(dates.endTime)}`
        : null;
    const specs = carSpecs(car);

    return (
        <Link
            to="/fleet/$carSlug"
            params={{ carSlug: carSlug(car) }}
            // Carries the dates (and times, if chosen) into the booking widget so
            // the customer doesn't re-pick them. TanStack drops undefined values,
            // so a dateless fleet page still links to /fleet/3.
            search={{
                start: dates?.start,
                end: dates?.end,
                startTime: dates?.startTime,
                endTime: dates?.endTime,
            }}
            className={cn("group flex flex-col bg-surface border border-line rounded-2xl overflow-hidden hover:shadow-md transition-shadow", className)}
        >
            <div className="relative aspect-[16/10] w-full overflow-hidden bg-subtle">
                {/* Empty alt: the heading below names the car, and the link would
                    otherwise read the name twice. */}
                {/* The helper, not `car.image_url`: it follows PHOTO_VERSIONS,
                    so the card always shows the same set as the car page. */}
                <img
                    src={carMainImageUrl(car.id)}
                    alt=""
                    className={cn("w-full h-full object-cover", booked && "opacity-55 grayscale-[35%]")}
                    loading="lazy"
                    decoding="async"
                />
            </div>

            <div className="px-4 pt-3 pb-4 flex flex-1 flex-col">
                {/* Make, model, year: the order every page uses. The year in
                    regular weight so the name still leads. */}
                <h3 className={cn("text-xl font-semibold tracking-tight", booked && "text-muted")}>
                    {`${car.make} ${car.model} `}
                    <span className="font-normal">{car.year}</span>
                </h3>
                {/* Two columns under the name: the specs on the left, wrapping in
                    their own column, and the price on the right, which never
                    wraps. No row of its own for the price, so no gap under the
                    specs. The dates get the card's full width below. */}
                <div className="mt-0.5 flex items-start justify-between gap-x-3">
                    <div className="min-w-0 pt-1">
                        <p className="flex flex-wrap items-center gap-x-1.5 text-sm text-muted">
                            {specs.length > 0 && <span>{specs.join(" · ")}</span>}
                            {SHOW_RATINGS_ON_CAR_CARDS && rating && (
                                <>
                                    {specs.length > 0 && <span aria-hidden>·</span>}
                                    <span className="inline-flex items-center gap-1 text-ink" aria-label={`Rated ${formatAverage(rating.average)} out of 5 from ${rating.count} ${rating.count === 1 ? "review" : "reviews"}`}>
                                        <span aria-hidden>{formatAverage(rating.average)}</span>
                                        <Star aria-hidden size={14} className="fill-brand text-brand" />
                                        <span aria-hidden className="text-muted">({rating.count})</span>
                                    </span>
                                </>
                            )}
                        </p>
                    </div>
                    {booked ? (
                        booked.nextFree ? (
                            <Price label="next free" className="font-semibold group-hover:underline underline-offset-4 decoration-1">
                                {formatTripDays(booked.nextFree.start, booked.nextFree.end)}
                            </Price>
                        ) : (
                            <Price label="no free dates nearby" className="text-base text-muted">Booked</Price>
                        )
                    ) : trip ? (
                        <Price label="tax included" className="font-bold underline underline-offset-4 decoration-1">
                            ${trip.total.toFixed(2)} total
                        </Price>
                    ) : (
                        // No dates, or dates without both times: the times
                        // decide the billable days, so there's no total yet.
                        <Price label="before tax" className="font-semibold">${car.price_per_day} / day</Price>
                    )}
                </div>
                {dateLine && (
                    <p className="mt-2 flex items-center gap-1.5 text-sm">
                        <CalendarDays aria-hidden size={16} className="shrink-0" />
                        <span>
                            {formatTripDays(dates!.start!, dates!.end!)}
                            {times && <span className="text-muted"> · {times}</span>}
                        </span>
                    </p>
                )}
            </div>
        </Link>
    );
};

export default CarCard;
