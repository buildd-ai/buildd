/**
 * Streamable HTTP MCP Server — remote, stateless, serverless-compatible.
 *
 * Handles JSON-RPC over HTTP using the MCP Streamable HTTP transport.
 * Auth: Bearer token (API key) validated via the same authenticateApiKey()
 * used by all other API routes.
 *
 * Key decisions:
 * - Stateless (no sessions) — compatible with Vercel serverless
 * - JSON responses (enableJsonResponse: true) — no SSE streaming timeout issues
 * - Server + transport created per request — standard serverless pattern
 * - Internal API calls use caller's Bearer token — no privilege escalation
 * - register_skill with filePath/repo: not supported (no filesystem access)
 */
import { runLocalRead } from "@/lib/mcp-local-reads";
import { readFileSync } from "fs";
import { join } from "path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { hasTokenScope, requiredScopeForAction, tokenWorkspaceAllowed } from "@buildd/core/token-scopes";
import { resolveLinkedDocsWorkspaces } from "@/lib/linked-knowledge";
import { verifyAccountWorkspaceAccess } from "@/lib/team-access";
import { authenticateTaskScopedCaller, isOrchestrationTaskToken } from "@/lib/task-token-auth";
import { scheduleInteractiveTouch, isInitializeOnlyRequest } from "@/lib/interactive-worker-liveness";
import { scheduleActiveDay } from "@/lib/active-days";
import { INTERACTIVE_SESSION_HEADER, MCP_SESSION_ID_HEADER, mintMcpSessionId, signInteractiveSession, verifyMcpSessionId } from "@/lib/interactive-session";
import { ensureTeamSessionAccount } from "@/lib/oauth/ensure-session-account";
import { resolveSelfOrigin, selfOriginUnconfiguredResponse } from "@/lib/self-origin";
import { claimingUserId } from "@/lib/worker-owner";
import { callerReachesSensitiveWorkspace, isWorkerInCallerScope, isWorkspaceInCallerScope, resolveRepoParam, workerIdentity, workerRunnerSupportsGroupTools } from "@/lib/mcp-request-scope";
import { db } from "@buildd/core/db";
import { workspaces, workers as workersTable, tasks } from "@buildd/core/db/schema";
import { eq } from "drizzle-orm";
import { checkPathClaim, narrowPathClaim } from "@/lib/path-claim-check";
import { gateCallerOrigin } from "@/lib/gate-ledger";
import { enqueueWorkerMessage, type WorkerMessage } from "@buildd/core/worker-messages";
import { WORKER_MSG_MAX_PER_WINDOW, consumeWorkerMsgRateLimit, workerMsgRetryAfterSeconds } from "@/lib/worker-message-rate-limit";
import {
  handleBuilddAction,
  handleMemoryAction,
  handleRecallAction,
  handleLearnAction,
  orchestrationTaskTokenRefusal,
  type ApiFn,
  type ActionContext,
} from "@buildd/core/mcp-tools";
import { afterResponseMemoryLedger } from '@/lib/memory-ledger';
import { memoryDeciderFor } from '@/lib/memory-decisions';
import { listMcpTools, mcpServerInstructions, mcpToolSurfaceFor, routeGroupToolCall, requiredScopeForMcpTool, type McpToolSurface } from "./tools";
import { mcpGroupOfToolName } from "@buildd/core/mcp-tool-groups";
import { PgVectorStore, getVoyageEmbedder, getVoyageReranker } from "@buildd/core/knowledge-store";
import { getMemoryStoreForTeam as getMemoryClientForTeam } from "@/lib/memory-helper";
import { resolveMemoryProjectKey } from "@buildd/core/memory-scope";
import { builddServerInfo } from "@/lib/mcp-server-info";
import { memberHasRepoAccess, memberRepoAccessMessage } from "@/lib/member-repo-access";
import { looksLikeGrantToken, verifyAccessTokenAnyAudience, isGrantClaims } from "@/lib/oauth/tokens";
import { getIssuer } from "@/lib/oauth/config";
import { authenticateGrantSession, GRANT_WORKSPACE_HEADER, resolveCallerGrant } from "@/lib/api-auth";
import { cachedCaller, callerDep } from "@/lib/caller-cache";
import {
  describeGrantWorkspaces,
  grantTokenScopes,
  resolveGrantWorkspaceRef,
  type GrantWorkspaceChoice,
  type GrantWorkspaceResolution,
} from "@/lib/mcp-grants";
import type { ToolResult, WorkspaceListing } from "@buildd/core/mcp-tools";
import { callSubjectWorkspace, callWorkspaceRef, grantCreateTarget, boundWorkspaceMismatch, grantWorkspaceRefusal, toListing, type JsonRpcMessage } from "@/lib/mcp-grant-session";
import { sqlWhere } from '@buildd/core/db/relational-sql';
import { settleWorkChanges } from '@/lib/settle-work-changes';
import { isUuid } from '@/lib/uuid';

// ── Consumer Skill ───────────────────────────────────────────────────────────
//
// Single canonical source: .claude/skills/buildd-mcp-consumer/SKILL.md (repo
// root, two levels up from apps/web). The `buildd://workspace/skills`
// resource mirrors that file's content directly rather than hand-maintaining
// a second copy — see docs/design/buildd-mcp-consumer-skill.md Q3. Force-added
// despite .claude/ being gitignored (same convention as buildd-workflow), so
// it ships to Vercel like any other tracked file; `outputFileTracingIncludes`
// in next.config.mjs keeps it in the serverless bundle for this route.
const CONSUMER_SKILL_PATH = join(
  process.cwd(),
  "..",
  "..",
  ".claude",
  "skills",
  "buildd-mcp-consumer",
  "SKILL.md"
);

function readConsumerSkillBody(): string {
  try {
    return readFileSync(CONSUMER_SKILL_PATH, "utf8");
  } catch {
    return "buildd-mcp-consumer skill content unavailable on this deployment — see .claude/skills/buildd-mcp-consumer/SKILL.md in the repo for the task lifecycle, blocked-vs-question rule, friction reporting, and branch strategy.";
  }
}

// Same pattern for the one-time onboarding flow: the `buildd://workspace/onboarding`
// resource serves .claude/skills/workspace-onboarding/SKILL.md directly, with
// its own `outputFileTracingIncludes` entry. docs/design/workspace-onboarding.md §5.
const ONBOARDING_SKILL_PATH = join(
  process.cwd(),
  "..",
  "..",
  ".claude",
  "skills",
  "workspace-onboarding",
  "SKILL.md"
);

function readOnboardingSkillBody(): string {
  try {
    return readFileSync(ONBOARDING_SKILL_PATH, "utf8");
  } catch {
    return "workspace-onboarding skill content unavailable on this deployment — see .claude/skills/workspace-onboarding/SKILL.md in the repo for the readiness, scaffold and first-spec flow.";
  }
}

// ── Auth Helper ──────────────────────────────────────────────────────────────

function extractBearerToken(req: Request): string | null {
  const auth = req.headers.get("authorization");
  if (!auth?.startsWith("Bearer ")) return null;
  return auth.slice(7);
}

// ── API Wrapper ──────────────────────────────────────────────────────────────

/**
 * `interactiveMarker` is the server-signed INTERACTIVE_SESSION_HEADER value
 * (lib/interactive-session.ts): it tells the REST routes this call comes from
 * a person's MCP session, which a client-supplied `runner: 'mcp'` cannot.
 */
/**
 * `baseUrl` is this server's own origin (lib/self-origin.ts). Every call
 * forwards the caller's bearer, so it is never a hardcoded host: a route that
 * cannot resolve it refuses before building the API.
 */
function createApi(baseUrl: string, apiKey: string, interactiveMarker?: string | null, boundWorkspaceId?: string): ApiFn {

  return async (endpoint, options = {}) => {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
      ...(interactiveMarker ? { [INTERACTIVE_SESSION_HEADER]: interactiveMarker } : {}),
      ...(options.headers as Record<string, string> | undefined),
      // An account-level grant session acts in exactly this workspace on
      // every self-call (lib/api-auth.ts). Set last so no caller overrides it.
      ...(boundWorkspaceId ? { [GRANT_WORKSPACE_HEADER]: boundWorkspaceId } : {}),
    };
    // R-22: a read route in LOCAL_READS runs in this process, the same request a fetch would send.
    const method = (options.method ?? "GET").toUpperCase();
    const local = method === "GET" && !options.body ? await runLocalRead(`${baseUrl}${endpoint}`, headers) : null;
    const response = local ?? await fetch(`${baseUrl}${endpoint}`, { ...options, headers });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`API error: ${response.status} - ${error}`);
    }

    return response.json();
  };
}

// ── Memory Helper ────────────────────────────────────────────────────────────

/**
 * Resolve the team that owns a workspace's memories. Memories are team-scoped,
 * so the `memory` KnowledgeStore namespace keys on this id.
 */
async function resolveTeamId(workspaceId: string | null | undefined, fallbackTeamId?: string): Promise<string | null> {
  if (workspaceId) {
    const ws = await cachedWorkspaceFacts(workspaceId);
    if (ws?.teamId) return ws.teamId;
  }
  return fallbackTeamId ?? null;
}

/**
 * Canonical `memories.project` key for this connection — always the resolved
 * workspace's own, never the client's `?repo=` hint (that would let a caller
 * name another workspace's memories). Undefined means no memory: no workspace,
 * a sensitive one, or a key it shares with a sensitive workspace.
 */
async function resolveProjectKey(workspaceId: string | null | undefined): Promise<string | undefined> {
  return (await resolveMemoryProjectKey(workspaceId)) ?? undefined;
}

// getMemoryClientForTeam is imported from @/lib/memory-helper (canonical implementation).

/**
 * A workspace's team and data class, read on every tool call: cached for at
 * most 60 s and cleared when the workspace changes (lib/caller-cache.ts). A
 * missing workspace is not cached.
 */
function cachedWorkspaceFacts(workspaceId: string) {
  return cachedCaller(`ws-facts:${workspaceId}`, () => db.query.workspaces.findFirst({
    where: sqlWhere(eq(workspaces.id, workspaceId)),
    columns: { teamId: true, dataClass: true },
  }), { known: [callerDep.workspace(workspaceId)] });
}

/**
 * Resolve workspace dataClass. Returns 'sensitive' on DB failure (fail-closed).
 */
async function resolveWorkspaceDataClass(workspaceId: string | null | undefined): Promise<'standard' | 'sensitive'> {
  if (!workspaceId) return 'standard';
  try {
    const ws = await cachedWorkspaceFacts(workspaceId);
    return (ws?.dataClass as 'standard' | 'sensitive') ?? 'standard';
  } catch {
    return 'sensitive'; // fail-closed
  }
}

// ── Server Factory ───────────────────────────────────────────────────────────

function createMcpServer(api: ApiFn, accountLevel: 'trigger' | 'worker' | 'admin', workspaceId?: string, repoName?: string, accountTeamId?: string, workerId?: string, authType?: 'api' | 'oauth', appBaseUrl?: string, isSensitive?: boolean, accountId?: string, toolSurface: McpToolSurface = 'groups', tokenScopes?: string[] | null, tokenWorkspaceIds?: string[] | null, orchestrationTaskToken = false, sessionUserId: string | null = null, principal?: ActionContext['principal'], grantSession?: GrantSessionOptions) {
  // Lazy workspace resolver: if URL param didn't resolve, try the account's workspaces
  let resolvedWorkspaceId: string | null = workspaceId || null;
  const getWorkspaceId = async (): Promise<string | null> => {
    if (resolvedWorkspaceId) return resolvedWorkspaceId;

    // Fallback: query account's accessible workspaces via API
    try {
      const data = await api('/api/tasks');
      const taskWorkspaces = (data.tasks || [])
        .map((t: any) => t.workspaceId)
        .filter(Boolean);
      const uniqueIds = Array.from(new Set(taskWorkspaces)) as string[];

      if (uniqueIds.length === 1) {
        resolvedWorkspaceId = uniqueIds[0];
        return resolvedWorkspaceId;
      }

      // If repo hint provided, try matching workspace by repo name from task data
      if (repoName) {
        const wsWithRepo = (data.tasks || []).find((t: any) => t.workspace?.repo === repoName);
        if (wsWithRepo?.workspaceId) {
          resolvedWorkspaceId = wsWithRepo.workspaceId ?? null;
          return resolvedWorkspaceId;
        }
      }
    } catch {
      // API call failed, can't resolve
    }

    return null;
  };

  // KnowledgeStore for best-effort auto-indexing of agent work product
  // (completed tasks, PRs, artifacts, approved plans). The namespace's
  // workspaceId is resolved lazily inside the mirror, so the store can be
  // constructed unconditionally; null embedder falls back to lexical indexing.
  const ctxEmbedder = getVoyageEmbedder();
  const ctxKnowledgeStore = new PgVectorStore(ctxEmbedder, getVoyageReranker(), { caller: 'mcp' });

  /**
   * Whether the knowledge surfaces (memory store, recall/learn, the memory
   * resource) are closed for `wsId`. A pinned workspace's data class is
   * computed once per request (`isSensitive`); a workspace inferred later by
   * getWorkspaceId() gets the same fail-closed lookup here, so an unpinned
   * connection cannot reach a sensitive workspace's knowledge.
   */
  const knowledgeBlockedFor = async (wsId: string | null): Promise<boolean> => {
    if (isSensitive) return true;
    if (!wsId || wsId === workspaceId) return false;
    return (await resolveWorkspaceDataClass(wsId)) === 'sensitive';
  };

  const ctx: ActionContext = {
    // Memory reads record their use after the response, not in a promise
    // the platform may freeze.
    memoryLedger: afterResponseMemoryLedger,
    workerId,
    workspaceId: resolvedWorkspaceId ?? undefined,
    authType,
    principal,
    getWorkspaceId,
    getLevel: async () => accountLevel,
    getScopes: async () => tokenScopes,
    appBaseUrl,
    knowledgeStore: ctxKnowledgeStore,
    embedder: ctxEmbedder,
    ...(grantSession ? { listWorkspaces: grantSession.listWorkspaces } : {}),
    getMemoryClient: async (targetWorkspaceId?: string) => {
      // A named workspace (the task claim_task just claimed) is checked
      // directly, and its store is its own team's — no account-team fallback,
      // which could hand back a different team's store.
      if (targetWorkspaceId) {
        if (await knowledgeBlockedFor(targetWorkspaceId)) return null;
        // A key shared with a sensitive workspace is closed too.
        if (!(await resolveMemoryProjectKey(targetWorkspaceId))) return null;
        return getMemoryClientForTeam(targetWorkspaceId);
      }
      if (await knowledgeBlockedFor(resolvedWorkspaceId)) return null;
      // Without a pinned workspace, the calling action may target a workspace
      // this connection never resolves (claim_task with an explicit id, or a
      // claim across all of the account's workspaces). Fail closed if any
      // workspace the caller reaches is sensitive.
      if (!workspaceId && accountTeamId && accountId
        && await callerReachesSensitiveWorkspace({ id: accountId, teamId: accountTeamId })) {
        return null;
      }
      return getMemoryClientForTeam(resolvedWorkspaceId, accountTeamId);
    },
  };

  /** Shared refusal when the team's memory store cannot be resolved. */
  const memoryStoreUnavailable = () => ({
    content: [{ type: "text" as const, text: "Memory store unavailable — team could not be resolved." }],
    isError: true,
  });

  /**
   * Resolve what every memory / knowledge tool arm needs: the workspace this
   * call belongs to, the team's memory store, and the store/embedder/team
   * context handed to the action handlers.
   *
   * Refuses on OAuth workspace ambiguity. An OAuth token can reach several
   * workspaces, so with none pinned there is no safe default: falling back to
   * the account's team is the misroute class of the claim / create_task bug
   * (2026-05-25 incident), writing knowledge under a team the caller never
   * named. Make the caller pin a workspace instead.
   *
   * Three options stay explicit because the arms genuinely differ, and merging
   * them would change behaviour:
   * - `ambiguousWorkspaceMessage` names the tool family in the refusal.
   * - `memoryStoreRequired`: the admin knowledge-ops arm only needs a store for
   *   a delete; consolidate works off the vector store and tolerates null.
   * - `forwardIsSensitive`: the admin arm must NOT forward it, because
   *   handleMemoryAction refuses `delete` outright for a sensitive workspace and
   *   an admin pruning knowledge has to keep working. recall / learn /
   *   buildd_memory do forward it, as defence in depth behind their own
   *   sensitive-workspace check.
   * - `sensitiveRefusalTool`: when set, refuse if the resolved workspace —
   *   pinned or inferred — is sensitive, naming this tool in the refusal.
   */
  const ambiguousWorkspaceText = (kind: string) => {
    const who = authType === "oauth" ? "This OAuth token" : "This account";
    const ignored = "The connection URL has no ?workspace= or ?repo= that binds a workspace. ";
    return `Cannot resolve workspace for ${kind} action. ${ignored}${who} can reach multiple workspaces — re-connect with ?workspace=<id> (or ?repo=owner/repo) or use the workspace-pinned /api/mcp-oauth/[workspace]/ endpoint.`;
  };

  const resolveMemoryContext = async (opts: {
    ambiguousWorkspaceMessage: string;
    memoryStoreRequired: boolean;
    forwardIsSensitive: boolean;
    sensitiveRefusalTool?: string;
  }) => {
    const wsId = await getWorkspaceId();
    if (!wsId && authType === 'oauth') {
      return {
        ok: false as const,
        refusal: {
          content: [{ type: "text" as const, text: opts.ambiguousWorkspaceMessage }],
          isError: true,
        },
      };
    }

    const sensitiveNow = await knowledgeBlockedFor(wsId);
    if (sensitiveNow && opts.sensitiveRefusalTool) {
      return {
        ok: false as const,
        refusal: {
          content: [{ type: "text" as const, text: `Error: ${opts.sensitiveRefusalTool} is not available in sensitive workspaces.` }],
          isError: true,
        },
      };
    }

    const memClient = await getMemoryClientForTeam(wsId, accountTeamId);
    if (!memClient && opts.memoryStoreRequired) {
      return { ok: false as const, refusal: memoryStoreUnavailable() };
    }

    const embedder = getVoyageEmbedder();
    const knowledgeStore = wsId ? new PgVectorStore(embedder, getVoyageReranker(), { caller: 'mcp' }) : undefined;
    const memTeamId = await resolveTeamId(wsId, accountTeamId);
    // Docs of other same-team workspaces this one links to. Read arms only: the
    // admin knowledge-ops arm never searches.
    const linkedDocsWorkspaceIds = opts.forwardIsSensitive && wsId && accountId && accountTeamId
      ? await resolveLinkedDocsWorkspaces({
          workspaceId: wsId,
          account: { id: accountId, teamId: accountTeamId, workspaceIds: tokenWorkspaceIds },
        })
      : [];

    return {
      ok: true as const,
      memClient,
      memCtx: {
        project: await resolveProjectKey(wsId),
        workerId,
        workspaceId: wsId ?? undefined,
        teamId: memTeamId ?? undefined,
        knowledgeStore,
        embedder,
        api,
        // Jev keep/type/update on writes; fails open to today's rules.
        memoryDecider: memoryDeciderFor(accountId),
        ...(opts.forwardIsSensitive ? { isSensitive: sensitiveNow } : {}),
        ...(linkedDocsWorkspaceIds.length > 0 ? { linkedDocsWorkspaceIds } : {}),
        // The opt-in GitHub repo check, for the person behind an OAuth session
        // only; API keys and runners carry no person (lib/member-repo-access.ts).
        ...(authType === 'oauth' && sessionUserId && wsId
          ? { codeAccessRefusal: async () => {
              const r = await memberHasRepoAccess(sessionUserId, wsId);
              return r.allowed ? null : memberRepoAccessMessage(r);
            } }
          : {}),
      },
    };
  };

  const server = new Server(
    builddServerInfo(appBaseUrl || 'https://buildd.dev'),
    {
      capabilities: {
        tools: {},
        resources: {},
      },
      instructions: mcpServerInstructions(accountLevel, toolSurface, tokenScopes, { principal, orchestrationTaskToken })
        + (grantSession ? `\n\n${grantSession.instructions}` : ''),
    }
  );

  // ── Tools ────────────────────────────────────────────────────────────────

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: listMcpTools({ accountLevel, isSensitive: isSensitive === true, surface: toolSurface, scopes: tokenScopes, principal, orchestrationTaskToken }),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name } = request.params;
    let args = request.params.arguments;

    try {
      // buildd_<group> tools: help and wrong-group errors answer here; an
      // action of the group then runs exactly as it does on `buildd`.
      const group = mcpGroupOfToolName(name);
      if (group) {
        const routed = routeGroupToolCall(group, args as Record<string, unknown> | undefined, accountLevel, tokenScopes, { principal, orchestrationTaskToken });
        if (routed.kind === 'reply') {
          return { content: [{ type: "text" as const, text: routed.text }], ...(routed.isError ? { isError: true } : {}) };
        }
        args = { action: routed.action, params: routed.params };
      }

      // A grant session whose call named no usable workspace: refused before
      // anything runs, with the granted choices only.
      if (grantSession?.refusal && !(args?.action === 'list_workspaces' || args?.action === 'help')) return grantSession.refusal;
      // Defence in depth for a write grant (no token scopes, so the check
      // below is skipped): a named workspace must be the bound one.
      if (grantSession && tokenScopes == null && tokenWorkspaceIds != null) {
        const named = ((args?.params || {}) as Record<string, unknown>).workspaceId;
        if (typeof named === 'string' && !tokenWorkspaceIds.includes(named)) {
          return { content: [{ type: 'text' as const, text: JSON.stringify({ error: 'forbidden', reason: 'Workspace outside token restriction' }) }], isError: true };
        }
      }

      if (tokenScopes != null) {
        const p = (args?.params || {}) as Record<string, unknown>;
        const action = args?.action as string;
        const required = requiredScopeForMcpTool(name, args as Record<string, unknown>);
        if (!required || !hasTokenScope(tokenScopes, required)) return { content: [{type:'text' as const,text:JSON.stringify({error:'forbidden',requiredScope:required})}], isError:true };
        // list_workspaces names no workspace; it lists only what the caller reaches.
        if (tokenWorkspaceIds != null && action !== 'list_workspaces' && action !== 'help') {
          const corpus = name === 'recall' ? args?.scope : p.corpus;
          if ((name === 'recall' || (name === 'buildd_memory' && action === 'query_knowledge')) && (Array.isArray(corpus) ? corpus.includes('initiative') : corpus === 'initiative')) return {content:[{type:'text' as const,text:JSON.stringify({error:'forbidden',reason:'Initiative knowledge is team-wide'})}],isError:true};
          const target = typeof p.workspaceId === 'string' ? p.workspaceId : await getWorkspaceId();
          if (!tokenWorkspaceAllowed(tokenWorkspaceIds, target)) return {content:[{type:'text' as const,text:JSON.stringify({error:'forbidden',reason:'Workspace outside token restriction'})}],isError:true};
        }
      }

      if (name === "buildd" || group) {
        const action = args?.action as string;
        const params = (args?.params || {}) as Record<string, unknown>;

        // An orchestration task's admin-level per-task token reaches only the
        // admin actions its own mission needs; the rest are team-wide. Refused
        // here, before any in-process handler (consolidate_knowledge,
        // memory_delete) or route call.
        if (orchestrationTaskToken) {
          const refusal = orchestrationTaskTokenRefusal(action, params);
          if (refusal) {
            return {
              content: [{
                type: "text" as const,
                text: JSON.stringify({ error: 'forbidden', reason: refusal, tokenLevel: 'admin', requiredLevel: 'admin' }),
              }],
              isError: true,
            };
          }
        }

        // Block filesystem-dependent actions in remote mode
        if (action === 'register_skill' && (params.filePath || params.repo)) {
          return {
            content: [{ type: "text" as const, text: "Error: filePath and repo params are not supported in the remote MCP server (no filesystem access). Use the content param instead, or use the local stdio MCP server." }],
            isError: true,
          };
        }

        // Admin-only knowledge management ops — moved out of buildd_memory to reduce builder schema cost
        if (action === 'consolidate_knowledge' || action === 'memory_delete') {
          // Guard: these are admin-only; non-admin tokens get a structured 403 (not a bare 401)
          if (tokenScopes == null && accountLevel !== 'admin') {
            return {
              content: [{
                type: "text" as const,
                text: JSON.stringify({
                  error: 'forbidden',
                  reason: `action '${action}' requires admin token level`,
                  tokenLevel: accountLevel,
                  requiredLevel: 'admin',
                }),
              }],
              isError: true,
            };
          }
          const resolved = await resolveMemoryContext({
            ambiguousWorkspaceMessage: "Cannot resolve workspace. Re-connect with ?workspace=<id> or use the workspace-pinned endpoint.",
            // consolidate_knowledge works straight off the vector store, so a
            // null memory store is only fatal for a delete.
            memoryStoreRequired: action === 'memory_delete',
            // Deliberately not forwarded — see resolveMemoryContext.
            forwardIsSensitive: false,
          });
          if (!resolved.ok) return resolved.refusal;

          return await handleMemoryAction(
            resolved.memClient,
            action === 'memory_delete' ? 'delete' : 'consolidate_knowledge',
            params,
            resolved.memCtx,
          );
        }

        // list_releases / get_release: dispatched through handleBuilddAction, which
        // calls the /api/releases REST routes via `api()` — the same path the
        // OAuth transport (/api/mcp-oauth) and the in-process runner server use.
        // Keeping this as a single shared implementation is what PR #1875 got
        // wrong: an inline DB-backed duplicate here left the OAuth/runner
        // transports with no dispatcher case at all ("Unknown action").
        return await handleBuilddAction(api, action, params, ctx);
      } else if (name === "buildd_memory") {
        // Defense-in-depth: gate even if the tool was somehow called despite being
        // absent from the ListTools response for sensitive workspaces.
        if (isSensitive) {
          return {
            content: [{ type: "text" as const, text: "Error: buildd_memory is not available in sensitive workspaces." }],
            isError: true,
          };
        }
        const action = args?.action as string;
        const params = (args?.params || {}) as Record<string, unknown>;

        const resolved = await resolveMemoryContext({
          ambiguousWorkspaceMessage: ambiguousWorkspaceText("memory"),
          memoryStoreRequired: true,
          forwardIsSensitive: true,
          sensitiveRefusalTool: "buildd_memory",
        });
        if (!resolved.ok) return resolved.refusal;

        return await handleMemoryAction(resolved.memClient, action, params, resolved.memCtx);
      } else if (name === "recall" || name === "learn") {
        // Defense-in-depth: gate even if the tool was somehow called despite being
        // absent from the ListTools response for sensitive workspaces.
        if (isSensitive) {
          return {
            content: [{ type: "text" as const, text: `Error: ${name} is not available in sensitive workspaces.` }],
            isError: true,
          };
        }
        // A named workspace must be the one this call acts in. On an
        // account-level connection the grant step above already resolved it
        // and rewrote it to the bound id; a connection bound to one workspace
        // refuses any other, instead of answering from its own.
        if (typeof args?.workspaceId === 'string' && args.workspaceId.trim()) {
          const mismatch = await boundWorkspaceMismatch(args.workspaceId, await getWorkspaceId());
          if (mismatch) return mismatch;
        }
        // Workspace / memory store resolution shared with buildd_memory
        const resolved = await resolveMemoryContext({
          ambiguousWorkspaceMessage: ambiguousWorkspaceText("knowledge"),
          memoryStoreRequired: true,
          forwardIsSensitive: true,
          sensitiveRefusalTool: name,
        });
        if (!resolved.ok) return resolved.refusal;
        // Non-null by construction: memoryStoreRequired refused above otherwise.
        const memStore = resolved.memClient!;

        if (name === "recall") {
          return await handleRecallAction(memStore, args as Record<string, unknown>, resolved.memCtx);
        } else {
          return await handleLearnAction(memStore, args as Record<string, unknown>, resolved.memCtx);
        }
      } else if (name === "check_path_claim") {
        // The URL's ?worker= binds the session; an interactive session that
        // claimed a task mid-conversation names its worker per call instead.
        // The named worker must be inside the caller's reach, as for ?worker=.
        const explicitWorkerId = typeof args?.workerId === 'string' ? args.workerId : undefined;
        if (workerId && explicitWorkerId && explicitWorkerId !== workerId) {
          return {
            content: [{ type: "text" as const, text: "workerId does not match the worker this session is bound to." }],
            isError: true,
          };
        }
        const callWorkerId = workerId ?? explicitWorkerId;
        if (!callWorkerId) {
          return {
            content: [{ type: "text" as const, text: "check_path_claim requires a worker context. Pass workerId, or reconnect with ?worker=<workerId> in the MCP URL." }],
            isError: true,
          };
        }
        if (!workerId) {
          const identity = await workerIdentity(callWorkerId);
          const inReach = !!identity
            && (tokenWorkspaceIds == null || tokenWorkspaceIds.includes(identity.workspaceId))
            && (accountId
              ? identity.accountId === accountId || (!!accountTeamId && identity.workspace?.teamId === accountTeamId)
              : tokenWorkspaceIds != null);
          if (!inReach) {
            return {
              content: [{ type: "text" as const, text: "Worker not found or not accessible." }],
              isError: true,
            };
          }
        }

        // Resolve taskId from the worker row; everything after that is the
        // shared implementation (lib/path-claim-check.ts), same as REST.
        const workerRow = await db.query.workers.findFirst({
          where: sqlWhere(eq(workersTable.id, callWorkerId)),
          columns: { taskId: true },
        });
        if (!workerRow?.taskId) {
          return {
            content: [{ type: "text" as const, text: "No active task found for this worker." }],
            isError: true,
          };
        }

        // release=true is the inverse: give paths back. Same shared
        // implementation as DELETE /api/tasks/[id]/path-claim; the worker
        // context scopes it to this worker's own task.
        if (args?.release === true) {
          const narrowed = await narrowPathClaim({
            taskId: workerRow.taskId,
            paths: args?.paths,
            reason: args?.reason,
            expectedRevision: args?.expectedRevision,
            surface: 'mcp:check_path_claim',
            callerOrigin: gateCallerOrigin({ workerId: callWorkerId }),
          });
          switch (narrowed.kind) {
            case 'invalid_paths':
              return { content: [{ type: "text" as const, text: narrowed.error }], isError: true };
            case 'wildcard':
              return { content: [{ type: "text" as const, text: JSON.stringify({ error: narrowed.error }) }], isError: true };
            case 'not_found':
              return { content: [{ type: "text" as const, text: "Task not found." }], isError: true };
            case 'revision_conflict':
              return { content: [{ type: "text" as const, text: JSON.stringify({ released: false, retryable: true, currentRevision: narrowed.currentRevision, error: 'Path claims changed since expectedRevision; re-read and retry' }) }], isError: true };
            case 'narrowed':
              return { content: [{ type: "text" as const, text: JSON.stringify({ released: true, releasedPaths: narrowed.releasedPaths, pathManifest: narrowed.pathManifest, notifiedWaiters: narrowed.notifiedWaiters, revision: narrowed.revision }) }] };
          }
        }

        const outcome = await checkPathClaim({
          taskId: workerRow.taskId,
          paths: args?.paths,
          surface: 'mcp:check_path_claim',
          callerOrigin: gateCallerOrigin({ workerId: callWorkerId }),
        });

        switch (outcome.kind) {
          case 'invalid_paths':
          case 'bad_status':
            return { content: [{ type: "text" as const, text: outcome.error }], isError: true };
          case 'wildcard':
            return { content: [{ type: "text" as const, text: JSON.stringify({ error: outcome.error }) }], isError: true };
          case 'not_found':
            return { content: [{ type: "text" as const, text: "Task not found." }], isError: true };
          case 'conflict':
            return { content: [{ type: "text" as const, text: JSON.stringify(outcome.body) }] };
          case 'claimed':
            return { content: [{ type: "text" as const, text: JSON.stringify({ claimed: true, pathManifest: outcome.pathManifest, revision: outcome.revision }) }] };
        }
      } else if (name === "send_worker_message") {
        // Requires worker or admin token — trigger tokens don't run agent work
        if (tokenScopes == null && accountLevel === 'trigger') {
          return {
            content: [{ type: "text" as const, text: JSON.stringify({ error: 'forbidden', reason: 'send_worker_message requires worker or admin token level' }) }],
            isError: true,
          };
        }
        if (!workerId) {
          return {
            content: [{ type: "text" as const, text: "send_worker_message requires a worker context. Reconnect with ?worker=<workerId> in the MCP URL." }],
            isError: true,
          };
        }

        const recipientTaskId = args?.recipientTaskId as string | undefined;
        const msgType = args?.type as string | undefined;
        const msgBody = args?.body as Record<string, unknown> | undefined;
        const incomingHopCount = typeof args?.hopCount === 'number' ? Math.floor(args.hopCount as number) : 0;

        if (!recipientTaskId) {
          return {
            content: [{ type: "text" as const, text: "recipientTaskId is required." }],
            isError: true,
          };
        }

        const VALID_MSG_TYPES = ['path_released', 'question', 'answer'];
        if (!msgType || !VALID_MSG_TYPES.includes(msgType)) {
          return {
            content: [{ type: "text" as const, text: `type must be one of: ${VALID_MSG_TYPES.join(', ')}` }],
            isError: true,
          };
        }

        if (!msgBody || typeof msgBody !== 'object' || Array.isArray(msgBody)) {
          return {
            content: [{ type: "text" as const, text: "body must be a non-null object." }],
            isError: true,
          };
        }

        // Size cap: body JSON must be ≤ 2 KB
        const bodyJson = JSON.stringify(msgBody);
        if (bodyJson.length > 2048) {
          return {
            content: [{ type: "text" as const, text: `body exceeds 2 KB limit (${bodyJson.length} bytes). Reduce message size.` }],
            isError: true,
          };
        }

        // Hop cap: max 5 forwards — prevents ping-pong loops
        if (incomingHopCount >= 5) {
          return {
            content: [{ type: "text" as const, text: `Hop cap reached (hopCount=${incomingHopCount} >= 5). Message dropped to prevent ping-pong loops between workers.` }],
            isError: true,
          };
        }

        // Resolve sender worker → taskId
        const senderWorker = await db.query.workers.findFirst({
          where: sqlWhere(eq(workersTable.id, workerId)),
          columns: { taskId: true },
        });
        if (!senderWorker?.taskId) {
          return {
            content: [{ type: "text" as const, text: "No active task found for this worker." }],
            isError: true,
          };
        }
        const senderTaskId = senderWorker.taskId;

        // Cannot message your own task
        if (recipientTaskId === senderTaskId) {
          return {
            content: [{ type: "text" as const, text: "Cannot send a message to your own task." }],
            isError: true,
          };
        }

        // Resolve sender task (need workspaceId + context for rate limit)
        const senderTask = await db.query.tasks.findFirst({
          where: sqlWhere(eq(tasks.id, senderTaskId)),
          columns: { id: true, workspaceId: true, context: true },
        });
        if (!senderTask) {
          return {
            content: [{ type: "text" as const, text: "Sender task not found." }],
            isError: true,
          };
        }

        // Resolve recipient task
        const recipientTask = await db.query.tasks.findFirst({
          where: sqlWhere(eq(tasks.id, recipientTaskId)),
          columns: { id: true, workspaceId: true, status: true },
        });
        if (!recipientTask) {
          return {
            content: [{ type: "text" as const, text: `Recipient task ${recipientTaskId} not found.` }],
            isError: true,
          };
        }

        // Workspace scope check — data-boundary rule, not optional
        if (recipientTask.workspaceId !== senderTask.workspaceId) {
          return {
            content: [{ type: "text" as const, text: `Cross-workspace messaging is not allowed. Sender and recipient must share a workspaceId.` }],
            isError: true,
          };
        }

        // Terminal recipient: caller can escalate instead of waiting
        const TERMINAL_STATUSES = ['completed', 'failed', 'cancelled'];
        if (TERMINAL_STATUSES.includes(recipientTask.status)) {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({ delivered: false, reason: 'recipient_terminal', recipientStatus: recipientTask.status }),
            }],
          };
        }

        // Rate limit: max 5 messages per sender per minute per recipient task,
        // counted in the sender's task context. Check + increment is one
        // atomic UPDATE — never a whole-context write-back.
        const nowMs = Date.now();
        const allowed = await consumeWorkerMsgRateLimit(senderTaskId, recipientTaskId, nowMs);
        if (!allowed) {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({
                error: 'rate_limited',
                message: `Max ${WORKER_MSG_MAX_PER_WINDOW} messages per minute to this recipient.`,
                retryAfter: workerMsgRetryAfterSeconds(senderTask.context, nowMs),
              }),
            }],
            isError: true,
          };
        }

        const messageId = crypto.randomUUID();
        const workerMessage: WorkerMessage = {
          id: messageId,
          type: msgType as WorkerMessage['type'],
          fromTaskId: senderTaskId,
          fromWorkerId: workerId,
          sentAt: new Date().toISOString(),
          hopCount: incomingHopCount + 1,
          body: msgBody,
        };

        // Deliver via the shared atomic jsonb append (capped), the same path
        // REST and releaseAndNotify use. Served to the recipient's one
        // consumer (its runner's sync, or an interactive session's own
        // receive_messages / update_progress) and removed only when acked by id.
        const delivered = await enqueueWorkerMessage(recipientTaskId, workerMessage);
        if (!delivered) {
          return {
            content: [{ type: "text" as const, text: `Recipient task ${recipientTaskId} not found.` }],
            isError: true,
          };
        }

        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({ delivered: true, messageId, recipientTaskId }),
          }],
        };
      } else {
        throw new Error(`Unknown tool: ${name}`);
      }
    } catch (error) {
      return {
        content: [{ type: "text" as const, text: `Error: ${error instanceof Error ? error.message : "Unknown error"}` }],
        isError: true,
      };
    }
  });

  // ── Resources ──────────────────────────────────────────────────────────────

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: tokenScopes != null && !hasTokenScope(tokenScopes, "tasks:read") ? [] : [
      {
        uri: "buildd://tasks/pending",
        name: "Pending Tasks",
        description: "Pending tasks sorted by priority",
        mimeType: "text/plain",
      },
      {
        uri: "buildd://workspace/memory",
        name: "Workspace Memory",
        description: "Team memories (patterns, gotchas, decisions)",
        mimeType: "text/plain",
      },
      {
        uri: "buildd://workspace/skills",
        name: "Workspace Skills",
        description: "Available skills",
        mimeType: "text/plain",
      },
      {
        uri: "buildd://workspace/onboarding",
        name: "Workspace Onboarding",
        description: "How to make a repo buildd-ready: readiness, scaffold PR, first spec, first mission",
        mimeType: "text/plain",
      },
    ],
  }));

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const { uri } = request.params;
    if (tokenScopes != null && !hasTokenScope(tokenScopes, "tasks:read")) throw new Error("forbidden: tasks:read scope required");

    switch (uri) {
      case "buildd://tasks/pending": {
        const data = await api(`/api/tasks${workspaceId ? `?workspaceId=${workspaceId}` : ""}`);
        const pending = (data.tasks || [])
          .filter((t: any) => t.status === "pending")
          .sort((a: any, b: any) => (b.priority || 0) - (a.priority || 0));

        return {
          contents: [{
            uri,
            mimeType: "text/plain",
            text: pending.length === 0
              ? "No pending tasks."
              : pending.map((t: any) =>
                  `[P${t.priority}] ${t.title} (${t.id})\n  ${t.description?.slice(0, 150) || 'No description'}`
                ).join("\n\n"),
          }],
        };
      }

      case "buildd://workspace/memory": {
        try {
          const wsId = await getWorkspaceId();
          if (await knowledgeBlockedFor(wsId)) {
            return {
              contents: [{ uri, mimeType: "text/plain", text: "Workspace memory is not available in sensitive workspaces." }],
            };
          }
          const memClient = await getMemoryClientForTeam(wsId, accountTeamId);
          // No project key means no memory — an unscoped getContext is team-wide.
          const memProject = await resolveProjectKey(wsId);
          if (memClient && memProject) {
            const data = await memClient.getContext(memProject);
            return {
              contents: [{ uri, mimeType: "text/plain", text: data.markdown || "No memories yet." }],
            };
          }
        } catch {
          // Fall through to default message
        }
        return {
          contents: [{ uri, mimeType: "text/plain", text: "No memories found." }],
        };
      }

      case "buildd://workspace/skills":
        return {
          contents: [{
            uri,
            mimeType: "text/plain",
            text: readConsumerSkillBody(),
          }],
        };

      case "buildd://workspace/onboarding":
        return {
          contents: [{
            uri,
            mimeType: "text/plain",
            text: readOnboardingSkillBody(),
          }],
        };

      default:
        throw new Error(`Unknown resource: ${uri}`);
    }
  });

  return server;
}

// ── Request Handler ──────────────────────────────────────────────────────────

/**
 * RFC 9728: an unauthenticated (or no longer valid) call points OAuth clients
 * at the account-level protected-resource metadata, so a client connecting to
 * `<issuer>/api/mcp` discovers the authorization server and the account
 * consent flow. API-key callers ignore the header.
 */
function unauthorizedResponse(error: string): Response {
  const resourceMetadata = `${getIssuer()}/.well-known/oauth-protected-resource/api/mcp`;
  return new Response(JSON.stringify({ error }), {
    status: 401,
    headers: {
      "Content-Type": "application/json",
      "WWW-Authenticate": `Bearer realm="buildd", resource_metadata="${resourceMetadata}"`,
    },
  });
}

async function handleMcpRequest(req: Request): Promise<Response> {
  // Auth
  const apiKey = extractBearerToken(req);
  if (!apiKey) return unauthorizedResponse("Missing Authorization header");

  // An account-level OAuth grant token: resolved per request against the
  // workspace the request names (handleGrantMcpRequest).
  if (looksLikeGrantToken(apiKey)) return handleGrantMcpRequest(req, apiKey);

  // A per-task token (cloud container) is accepted only as its own worker:
  // `?worker=` is required and checked below.
  const account = await authenticateTaskScopedCaller(apiKey, req);
  if (!account) return unauthorizedResponse("Invalid API key");

  // Resolve workspace from query params: ?workspace= (ID) or ?repo= (repo name)
  const url = new URL(req.url);
  const workspaceParam = url.searchParams.get("workspace");
  const repoParam = url.searchParams.get("repo");
  let workspaceId: string | undefined;

  if (account.taskScope) {
    // A per-task token acts only in its task's workspace: a different
    // `?workspace=` is refused and `?repo=` is ignored.
    if (workspaceParam && workspaceParam !== account.taskScope.workspaceId) {
      return new Response(JSON.stringify({ error: "forbidden" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      });
    }
    workspaceId = account.taskScope.workspaceId;
  } else if (workspaceParam) {
    // Same generic refusal for an unknown workspace and another team's, so the
    // response cannot be used to probe which workspaces exist.
    if (!(await isWorkspaceInCallerScope(workspaceParam, account))) {
      return new Response(JSON.stringify({ error: "forbidden" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      });
    }
    workspaceId = workspaceParam;
  } else if (repoParam) {
    // Resolved only among the account's own team's workspaces and the ones it
    // is explicitly linked to.
    const resolvedRepo = await resolveRepoParam(repoParam, account);
    if (resolvedRepo.kind === 'ok') {
      workspaceId = resolvedRepo.workspaceId;
    } else {
      // Never fall through unscoped: tools would act with no workspace and
      // fail later with a message that hides the ignored ?repo=. The text is
      // the same for "no such workspace" and "not yours" (no probing); an
      // ambiguous bare name lists only workspaces already in the caller's reach.
      console.warn(`[MCP] No workspace resolved for repo="${repoParam}" (${resolvedRepo.kind})`);
      const hint = resolvedRepo.kind === 'ambiguous'
        ? ` It is ambiguous: it matches ${resolvedRepo.candidates.join(", ")}. Use owner/repo or ?workspace=<id>.`
        : " Use ?workspace=<id> instead.";
      return new Response(JSON.stringify({
        error: "forbidden",
        message: `The ?repo= value matched no workspace you can reach.${hint}`,
      }), { status: 403, headers: { "Content-Type": "application/json" } });
    }
  }

  // A key limited to some workspaces that named none: say how to name one. The
  // request named nothing, so this reveals nothing about which workspaces exist.
  if (account.workspaceIds != null && !workspaceId && !workspaceParam && !repoParam) {
    return new Response(JSON.stringify({
      error: "forbidden",
      message: "This key is limited to specific workspaces. Add ?repo=<owner/name> or ?workspace=<id> to the MCP URL.",
    }), { status: 403, headers: { "Content-Type": "application/json" } });
  }
  if (account.workspaceIds != null && (!workspaceId || !tokenWorkspaceAllowed(account.workspaceIds, workspaceId) || !(await verifyAccountWorkspaceAccess(account, workspaceId)))) return new Response(JSON.stringify({error:'forbidden'}), {status:403});

  // A `?worker=` id is the worker this session acts as; it must be one the
  // calling account runs, or one in its own team's workspaces.
  const workerParam = url.searchParams.get("worker");
  if (account.taskScope && !workerParam) {
    return new Response(JSON.stringify({ error: "This token requires ?worker=<its own worker id>" }), {
      status: 403,
      headers: { "Content-Type": "application/json" },
    });
  }
  if (workerParam && !(await isWorkerInCallerScope(workerParam, account))) {
    return new Response(JSON.stringify({ error: "Worker not found for this account" }), {
      status: 403,
      headers: { "Content-Type": "application/json" },
    });
  }

  // The transport is stateless, so this route names the client's session
  // itself: a request that echoes an id we minted for this account is that
  // session; any other gets a fresh id to echo from now on (Streamable HTTP
  // clients must), and is keyless itself, so a client that never echoes keeps
  // the keyless (account-wide) behaviour instead of stranding its claims.
  const incomingSessionId = req.headers.get(MCP_SESSION_ID_HEADER);
  const sessionKey = verifyMcpSessionId(incomingSessionId, account.id);
  const sessionIdToReturn = sessionKey ? incomingSessionId : mintMcpSessionId(account.id);

  // Any MCP request from a worker/admin session is liveness for the
  // interactive workers that session claimed (claim_task, runner = 'mcp');
  // without it the reaper judged them by runner rules and reaped live work
  // (friction 92866723). Runs after the response; best-effort.
  scheduleInteractiveTouch({
    accountId: account.id,
    userId: (account as { sessionUserId?: string }).sessionUserId ?? null,
    sessionKey,
    level: account.level,
    initializeOnly: !sessionKey && (await isInitializeOnlyRequest(req)),
  });
  // A person's OAuth session (an API key or task token has no session user)
  // counts toward DAU; see lib/active-days.ts.
  scheduleActiveDay((account as { sessionUserId?: string }).sessionUserId ?? null, 'mcp');

  // Create per-request API wrapper, server, and transport
  const selfOrigin = resolveSelfOrigin(req);
  if (!selfOrigin) return selfOriginUnconfiguredResponse();
  const api = createApi(selfOrigin, apiKey, signInteractiveSession({
    accountId: account.id,
    userId: (account as { sessionUserId?: string }).sessionUserId ?? null,
    sessionKey,
  }));
  const accountLevel = account.level as 'trigger' | 'worker' | 'admin' || 'worker';
  const appBaseUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://buildd.dev';
  const dataClass = await resolveWorkspaceDataClass(workspaceId);
  const isSensitive = dataClass === 'sensitive';
  // Group tools for every session, except a runner worker whose runner
  // predates them (no CAPABILITY_MCP_GROUP_TOOLS on its heartbeat).
  const toolSurface = mcpToolSurfaceFor({
    workerParam,
    runnerSupportsGroupTools: workerParam ? await workerRunnerSupportsGroupTools(workerParam) : null,
  });
  const server = createMcpServer(api, accountLevel, workspaceId, repoParam || undefined, account.teamId, workerParam || undefined, account.authType, appBaseUrl, isSensitive, account.id, toolSurface, account.scopes, account.workspaceIds, isOrchestrationTaskToken(account), (account as { sessionUserId?: string }).sessionUserId ?? null,
    // Who is behind the call: personal roles need a person (mcp-tools.ts PERSONAL_ROLE_ACTIONS).
    account.taskScope ? 'task_token' : (account as { sessionUserId?: string }).sessionUserId ? 'person' : 'key');

  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // Stateless
    enableJsonResponse: true,
  });

  await server.connect(transport);

  try {
    const res = await transport.handleRequest(req);
    if (!sessionIdToReturn) return res;
    const headers = new Headers(res.headers);
    headers.set(MCP_SESSION_ID_HEADER, sessionIdToReturn);
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  } finally {
    await transport.close();
    await server.close();
  }
}

// ── Account-level grant sessions ────────────────────────────────────────────

/** What createMcpServer needs to serve an account-level grant session. */
interface GrantSessionOptions {
  /** list_workspaces: the grant's workspaces ∩ current membership. */
  listWorkspaces: () => Promise<WorkspaceListing[]>;
  /** Appended to the server instructions. */
  instructions: string;
  /** Returned for every tool call except list_workspaces, when set. */
  refusal?: ToolResult;
}

function grantJsonError(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/**
 * /api/mcp on an account-level grant token (docs/specs/auth-oauth-boundaries.md,
 * "Canonical MCP transport").
 *
 * The token names a grant, never a workspace. On every request the grant is
 * resolved to its workspaces ∩ the user's current team memberships, and the
 * request is served in exactly one of them:
 *  - the workspace a tool call names (params.workspaceId: UUID, owner/repo or
 *    name), matched among the granted workspaces only;
 *  - else the connection's `?workspace=` / `?repo=`, matched the same way;
 *  - else the workspace of the `?worker=` the session acts as;
 *  - else the only granted workspace;
 *  - else the granted workspace of the call's taskId, missionId or workerId.
 * Anything else is a structured refusal listing granted workspaces only.
 * The session then acts as that workspace's team account at the user's role
 * there, confined to that workspace, and every internal self-call carries the
 * same binding, so the REST routes see the same one-workspace session. A
 * read-only grant is a read-scoped session. An agent grant has no person.
 */
async function handleGrantMcpRequest(req: Request, jwt: string): Promise<Response> {
  const claims = await verifyAccessTokenAnyAudience(jwt);
  if (!claims || !isGrantClaims(claims)) return unauthorizedResponse("Invalid access token");
  // Cached with what it reaches (lib/caller-cache.ts), cleared when the grant,
  // a membership or a granted workspace changes.
  const grant = await resolveCallerGrant(claims);
  if (!grant || !grant.grantId || grant.workspaces.length === 0) return unauthorizedResponse("Invalid access token");
  const grantId = grant.grantId;
  const choices = (await cachedCaller(
    `grant-choices:${grantId}:${grant.userId}:${grant.workspaces.map((w) => `${w.workspaceId}=${w.role ?? ''}`).join(',')}`,
    async () => {
      const c = await describeGrantWorkspaces(grant);
      return c.length ? c : null;
    },
    { known: [callerDep.grant(grantId), callerDep.user(grant.userId), ...grant.workspaces.map((w) => callerDep.workspace(w.workspaceId))] },
  )) ?? [];
  if (choices.length === 0) return unauthorizedResponse("Invalid access token");

  const url = new URL(req.url);

  // The connection's own default, if its URL names one.
  const connectionRef = url.searchParams.get("workspace") || url.searchParams.get("repo");
  let connectionDefault: GrantWorkspaceChoice | null = null;
  if (connectionRef) {
    const r = resolveGrantWorkspaceRef(choices, connectionRef);
    if (r.kind !== 'ok') return grantJsonError(r.kind === 'ambiguous' ? 400 : 403, JSON.parse(grantWorkspaceRefusal(r).content[0].text));
    connectionDefault = r.workspace;
  }

  // A `?worker=` must be in a granted workspace; its workspace is the default.
  const workerParam = url.searchParams.get("worker");
  if (workerParam) {
    const w = isUuid(workerParam) ? await workerIdentity(workerParam) : null;
    const ws = w?.workspaceId ? choices.find((c) => c.workspaceId === w.workspaceId) : undefined;
    if (!ws || (connectionDefault && connectionDefault.workspaceId !== ws.workspaceId)) {
      return grantJsonError(403, { error: "Worker not found for this account" });
    }
    connectionDefault = ws;
  }

  // The tool calls in this request, and the one workspace they act in.
  let body: unknown = undefined;
  if (req.method === "POST") {
    try { body = await req.clone().json(); } catch { body = undefined; }
  }
  const messages: JsonRpcMessage[] = Array.isArray(body) ? body : body && typeof body === 'object' ? [body as JsonRpcMessage] : [];
  const calls = messages.filter((m) => m?.method === 'tools/call');

  let target: GrantWorkspaceChoice | null = connectionDefault ?? (choices.length === 1 ? choices[0] : null);
  let refusal: ToolResult | undefined;
  const targets = new Set<string>();
  for (const call of calls) {
    const args = call.params?.arguments;
    if (args?.action === 'list_workspaces') continue;
    // A create has no workspace yet: it names a team the grant reaches, and
    // acts through a granted workspace in that team (the route creates in
    // that workspace's team only).
    const create = grantCreateTarget(args, choices, connectionDefault);
    if (create) {
      if (create.kind === 'refused') { refusal = create.result; break; }
      targets.add(create.workspace.workspaceId);
      target = create.workspace;
      continue;
    }
    const { ref, holder } = callWorkspaceRef(args);
    let r: GrantWorkspaceResolution = ref
      ? resolveGrantWorkspaceRef(choices, ref)
      : connectionDefault ? { kind: 'ok', workspace: connectionDefault } : resolveGrantWorkspaceRef(choices, null);
    // No workspace named, but a full task, mission or worker id: that id
    // names its workspace, if it is one the grant covers.
    if (r.kind === 'required') {
      const subject = await callSubjectWorkspace(args, choices);
      if (subject) r = { kind: 'ok', workspace: subject };
    }
    if (r.kind !== 'ok') { refusal = grantWorkspaceRefusal(r, { tool: call.params?.name, args }); break; }
    // Downstream sees the resolved id, never the name: no second, wider
    // name lookup can happen behind this one.
    if (holder && holder.workspaceId !== r.workspace.workspaceId) holder.workspaceId = r.workspace.workspaceId;
    targets.add(r.workspace.workspaceId);
    target = r.workspace;
  }
  if (!refusal && targets.size > 1) {
    refusal = { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: 'workspace_conflict', message: 'One request can act in one workspace. Send these calls separately.' }) }] };
  }

  const listWorkspaces = async () => choices.map(toListing);
  const teamCount = new Set(choices.map((c) => c.teamId)).size;
  const readOnly = !grant.scopes.includes('write');
  const instructions = `**Account-level connection:** reaches ${choices.length} workspace${choices.length === 1 ? '' : 's'}${teamCount > 1 ? ` across ${teamCount} teams` : ''}${readOnly ? ', read only' : ''}, as ${grant.actsAs === 'agent' ? 'your agent (person-only actions are refused)' : 'you'}. `
    + (choices.length > 1 && !connectionDefault
      ? 'Call `list_workspaces`, then pass workspaceId (name, owner/repo or UUID, e.g. workspaceId: "my-repo") on every other call: a top-level argument of `recall` and `learn`, inside params on buildd_* tools (a full taskId, missionId or workerId names its own); a call without one is refused with the choices, never routed to a default.'
      : `Calls act in "${(connectionDefault ?? choices[0]).name}" unless they pass another workspaceId.`);

  const appBaseUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://buildd.dev';
  const incomingSessionId = req.headers.get(MCP_SESSION_ID_HEADER);
  // A grant session spans teams, so its session id is bound to the grant,
  // not to one team's account.
  const sessionBinding = `grant:${grant.grantId}`;
  const sessionKey = verifyMcpSessionId(incomingSessionId, sessionBinding);
  const sessionIdToReturn = sessionKey ? incomingSessionId : mintMcpSessionId(sessionBinding);
  const toolSurface = mcpToolSurfaceFor({
    workerParam,
    runnerSupportsGroupTools: workerParam ? await workerRunnerSupportsGroupTools(workerParam) : null,
  });
  const principal: ActionContext['principal'] = grant.actsAs === 'person' ? 'person' : 'key';

  const selfOrigin = resolveSelfOrigin(req);
  if (!selfOrigin) return selfOriginUnconfiguredResponse();

  let server: Server;
  if (target && !refusal) {
    // The grant reaches this workspace (granted ∩ membership, above), so a
    // missing session means its team has no session account yet: one joined
    // after connecting. Provision it and retry, rather than answer 401, which
    // a client reads as signed out of every workspace on the connection.
    let account = await authenticateGrantSession(jwt, target.workspaceId);
    if (!account && await ensureTeamSessionAccount(grant.userId, target.teamId)) {
      account = await authenticateGrantSession(jwt, target.workspaceId);
    }
    if (!account) return unauthorizedResponse("Invalid access token");
    if (workerParam && !(await isWorkerInCallerScope(workerParam, account))) {
      return grantJsonError(403, { error: "Worker not found for this account" });
    }
    const sessionUserId = (account as { sessionUserId?: string }).sessionUserId ?? null;
    // Interactive claims and their liveness belong to the user behind the
    // connection, person or agent: an agent grant has no session user, but
    // its claims are its connecting user's (lib/worker-owner.ts).
    const claimUserId = claimingUserId(account);
    scheduleInteractiveTouch({ accountId: account.id, userId: claimUserId, sessionKey, level: account.level });
    scheduleActiveDay(claimUserId, 'mcp');
    const api = createApi(selfOrigin, jwt, signInteractiveSession({ accountId: account.id, userId: claimUserId, sessionKey }), target.workspaceId);
    const isSensitive = (await resolveWorkspaceDataClass(target.workspaceId)) === 'sensitive';
    server = createMcpServer(api, account.level as 'worker' | 'admin', target.workspaceId, undefined, account.teamId, workerParam || undefined, 'oauth', appBaseUrl, isSensitive, account.id, toolSurface, account.scopes, account.workspaceIds, false, sessionUserId, principal, { listWorkspaces, instructions });
  } else {
    // Discovery only: initialize, tools/list, list_workspaces, or a refused
    // call. No workspace is bound, so a self-call here authenticates as nothing.
    const level = choices.some((c) => c.level === 'admin') ? 'admin' : 'worker';
    const api = createApi(selfOrigin, jwt, null);
    server = createMcpServer(api, level, undefined, undefined, undefined, workerParam || undefined, 'oauth', appBaseUrl, false, undefined, toolSurface, grantTokenScopes(grant.scopes), choices.map((c) => c.workspaceId), false, null, principal, { listWorkspaces, instructions, refusal: refusal ?? (calls.length > 0 ? grantWorkspaceRefusal({ kind: 'required', choices }, { tool: calls[0].params?.name, args: calls[0].params?.arguments }) : undefined) });
  }

  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    const res = await transport.handleRequest(req, body !== undefined ? { parsedBody: body } : undefined);
    if (!sessionIdToReturn) return res;
    const headers = new Headers(res.headers);
    headers.set(MCP_SESSION_ID_HEADER, sessionIdToReturn);
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  } finally {
    await transport.close();
    await server.close();
  }
}


// ── Next.js Route Handlers ───────────────────────────────────────────────────

export async function GET(req: Request): Promise<Response> {
  // A connector setup check (claude.ai's "Add custom connector") probes with a
  // plain GET before signing in; it needs the same OAuth challenge a POST gets
  // to find out how this server signs in. A bare 405 reads as "couldn't check".
  if (!extractBearerToken(req)) return unauthorizedResponse("Missing Authorization header");
  // Stateless server — no SSE notifications to push.
  // Returning 405 stops MCP clients from polling the SSE endpoint
  // (which otherwise reconnects every ~1s on serverless, burning invocations).
  return new Response("SSE not supported on stateless server", { status: 405 });
}

// Next would derive HEAD from GET anyway; it is explicit so the challenge a
// reachability probe sees is pinned by a test, not by framework behaviour.
export async function HEAD(req: Request): Promise<Response> {
  const res = await GET(req);
  return new Response(null, { status: res.status, headers: res.headers });
}

export async function POST(req: Request): Promise<Response> {
  try {
    return await handleMcpRequest(req);
  } finally {
    // Read-your-writes for writes an in-process tool made (spec 3ef37387 R-20);
    // tool calls that go through an API route settle in that route.
    await settleWorkChanges();
  }
}

export async function DELETE(req: Request): Promise<Response> {
  return handleMcpRequest(req);
}
