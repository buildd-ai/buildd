import { describe, expect, test } from 'bun:test';
import { AcpBridge, userTextFrom, taskTitleFrom, type RunnerPort, type WorkerActionName } from '../../src/acp/bridge';
import { MessageCursor, toolKind, toolTitle, replyRoute, settledText, waitingText } from '../../src/acp/translate';
import type { PublicWorker } from '../../src/public-worker';

function worker(over: Partial<PublicWorker> = {}): PublicWorker {
  return {
    id: 'w1',
    taskId: 't1',
    taskTitle: 'Fix the flaky test',
    status: 'working',
    worktreePath: '/repos/app/.buildd/worktrees/w1',
    lastActivity: Date.parse('2026-11-19T10:00:00Z'),
    messages: [],
    ...over,
  } as PublicWorker;
}

class FakeRunner implements RunnerPort {
  workers: PublicWorker[] = [];
  actions: Array<{ workerId: string; action: WorkerActionName; message?: string }> = [];
  private listeners = new Set<(w: PublicWorker) => void>();
  actResult = { status: 200, body: { ok: true } as unknown };

  workspaces: Array<{ id: string; name: string; repo?: string }> = [{ id: 'ws-app', name: 'app', repo: 'acme/app' }];
  created: Array<Record<string, unknown> & { workspaceId: string; title: string; description: string }> = [];
  createResult: { status: number; body: unknown } | null = null;
  claimResult: { status: number; body: unknown } | null = null;

  async listWorkers() { return this.workers; }
  async act(workerId: string, action: WorkerActionName, message?: string) {
    this.actions.push({ workerId, action, ...(message === undefined ? {} : { message }) });
    return this.actResult;
  }
  async listWorkspaces() { return this.workspaces; }
  info: { server: string; accountId: string | null } | null = { server: 'https://buildd.example/', accountId: 'acct-1' };
  async runnerInfo() { return this.info; }
  async createTask(input: { workspaceId: string; title: string; description: string; missionId?: string; roleSlug?: string; priority?: number; kind?: string; reserve?: boolean; context?: Record<string, unknown> }) {
    if (this.createResult) return this.createResult;
    this.created.push(input);
    return { status: 200, body: { task: { id: `t${this.created.length}`, title: input.title } } };
  }
  async claim(taskId: string) {
    if (this.claimResult) return this.claimResult;
    const w = worker({ id: `w-${taskId}`, taskId, status: 'working', messages: [] });
    this.workers = [...this.workers, w];
    return { status: 200, body: { worker: w } };
  }
  subscribe(fn: (w: PublicWorker) => void) {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }
  push(w: PublicWorker) {
    this.workers = this.workers.map(x => (x.id === w.id ? w : x));
    for (const fn of this.listeners) fn(w);
  }
  get listenerCount() { return this.listeners.size; }
}

function setup(
  workers: PublicWorker[] = [worker()],
  opts: { cwdExists?: (cwd: string) => boolean; answer?: (params: any) => Promise<any>; links?: Map<string, string>; runner?: FakeRunner; githubRepoOf?: (cwd: string) => Promise<string | null>; installedVersion?: () => string; updateFollowMs?: number; updateErrorGraceMs?: number } = {},
) {
  const runner = opts.runner ?? new FakeRunner();
  runner.workers = workers;
  const updates: Array<{ sessionId: string; update: any }> = [];
  const requests: Array<{ method: string; params: any }> = [];
  const links = opts.links ?? new Map<string, string>();
  const bridge = new AcpBridge({
    runner,
    links: { get: (id) => links.get(id) ?? null, set: (id, workerId) => { links.set(id, workerId); } },
    notify: (sessionId, update) => updates.push({ sessionId, update }),
    request: async (method, params) => {
      requests.push({ method, params });
      if (!opts.answer) throw new Error('no client');
      return opts.answer(params);
    },
    repoRootOf: async (p) => (p.startsWith('/repos/app') ? '/repos/app' : null),
    projectNamesOf: async (cwd) => (cwd.replace(/\\/g, '/').endsWith('/app') ? ['app', 'acme/app'] : []),
    cwdExists: opts.cwdExists,
    githubRepoOf: opts.githubRepoOf,
    runnerName: () => 'coder-box',
    version: '0.0.0-test',
    installedVersion: opts.installedVersion,
    ownWorkerWait: { attempts: 6, delayMs: 20 },
    settleGraceMs: 50,
    updateFollowMs: opts.updateFollowMs,
    updateErrorGraceMs: opts.updateErrorGraceMs,
  });
  return { runner, bridge, updates, requests, links };
}

const ELICITING_CLIENT = { protocolVersion: 1, clientCapabilities: { elicitation: { form: {} } } };
const question = (over: Record<string, unknown> = {}) => ({
  status: 'waiting' as const,
  waitingFor: { type: 'question' as const, prompt: 'Which DB?', options: [{ label: 'Postgres', description: 'the default' }, { label: 'SQLite' }], ...over },
});

const tick = () => new Promise(r => setTimeout(r, 0));
const kinds = (updates: Array<{ update: any }>) => updates.map(u => u.update.sessionUpdate);
const texts = (updates: Array<{ update: any }>) =>
  updates.filter(u => u.update.sessionUpdate === 'agent_message_chunk').map(u => u.update.content.text).join('\n');
const until = async (cond: () => boolean) => { for (let i = 0; i < 200 && !cond(); i++) await new Promise(r => setTimeout(r, 5)); };

describe('translate', () => {
  test('tool kinds follow the tool name', () => {
    expect(toolKind('Read')).toBe('read');
    expect(toolKind('Edit')).toBe('edit');
    expect(toolKind('Write')).toBe('edit');
    expect(toolKind('Grep')).toBe('search');
    expect(toolKind('Bash')).toBe('execute');
    expect(toolKind('WebFetch')).toBe('fetch');
    expect(toolKind('mcp__buildd__buildd_work')).toBe('other');
  });

  test('tool titles say what the call touched', () => {
    expect(toolTitle('Bash', { command: 'bun test', description: 'Run tests' })).toBe('Run tests');
    expect(toolTitle('Bash', { command: 'ls' })).toBe('ls');
    expect(toolTitle('Read', { file_path: '/a/b.ts' })).toBe('Read /a/b.ts');
    expect(toolTitle('Grep', { pattern: 'foo' })).toBe('Grep foo');
    expect(toolTitle('mcp__buildd__buildd_work', {})).toBe('buildd_work');
  });

  test('a cursor emits each message once, even after the 200-message window shifts', () => {
    const cursor = new MessageCursor();
    const a = { type: 'text' as const, content: 'hello', timestamp: 1 };
    const b = { type: 'tool_use' as const, name: 'Bash', input: { command: 'ls' }, timestamp: 2 };
    const first = cursor.next([a, b], { live: true });
    expect(first.map(u => u.sessionUpdate)).toEqual(['agent_message_chunk', 'tool_call']);
    expect(first[1]).toMatchObject({ status: 'in_progress', kind: 'execute', title: 'ls' });

    const c = { type: 'text' as const, content: 'done', timestamp: 3 };
    // the window dropped `a` — nothing is re-emitted, the open tool closes
    const second = cursor.next([b, c], { live: true });
    expect(second.map(u => u.sessionUpdate)).toEqual(['tool_call_update', 'agent_message_chunk']);
    expect(second[0]).toMatchObject({ toolCallId: first[1].toolCallId, status: 'completed' });
    expect(cursor.next([b, c], { live: true })).toEqual([]);
  });

  test('replayed history marks tools completed and keeps user turns', () => {
    const cursor = new MessageCursor();
    const out = cursor.next([
      { type: 'user', content: 'go', timestamp: 1 },
      { type: 'tool_use', name: 'Read', input: { file_path: '/x' }, timestamp: 2 },
    ], { live: false });
    expect(out.map(u => u.sessionUpdate)).toEqual(['user_message_chunk', 'tool_call']);
    expect(out[1]).toMatchObject({ status: 'completed' });
  });

  test('a reply goes to answer, message or follow-up by worker state', () => {
    expect(replyRoute(worker({ status: 'waiting' }))).toBe('answer');
    expect(replyRoute(worker({ status: 'working' }))).toBe('message');
    expect(replyRoute(worker({ status: 'done' }))).toBe('followup');
    expect(replyRoute(worker({ status: 'error' }))).toBe('followup');
  });

  test('edits carry a diff and the file they touched', () => {
    const cursor = new MessageCursor();
    const [edit, write, read] = cursor.next([
      { type: 'tool_use', name: 'Edit', input: { file_path: '/r/a.ts', old_string: 'a', new_string: 'b' }, timestamp: 1 },
      { type: 'tool_use', name: 'Write', input: { file_path: '/r/b.ts', content: 'new file' }, timestamp: 2 },
      { type: 'tool_use', name: 'Read', input: { file_path: '/r/c.ts' }, timestamp: 3 },
    ], { live: false });
    expect(edit).toMatchObject({ locations: [{ path: '/r/a.ts' }], content: [{ type: 'diff', path: '/r/a.ts', oldText: 'a', newText: 'b' }] });
    expect(write).toMatchObject({ content: [{ type: 'diff', path: '/r/b.ts', oldText: null, newText: 'new file' }] });
    expect(read).toMatchObject({ locations: [{ path: '/r/c.ts' }] });
    expect(read.content).toBeUndefined();
  });

  test('an input cut down on disk (worker-store truncation) degrades to a plain titled call', () => {
    const [u] = new MessageCursor().next([{ type: 'tool_use', name: 'Edit', input: { _truncated: '{"file_path":"/r/a.ts","old_str' }, timestamp: 1 }], { live: false });
    expect(u).toMatchObject({ sessionUpdate: 'tool_call', title: 'Edit', kind: 'edit' });
    expect(u.content).toBeUndefined();
    expect(u.locations).toBeUndefined();
  });

  test('a MultiEdit is one diff per edit', () => {
    const [u] = new MessageCursor().next([{ type: 'tool_use', name: 'MultiEdit', input: { file_path: '/r/a.ts', edits: [{ old_string: '1', new_string: '2' }, { old_string: '3', new_string: '4' }] }, timestamp: 1 }], { live: false });
    expect((u.content as any[]).map(c => [c.oldText, c.newText])).toEqual([['1', '2'], ['3', '4']]);
  });

  test('TodoWrite becomes the plan, not a tool call', () => {
    const out = new MessageCursor().next([{ type: 'tool_use', name: 'TodoWrite', input: { todos: [
      { content: 'Write the test', status: 'completed', activeForm: 'Writing the test' },
      { content: 'Fix it', status: 'in_progress', activeForm: 'Fixing it' },
    ] }, timestamp: 1 }], { live: true });
    expect(out).toEqual([{ sessionUpdate: 'plan', entries: [
      { content: 'Write the test', priority: 'medium', status: 'completed' },
      { content: 'Fix it', priority: 'medium', status: 'in_progress' },
    ] }]);
  });

  test('a question shows its options', () => {
    const text = waitingText({ type: 'question', prompt: 'Which DB?', options: [{ label: 'Postgres', description: 'the default' }, { label: 'SQLite' }] });
    expect(text).toContain('Which DB?');
    expect(text).toContain('1. Postgres — the default');
    expect(text).toContain('2. SQLite');
  });

  // A run that answers through complete_task leaves its answer only inside the
  // tool call; the closing line must carry it as text, or T3 shows "Finished."
  test('a finished run ends on its completion summary', () => {
    const summary = 'No secrets found: only .env.example templates with placeholder values.';
    const worker = { id: 'w1', status: 'done', messages: [
      { type: 'tool_use', name: 'Bash', input: { command: 'ls -a' }, timestamp: 1 },
      { type: 'tool_use', name: 'mcp__buildd__buildd_work', input: { action: 'complete_task', params: { summary } }, timestamp: 2 },
    ] } as unknown as PublicWorker;
    expect(settledText(worker)).toBe(`${summary}\n\nFinished.`);
  });

  test('the summary is read from a flat complete_task call too', () => {
    const worker = { id: 'w1', status: 'done', prUrl: 'https://example.test/pr/2', messages: [
      { type: 'tool_use', name: 'mcp__buildd__complete_task', input: { summary: 'Fixed it.' }, timestamp: 1 },
    ] } as unknown as PublicWorker;
    expect(settledText(worker)).toBe('Fixed it.\n\nFinished. PR: https://example.test/pr/2');
  });

  test('a summary the agent already said as text is not repeated', () => {
    const worker = { id: 'w1', status: 'done', messages: [
      { type: 'tool_use', name: 'mcp__buildd__buildd_work', input: { action: 'complete_task', params: { summary: 'Done.' } }, timestamp: 1 },
      { type: 'text', content: 'Done.', timestamp: 2 },
    ] } as unknown as PublicWorker;
    expect(settledText(worker)).toBe('Finished.');
  });
});

describe('AcpBridge', () => {
  test('initialize advertises load and list, nothing it cannot do', async () => {
    const { bridge } = setup();
    const res: any = await bridge.handle('initialize', { protocolVersion: 1, clientCapabilities: {} });
    expect(res.protocolVersion).toBe(1);
    expect(res.agentCapabilities.loadSession).toBe(true);
    expect(res.agentCapabilities.sessionCapabilities.list).toEqual({});
    expect(res.agentCapabilities.sessionCapabilities.resume).toBeUndefined();
    expect(res.agentInfo.name).toBe('buildd');
  });

  test('session/list files the project\'s workers under the project folder and still lists the rest', async () => {
    const { bridge } = setup([
      worker({ id: 'w1' }),
      worker({ id: 'w2', worktreePath: '/elsewhere/w2', taskTitle: 'Other repo' }),
    ]);
    const res: any = await bridge.handle('session/list', { cwd: '/repos/app' });
    expect(res.sessions.map((s: any) => s.sessionId).sort()).toEqual(['w1', 'w2']);
    const byId = Object.fromEntries(res.sessions.map((s: any) => [s.sessionId, s]));
    expect(byId.w1).toMatchObject({ cwd: '/repos/app', title: 'Fix the flaky test', updatedAt: '2026-11-19T10:00:00.000Z' });
    expect(byId.w2.cwd).toBe('/elsewhere/w2');
  });

  test('session/list shows buildd-started workers with mission, attempt kind and branch', async () => {
    const { bridge } = setup([
      worker({ id: 'm1', taskId: 'tm', taskTitle: 'Mission step', missionId: 'mis1', workspaceName: 'app', branch: 'buildd/tm-step' } as any),
      worker({ id: 'r1', taskId: 'tr', taskTitle: 'Fix PR 7', attemptKind: 'ci', worktreePath: '/other/r1', workspaceName: 'zzz' } as any),
      worker({ id: 'r2', taskId: 'tq', taskTitle: 'Fix PR 8', attemptKind: 'reviewer', worktreePath: '/other/r2' } as any),
    ]);
    const res: any = await bridge.handle('session/list', { cwd: '/repos/app' });
    const byId = Object.fromEntries(res.sessions.map((s: any) => [s.sessionId, s]));
    expect(Object.keys(byId).sort()).toEqual(['m1', 'r1', 'r2']);
    expect(byId.m1._meta.buildd).toMatchObject({ taskId: 'tm', status: 'working', missionId: 'mis1', workspace: 'app', branch: 'buildd/tm-step' });
    expect(byId.r1._meta.buildd.missionId).toBeNull();
    expect(byId.r1.title).toBe('Fix PR 7 (CI fix)');
    expect(byId.r2.title).toBe('Fix PR 8 (review)');
  });

  test('a buildd-started worker loads, replays, and takes an answer and /stop', async () => {
    const { bridge, runner, updates } = setup([worker({
      id: 'm1', status: 'waiting', missionId: 'mis1', worktreePath: '/other/m1',
      waitingFor: { type: 'question', prompt: 'Proceed?' },
      messages: [{ type: 'text', content: 'Working', timestamp: 2 }],
    } as any)]);
    await bridge.handle('session/load', { sessionId: 'm1', cwd: '/other/m1', mcpServers: [] });
    expect(texts(updates)).toContain('Working');
    expect(texts(updates)).toContain('Proceed?');
    const turn = bridge.handle('session/prompt', { sessionId: 'm1', prompt: [{ type: 'text', text: 'yes' }] });
    await tick();
    expect(runner.actions).toEqual([{ workerId: 'm1', action: 'answer', message: 'yes' }]);
    runner.push(worker({ id: 'm1', status: 'done' }));
    await turn;
    await bridge.handle('session/prompt', { sessionId: 'm1', prompt: [{ type: 'text', text: '/stop' }] });
    expect(runner.actions.at(-1)).toEqual({ workerId: 'm1', action: 'stop' });
  });

  test('a worker with no path left (a finished run) matches by its workspace name', async () => {
    const { bridge } = setup([
      worker({ id: 'w1', worktreePath: undefined, workspaceName: 'App' }),
      worker({ id: 'w2', worktreePath: undefined, workspaceName: 'other' }),
    ]);
    // a Windows client (T3) talking to a runner in WSL hands over a Windows path
    const res: any = await bridge.handle('session/list', { cwd: 'C:\\code\\app' });
    const w1 = res.sessions.find((s: any) => s.sessionId === 'w1');
    expect(w1.cwd).toBe('C:\\code\\app');
    // the other workspace's worker has no path of its own: it falls back to the asked folder
    expect(res.sessions.map((s: any) => s.sessionId).sort()).toEqual(['w1', 'w2']);
  });

  test('session/load replays history and states a pending question', async () => {
    const { bridge, updates } = setup([worker({
      status: 'waiting',
      waitingFor: { type: 'question', prompt: 'Ship it?' },
      messages: [
        { type: 'user', content: 'Fix it', timestamp: 1 },
        { type: 'text', content: 'Looking', timestamp: 2 },
        { type: 'tool_use', name: 'Bash', input: { command: 'bun test' }, timestamp: 3 },
      ],
    })]);
    await bridge.handle('session/load', { sessionId: 'w1', cwd: '/repos/app', mcpServers: [] });
    expect(kinds(updates)).toContain('user_message_chunk');
    expect(kinds(updates)).toContain('tool_call');
    expect(kinds(updates)).toContain('available_commands_update');
    expect(texts(updates)).toContain('Ship it?');
    expect(updates.every(u => u.sessionId === 'w1')).toBe(true);
  });

  test('session/load refuses a worker the runner does not have', async () => {
    const { bridge } = setup([]);
    await expect(bridge.handle('session/load', { sessionId: 'nope', cwd: '/repos/app', mcpServers: [] })).rejects.toThrow(/not on this runner/);
  });

  test('answering a waiting worker streams until it settles again', async () => {
    const { bridge, runner, updates } = setup([worker({ status: 'waiting', waitingFor: { type: 'question', prompt: 'Ship it?' } })]);
    await bridge.handle('session/load', { sessionId: 'w1', cwd: '/repos/app', mcpServers: [] });
    updates.length = 0;

    const turn = bridge.handle('session/prompt', { sessionId: 'w1', prompt: [{ type: 'text', text: 'yes' }] });
    await tick();
    expect(runner.actions).toEqual([{ workerId: 'w1', action: 'answer', message: 'yes' }]);

    runner.push(worker({ status: 'working', messages: [{ type: 'tool_use', name: 'Bash', input: { command: 'git push' }, timestamp: 10 }] }));
    runner.push(worker({ status: 'done', prUrl: 'https://github.com/o/r/pull/1', tokenTally: { inputTokens: 10, outputTokens: 5 }, messages: [
      { type: 'tool_use', name: 'Bash', input: { command: 'git push' }, timestamp: 10 },
      { type: 'text', content: 'Opened the PR', timestamp: 11 },
    ] }));

    const res: any = await turn;
    expect(res.stopReason).toBe('end_turn');
    expect(res.usage).toEqual({ inputTokens: 10, outputTokens: 5, totalTokens: 15 });
    expect(kinds(updates)).toEqual(['tool_call', 'tool_call_update', 'agent_message_chunk', 'agent_message_chunk']);
    expect(texts(updates)).toContain('https://github.com/o/r/pull/1');
    expect(runner.listenerCount).toBe(0);
  });

  test('a reply to a running worker is a message, to a finished one a follow-up', async () => {
    const { bridge, runner } = setup([worker({ status: 'working' })]);
    const t1 = bridge.handle('session/prompt', { sessionId: 'w1', prompt: [{ type: 'text', text: 'also fix lint' }] });
    await tick();
    runner.push(worker({ status: 'done' }));
    await t1;
    const t2 = bridge.handle('session/prompt', { sessionId: 'w1', prompt: [{ type: 'text', text: 'one more thing' }] });
    await tick();
    runner.push(worker({ status: 'working' }));
    runner.push(worker({ status: 'done' }));
    await t2;
    expect(runner.actions.map(a => a.action)).toEqual(['message', 'followup']);
  });

  test('/watch sends nothing and follows the run', async () => {
    const { bridge, runner, updates } = setup([worker({ status: 'working' })]);
    const turn = bridge.handle('session/prompt', { sessionId: 'w1', prompt: [{ type: 'text', text: '/watch' }] });
    await tick();
    runner.push(worker({ status: 'working', messages: [{ type: 'text', content: 'step 1', timestamp: 5 }] }));
    runner.push(worker({ status: 'waiting', waitingFor: { type: 'question', prompt: 'Which branch?' }, messages: [{ type: 'text', content: 'step 1', timestamp: 5 }] }));
    const res: any = await turn;
    expect(runner.actions).toEqual([]);
    expect(res.stopReason).toBe('end_turn');
    expect(texts(updates)).toContain('step 1');
    expect(texts(updates)).toContain('Which branch?');
  });

  test('a refused reply ends the turn with the runner\'s reason', async () => {
    const { bridge, runner, updates } = setup([worker({ status: 'waiting', waitingFor: { type: 'question', prompt: '?' } })]);
    runner.actResult = { status: 409, body: { error: 'worker already answered' } };
    const res: any = await bridge.handle('session/prompt', { sessionId: 'w1', prompt: [{ type: 'text', text: 'yes' }] });
    expect(res.stopReason).toBe('end_turn');
    expect(texts(updates)).toContain('worker already answered');
    expect(runner.listenerCount).toBe(0);
  });

  test('a reply nobody picks up ends after the grace period', async () => {
    const { bridge, runner, updates } = setup([worker({ status: 'done' })]);
    const res: any = await bridge.handle('session/prompt', { sessionId: 'w1', prompt: [{ type: 'text', text: 'again' }] });
    expect(res.stopReason).toBe('end_turn');
    expect(texts(updates)).toMatch(/hasn't picked up/);
    expect(runner.listenerCount).toBe(0);
  });

  test('cancel pauses the worker and ends the turn as cancelled', async () => {
    const { bridge, runner } = setup([worker({ status: 'working' })]);
    const turn = bridge.handle('session/prompt', { sessionId: 'w1', prompt: [{ type: 'text', text: '/watch' }] });
    await tick();
    await bridge.handle('session/cancel', { sessionId: 'w1' });
    const res: any = await turn;
    expect(res.stopReason).toBe('cancelled');
    expect(runner.actions).toEqual([{ workerId: 'w1', action: 'pause' }]);
  });

  describe('a run paused for a runner update', () => {
    const updatePause = (over: Partial<PublicWorker> = {}) => worker({
      status: 'waiting',
      resumeOnStart: 'update',
      waitingFor: { type: 'pause', prompt: 'Paused', context: 'Paused for update: the runner paused this run to apply an update.', options: [{ label: 'Resume' }] },
      ...over,
    });

    test('its notice does not ask for a reply', () => {
      const text = settledText(updatePause())!;
      expect(text).not.toMatch(/reply here to resume/i);
      expect(text).toMatch(/continues on its own/);
      // A person's pause still asks for one.
      expect(settledText(worker({ status: 'waiting', waitingFor: { type: 'pause', prompt: 'Paused' } }))).toMatch(/Reply here to resume it/);
    });

    test('a reply is queued as a message, not an answer that races the runner\'s own continue', () => {
      expect(replyRoute(updatePause())).toBe('message');
      expect(replyRoute(updatePause({ resumeOnStart: undefined, pauseRequestedFor: 'update' }))).toBe('message');
      expect(replyRoute(worker({ status: 'waiting', waitingFor: { type: 'pause', prompt: 'Paused' } }))).toBe('answer');
    });

    test('a turn following the run does not end on the update pause; it follows the run to its result', async () => {
      const { bridge, runner, updates } = setup([worker({ status: 'working' })]);
      const turn = bridge.handle('session/prompt', { sessionId: 'w1', prompt: [{ type: 'text', text: '/watch' }] });
      await tick();
      runner.push(updatePause());
      let ended = false;
      void turn.then(() => { ended = true; });
      await new Promise(r => setTimeout(r, 20));
      expect(ended).toBe(false);
      expect(texts(updates)).not.toMatch(/reply here to resume/i);
      runner.push(worker({ status: 'working', messages: [{ type: 'text', content: 'rebasing onto origin/dev', timestamp: 7 }] }));
      runner.push(worker({ status: 'done', prUrl: 'https://github.com/o/r/pull/9', messages: [{ type: 'text', content: 'rebasing onto origin/dev', timestamp: 7 }] }));
      const res: any = await turn;
      expect(res.stopReason).toBe('end_turn');
      expect(texts(updates)).toContain('rebasing onto origin/dev');
      expect(texts(updates)).toContain('https://github.com/o/r/pull/9');
      expect(runner.actions).toEqual([]);
    });

    test('a reply to a run still paused for the update is queued and the turn follows it once it continues', async () => {
      const { bridge, runner, updates } = setup([updatePause()]);
      const turn = bridge.handle('session/prompt', { sessionId: 'w1', prompt: [{ type: 'text', text: 'carry on' }] });
      await tick();
      expect(runner.actions).toEqual([{ workerId: 'w1', action: 'message', message: 'carry on' }]);
      runner.push(worker({ status: 'working' }));
      runner.push(worker({ status: 'done' }));
      const res: any = await turn;
      expect(res.stopReason).toBe('end_turn');
      expect(texts(updates)).toMatch(/Finished/);
    });

    test('an error right after the update waits for the runner\'s re-pause before ending the turn', async () => {
      const { bridge, runner, updates } = setup([updatePause()]);
      const turn = bridge.handle('session/prompt', { sessionId: 'w1', prompt: [{ type: 'text', text: '/watch' }] });
      await tick();
      runner.push(worker({ status: 'error', error: 'Task failed on server' }));
      await new Promise(r => setTimeout(r, 20));
      runner.push(worker({ status: 'working' }));
      runner.push(worker({ status: 'done' }));
      await turn;
      expect(texts(updates)).not.toMatch(/Stopped with an error/);
      expect(texts(updates)).toMatch(/Finished/);
    });

    test('an error that stands past the grace still ends the turn', async () => {
      const { bridge, runner, updates } = setup([updatePause()], { updateErrorGraceMs: 30 });
      const turn = bridge.handle('session/prompt', { sessionId: 'w1', prompt: [{ type: 'text', text: '/watch' }] });
      await tick();
      runner.push(worker({ status: 'error', error: 'boom' }));
      await turn;
      expect(texts(updates)).toMatch(/Stopped with an error: boom/);
    });

    test('a run that stays paused past the follow window ends the turn on the notice', async () => {
      const { bridge, updates } = setup([updatePause()], { updateFollowMs: 30 });
      const res: any = await bridge.handle('session/prompt', { sessionId: 'w1', prompt: [{ type: 'text', text: '/watch' }] });
      expect(res.stopReason).toBe('end_turn');
      expect(texts(updates)).toMatch(/continues on its own/);
    });
  });

  test('/stop stops the worker', async () => {
    const { bridge, runner } = setup([worker({ status: 'working' })]);
    await bridge.handle('session/prompt', { sessionId: 'w1', prompt: [{ type: 'text', text: '/stop' }] });
    expect(runner.actions).toEqual([{ workerId: 'w1', action: 'stop' }]);
  });

  test('a new thread\'s task carries the ACP client\'s own name as its origin, not a guess', async () => {
    const { bridge, runner } = setup([]);
    await bridge.handle('initialize', { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'T3 Code', version: '1.2' } });
    const { sessionId }: any = await bridge.handle('session/new', { cwd: '/repos/app', mcpServers: [] });
    void bridge.handle('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'Say from Zed in the title' }] });
    await tick(); await tick();
    expect((runner.created[0].context as any).client).toEqual({ kind: 'acp', name: 'T3 Code', version: '0.0.0-test' });
  });

  test('a new thread\'s first message becomes a buildd task on this runner, and the turn follows it', async () => {
    const { bridge, runner, updates } = setup([]);
    const { sessionId }: any = await bridge.handle('session/new', { cwd: '/repos/app', mcpServers: [] });
    const turn = bridge.handle('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'Fix the login redirect\n\nIt loops on Safari.' }] });
    await tick(); await tick();
    // Filed reserved, so no other runner takes it before this runner's claim.
    expect(runner.created).toEqual([{ workspaceId: 'ws-app', title: 'Fix the login redirect', description: 'Fix the login redirect\n\nIt loops on Safari.', reserve: true, context: { client: { kind: 'acp', version: '0.0.0-test' }, callbackTarget: { kind: 't3_thread', threadId: expect.any(String) } } }]);
    expect(texts(updates)).toContain('Started a buildd task in app');

    runner.push(worker({ id: 'w-t1', taskId: 't1', status: 'working', messages: [{ type: 'text', content: 'On it', timestamp: 4 }] }));
    runner.push(worker({ id: 'w-t1', taskId: 't1', status: 'done', messages: [{ type: 'text', content: 'On it', timestamp: 4 }] }));
    const res: any = await turn;
    expect(res.stopReason).toBe('end_turn');
    expect(texts(updates)).toContain('On it');

    // the thread is that worker now: the next message is a follow-up, not a second task
    const next = bridge.handle('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'also Chrome' }] });
    await tick();
    runner.push(worker({ id: 'w-t1', status: 'working' }));
    runner.push(worker({ id: 'w-t1', status: 'done' }));
    await next;
    expect(runner.created).toHaveLength(1);
    expect(runner.actions).toEqual([{ workerId: 'w-t1', action: 'followup', message: 'also Chrome' }]);
  });

  test("T3 Code's envelope is unwrapped: the task, follow-ups and commands are what the user typed", async () => {
    // T3 wraps each message in its own instructions and runtime notes. Those are
    // for an agent running inside T3, not a buildd worker, and the first line of
    // the envelope made the task title "<t3_code_instructions>".
    const wrap = (req: string) => `<t3_code_instructions>
## T3 Code interaction mode: Default

Use delegate_task.
</t3_code_instructions>

<user_request>
${req}
</user_request>
<runtime_info>In case you're asked: you are running in T3 Code.</runtime_info>

<pull_request_linking>
Link each PR.
</pull_request_linking>`;
    const request = `Count open PRs

Only targeting dev.`;
    const { bridge, runner } = setup([]);
    const { sessionId }: any = await bridge.handle('session/new', { cwd: '/repos/app', mcpServers: [] });
    const turn = bridge.handle('session/prompt', { sessionId, prompt: [{ type: 'text', text: wrap(request) }] });
    await tick(); await tick();
    expect(runner.created).toEqual([{ workspaceId: 'ws-app', title: 'Count open PRs', description: request, reserve: true, context: { client: { kind: 'acp', version: '0.0.0-test' }, callbackTarget: { kind: 't3_thread', threadId: expect.any(String) } } }]);
    runner.push(worker({ id: 'w-t1', taskId: 't1', status: 'done' }));
    await turn;

    const next = bridge.handle('session/prompt', { sessionId, prompt: [{ type: 'text', text: wrap('also drafts') }] });
    await tick();
    runner.push(worker({ id: 'w-t1', status: 'working' }));
    runner.push(worker({ id: 'w-t1', status: 'done' }));
    await next;
    expect(runner.actions).toEqual([{ workerId: 'w-t1', action: 'followup', message: 'also drafts' }]);

    await bridge.handle('session/prompt', { sessionId, prompt: [{ type: 'text', text: wrap('/stop') }] });
    expect(runner.actions.at(-1)).toEqual({ workerId: 'w-t1', action: 'stop' });
  });

  test('the thread-to-worker link survives a bridge restart, so a resent message never makes a second task', async () => {
    const links = new Map<string, string>();
    const first = setup([], { links });
    const { sessionId }: any = await first.bridge.handle('session/new', { cwd: '/repos/app', mcpServers: [] });
    const turn = first.bridge.handle('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'Do it' }] });
    await tick(); await tick();
    first.runner.push(worker({ id: 'w-t1', status: 'done' }));
    await turn;

    // a fresh bridge process (T3 restarted its agent), same link store
    const second = setup(first.runner.workers, { links });
    await second.bridge.handle('session/load', { sessionId, cwd: '/repos/app', mcpServers: [] });
    const again = second.bridge.handle('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'Do it' }] });
    await tick();
    second.runner.push(worker({ id: 'w-t1', status: 'working' }));
    second.runner.push(worker({ id: 'w-t1', status: 'done' }));
    await again;
    expect(second.runner.created).toEqual([]);
    expect(second.runner.actions.map(a => a.action)).toEqual(['followup']);
  });

  test('a GitHub project that matches no workspace this runner reaches: one link to connect it, nothing created', async () => {
    const { bridge, runner, updates } = setup([], { githubRepoOf: async () => 'Acme/zzz' });
    const { sessionId }: any = await bridge.handle('session/new', { cwd: '/elsewhere/zzz', mcpServers: [] });
    const res: any = await bridge.handle('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'Do it' }] });
    expect(res.stopReason).toBe('end_turn');
    expect(runner.created).toEqual([]);
    const text = texts(updates);
    expect(text).toContain('Open this to connect Acme/zzz to buildd and let this runner work on it: https://buildd.example/app/connect-repo?repo=Acme%2Fzzz&runner=acct-1');
    // It names the repo, not a guess that the workspace is missing.
    expect(text).not.toMatch(/Connect the repo in buildd first/);
  });

  test('a GitHub project on a runner whose account is unknown points at Settings instead of a broken link', async () => {
    const runner = new FakeRunner();
    runner.info = null;
    const { bridge, updates } = setup([], { runner, githubRepoOf: async () => 'acme/zzz' });
    const { sessionId }: any = await bridge.handle('session/new', { cwd: '/elsewhere/zzz', mcpServers: [] });
    await bridge.handle('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'Do it' }] });
    const text = texts(updates);
    expect(text).toContain('acme/zzz');
    expect(text).not.toContain('/app/connect-repo');
    expect(text).toContain('https://buildd.dev/app/settings/connections');
  });

  test('a project with no GitHub remote says buildd needs one and that T3\'s own threads work here', async () => {
    const { bridge, runner, updates } = setup([], { githubRepoOf: async () => null });
    const { sessionId }: any = await bridge.handle('session/new', { cwd: '/elsewhere/zzz', mcpServers: [] });
    const res: any = await bridge.handle('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'Do it' }] });
    expect(res.stopReason).toBe('end_turn');
    expect(runner.created).toEqual([]);
    const text = texts(updates);
    expect(text).toMatch(/buildd works on GitHub repos/);
    expect(text).toMatch(/T3's own Claude or Codex threads work in this folder/);
    expect(text).not.toContain('connect-repo');
  });

  test('a remote folder the runner cannot read does not claim there is no GitHub remote', async () => {
    const { bridge, runner, updates } = setup([], { cwdExists: () => false, githubRepoOf: async () => null });
    const { sessionId }: any = await bridge.handle('session/new', { cwd: 'C:\\code\\zzz', mcpServers: [] });
    await bridge.handle('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'Do it' }] });
    expect(runner.created).toEqual([]);
    const text = texts(updates);
    expect(text).not.toMatch(/no GitHub remote/);
    expect(text).toMatch(/cannot see the folder/);
    expect(text).toContain('https://buildd.example/app/settings/connections');
  });

  test('several matching workspaces: the client is asked which, and a client without forms is told to choose', async () => {
    const runner = new FakeRunner();
    runner.workspaces = [{ id: 'ws-a', name: 'app', repo: 'acme/app' }, { id: 'ws-b', name: 'app', repo: 'acme/app' }];
    const asked = setup([], { runner, answer: async (p) => ({ action: 'accept', content: { answer: p.requestedSchema.properties.answer.oneOf[1].const } }) });
    await asked.bridge.handle('initialize', ELICITING_CLIENT);
    const { sessionId }: any = await asked.bridge.handle('session/new', { cwd: '/repos/app', mcpServers: [] });
    const turn = asked.bridge.handle('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'Do it' }] });
    await tick(); await tick(); await tick();
    expect(runner.created.map(c => c.workspaceId)).toEqual(['ws-b']);
    runner.push(worker({ id: 'w-t1', status: 'done' }));
    await turn;

    const plain = new FakeRunner();
    plain.workspaces = runner.workspaces;
    const told = setup([], { runner: plain });
    const s2: any = await told.bridge.handle('session/new', { cwd: '/repos/app', mcpServers: [] });
    await told.bridge.handle('session/prompt', { sessionId: s2.sessionId, prompt: [{ type: 'text', text: 'Do it' }] });
    expect(plain.created).toEqual([]);
    expect(texts(told.updates)).toMatch(/more than one buildd workspace/);
  });

  test('the first message names the role and the model the claimed worker will use', async () => {
    const runner = new FakeRunner();
    runner.claim = async (taskId: string) => ({ status: 200, body: { worker: worker({ id: `w-${taskId}`, taskId, messages: [], roleName: 'Builder', claimedModel: 'claude-opus-5-5' } as any) } });
    const { bridge, updates } = setup([], { runner });
    const { sessionId }: any = await bridge.handle('session/new', { cwd: '/repos/app', mcpServers: [] });
    void bridge.handle('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'Do it' }] });
    await tick(); await tick();
    expect(texts(updates)).toContain('Started a buildd task in app: “Do it” · Builder on claude-opus-5-5.');
  });

  test('a cwd absent on this machine marks the thread remote: names the runner and says changes are not in the checkout', async () => {
    const runner = new FakeRunner();
    runner.claim = async (taskId: string) => ({ status: 200, body: { worker: worker({ id: `w-${taskId}`, taskId, messages: [], roleName: 'Builder', branch: 'buildd/abc-do-it' } as any) } });
    const { bridge, updates } = setup([], { runner, cwdExists: () => false });
    const { sessionId }: any = await bridge.handle('session/new', { cwd: 'C:\\code\\app', mcpServers: [] });
    void bridge.handle('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'Do it' }] });
    await tick(); await tick();
    const t = texts(updates);
    expect(t).toContain('Started a buildd task in app: “Do it” · Builder, on runner coder-box, not this machine.');
    expect(t).toContain('Changes will be on branch buildd/abc-do-it and in its PR, not in your checkout.');
  });

  test('a cwd that exists here gets the plain first message', async () => {
    const runner = new FakeRunner();
    runner.claim = async (taskId: string) => ({ status: 200, body: { worker: worker({ id: `w-${taskId}`, taskId, messages: [], branch: 'b' } as any) } });
    const { bridge, updates } = setup([], { runner, cwdExists: () => true });
    const { sessionId }: any = await bridge.handle('session/new', { cwd: '/repos/app', mcpServers: [] });
    void bridge.handle('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'Do it' }] });
    await tick(); await tick();
    const t = texts(updates);
    expect(t).toContain('Started a buildd task in app: “Do it”.');
    expect(t).not.toMatch(/not this machine|your checkout/);
  });

  test('a claimed worker with a role but no known model names the role only', async () => {
    const runner = new FakeRunner();
    runner.claim = async (taskId: string) => ({ status: 200, body: { worker: worker({ id: `w-${taskId}`, taskId, messages: [], roleName: 'Builder' } as any) } });
    const { bridge, updates } = setup([], { runner });
    const { sessionId }: any = await bridge.handle('session/new', { cwd: '/repos/app', mcpServers: [] });
    void bridge.handle('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'Do it' }] });
    await tick(); await tick();
    const t = texts(updates);
    expect(t).toContain('Started a buildd task in app: “Do it” · Builder.');
    expect(t).not.toMatch(/ on /);
  });

  test('a task this runner cannot take is held for it, then freed, and the thread says why', async () => {
    const runner = new FakeRunner();
    runner.claimResult = { status: 400, body: { error: 'at max concurrent' } };
    const { bridge, updates } = setup([], { runner });
    const { sessionId }: any = await bridge.handle('session/new', { cwd: '/repos/app', mcpServers: [] });
    const res: any = await bridge.handle('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'Do it' }] });
    expect(res.stopReason).toBe('end_turn');
    expect(runner.created).toHaveLength(1);
    expect(texts(updates)).toMatch(/held for this runner for 20 minutes.*at max concurrent/s);
  });

  async function refusedWith(body: unknown, repo: string | null = 'acme/app') {
    const runner = new FakeRunner();
    runner.workspaces = [{ id: 'ws1', name: 'app', repo }] as any;
    runner.claimResult = { status: 400, body };
    const { bridge, updates } = setup([], { runner });
    const { sessionId }: any = await bridge.handle('session/new', { cwd: '/repos/app', mcpServers: [] });
    await bridge.handle('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'Do it' }] });
    return texts(updates);
  }

  test('an isolation deferral says the workspace needs isolation this runner lacks, and links the fix', async () => {
    const t = await refusedWith({ error: 'x', claimReason: 'all_candidates_deferred', exclusion: 'isolation_unenforced' });
    expect(t).toMatch(/needs isolation this runner does not give/);
    expect(t).toContain('https://buildd.example/app/connect-repo?repo=acme%2Fapp&runner=acct-1');
    expect(t).not.toMatch(/400|all_candidates_deferred/);
  });

  test('another deferral is named in words, not as the raw 400', async () => {
    const t = await refusedWith({ error: 'x', claimReason: 'all_candidates_deferred', exclusion: 'mission_concurrent' });
    expect(t).toMatch(/The server deferred it: mission is at its task limit\./);
    expect(t).not.toMatch(/400/);
  });

  test('a deferral with no gate named keeps the raw refusal', async () => {
    const t = await refusedWith({ error: 'plain', claimReason: 'all_candidates_deferred' });
    expect(t).toMatch(/refused that \(400\): plain/);
  });

  // The runner's own dispatch can claim the reserved task before the bridge's
  // explicit claim lands: that refusal is a race this runner won, not a refusal.
  test('a task this runner already took on its own is followed, not reported refused', async () => {
    const runner = new FakeRunner();
    runner.claimResult = { status: 400, body: { error: 'task is no longer available (may already be claimed or completed)' } };
    const { bridge, updates } = setup([], { runner });
    const { sessionId }: any = await bridge.handle('session/new', { cwd: '/repos/app', mcpServers: [] });
    const origCreate = runner.createTask.bind(runner);
    runner.createTask = async (input) => {
      const res = await origCreate(input);
      const taskId = (res.body as any).task.id;
      runner.workers = [...runner.workers, worker({ id: `w-${taskId}`, taskId, status: 'working', messages: [] })];
      return res;
    };
    const turn = bridge.handle('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'Do it' }] });
    await until(() => texts(updates).includes('Started a buildd task'));
    runner.push(worker({ id: 'w-t1', taskId: 't1', status: 'done', messages: [] }));
    const res: any = await turn;
    expect(res.stopReason).toBe('end_turn');
    expect(texts(updates)).not.toMatch(/could not take it now/);
    expect(texts(updates)).toMatch(/Finished\./);
  });

  test('a command in a thread with no task yet creates nothing', async () => {
    const { bridge, runner } = setup([]);
    const { sessionId }: any = await bridge.handle('session/new', { cwd: '/repos/app', mcpServers: [] });
    await bridge.handle('session/prompt', { sessionId, prompt: [{ type: 'text', text: '/watch' }] });
    expect(runner.created).toEqual([]);
  });

  test('a question mid-run is asked as a form, answered, and the run is followed on', async () => {
    const { bridge, runner, requests, updates } = setup([worker({ status: 'working' })], {
      answer: async () => ({ action: 'accept', content: { answer: 'SQLite' } }),
    });
    await bridge.handle('initialize', ELICITING_CLIENT);
    const turn = bridge.handle('session/prompt', { sessionId: 'w1', prompt: [{ type: 'text', text: '/watch' }] });
    await tick();
    runner.push(worker(question()));
    await tick(); await tick();
    expect(requests).toHaveLength(1);
    expect(requests[0].method).toBe('elicitation/create');
    expect(requests[0].params).toMatchObject({
      sessionId: 'w1',
      mode: 'form',
      message: 'Which DB?',
      requestedSchema: { type: 'object', required: ['answer'], properties: { answer: { type: 'string', oneOf: [
        { const: 'Postgres', title: 'Postgres', description: 'the default' },
        { const: 'SQLite', title: 'SQLite' },
      ] } } },
    });
    expect(runner.actions).toEqual([{ workerId: 'w1', action: 'answer', message: 'SQLite' }]);

    runner.push(worker({ status: 'working', messages: [{ type: 'text', content: 'Using SQLite', timestamp: 9 }] }));
    runner.push(worker({ status: 'done', messages: [{ type: 'text', content: 'Using SQLite', timestamp: 9 }] }));
    const res: any = await turn;
    expect(res.stopReason).toBe('end_turn');
    expect(texts(updates)).toContain('Using SQLite');
    expect(texts(updates)).not.toContain('Reply here to answer');
  });

  test('the same question re-sent while its answer is still being posted opens no second form', async () => {
    const { bridge, runner, requests } = setup([worker({ status: 'working' })], {
      answer: async () => ({ action: 'accept', content: { answer: 'SQLite' } }),
    });
    // hold the answer post open, as a loaded runner would
    let release!: () => void;
    const posted = new Promise<void>(r => { release = r; });
    const act = runner.act.bind(runner);
    runner.act = async (...args) => { const r = await act(...args); await posted; return r; };
    await bridge.handle('initialize', ELICITING_CLIENT);
    const turn = bridge.handle('session/prompt', { sessionId: 'w1', prompt: [{ type: 'text', text: '/watch' }] });
    await tick();
    runner.push(worker(question({ since: 's1' })));
    await until(() => runner.actions.length === 1);
    // the runner echoes the wait it is still answering
    runner.push(worker(question({ since: 's1' })));
    await tick(); await tick();
    release();
    await tick(); await tick();
    runner.push(worker(question({ since: 's1' })));
    await tick();
    expect(requests).toHaveLength(1);
    runner.push(worker({ status: 'done' }));
    await turn;
  });

  test('a question with no options is a free-text field', async () => {
    const { bridge, runner, requests } = setup([worker({ status: 'working' })], {
      answer: async () => ({ action: 'accept', content: { answer: 'staging' } }),
    });
    await bridge.handle('initialize', ELICITING_CLIENT);
    const turn = bridge.handle('session/prompt', { sessionId: 'w1', prompt: [{ type: 'text', text: '/watch' }] });
    await tick();
    runner.push(worker(question({ prompt: 'Which branch?', options: undefined })));
    await tick(); await tick();
    expect(requests[0].params.requestedSchema.properties.answer).toEqual({ type: 'string', title: 'Which branch?' });
    expect(runner.actions).toEqual([{ workerId: 'w1', action: 'answer', message: 'staging' }]);
    runner.push(worker({ status: 'done' }));
    await turn;
  });

  test('a permission request is a form too, never an auto-approvable permission request', async () => {
    const { bridge, runner, requests } = setup([worker({ status: 'working' })], {
      answer: async () => ({ action: 'accept', content: { answer: 'Deny' } }),
    });
    await bridge.handle('initialize', ELICITING_CLIENT);
    const turn = bridge.handle('session/prompt', { sessionId: 'w1', prompt: [{ type: 'text', text: '/watch' }] });
    await tick();
    runner.push(worker({ status: 'waiting', waitingFor: { type: 'permission', prompt: 'Permission required for Bash: rm -rf dist', options: [{ label: 'Allow once' }, { label: 'Deny' }] } }));
    await tick(); await tick();
    expect(requests.map(r => r.method)).toEqual(['elicitation/create']);
    expect(runner.actions).toEqual([{ workerId: 'w1', action: 'answer', message: 'Deny' }]);
    runner.push(worker({ status: 'done' }));
    await turn;
  });

  test('declining the form ends the turn on the question, so a typed reply still answers it', async () => {
    const { bridge, runner, updates } = setup([worker({ status: 'working' })], {
      answer: async () => ({ action: 'decline' }),
    });
    await bridge.handle('initialize', ELICITING_CLIENT);
    const turn = bridge.handle('session/prompt', { sessionId: 'w1', prompt: [{ type: 'text', text: '/watch' }] });
    await tick();
    runner.push(worker(question()));
    const res: any = await turn;
    expect(res.stopReason).toBe('end_turn');
    expect(runner.actions).toEqual([]);
    expect(texts(updates)).toContain('Reply here to answer');
  });

  test('an answer that arrives after the question was settled elsewhere is dropped', async () => {
    let respond!: (v: any) => void;
    const { bridge, runner } = setup([worker({ status: 'working' })], {
      answer: () => new Promise(r => { respond = r; }),
    });
    await bridge.handle('initialize', ELICITING_CLIENT);
    const turn = bridge.handle('session/prompt', { sessionId: 'w1', prompt: [{ type: 'text', text: '/watch' }] });
    await tick();
    runner.push(worker(question()));
    await tick();
    // answered from the dashboard meanwhile: the run moved on
    runner.push(worker({ status: 'working' }));
    respond({ action: 'accept', content: { answer: 'Postgres' } });
    await tick(); await tick();
    expect(runner.actions).toEqual([]);
    runner.push(worker({ status: 'done' }));
    await turn;
  });

  test('a client without forms gets the question as text', async () => {
    const { bridge, runner, requests, updates } = setup([worker({ status: 'working' })]);
    await bridge.handle('initialize', { protocolVersion: 1, clientCapabilities: {} });
    const turn = bridge.handle('session/prompt', { sessionId: 'w1', prompt: [{ type: 'text', text: '/watch' }] });
    await tick();
    runner.push(worker(question()));
    await turn;
    expect(requests).toEqual([]);
    expect(texts(updates)).toContain('1. Postgres — the default');
  });

  test('the turn ends with what the run cost, and says what kind of dollars they are', async () => {
    const { bridge, runner, updates } = setup([worker({ status: 'working' })]);
    const turn = bridge.handle('session/prompt', { sessionId: 'w1', prompt: [{ type: 'text', text: '/watch' }] });
    await tick();
    runner.push(worker({ status: 'done', spend: { usd: 1.234, kind: 'plan' } } as any));
    const res: any = await turn;
    expect(texts(updates)).toContain('$1.23 at list price (plan usage, not billed)');
    expect(res._meta).toEqual({ buildd: { spend: { usd: 1.234, kind: 'plan' } } });
  });

  test('an unknown method is a JSON-RPC method-not-found', async () => {
    const { bridge } = setup();
    await expect(bridge.handle('session/fork', {})).rejects.toMatchObject({ code: -32601 });
  });
});

describe('_meta.buildd on a new thread', () => {
  const send = (bridge: AcpBridge, sessionId: string, text = 'Add a retry to the sync job') =>
    bridge.handle('session/prompt', { sessionId, prompt: [{ type: 'text', text }] });
  const finish = async (runner: FakeRunner, turn: Promise<unknown>) => {
    await tick(); await tick();
    runner.push(worker({ id: 'w-t1', taskId: 't1', status: 'done', messages: [] }));
    await turn;
  };

  test('fields given at session/new reach createTask', async () => {
    const { runner, bridge } = setup([]);
    const { sessionId }: any = await bridge.handle('session/new', {
      cwd: '/repos/app', mcpServers: [],
      _meta: { buildd: { missionId: 'm-1', roleSlug: 'builder', priority: 7, kind: 'feature' } },
    });
    await finish(runner, send(bridge, sessionId));
    expect(runner.created).toHaveLength(1);
    expect(runner.created[0]).toMatchObject({ workspaceId: 'ws-app', missionId: 'm-1', roleSlug: 'builder', priority: 7, kind: 'feature' });
  });

  test('fields on the first prompt reach createTask', async () => {
    const { runner, bridge } = setup([]);
    const { sessionId }: any = await bridge.handle('session/new', { cwd: '/repos/app', mcpServers: [] });
    await finish(runner, bridge.handle('session/prompt', {
      sessionId, prompt: [{ type: 'text', text: 'Do the thing' }], _meta: { buildd: { missionId: 'm-2', roleSlug: 'researcher' } },
    }));
    expect(runner.created[0]).toMatchObject({ missionId: 'm-2', roleSlug: 'researcher' });
  });

  test('a mission the server refuses files no task and says why', async () => {
    const { runner, bridge, updates } = setup([]);
    runner.createResult = { status: 403, body: { error: 'Mission is outside your team' } };
    const { sessionId }: any = await bridge.handle('session/new', {
      cwd: '/repos/app', mcpServers: [], _meta: { buildd: { missionId: 'm-other' } },
    });
    const res: any = await send(bridge, sessionId);
    expect(res.stopReason).toBe('end_turn');
    expect(runner.created).toHaveLength(0);
    expect(runner.actions).toHaveLength(0);
    expect(texts(updates)).toContain('Mission is outside your team');
    expect(texts(updates)).toContain('did not create');
  });

  test('no _meta sends exactly today\'s fields plus the origin context', async () => {
    const { runner, bridge } = setup([]);
    const { sessionId }: any = await bridge.handle('session/new', { cwd: '/repos/app', mcpServers: [] });
    await finish(runner, send(bridge, sessionId));
    expect(Object.keys(runner.created[0]).sort()).toEqual(['context', 'description', 'reserve', 'title', 'workspaceId']);
  });
});

describe('T3 delegation: role line and directive line', () => {
  const ROLE = 'Act as the implementation sub-agent for this task.';
  const run = async (text: string, meta?: unknown, createResult?: { status: number; body: unknown }) => {
    const { runner, bridge, updates } = setup([]);
    if (createResult) runner.createResult = createResult;
    const { sessionId }: any = await bridge.handle('session/new', { cwd: '/repos/app', mcpServers: [], ...(meta ? { _meta: meta } : {}) });
    const turn = bridge.handle('session/prompt', { sessionId, prompt: [{ type: 'text', text }] });
    await tick(); await tick();
    runner.push(worker({ id: 'w-t1', taskId: 't1', status: 'done', messages: [] }));
    await turn;
    return { runner, updates };
  };

  test('the role line is not the title or in the description', async () => {
    const { runner } = await run(`${ROLE}\n\nAdd a retry to the sync job\nwith backoff`);
    expect(runner.created[0].title).toBe('Add a retry to the sync job');
    expect(runner.created[0].description).not.toContain(ROLE);
    expect(runner.created[0].description).toBe('Add a retry to the sync job\nwith backoff');
  });

  test('the linked-environment relay line is not the title or in the description', async () => {
    const RELAY = "[T3 Code: this message came through T3 Code's tools, not from the user typing in this chat.]";
    const { runner } = await run(`${RELAY}\n\nCheck the runner hostname\nthen finish`);
    expect(runner.created[0].title).toBe('Check the runner hostname');
    expect(runner.created[0].description).toBe('Check the runner hostname\nthen finish');
  });

  test('the relay line and the role line together are both dropped', () => {
    const RELAY = "[T3 Code: this message came through T3 Code's tools, not from the user typing in this chat.]";
    expect(userTextFrom(`${RELAY}\n\n${ROLE}\n\nDo it`)).toBe('Do it');
  });

  test('other first lines are kept', () => {
    expect(userTextFrom('[T3 Code is great]\nGo')).toContain('[T3 Code is great]');
    expect(userTextFrom('Act as the reviewer for this task.\nGo')).toContain('Act as the reviewer');
  });

  test('a directive line files the task in that mission and is removed', async () => {
    const { runner } = await run(`${ROLE}\n\nbuildd: mission=ab12cd34 role=builder priority=3 kind=feature\nAdd a retry`);
    expect(runner.created[0]).toMatchObject({ missionId: 'ab12cd34', roleSlug: 'builder', priority: 3, kind: 'feature', title: 'Add a retry', description: 'Add a retry' });
  });

  test('_meta.buildd wins over the directive', async () => {
    const { runner } = await run('buildd: mission=from-text role=builder\nDo it', { buildd: { missionId: 'from-meta' } });
    expect(runner.created[0]).toMatchObject({ missionId: 'from-meta', roleSlug: 'builder' });
  });

  test('a mission from another team is refused', async () => {
    const { runner, updates } = await run('buildd: mission=m-other\nDo it', undefined, { status: 403, body: { error: 'Mission is outside your team' } });
    expect(runner.created).toHaveLength(0);
    expect(texts(updates)).toContain('Mission is outside your team');
  });

  test('an unrecognised buildd: line stays as text', async () => {
    const { runner } = await run('buildd: is great\nDo it');
    expect(runner.created[0].title).toBe('buildd: is great');
  });
});

describe('thread notes: a task remembers the thread that filed it', () => {
  const notes = (runner: FakeRunner, ...texts: string[]) => {
    (runner as any).threadEvents = async () => texts.map((text, i) => ({ key: `t1:e${i}`, taskId: 't1', event: `e${i}`, text }));
  };
  const withShown = () => {
    const shown = new Set<string>();
    return { shown, store: { has: (t: string, k: string) => shown.has(`${t}|${k}`), add: (t: string, k: string) => { shown.add(`${t}|${k}`); } } };
  };
  const mk = (runner: FakeRunner, store: any) => new AcpBridge({
    runner, shownNotes: store, links: { get: () => 'w1', set: () => {} }, notify: (s, u) => sent.push({ s, u }),
    repoRootOf: async () => null, projectNamesOf: async () => [], version: 't', settleGraceMs: 20,
  });
  let sent: Array<{ s: string; u: any }> = [];

  test('a new thread files its task with a t3_thread callback target naming the thread', async () => {
    const { runner, bridge } = setup([]);
    const { sessionId }: any = await bridge.handle('session/new', { cwd: '/repos/app', mcpServers: [] });
    const turn = bridge.handle('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'Do it' }] });
    await tick(); await tick();
    runner.push(worker({ id: 'w-t1', taskId: 't1', status: 'done', messages: [] }));
    await turn;
    expect((runner.created[0].context as any).callbackTarget).toEqual({ kind: 't3_thread', threadId: sessionId });
  });

  test('unseen notes ride the next turn once, before the reply is handled', async () => {
    sent = [];
    const runner = new FakeRunner();
    runner.workers = [worker({ id: 'w1', status: 'done' })];
    notes(runner, 'buildd: started', 'buildd: opened a pull request');
    const { store } = withShown();
    const bridge = mk(runner, store);
    await bridge.handle('session/prompt', { sessionId: 'w1', prompt: [{ type: 'text', text: '/watch' }] });
    const first = texts(sent.map(x => ({ update: x.u })));
    expect(first).toContain('buildd: started');
    expect(first).toContain('buildd: opened a pull request');
    sent = [];
    await bridge.handle('session/prompt', { sessionId: 'w1', prompt: [{ type: 'text', text: '/watch' }] });
    expect(texts(sent.map(x => ({ update: x.u })))).not.toContain('buildd: started');
  });

  test('a note for a different task arriving during a turn is shown on the next turn', async () => {
    sent = [];
    const runner = new FakeRunner();
    runner.workers = [worker({ id: 'w1', taskId: 't1', status: 'done' })];
    let phase = 0;
    (runner as any).threadEvents = async () => phase === 0 ? [] : [{ key: 't2:failed', taskId: 't2', event: 'failed', text: 'buildd: other failed' }];
    const bridge = mk(runner, withShown().store);
    const orig = (bridge as any).promptTurn.bind(bridge);
    (bridge as any).promptTurn = async (p: any) => { phase = 1; return orig(p); };
    await bridge.handle('session/prompt', { sessionId: 'w1', prompt: [{ type: 'text', text: '/watch' }] });
    expect(texts(sent.map(x => ({ update: x.u })))).not.toContain('buildd: other failed');
    sent = [];
    (bridge as any).promptTurn = orig;
    await bridge.handle('session/prompt', { sessionId: 'w1', prompt: [{ type: 'text', text: '/watch' }] });
    expect(texts(sent.map(x => ({ update: x.u })))).toContain('buildd: other failed');
  });

  test('a failing notes read never blocks the turn', async () => {
    sent = [];
    const runner = new FakeRunner();
    runner.workers = [worker({ id: 'w1', status: 'done' })];
    (runner as any).threadEvents = async () => { throw new Error('server down'); };
    const bridge = mk(runner, withShown().store);
    const res: any = await bridge.handle('session/prompt', { sessionId: 'w1', prompt: [{ type: 'text', text: '/watch' }] });
    expect(res.stopReason).toBe('end_turn');
  });
});

describe('delegated attribution line and race wording', () => {
  const ATTR = '[T3 Code: the agent in T3 thread "abc-123" sent this message, not the user.]';
  const ROLE = 'Act as the implementation sub-agent for this task.';

  test('title skips a bracketed attribution line and a generic opener', () => {
    expect(taskTitleFrom(`${ATTR}\n\n${ROLE}\n\nFix the sync job\nmore`)).toBe('Fix the sync job');
    expect(taskTitleFrom(`${ATTR}\nFix it`)).toBe('Fix it');
    expect(taskTitleFrom('[T3 Code: a note that was not written by the user]\nGo')).toBe('Go');
  });
  test('title keeps ordinary bracketed first lines and falls back when only attribution remains', () => {
    expect(taskTitleFrom('[WIP] Fix it')).toBe('[WIP] Fix it');
    expect(taskTitleFrom(ATTR)).toBe(ATTR);
  });

  const file = async (text: string, runner = new FakeRunner(), installedVersion?: () => string) => {
    const { bridge, updates } = setup([], { runner, installedVersion });
    const { sessionId }: any = await bridge.handle('session/new', { cwd: '/repos/app', mcpServers: [] });
    const turn = bridge.handle('session/prompt', { sessionId, prompt: [{ type: 'text', text }] });
    return { runner, updates, turn };
  };

  test('the attribution stays in the description, out of the title', async () => {
    const { runner, updates, turn } = await file(`${ATTR}\n\nAdd retries`);
    await until(() => runner.created.length > 0);
    expect(runner.created[0].title).toBe('Add retries');
    expect(runner.created[0].description).toContain(ATTR);
    await until(() => texts(updates).includes('Started'));
    runner.push(worker({ id: 'w-t1', taskId: 't1', status: 'done', messages: [] }));
    await turn;
  });

  test('a worker that shows up a moment after the refused claim is still followed', async () => {
    const runner = new FakeRunner();
    runner.claimResult = { status: 400, body: { error: 'task is no longer available (may already be claimed or completed)' } };
    const { updates, turn } = await file('Do it', runner);
    await until(() => runner.created.length > 0);
    setTimeout(() => { runner.workers = [worker({ id: 'w-t1', taskId: 't1', status: 'working', messages: [] })]; }, 50);
    await until(() => texts(updates).includes('Started a buildd task'));
    runner.push(worker({ id: 'w-t1', taskId: 't1', status: 'done', messages: [] }));
    await turn;
    expect(texts(updates)).not.toMatch(/could not|refused/);
  });

  test('a lost claim race that never shows a worker is not worded as a failure', async () => {
    const runner = new FakeRunner();
    runner.claimResult = { status: 400, body: { error: 'task is no longer available (may already be claimed or completed)' } };
    const { updates, turn } = await file('Do it', runner);
    await turn;
    const t = texts(updates);
    expect(t).toMatch(/not a failure/);
    expect(t).not.toMatch(/refused|could not/);
  });

  test('the task context carries the bridge version, and flags a stale process', async () => {
    const a = await file('Do it');
    await until(() => a.runner.created.length > 0);
    expect((a.runner.created[0].context as any).client.version).toBe('0.0.0-test');
    expect((a.runner.created[0].context as any).client.stale).toBeUndefined();
    await until(() => texts(a.updates).includes('Started'));
    a.runner.push(worker({ id: 'w-t1', taskId: 't1', status: 'done', messages: [] }));
    await a.turn;

    const b = await file('Do it', new FakeRunner(), () => '9.9.9');
    await until(() => b.runner.created.length > 0);
    expect((b.runner.created[0].context as any).client).toMatchObject({ version: '0.0.0-test', stale: true, installedVersion: '9.9.9' });
    await until(() => texts(b.updates).includes('restart it'));
    b.runner.push(worker({ id: 'w-t1', taskId: 't1', status: 'done', messages: [] }));
    await b.turn;
  });
});
