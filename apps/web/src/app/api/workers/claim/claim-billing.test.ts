import { describe, it, expect } from 'bun:test';
import { claimBilling, codexRunsOnOwnLogin, type ClaimBillingInput } from './claim-billing';

const seatRunner = (over: Partial<ClaimBillingInput> = {}): ClaimBillingInput => ({
  authType: 'oauth',
  cloudExecutor: false,
  runsOnCallersSeat: false,
  backend: 'claude',
  wallFallback: false,
  personalKey: async () => ({ personal: false, runnerLocalAllowed: true }),
  nativeOnly: async () => false,
  claudeRoute: async () => 'oauth_seat',
  codexOnOwnLogin: async () => true,
  ...over,
});

describe('claimBilling', () => {
  it('a subscription runner on its own Claude login resolves with subscription billing', async () => {
    expect(await claimBilling(seatRunner())).toBe('subscription');
  });

  it('a subscription runner on its own Codex login resolves with subscription billing', async () => {
    expect(await claimBilling(seatRunner({ backend: 'codex' }))).toBe('subscription');
  });

  it('an api-key runner is api whatever else holds, and nothing is looked up', async () => {
    let looked = 0;
    const count = async () => { looked++; return 'oauth_seat' as const; };
    expect(await claimBilling(seatRunner({ authType: 'api', claudeRoute: count }))).toBe('api');
    expect(await claimBilling(seatRunner({ authType: null, claudeRoute: count }))).toBe('api');
    expect(looked).toBe(0);
  });

  it('a cloud executor or a person\'s own session is api', async () => {
    expect(await claimBilling(seatRunner({ cloudExecutor: true }))).toBe('api');
    expect(await claimBilling(seatRunner({ runsOnCallersSeat: true }))).toBe('api');
  });

  it('Claude: the wall fallback or the requester\'s key replaces the login', async () => {
    expect(await claimBilling(seatRunner({ wallFallback: true }))).toBe('api');
    expect(await claimBilling(seatRunner({ personalKey: async () => ({ personal: true, runnerLocalAllowed: true }) }))).toBe('api');
  });

  it('personal_only strips the machine login for either backend', async () => {
    const personalOnly = async () => ({ personal: true, runnerLocalAllowed: false });
    expect(await claimBilling(seatRunner({ personalKey: personalOnly }))).toBe('api');
    expect(await claimBilling(seatRunner({ backend: 'codex', personalKey: personalOnly }))).toBe('api');
  });

  it('Codex: the machine login beats a personal_first key and the Claude wall fallback', async () => {
    expect(await claimBilling(seatRunner({
      backend: 'codex', wallFallback: true, personalKey: async () => ({ personal: true, runnerLocalAllowed: true }),
    }))).toBe('subscription');
  });

  it('a Coding policy pinned to the machine login is the seat, over a team key route and the wall fallback', async () => {
    expect(await claimBilling(seatRunner({
      nativeOnly: async () => true, wallFallback: true, claudeRoute: async () => 'anthropic_api_key',
    }))).toBe('subscription');
  });

  it('the runner\'s own provider is api even under a native pin', async () => {
    expect(await claimBilling(seatRunner({ nativeOnly: async () => true, claudeRoute: async () => 'runner_provider' }))).toBe('api');
  });

  it('the native pin reaches the Codex login check', async () => {
    let seen: boolean | null = null;
    await claimBilling(seatRunner({ backend: 'codex', nativeOnly: async () => true, codexOnOwnLogin: async (n) => { seen = n; return true; } }));
    expect(seen).toBe(true);
  });

  it('a Claude route that is not the seat is api', async () => {
    for (const route of ['agent_endpoint', 'anthropic_api_key', 'runner_provider', 'cloud_egress'] as const) {
      expect(await claimBilling(seatRunner({ claudeRoute: async () => route }))).toBe('api');
    }
  });

  it('a Codex run not on its own login is api, and the Claude route is not read for it', async () => {
    let read = false;
    expect(await claimBilling(seatRunner({
      backend: 'codex', codexOnOwnLogin: async () => false, claudeRoute: async () => { read = true; return 'oauth_seat'; },
    }))).toBe('api');
    expect(read).toBe(false);
  });

  it('a lookup error answers api, the pre-existing mapping', async () => {
    expect(await claimBilling(seatRunner({ claudeRoute: async () => { throw new Error('db down'); } }))).toBe('api');
    expect(await claimBilling(seatRunner({ personalKey: async () => { throw new Error('db down'); } }))).toBe('api');
    expect(await claimBilling(seatRunner({ nativeOnly: async () => { throw new Error('db down'); } }))).toBe('api');
  });
});

describe('codexRunsOnOwnLogin', () => {
  const base = { runnerHasCodexBackend: true, capabilities: ['backend:codex', 'CODEX_HOME'], teamEndpoint: false, nativeOnly: false };

  it('a runner with local Codex auth and no key in its env runs on its login', () => {
    expect(codexRunsOnOwnLogin(base)).toBe(true);
  });

  it('CODEX_HOME with OPENAI_API_KEY may spend the key (no auth.json): not the seat', () => {
    expect(codexRunsOnOwnLogin({ ...base, capabilities: [...base.capabilities, 'OPENAI_API_KEY'] })).toBe(false);
  });

  it('a team endpoint replaces it unless the Coding policy pins the machine', () => {
    expect(codexRunsOnOwnLogin({ ...base, teamEndpoint: true })).toBe(false);
    expect(codexRunsOnOwnLogin({ ...base, teamEndpoint: true, nativeOnly: true })).toBe(true);
  });

  it('the runner\'s own OPENAI_BASE_URL is not known to be the seat', () => {
    expect(codexRunsOnOwnLogin({ ...base, machineBaseUrl: true })).toBe(false);
  });

  it('no local Codex auth, or no Codex backend, is not a login', () => {
    expect(codexRunsOnOwnLogin({ ...base, capabilities: ['backend:codex', 'OPENAI_API_KEY'] })).toBe(false);
    expect(codexRunsOnOwnLogin({ ...base, runnerHasCodexBackend: false })).toBe(false);
  });
});
