import { vi, type Mock } from 'vitest'
import type { PluginApi, PluginContext } from '@wickermoney/plugin-sdk'

/** A plugin API whose every method is a mock a test can program and inspect. */
export interface MockApi {
  readonly get: Mock<(path: string, init?: RequestInit) => Promise<unknown>>
  readonly post: Mock<(path: string, body: unknown) => Promise<unknown>>
  readonly put: Mock<(path: string, body: unknown) => Promise<unknown>>
  readonly del: Mock<(path: string) => Promise<unknown>>
}

/** @returns An API whose methods resolve to `undefined` until a test says otherwise. */
export function makeApi(): MockApi {
  return { get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn() }
}

/** A context around a mocked API, formatting money as `$value` and dates as they come. */
export function makeCtx(api: MockApi, timezone = 'America/New_York'): PluginContext {
  return {
    session: { userId: 'u1', email: 'u@example.com', timezone },
    api: api as unknown as PluginApi,
    navigate: vi.fn(),
    formatMoney: (value) => `$${value}`,
    formatDate: (value) => value,
  }
}
