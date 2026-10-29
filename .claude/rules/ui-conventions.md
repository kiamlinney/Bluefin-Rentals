---
paths:
  - "src/**/*.tsx"
  - "src/index.css"
  - "DESIGN.md"
---

### UI conventions (every page)

- UI is hand-written Tailwind v4 with Lucide icons; there is no component library (shadcn/ui was removed). `src/lib/utils.ts` exports a `cn()` (clsx + tailwind-merge) helper for conditional classNames.
- **Colours come from named tokens in `src/index.css`, never raw greys or hex values.** Use the semantic classes — `bg-page`, `bg-surface` (cards/popovers), `bg-subtle` (chips, hover fills), `border-line`, `text-ink` (main text, also the body default), `text-muted` (secondary text), `bg-brand` / `text-on-brand` — and fall back to the palette (`pine-*`, `cream-*`, `ink-*`) only for a deliberate one-off. Exceptions: text/overlays sitting on photos or the homepage video stay `white`/`black`, and `src/components/admin/*` keeps its own neutral greys inside `.admin-shell`.
- **No `tabular-nums` on guest-facing prices or times.** Mona Sans's tabular figures carry a
  slashed zero that no font feature turns off, so "$190.04" rendered as code. The car page,
  `PriceBreakdown`, the reviews components and the footer were cleared on 2026-10-20, checkout
  on 2026-10-26 (DESIGN.md, "The Proportional Figures Rule"). Nothing is smaller than 12px; the uppercase label is `text-xs font-bold
  uppercase tracking-wider`.
- **Keyboard focus is one global rule** in `src/index.css`: `:focus-visible` gets a 2px
  `--color-ink` outline, offset 2px (2026-10-20). Before that, every control fell back to a
  1px half-transparent outline that disappeared on the cream. Don't add per-component
  outlines; a component that draws its own ring uses `outline-none` plus
  `focus-visible:ring-*`, which wins because utilities beat base. **The components layer
  beats base too**: `.primary-button`/`.secondary-button` carried `focus:outline-none
  focus:ring-1 focus:ring-brand` until 2026-10-22, which hid the global outline on every
  such button, and on the Deep Pine pill the pine ring showed nothing at all.
- The homepage navbar is transparent over the hero video and turns solid when the element marked `data-nav-solid-from` reaches it (`Navbar.tsx`); every other route gets the solid navbar.
  - **Chrome that depends on the page reads the rendered route (`useMatches`), not `useLocation()`.** TanStack updates the location the moment a navigation starts but swaps the page in only once its loader finishes, so `useLocation` made the navbar change colour (and, in `__root.tsx`, vanish on the way to checkout) over the *old* page for as long as the loader took (~600ms to the homepage).
  - The `<nav>` is keyed on hero/non-hero so a route change remounts it and the colour switch is instant; `transition-colors` then only animates the scroll-past-hero change. Without the key the bar faded for 300ms while the page swapped instantly.
- **Check phone layouts against a real iPhone, or a short viewport like 390×664.** Devtools' default phone heights leave out Safari's toolbars, and the cramped homepage calendar only ever showed up on the real device.
- `src/components/admin/*` are admin-shell-only components (sidebar, calendar grid/toolbar, trip cards); everything else under `src/components/` is used by the public-facing site.
- **Pages shared between guest and host must carry `admin-shell` when the viewer is an admin.**
  `/trips/$bookingId/photos` and `/trips/$bookingId/receipt` live outside `/admin`, so without
  it an admin lands in the cream guest theme mid-admin-session. The class redefines the colour
  tokens, so it is the entire fix.
- **`src/components/trip/*` is shared by the guest trip page and the admin reservation page.**
  `.admin-shell` in `src/index.css` redefines `--color-surface/-subtle/-line/-ink/-muted`, so a
  component written with the semantic tokens re-themes to the admin greys for free — sharing
  costs nothing and is why those two pages no longer carry five duplicated sections between
  them. Components take a `voice: 'guest' | 'host'` prop where the copy differs, rather than
  being forked.
- `isAirportPickup()` in `src/components/trip/TripLocation.tsx` replaced three hard-coded
  comparisons against the frozen `'MSP - Minneapolis, MN'` literal. It's a lookup in
  `PICKUP_LOCATIONS`, so that constant is now free to change.
- **The guest's trip list lives at `/trips`** (`src/routes/_authed.trips.index.tsx`, an index
  route so it isn't the parent layout of `/trips/$bookingId`). It was `/my-bookings` until
  2026-09-29; `src/routes/my-bookings.tsx` redirects the old address. The profile menu shows
  **Trips** for everyone and **Admin Page** as well for admins. Its loader returns nothing
  for a signed-out visitor, like checkout's — an unguarded `getUserBookings` made a
  signed-out visit a 500 instead of the sign-in form.
- `src/components/trips/*` (plural) is that trip list: `UpcomingTripCard`,
  `PendingCheckoutCard`, `TripHistoryRow`, `NoTripsIllustration`. These replaced a single
  `BookingCard` that tried to be all three.
