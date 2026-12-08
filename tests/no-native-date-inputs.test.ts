import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// Every date on the site is picked on the one calendar (src/components/
// DatePicker.tsx, on TripCalendar). Liam, 2026-12-04: "there shouldn't be
// anywhere that doesn't use it for any date picking". The browser's own date
// field looks different on every phone, so it isn't allowed back in.

const SRC = new URL('../src', import.meta.url).pathname

function tsxFiles(dir: string): string[] {
    return readdirSync(dir).flatMap(name => {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) return tsxFiles(path)
        return name.endsWith('.tsx') ? [path] : []
    })
}

describe('date fields', () => {
    it('never use the browser date input', () => {
        const offenders = tsxFiles(SRC).filter(f =>
            /type=["'{]`?(date|datetime-local|month|week)["'}`]/.test(readFileSync(f, 'utf8')),
        )
        expect(offenders.map(f => f.slice(SRC.length + 1))).toEqual([])
    })
})
