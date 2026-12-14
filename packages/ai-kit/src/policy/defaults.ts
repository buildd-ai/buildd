/**
 * The bundled fallback policy: what the kit resolves to with no policy
 * service and nothing configured for a tier. Every tier is set, so resolution
 * always ends in a callable model.
 *
 * This is buildd's one list of tier models: its code-level defaults
 * (`TIER_DEFAULTS`, packages/core/model-tier-defaults.ts) and alias map are
 * derived from it, and `contract.test.ts` pins the two together. An app that cannot call Anthropic directly should pass its own
 * `fallback`.
 */

import type { KitTier, ModelPolicy, PolicyRoute, SubscriptionPolicy } from './types';

export const DEFAULT_MODEL_POLICY: ModelPolicy & { tiers: Record<KitTier, PolicyRoute> } = {
  version: 'bundled',
  tiers: {
    // Each tier sits on the newest model buildd has certified in its family
    // (packages/core/model-capability-requirements.ts); a floor row for a newer
    // release fails model-tier-defaults-generation.test.ts until this moves too.
    'premium-plus': { provider: 'anthropic', model: 'claude-fable-5-2' },
    premium: { provider: 'anthropic', model: 'claude-opus-5-5' },
    standard: { provider: 'anthropic', model: 'claude-sonnet-5-5' },
    budget: { provider: 'anthropic', model: 'claude-haiku-5-5' },
  },
};

/**
 * The bundled subscription mapping: what a `billing: 'subscription'` request
 * resolves to when the policy has no `subscription` section for the tier.
 * Claude Code first, Codex next when Claude is walled.
 *
 * The ids are the seats' catalogs, not the API's: a ChatGPT login refuses
 * `gpt-5.5`, and its top model is `gpt-6.3-astra` (the id `astra-6.3` is not
 * accepted). Claude follows the API tiers (premium-plus is Fable); Codex uses
 * its top model for the two premium tiers and its current coding model,
 * `gpt-6.2-sol`, below them (`gpt-6.1-terra` is its visual/computer-use
 * model). Each id was run on its own seat on 2026-12-13. A team whose seat
 * serves other models names them in its policy's `subscription` section.
 */
export const DEFAULT_SUBSCRIPTION_POLICY: { version: string; tiers: Record<KitTier, PolicyRoute[]> } & SubscriptionPolicy = {
  version: 'bundled-subscription',
  tiers: {
    'premium-plus': [
      { provider: 'anthropic', model: 'claude-fable-5-2', effort: 'high' },
      { provider: 'openai-codex', model: 'gpt-6.3-astra', effort: 'xhigh' },
    ],
    premium: [
      { provider: 'anthropic', model: 'claude-opus-5-5' },
      { provider: 'openai-codex', model: 'gpt-6.3-astra', effort: 'high' },
    ],
    standard: [
      { provider: 'anthropic', model: 'claude-sonnet-5-5' },
      { provider: 'openai-codex', model: 'gpt-6.2-sol', effort: 'medium' },
    ],
    budget: [
      { provider: 'anthropic', model: 'claude-haiku-5-5' },
      { provider: 'openai-codex', model: 'gpt-6.2-sol', effort: 'low' },
    ],
  },
};
