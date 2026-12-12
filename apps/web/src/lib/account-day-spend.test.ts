/**
 * Today's real spend for an `api` account: the figure the claim route's daily
 * cost gate (`maxCostPerDay`) and the router's `dailyBudgetPct` read. It is
 * summed from worker rows, because nothing ever wrote `accounts.totalCost`.
 */
import { describe, it, expect, mock, beforeEach } from 'bun:test';

let rows: unknown[] = [];
const whereCalls: unknown[] = [];
const chain = {
  where: mock((w: unknown) => {
    whereCalls.push(w);
    return Object.assign(Promise.resolve(rows), { groupBy: () => Promise.resolve(rows) });
  }),
};
mock.module('@buildd/core/db', () => ({
  db: { select: mock(() => ({ from: mock(() => chain) })) },
}));
mock.module('@buildd/core/db/schema', () => ({
  workers: {
    accountId: 'workers.accountId', costUsd: 'workers.costUsd', costBasis: 'workers.costBasis',
    startedAt: 'workers.startedAt', createdAt: 'workers.createdAt',
  },
}));
mock.module('drizzle-orm', () => ({
  and: (...args: any[]) => ({ type: 'and', args }),
  eq: (f: any, v: any) => ({ type: 'eq', f, v }),
  gte: (f: any, v: any) => ({ type: 'gte', f, v }),
  inArray: (f: any, v: any) => ({ type: 'inArray', f, v }),
  sql: (strings: TemplateStringsArray, ...vals: any[]) => ({ type: 'sql', strings: [...strings], vals }),
}));

const { getAccountRealDaySpendUsd, getRealDaySpendByAccount } = await import('./account-day-spend');

beforeEach(() => { rows = []; whereCalls.length = 0; });

describe('getAccountRealDaySpendUsd', () => {
  it('sums the account\'s real worker cost since UTC midnight', async () => {
    rows = [{ spend: '12.345' }];
    const spend = await getAccountRealDaySpendUsd('account-1', new Date('2026-12-12T15:00:00Z'));
    expect(spend).toBeCloseTo(12.345);
    const where = JSON.stringify(whereCalls[0]);
    expect(where).toContain('"f":"workers.accountId","v":"account-1"');
    expect(where).toContain('"f":"workers.costBasis","v":"real"');
    expect(where).toContain('2026-12-12T00:00:00.000Z');
  });

  it('starts the day at UTC midnight, not 24 hours back', async () => {
    await getAccountRealDaySpendUsd('account-1', new Date('2026-12-13T00:30:00Z'));
    expect(JSON.stringify(whereCalls[0])).toContain('2026-12-13T00:00:00.000Z');
  });

  it('is 0 when there are no rows', async () => {
    expect(await getAccountRealDaySpendUsd('account-1')).toBe(0);
  });
});

describe('getRealDaySpendByAccount', () => {
  it('reads every account in one grouped query', async () => {
    rows = [{ accountId: 'a1', spend: '3' }, { accountId: 'a2', spend: '0.5' }];
    const byAccount = await getRealDaySpendByAccount(['a1', 'a2', 'a3']);
    expect(whereCalls).toHaveLength(1);
    expect(byAccount.get('a1')).toBe(3);
    expect(byAccount.get('a2')).toBe(0.5);
    expect(byAccount.get('a3') ?? 0).toBe(0);
  });

  it('does not query for no accounts', async () => {
    expect((await getRealDaySpendByAccount([])).size).toBe(0);
    expect(whereCalls).toHaveLength(0);
  });
});
