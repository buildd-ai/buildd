import { describe, it, expect, beforeEach, mock } from 'bun:test';

// ── GitHub API mock ───────────────────────────────────────────────────────────

type Call = { path: string; options: RequestInit };
const calls: Call[] = [];
let listResponse: unknown = [];
let shouldThrow = false;

const mockGithubApi = mock(async (_installationId: number, path: string, options: RequestInit = {}) => {
  calls.push({ path, options });
  if (shouldThrow) throw new Error('GitHub API error: 403 forbidden');
  if (options.method === undefined || options.method === 'GET') return listResponse;
  return { id: 999 };
});

mock.module('@/lib/github', () => ({ githubApi: mockGithubApi }));

// ── Team timezone mock ────────────────────────────────────────────────────────

let workspaceTimezone = 'UTC';
const workspaceTimezoneCalls: Array<string | null | undefined> = [];
mock.module('@/lib/team-timezone', () => ({
  getWorkspaceTimezone: async (workspaceId?: string | null) => {
    workspaceTimezoneCalls.push(workspaceId);
    return workspaceTimezone;
  },
}));

const {
  ACTIVITY_COMMENT_MARKER,
  SPINNER_PATH,
  appendPrActivity,
  parsePrActivityState,
  parsePrActivityFold,
  renderPrActivityComment,
  formatOffset,
  GLYPH,
  MAX_ACTIVITY_ENTRIES,
  MAX_NOTE_CHARS,
} = await import('./pr-activity-comment');
type PrActivityEntry = import('./pr-activity-comment').PrActivityEntry;

function bodyOf(call: Call): string {
  return JSON.parse(call.options.body as string).body as string;
}

beforeEach(() => {
  calls.length = 0;
  listResponse = [];
  shouldThrow = false;
  workspaceTimezone = 'UTC';
  workspaceTimezoneCalls.length = 0;
  mockGithubApi.mockClear();
});

// The #2658 scenario, one fix iteration end to end. Timestamps are spaced so
// the offsets are easy to read in assertions.
const T0 = '2026-09-23T11:31:00.000Z';
const at = (mins: number) => new Date(Date.parse(T0) + mins * 60_000).toISOString();
const TASK = 'https://buildd.dev/app/tasks/fix-1';
const FEEDBACK =
  'In apps/web/src/lib/foo.ts:120 the retry path swallows the error.\nPlease surface it and add a regression test.';

const reviewing = { kind: 'reviewing' as const, at: at(0) };
const queued = {
  kind: 'review_changes_requested' as const,
  iteration: 1, maxIterations: 3, note: FEEDBACK, taskUrl: TASK, at: at(9),
};
const fixing = { kind: 'fix_started' as const, iteration: 1, maxIterations: 3, taskUrl: TASK, at: at(14) };
const pushed = { kind: 'changes_pushed' as const, sha: 'abc1234', at: at(26) };
const rereview = { kind: 'reviewing' as const, at: at(27) };
const approved = { kind: 'review_approved' as const, note: 'Error now surfaces; test covers it.', at: at(35) };

function headerOf(body: string): string {
  return body.split('\n')[1];
}

describe('status derivation — queued is never shown as working', () => {
  it('a request-changes review reads as a queued fix, with a task link and no spinner', () => {
    const body = renderPrActivityComment([reviewing, queued]);
    const header = headerOf(body);
    expect(header).toContain('**Fix 1 of 3 queued**');
    expect(header).toContain('waiting for an agent');
    expect(header).toContain(`[Open in Buildd](${TASK})`);
    expect(header).toContain(GLYPH.waiting);
    // The bug: "buildd is pushing fixes" while the fix task had no worker.
    expect(body).not.toContain(SPINNER_PATH);
    expect(body.toLowerCase()).not.toContain('pushing');
  });

  it('links the fix task once in the timeline, not on every row', () => {
    const body = renderPrActivityComment([reviewing, queued, fixing]);
    const rows = body.split('\n').filter((l) => l.startsWith('- '));
    expect(rows.filter((r) => r.includes(TASK))).toHaveLength(1);
  });

  it('only a claimed fix animates and says Fixing', () => {
    const header = headerOf(renderPrActivityComment([reviewing, queued, fixing]));
    expect(header).toContain(SPINNER_PATH);
    expect(header).toContain('**Fixing · fix 1 of 3**');
  });

  it('a push waits on checks, naming the short sha', () => {
    const header = headerOf(renderPrActivityComment([reviewing, queued, fixing, pushed]));
    expect(header).toContain('**Pushed `abc1234`**');
    expect(header).toContain('waiting for checks');
    expect(header).not.toContain(SPINNER_PATH);
  });

  it('a review after a fix is a re-review, and says which fix', () => {
    const header = headerOf(renderPrActivityComment([reviewing, queued, fixing, pushed, rereview]));
    expect(header).toContain('**Re-reviewing · after fix 1 of 3**');
    expect(header).toContain(SPINNER_PATH);
  });

  it('approval is an outcome, not motion', () => {
    const header = headerOf(renderPrActivityComment([reviewing, queued, fixing, pushed, rereview, approved]));
    expect(header).toContain(`${GLYPH.done} **Approved**`);
    expect(header).toContain('merging once checks pass');
    expect(header).not.toContain(SPINNER_PATH);
  });

  it('a CI failure is also queued until claimed', () => {
    const body = renderPrActivityComment([
      { kind: 'ci_fixing', iteration: 2, maxIterations: 3, url: 'https://ci/run/1', at: at(0) },
    ]);
    expect(headerOf(body)).toContain('**CI fix 2 of 3 queued**');
    expect(body).toContain('- `0m` CI failed · fix 2 of 3 queued');
    expect(body).toContain('[CI run](https://ci/run/1)');
    expect(body).not.toContain(SPINNER_PATH);
  });

  it('a migration-number collision is also queued until claimed, and does not say human review', () => {
    const body = renderPrActivityComment([
      { kind: 'migration_collision_fixing', iteration: 1, maxIterations: 3, at: at(0) },
    ]);
    expect(headerOf(body)).toContain('**Migration slot conflict · fix 1 of 3 queued**');
    expect(body).toContain('- `0m` Migration slot conflict · fix 1 of 3 queued');
    expect(body).not.toContain('human review required');
    expect(body).not.toContain(SPINNER_PATH);
  });

  // The fix task completed but the comment kept a spinner on "Fixing" while
  // nothing ran, and the red CI on its push never showed up.
  // A fix that ended with the PR head where it started pushed nothing. It never
  // reads "finished · waiting for checks": no check will run on an unmoved head.
  it('a fix that made no change says so, with the agent summary, and never waits for checks', () => {
    const noChange = { kind: 'fix_no_change' as const, iteration: 1, maxIterations: 3, note: 'Salvaged the prior commit.', taskUrl: TASK, at: at(20) };
    const body = renderPrActivityComment([reviewing, queued, fixing, noChange]);
    expect(headerOf(body)).toContain('**Fix 1 of 3 made no change**');
    expect(body).not.toContain('finished');
    expect(headerOf(body)).not.toContain('waiting for checks');
    expect(body).toContain('Salvaged the prior commit.');
    expect(body).not.toContain(SPINNER_PATH);

    const requeued = renderPrActivityComment([
      reviewing, queued, fixing, noChange,
      { kind: 'review_changes_requested', iteration: 2, maxIterations: 3, at: at(21) },
    ]);
    expect(requeued).toContain('Fix 1 of 3 made no change');
    expect(headerOf(requeued)).toContain('Fix 2 of 3 queued');
  });

  it('a finished fix stops saying Fixing, and a red CI after it takes over', () => {
    const ended = { kind: 'fix_ended' as const, iteration: 1, maxIterations: 3, taskUrl: TASK, at: at(20) };
    const afterEnd = renderPrActivityComment([reviewing, queued, fixing, pushed, ended]);
    expect(headerOf(afterEnd)).toContain('**Fix 1 of 3 finished**');
    expect(headerOf(afterEnd)).toContain('waiting for checks');
    expect(headerOf(afterEnd)).not.toContain('Fixing');
    expect(afterEnd).not.toContain(SPINNER_PATH);

    const red = renderPrActivityComment([
      reviewing, queued, fixing, pushed, ended,
      { kind: 'ci_fixing', iteration: 1, maxIterations: 3, url: 'https://ci/run/2', at: at(30) },
    ]);
    expect(headerOf(red)).toContain('**CI fix 1 of 3 queued**');
    expect(red).toContain('CI failed · fix 1 of 3 queued');
    expect(red).not.toContain(SPINNER_PATH);
  });

  it('a fix that failed says it ended, without claiming checks are running', () => {
    const header = headerOf(renderPrActivityComment([
      queued, fixing, { kind: 'fix_ended', detail: 'failed', at: at(20) },
    ]));
    expect(header).toContain('**Fix 1 of 3 ended · failed**');
    expect(header).not.toContain('waiting for checks');
    expect(header).not.toContain(SPINNER_PATH);
  });

  it('fix_started without its own iteration inherits the queued one', () => {
    const header = headerOf(renderPrActivityComment([queued, { kind: 'fix_started', at: at(12) }]));
    expect(header).toContain('**Fixing · fix 1 of 3**');
  });

  it('a queued fix cancelled by a newer approval reads as done, not a loss', () => {
    const header = headerOf(renderPrActivityComment([
      queued, fixing, { kind: 'fix_superseded_by_approval', at: at(20) },
    ]));
    expect(header).toContain(`${GLYPH.done} **Fix cancelled · already approved**`);
    expect(header).not.toContain(SPINNER_PATH);
  });

  it('work cancelled by a supersession rule is an aside: a row, never the header, no motion', () => {
    const before = headerOf(renderPrActivityComment([queued]));
    const body = renderPrActivityComment([
      queued, { kind: 'work_superseded', detail: 'fix cancelled · PR closed', at: at(20) },
    ]);
    expect(headerOf(body)).toBe(before);
    expect(body).toContain('Superseded · fix cancelled · PR closed');
    expect(body).not.toContain(SPINNER_PATH);
  });

  for (const kind of ['review_escalated', 'review_failed', 'human_review_required', 'ci_exhausted'] as const) {
    it(`${kind} flags a human and stops moving`, () => {
      const body = renderPrActivityComment([reviewing, { kind, at: at(5) }]);
      expect(headerOf(body)).toContain(GLYPH.human);
      expect(body).not.toContain(SPINNER_PATH);
    });
  }

  it('the PR closing is always the last word', () => {
    const merged = renderPrActivityComment([reviewing, fixing, { kind: 'merged', detail: 'into `dev`', at: at(40) }]);
    expect(headerOf(merged)).toContain(`${GLYPH.done} **Merged**`);
    expect(merged).not.toContain(SPINNER_PATH);
    const closed = renderPrActivityComment([reviewing, fixing, { kind: 'closed_unmerged', at: at(40) }]);
    expect(headerOf(closed)).toContain(`${GLYPH.ended} **Closed without merging**`);
    expect(closed).not.toContain(SPINNER_PATH);
  });

  it('names a retry fix task by its title: the row already says which fix it is', () => {
    const named = { ...queued, taskTitle: '[builder · after review #1] fix(dates): flaky date parsing' };
    const header = headerOf(renderPrActivityComment([reviewing, named]));
    expect(header).toContain('**Waiting for fix task: fix(dates): flaky date parsing**');
    expect(header).not.toContain('[builder');
  });

  it('names the actual fix task in the header when its title is known', () => {
    const named = {
      ...queued,
      taskTitle: '[reviewer retry #1] Fix flaky date parsing',
    };
    const header = headerOf(renderPrActivityComment([reviewing, named]));
    expect(header).toContain('**Waiting for fix task: [reviewer retry #1] Fix flaky date parsing**');
    expect(header).toContain('waiting for an agent');
    expect(header).toContain(`[Open in Buildd](${TASK})`);
    // The row stays within its own length budget — the title names the task
    // in the header only, not in every row.
    const row = renderPrActivityComment([reviewing, named]).split('\n').find((l) => l.includes('Changes requested'))!;
    expect(row).toContain('fix 1 of 3 queued');
    expect(row).not.toContain('flaky date parsing');
  });

  it('a lede correction is a timeline row, never the header', () => {
    const body = renderPrActivityComment([
      reviewing,
      { kind: 'lede_corrected', note: 'Rewrote the whole auth layer', at: at(3) },
    ]);
    expect(headerOf(body)).toContain('**Reviewing**');
    expect(body).toContain('Opening line corrected');
    expect(body).toContain('<details><summary>Original</summary>');
    expect(body).toContain('Rewrote the whole auth layer');
  });
});

// PR #3678: the dispatch-time entry read "Reviewing" for hours while no worker
// ever claimed the reviewer. Filing it says queued; only the claim says Reviewing.
describe('review queued → reviewing', () => {
  const reviewQueued = { kind: 'review_queued' as const, at: at(0) };
  const reviewClaimed = { kind: 'reviewing' as const, taskUrl: 'https://buildd.dev/app/tasks/rev-1', at: at(2) };

  it('a filed reviewer reads as queued, waiting for an agent, with no spinner', () => {
    const body = renderPrActivityComment([reviewQueued]);
    const header = headerOf(body);
    expect(header).toContain(`${GLYPH.waiting} **Review queued**`);
    expect(header).toContain('waiting for an agent');
    expect(body).not.toContain(SPINNER_PATH);
    expect(body).not.toContain('Reviewing');
    expect(body).toContain('- `0m` Review queued');
  });

  it('flips to Reviewing, with the spinner, once a worker claims it', () => {
    const body = renderPrActivityComment([reviewQueued, reviewClaimed]);
    const header = headerOf(body);
    expect(header).toContain('**Reviewing**');
    expect(header).toContain(SPINNER_PATH);
    expect(header).toContain('[Open in Buildd](https://buildd.dev/app/tasks/rev-1)');
    expect(body).toContain('- `0m` Review queued');
    expect(body).toContain('- `+2m` Reviewing');
  });

  it('a review queued after a fix is a re-review, and says which fix', () => {
    const header = headerOf(renderPrActivityComment([
      reviewQueued, reviewClaimed, queued, fixing, pushed, { kind: 'review_queued', at: at(27) },
    ]));
    expect(header).toContain('**Re-review queued · after fix 1 of 3**');
    expect(header).not.toContain(SPINNER_PATH);
  });

  it('keeps the queued and re-review rows short enough for a phone', () => {
    const body = renderPrActivityComment([
      { ...reviewQueued, detail: 'manual' }, reviewClaimed, queued, fixing, pushed,
      { kind: 'review_queued', detail: 'manual', at: at(27) }, { ...reviewClaimed, at: at(28) },
    ]);
    const rows = body.split('\n').filter((l) => l.startsWith('- '));
    expect(rows).toHaveLength(7);
    for (const r of rows) expect(r.replace(/\]\([^)]*\)/g, ']').length).toBeLessThanOrEqual(64);
  });

  it('a second claim announcement for the same review does not stack a row', async () => {
    listResponse = [{ id: 7, body: renderPrActivityComment([reviewQueued, reviewClaimed]) }];
    const result = await appendPrActivity({
      installationId: 1, repoFullName: 'o/r', prNumber: 3678,
      entry: { kind: 'reviewing', taskUrl: 'https://buildd.dev/app/tasks/rev-1' },
      onlyIfPresent: true,
    });
    expect(result).toEqual({ action: 'unchanged', commentId: 7 });
    expect(calls.some((c) => c.options.method === 'PATCH')).toBe(false);
  });

  it('round-trips through the state block', () => {
    expect(parsePrActivityState(renderPrActivityComment([reviewQueued, reviewClaimed])).map((e) => e.kind))
      .toEqual(['review_queued', 'reviewing']);
  });
});

describe('length and layout', () => {
  it('collapses reviewer feedback instead of pasting it into the row', () => {
    const body = renderPrActivityComment([reviewing, queued]);
    const row = body.split('\n').find((l) => l.startsWith('- ') && l.includes('Changes requested'))!;
    expect(row.startsWith('- `+9m`')).toBe(true);
    expect(row).not.toContain('swallows the error');
    expect(body).toContain('<details><summary>Reviewer feedback</summary>');
    expect(body).toContain('  In apps/web/src/lib/foo.ts:120 the retry path swallows the error.');
  });

  it('moves a legacy long detail into a note', () => {
    const long = 'iteration 1 of 3 — ' + 'the reviewer wrote a very long paragraph about this change. '.repeat(3);
    const body = renderPrActivityComment([{ kind: 'review_changes_requested', detail: long, at: at(0) }]);
    const row = body.split('\n').find((l) => l.startsWith('- '))!;
    expect(row.length).toBeLessThan(80);
    expect(body).toContain('<details>');
  });

  it('keeps every timeline row short enough for a phone', () => {
    const body = renderPrActivityComment([reviewing, queued, fixing, pushed, rereview, approved]);
    const rows = body.split('\n').filter((l) => l.startsWith('- '));
    expect(rows).toHaveLength(6);
    for (const r of rows) {
      // Row text minus markdown link targets: what a reader actually sees.
      const visible = r.replace(/\]\([^)]*\)/g, ']');
      expect(visible.length).toBeLessThanOrEqual(64);
    }
  });

  it('carries one absolute timestamp; rows are offsets from the start', () => {
    const body = renderPrActivityComment([reviewing, queued, fixing, pushed], 'America/New_York');
    expect(body.match(/EDT/g)).toHaveLength(1);
    expect(body).toContain('Started Sep 23, 07:31 EDT');
    expect(body).toContain('- `0m` Reviewing');
    expect(body).toContain('- `+14m` Fixing · fix 1 of 3');
    expect(body).toContain('- `+26m` Pushed `abc1234`');
  });

  it('marks only outcome rows with a glyph', () => {
    const body = renderPrActivityComment([reviewing, queued, fixing, pushed, rereview, approved]);
    const rows = body.split('\n').filter((l) => l.startsWith('- '));
    expect(rows.filter((r) => /[○✓⚑✕]/.test(r))).toEqual([rows[5]]);
    expect(rows[5]).toContain(`${GLYPH.done} Approved`);
  });

  it('cannot be broken out of by a note', () => {
    const body = renderPrActivityComment([
      { kind: 'review_escalated', note: 'bad </details> and --> and <summary>x', at: at(0) },
    ]);
    expect(body.match(/<\/details>/g)).toHaveLength(1);
    const parsed = parsePrActivityState(body);
    expect(parsed[0].note).toBe('bad </details> and --> and <summary>x');
  });

  it('clips a very long note', () => {
    const body = renderPrActivityComment([{ kind: 'review_escalated', note: 'x'.repeat(5000), at: at(0) }]);
    expect(parsePrActivityState(body)[0].note!.length).toBe(MAX_NOTE_CHARS);
  });
});

describe('formatOffset', () => {
  it.each([
    [0, '0m'], [0.5, '0m'], [9, '+9m'], [60, '+1h'], [64, '+1h 4m'], [60 * 24, '+1d'], [60 * 27, '+1d 3h'],
  ])('%p minutes → %p', (mins, out) => {
    expect(formatOffset(T0, at(mins as number))).toBe(out as string);
  });
});

describe('renderPrActivityComment — state block', () => {
  it('round-trips its entries, including the new fields', () => {
    const entries = [reviewing, queued, fixing, pushed];
    expect(parsePrActivityState(renderPrActivityComment(entries))).toEqual(entries);
  });

  it('still reads a comment written by the previous renderer', () => {
    const legacy = [
      ACTIVITY_COMMENT_MARKER,
      '<!-- buildd-activity-state:{"v":1,"entries":[{"kind":"reviewing","detail":"reviewer role `builder`","url":null,"at":"2026-08-29T14:03:00.000Z"}]} -->',
    ].join('\n');
    const parsed = parsePrActivityState(legacy);
    expect(parsed).toHaveLength(1);
    expect(headerOf(renderPrActivityComment(parsed))).toContain('**Reviewing**');
  });

  it('keeps only the most recent entries when the log grows past the cap', () => {
    const entries = Array.from({ length: MAX_ACTIVITY_ENTRIES + 5 }, (_, i) => ({
      kind: 'changes_pushed' as const,
      sha: `sha${i}`,
      at: at(i),
    }));
    const body = renderPrActivityComment(entries);
    const parsed = parsePrActivityState(body);
    expect(parsed).toHaveLength(MAX_ACTIVITY_ENTRIES);
    expect(parsed[parsed.length - 1]!.sha).toBe(`sha${MAX_ACTIVITY_ENTRIES + 4}`);
    expect(body).not.toContain('`sha0`');
  });

  it('keeps the real start and says how many rows were folded, across later edits', () => {
    const entries: PrActivityEntry[] = Array.from({ length: MAX_ACTIVITY_ENTRIES + 3 }, (_, i) => ({
      kind: 'changes_pushed' as const,
      sha: `sha${i}`,
      at: new Date(Date.UTC(2026, 7, 29, 14, 3 + i * 10)).toISOString(),
      ...(i === 0 ? { taskUrl: 'https://buildd.dev/app/tasks/t1' } : {}),
    }));
    const first = renderPrActivityComment(entries);
    expect(first).toContain('Started Aug 29, 14:03 UTC');
    expect(first).toContain('- 3 earlier events · [see Buildd](https://buildd.dev/app/tasks/t1)');
    // The first kept row is offset from the real start, not `0m`.
    expect(first).toContain('- `+30m` Pushed `sha3`');

    // The legacy writer re-renders from the state block: the fold must survive it.
    const next = renderPrActivityComment(
      [...parsePrActivityState(first), { kind: 'changes_pushed', sha: 'late', at: '2026-08-29T20:00:00.000Z' }],
      'UTC',
      { fold: parsePrActivityFold(first) },
    );
    expect(next).toContain('Started Aug 29, 14:03 UTC');
    expect(next).toContain('- 4 earlier events · [see Buildd](https://buildd.dev/app/tasks/t1)');
  });

  it('shows no fold line while everything fits', () => {
    const body = renderPrActivityComment([{ kind: 'reviewing', at: at(0) }]);
    expect(body).not.toContain('earlier event');
    expect(parsePrActivityFold(body).folded).toBeUndefined();
  });

  it('points the spinner at a camo-reachable origin, never at localhost', () => {
    const original = process.env.NEXT_PUBLIC_APP_URL;
    try {
      process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3001';
      expect(renderPrActivityComment([{ kind: 'reviewing' }])).toContain(`https://buildd.dev${SPINNER_PATH}`);
      process.env.NEXT_PUBLIC_APP_URL = 'https://buildd-preview.vercel.app/';
      expect(renderPrActivityComment([{ kind: 'reviewing' }])).toContain(
        `https://buildd-preview.vercel.app${SPINNER_PATH}`,
      );
    } finally {
      if (original === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
      else process.env.NEXT_PUBLIC_APP_URL = original;
    }
  });
});

describe('the #2658 walkthrough (snapshot for the PR body)', () => {
  it('renders each phase', () => {
    const phases = {
      queued: [reviewing, queued],
      fixing: [reviewing, queued, fixing],
      pushed: [reviewing, queued, fixing, pushed],
      rereview: [reviewing, queued, fixing, pushed, rereview],
      approved: [reviewing, queued, fixing, pushed, rereview, approved],
    };
    for (const [name, entries] of Object.entries(phases)) {
      const body = renderPrActivityComment(entries, 'America/New_York');
      if (process.env.PRINT_PR_ACTIVITY) console.log(`\n===== ${name} =====\n${body}`);
      expect(body).toStartWith(ACTIVITY_COMMENT_MARKER);
    }
  });
});

describe('the spinner asset', () => {
  it('exists in public/ so the comment never renders a broken image', async () => {
    // Generated by scripts/generate-pr-spinner-gif.ts and committed; a missing
    // file would show up as a broken image on every buildd PR comment.
    const path = `${import.meta.dir}/../../public${SPINNER_PATH}`;
    const file = Bun.file(path);
    expect(await file.exists()).toBe(true);
    const header = new Uint8Array(await file.slice(0, 6).arrayBuffer());
    expect(new TextDecoder().decode(header)).toBe('GIF89a');
    // GIF89a alone isn't enough — it must be animated (>1 image descriptor).
    const bytes = new Uint8Array(await file.arrayBuffer());
    let frames = 0;
    for (let i = 0; i < bytes.length - 3; i++) {
      if (bytes[i] === 0x21 && bytes[i + 1] === 0xf9 && bytes[i + 2] === 0x04) frames++;
    }
    expect(frames).toBeGreaterThan(1);
  });
});

describe('parsePrActivityState', () => {
  it('returns an empty list for a body with no state block', () => {
    expect(parsePrActivityState('just a human comment')).toEqual([]);
  });

  it('returns an empty list when the state block is corrupt', () => {
    expect(parsePrActivityState(`${ACTIVITY_COMMENT_MARKER}\n<!-- buildd-activity-state:{oops -->`)).toEqual([]);
  });
});

describe('appendPrActivity', () => {
  it('creates the sticky comment when the PR has none', async () => {
    listResponse = [{ id: 1, body: 'a human comment' }];

    const result = await appendPrActivity({
      installationId: 42,
      repoFullName: 'buildd-ai/buildd',
      prNumber: 7,
      entry: { kind: 'reviewing', at: '2026-08-29T14:03:00.000Z' },
    });

    expect(result).toEqual({ action: 'created', commentId: 999 });
    const post = calls.find((c) => c.options.method === 'POST')!;
    expect(post.path).toBe('/repos/buildd-ai/buildd/issues/7/comments');
    expect(bodyOf(post)).toContain('**Reviewing**');
  });

  it('edits the existing sticky comment and preserves earlier entries', async () => {
    const existing = renderPrActivityComment([{ kind: 'reviewing', at: '2026-08-29T14:03:00.000Z' }]);
    listResponse = [
      { id: 1, body: 'unrelated' },
      { id: 55, body: existing },
    ];

    const result = await appendPrActivity({
      installationId: 42,
      repoFullName: 'buildd-ai/buildd',
      prNumber: 7,
      entry: { kind: 'ci_fixing', iteration: 1, maxIterations: 3, at: '2026-08-29T14:31:00.000Z' },
    });

    expect(result).toEqual({ action: 'updated', commentId: 55 });
    const patch = calls.find((c) => c.options.method === 'PATCH')!;
    expect(patch.path).toBe('/repos/buildd-ai/buildd/issues/comments/55');
    const parsed = parsePrActivityState(bodyOf(patch));
    expect(parsed.map((e) => e.kind)).toEqual(['reviewing', 'ci_fixing']);
    expect(calls.some((c) => c.options.method === 'POST')).toBe(false);
  });

  it('collapses a repeat of the latest entry instead of appending a duplicate', async () => {
    const existing = renderPrActivityComment([
      { kind: 'reviewing', detail: 'role `builder`', at: '2026-08-29T14:03:00.000Z' },
    ]);
    listResponse = [{ id: 55, body: existing }];

    const result = await appendPrActivity({
      installationId: 42,
      repoFullName: 'buildd-ai/buildd',
      prNumber: 7,
      entry: { kind: 'reviewing', detail: 'role `builder`', at: '2026-08-29T14:09:00.000Z' },
    });

    expect(result).toEqual({ action: 'unchanged', commentId: 55 });
    expect(calls.some((c) => c.options.method === 'PATCH')).toBe(false);
  });

  it('does not create a comment for onlyIfPresent entries when none exists', async () => {
    listResponse = [{ id: 1, body: 'a human comment' }];

    const result = await appendPrActivity({
      installationId: 42,
      repoFullName: 'buildd-ai/buildd',
      prNumber: 7,
      entry: { kind: 'changes_pushed' },
      onlyIfPresent: true,
    });

    expect(result).toEqual({ action: 'unchanged', commentId: 0 });
    expect(calls.some((c) => c.options.method === 'POST')).toBe(false);
  });

  it('never throws when GitHub rejects the call', async () => {
    shouldThrow = true;

    const result = await appendPrActivity({
      installationId: 42,
      repoFullName: 'buildd-ai/buildd',
      prNumber: 7,
      entry: { kind: 'reviewing' },
    });

    expect(result).toEqual({ action: 'failed' });
  });
});

describe('timezone rendering', () => {
  const entries = [
    { kind: 'reviewing' as const, at: '2026-08-29T14:03:00.000Z' },
    { kind: 'ci_fixing' as const, iteration: 1, maxIterations: 3, at: '2026-08-29T15:20:00.000Z' },
  ];

  it('stamps in UTC when no zone is given (unchanged default)', () => {
    expect(renderPrActivityComment(entries)).toContain('Started Aug 29, 14:03 UTC');
  });

  it('stamps the start in the requested zone', () => {
    const body = renderPrActivityComment(entries, 'America/New_York');
    expect(body).toContain('Started Aug 29, 10:03 EDT');
    expect(body).not.toContain('UTC');
  });

  it('falls back to UTC for a zone this runtime does not know', () => {
    expect(renderPrActivityComment(entries, 'Mars/Olympus')).toContain('Started Aug 29, 14:03 UTC');
  });

  it('does not persist the zone in the state block — it is applied at render time', () => {
    const body = renderPrActivityComment(entries, 'America/New_York');
    const recovered = parsePrActivityState(body);
    expect(recovered).toHaveLength(2);
    expect(JSON.stringify(recovered)).not.toContain('New_York');
    expect(renderPrActivityComment(recovered, 'Europe/Berlin')).toContain('Started Aug 29, 16:03 ');
  });

  it('appendPrActivity stamps a new comment in the owning team zone', async () => {
    workspaceTimezone = 'America/New_York';

    await appendPrActivity({
      installationId: 42,
      repoFullName: 'buildd-ai/buildd',
      prNumber: 7,
      entry: { kind: 'reviewing', at: '2026-08-29T14:03:00.000Z' },
      workspaceId: 'ws-1',
    });

    expect(workspaceTimezoneCalls).toEqual(['ws-1']);
    const post = calls.find((c) => c.options.method === 'POST')!;
    expect(bodyOf(post)).toContain('Aug 29, 10:03 EDT');
  });

  it('appendPrActivity re-stamps in the team zone when editing', async () => {
    workspaceTimezone = 'Europe/Berlin';
    listResponse = [
      {
        id: 55,
        body: renderPrActivityComment([{ kind: 'reviewing', at: '2026-08-29T14:03:00.000Z' }], 'UTC'),
      },
    ];

    await appendPrActivity({
      installationId: 42,
      repoFullName: 'buildd-ai/buildd',
      prNumber: 7,
      entry: { kind: 'ci_fixing', iteration: 1, maxIterations: 3, at: '2026-08-29T15:20:00.000Z' },
      workspaceId: 'ws-1',
    });

    const body = bodyOf(calls.find((c) => c.options.method === 'PATCH')!);
    expect(body).toContain('Started Aug 29, 16:03 ');
    expect(body).toContain('- `+1h 17m` CI failed · fix 1 of 3 queued');
    expect(body).not.toContain('UTC');
  });

  it('stamps in UTC when no workspace is supplied, without a lookup', async () => {
    await appendPrActivity({
      installationId: 42,
      repoFullName: 'buildd-ai/buildd',
      prNumber: 7,
      entry: { kind: 'reviewing', at: '2026-08-29T14:03:00.000Z' },
    });

    expect(workspaceTimezoneCalls).toEqual([]);
    const post = calls.find((c) => c.options.method === 'POST')!;
    expect(bodyOf(post)).toContain('Aug 29, 14:03 UTC');
  });
});

describe('appendPrActivity — redelivery', () => {
  it('treats a new fix iteration as a new entry, not a duplicate', async () => {
    listResponse = [{
      id: 55,
      body: renderPrActivityComment([{ kind: 'review_changes_requested', iteration: 1, maxIterations: 3, at: '2026-08-29T14:03:00.000Z' }]),
    }];
    const result = await appendPrActivity({
      installationId: 42,
      repoFullName: 'buildd-ai/buildd',
      prNumber: 7,
      entry: { kind: 'review_changes_requested', iteration: 2, maxIterations: 3, at: '2026-08-29T15:03:00.000Z' },
    });
    expect(result).toEqual({ action: 'updated', commentId: 55 });
  });
});

// The comment's state words are the terms catalog's (packages/shared/src/terms.ts):
// Merging, Merged, Closed without merging. Never landed, shipped, delivered or held.
describe('state words come from the terms catalog', () => {
  const KINDS = [
    'review_queued', 'reviewing', 'review_approved', 'review_approved_awaiting_human', 'review_changes_requested',
    'review_escalated', 'review_failed', 'lede_corrected', 'copy_review', 'human_review_required', 'ci_fixing',
    'migration_collision_fixing', 'ci_exhausted', 'fix_started', 'fix_ended', 'fix_no_change', 'fix_superseded_by_approval', 'changes_pushed',
    'review_superseded_by_merge', 'work_superseded', 'human_applied_recommendation', 'human_override_merge', 'merged', 'closed_unmerged',
    'push_pending', 'push_undeliverable', 'composition_verified', 'composition_delta_approved', 'blocked_on_trunk', 'trunk_recovered',
    'fix_waiting_runner',
  ] as const;

  it('no header or row uses a banned word', async () => {
    const { bannedWordsIn } = await import('@buildd/shared');
    for (const kind of KINDS) {
      const body = renderPrActivityComment([reviewing, { kind, iteration: 1, maxIterations: 3, at: at(5) } as never], 'UTC', { stateBlock: false });
      expect({ kind, banned: bannedWordsIn(body.replace(SPINNER_PATH, '')).map((b) => String(b.word)) }).toEqual({ kind, banned: [] });
    }
  });

  it('the terminal headers are the catalog words', async () => {
    const { TERMS } = await import('@buildd/shared');
    expect(headerOf(renderPrActivityComment([reviewing, { kind: 'merged', at: at(5) }]))).toContain(`**${TERMS['pr.merged'].word}**`);
    expect(headerOf(renderPrActivityComment([reviewing, { kind: 'closed_unmerged', at: at(5) }]))).toContain(`**${TERMS['pr.closed'].word}**`);
  });
});

describe('queued fix rows are marked moot by a later push', () => {
  it('a ci_fixing row before a push reads as superseded, a trailing one does not', () => {
    const at = (m: number) => new Date(Date.UTC(2026, 9, 24, 12, m)).toISOString();
    const moot = renderPrActivityComment([
      { kind: 'ci_fixing', at: at(0) },
      { kind: 'changes_pushed', sha: '284ce78', at: at(5) },
    ]);
    expect(moot).toMatch(/fix queued · superseded by the push at `284ce78`/);
    const live = renderPrActivityComment([
      { kind: 'changes_pushed', sha: '284ce78', at: at(0) },
      { kind: 'ci_fixing', at: at(5) },
    ]);
    expect(live).not.toContain('superseded by the push');
  });
});

// Seen on real PRs: "Fixing · fix 1 of 3" then "Fix 1 of 3 ended · failed", twice,
// with no reason and the same counter both times; and a CI fix that sat queued
// with nothing saying no runner had taken it.
describe('a failed fix says why, a rerun says it is a rerun, a queued fix says it waits for a runner', () => {
  const visible = (r: string) => r.replace(/\]\([^)]*\)/g, ']');
  const rowsOf = (body: string) => body.split('\n').filter((l) => l.startsWith('- '));
  const ended = (mins: number, extra: Partial<PrActivityEntry> = {}): PrActivityEntry =>
    ({ kind: 'fix_ended', detail: 'failed', iteration: 1, maxIterations: 3, taskUrl: TASK, at: at(mins), ...extra });

  it('a failed end carries its short reason in the row and the header', () => {
    const body = renderPrActivityComment([queued, fixing, ended(15, { reason: 'timed out' })]);
    expect(headerOf(body)).toContain('**Fix 1 of 3 ended · failed: timed out**');
    expect(rowsOf(body).at(-1)).toContain('Fix 1 of 3 ended · failed: timed out');
  });

  it('a run that never got going says so', () => {
    const body = renderPrActivityComment([queued, fixing, ended(15, { reason: 'runner environment', beforeStart: true })]);
    expect(headerOf(body)).toContain('**Fix 1 of 3 ended · failed before starting: runner environment**');
  });

  it('a second claim of the same fix reads as a retry, never a second "Fixing · fix 1 of 3"', () => {
    const body = renderPrActivityComment([
      queued, fixing, ended(15, { reason: 'network or capacity', beforeStart: true }),
      { ...fixing, at: at(16) },
    ]);
    expect(headerOf(body)).toContain('**Retrying fix 1 of 3 · previous run failed before starting: network or capacity**');
    expect(headerOf(body)).toContain(SPINNER_PATH);
    const rows = rowsOf(body);
    expect(rows.filter((r) => r.includes('Fixing · fix 1 of 3'))).toHaveLength(1);
    expect(rows.at(-1)).toContain('Retrying fix 1 of 3 · run 2');
  });

  it('the rerun\'s own end is numbered too, so two ended lines never read the same', () => {
    const body = renderPrActivityComment([
      queued, fixing, ended(15, { reason: 'timed out' }), { ...fixing, at: at(16) }, ended(17, { reason: 'timed out' }),
    ]);
    const endRows = rowsOf(body).filter((r) => r.includes('ended'));
    expect(endRows).toHaveLength(2);
    expect(endRows[0]).toContain('Fix 1 of 3 ended · failed: timed out');
    expect(endRows[1]).toContain('Fix 1 of 3 ended · run 2 · failed: timed out');
    expect(headerOf(body)).toContain('**Fix 1 of 3 ended · run 2 · failed: timed out**');
  });

  it('a fix that moves on to the next iteration is not a retry', () => {
    const body = renderPrActivityComment([
      queued, fixing, ended(15),
      { kind: 'ci_fixing', iteration: 2, maxIterations: 3, at: at(20) },
      { kind: 'fix_started', iteration: 2, maxIterations: 3, at: at(21) },
    ]);
    expect(headerOf(body)).toContain('**Fixing · fix 2 of 3**');
    expect(body).not.toContain('Retrying');
  });

  it('a queued fix no runner has claimed says since when it waits', () => {
    const body = renderPrActivityComment([
      { kind: 'ci_fixing', iteration: 1, maxIterations: 3, taskUrl: TASK, at: at(0) },
      { kind: 'fix_waiting_runner', iteration: 1, maxIterations: 3, since: at(0), taskUrl: TASK, at: at(30) },
    ], 'America/New_York');
    expect(headerOf(body)).toContain(`${GLYPH.waiting} **CI fix 1 of 3 queued** · waiting for a runner since Sep 23, 07:31 EDT`);
    expect(headerOf(body)).not.toContain(SPINNER_PATH);
    expect(rowsOf(body).at(-1)).toContain('Fix 1 of 3 still queued · waiting for a runner');
  });

  it('a claim after the wait takes the header back to Fixing', () => {
    const body = renderPrActivityComment([
      { kind: 'ci_fixing', iteration: 1, maxIterations: 3, at: at(0) },
      { kind: 'fix_waiting_runner', iteration: 1, maxIterations: 3, since: at(0), at: at(30) },
      { kind: 'fix_started', iteration: 1, maxIterations: 3, at: at(40) },
    ]);
    expect(headerOf(body)).toContain('**Fixing · fix 1 of 3**');
  });

  it('every new row stays phone-short', () => {
    const body = renderPrActivityComment([
      queued, fixing, ended(15, { reason: 'x'.repeat(60), beforeStart: true }), { ...fixing, at: at(16) },
      ended(17, { reason: 'x'.repeat(60) }),
      { kind: 'fix_waiting_runner', iteration: 1, maxIterations: 3, since: at(0), at: at(30) },
    ]);
    for (const r of rowsOf(body)) expect(visible(r).length).toBeLessThanOrEqual(64);
  });

  it('reason, beforeStart and since round-trip through the state block', () => {
    const entries = parsePrActivityState(renderPrActivityComment([
      ended(15, { reason: 'timed out', beforeStart: true }),
      { kind: 'fix_waiting_runner', since: at(0), at: at(30) },
    ]));
    expect(entries[0]).toMatchObject({ reason: 'timed out', beforeStart: true });
    expect(entries[1]).toMatchObject({ kind: 'fix_waiting_runner', since: at(0) });
  });
});

describe('stacked_on — the branch carries another open PR\'s commits', () => {
  const stacked = { kind: 'stacked_on' as const, detail: '#10', note: 'Rebase onto `dev`, or wait for #10 to merge.', at: at(0) };

  it('renders "Stacked on #N" once, as an aside that never replaces a later state', () => {
    const body = renderPrActivityComment([stacked, { kind: 'review_queued', at: at(1) }]);
    expect(body).toContain('Stacked on #10');
    expect(body).not.toContain('Stacked on #10 · #10');
    expect(body).toContain('<summary>What to do</summary>');
    expect(headerOf(body)).toContain('Review queued');
    expect(parsePrActivityState(body).map((e) => e.kind)).toEqual(['stacked_on', 'review_queued']);
  });

  it('oncePerKind replaces the existing row in place instead of stacking one per push', async () => {
    listResponse = [{ id: 55, body: renderPrActivityComment([stacked, { kind: 'review_queued', at: at(1) }]) }];
    const result = await appendPrActivity({
      installationId: 42, repoFullName: 'o/r', prNumber: 7, oncePerKind: true,
      entry: { kind: 'stacked_on', detail: '#10, #11', note: 'Rebase onto `dev`.', at: at(30) },
    });
    expect(result).toEqual({ action: 'updated', commentId: 55 });
    const patch = calls.find((c) => c.options.method === 'PATCH')!;
    const parsed = parsePrActivityState(bodyOf(patch));
    expect(parsed.map((e) => e.kind)).toEqual(['stacked_on', 'review_queued']);
    expect(parsed[0]).toMatchObject({ detail: '#10, #11', at: at(0) });
  });

  it('oncePerKind with an identical entry changes nothing, even when it is not the newest row', async () => {
    listResponse = [{ id: 55, body: renderPrActivityComment([stacked, { kind: 'review_queued', at: at(1) }]) }];
    const result = await appendPrActivity({
      installationId: 42, repoFullName: 'o/r', prNumber: 7, oncePerKind: true, entry: { ...stacked, at: at(40) },
    });
    expect(result).toEqual({ action: 'unchanged', commentId: 55 });
    expect(calls.some((c) => c.options.method === 'PATCH')).toBe(false);
  });
});
