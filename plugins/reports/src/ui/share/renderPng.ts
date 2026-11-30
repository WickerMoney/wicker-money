import type { ShareView } from '../../shared/index.js'
import { CARD_HEIGHT, CARD_WIDTH, drawCard, type Canvas2D } from './drawCard.js'

/** The part of a canvas the card needs. A test passes a stand-in. */
export interface CardCanvas {
  width: number
  height: number
  getContext(id: '2d'): Canvas2D | null
  toBlob(callback: (blob: Blob | null) => void, type?: string): void
  toDataURL(type?: string): string
}

/** Why a card could not be made. */
export class CardError extends Error {
  constructor(message: string, readonly reason: 'no_canvas' | 'no_png') {
    super(message)
    this.name = 'CardError'
  }
}

/** Bytes of a blob, with a `FileReader` where `Blob.arrayBuffer` is missing. */
function bytesOf(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => { resolve(reader.result as ArrayBuffer) }
    reader.onerror = () => { reject(new CardError('The image could not be read.', 'no_png')) }
    reader.readAsArrayBuffer(blob)
  })
}

/** Decodes the base64 body of a `data:image/png;base64,` URL. */
function bytesOfDataUrl(url: string): ArrayBuffer {
  const body = url.slice(url.indexOf(',') + 1)
  const raw = atob(body)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out.buffer
}

/** The PNG signature. */
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const isPng = (b: ArrayBuffer): boolean => {
  const v = new Uint8Array(b)
  return v.length > 8 && PNG_SIGNATURE.every((x, i) => v[i] === x)
}

/**
 * Draws the card on a fresh canvas and encodes it as a PNG: `toBlob` first, and `toDataURL` if the browser gives no
 * blob (a canvas that cannot be read back returns `null`).
 *
 * @param view - The redacted view model.
 * @param make - Makes the canvas; a test passes a stand-in.
 * @returns The PNG bytes, which the caller owns, and which way they came.
 * @throws {CardError} When there is no 2D context, or neither way gives a PNG.
 */
export async function renderCardPng(
  view: ShareView, make: () => CardCanvas = () => document.createElement('canvas') as unknown as CardCanvas,
): Promise<{ readonly bytes: ArrayBuffer; readonly via: 'toBlob' | 'toDataURL' }> {
  const canvas = make()
  canvas.width = CARD_WIDTH
  canvas.height = CARD_HEIGHT
  const context = canvas.getContext('2d')
  if (context === null) throw new CardError('This browser cannot draw the image.', 'no_canvas')
  drawCard(context, view)

  const blob = await new Promise<Blob | null>((resolve) => {
    try { canvas.toBlob(resolve, 'image/png') } catch { resolve(null) }
  })
  if (blob !== null) {
    const bytes = await bytesOf(blob)
    if (isPng(bytes)) return { bytes, via: 'toBlob' }
  }
  try {
    const url = canvas.toDataURL('image/png')
    if (url.startsWith('data:image/png;base64,')) {
      const bytes = bytesOfDataUrl(url)
      if (isPng(bytes)) return { bytes, via: 'toDataURL' }
    }
  } catch { /* falls through */ }
  throw new CardError('This browser could not make the image.', 'no_png')
}
