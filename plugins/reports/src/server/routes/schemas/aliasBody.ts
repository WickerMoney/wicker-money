import { z } from 'zod'

/**
 * The body of `POST /aliases`: what to match, how, and the name to show.
 *
 * The pattern is reduced to its comparison form by the service; here it only
 * has to be text of a sensible size. The name is trimmed.
 */
export const aliasBody = z.object({
  pattern: z.string({ error: 'Enter a merchant name.' }).trim().min(1, 'Enter a merchant name.').max(300, 'Use 300 characters or fewer.'),
  matchType: z.enum(['exact', 'contains'], { error: 'Use exact or contains.' }),
  canonical: z.string({ error: 'Enter a name.' }).trim().min(1, 'Enter a name.').max(200, 'Use 200 characters or fewer.'),
})
