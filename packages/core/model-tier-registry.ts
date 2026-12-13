/**
 * Model tier registry — resolves premium-plus/premium/standard/budget → concrete provider + model.
 *
 * The resolver is the standalone model policy (`@buildd/ai-kit/policy`, via
 * model-policy.ts); this module loads a team's registry rows as a policy
 * document and adds buildd's default layer. There is no second resolver here.
 *
 * Resolution chain (first match wins). S is the caller's surface: 'agent' for
 * claims (the policy's `coding`), 'chat' for chat turns and inference calls
 * (`chat`). A row with surface=NULL serves both surfaces.
 *   1. Workspace + surface row   ┐
 *   2. Workspace row             │ the registry as a ModelPolicy: overrides,
 *   3. Team + surface row        │ surfaces, tiers — the policy's precedence
 *   4. Team row                  ┘
 *   5. Platform default          (a platform admin's choice for every team
 *                                 without a row of its own —
 *                                 model-tier-platform-default.ts; audited,
 *                                 revertible, no deploy needed)
 *   6. Remote policy service     (only when BUILDD_MODEL_POLICY_URL/TOKEN are
 *                                 set; skipped while it is down)
 *   7. Live catalog pick         (newest certified release in the tier's price
 *                                 band that the team's upgrade policy adopts —
 *                                 model-catalog.ts, model-certification.ts,
 *                                 model-upgrade-policy.ts; no deploy needed)
 *   8. Bundled fallback          (DEFAULT_MODEL_POLICY = TIER_DEFAULTS, last resort)
 *
 * A claim for a subscription seat (`opts.billing: 'subscription'`, agent
 * surface only) keeps 1–4: a registry row is still the team's deliberate pin.
 * It keeps 5 for a Claude claim when the platform default names an anthropic
 * model (a platform admin's pin). Below that it asks the seat mapping instead
 * of the api one: the policy service with `billing: 'subscription'`, else the
 * bundled seat chain (DEFAULT_SUBSCRIPTION_POLICY). The catalog pick (7) is
 * the api mapping's default layer (an OpenRouter-priced pick, not a seat's
 * catalog), so a seat claim skips it. The entry is the chain's
 * route for the claim's backend (`subscriptionTierEntry`).
 *
 * Resolution happens at claim time so a registry update affects already-queued tasks
 * within the next 60-second cache window — no deploy needed. The catalog step
 * carries its own 24h cache (model-catalog-cache.ts), so it self-heals on the
 * same "no deploy" property without hitting OpenRouter on every claim.
 *
 * See docs/design/model-tiers.md and docs/specs/model-policy.md.
 */

import { db } from './db/client';
import { modelTierRegistry } from './db/schema';
import { eq } from 'drizzle-orm';
export type { Tier, TierProvider, TierEntry, TierSurface } from './model-tier-defaults';
export { TIER_DEFAULTS, TIERS, TIER_SURFACES } from './model-tier-defaults';
import type { Tier, TierEntry, TierProvider, TierSurface } from './model-tier-defaults';
import { TIERS, TIER_SURFACES, bundledTierEntry } from './model-tier-defaults';
import {
  bundledSubscriptionDecision, resolveRegistryTier, resolveRemoteTier, subscriptionTierEntry, tierEntryFromRegistry,
  tierEntryFromRemote, type SeatBackend, type TierPolicyMeta,
} from './model-policy';
import type { PolicyBilling } from '@buildd/ai-kit/policy';
import { getCachedOpenRouterCatalog } from './model-catalog-cache';
import type { UnrecognizedModelReason } from './model-capability-requirements';
import { getModelCertifications } from './model-certification-store';
import { pickPolicyTierModel } from './model-upgrade-policy';
import { loadUpgradePolicy } from './model-upgrade-policy-store';
import { loadPlatformTierDefaults } from './model-tier-platform-default-store';
import { sqlWhere } from './db/relational-sql';

/** Maps the model-router's legacy alias vocabulary to the new tier vocabulary. */
export function mapRouterAlias(alias: string): Tier {
  if (alias === 'opus')   return 'premium';
  if (alias === 'haiku')  return 'budget';
  return 'standard'; // 'sonnet' and anything else → standard
}

// In-memory cache of each team's registry rows (its policy document), keyed by
// team. Flushed on any registry write via invalidateTierCache.
const CACHE_TTL_MS = 60 * 1000; // 60 seconds
const cache = new Map<string, { rows: RegistryRow[]; loadedAt: number }>();

type RegistryRow = typeof modelTierRegistry.$inferSelect;

/**
 * Flush the in-memory cache for a team. A team's rows are one document, so a
 * workspace write and a team write flush the same entry.
 */
export function invalidateTierCache(teamId: string, _workspaceId?: string | null): void {
  cache.delete(teamId);
}

interface RegistryRowLike {
  workspaceId: string | null;
  surface?: string | null;
}

/**
 * Pick the row that serves `surface` from one team's rows for one tier, in the
 * order workspace+surface → workspace → team+surface → team. `surface` null
 * reads the shared (NULL-surface) rows only: the view Settings edits when a
 * tier is not split.
 *
 * Answered by the policy resolver over the rows as a policy document, so the
 * admin views and the runtime agree by construction.
 */
export function pickRegistryRow<R extends RegistryRowLike>(
  rows: readonly R[],
  workspaceId: string | null | undefined,
  surface: TierSurface | null,
): R | undefined {
  // The rows are one tier's; the tier only keys the document.
  const tagged = rows.map((r) => ({ ...r, tier: 'standard' as const, __row: r }));
  return resolveRegistryTier(tagged, 'standard', workspaceId, surface)?.row.__row;
}

/**
 * Resolve a tier from the live catalog when no registry row pins it — the
 * self-healing path. Null means "learned nothing" (empty/failed catalog, or
 * nothing in-band survives the capability filter): the caller falls back to
 * TIER_DEFAULTS rather than inventing a pick.
 *
 * `runnerCliVersion`, when supplied, excludes a candidate the claiming runner
 * cannot actually serve (its CLI predates the model's version floor) — the
 * newest-wins sort in `pickTierModel` then lands on the previous in-band
 * release instead of deferring the task entirely. A release newer than every
 * model in MODEL_MIN_CLI_VERSION is excluded regardless of version, because
 * its floor is unknown (see makeCatalogServabilityCheck).
 */
/**
 * Ids already warned about as held back, so a refused model is logged once per
 * process rather than on every claim. Keyed by id + reason.
 */
const warnedUnrecognized = new Set<string>();

function warnUnrecognized(id: string, reason: UnrecognizedModelReason): void {
  const key = `${reason}:${id}`;
  if (warnedUnrecognized.has(key)) return;
  warnedUnrecognized.add(key);
  const why =
    reason === 'newer_than_floor_table'
      ? 'it is newer than every model in MODEL_MIN_CLI_VERSION and not yet certified'
      : reason === 'no_recorded_model_in_catalog'
        ? 'no model in MODEL_MIN_CLI_VERSION is in the catalog, so nothing marks which releases are known (tiers fall back to TIER_DEFAULTS)'
        : 'the catalog gave no release time for it';
  console.warn(
    `[model-tier-registry] catalog pick refused ${id}: ${why}. ` +
      `It is adopted once the certification probe certifies it (manage_model_tiers action=model model=${id} shows its state).`,
  );
}

async function resolveFromCatalog(
  tier: Tier,
  teamId: string | null,
  workspaceId: string | null | undefined,
  runnerCliVersion?: string | null,
): Promise<TierEntry | null> {
  try {
    const entries = await getCachedOpenRouterCatalog();
    if (entries.length === 0) return null;

    const [certifications, { policy }] = await Promise.all([
      getModelCertifications(),
      loadUpgradePolicy(teamId, workspaceId),
    ]);
    const pick = pickPolicyTierModel(tier, entries, {
      policy,
      certifications,
      runnerCliVersion,
      now: Date.now(),
      onUnrecognized: warnUnrecognized,
    });
    if (!pick) return null;

    return { provider: 'anthropic', model: pick.id, source: 'catalog' };
  } catch {
    return null;
  }
}

/**
 * Resolve the effective tier entry for a given team, optional workspace and
 * surface. Returns the entry + source annotation ('workspace' | 'team' |
 * 'platform' | 'policy' | 'catalog' | 'default'); `surface` is set on the entry when a
 * surface row served it, and `policy` names the policy decision behind it.
 *
 * Every caller names its surface: claims pass 'agent', chat and inference
 * calls pass 'chat'. `null` reads the shared rows only.
 *
 * The returned entry is what gets passed to the runner as { model, provider, ... }.
 * For provider='openrouter', the backend implementation is out of scope but the
 * entry is stored and retrievable — dispatch throws a clear error if dispatched.
 *
 * `runnerCliVersion` (the claiming runner's reported CLI version) only affects
 * the catalog step — an explicit registry row is an operator's deliberate
 * choice and is never second-guessed by a client capability check.
 */
export interface TierResolveOptions {
  /** How the claiming runner pays for the model. Default `api`; `subscription` applies on the agent surface only. */
  billing?: PolicyBilling;
  /** The claim's final backend: which seat of the chain serves it. Default `claude`. */
  backend?: SeatBackend;
}

export async function resolveTierEntry(
  tier: Tier,
  teamId: string | null,
  workspaceId: string | null | undefined,
  surface: TierSurface | null,
  runnerCliVersion?: string | null,
  opts: TierResolveOptions = {},
): Promise<TierEntry> {
  const seat = opts.billing === 'subscription' && surface === 'agent';

  // 1–4: the team's registry as a policy document. No team, no registry: the
  // default layer still answers, so no caller needs a fallback of its own.
  const rows = teamId ? await loadTeamRows(teamId) : null;
  if (rows) {
    const hit = resolveRegistryTier(rows, tier, workspaceId, surface);
    if (hit) {
      const entry = tierEntryFromRegistry(hit);
      // A pin wins on a seat too; the decision records whose claim it served.
      return seat && entry.policy ? { ...entry, policy: { ...entry.policy, billing: 'subscription' } } : entry;
    }
  }

  if (seat) {
    // The platform default is a platform admin's pin (a rollback, say), so it
    // holds on a Claude seat too, as long as it names a Claude model. A
    // Codex seat cannot run it, so it goes on to the chain.
    const backend = opts.backend ?? 'claude';
    if (backend === 'claude') {
      const platform = (await loadPlatformTierDefaults()).get(tier);
      if (platform?.provider === 'anthropic') {
        return {
          provider: platform.provider, model: platform.model, source: 'platform',
          policy: { ...bundledMeta('buildd-platform', surface), billing: 'subscription' },
        };
      }
    }
    // Then the seat mapping: the service's chain, else the bundled chain.
    // Never the api layers below (service api answer, catalog), whose models
    // a seat's catalog may refuse.
    const remote = await resolveRemoteTier(tier, workspaceId, surface, 'subscription');
    return subscriptionTierEntry(remote ?? bundledSubscriptionDecision(tier), backend);
  }

  // 5: the platform default. A platform admin's deliberate choice for every
  // team without a row, so like a registry row it is never second-guessed by
  // the service or the catalog. Fails open to the next layer when unreadable.
  const platform = (await loadPlatformTierDefaults()).get(tier);
  if (platform) {
    return { provider: platform.provider, model: platform.model, source: 'platform', policy: bundledMeta('buildd-platform', surface) };
  }

  // 6: the policy service, for a tier the registry leaves unset. Its answer is
  // the default layer; an admin's row above always wins.
  const remote = await resolveRemoteTier(tier, workspaceId, surface);
  if (remote) return tierEntryFromRemote(remote);

  // 7: no explicit registry row (or the DB was unreachable): try the live
  // catalog before the hand-maintained default. A same-band release is
  // adopted without a registry write when the static floor table already
  // vouches for it or the certification probe has certified it, and the
  // team's upgrade policy (latest-compatible / soak / manual) lets it move.
  // Not cached per team — the pick can depend on the claiming runner's CLI
  // version. getCachedOpenRouterCatalog() already caches the expensive part
  // (the network fetch); pickTierModel is a cheap in-memory scan.
  // The catalog refines the policy's bundled layer, so it reports as one.
  const catalogEntry = await resolveFromCatalog(tier, teamId, workspaceId, runnerCliVersion);
  if (catalogEntry) return { ...catalogEntry, policy: bundledMeta('buildd-catalog', surface) };

  // 8: the policy's bundled fallback.
  return { ...bundledTierEntry(tier, surface ?? 'agent'), policy: bundledMeta('bundled', surface) };
}

function bundledMeta(version: string, surface: TierSurface | null): TierPolicyMeta {
  return { version, planId: null, source: 'bundled', surface: surface === 'chat' ? 'chat' : 'coding' };
}

/** One team's registry rows, cached; null when the DB is unreachable. */
async function loadTeamRows(teamId: string): Promise<RegistryRow[] | null> {
  const now = Date.now();
  const cached = cache.get(teamId);
  if (cached && now - cached.loadedAt < CACHE_TTL_MS) return cached.rows;
  try {
    const rows = await db.query.modelTierRegistry.findMany({
      where: sqlWhere(eq(modelTierRegistry.teamId, teamId)),
    });
    cache.set(teamId, { rows, loadedAt: now });
    return rows;
  } catch {
    // DB unavailable — fall through to the default layer.
    return null;
  }
}

/**
 * Workspaces with their own registry row per tier x surface (a NULL-surface
 * workspace row overrides both surfaces). These keep their own model whatever
 * the team cell's dial does. Empty when the DB is unreachable.
 */
export async function workspaceOverrideCounts(teamId: string): Promise<Map<string, number>> {
  return (await workspaceOverrides(teamId)).byCell;
}

/** Per `tier:surface` override counts, plus how many distinct workspaces override anything. */
export async function workspaceOverrides(teamId: string): Promise<{ byCell: Map<string, number>; workspaces: number }> {
  const rows = (await loadTeamRows(teamId)) ?? [];
  const seen = new Map<string, Set<string>>();
  const all = new Set<string>();
  for (const r of rows) {
    if (!r.workspaceId) continue;
    all.add(r.workspaceId);
    for (const surface of r.surface ? [r.surface] : TIER_SURFACES) {
      const key = `${r.tier}:${surface}`;
      const set = seen.get(key) ?? new Set<string>();
      set.add(r.workspaceId);
      seen.set(key, set);
    }
  }
  return { byCell: new Map([...seen].map(([k, v]) => [k, v.size])), workspaces: all.size };
}

/**
 * Synchronous resolve using code-level defaults only.
 * Used in contexts where async isn't possible (e.g. runner config fallback).
 */
export function resolveTierEntrySync(tier: Tier): TierEntry {
  return bundledTierEntry(tier);
}

/**
 * Return the effective tier map for a workspace and surface (every tier
 * resolved). `surface` null reads the shared rows only.
 */
export async function resolveAllTiers(
  teamId: string,
  workspaceId: string | null | undefined,
  surface: TierSurface | null,
): Promise<Record<Tier, TierEntry>> {
  const entries = await Promise.all(
    TIERS.map((tier) => resolveTierEntry(tier, teamId, workspaceId, surface)),
  );
  return Object.fromEntries(
    TIERS.map((tier, i) => [tier, entries[i]]),
  ) as Record<Tier, TierEntry>;
}
