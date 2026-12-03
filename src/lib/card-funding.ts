// Credit cards only (owners, 2026-12-03): no debit or prepaid cards, for the
// trip or the security hold. A hold on a debit card locks up the guest's own
// cash, and a charge after the trip (damage, tolls) is far likelier to fail
// on one. See ImportantFiles/payments-overview.md.
//
// Pure and isomorphic: the card forms and the server read the same rule.

/** What every card form refuses (Stripe's `disallowedCardFundingTypes`). */
export const REFUSED_CARD_FUNDING = ['debit', 'prepaid'] as const

/**
 * Whether a card may be a trip's card on file. Stripe's `card.funding` is
 * credit, debit, prepaid or unknown; only credit passes. The card form lets
 * an unknown card through, so this is the rule that decides.
 */
export function isCreditCard(funding: string | null | undefined): boolean {
    return funding === 'credit'
}

export const CREDIT_CARDS_ONLY_MESSAGE = 'We take credit cards only. Debit and prepaid cards can’t be used.'
