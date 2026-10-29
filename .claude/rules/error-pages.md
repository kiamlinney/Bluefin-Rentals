---
paths:
  - "src/components/ErrorPage.tsx"
  - "src/router.tsx"
  - "src/routes/__root.tsx"
  - "src/routes/403.tsx"
  - "src/components/Navbar.tsx"
  - "src/index.css"
  - "tests/not-found.test.ts"
  - "e2e/smoke.spec.ts"
---

### Error pages (`src/components/ErrorPage.tsx`, since 2026-10-28)

One page for both cases, with a rear-view mirror (road and pines inside it) that draws itself
in. Liam picked it from four rounds of sketches. A ring-framed drawing was too close to Turo's.
- **`NotFoundPage`** (404): "Let's head back", one button home.
- **`RouteErrorPage`** (500): "Something went wrong on our end", **Try again** (a full reload),
  our text number, and a link home. **Never shows the guest the raw error.** The message goes
  to the console, and on the dev server only, a `<pre>` under the buttons.
- **`ForbiddenPage`** (`/403`, where `admin.tsx` sends a signed-in guest): "This page is for
  our team", a button home and a "Your trips" link.
- `src/router.tsx` sets both as `defaultErrorComponent` / `defaultNotFoundComponent`, so every
  route uses them inside the navbar and footer. The root sets them too, for its own failures.
- **`<html>` is in the root's `shellComponent`** (`RootDocument`), not in `RootComponent`.
  When the root itself fails (its loader throws), its `errorComponent` replaces
  `RootComponent`. The shell is what keeps the stylesheet and scripts on that page.
- **A missing row is a 404, not a 500.** `getCarById` throws `notFound()` on `PGRST116`, so an
  edited car link (`/fleet/…-99999`) gets "Let's head back". Do the same for any loader that
  looks a row up from the URL. Server functions pass `notFound()` through to the router.
- **The navbar picks the homepage's see-through bar by `routeId === '/'`, not pathname.** On a
  not-found page the last match is the root route, whose pathname is also `/`, and the 404 got
  white text on cream.
- The drawing is hand-written SVG. `error-draw` and `error-pop` in `src/index.css` animate it,
  each part with its own `--delay`/`--dur`. A line stays hidden until its turn, because a
  zero-length dash still paints its round caps as dots. With reduced motion it's just there.
- Tests: `tests/not-found.test.ts`, and the not-found / "page that breaks" checks in
  `e2e/smoke.spec.ts`. They include the navbar colour, and were mutation-checked.
