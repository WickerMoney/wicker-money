import type { RunAsPlugin } from '@wickermoney/plugin-sdk/server'
import { QueryReportsRepository } from './QueryReportsRepository.js'
import type { ReportsRepository, ReportsUnitOfWork } from './ReportsRepository.js'

/** {@link ReportsUnitOfWork} over the host's `runAsPlugin`. */
export class QueryReportsUnitOfWork implements ReportsUnitOfWork {
  /** @param runAsPlugin - The host-supplied transaction runner for this plugin's role. */
  constructor(private readonly runAsPlugin: RunAsPlugin) {}

  /** @inheritdoc */
  run<T>(userId: string, work: (repo: ReportsRepository) => Promise<T>): Promise<T> {
    return this.runAsPlugin(userId, (q) => work(new QueryReportsRepository(q)))
  }
}
