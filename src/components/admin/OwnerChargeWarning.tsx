import { AlertTriangle } from 'lucide-react'

// The note an owner sees before changing a trip on a guest's behalf (extending
// it, adding extras). Those skip the guest's own confirm step and charge their
// card straight away, so the one thing to check is that the guest agreed.

export function OwnerChargeWarning({ guestName, amount }: { guestName: string; amount: number | null }) {
    return (
        <div className="flex gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3">
            <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-700" aria-hidden />
            <p className="text-sm text-ink">
                This charges {guestName}'s card on file
                {amount !== null && amount > 0 ? <> <span className="font-semibold">${amount.toFixed(2)}</span></> : null}{' '}
                straight away, without asking them on the site. Only do it once they've agreed, by text or call.
            </p>
        </div>
    )
}
