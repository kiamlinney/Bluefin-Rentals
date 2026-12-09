/**
 * The site's typeface, Mona Sans, served from our own `site` bucket rather than
 * Google Fonts (since 2026-12-09). Three files, split by alphabet the way Google
 * splits them; a browser downloads only the ones a page's text needs. They're
 * declared with `@font-face` in `src/index.css`, which can't import this file,
 * so `tests/fonts.test.ts` checks the two name the same files.
 *
 * Why not `public/`: srvx sends no cache headers at all, so a browser would
 * fetch the font again on every page load. Storage sends a year's cache and
 * `Access-Control-Allow-Origin: *`, which a font from another host needs.
 *
 * A changed font gets a new name (`mona-sans-v5-latin.woff2`), never an
 * overwrite, for the same caching reasons as the photos. Upload with
 * `scripts/upload-site-image.ts`.
 */
import { siteImageUrl } from './car-images'

export const MONA_SANS_FILES = [
    'mona-sans-v4-latin.woff2',
    'mona-sans-v4-latin-ext.woff2',
    'mona-sans-v4-vietnamese.woff2',
] as const

/**
 * The one every page needs, preloaded in `__root.tsx` so it downloads alongside
 * the stylesheet instead of after it.
 */
export const MONA_SANS_LATIN_URL = siteImageUrl(MONA_SANS_FILES[0])
