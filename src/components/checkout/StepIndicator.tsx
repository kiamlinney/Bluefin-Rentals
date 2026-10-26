import { Check } from 'lucide-react'
import type { Step } from '@/lib/checkout-search.ts'
import { cn } from '@/lib/utils.ts'

const STEPS: { id: Step; label: string }[] = [
    { id: 'driver-info', label: 'Your info' },
    { id: 'identity', label: 'Verify ID' },
    { id: 'payment', label: 'Payment' },
]

export function StepIndicator({ current }: { current: Step }) {
    const currentIndex = STEPS.findIndex(s => s.id === current)

    return (
        // Pinned beneath the CheckoutHeader from `lg` up, so the customer can
        // always see which of the three steps they're on. Not on phones, where
        // a second sticky bar took a fifth of a 664px screen. Opaque, with a
        // negative inline margin, so the form passes behind it edge to edge.
        <ol
            aria-label="Checkout steps"
            className="lg:sticky lg:top-16 z-30 bg-page -mx-4 px-4 py-3 sm:py-4 mb-4 flex items-center gap-2"
        >
            {STEPS.map((step, i) => {
                const isActive = i === currentIndex
                const isCompleted = i < currentIndex

                return (
                    <li
                        key={step.id}
                        aria-current={isActive ? 'step' : undefined}
                        className="flex items-center gap-2"
                    >
                        <span
                            className={cn(
                                'w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold transition-colors',
                                isActive
                                    ? 'bg-brand text-on-brand'
                                    : isCompleted
                                        ? 'bg-pine-50 text-pine-700'
                                        : 'bg-subtle text-muted',
                            )}
                        >
                            {isCompleted ? <Check size={14} strokeWidth={3} aria-label="Done" /> : i + 1}
                        </span>
                        {/* The current step's name shows on phones too; the
                            others' from `sm` up, where there's room. */}
                        <span
                            className={cn(
                                'text-sm',
                                isActive ? 'font-semibold text-ink' : 'hidden sm:block text-muted',
                            )}
                        >
                            {step.label}
                        </span>
                        {i < STEPS.length - 1 && <span aria-hidden="true" className="w-6 sm:w-8 h-px bg-line" />}
                    </li>
                )
            })}
        </ol>
    )
}
