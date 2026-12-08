import { useRef, useState } from 'react'
import { IdCard } from 'lucide-react'
import { getProfile, saveDriverInfo } from '@/lib/db'
import { BirthdayPicker } from '@/components/BirthdayPicker.tsx'
import { FieldAlert } from '@/components/FieldAlert.tsx'
import { ageRefusal, MIN_DRIVER_AGE_YEARS } from '@/lib/additional-drivers'
import { cn } from '@/lib/utils.ts'
import { fieldHelpClass, fieldInputClass, fieldLabelClass, stepButtonClass } from './field-styles'
import { Busy } from '@/components/Spinner'

type FormField =
    | 'fullName'
    | 'dateOfBirth'
    | 'email'
    | 'phone'
    | 'address'
    | 'city'
    | 'state'
    | 'zip'

// Every field the customer has to supply, with the message shown under it when
// it's blank. Driving validation off this list rather than a bare array of keys
// is what lets each input carry its own error the way the mock shows, instead of
// one "please fill in all required fields" line at the bottom. In form order,
// so the first error is the first one on screen.
const REQUIRED: { field: FormField; message: string }[] = [
    { field: 'fullName', message: 'Enter your full legal name' },
    { field: 'dateOfBirth', message: 'Select your date of birth' },
    { field: 'phone', message: 'Enter a mobile number' },
    { field: 'address', message: 'Enter your street address' },
    { field: 'city', message: 'Enter your city' },
    { field: 'state', message: 'Enter your state' },
    { field: 'zip', message: 'Enter your ZIP code' },
]

const errorId = (field: FormField) => `${field}-error`

function FieldError({ field, message }: { field: FormField; message?: string }) {
    if (!message) return null
    return <FieldAlert id={errorId(field)} className="mt-2">{message}</FieldAlert>
}

// Also used outside checkout, by /profile/edit — it is the only form that
// writes these eight columns, and duplicating its validation would mean two
// places to keep in step. The heading and button label are props so the page
// can say "Edit profile" / "Save changes"; the defaults are the checkout
// wording, so the checkout call site is unchanged.
export function DriverInfoStep({
    existingProfile,
    onComplete,
    heading = 'Primary driver',
    description = 'Required once — future bookings reuse it.',
    submitLabel = 'Continue to ID verification',
    showIdVerificationNote = true,
    tripStart,
}: {
    existingProfile: Awaited<ReturnType<typeof getProfile>>
    /** Called with what was saved. */
    onComplete: (saved: Record<FormField, string>) => void
    heading?: string
    description?: string
    submitLabel?: string
    showIdVerificationNote?: boolean
    /** At checkout: the trip's start, so the minimum age is checked before the ID step. */
    tripStart?: string
}) {
    const [form, setForm] = useState({
        fullName:    existingProfile?.full_name     ?? '',
        dateOfBirth: existingProfile?.date_of_birth ?? '',
        email:       existingProfile?.email         ?? '',
        phone:       existingProfile?.phone         ?? '',
        address:     existingProfile?.address       ?? '',
        city:        existingProfile?.city          ?? '',
        state:       existingProfile?.state         ?? '',
        zip:         existingProfile?.zip           ?? '',
    })

    // Per-field rather than a single string: the mock marks the offending input
    // and prints the reason beneath it.
    const [errors, setErrors] = useState<Partial<Record<FormField, string>>>({})
    const [submitError, setSubmitError] = useState<string | null>(null)
    const [saving, setSaving] = useState(false)
    const formRef = useRef<HTMLFormElement>(null)

    // Returns a change handler for any field — avoids writing one per input.
    // Clearing the field's error on edit means a red border goes away as soon as
    // the customer starts fixing it, not on the next submit.
    const update = (field: FormField) =>
        (e: React.ChangeEvent<HTMLInputElement>) => {
            const { value } = e.target
            setForm(prev => ({ ...prev, [field]: value }))
            setErrors(prev => (prev[field] ? { ...prev, [field]: undefined } : prev))
        }

    // Checked as soon as a date is picked, not on submit: an under-age guest
    // learns it before filling in the rest of the form.
    const setDateOfBirth = (value: string) => {
        setForm(prev => ({ ...prev, dateOfBirth: value }))
        const tooYoung = tripStart ? ageRefusal(value, tripStart, 'you') : null
        setErrors(prev => ({ ...prev, dateOfBirth: tooYoung ?? undefined }))
    }

    // aria-invalid and aria-describedby for a field, so a screen reader reads
    // the error with it.
    const a11y = (field: FormField) =>
        errors[field] ? { 'aria-invalid': true, 'aria-describedby': errorId(field) } : {}

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        const nextErrors: Partial<Record<FormField, string>> = {}
        for (const { field, message } of REQUIRED) {
            if (!form[field]?.trim()) nextErrors[field] = message
        }
        // The same rule createCheckoutSession enforces; saying it here spares
        // an under-age renter the ID check before they're refused.
        if (tripStart && !nextErrors.dateOfBirth) {
            const tooYoung = ageRefusal(form.dateOfBirth, tripStart, 'you')
            if (tooYoung) nextErrors.dateOfBirth = tooYoung
        }

        if (Object.keys(nextErrors).length > 0) {
            setErrors(nextErrors)
            setSubmitError(null)
            // Focus the first field with a problem, so the guest isn't left on
            // the button wondering why nothing happened.
            const first = REQUIRED.find(({ field }) => nextErrors[field])?.field
            if (first) formRef.current?.querySelector<HTMLElement>(`#${first}`)?.focus()
            return
        }

        setSaving(true)
        setErrors({})
        setSubmitError(null)
        try {
            await saveDriverInfo({ data: form })
            onComplete(form)
        } catch (e: unknown) {
            setSubmitError(e instanceof Error ? e.message : "We couldn't save your details. Please try again.")
        } finally {
            setSaving(false)
        }
    }

    return (
        <form ref={formRef} onSubmit={handleSubmit} noValidate>
            <h2 className="text-2xl font-bold text-ink">{heading}</h2>
            <p className="text-muted text-sm mt-1 mb-6">{description}</p>

            <div className="space-y-5">
                {/* One field rather than first/last: profiles stores a single
                    full_name, which is also what Stripe Identity matches the
                    licence against. */}
                <div>
                    <label className={fieldLabelClass} htmlFor="fullName">Full legal name</label>
                    <input
                        id="fullName"
                        autoComplete="name"
                        className={fieldInputClass(!!errors.fullName)}
                        placeholder="As it appears on your license"
                        value={form.fullName}
                        onChange={update('fullName')}
                        {...a11y('fullName')}
                    />
                    <FieldError field="fullName" message={errors.fullName} />
                </div>

                <div>
                    <label className={fieldLabelClass} htmlFor="dateOfBirth">Date of birth</label>
                    <BirthdayPicker
                        id="dateOfBirth"
                        value={form.dateOfBirth}
                        onChange={setDateOfBirth}
                        hasError={!!errors.dateOfBirth}
                        describedBy={errors.dateOfBirth ? errorId('dateOfBirth') : 'dateOfBirth-hint'}
                    />
                    {errors.dateOfBirth ? (
                        <FieldError field="dateOfBirth" message={errors.dateOfBirth} />
                    ) : tripStart ? (
                        <p id="dateOfBirth-hint" className={fieldHelpClass}>
                            Every driver needs to be {MIN_DRIVER_AGE_YEARS} or older on the day the trip starts.
                        </p>
                    ) : null}
                </div>

                {/* The country segment is fixed at US +1 rather than a select:
                    it pairs the field the way the mock does without adding a
                    value nothing downstream reads. */}
                <div>
                    <label className={fieldLabelClass} htmlFor="phone">Mobile number</label>
                    <div className="flex">
                        {/* shrink-0 + nowrap: without them the flex row squeezes
                            this down to the width of "US" and wraps the "+1". */}
                        <span className="inline-flex items-center shrink-0 whitespace-nowrap px-3 rounded-l-md border border-r-0 border-line bg-subtle text-sm text-muted">
                            US +1
                        </span>
                        <input
                            id="phone"
                            type="tel"
                            autoComplete="tel-national"
                            className={cn(fieldInputClass(!!errors.phone), 'rounded-l-none')}
                            placeholder="(612) 555-0100"
                            value={form.phone}
                            onChange={update('phone')}
                            {...a11y('phone')}
                        />
                    </div>
                    <FieldError field="phone" message={errors.phone} />
                    {/* It used to ask consent to "automated text messages", and
                        nothing sends any: the owners call or text guests
                        themselves. */}
                    <p className={fieldHelpClass}>We'll call or text this number about your trip.</p>
                </div>

                <div>
                    <label className={fieldLabelClass} htmlFor="email">Email</label>
                    <input
                        id="email"
                        type="email"
                        autoComplete="email"
                        className={fieldInputClass(false)}
                        placeholder="name@example.com"
                        value={form.email}
                        onChange={update('email')}
                    />
                    {/* profiles.email is where every trip email goes. */}
                    <p className={fieldHelpClass}>Your trip emails go here.</p>
                </div>

                <div>
                    <label className={fieldLabelClass} htmlFor="address">Street address</label>
                    <input
                        id="address"
                        autoComplete="street-address"
                        className={fieldInputClass(!!errors.address)}
                        placeholder="123 Main St"
                        value={form.address}
                        onChange={update('address')}
                        {...a11y('address')}
                    />
                    <FieldError field="address" message={errors.address} />
                </div>

                {/* Six columns: city takes the full row on a phone, then state
                    and ZIP share the next, so "Minneapolis" isn't squeezed into
                    a third of 390px. */}
                <div className="grid grid-cols-6 gap-3">
                    <div className="col-span-6 sm:col-span-3">
                        <label className={fieldLabelClass} htmlFor="city">City</label>
                        <input
                            id="city"
                            autoComplete="address-level2"
                            className={fieldInputClass(!!errors.city)}
                            placeholder="Minneapolis"
                            value={form.city}
                            onChange={update('city')}
                            {...a11y('city')}
                        />
                        <FieldError field="city" message={errors.city} />
                    </div>
                    <div className="col-span-2 sm:col-span-1">
                        <label className={fieldLabelClass} htmlFor="state">State</label>
                        <input
                            id="state"
                            autoComplete="address-level1"
                            autoCapitalize="characters"
                            className={fieldInputClass(!!errors.state)}
                            placeholder="MN"
                            maxLength={2}
                            value={form.state}
                            onChange={update('state')}
                            {...a11y('state')}
                        />
                        <FieldError field="state" message={errors.state} />
                    </div>
                    <div className="col-span-4 sm:col-span-2">
                        <label className={fieldLabelClass} htmlFor="zip">ZIP code</label>
                        <input
                            id="zip"
                            autoComplete="postal-code"
                            inputMode="numeric"
                            className={fieldInputClass(!!errors.zip)}
                            placeholder="55401"
                            maxLength={5}
                            value={form.zip}
                            onChange={update('zip')}
                            {...a11y('zip')}
                        />
                        <FieldError field="zip" message={errors.zip} />
                    </div>
                </div>

                {/* Only true inside checkout, where ID verification is the next
                    step. On /profile/edit there is no next step, and the renter
                    may already be verified. */}
                {showIdVerificationNote && (
                    <div className="flex gap-3 items-start bg-subtle rounded-xl p-4">
                        <IdCard size={18} aria-hidden="true" className="text-muted flex-shrink-0 mt-0.5" />
                        <p className="text-sm text-ink">
                            Next you'll photograph your driver's license and take a selfie. It takes
                            about a minute, and only has to be done once.
                        </p>
                    </div>
                )}
            </div>

            {submitError && <FieldAlert className="mt-5">{submitError}</FieldAlert>}

            <button type="submit" disabled={saving} className={cn(stepButtonClass, 'mt-6')}>
                <Busy on={saving}>{saving ? 'Saving…' : submitLabel}</Busy>
            </button>
        </form>
    )
}
