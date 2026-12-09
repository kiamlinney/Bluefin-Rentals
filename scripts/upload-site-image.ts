/**
 * Uploads a photo that isn't a car (the owners, the MR2), or one of the site's
 * font files (`mona-sans-v4-latin.woff2`), to the public `site` bucket,
 * creating the bucket the first time. Fonts live here for the same reasons as
 * the photos below: a year's cache, and srvx sends no cache headers at all.
 *
 *   node --experimental-strip-types --env-file=.env scripts/upload-site-image.ts <file> [<file> ...]
 *
 * Each file goes up under its own name (`owners.avif`), and the site reads it
 * through `siteImageUrl('owners.avif')` in `src/lib/car-images.ts`.
 *
 * Why Storage rather than `public/`: the production server (srvx 0.11) sends an
 * `.avif` from `public/` as `application/octet-stream` and with no
 * `Cache-Control`. Storage sends the real type and, from here, a one-year cache.
 *
 * **Never upload over a name the site already shows.** Browsers keep the old
 * file for a year and Supabase's CDN ignores `?v=`, so a changed photo needs a
 * new name (`owners-2.avif`): upload it, point the page at it, deploy. This
 * script refuses an existing name for that reason.
 *
 * Convert first; this uploads files as they are. For a photo, encode AVIF the
 * way the car photos are (see "About page" in .claude/rules/homepage-fleet-about.md).
 */
import { readFileSync } from 'node:fs'
import { basename, extname } from 'node:path'
import { createClient } from '@supabase/supabase-js'

const BUCKET = 'site'
const CACHE_CONTROL = '31536000' // a year, as for the car photos

const TYPES: Record<string, string> = {
    '.avif': 'image/avif',
    '.webp': 'image/webp',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.woff2': 'font/woff2',
}

function fail(message: string): never {
    console.error(message)
    process.exit(1)
}

const files = process.argv.slice(2)
if (!files.length) fail('Name the file(s) to upload, e.g. public/owners.avif')
for (const file of files) {
    if (!TYPES[extname(file).toLowerCase()]) fail(`${file}: only ${Object.keys(TYPES).join(' ')} files`)
}

const url = process.env.SUPABASE_URL
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !serviceKey) fail('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY. Run with --env-file=.env')
const supabase = createClient(url, serviceKey)

const { data: bucket } = await supabase.storage.getBucket(BUCKET)
if (!bucket) {
    const { error } = await supabase.storage.createBucket(BUCKET, {
        public: true,
        allowedMimeTypes: Object.values(TYPES),
    })
    if (error) fail(`Couldn't create the ${BUCKET} bucket: ${error.message}`)
    console.log(`Created the public ${BUCKET} bucket`)
} else if (!bucket.public) {
    fail(`The ${BUCKET} bucket exists but isn't public, so the site couldn't show its files`)
} else if (bucket.allowed_mime_types && Object.values(TYPES).some((type) => !bucket.allowed_mime_types!.includes(type))) {
    // The bucket keeps the type list it was created with, so a type added to
    // TYPES since (fonts, 2026-12-09) has to be added to it too.
    const { error } = await supabase.storage.updateBucket(BUCKET, {
        public: true,
        allowedMimeTypes: Object.values(TYPES),
    })
    if (error) fail(`Couldn't update the ${BUCKET} bucket's file types: ${error.message}`)
    console.log(`Updated the ${BUCKET} bucket to accept ${Object.values(TYPES).join(', ')}`)
}

let failed = false
for (const file of files) {
    const name = basename(file)
    const { error } = await supabase.storage.from(BUCKET).upload(name, readFileSync(file), {
        cacheControl: CACHE_CONTROL,
        contentType: TYPES[extname(file).toLowerCase()],
        upsert: false,
    })
    if (error) {
        failed = true
        const exists = /exists|duplicate/i.test(error.message)
        console.error(`✗ ${name}: ${exists ? 'already uploaded. Give a changed photo a new name (see the top of this script)' : error.message}`)
        continue
    }
    console.log(`✓ ${name}: ${supabase.storage.from(BUCKET).getPublicUrl(name).data.publicUrl}`)
}
if (failed) process.exit(1)
