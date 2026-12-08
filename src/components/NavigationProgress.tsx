import { useEffect, useState } from 'react'
import { useRouterState } from '@tanstack/react-router'

// A thin bar along the very top edge while the next page loads (Liam,
// 2026-12-07: tapping a link and seeing nothing happen for a second looked
// broken). It sits over the page (fixed, pointer-events off), so nothing moves.
//
// Only for going to another page: a refresh of the same page (Approve, Save…)
// keeps its spinner in the pressed button instead, so `invalidate()` doesn't
// set it off. It waits SHOW_AFTER_MS first, so a page that loads at once never
// flashes it. With reduced motion it is a still bar, not a growing one.

const SHOW_AFTER_MS = 150
const FINISH_MS = 250

type Phase = 'idle' | 'loading' | 'finishing'

export function NavigationProgress() {
    const changingPage = useRouterState({
        select: s => s.isLoading && s.location.href !== s.resolvedLocation?.href,
    })
    const [phase, setPhase] = useState<Phase>('idle')

    useEffect(() => {
        if (changingPage) {
            const timer = setTimeout(() => setPhase('loading'), SHOW_AFTER_MS)
            return () => clearTimeout(timer)
        }
        // Done: run to the end and fade, if it was showing at all.
        setPhase(p => (p === 'loading' ? 'finishing' : 'idle'))
    }, [changingPage])

    useEffect(() => {
        if (phase !== 'finishing') return
        const timer = setTimeout(() => setPhase('idle'), FINISH_MS)
        return () => clearTimeout(timer)
    }, [phase])

    if (phase === 'idle') return null
    return (
        <div aria-hidden="true" className="pointer-events-none fixed inset-x-0 top-0 z-[400] h-[3px]">
            <div
                className={
                    phase === 'loading'
                        ? 'h-full origin-left bg-brand motion-safe:animate-[nav-progress_8s_cubic-bezier(0.1,0.7,0.2,1)_forwards]'
                        : 'h-full bg-brand opacity-0 transition-opacity duration-200'
                }
            />
        </div>
    )
}
