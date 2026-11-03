---
paths:
  - "src/routes/fleet/$carSlug.tsx"
  - "src/components/PhotoGallery.tsx"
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
  - **Main photo:** takes `aspect-[5/3]`, because every main photo is 5:3 (1242×745, or 1240×744 for the Cherokee). A fixed height on a narrow screen cropped the sides off each car.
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

All photos live in the **`car-gallery`** bucket. There was a second bucket called
`car gallery` — with a space, so every URL carried `%20`; buckets can't be renamed, so the fix
was a new bucket and a copy. **It holds nothing the site reads; it can be deleted.**

The photos are real Turo listing exports: **`.avif`, 5:3 (1242x745), ~40-190KB each**, replacing phone
screenshots that were 1206x2622 portrait and ~1.3MB. **Don't convert them to WebP or re-encode
them** — they're already lossy AVIF at the right size for every slot that renders them, so a
transcode only loses quality.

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

`scripts/upload-car-images.ts` uploads from `ClaudeFiles/car_images/<Folder>` and prints the SQL
for `image_url`/`gallery_images`. Two things it exists for:

- **`cacheControl: '31536000'`.** The Supabase dashboard uploader sets its own value and gives
  you no way to change it; the old bucket's `max-age=3600` meant a revalidation round trip per
  image per page view. **Verify a cache header with GET, not HEAD** — Storage returns `no-cache`
  on HEAD regardless of what's stored, which reads exactly like the setting having failed:
  `curl -s -D- -o /dev/null -r 0-0 '<url>' | grep -i cache-control`.
- **Gallery order.** The four corners were renamed out of the middle of the numbered run, so each
  car's numbering has exactly four holes and those holes are where the corners belong
  (`bottom_left, top_right, top_left, bottom_right`, ascending). The script derives that and
  throws rather than guessing. Fusion (car 3) is numbered differently and is written out in
  `MANUAL_ORDER`. It **cannot** detect a deleted numbered file — the hole count comes out to four
  by construction — so if you remove a photo, re-read the printed SQL.

**Order of operations when adding a car:** upload the files, *then* run the SQL. The page reads
`image_url`/`gallery_images`, so a row pointing at files that aren't uploaded yet is a broken
gallery.

The car page's four corner thumbnails are `hidden lg:block` and carry `loading="lazy"`
**deliberately**: browsers fetch `display:none` images, so without it phones downloaded
280-600KB per car page that never rendered (measured in Chrome — 5 image requests down to 1).
`fetchPriority="high"` belongs on the main photo **only**; it works by ranking one resource above
others, so spreading it across all five puts the LCP image back in a five-way contest.
