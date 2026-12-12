/**
 * Tests for getBudgetForecast mission filtering behaviour.
 * Verifies the two bugs fixed in this PR:
 *   Bug 1 — completed/archived missions are excluded (ACTIVE_MISSION_STATUSES filter)
 *   Bug 2 — team-level missions (workspaceId IS NULL) are included when teamId matches
 *
 * All DB access is mocked. The application-level guards in the mission loop
 * are what these tests exercise; the SQL WHERE clause is the primary filter in
 * production, but the guards keep behaviour correct regardless of query shape.
 */
import { describe, it, expect, mock, beforeEach } from 'bun:test';

// ── Mock helpers ──────────────────────────────────────────────────────────────

const mockTeamsFindFirst = mock(() => Promise.resolve(null));
const mockAccountsFindMany = mock((_opts?: any) => Promise.resolve([]));
const mockMissionsFindMany = mock(() => Promise.resolve([]));
const mockTenantBudgetsFindFirst = mock(() => Promise.resolve(null));
const mockBackendPausesFindFirst = mock((_opts?: any) => Promise.resolve(null));

// Builder chain for db.select().from().where() and db.select().from().innerJoin().where()
// Mission spend is one grouped read: where(...).groupBy(...).
const grouped = (rows: unknown[]) => ({ groupBy: () => Promise.resolve(rows) });
const mockInnerJoinChain = {
  where: mock((): unknown => grouped([{ missionId: 'mission-1', spend: '0' }])),
};
const mockFromChain = {
  where: mock(() => Promise.resolve([])),
  innerJoin: mock(() => mockInnerJoinChain),
};
const mockDbSelect = mock(() => ({ from: mock(() => mockFromChain) }));

mock.module('@buildd/core/db', () => ({
  db: {
    query: {
      teams: { findFirst: mockTeamsFindFirst },
      accounts: { findMany: mockAccountsFindMany },
      missions: { findMany: mockMissionsFindMany },
      tenantBudgets: { findFirst: mockTenantBudgetsFindFirst },
      backendPauses: { findFirst: mockBackendPausesFindFirst },
    },
    select: mockDbSelect,
  },
}));

mock.module('drizzle-orm', () => ({
  and: (...args: any[]) => ({ type: 'and', args }),
  or: (...args: any[]) => ({ type: 'or', args }),
  eq: (f: any, v: any) => ({ type: 'eq', f, v }),
  gte: (f: any, v: any) => ({ type: 'gte', f, v }),
  inArray: (f: any, v: any) => ({ type: 'inArray', f, v }),
  isNotNull: (f: any) => ({ type: 'isNotNull', f }),
  isNull: (f: any) => ({ type: 'isNull', f }),
  desc: (f: any) => ({ type: 'desc', f }),
  sql: Object.assign(
    (strings: TemplateStringsArray, ...vals: any[]) => ({ type: 'sql', strings: [...strings], vals }),
    {},
  ),
}));

mock.module('@buildd/core/db/schema', () => ({
  missions: {
    id: 'missions.id', title: 'missions.title',
    workspaceId: 'missions.workspaceId', teamId: 'missions.teamId',
    status: 'missions.status', costBudgetUsd: 'missions.costBudgetUsd',
  },
  workers: {
    costUsd: 'workers.costUsd', workspaceId: 'workers.workspaceId',
    createdAt: 'workers.createdAt', startedAt: 'workers.startedAt', taskId: 'workers.taskId', costBasis: 'workers.costBasis',
  },
  tasks: { id: 'tasks.id', missionId: 'tasks.missionId' },
  workspaces: { id: 'workspaces.id', teamId: 'workspaces.teamId' },
  teams: {
    id: 'teams.id', monthlyBudgetUsd: 'teams.monthlyBudgetUsd',
    monthlyCostUsd: 'teams.monthlyCostUsd', monthlyCostMonth: 'teams.monthlyCostMonth',
  },
  accounts: {
    teamId: 'accounts.teamId', authType: 'accounts.authType',
    id: 'accounts.id', name: 'accounts.name', seatId: 'accounts.seatId',
    budgetResetsAt: 'accounts.budgetResetsAt',
  },
  tenantBudgets: {
    teamId: 'tenantBudgets.teamId', updatedAt: 'tenantBudgets.updatedAt',
    budgetExhaustedAt: 'tenantBudgets.budgetExhaustedAt', budgetResetsAt: 'tenantBudgets.budgetResetsAt',
  },
  backendPauses: {
    teamId: 'backendPauses.teamId', backend: 'backendPauses.backend',
    resetsAt: 'backendPauses.resetsAt', createdAt: 'backendPauses.createdAt',
    reason: 'backendPauses.reason',
  },
}));

// Import AFTER all mocks
import { getBudgetForecast } from './budget-forecast';

// ── Fixtures ──────────────────────────────────────────────────────────────────

const TEAM_ID = 'team-abc';
const WS_ID = 'ws-xyz';

function makeMission(overrides: Partial<{
  id: string;
  title: string;
  costBudgetUsd: string;
  status: string;
  teamId: string;
  workspaceId: string | null;
}>) {
  return {
    id: 'mission-1',
    title: 'Test Mission',
    costBudgetUsd: '100.00',
    status: 'active',
    teamId: TEAM_ID,
    workspaceId: WS_ID,
    ...overrides,
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('getBudgetForecast — mission status filtering', () => {
  beforeEach(() => {
    mockMissionsFindMany.mockReset();
    mockInnerJoinChain.where.mockReset();
    mockInnerJoinChain.where.mockImplementation(() => grouped([{ missionId: 'mission-1', spend: '5.00' }]));
  });

  it('excludes a mission with status completed', async () => {
    mockMissionsFindMany.mockImplementation(() =>
      Promise.resolve([makeMission({ status: 'completed' })]),
    );
    const forecast = await getBudgetForecast(TEAM_ID, [WS_ID]);
    expect(forecast.missions).toHaveLength(0);
  });

  it('excludes a mission with status archived', async () => {
    mockMissionsFindMany.mockImplementation(() =>
      Promise.resolve([makeMission({ status: 'archived' })]),
    );
    const forecast = await getBudgetForecast(TEAM_ID, [WS_ID]);
    expect(forecast.missions).toHaveLength(0);
  });

  it('includes a mission with status active', async () => {
    mockMissionsFindMany.mockImplementation(() =>
      Promise.resolve([makeMission({ status: 'active' })]),
    );
    const forecast = await getBudgetForecast(TEAM_ID, [WS_ID]);
    expect(forecast.missions).toHaveLength(1);
    expect(forecast.missions[0].missionId).toBe('mission-1');
  });

  it('includes a mission with status paused', async () => {
    mockMissionsFindMany.mockImplementation(() =>
      Promise.resolve([makeMission({ status: 'paused' })]),
    );
    const forecast = await getBudgetForecast(TEAM_ID, [WS_ID]);
    expect(forecast.missions).toHaveLength(1);
  });

  it('includes a mission with status budget_exhausted', async () => {
    mockMissionsFindMany.mockImplementation(() =>
      Promise.resolve([makeMission({ status: 'budget_exhausted' })]),
    );
    const forecast = await getBudgetForecast(TEAM_ID, [WS_ID]);
    expect(forecast.missions).toHaveLength(1);
  });
});

describe('getBudgetForecast — team-level (null workspaceId) mission filtering', () => {
  beforeEach(() => {
    mockMissionsFindMany.mockReset();
    mockInnerJoinChain.where.mockReset();
    mockInnerJoinChain.where.mockImplementation(() => grouped([{ missionId: 'mission-1', spend: '0' }]));
  });

  it('includes a mission with workspaceId IS NULL on the caller team', async () => {
    mockMissionsFindMany.mockImplementation(() =>
      Promise.resolve([makeMission({ workspaceId: null, teamId: TEAM_ID })]),
    );
    const forecast = await getBudgetForecast(TEAM_ID, [WS_ID]);
    expect(forecast.missions).toHaveLength(1);
    expect(forecast.missions[0].missionId).toBe('mission-1');
  });

  it('excludes a mission with workspaceId IS NULL on a different team', async () => {
    mockMissionsFindMany.mockImplementation(() =>
      Promise.resolve([makeMission({ workspaceId: null, teamId: 'team-other' })]),
    );
    const forecast = await getBudgetForecast(TEAM_ID, [WS_ID]);
    expect(forecast.missions).toHaveLength(0);
  });

  it('includes workspace-scoped missions unchanged', async () => {
    mockMissionsFindMany.mockImplementation(() =>
      Promise.resolve([makeMission({ workspaceId: WS_ID, teamId: TEAM_ID })]),
    );
    const forecast = await getBudgetForecast(TEAM_ID, [WS_ID]);
    expect(forecast.missions).toHaveLength(1);
  });
});

// A.7: the "Codex budget" line used to be built from tenant_budgets, which
// records Dispatch-tenant *Claude* walls. Codex walls live in backend_pauses.
describe('getBudgetForecast — Codex vs Claude tenant walls', () => {
  const future = new Date(Date.now() + 2 * 60 * 60 * 1000);
  const past = new Date(Date.now() - 60 * 60 * 1000);

  beforeEach(() => {
    mockMissionsFindMany.mockReset();
    mockMissionsFindMany.mockImplementation(() => Promise.resolve([]));
    mockTenantBudgetsFindFirst.mockReset();
    mockTenantBudgetsFindFirst.mockImplementation(() => Promise.resolve(null));
    mockBackendPausesFindFirst.mockReset();
    mockBackendPausesFindFirst.mockImplementation(() => Promise.resolve(null));
  });

  it('an exhausted Claude tenant row is reported as a Claude tenant wall, not Codex', async () => {
    mockTenantBudgetsFindFirst.mockImplementation(() =>
      Promise.resolve({ budgetExhaustedAt: past, budgetResetsAt: future } as any),
    );
    const forecast = await getBudgetForecast(TEAM_ID, [WS_ID]);
    expect(forecast.codex).toBeNull();
    expect(forecast.claudeTenant?.isExhausted).toBe(true);
    expect(forecast.claudeTenant?.resetsAt).toBe(future.toISOString());
  });

  it('reads the Codex line from the newest codex backend pause for the team', async () => {
    mockBackendPausesFindFirst.mockImplementation(() =>
      Promise.resolve({ resetsAt: future, createdAt: past, reason: 'budget' } as any),
    );
    const forecast = await getBudgetForecast(TEAM_ID, [WS_ID]);
    expect(forecast.codex).toEqual({
      kind: 'codex',
      isExhausted: true,
      reason: 'budget',
      resetsAt: future.toISOString(),
      exhaustedAt: past.toISOString(),
    });
    expect(forecast.claudeTenant).toBeNull();

    const opts = mockBackendPausesFindFirst.mock.calls[0][0];
    expect(JSON.stringify(opts.where)).toContain('"f":"backendPauses.backend","v":"codex"');
    expect(JSON.stringify(opts.where)).toContain('"f":"backendPauses.teamId","v":"team-abc"');
  });

  it('an elapsed codex pause is not exhausted', async () => {
    mockBackendPausesFindFirst.mockImplementation(() =>
      Promise.resolve({ resetsAt: past, createdAt: past, reason: 'budget' } as any),
    );
    const forecast = await getBudgetForecast(TEAM_ID, [WS_ID]);
    expect(forecast.codex?.isExhausted).toBe(false);
    expect(forecast.codex?.resetsAt).toBeNull();
  });
});

// Parallelism limits R-9/AC-10: the server keeps no model of a subscription,
// so the forecast reads no subscription accounts and carries no learned figure.
it('reads no subscription accounts and carries no learned session forecast', async () => {
  mockAccountsFindMany.mockClear();
  const forecast = await getBudgetForecast(TEAM_ID, []);
  expect(mockAccountsFindMany).not.toHaveBeenCalled();
  expect(forecast).not.toHaveProperty('oauthSessions');
});

// docs/specs/real-and-virtual-cost.md "Spend consequences": the burn rate
// projects the monthly budget, which counts only real spend, and the mission
// block guards money, which virtual usage never counts toward.
describe('getBudgetForecast — cost basis filters', () => {
  const sqlNeedle = (where: any, value: string): boolean =>
    JSON.stringify(where).includes('workers.costBasis') && JSON.stringify(where).includes(`"${value}"`);

  // Regression: the burn rate excluded `real` rows while the monthly budget it
  // projects counts only `real` spend (getRealMonthSpendUsd), so the two never
  // agreed: a team spending real dollars saw no burn, and plan usage that never
  // touches the budget drove a depletion date.
  it('projects the monthly budget from the same real, team-wide spend it counts', async () => {
    mockFromChain.where.mockClear();
    mockInnerJoinChain.where.mockReset();
    // Burn rows and the month's sum both come through the workspaces join.
    mockInnerJoinChain.where.mockImplementation(() => Object.assign(
      Promise.resolve([{ costUsd: '2.5', spend: '40' }, { costUsd: '1.5' }]),
      { groupBy: () => Promise.resolve([]) },
    ));
    mockTeamsFindFirst.mockImplementation(() => Promise.resolve({ monthlyBudgetUsd: '100', monthlyCostMonth: null } as any));
    mockMissionsFindMany.mockImplementation(() => Promise.resolve([]));
    try {
      const forecast = await getBudgetForecast(TEAM_ID, [WS_ID]);
      expect(forecast.monthly?.spentUsd).toBe(40);
      expect(forecast.monthly?.burnRateUsdPerDay).toBe(4);

      const wheres = mockInnerJoinChain.where.mock.calls.map((c: any[]) => JSON.stringify(c[0]));
      expect(wheres).toHaveLength(2);
      for (const w of wheres) {
        expect(w).toContain('"type":"eq","f":"workers.costBasis","v":"real"');
        expect(w).toContain('"type":"eq","f":"workspaces.teamId","v":"team-abc"');
      }
      // Nothing reads the old pool basis (every row except real) any more.
      const all = [...mockFromChain.where.mock.calls, ...mockInnerJoinChain.where.mock.calls].map((c: any[]) => JSON.stringify(c[0]));
      expect(all.some(w => w.includes('IS DISTINCT FROM') && w.includes('"real"'))).toBe(false);
    } finally {
      mockTeamsFindFirst.mockImplementation(() => Promise.resolve(null));
      mockInnerJoinChain.where.mockImplementation(() => grouped([{ missionId: 'mission-1', spend: '0' }]));
    }
  });

  it('leaves virtual usage out of mission spend', async () => {
    mockInnerJoinChain.where.mockClear();
    mockMissionsFindMany.mockImplementation(() => Promise.resolve([makeMission({})]));
    await getBudgetForecast(TEAM_ID, [WS_ID]);
    // The burn rate also joins; the mission read is the one keyed by mission.
    const missionWhere = mockInnerJoinChain.where.mock.calls.map((c: any[]) => c[0]).find((w: any) => JSON.stringify(w).includes('tasks.missionId'));
    expect(sqlNeedle(missionWhere, 'virtual')).toBe(true);
  });
});
