import { describe, expect, it } from 'bun:test';
import { createPolicyClient, remotePolicy } from './client';
import { DEFAULT_SUBSCRIPTION_POLICY } from './defaults';
import { parsePolicyDecision, parsePolicyRequest, validateModelPolicy } from './protocol';
import { resolveModelPolicy } from './resolve';
import { KIT_TIERS, SUBSCRIPTION_PROVIDERS, type ModelPolicy } from './types';

const answer = (over: Record<string, unknown>) => new Response(JSON.stringify({
  provider: 'anthropic', model: 'remote', effort: null, policyVersion: '9', planId: 'pl_1', surface: 'coding', tier: 'standard', source: 'tier', ...over,
}), { status: 200 });

const seat: ModelPolicy = {
  version: 'sub-1',
  tiers: { standard: { provider: 'openrouter', model: 'api-standard' } },
  experiments: [{ key: 'x', mode: 'pinned', tier: 'standard', arms: [{ name: 'a', route: { provider: 'openrouter', model: 'api-pinned' } }] }],
  subscription: {
    tiers: {
      standard: [{ provider: 'anthropic', model: 'seat-sonnet' }, { provider: 'openai-codex', model: 'seat-codex', effort: 'medium' }],
    },
    overrides: [
      { match: { app: 'app2' }, tier: 'standard', routes: [{ provider: 'openai-codex', model: 'app2-codex' }] },
      { match: { app: 'app2', workspaceId: 'ws1' }, tier: 'standard', routes: [{ provider: 'anthropic', model: 'ws1-claude' }] },
    ],
  },
};

describe('billing: subscription', () => {
  it('resolves the subscription chain: primary route plus ordered fallbacks', () => {
    const d = resolveModelPolicy(seat, { surface: 'coding', tier: 'standard', billing: 'subscription' });
    expect(d).toMatchObject({ provider: 'anthropic', model: 'seat-sonnet', effort: null, source: 'tier', billing: 'subscription', policyVersion: 'sub-1' });
    expect(d.fallbacks).toEqual([{ provider: 'openai-codex', model: 'seat-codex', effort: 'medium' }]);
    expect(d.experiment).toBeUndefined();
  });

  it('overrides: workspace beats app', () => {
    expect(resolveModelPolicy(seat, { surface: 'coding', tier: 'standard', app: 'app2', billing: 'subscription' }))
      .toMatchObject({ model: 'app2-codex', source: 'override', fallbacks: [] });
    expect(resolveModelPolicy(seat, { surface: 'chat', tier: 'standard', app: 'app2', workspaceId: 'ws1', billing: 'subscription' }).model).toBe('ws1-claude');
  });

  it('the bundled chains are the ids the seats were checked with', () => {
    // Pinned on purpose, not derived from the constant: a change here is a
    // mapping change, and each new id is run on its seat first (defaults.ts).
    expect(DEFAULT_SUBSCRIPTION_POLICY.tiers).toEqual({
      'premium-plus': [
        { provider: 'anthropic', model: 'claude-fable-5-2', effort: 'high' },
        { provider: 'openai-codex', model: 'gpt-6.3-astra', effort: 'xhigh' },
      ],
      premium: [
        { provider: 'anthropic', model: 'claude-opus-5-5' },
        { provider: 'openai-codex', model: 'gpt-6.3-astra', effort: 'high' },
      ],
      standard: [
        { provider: 'anthropic', model: 'claude-sonnet-5-5' },
        { provider: 'openai-codex', model: 'gpt-6.2-sol', effort: 'medium' },
      ],
      budget: [
        { provider: 'anthropic', model: 'claude-haiku-5-5' },
        { provider: 'openai-codex', model: 'gpt-6.2-sol', effort: 'low' },
      ],
    });
  });

  it('an unset subscription tier is the bundled chain, never the api mapping', () => {
    const d = resolveModelPolicy(seat, { surface: 'coding', tier: 'budget', billing: 'subscription' });
    const [first, ...rest] = DEFAULT_SUBSCRIPTION_POLICY.tiers.budget;
    expect(d).toMatchObject({ provider: first.provider, model: first.model, source: 'bundled' });
    expect(d.fallbacks).toEqual(rest);
    expect(resolveModelPolicy(null, { surface: 'coding', tier: 'premium', billing: 'subscription' }).policyVersion).toBe('bundled-subscription');
  });

  it('api billing is unchanged by a subscription section, and says so', () => {
    const d = resolveModelPolicy(seat, { surface: 'coding', tier: 'standard' });
    expect(d).toMatchObject({ model: 'api-pinned', source: 'experiment', billing: 'api' });
    expect(d.fallbacks).toBeUndefined();
  });

  it('the bundled chains set every tier, Claude first, on seat providers only', () => {
    for (const t of KIT_TIERS) {
      const chain = DEFAULT_SUBSCRIPTION_POLICY.tiers[t];
      expect(chain[0].provider).toBe('anthropic');
      expect(chain.every((r) => (SUBSCRIPTION_PROVIDERS as readonly string[]).includes(r.provider))).toBe(true);
    }
    expect(validateModelPolicy({ version: 'v', tiers: {}, subscription: DEFAULT_SUBSCRIPTION_POLICY }).ok).toBe(false); // version is not a subscription field
    expect(validateModelPolicy({ version: 'v', tiers: {}, subscription: { tiers: DEFAULT_SUBSCRIPTION_POLICY.tiers } }).ok).toBe(true);
  });
});

describe('protocol', () => {
  it('a request may declare billing, nothing else new', () => {
    expect(parsePolicyRequest({ surface: 'coding', tier: 'standard', billing: 'subscription' }))
      .toEqual({ ok: true, value: { surface: 'coding', tier: 'standard', billing: 'subscription' } });
    expect(parsePolicyRequest({ surface: 'coding', tier: 'standard', billing: 'seat' }).ok).toBe(false);
  });

  it('a subscription chain names seat providers only, 1..8 routes', () => {
    const bad = validateModelPolicy({
      version: 'v', tiers: {},
      subscription: {
        tiers: { budget: [{ provider: 'openrouter', model: 'm' }], standard: [] },
        overrides: [{ match: {}, tier: 'nope', routes: 'x' }],
      },
    });
    expect(bad.ok).toBe(false);
    const errors = bad.ok ? [] : bad.errors.join('\n');
    expect(errors).toContain('policy.subscription.tiers.budget[0].provider');
    expect(errors).toContain('policy.subscription.tiers.standard: expected 1 to 8 routes');
    expect(errors).toContain('policy.subscription.overrides[0].match');
    expect(errors).toContain('policy.subscription.overrides[0].tier');
  });

  it('a decision keeps billing and fallbacks, and refuses a credential-shaped fallback', () => {
    const base = { provider: 'anthropic', model: 'm', effort: null, policyVersion: '1', planId: 'p', surface: 'coding', tier: 'budget', source: 'tier' };
    const ok = parsePolicyDecision({ ...base, billing: 'subscription', fallbacks: [{ provider: 'openai-codex', model: 'c', effort: 'low' }] });
    expect(ok).toMatchObject({ ok: true, value: { billing: 'subscription', fallbacks: [{ provider: 'openai-codex', model: 'c', effort: 'low' }] } });
    expect(parsePolicyDecision({ ...base, fallbacks: [{ provider: 'anthropic', model: 'sk-ant-xyz' }] }).ok).toBe(false);
    expect(parsePolicyDecision({ ...base, fallbacks: [{ provider: 'anthropic', model: 'm', apiKey: 'x' }] }).ok).toBe(false);
  });
});

describe('decisions from a service', () => {
  const base = { provider: 'anthropic', model: 'm', effort: null, policyVersion: '1', planId: 'p', surface: 'coding', tier: 'budget', source: 'tier' };

  it('a subscription decision names seat providers only, primary and fallbacks', () => {
    expect(parsePolicyDecision({ ...base, provider: 'openrouter', billing: 'subscription' }).ok).toBe(false);
    expect(parsePolicyDecision({ ...base, billing: 'subscription', fallbacks: [{ provider: 'openrouter', model: 'x' }] }).ok).toBe(false);
  });

  it('drops an experiment from a subscription decision and fallbacks from an api one', () => {
    const sub = parsePolicyDecision({ ...base, billing: 'subscription', experiment: { key: 'k', mode: 'pinned', arm: 'a' } });
    expect(sub.ok && sub.value.experiment).toBeFalsy();
    expect(sub.ok && sub.value.fallbacks).toEqual([]);
    const api = parsePolicyDecision({ ...base, billing: 'api', fallbacks: [{ provider: 'anthropic', model: 'x' }] });
    expect(api.ok && api.value.fallbacks).toBeUndefined();
  });

  it('rebuilds fallbacks from known fields, like the primary route', () => {
    const d = parsePolicyDecision({ ...base, billing: 'subscription', fallbacks: [{ provider: 'openai-codex', model: 'c', effort: null, note: 'x' }] });
    expect(d).toMatchObject({ ok: true, value: { fallbacks: [{ provider: 'openai-codex', model: 'c' }] } });
  });

  it('refuses a chain longer than 8', () => {
    const fallbacks = Array.from({ length: 8 }, (_, i) => ({ provider: 'anthropic', model: `m${i}` }));
    expect(parsePolicyDecision({ ...base, billing: 'subscription', fallbacks }).ok).toBe(false);
    expect(parsePolicyDecision({ ...base, billing: 'subscription', fallbacks: fallbacks.slice(1) }).ok).toBe(true);
  });

  it('a decision may not repeat a route, primary included', () => {
    expect(parsePolicyDecision({ ...base, billing: 'subscription', fallbacks: [{ provider: 'anthropic', model: 'm' }] }).ok).toBe(false);
  });

  it('the resolver skips an empty override chain and a non-seat fallback chain', () => {
    const p = { version: 'v', tiers: {}, subscription: { tiers: {}, overrides: [{ match: { app: 'a' }, tier: 'budget' as const, routes: [] }] } };
    expect(resolveModelPolicy(p, { surface: 'coding', tier: 'budget', app: 'a', billing: 'subscription' }).source).toBe('bundled');
    const d = resolveModelPolicy(null, { surface: 'coding', tier: 'budget', billing: 'subscription' }, {
      subscriptionFallback: { version: 'x', tiers: { budget: [{ provider: 'openrouter', model: 'o' }], standard: [], premium: [], 'premium-plus': [] } },
    });
    expect(d.provider).toBe('anthropic');
  });

  it('a chain may not repeat a route', () => {
    const r = { provider: 'anthropic', model: 'm' };
    expect(validateModelPolicy({ version: 'v', tiers: {}, subscription: { tiers: { budget: [r, r] } } }).ok).toBe(false);
  });

  it('an empty subscriptionFallback tier falls through to the bundled chain', () => {
    const d = resolveModelPolicy(null, { surface: 'coding', tier: 'budget', billing: 'subscription' }, {
      subscriptionFallback: { version: 'x', tiers: { budget: [], standard: [], premium: [], 'premium-plus': [] } },
    });
    expect(d.model).toBe(DEFAULT_SUBSCRIPTION_POLICY.tiers.budget[0].model);
  });
});

describe('client', () => {
  it('an api request never sends billing, so a service that predates the field answers as before', async () => {
    const bodies: Record<string, unknown>[] = [];
    const strictOld = async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(init!.body as string);
      bodies.push(body);
      if ('billing' in body) return new Response('{"error":"invalid_request"}', { status: 400 });
      return answer({});
    };
    const c = createPolicyClient({ policy: remotePolicy({ endpoint: 'https://policy.example', token: 'pol_abc', fetch: strictOld }) });
    expect(await c.resolve({ surface: 'coding', tier: 'standard', billing: 'api' })).toMatchObject({ model: 'remote', source: 'tier' });
    // The same old service refuses a subscription request: the client falls back to the bundled chain.
    expect(await c.resolve({ surface: 'coding', tier: 'standard', billing: 'subscription' })).toMatchObject({ source: 'fallback', billing: 'subscription' });
    expect(bodies.map((b) => b.billing)).toEqual([undefined, 'subscription']);
  });

  

  it('refuses an api answer to a subscription request (a service that predates billing)', async () => {
    const events: string[] = [];
    const c = createPolicyClient({
      policy: remotePolicy({ endpoint: 'https://policy.example', token: 'pol_abc', fetch: async () => answer({}) }),
      onError: (e) => events.push(e.code),
    });
    const d = await c.resolve({ surface: 'coding', tier: 'standard', billing: 'subscription' });
    expect(d).toMatchObject({ source: 'fallback', billing: 'subscription', model: DEFAULT_SUBSCRIPTION_POLICY.tiers.standard[0].model });
    expect(events).toEqual(['bad_response']);
  });

  it('caches per billing: a subscription answer never serves an api request', async () => {
    let up = true;
    const c = createPolicyClient({
      policy: remotePolicy({
        endpoint: 'https://policy.example', token: 'pol_abc',
        fetch: async () => (up ? answer({ billing: 'subscription', fallbacks: [] }) : new Response(null, { status: 503 })),
      }),
    });
    await c.resolve({ surface: 'coding', tier: 'standard', billing: 'subscription' });
    up = false;
    expect(await c.resolve({ surface: 'coding', tier: 'standard', billing: 'subscription' })).toMatchObject({ source: 'cached', model: 'remote' });
    expect(await c.resolve({ surface: 'coding', tier: 'standard' })).toMatchObject({ source: 'fallback', billing: 'api' });
  });
});
