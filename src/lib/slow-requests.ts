// The slow-request log: one line in the server's log (Railway's, on the live
// site) for any server function that takes a second or more, naming it. It
// runs around every server function (src/start.ts), so a page that feels slow
// can be traced to the request that made it slow, instead of guessed at.
//
// Search Railway's logs for "[slow request]". A normal request answers in well
// under 300ms; one that shows up here often is worth a look.

export const SLOW_REQUEST_MS = 1000

export async function timed<T>(
    fn: { name: string; filename: string },
    run: () => Promise<T>,
    log: (line: string) => void = console.warn,
    now: () => number = () => performance.now(),
): Promise<T> {
    const started = now()
    try {
        return await run()
    } finally {
        const ms = Math.round(now() - started)
        if (ms >= SLOW_REQUEST_MS) log(`[slow request] ${fn.name} (${fn.filename}) took ${ms}ms`)
    }
}
