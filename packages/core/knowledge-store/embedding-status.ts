// What a workspace embeds with, for the knowledge-health report: the effective
// provider, model and size (resolved by resolveEmbeddingConfig, the same call
// the embedder makes), whether the credential is there (never the credential),
// and where its namespaces' re-embeds stand. Also scopes the Voyage allowance
// to the workspaces that actually embed with Voyage, so a team on OpenRouter
// is never told it runs "lexical only" because of a Voyage plan cap.

import type {
  KnowledgeEmbeddingCredential,
  KnowledgeEmbeddingProvider,
  KnowledgeEmbeddingReembed,
  KnowledgeEmbeddingStatus,
  KnowledgeVoyageBudget,
} from '@buildd/shared';
import { resolveEmbeddingConfig, type EmbeddingConfig, type ResolveEmbeddingConfigDeps } from './embedding-config';
import { STORE_DIMENSIONS } from './openai-compatible-embedder';
import { listWorkspaceNamespaceSpaces, type NamespaceSpace, type SpaceExec } from './namespace-space';
import type { VoyageBudgetStatus } from './voyage-guard';

type Env = Record<string, string | undefined>;

/** Voyage writes 1024-dimension vectors for every corpus (voyage-embedder.ts). */
const VOYAGE_DIMENSIONS = 1024;

/** The config as the report states it, without namespaces. Pure. */
export function describeEmbeddingConfig(
  cfg: EmbeddingConfig,
  env: Env = process.env,
): Omit<KnowledgeEmbeddingStatus, 'reembed' | 'namespaces'> {
  const provider: KnowledgeEmbeddingProvider = cfg.source === 'team' && cfg.pick ? cfg.pick : cfg.provider;
  let dimensions: number | null;
  let credential: KnowledgeEmbeddingCredential;
  if (cfg.provider === 'voyage') {
    dimensions = VOYAGE_DIMENSIONS;
    // The embedder is built from the platform key alone (getVoyageEmbedder);
    // a team's own Voyage key only changes whose allowance a call spends.
    credential = env.VOYAGE_API_KEY ? 'present' : 'missing';
  } else if (cfg.provider === 'local_runner') {
    dimensions = cfg.localRunner?.dimensions ?? null;
    credential = 'not_required';
  } else {
    dimensions = STORE_DIMENSIONS;
    credential = cfg.apiKey ? 'present' : 'missing';
  }
  return { provider, model: cfg.model, dimensions, credential, source: cfg.source, unavailable: cfg.unavailable ?? null };
}

const REEMBED_RANK = { running: 3, pending: 2, failed: 1 } as const;

/** The worst re-embed state across namespaces: running, then pending, then failed; else current. */
export function summarizeReembed(spaces: readonly NamespaceSpace[]): KnowledgeEmbeddingReembed {
  const out: KnowledgeEmbeddingReembed = { state: 'current', pending: 0, running: 0, failed: 0 };
  for (const s of spaces) {
    const st = s.reembedStatus;
    if (st !== 'running' && st !== 'pending' && st !== 'failed') continue;
    out[st] += 1;
    if (out.state === 'current' || REEMBED_RANK[st] > REEMBED_RANK[out.state]) out.state = st;
  }
  return out;
}

export interface WorkspaceEmbeddingStatusDeps {
  env?: Env;
  /** Passed to resolveEmbeddingConfig (tests inject the setting and credential lookups). */
  configDeps?: ResolveEmbeddingConfigDeps;
  /** The workspace's namespace rows (default: one read of `knowledge_namespaces`). */
  listSpaces?: (workspaceId: string) => Promise<NamespaceSpace[]>;
}

async function listSpacesFromDb(workspaceId: string): Promise<NamespaceSpace[]> {
  const { db } = await import('../db');
  const exec: SpaceExec = q => db.execute(q) as Promise<{ rows?: unknown[] }>;
  return listWorkspaceNamespaceSpaces(workspaceId, exec);
}

/**
 * The workspace's effective embedding config and namespace state. The config
 * never throws (resolveEmbeddingConfig falls back to env); an unreadable
 * namespace table gives `reembed: null` and no namespaces.
 */
export async function getWorkspaceEmbeddingStatus(
  workspaceId: string,
  deps: WorkspaceEmbeddingStatusDeps = {},
): Promise<KnowledgeEmbeddingStatus> {
  const env = deps.env ?? process.env;
  const [cfg, spaces] = await Promise.all([
    resolveEmbeddingConfig(workspaceId, { env, ...deps.configDeps }),
    (deps.listSpaces ?? listSpacesFromDb)(workspaceId).catch(() => null),
  ]);
  return {
    ...describeEmbeddingConfig(cfg, env),
    reembed: spaces ? summarizeReembed(spaces) : null,
    namespaces: (spaces ?? []).map(s => ({
      corpus: s.namespace.slice(s.namespace.indexOf(':') + 1),
      provider: s.provider,
      model: s.model,
      dimensions: s.dimensions,
      reembedStatus: s.reembedStatus,
      reembedTotal: s.reembedTotal,
      reembedDone: s.reembedDone,
    })),
  };
}

/**
 * The Voyage allowance only says something about a workspace that embeds with
 * Voyage. For any other provider it is `not_applicable`, with no notice. An
 * unknown provider (the lookup failed) leaves the budget as it was.
 */
export function scopeVoyageBudgetToEmbedding(
  budget: VoyageBudgetStatus | null,
  embedding: Pick<KnowledgeEmbeddingStatus, 'provider'> | null,
): KnowledgeVoyageBudget | null {
  if (!budget) return null;
  if (!embedding || embedding.provider === 'voyage') return { ...budget, applies: true };
  return { ...budget, applies: false, state: 'not_applicable', message: null };
}
