---
paths:
  - "src/lib/*email*.ts"
  - "tests/email-previews.ts"
  - "tests/email-shell.test.ts"
  - "src/assets/email/**"
  - "src/lib/trip-messages.ts"
  - "src/lib/lockbox.server.ts"
  - "src/lib/payments.server.ts"
  - "src/components/trip/TripMessages.tsx"
  - "src/routes/fleet/$carSlug.tsx"
  - "src/routes/admin/trips/booked.tsx"
  - "src/routes/api/stripe-webhook.ts"
  - "tests/emails.test.ts"
  - "tests/email-previews.ts"
  - "tests/trip-messages.test.ts"
  - "tests/confirmation.test.ts"
  - "scripts/email-previews.mjs"
  - "scripts/gmail-refresh-token.mjs"
  - "supabase/migrations/*trip_messages*"
---

### Guest messages (`src/lib/trip-messages.ts`, `welcome-email.ts`, `trip-message-email.ts`)

A guest gets three messages per trip, all in the owners' wording (2026-10-19):
- **pickup instructions** when payment clears (the welcome email);
- **return instructions** once 3/4 of the trip has gone by;
- **a thank-you asking for a review** once the trip is `completed`.

`trip-messages.ts` is pure and isomorphic and is the **single source of the text**. The emails
build from it, and the trip page's Messages section (`TripMessages`, both trip pages) shows each
message once it's been sent, dated. The two cannot drift.

The car page's **"How pickup works"** block is `pickupPreview(kind)`, in the same file, beside
the pickup message it summarises (2026-10-20). It covers home, airport and delivery, and
returns null for the hotel and light rail until Liam signs off those drafts.
`tests/trip-messages.test.ts` checks each fact it repeats (which ramp for which terminal, the
lockbox, "the day before") against the email. **Change a pickup message → check its preview.**
Next to it, **"Your hosts"** shows `HOSTS` from `business.ts` ("Jed & Nick", as the owners
sign their messages), `public/owners-thumb.jpg` (an 11KB crop of `owners.jpg`) and a text link
to `CONTACT_SMS_HREF`.

- **Which text depends on the pickup**, through `pickupMessageKind(bookings.pickup_location)`:
  - the home-base address or `'Home base'` is home;
  - a `PICKUP_LOCATIONS` `bookingLabel` is airport, hotel or transit;
  - anything else is delivery.
  The booking stores only that string, so **renaming a location's `bookingLabel` moves its
  older bookings onto the delivery messages**.
- Liam supplied home, airport and delivery pickup; home and airport return; and the thank-you.
  Hotel and light-rail pickup and return, and the delivery return ("we'll reach out to arrange
  collecting it"), were drafted to match and are waiting on his review.
- **No message mentions Turo** (Liam's rule, enforced by `tests/trip-messages.test.ts`).
  "Tell your host on Turo" became reply/text `CONTACT_PHONE`, and "Turo reviews" became a
  review on the trip page.
- The templates' hard-coded "2034" is the car's own code through `guestLockboxCode`.
  `prepaid-refuel` swaps "return at the same fuel level" for "you prepaid for fuel".
- **Return and thank-you are sent by the payments sweep** (steps 7–8, `tripMessageDue`). Each is
  claimed on its own column, `return_notified_at` / `post_trip_notified_at`
  (`20261019120000_trip_messages.sql`), the same way as `guest_notified_at`.
  - The return message is due at `RETURN_MESSAGE_AT_FRACTION` of the trip, on the
    *current* end, so an extension moves it. It is never sent after the end.
  - The thank-you waits for `auto_complete_bookings` and is skipped
    `POST_TRIP_MESSAGE_WINDOW_DAYS` after the end. The migration marks every trip completed
    before it as already thanked.
  - **Until the `payments-sweep` pg_cron job is scheduled, neither goes out automatically.**
- Preview any of them on a real booking from the Booked tab's "Send test email" select. Guest
  templates go to that booking's guest.

`notifyGuestBookingConfirmed` mirrors `notifyAdminBookingConfirmed` exactly, claiming on
`bookings.guest_notified_at`. **There are four confirmation paths** — both webhook events,
`confirmBooking`, and the revival branch in `getTripForGuest` that confirms a booking whose
webhook never arrived. **Since 2026-10-07 all four call `confirmPaidCheckout`**
(`src/lib/payments.server.ts`), which applies `checkoutPaymentEffect`, re-checks the dates of
a payment that arrived after its hold lapsed (refunding it — `canceled_by: 'system'` — if
they were taken), moves the row, and then calls `onBookingConfirmed`, which records the saved
card, places the deposit hold if the trip starts within a day, then sends both emails — in
that order, so a same-day trip's welcome email can describe the hold. A fifth path must
call `confirmPaidCheckout` too; never update the status or call the notify functions directly.

**The lockbox code is withheld from a guest until the trip's deposit hold is in place** (or an
owner waived it) — `guestLockboxCode` in `src/lib/lockbox.server.ts` is the only way a guest
gets it: the trip page, `getTripLockboxCode` (callable directly, so it gates non-admins too)
and the welcome email all go through it. Owners always see the code.

**Since 2026-12-03 the gate also needs readiness `ready`**: insurance verified and the rental
agreement signed (`.claude/rules/insurance-and-rental-agreement.md`). So the welcome email never
carries the code now. **The code goes out once**, in whichever email opens the gate last: the
"hold placed" email (subject "Your {car} is ready") when the trip is already ready, or "You're
all set" (`requirements-email.ts#sendTripReadyEmail`) on approval when the hold is already in.
Every email without the code says why. **A trip booked within a day gets one email**: the
welcome email carries the hold paragraph and claims the hold's `receipt_sent_at`, and
`sendDepositHeldEmail` skips a first hold while `guest_notified_at` is null.

The **lockbox code lives in `car_secrets`, not on `cars`** — `cars` is readable by `anon` with
`GRANT ALL`, so a column there would publish every car's door code with the anon key. A
column-level `REVOKE` does not fix that (a table-level grant isn't narrowed by one). The table
has no policies at all and is granted only to `service_role`; `getTripForGuest` reads it fresh
each load, so a rotated code is right on the page even when the emailed one has gone stale.

**Codes are set on each car's Vehicles page** (`setVehicleLockboxCode`, since 2026-10-13; before
that they were inserted by hand). A car with no code is silent: `trip-messages.ts` drops the
code sentences entirely rather than printing "null", so the email and trip page simply say the
code will follow. If a guest reports not getting a code, check the car's Vehicles page (or for a
`car_secrets` row) before debugging anything else. `car_secrets.vin` holds each car's VIN,
entered by Liam in Supabase. The car's Vehicles page shows it read-only with an NHTSA recall
link; there is deliberately no way to edit it on the site.

Rotating a code takes effect on the trip page immediately. **The emailed copy
goes stale** — the "hold placed" email goes out about a day before pickup, which narrows that
window but doesn't close it.

### How every email looks (`shell` in `src/lib/email-template.ts`, 2026-12-11)

Chosen with the owners after many previews: **no colour**, a cream card (`#f7f5ef`) on a
darker cream page (`#efece4`), off-black text and buttons, the **text logo at the top** and the
**car with the BLUEFIN plate above the footer line**. Every email goes through `shell`, so a
change there reaches all of them; **never type a colour into one email**, use `INK`, `MUTED`,
`LINE` (`tests/email-shell.test.ts` fails on the old green and greys in any `*email*.ts`).
- **The logos are pictures in Supabase Storage**, the public `site` bucket
  (`email-logo-light-v1.png`, `email-logo-dark-v1.png`, `email-car-light-v1.png`,
  `email-car-dark-v1.png`, through `siteImageUrl`). The masters are in `src/assets/email/`;
  `scripts/upload-site-image.ts` puts them up. **Never link an email picture from `SITE_URL`**:
  Gmail fetches pictures from its own servers, which can't reach a laptop, so the first
  version (pictures in `public/email/`) showed broken logos in every email sent from the dev
  server, and would have on the live site until a deploy (2026-12-11).
  `tests/email-shell.test.ts` checks every picture comes from Storage. Gmail caches a picture
  by its address for good, and the upload script refuses an existing name: **a changed
  picture gets a new name** (`-v2`), uploaded before the deploy that uses it.
- **Swap, the dark version.** The light pictures are black with the card's cream built in; the
  dark ones are cream on transparent. A `<style>` block with
  `@media (prefers-color-scheme: dark)` and the `color-scheme` meta tags shows the dark
  pictures and darkens the card in **Apple Mail and Outlook on Mac and phones**. **The Gmail app
  can't do this**: it removes the media query and flips the email's colours itself but never
  its pictures, which is why the light pictures carry their cream (in Gmail's dark mode they
  show as cream tiles, an accepted cost). The dark pictures sit in `<!--[if !mso]>`, because
  Outlook on Windows ignores `display:none` on a picture and would show both.
- **Every picture is a link to the site** (`swappedImage`): Gmail puts download and
  save-to-Drive buttons over any picture that isn't a link, on hover. Liam saw them on the
  first build; Turo's emails don't have them. `tests/email-shell.test.ts` checks it.
- **`npm run emails` follows the computer's light/dark setting**, like Apple Mail: on a Mac in
  dark mode every preview shows the dark version. To see the light one, switch the Mac to
  light, or in Chrome DevTools use Rendering → "Emulate CSS prefers-color-scheme: light".
- Elements the dark version needs to find carry classes: `bf-page`, `bf-card`, `bf-muted`
  (grey text), `bf-btn` (the button turns cream), `bf-box` (a strong outline that turns cream).
  A new strong outline in an email needs `bf-box`, or it goes dim in dark mode.
- The Turo alerts keep their amber and red headings on purpose: they're warnings to us.
- Considered and dropped (2026-12-11): the forest-road still as a band or as the whole page.

### Outbound email (`src/lib/email.ts`, `src/lib/booking-email.ts`)

`sendEmail()` sends through the Gmail API using the same OAuth client `syncTuroBookings` reads with — it knows about messages, not bookings. `booking-email.ts` holds the admin "trip is booked" template (modelled on the Turo host email it replaces) and `notifyAdminBookingConfirmed()`.

Four paths can confirm a booking — `payment_intent.succeeded` and `charge.succeeded` in the webhook, the `confirmBooking` fallback, and `getTripForGuest`'s revival — and Stripe retries webhooks, so **all four go through `confirmPaidCheckout` → `onBookingConfirmed`, which calls `notifyAdminBookingConfirmed`, and the database decides who actually sends**. It claims the send with a conditional update on `bookings.admin_notified_at` (`.is('admin_notified_at', null)`), so exactly one caller gets a row back; the rest no-op. It never throws, and releases the claim if the send fails. When adding a fifth confirmation path, call `confirmPaidCheckout` there too rather than reasoning about which path "really" confirms.

Emails about money after checkout (receipts, pay links, deposit held/declined/captured/released,
extensions, owner alerts for refund failures and chargebacks) are in `src/lib/charge-email.ts`.
Each claims its send on a `booking_charges` column (`receipt_sent_at`, `action_email_sent_at`)
or is only called by whoever won a conditional update, so none can send twice.

`sendTestBookingEmail` (admin-only, in `db.ts`) re-sends the email for any existing booking ignoring the claim, so the template can be checked without paying for a trip.
