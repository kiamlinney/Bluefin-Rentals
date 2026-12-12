---
paths:
  - "src/**/*.tsx"
  - "src/index.css"
  - "DESIGN.md"
  - "src/lib/fonts.ts"
  - "tests/fonts.test.ts"
  - "src/lib/logo-paths.ts"
  - "tests/logo-paths.test.ts"
  - "public/**"
---

### UI conventions (every page)

- **After an action, refresh first, then reset the form** (2026-12-04). `await router.invalidate()`
  before `setMode('idle')` / `setEditing(false)`, with the `Spinner` in the pressed button the
  whole time. The other order shows the old state while the data reloads, then the new one
  (Liam saw it on Approve/Reject). Never change the cursor. **The await only waits because
  `src/router.tsx` sets `defaultStaleReloadMode: 'blocking'`**: TanStack's default
  ('background') resolves `invalidate()` at once and reloads behind it (measured on the dev
  server: 8ms vs the data at 69ms), so the first fix did nothing. `tests/router-refresh.test.ts`
  keeps the setting.
- **Every button that waits spins, stays disabled, and keeps spinning until the page shows the
  result** (Liam, 2026-12-07, iPhone: "lack of user feedback seems to be a pattern throughout
  … it's very important"). Wrap the label in `<Busy on={working}>…</Busy>`
  (`src/components/Spinner.tsx`), which adds the spinner without touching the button's
  classes. A dialog's `onDone`/`onChanged` is typed `() => void | Promise<unknown>` and
  **awaited** in the child; the parent passes `async () => { await router.invalidate();
  setOpen(false) }`. With two buttons in one row (Approve/Decline), key the working state by
  button so only the pressed one spins. Labels use `…`, never `...`.
  `tests/busy-buttons.test.ts` fails on a file with an "…ing…" label and no spinner
  (mutation-checked).
- **A thin bar along the top edge while the next page loads** (`NavigationProgress`, in
  `__root.tsx`, 2026-12-07). Fixed, 3px, `bg-brand`, over the page, so nothing shifts. It shows
  only when the location is changing (`isLoading` and `location.href !==
  resolvedLocation.href`), so a same-page `invalidate()` leaves it to the button's spinner, and
  only after 150ms, so an instant page never flashes it. Reduced motion: a still bar. Checked
  2026-12-07 with server functions slowed to 1.5s: there during, gone after, `main` unmoved.
- **Font: Mona Sans from our own `site` bucket, not Google Fonts** (Liam, 2026-12-09).
  `src/lib/fonts.ts` lists the three files (latin, latin-ext, vietnamese, as Google split
  them; v4, downloaded from Google's CSS for `Mona+Sans:wght@200..900`; licence SIL OFL).
  `src/index.css` declares them (`@font-face`, `font-display: swap`), and `__root.tsx`
  preloads the latin one with `crossOrigin: 'anonymous'` (without it the preload isn't
  reused and the font downloads twice). **Not `public/`**: srvx sends no cache headers, so
  Railway would serve it fresh on every page load. **"Mona Sans Fallback"** is Arial with
  `size-adjust` and ascent/descent overrides measured against Mona Sans, so the text takes
  the same room before and after the font arrives: measured 2026-12-09 at 390px, the
  homepage is 5,999px tall with either (plain Arial: 5,944, a 55px jump). A changed font gets
  a new file name. `tests/fonts.test.ts` keeps the CSS, the list and the preload in step
  (mutation-checked). Leaving Google also took it off the privacy page.
- UI is hand-written Tailwind v4 with Lucide icons; there is no component library (shadcn/ui was removed). `src/lib/utils.ts` exports a `cn()` (clsx + tailwind-merge) helper for conditional classNames.
- **Colours come from named tokens in `src/index.css`, never raw greys or hex values.** Use the semantic classes — `bg-page`, `bg-surface` (cards/popovers), `bg-subtle` (chips, hover fills), `border-line`, `text-ink` (main text, also the body default), `text-muted` (secondary text), `bg-brand` / `text-on-brand` — and fall back to the palette (`pine-*`, `cream-*`, `ink-*`) only for a deliberate one-off. Exceptions: text/overlays sitting on photos or the homepage video stay `white`/`black`, and `src/components/admin/*` keeps its own neutral greys inside `.admin-shell`.
- **No `tabular-nums` on guest-facing prices or times.** Mona Sans's tabular figures carry a
  slashed zero that no font feature turns off, so "$190.04" rendered as code. The car page,
  `PriceBreakdown`, the reviews components and the footer were cleared on 2026-10-20, checkout
  on 2026-10-26, and the receipt, the cancel dialog, the trip page's payment and extras
  sections and the add-extras page on 2026-12-11 (DESIGN.md, "The Proportional Figures
  Rule"). `src/components/admin/*` may keep it; anything a guest sees may not. Nothing is smaller than 12px; the uppercase label is `text-xs font-bold
  uppercase tracking-wider`.
- **Keyboard focus is one global rule** in `src/index.css`: `:focus-visible` gets a 2px
  `--color-ink` outline, offset 2px (2026-10-20). Before that, every control fell back to a
  1px half-transparent outline that disappeared on the cream. Don't add per-component
  outlines; a component that draws its own ring uses `outline-none` plus
  `focus-visible:ring-*`, which wins because utilities beat base. **The components layer
  beats base too**: `.primary-button`/`.secondary-button` carried `focus:outline-none
  focus:ring-1 focus:ring-brand` until 2026-10-22, which hid the global outline on every
  such button, and on the Deep Pine pill the pine ring showed nothing at all.
- **The navbar is 64px tall and shows the drawn logo** (`Wordmark`, 48px tall, 2026-12-10;
  the checkout header uses it too). The height lives in three kinds of place that must move
  together: the `h-16` class, `NAV_HEIGHT` in `src/lib/layout.ts` (read by the hero's
  scroll effects and `TripCalendar`), and the classes that clear the bar (the hero's
  `-mt-16`, the sheet's `scroll-mt-16`, the photos page's `sticky top-16`). `Wordmark` is
  inline SVG in `currentColor`, so it follows the bar: white over the hero, ink elsewhere.
- **Every logo's shapes live in `src/lib/logo-paths.ts`** (`TEXT_LOGO`, `SCRIPT_LOGO`,
  `FULL_LOGO`), generated 2026-12-10 from the Fiverr delivery's "without spacing" SVGs with
  polygons and circles turned into paths. `Wordmark.tsx` renders them and the rental
  agreement PDF draws them (`drawLogo`, pdf-lib `drawSvgPath`). **Every SVG in that delivery
  also hides a white copy of the logo off the canvas** (x ~3,000); it was dropped, and
  `tests/logo-paths.test.ts` fails if a shape starts off the canvas (mutation-checked). Where
  each version is used is DESIGN.md, under the wordmark.
- **The footer shows the full logo** (`FullLogo`, 120px), text beside it from `md` up. Its
  block is `md:self-start`, or the grid stretches it to the link list's height and centres the
  logo below the "Explore" heading; the logo is `self-start` on phones, or the stretched SVG
  centres the drawing.
- **The tab and home-screen icons are in `public/`** (`favicon.svg`, `favicon.ico`,
  `apple-touch-icon.png`, `icon-192/512.png`, `site.webmanifest`), linked from `__root.tsx`.
  The simplified car on cream, the same icon as Stripe, Google and the business Gmail: change
  one, change all. `public/` files are cached a day, so a new icon gets live within a day; a
  new link preview image gets a new name (`link-preview-v2.jpg`).
- The homepage navbar is transparent over the hero video and turns solid when the element marked `data-nav-solid-from` reaches it (`Navbar.tsx`); every other route gets the solid navbar.
  - **Chrome that depends on the page reads the rendered route (`useMatches`), not `useLocation()`.** TanStack updates the location the moment a navigation starts but swaps the page in only once its loader finishes, so `useLocation` made the navbar change colour (and, in `__root.tsx`, vanish on the way to checkout) over the *old* page for as long as the loader took (~600ms to the homepage).
  - The `<nav>` is keyed on hero/non-hero so a route change remounts it and the colour switch is instant; `transition-colors` then only animates the scroll-past-hero change. Without the key the bar faded for 300ms while the page swapped instantly.
- **Check phone layouts against a real iPhone, or a short viewport like 390×664.** Devtools' default phone heights leave out Safari's toolbars, and the cramped homepage calendar only ever showed up on the real device.
- `src/components/admin/*` are admin-shell-only components (sidebar, calendar grid/toolbar, trip cards); everything else under `src/components/` is used by the public-facing site.
- **Pages shared between guest and host must carry `admin-shell` when the viewer is an admin.**
  `/trips/$bookingId/photos` and `/trips/$bookingId/receipt` live outside `/admin`, so without
  it an admin lands in the cream guest theme mid-admin-session. The class redefines the colour
  tokens, so it is the entire fix.
- **One colour per trip state, everywhere** (Liam approved a devtools preview, 2026-12-08):
  `TRIP_PHASE_COLORS` / `TripPhaseBadge` in `src/components/trip/TripPhaseBadge.tsx`. Pine
  Tint for upcoming and in progress, `bg-subtle` for completed, Alert Tint/Red for canceled,
  amber for awaiting payment. Used by the guest trip page's badge, the owners' reservation
  page, a customer's trip list and the Booked/History cards (`TripCard`). Before, each page
  picked its own: completed was blue on one and grey on the next, and an in-progress trip
  was red on the owners' pages. A new place that colours a trip's state uses this map.
  Readiness chips (`OWNER_READINESS_LABEL`) and the Turo/Bluefin source chip are separate.
- **Never read `localStorage`, `sessionStorage` or `window` during a component's first
  render.** The server can't see them, so the browser's first render differs from the
  server's HTML. React reports "Hydration failed" and rebuilds the whole page in the
  browser. `AdminSidebar`'s saved open sections and collapsed state did this on every owners'
  page load with a section left open, until 2026-12-08. Start from a value the server can
  compute too (the sidebar uses the current page's section) and read storage in a
  `useEffect`; `contact.tsx` and `ExtensionRequestModal` do the same. Write back only after
  the read, or mounting overwrites the saved value.
- **Each item in a `.map()` gets a `key`.** The Booked and History tabs' date groups had none
  until 2026-12-08 (`key={group.dateKey}`).
- **"Canceled", one L, everywhere** (Liam, 2026-12-08: "there should not be two"): pages,
  emails, errors, code and comments; "canceling" likewise. It matches the status value and
  Stripe. "Cancellation" is the same in both spellings. `tests/spelling.test.ts` fails on
  "cancelled"/"cancelling" in `src`; only `turo-email.ts` is exempt, because it matches Turo's
  own identifiers (`CancelledReservationOwner`) letter for letter. Never "fix" those.
- **Both trip pages put the status card first on a phone** (`order-1 lg:order-2` on the right
  column). The guest page always did; the owners' reservation page didn't until the
  2026-12-07 critique, so on a phone every owner action and the guest's contact card sat below
  sixteen sections. Order by the moment someone opens the page: **the guest's lockbox code is in
  the status card** (it was only in Messages, the last section), and **Insurance & agreement
  leads the owners' left column while it waits on them** (`verifying` or overdue). The guest's
  phone and email there are real `tel:`/`sms:`/`mailto:` links. **On the guest page the
  insurance card is at the top only while something's left** (send, sign, or our check;
  `requirementsCardShown`). Once ready it becomes "Insurance & agreement" in the list, above
  Protection options (`TripInsuranceSummary`), and "Ready for pickup" shows only until the
  trip starts (Liam, 2026-12-08, previewed first). Until then the verified card sat above the
  lockbox code all trip long, beside "In progress · Ready for pickup". The full critique (scores,
  the open P2s such as grouping the sections) is in `.impeccable/critique/`, git-ignored, on
  Liam's machine only.
- **The owners' reservation page has phone tabs below `lg`** (Liam, 2026-12-08, modelled on
  Turo's host app): **Details · Checks · Guest · Messages**. They're CSS only: one `useState`,
  and `onTab(t)` gives every section outside the active tab `hidden lg:block`, so from `lg` up
  the page is the two columns as before and nothing unmounts when you switch. Each run of
  sections has a wrapper with `empty:hidden`, so a wrapper whose sections rendered nothing
  adds no gap on desktop (`:empty` has the higher specificity, so it beats `lg:block`).
  - **Details**: the car, short dates (`Tue, Dec 8 → Thu, Dec 10`), the status card, then the
    money and policy sections. **Checks**: `TripInspectionSection`, and the tab only exists
    when the trip has checks. **Guest**: the renter card, with Call/Text/Email tap targets
    and "Full customer profile", then insurance and drivers. **Messages**: `TripMessages`,
    confirmed and completed trips only.
  - **Guest shows an amber dot while the insurance is waiting on us** (`insuranceFirst`),
    because on a phone it no longer leads the page. **Checks shows one while a check is due**
    (`inspection.ts#inspectionDue`): the pickup check from when it opens until it's saved,
    and the return check from the trip's end until it's saved. The return check opens at the
    start, but a dot for the whole trip would mean nothing.
  - **"Change trip"** folds the status card's buttons (Extend, Add extras, Swap, Cancel,
    Charge guest) on a phone. From `lg` up they always show. The notice line and the dialogs
    sit outside the fold.
  - `ExtensionRequestModal` sits outside every tab wrapper. Dialogs portal (`ModalShell`), but
    a new non-portal one placed inside a `hidden` wrapper would never show.
  - The reservation number is at the very bottom of every tab on a phone.
- **The owners' pages scroll inside `<main id="admin-main">`, not the window**, so the router's
  scroll reset never reached them: a trip opened from halfway down Booked opened halfway down
  (2026-12-08). `useAdminScrollReset` (`admin.tsx`) scrolls it to the top on a PUSH to another
  path. `data-scroll-restoration-id="admin-main"` lets the router restore it on Back and
  Forward. Don't swap in the router's `scrollToTopSelectors`: router-core 1.171 then resets it
  on Back too, whenever the window didn't scroll, which here is always. A REPLACE (calendar
  filters) keeps its place.
- **Page changes inside `/admin` don't wait on the owner check** (`src/lib/admin-session.ts`,
  2026-12-09). `admin.tsx`'s `beforeLoad` ran `getUserWithProfile` before every admin page's
  data could start, about 150ms each time and after every `invalidate()`. It now reuses the
  last answer, in the browser only, on a page change inside `/admin` (`stay`), on a hover
  preload, and whenever the admin layout is on screen (`adminLayoutShown`). That last one
  matters because **a preload from inside `/admin` hands the layout the cause of its last real
  load**, which right after arriving is still `enter`: the first hover after sign-in checked
  again. Entering `/admin` from outside and the server always check. Sign-out (`AdminSidebar`,
  `Navbar`) calls `forgetAdmin()` before `invalidate()`. Safe because every admin server
  function checks `is_admin` itself (`requireAdmin`). `tests/admin-session.test.ts`.
- **The router keeps a page fresh for 5 seconds** (`defaultStaleTime: 5_000` in
  `src/router.tsx`, 2026-12-09). With the default 0, a click counted its hover's preload as
  stale, and with `defaultStaleReloadMode: 'blocking'` loaded the whole page again and
  waited: every hovered link loaded twice and the preload saved nothing. Found by the speed
  check (the request log showed each page's functions sent twice, 100ms apart). Changes still
  show at once, because every action calls `router.invalidate()`, which reloads whatever the
  age. **A new action must invalidate (or navigate somewhere not visited in the last 5
  seconds)**, or a quick return shows the page from before it.
- **A loader starts every request it can at once** (2026-12-09). The reservation page awaited
  ten server functions one after another, about 5s on the dev server; in one `Promise.all`,
  with the two that need the booking chained off its promise (`bookingP.then(...)`), it's
  about 1.5s. Booked starts the flags and readiness as soon as the bookings arrive. Only
  chain what truly needs an earlier result.
- **The admin logo stays put when the phone menu opens** (Liam, 2026-12-10). The phone bar is
  Menu then `AdminLogo` (script "Bluefin" + "ADMIN", linking to `/admin`), and the drawer's
  header is Close then the same logo, with the same padding, gap and button width
  (`PHONE_BAR_BUTTON`, `w-24`), so the drawer's logo lands exactly on the bar's (x 112 in
  both, measured at 390). Change one row and change the other. It's a tight fit: "ADMIN"
  ends at 250px in the 256px drawer, so a wider button or gap pushes it out.
- **The admin phone menu closes on any link tap** (`AdminSidebar`, an `onClick` on the
  `<aside>` that checks for an `<a>`), the current page included. Section toggles are buttons,
  so they keep it open.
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
