import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import { CalendarDays } from 'lucide-react'
import CarCard from "@/components/CarCard.tsx";
import { getReviews, searchFleet, type FleetSearchResult } from "@/lib/db.ts";
import { ratingsByCar, SHOW_RATINGS_ON_CAR_CARDS } from '@/lib/reviews'
import { SearchBar } from "@/components/SearchBar";
import { type PublicReview } from "@/types.ts";
import { absoluteUrl } from '@/lib/site'
import { CONTACT_PHONE, CONTACT_SMS_HREF, seoMeta, to12Hour } from '@/lib/business'
import {
    BUSINESS_OPEN_MINUTES,
    MIN_LEAD_TIME_HOURS,
    isBusinessSlot,
    slotValue,
    type SearchProblem,
} from '@/lib/availability'
import { HOME_BASE } from '@/lib/pickup'
import { formatDateKey } from '@/lib/dates'

type FleetSearch = {
    start?: string
    end?: string
    // Optional 'H:mm' slots from the search bar. They narrow the list and
    // carry on to the car page.
    startTime?: string
    endTime?: string
}

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/

// Only bare 'YYYY-MM-DD' keys get through; the server's availability check works
// in date keys. A stale bookmark carrying the old full-ISO format degrades to
// "show every car" instead of failing the loader.
const asDateKey = (v: unknown): string | undefined =>
    typeof v === 'string' && DATE_KEY.test(v) ? v : undefined

export const Route = createFileRoute('/fleet/')({
    head: () => ({
        meta: seoMeta({
            title: 'Our Fleet | Cars for Rent in Saint Paul & Minneapolis',
            description:
                'Every car Bluefin Rentals rents in the Twin Cities: sedans, hybrids and SUVs. See which are free for your dates and what the trip costs, tax included.',
            path: '/fleet',
        }),
        links: [{ rel: 'canonical', href: absoluteUrl('/fleet') }],
    }),
    validateSearch: (search: Record<string, unknown>): FleetSearch => {
        return {
            start: asDateKey(search?.start),
            end: asDateKey(search?.end),
            startTime: isBusinessSlot(search?.startTime) ? search.startTime : undefined,
            endTime: isBusinessSlot(search?.endTime) ? search.endTime : undefined,
        }
    },
    // Without this the loader's `deps` is {} and the date filter never runs, so
    // /fleet has always listed every car regardless of the search bar.
    loaderDeps: ({ search }) => ({
        start: search.start,
        end: search.end,
        startTime: search.startTime,
        endTime: search.endTime,
    }),
    loader: async ({ deps }) => {
        // Date keys, both inclusive, plus any times chosen. The server judges
        // them with the car page's own rules (searchRangeIsBookable), so /fleet
        // can't list a car the car page then refuses for these dates and times.
        //
        // Reviews only feed each card's rating, so they're read only while the
        // cards show ratings, and a failed read drops the ratings rather than
        // the fleet.
        const [fleet, reviews] = await Promise.all([
            searchFleet({ data: deps }),
            SHOW_RATINGS_ON_CAR_CARDS
                ? getReviews({ data: {} }).catch(() => [] as PublicReview[])
                : ([] as PublicReview[]),
        ])
        return { fleet, reviews }
    },
    component: Fleet,
})

// What's wrong with the dates themselves, and what to do instead.
function problemMessage(problem: SearchProblem, search: FleetSearch): string {
    switch (problem.kind) {
        case 'past':
            return 'Those dates have passed. Pick a pickup day from today on.'
        case 'reversed':
            return 'The return date is before the pickup date. Pick them again and we’ll show what’s free.'
        case 'too-short':
            return search.startTime && search.endTime
                ? 'Trips are at least 24 hours. Pick a return time at least a day after pickup.'
                : 'Trips are at least 24 hours. Pick a return date at least a day after pickup.'
        case 'today-closed':
            return `Pickups today have finished. The earliest is tomorrow at ${to12Hour(slotValue(BUSINESS_OPEN_MINUTES))}.`
        case 'too-soon':
            return `We need ${MIN_LEAD_TIME_HOURS} hours to get a car ready, so the earliest pickup today is ${to12Hour(slotValue(problem.earliestStart))}.`
    }
}

// "Thu, Oct 29 – Sun, Nov 1", for the summary chip.
const chipDay = (key: string) => formatDateKey(key, { weekday: 'short', month: 'short', day: 'numeric' })

function tripTimes(search: FleetSearch): string | null {
    if (!search.startTime && !search.endTime) return null
    return `${search.startTime ? to12Hour(search.startTime) : 'Any time'} – ${search.endTime ? to12Hour(search.endTime) : 'any time'}`
}

function Fleet() {
    const { fleet, reviews } = Route.useLoaderData() as { fleet: FleetSearchResult; reviews: PublicReview[] }
    const search = Route.useSearch() as FleetSearch
    const navigate = useNavigate()
    const ratings = useMemo(() => ratingsByCar(reviews), [reviews])

    const { free, booked, problem } = fleet
    const total = free.length + booked.length
    // A search the cars actually answered. A search with a problem shows every
    // car undated, as if there were no search, under a note saying why.
    const searched = !!search.start && !!search.end && !problem
    const bothTimes = !!search.startTime && !!search.endTime
    const searchKey = `${search.start}|${search.end}|${search.startTime}|${search.endTime}`

    // On desktop an applied search folds into a one-line chip; Change opens the
    // bar again, with its calendar open. Reset on every new search (the key below).
    const [editing, setEditing] = useState<string | null>(null)
    const showChip = searched && editing !== searchKey

    function clearAll() {
        void navigate({ to: '/fleet', search: {} })
    }

    const heading = !searched
        ? 'Our fleet'
        : free.length === 0
            ? 'Every car is booked for those dates'
            : free.length === total
                ? `All ${total} of our cars are free`
                : `${free.length} of our ${total} cars are free`

    const times = tripTimes(search)

    return (
        <div className="max-w-7xl mx-auto px-4 pt-6 pb-16 sm:pt-12">
            <header className="text-center">
                <h1 className="text-4xl sm:text-5xl tracking-tight text-balance">{heading}</h1>
                {/* With a problem the note under the bar does the explaining. */}
                {!problem && <p className="mt-3 text-muted text-pretty max-w-2xl mx-auto">
                    {!searched ? (
                        <>{total} cars, all ours. Add your dates to see which are free and what your trip costs.</>
                    ) : free.length === 0 ? (
                        <>
                            Each car shows the nearest dates it’s free. Or text us at{' '}
                            <a href={CONTACT_SMS_HREF} className="font-medium text-ink underline underline-offset-4">{CONTACT_PHONE}</a>{' '}
                            and we’ll see what we can do.
                        </>
                    ) : bothTimes ? (
                        <>Totals include tax and free pickup at our home base, {HOME_BASE.fromAirport.charAt(0).toLowerCase() + HOME_BASE.fromAirport.slice(1)}.</>
                    ) : (
                        <>Add pickup and return times to see each car’s total, tax included.</>
                    )}
                </p>}
            </header>

            <div className="mt-5 sm:mt-8">
                {/* The bar on phones always (it's a single row there), and on
                    desktop until a search is applied or while it's being changed. */}
                <div className={showChip ? 'sm:hidden' : undefined}>
                    {/* Keyed on the URL so Clear (or Back) resets the fields, which
                        the bar otherwise only reads once, on mount. */}
                    <SearchBar
                        key={`${searchKey}|${editing === searchKey}`}
                        initial={search}
                        openOnMount={editing === searchKey}
                    />
                </div>
                {showChip && (
                    <div className="hidden sm:flex justify-center">
                        <button
                            type="button"
                            onClick={() => setEditing(searchKey)}
                            className="group inline-flex items-center gap-3 h-14 rounded-full border border-line bg-surface pl-5 pr-2 cursor-pointer hover:border-ink-400 transition-colors"
                        >
                            <CalendarDays aria-hidden size={18} className="text-muted" />
                            <span>
                                <span className="font-semibold">{chipDay(search.start!)} – {chipDay(search.end!)}</span>
                                <span className="text-muted"> · {times ?? 'Any time'}</span>
                            </span>
                            <span className="h-10 px-4 inline-flex items-center rounded-full bg-subtle text-sm font-medium group-hover:bg-cream-200 transition-colors">
                                Change
                            </span>
                        </button>
                    </div>
                )}
                {searched && (
                    <p className="mt-2 sm:mt-3 text-center">
                        <button
                            type="button"
                            onClick={clearAll}
                            className="text-sm text-muted underline underline-offset-4 hover:text-ink cursor-pointer"
                        >
                            Clear dates and show every car
                        </button>
                    </p>
                )}
            </div>

            {problem && (
                <div role="status" className="mt-6 max-w-2xl mx-auto rounded-xl border border-line bg-surface px-5 py-4">
                    <p className="font-semibold">{problemMessage(problem, search)}</p>
                    <p className="mt-1 text-sm text-muted">
                        Every car is below in the meantime. Questions? Text us at{' '}
                        <a href={CONTACT_SMS_HREF} className="font-medium text-ink underline underline-offset-4">{CONTACT_PHONE}</a>.
                    </p>
                </div>
            )}

            {free.length > 0 && (
                <div className="mt-6 sm:mt-10 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {free.map((car) => (
                        <CarCard
                            key={car.id}
                            car={car}
                            search={problem ? undefined : search}
                            trip={car.trip}
                            rating={ratings.get(car.id)}
                            showDates={false}
                        />
                    ))}
                </div>
            )}

            {/* Taken cars stay on the page, after the free ones, each offering the
                nearest trip of the same length. With only nine cars, one that
                silently vanishes reads as gone for good. */}
            {booked.length > 0 && (
                <section className={free.length > 0 ? 'mt-14' : 'mt-8 sm:mt-10'} aria-labelledby={free.length > 0 ? 'fleet-booked' : undefined}>
                    {free.length > 0 && (
                        <div className="mb-6">
                            <h2 id="fleet-booked" className="text-2xl font-bold">Booked for your dates</h2>
                            <p className="mt-1 text-sm text-muted">Each shows the nearest dates of the same length it’s free.</p>
                        </div>
                    )}
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                        {booked.map((car) => (
                            <CarCard
                                key={car.id}
                                car={car}
                                search={search}
                                booked={{ nextFree: car.nextFree }}
                                rating={ratings.get(car.id)}
                            />
                        ))}
                    </div>
                </section>
            )}
        </div>
    )
}
