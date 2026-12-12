/**
 * Rendering tests for worker→worker messages. Pure — no db, no mocks.
 *
 * Two things these guard, both of which shipped wrong once:
 *  - `path_released` used to say "merged … rebase" unconditionally, but claims
 *    are also released when a worker fails, when a PR is closed unmerged, and
 *    by the reaper — and on the happy path BEFORE the PR merges. Telling a
 *    waiter to rebase onto work that never landed is worse than silence.
 *  - the reply recipe used to render params that fail send_worker_message's
 *    schema, so an agent following it verbatim could not answer at all.
 */

import { describe, it, expect } from 'bun:test';
import { formatWorkerMessages, type WorkerMessage } from '../worker-message-format';

function released(reason?: string): WorkerMessage {
  return {
    id: 'msg-1',
    type: 'path_released',
    fromTaskId: 'task-holder',
    sentAt: '2026-09-05T00:00:00.000Z',
    hopCount: 0,
    body: {
      paths: ['packages/core/db/schema.ts'],
      releasedAt: '2026-09-05T00:00:00.000Z',
      ...(reason ? { reason } : {}),
    },
  };
}

describe('path_released rendering', () => {
  it('tells a waiter to rebase only when the work actually merged', () => {
    const out = formatWorkerMessages([released('merged')]);
    expect(out).toContain('packages/core/db/schema.ts');
    expect(out).toMatch(/rebase/i);
  });

  it('does NOT say merged or rebase when the PR is still open', () => {
    const out = formatWorkerMessages([released('pending_merge')]);
    expect(out).toMatch(/NOT merged/i);
    expect(out).toMatch(/do NOT rebase/i);
  });

  it('says nothing landed when the holder was abandoned', () => {
    const out = formatWorkerMessages([released('abandoned')]);
    expect(out).toMatch(/without merging/i);
    expect(out).toMatch(/do NOT rebase/i);
    expect(out).toMatch(/absent/i);
  });

  it('degrades to "confirm before you rebase" when the reason is missing', () => {
    const out = formatWorkerMessages([released()]);
    expect(out).toMatch(/unknown/i);
    expect(out).not.toMatch(/Your base moved/i);
  });
});

describe('reply recipe', () => {
  const question: WorkerMessage = {
    id: 'msg-7',
    type: 'question',
    fromTaskId: 'task-sender',
    sentAt: '2026-09-05T00:00:00.000Z',
    hopCount: 2,
    body: { text: 'Are you regenerating the drizzle journal?' },
  };

  it('renders a call that satisfies the tool schema', () => {
    const out = formatWorkerMessages([question]);
    // required by the schema, and previously absent
    expect(out).toContain('recipientTaskId: "task-sender"');
    // replyToMsgId belongs INSIDE body, not at the top level
    expect(out).toMatch(/body:\s*\{[^}]*replyToMsgId: "msg-7"/);
    expect(out).not.toMatch(/type: "answer", replyToMsgId/);
  });

  it('echoes hopCount so the loop cap keeps counting', () => {
    const out = formatWorkerMessages([question]);
    expect(out).toContain('hopCount: 2');
  });
});


describe('duplicate deliveries', () => {
  it('renders a message id once even if it was queued twice', () => {
    const out = formatWorkerMessages([released('merged'), released('merged')]);
    expect(out.match(/AGENT MESSAGE/g)?.length).toBe(1);
  });
});

describe('backward compatibility with removed message types', () => {
  it('old path_blocked_on_you message still formats as plain text without throwing', () => {
    const out = formatWorkerMessages([{
      id: 'msg-8',
      type: 'path_blocked_on_you' as any,
      fromTaskId: 'task-detector',
      sentAt: '2026-09-05T00:00:00.000Z',
      hopCount: 0,
      body: { overlappingPaths: ['apps/web/src/lib/foo.ts'], detectedByBranch: 'buildd/abc' },
    }]);
    expect(out).toBeTruthy();
    expect(out).toContain('AGENT MESSAGE');
  });
});

// /respond's interactive path: a person answering the session's own ask_human
// question. It must not read as another agent's message.
describe('human answer rendering', () => {
  const answer = (body: Record<string, unknown>): WorkerMessage => ({
    id: 'msg-a',
    type: 'answer',
    fromTaskId: 'task-self',
    toTaskId: 'task-self',
    fromWorkerId: null,
    sentAt: '2026-09-05T00:00:00.000Z',
    hopCount: 0,
    body,
  });

  it('names it a human answer to your question, with the question and the answer', () => {
    const out = formatWorkerMessages([answer({ source: 'human', text: 'Use JWT', question: 'Which auth?' })]);
    expect(out).toContain('HUMAN ANSWER');
    expect(out).toContain('Which auth?');
    expect(out).toContain('Use JWT');
    expect(out).not.toContain('AGENT MESSAGE');
  });

  it('renders without the question when it was withheld', () => {
    const out = formatWorkerMessages([answer({ source: 'human', text: 'Use JWT' })]);
    expect(out).toContain('HUMAN ANSWER');
    expect(out).toContain('Use JWT');
  });

  it('an agent answer still renders as an agent message', () => {
    const out = formatWorkerMessages([answer({ text: 'I land it in 5m' })]);
    expect(out).toContain('AGENT MESSAGE');
  });
});

describe('describeInjectedMessage: who a follow-up came from', () => {
  const { describeInjectedMessage } = require('../worker-message-format') as typeof import('../worker-message-format');

  // Mission History R-10 / AC-9: the kind and the TITLE of the sending task,
  // never "agent message ... from task <short id>".
  it('labels a path release from another task with its kind and the sending task\'s title', () => {
    const text = formatWorkerMessages([{ ...released('merged'), fromTaskTitle: 'Rework the schema (v2)' }]);
    expect(describeInjectedMessage(text)).toEqual({ source: 'agent', label: 'Path released by Rework the schema (v2)' });
  });

  it('labels a question and an answer from another task by the sender\'s title', () => {
    const q: WorkerMessage = { id: 'q1', type: 'question', fromTaskId: 'task-sender', fromTaskTitle: 'Add "quoted" auth', sentAt: '2026-09-05T00:00:00.000Z', hopCount: 0, body: { text: 'Which auth?' } };
    expect(describeInjectedMessage(formatWorkerMessages([q])).label).toBe('Question from Add "quoted" auth');
    const a: WorkerMessage = { ...q, id: 'a1', type: 'answer', body: { text: 'JWT' } };
    expect(describeInjectedMessage(formatWorkerMessages([a])).label).toBe('Answer from Add "quoted" auth');
  });

  it('never reads "agent message" or a bare id when the sender\'s title is known', () => {
    const text = formatWorkerMessages([{ ...released('merged'), fromTaskTitle: 'Rework the schema' }]);
    const { label } = describeInjectedMessage(text);
    expect(label).not.toMatch(/agent message/i);
    expect(label).not.toContain('task-hol');
  });

  it('falls back to the sender\'s short id only when an older envelope has no title', () => {
    const text = formatWorkerMessages([released('merged')]);
    expect(describeInjectedMessage(text)).toEqual({ source: 'agent', label: 'Path released by task task-hol' });
  });

  it('keeps several batched agent messages as one agent message', () => {
    const text = formatWorkerMessages([released('merged'), { ...released('abandoned'), id: 'msg-2' }]);
    expect(describeInjectedMessage(text).source).toBe('agent');
  });

  it('treats anything else as a person, without guessing', () => {
    expect(describeInjectedMessage('also update the docs')).toEqual({ source: 'user', label: 'User: also update the docs' });
  });

  it('does not call a person\'s text an agent message just because it mentions the marker mid-line', () => {
    expect(describeInjectedMessage('why does it say **AGENT MESSAGE** here?').source).toBe('user');
  });

  it('truncates a long person message', () => {
    expect(describeInjectedMessage('x'.repeat(100)).label).toBe(`User: ${'x'.repeat(30)}...`);
  });
});
