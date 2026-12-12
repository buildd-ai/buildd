/**
 * Who decides for a delivery (docs/specs/workflow-state-kernel.md §14).
 *
 * The kernel is ON for a workspace when `gitConfig.workflowKernel` is absent,
 * null, `true`, or the string `'true'` / `'on'`. Every other value turns it
 * OFF: `false`, `'false'`, `'off'`, and anything unrecognised (a typo, `0`,
 * `'no'`, `'disabled'`). An emergency switch fails toward legacy, the path
 * that needs no kernel at all. `kernelEnabled` (TypeScript) and
 * `kernelOnSql` (SQL) are the one reading; nothing else may parse the key.
 * A delivery belongs to exactly one authority:
 *
 *  - Deliveries exist only for PRs whose first review was dispatched after the
 *    kernel went live (seam.ts `openKernelDelivery`). A PR that was already
 *    open at cutover has no delivery row and finishes on the legacy paths, so
 *    no in-flight review loop is adopted half way through.
 *  - When the switch is off, the first touch of a kernel delivery releases it
 *    to legacy (`authority = 'legacy'`). The release is sticky: turning the
 *    switch back on does not hand it back, because legacy may have acted on it
 *    in between and the kernel's row would no longer describe it. The kernel
 *    projects into the legacy columns as it goes (reviewer tasks, fix tasks,
 *    `equivalentHeadShas`), so legacy can carry a released delivery on.
 */
import { sql, type SQL } from 'drizzle-orm';
import { db } from '@buildd/core/db';
import type { Exec } from './kernel';
import { reapedOwnerAttemptIsCurrentSql } from './task-projection';

const dbExec: Exec = (q) => db.execute(q) as unknown as Promise<{ rows?: unknown[] }>;

export type Authority = 'kernel' | 'legacy';

// The one reading of the kill switch lives in `kill-switch.ts` (no I/O), so a predicate that needs
// it (pr-fact-scope.ts) does not load this module; re-exported here for every existing caller.
export { KERNEL_ON_TEXT, kernelEnabled, kernelOnSql, workspaceKernelOnSql } from './kill-switch';
import { kernelOnSql } from './kill-switch';

const OFF = sql`NOT ${kernelOnSql(sql`w.git_config`)}`;

/**
 * One statement: find the delivery, release it to legacy if the switch is off,
 * and answer who decides. Zero rows = no delivery (legacy by definition).
 */
function resolveSql(where: SQL, inWorkspace: SQL = sql`true`): SQL {
  return sql`-- workflow:resolve_authority
WITH d AS (
  SELECT d.id, d.authority, ${OFF} AS switched_off, ${inWorkspace} AS in_workspace
  FROM workflow_deliveries d JOIN workspaces w ON w.id = d.workspace_id
  WHERE ${where}
  LIMIT 1
),
rel AS (
  UPDATE workflow_deliveries x SET authority = 'legacy', released_at = now(), updated_at = now()
  FROM d WHERE x.id = d.id AND x.authority = 'kernel' AND d.switched_off AND d.in_workspace
  RETURNING x.id
)
SELECT d.id AS delivery_id,
  CASE WHEN d.authority = 'legacy' OR EXISTS (SELECT 1 FROM rel) THEN 'legacy' ELSE 'kernel' END AS authority,
  EXISTS (SELECT 1 FROM rel) AS released,
  d.in_workspace
FROM d`;
}

/**
 * By id. With `workspaceId` (a command's input names one, AC-9) the row also says whether the
 * delivery is that workspace's, and a delivery of another workspace is never released here.
 */
export function resolveByIdSql(deliveryId: string, workspaceId?: string): SQL {
  return resolveSql(sql`d.id = ${deliveryId}::uuid`, workspaceId ? sql`(d.workspace_id = ${workspaceId}::uuid)` : undefined);
}

export function resolveByPrSql(workspaceId: string, repoFullName: string, prNumber: number): SQL {
  return resolveSql(sql`d.workspace_id = ${workspaceId}::uuid AND d.repo_full_name = ${repoFullName}::text AND d.pr_number = ${prNumber}::int`);
}

export function resolveByOwnerSql(workspaceId: string, ownerTaskId: string): SQL {
  return resolveSql(sql`d.workspace_id = ${workspaceId}::uuid AND d.owner_task_id = ${ownerTaskId}::uuid`);
}

export function releaseSql(deliveryId: string): SQL {
  return sql`-- workflow:release_to_legacy
UPDATE workflow_deliveries SET authority = 'legacy', released_at = now(), updated_at = now()
WHERE id = ${deliveryId}::uuid AND authority = 'kernel'
RETURNING id`;
}

export interface ResolvedAuthority {
  deliveryId: string;
  authority: Authority;
  released: boolean;
  /** False only when a workspace was named and the delivery is another workspace's. */
  inWorkspace: boolean;
}

async function first(q: SQL, exec: Exec): Promise<ResolvedAuthority | null> {
  const row = ((await exec(q)).rows ?? [])[0] as { delivery_id: string; authority: string; released: boolean; in_workspace?: boolean } | undefined;
  if (!row) return null;
  if (row.released) console.log(`[workflow] delivery ${row.delivery_id} released to legacy (workflowKernel kill switch)`);
  return { deliveryId: String(row.delivery_id), authority: row.authority === 'legacy' ? 'legacy' : 'kernel', released: !!row.released, inWorkspace: row.in_workspace !== false };
}

/** A command named a workspace, and the delivery it points at is another workspace's: nothing is acted on. */
export class DeliveryWorkspaceMismatchError extends Error {
  constructor(readonly deliveryId: string, readonly workspaceId: string) {
    super(`delivery ${deliveryId} is not a delivery of workspace ${workspaceId}`);
    this.name = 'DeliveryWorkspaceMismatchError';
  }
}

/** The kernel delivery that owns this PR, or null when legacy decides (no row, released, or switched off). */
export async function kernelDeliveryForPr(workspaceId: string, repoFullName: string, prNumber: number, exec: Exec = dbExec): Promise<string | null> {
  const r = await first(resolveByPrSql(workspaceId, repoFullName, prNumber), exec);
  return r?.authority === 'kernel' ? r.deliveryId : null;
}

/** The head the kernel last recorded for this PR's delivery (any authority). Read-only: it never releases. */
export function deliveryHeadForPrSql(workspaceId: string, repoFullName: string, prNumber: number): SQL {
  return sql`-- workflow:delivery_head_for_pr
SELECT d.current_head_sha FROM workflow_deliveries d
WHERE d.workspace_id = ${workspaceId}::uuid AND d.repo_full_name = ${repoFullName}::text AND d.pr_number = ${prNumber}::int
ORDER BY d.created_at DESC
LIMIT 1`;
}

export async function deliveryHeadForPr(workspaceId: string, repoFullName: string, prNumber: number, exec: Exec = dbExec): Promise<string | null> {
  const row = ((await exec(deliveryHeadForPrSql(workspaceId, repoFullName, prNumber))).rows ?? [])[0] as { current_head_sha?: unknown } | undefined;
  return typeof row?.current_head_sha === 'string' ? row.current_head_sha : null;
}

/**
 * §4 merge holds: the kernel deliveries LANDING at `headSha` on this repo, in workspaces whose kill
 * switch is on. A commit status on that head may release a merge GitHub is holding on it; the
 * status webhook finds them here (a status names a commit, not a PR).
 */
export function landingAtHeadSql(repoFullName: string, headSha: string): SQL {
  return sql`-- workflow:landing_at_head
SELECT d.id, d.workspace_id, d.pr_number FROM workflow_deliveries d JOIN workspaces w ON w.id = d.workspace_id
WHERE d.authority = 'kernel' AND d.state = 'LANDING' AND d.repo_full_name = ${repoFullName}::text
  AND d.current_head_sha = ${headSha}::text AND d.pr_number IS NOT NULL
  AND ${kernelOnSql(sql`w.git_config`)}
LIMIT 10`;
}

export async function kernelDeliveriesLandingAt(repoFullName: string, headSha: string, exec: Exec = dbExec): Promise<Array<{ deliveryId: string; workspaceId: string; prNumber: number }>> {
  const rows = ((await exec(landingAtHeadSql(repoFullName, headSha))).rows ?? []) as Array<{ id: string; workspace_id: string; pr_number: number }>;
  return rows.map((r) => ({ deliveryId: String(r.id), workspaceId: String(r.workspace_id), prNumber: Number(r.pr_number) }));
}

/**
 * As above, for an attempt task that carries `tasks.delivery_id`. With `workspaceId`, a delivery of
 * another workspace reads as no kernel delivery (the same one statement, no extra read): for a
 * caller where that is the safe answer (a fix claim proceeds unrevalidated, as for any legacy fix).
 */
export async function kernelDeliveryById(deliveryId: string, exec: Exec = dbExec, workspaceId?: string): Promise<string | null> {
  const r = await first(resolveByIdSql(deliveryId, workspaceId), exec);
  return r?.authority === 'kernel' && r.inWorkspace ? r.deliveryId : null;
}

/**
 * AC-1 slice 5: whether a worker a sweep expired is the end of its kernel owner task's attempt,
 * which the kernel then decides (AttemptEnded(lost)) and projects onto the task. Only an attempt
 * row (never a placeholder no runner executed) that is the open task's current attempt: a late
 * reap, after the task was requeued and claimed again, ends nothing. The predicate is exported
 * for the sweep's own write, so the check and the write agree.
 */
export async function reapedOwnerAttemptIsCurrent(taskId: string, workerId: string, exec: Exec = dbExec): Promise<boolean> {
  const r = await exec(sql`SELECT 1 AS ok FROM tasks tk WHERE tk.id = ${taskId}::uuid AND ${reapedOwnerAttemptIsCurrentSql(workerId)}`);
  return (r.rows ?? []).length > 0;
}
export { reapedOwnerAttemptIsCurrentSql };

/**
 * As `kernelDeliveryById` for a named workspace, failing closed: a delivery that exists but is
 * another workspace's throws `DeliveryWorkspaceMismatchError` instead of reading as legacy, so a
 * caller that would take "not the kernel's" as "act the legacy way" (post a review, merge) acts on
 * nothing. Same one statement.
 */
export async function kernelDeliveryInWorkspace(deliveryId: string, workspaceId: string, exec: Exec = dbExec): Promise<string | null> {
  const r = await first(resolveByIdSql(deliveryId, workspaceId), exec);
  if (r && !r.inWorkspace) throw new DeliveryWorkspaceMismatchError(deliveryId, workspaceId);
  return r?.authority === 'kernel' ? r.deliveryId : null;
}

export async function resolveOwnerDelivery(workspaceId: string, ownerTaskId: string, exec: Exec = dbExec): Promise<ResolvedAuthority | null> {
  return first(resolveByOwnerSql(workspaceId, ownerTaskId), exec);
}

/** Hand one delivery to legacy (a legacy-only decision, e.g. a pre-flight human escalation, took it). */
export async function releaseToLegacy(deliveryId: string, reason: string, exec: Exec = dbExec): Promise<void> {
  const rows = (await exec(releaseSql(deliveryId))).rows ?? [];
  if (rows.length) console.log(`[workflow] delivery ${deliveryId} released to legacy: ${reason}`);
}

/** Release the PR's kernel delivery, if any, to legacy. */
export async function releaseKernelDeliveryForPr(workspaceId: string, repoFullName: string, prNumber: number, reason: string, exec: Exec = dbExec): Promise<void> {
  try {
    const id = await kernelDeliveryForPr(workspaceId, repoFullName, prNumber, exec);
    if (id) await releaseToLegacy(id, reason, exec);
  } catch (err) {
    console.error(`[workflow] could not release ${repoFullName}#${prNumber} to legacy:`, err);
  }
}

// ── §14: the once-per-owner claim on the switch-off hand-off (seam.ts handOffToLegacy) ──

/** Claim the hand-off once per owner task (tasks.context.workflowLegacyHandoff). Zero rows = already handed off. */
export function claimLegacyHandoffSql(ownerTaskId: string, deliveryId: string): SQL {
  return sql`-- workflow:claim_legacy_handoff
UPDATE tasks SET context = COALESCE(context, '{}'::jsonb)
    || jsonb_build_object('workflowLegacyHandoff', jsonb_build_object('deliveryId', ${deliveryId}::text, 'at', now()))
WHERE id = ${ownerTaskId}::uuid AND NOT COALESCE(context ? 'workflowLegacyHandoff', false)
RETURNING id`;
}

export function unclaimLegacyHandoffSql(ownerTaskId: string): SQL {
  return sql`-- workflow:unclaim_legacy_handoff
UPDATE tasks SET context = context - 'workflowLegacyHandoff' WHERE id = ${ownerTaskId}::uuid RETURNING id`;
}
