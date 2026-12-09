// Browser tests (CLAUDE.md, "Browser tests"). Separate from Vitest: these drive
// a real browser against the built site.
//
//   npm run test:smoke       read-only pages, desktop Chrome + iPhone-sized WebKit
//   npm run test:e2e         a real checkout, paid in the e2e Stripe sandbox
//   npm run test:smoke:live  the smoke suite against https://rentbluefin.com
//
// Locally the site is built and served on :4173 (e2e/server.ts) against the
// local database in e2e/supabase, never the dev server on :5173.
import { defineConfig, devices } from '@playwright/test'
import { E2E_ORIGIN } from './e2e/env.ts'

const liveUrl = process.env.E2E_BASE_URL

export default defineConfig({
    testDir: 'e2e',
    fullyParallel: false,
    workers: 1,
    forbidOnly: Boolean(process.env.CI),
    retries: process.env.CI ? 1 : 0,
    reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
    timeout: 60_000,
    use: {
        baseURL: liveUrl ?? E2E_ORIGIN,
        trace: 'retain-on-failure',
        screenshot: 'only-on-failure',
    },
    webServer: liveUrl ? undefined : {
        command: 'node --experimental-strip-types --no-warnings e2e/server.ts',
        url: E2E_ORIGIN,
        timeout: 240_000,
        reuseExistingServer: !process.env.CI,
        stdout: 'pipe',
    },
    projects: [
        {
            name: 'smoke-desktop',
            testMatch: /smoke\.spec\.ts/,
            use: { ...devices['Desktop Chrome'] },
        },
        {
            // 390×664: an iPhone's height with Safari's toolbars taken off,
            // the size CLAUDE.md says phone layouts are checked at.
            name: 'smoke-phone',
            testMatch: /smoke\.spec\.ts/,
            use: { ...devices['iPhone 13'], viewport: { width: 390, height: 664 } },
        },
        {
            // Rounds of requests per owners' page (e2e/speed.spec.ts). Runs with
            // npm run test:smoke, never against the live site: it makes accounts.
            name: 'speed',
            testMatch: /speed\.spec\.ts/,
            use: { ...devices['Desktop Chrome'] },
        },
        {
            name: 'checkout',
            testMatch: /checkout\.spec\.ts/,
            use: { ...devices['Desktop Chrome'] },
        },
    ],
})
