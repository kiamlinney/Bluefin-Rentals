// The radio indicator shared by the checkout page's option groups (booking rate
// and payment mode). Extracted so two groups stacked on the same screen can't
// drift apart visually.
//
// The real <input type="radio"> stays at each call site, kept accessible with
// `sr-only` — this only draws the dot.
export function RadioDot({ checked }: { checked: boolean }) {
    return (
        <span
            aria-hidden="true"
            className={`mt-0.5 w-5 h-5 rounded-full border-2 flex items-center justify-center flex-shrink-0 transition-colors ${
                checked ? 'border-brand' : 'border-ink-400'
            }`}
        >
            {checked && <span className="w-2.5 h-2.5 rounded-full bg-brand" />}
        </span>
    )
}

// One option row in a divided card (the booking rates, the extras). The input
// inside is `sr-only`, so its keyboard focus is drawn on the row: without this
// a keyboard user tabbing through had no visible focus at all, the outline
// landing on a 1px invisible input. Rounded to the card's own corners.
//
// scroll-mt clears checkout's sticky header and step bar (64px + ~60px from
// `lg` up), so a row scrolled into view by tabbing back up to it from the card
// form isn't hidden underneath them.
export const optionRowClass = [
    'flex items-start gap-3 p-4 transition-colors scroll-mt-36',
    'first:rounded-t-2xl last:rounded-b-2xl',
    'has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-ink has-[input:focus-visible]:-outline-offset-2',
].join(' ')
