/**
 * The debt a per-debt page address names.
 *
 * The host tells a page frame the part of the address under the page's own route, with the query: for
 * `/p/<plugin>/debt-payoff/debt/<id>?x=1` that is `/<id>?x=1`. The page's own address is `/`.
 *
 * @param path - The `path` the host gave the frame; `undefined` when it gave none.
 * @returns The id, or `null` for the page's own address, a path with more than one segment, or an id that is
 * not plain letters, digits and hyphens (a debt id is a UUID; anything else cannot be one of the person's debts).
 */
export function debtIdFromPath(path: string | undefined): string | null {
  if (path === undefined) return null
  const match = /^\/([A-Za-z0-9-]{1,64})\/?(?:\?.*)?$/.exec(path)
  return match?.[1] ?? null
}
