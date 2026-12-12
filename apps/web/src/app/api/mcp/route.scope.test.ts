/**
 * Request-scope checks at the /api/mcp entry point.
 *
 * Invariant: a `?workspace=` URL parameter is honoured only when the workspace
 * belongs to the calling token's team, or the calling account is explicitly
 * linked to it. Anything else is refused with one generic 403 before any tool
 * runs, so "does not exist" and "not yours" look the same.
 */

import { describe, it, expect, mock, beforeEach, afterEach } from 'bun:test';
import { PgDialect } from 'drizzle-orm/pg-core';
import * as realMcpTools from '@buildd/core/mcp-tools';

const OWN_WS = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const FOREIGN_WS = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const LINKED_WS = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
// Another workspace of the caller's own team.
const SIBLING_WS = 'ffffffff-ffff-ffff-ffff-ffffffffffff';
const TEAM_A = 'team-a';
const TEAM_B = 'team-b';
const ACCOUNT_ID = 'acc-1';

const WORKSPACE_ROWS: Record<string, { teamId: string; dataClass: string; repo: string | null; name: string }> = {
  [OWN_WS]: { teamId: TEAM_A, dataClass: 'standard', repo: null, name: 'own' },
  [FOREIGN_WS]: { teamId: TEAM_B, dataClass: 'standard', repo: null, name: 'foreign' },
  [LINKED_WS]: { teamId: TEAM_B, dataClass: 'standard', repo: null, name: 'linked' },
  [SIBLING_WS]: { teamId: TEAM_A, dataClass: 'standard', repo: null, name: 'sibling' },
};

const dialect = new PgDialect();
/** Render a drizzle predicate to SQL text + params so the WHERE is observable. */
function render(where: any): { sql: string; params: unknown[] } {
  const q = dialect.sqlToQuery(where);
  return { sql: q.sql, params: q.params };
}

// The workspace lookup keys on the id param inside the rendered predicate.
// Postgres rejects a non-UUID compared to a uuid column (22P02); the mocks
// throw the same way so a lookup on a malformed id is observable.
function assertUuidParams(params: unknown[]) {
  for (const p of params) {
    if (typeof p === 'string' && !/^[0-9a-f-]{36}$/i.test(p) && !p.startsWith('team-') && !p.startsWith('acc-')) {
      throw new Error('invalid input syntax for type uuid');
    }
  }
}

const mockWorkspacesFindFirst = mock(async (opts: any) => {
  const { params } = render(opts.where);
  assertUuidParams(params);
  const id = params.find(p => typeof p === 'string' && WORKSPACE_ROWS[p as string]) as string | undefined;
  return id ? { id, ...WORKSPACE_ROWS[id] } : null;
});
// Only LINKED_WS carries an explicit link for the calling account.
const linkWheres: any[] = [];
const mockAccountWorkspacesFindFirst = mock(async (opts: any) => {
  linkWheres.push(opts.where);
  const { params } = render(opts.where);
  return params.includes(ACCOUNT_ID) && params.includes(LINKED_WS)
    ? { accountId: ACCOUNT_ID, workspaceId: LINKED_WS }
    : null;
});

// The worker a `?worker=` lookup finds; null unless a test sets one.
let workerRow: any = null;
// Workspaces the `?repo=` resolver sees (id, name, repo).
let repoRows: any[] = [];

const mockAuthenticateApiKey = mock(async () => ({ id: ACCOUNT_ID, level: 'worker', teamId: TEAM_A, authType: 'api' } as any));
const mockHandleBuilddAction = mock(async (..._args: any[]) => ({ content: [{ type: 'text', text: '{}' }] }));
const mockHandleRecallAction = mock(async () => ({ content: [{ type: 'text', text: '{"recalled":true}' }] }));

// Every self-call goes over (mocked) HTTP here; the in-process read path is
// lib/mcp-local-reads.test.ts.
mock.module('@/lib/mcp-local-reads', () => ({ runLocalRead: async () => null }));
mock.module('@/lib/api-auth', () => ({ authenticateApiKey: mockAuthenticateApiKey }));

mock.module('@buildd/core/db', () => ({
  db: {
    query: {
      workspaces: { findFirst: mockWorkspacesFindFirst },
      accountWorkspaces: {
        findFirst: mockAccountWorkspacesFindFirst,
        findMany: mock(async () => []),
      },
      teams: { findFirst: mock(async () => null) },
      workers: {
        findFirst: mock(async (opts: any) => {
          assertUuidParams(render(opts.where).params);
          return workerRow;
        }),
      },
      tasks: { findFirst: mock(async () => null) },
    },
    select: mock(() => ({
      from: mock(() => ({ where: mock(() => Object.assign(Promise.resolve(repoRows), { limit: mock(async () => []) })) })),
    })),
  },
}));

mock.module('@buildd/core/knowledge-store', () => ({
  PgVectorStore: class {
    upsert() { return Promise.resolve([]); }
    search() { return Promise.resolve([]); }
  },
  getVoyageEmbedder: () => null,
  getVoyageReranker: () => null,
}));

mock.module('@buildd/core/memory-store', () => ({ MemoryStore: class {} }));

mock.module('@/lib/memory-helper', () => ({
  getMemoryStoreForTeam: mock(async () => ({ id: 'store-1' })),
}));

mock.module('@buildd/core/mcp-tools', () => ({
  ...realMcpTools,
  handleBuilddAction: mockHandleBuilddAction,
  handleMemoryAction: mock(async () => ({ content: [{ type: 'text', text: '{}' }] })),
  handleRecallAction: mockHandleRecallAction,
  handleLearnAction: mock(async () => ({ content: [{ type: 'text', text: '{}' }] })),
}));

const mockTouchInteractiveWorkers = mock((_opts: { accountId: string; userId?: string | null; level: string }) => {});
mock.module('@/lib/interactive-worker-liveness', () => ({
  scheduleInteractiveTouch: mockTouchInteractiveWorkers,
}));

import { GET, HEAD, POST } from './route';

describe('/api/mcp HEAD', () => {
  // Reachability checks and some clients probe with HEAD: it gets the same
  // challenge headers as GET, with no body.
  it('answers an unauthenticated HEAD with the 401 challenge and no body', async () => {
    const res = await HEAD(new Request('http://localhost/api/mcp', { method: 'HEAD' }));
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toContain('resource_metadata=');
    expect(await res.text()).toBe('');
  });
});

describe('/api/mcp GET', () => {
  // A connector setup check probes with a plain GET before any sign-in: it must
  // find the same OAuth challenge a POST gets, not a bare 405.
  it('answers an unauthenticated GET with the 401 sign-in challenge', async () => {
    const res = await GET(new Request('http://localhost/api/mcp'));
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toContain('resource_metadata=');
  });

  it('still refuses a signed-in GET with 405, so clients do not poll for SSE', async () => {
    const res = await GET(new Request('http://localhost/api/mcp', { headers: { Authorization: 'Bearer bld_test' } }));
    expect(res.status).toBe(405);
  });
});

function recallRequest(query: string) {
  return new Request(`http://localhost/api/mcp${query}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: 'Bearer bld_test',
    },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'recall', arguments: { query: 'x' } },
    }),
  });
}

describe('/api/mcp ?repo= scope', () => {
  beforeEach(() => {
    mockHandleRecallAction.mockClear();
    repoRows = [];
  });

  it('refuses an unresolvable ?repo= at connect instead of continuing unscoped', async () => {
    const res = await POST(recallRequest('?repo=acme/missing'));
    expect(res.status).toBe(403);
    expect(await res.text()).toContain('?workspace=');
    expect(mockHandleRecallAction).not.toHaveBeenCalled();
  });

  it('refuses an ambiguous bare name and lists owner/repo only', async () => {
    repoRows = [
      { id: OWN_WS, name: 'one', repo: 'https://github.com/acme/app' },
      { id: SIBLING_WS, name: 'two', repo: 'https://github.com/beta/app' },
    ];
    const res = await POST(recallRequest('?repo=app'));
    expect(res.status).toBe(403);
    const body = await res.text();
    expect(body).toContain('acme/app');
    expect(body).not.toContain(OWN_WS);
  });

  it('binds the workspace from owner/repo so recall works for an oauth account', async () => {
    mockAuthenticateApiKey.mockImplementationOnce(async () => ({ id: ACCOUNT_ID, level: 'worker', teamId: TEAM_A, authType: 'oauth' } as any));
    repoRows = [{ id: OWN_WS, name: 'own', repo: 'https://github.com/acme/app' }];
    const res = await POST(recallRequest('?repo=acme/app'));
    expect(res.status).toBe(200);
    const ctx = (mockHandleRecallAction.mock.calls[0] as any[])[2];
    expect(ctx.workspaceId).toBe(OWN_WS);
  });
});

describe('/api/mcp ?workspace= scope', () => {
  beforeEach(() => {
    mockHandleRecallAction.mockClear();
    linkWheres.length = 0;
  });

  it("refuses a workspace owned by another team", async () => {
    const res = await POST(recallRequest(`?workspace=${FOREIGN_WS}`));
    expect(res.status).toBe(403);
    expect(mockHandleRecallAction).not.toHaveBeenCalled();
  });

  it('refuses an unknown workspace with the same response as a foreign one', async () => {
    const unknown = await POST(recallRequest('?workspace=dddddddd-dddd-dddd-dddd-dddddddddddd'));
    const foreign = await POST(recallRequest(`?workspace=${FOREIGN_WS}`));
    expect(unknown.status).toBe(403);
    expect(await unknown.json()).toEqual(await foreign.json());
  });

  it('refuses a malformed workspace id with the same 403 as a foreign one', async () => {
    const malformed = await POST(recallRequest('?workspace=not-a-uuid'));
    const foreign = await POST(recallRequest(`?workspace=${FOREIGN_WS}`));
    expect(malformed.status).toBe(403);
    expect(await malformed.json()).toEqual(await foreign.json());
    expect(mockHandleRecallAction).not.toHaveBeenCalled();
  });

  it('refuses a malformed worker id with 403 rather than a server error', async () => {
    const res = await POST(recallRequest(`?workspace=${OWN_WS}&worker=not-a-uuid`));
    expect(res.status).toBe(403);
    expect(mockHandleRecallAction).not.toHaveBeenCalled();
  });

  it("accepts the caller's own team's workspace", async () => {
    const res = await POST(recallRequest(`?workspace=${OWN_WS}`));
    expect(res.status).toBe(200);
    expect(mockHandleRecallAction).toHaveBeenCalled();
  });

  it('accepts a workspace the calling account is explicitly linked to', async () => {
    const res = await POST(recallRequest(`?workspace=${LINKED_WS}`));
    expect(res.status).toBe(200);
    expect(mockHandleRecallAction).toHaveBeenCalled();
  });

  it('keys the link lookup on both the calling account and the requested workspace', async () => {
    await POST(recallRequest(`?workspace=${FOREIGN_WS}`));
    expect(linkWheres.length).toBeGreaterThan(0);
    const { sql, params } = render(linkWheres[0]);
    expect(sql).toContain('"account_id"');
    expect(sql).toContain('"workspace_id"');
    expect(params).toContain(ACCOUNT_ID);
    expect(params).toContain(FOREIGN_WS);
  });
});

describe('/api/mcp key restricted to some workspaces', () => {
  const restricted = () => mockAuthenticateApiKey.mockImplementationOnce(async () => ({
    id: ACCOUNT_ID, level: 'worker', teamId: TEAM_A, authType: 'api', workspaceIds: [OWN_WS],
  } as any));

  beforeEach(() => mockHandleRecallAction.mockClear());

  it('naming no workspace says to add ?repo= or ?workspace=', async () => {
    restricted();
    const res = await POST(recallRequest(''));
    expect(res.status).toBe(403);
    expect(res.headers.get('content-type')).toContain('application/json');
    const body = await res.json();
    expect(body.error).toBe('forbidden');
    expect(body.message).toContain('?repo=<owner/name>');
    expect(body.message).toContain('?workspace=<id>');
    expect(mockHandleRecallAction).not.toHaveBeenCalled();
  });

  it('naming a workspace outside the restriction keeps the generic refusal', async () => {
    restricted();
    const res = await POST(recallRequest(`?workspace=${SIBLING_WS}`));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'forbidden' });
    expect(mockHandleRecallAction).not.toHaveBeenCalled();
  });
});

// Friction 92866723: every MCP request from a token is liveness for the
// interactive workers that token claimed, so the reaper keeps them.
describe('/api/mcp interactive worker liveness', () => {
  beforeEach(() => mockTouchInteractiveWorkers.mockClear());

  it("touches the calling account's interactive workers on an accepted call", async () => {
    const res = await POST(recallRequest(`?workspace=${OWN_WS}`));
    expect(res.status).toBe(200);
    expect(mockTouchInteractiveWorkers).toHaveBeenCalledTimes(1);
    expect(mockTouchInteractiveWorkers.mock.calls[0][0]).toMatchObject({ accountId: ACCOUNT_ID, userId: null, level: 'worker' });
  });

  it('touches nothing for a refused request', async () => {
    const res = await POST(recallRequest(`?workspace=${FOREIGN_WS}`));
    expect(res.status).toBe(403);
    expect(mockTouchInteractiveWorkers).not.toHaveBeenCalled();
  });
});

// The REST routes can only tell a person's MCP session from a client that
// merely sends runner: 'mcp' by a marker this route signs server-side.
describe('/api/mcp signs the interactive session marker on internal API calls', () => {
  it('every internal call carries a marker that verifies for the calling account', async () => {
    const saved = process.env.AUTH_SECRET;
    process.env.AUTH_SECRET = 'scope-test-secret';
    const realFetch = globalThis.fetch;
    const seen: Array<Record<string, string>> = [];
    globalThis.fetch = (async (_url: any, init: any) => {
      seen.push(init.headers);
      return new Response('{}', { status: 200 });
    }) as any;
    try {
      mockHandleBuilddAction.mockClear();
      const res = await POST(new Request(`http://localhost/api/mcp?workspace=${OWN_WS}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: 'Bearer bld_test' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'buildd', arguments: { action: 'list_tasks', params: {} } } }),
      }));
      expect(res.status).toBe(200);
      const api = (mockHandleBuilddAction.mock.calls[0] as any[])[0];
      await api('/api/workers/claim', { method: 'POST', body: '{}' });
      const { INTERACTIVE_SESSION_HEADER, verifyInteractiveSession } = await import('@/lib/interactive-session');
      expect(verifyInteractiveSession(seen[0][INTERACTIVE_SESSION_HEADER], ACCOUNT_ID)).toEqual({ userId: null, sessionKey: null });
      expect(verifyInteractiveSession(seen[0][INTERACTIVE_SESSION_HEADER], 'someone-else')).toBeNull();
    } finally {
      globalThis.fetch = realFetch;
      if (saved === undefined) delete process.env.AUTH_SECRET; else process.env.AUTH_SECRET = saved;
    }
  });
});

// Review of #3072: a bld_ key has no session user, so every session on the key
// kept every other session's interactive claims alive. The route hands each
// client an Mcp-Session-Id; an echoed one scopes the touch and the marker.
describe('/api/mcp session id keys interactive liveness per session', () => {
  let saved: string | undefined;
  beforeEach(() => {
    mockTouchInteractiveWorkers.mockClear();
    saved = process.env.AUTH_SECRET;
    process.env.AUTH_SECRET = 'scope-test-secret';
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.AUTH_SECRET; else process.env.AUTH_SECRET = saved;
  });

  const call = (sessionId?: string) => POST(new Request(`http://localhost/api/mcp?workspace=${OWN_WS}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: 'Bearer bld_test',
      ...(sessionId ? { 'mcp-session-id': sessionId } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'recall', arguments: { query: 'x' } } }),
  }));

  it('a request without one gets one to echo, and is keyless itself', async () => {
    const res = await call();
    const { verifyMcpSessionId } = await import('@/lib/interactive-session');
    expect(verifyMcpSessionId(res.headers.get('mcp-session-id'), ACCOUNT_ID)).toBeTruthy();
    expect(mockTouchInteractiveWorkers.mock.calls[0][0]).toMatchObject({ sessionKey: null });
  });

  it('an echoed id scopes the touch to that session, and is handed back unchanged', async () => {
    const { mintMcpSessionId, verifyMcpSessionId } = await import('@/lib/interactive-session');
    const id = mintMcpSessionId(ACCOUNT_ID)!;
    const res = await call(id);
    expect(res.headers.get('mcp-session-id')).toBe(id);
    expect(mockTouchInteractiveWorkers.mock.calls[0][0]).toMatchObject({ accountId: ACCOUNT_ID, sessionKey: verifyMcpSessionId(id, ACCOUNT_ID) });
  });

  it("another account's id is not this session", async () => {
    const { mintMcpSessionId } = await import('@/lib/interactive-session');
    const res = await call(mintMcpSessionId('someone-else')!);
    expect(mockTouchInteractiveWorkers.mock.calls[0][0]).toMatchObject({ sessionKey: null });
    expect(res.headers.get('mcp-session-id')).not.toBeNull();
  });
});

describe('/api/mcp per-task token', () => {
  const OWN_WORKER = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
  const scoped = {
    id: ACCOUNT_ID, level: 'worker', teamId: TEAM_A, authType: 'api',
    taskScope: { taskId: 'task-own', workspaceId: OWN_WS, expiresAt: Date.now() + 60_000 },
  };

  beforeEach(() => {
    mockHandleRecallAction.mockClear();
    workerRow = null;
  });
  afterEach(() => {
    mockAuthenticateApiKey.mockImplementation(async () => ({ id: ACCOUNT_ID, level: 'worker', teamId: TEAM_A, authType: 'api' } as any));
    workerRow = null;
  });

  it('requires ?worker=', async () => {
    mockAuthenticateApiKey.mockImplementation(async () => scoped as any);
    const res = await POST(recallRequest(`?workspace=${OWN_WS}`));
    expect(res.status).toBe(403);
    expect(mockHandleRecallAction).not.toHaveBeenCalled();
  });

  it("refuses the same account's worker on another task", async () => {
    mockAuthenticateApiKey.mockImplementation(async () => scoped as any);
    workerRow = { accountId: ACCOUNT_ID, taskId: 'task-other', workspace: { teamId: TEAM_A } };
    const res = await POST(recallRequest(`?workspace=${OWN_WS}&worker=${OWN_WORKER}`));
    expect(res.status).toBe(403);
    expect(mockHandleRecallAction).not.toHaveBeenCalled();
  });

  it("refuses a team worker run by another account, which an account key may name", async () => {
    mockAuthenticateApiKey.mockImplementation(async () => scoped as any);
    workerRow = { accountId: 'acc-2', taskId: 'task-own', workspace: { teamId: TEAM_A } };
    const res = await POST(recallRequest(`?workspace=${OWN_WS}&worker=${OWN_WORKER}`));
    expect(res.status).toBe(403);
  });

  it('serves its own worker', async () => {
    mockAuthenticateApiKey.mockImplementation(async () => scoped as any);
    workerRow = { accountId: ACCOUNT_ID, taskId: 'task-own', workspace: { teamId: TEAM_A } };
    const res = await POST(recallRequest(`?workspace=${OWN_WS}&worker=${OWN_WORKER}`));
    expect(res.status).toBe(200);
  });

  it("refuses another workspace of the team via ?workspace=", async () => {
    mockAuthenticateApiKey.mockImplementation(async () => scoped as any);
    workerRow = { accountId: ACCOUNT_ID, taskId: 'task-own', workspace: { teamId: TEAM_A } };
    const res = await POST(recallRequest(`?workspace=${SIBLING_WS}&worker=${OWN_WORKER}`));
    expect(res.status).toBe(403);
    expect(mockHandleRecallAction).not.toHaveBeenCalled();
  });

  it("acts in its task's workspace when no ?workspace= is given, and ignores ?repo=", async () => {
    mockAuthenticateApiKey.mockImplementation(async () => scoped as any);
    workerRow = { accountId: ACCOUNT_ID, taskId: 'task-own', workspace: { teamId: TEAM_A } };
    const res = await POST(recallRequest(`?repo=sibling&worker=${OWN_WORKER}`));
    expect(res.status).toBe(200);
    const ctx = (mockHandleRecallAction.mock.calls[0] as any[])[2];
    expect(ctx.workspaceId).toBe(OWN_WS);
  });
});

// Task 11fe4d38: every internal REST call forwards the caller's bearer, so it
// goes to this server's own configured origin, never a hardcoded host. With no
// origin configured the route refuses before any outbound call.
describe('/api/mcp self-call origin', () => {
  const KEYS = ['VERCEL_URL', 'NEXTAUTH_URL', 'AUTH_URL', 'NODE_ENV'] as const;
  let saved: Record<string, string | undefined>;
  let realFetch: typeof fetch;
  let urls: string[];
  beforeEach(() => {
    saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
    for (const k of KEYS) delete process.env[k];
    realFetch = globalThis.fetch;
    urls = [];
    globalThis.fetch = (async (url: any) => { urls.push(String(url)); return new Response('{}', { status: 200 }); }) as any;
    mockHandleBuilddAction.mockClear();
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  });

  const listTasks = (origin: string) => new Request(`${origin}/api/mcp?workspace=${OWN_WS}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: 'Bearer bld_test' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'buildd', arguments: { action: 'list_tasks', params: {} } } }),
  });
  async function selfCallUrl(res: Response): Promise<string> {
    expect(res.status).toBe(200);
    const api = (mockHandleBuilddAction.mock.calls[0] as any[])[0];
    await api('/api/tasks', {});
    return urls[0];
  }

  it('refuses with a 500 config error and makes no outbound call when no origin is configured', async () => {
    process.env.NODE_ENV = 'production';
    const res = await POST(listTasks('https://buildd.dev'));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe('self_origin_unconfigured');
    expect(mockHandleBuilddAction).not.toHaveBeenCalled();
    expect(urls).toEqual([]);
  });

  it('calls the NEXTAUTH_URL origin when it is set, whatever host the request named', async () => {
    process.env.NODE_ENV = 'production';
    process.env.NEXTAUTH_URL = 'https://self.example';
    expect(await selfCallUrl(await POST(listTasks('https://attacker.example')))).toBe('https://self.example/api/tasks');
  });

  it('calls the Vercel deployment host on Vercel', async () => {
    process.env.NODE_ENV = 'production';
    process.env.VERCEL_URL = 'proj-abc.vercel.app';
    expect(await selfCallUrl(await POST(listTasks('https://buildd.dev')))).toBe('https://proj-abc.vercel.app/api/tasks');
  });

  it("uses the request's own origin only for a loopback host outside production", async () => {
    process.env.NODE_ENV = 'development';
    expect(await selfCallUrl(await POST(listTasks('http://localhost:3999')))).toBe('http://localhost:3999/api/tasks');
    mockHandleBuilddAction.mockClear();
    const foreign = await POST(listTasks('https://attacker.example'));
    expect(foreign.status).toBe(500);
    expect(mockHandleBuilddAction).not.toHaveBeenCalled();
  });
});
