import { isUuid } from '@wickermoney/plugin-sdk/server'
import { ReportsError } from '../../service/ReportsError.js'

/**
 * Reads an id from the path.
 *
 * @param value - The `:id` path parameter.
 * @returns The id.
 * @throws {ReportsError} `400 bad_id` when it is not a UUID, so a malformed id
 *   is refused before it reaches a `uuid` column.
 */
export function requireId(value: string | undefined): string {
  if (!isUuid(value)) throw ReportsError.field('id', 'That is not a valid id.', 'bad_id')
  return value
}
