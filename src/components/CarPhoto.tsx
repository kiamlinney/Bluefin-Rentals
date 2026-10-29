import type { ImgHTMLAttributes } from 'react'
import { carImage2xUrl, carImageUrl } from '@/lib/car-images'

/**
 * A car photo that switches to its `@2x` copy on desktop screens at double
 * density, where a big photo at 1242 wide looks soft.
 *
 * Below `lg` it's always the standard copy, whatever the screen's density. A
 * phone at 3x density would otherwise pick the `@2x` for a photo only ~400px
 * wide, doubling the download of the page's largest image for no visible gain.
 *
 * `display: contents` takes `<picture>` out of layout, so the `<img>` sizes
 * against the parent exactly as a bare `<img>` would (`h-full`, flex items).
 */
export function CarPhoto({
    carId,
    fileName,
    ...img
}: { carId: number | string; fileName: string } & Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'srcSet'>) {
    const src = carImageUrl(carId, fileName)
    return (
        <picture className="contents">
            <source media="(min-width: 1024px)" srcSet={`${src} 1x, ${carImage2xUrl(carId, fileName)} 2x`} />
            <img src={src} {...img} />
        </picture>
    )
}
