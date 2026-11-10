---
paths:
  - "src/routes/index.tsx"
  - "src/routes/fleet/index.tsx"
  - "src/routes/about.tsx"
  - "src/lib/homepage.ts"
  - "src/lib/car-specs.ts"
  - "src/lib/reviews.ts"
  - "src/lib/testimonials.ts"
  - "src/lib/availability*.ts"
  - "src/components/CarCard.tsx"
  - "src/components/SearchBar.tsx"
  - "tests/homepage.test.ts"
  - "tests/availability.test.ts"
  - "tests/car-specs.test.ts"
  - "scripts/upload-site-image.ts"
---

### Homepage below the hero (`src/routes/index.tsx`, `src/lib/homepage.ts`)

Rebuilt 2026-10-21 after an `/impeccable critique` (decisions-log 86). The sections are, in order:
available cars, the hosts with reviews, how it works, what you'll pay, and a closing "Pick
your dates" band.

- **Each featured car shows a real trip, not "$53 / day"** (Liam's idea). The trip is
  `EXAMPLE_TRIP_DAYS` (3, Liam's pick) long, from 10 AM to 10 AM, and is the earliest one
  starting tomorrow through `FEATURED_WINDOW_DAYS` that `findTripConflict` accepts
  (`exampleTripFor`).
  - It never starts today, because a same-day start adds the surcharge.
  - **A car with no such trip is left out** (Liam), rather than shown with a shorter one.
- **The total is the car page's own quote for that trip** (`quoteCarPageTrips` in `db.ts`):
  `calculateTripPrice` with the home base, the default rate, no extras, the car's overrides and
  the pricing rules. The card links to the car page with those dates and times, so the two
  figures must match. **`/fleet` uses the same function** when a search has dates and both
  times (`getAvailableCars` adds `trip` to each car). With dates only it shows the daily rate,
  because the times decide the billable days.
  - Change what the car page opens on (its default pickup, rate or extras), and
    `getFeaturedCars` must change with it.
  - If the rules or overrides can't be read, nothing is featured.
  - `tests/homepage.test.ts` pins all of this, mutation-checked.
- **Every number in the copy comes from a constant**: discount tiers (`discountSummary`), lead
  time, same-day surcharge, deposit amount and timing, fees and minimum age. Never type one.
- **The hosts section is not the about page.** It shows the 11KB thumbnail, the text link, the
  rating summary and up to three quotes (`featuredReviews`: newest, 4+ stars, 40+ characters),
  then links to `/about` for the story. Don't copy the founding story or the large photo onto
  the homepage.
- **The sheet starts below the fold on every screen** (Liam, 2026-11-02). Until then phones
  pulled it 96px up into the hero (`-mt-24`) so the first heading showed. Liam read that as
  content stuck to the bottom of the video, and wants it seen only after scrolling. Don't
  bring the overlap back. The hero is **`h-lvh`, not `h-svh`**: `svh` is the height with
  Safari's toolbars showing, and iOS 26's tab bar floats see-through over the page, so a
  sheet starting at `svh` could still show through it. On desktop the two are equal.
- **The sheet's corners are set by the scroll effect, not only the class.** They go from 22px
  to 0 over the last `SHEET_DOCK_PX` before docking under the navbar. Rounded corners at the
  docked position (where "Learn more" lands) showed the dark video through two notches.
- **"Pick your dates" opens the search bar only once the scroll reaches the top.** It's
  watched frame by frame, since Safari has no `scrollend`, with a 2-second fallback.
- **Car cards** (`CarCard`, shared with `/fleet`) show "Make Model Year" (no trim, the year in
  regular weight), then **two columns**: the specs on the left, the price on the right with its
  label underneath in 12px ("before tax", "tax included", "next free"). Then the dates, full
  width, when the card carries its own (homepage). Liam, 2026-10-25: keep the price on the
  spec line, with no wasted whitespace. The price is `shrink-0 whitespace-nowrap`, and the
  specs wrap in their own column, so a long spec line wraps beside the price instead of
  pushing it down. Every kind of price (daily rate, trip total, a booked car's next free
  dates) uses the same `Price` slot, so there's no bottom row.
- **`/fleet`'s container is `max-w-7xl px-4`**, wider than the site's usual `max-w-6xl`, on
  purpose (Liam, 2026-10-25). Narrowing it to line up with the footer made the cards about
  40px smaller, and he preferred them as they were.
  - **Ratings on cards are off** behind `SHOW_RATINGS_ON_CAR_CARDS` in `src/lib/reviews.ts`
    (Liam, 2026-10-25, "for when we have more"). With two or three reviews per car, every card
    read "5.0 (2)". The rating code is kept. Turning the switch on puts the rating after the
    specs and makes `/fleet`'s loader read the reviews again (`ratingsByCar`, the same summary
    as every page, and a failed read drops only the ratings).
  - The spec line is `carSpecs` (`src/lib/car-specs.ts`): seats, then AWD / Hybrid / Snow tires
    when the car's row says so, then MPG. It reads `cars.features` by exact name
    ("All-wheel drive", "Snow tires"), so renaming a feature there drops it from the cards.
  - The image has `alt=""`: the heading names the car, and the link read it twice.
  - `showDates={false}` (on `/fleet`) drops the per-card date line, because the page states
    the dates once. `booked` mutes the card and shows the nearest free trip instead of a price.

### Fleet page (`src/routes/fleet/index.tsx`)

Rebuilt 2026-10-25 after an `/impeccable critique` (20/40). Liam asked for all of it, the
search bar centred on desktop, and one row on phones.
- **It leads with the trip.** The h1 is "7 of our 9 cars are free" for a search, or "Our fleet"
  without one. On desktop an applied search folds into a chip ("Thu, Oct 29 – Sun, Nov 1 ·
  10 AM – 10 AM · Change"). Change swaps the bar back in with its calendar open
  (`openOnMount`). "Clear dates and show every car" replaces the old Clear pill.
- **The loader calls `searchFleet`**, which returns `{ free, booked, problem }`:
  - `getAvailableCars` is now its `free` list (empty when `problem` is set), kept for the tests.
  - `searchProblem` runs before any availability is read, so an impossible search costs one
    query (the cars), not one per car.
  - Every state sorts cheapest first, then by name. It used to be A–Z without dates and by
    price with them, so cards jumped.
- **A search no car could take says why** (`searchProblem` in `availability.ts`): past dates,
  reversed dates, under 24 hours, today's pickups over, or a start inside the lead time. Each
  gets a note in our voice with the text link, and every car is shown undated. It used to say
  "No cars available for your dates" for all of these.
- **Booked cars stay on the page**, greyed after the free ones (Liam's pick), each offering
  `nearestBookableTrip`: the nearest trip of the same length and times within 30 days either
  way, earlier first on a tie. The card links to the car page with those dates.
- The line under the heading prompts for times in the dates-only state, since the daily rate
  isn't the trip price there.
- Tests: `tests/availability.test.ts` (`searchProblem`, `nearestBookableTrip`, `searchFleet`,
  the 24-hour rule), `tests/date-range.test.ts`, `tests/car-specs.test.ts`. The 24-hour and
  same-day-end guards were mutation-checked.
- Copy in the sheet inherits `text-pretty`, so no line ends on one stranded word. Check new
  copy at 390, 768, 1024, 1280 and 1440 before calling it done.

### About page (`src/routes/about.tsx`)

Rebuilt 2026-10-22 after an `/impeccable critique`. The founding story is the owners' wording,
left as written. "Why book direct" is three short reasons, and the pickup reason reads
`HOME_BASE`, `LISTED_PICKUP_FEE`, `DELIVERY_FEE` and `DELIVERY_RADIUS_MILES`. Turo appears
there only as a fee comparison ("its fees came on top of our price"), never as a place to
book (Liam's choice).
- **The photo under the story is the Ford Fusion Hybrid (car 4), the owners' first car**, still
  in the fleet (`FIRST_CAR`, linked to its page). The MR2 sat there first and read as the first
  car, which it isn't. It now sits beside the ending, as something to see at the bottom.
- **No review rating on this page** (Liam, 2026-10-22). All the reviews are imported from Turo,
  and the homepage and `/reviews` already show them. A testimonial is the proof for this page.
- **The featured testimonial** sits between "Why book direct" and the ending, with a rule
  under it. It was checked with a sample quote at 390 and 1440, since `TESTIMONIALS` is empty.
- The ending is "All set?" with "Browse the fleet" and an outlined "Contact us" (to
  `/contact`), the same height. The phone number stays in the line above them.
- **The MR2 has no caption** (Liam commented it out) until the owners tell the story behind
  the BLUEFIN plate. The only copy of `mr2.jpg` is 851px wide, so it's shown no wider than
  `max-w-md`.
- **The owners' photo has `fetchPriority="high"`** (2026-11-10). It's the page's LCP element at
  every width (checked in Chrome at 1440: LCP = the owners' photo), above the heading on phones
  and beside the story on desktop. The Fusion and MR2 photos stay `loading="lazy"`.
- **The page shows `owners.avif` from the public `site` bucket in Supabase Storage**
  (`siteImageUrl('owners.avif')`, 42KB, since 2026-11-10), not from `public/`, because srvx 0.11
  serves `.avif` from `public/` with the wrong type and no cache (see
  `deployment-and-env.md`). Storage sends `image/avif` and a one-year cache. The bucket was
  created by `scripts/upload-site-image.ts` on its first run, and that script uploads any
  non-car photo. **A changed photo gets a new name** (`owners-2.avif`), never an overwrite;
  the script refuses one, for the same caching reasons as the car photos.
  It was encoded from `public/owners.jpg` (394KB) at full size, 1198×1380, with the car photos'
  settings (SVT-AV1 CRF 34, preset 4, full-range BT.601; the JPEG is already sRGB):
  `ffmpeg -i public/owners.jpg -frames:v 1 -vf "scale=out_range=full:out_color_matrix=bt601,format=yuv420p" -c:v libsvtav1 -crf 34 -preset 4 -color_range pc -colorspace bt470bg owners.avif`.
  **Keep `owners.jpg`**: it's the master copy, and `owners-thumb.jpg` (homepage, car page and
  emails) is cropped from it. The thumbnail stays JPEG in `public/`, because email clients
  handle AVIF badly. Re-encode from the JPEG, never from the AVIF.
- **The owners' photo is captioned "Jed (left) and Nick (right), the owners."** (confirmed by
  Liam), because guests text one or the other. The alt text says the same.
- **No pets section, for now** (Liam, 2026-10-22). If it's ever added, keep it small, near the
  owners, and say the pets stay out of the cars only if that's true. Guests with allergies,
  and the pet-hair fee, make it a cleanliness question.
