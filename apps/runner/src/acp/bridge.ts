/**
 * `buildd acp`: this machine's buildd runner as an ACP agent, so an ACP client
 * (T3 Code: Settings -> Providers -> Local ACP command) shows buildd workers as
 * threads you can follow, answer, steer, pause and stop.
 *
 * The bridge never runs an agent. The runner keeps doing that, with every
 * guarantee it already has (sandbox, budgets, MCP config, PR flow, reporting
 * to the buildd server). The bridge only reads the runner's worker state and
 * relays a person's actions through the runner's socket, the same way
 * `buildd top` does (top/client.ts, runner-socket.ts WORKER_ACTIONS).
 *
 * Session id = worker id. Threads are opened by importing a worker from
 * `session/list`. A turn lasts while the worker is `working`; it ends when the
 * worker finishes, fails or waits for you, and the reply you type next goes to
 * the right place (answer / message / follow-up, translate.ts replyRoute).
 */
import type { PublicWorker } from '../public-worker';
import { DEFAULT_SERVER } from '../server-url';
import { DEFERRAL_WORDS } from '../top/state';
import {
  BRIDGE_COMMANDS,
  MessageCursor,
  isSettled,
  parseCommand,
  pausedForUpdate,
  replyRoute,
  settledText,
  textUpdate,
  usageOf,
  waitKey,
  waitingForm,
  type SessionUpdate,
} from './translate';

const ATTEMPT_LABEL = { ci: 'CI fix', reviewer: 'review', conflict: 'conflict fix' } as const;

export type WorkerActionName = 'answer' | 'message' | 'pause' | 'stop' | 'followup';

/** What the bridge needs from the runner (runner-port.ts implements it over the socket). */
export interface RunnerPort {
  listWorkers(): Promise<PublicWorker[]>;
  act(workerId: string, action: WorkerActionName, message?: string): Promise<{ status: number; body: unknown }>;
  /**
   * Called with each worker the runner broadcasts. Returns an unsubscribe.
   * `onSnapshot` gets the ids of every worker in a full list the runner sends
   * (the init frame on each (re)connect), so a turn can tell its worker is gone.
   */
  subscribe(onWorker: (worker: PublicWorker) => void, onSnapshot?: (ids: Set<string>) => void): () => void;
  /** The workspaces this runner's key reaches (`GET /api/workspaces`). */
  listWorkspaces(): Promise<BuilddWorkspace[]>;
  createTask(input:   { workspaceId: string; title: string; description: string; reserve?: boolean; context?: Record<string, unknown> } & BuilddTaskMeta): Promise<{ status: number; body: unknown }>;
  /** Claim a task onto this runner as a person would (`c` in top). */
  claim(taskId: string): Promise<{ status: number; body: unknown }>;
  /** The buildd server this runner talks to and its key's account id (`GET /api/config`), for links. */
  runnerInfo?(): Promise<{ server: string; accountId: string | null } | null>;
  /** The notes owed to a thread by tasks that remember it (`GET /api/tasks/thread-events`). */
  threadEvents?(threadId: string): Promise<ThreadNote[]>;
}

/** One event a task filed from this thread has reached; `key` is `<taskId>:<event>`. */
export interface ThreadNote { key: string; taskId: string; event: string; text: string }

/** Which notes a thread has been shown (acp/notes.ts persists it). */
export interface ShownNotes {
  has(threadId: string, key: string): boolean;
  add(threadId: string, key: string): void;
}

/** `_meta.buildd` on `session/new` or the first `session/prompt`: where the thread's task is filed. */
export interface BuilddTaskMeta {
  missionId?: string;
  roleSlug?: string;
  priority?: number;
  kind?: string;
}

function taskMetaFrom(params: unknown): BuilddTaskMeta {
  return taskMetaFromRaw((params as { _meta?: { buildd?: Record<string, unknown> } } | null)?._meta?.buildd);
}

function taskMetaFromRaw(raw: Record<string, unknown> | undefined): BuilddTaskMeta {
  if (!raw || typeof raw !== 'object') return {};
  const out: BuilddTaskMeta = {};
  if (typeof raw.missionId === 'string' && raw.missionId) out.missionId = raw.missionId;
  if (typeof raw.roleSlug === 'string' && raw.roleSlug) out.roleSlug = raw.roleSlug;
  if (typeof raw.priority === 'number' && Number.isFinite(raw.priority)) out.priority = raw.priority;
  if (typeof raw.kind === 'string' && raw.kind) out.kind = raw.kind;
  return out;
}

export interface BuilddWorkspace {
  id: string;
  name: string;
  repo?: string | null;
  teamName?: string | null;
}

/**
 * Which worker a client thread is. A thread opened from `session/list` is
 * named by its worker id; a thread the client started (`session/new`) has an
 * id of ours and is linked to the worker its first message created. The link
 * must outlive this process: a client restarts its agent freely, and a
 * forgotten link would turn a resent message into a second task.
 */
export interface SessionLinks {
  get(sessionId: string): string | null;
  set(sessionId: string, workerId: string): void;
  /** The client thread a worker was started from, if any. */
  sessionFor?(workerId: string): string | null;
}

export interface BridgeDeps {
  runner: RunnerPort;
  links: SessionLinks;
  /** Notes already shown; without it the bridge posts no thread notes. */
  shownNotes?: ShownNotes;
  notify(sessionId: string, update: SessionUpdate): void;
  /** Send a request to the client and await its result (ACP `elicitation/create`). */
  request?(method: string, params: unknown): Promise<any>;
  /** The main checkout a worktree belongs to, or null when it is not a git worktree. */
  repoRootOf(path: string): Promise<string | null>;
  /**
   * Names a project folder answers to (its folder name, `origin`'s repo and
   * owner/repo), lowercase. A finished worker keeps no path, only its
   * workspace name, and the client's folder may be a path this machine cannot
   * open (a Windows client talking to a runner in WSL).
   */
  projectNamesOf(cwd: string): Promise<string[]>;
  /**
   * Whether the client's project folder exists on this machine's filesystem.
   * Absent means "assume it does" (nothing changes). False marks a thread
   * remote: the client runs elsewhere (T3 over `ssh host buildd acp`), so its
   * checkout is not the one the task works in.
   */
  cwdExists?(cwd: string): boolean;
  /** The project's GitHub repo (`owner/name` from `origin`), or null when origin is not on GitHub. */
  githubRepoOf?(cwd: string): Promise<string | null>;
  /** This runner's display name, for a remote thread's first message. */
  runnerName?(): string;
  version: string;
  /** The runner version installed on disk now; differs from `version` once the runner updated under this process. */
  installedVersion?: () => string;
  /** How long to look for this runner's own worker after a refused claim (default 20 x 500ms). */
  ownWorkerWait?: { attempts: number; delayMs: number };
  /** How long a reply may go unanswered by the runner before the turn ends anyway. */
  settleGraceMs?: number;
  /** How long a turn keeps following a run paused for a runner update before it ends anyway (default 30 min). */
  updateFollowMs?: number;
  /** After an update pause, how long an error may stand before the turn ends on it (default 90s): the runner re-pauses a run that could not continue on the new version. */
  updateErrorGraceMs?: number;
}

export class RpcError extends Error {
  constructor(readonly code: number, message: string, readonly data?: unknown) {
    super(message);
  }
}

const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const PROTOCOL_VERSION = 1;

type StopReason = 'end_turn' | 'cancelled';

interface Session {
  workerId: string | null;
  /** The client's project folder: where a first message's task goes. */
  cwd: string | null;
  /** The client's folder is not on this machine, so its checkout never sees the task's changes. */
  remote?: boolean;
  cursor: MessageCursor;
  /** `_meta.buildd` the client gave this thread; passed to createTask. */
  taskMeta?: BuilddTaskMeta;
  /** Set while a prompt turn is open; calling it ends the turn as cancelled. */
  cancelTurn?: () => void;
}

const UPDATE_FOLLOW_TEXT = 'The runner paused this run to apply an update. It continues on its own afterwards, in the same session; this thread keeps following it. A message you send meanwhile is queued for it.';

const NEW_THREAD_TEXT = [
  'This thread has no buildd task yet. Describe the work and send it: that becomes a buildd task',
  'in this project, run on this machine. To open an existing one instead, use',
  'Settings → Providers → buildd → List sessions.',
].join('\n');

const TITLE_MAX = 120;

/** Blocks T3 Code adds around a message for an agent running inside T3: its tool rules, runtime notes, PR-linking rules. */
const CLIENT_ENVELOPE_BLOCKS = /<(t3_code_instructions|runtime_info|pull_request_linking)>[\s\S]*?<\/\1>/g;

/**
 * What the user typed. T3 Code sends `<user_request>…</user_request>` inside an
 * envelope of instructions meant for an agent that has T3's tools; a buildd
 * worker has none of them, and the envelope's first line became the task
 * title. Without the user_request wrapper, the envelope blocks are dropped and
 * the rest is kept, so any other client's text passes through unchanged.
 */
export function userTextFrom(text: string): string {
  const request = /<user_request>([\s\S]*?)<\/user_request>/.exec(text);
  const body = request ? request[1].trim() : text.replace(CLIENT_ENVELOPE_BLOCKS, '').trim();
  return dropDelegationRoleLine(body);
}

/**
 * Lines T3 puts in front of delegated text, each the whole first line:
 * a same-environment child thread's role line, and the relay note on a child
 * thread started in a linked environment. A new shape is one entry here.
 */
const T3_LEAD_LINES = [
  /^Act as the \S+ sub-agent for this task\.[ \t]*$/,
  /^\[T3 Code: this message came through T3 Code's tools, not from the user typing in this chat\.\][ \t]*$/,
];

function dropDelegationRoleLine(text: string): string {
  let body = text;
  for (;;) {
    const lines = body.split('\n');
    const first = lines[0].trim();
    if (!T3_LEAD_LINES.some(re => re.test(first))) return body;
    body = lines.slice(1).join('\n').trim();
  }
}

const DIRECTIVE_LINE = /^buildd:[ \t]+(\S.*)$/;

/**
 * An optional leading `buildd: mission=<id> role=<slug> priority=<n> kind=<kind>`
 * line, for clients (T3's delegation) that cannot send `_meta.buildd`. Parsed
 * with the same validation as `_meta.buildd`; the line is removed from the text.
 * A first line that is not this exact shape leaves the text untouched.
 */
export function directiveFrom(text: string): { text: string; meta: BuilddTaskMeta } {
  const lines = text.split('\n');
  const first = DIRECTIVE_LINE.exec(lines[0].trim());
  if (!first) return { text, meta: {} };
  const raw: Record<string, unknown> = {};
  for (const pair of first[1].split(/\s+/)) {
    const eq = pair.indexOf('=');
    if (eq <= 0) return { text, meta: {} };
    const key = pair.slice(0, eq).toLowerCase();
    const value = pair.slice(eq + 1);
    if (key === 'mission' || key === 'missionid') raw.missionId = value;
    else if (key === 'role' || key === 'roleslug') raw.roleSlug = value;
    else if (key === 'priority') raw.priority = value === '' ? NaN : Number(value);
    else if (key === 'kind') raw.kind = value;
    else return { text, meta: {} };
  }
  return { text: lines.slice(1).join('\n').trim(), meta: taskMetaFromRaw(raw) };
}

/**
 * A line that says who wrote the text, not what it asks: a whole-line bracketed
 * note naming the client and saying the message was not typed by the user
 * (`[T3 Code: the agent in T3 thread "…" sent this message, not the user.]`),
 * or a generic role opener. Matched by shape, so a reworded note still counts.
 */
function isAttributionLine(line: string): boolean {
  return (/^\[[^\]\n]*\bnot\b[^\]\n]*\buser\b[^\]\n]*\]$/i.test(line))
    || /^Act as the \S+ sub-agent for this task\.$/.test(line);
}

/**
 * First meaningful line, clipped: what the dashboard and queue show for the task.
 * A leading attribution note or generic opener is skipped (it stays in the
 * description); if nothing else is left, the first non-empty line is used.
 */
export function taskTitleFrom(text: string): string {
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const line = lines.find(l => !isAttributionLine(l)) ?? lines[0] ?? text.trim();
  return line.length > TITLE_MAX ? `${line.slice(0, TITLE_MAX - 1)}…` : line;
}

export class AcpBridge {
  private sessions = new Map<string, Session>();
  private grace: number;
  private updateFollow: number;
  private updateErrorGrace: number;
  /** The client renders ACP form elicitations (T3 Code shows them as its own question UI). */
  private canElicit = false;
  /** The client's own name from `initialize` clientInfo, kept to say who filed a task. */
  private clientName: string | null = null;

  constructor(private deps: BridgeDeps) {
    this.grace = deps.settleGraceMs ?? 30_000;
    this.updateFollow = deps.updateFollowMs ?? 30 * 60_000;
    this.updateErrorGrace = deps.updateErrorGraceMs ?? 90_000;
  }

  async handle(method: string, params: any): Promise<unknown> {
    switch (method) {
      case 'initialize':
        this.canElicit = !!params?.clientCapabilities?.elicitation?.form && !!this.deps.request;
        this.clientName = typeof params?.clientInfo?.name === 'string' ? params.clientInfo.name.trim().slice(0, 60) || null : null;
        return this.initialize();
      case 'authenticate': return {};
      case 'session/new': return this.newSession(params ?? {});
      case 'session/list': return this.listSessions(params ?? {});
      case 'session/load': return this.loadSession(params ?? {});
      case 'session/prompt': return this.prompt(params ?? {});
      case 'session/cancel': this.cancel(params ?? {}); return null;
      default: throw new RpcError(METHOD_NOT_FOUND, `buildd acp does not support ${method}`);
    }
  }

  private initialize() {
    return {
      protocolVersion: PROTOCOL_VERSION,
      agentCapabilities: {
        loadSession: true,
        promptCapabilities: { image: false, audio: false, embeddedContext: false },
        mcpCapabilities: { http: false, sse: false },
        sessionCapabilities: { list: {} },
      },
      authMethods: [],
      agentInfo: { name: 'buildd', title: 'buildd', version: this.deps.version },
    };
  }

  private newSession(params: { cwd?: string }) {
    const sessionId = `new-${crypto.randomUUID()}`;
    const remote = !!params.cwd && this.deps.cwdExists?.(params.cwd) === false;
    this.sessions.set(sessionId, { workerId: null, cwd: params.cwd ?? null, ...(remote ? { remote } : {}), cursor: new MessageCursor(), taskMeta: taskMetaFrom(params) });
    return { sessionId };
  }

  private async listSessions(params: { cwd?: string | null }) {
    const workers = await this.deps.runner.listWorkers();
    const wanted = params.cwd ? normalize(params.cwd) : null;
    let names: string[] | null = null;
    const sessions = [];
    for (const w of workers) {
      if (!w.id) continue;
      const where = w.worktreePath ?? w.sessionCwd ?? null;
      // Never filtered out: a worker buildd started itself (mission task, review or
      // CI-fix attempt) has no client thread, and the client's project folder says
      // nothing about it. The folder only decides which cwd the entry is filed under.
      let inProject = false;
      if (wanted) {
        inProject = where !== null && (await this.belongsTo(where, wanted));
        if (!inProject) {
          names ??= (await this.deps.projectNamesOf(params.cwd!).catch(() => [])).map(n => n.toLowerCase());
          inProject = !!w.workspaceName && names.includes(w.workspaceName.toLowerCase());
        }
      }
      const cwd = inProject ? params.cwd! : (where ?? params.cwd ?? null);
      if (!cwd) continue;
      const attempt = w.attemptKind ? ATTEMPT_LABEL[w.attemptKind] : null;
      const title = w.taskTitle ?? w.id;
      sessions.push({
        // A worker started from a client thread is listed as that thread, so the
        // client finds it already imported instead of offering a duplicate.
        sessionId: this.deps.links.sessionFor?.(w.id) ?? w.id,
        cwd,
        title: attempt ? `${title} (${attempt})` : title,
        updatedAt: w.lastActivity ? new Date(w.lastActivity).toISOString() : null,
        _meta: { buildd: {
          taskId: w.taskId ?? null,
          status: w.status,
          missionId: w.missionId ?? null,
          workspace: w.workspaceName ?? null,
          worktree: where,
          branch: w.branch ?? null,
        } },
      });
    }
    sessions.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
    return { sessions };
  }

  private async belongsTo(path: string, projectRoot: string): Promise<boolean> {
    const p = normalize(path);
    if (p === projectRoot || p.startsWith(`${projectRoot}/`)) return true;
    const root = await this.deps.repoRootOf(path).catch(() => null);
    return root !== null && normalize(root) === projectRoot;
  }

  private async loadSession(params: { sessionId?: string; cwd?: string }) {
    const sessionId = params.sessionId;
    if (!sessionId) throw new RpcError(INVALID_PARAMS, 'sessionId required');
    const workerId = this.workerIdFor(sessionId);
    const commands = {
      sessionUpdate: 'available_commands_update',
      availableCommands: BRIDGE_COMMANDS.map(c => ({ name: c.name, description: c.description })),
    };
    if (workerId === null) {
      // A thread the client started that never got its task: still a new thread.
      this.sessions.set(sessionId, { workerId: null, cwd: params.cwd ?? null, cursor: new MessageCursor() });
      this.emit(sessionId, commands);
      return {};
    }
    const worker = await this.findWorker(workerId);
    if (!worker) throw new RpcError(INVALID_PARAMS, `worker ${workerId} is not on this runner`);
    const session: Session = { workerId, cwd: params.cwd ?? null, cursor: new MessageCursor() };
    this.sessions.set(sessionId, session);
    for (const u of session.cursor.next(worker.messages, { live: false })) this.emit(sessionId, u);
    this.emit(sessionId, commands);
    const line = settledText(worker);
    if (line && worker.status === 'waiting') this.emit(sessionId, textUpdate(line));
    return {};
  }

  /** The worker a session id names: a linked thread's worker, else the id itself (an imported worker). */
  private workerIdFor(sessionId: string): string | null {
    const linked = this.deps.links.get(sessionId);
    if (linked) return linked;
    return sessionId.startsWith('new-') ? null : sessionId;
  }

  /**
   * Notes first: what the thread's tasks did since it was last shown (started, a question,
   * a PR, finished, failed). T3 has no way for a local process to post a passive message
   * into a thread, so they ride the next turn. Notes this turn already showed live are
   * marked shown afterwards, so they are not repeated.
   */
  private async prompt(params: { sessionId?: string; _meta?: unknown; prompt?: Array<{ type: string; text?: string }> }) {
    const sessionId = params.sessionId;
    if (!sessionId) throw new RpcError(INVALID_PARAMS, 'sessionId required');
    await this.flushNotes(sessionId);
    try {
      return await this.promptTurn(params);
    } finally {
      // Only the task this turn followed live has shown its notes; a note for any other
      // task stays unmarked, so the next turn's leading flush shows it.
      const wid = this.sessions.get(sessionId)?.workerId;
      const followed = wid ? (await this.findWorker(wid).catch(() => null))?.taskId : null;
      if (followed) await this.flushNotes(sessionId, { quietTaskId: followed });
    }
  }

  private async flushNotes(sessionId: string, opts: { quietTaskId?: string } = {}): Promise<void> {
    const { shownNotes } = this.deps;
    if (!shownNotes || !this.deps.runner.threadEvents) return;
    try {
      for (const n of await this.deps.runner.threadEvents(sessionId)) {
        if (shownNotes.has(sessionId, n.key)) continue;
        if (opts.quietTaskId !== undefined && n.taskId !== opts.quietTaskId) continue;
        shownNotes.add(sessionId, n.key);
        if (opts.quietTaskId === undefined) this.emit(sessionId, textUpdate(n.text));
      }
    } catch { /* a note we cannot fetch now is fetched next turn */ }
  }

  private async promptTurn(params: { sessionId?: string; _meta?: unknown; prompt?: Array<{ type: string; text?: string }> }) {
    const sessionId = params.sessionId;
    if (!sessionId) throw new RpcError(INVALID_PARAMS, 'sessionId required');
    const session = this.sessions.get(sessionId) ?? this.adopt(sessionId);
    let text = userTextFrom((params.prompt ?? []).filter(b => b.type === 'text').map(b => b.text ?? '').join('\n'));

    if (!session.workerId) {
      const directive = directiveFrom(text);
      text = directive.text;
      // `_meta.buildd` wins over the in-text directive.
      session.taskMeta = { ...directive.meta, ...session.taskMeta, ...taskMetaFrom(params) };
      if (!text || parseCommand(text)) {
        this.emit(sessionId, textUpdate(NEW_THREAD_TEXT));
        return { stopReason: 'end_turn' };
      }
      return this.startTask(session, sessionId, text);
    }
    const workerId = session.workerId;
    const worker = await this.findWorker(workerId);
    if (!worker) {
      this.emit(sessionId, textUpdate('This worker is no longer on this runner.'));
      return { stopReason: 'end_turn' };
    }
    if (!session.cursor.started) {
      // Opened without a load (a client resuming its own thread): show only what is new.
      session.cursor.skip(worker.messages);
    }

    const command = parseCommand(text);
    if (command === 'pause' || command === 'stop') {
      const r = await this.deps.runner.act(workerId, command);
      this.emit(sessionId, textUpdate(r.status < 400 ? (command === 'pause' ? 'Pausing at the next safe point.' : 'Stopping the run.') : refusal(r)));
      return { stopReason: 'end_turn' };
    }
    if (!text) return { stopReason: 'end_turn' };

    let alreadyMoving = false;
    let answered: string | null = null;
    if (command !== 'watch') {
      const route = replyRoute(worker);
      const r = await this.deps.runner.act(workerId, route, text);
      if (r.status >= 400) {
        this.emit(sessionId, textUpdate(refusal(r)));
        return { stopReason: 'end_turn' };
      }
      alreadyMoving = route === 'message';
      if (route === 'answer') answered = waitKey(worker.waitingFor);
    }
    return this.follow(session, sessionId, worker, { watching: command === 'watch', alreadyMoving, answered });
  }

  /**
   * A new thread's first message: a buildd task in the workspace this project
   * is, claimed onto this runner the way `c` in top claims one, then followed
   * like any other run. Everything buildd enforces on a claim (limits, roles,
   * isolation) applies; a claim it refuses leaves the task queued.
   */
  private async startTask(session: Session, sessionId: string, text: string) {
    const end = (line: string) => { this.emit(sessionId, textUpdate(line)); return { stopReason: 'end_turn' as const }; };
    if (!session.cwd) return end('This thread has no project folder, so buildd cannot tell which workspace the task is for.');

    const names = (await this.deps.projectNamesOf(session.cwd).catch(() => [])).map(n => n.toLowerCase());
    let workspaces: BuilddWorkspace[];
    try {
      workspaces = await this.deps.runner.listWorkspaces();
    } catch (err) {
      return end(`Could not read your buildd workspaces: ${(err as Error).message}`);
    }
    const matches = workspaces.filter(ws =>
      names.includes(ws.name?.toLowerCase()) || (!!ws.repo && (names.includes(ws.repo.toLowerCase()) || names.includes(ws.repo.toLowerCase().split('/').pop()!))));
    if (matches.length === 0) return end(await this.noMatchText(session.cwd, !!session.remote));
    let ws = matches[0];
    if (matches.length > 1) {
      const pick = this.canElicit ? await this.chooseWorkspace(sessionId, matches) : null;
      if (!pick) {
        return end(`This folder matches more than one buildd workspace (${matches.map(label).join('; ')}). ${this.canElicit ? 'No workspace was chosen; send the message again to choose one.' : 'Start this task from buildd for now.'}`);
      }
      ws = pick;
    }

    const title = taskTitleFrom(text);
    const installed = this.deps.installedVersion?.();
    const stale = !!installed && installed !== this.deps.version;
    if (stale) console.error(`buildd acp ${this.deps.version} is older than the installed runner ${installed}; restart it to pick up the update.`);
    // Filed reserved for this runner's account, then claimed by id: no other runner
    // can take it in the gap, or the thread would follow nothing (CG-7).
    const created = await this.deps.runner.createTask({ workspaceId: ws.id, title, description: text, ...session.taskMeta, reserve: true,
      // Origin marker the task page reads (context.client): the client names itself.
      // callbackTarget: the thread to send notes to (a thread id, not a secret).
      context: { client: { kind: 'acp', version: this.deps.version, ...(this.clientName ? { name: this.clientName } : {}), ...(stale ? { stale: true, installedVersion: installed } : {}) }, callbackTarget: { kind: 't3_thread', threadId: sessionId } } });
    const task = (created.body as { task?: { id?: string } } | null)?.task;
    if (created.status >= 400 || !task?.id) return end(`buildd did not create the task. ${refusal(created)}`);

    const claimed = await this.deps.runner.claim(task.id);
    let worker = (claimed.body as { worker?: PublicWorker } | null)?.worker;
    if (claimed.status >= 400 || !worker?.id) {
      // The runner's own dispatch may have claimed the reserved task first: the
      // reservation lets this account's claim through, whichever path makes it.
      // That is this runner running it, so follow that worker.
      worker = await this.ownWorkerFor(task.id);
    }
    if (!worker?.id) {
      return end(`Created the buildd task “${title}” in ${ws.name}. It is held for this runner for 20 minutes, then any runner can take it. This runner did not start it just now. ${await this.claimRefusalText(claimed, ws)}`);
    }
    session.workerId = worker.id;
    this.deps.links.set(sessionId, worker.id);
    session.cursor.skip(worker.messages);
    const started = `Started a buildd task in ${ws.name}: “${title}”${runsAs(worker)}`
      + (stale ? ` (this buildd acp process is ${this.deps.version}, older than the installed runner ${installed}: restart it)` : '');
    if (session.remote) {
      const name = this.deps.runnerName?.().trim();
      const where = worker.branch ? `on branch ${worker.branch} and in its PR` : 'on its branch and in its PR';
      this.emit(sessionId, textUpdate(`${started}, on runner ${name || 'this runner'}, not this machine. Changes will be ${where}, not in your checkout.`));
    } else {
      this.emit(sessionId, textUpdate(`${started}.`));
    }
    return this.follow(session, sessionId, worker, { watching: true, alreadyMoving: true });
  }

  /**
   * Why the claim came back refused. A broad deferral names the gate the server
   * gave instead of the raw 400; an isolation deferral also says what to change
   * and links the page that does it (/app/connect-repo).
   */
  private async claimRefusalText(claimed: { status: number; body: unknown }, ws: { name: string; repo?: string | null }): Promise<string> {
    const b = (claimed.body && typeof claimed.body === 'object' ? claimed.body : {}) as { claimReason?: unknown; exclusion?: unknown; exclusionDetail?: unknown };
    const said = typeof (claimed.body as { error?: unknown } | null)?.error === 'string' ? (claimed.body as { error: string }).error : '';
    if (/no longer available|already claimed/i.test(said)) {
      return 'Another claim got to it first, so it is most likely already starting; this is not a failure. Check its page in buildd before sending it again.';
    }
    if (b.claimReason !== 'all_candidates_deferred') return refusal(claimed);
    const code = typeof b.exclusion === 'string' ? b.exclusion : null;
    if (code === 'isolation_unenforced') {
      const info = await this.deps.runner.runnerInfo?.().catch(() => null) ?? null;
      const server = (info?.server || DEFAULT_SERVER).replace(/\/+$/, '');
      const link = ws.repo && info?.accountId
        ? `${server}/app/connect-repo?repo=${encodeURIComponent(ws.repo)}&runner=${encodeURIComponent(info.accountId)}`
        : `${server}/app/settings/connections`;
      return `${ws.name} needs isolation this runner does not give (its isolation policy asks for protected, and this runner runs with its sandbox off). `
        + `A person who may change the workspace's settings can set it to trusted local, which lets it run on a runner without a sandbox: ${link}`;
    }
    const words = code ? (typeof b.exclusionDetail === 'string' && !DEFERRAL_WORDS[code] ? b.exclusionDetail : DEFERRAL_WORDS[code]) : null;
    return words ? `The server deferred it: ${words.replace(/\.$/, '')}.` : refusal(claimed);
  }

  /**
   * A project no workspace this runner reaches is for. The usual cause is not
   * a missing workspace but a missing pick: a person picks workspaces per
   * runner, and one created later is not picked on its own. So the message
   * names the repo and links the page that sorts out either
   * (/app/connect-repo, apps/web/src/lib/connect-repo.ts). The link is built
   * here from what the runner already knows; nothing asks the server whether
   * some other team has a workspace for the repo.
   */
  private async noMatchText(cwd: string, remote = false): Promise<string> {
    const repo = await this.deps.githubRepoOf?.(cwd).catch(() => null) ?? null;
    if (!repo && remote) {
      // The folder lives on the client's machine; git here reads nothing, so
      // "no GitHub remote" would be a guess. Most likely the workspace exists
      // but is not picked for this runner.
      const info = await this.deps.runner.runnerInfo?.().catch(() => null) ?? null;
      const server = (info?.server || DEFAULT_SERVER).replace(/\/+$/, '');
      return `This runner cannot see the folder ${cwd} (it is on your machine, not on this runner), so it cannot tell which buildd workspace it is. `
        + `If the project has a workspace in buildd, pick it for this runner: ${server}/app/settings/connections`;
    }
    if (!repo) {
      return 'buildd works on GitHub repos, and this folder has no GitHub remote (origin), so buildd has no workspace for it. '
        + "T3's own Claude or Codex threads work in this folder without buildd.";
    }
    const info = await this.deps.runner.runnerInfo?.().catch(() => null) ?? null;
    const server = (info?.server || DEFAULT_SERVER).replace(/\/+$/, '');
    if (!info?.accountId) {
      return `This runner does not work on ${repo} yet. In buildd, connect ${repo} and pick it for this runner: ${server}/app/settings/connections`;
    }
    const url = `${server}/app/connect-repo?repo=${encodeURIComponent(repo)}&runner=${encodeURIComponent(info.accountId)}`;
    return `This runner does not work on ${repo} yet. Open this to connect ${repo} to buildd and let this runner work on it: ${url}\n`
      + 'Then send your message again here.';
  }

  private async chooseWorkspace(sessionId: string, options: BuilddWorkspace[]): Promise<BuilddWorkspace | null> {
    try {
      const res = await this.deps.request!('elicitation/create', {
        sessionId,
        mode: 'form',
        message: 'This folder matches more than one buildd workspace. Which one is the task for?',
        requestedSchema: {
          type: 'object',
          required: ['answer'],
          properties: { answer: { type: 'string', title: 'Workspace', oneOf: options.map(ws => ({ const: ws.id, title: label(ws) })) } },
        },
      });
      const id = res?.action === 'accept' ? res.content?.answer : null;
      return options.find(ws => ws.id === id) ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Stream the worker until it settles; resolve with the turn's stop reason.
   * A question or permission request that comes up while the turn is open is
   * asked as a form when the client can show one, and the run is followed on
   * once it is answered. Declined, or with no form support, the turn ends on
   * the question and the next typed reply answers it.
   */
  private follow(
    session: Session,
    sessionId: string,
    initial: PublicWorker,
    opts: { watching: boolean; alreadyMoving: boolean; answered?: string | null },
  ): Promise<{ stopReason: StopReason; usage?: ReturnType<typeof usageOf>; _meta?: unknown }> {
    return new Promise((resolve) => {
      let latest = initial;
      let moving = opts.alreadyMoving;
      let done = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      /** This turn saw the run paused for a runner update; it keeps following through it. */
      let throughUpdate = false;
      let updateTimer: ReturnType<typeof setTimeout> | null = null;
      let errorTimer: ReturnType<typeof setTimeout> | null = null;
      /** The wait a form is open for, and the last wait this turn answered. */
      let asking: string | null = null;
      let answered: string | null = opts.answered ?? null;

      const finish = (stopReason: StopReason, note?: string) => {
        if (done) return;
        done = true;
        unsubscribe();
        if (timer) clearTimeout(timer);
        if (updateTimer) clearTimeout(updateTimer);
        if (errorTimer) clearTimeout(errorTimer);
        session.cancelTurn = undefined;
        for (const u of session.cursor.closeOpenTool()) this.emit(sessionId, u);
        const line = note ?? (stopReason === 'end_turn' ? settledText(latest) : null);
        if (line) this.emit(sessionId, textUpdate(line));
        const usage = usageOf(latest);
        resolve({
          stopReason,
          ...(usage ? { usage } : {}),
          ...(latest.spend ? { _meta: { buildd: { spend: latest.spend } } } : {}),
        });
      };

      const ask = (w: PublicWorker) => {
        const key = waitKey(w.waitingFor)!;
        const form = waitingForm(w.waitingFor!)!;
        asking = key;
        this.deps.request!('elicitation/create', { sessionId, mode: 'form', ...form })
          .then(async (res) => {
            if (asking === key) asking = null;
            if (done) return;
            // Answered elsewhere (dashboard, top) or moved on: this answer is stale.
            if (latest.status !== 'waiting' || waitKey(latest.waitingFor) !== key) return;
            const value = res?.action === 'accept' && typeof res.content?.answer === 'string' ? res.content.answer.trim() : '';
            if (!value) { finish('end_turn'); return; }
            // Mark it answered before posting: the form is closed now, and a re-sent
            // copy of this wait arriving while the post is in flight must not reopen it.
            answered = key;
            const r = await this.deps.runner.act(session.workerId!, 'answer', value);
            if (r.status >= 400) { finish('end_turn', refusal(r)); return; }
          })
          .catch(() => { if (asking === key) asking = null; finish('end_turn'); });
      };

      /**
       * A run the runner paused for its own update is not settled: the runner
       * continues it after the update, and ending the turn here left the thread
       * asking for a reply the run did not need and losing track of it (its
       * result never reached the thread). Follow it through instead, for up to
       * `updateFollowMs`.
       */
      const holdForUpdate = (w: PublicWorker): boolean => {
        if (!pausedForUpdate(w)) {
          if (updateTimer) { clearTimeout(updateTimer); updateTimer = null; }
          return false;
        }
        moving = true;
        if (!throughUpdate) {
          throughUpdate = true;
          this.emit(sessionId, textUpdate(UPDATE_FOLLOW_TEXT));
        }
        updateTimer ??= setTimeout(() => finish('end_turn'), this.updateFollow);
        return true;
      };

      /**
       * Right after an update an error can be undone: a run that cannot continue
       * on the new version is paused again for a rollback (workers.ts
       * watchUpdateContinues). Give that a moment before ending on the error.
       */
      const holdErrorAfterUpdate = (w: PublicWorker): boolean => {
        if (!throughUpdate || w.status !== 'error') {
          if (errorTimer) { clearTimeout(errorTimer); errorTimer = null; }
          return false;
        }
        errorTimer ??= setTimeout(() => finish('end_turn'), this.updateErrorGrace);
        return true;
      };

      const onWorker = (w: PublicWorker) => {
        if (done || w.id !== session.workerId) return;
        latest = w;
        const updates = session.cursor.next(w.messages, { live: true });
        for (const u of updates) this.emit(sessionId, u);
        if (w.status === 'working' || updates.length > 0) moving = true;
        if (holdForUpdate(w) || holdErrorAfterUpdate(w)) return;
        if (w.status === 'waiting') {
          const key = waitKey(w.waitingFor);
          // Still showing the wait this turn just answered: the runner has not caught up.
          if (key !== null && key === answered) return;
          if (key !== null && key === asking) return;
          if (this.canElicit && w.waitingFor && waitingForm(w.waitingFor)) { moving = true; ask(w); return; }
        }
        if (moving && isSettled(w.status)) finish('end_turn');
      };

      const onSnapshot = (ids: Set<string>) => {
        const id = session.workerId;
        if (done || !id || ids.has(id)) return;
        // The init frame leaves out settled workers, so a miss is not proof the worker is gone:
        // ask the full list before saying so.
        this.findWorker(id).then(
          (w) => {
            if (done || id !== session.workerId) return;
            if (w) onWorker(w);
            else finish('end_turn', 'This worker is no longer on this runner.');
          },
          () => {},
        );
      };

      const unsubscribe = this.deps.runner.subscribe(onWorker, onSnapshot);
      session.cancelTurn = () => {
        void this.deps.runner.act(session.workerId!, 'pause').catch(() => {});
        finish('cancelled', 'Pausing the run. Reply to resume it.');
      };

      if (holdForUpdate(initial)) return;
      if (opts.watching) {
        if (initial.status === 'waiting' && this.canElicit && initial.waitingFor && waitingForm(initial.waitingFor)) {
          moving = true;
          ask(initial);
        } else if (isSettled(initial.status)) finish('end_turn');
        else moving = true;
        return;
      }
      timer = setTimeout(() => {
        if (!moving) finish('end_turn', "The runner hasn't picked up your reply yet. It will still be delivered; use /watch to follow the run.");
      }, this.grace);
    });
  }

  private cancel(params: { sessionId?: string }) {
    const session = params.sessionId ? this.sessions.get(params.sessionId) : undefined;
    session?.cancelTurn?.();
  }

  /** A prompt for a session this process never loaded (the client resumed its own thread). */
  private adopt(sessionId: string): Session {
    const session: Session = { workerId: this.workerIdFor(sessionId), cwd: null, cursor: new MessageCursor() };
    this.sessions.set(sessionId, session);
    return session;
  }

  /** A worker on this runner for the task, waiting briefly for a dispatch that is still landing. */
  private async ownWorkerFor(taskId: string): Promise<PublicWorker | undefined> {
    const { attempts, delayMs } = this.deps.ownWorkerWait ?? { attempts: 20, delayMs: 500 };
    for (let i = 0; i < attempts; i++) {
      const found = (await this.deps.runner.listWorkers().catch(() => [] as PublicWorker[])).find(w => w.taskId === taskId);
      if (found) return found;
      await new Promise(r => setTimeout(r, delayMs));
    }
    return undefined;
  }

  private async findWorker(workerId: string): Promise<PublicWorker | undefined> {
    const workers = await this.deps.runner.listWorkers();
    return workers.find(w => w.id === workerId);
  }

  private emit(sessionId: string, update: SessionUpdate) {
    this.deps.notify(sessionId, update);
  }
}

/** ` · Builder on <model>`; role only when the model is unknown, nothing when neither is. Never a guess. */
function runsAs(w: PublicWorker): string {
  const role = w.roleName?.trim();
  const model = (w.claimedModel ?? w.sessionModel)?.trim();
  if (role && model) return ` · ${role} on ${model}`;
  if (role) return ` · ${role}`;
  return '';
}

function label(ws: BuilddWorkspace): string {
  const where = ws.teamName ?? ws.repo;
  return where ? `${ws.name} (${where})` : ws.name;
}

function refusal(r: { status: number; body: unknown }): string {
  const b = r.body as { error?: unknown; message?: unknown } | string | null;
  const reason = typeof b === 'string' ? b : (b && (typeof b.error === 'string' ? b.error : typeof b.message === 'string' ? b.message : null));
  return `The runner refused that (${r.status})${reason ? `: ${reason}` : ''}.`;
}

function normalize(path: string): string {
  let p = path.replace(/\\/g, '/').replace(/\/+$/, '');
  if (/^[A-Za-z]:\//.test(p) || process.platform === 'win32') p = p.toLowerCase();
  return p;
}
