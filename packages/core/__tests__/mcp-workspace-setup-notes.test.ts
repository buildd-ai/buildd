/**
 * What the MCP tells an agent about a new workspace's remaining steps and about
 * PRs a release candidate left out.
 */
import { describe, it, expect } from 'bun:test';
import { handleBuilddAction, type ApiFn, type ActionContext } from '../mcp-tools';

const WS_ID = '00000000-0000-0000-0000-000000000001';
const ctx: ActionContext = {
  workspaceId: WS_ID,
  getWorkspaceId: async () => WS_ID,
  getLevel: async () => 'admin',
  appBaseUrl: 'https://example.test',
};
const run = (api: (p: string) => unknown, action: string, params: Record<string, unknown>) =>
  handleBuilddAction((async (p: string) => api(p)) as unknown as ApiFn, action, params, ctx);
const textOf = (r: { content: Array<{ text: string }> }) => r.content[0].text;

describe('manage_workspaces create', () => {
  it('names the runner approval step and links connect-repo', async () => {
    const r = await run(() => ({ id: 'w1', name: 'x', repo: 'o/x', repoLink: 'linked' }), 'manage_workspaces', { action: 'create', name: 'x', repoUrl: 'o/x' });
    const t = textOf(r);
    expect(t).toContain('Runner step');
    expect(t).toContain('https://example.test/app/connect-repo?repo=o%2Fx');
    expect(t).not.toContain('link pending');
  });

  it('falls back to settings/connections with no repo', async () => {
    const r = await run(() => ({ id: 'w1', name: 'x', repo: null, repoLink: 'none' }), 'manage_workspaces', { action: 'create', name: 'x' });
    expect(textOf(r)).toContain('https://example.test/app/settings/connections');
  });

  it('says the repo link is pending and how to finish it', async () => {
    const r = await run(() => ({ id: 'w1', name: 'x', repo: 'o/x', repoLink: 'pending' }), 'manage_workspaces', { action: 'create', name: 'x', repoUrl: 'o/x' });
    expect(textOf(r)).toContain('link pending');
    expect(textOf(r)).toContain('action=update');
  });
});

describe('readiness', () => {
  it('mentions the runner pick', async () => {
    const r = await run(() => ({ items: [], nextStep: 'link-repo', skill: 'workspace-onboarding' }), 'manage_workspaces', { action: 'readiness', workspaceId: WS_ID });
    expect(textOf(r)).toContain('/app/settings/connections');
  });
});

describe('release_status', () => {
  const base = { ok: true, repo: 'o/r', ref: 'dev', prodBranch: 'main', strategy: 'workflow_dispatch', ciState: 'passing', aheadBy: 1, shippableCommits: [] };
  it('lists commits left out of the candidate', async () => {
    const r = await run(() => ({ ...base, notInCandidate: { branch: 'release/v1.2.3', count: 1, commits: [{ sha: 'abc1234', message: 'fix: late (#6234)' }] } }), 'release_status', { workspaceId: WS_ID });
    expect(textOf(r)).toContain('Not in this candidate (release/v1.2.3)');
    expect(textOf(r)).toContain('fix: late (#6234)');
  });
  it('is silent when nothing was left out', async () => {
    const r = await run(() => base, 'release_status', { workspaceId: WS_ID });
    expect(textOf(r)).not.toContain('Not in this candidate');
  });
});

describe('trigger_release', () => {
  it('points at release_status for what the candidate left out', async () => {
    const r = await run(() => ({ ok: true, repo: 'o/r', workflowFile: 'release.yml', ref: 'dev', runsUrl: 'u' }), 'trigger_release', { workspaceId: WS_ID });
    expect(textOf(r)).toContain('Not in this candidate');
  });
});
