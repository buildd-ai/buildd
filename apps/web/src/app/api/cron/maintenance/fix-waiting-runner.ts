import { db } from '@buildd/core/db';
import { tasks } from '@buildd/core/db/schema';
import { and, eq, isNull, lt, or, isNotNull, sql } from 'drizzle-orm';
import { announceFixWaitingForRunner } from '@/lib/pr-activity-fix-claimed';

/**
 * A CI or review fix that no runner has claimed says so on its PR.
 *
 * The PR activity comment read "CI fix 1 of 3 queued · waiting for an agent"
 * for as long as the fix sat `pending`, which looks the same at one minute and
 * at five hours. Past `FIX_WAITING_THRESHOLD_MS` with no claim (`claimedAt` is
 * the claim timestamp the claim route stamps), this appends one
 * `fix_waiting_runner` entry: "waiting for a runner since <queued at>".
 *
 * Once per task: the context key is stamped with a compare-and-set before the
 * comment is written, so two overlapping runs cannot both announce. A deferred
 * task (`startAt` ahead) is scheduled, not waiting, and is left alone.
 */

/** How long a queued fix may sit unclaimed before the PR says it is waiting for a runner. */
export const FIX_WAITING_THRESHOLD_MS = 15 * 60_000;

export const FIX_WAITING_ANNOUNCED_KEY = 'fixWaitingRunnerAnnouncedAt';

const BATCH = 50;

export interface WaitingFixRow {
  id: string;
  workspaceId: string;
  title: string | null;
  status: string;
  claimedAt: Date | null;
  startAt: Date | null;
  createdAt: Date;
  ciRetryPrNumber: number | null;
  reviewerRetryPrNumber: number | null;
  context: Record<string, unknown> | null;
}

/** Whether this row is a fix that has waited for a runner past the threshold and was not announced yet. */
export function isFixWaitingForRunner(row: WaitingFixRow, now: Date): boolean {
  if (row.status !== 'pending' || row.claimedAt) return false;
  if (row.ciRetryPrNumber == null && row.reviewerRetryPrNumber == null) return false;
  if (row.startAt && row.startAt > now) return false;
  if (row.context && Object.prototype.hasOwnProperty.call(row.context, FIX_WAITING_ANNOUNCED_KEY)) return false;
  return now.getTime() - row.createdAt.getTime() >= FIX_WAITING_THRESHOLD_MS;
}

/** Announce every fix waiting for a runner; answers how many were announced. */
export async function sweepFixesWaitingForRunner(now: Date): Promise<number> {
  let announced = 0;
  try {
    const rows = (await db
      .select({
        id: tasks.id, workspaceId: tasks.workspaceId, title: tasks.title, status: tasks.status,
        claimedAt: tasks.claimedAt, startAt: tasks.startAt, createdAt: tasks.createdAt,
        ciRetryPrNumber: tasks.ciRetryPrNumber, reviewerRetryPrNumber: tasks.reviewerRetryPrNumber,
        context: tasks.context,
      })
      .from(tasks)
      .where(and(
        eq(tasks.status, 'pending'),
        isNull(tasks.claimedAt),
        or(isNotNull(tasks.ciRetryPrNumber), isNotNull(tasks.reviewerRetryPrNumber)),
        lt(tasks.createdAt, new Date(now.getTime() - FIX_WAITING_THRESHOLD_MS)),
        sql`NOT (coalesce(${tasks.context}, '{}'::jsonb) ? ${FIX_WAITING_ANNOUNCED_KEY})`,
      ))
      .limit(BATCH)) as WaitingFixRow[];

    for (const row of rows) {
      if (!isFixWaitingForRunner(row, now)) continue;
      // Claim the announcement first: a concurrent run, or a claim that landed
      // since the read, makes this write miss and the row is skipped.
      const won = await db.update(tasks)
        .set({ context: sql`coalesce(${tasks.context}, '{}'::jsonb) || jsonb_build_object(${FIX_WAITING_ANNOUNCED_KEY}::text, ${now.toISOString()}::text)` })
        .where(and(
          eq(tasks.id, row.id),
          eq(tasks.status, 'pending'),
          isNull(tasks.claimedAt),
          sql`NOT (coalesce(${tasks.context}, '{}'::jsonb) ? ${FIX_WAITING_ANNOUNCED_KEY})`,
        ))
        .returning({ id: tasks.id });
      if (won.length === 0) continue;
      await announceFixWaitingForRunner(row, row.createdAt);
      announced++;
    }
  } catch (err) {
    console.error('[maintenance] fix-waiting-for-runner sweep failed', err instanceof Error ? err.message : err);
  }
  return announced;
}
