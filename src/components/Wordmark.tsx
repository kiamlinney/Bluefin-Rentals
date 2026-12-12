// The Bluefin logos, drawn in currentColor so they take the colour of the text around
// them: off-black on the solid navbar, white over the homepage video.
//
// Inline rather than an <img>, so they render with the page (no pop-in) and can follow
// currentColor. The shapes live in `src/lib/logo-paths.ts`, which the rental agreement
// PDF draws from too. Size them by height; the width follows.
import { FULL_LOGO, SCRIPT_LOGO, TEXT_LOGO, type LogoPaths } from '@/lib/logo-paths'

function Logo({ logo, label, className }: { logo: LogoPaths; label: string; className?: string }) {
    return (
        <svg
            viewBox={`0 0 ${logo.width} ${logo.height}`}
            fill="currentColor"
            role="img"
            aria-label={label}
            className={className}
        >
            {logo.paths.map((d, i) => <path key={i} d={d} />)}
        </svg>
    )
}

/** The script "Bluefin" with RENTALS at its bottom right ("Text Only"). About 3.08 times as wide as tall. */
export function Wordmark({ className }: { className?: string }) {
    return <Logo logo={TEXT_LOGO} label="Bluefin Rentals" className={className} />
}

/** The script "Bluefin" on its own ("Script Only"), for tight spots. About 3.08 times as wide as tall. */
export function ScriptWordmark({ className, label = 'Bluefin' }: { className?: string; label?: string }) {
    return <Logo logo={SCRIPT_LOGO} label={label} className={className} />
}

/** The car above the script ("Full Logo"). About 1.44 times as wide as tall. */
export function FullLogo({ className }: { className?: string }) {
    return <Logo logo={FULL_LOGO} label="Bluefin Rentals" className={className} />
}
