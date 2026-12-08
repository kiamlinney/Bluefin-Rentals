import { useRef, useState } from 'react'
import { Link, useRouter } from '@tanstack/react-router'
import { uploadTripMedia, validateFiles, type UploadTask } from '@/lib/trip-media'
import { Spinner } from '@/components/Spinner'
import { DatePicker } from '@/components/DatePicker'
import { saveTripInspection, type InspectionView, type TripInspectionsView } from '@/lib/inspections'
import { FUEL_LEVELS, inspectionProblem, returnFindings, type InspectionKind } from '@/lib/inspection'
import { businessDateKey, businessWallClockTime, formatBusinessDateTime } from '@/lib/dates'
import { wallClockToUtcIso } from '@/lib/pricing'

// "Pickup & return checks" on the reservation page (decided 2026-12-03): the
// odometer and fuel at hand-off and return, and the damage list. The owner
// types the odometer; the pickup form starts from the car's last reading and
// its known damage. Saving writes miles driven (which "Charge guest" already
// pre-fills from) and a new version of the rental agreement. The return check
// ends with the deposit: release it, or keep it while a problem is sorted out.
// Admin shell only, laid out for a phone at the car.

const button = 'inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold disabled:opacity-50 cursor-pointer'
const primary = `${button} bg-emerald-700 text-white hover:bg-emerald-800`
const secondary = `${button} border border-gray-300 text-gray-700 hover:bg-gray-50`

/**
 * The trip's photos, in the checks' header: one "Add photos" for the whole
 * trip (Liam, 2026-12-04: two buttons was one too many). It uploads in place,
 * so a half-typed check stays as it was; going to the photos page and back
 * used to clear it. The count links to the full page.
 */
function CheckPhotos({ bookingId, mediaCount }: { bookingId: string; mediaCount: number }) {
    const router = useRouter()
    const inputRef = useRef<HTMLInputElement>(null)
    const [tasks, setTasks] = useState<UploadTask[]>([])
    const [problem, setProblem] = useState<string | null>(null)

    const active = tasks.length > 0
    const done = tasks.filter(t => t.status === 'done' || t.status === 'error').length

    const upload = async (list: FileList | null) => {
        if (!list || list.length === 0) return
        setProblem(null)
        const { accepted, rejected } = validateFiles([...list])
        const notes = rejected.map(r => `${r.name}: ${r.reason}`)
        if (accepted.length > 0) {
            let finished: UploadTask[] = []
            await uploadTripMedia(bookingId, accepted, {
                onTaskChange: t => { finished = t; setTasks(t) },
                onUploaded: () => {},
            })
            notes.push(...finished.filter(t => t.status === 'error').map(t => `${t.name}: ${t.error ?? 'failed to upload'}`))
            // The count beside the button is the sign it worked, so the
            // spinner stays until the page has the new count.
            await router.invalidate()
            setTasks([])
        }
        if (notes.length) setProblem(notes.join(' '))
    }

    return (
        <div className="text-right text-sm">
            <input ref={inputRef} type="file" multiple accept="image/*,video/*" className="hidden"
                onChange={e => { void upload(e.target.files); e.target.value = '' }} />
            <div className="flex items-center justify-end gap-3">
                {mediaCount > 0 && (
                    <Link to="/trips/$bookingId/photos" params={{ bookingId }} className="font-semibold text-gray-700 hover:underline">
                        Photos ({mediaCount})
                    </Link>
                )}
                <button type="button" disabled={active} onClick={() => inputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 hover:underline disabled:opacity-70 cursor-pointer">
                    {active && <Spinner />}
                    {active ? `Uploading ${Math.min(done + 1, tasks.length)} of ${tasks.length}…` : 'Add photos'}
                </button>
            </div>
            {problem && <p className="text-red-700 mt-1">{problem}</p>}
        </div>
    )
}

export function TripInspectionSection({
    bookingId,
    view,
    tripEnd,
    guestName,
    mileage,
    prepaidRefuel,
    depositHeld,
    mediaCount,
}: {
    bookingId: string
    view: TripInspectionsView
    /** The trip's photos and videos so far. */
    mediaCount: number
    tripEnd: string
    guestName: string
    /** As the page works it out for "Charge guest" (the quoted car's rate). */
    mileage: { milesIncluded: number; perMileFee: number; unlimited: boolean }
    prepaidRefuel: boolean
    /** A deposit hold is on the card now, so the return check can release or keep it. */
    depositHeld: boolean
}) {
    const findings = view.pickup && view.return && view.return.returnedAt
        ? returnFindings({
            pickupOdometer: view.pickup.odometer,
            returnOdometer: view.return.odometer,
            fuelOut: view.pickup.fuel,
            fuelIn: view.return.fuel,
            milesIncluded: mileage.milesIncluded,
            perMileFee: mileage.perMileFee,
            unlimitedMileage: mileage.unlimited,
            prepaidRefuel,
            returnedAt: view.return.returnedAt,
            tripEnd,
        })
        : null

    return (
        <section className="space-y-3">
            <div className="flex items-start justify-between gap-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-black">Pickup & Return Checks</h3>
                <CheckPhotos bookingId={bookingId} mediaCount={mediaCount} />
            </div>
            <CheckCard
                kind="pickup"
                bookingId={bookingId}
                record={view.pickup}
                closed={view.closed.pickup}
                startOdometer={view.carLastOdometer}
                startDamage={view.knownDamage}
                carLastOdometer={view.carLastOdometer}
                pickupOdometer={null}
                returnOdometer={view.return?.odometer ?? null}
                depositHeld={false}
            />
            <CheckCard
                kind="return"
                bookingId={bookingId}
                record={view.return}
                closed={view.closed.return}
                startOdometer={view.pickup?.odometer ?? null}
                startDamage={view.pickup?.damageNotes ?? null}
                carLastOdometer={null}
                pickupOdometer={view.pickup?.odometer ?? null}
                returnOdometer={null}
                depositHeld={depositHeld}
            />
            {findings && (
                <ul className="rounded-lg border border-gray-200 p-4 text-sm space-y-1">
                    <li className="text-gray-900">{findings.milesDriven.toLocaleString('en-US')} miles driven.</li>
                    {mileage.unlimited ? (
                        <li className="text-gray-500">Unlimited mileage: nothing to charge for distance.</li>
                    ) : findings.excessMiles > 0 ? (
                        <li className="font-semibold text-amber-700">
                            {findings.excessMiles.toLocaleString('en-US')} miles over · ${findings.overageFee.toFixed(2)}. Use "Charge guest" (mileage), which starts at this amount.
                        </li>
                    ) : (
                        <li className="text-gray-500">Within the {mileage.milesIncluded.toLocaleString('en-US')} miles included.</li>
                    )}
                    {findings.refuelOwed && <li className="font-semibold text-amber-700">Came back with less fuel than it left with.</li>}
                    {prepaidRefuel && <li className="text-gray-500">{guestName} prepaid for fuel.</li>}
                    {findings.late && <li className="font-semibold text-amber-700">Returned after the trip's end, {formatBusinessDateTime(tripEnd)}.</li>}
                </ul>
            )}
        </section>
    )
}

function CheckCard({
    kind,
    bookingId,
    record,
    closed,
    startOdometer,
    startDamage,
    carLastOdometer,
    pickupOdometer,
    returnOdometer,
    depositHeld,
}: {
    kind: InspectionKind
    bookingId: string
    record: InspectionView | null
    closed: string | null
    startOdometer: number | null
    startDamage: string | null
    carLastOdometer: number | null
    pickupOdometer: number | null
    returnOdometer: number | null
    depositHeld: boolean
}) {
    const router = useRouter()
    const [editing, setEditing] = useState(false)
    const [odometer, setOdometer] = useState(String(record?.odometer ?? startOdometer ?? ''))
    const [fuel, setFuel] = useState(record?.fuel ?? '')
    const [damage, setDamage] = useState(record?.damageNotes ?? startDamage ?? '')
    const now = new Date()
    const returned = record?.returnedAt ?? now.toISOString()
    const [returnedDate, setReturnedDate] = useState(businessDateKey(returned))
    const [returnedTime, setReturnedTime] = useState(businessWallClockTime(returned))
    const [allowLower, setAllowLower] = useState(false)
    const [busy, setBusy] = useState<null | 'save' | 'release' | 'keep'>(null)
    const [error, setError] = useState<string | null>(null)

    const title = kind === 'pickup' ? 'Pickup check' : 'Return check'
    const returnedAt = kind === 'return' && returnedDate && returnedTime ? wallClockToUtcIso(returnedDate, returnedTime) : null

    const save = async (deposit: 'release' | 'keep' | null) => {
        const reading = Number(odometer.replace(/[,\s]/g, ''))
        const problem = inspectionProblem(
            { kind, odometer: reading, fuel, damageNotes: damage.trim(), returnedAt },
            { carLastOdometer, pickupOdometer, returnOdometer, allowLower },
        )
        if (problem) return setError(problem)
        setBusy(deposit ?? 'save')
        setError(null)
        try {
            await saveTripInspection({ data: { bookingId, kind, odometer: reading, fuel, damageNotes: damage, returnedAt, allowLower, deposit } })
            // Refresh first, then close the form, so it never shows the old
            // state in between.
            await router.invalidate()
            setEditing(false)
        } catch (err: any) {
            setError(err?.message ?? 'Could not save the check.')
        } finally {
            setBusy(null)
        }
    }

    if (record && !editing) {
        return (
            <div className="rounded-lg border border-gray-200 p-4 text-sm space-y-1">
                <div className="flex items-center justify-between gap-3">
                    <p className="font-semibold text-gray-900">{title}</p>
                    {!closed && (
                        <button type="button" onClick={() => setEditing(true)} className="text-sm font-semibold text-emerald-700 hover:underline cursor-pointer">Edit</button>
                    )}
                </div>
                <p className="text-gray-700">
                    {record.odometer.toLocaleString('en-US')} miles · fuel {record.fuel}
                    {record.returnedAt && <> · back {formatBusinessDateTime(record.returnedAt)}</>}
                </p>
                <p className="text-gray-700 whitespace-pre-line">{record.damageNotes || 'No damage noted.'}</p>
                <p className="text-gray-500">Recorded {formatBusinessDateTime(record.recordedAt)}</p>
            </div>
        )
    }

    if (closed) {
        return (
            <div className="rounded-lg border border-gray-200 p-4 text-sm">
                <p className="font-semibold text-gray-900">{title}</p>
                <p className="text-gray-500">{closed}</p>
            </div>
        )
    }

    const lower = kind === 'pickup' && carLastOdometer != null && Number(odometer.replace(/[,\s]/g, '')) < carLastOdometer

    return (
        <div className="rounded-lg border border-gray-200 p-4 text-sm space-y-3">
            <p className="font-semibold text-gray-900">{title}</p>
            <label className="block">
                <span className="block text-gray-700 mb-1">
                    Odometer{startOdometer != null && !record ? ` (last recorded ${startOdometer.toLocaleString('en-US')})` : ''}
                </span>
                <input
                    inputMode="numeric"
                    value={odometer}
                    onChange={e => { setOdometer(e.target.value); setError(null) }}
                    className="h-11 w-full max-w-xs rounded-md border border-gray-300 px-3 text-base"
                />
            </label>
            {lower && (
                <label className="flex items-start gap-2 text-gray-700">
                    <input type="checkbox" checked={allowLower} onChange={e => setAllowLower(e.target.checked)} className="mt-0.5 h-4 w-4" />
                    <span>I'm correcting an earlier reading; this lower number is right.</span>
                </label>
            )}
            <fieldset>
                <legend className="text-gray-700 mb-1">Fuel</legend>
                <div className="flex flex-wrap gap-1.5">
                    {FUEL_LEVELS.map(level => (
                        <button
                            key={level}
                            type="button"
                            aria-pressed={fuel === level}
                            onClick={() => { setFuel(level); setError(null) }}
                            className={`min-w-11 h-11 px-2 rounded-md border text-sm font-semibold cursor-pointer ${fuel === level ? 'bg-gray-900 border-gray-900 text-white' : 'border-gray-300 text-gray-700 hover:bg-gray-50'}`}
                        >
                            {level}
                        </button>
                    ))}
                </div>
            </fieldset>
            {kind === 'return' && (
                <div>
                    <span className="block text-gray-700 mb-1">Came back</span>
                    <div className="flex gap-2">
                        {/* The time stays a native field: a car can come back
                            at any hour, outside the booking time list. */}
                        <DatePicker
                            value={returnedDate}
                            onChange={setReturnedDate}
                            ariaLabel="Date it came back"
                            sheetTitle="Date it came back"
                            minDate={new Date(2020, 0, 1)}
                            maxDate={new Date()}
                            className="h-11 rounded-md border border-gray-300 bg-white px-3 text-sm"
                        />
                        <input type="time" value={returnedTime} onChange={e => setReturnedTime(e.target.value)} className="h-11 rounded-md border border-gray-300 px-3" aria-label="Time it came back" />
                    </div>
                </div>
            )}
            <label className="block">
                <span className="block text-gray-700 mb-1">
                    Damage, one item per line{startDamage && !record ? ' (carried over from the last check: take off anything repaired)' : ''}
                </span>
                <textarea
                    value={damage}
                    onChange={e => setDamage(e.target.value)}
                    rows={4}
                    className="w-full rounded-md border border-gray-300 px-3 py-2 text-base"
                    placeholder="e.g. Scratch, rear bumper, left side"
                />
            </label>
            <p className="text-gray-500">Add photos of the car, the dashboard included, with "Add photos" above.</p>
            {error && <p className="text-red-700">{error}</p>}
            {kind === 'return' && depositHeld && !record && (
                <p className="text-gray-500">Either way the guest is emailed: that the hold is released, or that we're keeping it while we look into something.</p>
            )}
            <div className="flex flex-wrap gap-2">
                {kind === 'return' && depositHeld && !record ? (
                    <>
                        <button type="button" disabled={!!busy} onClick={() => save('release')} className={primary}>
                            {busy === 'release' && <Spinner />}{busy === 'release' ? 'Saving…' : 'All good: release the hold'}
                        </button>
                        <button type="button" disabled={!!busy} onClick={() => save('keep')} className={secondary}>
                            {busy === 'keep' && <Spinner />}{busy === 'keep' ? 'Saving…' : "Keep the hold, there's a problem"}
                        </button>
                    </>
                ) : (
                    <button type="button" disabled={!!busy} onClick={() => save(null)} className={primary}>
                        {busy && <Spinner />}{busy ? 'Saving…' : record ? 'Save edi' : `Save ${title.toLowerCase()}`}
                    </button>
                )}
                {record && (
                    <button type="button" onClick={() => { setEditing(false); setError(null) }} className={secondary}>Back</button>
                )}
            </div>
        </div>
    )
}
