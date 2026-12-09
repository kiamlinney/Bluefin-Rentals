import { useEffect, useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { RefreshCw, X } from 'lucide-react'
import { syncTuroBookings } from '@/lib/db'
import { Busy } from '@/components/Spinner'

// The Turo catch-up. The scheduled sync only looks back a day, so anything Turo
// emailed while it couldn't run (the site down, the domain suspended) is missed
// until someone presses this, which looks back 30 days. Safe to press any time:
// emails already applied are skipped.

type SyncResult = Awaited<ReturnType<typeof syncTuroBookings>>

/** How long a clean sync's result stays on a phone before it goes. */
const RESULT_SHOWN_MS = 5000

export function SyncTuroButton() {
    const router = useRouter()
    const [loading, setLoading] = useState(false)
    const [result, setResult] = useState<SyncResult | null>(null)
    const [error, setError] = useState<string | null>(null)

    async function handleClick() {
        setLoading(true)
        setError(null)
        setResult(null)
        try {
            const outcome = await syncTuroBookings()
            setResult(outcome)
            await router.invalidate()
        } catch (e: unknown) {
            setError(e instanceof Error ? e.message : 'Sync failed. See the server logs.')
        } finally {
            setLoading(false)
        }
    }

    const summary = result && [
        `${result.synced} updated`,
        result.canceled > 0 && `${result.canceled} canceled`,
        result.swapsFlagged > 0 && `${result.swapsFlagged} swap${result.swapsFlagged === 1 ? '' : 's'} to sort out`,
        result.overlapsAlerted > 0 && `${result.overlapsAlerted} new overlap${result.overlapsAlerted === 1 ? '' : 's'}`,
    ].filter(Boolean).join(' · ')

    // On a phone the result is a small card floating under the button, over
    // the grid, so the toolbar row doesn't grow and shift. A plain success
    // fades after a few seconds; errors stay until closed. From md up it's
    // the line under the button, as before.
    const hasProblem = !!error || (result?.errors.length ?? 0) > 0
    const showing = !!(summary || hasProblem)
    useEffect(() => {
        if (!showing || hasProblem || !window.matchMedia('(max-width: 767px)').matches) return
        const t = setTimeout(() => { setResult(null) }, RESULT_SHOWN_MS)
        return () => clearTimeout(t)
    }, [result, showing, hasProblem])

    return (
        <div className="relative flex flex-col items-start gap-1 text-sm">
            <button
                type="button"
                onClick={handleClick}
                disabled={loading}
                aria-label="Sync Turo (last 30 days)"
                title="Sync Turo (last 30 days)"
                // An icon chip on a phone, where the spinning icon is the feedback.
                className="flex items-center gap-2 border border-gray-200 rounded-lg px-2 py-1.5 md:px-4 md:py-2 text-gray-700 hover:bg-gray-50 cursor-pointer disabled:opacity-60 disabled:cursor-wait"
            >
                <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
                <span className="hidden md:inline">
                    <Busy on={loading} size={14}>{loading ? 'Syncing Turo…' : 'Sync Turo (last 30 days)'}</Busy>
                </span>
            </button>
            {showing && (
                <div
                    role="status"
                    className="absolute right-0 top-full mt-2 z-40 w-72 max-w-[calc(100vw-1.5rem)] rounded-lg border border-gray-200 bg-white px-3 py-2.5 shadow-lg flex items-start gap-2 md:static md:mt-0 md:w-auto md:max-w-none md:rounded-none md:border-0 md:bg-transparent md:p-0 md:shadow-none"
                >
                    <div className="min-w-0 flex-1 space-y-1">
                        {summary && <p className="text-green-700">Synced: {summary}.</p>}
                        {result && result.errors.length > 0 && (
                            <details className="text-red-700">
                                <summary className="cursor-pointer">
                                    {result.errors.length} email{result.errors.length === 1 ? '' : 's'} couldn’t be read
                                </summary>
                                <ul className="mt-1 list-disc pl-5 text-xs">
                                    {result.errors.map(e => <li key={e}>{e}</li>)}
                                </ul>
                            </details>
                        )}
                        {error && <p className="text-red-700">{error}</p>}
                    </div>
                    <button
                        type="button"
                        onClick={() => { setResult(null); setError(null) }}
                        aria-label="Dismiss"
                        className="md:hidden -mr-1 p-1 text-gray-400 hover:text-gray-700 cursor-pointer"
                    >
                        <X size={14} />
                    </button>
                </div>
            )}
        </div>
    )
}
