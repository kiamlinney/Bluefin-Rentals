import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { cacheControlFor, IMMUTABLE, PUBLIC_FILE } from '../server/cache-policy.mjs'

// The production server's cache headers (server/start.mjs). Until 2026-12-09
// nothing it served had one, so every page load downloaded the whole
// JavaScript bundle again (measured on rentbluefin.com: 0 of 18 files reused,
// ~330KB per repeat visit). e2e/smoke.spec.ts checks the real headers on the
// built site.

describe('cacheControlFor', () => {
    it('keeps the hashed build files for a year', () => {
        expect(IMMUTABLE).toBe('public, max-age=31536000, immutable')
        expect(cacheControlFor('/assets/index-wv4Ob1v2.js')).toBe(IMMUTABLE)
        expect(cacheControlFor('/assets/index-D_kcjfJN.css')).toBe(IMMUTABLE)
    })

    it('keeps files copied from public/ for a day, since they can be replaced in place', () => {
        expect(PUBLIC_FILE).toBe('public, max-age=86400')
        expect(cacheControlFor('/favicon.ico')).toBe(PUBLIC_FILE)
        expect(cacheControlFor('/background-poster-mobile.webp')).toBe(PUBLIC_FILE)
        // Only the folder itself counts, not a name that starts the same way.
        expect(cacheControlFor('/assets-old.js')).toBe(PUBLIC_FILE)
    })
})

describe('the production start command', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    const e2eServer = readFileSync(new URL('../e2e/server.ts', import.meta.url), 'utf8')

    it('is our script, not the bare srvx command that sent no cache headers', () => {
        expect(pkg.scripts.start).toBe('node server/start.mjs')
    })

    it('is what the browser tests serve the build with', () => {
        expect(e2eServer).toContain('server/start.mjs')
        expect(e2eServer).not.toMatch(/\bsrvx\b.*\bserve\b/)
    })
})
