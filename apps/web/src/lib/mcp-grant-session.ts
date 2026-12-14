/**
 * Shared pieces of the account-level MCP transport (/api/mcp on a grant
 * token) and of the deprecated per-workspace endpoint
 * (/api/mcp-oauth/[workspace]). Route files may export only handlers, so
 * what both routes and their tests read lives here.
 */
import type { ToolResult, WorkspaceListing } from '@buildd/core/mcp-tools';
import { eq } from 'drizzle-orm';
import { db } from '@buildd/core/db';
import { missions, tasks, workers, workspaces } from '@buildd/core/db/schema';
import { sqlWhere } from '@buildd/core/db/relational-sql';
import { getIssuer } from './oauth/config';
import { resolveGrantWorkspaceRef, type GrantWorkspaceChoice, type GrantWorkspaceResolution } from './mcp-grants';
import { isUuid } from './uuid';
import { normalizeRepoRef } from './repo-scope';

/** How many choices a workspace refusal lists before pointing at list_workspaces. */
export const GRANT_CHOICES_SHOWN = 20;

export function toListing(c: GrantWorkspaceChoice): WorkspaceListing {
  return { workspaceId: c.workspaceId, name: c.name, repo: c.repo, teamId: c.teamId, teamName: c.teamName, level: c.level, access: c.access };
}

/** Tools whose arguments are flat (no {action, params} wrapper). */
const FLAT_ARG_TOOLS = new Set(['recall', 'learn', 'check_path_claim']);

/** The tool call a refusal answers, so it can show that tool's own shape. */
export interface RefusedCall {
  tool?: unknown;
  args?: Record<string, unknown>;
}

/**
 * The shortest reference that names exactly this workspace among `all`: its
 * name when no other choice shares it, else owner/repo, else the UUID. Every
 * form resolveGrantWorkspaceRef accepts; a name is what an agent can read
 * back and type.
 */
export function workspaceRefFor(c: GrantWorkspaceChoice, all: GrantWorkspaceChoice[]): string {
  const name = c.name.toLowerCase();
  const sharesName = all.some((o) => o.workspaceId !== c.workspaceId
    && (o.name.toLowerCase() === name || (o.repo != null && o.repo.split('/')[1] === name)));
  if (!sharesName) return c.name;
  if (c.repo && all.filter((o) => o.repo === c.repo).length === 1) return c.repo;
  return c.workspaceId;
}

/** Lowercase, with spaces, underscores and dots read as hyphens. */
function slug(s: string): string {
  return s.trim().toLowerCase().replace(/[\s_.]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
}

function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

/** Every string value in the call's arguments (flat and in params), one level deep. */
function callStrings(args: Record<string, unknown> | undefined): string[] {
  if (!args) return [];
  const out: string[] = [];
  const take = (o: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(o)) if (k !== 'action' && typeof v === 'string' && v.trim()) out.push(v);
  };
  take(args);
  const p = args.params;
  if (p && typeof p === 'object' && !Array.isArray(p)) take(p as Record<string, unknown>);
  return out;
}

/**
 * The granted workspaces a call's own words probably meant: a string argument
 * that is a workspace's name or repo name up to spacing and case ('audio
 * inbox' → audio-inbox), within two edits of one, or that mentions one as a
 * whole word. Only granted names are ever returned, never the caller's text.
 */
export function suggestWorkspaces(args: Record<string, unknown> | undefined, choices: GrantWorkspaceChoice[]): GrantWorkspaceChoice[] {
  const strings = callStrings(args).map(slug).filter(Boolean);
  if (strings.length === 0) return [];
  const exact: GrantWorkspaceChoice[] = [];
  const near: GrantWorkspaceChoice[] = [];
  for (const c of choices) {
    const names = [...new Set([slug(c.name), ...(c.repo ? [slug(c.repo.split('/')[1]), c.repo] : [])])].filter((n) => n.length >= 3);
    if (strings.some((s) => names.includes(s))) exact.push(c);
    else if (strings.some((s) => names.some((n) => (s.length <= 40 && n.length >= 5 && editDistance(s, n) <= 2)
      || (`-${s}-`.includes(`-${n}-`))))) near.push(c);
  }
  return (exact.length ? exact : near).slice(0, 3);
}

function exampleCall(tool: string, ref: string, args: Record<string, unknown> | undefined, echoQuery: boolean): string {
  if (FLAT_ARG_TOOLS.has(tool)) {
    const shown: Record<string, unknown> = {};
    if (tool === 'recall') shown.query = echoQuery && typeof args?.query === 'string' && args.query.length <= 80 ? args.query : '<what you are looking up>';
    if (tool === 'learn') { shown.type = 'gotcha'; shown.title = '<title>'; shown.content = '<lesson>'; }
    shown.workspaceId = ref;
    return `${tool} ${JSON.stringify(shown)}`;
  }
  // Only the action and the workspace: the call's other params are its own
  // and are not repeated back.
  const action = typeof args?.action === 'string' && /^[a-z_]{1,40}$/.test(args.action) ? args.action : '<action>';
  return `${tool} ${JSON.stringify({ action, params: { workspaceId: ref, '…': 'your other params' } })}`;
}

/**
 * The structured refusal for a call whose workspace cannot be resolved among
 * the grant. Lists granted workspaces only, and never echoes the reference:
 * a workspace the grant does not cover reads exactly like one that does not
 * exist.
 *
 * Given the refused call, it says where workspaceId goes for that tool (flat
 * on recall / learn, inside params on group tools) with a ready-to-copy
 * example, and suggests granted workspaces the call's own arguments name.
 * Choices lead with the name and the `ref` to pass; the UUID comes last.
 * Every choice past the detailed ones is still listed by ref, so nothing is
 * cut silently.
 */
export function grantWorkspaceRefusal(r: Exclude<GrantWorkspaceResolution, { kind: 'ok' }>, call?: RefusedCall): ToolResult {
  const error = r.kind === 'required' ? 'workspace_required' : r.kind === 'ambiguous' ? 'workspace_ambiguous' : 'workspace_not_granted';
  const tool = typeof call?.tool === 'string' && call.tool ? call.tool : null;
  const flat = tool != null && FLAT_ARG_TOOLS.has(tool);
  const where = tool == null
    ? 'as workspaceId (flat on recall and learn, inside params on buildd_* tools)'
    : flat ? `as a top-level workspaceId argument of ${tool}` : `as params.workspaceId of ${tool}`;
  const message = r.kind === 'required'
    ? `This connection reaches more than one workspace; nothing is picked for you. Pass the workspace ${where}: its name, owner/repo or UUID (the "ref" of a choice below).`
    : r.kind === 'ambiguous'
      ? `That name matches more than one workspace this connection reaches. Pass one of the refs below ${where}.`
      : `That workspace is not one this connection reaches. Pass one of the refs below ${where}.`;
  const all = r.choices;
  const shown = all.slice(0, GRANT_CHOICES_SHOWN);
  const choices = shown.map((c) => ({
    name: c.name, ref: workspaceRefFor(c, all), ...(c.repo ? { repo: c.repo } : {}), team: c.teamName, workspaceId: c.workspaceId,
  }));
  const rest = all.slice(shown.length).map((c) => workspaceRefFor(c, all));
  const suggested = suggestWorkspaces(call?.args, all).map((c) => workspaceRefFor(c, all));
  const exampleRef = suggested[0] ?? choices[0]?.ref ?? '<workspace name>';
  return {
    isError: true,
    content: [{
      type: 'text',
      text: JSON.stringify({
        error,
        message,
        ...(suggested.length ? { didYouMean: suggested } : {}),
        ...(tool ? { example: exampleCall(tool, exampleRef, call?.args, r.kind === 'required') } : {}),
        choices,
        ...(rest.length ? { more: rest.length, moreRefs: rest } : {}),
        hint: 'list_workspaces lists every workspace this connection can act in.',
      }),
    }],
  };
}

export type GrantCreateTarget =
  | { kind: 'ok'; workspace: GrantWorkspaceChoice }
  | { kind: 'refused'; result: ToolResult };

function teamRefusal(error: 'team_required' | 'team_not_granted', choices: GrantWorkspaceChoice[]): ToolResult {
  const teams = new Map<string, { teamId: string; name: string; level: 'admin' | 'worker' }>();
  for (const c of choices) {
    const t = teams.get(c.teamId);
    // Creating needs team admin; show the best level the connection has there.
    if (!t || (t.level !== 'admin' && c.level === 'admin')) teams.set(c.teamId, { teamId: c.teamId, name: c.teamName, level: c.level });
  }
  return {
    isError: true,
    content: [{
      type: 'text',
      text: JSON.stringify({
        error,
        message: error === 'team_required'
          ? 'This connection reaches more than one team. Pass teamId (team id or name) in params to say which team the workspace is created in; nothing is picked for you.'
          : 'That team is not one this connection reaches. Choose one of the teams below.',
        teams: [...teams.values()],
        hint: 'Creating a workspace needs team admin (level "admin") in that team.',
      }),
    }],
  };
}

/**
 * Where an account-level connection's `manage_workspaces create` acts. A
 * create has no existing workspace, so it resolves a TEAM among the teams the
 * grant reaches now, then binds the session to one granted workspace in that
 * team: the REST route (api/workspaces POST) creates in the bound workspace's
 * team only, at the user's role there.
 *
 *  - params.teamId (a team id or a team name) or params.team: that team, among
 *    reachable teams only; any other is refused and never echoed;
 *  - else params.workspaceId: that granted workspace's team;
 *  - else the connection's own default workspace (`?workspace=`), if any;
 *  - else the only reachable team; with several, a refusal listing them.
 *
 * Sets params.teamId to the resolved team id, so the route sees an explicit
 * team. Null when the call is not a manage_workspaces create.
 */
export function grantCreateTarget(
  args: Record<string, unknown> | undefined,
  choices: GrantWorkspaceChoice[],
  connectionDefault: GrantWorkspaceChoice | null = null,
): GrantCreateTarget | null {
  if (!args || args.action !== 'manage_workspaces') return null;
  const p = args.params && typeof args.params === 'object' && !Array.isArray(args.params) ? args.params as Record<string, unknown> : null;
  if (!p || p.action !== 'create') return null;

  const rawTeam = [p.teamId, p.team].find((v) => typeof v === 'string' && v.trim()) as string | undefined;
  let teamId: string | null = null;
  if (rawTeam) {
    const want = rawTeam.trim().toLowerCase();
    const byId = choices.find((c) => c.teamId.toLowerCase() === want);
    const byName = [...new Set(choices.filter((c) => c.teamName.toLowerCase() === want).map((c) => c.teamId))];
    if (byId) teamId = byId.teamId;
    else if (byName.length === 1) teamId = byName[0];
    else return { kind: 'refused', result: teamRefusal('team_not_granted', choices) };
  } else if (typeof p.workspaceId === 'string' && p.workspaceId.trim()) {
    const r = resolveGrantWorkspaceRef(choices, p.workspaceId);
    if (r.kind !== 'ok') return { kind: 'refused', result: grantWorkspaceRefusal(r) };
    teamId = r.workspace.teamId;
  } else if (connectionDefault) {
    teamId = connectionDefault.teamId;
  } else {
    const teamIds = [...new Set(choices.map((c) => c.teamId))];
    if (teamIds.length !== 1) return { kind: 'refused', result: teamRefusal('team_required', choices) };
    teamId = teamIds[0];
  }

  const inTeam = choices.filter((c) => c.teamId === teamId);
  const workspace = inTeam.find((c) => c.level === 'admin' && c.access === 'read-write') ?? inTeam[0];
  p.teamId = teamId;
  delete p.team;
  return { kind: 'ok', workspace };
}

export type JsonRpcMessage ={ method?: unknown; params?: { name?: unknown; arguments?: Record<string, unknown> } };

/**
 * The workspace reference a tool call names, if any: params.workspaceId on the
 * buildd / buildd_<group> tools (or a flat workspaceId), workspaceId on
 * recall / learn.
 */
export function callWorkspaceRef(args: Record<string, unknown> | undefined): { ref: string | null; holder: Record<string, unknown> | null } {
  if (!args) return { ref: null, holder: null };
  const p = args.params && typeof args.params === 'object' && !Array.isArray(args.params) ? args.params as Record<string, unknown> : null;
  if (p && typeof p.workspaceId === 'string' && p.workspaceId.trim()) return { ref: p.workspaceId, holder: p };
  if (typeof args.workspaceId === 'string' && args.workspaceId.trim()) return { ref: args.workspaceId, holder: args };
  return { ref: null, holder: null };
}

/**
 * The workspace a call's subject lives in, when the call names no workspace:
 * params.taskId, missionId or workerId (or flat), a UUID. A full id already
 * says which workspace it is in, so asking for workspaceId as well only makes
 * a task unreachable from an account-level connection. The answer counts only
 * if it is one of `choices`; anything else resolves to null, so the caller
 * gets the usual workspace_required refusal and learns nothing about an id
 * outside the grant.
 */
export async function callSubjectWorkspace(
  args: Record<string, unknown> | undefined,
  choices: GrantWorkspaceChoice[],
): Promise<GrantWorkspaceChoice | null> {
  if (!args) return null;
  const p = args.params && typeof args.params === 'object' && !Array.isArray(args.params) ? args.params as Record<string, unknown> : {};
  const pick = (k: string): string | null => {
    const v = p[k] ?? args[k];
    return typeof v === 'string' && isUuid(v.trim()) ? v.trim() : null;
  };
  const lookups: Array<[string | null, (id: string) => Promise<{ workspaceId: string | null } | undefined>]> = [
    [pick('taskId'), (id) => db.query.tasks.findFirst({ where: sqlWhere(eq(tasks.id, id)), columns: { workspaceId: true } })],
    [pick('missionId'), (id) => db.query.missions.findFirst({ where: sqlWhere(eq(missions.id, id)), columns: { workspaceId: true } })],
    [pick('workerId'), (id) => db.query.workers.findFirst({ where: sqlWhere(eq(workers.id, id)), columns: { workspaceId: true } })],
  ];
  for (const [id, find] of lookups) {
    if (!id) continue;
    const row = await find(id);
    if (!row?.workspaceId) continue;
    return choices.find((c) => c.workspaceId === row.workspaceId) ?? null;
  }
  return null;
}

/**
 * This per-workspace endpoint is deprecated in favour of the canonical
 * account-level `<issuer>/api/mcp` (one connection, the workspaces you grant
 * it, across teams). Existing connections keep working; responses say so in
 * the instructions and in Deprecation / Link headers (RFC 9745, RFC 8288).
 */
export const LEGACY_ENDPOINT_NOTICE = 'Deprecated endpoint: this connection is bound to one workspace. Reconnect to the canonical /api/mcp endpoint instead: one connection reaches the workspaces you choose at sign-in, across teams, and its list_workspaces action shows them. This endpoint keeps working until you switch.';

export function deprecationHeaders(): Record<string, string> {
  return {
    Deprecation: 'true',
    Link: `<${getIssuer()}/api/mcp>; rel="successor-version"`,
  };
}


/**
 * Whether a workspaceId argument names this workspace, by the same forms
 * resolveGrantWorkspaceRef accepts: its UUID, its name, owner/repo or the repo
 * name. A connection bound to one workspace uses it to refuse a recall / learn
 * that names another, rather than silently answering from the bound one.
 */
export function refNamesWorkspace(ref: string, ws: { id: string; name: string; repo: string | null }): boolean {
  const raw = ref.trim();
  if (!raw) return true;
  if (isUuid(raw as unknown)) return raw.toLowerCase() === ws.id.toLowerCase();
  return resolveGrantWorkspaceRef(
    [{ workspaceId: ws.id, name: ws.name, repo: ws.repo ? normalizeRepoRef(ws.repo) : null, teamId: '', teamName: '', level: 'worker', access: 'read' }],
    raw,
  ).kind === 'ok';
}

/**
 * The refusal for a recall / learn whose workspaceId names a workspace other
 * than the one this connection is bound to; null when it names the bound one.
 * Never echoes the reference.
 */
export async function boundWorkspaceMismatch(named: string, boundId: string | null): Promise<ToolResult | null> {
  if (boundId && named.trim().toLowerCase() === boundId.toLowerCase()) return null;
  const bound = boundId
    ? (await db.query.workspaces.findFirst({ where: sqlWhere(eq(workspaces.id, boundId)), columns: { id: true, name: true, repo: true } })) ?? null
    : null;
  if (bound && refNamesWorkspace(named, bound)) return null;
  return {
    isError: true,
    content: [{
      type: 'text',
      text: JSON.stringify({
        error: 'workspace_not_granted',
        message: bound
          ? `This connection acts in workspace "${bound.name}" only. Omit workspaceId, or connect to the account-level /api/mcp endpoint to reach other workspaces.`
          : 'This connection is not bound to one workspace, so workspaceId cannot be checked here. Connect with ?workspace=<name>, or to the account-level /api/mcp endpoint.',
      }),
    }],
  };
}
