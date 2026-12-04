/**
 * The index to move to for an arrow-key press in a row of controls, or `-1` for any other key.
 * Left and Up go back, Right and Down go forward, Home and End jump; it wraps at the ends.
 *
 * Internal to the package.
 */
export function rovingTarget(key: string, current: number, count: number): number {
  if (count <= 0) return -1
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return (current + 1) % count
    case 'ArrowLeft':
    case 'ArrowUp':
      return (current - 1 + count) % count
    case 'Home':
      return 0
    case 'End':
      return count - 1
    default:
      return -1
  }
}
