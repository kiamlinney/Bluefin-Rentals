/**
 * The decisions behind `scripts/upload-car-images.ts`, kept free of disk,
 * ffmpeg and Supabase so `tests/car-photos.test.ts` can check them directly:
 * which files in a car's folder are photos, what each one is called, whether it
 * needs converting, how it's cropped, and what order the gallery shows them in.
 */

/** Every photo is shown in a 5:3 box (`aspect-[5/3]`), the shape Turo exports. */
export const ASPECT = 5 / 3

/**
 * The standard copy is Turo's width, which is plenty for phones and every
 * small slot. The `@2x` copy is for desktop screens at double density; the
 * site only asks for it at `lg` and up (`CarPhoto`).
 */
export const WIDTH_1X = 1242
export const WIDTH_2X = 2484

/**
 * Cropping a photo to 5:3 throws away the top and bottom (or the sides). A 3:2
 * camera shot loses 10%, a 4:3 phone shot 20%. Beyond that, an automatic
 * centre crop is likely to cut off part of the car, and an upright (portrait)
 * shot would lose most of the picture, so those are refused and cropped by hand.
 */
export const MAX_CROP_LOSS = 0.2

/** The five slots the car page layout hardcodes; every car needs all of them. */
export const REQUIRED = ['main', 'top_left', 'top_right', 'bottom_left', 'bottom_right']

/**
 * Photos are numbered in gallery order, then five are renamed: `main` and the
 * four corners. Each keeps its number's position, so the numbering has holes,
 * filled in the order main, then these. `main` is normally position 1.
 */
export const CORNERS = ['bottom_left', 'top_right', 'top_left', 'bottom_right']

/**
 * The first photo sets were numbered the other way: `main` ahead of the run and
 * not counted, so only the corners fill holes. Renaming them to match would put
 * different photos at names browsers have cached for a year, for no visible
 * change. A car leaves this list when it gets a new set, named the usual way.
 */
export const MAIN_AHEAD = ['Civic', 'Cherokee', 'Camry', 'CRV', 'Outback', 'Corolla']

/**
 * Fusion's numbering is off by one against every other car: `bottom_left` sits
 * ahead of `1` rather than in a hole, and the hole at 6 goes unused. Derived
 * ordering can't express that, so it's written out.
 */
export const MANUAL_ORDER: Record<string, string[]> = {
    Fusion: ['main', 'bottom_left', '1', '2', '3', '4', 'top_right', '7', '8', '9',
             'top_left', '11', '12', 'bottom_right', '14'],
}

/** Already web-ready: a Turo export, uploaded untouched if it's no bigger than `WIDTH_1X`. */
const WEB_EXTENSIONS = ['avif']

/** Camera or phone originals, always converted. HEIC is what an iPhone saves. */
const ORIGINAL_EXTENSIONS = ['jpg', 'jpeg', 'png', 'heic', 'heif', 'tif', 'tiff']

const NAME_PATTERN = new RegExp(`^(${REQUIRED.join('|')}|\\d+)$`)

export type SourcePhoto = {
    /** The photo's name without extension: `main`, `top_left`, `7`... */
    name: string
    file: string
    kind: 'web' | 'original'
}

/**
 * Sorts a folder listing into photos. Throws, naming every problem at once,
 * rather than uploading a gallery with a photo missing or two photos fighting
 * over one name.
 */
export function readFolder(folder: string, entries: string[]): SourcePhoto[] {
    const photos: SourcePhoto[] = []
    const problems: string[] = []
    const seen = new Map<string, string>()

    for (const file of entries) {
        if (file.startsWith('.')) continue // .DS_Store, and the .converted cache

        const dot = file.lastIndexOf('.')
        // Trimmed: Finder's batch rename makes " 1.JPG", with a leading space.
        const name = (dot > 0 ? file.slice(0, dot) : file).trim()
        const ext = dot > 0 ? file.slice(dot + 1).toLowerCase() : ''

        const kind = WEB_EXTENSIONS.includes(ext) ? 'web' : ORIGINAL_EXTENSIONS.includes(ext) ? 'original' : null
        if (!kind) {
            problems.push(`${file}: not a photo type this script reads (.avif, .jpg, .png, .heic, .tif)`)
            continue
        }
        if (!NAME_PATTERN.test(name)) {
            problems.push(`${file}: rename it to a number or one of ${REQUIRED.join(', ')}`)
            continue
        }
        const clash = seen.get(name)
        if (clash) {
            problems.push(`${file} and ${clash} are both "${name}": delete the one you don't want`)
            continue
        }

        seen.set(name, file)
        photos.push({ name, file, kind })
    }

    // Checked here rather than left to the ordering: a missing corner would
    // otherwise surface as an unexplained extra gap. The hero grid asks for these
    // by name, so a gap is a broken image on the live car page.
    const missing = REQUIRED.filter((r) => !seen.has(r))
    if (missing.length) problems.push(`missing ${missing.join(', ')}`)

    if (problems.length) throw new Error(`${folder}:\n    ${problems.join('\n    ')}`)
    return photos
}

/**
 * An AVIF no wider than `WIDTH_1X` is already the right size and already lossy,
 * so re-encoding it only loses quality. Anything else is converted.
 */
export function needsConversion(photo: SourcePhoto, width: number): boolean {
    return photo.kind === 'original' || width > WIDTH_1X
}

/**
 * The share of the picture a 5:3 crop throws away. Takes the source's stored
 * size, which may be sideways from how the photo displays (a phone records a
 * rotation tag rather than turning the pixels); the area is the same either
 * way, so the comparison holds.
 */
export function cropLoss(source: { width: number; height: number }, cropped: { width: number; height: number }): number {
    return 1 - (cropped.width * cropped.height) / (source.width * source.height)
}

/** Half a percent of slack: rounding the crop to even pixels puts a 4:3 shot just over 20%. */
export const cropTooBig = (loss: number) => loss > MAX_CROP_LOSS + 0.005

/**
 * Widths to encode at. Never upscaled: an original narrower than `WIDTH_2X`
 * makes an `@2x` at its own width, which is still sharper than the standard
 * copy, and one no wider than `WIDTH_1X` gets no separate `@2x` at all (`null`;
 * the standard copy is uploaded under both names).
 */
export function outputWidths(croppedWidth: number): { w1x: number; w2x: number | null } {
    const even = (n: number) => n - (n % 2) // the AV1 encoder wants even sizes
    const w1x = even(Math.min(WIDTH_1X, croppedWidth))
    const w2x = even(Math.min(WIDTH_2X, croppedWidth))
    return { w1x, w2x: w2x > w1x ? w2x : null }
}

/**
 * A converted copy is reused while it's newer than its source, so a re-run
 * only converts photos that were added or replaced.
 */
export function isFresh(sourceMtimeMs: number, outputMtimesMs: (number | null)[]): boolean {
    return outputMtimesMs.every((m) => m !== null && m >= sourceMtimeMs)
}

/** What the bucket must hold for a car: each photo's standard and `@2x` copy, in its current folder. */
export function keptPaths(photoFolder: string, order: string[]): Set<string> {
    return new Set(order.flatMap((n) => [`${photoFolder}/${n}.avif`, `${photoFolder}/${n}@2x.avif`]))
}

/**
 * Everything stored under a car's folder (`car_8/...`, older versions'
 * subfolders included) that its current set doesn't use. These are what
 * `--prune` deletes, so it only ever returns paths inside that car's folder.
 */
export function leftovers(carId: number, stored: string[], photoFolder: string, order: string[]): string[] {
    const keep = keptPaths(photoFolder, order)
    return stored
        .filter((p) => p.startsWith(`car_${carId}/`) && !keep.has(p))
        // Supabase's own marker, left when a folder is made in the dashboard.
        .filter((p) => !p.endsWith('/.emptyFolderPlaceholder'))
        .sort()
}

/**
 * Produces the photo order for `cars.gallery_images`: `main` first, then
 * positions 1..n with each corner dropped into its hole. This is the order the
 * lightbox shows them in.
 *
 * Throws rather than guessing: a car that doesn't have exactly four holes, or
 * whose ordering would drop or duplicate a photo, means the naming convention
 * broke, and a silently scrambled gallery is worse than a failed run.
 */
export function orderPhotos(folder: string, names: string[]): string[] {
    const order = MANUAL_ORDER[folder] ?? deriveOrder(folder, names)

    const got = [...order].sort().join()
    const want = [...names].sort().join()
    if (got !== want) {
        throw new Error(`${folder}: ordering drops or duplicates photos\n  got:  ${got}\n  want: ${want}`)
    }
    return order
}

function deriveOrder(folder: string, names: string[]): string[] {
    const nums = names.map((b) => parseInt(b, 10)).filter((n) => !Number.isNaN(n))
    const named = MAIN_AHEAD.includes(folder) ? CORNERS : ['main', ...CORNERS]
    const highest = nums.length + named.length

    const holes: number[] = []
    for (let i = 1; i <= highest; i++) if (!nums.includes(i)) holes.push(i)
    if (holes.length !== named.length) {
        throw new Error(
            `${folder}: expected ${named.length} gaps in 1..${highest} for ${named.join(', ')}, found ${holes.length} ` +
            `(${holes.join(', ')}). Add an entry to MANUAL_ORDER if this car is numbered differently`,
        )
    }

    const filled = new Map(holes.map((hole, i) => [hole, named[i]]))
    const order = named[0] === 'main' ? [] : ['main']
    for (let i = 1; i <= highest; i++) order.push(filled.get(i) ?? String(i))
    return order
}
