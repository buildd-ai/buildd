/**
 * Recovery state of a parked `diff` ingest job — pure, shared by the reclaim
 * sweeper (apps/web/src/lib/knowledge-ingest-lease.ts) and the knowledge-health
 * read (./health.ts), so the panel and the sweeper agree on what "pending
 * recovery" means.
 *
 * A diff job is executed only by a fire-and-forget call in the GitHub webhook.
 * When that call is lost, or its lease runs out past the attempt ceiling, the
 * reclaim pass parks the row in `error` and tries to enqueue a full-scope
 * recovery job. That insert is `onConflictDoNothing`, so it silently does
 * nothing whenever another full job holds the repo's active slot. The parked
 * row is `error` (terminal), the reclaim scan only reads `queued`/`running`,
 * and so nothing ever came back to it: only a webhook redelivery would.
 *
 * The sweeper now revisits such rows. On a parked diff row `attempts` counts
 * recovery tries (park resets it to 0), and `heartbeat_at` is when the last
 * one happened.
 */

/** Error text written when a queued diff job was never started. */
export const LOST_DIFF_PARK_PREFIX = 'diff ingest job was never executed';
/** Error text written when any job's lease lapsed past the attempt ceiling. */
export const EXHAUSTED_PARK_PREFIX = 'ingest lease expired';

/** Wait after parking (or after the last try) before the sweeper re-enqueues. */
export const PARKED_RECOVERY_WAIT_MS = 15 * 60 * 1000;
/** Recovery tries per parked diff row before it is left as a plain error. */
export const MAX_PARKED_RECOVERY_ATTEMPTS = 3;
/** Parked rows older than this are not swept (bounds the scan; a newer merge re-triggers). */
export const PARKED_RECOVERY_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;

export interface ParkedJobInput {
  status: string;
  scope: string;
  error?: string | null;
  attempts?: number | null;
}

/** A `diff` row parked by the reclaim pass because its executor was lost. */
export function isParkedLostDiff(job: ParkedJobInput): boolean {
  if (job.status !== 'error' || job.scope !== 'diff' || !job.error) return false;
  return job.error.startsWith(LOST_DIFF_PARK_PREFIX) || job.error.startsWith(EXHAUSTED_PARK_PREFIX);
}

export type ParkedRecoveryState = 'pending' | 'exhausted';

/**
 * `pending`: the sweeper will (re-)enqueue a full ingest for it.
 * `exhausted`: it gave up after MAX_PARKED_RECOVERY_ATTEMPTS — a plain error.
 * null: not a parked lost diff at all.
 */
export function parkedRecoveryState(job: ParkedJobInput): ParkedRecoveryState | null {
  if (!isParkedLostDiff(job)) return null;
  return (job.attempts ?? 0) < MAX_PARKED_RECOVERY_ATTEMPTS ? 'pending' : 'exhausted';
}
