import { db } from '@buildd/core/db';
import { workers } from '@buildd/core/db/schema';
import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { startOfUtcDay } from '@buildd/core/wall-fallback';

/**
 * Today's real (per-token) spend for an `api` account: what its
 * `maxCostPerDay` bounds, and what the claim router reads as `dailyBudgetPct`.
 *
 * Summed from the worker rows each session's cost is already written to, so
 * there is no counter to keep in step. `accounts.totalCost` was meant to be
 * that counter, but nothing ever wrote or reset it, so the daily gate never
 * tripped. Only `real` rows count, the same basis as the team monthly budget
 * (`getRealMonthSpendUsd`): subscription usage valued at list price is not
 * money spent. The day is the UTC day (`startOfUtcDay`, the subscription
 * fallback cap's day), as the budget's month is the UTC month. A worker counts
 * toward the day it started, like the monthly sum.
 */
function sinceUtcMidnight(now: Date) {
  return gte(sql`COALESCE(${workers.startedAt}, ${workers.createdAt})`, startOfUtcDay(now));
}

/** One account's real spend since UTC midnight, in one aggregate read. */
export async function getAccountRealDaySpendUsd(accountId: string, now: Date = new Date()): Promise<number> {
  const [row] = await db
    .select({ spend: sql<string>`COALESCE(SUM(${workers.costUsd}), '0')` })
    .from(workers)
    .where(and(
      eq(workers.accountId, accountId),
      eq(workers.costBasis, 'real'),
      sinceUtcMidnight(now),
    ));
  return parseFloat(row?.spend ?? '0') || 0;
}

/** Several accounts' real spend since UTC midnight, in one grouped read. */
export async function getRealDaySpendByAccount(accountIds: string[], now: Date = new Date()): Promise<Map<string, number>> {
  if (accountIds.length === 0) return new Map();
  const rows = await db
    .select({ accountId: workers.accountId, spend: sql<string>`COALESCE(SUM(${workers.costUsd}), '0')` })
    .from(workers)
    .where(and(
      inArray(workers.accountId, accountIds),
      eq(workers.costBasis, 'real'),
      sinceUtcMidnight(now),
    ))
    .groupBy(workers.accountId);
  return new Map(rows.map(r => [r.accountId as string, parseFloat(r.spend ?? '0') || 0]));
}
