import { describe, it, expect } from 'bun:test';
import { claimBilling, codexRunsOnOwnLogin, type ClaimBillingInput } from './claim-billing';

const seatRunner = (over: Partial<ClaimBillingInput> = {}): ClaimBillingInput => ({
  authType: 'oauth',
  cloudExecutor: false,
  runsOnCallersSeat: false,
  backend: 'claude',
  wallFallback: false,
  personalKey: async () => false,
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

  it('a metered credential replacing the login is api: wall fallback or the requester\'s key', async () => {
    expect(await claimBilling(seatRunner({ wallFallback: true }))).toBe('api');
    expect(await claimBilling(seatRunner({ personalKey: async () => true }))).toBe('api');
  });

  it('a Claude route that is not the seat is api', async () => {
    for (const route of ['agent_endpoint', 'anthropic_api_key', 'runner_provider', 'cloud_egress'] as const) {
      expect(await claimBilling(seatRunner({ claudeRoute: async () => route }))).toBe('api');
    }
  });

  it('a Codex run on a delivered key is api, and the Claude route is not read for it', async () => {
    let read = false;
    expect(await claimBilling(seatRunner({
      backend: 'codex', codexOnOwnLogin: async () => false, claudeRoute: async () => { read = true; return 'oauth_seat'; },
    }))).toBe('api');
    expect(read).toBe(false);
  });

  it('a lookup error answers api, the pre-existing mapping', async () => {
    expect(await claimBilling(seatRunner({ claudeRoute: async () => { throw new Error('db down'); } }))).toBe('api');
    expect(await claimBilling(seatRunner({ personalKey: async () => { throw new Error('db down'); } }))).toBe('api');
  });
});

describe('codexRunsOnOwnLogin', () => {
  const base = { runnerHasCodexBackend: true, capabilities: ['backend:codex', 'CODEX_HOME'], serverCredential: false };

  it('a runner with its own Codex auth and nothing delivered runs on its login', () => {
    expect(codexRunsOnOwnLogin(base)).toBe(true);
  });

  it('an OPENAI_API_KEY in the runner env, a delivered key or no local auth is not a login', () => {
    expect(codexRunsOnOwnLogin({ ...base, capabilities: [...base.capabilities, 'OPENAI_API_KEY'] })).toBe(false);
    expect(codexRunsOnOwnLogin({ ...base, serverCredential: true })).toBe(false);
    expect(codexRunsOnOwnLogin({ ...base, capabilities: ['backend:codex'] })).toBe(false);
    expect(codexRunsOnOwnLogin({ ...base, runnerHasCodexBackend: false })).toBe(false);
  });
});
