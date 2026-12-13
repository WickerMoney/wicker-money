import { useCallback, useEffect, useState } from 'react'
import type { PluginContext } from '@wickermoney/plugin-sdk'
import { Button, EmptyState, Spinner, Surface } from '@wickermoney/ui-kit'
import { IMPORT_API_BASE } from '../../server/constants.js'
import type { Batch } from '../models/index.js'
import { SectionNotice } from './SectionNotice.js'
import { TableScroll } from './TableScroll.js'

/** Props for {@link BatchHistory}. */
export interface BatchHistoryProps {
  readonly ctx: PluginContext
  /** Changing this value reloads the history. */
  readonly refreshKey: number
  /** Called after an import is undone. */
  readonly onReverted: () => void
}

/**
 * Lists past imports, each of which can be undone.
 *
 * Undo needs to know which ledger rows a given run created. The core ledger does
 * not record that, because a batch column there would make the core depend on a
 * plugin being installed; the plugin's own join table keeps the dependency
 * pointing one way and turns a bad import into a button.
 */
export function BatchHistory({ ctx, refreshKey, onReverted }: BatchHistoryProps) {
  const [batches, setBatches] = useState<readonly Batch[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reverting, setReverting] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    ctx.api
      .get<{ batches: Batch[] }>(`${IMPORT_API_BASE}/batches`)
      .then((r) => {
        if (live) setBatches(r.batches)
      })
      .catch((e: unknown) => {
        if (live) setError(e instanceof Error ? e.message : 'Could not load import history.')
      })
    return () => {
      live = false
    }
  }, [ctx, refreshKey])

  const revert = useCallback(
    async (id: string) => {
      setReverting(id)
      setError(null)
      setNotice(null)
      try {
        const r = await ctx.api.post<{ reverted: number; skipped: number }>(
          `${IMPORT_API_BASE}/batches/${id}/revert`,
          {},
        )
        if (r.skipped > 0) {
          setNotice(
            `${r.skipped} transaction${r.skipped === 1 ? ' was' : 's were'} kept because ` +
              `you had changed ${r.skipped === 1 ? 'it' : 'them'} since the import.`,
          )
        }
        onReverted()
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not undo that import.')
      } finally {
        setReverting(null)
      }
    },
    [ctx, onReverted],
  )

  return (
    <Surface title="Recent imports">
      <SectionNotice message={error} />
      <SectionNotice message={notice} kind="status" />
      {batches === null ? (
        <Spinner label="Loading import history" />
      ) : batches.length === 0 ? (
        <EmptyState title="No imports yet" hint="Imported files appear here and can be undone." />
      ) : (
        <TableScroll label="Recent imports">
          <table className="imp__table imp__table--stack">
            <thead>
              <tr>
                <th scope="col">When</th><th scope="col">Source</th><th scope="col">Account</th>
                <th scope="col" className="num">Imported</th><th scope="col" className="num">Skipped</th>
                <th scope="col"><span className="wm-visually-hidden">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {batches.map((b) => (
                <tr key={b.id} className={b.revertedAt !== null ? 'imp__reverted' : undefined}>
                  <td className="imp__nowrap" data-label="When">{ctx.formatDate(b.createdAt)}</td>
                  <td data-label="Source">
                    {b.sourceName}
                    <span className="imp__muted imp__filename"> · {b.fileName}</span>
                  </td>
                  <td data-label="Account">{b.accountName}</td>
                  <td className="num" data-label="Imported">{b.rowsImported}</td>
                  <td className="num" data-label="Skipped">{b.rowsSkipped}</td>
                  <td className="imp__act">
                    {b.revertedAt !== null ? (
                      <span className="imp__undone">Undone</span>
                    ) : (
                      <Button
                        busy={reverting === b.id}
                        onClick={() => void revert(b.id)}
                      >
                        {reverting === b.id ? 'Undoing…' : 'Undo'}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </Surface>
  )
}
