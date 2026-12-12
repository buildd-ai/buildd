/**
 * The agent-facing side of own-branch-rewrite.ts: an in-process MCP tool,
 * `mcp__buildd_branch__rewrite_own_branch`, mounted only for a run that was
 * filed to fix a PR (a GitHub-stamped `repairTarget` whose head is the branch
 * this worktree has checked out).
 *
 * Everything that decides WHICH branch is rewritten and what the remote must
 * still hold is bound here by the runner when the session starts. The agent
 * passes only the commits to drop; a `branch` argument is a cross-check that
 * fails when it names anything else.
 */
import { z } from 'zod';
import { readRepairTarget } from '@buildd/core/repair-target';
import { gitRunAsync } from './git-async';
import { describeRewriteResult, rewriteOwnPrBranch, type RewriteOwnBranchResult } from './own-branch-rewrite';

export const OWN_BRANCH_SERVER_NAME = 'buildd_branch';
export const OWN_BRANCH_TOOL_NAME = 'rewrite_own_branch';
export const OWN_BRANCH_TOOL_ID = `mcp__${OWN_BRANCH_SERVER_NAME}__${OWN_BRANCH_TOOL_NAME}`;

export interface OwnBranchBinding {
  cwd: string;
  ownBranch: string;
  baseBranch: string;
  defaultBranch: string | null;
  prNumber: number;
  /** Mutable: a successful rewrite moves it to the head it pushed. */
  startHeadSha: string | null;
}

/**
 * The binding for a run, or null when this run has no PR branch of its own to
 * rewrite. Pure; `remoteHeadAtStart` is `origin/<branch>` read when the
 * session started (falls back to the head the attempt was filed against).
 */
export function resolveOwnBranchBinding(p: {
  worktreePath: string | null | undefined;
  branch: string | null | undefined;
  context: Record<string, unknown> | null | undefined;
  targetBranch?: string | null;
  defaultBranch?: string | null;
  remoteHeadAtStart: string | null;
}): OwnBranchBinding | null {
  if (!p.worktreePath || !p.branch) return null;
  const target = readRepairTarget(p.context);
  if (!target || target.headRef !== p.branch) return null;
  const baseBranch = (target.baseRef || p.targetBranch || p.defaultBranch || '').replace(/^origin\//, '');
  if (!baseBranch || baseBranch === p.branch) return null;
  return {
    cwd: p.worktreePath,
    ownBranch: p.branch,
    baseBranch,
    defaultBranch: p.defaultBranch ?? null,
    prNumber: target.prNumber,
    startHeadSha: p.remoteHeadAtStart ?? target.headSha ?? null,
  };
}

/** `refs/remotes/origin/<branch>` in the worktree, or null. */
export async function readRemoteHead(cwd: string, branch: string): Promise<string | null> {
  const r = await gitRunAsync(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`], { cwd, timeoutMs: 15_000 });
  return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : null;
}

/** The tool call, minus MCP plumbing. Exported for tests. */
export async function runOwnBranchRewrite(
  binding: OwnBranchBinding,
  args: { dropCommits?: string[]; branch?: string },
  run: typeof rewriteOwnPrBranch = rewriteOwnPrBranch,
): Promise<RewriteOwnBranchResult> {
  const result = await run({
    cwd: binding.cwd,
    ownBranch: binding.ownBranch,
    baseBranch: binding.baseBranch,
    defaultBranch: binding.defaultBranch,
    startHeadSha: binding.startHeadSha,
    dropCommits: args.dropCommits ?? [],
    requestedBranch: args.branch ?? null,
  });
  // The remote now holds what this run pushed: a second rewrite leases on it.
  if (result.ok) binding.startHeadSha = result.newHead;
  return result;
}

// The SDK is imported lazily: a static import makes every module that reaches this
// file need `createSdkMcpServer` at load time, which breaks tests that stub the SDK.
export async function createOwnBranchRewriteServer(binding: OwnBranchBinding, onResult?: (r: RewriteOwnBranchResult) => void) {
  const { createSdkMcpServer, tool } = await import('@anthropic-ai/claude-agent-sdk');
  return createSdkMcpServer({
    name: OWN_BRANCH_SERVER_NAME,
    version: '1.0.0',
    tools: [
      tool(
        OWN_BRANCH_TOOL_NAME,
        `Rewrite this task's own PR branch \`${binding.ownBranch}\` (PR #${binding.prNumber}): rebase it onto \`${binding.baseBranch}\`, ` +
          'dropping the commits you name, and force-push it with a lease on the head this task started from. ' +
          'Use it when a review finding asks to remove commits from the PR or to rebase it; do not run `git push --force` yourself. ' +
          'Commit or discard local changes first. It refuses another branch, a result with no diff against the base (GitHub would close the PR), ' +
          'and a remote someone else pushed to; on a conflict it aborts, leaves the branch as it was and names the files.',
        {
          dropCommits: z.array(z.string().min(4)).max(50).optional()
            .describe('SHAs (full or abbreviated) of this branch\'s own commits to remove. Omit to only rebase onto the base.'),
          branch: z.string().optional()
            .describe(`Optional cross-check: must be \`${binding.ownBranch}\`.`),
        },
        async (args) => {
          const result = await runOwnBranchRewrite(binding, args);
          onResult?.(result);
          return {
            content: [{ type: 'text' as const, text: `${describeRewriteResult(result)}\n\n${JSON.stringify(result)}` }],
            ...(result.ok ? {} : { isError: true }),
          };
        },
      ),
    ],
  });
}

/** The prompt section that points a fix run at the tool. */
export function ownBranchRewritePromptSection(binding: OwnBranchBinding): string {
  return [
    '',
    '## Rewriting your PR branch',
    '',
    `If a finding asks you to remove commits from PR #${binding.prNumber} or to rebase it onto \`${binding.baseBranch}\`, ` +
      `call \`${OWN_BRANCH_TOOL_ID}\` with \`dropCommits\` set to those commits. It rebases \`${binding.ownBranch}\` onto ` +
      `\`origin/${binding.baseBranch}\` and force-pushes it with a lease. Do not run \`git push --force\` yourself, and do not ` +
      'keep ("salvage") a commit a reviewer asked you to drop.',
    'It refuses: any other branch, a result with no diff against the base (GitHub would close the PR), and a remote branch someone else pushed to since you started. ' +
      'On a conflict it aborts and names the files: report that, or resolve it with an ordinary commit. Read its result before you continue.',
  ].join('\n');
}
