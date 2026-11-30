import type { Canvas2D } from '../share/drawCard.js'
import type { CardCanvas } from '../share/renderPng.js'

/** A PNG signature followed by padding: enough for the host's magic-byte check, which is all the stand-in has to pass. */
export const FAKE_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0])

/** Every call a card drawing made that puts text or a shape on the canvas. */
export interface DrawLog {
  readonly texts: string[]
  readonly rects: Array<[number, number, number, number]>
  /** `[text, y]` for every `fillText`, to check the card stays above its footer. */
  readonly places: Array<[string, number]>
  canvases: number
}

/** A canvas stand-in that records what is drawn on it, and whose `toBlob` and `toDataURL` give a tiny PNG. */
export function fakeCanvas(log: DrawLog = { texts: [], rects: [], places: [], canvases: 0 }): { make: () => CardCanvas; log: DrawLog } {
  const make = (): CardCanvas => {
    log.canvases++
    let size = 16
    const context = {
      fillStyle: '', font: '', textAlign: 'left', textBaseline: 'alphabetic',
      fillRect: (x: number, y: number, w: number, h: number) => { log.rects.push([x, y, w, h]) },
      fillText: (text: string, _x: number, y: number) => { log.texts.push(text); log.places.push([text, y]) },
      measureText: (text: string) => ({ width: text.length * size * 0.5 }),
      set _font(value: string) { size = Number(/(\d+)px/.exec(value)?.[1] ?? 16) },
    }
    return new Proxy({
      width: 0, height: 0,
      getContext: () => new Proxy(context, {
        set(target, key, value) {
          ;(target as Record<string | symbol, unknown>)[key] = value
          if (key === 'font') size = Number(/(\d+)px/.exec(String(value))?.[1] ?? 16)
          return true
        },
      }) as unknown as Canvas2D,
      toBlob: (cb: (b: Blob | null) => void) => { cb(new Blob([FAKE_PNG], { type: 'image/png' })) },
      toDataURL: () => `data:image/png;base64,${btoa(String.fromCharCode(...FAKE_PNG))}`,
    }, {}) as unknown as CardCanvas
  }
  return { make, log }
}
