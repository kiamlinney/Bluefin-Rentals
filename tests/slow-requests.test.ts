import { describe, expect, it } from 'vitest'
import { SLOW_REQUEST_MS, timed } from '../src/lib/slow-requests'

const fn = { name: 'getTripPayments', filename: 'src/lib/payments.ts' }

/** A clock that reads `start`, then `start + ms`. */
const clock = (ms: number) => {
    const times = [1000, 1000 + ms]
    return () => times.shift()!
}

describe('the slow-request log', () => {
    it('names a server function that took a second or more', async () => {
        const lines: string[] = []
        await timed(fn, async () => 'ok', l => lines.push(l), clock(SLOW_REQUEST_MS + 840))
        expect(lines).toEqual(['[slow request] getTripPayments (src/lib/payments.ts) took 1840ms'])
    })

    it('says nothing about a quick one', async () => {
        const lines: string[] = []
        await timed(fn, async () => 'ok', l => lines.push(l), clock(SLOW_REQUEST_MS - 1))
        expect(lines).toEqual([])
    })

    it('passes the answer through, and logs a slow one that failed too', async () => {
        const lines: string[] = []
        expect(await timed(fn, async () => 42, () => {}, clock(5))).toBe(42)
        await expect(timed(fn, async () => { throw new Error('Not authorized') }, l => lines.push(l), clock(2000)))
            .rejects.toThrow('Not authorized')
        expect(lines).toHaveLength(1)
    })
})
