---
paths:
  - "src/lib/vehicle-swap*.ts"
  - "src/lib/swap-email.ts"
  - "src/components/admin/SwapVehicleModal.tsx"
  - "src/components/trip/TripVehicleSwapSection.tsx"
  - "src/lib/receipt.ts"
  - "src/routes/policies/terms.tsx"
---

### Vehicle swaps (`src/lib/vehicle-swap.server.ts`, `src/lib/vehicle-swap.ts`)

An admin moves a trip onto another car from the reservation page's **Swap vehicle** button
(`SwapVehicleModal`). `getSwapCandidates` / `swapBookingVehicle` in `db.ts` are thin
`requireAdmin` wrappers. The rules (decided 2026-10-06, `ImportantFiles/decisions-log.md` 36–40):

- **Confirmed trips only, and only before `start_time`.** The server re-checks both inside the
  claim (`.eq('car_id', from).eq('status','confirmed').gt('start_time', now)`), so a double click
  or a second tab can't swap twice.
- **Eligible = `is_available` and passes `assertCarIsAvailable`**, the same check checkout uses.
  That covers trips, live holds, Turo trips, blocked dates and the `TURNAROUND_HOURS` buffer.
  The range runs to the *effective* end, including this booking's open extension request,
  because that hold follows `bookings.car_id`. Like checkout this is check-then-write; a checkout
  for the target car in the same instant isn't locked out.
- **The original car is always shown, at the top** (`findSwapCandidates` → `original`), once a
  trip has left it. When it can't be picked it is greyed out with the reason, instead of
  silently missing like other busy cars. Its absence was reported as a "can't swap back" bug
  when the real cause was another booking holding it.
- **Only `bookings.car_id` moves.** Deposit, extras, drivers, media, extension holds and the
  calendar all hang off the booking. **The price is not changed** (no charge, no refund,
  `price_quote` untouched). A signed rental agreement gets a new `amendment` version naming
  the replacement car (`recordAgreementChange`, since 2026-12-03).
- **The per-mile rate stays the quoted car's.** `getBookingById` / `getTripForGuest` attach
  `vehicle_swaps` and `pricing_car` (the first swap's `from_car_id`) via `withVehicleSwaps`, and
  `buildReceipt` prices mileage off `pricing_car ?? car`. Any new mileage display must do the
  same.
- **`booking_vehicle_swaps` has no FK to `cars` (or `profiles`)** on purpose. A table with FKs
  to both `bookings` and `cars` risks making every `cars(...)` embed from `bookings` ambiguous
  (`PGRST201`), the trap that took production down over `deposit_waived_by`. Cars are fetched
  separately. RLS on, no policies, service role only.
- **The guest email** (`src/lib/swap-email.ts`) carries the reason and the *new* car's lockbox code
  through `guestLockboxCode`, saying it replaces any earlier one. A same-day trip's welcome email
  already gave out the old car's code. The "hold placed" email reads `car_id` when it sends, so a
  later code is the new car's. The email is sent after the swap commits and never fails it:
  `{ emailSent: false }` tells the admin to contact the guest.
- `TripVehicleSwapSection` (shared, `voice` prop) lists the swaps and reasons on both trip pages.
  `/policies/terms` ("If we change your car") states the rules to customers.
