/**
 * rewriteOwnPrBranch against real git: a bare "origin", a clone checked out on
 * the task's PR branch, and a second clone standing in for anyone else pushing.
 */
import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { execFileSync } from 'child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { rewriteOwnPrBranch, chooseLease, describeRewriteResult, REWRITE_BACKUP_PREFIX } from '../../src/own-branch-rewrite';

const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com',
  GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com',
  GIT_CONFIG_NOSYSTEM: '1', HOME: tmpdir(),
};
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, env: ENV, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commit = (cwd: string, file: string, content: string, msg: string) => {
  writeFileSync(join(cwd, file), content);
  git(cwd, 'add', file);
  git(cwd, 'commit', '-q', '-m', msg);
  return git(cwd, 'rev-parse', 'HEAD');
};

let root: string;
let origin: string;
let work: string;
let other: string;
let c1: string; // the PR's own commit
let unrelated: string; // the commit the reviewer wants gone
let start: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'rewrite-test-'));
  origin = join(root, 'origin.git');
  work = join(root, 'work');
  other = join(root, 'other');
  git(root, 'init', '-q', '--bare', '-b', 'dev', origin);
  git(root, 'clone', '-q', origin, work);
  git(work, 'checkout', '-q', '-b', 'dev');
  commit(work, 'base.txt', 'base\n', 'base');
  git(work, 'push', '-q', 'origin', 'dev');
  git(work, 'checkout', '-q', '-b', 'buildd/fix-thing');
  c1 = commit(work, 'feature.txt', 'feature\n', 'feat: the PR change');
  unrelated = commit(work, 'unrelated.txt', 'unrelated\n', 'chore: unrelated');
  git(work, 'push', '-q', '-u', 'origin', 'buildd/fix-thing');
  start = git(work, 'rev-parse', 'HEAD');
  // dev moves on after the PR was opened.
  git(root, 'clone', '-q', origin, other);
  git(other, 'checkout', '-q', 'dev');
  commit(other, 'dev2.txt', 'dev2\n', 'dev moves');
  git(other, 'push', '-q', 'origin', 'dev');
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

const run = (over: Partial<Parameters<typeof rewriteOwnPrBranch>[0]> = {}) =>
  rewriteOwnPrBranch({ cwd: work, ownBranch: 'buildd/fix-thing', baseBranch: 'dev', defaultBranch: 'dev', startHeadSha: start, env: ENV, ...over });

const remoteHead = () => git(origin, 'rev-parse', 'refs/heads/buildd/fix-thing');
const remoteFiles = () => git(origin, 'ls-tree', '--name-only', 'refs/heads/buildd/fix-thing').split('\n').sort();

describe('rewriteOwnPrBranch', () => {
  it('drops a named commit, rebases onto the base and force-pushes under a lease on the start head', async () => {
    const r = await run({ dropCommits: [unrelated.slice(0, 10)] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.leaseSha).toBe(start);
    expect(r.dropped).toEqual([unrelated]);
    expect(remoteHead()).toBe(r.newHead);
    expect(remoteFiles()).toEqual(['base.txt', 'dev2.txt', 'feature.txt']);
    expect(git(work, 'rev-list', '--count', 'origin/dev..HEAD')).toBe('1');
    expect(git(work, 'rev-parse', `${REWRITE_BACKUP_PREFIX}buildd/fix-thing`)).toBe(start);
    expect(describeRewriteResult(r)).toContain('Dropped:');
  });

  it('rebases without dropping anything', async () => {
    const r = await run();
    expect(r.ok).toBe(true);
    expect(remoteFiles()).toEqual(['base.txt', 'dev2.txt', 'feature.txt', 'unrelated.txt']);
  });

  it('refuses a branch other than its own', async () => {
    const r = await run({ requestedBranch: 'someone-else/branch' });
    expect(r).toMatchObject({ ok: false, reason: 'not_own_branch' });
    expect(remoteHead()).toBe(start);
  });

  it('refuses to rewrite the base or default branch', async () => {
    git(work, 'checkout', '-q', 'dev');
    expect(await run({ ownBranch: 'dev' })).toMatchObject({ ok: false, reason: 'protected_branch' });
    expect(await run({ ownBranch: 'main', baseBranch: 'dev' })).toMatchObject({ ok: false, reason: 'protected_branch' });
  });

  it('refuses when the branch was not on the remote at start', async () => {
    expect(await run({ startHeadSha: null })).toMatchObject({ ok: false, reason: 'no_start_head' });
  });

  it('refuses a commit that is not one of the branch\'s own', async () => {
    const devSha = git(work, 'rev-parse', 'origin/dev');
    const r = await run({ dropCommits: [devSha] });
    expect(r).toMatchObject({ ok: false, reason: 'commit_not_on_branch' });
    expect(remoteHead()).toBe(start);
  });

  it('refuses a result with no diff against the base and leaves branch and remote unchanged', async () => {
    const r = await run({ dropCommits: [c1, unrelated] });
    expect(r).toMatchObject({ ok: false, reason: 'empty_result' });
    expect(remoteHead()).toBe(start);
    expect(git(work, 'rev-parse', 'HEAD')).toBe(start);
  });

  it('reports a conflict, aborts the rebase and pushes nothing', async () => {
    commit(other, 'feature.txt', 'dev version\n', 'dev edits feature.txt');
    git(other, 'push', '-q', 'origin', 'dev');
    const r = await run({ dropCommits: [unrelated] });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe('conflict');
    expect(r.conflict?.files).toEqual(['feature.txt']);
    expect(r.conflict?.commit).toBe(c1);
    expect(remoteHead()).toBe(start);
    expect(git(work, 'rev-parse', 'HEAD')).toBe(start);
    expect(git(work, 'status', '--porcelain')).toBe('');
  });

  it('refuses when someone else pushed to the branch since the task started', async () => {
    git(other, 'fetch', '-q', 'origin');
    git(other, 'checkout', '-q', '-b', 'buildd/fix-thing', 'origin/buildd/fix-thing');
    commit(other, 'theirs.txt', 'theirs\n', 'someone else');
    git(other, 'push', '-q', 'origin', 'buildd/fix-thing');
    const theirs = remoteHead();
    const r = await run({ dropCommits: [unrelated] });
    expect(r).toMatchObject({ ok: false, reason: 'remote_moved' });
    expect(remoteHead()).toBe(theirs);
  });

  it('leases on a later remote head the task pushed itself', async () => {
    commit(work, 'more.txt', 'more\n', 'fix: another finding');
    git(work, 'push', '-q', 'origin', 'buildd/fix-thing');
    const pushed = remoteHead();
    const r = await run({ dropCommits: [unrelated] });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.leaseSha).toBe(pushed);
    expect(remoteFiles()).toEqual(['base.txt', 'dev2.txt', 'feature.txt', 'more.txt']);
  });

  it('refuses a dirty worktree', async () => {
    writeFileSync(join(work, 'feature.txt'), 'uncommitted\n');
    expect(await run()).toMatchObject({ ok: false, reason: 'dirty_worktree' });
  });

  it('refuses when the checkout is not on its own branch', async () => {
    git(work, 'checkout', '-q', '--detach');
    expect(await run()).toMatchObject({ ok: false, reason: 'not_checked_out' });
  });
});

describe('chooseLease', () => {
  it('keeps the start head when the remote has not moved', () => {
    expect(chooseLease({ start: 'a', current: 'a', startIsAncestorOfCurrent: true, currentIsInLocal: true })).toEqual({ ok: true, lease: 'a' });
  });
  it('refuses a remote head the local branch does not contain', () => {
    expect(chooseLease({ start: 'a', current: 'b', startIsAncestorOfCurrent: true, currentIsInLocal: false }).ok).toBe(false);
  });
  it('refuses a remote head that does not descend from the start', () => {
    expect(chooseLease({ start: 'a', current: 'b', startIsAncestorOfCurrent: false, currentIsInLocal: true }).ok).toBe(false);
  });
  it('refuses a deleted branch', () => {
    expect(chooseLease({ start: 'a', current: null, startIsAncestorOfCurrent: false, currentIsInLocal: false }).ok).toBe(false);
  });
});
