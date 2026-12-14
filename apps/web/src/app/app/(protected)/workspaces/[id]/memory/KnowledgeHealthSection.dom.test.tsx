/**
 * Knowledge health with the workspace's ingest switch off: the panel says
 * indexing is off (not "No index"), links to the setting, counts skipped
 * updates, and a job closed because of the switch reads "skipped", not "error".
 *
 * Runs in its own process (scripts/run-unit-tests.ts), so the DOM globals stay here.
 */
import { GlobalRegistrator } from '@happy-dom/global-registrator';
GlobalRegistrator.register({ url: 'http://localhost/app/workspaces/ws-1/memory', width: 390, height: 844 });

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { default: KnowledgeHealthSection } = await import('./KnowledgeHealthSection');

let host: HTMLElement;
let root: ReturnType<typeof createRoot>;
const realFetch = globalThis.fetch;

function health(over: Record<string, unknown> = {}) {
  return {
    workspaceId: 'ws-1',
    corpora: [{ corpus: 'code', currentChunks: 10 }],
    totalCurrentChunks: 10,
    lastIngestByRepo: [{
      repo: 'org/repo', sha: 'abcdef123', status: 'error', scope: 'diff', trigger: 'pr_merged',
      prNumber: 3, finishedAt: new Date().toISOString(), createdAt: new Date().toISOString(), error: 'ingest_disabled',
    }],
    pendingEntityRefs: 0,
    hasCodeIndex: true,
    lastSuccessfulIngestAt: null,
    staleAfterDays: 14,
    freshness: 'stale',
    ...over,
  };
}

function serve(payload: unknown) {
  globalThis.fetch = (async () => new Response(JSON.stringify(payload), { status: 200 })) as unknown as typeof fetch;
}

async function render() {
  await act(async () => { root.render(<KnowledgeHealthSection workspaceId="ws-1" />); });
  await act(async () => { await new Promise(r => setTimeout(r, 0)); });
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  globalThis.fetch = realFetch;
});

describe('KnowledgeHealthSection: ingest switch', () => {
  it('off: says indexing is off, links to the setting and counts skipped updates', async () => {
    serve({ health: health(), voyageBudget: null, ingest: { enabled: false, skippedJobs: 2 } });
    await render();
    const off = host.querySelector('[data-testid="knowledge-ingest-off"]');
    expect(off).not.toBeNull();
    expect(host.textContent).toContain('Indexing off');
    expect(host.textContent).not.toContain('Stale');
    expect(host.textContent).toContain('2 updates skipped while off.');
    const link = off!.querySelector('a') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('/app/settings/workspace/ws-1#knowledge-ingest');
    // A job the switch closed is "skipped", not an error.
    expect(host.textContent).toContain('skipped');
    expect(host.querySelector('.text-status-error')).toBeNull();
  });

  it('on (default): shows freshness as before, no off notice', async () => {
    serve({ health: health({ lastIngestByRepo: [] }), voyageBudget: null, ingest: { enabled: true, skippedJobs: 0 } });
    await render();
    expect(host.querySelector('[data-testid="knowledge-ingest-off"]')).toBeNull();
    expect(host.textContent).toContain('Stale');
  });
});

function embedding(over: Record<string, unknown> = {}) {
  return {
    provider: 'openrouter', model: 'qwen/qwen3-embedding-8b', dimensions: 1024, credential: 'present',
    source: 'team', unavailable: null, reembed: { state: 'current', pending: 0, running: 0, failed: 0 }, namespaces: [],
    ...over,
  };
}

describe('KnowledgeHealthSection: embeddings', () => {
  it('names the provider, model and size the workspace embeds with', async () => {
    serve({ health: health({ lastIngestByRepo: [] }), voyageBudget: null, ingest: null, embedding: embedding() });
    await render();
    const line = host.querySelector('[data-testid="knowledge-embedding"]');
    expect(line?.textContent).toContain('OpenRouter');
    expect(line?.textContent).toContain('qwen/qwen3-embedding-8b');
    expect(line?.textContent).toContain('1024');
  });

  it('a Voyage budget that does not apply shows no keyword-only notice', async () => {
    serve({
      health: health({ lastIngestByRepo: [] }), ingest: null, embedding: embedding(),
      voyageBudget: { applies: false, state: 'not_applicable', message: null },
    });
    await render();
    expect(host.querySelector('[data-testid="voyage-budget-notice"]')).toBeNull();
  });

  it('says why a pick cannot embed, and a pending re-embed', async () => {
    serve({
      health: health({ lastIngestByRepo: [] }), voyageBudget: null, ingest: null,
      embedding: embedding({ credential: 'missing', unavailable: 'OpenRouter has no usable key', reembed: { state: 'pending', pending: 2, running: 0, failed: 0 } }),
    });
    await render();
    const line = host.querySelector('[data-testid="knowledge-embedding"]');
    expect(line?.textContent).toContain('OpenRouter has no usable key');
    expect(line?.textContent).toContain('Re-embed pending');
  });
});

describe('KnowledgeHealthSection: lost diff job', () => {
  const lost = {
    repo: 'org/repo', sha: 'abcdef123', status: 'error', scope: 'diff', trigger: 'pr_merged',
    prNumber: 3, finishedAt: new Date().toISOString(), createdAt: new Date().toISOString(),
    error: 'diff ingest job was never executed (webhook background run lost) — parked; a full ingest will recover it',
  };

  it('pending recovery reads as such, not as a red error', async () => {
    serve({ health: health({ lastIngestByRepo: [{ ...lost, recovery: 'pending' }] }), voyageBudget: null, ingest: { enabled: true, skippedJobs: 0 } });
    await render();
    expect(host.textContent).toContain('pending recovery');
    expect(host.querySelector('.text-status-error')).toBeNull();
  });

  it('once recovery gave up it is an error again', async () => {
    serve({ health: health({ lastIngestByRepo: [{ ...lost, recovery: 'exhausted' }] }), voyageBudget: null, ingest: { enabled: true, skippedJobs: 0 } });
    await render();
    expect(host.textContent).not.toContain('pending recovery');
    expect(host.querySelector('.text-status-error')?.textContent).toBe('error');
  });
});
