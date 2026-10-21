import type { ReactNode } from 'react'
import { CircleAlert } from 'lucide-react'
import { cn } from '@/lib/utils.ts'

// An inline problem next to the control it's about: Alert Red on Alert Tint
// with a drawn icon, the same palette as DialogError. Polite, not assertive,
// because it updates as the customer edits and shouldn't interrupt them.
export function FieldAlert({ children, className }: { children: ReactNode; className?: string }) {
    return (
        <div
            aria-live="polite"
            className={cn(
                'flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800',
                className,
            )}
        >
            <CircleAlert size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-red-700" />
            <span>{children}</span>
        </div>
    )
}
