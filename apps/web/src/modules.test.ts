import { describe, it, expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SUBSCRIBERS, COMPLETION_POLICIES, PR_OPENED_POLICY, workflowKernelHooks } from './modules';
import { workflowKernel } from './lib/workflow/kernel-ports';
import { EFFECT_KINDS } from './lib/workflow/commands';
import { withPrFactEffects } from './lib/workflow/pr-fact-effects';
import { reviewerDispatchOnOpen } from './lib/reviewer-subscribers';
import { COMPLETION_SLOTS } from './lib/completion-policy';
import { moduleOf } from '../../../scripts/module-boundaries';

/**
 * The composition root's order is behaviour: subscribers to one event run in
 * list order. These are the orders the inline calls in the worker PATCH, the
 * GitHub webhook and PR reconciliation ran in before they moved behind emit().
 */
const byEvent = (type: string) => SUBSCRIBERS.filter(s => s.on === type).map(s => `${s.module}:${s.label}`);

describe('composition root', () => {
  it('worker.reported: criteria verdicts before the mission completion attempt, then the subject sweep', () => {
    expect(byEvent('worker.reported')).toEqual([
      'missions:criteria-verification-outcome',
      'missions:criteria-prose-outcome',
      'missions:criteria-worker-eval-outcome',
      'missions:mission-completion-attempt',
      'missions:subject-anchor-sweep',
      'reviews:spec-check-outcome',
      'visual-qa:registered-checks-on-captures',
    ]);
  });

  it('worker.late_verification_reported: the late runner report becomes the verification verdict', () => {
    expect(byEvent('worker.late_verification_reported')).toEqual(['reviews:late-runner-evidence']);
  });

  it('task.completed: a resolved release\'s mission attempt, chat, the ledger, the team push, then its analytics row', () => {
    expect(byEvent('task.completed')).toEqual([
      'missions:mission-completion-on-release-completed',
      'releases:release-candidate-amend-on-fix-completion',
      'chat:chat-task-completed',
      'notifications:ledger-task-completed',
      'notifications:push-task-completed',
      'health-quality:release-outcome-analytics-completed',
      'experiments:task-estimate-actuals-completed',
    ]);
  });

  it('task.failed: a resolved release\'s mission attempt, the ledger, the push (which carries the credential alert), then its analytics row', () => {
    expect(byEvent('task.failed')).toEqual([
      'missions:mission-completion-on-release-failed',
      'notifications:ledger-task-failed',
      'notifications:push-task-failed',
      'health-quality:release-outcome-analytics-failed',
    ]);
  });

  it('mission.delivery_settled (S4b): the kernel\'s epoch path asks the one completion writer to decide', () => {
    expect(byEvent('mission.delivery_settled')).toEqual(['missions:mission-completion-on-delivery-settled']);
  });

  it('task.created: the category look is scheduled before the mission chain starts', () => {
    expect(byEvent('task.created')).toEqual(['jev-decisions:task-category-look', 'missions:open-writable-mission-delivery', 'missions:task-created-mission-feed']);
  });

  it('the rest', () => {
    expect(byEvent('team.created')).toEqual(['roles-skills:seed-default-roles']);
    expect(byEvent('task.retrying')).toEqual(['notifications:push-task-retrying']);
    // The evidence record is written before the verdict that reads it.
    expect(byEvent('task.terminal')).toEqual(['knowledge:task-evidence', 'reviews:branch-retire-on-task-end', 'health-quality:failure-pattern-sentinel', 'jev-decisions:verdict-on-terminal']);
    expect(byEvent('worker.finished')).toEqual(['knowledge:memory-use-labels']);
    expect(byEvent('spec.approved')).toEqual(['knowledge:living-spec-index']);
    expect(byEvent('spec.approval_requested')).toEqual(['notifications:push-spec-approval-requested']);
    expect(byEvent('task.needs_input')).toEqual(['notifications:ledger-task-needs-input']);
    // A trunk merge refreshes no mission branch; a mission task starting does,
    // and a mission's first build claim snapshots its standards (D-43).
    expect(byEvent('tasks.claimed')).toEqual(['missions:refresh-mission-branches-before-start', 'missions:snapshot-standards-at-build-start']);
    expect(byEvent('pr.merged')).toEqual([
      'releases:release-record-prod-merge', 'releases:release-candidate-amend-on-fix', 'notifications:ledger-pr-merged',
    ]);
    expect(byEvent('task.pr_merge_delivered')).toEqual([
      'missions:loop-advance-on-merge', 'missions:open-mission-integration-pr', 'releases:early-release-undraft-stacked',
    ]);
    expect(byEvent('pr.review_ready')).toEqual(['releases:early-release-dispatch', 'reviews:spec-checks-on-open']);
    expect(byEvent('task.left_mission')).toEqual(['missions:withdraw-scope-decision', 'visual-qa:surface-audit-detach']);
    expect(byEvent('task.joined_mission')).toEqual(['missions:decide-linked-task-scope']);
    expect(byEvent('task.role_changed')).toEqual(['jev-decisions:task-role-correction']);
    expect(byEvent('task.override_started')).toEqual(['jev-decisions:override-start-decision']);
    // The mission wakes and dependents unblock before the release trigger.
    expect(byEvent('task.pr_merged')).toEqual([
      'missions:mission-wake-on-merge', 'missions:unblock-dependent-missions', 'missions:recheck-criteria-on-merge', 'releases:release-path-b-trigger',
      'experiments:task-estimate-actuals-merged', 'jev-decisions:verdict-on-merge',
    ]);
    // The verdict is measured before the reviewer is superseded.
    expect(byEvent('pr.closed')).toEqual([
      // A mission PR merged on GitHub is still a merged delivery (workflow-kernel-library §6).
      'missions:record-mission-delivery-merged',
      'missions:settle-surface-intents',
      'reviews:merge-review-telemetry',
      'reviews:supersession-detect-on-close',
      'reviews:supersession-rescan-on-merge',
      'reviews:branch-matches-base-on-close',
      'reviews:supersession-reconcile-on-close',
      'reviews:dead-pr-shutdown',
      // A merged PR's surface files are recorded so rendering never reads them from GitHub.
      'visual-qa:surface-evidence-on-merge',
      // A closed blocker is a recovery moment (failure-incident-recovery §12(a)).
      'health-quality:failure-incident-recovery-on-pr-closed',
      'jev-decisions:verdict-on-close',
    ]);
    expect(byEvent('pr.close_delivered')).toEqual(['jev-decisions:merge-readiness-outcome', 'reviews:pr-activity-on-close', 'reviews:review-status-on-close', 'reviews:review-callback-on-close', 'reviews:branch-retire-on-close']);
    expect(byEvent('sweep.pr_hourly')).toEqual(['jev-decisions:merge-readiness-outcome-sweep', 'jev-decisions:escalation-dispatch-sweep', 'reviews:superseded-refresh-sweep', 'reviews:orphan-pr-sweep', 'reviews:fix-waiting-runner-sweep', 'reviews:branch-retire-sweep']);
    expect(byEvent('pr.red_check_unclassified')).toEqual(['jev-decisions:red-check-cause-judgement']);
    expect(byEvent('pr.review_submitted')).toEqual(['reviews:capture-review-feedback', 'reviews:github-verdict-mission-note']);
    expect(byEvent('pr.review_comment_created')).toEqual(['reviews:capture-review-comment']);
    expect(byEvent('pr.base_changed')).toEqual(['missions:record-pr-moved-off-delivery', 'missions:retarget-surface-intents']);
    expect(byEvent('pr.needs_human')).toEqual(['missions:notify-mission-pr-ready']);
    expect(byEvent('workflow_run.completed')).toEqual(['releases:release-workflow-run-readback']);
    // The ledger records the red head before the CI-fix retry is asked.
    expect(byEvent('pr.ci_failed')).toEqual(['notifications:ledger-pr-ci-failed', 'reviews:ci-failure-retry', 'jev-decisions:verdict-on-ci-failed']);
    expect(byEvent('pr.ci_passed')).toEqual(['missions:loop-advance-on-ci-green', 'jev-decisions:verdict-on-ci-passed']);
    // The push is noted on the PR before a reviewer is re-dispatched.
    expect(byEvent('pr.synchronized')).toEqual(['reviews:branch-matches-base-on-push', 'reviews:pr-activity-changes-pushed', 'reviews:reviewer-redispatch-on-push', 'reviews:spec-checks-on-push', 'jev-decisions:verdict-on-push']);
  });

  it('completion policies: exactly one per core-declared slot, in core\'s order', () => {
    expect(COMPLETION_SLOTS).toEqual(['evidence', 'loop', 'release']);
    expect(Object.keys(COMPLETION_POLICIES).sort()).toEqual([...COMPLETION_SLOTS].sort());
  });

  it('the PR-opened slot is the reviews module\'s reviewer dispatch', () => {
    expect(PR_OPENED_POLICY).toBe(reviewerDispatchOnOpen);
  });

  // An effect the kernel records with no handler throws on every drain until it goes dead:
  // Slice C's landing effects (merge_call, verify_merge, ...) shipped composed in the tests'
  // own handler set but not here, so a kernel-owned PR could never actually merge.
  it('every workflow effect the kernel can record has a handler in production', async () => {
    const production = withPrFactEffects((await workflowKernel()).handlers); // as seam.ts composes it
    const missing = EFFECT_KINDS.filter(k => typeof production[k] !== 'function');
    expect(missing).toEqual([]);
  });

  // There is no host handler map any more: every family of a shared kind is the package's
  // (conformance: 'handlers: every family of a shared kind reaches its own handler').
  it('the production composition is the package\'s handlers alone, plus core\'s fact-cache projection', async () => {
    const { KERNEL_HANDLED_EFFECTS } = await import('@buildd/workflow-kernel/handlers/index');
    const composed = Object.keys((await workflowKernel()).handlers).sort();
    expect(composed).toEqual([...KERNEL_HANDLED_EFFECTS].sort());
    expect(EFFECT_KINDS.filter(k => !composed.includes(k))).toEqual(['stamp_pr_rows']);
  });

  // The team-notification adapter used to cast the kind unchecked; notify's routing would drop an unknown one silently.
  it('the kernel\'s team notifications refuse an alert kind notify does not know', async () => {
    const team = workflowKernelHooks().notify.team;
    await expect(team({ workspaceId: 'w', deliveryId: 'd', kind: 'needs_attention', title: 't' })).rejects.toThrow('unknown team alert kind: needs_attention');
  });

  // The seam's legacy hand-off injects its db handle and repo lookup; the hand-off port used to ignore both.
  it('the hand-off port runs on the db handle and repo lookup the caller injected', async () => {
    const statements: unknown[] = [];
    const looked: string[] = [];
    const handOff = workflowKernelHooks({
      exec: async (q) => { statements.push(q); return { rows: [{ id: 'o1' }] }; },
      repoFor: async (ws) => { looked.push(ws); return null; },
    }).handOff;
    const d = { id: 'd1', workspaceId: 'w1', ownerTaskId: 'o1', repoFullName: 'acme/widgets', prNumber: 3 } as never;
    expect(await handOff.claim(d)).toBe(true);
    await handOff.unclaim(d);
    expect(statements.length).toBe(2);
    await expect(handOff.firstReview({ d, headSha: 'H1', baseRef: 'dev', policyEvidence: null })).rejects.toThrow('no GitHub installation for the workspace');
    expect(looked).toEqual(['w1']);
  });

  it('the activity render is loaded on its first render, not with the composition root', () => {
    const src = readFileSync(join(import.meta.dir, 'modules.ts'), 'utf8');
    expect(src).not.toMatch(/^import [^;]*from '@\/lib\/workflow\/pr-activity-effects'/m);
    expect(src).toContain("await import('@/lib/workflow/pr-activity-effects')");
  });

  it('labels are unique, so a page names exactly one step', () => {
    const labels = SUBSCRIBERS.map(s => s.label);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('every subscriber file is module code, not core: core only emits', () => {
    const src = readFileSync(join(import.meta.dir, 'modules.ts'), 'utf8');
    const files = [...src.matchAll(/^import \{[^}]*\} from '@\/(lib\/[^']+)'/gm)].map(m => `apps/web/src/${m[1]}.ts`);
    expect(files.length).toBeGreaterThanOrEqual(4);
    for (const f of files) expect(moduleOf(f), f).not.toBe('core');
  });
});

it('wires claim learning through the core-owned extension slot', async () => {
  const [{ CLAIM_LEARNING_HOOKS }, { claimAreaClass }, { CLAIM_HOLD_DECISION }] = await Promise.all([
    import('./modules'), import('@buildd/core/orchestration-claim-learning-evidence'), import('@buildd/core/orchestration-claim-decision'),
  ]);
  expect(CLAIM_LEARNING_HOOKS.areaClass).toBe(claimAreaClass);
  expect(CLAIM_LEARNING_HOOKS.fingerprint).toBe(CLAIM_HOLD_DECISION.fingerprint);
  expect(typeof CLAIM_LEARNING_HOOKS.loadPolicy).toBe('function');
  expect(typeof CLAIM_LEARNING_HOOKS.record).toBe('function');
});

it('claim learning markers follow a prompt change after the composition root loaded', async () => {
  const [{ CLAIM_LEARNING_HOOKS }, { CLAIM_HOLD_DECISION, CLAIM_HOLD_QUESTIONS }, { withPromptOverlay }] = await Promise.all([
    import('./modules'), import('@buildd/core/orchestration-claim-decision'), import('@buildd/core/prompt-overlay'),
  ]);
  const original = CLAIM_LEARNING_HOOKS.fingerprint;
  const body = JSON.stringify({ ...CLAIM_HOLD_QUESTIONS, action: {
    ...CLAIM_HOLD_QUESTIONS.action, instructions: `${CLAIM_HOLD_QUESTIONS.action.instructions}\nConsider the current evidence carefully.`,
  } });
  await withPromptOverlay([{ id: CLAIM_HOLD_DECISION.id, version: 2, body, contentHash: 'test-prompt-content' }], async () => {
    expect(CLAIM_LEARNING_HOOKS.fingerprint).not.toBe(original);
    expect(CLAIM_LEARNING_HOOKS.fingerprint).toBe(CLAIM_HOLD_DECISION.fingerprint);
  });
  expect(CLAIM_LEARNING_HOOKS.fingerprint).toBe(original);
});
