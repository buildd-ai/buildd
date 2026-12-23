import { describe, it, expect, mock } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

let pathname = '/app/settings/connections';
mock.module('next/navigation', () => ({
  usePathname: () => pathname,
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(),
}));

const MobilePageHeader = (await import('./MobilePageHeader')).default;

const TEAMS = [
  { id: 't1', name: 'Cue', slug: 'cue' },
  { id: 't2', name: 'Buildd', slug: 'buildd' },
];

function render(props: Parameters<typeof MobilePageHeader>[0] = {}) {
  return renderToStaticMarkup(<MobilePageHeader {...props} />);
}

describe('MobilePageHeader', () => {
  it('shows the team name exactly once — as the switcher, not as static title text', () => {
    const html = render({ teams: TEAMS, currentTeamId: 't1', userInitial: 'M' });
    // Count rendered text only — attribute values (e.g. the switcher's aria-label)
    // are not visible duplicates.
    const text = html.replace(/<[^>]*>/g, '');
    expect(text.match(/Cue/g)?.length).toBe(1);
    // And that single occurrence must be the tappable control.
    const button = html.match(/<button[\s\S]*?<\/button>/)?.[0] ?? '';
    expect(button).toContain('Cue');
  });

  it('places the team switcher in the title cluster, left of the account avatar', () => {
    const html = render({ teams: TEAMS, currentTeamId: 't1', userInitial: 'M' });
    expect(html.indexOf('Cue')).toBeLessThan(html.lastIndexOf('M'));
    expect(html).toContain('Apps signed in as you');
  });

  it('keeps the title truncatable so the row cannot overflow at 320pt', () => {
    const html = render({ teams: TEAMS, currentTeamId: 't1' });
    expect(html).toContain('truncate');
    expect(html).toContain('min-w-0');
  });

  it('gives a settings section a back arrow to the settings list', () => {
    const html = render({ teams: TEAMS, currentTeamId: 't1', userInitial: 'M' });
    const back = html.match(/<a[^>]*aria-label="Back to Settings"[^>]*>/)?.[0] ?? "";
    expect(back).toContain('href="/app/settings"');
  });

  it('shows no back arrow on the settings list itself', () => {
    pathname = '/app/settings';
    try {
      const html = render({ teams: TEAMS, currentTeamId: 't1', userInitial: 'M' });
      expect(html).toContain('Settings');
      expect(html).not.toContain('aria-label="Back');
    } finally {
      pathname = '/app/settings/connections';
    }
  });

  it('renders the title alone when the user has no teams', () => {
    const html = render({ userInitial: 'M' });
    expect(html).toContain('Apps signed in as you');
    expect(html).not.toContain('·');
  });
});


  it('keeps WorkspaceSwitcher label hidden on mobile to prevent breadcrumb crowding at 320pt', () => {
    pathname = '/app/missions'; // a page that reads ?workspace=
    const html = render({
      teams: TEAMS,
      currentTeamId: 't1',
      userInitial: 'M',
      workspaces: [
        { id: 'ws-1', name: 'Buildd Core' },
      ],
    });
    // The label should only appear on md+ screens (hidden md:inline means hidden below 768px)
    expect(html).toContain('hidden md:inline');
    // Verify that "All workspaces" text (the default when no workspace selected) has the hidden class
    expect(html).toContain('All workspaces</span>');
    // Ensure the icon and chevron structure is present for mobile
    expect(html).toContain('md:hidden');
    pathname = '/app/settings/connections';
  });

  it('omits the WorkspaceSwitcher on pages that ignore ?workspace=', () => {
    const html = render({ teams: TEAMS, currentTeamId: 't1', workspaces: [{ id: 'ws-1', name: 'Example' }] });
    expect(html).not.toContain('Filter by workspace');
    pathname = '/app/missions';
    try {
      expect(render({ teams: TEAMS, currentTeamId: 't1', workspaces: [{ id: 'ws-1', name: 'Example' }] })).toContain(
        'Filter by workspace',
      );
    } finally {
      pathname = '/app/settings/connections';
    }
  });

  it('keeps a visible gap between the team switcher chevron and the right-hand controls at 320pt', () => {
    const html = render({ teams: TEAMS, currentTeamId: 't1', userInitial: 'M' });
    // The switcher's trigger widens its tap target with -mx-1, so it overhangs its
    // box by 4px on the right; the title cluster reserves that overhang plus a 4px gap (pr-2) so
    // the bar's 8px gap to "+" is never eaten.
    expect(html).toMatch(/class="-mx-1[^"]*"|class="[^"]*\s-mx-1\s[^"]*"/);
    const leading = html.match(/<div[^>]*data-testid="mobile-page-header"[^>]*><div class="([^"]*)"/)![1];
    expect(leading).toMatch(/(^|\s)flex-1(\s|$)/);
    expect(leading).toMatch(/(^|\s)pr-2(\s|$)/);
  });

  it('maintains layout hierarchy at 320pt: left cluster before right cluster', () => {
    const html = render({
      teams: TEAMS,
      currentTeamId: 't1',
      userInitial: 'M',
      workspaces: [{ id: 'ws-1', name: 'Example Workspace' }],
    });
    const leftCluster = html.indexOf('flex-1 min-w-0');
    const rightCluster = html.indexOf('shrink-0 items-center gap-2');
    // Left cluster (with flex-1) should come before right cluster (with shrink-0)
    expect(leftCluster).toBeLessThan(rightCluster);
  });

describe('MobilePageHeader banner stack', () => {
  const banner = <div data-testid="needs-input-banner-stub">A task needs your input</div>;

  it('renders banners inside the same fixed stack as the header, below the header row', () => {
    const html = render({ teams: TEAMS, currentTeamId: 't1', banners: banner });
    const stack = html.match(/<div[^>]*data-testid="mobile-top-stack"[^>]*>/)?.[0] ?? '';
    expect(stack).toContain('max-md:fixed');
    expect(stack).toContain('max-md:top-0');
    // The header row itself is no longer independently fixed (it would cover the banner).
    const headerRow = html.match(/<div[^>]*data-testid="mobile-page-header"[^>]*>/)?.[0] ?? '';
    expect(headerRow).not.toMatch(/(^|[\s"])fixed /);
    expect(html.indexOf('mobile-page-header')).toBeLessThan(html.indexOf('needs-input-banner-stub'));
    expect(html.indexOf('mobile-top-stack')).toBeLessThan(html.indexOf('needs-input-banner-stub'));
  });

  it('reserves in-flow space for the banners on mobile so they do not cover page content', () => {
    const html = render({ teams: TEAMS, currentTeamId: 't1', banners: banner });
    expect(html).toContain('data-testid="mobile-banner-spacer"');
  });

  it('still renders banners, in flow, on detail pages that have no mobile header', () => {
    pathname = '/app/missions/some-mission';
    try {
      const html = render({ teams: TEAMS, currentTeamId: 't1', banners: banner });
      expect(html).toContain('needs-input-banner-stub');
      expect(html).not.toContain('mobile-page-header');
      expect(html).not.toContain('fixed');
    } finally {
      pathname = '/app/settings/connections';
    }
  });
});

describe('MobilePageHeader shell geometry', () => {
  it('every top-level route renders the same shell classes', () => {
    const shells = ['/app/home', '/app/chat', '/app/missions', '/app/tasks', '/app/health'].map(p => {
      pathname = p;
      const html = render({ teams: TEAMS, currentTeamId: 't1', userInitial: 'M' });
      return html.match(/data-testid="mobile-page-header" class="([^"]*)"/)?.[1];
    });
    expect(shells[0]).toContain('h-14');
    expect(new Set(shells).size).toBe(1);
  });

  it('top-level pages expose a trailing slot for their create action', () => {
    pathname = '/app/missions';
    expect(render({ teams: TEAMS, currentTeamId: 't1' })).toMatch(/id="mobile-top-bar-action" class="[^"]*empty:hidden/);
  });

  it('Chat exposes a slot for its crumbs', () => {
    pathname = '/app/chat';
    expect(render({ teams: TEAMS, currentTeamId: 't1' })).toContain('id="mobile-top-bar-slot"');
  });
});

describe('MobilePageHeader picker collapse class', () => {
  it('is a static literal (Tailwind cannot scan interpolated classes) matching the action slot id', async () => {
    const { readFileSync } = await import('node:fs');
    const { MOBILE_TOP_BAR_ACTION_ID } = await import('./MobileTopBar');
    const src = readFileSync(new URL('./MobilePageHeader.tsx', import.meta.url), 'utf8');
    expect(src).toContain(`[#${MOBILE_TOP_BAR_ACTION_ID}:not(:empty)+&]:max-[359px]:hidden`);
    expect(src).not.toContain('[#${');
  });
});
