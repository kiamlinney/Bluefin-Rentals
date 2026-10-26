import { cn } from '@/lib/utils.ts'

// The form field look shared by checkout's steps, the date-of-birth picker and
// the sign-in forms (DESIGN.md, "Inputs / Fields"): 16px text on phones so iOS
// doesn't zoom into the field, 14px from `sm` up, Moss Muted placeholders
// (Lichen failed contrast), a 1px Deep Pine ring on focus, and an Alert Red
// border when the field has an error.

export const fieldLabelClass = 'block text-sm font-medium text-ink mb-1.5'

export const fieldHelpClass = 'text-xs text-muted mt-1.5'

export function fieldInputClass(hasError = false): string {
    return cn(
        'w-full h-11 bg-surface border rounded-md px-3 text-base sm:text-sm text-ink',
        'placeholder:text-muted transition-colors',
        'focus:outline-none focus:ring-1',
        hasError
            ? 'border-red-700 focus:border-red-700 focus:ring-red-700'
            : 'border-line hover:border-ink-400 focus:border-brand focus:ring-brand',
    )
}

// The step's main action: the car page's Book block (Deep Pine, rounded 10px,
// full width), one per view.
export const stepButtonClass = cn(
    'w-full rounded-lg bg-brand py-3.5 text-base font-semibold text-on-brand transition-colors',
    'hover:bg-pine-800 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer',
)
