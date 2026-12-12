/**
 * Rewrite a fix run's OWN PR branch: rebase it onto its base, optionally
 * dropping named commits, and force-push it back under a lease.
 *
 * Why this exists. A reviewer can ask a fix run to take an unrelated commit off
 * its PR ("rebase onto the base and drop <sha>"). That needs a history rewrite
 * and a force push, which an agent cannot do safely by itself: the agent
 * harness refuses or questions `git push --force`, and a hand-typed force push
 * has no idea which branch is the task's, what the remote held when the task
 * started, or that an empty result makes GitHub close the PR. So the fix run
 * "salvaged" the commit, pushed nothing and completed, and that kind of finding
 * could never be fixed by the loop.
 *
 * This is the one force push a fix run may make, and it is narrow on purpose:
 *
 *  1. Own branch only. The branch is bound by the runner (the PR head this task
 *     was filed against and has checked out), never taken from the agent. A
 *     branch argument that names anything else is refused, as is the base or
 *     the default branch, or a checkout that is not on the bound branch.
 *  2. Lease against what the task started from. The push is
 *     `--force-with-lease=refs/heads/<branch>:<sha>`, with an explicit SHA. That
 *     SHA is the remote head the task started from, or a later remote head only
 *     when it descends from that start AND is already contained in the local
 *     branch (the task pushed or pulled it itself). A commit someone else pushed
 *     that this task never saw fails the lease instead of being overwritten.
 *  3. Never an empty PR. A result with no commits or no diff against the base
 *     is refused before anything is pushed: GitHub auto-closes a PR whose head
 *     has nothing over its base.
 *  4. Conflicts are reported, never left behind. A rebase that stops is
 *     aborted, the branch is put back where it was, and the result names the
 *     commit and files that conflicted.
 *  5. Recoverable. The pre-rewrite head is kept at
 *     `refs/buildd/rewrite-backup/<branch>` and returned, and any refusal after
 *     the rebase restores the local branch to it.
 *
 * Pure of the worker: everything it needs comes in through RewriteOwnBranchInput,
 * so it is tested against real git repositories.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { gitRunAsync, type GitRunResult } from './git-async';

export interface RewriteOwnBranchInput {
  /** The worktree, checked out on `ownBranch`. */
  cwd: string;
  /** The task's own PR head branch, bound by the runner. */
  ownBranch: string;
  /** The PR's base branch name (e.g. `dev`), without `origin/`. */
  baseBranch: string;
  /** The workspace default branch; never rewritable. */
  defaultBranch?: string | null;
  /** `origin/<ownBranch>` when the task started. Null: the branch was not on the remote. */
  startHeadSha: string | null;
  /** Commits to drop (full or abbreviated SHAs). Each must be on the branch and not on the base. */
  dropCommits?: string[];
  /** The branch the agent asked for, if it named one. Must equal `ownBranch`. */
  requestedBranch?: string | null;
  /** Remote name. Default `origin`. */
  remote?: string;
  /** Per git call. Default 120s. */
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

export type RewriteRefusal =
  | 'not_own_branch'
  | 'protected_branch'
  | 'no_start_head'
  | 'not_checked_out'
  | 'dirty_worktree'
  | 'fetch_failed'
  | 'unknown_commit'
  | 'commit_not_on_branch'
  | 'remote_moved'
  | 'conflict'
  | 'empty_result'
  | 'nothing_to_do'
  | 'push_rejected'
  | 'git_failed';

export type RewriteOwnBranchResult =
  | {
      ok: true;
      branch: string;
      base: string;
      /** The remote head the push replaced (the lease). */
      leaseSha: string;
      /** The pre-rewrite local head, also at `backupRef`. */
      previousHead: string;
      newHead: string;
      backupRef: string;
      dropped: string[];
      commitCount: number;
    }
  | {
      ok: false;
      reason: RewriteRefusal;
      message: string;
      /** For `conflict`: the commit being replayed and the conflicted files. */
      conflict?: { commit: string | null; files: string[] };
      backupRef?: string;
    };

export const REWRITE_BACKUP_PREFIX = 'refs/buildd/rewrite-backup/';

const PROTECTED_NAMES = new Set(['main', 'master', 'dev', 'develop', 'trunk', 'HEAD']);

function refuse(reason: RewriteRefusal, message: string, extra: Partial<Extract<RewriteOwnBranchResult, { ok: false }>> = {}): RewriteOwnBranchResult {
  return { ok: false, reason, message, ...extra };
}

/**
 * The lease for the push: the SHA the remote branch must still hold for the
 * force push to go through. `start` is where the task began; `current` is the
 * remote head now. Exported for tests.
 */
export function chooseLease(p: {
  start: string;
  current: string | null;
  startIsAncestorOfCurrent: boolean;
  currentIsInLocal: boolean;
}): { ok: true; lease: string } | { ok: false; message: string } {
  if (!p.current) return { ok: false, message: 'the branch is no longer on the remote; the PR may have been closed or its branch deleted' };
  if (p.current === p.start) return { ok: true, lease: p.start };
  if (p.startIsAncestorOfCurrent && p.currentIsInLocal) return { ok: true, lease: p.current };
  return {
    ok: false,
    message:
      `the remote branch moved from ${p.start.slice(0, 12)} to ${p.current.slice(0, 12)} since this task started, ` +
      'and the new commits are not in your local branch. Someone else pushed to it: rewriting would discard their work. ' +
      'Report this instead of rewriting',
  };
}

export async function rewriteOwnPrBranch(input: RewriteOwnBranchInput): Promise<RewriteOwnBranchResult> {
  const remote = input.remote || 'origin';
  const own = input.ownBranch;
  const base = input.baseBranch.replace(/^origin\//, '');
  const timeoutMs = input.timeoutMs ?? 120_000;
  const opts = { cwd: input.cwd, timeoutMs, ...(input.env ? { env: input.env } : {}) };
  const git = (args: string[]): Promise<GitRunResult> => gitRunAsync(args, opts);
  const out = async (args: string[]): Promise<string | null> => {
    const r = await git(args);
    return r.status === 0 ? r.stdout.trim() : null;
  };

  // 1. Own branch only.
  const requested = input.requestedBranch?.replace(/^refs\/heads\//, '').replace(new RegExp(`^${remote}/`), '');
  if (requested && requested !== own) {
    return refuse('not_own_branch', `only this task's own PR branch \`${own}\` can be rewritten, not \`${requested}\``);
  }
  if (!own || !base) return refuse('not_own_branch', 'this task has no PR branch and base bound to it');
  if (own === base || own === input.defaultBranch || PROTECTED_NAMES.has(own)) {
    return refuse('protected_branch', `\`${own}\` is a base or default branch; only a task's own PR head can be rewritten`);
  }
  if (!input.startHeadSha) {
    return refuse('no_start_head', `\`${own}\` was not on ${remote} when this task started, so there is no PR history to rewrite; push normally`);
  }
  const checkedOut = await out(['symbolic-ref', '--quiet', '--short', 'HEAD']);
  if (checkedOut !== own) {
    return refuse('not_checked_out', `the worktree is on \`${checkedOut ?? 'a detached HEAD'}\`, not \`${own}\`; check out your own branch first`);
  }
  const status = await out(['status', '--porcelain', '--untracked-files=no']);
  if (status === null) return refuse('git_failed', 'git status failed');
  if (status.length > 0) {
    return refuse('dirty_worktree', 'the worktree has uncommitted changes to tracked files; commit or discard them first');
  }

  // Fresh remote state for both refs.
  const fetched = await git(['fetch', '--no-tags', '--quiet', remote, `+refs/heads/${base}:refs/remotes/${remote}/${base}`, `+refs/heads/${own}:refs/remotes/${remote}/${own}`]);
  if (fetched.status !== 0) {
    return refuse('fetch_failed', `could not fetch \`${base}\` and \`${own}\` from ${remote}: ${fetched.stderr.trim().split('\n')[0] ?? ''}`);
  }
  const baseRef = `refs/remotes/${remote}/${base}`;
  const remoteOwn = await out(['rev-parse', '--verify', '--quiet', `refs/remotes/${remote}/${own}`]);
  const startFull = (await out(['rev-parse', '--verify', '--quiet', `${input.startHeadSha}^{commit}`])) ?? input.startHeadSha;
  const isAncestor = async (a: string, b: string) => (await git(['merge-base', '--is-ancestor', a, b])).status === 0;

  // 2. Lease.
  const lease = chooseLease({
    start: startFull,
    current: remoteOwn,
    startIsAncestorOfCurrent: remoteOwn ? await isAncestor(startFull, remoteOwn) : false,
    currentIsInLocal: remoteOwn ? await isAncestor(remoteOwn, 'HEAD') : false,
  });
  if (!lease.ok) return refuse('remote_moved', lease.message);

  const previousHead = await out(['rev-parse', 'HEAD']);
  if (!previousHead) return refuse('git_failed', 'could not read HEAD');

  // Resolve drops: each must be a commit on this branch that the base lacks.
  const onBranch = new Set(((await out(['rev-list', `${baseRef}..HEAD`])) ?? '').split('\n').filter(Boolean));
  const dropped: string[] = [];
  for (const raw of input.dropCommits ?? []) {
    const sha = await out(['rev-parse', '--verify', '--quiet', `${raw}^{commit}`]);
    if (!sha) return refuse('unknown_commit', `\`${raw}\` is not a commit in this repository`);
    if (!onBranch.has(sha)) {
      return refuse('commit_not_on_branch', `\`${raw}\` is not one of this branch's own commits over \`${base}\`; only those can be dropped`);
    }
    if (!dropped.includes(sha)) dropped.push(sha);
  }

  const backupRef = `${REWRITE_BACKUP_PREFIX}${own}`;
  await git(['update-ref', backupRef, previousHead]);
  const restore = async () => { await git(['reset', '--hard', '--quiet', previousHead]); };

  // 3. Rebase. Interactive only so the todo list can drop commits; the editor
  // is a fixed script, never a person. Merges are linearized and commits that
  // become empty (already on the base) are dropped, as a plain rebase does.
  const scratch = mkdtempSync(join(tmpdir(), 'buildd-rewrite-'));
  try {
    const editor = join(scratch, 'drop-commits.cjs');
    writeFileSync(editor, DROP_EDITOR_SOURCE);
    const env = {
      ...(input.env ?? process.env),
      GIT_SEQUENCE_EDITOR: `"${process.execPath}" "${editor}"`,
      BUILDD_REWRITE_DROP: dropped.join(' '),
      GIT_EDITOR: 'true',
    };
    const rebased = await gitRunAsync(
      ['-c', 'rebase.instructionFormat=%H', '-c', 'rebase.autoSquash=false', '-c', 'rebase.updateRefs=false',
        'rebase', '-i', '--empty=drop', '--onto', baseRef, baseRef],
      { ...opts, env },
    );
    if (rebased.status !== 0) {
      const files = ((await out(['diff', '--name-only', '--diff-filter=U'])) ?? '').split('\n').filter(Boolean);
      const stopped = await out(['rev-parse', '--verify', '--quiet', 'REBASE_HEAD']);
      await git(['rebase', '--abort']);
      await restore();
      if (files.length > 0 || stopped) {
        return refuse(
          'conflict',
          `rebasing \`${own}\` onto \`${base}\` stopped on a conflict${stopped ? ` replaying ${stopped.slice(0, 12)}` : ''}` +
            `${files.length ? ` in ${files.join(', ')}` : ''}. The rebase was aborted and the branch is unchanged; nothing was pushed. ` +
            'Resolve it with a normal commit on top (merge the base, fix the files) or report it',
          { conflict: { commit: stopped, files }, backupRef },
        );
      }
      return refuse('git_failed', `the rebase failed and was aborted; nothing was pushed: ${(rebased.stderr || rebased.stdout).trim().split('\n').slice(-3).join(' ')}`, { backupRef });
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }

  const newHead = await out(['rev-parse', 'HEAD']);
  if (!newHead) { await restore(); return refuse('git_failed', 'could not read HEAD after the rebase', { backupRef }); }
  for (const sha of dropped) {
    // A dropped commit that is still reachable came back some other way (e.g. a
    // merge carried it); do not claim it was removed.
    if (await isAncestor(sha, newHead)) {
      await restore();
      return refuse('git_failed', `${sha.slice(0, 12)} is still on the branch after the rebase; nothing was pushed`, { backupRef });
    }
  }

  // 4. Never an empty PR.
  const count = Number((await out(['rev-list', '--count', `${baseRef}..${newHead}`])) ?? '0');
  const noDiff = (await git(['diff', '--quiet', baseRef, newHead])).status === 0;
  if (count === 0 || noDiff) {
    await restore();
    return refuse(
      'empty_result',
      `after the rewrite \`${own}\` would have no ${count === 0 ? 'commits' : 'changes'} over \`${base}\`, and GitHub closes a PR in that state. ` +
        'Nothing was pushed and the branch is unchanged. If the PR really should be empty, say so in your summary instead',
      { backupRef },
    );
  }
  if (newHead === lease.lease) {
    return refuse('nothing_to_do', `\`${own}\` is already on \`${base}\` with nothing to drop; there is nothing to push`, { backupRef });
  }

  // 5. Push under the lease.
  const pushed = await git(['push', '--no-verify', '--quiet', `--force-with-lease=refs/heads/${own}:${lease.lease}`, remote, `${newHead}:refs/heads/${own}`]);
  if (pushed.status !== 0) {
    await restore();
    return refuse(
      'push_rejected',
      `the push was rejected, so \`${own}\` on ${remote} is unchanged and the local branch was restored: ${pushed.stderr.trim().split('\n').slice(-2).join(' ')}`,
      { backupRef },
    );
  }
  await git(['update-ref', `refs/remotes/${remote}/${own}`, newHead]);

  return { ok: true, branch: own, base, leaseSha: lease.lease, previousHead, newHead, backupRef, dropped, commitCount: count };
}

/**
 * The rebase todo editor. With `rebase.instructionFormat=%H` each line reads
 * `pick <abbrev> <full sha>` (newer git writes `pick <abbrev> # <full sha>`).
 * A line whose full SHA is listed in BUILDD_REWRITE_DROP becomes `drop`; git
 * keeps the abbreviation unique, so a listed SHA that starts with it counts
 * too. Everything else is left as git wrote it.
 */
const DROP_EDITOR_SOURCE = `
const fs = require('fs');
const file = process.argv[process.argv.length - 1];
const drop = (process.env.BUILDD_REWRITE_DROP || '').split(/\\s+/).filter(Boolean);
const lines = fs.readFileSync(file, 'utf8').split('\\n').map((line) => {
  const m = /^(?:pick|p)\\s+([0-9a-f]{4,64})\\b(.*)$/.exec(line);
  if (!m) return line;
  const full = (/\\b([0-9a-f]{40}|[0-9a-f]{64})\\b/.exec(m[2]) || [])[1];
  const hit = full ? drop.includes(full) : drop.some((sha) => sha.startsWith(m[1]));
  return hit ? 'drop ' + m[1] + m[2] : line;
});
fs.writeFileSync(file, lines.join('\\n'));
`;

/** One line for the agent: what happened, or why nothing did. */
export function describeRewriteResult(r: RewriteOwnBranchResult): string {
  if (r.ok) {
    return [
      `Rewrote \`${r.branch}\` onto \`${r.base}\` and force-pushed it under a lease on ${r.leaseSha.slice(0, 12)}.`,
      `New head ${r.newHead.slice(0, 12)} (${r.commitCount} commit${r.commitCount === 1 ? '' : 's'} over \`${r.base}\`).`,
      r.dropped.length ? `Dropped: ${r.dropped.map(s => s.slice(0, 12)).join(', ')}.` : 'No commits dropped.',
      `The previous head ${r.previousHead.slice(0, 12)} is kept at ${r.backupRef}.`,
    ].join(' ');
  }
  return `Refused (${r.reason}): ${r.message}.${r.backupRef ? ` The pre-rewrite head is kept at ${r.backupRef}.` : ''}`;
}
