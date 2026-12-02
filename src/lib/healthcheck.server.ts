// src/lib/healthcheck.server.ts
//
// Tells healthchecks.io how each scheduled run went, so a broken job reaches us
// by an alert that doesn't depend on our own Gmail. That's the point: when the
// Gmail token was revoked (password change, 2026-11-30), the Turo sync failed
// every 15 minutes and nothing could email anyone about it.
//
// Each job has its own check, whose ping URL is an environment variable set in
// Railway only, so a run on a laptop never reports for production:
//   HEALTHCHECK_TURO_SYNC_URL       /api/cron/sync-turo
//   HEALTHCHECK_PAYMENTS_SWEEP_URL  /api/cron/payments
// Unset means no pings. A ping to the URL is a success, to `<url>/fail` a failure, and
// healthchecks.io also alerts when no ping arrives in time (the site is down, the
// cron job stopped). The body is a short reason and never carries guest data: no
// names, emails or booking ids, only what to do about it.

const PING_TIMEOUT_MS = 5000

export type HealthcheckOutcome = { ok: true } | { ok: false; reason: string }

/** Never throws: a monitoring hiccup must not fail the job it monitors. */
export async function pingHealthcheck(url: string | undefined, outcome: HealthcheckOutcome): Promise<void> {
    if (!url) return
    const target = outcome.ok ? url : `${url.replace(/\/+$/, '')}/fail`
    try {
        await fetch(target, {
            method: 'POST',
            body: outcome.ok ? '' : outcome.reason,
            signal: AbortSignal.timeout(PING_TIMEOUT_MS),
        })
    } catch (err) {
        console.warn('[healthcheck] ping failed', err instanceof Error ? err.message : err)
    }
}

/**
 * Why the Turo sync failed, in words that say what to do. Google answers
 * `invalid_grant` when the refresh token is revoked, which a change of the
 * bluefinbiz Gmail password does. Anything else points to the logs, so no
 * error text (which could quote a row) leaves the server.
 */
export function turoSyncFailureReason(message: string): string {
    if (/invalid_grant/i.test(message)) {
        return 'Gmail access was revoked (invalid_grant), usually because the Gmail password changed. ' +
            'Run `node scripts/gmail-refresh-token.mjs`, put the new GMAIL_REFRESH_TOKEN in Railway and .env, ' +
            'then press "Sync Turo (last 30 days)" on the admin calendar. Site emails are down until then too.'
    }
    return 'The Turo sync failed. The error is in Railway\'s logs ("Turo sync failed:").'
}
