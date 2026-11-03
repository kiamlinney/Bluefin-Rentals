/**
 * Converts car photos where needed and uploads them to the `car-gallery` bucket.
 *
 *   node --experimental-strip-types --env-file=.env scripts/upload-car-images.ts [Folder ...] [flags]
 *
 *   Folder ...      only these cars (folder names below); default every car
 *   --dry-run       say what would be converted and uploaded; touch nothing
 *   --convert-only  convert, but don't upload (look at the results in .converted/ first)
 *   --force         re-convert even photos whose converted copy is up to date
 *   --prune         upload nothing; delete stored photos the current set doesn't use
 *                   (with --dry-run: list them)
 *
 * **Replacing a car's photos:** bump its number in `PHOTO_VERSIONS`
 * (`src/lib/car-images.ts`), swap the files in its folder, run this, run the
 * SQL it prints, deploy, then run it with `--prune`. The new set goes to a new
 * folder (`car_8/v2/`), so the live site keeps the old set intact until the
 * deploy. `--prune` refuses a car until its row and the live site both show
 * the current set, so it can't delete a photo anything still shows.
 *
 * Each car's folder can hold two kinds of photo, named `main`, the four corners
 * and numbers (`car-photo-plan.ts#readFolder`):
 *
 * - **Turo exports** (`.avif`, 1242 wide) are uploaded untouched. They're
 *   already lossy and the right size, so re-encoding would only lose quality.
 * - **Originals** (camera `.jpg`, phone `.heic`, `.png`, or an `.avif` bigger
 *   than Turo's) are converted the way Turo does it: turned upright, colour
 *   converted to sRGB, centre-cropped to 5:3, resized and saved as AVIF, with
 *   the camera and location metadata dropped. Needs `ffmpeg` (Homebrew) and
 *   macOS's `sips`. The results are kept in `<Folder>/.converted/`, and a
 *   re-run only converts photos that are new or have changed since.
 *
 * Every photo is uploaded twice: `name.avif` at 1242 wide and `name@2x.avif` at
 * up to 2484, which the car page asks for on desktop screens (`CarPhoto`). A
 * Turo export has nothing sharper to give, so its `@2x` is the same file. Every
 * photo having both names is what lets the site ask for `@2x` without knowing
 * where each photo came from.
 *
 * Why upload from a script at all rather than the Supabase dashboard: the
 * dashboard uploader sets its own `Cache-Control` and gives you no way to change
 * it. `cacheControl` below is a year.
 *
 * Safe to re-run: uploads are `upsert`, so a partial run just resumes.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
    WIDTH_1X, cropLoss, cropTooBig, isFresh, leftovers, needsConversion, orderPhotos, outputWidths, readFolder,
    type SourcePhoto,
} from './car-photo-plan.ts'
import { carImageUrl, carPhotoFolder } from '../src/lib/car-images.ts'

const BUCKET = 'car-gallery'
/** `--prune` checks the live car page shows the current set before deleting anything. */
const SITE_URL = 'https://rentbluefin.com'
/** Overridable so the script can be tried on a copy of a folder. */
const SOURCE_DIR = process.env.CAR_IMAGES_DIR ?? 'ClaudeFiles/car_images'
const CONVERTED = '.converted'
const CACHE_CONTROL = '31536000' // 1 year, in seconds

/**
 * AV1 quality: lower is better and bigger. 34 made the Prius original 163KB at
 * 1242 wide, inside the 30-190KB of Turo's own files, and side by side it
 * looked as sharp as theirs (2026-10-29).
 */
const CRF = '34'
/** Encoder speed, 0 (slowest, smallest) to 13. 4 takes a few seconds a photo. */
const PRESET = '4'

const SRGB_PROFILE = '/System/Library/ColorSync/Profiles/sRGB Profile.icc'

/**
 * Local folder -> `cars.id`. A new car needs a folder, an entry here, and the
 * SQL this prints.
 */
const FOLDER_TO_CAR_ID: Record<string, number> = {
    Civic: 1,
    Fusion: 3,
    'Fusion Hybrid': 4,
    Cherokee: 5,
    Camry: 7,
    Prius: 8,
    CRV: 9,
    Outback: 10,
    Corolla: 11,
    CX5: 14,
}

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const convertOnly = args.includes('--convert-only')
const force = args.includes('--force')
const pruning = args.includes('--prune')
const FLAGS = ['--dry-run', '--convert-only', '--force', '--prune']
const unknownFlags = args.filter((a) => a.startsWith('--') && !FLAGS.includes(a))
const chosen = args.filter((a) => !a.startsWith('--'))

if (unknownFlags.length) fail(`Unknown flag ${unknownFlags.join(', ')}`)
if (pruning && (convertOnly || force)) fail('--prune only deletes; run it on its own (or with --dry-run)')
const unknownFolders = chosen.filter((f) => !(f in FOLDER_TO_CAR_ID))
if (unknownFolders.length) {
    fail(`No car folder called ${unknownFolders.map((f) => `"${f}"`).join(', ')}. ` +
        `Known: ${Object.keys(FOLDER_TO_CAR_ID).join(', ')}`)
}

const uploading = !dryRun && !convertOnly && !pruning
const url = process.env.SUPABASE_URL
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
if ((uploading || pruning) && (!url || !serviceKey)) {
    fail('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY. Run with --env-file=.env')
}
const supabase: SupabaseClient | null = uploading || pruning ? createClient(url!, serviceKey!) : null

function fail(message: string): never {
    console.error(message)
    process.exit(1)
}

function run(cmd: string, cmdArgs: string[]): string {
    try {
        // SVT_LOG=1: the AV1 encoder prints a banner per photo otherwise.
        return execFileSync(cmd, cmdArgs, { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, SVT_LOG: '1' } })
    } catch (err: any) {
        if (err.code === 'ENOENT') {
            throw new Error(cmd === 'ffmpeg' ? 'ffmpeg is not installed (brew install ffmpeg)' : `${cmd} not found`)
        }
        throw new Error(`${cmd} failed: ${(err.stderr || err.message).toString().trim().slice(-1000)}`)
    }
}

/** Stored pixel size, before any rotation tag is applied. */
function pixelSize(path: string): { width: number; height: number } {
    const out = run('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', path])
    const width = Number(/pixelWidth: (\d+)/.exec(out)?.[1])
    const height = Number(/pixelHeight: (\d+)/.exec(out)?.[1])
    if (!width || !height) throw new Error(`couldn't read the size of ${path}`)
    return { width, height }
}

function mtime(path: string): number | null {
    return existsSync(path) ? statSync(path).mtimeMs : null
}

type Prepared = { name: string; file1x: string; file2x: string; note: string }

/**
 * Makes the two files to upload for one photo, converting only if it has to.
 * Writes into a temporary folder and moves the finished files into
 * `.converted/` at the end, so a run that dies halfway never leaves a
 * half-written file that a later run would take for up to date.
 */
function prepare(dir: string, photo: SourcePhoto): Prepared {
    const source = join(dir, photo.file)
    const size = pixelSize(source)

    if (!needsConversion(photo, size.width)) {
        return { name: photo.name, file1x: source, file2x: source, note: `${size.width}x${size.height}, as is` }
    }

    const outDir = join(dir, CONVERTED)
    const out1x = join(outDir, `${photo.name}.avif`)
    const out2x = join(outDir, `${photo.name}@2x.avif`)

    if (!force && isFresh(statSync(source).mtimeMs, [mtime(out1x), mtime(out2x)])) {
        return { name: photo.name, file1x: out1x, file2x: out2x, note: `from ${photo.file}, already converted` }
    }
    if (dryRun) {
        return { name: photo.name, file1x: out1x, file2x: out2x, note: `from ${photo.file}, would convert` }
    }

    const work = mkdtempSync(join(tmpdir(), 'car-photo-'))
    try {
        // 1. sips: decode anything macOS can (HEIC included) and convert the
        //    colours to sRGB. iPhones shoot in Display P3, and a P3 photo shown
        //    as if it were sRGB looks washed out. The rotation tag survives.
        const srgb = join(work, 'srgb.jpg')
        run('sips', ['-m', SRGB_PROFILE, '-s', 'format', 'jpeg', '-s', 'formatOptions', '100', source, '--out', srgb])

        // 2. ffmpeg: applies the rotation tag on its own, then centre-crops to
        //    5:3 (even sizes, for the encoder). Lossless PNG, so the two
        //    encodes below start from the same pixels.
        const cropped = join(work, 'cropped.png')
        run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', srgb, '-frames:v', '1', '-vf',
            "crop=w='trunc(min(iw,ih*5/3)/2)*2':h='trunc(min(ih,iw*3/5)/2)*2'", cropped])
        const croppedSize = pixelSize(cropped)

        const loss = cropLoss(size, croppedSize)
        if (cropTooBig(loss)) {
            throw new Error(
                `${photo.file}: cropping to 5:3 would cut off ${Math.round(loss * 100)}% of the photo. ` +
                `Crop it to 5:3 yourself (Photos: Edit > Crop, or Preview) and run again`,
            )
        }

        const { w1x, w2x } = outputWidths(croppedSize.width)
        const encode = (width: number, out: string) =>
            run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', cropped, '-frames:v', '1',
                // Full-range BT.601, the same as a JPEG holds, and tagged as
                // such so the browser converts back with the same maths.
                // Checked: decoded by macOS, the average colour comes back
                // within 1/255 of the original's.
                '-vf', `scale=${width}:-2:flags=lanczos:out_range=full:out_color_matrix=bt601,format=yuv420p`,
                '-c:v', 'libsvtav1', '-crf', CRF, '-preset', PRESET,
                '-color_range', 'pc', '-colorspace', 'bt470bg',
                out])

        const tmp1x = join(work, '1x.avif')
        const tmp2x = join(work, '2x.avif')
        encode(w1x, tmp1x)
        if (w2x) encode(w2x, tmp2x)
        else copyFileSync(tmp1x, tmp2x)

        mkdirSync(outDir, { recursive: true })
        renameSync(tmp1x, out1x)
        renameSync(tmp2x, out2x)

        const kb = (p: string) => Math.round(statSync(p).size / 1024)
        const lowRes = croppedSize.width < WIDTH_1X ? ` (under ${WIDTH_1X} wide: a sharper original would look better)` : ''
        return {
            name: photo.name, file1x: out1x, file2x: out2x,
            note: `from ${photo.file}, converted: ${kb(out1x)}KB + @2x ${w2x ?? w1x}w ${kb(out2x)}KB${lowRes}`,
        }
    } finally {
        rmSync(work, { recursive: true, force: true })
    }
}

async function upload(remotePath: string, localPath: string): Promise<boolean> {
    const { error } = await supabase!.storage.from(BUCKET).upload(remotePath, readFileSync(localPath), {
        cacheControl: CACHE_CONTROL,
        contentType: 'image/avif',
        upsert: true,
    })
    if (error) console.error(`    ✗ ${remotePath}: ${error.message}`)
    return !error
}

/** Every object path under `prefix`, folders followed down. */
async function listAll(prefix: string): Promise<string[]> {
    const { data, error } = await supabase!.storage.from(BUCKET).list(prefix, { limit: 1000 })
    if (error) throw new Error(`couldn't list ${prefix}: ${error.message}`)
    const paths: string[] = []
    for (const entry of data) {
        const path = `${prefix}/${entry.name}`
        // Folders come back as entries with no id.
        if (entry.id === null) paths.push(...(await listAll(path)))
        else paths.push(path)
    }
    return paths
}

/**
 * Deletes what a car's current set doesn't use, but only once nothing can
 * still be showing it: the car's row must already hold this set (the SQL has
 * been run) and the live site must already show this version (deployed).
 * Either check failing skips the car and says which step is missing.
 */
async function prune(carId: number, order: string[]): Promise<boolean> {
    const { data: row, error } = await supabase!.from('cars').select('image_url, gallery_images').eq('id', carId).single()
    if (error || !row) {
        console.error(`  ✗ couldn't read car ${carId}: ${error?.message}`)
        return false
    }
    const gallery = order.map((n) => `${n}.avif`)
    if (row.image_url !== imageUrlFor(carId) || JSON.stringify(row.gallery_images) !== JSON.stringify(gallery)) {
        console.error(`  ✗ the car's row still points at other photos. Upload, run the SQL, deploy, then prune`)
        return false
    }

    const page = await fetch(`${SITE_URL}/fleet/${carId}`).then((r) => r.text()).catch(() => '')
    if (!page.includes(carImageUrl(carId, 'main.avif'))) {
        console.error(`  ✗ ${SITE_URL} isn't showing ${carPhotoFolder(carId)}/ yet. Deploy, then prune`)
        return false
    }

    const extra = leftovers(carId, await listAll(`car_${carId}`), carPhotoFolder(carId), order)
    if (!extra.length) {
        console.log(`  nothing to delete`)
        return true
    }
    for (const p of extra) console.log(`  ${dryRun ? '· would delete' : '✗ deleting'} ${p}`)
    if (dryRun) return true

    // remove() takes up to 1000 paths at once.
    const { error: removeError } = await supabase!.storage.from(BUCKET).remove(extra)
    if (removeError) {
        console.error(`  ✗ delete failed: ${removeError.message}`)
        return false
    }
    console.log(`  deleted ${extra.length}`)
    return true
}

/** What `cars.image_url` should hold: the main photo in the car's current folder. */
function imageUrlFor(carId: number): string {
    return `https://${new URL(url!).hostname.split('.')[0]}.supabase.co/storage/v1/object/public/${BUCKET}/${carPhotoFolder(carId)}/main.avif`
}

const sqlLines: string[] = []
let uploaded = 0
let failed = 0

const folders = Object.entries(FOLDER_TO_CAR_ID).filter(([folder]) => !chosen.length || chosen.includes(folder))

for (const [folder, carId] of folders) {
    const dir = join(SOURCE_DIR, folder)

    let order: string[]
    let photos: Map<string, SourcePhoto>
    try {
        if (!existsSync(dir)) throw new Error(`${folder}: no such folder at ${dir}`)
        const found = readFolder(folder, readdirSync(dir))
        photos = new Map(found.map((p) => [p.name, p]))
        order = orderPhotos(folder, [...photos.keys()])
    } catch (err) {
        console.error(`✗ ${(err as Error).message}\n  skipped`)
        failed++
        continue
    }

    const remoteDir = carPhotoFolder(carId)
    console.log(`\n${folder} → ${remoteDir}/ (${order.length} photos)`)

    if (pruning) {
        if (!(await prune(carId, order))) failed++
        continue
    }

    let carOk = true
    for (const name of order) {
        let prepared: Prepared
        try {
            prepared = prepare(dir, photos.get(name)!)
        } catch (err) {
            console.error(`  ✗ ${name}: ${(err as Error).message}`)
            failed++
            carOk = false
            continue
        }

        const remote1x = `${remoteDir}/${name}.avif`
        const remote2x = `${remoteDir}/${name}@2x.avif`
        if (!uploading) {
            console.log(`  · ${remote1x.padEnd(30)} ${prepared.note}`)
            continue
        }

        // @2x first: if the run dies between the two, the page's standard
        // copy is still the old photo rather than a new photo with a stale @2x.
        const ok = (await upload(remote2x, prepared.file2x)) && (await upload(remote1x, prepared.file1x))
        if (ok) {
            console.log(`  ✓ ${remote1x.padEnd(30)} ${prepared.note}`)
            uploaded++
        } else {
            failed++
            carOk = false
        }
    }

    // Only for a car whose every photo made it: the row points the page at
    // these names, and a name that isn't uploaded is a broken image.
    if (uploading && carOk) {
        const arrayLiteral = order.map((n) => `'${n}.avif'`).join(', ')
        sqlLines.push(
            `update cars set image_url = '${imageUrlFor(carId)}', gallery_images = array[${arrayLiteral}] where id = ${carId};`,
        )
    }
}

console.log(`\n${'─'.repeat(72)}`)
if (pruning) console.log(`${dryRun ? 'Prune dry run, nothing deleted' : 'Pruned'}.    Failed/skipped: ${failed}`)
else if (uploading) console.log(`Uploaded: ${uploaded} photos (each as standard + @2x)    Failed/skipped: ${failed}`)
else console.log(`${dryRun ? 'Dry run' : 'Converted only'}, nothing uploaded.    Failed/skipped: ${failed}`)

if (uploading && sqlLines.length) {
    console.log(`\nRun this against the linked project to repoint the rows:\n`)
    console.log(sqlLines.join('\n'))
    console.log(`\nThen deploy, then delete the photos nothing uses any more:  ... upload-car-images.ts --prune\n`)
}

process.exit(failed > 0 ? 1 : 0)
