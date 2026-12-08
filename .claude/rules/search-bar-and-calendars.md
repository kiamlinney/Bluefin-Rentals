---
paths:
  - "src/components/SearchBar.tsx"
  - "src/components/TripCalendar.tsx"
  - "src/components/BirthdayPicker.tsx"
  - "src/components/DatePicker.tsx"
  - "tests/no-native-date-inputs.test.ts"
  - "src/lib/date-range.ts"
  - "src/lib/availability.ts"
  - "src/routes/index.tsx"
  - "src/routes/fleet/**"
  - "tests/date-range.test.ts"
---

### Search bar and calendars

- **The search bar has no location field.** Every car serves the same Twin Cities pickup spots, and the real pickup choice is `PickupLocationPicker` on the car page.
- **The search bar is From [date][time] | Until [date][time]** (homepage and `/fleet`, rebuilt
  2026-10-13), opening a **two-month** `TripCalendar` as wide as the bar. Only this bar uses two
  months; the car page's calendars stay single-month. **Dates are required, times optional**
  (Liam's call). `/fleet`'s params are `start`/`end` plus optional `startTime`/`endTime` ('H:mm'
  slots, kept only if `isBusinessSlot`). `/fleet` filters with `searchRangeIsBookable` (a missing
  time stands in as that day's most forgiving slot, then it's `findTripConflict`), and `CarCard`
  carries the times on to the car page, which seeds its time state from them. The bar's time lists
  apply the car page's lead-time and 24-hour rules and clear a stranded time, never snap it.
  A note at the top of each list says why slots are greyed.
  Range clicks follow `nextRange` (`src/lib/date-range.ts`): the field the calendar was opened
  from decides which end the click sets.
  - **A trip can't end on the day it starts** (2026-10-25). `nextRange` refuses it, and
    `searchRangeIsBookable` / `dateRangeIsBookable` require `MIN_TRIP_MINUTES` (24 hours,
    `availability.ts`) between the most forgiving start and end. Before this a same-day search
    listed 7 cars whose car pages then had no valid end time.
  - **On phones the bar is one row** (Liam, 2026-10-25): the trip so far ("Oct 29 – Nov 1",
    then the times) and a round search button. Tapping it opens the bottom sheet, which holds
    the calendar, the two time lists (below) and a
    **Search** button, so a phone search is one tap, not Save then Search. Desktop keeps the
    From/Until pill and the calendar's Reset/Save. The split is `inSheet`, read with
    `SHEET_QUERY` when the calendar opens, like `TripCalendar` itself.
  - **The sheet's times are our own lists, not native `<select>`s** (`SheetTimeSelect`, the
    `'sheet'` variant of `TimeSelect`, since 2026-11-05). Liam's phone bug: pick From, tap Until
    straight away, and the Until picker opened and then shut by itself (either way round). iOS
    can't open one picker menu while another is still closing. Blurring on change and freezing
    the options (2026-11-02) didn't fix it, which pointed at iOS itself. Don't go back to native
    selects here. The lists look like the car page's `TimeDropdown` (bordered field, 44px+
    rows) and open **upward** over the calendar, with the greyed-slot note at the top of the
    list. Picking From opens Until while Until is unset, as on desktop. Which list is open is
    `sheetTime`, kept apart from `open` (which stays `'dates'` while the sheet is up).
    Chrome can't reproduce the bug, so check on an iPhone.
  - Once today's last pickup is out of reach, the calendar starts tomorrow (`minDate`).
  - **Search shows it's working** (Liam, 2026-12-07, iPhone): `handleSearch` awaits the
    navigation, so the pressed button reads "Searching…" with a spinner, the phone sheet stays
    open until the results are loaded, and the bar's own button is disabled with a spinner.
    Before, the sheet closed at once onto the old page and he thought he had to search again.
  - **On the desktop homepage the bar lifts first, then the calendar appears under it**, and
    only on screens where it wouldn't fit (Liam, 2026-11-10; it used to always slide to the
    navbar with the calendar already open and riding up with it, which looked clunky).
    `TripCalendar`'s `makeRoom` prop: the panel mounts `invisible`, measures itself, and calls
    `makeRoom(roomNeeded)` (height + `GAP` + `EDGE_MARGIN`). The homepage's
    `makeRoomForCalendar` lifts the bar by just the shortfall (at most to 24px under the
    navbar) over `LIFT_MS` (200ms) and returns a promise that settles on the transform's
    `transitionend` (fallback timer). The panel then places itself and fades in (150ms).
    It returns nothing when nothing moves, so a screen with room shows the calendar at once.
    The headline fades only if the lift would take it under the navbar. Measured 2026-11-10:
    1920×1080 no lift, 1440×900 10px (headline stays), 1280×720 100px (headline fades); the
    calendar is whole, no inner scroll, in all three. **Reduced motion returns
    `Promise.resolve()`, not nothing**: the jump lands on React's next render, and placing
    before it clipped the panel to the pre-jump room. `TripCalendar` still re-measures on any
    `transitionend` of the trigger or an ancestor, as a backstop. `/fleet` passes no
    `makeRoom` and is unchanged.
- **`TripCalendar`'s arrows sit on the month-name row.** `nav` is absolutely positioned over the
  caption row inside `months` (which is `relative`), with `pointer-events-none` on the strip and
  `-auto` on the buttons. It used to be its own `h-5` row above the caption: a blank strip that
  pushed every month down. Don't give the nav its own row back.
- **`TripCalendar` is a bottom sheet on phones** (below Tailwind's `sm`, 639px, checked with `matchMedia` when it opens) and an anchored popover from `sm` up. The sheet is portalled to `<body>`, locks page scroll while open and closes on a backdrop tap. The larger day cells in `tripCalendarClassNames` switch at the same `sm` breakpoint, so they only ever appear inside the sheet, apart from the two-month variant, which keeps them on desktop. The sheet always shows one month, whatever `numberOfMonths` says. Every caller gets this for free, including the car page's start/end calendars.
- **Every date field on the site is `DatePicker`** (`src/components/DatePicker.tsx`, on
  `TripCalendar mode="date"`, since 2026-12-04; Liam: "there shouldn't be anywhere that doesn't
  use it for any date picking"). `BirthdayPicker` wraps it. No native `type="date"` input
  anywhere: `tests/no-native-date-inputs.test.ts` fails on one. Admin forms pass their own
  `className`, and the tokens re-theme inside `.admin-shell`. Without `minDate` the calendar
  starts today, so a past-date field passes one, plus `defaultMonth` (it otherwise opens on
  `minDate`'s month). Times stay native or a list; the return check's time is native because a
  car can come back outside the booking hours.
- **A calendar opened from a dialog (`aria-modal`) is always the sheet**, portalled above it
  at z-[300]/[310] (every modal is z-[200], the lightbox z-[210]), a centred card from `sm`
  up. On phones it used to open under the Add-a-driver dialog, and the desktop popover sits
  in a dialog's scroll box. Its Escape is caught on window in the capture phase and stopped,
  so it doesn't also close the dialog and lose the form. Checked 2026-12-05 at 390×664 and
  1280×800 against a z-[200] layer.
- **The date of birth uses `TripCalendar` too** (`mode="date"`, through `BirthdayPicker`, since
  2026-10-26): the same popover, phone bottom sheet and day cells, with month and year dropdowns
  in the caption (`captionDropdowns`). Liam wanted every calendar to feel like the car page's.
  Only the visible `caption_label` and the `dropdowns` row are restyled: react-day-picker keeps
  the real `<select>` invisible over the label, and restyling `dropdown` brings the native
  control back beside it.
