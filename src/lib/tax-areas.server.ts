// Which local sales tax area a point is in: the Department of Revenue's own
// boundaries (scripts/update-tax-areas.ts), tested point-in-polygon.
//
// Server only, because the polygons are ~100 KB. The browser gets the answer:
// the address search attaches it to each suggestion (geocode.ts), and checkout
// resolves a delivery on the server (resolvePickupOnServer in db.ts).

import { TAX_AREA_SHAPES } from './tax-area-shapes.generated.server.ts'
import { taxQuarterFor, taxDateToday } from './tax.ts'

/** Even-odd over every ring of the area, so holes (another area inside it) count as outside. */
function inRings(rings: number[][], lng: number, lat: number): boolean {
    let inside = false
    for (const ring of rings) {
        const n = ring.length / 2
        for (let i = 0, j = n - 1; i < n; j = i++) {
            const xi = ring[2 * i]!, yi = ring[2 * i + 1]!
            const xj = ring[2 * j]!, yj = ring[2 * j + 1]!
            if ((yi > lat) !== (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside
        }
    }
    return inside
}

/**
 * The tax area at a point, on a date (YYYY-MM-DD, business time; the sale's).
 * Null outside every area in the snapshot, which only happens beyond the
 * delivery radius.
 */
export function taxAreaAt(point: { lat: number; lng: number }, date: string = taxDateToday()): string | null {
    const shapes = TAX_AREA_SHAPES[taxQuarterFor(date).quarter.quarter] ?? {}
    for (const [id, rings] of Object.entries(shapes)) {
        if (inRings(rings, point.lng, point.lat)) return id
    }
    return null
}
