/**
 * A fix attempt that ended with the PR head where it started: no change.
 *
 * A review fix (`[builder · after review #N]`) or CI fix (`[builder · after CI #N]`)
 * on a PR the workflow kernel does not own records the head it was filed for
 * (`reviewerRetryHeadSha` / `ciRetryHeadSha`). When it completes and the PR's head
 * is still that commit, it pushed nothing: whatever its summary says ("salvaged the
 * prior commit"), the requested change is not on the PR. Before this, such an
 * attempt read as a success: the activity comment said "Fix 1 of 3 finished ·
 * waiting for checks", and the loop waited on checks that could not change.
 *
 * Here it is the kernel's AC-19 rule for the legacy path: the attempt is recorded
 * as no change (a `fix_head_unchanged` mismatch, so the verdict and `get_pr`'s
 * attempt list say so), it spends its fix, the comment says "Fix k of M made no
 * change" with the agent's own summary, and the loop moves on:
 *  - a review fix with fixes left queues the next one at the same head;
 *  - the last review fix goes to a person (the reviewer-exhaustion escalation);
 *  - a CI fix files nothing more: one CI attempt per head (the ci-retry unique
 *    index), and the CI-red sweep hands an unmoved red head to a person.
 *
 * Kernel-owned attempts (`deliveryId`) are decided by `AttemptEnded` and never
 * reach this module.
 */
import type { TaskMismatch } from '@buildd/shared';
import type { PrActivityEntry } from './pr-activity-comment';

export interface FixNoChangeTask {
  id: string;
  workspaceId: string;
  title?: string | null;
  deliveryId?: string | null;
  parentTaskId?: string | null;
  reviewerRetryPrNumber?: number | null;
  reviewerRetryHeadSha?: string | null;
  ciRetryPrNumber?: number | null;
  ciRetryHeadSha?: string | null;
  context?: unknown;
}

export interface FixStart {
  family: 'review' | 'ci';
  prNumber: number;
  /** The PR head the attempt was filed for. */
  startHeadSha: string;
  iteration: number | null;
  maxIterations: number | null;
}

const DEFAULT_MAX_REVIEW_FIXES = 3;

function ctxOf(task: FixNoChangeTask): Record<string, unknown> {
  return task.context && typeof task.context === 'object' ? (task.context as Record<string, unknown>) : {};
}

/** The fix this task is and the head it started from, or null when it is not a legacy fix attempt. */
export function fixStartOf(task: FixNoChangeTask): FixStart | null {
  if (task.deliveryId) return null;
  const ctx = ctxOf(task);
  const iteration = typeof ctx.iteration === 'number' ? ctx.iteration : null;
  const maxIterations = typeof ctx.maxIterations === 'number' ? ctx.maxIterations : null;
  if (typeof task.reviewerRetryPrNumber === 'number' && task.reviewerRetryHeadSha) {
    return { family: 'review', prNumber: task.reviewerRetryPrNumber, startHeadSha: task.reviewerRetryHeadSha, iteration, maxIterations };
  }
  if (typeof task.ciRetryPrNumber === 'number' && task.ciRetryHeadSha) {
    return { family: 'ci', prNumber: task.ciRetryPrNumber, startHeadSha: task.ciRetryHeadSha, iteration, maxIterations };
  }
  return null;
}

/**
 * True when the attempt ended with the PR head where it started. The live PR head
 * decides; only when GitHub could not be read does the head the attempt reported.
 * Nothing known is not a claim of no change.
 */
export function fixMadeNoChange(start: FixStart, heads: { liveHeadSha: string | null; localHeadSha: string | null }): boolean {
  const end = heads.liveHeadSha ?? heads.localHeadSha;
  return !!end && end === start.startHeadSha;
}

/** What follows a no-change attempt. */
export function nextAfterNoChange(start: FixStart): 'requeue' | 'escalate' | 'none' {
  if (start.family === 'ci') return 'none';
  const n = start.iteration ?? 1;
  const max = start.maxIterations ?? DEFAULT_MAX_REVIEW_FIXES;
  return n >= max ? 'escalate' : 'requeue';
}

export function noChangeMismatch(start: FixStart): TaskMismatch {
  return {
    kind: 'fix_head_unchanged',
    detail: `Reported success, but PR #${start.prNumber}'s head is still ${start.startHeadSha.slice(0, 7)}, the commit this fix started from: it pushed nothing.`,
  };
}

export interface FixNoChangeDeps {
  /** The PR as GitHub shows it now; null when it cannot be read. */
  readLive(task: FixNoChangeTask, start: FixStart): Promise<{ open: boolean; headSha: string } | null>;
  /** Mark the attempt as no change (result mismatch, context marker). */
  recordNoChange(p: { task: FixNoChangeTask; start: FixStart; mismatch: TaskMismatch; summary: string | null }): Promise<void>;
  /** Append a row to the PR's activity comment; `linkTaskId` is the task the row links to. */
  announce(p: { task: FixNoChangeTask; prNumber: number; entry: PrActivityEntry; linkTaskId: string }): Promise<void>;
  /** The fixes are spent: a person decides. */
  escalate(p: { task: FixNoChangeTask; start: FixStart; feedback: string | null }): Promise<void>;
  /** File the next fix at the same head; null when it was not filed (already filed, or the dispatch guard skipped it). */
  requeue(p: { task: FixNoChangeTask; start: FixStart; iteration: number; maxIterations: number }): Promise<{ id: string; title: string } | null>;
}

export type FixNoChangeOutcome =
  | { kind: 'not_fix' }
  | { kind: 'changed' }
  | { kind: 'recorded' }
  | { kind: 'requeued'; nextTaskId: string }
  | { kind: 'escalated' };

/** True when the outcome means the attempt made no change (the caller then writes no "finished" row). */
export function isNoChange(o: FixNoChangeOutcome | null | undefined): boolean {
  return !!o && (o.kind === 'recorded' || o.kind === 'requeued' || o.kind === 'escalated');
}

/** Detect a completed no-change fix attempt and record it, then queue the next fix or escalate. */
export async function handleFixNoChange(
  p: { task: FixNoChangeTask; localHeadSha: string | null; summary: string | null },
  deps: FixNoChangeDeps,
): Promise<FixNoChangeOutcome> {
  const start = fixStartOf(p.task);
  if (!start) return { kind: 'not_fix' };
  const live = await deps.readLive(p.task, start);
  if (!fixMadeNoChange(start, { liveHeadSha: live?.headSha ?? null, localHeadSha: p.localHeadSha })) return { kind: 'changed' };

  const summary = p.summary?.trim() || null;
  await deps.recordNoChange({ task: p.task, start, mismatch: noChangeMismatch(start), summary });
  await deps.announce({
    task: p.task,
    prNumber: start.prNumber,
    entry: { kind: 'fix_no_change', iteration: start.iteration, maxIterations: start.maxIterations, note: summary },
    linkTaskId: p.task.id,
  });

  // A merged or closed PR owes no further fix.
  if (live && !live.open) return { kind: 'recorded' };

  const next = nextAfterNoChange(start);
  const iteration = start.iteration ?? 1;
  const maxIterations = start.maxIterations ?? DEFAULT_MAX_REVIEW_FIXES;
  // The review's own words: a fix queued after a no-change one carries them as `reviewFeedback`.
  const fc = (ctxOf(p.task).failureContext ?? null) as { reviewFeedback?: unknown; summary?: unknown } | null;
  const feedback = typeof fc?.reviewFeedback === 'string' ? fc.reviewFeedback : typeof fc?.summary === 'string' ? fc.summary : null;

  if (next === 'escalate') {
    await deps.escalate({ task: p.task, start, feedback });
    await deps.announce({
      task: p.task,
      prNumber: start.prNumber,
      entry: { kind: 'review_escalated', detail: `after ${maxIterations} fixes · no change`, note: feedback },
      linkTaskId: p.task.id,
    });
    return { kind: 'escalated' };
  }
  if (next === 'requeue') {
    const filed = await deps.requeue({ task: p.task, start, iteration: iteration + 1, maxIterations });
    if (!filed) return { kind: 'recorded' };
    await deps.announce({
      task: p.task,
      prNumber: start.prNumber,
      entry: { kind: 'review_changes_requested', iteration: iteration + 1, maxIterations, note: feedback, taskTitle: filed.title },
      linkTaskId: filed.id,
    });
    return { kind: 'requeued', nextTaskId: filed.id };
  }
  return { kind: 'recorded' };
}
