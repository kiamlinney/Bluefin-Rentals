import { ArrowLeft } from 'lucide-react'

// The checkout's own header bar. The site Navbar is suppressed on /checkout
// (see src/routes/__root.tsx) so this is the only chrome on the page — the
// point being that once someone is entering card details there is nowhere
// else to click off to. The wordmark is therefore not a link.
//
// No contact link here: the summary's "You're booking with Jed & Nick" line is
// the one place checkout offers it (Liam, 2026-10-28: twice was too much).
//
// What Back does is the page's call (`onBack`): a step back inside checkout
// when there is one, otherwise back to the car.
export function CheckoutHeader({ onBack, backLabel }: { onBack: () => void; backLabel: string }) {
    return (
        <header className="sticky top-0 z-50 h-14 sm:h-16 bg-page border-b border-line">
            <div className="h-full max-w-6xl mx-auto px-4 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
                <button
                    type="button"
                    onClick={onBack}
                    aria-label={backLabel}
                    title={backLabel}
                    className="justify-self-start p-2 -ml-2 rounded-full text-ink hover:bg-subtle transition-colors cursor-pointer"
                >
                    <ArrowLeft size={20} aria-hidden="true" />
                </button>

                <p className="text-xl text-ink whitespace-nowrap">
                    <span className="font-bold">Bluefin</span> Rentals
                </p>
            </div>
        </header>
    )
}
