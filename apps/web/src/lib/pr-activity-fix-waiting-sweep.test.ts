import { describe, it, expect, mock, beforeEach } from 'bun:test';

// A CI-fix task sat pending, never claimed, for a long time and nothing on the
// PR said it was waiting for a runner. The sweep says so once per task.

let selected: any[] = [];
let lostCas = new Set<string>();
const stamped: string[] = [];

mock.module('@buildd/core/db', () => ({
  db: {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => selected }) }) }),
    update: () => ({
      set: () => ({
        where: (w: { id: string }) => ({
          returning: async () => {
            if (lostCas.has(w.id)) return [];
            stamped.push(w.id);
            return [{ id: w.id }];
          },
        }),
      }),
    }),
  },
}));
mock.module('drizzle-orm', () => ({
  and: (...c: any[]) => c.find((x: any) => x?.id) ?? { c },
  eq: (_a: any, b: any) => ({ id: b }),
  or: (...c: any[]) => ({ c }),
  isNull: (a: any) => ({ a }),
  isNotNull: (a: any) => ({ a }),
  lt: (a: any, b: any) => ({ a, b }),
  sql: Object.assign((..._a: any[]) => ({}), { raw: () => ({}) }),
}));
mock.module('@buildd/core/db/schema', () => ({
  tasks: {
    id: 'id', workspaceId: 'workspaceId', title: 'title', status: 'status', claimedAt: 'claimedAt', startAt: 'startAt',
    createdAt: 'createdAt', ciRetryPrNumber: 'ciRetryPrNumber', reviewerRetryPrNumber: 'reviewerRetryPrNumber', context: 'context',
  },
}));
const announced: Array<{ id: string; since: Date }> = [];
mock.module('@/lib/pr-activity-fix-claimed', () => ({
  announceFixWaitingForRunner: async (task: { id: string }, since: Date) => { announced.push({ id: task.id, since }); },
}));

const { isFixWaitingForRunner, sweepFixesWaitingForRunner, FIX_WAITING_THRESHOLD_MS, FIX_WAITING_ANNOUNCED_KEY } = await import('./pr-activity-fix-waiting-sweep');

const NOW = new Date('2026-09-23T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const row = (over: Record<string, unknown> = {}) => ({
  id: 'fix-1', workspaceId: 'ws-1', title: '[builder · after CI #1] Fix it', status: 'pending', claimedAt: null, startAt: null,
  createdAt: ago(FIX_WAITING_THRESHOLD_MS + 60_000), ciRetryPrNumber: 7, reviewerRetryPrNumber: null,
  context: { iteration: 1, maxIterations: 3 }, ...over,
});

beforeEach(() => {
  selected = [];
  lostCas = new Set();
  stamped.length = 0;
  announced.length = 0;
});

describe('isFixWaitingForRunner', () => {
  it('a CI or review fix pending and unclaimed past the threshold is waiting', () => {
    expect(isFixWaitingForRunner(row() as any, NOW)).toBe(true);
    expect(isFixWaitingForRunner(row({ ciRetryPrNumber: null, reviewerRetryPrNumber: 9 }) as any, NOW)).toBe(true);
  });

  it('not yet past the threshold, claimed, not a fix, deferred or already announced: not waiting', () => {
    expect(isFixWaitingForRunner(row({ createdAt: ago(FIX_WAITING_THRESHOLD_MS - 60_000) }) as any, NOW)).toBe(false);
    expect(isFixWaitingForRunner(row({ claimedAt: ago(1000) }) as any, NOW)).toBe(false);
    expect(isFixWaitingForRunner(row({ status: 'in_progress' }) as any, NOW)).toBe(false);
    expect(isFixWaitingForRunner(row({ ciRetryPrNumber: null }) as any, NOW)).toBe(false);
    expect(isFixWaitingForRunner(row({ startAt: new Date(NOW.getTime() + 60_000) }) as any, NOW)).toBe(false);
    expect(isFixWaitingForRunner(row({ context: { [FIX_WAITING_ANNOUNCED_KEY]: ago(1000).toISOString() } }) as any, NOW)).toBe(false);
  });
});

describe('sweepFixesWaitingForRunner', () => {
  it('announces each waiting fix once, since it was queued, after stamping it', async () => {
    const created = ago(FIX_WAITING_THRESHOLD_MS + 60_000);
    selected = [row({ createdAt: created })];
    expect(await sweepFixesWaitingForRunner(NOW)).toBe(1);
    expect(stamped).toEqual(['fix-1']);
    expect(announced).toEqual([{ id: 'fix-1', since: created }]);
  });

  it('a row another run (or a claim) took first is skipped', async () => {
    selected = [row({ id: 'a' }), row({ id: 'b' })];
    lostCas = new Set(['a']);
    expect(await sweepFixesWaitingForRunner(NOW)).toBe(1);
    expect(announced.map((a) => a.id)).toEqual(['b']);
  });

  it('a failing read never throws out of maintenance', async () => {
    selected = null as any;
    await expect(sweepFixesWaitingForRunner(NOW)).resolves.toBe(0);
  });
});
