import { useId, useRef, useState } from 'react'
import { Link, useLocation, useRouter } from '@tanstack/react-router'
import { FileText } from 'lucide-react'
import {
    createInsuranceUploadUrls,
    insuranceSubmissionProblem,
    MAX_INSURANCE_FILES,
    previewRentalAgreement,
    reuseInsurance,
    signRentalAgreement,
    submitInsurance,
    type TripRequirementsView,
} from '@/lib/trip-documents'
import { prepareDocument, uploadDocument } from '@/lib/insurance-upload'
import { SIGNING_CONSENT } from '@/lib/rental-agreement'
import { formatBusinessDate, formatBusinessDateTime } from '@/lib/dates'
import { CONTACT_PHONE, CONTACT_SMS_HREF } from '@/lib/business'
import { FieldAlert } from '@/components/FieldAlert'
import { Spinner } from '@/components/Spinner'
import { fieldHelpClass, fieldInputClass, fieldLabelClass, stepButtonClass } from '@/components/checkout/field-styles'
import { SignaturePad } from './SignaturePad'
import { TripSection, TripSectionText } from './TripSection'

// The renter's step after booking: proof of insurance, then the filled-in
// rental agreement to sign (trip-requirements.ts). This card sits at the top of
// the trip page only while something is left to do (send, sign, or our check).
// Once the trip is ready it gives way to TripInsuranceSummary, a section in the
// page's list (Liam, 2026-12-08: the verified card stayed on top all trip long,
// above the lockbox code).

/** Whether the step card belongs at the top of the trip page. */
export function requirementsCardShown(view: TripRequirementsView): boolean {
    return view.readiness === 'needs-insurance' || view.readiness === 'needs-signature' || view.readiness === 'verifying'
}

/** The finished step, as a section in the trip page's list: the policy and the signed agreement. */
export function TripInsuranceSummary({ view }: { view: TripRequirementsView }) {
    const verified = view.insurance?.status === 'verified' ? view.insurance : null
    const agreement = view.agreements.at(-1) ?? null
    if (!verified && !agreement?.url) return null
    return (
        <TripSection title="Insurance & agreement" id="insurance">
            {verified && (
                <TripSectionText>Verified. {verified.company}, policy ending {verified.policyLast4}.</TripSectionText>
            )}
            {agreement?.url && (
                <a href={agreement.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-sm font-semibold text-pine-500 hover:underline">
                    <FileText size={16} aria-hidden="true" /> Your rental agreement (PDF)
                </a>
            )}
        </TripSection>
    )
}

export function TripRequirementsGuest({ bookingId, view }: { bookingId: string; view: TripRequirementsView }) {
    const r = view.readiness
    if (!requirementsCardShown(view)) return null

    const deadline = formatBusinessDateTime(view.deadline, { month: 'short', day: 'numeric', weekday: 'short' })
    // The trip's one agreement, current version: every signature on it.
    const signed = view.agreements.at(-1) ?? null

    return (
        <section
            id="insurance"
            className={`scroll-mt-20 rounded-2xl border p-5 sm:p-6 space-y-5 ${r === 'needs-insurance' || r === 'needs-signature' ? 'border-ink bg-surface' : 'border-line bg-surface'}`}
        >
            {r === 'needs-insurance' || r === 'needs-signature' ? (
                <header className="space-y-1.5">
                    <h2 className="text-xl font-bold text-ink">
                        {view.overdue ? 'Your trip needs your insurance now' : 'One step left'}
                    </h2>
                    <p className="text-ink">
                        {r === 'needs-insurance'
                            ? <>Add proof of your auto insurance and sign your rental agreement by <strong>{deadline}</strong>.</>
                            : <>Sign your rental agreement by <strong>{deadline}</strong>.</>}{' '}
                        We check every renter's insurance ourselves and send your lockbox code once we have.
                    </p>
                    <p className="text-sm text-muted">
                        If it isn't done by then, or we can't verify your insurance, we cancel the trip under our cancellation policy.
                    </p>
                </header>
            ) : (
                <header className="space-y-1.5">
                    <h2 className="text-xl font-bold text-ink">We're verifying your insurance</h2>
                    <p className="text-ink">
                        Your rental agreement is signed. We'll check your insurance and email you, with your lockbox code,
                        once we have. This is usually within a few hours during the day.
                    </p>
                </header>
            )}

            {view.insurance?.status === 'rejected' && r === 'needs-insurance' && (
                <FieldAlert>
                    We couldn't verify the insurance you added: {view.insurance.rejectionReason}. Please add it again.
                </FieldAlert>
            )}

            {r === 'needs-insurance' && (
                view.isRenter
                    ? <InsuranceStep bookingId={bookingId} reusable={view.reusable} />
                    : <p className="text-sm text-muted">The renter adds their insurance from their trip page.</p>
            )}

            {r === 'needs-signature' && view.insurance && (
                view.isRenter
                    ? <AgreementStep bookingId={bookingId} view={view} />
                    : <p className="text-sm text-muted">Waiting on the renter's signature.</p>
            )}

            {r === 'verifying' && (
                <div className="space-y-2 text-sm">
                    {view.insurance && (
                        <p className="text-muted">
                            {view.insurance.company}, policy ending {view.insurance.policyLast4}
                        </p>
                    )}
                    {signed?.url && (
                        <a href={signed.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-semibold text-pine-500 hover:underline">
                            <FileText size={16} aria-hidden="true" /> Your rental agreement (PDF)
                        </a>
                    )}
                </div>
            )}
        </section>
    )
}

// ── Insurance ───────────────────────────────────────────────────────────────

function InsuranceStep({ bookingId, reusable }: { bookingId: string; reusable: TripRequirementsView['reusable'] }) {
    const router = useRouter()
    const ids = useId()
    const [proofKind, setProofKind] = useState<'declarations' | 'card'>('declarations')
    const [files, setFiles] = useState<File[]>([])
    const [company, setCompany] = useState('')
    const [policyNumber, setPolicyNumber] = useState('')
    const [contactName, setContactName] = useState('')
    const [contactPhone, setContactPhone] = useState('')
    // Pressing Continue is the authorization to contact the insurer, stated
    // beside the button (it was a separate tick until 2026-12-04).
    const authorized = true
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const [showForm, setShowForm] = useState(!reusable)

    const reuse = async () => {
        if (!reusable) return
        setBusy(true)
        setError(null)
        try {
            await reuseInsurance({ data: { bookingId, insuranceId: reusable.id } })
            await router.invalidate()
        } catch (err: any) {
            setError(err?.message ?? 'Something went wrong.')
        } finally {
            setBusy(false)
        }
    }

    const submit = async (e: React.FormEvent) => {
        e.preventDefault()
        const problem = insuranceSubmissionProblem({
            company, policyNumber, contactName, contactPhone, proofKind, authorized, fileCount: files.length,
        })
        if (problem) return setError(problem)
        setBusy(true)
        setError(null)
        try {
            const prepared = await Promise.all(files.map(prepareDocument))
            const slots = await createInsuranceUploadUrls({ data: { bookingId, files: prepared.map(p => ({ ext: p.ext })) } })
            await Promise.all(prepared.map((doc, i) => uploadDocument(slots[i]!.path, slots[i]!.token, doc)))
            await submitInsurance({
                data: {
                    bookingId, company, policyNumber, contactName: contactName || null, contactPhone,
                    proofKind, paths: slots.map(s => s.path), authorized,
                },
            })
            await router.invalidate()
        } catch (err: any) {
            setError(err?.message ?? 'Something went wrong. Try again, or text us.')
        } finally {
            setBusy(false)
        }
    }

    if (reusable && !showForm) {
        return (
            <div className="space-y-3">
                <h3 className="font-semibold text-ink">1. Your insurance</h3>
                <p className="text-ink">
                    Still insured with <strong>{reusable.company}</strong>, policy ending {reusable.policyLast4}? We verified it
                    on an earlier trip, and its policy period runs to {formatBusinessDate(`${reusable.policyEndDate}T12:00:00Z`, { month: 'long', day: 'numeric', year: 'numeric' })}.
                </p>
                {error && <FieldAlert>{error}</FieldAlert>}
                <div className="flex flex-col sm:flex-row gap-3">
                    <button type="button" onClick={reuse} disabled={busy} className={`${stepButtonClass} sm:w-auto sm:px-6 inline-flex items-center justify-center gap-2`}>
                        {busy && <Spinner />} Yes, use this policy
                    </button>
                    <button type="button" onClick={() => setShowForm(true)} className="text-sm font-semibold text-pine-500 hover:underline cursor-pointer">
                        No, it's changed
                    </button>
                </div>
            </div>
        )
    }

    return (
        <form onSubmit={submit} className="space-y-4" noValidate>
            <h3 className="font-semibold text-ink">1. Your insurance</h3>
            <p className="text-sm text-muted">
                We check that you're named on the policy, that it's active through the end of your trip, and that it includes
                liability, collision and comprehensive coverage.
            </p>

            {proofKind === 'declarations' ? (
                <div className="space-y-1.5">
                    <label htmlFor={`${ids}-files`} className={fieldLabelClass}>Your declarations page</label>
                    <p className="text-sm text-muted">
                        The page that summarises your policy: who's covered, which cars and the policy dates. It's usually in your
                        insurer's app or website under Documents, or your agent can email it to you. A screenshot or PDF is fine.
                    </p>
                    <input
                        id={`${ids}-files`}
                        type="file"
                        accept="image/*,application/pdf"
                        multiple
                        onChange={e => setFiles(Array.from(e.target.files ?? []).slice(0, MAX_INSURANCE_FILES))}
                        className="block w-full text-sm text-ink file:mr-3 file:rounded-md file:border file:border-line file:bg-subtle file:px-3 file:py-2 file:text-sm file:font-semibold file:text-ink"
                    />
                    <button
                        type="button"
                        onClick={() => { setProofKind('card'); setFiles([]) }}
                        className="text-sm font-semibold text-pine-500 hover:underline cursor-pointer"
                    >
                        Can't find it? Use your insurance card instead
                    </button>
                </div>
            ) : (
                <div className="space-y-1.5">
                    <label htmlFor={`${ids}-files`} className={fieldLabelClass}>Photos of your insurance card</label>
                    <p className="text-sm text-muted">
                        The front, and the back if it has anything on it. We'll call your agent or insurer to confirm your coverage,
                        so add their number below.
                    </p>
                    <input
                        id={`${ids}-files`}
                        type="file"
                        accept="image/*,application/pdf"
                        multiple
                        onChange={e => setFiles(Array.from(e.target.files ?? []).slice(0, 2))}
                        className="block w-full text-sm text-ink file:mr-3 file:rounded-md file:border file:border-line file:bg-subtle file:px-3 file:py-2 file:text-sm file:font-semibold file:text-ink"
                    />
                    <button
                        type="button"
                        onClick={() => { setProofKind('declarations'); setFiles([]) }}
                        className="text-sm font-semibold text-pine-500 hover:underline cursor-pointer"
                    >
                        Upload your declarations page instead
                    </button>
                </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
                <div>
                    <label htmlFor={`${ids}-company`} className={fieldLabelClass}>Insurance company</label>
                    <input id={`${ids}-company`} className={fieldInputClass()} value={company} onChange={e => setCompany(e.target.value)} autoComplete="off" />
                </div>
                <div>
                    <label htmlFor={`${ids}-policy`} className={fieldLabelClass}>Policy number</label>
                    <input id={`${ids}-policy`} className={fieldInputClass()} value={policyNumber} onChange={e => setPolicyNumber(e.target.value)} autoComplete="off" />
                </div>
                <div>
                    <label htmlFor={`${ids}-contact`} className={fieldLabelClass}>
                        Agent's name{proofKind === 'declarations' && <span className="text-muted font-normal"> (if you have one)</span>}
                    </label>
                    <input id={`${ids}-contact`} className={fieldInputClass()} value={contactName} onChange={e => setContactName(e.target.value)} autoComplete="off" />
                </div>
                <div>
                    <label htmlFor={`${ids}-phone`} className={fieldLabelClass}>Agent's or insurer's phone</label>
                    <input id={`${ids}-phone`} type="tel" inputMode="tel" className={fieldInputClass()} value={contactPhone} onChange={e => setContactPhone(e.target.value)} autoComplete="off" />
                    <p className={fieldHelpClass}>So we can call to confirm your coverage.</p>
                </div>
            </div>

            {error && <FieldAlert>{error}</FieldAlert>}

            <p className="text-sm text-muted">
                By continuing, you authorize us to contact your insurer or agent to confirm your coverage.
            </p>

            <button type="submit" disabled={busy} className={`${stepButtonClass} inline-flex items-center justify-center gap-2`}>
                {busy && <Spinner />} {busy ? 'Uploading…' : 'Continue to your rental agreement'}
            </button>
            {reusable && (
                <button type="button" onClick={() => setShowForm(false)} className="block text-sm font-semibold text-pine-500 hover:underline cursor-pointer">
                    Use the policy we verified before
                </button>
            )}
        </form>
    )
}

// ── The agreement ───────────────────────────────────────────────────────────

function AgreementStep({ bookingId, view }: { bookingId: string; view: TripRequirementsView }) {
    const router = useRouter()
    return (
        <SignAgreementForm
            heading="2. Sign your rental agreement"
            intro="We've filled it in from your booking, your ID check and your insurance. Check the details, then sign."
            summary={view.summary}
            preview={() => previewRentalAgreement({ data: bookingId })}
            submit={async ({ name, signature, consent }) => {
                await signRentalAgreement({ data: { bookingId, name, signature, consent } })
                await router.invalidate()
            }}
        />
    )
}

/**
 * Typed name, signature (drawn or uploaded) and the e-signing consent, with the summary and
 * the full PDF. The renter's step above and an additional driver's invite page
 * both use it.
 */
export function SignAgreementForm({
    heading,
    intro,
    summary,
    preview,
    submit,
}: {
    heading: string
    intro: string
    summary: { label: string; value: string }[] | null
    preview: () => Promise<{ base64: string }>
    submit: (input: { name: string; signature: string; consent: boolean }) => Promise<void>
}) {
    const ids = useId()
    const location = useLocation()
    const [name, setName] = useState('')
    const [signature, setSignature] = useState<string | null>(null)
    const [consent, setConsent] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const [opening, setOpening] = useState(false)

    const openPreview = async () => {
        // Opened synchronously so a phone's pop-up blocker allows it.
        const tab = window.open('', '_blank')
        setOpening(true)
        try {
            const { base64 } = await preview()
            const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0))
            const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
            if (tab) tab.location.href = url
            else window.location.href = url
        } catch (err: any) {
            tab?.close()
            setError(err?.message ?? 'Could not open the agreement.')
        } finally {
            setOpening(false)
        }
    }

    const formRef = useRef<HTMLFormElement>(null)
    const fullName = name.trim().split(/\s+/).length >= 2
    // Sign stays off until all three are done (Liam, 2026-12-04: it used to
    // be pressable without the tick, and only then say so).
    const ready = fullName && !!signature && consent

    const sign = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!ready || !signature) return
        // The card this form sits in shrinks to "verifying" once signed. The
        // page would keep its scroll position and leave the guest looking at
        // whatever slid up under them, so we bring the card back into view.
        const card = formRef.current?.closest('section') ?? null
        setBusy(true)
        setError(null)
        try {
            await submit({ name, signature, consent })
            const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
            if (card?.isConnected) card.scrollIntoView({ block: 'start', behavior: smooth ? 'smooth' : 'auto' })
            else window.scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'auto' })
        } catch (err: any) {
            setError(err?.message ?? 'Something went wrong. Try again, or text us.')
        } finally {
            setBusy(false)
        }
    }

    return (
        <form ref={formRef} onSubmit={sign} className="space-y-4" noValidate>
            <h3 className="font-semibold text-ink">{heading}</h3>
            <p className="text-sm text-muted">{intro}</p>
            <p className="text-sm text-muted">
                Wrong address or phone?{' '}
                <Link to="/profile/edit" search={{ returnTo: location.href }} className="font-semibold text-pine-500 hover:underline">
                    Edit your details
                </Link>
                . For anything else,{' '}
                <a href={CONTACT_SMS_HREF} className="font-semibold text-pine-500 hover:underline">text us</a> at {CONTACT_PHONE} before you sign.
            </p>
            {summary && (
                <dl className="divide-y divide-line rounded-xl border border-line text-sm">
                    {summary.map(row => (
                        <div key={row.label} className="grid grid-cols-[8.5rem_1fr] gap-3 px-3 py-2">
                            <dt className="text-muted">{row.label}</dt>
                            <dd className="text-ink min-w-0 break-words">{row.value}</dd>
                        </div>
                    ))}
                </dl>
            )}
            <button type="button" onClick={openPreview} disabled={opening} className="inline-flex items-center gap-1.5 text-sm font-semibold text-pine-500 hover:underline cursor-pointer">
                {opening ? <Spinner /> : <FileText size={16} aria-hidden="true" />} {opening ? 'Opening…' : 'Read the full agreement (PDF)'}
            </button>

            <div>
                <label htmlFor={`${ids}-name`} className={fieldLabelClass}>Your full name</label>
                <input id={`${ids}-name`} className={fieldInputClass()} value={name} onChange={e => setName(e.target.value)} autoComplete="name" />
            </div>
            <div>
                <p id={`${ids}-sig`} className={fieldLabelClass}>Your signature</p>
                <SignaturePad onChange={setSignature} labelledBy={`${ids}-sig`} />
            </div>
            <label className="flex items-start gap-3 text-sm text-ink cursor-pointer">
                <input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[var(--color-brand)]" />
                <span>{SIGNING_CONSENT}</span>
            </label>
            {error && <FieldAlert>{error}</FieldAlert>}
            <button type="submit" disabled={busy || !ready} className={`${stepButtonClass} inline-flex items-center justify-center gap-2`}>
                {busy && <Spinner />} {busy ? 'Signing…' : 'Sign the agreement'}
            </button>
        </form>
    )
}
