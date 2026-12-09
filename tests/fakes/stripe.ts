// An in-memory Stripe, for testing the payment code without the network.
//
// It keeps the behaviours the code depends on, including the awkward ones:
//   - idempotency keys return the original object, and a reused key with
//     different parameters is refused (as Stripe does);
//   - a refund can't exceed what's left on the payment;
//   - a succeeded or already-canceled intent can't be canceled;
//   - a card error carries the intent it happened to (err.raw.payment_intent).
//
// Payment methods choose the card's behaviour, like Stripe's test cards:
//   pm_ok       succeeds (or authorizes, with manual capture)
//   pm_decline  declined (StripeCardError)
//   pm_3ds      needs 3D Secure: requires_action on-session, a decline off-session
//   pm_debit, pm_prepaid, pm_unknown  pay like pm_ok, with that card.funding
//               (every other card is credit)

let counter = 0
const nextId = (prefix: string) => `${prefix}_test_${++counter}`

export type FakeIntent = {
    id: string
    object: 'payment_intent'
    amount: number
    amount_received: number
    currency: string
    status: string
    capture_method: string
    customer: string | null
    payment_method: string | null
    setup_future_usage: string | null
    metadata: Record<string, string>
    client_secret: string
    payment_method_types: string[]
    latest_charge: any
    last_payment_error: { message: string } | null
    description?: string
    payment_method_options?: any
}

const DAY_SECONDS = 24 * 60 * 60

class StripeError extends Error {
    type: string
    raw: any
    code?: string
    constructor(message: string, type: string, raw: any = {}) {
        super(message)
        this.type = type
        this.raw = { ...raw, type: type === 'StripeCardError' ? 'card_error' : 'invalid_request_error' }
    }
}

export class FakeStripe {
    intents = new Map<string, FakeIntent>()
    refundsMade: { id: string; payment_intent: string; amount: number }[] = []
    private idempotent = new Map<string, { params: string; result: any }>()
    /** Test controls. */
    failNextRefund = false
    /** Intent ids Stripe will refuse to cancel (e.g. still processing). */
    uncancellable = new Set<string>()
    calls: string[] = []

    private keyed<T>(key: string | undefined, params: unknown, make: () => T): T {
        if (!key) return make()
        const p = JSON.stringify(params)
        const hit = this.idempotent.get(key)
        if (hit) {
            if (hit.params !== p) {
                throw new StripeError('Keys for idempotent requests can only be used with the same parameters they were first used with.', 'StripeIdempotencyError')
            }
            return hit.result
        }
        const result = make()
        this.idempotent.set(key, { params: p, result })
        return result
    }

    /** Simulates Stripe forgetting idempotency keys (they last 24 hours). */
    forgetIdempotencyKeys() {
        this.idempotent.clear()
    }

    private charge(intent: FakeIntent) {
        if (!intent.latest_charge) {
            intent.latest_charge = {
                id: nextId('ch'),
                amount_refunded: 0,
                receipt_url: null,
                payment_method_details: { card: { brand: 'visa', last4: '4242', capture_before: null } },
            }
        }
        return intent.latest_charge
    }

    /** Puts a payment straight into a state, e.g. a paid checkout. */
    seedIntent(fields: Partial<FakeIntent> & { amount: number; status: string }): FakeIntent {
        const id = nextId('pi')
        const intent: FakeIntent = {
            id,
            // One per intent, as Stripe's are: checkout tells an intent updated
            // in place from a rebuilt one by whether the secret changed.
            client_secret: `${id}_secret`,
            payment_method_types: ['card'],
            object: 'payment_intent',
            amount_received: fields.status === 'succeeded' ? fields.amount : 0,
            currency: 'usd',
            capture_method: 'automatic',
            customer: 'cus_test',
            payment_method: 'pm_ok',
            setup_future_usage: 'off_session',
            metadata: {},
            latest_charge: null,
            last_payment_error: null,
            ...fields,
        }
        if (['succeeded', 'requires_capture'].includes(intent.status)) this.charge(intent)
        this.intents.set(intent.id, intent)
        return intent
    }

    private intent(id: string): FakeIntent {
        const i = this.intents.get(id)
        if (!i) throw new StripeError(`No such payment_intent: '${id}'`, 'StripeInvalidRequestError')
        return i
    }

    paymentIntents = {
        create: async (params: any, opts?: { idempotencyKey?: string }) => {
            this.calls.push('paymentIntents.create')
            const intent = this.keyed(opts?.idempotencyKey, params, () => {
                const manual = params.capture_method === 'manual'
                const intent = this.seedIntent({
                    amount: params.amount,
                    status: 'requires_payment_method',
                    capture_method: params.capture_method ?? 'automatic',
                    customer: params.customer ?? null,
                    payment_method: params.payment_method ?? null,
                    setup_future_usage: params.setup_future_usage ?? null,
                    payment_method_types: params.payment_method_types ?? ['card'],
                    metadata: params.metadata ?? {},
                    description: params.description,
                    payment_method_options: params.payment_method_options,
                })
                if (!params.confirm) return intent
                const pm = params.payment_method
                if (pm === 'pm_decline' || (pm === 'pm_3ds' && params.off_session)) {
                    intent.status = 'requires_payment_method'
                    intent.last_payment_error = { message: 'Your card was declined.' }
                    ;(intent as any).__error = true
                } else if (pm === 'pm_3ds') {
                    intent.status = 'requires_action'
                } else {
                    intent.status = manual ? 'requires_capture' : 'succeeded'
                    intent.amount_received = manual ? 0 : intent.amount
                    const card = this.charge(intent).payment_method_details.card
                    // Granted, as for a vehicle-rental account: the hold lasts 30 days.
                    if (manual && params.payment_method_options?.card?.request_extended_authorization === 'if_available') {
                        card.extended_authorization = { status: 'enabled' }
                        card.capture_before = Math.floor(Date.now() / 1000) + 30 * DAY_SECONDS
                    }
                }
                return intent
            })
            if ((intent as any).__error) {
                throw new StripeError('Your card was declined.', 'StripeCardError', { payment_intent: { id: intent.id } })
            }
            return structuredClone(intent)
        },
        retrieve: async (id: string) => {
            this.calls.push('paymentIntents.retrieve')
            return structuredClone(this.intent(id))
        },
        // Stripe refuses a new amount once the payment is under way or settled.
        update: async (id: string, params: any, opts?: { idempotencyKey?: string }) => {
            this.calls.push(`paymentIntents.update:${id}`)
            return this.keyed(opts?.idempotencyKey, { id, params }, () => {
                const intent = this.intent(id)
                const amountChangeable = ['requires_payment_method', 'requires_confirmation', 'requires_action']
                if ('amount' in params && !amountChangeable.includes(intent.status)) {
                    throw new StripeError(
                        `This PaymentIntent's amount could not be updated because it has a status of ${intent.status}.`,
                        'StripeInvalidRequestError',
                    )
                }
                Object.assign(intent, params)
                return structuredClone(intent)
            })
        },
        cancel: async (id: string) => {
            this.calls.push(`paymentIntents.cancel:${id}`)
            const intent = this.intent(id)
            if (this.uncancellable.has(id) || ['succeeded', 'canceled'].includes(intent.status)) {
                throw new StripeError(`You cannot cancel this PaymentIntent because it has a status of ${intent.status}.`, 'StripeInvalidRequestError')
            }
            intent.status = 'canceled'
            return structuredClone(intent)
        },
        capture: async (id: string, params: any = {}, opts?: { idempotencyKey?: string }) => {
            this.calls.push(`paymentIntents.capture:${id}`)
            return this.keyed(opts?.idempotencyKey, { id, params }, () => {
                const intent = this.intent(id)
                if (intent.status !== 'requires_capture') {
                    throw new StripeError(`This PaymentIntent could not be captured because it has a status of ${intent.status}.`, 'StripeInvalidRequestError')
                }
                intent.status = 'succeeded'
                intent.amount_received = params.amount_to_capture ?? intent.amount
                return structuredClone(intent)
            })
        },
    }

    refunds = {
        create: async (params: any, opts?: { idempotencyKey?: string }) => {
            this.calls.push(`refunds.create:${params.payment_intent}`)
            if (this.failNextRefund) {
                this.failNextRefund = false
                throw new StripeError('Refund failed (test)', 'StripeAPIError')
            }
            return this.keyed(opts?.idempotencyKey, params, () => {
                const intent = this.intent(params.payment_intent)
                const charge = this.charge(intent)
                const left = intent.amount_received - charge.amount_refunded
                const amount = params.amount ?? left
                if (amount <= 0 || amount > left) {
                    throw new StripeError(`Refund amount ($${(amount / 100).toFixed(2)}) is greater than unrefunded amount on charge ($${(left / 100).toFixed(2)})`, 'StripeInvalidRequestError')
                }
                charge.amount_refunded += amount
                const refund = { id: nextId('re'), object: 'refund', amount, payment_intent: intent.id, status: 'succeeded' }
                this.refundsMade.push({ id: refund.id, payment_intent: intent.id, amount })
                return refund
            })
        },
    }

    charges = {
        retrieve: async (id: string) => {
            for (const i of this.intents.values()) if (i.latest_charge?.id === id) return structuredClone(i.latest_charge)
            throw new StripeError(`No such charge: '${id}'`, 'StripeInvalidRequestError')
        },
    }

    customers = {
        create: async () => ({ id: nextId('cus') }),
        retrieve: async (id: string) => ({ id, deleted: false }),
        update: async (id: string) => ({ id }),
        del: async (id: string) => ({ id, deleted: true }),
    }

    paymentMethods = {
        retrieve: async (id: string) => ({
            id,
            type: 'card',
            card: { brand: 'visa', last4: '4242', funding: /^pm_(debit|prepaid|unknown)$/.test(id) ? id.slice(3) : 'credit' },
        }),
    }

    setupIntents = {
        create: async () => ({ id: nextId('seti'), client_secret: 'seti_secret' }),
        retrieve: async (id: string) => ({ id, status: 'succeeded', metadata: {}, payment_method: 'pm_ok', customer: 'cus_test' }),
    }

    webhooks = {
        // The tests hand the handler a JSON body signed 'test'. The real check
        // is the Stripe SDK's; this stands in for its answer, so a test can
        // show a request with any other signature is refused
        // (tests/server-fn-access.test.ts).
        constructEvent: (body: string, signature: string) => {
            if (signature !== 'test') throw new Error('No signatures found matching the expected signature for payload')
            return JSON.parse(body)
        },
    }

    // ── Stripe Identity ──────────────────────────────────────────────────────
    //
    // Verification sessions as Stripe returns them. The sensitive fields (date
    // of birth, document number, expiry) come back only when the request
    // expands them, and Stripe refuses that request once the 48 hours are up:
    // `sensitiveExpired` simulates that. (Which key made the request can't be
    // told apart here: every Stripe client is this one fake.)
    identitySessions = new Map<string, any>()
    sensitiveExpired = false
    fileLinksMade: string[] = []

    /** A verified session for a user, with the licence Stripe read off it. */
    seedVerifiedIdentity(o: { userId: string; licenseNumber: string; dob?: string; expires?: string; createdAt?: Date }): string {
        const id = nextId('vs')
        const toParts = (d: string) => { const [year, month, day] = d.split('-').map(Number); return { year, month, day } }
        this.identitySessions.set(id, {
            id,
            object: 'identity.verification_session',
            status: 'verified',
            livemode: false,
            metadata: { userId: o.userId },
            verified_outputs: {
                first_name: 'Gina', last_name: 'Guest', address: { line1: '1 Main St', city: 'Saint Paul', state: 'MN', postal_code: '55101', country: 'US' },
                __dob: toParts(o.dob ?? '1990-04-05'),
            },
            last_verification_report: {
                id: nextId('vr'),
                created: Math.floor((o.createdAt ?? new Date()).getTime() / 1000),
                document: {
                    type: 'driving_license', issuing_country: 'US', first_name: 'Gina', last_name: 'Guest',
                    issued_date: { year: 2022, month: 1, day: 2 }, address: null,
                    files: ['file_front', 'file_back'],
                    __number: o.licenseNumber, __expiration_date: toParts(o.expires ?? '2030-04-05'),
                },
                selfie: { selfie: 'file_selfie', document: 'file_front', status: 'verified' },
            },
        })
        return id
    }

    /** The params of every verification session created. */
    identityCreated: any[] = []

    identity = {
        verificationSessions: {
            create: async (params: any) => {
                this.identityCreated.push(params)
                const id = nextId('vs')
                const session = { id, status: 'requires_input', url: `https://verify.stripe.test/${id}`, metadata: params.metadata, options: params.options }
                this.identitySessions.set(id, session)
                return structuredClone(session)
            },
            retrieve: async (id: string, opts?: { expand?: string[] }) => {
                this.calls.push(`identity.retrieve:${id}`)
                const s = this.identitySessions.get(id)
                if (!s) return { id, status: 'requires_input', metadata: {} }
                if (!s.verified_outputs) return structuredClone(s) // not verified yet: nothing to expand
                const expand = opts?.expand ?? []
                const sensitive = expand.some(e => ['verified_outputs.dob', 'last_verification_report.document.number', 'last_verification_report.document.expiration_date'].includes(e))
                if (sensitive && this.sensitiveExpired) {
                    throw new StripeError('Sensitive verification results are only available for 48 hours.', 'StripePermissionError')
                }
                const out = structuredClone(s)
                const { __dob, ...outputs } = out.verified_outputs
                const { __number, __expiration_date, ...doc } = out.last_verification_report.document
                out.verified_outputs = expand.some(e => e.startsWith('verified_outputs')) ? outputs : null
                if (expand.includes('verified_outputs.dob')) out.verified_outputs = { ...outputs, dob: __dob }
                const report = { ...out.last_verification_report, document: doc }
                if (expand.includes('last_verification_report.document.number')) report.document.number = __number
                if (expand.includes('last_verification_report.document.expiration_date')) report.document.expiration_date = __expiration_date
                out.last_verification_report = expand.some(e => e.startsWith('last_verification_report')) ? report : report.id
                return out
            },
        },
    }

    fileLinks = {
        create: async (params: { file: string; expires_at: number }) => {
            this.fileLinksMade.push(params.file)
            return { id: nextId('link'), url: `https://files.stripe.test/${params.file}`, expires_at: params.expires_at }
        },
    }

    /** Total refunded on a payment, in dollars. */
    refundedOn(intentId: string): number {
        return (this.intents.get(intentId)?.latest_charge?.amount_refunded ?? 0) / 100
    }
}
