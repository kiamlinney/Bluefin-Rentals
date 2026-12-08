import { useEffect, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ExternalLink, IdCard, ScanFace } from 'lucide-react'
import { createIdentitySession, finalizeIdentitySession, getProfile } from '@/lib/db'
import { CONTACT_PHONE } from '@/lib/business'
import { cn } from '@/lib/utils.ts'
import { FieldAlert } from '@/components/FieldAlert.tsx'
import { stepButtonClass } from './field-styles'
import { Busy } from '@/components/Spinner'

// Used by checkout and by the driver invite page (/drivers/$token), which is
// why it takes the path to come back to rather than building a checkout URL.
export function IdentityStep({
    returnPath,
    onComplete,
    description = 'Required once, and every future booking reuses it. Stripe Identity checks it for us.',
}: {
    /** Where Stripe sends the guest back to, with its query string, e.g. "/checkout/5?startDate=…". */
    returnPath: string
    onComplete: () => void
    description?: string
}) {
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [polling, setPolling] = useState(false)

    const handleStartVerification = async () => {
        setLoading(true)
        setError(null)
        try {
            // verificationReturn=true signals to the useEffect below that we've
            // come back from Stripe and should begin polling for the result.
            const url = new URL(returnPath, window.location.origin)
            url.searchParams.set('verificationReturn', 'true')
            const returnUrl = url.toString()

            const result = await createIdentitySession({ data: { returnUrl } })

            // Guard the url before using it. Using `url!` would navigate to the
            // literal string "null" when Stripe returns a session without one,
            // showing a broken page with no error. Throwing surfaces a real
            // message in the catch block instead.
            if (!result.url) throw new Error('Verification session URL was not returned')
            window.location.href = result.url
        } catch (e: unknown) {
            setError(e instanceof Error ? e.message : 'Failed to start verification')
            setLoading(false)
        }
    }

    useEffect(() => {
        const params = new URLSearchParams(window.location.search)
        if (params.get('verificationReturn') !== 'true') return

        let canceled = false
        // intervalId is declared in the outer scope so the cleanup below can
        // reach the actual timer handle. Storing it inside the async function
        // would put it out of the cleanup's reach entirely.
        let intervalId: ReturnType<typeof setInterval> | null = null

        const run = async () => {
            setError(null)
            setPolling(true)

            try {
                const profile = await getProfile()

                // Fast path: webhook already confirmed verification
                if (profile?.identity_verified) {
                    if (!canceled) {
                        setPolling(false)
                        onComplete()
                    }
                    return
                }

                const sessionId = profile?.stripe_identity_session_id
                if (!sessionId) throw new Error('Verification session not found. Please try again.')

                let attempts = 0
                const maxAttempts = 20 // 40 seconds at 2s intervals

                intervalId = setInterval(async () => {
                    if (canceled) {
                        if (intervalId) clearInterval(intervalId)
                        return
                    }
                    attempts++

                    try {
                        const res = await finalizeIdentitySession({ data: { sessionId } })
                        if ((res as { verified?: boolean })?.verified) {
                            if (intervalId) clearInterval(intervalId)
                            if (!canceled) {
                                setPolling(false)
                                onComplete()
                            }
                        } else if (attempts >= maxAttempts) {
                            if (intervalId) clearInterval(intervalId)
                            if (!canceled) {
                                setPolling(false)
                                setError(`Verification is taking longer than expected. Refresh this page in a minute, or text us at ${CONTACT_PHONE}.`)
                            }
                        }
                    } catch (e: unknown) {
                        // Never swallow these — an empty catch here is what made
                        // a failed finalize look like an indefinite wait.
                        if (intervalId) clearInterval(intervalId)
                        if (!canceled) {
                            setPolling(false)
                            setError(e instanceof Error ? e.message : 'Verification check failed. Please try again.')
                        }
                    }
                }, 2000)

            } catch (e: unknown) {
                if (!canceled) {
                    setPolling(false)
                    setError(e instanceof Error ? e.message : 'An error occurred during verification')
                }
            }
        }

        void run()

        return () => {
            // Both matter: the flag stops in-flight callbacks from calling
            // setState after unmount, the clearInterval stops the timer itself.
            canceled = true
            if (intervalId) clearInterval(intervalId)
        }
    }, [])

    if (polling) {
        return (
            <div role="status" className="bg-surface border border-line rounded-2xl p-8 text-center">
                <p className="text-ink font-semibold">Confirming your verification…</p>
                <p className="text-muted text-sm mt-2">This usually takes a few seconds.</p>
            </div>
        )
    }

    return (
        <div>
            <h2 className="text-2xl font-bold text-ink">Verify your identity</h2>
            <p className="text-muted text-sm mt-1 mb-6">{description}</p>

            {/* What to have ready, not numbered: the checkout's own 1-2-3 sits
                right above this. */}
            <ul className="bg-surface border border-line rounded-2xl divide-y divide-line">
                <li className="flex items-start gap-3 p-4">
                    <IdCard size={18} aria-hidden="true" className="text-muted flex-shrink-0 mt-0.5" />
                    <div>
                        <p className="text-sm font-medium text-ink">Your driver's license</p>
                        {/* IDENTITY_DOCUMENT_TYPES in db.ts: licences only. */}
                        <p className="text-sm text-muted mt-0.5">A passport or state ID won't work.</p>
                    </div>
                </li>
                <li className="flex items-start gap-3 p-4">
                    <ScanFace size={18} aria-hidden="true" className="text-muted flex-shrink-0 mt-0.5" />
                    <div>
                        <p className="text-sm font-medium text-ink">A quick selfie</p>
                        <p className="text-sm text-muted mt-0.5">Matched against the photo on your license.</p>
                    </div>
                </li>
                <li className="flex items-start gap-3 p-4">
                    <ExternalLink size={18} aria-hidden="true" className="text-muted flex-shrink-0 mt-0.5" />
                    <div>
                        <p className="text-sm font-medium text-ink">On Stripe's secure page</p>
                        <p className="text-sm text-muted mt-0.5">You'll come straight back here afterwards.</p>
                    </div>
                </li>
            </ul>

            {/* The notice for what verifying collects and keeps, given before
                the guest starts. DRAFT wording, pending legal review with the
                privacy policy (ImportantFiles/policy-review.md, LR-BIOMETRIC). */}
            <p className="text-muted text-xs mt-4 max-w-prose">
                Stripe takes the photos and compares your selfie with the photo on your license.
                Stripe keeps the images; we keep your name, date of birth, license number and its
                dates, to confirm you can rent and to prevent fraud. Details in our{' '}
                <Link to="/policies/privacy" target="_blank" rel="noopener noreferrer" className="underline text-ink hover:text-muted">
                    privacy policy
                </Link>.
            </p>

            {error && <FieldAlert className="mt-5">{error}</FieldAlert>}

            <button onClick={handleStartVerification} disabled={loading} className={cn(stepButtonClass, 'mt-6')}>
                <Busy on={loading}>{loading ? 'Opening Stripe…' : 'Verify my license'}</Busy>
            </button>
        </div>
    )
}