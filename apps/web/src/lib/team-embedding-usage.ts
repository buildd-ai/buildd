import type {
  EmbeddingBilledKey,
  EmbeddingUsageByModel,
  EmbeddingUsageTotals,
  TeamEmbeddingUsage,
} from '@buildd/shared';
import {
  embeddingPricePer1M,
  embeddingPriceTable,
  type EmbeddingPriceTable,
} from '@buildd/core/knowledge-store/embedding-prices';

/**
 * A team's embedding usage for the last 1, 7 and 30 UTC days, read from the
 * daily rows the spend guard settles for every embedder (voyage_usage_daily,
 * kind `embed`; packages/core/knowledge-store/voyage-guard.ts). Costs are
 * estimates from packages/core/knowledge-store/embedding-prices.ts.
 */

export const USAGE_WINDOWS = { '1d': 1, '7d': 7, '30d': 30 } as const;
type WindowKey = keyof typeof USAGE_WINDOWS;

export interface TeamUsageRowIn {
  day: string;
  /** voyage_usage_daily.embedding_provider ('' when not recorded). */
  embeddingProvider: string;
  keySource: string;
  model: string;
  tokens: number;
  estimatedTokens: number;
  calls: number;
  vectors: number;
}

/** Whose key a row's calls were billed to. */
export function billedKeyOf(keySource: string, embeddingProvider: string): EmbeddingBilledKey {
  if (keySource === 'platform') return 'buildd';
  if (keySource === 'byok') return 'team';
  if (keySource === 'unmetered') return 'none';
  // `endpoint`: a team pick always runs on the team's own provider credential.
  // With no provider recorded it is a deployment endpoint or an older row.
  if (keySource === 'endpoint' && embeddingProvider) return 'team';
  return 'unknown';
}

/** The first UTC day of an N-day window that includes today. */
function windowStart(now: Date, days: number): string {
  return new Date(now.getTime() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
}

/** Cost of one row: 0 when free, null when unpriced. */
function rowCost(r: TeamUsageRowIn, prices: EmbeddingPriceTable): { price: number | null; cost: number | null } {
  if (billedKeyOf(r.keySource, r.embeddingProvider) === 'none') return { price: 0, cost: 0 };
  const price = embeddingPricePer1M(r.model, prices);
  return { price, cost: price === null ? null : (r.tokens * price) / 1_000_000 };
}

function totals(rows: TeamUsageRowIn[], since: string, prices: EmbeddingPriceTable): EmbeddingUsageTotals {
  const t: EmbeddingUsageTotals = { since, tokens: 0, estimatedTokens: 0, requests: 0, vectors: 0, estimatedCostUsd: 0, unpricedTokens: 0 };
  let priced = 0;
  for (const r of rows) {
    if (r.day < since) continue;
    t.tokens += r.tokens;
    t.estimatedTokens += r.estimatedTokens;
    t.requests += r.calls;
    t.vectors += r.vectors;
    const { cost } = rowCost(r, prices);
    if (cost === null) t.unpricedTokens += r.tokens;
    else priced += cost;
  }
  // Unpriced tokens and nothing priced to show: the cost is unknown, not 0.
  t.estimatedCostUsd = t.unpricedTokens > 0 && priced === 0 ? null : priced;
  return t;
}

export function summarizeTeamEmbeddingUsage(
  teamId: string,
  rows: TeamUsageRowIn[],
  now: Date,
  prices: EmbeddingPriceTable,
): TeamEmbeddingUsage {
  const windows = Object.fromEntries(
    (Object.keys(USAGE_WINDOWS) as WindowKey[]).map(k => [k, totals(rows, windowStart(now, USAGE_WINDOWS[k]), prices)]),
  ) as TeamEmbeddingUsage['windows'];

  const since30 = windows['30d'].since;
  const merged = new Map<string, EmbeddingUsageByModel>();
  for (const r of rows) {
    if (r.day < since30) continue;
    const billedKey = billedKeyOf(r.keySource, r.embeddingProvider);
    const key = [r.embeddingProvider, billedKey, r.model].join('\u0000');
    const { price, cost } = rowCost(r, prices);
    const cur = merged.get(key);
    if (cur) {
      cur.tokens += r.tokens;
      cur.estimatedTokens += r.estimatedTokens;
      cur.requests += r.calls;
      cur.vectors += r.vectors;
      cur.estimatedCostUsd = cur.estimatedCostUsd === null || cost === null ? null : cur.estimatedCostUsd + cost;
    } else {
      merged.set(key, {
        embeddingProvider: r.embeddingProvider || null, billedKey, model: r.model,
        tokens: r.tokens, estimatedTokens: r.estimatedTokens, requests: r.calls, vectors: r.vectors,
        pricePer1MTokensUsd: price, estimatedCostUsd: cost,
      });
    }
  }
  const byModel = [...merged.values()].sort((a, b) => b.tokens - a.tokens || a.model.localeCompare(b.model));
  return { teamId, estimate: true, windows, byModel };
}

/** The usage of a workspace's team, or null when the workspace has no team. */
export async function loadWorkspaceEmbeddingUsage(
  workspaceId: string,
  now = new Date(),
  env: Record<string, string | undefined> = process.env,
): Promise<TeamEmbeddingUsage | null> {
  const [{ db }, { sql }] = await Promise.all([import('@buildd/core/db'), import('drizzle-orm')]);
  const team = await db.execute(sql`SELECT team_id::text AS team_id FROM workspaces WHERE id = ${workspaceId}::uuid AND team_id IS NOT NULL`);
  const teamId = (team.rows as Array<{ team_id: string }>)[0]?.team_id;
  if (!teamId) return null;
  const res = await db.execute(sql`
    SELECT day::text AS day, embedding_provider, key_source, model,
           SUM(tokens)::float8 AS tokens, SUM(estimated_tokens)::float8 AS estimated_tokens,
           SUM(calls)::float8 AS calls, SUM(vectors)::float8 AS vectors
    FROM voyage_usage_daily
    WHERE team_id = ${teamId}::uuid AND kind = 'embed' AND day >= ${windowStart(now, USAGE_WINDOWS['30d'])}::date
    GROUP BY day, embedding_provider, key_source, model
  `);
  const rows = (res.rows as Array<Record<string, unknown>>).map(r => ({
    day: String(r.day), embeddingProvider: String(r.embedding_provider ?? ''), keySource: String(r.key_source),
    model: String(r.model), tokens: Number(r.tokens), estimatedTokens: Number(r.estimated_tokens),
    calls: Number(r.calls), vectors: Number(r.vectors),
  }));
  return summarizeTeamEmbeddingUsage(teamId, rows, now, embeddingPriceTable(env));
}
