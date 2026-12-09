// The production server (`npm run start`, and Railway). It does what
// `srvx serve --prod --entry dist/server/server.js --static ../client` did:
// serve the built files from dist/client, hand every other request to the
// app, log each request. Plus one thing that command couldn't: a Cache-Control
// header on the files (server/cache-policy.mjs).
//
// Why our own script: the srvx command runs its file server before any
// middleware the app could add, and returns the file straight away, so there
// was no way to put a header on it.

import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { serve } from 'srvx'
import { serveStatic } from 'srvx/static'
import { log } from 'srvx/log'
import { cacheControlFor } from './cache-policy.mjs'

// Before the app is loaded: React and the router pick their production build
// from it when first imported. The srvx command set it the same way.
process.env.NODE_ENV ||= 'production'

// As the srvx command did in production: .env.production, then .env, from the
// folder it's run in, if they exist. A variable already set wins, so on Railway
// (no such files; its own variables) this does nothing. Locally it's what lets
// `npm run start` find the Supabase and Stripe keys.
for (const file of ['.env.production', '.env']) {
    if (existsSync(file)) process.loadEnvFile(file)
}

const { default: app } = await import('../dist/server/server.js')

const clientDir = fileURLToPath(new URL('../dist/client', import.meta.url))
const files = serveStatic({ dir: clientDir })

/** A built file if there is one, with its cache header; otherwise the app. */
async function staticFiles(request, next) {
    const response = await files(request, () => undefined)
    if (!response) return next()
    response.headers.set('Cache-Control', cacheControlFor(new URL(request.url).pathname))
    return response
}

const server = serve({
    // PORT comes from the environment (Railway sets it; 3000 otherwise).
    // Never pass a port here, or Railway can't route traffic.
    fetch: (request) => app.fetch(request),
    middleware: [log(), staticFiles],
    gracefulShutdown: true,
    error(error) {
        console.error(error)
        return new Response(
            '<!DOCTYPE html><html><head><title>Server Error</title></head><body><h1>Server Error</h1><p>Something went wrong while processing your request.</p></body></html>',
            { status: 500, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
        )
    },
})

await server.ready()
console.log(`Static files: ${clientDir}`)
