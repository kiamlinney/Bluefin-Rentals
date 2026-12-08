import type { ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils.ts'

// A drawn spinner that sits inline with a button's label: checkout's Book
// button first (2026-10-28), every button that waits since 2026-12-07.
// Loading is shown inside the control that's waiting, never as a line that
// appears, pushes content down and goes away, and never on the cursor.
// Still when the guest prefers reduced motion; the label carries the meaning.
/**
 * A button's label with the spinner beside it while `on`. Every button that
 * waits on the server wraps its label in this (Liam, 2026-12-07: "lack of
 * user feedback seems to be a pattern throughout"). It's an inline-flex span,
 * so the button's own layout doesn't change. Keep the button disabled while
 * `on`, and turn it off only once the page shows the result (after
 * `await router.invalidate()`, which waits: src/router.tsx).
 */
export function Busy({ on, children, size = 16 }: { on: boolean; children: ReactNode; size?: number }) {
    return (
        <span className="inline-flex items-center justify-center gap-2">
            {on && <Spinner size={size} />}
            {children}
        </span>
    )
}

export function Spinner({ size = 16, className }: { size?: number; className?: string }) {
    return (
        <Loader2
            size={size}
            aria-hidden="true"
            className={cn('inline-block shrink-0 animate-spin motion-reduce:animate-none', className)}
        />
    )
}
