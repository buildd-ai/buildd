/**
 * recall over code/docs collapses chunks of one source file into a single hit
 * by default, so a small `limit` is spent on distinct files. The best-ranked
 * chunk stands for its file, the rest are noted, and the freed slots go to the
 * next distinct files. `groupByFile: false` returns raw chunks.
 */
import { describe, it, expect } from 'bun:test';
import { handleRecallAction, recallToolDefinition } from '../mcp-tools';
import type { KnowledgeStore, QueryResult } from '../knowledge-store/types';

const WS_ID = 'bbbb0000-0000-0000-0000-000000000000';
const TEAM_ID = 'cccc0000-0000-0000-0000-000000000000';
const memClient = { batch: async () => ({ memories: [] }) } as any;
const body = (r: any) => r.content[0].text as string;

function chunk(path: string, startLine: number, endLine: number, score: number, corpus: 'code' | 'docs' = 'code'): QueryResult {
  return {
    id: `${path}#${startLine}`,
    namespace: `ws:${WS_ID}:${corpus}`,
    corpus,
    sourceType: corpus,
    sourcePath: path,
    sourceUrl: null,
    content: `content of ${path} lines ${startLine}-${endLine}`,
    metadata: { startLine, endLine },
    score,
  };
}

/** A store that returns its ranking cut to the requested topK, and records each topK. */
function storeOf(ranking: QueryResult[]) {
  const topKs: number[] = [];
  const store: KnowledgeStore = {
    async query(_ns, params) {
      topKs.push(params.topK ?? 10);
      return ranking.slice(0, params.topK ?? 10);
    },
    async upsert() {},
    async delete() {},
    async listNamespaces() { return []; },
    async countNamespace() { return ranking.length; },
  };
  return { store, topKs };
}
const ctx = (s: KnowledgeStore) => ({
  workspaceId: WS_ID, teamId: TEAM_ID, project: 'acme/widgets', knowledgeStore: s, embedder: null as any,
});

/** Headers of the returned hits, in order. */
const headers = (text: string) => text.split('\n').filter(l => l.startsWith('### '));

describe('recall groups code/docs hits by file', () => {
  it('collapses a file to its best chunk and notes the other matches', async () => {
    const { store } = storeOf([
      chunk('src/route.ts', 10, 40, 0.9),
      chunk('src/route.ts', 120, 160, 0.8),
      chunk('src/other.ts', 1, 30, 0.7),
      chunk('src/third.ts', 5, 25, 0.6),
    ]);
    const res = await handleRecallAction(memClient, { query: 'mcp route handler', scope: 'code', limit: 3 }, ctx(store));
    const text = body(res);
    const hs = headers(text);
    expect(hs).toHaveLength(3);
    expect(hs[0]).toContain('src/route.ts');
    expect(hs[1]).toContain('src/other.ts');
    expect(hs[2]).toContain('src/third.ts');
    // Best chunk kept, not the lower-ranked one.
    expect(text).toContain('content of src/route.ts lines 10-40');
    expect(text).not.toContain('content of src/route.ts lines 120-160');
    // The other match is noted with its line range.
    expect(text).toContain('+1 more matching chunk in this file: L120-160');
    expect(text).toContain('Found 3 result(s)');
  });

  it('over-fetches so the freed slots backfill with the next distinct files', async () => {
    const { store, topKs } = storeOf([
      chunk('scripts/mint.sh', 1, 20, 0.95),
      chunk('scripts/mint.sh', 21, 40, 0.94),
      chunk('scripts/mint.sh', 41, 60, 0.93),
      chunk('src/a.ts', 1, 10, 0.5),
      chunk('src/b.ts', 1, 10, 0.4),
    ]);
    const res = await handleRecallAction(memClient, { query: 'mint secret', scope: 'code', limit: 3 }, ctx(store));
    const hs = headers(body(res));
    expect(topKs[0]).toBeGreaterThan(3);
    expect(hs).toHaveLength(3);
    expect(hs[0]).toContain('scripts/mint.sh');
    expect(hs[1]).toContain('src/a.ts');
    expect(hs[2]).toContain('src/b.ts');
    expect(body(res)).toContain('+2 more matching chunks in this file: L21-40, L41-60');
    // Rank numbers stay contiguous after the collapse.
    expect(hs.map(h => h.split('.')[0])).toEqual(['### 1', '### 2', '### 3']);
  });

  it('returns fewer hits when there are fewer distinct files than limit', async () => {
    const { store } = storeOf([
      chunk('src/only.ts', 1, 10, 0.9),
      chunk('src/only.ts', 11, 20, 0.8),
    ]);
    const res = await handleRecallAction(memClient, { query: 'only', scope: 'docs', limit: 5 }, ctx(store));
    expect(headers(body(res))).toHaveLength(1);
    expect(body(res)).toContain('Found 1 result(s)');
  });

  it('groupByFile: false returns raw chunks with the old fetch size', async () => {
    const { store, topKs } = storeOf([
      chunk('scripts/mint.sh', 1, 20, 0.95),
      chunk('scripts/mint.sh', 21, 40, 0.94),
      chunk('src/a.ts', 1, 10, 0.5),
      chunk('src/b.ts', 1, 10, 0.4),
    ]);
    const res = await handleRecallAction(memClient, { query: 'mint secret', scope: 'code', limit: 3, groupByFile: false }, ctx(store));
    const hs = headers(body(res));
    expect(topKs[0]).toBe(3);
    expect(hs).toHaveLength(3);
    expect(hs[0]).toContain('scripts/mint.sh');
    expect(hs[1]).toContain('scripts/mint.sh');
    expect(hs[2]).toContain('src/a.ts');
    expect(body(res)).not.toContain('more matching chunk');
  });

  it('groups the fused multi-scope results too', async () => {
    const { store } = storeOf([
      chunk('docs/guide.md', 1, 30, 0.9, 'docs'),
      chunk('docs/guide.md', 31, 60, 0.8, 'docs'),
      chunk('docs/other.md', 1, 30, 0.7, 'docs'),
    ]);
    const res = await handleRecallAction(memClient, { query: 'guide', scope: ['docs'], limit: 2 }, ctx(store));
    const hs = headers(body(res));
    expect(hs).toHaveLength(2);
    expect(hs[0]).toContain('docs/guide.md');
    expect(hs[1]).toContain('docs/other.md');
  });

  it('documents the opt-out in the tool definition', () => {
    const props = recallToolDefinition.inputSchema.properties as Record<string, { type?: string; description?: string }>;
    expect(props.groupByFile?.type).toBe('boolean');
    expect(props.groupByFile?.description).toMatch(/file/i);
  });
});
