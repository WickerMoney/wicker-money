import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import ReportsPage from '../ReportsPage.js'
import { SharePanel } from './SharePanel.js'
import { DEFAULT_SHARE_SETTINGS, SHARE_FIGURES, redactReport, shareSourceOf, type ShareSettings } from '../../shared/index.js'
import { CARD_HEIGHT, CARD_WIDTH, SAFE, drawCard } from '../share/drawCard.js'
import { renderCardPng, CardError, type CardCanvas } from '../share/renderPng.js'
import { DRAW_DELAY_MS, SAVE_WAIT_MS } from '../share/useCardImage.js'
import { FAKE_PNG, fakeCanvas } from '../testing/fakeCanvas.js'
import { formsOf, generateReport, generateSettings } from '../testing/generateReport.js'
import { ALIASES, MERCHANTS, PURCHASES, ROLES, SUMMARY } from '../testing/fixtures.js'
import { makeApi, makeCtx, type MockApi } from '../testing/makeCtx.js'

const money = (v: string): string => `$${Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

function backend(): MockApi {
  const api = makeApi()
  const answers: Record<string, unknown> = { summary: SUMMARY, merchants: MERCHANTS, 'largest-purchases': PURCHASES, roles: ROLES, aliases: ALIASES }
  api.get.mockImplementation(async (path: string) => answers[path.split('/').pop()!.split('?')[0]!])
  return api
}

const png = (_file?: unknown): Promise<{ filename: string }> => Promise.resolve({ filename: 'saved.png' })

async function openShare(download = vi.fn(png), api = backend()) {
  const canvas = fakeCanvas()
  const user = userEvent.setup()
  render(<ReportsPage ctx={makeCtx(api)} download={download} createCanvas={canvas.make} />)
  await screen.findByText(/Q3 2026, 92 days/)
  await user.click(screen.getByRole('button', { name: 'Share' }))
  await screen.findByText('Share Q3 2026')
  return { user, api, download, canvas }
}

describe('the Share view', () => {
  it('opens with no dollar amount, no merchant, no account name, and asks for no merchants', async () => {
    const { api } = await openShare()
    const text = document.body.textContent ?? ''
    expect(text).not.toMatch(/\$/)
    expect(text).not.toContain('Blue Bottle')
    expect(api.get.mock.calls.some((c) => String(c[0]).includes('/merchants'))).toBe(false)
    expect(screen.getByRole('group', { name: 'Card preview' }).textContent).toContain('% of income')
    expect(screen.getByLabelText('Income')).toHaveProperty('value', 'hidden')
    expect(screen.getByRole('status').textContent).toMatch(/^(Share view for Q3 2026 is ready\.|Image ready\.)$/)
  })

  it('says "Image ready." once the card is drawn for the settings, and draws once for a run of changes', async () => {
    const { user, canvas } = await openShare()
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Image ready.'))
    expect(canvas.log.canvases).toBe(1)
    await user.selectOptions(screen.getByLabelText('Income'), 'rounded')
    await user.selectOptions(screen.getByLabelText('Spending'), 'exact')
    await waitFor(() => expect(canvas.log.canvases).toBe(2))
    expect(document.body.textContent).toMatch(/about \$10005\.0000|about \$\d/)
  })

  it('shows merchant names only after asking, then fetches them, with no amounts unless chosen', async () => {
    const { user, api } = await openShare()
    await user.click(screen.getByLabelText('Show my top merchants by name'))
    await waitFor(() => expect(api.get.mock.calls.some((c) => String(c[0]).includes('/merchants'))).toBe(true))
    const preview = screen.getByRole('group', { name: 'Card preview' })
    await waitFor(() => expect(preview.textContent).toContain('BLUE BOTTLE'))
    expect(preview.textContent).not.toMatch(/\$/)
    await user.selectOptions(screen.getByLabelText('Merchant amounts'), 'exact')
    await waitFor(() => expect(preview.textContent).toMatch(/\$200\.0000/))
    await user.click(screen.getByLabelText('Show my top merchants by name'))
    expect(preview.textContent).not.toContain('BLUE BOTTLE')
  })

  it('keeps the settings when another view is opened and back', async () => {
    const { user } = await openShare()
    await user.selectOptions(screen.getByLabelText('Saved'), 'rounded')
    await user.click(screen.getByRole('button', { name: 'Merchants' }))
    await screen.findByText(/Merchants, Q3 2026/)
    await user.click(screen.getByRole('button', { name: 'Share' }))
    await screen.findByText('Share Q3 2026')
    expect(screen.getByLabelText('Saved')).toHaveProperty('value', 'rounded')
  })

  it('says there is nothing to share for a period with no data', async () => {
    const api = backend()
    api.get.mockImplementation(async (path: string) => path.includes('/summary') ? { ...SUMMARY, hasData: false } : undefined)
    const user = userEvent.setup()
    render(<ReportsPage ctx={makeCtx(api)} download={vi.fn(png)} />)
    await screen.findByText('Nothing to report yet')
    await user.click(screen.getByRole('button', { name: 'Share' }))
    expect(await screen.findByText('Nothing to share yet')).not.toBeNull()
    expect(screen.queryByRole('button', { name: 'Save image' })).toBeNull()
  })

  it('describes the picture for alt text, from the same redacted text', async () => {
    await openShare()
    const text = screen.getByText(/^Money recap, Q3 2026\./).textContent ?? ''
    expect(text).toContain('Spending:')
    expect(text).not.toMatch(/\$/)
  })
})

describe('Save image', () => {
  it('passes the drawn PNG to the host from the click, named for the period alone, and says it was saved', async () => {
    const { user, download } = await openShare()
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Image ready.'))
    await user.click(screen.getByRole('button', { name: 'Save image' }))
    await waitFor(() => expect(download).toHaveBeenCalledOnce())
    const file = download.mock.calls[0]![0] as unknown as { filename: string; mime: string; data: ArrayBuffer }
    expect(file.filename).toBe('wicker-money-q3-2026-share')
    expect(file.mime).toBe('image/png')
    expect([...new Uint8Array(file.data).slice(0, 8)]).toEqual([...FAKE_PNG.slice(0, 8)])
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Saved saved.png.'))
    expect(screen.getAllByText(/Saved saved\.png\./).length).toBeGreaterThan(0)
  })

  it('does not announce "Image ready." over a save that was asked for before the card was ready', async () => {
    const { user, download } = await openShare()
    await user.click(screen.getByRole('button', { name: 'Save image' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Saved saved.png.'))
    await new Promise((r) => setTimeout(r, DRAW_DELAY_MS + 300))
    expect(download).toHaveBeenCalledOnce()
    expect(screen.getByRole('status').textContent).toBe('Saved saved.png.')
  })

  it('draws at once when clicked before the delay is over, and still saves', async () => {
    const { user, download, canvas } = await openShare()
    expect(DRAW_DELAY_MS).toBeGreaterThan(0)
    await user.click(screen.getByRole('button', { name: 'Save image' }))
    await waitFor(() => expect(download).toHaveBeenCalledOnce())
    expect(canvas.log.canvases).toBe(1)
  })

  it('gives each save its own copy of the bytes, because the host takes them', async () => {
    const seen: number[] = []
    const download = vi.fn(async (f: { data: ArrayBuffer }) => { seen.push(f.data.byteLength); structuredClone(f.data, { transfer: [f.data] }); return { filename: 'a.png' } })
    const { user } = await openShare(download as never)
    await user.click(screen.getByRole('button', { name: 'Save image' }))
    await waitFor(() => expect(download).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Saved a.png.'))
    await user.click(screen.getByRole('button', { name: 'Save image' }))
    await waitFor(() => expect(download).toHaveBeenCalledTimes(2))
    expect(seen[0]).toBeGreaterThan(8)
    expect(seen[1]).toBe(seen[0])
  })

  it.each([
    ['gesture_required', /Click Save again/],
    ['rate_limited', /one file every few seconds/],
    ['file_too_large', /too large/],
    ['file_invalid', /not a valid PNG/],
    ['file_type_not_allowed', /does not allow saving/],
    ['not_supported', /not available here/],
    ['grant_denied', /not available here/],
    ['something_else', /could not be saved/],
  ])('says in plain words what a refusal of %s means', async (code, words) => {
    const err = Object.assign(new Error('host said no'), { code })
    const { user } = await openShare(vi.fn(() => Promise.reject(err)))
    await user.click(screen.getByRole('button', { name: 'Save image' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch(words)
    expect(screen.getByRole('status').textContent).toMatch(words)
    // The button is usable again, and focus is where it was.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save image' }).getAttribute('aria-disabled')).toBeNull())
  })

  it('without a host download (not a sandboxed frame) says saving is not available', async () => {
    const user = userEvent.setup()
    render(<ReportsPage ctx={makeCtx(backend())} createCanvas={fakeCanvas().make} />)
    await screen.findByText(/Q3 2026, 92 days/)
    await user.click(screen.getByRole('button', { name: 'Share' }))
    await user.click(await screen.findByRole('button', { name: 'Save image' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/not available here/)
  })

  it('is busy, not disabled, while it saves; focus stays; a second click is ignored', async () => {
    let finish: (v: { filename: string }) => void = () => undefined
    const download = vi.fn(() => new Promise<{ filename: string }>((r) => { finish = r }))
    const { user } = await openShare(download)
    const button = screen.getByRole('button', { name: 'Save image' })
    button.focus()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('true'))
    expect(button.hasAttribute('disabled')).toBe(false)
    expect(document.activeElement).toBe(button)
    await user.keyboard('{Enter}')
    expect(download).toHaveBeenCalledOnce()
    finish({ filename: 'k.png' })
    await waitFor(() => expect(button.getAttribute('aria-disabled')).toBeNull())
    expect(document.activeElement).toBe(button)
  })

  it('says to click again when the card is not drawn within the wait, instead of using up the click', async () => {
    expect(SAVE_WAIT_MS).toBeLessThanOrEqual(4000)
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      let finish: (b: Blob | null) => void = () => undefined
      const never = (): CardCanvas => ({ width: 0, height: 0, getContext: () => fakeCanvas().make().getContext('2d'), toBlob: (cb) => { finish = cb }, toDataURL: () => '' })
      const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) })
      render(<ReportsPage ctx={makeCtx(backend())} download={vi.fn(png)} createCanvas={never} />)
      await screen.findByText(/Q3 2026, 92 days/)
      await user.click(screen.getByRole('button', { name: 'Share' }))
      await user.click(await screen.findByRole('button', { name: 'Save image' }))
      await vi.advanceTimersByTimeAsync(SAVE_WAIT_MS + 100)
      expect((await screen.findByRole('alert')).textContent).toMatch(/took too long to draw/)
      // When it is drawn at last, that is announced, so the person knows to click again.
      finish(new Blob([FAKE_PNG], { type: 'image/png' }))
      await vi.advanceTimersByTimeAsync(50)
      await waitFor(() => expect(screen.getAllByRole('status').map((e) => e.textContent)).toContain('Image ready.'))
    } finally { vi.useRealTimers() }
  })

  it('says the browser cannot draw when there is no 2D context', async () => {
    const none = (): CardCanvas => ({ width: 0, height: 0, getContext: () => null, toBlob: () => undefined, toDataURL: () => '' })
    const user = userEvent.setup()
    render(<ReportsPage ctx={makeCtx(backend())} download={vi.fn(png)} createCanvas={none} />)
    await screen.findByText(/Q3 2026, 92 days/)
    await user.click(screen.getByRole('button', { name: 'Share' }))
    await waitFor(() => expect(screen.getAllByRole('alert').some((a) => /cannot draw the image/.test(a.textContent ?? ''))).toBe(true))
  })
})

describe('the card', () => {
  const g = generateReport(11)
  const view = (s: ShareSettings, merchants = true) => redactReport(shareSourceOf(g.summary, merchants ? g.merchants : null), s, money)

  it('draws only what the view model holds, in the safe area, on a 1080 x 1920 canvas', async () => {
    const worst: ShareSettings = { figures: Object.fromEntries(SHARE_FIGURES.map((id) => [id, 'exact'])) as ShareSettings['figures'], categories: 'exact', showMerchants: true, merchants: 'exact' }
    for (const s of [DEFAULT_SHARE_SETTINGS, worst]) {
      const v = view(s)
      const { make, log } = fakeCanvas()
      const out = await renderCardPng(v, make)
      expect(out.via).toBe('toBlob')
      const allowed = new Set<string>([
        v.title, v.period, v.footer, 'Top categories', 'Top merchants',
        ...v.lines.flatMap((l) => [l.label, l.headline, ...l.details]),
        ...[...v.categories, ...(v.merchants ?? [])].flatMap((r) => [`${r.rank}. ${r.name}`, r.share, ...(r.amount === null ? [] : [r.amount])]),
      ])
      for (const t of log.texts) expect(allowed.has(t), `drew ${JSON.stringify(t)}`).toBe(true)
      for (const [t, y] of log.places) expect(y <= SAFE.bottom && y >= SAFE.top - 10, `${t} at ${y}`).toBe(true)
      expect(log.rects[0]).toEqual([0, 0, CARD_WIDTH, CARD_HEIGHT])
    }
  })

  it('falls back to toDataURL when toBlob gives nothing, and refuses when neither gives a PNG', async () => {
    const base = fakeCanvas().make
    const noBlob = (): CardCanvas => { const c = base(); return Object.assign(Object.create(c) as CardCanvas, { getContext: c.getContext.bind(c), toDataURL: c.toDataURL.bind(c), toBlob: (cb: (b: Blob | null) => void) => { cb(null) } }) }
    expect((await renderCardPng(view(DEFAULT_SHARE_SETTINGS), noBlob)).via).toBe('toDataURL')
    const neither = (): CardCanvas => ({ width: 0, height: 0, getContext: base().getContext.bind(base()), toBlob: (cb) => { cb(null) }, toDataURL: () => 'data:,' })
    await expect(renderCardPng(view(DEFAULT_SHARE_SETTINGS), neither)).rejects.toBeInstanceOf(CardError)
  })

  it('draws the whole card without throwing for an empty-merchants and no-category view', () => {
    const { make, log } = fakeCanvas()
    drawCard(make().getContext('2d')!, { ...view(DEFAULT_SHARE_SETTINGS), categories: [], merchants: [] })
    expect(log.texts.length).toBeGreaterThan(5)
  })
})

describe('what is hidden is not on the page, in the image or in its name (generated reports and settings)', () => {
  it('holds for 40 generated reports with random settings: DOM text and attributes, every drawn string, the file name, the live region', async () => {
    const fmt = (v: string): string => money(v)
    for (let seed = 500; seed < 540; seed++) {
      const g = generateReport(seed, { negativeLeftOver: seed % 3 === 0 })
      const settings = generateSettings(seed)
      const canvas = fakeCanvas()
      const download = vi.fn(png)
      const user = userEvent.setup()
      const { unmount, container } = render(
        <SharePanel summary={g.summary} merchants={g.merchants} settings={settings} onSettings={() => undefined} busy={false}
          formatMoney={fmt} download={download} announce={() => undefined} createCanvas={canvas.make} />,
      )
      await user.click(screen.getByRole('button', { name: 'Save image' }))
      await waitFor(() => expect(download).toHaveBeenCalledOnce())
      const file = download.mock.calls[0]![0] as unknown as { filename: string }
      const everything = [container.outerHTML, container.textContent ?? '', file.filename, ...canvas.log.texts].join('\n')

      const t = g.summary.current.totals
      const own = { income: t.income, spending: t.spending, debtPayments: t.debtPayments, leftOver: t.leftOver, saved: g.summary.comparison.saved.current }
      const hidden: string[] = SHARE_FIGURES.filter((id) => settings.figures[id] === 'hidden').map((id) => own[id])
      const p = g.summary.previous.totals
      hidden.push(p.income, p.spending, p.debtPayments, p.leftOver, g.summary.comparison.saved.prior, g.summary.runway.balance, g.summary.sinking.withdrawals)
      if (settings.categories === 'hidden') hidden.push(...g.summary.categories.map((c) => c.amount))
      if (!settings.showMerchants || settings.merchants === 'hidden') hidden.push(...g.merchants.groups.map((m) => m.total))
      for (const a of g.summary.current.saved.accounts) hidden.push(a.startBalance, a.endBalance, a.net)

      const bounded = (form: string): RegExp => new RegExp(`(?<![\\d,.])${form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d|,\\d)`)
      for (const amount of hidden) for (const form of formsOf(amount)) expect(bounded(form).test(everything), `seed ${seed}, ${form}`).toBe(false)
      for (const name of g.accountNames) expect(everything, `seed ${seed}`).not.toContain(name)
      for (const s of g.summary.current.sinkingFunds) expect(everything).not.toContain(s.name)
      if (!settings.showMerchants) for (const name of g.merchantNames) expect(everything, `seed ${seed}`).not.toContain(name)
      expect(file.filename).toBe('wicker-money-october-2026-share')
      unmount()
    }
  }, 60_000)
})
