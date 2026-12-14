import { describe, expect, it } from 'bun:test';
import {
  announceStackedPr,
  detectStackedPrs,
  stackCommitsFrom,
  stackedActivityEntry,
  stackedOnFromHeads,
  stackedRefusalNote,
  stackedReviewerSection,
  sharedThrough,
  type StackCommit,
} from './pr-stacked';

// A branch cut from PR #10's head (a1 → a2), then this PR's own work (b1 → b2).
// base ── a1 ── a2 (#10 head) ── b1 ── b2 (#20 head)
const ghCommit = (sha: string, parents: string[]) => ({ sha, parents: parents.map((p) => ({ sha: p })), commit: { message: sha } });
const RANGE = [ghCommit('a1', ['base0']), ghCommit('a2', ['a1']), ghCommit('b1', ['a2']), ghCommit('b2', ['b1'])];
const commits: StackCommit[] = stackCommitsFrom(RANGE);
const pull = (number: number, sha: string, ref: string, state = 'open') => ({ number, state, head: { sha, ref }, base: { ref: 'dev' } });

describe('sharedThrough', () => {
  it('returns the tip and its ancestors inside the range, oldest first', () => {
    expect(sharedThrough(commits, 'a2')).toEqual(['a1', 'a2']);
    expect(sharedThrough(commits, 'nope')).toEqual([]);
  });
  it('follows both parents of a merge inside the range', () => {
    const merged = stackCommitsFrom([ghCommit('x', ['base0']), ghCommit('y', ['base0']), ghCommit('m', ['x', 'y']), ghCommit('z', ['m'])]);
    expect(sharedThrough(merged, 'm')).toEqual(['x', 'y', 'm']);
  });
});

describe('stackedOnFromHeads (tier 1)', () => {
  const self = { prNumber: 20, headSha: 'b2', headRef: 'feat/b', commits };
  it('finds another open PR whose head is inside this PR\'s range', () => {
    const s = stackedOnFromHeads({ ...self, openPrs: [pull(10, 'a2', 'feat/a'), pull(30, 'zz', 'feat/c')].map((p) => ({ number: p.number, headSha: p.head.sha, headRef: p.head.ref, baseRef: 'dev' })) });
    expect(s).toEqual([{ number: 10, shared: ['a1', 'a2'], via: 'head_in_range' }]);
  });
  it('ignores itself, a duplicate PR from the same branch, and one at the same head', () => {
    const s = stackedOnFromHeads({ ...self, openPrs: [
      { number: 20, headSha: 'b2', headRef: 'feat/b', baseRef: 'dev' },
      { number: 21, headSha: 'b1', headRef: 'feat/b', baseRef: 'dev' },
      { number: 22, headSha: 'b2', headRef: 'other', baseRef: 'dev' },
    ] });
    expect(s).toEqual([]);
  });
});

function fakeApi(routes: Record<string, unknown>) {
  const calls: string[] = [];
  const api = async (_i: number, path: string) => {
    calls.push(path);
    const key = Object.keys(routes).find((k) => path.includes(k));
    if (key === undefined) throw new Error(`unexpected ${path}`);
    return routes[key];
  };
  return { api, calls };
}

const base = { installationId: 1, repoFullName: 'o/r', prNumber: 20, headSha: 'b2', headRef: 'feat/b' };

describe('detectStackedPrs', () => {
  it('tier 1: two calls, exact shared commits', async () => {
    const { api, calls } = fakeApi({ '/pulls/20/commits': RANGE, '/pulls?state=open': [pull(10, 'a2', 'feat/a'), pull(20, 'b2', 'feat/b')] });
    expect(await detectStackedPrs({ ...base, api })).toEqual([{ number: 10, shared: ['a1', 'a2'], via: 'head_in_range' }]);
    expect(calls).toHaveLength(2);
  });

  it('tier 2: the other PR moved on after the cut; its merge base with this head marks the shared commits', async () => {
    const { api, calls } = fakeApi({
      '/pulls/20/commits': RANGE,
      '/pulls?state=open': [pull(10, 'a3', 'feat/a'), pull(20, 'b2', 'feat/b')],
      '/commits/a1/pulls': [pull(20, 'b2', 'feat/b'), pull(10, 'a3', 'feat/a')],
      '/compare/a3...b2': { merge_base_commit: { sha: 'a2' } },
    });
    expect(await detectStackedPrs({ ...base, api })).toEqual([{ number: 10, shared: ['a1', 'a2'], via: 'oldest_commit' }]);
    expect(calls.length).toBeLessThanOrEqual(4);
  });

  it('a branch cut from the base is not stacked, and costs no tier-2 compare', async () => {
    const own = [ghCommit('b1', ['base0']), ghCommit('b2', ['b1'])];
    const { api, calls } = fakeApi({ '/pulls/20/commits': own, '/pulls?state=open': [pull(10, 'a2', 'feat/a')], '/commits/b1/pulls': [pull(20, 'b2', 'feat/b')] });
    expect(await detectStackedPrs({ ...base, api })).toEqual([]);
    expect(calls.some((c) => c.includes('/compare/'))).toBe(false);
  });

  it('uses the caller\'s commits instead of fetching them', async () => {
    const { api, calls } = fakeApi({ '/pulls?state=open': [pull(10, 'a2', 'feat/a')] });
    expect(await detectStackedPrs({ ...base, prNumber: null, commits, api })).toHaveLength(1);
    expect(calls).toHaveLength(1);
  });

  it('fails open on a GitHub error or an unexpected shape', async () => {
    expect(await detectStackedPrs({ ...base, api: async () => { throw new Error('502'); } })).toEqual([]);
    expect(await detectStackedPrs({ ...base, api: async () => ({ message: 'Not Found' }) })).toEqual([]);
  });
});

describe('reviewer section', () => {
  const stacked = [{ number: 10, shared: ['a1aaaaaaaa', 'a2aaaaaaaa'], via: 'head_in_range' as const }];
  it('is empty when not stacked', () => {
    expect(stackedReviewerSection([], 'dev')).toBe('');
  });
  it('names the PR and commits, keeps them out of scope, and gives the remedy', () => {
    const s = stackedReviewerSection(stacked, 'dev');
    expect(s).toContain('#10');
    expect(s).toContain('`a1aaaaa`');
    expect(s).toContain('do not report them as scope creep');
    expect(s).toContain('Rebase onto `dev`');
    expect(s).toContain('wait for #10 to merge');
  });
});

describe('activity entry and refusal note', () => {
  const stacked = [{ number: 10, shared: ['a1', 'a2'], via: 'head_in_range' as const }];
  it('is a stacked_on row naming the PR, with the remedy in its note', () => {
    expect(stackedActivityEntry([], 'dev')).toBeNull();
    const e = stackedActivityEntry(stacked, 'dev')!;
    expect(e.kind).toBe('stacked_on');
    expect(e.detail).toBe('#10');
    expect(e.note).toContain('2 commits of #10');
    expect(e.note).toContain('Rebase onto `dev`');
  });
  it('the refusal note says which foreign commits are another PR\'s', () => {
    expect(stackedRefusalNote(stacked, [{ sha: 'a1' }, { sha: 'a2' }], 'dev')).toContain('All of these belong to open PR #10');
    expect(stackedRefusalNote(stacked, [{ sha: 'a1' }, { sha: 'x' }], 'dev')).toContain('1 of these belong');
    expect(stackedRefusalNote(stacked, [{ sha: 'x' }], 'dev')).toBe('');
  });
});

describe('announceStackedPr', () => {
  it('appends one stacked_on row, replaced in place on later pushes', async () => {
    const { api } = fakeApi({ '/pulls/20/commits': RANGE, '/pulls?state=open': [pull(10, 'a2', 'feat/a')] });
    const appended: Array<{ entry: { kind: string; detail?: string | null }; oncePerKind?: boolean }> = [];
    await announceStackedPr({ ...base, baseRef: 'dev', api, append: async (p) => { appended.push(p); } });
    expect(appended).toHaveLength(1);
    expect(appended[0]!.entry).toMatchObject({ kind: 'stacked_on', detail: '#10' });
    expect(appended[0]!.oncePerKind).toBe(true);
  });
  it('writes nothing for an unstacked PR', async () => {
    const { api } = fakeApi({ '/pulls/20/commits': [ghCommit('b1', ['base0'])], '/pulls?state=open': [], '/commits/b1/pulls': [] });
    let wrote = false;
    await announceStackedPr({ ...base, baseRef: 'dev', api, append: async () => { wrote = true; } });
    expect(wrote).toBe(false);
  });
});
