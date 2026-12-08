---
paths:
  - "src/lib/tax*.ts"
  - "src/lib/pricing.ts"
  - "src/lib/receipt.ts"
  - "src/lib/trip-length-hint.ts"
  - "src/routes/admin/business/tax-information.tsx"
  - "src/routes/fleet/$carSlug.tsx"
  - "src/components/PriceBreakdown.tsx"
  - "src/components/trip/TripReceipt.tsx"
  - "ImportantFiles/tax*.md"
  - "scripts/verify-tax.ts"
  - "scripts/update-tax-areas.ts"
  - "src/lib/geocode.ts"
  - "src/components/PickupLocationPicker.tsx"
  - "tests/tax-*.test.ts"
---

### Tax (`src/lib/tax.ts`)

Bluefin's own, **not Stripe Tax** (no vehicle-rental tax code, no MN 9.2% rental tax, and it
sources by customer address while rental tax follows the pickup). `calculateTax` is the one
function every quote and charge goes through: state 6.875% + local rates by where the car is
received (`taxJurisdiction(id, date)`, via `taxJurisdictionForPickup` on
`ResolvedPickup.taxJurisdiction`; see "Local rates" below) + the
9.2% rental tax for bookings of `SHORT_TERM_MAX_DAYS` or less; the 5% rental fee is off
(`RENTAL_FEE_APPLIES`). What's taxable is `TAXABILITY`: **everything paid to us for the rental, at the full
rate** (rental tax included), because Revenue Notice #06-08 taxes "the total amount of
consideration paid by the customer to the lessor" on one base for every tax, and delivery and
pick-up charges are part of the sales price. Untaxed: damage, tolls, and "Other" (the rental
agreement's recovery/collection/attorney costs and late fee; interest isn't a sale).
Decisions-log 113 (2026-12-07). **Row 104 (2026-12-05) taxed only the rental, and was
reversed two days later once the notice was read** — don't untax fees again without the
accountant. `scripts/verify-tax.ts` pins every key, so a new taxKey fails until someone decides
it. The child seat (may owe sales tax only), fuel and cleaning are `confirmed: false`
(tax-todo item 4). The sales tax permit is in place
(2026-12-05). **Many values are placeholders
(`confirmed: false`) and `TAX_CONFIG_REVIEWED` is false** — there's no accountant yet; never
present one as settled. The open questions, with instructions, are
`ImportantFiles/tax-todo.md`; update it, `tax.md` and the constant together. Both are written
to be handed to an accountant (rewritten 2026-10-08): plain prose up front, code references
only in tax.md section 10 and the italic "Code:" lines in tax-todo. **Don't renumber tax-todo's
items 1–7** — `tax.ts`, `cancellation-policy.ts`, `tax-report.ts` and other documents cite them
by number.

**Local rates come from the Department's own map data** (since 2026-12-08, decisions-log
114–118). `npm run tax-areas` (`scripts/update-tax-areas.ts`) reads the Department of Revenue's
ArcGIS layer `locgnrl_sales_usetax_areas_<YYYY>Q<n>` (owner `karl.hahn_mdor`, one service per
quarter) for the current and next quarter, clips the polygons to a box around the delivery
radius, and writes `tax-areas.generated.ts` (rates, isomorphic, ~14 KB) and
`tax-area-shapes.generated.server.ts` (polygons, **server only**, ~100 KB: never import it from
a browser file). Never hand-edit either. A sale uses the rates of the quarter its date falls in
(`TaxContext.date`, defaulting to today; pricing passes `today`). **`tests/tax-areas.test.ts`
fails once the newest quarter has ended**: the fix is running the script and committing, not
editing the test. The Department publishes about a month early (2027 Q1 was out 2026-11-30).
Area ids are slugs of the layer's names (`st-paul`, `minneapolis`, `hennepin-county` = outside
any taxing city, which is MSP); `normalizeTaxJurisdiction` maps the pre-2026-12-08 ids
(`saint-paul`, `hennepin-msp`) and treats unknown ids as the home base.
- **Deliveries are taxed at the delivery address's area** (§ 297A.668 subd. 2(c)).
  `taxAreaAt` (`tax-areas.server.ts`) runs point-in-polygon on the server only: the address
  search (`searchAddresses`) attaches `taxArea` to each suggestion, the picker carries it on
  the `delivery` selection for the car page's quote, and `resolvePickupOnServer` looks it up
  again before charging. **Checkout gets a delivery from the server** (`getDeliveryPickup`,
  in its loader): the URL has only the address text, so a browser-side `resolvePickup` had no
  coordinates and its summary left out the $120 fee until 2026-12-08.
- **Sales tax is rounded once at the combined rate** (state + every local rate), as the
  Department instructs; `allocateCents` shares the cents between the stored slices so they
  add up to it. The rental tax (and fee) round on their own. Don't go back to rounding each
  slice: $10 in Saint Paul is 99¢, not $1.00.
- **The tax report counts a refund in the month it was given**, with dates read from Stripe
  (`getTaxSales` lists `refunds` for the year and matches each to its booking or charge by
  payment intent, any year). The DB only keeps running refund totals, so Stripe is the
  source. `buildTaxReport(sales, refunds)`, `buildSalesTotals` (gross sales, untaxed sales
  included: the return wants them), `buildTaxMonths`; two CSVs on the page (Tax, Sales).

**Re-checked 2026-09-29 against Revenue Notice #06-08 (Sept 2025) and the Q4 2026 rate guide —
the amounts are right; don't "fix" them down.** A home-base trip is taxed **19.075%**: 9.875%
Saint Paul sales tax (state 6.875 + Metro Area 1 + city 1.5 + Ramsey transit 0.5 — slices of one
rate, not compounding) plus the 9.2% rental tax. The renter pays the rental tax; the business
collects and files it like sales tax. Turo's checkout shows only ~9.875% because Turo is
peer-to-peer car sharing and has lobbied to exempt that (SF 1516 died; SF 2650 introduced 2025;
no exemption in the statute as of 2026-09-29) — irrelevant to Bluefin renting its own fleet.
Fuel taxability is the likeliest placeholder to be wrong (fuel is generally sales-tax exempt).

- `TripQuote` carries `preTaxTotal`, `taxJurisdiction`, `taxLines`, `taxTotal`, and `total`
  includes tax. `price_quote` is now `version: 2`; `storedQuote` reads a version 1 as untaxed.
- **The car page shows the trip's `total`, tax included** (since 2026-10-20, decisions-log
  row 81, terms "Taxes" section). That's the default rate with no extras, the figure checkout
  opens on. `PriceBreakdown` lists `displayTaxLines`. Only the daily rate is before tax.
  - **The daily rate is shown only until a trip is priced** (`tripPriced`, 2026-10-21). Then
    the trip box replaces it at the top of the desktop widget, as the phone bar already did.
    The base rate sitting above a total with weekend days and tax read as two prices that
    disagree.
  - A length discount is a green pill inside the trip box ("3-day discount −$11.50"). The
    box opens the price details, so there's no separate link. It used to be a struck-through
    `quote.subtotal`, which leaves out the pickup fee and so could be *lower* than the price.
  - `shorterTripHint` (`src/lib/trip-length-hint.ts`) offers the day boundary when a trip
    runs up to `SHORT_LAST_DAY_HOURS` past one.
  - Checkout itemises tax above the total and the receipt prints the lines.
  - The car page still sends the pre-tax `subtotal` search param, because
    `createCheckoutSession` compares the client's figure pre-tax.
- Later charges are taxed with the trip's own context (`taxContextFromQuote`).
- **Stored per rate, shown grouped.** `taxLines` keep one line per rate (the return and the
  tax report need each local tax), but every display goes through `displayTaxLines`: one
  "Sales tax (9.875%)" line plus the rental tax. Five lines read to guests as five taxes
  stacked on each other. Render any new tax display through it too.
- `/admin/business/tax-information` reports sales, collected/refunded/net by month
  (`tax-report.ts`). `buildTaxReport` makes the per-rate rows and **is the Tax CSV** (its
  format is pinned by `tests/tax-report.test.ts`, waiting on the accountant); `buildTaxMonths` regroups those same
  rows for the page ("You owe", sales tax vs rental tax per place), so the page can't disagree
  with the CSV. Plain wording for Liam, who is new to tax: "Tax charged / Given back / You owe".
- **The accountant's open questions are on that page, read from `ImportantFiles/tax-todo.md`**
  (a Vite `?raw` import parsed by `src/lib/tax-questions.ts`), so there's one copy. Keep the
  file's shape: the Summary table's numbered rows, `## N. Topic` headings, and a tick box
  (`- [ ]`, or `| [ ] |` in item 4's table) on every question; tick `[x]` when answered.
  `tests/tax-questions.test.ts` fails if a question would drop off the page.
