/**
 * `buildd workspace list|status|link|index`: add a repo to buildd and get it
 * indexed without hand-written HTTP calls. Every case runs against a fake
 * fetch and a temp home; nothing reaches a server or the real ~/.buildd.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  formatHttpError,
  normalizeRepoRef,
  resolveWorkspace,
  runWorkspaceCli,
  WORKSPACE_USAGE,
  type WorkspaceCliContext,
  type WorkspaceSummary,
} from '../../src/workspace-cli';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const KEY = 'bld_test_0123456789abcdef';
const SERVER = 'https://example.test';

const WS_A = { id: 'aaaaaaaa-0000-4000-8000-000000000001', name: 'alpha', repo: 'acme/alpha', githubRepoId: 'gh1', knowledgeIngest: true, knowledgeCodeIngest: false };
const WS_B = { id: 'bbbbbbbb-0000-4000-8000-000000000002', name: 'beta', repo: null, githubRepoId: null, knowledgeIngest: false, knowledgeCodeIngest: true };
const WS_B2 = { id: 'cccccccc-0000-4000-8000-000000000003', name: 'Beta', repo: 'acme/beta', githubRepoId: 'gh3', knowledgeIngest: true, knowledgeCodeIngest: true };

type Route = (body: unknown, url: URL) => { status?: number; json?: unknown; text?: string };

interface Harness extends WorkspaceCliContext {
  lines: string[];
  errors: string[];
  calls: { method: string; url: string; body: unknown; headers: Record<string, string> }[];
}

function harness(routes: Record<string, Route | Route[]>, opts: { config?: unknown; env?: Record<string, string> } = {}): Harness {
  const home = mkdtempSync(join(tmpdir(), 'buildd-ws-home-'));
  dirs.push(home);
  const config = opts.config === undefined ? { apiKey: KEY, builddServer: SERVER } : opts.config;
  if (config !== null) {
    mkdirSync(join(home, '.buildd'), { recursive: true });
    writeFileSync(join(home, '.buildd', 'config.json'), JSON.stringify(config));
  }
  const lines: string[] = [];
  const errors: string[] = [];
  const calls: Harness['calls'] = [];
  const seen: Record<string, number> = {};
  const fetchImpl = (async (input: string, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    calls.push({ method, url: url.toString(), body, headers });
    const k = `${method} ${url.pathname}`;
    const r = routes[k];
    if (!r) return new Response(JSON.stringify({ error: `no route ${k}` }), { status: 404 });
    const fn = Array.isArray(r) ? r[Math.min(seen[k] = (seen[k] ?? -1) + 1, r.length - 1)] : r;
    const out = fn(body, url);
    const payload = out.text ?? JSON.stringify(out.json ?? {});
    return new Response(payload, { status: out.status ?? 200 });
  }) as unknown as typeof fetch;
  return {
    home,
    env: opts.env ?? {},
    fetch: fetchImpl,
    log: (s) => lines.push(s),
    error: (s) => errors.push(s),
    sleep: async () => {},
    now: () => Date.parse('2026-12-12T12:00:00Z'),
    lines,
    errors,
    calls,
  };
}

const list: Route = () => ({ json: { workspaces: [WS_A, WS_B] } });

function health(jobs: Array<{ repo: string; status: string; error?: string | null; createdAt?: string }>, extra: Record<string, unknown> = {}) {
  return {
    health: {
      workspaceId: WS_A.id,
      corpora: [{ corpus: 'docs', currentChunks: 40 }, { corpus: 'code', currentChunks: 2 }],
      totalCurrentChunks: 42,
      hasCodeIndex: true,
      lastIngestByRepo: jobs.map(j => ({
        repo: j.repo, sha: null, status: j.status, scope: 'full', trigger: 'manual', prNumber: null,
        createdAt: j.createdAt ?? '2026-12-12T11:00:00Z', finishedAt: null, error: j.error ?? null,
      })),
      lastSuccessfulIngestAt: '2026-12-11T10:00:00Z',
      freshness: 'fresh',
      pendingEntityRefs: 0,
      staleAfterDays: 7,
      ...extra,
    },
    voyageBudget: null,
    ingest: { enabled: true, skippedJobs: 0 },
  };
}

describe('resolveWorkspace', () => {
  const all = [WS_A, WS_B, WS_B2] as WorkspaceSummary[];
  test('by id, name (any case) or repo', () => {
    expect(resolveWorkspace(all, WS_A.id)).toEqual({ ok: true, workspace: WS_A });
    expect(resolveWorkspace(all, 'ALPHA')).toEqual({ ok: true, workspace: WS_A });
    expect(resolveWorkspace(all, 'acme/alpha')).toEqual({ ok: true, workspace: WS_A });
    expect(resolveWorkspace(all, 'https://github.com/Acme/Alpha.git')).toEqual({ ok: true, workspace: WS_A });
  });
  test('an exact-case name wins over a case-insensitive one', () => {
    expect(resolveWorkspace(all, 'Beta')).toEqual({ ok: true, workspace: WS_B2 });
  });
  test('ambiguous names fail and list the candidates', () => {
    const r = resolveWorkspace(all, 'BETA');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.message).toContain('ambiguous');
      expect(r.message).toContain(WS_B.id);
      expect(r.message).toContain(WS_B2.id);
    }
  });
  test('nothing matches', () => {
    const r = resolveWorkspace(all, 'gamma');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain('No workspace matches "gamma"');
  });
});

describe('normalizeRepoRef', () => {
  test('owner/repo from the common forms', () => {
    expect(normalizeRepoRef('acme/alpha')).toBe('acme/alpha');
    expect(normalizeRepoRef('https://github.com/acme/alpha')).toBe('acme/alpha');
    expect(normalizeRepoRef('git@github.com:acme/alpha.git')).toBe('acme/alpha');
    expect(normalizeRepoRef('not a repo')).toBeNull();
  });
});

describe('formatHttpError', () => {
  test('status plus the server message', () => {
    expect(formatHttpError('PATCH', '/api/workspaces/x', 403, '{"error":"Requires workspace admin"}'))
      .toBe('PATCH /api/workspaces/x failed: 403 Forbidden: Requires workspace admin');
  });
  test('a non-JSON body is trimmed, never dumped whole', () => {
    const msg = formatHttpError('GET', '/api/workspaces', 502, '<html>' + 'x'.repeat(1000));
    expect(msg.startsWith('GET /api/workspaces failed: 502 Bad Gateway: <html>')).toBe(true);
    expect(msg.length).toBeLessThan(300);
  });
});

describe('buildd workspace', () => {
  test('--help and no subcommand print usage', async () => {
    const h = harness({});
    expect(await runWorkspaceCli(h, ['--help'])).toBe(0);
    expect(h.lines.join('\n')).toBe(WORKSPACE_USAGE);
    const h2 = harness({});
    expect(await runWorkspaceCli(h2, [])).toBe(64);
  });

  test('not signed in', async () => {
    const h = harness({}, { config: null });
    expect(await runWorkspaceCli(h, ['list'])).toBe(1);
    expect(h.errors.join('\n')).toContain('buildd login');
  });

  test('BUILDD_API_KEY and BUILDD_SERVER override the saved config', async () => {
    const h = harness({ 'GET /api/workspaces': list }, { env: { BUILDD_API_KEY: 'bld_env_key_xyz', BUILDD_SERVER: 'https://other.test' } });
    expect(await runWorkspaceCli(h, ['list'])).toBe(0);
    expect(h.calls[0].url).toBe('https://other.test/api/workspaces');
    expect(h.calls[0].headers.authorization).toBe('Bearer bld_env_key_xyz');
  });

  test('list: name, id, repo and flags; sends a real User-Agent; never prints the key', async () => {
    const h = harness({ 'GET /api/workspaces': list });
    expect(await runWorkspaceCli(h, ['list'])).toBe(0);
    const out = h.lines.join('\n');
    expect(out).toContain('alpha');
    expect(out).toContain(WS_A.id);
    expect(out).toContain('acme/alpha');
    expect(out).toMatch(/beta.*\(no repo\)/);
    expect(out).not.toContain(KEY);
    expect(h.calls[0].headers['user-agent']).toMatch(/^buildd-cli\//);
  });

  test('list --json', async () => {
    const h = harness({ 'GET /api/workspaces': list });
    expect(await runWorkspaceCli(h, ['list', '--json'])).toBe(0);
    const parsed = JSON.parse(h.lines.join('\n'));
    expect(parsed.workspaces[0]).toEqual({
      id: WS_A.id, name: 'alpha', repo: 'acme/alpha', githubLinked: true, knowledgeIngest: true, knowledgeCodeIngest: false,
    });
  });

  test('HTTP errors are readable', async () => {
    const h = harness({ 'GET /api/workspaces': () => ({ status: 401, json: { error: 'Unauthorized' } }) });
    expect(await runWorkspaceCli(h, ['list'])).toBe(1);
    expect(h.errors.join('\n')).toContain('GET /api/workspaces failed: 401 Unauthorized: Unauthorized');
  });

  test('status: chunks, code index and the last ingest per repo', async () => {
    const h = harness({
      'GET /api/workspaces': list,
      [`GET /api/workspaces/${WS_A.id}/knowledge-health`]: () => ({ json: health([{ repo: 'acme/alpha', status: 'error', error: 'clone failed' }]) }),
    });
    expect(await runWorkspaceCli(h, ['status', 'acme/alpha'])).toBe(0);
    const out = h.lines.join('\n');
    expect(out).toContain('Chunks:      42 (code 2, docs 40)');
    expect(out).toContain('Code index:  yes');
    expect(out).toMatch(/acme\/alpha\s+error/);
    expect(out).toContain('clone failed');
  });

  test('status --json carries the server health', async () => {
    const h = harness({
      'GET /api/workspaces': list,
      [`GET /api/workspaces/${WS_A.id}/knowledge-health`]: () => ({ json: health([]) }),
    });
    expect(await runWorkspaceCli(h, ['status', 'alpha', '--json'])).toBe(0);
    const parsed = JSON.parse(h.lines.join('\n'));
    expect(parsed.workspace.id).toBe(WS_A.id);
    expect(parsed.health.totalCurrentChunks).toBe(42);
  });

  test('status --wait polls until nothing is queued or running', async () => {
    const h = harness({
      'GET /api/workspaces': list,
      [`GET /api/workspaces/${WS_A.id}/knowledge-health`]: [
        () => ({ json: health([{ repo: 'acme/alpha', status: 'queued' }]) }),
        () => ({ json: health([{ repo: 'acme/alpha', status: 'running' }]) }),
        () => ({ json: health([{ repo: 'acme/alpha', status: 'done' }]) }),
      ],
    });
    expect(await runWorkspaceCli(h, ['status', 'alpha', '--wait'])).toBe(0);
    expect(h.calls.filter(c => c.url.endsWith('/knowledge-health'))).toHaveLength(3);
    expect(h.lines.join('\n')).toMatch(/acme\/alpha\s+done/);
  });

  test('status --wait exits 1 when the ingest ends in error', async () => {
    const h = harness({
      'GET /api/workspaces': list,
      [`GET /api/workspaces/${WS_A.id}/knowledge-health`]: [
        () => ({ json: health([{ repo: 'acme/alpha', status: 'running' }]) }),
        () => ({ json: health([{ repo: 'acme/alpha', status: 'error', error: 'boom' }]) }),
      ],
    });
    expect(await runWorkspaceCli(h, ['status', 'alpha', '--wait'])).toBe(1);
  });

  test('status --wait gives up after --timeout', async () => {
    let t = 0;
    const h = harness({
      'GET /api/workspaces': list,
      [`GET /api/workspaces/${WS_A.id}/knowledge-health`]: () => ({ json: health([{ repo: 'acme/alpha', status: 'running' }]) }),
    });
    h.now = () => (t += 30_000);
    expect(await runWorkspaceCli(h, ['status', 'alpha', '--wait', '--timeout', '1m'])).toBe(1);
    expect(h.errors.join('\n')).toContain('Timed out');
  });

  test('an ambiguous workspace fails before any write', async () => {
    const h = harness({ 'GET /api/workspaces': () => ({ json: { workspaces: [WS_B, { ...WS_B2, name: 'beta' }] } }) });
    expect(await runWorkspaceCli(h, ['link', 'beta', 'acme/beta'])).toBe(1);
    expect(h.errors.join('\n')).toContain('ambiguous');
    expect(h.calls.every(c => c.method === 'GET')).toBe(true);
  });

  test('link: PATCH repo, then report whether GitHub linked it', async () => {
    const h = harness({
      'GET /api/workspaces': [list, () => ({ json: { workspaces: [WS_A, { ...WS_B, repo: 'acme/beta', githubRepoId: 'gh2' }] } })],
      [`PATCH /api/workspaces/${WS_B.id}`]: () => ({ json: { success: true } }),
    });
    expect(await runWorkspaceCli(h, ['link', 'beta', 'https://github.com/acme/beta'])).toBe(0);
    const patch = h.calls.find(c => c.method === 'PATCH')!;
    expect(patch.body).toEqual({ repo: 'acme/beta' });
    expect(patch.headers['content-type']).toBe('application/json');
    expect(h.lines.join('\n')).toContain('Linked beta to acme/beta');
  });

  test('link warns when the GitHub App cannot see the repo', async () => {
    const h = harness({
      'GET /api/workspaces': [list, () => ({ json: { workspaces: [WS_A, { ...WS_B, repo: 'acme/beta', githubRepoId: null }] } })],
      [`PATCH /api/workspaces/${WS_B.id}`]: () => ({ json: { success: true } }),
    });
    expect(await runWorkspaceCli(h, ['link', 'beta', 'acme/beta'])).toBe(0);
    expect(h.errors.join('\n')).toContain('GitHub App');
  });

  test('link refuses a value that is not owner/repo', async () => {
    const h = harness({ 'GET /api/workspaces': list });
    expect(await runWorkspaceCli(h, ['link', 'beta', 'nope'])).toBe(64);
    expect(h.calls).toHaveLength(0);
  });

  test('index with no flags queues a full ingest', async () => {
    const h = harness({
      'GET /api/workspaces': list,
      'POST /api/knowledge/ingest-jobs': () => ({ status: 201, json: { job: { id: 'job1', status: 'queued', repo: 'acme/alpha' } } }),
    });
    expect(await runWorkspaceCli(h, ['index', 'alpha'])).toBe(0);
    expect(h.calls.find(c => c.method === 'POST')!.body).toEqual({ workspaceId: WS_A.id });
    expect(h.lines.join('\n')).toContain('Queued a full ingest of acme/alpha');
  });

  test('index: already queued is success; stalled, disabled and no repo are not', async () => {
    const already = harness({
      'GET /api/workspaces': list,
      'POST /api/knowledge/ingest-jobs': () => ({ json: { job: null, reason: 'already_queued', activeJob: { status: 'running' } } }),
    });
    expect(await runWorkspaceCli(already, ['index', 'alpha'])).toBe(0);
    expect(already.lines.join('\n')).toContain('already');

    for (const [status, json, needle] of [
      [409, { job: null, reason: 'stalled' }, 'stalled'],
      [409, { error: 'ingest_disabled', job: null, reason: 'ingest_disabled' }, 'buildd workspace index'],
      [422, { job: null, reason: 'no_github_repo' }, 'buildd workspace link'],
    ] as const) {
      const h = harness({ 'GET /api/workspaces': list, 'POST /api/knowledge/ingest-jobs': () => ({ status, json }) });
      expect(await runWorkspaceCli(h, ['index', 'alpha'])).toBe(1);
      expect(h.errors.join('\n')).toContain(needle);
    }
  });

  test('index --code turns on code ingest; the server queues the ingest when a switch flips on', async () => {
    const h = harness({
      'GET /api/workspaces': list,
      [`PATCH /api/workspaces/${WS_A.id}`]: () => ({ json: { success: true } }),
    });
    expect(await runWorkspaceCli(h, ['index', 'alpha', '--code'])).toBe(0);
    expect(h.calls.find(c => c.method === 'PATCH')!.body).toEqual({ knowledgeIngest: true, knowledgeCodeIngest: true });
    expect(h.calls.some(c => c.method === 'POST')).toBe(false);
  });

  test('index --docs on an already-on workspace queues the ingest itself', async () => {
    const h = harness({
      'GET /api/workspaces': list,
      [`PATCH /api/workspaces/${WS_A.id}`]: () => ({ json: { success: true } }),
      'POST /api/knowledge/ingest-jobs': () => ({ status: 201, json: { job: { id: 'j', status: 'queued', repo: 'acme/alpha' } } }),
    });
    expect(await runWorkspaceCli(h, ['index', 'alpha', '--docs'])).toBe(0);
    expect(h.calls.find(c => c.method === 'PATCH')!.body).toEqual({ knowledgeIngest: true, knowledgeCodeIngest: false });
    expect(h.calls.some(c => c.method === 'POST')).toBe(true);
  });

  test('index --off and --code --off', async () => {
    const off = harness({ 'GET /api/workspaces': list, [`PATCH /api/workspaces/${WS_A.id}`]: () => ({ json: { success: true } }) });
    expect(await runWorkspaceCli(off, ['index', 'alpha', '--off'])).toBe(0);
    expect(off.calls.find(c => c.method === 'PATCH')!.body).toEqual({ knowledgeIngest: false });

    const codeOff = harness({ 'GET /api/workspaces': list, [`PATCH /api/workspaces/${WS_A.id}`]: () => ({ json: { success: true } }) });
    expect(await runWorkspaceCli(codeOff, ['index', 'alpha', '--code', '--off'])).toBe(0);
    expect(codeOff.calls.find(c => c.method === 'PATCH')!.body).toEqual({ knowledgeCodeIngest: false });

    const docsOff = harness({ 'GET /api/workspaces': list });
    expect(await runWorkspaceCli(docsOff, ['index', 'alpha', '--docs', '--off'])).toBe(64);
  });

  test('unknown flags and subcommands are usage errors', async () => {
    const h = harness({});
    expect(await runWorkspaceCli(h, ['list', '--bogus'])).toBe(64);
    expect(await runWorkspaceCli(h, ['frobnicate'])).toBe(64);
  });
});

describe('the launchers hand `buildd workspace` to workspace-cli.ts', () => {
  const { readFileSync } = require('fs') as typeof import('fs');
  test('install.sh (before the client-only guard, so a --client install has it)', () => {
    const sh = readFileSync(join(import.meta.dir, '../../install.sh'), 'utf8');
    const at = sh.indexOf('  workspace|workspaces)');
    expect(at).toBeGreaterThan(0);
    expect(sh.slice(at, at + 400)).toContain('apps/runner/src/workspace-cli.ts" "$@"');
    expect(at).toBeLessThan(sh.indexOf('[ "$CLIENT_ONLY" = "1" ] && client_only_runner\n\n# Run with restart loop'));
  });
  test('install.ps1', () => {
    const ps1 = readFileSync(join(import.meta.dir, '../../install.ps1'), 'utf8');
    expect(ps1).toMatch(/if \/i "%SUBCMD%"=="workspace" \(\n\s+bun [^\n]*\\src\\workspace-cli\.ts" !REST!/);
  });
});
