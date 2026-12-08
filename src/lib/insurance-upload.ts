// Uploading a declarations page or insurance card from the browser, straight
// to private storage through signed URLs (trip-documents.ts hands them out).
//
// Photos are redrawn as JPEG first. That shrinks a 12 MP phone photo to
// something an owner can open on their phone, and drops its EXIF data (the
// location it was taken at) before it ever leaves the guest's device. PDFs go
// up as they are.

import { getBrowserClient } from './trip-media'

/** The bucket's own limit (20261203130000_insurance_and_rental_agreements.sql). */
export const MAX_DOCUMENT_BYTES = 15 * 1024 * 1024
const MAX_IMAGE_EDGE = 2400
const IMAGE_QUALITY = 0.85

export type PreparedDocument = { body: Blob; ext: 'jpg' | 'pdf'; contentType: string; name: string }

export function isPdf(file: File): boolean {
    return file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
}

export async function prepareDocument(file: File): Promise<PreparedDocument> {
    if (isPdf(file)) {
        if (file.size > MAX_DOCUMENT_BYTES) throw new Error(`${file.name} is over 15 MB.`)
        return { body: file, ext: 'pdf', contentType: 'application/pdf', name: file.name }
    }
    let bitmap: ImageBitmap
    try {
        bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    } catch {
        // iPhone-original HEIC in Chrome or Firefox, or not an image at all.
        throw new Error(`We couldn't read ${file.name}. Take a screenshot of it, or upload a PDF.`)
    }
    const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Your browser could not prepare the photo.')
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    const body = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Could not prepare the photo.'))), 'image/jpeg', IMAGE_QUALITY))
    return { body, ext: 'jpg', contentType: 'image/jpeg', name: file.name }
}

export async function uploadDocument(path: string, token: string, doc: PreparedDocument): Promise<void> {
    const { error } = await getBrowserClient()
        .storage
        .from('insurance-documents')
        .uploadToSignedUrl(path, token, doc.body, { contentType: doc.contentType })
    if (error) throw new Error(error.message)
}
