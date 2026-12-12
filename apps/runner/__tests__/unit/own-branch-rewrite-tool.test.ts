import { describe, it, expect } from 'bun:test';
import {
  resolveOwnBranchBinding,
  runOwnBranchRewrite,
  ownBranchRewritePromptSection,
  createOwnBranchRewriteServer,
  OWN_BRANCH_TOOL_ID,
} from '../../src/own-branch-rewrite-tool';

const repairContext = (over: Record<string, unknown> = {}) => ({
  resumeBranch: 'buildd/pr-head',
  repairTarget: { prNumber: 42, headRef: 'buildd/pr-head', headSha: 'f'.repeat(40), baseRef: 'dev' },
  ...over,
});

describe('resolveOwnBranchBinding', () => {
  it('binds a fix run to the PR head it has checked out and the PR base', () => {
    const b = resolveOwnBranchBinding({ worktreePath: '/w', branch: 'buildd/pr-head', context: repairContext(), defaultBranch: 'dev', remoteHeadAtStart: 'a'.repeat(40) });
    expect(b).toEqual({ cwd: '/w', ownBranch: 'buildd/pr-head', baseBranch: 'dev', defaultBranch: 'dev', prNumber: 42, startHeadSha: 'a'.repeat(40) });
  });

  it('falls back to the head the attempt was filed against', () => {
    const b = resolveOwnBranchBinding({ worktreePath: '/w', branch: 'buildd/pr-head', context: repairContext(), remoteHeadAtStart: null });
    expect(b?.startHeadSha).toBe('f'.repeat(40));
  });

  it('is absent for a run with no PR of its own', () => {
    expect(resolveOwnBranchBinding({ worktreePath: '/w', branch: 'buildd/x', context: {}, remoteHeadAtStart: null })).toBeNull();
  });

  it('is absent when the checked-out branch is not the PR head', () => {
    expect(resolveOwnBranchBinding({ worktreePath: '/w', branch: 'buildd/other', context: repairContext(), remoteHeadAtStart: null })).toBeNull();
  });

  it('is absent when the PR head is its own base', () => {
    const ctx = repairContext({ repairTarget: { prNumber: 1, headRef: 'buildd/pr-head', headSha: null, baseRef: 'buildd/pr-head' } });
    expect(resolveOwnBranchBinding({ worktreePath: '/w', branch: 'buildd/pr-head', context: ctx, remoteHeadAtStart: null })).toBeNull();
  });
});

describe('runOwnBranchRewrite', () => {
  const binding = () => ({ cwd: '/w', ownBranch: 'b', baseBranch: 'dev', defaultBranch: 'dev', prNumber: 1, startHeadSha: 's1' });

  it('passes the runner-bound branch and lease, never one the agent picks', async () => {
    let seen: any;
    await runOwnBranchRewrite(binding(), { dropCommits: ['abcd'], branch: 'other' }, async (input) => {
      seen = input;
      return { ok: false, reason: 'not_own_branch', message: 'x' };
    });
    expect(seen).toMatchObject({ ownBranch: 'b', baseBranch: 'dev', startHeadSha: 's1', dropCommits: ['abcd'], requestedBranch: 'other' });
  });

  it('moves the lease to the pushed head after a successful rewrite', async () => {
    const b = binding();
    await runOwnBranchRewrite(b, {}, async () => ({
      ok: true, branch: 'b', base: 'dev', leaseSha: 's1', previousHead: 's1', newHead: 's2', backupRef: 'r', dropped: [], commitCount: 1,
    }));
    expect(b.startHeadSha).toBe('s2');
  });
});

describe('prompt and server', () => {
  const b = { cwd: '/w', ownBranch: 'buildd/pr-head', baseBranch: 'dev', defaultBranch: 'dev', prNumber: 42, startHeadSha: 's' };

  it('points the fix run at the tool and away from salvaging or a manual force push', () => {
    const s = ownBranchRewritePromptSection(b);
    expect(s).toContain(OWN_BRANCH_TOOL_ID);
    expect(s).toContain('dropCommits');
    expect(s).toContain('Do not run `git push --force` yourself');
    expect(s).toContain('salvage');
  });

  it('builds an in-process MCP server', async () => {
    const server = await createOwnBranchRewriteServer(b) as { type: string; name: string };
    expect(server.type).toBe('sdk');
    expect(server.name).toBe('buildd_branch');
  });
});
