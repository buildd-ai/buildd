// What the knowledge-health route says about embeddings: the provider and model
// a workspace actually embeds with (resolved exactly as the embedder resolves
// it), whether the credential is there, where its namespaces' re-embeds stand,
// and whether the Voyage allowance applies at all. A team embedding through
// OpenRouter must never read as "lexical only" because of a Voyage plan cap.
import { describe, expect, it } from 'bun:test';
import {
  describeEmbeddingConfig,
  getWorkspaceEmbeddingStatus,
  scopeVoyageBudgetToEmbedding,
  summarizeReembed,
} from '../knowledge-store/embedding-status';
import { embeddingConfigFromEnv, type OwnerEmbeddingSetting } from '../knowledge-store/embedding-config';
import type { NamespaceSpace } from '../knowledge-store/namespace-space';
import type { VoyageBudgetStatus } from '../knowledge-store/voyage-guard';

const WS = '00000000-0000-4000-8000-000000000001';
const TEAM = '00000000-0000-4000-8000-0000000000aa';

const setting = (provider: string | null, model: string | null) =>
  async (): Promise<OwnerEmbeddingSetting> => ({ teamId: TEAM, workspaceId: WS, provider, model });

function space(over: Partial<NamespaceSpace> = {}): NamespaceSpace {
  return {
    namespace: `${WS}:code`, model: 'qwen/qwen3-embedding-8b', dimensions: 1024, vectorColumn: 'embedding',
    provider: 'openai_compat', reembedStatus: 'done', reembedTotal: 10, reembedDone: 10, ...over,
  };
}

const LEXICAL_BUDGET: VoyageBudgetStatus = {
  enforced: true, state: 'lexical_only', used: { embed: 0, rerank: 0 }, caps: { embed: 0, rerank: 0 },
  resetsAt: '2027-01-01T00:00:00.000Z', message: 'Knowledge search runs on keywords on this plan.',
};

describe('getWorkspaceEmbeddingStatus', () => {
  it('names the team pick (OpenRouter + its model), its size and that the key is there, never the key', async () => {
    const status = await getWorkspaceEmbeddingStatus(WS, {
      env: {},
      configDeps: {
        loadSetting: setting('openrouter', 'qwen/qwen3-embedding-8b'),
        resolveCredential: async () => ({ apiKey: 'sk-or-secret', baseUrl: null }),
        loadLegacySecret: async () => null,
      },
      listSpaces: async () => [space()],
    });
    expect(status).toMatchObject({
      provider: 'openrouter', model: 'qwen/qwen3-embedding-8b', dimensions: 1024,
      credential: 'present', source: 'team', unavailable: null,
    });
    expect(JSON.stringify(status)).not.toContain('sk-or-secret');
    expect(status.reembed).toEqual({ state: 'current', pending: 0, running: 0, failed: 0 });
    expect(status.namespaces).toEqual([
      { corpus: 'code', provider: 'openai_compat', model: 'qwen/qwen3-embedding-8b', dimensions: 1024, reembedStatus: 'done', reembedTotal: 10, reembedDone: 10 },
    ]);
  });

  it('a pick with no key says the credential is missing and why it runs lexical-only', async () => {
    const status = await getWorkspaceEmbeddingStatus(WS, {
      env: {},
      configDeps: { loadSetting: setting('openrouter', 'qwen/qwen3-embedding-8b'), resolveCredential: async () => null, loadLegacySecret: async () => null },
      listSpaces: async () => [],
    });
    expect(status.provider).toBe('openrouter');
    expect(status.credential).toBe('missing');
    expect(status.unavailable).toContain('no usable key');
  });

  it('no pick: the Voyage default, credential from the platform key', async () => {
    const status = await getWorkspaceEmbeddingStatus(WS, {
      env: { VOYAGE_API_KEY: 'vk' },
      configDeps: { loadSetting: setting(null, null), loadLegacySecret: async () => null },
      listSpaces: async () => [],
    });
    expect(status).toMatchObject({ provider: 'voyage', model: null, dimensions: 1024, credential: 'present', source: 'env' });
  });

  it('reports a pending re-embed when a namespace is owed one', async () => {
    const status = await getWorkspaceEmbeddingStatus(WS, {
      env: {},
      configDeps: { loadSetting: setting('openrouter', 'qwen/qwen3-embedding-8b'), resolveCredential: async () => ({ apiKey: 'k', baseUrl: null }), loadLegacySecret: async () => null },
      listSpaces: async () => [space(), space({ namespace: `${WS}:docs`, reembedStatus: 'pending', reembedTotal: 5, reembedDone: 0 })],
    });
    expect(status.reembed).toEqual({ state: 'pending', pending: 1, running: 0, failed: 0 });
  });

  it('an unreadable namespace table still reports the config, with no namespaces', async () => {
    const status = await getWorkspaceEmbeddingStatus(WS, {
      env: {},
      configDeps: { loadSetting: setting(null, null), loadLegacySecret: async () => null },
      listSpaces: async () => { throw new Error('db down'); },
    });
    expect(status.provider).toBe('voyage');
    expect(status.namespaces).toEqual([]);
    expect(status.reembed).toBeNull();
  });
});

describe('describeEmbeddingConfig', () => {
  it('an operator openai_compat endpoint reports its model and the fixed store size', () => {
    const d = describeEmbeddingConfig(
      embeddingConfigFromEnv({ EMBEDDING_PROVIDER: 'openai_compat', EMBEDDING_BASE_URL: 'https://e.example/v1', EMBEDDING_MODEL: 'm' }), {},
    );
    expect(d).toMatchObject({ provider: 'openai_compat', model: 'm', dimensions: 1024, credential: 'missing', source: 'env' });
  });

  it('Voyage with no platform key has no credential', () => {
    expect(describeEmbeddingConfig(embeddingConfigFromEnv({}), {}).credential).toBe('missing');
  });
});

describe('summarizeReembed', () => {
  it('running beats pending beats failed; done and none are current', () => {
    expect(summarizeReembed([]).state).toBe('current');
    expect(summarizeReembed([space({ reembedStatus: 'none' })]).state).toBe('current');
    expect(summarizeReembed([space({ reembedStatus: 'failed' })]).state).toBe('failed');
    expect(summarizeReembed([space({ reembedStatus: 'failed' }), space({ reembedStatus: 'pending' })]).state).toBe('pending');
    expect(summarizeReembed([space({ reembedStatus: 'pending' }), space({ reembedStatus: 'running' })]).state).toBe('running');
  });
});

describe('scopeVoyageBudgetToEmbedding', () => {
  it('a team embedding with another provider is not on the Voyage allowance: no lexical_only, no notice', () => {
    const scoped = scopeVoyageBudgetToEmbedding(LEXICAL_BUDGET, { provider: 'openrouter' });
    expect(scoped).toMatchObject({ applies: false, state: 'not_applicable', message: null });
  });

  it('a Voyage team keeps its budget as is', () => {
    expect(scopeVoyageBudgetToEmbedding(LEXICAL_BUDGET, { provider: 'voyage' })).toEqual({ ...LEXICAL_BUDGET, applies: true });
  });

  it('an unknown provider (lookup failed) leaves the budget as is; no budget stays null', () => {
    expect(scopeVoyageBudgetToEmbedding(LEXICAL_BUDGET, null)).toEqual({ ...LEXICAL_BUDGET, applies: true });
    expect(scopeVoyageBudgetToEmbedding(null, { provider: 'openrouter' })).toBeNull();
  });
});
