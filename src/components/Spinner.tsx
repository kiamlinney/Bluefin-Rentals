import { Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils.ts'

// A drawn spinner that sits inline with a button's label. Used only in
// checkout's Book button (Liam, 2026-10-28: the one loading state he wanted).
// Loading is shown inside the control that's waiting, never as a line that
// appears, pushes content down and goes away, and never on the cursor.
// Still when the guest prefers reduced motion; the label carries the meaning.
export function Spinner({ size = 16, className }: { size?: number; className?: string }) {
    return (
        <Loader2
            size={size}
            aria-hidden="true"
            className={cn('inline-block shrink-0 animate-spin motion-reduce:animate-none', className)}
        />
    )
}
