/**
 * Stacked-PR detection: a PR whose head branch also carries commits of ANOTHER
 * open PR in the same repo, because the branch was cut from that PR's head
 * instead of from the base. Those commits are the other PR's scope, not this
 * one's: a reviewer that judges them reads "scope creep", and a fix run on this
 * branch cannot remove them without rewriting history it does not own.
 *
 * The rule, in two tiers, each read from GitHub only and bounded:
 *
 *  1. HEAD-IN-RANGE (exact, no extra call beyond the open-PR list). The PR's
 *     own commits are `base..head` (GitHub's PR commit list, or a compare of
 *     base...head). Another open PR whose CURRENT head SHA is one of them is
 *     an ancestor of this head and not on the base: this PR is stacked on it.
 *     The shared commits are that SHA and everything it reaches inside the
 *     range (its ancestors, walked through `parents`).
 *  2. OLDEST-COMMIT (covers an older PR that gained commits after this branch
 *     was cut, so its current head is no longer in our range). Only when tier 1
 *     found nothing: ask GitHub which PRs contain the oldest non-merge commit of
 *     the range (`/commits/{sha}/pulls`); for the first OTHER open PR, the merge
 *     base of its head and ours marks where this branch left it, and the shared
 *     commits are that merge base and its ancestors inside the range.
 *
 * At most four GitHub calls: this PR's commits (skipped when the caller has
 * them), one page of open PRs, and — tier 2 only — one commit→PR lookup and
 * one compare. Limits: one page (100) of open PRs and of this PR's commits
 * (oldest first, which is where stacked commits sit); tier 2 checks only one
 * other PR; a PR opened from the SAME branch (or the same head) is a
 * duplicate, not a stack, and is ignored; a commit that was cherry-picked
 * (a new SHA) is not seen. Everything fails open: an unreadable answer means
 * "not stacked", never a refusal.
 */
import type { PrActivityEntry } from '@/lib/pr-activity-comment';

export interface StackCommit {
  sha: string;
  /** Parent SHAs (two or more for a merge). */
  parents: string[];
}

export interface OpenPrHead {
  number: number;
  headSha: string;
  headRef: string | null;
  baseRef: string | null;
}

export interface StackedOn {
  /** The other open PR this branch carries commits of. */
  number: number;
  /** Shared commit SHAs, oldest first, in this PR's commit order. */
  shared: string[];
  /** Which tier found it. */
  via: 'head_in_range' | 'oldest_commit';
}

type Api = (installationId: number, path: string) => Promise<unknown>;

/** Commits of a GitHub PR-commits list or a compare response (`{ commits }`), with parents. */
export function stackCommitsFrom(raw: unknown): StackCommit[] {
  const list = Array.isArray(raw) ? raw : (raw as { commits?: unknown } | null)?.commits;
  if (!Array.isArray(list)) return [];
  return list.flatMap((c): StackCommit[] => {
    const r = c as { sha?: unknown; parents?: unknown };
    if (typeof r.sha !== 'string' || !r.sha) return [];
    const parents = Array.isArray(r.parents)
      ? r.parents.flatMap((p) => (typeof (p as { sha?: unknown })?.sha === 'string' ? [(p as { sha: string }).sha] : []))
      : [];
    return [{ sha: r.sha, parents }];
  });
}

/** Open PRs of a GitHub pulls list (or a `/commits/{sha}/pulls` answer), open ones only. */
export function openPrHeadsFrom(raw: unknown): OpenPrHead[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((p): OpenPrHead[] => {
    const r = p as { number?: unknown; state?: unknown; head?: { sha?: unknown; ref?: unknown }; base?: { ref?: unknown } };
    if (typeof r.number !== 'number' || typeof r.head?.sha !== 'string') return [];
    if (r.state !== undefined && r.state !== 'open') return [];
    return [{
      number: r.number,
      headSha: r.head.sha,
      headRef: typeof r.head.ref === 'string' ? r.head.ref : null,
      baseRef: typeof r.base?.ref === 'string' ? r.base.ref : null,
    }];
  });
}

/** `tip` and its ancestors inside `commits`, in `commits` order. Empty when `tip` is not in range. */
export function sharedThrough(commits: StackCommit[], tip: string): string[] {
  const bySha = new Map(commits.map((c) => [c.sha, c]));
  if (!bySha.has(tip)) return [];
  const seen = new Set<string>();
  const stack = [tip];
  while (stack.length) {
    const sha = stack.pop()!;
    if (seen.has(sha)) continue;
    const c = bySha.get(sha);
    if (!c) continue;
    seen.add(sha);
    stack.push(...c.parents);
  }
  return commits.filter((c) => seen.has(c.sha)).map((c) => c.sha);
}

function isOther(o: OpenPrHead, self: { prNumber: number | null; headSha: string; headRef: string | null }): boolean {
  if (self.prNumber != null && o.number === self.prNumber) return false;
  // Same branch or same head: a duplicate PR, not a stack — "rebase onto the base" would be wrong.
  if (o.headSha === self.headSha) return false;
  if (self.headRef && o.headRef === self.headRef) return false;
  return true;
}

/** Tier 1, pure: other open PRs whose current head is inside this PR's range. */
export function stackedOnFromHeads(p: {
  prNumber: number | null;
  headSha: string;
  headRef: string | null;
  commits: StackCommit[];
  openPrs: OpenPrHead[];
}): StackedOn[] {
  const inRange = new Set(p.commits.map((c) => c.sha));
  return p.openPrs
    .filter((o) => isOther(o, p) && inRange.has(o.headSha))
    .map((o) => ({ number: o.number, shared: sharedThrough(p.commits, o.headSha), via: 'head_in_range' as const }))
    .filter((s) => s.shared.length > 0)
    .sort((a, b) => a.number - b.number);
}

/** Every commit any stacked-on PR shares with this one. */
export function sharedShas(stacked: StackedOn[]): Set<string> {
  return new Set(stacked.flatMap((s) => s.shared));
}

/**
 * Detect the open PRs this head is stacked on. Never throws; any unreadable
 * answer is treated as "not stacked". `commits` may be passed when the caller
 * already read `base..head` (the PR route's compare); `prNumber` is null before
 * the PR exists.
 */
export async function detectStackedPrs(p: {
  installationId: number;
  repoFullName: string;
  prNumber: number | null;
  headSha: string;
  headRef: string | null;
  commits?: StackCommit[];
  api?: Api;
}): Promise<StackedOn[]> {
  try {
    const api: Api = p.api ?? (await import('@/lib/github')).githubApi;
    let commits = p.commits;
    if (!commits) {
      if (p.prNumber == null) return [];
      commits = stackCommitsFrom(await api(p.installationId, `/repos/${p.repoFullName}/pulls/${p.prNumber}/commits?per_page=100`));
    }
    if (commits.length === 0) return [];
    const self = { prNumber: p.prNumber, headSha: p.headSha, headRef: p.headRef };

    const openPrs = openPrHeadsFrom(await api(p.installationId, `/repos/${p.repoFullName}/pulls?state=open&sort=updated&direction=desc&per_page=100`));
    const tier1 = stackedOnFromHeads({ ...self, commits, openPrs });
    if (tier1.length > 0) return tier1;

    const oldest = commits.find((c) => c.parents.length <= 1);
    if (!oldest) return [];
    const containing = openPrHeadsFrom(await api(p.installationId, `/repos/${p.repoFullName}/commits/${oldest.sha}/pulls`))
      .filter((o) => isOther(o, self))
      .sort((a, b) => a.number - b.number);
    const other = containing[0];
    if (!other) return [];
    const cmp = (await api(p.installationId, `/repos/${p.repoFullName}/compare/${other.headSha}...${p.headSha}`)) as
      { merge_base_commit?: { sha?: unknown } } | null;
    const mergeBase = cmp?.merge_base_commit?.sha;
    if (typeof mergeBase !== 'string') return [];
    const shared = sharedThrough(commits, mergeBase);
    return shared.length > 0 ? [{ number: other.number, shared, via: 'oldest_commit' }] : [];
  } catch (err) {
    console.warn(`[pr-stacked] detection failed for ${p.repoFullName}#${p.prNumber ?? p.headRef ?? '?'}:`, err instanceof Error ? err.message : err);
    return [];
  }
}

function prList(stacked: StackedOn[]): string {
  return stacked.map((s) => `#${s.number}`).join(', ');
}

function short(shas: string[], max = 8): string {
  const listed = shas.slice(0, max).map((s) => `\`${s.slice(0, 7)}\``).join(', ');
  return shas.length > max ? `${listed} and ${shas.length - max} more` : listed;
}

/** What the author should do about it: one sentence, the same everywhere. */
export function stackedRemedy(stacked: StackedOn[], baseRef: string | null): string {
  const base = baseRef ? `\`${baseRef}\`` : 'the base branch';
  const prs = prList(stacked);
  return `Rebase onto ${base} so the branch carries only its own commits, or wait for ${prs} to merge.`;
}

/**
 * The reviewer-prompt section. Empty when not stacked, so an unstacked PR's
 * prompt is byte-identical to before.
 */
export function stackedReviewerSection(stacked: StackedOn[], baseRef: string | null): string {
  if (stacked.length === 0) return '';
  const lines = stacked.map((s) => `- #${s.number}: ${s.shared.length} commit${s.shared.length === 1 ? '' : 's'} (${short(s.shared)})`);
  return [
    '## Stacked on another open PR',
    `This PR's branch also carries commits of ${prList(stacked)}: it was cut from that PR's branch instead of from the base. Detected by buildd from GitHub, not claimed by the author.`,
    '',
    ...lines,
    '',
    `Those commits and the files they change are the other PR's scope, reviewed there. Do not review them here and do not report them as scope creep of this PR. Judge only this PR's own commits.`,
    `Do not approve while it is stacked: merging it would land those commits before ${prList(stacked)} is approved. A fix run cannot remove them by editing files, so do not request changes for the stacking either: escalate, with a \`scope\` blocker naming ${prList(stacked)}, and this as your recommendation: ${stackedRemedy(stacked, baseRef)} Findings on this PR's own commits still belong in your output.`,
  ].join('\n');
}

/** The activity-comment row ("Stacked on #N"), or null when not stacked. */
export function stackedActivityEntry(stacked: StackedOn[], baseRef: string | null): PrActivityEntry | null {
  if (stacked.length === 0) return null;
  const n = sharedShas(stacked).size;
  return {
    kind: 'stacked_on',
    detail: prList(stacked),
    note: `This branch also carries ${n} commit${n === 1 ? '' : 's'} of ${prList(stacked)} (${short([...sharedShas(stacked)])}). They are not this PR's change and its review leaves them out. ${stackedRemedy(stacked, baseRef)}`,
  };
}

/** One line for the PR route's scope refusal, or '' when none of `foreign` is another PR's. */
export function stackedRefusalNote(stacked: StackedOn[], foreign: { sha: string }[], baseRef: string): string {
  const shared = sharedShas(stacked);
  const hits = foreign.filter((c) => shared.has(c.sha)).length;
  if (hits === 0) return '';
  const prs = prList(stacked);
  return `${hits === foreign.length ? 'All' : `${hits}`} of these belong to open ${stacked.length === 1 ? 'PR' : 'PRs'} ${prs}: the branch was cut from ${stacked.length === 1 ? 'its' : 'their'} head, not from origin/${baseRef}. Start from origin/${baseRef}, or wait for ${prs} to merge.`;
}

/**
 * On a PR buildd works (opened, or a push): detect stacking and, when found,
 * put "Stacked on #N" on the activity comment — one row, replaced in place on
 * later pushes. Writes nothing for an unstacked PR. Never throws.
 */
export async function announceStackedPr(p: {
  installationId: number;
  repoFullName: string;
  prNumber: number;
  headSha: string;
  headRef: string | null;
  baseRef: string | null;
  workspaceId?: string | null;
  api?: Api;
  /**
   * Writes the row: the reviews module's `PR_ACTIVITY_APPEND` slot
   * (apps/web/src/modules.ts), injected by the caller. Core does not import
   * the activity comment; scripts/module-boundaries.test.ts holds that line.
   */
  append: (params: {
    installationId: number;
    repoFullName: string;
    prNumber: number;
    entry: PrActivityEntry;
    oncePerKind?: boolean;
    workspaceId?: string | null;
  }) => Promise<unknown>;
}): Promise<StackedOn[]> {
  const stacked = await detectStackedPrs(p);
  const entry = stackedActivityEntry(stacked, p.baseRef);
  if (!entry) return stacked;
  try {
    await p.append({
      installationId: p.installationId, repoFullName: p.repoFullName, prNumber: p.prNumber,
      entry, oncePerKind: true, workspaceId: p.workspaceId ?? null,
    });
  } catch (err) {
    console.warn(`[pr-stacked] could not note stacking on ${p.repoFullName}#${p.prNumber}:`, err instanceof Error ? err.message : err);
  }
  return stacked;
}
