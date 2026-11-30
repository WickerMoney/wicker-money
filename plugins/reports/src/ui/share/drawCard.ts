import type { ShareRank, ShareView } from '../../shared/index.js'

/** The size of a TikTok video frame, and so of the card. */
export const CARD_WIDTH = 1080
export const CARD_HEIGHT = 1920

/** The part of a canvas 2D context the card uses. A test passes a recording stand-in. */
export type Canvas2D = Pick<CanvasRenderingContext2D, 'fillStyle' | 'font' | 'textAlign' | 'textBaseline' | 'fillRect' | 'fillText' | 'measureText'>

/** System fonts only: no web font is loaded (the frame's CSP has `font-src 'none'`), and none is needed. */
export const CARD_FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif'

/**
 * The card is always light, whatever theme the app is in: it is a picture that leaves the app, so it carries its own
 * colours. Text on the background is at least 4.5:1 (ink 15:1, muted 5.6:1, accent 5.9:1).
 */
export const CARD_COLORS = { background: '#fbf8f1', ink: '#1f1d18', muted: '#615c50', accent: '#2a6a49', rule: '#e4ddcd' } as const

/**
 * Where content goes. TikTok covers the right edge with buttons (about 120 px) and the bottom with the caption (about
 * 440 px) and the top with tabs (about 150 px), so everything sits inside this box.
 */
export const SAFE = { left: 72, right: CARD_WIDTH - 168, top: 168, bottom: CARD_HEIGHT - 460 } as const

const NAME_FONT = (px: number, weight = 400): string => `${weight} ${px}px ${CARD_FONT}`

/** One thing to draw. The layout is worked out first, as a list, so it can be squeezed to fit before anything is drawn. */
type Op =
  | { readonly kind: 'rect'; readonly color: string; readonly x: number; readonly y: number; readonly w: number; readonly h: number }
  | {
    readonly kind: 'text'; readonly text: string; readonly color: string; readonly x: number; readonly y: number; readonly px: number
    readonly weight: number; readonly align: 'left' | 'right'; readonly width: number
  }

const WIDTH = SAFE.right - SAFE.left

/** The layout at vertical scale `s` (1 is roomy; smaller squeezes the gaps and, down to 75 %, the type). Returns the ops and the lowest y. */
function layout(view: ShareView, s: number): { ops: Op[]; bottom: number } {
  const ops: Op[] = []
  const f = Math.max(0.75, s)
  const text = (t: string, color: string, x: number, y: number, px: number, weight: number, width: number, align: 'left' | 'right' = 'left'): void => {
    ops.push({ kind: 'text', text: t, color, x, y, px: Math.max(22, Math.round(px * f)), weight, align, width })
  }
  text(view.title, CARD_COLORS.accent, SAFE.left, SAFE.top + 40, 44, 700, WIDTH)
  text(view.period, CARD_COLORS.ink, SAFE.left, SAFE.top + 120, 76, 700, WIDTH)
  let y = SAFE.top + 200
  const ranks = (heading: string, rows: readonly ShareRank[]): void => {
    ops.push({ kind: 'rect', color: CARD_COLORS.rule, x: SAFE.left, y, w: WIDTH, h: 2 })
    y += 44 * s
    text(heading, CARD_COLORS.muted, SAFE.left, y, 30, 600, WIDTH)
    y += 14 * s
    for (const r of rows) {
      y += 54 * s
      text(`${r.rank}. ${r.name}`, CARD_COLORS.ink, SAFE.left, y, 36, 600, r.amount === null ? WIDTH * 0.6 : WIDTH * 0.5)
      text(r.amount ?? r.share, CARD_COLORS.muted, SAFE.right, y, 32, 400, WIDTH * 0.4, 'right')
      if (r.amount !== null) {
        y += 32 * s
        text(r.share, CARD_COLORS.muted, SAFE.left + 40, y, 26, 400, WIDTH * 0.7)
      }
    }
    y += 24 * s
  }
  for (const line of view.lines) {
    ops.push({ kind: 'rect', color: CARD_COLORS.rule, x: SAFE.left, y, w: WIDTH, h: 2 })
    y += 44 * s
    text(line.label, CARD_COLORS.muted, SAFE.left, y, 28, 600, WIDTH)
    y += 64 * s
    text(line.headline, CARD_COLORS.ink, SAFE.left, y, 60, 700, WIDTH)
    for (const d of line.details) {
      y += 38 * s
      text(d, CARD_COLORS.muted, SAFE.left, y, 28, 400, WIDTH)
    }
    y += 30 * s
  }
  if (view.categories.length > 0) { ranks('Top categories', view.categories) }
  if (view.merchants !== null && view.merchants.length > 0) { ranks('Top merchants', view.merchants) }
  return { ops, bottom: y }
}

/** The largest scale, from 1 down to 0.45, at which the card ends above its footer. */
function chooseLayout(view: ShareView): Op[] {
  for (let s = 1; s > 0.45; s -= 0.05) {
    const l = layout(view, s)
    if (l.bottom <= SAFE.bottom - 40) return l.ops
  }
  return layout(view, 0.45).ops
}

/**
 * Draws the card from the redacted view model, and from nothing else: every string it draws is a field of `view`
 * (or a fixed word of the layout: "Top categories", "Top merchants"). It knows no amount, no account and no merchant
 * that the view does not. Long names shrink to fit the width, down to 22 px, and are then squeezed by the canvas.
 * The card squeezes its gaps (and its type, to 75 %) until everything is above the footer.
 *
 * @param c - A 1080 x 1920 canvas context.
 * @param view - From `redactReport`.
 */
export function drawCard(c: Canvas2D, view: ShareView): void {
  c.fillStyle = CARD_COLORS.background
  c.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT)
  c.fillStyle = CARD_COLORS.accent
  c.fillRect(0, 0, CARD_WIDTH, 24)
  c.textBaseline = 'alphabetic'
  for (const op of chooseLayout(view)) {
    if (op.kind === 'rect') {
      c.fillStyle = op.color
      c.fillRect(op.x, op.y, op.w, op.h)
      continue
    }
    let size = op.px
    c.font = NAME_FONT(size, op.weight)
    while (size > 22 && c.measureText(op.text).width > op.width) {
      size -= 2
      c.font = NAME_FONT(size, op.weight)
    }
    c.fillStyle = op.color
    c.textAlign = op.align
    c.fillText(op.text, op.x, op.y, op.width)
  }
  c.fillStyle = CARD_COLORS.muted
  c.textAlign = 'left'
  c.font = NAME_FONT(28)
  c.fillText(view.footer, SAFE.left, SAFE.bottom, WIDTH)
}
