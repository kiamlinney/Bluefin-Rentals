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
- **The homepage and `/fleet`'s search read the whole fleet's availability at once**
  (`loadUnavailabilityByCar`, 2026-12-09): five queries sent together, however many cars, and
  the cars, the viewer and the pricing inputs (`loadQuoteInputs`) together before that. Two
  rounds in all. Until then each car was read on its own, five queries per car in two rounds
  each, and the pricing waited behind them: about 55 requests and 1.3–1.9s per homepage
  visit on the dev server (the `[slow request]` log found it). After: the whole homepage in
  about 0.4s. **Never read per car in a loop.** "takes as many queries for twelve cars as for
  two" (`tests/homepage.test.ts`) fails if the count grows with the fleet: per-car reads put
  back gave 64 queries instead of 14.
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
- **The phone hero video is cropped so the road runs down the middle** (Liam, 2026-12-09).
  `background-v3-mobile.mp4` is v2 (720×1280, road centred at x≈337) cropped to 674×1280 from
  the left, re-encoded with x264 CRF 26 (2.0MB, v2 was 2.2MB). **Don't use `object-position`
  for this**: it moves the poster too, and `/background-poster.webp` is landscape, so on a
  phone its road lands at the screen's edge. The poster stays up for good on an iPhone in Low
  Power Mode. A new crop gets a new name (`-v4`), never an overwrite. The desktop video is
  unchanged.
- **The hero video is re-picked in JS whenever the width crosses `PHONE_HERO`** (the effect
  in `Home`, 2026-12-09). A browser chooses among `<source media>` once, at load, and never
  again, while `<picture>` re-checks on resize. So a page loaded wide and then narrowed
  (Chrome's phone view without a reload) played the desktop video, off centre, over the
  phone still; Liam saw exactly that and thought the crop hadn't worked. The `<source>`s
  stay for the first pick before hydration. A fresh phone load still fetches one video.
  **To check a phone layout in Chrome, reload after switching to phone view**, or the video
  you see is whatever the page picked before.
- **The hero's still is a `<picture>` behind the video, not the video's `poster`** (2026-12-09).
  `poster` can't change with the screen, so phones kept the landscape still, road 17px left,
  until the video loaded, and for good with autoplay off. Phones now get
  `public/background-poster-mobile.webp`, v3's first frame (WebP q70 via Pillow, 84KB; this
  machine's ffmpeg has no WebP encoder), so the switch to the video can't be seen. Its
  `media` must match the phone video's `<source>`. A video with no poster draws nothing
  until its first frame, so the still shows through. Re-crop the video and you re-make this
  frame. **On an iPhone check it in Low Power Mode too**: the video never plays there.
- **The subtitle's city is its own line on phones** (`block sm:inline`). Left to wrap, it fit
  on one line in the phone's system font, then jumped to two when Mona Sans (wider, then
  loaded from Google Fonts with `display=swap`) arrived. Hero copy on phones breaks where we
  say, never where the font happens to. The font is now ours, preloaded, with a size-matched
  stand-in (`ui-conventions.md`, "Font"), but the explicit break stays.
- **The hero's two labels balance their arrows on phones**: "Book Now" has
  `max-sm:pl-[22px]` (gap-2 + 14px icon) and "Learn more" `max-sm:pl-[30px]` (gap-3 + 18px
  arrow), so the words, not the word-plus-arrow boxes, sit on the centre line. Change an
  icon size or gap and change the padding with it. Measured at 390px: both words centred
  at 195.0.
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
- **On desktop the owners' photo never slides before it sticks** (Liam, 2026-12-10). The
  section's `lg:pt-8` puts the photo at 64px (navbar) + 32px = 96px, which is its
  `lg:sticky lg:top-24`, so it stays still while the story scrolls past and leaves with
  the end of the story. It used to start at 160px (`lg:py-24`) and creep up 64px first.
  Measured at 1024, 1280 and 1440. The navbar height, this padding and `top-24` move together.
- **The owners' photo has `fetchPriority="high"`** (2026-11-10). It's the page's LCP element at
  every width (checked in Chrome at 1440: LCP = the owners' photo), above the heading on phones
  and beside the story on desktop. The Fusion and MR2 photos stay `loading="lazy"`.
- **The page shows `owners.avif` from the public `site` bucket in Supabase Storage**
  (`siteImageUrl('owners.avif')`, 42KB, since 2026-11-10), not from `public/`, because srvx 0.11
  serves `.avif` from `public/` with the wrong type and no cache (see
  `deployment-and-env.md`). Storage sends `image/avif` and a one-year cache.
  **Check it with a GET, not `curl -I`** (2026-12-09): a HEAD request skips Supabase's CDN
  (`cf-cache-status: DYNAMIC`) and always answers `private, no-cache`, which looked like the
  cache had broken. A GET (`curl -s -o /dev/null -D - <url>`) shows the real header:
  `public, max-age=31536000`, `HIT`, for this photo and every hero video. The bucket was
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
