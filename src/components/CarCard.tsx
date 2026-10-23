import { Link } from "@tanstack/react-router";
import { CalendarDays, Star } from "lucide-react";
import { Car } from "../types";
import { carSlug } from "../lib/slug";
import { carMainImageUrl } from "../lib/car-images";
import { cn } from "../lib/utils";
import { formatDateKey } from "../lib/dates";
import { to12Hour } from "../lib/business";
import { formatAverage, type CarRating } from "../lib/reviews";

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
    className?: string
}

// "Oct 22 – 25", or "Oct 30 – Nov 2" across a month.
function dayRange(start: string, end: string): string {
    const sameMonth = start.slice(0, 7) === end.slice(0, 7)
    const from = formatDateKey(start, { month: "short", day: "numeric" })
    const to = formatDateKey(end, sameMonth ? { day: "numeric" } : { month: "short", day: "numeric" })
    return `${from} – ${to}`
}

function DailyRate({ car }: { car: Car }) {
    return (
        <p className="flex items-baseline gap-2">
            <span className="text-sm text-muted">before tax</span>
            <span className="text-lg font-semibold">${car.price_per_day} / day</span>
        </p>
    );
}

// The fleet and homepage card: photo, then make and model in bold, the year
// and the car's rating, the dates when there are any, and the price bottom
// right. No trim: it's on the car page, and on a card it only pushed the name
// onto two lines.
const CarCard = ({ car, search, trip, rating, className }: CarCardProps) => {
    // A trip carries its own dates and times, so the car page opens on that
    // exact trip and quotes the same total.
    const dates = trip ?? search;
    const hasDates = Boolean(dates?.start && dates?.end);
    const times = dates?.startTime && dates?.endTime
        ? dates.startTime === dates.endTime
            ? to12Hour(dates.startTime)
            : `${to12Hour(dates.startTime)} to ${to12Hour(dates.endTime)}`
        : null;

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
                <img
                    src={car.image_url ?? carMainImageUrl(car.id)}
                    alt={`${car.make} ${car.model} ${car.year}`}
                    className="w-full h-full object-cover"
                    loading="lazy"
                    decoding="async"
                />
            </div>

            <div className="px-4 pt-3 pb-4 flex flex-1 flex-col">
                <h3 className="text-xl font-semibold tracking-tight">{car.make} {car.model}</h3>
                {/* With no dates there's no date line, so the daily rate sits on
                    the year's line instead of a row of its own: the card is
                    two lines of text, not three with a gap. */}
                <div className={cn("mt-0.5 flex flex-wrap items-baseline gap-x-1.5", !hasDates && "justify-between gap-x-3")}>
                    <p className="flex flex-wrap items-center gap-x-1.5">
                        <span>{car.year}</span>
                        {rating && (
                            <>
                                <span aria-hidden className="text-muted">·</span>
                                <span className="inline-flex items-center gap-1" aria-label={`Rated ${formatAverage(rating.average)} out of 5 from ${rating.count} ${rating.count === 1 ? "review" : "reviews"}`}>
                                    <span aria-hidden>{formatAverage(rating.average)}</span>
                                    <Star aria-hidden size={14} className="fill-brand text-brand" />
                                    <span aria-hidden className="text-muted">({rating.count})</span>
                                </span>
                            </>
                        )}
                    </p>
                    {!hasDates && <DailyRate car={car} />}
                </div>
                {hasDates && (
                    <>
                        <p className="mt-1.5 flex items-center gap-1.5 text-sm">
                            <CalendarDays aria-hidden size={16} className="shrink-0" />
                            <span>
                                {dayRange(dates!.start!, dates!.end!)}
                                {times && <span className="text-muted"> · {times}</span>}
                            </span>
                        </p>
                        <div className="mt-auto pt-4 flex justify-end">
                            {trip ? (
                                <p className="flex items-baseline gap-2">
                                    <span className="text-sm text-muted">tax included</span>
                                    <span className="text-lg font-bold underline underline-offset-4 decoration-1">
                                        ${trip.total.toFixed(2)} total
                                    </span>
                                </p>
                            ) : (
                                // Dates without both times: the times decide the
                                // billable days, so there's no total to show yet.
                                <DailyRate car={car} />
                            )}
                        </div>
                    </>
                )}
            </div>
        </Link>
    );
};

export default CarCard;
