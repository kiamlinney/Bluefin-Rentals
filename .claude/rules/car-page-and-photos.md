---
paths:
  - "src/routes/fleet/$carSlug.tsx"
  - "src/components/PhotoGallery.tsx"
  - "src/components/CarPhoto.tsx"
  - "scripts/car-photo-plan.ts"
  - "tests/car-photos.test.ts"
  - "src/components/PickupLocationPicker.tsx"
  - "src/components/PriceBreakdown.tsx"
  - "src/components/CarCard.tsx"
  - "src/lib/car-images.ts"
  - "src/lib/slug.ts"
  - "scripts/upload-car-images.ts"
---

### Car page below `lg`, photo gallery

- **Car page below `lg`** (Turo-style):
  - **Order:** the photo comes first and runs edge to edge, then the title and spec chips, then "Your trip" (`order-first` on the widget column), then features and reviews. Desktop keeps its original layout.
  - **Main photo:** takes `aspect-[5/3]`, because every main photo is 5:3 (1242×745, 1240×744 for the Cherokee, 1242×746 when converted from our own originals; the encoder needs even sizes). A fixed height on a narrow screen cropped the sides off each car.
  - **Bottom bar:** a sticky bar carries the total and a single button that walks through "Select dates", "Select times", then "Continue". "Select times" scrolls to the fields and opens the missing time's dropdown (since 2026-10-20; it used to only scroll). It's `sticky`, not `fixed`, so it settles above the site footer instead of covering it.
    **Keep its `transform-gpu` and the `key` on the total** (2026-11-02). On an iPhone,
    changing the pickup collapses the picker's panel above, and Safari left the old total
    painted on the sticky bar until the next scroll, while Details already showed the new one.
    React had updated the text; Safari hadn't repainted it. Its own layer and a fresh node per
    total fix it. Chrome never shows the bug.
  - **Time lists:** unavailable slots stay visible and greyed (Liam's call, 2026-10-20), as native `disabled` buttons. Rows are 44px below `lg`. When another trip or the lead time blocks part of the day, a short sticky note at the top of the list says why (`startTimeNote`/`endTimeNote`). It's the short form of `conflictMessage`.
- **`PhotoGallery`** (`src/components/PhotoGallery.tsx`) opens *on top of* the car page rather than replacing it, so closing it keeps the scroll position. Tapping a photo opens a lightbox (arrow buttons, arrow keys, swipe), and Esc backs out one layer at a time: lightbox, then grid, then the page.

### Car photos (`src/lib/car-images.ts`)

**Never hand-build a storage URL.** `carMainImageUrl(carId)` covers the single photo most
surfaces show, `carPhotoUrl(carId, 'top_left')` the car page's fixed slots, and
`carImageUrl(carId, fileName)` exact names out of `cars.gallery_images`. The URL was duplicated
across ten files before this existed, which is what made changing buckets a day's work.

All car photos live in the **`car-gallery`** bucket. (Photos that aren't cars, the owners' so
far, are in the public **`site`** bucket through `siteImageUrl`; see "About page" in
`homepage-fleet-about.md`.) There was a second bucket called
`car gallery` — with a space, so every URL carried `%20`; buckets can't be renamed, so the fix
was a new bucket and a copy. **It holds nothing the site reads; it can be deleted.**

The photos are **`.avif`, 5:3, 1242 wide, ~40-200KB each**, replacing phone screenshots that
were 1206x2622 portrait and ~1.3MB. Two sources, both handled by `scripts/upload-car-images.ts`
(rebuilt 2026-10-29):
- **Turo listing exports** (1242x745). **Never re-encode these**: they're already lossy AVIF at
  the right size, so a transcode only loses quality. The script uploads them untouched.
- **Our own originals** (camera JPG, iPhone HEIC, PNG, or an AVIF wider than 1242). The script
  converts them the way Turo does: upright from the rotation tag, sRGB, centre-cropped to
  5:3, AVIF (SVT-AV1, CRF 34), metadata stripped. That's encoding once from the master, not
  a re-encode. Liam asked whether to keep using Turo's downloads. They're fine for now, but
  they stop once we leave Turo and they're a generation down from the camera file. **Keep the
  camera originals somewhere safe outside the repo** (they're ~7MB each); they can't be remade.

**Every photo exists twice in the bucket: `name.avif` (1242 wide) and `name@2x.avif` (up to
2484)**, since 2026-10-29. `CarPhoto` (`src/components/CarPhoto.tsx`) asks for the `@2x` only
at `lg` and up, through `<picture><source media>`. Below `lg` it's always the standard copy:
a 3x phone would otherwise pick the `@2x` for a ~430px-wide photo, doubling the LCP download.
Measured in Chrome: 1440 wide at 2x got `main@2x.avif`, 430 wide at 3x got `main.avif`. A Turo
export has nothing sharper, so its `@2x` is the same bytes; every photo having both names is
what lets the site ask without knowing the source. Used by the car page's main photo and
`PhotoGallery` (grid and lightbox). The four corner thumbnails stay plain `<img>`: at 196px
tall the standard copy is already sharp. `<picture>` is `display: contents` so the `<img>`
sizes against its parent as before.
- **Upload before deploying.** If the site ships `CarPhoto` before a car's `@2x` files exist,
  desktop retina visitors get a broken main photo and gallery: the browser won't fall back to
  `src` when the chosen `srcset` URL 404s. **Run the script for every car once** (no folder
  arguments) before the first deploy with `CarPhoto`, and use the script for every photo
  after. The dashboard uploader doesn't write `@2x`.

**Replacing a car's photos means a new version folder, never uploading over the old files**
(since 2026-10-29). `PHOTO_VERSIONS` in `car-images.ts` maps car id to version, and
`carPhotoFolder` turns that into `car_8` (version 1, where every car's first set lives) or
`car_8/v2`. Every URL helper goes through it, and `CarCard` now uses `carMainImageUrl` rather
than `cars.image_url` so it follows too. Two reasons it isn't `?v=2` on the URL:
- **Photos are served with a one-year `Cache-Control`**, so a browser that has the old
  `main.avif` keeps showing it after an overwrite.
- **Supabase's CDN ignores query strings.** Checked 2026-10-29: a never-seen
  `main.avif?v=probe…` came back `cf-cache-status: HIT`, the same object. Its docs advise a new
  path for a changed file; with Smart CDN (Pro and up) an overwrite clears the CDN within 60s
  but never the browser.
A new path is new to every cache, and the live site keeps showing the old set, whole, until
the deploy that switches it. File names stay the scheme below; only the folder changes.

**Steps:**
1. Bump the car's number in `PHOTO_VERSIONS`.
2. Swap the files in its local folder.
3. Run the script and run the SQL it prints.
4. Deploy.
5. Run the script with `--prune`.

**`--prune`** deletes everything under `car_<id>/` that the current set doesn't use (older
version folders, unused numbers). It refuses a car until the car's row holds this set's
`image_url`/`gallery_images` (SQL run) **and** `https://rentbluefin.com/fleet/<id>`'s `og:image`
shows the current folder (deployed). So it can't delete anything the site or the database still
shows. Test it with `--dry-run`. It leaves Supabase's `.emptyFolderPlaceholder` alone. On
2026-10-29 the bucket held nothing else extra. **Cost of pruning:** emails already sent
point at `cars.image_url` as it was then, so an old email's car photo breaks once its version
is pruned. Gmail's proxy keeps its own copy, so most won't notice. The old `car gallery`
bucket (with the space) is still unused and can be deleted in the dashboard.

Every car has them, so the helper is **one bucket and one extension** with no per-car exception.
It briefly carried both, for the retired Cherokee (car 6), which was totalled before photos were
pulled. **Car 6 was deleted outright on 2026-10-05**, together with its two bookings — sandbox
tests, `livemode=false` intents, nothing else attached.

**Deleting a car is not normally possible.** `bookings.car_id` is `ON DELETE RESTRICT`, so a car
with any booking — including a completed one — refuses to delete until those bookings go, and
deleting a real booking destroys a financial record (see "Money is a legal record"). Six tables
reference `bookings` (`booking_additional_drivers`, `booking_charges`, `booking_extensions`,
`booking_extras`, `reviews`, `trip_media`) and six reference `cars` (`bookings`,
`car_blocked_dates`, `car_price_overrides`, `car_secrets`, `reviews`, `turo_bookings`). Car 6 was
only safe because every one of those counts was zero apart from the two test bookings. To delete
**test** bookings (every booking before launch is one), use `ImportantFiles/delete-test-bookings.sql`,
which deletes the child rows in FK order inside a transaction you commit by hand; never run it once a
real booking exists. Retiring a
car normally means `is_available = false`, not a delete — and note **`getCarById` doesn't filter
`is_available`**, so a retired car's page and its trips' pages still render and still need photos.

`scripts/upload-car-images.ts` converts where needed, uploads from `ClaudeFiles/car_images/<Folder>`
and prints the SQL for `image_url`/`gallery_images`:

```bash
node --experimental-strip-types --env-file=.env scripts/upload-car-images.ts [Folder ...] [--dry-run | --convert-only] [--force]
```

- Needs `ffmpeg` (Homebrew, with libsvtav1; 9.0.1 when built) and macOS `sips`. sips converts
  the colour to sRGB (iPhones shoot Display P3) and keeps the rotation tag; ffmpeg 9 applies the
  tag itself. Both were checked with a rotated test JPEG and a HEIC, 2026-10-29.
- **Converts only if needed:** a Turo-sized AVIF goes up untouched. A converted copy is cached
  in `<Folder>/.converted/` and reused while it's newer than its source, so a re-run only
  converts new or replaced photos (`--force` redoes them). Results are written to a temp
  folder and moved in at the end, so a crash never leaves a half-file that looks up to date.
- **Refuses rather than guesses**: a 5:3 crop losing over 20% (`MAX_CROP_LOSS`; 3:2 loses 10%,
  4:3 20%, a portrait shot ~60%), two files with one name (`main.jpg` + `main.avif`), and
  Turo's random download names (`9xnHTjgzSWObnrH9aVcAeQ.avif`). Rename those into the scheme
  below first. Spaces around a name are ignored (Finder's batch rename makes `" 1.JPG"`).
- The decisions are pure functions in `scripts/car-photo-plan.ts`, tested by
  `tests/car-photos.test.ts`. The script itself isn't part of `npm test` because it needs
  ffmpeg and real files. `CAR_IMAGES_DIR` points it at a copy of a folder for a trial run.
- SQL is printed only for a car whose every photo uploaded.

Two things it existed for before it converted anything:

- **`cacheControl: '31536000'`.** The Supabase dashboard uploader sets its own value and gives
  you no way to change it; the old bucket's `max-age=3600` meant a revalidation round trip per
  image per page view. **Verify a cache header with GET, not HEAD** — Storage returns `no-cache`
  on HEAD regardless of what's stored, which reads exactly like the setting having failed:
  `curl -s -D- -o /dev/null -r 0-0 '<url>' | grep -i cache-control`.
- **Gallery order** (Liam's naming rule). Liam numbers a car's photos in gallery order, then
  renames five of them `main`, `bottom_left`, `top_right`, `top_left`, `bottom_right`. Each
  named photo keeps the position its number held, so the numbering has holes, and the names
  fill the holes in that order (ascending).
  - **`main` is position 1** (the rule from 2026-11-05 on: Prius v2, Fusion Hybrid v2, CX5),
    so there are five holes and `main` takes the first. Example: CX5 has 3, 4, 6, 7, 9, 10,
    11, 13, so main 1, bottom_left 2, top_right 5, top_left 8, bottom_right 12.
  - **The first sets put `main` ahead of the run, uncounted**, so only the four corners fill
    holes. The script lists them in `MAIN_AHEAD`: Civic, Cherokee, Camry, CR-V, Outback,
    Corolla. **Don't rename their files to the new rule.** It would put different photos at
    names browsers have cached for a year, and the order is already right. When one gets a
    new set (new version folder), name it the new way and take it off the list.
  - **Fusion (car 3) is numbered differently again** and is written out in `MANUAL_ORDER`.
  - The last corner can come after the highest number (Prius: bottom_right is 10th, after 9).
  - Both readings fit a folder with no `1`, so the script can't tell them apart; that's why the
    list exists. On 2026-11-06 every car's derived order was checked against its live
    `gallery_images`, and all ten matched.
  - The script throws rather than guessing when the hole count is wrong. It **cannot** detect a
    deleted numbered file, because the hole count comes out right by construction. If you
    remove a photo, re-read the printed SQL.

**Order of operations when adding a car:** upload the files, *then* run the SQL. The page reads
`image_url`/`gallery_images`, so a row pointing at files that aren't uploaded yet is a broken
gallery.

The car page's four corner thumbnails are `hidden lg:block` and carry `loading="lazy"`
**deliberately**: browsers fetch `display:none` images, so without it phones downloaded
280-600KB per car page that never rendered (measured in Chrome — 5 image requests down to 1).
`fetchPriority="high"` belongs on the main photo **only**; it works by ranking one resource above
others, so spreading it across all five puts the LCP image back in a five-way contest.
It sits on `CarPhoto`'s `<img>`, and that covers whichever `<source>` the `<picture>` picks, so
the `@2x` change needed nothing extra. **Checked 2026-11-10** in Chrome at 1440×900 2x: the main
photo is in the server HTML, `main@2x.avif` was requested first with the header `priority: u=1`
(High), and the corners went out with plain `priority: i` (the default, low). That request
header is the way to check it: Network → the request → Request Headers.
