// No `tabular-nums` on anything a guest sees. Mona Sans's tabular figures carry a
// slashed zero that no font feature turns off, so "$180.00" reads like code
// (DESIGN.md, "The Proportional Figures Rule"). The guest pages were cleared in
// October, and it crept back into five of them; found on the receipt, 2026-12-11.
// The owners' pages (src/components/admin, src/routes/admin) may keep it.

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = new URL('..', import.meta.url).pathname
const OWNERS_ONLY = ['src/components/admin/', 'src/routes/admin/', 'src/routes/admin.tsx']

function files(dir: string): string[] {
    return readdirSync(dir).flatMap(name => {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) return files(path)
        return /\.tsx$/.test(name) ? [path] : []
    })
}

describe('proportional figures', () => {
    it('keeps tabular-nums off every page a guest sees', () => {
        const offenders = files(join(ROOT, 'src'))
            .map(path => relative(ROOT, path))
            .filter(path => !OWNERS_ONLY.some(prefix => path.startsWith(prefix)))
            .flatMap(path =>
                readFileSync(join(ROOT, path), 'utf8')
                    .split('\n')
                    // A comment may name the class to explain why it's absent.
                    .flatMap((line, i) =>
                        /tabular-nums/.test(line) && !/^\s*(\/\/|\*|\{\/\*)/.test(line)
                            ? [`${path}:${i + 1}: ${line.trim()}`]
                            : [],
                    ),
            )
        expect(offenders).toEqual([])
    })
})
