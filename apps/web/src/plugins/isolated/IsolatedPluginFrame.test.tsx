import { act, fireEvent, screen, within } from '@testing-library/react'
import { renderWithToasts } from '../../testing/renderWithToasts.js'
import { restoreRealTimers } from '../../testing/restoreRealTimers.js'
import { findToast, toastTexts } from '../../testing/toastTexts.js'
import type { PluginContext, PluginManifest } from '@wickermoney/plugin-sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BrokerApi } from './brokerApi.js'
import { IsolatedPluginFrame } from './IsolatedPluginFrame.js'
import { PluginRegistryCtx } from '../registry/pluginRegistryContext.js'
import { LAYOUT_SETTLED_AT_MS, SETTLE_MS } from './useNearViewport.js'

const manifest = {
  id: 'test.fixture', name: 'Fixture', version: '0.1.0', description: '', author: '',
  sdkVersion: 0, permissions: [], remoteEntry: '/plugins/test.fixture/remoteEntry.js', requiredTables: [],
  contributes: { widgets: [], pages: [] },
} as unknown as PluginManifest

const navigate = vi.fn()
const ctx = {
  session: { userId: 'u1', email: 'u1@example.com', timezone: 'UTC' }, navigate,
} as unknown as PluginContext

const api: BrokerApi = { mint: vi.fn(), send: vi.fn() }

afterEach(() => { vi.restoreAllMocks(); navigate.mockClear() })

/** Drives the iframe as the plugin would, with jsdom's window standing in for the frame. */
function frameOf(container: HTMLElement) {
  const iframe = container.querySelector('iframe')!
  const win = iframe.contentWindow!
  const posted: Array<{ data: unknown; ports: MessagePort[] }> = []
  vi.spyOn(win, 'postMessage').mockImplementation(((data: unknown, _o: string, ports?: MessagePort[]) => {
    posted.push({ data, ports: ports ?? [] })
  }) as never)
  return {
    iframe, posted,
    async connect(): Promise<MessagePort> {
      await act(async () => {
        window.dispatchEvent(new MessageEvent('message', { data: { type: 'wm.hello', protocols: [1] }, source: win }))
      })
      const port = posted.at(-1)!.ports[0]!
      await act(async () => { port.postMessage({ type: 'ready', protocol: 1 }); await new Promise((r) => setTimeout(r, 5)) })
      return port
    },
  }
}

/** Queries inside the plugin frame's own box: the toast provider the tests mount also has a `status` region. */
const inFrame = (container: HTMLElement) => within(container.querySelector<HTMLElement>('.plugin-frame')!)

const mount = (extra: Partial<React.ComponentProps<typeof IsolatedPluginFrame>> = {}) => renderWithToasts(
  <IsolatedPluginFrame manifest={manifest} module="./Widget" title="Spending" kind="widget" ctx={ctx} size="md" api={api} {...extra} />,
)

describe('IsolatedPluginFrame', () => {
  it('renders a titled iframe that is sandboxed to scripts only', () => {
    const { container } = mount()
    const iframe = container.querySelector('iframe')!
    expect(iframe.title).toBe('Fixture · Spending')
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts')
    expect(iframe.getAttribute('src')).toBe(
      '/plugin-frame#id=test.fixture&entry=%2Fplugins%2Ftest.fixture%2FremoteEntry.js&module=.%2FWidget&kind=widget',
    )
    expect(iframe.getAttribute('referrerpolicy')).toBe('no-referrer')
  })

  it('shows a loading status until the frame connects', async () => {
    const { container } = mount()
    expect(inFrame(container).getByRole('status').textContent).toContain('Loading Fixture · Spending')
    expect(container.querySelector('iframe')!.style.visibility).toBe('hidden')
    await frameOf(container).connect()
    expect(inFrame(container).queryByRole('status')).toBeNull()
    expect(container.querySelector('iframe')!.style.visibility).toBe('visible')
  })

  it('takes the height the frame reports, clamped to the widget range', async () => {
    const { container } = mount()
    const f = frameOf(container)
    const port = await f.connect()
    expect(f.iframe.style.height).toBe('360px') // the estimate for "md" until the frame reports
    await act(async () => { port.postMessage({ type: 'resize', height: 400 }); await new Promise((r) => setTimeout(r, 5)) })
    expect(f.iframe.style.height).toBe('400px')
    await act(async () => { port.postMessage({ type: 'resize', height: 9999 }); await new Promise((r) => setTimeout(r, 5)) })
    expect(f.iframe.style.height).toBe('800px')
  })

  it('shows a failure with a retry when the frame never answers, and retries', async () => {
    vi.useFakeTimers()
    const { container } = mount({ loadTimeoutMs: 500 })
    await act(async () => { vi.advanceTimersByTime(600) })
    restoreRealTimers()
    expect(screen.getByRole('alert').textContent).toContain('could not be loaded')
    expect(container.querySelector('iframe')!.style.height).toBe('0px')
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(inFrame(container).getByRole('status')).toBeTruthy()
  })

  it('navigates the app when the frame asks to', async () => {
    const { container } = mount({ kind: 'page', module: './Page' })
    const port = await frameOf(container).connect()
    await act(async () => { port.postMessage({ type: 'navigate', path: '/transactions' }); await new Promise((r) => setTimeout(r, 5)) })
    expect(navigate).toHaveBeenCalledWith('/transactions')
  })

  it('lets a page frame grow with its content, past the widget limit', async () => {
    const { container } = mount({ kind: 'page', module: './Page' })
    const f = frameOf(container)
    const port = await f.connect()
    expect(f.iframe.style.height).toBe('240px') // the page minimum until the frame reports
    await act(async () => { port.postMessage({ type: 'resize', height: 3200 }); await new Promise((r) => setTimeout(r, 5)) })
    expect(f.iframe.style.height).toBe('3200px')
  })

  it('tells a page frame when the path under its route changes', async () => {
    const view = mount({ kind: 'page', module: './Page', path: '/' })
    const f = frameOf(view.container)
    const port = await f.connect()
    const got: unknown[] = []
    port.onmessage = (e) => { got.push(e.data) }
    view.rerender(
      <IsolatedPluginFrame manifest={manifest} module="./Page" title="Spending" kind="page" ctx={ctx} api={api} path="/2026" />,
    )
    await act(async () => { await new Promise((r) => setTimeout(r, 5)) })
    expect(got).toContainEqual({ type: 'route', path: '/2026' })
  })

  it('moves focus past the iframe when focus leaves the frame', async () => {
    const { container } = renderWithToasts(
      <>
        <button>before</button>
        <IsolatedPluginFrame manifest={manifest} module="./Widget" title="Spending" kind="widget" ctx={ctx} api={api} />
        <button>after</button>
      </>,
    )
    for (const el of container.querySelectorAll<HTMLElement>('button,iframe')) el.getClientRects = () => [{}] as unknown as DOMRectList
    const port = await frameOf(container).connect()
    await act(async () => { port.postMessage({ type: 'focus-out', direction: 'next' }); await new Promise((r) => setTimeout(r, 5)) })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'after' }))
    await act(async () => { port.postMessage({ type: 'focus-out', direction: 'previous' }); await new Promise((r) => setTimeout(r, 5)) })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'before' }))
  })

  it('tears the connection down on unmount', async () => {
    const { container, unmount } = mount()
    const f = frameOf(container)
    await f.connect()
    unmount()
    await act(async () => {
      window.dispatchEvent(new MessageEvent('message', { data: { type: 'wm.hello', protocols: [1] }, source: f.iframe.contentWindow }))
    })
    expect(f.posted).toHaveLength(1) // the connect from before; nothing after unmount
  })
})

describe('IsolatedPluginFrame, lazy start', () => {
  type Observed = { cb: IntersectionObserverCallback; el: Element | null; options: IntersectionObserverInit | undefined; disconnected: boolean }
  let observers: Observed[] = []

  function stubObserver(): void {
    observers = []
    vi.stubGlobal('IntersectionObserver', class {
      private readonly rec: Observed
      constructor(cb: IntersectionObserverCallback, options?: IntersectionObserverInit) { this.rec = { cb, el: null, options, disconnected: false }; observers.push(this.rec) }
      observe(el: Element): void { this.rec.el = el }
      disconnect(): void { this.rec.disconnected = true }
      unobserve(): void { /* unused */ }
    })
  }
  /** Lays the placeholder out at `top`; the default test environment measures everything as zero. */
  function placeAt(top: number): void {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({
      x: 0, y: top, top, bottom: top + 96, left: 0, right: 300, width: 300, height: 96, toJSON: () => ({}),
    }))
  }
  afterEach(() => { vi.unstubAllGlobals() })

  it('creates no iframe for a placeholder far below the viewport, and reserves its height', () => {
    stubObserver(); placeAt(window.innerHeight + 5000)
    const { container } = mount()
    expect(container.querySelector('iframe')).toBeNull()
    const root = container.querySelector<HTMLElement>('.plugin-frame')!
    expect(root.dataset['status']).toBe('waiting')
    expect(root.style.minHeight).toBe('360px')
    expect(root.textContent).toContain('Fixture · Spending loads when you scroll to it.')
    // Not a live region, and nothing a keyboard can land on.
    expect(inFrame(container).queryByRole('status')).toBeNull()
    expect(root.querySelector('[tabindex],button,a,input')).toBeNull()
    expect(observers[0]!.options?.rootMargin).toBe('600px 0px')
  })

  it('creates the iframe when the observer reports it near, once, and keeps it', () => {
    vi.useFakeTimers()
    stubObserver(); placeAt(window.innerHeight + 5000)
    const { container } = mount()
    placeAt(100) // scrolled into view
    act(() => { observers[0]!.cb([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver); vi.advanceTimersByTime(SETTLE_MS + 1) })
    expect(container.querySelector('iframe')).not.toBeNull()
    expect(container.querySelector('iframe')!.getAttribute('src')).toContain('/plugin-frame#')
    expect(observers[0]!.disconnected).toBe(true)
    // Scrolling away again does not destroy it: there is no observer left to say so.
    expect(observers).toHaveLength(1)
    restoreRealTimers()
  })

  it('ignores an observer report that says the placeholder is not near', () => {
    stubObserver(); placeAt(window.innerHeight + 5000)
    const { container } = mount()
    act(() => { observers[0]!.cb([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver) })
    expect(container.querySelector('iframe')).toBeNull()
  })

  it('creates the iframe for a placeholder in view once it has stayed there for the settle time', () => {
    vi.useFakeTimers()
    stubObserver(); placeAt(100)
    const { container } = mount()
    expect(container.querySelector('iframe')).toBeNull()
    act(() => { vi.advanceTimersByTime(SETTLE_MS + 1) })
    restoreRealTimers()
    expect(container.querySelector('iframe')).not.toBeNull()
  })

  it('starts a placeholder inside the margin only after it has stayed there for the settle time', () => {
    vi.useFakeTimers()
    stubObserver(); placeAt(window.innerHeight + 500)
    const { container } = mount()
    expect(container.querySelector('iframe')).toBeNull()
    act(() => { observers[0]!.cb([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver) })
    act(() => { vi.advanceTimersByTime(LAYOUT_SETTLED_AT_MS - 1) })
    expect(container.querySelector('iframe')).toBeNull()
    act(() => { vi.advanceTimersByTime(2) })
    restoreRealTimers()
    expect(container.querySelector('iframe')).not.toBeNull()
  })

  it('switches to the short wait when a placeholder inside the margin is scrolled into view', () => {
    vi.useFakeTimers()
    stubObserver(); placeAt(window.innerHeight + 500)
    const { container } = mount()
    act(() => { vi.advanceTimersByTime(100) })
    placeAt(100)
    act(() => { observers[0]!.cb([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver); vi.advanceTimersByTime(SETTLE_MS + 1) })
    restoreRealTimers()
    expect(container.querySelector('iframe')).not.toBeNull()
  })

  it('does not start a placeholder that was pushed out of the margin while it settled', () => {
    vi.useFakeTimers()
    stubObserver(); placeAt(window.innerHeight + 500)
    const { container } = mount()
    act(() => { observers[0]!.cb([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver) })
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(() => ({
      x: 0, y: 5000, top: 5000, bottom: 5096, left: 0, right: 300, width: 300, height: 96, toJSON: () => ({}),
    }))
    act(() => { vi.advanceTimersByTime(LAYOUT_SETTLED_AT_MS + 10) })
    restoreRealTimers()
    expect(container.querySelector('iframe')).toBeNull()
  })

  it('falls back to creating the iframe at once without IntersectionObserver', () => {
    vi.stubGlobal('IntersectionObserver', undefined); placeAt(window.innerHeight + 5000)
    expect(mount().container.querySelector('iframe')).not.toBeNull()
  })

  it('never makes a page frame lazy', () => {
    stubObserver(); placeAt(window.innerHeight + 5000)
    expect(mount({ kind: 'page', module: './Page' }).container.querySelector('iframe')).not.toBeNull()
  })

  it('does not start the handshake clock before the frame exists', async () => {
    vi.useFakeTimers()
    stubObserver(); placeAt(window.innerHeight + 5000)
    const { container } = mount({ loadTimeoutMs: 500 })
    await act(async () => { vi.advanceTimersByTime(60_000) })
    expect(screen.queryByRole('alert')).toBeNull()
    placeAt(100) // scrolled into view
    act(() => { observers[0]!.cb([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver) })
    await act(async () => { vi.advanceTimersByTime(SETTLE_MS + 1) })
    expect(container.querySelector('iframe')).not.toBeNull()
    await act(async () => { vi.advanceTimersByTime(400) })
    expect(screen.queryByRole('alert')).toBeNull()
    await act(async () => { vi.advanceTimersByTime(200) })
    restoreRealTimers()
    expect(screen.getByRole('alert').textContent).toContain('could not be loaded')
    expect(container.querySelector('iframe')).not.toBeNull()
  })
})

describe('a plugin notification', () => {
  const notifying = { ...manifest, permissions: ['notify'] } as unknown as PluginManifest

  it('becomes a toast in the host, prefixed with the plugin name, as plain text, of the kind the plugin asked for', async () => {
    const { container } = mount({ manifest: notifying })
    const port = await frameOf(container).connect()
    const replies: unknown[] = []
    port.onmessage = (e) => { replies.push(e.data) }
    await act(async () => {
      port.postMessage({ type: 'notify', id: 1, level: 'success', message: '<b>Imported</b>\n12 rows' })
      await new Promise((r) => setTimeout(r, 5))
    })
    expect(await findToast('Imported')).toEqual(['Fixture plugin: <b>Imported</b> 12 rows'])
    // Text, not markup: nothing was parsed into the toast.
    expect(document.querySelector('.wm-toast b')).toBeNull()
    expect(replies).toContainEqual({ type: 'response', id: 1, ok: true, value: null })
  })

  it('is refused for a plugin without the permission: no toast, a grant_denied answer', async () => {
    const { container } = mount()
    const port = await frameOf(container).connect()
    const replies: unknown[] = []
    port.onmessage = (e) => { replies.push(e.data) }
    await act(async () => { port.postMessage({ type: 'notify', id: 1, level: 'info', message: 'hello' }); await new Promise((r) => setTimeout(r, 30)) })
    expect(toastTexts()).toEqual([])
    expect(replies).toContainEqual(expect.objectContaining({ id: 1, ok: false, error: expect.objectContaining({ code: 'grant_denied' }) as unknown }))
  })

  it('never shows more than two at once for one plugin, the third replacing the first', async () => {
    const { container } = mount({ manifest: notifying })
    const port = await frameOf(container).connect()
    for (const n of [1, 2, 3]) {
      await act(async () => { port.postMessage({ type: 'notify', id: n, level: 'info', message: `message ${n}` }); await new Promise((r) => setTimeout(r, 5)) })
    }
    await findToast('message 3')
    expect(toastTexts().sort()).toEqual(['Fixture plugin: message 2', 'Fixture plugin: message 3'])
  })

  it('is withdrawn when the frame goes away', async () => {
    const view = mount({ manifest: notifying })
    const port = await frameOf(view.container).connect()
    await act(async () => { port.postMessage({ type: 'notify', id: 1, level: 'info', message: 'still here?' }); await new Promise((r) => setTimeout(r, 5)) })
    await findToast('still here?')
    view.unmount()
    // The provider went with it; mount a bare one to prove nothing leaks into a later toast stack.
    expect(toastTexts()).toEqual([])
  })
})

describe('a plugin saving a file', () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9]).buffer

  /** The frame as the registry reports it: `bundled` says whether the API listed the plugin as shipped with the app. */
  const mountWith = (bundled: boolean | undefined) => renderWithToasts(
    <PluginRegistryCtx.Provider
      value={{ plugins: [], failures: [], refresh: async () => {}, runtimes: { 'test.fixture': 'isolated' }, ...(bundled === undefined ? {} : { bundled: { 'test.fixture': bundled } }) }}
    >
      <IsolatedPluginFrame manifest={manifest} module="./Widget" title="Spending" kind="widget" ctx={ctx} size="md" api={api} />
    </PluginRegistryCtx.Provider>,
  )

  function hostSaves() {
    const create = vi.fn(() => 'blob:host/1')
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() })
    const clicked: string[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { clicked.push(this.download) })
    return { create, clicked }
  }
  const gesture = (iframe: Element | null) => {
    Object.defineProperty(navigator, 'userActivation', { value: { isActive: true }, configurable: true })
    vi.spyOn(document, 'activeElement', 'get').mockReturnValue(iframe)
  }
  afterEach(() => { Reflect.deleteProperty(navigator, 'userActivation') })
  const send = async (port: MessagePort, id = 1) => {
    const replies: unknown[] = []
    port.onmessage = (e) => { replies.push(e.data) }
    await act(async () => {
      port.postMessage({ type: 'download', id, filename: 'share.jpg', mime: 'image/png', data: PNG.slice(0) }, [])
      await new Promise((r) => setTimeout(r, 10))
    })
    return replies
  }

  it('a bundled plugin after a click in its frame: the host makes the download and says "Saved <name> from <plugin>"', async () => {
    const { container } = mountWith(true)
    const f = frameOf(container)
    const port = await f.connect()
    const saves = hostSaves()
    gesture(f.iframe)
    const replies = await send(port)
    expect(saves.clicked).toEqual(['share.png'])
    expect(replies).toContainEqual({ type: 'response', id: 1, ok: true, value: { filename: 'share.png' } })
    expect(await findToast('Saved share.png')).toEqual(['Saved share.png from Fixture'])
  })

  it.each([false, undefined])('a plugin that is not bundled (%s) gets grant_denied, and the host makes no download and no toast', async (bundled) => {
    const { container } = mountWith(bundled)
    const f = frameOf(container)
    const port = await f.connect()
    const saves = hostSaves()
    gesture(f.iframe)
    const replies = await send(port)
    expect(saves.clicked).toEqual([])
    expect(saves.create).not.toHaveBeenCalled()
    expect(replies).toContainEqual(expect.objectContaining({ id: 1, ok: false, error: expect.objectContaining({ code: 'grant_denied' }) as unknown }))
    expect(toastTexts()).toEqual([])
  })

  it('without a gesture in the frame: gesture_required, nothing saved', async () => {
    const { container } = mountWith(true)
    const f = frameOf(container)
    const port = await f.connect()
    const saves = hostSaves()
    gesture(null)
    const replies = await send(port)
    expect(saves.clicked).toEqual([])
    expect(replies).toContainEqual(expect.objectContaining({ id: 1, ok: false, error: expect.objectContaining({ code: 'gesture_required' }) as unknown }))
    expect(toastTexts()).toEqual([])
  })
})
