// Every email shares one frame (`shell` in src/lib/email-template.ts): the cream
// card on a darker cream page, the text logo at the top, the car with the BLUEFIN
// plate above the footer, and a dark version (chosen with the owners, 2026-12-11).
// No colour: the old green header and button, and the cool greys, are gone.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CARD_BG, PAGE_BG, shell } from '@/lib/email-template'

const ROOT = new URL('..', import.meta.url).pathname
// The green, and the grey page, text and lines the emails used before.
const OLD_COLOURS = ['#0f4d1c', '#111827', '#6b7280', '#e5e7eb', '#f3f4f6']

describe('email frame', () => {
    const html = shell({ bodyRows: '<tr><td>Hello</td></tr>', footerNote: 'A note.' })

    it('puts the logo at the top and the plate car at the bottom, in both versions', () => {
        const order = ['logo-light-v1.png', 'logo-dark-v1.png', 'Hello', 'car-light-v1.png', 'car-dark-v1.png', 'A note.']
        const at = order.map(part => html.indexOf(part))
        expect(at.every(i => i >= 0)).toBe(true)
        expect([...at].sort((a, b) => a - b)).toEqual(at)
    })

    it('loads its pictures from Storage, never from the site', () => {
        // Gmail fetches pictures from its own servers, which can't reach a laptop:
        // logos addressed from SITE_URL broke in every email sent from the dev
        // server, and on the live site until a deploy (2026-12-11).
        const sources = [...html.matchAll(/<img[^>]* src="([^"]+)"/g)].map(m => m[1])
        expect(sources).toHaveLength(4)
        for (const src of sources) expect(src).toMatch(/^https:\/\/[a-z]+\.supabase\.co\/storage\/v1\/object\/public\/site\/email-/)
    })

    it('makes every picture a link, so Gmail adds no download button over it', () => {
        const pictures = html.match(/<img[^>]*>/g) ?? []
        const linked = html.match(/<a href="[^"]+"[^>]*><img[^>]*>(<!--\[if !mso\]><!-->)?<img[^>]*>(<!--<!\[endif\]-->)?<\/a>/g) ?? []
        expect(pictures).toHaveLength(4)
        expect(linked).toHaveLength(2)
    })

    it('is a cream card on a darker cream page', () => {
        // The site's Birch Paper (cream-50) and Birch Shade (cream-100).
        expect([CARD_BG, PAGE_BG]).toEqual(['#f7f5ef', '#efece4'])
        expect(html).toContain(`background:${PAGE_BG}`)
        expect(html).toContain(`background:${CARD_BG}`)
    })

    it('shows the dark pictures only to clients that ask for the dark version', () => {
        expect(html).toContain('<meta name="color-scheme" content="light dark">')
        expect(html).toMatch(/@media \(prefers-color-scheme: dark\)[\s\S]*\.bf-dark \{ display: block !important; \}/)
        // Hidden inline, and kept from Outlook on Windows, which ignores display:none.
        for (const dark of html.match(/<img class="bf-dark"[^>]*>/g) ?? []) expect(dark).toContain('display:none')
        expect(html.match(/<!--\[if !mso\]><!--><img class="bf-dark"/g)).toHaveLength(2)
    })

    it('leaves the old green and greys out of every email', () => {
        const offenders = readdirSync(join(ROOT, 'src/lib'))
            .filter(name => /email.*\.ts$/.test(name))
            .flatMap(name => {
                const text = readFileSync(join(ROOT, 'src/lib', name), 'utf8').toLowerCase()
                return OLD_COLOURS.filter(colour => text.includes(colour)).map(colour => `${name}: ${colour}`)
            })
        expect(offenders).toEqual([])
    })
})
