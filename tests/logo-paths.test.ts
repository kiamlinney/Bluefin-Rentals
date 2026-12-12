// The logos' shapes (src/lib/logo-paths.ts) must all sit on the canvas. Every SVG in
// the Fiverr delivery also carries a white copy of the logo parked off to the right
// (x ~3,000 on a ~1,900-wide canvas). Re-generating from those files without
// dropping it would draw a second, invisible logo in every page and in the PDF.
import { describe, expect, it } from 'vitest'
import { FULL_LOGO, SCRIPT_LOGO, TEXT_LOGO } from '@/lib/logo-paths'

describe('logo paths', () => {
    for (const [name, logo] of Object.entries({ TEXT_LOGO, SCRIPT_LOGO, FULL_LOGO })) {
        it(`${name} starts every shape on the canvas`, () => {
            expect(logo.paths.length).toBeGreaterThan(0)
            for (const d of logo.paths) {
                const start = /^M\s*(-?[\d.]+)[\s,]+(-?[\d.]+)/.exec(d)
                expect(start, d.slice(0, 40)).not.toBeNull()
                const [x, y] = [Number(start![1]), Number(start![2])]
                expect(x).toBeGreaterThanOrEqual(-1)
                expect(x).toBeLessThanOrEqual(logo.width + 1)
                expect(y).toBeGreaterThanOrEqual(-1)
                expect(y).toBeLessThanOrEqual(logo.height + 1)
            }
        })
    }
})
