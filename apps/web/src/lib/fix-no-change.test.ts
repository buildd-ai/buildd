import { describe, it, expect, mock } from 'bun:test';
import {
  fixStartOf,
  fixMadeNoChange,
  nextAfterNoChange,
  handleFixNoChange,
  type FixNoChangeDeps,
  type FixNoChangeTask,
} from './fix-no-change';

const START = 'aaaaaaa1111111111111111111111111111111111';
const MOVED = 'bbbbbbb2222222222222222222222222222222222';

const reviewFix = (over: Partial<FixNoChangeTask> = {}): FixNoChangeTask => ({
  id: 'fix-1',
  workspaceId: 'ws-1',
  title: '[builder · after review #1] PR #7: feat: thing',
  deliveryId: null,
  reviewerRetryPrNumber: 7,
  reviewerRetryHeadSha: START,
  ciRetryPrNumber: null,
  ciRetryHeadSha: null,
  context: { iteration: 1, maxIterations: 3, failureContext: { summary: 'Rename the helper.', errorType: 'reviewer_request_changes' } },
  ...over,
});

const ciFix = (over: Partial<FixNoChangeTask> = {}): FixNoChangeTask => ({
  id: 'ci-1',
  workspaceId: 'ws-1',
  title: '[builder · after CI #1] feat: thing',
  deliveryId: null,
  reviewerRetryPrNumber: null,
  reviewerRetryHeadSha: null,
  ciRetryPrNumber: 7,
  ciRetryHeadSha: START,
  context: { iteration: 1, maxIterations: 3 },
  ...over,
});

describe('fixStartOf: the head a fix attempt started from', () => {
  it('reads a review fix from reviewerRetryHeadSha', () => {
    expect(fixStartOf(reviewFix())).toEqual({ family: 'review', prNumber: 7, startHeadSha: START, iteration: 1, maxIterations: 3 });
  });

  it('reads a CI fix from ciRetryHeadSha', () => {
    expect(fixStartOf(ciFix())).toEqual({ family: 'ci', prNumber: 7, startHeadSha: START, iteration: 1, maxIterations: 3 });
  });

  it('leaves a kernel-owned attempt to the kernel (AttemptEnded decides there)', () => {
    expect(fixStartOf(reviewFix({ deliveryId: 'd-1' }))).toBeNull();
  });

  it('is null for a fix with no recorded start head, and for an ordinary task', () => {
    expect(fixStartOf(reviewFix({ reviewerRetryHeadSha: null }))).toBeNull();
    expect(fixStartOf(reviewFix({ reviewerRetryPrNumber: null, reviewerRetryHeadSha: null }))).toBeNull();
  });
});

describe('fixMadeNoChange', () => {
  const start = fixStartOf(reviewFix())!;

  it('the live PR head still at the start head is no change', () => {
    expect(fixMadeNoChange(start, { liveHeadSha: START, localHeadSha: START })).toBe(true);
  });

  it('a moved live head is a change, whatever the runner reported', () => {
    expect(fixMadeNoChange(start, { liveHeadSha: MOVED, localHeadSha: START })).toBe(false);
  });

  it('with GitHub unreadable, the reported result head decides', () => {
    expect(fixMadeNoChange(start, { liveHeadSha: null, localHeadSha: START })).toBe(true);
    expect(fixMadeNoChange(start, { liveHeadSha: null, localHeadSha: MOVED })).toBe(false);
  });

  it('nothing known is not a claim of no change', () => {
    expect(fixMadeNoChange(start, { liveHeadSha: null, localHeadSha: null })).toBe(false);
  });
});

describe('nextAfterNoChange', () => {
  it('a review fix with fixes left queues the next one', () => {
    expect(nextAfterNoChange(fixStartOf(reviewFix())!)).toBe('requeue');
  });

  it('the last review fix goes to a person', () => {
    expect(nextAfterNoChange(fixStartOf(reviewFix({ context: { iteration: 3, maxIterations: 3 } }))!)).toBe('escalate');
  });

  it('a CI fix files nothing more on the same head: the CI-red sweep hands that head to a person', () => {
    expect(nextAfterNoChange(fixStartOf(ciFix())!)).toBe('none');
  });
});

function deps(over: Partial<FixNoChangeDeps> = {}) {
  const calls: Array<[string, unknown]> = [];
  const d: FixNoChangeDeps = {
    readLive: mock(async () => ({ open: true, headSha: START })),
    recordNoChange: mock(async (p) => { calls.push(['record', p]); }),
    announce: mock(async (p) => { calls.push(['announce', p]); }),
    escalate: mock(async (p) => { calls.push(['escalate', p]); }),
    requeue: mock(async (p) => { calls.push(['requeue', p]); return { id: 'fix-2', title: '[builder · after review #2] PR #7: feat: thing' }; }),
    ...over,
  };
  return { d, calls };
}

describe('handleFixNoChange', () => {
  it('a review fix that completed on the head it started from is recorded as no change and the next fix is queued', async () => {
    const { d, calls } = deps();
    const out = await handleFixNoChange({ task: reviewFix(), localHeadSha: START, summary: 'Salvaged the prior commit; nothing to push.' }, d);
    expect(out).toEqual({ kind: 'requeued', nextTaskId: 'fix-2' });

    const record = calls.find(([k]) => k === 'record')![1] as { mismatch: { kind: string; detail: string } };
    expect(record.mismatch.kind).toBe('fix_head_unchanged');
    expect(record.mismatch.detail).toContain('aaaaaaa');

    const announced = calls.filter(([k]) => k === 'announce').map(([, p]) => (p as { entry: Record<string, unknown> }).entry);
    expect(announced[0]).toMatchObject({ kind: 'fix_no_change', iteration: 1, maxIterations: 3, note: 'Salvaged the prior commit; nothing to push.' });
    expect(announced[1]).toMatchObject({ kind: 'review_changes_requested', iteration: 2, maxIterations: 3, taskTitle: '[builder · after review #2] PR #7: feat: thing' });
    expect(d.escalate).not.toHaveBeenCalled();
    // Recorded before anything else, so the attempt never reads as a success.
    expect(calls[0][0]).toBe('record');
  });

  it('the last review fix making no change escalates to a person, and queues nothing', async () => {
    const { d, calls } = deps();
    const out = await handleFixNoChange({ task: reviewFix({ context: { iteration: 3, maxIterations: 3 } }), localHeadSha: START, summary: 'Nothing to do.' }, d);
    expect(out).toEqual({ kind: 'escalated' });
    expect(d.requeue).not.toHaveBeenCalled();
    const announced = calls.filter(([k]) => k === 'announce').map(([, p]) => (p as { entry: Record<string, unknown> }).entry);
    expect(announced.map((e) => e.kind)).toEqual(['fix_no_change', 'review_escalated']);
    expect(announced[1].detail).toBe('after 3 fixes · no change');
  });

  it('a fix whose head moved is left alone', async () => {
    const { d } = deps({ readLive: mock(async () => ({ open: true, headSha: MOVED })) });
    expect(await handleFixNoChange({ task: reviewFix(), localHeadSha: MOVED, summary: 'Done.' }, d)).toEqual({ kind: 'changed' });
    expect(d.recordNoChange).not.toHaveBeenCalled();
    expect(d.announce).not.toHaveBeenCalled();
  });

  it('a PR that is no longer open records the no change but queues no fix', async () => {
    const { d } = deps({ readLive: mock(async () => ({ open: false, headSha: START })) });
    const out = await handleFixNoChange({ task: reviewFix(), localHeadSha: START, summary: 'x' }, d);
    expect(out).toEqual({ kind: 'recorded' });
    expect(d.requeue).not.toHaveBeenCalled();
    expect(d.escalate).not.toHaveBeenCalled();
  });

  it('a requeue another completion already made is not announced twice', async () => {
    const { d, calls } = deps({ requeue: mock(async () => null) });
    const out = await handleFixNoChange({ task: reviewFix(), localHeadSha: START, summary: 'x' }, d);
    expect(out).toEqual({ kind: 'recorded' });
    expect(calls.filter(([k]) => k === 'announce').map(([, p]) => (p as { entry: { kind: string } }).entry.kind)).toEqual(['fix_no_change']);
  });

  it('a CI fix that made no change says so, and files no second fix on the same head', async () => {
    const { d, calls } = deps();
    const out = await handleFixNoChange({ task: ciFix(), localHeadSha: START, summary: 'Could not reproduce.' }, d);
    expect(out).toEqual({ kind: 'recorded' });
    expect(d.requeue).not.toHaveBeenCalled();
    expect(calls.filter(([k]) => k === 'announce').map(([, p]) => (p as { entry: { kind: string } }).entry.kind)).toEqual(['fix_no_change']);
  });

  it('a kernel-owned attempt and an ordinary task are not touched', async () => {
    const { d } = deps();
    expect(await handleFixNoChange({ task: reviewFix({ deliveryId: 'd-1' }), localHeadSha: START, summary: null }, d)).toEqual({ kind: 'not_fix' });
    expect(d.readLive).not.toHaveBeenCalled();
  });
});
