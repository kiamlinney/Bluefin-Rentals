import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { MONA_SANS_FILES, MONA_SANS_LATIN_URL } from '../src/lib/fonts'
import { siteImageUrl } from '../src/lib/car-images'

// Mona Sans is served from our own `site` bucket (src/lib/fonts.ts), declared
// in src/index.css, and its latin file is preloaded in __root.tsx. CSS can't
// import the TypeScript list, so this keeps the three in step: a preload that
// names a different file than the stylesheet downloads the font twice.

const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8')
const root = readFileSync(new URL('../src/routes/__root.tsx', import.meta.url), 'utf8')

const fontFaces = [...css.matchAll(/@font-face\s*{([^}]*)}/g)].map(m => m[1])
const monaSansFaces = fontFaces.filter(body => /font-family:\s*"Mona Sans";/.test(body))

describe('Mona Sans', () => {
    it('is declared once per file, from our bucket', () => {
        const urls = monaSansFaces.map(body => body.match(/url\("([^"]+)"\)/)?.[1])
        expect(urls.sort()).toEqual(MONA_SANS_FILES.map(siteImageUrl).sort())
    })

    it('preloads the latin file the stylesheet declares', () => {
        expect(MONA_SANS_LATIN_URL).toBe(siteImageUrl('mona-sans-v4-latin.woff2'))
        expect(root).toMatch(/rel: 'preload', href: MONA_SANS_LATIN_URL, as: 'font', type: 'font\/woff2', crossOrigin: 'anonymous'/)
    })

    it('no longer comes from Google Fonts', () => {
        expect(root + css).not.toMatch(/fonts\.(googleapis|gstatic)\.com/)
    })

    it('has a size-matched stand-in in the font stack', () => {
        expect(fontFaces.some(body => /font-family:\s*"Mona Sans Fallback";/.test(body) && /size-adjust:/.test(body))).toBe(true)
        expect(css).toMatch(/--font-sans:\s*"Mona Sans",\s*"Mona Sans Fallback",/)
    })
})
