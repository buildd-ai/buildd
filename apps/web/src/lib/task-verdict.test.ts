import { describe, expect, it } from 'bun:test';
import {
  applyVerdictDecision,
  deriveTaskVerdict,
  latestChecks,
  parseStoredVerdictDecision,
  type StoredVerdictDecision,
  type VerdictCheck,
  type VerdictInput,
  verdictLinksPr,
  verdictRepeatsOpenQuestion,
} from './task-verdict';

const PR = { url: 'https://github.com/acme/app/pull/12', number: 12, lifecycle: 'ci_failed', merged: false };

const input = (over: Partial<VerdictInput> = {}): VerdictInput => ({
  taskStatus: 'completed',
  live: null,
  openQuestion: false,
  pr: PR,
  checks: [
    { name: 'PR body lint', state: 'failed', url: 'https://github.com/acme/app/runs/1', line: 'Body contains a full UUID' },
    { name: 'build', state: 'passed', url: null },
  ],
  openAttempt: null,
  summary: 'All checks pass. Tier-2 green.',
  summarySource: 'agent',
  mismatch: [{ kind: 'success_with_red_check', detail: 'Reported success while a check was failing: PR body lint.' }],
  ...over,
});

const decision = (over: Partial<StoredVerdictDecision> = {}): StoredVerdictDecision => ({
  v: 'tv1', fingerprint: 'f', state: 'blocked', causeKey: 'blocked:check:PR body lint', at: '', model: 'm',
  wording: null, mismatchDiagnosis: null, traceClasses: {}, decisionIds: [], fallback: false, ...over,
});

describe('deriveTaskVerdict', () => {
  it('open PR + red check + agent summary "success" → blocked, the cause names the check and its line', () => {
    const v = deriveTaskVerdict(input())!;
    expect(v.state).toBe('blocked');
    expect(v.headline).toBe('PR blocked · 1 check failing: PR body lint');
    // The check and its first error line ride on the inline check row, not repeated in the cause.
    expect(v.failingChecks[0]).toMatchObject({ name: 'PR body lint', line: 'Body contains a full UUID' });
    expect(v.cause).not.toContain('Body contains a full UUID');
    expect(v.cause).toContain('The agent reported success; the check says otherwise.');
    expect(v.headline).not.toContain('Tier-2');
    expect(v.actions[0]).toMatchObject({ label: 'View failing check', href: 'https://github.com/acme/app/runs/1' });
    expect(v.failingChecks.map(c => c.name)).toEqual(['PR body lint']);
  });

  it('merged → shipped, whatever an earlier check said', () => {
    const v = deriveTaskVerdict(input({ pr: { ...PR, lifecycle: 'merged', merged: true } }))!;
    expect(v.state).toBe('shipped');
    expect(v.headline).toBe('Merged · PR #12');
  });

  // Surface audit (task 3c538a39): a merged PR was stated three times. The
  // status row is the one place that names it, so it also carries the time.
  // Surface audit ff33de4d (phone-task-merged): the run, its fixes and its review rounds.
  it('merged → the status row says how long it ran, its fixes and its review rounds', () => {
    const v = deriveTaskVerdict(input({ pr: { ...PR, lifecycle: 'merged', merged: true }, mergedRun: { took: '1h 03m', fixes: 2, reviewRounds: 2 } }))!;
    expect(v.headline).toBe('Merged · PR #12');
    expect(v.cause).toBe('Ran 1h 03m · 2 fixes · 2 review rounds');
    expect(deriveTaskVerdict(input({ pr: { ...PR, lifecycle: 'merged', merged: true }, mergedRun: { took: '9m', fixes: 1, reviewRounds: 1 } }))!.cause).toBe('Ran 9m · 1 fix · 1 review round');
    expect(deriveTaskVerdict(input({ pr: { ...PR, lifecycle: 'merged', merged: true }, mergedRun: { took: null, fixes: 0, reviewRounds: 0 } }))!.cause).toBeNull();
    expect(verdictLinksPr(v, PR.url)).toBe(true);
    expect(verdictLinksPr(v, 'https://github.com/acme/app/pull/13')).toBe(false);
    expect(verdictLinksPr(null, PR.url)).toBe(false);
  });

  it('a retry dispatched while CI is still red is still blocked, never "handled"', () => {
    const v = deriveTaskVerdict(input({ openAttempt: { taskId: 't2', iteration: 1, maxIterations: 3, claimed: true } }))!;
    expect(v.state).toBe('blocked');
    expect(v.cause).toContain('Fix 1 of 3 is running; this stays blocked until the check is green.');
    expect(`${v.headline} ${v.cause}`).not.toMatch(/handled/i);
    expect(v.actions.map(a => a.label)).toEqual(['View failing check', 'View fix 1 of 3', 'Open PR #12']);
  });

  it('a green suite outranks red names from an older snapshot', () => {
    const v = deriveTaskVerdict(input({ pr: { ...PR, lifecycle: 'ci_green' }, mismatch: [] }))!;
    expect(v.state).toBe('needs_you');
    expect(v.headline).toBe('Ready to merge · PR #12');
  });

  // Living Spec fa62b865 R-52 / AC-61 (#5714): green CI never says "Ready to merge" over a delivery that is not approved.
  it('an escalated delivery with green CI states the delivery, never Ready to merge', () => {
    const v = deriveTaskVerdict(input({
      pr: { ...PR, lifecycle: 'ci_green' }, mismatch: [],
      deliveryOwner: 'human', deliveryHeadline: 'Merge conflict', deliveryReady: false,
    }))!;
    expect(v.state).toBe('needs_you');
    expect(v.headline).toBe('Merge conflict · PR #12');
    expect(v.headline).not.toContain('Ready to merge');
  });
  it('an approved delivery with green CI still reads Ready to merge', () => {
    const v = deriveTaskVerdict(input({ pr: { ...PR, lifecycle: 'ci_green' }, mismatch: [], deliveryOwner: 'human', deliveryHeadline: 'Ready to merge', deliveryReady: true }))!;
    expect(v.headline).toBe('Ready to merge · PR #12');
  });

  it('red lifecycle without any named check still blocks', () => {
    const v = deriveTaskVerdict(input({ checks: null }))!;
    expect(v.state).toBe('blocked');
    expect(v.headline).toBe('PR blocked · checks failing');
  });

  it('a live worker is in progress; a waiting one needs you', () => {
    expect(deriveTaskVerdict(input({ taskStatus: 'in_progress', live: { status: 'running', waitingForInput: false } }))!.state).toBe('in_progress');
    expect(deriveTaskVerdict(input({ taskStatus: 'in_progress', live: { status: 'waiting_input', waitingForInput: true } }))!.state).toBe('needs_you');
  });

  it('a failed task is failed with its first error line', () => {
    const v = deriveTaskVerdict(input({ taskStatus: 'failed', pr: null, failureLine: '\nerror: tests failed\nmore' }))!;
    expect(v).toMatchObject({ state: 'failed', headline: 'Failed', cause: 'error: tests failed' });
  });

  it('a fallback summary is never the headline', () => {
    const v = deriveTaskVerdict(input({ pr: null, summary: 'I will now look at the files', summarySource: 'fallback', mismatch: [] }))!;
    expect(v).toMatchObject({ state: 'done', headline: 'Done' });
  });

  it('a pending task with nothing to judge has no verdict', () => {
    expect(deriveTaskVerdict(input({ taskStatus: 'pending', pr: null, mismatch: [] }))).toBeNull();
  });

  it('a runner that refused the task at preflight is a block on the runner, not a failure, with no retry', () => {
    const v = deriveTaskVerdict(input({
      taskStatus: 'failed',
      pr: null,
      failureLine: 'Not started: The task needs protected isolation and this runner has no confinement for Claude: sandbox disabled by the runner operator (BUILDD_DISABLE_SANDBOX=1). Unset BUILDD_DISABLE_SANDBOX and restart the runner.',
    }))!;
    expect(v.state).toBe('blocked');
    expect(v.causeKey).toBe('blocked:isolation');
    expect(v.cause).toContain('needs protected isolation');
    expect(v.actions.map(a => a.label.toLowerCase()).join(' ')).not.toContain('retry');
  });

  it('an ordinary failure that merely starts with Not started stays a failure', () => {
    const v = deriveTaskVerdict(input({ taskStatus: 'failed', pr: null, failureLine: 'Not started: worktree setup failed' }))!;
    expect(v.state).toBe('failed');
  });

  it('a closed PR is failed', () => {
    expect(deriveTaskVerdict(input({ pr: { ...PR, lifecycle: 'closed' } }))!.state).toBe('failed');
  });

  it('a closed PR the supersession record says merged in another PR is shipped there, never failed', () => {
    const v = deriveTaskVerdict(input({
      pr: { ...PR, lifecycle: 'closed', supersededBy: { prNumber: 5408, url: 'https://github.com/acme/app/pull/5408' } },
    }))!;
    expect(v).toMatchObject({ state: 'shipped', headline: 'Merged in #5408', causeKey: 'shipped:superseded' });
    expect(v.actions).toEqual([{ label: 'View PR #5408', href: 'https://github.com/acme/app/pull/5408', tone: 'quiet', external: true }]);
    expect(`${v.headline} ${v.cause ?? ''}`).not.toMatch(/closed without merging|Failed/i);
  });
});

describe('applyVerdictDecision', () => {
  it('a PR-description diagnosis offers the description fix first', () => {
    const v = applyVerdictDecision(deriveTaskVerdict(input())!, decision({ wording: 'fix_pr_metadata' }));
    expect(v.wordedBy).toBe('model');
    expect(v.state).toBe('blocked');
    expect(v.actions[0]).toMatchObject({ label: 'Fix PR description', href: PR.url });
    expect(v.actions.length).toBeLessThanOrEqual(3);
  });

  it('a decision made for another state or cause is ignored (rules wording stands)', () => {
    const rules = deriveTaskVerdict(input())!;
    expect(applyVerdictDecision(rules, decision({ wording: 'fix_pr_metadata', causeKey: 'blocked:check:build' }))).toBe(rules);
    expect(applyVerdictDecision(rules, decision({ state: 'shipped', wording: 'rerun_checks' }))).toBe(rules);
  });

  it('never changes the state, only wording and actions', () => {
    const v = applyVerdictDecision(deriveTaskVerdict(input())!, decision({ wording: 'rerun_checks', mismatchDiagnosis: 'flaky_ci' }));
    expect(v.state).toBe('blocked');
    expect(v.cause).toContain('a re-run may clear it');
  });
});

describe('latestChecks / parseStoredVerdictDecision', () => {
  it('the newest snapshot that names a check wins', () => {
    expect(latestChecks([
      { at: 1, checks: [{ name: 'old', state: 'failed', url: null }] },
      { at: 3, checks: [] },
      { at: 2, checks: [{ name: 'new', state: 'failed', url: null }] },
    ])!.map(c => c.name)).toEqual(['new']);
    expect(latestChecks([])).toBeNull();
  });

  it('rejects a malformed stored record', () => {
    expect(parseStoredVerdictDecision(null)).toBeNull();
    expect(parseStoredVerdictDecision({ state: 'blocked' })).toBeNull();
    expect(parseStoredVerdictDecision(decision())!.causeKey).toBe('blocked:check:PR body lint');
  });
});

describe('a review run judges its own outcome (docs/specs/task-page.md AC-1)', () => {
  const review = (verdict: 'approve' | 'request-changes' | 'escalate' | null, over: Partial<VerdictInput> = {}) =>
    deriveTaskVerdict(input({ review: { verdict }, mismatch: [], checks: null, summary: null, ...over }))!;

  it('an approving reviewer reads Review approved, never Done or Shipped', () => {
    const v = review('approve');
    expect(v).toMatchObject({ state: 'done', label: 'Review approved', headline: 'Review approved', actions: [] });
  });

  it("the parent's PR, merged or red, is not the reviewer's outcome", () => {
    expect(review('approve', { pr: { ...PR, merged: true, lifecycle: 'merged' } }).label).toBe('Review approved');
    expect(review('request-changes').label).toBe('Changes requested');
    expect(review('request-changes').labelTone).toBe('warning');
    expect(review('escalate').label).toBe('Escalated to a person');
  });

  it('a review with no verdict says so; a failed or running review stays failed or running', () => {
    expect(review(null).label).toBe('Review finished without a verdict');
    expect(review('approve', { taskStatus: 'failed' }).state).toBe('failed');
    expect(review(null, { taskStatus: 'in_progress', live: { status: 'running', waitingForInput: false } }).headline).toBe('In progress');
  });
});

describe('the platform is acting on the PR (docs/specs/task-page.md, State mapping)', () => {
  it('a green PR whose branch is being updated is in progress, not ready to merge', () => {
    const v = deriveTaskVerdict(input({ pr: { ...PR, lifecycle: 'ci_green' }, checks: [], mismatch: [], deliveryActivity: 'Updating branch' }))!;
    expect(v).toMatchObject({ state: 'in_progress', headline: 'Updating branch' });
    expect(v.actions.some(a => a.tone === 'primary')).toBe(false);
  });
  it('red CI still outranks it', () => {
    expect(deriveTaskVerdict(input({ deliveryActivity: 'Updating branch' }))!.state).toBe('blocked');
  });
});

// U1 audit (task 01e6293b): a running task said "In progress · Working · PR #N
// open" and then "Now · Working…" right under it. The Now strip says what the
// agent is doing; the outcome row adds only the PR.
describe('a live run says its status once', () => {
  const running = { status: 'running', waitingForInput: false } as const;
  it('without a PR the outcome row is the label alone', () => {
    const v = deriveTaskVerdict(input({ taskStatus: 'in_progress', live: running, pr: null }))!;
    expect(v.headline).toBe('In progress');
    expect(v.headline).not.toMatch(/working/i);
  });
  it('with a PR it names the PR, not the work', () => {
    const v = deriveTaskVerdict(input({ taskStatus: 'in_progress', live: running, pr: { ...PR, lifecycle: 'pr_open' } }))!;
    expect(v.headline).toBe('PR #12 open');
  });
});

// Regression (owner report): the task page drew "Waiting on your answer. The
// agent asked a question and is paused until it is answered. [Answer]" right
// above the question card it pointed at. The card is the flow; the banner
// only explained it.
describe('verdictRepeatsOpenQuestion', () => {
  const asking = deriveTaskVerdict(input({ taskStatus: 'in_progress', live: { status: 'waiting_input', waitingForInput: true } }))!;

  it('the question verdict stands down while the question card is on the page', () => {
    expect(asking.causeKey).toBe('needs_you:question');
    expect(verdictRepeatsOpenQuestion(asking, { questionOnPage: true })).toBe(true);
  });

  it('it stays when the page shows no question card', () => {
    expect(verdictRepeatsOpenQuestion(asking, { questionOnPage: false })).toBe(false);
  });

  it('any other verdict stays', () => {
    const live = deriveTaskVerdict(input({ taskStatus: 'in_progress', live: { status: 'running', waitingForInput: false } }))!;
    expect(verdictRepeatsOpenQuestion(live, { questionOnPage: true })).toBe(false);
  });
});

describe('review escalation verdict (PR #4996 shape)', () => {
  const pr = { url: 'https://github.com/acme/widgets/pull/7', number: 7, lifecycle: null, merged: false };
  const base: VerdictInput = { taskStatus: 'completed', live: null, openQuestion: false, pr, checks: null, openAttempt: null };
  const escalation = {
    title: 'Automated fixes exhausted · 2 of 2 used',
    question: 'How should the two unresolved findings be settled?',
    why: 'Automation stopped after three review rounds: both automatic fixes ran and the review still asks for changes. Nothing runs again until someone chooses.',
    unresolved: { open: ['Mutation tests do not cover the new guard'], awaitingVerification: ['Verify against a real Postgres'] },
    primary: { label: 'Request another fix', href: '#task-decision-request_fix' },
  };

  it('names the cause, leads with the question and says why automation stopped instead of "Waiting on you"', () => {
    const v = deriveTaskVerdict({ ...base, escalation })!;
    expect(v.state).toBe('needs_you');
    expect(v.label).toBe('Automated fixes exhausted · 2 of 2 used');
    expect(v.headline).toBe('How should the two unresolved findings be settled?');
    // Copy rule 3: no PR number in the headline.
    expect(v.headline).not.toContain('#7');
    expect(v.cause).toContain('Automation stopped after three review rounds');
    // The decision card right below names the findings; the row does not repeat them.
    expect(v.cause).not.toContain('Mutation tests');
    expect(v.cause).not.toMatch(/waiting on you/i);
  });

  it('AC-48: the primary button names the action and opens the decision on this page, GitHub second', () => {
    const v = deriveTaskVerdict({ ...base, escalation })!;
    expect(v.actions[0]).toMatchObject({ label: 'Request another fix', href: '#task-decision-request_fix', external: false, tone: 'primary' });
    expect(v.actions[1]).toMatchObject({ href: pr.url, tone: 'quiet' });
    expect(v.actions.some((a) => /approve/i.test(a.label))).toBe(false);
  });

  it('without an escalation the generic PR reading is unchanged', () => {
    expect(deriveTaskVerdict({ ...base })!.causeKey).toBe('needs_you:pr_open');
  });
});

describe('completed task with an open PR: who is the next actor', () => {
  const pr = { url: 'https://github.com/acme/widgets/pull/9', number: 9, lifecycle: 'pr_open', merged: false };
  const base: VerdictInput = { taskStatus: 'completed', live: null, openQuestion: false, pr, checks: null, openAttempt: null };
  const checks = (passed: number, pending: number): VerdictCheck[] => [
    ...Array.from({ length: passed }, (_, i): VerdictCheck => ({ name: `p${i}`, state: 'passed', url: null })),
    ...Array.from({ length: pending }, (_, i): VerdictCheck => ({ name: `r${i}`, state: 'pending', url: null })),
  ];

  it('a running check reads as pending, never Waiting on you, even when the policy merges on green', () => {
    const v = deriveTaskVerdict({ ...base, awaitingCi: true, deliveryOwner: 'landing', checks: checks(22, 1) })!;
    expect(v.state).toBe('in_progress');
    expect(v.headline).toBe('Checks running · 22 of 23 passed · PR #9');
    expect(v.cause).toContain('merges by itself');
    expect(v.actions.some(a => a.label === 'Review & merge')).toBe(false);
  });

  it('green and an auto-merging policy reads as merging, not waiting on you', () => {
    const v = deriveTaskVerdict({ ...base, pr: { ...pr, lifecycle: 'ci_green' }, deliveryOwner: 'landing' })!;
    expect(v.state).toBe('in_progress');
    expect(v.headline).toBe('Merging · PR #9');
  });

  it('green and a policy that needs a person is the one that waits on you', () => {
    const v = deriveTaskVerdict({ ...base, pr: { ...pr, lifecycle: 'ci_green' }, deliveryOwner: 'human' })!;
    expect(v.state).toBe('needs_you');
    expect(v.causeKey).toBe('needs_you:merge');
  });

  it('no check has reported yet says so, and is not the same as some running', () => {
    const auto = deriveTaskVerdict({ ...base, deliveryOwner: 'landing' })!;
    expect(auto.state).toBe('in_progress');
    expect(auto.headline).toContain('waiting on checks');
    const person = deriveTaskVerdict({ ...base, deliveryOwner: 'human' })!;
    expect(person.headline).toBe('PR #9 open · no checks reported yet');
  });

  it('green with the reviewer as owner waits for review and never claims a merge', () => {
    const v = deriveTaskVerdict({ ...base, pr: { ...pr, lifecycle: 'ci_green' }, deliveryOwner: 'reviewer' })!;
    expect(v.state).toBe('in_progress');
    expect(v.headline).toBe('Waiting for review · PR #9');
    expect(`${v.headline} ${v.cause}`).not.toMatch(/merg/i);
  });

  it.each(['trunk', 'worker', 'none', null])('green with owner %s is not claimed as merging', (owner) => {
    const v = deriveTaskVerdict({ ...base, pr: { ...pr, lifecycle: 'ci_green' }, deliveryOwner: owner })!;
    expect(v.headline).not.toMatch(/^Merging/);
    expect(v.cause ?? '').not.toContain('without you');
    expect(v.state).toBe(owner === 'trunk' || owner === 'worker' ? 'in_progress' : 'needs_you');
  });

  // e07ee9cf: an approved PR queued in the landing lane read "needs you · no checks reported yet · Review & merge".
  it.each(['trunk', 'worker', 'platform'])('a platform-owned delivery (%s) never reads as needs you or "no checks reported"', (owner) => {
    const v = deriveTaskVerdict({ ...base, deliveryOwner: owner, deliveryHeadline: 'Fixing CI' })!;
    expect(v.state).toBe('in_progress');
    expect(v.headline).toBe('Fixing CI · PR #9');
    expect(v.headline).not.toContain('no checks reported');
    expect(v.actions.some(a => a.label === 'Review & merge')).toBe(false);
  });

  it('a PR queued in the landing lane reads as the delivery says, not waiting on you', () => {
    const v = deriveTaskVerdict({ ...base, deliveryOwner: 'landing', deliveryActivity: 'Approved · queued to land behind PR #5657' })!;
    expect(v).toMatchObject({ state: 'in_progress', headline: 'Approved · queued to land behind PR #5657' });
  });
});

// A review or CI fix that completed with the PR head where it started pushed
// nothing: it is a failed attempt, never the PR's checks or "Done".
describe('a fix attempt that made no change', () => {
  const noChange = { kind: 'fix_head_unchanged' as const, detail: "Reported success, but PR #12's head is still aaaaaaa, the commit this fix started from: it pushed nothing." };

  it('reads as failed with the record as the cause, whatever its PR shows', () => {
    const v = deriveTaskVerdict(input({ pr: { ...PR, lifecycle: 'ci_green' }, checks: [], mismatch: [noChange] }))!;
    expect(v.state).toBe('failed');
    expect(v.headline).toBe('Made no change');
    expect(v.cause).toBe(noChange.detail);
    expect(v.causeKey).toBe('failed:no_change');
  });

  it('a live worker still reads as in progress', () => {
    const v = deriveTaskVerdict(input({ live: { status: 'running', waitingForInput: false }, mismatch: [noChange] }))!;
    expect(v.state).toBe('in_progress');
  });
});
