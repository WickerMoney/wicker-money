import { z } from 'zod'
import { ACCOUNT_ROLES, CATEGORY_ROLES } from '../../../shared/index.js'

/** The body of `PUT /account-roles/:id`: a role, or `default` to remove the stored one. */
export const accountRoleBody = z.object({
  role: z.enum([...ACCOUNT_ROLES, 'default'], { error: `Use one of: ${[...ACCOUNT_ROLES, 'default'].join(', ')}.` }),
})

/** The body of `PUT /category-roles/:id`. */
export const categoryRoleBody = z.object({
  role: z.enum(CATEGORY_ROLES, { error: `Use one of: ${CATEGORY_ROLES.join(', ')}.` }),
})
