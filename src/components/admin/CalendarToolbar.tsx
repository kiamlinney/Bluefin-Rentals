import { useState, type ReactNode } from "react";
import { Search } from "lucide-react";
import { FleetSearchField, ListingStatusFilter, SortFilter, VehicleFilter } from "@/components/admin/FleetFilters.tsx";
import type { CarSort, FleetCar, ListingStatus } from "@/lib/fleet-view.ts";
import { cn } from "@/lib/utils";

export type CalendarFilters = {
    q: string
    sort: CarSort
    status: ListingStatus[]
    cars: number[]
}

export function CalendarToolbar({
    filters,
    onChange,
    vehicleChoices,
    actions,
}: {
    filters: CalendarFilters
    onChange: (patch: Partial<CalendarFilters>) => void
    /** The cars the Vehicle filter offers: the ones the listing filter allows. */
    vehicleChoices: readonly FleetCar[]
    actions?: ReactNode
}) {
    // Phones get one row of small chips, with search behind an icon that opens
    // the field on its own row underneath (open already when a search is set).
    // From md up the field sits in the row as before.
    const [searchOpen, setSearchOpen] = useState(filters.q !== '')
    return (
        <div className="mb-2 md:mb-4">
            <div className="flex flex-wrap items-start gap-1.5 md:gap-3">
                <button
                    type="button"
                    onClick={() => setSearchOpen(o => !o)}
                    aria-expanded={searchOpen}
                    aria-label="Search vehicles"
                    className={cn(
                        'md:hidden flex items-center rounded-lg border px-2 py-1.5 cursor-pointer',
                        searchOpen || filters.q ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 text-gray-700',
                    )}
                >
                    <Search size={14} />
                </button>
                <FleetSearchField value={filters.q} onChange={q => onChange({ q })} className="hidden md:flex md:w-72" />
                <SortFilter value={filters.sort} onChange={sort => onChange({ sort })} />
                <ListingStatusFilter value={filters.status} onChange={status => onChange({ status })} />
                <VehicleFilter cars={vehicleChoices} value={filters.cars} onChange={cars => onChange({ cars })} />

                {/* Page actions, pushed to the right edge */}
                {actions && <div className="ml-auto">{actions}</div>}
            </div>
            {searchOpen && (
                <FleetSearchField value={filters.q} onChange={q => onChange({ q })} className="md:hidden mt-2 w-full" />
            )}
        </div>
    )
}
