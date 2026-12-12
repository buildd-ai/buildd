/**
 * What `GET /api/workspaces/[id]/knowledge-health` says about embeddings: the
 * provider and model the workspace actually embeds with (resolved the way the
 * embedder resolves it), where its namespaces' re-embeds stand, and whether the
 * Voyage allowance applies at all. Never carries a credential.
 */
import type { ReembedStatus } from './local-runner';

/**
 * The effective provider. A team's pick names its provider (`openrouter`,
 * `openai`, `litellm`, `local_runner`, `voyage`); with no pick it is the
 * deployment default: `voyage`, or `openai_compat` for an operator endpoint or
 * a deprecated `embedding_endpoint` secret.
 */
export type KnowledgeEmbeddingProvider = 'voyage' | 'openrouter' | 'openai' | 'litellm' | 'local_runner' | 'openai_compat';

/** `not_required`: the provider needs none (the team's own local runner). */
export type KnowledgeEmbeddingCredential = 'present' | 'missing' | 'not_required';

/** One namespace's stored space (`knowledge_namespaces`). */
export interface KnowledgeEmbeddingNamespace {
  corpus: string;
  provider: string | null;
  model: string;
  dimensions: number;
  reembedStatus: ReembedStatus;
  reembedTotal: number;
  reembedDone: number;
}

/** The worst re-embed state across the workspace's namespaces. `current`: none owed. */
export interface KnowledgeEmbeddingReembed {
  state: 'current' | 'pending' | 'running' | 'failed';
  pending: number;
  running: number;
  failed: number;
}

export interface KnowledgeEmbeddingStatus {
  provider: KnowledgeEmbeddingProvider;
  /** Null for Voyage: it picks the model per corpus (voyage-code-3 for code/docs/spec). */
  model: string | null;
  /** The vector size new writes get, or null when not known (an unusable local-runner pick). */
  dimensions: number | null;
  credential: KnowledgeEmbeddingCredential;
  /** `team`: the team's pick; `env`: the deployment default; `secret`: a deprecated endpoint row. */
  source: 'env' | 'secret' | 'team';
  /** Why the config cannot embed (the workspace then runs lexical-only), or null. */
  unavailable: string | null;
  /** Null when the namespace table could not be read. */
  reembed: KnowledgeEmbeddingReembed | null;
  namespaces: KnowledgeEmbeddingNamespace[];
}

/**
 * The response's `voyageBudget`. `applies: false` (state `not_applicable`,
 * no message): the workspace embeds with another provider, so a Voyage plan
 * cap says nothing about whether its search is semantic.
 */
export interface KnowledgeVoyageBudget {
  applies: boolean;
  enforced: boolean;
  state: 'ok' | 'near' | 'over' | 'lexical_only' | 'not_applicable';
  used: { embed: number; rerank: number };
  caps: { embed: number | null; rerank: number | null };
  resetsAt: string;
  message: string | null;
}
