// Builds the site and serves the production build on :4173 for the browser
// tests, against the local database and the e2e Stripe sandbox (e2e/env.ts).
// Playwright starts it (playwright.config.ts → webServer); it isn't meant to be
// run by hand, though `node --experimental-strip-types e2e/server.ts` works.
//
// The build goes to dist/, the same place `npm run build` writes. Run
// `npm run build` again before `npm run start` if you want the real setup back.
//
// With real Stripe keys it also runs `stripe listen`, forwarding the sandbox's
// events to this server, so the webhook path runs exactly as in production.

import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import {
    assertSafe, assertSchemaMatchesTypes, E2E_ORIGIN, e2eStripe, localSupabase, ROOT, serverEnv,
} from './env.ts'

const supabase = localSupabase()
const stripe = e2eStripe()
assertSafe(supabase, stripe)
assertSchemaMatchesTypes()

const children: ChildProcess[] = []
function stopAll() {
    for (const child of children) child.kill('SIGTERM')
}
process.on('SIGINT', () => { stopAll(); process.exit(130) })
process.on('SIGTERM', () => { stopAll(); process.exit(143) })
process.on('exit', stopAll)

let webhookSecret = 'whsec_placeholder'
if (stripe.real) {
    webhookSecret = execFileSync(
        'stripe', ['listen', '--api-key', stripe.secretKey, '--print-secret'],
        { encoding: 'utf8' },
    ).trim()
    const listener = spawn(
        'stripe',
        ['listen', '--api-key', stripe.secretKey, '--forward-to', `${E2E_ORIGIN}/api/stripe-webhook`],
        { stdio: ['ignore', 'inherit', 'inherit'] },
    )
    children.push(listener)
}

const env = { ...process.env, ...serverEnv(supabase, stripe, webhookSecret) }

if (!process.argv.includes('--no-build')) {
    execFileSync('npx', ['vite', 'build'], { cwd: ROOT, env, stdio: 'inherit' })
}

// The same start script as production (server/start.mjs), so the tests see
// its cache headers too. Run from inside dist/, where there's no .env for it to
// load. The variables above win over a .env anyway; this is belt and braces.
const server = spawn(
    process.execPath,
    [`${ROOT}server/start.mjs`],
    { cwd: `${ROOT}dist`, env, stdio: 'inherit' },
)
children.push(server)
server.on('exit', code => {
    stopAll()
    process.exit(code ?? 1)
})
