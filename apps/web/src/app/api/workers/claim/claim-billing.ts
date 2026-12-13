/**
 * How a claimed run pays for its model: the `billing` the claim resolves its
 * tier with (`resolveTierEntry`, docs/specs/model-policy.md "buildd on the
 * policy").
 *
 * `subscription` means the run spends a seat login on the runner's own
 * machine (Claude Code's `claude login` / CLAUDE_CODE_OAUTH_TOKEN, Codex's
 * ChatGPT login), so its model must come from the seat mapping, not the
 * pay-per-token one. Everything else is `api`, which is what every claim
 * resolved with before billing existed.
 *
 * The answer is `subscription` only when every fact agrees:
 *
 * - the account is a subscription runner (`authType: 'oauth'`). An api-key
 *   runner is `api` whatever else holds, so its claims are unchanged;
 * - it is a runner on its own machine: not a cloud executor (cloud egress
 *   never carries a seat) and not a person's interactive session (it runs on
 *   credentials buildd does not see);
 * - no metered credential will replace the login on this run: the team's
 *   subscription-wall fallback (a held key or endpoint), or the requester's
 *   own key under the team's credential policy;
 * - for Claude, the model route is the seat (`routeUsesOauthSeat`: no team
 *   endpoint, team Anthropic key or runner provider wins);
 * - for Codex, the runner signs in to Codex itself (it reports `CODEX_HOME`
 *   and no `OPENAI_API_KEY`) and buildd delivers no Codex API key or
 *   OpenAI-compatible endpoint for the workspace (a delivered key replaces
 *   the login).
 *
 * Any doubt answers `api`: the pre-existing mapping, never a seat id handed
 * to a metered route.
 */
import type { PolicyBilling } from '@buildd/ai-kit/policy';
import { routeUsesOauthSeat, type ClaudeModelRoute } from './claude-model-route';

export interface ClaimBillingInput {
  /** The claiming account's `authType`. */
  authType: string | null | undefined;
  cloudExecutor: boolean;
  /** A person's interactive session or an MCP claim of one named task. */
  runsOnCallersSeat: boolean;
  /** The claim's final backend (after failover and provider toggles). */
  backend: 'claude' | 'codex';
  /** The team's subscription-wall fallback carries this run (a metered credential). */
  wallFallback: boolean;
  /** The requester's own key is delivered as this run's model credential. Read lazily. */
  personalKey: () => Promise<boolean>;
  /** Claude only: the run's model route (./claude-model-route). Read lazily. */
  claudeRoute: () => Promise<ClaudeModelRoute>;
  /** Codex only: the run uses the runner's own Codex login. Read lazily. */
  codexOnOwnLogin: () => Promise<boolean>;
}

export async function claimBilling(input: ClaimBillingInput): Promise<PolicyBilling> {
  if (input.authType !== 'oauth') return 'api';
  if (input.cloudExecutor || input.runsOnCallersSeat) return 'api';
  if (input.wallFallback) return 'api';
  try {
    if (await input.personalKey()) return 'api';
    if (input.backend === 'codex') return (await input.codexOnOwnLogin()) ? 'subscription' : 'api';
    return routeUsesOauthSeat(await input.claudeRoute()) ? 'subscription' : 'api';
  } catch (err) {
    console.warn('[claim] billing lookup failed; resolving the tier as api:', err);
    return 'api';
  }
}

/**
 * Does a Codex run use the runner's own login? The runner's capabilities say
 * what it has (`CODEX_HOME`: a local auth.json, `OPENAI_API_KEY`: a key in its
 * env, which Codex prefers); `serverCredential` says whether the claim will
 * deliver a Codex API key or endpoint, which replaces the login on the run.
 */
export function codexRunsOnOwnLogin(input: {
  runnerHasCodexBackend: boolean;
  capabilities: readonly string[];
  serverCredential: boolean;
}): boolean {
  if (!input.runnerHasCodexBackend) return false;
  if (input.capabilities.includes('OPENAI_API_KEY')) return false;
  if (!input.capabilities.includes('CODEX_HOME')) return false;
  return !input.serverCredential;
}
