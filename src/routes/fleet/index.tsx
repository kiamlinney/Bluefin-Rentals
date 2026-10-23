import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useMemo } from 'react'
import CarCard, { type CarCardTrip } from "@/components/CarCard.tsx";
import { getCars, getAvailableCars, getReviews } from "@/lib/db.ts";
import { ratingsByCar } from '@/lib/reviews'
import { SearchBar } from "@/components/SearchBar";
import { Car, type PublicReview } from "@/types.ts";
import { absoluteUrl } from '@/lib/site'
import { seoMeta } from '@/lib/business'
import { isBusinessSlot } from '@/lib/availability'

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
                'Browse every car available from Bluefin Rentals in the Twin Cities — sedans, hybrids, and SUVs with daily pricing and instant online booking.',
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
        const { start, end, startTime, endTime } = deps

        // Date keys, both inclusive, plus any times chosen. The server judges
        // them with the car page's own rules (searchRangeIsBookable), so /fleet
        // can't list a car the car page then refuses for these dates and times.
        //
        // Reviews only feed each card's rating, so a failed read drops the
        // ratings rather than the fleet.
        const [cars, reviews] = await Promise.all([
            !start || !end ? getCars() : getAvailableCars({ data: { start, end, startTime, endTime } }),
            getReviews({ data: {} }).catch(() => [] as PublicReview[]),
        ])
        return { cars, reviews }
    },
    component: Fleet,
})

function Fleet() {
    // A car carries `trip` when the search has dates and both times: its total
    // for that trip, as its car page will quote it (getAvailableCars).
    const { cars, reviews } = Route.useLoaderData() as { cars: (Car & { trip?: CarCardTrip })[]; reviews: PublicReview[] }
    const search = Route.useSearch() as FleetSearch
    const navigate = useNavigate()
    const ratings = useMemo(() => ratingsByCar(reviews), [reviews])

    const hasDates = !!search.start && !!search.end

    function clearAll() {
        void navigate({ to: '/fleet', search: {} })
    }

    return (
        <div className="max-w-7xl mx-auto px-4 py-8">
            <div className="flex items-center gap-3 mb-8 flex-wrap">
                {/* Keyed on the URL so Clear (or Back) resets the fields, which
                    the bar otherwise only reads once, on mount. */}
                <SearchBar
                    key={`${search.start}|${search.end}|${search.startTime}|${search.endTime}`}
                    className="sm:mx-0"
                    initial={search}
                />
                <button
                    onClick={clearAll}
                    className="h-10 sm:h-16 px-5 rounded-full border border-line bg-surface text-sm font-medium hover:bg-subtle cursor-pointer"
                >
                    Clear
                </button>
            </div>

            {/*<h1 className="text-3xl sm:text-5xl mt-6 sm:mt-8 mb-4">Our Fleet ({cars.length})</h1>*/}

            {hasDates && cars.length === 0 ? (
                <div className="rounded-xl border border-line bg-surface p-6">
                    <div className="text-lg font-semibold mb-1">No cars available for your dates</div>
                    <div className="text-sm text-muted">
                        Try adjusting your pick-up or return dates. You can also click <button onClick={clearAll} className="underline font-medium">Clear</button> to see all cars.
                    </div>
                </div>
            ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {cars.map((car) => (
                        <CarCard key={car.id} car={car} search={search} trip={car.trip} rating={ratings.get(car.id)} />
                    ))}
                </div>
            )}


        </div>
    )
}