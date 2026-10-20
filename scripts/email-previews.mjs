// npm run emails: every email the site sends, as a page you can click through.
//
// Runs the whole test suite with EMAIL_PREVIEW_DIR set, so the fake Gmail in
// tests/setup.ts keeps a copy of each email (tests/email-previews.ts). Then it
// builds email-previews/index.html: one entry per email, grouped by the
// function that sends it, with the email itself on the right. Nothing is sent.
//
// It ends with the email functions no test triggered. Those are the emails
// this page can't show you; adding a test that sends one makes it appear.
//
//     npm run emails              # runs, then opens the page
//     npm run emails -- --no-open

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const OUT = join(ROOT, 'email-previews')

rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })

console.log('Running the test suite and keeping every email it sends…\n')
const run = spawnSync('npx', ['vitest', 'run', '--reporter=dot'], {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, EMAIL_PREVIEW_DIR: OUT },
})
const testsPassed = run.status === 0

const log = join(OUT, 'emails.jsonl')
const emails = existsSync(log)
    ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
    : []

// Every exported send…/notify… function in a file that sends email, so the
// page can say which ones no test reached.
const LIB = join(ROOT, 'src', 'lib')
const allSenders = []
for (const file of readdirSync(LIB).filter(f => f.endsWith('.ts') && f !== 'email.ts')) {
    const source = readFileSync(join(LIB, file), 'utf8')
    if (!source.includes("from './email'")) continue
    for (const m of source.matchAll(/export async function ((?:send|notify)[A-Z]\w*)/g)) {
        allSenders.push({ name: m[1], file: `src/lib/${file}` })
    }
}
// A function nothing in src/ calls can't send anything, so it's listed apart
// from the gaps rather than as one.
const srcFiles = []
const walk = dir => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) walk(path)
        else if (/\.tsx?$/.test(entry.name)) srcFiles.push(readFileSync(path, 'utf8'))
    }
}
walk(join(ROOT, 'src'))
const isCalled = name => srcFiles.some(source =>
    source.split('\n').some(line => line.includes(`${name}(`) && !line.includes(`function ${name}(`)))

const reached = new Set(emails.flatMap(e => e.senders))
const unused = allSenders.filter(s => !reached.has(s.name) && !isCalled(s.name))
const unreached = allSenders.filter(s => !reached.has(s.name) && !unused.includes(s))

// One entry per distinct email: same template, same audience, same wording
// once names, dates and amounts are set aside (tests/email-previews.ts). The
// rest are counted, so a template every test triggers doesn't bury the others.
const groups = new Map()
for (const email of emails) {
    const template = email.senders[0] ?? 'unknown'
    if (!groups.has(template)) groups.set(template, new Map())
    const key = `${email.audience}|${email.wording}`
    const entries = groups.get(template)
    if (entries.has(key)) entries.get(key).count++
    else entries.set(key, { ...email, count: 1 })
}

const fileOf = name => allSenders.find(s => s.name === name)?.file ?? ''
const esc = value => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const sortedGroups = [...groups.entries()].sort(([a], [b]) => fileOf(a).localeCompare(fileOf(b)) || a.localeCompare(b))
const distinct = sortedGroups.reduce((n, [, entries]) => n + entries.size, 0)

const listHtml = sortedGroups.map(([template, entries]) => `
    <section>
        <h2>${esc(template)} <span class="file">${esc(fileOf(template))}</span></h2>
        ${[...entries.values()].map(e => `
        <a href="emails/${e.id}.html" target="preview" data-search="${esc(`${template} ${e.subject} ${e.audience} ${e.testName}`.toLowerCase())}"
           title="${esc(`${e.testFile} › ${e.testName}`)}">
            <span class="badge ${e.audience}">${e.audience === 'owners' ? 'Owners' : 'Guest'}</span>
            ${e.priority === 'high' ? '<span class="badge high">High</span>' : ''}
            <span class="subject">${esc(e.subject)}<span class="test">${esc(e.testName?.split(' > ').pop())}</span></span>
            ${e.count > 1 ? `<span class="count">×${e.count}</span>` : ''}
        </a>`).join('')}
    </section>`).join('')

const unreachedHtml = unreached.length === 0
    ? '<p class="ok">Every email function was triggered by at least one test.</p>'
    : `<div class="missing"><h2>Never sent by any test (${unreached.length})</h2>
        <p>These can't be previewed here until a test triggers them.</p>
        <ul>${unreached.map(s => `<li><code>${esc(s.name)}</code> <span class="file">${esc(s.file)}</span></li>`).join('')}</ul></div>`
const unusedHtml = unused.length === 0 ? '' : `<p class="unused">Not called anywhere in the site, so they never send:
    ${unused.map(s => `<code>${esc(s.name)}</code> <span class="file">${esc(s.file)}</span>`).join(', ')}</p>`

const first = sortedGroups[0] ? [...sortedGroups[0][1].values()][0] : null

writeFileSync(join(OUT, 'index.html'), `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Bluefin email previews</title>
<style>
    * { box-sizing: border-box }
    body { margin: 0; font: 14px/1.4 -apple-system, Helvetica, Arial, sans-serif; color: #111827; display: flex; height: 100vh }
    aside { width: 440px; flex-shrink: 0; overflow-y: auto; border-right: 1px solid #e5e7eb; background: #f9fafb; padding: 16px }
    main { flex: 1; display: flex }
    iframe { flex: 1; border: 0; background: #f3f4f6 }
    h1 { font-size: 18px; margin: 0 0 4px }
    .summary { color: #6b7280; margin: 0 0 12px }
    .warn { background: #fef3c7; color: #92400e; padding: 8px 10px; border-radius: 6px; margin: 0 0 12px }
    input { width: 100%; padding: 8px 10px; border: 1px solid #d1d5db; border-radius: 6px; margin: 0 0 12px; font: inherit }
    h2 { font-size: 13px; margin: 16px 0 6px; font-family: ui-monospace, monospace }
    .file { color: #9ca3af; font-weight: 400; font-size: 11px }
    a { display: flex; gap: 6px; align-items: baseline; padding: 6px 8px; border-radius: 6px; color: inherit; text-decoration: none }
    a:hover { background: #e5e7eb }
    a.active { background: #dbeafe }
    .subject { flex: 1 }
    .test { display: block; color: #9ca3af; font-size: 12px; margin-top: 1px }
    .badge { font-size: 11px; font-weight: 600; padding: 1px 6px; border-radius: 4px; flex-shrink: 0 }
    .badge.guest { background: #dcfce7; color: #166534 }
    .badge.owners { background: #e0e7ff; color: #3730a3 }
    .badge.high { background: #fee2e2; color: #991b1b }
    .count { color: #9ca3af; font-size: 12px }
    .missing { margin-top: 24px; padding: 12px; border: 1px solid #fecaca; background: #fef2f2; border-radius: 8px }
    .missing h2 { margin-top: 0; font-family: inherit; color: #991b1b }
    .missing ul { margin: 0; padding-left: 18px }
    .ok { margin-top: 24px; color: #166534 }
    .unused { margin-top: 12px; color: #6b7280; font-size: 12px }
</style></head>
<body>
<aside>
    <h1>Email previews</h1>
    <p class="summary">${distinct} distinct emails from ${groups.size} email functions, out of ${emails.length} sent by the test suite. Under each subject is the test that sent it, which says what situation the email is for.</p>
    ${testsPassed ? '' : '<p class="warn">Some tests failed, so some emails may be missing or wrong. Run <code>npm test</code> to see why.</p>'}
    <input type="search" placeholder="Filter by subject, function or test" oninput="filter(this.value)">
    ${listHtml}
    ${unreachedHtml}
    ${unusedHtml}
</aside>
<main><iframe name="preview" src="${first ? `emails/${first.id}.html` : 'about:blank'}"></iframe></main>
<script>
    const links = [...document.querySelectorAll('aside a')]
    links[0]?.classList.add('active')
    links.forEach(a => a.addEventListener('click', () => {
        links.forEach(l => l.classList.remove('active'))
        a.classList.add('active')
    }))
    function filter(q) {
        q = q.toLowerCase()
        links.forEach(a => { a.style.display = a.dataset.search.includes(q) ? '' : 'none' })
        document.querySelectorAll('aside section').forEach(s => {
            s.style.display = [...s.querySelectorAll('a')].some(a => a.style.display !== 'none') ? '' : 'none'
        })
    }
</script>
</body></html>`)

const index = join(OUT, 'index.html')
console.log(`\n${distinct} distinct emails from ${groups.size} email functions (${emails.length} sent in total).`)
if (unreached.length) console.log(`Never sent by any test: ${unreached.map(s => s.name).join(', ')}`)
if (unused.length) console.log(`Not called anywhere in the site: ${unused.map(s => s.name).join(', ')}`)
if (!testsPassed) console.log('Some tests failed; the previews may be incomplete.')
console.log(`\nOpen ${index}`)

if (!process.argv.includes('--no-open') && process.platform === 'darwin') {
    spawnSync('open', [index])
}
process.exit(testsPassed ? 0 : 1)
