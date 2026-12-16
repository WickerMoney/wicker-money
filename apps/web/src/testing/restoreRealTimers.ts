import { act } from '@testing-library/react'
import { vi } from 'vitest'

/** Longer than jsdom's one-frame delay (1000 / 60 ms). */
const FRAME_MS = 20

/**
 * Use this instead of `vi.useRealTimers()` in a test that renders something.
 *
 * jsdom schedules its animation frames with the global `setTimeout`, so under
 * fake timers that timeout is a fake one, and a DOM or focus change is enough to
 * schedule it. If the fake clock is removed while it is pending, jsdom still
 * believes a frame is scheduled and `requestAnimationFrame` never fires again
 * for the rest of the file (a toast, for one, then never shows). Running the
 * frame first leaves nothing behind.
 */
export function restoreRealTimers(): void {
  act(() => { vi.advanceTimersByTime(FRAME_MS) })
  vi.useRealTimers()
}
