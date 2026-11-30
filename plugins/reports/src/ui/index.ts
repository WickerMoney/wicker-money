/**
 * Build entry for the Module Federation remote.
 *
 * Exists so Vite has a root input; the host loads the page through
 * `remoteEntry.js` using the name the manifest exposes.
 */
export { default as ReportsPage } from './ReportsPage.js'
