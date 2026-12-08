import { useRef, useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { FileText, Paperclip } from 'lucide-react'
import { Spinner } from '@/components/Spinner'
import {
    createOwnerInsuranceUploadUrl,
    reviewInsurance,
    type TripRequirementsView,
} from '@/lib/trip-documents'
import { prepareDocument, uploadDocument } from '@/lib/insurance-upload'
import { OWNER_READINESS_LABEL } from '@/lib/trip-requirements'
import { formatBusinessDate, formatBusinessDateTime } from '@/lib/dates'
import { DatePicker } from '@/components/DatePicker'

// "Insurance & agreement" on the reservation page: what the renter sent, who
// to call, the checks to make, and Approve / Couldn't verify. Approving
// countersigns the agreement and sends the guest "you're all set" (with the
// lockbox code once the deposit hold is in). Admin shell only.

const KIND_LABEL = {
    signed: 'Signed by the renter',
    countersigned: 'Approved by us',
    amendment: 'Updated',
    closeout: 'Closed out after return',
} as const

function AgreementLink({ a, label }: { a: TripRequirementsView['agreements'][number]; label: string }) {
    const what = a.role === 'driver' ? 'signed by a driver' : KIND_LABEL[a.kind].toLowerCase()
    return (
        <span>
            {a.url
                ? <a href={a.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 hover:underline"><FileText size={14} aria-hidden="true" /> {label}: {what}</a>
                : <span>{label}: {what}</span>}
            <span className="text-gray-500"> · {formatBusinessDateTime(a.createdAt)}</span>
        </span>
    )
}

const BADGE: Record<TripRequirementsView['readiness'], string> = {
    'not-applicable': 'bg-gray-100 text-gray-700',
    'needs-insurance': 'bg-amber-100 text-amber-800',
    'needs-signature': 'bg-amber-100 text-amber-800',
    verifying: 'bg-blue-100 text-blue-800',
    ready: 'bg-emerald-100 text-emerald-800',
}

export function InsuranceReviewSection({
    bookingId,
    view,
    tripEnd,
    guestName,
}: {
    bookingId: string
    view: TripRequirementsView
    tripEnd: string
    guestName: string
}) {
    const router = useRouter()
    const ins = view.insurance
    // Oldest first from the server, so the last is the one in force.
    const current = view.agreements.at(-1) ?? null
    const earlier = view.agreements.slice(0, -1).reverse()
    const [mode, setMode] = useState<'idle' | 'verify' | 'reject'>('idle')
    const [endDate, setEndDate] = useState('')
    const [reason, setReason] = useState('')
    const [ownerFile, setOwnerFile] = useState<File | null>(null)
    const fileRef = useRef<HTMLInputElement>(null)
    const [confirmEarly, setConfirmEarly] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)

    const run = async (fn: () => Promise<void>) => {
        setBusy(true)
        setError(null)
        try {
            await fn()
        } catch (err: any) {
            setError(err?.message ?? 'Something went wrong.')
        } finally {
            setBusy(false)
        }
    }

    const verify = () => run(async () => {
        let ownerDocumentPath: string | null = null
        if (ownerFile) {
            const doc = await prepareDocument(ownerFile)
            const slot = await createOwnerInsuranceUploadUrl({ data: { bookingId, ext: doc.ext } })
            await uploadDocument(slot.path, slot.token, doc)
            ownerDocumentPath = slot.path
        }
        const result = await reviewInsurance({
            data: { bookingId, decision: 'verify', policyEndDate: endDate, ownerDocumentPath, endsBeforeTripConfirmed: !!confirmEarly },
        })
        if ('needsConfirmation' in result && result.needsConfirmation) {
            setConfirmEarly(result.needsConfirmation)
            return
        }
        // Refresh first, then close the form: the other way round showed the
        // old state for as long as the reload took, then the new one. The
        // await only waits because the router's defaultStaleReloadMode is
        // 'blocking' (src/router.tsx).
        await router.invalidate()
        setMode('idle')
    })

    const reject = () => run(async () => {
        await reviewInsurance({ data: { bookingId, decision: 'reject', reason } })
        await router.invalidate()
        setMode('idle')
    })

    // An owner can change their mind either way: approve one they turned down,
    // or withdraw an approval (which withholds the code again).
    const canApprove = !!ins && ins.status !== 'verified'
    const canReject = !!ins && ins.status !== 'rejected'
    const open = view.readiness !== 'not-applicable'

    return (
        <section className="space-y-3">
            <div className="flex items-center justify-between gap-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-black">Insurance & Agreement</h3>
                {view.readiness !== 'not-applicable' && (
                    <span className={`text-xs font-bold px-2.5 py-0.5 rounded-full ${BADGE[view.readiness]}`}>
                        {OWNER_READINESS_LABEL[view.readiness]}
                    </span>
                )}
            </div>

            {(view.readiness === 'needs-insurance' || view.readiness === 'needs-signature') && (
                <p className={`text-sm ${view.overdue ? 'text-red-700 font-semibold' : 'text-gray-500'}`}>
                    {view.overdue ? 'Overdue: was due ' : 'Due '}
                    {formatBusinessDateTime(view.deadline)}. {guestName} has no lockbox code until it's done and verified.
                </p>
            )}

            {!ins ? (
                <p className="text-sm text-gray-500">Nothing sent yet.</p>
            ) : (
                <div className="rounded-lg border border-gray-200 p-4 space-y-3 text-sm">
                    <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1.5">
                        <dt className="text-gray-500">Company</dt><dd className="text-gray-900">{ins.company}</dd>
                        <dt className="text-gray-500">Policy number</dt><dd className="text-gray-900 break-all">{view.review?.policyNumber}</dd>
                        <dt className="text-gray-500">{ins.contactName ? 'Agent' : 'Insurer phone'}</dt>
                        <dd className="text-gray-900">
                            {ins.contactName && <>{ins.contactName}, </>}
                            <a href={`tel:${ins.contactPhone.replace(/[^\d+]/g, '')}`} className="font-semibold text-emerald-700 hover:underline">{ins.contactPhone}</a>
                        </dd>
                        <dt className="text-gray-500">Sent</dt><dd className="text-gray-900">{formatBusinessDateTime(ins.submittedAt)}</dd>
                        {ins.policyEndDate && (<><dt className="text-gray-500">Policy ends</dt><dd className="text-gray-900">{formatBusinessDate(`${ins.policyEndDate}T12:00:00Z`, { month: 'short', day: 'numeric', year: 'numeric' })}</dd></>)}
                        {ins.status === 'rejected' && (<><dt className="text-gray-500">Not verified</dt><dd className="text-red-700">{ins.rejectionReason}</dd></>)}
                    </dl>

                    <ul className="space-y-1">
                        {view.review?.documents.map(doc => (
                            <li key={doc.url}>
                                <a href={doc.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 hover:underline">
                                    <FileText size={14} aria-hidden="true" /> {doc.label}
                                </a>
                            </li>
                        ))}
                        {view.review?.documents.length === 0 && <li className="text-gray-500">No files came through. Ask {guestName} to add them again.</li>}
                    </ul>
                    {ins.proofKind === 'card' && ins.status === 'submitted' && (
                        <p className="text-amber-700">Card only: call the number above to confirm the policy, and ask them to email you the declarations page.</p>
                    )}

                    {open && mode === 'idle' && (canApprove || canReject) && (
                        <div className="flex flex-wrap gap-2 pt-1">
                            {canApprove && (
                                <button type="button" onClick={() => setMode('verify')} className="px-4 py-2 rounded-lg bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800 cursor-pointer">
                                    Approve
                                </button>
                            )}
                            {canReject && (
                                <button type="button" onClick={() => setMode('reject')} className="px-4 py-2 rounded-lg border border-gray-300 text-sm font-semibold text-red-700 hover:bg-red-50 cursor-pointer">
                                    {ins.status === 'verified' ? 'Withdraw approval' : "Couldn't verify"}
                                </button>
                            )}
                        </div>
                    )}

                    {mode === 'verify' && (
                        <div className="space-y-3 border-t border-gray-200 pt-3">
                            <p className="font-semibold text-gray-900">Before approving, check on the declarations page (or with the agent):</p>
                            <ul className="list-disc pl-5 text-gray-700 space-y-0.5">
                                <li>{guestName} is a named insured or listed driver.</li>
                                <li>The policy is active through the trip's end, {formatBusinessDate(tripEnd, { month: 'short', day: 'numeric', year: 'numeric' })}.</li>
                                {/* Decided 2026-12-04 (decisions-log): all three, as the agreement's section 6 asks. */}
                                <li>It includes liability, collision and comprehensive coverage.</li>
                            </ul>
                            <div className="max-w-xs">
                                <span className="block text-gray-700 mb-1">Policy period ends</span>
                                <DatePicker
                                    value={endDate}
                                    onChange={v => { setEndDate(v); setConfirmEarly(null) }}
                                    ariaLabel="Policy period ends"
                                    sheetTitle="Policy period ends"
                                    className="h-10 w-full rounded-md border border-gray-300 bg-white px-3 text-sm"
                                />
                            </div>
                            {/* Our own button, not the browser's "Choose file / No
                                file chosen" control (Liam, 2026-12-04). */}
                            <div>
                                <input ref={fileRef} type="file" accept="image/*,application/pdf" className="sr-only" tabIndex={-1} aria-hidden="true"
                                    onChange={e => { setOwnerFile(e.target.files?.[0] ?? null); e.target.value = '' }} />
                                {ownerFile ? (
                                    <p className="flex items-center gap-2 text-gray-700">
                                        <Paperclip size={14} aria-hidden="true" className="shrink-0 text-gray-500" />
                                        <span className="truncate">{ownerFile.name}</span>
                                        <button type="button" onClick={() => setOwnerFile(null)} className="shrink-0 font-semibold text-gray-500 hover:text-gray-900 hover:underline cursor-pointer">Remove</button>
                                    </p>
                                ) : (
                                    <button type="button" onClick={() => fileRef.current?.click()} className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 hover:underline cursor-pointer">
                                        <Paperclip size={14} aria-hidden="true" />
                                        Attach a declarations page the agent sent you (optional)
                                    </button>
                                )}
                            </div>
                            {confirmEarly && <p className="text-amber-700">{confirmEarly} Approve anyway?</p>}
                            <div className="flex gap-2">
                                <button type="button" disabled={busy || !endDate} onClick={verify} className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800 disabled:opacity-50 cursor-pointer">
                                    {busy && <Spinner />}{busy ? 'Approving…' : confirmEarly ? 'Approve anyway' : 'Approve'}
                                </button>
                                <button type="button" onClick={() => { setMode('idle'); setConfirmEarly(null) }} className="px-4 py-2 rounded-lg border border-gray-300 text-sm font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer">Back</button>
                            </div>
                        </div>
                    )}

                    {mode === 'reject' && (
                        <div className="space-y-3 border-t border-gray-200 pt-3">
                            <label className="block">
                                <span className="block text-gray-700 mb-1">Why? This is emailed to {guestName}.</span>
                                <textarea value={reason} onChange={e => setReason(e.target.value)} rows={3} className="w-full rounded-md border border-gray-300 px-3 py-2" placeholder="e.g. The policy ended in November, or the page doesn't name you." />
                            </label>
                            <div className="flex gap-2">
                                <button type="button" disabled={busy} onClick={reject} className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-red-700 text-white text-sm font-semibold hover:bg-red-800 disabled:opacity-50 cursor-pointer">
                                    {busy && <Spinner />}{busy ? 'Sending…' : 'Send to guest'}
                                </button>
                                <button type="button" onClick={() => setMode('idle')} className="px-4 py-2 rounded-lg border border-gray-300 text-sm font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer">Back</button>
                            </div>
                        </div>
                    )}
                    {error && <p className="text-sm text-red-700">{error}</p>}
                </div>
            )}

            {/* The current version, and the rest folded away (Liam,
                2026-12-04: eight rows for one trip was too many). Every
                version is kept and still a click away: none is ever rewritten. */}
            {current && (
                <div className="space-y-1 text-sm">
                    <AgreementLink a={current} label="Rental agreement" />
                    {earlier.length > 0 && (
                        <details className="group">
                            <summary className="cursor-pointer text-gray-500 hover:text-gray-700 select-none">
                                Earlier versions ({earlier.length})
                            </summary>
                            <ul className="mt-1 space-y-1 pl-4">
                                {earlier.map(a => (
                                    <li key={a.id}><AgreementLink a={a} label="Version" /></li>
                                ))}
                            </ul>
                        </details>
                    )}
                </div>
            )}
        </section>
    )
}
