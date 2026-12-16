/**
 * Unit tests for apps/web/src/lib/pacing-stall.ts
 *
 * The queue-stall route tests stub `createPacingProbe` wholesale, so this file
 * is where the probe's own contract lives: which inputs make it claim a task is
 * paced, and — more importantly — which make it decline to.
 *
 * Run: bun run scripts/run-unit-tests.ts apps/web/src/lib/pacing-stall.test.ts
 */

import { describe, it, expect, beforeEach, mock } from 'bun:test';

let teamAccounts: any[] = [];

mock.module('@buildd/core/db', () => ({
  db: { query: { accounts: { findMany: mock(() => Promise.resolve(teamAccounts)) } } },
}));
mock.module('@buildd/core/db/schema', () => ({
  accounts: { teamId: 'teamId', createdAt: 'createdAt' },
}));
mock.module('drizzle-orm', () => ({ eq: (a: unknown, b: unknown) => ({ a, b }) }));
// Today's real spend per account comes from worker rows, not accounts.totalCost
// (which nothing writes). Fixtures carry it as `spent`.
const daySpendReads: string[][] = [];
mock.module('@/lib/account-day-spend', () => ({
  getRealDaySpendByAccount: async (ids: string[]) => {
    daySpendReads.push(ids);
    return new Map(teamAccounts.filter(a => ids.includes(a.id)).map(a => [a.id, a.spent ?? 0]));
  },
}));

const { createPacingProbe } = await import('./pacing-stall');

const apiAccount = (over: Record<string, unknown> = {}) => ({
  id: 'a1', teamId: 'team-1', seatId: null, authType: 'api',
  totalCost: 0, spent: 96, maxCostPerDay: 100, ...over,
});

beforeEach(() => {
  teamAccounts = [];
  daySpendReads.length = 0;
});

describe('createPacingProbe', () => {
  // A subscription login is never a pause input: buildd keeps no model of it.
  it('declines for a subscription account, which has no spend signal', async () => {
    teamAccounts = [{ id: 'a1', teamId: 'team-1', seatId: null, authType: 'oauth', totalCost: 0, maxCostPerDay: null }];
    const r = await createPacingProbe().check({
      teamId: 'team-1', priority: 0, kind: null, explicitModel: null,
    });
    expect(r).toBeNull();
  });

  it('reports pacing for a priority-0 task on a team past its API-key cap', async () => {
    teamAccounts = [apiAccount()];

    const r = await createPacingProbe().check({
      teamId: 'team-1', priority: 0, kind: null, explicitModel: null,
    });

    expect(r).not.toBeNull();
    expect(r!.pct).toBeCloseTo(0.96, 2);
  });

  // Regression: pressure read accounts.totalCost, which nothing writes.
  it('reads pressure from today\'s real spend, not accounts.totalCost', async () => {
    teamAccounts = [apiAccount({ totalCost: 100, spent: 0 })];
    const r = await createPacingProbe().check({ teamId: 'team-1', priority: 0, kind: null, explicitModel: null });
    expect(r).toBeNull();
    expect(daySpendReads).toEqual([['a1']]);
  });

  it('reads spend only for API accounts with a daily cap, in one read', async () => {
    teamAccounts = [
      apiAccount({ id: 'a1', spent: 10 }),
      apiAccount({ id: 'a2', spent: 97 }),
      apiAccount({ id: 'a3', maxCostPerDay: null }),
      { id: 'a4', teamId: 'team-1', authType: 'oauth', totalCost: 0, maxCostPerDay: 100 },
    ];
    const r = await createPacingProbe().check({ teamId: 'team-1', priority: 0, kind: null, explicitModel: null });
    expect(r!.pct).toBeCloseTo(0.97, 2);
    expect(daySpendReads).toEqual([['a1', 'a2']]);
  });

  it('declines for a task carrying an explicit model, whatever the pressure', async () => {
    // The router returns explicit_override before the pause gate, so such a
    // task is never actually paced — reporting it as paced would misattribute
    // the most common re-queued-task stall to spend.
    teamAccounts = [apiAccount({ spent: 100 })];

    const r = await createPacingProbe().check({
      teamId: 'team-1', priority: 0, kind: null, explicitModel: 'claude-opus-4-6',
    });

    expect(r).toBeNull();
  });

  it('declines above priority 0, which the router downshifts rather than pauses', async () => {
    teamAccounts = [apiAccount({ spent: 100 })];

    const r = await createPacingProbe().check({
      teamId: 'team-1', priority: 8, kind: null, explicitModel: null,
    });

    expect(r).toBeNull();
  });

  it('declines for coordination work, which the router exempts from the pause', async () => {
    teamAccounts = [apiAccount({ spent: 100 })];

    const r = await createPacingProbe().check({
      teamId: 'team-1', priority: 0, kind: 'coordination', explicitModel: null,
    });

    expect(r).toBeNull();
  });

  it('declines when pressure is below the pause threshold', async () => {
    teamAccounts = [apiAccount({ spent: 10 })];

    const r = await createPacingProbe().check({
      teamId: 'team-1', priority: 0, kind: null, explicitModel: null,
    });

    expect(r).toBeNull();
  });

  it('declines without a team, since a provider window is team-scoped at minimum', async () => {
    teamAccounts = [apiAccount({ spent: 100 })];

    const r = await createPacingProbe().check({
      teamId: null, priority: 0, kind: null, explicitModel: null,
    });

    expect(r).toBeNull();
  });

  it('declines when the team has no accounts to measure', async () => {
    teamAccounts = [];

    const r = await createPacingProbe().check({
      teamId: 'team-1', priority: 0, kind: null, explicitModel: null,
    });

    expect(r).toBeNull();
  });

  it('ignores an unrecognised kind rather than throwing on it', async () => {
    // tasks.kind is plain text — its $type<> is compile-time only — and the
    // router indexes BASELINE[kind] directly, so an unknown value would throw
    // out of the probe and break the whole sweep.
    teamAccounts = [apiAccount({ spent: 100 })];

    const r = await createPacingProbe().check({
      teamId: 'team-1', priority: 0, kind: 'not-a-real-kind', explicitModel: null,
    });

    expect(r).not.toBeNull();
  });

  it('measures a team only once across repeated checks', async () => {
    teamAccounts = [apiAccount()];
    const probe = createPacingProbe();
    const { db } = await import('@buildd/core/db');
    // Delta, not an absolute: the mock is shared across this file's tests.
    const before = (db.query.accounts.findMany as any).mock.calls.length;

    await probe.check({ teamId: 'team-1', priority: 0, kind: null, explicitModel: null });
    await probe.check({ teamId: 'team-1', priority: 0, kind: null, explicitModel: null });

    expect((db.query.accounts.findMany as any).mock.calls.length - before).toBe(1);
  });
});
