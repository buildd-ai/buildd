import { describe, it, expect } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { TeamSwitcher } from './TeamSwitcher';

const TEAMS = [
  { id: 't1', name: 'Cue', slug: 'cue' },
  { id: 't2', name: 'Buildd', slug: 'buildd' },
];

describe('TeamSwitcher', () => {
  it('renders the active team name as the switch affordance (turbopuffer/Vercel pattern)', () => {
    const html = renderToStaticMarkup(<TeamSwitcher teams={TEAMS} currentTeamId="t1" />);
    // The name must live inside the button — a bare chevron is not a discoverable
    // affordance on mobile (regression from #1821's `hidden sm:inline`).
    const button = html.match(/<button[\s\S]*?<\/button>/)?.[0] ?? '';
    expect(button).toContain('Cue');
  });

  it('never hides the team name at narrow widths', () => {
    const html = renderToStaticMarkup(<TeamSwitcher teams={TEAMS} currentTeamId="t1" />);
    expect(html).not.toContain('hidden sm:inline');
  });

  it('truncates instead of overflowing at 320pt', () => {
    const long = [{ id: 't1', name: 'An Extremely Long Team Name Indeed', slug: 'x' }, TEAMS[1]];
    const html = renderToStaticMarkup(<TeamSwitcher teams={long} currentTeamId="t1" />);
    expect(html).toContain('truncate');
    expect(html).toMatch(/max-w-\[\d+px\]/);
  });

  it('lets the trigger shrink with its wrapper, so the name truncates before the chevron reaches the next control', () => {
    // A <button> sizes to its content, so inside a plain block wrapper it kept
    // its full width however far the wrapper shrank: at 320px the chevron sat
    // flush against the top bar's "+" button and the name never truncated.
    // As a flex item of its wrapper (min-w-0 on both), it shrinks and the span truncates.
    const html = renderToStaticMarkup(<TeamSwitcher teams={TEAMS} currentTeamId="t1" />);
    const wrapper = html.match(/^<div[^>]*>/)?.[0] ?? '';
    expect(wrapper).toMatch(/class="[^"]*\bflex\b[^"]*"/);
    expect(wrapper).toContain('min-w-0');
    const button = html.match(/<button[^>]*>/)?.[0] ?? '';
    expect(button).toContain('min-w-0');
  });

  it('shows a single team as plain visible text with no dropdown', () => {
    const html = renderToStaticMarkup(<TeamSwitcher teams={[TEAMS[0]]} currentTeamId="t1" />);
    expect(html).toContain('Cue');
    expect(html).not.toContain('<button');
    expect(html).not.toContain('hidden');
  });

  it('falls back to the first team when currentTeamId is unknown', () => {
    const html = renderToStaticMarkup(<TeamSwitcher teams={TEAMS} currentTeamId={null} />);
    expect(html).toContain('Cue');
  });

  it('renders nothing without teams', () => {
    expect(renderToStaticMarkup(<TeamSwitcher teams={[]} currentTeamId={null} />)).toBe('');
  });
});

describe('TeamSwitcher tap target', () => {
  it('the switcher button is at least 44px tall below md', () => {
    const html = renderToStaticMarkup(<TeamSwitcher teams={TEAMS} currentTeamId="t1" />);
    const button = html.match(/<button[^>]*>/)?.[0] ?? '';
    expect(button).toContain('max-md:min-h-11');
  });
});
