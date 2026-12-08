import { useState } from 'react'
import { addTripExtrasForGuest } from '@/lib/db'
import { checkoutOnlyExtraIds, resolveExtras } from '@/lib/extras'
import { calculateTax, type TaxContext } from '@/lib/tax'
import { roundMoney } from '@/lib/money'
import { ExtrasSection } from '@/components/checkout/ExtrasSection'
import { DialogError, ModalShell, Money, primaryButtonClass, secondaryButtonClass } from '@/components/trip/ModalShell'
import { OwnerChargeWarning } from './OwnerChargeWarning'
import { Busy } from '@/components/Spinner'

// An owner adding extras for a guest who asked by text or call. Unlike the
// guest's own request page there's no hold and nothing to approve: each extra
// goes on the trip and is charged to the card on file when this is confirmed.
// Unlimited mileage stays checkout-only (addTripExtrasForGuest refuses it too).

export function AddExtrasModal({
    bookingId,
    guestName,
    ownedExtraIds,
    billableDays,
    taxContext,
    onClose,
    onDone,
}: {
    bookingId: string
    guestName: string
    /** What the trip already has or has asked for. */
    ownedExtraIds: string[]
    billableDays: number
    taxContext: TaxContext
    onClose: () => void
    /** Awaited: the button keeps spinning until the page has refreshed. */
    onDone: (message: string) => void | Promise<unknown>
}) {
    const [selected, setSelected] = useState<string[]>([])
    const [working, setWorking] = useState(false)
    const [error, setError] = useState<string | null>(null)

    // Each extra is its own charge, taxed on its own, exactly as the server
    // charges them, so the total in the warning is what the card sees.
    const { items } = resolveExtras(selected, billableDays)
    const total = roundMoney(items.reduce(
        (sum, item) => sum + item.amount + calculateTax([{ taxKey: `extra:${item.id}`, amount: item.amount }], taxContext).total,
        0,
    ))

    const confirm = async () => {
        setWorking(true)
        setError(null)
        try {
            const result = await addTripExtrasForGuest({ data: { bookingId, extraIds: selected } })
            const parts: string[] = []
            if (result.added.length > 0) parts.push(`Added and charged: ${result.added.join(', ')}.`)
            if (result.awaitingPayment.length > 0) {
                parts.push(`${guestName}'s card was declined for ${result.awaitingPayment.join(', ')}. They've been emailed a link to pay.`)
            }
            if (result.errors.length > 0) parts.push(`Not added: ${result.errors.join(' ')}`)
            await onDone(parts.join(' '))
        } catch (e: unknown) {
            setError(e instanceof Error ? e.message : 'Could not add those extras.')
            setWorking(false)
        }
    }

    return (
        <ModalShell
            title={`Add extras for ${guestName}`}
            onClose={onClose}
            busy={working}
            footer={
                <>
                    <button type="button" onClick={onClose} disabled={working} className={secondaryButtonClass}>
                        Cancel
                    </button>
                    <button
                        type="button"
                        onClick={confirm}
                        disabled={working || items.length === 0}
                        className={primaryButtonClass}
                    >
                        <Busy on={working}>{working ? 'Working…' : items.length === 0 ? 'Add extras' : `Add · charge $${total.toFixed(2)}`}</Busy>
                    </button>
                </>
            }
        >
            <ExtrasSection
                value={selected}
                onChange={setSelected}
                billableDays={billableDays}
                disabled={working}
                heading="Extras"
                subheading="Added to the trip straight away. No request for them to approve."
                exclude={[...ownedExtraIds, ...checkoutOnlyExtraIds()]}
                emptyMessage="This trip already has every extra that can be added after booking."
            />

            {items.length > 0 && (
                <div className="flex justify-between text-sm font-bold text-ink">
                    <span>Total with tax</span>
                    <Money amount={total} />
                </div>
            )}

            <OwnerChargeWarning guestName={guestName} amount={items.length > 0 ? total : null} />

            <DialogError message={error} />
        </ModalShell>
    )
}
