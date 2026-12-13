# model-policy

A small Cloudflare Worker that answers one question: for this **surface**
(`chat | coding`) and **tier** (`premium-plus | premium | standard | budget`),
which provider, model and effort? The policy logic is
`@buildd/ai-kit/policy`, the same code an app can run locally with no service.

```
POST /v1/resolve    { surface, tier, app?, workspaceId?, billing? }  → { provider, model, effort, policyVersion, planId, surface, tier, source, billing, fallbacks?, experiment? }
POST /v1/outcomes   { planId, surface, observations: [...typed] } → 202
GET  /health        → { ok, policyVersion }
```

Resolve-only: the service never sees prompts or replies, never holds a provider
key, and never needs a buildd login. The app calls the provider itself with its
own credentials.

### Billing: API keys and subscriptions

`billing` (default `api`) says how the caller pays, which decides what it can
call at all. `api` is pay-per-token with the app's own key, resolved exactly as
before. `subscription` is a seat login on the caller's machine (Claude Code,
Codex), reachable only through those CLIs, with the seat's own model catalog
and walls. It resolves against the policy's `subscription` section and answers
an ordered chain: the primary route, then `fallbacks`, tried in order when the
one before is walled or out of budget before it did any work.

```json
"subscription": {
  "tiers": { "standard": [ { "provider": "anthropic", "model": "claude-sonnet-5-5" },
                           { "provider": "openai-codex", "model": "gpt-6.1-terra", "effort": "medium" } ] },
  "overrides": [ { "match": { "app": "some-app" }, "tier": "budget", "routes": [ ... ] } ]
}
```

Providers in a chain are `anthropic` (Claude Code) and `openai-codex` (Codex)
only. A tier the section leaves unset answers `DEFAULT_SUBSCRIPTION_POLICY`
(`source: bundled`); the `api` mapping never answers a subscription request,
and experiments do not apply to one.

## Configuration

- Policy tokens (secrets), each ≥ 24 characters, authorising `/v1/*` only:
  - `POLICY_TOKENS`: the ring `id:token[,id:token]` (malformed: the ring is void);
  - `POLICY_TOKEN_<ID>`: one consumer's bare token, e.g. `POLICY_TOKEN_LOCAL_AGENTS`
    (token id `local-agents`). Worker secrets are write-only, so this is how a
    consumer is added or rotated without knowing anyone else's token. An id
    names one token: a consumer secret whose id or value the ring already has
    is skipped and logged once (`policy.config`, env names only), as is a
    malformed ring or a consumer secret that cannot be one. Names are
    `POLICY_TOKEN_` + uppercase words joined by single `_`, 32 characters at
    most; a value is ≥24 characters, no comma or space, not a provider key.
    Within the ring one id may hold two tokens while it rotates.

  No token anywhere: every `/v1` route answers 503.
- `MODEL_POLICY`: the policy document, JSON (`ModelPolicy`). Missing or invalid:
  `/v1/resolve` answers 503 and clients serve their own fallback.

Nothing else. Adding a provider key or a buildd credential here is a design
change (`src/handler.test.ts` pins the env).

## Run locally

```bash
cd apps/model-policy
bunx wrangler dev --var POLICY_TOKENS:dev:$(openssl rand -hex 16) --var MODEL_POLICY:'{"version":"1","tiers":{}}'
```

## Deploy

`.github/workflows/deploy-model-policy.yml` deploys on a push to `main` that
touches this Worker or the policy protocol, and on `workflow_dispatch`. It
serves `https://policy.buildd.dev` (Custom Domain in `wrangler.jsonc`) and
fails if `/health` is not `ok: true` afterwards.

Everything below is a credential, so it is the manual part, done once:

1. **Deploy token.** Repo secrets `CF_MODEL_POLICY_API_TOKEN` and
   `CF_MODEL_POLICY_ACCOUNT_ID` (Doppler `buildd/dev_ci`, pushed with
   gh-secret-push). Unset, the workflow uses Dispatch's `CF_DISPATCH_*`; that
   token needs Workers Scripts: Edit and Workers Routes: Edit on the
   `buildd.dev` zone.
2. **Worker secrets.** Policy tokens, one per consumer (`id:token`, each ≥24
   characters), and the policy document:
   ```bash
   cd apps/model-policy
   bunx wrangler auth activate <profile> apps/model-policy   # once per machine
   printf 'buildd:%s' "$(openssl rand -hex 24)" | bunx wrangler secret put POLICY_TOKENS
   openssl rand -hex 24 | bunx wrangler secret put POLICY_TOKEN_SOME_APP   # another consumer, on its own
   bunx wrangler secret put MODEL_POLICY < policy.json       # a ModelPolicy document
   ```
   Then run the workflow (`gh workflow run deploy-model-policy.yml --ref main`).

   Or, without a wrangler login, consumer tokens only: a repo admin puts them
   in the repo secret `POLICY_CONSUMER_TOKENS` as a JSON object
   `{"POLICY_TOKEN_<ID>": "<token>", ...}` (every consumer it should hold:
   the secret is replaced whole, and the workflow never deletes a Worker
   secret) and runs the workflow, which writes them with
   `wrangler secret bulk` after the deploy. The step checks each name and
   value the way the Worker does (at most 50, no value twice) and prints
   only a count; wrangler's output, which names secrets, is suppressed, so a
   failure has to be debugged locally. It cannot see the Worker's other
   secrets: a consumer whose id or token `POLICY_TOKENS` already holds is
   written but skipped at runtime (`policy.config` log, Configuration), so a
   green run does not prove the token authenticates; try it.
   `POLICY_TOKENS` and `MODEL_POLICY` stay manual.
3. **buildd as a consumer.** On the web app's Vercel project (production),
   `BUILDD_MODEL_POLICY_URL=https://policy.buildd.dev` and
   `BUILDD_MODEL_POLICY_TOKEN=<the buildd token from step 2>`. Unset, buildd
   runs on its registry and the bundled policy, exactly as before.

What `MODEL_POLICY` should say for buildd: only what a team has not pinned.
buildd resolves a team's registry rows first (they are the policy document's
overrides, surfaces and tiers), and asks this service only for a tier the
team leaves unset. Its answer replaces buildd's catalog/bundled default for
that tier, and carries the planId buildd reports coding outcomes against
(CI, review verdict, merge, duration, cost). Start with
`{"version":"1","tiers":{}}` (every tier unset: the service answers
`bundled` and buildd keeps its own default), then add tiers or experiments.

A service outage never takes buildd down: a failed resolve backs off for 30s
and serves the last good answer (no planId), then buildd's own default.

### From buildd

Deploy with the Cloudflare credential stored in buildd, which never comes to
your machine (docs/specs/deployment-actions.md). The script builds the bundle
with `wrangler deploy --dry-run` (no credential) and buildd uploads it:

```bash
# A person with an admin buildd key:
BUILDD_API_KEY=bld_… POLICY_TOKENS=… MODEL_POLICY=… \
  bun apps/model-policy/scripts/deploy.ts --workspace <id> --credential-ref cloudflare \
  --secret POLICY_TOKENS --secret MODEL_POLICY

# A Platform Operator task: write the request, then pass it to the `deploy`
# MCP action. buildd checks the workspace's Operator grant for
# cloudflare / model-policy / <environment> / <credential ref>.
bun apps/model-policy/scripts/deploy.ts --emit /tmp/model-policy-deploy.json [--environment staging]
```

`--environment` other than `production` deploys the Worker
`model-policy-<environment>`. Secrets set separately survive a code upload.

## Client side

```ts
import { createPolicyClient, remotePolicy, DEFAULT_MODEL_POLICY } from '@buildd/ai-kit/policy';
const policy = createPolicyClient({ policy: remotePolicy({ endpoint, token }), fallback: DEFAULT_MODEL_POLICY });
```
