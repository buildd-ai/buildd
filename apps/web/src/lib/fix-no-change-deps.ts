/**
 * Production reads and writes for `handleFixNoChange` (lib/fix-no-change.ts).
 * Best-effort like every PR-loop write after a worker's terminal update: a
 * failure logs and leaves the attempt as it was recorded.
 */
import { and, eq, sql } from 'drizzle-orm';
import { db } from '@buildd/core/db';
import { tasks, workspaces } from '@buildd/core/db/schema';
import { sqlWhere } from '@buildd/core/db/relational-sql';
import { appendPrActivity, taskActivityUrl } from './pr-activity-comment';
import { formatAttemptTitle } from './task-title';
import { inheritAttemptIdentity } from './attempt-identity';
import type { FixNoChangeDeps } from './fix-no-change';

const SUMMARY_MAX = 2000;

/** The review feedback the fix answers, without any earlier no-change note. */
export function reviewFeedbackOf(context: unknown): string | null {
  const fc = ((context ?? {}) as { failureContext?: { reviewFeedback?: unknown; summary?: unknown } }).failureContext;
  if (typeof fc?.reviewFeedback === 'string') return fc.reviewFeedback;
  return typeof fc?.summary === 'string' ? fc.summary : null;
}

/** What the next fix is told about the one before it. */
export function noChangeBrief(p: { iteration: number; startHeadSha: string; summary: string | null }): string {
  const said = p.summary ? ` Its summary: "${p.summary.slice(0, 500)}"` : '';
  return `Fix ${p.iteration} completed without pushing anything: the PR head stayed at ${p.startHeadSha.slice(0, 7)}.${said} `
    + 'This attempt must make the requested change and push it to the PR branch; a completion that leaves the head where it is counts as no change.';
}

export function fixNoChangeDeps(): FixNoChangeDeps {
  const repoFor = async (workspaceId: string) => (await import('./workflow/github-facts')).workspaceRepo(workspaceId);

  return {
    async readLive(task, start) {
      try {
        const repo = await repoFor(task.workspaceId);
        if (!repo) return null;
        const { githubReader } = await import('./workflow/github-facts');
        const pr = await githubReader(repo.installationId).readPr(repo.repoFullName, start.prNumber);
        if (!pr) return null;
        return { open: pr.state === 'open' && !pr.merged, headSha: pr.headSha };
      } catch (err) {
        console.warn(`[fix-no-change] could not read PR #${start.prNumber} for task ${task.id}:`, err instanceof Error ? err.message : err);
        return null;
      }
    },

    async recordNoChange({ task, start, mismatch, summary }) {
      const marker = { startHeadSha: start.startHeadSha, family: start.family, iteration: start.iteration, summary: summary?.slice(0, SUMMARY_MAX) ?? null };
      await db
        .update(tasks)
        .set({
          result: sql`jsonb_set(COALESCE(${tasks.result}, '{}'::jsonb), '{mismatch}',
            (CASE WHEN jsonb_typeof(${tasks.result}->'mismatch') = 'array' THEN ${tasks.result}->'mismatch' ELSE '[]'::jsonb END) || ${JSON.stringify([mismatch])}::jsonb)`,
          context: sql`COALESCE(${tasks.context}, '{}'::jsonb) || jsonb_build_object('fixNoChange', ${JSON.stringify(marker)}::jsonb)`,
        })
        .where(and(eq(tasks.id, task.id), sql`NOT (COALESCE(${tasks.context}, '{}'::jsonb) ? 'fixNoChange')`));
    },

    async announce({ task, prNumber, entry, linkTaskId }) {
      try {
        const repo = await repoFor(task.workspaceId);
        if (!repo) return;
        await appendPrActivity({
          ...repo,
          prNumber,
          entry: { ...entry, taskUrl: entry.taskUrl ?? taskActivityUrl(linkTaskId) },
          onlyIfPresent: true,
          workspaceId: task.workspaceId,
        });
      } catch (err) {
        console.warn(`[fix-no-change] could not update the activity comment for task ${task.id}:`, err instanceof Error ? err.message : err);
      }
    },

    async escalate({ task, start, feedback }) {
      const repo = await repoFor(task.workspaceId);
      if (!repo) return;
      const { escalateReviewerExhaustion } = await import('./auto-merge');
      await escalateReviewerExhaustion(
        task.parentTaskId ?? task.id,
        repo.repoFullName,
        start.prNumber,
        start.startHeadSha,
        start.maxIterations ?? start.iteration ?? 3,
        feedback,
      );
    },

    async requeue({ task, start, iteration, maxIterations }) {
      const { checkDispatch } = await import('./supersession');
      const guard = await checkDispatch({
        kind: 'fix',
        workspaceId: task.workspaceId,
        prNumber: start.prNumber,
        parentTaskId: task.parentTaskId ?? null,
        door: 'PATCH /api/workers/[id] (fix made no change)',
      });
      if (guard.verdict === 'skip_dispatch') return null;

      const row = await db.query.tasks.findFirst({
        where: sqlWhere(eq(tasks.id, task.id)),
        columns: { id: true, title: true, description: true, missionId: true, parentTaskId: true, pathManifest: true, context: true },
      });
      if (!row) return null;

      // One fix per review round and head (`tasks_reviewer_retry_event_unique`): the next fix
      // takes the key over from this one, which keeps its start head in `context.fixNoChange`.
      // The compare-and-set also makes a repeated completion file nothing twice.
      const released = await db
        .update(tasks)
        .set({ reviewerRetryHeadSha: null })
        .where(and(eq(tasks.id, task.id), eq(tasks.reviewerRetryHeadSha, start.startHeadSha)))
        .returning({ id: tasks.id });
      if (released.length === 0) return null;

      const ctx = (row.context ?? {}) as Record<string, unknown>;
      const { fixNoChange: _marker, ...carried } = ctx;
      const fc = (ctx.failureContext ?? {}) as Record<string, unknown>;
      const feedback = reviewFeedbackOf(ctx);
      const marker = (ctx.fixNoChange ?? {}) as { summary?: unknown };
      const brief = noChangeBrief({
        iteration: iteration - 1,
        startHeadSha: start.startHeadSha,
        summary: typeof marker.summary === 'string' ? marker.summary : null,
      });

      const [next] = await db
        .insert(tasks)
        .values({
          workspaceId: task.workspaceId,
          title: formatAttemptTitle('builder', row.title, { reason: 'after review', iteration }),
          description: row.description,
          missionId: row.missionId,
          parentTaskId: row.parentTaskId,
          taskClass: 'attempt',
          ...(await inheritAttemptIdentity(row.parentTaskId)),
          reviewerRetryPrNumber: start.prNumber,
          reviewerRetryHeadSha: start.startHeadSha,
          context: {
            ...carried,
            iteration,
            maxIterations,
            failureContext: {
              ...fc,
              ...(feedback ? { reviewFeedback: feedback } : {}),
              summary: feedback ? `${feedback}\n\n${brief}` : brief,
            },
            previousNoChangeTaskId: task.id,
          },
          pathManifest: row.pathManifest,
          release: 'false',
          priority: 8,
          status: 'pending',
          creationSource: 'webhook',
        })
        .onConflictDoNothing()
        .returning();
      if (!next) return null;

      const workspace = await db.query.workspaces.findFirst({ where: sqlWhere(eq(workspaces.id, task.workspaceId)) });
      if (workspace) {
        const { announceTaskCreated, wakeTask } = await import('./dispatch-authority');
        await announceTaskCreated(next, workspace);
        await wakeTask(next.id, 'review.fix_requested');
      }
      console.log(`[fix-no-change] fix ${iteration - 1} on PR #${start.prNumber} made no change; queued fix ${iteration}/${maxIterations} as task ${next.id}`);
      return { id: next.id, title: next.title };
    },
  };
}
