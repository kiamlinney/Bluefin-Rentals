// How many drawn signatures one of our agreement PDFs has on a page: its
// images, less any GMI's template already has there (page 1 carries one of its
// own). Flattened form fields are XObjects too, but of subtype Form, so only
// images count.

import { readFileSync } from 'node:fs'
import { PDFDict, PDFDocument, PDFName, type PDFRawStream } from 'pdf-lib'

async function imagesOnPage(bytes: Uint8Array, pageIndex: number): Promise<number> {
    const doc = await PDFDocument.load(bytes)
    const xobjects = doc.getPage(pageIndex).node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict)
    if (!xobjects) return 0
    return xobjects.keys().filter(key => {
        const stream = doc.context.lookup(xobjects.get(key)) as PDFRawStream | undefined
        return stream?.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')
    }).length
}

const TEMPLATE = new URL('../src/assets/rental-agreement/b105.pdf', import.meta.url)
let templatePage1: number | null = null

export async function imagesIn(bytes: Uint8Array, pageIndex: number): Promise<number> {
    const count = await imagesOnPage(bytes, pageIndex)
    if (pageIndex !== 0) return count
    templatePage1 ??= await imagesOnPage(new Uint8Array(readFileSync(TEMPLATE)), 0)
    return count - templatePage1
}
