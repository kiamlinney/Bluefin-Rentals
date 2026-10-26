# Go-live checklist

Everything between "the code is done" and "a stranger can pay us". Do the steps in order.
Step 1 is the only rehearsal; don't skip it.

*Last checked against the code: 2026-09-29.*

---

## 1. Rehearse in the sandbox, on your laptop

Test locally **before** deploying anything. Untested code never goes to the live site.

> **Status (2026-09-29): Tests 1–12 all passed.** Fixes made during the rehearsal were
> re-tested in place. Next: **1c**, then step 2. Re-run any test whose area you change
> before deploying again.
>
> **2026-10-07: Tests 13–20 added, not yet run.** They cover the fixes in
> [pre-launch-audit.md](pre-launch-audit.md). Before them: run
> `supabase/migrations/20261007120000_prelaunch_hardening.sql` in the SQL editor (the new code
> needs it), and `npm test` (must pass). Re-run Tests 1, 2, 4, 8 and 10 alongside them: the
> fixes touched confirmation, deposit placement, extension approval and cancellation.

### 1a. Set up (at the start of each testing session)

**Why:** Stripe sends webhooks from its own servers, which can't reach `localhost`, so the
Stripe CLI forwards them to your laptop. Your laptop and Railway also share **one
database**, so the rentbluefin.com endpoint (still running the old code) must be off while
you test, or it acts on your test bookings too.

- [ ] **Turn off the live endpoint.** Stripe dashboard (sandbox) → Developers → Event
  destinations → the `rentbluefin.com` endpoint → **Disable**. Don't delete it. Leaving it
  off is safe: production uses sandbox keys and bookings are paused there.
- [ ] **Start the listener** in its own terminal window, and leave it running until you're done:
  ```
  stripe listen --forward-to localhost:5173/api/stripe-webhook
  ```
  Ignore two things in Stripe's own "local listener" instructions: `--all-snapshot` (needs a
  newer CLI and isn't needed) and `stripe trigger …` (makes a payment with no booking, which
  the webhook correctly rejects with a 500).
- [ ] **Check the signing secret.** The listener prints `whsec_…`. It should match
  `STRIPE_WEBHOOK_SECRET` in your local `.env` (it stays the same on your machine). Railway
  has a **different** secret, for the rentbluefin.com endpoint. That's correct; never copy one
  into the other.
- [ ] **Bookings are open locally.** `VITE_BOOKINGS_PAUSED` isn't in your `.env`, so the Book
  button shows on your laptop. (It stays set in Railway, so the live site stays paused.)
- [ ] **Lockbox code exists.** Every available car should have a row in `car_secrets` (the
  test code is `0000`). Without one, no code ever shows and the lockbox tests can't pass.
- [ ] **CRM tables and the Identity key (for Test 21).** `customer_identities` and the
  other CRM tables exist (`supabase/migrations/20261013120000_customer_crm.sql` has been run),
  and `.env` has `STRIPE_IDENTITY_RESTRICTED_KEY=rk_test_…`: a **sandbox** restricted key
  with *Identity Verification Results: Read*, *Recent Detailed Verification Results: Read*
  and *Files: Write*. Without the key, verification still works but no licence number is kept.
- [ ] **Know that real emails go out**, to the owners' inbox and whatever email the test
  guest account uses. Links in them point at `localhost:5173` (your `.env` `SITE_URL`).

**Reading the listener:** each event appears as `--> event_name` followed by
`<-- [200] POST …`. Every line should say `[200]`. Anything else, paste it to Claude. A
`[400]` means the signing secret doesn't match, or the dev server needs a restart.

**Times in Supabase are UTC**, 5 hours ahead of Central (6 in winter), so they won't match
the site. Don't convert by hand: the tests that move a booking's time give SQL to paste into
the Supabase **SQL editor** using `now()`, which is timezone-proof. `BOOKING_ID` is the long
id at the end of the trip page's URL (`/trips/…`). To see a trip's times in Central:
```sql
select id,
       start_time at time zone 'America/Chicago' as start_central,
       end_time   at time zone 'America/Chicago' as end_central
from public.bookings
where id = 'BOOKING_ID';
```

**Test cards:** any future expiry, any CVC, any ZIP. [All of Stripe's test cards](https://docs.stripe.com/testing)

| Card | Behaviour |
|---|---|
| `4242 4242 4242 4242` | Always works |
| `4000 0000 0000 0341` | Saves fine, then **declines every charge** |
| `4000 0027 6000 3184` | **Asks for authentication** (a Stripe pop-up) every time |

### 1b. Tests

Each test says what to **do** and what to **expect**. Tick it only when every expected thing
happened.

#### Test 1: Booking saves the card
**Do:**
1. Book a trip on `localhost:5173` starting **more than 24 hours** from now. Pay with `4242…`.

**Expect:**
- The listener shows only `[200]`s.
- In Supabase, the new booking's `payment_method_id` is filled in (`pm_…`), and the guest's
  profile has a `stripe_customer_id` (`cus_…`).
- The guest trip page shows **Security deposit**: "A $1,500 refundable hold will be placed…"
  and **no lockbox code** yet.

Keep this booking; Test 3 uses it.

#### Test 2: Deposit placed at booking (trip starts within a day)
**Do:**
1. Book a trip starting **between 3 and 24 hours** from now (3 hours is the minimum) with `4242…`.

**Expect:**
- In Stripe → Payments, a **$1,500 "Uncaptured"** payment for this trip.
- The guest trip page shows the hold as placed, and the **lockbox code (`0000`) shows**.
- A "Your security hold is placed" email to the guest, including the code.

#### Test 3: The sweep places the hold later
**Do:**
1. Take the booking from Test 1 and move its start to 12 hours from now, in the SQL editor:
   ```sql
   update public.bookings
   set start_time = now() + interval '12 hours'
   where id = 'BOOKING_ID';
   ```
2. Run the sweep by hand. Replace `YOUR_CRON_SECRET` with the `CRON_SECRET` value from `.env`
   (just the value, no brackets):
   ```
   curl -X POST -H "Authorization: Bearer YOUR_CRON_SECRET" localhost:5173/api/cron/payments
   ```

**Expect:**
- The response includes `"holdsAttempted":1` and `"errors":[]`. (A `%` at the very end is just
  your terminal marking a missing newline.)
- A $1,500 uncaptured payment in Stripe, the lockbox code on the trip page, and the
  "hold is placed" email.

#### Test 4: A declined deposit
**Do:**
1. Pick a trip that starts within 24 hours and has a hold (Test 2's or Test 3's).
2. On its **admin reservation page** → Security deposit → **Release now**. (Updating the card
   only tries a new hold when the trip has none.)
3. On its **guest trip page** → Security deposit → **Update card** → enter `4000 0000 0000 0341`.
4. In the **same pop-up**, enter `4242 4242 4242 4242` and save.

**Expect:**
- After step 2: the hold disappears from Stripe, a "hold released" email arrives, and the
  lockbox code disappears from the guest page.
- After step 3: the card saves but the hold **declines**. An amber warning, **no lockbox
  code**, a decline email to the guest ("your bank declined it"), and an alert to you. The
  pop-up stays open with the message, ready for another card.
- After step 4: the hold is placed immediately and the lockbox code is back.

#### Test 5: Charging a guest after checkout, and the pay link
Use a confirmed trip whose card on file is `4242…` and which **hasn't started yet**.

**Part 0: no charges before pickup** (added 2026-10-07).
1. Open its admin reservation page → **Additional charges**.

**Expect:** no **Charge guest** button, and the line "Charges open at pickup (…). Until the
trip starts it can't have caused any costs." The deposit section says "the guest's Visa card
ending 4242" and "after the guest returns the car", not "your".

Now move the trip's start into the past so it can be charged, in the Supabase SQL editor:
```sql
update public.bookings
set start_time = now() - interval '1 hour'
where id = 'YOUR_BOOKING_ID';
```
Reload the page: the **Charge guest** button is there.

**Part A: a charge that goes through.**
1. Admin reservation page → **Additional charges** → **Charge guest**.
2. Choose **Fuel**, description "Test fuel charge", amount `10`, then **Review** (check the
   tax shown) and **Charge**.

**Expect:** the charge shows as Paid; a receipt email to the guest; on the guest's receipt page,
a new "Charged after booking" section **below** the unchanged checkout receipt.

**Part B: a charge the saved card can't pay.**
1. Guest trip page → Security deposit → **Update card** → `4000 0000 0000 0341`. (The trip
   already has a hold, so nothing is charged. This just changes the card on file.)
2. Admin reservation page → **Charge guest** again, $10.

**Expect:** the charge shows **Awaiting payment**; you get an alert email; the guest gets a
"payment needed" email with a **Pay** button.

**Part C: the guest pays it themselves.**
1. Open the **Pay** link from that email, or **Pay now** next to the charge on the guest trip
   page. Pay with `4242…`.

**Expect:** the page says "Paid", and a receipt email arrives. The `4242` card is now the
trip's card on file again. (The deposit hold stays on whichever card it was placed on;
changing the card only affects future charges.)

**Part D: refunding a charge.**
1. Admin reservation page → Additional charges → **Refund** on the Part A charge → refund
   **part** of it (say $5), with a note.
2. Refund the rest.

**Expect:** after each refund, an email to the guest (without your note) and a confirmation
to you (with it). The charge shows a green **Partly refunded** badge, then **Refunded** with
its amount struck through, on both trip pages. On the receipt its block shows **Refunded**
and **Net paid** lines. Stripe shows two refunds on that payment.

#### Test 6: Extending a trip
Use a confirmed trip that hasn't ended, whose card on file is `4242…`, and that has **no other
booking of the same car right after it**. The extra time must be free, including a 3-hour
turnaround.

**Do:**
1. Guest trip page → **Extend trip**.
2. Choose a return **a full day later** at the same time. Adding only a few hours can cost
   $0, because partial days are already billed as whole days.
3. Check the price shown, then confirm.

**Expect:** the card is charged; the trip's end moves; the **Extensions** section says
Confirmed; a "Your trip has been extended" email to the guest and a notice to you; the
extension appears on the receipt page below the checkout receipt.

#### Test 7: Extending with card authentication (3D Secure)
**Do:**
1. On the same trip: Security deposit → **Update card** → `4000 0027 6000 3184`. A Stripe
   pop-up asks you to authenticate: click **Complete**.
2. **Extend trip** by another full day. The Stripe pop-up appears again: click **Complete**.

**Expect:** the extension is confirmed exactly as in Test 6.
(Optional: repeat, but click **Fail** in the pop-up. The extension shouldn't go through, and
the dialog offers "Pay with a different card".)

#### Test 8: An extension request in the trip's last hour
Extensions asked for within 60 minutes of a trip's end become a request you approve. Any time
of day works; just pick a **new return** between 10:00 AM and 11:00 PM (returns must be in
business hours).

**Do:**
1. Pick a confirmed test trip whose card is `4242…`, and make it a trip that's under way and
   ends in 45 minutes, in the SQL editor:
   ```sql
   update public.bookings
   set start_time = now() - interval '1 day',
       end_time   = now() + interval '45 minutes'
   where id = 'BOOKING_ID';
   ```
   Reload the trip page: it should say the trip ends in about 45 minutes.
2. Guest trip page → **Extend trip** → choose a return the next day (e.g. 12:00 PM) → confirm.
3. Open the admin reservation page: an **Extension request** pop-up should appear in the
   middle of the screen. Click **Approve** there. (Reloading the page shouldn't show it
   again; the request would also be answerable from the Extensions section.)
4. Run the same SQL again (the approval moved the end), extend again, and this time click
   **Decline**.

**Expect:**
- After step 2: the dialog says the request was sent and your card is held; Stripe shows an
  **uncaptured** payment for the amount; you get an "Extension request" email; the guest's
  Extend button says "Extension in progress".
- After step 3: the payment is captured, the trip's end moves, and the guest gets "Your trip
  has been extended".
- After step 4: the hold is released (canceled in Stripe), the end doesn't move, and the guest
  gets "We couldn't extend your trip".

#### Test 9: Extras requested after booking
Use a confirmed trip that **hasn't started yet**, with card `4242…`.

**Do:**
1. Guest trip page → **Request extras** → tick **Child seat** and **Prepaid refuel** → send.
2. Admin reservation page → **Extras** → **Approve** the child seat, **Decline** the prepaid refuel.

**Expect:**
- After step 1: Stripe shows **two uncaptured payments** (each extra plus tax); you get an
  extras-request email; the guest sees both as "Requested · card held".
- After step 2: the child seat is captured (receipt email to the guest); the refuel hold is
  released.

(Unlimited mileage isn't offered here on purpose: it can only be bought at checkout.)

#### Test 10: Cancelling a trip with later charges
**Do:**
1. Book a new trip starting **between 3 and 24 hours** from now with `4242…`. It gets a
   deposit hold.
2. Extend it by a full day (Test 6), and request and **approve** a child seat (Test 9).
3. **Within 1 hour of booking**, cancel it from the guest trip page. A trip booked this close
   to pickup gets a 1-hour free-cancellation window.

**Expect:**
- The cancel dialog's headline "You'll be refunded $X" is the **whole** amount (trip +
  extension + child seat), with a line "This includes $Y back for extensions and extras…",
  and a note that any deposit hold is released.
- After cancelling: in Stripe, **refunds** on the checkout payment, the extension and the
  child seat; the deposit hold is **canceled**; cancellation emails to both sides, each
  leading with the same total and then splitting it.
- The guest trip page's Security deposit section says the hold was released (not "we
  couldn't place your hold").
- Before cancelling, the trip page's **Total paid** is the checkout plus the extension and
  child seat, with "At booking / Added since" underneath; the admin page's **Total
  Earnings** matches. After cancelling, Total Earnings drops by what was refunded.
- Cancelling **after** that hour on the non-refundable rate refunds nothing. That's also
  correct; it's what [cancellation-and-refunds.md](cancellation-and-refunds.md) says.

#### Test 11: The receipt page
**Do:** open the receipt page (`/trips/…/receipt`) of a trip with later charges (Tests 5–9).

**Expect:** the checkout receipt at the top, unchanged; below it, "Charged after booking" with
one block per charge, each with its date, lines, tax and any refund; at the bottom, **Total
paid for this trip**.

#### Test 12: Tax at checkout
**Do:** start a checkout and look at the summary on the payment step.

**Expect:** two tax lines, "Sales tax (9.875%)" and "Minnesota rental vehicle tax (9.2%)" for
a home-base pickup, **above** the Trip total, and the Trip total equals the amount Stripe
charges. A fuel or cleaning charge on the receipt shows the same two lines.

#### Tests 13–20: cancelling, late payments, and the search (added 2026-10-07)
Tests 1–12 walk the normal path. These cover what happens when a trip is cancelled while
other things are going on, a payment that arrives late, and the `/fleet` search, which is
where the 2026-10-06/07 bugs were (see [pre-launch-audit.md](pre-launch-audit.md)). Before
starting, run the automated tests; they must all pass:
```
npm test
```
They exercise the same situations against a fake Stripe in under a second, including the
ones that are hard to set up by hand (a crash halfway through a cancellation, a refund Stripe
refuses, two tabs racing). These rehearsals check the real Stripe and the real pages.

#### Test 13: You cancel a trip that has everything on it
**Do:**
1. Signed in as a **non-admin test guest** (not your own admin account: since 2026-10-08 an
   owner cancelling their *own* booking gets guest terms), book a trip starting **between 3
   and 24 hours** from now with `4242…`, at the **non-refundable** rate. It gets a deposit hold.
2. Extend it by a full day (Test 6). Request a **child seat** and **prepaid refuel** (Test 9),
   approve the child seat, and **leave the refuel unanswered**.
3. Admin reservation page → **Cancel trip**. Type a reason, e.g. "Test: the car needs a repair".

**Expect:**
- The dialog quotes the **whole** amount (trip + extension + child seat), split into Trip and
  Extensions and extras, and says the non-refundable policy doesn't apply because we
  cancelled. The red button reads "Cancel and refund $X" with that same figure.
- After cancelling, in Stripe: refunds on the checkout, the extension and the child seat; the
  deposit hold and the refuel hold are both **canceled**.
- The page now says "Canceled trip", with a CANCELED badge, "You canceled this trip on …",
  the refund and your reason. No countdown, no Swap or Cancel buttons.
- Emails: the guest's says "We're sorry — we had to cancel this trip", shows your reason under
  "Why we cancelled", and gives the total. Yours says the trip **was cancelled from the
  reservation page** (not that the guest cancelled) and captions the reason "Your reason, sent
  to the guest". The deposit "hold released" email also goes to the guest.
- The guest's Extras section no longer shows the refuel as requested.

#### Test 14: Cancelling while the deposit is waiting on the guest's bank
**Do:**
1. Book a trip starting **more than 24 hours** out with `4242…`, then move it to start in 12
   hours (the SQL in Test 3). Don't run the sweep.
2. Guest trip page → Security deposit → **Update card** → `4000 0027 6000 3184`. Click
   **Complete** for the card itself. When the second pop-up asks to authenticate the **hold**,
   **close the whole browser tab** without touching the pop-up. Don't click Complete, Fail
   or the pop-up's X: Stripe treats closing the pop-up exactly like Fail (the hold is marked
   declined, which is Test 4, not this test). Then reopen the trip page in a new tab.
3. In Supabase, check the trip's `booking_charges`: one `deposit` row in `requires_payment`.
4. Cancel the trip from the guest trip page.

**Expect:** the deposit row is now `canceled`; in Stripe its payment is **canceled** (not
incomplete); **no** "hold placed" or "hold released" email. Before this fix the incomplete hold
stayed payable on a cancelled trip.

#### Test 15: Cancelling twice
**Do:**
0. **Sign up** a new non-admin test guest, with an email you can read. (This failed with
   "Database error saving new user" until `20261008120000_fix_signup.sql`.) Expect the account
   to be created and signed in, and its row in `profiles` to have `is_admin` false.
1. As that **non-admin test guest**, book a trip more than a day out with `4242…`. Signed in as
   yourself, open its admin reservation page in **two tabs**.
2. Tab 1: **Cancel trip** → confirm.
3. Tab 2 (still showing the old page): **Cancel trip**.

**Expect:** tab 2's dialog says **"This trip has changed"** and offers Reload trip, instead
of quoting a refund. Stripe shows **one** refund; one pair of cancellation emails. The trip
stays cancelled. (Before 2026-10-06 a second cancel re-ran the refund and could put the trip
back to confirmed.)

#### Test 16: Approving an extension on a trip that has already ended
**Do:**
1. Set up a last-hour extension request exactly as in Test 8, steps 1–2.
2. Close the trip as the hourly job would, in the SQL editor. The status trigger refuses any
   status change that doesn't come from the server ("status is server-managed"), so this
   switches triggers off for this one transaction, exactly as the job does:
   ```sql
   begin;
   set local session_replication_role = 'replica';
   update public.bookings set status = 'completed' where id = 'BOOKING_ID';
   commit;
   ```
3. Admin reservation page → approve the request.
4. Then **Decline** it.

**Expect:** step 3 refuses with "This trip is completed, so the extension can't be
applied…", and Stripe still shows the hold **uncaptured** (no money taken). Step 4 releases
the hold. Put the trip back afterwards if you want to reuse it, the same way:
```sql
begin;
set local session_replication_role = 'replica';
update public.bookings set status = 'confirmed' where id = 'BOOKING_ID';
commit;
```

#### Test 17: Discarding an unpaid hold
**Do:**
1. Start a checkout and stop on the payment step without paying.
2. Find the new `pending` row in Supabase → `bookings`, open
   `localhost:5173/admin/reservation/BOOKING_ID` (admin lists show confirmed trips only) →
   **Discard hold**.

**Expect:** the dialog says nothing has been charged and nobody is emailed. Afterwards the row
is `expired`, its PaymentIntent is **canceled** in Stripe, no emails go out, and the dates are
bookable again.

#### Test 18: Every page in every state
**What this checks:** a trip moves through states (booked, under way, ended, completed,
cancelled…). For each state, the pages should say which state it's in and show **only the
buttons that make sense**. The bug that started all this was a cancelled trip still showing
"starts in…" and a Cancel button. Nothing is paid or cancelled in this test; you only **look**.
Don't click any Cancel / Discard / Extend buttons through to the end.

**Three places to look**, for each step:
- **Admin page:** signed in as yourself, `localhost:5173/admin/reservation/BOOKING_ID`. Look at
  the card at the top right.
- **Guest page:** signed in as **the guest who booked it** (private window),
  `localhost:5173/trips/BOOKING_ID`. Look at the card at the top right and the buttons under it.
- **Trips list:** same guest, `localhost:5173/trips`. Which section the trip is under.

The SQL below only changes **times**, which the database allows. (Changing a **status** needs
the `replica` wrapper from Test 16.)

**Step 1: a booked trip that hasn't started.** Use any `confirmed` booking starting in the
future (the second guest's booking from Test 19 works).
- Admin: "This trip starts in …", **Swap vehicle**, **Cancel trip**.
- Guest: "Your trip starts in …", **Extend trip**, **Request extras**, **Cancel trip**.
- Trips list: under **Upcoming**.

**Step 2: the same trip, under way.** Make it look like it started yesterday:
```sql
update public.bookings set start_time = now() - interval '1 day' where id = 'BOOKING_ID';
```
- Admin: "This trip ends in …", **Charge guest** (opens the same dialog as the one under
  Additional charges). **No** Swap vehicle, **no** Cancel trip.
- Guest: "Your trip ends in …", **Extend trip** and **Cancel trip** (open the cancel dialog:
  it should say you **won't be refunded**; then close it). **No** Request extras.

**Step 3: the same trip, ended but not yet closed by the hourly job.**
```sql
update public.bookings set start_time = now() - interval '3 days', end_time = now() - interval '1 hour'
where id = 'BOOKING_ID';
```
- Admin: a **Charge for incidentals** button, no countdown, no Cancel.
- Guest: title "Past trip", **no** Extend, **no** Cancel.
(Do this step promptly: at the top of the hour the job will close the trip, which is step 4.)

**Step 4: the same trip, completed.** Either wait for the top of the hour, or:
```sql
begin;
set local session_replication_role = 'replica';
update public.bookings set status = 'completed' where id = 'BOOKING_ID';
commit;
```
- Admin: heading "Past trip", **Charge for incidentals**, no Cancel, no Swap.
- Guest: "Past trip", no Extend, no Cancel.
- Trips list: under **History**, "Trip completed".

**Step 5: a cancelled trip that hadn't started.** Use the Test 15 booking (the one you
cancelled as the owner, booked by your non-admin test guest).
- Admin: heading "Canceled trip", a red **CANCELED** badge, "You canceled this trip on …", how
  much was refunded, and your reason if you typed one. **No** countdown, Swap, or Cancel.
- Guest: "This trip was canceled." **No** Extend, Request extras or Cancel.
- Trips list: under **History**, "Bluefin canceled on …".

**Step 6: the same cancelled trip, with its dates now in the past.**
```sql
update public.bookings set start_time = now() - interval '3 days', end_time = now() - interval '1 day'
where id = 'BOOKING_ID';
```
- Admin: the same cancelled card as step 5 (not "Charge for incidentals" in that card).
  Because it now looks cancelled *after* pickup, the **Additional charges** section further
  down should offer **Charge guest** (owners may bill a trip the guest already had).

**Step 7: an unpaid hold.** As the test guest, start a checkout and stop on the payment
step. Find the new `pending` row in `bookings` for its id.
- Admin: "This trip starts in …" and a red **Discard hold** button. **No** Swap vehicle.
- Trips list: under **Pending checkouts**.

**Step 8: an abandoned checkout.** Use the Test 17 booking (the hold you discarded); it's
`expired`.
- Admin: "This checkout was never paid for…", and **no** buttons.
- Trips list: **not listed** at all.

**Pass** if every step shows what's listed. If anything shows an extra button or the wrong
wording, note the step and what you saw.

#### Test 19: Paying after the checkout hold has lapsed
**Do:**
1. As your usual test guest, start a checkout for a car and dates, and stop on the payment
   step. Leave this tab open.
2. Make the hold look an hour old, in the SQL editor (the newest `pending` row is this one):
   ```sql
   update public.bookings set created_at = now() - interval '2 hours'
   where id = 'BOOKING_ID';
   ```
3. In a **private window**, sign in as a **different** account and book the **same car,
   same dates**, paying with `4242…`. It goes through: the first hold has lapsed.
4. Back in the first tab, enter `4242…` and press pay.

**Expect:** the first tab says "Sorry, while this page was open someone else booked this
car… You haven't been charged." Stripe shows that payment **canceled** (never charged); its
row is `expired`. The second guest's trip is untouched.

(The backstop, a payment that slips through in the seconds after this check, is refunded
automatically and both sides are emailed. It can't be staged by hand; the automated tests
cover it.)

#### Test 20: The /fleet date search
**Do:** signed out, search `/fleet` for dates that overlap a confirmed trip, a Turo trip or
a blocked date of one car (the admin calendar shows them).

**Expect:** that car is **not** listed; cars free on those dates are. Before 2026-10-07 every
car was listed for every customer, whatever was booked.

#### Test 21: The customer CRM, the licence copy, and blocking
Needs two test accounts that are **not** admins (A and B) and the setup item "CRM tables and
the Identity key" above. Stripe's sandbox verification screen offers test outcomes: choose
the one that **verifies**, and use the same option both times so both accounts get the same
test licence number.

**Do:**
1. As A, start a checkout and complete ID verification. Stop at the payment step and leave
   the tab open.
2. As an admin, open **Customers** in the admin menu, find A, open them.
3. On A's page press **Show licence photos**, then add a tag and a note.
4. Press **Block customer**, give a reason, confirm.
5. Back in A's open checkout tab, press pay with `4242…`.
6. As B, start a checkout and complete ID verification the same way.
7. On B's customer page, press **Unblock**, give a reason.
8. As A, start a new checkout.
9. On the Customers list, press **Export CSV**.

**Expect:**
- Step 2: A shows **Verified**, with legal name, date of birth (and age), licence number,
  issuing state, issue and expiry dates.
- Step 3: the licence front, back and selfie appear. The tag shows on the list and on A's trips
  in **Trips → Booked**; the note shows with your name.
- Step 4: the dialog says A has no upcoming trips (or lists them, with links); the red banner
  appears; no email is sent to A.
- Step 5: the payment fails (the checkout was closed); the pending row is `expired` in Supabase,
  and its PaymentIntent is **canceled** in Stripe.
- Step 6: B's verification succeeds, then the owners get **"A blocked customer verified under a
  new account"**. B's page shows the red banner ("automatic: same licence as a blocked
  account"), and B's checkout refuses with "We can't accept bookings from this account…".
  If B is **not** blocked, compare the licence numbers on A's and B's pages: if Stripe's
  sandbox gave them different numbers, that's the test data, not a bug. Note it and skip to
  step 7 using A.
- Step 7: the dialog says it also unblocks A. Both banners are gone; both block histories show
  the block and its lifting.
- Step 8: A gets as far as payment again.
- Step 9: the file opens in a spreadsheet; it has no licence number or date of birth column.

**Pass** if all of the above. Note anything that differs.

#### Test 22: Pricing rules, unlisting, and the frozen per-mile rate (added 2026-10-13)
Needs `supabase/migrations/20261014120000_vehicles_and_pricing_rules.sql` run first (its check
should print "OK" on every line). Use a **non-admin** guest account for the checkouts. Pick a
car, here called "the car", and note its base price (Vehicles → the car), called BASE.

**Do:**
1. **Vehicles → Pricing**: leave busy ×1.4, slow ×0.85, weekend ×1.1 (Fri, Sat, Sun).
   **Add period**: Busy, "Rehearsal", covering next Friday and Saturday only.
2. Look at the admin calendar for those dates.
3. As the guest, on the car's page, choose next Thursday 10:00 AM to next Monday 10:00 AM and
   open the price details.
4. Continue through checkout and pay with `4242…`.
5. Open the booking in Supabase and note `price_quote.mileageRate`. On the car's Vehicles page,
   change the per-mile fee (e.g. add $0.20) and the base price (add $10), and save.
6. Open the trip's receipt (guest) and the reservation page (admin).
7. On the car's Vehicles page press **Unlist** and confirm. As the guest, open the car's page,
   then try the checkout link from step 4's URL again.
8. **List** the car again. Delete the "Rehearsal" period.

**Expect:**
- Step 2: an amber strip under Friday and Saturday; those cells show BASE × 1.54 and Sunday
  BASE × 1.1, each rounded to whole dollars. Thursday and Monday show BASE.
- Step 3: the breakdown shows Thursday at BASE, Friday and Saturday labelled "Busy period +
  Weekend", Sunday labelled "Weekend". The total matches checkout's.
- Step 4: checkout says "Includes weekend and busy-period prices", and the amount in Stripe
  equals checkout's total to the cent.
- Step 6: both pages show the per-mile rate from step 5 (`mileageRate`), not a new one, and the
  trip's price is unchanged. The car's change history lists both edits with your name.
- Step 7: the car's page says "This car isn't available to book right now" with no booking
  widget or phone bar; the checkout link goes back to the car's page. Your step 4 trip is
  still confirmed.
- Step 8: the car books again; the pricing change history shows the period added and deleted.

**Pass** if all of the above.

#### Test 23: Pickup, return and post-trip messages (added 2026-10-19)
Needs `supabase/migrations/20261019120000_trip_messages.sql` run first (its check should print
"OK"). Use a **non-admin** guest account whose inbox you can read.

**Do:**
1. Book two trips with `4242…`: one picking up at the airport, one at home base.
2. Open each trip page (as the guest) and read the welcome emails.
3. In the Supabase SQL editor, move the airport trip so it's 3/4 done (it started 3 days ago
   and ends in 1 day). Use its id:
   ```sql
   update bookings set start_time = now() - interval '3 days', end_time = now() + interval '1 day'
   where id = 'BOOKING_ID';
   ```
4. Run the sweep twice:
   `curl -X POST -H "Authorization: Bearer YOUR_CRON_SECRET" localhost:5173/api/cron/payments`
5. Mark the home-base trip as ended and completed:
   ```sql
   begin; set local session_replication_role = 'replica';
   update bookings set start_time = now() - interval '2 days', end_time = now() - interval '1 hour',
     status = 'completed' where id = 'BOOKING_ID';
   commit;
   ```
6. Run the sweep twice again.
7. Booked tab → "Send test email" → each guest template against both trips.

**Expect:**
- Step 2: the airport email has the Terminal 1 and Terminal 2 directions; the home-base one has
  the lock box steps. Neither mentions Turo. Each trip page's Messages section matches its email.
- Step 4: one "Return instructions" email with the airport drop-off directions, and the sweep's
  JSON shows `"returnMessagesSent":1` on the first run and `0` on the second. The trip page now
  shows the return message under the pickup one.
- Step 6: one "Thanks for your trip" email whose button opens the trip page's review form,
  `"postTripMessagesSent":1` then `0`.
- Step 7: every template arrives with a "TEST:" subject and the right pickup's wording.

**Pass** if all of the above.

#### Test 24: Minimum age, driver invites, and the smoking fee (added 2026-10-20)
Needs `supabase/migrations/20261020120000_driver_invites.sql` run first (its check should
print "OK"). You need two **non-admin** accounts: "the guest" and "the driver", each with an
inbox you can read (Gmail plus-addressing works: `you+guest@gmail.com`, `you+driver@gmail.com`).
Use a private window for the driver.

**Do:**
1. As the guest, on **Profile → Edit**, set your date of birth so you turn 25 a week after a
   trip's start. Start a checkout for that trip.
2. Fix the date of birth to an adult one and book the trip with `4242…`.
3. On the trip page, **Add a driver**: the driver's name and email, born 2005-01-01. Then
   again with an adult date of birth.
4. In the private window, open the invite email's **Verify your licence** link. Sign up as the
   driver, accept, and run the Stripe Identity check (the sandbox passes any test document).
5. Back on the guest's trip page, press **Resend invite** on a second driver you add, then
   open the *first* email's link for that driver.
6. As an owner, move the trip's start into the past (the SQL from Test 23 step 5, without
   `status = 'completed'`). Open **Charge guest**, choose **Smoking**, change the amount to
   $100 and charge it.

**Expect:**
- Step 1: the driver form refuses before the ID step: "You must be at least 25 years old on
  the day your trip starts". No booking row is created.
- Step 3: the 2005 driver is refused ("at least 25 on the day the trip starts"); the adult one
  is added and shows **Invite sent**. An "added you as a driver" email reaches the driver.
  The owners' "added a driver" email still arrives.
- Step 4: the invite page names the car and dates, with no lockbox code. After the check, it
  reads "Your licence is verified", and both trip pages (guest and admin) show **Licence
  verified** for that driver.
- Step 5: the old link says "This link no longer works"; the new one works.
- Step 6: Smoking pre-fills $250.00. The $100 charge goes through, with tax as cleaning is
  taxed.

**Pass** if all of the above.

#### Test 25: Extending and adding extras for a guest (added 2026-10-20)
No SQL needed. You need a **non-admin** guest account with an inbox you can read, and an
owner account in another window.

**Do:**
1. As the guest, book a trip starting tomorrow with `4242…`.
2. As an owner, open the reservation. Press **Add extras**, tick Child seat and Prepaid
   refuel, and confirm.
3. Press **Extend trip** and add a day.
4. Move the trip's end to 30 minutes from now (the SQL from Test 23 step 5, setting
   `end_time` instead, without `status = 'completed'`). Reload and extend it again by a day.
5. On the guest's trip page, switch the card to `4000 0000 0000 0341`. As the owner, add a
   one-day extension again.

**Expect:**
- Steps 2 and 3: each dialog shows an amber warning naming the guest and the amount with tax.
  Unlimited mileage isn't offered. The extras show on both trip pages with no Approve
  button; the extension applies at once. In Stripe, each charge is its own succeeded payment.
  The guest gets a receipt for each, plus "Your trip has been extended".
- Step 4: applied at once, not sent as a request (no "Extension request" email).
- Step 5: the dialog says the card was declined and the guest has been emailed a pay link.
  The guest's email has the link, and the end time hasn't moved.

**Pass** if all of the above.

#### Test 26: Checkout keeps the card, refuses early, and resets passwords (added 2026-10-26)
No SQL needed. You need a guest account with an inbox you can read, signed out to start.

**Do:**
1. Pick a car and dates, press Continue. On "Almost there", open **Log in**, press **Forgot
   your password?** and ask for a link for the guest's email.
2. Open the emailed link, choose a new password, and save.
3. Back on checkout, on the payment step: type `4242…`, tick the terms box, then pick
   **Refundable**, then tick **Child seat**.
4. Press Book.
5. Sign out. As a second guest whose profile date of birth makes them 24 on the trip's
   start, open the same checkout.

**Expect:**
- Step 1: "If there's an account for that email…". The email "Reset your Bluefin password"
  arrives from our Gmail.
- Step 2: you're signed in and land back on the checkout, trip intact.
- Step 3: after each change the button reads "Updating your total…", then the new total.
  The card stays typed and the box stays ticked.
- Step 4: the trip books. In Stripe, **one** succeeded payment for exactly the button's
  total, with no cancelled intents from step 3's changes.
- Step 5: "Drivers need to be 25 or older" in place of the steps, before any ID check or
  card form.

**Pass** if all of the above.

### 1c. When you're done

- [ ] Stop the listener (Ctrl+C). Nothing to change back in `.env`.
- [ ] **Turn the live endpoint back on:** Stripe (sandbox) → Event destinations →
  `rentbluefin.com` → **Enable**.
- [ ] Only now: commit and deploy.
- [ ] **After the 2026-10-07 deploy:** run
  `supabase/migrations/20261007130000_drop_get_available_cars.sql`, then `npm run gen:types`.

---

## 2. Stripe: switch to live mode

- [x] **Extended authorization.** Ask Stripe support to enable it (or check whether you're on
  IC+ pricing). Without it, holds on long trips are renewed about every 6 days instead of
  monthly. See [deposit.md](deposit.md#long-trips). **Only after Stripe confirms**, set
  `EXTENDED_AUTHORIZATION_ENABLED = true` in `src/lib/deposit.ts`. Turning it on early makes
  every hold fail.
  **Done 2026-10-15:** Stripe approved it on blended pricing, and the switch is on. Sandbox
  check the same day: Mastercard got a 30-day hold; Visa, Amex and Discover got 7 days,
  only because the sandbox's business category is software (5734), not car rental.
  **After going live,** look at the first real deposit hold in Supabase
  (`booking_charges.capture_before`): about 30 days after the hold was placed means it
  worked; about 7 days means that card didn't get it, which is fine (it renews).
  **Status (2026-10-13):** requested from Stripe support by email on standard (blended)
  pricing. Support asked for a business justification (what we sell, why 7 days isn't enough,
  authorization-to-capture time, volume and average amount), which was answered from the 2026
  Turo trip export: median trip 3.9 days, 19% over a week, about 5–10 trips a month expected on
  the site, $1,500 holds, released after inspection and at the latest 48 hours after return.
  Waiting on their review. Account MCC confirmed as 7512 (car rental).
- [ ] **Live webhook.** In Stripe **live** mode → Developers → Event destinations → add an
  endpoint: `https://rentbluefin.com/api/stripe-webhook` (no `www`), subscribed to **all 14
  events** listed in [payments-overview.md §5](payments-overview.md#5-the-stripe-webhook).
  A missing event doesn't show an error; that feature just silently stops working.
- [ ] **Live keys.** In Railway, change **all three together**, to the live values:
  `STRIPE_SECRET_KEY`, `VITE_STRIPE_PUBLISHABLE_KEY`, and `STRIPE_WEBHOOK_SECRET` (from the
  live endpoint you just made). Mixing live and test keys breaks payment.
- [ ] **Live Identity key.** In Stripe **live** mode → API keys → Create restricted key, with
  *Identity Verification Results: Read*, *Recent Detailed Verification Results: Read* and
  *Files: Write*. Put it in Railway as `STRIPE_IDENTITY_RESTRICTED_KEY` (`rk_live_…`). Without
  it, live guests' licence numbers are never kept, and a blocked guest can come back under a
  new email.
- [ ] Optional, Stripe's recommendation: use a **restricted API key** (`rk_…`) on the server
  instead of the full secret key.
- [ ] Optional: rotate `CRON_SECRET` (it was pasted in a chat on 2026-09-29). Change it in `.env`,
  Railway, and the `turo_sync_cron_secret` Vault entry together.

## 3. Clear out sandbox test data

Test-mode customers, saved cards and ID checks don't exist in live mode, so leftovers would
point at nothing.

- [ ] **Test bookings** (and their charges, extensions and extras). Ask Claude for the cleanup
  SQL at this point: it has to delete in the right order, because charges reference bookings.
- [ ] **Test accounts' ID verification.** Reset `identity_verified` to false on test profiles,
  or they stay "verified" in live mode.
- [ ] **Test Stripe customers.** Clear `profiles.stripe_customer_id` on test profiles. (The code
  also replaces a stale one automatically, so this is tidiness.)

## 4. Turn on the scheduled payments sweep

Needs step 1c's deploy first: the `/api/cron/payments` route must be live.

- [ ] In the Supabase SQL editor, create the Vault secret with the live URL (don't commit this):
  ```sql
  select vault.create_secret('https://rentbluefin.com/api/cron/payments', 'payments_sweep_url');
  ```
- [ ] Run `supabase/migrations/20260927130000_schedule_payments_sweep.sql` in the SQL editor.
- [ ] Check it's running with the two queries at the top of that file. After 15 minutes you
  should see successful runs.
- [ ] From this point the sweep also sends guests their return instructions and post-trip
  thank-you (Test 23). Before it's scheduled, neither goes out.

## 5. Policies and money

- [ ] **Replace the test lockbox code** (`0000`) with the real one. In the Supabase SQL editor,
  with the real code in place of `REAL_CODE`:
  ```sql
  insert into public.car_secrets (car_id, lockbox_code)
  select id, 'REAL_CODE' from public.cars where is_available
  on conflict (car_id) do update
    set lockbox_code = excluded.lockbox_code, updated_at = now();
  ```
  Then open any trip page as an admin and check the real code shows.
- [ ] **Deposit amount.** Confirm it (<!-- const:DEPOSIT_AMOUNT -->$1,500<!-- /const --> for now),
  or change it in `src/lib/deposit.ts#DEPOSIT_AMOUNT`.
- [ ] **Decisions.** Review every row marked **Proposed** or **Placeholder** in
  [decisions-log.md](decisions-log.md).
- [ ] **Terms of service and privacy policy.** Both are written in full as drafts (2026-10-12).
  Work through [policy-review.md](policy-review.md): answer every owner decision, have a lawyer
  look at the legal-review items, then remove both "Draft" banners and set the revision dates.
- [ ] **Tax.** Work through [tax-todo.md](tax-todo.md), at least items 1–5 (the sales tax permit
  first), then set `TAX_CONFIG_REVIEWED = true` in `src/lib/tax.ts`.

## 6. Open for real bookings

- [ ] Remove `VITE_BOOKINGS_PAUSED` from Railway (it's already absent from `.env`), then delete
  `src/lib/bookings-paused.ts` and the code that imports it (`grep -rn BOOKINGS_PAUSED src`).
- [ ] Make one real booking with a real card, then cancel it for a refund. Check Stripe shows
  the webhook delivered (Developers → Events → the payment → no pending deliveries).
- [ ] Set `VITE_ALLOW_INDEXING=true` in Railway so search engines can list the site.
