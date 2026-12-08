import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { CalendarDays, ChevronDown, Search } from 'lucide-react'
import { SHEET_QUERY, TripCalendar } from '@/components/TripCalendar.tsx'
import { businessTimeSlots, earliestStartMinutesToday, MIN_TRIP_MINUTES, slotValue } from '@/lib/availability.ts'
import type { RangeFocus } from '@/lib/date-range.ts'
import { formatTripDays } from '@/lib/dates.ts'
import { to12Hour } from '@/lib/business.ts'
import {
    addDays,
    dateKeyToLocalDate,
    getTripDurationMinutes,
    timeToMinutes,
    toDateKey,
    todayInBusinessTz,
} from '@/lib/pricing.ts'
import { cn } from '@/lib/utils.ts'
import { Spinner } from '@/components/Spinner.tsx'

// What a caller may hand us as a starting value. Dates arrive from the URL as
// 'YYYY-MM-DD' keys, so strings are accepted alongside real Dates; times are
// 'H:mm' slots, already validated by the route.
export type SearchBarInitial = {
    start?: Date | string | null
    end?: Date | string | null
    startTime?: string
    endTime?: string
}

function coerceDate(v: Date | string | null | undefined): Date | null {
    if (!v) return null
    if (v instanceof Date) return isNaN(v.getTime()) ? null : v
    // Strings are 'YYYY-MM-DD' keys from the URL. Anything else is rejected
    // rather than guessed at — `new Date(str)` on a full ISO instant would
    // parse as UTC and land on the previous day west of Greenwich.
    return dateKeyToLocalDate(v)
}

// "Thu, Oct 29", the way the car page writes a day. Pinned locale: the fleet
// page feeds `initial` during SSR, so an unpinned toLocaleDateString would
// format with Node's default locale on the server and the browser's on the
// client — a React hydration mismatch.
function formatTriggerDate(d: Date) {
    return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
}

const SLOTS = businessTimeSlots()
const slotLabel = (value: string) => SLOTS.find(s => s.value === value)?.label

// Which popover is open. One value, so the calendar and the two time lists can
// never be open together.
type OpenPanel = 'dates' | 'startTime' | 'endTime' | null

export function SearchBar({
                              initial,
                              className = '',
                              openOnMount = false,
                              makeRoomForCalendar,
                              onCalendarClose,
                          }: {
    initial?: SearchBarInitial
    className?: string
    /** /fleet's Change chip swaps in the bar with its calendar already open. */
    openOnMount?: boolean
    /**
     * The homepage slides the bar up when the calendar wouldn't fit under it,
     * before the calendar shows (TripCalendar's `makeRoom`), and back down on
     * close.
     */
    makeRoomForCalendar?: (roomNeeded: number) => Promise<void> | void
    onCalendarClose?: () => void
}) {
    const navigate = useNavigate()

    const [start, setStart] = useState<Date | null>(coerceDate(initial?.start))
    const [end, setEnd] = useState<Date | null>(coerceDate(initial?.end))
    // '' until chosen, the car page's convention. Times are optional: a search
    // needs only the dates, and a time narrows it when given.
    const [startTime, setStartTime] = useState(initial?.startTime ?? '')
    const [endTime, setEndTime] = useState(initial?.endTime ?? '')
    const [open, setOpen] = useState<OpenPanel>(openOnMount ? 'dates' : null)
    // Which end of the range the next calendar click sets: the field the
    // calendar was opened from, then whichever end is still owed.
    const [focus, setFocus] = useState<RangeFocus>('start')

    const canSearch = !!start && !!end

    // The whole bar counts as the calendar's trigger, so moving between From
    // and Until (or onto a time) isn't an outside click that closes it.
    const barRef = useRef<HTMLDivElement>(null)

    // Stable so TripCalendar's listener effect doesn't resubscribe each render.
    const closeCalendar = useCallback(() => setOpen(cur => (cur === 'dates' ? null : cur)), [])

    function toggleDates(field: RangeFocus) {
        if (open === 'dates' && focus === field) {
            setOpen(null)
            return
        }
        // Until with no From yet still picks the start first, so highlight
        // the field the click will actually fill.
        setFocus(field === 'end' && !start ? 'start' : field)
        setOpen('dates')
    }

    // ── Time rules ───────────────────────────────────────────────────────────
    // The same two the car page applies before it will price a trip: no start
    // inside today's lead time, and nothing under 24 hours.
    const startKey = start ? toDateKey(start) : null
    const endKey = end ? toDateKey(end) : null

    const startBlocked = useCallback((value: string) => {
        if (!startKey) return false
        const now = new Date()
        if (startKey !== todayInBusinessTz(now)) return false
        const floor = earliestStartMinutesToday(now)
        return floor === null || timeToMinutes(value) < floor
    }, [startKey])

    const tooShort = useCallback((from: string, to: string) => {
        if (!startKey || !endKey || !from || !to) return false
        return getTripDurationMinutes(startKey, from, endKey, to) < MIN_TRIP_MINUTES
    }, [startKey, endKey])

    const startOptions = useMemo(
        () => SLOTS.map(s => ({ ...s, disabled: startBlocked(s.value) || tooShort(s.value, endTime) })),
        [startBlocked, tooShort, endTime],
    )
    const endOptions = useMemo(
        () => SLOTS.map(s => ({ ...s, disabled: tooShort(startTime, s.value) })),
        [tooShort, startTime],
    )

    // Why some slots are greyed, said once at the top of the list, like the
    // car page's time notes. A list of disabled times with no reason reads as
    // the car being busy.
    const startNote = useMemo(() => {
        if (startKey && SLOTS.some(s => startBlocked(s.value))) {
            const floor = earliestStartMinutesToday()
            return floor === null ? 'Pickups today have finished.' : `Today’s first pickup is ${to12Hour(slotValue(floor))}.`
        }
        return startOptions.some(o => o.disabled) ? 'Trips are at least 24 hours.' : undefined
    }, [startKey, startBlocked, startOptions])
    const endNote = endOptions.some(o => o.disabled) ? 'Trips are at least 24 hours.' : undefined

    // A date change can strand a chosen time (pick 10:00 AM, then move the
    // start to today). It's cleared rather than snapped to the nearest slot:
    // every time shown is one the guest chose. When the trip comes out too
    // short it's the end that goes, since the end follows the start.
    useEffect(() => {
        const keptStart = startTime && startBlocked(startTime) ? '' : startTime
        if (keptStart !== startTime) setStartTime(keptStart)
        if (endTime && tooShort(keptStart, endTime)) setEndTime('')
    }, [startTime, endTime, startBlocked, tooShort])

    function chooseStartTime(value: string) {
        setStartTime(value)
        // Same hand-off as the car page: the end time is next while it's owed.
        setOpen(value && !endTime ? 'endTime' : null)
    }

    function reset() {
        setStart(null)
        setEnd(null)
        setStartTime('')
        setEndTime('')
        setFocus('start')
    }

    // While the results load. The pressed Search button spins and reads
    // "Searching…", the phone sheet stays open until the results are in, and
    // the bar's own button is disabled with a spinner too (Liam, 2026-12-07,
    // on an iPhone: the sheet closed at once onto the old page, and he thought
    // he had to press the bar's Search as well).
    const [searching, setSearching] = useState(false)

    async function handleSearch() {
        if (!start || !end || searching) return
        setSearching(true)
        // Navigate with URL as the source of truth. Bare 'YYYY-MM-DD' keys
        // rather than toISOString(): a full UTC instant shifts the calendar day
        // by one for anyone west of Greenwich, and the car page has to read
        // these back as the days the customer actually clicked.
        try {
            await navigate({
                to: '/fleet',
                search: () => ({
                    start: toDateKey(start),
                    end: toDateKey(end),
                    startTime: startTime || undefined,
                    endTime: endTime || undefined,
                }),
            })
        } finally {
            setSearching(false)
            setOpen(null)
        }
    }

    const datesOpen = open === 'dates'

    // Read when the calendar opens, as TripCalendar does: on a phone it's a
    // bottom sheet holding the times and Search as well, so the whole search
    // happens in one place and one tap runs it.
    const inSheet = datesOpen && typeof window !== 'undefined' && window.matchMedia(SHEET_QUERY).matches

    // Which of the sheet's two time lists is open. Separate from `open`, which
    // stays 'dates' for as long as the sheet is up. Reset when the sheet
    // closes, so it never reopens with a list already showing.
    const [sheetTime, setSheetTime] = useState<'start' | 'end' | null>(null)
    useEffect(() => {
        if (!datesOpen) setSheetTime(null)
    }, [datesOpen])

    // Once today's last pickup is out of reach, the calendar starts tomorrow
    // rather than offering a day no search can use. Only read while open.
    const firstDay = useMemo(() => {
        if (!datesOpen || earliestStartMinutesToday() !== null) return undefined
        return dateKeyToLocalDate(addDays(todayInBusinessTz(), 1)) ?? undefined
    }, [datesOpen])

    useEffect(() => {
        if (!datesOpen) onCalendarClose?.()
    }, [datesOpen, onCalendarClose])

    // The phone row's two lines: the days, then the times.
    const tripDays = startKey && endKey ? formatTripDays(startKey, endKey) : startKey ? `${formatTriggerDate(start!)} –` : null
    const tripTimes = startTime || endTime
        ? `${startTime ? to12Hour(startTime) : 'Any time'} – ${endTime ? to12Hour(endTime) : 'any time'}`
        : 'Any time'

    return (
        <div
            ref={barRef}
            className={cn(
                // text-ink is explicit because this also sits on the homepage video,
                // where the surrounding copy is white.
                // text-left for the same reason: on phones the homepage hero
                // centres its text, and text alignment is inherited.
                'relative w-full max-w-3xl mx-auto bg-surface text-ink text-left shadow-lg border border-line',
                'flex items-stretch rounded-full h-16',
                className,
            )}
            role="search"
            aria-label="Trip search"
        >
            {/* Phones: one row, the trip so far and a search button. The fields
                live in the sheet the row opens. */}
            <button
                type="button"
                aria-haspopup="dialog"
                aria-expanded={datesOpen}
                onClick={() => toggleDates(start && !end ? 'end' : 'start')}
                className="sm:hidden min-w-0 flex-1 m-1.5 mr-0 rounded-full pl-4 pr-2 flex items-center gap-3 text-left cursor-pointer hover:bg-subtle transition-colors"
            >
                <CalendarDays aria-hidden size={20} className="shrink-0 text-muted" />
                <span className="min-w-0 flex flex-col leading-tight">
                    <span className={cn('text-base font-semibold truncate', !tripDays && 'font-normal text-muted')}>
                        {tripDays ?? 'Add dates'}
                    </span>
                    {tripDays && <span className="text-sm text-muted truncate">{tripTimes}</span>}
                </span>
            </button>

            <SearchField
                label="From"
                className="hidden sm:flex"
                date={start}
                dateActive={datesOpen && focus === 'start'}
                onDateClick={() => toggleDates('start')}
                time={startTime}
                timeOpen={open === 'startTime'}
                onTimeOpenChange={o => setOpen(cur => (o ? 'startTime' : cur === 'startTime' ? null : cur))}
                timeOptions={startOptions}
                timeNote={startNote}
                onTimeChange={chooseStartTime}
            />

            <SearchField
                label="Until"
                className="hidden sm:flex border-l border-line"
                date={end}
                dateActive={datesOpen && focus === 'end'}
                onDateClick={() => toggleDates('end')}
                time={endTime}
                timeOpen={open === 'endTime'}
                onTimeOpenChange={o => setOpen(cur => (o ? 'endTime' : cur === 'endTime' ? null : cur))}
                timeOptions={endOptions}
                timeNote={endNote}
                onTimeChange={value => { setEndTime(value); setOpen(null) }}
            />

            <TripCalendar
                mode="range"
                numberOfMonths={2}
                open={datesOpen}
                onClose={closeCalendar}
                triggerRef={barRef}
                startDate={start ?? undefined}
                endDate={end ?? undefined}
                minDate={firstDay}
                focus={focus}
                onSelectRange={(range, nextFocus) => {
                    setStart(range.start ?? null)
                    setEnd(range.end ?? null)
                    setFocus(nextFocus)
                }}
                sheetTitle="Your trip"
                makeRoom={makeRoomForCalendar}
                // Stretched across the whole bar, under it.
                className="right-0 mt-3 z-50"
                footer={inSheet ? (
                    <div className="w-full flex flex-col gap-3">
                        <div className="grid grid-cols-2 gap-3">
                            <SheetTimeSelect
                                label="From"
                                value={startTime}
                                options={startOptions}
                                note={startNote}
                                open={sheetTime === 'start'}
                                onOpenChange={o => setSheetTime(cur => (o ? 'start' : cur === 'start' ? null : cur))}
                                // The same hand-off as the bar: Until is next while it's owed.
                                onChange={value => {
                                    setStartTime(value)
                                    setSheetTime(value && !endTime ? 'end' : null)
                                }}
                            />
                            <SheetTimeSelect
                                label="Until"
                                value={endTime}
                                options={endOptions}
                                note={endNote}
                                open={sheetTime === 'end'}
                                onOpenChange={o => setSheetTime(cur => (o ? 'end' : cur === 'end' ? null : cur))}
                                onChange={setEndTime}
                            />
                        </div>
                        <div className="flex items-center justify-between gap-3">
                            <button
                                type="button"
                                className="text-sm font-medium px-4 h-11 rounded-full text-muted hover:text-ink cursor-pointer"
                                onClick={reset}
                            >
                                Reset
                            </button>
                            <button
                                type="button"
                                disabled={!canSearch || searching}
                                onClick={handleSearch}
                                className={cn(
                                    'h-12 flex-1 max-w-56 rounded-full flex items-center justify-center gap-2 font-semibold',
                                    canSearch
                                        ? 'bg-brand text-on-brand hover:bg-pine-800 cursor-pointer'
                                        : 'bg-cream-300 text-muted cursor-not-allowed',
                                )}
                            >
                                {searching ? <Spinner size={18} /> : <Search aria-hidden size={18} strokeWidth={2.5} />}
                                {searching ? 'Searching…' : canSearch ? 'Search' : start ? 'Pick a return date' : 'Pick your dates'}
                            </button>
                        </div>
                    </div>
                ) : (
                    <>
                        <button
                            type="button"
                            className="text-sm font-medium px-4 py-2 rounded-full text-muted hover:text-ink cursor-pointer"
                            onClick={reset}
                        >
                            Reset
                        </button>
                        <button
                            type="button"
                            className="text-sm font-semibold px-5 py-2 rounded-full bg-brand text-on-brand hover:bg-pine-800 cursor-pointer"
                            onClick={closeCalendar}
                        >
                            Save
                        </button>
                    </>
                )}
            />

            {/* Search. A round icon button, with its label screen-reader-only.
                On a phone with no dates yet it opens the sheet instead, since
                there's nothing to search. */}
            <div className="pr-1.5 pl-1 sm:pr-2 flex items-center justify-center">
                <button
                    type="button"
                    disabled={!canSearch || searching}
                    onClick={handleSearch}
                    className={cn(
                        'hidden sm:flex h-12 w-12 rounded-full items-center justify-center transition-transform shadow-md',
                        // Near-white text on the
                        // light disabled fill was barely readable.
                        canSearch
                            ? 'bg-brand text-on-brand hover:bg-pine-800 hover:scale-101 cursor-pointer disabled:hover:scale-100'
                            : 'bg-cream-300 text-muted cursor-not-allowed',
                    )}
                >
                    {searching ? <Spinner size={18} /> : <Search size={18} strokeWidth={2.5} />}
                    <span className="sr-only">{searching ? 'Searching…' : 'Search'}</span>
                </button>
                <button
                    type="button"
                    disabled={searching}
                    onClick={() => (canSearch ? handleSearch() : toggleDates('start'))}
                    className="sm:hidden h-12 w-12 rounded-full flex items-center justify-center bg-brand text-on-brand shadow-md cursor-pointer"
                >
                    {searching ? <Spinner size={18} /> : <Search size={18} strokeWidth={2.5} />}
                    <span className="sr-only">{searching ? 'Searching…' : canSearch ? 'Search' : 'Add dates'}</span>
                </button>
            </div>
        </div>
    )
}

type TimeOption = { value: string; label: string; disabled: boolean }

// A time inside the phone sheet: our own list, like the car page's, opening
// upward over the calendar since the fields sit at the bottom of the screen.
// It was the phone's native <select> until 2026-11-05. iOS can't open one
// picker menu while another is still closing, so picking From and then
// tapping Until straight away opened Until and shut it again.
function SheetTimeSelect({
    label,
    ...props
}: {
    label: string
    value: string
    options: TimeOption[]
    note?: string
    open: boolean
    onOpenChange: (open: boolean) => void
    onChange: (value: string) => void
}) {
    return (
        // `relative` here rather than on TimeSelect, so the list opens above the
        // label as well as the field instead of covering it.
        <div className="relative flex flex-col gap-1">
            <span aria-hidden="true" className="text-xs font-semibold">{label} time</span>
            <TimeSelect variant="sheet" label={`${label} time`} {...props} />
        </div>
    )
}

// One end of the trip: its label, a date button and a time button. The label
// sits inside the date button so the whole column is one target; the time
// button carries an invisible copy of it, so both values line up.
function SearchField({
    label,
    className,
    date,
    dateActive,
    onDateClick,
    time,
    timeOpen,
    onTimeOpenChange,
    timeOptions,
    timeNote,
    onTimeChange,
}: {
    label: string
    className?: string
    date: Date | null
    dateActive: boolean
    onDateClick: () => void
    time: string
    timeOpen: boolean
    onTimeOpenChange: (open: boolean) => void
    timeOptions: TimeOption[]
    timeNote?: string
    onTimeChange: (value: string) => void
}) {
    return (
        <div className={cn('min-w-0 flex-1 items-stretch gap-1 p-1.5 h-full', className)}>
            <button
                type="button"
                aria-haspopup="dialog"
                aria-expanded={dateActive}
                onClick={onDateClick}
                className={cn(
                    'min-w-0 flex-1 rounded-full pl-5 pr-3 flex items-center justify-between gap-2 text-left cursor-pointer transition-colors',
                    dateActive ? 'bg-subtle' : 'hover:bg-subtle',
                )}
            >
                <span className="min-w-0 flex flex-col">
                    <span className="text-xs font-semibold tracking-wide">{label}</span>
                    <span className={cn('text-base truncate', date ? 'text-ink' : 'text-muted')}>
                        {date ? formatTriggerDate(date) : 'Add dates'}
                    </span>
                </span>
                <ChevronDown size={14} className="shrink-0 text-muted" />
            </button>

            <TimeSelect
                label={`${label} time`}
                value={time}
                options={timeOptions}
                note={timeNote}
                open={timeOpen}
                onOpenChange={onTimeOpenChange}
                onChange={onTimeChange}
            />
        </div>
    )
}

// A borderless cousin of the car page's TimeDropdown, plus an "Any time" row,
// since a time here is optional and choosing one shouldn't be a one-way door.
// The 'sheet' variant is the phone sheet's: a bordered field like the car
// page's, 44px rows, and the list opening upward.
function TimeSelect({
    label,
    value,
    options,
    note,
    open,
    onOpenChange,
    onChange,
    variant = 'bar',
}: {
    label: string
    value: string
    options: TimeOption[]
    note?: string
    open: boolean
    onOpenChange: (open: boolean) => void
    onChange: (value: string) => void
    variant?: 'bar' | 'sheet'
}) {
    const sheet = variant === 'sheet'
    const ref = useRef<HTMLDivElement>(null)
    const listRef = useRef<HTMLDivElement>(null)

    // `mousedown`, like TripCalendar: when choosing a start time opens the end
    // list, that mousedown is over before this listener attaches.
    useEffect(() => {
        if (!open) return
        function onDocumentMouseDown(e: MouseEvent) {
            if (!ref.current?.contains(e.target as Node)) onOpenChange(false)
        }
        function onKeyDown(e: KeyboardEvent) {
            if (e.key === 'Escape') onOpenChange(false)
        }
        document.addEventListener('mousedown', onDocumentMouseDown)
        document.addEventListener('keydown', onKeyDown)
        return () => {
            document.removeEventListener('mousedown', onDocumentMouseDown)
            document.removeEventListener('keydown', onKeyDown)
        }
    }, [open, onOpenChange])

    // Centre the chosen slot (or the first one on offer) by setting the list's
    // own scrollTop. scrollIntoView would scroll the window too. "Any time"
    // doesn't count as chosen here: with the morning greyed out it left the
    // list showing only greyed slots. When nothing is greyed the first slot
    // sits at the top, the scroll clamps to 0, and "Any time" stays in view.
    useEffect(() => {
        const list = listRef.current
        if (!open || !list) return
        const target =
            list.querySelector<HTMLElement>('[data-slot][data-selected="true"]')
            ?? list.querySelector<HTMLElement>('[data-slot][data-disabled="false"]')
        if (target) list.scrollTop = target.offsetTop - (list.clientHeight - target.offsetHeight) / 2
    }, [open])

    const chosen = value ? options.find(o => o.value === value)?.label ?? slotLabel(value) : undefined

    return (
        <div ref={ref} className={sheet ? undefined : 'relative shrink-0 w-32'}>
            <button
                type="button"
                aria-haspopup="listbox"
                aria-expanded={open}
                aria-label={chosen ? `${label}: ${chosen}` : `${label} (optional)`}
                onClick={() => onOpenChange(!open)}
                className={cn(
                    'w-full flex items-center justify-between gap-2 text-left cursor-pointer transition-colors',
                    sheet
                        ? cn('h-11 rounded-lg border bg-surface pl-3 pr-3', open ? 'border-ink-400' : 'border-line')
                        : cn('h-full rounded-full pl-4 pr-3', open ? 'bg-subtle' : 'hover:bg-subtle'),
                )}
            >
                <span className="min-w-0 flex flex-col">
                    {!sheet && <span aria-hidden="true" className="text-xs invisible">&nbsp;</span>}
                    <span className={cn('text-base whitespace-nowrap', chosen ? 'text-ink' : 'text-muted')}>
                        {chosen ?? (sheet ? 'Any time' : 'Add time')}
                    </span>
                </span>
                <ChevronDown size={sheet ? 16 : 14} className={cn('shrink-0 text-muted transition-transform duration-150', open && 'rotate-180')} />
            </button>

            {open && (
                <div
                    ref={listRef}
                    role="listbox"
                    aria-label={label}
                    className={cn(
                        'absolute z-[120] overflow-y-auto border border-line bg-surface pb-1 shadow-xl time-dropdown-scroll',
                        sheet
                            ? 'bottom-full left-0 right-0 mb-2 max-h-72 rounded-lg'
                            : 'top-full right-0 mt-2 w-44 max-h-72 rounded-2xl',
                    )}
                >
                    {note && (
                        <p className="sticky top-0 z-10 bg-surface border-b border-line px-4 py-2 text-xs text-muted">{note}</p>
                    )}
                    <button
                        type="button"
                        role="option"
                        aria-selected={value === ''}
                        data-selected={value === '' ? 'true' : 'false'}
                        onClick={() => { onOpenChange(false); onChange('') }}
                        className={cn(
                            'w-full text-left px-4 mt-1 text-muted cursor-pointer hover:bg-subtle',
                            sheet ? 'py-3 text-base' : 'py-2 text-sm',
                            value === '' && 'font-semibold',
                        )}
                    >
                        Any time
                    </button>
                    {options.map(opt => (
                        <button
                            key={opt.value}
                            type="button"
                            role="option"
                            aria-selected={opt.value === value}
                            aria-disabled={opt.disabled}
                            data-slot
                            data-selected={opt.value === value ? 'true' : 'false'}
                            data-disabled={opt.disabled ? 'true' : 'false'}
                            onClick={() => {
                                // Close before onChange, so a caller that opens
                                // the other list in onChange isn't overridden.
                                if (!opt.disabled) { onOpenChange(false); onChange(opt.value) }
                            }}
                            className={cn(
                                'w-full text-left px-4',
                                // 44px rows in the phone sheet, for a thumb.
                                sheet ? 'py-3 text-base' : 'py-2 text-sm',
                                opt.disabled
                                    ? 'text-ink-400 cursor-not-allowed'
                                    : opt.value === value
                                        ? 'bg-subtle font-semibold cursor-pointer'
                                        : 'hover:bg-subtle cursor-pointer',
                            )}
                        >
                            {opt.label}
                        </button>
                    ))}
                </div>
            )}
        </div>
    )
}
