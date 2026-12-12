import { describe, it, expect, beforeEach, afterAll, mock } from 'bun:test';
import { NextRequest } from 'next/server';

const mockGetCurrentUser = mock(() => null as any);
const mockAuthenticateApiKey = mock(() => null as any);
const mockVerifyWorkspaceAccess = mock(() => Promise.resolve(false as any));
const mockVerifyAccountWorkspaceAccess = mock(() => Promise.resolve(false as any));
const mockGetKnowledgeHealth = mock(() => Promise.resolve({} as any));

mock.module('@/lib/auth-helpers', () => ({
  getCurrentUser: mockGetCurrentUser,
}));

mock.module('@/lib/api-auth', () => ({
  authenticateApiKey: mockAuthenticateApiKey,
}));

mock.module('@/lib/team-access', () => ({
  verifyWorkspaceAccess: mockVerifyWorkspaceAccess,
  verifyAccountWorkspaceAccess: mockVerifyAccountWorkspaceAccess,
}));

// Mock the knowledge-store barrel so the route's DB aggregation is controllable
// and never touches a real Postgres connection.
const mockGetWorkspaceVoyageBudget = mock(async () => null as unknown);
const mockGetWorkspaceEmbeddingStatus = mock(async () => null as unknown);
// The scoping rule is the real one: the route must apply it, not reimplement it.
const { scopeVoyageBudgetToEmbedding } = await import('@buildd/core/knowledge-store/embedding-status');
mock.module('@buildd/core/knowledge-store', () => ({
  getKnowledgeHealth: mockGetKnowledgeHealth,
  getWorkspaceVoyageBudget: mockGetWorkspaceVoyageBudget,
  getWorkspaceEmbeddingStatus: mockGetWorkspaceEmbeddingStatus,
  scopeVoyageBudgetToEmbedding,
}));

const mockGetIngestSwitchHealth = mock(async () => ({ enabled: true, skippedJobs: 0 }) as any);
mock.module('@/lib/knowledge-ingest-switch', () => ({ getIngestSwitchHealth: mockGetIngestSwitchHealth }));

const mockLoadWorkspaceEmbeddingUsage = mock(async () => null as unknown);
mock.module('@/lib/team-embedding-usage', () => ({ loadWorkspaceEmbeddingUsage: mockLoadWorkspaceEmbeddingUsage }));

const originalNodeEnv = process.env.NODE_ENV;

import { GET } from './route';

const mockParams = Promise.resolve({ id: 'ws-1' });

function createMockRequest(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest('http://localhost:3000/api/workspaces/ws-1/knowledge-health', {
    method: 'GET',
    headers: new Headers(headers),
  });
}

const SAMPLE_HEALTH = {
  workspaceId: 'ws-1',
  corpora: [{ corpus: 'code', currentChunks: 42 }],
  totalCurrentChunks: 42,
  lastIngestByRepo: [],
  pendingEntityRefs: 0,
  hasCodeIndex: true,
  lastSuccessfulIngestAt: null,
  staleAfterDays: 14,
  freshness: 'stale',
};

describe('GET /api/workspaces/[id]/knowledge-health: Voyage budget notice', () => {
  beforeEach(() => {
    mockAuthenticateApiKey.mockReset();
    mockAuthenticateApiKey.mockResolvedValue({ id: 'acct-1' });
    mockVerifyAccountWorkspaceAccess.mockReset();
    mockVerifyAccountWorkspaceAccess.mockResolvedValue(true);
    mockGetKnowledgeHealth.mockReset();
    mockGetKnowledgeHealth.mockResolvedValue(SAMPLE_HEALTH);
    mockGetWorkspaceVoyageBudget.mockReset();
    mockGetWorkspaceEmbeddingStatus.mockReset();
    mockGetWorkspaceEmbeddingStatus.mockResolvedValue(null);
  });

  it('returns where the team stands beside the health', async () => {
    const status = { enforced: true, state: 'over', message: 'used its budget' };
    mockGetWorkspaceVoyageBudget.mockResolvedValue(status);
    const res = await GET(createMockRequest({ authorization: 'Bearer bld_x' }), { params: mockParams });
    expect((await res.json()).voyageBudget).toEqual({ ...status, applies: true });
  });

  it('a team embedding through OpenRouter is not told it runs lexical-only', async () => {
    mockGetWorkspaceVoyageBudget.mockResolvedValue({
      enforced: true, state: 'lexical_only', used: { embed: 0, rerank: 0 }, caps: { embed: 0, rerank: 0 },
      resetsAt: '2027-01-01T00:00:00.000Z', message: 'Knowledge search runs on keywords on this plan.',
    });
    const embedding = {
      provider: 'openrouter', model: 'qwen/qwen3-embedding-8b', dimensions: 1024, credential: 'present',
      source: 'team', unavailable: null, reembed: { state: 'current', pending: 0, running: 0, failed: 0 }, namespaces: [],
    };
    mockGetWorkspaceEmbeddingStatus.mockResolvedValue(embedding);
    const res = await GET(createMockRequest({ authorization: 'Bearer bld_x' }), { params: mockParams });
    const data = await res.json();
    expect(data.embedding).toEqual(embedding);
    expect(data.voyageBudget).toMatchObject({ applies: false, state: 'not_applicable', message: null });
    expect(mockGetWorkspaceEmbeddingStatus).toHaveBeenCalledWith('ws-1');
  });

  it('a Voyage workspace keeps its lexical_only notice', async () => {
    mockGetWorkspaceVoyageBudget.mockResolvedValue({ enforced: true, state: 'lexical_only', message: 'keywords' });
    mockGetWorkspaceEmbeddingStatus.mockResolvedValue({ provider: 'voyage' });
    const res = await GET(createMockRequest({ authorization: 'Bearer bld_x' }), { params: mockParams });
    expect((await res.json()).voyageBudget).toMatchObject({ applies: true, state: 'lexical_only', message: 'keywords' });
  });

  it('still serves the health when the embedding status cannot be read', async () => {
    mockGetWorkspaceVoyageBudget.mockResolvedValue(null);
    mockGetWorkspaceEmbeddingStatus.mockRejectedValue(new Error('db down'));
    const res = await GET(createMockRequest({ authorization: 'Bearer bld_x' }), { params: mockParams });
    expect(res.status).toBe(200);
    expect((await res.json()).embedding).toBeNull();
  });

  it('still serves the health when the budget cannot be read', async () => {
    mockGetWorkspaceVoyageBudget.mockRejectedValue(new Error('db down'));
    const res = await GET(createMockRequest({ authorization: 'Bearer bld_x' }), { params: mockParams });
    expect(res.status).toBe(200);
    expect((await res.json()).voyageBudget).toBeNull();
  });
});

describe('GET /api/workspaces/[id]/knowledge-health', () => {
  beforeEach(() => {
    mockGetCurrentUser.mockReset();
    mockAuthenticateApiKey.mockReset();
    mockAuthenticateApiKey.mockResolvedValue(null);
    mockVerifyWorkspaceAccess.mockReset();
    mockVerifyWorkspaceAccess.mockResolvedValue({ teamId: 'team-1', role: 'owner' });
    mockVerifyAccountWorkspaceAccess.mockReset();
    mockVerifyAccountWorkspaceAccess.mockResolvedValue(true);
    mockGetKnowledgeHealth.mockReset();
    mockGetKnowledgeHealth.mockResolvedValue(SAMPLE_HEALTH);
    process.env.NODE_ENV = 'production';
  });

  afterAll(() => {
    process.env.NODE_ENV = originalNodeEnv;
  });

  it('returns 401 when not authenticated', async () => {
    mockGetCurrentUser.mockResolvedValue(null);

    const res = await GET(createMockRequest(), { params: mockParams });
    expect(res.status).toBe(401);
    expect(mockGetKnowledgeHealth).not.toHaveBeenCalled();
  });

  it('returns 404 when session user lacks workspace access', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'user-1' });
    mockVerifyWorkspaceAccess.mockResolvedValue(null);

    const res = await GET(createMockRequest(), { params: mockParams });
    expect(res.status).toBe(404);
    expect(mockGetKnowledgeHealth).not.toHaveBeenCalled();
  });

  it('returns the health payload for an authenticated workspace member', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'user-1' });

    const res = await GET(createMockRequest(), { params: mockParams });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.health).toEqual(SAMPLE_HEALTH);
    expect(mockGetKnowledgeHealth).toHaveBeenCalledWith('ws-1');
  });

  it('allows API key auth when the account belongs to the workspace team', async () => {
    mockGetCurrentUser.mockResolvedValue(null);
    mockAuthenticateApiKey.mockResolvedValue({ id: 'account-1', type: 'service' });

    const res = await GET(createMockRequest({ authorization: 'Bearer bld_testkey123' }), { params: mockParams });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.health.workspaceId).toBe('ws-1');
  });

  it('returns 404 when API key account lacks workspace access', async () => {
    mockGetCurrentUser.mockResolvedValue(null);
    mockAuthenticateApiKey.mockResolvedValue({ id: 'account-1', type: 'service' });
    mockVerifyAccountWorkspaceAccess.mockResolvedValue(false);

    const res = await GET(createMockRequest({ authorization: 'Bearer bld_testkey123' }), { params: mockParams });
    expect(res.status).toBe(404);
    expect(mockGetKnowledgeHealth).not.toHaveBeenCalled();
  });

  it('returns 500 when aggregation throws', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'user-1' });
    mockGetKnowledgeHealth.mockRejectedValue(new Error('db down'));

    const res = await GET(createMockRequest(), { params: mockParams });
    expect(res.status).toBe(500);
  });
});

describe('GET /api/workspaces/[id]/knowledge-health: ingest switch', () => {
  beforeEach(() => {
    mockAuthenticateApiKey.mockReset();
    mockAuthenticateApiKey.mockResolvedValue({ id: 'acct-1' });
    mockVerifyAccountWorkspaceAccess.mockReset();
    mockVerifyAccountWorkspaceAccess.mockResolvedValue(true);
    mockGetKnowledgeHealth.mockReset();
    mockGetKnowledgeHealth.mockResolvedValue(SAMPLE_HEALTH);
    mockGetWorkspaceVoyageBudget.mockReset();
    mockGetWorkspaceVoyageBudget.mockResolvedValue(null);
    mockGetIngestSwitchHealth.mockReset();
  });

  it('reports the switch and the count of skipped jobs beside the health', async () => {
    mockGetIngestSwitchHealth.mockResolvedValue({ enabled: false, skippedJobs: 3 });
    const res = await GET(createMockRequest({ authorization: 'Bearer bld_x' }), { params: mockParams });
    const data = await res.json();
    expect(data.ingest).toEqual({ enabled: false, skippedJobs: 3 });
    expect(data.health.workspaceId).toBe('ws-1');
  });

  it('still serves the health when the switch cannot be read', async () => {
    mockGetIngestSwitchHealth.mockRejectedValue(new Error('db down'));
    const res = await GET(createMockRequest({ authorization: 'Bearer bld_x' }), { params: mockParams });
    expect(res.status).toBe(200);
    expect((await res.json()).ingest).toBeNull();
  });
});

describe('GET /api/workspaces/[id]/knowledge-health: team embedding usage', () => {
  beforeEach(() => {
    mockAuthenticateApiKey.mockReset();
    mockAuthenticateApiKey.mockResolvedValue({ id: 'acct-1' });
    mockVerifyAccountWorkspaceAccess.mockReset();
    mockVerifyAccountWorkspaceAccess.mockResolvedValue(true);
    mockGetKnowledgeHealth.mockReset();
    mockGetKnowledgeHealth.mockResolvedValue(SAMPLE_HEALTH);
    mockGetWorkspaceVoyageBudget.mockReset();
    mockGetWorkspaceVoyageBudget.mockResolvedValue(null);
    mockLoadWorkspaceEmbeddingUsage.mockReset();
  });

  it("returns the team's embedding usage beside the health", async () => {
    const usage = { teamId: 'team-1', estimate: true, windows: {}, byModel: [] };
    mockLoadWorkspaceEmbeddingUsage.mockResolvedValue(usage);
    const res = await GET(createMockRequest({ authorization: 'Bearer bld_x' }), { params: mockParams });
    expect((await res.json()).embeddingUsage).toEqual(usage);
    expect(mockLoadWorkspaceEmbeddingUsage).toHaveBeenCalledWith('ws-1');
  });

  it('still serves the health when usage cannot be read', async () => {
    mockLoadWorkspaceEmbeddingUsage.mockRejectedValue(new Error('db down'));
    const res = await GET(createMockRequest({ authorization: 'Bearer bld_x' }), { params: mockParams });
    expect(res.status).toBe(200);
    expect((await res.json()).embeddingUsage).toBeNull();
  });
});
