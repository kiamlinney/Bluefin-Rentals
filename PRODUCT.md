# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

**Guests** renting a car in Minneapolis–Saint Paul. Bluefin isn't taking live bookings yet, so
there is no booking data. The owners expect a mix of three groups, none of them leading:

- **Turo regulars** who already know Bluefin from Turo and now book direct;
- **locals between cars**: a car in the shop, or a weekend that needs something bigger;
- **visitors flying into MSP**: the home base is about 10 minutes from the airport.

Guests mostly book and manage trips on their phones. They sign in at checkout, verify a
driver's licence, pay, then pick the car up themselves.

**Owners** run the business from the admin pages: the trip calendar, reservations, pricing,
vehicles, customers, deposits and charges. Jade and Nick run operations, and Liam builds and
runs the site. The admin pages are a daily work tool, not a showcase.

## Product Purpose

Bluefin Rentals (Bluefin Rentals LLC, Saint Paul) rents its own small fleet directly, moving
the business off Turo to stop paying marketplace commission. The site has to do everything
Turo did for a guest and for the owners:
- browse, price and book a car;
- verify the driver and take payment, holding a deposit;
- run the trip;
- handle extensions, extras, cancellations and refunds.

Success is guests booking direct with confidence, and the owners running the fleet from one
place.

## Positioning

Three reasons to book direct, weighted equally:

1. **Real people, no counter.** You deal with the owners themselves, not a call centre or a
   bot. Pickup is self-serve with a lockbox: no line and no upsell.
2. **The price you see is the price you pay.** No marketplace or booking fees, and longer
   trips get cheaper.
3. **Convenience.** Pick up at the home base near MSP or a listed spot in Saint Paul or
   Minneapolis, or have the car delivered in the Twin Cities. Book in minutes.

A big rental company can't claim the first. Turo can't claim the second, because its fees sit
on top of the host's price.

## Operating Context

- **Trip flow:** search dates, then choose a car and a pickup on the car page. At checkout:
  sign in, verify a driver's licence (Stripe Identity), choose a rate and extras, pay by card
  (Stripe). Then the welcome email, the deposit hold about a day before pickup, the lockbox
  code, the return message, and a thank-you asking for a review.
- **Pickup and return times** fall inside the daily opening hours, which come from
  `src/lib/availability.ts`.
- **Pickup options:** the home base (free), listed locations and delivery (each with a fee).
  Fees and hours live in code constants. Never type them into a page.
- **Rates:** non-refundable, or refundable for a surcharge. The cancellation, deposit and
  terms pages are commitments customers hold the business to.
- **The owners' working day:** the admin calendar shows Bluefin and Turo trips together, since
  the Turo bookings are synced from email during the migration. They also see Booked/History
  trip cards, reservation pages, and owner actions (charge, refund, swap vehicle, approve
  extensions and extras).
- **Devices:** guests are mostly on phones, so check against a real iPhone viewport.

## Capabilities and Constraints

- **Stack:** an existing TanStack Start (React 19) and Tailwind v4 app, with Supabase and
  Stripe. It's hosted on Railway at rentbluefin.com.
- **Fleet:** nine everyday used cars, model years 2012–2018: Civic, Corolla, Camry, Fusion,
  Fusion Hybrid, Prius, CR-V, Cherokee and Outback. Prices change through pricing rules, so
  read them from data.
- **Pre-launch:** bookings are paused on purpose. The terms and privacy pages are drafts with
  open owner decisions marked on the page.
- **Money copy is binding.** Every charge, fee and refund rule shown to a guest must match the
  code and the policy pages.
- **Never invent** a price, fee, offering, testimonial or review. Leave a visible placeholder
  or ask.
- Business facts (name, phone, email, hours) come from `src/lib/business.ts`.

## Brand Commitments

- The name is **Bluefin**, with a lowercase f, in every piece of copy and every email subject.
  The legal name is Bluefin Rentals LLC.
- **Voice:** first-person "we", plain and warm, honest about trade-offs, with short sentences
  and no corporate filler. The about page sets the tone ("Not a call center. Not a bot. Us.").
- **Turo is backstory only.** It's fine in the founding story, but never presented as a place
  to book. The guest emails never mention it.
- The founding story names **Jed**, on purpose. Leave it as written.

## Evidence on Hand

- **Photos:** `public/owners.jpg` (Jade and Nick) and `public/mr2.jpg`. The homepage hero
  video has the poster `public/background-poster.webp`.
- **Car photos:** real listing photos for every car, AVIF in the `car-gallery` bucket, read
  through `src/lib/car-images.ts`.
- **Reviews:** Turo reviews imported to `/reviews` (`source = 'turo'`). Guest reviews arrive
  after completed trips.
- **Testimonials:** none yet. The feature stays hidden until a guest gives written permission
  (`src/lib/testimonials.ts`).
- **Gaps:** there's no Instagram account and no branded social card. Never fake reviews,
  testimonials, press, or booking counts.

## Product Principles

1. **Feel like dealing with people, not a platform.** Every surface should sound like the
   owners and make them reachable.
2. **Price honesty over persuasion.** Show the real total early, explain each fee, and never
   hide a cost behind a later step.
3. **Self-serve without being left alone.** The guest can do everything themselves, and help
   is always one text or call away.
4. **Policies are promises.** What a page says about money or cancellations is what the code
   does.
5. **Admin is a tool for three people.** Prefer speed and clarity for the owners' daily work
   over polish they won't notice.
