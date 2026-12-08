// A signature as the trip page's signature pad sends it: a PNG data URL, here
// of a wavy stroke, built by hand so no image library is needed.

import { crc32, deflateSync } from 'node:zlib'

export const SIGNATURE = (() => {
    const w = 300, hgt = 60
    const raw = Buffer.alloc((w * 4 + 1) * hgt)
    for (let y = 0; y < hgt; y++) {
        for (let x = 0; x < w; x++) {
            if (Math.abs(y - 30 - Math.round(20 * Math.sin(x / 18))) < 2) raw.writeUInt32BE(0x000000ff, y * (w * 4 + 1) + 1 + x * 4)
        }
    }
    const chunk = (type: string, data: Buffer) => {
        const body = Buffer.concat([Buffer.from(type), data])
        const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
        const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body) >>> 0)
        return Buffer.concat([len, body, crc])
    }
    const ihdr = Buffer.alloc(13)
    ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(hgt, 4); ihdr.writeUInt8(8, 8); ihdr.writeUInt8(6, 9)
    const png = Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
    ])
    return `data:image/png;base64,${png.toString('base64')}`
})()
