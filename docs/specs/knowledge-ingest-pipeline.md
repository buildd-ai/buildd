---
title: Knowledge Ingest Pipeline
status: active
owner: max
last_verified: 2026-11-11
summary: Every file-derived chunk MUST arrive via a knowledge_ingest_jobs row that is atomically claimed by one executor, batched under the serverless body cap, and closed by an atomic completion.
domain: knowledge
surfaces: [apps/web/src/app/api/knowledge/ingest-jobs/claim/route.ts, apps/web/src/lib/knowledge-ingest.ts, apps/web/src/lib/knowledge-full-ingest-fallback.ts, apps/web/src/lib/knowledge-ingest-switch.ts]
related: [voyage-spend-guard, knowledge-store-retrieval, webhook-dataflow, external-cron-triggers, living-specs]
keywords: [knowledge_ingest_jobs, ingest-jobs/claim, sweep, skippedUnchanged, escalated, KNOWLEDGE_INGEST_JOBS, knowledge:ingest, file_hash, knowledge_ingest, knowledgeIngest, ingest_disabled, purgeKnowledge, knowledge_code_ingest, knowledgeCodeIngest, codeIngest]
verified_by: [apps/web/src/lib/knowledge-ingest.test.ts, apps/web/src/lib/knowledge-ingest-lease.test.ts, apps/web/src/app/api/knowledge/ingest-jobs/claim/route.test.ts, apps/web/src/app/api/knowledge/ingest-jobs/[id]/files/route.test.ts, apps/web/src/app/api/knowledge/ingest-jobs/[id]/complete/route.test.ts, packages/core/__tests__/knowledge-full-ingest.test.ts, apps/runner/__tests__/unit/knowledge-ingest-poller.test.ts, apps/web/src/lib/knowledge-full-ingest-fallback.test.ts, apps/web/src/app/api/cron/knowledge-ingest-fallback/route.test.ts, apps/web/src/lib/knowledge-ingest-stalls.test.ts, apps/web/src/lib/knowledge-ingest-switch.test.ts, apps/web/src/lib/knowledge-ingest-batch.test.ts, apps/web/src/app/api/knowledge/ingest-jobs/route.test.ts, apps/web/src/app/api/workspaces/route.test.ts, apps/web/src/app/api/workspaces/[id]/route.test.ts, packages/core/__tests__/voyage-embedder-batching.test.ts]
supersedes: []
# Structural conformance only; passing does not certify every prose invariant.
assertions:
  - id: "claim-ingest-job"
    type: "route"
    method: "POST"
    path: "/api/knowledge/ingest-jobs/claim"
    file: "apps/web/src/app/api/knowledge/ingest-jobs/claim/route.ts"
  - id: "full-ingest-job"
    type: "symbol"
    name: "runFullIngestJob"
    path: "packages/core/knowledge-store/full-ingest.ts"
  - id: "ingest-claim-tests"
    type: "test_file"
    path: "apps/web/src/app/api/knowledge/ingest-jobs/claim/route.test.ts"
---
# Knowledge Ingest Pipeline

**Capability statement**: Content MUST enter `knowledge_chunks` only via a
`knowledge_ingest_jobs` row, which MUST be claimed atomically by exactly one
executor, transmitted in batches that fit the serverless body cap, and closed by
an atomic `running → done|error` transition — so an ingest that silently never
happened is a row a reader can find, not an absence.

There are two job scopes and they use different executors. Confusing them is the
main way this pipeline goes quiet:

| Scope | Enqueued by | Executor | Transport |
|---|---|---|---|
| `diff` | merged-PR webhook (`enqueueMergedPrIngestJobs`) | the same Vercel request, via `after()` | GitHub contents API — no checkout |
| `full` | repo link, first-index backfill, diff escalation, manual `POST` | runner fleet poller, or any CI holding a checkout; once stalled, the serverless fallback cron | runner: `claim` → `/files` (→ `/graph`) → `/complete`; fallback: GitHub tree + blob API, a slice per tick |

`diff` jobs are never offered to the claim route (it filters
`scope = 'full'`), and no cron re-drives them. `full` jobs are never executed
in-request; the fallback runs them from `/api/cron/knowledge-ingest-fallback`.

## Invariants

- **A job row is the only entry point for file-derived corpora.** `code` and
  `docs` chunks are written by `ingestFiles` under a job (`diff` in
  `executeDiffJob`, `full` in the `/files` route or the runner's local
  executor). There is no unauthenticated or job-less write path.
- **The `spec` corpus is not only repo files.** Beside the repo specs the
  runner's local executor ingests, `{ws}:spec` holds each approved Living Spec,
  written at approval (not under a job) as `living_spec` chunks with no source
  path (living-specs.md §8). Path-based pruning (`pruneOrphans`, which lists
  only non-null paths) and the completion sweep (`code`/`docs` only) therefore
  never remove them.
- **Claim is a single atomic `UPDATE … WHERE status='queued' RETURNING`.** Two
  executors offering the same repo cannot both get the same job; the loser gets
  zero rows back and falls through to the next candidate rather than erroring.
  `db.transaction()` is unavailable on neon-http, so optimistic locking is the
  only correct primitive here.
- **Completion is the same atomic pattern.** `/complete` updates
  `WHERE id = ? AND status = 'running'`; a second completion for the same job
  returns HTTP 409. `/files` and `/graph` likewise reject any job whose status
  is not `running` with HTTP 409, so a batch cannot land on a finished job.
- **At most one active `full` job per (workspace, repo).** Enforced at the DB
  layer by the partial unique index
  `knowledge_ingest_jobs_active_full_idx` on `(workspace_id, repo)`
  `WHERE scope='full' AND status IN ('queued','running')`, and pre-checked in
  `enqueueFullIngestJob`, `escalateToFullJob`, and the backfill branch so an
  overlapping enqueue is a `null` return rather than a conflict log line.
- **Re-enqueue is idempotent per `(workspace_id, sha, scope)`** via
  `knowledge_ingest_jobs_ws_sha_scope_idx`, partial on `status != 'error'`.
  Duplicate webhook deliveries insert nothing. A failed job does not block a
  retry because errored rows are excluded from the index. Full jobs enqueued
  without a sha are **not** covered by this index — Postgres treats NULLs as
  distinct — which is why the active-full index above exists.
- **Enqueue and claim reject `trigger`-level API keys** (HTTP 403). Both routes
  additionally scope non-admin callers to workspaces from
  `getIngestAccessibleWorkspaceIds` (explicit `canClaim` links plus the
  account's own team's `accessMode = 'open'` workspaces); a workspace outside that set yields 404 on
  enqueue and is skipped as a claim candidate.
- **`workspaceId` is always read from the job row, never from a request body.**
  The `/graph` route forces every entity, edge, and alias into the job's
  workspace, so a claimed job cannot be used to write into another workspace's
  namespace.
- **Batches MUST fit the serverless body cap and its time budget.** The client
  plans batches at `MAX_BATCH_FILES = 16` / `MAX_BATCH_BYTES = 300_000`; the
  server rejects above `MAX_BATCH_FILE_COUNT = 64` files or
  `MAX_BATCH_TOTAL_BYTES = 4 MiB` with HTTP 413. The client caps are strictly
  below the server caps, so a correct client never provokes a 413. They are
  sized for time, not just bytes: the route embeds everything before it
  answers, and a 1.5 MB batch of large markdown outran the client timeout. A
  batch that times out or gets a 5xx is halved and retried
  (`isRetryableBatchError`), down to a single file, before the job fails; a 4xx
  is never retried. A single file over the byte budget still ships alone rather
  than being dropped.
- **An embeddings request MUST stay under the provider's per-request token
  cap.** `VoyageEmbedder.embed` splits its input with `planEmbedRequests`
  (estimated tokens, at most `DEFAULT_MAX_TOKENS_PER_REQUEST`, and at most
  `VOYAGE_MAX_TEXTS_PER_REQUEST` inputs) and halves a request the API still
  rejects as `TOO_MANY_TOKENS_IN_BATCH`. Before this, a diff with many chunks
  went out as one request and the job failed with a 400.
- **The ingest filter runs on both sides.** `shouldIngestFile` /
  `classifyIngestCorpus` are applied by the client before sending and again by
  the server before chunking (defense in depth). Tests, lockfiles,
  `drizzle/`/`migrations/`/generated paths, dependency and build dirs, unknown
  extensions, and files over `MAX_INGEST_FILE_BYTES` (512 KiB) MUST NOT produce
  chunks.
- **Unchanged files are skipped but kept alive.** When a supplied `fileHash`
  matches a current chunk's `file_hash` for the same `(namespace, source_path)`,
  the file is counted in `skippedUnchanged` and its rows get `updated_at = NOW()`
  — because the completion sweep prunes by `updated_at`, and a skip without the
  touch would delete exactly the files that did not change.
- **A `full` run's prune is opt-in and mode-specific.** The HTTP path completes
  with `sweep: true` and the server deletes chunks in `{ws}:code` / `{ws}:docs`
  with a non-null `source_path` and `updated_at < job.startedAt`. The runner's
  local path completes with `sweep: false` because it already ran the more
  precise path-based `pruneOrphans`. Sweep MUST NOT run on an `error`
  completion, on a `diff` job, or when `startedAt` is null.
- **SCIP graph persistence is additive and never load-bearing.** `/graph` edges
  carry `scip:*` rules and layer on top of the `astgrep:*` edges written during
  file ingest; malformed sub-entries and edges with an endpoint outside the
  transmitted graph are skipped rather than failing the batch. A failing or
  absent enricher leaves the job `done` (`KNOWLEDGE_SCIP=1` gates it entirely).
- **Oversized diffs escalate rather than truncate.** Over `MAX_DIFF_FILES` (100)
  changed files, or over `MAX_DIFF_TOTAL_BYTES` (2 MiB) fetched, the `diff` job
  completes `done` with `stats.escalated = true` and enqueues a `full` job. A
  partial index is never presented as a complete one.
- **A workspace's first diff triggers a full backfill.** `executeDiffJob`
  captures `hadCodeIndex` *before* any upsert; when the `{ws}:code` namespace did
  not exist, it enqueues a `backfill`-trigger full job, because one PR's files
  are not an index.
- **`runDiffIngestJob` never throws.** Every failure is recorded on the job row
  as `status='error'` with the message, so a failed ingest is queryable rather
  than only present in logs.
- **The runner never abandons a claimed job.** If the claimed repo has no local
  checkout, the poller completes it as `error` instead of leaving it `running`.
  Concurrent polls are refused (`busy`) so one runner holds at most one job.
  `KNOWLEDGE_INGEST_JOBS=0` disables the poller per runner.
- **A checkout that cannot fetch says so.** Before running a job the poller
  checks `checkCheckoutFetchable`: the sha is present locally, or `origin`
  fetches. If not (an SSH remote with no key, a revoked token), it releases the
  job with `/complete` `status: 'released'` and the fetch error, and leaves
  that repo out of its offers for `UNFETCHABLE_BACKOFF_MS`. A release puts the
  job back to `queued` with `stats.checkoutReport` and a NULL heartbeat, so its
  queued age keeps counting from `created_at` toward the fallback.
- **A stalled full job still runs, with no runner.** Once a queued full job is
  `stalled` (`classifyIngestJobLiveness`, `QUEUED_FULL_STALL_MS`), the hourly
  `/api/cron/knowledge-ingest-fallback` takes it (`runFullIngestFallbackTick`):
  it reads the tree at the job's sha (the default branch head when the job has
  none) through the GitHub API, and ingests files in path order, in small
  batches, through the same `ingestFileBatch` the `/files` route uses, until
  the tick's time budget is spent. Progress is a cursor in `stats.fallback`;
  the next tick resumes there. While it owns a job, the row is `running` under
  lease owner `FALLBACK_LEASE_OWNER` with a lease longer than the cron
  interval, and ticks take it by CAS on `heartbeat_at`, so two overlapping
  ticks never both proceed. On the last slice it sweeps
  (`sweepUnrefreshedFileChunks`, anchored on the run's first claim, not the
  latest) and completes `done`. A failing slice is retried next tick; after
  `FALLBACK_MAX_FAILURES` consecutive failing ticks, or at once for a repo with
  no GitHub installation or a truncated tree listing, the job ends `error`.
- **Stalled ingest is visible where failures are read.**
  `GET /api/health/failures` (and so `get_failure_analytics`) carries
  `stalledIngest` in its overview: stalled and fallback-run full jobs, their
  age, a runner's release reason and the fallback's progress
  (`getStalledIngestReport`). It is omitted when nothing is stuck.
- **A full job's target sha degrades to HEAD, never to nothing.**
  `createGitRepoReader` resolves the job sha, fetches it once if the clone is
  behind, and falls back to `HEAD` — an index at HEAD beats no index. Reads use
  `git ls-tree`/`git show`, so a dirty or in-use clone is never mutated.
- **The CI entrypoint fails loudly on a missing credential.**
  `bun run knowledge:ingest` (`scripts/knowledge-ingest-ci.ts`) exits non-zero
  when `BUILDD_API_KEY` is unset, when the repo slug cannot be determined, and
  when a claimed job completes with `error`. It needs no `DATABASE_URL` /
  `VOYAGE_API_KEY` because embedding happens server-side. This is the opposite
  of the legacy direct-DB script (see Verification gaps).
- **A workspace can switch repo ingest off, and then nothing of its repo is
  embedded.** `workspaces.knowledge_ingest` (boolean, default `true`, so every
  existing workspace stays on) is read through one module,
  `apps/web/src/lib/knowledge-ingest-switch.ts` (`isKnowledgeIngestEnabled`,
  `knowledgeIngestDisabledAmong`). With it off, no `knowledge_ingest_jobs` row
  is created and no embedder is constructed for that workspace. It is checked
  at every point a job is made, handed out or run:
  - enqueue: `enqueueFullIngestJobDetailed` returns `{ status: 'disabled' }`
    (so `enqueueFullIngestJob` returns `null`); the diff, merged-PR and push
    paths drop disabled workspaces per row in `workspacesBoundToRepo` (which
    covers the push path's full-job fallback too); the first-index backfill and
    diff escalation re-check before inserting their full job; `POST
    /api/workspaces` stores `knowledgeIngest: false` and enqueues nothing;
    `PATCH /api/workspaces/[id]` never enqueues on a repo change while off;
  - hand out: `POST /api/knowledge/ingest-jobs` answers 409
    `{ error: 'ingest_disabled' }`; `.../claim` never returns a disabled
    workspace's job; `.../{id}/files` answers 409 `{ error: 'ingest_disabled' }`
    before embedding; the fallback cron (`runFullIngestFallbackTick`, deps
    `ingestDisabledAmong` / `skipDisabled`) never reads such a repo, and runs
    nothing in a tick where it cannot read the switch;
  - run: `runDiffIngestJob` re-checks after its atomic claim.

  A job that already exists for a disabled workspace is **closed as skipped**,
  not run: `status = 'error'`, `error = 'ingest_disabled'`,
  `stats.skipped = 'ingest_disabled'`, lease cleared
  (`closeIngestJobAsSkipped`). `error` is deliberate: it frees the
  `(workspace, sha, scope)` idempotency slot, so a redelivery after the switch
  comes back on can run, and it never counts as a successful ingest for
  freshness. Every skip logs one line under the stable key
  `knowledge_ingest.skipped_disabled` with the site; the claim route reports
  `skippedDisabled` ids, the fallback tick result carries `skippedDisabled`,
  and `GET /api/workspaces/[id]/knowledge-health` returns
  `ingest: { enabled, skippedJobs }` (the count of skipped jobs).
- **Switching ingest off never deletes anything.** Stored `code`, `docs` and
  `pr` chunks stay until `PATCH /api/workspaces/[id]` with
  `purgeKnowledge: true` (strictly `true`) deletes exactly those three
  namespaces (`purgeWorkspaceRepoKnowledge`) and returns `purgedChunks`. Both
  fields are workspace-admin settings. Switching back on queues a repo-link
  full ingest of the linked repo.
- **A workspace chooses whether its code corpus is embedded, apart from the
  rest.** `workspaces.knowledge_code_ingest` (boolean, column default `true`,
  so every existing workspace keeps today's behaviour; a workspace created
  through `POST /api/workspaces` gets `false` unless the body says
  `knowledgeCodeIngest: true`). It gates the `code` corpus alone, under the
  master switch (`knowledgeIngest = false` still stops everything). With it
  off: no code file is fetched, chunked or embedded by any executor (diff job,
  `/files` batch, serverless fallback, runner HTTP and local modes — the claim
  route hands the runner `codeIngest: false`, which also skips the SCIP code
  graph); docs, `spec` and `pr`-diff content ingest as usual; the first-index
  backfill is not enqueued (it could only produce a code index); and nothing is
  deleted — code deletions in a diff or batch are ignored, and the completion
  sweep and the local-mode orphan prune leave `{ws}:code` alone. **No
  lexical-only code index is kept**: lexical search reads the same chunk rows,
  so keeping paths searchable would mean storing code chunks; agents get file
  paths from the checkout. Purge stays explicit (`purgeKnowledge`).
  `PATCH /api/workspaces/[id]` sets it (workspace-admin, boolean only);
  turning it back on queues a repo-link full ingest. Re-embedding on change of
  embedding provider is out of scope.
- **`data_class` is independent of the switch.** A `sensitive` workspace with
  ingest on ingests its repo exactly as a `standard` one does; the switch
  module never reads `data_class`.
- **Nothing schedules a periodic full ingest.** The fallback cron only runs
  jobs that already exist; no `cron-manifest.json` job, no `vercel.json` cron,
  and no producer of `trigger: 'scheduled'` enqueues one. Freshness
  is therefore a side effect of merged PRs: `computeFreshness` marks a workspace
  `stale` after `DEFAULT_STALE_AFTER_DAYS = 14` days without a `done` job, and
  nothing in the system acts on that verdict.

## Acceptance criteria

- AC-1: GIVEN two executors that both offer `owner/repo` WHEN both call
  `POST /api/knowledge/ingest-jobs/claim` for the same queued full job THEN
  exactly one response carries that job and the other either carries a different
  candidate or `{ job: null }`.
- AC-2: GIVEN a queued full job already exists for `(workspace, repo)` WHEN
  `POST /api/knowledge/ingest-jobs` is called for that pair THEN the response is
  `{ job: null, reason: 'already_queued' }` and no second row is inserted.
- AC-3: GIVEN a workspace with no linked `github_repos` row WHEN
  `POST /api/knowledge/ingest-jobs` is called THEN it returns HTTP 422 with
  `reason: 'no_github_repo'` and enqueues nothing.
- AC-4 (failure path): GIVEN a `trigger`-level API key WHEN it calls either
  `POST /api/knowledge/ingest-jobs` or `.../claim` THEN both return HTTP 403.
- AC-5 (failure path): GIVEN a job in status `done` WHEN a client posts to
  `.../{id}/files`, `.../{id}/graph`, or `.../{id}/complete` THEN each returns
  HTTP 409 naming the actual status, and no chunk, edge, or job-row write occurs.
- AC-6 (failure path): GIVEN an account without access to the job's workspace
  WHEN it posts to `.../{id}/files` THEN the response is HTTP 403 and no chunks
  are written.
- AC-7 (failure path): GIVEN a batch of 65 files WHEN posted to `.../{id}/files`
  THEN the response is HTTP 413 and no file in the batch is ingested.
- AC-8: GIVEN a file whose `fileHash` matches a current chunk for the same
  `(namespace, source_path)` WHEN the batch is posted THEN `skippedUnchanged`
  increments, no re-embed occurs, and the existing rows' `updated_at` is bumped
  so a later sweep does not prune them.
- AC-9: GIVEN a `full` job with a recorded `startedAt` WHEN it completes with
  `status: 'done'` and `sweep: true` THEN chunks in `{ws}:code` / `{ws}:docs`
  with a non-null `source_path` and `updated_at < startedAt` are deleted and the
  count is returned as `prunedChunks`.
- AC-10 (failure path): GIVEN the same job WHEN it completes with
  `status: 'error'` and `sweep: true` THEN zero chunks are deleted.
- AC-11: GIVEN a job whose `startedAt` is null WHEN it completes with
  `sweep: true` THEN zero chunks are deleted (an unknown claim time cannot bound
  a time-based prune).
- AC-12: GIVEN a merged PR touching more than `MAX_DIFF_FILES` files WHEN the
  diff job runs THEN it completes `done` with `stats.escalated = true` and a
  `full` job is enqueued for the same workspace and repo.
- AC-13: GIVEN a workspace whose `{ws}:code` namespace does not exist WHEN its
  first diff job completes THEN a `full` job with `trigger: 'backfill'` is
  enqueued.
- AC-14 (failure path): GIVEN the GitHub API rejects the changed-files listing
  WHEN the diff job runs THEN the job row ends `status='error'` with the message
  recorded, and `runDiffIngestJob` returns rather than throwing.
- AC-15: GIVEN a claimed job for a repo the runner has no checkout of WHEN the
  poller processes it THEN it calls `/complete` with `status: 'error'` and the
  job does not remain `running`.
- AC-20: GIVEN a claimed job whose checkout cannot fetch `origin` WHEN the
  poller processes it THEN it releases the job with the fetch error, the job is
  `queued` again with `stats.checkoutReport`, and the repo is not offered on
  the next poll.
- AC-21: GIVEN a full job queued past `QUEUED_FULL_STALL_MS` WHEN the
  fallback cron ticks THEN it ingests the repo at the job's sha from the GitHub
  API and, across as many ticks as it takes, completes `done` having sent every
  ingestible file exactly once.
- AC-22 (failure path): GIVEN a batch push that times out WHEN the runner
  retries THEN it halves the batch and every file still lands; a single file
  that still fails fails the job.
- AC-23 (failure path): GIVEN texts whose total exceeds the embeddings
  request token cap WHEN embedded THEN they go out as several requests and come
  back in input order.
- AC-16: GIVEN a graph payload whose entities name a different `workspaceId`
  than the job WHEN posted to `.../{id}/graph` THEN every entity, edge, and
  alias is written under the **job's** `workspaceId`.
- AC-17 (failure path): GIVEN a graph payload of more than
  `MAX_GRAPH_ELEMENTS` (200 000) total elements WHEN posted THEN the response is
  HTTP 413 and no entity is written.
- AC-18 (failure path): GIVEN `BUILDD_API_KEY` is unset WHEN
  `bun run knowledge:ingest` runs THEN it exits non-zero without claiming a job.
- AC-19: GIVEN `.github/workflows/knowledge-eval.yml` WHEN read THEN it has
  no `workflow_run` trigger: the retrieval eval runs only on pull requests that
  touch the retrieval paths and on manual dispatch. A post-ingest trigger, if one
  comes back, needs a signal from the ingest completion route, not a workflow
  name.

- AC-24: GIVEN a workspace created with `knowledgeIngest: false` and a repo
  WHEN `POST /api/workspaces` returns THEN the row stores `false` and no
  `knowledge_ingest_jobs` row exists for it.
- AC-25 (failure path): GIVEN a workspace with ingest off WHEN
  `POST /api/knowledge/ingest-jobs` is called for it THEN it answers HTTP 409
  `{ error: 'ingest_disabled' }` and inserts nothing.
- AC-26: GIVEN a repo bound to two workspaces, one with ingest off, WHEN a PR
  merges or a docs push lands THEN only the other workspace gets a job, and no
  embedder is constructed for the disabled one.
- AC-27: GIVEN a queued job whose workspace was switched off after enqueue WHEN
  the claim route, the fallback cron or `runDiffIngestJob` reaches it THEN the
  job is closed `error` / `ingest_disabled` / `stats.skipped`, never run; and a
  running job's next `.../{id}/files` batch gets 409 `ingest_disabled` before
  any embedding.
- AC-28: GIVEN ingest is switched off WHEN the PATCH returns THEN no chunk is
  deleted; GIVEN `purgeKnowledge: true` THEN the workspace's `code`, `docs` and
  `pr` chunks are deleted and their count returned.
- AC-29: GIVEN `data_class = 'sensitive'` and ingest on WHEN a diff job runs
  THEN it ingests and embeds exactly as before.

- AC-30: GIVEN a workspace with `knowledge_code_ingest = false` WHEN a diff job
  runs for a PR touching a code file and a docs file THEN the code file is not
  fetched from GitHub, no `{ws}:code` chunk is upserted or deleted, the docs
  file is ingested, and no backfill job is enqueued.
- AC-31: GIVEN the same workspace WHEN a runner claims its full job THEN the
  job carries `codeIngest: false`, the runner reads and pushes no code file
  (and runs no SCIP), and a batch that still contains code is skipped for code
  at `/files`.
- AC-32: GIVEN the same workspace WHEN a full job completes with `sweep: true`
  THEN `{ws}:code` is not part of the prune.
- AC-33: GIVEN `POST /api/workspaces` without `knowledgeCodeIngest` THEN the
  row is stored with `knowledge_code_ingest = false`; GIVEN `PATCH
  /api/workspaces/[id]` with a boolean `knowledgeCodeIngest` THEN it is stored
  and nothing is purged (off), or a full ingest is queued (back on).
- AC-34 (failure path): GIVEN a non-boolean `knowledgeCodeIngest` WHEN sent to
  either route THEN it is refused with 400 and nothing is written.

## Code surface

- Enqueue + list: `apps/web/src/app/api/knowledge/ingest-jobs/route.ts` — level
  gate (`:31`), `enqueueFullIngestJob` call (`:76`), `already_queued` (`:82`),
  `no_github_repo` 422 (`:68`); admin-only `GET` (`:108`).
- Claim: `apps/web/src/app/api/knowledge/ingest-jobs/claim/route.ts` —
  `MAX_OFFERED_REPOS` / `MAX_CANDIDATES` (`:18`), candidate query filtered to
  `status='queued' AND scope='full'` (`:46`), atomic claim + race fallthrough
  (`:57`).
- File batches: `apps/web/src/app/api/knowledge/ingest-jobs/[id]/files/route.ts`
  — server caps (`:23`), 409 status gate (`:86`), `deletions` (`:98`), hash-skip
  + `updated_at` touch (`:125`), per-corpus `ingestFiles` (`:153`).
- Graph: `apps/web/src/app/api/knowledge/ingest-jobs/[id]/graph/route.ts` —
  `MAX_GRAPH_ELEMENTS` (`:24`), workspace forced from the job (`:93`),
  skip-unresolvable edges (`:136`).
- Completion + sweep:
  `apps/web/src/app/api/knowledge/ingest-jobs/[id]/complete/route.ts` — atomic
  transition, `released` requeue; the sweep predicate and the shared batch
  ingest live in `apps/web/src/lib/knowledge-ingest-batch.ts`
  (`sweepUnrefreshedFileChunks`, `ingestFileBatch`).
- Serverless fallback: `apps/web/src/lib/knowledge-full-ingest-fallback.ts`
  (`runFullIngestFallbackTick`, `fallbackClaimGuard`), triggered by
  `apps/web/src/app/api/cron/knowledge-ingest-fallback/route.ts`.
- Stalled-job report: `apps/web/src/lib/knowledge-ingest-stalls.ts`, read by
  `apps/web/src/app/api/health/failures/route.ts`.
- Embedding request planning: `packages/core/knowledge-store/voyage-embedder.ts`
  (`planEmbedRequests`).
- Server-side job logic: `apps/web/src/lib/knowledge-ingest.ts` —
  `enqueueFullIngestJob` (`:56`), `enqueueMergedPrIngestJobs` (`:116`),
  `runDiffIngestJob` (`:154`), `executeDiffJob` (`:195`), `escalateToFullJob`
  (`:402`), `MAX_DIFF_FILES` / `MAX_DIFF_TOTAL_BYTES` (`:26`).
- Ingest switch: `apps/web/src/lib/knowledge-ingest-switch.ts` —
  `isKnowledgeIngestEnabled`, `knowledgeIngestDisabledAmong`,
  `closeIngestJobAsSkipped`, `purgeWorkspaceRepoKnowledge`,
  `getIngestSwitchHealth`, `INGEST_SKIP_LOG_KEY`. Column:
  `workspaces.knowledge_ingest` in `packages/core/db/schema.ts`. Writers:
  `apps/web/src/app/api/workspaces/route.ts` (POST) and
  `apps/web/src/app/api/workspaces/[id]/route.ts` (PATCH, with
  `purgeKnowledge`); MCP `manage_workspaces` create / update pass both fields
  through to those routes. UI: workspace settings › Repository
  (`KnowledgeIngestSection`), the new-workspace form, and the off state in
  `KnowledgeHealthSection`.
- Access model: `apps/web/src/lib/knowledge-ingest-access.ts` —
  `getIngestAccessibleWorkspaceIds` (`:12`).
- Client executor: `packages/core/knowledge-store/full-ingest.ts` —
  `planFileBatches` (`:86`), `runFullIngestJob` (`:180`), `sweep: true` on the
  HTTP path (`:234`), `createGitRepoReader` (`:275`), `createHttpIngestApi`
  (`:308`).
- Runner poller: `apps/runner/src/knowledge-ingest.ts` —
  `KnowledgeIngestPoller` (`:46`), local-mode executor (`:127`), local-vs-HTTP
  mode selection and `KNOWLEDGE_INGEST_JOBS` (`:232`).
- CI entrypoint: `scripts/knowledge-ingest-ci.ts` — credential guard (`:41`),
  claim loop (`:68`); wired as `knowledge:ingest` in `package.json`.
- Shared chunk writer: `packages/core/knowledge-store/ingest.ts` —
  `ingestFiles` (`:158`), `touchBySource` of skipped paths (`:200`),
  `pruneOrphans` (`:220`).
- Shared filter: `packages/core/knowledge-store/ingest-filter.ts` —
  `shouldIngestFile` (`:67`), `MAX_INGEST_FILE_BYTES` (`:28`).
- Data model: `packages/core/db/schema.ts` — `knowledgeIngestJobs` (`:1674`),
  `knowledge_ingest_jobs_ws_sha_scope_idx` (`:1696`),
  `knowledge_ingest_jobs_active_full_idx` (`:1701`).
- Webhook trigger: `apps/web/src/app/api/github/webhook/route.ts` — enqueue +
  `after()` kick (`:602`).
- Observability: `packages/core/knowledge-store/health.ts` —
  `computeFreshness` (`:101`), `DEFAULT_STALE_AFTER_DAYS` (`:40`); surfaced by
  `apps/web/src/app/api/workspaces/[id]/knowledge-health/route.ts`.
- Legacy direct-DB script: `packages/core/scripts/ingest-knowledge.ts` —
  `DATABASE_URL` soft-skip (`:170`).

## Other indexers (audit)

The switches gate repo ingest only: the `code`, `docs` and `pr`-diff content
that flows through `knowledge_ingest_jobs`. These indexers embed into the
knowledge store too, are **not** gated by it, and keep running for a workspace
with the switch off:

| Indexer | Writes | Embeds | Gate today |
|---|---|---|---|
| `mirrorWorkProduct` (`packages/core/mcp-tools.ts`), from task completion, `create_pr`, artifacts, plans, sessions | `{ws}:task`, `{ws}:pr` (a PR card, not the diff), `{ws}:artifact`, `{ws}:plan`, `{ws}:session` | summary cards written by agents and the server | none (best-effort) |
| `mirrorWorkProduct` for initiatives | `{team}:initiative` | initiative cards | none |
| memory writes (`packages/core/memory-write.ts`, `learn`) | `{team}:memory` | memory title and content | none |
| Living Specs (`apps/web/src/lib/specs/knowledge.ts`) | `{ws}:spec` | approved and draft spec text | none |
| evidence indexer (`apps/web/src/lib/evidence-indexer.ts`) | `{ws}:evidence` | stored evidence object text | `data_class = 'sensitive'` skips and removes |
| runner local full ingest (`apps/runner/src/knowledge-ingest.ts`, local mode) | `{ws}:code`, `{ws}:docs`, `{ws}:spec` | repo files | the switch, at claim only (see gap 12) |

`purgeKnowledge` deletes the whole `{ws}:pr` namespace, so it removes the
`create_pr` PR cards along with the PR diff chunks.

## Out of scope

- **Everything `knowledge-store-retrieval` owns**: chunk shape, `(namespace,
  source_id)` keying, `contentHash`, chunking strategy, embedder choice, RRF /
  BM25 / rerank query behaviour, `query_knowledge`, `spec_compare`, and memory
  mirroring. This spec stops at "the chunk was written under a job".
- The entity/edge graph's own semantics (entity kinds, rule vocabulary, alias
  resolution, `pending_entity_refs` healing). This spec covers only that
  `/graph` writes are additive, workspace-forced, and non-fatal.
- Retrieval-quality regression gating (`.github/workflows/knowledge-eval.yml`,
  `packages/core/eval/retrieval-baseline.json`) except for the dead
  `workflow_run` trigger AC-19 records as removed.
- Consolidation, digests, and card generation over already-ingested chunks
  (`consolidation.ts`, `cards.ts`) — downstream of ingest.
- The `memory`, `task`, `plan`, `session`, and `artifact` corpora, which do not
  flow through `knowledge_ingest_jobs`.

## Verification gaps

Unguarded claims and known defects. Nothing below is asserted as holding.

1. **Fixed: the dead `Retrieval Eval` post-ingest trigger.** The
   `workflow_run` trigger on "Knowledge Ingest" is gone from
   `.github/workflows/knowledge-eval.yml`; its header says why. AC-19 now
   records that. Post-ingest retrieval regressions are still unmeasured.
2. **Fixed: `docs/knowledge-store.md` described a deleted workflow.** It now
   says `knowledge-ingest.yml` was deleted and that nothing replaced the weekly
   schedule. Full ingest is event-driven only (repo link, first-index backfill,
   diff escalation, manual `POST`). No code path emits `trigger: 'scheduled'`,
   though the enqueue route still accepts it.
3. **Fixed: a claimed job had no lease and no expiry.** Jobs now carry
   `leaseOwner`, `leaseExpiresAt`, `heartbeatAt` and `attempts`.
   `reclaimStaleIngestJobs` in `apps/web/src/lib/knowledge-ingest-lease.ts`
   requeues a job whose lease lapsed and parks it in `error` after
   `MAX_INGEST_ATTEMPTS`. It runs inline on the runner claim poll, the manual
   enqueue route and the webhook enqueue path, not from a cron. Guarded by
   `apps/web/src/lib/knowledge-ingest-lease.test.ts`.
4. **Fixed: a lost `diff` job was never retried.** `QUEUED_DIFF_STALL_MS`
   marks a queued diff job as lost, and `recoverBlockedDiffJob` frees the
   `(workspace, sha, scope)` slot so a redelivery can run it again. Without a
   redelivery the parked row no longer waits forever: the park-time full
   recovery insert silently yields to a full job already holding the repo's
   slot, so `sweepParkedLostDiffs` (same reclaim pass) re-enqueues a full job
   at HEAD after `PARKED_RECOVERY_WAIT_MS`, deduped against a queued/running
   full job (or one done since), capped at `MAX_PARKED_RECOVERY_ATTEMPTS`.
   Knowledge health marks the row `recovery: 'pending'` until then
   (`packages/core/knowledge-store/ingest-recovery.ts`). Guarded by
   `apps/web/src/lib/knowledge-ingest-lease.test.ts`.
5. **Open: the legacy direct-DB script soft-skips a broken credential and exits 0.**
   `packages/core/scripts/ingest-knowledge.ts` prints a warning and
   `process.exit(0)` when `DATABASE_URL` is unset *or* unparseable. That is how a
   malformed repo `DATABASE_URL` secret produced green ingest runs that ingested
   nothing. The modern path is safer by construction — `knowledge:ingest` needs
   no `DATABASE_URL` and hard-fails on a missing `BUILDD_API_KEY` — but the
   script is still present and callable, and the runner's mode selection
   (`createKnowledgeIngestPoller` in `apps/runner/src/knowledge-ingest.ts`) picks local mode on the mere
   *presence* of `DATABASE_URL` + `VOYAGE_API_KEY` without validating either, so
   a malformed value there turns every local-mode job into an `error`
   completion. No test covers either behaviour.
6. **Open: per-job writes are not bound to the job's claimer.** The invariant is that
   a file push, a graph push, or a completion for a job MUST come from the
   executor that claimed it, and any other caller MUST be rejected. The job row
   now records `leaseOwner` at claim, but the per-job write routes do not check
   the caller against it. No test asserts it. Specifics are tracked privately until the
   guard lands.
7. **Open: claim has a head-of-line window.** The candidate query takes the 50 oldest
   queued full jobs globally (`MAX_CANDIDATES`) and filters by offered repo *in
   application code*. A backlog of 50+ queued full jobs for repos a caller does
   not hold starves that caller indefinitely, with no error emitted — the same
   shape as the task-claim starvation fixed in v0.157.0. Offered repos beyond
   `MAX_OFFERED_REPOS` (200) are silently truncated. No test covers either.
8. **Open: the two full-ingest modes cover different corpora.** The HTTP path
   (`/files`) classifies into `code`/`docs` only; the runner's local path also
   writes the `spec` corpus and prunes it against the *docs* seen-set
   (`createLocalExecuteJob` in `apps/runner/src/knowledge-ingest.ts`). A workspace whose full jobs run
   over HTTP therefore never refreshes `{ws}:spec`, which `spec_compare` reads.
   No test asserts parity between the modes.
9. **Open: `deletions` on `/files` has no in-repo producer.** The route accepts and
   tests a `deletions` array, but `createHttpIngestApi.pushFiles` sends only
   `{ files }`; the HTTP path relies on the completion sweep instead. Live but
   unexercised surface.
10. **Open: the completion sweep's documented collateral damage is unguarded.** It
    deletes *every* file-derived chunk in `{ws}:code` / `{ws}:docs` older than
    the run — including chunks ingested from a different source tree into the
    same namespace. Documented in `docs/knowledge-store.md`; no test or
    server-side guard distinguishes them.
11. **Open: freshness is observed, never acted on.** `computeFreshness` returns
    `stale` after 14 days without a `done` job, and the verdict is rendered by
    the knowledge-health route. Nothing enqueues a job in response, so a repo
    with no merges simply decays. `packages/core/__tests__/knowledge-health.test.ts`
    pins the verdict function, not any remediation.

12. **Open: a runner already running a local-mode full job does not see the
    switch go off.** Local mode writes chunks straight to the database and
    never calls `/files`, so the switch stops it only at claim. A job claimed
    before the switch went off runs to completion. HTTP mode and the fallback
    are stopped at their next batch. No guard on `/complete` either.

## Renumbered

The ids AC-15a, AC-15b, AC-15c and AC-15d did not parse as criteria. They are
now AC-20, AC-21, AC-22 and AC-23. AC-19 keeps its id and now records the trigger's
removal instead of the defect.
