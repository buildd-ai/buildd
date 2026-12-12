'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import Section from '@/components/ui/Section';
import { TonePill } from '@/components/ui/StatePill';
import type { StateTone } from '@/components/ui/states';
import type { KnowledgeEmbeddingStatus, KnowledgeVoyageBudget } from '@buildd/shared';

interface CorpusStat {
  corpus: string;
  currentChunks: number;
}

interface LastIngestJob {
  repo: string;
  sha: string | null;
  status: 'queued' | 'running' | 'done' | 'error';
  scope: 'diff' | 'full';
  trigger: string;
  prNumber: number | null;
  finishedAt: string | null;
  createdAt: string | null;
  error: string | null;
  /** A lost diff job the reclaim sweep will recover by itself, or gave up on. */
  recovery?: 'pending' | 'exhausted' | null;
}

interface KnowledgeHealth {
  workspaceId: string;
  corpora: CorpusStat[];
  totalCurrentChunks: number;
  lastIngestByRepo: LastIngestJob[];
  pendingEntityRefs: number;
  hasCodeIndex: boolean;
  lastSuccessfulIngestAt: string | null;
  staleAfterDays: number;
  freshness: 'fresh' | 'stale' | 'no-index';
}

type VoyageBudget = Pick<KnowledgeVoyageBudget, 'state' | 'message'> & { applies?: boolean };

const EMBEDDING_PROVIDER_LABEL: Record<KnowledgeEmbeddingStatus['provider'], string> = {
  voyage: 'Voyage',
  openrouter: 'OpenRouter',
  openai: 'OpenAI',
  litellm: 'LiteLLM gateway',
  local_runner: 'Local runner',
  openai_compat: 'Custom endpoint',
};

const REEMBED_LABEL: Record<string, string> = {
  pending: 'Re-embed pending',
  running: 'Re-embedding',
  failed: 'Re-embed failed',
};

/** The per-workspace knowledge ingest switch, beside the health. */
interface IngestSwitch {
  enabled: boolean;
  skippedJobs: number;
}

interface Props {
  workspaceId: string;
}

/** A job closed because indexing was off reads as skipped, not as a failure. */
function isSkippedJob(job: LastIngestJob): boolean {
  return job.status === 'error' && job.error === 'ingest_disabled';
}

/** A lost diff job that a full ingest will recover without anyone acting. */
function isPendingRecovery(job: LastIngestJob): boolean {
  return job.recovery === 'pending';
}

function jobStatusLabel(job: LastIngestJob): string {
  if (isSkippedJob(job)) return 'skipped';
  if (isPendingRecovery(job)) return 'pending recovery';
  return job.status;
}

const FRESHNESS_META: Record<
  KnowledgeHealth['freshness'],
  { label: string; tone: StateTone; blurb: string }
> = {
  fresh: {
    label: 'Fresh',
    tone: 'ok',
    blurb: 'The code index is up to date with a recent ingest.',
  },
  stale: {
    label: 'Stale',
    tone: 'dec',
    blurb: 'No recent ingest. Knowledge may lag behind the repo.',
  },
  'no-index': {
    label: 'No index',
    tone: 'bad',
    blurb: 'No code index. Built after the next merged PR.',
  },
};

function timeAgo(iso: string | null): string {
  if (!iso) return 'never';
  const then = new Date(iso).getTime();
  if (isNaN(then)) return 'unknown';
  const secs = Math.max(0, Math.floor((Date.now() - then) / 1000));
  if (secs < 60) return 'just now';
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

function shortSha(sha: string | null): string {
  return sha ? sha.slice(0, 7) : 'none';
}

export default function KnowledgeHealthSection({ workspaceId }: Props) {
  const [health, setHealth] = useState<KnowledgeHealth | null>(null);
  const [budget, setBudget] = useState<VoyageBudget | null>(null);
  const [ingest, setIngest] = useState<IngestSwitch | null>(null);
  const [embedding, setEmbedding] = useState<KnowledgeEmbeddingStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/workspaces/${workspaceId}/knowledge-health`)
      .then(async (r) => {
        if (!r.ok) throw new Error(`Could not load (${r.status}). Try again.`);
        return r.json();
      })
      .then((data) => {
        if (cancelled) return;
        setHealth(data.health);
        setBudget(data.voyageBudget ?? null);
        setIngest(data.ingest ?? null);
        setEmbedding(data.embedding ?? null);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load. Try again.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId]);

  const fresh = health ? FRESHNESS_META[health.freshness] : null;
  const ingestOff = ingest?.enabled === false;

  return (
    <Section
      title="Knowledge health"
      className="mt-8"
      action={
        ingestOff
          ? <TonePill tone="q">Indexing off</TonePill>
          : health && fresh ? <TonePill tone={fresh.tone}>{fresh.label}</TonePill> : undefined
      }
    >
      <div data-testid="knowledge-health-panel">
      <p className="text-sm text-text-secondary mb-4">
        Indexed knowledge for this workspace: chunks per corpus, latest ingest, and index freshness.
      </p>

      {loading && <p className="text-sm text-text-muted">Loading…</p>}

      {error && !loading && (
        <p className="text-sm text-status-error">Could not load knowledge health: {error}</p>
      )}

      {health && !loading && !error && (
        <div className="space-y-5">
          {ingestOff ? (
            <div data-testid="knowledge-ingest-off" className="space-y-1">
              <p className="text-sm text-text-secondary">
                Indexing is off. This repository&apos;s code, docs and pull request changes are not indexed. Stored content stays until you delete it.
              </p>
              {ingest.skippedJobs > 0 && (
                <p className="text-sm text-text-muted">
                  {ingest.skippedJobs.toLocaleString()} {ingest.skippedJobs === 1 ? 'update' : 'updates'} skipped while off.
                </p>
              )}
              <Link
                href={`/app/settings/workspace/${workspaceId}#knowledge-ingest`}
                className="inline-flex min-h-11 items-center text-sm text-text-primary underline"
              >
                Indexing settings
              </Link>
            </div>
          ) : (
            fresh && <p className="text-sm text-text-secondary">{fresh.blurb}</p>
          )}

          {embedding && (
            <div data-testid="knowledge-embedding" className="space-y-1 text-sm text-text-secondary">
              <p className="break-words">
                Embeddings: <span className="text-text-primary">{EMBEDDING_PROVIDER_LABEL[embedding.provider] ?? embedding.provider}</span>
                {embedding.model && <> · <span className="font-mono text-xs">{embedding.model}</span></>}
                {embedding.dimensions && <> · {embedding.dimensions} dims</>}
                {embedding.reembed && embedding.reembed.state !== 'current' && (
                  <> · <span className={embedding.reembed.state === 'failed' ? 'text-status-error' : ''}>{REEMBED_LABEL[embedding.reembed.state]}</span></>
                )}
              </p>
              {embedding.unavailable && <p className="text-status-error">{embedding.unavailable}</p>}
            </div>
          )}

          {budget?.message && budget.applies !== false && (
            <p
              data-testid="voyage-budget-notice"
              className={`text-sm ${budget.state === 'over' ? 'text-status-error' : 'text-text-secondary'}`}
            >
              {budget.message}
            </p>
          )}

          {/* Corpus / chunk table */}
          {health.corpora.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-text-muted border-b border-border-default">
                    <th className="py-2 font-normal">Corpus</th>
                    <th className="py-2 font-normal text-right">Current chunks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-default">
                  {health.corpora.map((c) => (
                    <tr key={c.corpus}>
                      <td className="py-2 text-text-secondary">{c.corpus}</td>
                      <td className="py-2 text-right font-mono tabular-nums">{c.currentChunks.toLocaleString()}</td>
                    </tr>
                  ))}
                  <tr className="font-medium">
                    <td className="py-2">Total</td>
                    <td className="py-2 text-right font-mono tabular-nums">
                      {health.totalCurrentChunks.toLocaleString()}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-text-muted">No indexed chunks.</p>
          )}

          {/* Last ingest per repo */}
          <div>
            <h3 className="text-sm font-medium text-text-primary mb-2">Last ingest</h3>
            {health.lastIngestByRepo.length === 0 ? (
              <p className="text-sm text-text-muted">No ingest jobs recorded.</p>
            ) : (
              <ul className="divide-y divide-border-default">
                {health.lastIngestByRepo.map((job) => (
                  <li
                    key={`${job.repo}-${job.sha ?? job.createdAt}`}
                    className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2 text-sm text-text-secondary"
                  >
                    <span className="font-medium text-text-primary break-all">{job.repo}</span>
                    <span className="font-mono text-xs text-text-muted">
                      {shortSha(job.sha)}
                    </span>
                    <span
                      className={
                        job.status === 'done'
                          ? 'text-status-success'
                          : job.status === 'error' && !isSkippedJob(job) && !isPendingRecovery(job)
                            ? 'text-status-error'
                            : 'text-text-muted'
                      }
                      title={isPendingRecovery(job) ? 'This merge was not indexed. A full ingest is queued automatically.' : undefined}
                    >
                      {jobStatusLabel(job)}
                    </span>
                    <span className="text-text-muted">({job.scope})</span>
                    <span className="text-text-muted">
                      {timeAgo(job.finishedAt ?? job.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Pending entity refs */}
          <div className="flex items-center gap-2 text-sm text-text-secondary">
            <span className="font-mono tabular-nums font-medium text-text-primary">
              {health.pendingEntityRefs.toLocaleString()}
            </span>
            <span className="text-text-muted">
              unresolved entity {health.pendingEntityRefs === 1 ? 'ref' : 'refs'}
            </span>
          </div>
        </div>
      )}
      </div>
    </Section>
  );
}
