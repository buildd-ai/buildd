/**
 * Missions portfolio: compact rows from the shared delivery projection,
 * counters with definitions, search/sort/filters and collapsed completed
 * history (docs/prototypes/cross-surface-delivery, `#missions`). Fixtures are
 * illustrative.
 */
import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import * as missionHelpers from '@buildd/core/mission-helpers';
import { projectMissionDelivery, type MissionTaskRow } from '@/lib/delivery-projection';
import { DoneRow, MissionGrid, ago, landedLeft, type PortfolioRow } from './MissionGrid';

const NOW = Date.UTC(2026, 9, 8, 12);
const PR = 'https://github.com/o/r/pull/1';

function task(id: string, over: Partial<MissionTaskRow> = {}): MissionTaskRow {
  return { id, title: `feat: ${id}`, status: 'pending', taskClass: 'work', workers: [], ...over };
}
const landed = (id: string) => task(id, { status: 'completed', workers: [{ status: 'completed', prUrl: PR, mergedAt: '2026-10-01', prLifecycleStatus: 'merged' }] });
const building = (id: string) => task(id, { status: 'in_progress', workers: [{ status: 'running' }] });
const inAudit = (id: string) => task(id, { status: 'completed', workers: [{ status: 'completed', prUrl: PR, prLifecycleStatus: 'ci_pending' }] });
// Closed unmerged, and the supersession scan already ran: a person decides.
const closed = (id: string) => task(id, { status: 'completed', workers: [{ status: 'completed', prUrl: PR, prLifecycleStatus: 'closed', supersessionScan: { scannedAt: '2026-10-08T10:00:00Z', suggestion: null } }] });
// Closed unmerged, scan still owed: Buildd is reconciling it.
const reconciling = (id: string) => task(id, { status: 'completed', workers: [{ status: 'completed', prUrl: PR, prLifecycleStatus: 'closed' }] });

function row(id: string, title: string, tasks: MissionTaskRow[], over: Partial<PortfolioRow> & { isHeld?: boolean } = {}): PortfolioRow {
  const { isHeld = false, ...rest } = over;
  const status = rest.status ?? 'active';
  return {
    delivery: projectMissionDelivery({ id, title, status, href: `/app/missions/${id}`, isHeld, tasks }, missionHelpers),
    status,
    workspaceId: 'ws1',
    workspaceName: 'web',
    priority: 0,
    liveAgents: 0,
    lastAdvancedAt: NOW - 120_000,
    completedAt: null,
    nextScanMins: null,
    strip: tasks.length > 0 ? tasks.map(() => 'landed' as const) : [],
    ...rest,
  };
}

// 11 open missions, as in the approved design, plus two completed.
const open: PortfolioRow[] = [
  row('m01', 'Billing exports: CSV and scheduled email', [landed('a'), landed('b'), building('c')], { liveAgents: 1 }),
  row('m02', 'Typo-tolerant workspace search', [landed('a'), inAudit('b'), task('c')]),
  row('m03', 'Export the audit log as CSV', [landed('a'), closed('b')]),
  row('m04', 'Runner install on arm64 Linux', [task('a'), task('b')]),
  row('m05', 'Per-team rate limits and quotas', [task('a')], { isHeld: true, status: 'paused' }),
  row('m06', 'Daily digest email', []),
  row('m07', 'Quarantine flaky integration tests', [landed('a'), inAudit('b')], { workspaceId: 'ws2', workspaceName: 'core' }),
  row('m08', 'Visual audit on preview deployments', [inAudit('a')]),
  row('m09', 'Locale-aware date formats', [landed('a'), inAudit('b')]),
  row('m10', 'API reference refresh', [task('a')]),
  row('m11', 'Keep dependencies current', [], { nextScanMins: 9 }),
  row('m12', 'Mobile Home as an inbox', [landed('a'), landed('b')]),
];
const done: PortfolioRow[] = [
  row('d1', 'Workspace settings split into tabs', [landed('a')], { status: 'completed', completedAt: NOW - 86_400_000 }),
  row('d2', 'CLI login without a browser', [landed('a')], { status: 'completed', completedAt: NOW - 30 * 86_400_000 }),
];

const html = renderToStaticMarkup(
  <MissionGrid
    rows={[...open, ...done]}
    slots={{ live: 1, max: 4 }}
    now={NOW}
  />,
);
const rowHtml = (id: string) => {
  const at = html.indexOf(`data-mission-id="${id}"`);
  return html.slice(at, html.indexOf('data-testid="portfolio-row"', at + 1) > 0 ? html.indexOf('data-testid="portfolio-row"', at + 1) : at + 4000);
};

describe('MissionGrid portfolio', () => {
  it('renders one row per open mission still moving or waiting; on-dev ones collapsed, recent done ones listed', () => {
    expect(html.match(/data-testid="portfolio-row"/g)?.length).toBe(11);
    const history = html.match(/<section[^>]*data-group="completed"[\s\S]*?<\/section>/)![0];
    expect(history).toContain('>Done<');
    expect(history).toContain('1 this week');
    // Recent completions are visible without a tap (Surface IA AC-62); older ones one tap away.
    expect(history).not.toContain('aria-expanded="false"');
    expect(history).toContain('Workspace settings split into tabs');
    expect(history).not.toContain('CLI login without a browser');
    expect(history).toContain('Show 1 older');
  });

  it('offers one control for older completed missions: the in-page disclosure, not also the load-older link', () => {
    const out = renderToStaticMarkup(<MissionGrid rows={[...open, ...done]} slots={{ live: 1, max: 4 }} now={NOW} moreCompleted loadOlderHref="/app/missions?completedCursor=c" />);
    expect(out).toContain('Show 1 older');
    expect(out).not.toContain('Load older completed missions');
    const recentOnly = renderToStaticMarkup(<MissionGrid rows={[...open, done[0]]} slots={{ live: 1, max: 4 }} now={NOW} moreCompleted loadOlderHref="/app/missions?completedCursor=c" />);
    expect(recentOnly).toContain('Load older completed missions');
  });

  it('groups open missions into Needs you / In progress / Not started, ordering applied but never printed', () => {
    const sec = (k: string) => html.match(new RegExp(`<section[^>]*data-section="${k}"[\\s\\S]*?</section>`))![0];
    expect(sec('needs')).toContain('Waiting on you');
    expect(sec('motion')).toContain('In progress');
    expect(sec('waiting')).toContain('Not started');
    for (const k of ['needs', 'motion', 'waiting']) {
      for (const phrase of ['oldest first', 'slipping first', 'next to start first']) expect(sec(k)).not.toContain(phrase);
    }
    expect(html).not.toContain('mission-section-order');
    // The row's next line is the sentence itself: no redundant "Next" prefix.
    expect(html).not.toMatch(/>Next<\/span> /);
    const ids = (k: string) => [...sec(k).matchAll(/data-mission-id="(m\d+)"/g)].map(m => m[1]);
    expect(ids('needs')).toEqual(['m03']); // not landed
    expect(ids('motion')).toContain('m01');
    expect(ids('motion')).not.toContain('m12');
    expect(ids('waiting').indexOf('m04')).toBeLessThan(ids('waiting').indexOf('m05')); // waiting before held
  });

  it('an update under a minute old reads "just now", never "now ago"', () => {
    expect(ago(NOW - 5_000, NOW)).toBe('just now');
    expect(ago(NOW - 120_000, NOW)).toMatch(/ ago$/);
    expect(ago(null, NOW)).toBe('');
    const out = renderToStaticMarkup(<MissionGrid rows={[row('j1', 'Fresh', [landed('a'), task('b')], { lastAdvancedAt: NOW - 1_000 })]} slots={{ live: 0, max: 4 }} now={NOW} />);
    expect(out).toContain('just now');
    expect(out).not.toContain('now ago');
  });

  it('the Landed subtitle counts what is left on its missions', () => {
    const withLeft = (r: PortfolioRow, remaining: NonNullable<PortfolioRow['delivery']['remaining']>): PortfolioRow => ({ ...r, delivery: { ...r.delivery, remaining } });
    const a = row('x1', 'A', [landed('a')]);
    expect(landedLeft([withLeft(a, 'criteria')])).toBe('A goal criterion hasn’t passed.');
    expect(landedLeft([withLeft(a, 'visual'), withLeft(a, 'visual'), withLeft(a, 'criteria')])).toBe('Left: visual review (2), goal criteria (1).');
  });

  it('folds missions whose every task landed into one collapsed Landed, checks pending group', () => {
    const group = html.match(/<section[^>]*data-section="landed"[\s\S]*?<\/section>/)![0];
    expect(group).toContain('Done, checks pending');
    expect(group).toContain('aria-expanded="false"');
    // The subtitle names what is actually left (spec f7f67f1a R-32), not a fixed line.
    expect(group).toContain('Ready to complete.');
    // Collapsed: its rows mount only when opened.
    expect(group).not.toContain('data-mission-id="m12"');
  });

  it('drops the per-section destinations sentence', () => {
    expect(html).not.toContain('mission-section-destinations');
    expect(html).not.toContain('landing on trunk');
  });

  it('heads the page with one open count and the agent slots, not a boxed counter grid', () => {
    expect(html).not.toContain('portfolio-counters');
    expect(html).toMatch(/data-testid="portfolio-open"[^>]*>12</);
    const line = html.match(/<p[^>]*data-testid="portfolio-breakdown"[^>]*>([\s\S]*?)<\/p>/)![1];
    expect(line.replace(/<[^>]+>/g, '')).toContain('1 of 4 agent slots');
  });

  it('the headline does not repeat the status counts the filter and the sections already show', () => {
    const headline = html.slice(0, html.indexOf('data-testid="portfolio-tools"'));
    for (const word of ['waiting on you', 'in motion', 'waiting', 'landed']) expect(headline.toLowerCase()).not.toContain(word);
    // The count, its word and the slots share one line.
    expect(headline).not.toContain('space-y-1');
  });

  it('says nothing about agent slots when the team has none', () => {
    const out = renderToStaticMarkup(<MissionGrid rows={open} slots={{ live: 0, max: 0 }} now={NOW} />);
    expect(out).not.toContain('data-testid="portfolio-breakdown"');
  });

  it('phone tools take at most two rows: the strip with a 44px search button, then group and search', () => {
    const tools = html.match(/<div[^>]*data-testid="portfolio-tools"[\s\S]*$/)![0];
    // Row 1: the status strip and the search toggle side by side.
    const first = tools.match(/<div[^>]*data-testid="portfolio-tools-primary"[^>]*>/)![0];
    expect(first).toMatch(/\bflex\b/);
    expect(first).not.toMatch(/\bflex-col\b/);
    const toggle = tools.match(/<button[^>]*data-testid="portfolio-search-toggle"[^>]*>/)![0];
    expect(toggle).toContain('aria-expanded="false"');
    expect(toggle).toContain('aria-label="Search missions"');
    expect(toggle).toMatch(/\bh-11\b/);
    expect(toggle).toMatch(/\bw-11\b/);
    expect(toggle).toContain('md:hidden');
    // Search starts collapsed on phones and always shows from md.
    const input = tools.match(/<input[^>]*data-testid="portfolio-search"[^>]*>/)![0];
    expect(input).toMatch(/(^|\s|")hidden\s/);
    expect(input).toContain('md:block');
    // Row 2: the group selector and the (opened) search share one row, never stacked.
    const second = tools.match(/<div[^>]*data-testid="portfolio-tools-secondary"[^>]*>/)![0];
    expect(second).not.toMatch(/\bflex-col\b/);
  });

  it('the group selector sits on the tabs row, not its own row, when missions have groups', () => {
    const grouped = open.map((r, i) => ({ ...r, groupId: i % 2 ? 'g1' : 'g2', groupName: i % 2 ? 'Mobile' : 'Billing' }));
    const out = renderToStaticMarkup(<MissionGrid rows={grouped} slots={{ live: 1, max: 4 }} now={NOW} />);
    const idx = out.indexOf('data-testid="portfolio-tools-secondary"');
    expect(out.indexOf('data-testid="portfolio-group"')).toBeLessThan(idx);
    expect(out.indexOf('data-testid="portfolio-group"')).toBeGreaterThan(out.indexOf('data-testid="portfolio-tools-primary"'));
  });

  it('hides the group selector when there is only one group to choose', () => {
    const one = open.map(r => ({ ...r, groupId: 'g1', groupName: 'Mobile' }));
    const out = renderToStaticMarkup(<MissionGrid rows={one} slots={{ live: 1, max: 4 }} now={NOW} />);
    expect(out).not.toContain('data-testid="portfolio-group"');
  });

  it('the group selector is a compact control on phones, not a full-width row', () => {
    const grouped = open.map((r, i) => ({ ...r, groupId: i % 2 ? 'g1' : 'g2', groupName: i % 2 ? 'Mobile' : 'Billing' }));
    const out = renderToStaticMarkup(<MissionGrid rows={grouped} slots={{ live: 1, max: 4 }} now={NOW} />);
    const wrap = out.match(/<div class="([^"]*)"><button[^>]*data-testid="portfolio-group"/)![1];
    expect(wrap).toContain('w-auto');
    expect(wrap).not.toMatch(/(^|\s)flex-1(\s|$)/);
  });

  it('at 320pt the tabs shorten to "Waiting" plus its count; the full label returns from 360px', () => {
    const tab = html.match(/<span[^>]*data-filter="needs"[^>]*>([\s\S]*?)<\/span><\/button>/)![1];
    expect(tab).toMatch(/<span class="min-\[360px\]:hidden">Waiting<\/span>/);
    expect(tab).toMatch(/<span class="hidden min-\[360px\]:inline">Waiting on you<\/span>/);
    // The count stays visible at every width.
    expect(tab).toMatch(/<span class="ml-1 font-mono[^"]*">\d+<\/span>/);
  });

  it('on phones "All groups" collapses to an icon; a chosen group keeps its name', () => {
    const grouped = open.map((r, i) => ({ ...r, groupId: i % 2 ? 'g1' : 'g2', groupName: i % 2 ? 'Mobile' : 'Billing' }));
    const all = renderToStaticMarkup(<MissionGrid rows={grouped} slots={{ live: 1, max: 4 }} now={NOW} />);
    const trigger = all.match(/<button[^>]*data-testid="portfolio-group"[\s\S]*?<\/button>/)![0];
    expect(trigger).toContain('data-testid="portfolio-group-icon"');
    expect(trigger).toMatch(/<span class="[^"]*hidden md:inline[^"]*">All groups<\/span>/);
    expect(trigger).toContain('aria-label="Group"');
    // A chosen group is state: never hidden (hiding it would drop the only sign a filter is on).
    const chosen = renderToStaticMarkup(<MissionGrid rows={grouped} initialGroup="g1" slots={{ live: 1, max: 4 }} now={NOW} />);
    const t2 = chosen.match(/<button[^>]*data-testid="portfolio-group"[\s\S]*?<\/button>/)![0];
    const name = t2.match(/<span class="([^"]*)">Mobile \(\d+\)<\/span>/)![1];
    expect(name).not.toMatch(/(^|\s)hidden(\s|$)/);
    expect(name).toContain('truncate');
  });

  it('carries the page doors on the stats line, phones only', () => {
    const out = renderToStaticMarkup(<MissionGrid rows={open} slots={{ live: 1, max: 4 }} now={NOW} doors={<a href="/app/specs">Specs</a>} />);
    const doors = out.match(/<div[^>]*data-testid="portfolio-doors"[^>]*>/)![0];
    expect(doors).toContain('md:hidden');
    expect(out).toContain('href="/app/specs"');
  });

  it('has no glossary footer, and never names a branch the reader may not have', () => {
    expect(html).not.toContain('data-testid="portfolio-definitions"');
    expect(html).not.toMatch(/\bon dev\b/i);
  });

  it('shows the truthful status: live agent only on the executing mission', () => {
    expect(rowHtml('m01')).toContain('1 agent');
    expect(rowHtml('m01')).toContain('data-testid="mission-row"');
    expect(rowHtml('m02')).not.toMatch(/\d agents?\b/);
    expect(rowHtml('m02')).toContain('data-kind="audit"');
  });

  it('shows the verified merged fraction, a small task strip and the next milestone', () => {
    const r = rowHtml('m01');
    expect(r).toContain('2 of 3 merged');
    expect(r).not.toContain('2 of 3 landed');
    expect(r).toContain('opens a PR');
    expect(r).not.toMatch(/>Next<\/span>/);
    expect(r).toContain('role="img"'); // TaskStrip size sm
  });

  it('shows a state as glyph + word', () => {
    expect(rowHtml('m02')).toContain('In review');
    expect(rowHtml('m03')).toContain('Closed without merging');
    expect(rowHtml('m03')).not.toContain('Not landed');
  });

  it('a closed PR still being reconciled is In motion and reads Recovering, never Needs you', () => {
    const out = renderToStaticMarkup(<MissionGrid rows={[row('m13', 'Reconciled mission', [landed('a'), reconciling('b')])]} slots={{ live: 0, max: 4 }} now={NOW} />);
    expect(out).not.toContain('data-section="needs"');
    expect(out).toMatch(/data-section="motion"[\s\S]*data-mission-id="m13"/);
    expect(out).toContain('Recovering');
  });

  it('a closed PR still being reconciled is In motion and reads Recovering, never Needs you', () => {
    const out = renderToStaticMarkup(<MissionGrid rows={[row('m13', 'Reconciled mission', [landed('a'), reconciling('b')])]} slots={{ live: 0, max: 4 }} now={NOW} />);
    expect(out).not.toContain('data-section="needs"');
    expect(out).toMatch(/data-section="motion"[\s\S]*data-mission-id="m13"/);
    expect(out).toContain('Recovering');
  });

  it('says a needs-you mission\'s problem once: no second exception note under the row', () => {
    const r = rowHtml('m03');
    expect(r.match(/did not land|closed without merging/g)?.length ?? 0).toBeLessThanOrEqual(1);
  });

  it('a recurring mission names its next run', () => {
    expect(rowHtml('m11')).toContain('next run in 9m');
  });

  it('filters are the sections, as one segmented control with counts', () => {
    expect(html).toContain('data-testid="portfolio-search"');
    const filters = html.match(/<div[^>]*data-testid="portfolio-filters"[\s\S]*?<\/div>/)![0];
    expect(filters).toContain('data-testid="segmented"');
    expect(filters).toContain('role="radiogroup"');
    for (const label of ['All', 'Waiting on you', 'In progress', 'Not started', 'Checks pending']) expect(filters).toContain(label);
    expect(filters).not.toContain('Executing');
  });

  it('has no in-page workspace select: the shell switcher already scopes the page', () => {
    expect(html).not.toContain('portfolio-workspace');
    expect(html).not.toContain('All workspaces');
    expect(html).not.toMatch(/<(select|datalist)\b/);
  });

  it('the search field is a quiet hairline input, not a 2px mono box', () => {
    const input = html.match(/<input[^>]*data-testid="portfolio-search"[^>]*>/)![0];
    expect(input).not.toContain('border-2');
    expect(input).not.toContain('font-mono');
  });

  it('is one column on phones and two from md', () => {
    const grid = html.match(/<div class="[^"]*grid-cols-1[^"]*md:grid-cols-2[^"]*"/);
    expect(grid).not.toBeNull();
  });

  it('carries no release footer box: releases live on their own page', () => {
    expect(html).not.toContain('workspace-release-footer');
  });

  it('completed rows are hairline rows, not stripe cards', () => {
    const one = renderToStaticMarkup(<DoneRow row={done[0]} now={NOW} />);
    const doneRow = one.match(/<div[^>]*data-testid="portfolio-done-row"[^>]*>/)![0];
    expect(one).toContain('Workspace settings split into tabs');
    expect(one).toContain('1/1 merged');
    expect(one).not.toContain('landed');
    expect(doneRow).not.toContain('border-l-4');
    expect(doneRow).not.toContain('bg-card');
  });

  it('links nothing straight to a task page, uses no raw colours and no all-caps', () => {
    expect(html).not.toContain('/app/tasks/');
    expect(html).not.toMatch(/#[0-9a-fA-F]{6}\b/);
    expect(html).not.toMatch(/\buppercase\b/);
  });
});

describe('MissionGrid — empty', () => {
  it('says so in a plain sentence when nothing is open', () => {
    const html = renderToStaticMarkup(<MissionGrid rows={done} slots={{ live: 0, max: 4 }} now={NOW} />);
    expect(html).toContain('No open missions.');
    const empty = html.match(/<p[^>]*data-testid="portfolio-empty"[^>]*>/)![0];
    expect(empty).not.toContain('border');
  });
});
