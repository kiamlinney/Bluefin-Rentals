import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// A button that waits shows a spinner as well as its "Saving…" label, and stays
// disabled until the page shows the result (Liam, 2026-12-07, iPhone Test 28:
// "lack of user feedback seems to be a pattern throughout"). The spinner is
// `Busy` or `Spinner` from src/components/Spinner.tsx. This catches a file that
// grows a "…ing…" label without either; it can't see which button the spinner
// is in, so the checklist in Test 28 still looks.

const SRC = new URL('../src', import.meta.url).pathname

function tsxFiles(dir: string): string[] {
    return readdirSync(dir).flatMap(name => {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) return tsxFiles(path)
        return name.endsWith('.tsx') ? [path] : []
    })
}

// "Saving…", 'Placing the hold…', "Logging out..." as a ternary's busy branch.
const BUSY_LABEL = /\?\s*['"`][A-Z][^'"`\n]*ing\b[^'"`\n]*(…|\.\.\.)['"`]/

describe('busy buttons', () => {
    it('every busy label comes with a spinner', () => {
        const offenders = tsxFiles(SRC).filter(f => {
            const source = readFileSync(f, 'utf8')
                .split('\n')
                .filter(line => !line.trim().startsWith('//'))
                .join('\n')
            return BUSY_LABEL.test(source) && !/\b(Busy|Spinner)\b/.test(source)
        })
        expect(offenders.map(f => f.slice(SRC.length + 1))).toEqual([])
    })

    it('labels use the ellipsis character, not three dots', () => {
        const offenders = tsxFiles(SRC).filter(f =>
            /\?\s*['"`][A-Z][^'"`\n]*\.\.\.['"`]/.test(readFileSync(f, 'utf8')),
        )
        expect(offenders.map(f => f.slice(SRC.length + 1))).toEqual([])
    })
})
