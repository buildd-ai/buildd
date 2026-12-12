/**
 * "A worker has the fix" (and "a worker has the review") — the one signal that lets the PR activity comment move
 * from `fix N of M queued` to `Fixing`.
 *
 * The comment used to say "buildd is pushing fixes to this branch" the moment a
 * request-changes review queued a builder attempt, while that task sat pending
 * with no worker. This is written from the claim route instead, after the
 * atomic claim succeeded, so "Fixing" is only ever true.
 *
 * Best-effort, like every PR activity write: failures log and return.
 */

import { db } from '@buildd/core/db';
import { workspaces } from '@buildd/core/db/schema';
import { eq } from 'drizzle-orm';
import { appendPrActivity, taskActivityUrl } from './pr-activity-comment';
import { sqlWhere } from '@buildd/core/db/relational-sql';
import { failureCause } from './failure-cause';

export interface ClaimedTaskShape {
  id: string;
  workspaceId: string;
  title?: string | null;
  taskClass?: string | null;
  reviewerRetryPrNumber?: number | null;
  ciRetryPrNumber?: number | null;
  context?: unknown;
}

/**
 * The PR this claimed task is fixing, or null when it is not a fix attempt.
 * Reads the same columns the fix-task inserts write (`reviewerRetryPrNumber`
 * for builder-after-review, `ciRetryPrNumber` for a CI retry).
 */
export function fixAttemptOf(task: ClaimedTaskShape): {
  prNumber: number;
  iteration: number | null;
  maxIterations: number | null;
} | null {
  const prNumber = task.reviewerRetryPrNumber ?? task.ciRetryPrNumber ?? null;
  if (prNumber == null) return null;
  const ctx = (task.context && typeof task.context === 'object' ? task.context : {}) as Record<string, unknown>;
  return {
    prNumber,
    iteration: typeof ctx.iteration === 'number' ? ctx.iteration : null,
    maxIterations: typeof ctx.maxIterations === 'number' ? ctx.maxIterations : null,
  };
}

async function workspaceRepo(workspaceId: string): Promise<{ installationId: number; repoFullName: string } | null> {
  const ws = await db.query.workspaces.findFirst({
    where: sqlWhere(eq(workspaces.id, workspaceId)),
    columns: { id: true },
    with: { githubRepo: { columns: { fullName: true }, with: { installation: { columns: { installationId: true } } } } },
  });
  const installationId = ws?.githubRepo?.installation?.installationId;
  const repoFullName = ws?.githubRepo?.fullName;
  return installationId && repoFullName ? { installationId, repoFullName } : null;
}

export async function announceFixClaimed(task: ClaimedTaskShape): Promise<void> {
  const fix = fixAttemptOf(task);
  if (!fix) return;
  try {
    const repo = await workspaceRepo(task.workspaceId);
    if (!repo) return;
    await appendPrActivity({
      ...repo,
      prNumber: fix.prNumber,
      entry: {
        kind: 'fix_started',
        iteration: fix.iteration,
        maxIterations: fix.maxIterations,
        taskUrl: taskActivityUrl(task.id),
        taskTitle: task.title ?? null,
      },
      // A PR buildd never announced on stays comment-free.
      onlyIfPresent: true,
      workspaceId: task.workspaceId,
    });
  } catch (err) {
    console.warn(`[pr-activity] could not announce fix claim for task ${task.id}:`, err instanceof Error ? err.message : err);
  }
}

/**
 * The PR this claimed reviewer task reviews, or null when it is not a reviewer.
 * `createReviewerTask` writes `reviewerFor` and `prNumber` into the context.
 */
export function reviewerClaimOf(task: ClaimedTaskShape): { prNumber: number } | null {
  const ctx = (task.context && typeof task.context === 'object' ? task.context : {}) as Record<string, unknown>;
  if (typeof ctx.reviewerFor !== 'string' || !ctx.reviewerFor) return null;
  return typeof ctx.prNumber === 'number' ? { prNumber: ctx.prNumber } : null;
}

/**
 * A worker claimed a reviewer task — the one signal that moves the PR comment
 * from `Review queued` to `Reviewing`. Filing the reviewer only says queued:
 * a reviewer no worker would take used to read "Reviewing" for hours.
 */
export async function announceReviewClaimed(task: ClaimedTaskShape): Promise<void> {
  const review = reviewerClaimOf(task);
  if (!review) return;
  try {
    const repo = await workspaceRepo(task.workspaceId);
    if (!repo) return;
    await appendPrActivity({
      ...repo,
      prNumber: review.prNumber,
      entry: { kind: 'reviewing', taskUrl: taskActivityUrl(task.id) },
      onlyIfPresent: true,
      workspaceId: task.workspaceId,
    });
  } catch (err) {
    console.warn(`[pr-activity] could not announce review claim for task ${task.id}:`, err instanceof Error ? err.message : err);
  }
}

/**
 * Anything in a cause that could be a credential, an address or a link. The
 * comment is on a (possibly public) PR, so a cause that matches is dropped
 * rather than redacted: "failed" with no reason beats a partial secret.
 */
const UNSAFE = /\b(?:sk|pk|rk|ghp|gho|ghs|ghu|github_pat|xox[abprs]|bld|AKIA)[-_]|bearer|token|passw(?:or)?d|secret|api[-_ ]?key|credential|cookie|@|https?:|[A-Za-z0-9_\-+/=]{24,}/i;

/**
 * Why a failed fix run ended, in a few words safe for a PR comment: a known
 * cause or the failure class (`failureCause`, the same words a failed task's
 * row shows), else the error's first clause with ids and paths cut. Null when
 * there is no error or the words could carry a secret.
 */
export function safeFailureReason(error: string | null | undefined): string | null {
  const cause = failureCause(error);
  if (!cause || UNSAFE.test(cause)) return null;
  return cause;
}

/**
 * The fix task's worker finished — the counterpart to `announceFixClaimed`.
 * Without it the comment kept reading `Fixing` with a spinner after the task
 * completed, while nothing was running. Written from the worker's terminal
 * update; a later red CI result appends its own entry after this one.
 */
export async function announceFixEnded(
  task: ClaimedTaskShape,
  outcome: 'completed' | 'failed' | 'cancelled',
  /** The ending worker's error and turn count: a failed run says why, and whether it ever started. */
  run: { error?: string | null; turns?: number | null } = {},
): Promise<void> {
  const fix = fixAttemptOf(task);
  if (!fix) return;
  try {
    const repo = await workspaceRepo(task.workspaceId);
    if (!repo) return;
    await appendPrActivity({
      ...repo,
      prNumber: fix.prNumber,
      entry: {
        kind: 'fix_ended',
        detail: outcome === 'completed' ? null : outcome,
        ...(outcome === 'failed'
          ? { reason: safeFailureReason(run.error), beforeStart: run.turns === 0 }
          : {}),
        iteration: fix.iteration,
        maxIterations: fix.maxIterations,
        taskUrl: taskActivityUrl(task.id),
      },
      onlyIfPresent: true,
      workspaceId: task.workspaceId,
    });
  } catch (err) {
    console.warn(`[pr-activity] could not announce fix end for task ${task.id}:`, err instanceof Error ? err.message : err);
  }
}

/**
 * A queued fix no runner has claimed past the threshold: the PR comment says it
 * waits for a runner, and since when. Written once per task by the maintenance
 * sweep (`app/api/cron/maintenance/fix-waiting-runner.ts`); the claim's
 * `fix_started` takes the header back.
 */
export async function announceFixWaitingForRunner(task: ClaimedTaskShape, since: Date): Promise<void> {
  const fix = fixAttemptOf(task);
  if (!fix) return;
  try {
    const repo = await workspaceRepo(task.workspaceId);
    if (!repo) return;
    await appendPrActivity({
      ...repo,
      prNumber: fix.prNumber,
      entry: {
        kind: 'fix_waiting_runner',
        iteration: fix.iteration,
        maxIterations: fix.maxIterations,
        since: since.toISOString(),
        taskUrl: taskActivityUrl(task.id),
        taskTitle: task.title ?? null,
      },
      onlyIfPresent: true,
      workspaceId: task.workspaceId,
    });
  } catch (err) {
    console.warn(`[pr-activity] could not announce a fix waiting for a runner for task ${task.id}:`, err instanceof Error ? err.message : err);
  }
}
