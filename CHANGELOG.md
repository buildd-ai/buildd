# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- Activity: the stage strip is compact on phone (#6338)
- Home: the Agents panel collapses to one line when no runner is online (#6339)
- Mobile: team name stays readable in the phone top bar at 320px (#6327)
- Health: overview leads with one status line and drops the restating headline and captions (#6326)
- Mobile: team switcher truncates instead of touching the + New button at 320px (#6312)
- Kernel: the kernel-floor alert names the steps that failed (#6310)

## [0.416.0] - 2026-12-15

### Added

- OAuth: authorization responses carry the RFC 9207 `iss` parameter (#6297)
- Claim: a seat runner's tier resolves with subscription billing (#6293)

### Fixed

- Reviews: a closed PR's pending review status settles instead of reading "Review in progress"; reviewers filed outside the delivery are cancelled when a kernel-owned PR closes (#6294)

## [0.414.1] - 2026-12-03

### Fixed

- Missions: phone filter row and 320pt header spacing (#6246)

## [0.413.0] - 2026-11-26

### Added

- Connectors: see and decide unvetted tool refusals from Home and Settings (#6222)

### Fixed

- ACP: follow a run through a runner update instead of asking for a reply (#6223)
- Queue: read the delegation claim gate live; a person's grant, not a runner slot (#6221)
- Capabilities: say Axiom monitors are owner-managed, and that a write to a read-only provider is impossible (#6219)

## [0.408.0] - 2026-11-23

### Added

- ACP: a no-match T3 thread links to a connect-repo page that picks this runner (#6169)
- ACP: say where changes land when the client's folder is not on the runner (#6166)
- ACP: drop T3's delegation role line and read a leading `buildd:` directive line (#6165)
- ACP: name the role and model in a thread's first message (#6163)

### Fixed

- ACP: drop T3's relay note on a linked-environment child thread (#6167)
- Tasks: a short missionId resolves or is refused with a 4xx instead of a 500 (#6164)
- Runner: log heartbeat failures and restart a runner whose heartbeat dies (#6162)
- ACP: a question re-sent while its form answer is posting opens no second form (#6160)

## [0.402.2] - 2026-11-19

### Fixed

- Lanes: a failed or cancelled lane holder's quiet open PR is released (#6116)
- Responder: the claim probe retries once on a stale keep-alive socket (#6115)

## [0.398.0] - 2026-11-13

### Added

- Knowledge: bulk ingest script for large repos with local embedding (#6080)
- Knowledge: per-workspace knowledge ingest off switch (#6078)
- Knowledge store: `@buildd/knowledge-store` is published from the monorepo (#6079)
- Knowledge store: pluggable OpenAI-compatible embedder with model isolation (#6077)

### Fixed

- Notify: the credential-expired alert names the backend and runner and points at where the login lives (#6076)
- Provisioning failures are never reported as model credential-expired errors (#6075)

## [0.392.0] - 2026-11-05

### Added

- Webhook: a person's PR comment is delivered to the PR's live worker (#5917)

### Fixed

- Activity: quiet Now is one compact line, with no duplicate History link or stacked rule (#5926)
- Mobile: Missions and Agents put their create action in the top bar (#5927)
- Specs: a build task inherits the spec its dependency drafted and builds ahead without asking (#5921)

## [0.391.0] - 2026-11-02

### Added

- Missions: a completed mission leads with what it produced (#5914)
- Specs: tappable reveal for unexplained spec changes, with progress in the approval bar (#5913)
- Runners: pusher presence auth, webhook and online-now fold; runners join the account presence channel and beat on change (#5902, #5905)

### Fixed

- Models: Haiku 5.5 is served on supporting runners and model fallbacks are tracked as Sentinel incidents (#5912)
- Review: a follow-up for a PR merged over open findings cannot approve without verifying them (#5906)
- Realtime: `worker:progress` is published on dashboard-only activity channels (#5903)
- Dispatch: the row is re-read after a lost custody claim so a live wake is not closed as skipped (#5896)

## [0.389.0] - 2026-10-29

### Added

- Runners: opt-in for a runner key to claim from every workspace its creator can reach (#5871)
- Explain: attempt-lineage PRs are superseded automatically and stale closed PRs age out (#5778)

### Changed

- UI: status and content-measure tokens replace hard-coded values (#5874)
- Database: `credential_leases` and `accounts.oauth_token` are dropped (#5859)

### Fixed

- Landing: approval survives a same-diff rebase, stale lane waits are dropped, and untracked bot PRs are explained (#5884)
- Workflow: a landing's status effect no longer parks its merge on its own status (#5883)
- MCP: `explain`, `get_task` and `list_runners` work from an account-level connection (#5872)
- Tasks: hold actions live in the menu, Fixing shows on the task page, and Failed never carries a retry time (#5877)
- Navigation: one decision card on the task page, mission-owned task links go through `missionTaskHref` (#5879, #5875)
- Mission board: only build deliverables are board cells, and task context is forwarded (#5876, #5817)
- Mission: merged fold, delivered line and Re-check copy match the Navigation spec (#5878)
- Runner: mission criterion checks install dependencies first, and a missing database is never a fail (#5869)
- Home: the Get started next-step label wraps below 360px (#5880)

## [0.382.0] - 2026-10-26

### Added

- OAuth: MCP connections can cover all current and future workspaces of a chosen team (#5737)
- Escalation: one owner action files a landing task and grants one re-review on push (#5726)
- Runner: Queue rows read Running, Queued or Blocked, with the claim's words, and render the provider hold sentence for runner-seat walls (#5705, #5706)
- Claim: a broad claim names the tasks it turned away (#5641)
- Runner: Windows runner through WSL2 with one guided setup (#5652)
- Designs in buildd: component screens and per-screen reads (#5701)

### Changed

- Models: the subscription-login UI is removed; Health counts recent runners only (#5731)

### Fixed

- Budgets: only real API spend counts toward the dollar budget (#5729)
- Runner: Windows dependency handover treats a changed directory as replaced (#5733)
- Runner: claim polls pause while every provider the runner can start is held (#5709, #5708)
- Runner: a WSL runner reports a distinct hostname, so pins no longer collide (#5704)
- Runner: a fix attempt's diff is measured from its start, not its pushed PR branch (#5664)
- Routing: a mid-run re-tier says the live run keeps its tier; diagnosis titles get an Opus floor (#5678)
- Claim: a runner pin matches the name `list_runners` shows, and `create_task` refuses a pin nothing answers to (#5654)
- Release: a candidate is cut only from a green dev commit and amended when its fix landed as a direct commit; one candidate fix task per head; a red candidate's fix task must ship a PR (#5673, #5686, #5653)
- Release: workers cannot dispatch the Release workflow, and an amend says who dispatched it (#5684)
- Conflict: no conflict or refresh attempt is dispatched for a frozen release candidate (#5670)
- Landing: an approved PR queued in the landing lane reads as queued; a head that will not land soon neither holds nor takes the lane; a refresh waits at most 15 minutes (#5680, #5690, #5715)
- Landing: a migration PR whose snapshot chain forks from the base's folders is refused (#5661)
- Migrations: a trunk migration is inherited on a PR into a stale mission branch; a clean refresh that forks the chain files a regenerate task; new triggers and functions classify EXPAND (#5656, #5659, #5665)
- CI: a red CI inherited from the base gets a refresh, not CI-fix builders; known flakes are re-run instead of spending a fix attempt; failing DB-architecture tests are not read as a lost connection (#5674, #5669, #5679)
- Kernel: review approval is success only once CI is green at the head; superseded rounds spend no review budget; an owner loop stands down while its delivery is escalated; a failed CI fix on an unmoved head escalates (#5657, #5668, #5666, #5677)
- Missions: fewer writers on a mission branch; coordinate-only organizer prompt; the criteria decision card names its task and requirements; no repeated criterion checks for inconclusive missions (#5672, #5685, #5719, #5716, #5663)
- `get_pr` and `explain` read the PR owner's delivery, attempts and evidence (#5689, #5671)
- PR activity: rows keep the real start when folded, number rounds from the delivery, and mark a queued fix as superseded once a later push lands (#5660, #5681)
- Visual review: walks every screen with one-tap rows and an honest out-of-date state (#5718, #5724)
- Copy: the Home red-check card and parked session-end card read as facts (#5722)
- Sentinel: a provider session or weekly limit counts as budget exhaustion and never files a fix task

## [0.376.0] - 2026-10-22

### Fixed

- Task PRs no longer inherit foreign commits, and tasks no longer stall silently on owner questions (#5409)
- Web build: Turbopack's Rayon pool is capped at 2 threads (#5415)
- Tasks: a superseded PR reads "Merged in #N" everywhere, and unjudged criteria read "Not verified" (#5414)
- Health: the actual runner setup blocker is shown without a wall of text (#5413)
- Missions: the Flow and History tabs load when switched to from Overview (#5412)
- Runner: `~/.claude.json` project keys are written in Claude Code's Windows form (#5397)
- Runner: three Windows-only gaps closed (index.lock, memory excludes, Git Bash paths) (#5406)
- Review: a settled legacy review is adopted when the kernel opens a delivery (#5407)

## [0.353.0] - 2026-10-16

### Added

- `get_pr`, the task page, the mission page and Home read review and merge state from the delivery record, so `get_pr` no longer reports "Reviews: none" while review rounds exist; `explain` flags a worker row that disagrees with its delivery (#4857)

## [0.327.1] - 2026-10-12

### Fixed

- Task page: the phone header fits the first screen, and Code review opens only when there is substance to show (#4590)
- PR review: a fallback lookup covers the race when concurrent reviewer tasks are created (#4585)

## [0.293.0] - 2026-10-08

### Added

- `update_pr` with `draft: false` marks a draft PR ready for review
- `record_pr_supersession` can act on PRs a task names (#3754)
- Coordination: path overlap no longer mints `dependsOn`; Jev HOLD/START decides prefix-only overlap

### Fixed

- A task with other open PRs stays in progress when one of them merges (#3952)
- Role-env-gapped tasks no longer fill the claim candidate window (#3708)

## [0.276.1] - 2026-10-05

### Added

- Standalone model policy: apps can ask which model to use by surface (chat or coding) and tier, with no buildd account and a safe fallback when the policy service is down (#3605)

### Fixed

- Approved, green PRs converge instead of stalling on a moving base or a stale reviewer verdict; landing re-drives them or requests a fresh review and reports its next step (#3606)
- `request_pr_review` accepts a task token when the task itself names the PR (#3607)
- `create_pr` accepts the branch an interactive session actually pushed (#3603)
- Interactive MCP sessions bypass account budget exhaustion checks at claim, since they bring their own credentials (#3599)
- Warm snapshots refresh a size-skipped pnpm store when the snapshot cap is raised, instead of waiting 24 hours (#3600)
- Insights: failed and abandoned work gets its own labelled strip and scale under the flow chart (#3601)

## [0.260.0] - 2026-10-01

### Added

- PR landing function with shadow rollout; every merge door now routes through it, with a backstop sweeper that re-drives approved green PRs and a signed one-tap fix flow that pages once per blocked PR (#3287, #3289, #3292)
- Time-to-land measurement with a stuck-PR count (#3294)
- Merge gating by serialized change-intent surfaces, serialized per base branch
- Path claims: confirmed edit claims are enforced and checkpoint changes are swept; acquisition is serialized with selective narrowing
- Orchestration decision ledger (versioned decisions and labelled outcomes), shadow evaluation of hold-versus-start at claim, creation-manifest prediction, and evidence-gated promotion
- Scoped API tokens and per-task tokens for cloud containers
- Missions: completed mission pages lead with a "What shipped" header, authored and stored on completion (#3286)
- MCP: `list_tasks` `missionId` filter, strict params, and a `get_task` scheduling view (#3284)
- Role routing text and an opt-in role shadow (#3271)
- Visual QA against Vercel preview deployments, auto-discovered per commit (#3274)
- Compact failure/evidence record persisted for every ended task (#3218)

### Changed

- Update `@anthropic-ai/sdk` to ^0.131.0 (#3313)

### Fixed

- Behind PRs are no longer stranded when deferred branch refreshes are re-driven in default mode (#3314)
- A PR's fix attempt is no longer deferred behind PRs stacked on it (#3309)
- Semantic refresh holds are keyed to a head so a pushed fix clears them; clean PR refreshes are classified and verified semantic conflicts escalate
- Merge-order intents record the new base when a PR is retargeted (#3302)
- Reviewer verdict spelling is normalized and malformed verdicts are rejected for interactive reviewers (#3300)
- Reviewer verdict and confidence declared in prose are honored (#3267)
- A red push from a completed fix attempt is retried by CI retry (#3266)
- Complete task descriptions are exposed through MCP (#3243)
- Interactive MCP workers are no longer treated as silent-start; `complete_task` reports server overrides (#3283)
- Admin gates require an explicit capability, and restricted tokens stay within their workspaces
- Runner keys can no longer reach team credentials; the cloud-runner container receives a per-task token, never the runner key
- Call-time public address validation for gateway inference (#3260)
- A UI mission cannot close as shipped without a surface audit or waiver (#3263)
- Task eyebrow shows role, runner, or what shipped, never "unassigned"
- Home: provider onboarding card stays compact when actionable work exists (#3254); draft PRs with CI failures are excluded from the action queue
- No-prod-data check treats zero-padded migration indices as identifiers, and the pre-commit hook diffs against the nearest PR base (#3315, #3303)

## [0.244.0] - 2026-09-28

### Added

- AI Kit 0.3.0 — output cap, typed provider errors, menu sheet fix, `/surfaces` rank slot (#3040)
- Visual review cell-matrix review model, scoped loader, review table and integrity fixes (#3036)

### Fixed

- Chat plans and chat pool draws now serve only tool-capable models (#3043)

## [0.191.0] - 2026-08-31

### Changed

- Memory is now a built-in buildd feature; standalone memory.buildd.dev service decommissioned (#1976)

### Fixed

- Canonicalize `memories.project` to lowercase `owner/repo`; per-project memory scoping now matches regardless of which URL shape was stored (#1977)

## [0.186.2] - 2026-08-29

Version-only release covering the v0.186.1 hotfix, whose own tag job failed:
`Hotfix v0.186.1` and `Release v0.186.1` were cut a minute apart and both
claimed the same patch version, so `release-tag.yml` could not create a second
v0.186.1 tag. The hotfix code shipped to production untagged; this tags it.

### Fixed

- Move `deriveStage` off the client so Home renders in production (#1914)

## [0.180.0] - 2026-08-27

### Changed

- Reframe `create_task` pending status as queued with `get_task` hint

### Added

- Initiative verdict derivation — motion ladder + confidence for surface IA (#1707)
- Concurrency cap UX — queue messaging, one-time cap override, raise-limit stepper, MCP exposure (#1675)
- Execution attempt nesting — CI retries and reviewer runs nest under parent task in Activity and mission progress (#1674)
- Subagent span persistence at worker completion; expose backgroundAgentMs for mission agent-time (#1656)
- Serialize concurrent agents to prevent PR collisions in orchestrator
- Agent-facing task observability — `get_task` action + OAuth artifact reads via MCP
- Connect Claude card with copy-paste connector setup in settings
- claude.ai connector via workspace-scoped MCP OAuth
- Make routines discoverable via trigger/worker tokens in MCP
- `get_skill` action to read full skill body by slug via MCP

### Fixed

- MobilePageHeader right-side cluster overflows at 320pt (#1821)
- Suppress redundant in-page h1 title on Missions, Activity, Health, and Team (#1820)
- Budget Forecast honesty — confidence label and learning rows (#1822)
- TeamGrid header scaling at 320pt viewport (#1819)
- Initiative thrash count: pass task mode to deriveTaskType correctly (#1709)
- Spawned builder tasks count as deliverables, not attempts (#1706)
- Runner writes .credentials.json in the shape Claude Code expects (#1682)
- Budget reset-time parser honours timezone and stops rollover overshoot (#1681)
- Task page crash on label-stripped milestones (#1680)
- Activity feed NULLS-FIRST ordering + archived missions filling limit (re-fix)
- Auto-link githubRepoId when updating workspace repoUrl via API
- Scoped claim circuit breaker prevents Pusher-driven burn loop
- Use task terminology on task creation page
- Remove task CTA from no-agents state on home page
- Add New Mission CTA to home page, simplify no-agents text
- Restore "Create a task" CTA on home page
- Simplify "no agents running" message on home page

### CI

- Visual QA PR runs label-gated behind 'visual-qa' label
- Dump runner/server logs on E2E failure for diagnosis

### Docs

- Add Missions section to CLAUDE.md
## [0.168.0] - 2026-08-16

### Added

- Activity grouping model — StageChip, GroupSection, DependencyRail, MissionProgressBar components (#1699)

### Changed

- Initiative effort loader consolidated into single shared path (#1701)

### Fixed

- NOT_EVALUATED verdict for description criteria; fix all_prs_merged default (#1705)
- Reopen completed mission when open work is added (latch fix) (#1704)
- Connector token aud validated against declared resource identifier (#1703)
- computeMissionProgress no longer collapses execution-mode tasks (#1702)
- Attempt tasks excluded from team role stats and health usage counts (#1695)

### Docs

- Surface IA spec — Home, Missions, Initiatives (#1700)
## [0.167.0] - 2026-08-15

### Added

- Auto-dispatch conflict-resolution task when PR has merge conflicts (#1689)
- Dark-check detection — alert when required CI check consistently skips and bypasses merge gates (#1688)
- Near-duplicate open task surface in MCP create_task response (#1692)
- Task type badge glyph replacing title-prefix convention (#1684)
- MCP warning when update_task material edit lands on active worker (#1686)

### Changed

- Activity IA controls consolidated — single chip row with initiative scope, Group dropdown removed (#1685)

### Fixed

- MCP validates UUID format on taskId parameters (#1694)
- Activity Re-runs/Reviews chips match legacy attempt tasks (#1693)
- Mission card status collapsed to one pill; removed redundant progress% and task count (#1691)
- Dedupe large-payload alert via reportOps; server-side pagination on GET /api/tasks (#1687)
- Deferral reasons sticky — stale badge, no re-arm, wrong mission grouping all fixed (#1683)
- Release activeSessions seat on every terminal worker transition (#1678)
- Replace 30s countdown with optimistic start handshake on task claim (#1677)
## [0.166.0] - 2026-08-14

### Added

- Change-intent mechanism — pre-flight lock on shared surfaces (schema, migrations, lockfiles) to prevent concurrent PR collisions (#1671)
- Read-through PR merge-state reconciliation, no cron needed (#1657, #1659, #1664)
- Mission skyline chart replacing progress bar on completed mission cards (#1660, #1661)
- Initiative triage surface refinements (#1654)
- Initiative triage surface with effort sparklines: SparklineBar component, /api/initiatives/effort endpoint, InitiativeTriageRow and InitiativeTriage components (#1647, #1648, #1649, #1650)
- Tier-first ModelPicker replacing hardcoded model selects (#1599)
- LLM-based goalCriteria evaluation — evidence assembly + description type (#1592)
- Runner-anchored credential broker Phase 2: Postgres leases, unix-socket token endpoint, and bootstrap credential pull (#1624, #1632, #1639)
- Broker-driven worker credential injection live path (#1641)
- Lease-expiry-guard — alert + optional fallback refresh on runner death (#1634)
- Periodic credential-refresh sweep and runner-offline guard for runners (#1619, #1620)
- Gate direct credential refresh loops behind BUILDD_ALLOW_CONTROL_PLANE_REFRESH flag (#1621)
- runner/credential-refresh control-plane endpoint (#1617)
- merge_pr + get_pr MCP actions with GitHub App merge 403 fix (#1612)

### Changed

- Memory recall unified across memory and task corpus; legacy summary corpus cleaned (#1670)
- Replace InitiativesStrip double-render with InitiativeTriage surface (#1650)
- Health page signal-first restructure, remove Watched Projects section (#1578)
- Remove server-side claim-gate refresh; runner is now sole credential refresh origin (#1622)

### Fixed

- Retry workers resume existing branch instead of cutting a fresh one (#1667)
- PR live-refresh: stamp prLastCheckedAt, log errors, cap and dedup concurrent refreshes (#1665)
- Promote task to completed when heartbeat-expired worker has delivered a PR (#1594)
- Exclude revoked Codex credentials from fallback candidate check (#1640)
- Register lease-expiry-guard in vercel.json + await notifyTeam (#1638)
- Confirm-state overlaps card content on mobile (#1629)
- Surface PR number on escalation cards and task detail (#1628)
- Home screen merge panel, initiative rail, and right-now card layout on mobile (#1627)
- Activity view header + task row readability on mobile (#1625)
- Goal criteria rows now show descriptions and are tappable on mobile (#1623)
- Content-hash dedup for PR corpus to eliminate cross-PR near-duplicates (#1618)
- Runner CBM memory budget bumped from 512 to 1024 MB (#1613)
## [0.163.0] - 2026-08-09

### Added

- GET /api/models route with Anthropic model list (#1598)
- Recency signals on missions/initiatives landing page (#1593)

### Fixed

- Initiative status uses DB lifecycle, not rollup from mission counts (#1596)
## [0.162.0] - 2026-08-06

### Added

- enforceGreenCI workspace policy + mergeable_state check (#1571)
- Priority indicator on mission cards, move detail header to inline edit (#1569)
- Flatten mission Settings IA, fix contrast on mission config panel (#1568)
- Initiative-mission linkage UI (#1567)
- Add per-task CBM observability metrics (#1559)
- Enforce codebase-memory MCP as default across all repo-backed roles (#1555, #1556)
- Build CBM index during worker bootstrap (#1551)

### Fixed

- Define ack/dismiss actions in activity feed, add swipe affordance, and declutter rows (#1563)
- Eliminate trailing-action / ⋯ menu overlap in SwipeableRow (#1558)
- Resolve PR merge "Not Found" via githubRepos path, guard against workspace ambiguity (#1557)
## [0.157.0] - 2026-07-30

### Added

- Subject anchors 6/7 — dead-PR shutdown behind autoCloseBuilddSupersededPrs flag (#1507)
- Subject anchors 5/7 — reconciliation sweep and pre-claim liveness gate (#1506)

### Fixed

- Update @openai/codex-sdk to ^0.146.0 (#1505)
## [0.155.0] - 2026-07-26

### Added

- Surface 403 GitHub App permission gap as connector_permission_insufficient (#1501)

### Fixed

- Terminate agent review leases safely (#1487)
## [0.149.0] - 2026-07-22

### Added

- Add status badge to Activity feed rows (#1377)
- Infer pathManifest on friction tasks at creation time (#1380)

### Fixed

- Scope MCP list_tasks and openclaw fetches to active/workspace (#1386)
- Scope GET /api/tasks by workspace and status (#1386)
- Closed PRs no longer block dependent tasks or overlap-guard siblings (#1384)
## [0.140.0] - 2026-07-19

### Added

- Mount TaskCard across Home, Activity, and Mission timeline with consistent chain, health, and worker data (#1309)

### Fixed

- Suppress schedule countdown and ON SCHEDULE badge for manual-mode missions (#1312)
- Decouple Codex-backend workers from Claude OAuth token to prevent cross-backend auth failures (#1308)
- Use refresh grant to verify Codex OAuth credentials instead of GET /v1/models (#1305)
- Runner worktree disambiguation and split claim error messages (#1304)

### CI

- Remove deprecated spec-sync workflow — knowledge-ingest supersedes it (#1311)
## [0.134.2] - 2026-07-16

### Fixed

- Deduplicate code corpus during knowledge ingest with hash-skip and backfill enqueue guard (#1220)
## [0.134.0] - 2026-07-13

### Added

- Work-tracker outbound dispatch for GitHub issues via GitHub App — closes linked issues and posts completion comments without a separate connector (#1201)
## [0.126.2] - 2026-07-09

### Fixed

- Fix all 5 seed bugs at 390px viewport (#1105)
- Truncate long team names in TeamSwitcher header (#1094)
## [0.124.1] - 2026-07-05

### Fixed

- Migration 0061 made idempotent to unblock prod deploys (#1062)
## [0.124.0] - 2026-07-05

### Changed

- Cross-page visual consistency pass across web app (#1063)

### Added

- Missions 'Awaiting review' group + 24h auto-archive for done missions (#1065)
- Schedules section on Health page with duplicate-cron detection (#1061)
## [0.122.0] - 2026-06-27

### Fixed

- Home screen hides archived missions and caps activity feed at 50; NULLS-FIRST ordering (#1048)
- Idle missions now visible on home screen; activity feed ordering restored (#1048)
- Visual QA: Playwright 1.61 compat, workflow_dispatch crash, judge via buildd, prod-clone Neon (#1049)

### CI

- Visual QA ephemeral Neon branch clones sanitized prod data (#1049)
## [0.119.1] - 2026-06-25

### Fixed

- Skip release when artifact_required is satisfied by artifact alone (#989)

### CI

- Exit gracefully when DATABASE_URL is not set in knowledge ingest (#987)
## [0.115.0] - 2026-06-22

### CI

- Pass release App private key to reusable release workflow (#923)
## [0.108.0] - 2026-06-20

### Changed

- Bump @anthropic-ai/claude-agent-sdk to ^0.3.179 (#861)

### Fixed

- Fix Codex runner backend (#859)
## [0.105.0] - 2026-06-15

### Added

- Pluggable AgentBackend abstraction with Claude and Codex support (#826)

### Fixed

- Send heartbeat on task claim to close stale-on-claim worker-kill edge (#830)
- Full-bleed app icon across all surfaces, removing white side bars (#833)
## [0.104.0] - 2026-06-14

### Removed

- Recipe concept from frontend, onboarding checklist, mission config, and integration tests (#804)

### Changed

- Bump @anthropic-ai/claude-agent-sdk to ^0.3.177 (#820)

### Added

- Back api-key auth and account-workspace cache with Redis L2 (#821)
## [0.99.0] - 2026-06-03

### Added

- Capture agent error traces from tool output (#780)
## [0.98.0] - 2026-05-25

### Fixed

- Prevent multi-workspace OAuth misrouting (#779)
- Require explicit workspaceId for ambiguous OAuth actions (#778)
- Stop infinite retry loop on misrouted tasks (#777)
- Post-store CTA pointing users to /app/health (#775)
- Collapse Vercel "Add a token" form once a token exists (#774)
## [0.97.1] - 2026-05-24

### Fixed

- Await waiting_input sync; collapsible task descriptions in runner (#765)
## [0.97.0] - 2026-05-24

### Added

- `/respond` landing page + render needs-input banner on failed workers (#763)
## [0.96.0] - 2026-05-24

### Fixed

- Push URL → buildd.dev + restore broken GitHub repo sync (#761)
- Make connector icons render as a square (#755)
## [0.95.1] - 2026-05-24

### Fixed

- Advertise canonical buildd.dev as issuer on Vercel prod for OAuth (#753)
## [0.95.0] - 2026-05-24

### Fixed

- Resolve Claude Code native binary explicitly via SDK package dir (#750)
## [0.87.0] - 2026-04-25

### Added

- Emit per-minute liveness heartbeat to runner stdout (#709)
- Add missionId filter to list_artifacts MCP action (#696)

### Changed

- Bump @anthropic-ai/claude-agent-sdk to ^0.2.119 (#708)

### Fixed

- Fix update_schedule 500 caused by raw workspaceId in PATCH body (#700)
- Ensure bun is on PATH in launcher script for non-interactive shells (#701)
## [0.86.0] - 2026-04-17

### Added

- Share a single branch + PR across mission tasks (#698)
- Per-mission maxConcurrentTasks to cap seat consumption (#695)
- Surface seat utilization and deferral reasons in missions UI (#694)
- Seat-aware priority scheduling for cron scheduler (#693)
- Make active hours opt-in and rename to Quiet Hours (#692)
- Smart model routing + release-free model upgrades (#684)
- AI feedback buttons with memory integration (#681)

### Fixed

- Dedupe concurrent /missions/:id/run into existing in-flight planner (#687)
- Per-runner cooldown in claim route prevents burn-loop dispatch (#686)
- Heartbeat missions now complete instead of looping forever (#673)

### CI

- Distinguish Claude quota exhaustion from real E2E failures (#688)
## [0.69.1] - 2026-04-08

### Fixed

- Mark ALL working workers as error on startup, not just zero-activity ones (#623)
## [0.59.0] - 2026-03-25

### Added

- Team badges on mission cards + remember last team (#528)

### Fixed

- Scope secrets by workspace team to prevent cross-team leakage (#529)
- Claim pending tasks on runner startup (#527)
## [0.36.2] - 2026-03-11

### Fixed

- Treat workers with deliverables as completed even when SDK errors

## [0.36.1] - 2026-03-11

### Changed

- Drop Vercel from integration tests, run Next.js on Coder (#359)

## [0.36.0] - 2026-03-11

### Added

- Auto-create artifacts on heartbeat/schedule task completion
- Global notification UI for tasks needing input

### Fixed

- Reliable task completion with deliverable-aware resolution + audit trail
- Hide idle workspaces behind quiet count to reduce empty-state noise (sidebar)
- Remove ignoreCommand — let dashboard 'Only build production' control builds
- Make checkWorkerDeliverables a pure function to fix mock collision in CI

### Changed

- Redesign objectives list — drop progress bars, add inline pause toggle, show last deliverable
- Unify card elevation style + remove objectives from tasks sidebar

### CI

- Bump bun to 1.3.10 — fixes mock.module isolation bug
- Write JSON payload to file to avoid shell escaping issues
- Use project-level preview env vars instead of branch-scoped

### Tests

- Inline pure function to avoid mock.module pollution
- Re-register real module to prevent mock.module leak

## [0.35.0] - 2026-03-11

### Added

- Global notification UI for tasks needing input

## [0.34.1] - 2026-03-11

### CI

- Use Vercel API for env vars, skip migrate on preview via VERCEL_ENV

## [0.34.0] - 2026-03-11

### Added

- Unified /app/schedules page + nav entry
- Workspace swim lanes + collapse recurring tasks

### Fixed

- Prevent worker-runner from overwriting completed task status
- Prevent auth() from crashing API routes on preview deploys
- Remove ignoreCommand, use Vercel dashboard 'Only build production' setting
- Use valid UUID for dev mock user id
- Collapsed recurring tiles link to objective instead of last task

### CI

- On-demand Neon branch for integration tests
- Skip db:migrate on CI preview deploys via SKIP_MIGRATE flag
- Pass DATABASE_URL and AUTH_SECRET as runtime env to preview deploy
- Run migrations on Neon clone before deploying preview
- Build Vercel preview locally to guarantee DATABASE_URL
- Detect failed Vercel deployments instead of accepting HTTP 200
- Cleanup both ci/ and preview/ Neon branches, remove redundant neon-preview
- Use regular vercel deploy with SKIP_MIGRATE for previews

## [0.33.0] - 2026-03-10

### Added

- Workspace swim lanes + collapse recurring tasks
- Track public endpoint events via OTEL to Axiom

### Fixed

- Use model aliases instead of hardcoded model IDs in objectives config
- Extract PrLink client component to fix onClick in server component
- Build Vercel previews on PRs, skip plain branch pushes
- Only build production on Vercel, skip all preview deploys

### Changed

- Bump @anthropic-ai/claude-agent-sdk to 0.2.72
- Remove disabled preview-tests workflow

### CI

- On-demand Neon branches per PR, remove shared dev branch
- Use Vercel API v10 for env creation

## [0.32.1] - 2026-03-09

### Fixed

- Return 405 for MCP GET/SSE endpoint to stop polling loop

## [0.32.0] - 2026-03-09

### Added

- Worker recovery system with server-orchestrated diagnose/complete/restart
- Adaptive idle timeout and graduated stale recovery (runner)
- Replace empty tasks index with visual task grid
- Desktop top nav with centered links, hide bottom nav on md+

### Documentation

- Weekly SDK ecosystem research update (2026-03-09)
- Add claude-code-by-agents assessment to SDK ecosystem research

### CI

- Deploy preview to Vercel before integration tests
- Use --yes instead of deprecated --confirm for vercel deploy
- Extract Vercel deploy URL with grep instead of tail

## [0.31.0] - 2026-03-08

### Added

- Heartbeat objective fields for MCP manage_objectives action
- Heartbeat objectives with smart suppression, active hours, and checklist protocol
- Enhance objectives with editable fields, scheduling wizard, run-now, one-shot schedules, and config panel
- Redesign objective detail with markdown rendering and structured layout

### Fixed

- Add planner dedup guidance and repetitive result detection to objective context

## [0.30.0] - 2026-03-08

### Added

- Axiom dependency for OTEL trace export (#326)
- In-memory caching for API auth and workspace permissions (#324)
- Periodic reconciliation of local workers against remote state (#321)
- Configurable inputPolicy for worker communication (#323)

### Fixed

- Block AskUserQuestion in autonomous mode via PreToolUse hook (#328)
- Narrow proxy.ts matcher to install paths only
- Update app.buildd.dev URLs to buildd.dev (#325)
- Enable Layer 2 fallthrough when SDK resume fails on worker input response (#322)
- Prevent duplicate worker claims on same task (#320)

### Documentation

- Update testing docs to reflect current state (#319)

### CI

- Only run integration tests on PRs to main

## [0.29.0] - 2026-03-08

_Release PR only — no additional changes._

## [0.28.0] - 2026-03-08

_Release PR only — no additional changes._

## [0.27.0] - 2026-03-08

### Added

- Active objective planning loop with model routing (#299)
- Objectives UI — inline cron editor and bottom nav (#300)

## [0.26.0] - 2026-03-08

### Added

- Runner workspace header button and replace native selects with custom dropdowns (#297)

### Fixed

- Runner: normalize GitHub slugs to full URLs when cloning workspaces

### Tests

- Gracefully handle 429 when server count exceeds pre-flight check in concurrency test
- Skip remaining tests gracefully if runner becomes unavailable mid-test

## [0.25.0] - 2026-03-07

### Added

- Integrate objectives as core UI element across dashboard, sidebar, and task creation (#290)
- Pusher channel prefix and workspace info in task payload (#293)
- Buildd-workflow skill for agent task lifecycle (#292)
- Pushover notifications for task lifecycle and split apps
- Alert via Pushover on large API payloads (>100KB)
- Vercel OpenTelemetry instrumentation with payload size tracking

### Fixed

- Reduce GET /api/tasks payload from ~1MB to ~few KB (#295)
- Fetch single task instead of full list for claim/reassign (#296)
- Improve claim error message with workspace/task context
- Add missing WorkflowSelector component
- Resolve Drizzle relation ambiguity breaking objectives detail page (#291)
- Runner: use -B flag for branch checkout in shallow clones

### CI

- Pass secrets via env instead of relying on container env vars
- Run branch code instead of stale global binary for E2E tests
- Remove buildd-preview kill (no longer runs on Coder)

## [0.24.0] - 2026-03-07

### Added

- Runner: support BUILDD_BRANCH env var for tracking non-main branches (#288)
- Runner: support custom BUILDD_HOME directory (#287)

### Fixed

- Runner: exit with code 75 after update so launcher restarts (#286)

## [0.23.0] - 2026-03-07

### Added

- Runner: add POST /api/workers/purge to clear completed workers (#283)

### Fixed

- Runner: fetch before changelog check so auto-update works (#281)

### Changed

- Bump @anthropic-ai/claude-agent-sdk to >=0.2.71
- Remove workflow UI, expose as MCP resource for agents (#284)

## [0.22.1] - 2026-03-07

### Fixed

- Runner: queue server 5xx errors in outbox for retry
- Runner: prevent ghost workers and log spam from unresolvable workspaces
- Always broadcast TASK_ASSIGNED to local runners
- Prevent ghost workers stuck in "running" state on server

## [0.22.0] - 2026-03-06

### Added

- Refine creation flows and UI/UX improvements (#272)

### Fixed

- Move dependency filtering into SQL query in claim endpoint (#273)
- Improve visual polish and color consistency (#271)

## [0.21.1] - 2026-03-06

### Fixed

- Resolve MCP memory client via account teamId fallback (#269)
- Remove runner detail tabs and hide zero cost

## [0.21.0] - 2026-03-06

### Added

- Auto-close tasks on PR merge — new pull_request webhook handler (#265)
- MCP update_task status updates for tasks without active workers (#265)
- Hide worker-only fields for trigger token accounts (#267)

### Fixed

- Flaky concurrency test — account for existing active workers (#265)

## [0.20.0] - 2026-03-06

### Added

- Auto-resolve workspace for API task creation (#264)
- Trigger token level for service accounts (#262)
- Allow workspace binding during account creation (#263)

### Fixed

- Resolve workerId from context when not passed explicitly (#259)
- Normalize priority strings to integers in MCP tools

### Changed

- Simplify skills feature — remove scan/sync, CLI, and Pusher install (#260)

## [0.19.0] - 2026-03-06

### Added

- MCP workspace resolution by repo name and aggregate list tools (#247)

### Fixed

- Prevent auto-mode output validation from blocking task completion
- Objectives page error handling and status filter
- Prevent waiting_input options from reappearing after answer sent

### Changed

- Bump @anthropic-ai/claude-agent-sdk to >=0.2.70

## [0.18.2] - 2026-03-05

### Fixed

- Resolve MCP workspace for create_task (#245)

## [0.18.1] - 2026-03-05

### Added

- Enrich objectives UI with create form, activity feed, and artifacts (#239)

### Fixed

- Sync main into dev before creating release PR (#238)

### Tests

- Handle flaky task completion assertion on preview deploys
- Remove obsolete heartbeat checklist test and fix artifact race
- Add missing beforeAll timeouts in integration tests
- Retry claim with taskId in worker-state-machine beforeAll
- Retry runner connection in integration-config beforeAll

## [0.18.0] - 2026-03-05

### Added

- First-class objectives replacing heartbeat checklist (#236)
- Replace GitHub native auto-merge with Buildd-managed merging (#235)
- Workspace management improvements (#232)

### Fixed

- Exclude waiting_input workers from stale expiry (#234)
- Auto-detect PRs on worker completion and validate before task update (#233)
- Update banner overlapping header and auto-update not triggering in runner (#231)
- Deduplicate heartbeat checklist and improve UX in settings (#227)
- Remove erroneous `--` separator from MCP install commands (#230)

### Changed

- Bump @anthropic-ai/claude-agent-sdk to >=0.2.68 (#229)

### CI

- Force-reset dev to main when ff-only fails (#225)

### Documentation

- Weekly SDK ecosystem research (Mar 4, 2026) (#228)

## [0.17.0] - 2026-03-03

### Added

- Planning mode UX, blocked task display, and runner indicators (#222)
- Phase 5 artifact expansion + Phase 6 Slack and Discord gateway (#218)
- Phase 4 task recipes (#217)
- Phase 3 heartbeat + dependency selector UI (#216)
- Phase 1+2 aggregation, MCP tools, plan review UI, and dependency display (#215)
- Planning loop and workflow DAG support

### Fixed

- Display project roots in local-ui settings (was reading wrong field name)
- Make migrations idempotent to prevent deploy failures (#220)
- Remove duplicate migration files from Phase 5+6 merge (#219)

### Tests

- Add Phase 3-6 verification tests (#221)

## [0.14.0] - 2026-02-25

### Added

- Repo-based workspace resolution for HTTP MCP server (#197)
- Retry action for failed tasks across web dashboard (#190)
- Connection popover and enhanced empty state in local-ui (#189)
- Tabbed worker detail with Logs, Cost, and Commits tabs in local-ui (#188)
- SQLite history, session archive, and UX improvements in local-ui (#187)
- Claim flow diagnostics and reassign worker awareness (#186)

### Fixed

- Installer and updater use main branch, self-heal corrupted checkouts (#184)
- sync-dev recreates dev branch when auto-deleted after merge
- Pass BUILDD_API_KEY to test instance screen session (CI)

### Changed

- Remove grandfathering patterns and squash migrations (#185)

### Documentation

- Update claude-agent-sdk docs with v0.2.50–v0.2.52 / CLI v2.1.50–v2.1.52 changes

### Tests

- Unit tests for local-ui history store
- Add missing mocks in reassign route tests

## [0.13.0] - 2026-02-22

### Added

- Auto-merge PRs and PR-aware task context (#180)
- UX refinements — onboarding, API key flow, design tokens, smart repo detection (#175)
- Mobile-first UX overhaul for local-ui (#177)
- Custom Select component replacing all native selects (#174)

### Fixed

- Align workspace detail page with design system (#178)
- Add bare .env to gitignore

### Tests

- Project scoping tests (#176)
- Session resume, eviction, and disk persistence tests (#179)

## [0.12.0] - 2026-02-22

### Added

- Start Task mobile UX and View All fixes (#171)
- Version display, safe auto-update & CI version bump (#170)
- Simplify mobile UX — hide header, compact stats, clean detail view
- Streamable HTTP MCP setup in settings with copy-to-clipboard
- Dynamic model list from Anthropic API

### Fixed

- Remove Request Plan button from task detail view (#169)
- Detect offline worker runners via heartbeat and DB cross-reference (#167)

### CI

- Sync dev from main after merges, run integration tests on dev PRs

## [0.11.0] - 2026-02-21

### Added

- MCP server — shared tools, dynamic toolsets, memory CRUD, resources, HTTP server (#161)
- Skills UX overhaul — separate pipelines, slash discovery, mobile form (#160)
- Interactive agent steering — abort, interrupt, plan tracker, action milestones (#159)
- Enforce PR-or-artifact on completion + artifact integration tests (#158)
- Support `background: true` on SDK agent definitions (#151)
- Display permission suggestions in local-ui worker detail view (#148)
- Unify app header and add mobile page headers (#157)

### Fixed

- Remove duplicate hooks and fix blockConfigChanges toggle (#146)

### Documentation

- Update claude-agent-sdk docs with v0.2.49 / CLI v2.1.49 changes (#147)

## [0.10.0] - 2026-02-20

### Added

- Workspace-level artifact addressing with key-based upsert (#143)
- Worktree isolation support for subagent definitions (#124)
- Model capability discovery (SDK v0.2.49) (#123)
- ConfigChange hook for config file audit trail (#121, #127)
- Update 1M context beta references for Sonnet 4.6 support (#122)

### Fixed

- Preserve worktree for session resume on completed workers (#144)
- Add PR dedup checks to prevent double PR creation (#129)
- Clean up test tasks in afterAll to avoid polluting server
- Add dedup protocol to sdk-ecosystem-research skill

### Changed

- Bump @anthropic-ai/claude-agent-sdk pin to >=0.2.49 (#120, #128)

### Documentation

- Update claude-agent-sdk docs with v0.2.49 / CLI v2.1.49 changes (#119)
- Add v0.9.0 release entry to CHANGELOG.md (#125)

### Tests

- Session resume integration test with diagnostics (#131)

## [0.9.0] - 2026-02-19

### Added

- Per-task PR target branch override
- Show PR target branch in task creation UI
- Schedule deduplication and MCP taskTemplate support
- Make skills prominent on dashboard with custom task picker
- Enhance MCP register_skill and update_schedule, add sdk-ecosystem-research skill
- Mobile UX fixes for task creation, worker monitoring, plan review

### Fixed

- Use workspace gitConfig.targetBranch for PR base branch
- Remove problematic unique index, use query-based dedup, default PRs to dev
- Wrap skills stats query in try/catch

## [0.8.0] - 2026-02-19

### Added
- Pass image attachments to Claude Agent SDK session
- Organizer agent with workspace review capability
- Integration tests for team invitations and member management
- Session logging, improved error display, and plan retry for planning mode
- Replace percentage progress with meaningful milestone checkpoints
- Seed scripts for error, completed, multi-user, and concurrent scenarios
- Handle SDKRateLimitEvent in worker-runner and local-ui
- Handle SDKTaskStartedMessage for subagent lifecycle tracking
- Claude Sonnet 4.6 to local-ui model allowlist
- Debug and debugFile options to WorkspaceGitConfig
- PermissionRequest hook for tool permission analytics
- PreCompact hook to archive transcripts before context compaction
- SessionStart and SessionEnd hooks to worker-runner
- Notification hook for agent status messages
- MCP tool annotations to buildd and buildd_memory tools
- SubagentStart and SubagentStop hook events
- Integration tests for skills API and schedule management API
- Comprehensive unit tests for error handling paths and tool call tracking
- Integration tests for auth API routes and observation system
- Neon branch management for schema-change PRs (CI)

### Fixed
- Prevent infinite loop in error-handling test
- Add missing fs mock exports and checkpointEvents guard
- Use namespace import for fs to fix Bun named export compatibility
- Allow follow-up messages after agent completes task in local UI
- Swap theme toggle icons to show current state in local UI

### Changed
- Bump claude-agent-sdk from >=0.2.44 to >=0.2.45

### Documentation
- Update claude-agent-sdk docs with CLI v2.1.45 / SDK v0.2.45 changes

## [0.7.0] - 2026-02-18

_Release PR only — changes included in v0.6.0 and v0.8.0._

## [0.6.0] - 2026-02-17

_Release PR only — changes accumulated in v0.5.0 through v0.8.0._

## [0.5.0] - 2026-02-17

### Added
- Integrate Claude SDK v0.2.44 features

## [0.4.0] - 2026-02-16

### Added
- Plugin support for workspace configuration
- File checkpointing and rollback support for worker sessions

## [0.3.2] - 2026-02-16

### Added
- TeammateIdle and TaskCompleted hooks for agent team visibility

### Changed
- Upgrade claude-agent-sdk to >=0.2.44 in packages/core and apps/agent

### Documentation
- Update claude-agent-sdk docs to v0.2.44

## [0.3.1] - 2026-02-16

_Patch release._

## [0.3.0] - 2026-02-15

_Release PR._

## [0.2.0] - 2026-02-15

_Release PR._

## [0.1.1] - 2026-02-15

### Added
- Initial release with full task coordination system
- Monorepo setup with Turborepo (apps/web, apps/agent, apps/local-ui, apps/mcp-server)
- Next.js 16 web dashboard with app router and subdomain routing
- Drizzle ORM with Postgres (Neon) for persistence
- Google OAuth with NextAuth v5
- Dual auth model: API key (pay-per-token) and OAuth (seat-based)
- Worker claim/execute/report API flow
- Real-time updates via Pusher
- MCP server for Claude Code integration
- Local UI (Bun) standalone worker runner with web UI
- GitHub App integration for repository management
- Workspace-scoped skills with local scanning and dashboard management
- Agent teams and skills-as-subagents
- Planning mode with plan submission and approval
- Workspace memory system for persistent observations
- Task scheduling with cron support
- Image paste support for task creation
- Worker instructions, git stats tracking
- CI workflows with auto-merge to main
- E2E dogfood tests for dashboard dispatch, lifecycle, and concurrent limits
[0.36.2]: https://github.com/buildd-ai/buildd/compare/v0.36.1...v0.36.2[0.36.0]: https://github.com/buildd-ai/buildd/compare/v0.35.0...v0.36.0[0.34.1]: https://github.com/buildd-ai/buildd/compare/v0.34.0...v0.34.1[0.33.0]: https://github.com/buildd-ai/buildd/compare/v0.32.1...v0.33.0[0.32.0]: https://github.com/buildd-ai/buildd/compare/v0.31.0...v0.32.0[0.30.0]: https://github.com/buildd-ai/buildd/compare/v0.29.0...v0.30.0[0.28.0]: https://github.com/buildd-ai/buildd/compare/v0.27.0...v0.28.0[0.26.0]: https://github.com/buildd-ai/buildd/compare/v0.25.0...v0.26.0[0.24.0]: https://github.com/buildd-ai/buildd/compare/v0.23.0...v0.24.0[0.22.1]: https://github.com/buildd-ai/buildd/compare/v0.22.0...v0.22.1[0.21.1]: https://github.com/buildd-ai/buildd/compare/v0.21.0...v0.21.1[0.20.0]: https://github.com/buildd-ai/buildd/compare/v0.19.0...v0.20.0[0.18.2]: https://github.com/buildd-ai/buildd/compare/v0.18.1...v0.18.2[0.18.0]: https://github.com/buildd-ai/buildd/compare/v0.17.0...v0.18.0[0.16.0]: https://github.com/buildd-ai/buildd/compare/v0.15.0...v0.16.0[0.14.0]: https://github.com/buildd-ai/buildd/compare/v0.13.0...v0.14.0[0.12.0]: https://github.com/buildd-ai/buildd/compare/v0.11.0...v0.12.0[0.10.0]: https://github.com/buildd-ai/buildd/compare/v0.9.0...v0.10.0[0.8.0]: https://github.com/buildd-ai/buildd/compare/v0.7.0...v0.8.0[0.6.0]: https://github.com/buildd-ai/buildd/compare/v0.5.0...v0.6.0[0.4.0]: https://github.com/buildd-ai/buildd/compare/v0.3.2...v0.4.0[0.3.1]: https://github.com/buildd-ai/buildd/compare/v0.3.0...v0.3.1[0.2.0]: https://github.com/buildd-ai/buildd/compare/v0.1.1...v0.2.0

[Unreleased]: https://github.com/buildd-ai/buildd/compare/v0.416.0...HEAD
[0.416.0]: https://github.com/buildd-ai/buildd/compare/v0.415.0...v0.416.0
[0.414.1]: https://github.com/buildd-ai/buildd/compare/v0.414.0...v0.414.1
[0.413.0]: https://github.com/buildd-ai/buildd/compare/v0.412.3...v0.413.0
[0.408.0]: https://github.com/buildd-ai/buildd/compare/v0.407.1...v0.408.0
[0.402.2]: https://github.com/buildd-ai/buildd/compare/v0.402.1...v0.402.2
[0.398.0]: https://github.com/buildd-ai/buildd/compare/v0.397.6...v0.398.0
[0.392.0]: https://github.com/buildd-ai/buildd/compare/v0.391.0...v0.392.0
[0.391.0]: https://github.com/buildd-ai/buildd/compare/v0.390.0...v0.391.0
[0.389.0]: https://github.com/buildd-ai/buildd/compare/v0.388.0...v0.389.0
[0.382.0]: https://github.com/buildd-ai/buildd/compare/v0.381.0...v0.382.0
[0.376.0]: https://github.com/buildd-ai/buildd/compare/v0.375.0...v0.376.0
[0.353.0]: https://github.com/buildd-ai/buildd/compare/v0.352.0...v0.353.0
[0.327.1]: https://github.com/buildd-ai/buildd/compare/v0.327.0...v0.327.1
[0.293.0]: https://github.com/buildd-ai/buildd/compare/v0.292.2...v0.293.0
[0.276.1]: https://github.com/buildd-ai/buildd/compare/v0.276.0...v0.276.1
[0.260.0]: https://github.com/buildd-ai/buildd/compare/v0.259.0...v0.260.0
[0.244.0]: https://github.com/buildd-ai/buildd/compare/v0.243.3...v0.244.0
[0.191.0]: https://github.com/buildd-ai/buildd/compare/v0.190.0...v0.191.0
[0.180.0]: https://github.com/buildd-ai/buildd/compare/v0.179.0...v0.180.0
[0.179.0]: https://github.com/buildd-ai/buildd/compare/v0.178.0...v0.179.0
[0.178.0]: https://github.com/buildd-ai/buildd/compare/v0.177.0...v0.178.0
[0.177.0]: https://github.com/buildd-ai/buildd/compare/v0.176.0...v0.177.0
[0.176.0]: https://github.com/buildd-ai/buildd/compare/v0.175.0...v0.176.0
[0.175.0]: https://github.com/buildd-ai/buildd/compare/v0.174.0...v0.175.0
[0.174.0]: https://github.com/buildd-ai/buildd/compare/v0.173.0...v0.174.0
[0.173.0]: https://github.com/buildd-ai/buildd/compare/v0.172.1...v0.173.0
[0.172.1]: https://github.com/buildd-ai/buildd/compare/v0.172.0...v0.172.1
[0.172.0]: https://github.com/buildd-ai/buildd/compare/v0.171.0...v0.172.0
[0.171.0]: https://github.com/buildd-ai/buildd/compare/v0.170.1...v0.171.0
[0.170.1]: https://github.com/buildd-ai/buildd/compare/v0.170.0...v0.170.1
[0.170.0]: https://github.com/buildd-ai/buildd/compare/v0.169.0...v0.170.0
[0.169.0]: https://github.com/buildd-ai/buildd/compare/v0.168.0...v0.169.0
[0.168.0]: https://github.com/buildd-ai/buildd/compare/v0.167.1...v0.168.0
[0.167.1]: https://github.com/buildd-ai/buildd/compare/v0.167.0...v0.167.1
[0.167.0]: https://github.com/buildd-ai/buildd/compare/v0.166.0...v0.167.0
[0.166.0]: https://github.com/buildd-ai/buildd/compare/v0.165.0...v0.166.0
[0.165.0]: https://github.com/buildd-ai/buildd/compare/v0.164.0...v0.165.0
[0.164.0]: https://github.com/buildd-ai/buildd/compare/v0.163.0...v0.164.0
[0.163.0]: https://github.com/buildd-ai/buildd/compare/v0.162.2...v0.163.0
[0.162.2]: https://github.com/buildd-ai/buildd/compare/v0.162.1...v0.162.2
[0.162.1]: https://github.com/buildd-ai/buildd/compare/v0.162.0...v0.162.1
[0.162.0]: https://github.com/buildd-ai/buildd/compare/v0.161.0...v0.162.0
[0.161.0]: https://github.com/buildd-ai/buildd/compare/v0.160.0...v0.161.0
[0.160.0]: https://github.com/buildd-ai/buildd/compare/v0.159.0...v0.160.0
[0.159.0]: https://github.com/buildd-ai/buildd/compare/v0.158.0...v0.159.0
[0.158.0]: https://github.com/buildd-ai/buildd/compare/v0.157.0...v0.158.0
[0.157.0]: https://github.com/buildd-ai/buildd/compare/v0.156.0...v0.157.0
[0.156.0]: https://github.com/buildd-ai/buildd/compare/v0.155.0...v0.156.0
[0.155.0]: https://github.com/buildd-ai/buildd/compare/v0.154.0...v0.155.0
[0.154.0]: https://github.com/buildd-ai/buildd/compare/v0.153.0...v0.154.0
[0.153.0]: https://github.com/buildd-ai/buildd/compare/v0.152.0...v0.153.0
[0.152.0]: https://github.com/buildd-ai/buildd/compare/v0.151.2...v0.152.0
[0.151.2]: https://github.com/buildd-ai/buildd/compare/v0.151.1...v0.151.2
[0.151.1]: https://github.com/buildd-ai/buildd/compare/v0.151.0...v0.151.1
[0.151.0]: https://github.com/buildd-ai/buildd/compare/v0.150.0...v0.151.0
[0.150.0]: https://github.com/buildd-ai/buildd/compare/v0.149.0...v0.150.0
[0.149.0]: https://github.com/buildd-ai/buildd/compare/v0.148.0...v0.149.0
[0.148.0]: https://github.com/buildd-ai/buildd/compare/v0.147.0...v0.148.0
[0.147.0]: https://github.com/buildd-ai/buildd/compare/v0.146.0...v0.147.0
[0.146.0]: https://github.com/buildd-ai/buildd/compare/v0.145.1...v0.146.0
[0.145.1]: https://github.com/buildd-ai/buildd/compare/v0.145.0...v0.145.1
[0.145.0]: https://github.com/buildd-ai/buildd/compare/v0.144.0...v0.145.0
[0.144.0]: https://github.com/buildd-ai/buildd/compare/v0.143.2...v0.144.0
[0.143.2]: https://github.com/buildd-ai/buildd/compare/v0.143.1...v0.143.2
[0.143.1]: https://github.com/buildd-ai/buildd/compare/v0.143.0...v0.143.1
[0.143.0]: https://github.com/buildd-ai/buildd/compare/v0.142.0...v0.143.0
[0.142.0]: https://github.com/buildd-ai/buildd/compare/v0.141.1...v0.142.0
[0.141.1]: https://github.com/buildd-ai/buildd/compare/v0.141.0...v0.141.1
[0.141.0]: https://github.com/buildd-ai/buildd/compare/v0.140.0...v0.141.0
[0.140.0]: https://github.com/buildd-ai/buildd/compare/v0.139.0...v0.140.0
[0.139.0]: https://github.com/buildd-ai/buildd/compare/v0.138.2...v0.139.0
[0.138.2]: https://github.com/buildd-ai/buildd/compare/v0.138.1...v0.138.2
[0.138.1]: https://github.com/buildd-ai/buildd/compare/v0.138.0...v0.138.1
[0.138.0]: https://github.com/buildd-ai/buildd/compare/v0.137.0...v0.138.0
[0.137.0]: https://github.com/buildd-ai/buildd/compare/v0.136.0...v0.137.0
[0.136.0]: https://github.com/buildd-ai/buildd/compare/v0.135.0...v0.136.0
[0.135.0]: https://github.com/buildd-ai/buildd/compare/v0.134.3...v0.135.0
[0.134.3]: https://github.com/buildd-ai/buildd/compare/v0.134.2...v0.134.3
[0.134.2]: https://github.com/buildd-ai/buildd/compare/v0.134.1...v0.134.2
[0.134.1]: https://github.com/buildd-ai/buildd/compare/v0.134.0...v0.134.1
[0.134.0]: https://github.com/buildd-ai/buildd/compare/v0.133.0...v0.134.0
[0.133.0]: https://github.com/buildd-ai/buildd/compare/v0.132.0...v0.133.0
[0.132.0]: https://github.com/buildd-ai/buildd/compare/v0.131.0...v0.132.0
[0.131.0]: https://github.com/buildd-ai/buildd/compare/v0.130.0...v0.131.0
[0.130.0]: https://github.com/buildd-ai/buildd/compare/v0.129.1...v0.130.0
[0.129.1]: https://github.com/buildd-ai/buildd/compare/v0.129.0...v0.129.1
[0.129.0]: https://github.com/buildd-ai/buildd/compare/v0.128.0...v0.129.0
[0.128.0]: https://github.com/buildd-ai/buildd/compare/v0.127.0...v0.128.0
[0.127.0]: https://github.com/buildd-ai/buildd/compare/v0.126.2...v0.127.0
[0.126.2]: https://github.com/buildd-ai/buildd/compare/v0.126.1...v0.126.2
[0.126.1]: https://github.com/buildd-ai/buildd/compare/v0.126.0...v0.126.1
[0.126.0]: https://github.com/buildd-ai/buildd/compare/v0.125.0...v0.126.0
[0.125.0]: https://github.com/buildd-ai/buildd/compare/v0.124.1...v0.125.0
[0.124.1]: https://github.com/buildd-ai/buildd/compare/v0.124.0...v0.124.1
[0.124.0]: https://github.com/buildd-ai/buildd/compare/v0.123.0...v0.124.0
[0.123.0]: https://github.com/buildd-ai/buildd/compare/v0.122.0...v0.123.0
[0.122.0]: https://github.com/buildd-ai/buildd/compare/v0.121.0...v0.122.0
[0.121.0]: https://github.com/buildd-ai/buildd/compare/v0.120.1...v0.121.0
[0.120.1]: https://github.com/buildd-ai/buildd/compare/v0.120.0...v0.120.1
[0.120.0]: https://github.com/buildd-ai/buildd/compare/v0.119.2...v0.120.0
[0.119.2]: https://github.com/buildd-ai/buildd/compare/v0.119.1...v0.119.2
[0.119.1]: https://github.com/buildd-ai/buildd/compare/v0.119.0...v0.119.1
[0.119.0]: https://github.com/buildd-ai/buildd/compare/v0.118.0...v0.119.0
[0.118.0]: https://github.com/buildd-ai/buildd/compare/v0.117.0...v0.118.0
[0.117.0]: https://github.com/buildd-ai/buildd/compare/v0.116.2...v0.117.0
[0.116.2]: https://github.com/buildd-ai/buildd/compare/v0.116.1...v0.116.2
[0.116.1]: https://github.com/buildd-ai/buildd/compare/v0.116.0...v0.116.1
[0.116.0]: https://github.com/buildd-ai/buildd/compare/v0.115.0...v0.116.0
[0.115.0]: https://github.com/buildd-ai/buildd/compare/v0.114.0...v0.115.0
[0.114.0]: https://github.com/buildd-ai/buildd/compare/v0.113.0...v0.114.0
[0.113.0]: https://github.com/buildd-ai/buildd/compare/v0.112.0...v0.113.0
[0.112.0]: https://github.com/buildd-ai/buildd/compare/v0.111.0...v0.112.0
[0.111.0]: https://github.com/buildd-ai/buildd/compare/v0.110.0...v0.111.0
[0.110.0]: https://github.com/buildd-ai/buildd/compare/v0.109.0...v0.110.0
[0.109.0]: https://github.com/buildd-ai/buildd/compare/v0.108.0...v0.109.0
[0.108.0]: https://github.com/buildd-ai/buildd/compare/v0.107.1...v0.108.0
[0.107.1]: https://github.com/buildd-ai/buildd/compare/v0.107.0...v0.107.1
[0.107.0]: https://github.com/buildd-ai/buildd/compare/v0.106.0...v0.107.0
[0.106.0]: https://github.com/buildd-ai/buildd/compare/v0.105.0...v0.106.0
[0.105.0]: https://github.com/buildd-ai/buildd/compare/v0.104.1...v0.105.0
[0.104.1]: https://github.com/buildd-ai/buildd/compare/v0.104.0...v0.104.1
[0.104.0]: https://github.com/buildd-ai/buildd/compare/v0.103.0...v0.104.0
[0.103.0]: https://github.com/buildd-ai/buildd/compare/v0.102.0...v0.103.0
[0.102.0]: https://github.com/buildd-ai/buildd/compare/v0.101.1...v0.102.0
[0.101.1]: https://github.com/buildd-ai/buildd/compare/v0.101.0...v0.101.1
[0.101.0]: https://github.com/buildd-ai/buildd/compare/v0.100.2...v0.101.0
[0.100.2]: https://github.com/buildd-ai/buildd/compare/v0.100.1...v0.100.2
[0.100.1]: https://github.com/buildd-ai/buildd/compare/v0.100.0...v0.100.1
[0.100.0]: https://github.com/buildd-ai/buildd/compare/v0.99.0...v0.100.0
[0.99.0]: https://github.com/buildd-ai/buildd/compare/v0.98.0...v0.99.0
[0.98.0]: https://github.com/buildd-ai/buildd/compare/v0.97.1...v0.98.0
[0.97.1]: https://github.com/buildd-ai/buildd/compare/v0.97.0...v0.97.1
[0.97.0]: https://github.com/buildd-ai/buildd/compare/v0.96.0...v0.97.0
[0.96.0]: https://github.com/buildd-ai/buildd/compare/v0.95.1...v0.96.0
[0.95.1]: https://github.com/buildd-ai/buildd/compare/v0.95.0...v0.95.1
[0.95.0]: https://github.com/buildd-ai/buildd/compare/v0.94.0...v0.95.0
[0.94.0]: https://github.com/buildd-ai/buildd/compare/v0.93.0...v0.94.0
[0.93.0]: https://github.com/buildd-ai/buildd/compare/v0.92.0...v0.93.0
[0.92.0]: https://github.com/buildd-ai/buildd/compare/v0.91.0...v0.92.0
[0.91.0]: https://github.com/buildd-ai/buildd/compare/v0.90.0...v0.91.0
[0.90.0]: https://github.com/buildd-ai/buildd/compare/v0.89.0...v0.90.0
[0.89.0]: https://github.com/buildd-ai/buildd/compare/v0.88.0...v0.89.0
[0.88.0]: https://github.com/buildd-ai/buildd/compare/v0.87.0...v0.88.0
[0.87.0]: https://github.com/buildd-ai/buildd/compare/v0.86.0...v0.87.0
[0.86.0]: https://github.com/buildd-ai/buildd/compare/v0.85.0...v0.86.0
[0.85.0]: https://github.com/buildd-ai/buildd/compare/v0.84.0...v0.85.0
[0.84.0]: https://github.com/buildd-ai/buildd/compare/v0.83.1...v0.84.0
[0.83.1]: https://github.com/buildd-ai/buildd/compare/v0.83.0...v0.83.1
[0.83.0]: https://github.com/buildd-ai/buildd/compare/v0.82.0...v0.83.0
[0.82.0]: https://github.com/buildd-ai/buildd/compare/v0.81.4...v0.82.0
[0.81.4]: https://github.com/buildd-ai/buildd/compare/v0.81.3...v0.81.4
[0.81.3]: https://github.com/buildd-ai/buildd/compare/v0.81.2...v0.81.3
[0.81.2]: https://github.com/buildd-ai/buildd/compare/v0.81.1...v0.81.2
[0.81.1]: https://github.com/buildd-ai/buildd/compare/v0.81.0...v0.81.1
[0.81.0]: https://github.com/buildd-ai/buildd/compare/v0.80.0...v0.81.0
[0.80.0]: https://github.com/buildd-ai/buildd/compare/v0.79.0...v0.80.0
[0.79.0]: https://github.com/buildd-ai/buildd/compare/v0.78.0...v0.79.0
[0.78.0]: https://github.com/buildd-ai/buildd/compare/v0.77.0...v0.78.0
[0.77.0]: https://github.com/buildd-ai/buildd/compare/v0.76.1...v0.77.0
[0.76.1]: https://github.com/buildd-ai/buildd/compare/v0.76.0...v0.76.1
[0.76.0]: https://github.com/buildd-ai/buildd/compare/v0.75.0...v0.76.0
[0.75.0]: https://github.com/buildd-ai/buildd/compare/v0.74.0...v0.75.0
[0.74.0]: https://github.com/buildd-ai/buildd/compare/v0.73.3...v0.74.0
[0.73.3]: https://github.com/buildd-ai/buildd/compare/v0.73.2...v0.73.3
[0.73.2]: https://github.com/buildd-ai/buildd/compare/v0.73.1...v0.73.2
[0.73.1]: https://github.com/buildd-ai/buildd/compare/v0.73.0...v0.73.1
[0.73.0]: https://github.com/buildd-ai/buildd/compare/v0.72.0...v0.73.0
[0.72.0]: https://github.com/buildd-ai/buildd/compare/v0.71.0...v0.72.0
[0.71.0]: https://github.com/buildd-ai/buildd/compare/v0.70.2...v0.71.0
[0.70.2]: https://github.com/buildd-ai/buildd/compare/v0.70.1...v0.70.2
[0.70.1]: https://github.com/buildd-ai/buildd/compare/v0.70.0...v0.70.1
[0.70.0]: https://github.com/buildd-ai/buildd/compare/v0.69.2...v0.70.0
[0.69.2]: https://github.com/buildd-ai/buildd/compare/v0.69.1...v0.69.2
[0.69.1]: https://github.com/buildd-ai/buildd/compare/v0.69.0...v0.69.1
[0.69.0]: https://github.com/buildd-ai/buildd/compare/v0.68.0...v0.69.0
[0.68.0]: https://github.com/buildd-ai/buildd/compare/v0.67.0...v0.68.0
[0.67.0]: https://github.com/buildd-ai/buildd/compare/v0.66.0...v0.67.0
[0.66.0]: https://github.com/buildd-ai/buildd/compare/v0.65.3...v0.66.0
[0.65.3]: https://github.com/buildd-ai/buildd/compare/v0.65.2...v0.65.3
[0.65.2]: https://github.com/buildd-ai/buildd/compare/v0.65.1...v0.65.2
[0.65.1]: https://github.com/buildd-ai/buildd/compare/v0.65.0...v0.65.1
[0.65.0]: https://github.com/buildd-ai/buildd/compare/v0.64.2...v0.65.0
[0.64.2]: https://github.com/buildd-ai/buildd/compare/v0.64.1...v0.64.2
[0.64.1]: https://github.com/buildd-ai/buildd/compare/v0.64.0...v0.64.1
[0.64.0]: https://github.com/buildd-ai/buildd/compare/v0.63.0...v0.64.0
[0.63.0]: https://github.com/buildd-ai/buildd/compare/v0.62.0...v0.63.0
[0.62.0]: https://github.com/buildd-ai/buildd/compare/v0.61.1...v0.62.0
[0.61.1]: https://github.com/buildd-ai/buildd/compare/v0.61.0...v0.61.1
[0.61.0]: https://github.com/buildd-ai/buildd/compare/v0.60.0...v0.61.0
[0.60.0]: https://github.com/buildd-ai/buildd/compare/v0.59.1...v0.60.0
[0.59.1]: https://github.com/buildd-ai/buildd/compare/v0.59.0...v0.59.1
[0.59.0]: https://github.com/buildd-ai/buildd/compare/v0.58.0...v0.59.0
[0.58.0]: https://github.com/buildd-ai/buildd/compare/v0.57.0...v0.58.0
[0.57.0]: https://github.com/buildd-ai/buildd/compare/v0.56.0...v0.57.0
[0.56.0]: https://github.com/buildd-ai/buildd/compare/v0.55.0...v0.56.0
[0.55.0]: https://github.com/buildd-ai/buildd/compare/v0.54.0...v0.55.0
[0.54.0]: https://github.com/buildd-ai/buildd/compare/v0.53.0...v0.54.0
[0.53.0]: https://github.com/buildd-ai/buildd/compare/v0.52.1...v0.53.0
[0.52.1]: https://github.com/buildd-ai/buildd/compare/v0.52.0...v0.52.1
[0.52.0]: https://github.com/buildd-ai/buildd/compare/v0.51.0...v0.52.0
[0.51.0]: https://github.com/buildd-ai/buildd/compare/v0.50.0...v0.51.0
[0.50.0]: https://github.com/buildd-ai/buildd/compare/v0.49.0...v0.50.0
[0.49.0]: https://github.com/buildd-ai/buildd/compare/v0.48.0...v0.49.0
[0.48.0]: https://github.com/buildd-ai/buildd/compare/v0.47.0...v0.48.0
[0.47.0]: https://github.com/buildd-ai/buildd/compare/v0.46.0...v0.47.0
[0.46.0]: https://github.com/buildd-ai/buildd/compare/v0.45.1...v0.46.0
[0.45.1]: https://github.com/buildd-ai/buildd/compare/v0.45.0...v0.45.1
[0.45.0]: https://github.com/buildd-ai/buildd/compare/v0.44.2...v0.45.0
[0.44.2]: https://github.com/buildd-ai/buildd/compare/v0.44.1...v0.44.2
[0.44.1]: https://github.com/buildd-ai/buildd/compare/v0.44.0...v0.44.1
[0.44.0]: https://github.com/buildd-ai/buildd/compare/v0.43.0...v0.44.0
[0.43.0]: https://github.com/buildd-ai/buildd/compare/v0.42.0...v0.43.0
[0.42.0]: https://github.com/buildd-ai/buildd/compare/v0.41.3...v0.42.0
[0.41.3]: https://github.com/buildd-ai/buildd/compare/v0.41.2...v0.41.3
[0.41.2]: https://github.com/buildd-ai/buildd/compare/v0.41.1...v0.41.2
[0.41.1]: https://github.com/buildd-ai/buildd/compare/v0.41.0...v0.41.1
[0.41.0]: https://github.com/buildd-ai/buildd/compare/v0.40.0...v0.41.0
[0.40.0]: https://github.com/buildd-ai/buildd/compare/v0.39.0...v0.40.0
[0.39.0]: https://github.com/buildd-ai/buildd/compare/v0.38.0...v0.39.0
[0.38.0]: https://github.com/buildd-ai/buildd/compare/v0.37.0...v0.38.0
[0.37.0]: https://github.com/buildd-ai/buildd/compare/v0.36.2...v0.37.0
[0.36.2]: https://github.com/buildd-ai/buildd/compare/v0.36.1...v0.36.2
[0.36.1]: https://github.com/buildd-ai/buildd/compare/v0.36.0...v0.36.1
[0.36.0]: https://github.com/buildd-ai/buildd/compare/v0.35.0...v0.36.0
[0.35.0]: https://github.com/buildd-ai/buildd/compare/v0.34.1...v0.35.0
[0.34.1]: https://github.com/buildd-ai/buildd/compare/v0.34.0...v0.34.1
[0.34.0]: https://github.com/buildd-ai/buildd/compare/v0.33.0...v0.34.0
[0.33.0]: https://github.com/buildd-ai/buildd/compare/v0.32.1...v0.33.0
[0.32.1]: https://github.com/buildd-ai/buildd/compare/v0.32.0...v0.32.1
[0.32.0]: https://github.com/buildd-ai/buildd/compare/v0.31.0...v0.32.0
[0.31.0]: https://github.com/buildd-ai/buildd/compare/v0.30.0...v0.31.0
[0.30.0]: https://github.com/buildd-ai/buildd/compare/v0.29.0...v0.30.0
[0.29.0]: https://github.com/buildd-ai/buildd/compare/v0.28.0...v0.29.0
[0.28.0]: https://github.com/buildd-ai/buildd/compare/v0.27.0...v0.28.0
[0.27.0]: https://github.com/buildd-ai/buildd/compare/v0.26.0...v0.27.0
[0.26.0]: https://github.com/buildd-ai/buildd/compare/v0.25.0...v0.26.0
[0.25.0]: https://github.com/buildd-ai/buildd/compare/v0.24.0...v0.25.0
[0.24.0]: https://github.com/buildd-ai/buildd/compare/v0.23.0...v0.24.0
[0.23.0]: https://github.com/buildd-ai/buildd/compare/v0.22.1...v0.23.0
[0.22.1]: https://github.com/buildd-ai/buildd/compare/v0.22.0...v0.22.1
[0.22.0]: https://github.com/buildd-ai/buildd/compare/v0.21.1...v0.22.0
[0.21.1]: https://github.com/buildd-ai/buildd/compare/v0.21.0...v0.21.1
[0.21.0]: https://github.com/buildd-ai/buildd/compare/v0.20.0...v0.21.0
[0.20.0]: https://github.com/buildd-ai/buildd/compare/v0.19.0...v0.20.0
[0.19.0]: https://github.com/buildd-ai/buildd/compare/v0.18.1...v0.19.0
[0.18.2]: https://github.com/buildd-ai/buildd/compare/v0.18.1...v0.18.2
[0.18.1]: https://github.com/buildd-ai/buildd/compare/v0.18.0...v0.18.1
[0.18.0]: https://github.com/buildd-ai/buildd/compare/v0.17.0...v0.18.0
[0.17.0]: https://github.com/buildd-ai/buildd/compare/v0.16.0...v0.17.0
[0.16.0]: https://github.com/buildd-ai/buildd/compare/v0.15.0...v0.16.0
[0.15.0]: https://github.com/buildd-ai/buildd/compare/v0.14.0...v0.15.0
[0.14.0]: https://github.com/buildd-ai/buildd/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/buildd-ai/buildd/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/buildd-ai/buildd/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/buildd-ai/buildd/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/buildd-ai/buildd/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/buildd-ai/buildd/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/buildd-ai/buildd/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/buildd-ai/buildd/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/buildd-ai/buildd/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/buildd-ai/buildd/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/buildd-ai/buildd/compare/v0.3.2...v0.4.0
[0.3.2]: https://github.com/buildd-ai/buildd/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/buildd-ai/buildd/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/buildd-ai/buildd/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/buildd-ai/buildd/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/buildd-ai/buildd/releases/tag/v0.1.1
