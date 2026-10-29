---
paths:
  - "src/lib/reviews.ts"
  - "src/lib/testimonials.ts"
  - "src/lib/trip-media.ts"
  - "src/routes/reviews.tsx"
  - "src/routes/testimonials.tsx"
  - "src/routes/admin/business/ratings-reviews.tsx"
  - "src/routes/_authed.trips.$bookingId_.photos.tsx"
  - "src/components/reviews/**"
  - "src/components/TestimonialQuote.tsx"
  - "src/components/trip/TripMedia*.tsx"
  - "tests/trip-media.test.ts"
---

### Ratings & reviews (`src/lib/reviews.ts`, review functions at the end of `db.ts`)

A review belongs to a **booking** (`reviews.booking_id`, unique), and only a `completed` one. `createReview` takes just the booking id and copies `car_id`/`user_id` off the row, so a guest can only review a car they actually rented. Never accept a car id from the client for a guest review. Imported Turo reviews (`source = 'turo'`, admin-entered) are the only rows without a booking.

Reviews disappear in two ways, and they're different on purpose. A guest deleting their own review **hard-deletes** it, so the trip can be reviewed again. An admin removing one **sets `removed_at`**, so the booking stays taken and the review can't just be re-posted. Every read filters `removed_at is null`.

The table has no write policies: all writes go through the service-role client after the server function's own checks. Anonymous reads go through a column grant that leaves out `user_id` and `booking_id`. `getReviews` works out `is_mine` server-side and strips `user_id` before returning. All three pages (`/reviews`, `/fleet/$carSlug`, `/admin/business/ratings-reviews`) summarise through `summarizeRatings` so their numbers can't disagree.

### Testimonials (`src/lib/testimonials.ts`)

Longer statements from repeat guests, asked for directly by the owners. They're separate from
reviews: hard-coded in the `TESTIMONIALS` array, with no table and no admin UI. Each is
`{ quote, name, date: 'YYYY-MM' }`. **Array order is display order**, and `/about` features
the first entry, so the strongest goes first.

**While the array is empty, the feature doesn't exist.** `/testimonials` throws `notFound()`,
and the About quote, the line on `/reviews`, the footer link and the sitemap entry all hide
behind `HAS_TESTIMONIALS`. Add an entry and they all appear together.

**Publish a testimonial only with the guest's written OK** on both the words and the name, and
keep that email. Never invent one, and don't trade a discount for a statement unless the page
says so. There is deliberately no Review JSON-LD: Google treats a business's reviews of itself
on its own site as self-serving.

### Trip photos (`/trips/$bookingId/photos`, trip media in `db.ts`)

**Guests can't upload trip photos for now** (Liam's clients, 2026-10-20: unnecessary; what
matters is the owners' photos). The switch is `GUEST_TRIP_MEDIA_UPLOADS_ENABLED` in `db.ts`.
- Off, a guest still sees the owners' photos and the photos page is view-only. The trip page
  links there only once there are photos.
- `createTripMediaUploadUrls` and `recordTripMedia` refuse non-admins, because they're
  callable directly (`tests/trip-media.test.ts`).
- The guest copy that asked for photos changed with it: the trip page's countdown line, terms
  ("Pickup and return", "Reviews and photos") and the privacy policy's photos paragraph. The
  old wording is kept in JSX comments beside the new. **Turning guest uploads back on means
  restoring that copy too.**
