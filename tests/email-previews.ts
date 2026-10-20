// Keeps a copy of every email the suite sends, for `npm run emails`
// (scripts/email-previews.mjs builds the page you open).
//
// Off unless EMAIL_PREVIEW_DIR is set, so `npm test` writes nothing. Called
// from the sendEmail stand-in in tests/setup.ts, after a send that went
// through: an email the fake Gmail refused was never sent, so it isn't shown.

import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { expect } from 'vitest'
import { ADMIN_EMAIL } from './harness'

type Outbound = { to: string; subject: string; text?: string; html?: string; priority?: 'high' }

// The email functions an email passed through on its way out, innermost
// first: an exported send…/notify… function in src/. Which template it was
// is the innermost; the rest are the callers that chose to send it.
function sendersFromStack(stack: string): string[] {
    const names: string[] = []
    for (const line of stack.split('\n')) {
        const frame = line.match(/at (?:async )?(?:[\w$]+\.)?((?:send|notify)[A-Z][\w$]*) \((.*?):\d+:\d+\)/)
        if (frame && frame[2].includes('/src/') && !names.includes(frame[1])) names.push(frame[1])
    }
    return names
}

// The email's wording with the parts that change every send (ids, dates,
// amounts, codes) taken out, so the page can show each version of a template
// once: the five pickup messages share a subject but not their wording.
function wordingOf(msg: Outbound): string {
    const body = msg.text ?? (msg.html ?? '').replace(/<[^>]+>/g, ' ')
    const normalized = `${msg.subject}\n${body}`
        .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '')
        // The short reservation number, "#20AB437A".
        .replace(/#[0-9A-F]{8}\b/g, '')
        .replace(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*\b/g, 'DAY')
        .replace(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\b/g, 'MONTH')
        .replace(/\b(AM|PM|am|pm)\b/g, '')
        .replace(/\d+/g, '#')
        .replace(/\s+/g, ' ')
    return createHash('sha1').update(normalized).digest('hex').slice(0, 12)
}

const escape = (value: string) =>
    value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export function recordEmailPreview(msg: Outbound): void {
    const dir = process.env.EMAIL_PREVIEW_DIR
    if (!dir) return

    const id = randomUUID()
    mkdirSync(join(dir, 'emails'), { recursive: true })
    const html = msg.html ?? `<!doctype html><pre style="white-space:pre-wrap;font:14px/1.5 monospace;padding:16px">${escape(msg.text ?? '')}</pre>`
    writeFileSync(join(dir, 'emails', `${id}.html`), html)

    const state = expect.getState()
    appendFileSync(join(dir, 'emails.jsonl'), JSON.stringify({
        id,
        to: msg.to,
        audience: msg.to === ADMIN_EMAIL ? 'owners' : 'guest',
        subject: msg.subject,
        priority: msg.priority ?? null,
        hasHtml: Boolean(msg.html),
        wording: wordingOf(msg),
        senders: sendersFromStack(new Error().stack ?? ''),
        testFile: state.testPath ? relative(process.cwd(), state.testPath) : null,
        testName: state.currentTestName ?? null,
    }) + '\n')
}
