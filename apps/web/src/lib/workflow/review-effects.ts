/**
 * The review loop's halves of the kernel's ports (docs/specs/workflow-state-kernel.md
 * §10.2), owned by the reviews module and reached only through the
 * composition root (`workflowKernelHooks()` in apps/web/src/modules.ts). The
 * handlers (`dispatch_review`, `dispatch_fix`, `post_review`, `mission_note`,
 * `notify`, `cancel_open_attempts`, `push_recovery`, review exhaustion) are the
 * package's (packages/workflow-kernel/src/handlers/review.ts); what is buildd's
 * is here:
 *
 *  - `reviewWork` (`Work`, role `review`): the round's reviewer through
 *    `createReviewerTask` (its own supersession guard and live-reviewer dedupe:
 *    a live reviewer for the head is adopted as the round's), announced, plus
 *    the PR's `review_queued` line. No role that can review answers `no_role`.
 *  - `fixWork` (`Work`, role `fix`): the legacy-shaped fix task under the
 *    ledger row's task id; a dependency bot's PR gets no fix, only a note.
 *  - `captureWork` (`Work`, role `capture`): buildd's own capture of an evidence
 *    finding (Living Spec fa62b865 R-46), a visual-auditor task, never the builder.
 *  - `reviewsHost` (`Reviews`): a round's reviewer output, the §5.9
 *    composition attestation, a review GitHub refused, the approval's
 *    supersession of the open fix, the escalation notice.
 *  - `reviewEscalate` (`Escalate`, family `review_fix`).
 */
import { VERIFY_BEFORE_PUSH } from '@/lib/verify-before-push';
import { repairPathManifest, readRepairPrFiles } from '@/lib/repair-manifest';
import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from '@buildd/core/db';
import { missionNotes, missions, tasks, workers, workspaces } from '@buildd/core/db/schema';
import { sqlOrderBy, sqlWhere } from '@buildd/core/db/relational-sql';
import { NO_ROLE, type Escalate, type Reviews } from '@buildd/workflow-kernel/ports';
import type { DeliverySnapshot, RoundSnapshot } from '@buildd/workflow-kernel/types';
import { findingLine, isRoundFinding } from '@buildd/workflow-kernel/findings';
import { VISUAL_AUDITOR_ROLE_SLUG } from '@buildd/shared';
import { githubApi } from '@/lib/github';
import { notifyTeamOf } from '@/lib/notify';
import { appendPrActivity, taskActivityUrl } from '@/lib/pr-activity-comment';
import { announceTaskCreated } from '@/lib/dispatch-authority';
import { resolvePolicy, RESOLVE_POLICY_MISSION_COLUMNS } from '@/lib/merge-policy';
import { listWorkspaceRoles } from '@/lib/pr-review-request';
import { pickReviewerRole } from '@/lib/pr-review-status';
import { conformanceManifest } from '@/lib/path-declaration';
import { formatAttemptTitle, reviewerTitle } from '@/lib/task-title';
import { attemptIdentityFrom } from '@/lib/attempt-identity';
import { lineageStamp } from '@/lib/attempt-lineage';
import { isDependencyBotPrContext } from '@/lib/dependency-bot-pr';
import { schedulePrScopeReconcile } from '@/lib/pr-scope-reconcile-trigger';
import { refreshDeltaBase } from '@/lib/integration-refresh';
import type { Exec } from './kernel';
import { ingestFact } from './facts';
import { collectComposition, compositionConstituentBase } from './review-composition';
import { compositionBlock, withCompositionBlock } from './composition-description';
import { workspaceRepo } from './github-facts';
import { repairBranchContext } from '@buildd/core/repair-target';
import { isCoordinationOwner, REPAIR_BUILDER_ROLE } from './repair-builder';
export { isCoordinationOwner, REPAIR_BUILDER_ROLE } from './repair-builder';
import { prWorkerWhere } from './pr-worker-where';
import type { WorkBuilder } from './kernel-ports';

const dbExec: Exec = (q) => db.execute(q) as unknown as Promise<{ rows?: unknown[] }>;

type Output = { verdict?: string; confidence?: number; summary?: string; feedback?: string | null; escalationReason?: string | null };

/** The reviewer's structured output for a round (the raw fact the verdict came from). */
async function roundOutput(round: Pick<RoundSnapshot, 'reviewerTaskId'> | null | undefined): Promise<Output> {
  if (!round?.reviewerTaskId) return {};
  const t = await db.query.tasks.findFirst({ where: sqlWhere(eq(tasks.id, round.reviewerTaskId)), columns: { result: true } });
  const result = (t?.result ?? {}) as Record<string, unknown>;
  const out = result.structuredOutput;
  return out && typeof out === 'object' ? (out as Output) : {};
}

async function prWorker(workspaceId: string, repoFullName: string, prNumber: number) {
  return db.query.workers.findFirst({
    where: sqlWhere(prWorkerWhere(workspaceId, repoFullName, prNumber)),
    columns: { id: true, branch: true, prUrl: true, prBaseRef: true, lastCommitSha: true },
    orderBy: sqlOrderBy([desc(workers.createdAt)]),
  });
}

const reviewOwnerColumns = { id: true, title: true, description: true, backend: true, missionId: true, pathManifest: true, pathDeclaration: true, context: true } as const;

// ── Work, role `review`: one reviewer per round ─────────────────────────────

export const reviewWork: WorkBuilder = async (req) => {
  const { repoFullName } = req.target;
  const prNumber = req.target.prNumber;
  const headSha = req.target.headSha;
  const ownerTaskId = req.lineage.parentTaskId;
  if (prNumber == null || !headSha || !ownerTaskId) return { skipped: 'no_pr' };
  const detail = req.detail ?? {};
  const workspace = await db.query.workspaces.findFirst({ where: sqlWhere(eq(workspaces.id, req.workspaceId)) });
  const owner = await db.query.tasks.findFirst({ where: sqlWhere(eq(tasks.id, ownerTaskId)), columns: reviewOwnerColumns });
  const repo = await workspaceRepo(req.workspaceId);
  const prw = await prWorker(req.workspaceId, repoFullName, prNumber);
  if (!workspace || !owner || !repo) return { skipped: 'missing_context' };
  const mission = owner.missionId
    ? await db.query.missions.findFirst({ where: sqlWhere(eq(missions.id, owner.missionId)), columns: RESOLVE_POLICY_MISSION_COLUMNS })
    : null;
  const baseRef = req.target.baseRef ?? null;
  const policy = resolvePolicy(workspace as never, mission as never, null, { baseRef });
  const roles = await listWorkspaceRoles(workspace.id, workspace.teamId);
  const picked = pickReviewerRole({ requested: null, policyRole: policy.agentReview?.reviewerRole ?? null, available: roles });
  if (!picked.role) return { skipped: NO_ROLE };

  const round = Number(detail.round ?? 1);
  const roundId = String(detail.roundId ?? '');
  const { createReviewerTask } = await import('@/lib/reviewer');
  const created = await createReviewerTask({
    workspaceId: req.workspaceId,
    originalTaskId: owner.id,
    originalTask: {
      title: owner.title, description: owner.description, backend: owner.backend, missionId: owner.missionId ?? null,
      pathManifest: conformanceManifest(owner as never),
      // Display only: the round budget is the delivery's, not this context.
      iteration: round - 1, maxIterations: Number(detail.maxRounds ?? 3),
    },
    worker: { branch: prw?.branch ?? '' },
    prNumber,
    prUrl: prw?.prUrl ?? `https://github.com/${repoFullName}/pull/${prNumber}`,
    headSha,
    reviewerRole: picked.role,
    confidenceThreshold: policy.agentReview?.maxConfidenceThreshold,
    installationId: repo.installationId,
    repoFullName,
    policyConfig: (workspace.gitConfig as { policyConfig?: never } | null)?.policyConfig ?? undefined,
    baseRef,
    priorVerdict: (detail.priorVerdict as import('@/lib/reviewer').PriorVerdict | undefined) ?? undefined,
    deltaApproval: detail.deltaApproval === true,
    reviewTrigger: typeof detail.trigger === 'string' ? detail.trigger : null,
    compositionScope: (detail.compositionScope as { novelDeltaPaths: string[] } | undefined) ?? undefined,
    findingsBrief: (detail.findingsBrief as import('@/lib/reviewer').FindingsBrief | undefined) ?? undefined,
    workflowRound: { deliveryId: req.lineage.deliveryId, roundId, round },
    reviewCallback: detail.reviewCallback as { url: string; on: 'verdict' | 'merge' } | undefined,
  });
  if (!created) return { skipped: 'dispatch_refused' };
  if (created.deduplicated) {
    // Another door's live reviewer already covers this head: adopt it as the round's.
    await db.update(tasks)
      .set({
        deliveryId: req.lineage.deliveryId, deliveryRole: 'review',
        context: sql`COALESCE(${tasks.context}, '{}'::jsonb) || jsonb_build_object('workflowRoundId', ${roundId}::text)`,
      })
      .where(and(eq(tasks.id, created.id), sql`${tasks.deliveryId} IS NULL`));
    // A deduplicated task did not run the insert that carries this round's callback.
    if (detail.reviewCallback) {
      await db.update(tasks)
        .set({ context: sql`COALESCE(${tasks.context}, '{}'::jsonb) || jsonb_build_object('reviewCallback', ${JSON.stringify(detail.reviewCallback)}::jsonb)` })
        .where(eq(tasks.id, created.id));
    }
    // Nobody has it yet: maybe never woken (the run that filed it died before linking it), so the kernel wakes it.
    const adopted = await db.query.tasks.findFirst({ where: sqlWhere(eq(tasks.id, created.id)), columns: { status: true } });
    return { filed: { taskId: created.id, created: false, ...(adopted?.status === 'pending' ? { unclaimed: true } : {}) } };
  }
  await announceTaskCreated({
    id: created.id, title: reviewerTitle(prNumber, owner.title), description: null, workspaceId: req.workspaceId,
    missionId: owner.missionId ?? null, backend: owner.backend, roleSlug: picked.role,
  } as never, workspace as never);
  await appendPrActivity({ installationId: repo.installationId, repoFullName, prNumber, entry: { kind: 'review_queued' }, workspaceId: req.workspaceId });
  return { filed: { taskId: created.id, created: true } };
};

// ── Work, role `fix`: the fix task under the ledger row's task id ───────────

const STOP_AND_REPORT =
  'If this turns out to be a misdiagnosis rather than a real defect, stop and report why instead of patching around it.';

/** A finding or instruction that can only be fixed by rewriting the PR branch's history. */
const ASKS_FOR_HISTORY_REWRITE = /\brebas(?:e|ing)\b|\b(?:drop|remove|delete|strip|revert out)\b[^.\n]{0,40}\bcommits?\b|\bforce[- ]push/i;

export interface FixFinding { id: string; path: string | null; line: number | null; title: string; status: string; restatedCount?: number }

/**
 * §13.13 rule 3: a review fix is an executable builder pinned to the exact target. Its task is the
 * open code findings (Living Spec fa62b865 R-45, R-48): each once, by id, with `path:line`, the fix
 * and how often it was restated. The reviewer's prose is not pasted again: it is the task only when
 * the round named nothing structured. The owner's description is background only, and a coordination
 * owner's ("performs no work of its own") is never copied. It names the PR head it must push to and
 * how completion is judged (rule 4).
 */
export function pinnedFixDescription(p: {
  prNumber: number; round: number | null; headRef: string | null; headSha: string | null; baseRef: string | null;
  findings: FixFinding[]; feedback: string | null; owner: { description: string | null; kind?: string | null; category?: string | null };
  /** T23: what the person who applied this asked for; it leads, and the reviewer's words follow as context. */
  instructions?: string | null;
}): string {
  const lines: string[] = [];
  lines.push(`## Fix the review findings on PR #${p.prNumber}${p.round != null ? ` (round ${p.round})` : ''}`, '');
  if (p.instructions) lines.push('## Instructions from the person who applied this (authoritative)', '', p.instructions, '');
  const structured = p.findings.filter((f) => !isRoundFinding(f));
  if (structured.length) {
    lines.push('These findings are open. Each stays open until a later review verifies it, whatever is pushed:', '');
    for (const f of structured) lines.push(`- ${findingLine(f)}${f.status === 'addressed' ? ' (a push touched its file; check it is really fixed)' : ''}`);
    lines.push('');
  } else if (p.feedback) {
    // Nothing structured: the reviewer's feedback is the only statement of what to fix.
    lines.push(p.instructions ? "## Reviewer's feedback (context; the instructions above take precedence wherever they conflict)" : "## Reviewer's feedback", '', p.feedback, '');
  }
  const asksForRewrite = [...structured.map((f) => f.title), p.feedback ?? '', p.instructions ?? ''].some((t) => ASKS_FOR_HISTORY_REWRITE.test(t));
  lines.push(
    ...(asksForRewrite ? [
      '## Rewriting the branch',
      '',
      'A finding asks to remove commits or rebase. Call `mcp__buildd_branch__rewrite_own_branch` with `dropCommits` set to those commits: it rebases the PR head onto its base and force-pushes it with a lease. ' +
        'Do not keep ("salvage") a commit you were asked to drop, and do not run `git push --force` yourself. If it refuses (a conflict, an empty result, a remote someone else pushed to), report what it said.',
      '',
    ] : []),
    '## Where to push',
    '',
    `Push to the PR's own head branch${p.headRef ? ` \`${p.headRef}\`` : ''}${p.headSha ? `, currently at \`${p.headSha.slice(0, 12)}\`` : ''}${p.baseRef ? ` (base \`${p.baseRef}\`)` : ''}. Never to another worker's branch or to the base branch.`,
    '',
    '## Before you push',
    '',
    VERIFY_BEFORE_PUSH,
    '',
    '## When it is done',
    '',
    'Completion needs a push to that branch that changes something near the files the findings name (the file, its directory, its test) or a file the feedback names. A push that changes nothing near them is refused.',
    'If the fix really belongs elsewhere, complete with `structuredOutput.fixedElsewhere` `{ findingIds, files, reason }`; the re-review verifies it.',
    "If a finding's condition is already absent at the head, push nothing and complete with `structuredOutput.noopEvidence` `{ findingIds, evidence }` naming what you read; a review verifies it.",
    STOP_AND_REPORT,
    '',
  );
  if (!isCoordinationOwner(p.owner) && p.owner.description) lines.push('## Background: the original task', '', p.owner.description);
  return lines.join('\n');
}

export const fixWork: WorkBuilder = async (req) => {
  const { repoFullName } = req.target;
  const prNumber = req.target.prNumber;
  const ownerTaskId = req.lineage.parentTaskId;
  if (prNumber == null || !ownerTaskId) return { skipped: 'no_pr' };
  const repo = await workspaceRepo(req.workspaceId);
  if (!repo) throw new Error('no GitHub installation for the workspace');
  const detail = req.detail ?? {};
  const human = detail.trigger === 'human';
  const humanInstructions = typeof detail.humanInstructions === 'string' ? detail.humanInstructions : null;
  const humanActor = typeof detail.actor === 'string' ? detail.actor : null;
  const owner = await db.query.tasks.findFirst({
    where: sqlWhere(eq(tasks.id, ownerTaskId)),
    columns: {
      id: true, title: true, description: true, missionId: true, pathManifest: true, backend: true, roleSlug: true,
      kind: true, complexity: true, missionPhaseIndex: true, missionPhaseLabel: true, context: true, category: true,
    },
  });
  if (!owner) return { skipped: 'no_owner' };
  const out = await roundOutput({ reviewerTaskId: typeof detail.reviewerTaskId === 'string' ? detail.reviewerTaskId : null });
  const reviewerFeedback = out.feedback ?? (human ? out.escalationReason : null) ?? out.summary ?? null;
  const feedback = humanInstructions ?? reviewerFeedback ?? 'Reviewer requested changes';
  if (isDependencyBotPrContext(owner.context)) {
    await appendPrActivity({ installationId: repo.installationId, repoFullName, prNumber, entry: { kind: 'review_escalated', detail: 'dependency-bot PR · no fix pushed', note: feedback }, workspaceId: req.workspaceId });
    return { skipped: 'dependency_bot' };
  }
  const prw = await prWorker(req.workspaceId, repoFullName, prNumber);
  const branch = prw?.branch ?? '';
  const lastCommitSha = prw?.lastCommitSha ?? null;
  const headSha = req.target.headSha ?? null;
  const prUrl = prw?.prUrl ?? `https://github.com/${repoFullName}/pull/${prNumber}`;
  const attemptNo = Number(detail.attemptNo ?? 1);
  const maxAttempts = Number(detail.maxAttempts ?? attemptNo);
  const findings = Array.isArray(detail.findings) ? (detail.findings as FixFinding[]) : [];
  // Rule 3: the PR's head branch as GitHub reports it, so the repair resumes there even when it is a
  // mission branch far ahead of trunk. Unreadable: the legacy fields stay the worker's branch.
  const pull = await githubApi(repo.installationId, `/repos/${repoFullName}/pulls/${prNumber}`).catch(() => null) as { head?: { ref?: string } ; base?: { ref?: string } } | null;
  const target = repairBranchContext({ prNumber, workerBranch: branch, headRef: pull?.head?.ref ?? null, headSha, baseRef: pull?.base?.ref ?? prw?.prBaseRef ?? req.target.baseRef ?? null });
  const repairFiles = await readRepairPrFiles((path) => githubApi(repo.installationId, path), { repoFullName, prNumber, headSha });
  const identity = attemptIdentityFrom(owner);
  const pinned = pinnedFixDescription({
    prNumber, round: typeof detail.round === 'number' ? detail.round : null, headRef: target.repairTarget?.headRef ?? (branch || null), headSha,
    baseRef: target.repairTarget?.baseRef ?? prw?.prBaseRef ?? req.target.baseRef ?? null, findings,
    // The reviewer's own words under their heading; a person's instructions lead, once (T23).
    feedback: human ? reviewerFeedback : feedback, owner, instructions: human ? humanInstructions : null,
  });
  return {
    values: {
      workspaceId: req.workspaceId,
      title: formatAttemptTitle('builder', owner.title, { reason: 'after review', iteration: attemptNo }),
      description: pinned,
      missionId: owner.missionId,
      parentTaskId: owner.id,
      taskClass: 'attempt',
      ...identity,
      // Rule 3: an executable builder, whatever the owner was (a coordination owner has no builder role).
      roleSlug: !identity.roleSlug || isCoordinationOwner(owner) ? REPAIR_BUILDER_ROLE : identity.roleSlug,
      kind: 'engineering',
      reviewerRetryPrNumber: prNumber,
      // The (workspace, PR, head) dedupe index allows one row per head; the ledger dedupes a second attempt.
      reviewerRetryHeadSha: detail.firstAtHead ? headSha : null,
      deliveryId: req.lineage.deliveryId,
      deliveryRole: 'fix',
      context: {
        // Display only (attempt N of M): the budget is the ledger row.
        iteration: attemptNo,
        maxIterations: maxAttempts,
        baseBranch: target.repairTarget ? target.baseBranch : prw?.prBaseRef ?? req.target.baseRef ?? branch,
        resumeBranch: target.resumeBranch,
        ...(target.repairTarget ? { repairTarget: target.repairTarget } : {}),
        ...(lastCommitSha ? { lastCommitSha } : {}),
        failureContext: { summary: feedback, errorType: human ? 'reviewer_escalation_applied' : 'reviewer_request_changes', ...(lastCommitSha ? { commitSha: lastCommitSha } : {}) },
        ...(human ? { trigger: 'human', appliedBy: humanActor, humanInstructions, recommendation: reviewerFeedback } : {}),
        prNumber,
        prUrl,
        workerBranch: branch,
        headSha,
        workflowAttemptId: req.lineage.attemptId,
        workflowRoundId: detail.roundId,
        ...lineageStamp(owner as never, [prNumber]),
      },
      pathManifest: repairPathManifest(owner.pathManifest as string[] | null, repairFiles),
      release: 'false',
      priority: 8,
      status: 'pending',
      creationSource: human ? 'dashboard' : 'webhook',
    },
    afterFile: async (row) => {
      schedulePrScopeReconcile({ workspaceId: req.workspaceId, installationId: repo.installationId, repoFullName, prNumber, expectedHeadSha: headSha ?? undefined } as never);
      await appendPrActivity({
        installationId: repo.installationId, repoFullName, prNumber,
        entry: { kind: 'review_changes_requested', iteration: attemptNo, maxIterations: maxAttempts, note: feedback, taskUrl: taskActivityUrl(row.id), taskTitle: row.title },
        workspaceId: req.workspaceId,
      });
    },
  };
};

// ── Work, role `capture`: buildd captures what an evidence finding needs ────

export interface CaptureFinding { id: string; title: string; criterionId?: string | null; screen?: string; route?: string | null }

/**
 * Living Spec fa62b865 R-46 / Designs in buildd R-19: what buildd's capture task is told. It renders
 * each screen's real route (a component screen's dev fixture) at the PR head beside the design screen,
 * stores both, and reports the stored capture per finding. It judges nothing: the evidence round's
 * reviewer does.
 */
export function captureDescription(p: { prNumber: number; headSha: string | null; findings: CaptureFinding[] }): string {
  const head = p.headSha ? p.headSha.slice(0, 12) : 'the PR head';
  const lines = [
    `## Capture design evidence for PR #${p.prNumber} at \`${head}\``,
    '',
    'A review needs these design screens compared with the built page. Capture each one; do not judge it, and do not change code.',
    '',
  ];
  for (const f of p.findings) {
    lines.push(`- \`${f.id}\`: screen \`${f.screen ?? 'unknown'}\`${f.criterionId ? ` (${f.criterionId})` : ''} on \`${f.route ?? 'the route the screen names'}\``);
  }
  lines.push(
    '',
    '## How',
    '',
    `1. Run \`dispatch_visual_qa\` with \`captureRef\` \`${p.headSha ?? 'the PR head'}\` and each route, at the screen's viewport.`,
    "2. Read the design screen's render with the design's screen view, at the same viewport.",
    '3. Store the pair with `upload_artifact` (one artifact per finding).',
    '4. Complete with `structuredOutput.evidence` `[{ findingId, artifactId }]`, one entry per finding above.',
    '',
    'If a route cannot be captured, fail the task and say why: buildd hands it to a person, not to the builder.',
  );
  return lines.join('\n');
}

export const captureWork: WorkBuilder = async (req) => {
  const prNumber = req.target.prNumber;
  const ownerTaskId = req.lineage.parentTaskId;
  if (prNumber == null || !ownerTaskId) return { skipped: 'no_pr' };
  const owner = await db.query.tasks.findFirst({ where: sqlWhere(eq(tasks.id, ownerTaskId)), columns: { id: true, title: true, missionId: true } });
  if (!owner) return { skipped: 'no_owner' };
  const detail = req.detail ?? {};
  const findings = Array.isArray(detail.findings) ? (detail.findings as CaptureFinding[]) : [];
  const headSha = req.target.headSha ?? null;
  return {
    values: {
      workspaceId: req.workspaceId,
      title: `Capture design screens for PR #${prNumber}`,
      description: captureDescription({ prNumber, headSha, findings }),
      missionId: owner.missionId,
      parentTaskId: owner.id,
      taskClass: 'attempt',
      // Looking, not building: only a runner with a working browser advertises this role (claim/role-gate.ts).
      roleSlug: VISUAL_AUDITOR_ROLE_SLUG,
      kind: 'observation',
      outputRequirement: 'artifact_required',
      deliveryId: req.lineage.deliveryId,
      deliveryRole: 'capture',
      context: { prNumber, headSha, workflowRoundId: detail.roundId, captureFindings: findings },
      release: 'false',
      priority: 8,
      status: 'pending',
      creationSource: 'webhook',
    },
  };
};

// ── Reviews ─────────────────────────────────────────────────────────────────

/**
 * Attest a composed PR's head before its review is dispatched (§5.9). Returns
 * the effect outcome when the attestation took the round (no reviewer for it
 * now), or null to fall through to the normal full review: an ordinary PR, an
 * unverifiable composition, or a rejected one all review in full.
 */
async function attestComposition(d: DeliverySnapshot, round: RoundSnapshot): Promise<string | null> {
  if (!d.repoFullName || d.prNumber == null || round.headSha !== d.currentHeadSha) return null;
  const [workspace, owner, repo] = await Promise.all([
    db.query.workspaces.findFirst({ where: sqlWhere(eq(workspaces.id, d.workspaceId)) }),
    db.query.tasks.findFirst({ where: sqlWhere(eq(tasks.id, d.ownerTaskId)), columns: reviewOwnerColumns }),
    workspaceRepo(d.workspaceId),
  ]);
  if (!workspace || !owner || !repo) return null;
  const mission = owner.missionId
    ? await db.query.missions.findFirst({ where: sqlWhere(eq(missions.id, owner.missionId)), columns: RESOLVE_POLICY_MISSION_COLUMNS })
    : null;
  const refreshTrunkOfOwner = refreshDeltaBase(owner.context, (workspace.gitConfig ?? null) as never);
  try {
    const pull = (await githubApi(repo.installationId, `/repos/${d.repoFullName}/pulls/${d.prNumber}`)) as {
      head?: { ref?: string; sha?: string; repo?: { full_name?: string } | null };
      base?: { ref?: string; repo?: { full_name?: string } | null };
      user?: { login?: string } | null;
      body?: string | null;
    } | null;
    // The live head first: an attestation computed against a head the PR has
    // already moved past proves nothing about what would merge. A mismatch (or
    // an unreadable head) attests nothing; the head webhook / floor re-rounds it.
    const liveHead = pull?.head?.sha ?? null;
    if (liveHead !== round.headSha) {
      console.log(`[workflow] composition of ${d.repoFullName}#${d.prNumber} skipped: live head ${liveHead?.slice(0, 12) ?? 'unreadable'} is not the round's ${round.headSha.slice(0, 12)}; full review`);
      return null;
    }
    const headRef = pull?.head?.ref ?? null;
    const baseRef = pull?.base?.ref ?? d.baseRef;
    if (!headRef || !baseRef) return null;
    const missionWorkingBranch = (mission as { workingBranch?: string | null } | null)?.workingBranch ?? null;
    // A frozen release candidate is recognised only with its provenance (the
    // author, the release workflow's metadata, and that metadata naming this
    // exact head): a hand-made release/v* branch reviews in full.
    const constituentBase = compositionConstituentBase({
      headRef, baseRef, missionWorkingBranch, releaseConfig: (workspace.releaseConfig ?? null) as never, refreshTrunk: refreshTrunkOfOwner,
      pr: {
        headSha: liveHead,
        author: pull?.user?.login ?? null,
        headRepoFullName: pull?.head?.repo?.full_name ?? null,
        baseRepoFullName: pull?.base?.repo?.full_name ?? null,
        body: pull?.body ?? null,
      },
    });
    if (!constituentBase) return null;
    // A refresh PR is composed from trunk's PRs; a PR from the mission branch (its integration PR) is not a refresh.
    const refreshTrunk = refreshTrunkOfOwner && missionWorkingBranch && baseRef === missionWorkingBranch.trim() ? refreshTrunkOfOwner : null;
    const built = await collectComposition({
      api: githubApi, exec: dbExec, installationId: repo.installationId, workspaceId: d.workspaceId,
      repoFullName: d.repoFullName, prNumber: d.prNumber, baseRef, headRef, aggregateHeadSha: round.headSha, refreshTrunk,
      constituentBase: refreshTrunk ? null : constituentBase,
    });
    if (built.attestation.novelDelta.result === 'unverifiable') {
      console.log(`[workflow] composition of ${d.repoFullName}#${d.prNumber} unverifiable (${built.attestation.novelDelta.reason}); full review`);
      return null;
    }
    const res = await ingestFact(
      { kind: 'composition_attested', workspaceId: d.workspaceId, source: 'effect:dispatch_review', attestation: built.attestation },
      { exec: dbExec },
    );
    if (res.result !== 'applied' && res.result !== 'duplicate') {
      console.log(`[workflow] composition of ${d.repoFullName}#${d.prNumber} not accepted: ${(res as { reason?: string }).reason ?? res.result}; full review`);
      return null;
    }
    // §13.13 rule 1: the PR description says which part is reviewed constituent work, which is
    // composition proof, which is the uncovered delta and what the final gate still decides.
    // Best effort: the description is a report of the kernel's decision, never an input to it.
    try {
      const block = compositionBlock({
        attestation: built.attestation, novelCommits: built.novelCommits, dependencyBotPrs: built.dependencyBotPrs,
        deltaReview: built.attestation.novelDelta.result === 'none' ? 'not_owed' : 'pending',
        gate: { state: res.result === 'applied' ? (built.attestation.novelDelta.result === 'none' ? 'APPROVED' : 'AWAITING_REVIEW') : d.state, openFindings: 0 },
      });
      const next = withCompositionBlock(pull?.body, block);
      if (next !== (pull?.body ?? '')) await githubApi(repo.installationId, `/repos/${d.repoFullName}/pulls/${d.prNumber}`, { method: 'PATCH', body: JSON.stringify({ body: next }) });
    } catch (err) {
      console.warn(`[workflow] composition block for ${d.repoFullName}#${d.prNumber} not written:`, err instanceof Error ? err.message : err);
    }
    return built.attestation.novelDelta.result === 'none' ? 'ok:composition_attested' : 'skipped:composition_delta';
  } catch (err) {
    console.warn(`[workflow] composition check failed for ${d.repoFullName}#${d.prNumber}; full review:`, err instanceof Error ? err.message : err);
    return null;
  }
}

export const reviewsHost: Reviews = {
  output: (round) => roundOutput(round),
  attestComposition,
  async postFailed(d, p) {
    const owner = await db.query.tasks.findFirst({ where: sqlWhere(eq(tasks.id, d.ownerTaskId)), columns: { missionId: true } });
    if (!owner?.missionId) return;
    await db.insert(missionNotes).values({
      missionId: owner.missionId, taskId: d.ownerTaskId, authorType: 'system', type: 'warning',
      title: `Reviewer verdict could not be posted to GitHub for PR #${d.prNumber}`,
      body: `buildd recorded a ${p.event === 'APPROVE' ? 'approve' : 'request-changes'} verdict, but posting it to GitHub as a review failed: ${p.reason}`,
      status: 'open',
    });
  },
  async supersedeFixOnApproval(d) {
    const repo = await workspaceRepo(d.workspaceId);
    if (!repo || !d.repoFullName || d.prNumber == null) return;
    const { supersedeFixTaskOnApproval } = await import('@/lib/reviewer');
    await supersedeFixTaskOnApproval({ originalTaskId: d.ownerTaskId, workspaceId: d.workspaceId, installationId: repo.installationId, repoFullName: d.repoFullName, prNumber: d.prNumber });
  },
  async escalated(d, round) {
    if (!d.repoFullName || d.prNumber == null) return;
    const out = await roundOutput(round);
    const reviewer = round?.reviewerTaskId
      ? await db.query.tasks.findFirst({ where: sqlWhere(eq(tasks.id, round.reviewerTaskId)), columns: { result: true } })
      : null;
    const overrideReason = ((reviewer?.result ?? {}) as { effectiveVerdictReason?: string }).effectiveVerdictReason ?? null;
    const message = overrideReason ?? out.escalationReason ?? out.summary ?? 'see the review';
    const prUrl = `https://github.com/${d.repoFullName}/pull/${d.prNumber}`;
    void notifyTeamOf({ workspaceId: d.workspaceId, prNumber: d.prNumber }, 'needsAttention', { title: 'The reviewer escalated a PR', message, url: prUrl, urlTitle: `PR #${d.prNumber}` });
    const repo = await workspaceRepo(d.workspaceId);
    if (repo) {
      await appendPrActivity({ installationId: repo.installationId, repoFullName: d.repoFullName, prNumber: d.prNumber, entry: { kind: 'review_escalated', note: message }, workspaceId: d.workspaceId });
    }
  },
};

/** `Escalate` for family `review_fix`: the CAS-deduped legacy helper, and the PR's activity line. */
export const reviewEscalate: Escalate = {
  async exhausted(d, n) {
    if (n.family !== 'review_fix') throw new Error(`no escalation for family ${n.family}`);
    if (!d.repoFullName || d.prNumber == null) return 'skipped:no_pr';
    const { escalateReviewerExhaustion } = await import('@/lib/auto-merge');
    await escalateReviewerExhaustion(d.ownerTaskId, d.repoFullName, d.prNumber, n.headSha, d.maxRounds, n.note ?? null);
    const repo = await workspaceRepo(d.workspaceId);
    if (repo) {
      await appendPrActivity({
        installationId: repo.installationId, repoFullName: d.repoFullName, prNumber: d.prNumber,
        entry: { kind: 'review_escalated', detail: n.detail, note: n.note ?? null },
        workspaceId: d.workspaceId,
      });
    }
    return 'ok';
  },
};
