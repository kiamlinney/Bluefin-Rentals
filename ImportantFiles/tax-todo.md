# Tax: open questions for the accountant

*Prepared 2026-10-08 for Bluefin Rentals LLC's first review with an accountant.*

These are the decisions in the booking system that need professional confirmation before
the business collects tax from real customers. [tax.md](tax.md) describes how tax is
calculated today and cites the sources behind each figure. Each item below gives the
question, what the system does now, and why we aren't sure. A final line marks what changes
in the code if the answer differs. That line is for the developer and can be skipped in the
meeting.

Online bookings are paused, so **no tax has yet been collected from a real customer.**
Every assumption can still be changed without correcting a past return.

**These questions also appear in the admin site**, under **Business → Tax information**, which
reads them straight from this file. To keep them showing there, keep the shape: the Summary
table's numbered rows, the `## N. Topic` headings, and a tick box (`- [ ]`, or `| [ ] |` in a
table) on every question. Tick a box (`[x]`) once it's answered. `tests/tax-questions.test.ts`
fails if a question would drop off the page.

*This document records our own reading of public guidance. It is not tax advice.*

---

## Summary

| # | Topic | What we do now | Needed before launch? |
|---|---|---|---|
| 1 | Sales tax permit and registration | Permit in place (2026-12-05) | Filing details only |
| 2 | 5% Motor Vehicle Rental Fee exemption | Not charged: exempt, 20 vehicles or fewer (answered 2026-12-07) | Answered |
| 3 | Local rates and sourcing (Minneapolis, MSP, deliveries) | Rates from the Department's own boundary data; deliveries taxed at the delivery address's rates (2026-12-08). MSP airport extras still open | **Yes** (MSP) |
| 4 | Which charges are taxable, including kept cancellation fees | Everything paid for the rental taxed at the full rate; damage, tolls and Other not | **Yes** |
| 5 | Rentals booked for more than 28 days | Sales tax only, no rental tax | **Yes** |
| 6 | Turo history and the period before registration | Not reviewed | Before or soon after |
| 7 | Filing, reporting and records | Refunds in the month given, gross sales and single rounding built 2026-12-08; chargebacks, records and the CSV layout open | Before the first return |
| 8 | Related questions: fleet and equipment purchases | Child seats answered (buy exempt for resale); vehicles not reviewed | When convenient |

---

## 1. Sales tax permit and registration

**Current position.** Bluefin Rentals LLC has its Minnesota sales tax permit (Liam,
2026-12-05). On Turo, Turo collected the tax. Direct bookings at rentbluefin.com make Bluefin
the collector.

**Questions:**
- [x] Please register the LLC (or confirm what it needs) for Minnesota sales and use tax,
  including the **Motor Vehicle Rental Tax**. The Department says to report the rental tax
  on the "Car Rentals" line of the sales tax return.
- [x] Does that registration also cover the **local** sales taxes (Saint Paul, Ramsey
  County transit, Metro Area, Hennepin County, Minneapolis)? Or do any of them need a
  separate registration?
  **Answer:** the same account and return. Local taxes are added to the Sales and Use Tax
  account in e-Services (or while filing) and "reported separately from the state sales tax"
  on their own lines. The special local taxes (lodging, food and drink, entertainment) are not
  on car rentals. ([Local tax requirements](https://www.revenue.state.mn.us/local-sales-tax-requirements-sellers))
- [ ] What **filing frequency** will the Department assign (monthly, quarterly or annual)?
  **Partly answered:** it follows the tax owed: annual under $100 a month (due February 5),
  quarterly from $100 to $500, monthly over $500 (due the 20th). The assigned frequency is in
  the permit letter or e-Services; **Liam to check**. ([Filing information](https://www.revenue.state.mn.us/guide/filing-information))

**What we'll need from the business:** the EIN, Secretary of State filing, owners' details,
the home base address, and the expected start date for collecting tax.

**References:** [Sales and Use Tax](https://www.revenue.state.mn.us/sales-and-use-tax) ·
[Short-Term Rentals](https://www.revenue.state.mn.us/guide/short-term-rentals-0) ·
[Local Sales and Use Taxes](https://www.revenue.state.mn.us/guide/local-sales-and-use-tax-guide)

*Code: nothing to change.*

## 2. The 5% Motor Vehicle Rental Fee exemption

**Current position.** We don't charge the 5% fee. A lessor is exempt if, in the **prior
calendar year**, it had **no more than 20 vehicles available for rent**, or **$50,000 or
less in gross receipts subject to the fee**. Bluefin lists 9 vehicles today. Its rentals so
far have been through Turo.

**Questions:**
- [x] Does Bluefin qualify for the exemption for 2026, and for 2027?
  **Answer: yes.** The test is "no more than 20 vehicles" **or** "no more than $50,000 in
  gross receipts" in the previous calendar year (§ 297A.64 subd. 4(b)). Bluefin has had at
  most 10 cars, so it passes the vehicle test for 2026, and for 2027 as long as it has 20 or
  fewer in 2026.
- [x] Do vehicles listed on Turo, and Turo-booked receipts, count toward the 20-vehicle and
  $50,000 tests?
  **Answer: it doesn't matter.** Counting every car listed on Turo too, the fleet is under 20.
- [x] Does the exemption apply automatically, or must it be claimed?
  **Answer:** it's the lessor's choice: the statute says the lessor "may elect not to charge
  the fee", and the Department's guide says a lessor "may choose to be exempt". Neither
  describes an application, so not charging the fee is the election.
- [x] If Bluefin ever stops qualifying: the fee is reported once a year, less the
  registration taxes paid on the rental vehicles. How should we track those registration
  taxes?
  **Answer: not needed while exempt.** If it ever applies: fees on the "Car Rental Fee
  (December)" line of the December return (or the quarter's or year's last return), the year's
  Minnesota registration taxes on "Registration Taxes Paid", and the difference is paid. Keep
  each car's registration receipts. ([Short-Term Rentals](https://www.revenue.state.mn.us/guide/short-term-rentals-0))

*Code: set `RENTAL_FEE_APPLIES` in `src/lib/tax.ts` to `true` if not exempt. This test is
re-run every January.*

## 3. Local rates, and where a rental is taxed

**Current position.** A rental is taxed at the rates of the place where the customer
receives the car. Minnesota sources a rental like a retail sale
([§ 297A.668](https://www.revisor.mn.gov/statutes/cite/297A.668) subd. 4(b) and 2).
Since 2026-12-08 the rates come from the Department's own map of local tax areas (the data
behind its Sales Tax Rate Map), read for each quarter. tax.md section 4 has the breakdown.

| Pickup | What we charge (sales tax only) | Source |
|---|---|---|
| Home base, 2033 Sargent Ave, Saint Paul 55105 | 9.875% | The Department's map, at the address |
| The Grand Hotel, 615 2nd Ave S, Minneapolis 55402 | 9.025% | The Department's map, at the address |
| MSP Airport and the MSP light rail station (Fort Snelling) | 8.525% (Hennepin County, no city tax) | The Department's map, at the terminals and the station |
| Delivery to the customer's address (up to 10 miles from home base) | The address's own rate, 8.125% to 9.875% | The Department's map, at the address |

**Questions:**
- [x] Are the Minneapolis and MSP rates right?
  **Answer: yes.** The Department's own boundary layer for 2026 Q4 and 2027 Q1 puts the Grand
  Hotel in Minneapolis (9.025%) and MSP's terminals and light rail station in Hennepin County
  outside any taxing city (8.525%). The site now reads every rate from that layer.
- [ ] Does a rental handed over **at MSP Airport** carry any additional tax or airport fee?
  Separately, does handing cars over there require a Metropolitan Airports Commission permit?
  That is not a tax question, but it would affect the price.
- [x] **Deliveries.** § 297A.668 subd. 2(c) sources a delivered sale to where the customer
  receives it. Should a delivered car be taxed at the **delivery address's** rates? (We
  charge the home base's rates now.) If yes, the system needs an address-to-rate lookup.
  Delivery addresses are within 10 miles of Saint Paul, so several cities' rates can apply.
  **Answer: yes.** A rental without recurring payments is sourced "the same as a retail sale"
  (subd. 4(b)), and a sale not received at the seller's business location is sourced to "the
  location where receipt by the purchaser … occurs" (subd. 2(c)). **Built 2026-12-08:** the
  delivery address is placed on the Department's map and taxed at that area's rates.
- [ ] Is it acceptable to keep a later charge (extension, damage, etc.) at the **trip's
  pickup** jurisdiction, wherever the car is returned?

*Code: `taxJurisdictionForPickup` in `src/lib/tax.ts`, `taxAreaAt` in
`src/lib/tax-areas.server.ts`, and the rates in `src/lib/tax-areas.generated.ts`. Local rates
change on Jan 1, Apr 1, Jul 1 and Oct 1. `npm run tax-areas` reads the new quarter once the
Department publishes it (about a month ahead), and `npm test` fails once the newest quarter
in the snapshot has ended.*

## 4. Which charges are taxable

**Current position.** Revenue Notice #06-08 (as modified 2025-09-08) taxes "the total
amount of consideration paid by the customer to the lessor", the same base for sales tax, the
9.2% rental tax and the 5% fee. Its only stated exclusions are damage waiver fees and
optional personal accident insurance, which we don't sell. The Department's delivery-charges
guidance says delivery and pick-up charges are part of the sales price "even if separately
stated". So we tax everything paid to us for the rental at the full rate, and leave out only
reimbursements, pass-throughs and the rental agreement's costs and interest (decided
2026-12-07). tax.md section 5 has the full table.

**Please confirm:**

- [ ] **Child seat ($25/trip): taxed at the full rate.** The 9.2% rental tax and 5% fee are
  on the lease of the vehicle (§ 297A.64), so a separately chosen child seat may owe sales tax
  only. We found no source that says either way, so we charge the full rate.

For the rest, is our rule right, for sales tax **and** for the 9.2% rental tax?

| | Charge | We charge tax? | Specific doubt |
|---|---|---|---|
| [x] | Same-day booking surcharge (5%) | Yes, part of the rental | — |
| [x] | Refundable-rate premium (10% for free cancellation) | Yes, part of the rental | Is it rental price, or a separate optional service? |
| [x] | Pickup-location fee ($100) and delivery fee ($120) | Yes | The Department lists delivery and pick-up charges as taxable. Does the 9.2% rental tax apply to them too (we charge it)? |
| [x] | Unlimited mileage ($80/day) | Yes | — |
| [x] | Mileage overage (per mile) | Yes | — |
| [x] | Late return fee | Yes, more rental time | — |
| [ ] | Prepaid refuel ($70/trip), and fuel charged after the trip | Yes | **Motor fuel is generally exempt from sales tax** |
| [ ] | Cleaning fee, and the smoking and excess pet hair fees (at least $250 each) | Yes | Charged after the trip. Part of the rental's price, or a separate charge? |
| [ ] | Tolls passed on to the customer | No | — |
| [ ] | Damage repair charged to the customer | No | — |
| [ ] | Security deposit captured for damage | No | — |
| [ ] | Loss of use (days the car can't be rented while it's repaired × its daily rate), charged as damage | No | It's priced like rental days. Is it rental, or compensation for damage? |
| [ ] | Diminished value, and our administrative costs of handling a damage claim, charged as damage | No | — |
| [ ] | Recovering a car that wasn't returned ($50 plus $5 a mile, plus our costs), collection and attorney costs, and the 2%-a-month late fee on unpaid amounts, charged as "Other" | No | Is the recovery fee part of the rental? Is the late fee interest (not a sale)? |
| [ ] | **Cancellation fee kept on a late cancellation** | Yes: we keep the tax on the part of the rental price we keep | Is a cancellation fee a sale? If not, the tax on it should be refunded. |

**Answered rows (2026-12-07):** the ticked ones are all money paid to us for the rental, so
they're in "the total amount of consideration paid by the customer to the lessor", the one
base for sales tax, the rental tax and the fee (Revenue Notice #06-08). Delivery and pick-up
charges are named outright ("part of the sales price, even if separately stated").

Also:

- [ ] "Other" is untaxed, because the rental agreement's recovery, collection and attorney
  costs and its late fee go there (interest isn't part of a sales price). An owner could also
  use it for something that should be taxed. Is untaxed the right default?

*Code: `TAXABILITY` in `src/lib/tax.ts` (`taxable`, `confirmed`). Cancellation fee tax:
`refundForCancellation` in `src/lib/cancellation-policy.ts`.*

## 5. Rentals longer than 28 days

**Current position.** The rental tax applies to agreements of **28 days or less**. A trip
**booked** for more than 28 days is charged sales tax but no rental tax. A trip booked for
28 days or less that is **extended** past 28 days keeps the rental tax. The Department says
the tax applies to daily or weekly rentals "even if the customer keeps the vehicle for more
than 28 days".

**Questions:**
- [ ] Is a rental **booked** for more than 28 days exempt from the 9.2% rental tax? Is it
  taxed as a lease, and does anything else apply?
- [x] Is it right that an **extension** past 28 days doesn't change the trip's tax?
  **Answer: yes.** The guide: the rental tax and fee apply to short-term rentals "such as daily
  or weekly … even if the customer keeps the vehicle for more than 28 days".
- [ ] We price by the day, with no monthly contract. Does the "daily or weekly" wording mean
  even a 30-day booking is a short-term rental?

*Code: `SHORT_TERM_MAX_DAYS` and `isShortTermRental` in `src/lib/tax.ts`.*

## 6. Turo history and the period before registration

**Current position.** Not reviewed. Every rental before rentbluefin.com went through Turo,
which collected tax at its own checkout.

**Questions:**
- [ ] From Bluefin's Turo earnings statements: what tax did Turo collect and remit on
  Bluefin's trips? Is anything owed for any period or type of charge Turo didn't cover?
- [ ] Turo did not charge the 9.2% rental tax. Does that create any liability for Bluefin as
  the vehicle owner?
- [ ] While cars are listed on both Turo and rentbluefin.com, is anything needed to keep the
  two channels separate in Bluefin's records and returns?

*Code: nothing to change.*

## 7. Filing, reporting and records

**Current position.** The admin page **Business → Tax information** downloads two CSVs for
any year: tax (one row per month, place and tax: taxable sales, taxable refunds, tax
collected, tax refunded, net) and sales (one row per month: gross sales, refunds, net,
taxable and untaxed). tax.md section 9 describes them. Since 2026-12-08:

- a checkout counts in the **month the booking was made**, and a later charge in the
  **month it was paid**;
- a refund counts in the **month it was given** (dates from Stripe);
- gross sales include untaxed sales (damage, tolls, kept deposits);
- sales tax is rounded once, at the combined rate.

**Questions:**
- [x] Are those two conventions (sales counted in the month paid, refunds in the month of the
  sale) right for Bluefin's returns? Should a refund be reported in the month it is issued
  instead? As it stands, a trip booked in one month and refunded in the next lowers the
  **first** month's figures, which may already have been filed.
  **Answer: a refund belongs in the period it's given.** Before filing, subtract "cash or
  credit refunds given to customers" for the current period; an amended return is for
  mistakes, not ordinary refunds. **Built 2026-12-08**: the report counts each refund in the
  month Stripe gave it.
  ([Filing information](https://www.revenue.state.mn.us/guide/filing-information),
  [Amending](https://www.revenue.state.mn.us/guide/amending-sales-tax-return))
- [x] The return asks for **gross sales** and **exempt sales**. The report covers taxed
  sales only. What should be included as gross sales: damage, tolls, captured deposits? And
  should "taxable amount" be reduced by refunds?
  **Answer:** gross receipts are "Total receipts … from all business operations … Include all
  taxable and exempt sales, leases, and rentals. Do not include sales tax." So damage, tolls
  and captured deposits are in gross sales, and refunds are subtracted before filing. **The
  report has a gross-sales total** (built 2026-12-08), with taxable and untaxed sales.
- [ ] **Chargebacks.** If a customer disputes a charge and the bank reverses it, the tax was
  already remitted. Can it be recovered, and how?
  **Partly answered:** bad debts are subtracted on the current return once written off for
  federal income tax; never by amending. The Department's pages don't mention chargebacks.
- [x] **Rounding.** We round each rate separately, per transaction. For example, Saint
  Paul's 9.875% is computed as four separately-rounded parts. Is that acceptable? The
  combined figure can differ from a single rounding by a cent.
  **Answer: no.** "Combine the state general tax rate (6.875%) and all applicable local tax
  rates … Apply the total rate to the taxable sales price." The return itself is filed on
  taxable sales per line, unrounded. **Built 2026-12-08:** the combined sales
  tax is rounded once (the 9.2% rental tax stays its own line). ([Taxes and rates](https://www.revenue.state.mn.us/guide/taxes-and-rates))
- [ ] How long must the booking, payment and refund records be kept? They are kept
  indefinitely today.
- [ ] Please review a sample CSV (from test bookings) and say what you'd like changed in
  its layout before the first real return.

*Code: `buildTaxReport` in `src/lib/tax-report.ts`; `getTaxSales` in
`src/lib/payments.ts`.*

## 8. Related questions: fleet and equipment purchases

These are not about collecting tax from customers. They come up because the business buys
things in order to rent them.

- [ ] **Vehicles.** Was Minnesota motor vehicle sales tax paid correctly when each car was
  bought? Does buying a vehicle to rent it out change that, or the registration?
- [x] **Equipment rented to customers** (child seats). If renting a child seat is taxable,
  can the seats be bought tax-exempt for re-rental? What certificate is needed?
  **Answer: yes.** A retail sale is one "for any purpose other than resale, sublease, or
  subrent", and we charge tax when we rent the seat out. Give the seller Form ST3,
  Certificate of Exemption, with the Resale exemption.
  ([Taxable sales](https://www.revenue.state.mn.us/guide/taxable-sales))
- [ ] Anything else about Bluefin's setup an accountant would flag that isn't covered here.

*Code: nothing to change.*

---

## What to bring to the meeting

- [tax.md](tax.md) and this document
- A sample CSV from **Business → Tax information** (made from test bookings, since no real
  sales exist yet)
- The LLC's EIN and Secretary of State registration
- Turo earnings statements covering every year the cars were listed
- A list of the fleet: each vehicle's purchase date, price and the tax paid when it was
  bought

## After the meeting (for the developer)

For each answer:

1. Change the constant in `src/lib/tax.ts` (or the file named in the item), and set its
   `confirmed: true`.
2. Tick the box here, and record the answer and who gave it.
3. Update [tax.md](tax.md) and add a dated row to [decisions-log.md](decisions-log.md).
4. If customer-facing wording changes, update `/policies/terms` section 9 in the same change.
5. Run `npm test`. It includes `scripts/verify-tax.ts` and `scripts/verify-policy-docs.ts`.

When items 1–5 are settled, set `TAX_CONFIG_REVIEWED = true` in `src/lib/tax.ts`.

**Recurring checks:**
- Each quarter (Jan 1, Apr 1, Jul 1, Oct 1): re-check local rates.
- Each January: re-check the 5% fee exemption.
