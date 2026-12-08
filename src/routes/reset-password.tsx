import { createFileRoute, Link, useNavigate, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { z } from 'zod'
import { resetPassword } from '@/lib/auth'
import { PASSWORD_HINT, RESET_LINK_INVALID, safeRedirectPath } from '@/lib/auth-messages'
import { FieldAlert } from '@/components/FieldAlert'
import { fieldHelpClass, fieldInputClass, fieldLabelClass, stepButtonClass } from '@/components/checkout/field-styles'
import { cn } from '@/lib/utils'
import { Busy } from '@/components/Spinner'

// Where the "Reset your Bluefin password" email lands (password-reset.server.ts).
// The token is spent only when the new password is submitted, so opening the
// link, or a mail scanner fetching it, uses nothing up.
const resetSearchSchema = z.object({
    token: z.string().optional().catch(undefined),
    next: z.string().optional().catch(undefined),
})

export const Route = createFileRoute('/reset-password')({
    validateSearch: resetSearchSchema,
    head: () => ({ meta: [{ title: 'Choose a new password | Bluefin Rentals' }, { name: 'robots', content: 'noindex' }] }),
    component: ResetPasswordPage,
})

function ResetPasswordPage() {
    const { token, next } = Route.useSearch()
    const router = useRouter()
    const navigate = useNavigate()
    const [password, setPassword] = useState('')
    const [status, setStatus] = useState<'idle' | 'saving' | 'done' | 'error'>('idle')
    const [error, setError] = useState('')

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!token) return
        setStatus('saving')
        setError('')
        try {
            await resetPassword({ data: { token, password } })
            setStatus('done')
            await router.invalidate()
            // Back to the checkout they were on, if the link carried one.
            void navigate({ to: (safeRedirectPath(next) ?? '/trips') as any })
        } catch (err: unknown) {
            setStatus('error')
            setError(err instanceof Error ? err.message : RESET_LINK_INVALID)
        }
    }

    return (
        <div className="max-w-md mx-auto px-4 py-12">
            <div className="bg-surface border border-line rounded-2xl p-5 sm:p-6">
                <h1 className="text-lg font-bold text-ink">Choose a new password</h1>
                {!token ? (
                    <>
                        <p className="mt-2 text-sm text-muted">{RESET_LINK_INVALID}</p>
                        <Link to="/login" className="mt-4 inline-block text-sm text-ink underline underline-offset-2">
                            Go to log in
                        </Link>
                    </>
                ) : status === 'done' ? (
                    <p role="status" className="mt-2 text-sm text-muted">Your password is changed and you're logged in. One moment…</p>
                ) : (
                    <form onSubmit={handleSubmit} className="mt-4 grid gap-4">
                        <div>
                            <label htmlFor="new-password" className={fieldLabelClass}>New password</label>
                            <input
                                id="new-password"
                                type="password"
                                autoComplete="new-password"
                                required
                                aria-describedby="new-password-hint"
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                className={fieldInputClass(status === 'error')}
                            />
                            <p id="new-password-hint" className={fieldHelpClass}>{PASSWORD_HINT}</p>
                        </div>
                        {status === 'error' && (
                            <FieldAlert>
                                {error}{' '}
                                {error === RESET_LINK_INVALID && (
                                    <Link to="/login" className="font-semibold underline underline-offset-2">Ask for a new link</Link>
                                )}
                            </FieldAlert>
                        )}
                        <button type="submit" disabled={status === 'saving'} className={cn(stepButtonClass, 'mt-1')}>
                            <Busy on={status === 'saving'}>{status === 'saving' ? 'Saving…' : 'Save new password'}</Busy>
                        </button>
                    </form>
                )}
            </div>
        </div>
    )
}
