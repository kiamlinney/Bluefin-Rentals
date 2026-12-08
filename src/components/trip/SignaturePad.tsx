import { useEffect, useRef, useState } from 'react'
import { FieldAlert } from '@/components/FieldAlert'

// A box to sign in with a finger, a pen or a mouse. Pointer events cover all
// three; `touch-action: none` stops the page scrolling under the finger.
// Reports a PNG data URL with a transparent background (it's drawn onto the
// agreement's signature line), or null once cleared.

export function SignaturePad({ onChange, labelledBy }: { onChange: (png: string | null) => void; labelledBy?: string }) {
    const canvasRef = useRef<HTMLCanvasElement>(null)
    const drawing = useRef(false)
    const last = useRef<{ x: number; y: number } | null>(null)
    const [empty, setEmpty] = useState(true)

    // Sized to its box at the screen's pixel density, so strokes stay sharp.
    useEffect(() => {
        const canvas = canvasRef.current
        if (!canvas) return
        const ratio = Math.max(1, window.devicePixelRatio || 1)
        const { width, height } = canvas.getBoundingClientRect()
        canvas.width = Math.round(width * ratio)
        canvas.height = Math.round(height * ratio)
        const ctx = canvas.getContext('2d')
        if (!ctx) return
        ctx.scale(ratio, ratio)
        ctx.lineWidth = 2.2
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        ctx.strokeStyle = '#111827'
    }, [])

    const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
        const rect = e.currentTarget.getBoundingClientRect()
        return { x: e.clientX - rect.left, y: e.clientY - rect.top }
    }

    const start = (e: React.PointerEvent<HTMLCanvasElement>) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        drawing.current = true
        last.current = point(e)
        const ctx = e.currentTarget.getContext('2d')
        if (ctx && last.current) {
            ctx.beginPath()
            ctx.arc(last.current.x, last.current.y, 1, 0, Math.PI * 2)
            ctx.fillStyle = '#111827'
            ctx.fill()
        }
    }

    const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
        if (!drawing.current || !last.current) return
        const ctx = e.currentTarget.getContext('2d')
        if (!ctx) return
        const p = point(e)
        ctx.beginPath()
        ctx.moveTo(last.current.x, last.current.y)
        ctx.lineTo(p.x, p.y)
        ctx.stroke()
        last.current = p
    }

    const end = () => {
        if (!drawing.current) return
        drawing.current = false
        last.current = null
        setEmpty(false)
        onChange(canvasRef.current?.toDataURL('image/png') ?? null)
    }

    const clear = () => {
        const canvas = canvasRef.current
        const ctx = canvas?.getContext('2d')
        if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height)
        setEmpty(true)
        onChange(null)
    }

    // A photo or scan of a signature, drawn into the same box (Liam,
    // 2026-12-04), so the server gets the same PNG either way. The paper
    // behind it is made transparent, as a drawn signature's is, so it sits on
    // the agreement's line rather than as a white block.
    const fileRef = useRef<HTMLInputElement>(null)
    const [uploadError, setUploadError] = useState<string | null>(null)
    const upload = async (file: File | undefined) => {
        const canvas = canvasRef.current
        const ctx = canvas?.getContext('2d')
        if (!file || !canvas || !ctx) return
        setUploadError(null)
        const url = URL.createObjectURL(file)
        try {
            const img = new Image()
            img.src = url
            await img.decode()
            const { width, height } = canvas.getBoundingClientRect()
            const pad = 12
            const scale = Math.min((width - pad * 2) / img.width, (height - pad * 2) / img.height)
            const w = img.width * scale
            const h = img.height * scale
            ctx.clearRect(0, 0, width, height)
            ctx.drawImage(img, (width - w) / 2, (height - h) / 2, w, h)
            const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
            const d = pixels.data
            // Ink or nothing, in the pad's own colour: a photo's shadows and
            // paper grain would otherwise keep thousands of grey pixels and
            // can push the PNG past the server's size limit.
            for (let i = 0; i < d.length; i += 4) {
                const light = 0.299 * d[i]! + 0.587 * d[i + 1]! + 0.114 * d[i + 2]!
                const ink = d[i + 3]! > 128 && light < 140
                d[i] = 0x11; d[i + 1] = 0x18; d[i + 2] = 0x27
                d[i + 3] = ink ? 255 : 0
            }
            ctx.putImageData(pixels, 0, 0)
            setEmpty(false)
            onChange(canvas.toDataURL('image/png'))
        } catch {
            setUploadError("That image couldn't be opened. Try a JPEG or PNG.")
        } finally {
            URL.revokeObjectURL(url)
            if (fileRef.current) fileRef.current.value = ''
        }
    }

    return (
        <div className="space-y-1.5">
            <div className="relative rounded-md border border-line bg-surface">
                <canvas
                    ref={canvasRef}
                    role="img"
                    aria-labelledby={labelledBy}
                    className="block h-36 w-full cursor-crosshair touch-none"
                    onPointerDown={start}
                    onPointerMove={move}
                    onPointerUp={end}
                    onPointerCancel={end}
                />
                <span className="pointer-events-none absolute left-3 bottom-3 text-lg font-bold text-muted" aria-hidden="true">X</span>
                <span className="pointer-events-none absolute left-8 right-3 bottom-4 border-b border-line" aria-hidden="true" />
                {empty && (
                    <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-muted">
                        Sign here
                    </span>
                )}
            </div>
            <div className="flex flex-wrap gap-x-5 gap-y-1">
                <button type="button" onClick={clear} className="text-sm font-semibold text-pine-500 hover:underline cursor-pointer">
                    Clear
                </button>
                <button type="button" onClick={() => fileRef.current?.click()} className="text-sm font-semibold text-pine-500 hover:underline cursor-pointer">
                    Upload an image of your signature instead
                </button>
                <input
                    ref={fileRef}
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    tabIndex={-1}
                    aria-hidden="true"
                    onChange={e => void upload(e.target.files?.[0])}
                />
            </div>
            {uploadError && <FieldAlert>{uploadError}</FieldAlert>}
        </div>
    )
}
