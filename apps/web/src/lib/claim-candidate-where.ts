/**
 * The claim route's candidate WHERE, built in one place so the route and the
 * runner queue (lib/claim-order-queue.ts) cannot drift: the route pushes
 * `conditions` into its candidate query; the queue reads the same predicates
 * back as `gates` (named handles, each TRUE when the task passes).
 */
import { and, eq, inArray, isNull, lt, lte, or, sql, type SQL } from 'drizzle-orm';
import { tasks } from '@buildd/core/db/schema';
import { depsGate } from '@/app/api/workers/claim/deps-gate';
import { missionNotHeld, missionNotLocal, taskNotHeld, taskNotReserved } from '@/app/api/workers/claim/held-gate';
import { subjectLivenessCondition } from '@/app/api/workers/claim/subject-gate';
import { workspaceExecutorGate } from '@/app/api/workers/claim/workspace-executor-gate';
import { appliesWorkspacePausedGate, workspaceNotPausedGate } from '@/app/api/workers/claim/workspace-paused-gate';
import { CLAIM_COOLDOWN_MS, activeWorkerGate, roleSlugGate, runnerCooldownGate, runnerPreferenceGate } from '@/lib/claim-order';

export type ClaimGateName =
  | 'claimFree' | 'activeWorker' | 'runnerPreference' | 'missionLocal' | 'taskReserved' | 'role' | 'workspaceExecutor' | 'subject'
  | 'startAt' | 'taskHeld' | 'missionHeld' | 'deps' | 'workspacePaused' | 'runnerCooldown';

export interface ClaimCandidateInput {
  workspaceIds: string[];
  now: Date;
  accountType: string;
  /** The runner id the claim body sends; scopes the per-runner cooldown. */
  runner: string | null;
  availableSkills: string[];
  executor: 'host' | 'cloud';
  /** An admin force claim (lifts most gates). */
  forceClaim?: boolean;
  /** A verified interactive session. */
  interactiveSession?: boolean;
  /**
   * The claiming account: passes its own reservation on an explicit claim, and
   * passes the floor of a task held for another runner's login (§18.3).
   */
  accountId?: string;
  /** An explicit claim of this task. */
  taskId?: string | null;
}

export function claimCandidateWhere(input: ClaimCandidateInput): { conditions: SQL[]; gates: Partial<Record<ClaimGateName, SQL>> } {
  const { workspaceIds, now, accountType, runner, availableSkills, executor } = input;
  const forceClaim = !!input.forceClaim;
  const interactive = !!input.interactiveSession;
  const taskId = input.taskId ?? null;
  const explicitInteractive = !!(taskId && interactive);
  const gates: Partial<Record<ClaimGateName, SQL>> = {};

  gates.claimFree = or(isNull(tasks.claimedBy), lt(tasks.expiresAt, now))!;
  // A deferred task is inert until its floor; a force claim starts it now.
  // A floor set by a runner-login credential hold binds only the runners whose
  // login failed (failure-incident-recovery §18.3, holdPassesAccount).
  if (!forceClaim) {
    gates.startAt = input.accountId
      ? or(isNull(tasks.startAt), lte(tasks.startAt, now), runnerLoginHoldPasses(input.accountId))!
      : or(isNull(tasks.startAt), lte(tasks.startAt, now))!;
  }
  if (accountType !== 'user') gates.runnerPreference = runnerPreferenceGate(accountType);
  gates.activeWorker = activeWorkerGate();
  if (!forceClaim) gates.missionHeld = missionNotHeld();
  if (!forceClaim && !explicitInteractive) gates.missionLocal = missionNotLocal();
  gates.taskHeld = taskNotHeld();
  // CG-7: the reserving account's own explicit claim of the task passes, from a
  // session or from the runner that filed it reserved (the ACP bridge). A
  // polling claim never does, the reserver included.
  gates.taskReserved = taskNotReserved(taskId ? input.accountId : undefined);
  if (!forceClaim) gates.subject = subjectLivenessCondition();
  if (!forceClaim) gates.deps = depsGate();
  if (!forceClaim) gates.workspaceExecutor = workspaceExecutorGate(executor);
  if (appliesWorkspacePausedGate({ interactive, force: forceClaim })) gates.workspacePaused = workspaceNotPausedGate(now);
  if (!explicitInteractive && runner) {
    gates.runnerCooldown = runnerCooldownGate(runner, new Date(now.getTime() - CLAIM_COOLDOWN_MS));
  }
  const roleConditions = explicitInteractive ? [] : roleSlugGate(availableSkills);
  if (roleConditions.length > 0) gates.role = and(...roleConditions)!;

  const conditions: SQL[] = [inArray(tasks.workspaceId, workspaceIds), eq(tasks.status, 'pending')];
  if (taskId) conditions.push(eq(tasks.id, taskId));
  for (const g of Object.values(gates)) if (g) conditions.push(g);
  return { conditions, gates };
}

/** SQL form of `holdPassesAccount` (lib/task-recovery-hold.ts). */
function runnerLoginHoldPasses(accountId: string): SQL {
  const hold = sql`${tasks.context}->'credentialHold'`;
  return sql`(${hold}->>'releasedAt' IS NULL
    AND ${hold}->>'credentialKey' LIKE 'account:%'
    AND NOT (COALESCE(${hold}->'failedAccountKeys', jsonb_build_array(${hold}->>'credentialKey')) ? ${`account:${accountId}`}))`;
}
