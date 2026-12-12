---
name: Bluefin Rentals
description: Self-serve car rental in Saint Paul and Minneapolis, booked direct from the owners.
colors:
  deep-pine: "#152110"
  night-pine: "#0d150a"
  pine-hover: "#22341b"
  savings-pine: "#2a4a1e"
  bright-pine: "#3a7d2c"
  pine-tint: "#eef5e9"
  birch-paper: "#f7f5ef"
  birch-shade: "#efece4"
  birch-press: "#e6e2d7"
  birch-line: "#dcd7ca"
  surface-white: "#ffffff"
  forest-ink: "#1f2a1c"
  moss-muted: "#5d6558"
  lichen: "#8b9186"
  alert-red: "#b91c1c"
  alert-tint: "#fef2f2"
  admin-ink: "#171717"
  admin-muted: "#737373"
  admin-line: "#e5e5e5"
  admin-subtle: "#f5f5f5"
typography:
  display:
    fontFamily: "Mona Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "3rem"
    fontWeight: 600
    lineHeight: 1
    letterSpacing: "-0.025em"
  headline:
    fontFamily: "Mona Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "3rem"
    fontWeight: 400
    lineHeight: 1
    letterSpacing: "-0.025em"
  title:
    fontFamily: "Mona Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 700
    lineHeight: 1.33
  body:
    fontFamily: "Mona Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  body-sm:
    fontFamily: "Mona Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.43
  label:
    fontFamily: "Mona Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 700
    lineHeight: 1.33
    letterSpacing: "0.05em"
  nav:
    fontFamily: "Mona Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 500
    lineHeight: 1.4
rounded:
  sm: "6px"
  md: "8px"
  lg: "10px"
  xl: "14px"
  2xl: "18px"
  3xl: "22px"
  full: "9999px"
spacing:
  gutter: "24px"
  card: "16px"
  modal: "20px"
  section: "64px"
  section-lg: "96px"
  container: "72rem"
components:
  button-brand:
    backgroundColor: "{colors.deep-pine}"
    textColor: "{colors.birch-paper}"
    rounded: "{rounded.full}"
    padding: "10px 20px"
  button-brand-hover:
    backgroundColor: "{colors.night-pine}"
  button-outline:
    backgroundColor: "transparent"
    textColor: "{colors.forest-ink}"
    rounded: "{rounded.lg}"
    padding: "10px 20px"
    typography: "{typography.body-sm}"
  button-outline-hover:
    backgroundColor: "{colors.birch-shade}"
  button-book:
    backgroundColor: "{colors.deep-pine}"
    textColor: "{colors.birch-paper}"
    rounded: "{rounded.lg}"
    padding: "24px"
  input-field:
    backgroundColor: "transparent"
    textColor: "{colors.forest-ink}"
    rounded: "{rounded.md}"
    height: "36px"
    padding: "4px 12px"
  chip-spec:
    backgroundColor: "{colors.birch-shade}"
    textColor: "{colors.forest-ink}"
    rounded: "{rounded.lg}"
    padding: "6px 12px"
  chip-refund:
    backgroundColor: "rgba(58, 125, 44, 0.15)"
    textColor: "{colors.savings-pine}"
    rounded: "{rounded.full}"
    padding: "2px 10px"
    typography: "{typography.label}"
  card-car:
    backgroundColor: "{colors.surface-white}"
    textColor: "{colors.forest-ink}"
    rounded: "{rounded.2xl}"
    padding: "{spacing.card}"
  search-bar:
    backgroundColor: "{colors.surface-white}"
    textColor: "{colors.forest-ink}"
    rounded: "{rounded.full}"
    height: "88px"
  modal:
    backgroundColor: "{colors.surface-white}"
    textColor: "{colors.forest-ink}"
    rounded: "{rounded.2xl}"
    padding: "{spacing.modal}"
  admin-button:
    backgroundColor: "{colors.admin-ink}"
    textColor: "{colors.surface-white}"
    rounded: "{rounded.lg}"
    padding: "8px 16px"
---

# Design System: Bluefin Rentals

## Overview

**Creative North Star: "North Woods Field Guide"**

Bluefin reads like a well-made field guide to getting around the Twin Cities: calm and
practical, and quietly outdoorsy. The palette comes from the Minnesota woods: deep pine
greens, birch-paper creams, and text tinted green instead of grey so it sits naturally on the
cream. The homepage opens on aerial footage of a road through pine forest, and every car is
photographed outdoors in real Minnesota seasons. The woods are the palette and the light, never
a costume.

Clarity comes first. The guide's job is to get someone from "I need a car" to a confirmed trip
with every price in plain sight. Type is a single variable sans (Mona Sans) used with
restraint: large page titles at regular weight, bold section titles, and small text for nearly
everything else. Density is moderate on the public site and higher in the admin, which is a
separate, deliberately neutral work tool.

Components feel soft and confident. Cards and panels have generous rounding, the main action is
a deep-pine pill, and hover gives a small lift without any flash. Surfaces stay flat on the
cream until something floats or responds.

The site must never look like any of these:
- a big rental counter: loud brand colours, promo badges, deal banners, upsell clutter;
- a Turo clone: dense marketplace grids, host avatars, platform chrome;
- a generic startup: purple gradients, glassy cards, stock illustration;
- too rustic: plaid, wood grain, cabin clip art.

**Key Characteristics:**
- Deep Pine on Birch Paper, with green-tinted ink and no neutral greys on the public site.
- One typeface, Mona Sans: regular weight for page titles, bold for section titles.
- Generous rounding: 18px cards, pill-shaped primary actions and search bar.
- Flat at rest, with shadows only on things that float or respond to hover.
- Real outdoor photography of the actual cars, 5:3, never stock.
- A separate neutral-grey admin theme for the owners' daily work.

## Colors

A restrained woodland palette: one deep green that carries the brand, warm creams for
everything underneath, and green-tinted inks.

### Primary
- **Deep Pine** (`deep-pine`): the brand. It fills primary buttons, the booking button, the
  signed-in avatar, the active rating bars, the homepage's step numbers and its closing
  "Pick your dates" band (the one large Deep Pine surface; secondary text on it is Birch
  Paper at 75%). It's almost black, so it carries weight without
  shouting.
- **Night Pine** (`night-pine`): hover for the filled brand pill.
- **Pine Hover** (`pine-hover`): hover for most other Deep Pine fills (the booking button, the
  search button, the avatar).

### Secondary
- **Savings Pine** (`savings-pine`): text for discounts, savings lines and refunds. This green
  means money in the guest's favour.
- **Bright Pine** (`bright-pine`): small highlights such as checkmarks and ticks, plus small
  inline text actions and links inside panels. It's the only saturated green, so keep it small.
- **Pine Tint** (`pine-tint`): selected-state tints.

### Neutral
- **Birch Paper** (`birch-paper`): the page background everywhere on the public site, and text
  on Deep Pine.
- **Birch Shade** (`birch-shade`): chips, hover fills, quiet panels (the `subtle` role).
- **Birch Press** (`birch-press`): the pressed or hover state of a Birch Shade fill.
- **Birch Line** (`birch-line`): every border and divider (the `line` role, and what a bare
  `border` gets).
- **Surface White** (`surface-white`): cards, popovers, dialogs, the search bar and the
  booking widget. White on Birch Paper is the system's main layering cue.
- **Forest Ink** (`forest-ink`): main text, the body default.
- **Moss Muted** (`moss-muted`): secondary text, captions and metadata. It's the
  most-used text colour after Forest Ink.
- **Lichen** (`lichen`): placeholders, disabled text and faint borders on hover.

### Status
- **Alert Red** (`alert-red`) on **Alert Tint** (`alert-tint`): errors, declines, destructive
  actions such as sign out and cancel trip.
- **Amber:** warnings and pending states, such as a deposit not yet placed, a payment needing
  action, or an owner decision still open on a policy page.
- **Trip state badges** (`TripPhaseBadge`, guest and admin alike): Pine Tint with Savings Pine
  text for upcoming and in progress, Birch Shade for completed, Alert Tint with Alert Red for
  canceled, Amber for awaiting payment. No blue, and never red for a trip that's going ahead.

### Admin shell
The admin area redefines the semantic roles to Tailwind's neutral greys: **Admin Ink**,
**Admin Muted**, **Admin Line** and **Admin Subtle** on white. It's deliberately unthemed.
Components shared between the guest and admin pages pick up these greys automatically because
they use the semantic roles.

### Named Rules
**The Semantic Role Rule.** Components use the role names (`page`, `surface`, `subtle`, `line`,
`ink`, `muted`, `brand`, `on-brand`), never a raw grey or hex. The palette steps (`pine-*`,
`cream-*`, `ink-*`) are for deliberate one-offs. That's what lets `.admin-shell` re-theme a
shared component without touching it.

**The One Green Voice Rule.** Deep Pine is the only brand colour, and it's for action and
identity. Don't introduce a second accent hue. Violet survives only as the owners' colour code
for Turo trips inside the admin, and in the temporary legal-review markers on the draft policy
pages. The public "From Turo" review badge was violet until 2026-10-20; it's now a quiet Birch
Shade chip, because a Turo-purple label on every review advertised Turo.

**The Photo Exception Rule.** White and black are allowed only for text and scrims sitting on
photography or the hero video.

## Typography

**Display Font:** Mona Sans (variable 200–900, from our own `site` bucket since 2026-12-09,
`src/lib/fonts.ts`), with "Mona Sans Fallback" (Arial resized to Mona Sans's width and
height) while it loads, then ui-sans-serif, system-ui
**Body Font:** Mona Sans
**Label Font:** Mona Sans

**Character:** A single humanist-grotesque family does everything. Page titles at regular
weight read calm and editorial, and section titles snap to bold. The contrast comes from weight
and size, never from a second family.

### Hierarchy
- **Display** (600, 48px desktop / 36px phone, tight tracking): the homepage hero headline
  only, white on the video.
- **Headline** (400, 36–48px, line-height 1, tight tracking): page titles such as "Our Fleet",
  car names on the car page, "How we got here". Regular weight is the signature.
- **Title** (700, 24px): section titles such as "Vehicle Features", "Ratings and reviews",
  "Cancellation policy" and dialog headings (18px).
- **Body** (400, 16px, line-height 1.5): reading copy. Long passages run in Moss Muted at 18px
  with relaxed leading, capped at `max-w-prose` (about 65ch).
- **Body small** (400, 14px): the workhorse, used for most interface text, lists, footers and
  form copy.
- **Label** (700, 12px, uppercase, 0.05em tracking): small section labels in panels and
  receipts, in Moss Muted or Forest Ink.
- **Nav** (500, 20px, lowercase): the top navigation links ("fleet", "reviews", "about",
  "contact"). The active link gets an underline.

The wordmark is the drawn logo since 2026-12-10 (`src/components/Wordmark.tsx`): the script
"Bluefin" with bold RENTALS at its bottom right, one colour (`currentColor`), sized by height.
48px tall in the navbar, 40px (phones) or 48px in the checkout header. The original files are in
`ClaudeFiles/Bluefin Rentals Logos/` (Liam's machine only); the logo itself has no colour, only
black and white.

Where each version goes (chosen with the owners, 2026-12-10). All the shapes come from
`src/lib/logo-paths.ts`:
- **Text logo** (`Wordmark`): the navbar, the checkout header, the receipt's top right
  (40px, over the reservation number, like a letterhead), and page 3 of the rental agreement
  beside "Signatures" (30pt). Page 1 of the agreement stays the bare form.
- **Script only** (`ScriptWordmark`, 28px, with a small grey "ADMIN"): the owners' sidebar
  and phone bar.
- **Full logo** (`FullLogo`, 120px): the footer, with the area, address and phone beside it
  from `md` up and under it on a phone.
- **Simplified car on a cream square**: the tab icon (`public/favicon.svg`, `.ico`), the
  home-screen icons (`apple-touch-icon.png`, `icon-192/512.png`, `site.webmanifest`), the
  business's `logo` for search engines, and outside the site the Stripe icon, the Google
  Business Profile logo and the business Gmail's photo. One icon everywhere.
- **Emails**: the text logo at the top and the car with the BLUEFIN plate at the bottom, on a
  cream card on a darker cream page, with no colour. Dark mode swaps in cream logos where the
  inbox allows it (`.claude/rules/guest-messages-and-email.md`, "How every email looks").
- **Link preview** (`public/link-preview-v1.jpg`, 1200×630): the full logo in white over the
  homepage's still of the forest road, darkened.

### Named Rules
**The Proportional Figures Rule.** Prices, totals and times use Mona Sans's default
(proportional) figures. Its tabular figures have a slashed zero and a monospaced look
("$19Ø.Ø4"), and no stylistic set removes the slash, so on a guest-facing price `tabular-nums`
reads as code. The car page, its price dialog, the reviews and the footer dropped it on
2026-10-20, and checkout on 2026-10-26.
Receipts and the admin still use it and are due the same sweep. Keep `tabular-nums`
only for a dense admin table where digits must line up down a long column.

**The Lowercase f Rule.** The brand is always "Bluefin", with a lowercase f, in every heading,
label and wordmark.

## Layout

- **Container:** content sits in a centred container of at most 72rem (`max-w-6xl`), with a
  24px side gutter on every page. The hero headline lines up with the logo on phones.
- **Rhythm:** sections breathe at 64px vertical padding, and 96px from `md` up. Inside cards,
  padding is 16px, and dialogs use 20px.
- **Breakpoints:** Tailwind's defaults (sm 640, md 768, lg 1024).
- **The phone layout is the main one.**
  - The car page reorders below `lg`: an edge-to-edge 5:3 photo, then the title and spec
    chips, then "Your trip", then the rest.
  - A sticky bottom bar carries the total and a single step-by-step button.
  - Calendars become bottom sheets below `sm`.
- **Grids:** the fleet is a 3-column card grid on desktop and a single column on phones. The
  car page is a two-column layout with the booking widget on the right from `lg` up. The
  widget scrolls with the page **on purpose**: the info blocks under it would slide beneath a
  sticky widget, and an open delivery panel makes it taller than a laptop screen. Phones get
  the sticky bottom bar instead.
- **The homepage is a sheet over a pinned video:** the hero video stays fixed while the content
  sheet, in Birch Paper with a 22px rounded top edge, slides up over it. The corners flatten
  over the last 160px before it docks under the navbar, so no video shows through them there.
  The navbar is transparent over the video and turns solid when the sheet reaches it. On
  phones the sheet starts 96px up into the hero, so its first line shows above the fold,
  until the search bar opens. It opens with three key facts (an icon in a Birch Shade circle,
  a bold line and a muted line) above a Birch Line rule. Then: the cars, the hosts beside their reviews, four numbered steps, a
  two- or three-column list of costs (sections divided by a Birch Line rule), and a closing
  Deep Pine band with a Birch Paper pill.
- **The about page is one Birch Paper surface** (2026-10-22). It used to put the story on a
  Birch Shade band, which split the page into a dark half and a light half. Now the story and
  a photo of the first car sit beside the owners' photo, which is sticky from `lg` up and
  comes first on phones. Birch Shade is used once, for the "Why book direct" panel. A
  testimonial, when there is one, follows it above a Birch Line rule. The page ends on "All
  set?" with a matching filled and outlined pill, beside the MR2 photo. No Deep Pine band;
  that stays the homepage's.
- **Checkout is Birch Paper with white cards** (2026-10-26; it was plain white).
  - No navbar: a Birch Paper header with Back and the wordmark (not a link), nothing else.
  - From `lg` up: the steps on the left, the trip summary sticky on the right. The summary
    itemises the price down to the Trip total and ends with the owners and their number, the
    one contact prompt on the page.
  - **Loading stays inside the control that's waiting.** Only the Book button has a spinner,
    before its label. Never a cursor change, and never a status line that appears, pushes
    content down and goes away (Liam, 2026-10-28).
  - Below `lg`: the summary folds to one tappable row above the steps, and the Book button
    sits in a sticky bottom bar with the Sticky bar shadow.
  - A selected rate or extra row takes Pine Tint.
  - Every error is the Alert Tint box (`FieldAlert`), never bare red text.
- **Admin pages** are denser, with their own sidebar shell, and use 16px inputs on phones so
  iOS doesn't zoom.

## Elevation & Depth

The system is flat at rest. Depth comes mainly from tone: Surface White cards on Birch Paper,
outlined with Birch Line. Shadows appear only for things that float above the page or respond
to the pointer.

### Shadow Vocabulary
- **Hover lift** (`shadow-md`): car cards on hover. It's the only place a resting card gains a
  shadow.
- **Floating panel** (`shadow-lg` / `shadow-xl`): the booking widget, dropdown menus, the time
  picker, the profile menu and the search bar's popovers.
- **Modal** (`shadow-xl` over a 50% black backdrop): dialogs.
- **Sheet edge** (`box-shadow: 0 -40px 40px -10px rgba(0,0,0,0.45)`): the homepage content
  sheet sliding over the video.
- **Sticky bar** (`box-shadow: 0 -4px 16px rgba(0,0,0,0.06)`): the phone booking bar at the
  bottom of the car page.

### Named Rules
**The Float-Only Shadow Rule.** If it doesn't float or respond to hover, it gets no shadow.
Separate resting surfaces with tone and a Birch Line border.

## Shapes

Corners are generous and consistently rounded, a little larger than Tailwind's defaults. The
radius is scaled up across the board: 6, 8, 10, 14, 18 and 22px.

- **Pills (`full`)** for the brand button, the search bar, avatars and small badges.
- **18px (`2xl`)** for car cards, the booking widget's large containers and dialogs.
- **14px (`xl`)** for alert boxes and panels inside cards.
- **10px (`lg`)** for spec chips, outlined buttons, dropdown menus and the booking button.
- **8px (`md`)** for form fields and small controls.

Photos are clipped by their container's radius. Car photos are always 5:3 on the car page and
16:10 in fleet cards, cropped with `object-cover`. Lines are 1px Birch Line, with no heavy
strokes or decorative borders.

## Components

### Buttons
Soft and confident: one filled pill for the main action and an outline for the alternative.
- **Brand (filled pill):** Deep Pine with Birch Paper text, a pill shape and medium weight.
  Hover deepens to Night Pine and scales to 1.03. Keyboard focus is the global 2px Forest Ink
  outline, like every control (a 1px Deep Pine ring vanished on the Deep Pine fill; removed
  2026-10-22). In code it's `.secondary-button`.
- **Outline:** Forest Ink text and a 1px Forest Ink border, rounded 10px, 14px medium text.
  Hover fills Birch Shade and scales to 1.03. In code it's `.primary-button`.
- **Book (block):** the car page's full-width "Continue". Deep Pine, rounded 10px, 18px text,
  with a floating shadow. Disabled is 50% opacity with a not-allowed cursor.
- **Over the hero video:** a white pill with Forest Ink text ("Book Now"), next to an
  underlined white text link.

### Chips
- **Spec chips:** Birch Shade fill, a Lucide icon plus text, rounded 10px, 12px text on
  phones and 14px from `lg` up. They show seats, fuel, MPG and transmission.
- **Refund badge:** a pill in Bright Pine at 15% with Savings Pine bold 12px text ("Refunded",
  "Partly refunded"), under the amount on both reservation pages.

### Cards / Containers
- **Corner Style:** 18px.
- **Background:** Surface White on Birch Paper.
- **Shadow Strategy:** none at rest, with Hover lift on interactive cards.
- **Border:** 1px Birch Line.
- **Internal Padding:** 16px. A car card (fleet and homepage, `CarCard`, 2026-10-21, after a
  Turo card Liam liked) is a 16:10 photo on a Birch Shade placeholder, then:
  - make and model at 20px bold (no trim);
  - the year beside them in regular weight: "**Toyota Corolla** 2015" (make, model, year);
  - beside each other under the name: a 14px Moss Muted spec line on the left ("5 seats · AWD
    · 28 MPG", wrapping in its own column), and the price on the right at 18px. The price's
    label sits under it in 12px Moss Muted, so it takes no width: "$53 / day" over "before
    tax", or "$191.18 total" (bold, underlined) over "tax included". The car's rating (Deep
    Pine star) can follow the specs, but is off for now (`SHOW_RATINGS_ON_CAR_CARDS`,
    2026-10-25): with two or three reviews each, every card read "5.0 (2)";
  - a calendar icon and "Oct 22 – 25 · 10 AM", full width, when the card carries its own
    dates (homepage only; `/fleet` states its dates once, in the heading and chip).
  There's no price row at the bottom, so there's no empty band under the specs.
  On phones the homepage cards are a sideways row, each 82% wide so the next one peeks in.
  A car that's booked for a `/fleet` search keeps its card, after the free ones: the photo at
  55% opacity and partly desaturated, the name in Moss Muted, and its next free dates in the
  price's place ("Nov 1 – 4" over "next free").

### Inputs / Fields
- **Style:** 36px tall, transparent background, 1px Birch Line border, rounded 8px, 16px text
  on phones and 14px on desktop, Moss Muted placeholder.
- **Focus:** a 1px Deep Pine ring, with no glow.
- **Error:** Alert Red text with an Alert Tint box (rounded 14px) above or below the field.
  **Disabled:** 50% opacity.

### Navigation
- **The bar is 64px tall** (`h-16`, `NAV_HEIGHT`), 56px until the logo arrived on 2026-12-10.
- **Desktop:** the wordmark on the left, then lowercase 20px medium links with a brand pill on
  the right ("Sign Up", or a Deep Pine initial avatar once signed in). The active link is
  underlined.
- **Over the hero:** transparent, with white text and a white pill. It switches to solid Birch
  Paper with a Birch Line bottom border once the content sheet reaches it.
- **Phones:** a menu icon opens a full-width panel below the bar, with 20px links and the
  account block at the bottom.
- **Profile menu:** a Surface White popover, rounded 10px with a floating shadow. Destructive
  items are in Alert Red.

### Search Bar (signature)
A wide white pill with a floating shadow: **From [date][time] | Until [date][time]**, plus a
round search button. Each field has a 12px semibold label above a 16px value ("Thu, Oct 29"),
and empty values are in Moss Muted. It opens a two-month calendar as wide as the bar. The
chosen range is solid Deep Pine from end to end, one dark pill for the whole trip (Liam
preferred it to a pale middle, 2026-10-25). On the desktop homepage the bar lifts up under the
navbar while the calendar is open.

**On phones it's one 64px row:** a calendar icon, the trip in 16px semibold with the times
under it in Moss Muted, and the round search button. The row opens a bottom sheet ("Your trip")
holding one month, two native time selects and a full Deep Pine Search pill.

**On `/fleet` an applied search folds into a chip** on desktop: a flat white pill with a Birch
Line border (no shadow, it doesn't float), the dates in semibold, the times muted, and a
Birch Shade "Change" pill inside it.

### Dialogs
A 50% black backdrop. The panel is Surface White, rounded 18px, with a header, body and footer
separated by Birch Line rules, 20px padding and an 18px bold title. Actions sit at the bottom
right as 14px-rounded bold buttons, a Deep Pine fill next to an outline. In code it's
`ModalShell`.

### Admin Shell
Neutral greys on white, rounded 10px controls, and Admin Ink (near-black) solid buttons. It
follows the same component shapes but uses the grey theme, and it's designed for scanning and
speed rather than atmosphere.

## Do's and Don'ts

### Do:
- **Do** use the semantic roles (`bg-page`, `bg-surface`, `bg-subtle`, `border-line`,
  `text-ink`, `text-muted`, `bg-brand`, `text-on-brand`) for every colour.
- **Do** put the main action in a Deep Pine pill, and give it one per view.
- **Do** separate resting surfaces with Surface White on Birch Paper and a 1px Birch Line
  border. Save shadows for things that float.
- **Do** set page titles in regular-weight Mona Sans with tight tracking, and section titles in
  bold.
- **Do** leave prices and times in proportional figures; Mona Sans's tabular zero is slashed.
- **Do** keep every small text at 12px or more. The Label role (12px, bold, uppercase,
  `tracking-wider`) is the smallest; there are no 10–11px labels.
- **Do** use real outdoor photos of the actual cars at 5:3, and never stock imagery.
- **Do** add `admin-shell` to any page shared by guests and owners when an admin is viewing it.
- **Do** check phone layouts at a real iPhone height (390×664), not devtools' default.

### Don't:
- **Don't** let the site look like a big rental counter: no loud colours, promo badges, "Deal!"
  banners or upsell clutter.
- **Don't** let it read as a Turo clone: no dense marketplace grids, host avatars or platform
  chrome.
- **Don't** use generic startup styling: no purple gradients, glassy cards, gradient text or
  stock illustration.
- **Don't** go rustic: no plaid, wood grain or cabin clip art. The woods are a palette, not a
  costume.
- **Don't** use raw greys or hex values on the public site. Neutral greys belong only inside
  `.admin-shell`.
- **Don't** add a second accent hue next to Deep Pine.
- **Don't** trust the class names: `.primary-button` is the outlined button and
  `.secondary-button` is the filled brand pill. Pick by look, not name.
- **Don't** add a shadow to a resting card or a flat section.
