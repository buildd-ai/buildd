import { describe, it, expect, beforeEach, mock } from 'bun:test';

let workspaceRow: Record<string, unknown> | undefined;
const mockWorkspacesFindFirst = mock(async () => workspaceRow);
mock.module('@buildd/core/db', () => ({
  db: { query: { workspaces: { findFirst: mockWorkspacesFindFirst } } },
}));
mock.module('@buildd/core/db/schema', () => ({ workspaces: { id: 'id' } }));
mock.module('drizzle-orm', () => ({ eq: (field: string, value: unknown) => ({ field, value }) }));

const mockAppend = mock(async () => ({ action: 'updated', commentId: 1 }));
mock.module('./pr-activity-comment', () => ({
  appendPrActivity: mockAppend,
  taskActivityUrl: (id: string) => `https://buildd.dev/app/tasks/${id}`,
}));

const { fixAttemptOf, announceFixClaimed, announceFixEnded, reviewerClaimOf, announceReviewClaimed, safeFailureReason, announceFixWaitingForRunner } = await import('./pr-activity-fix-claimed');

beforeEach(() => {
  workspaceRow = { id: 'ws-1', githubRepo: { fullName: 'o/r', installation: { installationId: 42 } } };
  mockAppend.mockClear();
  mockWorkspacesFindFirst.mockClear();
});

describe('fixAttemptOf', () => {
  it('recognises a builder-after-review attempt and reads its iteration', () => {
    expect(fixAttemptOf({
      id: 't', workspaceId: 'ws-1', reviewerRetryPrNumber: 2658, context: { iteration: 1, maxIterations: 3 },
    })).toEqual({ prNumber: 2658, iteration: 1, maxIterations: 3 });
  });

  it('recognises a CI retry', () => {
    expect(fixAttemptOf({ id: 't', workspaceId: 'ws-1', ciRetryPrNumber: 7, context: null }))
      .toEqual({ prNumber: 7, iteration: null, maxIterations: null });
  });

  it('ignores an ordinary task', () => {
    expect(fixAttemptOf({ id: 't', workspaceId: 'ws-1', context: { iteration: 1 } })).toBeNull();
  });
});

describe('announceFixClaimed', () => {
  it('moves the PR comment to Fixing, only on a comment that already exists', async () => {
    await announceFixClaimed({
      id: 'fix-1', workspaceId: 'ws-1', reviewerRetryPrNumber: 2658, context: { iteration: 1, maxIterations: 3 },
    });
    expect(mockAppend).toHaveBeenCalledTimes(1);
    const arg = (mockAppend.mock.calls[0] as unknown as [Record<string, any>])[0];
    expect(arg).toMatchObject({
      installationId: 42,
      repoFullName: 'o/r',
      prNumber: 2658,
      onlyIfPresent: true,
      entry: { kind: 'fix_started', iteration: 1, maxIterations: 3, taskUrl: 'https://buildd.dev/app/tasks/fix-1' },
    });
  });

  it('does nothing for a task that is not a fix attempt — no DB read either', async () => {
    await announceFixClaimed({ id: 't', workspaceId: 'ws-1' });
    expect(mockWorkspacesFindFirst).not.toHaveBeenCalled();
    expect(mockAppend).not.toHaveBeenCalled();
  });

  it('skips a workspace with no GitHub repo', async () => {
    workspaceRow = { id: 'ws-1', githubRepo: null };
    await announceFixClaimed({ id: 't', workspaceId: 'ws-1', ciRetryPrNumber: 7 });
    expect(mockAppend).not.toHaveBeenCalled();
  });

  it('never throws — a claim must not fail on a status comment', async () => {
    mockWorkspacesFindFirst.mockImplementationOnce(async () => { throw new Error('db down'); });
    await expect(announceFixClaimed({ id: 't', workspaceId: 'ws-1', ciRetryPrNumber: 7 })).resolves.toBeUndefined();
  });
});

describe('announceFixEnded', () => {
  it('closes a completed fix on the PR comment, same iteration and task link', async () => {
    await announceFixEnded({
      id: 'fix-1', workspaceId: 'ws-1', reviewerRetryPrNumber: 2658, context: { iteration: 1, maxIterations: 3 },
    }, 'completed');
    expect(mockAppend).toHaveBeenCalledTimes(1);
    const arg = (mockAppend.mock.calls[0] as unknown as [Record<string, any>])[0];
    expect(arg).toMatchObject({
      prNumber: 2658,
      onlyIfPresent: true,
      entry: { kind: 'fix_ended', detail: null, iteration: 1, maxIterations: 3, taskUrl: 'https://buildd.dev/app/tasks/fix-1' },
    });
  });

  it('records a failed fix as such', async () => {
    await announceFixEnded({ id: 'fix-2', workspaceId: 'ws-1', ciRetryPrNumber: 7 }, 'failed');
    const arg = (mockAppend.mock.calls[0] as unknown as [Record<string, any>])[0];
    expect(arg.entry).toMatchObject({ kind: 'fix_ended', detail: 'failed' });
  });

  it('a failed fix carries a short, safe reason and whether it ever started', async () => {
    await announceFixEnded({ id: 'fix-2', workspaceId: 'ws-1', ciRetryPrNumber: 7 }, 'failed', {
      error: 'Error: connect ECONNREFUSED 10.0.0.1:443', turns: 0,
    });
    const arg = (mockAppend.mock.calls[0] as unknown as [Record<string, any>])[0];
    expect(arg.entry).toMatchObject({ kind: 'fix_ended', detail: 'failed', reason: 'network or capacity', beforeStart: true });
  });

  it('a run that did work is not "before starting", and a completed fix carries no reason', async () => {
    await announceFixEnded({ id: 'fix-2', workspaceId: 'ws-1', ciRetryPrNumber: 7 }, 'failed', { error: 'Agent timed out', turns: 12 });
    await announceFixEnded({ id: 'fix-3', workspaceId: 'ws-1', ciRetryPrNumber: 7 }, 'completed', { error: 'timed out', turns: 0 });
    const [first, second] = (mockAppend.mock.calls as unknown as Array<[Record<string, any>]>).map((c) => c[0].entry);
    expect(first).toMatchObject({ reason: 'timed out', beforeStart: false });
    expect(second.reason ?? null).toBeNull();
    expect(second.beforeStart ?? false).toBe(false);
  });

  it('does nothing for a task that is not a fix attempt', async () => {
    await announceFixEnded({ id: 't', workspaceId: 'ws-1' }, 'completed');
    expect(mockWorkspacesFindFirst).not.toHaveBeenCalled();
    expect(mockAppend).not.toHaveBeenCalled();
  });

  it('never throws — a worker update must not fail on a status comment', async () => {
    mockWorkspacesFindFirst.mockImplementationOnce(async () => { throw new Error('db down'); });
    await expect(announceFixEnded({ id: 't', workspaceId: 'ws-1', ciRetryPrNumber: 7 }, 'completed')).resolves.toBeUndefined();
  });
});

describe('announceReviewClaimed', () => {
  const reviewer = {
    id: 'rev-1', workspaceId: 'ws-1', title: 'Review PR #3678: x',
    context: { reviewerFor: 'task-0', prNumber: 3678, headSha: 'abc' },
  };

  it('recognises a reviewer task by reviewerFor + prNumber', () => {
    expect(reviewerClaimOf(reviewer)).toEqual({ prNumber: 3678 });
    expect(reviewerClaimOf({ id: 't', workspaceId: 'ws-1', context: { prNumber: 3678 } })).toBeNull();
    expect(reviewerClaimOf({ id: 't', workspaceId: 'ws-1', context: { reviewerFor: 'task-0' } })).toBeNull();
  });

  it('appends exactly one reviewing entry, only on a comment that already exists', async () => {
    await announceReviewClaimed(reviewer);
    expect(mockAppend).toHaveBeenCalledTimes(1);
    const arg = (mockAppend.mock.calls[0] as unknown as [Record<string, any>])[0];
    expect(arg).toMatchObject({
      installationId: 42,
      repoFullName: 'o/r',
      prNumber: 3678,
      onlyIfPresent: true,
      entry: { kind: 'reviewing', taskUrl: 'https://buildd.dev/app/tasks/rev-1' },
    });
  });

  it('a fix attempt is not a review claim, and vice versa', async () => {
    await announceReviewClaimed({ id: 't', workspaceId: 'ws-1', reviewerRetryPrNumber: 7 });
    expect(mockAppend).not.toHaveBeenCalled();
    await announceFixClaimed(reviewer);
    expect(mockAppend).not.toHaveBeenCalled();
  });

  it('never throws — a claim must not fail on a status comment', async () => {
    mockWorkspacesFindFirst.mockImplementationOnce(async () => { throw new Error('db down'); });
    await expect(announceReviewClaimed(reviewer)).resolves.toBeUndefined();
  });
});

// The PR is public: the reason is a cause in a few words, never raw error text.
describe('safeFailureReason', () => {
  it('names a known cause or failure class', () => {
    expect(safeFailureReason('Command timed out after 600s')).toBe('timed out');
    expect(safeFailureReason('AssertionError: expected 1 to be 2')).toBe('tests failed');
    expect(safeFailureReason('You hit your session limit')).toBe('budget limit');
  });

  it('keeps a short plain first clause, without ids or paths', () => {
    expect(safeFailureReason('Worker failed without an error message')).toBe('worker failed without an error message');
    expect(safeFailureReason('Could not push branch abc1234def')).toBe('could not push branch');
  });

  it('drops anything that looks like a credential, a URL or an address', () => {
    expect(safeFailureReason('Invalid key sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWx')).toBeNull();
    expect(safeFailureReason('authorization Bearer eyJhbGciOiJIUzI1NiJ9xyzxyzxyz rejected')).toBeNull();
    expect(safeFailureReason('could not reach https://internal.example.com/hook')).toBe('could not reach');
    expect(safeFailureReason('mail to someone@example.com bounced')).toBeNull();
    expect(safeFailureReason('password incorrect for deploy user')).toBeNull();
  });

  it('nothing to say for an empty error', () => {
    expect(safeFailureReason(null)).toBeNull();
    expect(safeFailureReason('   ')).toBeNull();
  });
});

describe('announceFixWaitingForRunner', () => {
  it('says the queued fix waits for a runner, since it was queued, on an existing comment only', async () => {
    const since = new Date('2026-09-23T11:31:00.000Z');
    await announceFixWaitingForRunner({
      id: 'fix-4', workspaceId: 'ws-1', ciRetryPrNumber: 7, context: { iteration: 2, maxIterations: 3 },
    }, since);
    const arg = (mockAppend.mock.calls[0] as unknown as [Record<string, any>])[0];
    expect(arg).toMatchObject({
      prNumber: 7,
      onlyIfPresent: true,
      entry: { kind: 'fix_waiting_runner', iteration: 2, maxIterations: 3, since: since.toISOString(), taskUrl: 'https://buildd.dev/app/tasks/fix-4' },
    });
  });

  it('does nothing for a task that is not a fix attempt, and never throws', async () => {
    await announceFixWaitingForRunner({ id: 't', workspaceId: 'ws-1' }, new Date());
    expect(mockAppend).not.toHaveBeenCalled();
    mockWorkspacesFindFirst.mockImplementationOnce(async () => { throw new Error('db down'); });
    await expect(announceFixWaitingForRunner({ id: 't', workspaceId: 'ws-1', ciRetryPrNumber: 7 }, new Date())).resolves.toBeUndefined();
  });
});
