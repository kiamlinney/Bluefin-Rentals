import { DatePicker } from "@/components/DatePicker.tsx"
import { MIN_DRIVER_AGE_YEARS } from "@/lib/additional-drivers.ts"

// A date of birth, on the site's one date picker (DatePicker, on TripCalendar):
// an anchored popover on desktop, a bottom sheet on phones. Month and year are
// dropdowns in the caption, so reaching 1995 is one tap rather than three
// hundred on the back arrow.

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
    placeholder = "Select your date of birth",
}: {
    /** 'YYYY-MM-DD', or '' when unset. */
    value: string
    onChange: (value: string) => void
    hasError?: boolean
    id?: string
    /** The id of the field's error or hint, for screen readers. */
    describedBy?: string
    placeholder?: string
}) {
    return (
        <DatePicker
            value={value}
            onChange={onChange}
            hasError={hasError}
            id={id}
            describedBy={describedBy}
            placeholder={placeholder}
            sheetTitle="Date of birth"
            captionDropdowns
            minDate={new Date(EARLIEST_BIRTH_YEAR, 0, 1)}
            // Renters must be adults; the minimum age itself is checked
            // against the trip's start, with its own message, by the form.
            maxDate={yearsAgo(18)}
            // Opens on the month the youngest guest who can rent was born
            // in, rather than on one nobody old enough was.
            defaultMonth={yearsAgo(MIN_DRIVER_AGE_YEARS)}
        />
    )
}
