import { useRef, useState } from 'react'
import { Link, useRouter } from '@tanstack/react-router'
import { uploadTripMedia, validateFiles, type UploadTask } from '@/lib/trip-media'
import { Spinner } from '@/components/Spinner'
import { DatePicker } from '@/components/DatePicker'
import { saveTripInspection, type InspectionView, type TripInspectionsView } from '@/lib/inspections'
import { FUEL_LEVELS, inspectionProblem, returnFindings, type FuelLevel, type InspectionKind } from '@/lib/inspection'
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

    // Save stays off until every required field has something in it. Before,
    // an empty odometer box read as Number('') = 0 and passed.
    const incomplete = !odometer.trim() || !fuel || (kind === 'return' && !returnedAt)

    const save = async (deposit: 'release' | 'keep' | null) => {
        if (incomplete) return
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
                {/* Phones: one line, a slider that snaps to eighths. From lg up, the buttons. */}
                <FuelSlider value={fuel} onChange={level => { setFuel(level); setError(null) }} />
                <div className="hidden lg:flex flex-wrap gap-1.5">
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
            {/*<p className="text-gray-500">Add photos of the car, the dashboard included, with "Add photos" above.</p>*/}
            {error && <p className="text-red-700">{error}</p>}
            {kind === 'return' && depositHeld && !record && (
                <p className="text-gray-500">Either way the guest is emailed: that the hold is released, or that we're keeping it while we look into something.</p>
            )}
            <div className="flex flex-wrap gap-2">
                {kind === 'return' && depositHeld && !record ? (
                    <>
                        <button type="button" disabled={!!busy || incomplete} onClick={() => save('release')} className={primary}>
                            {busy === 'release' && <Spinner />}{busy === 'release' ? 'Saving…' : 'All good: release the hold'}
                        </button>
                        <button type="button" disabled={!!busy || incomplete} onClick={() => save('keep')} className={secondary}>
                            {busy === 'keep' && <Spinner />}{busy === 'keep' ? 'Saving…' : "Keep the hold, there's a problem"}
                        </button>
                    </>
                ) : (
                    <button type="button" disabled={!!busy || incomplete} onClick={() => save(null)} className={primary}>
                        {busy && <Spinner />}{busy ? 'Saving…' : record ? 'Save edit' : `Save ${title.toLowerCase()}`}
                    </button>
                )}
                {record && (
                    <button type="button" onClick={() => { setEditing(false); setError(null) }} className={secondary}>Back</button>
                )}
            </div>
        </div>
    )
}

/**
 * The fuel level on a phone: one line from E to F that only lands on the
 * eighths. Starts empty (no handle) on a new check, so nobody saves a level
 * they didn't read. Hand-built rather than an <input type="range">: iOS Safari
 * moves a native range only by dragging its handle, so tapping the track, the
 * only way to set it from empty, would do nothing on the owners' iPhones.
 *
 * A tap picks on release and a sideways drag picks as it goes; a vertical
 * swipe starting on it scrolls the page (touch-pan-y) and picks nothing.
 */
function FuelSlider({ value, onChange }: { value: string; onChange: (level: FuelLevel) => void }) {
    const trackRef = useRef<HTMLDivElement>(null)
    const startX = useRef<number | null>(null)
    const index = FUEL_LEVELS.indexOf(value as FuelLevel)
    const last = FUEL_LEVELS.length - 1
    const pct = index < 0 ? 0 : (index / last) * 100
    const levelAt = (i: number): FuelLevel => FUEL_LEVELS[Math.min(last, Math.max(0, i))] ?? 'E'

    const pickAt = (clientX: number) => {
        const r = trackRef.current?.getBoundingClientRect()
        if (!r || r.width === 0) return
        const level = levelAt(Math.round(Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * last))
        if (level !== value) onChange(level)
    }
    const step = (to: number) => onChange(levelAt(to))

    return (
        <div className="lg:hidden">
            <p className={index < 0 ? 'text-sm text-gray-500' : 'text-sm font-semibold text-gray-900'}>
                {index < 0 ? 'Tap or drag to set' : value}
            </p>
            <div
                role="slider"
                tabIndex={0}
                aria-label="Fuel level"
                aria-valuemin={0}
                aria-valuemax={last}
                aria-valuenow={index < 0 ? undefined : index}
                aria-valuetext={index < 0 ? 'Not set' : value}
                className="relative h-11 px-3 flex items-center cursor-pointer touch-pan-y select-none"
                onPointerDown={e => {
                    startX.current = e.clientX
                    e.currentTarget.setPointerCapture(e.pointerId)
                }}
                onPointerMove={e => {
                    // Only once it's clearly sideways, so a scroll's first
                    // few pixels don't set a level.
                    if (startX.current !== null && Math.abs(e.clientX - startX.current) > 4) pickAt(e.clientX)
                }}
                onPointerUp={e => {
                    if (startX.current !== null) pickAt(e.clientX)
                    startX.current = null
                }}
                onPointerCancel={() => { startX.current = null }}
                onKeyDown={e => {
                    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') step(index + 1)
                    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') step(index < 0 ? 0 : index - 1)
                    else if (e.key === 'Home') step(0)
                    else if (e.key === 'End') step(last)
                    else return
                    e.preventDefault()
                }}
            >
                <div ref={trackRef} className="relative w-full h-2 rounded-full bg-gray-200">
                    {index >= 0 && (
                        <>
                            <div className="absolute inset-y-0 left-0 rounded-full bg-gray-900" style={{ width: `${pct}%` }} />
                            <div
                                className="absolute top-1/2 w-6 h-6 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white border-2 border-gray-900 shadow-sm"
                                style={{ left: `${pct}%` }}
                            />
                        </>
                    )}
                </div>
            </div>
            {/* Labels centred on each stop: the same side padding as the track. */}
            <div className="flex justify-between px-3" aria-hidden="true">
                {FUEL_LEVELS.map(level => (
                    <span key={level} className="w-0 flex justify-center text-xs text-gray-500 whitespace-nowrap">{level}</span>
                ))}
            </div>
        </div>
    )
}
