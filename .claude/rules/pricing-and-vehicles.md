---
paths:
  - "src/lib/pricing*.ts"
  - "src/lib/vehicles.ts"
  - "src/lib/fleet-view.ts"
  - "src/lib/receipt.ts"
  - "src/lib/admin-changes.server.ts"
  - "src/routes/admin/pricing.tsx"
  - "src/routes/admin/vehicles/**"
  - "src/routes/admin/calendar.tsx"
  - "src/components/admin/CalendarGrid.tsx"
  - "src/components/admin/CalendarToolbar.tsx"
  - "src/components/admin/FleetFilters.tsx"
  - "src/components/admin/FilterPopover.tsx"
  - "src/components/admin/SelectionPanel.tsx"
  - "src/components/admin/VehicleStatus.tsx"
  - "src/components/PriceBreakdown.tsx"
  - "tests/vehicles.test.ts"
  - "tests/pricing-rules.test.ts"
  - "tests/fleet-view.test.ts"
  - "ImportantFiles/pricing-rules.md"
---

### Pricing rules (`src/lib/pricing.ts#dailyPrice`, `pricing-rules.ts`, `pricing-rules.server.ts`)

Built 2026-10-13; the written record is `ImportantFiles/pricing-rules.md`. A day's price is:
a price typed on the calendar (`car_price_overrides`) **wins outright**; otherwise
`round(base × busy-or-slow × weekend)` to **whole dollars**. Multipliers multiply. The
multipliers and weekend days are in `pricing_settings` (one row), the busy/slow date ranges in
`pricing_periods` (inclusive, never overlapping: an exclusion constraint). Owners edit them at
**/admin/pricing** (Vehicles → Pricing in the nav). A day no rule touches is exactly `price_per_day`, cents and all.

- **`pricingRules` is a required input to `calculateTripPrice` and `calculateExtensionPrice`.**
  That's on purpose: a caller that forgot would charge base price on busy days. Pass
  `NO_PRICING_RULES` only where it's meant (tests, scripts, the reservation page's fallback for
  rows with no `price_quote`).
- **Every price path loads the same rules**: car page and checkout loaders via
  `getPricingRules()` (public server fn), the server via `loadPricingRules()` (fails closed if
  the row is missing), the admin calendar cells and `SelectionPanel`'s "+$10" via one
  `priceForCell` in `CalendarGrid`. A new place that shows or charges a day's price must use
  `dailyPrice` with the rules too, or the guest sees one total and Stripe takes another.
- `QuoteDay.adjustments` (only present when a rule applied, so `NO_PRICING_RULES` output is
  byte-identical to before) feeds the "Weekend" / "Busy period" labels in `PriceBreakdown`,
  `TripReceipt` and checkout's "Includes … prices" note.
- **The per-mile rate is frozen at checkout** (`price_quote.mileageRate`, read by
  `receipt.ts#mileageRateFor`). Before this it was recomputed from the car's *current*
  `price_per_day`/`distance_fee`, so editing either re-rated every booked trip, while the terms
  promised "the rate shown when you booked". Any new mileage display reads it through
  `mileageRateFor` (or `buildReceipt`).
- The fakes seed neutral rules in `world()`; `setPricingRules()` turns them on for a test.

### Vehicles admin (`src/lib/vehicles.ts`, `fleet-view.ts`, `/admin/vehicles`)

Built 2026-10-13. `/admin/vehicles` lists every car (listed or not), Turo-style cards or a
table, with search and Trip status / Listing status filters in the URL.
`/admin/vehicles/$carId` covers:
- the listing switch;
- base price and per-mile fee, with a preview at the pricing rules;
- the lockbox code;
- the VIN, read-only, with an NHTSA recall link;
- every Bluefin and Turo trip, filterable by source, showing Bluefin trips only by default;
- a change log.

**Trip counts are lifetime, Turo + Bluefin** (`fleet-view.ts#tripCount`, Liam 2026-10-14):
- Liam enters each car's Turo count once in Supabase, as `cars.turo_trip_count` plus
  `turo_trip_count_at` (both or neither: a check constraint).
- The count is that number, plus the `turo_bookings` rows that end after
  `turo_trip_count_at` (and by now), plus completed Bluefin trips.
- With no Turo count entered, it's Bluefin trips only.

The count depends on the Turo sync catching every trip. After a sync outage, press "Sync Turo
(last 30 days)" or trips go missing from the count too. Shown as "n trips", never broken down
on the card; the car's page shows the breakdown.

**The search box (`FleetSearchField`) keeps its text locally and writes the URL after a 200ms
pause.** When it was bound straight to the URL, every keystroke navigated and re-rendered the
whole calendar before the character appeared, and fast typing dropped letters. The loaders
don't re-run on a search-only change (TanStack only reloads a route on enter), so the lag was
rendering, not fetching.

Each server function calls `requireAdmin()` and logs to `admin_changes` (no FK to `cars`, like
`booking_vehicle_swaps`). A lockbox change is logged without the code.

- **Unlisting** (`setVehicleListed`, conditional on the current value): new checkouts are
  refused by `assertCarIsListed`, called in `createCheckoutSession` **before both resume
  paths**, and in the bookingId path again for that row's own car. Open checkouts on the car
  are released (`releaseOpenCheckouts({ carId })`). Confirmed trips, extensions, pay links and
  swaps are untouched. The car page stays up, with a notice in place of the widget and
  `noindex`, and the checkout loader redirects to it. **`is_available = null` means listed**
  (`listingStatusOf`), as it always has.
- `getCars` is the public fleet (listed only). The admin calendar uses `getAdminCars` (all),
  and its toolbar filters default to Listed.
- **Calendar toolbar** (`CalendarToolbar` → `FleetFilters` → `FilterPopover`):
  - Filters are in the URL: `q`, `sort`, `status`, `cars`. A missing `status` means "listed";
    an empty array means all.
  - The sorts and "booked days in the next 30" come from `fleet-view.ts`. Booked days use the
    billing rule (24h rounded up from pickup), Bluefin and Turo together, overlaps counted once.
  - `CalendarGrid` drops selected cells of cars a filter hides.
  - **On a phone (below `md`, 2026-12-08, Turo-style)** the toolbar is one row of small chips:
    a search icon that opens the field on its own row underneath, Sort, "Status" (still
    "Listing Status" from `md` up), Vehicle, and Sync as an icon. `FilterPopover`'s chip
    size applies to `/admin/vehicles` too. The car column is 80px wide, showing the photo
    over the plate, with the name in `alt`/`title`. `MonthPicker` stacks the month over
    Today.
  - **The selection panel is a bottom sheet on a phone that pulls up** (`SelectionPanel`,
    `useSheetDrag`, 2026-12-08). Drag the handle or the header row up and it fills the
    screen but a 48px strip, over a backdrop that blocks the grid. Drag down, tap the strip
    or tap the handle to go back to half. On release it settles on the nearer height. Header
    buttons are skipped by the drag, so they still tap. The viewport is checked when a drag
    starts, never in render, and desktop never drags. Only the X closes it.
    **Nothing behind it moves while it's up**: `onExpandedChange` (`lockGridScroll`) sets the
    grid's scroller to `overflow: hidden`, the page root gets `overscroll-behavior: none` (iOS
    rubber band), and the tab content is `overscroll-contain`. The tab bar, header and backdrop
    are `touch-none`. All of it is undone when the sheet comes down or closes.
    **Both are written straight onto the elements, not through React state** (2026-12-09).
    A drag renders nothing until the finger lifts. Each move sets `--sheet-h` and the
    backdrop's opacity directly, at most once a frame, with `transition: none` set inline at
    the start and cleared on release. The backdrop is always mounted on a phone, see-through
    and click-through until the sheet is up. A first try left switching off the 200ms height
    easing to a React render: every early move eased while that render was pending, and on a
    phone the sheet trailed the finger. **Never let the easing be on while the finger is down.**
    The state version before that re-rendered the panel and its tabs on every move. The lock is a style on the scroller, so pulling the sheet up doesn't
    re-render every visible calendar cell. **`justDragged` clears itself on a timeout**: iOS
    sends no click after a finger drag, so waiting for one swallowed the next real tap.
  - **Sync Turo's result on a phone is a card floating under the button** (`SyncTuroButton`),
    so the chip row doesn't grow. A clean sync fades after `RESULT_SHOWN_MS`, and errors stay
    until dismissed. From `md` up it's the line under the button, as before.
- Route files mustn't export anything but `Route` (code-splitting), which is why
  `ListingBadge`/`vehicleStatusText` live in `components/admin/VehicleStatus.tsx`.
- Tests: `tests/vehicles.test.ts`, `tests/pricing-rules.test.ts`, `tests/fleet-view.test.ts`,
  every guard mutation-checked.
