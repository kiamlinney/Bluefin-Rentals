import { useRef, useState } from "react"
import { Calendar } from "lucide-react"
import { TripCalendar } from "@/components/TripCalendar.tsx"
import { fieldInputClass } from "@/components/checkout/field-styles.ts"
import { dateKeyToLocalDate, toDateKey } from "@/lib/pricing.ts"
import { formatDateKey } from "@/lib/dates.ts"
import { cn } from "@/lib/utils.ts"

// One date, picked on the same calendar as a trip's dates (TripCalendar,
// mode="date"): an anchored popover on desktop, a bottom sheet on phones.
// Every date field on the site uses it (Liam, 2026-12-04: no native date
// inputs anywhere); tests/no-native-date-inputs.test.ts keeps it that way.
// It re-themes to the admin greys inside .admin-shell, like every token.

export function DatePicker({
    value,
    onChange,
    placeholder = "Select a date",
    sheetTitle = "Choose a date",
    minDate,
    maxDate,
    defaultMonth,
    captionDropdowns = false,
    hasError = false,
    disabled = false,
    id,
    describedBy,
    ariaLabel,
    className,
}: {
    /** 'YYYY-MM-DD', or '' when unset. */
    value: string
    onChange: (value: string) => void
    placeholder?: string
    /** The heading of the phone's bottom sheet. */
    sheetTitle?: string
    /** Earliest selectable day. Without one, the calendar starts today. */
    minDate?: Date
    /** Latest selectable day. */
    maxDate?: Date
    /** The month shown when nothing is picked yet. */
    defaultMonth?: Date
    /** Month and year dropdowns in the caption, for jumping years. */
    captionDropdowns?: boolean
    hasError?: boolean
    disabled?: boolean
    id?: string
    /** The id of the field's error or hint, for screen readers. */
    describedBy?: string
    /** For a field with no visible label. */
    ariaLabel?: string
    /** Replaces the guest field style, for forms with their own (admin). */
    className?: string
}) {
    const [isOpen, setIsOpen] = useState(false)
    const triggerRef = useRef<HTMLButtonElement>(null)

    // dateKeyToLocalDate, not `new Date(value)`: the Date constructor reads a
    // date-only string as UTC midnight, which lands on the day before in every
    // US timezone, so the calendar would highlight the wrong day.
    const selected = dateKeyToLocalDate(value) ?? undefined

    const label = value
        ? formatDateKey(value, { month: "long", day: "numeric", year: "numeric" })
        : placeholder

    return (
        <div className="relative">
            <button
                ref={triggerRef}
                id={id}
                type="button"
                disabled={disabled}
                aria-haspopup="dialog"
                aria-expanded={isOpen}
                aria-invalid={hasError || undefined}
                aria-describedby={describedBy}
                aria-label={ariaLabel ? `${ariaLabel}: ${label}` : undefined}
                onClick={() => setIsOpen((o) => !o)}
                className={cn(
                    className ?? fieldInputClass(hasError),
                    "flex items-center justify-between gap-2 text-left cursor-pointer disabled:opacity-50",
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
                sheetTitle={sheetTitle}
                captionDropdowns={captionDropdowns}
                value={selected}
                minDate={minDate}
                maxDate={maxDate}
                defaultMonth={defaultMonth}
                onSelectDate={(date) => {
                    onChange(toDateKey(date))
                    setIsOpen(false)
                    triggerRef.current?.focus()
                }}
            />
        </div>
    )
}
