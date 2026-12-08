// `await router.invalidate()` must wait for the fresh data. Every form that
// refreshes and then resets itself (Approve, the checks, removing a driver,
// signing) depends on it: in TanStack's default 'background' mode the await
// returns at once, and the old state showed for a moment before the new one
// (Liam, Test 28, 2026-12-04). One router option decides it.

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('the router', () => {
    it("waits for a refresh's loaders before `invalidate()` resolves", () => {
        const source = readFileSync(new URL('../src/router.tsx', import.meta.url), 'utf8')
        expect(source).toMatch(/defaultStaleReloadMode:\s*'blocking'/)
    })
})
