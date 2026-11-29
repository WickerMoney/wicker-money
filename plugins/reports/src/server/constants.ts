/** The plugin's identifier, which also forms its API base path. */
export const REPORTS_PLUGIN_ID = 'wickermoney.reports'

/**
 * This plugin's endpoints, relative to the host's API root.
 *
 * Deliberately without the `/api/v1` prefix: the host mounts plugin routes
 * under its own versioned base and clients add the same base themselves.
 */
export const REPORTS_API_BASE = `/p/${REPORTS_PLUGIN_ID}`

/**
 * The most merchant aliases a person can have.
 *
 * Every merchants report reads them all and matches each stored merchant
 * against them, so the count is bounded where aliases are written. Two hundred
 * is more than the merges anyone makes by hand; remove one to make room.
 */
export const MAX_ALIASES = 200

/** How many largest purchases are listed when the request does not say. */
export const DEFAULT_PURCHASES = 10
/** The most largest purchases one request can ask for. */
export const MAX_PURCHASES = 50
