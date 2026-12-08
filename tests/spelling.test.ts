// One spelling of "canceled" across the site (Liam, 2026-12-08: "default to
// canceled everywhere, there should not be two"). The pages, emails and the
// booking status all said "canceled" and "cancelled" side by side, sometimes
// on one screen ("Cancelled trip" over a "CANCELED" badge). American spelling,
// matching the status value `canceled` and Stripe's. "Cancellation" is spelled
// the same both ways and isn't affected.
//
// The one exception is Turo's own email identifiers, which the sync matches
// letter for letter (src/lib/turo-email.ts).

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = new URL('..', import.meta.url).pathname
const EXEMPT = new Set(['src/lib/turo-email.ts'])

function files(dir: string): string[] {
    return readdirSync(dir).flatMap(name => {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) return files(path)
        return /\.(ts|tsx)$/.test(name) ? [path] : []
    })
}

describe('spelling', () => {
    it('says "canceled" and "canceling", never "cancelled" or "cancelling", in src', () => {
        const offenders = files(join(ROOT, 'src'))
            .map(path => relative(ROOT, path))
            .filter(path => !EXEMPT.has(path))
            .flatMap(path =>
                readFileSync(join(ROOT, path), 'utf8')
                    .split('\n')
                    .flatMap((line, i) => (/cancell(ed|ing)/i.test(line) ? [`${path}:${i + 1}: ${line.trim()}`] : [])),
            )
        expect(offenders).toEqual([])
    })
})
