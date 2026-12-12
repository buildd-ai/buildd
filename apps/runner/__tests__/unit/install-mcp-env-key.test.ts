/**
 * A repo can ship its own .mcp.json whose buildd entry reads the key from the
 * environment (`Authorization: Bearer ${BUILDD_API_KEY}`). That only works in
 * sessions started from a shell that exports the variable: a desktop app, an
 * IDE or another launcher starts Claude Code without it, the server is never
 * reached (or gets an empty bearer), and nothing in `buildd install` said so —
 * it listed the folder as "(its own .mcp.json)" and moved on.
 *
 * `buildd install --global` now bridges such a folder with a local entry
 * (same URL, the login key), which Claude Code prefers over the project file,
 * and `buildd install --global --status` names the folders still relying on the variable.
 */
import { describe, it, expect, afterEach } from 'bun:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { basename, join } from 'path';
import { mcpStatusLines, planMcpRegistration, projectMcpKeyEnvUrl } from '../../src/agent-plugin-install';

const keyEntry = { type: 'http', url: 'https://b.test/api/mcp', headers: { Authorization: 'Bearer bld_login' } };
const oauthEntry = { type: 'http', url: 'https://b.test/api/mcp-oauth/ws1' };
const projectUrl = 'https://b.test/api/mcp?repo=acme/widget';
const bridgeEntry = (url: string) => (url.startsWith('https://b.test/') ? { type: 'http', url, headers: { Authorization: 'Bearer bld_login' } } : null);

let dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'mcp-env-key-')); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); dirs = []; });
const writeMcp = (dir: string, servers: Record<string, unknown>) => writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: servers }));

describe('projectMcpKeyEnvUrl', () => {
  it('returns the buildd URL when the header reads ${BUILDD_API_KEY}', () => {
    const d = tmp();
    writeMcp(d, { buildd: { type: 'http', url: projectUrl, headers: { Authorization: 'Bearer ${BUILDD_API_KEY}' } } });
    expect(projectMcpKeyEnvUrl(d)).toBe(projectUrl);
  });

  it('also matches a default (${BUILDD_API_KEY:-x})', () => {
    const d = tmp();
    writeMcp(d, { b: { type: 'http', url: projectUrl, headers: { Authorization: 'Bearer ${BUILDD_API_KEY:-none}' } } });
    expect(projectMcpKeyEnvUrl(d)).toBe(projectUrl);
  });

  it('is null for a literal key, a non-buildd server, OAuth, or no file', () => {
    const literal = tmp();
    writeMcp(literal, { buildd: { type: 'http', url: projectUrl, headers: { Authorization: 'Bearer bld_x' } } });
    const elsewhere = tmp();
    writeMcp(elsewhere, { x: { type: 'http', url: 'https://other.test/mcp', headers: { Authorization: 'Bearer ${BUILDD_API_KEY}' } } });
    const oauth = tmp();
    writeMcp(oauth, { buildd: { type: 'http', url: projectUrl } });
    for (const d of [literal, elsewhere, oauth, tmp()]) expect(projectMcpKeyEnvUrl(d)).toBeNull();
  });
});

describe('planMcpRegistration: folders whose .mcp.json needs BUILDD_API_KEY', () => {
  const plan = (claudeJson: any, candidate: any, extra: any = {}) => planMcpRegistration({
    claudeJson, entry: keyEntry, mode: 'workspaces', cwd: '/home/me', bridgeEntry,
    candidates: [candidate], workspaceRepos: ['acme/widget'], platform: 'linux', ...extra,
  });
  const envFolder = { path: '/code/widget', repo: 'acme/widget', projectMcp: true, projectMcpKeyEnv: projectUrl };

  it('writes a local entry with the file URL and the login key, keeping other servers', () => {
    const p = plan({ projects: { '/code/widget': { allowedTools: ['Bash(ls)'], mcpServers: { other: { command: 'x' } } } } }, envFolder);
    expect(p.config.projects['/code/widget']).toEqual({
      allowedTools: ['Bash(ls)'],
      mcpServers: { other: { command: 'x' }, buildd: { type: 'http', url: projectUrl, headers: { Authorization: 'Bearer bld_login' } } },
    });
    expect(p.bridged).toEqual(['/code/widget']);
    expect(p.selfConfigured).toEqual([{ path: '/code/widget', repo: 'acme/widget' }]);
  });

  it('refreshes an earlier bridged key entry (e.g. after a new login)', () => {
    const stale = { type: 'http', url: projectUrl, headers: { Authorization: 'Bearer bld_old' } };
    const p = plan({ projects: { '/code/widget': { mcpServers: { buildd: stale } } } }, envFolder);
    expect(p.config.projects['/code/widget'].mcpServers.buildd.headers.Authorization).toBe('Bearer bld_login');
  });

  it('leaves a local OAuth entry alone', () => {
    const p = plan({ projects: { '/code/widget': { mcpServers: { buildd: oauthEntry } } } }, envFolder);
    expect(p.config.projects['/code/widget'].mcpServers.buildd).toEqual(oauthEntry);
    expect(p.bridged).toEqual([]);
  });

  it('never writes the key for a workspace the key\'s team cannot reach', () => {
    const p = plan({}, envFolder, { isOtherTeam: () => true, oauthEntry: () => oauthEntry });
    expect(p.config.projects['/code/widget']).toBeUndefined();
    expect(p.bridged).toEqual([]);
  });

  it('does not bridge a file pointing at another buildd server', () => {
    const p = plan({}, { ...envFolder, projectMcpKeyEnv: 'https://elsewhere.test/api/mcp' });
    expect(p.config.projects['/code/widget']).toBeUndefined();
    expect(p.bridged).toEqual([]);
  });

  it('leaves a folder whose .mcp.json carries its own credential alone, as before', () => {
    const p = plan({}, { ...envFolder, projectMcpKeyEnv: null });
    expect(p.config.projects['/code/widget']).toBeUndefined();
    expect(p.bridged).toEqual([]);
  });

  it('only bridges workspace folders', () => {
    const p = plan({}, { ...envFolder, repo: 'acme/not-a-workspace' });
    expect(p.config.projects['/code/widget']).toBeUndefined();
  });
});

describe('mcpStatusLines', () => {
  it('names a folder whose .mcp.json needs BUILDD_API_KEY and has no local entry', () => {
    const home = tmp();
    const folder = tmp();
    writeMcp(folder, { buildd: { type: 'http', url: projectUrl, headers: { Authorization: 'Bearer ${BUILDD_API_KEY}' } } });
    writeFileSync(join(home, '.claude.json'), JSON.stringify({ projects: { [folder]: {} } }));
    const lines = mcpStatusLines(home, { BUILDD_HOME: join(home, '.buildd') }, 'linux');
    // On Windows the listing shows the path with forward slashes: match the unique temp name.
    const row = lines.find(l => l.includes(basename(folder)));
    expect(row).toBeDefined();
    expect(row).toContain('BUILDD_API_KEY');
    expect(row).toContain('buildd install --global');
  });

  it('does not flag it once a local entry is there', () => {
    const home = tmp();
    const folder = tmp();
    writeMcp(folder, { buildd: { type: 'http', url: projectUrl, headers: { Authorization: 'Bearer ${BUILDD_API_KEY}' } } });
    writeFileSync(join(home, '.claude.json'), JSON.stringify({ projects: { [folder]: { mcpServers: { buildd: keyEntry } } } }));
    const row = mcpStatusLines(home, { BUILDD_HOME: join(home, '.buildd') }, 'linux').find(l => l.includes(basename(folder)));
    expect(row).toContain('key');
    expect(row).not.toContain('BUILDD_API_KEY');
  });
});
