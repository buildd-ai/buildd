#!/usr/bin/env bun
/**
 * `buildd workspace list|status|link|index`: add a repo to buildd and get it
 * indexed from the command line. Before this an agent had to call the HTTP API
 * by hand for every step (list workspaces, link a repo, turn on the knowledge
 * switches, queue an ingest, poll its status).
 *
 * Routes (read them before changing a shape here):
 *   GET   /api/workspaces                          → { workspaces: [...] }
 *   GET   /api/workspaces/[id]/knowledge-health    → { health, voyageBudget, ingest }
 *   PATCH /api/workspaces/[id]                     { repo } | { knowledgeIngest, knowledgeCodeIngest }
 *         A repo change, or a switch coming back on, queues a full ingest server-side.
 *   POST  /api/knowledge/ingest-jobs               { workspaceId } → 201 job | 200 already_queued
 *         | 409 stalled | 409 ingest_disabled | 422 no_github_repo
 *
 * The key and server are the runner's own (login-workspaces.ts currentKey:
 * BUILDD_API_KEY over the saved key; BUILDD_SERVER over the saved server).
 *
 * Runtime built-ins only, like launcher-commands.ts: install.sh --client
 * checks this file out without `bun install`.
 */

import { existsSync, readFileSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';
import { currentKey, type CurrentKey } from './login-workspaces';

/** sysexits EX_USAGE, as cli-args.ts uses. */
const EXIT_USAGE = 64;

export const WORKSPACE_USAGE = [
  'Usage: buildd workspace <command> [options]',
  '',
  'Commands:',
  '  list                              Workspaces this key reaches: name, id, repo, knowledge switches',
  '  status <workspace> [--wait]       Indexed chunks, whether code is indexed, and the last ingest per repo.',
  '                                    --wait polls until no ingest is queued or running',
  '  link <workspace> <owner/repo>     Link a GitHub repo; the server queues a full ingest',
  '  index <workspace>                 Queue a full ingest now',
  '  index <workspace> --code          Turn on knowledge ingest including code',
  '  index <workspace> --docs          Turn on knowledge ingest for docs and PRs only (no code)',
  '  index <workspace> --off           Turn knowledge ingest off (deletes nothing)',
  '  index <workspace> --code --off    Turn off the code corpus only',
  '',
  '<workspace> is a workspace id, its name, or its repo (owner/repo).',
  '',
  'Options:',
  '  --json                Machine-readable output',
  '  --wait                (status, link, index) wait for the ingest to finish',
  '  --interval <time>     Poll interval for --wait (default 10s)',
  '  --timeout <time>      Give up waiting after this long (default 30m); exits 1',
  '  -h, --help            Show this help',
  '',
  'Uses the key from ~/.buildd/config.json (buildd login), or BUILDD_API_KEY and BUILDD_SERVER.',
].join('\n');

export interface WorkspaceCliContext {
  home: string;
  env: Record<string, string | undefined>;
  fetch: typeof fetch;
  log: (line: string) => void;
  error: (line: string) => void;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  repo: string | null;
  githubRepoId?: string | null;
  knowledgeIngest?: boolean | null;
  knowledgeCodeIngest?: boolean | null;
}

interface IngestJob {
  repo: string;
  status: 'queued' | 'running' | 'done' | 'error' | string;
  scope?: string;
  trigger?: string;
  createdAt?: string | null;
  finishedAt?: string | null;
  error?: string | null;
}

interface HealthResponse {
  health?: {
    corpora?: { corpus: string; currentChunks: number }[];
    totalCurrentChunks?: number;
    hasCodeIndex?: boolean;
    lastIngestByRepo?: IngestJob[];
    lastSuccessfulIngestAt?: string | null;
    freshness?: string;
  };
  ingest?: { enabled: boolean; skippedJobs: number } | null;
  voyageBudget?: unknown;
}

// ── Pure helpers ────────────────────────────────────────────────────────────

/** `owner/repo` from `owner/repo`, a GitHub URL or an SSH remote; null otherwise. */
export function normalizeRepoRef(value: string): string | null {
  const v = value.trim().replace(/\.git$/i, '').replace(/\/+$/, '');
  const m = v.match(/^(?:https?:\/\/[^/]+\/|git@[^:]+:|ssh:\/\/git@[^/]+\/)?([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  return m ? `${m[1]}/${m[2]}` : null;
}

export type Resolution = { ok: true; workspace: WorkspaceSummary } | { ok: false; message: string };

/**
 * Find one workspace by id, name or repo. An exact id wins, then an
 * exact-case name, then a case-insensitive name, then the repo. More than one
 * match at the deciding step is an error that names every candidate.
 */
export function resolveWorkspace(all: WorkspaceSummary[], query: string): Resolution {
  const q = query.trim();
  const lower = q.toLowerCase();
  const repo = normalizeRepoRef(q)?.toLowerCase() ?? null;
  const steps: WorkspaceSummary[][] = [
    all.filter(w => w.id === q),
    all.filter(w => w.name === q),
    all.filter(w => w.name.toLowerCase() === lower),
    repo ? all.filter(w => w.repo && normalizeRepoRef(w.repo)?.toLowerCase() === repo) : [],
  ];
  for (const matches of steps) {
    if (matches.length === 1) return { ok: true, workspace: matches[0] };
    if (matches.length > 1) {
      return {
        ok: false,
        message: `"${q}" is ambiguous: it matches ${matches.length} workspaces. Use the id:\n`
          + matches.map(w => `  ${w.id}  ${w.name}  ${w.repo ?? '(no repo)'}`).join('\n'),
      };
    }
  }
  return { ok: false, message: `No workspace matches "${q}". Run buildd workspace list to see the ones this key reaches.` };
}

/** `PATCH /api/x failed: 403 Forbidden: <server message>`. */
export function formatHttpError(method: string, path: string, status: number, body: string): string {
  let message = '';
  try {
    const j = JSON.parse(body) as Record<string, unknown>;
    const parts = [j.error, j.message, j.reason].filter((x): x is string => typeof x === 'string' && x.length > 0);
    message = [...new Set(parts)].join(' — ');
  } catch { /* not JSON */ }
  if (!message) message = body.replace(/\s+/g, ' ').trim().slice(0, 200);
  const text = STATUS_TEXT[status];
  return `${method} ${path} failed: ${status}${text ? ' ' + text : ''}${message ? ': ' + message : ''}`;
}

const STATUS_TEXT: Record<number, string> = {
  400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 409: 'Conflict',
  422: 'Unprocessable Entity', 429: 'Too Many Requests', 500: 'Internal Server Error',
  502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout',
};

/** `10s`, `5m`, `2h` or bare seconds → ms; null when unreadable. */
export function parseDuration(v: string): number | null {
  const m = v.trim().match(/^(\d+(?:\.\d+)?)(ms|s|m|h)?$/);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2] ?? 's';
  return Math.round(n * (unit === 'ms' ? 1 : unit === 's' ? 1000 : unit === 'm' ? 60_000 : 3_600_000));
}

const ACTIVE = new Set(['queued', 'running']);

function summarize(w: WorkspaceSummary) {
  return {
    id: w.id,
    name: w.name,
    repo: w.repo ?? null,
    githubLinked: !!w.githubRepoId,
    knowledgeIngest: w.knowledgeIngest !== false,
    knowledgeCodeIngest: w.knowledgeCodeIngest !== false,
  };
}

// ── HTTP ────────────────────────────────────────────────────────────────────

class HttpError extends Error {
  constructor(message: string, readonly status: number, readonly body: Record<string, unknown> | null) {
    super(message);
  }
}

function userAgent(): string {
  const bun = typeof Bun !== 'undefined' ? `bun/${Bun.version}` : `node/${process.versions.node}`;
  return `buildd-cli/1 (workspace; ${process.platform}; ${bun})`;
}

class Api {
  constructor(private key: CurrentKey, private fetchImpl: typeof fetch) {}

  /** JSON body on 2xx; with `accept`, those non-2xx statuses return their body too. */
  async call<T>(method: string, path: string, body?: unknown, accept: number[] = []): Promise<{ status: number; json: T }> {
    const url = this.key.server.replace(/\/+$/, '') + path;
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method,
        headers: {
          Authorization: `Bearer ${this.key.apiKey}`,
          'User-Agent': userAgent(),
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(30_000),
      });
    } catch (err) {
      throw new HttpError(`${method} ${path} failed: could not reach ${this.key.server}: ${err instanceof Error ? err.message : String(err)}`, 0, null);
    }
    const text = await res.text();
    let json: unknown = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* handled below */ }
    if (!res.ok && !accept.includes(res.status)) {
      let msg = formatHttpError(method, path, res.status, text);
      if (res.status === 401) {
        msg += `\n${this.key.source === 'env' ? 'BUILDD_API_KEY' : 'The saved key'} was refused by ${this.key.server}. Run buildd login to sign in again.`;
      }
      throw new HttpError(msg, res.status, json as Record<string, unknown> | null);
    }
    if (json === null && text) throw new HttpError(`${method} ${path}: the server answered ${res.status} with a body that is not JSON`, res.status, null);
    return { status: res.status, json: json as T };
  }

  async listWorkspaces(): Promise<WorkspaceSummary[]> {
    const { json } = await this.call<{ workspaces?: WorkspaceSummary[] }>('GET', '/api/workspaces');
    return Array.isArray(json?.workspaces) ? json.workspaces : [];
  }

  health(id: string) {
    return this.call<HealthResponse>('GET', `/api/workspaces/${encodeURIComponent(id)}/knowledge-health`).then(r => r.json);
  }

  patch(id: string, body: Record<string, unknown>) {
    return this.call<{ success?: boolean }>('PATCH', `/api/workspaces/${encodeURIComponent(id)}`, body);
  }

  enqueue(workspaceId: string) {
    return this.call<{ job?: { id?: string; repo?: string; status?: string } | null; reason?: string; error?: string; activeJob?: IngestJob | null }>(
      'POST', '/api/knowledge/ingest-jobs', { workspaceId }, [409, 422],
    );
  }
}

// ── Argument parsing ────────────────────────────────────────────────────────

interface Parsed {
  positional: string[];
  json: boolean;
  wait: boolean;
  code: boolean;
  docs: boolean;
  off: boolean;
  help: boolean;
  intervalMs: number;
  timeoutMs: number;
}

function parseArgs(argv: string[]): Parsed | string {
  const p: Parsed = { positional: [], json: false, wait: false, code: false, docs: false, off: false, help: false, intervalMs: 10_000, timeoutMs: 30 * 60_000 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const [flag, inline] = a.startsWith('--') && a.includes('=') ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a, undefined];
    switch (flag) {
      case '--json': p.json = true; break;
      case '--wait': p.wait = true; break;
      case '--code': p.code = true; break;
      case '--docs': p.docs = true; break;
      case '--off': p.off = true; break;
      case '-h': case '--help': p.help = true; break;
      case '--interval': case '--timeout': {
        const v = inline ?? argv[++i];
        const ms = v === undefined ? null : parseDuration(v);
        if (ms === null || ms <= 0) return `${flag} needs a time such as 10s, 5m or 1h`;
        if (flag === '--interval') p.intervalMs = ms; else p.timeoutMs = ms;
        break;
      }
      default:
        if (a.startsWith('-')) return `Unknown option: ${a}`;
        p.positional.push(a);
    }
  }
  return p;
}

// ── Commands ────────────────────────────────────────────────────────────────

function readConfig(home: string): Record<string, unknown> {
  const file = join(home, '.buildd', 'config.json');
  if (!existsSync(file)) return {};
  try { return JSON.parse(readFileSync(file, 'utf-8')); } catch { return {}; }
}

function printJson(ctx: WorkspaceCliContext, value: unknown) {
  ctx.log(JSON.stringify(value, null, 2));
}

function printStatus(ctx: WorkspaceCliContext, ws: WorkspaceSummary, h: HealthResponse) {
  const health = h.health ?? {};
  const corpora = [...(health.corpora ?? [])].sort((a, b) => a.corpus.localeCompare(b.corpus));
  const s = summarize(ws);
  ctx.log(`Workspace:   ${ws.name} (${ws.id})`);
  ctx.log(`Repo:        ${ws.repo ?? '(none)'}${ws.repo && !ws.githubRepoId ? '  [not linked to the GitHub App]' : ''}`);
  ctx.log(`Ingest:      ${s.knowledgeIngest ? 'on' : 'off'}, code ${s.knowledgeCodeIngest ? 'on' : 'off'}${h.ingest?.skippedJobs ? ` (${h.ingest.skippedJobs} jobs skipped while off)` : ''}`);
  ctx.log(`Chunks:      ${health.totalCurrentChunks ?? 0}${corpora.length ? ` (${corpora.map(c => `${c.corpus} ${c.currentChunks}`).join(', ')})` : ''}`);
  ctx.log(`Code index:  ${health.hasCodeIndex ? 'yes' : 'no'}${health.freshness ? ` (${health.freshness})` : ''}`);
  ctx.log(`Last done:   ${health.lastSuccessfulIngestAt ?? 'never'}`);
  const jobs = health.lastIngestByRepo ?? [];
  if (!jobs.length) {
    ctx.log('Last ingest: none');
    return;
  }
  ctx.log('Last ingest per repo:');
  const width = Math.max(...jobs.map(j => j.repo.length));
  for (const j of jobs) {
    const when = j.finishedAt ?? j.createdAt ?? '';
    ctx.log(`  ${j.repo.padEnd(width)}  ${j.status.padEnd(7)}  ${[j.scope, j.trigger].filter(Boolean).join('/')}  ${when}`.trimEnd());
    if (j.error) ctx.log(`    error: ${j.error}`);
  }
}

const activeJobs = (h: HealthResponse) => (h.health?.lastIngestByRepo ?? []).filter(j => ACTIVE.has(j.status));

/**
 * Poll knowledge-health until no ingest is queued or running. `expectJob`
 * (after link/index) also waits, for a few polls, for a job created since
 * `since` to appear, since the server queues a repo-link ingest asynchronously.
 */
async function waitForIngest(
  ctx: WorkspaceCliContext, api: Api, ws: WorkspaceSummary, p: Parsed, opts: { since?: number } = {},
): Promise<{ health: HealthResponse; timedOut: boolean }> {
  const now = ctx.now ?? Date.now;
  const sleep = ctx.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)));
  const deadline = now() + p.timeoutMs;
  let graceLeft = opts.since !== undefined ? 3 : 0;
  let lastLine = '';
  for (;;) {
    const h = await api.health(ws.id);
    const active = activeJobs(h);
    const fresh = opts.since !== undefined
      && (h.health?.lastIngestByRepo ?? []).some(j => j.createdAt && Date.parse(j.createdAt) >= opts.since! - 5_000);
    if (!active.length && (fresh || graceLeft-- <= 0)) return { health: h, timedOut: false };
    if (!p.json) {
      const line = active.length ? `Waiting: ${active.map(j => `${j.repo} ${j.status}`).join(', ')}` : 'Waiting for the ingest to be queued…';
      if (line !== lastLine) ctx.error(line);
      lastLine = line;
    }
    if (now() >= deadline) return { health: h, timedOut: true };
    await sleep(p.intervalMs);
  }
}

async function finishWithStatus(
  ctx: WorkspaceCliContext, api: Api, ws: WorkspaceSummary, p: Parsed, since?: number, extra: Record<string, unknown> = {},
): Promise<number> {
  const { health, timedOut } = await waitForIngest(ctx, api, ws, p, { since });
  const errored = (health.health?.lastIngestByRepo ?? []).filter(j => j.status === 'error');
  if (p.json) printJson(ctx, { ...extra, workspace: summarize(ws), ...health, timedOut });
  else printStatus(ctx, ws, health);
  if (timedOut) {
    ctx.error(`Timed out after ${Math.round(p.timeoutMs / 1000)}s with an ingest still queued or running.`);
    return 1;
  }
  return errored.length ? 1 : 0;
}

export async function runWorkspaceCli(ctx: WorkspaceCliContext, argv: string[]): Promise<number> {
  const parsed = parseArgs(argv);
  if (typeof parsed === 'string') {
    ctx.error(parsed);
    ctx.error('Run buildd workspace --help for usage.');
    return EXIT_USAGE;
  }
  const p = parsed;
  const [cmd, ...rest] = p.positional;
  if (p.help || cmd === 'help') {
    ctx.log(WORKSPACE_USAGE);
    return 0;
  }
  if (!cmd) {
    ctx.error(WORKSPACE_USAGE);
    return EXIT_USAGE;
  }

  const arity: Record<string, number> = { list: 0, status: 1, link: 2, index: 1 };
  if (!(cmd in arity)) {
    ctx.error(`Unknown command: buildd workspace ${cmd}. Run buildd workspace --help for usage.`);
    return EXIT_USAGE;
  }
  if (rest.length !== arity[cmd]) {
    ctx.error(`buildd workspace ${cmd} takes ${arity[cmd] === 0 ? 'no arguments' : arity[cmd] === 1 ? 'a workspace' : 'a workspace and an owner/repo'}. Run buildd workspace --help for usage.`);
    return EXIT_USAGE;
  }
  if ((p.code || p.docs || p.off) && cmd !== 'index') {
    ctx.error('--code, --docs and --off belong to buildd workspace index.');
    return EXIT_USAGE;
  }
  if (p.wait && cmd === 'list') {
    ctx.error('--wait belongs to status, link and index.');
    return EXIT_USAGE;
  }
  if (cmd === 'index' && p.off && p.docs) {
    ctx.error('Docs follow the main knowledge switch: use --off to turn all ingest off, or --code --off for code only.');
    return EXIT_USAGE;
  }
  if (cmd === 'index' && p.off && p.wait) {
    ctx.error('--wait has nothing to wait for with --off.');
    return EXIT_USAGE;
  }
  const repoArg = cmd === 'link' ? normalizeRepoRef(rest[1]) : null;
  if (cmd === 'link' && !repoArg) {
    ctx.error(`"${rest[1]}" is not a GitHub repo. Give it as owner/repo or a github.com URL.`);
    return EXIT_USAGE;
  }

  const key = currentKey(readConfig(ctx.home), ctx.env);
  if (!key) {
    ctx.error('Not signed in. Run buildd login (or set BUILDD_API_KEY).');
    return 1;
  }
  const api = new Api(key, ctx.fetch);

  try {
    const all = await api.listWorkspaces();
    if (cmd === 'list') {
      const rows = all.map(summarize);
      if (p.json) { printJson(ctx, { workspaces: rows }); return 0; }
      if (!rows.length) { ctx.log('No workspaces reachable with this key.'); return 0; }
      const nameW = Math.max(4, ...rows.map(r => r.name.length));
      const repoW = Math.max(4, ...rows.map(r => (r.repo ?? '(no repo)').length));
      ctx.log(`${'NAME'.padEnd(nameW)}  ${'ID'.padEnd(36)}  ${'REPO'.padEnd(repoW)}  INGEST  CODE`);
      for (const r of rows) {
        const repo = (r.repo ?? '(no repo)') + (r.repo && !r.githubLinked ? '*' : '');
        ctx.log(`${r.name.padEnd(nameW)}  ${r.id.padEnd(36)}  ${repo.padEnd(repoW)}  ${(r.knowledgeIngest ? 'on' : 'off').padEnd(6)}  ${r.knowledgeCodeIngest ? 'on' : 'off'}`);
      }
      if (rows.some(r => r.repo && !r.githubLinked)) ctx.log('* repo not linked to the GitHub App: it cannot be ingested until the App can see it');
      return 0;
    }

    const resolved = resolveWorkspace(all, rest[0]);
    if (!resolved.ok) { ctx.error(resolved.message); return 1; }
    const ws = resolved.workspace;

    if (cmd === 'status') {
      if (p.wait) return await finishWithStatus(ctx, api, ws, p);
      const health = await api.health(ws.id);
      if (p.json) printJson(ctx, { workspace: summarize(ws), ...health });
      else printStatus(ctx, ws, health);
      return 0;
    }

    const since = (ctx.now ?? Date.now)();

    if (cmd === 'link') {
      await api.patch(ws.id, { repo: repoArg });
      const after = (await api.listWorkspaces()).find(w => w.id === ws.id) ?? { ...ws, repo: repoArg };
      const linked = !!after.githubRepoId;
      const willIngest = linked && after.knowledgeIngest !== false;
      if (!linked) {
        ctx.error(`The buildd GitHub App cannot see ${repoArg} yet, so nothing will be ingested. Install the App on that repo, then run buildd workspace link again.`);
      } else if (!willIngest) {
        ctx.error(`Knowledge ingest is off for ${ws.name}; nothing was queued. Turn it on with buildd workspace index ${ws.name} --code (or --docs).`);
      }
      if (p.wait && willIngest) return await finishWithStatus(ctx, api, after, p, since, { linked: true });
      if (p.json) printJson(ctx, { workspace: summarize(after), linked, ingestQueued: willIngest });
      else ctx.log(`Linked ${ws.name} to ${repoArg}.${willIngest ? ' The server queued a full ingest; follow it with buildd workspace status ' + ws.name + ' --wait' : ''}`);
      return 0;
    }

    // index
    const prevIngest = ws.knowledgeIngest !== false;
    const prevCode = ws.knowledgeCodeIngest !== false;
    let patch: Record<string, boolean> | null = null;
    if (p.off) patch = p.code ? { knowledgeCodeIngest: false } : { knowledgeIngest: false };
    else if (p.code || p.docs) patch = { knowledgeIngest: true, knowledgeCodeIngest: p.code };

    if (patch) {
      await api.patch(ws.id, patch);
      if (p.off) {
        const what = p.code ? 'Code ingest' : 'Knowledge ingest';
        if (p.json) printJson(ctx, { workspace: { ...summarize(ws), ...patch }, changed: patch });
        else ctx.log(`${what} is off for ${ws.name}. Nothing indexed was deleted.`);
        return 0;
      }
      // The server queues a full ingest itself when a switch flips from off to on.
      const flippedOn = (!prevIngest && patch.knowledgeIngest) || (!prevCode && patch.knowledgeCodeIngest);
      if (flippedOn) {
        if (!p.json) ctx.log(`Turned on ${p.code ? 'code and docs' : 'docs'} ingest for ${ws.name}; the server queued a full ingest.`);
        if (p.wait) return await finishWithStatus(ctx, api, ws, p, since, { changed: patch });
        if (p.json) printJson(ctx, { workspace: { ...summarize(ws), ...patch }, changed: patch, ingestQueued: true });
        return 0;
      }
      if (!p.json) ctx.log(`${p.code ? 'Code and docs' : 'Docs'} ingest is on for ${ws.name}.`);
    }

    const { status, json } = await api.enqueue(ws.id);
    if (status === 422 || json?.reason === 'no_github_repo') {
      ctx.error(`${ws.name} has no GitHub repo the App can see. Link one first: buildd workspace link ${ws.name} <owner/repo>`);
      return 1;
    }
    if (json?.reason === 'ingest_disabled' || json?.error === 'ingest_disabled') {
      ctx.error(`Knowledge ingest is off for ${ws.name}. Turn it on with buildd workspace index ${ws.name} --code (or --docs).`);
      return 1;
    }
    if (json?.reason === 'stalled') {
      ctx.error(`An ingest for ${ws.name} holds the queue but is stalled (${json.activeJob?.status ?? 'unknown'}). Nothing new was queued.`);
      if (p.json) printJson(ctx, { workspace: summarize(ws), ...json });
      return 1;
    }
    if (status === 409) {
      ctx.error(formatHttpError('POST', '/api/knowledge/ingest-jobs', status, JSON.stringify(json)));
      return 1;
    }
    const queued = status === 201;
    if (p.wait) return await finishWithStatus(ctx, api, ws, p, queued ? since : undefined, { enqueue: json });
    if (p.json) printJson(ctx, { workspace: summarize(ws), ...(patch ? { changed: patch } : {}), ...json });
    else if (queued) ctx.log(`Queued a full ingest of ${json?.job?.repo ?? ws.repo} (job ${json?.job?.id ?? '?'}). Follow it with buildd workspace status ${ws.name} --wait`);
    else ctx.log(`An ingest of ${ws.name} is already ${json?.activeJob?.status ?? 'queued'}; nothing new was queued.`);
    return 0;
  } catch (err) {
    ctx.error(err instanceof Error ? err.message : String(err));
    return 1;
  }
}

if (import.meta.main) {
  const code = await runWorkspaceCli({
    home: homedir(),
    env: process.env,
    fetch,
    log: (line) => console.log(line),
    error: (line) => console.error(line),
  }, Bun.argv.slice(2));
  process.exit(code);
}
