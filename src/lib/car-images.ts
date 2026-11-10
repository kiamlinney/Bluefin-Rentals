/**
 * Car photo URLs.
 *
 * Every car's photos live in the `car-gallery` bucket as `.avif`, 5:3 and 1242
 * wide (~40-200KB each), plus an `@2x` copy of each. They're Turo listing
 * exports or our own originals converted the same way, uploaded with a
 * one-year `Cache-Control` by `scripts/upload-car-images.ts`.
 *
 * There used to be a second bucket called `car gallery`, with a space, so every
 * URL carried `%20`; buckets can't be renamed, so replacing it meant a new
 * bucket and a copy. It is gone, along with the phone screenshots it held
 * (1206x2622 portrait, ~1.3MB each) and the retired Cherokee that was the last
 * car still serving them.
 */

const PROJECT_ID = 'fmueikfpthimanfrituz'
const BUCKET = 'car-gallery'
const EXTENSION = 'avif'

/**
 * Ids reach these helpers as numbers from the database and as strings from the
 * URL slug, so every entry point takes both rather than making callers convert.
 */
type CarId = number | string

/**
 * Which set of photos each car shows. To replace a car's photos, bump its
 * number here *before* running the upload script: the new set goes into its
 * own folder (`car_8/v2/`) under the same names, then deploy.
 *
 * Why a new folder rather than uploading over the old files: photos are
 * served with a one-year `Cache-Control`, so a browser that has the old
 * `main.avif` keeps showing it, and Supabase's CDN ignores query strings
 * (checked 2026-10-29: a never-seen `?v=` came back a cache HIT), so `?v=2`
 * wouldn't get past it. A new path is new to every cache. It also means the
 * live site keeps showing the old set, intact, until the deploy that switches
 * it over.
 *
 * Version 1 is the folder itself (`car_8/`), where every car's first set
 * already lives. Cars not listed are on 1.
 */
export const PHOTO_VERSIONS: Record<number, number> = {
    4: 2, // Fusion Hybrid, new photos 2026-10-29
    8: 2, // Prius, new photos 2026-10-29
}

/** The storage folder for a car's current photos: `car_8` or `car_8/v2`. */
export function carPhotoFolder(carId: CarId): string {
    const version = PHOTO_VERSIONS[Number(carId)] ?? 1
    return version === 1 ? `car_${carId}` : `car_${carId}/v${version}`
}

/**
 * URL for an exact stored filename — use this with values out of
 * `cars.gallery_images`, which already carry the extension.
 */
export function carImageUrl(carId: CarId, fileName: string): string {
    return `https://${PROJECT_ID}.supabase.co/storage/v1/object/public/${BUCKET}/${carPhotoFolder(carId)}/${fileName}`
}

/**
 * URL for a photo named without its extension (`main`, `top_left`, ...), for
 * the fixed slots the car page layout hardcodes.
 */
export function carPhotoUrl(carId: CarId, baseName: string): string {
    return carImageUrl(carId, `${baseName}.${EXTENSION}`)
}

/**
 * A photo that isn't a car (the owners), from the public `site` bucket.
 * Uploaded with `scripts/upload-site-image.ts`, which also explains why these
 * aren't in `public/`. A changed photo gets a new name, never an overwrite.
 */
export function siteImageUrl(fileName: string): string {
    return `https://${PROJECT_ID}.supabase.co/storage/v1/object/public/site/${fileName}`
}

/** Shorthand for the single photo most surfaces show. */
export const carMainImageUrl = (carId: CarId) => carPhotoUrl(carId, 'main')

/**
 * The double-size copy of a photo (`main@2x.avif`), up to 2484 wide, for
 * desktop screens at double density. Every photo has one: the upload script
 * writes both names, using the same file for a Turo export that has nothing
 * sharper. Use it through `CarPhoto`, which only asks for it at `lg` and up.
 */
export function carImage2xUrl(carId: CarId, fileName: string): string {
    return carImageUrl(carId, fileName.replace(/\.avif$/, `@2x.${EXTENSION}`))
}
