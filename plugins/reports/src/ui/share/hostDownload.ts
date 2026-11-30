/**
 * What the sandboxed frame gives a page to save a file: the host's `download` message (SDK `/isolated`
 * `HostConnection.download`), passed by the frame as the page prop `download`.
 *
 * It is not on `PluginContext` (adding it would be an SDK change), so a page reads it as an optional prop, the way a page
 * reads `path`. It is absent when the page runs anywhere but a sandboxed frame.
 */
export type HostDownload = (file: {
  readonly filename: string
  readonly mime: string
  readonly data: ArrayBuffer
}) => Promise<{ readonly filename: string }>

/** The message for a refused save, in plain words. `code` is a `PluginErrorCode` or something unexpected. */
export function saveFailure(code: string | undefined): string {
  switch (code) {
    case 'gesture_required': return 'The browser did not count that as a click on the button. Click Save again.'
    case 'rate_limited': return 'Saving is limited to one file every few seconds. Wait a moment, then click Save again.'
    case 'file_too_large': return 'The image is too large to save (the limit is 5 MB). Hide the merchant names and try again.'
    case 'file_invalid': return 'The image could not be saved because it was not a valid PNG. Change a setting and click Save again.'
    case 'file_type_not_allowed': return 'This app does not allow saving that kind of file from a plugin.'
    case 'not_supported':
    case 'grant_denied':
      return 'Saving an image is not available here. This version of Wicker Money only lets its own bundled plugins save files, and only in the sandboxed frame.'
    case 'disconnected': return 'The connection to Wicker Money was closed. Reload the page and try again.'
    default: return 'The image could not be saved. Click Save again.'
  }
}
