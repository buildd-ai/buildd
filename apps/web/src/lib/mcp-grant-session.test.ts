/**
 * Workspace references on an account-level grant session resolve among the
 * granted workspaces only (lib/mcp-grants.ts resolveGrantWorkspaceRef), and a
 * refusal lists granted choices only and never echoes the reference
 * (lib/mcp-grant-session.ts). The SQL side (granted ∩ membership) is covered
 * on real Postgres in tests/db/mcp-canonical-transport.test.ts.
 */
import { describe, expect, it } from 'bun:test';
import { grantTokenScopes, resolveGrantWorkspaceRef, type GrantWorkspaceChoice } from './mcp-grants';
import { GRANT_CHOICES_SHOWN, callWorkspaceRef, grantCreateTarget, grantWorkspaceRefusal, refNamesWorkspace, suggestWorkspaces, workspaceRefFor } from './mcp-grant-session';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';
const UNGRANTED = '44444444-4444-4444-8444-444444444444';

const choice = (workspaceId: string, name: string, repo: string | null, teamId = 't1'): GrantWorkspaceChoice =>
  ({ workspaceId, name, repo, teamId, teamName: teamId, level: 'worker', access: 'read-write' });

const choices = [choice(A, 'web', 'acme/web'), choice(B, 'web', 'other/web', 't2'), choice(C, 'api', 'acme/api')];

describe('resolveGrantWorkspaceRef', () => {
  it('no reference: the only workspace, else required', () => {
    expect(resolveGrantWorkspaceRef([choices[0]], null)).toMatchObject({ kind: 'ok', workspace: { workspaceId: A } });
    expect(resolveGrantWorkspaceRef(choices, undefined)).toMatchObject({ kind: 'required' });
    expect(resolveGrantWorkspaceRef(choices, '  ')).toMatchObject({ kind: 'required' });
  });

  it('a granted UUID resolves; any other UUID is not_granted', () => {
    expect(resolveGrantWorkspaceRef(choices, C.toUpperCase())).toMatchObject({ kind: 'ok', workspace: { workspaceId: C } });
    expect(resolveGrantWorkspaceRef(choices, UNGRANTED)).toMatchObject({ kind: 'not_granted' });
  });

  it('owner/repo in any stored form resolves exactly, never by substring', () => {
    expect(resolveGrantWorkspaceRef(choices, 'acme/web')).toMatchObject({ kind: 'ok', workspace: { workspaceId: A } });
    expect(resolveGrantWorkspaceRef(choices, 'https://github.com/Acme/Web.git')).toMatchObject({ kind: 'ok', workspace: { workspaceId: A } });
    expect(resolveGrantWorkspaceRef(choices, 'acme/we')).toMatchObject({ kind: 'not_granted' });
  });

  it('a name matching several granted workspaces is ambiguous, with only those as choices', () => {
    const r = resolveGrantWorkspaceRef(choices, 'web');
    expect(r.kind).toBe('ambiguous');
    expect(r.kind === 'ambiguous' && r.choices.map((c) => c.workspaceId).sort()).toEqual([A, B].sort());
    expect(resolveGrantWorkspaceRef(choices, 'API')).toMatchObject({ kind: 'ok', workspace: { workspaceId: C } });
  });
});

describe('grantWorkspaceRefusal', () => {
  it('names granted choices only and never the reference', () => {
    const r = resolveGrantWorkspaceRef(choices, UNGRANTED);
    if (r.kind === 'ok') throw new Error('expected a refusal');
    const text = grantWorkspaceRefusal(r).content[0].text;
    expect(JSON.parse(text).error).toBe('workspace_not_granted');
    expect(text).not.toContain(UNGRANTED);
    for (const id of [A, B, C]) expect(text).toContain(id);
  });

  it('caps the listed choices and says how many more there are', () => {
    const many = Array.from({ length: GRANT_CHOICES_SHOWN + 3 }, (_, i) => choice(`${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`, `w${i}`, null));
    const body = JSON.parse(grantWorkspaceRefusal({ kind: 'required', choices: many }).content[0].text);
    expect(body.choices.length).toBe(GRANT_CHOICES_SHOWN);
    expect(body.more).toBe(3);
    // Nothing is cut silently: the rest are still named, by ref.
    expect(body.moreRefs).toEqual([`w${GRANT_CHOICES_SHOWN}`, `w${GRANT_CHOICES_SHOWN + 1}`, `w${GRANT_CHOICES_SHOWN + 2}`]);
  });

  const many = [
    choice(A, 'audio-inbox', 'acme/audio-inbox'),
    choice(B, 'web', 'acme/web'),
    choice(C, 'web', 'other/web', 't2'),
  ];
  const refuse = (tool: string | undefined, args?: Record<string, unknown>) =>
    JSON.parse(grantWorkspaceRefusal({ kind: 'required', choices: many }, { tool, args }).content[0].text);

  it('choices lead with the name and a ref that resolves; the UUID comes last', () => {
    const body = refuse('recall', { query: 'x' });
    expect(Object.keys(body.choices[0])).toEqual(['name', 'ref', 'repo', 'team', 'workspaceId']);
    // A unique name is its own ref; a shared one falls back to owner/repo.
    expect(body.choices.map((c: { ref: string }) => c.ref)).toEqual(['audio-inbox', 'acme/web', 'other/web']);
    for (const c of body.choices) {
      expect(resolveGrantWorkspaceRef(many, c.ref)).toMatchObject({ kind: 'ok', workspace: { workspaceId: c.workspaceId } });
    }
  });

  it('recall: says workspaceId is a top-level argument and gives a working example', () => {
    const body = refuse('recall', { query: 'CI flake' });
    expect(body.error).toBe('workspace_required');
    expect(body.message).toContain('top-level workspaceId argument of recall');
    expect(body.message).not.toContain('in params');
    expect(body.example).toBe('recall {"query":"CI flake","workspaceId":"audio-inbox"}');
    const example = JSON.parse(body.example.slice('recall '.length));
    expect(resolveGrantWorkspaceRef(many, example.workspaceId).kind).toBe('ok');
  });

  it('learn: the example is a complete learn call', () => {
    const example = JSON.parse(refuse('learn', { type: 'gotcha', title: 't', content: 'c' }).example.slice('learn '.length));
    expect(example).toMatchObject({ type: 'gotcha', workspaceId: 'audio-inbox' });
    expect(example.title && example.content).toBeTruthy();
  });

  it('group tools: workspaceId goes inside params, and the call\'s other params are not echoed', () => {
    const body = refuse('buildd_tasks', { action: 'list_tasks', params: { status: 'secret-ish' } });
    expect(body.message).toContain('params.workspaceId of buildd_tasks');
    expect(body.example).toStartWith('buildd_tasks {"action":"list_tasks","params":{"workspaceId":"audio-inbox"');
    expect(body.example).not.toContain('secret-ish');
  });

  it('did you mean: a string argument that names a workspace up to spacing and case', () => {
    expect(refuse('recall', { query: 'audio inbox' }).didYouMean).toEqual(['audio-inbox']);
    expect(refuse('recall', { query: 'gotchas in Audio_Inbox recordings' }).didYouMean).toEqual(['audio-inbox']);
    expect(refuse('recall', { query: 'audio-inbx' }).didYouMean).toEqual(['audio-inbox']);
    // The example then uses the suggestion.
    expect(refuse('recall', { query: 'audio inbox' }).example).toContain('"workspaceId":"audio-inbox"');
    expect(refuse('recall', { query: 'unrelated text' }).didYouMean).toBeUndefined();
  });

  it('did you mean on a not_granted reference suggests granted names only, never the reference', () => {
    const r = resolveGrantWorkspaceRef(many, 'audio inbox');
    if (r.kind === 'ok') throw new Error('expected a refusal');
    const text = grantWorkspaceRefusal(r, { tool: 'recall', args: { query: 'q', workspaceId: 'audio inbox' } }).content[0].text;
    const body = JSON.parse(text);
    expect(body.error).toBe('workspace_not_granted');
    expect(body.didYouMean).toEqual(['audio-inbox']);
    expect(text).not.toContain('audio inbox');
  });
});

describe('workspaceId forms on recall / learn (account-level connection)', () => {
  // callWorkspaceRef reads the flat workspaceId of recall / learn, and the
  // route resolves it with resolveGrantWorkspaceRef among granted choices.
  const granted = [choice(A, 'audio-inbox', 'acme/audio-inbox'), choice(C, 'api', 'acme/api')];
  for (const [form, ref] of [['name', 'audio-inbox'], ['owner/repo', 'acme/audio-inbox'], ['UUID', A]] as const) {
    it(`a ${form} resolves`, () => {
      for (const tool of ['recall', 'learn']) {
        const args = { query: 'q', workspaceId: ref };
        const { ref: named, holder } = callWorkspaceRef(args);
        expect({ tool, named }).toEqual({ tool, named: ref });
        expect(holder).toBe(args);
        expect(resolveGrantWorkspaceRef(granted, named)).toMatchObject({ kind: 'ok', workspace: { workspaceId: A } });
      }
    });
  }

  it('a write names no workspace: refused, never routed to a default', () => {
    const { ref } = callWorkspaceRef({ type: 'gotcha', title: 't', content: 'c' });
    expect(ref).toBeNull();
    expect(resolveGrantWorkspaceRef(granted, ref).kind).toBe('required');
  });
});

describe('refNamesWorkspace (a connection bound to one workspace)', () => {
  const ws = { id: A, name: 'audio-inbox', repo: 'https://github.com/Acme/Audio-Inbox' };
  it('accepts the bound workspace by name, owner/repo or UUID', () => {
    for (const ref of ['audio-inbox', 'Audio-Inbox', 'acme/audio-inbox', A, A.toUpperCase()]) expect({ ref, ok: refNamesWorkspace(ref, ws) }).toEqual({ ref, ok: true });
  });
  it('refuses any other workspace', () => {
    for (const ref of ['web', 'acme/web', B]) expect({ ref, ok: refNamesWorkspace(ref, ws) }).toEqual({ ref, ok: false });
  });
});

describe('workspaceRefFor / suggestWorkspaces', () => {
  it('falls back to the UUID when neither name nor repo is unique', () => {
    const dup = [choice(A, 'web', null), choice(B, 'web', null)];
    expect(workspaceRefFor(dup[0], dup)).toBe(A);
  });
  it('ignores the action argument and short names', () => {
    expect(suggestWorkspaces({ action: 'api' }, [choice(C, 'api', null)])).toEqual([]);
  });
});

describe('grantTokenScopes', () => {
  it('a read-only grant reads only; a write grant keeps role-level permissions', () => {
    expect(grantTokenScopes(['read'])).toEqual(['tasks:read', 'analytics:read']);
    expect(grantTokenScopes(['read', 'write'])).toBeNull();
  });
});

describe('grantCreateTarget (manage_workspaces create on an account-level connection)', () => {
  const create = (params: Record<string, unknown> = {}) => ({ action: 'manage_workspaces', params: { action: 'create', name: 'n', ...params } });
  const refusalBody = (r: ReturnType<typeof grantCreateTarget>) => {
    if (!r || r.kind !== 'refused') throw new Error('expected a refusal');
    return JSON.parse(r.result.content[0].text);
  };

  it('is not applicable to any other call', () => {
    expect(grantCreateTarget({ action: 'manage_workspaces', params: { action: 'list' } }, choices)).toBeNull();
    expect(grantCreateTarget({ action: 'list_tasks', params: {} }, choices)).toBeNull();
    expect(grantCreateTarget(undefined, choices)).toBeNull();
  });

  it('one reachable team: binds to a workspace in it and passes its teamId on', () => {
    const args = create();
    const r = grantCreateTarget(args, [choices[0], choices[2]]);
    expect(r).toMatchObject({ kind: 'ok', workspace: { teamId: 't1' } });
    expect(args.params.teamId).toBe('t1');
  });

  it('several teams and none named: refused with the team choices, nothing picked', () => {
    const body = refusalBody(grantCreateTarget(create(), choices));
    expect(body.error).toBe('team_required');
    expect(body.teams.map((t: { teamId: string }) => t.teamId).sort()).toEqual(['t1', 't2']);
  });

  it('a team named by id or by name resolves among reachable teams only', () => {
    expect(grantCreateTarget(create({ teamId: 't2' }), choices)).toMatchObject({ kind: 'ok', workspace: { workspaceId: B } });
    const byName = create({ team: 'T2' });
    expect(grantCreateTarget(byName, choices)).toMatchObject({ kind: 'ok', workspace: { teamId: 't2' } });
    expect(byName.params.teamId).toBe('t2');
    // A team name passed in teamId works too.
    expect(grantCreateTarget(create({ teamId: 't1' }), choices)).toMatchObject({ kind: 'ok', workspace: { teamId: 't1' } });
  });

  it("the connection's own default workspace anchors a create that names no team", () => {
    expect(grantCreateTarget(create(), choices, choices[1])).toMatchObject({ kind: 'ok', workspace: { teamId: 't2' } });
  });

  it('a team the connection does not reach is refused and never echoed', () => {
    const r = grantCreateTarget(create({ teamId: UNGRANTED }), choices);
    const body = refusalBody(r);
    expect(body.error).toBe('team_not_granted');
    expect(JSON.stringify(body)).not.toContain(UNGRANTED);
  });

  it('a workspaceId with no team named anchors the create in that workspace\'s team', () => {
    const args = create({ workspaceId: B });
    expect(grantCreateTarget(args, choices)).toMatchObject({ kind: 'ok', workspace: { workspaceId: B } });
    expect(args.params.teamId).toBe('t2');
    expect(refusalBody(grantCreateTarget(create({ workspaceId: UNGRANTED }), choices)).error).toBe('workspace_not_granted');
  });
});
