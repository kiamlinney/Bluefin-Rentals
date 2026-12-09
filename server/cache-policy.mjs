// How long a browser may keep a file the production server serves from
// dist/client. Used by server/start.mjs; only static files get a header here,
// never a page (pages are rendered per visitor and must not be cached).
//
// Until 2026-12-09 nothing had one: srvx's static handler sends no
// Cache-Control, ETag or Last-Modified, so every full page load downloaded the
// whole JavaScript bundle again.

// Vite names every file in /assets/ after a hash of its contents
// (index-wv4Ob1v2.js), so a changed file is a new name and an old name never
// changes. Safe to keep for a year without asking again.
export const IMMUTABLE = 'public, max-age=31536000, immutable'

// Everything else is a copy of public/ under its own name (favicon, the hero
// stills, owners-thumb.jpg), which could be replaced in place. A day, so a
// replaced file reaches returning visitors by the next day. To change one at
// once, give it a new name.
export const PUBLIC_FILE = 'public, max-age=86400'

/** @param {string} pathname */
export function cacheControlFor(pathname) {
    return pathname.startsWith('/assets/') ? IMMUTABLE : PUBLIC_FILE
}
