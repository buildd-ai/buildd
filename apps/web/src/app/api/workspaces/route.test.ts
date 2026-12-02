import { describe, it, expect, beforeEach, afterAll, mock } from 'bun:test';
import { NextRequest } from 'next/server';
import { roleHas } from '@/lib/permission-registry';

const mockGetCurrentUser = mock(() => null as any);
const mockAuthenticateApiKey = mock(() => null as any);
const mockAccountWorkspacesFindMany = mock(() => [] as any[]);
const mockWorkspacesFindMany = mock(() => [] as any[]);
const mockWorkspacesInsert = mock(() => ({
  values: mock(() => ({
    returning: mock(() => [{ id: 'ws-new', name: 'New Workspace' }]),
  })),
}));
const mockGetUserWorkspaceIds = mock(() => Promise.resolve([] as string[]));
const mockGetUserDefaultTeamId = mock(() => Promise.resolve('team-1'));
const mockGetUserTeamIds = mock(() => Promise.resolve(['team-1']));

mock.module('@/lib/auth-helpers', () => ({
  getCurrentUser: mockGetCurrentUser,
}));

mock.module('@/lib/api-auth', () => ({
  authenticateApiKey: mockAuthenticateApiKey,
}));

const mockGetAccountWorkspacePermissions = mock(() => Promise.resolve([] as any[]));
mock.module('@/lib/account-workspace-cache', () => ({
  getAccountWorkspacePermissions: mockGetAccountWorkspacePermissions,
}));

mock.module('@/lib/team-access', () => ({
  getUserWorkspaceIds: mockGetUserWorkspaceIds,
  getUserDefaultTeamId: mockGetUserDefaultTeamId,
  getUserTeamIds: mockGetUserTeamIds,
}));

const mockGetInstallationOwnerTeamIds = mock(async (_id: string) => ['team-1'] as string[]);
mock.module('@/lib/github-installation-access', () => ({
  getInstallationOwnerTeamIds: mockGetInstallationOwnerTeamIds,
}));

let linkable: { id: string; installationId: string } | null = null;
mock.module('@/lib/workspace-repo-link', () => ({ findLinkableGithubRepo: async () => linkable }));

const mockEmit = mock(async (_e: any) => {});
mock.module('@/lib/core-emit', () => ({ emit: mockEmit }));

// The caller's role per team; `can` resolves through the real registry.
let teamRoles: Record<string, string> = {};
const mockCan = mock(async (caller: any, permission: any, teamId: string) =>
  caller.kind === 'user' && roleHas(teamRoles[teamId], permission));
mock.module('@/lib/permissions', () => ({ can: mockCan }));

mock.module('@buildd/core/db', () => ({
  db: {
    query: {
      accountWorkspaces: { findMany: mockAccountWorkspacesFindMany },
      workspaces: { findMany: mockWorkspacesFindMany },
    },
    insert: () => mockWorkspacesInsert(),
  },
}));

mock.module('drizzle-orm', () => ({
  eq: (field: any, value: any) => ({ field, value, type: 'eq' }),
  desc: (field: any) => ({ field, type: 'desc' }),
  inArray: (field: any, values: any) => ({ field, values, type: 'inArray' }),
  and: (...args: any[]) => ({ args, type: 'and' }),
}));

mock.module('@buildd/core/db/schema', () => ({
  accountWorkspaces: { accountId: 'accountId' },
  workspaces: { id: 'id', teamId: 'teamId', createdAt: 'createdAt', accessMode: 'accessMode' },
}));

// Repo-link ingest is the knowledge module's reaction to workspace.created
// (lib/knowledge-subscribers.test.ts); here, what the route tells it.

// Override NODE_ENV for tests
const originalNodeEnv = process.env.NODE_ENV;

import { GET, POST } from './route';

function createMockGetRequest(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest('http://localhost:3000/api/workspaces', {
    method: 'GET',
    headers: new Headers(headers),
  });
}

function createMockPostRequest(body?: any): NextRequest {
  const init: RequestInit = {
    method: 'POST',
    headers: new Headers({ 'content-type': 'application/json' }),
  };
  if (body) init.body = JSON.stringify(body);
  return new NextRequest('http://localhost:3000/api/workspaces', init);
}

describe('GET /api/workspaces', () => {
  beforeEach(() => {
    mockGetCurrentUser.mockReset();
    mockAuthenticateApiKey.mockReset();
    mockAccountWorkspacesFindMany.mockReset();
    mockGetAccountWorkspacePermissions.mockReset();
    mockGetAccountWorkspacePermissions.mockResolvedValue([]);
    mockWorkspacesFindMany.mockReset();
    mockGetUserWorkspaceIds.mockReset();
    mockGetUserWorkspaceIds.mockResolvedValue(['ws-1']);
    process.env.NODE_ENV = 'production';
  });

  afterAll(() => {
    process.env.NODE_ENV = originalNodeEnv;
  });

  it('returns 401 when no auth', async () => {
    mockAuthenticateApiKey.mockResolvedValue(null);
    mockGetCurrentUser.mockResolvedValue(null);

    const req = createMockGetRequest();
    const res = await GET(req);

    expect(res.status).toBe(401);
  });

  it('returns workspaces for session auth', async () => {
    mockAuthenticateApiKey.mockResolvedValue(null);
    mockGetCurrentUser.mockResolvedValue({ id: 'user-1' });
    mockWorkspacesFindMany.mockResolvedValue([
      {
        id: 'ws-1',
        name: 'My Workspace',
        accountWorkspaces: [
          { accountId: 'acc-1', account: { type: 'user', name: 'Runner' }, canClaim: true, canCreate: false },
        ],
      },
    ]);

    const req = createMockGetRequest();
    const res = await GET(req);

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.workspaces).toHaveLength(1);
    expect(data.workspaces[0].name).toBe('My Workspace');
    expect(data.workspaces[0].runners).toBeDefined();
  });

  it('a per-task token lists only its own workspace and the ones its schedule delegates, without fleet detail', async () => {
    // authenticateTaskScopedCaller hands back the account with its resolved task scope.
    mockAuthenticateApiKey.mockResolvedValue({
      id: 'account-run', teamId: 'team-1', workspaceIds: null,
      taskScope: { taskId: 't-1', workspaceId: 'ws-own', expiresAt: Date.now() + 60_000, delegations: [{ workspaceId: 'ws-target', capabilities: ['analytics:read'] }] },
    });
    mockGetCurrentUser.mockResolvedValue(null);
    const all = [
      { id: 'ws-own', name: 'notes', teamId: 'team-1', accessMode: 'open', accountWorkspaces: [{ account: { type: 'user', name: 'r' } }] },
      { id: 'ws-target', name: 'product', teamId: 'team-1', accessMode: 'open' },
      { id: 'ws-sibling', name: 'other', teamId: 'team-1', accessMode: 'open' },
    ];
    mockWorkspacesFindMany.mockImplementation((args: any) => {
      const ids = args?.where?.type === 'inArray' ? args.where.values : null;
      return Promise.resolve(ids ? all.filter(w => ids.includes(w.id)) : all) as any;
    });
    const res = await GET(createMockGetRequest({ authorization: 'Bearer bld_task' }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.workspaces.map((w: any) => w.id).sort()).toEqual(['ws-own', 'ws-target']);
    expect(data.workspaces[0].connectedAccounts).toBeUndefined();
    expect(data.workspaces[0].runners).toBeUndefined();
  });

  // Spec c7410e76 R-19: buildd top's header names the team when the runner serves one.
  it('names each workspace\'s team for API key auth, reading only the team name', async () => {
    mockAuthenticateApiKey.mockResolvedValue({ id: 'account-1' });
    mockGetCurrentUser.mockResolvedValue(null);
    mockGetAccountWorkspacePermissions.mockResolvedValue([{ workspaceId: 'ws-1', canClaim: true, canCreate: false }]);
    mockWorkspacesFindMany.mockReset();
    mockWorkspacesFindMany.mockImplementation(() => Promise.resolve([
      { id: 'ws-1', name: 'Linked', teamId: 'team-1', team: { name: 'Acme' }, accountWorkspaces: [] },
      { id: 'ws-2', name: 'Orphan', teamId: 'team-2', accountWorkspaces: [] },
    ]) as any);

    const data = await (await GET(createMockGetRequest({ Authorization: 'Bearer bld_test' }))).json();

    expect(data.workspaces[0].teamName).toBe('Acme');
    expect(data.workspaces[1].teamName).toBeNull();
    expect(data.workspaces[0].team).toBeUndefined();
    const query = (mockWorkspacesFindMany.mock.calls.at(-1) as any[])[0];
    expect(query.with.team).toEqual({ columns: { name: true } });
  });

  it('an API key caller is not also looked up as a session', async () => {
    mockAuthenticateApiKey.mockResolvedValue({ id: 'account-1' });
    mockGetCurrentUser.mockResolvedValue(null);
    mockWorkspacesFindMany.mockImplementation(() => Promise.resolve([]) as any);
    await GET(createMockGetRequest({ Authorization: 'Bearer bld_test' }));
    expect(mockGetCurrentUser).not.toHaveBeenCalled();
  });

  it('returns workspaces for API key auth', async () => {
    mockAuthenticateApiKey.mockResolvedValue({ id: 'account-1' });
    mockGetCurrentUser.mockResolvedValue(null);
    mockGetAccountWorkspacePermissions.mockResolvedValue([
      { workspaceId: 'ws-1', canClaim: true, canCreate: false },
    ]);
    // First call returns open workspaces (empty), second call returns full workspace data
    mockWorkspacesFindMany
      .mockResolvedValueOnce([]) // open workspaces
      .mockResolvedValueOnce([   // batch fetch by IDs
        {
          id: 'ws-1',
          name: 'Linked Workspace',
          accountWorkspaces: [],
        },
      ]);

    const req = createMockGetRequest({ Authorization: 'Bearer bld_test' });
    const res = await GET(req);

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.workspaces).toHaveLength(1);
  });

  it('scopes to teamId when the user is a member of that team', async () => {
    mockAuthenticateApiKey.mockResolvedValue(null);
    mockGetCurrentUser.mockResolvedValue({ id: 'user-1' });
    mockGetUserWorkspaceIds.mockResolvedValue(['ws-1']);
    mockGetUserTeamIds.mockResolvedValue(['team-1', 'team-2']);
    mockWorkspacesFindMany.mockResolvedValue([
      { id: 'ws-1', name: 'Team2 WS', accountWorkspaces: [] },
    ]);

    const req = new NextRequest('http://localhost:3000/api/workspaces?teamId=team-2', {
      method: 'GET',
      headers: new Headers(),
    });
    const res = await GET(req);

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.workspaces).toHaveLength(1);
  });

  it('returns empty (no leak) when teamId is a team the user is NOT in', async () => {
    mockAuthenticateApiKey.mockResolvedValue(null);
    mockGetCurrentUser.mockResolvedValue({ id: 'user-1' });
    mockGetUserWorkspaceIds.mockResolvedValue(['ws-1']);
    mockGetUserTeamIds.mockResolvedValue(['team-1']);
    mockWorkspacesFindMany.mockReset();

    const req = new NextRequest('http://localhost:3000/api/workspaces?teamId=team-other', {
      method: 'GET',
      headers: new Headers(),
    });
    const res = await GET(req);

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.workspaces).toEqual([]);
    expect(mockWorkspacesFindMany).not.toHaveBeenCalled();
  });
});

// Evaluates the mocked drizzle predicates above against fixture rows, so the
// scoping the route asks the db for is what decides the result — a mock that
// returned rows regardless of WHERE would hide exactly the leak under test.
function matches(p: any, row: Record<string, unknown>): boolean {
  if (!p) return true;
  if (p.type === 'eq') return row[p.field] === p.value;
  if (p.type === 'inArray') return p.values.includes(row[p.field]);
  if (p.type === 'and') return p.args.filter(Boolean).every((a: any) => matches(a, row));
  throw new Error(`unhandled predicate ${p.type}`);
}

describe('GET /api/workspaces — API-account reach (shared rule)', () => {
  const FIXTURE = [
    { id: 'ws-own-open', teamId: 'team-a', accessMode: 'open', name: 'own open', accountWorkspaces: [] },
    { id: 'ws-own-restricted', teamId: 'team-a', accessMode: 'restricted', name: 'own restricted', accountWorkspaces: [] },
    { id: 'ws-linked', teamId: 'team-b', accessMode: 'restricted', name: 'linked', accountWorkspaces: [] },
    { id: 'ws-foreign-open', teamId: 'team-b', accessMode: 'open', name: 'foreign open', accountWorkspaces: [] },
  ];

  beforeEach(() => {
    mockGetCurrentUser.mockReset();
    mockGetCurrentUser.mockResolvedValue(null);
    mockAuthenticateApiKey.mockReset();
    mockAuthenticateApiKey.mockResolvedValue({ id: 'acct-a', teamId: 'team-a' });
    mockGetAccountWorkspacePermissions.mockReset();
    mockGetAccountWorkspacePermissions.mockResolvedValue([
      { workspaceId: 'ws-linked', canClaim: true, canCreate: true },
    ]);
    mockWorkspacesFindMany.mockReset();
    mockWorkspacesFindMany.mockImplementation(async (opts: any) => FIXTURE.filter(r => matches(opts?.where, r)));
    process.env.NODE_ENV = 'production';
  });

  afterAll(() => {
    process.env.NODE_ENV = originalNodeEnv;
  });

  async function listedIds(): Promise<string[]> {
    const res = await GET(createMockGetRequest({ Authorization: 'Bearer bld_test' }));
    expect(res.status).toBe(200);
    return (await res.json()).workspaces.map((w: any) => w.id).sort();
  }

  it("lists the account's own team's open workspaces", async () => {
    expect(await listedIds()).toContain('ws-own-open');
  });

  it('lists a workspace the account is explicitly linked to, in another team', async () => {
    expect(await listedIds()).toContain('ws-linked');
  });

  it("never lists another team's open workspace", async () => {
    expect(await listedIds()).not.toContain('ws-foreign-open');
  });

  it('does not list a restricted workspace of its own team without a link', async () => {
    expect(await listedIds()).toEqual(['ws-linked', 'ws-own-open']);
  });

  it('never serialises whole account rows for connected accounts', async () => {
    await listedIds();
    const byIds = mockWorkspacesFindMany.mock.calls.find((c: any) => c[0]?.with)?.[0] as any;
    expect(byIds.with.accountWorkspaces.with.account).toEqual({ columns: { id: true, name: true, type: true } });
  });
});

// The listing is an allowlist of workspace fields. webhook_config holds a
// plaintext bearer token (and ingest configs a webhookSecret/callbackToken);
// none of it may reach the caller, whichever auth path listed the workspace.
describe('GET /api/workspaces — no secrets in the listing', () => {
  const SECRET_ROW = {
    id: 'ws-1',
    name: 'Secretive',
    repo: 'owner/repo',
    teamId: 'team-a',
    accessMode: 'open',
    gitConfig: { defaultBranch: 'main' },
    webhookConfig: {
      url: 'https://hooks.example.test/agent',
      token: 'tok-SHOULD-NOT-LEAK',
      enabled: true,
      runnerPreference: 'any',
      events: ['task.created', 'task.retry'],
      webhookSecret: 'whsec-SHOULD-NOT-LEAK',
      callbackToken: 'cb-SHOULD-NOT-LEAK',
    },
    someFutureColumn: 'future-SHOULD-NOT-LEAK',
    accountWorkspaces: [
      { accountId: 'acc-1', account: { id: 'acc-1', type: 'user', name: 'Runner' }, canClaim: true, canCreate: false },
    ],
  };

  beforeEach(() => {
    mockGetCurrentUser.mockReset();
    mockAuthenticateApiKey.mockReset();
    mockGetAccountWorkspacePermissions.mockReset();
    mockGetAccountWorkspacePermissions.mockResolvedValue([]);
    mockGetUserWorkspaceIds.mockReset();
    mockGetUserWorkspaceIds.mockResolvedValue(['ws-1']);
    mockWorkspacesFindMany.mockReset();
    mockWorkspacesFindMany.mockResolvedValue([SECRET_ROW]);
    process.env.NODE_ENV = 'production';
  });

  afterAll(() => {
    process.env.NODE_ENV = originalNodeEnv;
  });

  function expectNoSecrets(body: string) {
    expect(body).not.toContain('SHOULD-NOT-LEAK');
    expect(body).not.toMatch(/"token"\s*:/);
    expect(body).not.toMatch(/"webhookSecret"\s*:/);
    expect(body).not.toMatch(/"callbackToken"\s*:/);
  }

  it('session listing carries no token/secret fields', async () => {
    mockAuthenticateApiKey.mockResolvedValue(null);
    mockGetCurrentUser.mockResolvedValue({ id: 'user-1' });
    const res = await GET(createMockGetRequest());
    expect(res.status).toBe(200);
    const body = await res.text();
    expectNoSecrets(body);
    const ws = JSON.parse(body).workspaces[0];
    // Non-secret fields consumers read survive.
    expect(ws).toMatchObject({ id: 'ws-1', name: 'Secretive', repo: 'owner/repo', accessMode: 'open', teamId: 'team-a' });
    expect(ws.gitConfig).toEqual({ defaultBranch: 'main' });
    // `events` is listed so the cloud runner's deploy can see whether it opted in.
    expect(ws.webhookConfig).toEqual({
      url: 'https://hooks.example.test/agent', enabled: true, runnerPreference: 'any', hasToken: true,
      events: ['task.created', 'task.retry'],
    });
    expect(ws.connectedAccounts).toHaveLength(1);
    expect(ws.runners.user).toBe(true);
    // Unlisted columns (and the raw relation) are not passed through.
    expect(ws.someFutureColumn).toBeUndefined();
    expect(ws.accountWorkspaces).toBeUndefined();
  });

  it('API-key listing carries no token/secret fields', async () => {
    mockAuthenticateApiKey.mockResolvedValue({ id: 'acct-a', teamId: 'team-a' });
    mockGetCurrentUser.mockResolvedValue(null);
    const res = await GET(createMockGetRequest({ Authorization: 'Bearer bld_test' }));
    expect(res.status).toBe(200);
    const body = await res.text();
    expectNoSecrets(body);
    expect(JSON.parse(body).workspaces[0].id).toBe('ws-1');
  });

  it('a workspace without a webhook lists webhookConfig as null', async () => {
    mockAuthenticateApiKey.mockResolvedValue(null);
    mockGetCurrentUser.mockResolvedValue({ id: 'user-1' });
    mockWorkspacesFindMany.mockResolvedValue([{ ...SECRET_ROW, webhookConfig: null }]);
    const data = await (await GET(createMockGetRequest())).json();
    expect(data.workspaces[0].webhookConfig).toBeNull();
  });
});

describe('POST /api/workspaces', () => {
  beforeEach(() => {
    mockGetCurrentUser.mockReset();
    mockAuthenticateApiKey.mockReset();
    mockAuthenticateApiKey.mockResolvedValue(null);
    mockWorkspacesInsert.mockReset();
    mockGetUserDefaultTeamId.mockReset();
    mockGetUserTeamIds.mockReset();
    mockGetUserDefaultTeamId.mockResolvedValue('team-1');
    mockGetUserTeamIds.mockResolvedValue(['team-1']);
    // team-1 is the user's personal team: the registry counts it as owned.
    teamRoles = { 'team-1': 'owner' };
    process.env.NODE_ENV = 'production';

    mockWorkspacesInsert.mockReturnValue({
      values: mock(() => ({
        returning: mock(() => [{ id: 'ws-new', name: 'New Workspace' }]),
      })),
    });
  });

  afterAll(() => {
    process.env.NODE_ENV = originalNodeEnv;
  });

  it('returns 401 when not authenticated', async () => {
    mockGetCurrentUser.mockResolvedValue(null);

    const req = createMockPostRequest({ name: 'Test Workspace' });
    const res = await POST(req);

    expect(res.status).toBe(401);
  });

  it('returns 400 when name is missing and no repoUrl', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'user-1' });

    const req = createMockPostRequest({});
    const res = await POST(req);

    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain('Name is required');
  });

  it('creates workspace with name', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'user-1' });

    const req = createMockPostRequest({ name: 'My Workspace' });
    const res = await POST(req);

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.name).toBe('New Workspace');
  });

  it('emits workspace.created so modules (catalog preinstall) can react', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'user-1' });
    mockEmit.mockClear();
    const res = await POST(createMockPostRequest({ name: 'My Workspace' }));
    expect(res.status).toBe(200);
    expect(mockEmit).toHaveBeenCalledWith({ type: 'workspace.created', workspaceId: 'ws-new', teamId: 'team-1', origin: 'http://localhost:3000', repoUrl: null, knowledgeIngest: true });
  });

  // ── Knowledge ingest switch ────────────────────────────────────────────────

  describe('knowledgeIngest', () => {
    beforeEach(() => {
      mockEmit.mockClear();
      mockGetCurrentUser.mockResolvedValue({ id: 'user-1' });
    });

    it('links a declared repo the way update does and says so', async () => {
      linkable = { id: 'gh-row', installationId: 'inst-1' };
      const valuesMock = mock((_v: any) => ({ returning: mock(() => [{ id: 'ws-new', name: 'r' }]) }));
      mockWorkspacesInsert.mockReturnValue({ values: valuesMock });
      const res = await POST(createMockPostRequest({ repoUrl: 'https://github.com/user/r' }));
      linkable = null;
      expect(res.status).toBe(200);
      expect(valuesMock.mock.calls[0][0]).toMatchObject({ githubRepoId: 'gh-row', githubInstallationId: 'inst-1' });
      expect((await res.json()).repoLink).toBe('linked');
    });

    it('reports the repo link as pending when the team has no installation on it', async () => {
      const valuesMock = mock((_v: any) => ({ returning: mock(() => [{ id: 'ws-new', name: 'r' }]) }));
      mockWorkspacesInsert.mockReturnValue({ values: valuesMock });
      const res = await POST(createMockPostRequest({ repoUrl: 'https://github.com/user/r' }));
      expect((await res.json()).repoLink).toBe('pending');
    });

    it('defaults on: stores true and tells modules ingest is on for the repo', async () => {
      const valuesMock = mock(() => ({ returning: mock(() => [{ id: 'ws-new', name: 'r', knowledgeIngest: true }]) }));
      mockWorkspacesInsert.mockReturnValue({ values: valuesMock });
      const res = await POST(createMockPostRequest({ repoUrl: 'https://github.com/user/r' }));
      expect(res.status).toBe(200);
      expect(valuesMock).toHaveBeenCalledWith(expect.objectContaining({ knowledgeIngest: true }));
      expect(mockEmit).toHaveBeenCalledWith(expect.objectContaining({ type: 'workspace.created', workspaceId: 'ws-new', repoUrl: 'https://github.com/user/r', knowledgeIngest: true }));
      expect((await res.json()).knowledgeIngest).toBe(true);
    });

    it('knowledgeIngest=false stores false and tells modules ingest is off', async () => {
      const valuesMock = mock(() => ({ returning: mock(() => [{ id: 'ws-new', name: 'r', knowledgeIngest: false }]) }));
      mockWorkspacesInsert.mockReturnValue({ values: valuesMock });
      const res = await POST(createMockPostRequest({ repoUrl: 'https://github.com/user/r', knowledgeIngest: false }));
      expect(res.status).toBe(200);
      expect(valuesMock).toHaveBeenCalledWith(expect.objectContaining({ knowledgeIngest: false }));
      expect(mockEmit).toHaveBeenCalledWith(expect.objectContaining({ type: 'workspace.created', workspaceId: 'ws-new', knowledgeIngest: false }));
      expect((await res.json()).knowledgeIngest).toBe(false);
    });

    it('a NEW workspace starts with the code corpus off (docs, specs, PRs on)', async () => {
      const valuesMock = mock(() => ({ returning: mock(() => [{ id: 'ws-new', name: 'r' }]) }));
      mockWorkspacesInsert.mockReturnValue({ values: valuesMock });
      const res = await POST(createMockPostRequest({ repoUrl: 'https://github.com/user/r' }));
      expect(res.status).toBe(200);
      expect(valuesMock).toHaveBeenCalledWith(expect.objectContaining({ knowledgeIngest: true, knowledgeCodeIngest: false }));
    });

    it('knowledgeCodeIngest=true at create opts the code corpus in', async () => {
      const valuesMock = mock(() => ({ returning: mock(() => [{ id: 'ws-new', name: 'r' }]) }));
      mockWorkspacesInsert.mockReturnValue({ values: valuesMock });
      await POST(createMockPostRequest({ repoUrl: 'https://github.com/user/r', knowledgeCodeIngest: true }));
      expect(valuesMock).toHaveBeenCalledWith(expect.objectContaining({ knowledgeCodeIngest: true }));
    });

    it('refuses a non-boolean knowledgeCodeIngest before creating anything', async () => {
      mockWorkspacesInsert.mockClear();
      const res = await POST(createMockPostRequest({ name: 'x', knowledgeCodeIngest: 'yes' }));
      expect(res.status).toBe(400);
      expect(mockWorkspacesInsert).not.toHaveBeenCalled();
    });

    it('refuses a non-boolean knowledgeIngest before creating anything', async () => {
      mockWorkspacesInsert.mockClear();
      const res = await POST(createMockPostRequest({ name: 'x', knowledgeIngest: 'false' }));
      expect(res.status).toBe(400);
      expect(mockWorkspacesInsert).not.toHaveBeenCalled();
    });
  });

  it('auto-derives name from repoUrl', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'user-1' });

    const req = createMockPostRequest({ repoUrl: 'https://github.com/user/my-repo.git' });
    const res = await POST(req);

    expect(res.status).toBe(200);
  });

  // ── Repo normalization on write ──────────────────────────────────────────
  //
  // See the PATCH cases in [id]/route.test.ts. The column filled up with
  // `https://github.com/owner/name`, and every consumer that built a GitHub
  // API path from it 404'd (PR #2125). Normalizing here keeps new rows clean.

  it('stores a pasted repo url as a canonical owner/name slug', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'user-1' });
    const valuesMock = mock(() => ({ returning: mock(() => [{ id: 'ws-new', name: 'my-repo' }]) }));
    mockWorkspacesInsert.mockReturnValue({ values: valuesMock });

    const req = createMockPostRequest({ repoUrl: 'https://github.com/user/my-repo.git' });
    await POST(req);

    expect(valuesMock).toHaveBeenCalledWith(
      expect.objectContaining({ repo: 'user/my-repo' }),
    );
  });

  it('keeps repo input it cannot parse instead of destroying it', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'user-1' });
    const valuesMock = mock(() => ({ returning: mock(() => [{ id: 'ws-new', name: 'x' }]) }));
    mockWorkspacesInsert.mockReturnValue({ values: valuesMock });

    const req = createMockPostRequest({ name: 'x', repoUrl: 'https://gitlab.com/user/my-repo' });
    await POST(req);

    expect(valuesMock).toHaveBeenCalledWith(
      expect.objectContaining({ repo: 'https://gitlab.com/user/my-repo' }),
    );
  });

  it('stores null, not an empty string, when no repo is given', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'user-1' });
    const valuesMock = mock(() => ({ returning: mock(() => [{ id: 'ws-new', name: 'x' }]) }));
    mockWorkspacesInsert.mockReturnValue({ values: valuesMock });

    const req = createMockPostRequest({ name: 'x' });
    await POST(req);

    expect(valuesMock).toHaveBeenCalledWith(expect.objectContaining({ repo: null }));
  });

  it('persists defaultBranch to gitConfig.defaultBranch', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'user-1' });
    const valuesMock = mock(() => ({ returning: mock(() => [{ id: 'ws-new', name: 'test-ws' }]) }));
    mockWorkspacesInsert.mockReturnValue({ values: valuesMock });

    const req = createMockPostRequest({ name: 'test-ws', repoUrl: 'owner/repo', defaultBranch: 'canary' });
    await POST(req);

    expect(valuesMock).toHaveBeenCalledWith(
      expect.objectContaining({
        gitConfig: expect.objectContaining({ defaultBranch: 'canary' }),
      }),
    );
  });

  it('creates workspace with API key auth using API key team', async () => {
    mockGetCurrentUser.mockResolvedValue(null);
    mockAuthenticateApiKey.mockResolvedValue({ id: 'account-1', type: 'service', teamId: 'team-api', level: 'admin' });
    const valuesMock = mock(() => ({ returning: mock(() => [{ id: 'ws-new', name: 'API Workspace' }]) }));
    mockWorkspacesInsert.mockReturnValue({ values: valuesMock });

    const req = new NextRequest('http://localhost:3000/api/workspaces', {
      method: 'POST',
      headers: new Headers({
        'content-type': 'application/json',
        'authorization': 'Bearer bld_testkey',
      }),
      body: JSON.stringify({ name: 'API Workspace' }),
    });
    const res = await POST(req);

    expect(res.status).toBe(200);
    expect(valuesMock).toHaveBeenCalledWith(expect.objectContaining({ teamId: 'team-api' }));
  });

  // ── create_workspace (docs/specs/team-permissions.md) ────────────────────

  function keyPost(level: string) {
    mockGetCurrentUser.mockResolvedValue(null);
    mockAuthenticateApiKey.mockResolvedValue({ id: 'account-1', type: 'service', teamId: 'team-api', level, scopes: null });
    return POST(new NextRequest('http://localhost:3000/api/workspaces', {
      method: 'POST',
      headers: new Headers({ 'content-type': 'application/json', authorization: 'Bearer bld_testkey' }),
      body: JSON.stringify({ name: 'API Workspace' }),
    }));
  }

  it('refuses a worker-level API key and writes nothing', async () => {
    const res = await keyPost('worker');
    expect(res.status).toBe(403);
    expect(mockWorkspacesInsert).not.toHaveBeenCalled();
  });

  it('refuses a trigger-level API key and writes nothing', async () => {
    const res = await keyPost('trigger');
    expect(res.status).toBe(403);
    expect(mockWorkspacesInsert).not.toHaveBeenCalled();
  });

  it('a solo user still creates in their personal team (no teamId requested)', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'user-1' });
    const valuesMock = mock(() => ({ returning: mock(() => [{ id: 'ws-new', name: 'x' }]) }));
    mockWorkspacesInsert.mockReturnValue({ values: valuesMock });

    const res = await POST(createMockPostRequest({ name: 'x' }));

    expect(res.status).toBe(200);
    expect(valuesMock).toHaveBeenCalledWith(expect.objectContaining({ teamId: 'team-1' }));
    expect(mockCan).toHaveBeenCalledWith({ kind: 'user', userId: 'user-1' }, 'create_workspace', 'team-1');
  });

  for (const role of ['owner', 'admin']) {
    it(`a team ${role} creates a workspace in that team`, async () => {
      mockGetCurrentUser.mockResolvedValue({ id: 'user-1' });
      mockGetUserTeamIds.mockResolvedValue(['team-1', 'team-shared']);
      teamRoles['team-shared'] = role;
      const valuesMock = mock(() => ({ returning: mock(() => [{ id: 'ws-new', name: 'x' }]) }));
      mockWorkspacesInsert.mockReturnValue({ values: valuesMock });

      const res = await POST(createMockPostRequest({ name: 'x', teamId: 'team-shared' }));

      expect(res.status).toBe(200);
      expect(valuesMock).toHaveBeenCalledWith(expect.objectContaining({ teamId: 'team-shared' }));
    });
  }

  it('a team member is refused in that team and nothing is written (no silent fallback to personal)', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'user-1' });
    mockGetUserTeamIds.mockResolvedValue(['team-1', 'team-shared']);
    teamRoles['team-shared'] = 'member';
    mockEmit.mockClear();

    const res = await POST(createMockPostRequest({ name: 'x', teamId: 'team-shared' }));

    expect(res.status).toBe(403);
    expect(mockWorkspacesInsert).not.toHaveBeenCalled();
    expect(mockEmit).not.toHaveBeenCalledWith(expect.objectContaining({ teamId: 'team-shared' }));
  });

  it('an API key naming a team other than its own is refused, not moved to its own team', async () => {
    mockGetCurrentUser.mockResolvedValue(null);
    mockAuthenticateApiKey.mockResolvedValue({ id: 'account-1', type: 'service', teamId: 'team-api', level: 'admin', scopes: null });
    const res = await POST(new NextRequest('http://localhost:3000/api/workspaces', {
      method: 'POST',
      headers: new Headers({ 'content-type': 'application/json', authorization: 'Bearer bld_testkey' }),
      body: JSON.stringify({ name: 'x', teamId: 'team-other' }),
    }));
    expect(res.status).toBe(403);
    expect(mockWorkspacesInsert).not.toHaveBeenCalled();
  });

  // ── Account-level MCP connection (grant session) ─────────────────────────
  //
  // The canonical /api/mcp transport binds every self-call to one granted
  // workspace (x-buildd-workspace); the session then acts as that
  // workspace's team account at the user's role there. A create lands in
  // that team and nowhere else.

  describe('grant session', () => {
    const grantAccount = (over: Record<string, unknown> = {}) => ({
      id: 'team-a-session', type: 'user', teamId: 'team-a', level: 'admin', scopes: null,
      workspaceIds: ['ws-a'], oauthGrantId: 'grant-1', grantScopes: ['read', 'write'],
      sessionUserId: 'user-1', oauthUserId: 'user-1', actsAs: 'person', ...over,
    });
    const grantPost = (body: Record<string, unknown>) => POST(new NextRequest('http://localhost:3000/api/workspaces', {
      method: 'POST',
      headers: new Headers({ 'content-type': 'application/json', authorization: 'Bearer eyJ.grant.jwt', 'x-buildd-workspace': 'ws-a' }),
      body: JSON.stringify(body),
    }));

    beforeEach(() => {
      mockGetCurrentUser.mockResolvedValue(null);
      teamRoles = { 'team-a': 'admin', 'team-b': 'owner' };
      mockEmit.mockClear();
      mockCan.mockClear();
    });

    it('creates in the team it is bound to, with or without that teamId named', async () => {
      for (const body of [{ name: 'x' }, { name: 'x', teamId: 'team-a' }]) {
        mockAuthenticateApiKey.mockResolvedValue(grantAccount());
        const valuesMock = mock(() => ({ returning: mock(() => [{ id: 'ws-new', name: 'x' }]) }));
        mockWorkspacesInsert.mockReturnValue({ values: valuesMock });
        const res = await grantPost(body);
        expect(res.status).toBe(200);
        expect(valuesMock).toHaveBeenCalledWith(expect.objectContaining({ teamId: 'team-a' }));
      }
      // A person grant is held to the person's own role in that team.
      expect(mockCan).toHaveBeenCalledWith({ kind: 'user', userId: 'user-1' }, 'create_workspace', 'team-a');
    });

    it('refuses a team the connection does not reach, and writes nothing', async () => {
      mockAuthenticateApiKey.mockResolvedValue(grantAccount());
      const res = await grantPost({ name: 'x', teamId: 'team-b' });
      expect(res.status).toBe(403);
      expect(mockWorkspacesInsert).not.toHaveBeenCalled();
    });

    it('refuses a member-level session (the user is not team admin there)', async () => {
      mockAuthenticateApiKey.mockResolvedValue(grantAccount({ level: 'worker' }));
      const res = await grantPost({ name: 'x' });
      expect(res.status).toBe(403);
      expect(mockWorkspacesInsert).not.toHaveBeenCalled();
    });

    it('refuses a person grant whose own role lacks create_workspace', async () => {
      teamRoles['team-a'] = 'member';
      mockAuthenticateApiKey.mockResolvedValue(grantAccount());
      const res = await grantPost({ name: 'x' });
      expect(res.status).toBe(403);
      expect(mockWorkspacesInsert).not.toHaveBeenCalled();
    });

    it('knowledgeIngest=false: stores false and tells modules ingest is off', async () => {
      mockAuthenticateApiKey.mockResolvedValue(grantAccount());
      const valuesMock = mock(() => ({ returning: mock(() => [{ id: 'ws-new', name: 'r', knowledgeIngest: false }]) }));
      mockWorkspacesInsert.mockReturnValue({ values: valuesMock });
      const res = await grantPost({ repoUrl: 'https://github.com/user/r', knowledgeIngest: false });
      expect(res.status).toBe(200);
      expect(valuesMock).toHaveBeenCalledWith(expect.objectContaining({ knowledgeIngest: false, teamId: 'team-a' }));
      expect(mockEmit).toHaveBeenCalledWith(expect.objectContaining({ type: 'workspace.created', knowledgeIngest: false }));
    });
  });

  it('refuses to link an installation that does not belong to the workspace team', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'user-1' });
    mockGetInstallationOwnerTeamIds.mockImplementation(async () => ['team-other']);

    const res = await POST(createMockPostRequest({
      name: 'Linked',
      githubInstallationId: 'inst-other',
      githubRepo: { id: '1', repoId: '1', fullName: 'acme/app', name: 'app', owner: 'acme' },
    }));

    expect(res.status).toBe(403);
    expect(mockWorkspacesInsert).not.toHaveBeenCalled();
    expect(mockGetInstallationOwnerTeamIds).toHaveBeenCalledWith('inst-other');
  });

  it('links an installation that belongs to the workspace team', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'user-1' });
    mockGetInstallationOwnerTeamIds.mockImplementation(async () => ['team-1']);
    mockWorkspacesInsert.mockReturnValue({
      values: mock(() => ({
        returning: mock(() => [{ id: 'ws-new', name: 'New Workspace' }]),
        onConflictDoUpdate: mock(() => ({ returning: mock(() => [{ id: 'repo-row-1' }]) })),
      })),
    });

    const res = await POST(createMockPostRequest({
      name: 'Linked',
      githubInstallationId: 'inst-1',
      githubRepo: { id: '1', repoId: '1', fullName: 'acme/app', name: 'app', owner: 'acme' },
    }));

    expect(res.status).toBe(200);
  });

  it('returns 401 when neither session nor API key', async () => {
    mockGetCurrentUser.mockResolvedValue(null);
    mockAuthenticateApiKey.mockResolvedValue(null);

    const req = new NextRequest('http://localhost:3000/api/workspaces', {
      method: 'POST',
      headers: new Headers({
        'content-type': 'application/json',
        'authorization': 'Bearer bld_invalid',
      }),
      body: JSON.stringify({ name: 'Should Fail' }),
    });
    const res = await POST(req);

    expect(res.status).toBe(401);
  });
});
