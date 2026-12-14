/**
 * Tests for recall (read) and learn (write) knowledge tools.
 *
 * Spec: docs/design/knowledge-tool-surface.md
 *
 * Acceptance requirements:
 * - scope routing: memory → teamId:memory, other → workspaceId:corpus
 * - id direct-fetch bypass: other params ignored when id is present
 * - superseded exclusion: isCurrent===false excluded by default
 * - lexical fallback on short exact queries (IDs, symbol names, error strings)
 * - learn: explicit supersedes honored, upsert semantics (save via memoryClient)
 */
import { describe, it, expect } from 'bun:test';
import { handleRecallAction, handleLearnAction, CORPORA, parseCorpora, recallToolDefinition, learnToolDefinition } from '../mcp-tools';
import type { KnowledgeStore, QueryResult } from '../knowledge-store/types';

const WS_ID   = 'aaaa0000-0000-0000-0000-000000000000';
const TEAM_ID  = 'bbbb0000-0000-0000-0000-000000000001';
const WORKER_ID = 'worker-recall-001';
/** The calling workspace's memory project key; fixtures' memories live under it. */
const PROJECT = 'acme/widgets';

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeStore(chunks: Partial<QueryResult & { isCurrent?: boolean; createdAt?: Date }>[]): KnowledgeStore & { capturedNamespaces: string[]; capturedModes: string[] } {
  const capturedNamespaces: string[] = [];
  const capturedModes: string[] = [];
  return {
    capturedNamespaces,
    capturedModes,
    async query(ns, opts): Promise<QueryResult[]> {
      capturedNamespaces.push(ns);
      if (opts?.mode) capturedModes.push(opts.mode);
      return chunks.map((c, i) => ({
        id: c.id ?? `chunk-${i}`,
        namespace: ns,
        corpus: 'memory' as const,
        sourceType: 'memory',
        sourcePath: (c as any).sourcePath ?? null,
        sourceUrl: c.sourceUrl ?? `/app/memory/chunk-${i}`,
        content: c.content ?? `content ${i}`,
        metadata: c.metadata ?? { type: 'gotcha' },
        score: c.score ?? 0.9,
        createdAt: c.createdAt ?? null,
        isCurrent: c.isCurrent ?? true,
      }));
    },
    async upsert(_ns, chunks) {
      return { inserted: chunks.length, updated: 0, superseded: 0 };
    },
    async delete() {},
    async listNamespaces() { return []; },
  };
}

function makeMemClient(options: {
  getResult?: any;
  saveResult?: any;
} = {}) {
  return {
    get: async (id: string) => ({
      memory: options.getResult ?? {
        id,
        type: 'gotcha',
        title: 'Direct fetch result',
        content: 'Content of directly fetched memory',
        files: ['src/foo.ts'],
        tags: ['test'],
        project: PROJECT,
        source: 'mcp-agent',
      },
    }),
    save: async (data: any) => ({
      memory: options.saveResult ?? {
        id: 'new-mem-id',
        type: data.type,
        title: data.title,
        content: data.content,
        files: data.files ?? [],
        tags: data.tags ?? [],
        project: data.project ?? null,
        source: data.source ?? 'mcp-agent',
      },
    }),
    search: async () => ({ results: [], total: 0, limit: 10, offset: 0 }),
    // Every requested id resolves to a memory in the caller's project.
    batch: async (ids: string[]) => ({ memories: ids.map(id => ({ id, project: PROJECT })) }),
  };
}

function recallCtx(store: KnowledgeStore) {
  return {
    workspaceId: WS_ID,
    teamId: TEAM_ID,
    workerId: WORKER_ID,
    project: PROJECT,
    knowledgeStore: store,
    embedder: null as any,
  };
}

// ── helpers ──────────────────────────────────────────────────────────────────

function makeMultiStore(
  nsMap: Record<string, Partial<QueryResult & { isCurrent?: boolean; createdAt?: Date }>[]>,
): KnowledgeStore & { capturedNamespaces: string[]; capturedModes: string[] } {
  const capturedNamespaces: string[] = [];
  const capturedModes: string[] = [];
  return {
    capturedNamespaces,
    capturedModes,
    async query(ns, opts): Promise<QueryResult[]> {
      capturedNamespaces.push(ns);
      if (opts?.mode) capturedModes.push(opts.mode);
      const corpus = ns.split(':').slice(1).join(':') as any;
      const chunks = nsMap[ns] ?? [];
      return chunks.map((c, i) => ({
        id: c.id ?? `chunk-${ns}-${i}`,
        namespace: ns,
        corpus,
        sourceType: c.sourceType ?? corpus,
        sourcePath: null,
        sourceUrl: c.sourceUrl ?? null,
        content: c.content ?? `content ${ns} ${i}`,
        metadata: c.metadata ?? {},
        score: c.score ?? 0.9,
        createdAt: c.createdAt ?? null,
        isCurrent: c.isCurrent ?? true,
      }));
    },
    async upsert(_ns, chunks) {
      return { inserted: chunks.length, updated: 0, superseded: 0 };
    },
    async delete() {},
    async listNamespaces() { return []; },
  };
}

// ── recall: scope routing ────────────────────────────────────────────────────

describe('recall — scope routing', () => {
  it('routes scope=memory to teamId:memory namespace', async () => {
    const store = makeStore([{ content: 'a gotcha', isCurrent: true }]);
    const mem = makeMemClient();
    const res = await handleRecallAction(mem as any, { query: 'gotcha details', scope: 'memory' }, recallCtx(store));
    expect(res.isError).toBeFalsy();
    expect(store.capturedNamespaces[0]).toBe(`${TEAM_ID}:memory`);
  });

  it('routes scope=task to workspaceId:task namespace', async () => {
    const store = makeStore([{ content: 'task outcome', isCurrent: true }]);
    const mem = makeMemClient();
    const res = await handleRecallAction(mem as any, { query: 'task outcome', scope: 'task' }, recallCtx(store));
    expect(res.isError).toBeFalsy();
    expect(store.capturedNamespaces[0]).toBe(`${WS_ID}:task`);
  });

  it('routes scope=code to workspaceId:code namespace', async () => {
    const store = makeStore([{ content: 'function handleFoo()', isCurrent: true }]);
    const mem = makeMemClient();
    const res = await handleRecallAction(mem as any, { query: 'handleFoo', scope: 'code' }, recallCtx(store));
    expect(res.isError).toBeFalsy();
    expect(store.capturedNamespaces[0]).toBe(`${WS_ID}:code`);
  });

  it('defaults scope to memory when not specified', async () => {
    const store = makeStore([{ content: 'memory content', isCurrent: true }]);
    const mem = makeMemClient();
    const res = await handleRecallAction(mem as any, { query: 'some query' }, recallCtx(store));
    expect(res.isError).toBeFalsy();
    expect(store.capturedNamespaces[0]).toBe(`${TEAM_ID}:memory`);
  });

  it('returns error when scope=memory but teamId is missing', async () => {
    const store = makeStore([]);
    const mem = makeMemClient();
    const ctxNoTeam = { workspaceId: WS_ID, project: PROJECT, knowledgeStore: store, embedder: null as any };
    const res = await handleRecallAction(mem as any, { query: 'test', scope: 'memory' }, ctxNoTeam);
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('teamId');
  });

  it('returns error when scope=code but workspaceId is missing', async () => {
    const store = makeStore([]);
    const mem = makeMemClient();
    const ctxNoWs = { teamId: TEAM_ID, knowledgeStore: store, embedder: null as any };
    const res = await handleRecallAction(mem as any, { query: 'test', scope: 'code' }, ctxNoWs);
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('workspaceId');
  });
});

// ── recall: id direct-fetch bypass ───────────────────────────────────────────

describe('recall — id direct-fetch bypass', () => {
  it('fetches by id directly from memoryClient when id is provided', async () => {
    const store = makeStore([]);
    const mem = makeMemClient({
      getResult: {
        id: 'mem-abc123',
        type: 'architecture',
        title: 'DB Migration Pattern',
        content: 'Always run bun db:generate before committing schema changes.',
        files: ['packages/core/db/schema.ts'],
        tags: ['db', 'migration'],
        project: PROJECT,
        source: 'worker-123',
      },
    });
    const res = await handleRecallAction(mem as any, { id: 'mem-abc123' }, recallCtx(store));
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toContain('DB Migration Pattern');
    expect(res.content[0].text).toContain('Always run bun db:generate');
    // KnowledgeStore should NOT be queried when id is provided
    expect(store.capturedNamespaces).toHaveLength(0);
  });

  it('ignores query, scope, and limit when id is provided', async () => {
    const store = makeStore([{ content: 'should not appear' }]);
    const mem = makeMemClient();
    const res = await handleRecallAction(mem as any, { id: 'direct-id', query: 'should be ignored', scope: 'task', limit: 5 }, recallCtx(store));
    expect(res.isError).toBeFalsy();
    // Store should not be queried
    expect(store.capturedNamespaces).toHaveLength(0);
    // Should contain direct-fetch result title
    expect(res.content[0].text).toContain('Direct fetch result');
  });
});

// ── recall: superseded exclusion ─────────────────────────────────────────────

describe('recall — superseded exclusion', () => {
  it('excludes superseded entries (isCurrent===false) from results', async () => {
    const store = makeStore([
      { content: 'current entry', isCurrent: true },
      { content: 'superseded entry', isCurrent: false },
    ]);
    const mem = makeMemClient();
    const res = await handleRecallAction(mem as any, { query: 'some query', scope: 'memory' }, recallCtx(store));
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toContain('current entry');
    expect(res.content[0].text).not.toContain('superseded entry');
  });

  it('returns empty message when all results are superseded', async () => {
    const store = makeStore([
      { content: 'old gotcha', isCurrent: false },
    ]);
    const mem = makeMemClient();
    const res = await handleRecallAction(mem as any, { query: 'gotcha', scope: 'memory' }, recallCtx(store));
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toContain('No knowledge');
  });

  it('shows multiple current results in ranked order', async () => {
    const store = makeStore([
      { content: 'result A', score: 0.95, isCurrent: true },
      { content: 'result B', score: 0.85, isCurrent: true },
    ]);
    const mem = makeMemClient();
    const res = await handleRecallAction(mem as any, { query: 'results', scope: 'memory' }, recallCtx(store));
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text;
    expect(text).toContain('result A');
    expect(text).toContain('result B');
  });
});

// ── recall: lexical fallback ──────────────────────────────────────────────────

describe('recall — lexical fallback on short exact-match queries', () => {
  it('uses lexical mode for short queries (IDs, symbols)', async () => {
    const store = makeStore([{ content: 'found', isCurrent: true }]);
    const mem = makeMemClient();
    // Short, no spaces — looks like an ID or symbol name
    await handleRecallAction(mem as any, { query: 'abc123' }, recallCtx(store));
    expect(store.capturedModes[0]).toBe('lexical');
  });

  it('uses hybrid mode for longer natural-language queries', async () => {
    const store = makeStore([{ content: 'found', isCurrent: true }]);
    const mem = makeMemClient();
    await handleRecallAction(mem as any, { query: 'how to handle database migrations in this project' }, recallCtx(store));
    expect(store.capturedModes[0]).toBe('hybrid');
  });

  it('uses lexical mode for error string queries (short, no spaces)', async () => {
    const store = makeStore([{ content: 'found', isCurrent: true }]);
    const mem = makeMemClient();
    await handleRecallAction(mem as any, { query: 'ECONNREFUSED' }, recallCtx(store));
    expect(store.capturedModes[0]).toBe('lexical');
  });

  it('uses hybrid mode for queries with multiple words', async () => {
    const store = makeStore([{ content: 'found', isCurrent: true }]);
    const mem = makeMemClient();
    await handleRecallAction(mem as any, { query: 'memory service auth pattern' }, recallCtx(store));
    expect(store.capturedModes[0]).toBe('hybrid');
  });
});

// ── recall: no caller-visible mode param ─────────────────────────────────────

describe('recall — no mode param in schema', () => {
  it('ignores any mode param passed by caller — server always chooses', async () => {
    const store = makeStore([{ content: 'found', isCurrent: true }]);
    const mem = makeMemClient();
    // Caller tries to pass mode — it should be ignored (not cause an error)
    const res = await handleRecallAction(mem as any, { query: 'short', mode: 'vector' } as any, recallCtx(store));
    // Should succeed, not explode
    expect(res.isError).toBeFalsy();
    // Mode should be server-chosen (lexical for 'short')
    expect(store.capturedModes[0]).toBe('lexical');
  });
});

// ── recall: limit param ───────────────────────────────────────────────────────

describe('recall — limit param', () => {
  it('defaults to limit=10', async () => {
    const chunks = Array.from({ length: 15 }, (_, i) => ({ content: `item ${i}`, isCurrent: true }));
    const store = makeStore(chunks);
    const mem = makeMemClient();
    // The store itself returns all chunks; recall applies limit after filtering
    const res = await handleRecallAction(mem as any, { query: 'items', scope: 'memory' }, recallCtx(store));
    expect(res.isError).toBeFalsy();
    // Should show at most 10 results
    const matches = (res.content[0].text.match(/item \d+/g) || []).length;
    expect(matches).toBeLessThanOrEqual(10);
  });

  it('respects explicit limit', async () => {
    const chunks = Array.from({ length: 10 }, (_, i) => ({ content: `item ${i}`, isCurrent: true }));
    const store = makeStore(chunks);
    const mem = makeMemClient();
    const res = await handleRecallAction(mem as any, { query: 'items', limit: 3 }, recallCtx(store));
    expect(res.isError).toBeFalsy();
    const matches = (res.content[0].text.match(/item \d+/g) || []).length;
    expect(matches).toBeLessThanOrEqual(3);
  });
});

// ── learn: basic save ─────────────────────────────────────────────────────────

describe('learn — save a new lesson', () => {
  it('requires type, title, and content', async () => {
    const store = makeStore([]);
    const mem = makeMemClient();
    const ctx = { ...recallCtx(store), workerId: WORKER_ID };
    const res = await handleLearnAction(mem as any, { type: 'gotcha', title: 'Missing param' }, ctx);
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('content');
  });

  it('names only the missing fields and the keys it received', async () => {
    const store = makeStore([]);
    const mem = makeMemClient();
    const ctx = { ...recallCtx(store), workerId: WORKER_ID };
    const res = await handleLearnAction(mem as any, { type: 'gotcha', title: 'Missing param', files: ['a.ts'] }, ctx);
    expect(res.isError).toBe(true);
    const msg = res.content[0].text;
    expect(msg).toContain('missing: content');
    expect(msg).not.toContain('missing: type');
    expect(msg).toContain('received keys: type, title, files');
  });

  it('reports no arguments at all distinctly from a missing field', async () => {
    const store = makeStore([]);
    const mem = makeMemClient();
    const ctx = { ...recallCtx(store), workerId: WORKER_ID };
    const res = await handleLearnAction(mem as any, {}, ctx);
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('received no arguments');
  });

  it('treats a whitespace-only title as missing', async () => {
    const store = makeStore([]);
    const mem = makeMemClient();
    const ctx = { ...recallCtx(store), workerId: WORKER_ID };
    const res = await handleLearnAction(mem as any, { type: 'gotcha', title: '   ', content: 'c' }, ctx);
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('missing: title');
  });

  // Group tools take {action, params}; an agent that just used one often wraps
  // learn the same way. The fields are all there, so the lesson is recorded.
  it('accepts fields wrapped in params ({action, params} habit from group tools)', async () => {
    const store = makeStore([]);
    const mem = makeMemClient({ saveResult: { id: 'saved-wrapped', type: 'gotcha', title: 'Wrapped', content: 'C', files: [], tags: [], project: null, source: 'mcp-agent' } });
    const ctx = { ...recallCtx(store), workerId: WORKER_ID };
    const res = await handleLearnAction(mem as any, { action: 'learn', params: { type: 'gotcha', title: 'Wrapped', content: 'C' } }, ctx);
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toContain('saved-wrapped');
  });

  it('accepts the fields as a JSON-encoded params string', async () => {
    const store = makeStore([]);
    const mem = makeMemClient({ saveResult: { id: 'saved-json', type: 'gotcha', title: 'Json', content: 'C', files: [], tags: [], project: null, source: 'mcp-agent' } });
    const ctx = { ...recallCtx(store), workerId: WORKER_ID };
    const res = await handleLearnAction(mem as any, { params: JSON.stringify({ type: 'gotcha', title: 'Json', content: 'C' }) }, ctx);
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toContain('saved-json');
  });

  it('accepts the whole argument object as a JSON string', async () => {
    const store = makeStore([]);
    const mem = makeMemClient({ saveResult: { id: 'saved-str', type: 'gotcha', title: 'Str', content: 'C', files: [], tags: [], project: null, source: 'mcp-agent' } });
    const ctx = { ...recallCtx(store), workerId: WORKER_ID };
    const res = await handleLearnAction(mem as any, JSON.stringify({ type: 'gotcha', title: 'Str', content: 'C' }) as any, ctx);
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toContain('saved-str');
  });

  it('saves a new memory and returns its ID', async () => {
    const store = makeStore([]);
    const mem = makeMemClient({ saveResult: { id: 'saved-mem-1', type: 'gotcha', title: 'Test gotcha', content: 'Test content', files: [], tags: [], project: null, source: 'mcp-agent' } });
    const ctx = { ...recallCtx(store), workerId: WORKER_ID };
    const res = await handleLearnAction(mem as any, {
      type: 'gotcha',
      title: 'Test gotcha',
      content: 'Test content',
    }, ctx);
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toContain('saved-mem-1');
    expect(res.content[0].text).toContain('Test gotcha');
  });

  it('rejects invalid type values', async () => {
    const store = makeStore([]);
    const mem = makeMemClient();
    const ctx = { ...recallCtx(store), workerId: WORKER_ID };
    const res = await handleLearnAction(mem as any, {
      type: 'invalid_type',
      title: 'Test',
      content: 'Content',
    }, ctx);
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('type');
  });

  it('accepts all valid type values', async () => {
    const store = makeStore([]);
    const validTypes = ['gotcha', 'pattern', 'decision', 'discovery', 'architecture'];
    for (const type of validTypes) {
      const mem = makeMemClient({ saveResult: { id: `mem-${type}`, type, title: 'T', content: 'C', files: [], tags: [], project: null, source: null } });
      const ctx = { ...recallCtx(store), workerId: WORKER_ID };
      const res = await handleLearnAction(mem as any, { type, title: 'T', content: 'C' }, ctx);
      expect(res.isError).toBeFalsy();
    }
  });
});

// ── learn: explicit supersedes honored ───────────────────────────────────────

describe('learn — explicit supersedes', () => {
  it('passes supersedes to KnowledgeStore upsert', async () => {
    const upsertCalls: Array<{ ns: string; supersedes: string[] }> = [];
    const store: KnowledgeStore & { capturedNamespaces: string[]; capturedModes: string[] } = {
      capturedNamespaces: [],
      capturedModes: [],
      async query() { return []; },
      async upsert(ns, chunks) {
        for (const c of chunks) {
          if (c.supersedes) upsertCalls.push({ ns, supersedes: c.supersedes });
        }
        return { inserted: chunks.length, updated: 0, superseded: c.supersedes?.length ?? 0 };
      },
      async delete() {},
      async listNamespaces() { return []; },
    } as any;
    const mem = makeMemClient({ saveResult: { id: 'new-id', type: 'gotcha', title: 'T', content: 'C', files: [], tags: [], project: null, source: null } });
    const ctx = { ...recallCtx(store), workerId: WORKER_ID };

    const res = await handleLearnAction(mem as any, {
      type: 'gotcha',
      title: 'Updated gotcha',
      content: 'New content that supersedes old',
      supersedes: ['old-mem-id-1', 'old-mem-id-2'],
    }, ctx);

    expect(res.isError).toBeFalsy();
    expect(upsertCalls).toHaveLength(1);
    expect(upsertCalls[0].supersedes).toContain('old-mem-id-1');
    expect(upsertCalls[0].supersedes).toContain('old-mem-id-2');
  });

  it('reports superseded count in response', async () => {
    const store: KnowledgeStore & { capturedNamespaces: string[]; capturedModes: string[] } = {
      capturedNamespaces: [],
      capturedModes: [],
      async query() { return []; },
      async upsert() { return { inserted: 1, updated: 0, superseded: 2 }; },
      async delete() {},
      async listNamespaces() { return []; },
    } as any;
    const mem = makeMemClient({ saveResult: { id: 'new-id', type: 'pattern', title: 'T', content: 'C', files: [], tags: [], project: null, source: null } });
    const ctx = { ...recallCtx(store), workerId: WORKER_ID };

    const res = await handleLearnAction(mem as any, {
      type: 'pattern',
      title: 'New pattern',
      content: 'Content',
      supersedes: ['old-1', 'old-2'],
    }, ctx);

    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toContain('superseded');
    expect(res.content[0].text).toContain('2');
  });

  it('rejects invalid supersedes (non-array)', async () => {
    const store = makeStore([]);
    const mem = makeMemClient();
    const ctx = { ...recallCtx(store), workerId: WORKER_ID };
    const res = await handleLearnAction(mem as any, {
      type: 'gotcha',
      title: 'T',
      content: 'C',
      supersedes: 'not-an-array',
    }, ctx);
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('array');
  });
});

// ── learn: no namespace exposure ──────────────────────────────────────────────

describe('learn — no internal namespace visible to caller', () => {
  it('does not mention teamId:memory namespace in response', async () => {
    const store = makeStore([]);
    const mem = makeMemClient({ saveResult: { id: 'x', type: 'gotcha', title: 'T', content: 'C', files: [], tags: [], project: null, source: null } });
    const ctx = { ...recallCtx(store), workerId: WORKER_ID };
    const res = await handleLearnAction(mem as any, { type: 'gotcha', title: 'T', content: 'C' }, ctx);
    expect(res.isError).toBeFalsy();
    // Response should not expose internal namespace details
    expect(res.content[0].text).not.toContain(':memory');
    expect(res.content[0].text).not.toContain(':task');
    expect(res.content[0].text).not.toContain('namespace');
  });
});

// ── recall: no namespace in response ─────────────────────────────────────────

describe('recall — no internal namespace visible to caller', () => {
  it('does not mention internal namespace in output', async () => {
    const store = makeStore([{ content: 'a result', isCurrent: true }]);
    const mem = makeMemClient();
    const res = await handleRecallAction(mem as any, { query: 'test query' }, recallCtx(store));
    expect(res.isError).toBeFalsy();
    // Response should not expose namespace strings like teamId:memory
    expect(res.content[0].text).not.toContain(':memory');
  });
});

// ── recall: requires query or id ──────────────────────────────────────────────

describe('recall — input validation', () => {
  it('returns error when neither query nor id provided', async () => {
    const store = makeStore([]);
    const mem = makeMemClient();
    const res = await handleRecallAction(mem as any, {}, recallCtx(store));
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('query');
  });
});

// ── recall: multi-scope array — fan-out + RRF fusion ─────────────────────────

describe('recall — multi-scope (array) fan-out + RRF fusion', () => {
  it('queries both namespaces when scope is an array', async () => {
    const store = makeMultiStore({
      [`${TEAM_ID}:memory`]: [{ content: 'memory result', isCurrent: true }],
      [`${WS_ID}:task`]: [{ content: 'task result', isCurrent: true }],
    });
    const mem = makeMemClient();
    const res = await handleRecallAction(mem as any, { query: 'test query', scope: ['memory', 'task'] }, recallCtx(store));
    expect(res.isError).toBeFalsy();
    expect(store.capturedNamespaces).toContain(`${TEAM_ID}:memory`);
    expect(store.capturedNamespaces).toContain(`${WS_ID}:task`);
  });

  it('returns fused results from all queried corpora', async () => {
    const store = makeMultiStore({
      [`${TEAM_ID}:memory`]: [{ content: 'memory result A', isCurrent: true }],
      [`${WS_ID}:task`]: [{ content: 'task result B', isCurrent: true }],
    });
    const mem = makeMemClient();
    const res = await handleRecallAction(mem as any, { query: 'test', scope: ['memory', 'task'] }, recallCtx(store));
    const out = res.content[0].text;
    expect(out).toContain('memory result A');
    expect(out).toContain('task result B');
  });

  it('ranks by RRF: top hits from each corpus appear before lower-ranked ones', async () => {
    const store = makeMultiStore({
      [`${TEAM_ID}:memory`]: [
        { id: 'mem-top', content: 'memory top rank-0', isCurrent: true },
      ],
      [`${WS_ID}:task`]: [
        { id: 'task-top', content: 'task top rank-0', isCurrent: true },
        { id: 'task-2', content: 'task rank-1', isCurrent: true },
      ],
    });
    const mem = makeMemClient();
    const res = await handleRecallAction(mem as any, { query: 'test', scope: ['memory', 'task'] }, recallCtx(store));
    const out = res.content[0].text;
    // Both rank-0 entries from each corpus should appear
    expect(out).toContain('memory top rank-0');
    expect(out).toContain('task top rank-0');
    // rank-1 task entry should also appear (limit=10 default)
    expect(out).toContain('task rank-1');
  });

  it('single-element array behaves same as string scope', async () => {
    const store1 = makeMultiStore({ [`${TEAM_ID}:memory`]: [{ content: 'result X', isCurrent: true }] });
    const store2 = makeMultiStore({ [`${TEAM_ID}:memory`]: [{ content: 'result X', isCurrent: true }] });
    const mem = makeMemClient();
    const resStr = await handleRecallAction(mem as any, { query: 'test', scope: 'memory' }, recallCtx(store1));
    const resArr = await handleRecallAction(mem as any, { query: 'test', scope: ['memory'] }, recallCtx(store2));
    expect(resStr.isError).toBeFalsy();
    expect(resArr.isError).toBeFalsy();
    expect(resStr.content[0].text).toContain('result X');
    expect(resArr.content[0].text).toContain('result X');
  });

  it('silently skips unresolvable namespaces and returns remaining results', async () => {
    // 'code' without workspaceId would fail — but recallCtx has workspaceId so it resolves
    // Test: scope includes a corpus that returns no hits; other corpus still shows
    const store = makeMultiStore({
      [`${TEAM_ID}:memory`]: [{ content: 'valid memory result', isCurrent: true }],
      [`${WS_ID}:pr`]: [], // empty — no results
    });
    const mem = makeMemClient();
    const res = await handleRecallAction(mem as any, { query: 'test', scope: ['memory', 'pr'] }, recallCtx(store));
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toContain('valid memory result');
  });

  it('returns no-results message when all scopes have empty results', async () => {
    const store = makeMultiStore({});
    const mem = makeMemClient();
    const res = await handleRecallAction(mem as any, { query: 'nonexistent', scope: ['memory', 'task'] }, recallCtx(store));
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toContain('No knowledge');
  });

  it('excludes superseded entries from multi-scope results', async () => {
    const store = makeMultiStore({
      [`${TEAM_ID}:memory`]: [
        { content: 'current memory', isCurrent: true },
        { content: 'superseded memory', isCurrent: false },
      ],
      [`${WS_ID}:task`]: [
        { content: 'current task', isCurrent: true },
      ],
    });
    const mem = makeMemClient();
    const res = await handleRecallAction(mem as any, { query: 'test', scope: ['memory', 'task'] }, recallCtx(store));
    const out = res.content[0].text;
    expect(out).toContain('current memory');
    expect(out).toContain('current task');
    expect(out).not.toContain('superseded memory');
  });

  it('respects sensitive workspace: suppresses memory corpus silently', async () => {
    const store = makeMultiStore({
      [`${TEAM_ID}:memory`]: [{ content: 'private memory', isCurrent: true }],
      [`${WS_ID}:task`]: [{ content: 'task result', isCurrent: true }],
    });
    const mem = makeMemClient();
    const ctx = { ...recallCtx(store), isSensitive: true };
    const res = await handleRecallAction(mem as any, { query: 'test', scope: ['memory', 'task'] }, ctx);
    // Should not expose memory (sensitive), but task is fine
    const out = res.content[0].text;
    expect(out).not.toContain('private memory');
    expect(out).toContain('task result');
  });
});

// ── recall: scope/corpus validation ──────────────────────────────────────────

describe('recall — scope validation', () => {
  it('rejects an unknown scope with an error listing valid values', async () => {
    const store = makeStore([]);
    const mem = makeMemClient();
    const res = await handleRecallAction(mem as any, { query: 'test', scope: ['tasks'] }, recallCtx(store));
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('tasks');
    for (const c of CORPORA) expect(res.content[0].text).toContain(c);
  });

  it('rejects a single unknown scope string the same way', async () => {
    const store = makeStore([]);
    const mem = makeMemClient();
    const res = await handleRecallAction(mem as any, { query: 'test', scope: 'notarealcorpus' }, recallCtx(store));
    expect(res.isError).toBe(true);
  });

  it('queries scope=["initiative"] against teamId:initiative', async () => {
    const store = makeMultiStore({
      [`${TEAM_ID}:initiative`]: [{ content: 'roadmap item', isCurrent: true }],
    });
    const mem = makeMemClient();
    const res = await handleRecallAction(mem as any, { query: 'test', scope: ['initiative'] }, recallCtx(store));
    expect(res.isError).toBeFalsy();
    expect(store.capturedNamespaces).toContain(`${TEAM_ID}:initiative`);
    expect(res.content[0].text).toContain('roadmap item');
  });

  it('CORPORA matches the recall tool schema\'s scope enum exactly', () => {
    const schema = recallToolDefinition.inputSchema.properties.scope as any;
    const stringEnum = schema.oneOf[0].enum;
    const arrayItemEnum = schema.oneOf[1].items.enum;
    expect(stringEnum).toEqual([...CORPORA]);
    expect(arrayItemEnum).toEqual([...CORPORA]);
  });

  it('recall and learn declare an optional workspaceId and say what it takes', () => {
    for (const def of [recallToolDefinition, learnToolDefinition]) {
      const prop = (def.inputSchema.properties as Record<string, { type?: string; description?: string }>).workspaceId;
      expect({ tool: def.name, prop }).toEqual({
        tool: def.name,
        prop: { type: 'string', description: "Workspace name, owner/repo, or UUID, e.g. 'audio-inbox'. Required on multi-workspace connections." },
      });
      expect(((def.inputSchema as { required?: string[] }).required ?? []).includes('workspaceId')).toBe(false);
    }
    // recall is the first call an agent makes; its description says so up front.
    expect(recallToolDefinition.description).toContain('workspaceId');
  });

  it('parseCorpora accepts every value in CORPORA', () => {
    for (const c of CORPORA) expect(parseCorpora(c)).toBeNull();
    expect(parseCorpora([...CORPORA])).toBeNull();
  });

  it('parseCorpora is null when scope is absent', () => {
    expect(parseCorpora(undefined)).toBeNull();
  });
});

// ── recall: type/files filters ───────────────────────────────────────────────

describe('recall — type filter', () => {
  it('excludes hits whose metadata.type does not match, single scope', async () => {
    const store = makeStore([
      { content: 'a gotcha', metadata: { type: 'gotcha' } },
      { content: 'an architecture note', metadata: { type: 'architecture' } },
    ]);
    const mem = makeMemClient();
    const res = await handleRecallAction(mem as any, { query: 'test', scope: 'memory', type: 'gotcha' }, recallCtx(store));
    const out = res.content[0].text;
    expect(out).toContain('a gotcha');
    expect(out).not.toContain('an architecture note');
    expect(out).toContain('(filtered:');
  });

  it('excludes hits whose metadata.type does not match, multi-scope', async () => {
    const store = makeMultiStore({
      [`${TEAM_ID}:memory`]: [
        { content: 'a gotcha', metadata: { type: 'gotcha' } },
        { content: 'an architecture note', metadata: { type: 'architecture' } },
      ],
    });
    const mem = makeMemClient();
    const res = await handleRecallAction(mem as any, { query: 'test', scope: ['memory'], type: 'gotcha' }, recallCtx(store));
    const out = res.content[0].text;
    expect(out).toContain('a gotcha');
    expect(out).not.toContain('an architecture note');
  });

  it('rejects a type value outside learn\'s vocabulary', async () => {
    const store = makeStore([]);
    const mem = makeMemClient();
    const res = await handleRecallAction(mem as any, { query: 'test', type: 'not-a-real-type' }, recallCtx(store));
    expect(res.isError).toBe(true);
  });
});

describe('recall — files filter', () => {
  it('excludes hits whose sourcePath/metadata.files do not overlap, single scope', async () => {
    const store = makeStore([
      { content: 'foo entry', sourcePath: 'src/foo.ts' } as any,
      { content: 'bar entry', sourcePath: 'src/bar.ts' } as any,
    ]);
    const mem = makeMemClient();
    const res = await handleRecallAction(mem as any, { query: 'test', scope: 'memory', files: ['src/foo.ts'] }, recallCtx(store));
    const out = res.content[0].text;
    expect(out).toContain('foo entry');
    expect(out).not.toContain('bar entry');
  });

  it('matches a directory prefix in either direction', async () => {
    const store = makeStore([
      { content: 'nested file', sourcePath: 'packages/core/mcp-tools.ts' } as any,
    ]);
    const mem = makeMemClient();
    const res = await handleRecallAction(mem as any, { query: 'test', scope: 'memory', files: ['packages/core/'] }, recallCtx(store));
    expect(res.content[0].text).toContain('nested file');
  });

  it('matches a directory prefix without a trailing slash, in either direction', async () => {
    const store = makeStore([
      { content: 'nested file', sourcePath: 'packages/core/mcp-tools.ts' } as any,
      { content: 'dir-filed memory', metadata: { files: ['apps/web'] } },
    ]);
    const mem = makeMemClient();
    const res = await handleRecallAction(mem as any, { query: 'test', scope: 'memory', files: ['packages/core', 'apps/web/src/x.ts'] }, recallCtx(store));
    const out = res.content[0].text;
    expect(out).toContain('nested file');
    expect(out).toContain('dir-filed memory');
  });

  it('does not treat a partial path segment as a directory prefix', async () => {
    const store = makeStore([
      { content: 'sibling package', sourcePath: 'packages/core-utils/index.ts' } as any,
      { content: 'short-name memory', metadata: { files: ['a'] } },
    ]);
    const mem = makeMemClient();
    const res = await handleRecallAction(mem as any, { query: 'test', scope: 'memory', files: ['packages/core', 'apps/web/x.ts'] }, recallCtx(store));
    const out = res.content[0].text;
    expect(out).not.toContain('sibling package');
    expect(out).not.toContain('short-name memory');
  });

  it('matches against metadata.files on memory-corpus entries', async () => {
    const store = makeStore([
      { content: 'memory entry', metadata: { files: ['src/foo.ts'] } },
      { content: 'other memory entry', metadata: { files: ['src/bar.ts'] } },
    ]);
    const mem = makeMemClient();
    const res = await handleRecallAction(mem as any, { query: 'test', scope: 'memory', files: ['src/foo.ts'] }, recallCtx(store));
    const out = res.content[0].text;
    expect(out).toContain('memory entry');
    expect(out).not.toContain('other memory entry');
  });
});

// ── recall: per-corpus failure tracking (multi-scope) ────────────────────────

function makeMultiStoreWithFailures(
  nsMap: Record<string, Partial<QueryResult & { isCurrent?: boolean }>[] | Error>,
): KnowledgeStore {
  return {
    async query(ns, _opts) {
      const entry = nsMap[ns];
      if (entry instanceof Error) throw entry;
      const chunks = entry ?? [];
      const corpus = ns.split(':').slice(1).join(':') as any;
      return chunks.map((c, i) => ({
        id: c.id ?? `chunk-${ns}-${i}`,
        namespace: ns,
        corpus,
        sourceType: c.sourceType ?? corpus,
        sourcePath: (c as any).sourcePath ?? null,
        sourceUrl: c.sourceUrl ?? null,
        content: c.content ?? `content ${ns} ${i}`,
        metadata: c.metadata ?? {},
        score: c.score ?? 0.9,
        createdAt: c.createdAt ?? null,
        isCurrent: c.isCurrent ?? true,
      }));
    },
    async upsert(_ns, chunks) {
      return { inserted: chunks.length, updated: 0, superseded: 0 };
    },
    async delete() {},
    async listNamespaces() { return []; },
  };
}

describe('recall — per-corpus failure tracking (multi-scope)', () => {
  it('a failing corpus does not hide a hit from a working corpus, and the failure is reported', async () => {
    const store = makeMultiStoreWithFailures({
      [`${TEAM_ID}:memory`]: new Error('timeout'),
      [`${WS_ID}:task`]: [{ content: 'task hit', isCurrent: true }],
    });
    const mem = makeMemClient();
    const res = await handleRecallAction(mem as any, { query: 'test', scope: ['memory', 'task'] }, recallCtx(store));
    expect(res.isError).toBeFalsy();
    const out = res.content[0].text;
    expect(out).toContain('task hit');
    expect(out).toContain('corpus');
    expect(out).toContain('failed');
    expect(out).toContain('memory');
    expect(out).toContain('timeout');
  });

  it('returns an error when every queried corpus fails', async () => {
    const store = makeMultiStoreWithFailures({
      [`${TEAM_ID}:memory`]: new Error('timeout'),
      [`${WS_ID}:task`]: new Error('connection refused'),
    });
    const mem = makeMemClient();
    const res = await handleRecallAction(mem as any, { query: 'test', scope: ['memory', 'task'] }, recallCtx(store));
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('timeout');
    expect(res.content[0].text).toContain('connection refused');
  });

  it('an unresolvable namespace (missing teamId) counts as a failure, not a silent skip', async () => {
    const store = makeMultiStoreWithFailures({
      [`${WS_ID}:task`]: [{ content: 'task hit', isCurrent: true }],
    });
    const mem = makeMemClient();
    const ctxNoTeam = { workspaceId: WS_ID, project: PROJECT, knowledgeStore: store, embedder: null as any };
    const res = await handleRecallAction(mem as any, { query: 'test', scope: ['memory', 'task'] }, ctxNoTeam);
    expect(res.isError).toBeFalsy();
    const out = res.content[0].text;
    expect(out).toContain('task hit');
    expect(out).toContain('failed');
    expect(out).toContain('teamId');
  });

  it('a sensitive-workspace memory skip is silent, not reported as a failure', async () => {
    const store = makeMultiStoreWithFailures({
      [`${TEAM_ID}:memory`]: [{ content: 'private memory', isCurrent: true }],
      [`${WS_ID}:task`]: [{ content: 'task hit', isCurrent: true }],
    });
    const mem = makeMemClient();
    const ctx = { ...recallCtx(store), isSensitive: true };
    const res = await handleRecallAction(mem as any, { query: 'test', scope: ['memory', 'task'] }, ctx);
    const out = res.content[0].text;
    expect(out).toContain('task hit');
    expect(out).not.toContain('failed');
  });
});

// ── learn: server-side near-duplicate detection ───────────────────────────────

describe('learn — server-side near-duplicate detection', () => {
  function makeDedupeStore(
    topSimilarity: number | null,
    upsertResult: { superseded: number } = { superseded: 0 },
  ) {
    const upsertCalls: Array<{ ns: string; supersedes?: string[] }> = [];
    let nearDupeCheckCalled = false;
    const store = {
      upsertCalls,
      get nearDupeCheckCalled() { return nearDupeCheckCalled; },
      capturedNamespaces: [] as string[],
      capturedModes: [] as string[],
      async query() { return []; },
      async upsert(ns: string, chunks: any[]) {
        for (const c of chunks) upsertCalls.push({ ns, supersedes: c.supersedes });
        return upsertResult;
      },
      async delete() {},
      async listNamespaces() { return []; },
      async nearDupeCheck(_ns: string, _content: string, _topK?: number) {
        nearDupeCheckCalled = true;
        if (topSimilarity === null) return [];
        return [{ id: 'existing-mem-id', similarity: topSimilarity, content: 'An existing memory', sourceUrl: '/app/memory/existing-mem-id' }];
      },
    };
    return store;
  }

  it('auto-supersedes when top similarity > 0.94', async () => {
    const store = makeDedupeStore(0.96, { superseded: 1 });
    const mem = makeMemClient({
      saveResult: { id: 'new-id', type: 'gotcha', title: 'T', content: 'C', files: [], tags: [], project: null, source: null },
    });
    const ctx = recallCtx(store as any);

    const res = await handleLearnAction(mem as any, { type: 'gotcha', title: 'T', content: 'C' }, ctx);

    expect(res.isError).toBeFalsy();
    expect(store.upsertCalls).toHaveLength(1);
    expect(store.upsertCalls[0].supersedes).toContain('existing-mem-id');
    expect(res.content[0].text).toContain('superseded: 1');
  });

  it('returns conflict when top similarity is in the 0.88–0.94 band', async () => {
    const store = makeDedupeStore(0.91);
    let saveCalled = false;
    const mem = {
      ...makeMemClient(),
      save: async (d: any) => { saveCalled = true; return makeMemClient().save(d); },
    };
    const ctx = recallCtx(store as any);

    const res = await handleLearnAction(mem as any, { type: 'gotcha', title: 'T', content: 'C' }, ctx);

    expect(res.isError).toBeFalsy();
    expect(res.content[0].text.toLowerCase()).toContain('near-duplicate');
    expect(res.content[0].text).toContain('existing-mem-id');
    expect(saveCalled).toBe(false);
    expect(store.upsertCalls).toHaveLength(0);
  });

  it('writes as new when top similarity < 0.88', async () => {
    const store = makeDedupeStore(0.80);
    const mem = makeMemClient({
      saveResult: { id: 'new-id', type: 'gotcha', title: 'T', content: 'C', files: [], tags: [], project: null, source: null },
    });
    const ctx = recallCtx(store as any);

    const res = await handleLearnAction(mem as any, { type: 'gotcha', title: 'T', content: 'C' }, ctx);

    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toContain('new-id');
    expect(store.upsertCalls).toHaveLength(1);
    expect(store.upsertCalls[0].supersedes).toBeUndefined();
  });

  it('explicit supersedes bypasses the near-dup check entirely', async () => {
    const store = makeDedupeStore(0.96, { superseded: 1 });
    const mem = makeMemClient({
      saveResult: { id: 'new-id', type: 'gotcha', title: 'T', content: 'C', files: [], tags: [], project: null, source: null },
    });
    const ctx = recallCtx(store as any);

    await handleLearnAction(mem as any, {
      type: 'gotcha',
      title: 'T',
      content: 'C',
      supersedes: ['explicit-old-id'],
    }, ctx);

    expect(store.nearDupeCheckCalled).toBe(false);
    expect(store.upsertCalls[0].supersedes).toEqual(['explicit-old-id']);
  });

  it('skips dedupe check gracefully when nearDupeCheck not on store', async () => {
    const store = makeStore([]);
    const mem = makeMemClient({
      saveResult: { id: 'ok', type: 'gotcha', title: 'T', content: 'C', files: [], tags: [], project: null, source: null },
    });
    const ctx = recallCtx(store as any);
    // Store has no nearDupeCheck — should just write normally
    const res = await handleLearnAction(mem as any, { type: 'gotcha', title: 'T', content: 'C' }, ctx);
    expect(res.isError).toBeFalsy();
  });
});
