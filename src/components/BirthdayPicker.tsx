import { useRef, useState } from "react"
import { Calendar } from "lucide-react"
import { TripCalendar } from "@/components/TripCalendar.tsx"
import { fieldInputClass } from "@/components/checkout/field-styles.ts"
import { MIN_DRIVER_AGE_YEARS } from "@/lib/additional-drivers.ts"
import { dateKeyToLocalDate, toDateKey } from "@/lib/pricing.ts"
import { formatDateKey } from "@/lib/dates.ts"
import { cn } from "@/lib/utils.ts"

// A date of birth, picked on the same calendar as a trip's dates (TripCalendar,
// mode="date"): an anchored popover on desktop, a bottom sheet on phones. Month
// and year are dropdowns in the caption, so reaching 1995 is one tap rather
// than three hundred on the back arrow.

// The oldest year offered. A renter born before this is not a case worth
// carrying a longer list for.
const EARLIEST_BIRTH_YEAR = 1920

function yearsAgo(years: number): Date {
    const d = new Date()
    d.setFullYear(d.getFullYear() - years)
    d.setHours(0, 0, 0, 0)
    return d
}

export function BirthdayPicker({
    value,
    onChange,
    hasError = false,
    id,
    describedBy,
}: {
    /** 'YYYY-MM-DD', or '' when unset. */
    value: string
    onChange: (value: string) => void
    hasError?: boolean
    id?: string
    /** The id of the field's error or hint, for screen readers. */
    describedBy?: string
}) {
    const [isOpen, setIsOpen] = useState(false)
    const triggerRef = useRef<HTMLButtonElement>(null)

    // dateKeyToLocalDate, not `new Date(value)`: the Date constructor reads a
    // date-only string as UTC midnight, which lands on the day before in every
    // US timezone — the picker would highlight the 14th for a birthday of the 15th.
    const selected = dateKeyToLocalDate(value) ?? undefined

    const label = value
        ? formatDateKey(value, { month: "long", day: "numeric", year: "numeric" })
        : "Select your date of birth"

    return (
        <div className="relative">
            <button
                ref={triggerRef}
                id={id}
                type="button"
                aria-haspopup="dialog"
                aria-expanded={isOpen}
                aria-invalid={hasError || undefined}
                aria-describedby={describedBy}
                onClick={() => setIsOpen((o) => !o)}
                className={cn(
                    fieldInputClass(hasError),
                    "flex items-center justify-between gap-2 text-left cursor-pointer",
                    value ? "text-ink" : "text-muted",
                )}
            >
                {label}
                <Calendar size={16} aria-hidden="true" className="text-muted flex-shrink-0" />
            </button>

            <TripCalendar
                mode="date"
                open={isOpen}
                onClose={() => setIsOpen(false)}
                triggerRef={triggerRef}
                sheetTitle="Date of birth"
                captionDropdowns
                value={selected}
                minDate={new Date(EARLIEST_BIRTH_YEAR, 0, 1)}
                // Renters must be adults; the minimum age itself is checked
                // against the trip's start, with its own message, by the form.
                maxDate={yearsAgo(18)}
                // Opens on the month the youngest guest who can rent was born
                // in, rather than on one nobody old enough was.
                defaultMonth={yearsAgo(MIN_DRIVER_AGE_YEARS)}
                onSelectDate={(date) => {
                    onChange(toDateKey(date))
                    setIsOpen(false)
                    triggerRef.current?.focus()
                }}
            />
        </div>
    )
}
