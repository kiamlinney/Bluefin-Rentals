// The upload script's decisions (scripts/car-photo-plan.ts): which files are
// photos, which get converted, how far a crop may go, the sizes made, when a
// converted copy is reused, and the gallery order. The ffmpeg/sips steps
// themselves were checked by hand on 2026-10-29: rotation tags, sRGB, colour
// within 1/255.

import { describe, expect, it } from 'vitest'
import {
    MAX_CROP_LOSS, WIDTH_1X, WIDTH_2X, cropLoss, cropTooBig, isFresh, keptPaths, leftovers, needsConversion, orderPhotos,
    outputWidths, readFolder,
} from '../scripts/car-photo-plan.ts'
import { PHOTO_VERSIONS, carImage2xUrl, carImageUrl, carPhotoFolder } from '../src/lib/car-images.ts'

const SLOTS = ['main.avif', 'top_left.avif', 'top_right.avif', 'bottom_left.avif', 'bottom_right.avif']

describe('readFolder', () => {
    it('reads Turo exports and originals, skipping dotfiles and the cache', () => {
        const photos = readFolder('Prius', [...SLOTS.slice(1), 'main.JPG', '1.heic', '2.avif', '.DS_Store', '.converted'])
        expect(photos.find((p) => p.name === 'main')).toEqual({ name: 'main', file: 'main.JPG', kind: 'original' })
        expect(photos.find((p) => p.name === '1')?.kind).toBe('original')
        expect(photos.find((p) => p.name === '2')?.kind).toBe('web')
        expect(photos).toHaveLength(7)
    })

    it("refuses Turo's download names, naming each file", () => {
        expect(() => readFolder('Fusion Hybrid', [...SLOTS, '9xnHTjgzSWObnrH9aVcAeQ.avif']))
            .toThrow(/9xnHTjgzSWObnrH9aVcAeQ\.avif: rename it/)
    })

    it("accepts Finder's batch-rename names, which start with a space", () => {
        const photos = readFolder('Prius', [...SLOTS, ' 1.JPG'])
        expect(photos.find((p) => p.file === ' 1.JPG')?.name).toBe('1')
    })

    it('refuses two files with the same name, so a replaced photo is never ambiguous', () => {
        expect(() => readFolder('Prius', [...SLOTS, 'main.jpg'])).toThrow(/main\.jpg and main\.avif are both "main"/)
    })

    it('refuses a missing slot and an unreadable file type', () => {
        expect(() => readFolder('Prius', SLOTS.slice(1))).toThrow(/missing main/)
        expect(() => readFolder('Prius', [...SLOTS, 'notes.txt'])).toThrow(/notes\.txt: not a photo type/)
    })
})

describe('needsConversion', () => {
    it('uploads a Turo-sized AVIF untouched and converts everything else', () => {
        expect(needsConversion({ name: '1', file: '1.avif', kind: 'web' }, WIDTH_1X)).toBe(false)
        expect(needsConversion({ name: '1', file: '1.avif', kind: 'web' }, 1240)).toBe(false) // the Cherokee
        expect(needsConversion({ name: '1', file: '1.avif', kind: 'web' }, WIDTH_1X + 1)).toBe(true)
        expect(needsConversion({ name: '1', file: '1.jpg', kind: 'original' }, 800)).toBe(true)
    })
})

describe('cropLoss', () => {
    it('lets a 3:2 camera shot and a 4:3 phone shot through, refuses an upright one', () => {
        expect(cropLoss({ width: 6000, height: 4000 }, { width: 6000, height: 3600 })).toBeCloseTo(0.1)
        expect(cropTooBig(cropLoss({ width: 6000, height: 4000 }, { width: 6000, height: 3600 }))).toBe(false)
        expect(cropTooBig(cropLoss({ width: 4032, height: 3024 }, { width: 4032, height: 2418 }))).toBe(false)
        // An upright shot stored sideways with a rotation tag: same area either way.
        expect(cropTooBig(cropLoss({ width: 4032, height: 3024 }, { width: 3024, height: 1814 }))).toBe(true)
        // 16:10 -> 5:3 crops the sides instead: 4% gone.
        expect(cropTooBig(cropLoss({ width: 1920, height: 1200 }, { width: 1920, height: 1152 }))).toBe(false)
        expect(MAX_CROP_LOSS).toBe(0.2)
    })
})

describe('outputWidths', () => {
    it('makes 1242 and 2484 from a big original', () => {
        expect(outputWidths(6000)).toEqual({ w1x: WIDTH_1X, w2x: WIDTH_2X })
    })

    it('never upscales, and keeps the encoder on even sizes', () => {
        expect(outputWidths(1601)).toEqual({ w1x: WIDTH_1X, w2x: 1600 })
        expect(outputWidths(WIDTH_1X)).toEqual({ w1x: WIDTH_1X, w2x: null })
        expect(outputWidths(901)).toEqual({ w1x: 900, w2x: null })
    })
})

describe('isFresh', () => {
    it('reuses converted copies only while both exist and are newer than the source', () => {
        expect(isFresh(100, [200, 200])).toBe(true)
        expect(isFresh(300, [200, 200])).toBe(false) // the original was replaced
        expect(isFresh(100, [200, null])).toBe(false) // an @2x went missing
    })
})

describe('photo versions', () => {
    it('keeps version 1 in the car folder and moves later sets into their own', () => {
        expect(carPhotoFolder(1)).toBe('car_1')
        expect(carImageUrl(1, 'main.avif')).toMatch(/\/car-gallery\/car_1\/main\.avif$/)
        expect(carPhotoFolder('8')).toBe(`car_8/v${PHOTO_VERSIONS[8]}`) // ids arrive as strings from the slug
        expect(carImage2xUrl(8, 'top_left.avif')).toMatch(new RegExp(`/car_8/v${PHOTO_VERSIONS[8]}/top_left@2x\\.avif$`))
    })
})

describe('leftovers', () => {
    const order = ['main', '1']

    it("deletes the old set and stray files, keeps both copies of the current set", () => {
        const stored = ['car_8/main.avif', 'car_8/main@2x.avif', 'car_8/13.avif',
            'car_8/v2/main.avif', 'car_8/v2/main@2x.avif', 'car_8/v2/1.avif', 'car_8/v2/1@2x.avif', 'car_8/v2/9.avif']
        expect(leftovers(8, stored, 'car_8/v2', order)).toEqual(
            ['car_8/13.avif', 'car_8/main.avif', 'car_8/main@2x.avif', 'car_8/v2/9.avif'],
        )
    })

    it("never reaches outside the car's own folder, or touches Supabase's folder marker", () => {
        expect(leftovers(8, ['car_80/main.avif', 'car_1/main.avif', 'car_8/x.avif', 'car_8/.emptyFolderPlaceholder'], 'car_8', order))
            .toEqual(['car_8/x.avif'])
    })

    it('keeps an @2x the current set needs even when it is the only thing stored', () => {
        expect(keptPaths('car_8', order).has('car_8/1@2x.avif')).toBe(true)
        expect(leftovers(8, ['car_8/1@2x.avif'], 'car_8', order)).toEqual([])
    })
})

describe('orderPhotos', () => {
    it('keeps main ahead of the run for the first sets, so their live order never changes', () => {
        // The Cherokee as live since September: bottom_left is 1.
        const names = ['main', 'top_left', 'top_right', 'bottom_left', 'bottom_right', '2', '3', '5', '6', '7', '9', '11']
        expect(orderPhotos('Cherokee', names)).toEqual(
            ['main', 'bottom_left', '2', '3', 'top_right', '5', '6', '7', 'top_left', '9', 'bottom_right', '11'],
        )
    })

    it('otherwise counts main as position 1, and the corners fill the other holes', () => {
        // The CX5 as Liam named it, 2026-11-05: bottom_right is 12th.
        const names = ['main', 'top_left', 'top_right', 'bottom_left', 'bottom_right', '3', '4', '6', '7', '9', '10', '11', '13']
        expect(orderPhotos('CX5', names)).toEqual(
            ['main', 'bottom_left', '3', '4', 'top_right', '6', '7', 'top_left', '9', '10', '11', 'bottom_right', '13'],
        )
        // A corner can be last: the Prius's bottom_right is 10th, after 9.
        expect(orderPhotos('Prius', ['main', 'top_left', 'top_right', 'bottom_left', 'bottom_right', '2', '5', '6', '8', '9']))
            .toEqual(['main', '2', 'bottom_left', 'top_right', '5', '6', 'top_left', '8', '9', 'bottom_right'])
    })

    it('throws rather than guessing when the holes are wrong', () => {
        const names = ['main', 'top_left', 'top_right', 'bottom_left', 'bottom_right', '1', '2', '3']
        expect(() => orderPhotos('Civic', [...names, '9'])).toThrow(/expected 4 gaps/)
        expect(() => orderPhotos('Prius', [...names, '12'])).toThrow(/expected 5 gaps/)
    })
})
