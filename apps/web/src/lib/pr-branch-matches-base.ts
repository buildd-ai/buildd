/**
 * A tracked PR whose branch now matches its base.
 *
 * A bad push (a reset to the base, a force-push of the base's tip) leaves a PR
 * branch with no diff against its base. GitHub then closes the PR on its own,
 * and the branch may be deleted after. Before this, buildd said nothing and its
 * queued fix/review tasks for the PR stayed pending against a closed PR.
 *
 * On a `synchronize` or an unmerged `closed` of a PR buildd tracks, when the head
 * has no diff against the base, this:
 *  1. recovers the last good head from what buildd already recorded: an earlier
 *     alert on this PR, the push's own `before` sha, the `changes_pushed` rows of
 *     the sticky activity comment (each carries the full sha in its commit link),
 *     then the head the workflow kernel holds for the PR;
 *  2. posts (or edits in place) one alert comment that says so and gives the exact
 *     restore commands, and appends a `branch_matches_base` activity row;
 *  3. cancels the PR's pending fix/review tasks (a kernel-owned PR's queued work is
 *     the kernel's: its close transition cancels its attempts).
 *
 * It never pushes. Restoring the branch is a person's call (an opt-in restore is a
 * follow-up). Never throws: the webhook must not fail over a notice.
 */
import { parsePrActivityState, type PrActivityEntry, ACTIVITY_COMMENT_MARKER } from './pr-activity-comment';

export const BRANCH_MATCHES_BASE_MARKER = '<!-- buildd-branch-matches-base -->';
const STATE_PREFIX = '<!-- buildd-branch-matches-base-state ';
const STATE_SUFFIX = ' -->';

const FULL_SHA = /^[0-9a-f]{40}$/;
const ANY_SHA = /^[0-9a-f]{7,40}$/;

export interface BranchMatchesBaseInput {
  repoFullName: string;
  prNumber: number;
  /** The PR's head branch name. */
  branch: string;
  headSha: string;
  baseSha: string | null;
  baseRef: string | null;
  /** GitHub's `pull_request.commits`: commits ahead of the base. Absent → ask GitHub. */
  commits: number | null | undefined;
  /** A synchronize payload's `before`: the head this push replaced. */
  before: string | null;
  /** True on an unmerged `closed` delivery. */
  closed: boolean;
  workspaceId: string | null;
  /** The PR's own task: never one of the queued tasks cancelled here. */
  ownerTaskId: string | null;
}

export interface BranchMatchesBaseDeps {
  listComments(): Promise<Array<{ id: number; body: string }>>;
  postComment(body: string): Promise<void>;
  patchComment(id: number, body: string): Promise<void>;
  appendActivity(entry: PrActivityEntry): Promise<void>;
  /** GitHub compare: commits the head is ahead of the base, or null when unknown. */
  compareAheadBy(): Promise<number | null>;
  /** The head the workflow kernel holds for this PR, if it owns it. */
  kernelHeadSha(): Promise<string | null>;
  isKernelOwned(): Promise<boolean>;
  /** Cancel the PR's pending fix/review tasks; returns their ids. */
  cancelUnstartedTasks(): Promise<string[]>;
}

export type BranchMatchesBaseResult =
  | { outcome: 'no_match' | 'unknown'; goodSha: null; cancelledTaskIds: string[] }
  | { outcome: 'alerted'; goodSha: string | null; cancelledTaskIds: string[] }
  | { outcome: 'error'; goodSha: null; cancelledTaskIds: string[] };

/** True: no diff against the base. False: commits ahead. Null: the payload does not say. */
export function branchMatchesBase(p: { headSha: string; baseSha: string | null; commits: number | null | undefined }): boolean | null {
  if (p.baseSha && p.headSha === p.baseSha) return true;
  if (typeof p.commits === 'number') return p.commits === 0;
  return null;
}

function isUsableHead(sha: string | null | undefined, p: { headSha: string; baseSha: string | null }): sha is string {
  if (!sha || !ANY_SHA.test(sha) || /^0+$/.test(sha)) return false;
  if (p.headSha.startsWith(sha) || sha.startsWith(p.headSha)) return false;
  if (p.baseSha && (p.baseSha.startsWith(sha) || sha.startsWith(p.baseSha))) return false;
  return true;
}

/**
 * The newest head buildd logged on the PR's activity comment (`changes_pushed`)
 * that is neither the current head nor the base. Full sha from the row's commit
 * link when it carries one, else the short sha.
 */
export function lastPushedHeadFromActivity(entries: PrActivityEntry[], p: { headSha: string; baseSha: string | null }): string | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.kind !== 'changes_pushed') continue;
    const fromUrl = e.url?.match(/\/commits\/([0-9a-f]{40})\b/)?.[1] ?? null;
    const sha = fromUrl ?? e.sha ?? null;
    if (isUsableHead(sha, p)) return sha;
  }
  return null;
}

export function parseBranchMatchesBaseAlert(body: string): { sha: string } | null {
  const start = body.indexOf(STATE_PREFIX);
  if (start === -1) return null;
  const from = start + STATE_PREFIX.length;
  const end = body.indexOf(STATE_SUFFIX, from);
  if (end === -1) return null;
  try {
    const parsed = JSON.parse(body.slice(from, end)) as { sha?: unknown };
    return typeof parsed.sha === 'string' && ANY_SHA.test(parsed.sha) ? { sha: parsed.sha } : null;
  } catch {
    return null;
  }
}

export function restoreCommands(p: { sha: string; branch: string; prNumber: number }): string {
  return [
    `git fetch origin ${p.sha}`,
    `git push origin ${p.sha}:refs/heads/${p.branch}`,
    `gh pr reopen ${p.prNumber}`,
  ].join('\n');
}

function short(sha: string): string {
  return sha.slice(0, 7);
}

function statusDetail(p: { closed: boolean; goodSha: string | null }): string {
  const parts = [p.closed ? 'PR closed by GitHub' : 'GitHub will close this PR'];
  parts.push(p.goodSha ? `last good head \`${short(p.goodSha)}\`` : 'no earlier head recorded');
  return parts.join(' · ');
}

export function renderBranchMatchesBaseAlert(p: BranchMatchesBaseInput & {
  goodSha: string | null;
  cancelledTaskIds: string[];
  kernelOwned: boolean;
}): string {
  const base = p.baseRef ? `\`${p.baseRef}\`` : 'its base';
  const lines = [
    BRANCH_MATCHES_BASE_MARKER,
    `**buildd** · ⚑ **Branch now matches its base** · ${statusDetail(p)}`,
    '',
    `The last push left \`${p.branch}\` with no diff against ${base}, so GitHub closes this PR. buildd has not pushed anything.`,
  ];
  if (p.goodSha) {
    lines.push(
      '',
      `To restore the branch to its last good head \`${short(p.goodSha)}\` and reopen the PR:`,
      '',
      '```sh',
      restoreCommands({ sha: p.goodSha, branch: p.branch, prNumber: p.prNumber }),
      '```',
      '',
      'If the branch still exists, the push needs `--force-with-lease`.',
    );
  } else {
    lines.push('', 'buildd has no earlier head recorded for this PR, so it cannot name one to restore.');
  }
  lines.push('');
  if (p.kernelOwned) {
    lines.push('Queued fix and review work on this PR belongs to buildd\'s workflow; the close cancels it.');
  } else if (p.cancelledTaskIds.length > 0) {
    const n = p.cancelledTaskIds.length;
    lines.push(`Cancelled ${n} queued fix/review ${n === 1 ? 'task' : 'tasks'} for this PR, so nothing runs against a closed PR.`);
  } else {
    lines.push('No queued fix or review tasks for this PR.');
  }
  lines.push(`${STATE_PREFIX}${JSON.stringify({ sha: p.goodSha ?? null })}${STATE_SUFFIX}`);
  return lines.join('\n');
}

export async function surfaceBranchMatchesBase(
  input: BranchMatchesBaseInput,
  deps: BranchMatchesBaseDeps,
): Promise<BranchMatchesBaseResult> {
  try {
    let matches = branchMatchesBase(input);
    if (matches === null) {
      const ahead = await deps.compareAheadBy();
      matches = ahead === null ? null : ahead === 0;
    }
    if (matches === null) return { outcome: 'unknown', goodSha: null, cancelledTaskIds: [] };
    if (!matches) return { outcome: 'no_match', goodSha: null, cancelledTaskIds: [] };

    const comments = await deps.listComments();
    const existing = comments.find((c) => c.body.includes(BRANCH_MATCHES_BASE_MARKER)) ?? null;
    const sticky = comments.find((c) => c.body.includes(ACTIVITY_COMMENT_MARKER)) ?? null;
    const heads = { headSha: input.headSha, baseSha: input.baseSha };

    // What buildd already recorded, most specific first.
    const recorded = existing ? parseBranchMatchesBaseAlert(existing.body)?.sha ?? null : null;
    let goodSha: string | null =
      (isUsableHead(recorded, heads) ? recorded : null)
      ?? (isUsableHead(input.before, heads) ? input.before : null)
      ?? (sticky ? lastPushedHeadFromActivity(parsePrActivityState(sticky.body), heads) : null);
    if (!goodSha) {
      const kernelHead = await deps.kernelHeadSha().catch(() => null);
      goodSha = isUsableHead(kernelHead, heads) ? kernelHead : null;
    }

    const kernelOwned = await deps.isKernelOwned().catch(() => false);
    const cancelledTaskIds = kernelOwned ? [] : await deps.cancelUnstartedTasks();

    const body = renderBranchMatchesBaseAlert({ ...input, goodSha, cancelledTaskIds, kernelOwned });
    if (existing) {
      // An earlier alert's cancel count is history; a redelivery that cancelled nothing new keeps it.
      if (cancelledTaskIds.length > 0 || alertKey(existing.body) !== alertKey(body)) {
        await deps.patchComment(existing.id, body);
      }
    } else {
      await deps.postComment(body);
    }

    await deps.appendActivity({
      kind: 'branch_matches_base',
      detail: statusDetail({ closed: input.closed, goodSha }),
      ...(goodSha ? { note: restoreCommands({ sha: goodSha, branch: input.branch, prNumber: input.prNumber }), sha: short(goodSha) } : {}),
    });

    return { outcome: 'alerted', goodSha, cancelledTaskIds };
  } catch (err) {
    console.error(`[branch-matches-base] ${input.repoFullName}#${input.prNumber} failed:`, err);
    return { outcome: 'error', goodSha: null, cancelledTaskIds: [] };
  }
}

/** The alert's facts, ignoring the cancel line: closed state and the good head. */
function alertKey(body: string): string {
  return body.split('\n').filter((l) => !l.startsWith('Cancelled ') && !l.startsWith('No queued ')).join('\n');
}

// ── Production deps ──────────────────────────────────────────────────────────

/** Statuses a task has before any worker started on it. */
const UNSTARTED = ['pending'] as const;

export function defaultBranchMatchesBaseDeps(p: {
  installationId: number;
  repoFullName: string;
  prNumber: number;
  workspaceId: string | null;
  ownerTaskId: string | null;
  baseRef: string | null;
  headSha: string;
}): BranchMatchesBaseDeps {
  const api = async () => (await import('@/lib/github')).githubApi;
  const commentsPath = `/repos/${p.repoFullName}/issues/${p.prNumber}/comments`;
  return {
    async listComments() {
      const githubApi = await api();
      const out: Array<{ id: number; body: string }> = [];
      for (let page = 1; page <= 3; page++) {
        const raw = (await githubApi(p.installationId, `${commentsPath}?per_page=100&page=${page}`)) as Array<{ id: number; body?: string | null }> | null;
        if (!Array.isArray(raw) || raw.length === 0) break;
        for (const c of raw) if (typeof c.body === 'string') out.push({ id: c.id, body: c.body });
        if (raw.length < 100) break;
      }
      return out;
    },
    async postComment(body) {
      const githubApi = await api();
      await githubApi(p.installationId, commentsPath, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body }),
      });
    },
    async patchComment(id, body) {
      const githubApi = await api();
      await githubApi(p.installationId, `/repos/${p.repoFullName}/issues/comments/${id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body }),
      });
    },
    async appendActivity(entry) {
      const { appendPrActivity } = await import('./pr-activity-comment');
      await appendPrActivity({
        installationId: p.installationId, repoFullName: p.repoFullName, prNumber: p.prNumber,
        entry, onlyIfPresent: true, workspaceId: p.workspaceId,
      });
    },
    async compareAheadBy() {
      if (!p.baseRef) return null;
      try {
        const githubApi = await api();
        const r = (await githubApi(p.installationId, `/repos/${p.repoFullName}/compare/${encodeURIComponent(p.baseRef)}...${p.headSha}`)) as { ahead_by?: unknown } | null;
        return typeof r?.ahead_by === 'number' ? r.ahead_by : null;
      } catch {
        return null;
      }
    },
    async kernelHeadSha() {
      if (!p.workspaceId) return null;
      const { db } = await import('@buildd/core/db');
      const { workflowDeliveries } = await import('@buildd/core/db/schema');
      const { and, eq } = await import('drizzle-orm');
      const { sqlWhere } = await import('@buildd/core/db/relational-sql');
      const row = await db.query.workflowDeliveries.findFirst({
        where: sqlWhere(and(
          eq(workflowDeliveries.workspaceId, p.workspaceId),
          eq(workflowDeliveries.repoFullName, p.repoFullName),
          eq(workflowDeliveries.prNumber, p.prNumber),
        )),
        columns: { currentHeadSha: true },
      });
      return row?.currentHeadSha ?? null;
    },
    async isKernelOwned() {
      if (!p.workspaceId) return false;
      const { kernelDeliveryForPr } = await import('@/lib/workflow/authority');
      return !!(await kernelDeliveryForPr(p.workspaceId, p.repoFullName, p.prNumber));
    },
    async cancelUnstartedTasks() {
      if (!p.workspaceId) return [];
      const workspaceId = p.workspaceId;
      const { db } = await import('@buildd/core/db');
      const { tasks } = await import('@buildd/core/db/schema');
      const { and, eq, inArray, ne, or } = await import('drizzle-orm');
      const bound = or(
        eq(tasks.reviewerRetryPrNumber, p.prNumber),
        eq(tasks.ciRetryPrNumber, p.prNumber),
        eq(tasks.conflictRetryPrNumber, p.prNumber),
        and(eq(tasks.category, 'review'), eq(tasks.subjectPrNumber, p.prNumber)),
      )!;
      // CAS on the unstarted status: a task a worker claimed meanwhile is not touched.
      const cancelled = await db.update(tasks)
        .set({ status: 'cancelled', updatedAt: new Date() })
        .where(and(
          eq(tasks.workspaceId, workspaceId),
          inArray(tasks.status, [...UNSTARTED]),
          bound,
          ...(p.ownerTaskId ? [ne(tasks.id, p.ownerTaskId)] : []),
        ))
        .returning({ id: tasks.id, missionId: tasks.missionId });
      if (cancelled.length === 0) return [];
      const { releaseAndNotify } = await import('./path-claim-release');
      const { channels, events, triggerEvent } = await import('./pusher');
      for (const t of cancelled) {
        await releaseAndNotify(t.id, 'abandoned').catch((err) => console.warn(`[branch-matches-base] releasing claims of ${t.id} failed:`, err));
        await Promise.resolve(triggerEvent(channels.workspace(workspaceId), events.TASK_UPDATED, {
          task: { id: t.id, status: 'cancelled', workspaceId, missionId: t.missionId },
        })).catch(() => null);
      }
      console.log(`[branch-matches-base] ${p.repoFullName}#${p.prNumber}: cancelled ${cancelled.length} pending task(s)`, cancelled.map((t) => t.id));
      return cancelled.map((t) => t.id);
    },
  };
}
