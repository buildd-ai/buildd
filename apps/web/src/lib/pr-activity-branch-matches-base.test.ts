import { describe, it, expect } from 'bun:test';
import {
  BRANCH_MATCHES_BASE_MARKER,
  branchMatchesBase,
  lastPushedHeadFromActivity,
  parseBranchMatchesBaseAlert,
  renderBranchMatchesBaseAlert,
  restoreCommands,
  surfaceBranchMatchesBase,
  type BranchMatchesBaseDeps,
  type BranchMatchesBaseInput,
} from './pr-activity-branch-matches-base';
import { renderPrActivityComment, type PrActivityEntry } from './pr-activity-comment';

const BASE = 'b'.repeat(40);
const GOOD = 'a1b2c3d'.padEnd(40, '0');
const OLDER = 'c0ffee1'.padEnd(40, '1');

function input(over: Partial<BranchMatchesBaseInput> = {}): BranchMatchesBaseInput {
  return {
    repoFullName: 'acme/widgets',
    prNumber: 12,
    branch: 'buildd/abcd1234-feature',
    headSha: BASE,
    baseSha: BASE,
    baseRef: 'dev',
    commits: 0,
    before: null,
    closed: false,
    workspaceId: 'ws-1',
    ownerTaskId: 'owner-task',
    ...over,
  };
}

function pushed(sha: string): PrActivityEntry {
  return { kind: 'changes_pushed', sha: sha.slice(0, 7), url: `https://github.com/acme/widgets/pull/12/commits/${sha}`, at: '2026-01-01T00:00:00.000Z' };
}

function fakeDeps(over: Partial<BranchMatchesBaseDeps> & { comments?: Array<{ id: number; body: string }> } = {}) {
  const calls = {
    posted: [] as string[],
    patched: [] as Array<{ id: number; body: string }>,
    activity: [] as PrActivityEntry[],
    cancelled: 0,
  };
  const deps: BranchMatchesBaseDeps = {
    listComments: async () => over.comments ?? [],
    postComment: async (body) => { calls.posted.push(body); },
    patchComment: async (id, body) => { calls.patched.push({ id, body }); },
    appendActivity: async (entry) => { calls.activity.push(entry); },
    compareAheadBy: async () => null,
    kernelHeadSha: async () => null,
    isKernelOwned: async () => false,
    cancelUnstartedTasks: async () => { calls.cancelled++; return ['t1', 't2']; },
    ...over,
  };
  return { deps, calls };
}

describe('branchMatchesBase', () => {
  it('is true when the head is the base commit', () => {
    expect(branchMatchesBase({ headSha: BASE, baseSha: BASE, commits: 3 })).toBe(true);
  });
  it('is true when the PR has no commits ahead of its base', () => {
    expect(branchMatchesBase({ headSha: GOOD, baseSha: BASE, commits: 0 })).toBe(true);
  });
  it('is false for a PR with commits', () => {
    expect(branchMatchesBase({ headSha: GOOD, baseSha: BASE, commits: 2 })).toBe(false);
  });
  it('is unknown when the payload does not say', () => {
    expect(branchMatchesBase({ headSha: GOOD, baseSha: BASE, commits: undefined })).toBeNull();
  });
});

describe('lastPushedHeadFromActivity', () => {
  it('returns the newest logged head that is neither the current head nor the base, full sha from the commit link', () => {
    const entries = [pushed(OLDER), pushed(GOOD), pushed(BASE)];
    expect(lastPushedHeadFromActivity(entries, { headSha: BASE, baseSha: BASE })).toBe(GOOD);
  });
  it('returns null when nothing but the current head was logged', () => {
    expect(lastPushedHeadFromActivity([pushed(BASE)], { headSha: BASE, baseSha: BASE })).toBeNull();
  });
  it('falls back to the short sha when the link carries none', () => {
    expect(lastPushedHeadFromActivity([{ kind: 'changes_pushed', sha: 'a1b2c3d' }], { headSha: BASE, baseSha: BASE })).toBe('a1b2c3d');
  });
});

describe('restoreCommands / render / parse', () => {
  it('names the exact push and reopen', () => {
    const cmds = restoreCommands({ sha: GOOD, branch: 'buildd/abcd1234-feature', prNumber: 12 });
    expect(cmds).toContain(`git push origin ${GOOD}:refs/heads/buildd/abcd1234-feature`);
    expect(cmds).toContain('gh pr reopen 12');
  });

  it('round-trips the recorded good head through the marker', () => {
    const body = renderBranchMatchesBaseAlert({ ...input({ closed: true }), goodSha: GOOD, cancelledTaskIds: ['t1'], kernelOwned: false });
    expect(body).toContain(BRANCH_MATCHES_BASE_MARKER);
    expect(body).toContain('Branch now matches its base');
    expect(body).toContain('PR closed by GitHub');
    expect(body).toContain(`last good head \`${GOOD.slice(0, 7)}\``);
    expect(parseBranchMatchesBaseAlert(body)).toEqual({ sha: GOOD });
  });

  it('says plainly when no good head is known', () => {
    const body = renderBranchMatchesBaseAlert({ ...input(), goodSha: null, cancelledTaskIds: [], kernelOwned: false });
    expect(body).toContain('no earlier head');
    expect(body).not.toContain('git push origin');
  });
});

describe('surfaceBranchMatchesBase', () => {
  it('does nothing when the branch still differs from its base', async () => {
    const { deps, calls } = fakeDeps();
    const r = await surfaceBranchMatchesBase(input({ headSha: GOOD, commits: 3 }), deps);
    expect(r.outcome).toBe('no_match');
    expect(calls.posted).toHaveLength(0);
    expect(calls.activity).toHaveLength(0);
    expect(calls.cancelled).toBe(0);
  });

  it('asks GitHub when the payload does not carry a commit count', async () => {
    const { deps, calls } = fakeDeps({ compareAheadBy: async () => 0 });
    const r = await surfaceBranchMatchesBase(input({ headSha: GOOD.replace('a', 'e'), commits: undefined, before: GOOD }), deps);
    expect(r.outcome).toBe('alerted');
    expect(calls.posted).toHaveLength(1);
  });

  it('on a synchronize to the base: uses the push\'s before sha, alerts, logs an activity line and cancels pending fix/review tasks', async () => {
    const { deps, calls } = fakeDeps();
    const r = await surfaceBranchMatchesBase(input({ before: GOOD }), deps);
    expect(r).toMatchObject({ outcome: 'alerted', goodSha: GOOD, cancelledTaskIds: ['t1', 't2'] });
    expect(calls.posted).toHaveLength(1);
    expect(calls.posted[0]).toContain(`git push origin ${GOOD}:refs/heads/buildd/abcd1234-feature`);
    expect(calls.posted[0]).toContain('Cancelled 2 queued');
    expect(calls.activity).toHaveLength(1);
    expect(calls.activity[0].kind).toBe('branch_matches_base');
    expect(calls.activity[0].detail).toContain(GOOD.slice(0, 7));
    expect(calls.cancelled).toBe(1);
  });

  it('on the close that follows: reuses the head the earlier alert recorded and edits that comment in place', async () => {
    const earlier = renderBranchMatchesBaseAlert({ ...input(), goodSha: GOOD, cancelledTaskIds: [], kernelOwned: false });
    const { deps, calls } = fakeDeps({ comments: [{ id: 77, body: earlier }] });
    const r = await surfaceBranchMatchesBase(input({ closed: true }), deps);
    expect(r.goodSha).toBe(GOOD);
    expect(calls.posted).toHaveLength(0);
    expect(calls.patched).toHaveLength(1);
    expect(calls.patched[0].id).toBe(77);
    expect(calls.patched[0].body).toContain('PR closed by GitHub');
    expect(calls.activity[0].detail).toContain('PR closed by GitHub');
  });

  it('on a close with no earlier alert: finds the last good head in the activity log buildd kept', async () => {
    const sticky = renderPrActivityComment([pushed(OLDER), pushed(GOOD), pushed(BASE)]);
    const { deps, calls } = fakeDeps({ comments: [{ id: 5, body: sticky }] });
    const r = await surfaceBranchMatchesBase(input({ closed: true }), deps);
    expect(r.goodSha).toBe(GOOD);
    expect(calls.posted[0]).toContain(`git push origin ${GOOD}:refs/heads/`);
  });

  it('falls back to the head the workflow kernel recorded for the PR', async () => {
    const { deps } = fakeDeps({ kernelHeadSha: async () => GOOD });
    const r = await surfaceBranchMatchesBase(input({ closed: true }), deps);
    expect(r.goodSha).toBe(GOOD);
  });

  it('ignores a before sha that is the base itself or the all-zero sha', async () => {
    const { deps } = fakeDeps();
    expect((await surfaceBranchMatchesBase(input({ before: BASE }), deps)).goodSha).toBeNull();
    expect((await surfaceBranchMatchesBase(input({ before: '0'.repeat(40) }), deps)).goodSha).toBeNull();
  });

  it('leaves a kernel-owned PR\'s queued work to the kernel', async () => {
    const { deps, calls } = fakeDeps({ isKernelOwned: async () => true });
    const r = await surfaceBranchMatchesBase(input({ before: GOOD }), deps);
    expect(r.cancelledTaskIds).toEqual([]);
    expect(calls.cancelled).toBe(0);
    expect(calls.posted[0]).toContain('workflow');
  });

  it('never force-pushes: the only writes are comments, the activity line and task cancels', async () => {
    const { deps, calls } = fakeDeps();
    await surfaceBranchMatchesBase(input({ before: GOOD }), deps);
    expect(Object.keys(deps).sort()).toEqual([
      'appendActivity', 'cancelUnstartedTasks', 'compareAheadBy', 'isKernelOwned', 'kernelHeadSha',
      'listComments', 'patchComment', 'postComment',
    ]);
    expect(calls.posted).toHaveLength(1);
  });

  it('is idempotent: an unchanged alert is not rewritten', async () => {
    const body = renderBranchMatchesBaseAlert({ ...input(), goodSha: GOOD, cancelledTaskIds: [], kernelOwned: false });
    const { deps, calls } = fakeDeps({ comments: [{ id: 9, body }], cancelUnstartedTasks: async () => [] });
    await surfaceBranchMatchesBase(input({ before: GOOD }), deps);
    expect(calls.patched).toHaveLength(0);
    expect(calls.posted).toHaveLength(0);
  });

  it('never throws: a failing GitHub call degrades to an error outcome', async () => {
    const { deps } = fakeDeps({ listComments: async () => { throw new Error('boom'); } });
    const r = await surfaceBranchMatchesBase(input({ before: GOOD }), deps);
    expect(r.outcome).toBe('error');
  });
});

describe('activity row', () => {
  it('renders the branch_matches_base kind as needing a human', () => {
    const body = renderPrActivityComment([{ kind: 'branch_matches_base', detail: 'PR closed by GitHub · last good head `a1b2c3d`' }]);
    expect(body).toContain('⚑ **Branch now matches its base**');
    expect(body).toContain('last good head `a1b2c3d`');
  });
});
