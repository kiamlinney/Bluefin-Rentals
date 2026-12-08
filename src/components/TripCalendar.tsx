// The one date picker on the customer-facing site. A date of birth uses it too
// (mode="date", through BirthdayPicker), so every calendar a guest sees is
// this one.
//
// Two screens pick trips with it and they need to feel like the same control: the search
// bar picks a whole range in one popover (mode="range"), while the car page's
// booking widget edits the two ends separately (mode="start" / mode="end") so
// each can sit next to its own time dropdown. Both render identically because
// the highlight is driven by the `startDate`/`endDate` *props* rather than by
// DayPicker's own `selected` — which is also what lets the Trip end calendar
// show the already-chosen start date, something two independent single-mode
// pickers could never do.
//
// The component owns the popover panel, the outside-click listener and Escape
// handling. Callers own only the open flag and what a selection means.
//
// On phones the panel isn't anchored to the trigger at all: it's a bottom
// sheet over a dimmed page, with the page's own scroll locked. Anchored, it
// had to share the viewport with whatever sat above the trigger — on a real
// iPhone (shorter than devtools once Safari's toolbars are counted) that left
// room for about one week, and a swipe that missed the calendar's own scroller
// scrolled the page up over it instead.

import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    type ReactNode,
    type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { DayPicker, type ClassNames, type Matcher } from 'react-day-picker'
import 'react-day-picker/style.css'
import type { DateSpan } from '@/lib/availability.ts'
import { nextRange, type PickedRange, type RangeFocus } from '@/lib/date-range.ts'
import { daysBetween, toDateKey } from '@/lib/pricing.ts'
import { cn } from '@/lib/utils.ts'
import { NAV_HEIGHT } from '@/lib/layout.ts'

type TripCalendarBase = {
    open: boolean
    /**
     * Outside-click or Escape. Selecting a day does NOT call this — the caller
     * decides what happens next, which is how the car page can close the start
     * calendar and open the end one in the same gesture.
     */
    onClose: () => void
    /** Excluded from outside-click, so the trigger's own onClick can toggle. */
    triggerRef?: RefObject<HTMLElement | null>
    startDate?: Date
    endDate?: Date
    /** Days this car is already taken. Rendered struck-through and inert. */
    unavailableRanges?: DateSpan[]
    /** Earliest selectable day. Defaults to today at local midnight. */
    minDate?: Date
    defaultMonth?: Date
    numberOfMonths?: number
    footer?: ReactNode
    /** The phone sheet's heading, when "Choose dates" undersells it (the search bar's sheet holds times too). */
    sheetTitle?: string
    /** Position / z-index overrides for the popover panel. */
    className?: string
    /**
     * Called as the popover opens, with the room it needs below the trigger:
     * its natural height plus the gap and the edge margin. A page that moves
     * the trigger to make that room returns a promise that settles once the
     * move is done. The panel stays hidden until then, then places itself and
     * fades in, so it appears where it ends up instead of riding along with the
     * trigger. Return nothing to show it straight away. Never called for the
     * phone sheet. The homepage's search bar is the one user.
     */
    makeRoom?: (roomNeeded: number) => Promise<void> | void
}

// A discriminated union rather than three optional callbacks, so the compiler
// catches a mode/handler mismatch instead of the handler silently never firing.
export type TripCalendarProps = TripCalendarBase &
    (
        | {
              mode: 'range'
              /** Which end the next click sets. See src/lib/date-range.ts. */
              focus?: RangeFocus
              onSelectRange: (range: PickedRange, nextFocus: RangeFocus) => void
          }
        | { mode: 'start'; onSelectStart: (date: Date) => void }
        | { mode: 'end'; onSelectEnd: (date: Date) => void }
        // One date that isn't a trip end: a date of birth (BirthdayPicker).
        // startDate/endDate and unavailableRanges don't apply.
        | {
              mode: 'date'
              value?: Date
              onSelectDate: (date: Date) => void
              /** Latest selectable day. */
              maxDate?: Date
              /** Month and year dropdowns in the caption, for jumping decades. */
              captionDropdowns?: boolean
          }
    )

// Stable identity so the memos below don't invalidate on every render when a
// caller omits the prop.
const NO_SPANS: DateSpan[] = []

// Below Tailwind's `sm`. The day-cell sizes in tripCalendarClassNames switch at
// the same breakpoint, so the bigger cells only ever appear inside the sheet.
export const SHEET_QUERY = '(max-width: 639px)'

// The popover's distance from its trigger (mt-2 / mb-2), and how far it stops
// short of the window's edge ("slightly before the end of the page", not flush).
const GAP = 8
const EDGE_MARGIN = 16

const SHEET_TITLES ={ range: 'Choose dates', start: 'Trip start', end: 'Trip end', date: 'Choose a date' } as const

function todayLocalMidnight(): Date {
    const now = new Date()
    return new Date(now.getFullYear(), now.getMonth(), now.getDate())
}

export const tripCalendarClassNames: Partial<ClassNames> = {
    root: 'p-0 font-sans',
    // The nav is laid over the caption row rather than given a row of its own,
    // so the arrows sit level with the month name and one month's name is
    // centred between them. As its own row it pushed every month down by a
    // blank strip. DayPicker renders the nav inside `months`, hence the
    // `relative` there; pointer-events-none on the full-width strip keeps it
    // from swallowing clicks meant for the caption beneath.
    months: 'relative flex flex-col sm:flex-row gap-8',
    month: 'space-y-2',
    month_caption: 'flex justify-center items-center h-9 relative',
    caption_label: 'text-sm font-semibold text-ink tracking-wide',
    nav: 'absolute inset-x-0 top-0 h-9 flex items-center justify-between pointer-events-none z-10',
    button_previous:
        'pointer-events-auto w-7 h-7 rounded-md border border-line inline-flex items-center justify-center bg-transparent hover:bg-subtle transition-colors cursor-pointer',
    button_next:
        'pointer-events-auto w-7 h-7 rounded-md border border-line inline-flex items-center justify-center bg-transparent hover:bg-subtle transition-colors cursor-pointer',
    month_grid: 'w-full border-collapse',
    weekdays: 'flex',
    // Phones get 44px cells (the sheet is wide enough, and it's a comfortable
    // tap target); the desktop popover keeps its compact 36px.
    weekday: 'w-11 sm:w-9 text-center text-xs font-medium text-muted uppercase tracking-wide pb-1',
    week: 'flex mt-1',
    day: 'w-11 h-11 sm:w-9 sm:h-9 text-center text-sm p-0',

    // Hover changes the background only — never the radius, which belongs to
    // the modifier slots below so the range pill can't reshape under the mouse.
    // The base radius is round so an unselected day still hovers as a circle.
    //
    // Every affordance is gated behind :not(:disabled) rather than being undone
    // afterwards. This slot lands on the <button> while `disabled` below lands
    // on the parent <td>, so tailwind-merge never sees the pair and raw CSS
    // specificity decides — and `hover:text-white` (0,2,0) would beat
    // `[&>button]:text-gray-300` (0,1,1), which is exactly why booked days used
    // to flash white on hover. Not emitting the rule at all has no such tie.
    day_button: [
        'w-11 h-11 sm:w-9 sm:h-9 rounded-full text-sm font-medium text-ink',
        'transition-colors focus:outline-none',
        'not-disabled:cursor-pointer',
        'not-disabled:hover:bg-cream-200',
    ].join(' '),

    today: '[&>button]:underline',

    // Deliberately colour-free and radius-free. In range mode DayPicker sets
    // `selected` on the interior days too, so anything visual here would tie
    // with range_middle at equal specificity and let stylesheet order decide
    // the winner — which is why the middle tint never rendered before.
    selected: '[&>button]:font-semibold',

    // The hover backgrounds are !important on purpose: the base hover above
    // compiles to `.cls:not(:disabled):hover` (0,3,0) while these compile to
    // `.cls > button:hover` (0,2,1), so without it a selected day would turn
    // grey under the mouse and break the pill.
    range_start:
        '[&>button]:rounded-l-full [&>button]:rounded-r-none [&>button]:bg-brand [&>button]:text-on-brand [&>button]:hover:bg-brand!',
    range_middle:
        '[&>button]:rounded-none [&>button]:bg-brand [&>button]:text-on-brand [&>button]:hover:bg-brand!',
    range_end:
        '[&>button]:rounded-r-full [&>button]:rounded-l-none [&>button]:bg-brand [&>button]:text-on-brand [&>button]:hover:bg-brand!',

    // No colour here either — colour belongs to the range_* slots, so a booked
    // day sitting inside a selected range doesn't pit text-white against
    // text-gray-300. Opacity and line-through compose over any background.
    //
    // pointer-events-none is the belt to not-disabled:'s braces: a *focused*
    // disabled day gets aria-disabled but not the disabled attribute, so
    // :not(:disabled) would let hover styles back in for that one cell. It also
    // settles the cursor — with pointer events off the pointer resolves against
    // the <td>, which sets no cursor, so there's no "no entry" symbol.
    disabled: 'cursor-default [&>button]:pointer-events-none [&>button]:opacity-40',
    outside: '[&>button]:text-ink-400 [&>button]:opacity-50',
    hidden: 'invisible',
}

// The caption as month and year dropdowns ('date' mode). Only the visible
// face, `caption_label`, is styled: react-day-picker's stylesheet keeps the real
// <select> (`dropdown`) invisible and stretched over it, and restyling that
// brings the native control back beside the label. The arrows still sit on the
// caption row, at its edges, with the dropdowns centred between them.
const dropdownCaptionClassNames: Partial<ClassNames> = {
    ...tripCalendarClassNames,
    dropdowns: 'inline-flex items-center gap-2',
    caption_label: cn(
        'inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2.5 py-1 text-sm font-semibold text-ink',
        'hover:bg-subtle transition-colors cursor-pointer',
        '[.rdp-dropdown:focus-visible~&]:outline-2 [.rdp-dropdown:focus-visible~&]:outline-ink [.rdp-dropdown:focus-visible~&]:outline-offset-2',
    ),
}

// Two months side by side (the search bar's panel, which spans the whole bar).
// The cells keep their phone size on desktop too, so the pair fills the width.
// Only ever used from sm up: the phone sheet always shows one month.
const twoMonthClassNames: Partial<ClassNames> = {
    ...tripCalendarClassNames,
    months: cn(tripCalendarClassNames.months, 'sm:gap-12'),
    weekday: cn(tripCalendarClassNames.weekday, 'sm:w-11'),
    day: cn(tripCalendarClassNames.day, 'sm:w-11 sm:h-11'),
    day_button: cn(tripCalendarClassNames.day_button, 'sm:w-11 sm:h-11'),
}

// useLayoutEffect warns during SSR ("does nothing on the server"); this
// component's panel is only ever measured client-side (it's null until
// `open`, which starts false), so fall back to useEffect on the server to
// keep that warning out of dev builds.
const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

export const tripCalendarModifierClassNames = {
    booked: '[&>button]:line-through',
    // One selected day rather than a span: either no end chosen yet, or a
    // start and end on the same date. !important so it wins outright over
    // range_start/range_end, which both land on a same-day selection and would
    // otherwise fight over the left and right corners with nothing but
    // stylesheet order to separate them.
    pill: '[&>button]:rounded-full! [&>button]:bg-brand! [&>button]:text-on-brand [&>button]:hover:bg-pine-950!',
}

export function TripCalendar(props: TripCalendarProps) {
    const {
        open,
        onClose,
        triggerRef,
        startDate,
        endDate,
        unavailableRanges = NO_SPANS,
        minDate,
        defaultMonth,
        numberOfMonths = 1,
        footer,
        sheetTitle,
        className,
        makeRoom,
    } = props
    const mode = props.mode
    const title = sheetTitle ?? SHEET_TITLES[mode]
    const dateValue = props.mode === 'date' ? props.value : undefined
    const maxDate = props.mode === 'date' ? props.maxDate : undefined

    const panelRef = useRef<HTMLDivElement>(null)

    // Read at render rather than tracked: the panel only ever opens from a
    // click, so this never runs during SSR, and a phone doesn't cross the
    // breakpoint while a calendar is open.
    //
    // Inside a modal it's always the sheet (a centred card from `sm` up),
    // portalled above the dialog. The anchored popover would sit inside the
    // dialog's scroll box and get clipped, and on phones the sheet used to
    // open *under* the dialog (Add a driver, 2026-12-04), because modals are
    // z-[200] and the sheet was z-[110].
    const inModal = open && !!triggerRef?.current?.closest('[aria-modal="true"]')
    const isSheet = open && typeof window !== 'undefined' && (inModal || window.matchMedia(SHEET_QUERY).matches)

    // Where the panel renders and how tall it's allowed to get. Recomputed
    // every time it opens: the home page's hero centers its content
    // vertically, which can leave less room below the trigger than the
    // calendar naturally needs, and without this the panel used to run past
    // the viewport and get clipped by an ancestor, hiding the Reset/Save
    // footer entirely. Measuring after mount (rather than guessing from CSS
    // alone) is what lets this same component serve triggers anywhere on the
    // page without knowing its surroundings in advance.
    const [placement, setPlacement] = useState<{ anchor: 'below' | 'above'; maxHeight?: number }>(
        { anchor: 'below' },
    )

    // True while `makeRoom`'s promise is pending: the panel is mounted (so it
    // could be measured) but invisible.
    const [waitingForRoom, setWaitingForRoom] = useState(false)

    // Resolved once per mount so a calendar left open across midnight doesn't
    // shift under the customer mid-session.
    const today = useMemo(todayLocalMidnight, [])

    // The end calendar can't go earlier than the start date. Deriving it here
    // rather than at the call site means the two pickers can't disagree.
    const min = useMemo(() => {
        const floor = minDate ?? today
        return mode === 'end' && startDate && startDate > floor ? startDate : floor
    }, [mode, minDate, today, startDate])

    // The trip's OTHER end, when it's already been chosen.
    const oppositeEndpointKey = useMemo(() => {
        if (mode === 'start') return endDate ? toDateKey(endDate) : null
        if (mode === 'end') return startDate ? toDateKey(startDate) : null
        return null
    }, [mode, startDate, endDate])

    // A predicate rather than surgery on the spans: the excluded day can sit
    // anywhere inside a span, and splitting one range into two around it would
    // be more code for the same answer.
    const unavailableMatchers = useMemo<Matcher[]>(() => {
        if (!unavailableRanges.length) return []
        if (oppositeEndpointKey === null) return [...unavailableRanges]

        return [
            (day: Date) => {
                const key = toDateKey(day)
                if (key === oppositeEndpointKey) return false
                return unavailableRanges.some(
                    span => toDateKey(span.from) <= key && key <= toDateKey(span.to),
                )
            },
        ]
    }, [unavailableRanges, oppositeEndpointKey])

    const disabledMatchers = useMemo<Matcher[]>(
        () => [{ before: min }, ...(maxDate ? [{ after: maxDate }] : []), ...unavailableMatchers],
        [min, maxDate, unavailableMatchers],
    )

    const resolvedDefaultMonth = useMemo(() => {
        if (mode === 'date') return dateValue ?? defaultMonth ?? min
        if (defaultMonth) return defaultMonth
        if (mode === 'end') return endDate ?? startDate ?? min
        return startDate ?? min
    }, [defaultMonth, mode, startDate, endDate, min, dateValue])

    const modifiers = useMemo<Record<string, Matcher | Matcher[] | undefined>>(() => {
        const next: Record<string, Matcher | Matcher[]> = {}
        if (mode === 'date') {
            if (dateValue) next.pill = dateValue
            return next
        }
        // Same matchers the disabled set uses, so the strikethrough can never
        // mark a day this picker is willing to accept.
        if (unavailableMatchers.length) next.booked = unavailableMatchers

        // How many calendar days the selection spans, or null if it isn't a
        // pair yet. 0 means start and end landed on the same day.
        const span =
            startDate && endDate
                ? daysBetween(toDateKey(startDate), toDateKey(endDate))
                : null

        if (mode === 'range') {
            // DayPicker owns range_start/range_middle/range_end whenever the
            // selection is a range — setting them here would be overwritten.
            // Ours are the cases it renders badly: no end yet, and a same-day
            // selection, where it marks the cell as both start and end.
            if (startDate && (span === null || span === 0)) next.pill = startDate
            return next
        }

        // Single mode: the highlight comes from the props, so the Trip end
        // calendar shows the chosen start date even though it isn't `selected`.
        // These custom names deliberately collide with DayPicker's reserved
        // ones, which makes them fall through to classNames.range_* and reuse
        // the exact strings range mode uses.
        if (startDate && endDate && span !== null && span > 0) {
            next.range_start = startDate
            next.range_end = endDate
            // Guard: a {after, before} interval whose bounds are equal is
            // treated as an OPEN interval and matches every day *except* that
            // one. Only emit a middle when there's at least one day between.
            if (span > 1) {
                next.range_middle = { after: startDate, before: endDate }
            }
        } else if (startDate) {
            next.pill = startDate
        } else if (endDate) {
            next.pill = endDate
        }

        return next
    }, [mode, startDate, endDate, unavailableMatchers, dateValue])

    // Runs before paint (useLayoutEffect), so a flip never flickers: the panel
    // always mounts anchored below first (both to measure its natural height
    // and because that's the common case), and this only touches state when
    // the trigger doesn't have room for it there.
    //
    // It runs again whenever something around the trigger finishes moving (a
    // CSS transition ending on the trigger or an ancestor). The homepage slides
    // its search bar up when this calendar opens, so the room measured at open
    // is the room *before* that slide; without the second pass the panel
    // stayed clamped and scrolling with plenty of space below it.
    const place = useCallback(() => {
        const trigger = triggerRef?.current
        const panelEl = panelRef.current
        if (!trigger || !panelEl) return

        // An earlier pass may have clamped the panel; measure it unclamped.
        // The result is written back below as well as into state: React only
        // touches `style` when the prop changes, so a pass that arrives at the
        // same clamp as the last one would otherwise leave it cleared.
        panelEl.style.maxHeight = ''
        const triggerRect = trigger.getBoundingClientRect()
        const naturalHeight = panelEl.getBoundingClientRect().height
        const spaceBelow = window.innerHeight - triggerRect.bottom - GAP - EDGE_MARGIN
        // The top of the window isn't all usable: the sticky navbar covers the
        // first NAV_HEIGHT px. Without subtracting it, a calendar flipped
        // above the trigger could run up over the navbar. That happened on
        // phones, where the stacked search bar leaves less room below.
        const spaceAbove = triggerRect.top - NAV_HEIGHT - GAP - EDGE_MARGIN

        // Flip only when the other side fully fits — otherwise flipping just
        // trades "overflows the bottom" for "overlaps whatever's above the
        // trigger" without actually fixing anything. Most triggers have
        // plenty of room below and never reach this branch at all.
        const fitsBelow = naturalHeight <= spaceBelow
        const fitsAbove = naturalHeight <= spaceAbove
        const anchor = !fitsBelow && fitsAbove ? 'above' : 'below'
        const available = anchor === 'above' ? spaceAbove : spaceBelow

        // Neither side may have enough room (a short viewport, or a trigger
        // near the middle of a vertically-centered layout like the home
        // page's hero). Clamping height and scrolling internally beats
        // silently overflowing into whatever ancestor happens to clip it —
        // that's what made Reset/Save unreachable before this existed.
        const maxHeight = naturalHeight > available ? Math.max(available, 200) : undefined
        panelEl.style.maxHeight = maxHeight ? `${maxHeight}px` : ''
        setPlacement({ anchor, maxHeight })
    }, [triggerRef])

    useIsomorphicLayoutEffect(() => {
        if (!open) {
            setPlacement({ anchor: 'below' })
            setWaitingForRoom(false)
            return
        }
        // The sheet is pinned to the bottom of the screen; nothing to place.
        if (isSheet) return

        const panelEl = panelRef.current
        let making: Promise<void> | void = undefined
        if (makeRoom && panelEl) {
            panelEl.style.maxHeight = ''
            making = makeRoom(panelEl.getBoundingClientRect().height + GAP + EDGE_MARGIN)
        }
        if (!making) {
            place()
            return
        }
        // Set here, before paint, so the panel is never seen at the trigger's
        // old position.
        setWaitingForRoom(true)
        let canceled = false
        const reveal = () => {
            if (canceled) return
            place()
            setWaitingForRoom(false)
        }
        making.then(reveal, reveal)
        return () => {
            canceled = true
        }
    }, [open, isSheet, mode, place, makeRoom])

    useEffect(() => {
        if (!open || isSheet) return
        function onTransitionEnd(e: TransitionEvent) {
            const trigger = triggerRef?.current
            if (trigger && e.target instanceof Node && e.target.contains(trigger)) place()
        }
        document.addEventListener('transitionend', onTransitionEnd)
        return () => document.removeEventListener('transitionend', onTransitionEnd)
    }, [open, isSheet, place, triggerRef])

    // With the page behind the sheet unable to scroll, there's nothing for a
    // missed swipe to chain into. The previous value is restored rather than
    // cleared, in case something else had already locked it.
    useEffect(() => {
        if (!isSheet) return
        const previous = document.body.style.overflow
        document.body.style.overflow = 'hidden'
        return () => {
            document.body.style.overflow = previous
        }
    }, [isSheet])

    useEffect(() => {
        if (!open) return

        // Deliberately `mousedown`, not `click` or `pointerdown`. The car page
        // opens the end calendar from the start calendar's onClick; by the time
        // this listener is attached the mousedown that triggered it is already
        // over, so the new panel doesn't immediately dismiss itself. Switching
        // this to a later event in the sequence would break that.
        function onDocumentMouseDown(e: MouseEvent) {
            const target = e.target as Node
            if (panelRef.current?.contains(target)) return
            if (triggerRef?.current?.contains(target)) return
            onClose()
        }
        // Escape closes only the calendar. Caught on window in the capture
        // phase and stopped there, so a dialog the calendar was opened from
        // (its listener is on document) doesn't close too and lose the form.
        function onKeyDown(e: KeyboardEvent) {
            if (e.key !== 'Escape') return
            e.stopPropagation()
            onClose()
        }

        document.addEventListener('mousedown', onDocumentMouseDown)
        window.addEventListener('keydown', onKeyDown, true)
        return () => {
            document.removeEventListener('mousedown', onDocumentMouseDown)
            window.removeEventListener('keydown', onKeyDown, true)
        }
    }, [open, onClose, triggerRef])

    if (!open) return null

    // The phone sheet shows one month whatever the caller asked for: it was
    // sized on a real iPhone, and a second month stacked below doubles it.
    const months = isSheet ? 1 : numberOfMonths

    // Only PropsBase keys, so this spreads cleanly into either branch of
    // DayPicker's mode-discriminated props union.
    const shared = {
        numberOfMonths: months,
        disabled: disabledMatchers,
        defaultMonth: resolvedDefaultMonth,
        modifiers,
        modifiersClassNames: tripCalendarModifierClassNames,
        classNames: months > 1 ? twoMonthClassNames : tripCalendarClassNames,
    }

    // The footer (Reset/Save) is a flex sibling outside the scrollable area,
    // not stacked inside it — so on the rare trigger where neither side of the
    // page has room for the whole calendar, the days scroll internally but the
    // action buttons never do. That's what actually keeps them reachable;
    // clamping the whole panel's height alone just moved the same problem
    // from the viewport edge to the scroll boundary.
    const panel = (children: ReactNode) => {
        if (!isSheet) {
            return (
                <div
                    ref={panelRef}
                    role="dialog"
                    aria-label={title}
                    style={placement.maxHeight ? { maxHeight: placement.maxHeight } : undefined}
                    className={cn(
                        'absolute left-0 z-[110] flex flex-col bg-surface text-ink p-5 shadow-2xl rounded-2xl border border-line',
                        placement.anchor === 'below' ? 'top-full mt-2' : 'bottom-full mb-2',
                        // Fades in once the page has made room (see makeRoom).
                        // `invisible` keeps it measurable but not clickable. The
                        // transition is only on the way in, so hiding is instant.
                        waitingForRoom
                            ? 'invisible opacity-0 -translate-y-1'
                            : makeRoom && 'transition-[opacity,translate] duration-150 ease-out motion-reduce:transition-none',
                        className,
                    )}
                >
                    {/* Centred for a panel stretched wider than its months (the search bar's). */}
                    <div className="min-h-0 flex-1 overflow-y-auto flex justify-center">{children}</div>
                    {footer && <div className="flex justify-end gap-2 pt-3 flex-shrink-0">{footer}</div>}
                </div>
            )
        }

        // Portalled to <body> so no ancestor's overflow, transform or stacking
        // context (the homepage hero has all three nearby) can clip or bury
        // it. `className` is deliberately not applied: it carries popover
        // offsets like mt-3 that mean nothing to a sheet.
        //
        // The backdrop needs no handler of its own. It's outside panelRef, so
        // a tap on it reaches the document mousedown listener and closes.
        return createPortal(
            <>
                {/* Above every modal (z-[200]) and the photo lightbox
                    (z-[210]), so a calendar opened from a dialog is on top. */}
                <div className="fixed inset-0 z-[300] bg-black/40" aria-hidden="true" />
                <div
                    ref={panelRef}
                    role="dialog"
                    aria-modal="true"
                    aria-label={title}
                    className="fixed inset-x-0 bottom-0 z-[310] flex max-h-[90dvh] flex-col rounded-t-2xl bg-surface text-ink shadow-2xl px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:inset-x-auto sm:bottom-auto sm:left-1/2 sm:top-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl sm:pb-5"
                >
                    <div className="flex items-center justify-between pb-2 flex-shrink-0">
                        <span className="text-base font-semibold">{title}</span>
                        <button
                            type="button"
                            onClick={onClose}
                            aria-label="Close"
                            className="-mr-2 p-2 rounded-full hover:bg-subtle cursor-pointer"
                        >
                            <X size={20} />
                        </button>
                    </div>
                    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain flex justify-center">
                        {children}
                    </div>
                    {footer && <div className="flex justify-end gap-2 pt-3 flex-shrink-0">{footer}</div>}
                </div>
            </>,
            document.body,
        )
    }

    if (props.mode === 'range') {
        // DayPicker's computed range is ignored; only the clicked day is used,
        // and nextRange decides what it means. Without a focus from the caller,
        // a half-picked range is waiting on its end and anything else starts over.
        const focus = props.focus ?? (startDate && !endDate ? 'end' : 'start')
        return panel(
            <DayPicker
                mode="range"
                selected={{ from: startDate, to: endDate }}
                onSelect={(_, clicked) => {
                    const next = nextRange({ start: startDate, end: endDate }, clicked, focus)
                    props.onSelectRange(next.range, next.focus)
                }}
                {...shared}
            />,
        )
    }

    // `required` matters: without it, clicking the day that's already selected
    // fires onSelect(undefined) and the caller never hears the click, leaving
    // the popover stuck open. With it, onSelect always receives a real Date.
    if (props.mode === 'date') {
        return panel(
            <DayPicker
                mode="single"
                required
                selected={props.value}
                onSelect={date => props.onSelectDate(date)}
                {...shared}
                {...(props.captionDropdowns
                    ? {
                          captionLayout: 'dropdown' as const,
                          startMonth: min,
                          endMonth: props.maxDate,
                          classNames: dropdownCaptionClassNames,
                      }
                    : {})}
            />,
        )
    }

    return panel(
        <DayPicker
            mode="single"
            required
            selected={props.mode === 'start' ? startDate : endDate}
            onSelect={date =>
                props.mode === 'start' ? props.onSelectStart(date) : props.onSelectEnd(date)
            }
            {...shared}
        />,
    )
}
