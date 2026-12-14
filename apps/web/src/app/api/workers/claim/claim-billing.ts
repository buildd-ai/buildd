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
 * It follows the credential the runner will actually use, not the ones that
 * merely exist:
 *
 * - only a subscription runner (`authType: 'oauth'`) on its own machine: an
 *   api-key runner, a cloud executor (egress never carries a seat) and a
 *   person's interactive session (credentials buildd does not see) are `api`;
 * - the requester's own key under `personal_only` (`runnerLocalAllowed:
 *   false`) strips the machine's login from the run: `api`;
 * - a Coding policy that pins the run to the machine login
 *   (`runner_native`) withholds every server credential: the login pays;
 * - Claude: the subscription-wall fallback (a held key or endpoint) or a
 *   personal key replaces the login; otherwise the model route decides
 *   (`routeUsesOauthSeat`: no team endpoint, team Anthropic key or runner
 *   provider wins);
 * - Codex: the runner uses its machine `codex login` before any delivered key
 *   (`decideCodexLogin`, apps/runner/src/host-seat.ts), so a runner reporting
 *   `CODEX_HOME` and no `OPENAI_API_KEY` runs on it, unless the team's OpenAI-compatible endpoint is
 *   applied instead (it wins the ranking), or the runner points Codex at its
 *   own OPENAI_BASE_URL. The wall fallback is a Claude fallback and never touches
 *   a Codex run.
 *
 * Any doubt the claim can see answers `api`: the pre-existing mapping. What
 * the claim cannot see (an operator ANTHROPIC_BASE_URL, a runner's local
 * model) reads as the seat, as it does for `resolveClaudeModelRoute`.
 */
import type { PolicyBilling } from '@buildd/ai-kit/policy';
import { routeUsesOauthSeat, type ClaudeModelRoute } from './claude-model-route';

export interface PersonalKeyFact {
  /** The requester's own key is this run's model credential. */
  personal: boolean;
  /** False under personal_only: nothing of the machine's may displace that key. */
  runnerLocalAllowed: boolean;
}

export interface ClaimBillingInput {
  /** The claiming account's `authType`. */
  authType: string | null | undefined;
  cloudExecutor: boolean;
  /** A person's interactive session or an MCP claim of one named task. */
  runsOnCallersSeat: boolean;
  /** The claim's final backend (after failover and provider toggles). */
  backend: 'claude' | 'codex';
  /** The team's subscription-wall fallback carries this run (Claude only). */
  wallFallback: boolean;
  /** The credential-policy decision for this task. Read lazily. */
  personalKey: () => Promise<PersonalKeyFact>;
  /** The Coding policy pins this run to the machine login (`runner_native`). Read lazily. */
  nativeOnly: () => Promise<boolean>;
  /** Claude only: the run's model route (./claude-model-route). Read lazily. */
  claudeRoute: () => Promise<ClaudeModelRoute>;
  /** Codex only: the run uses the runner's own Codex login, given the native pin. Read lazily. */
  codexOnOwnLogin: (nativeOnly: boolean) => Promise<boolean>;
}

export async function claimBilling(input: ClaimBillingInput): Promise<PolicyBilling> {
  if (input.authType !== 'oauth') return 'api';
  if (input.cloudExecutor || input.runsOnCallersSeat) return 'api';
  try {
    const personal = await input.personalKey();
    if (personal.personal && !personal.runnerLocalAllowed) return 'api';
    const native = await input.nativeOnly();
    if (input.backend === 'codex') return (await input.codexOnOwnLogin(native)) ? 'subscription' : 'api';
    const route = await input.claudeRoute();
    // The runner's own provider is machine config: a native pin does not move it off it.
    if (route === 'runner_provider' || route === 'cloud_egress') return 'api';
    // A native pin skips the wall fallback and every server credential.
    if (native) return 'subscription';
    if (input.wallFallback || personal.personal) return 'api';
    return routeUsesOauthSeat(route) ? 'subscription' : 'api';
  } catch (err) {
    console.warn('[claim] billing lookup failed; resolving the tier as api:', err);
    return 'api';
  }
}

/**
 * Does a Codex run use the runner's own login? The machine's `codex login`
 * (reported as the `CODEX_HOME` capability) wins over a delivered key; a team
 * OpenAI-compatible endpoint the runner applies replaces it, unless the
 * Coding policy pinned the run to the machine (no endpoint is attached then).
 */
export function codexRunsOnOwnLogin(input: {
  runnerHasCodexBackend: boolean;
  capabilities: readonly string[];
  teamEndpoint: boolean;
  nativeOnly: boolean;
  /** The runner points Codex at its own OPENAI_BASE_URL. */
  machineBaseUrl?: boolean;
}): boolean {
  if (!input.runnerHasCodexBackend) return false;
  if (!input.capabilities.includes('CODEX_HOME')) return false;
  // CODEX_HOME is reported for the env var alone, with or without an
  // auth.json; with OPENAI_API_KEY also present the run may well spend the
  // key, so only a runner with no key in its env counts.
  if (input.capabilities.includes('OPENAI_API_KEY')) return false;
  if (input.machineBaseUrl) return false;
  return input.nativeOnly || !input.teamEndpoint;
}
