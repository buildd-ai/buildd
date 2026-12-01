import { describe, it, expect, mock } from 'bun:test';
import type { CheckRun } from './dispatch';

const mockGithubApi = mock(async (_installationId: number, _path: string, _options?: RequestInit) => ({}) as any);
mock.module('@/lib/github', () => ({ githubApi: mockGithubApi }));

const {
  classifyCheckRuns,
  dispatchWorkflowRelease,
  deploymentOnlyPreflight,
  releasePreflight,
  summarizePostMergeIntegration,
  CANDIDATE_INTEGRATION_CHECK_NAME,
  POST_MERGE_INTEGRATION_CHECK_PREFIX,
} = await import('./dispatch');

const run = (over: Partial<CheckRun> = {}): CheckRun => ({
  name: 'build',
  status: 'completed',
  conclusion: 'success',
  ...over,
});

describe('classifyCheckRuns', () => {
  it('is unknown with no checks', () => {
    expect(classifyCheckRuns([])).toEqual({ ciState: 'unknown', failingChecks: [] });
  });

  it('is pending while any check is incomplete', () => {
    const r = classifyCheckRuns([run(), run({ name: 'test', status: 'in_progress', conclusion: null })]);
    expect(r.ciState).toBe('pending');
  });

  it('is passing when all complete and successful', () => {
    expect(classifyCheckRuns([run(), run({ name: 'test' })]).ciState).toBe('passing');
  });

  it('treats neutral and skipped as non-failing', () => {
    const r = classifyCheckRuns([run({ conclusion: 'neutral' }), run({ name: 'lint', conclusion: 'skipped' })]);
    expect(r.ciState).toBe('passing');
  });

  it('is failing and names the failing checks', () => {
    const r = classifyCheckRuns([run(), run({ name: 'test', conclusion: 'failure' }), run({ name: 'e2e', conclusion: 'timed_out' })]);
    expect(r.ciState).toBe('failing');
    expect(r.failingChecks).toEqual(['test', 'e2e']);
  });

  // The post-merge integration run on `dev` is advisory: it must never turn a
  // release PR (whose head is that same dev SHA) red for the release executor
  // or release_status, or a flaky test machine would block every release.
  it('ignores the advisory post-merge integration check entirely', () => {
    const advisory = run({ name: 'post-merge integration / integration', conclusion: 'failure' });
    expect(classifyCheckRuns([run(), advisory])).toEqual({ ciState: 'passing', failingChecks: [] });
    const pendingAdvisory = run({ name: 'post-merge integration / integration', status: 'in_progress', conclusion: null });
    expect(classifyCheckRuns([run(), pendingAdvisory]).ciState).toBe('passing');
  });

  // build.yml `candidate-integration` is the authoritative verdict for a
  // release candidate's exact SHA; it must gate, and only a real pass counts.
  it('counts the candidate integration check, and never as passing unless it succeeded', () => {
    const name = CANDIDATE_INTEGRATION_CHECK_NAME;
    expect(classifyCheckRuns([run(), run({ name, status: 'queued', conclusion: null })]).ciState).toBe('pending');
    expect(classifyCheckRuns([run(), run({ name })]).ciState).toBe('passing');
    for (const conclusion of ['failure', 'cancelled', 'skipped', 'neutral', 'timed_out']) {
      expect(classifyCheckRuns([run(), run({ name, conclusion })])).toEqual({ ciState: 'failing', failingChecks: [name] });
    }
    expect(name.startsWith(POST_MERGE_INTEGRATION_CHECK_PREFIX)).toBe(false);
  });

  it('still counts the PR-path integration check', () => {
    const r = classifyCheckRuns([run(), run({ name: 'integration / integration', conclusion: 'failure' })]);
    expect(r.ciState).toBe('failing');
  });
});

describe('summarizePostMergeIntegration', () => {
  const pm = (over: Partial<CheckRun> = {}) => run({ name: 'post-merge integration / integration', ...over });

  it('is not_run when the ref head has no post-merge run', () => {
    expect(summarizePostMergeIntegration([run()])).toEqual({ state: 'not_run', checks: [] });
  });
  it('reports failing, pending, passing and skipped', () => {
    expect(summarizePostMergeIntegration([run(), pm({ conclusion: 'failure' })]).state).toBe('failing');
    expect(summarizePostMergeIntegration([pm({ status: 'queued', conclusion: null })]).state).toBe('pending');
    expect(summarizePostMergeIntegration([pm()]).state).toBe('passing');
    expect(summarizePostMergeIntegration([pm({ conclusion: 'skipped' })]).state).toBe('skipped');
  });
  // Cancelled is how a run superseded on the shared concurrency groups ends:
  // nothing ran, so it is neither coverage nor a failure. It gets its own state
  // so release_status never tells a human "integration failed" for it.
  it('reports a cancelled run as cancelled, not failing and not coverage', () => {
    expect(summarizePostMergeIntegration([pm({ conclusion: 'cancelled' })]).state).toBe('cancelled');
  });
  it('a real failure outranks a cancelled sibling', () => {
    expect(summarizePostMergeIntegration([
      pm({ conclusion: 'cancelled' }),
      pm({ name: 'post-merge integration / changes', conclusion: 'failure' }),
    ]).state).toBe('failing');
  });

  // The workflow's `changes` gate job also carries the prefix (so it never
  // gates the release PR). Its success is not test coverage.
  const gate = (over: Partial<CheckRun> = {}) => pm({ name: 'post-merge integration / changes', ...over });
  it('is skipped, not passing, when only the gate job passed and the tests were skipped', () => {
    expect(summarizePostMergeIntegration([gate(), pm({ name: 'post-merge integration', conclusion: 'skipped' })]).state)
      .toBe('skipped');
    expect(summarizePostMergeIntegration([gate()]).state).toBe('skipped');
  });
  it('is pending while the gate job is still running', () => {
    expect(summarizePostMergeIntegration([gate({ status: 'in_progress', conclusion: null })]).state).toBe('pending');
  });
  it('is failing when the gate job itself failed', () => {
    expect(summarizePostMergeIntegration([gate({ conclusion: 'failure' })]).state).toBe('failing');
  });
  it('is passing when the gate passed and the tests passed', () => {
    expect(summarizePostMergeIntegration([gate(), pm()]).state).toBe('passing');
  });
  it('names the checks it summarised', () => {
    expect(summarizePostMergeIntegration([pm({ conclusion: 'failure' })]).checks).toEqual([
      'post-merge integration / integration',
    ]);
  });
});

describe('dispatchWorkflowRelease', () => {
  const staleRun = (createdAgoMs: number) => ({
    id: 1,
    status: 'completed',
    conclusion: 'success',
    html_url: 'https://github.com/o/r/actions/runs/1',
    created_at: new Date(Date.now() - createdAgoMs).toISOString(),
  });

  it('ignores a stale run from before dispatch and returns the fresh one', async () => {
    mockGithubApi.mockReset();
    let call = 0;
    mockGithubApi.mockImplementation(async (_id: number, path: string) => {
      call++;
      if (path.includes('/dispatches')) return {};
      // First poll only sees the old run; second poll sees the new one appear too.
      if (call === 2) return { workflow_runs: [staleRun(14 * 24 * 60 * 60 * 1000)] };
      return {
        workflow_runs: [
          {
            id: 2,
            status: 'queued',
            conclusion: null,
            html_url: 'https://github.com/o/r/actions/runs/2',
            created_at: new Date().toISOString(),
          },
          staleRun(14 * 24 * 60 * 60 * 1000),
        ],
      };
    });

    const result = await dispatchWorkflowRelease(
      1,
      'o',
      'r',
      { workflowFile: 'release.yml', ref: 'dev', inputs: {} },
      { attempts: 2, intervalMs: 1 },
    );

    expect(result.runId).toBe(2);
    expect(result.runUrl).toBe('https://github.com/o/r/actions/runs/2');
  });

  it('returns no run (not a stale one) when nothing created since dispatch ever surfaces', async () => {
    mockGithubApi.mockReset();
    mockGithubApi.mockImplementation(async (_id: number, path: string) => {
      if (path.includes('/dispatches')) return {};
      return { workflow_runs: [staleRun(14 * 24 * 60 * 60 * 1000)] };
    });

    const result = await dispatchWorkflowRelease(
      1,
      'o',
      'r',
      { workflowFile: 'release.yml', ref: 'dev', inputs: {} },
      { attempts: 2, intervalMs: 1 },
    );

    expect(result.runId).toBeUndefined();
    expect(result.runUrl).toBeUndefined();
    expect(result.runsUrl).toContain('release.yml');
  });
});

describe('releasePreflight', () => {
  it('names commits on ref that the open candidate was cut without', async () => {
    mockGithubApi.mockReset();
    mockGithubApi.mockImplementation(async (_id: number, path: string) => {
      if (path.includes('/compare/main...dev')) {
        return { ahead_by: 1, commits: [{ sha: 'abc1234def', commit: { message: 'feat: x' } }], base_commit: { sha: 'base' } };
      }
      if (path.includes('/compare/release%2Fv1.0.1...dev')) {
        return { ahead_by: 1, commits: [{ sha: 'fff9999aaa', commit: { message: 'fix: late (#6234)\n\nbody' } }] };
      }
      if (path.includes('check-runs')) return { check_runs: [] };
      if (path.includes('head=')) return [];
      if (path.includes('/pulls?')) return [{ number: 7, html_url: 'u', title: 't', head: { ref: 'release/v1.0.1' } }];
      throw new Error(`unexpected path: ${path}`);
    });
    const result = await releasePreflight(1, 'o', 'r', { ref: 'dev', prodBranch: 'main' });
    expect(result.openReleasePr?.number).toBe(7);
    expect(result.notInCandidate).toEqual({
      branch: 'release/v1.0.1',
      count: 1,
      commits: [{ sha: 'fff9999', message: 'fix: late (#6234)' }],
    });
  });

  it('surfaces the post-merge integration result separately from ciState', async () => {
    mockGithubApi.mockReset();
    mockGithubApi.mockImplementation(async (_id: number, path: string) => {
      if (path.includes('/compare/')) {
        return { ahead_by: 1, commits: [{ sha: 'abc1234def', commit: { message: 'feat: x' } }], base_commit: { sha: 'base' } };
      }
      if (path.includes('/commits/abc1234def/check-runs')) {
        return {
          check_runs: [
            { name: 'build', status: 'completed', conclusion: 'success' },
            { name: 'post-merge integration / integration', status: 'completed', conclusion: 'failure' },
          ],
        };
      }
      if (path.includes('/pulls?')) return [];
      throw new Error(`unexpected path: ${path}`);
    });

    const result = await releasePreflight(1, 'o', 'r', { ref: 'dev', prodBranch: 'main' });

    expect(result.ciState).toBe('passing');
    expect(result.failingChecks).toEqual([]);
    expect(result.postMergeIntegration).toEqual({
      state: 'failing',
      checks: ['post-merge integration / integration'],
    });
  });
});

describe('deploymentOnlyPreflight', () => {
  it('reports CI on prodBranch HEAD directly, without comparing to any source ref', async () => {
    mockGithubApi.mockReset();
    mockGithubApi.mockImplementation(async (_id: number, path: string) => {
      if (path.includes('/git/ref/heads/main')) return { object: { sha: 'deadbeef' } };
      if (path.includes('/commits/deadbeef/check-runs')) {
        return { check_runs: [{ name: 'build', status: 'completed', conclusion: 'success' }] };
      }
      throw new Error(`unexpected path: ${path}`);
    });

    const result = await deploymentOnlyPreflight(1, 'o', 'r', 'main');

    expect(result.ref).toBe('main');
    expect(result.prodBranch).toBe('main');
    expect(result.aheadBy).toBe(0);
    expect(result.shippableCommits).toEqual([]);
    expect(result.refHeadSha).toBe('deadbeef');
    expect(result.ciState).toBe('passing');
  });

  it('leaves ciState unknown when the branch ref cannot be resolved', async () => {
    mockGithubApi.mockReset();
    mockGithubApi.mockImplementation(async () => {
      throw new Error('404');
    });

    const result = await deploymentOnlyPreflight(1, 'o', 'r', 'main');

    expect(result.refHeadSha).toBeUndefined();
    expect(result.ciState).toBe('unknown');
  });
});
