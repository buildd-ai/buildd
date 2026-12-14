import { describe, expect, it } from 'bun:test';
import { summarizeTeamEmbeddingUsage, billedKeyOf, type TeamUsageRowIn } from './team-embedding-usage';

const NOW = new Date('2026-11-30T12:00:00Z');
const PRICES = { 'voyage-code-3': 0.18, 'text-embedding-3-large': 0.13 };

const row = (over: Partial<TeamUsageRowIn>): TeamUsageRowIn => ({
  day: '2026-11-30', embeddingProvider: 'voyage', keySource: 'byok', model: 'voyage-code-3',
  tokens: 1_000_000, estimatedTokens: 0, calls: 1, vectors: 10, ...over,
});

describe('billedKeyOf', () => {
  it("says whose key paid", () => {
    expect(billedKeyOf('platform', 'voyage')).toBe('buildd');
    expect(billedKeyOf('byok', 'voyage')).toBe('team');
    expect(billedKeyOf('endpoint', 'openrouter')).toBe('team');
    expect(billedKeyOf('unmetered', 'local_runner')).toBe('none');
    // An endpoint row with no picked provider: a deployment endpoint, or a row from before providers were recorded.
    expect(billedKeyOf('endpoint', '')).toBe('unknown');
  });
});

describe('summarizeTeamEmbeddingUsage', () => {
  it('totals the last 1, 7 and 30 UTC days, today included', () => {
    const u = summarizeTeamEmbeddingUsage('team-1', [
      row({ day: '2026-11-30' }),
      row({ day: '2026-11-24' }),
      row({ day: '2026-11-23' }), // 8 days back: 30d only
      row({ day: '2026-10-31' }), // 30 days back: outside every window
    ], NOW, PRICES);
    expect(u.windows['1d'].tokens).toBe(1_000_000);
    expect(u.windows['7d'].tokens).toBe(2_000_000);
    expect(u.windows['30d'].tokens).toBe(3_000_000);
    expect(u.windows['1d'].since).toBe('2026-11-30');
    expect(u.windows['7d'].since).toBe('2026-11-24');
    expect(u.windows['30d'].since).toBe('2026-11-01');
    expect(u.windows['30d']).toMatchObject({ requests: 3, vectors: 30 });
    expect(u.estimate).toBe(true);
  });

  it('prices known models, counts a free provider as 0, and reports unpriced tokens instead of guessing', () => {
    const u = summarizeTeamEmbeddingUsage('team-1', [
      row({ model: 'voyage-code-3', tokens: 1_000_000 }),
      row({ embeddingProvider: 'openrouter', keySource: 'endpoint', model: 'openai/text-embedding-3-large', tokens: 2_000_000, estimatedTokens: 500 }),
      row({ embeddingProvider: 'local_runner', keySource: 'unmetered', model: 'nomic-embed-text', tokens: 5_000_000 }),
      row({ embeddingProvider: 'litellm', keySource: 'endpoint', model: 'my-alias', tokens: 300 }),
    ], NOW, PRICES);
    const d = u.windows['1d'];
    expect(d.estimatedCostUsd).toBeCloseTo(0.18 + 0.26, 6);
    expect(d.unpricedTokens).toBe(300);
    expect(d.estimatedTokens).toBe(500);
    const or = u.byModel.find(m => m.embeddingProvider === 'openrouter')!;
    expect(or).toMatchObject({ billedKey: 'team', model: 'openai/text-embedding-3-large', tokens: 2_000_000, estimatedTokens: 500 });
    expect(or.estimatedCostUsd).toBeCloseTo(0.26, 6);
    expect(u.byModel.find(m => m.embeddingProvider === 'local_runner')).toMatchObject({ billedKey: 'none', estimatedCostUsd: 0 });
    expect(u.byModel.find(m => m.model === 'my-alias')).toMatchObject({ estimatedCostUsd: null });
  });

  it('a window with only unpriced paid tokens has no cost, not 0', () => {
    const u = summarizeTeamEmbeddingUsage('team-1', [row({ embeddingProvider: 'litellm', keySource: 'endpoint', model: 'x' })], NOW, PRICES);
    expect(u.windows['1d'].estimatedCostUsd).toBeNull();
    expect(u.windows['1d'].unpricedTokens).toBe(1_000_000);
  });

  it('an empty window is all zeros with cost 0', () => {
    const u = summarizeTeamEmbeddingUsage('team-1', [], NOW, PRICES);
    expect(u.windows['7d']).toMatchObject({ tokens: 0, requests: 0, vectors: 0, estimatedCostUsd: 0, unpricedTokens: 0 });
    expect(u.byModel).toEqual([]);
  });

  it('merges rows of one provider, key and model across days, largest first', () => {
    const u = summarizeTeamEmbeddingUsage('team-1', [
      row({ day: '2026-11-29', tokens: 10 }),
      row({ day: '2026-11-30', tokens: 20 }),
      row({ embeddingProvider: 'openai', keySource: 'endpoint', model: 'text-embedding-3-large', tokens: 100 }),
    ], NOW, PRICES);
    expect(u.byModel.map(m => [m.embeddingProvider, m.tokens])).toEqual([['openai', 100], ['voyage', 30]]);
  });
});
