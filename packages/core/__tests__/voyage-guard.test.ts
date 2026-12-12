import { describe, expect, it } from 'bun:test';
import { createVoyageGuard, type VoyageGuardDeps, type VoyageRequest } from '../knowledge-store/voyage-guard';
import { PAID_VOYAGE_EMBED_TOKENS } from '../voyage-budget';

const ON = { VOYAGE_BUDGET_ENFORCED: '1' };

const req = (over: Partial<VoyageRequest> = {}): VoyageRequest => ({
  namespace: 'ws-1:code',
  caller: 'test',
  kind: 'embed',
  model: 'voyage-code-3',
  estimatedTokens: 100,
  inputType: 'document',
  ...over,
});

function harness(over: Partial<VoyageGuardDeps> = {}) {
  const calls = {
    reserve: [] as Array<{ teamId: string; kind: string; tokens: number; cap: number | null }>,
    settle: [] as Array<{ delta: number; tokens: number; corpus: string; caller: string; model: string; teamId: string; keySource: string }>,
    denied: [] as string[],
    traced: [] as Array<Record<string, unknown>>,
  };
  const deps: VoyageGuardDeps = {
    env: ON,
    now: () => new Date('2026-11-05T00:00:00Z'),
    resolveTeam: async () => ({ teamId: 'team-1', plan: 'pro' }),
    resolveOwnKey: async () => null,
    reserve: async r => { calls.reserve.push(r); return true; },
    settle: async s => { calls.settle.push(s); },
    markDenied: async d => { calls.denied.push(d.kind); },
    trace: t => { calls.traced.push(t as unknown as Record<string, unknown>); },
    // The platform rerank switch is on here: these tests predate it. Its own tests live in platform-rerank-switch.test.ts.
    platformRerankOn: async () => true,
    ...over,
  };
  return { guard: createVoyageGuard(deps), calls };
}

const FREE = { resolveTeam: async () => ({ teamId: 'team-1', plan: 'free' }) };

describe('voyage guard: paid plan within its allowance', () => {
  it('reserves against the fair-use allowance, on the platform key', async () => {
    const { guard, calls } = harness();
    const permit = await guard.admit(req());
    expect(permit?.apiKey).toBeUndefined();
    expect(calls.reserve[0]).toMatchObject({ teamId: 'team-1', kind: 'embed', tokens: 100, cap: PAID_VOYAGE_EMBED_TOKENS });
  });

  it('replaces the estimate with real usage, tagged for attribution', async () => {
    const { guard, calls } = harness();
    (await guard.admit(req({ caller: 'recall' })))!.settle(40);
    await Promise.resolve();
    expect(calls.settle[0]).toMatchObject({
      teamId: 'team-1', delta: -60, tokens: 40, corpus: 'code', caller: 'recall', model: 'voyage-code-3', keySource: 'platform',
    });
    expect(calls.traced[0]).toMatchObject({ teamId: 'team-1', corpus: 'code', caller: 'recall', model: 'voyage-code-3', tokens: 40, keySource: 'platform', outcome: 'ok' });
  });

  it('refunds the whole reservation when the call failed', async () => {
    const { guard, calls } = harness();
    (await guard.admit(req()))!.settle(0);
    await Promise.resolve();
    expect(calls.settle[0]).toMatchObject({ delta: -100, tokens: 0 });
  });

  it('never lets a settle failure reach the caller', async () => {
    const { guard } = harness({ settle: async () => { throw new Error('db down'); } });
    const permit = await guard.admit(req());
    expect(() => permit!.settle(10)).not.toThrow();
    await new Promise(r => setTimeout(r, 0));
  });
});

describe('voyage guard: paid plan over its allowance', () => {
  it('denies, and records the denial', async () => {
    const { guard, calls } = harness({ reserve: async () => false });
    expect(await guard.admit(req())).toBeNull();
    expect(calls.denied).toEqual(['embed']);
    expect(calls.traced[0]).toMatchObject({ outcome: 'denied', corpus: 'code' });
  });

  it('applies to rerank the same way', async () => {
    const { guard, calls } = harness({ reserve: async () => false });
    expect(await guard.admit(req({ kind: 'rerank', model: 'rerank-2.5', inputType: undefined }))).toBeNull();
    expect(calls.denied).toEqual(['rerank']);
  });

  it('denies a single call bigger than the whole allowance without touching the counter', async () => {
    const { guard, calls } = harness();
    expect(await guard.admit(req({ estimatedTokens: PAID_VOYAGE_EMBED_TOKENS + 1 }))).toBeNull();
    expect(calls.reserve).toEqual([]);
  });

  it('gives query embeddings a higher ceiling than documents', async () => {
    const { guard, calls } = harness();
    await guard.admit(req({ inputType: 'query' }));
    expect(calls.reserve[0].cap!).toBeGreaterThan(PAID_VOYAGE_EMBED_TOKENS);
  });
});

describe('voyage guard: free plan', () => {
  it('makes no platform-key call for embed, rerank or query', async () => {
    const { guard } = harness(FREE);
    expect(await guard.admit(req())).toBeNull();
    expect(await guard.admit(req({ inputType: 'query' }))).toBeNull();
    expect(await guard.admit(req({ kind: 'rerank', model: 'rerank-2.5', inputType: undefined }))).toBeNull();
  });

  it('writes nothing for what is its normal state', async () => {
    const { guard, calls } = harness(FREE);
    await guard.admit(req());
    expect(calls.reserve).toEqual([]);
    expect(calls.denied).toEqual([]);
    expect(calls.traced[0]).toMatchObject({ outcome: 'denied', keySource: 'platform' });
  });
});

describe('voyage guard: the team\'s own key', () => {
  const OWN = { resolveOwnKey: async () => 'team-key' };

  it('runs a free team on its own key', async () => {
    const { guard } = harness({ ...FREE, ...OWN });
    expect((await guard.admit(req()))?.apiKey).toBe('team-key');
  });

  it('runs rerank on it too', async () => {
    const { guard } = harness({ ...FREE, ...OWN });
    expect((await guard.admit(req({ kind: 'rerank', model: 'rerank-2.5', inputType: undefined })))?.apiKey).toBe('team-key');
  });

  it('wins over the platform allowance on a paid plan', async () => {
    const { guard, calls } = harness(OWN);
    expect((await guard.admit(req()))?.apiKey).toBe('team-key');
    expect(calls.reserve).toEqual([]);
  });

  it('records usage as byok and leaves the allowance alone', async () => {
    const { guard, calls } = harness({ ...FREE, ...OWN });
    (await guard.admit(req()))!.settle(40);
    await Promise.resolve();
    expect(calls.settle[0]).toMatchObject({ keySource: 'byok', tokens: 40, delta: 0 });
    expect(calls.traced[0]).toMatchObject({ keySource: 'byok', outcome: 'ok' });
  });

  it('counts an unreadable key as no key: free stops, paid stays on the platform', async () => {
    const broken = { resolveOwnKey: async () => { throw new Error('decrypt failed'); } };
    expect(await harness({ ...FREE, ...broken }).guard.admit(req())).toBeNull();
    const paid = await harness(broken).guard.admit(req());
    expect(paid).not.toBeNull();
    expect(paid?.apiKey).toBeUndefined();
  });
});

describe('voyage guard: failing closed', () => {
  const lookupFails = async () => { throw new Error('neon blip'); };

  it('makes no platform call when the plan lookup fails', async () => {
    const { guard } = harness({ resolveTeam: lookupFails });
    expect(await guard.admit(req())).toBeNull();
  });

  it('makes no platform call when the namespace owner matches no team', async () => {
    const { guard } = harness({ resolveTeam: async () => null });
    expect(await guard.admit(req())).toBeNull();
  });

  it('does not fall back to an expired plan, even a paid one', async () => {
    let fail = false;
    let now = new Date('2026-11-05T00:00:00Z');
    const { guard } = harness({
      now: () => now,
      resolveTeam: async () => {
        if (fail) throw new Error('neon blip');
        return { teamId: 'team-1', plan: 'pro' };
      },
    });
    expect(await guard.admit(req())).not.toBeNull();
    fail = true;
    now = new Date('2026-11-05T01:00:00Z');
    expect(await guard.admit(req())).toBeNull();
  });

  it('a known paid plan proceeds when only the counter write fails', async () => {
    const { guard } = harness({ reserve: async () => { throw new Error('neon blip'); } });
    expect(await guard.admit(req())).not.toBeNull();
  });
});

describe('voyage guard: metering without enforcement', () => {
  it('passes a null cap, so nothing is refused', async () => {
    const { guard, calls } = harness({ env: {} });
    expect(await guard.admit(req())).not.toBeNull();
    expect(calls.reserve[0].cap).toBeNull();
  });

  it('lets a free team through on the platform key', async () => {
    const { guard } = harness({ ...FREE, env: {} });
    expect(await guard.admit(req())).not.toBeNull();
  });

  it('lets the call through when lookup fails', async () => {
    const { guard } = harness({ env: {}, resolveTeam: async () => { throw new Error('x'); } });
    const permit = await guard.admit(req());
    expect(permit).not.toBeNull();
    expect(() => permit!.settle(5)).not.toThrow();
  });

  it('keeps an exempt team metered and uncapped', async () => {
    const { guard, calls } = harness({ ...FREE, env: { ...ON, VOYAGE_BUDGET_EXEMPT_TEAMS: 'team-1' } });
    expect(await guard.admit(req())).not.toBeNull();
    expect(calls.reserve[0].cap).toBeNull();
  });
});

describe('voyage guard: team resolution is cached', () => {
  it('looks a namespace owner up once inside the TTL', async () => {
    let lookups = 0;
    const { guard } = harness({ resolveTeam: async () => { lookups++; return { teamId: 'team-1', plan: 'pro' }; } });
    await guard.admit(req());
    await guard.admit(req({ namespace: 'ws-1:docs' }));
    expect(lookups).toBe(1);
  });
});

// An OpenAI-compatible endpoint goes through the same admit/settle, with its
// provider recorded; no Voyage allowance, key or switch applies to it.
describe('voyage guard: openai_compat embedding endpoint', () => {
  const ep = (over: Partial<VoyageRequest> = {}) => req({ model: 'qwen3-embedding', provider: 'openai_compat', ...over });

  it('admits without reserving a Voyage allowance, even on Free with enforcement on', async () => {
    const { guard, calls } = harness({ ...FREE, resolveOwnKey: async () => 'team-voyage-key', platformRerankOn: async () => false });
    const permit = await guard.admit(ep());
    expect(permit).not.toBeNull();
    expect(permit!.apiKey).toBeUndefined();
    expect(calls.reserve).toEqual([]);
    expect(calls.denied).toEqual([]);
  });

  it('settles into the daily attribution as `endpoint`, with the provider traced', async () => {
    const { guard, calls } = harness();
    (await guard.admit(ep({ caller: 'recall' })))!.settle(42);
    await Promise.resolve();
    expect(calls.settle[0]).toMatchObject({ teamId: 'team-1', delta: 0, tokens: 42, model: 'qwen3-embedding', corpus: 'code', caller: 'recall', keySource: 'endpoint' });
    expect(calls.traced[0]).toMatchObject({ provider: 'openai_compat', keySource: 'endpoint', tokens: 42, outcome: 'ok' });
  });

  it('records a free endpoint as `unmetered`', async () => {
    const { guard, calls } = harness();
    (await guard.admit(ep({ unmetered: true })))!.settle(5);
    await Promise.resolve();
    expect(calls.settle[0]).toMatchObject({ keySource: 'unmetered', tokens: 5 });
    expect(calls.traced[0]).toMatchObject({ provider: 'openai_compat', keySource: 'unmetered' });
  });

  it('traces a failed call and one with no team, writing no row', async () => {
    const { guard, calls } = harness({ resolveTeam: async () => null });
    (await guard.admit(ep()))!.settle(9);
    const { guard: g2, calls: c2 } = harness();
    (await g2.admit(ep()))!.settle(0);
    await Promise.resolve();
    expect(calls.settle).toEqual([]);
    expect(calls.traced[0]).toMatchObject({ teamId: null, provider: 'openai_compat', outcome: 'ok' });
    expect(c2.settle).toEqual([]);
    expect(c2.traced[0]).toMatchObject({ outcome: 'failed' });
  });

  it('a Voyage request with no provider is traced as voyage', async () => {
    const { guard, calls } = harness();
    (await guard.admit(req()))!.settle(1);
    expect(calls.traced[0]).toMatchObject({ provider: 'voyage', keySource: 'platform' });
  });
});

// Usage attribution: which provider's key paid, how many vectors came back, and
// how much of the token count was estimated rather than reported.
describe('voyage guard: usage detail', () => {
  it('records a Voyage call as provider voyage, with vectors and no estimate', async () => {
    const { guard, calls } = harness();
    (await guard.admit(req()))!.settle(40, { vectors: 3, estimatedTokens: 0 });
    await Promise.resolve();
    expect(calls.settle[0]).toMatchObject({ embeddingProvider: 'voyage', vectors: 3, estimatedTokens: 0, tokens: 40 });
  });

  it("records an endpoint call under the team's picked provider", async () => {
    const { guard, calls } = harness();
    (await guard.admit(req({ provider: 'openai_compat', vendor: 'openrouter', model: 'openai/text-embedding-3-large' })))!
      .settle(12, { vectors: 2, estimatedTokens: 12 });
    await Promise.resolve();
    expect(calls.settle[0]).toMatchObject({ embeddingProvider: 'openrouter', keySource: 'endpoint', vectors: 2, estimatedTokens: 12, tokens: 12 });
  });

  it('an endpoint with no picked provider (deployment env) records an empty provider', async () => {
    const { guard, calls } = harness();
    (await guard.admit(req({ provider: 'openai_compat' })))!.settle(5);
    await Promise.resolve();
    expect(calls.settle[0]).toMatchObject({ embeddingProvider: '', vectors: 0, estimatedTokens: 0 });
  });

  it('a local runner call is recorded as local_runner', async () => {
    const { guard, calls } = harness();
    (await guard.admit(req({ provider: 'local_runner', unmetered: true })))!.settle(5, { vectors: 1 });
    await Promise.resolve();
    expect(calls.settle[0]).toMatchObject({ embeddingProvider: 'local_runner', keySource: 'unmetered', vectors: 1 });
  });

  it('caps the estimated share at the settled tokens', async () => {
    const { guard, calls } = harness();
    (await guard.admit(req({ provider: 'openai_compat' })))!.settle(5, { vectors: 1, estimatedTokens: 50 });
    await Promise.resolve();
    expect(calls.settle[0]).toMatchObject({ tokens: 5, estimatedTokens: 5 });
  });
});
