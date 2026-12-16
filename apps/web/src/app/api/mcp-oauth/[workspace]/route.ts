/**
 * OAuth-protected Streamable HTTP MCP server.
 *
 * URL: /api/mcp-oauth/<workspaceId>
 *
 * Differences from the API-key-based /api/mcp:
 *  - Bearer is an OAuth 2.1 JWT (issued via /api/oauth/authorize+token), not a `bld_*` key.
 *  - Workspace is bound by the URL path, not a query string. The JWT's
 *    `workspace_id` claim is validated against the path — mismatched tokens
 *    are rejected (so a token for workspace A can't be replayed against B).
 *  - The session acts at the level authenticateApiKey resolves from the
 *    caller's current team role (owner|admin → admin, member → worker), the
 *    same level internal self-calls get. A caller no longer on the team is 401.
 *  - Internal HTTP self-calls forward the same JWT bearer; the api-auth helper
 *    accepts it transparently.
 *
 * Returns RFC 9728-compliant `WWW-Authenticate` with a resource_metadata hint
 * on 401 so claude.ai can autodiscover the authorization server.
 */
export const maxDuration = 120;

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { db } from '@buildd/core/db';
import { workspaces } from '@buildd/core/db/schema';
import { eq } from 'drizzle-orm';
import { memberHasRepoAccess, memberRepoAccessMessage } from '@/lib/member-repo-access';
import {
  handleBuilddAction,
  handleMemoryAction,
  handleRecallAction,
  handleLearnAction,
  recallToolDefinition,
  learnToolDefinition,
  allActions as allActionsList,
  memoryActions,
  buildToolDescription,
  buildParamsDescription,
  buildMemoryDescription,
  type ApiFn,
  type ActionContext,
} from '@buildd/core/mcp-tools';
import { afterResponseMemoryLedger } from '@/lib/memory-ledger';
import { memoryDeciderFor } from '@/lib/memory-decisions';
import { PgVectorStore, getVoyageEmbedder, getVoyageReranker } from '@buildd/core/knowledge-store';
import { resolveMemoryProjectKey } from '@buildd/core/memory-scope';
import { verifyAccessToken } from '@/lib/oauth/tokens';
import { MCP_SESSION_ID_HEADER, mintMcpSessionId, verifyMcpSessionId } from '@/lib/interactive-session';
import { authenticateApiKey } from '@/lib/api-auth';
import { cachedCaller, callerDep } from '@/lib/caller-cache';
import { scheduleInteractiveTouch, isInitializeOnlyRequest } from '@/lib/interactive-worker-liveness';
import { scheduleActiveDay } from '@/lib/active-days';
import { INTERACTIVE_SESSION_HEADER, signInteractiveSession } from '@/lib/interactive-session';
import { resolveSelfOrigin, selfOriginUnconfiguredResponse } from '@/lib/self-origin';
import { getIssuer } from '@/lib/oauth/config';
import { LEGACY_ENDPOINT_NOTICE, boundWorkspaceMismatch, deprecationHeaders } from '@/lib/mcp-grant-session';
import { getMemoryStoreForTeam as getMemoryClientForTeam } from '@/lib/memory-helper';
import { isUuid } from '@/lib/uuid';
import { resolveLinkedDocsWorkspaces } from '@/lib/linked-knowledge';
import { sqlWhere } from '@buildd/core/db/relational-sql';
import { builddServerInfo } from '@/lib/mcp-server-info';

function extractBearer(req: Request): string | null {
  const auth = req.headers.get('authorization');
  if (!auth?.startsWith('Bearer ')) return null;
  return auth.slice(7);
}

function unauthorized(workspace: string) {
  // RFC 9728: point claude.ai at the workspace-scoped resource metadata so it
  // can autodiscover the authorization server without static configuration.
  const resourceMetadata = `${getIssuer()}/.well-known/oauth-protected-resource/api/mcp-oauth/${workspace}`;
  return new Response('Unauthorized', {
    status: 401,
    headers: {
      'WWW-Authenticate': `Bearer realm="buildd", resource_metadata="${resourceMetadata}"`,
    },
  });
}

/**
 * See createApi in /api/mcp: `baseUrl` is this server's own origin
 * (lib/self-origin.ts), `interactiveMarker` the server-signed session marker.
 */
function createApi(baseUrl: string, jwt: string, interactiveMarker?: string | null): ApiFn {

  return async (endpoint, options = {}) => {
    const response = await fetch(`${baseUrl}${endpoint}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${jwt}`,
        ...(interactiveMarker ? { [INTERACTIVE_SESSION_HEADER]: interactiveMarker } : {}),
        ...options.headers,
      },
    });
    if (!response.ok) {
      const error = await response.text();
      throw new Error(`API error: ${response.status} - ${error}`);
    }
    return response.json();
  };
}

type SessionLevel = 'trigger' | 'worker' | 'admin';

function forbiddenForLevel(action: string, level: SessionLevel) {
  return {
    content: [{
      type: 'text' as const,
      text: JSON.stringify({
        error: 'forbidden',
        reason: `action '${action}' requires admin token level`,
        tokenLevel: level,
        requiredLevel: 'admin',
      }),
    }],
    isError: true,
  };
}

function createMcpServer(api: ApiFn, workspaceId: string, accountTeamId: string, level: SessionLevel, isSensitive?: boolean, project?: string, linkedDocsWorkspaceIds: string[] = [], codeAccessRefusal?: () => Promise<string | null>) {
  const actions = [...allActionsList];

  const embedder = getVoyageEmbedder();
  const ctx: ActionContext = {
    // Memory reads record their use after the response, not in a promise
    // the platform may freeze.
    memoryLedger: afterResponseMemoryLedger,
    // Jev keep/type/update on memory writes; fails open to today's rules.
    memoryDecider: memoryDeciderFor(null),
    workspaceId,
    teamId: accountTeamId,
    getWorkspaceId: async () => workspaceId,
    getLevel: async () => level,
    // An OAuth session is always a signed-in person (its personal roles).
    principal: 'person',
    knowledgeStore: new PgVectorStore(embedder, getVoyageReranker(), { caller: 'mcp_oauth' }),
    embedder,
  };

  const server = new Server(
    { name: 'buildd', version: builddServerInfo('').version },
    {
      capabilities: { tools: {} },
      instructions: `Before acting on buildd tasks or Living Specs, call \`buildd\` action "help", params {"topic":"living-specs"} ({} lists topics).

Buildd MCP (OAuth) — scoped to workspace ${workspaceId}.

Tools:
- \`buildd\`: task coordination + scheduling. Available actions: ${actions.join(', ')}
- \`recall\` (read knowledge) / \`learn\` (write knowledge) — preferred over buildd_memory.
- \`buildd_memory\`: DEPRECATED. Kept for compatibility; use recall/learn instead.

Workspace is bound to this connector — pass workspaceId only when overriding (rare).

${LEGACY_ENDPOINT_NOTICE}`,
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const tools: object[] = [
      {
        name: 'buildd',
        description: buildToolDescription(actions),
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
        inputSchema: {
          type: 'object' as const,
          properties: {
            action: {
              type: 'string' as const,
              description: `Action to perform: ${actions.join(', ')}, help (params {topic} for workflow guidance, {action} for one action's docs)`,
              enum: [...actions, 'help'],
            },
            params: {
              type: 'object' as const,
              description: buildParamsDescription(actions),
            },
          },
          required: ['action'],
        },
      },
    ];

    if (!isSensitive) {
      tools.push({
        name: 'buildd_memory',
        description: `DEPRECATED — use recall (read) and learn (write) instead. Kept for compatibility. Actions: ${[...memoryActions].join(', ')}`,
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
        inputSchema: {
          type: 'object' as const,
          properties: {
            action: {
              type: 'string' as const,
              description: `Action: ${[...memoryActions].join(', ')}`,
              enum: [...memoryActions],
            },
            params: {
              type: 'object' as const,
              description: buildMemoryDescription(memoryActions),
            },
          },
          required: ['action'],
        },
      });
      tools.push(recallToolDefinition, learnToolDefinition);
    }

    return { tools };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    try {
      if (name === 'buildd') {
        const action = args?.action as string;
        const params = (args?.params || {}) as Record<string, unknown>;

        if (action === 'register_skill' && (params.filePath || params.repo)) {
          return {
            content: [{ type: 'text' as const, text: 'Error: filePath and repo params are not supported in the remote MCP server (no filesystem access). Use the content param instead.' }],
            isError: true,
          };
        }

        // Admin-only knowledge management ops (moved from buildd_memory)
        if (action === 'consolidate_knowledge' || action === 'memory_delete') {
          if (level !== 'admin') return forbiddenForLevel(action, level);
          const memClient = await getMemoryClientForTeam(workspaceId, accountTeamId);
          if (!memClient && action === 'memory_delete') {
            return { content: [{ type: 'text' as const, text: 'Memory store unavailable — team could not be resolved.' }], isError: true };
          }
          const embedder = getVoyageEmbedder();
          const knowledgeStore = new PgVectorStore(embedder, getVoyageReranker(), { caller: 'mcp_oauth' });
          return await handleMemoryAction(memClient, action === 'memory_delete' ? 'delete' : 'consolidate_knowledge', params, {
            workspaceId,
            teamId: accountTeamId,
            knowledgeStore,
            embedder,
          });
        }

        return await handleBuilddAction(api, action, params, ctx);
      }
      if (name === 'buildd_memory') {
        // Defense-in-depth: gate even if tool was called despite being absent from
        // ListTools response for sensitive workspaces.
        if (isSensitive) {
          return { content: [{ type: 'text' as const, text: 'Error: buildd_memory is not available in sensitive workspaces.' }], isError: true };
        }
        const action = args?.action as string;
        const params = (args?.params || {}) as Record<string, unknown>;

        const memClient = await getMemoryClientForTeam(workspaceId, accountTeamId);
        if (!memClient) {
          return { content: [{ type: 'text' as const, text: 'Memory store unavailable — team could not be resolved.' }], isError: true };
        }
        return await handleMemoryAction(memClient, action, params, {
          ...ctx,
          project,
          isSensitive,
          ...(linkedDocsWorkspaceIds.length > 0 ? { linkedDocsWorkspaceIds } : {}),
          ...(codeAccessRefusal ? { codeAccessRefusal } : {}),
        });
      }
      if (name === 'recall' || name === 'learn') {
        // Defense-in-depth: gate even if the tool was called despite being absent
        // from the ListTools response for sensitive workspaces.
        if (isSensitive) {
          return { content: [{ type: 'text' as const, text: `Error: ${name} is not available in sensitive workspaces.` }], isError: true };
        }
        const memClient = await getMemoryClientForTeam(workspaceId, accountTeamId);
        if (!memClient) {
          return { content: [{ type: 'text' as const, text: 'Memory store unavailable — team could not be resolved.' }], isError: true };
        }
        // No multi-workspace guard here (unlike /api/mcp): this endpoint pins the
        // workspace in its URL path and the JWT claim is checked against it, so
        // the workspace can never be ambiguous.
        // The schema offers workspaceId; here it can only name the pinned one.
        if (typeof args?.workspaceId === 'string' && args.workspaceId.trim()) {
          const mismatch = await boundWorkspaceMismatch(args.workspaceId, workspaceId);
          if (mismatch) return mismatch;
        }
        const memCtx = { ...ctx, project, isSensitive, ...(linkedDocsWorkspaceIds.length > 0 ? { linkedDocsWorkspaceIds } : {}), ...(codeAccessRefusal ? { codeAccessRefusal } : {}) };
        const memArgs = (args || {}) as Record<string, unknown>;
        return name === 'recall'
          ? await handleRecallAction(memClient, memArgs, memCtx)
          : await handleLearnAction(memClient, memArgs, memCtx);
      }
      throw new Error(`Unknown tool: ${name}`);
    } catch (error) {
      return {
        content: [{ type: 'text' as const, text: `Error: ${error instanceof Error ? error.message : 'Unknown error'}` }],
        isError: true,
      };
    }
  });

  return server;
}

async function handle(req: Request, workspace: string): Promise<Response> {
  const jwt = extractBearer(req);
  if (!jwt) return unauthorized(workspace);

  const claims = await verifyAccessToken(jwt, workspace);
  if (!claims) return unauthorized(workspace);

  // Resolve the session exactly as internal self-calls will: team membership
  // is required and the level comes from the caller's team role.
  const account = await authenticateApiKey(jwt);
  if (!account) return unauthorized(workspace);
  const level = (account.level as SessionLevel) || 'worker';
  // Liveness for this session's interactive (claim_task) workers; see
  // lib/interactive-worker-liveness.ts. After the response; best-effort.
  // Same session echo as /api/mcp: a request carrying an id we minted is that
  // session, so its touch reaches only its own claims; any other gets a fresh
  // id to echo. Without this every OAuth session of a user was one identity
  // and the busiest kept every abandoned claim alive.
  const sessionKey = verifyMcpSessionId(req.headers.get(MCP_SESSION_ID_HEADER), account.id);
  const sessionIdToReturn = sessionKey ? req.headers.get(MCP_SESSION_ID_HEADER) : mintMcpSessionId(account.id);
  scheduleInteractiveTouch({
    accountId: account.id,
    userId: (account as { sessionUserId?: string }).sessionUserId ?? claims.sub ?? null,
    sessionKey,
    level,
    initializeOnly: !sessionKey && (await isInitializeOnlyRequest(req)),
  });
  scheduleActiveDay((account as { sessionUserId?: string }).sessionUserId ?? claims.sub ?? null, 'mcp');

  // Verify workspace exists and grab its team for memory routing. Cached for
  // at most 60 s and cleared when the workspace changes (lib/caller-cache.ts).
  const ws = await cachedCaller(`ws-row:${workspace}`, () => db.query.workspaces.findFirst({
    where: sqlWhere(eq(workspaces.id, workspace)),
    columns: { id: true, teamId: true, dataClass: true, repo: true, name: true },
  }), { known: [callerDep.workspace(workspace)] });
  if (!ws) return new Response('Workspace not found', { status: 404 });

  const selfOrigin = resolveSelfOrigin(req);
  if (!selfOrigin) return selfOriginUnconfiguredResponse();
  const api = createApi(selfOrigin, jwt, signInteractiveSession({
    accountId: account.id,
    userId: (account as { sessionUserId?: string }).sessionUserId ?? claims.sub ?? null,
    sessionKey,
  }));
  const isSensitive = (ws.dataClass as string) === 'sensitive';
  // Same project key /api/mcp resolves, so `learn` writes land in the same
  // scope from either transport. None (memory closed) for a sensitive
  // workspace or one whose key a sensitive workspace in the team shares.
  const project = (await resolveMemoryProjectKey(ws.id)) ?? undefined;
  const linkedDocsWorkspaceIds = isSensitive
    ? []
    : await resolveLinkedDocsWorkspaces({
        workspaceId: ws.id,
        account: {
          id: account.id,
          teamId: account.teamId,
          workspaceIds: account.workspaceIds,
          sessionUser: !!(account as { sessionUserId?: string }).sessionUserId,
        },
      });
  // The opt-in GitHub repo check for the person behind this session
  // (lib/member-repo-access.ts): closes the code corpus when they fail it.
  const repoAccessUserId = (account as { sessionUserId?: string }).sessionUserId ?? claims.sub ?? null;
  const codeAccessRefusal = repoAccessUserId
    ? async () => {
        const r = await memberHasRepoAccess(repoAccessUserId, ws.id);
        return r.allowed ? null : memberRepoAccessMessage(r);
      }
    : undefined;
  const server = createMcpServer(api, workspace, ws.teamId, level, isSensitive, project, linkedDocsWorkspaceIds, codeAccessRefusal);

  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);

  try {
    const res = await transport.handleRequest(req);
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(deprecationHeaders())) headers.set(k, v);
    if (sessionIdToReturn) headers.set(MCP_SESSION_ID_HEADER, sessionIdToReturn);
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  } finally {
    await transport.close();
    await server.close();
  }
}

export async function GET() {
  // Stateless: no SSE. 405 prevents claude.ai from polling forever.
  return new Response('SSE not supported on stateless server', { status: 405 });
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ workspace: string }> },
) {
  const { workspace } = await params;
  if (!isUuid(workspace)) {
    return new Response('Workspace not found', { status: 404 });
  }
  return handle(req, workspace);
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ workspace: string }> },
) {
  const { workspace } = await params;
  if (!isUuid(workspace)) {
    return new Response('Workspace not found', { status: 404 });
  }
  return handle(req, workspace);
}
