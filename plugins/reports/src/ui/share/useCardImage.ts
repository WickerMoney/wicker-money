import { useCallback, useEffect, useRef, useState } from 'react'
import type { ShareView } from '../../shared/index.js'
import { renderCardPng, type CardCanvas } from './renderPng.js'

/** How long to wait after the last change before drawing, so a run of changes draws once. */
export const DRAW_DELAY_MS = 300

/** Longest a click waits for the image, in milliseconds. The host's activation lasts about 5 s; this leaves a second spare. */
export const SAVE_WAIT_MS = 4000

/** What {@link useCardImage} returns. */
export interface CardImage {
  /** `drawing` while the image for the current settings is being made, `ready` once it is, `failed` when it cannot be made. */
  readonly state: 'idle' | 'drawing' | 'ready' | 'failed'
  /** Why it failed, in words, or `null`. */
  readonly failure: string | null
  /**
   * The PNG for the current view: at once if it is ready, otherwise as soon as it is drawn (drawing now, without the
   * delay). Each call gives a fresh copy, because the host takes the bytes.
   *
   * @throws When it cannot be drawn, or when `SAVE_WAIT_MS` passes first (`timeout`).
   */
  readonly take: () => Promise<ArrayBuffer>
}

/**
 * Draws the card when the settings change, so a click on Save has the bytes already.
 *
 * Why: the host accepts a download only within about 5 s of a real click, and drawing a 1080 x 1920 card and encoding
 * it is the slow part. Doing it in the background after each change (after `DRAW_DELAY_MS` of quiet) leaves the click
 * handler nothing to do but pass the bytes on. If the click comes first, `take` draws at once and waits for it, up to
 * `SAVE_WAIT_MS`.
 *
 * @param view - The redacted view model; an empty one draws nothing.
 * @param announce - Says "Image ready" through the page's live region.
 * @param make - Makes the canvas; a test passes a stand-in.
 */
export function useCardImage(view: ShareView, announce: (text: string) => void, make?: () => CardCanvas): CardImage {
  const [state, setState] = useState<CardImage['state']>('idle')
  const [failure, setFailure] = useState<string | null>(null)
  const key = JSON.stringify(view)
  const current = useRef<{ key: string; promise: Promise<ArrayBuffer> } | null>(null)
  const latest = useRef({ view, key })
  // Set when Save asks for the bytes: from then on "Image ready." would only talk over what Save announces.
  const asked = useRef(false)
  const drawnOnce = useRef(false)
  latest.current = { view, key }

  const ensure = useCallback((): Promise<ArrayBuffer> => {
    const { view: v, key: k } = latest.current
    if (current.current !== null && current.current.key === k) return current.current.promise
    const promise = renderCardPng(v, make).then((r) => r.bytes)
    promise.catch(() => undefined)
    current.current = { key: k, promise }
    return promise
  }, [make])

  useEffect(() => {
    if (view.empty) { setState('idle'); return undefined }
    setState('drawing')
    setFailure(null)
    asked.current = false
    let alive = true
    // The first card is drawn at once (nothing is waiting for a run of changes to end); later ones after the delay.
    const delay = drawnOnce.current ? DRAW_DELAY_MS : 0
    drawnOnce.current = true
    const timer = setTimeout(() => {
      ensure().then(() => {
        if (!alive) return
        setState('ready')
        if (!asked.current) announce('Image ready.')
      }, (e: unknown) => {
        if (!alive) return
        setState('failed')
        setFailure(e instanceof Error ? e.message : 'The image could not be made.')
      })
    }, delay)
    return () => { alive = false; clearTimeout(timer) }
    // `key` stands for the whole view.
  }, [key, ensure, announce])

  const take = useCallback(async (): Promise<ArrayBuffer> => {
    asked.current = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const wait = new Promise<never>((_, reject) => { timer = setTimeout(() => { reject(new Error('timeout')) }, SAVE_WAIT_MS) })
    try {
      const bytes = await Promise.race([ensure(), wait])
      return bytes.slice(0)
    } catch (e) {
      // Too slow for this click: the person was told to click again, so let "Image ready." say when it is time to.
      if (e instanceof Error && e.message === 'timeout') asked.current = false
      throw e
    } finally { clearTimeout(timer) }
  }, [ensure])

  return { state, failure, take }
}
