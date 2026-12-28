# Claude Agent SDK Ecosystem Research

**Last updated**: 2026-12-28
**Previous scan**: 2026-12-21
**Current SDK version in Buildd**: `^0.3.358` (apps/runner; npm `latest` 0.3.358 Dec 24). No lag. Not declared in packages/core.

> **Note**: For SDK feature details and integration status, see [sdk-reference/](sdk-reference/).

---

## Dec 28 scan (Dec 22 – Dec 28)

TypeScript SDK 0.3.355–0.3.358 (Dec 22–24; 0.3.358 is npm latest). 0.3.355–358 are parity-only. Buildd pin already `^0.3.358` (Renovate bump, #6329): no lag, so last week's "bump" recommendation is done. Also landed on dev: `@openai/codex-sdk ^0.180.0`, `@opentelemetry/instrumentation ^0.303.0`, bun 1.5.0 Docker tag. Community repos not re-scanned (holiday week, low signal).

0.3.354 changelog (published last week, now readable):
- `stoppedByMessage` on Grep/Glob output; `timedOut` true for interrupted search.
- Fixed `query()` ending before a just-woken background subagent reported (lost answers).
- Fixed string-prompt `query()` killing background subagents/workflows after 10 min while a scheduled wakeup pends (queries with `hooks` or SDK MCP servers keep that limit; the runner uses hooks, so it still applies).
- Fixed `outputFormat` returning no `structured_output` when `agent` has a `tools` list.
- Reverted 0.3.353's SubagentStop-blocks-structured-output; use a `PreToolUse` hook on `StructuredOutput`.
- `persistSession: false` now deletes a background task's `output_file` on normal exit: read it before the session ends.
- Google Cloud Agent Platform `fastMode` sessions now default to Opus 5.6 fast.

### Recommendations
1. Check whether the runner relies on a background task `output_file` after the session ends while `persistSession: false` (0.3.354). Low.
2. Still open: `SDKAPIRetryMessage.usage_limit` for oauth plan-wall handling; options-copy audit (0.3.349); `acceptEdits`/`mv` headless check.

---

## Dec 21 scan (Dec 15 – Dec 21)

TypeScript SDK 0.3.348–0.3.354 (npm `latest` 0.3.353 Dec 18, `next` 0.3.354 Dec 21). Source: SDK CHANGELOG + npm publish times. Community repos not re-scanned. Buildd pin ^0.3.351 (lock 0.3.351): the Dec 14 bump recommendation was applied. The peer swap to `@modelcontextprotocol/server` has NOT shipped: 0.3.354 still peers `@modelcontextprotocol/sdk ^1.29.0`.

| Version | Change |
|---------|--------|
| 0.3.353 | `result` no longer empty when reply switches to a fallback model; whitespace-only `systemPrompt`/`prompt` no longer 400s every turn; `interrupt()` now ends a running Bash command / MCP wait; PreToolUse-deferred calls get a `tool_result` "not run"; `SubagentStop` hooks can block `SubagentHandback` subagents; `setMcpServers()` stale-tool fixes; `auto` mode shows Claude the block rules and `disallowedTools` patterns; `openBlockers` on TaskUpdate result |
| 0.3.352 | `result` now holds the whole final reply, not just the last text block (or nothing after thinking); resumed sessions no longer lose earlier turns; `SESSION_NOT_FOUND` code on rename/tag/deleteSession; subagents stopped by `TaskStop`/`maxBudgetUsd` no longer told the user refused; `setMcpServers()` rejects empty `type`; `subscriptionType` shows "Claude subscription" for unknown plans |
| 0.3.349 | `query()`/`startup()`/`prewarm()` **copy options at call time** (later mutation of `mcpServers`/`agents`/settings not sent); already-aborted `abortController` starts no process; `setMcpServers()` returns per-server errors instead of ending the session; commands starting with long `sleep` run and background at timeout; `CLAUDE_CONFIG_DIR` sessions refuse cross-config inbound messages unless `crossSessionInbound: 'accept'` |
| 0.3.348 | `attachments` on `UserPromptSubmitHookInput`; `usage_limit` (`rate_limit_type`, `resets_at`) on `SDKAPIRetryMessage` under `CLAUDE_CODE_RETRY_WATCHDOG`; AskUserQuestion `replied_in_chat` waits up to 10s |
| 0.3.350, 0.3.351, 0.3.354 | parity-only (0.3.354 changelog not yet published at scan time) |

### Relevance to Buildd
- `result` fixes (0.3.352/0.3.353) improve the runner's summary capture; any workaround that falls back to last assistant text can be revisited.
- `interrupt()` now reliably ends Bash/MCP waits: helps runner stop/abort paths.
- Options-copy semantics (0.3.349): confirm the runner never mutates `mcpServers`/`agents` after calling `query()` expecting it to take effect (use `setMcpServers()`).
- `usage_limit` on API-retry messages is a clean signal for plan-wall handling of `oauth` runners without parsing error text.
- The `acceptEdits` + `mv` canUseTool check from Dec 14 remains unverified.

### Recommendations
1. Bump to ^0.3.353 (low): result/interrupt fixes, no breaking changes seen. Low risk.
2. Surface `SDKAPIRetryMessage.usage_limit` in the runner's rate-limit handling. Low-medium.
3. Audit post-`query()` mutation of option objects (0.3.349). Low.
4. Still open: `acceptEdits`/`mv` headless check; `settingsDelivery: 'initialize'`; v2 MCP peer swap watch.

---

## Dec 14 scan (Dec 8 – Dec 14)

TypeScript SDK 0.3.338–0.3.347 (npm `latest` 0.3.346, Dec 11; `next` 0.3.347, Dec 14). Source: SDK CHANGELOG + npm publish times. Community repos not re-scanned. Buildd pin ^0.3.341 (lock 0.3.341): the Dec 7 bump recommendation was applied, now 5 patches behind.

| Version | Change |
|---------|--------|
| 0.3.346 | `sandbox.allowNewRepositories`; Read tool `part`/`notText` output fields; prompt streams and `streamInput()` now throw `TypeError` on control messages (ends the `query()`); `sandbox` option: inline `settings` `filesystem.disabled` ignored when `credentials.files` listed; `supportedCommands()`/`slash_commands` reordered; fixes: `context: fork` skills at maxTurns, MCP `tools/list_changed` without declared capability, `sessionStore` resume after login expiry, `SpareProcess.claim()` busy |
| 0.3.345 | `settingsDelivery: 'initialize'` (needs Claude Code 2.1.327+); leaving it unset is **deprecated** (future default `'initialize'`, older CLIs need `'argv'`); `/testing` alpha entry with `runSessionStoreConformance`; `model`/`context_window` on `BaseHookInput`; passing `assistant`/`compact_boundary` into a prompt stream/`streamInput()` deprecated; tool calls after `AskUserQuestion` in same reply get skipped result; `setModel()` race fix |
| 0.3.341 | `customHeadersHelper` setting; Linux/WSL sandbox-cannot-start warning; one invalid `agents` entry no longer drops all agents; `plugin_errors` in init also lists missing managed plugins |
| 0.3.340 | `lockedEffortLevel` setting; `acceptEdits` no longer covers `mv` (goes to `canUseTool`); **deprecation: peer `@modelcontextprotocol/sdk` (v1) replaced by `@modelcontextprotocol/server ^2.3.0` in a 0.3.x release 7+ days later** (possible from ~Dec 15); `createSdkMcpServer().instance` becomes v2 type |
| 0.3.339 | `askWhenAutoModeCannotCheck` option; partial streamed text kept as assistant message with `aborted: true` |
| 0.3.338, 0.3.342-344 | parity-only |

### Verified against code
- `apps/runner/src/own-branch-rewrite-tool.ts:88` uses `createSdkMcpServer`/`tool()`. Arguments are unchanged by the v2 peer swap, but `@modelcontextprotocol/sdk` is not declared in apps/runner/package.json (only apps/web has it), so the runner gets it only via the SDK peer.
- `workers.ts:5091` runs `permissionMode: 'acceptEdits'` for non-bypass sessions: after 0.3.340, `mv` goes to `canUseTool`. Check the runner's handling does not hang a headless session.
- `claude-backend.ts:84` already documents the streamInput/stdin-close behaviour; no control messages or `assistant`/`compact_boundary` are sent into the stream as far as grep shows.
- No `settingsDelivery` use in runner: deprecation warning only.

### Recommendations
1. Bump to ^0.3.346 (low-medium), separately from the v2-peer release; read that changelog first and declare the MCP package explicitly in apps/runner if anything imports it. Medium.
2. Verify `acceptEdits` + `mv` under canUseTool in headless sessions. Medium.
3. Set `settingsDelivery: 'initialize'` once the bundled CLI is confirmed >= 2.1.327. Low.
4. Use `runSessionStoreConformance` if the runner gains a SessionStore adapter. Low.
5. Carried open items from Dec 7 remain open.

---

## Dec 7 scan (Dec 1 – Dec 7)

TypeScript SDK 0.3.333–0.3.337 (npm latest 0.3.337, Dec 4). Source: SDK CHANGELOG + npm publish times. Community repos not re-scanned. Buildd pin ^0.3.336 (lock 0.3.336), one patch behind.

| Version | Change |
|---------|--------|
| 0.3.337 | **Auto mode: a run with an action it could not check now ends `is_error: true` and throws** (opt out `CLAUDE_CODE_DISABLE_UNCHECKED_ACTIONS_ERROR=1`); `auto_mode_unchecked` in `permission_denials`; failed `rewindFiles()` error no longer prefixed "Failed to rewind: "; `task_notification` `reason: "unfinished_at_resume"` + `task_type`; `api-request-route` transcript entries |
| 0.3.336 | `config` in `PermissionDecisionClassification`; `query()` now throws with error text for background-agent failure after failed turn; Remote Control upload retry fix |
| 0.3.335 | `Interrupt` hook event; `utilization_precise` in `get_usage`; Agent tool `tool_use_result.content` no longer lists subagent tools; Read PDF results come from `tool_result`, not `file.outputDir` |
| 0.3.334 | `duration_ms` on shell `task_notification`; new startup_failure_reasons (`consumer_terms_*`, `resume_target_not_found`); `SYSTEM_PROMPT_DYNAMIC_BOUNDARY` cache fix on non-first-party providers; auto-compact default near 400K on 1M models (`autoCompactWindow` under `modelSettings` to keep 1M); in-process MCP request-id collision fix |
| 0.3.333 | **Breaking**: `mcpServersDelivery` default `'initialize'` (Claude Code < 2.1.326 needs `'argv'`); `description` on `tool_progress`; `getSubagentMessages()` parallel-tool fix |

### Verified against code
- No `mcpServersDelivery` use in apps/runner/src; runner uses the bundled CLI, so the 0.3.333 default is not a concern.
- `rewindFiles()` at apps/runner/src/recovery.ts:140: the error message format changed in 0.3.337; check nothing matches on the "Failed to rewind:" prefix.
- claude-backend.ts:161 reads `permission_denials` by tool name; `auto_mode_unchecked` entries will appear there, and a throwing run is possible if auto mode is used.

### Recommendations
1. Bump to ^0.3.337 (low risk). 
2. If auto mode is used by runner sessions, handle the new is_error/throw for unchecked actions or set the opt-out env var deliberately. Medium.
3. Surface `duration_ms`/`description` from task_notification/tool_progress in the dashboard. Low.
4. Carried open items from Nov 16/23/30 remain open.

---

## Nov 30 scan (Nov 24 – Nov 30)

TypeScript SDK 0.3.331–0.3.332 (npm latest 0.3.332, Nov 24). Source: SDK CHANGELOG + npm publish times. Community repos not re-scanned (quiet week). Buildd is already on 0.3.332.

| Version | Change |
|---------|--------|
| 0.3.332 | **Type break**: `Query.setPermissionMode()` resolves `{ mode }` or `undefined` (was `void`); `tool_result_meta[].rewritten_by_plugin`; new `PreSkillShellCommand` hook event; auto-mode mid-turn user message fix |
| 0.3.331 | `rewindFiles()` refuses under managed `fileCheckpointingEnabled: false`; `task_notification.output_file` now set for foreground subagents; `sideload_flags_disabled` startup_failure_reason; `processing_at` in `getCcrEvent()` |

### Verified against code
- No `setPermissionMode` use in apps/runner/src: the type change does not affect us.
- `rewindFiles()` is used in apps/runner/src/recovery.ts:140; it already goes through an error path, but a managed-policy refusal should surface as a clear recovery failure, not a generic one.

### Recommendations
1. Handle the `rewindFiles()` managed-policy refusal explicitly in recovery.ts. Low.
2. Consider `PreSkillShellCommand` as a guard point for skill shell execution. Low.
3. Map `sideload_flags_disabled` into startup-failure diagnostics. Low.
4. Carried open items from Nov 16/23 remain open.

---

## Nov 23 scan (Nov 17 – Nov 23)

TypeScript SDK 0.3.326–0.3.330 (npm latest 0.3.330, Nov 20). Source: SDK CHANGELOG + npm publish times. Community repos not re-scanned. Buildd is already on 0.3.330.

| Version | Change |
|---------|--------|
| 0.3.330 | `settings_not_in_effect` informational warning (invalid `settings`/settings file); **`query()` now throws if `settings` is an unparseable JSON string**; fix SDK MCP tool result lost/swapped on reconnect overlap; fix `CLAUDE_ENV_FILE` vars not reaching Bash with `continue` |
| 0.3.329 | `managed_hooks_not_loaded` warning; `permissions.workingDirectoriesExclude` setting; idle sessions release large tool-result data after 30s; macOS Keychain save failure now `invalid_request`/null status instead of 401 `authentication_failed` |
| 0.3.328 | **`onFailure: "block"` on `mcp_tool` hooks** (fail-closed); inline `agents` override same-named agents; `CLAUDE_CODE_DISABLE_DEFERRED_TOOL_RESUME` |
| 0.3.327 | **Breaking**: `query()/startup()/prewarm()` refuse unserializable options (circular/BigInt); hook options must be arrays. **Deprecated**: `createSdkMcpServer()` inside an agent's `mcpServers` (ignored with warning). SDK MCP request ids back to number; 0.3.326 reconnect fix reverted |
| 0.3.326 | `mcpServersDelivery: 'initialize'` (default `'argv'` deprecated, will flip); `getSessionInfo()` in `/core`; `managed_mcp_arrived` warning |

### Verified against code
- No `createSdkMcpServer` use under apps/ or packages/, and no `mcpServersDelivery` use: the 0.3.327 deprecation and 0.3.326 default flip do not affect the runner today.
- Pin and lockfile already at 0.3.330.

### Recommendations
1. **Settings strings**: 0.3.330 throws on an unparseable JSON `settings` string; confirm any runner path passing `settings` as a string is wrapped in the worker error path. Low.
2. **Watch the `mcpServersDelivery` default flip** (argv -> initialize); pin explicitly if the bundled CLI is ever older than the SDK. Low.
3. **Fail-closed hooks**: `onFailure: "block"` now exists for `mcp_tool` hooks as well as matchers; still the open candidate for path guards. Medium.
4. **Surface new `system/informational` warnings** (`settings_not_in_effect`, `managed_hooks_not_loaded`, `hook_no_verdict`) in worker logs. Low-medium.
5. Carried open items from Nov 16 remain open.

---

## Nov 16 scan (Nov 10 – Nov 16)

TypeScript SDK 0.3.320–0.3.325 (0.3.320 and 0.3.322/0.3.324 are parity-only). Source: SDK CHANGELOG + npm publish times (0.3.325 published Nov 13). Community repos not re-scanned. Buildd is already on 0.3.325.

| Version | Change |
|---------|--------|
| 0.3.325 | `archiveSession()`/`unarchiveSession()` + `archived` on session info; `refuseIfBusy` on `reloadPlugins()`; `system/informational` warning tagged `hook_no_verdict` when a PreToolUse hook can't run/answer/times out without refusing; `invalid_config_file` details on `config_file_invalid`; **fix: deny rules naming in-process SDK MCP tools/servers (or globs) now actually remove the tool**; **`sandbox` option no longer auto-approves sandboxed Bash unless `autoAllowBashIfSandboxed: true`**; read-only git in a foreign repo now goes through permission flow; `applyFlagSettings()` rejects settings that would discard the layer |
| 0.3.323 | `machinePolicy.didNotLoad` and `matchDeniedModels()` (alpha); `tool_progress` heartbeat during long hooks (`tool_use_id` starts `hook-`, `parent_tool_use_id` may name no tool); `CLAUDE_CODE_DISABLE_AGENT_PROGRESS_SUMMARIES`; fix `forkSession(upToMessageId)` at compaction; PreToolUse-allowed call whose permission check errors now goes to `canUseTool` (or is refused) |
| 0.3.321 | PreToolUse hook `ask`/`defer` ordering fixes; one `undefined` hook event no longer drops all hooks; queued subagent reports in auto mode share one model call (several results with `num_turns: 0`) |

### Verified against code
- `apps/runner/src/workers.ts` passes no SDK `sandbox` option (only its own isolation probe), so the 0.3.325 `autoAllowBashIfSandboxed` default change does not alter behaviour.
- No consumers of `session_writes_lost`, `startup_failure_reason`, `cacheCreationEphemeral*`, `hook_no_verdict` or `credential_expires_at` under apps/ or packages/ (unchanged from Nov 9: signals exist, none surfaced).

### Recommendations
1. **Heartbeat consumers**: `tool_progress` now fires for hooks with synthetic `hook-*` ids and possibly dangling `parent_tool_use_id`. Check the runner's tool_progress/activity handling does not assume a matching tool call. Low-medium.
2. **Auto-mode `num_turns: 0` results** (0.3.321): confirm result handling does not treat an empty `result` with `num_turns: 0` as a failure/completion when subagent reports are batched. Low.
3. **Deny rules for SDK MCP tools now enforced** (0.3.325): any role `disallowedTools` targeting in-process MCP tools previously leaked; re-test role tool restrictions. Low.
4. Still open from earlier scans: surface `session_writes_lost`, classify startup failure reasons, 5m/1h cache-write cost split, hook `onFailure: "block"` for path guards, `hook_no_verdict` as a fail-open signal worth logging. Watch only: `prewarm()` alpha, `mcp_task`, `archiveSession()`.

---

## Nov 9 scan (Nov 3 – Nov 9)

TypeScript SDK 0.3.317–0.3.319 (source: SDK CHANGELOG; community repos not re-scanned).

| Version | Change |
|---------|--------|
| 0.3.319 | MCP task support in SDK sessions (`CLAUDE_AUTO_BACKGROUND_TASKS=1` + streaming input → `mcp_task` background tasks); prewarm OTel count fix; `session_writes_lost` only sent on exit code 0; `deleteSession()` rejects `ENOTEMPTY` |
| 0.3.318 | `credential_expires_at` on result messages (when claude.ai sign-in ends); `config_file_invalid` startup failure reason; `agentProgressSummaries` waits up to 5m on cold cache; `PushNotificationInput.status` optional |
| 0.3.317 | Hook matcher `onFailure: "block"` (fail-closed hooks); `session_writes_lost` system message (disk/quota); `initialize_not_first` startup reason; `readFile()` `lossy` flag; **removed `file_unchanged` variant of `FileReadOutput`** (repeat Read returns content) |

### Verified against code
`grep` of apps/ and packages/ finds no consumers of `file_unchanged`, `startup_failure_reason`, `session_writes_lost`, or `cacheCreationEphemeral*`: the removal is safe, but none of the new signals are surfaced either.

### Recommendations
1. **Surface `session_writes_lost`** in worker failure classification: a full disk silently loses the transcript. Medium.
2. **Classify startup failure reasons** (`sandbox_required_unavailable`, `config_file_invalid`, `initialize_not_first`) as distinct, non-retryable-by-default errors instead of generic failures. Low-medium.
3. **`credential_expires_at`**: for oauth-authType runners, warn before the local login expires (read-only signal; consistent with no server-side custody). Low.
4. **Hook `onFailure: "block"`**: candidate for security-relevant hooks (path guards) so a crashing hook fails closed. Medium.
5. Carried: 5m/1h cache-write cost split (0.3.311); `blockWritesOutsideWorkingDirectories` worktree hardening; `prewarm()` alpha; `mcp_task` background tasks worth watching, not adopting.

---

## Nov 2 scan (Oct 27 – Nov 2)

TypeScript SDK 0.3.311–0.3.316 (0.3.313 not on npm as a separate publish). Source: SDK CHANGELOG + npm publish times. Community repos not re-scanned.

| Version | Change |
|---------|--------|
| 0.3.316 | `permissions.blockReadsExemptPaths` setting |
| 0.3.314 | `prewarm()` (alpha) on `/core`; `sandbox_required_unavailable` startup_failure_reason; `permissions.blockWritesOutsideWorkingDirectories`; fix: settings files outside `settingSources` no longer leak some settings |
| 0.3.312 | auto-mode settings (`autoMode`, `useAutoModeDuringPlan`, `disableAutoMode`); `unanswered` annotation on AskUserQuestion answers (only if init lists capability) |
| 0.3.311 | `ModelUsage.cacheCreationEphemeral5m/1hInputTokens` (cache-write split by TTL); min Node 18.14 |

### Recommendations
1. **Cost accuracy**: use the 5m/1h cache-creation split from 0.3.311 in cost accounting (1h writes are priced higher than 5m). Check `model-prices.ts` consumers. Medium.
2. **Handle `sandbox_required_unavailable`** startup failure reason explicitly in runner failure classification. Low.
3. **`blockWritesOutsideWorkingDirectories`**: candidate hardening for worker worktrees (workers must stay inside their worktree). Medium; evaluate.
4. Carried, still unverified: Sonnet 5.5 cache-read price in `model-prices.ts`; Haiku 5.5 `MODEL_MIN_CLI_VERSION` (don't guess); `context_usage` payload; `parent_task_id` attribution; `prewarm()` stays alpha — watch.
5. Bump follow-up: structured_output error handling (0.3.302) and fork-subagent default now ship with the pin; confirm plan tasks in workers.ts still behave.

---

## Oct 26 scan (Oct 20 – Oct 26)

TypeScript SDK 0.3.304–0.3.310 (from the SDK CHANGELOG summary only; `npm` is unavailable in the sandbox so publish dates/exact per-version split were not verified). Community repos not re-scanned.

| Theme | Change |
|-------|--------|
| MCP | Per-server timeouts; per-tool permission policies (`always_ask` / `always_deny`) on sdk MCP configs; per-server instruction token shares in context usage |
| Context | Structured `context_usage` payloads (replaces markdown-table parsing); stable row IDs |
| Packaging | New `@anthropic-ai/claude-agent-sdk/core` entry point (smaller bundles); browser bundle ~40% smaller |
| Startup | `prewarm()` and `SpareProcess.claim()` (alpha) — pre-spawned CLI process |
| Sessions | `sessionStore` transcript mirroring; transcript rows preserved on rewind |
| Subagents | `parent_task_id` / `agent_id` on messages; better background task lifecycle; subagent final-report isolation |
| Security | Sandbox credential masking for JWT, AWS SigV4, env vars; cross-session message hold-back for bypassed-permission sessions |
| Tools | Task-tracking tools default on only for Opus 4.0+/Sonnet 4.0+; other models must list them explicitly |

### Recommendations

1. **Bump `^0.3.290` → `^0.3.310`** (runner + core). Open three weeks; drift grows. Before bumping, check `apps/runner/src/workers.ts`: it reads `sdkMsg.structured_output` (~l.5973) and passes `outputFormat` (~l.5471) for plan tasks — 0.3.302 changed `structured_output` result handling to error; and fork subagents are now default-on (cost/context change). Verify with the existing worker tests.
2. **Task-tracking default change**: `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` is already set in workers.ts, so Haiku/other tiers should keep TodoWrite; low risk.
3. **`context_usage` structured payload**: use it for context-pressure telemetry rather than parsing text. Medium.
4. **`parent_task_id`/`agent_id`**: attribute subagent cost/activity per worker in the dashboard. Medium.
5. **`prewarm()`**: alpha; could cut worker start latency. Watch, don't adopt yet.
6. Carried (unverified this week): Sonnet 5.5 cache-read price $0.10/MTok in `model-prices.ts`; Haiku 5.5 entry in `MODEL_MIN_CLI_VERSION` (don't guess the floor); Agent-tool `effort`; `claude_code_version` gating.

---

## Oct 19 scan (Oct 13 – Oct 19)

TypeScript SDK 0.3.299–0.3.303 (0.3.297/298 not on npm). Community-repo trending was not re-scanned; see older sections.

| Version | Change |
|---------|--------|
| 0.3.303 | Parity with CLI 2.1.303 |
| 0.3.302 | Fork subagents enabled by default in SDK sessions; permission-mode defaults adjusted for third-party providers; results delivering output as `structured_output` now return errors |
| 0.3.301 | Per-tool permission policies on sdk-type MCP server configs; public exports of built-in tool names and legacy aliases; plugin folder loading/reload; model setting fixed at usage limits |
| 0.3.300 | Adaptive thinking standardized across model capabilities; background subagent reporting improved; browser bundle ~40% smaller |
| 0.3.299 | Optional `nextFireAt` on cron tool outputs; conversation rewind edge cases |

Source: SDK CHANGELOG summary (no dates in it; dates from npm publish times). Entries are summarized, not verified against the CLI changelog.

### Recommendations (this week)

1. **Bump SDK `^0.3.290` → `^0.3.303`** (runner + core, `bun install`). Carries over last week's 0.3.296 bump; now also brings adaptive-thinking standardization. Low effort, Medium-High priority. Review before bumping: (a) fork-subagents-on-by-default changes subagent context/cost behavior; (b) `structured_output` now errors — grep for consumers of `structured_output` / `outputFormat` in `apps/runner/src/workers.ts` first.
2. **Use SDK built-in tool-name exports (0.3.301)** instead of hardcoded tool-name lists in role `allowedTools` handling. Low.
3. **Per-tool permission policies on sdk MCP servers (0.3.301)** could replace some `canUseTool` logic for the in-process buildd MCP server. Medium; evaluate.
4. Still open from Oct 12: Sonnet 5.5 cache-read price ($0.10/MTok) in `model-prices.ts`, Haiku 5.5 CLI floor in `MODEL_MIN_CLI_VERSION` (do not guess the floor), Agent-tool `effort` param for cheap subagents, `claude_code_version` runtime gating.

---

## Archive: Oct 12 scan

### Status of last week's URGENT items (verified in code)

- **Sonnet 5.5 `thinking: disabled` 400 — FIXED.** `packages/core/model-thinking.ts` `rejectsDisabledThinking()` now matches `claude-(sonnet|haiku)-5-5`; `MODEL_MIN_CLI_VERSION` has `claude-sonnet-5-5: 2.1.284`.
- **TodoWrite/Task tools missing on newer models — FIXED.** `apps/runner/src/workers.ts` (~line 4130) sets `CLAUDE_CODE_ENABLE_TODO_TOOLS = '1'` in the spawn env. Closes a 6-scan-old item. Residual: confirm via a worker `system/init` tools list / `get_usage_stats` histogram that `TodoWrite` now appears.
- **SDK pin** moved 0.3.280 → 0.3.290, past the 0.3.284 Sonnet 5.5 CLI floor.
- **GitSpawn ultrareview variant**: still no explicit confirmation of a fix (CLI 2.1.292 adds an unrelated PreToolUse network-path-read bypass fix). Keep the verify-with-Anthropic action before using `/code-review ultra` on untrusted forks.

## This week's releases (Oct 6 – Oct 12)

TypeScript SDK 0.3.291–0.3.296; Python SDK 0.2.164–0.2.165; CLI 2.1.291–2.1.296.

| Item | Detail |
|------|--------|
| SDK 0.3.296 | `claude_code_version` in the initialize response (capability/version detection); MCP tool description cap raised 2,048 → 4,096 chars; permission answers parsed consistently live vs after restart |
| SDK 0.3.295 | Fixed streamed assistant text blocks losing `citations` |
| SDK (all) | Native-binary distribution via per-platform optional deps; `sessionStore` for external session persistence |
| CLI 2.1.296 | Haiku 5.5 support (1M context); Sonnet 5.5 cache-read price lowered to $0.10/MTok (from $0.20); headless `UserPromptSubmit` hook fix (could end sessions or skip prompts); no first-turn wait on slow MCP servers; default MCP protocol negotiation 2026-07-28; PostToolUse hooks now apply updated MCP tool output; remote MCP servers reconnect after 15s+ outages |
| CLI 2.1.295 | `onFailure: "block"` for command/HTTP hooks |
| CLI 2.1.292 | `effort` parameter on the Agent tool (per-subagent effort); security fix for PreToolUse hook bypass on network path reads |
| CLI 2.1.290 | `serverToolUses` exposed (advisor tool calls); subagent thinking / prompt-cache loss fix; dangerous `rm` in script contexts now blocked |

Limitation: the CLI changelog is very large and only the first ~100K chars were read; entries are summarized from that portion and the SDK changelog summary. Community-repo trending was not re-scanned this week; see prior sections for the project list.

## Recommendations (this week)

1. **Bump SDK `^0.3.290` → `^0.3.296`** (runner + core, then `bun install`). Gains: headless `UserPromptSubmit` hook fix, Haiku 5.5, `claude_code_version` for capability gating, MCP reliability. Effort: Low. Priority: Medium-High.
2. **Update static cache-read price for Sonnet 5.5** to $0.10/MTok in `model-prices.ts` (cold-start fallback only; live catalog already preferred). Low.
3. **Add Haiku 5.5 to `MODEL_MIN_CLI_VERSION`** once its floor is confirmed (>= the CLI that introduced it; do not guess). Low.
4. **Use the Agent-tool `effort` parameter** (2.1.292) in role configs for cheap subagents (Researcher/Explore) to cut cost. Medium.
5. **Consider `onFailure: "block"` hooks** (2.1.295) for fail-closed policy hooks (e.g. path-claim checks). Low.
6. **Use `claude_code_version` from the init response** to replace/verify the static CLI floor table at runtime. Medium.

---

## Archive: previous scan (2026-10-06)

## ⚠️ URGENT: Active Items

### ~~August 5, 2026: Claude Opus 4.1 API Retirement~~ — DONE

### ~~August 17, 2026: Legacy Workbench + Experimental Prompt APIs Retired~~ — DONE

### ~~August 31, 2026: Sonnet 5 Pricing Sunset~~ — CANCELLED (GOOD NEWS)

**Sonnet 5 pricing permanently frozen at $2/$10/MTok (announced August 10, 2026).** The scheduled September 1 reversion to $3/$15 will not occur. Any billing alerts or role card estimates set against the higher rate can be removed — the intro rate is now the standard rate. Note: the new tokenizer still generates ~30% more tokens for the same text vs Sonnet 4.6, so effective costs may still be higher even at frozen prices.

### September 1, 2026: Cache-read pricing cut 75% ($1.00 → $0.25/MTok) — 🔧 RESOLVED ARCHITECTURALLY (verified in code, Sep 21)

Flagged as overstated ~4x for three straight scans (Sep 7, Sep 14). This week's code inspection found it's no longer the live-path problem it was: commit `de547e7e` (Sep 4, "resolve tiers from a keyless live catalog") added `packages/core/model-catalog.ts`, which sources real-time pricing — including `cacheRead` — from OpenRouter's public `/api/v1/models` endpoint (`priceFromCatalog`, `model-catalog.ts:183`) and prefers it over the static table everywhere `priceForModel()` is called. The static fallback in `model-prices.ts:42` still hardcodes the stale `cacheRead: 1` for the `fable` tier, but it's now only consulted when the catalog hasn't loaded yet (runner cold start) — not the steady-state figure feeding budget forecasts. Residual action: update the one-line static constant to `0.25` for cold-start accuracy, but this is no longer urgent — downgraded out of URGENT this week, tracked as a low-priority cleanup in Recommendations.

### 🚨 NEW (Oct 6): Claude Sonnet 5.5 rejects `thinking: disabled` — Buildd's thinking guard doesn't know about it

Sonnet 5.5 (`claude-sonnet-5-5`, GA September 28, default Sonnet as of CLI 2.1.284) returns **400 on `thinking: { type: "disabled" }` at every effort level**; the replacement is the new `between_tools` thinking type (thinking only between tool calls; valid only up to `high` effort — `xhigh`/`max` + `between_tools` is also a 400). Verified in code this week: `packages/core/model-thinking.ts:30` `rejectsDisabledThinking()` matches only `/claude-(fable|mythos)/`, and the effort-gated branch at `:46–47` matches only `claude-opus-5`. **A workspace or task with `thinking: disabled` configured that routes to Sonnet 5.5 will 400 on every turn**, the same failure mode that file's own comment describes for Fable before it was added. Fix: add `sonnet-5-5` (and plausibly the whole `5-5` family incl. the announced Haiku 5.5) to `rejectsDisabledThinking`, with a regression test in the existing model-thinking tests. Second, related gap: `packages/core/model-capability-requirements.ts` `MODEL_MIN_CLI_VERSION` has no `claude-sonnet-5-5` entry, while the runner's locked CLI (2.1.280) predates the CLI that shipped Sonnet 5.5 (2.1.284) — the exact-floor value is **unverified** (no source states it; confirm from the API's own "requires version X" 400 text before adding) but the SDK bump in Recommendations closes the gap regardless. Effort: Low. Priority: **High**.

### 🚨 ACTIVE NOW (6th straight scan): TodoWrite/Task-tools missing on Sonnet 5 / Fable / Opus 4.8+ workers — now backed by usage data

**New evidence this week (Oct 6), not just a grep**: buildd's own `get_usage_stats` tool histogram for the last 7 days (exact per-task histograms) records **no `TodoWrite`, `TaskCreate`, `TaskUpdate` or `TaskList` calls at all** across the workspace's workers, while far rarer built-ins (`TaskStop`, `Monitor`, `ScheduleWakeup`, `AskUserQuestion`) all appear. That is consistent with the tools being absent from the worker toolset, not merely unused. Note `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` is set (`workers.ts:3753`, comment claims it provides TaskCreate/Update/List) — the histogram suggests it does not, at least not for the lead session. Also relevant: SDK v0.3.286 fixed "foreground subagents sometimes not receiving the task-tracking tools listed in `tools` or `allowedTools`", so the fix should be paired with the SDK bump. Verify by reading one worker's `system/init` `tools` list before and after.

Unresolved across **five** consecutive weekly scans now (Aug 24, Sep 7, Sep 14 as a pre-condition to check before bumping; Sep 21 and this week as an active production bug after the bump happened anyway without it). Re-confirmed by grep this week (Sep 28): `apps/runner/src/workers.ts` still has zero hits for `CLAUDE_CODE_ENABLE_TODO_TOOLS`, and still never explicitly lists `TodoWrite`/`Task*` in `tools`/`allowedTools`. The SDK pin has since moved to `^0.3.280` (from `^0.3.272` last week) — further past the `v0.3.233` threshold, not closer to it. **Every Buildd worker running Opus 4.8+, Sonnet 5, Fable 5/5.1, or Mythos is still silently missing todo/task-tracking tools, one week further into production than last scan.** Fix: set `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` in the worker spawn env in `apps/runner/src/workers.ts` (near where `allowedTools` is built, ~line 3348–3817). Effort: Low. Priority: **Highest — this is now the fifth report of the same one-line fix.**

### GitSpawn (CVE-2026-55607) — `ultrareview` variant re-checked this week, still no confirmed fix

Re-verified this week (Sep 28) rather than carried forward blind: no new source found confirming the second, `claude ultrareview`-path GitSpawn variant has been patched. The primary `core.fsmonitor`/worktree-confusion path (versions 2.1.38–2.1.162) remains fixed in **2.1.163**, long superseded by Buildd's current CLI (2.1.283 head, 2.1.280 pinned). The **ultrareview-path variant** was last confirmed exploitable on **2.1.252** at its Sept 1–2 disclosure ([The Hacker News](https://thehackernews.com/2026/09/malicious-git-configs-can-make-claude.html); [shattered.io](https://shattered.io/gitspawn-ai-coding-agent-vulnerability-2026/)) and no vendor changelog entry between then and CLI 2.1.283 (this week's head — five releases checked this week alone, none mentioning GitSpawn, ultrareview, or a related git-config sink) claims to address it. That's now **four weeks with no confirmation either way**. **Oct 6 update**: CLI 2.1.284–2.1.290 shipped a large batch of `/ultrareview` *upload* hardening — credential files with a colon before the extension no longer included (2.1.285), unfiltered upload for git filter drivers named `unset`/`unspecified` fixed (2.1.290), `core.worktree`/`core.longpaths`/`core.safecrlf` handling, git ≥2.31 required with working-tree-snapshot uploads (2.1.285). None names GitSpawn or the CVE, and these are exfiltration/upload fixes rather than the config-driven execution sink — still five weeks without explicit confirmation. Buildd's own `/code-review ultra` command invokes exactly this path against exactly its threat model (reviewing untrusted PR content). Action unchanged: before relying on `/code-review ultra` against a PR from an untrusted fork or branch, confirm current patch status with Anthropic support directly rather than assuming changelog silence means fixed. Effort: Low (verification). Priority: High — security, and the silence itself is now the notable data point.

---

## SDK Releases (September 29 – October 6, 2026)

7 CLI releases (v2.1.284–v2.1.290), 7 TypeScript SDK releases (v0.3.284–v0.3.290), 3 Python SDK releases (v0.2.161–v0.2.163, bundling CLI up to v2.1.286). v2.1.290 alone is one of the largest changelogs of the year (well over a hundred entries).

### TypeScript SDK v0.3.284 – v0.3.290

| Version | Key Changes |
|---------|-------------|
| **v0.3.284** (Sep 28) | `getSettings().applied.ultracodeAvailable/ultracodeRequested`; `applyFlagSettings({ ultracode: true })` now keeps the current effort instead of jumping to `xhigh`; fixed `query()` closing stdin before a follow-up turn woken by a finished background agent ("Stream closed" in hooks/`canUseTool`/SDK MCP — the TS twin of last week's Python v0.2.160 fix); Elicitation hook `{ decision: 'block' }` now honoured; first turn waits up to 2s for MCP servers named in `allowedTools` even with `CLAUDE_CODE_MCP_STARTUP_WAIT_MS=0` |
| **v0.3.285** (Sep 29) | `allowedProviders` in `Settings` + `provider_not_allowed` startup failure reason; **Bash/PowerShell `timeout` now bounds `run_in_background` commands (default 30 min, max 2 h)** — previously ignored; `getSubagentMessages()` now includes messages a subagent read; `rewind_conversation` stops backgrounded MCP calls |
| **v0.3.286** (Sep 30) | **Fixed foreground subagents not receiving task-tracking tools listed in `tools`/`allowedTools`**; **behaviour change: an omitted `permissionMode` is now left to Claude Code** (settings `defaultMode` applies; on third-party providers or telemetry-off the session starts in `auto`) — pass `permissionMode` explicitly to keep manual approvals; `sdk_mcp_manifests` / `sdk_mcp_tools_list_changed` capabilities; an SDK MCP tool whose schema can't convert is now dropped with a warning instead of emptying the server; `toggleMcpServer()` fixes for `createSdkMcpServer()` servers; a priority `now` message backgrounds running work and joins the turn instead of stopping it |
| **v0.3.287** (Oct 1) | Remote-session latency fields on the success result; clear "OAuth token revoked" error text; MCP `structuredContent` over ~1M JSON chars omitted with `structuredContentOmitted: true`; `commands_changed` no longer arrives before `init` |
| **v0.3.288–289** | Parity bumps only |
| **v0.3.290** (Oct 5) | WebFetch `offset` input for paging long pages (CLI also stops silently truncating at 100K chars); `toolAliases` fixes for wildcard deny/ask rules; `includePartialMessages` streams always end with `message_stop`; `resume_reason`/`user_message_uuid(s)` set on turns a restarted worker resumes |

### Python SDK v0.2.161 – v0.2.163

CLI bundle bumps only (2.1.284 → 2.1.286). v0.2.163's CI note is telling: Anthropic had to **pin the model for their own issue-triage job because the CLI's new default model (Sonnet 5.5) broke it** — a small public example of the same default-model-shift risk flagged for Buildd below.

### CLI v2.1.284 – v2.1.290 (highlights relevant to headless/SDK workers)

| Version | Key Changes |
|---------|--------------|
| **v2.1.284** (Sep 28) | **Claude Sonnet 5.5 becomes default Sonnet** (1M context, $2/$10); `/mcp reconnect all`; fixed Agent SDK crash on malformed image `source`; fixed MCP tools failing while a server reconnects in a resumed session |
| **v2.1.285** (Sep 29) | `CLAUDE_CODE_DISABLE_WEB_FETCH`; `allowedProviders` managed setting; `CLAUDE_CODE_NONSTREAMING_TIMEOUT_RETRIES`; background Bash/PowerShell timeout (30 min default, 2 h max); `claude -p` starts in auto mode when no mode configured; **MCP server name `widgets` is now reserved** (checked: Buildd ships no MCP server by that name); many `/ultrareview` upload-hardening fixes |
| **v2.1.286** (Sep 30) | Fixed `--resume`/`--continue` losing turns after a parallel tool-call batch; fixed every turn failing when the API refuses the default/alias model; API retry limit now covers the whole model call; `--bare` connects only named MCP servers |
| **v2.1.287** (Oct 1) | **Claude Mods** (in-process JS/TS plugins that can rewrite prompts, intercept/answer tool calls, and redraw UI) + built-in "You should know" side-agent mod; fixed tool heartbeats not reaching the SDK during stalled streams; fixed `claude -p`/SDK repeating model fallback after a mid-reply switch; `alwaysLoad: false` MCP servers now defer *all* tools to tool search; whole-tool Bash allow rules now prompt for sensitive-file writes |
| **v2.1.288** (Oct 2) | **Mid-response API timeouts: non-interactive sessions continue from the partial reply**; background-command time limit applies to unattended sessions only (i.e. SDK workers); fixed agent teams' spawned agents ignoring their own prompt/tools/effort; fixed dangerous `rm` inside `bash -c` running unprompted; fixed path-scoped rules/nested CLAUDE.md not loading on Write/Edit create; `/code-review --max-findings` |
| **v2.1.289** (Oct 3) | Mods stabilisation; `agent.spawn` for teammates |
| **v2.1.290** (Oct 5) | Huge reliability release: fixed **background subagents losing write/Bash access in a worktree**; fixed resumed subagents losing thinking + prompt cache; fixed headless `--json-schema` exiting non-zero on success; fixed mid-response model fallback discarding tool calls; fixed unbounded memory from large HTTP MCP responses; fixed Bash tool losing aliases/PATH after the first command; fixed self-hosted runner symlinked-worktree resume; `/claude-api managed-agents-onboard` |

---

## New Platform Features (September 29 – October 6, 2026)

### Claude Sonnet 5.5 GA (September 28) — breaking thinking change, see URGENT

Model id `claude-sonnet-5-5`; same list price as Sonnet 5 ($2/$10, $0.20 cache read, $2.50 cache write) but Anthropic claims 30%+ faster output and up to ~30% lower cost per task through fewer tokens; Terminal-Bench 4.0 70.6%. Haiku 5.5 is announced for "the coming weeks". **Buildd impact verified in code**: (a) `model-prices.ts` `id.includes('sonnet-5')` already prices `claude-sonnet-5-5` at the correct $2/$10 row (by luck of substring matching — worth an explicit test); (b) the thinking guard does *not* cover it (URGENT); (c) no CLI floor entry, and the locked CLI predates it (URGENT). Because Sonnet 5.5 became the CLI's *default* Sonnet, any Buildd path that passes the `sonnet` alias rather than a pinned id switches models on SDK bump — Anthropic's own Python SDK CI broke this exact way.

### Claude Mods (CLI v2.1.287, October 1)

In-process TypeScript/JavaScript handlers that chain like middleware over Claude Code events: observe, rewrite (e.g. change a Bash command), or answer a tool call without running it; they can also redraw UI and route a request to a different model. Distinct from hooks (out-of-process), skills (instructions) and MCP (external tools). **Relevance for Buildd**: mods are the first first-party mechanism that could replace parts of Buildd's runner-side guardrails (e.g. `applyPrMutationDeny`, cbm enforcement) with in-process policy that also covers subagents. Coverage reporting so far is interactive-only; whether mods load under `-p`/SDK is undocumented — verify before designing around it. Also a new *risk* surface: a mod "runs with your full user permissions", so a repo-shipped mod in an untrusted PR branch is a GitSpawn-shaped concern for reviewer workers. Effort: Low (investigation). Priority: Medium.

### `permissionMode` default change (TS SDK v0.3.286) — verified not applicable

Omitting `permissionMode` now defers to Claude Code, which on third-party providers or telemetry-off starts in `auto`. Checked: `apps/runner/src/workers.ts:3854` always passes `bypassPermissions` or `acceptEdits` explicitly. No action.

### Background-command timeout now enforced (v0.3.285 / CLI 2.1.285, scoped to unattended sessions in 2.1.288)

`run_in_background` Bash commands now stop at their `timeout` (default 30 min, max 2 h) in unattended sessions — exactly Buildd's worker shape. Workers that background a long build/test/integration run and poll it with `Monitor` will see it stopped at 30 min unless they pass a larger `timeout`. Low risk today (most runs are short), but a silent behaviour change on the next SDK bump; mention it in the worker prompt/skill if long background jobs are common.

---

## Anthropic Business News (September 29 – October 6, 2026)

### IPO: timeline slips to mid-November; investor day October 14

Reporting this week moves the expected listing from October to **as early as mid-November**, with marketing beginning the week of November 9 and a pre-IPO investor day on October 14; banks reported as Morgan Stanley, Goldman Sachs and JPMorgan; valuation chatter still up to ~$2T. Informational only — no Buildd action.

---

## New Ecosystem Projects (Since September 28, 2026)

GitHub trending on Oct 3 was dominated by agent skills, harness optimizers and multi-agent orchestration tools (reported as 10 of the top 15).

| Project | Stars (approx.) | Description |
|---------|-------|--------------|
| **obra/superpowers** | ~295K | Still the top agentic-skills framework; steady ~+2.5K/week (292.4K → ~295K), same pace as last scan |
| **mattpocock/skills** | ~275K | One developer's personal `.agents` directory published as a skills repo |
| **ECC** | ~272K | "Harness optimizer" — skills + instincts + memory + security bundled |
| **ponytail** | ~153K, fastest-growing | "Think like the laziest senior dev" anti-over-engineering skill |
| **caveman** | ~109K | Token-compression proxy claiming ~65% input reduction |
| **Agent-Reach** | ~90K | Zero-API-fee web browsing for agents |
| **ComposioHQ/agent-orchestrator** | — | Supervises teams of coding agents from planning to merge across 25+ harnesses (Claude Code, Codex, …); desktop/web/mobile/cloud — the closest new direct competitor to Buildd's coordination model |

**Ecosystem trend**: the community is converging on *harness-level* products (skills + memory + guardrails + orchestration in one bundle) rather than single-purpose tools — and Anthropic's Mods launch moves the same direction first-party. Buildd's differentiation (server-side coordination, PR lifecycle, mission/review loop) is orthogonal to harness tuning, but "anti-over-engineering" and token-compression skills are cheap experiments to try via a role skill.

---

## Recommendations for Buildd

### This Week (October 6, 2026)

**#1 — 🚨 NEW: Add Sonnet 5.5 to the `thinking: disabled` guard** — `packages/core/model-thinking.ts:30`. Regression test first (Sonnet 5.5 + `disabled` must be stripped at every effort). Consider matching the `5-5` family generically so Haiku 5.5 doesn't repeat this. Effort: Low. Priority: **High** (hard 400 on every turn for affected workspaces).

**#2 — 🚨 Bump SDK pin `^0.3.280` → `^0.3.290`**, now with real reasons rather than routine: CLI ≥2.1.284 for Sonnet 5.5; v0.3.284 stdin-closed-before-background-agent-turn fix ("Stream closed" in `canUseTool`/SDK MCP — Buildd uses both); v0.3.286 task-tracking-tools-for-subagents fix; v2.1.288 mid-response timeout continuation; v2.1.290 background-subagent worktree write/Bash fix. Watch: v0.3.285 background-command timeout, v0.3.286 `permissionMode` default (n/a, verified), CLI default Sonnet → 5.5 (check nothing passes the bare `sonnet` alias expecting Sonnet 5). After bumping, record the measured Sonnet 5.5 floor in `MODEL_MIN_CLI_VERSION`. Location: `apps/runner/package.json`, `packages/core/package.json`. Effort: Low.

**#3 — 🚨 Fix TodoWrite/Task tools (6th scan) — now evidenced by Buildd's own tool histogram** — zero task-tracking calls in a week of workers (see URGENT). Set `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` in worker env next to `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS` (`workers.ts:3753`), ship with #2, then confirm via the next week's `get_usage_stats`. Effort: Low. Priority: High.

**#4 — Investigate Claude Mods under SDK/headless** — if mods load in `-p`, they are a candidate home for in-process worker guardrails; either way, decide whether reviewer workers must disable repo-shipped mods on untrusted branches. Effort: Low. Priority: Medium.

**#5 — GitSpawn `ultrareview` variant: still unconfirmed** (5th week) — lots of upload hardening shipped, nothing naming the CVE. Unchanged action. Priority: High — security.

**#6 — Add explicit price test for `claude-sonnet-5-5`** — currently correct only via `includes('sonnet-5')`; Haiku 5.5 pricing will need a row when it lands. Effort: Trivial.

**#7 — Try a cheap harness experiment** — e.g. register an anti-over-engineering or token-compression skill on one role and compare via `manage_experiments`/`get_usage_stats` (Bash dominates tool calls and code search dominates Bash, so compression of search output is where token savings would show). Effort: Low–Medium. Priority: Low.

### Still Relevant (From September 28, 2026)

**#8 — Evaluate `verbatimPrompts` for the task-description-to-prompt path** — re-checked: still zero references in `workers.ts`.
**#9 — Track the Claude Plugin Directory portal against a Buildd skill-quality gate.**
**#10 — Confirm the live model catalog resolved Opus 5.5 (and now Sonnet 5.5) to the expected tiers** — one `manage_model_tiers` list call.
**#11 — Trivial: Fable static fallback `cacheRead: 1` → `0.25`** — `packages/core/model-prices.ts:42`, re-checked: still `1`.

---

## SDK Releases (September 22 – September 28, 2026)

5 CLI releases (v2.1.279–v2.1.283), 5 TypeScript SDK releases (v0.3.279–v0.3.283), 4 Python SDK releases (v0.2.157–v0.2.160, bundling CLI up to v2.1.283 — Python has now closed the gap it opened three weeks ago and tracks the CLI head exactly).

### TypeScript SDK v0.3.279 – v0.3.283

| Version | Key Changes |
|---------|-------------|
| **v0.3.279** | Parity with CLI v2.1.279 (no changelog entries beyond version bump) |
| **v0.3.280** | `verbatimPrompts` option: prompts delivered exactly as written — no `@path` expansion, no slash-command dispatch, and (on current CLIs) no ambient attachments (requires CLI 2.1.248+, already satisfied); `fireReason` on task-notification `SDKMessageOrigin`; `readMcpResource()` (alpha) for MCP Apps `ui://` resources; unattended-retry (`CLAUDE_CODE_RETRY_WATCHDOG`) now emits `rate_limit_event` |
| **v0.3.281** | SDK package size cut nearly in half (`sdk.mjs` 1.47 MB → 0.97 MB); faster startup for in-process MCP servers; `Settings.attribution` type widened to `boolean \| {...}` — a breaking type change for any TS code narrowing `attribution.commit` |
| **v0.3.282** | New `@anthropic-ai/claude-agent-sdk/core` slim entry point (uses your own installed zod/MCP SDK instead of bundling); `prewarm()` + `SpareProcess.claim()` (alpha) — start a CLI process before its session/folder is known |
| **v0.3.283** | `plugin_errors` on `SDKSystemMessage` (names which `--plugin-dir` entry failed to load); stream-json output now surfaces mid-turn warnings/notices instead of dropping them; `set_max_thinking_tokens` semantics changed — omitting the field now leaves the budget unchanged, `null` resets it |

### Python SDK v0.2.157 – v0.2.160

| Version | Key Changes |
|---------|-------------|
| **v0.2.157** | CLI bundle bump to v2.1.276 only |
| **v0.2.158** | `verbatim_prompts` option (Python-side equivalent of the TS SDK's v0.3.280 feature above) — same untrusted-text protection, requires CLI 2.1.248+; bundles CLI v2.1.280 |
| **v0.2.159** | CLI bundle bump to v2.1.281 only |
| **v0.2.160** | Fixed follow-up turns failing after a background subagent — stdin was closing before the CLI reported `idle`; new `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS` (default 10 min) bounds the wait; bundles CLI v2.1.283 |

### CLI v2.1.279 – v2.1.283

| Version | Key Changes |
|---------|--------------|
| **v2.1.279** | No changelog entries surfaced beyond the version bump itself |
| **v2.1.280** (Sep 22) | **Claude Opus 5.5 GA** (`claude-opus-5-5`) — new default Opus model, 1M context, $4/$20/MTok ($0.20/MTok cache read); default model on Pro/Team Standard plans changed from Sonnet to Opus; fixed several auto-mode retry/denial loops; `CLAUDE_CODE_MAX_MCP_DESCRIPTION_LENGTH` env var |
| **v2.1.281** (Sep 23) | Auto mode's server-side classifier (introduced v2.1.278 for API/Enterprise/Bedrock/Vertex/Foundry/gateway) now also defaults on for **direct Anthropic API usage with telemetry off**; large batch of reliability fixes — indefinite retry loops, resumed-session message duplication/truncation, prompt-cache loss on MCP disconnect, `rm -rf` via command substitution running unprompted in auto mode |
| **v2.1.282** (Sep 24) | New `maxProseWidth` setting; `allowClaudeInChromeWithManagedMcp` managed setting; fixed every request failing 400 on undecryptable web-search results; fixed compaction refusal now retrying on a fallback model |
| **v2.1.283** (Sep 25) | `x-claude-code-prompt-id` gateway hint header (groups requests from one user prompt); `availableModelsMatch: "exact"` and `deniedModels` managed settings to lock down which models can run; `/doctor prompt-audit` — audits CLAUDE.md/prompts for stale model-name patterns; Windows PowerShell tool no longer permits deleting drive roots/home folders |

---

## New Platform Features (September 22–28, 2026)

### Claude Opus 5.5 GA (CLI v2.1.280, September 22) — verified auto-discovered by Buildd's live model catalog

Opus 5.5 succeeds Opus 5 as the default Opus model: 1M context window, $4/$20/MTok input/output, $0.20/MTok cache read (a 75% cheaper cache-read rate than Opus 5's $0.50). Also changed the default model on Pro/Team Standard plans from Sonnet to Opus.

**Verified this week, not just noted**: queried OpenRouter's public `/api/v1/models` endpoint directly (the same endpoint `packages/core/model-catalog.ts` reads, per the Sep 4 "keyless live catalog" architecture flagged as resolving the Fable cache-read staleness two scans ago). It already lists `anthropic/claude-opus-5.5` at `input: 0.000004` ($4/MTok) with 1M context — inside the `premium` price band (`$4–$8` per `TIER_PRICE_BANDS` in `model-catalog.ts`) and newer than the existing Opus 5 entry, so the catalog's documented "newest wins" rule should already be selecting it as the `premium` tier's resolved model with no deploy required. This is a real-world validation of that architecture actually working for a same-week model launch, not just a design claim. No action needed — worth a one-time practical confirmation (check `manage_model_tiers` action=list output, or a task claimed at `premium` tier, actually resolves to `claude-opus-5.5`) since this is the first new-model-launch week since the catalog shipped.

### Claude Plugin Directory submission portal (September 25)

Anthropic opened a public submission portal for the Claude plugin directory: developers on paid plans submit either a single remote MCP connector, or a plugin bundle (MCP servers + Agent Skills) hosted on GitHub, and get auto-validation, review-status tracking, and post-launch usage analytics once listed. This is Anthropic's first full first-party review/distribution pipeline for third-party skills/connectors — previously plugin discovery was informal (`/plugin install <plugin> --marketplace <source>`, community aggregator repos).

**Relevance for Buildd**: directly bears on the still-open "build a skill-quality gate" recommendation (`claude plugin eval`, flagged two scans ago) — there's now a real first-party review/analytics model to benchmark against instead of only a bare eval-runner CLI. Buildd's own skill/role system (`role-config.ts`, `workspaceSkills`, `register_skill`) still has no equivalent pre-enable validation or usage analytics. No code action this week; worth reading Anthropic's submission-portal review criteria as input to that design. Effort: Low (reading), Medium (if it informs new work).

### `verbatimPrompts` / `verbatim_prompts` (TS SDK v0.3.280, Python v0.2.158) — untrusted-text protection, not yet adopted by Buildd

New option on both SDKs: when set, a prompt string is delivered to the model exactly as written — no `@path` file expansion, no slash-command dispatch triggered by text inside the prompt. Explicitly positioned by Anthropic as protection against untrusted inlined text triggering unintended file reads or command execution.

**Relevance for Buildd**: checked this week — `apps/runner/src/workers.ts` has zero references to `verbatimPrompts`. Buildd constructs worker prompts from task titles/descriptions, which can originate from outside the claiming agent (dashboard input, API callers, GitHub-sourced content, another workspace's task creator) — exactly the untrusted-text shape this option defends against. If a task description contains a literal `@/some/path` or a string that looks like a slash command, current behavior is whatever the CLI's default expansion does with it. Worth evaluating whether to set this for the initial task-description prompt specifically (not necessarily for every in-session model turn). Effort: Low (single option, but needs a check for whether Buildd relies on `@path`/slash-command expansion working *intentionally* anywhere in the prompt-construction path before flipping it on everywhere).

### Auto mode server-side classifier expanded to direct API — confirmed not applicable to Buildd

CLI v2.1.281 expanded September 19's server-side auto-mode classifier default (API/Enterprise/Bedrock/Vertex/Foundry/gateway) to also cover **direct Anthropic API usage with telemetry off**. Last scan flagged "verify Buildd's eligibility" as an open recommendation; this week that was actually checked instead of carried forward again. `apps/runner/src/workers.ts:3348–3349` sets `permissionMode` to either `bypassPermissions` or `acceptEdits` — Buildd workers never run under Claude Code's `auto` permission mode at all, on either the API-key or OAuth auth path. **The server-side classifier billing change is not applicable to Buildd in its current worker-launch design, regardless of auth type.** Closing this recommendation out rather than re-listing it — see Recommendations below.

---

## Anthropic Business News (September 22–28, 2026)

### IPO: Nasdaq exchange formally selected, October target reaffirmed

Reporting mid-to-late September has Anthropic formally choosing Nasdaq over NYSE for its planned listing (a second consecutive high-profile win for Nasdaq after SpaceX's listing), still targeting an October 2026 debut with valuation chatter around $2T. New this week: a ~$15B revolving credit facility reportedly being finalized ahead of the roadshow, and reports that Nvidia is weighing an investment of roughly $10B in the offering. Annualized revenue reporting continues to cite north of $65B. No change to any prior Buildd recommendation — informational only, same as the last several scans.

---

## New Ecosystem Projects (Since September 21, 2026)

Quieter week than most recent scans — no major new entrant surfaced.

| Project | Stars | Description |
|---------|-------|--------------|
| **obra/superpowers** | ~292.4K (up from ~290K on Sep 21) | Growth has visibly slowed compared to the multi-thousand-star weekly jumps seen in August and early September; still the highest-star agentic-skills repo in the ecosystem. |

**Ecosystem trend this week**: marketplace/aggregator coverage continues to list incremental additions (a Vercel-authored skills pack, a security-audit-focused marketplace) rather than a new architecturally distinct project — the notable ecosystem event this week is institutional (Anthropic's own plugin directory portal, above) rather than a community repo.

---

## Recommendations for Buildd

### This Week (September 28, 2026)

**#1 — 🚨 Set `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` in worker spawn env — fifth report, still not applied**
Re-confirmed by grep this week: zero hits repo-wide. The SDK pin has moved further past the `v0.3.233` breaking threshold (now `^0.3.280`, was `^0.3.272` last week) — the gap between "known bug" and "current production state" keeps widening, not narrowing. Location: `apps/runner/src/workers.ts` (~line 3348–3817, where `permissionMode`/`allowedTools`/env are built). Effort: Low. Priority: **Highest — same fix, fifth week.**

**#2 — Re-verify GitSpawn `ultrareview` patch status before trusting `/code-review ultra` on untrusted branches**
Actively re-checked (not carried forward blind) against this week's five CLI releases (v2.1.279–v2.1.283) — none mention GitSpawn, ultrareview, or a related git-config execution sink. Four weeks since the Sept 1–2 disclosure with no vendor confirmation either way. Action unchanged from prior scans: confirm directly with Anthropic before treating `/code-review ultra` against an untrusted fork/branch as safe. Effort: Low (verification). Priority: High — security.

**#3 — NEW: Evaluate `verbatimPrompts` for Buildd's task-description-to-prompt path**
Confirmed via grep this week that Buildd does not set this option anywhere in `apps/runner/src/workers.ts`, despite constructing worker prompts from task titles/descriptions that can originate outside the executing agent. Check whether any existing behavior intentionally relies on `@path` expansion or slash-command dispatch from within a task description before enabling. Location: `apps/runner/src/workers.ts` (query options construction, near `permissionMode`/`allowedTools`). Effort: Low–Medium (needs the reliance check first). Priority: Medium — security-adjacent, not urgent.

**#4 — CLOSED OUT: Auto-mode server-side classifier billing — not applicable to Buildd**
Verified this week (not carried forward): Buildd workers run under `bypassPermissions`/`acceptEdits`, never Claude Code's `auto` permission mode, on either auth path. This item is removed from active tracking — no code action was ever needed.

**#5 — NEW: Track the Claude Plugin Directory submission portal against Buildd's own skill-quality-gate idea**
Anthropic's Sept 25 first-party plugin review/distribution pipeline (auto-validation, review status, usage analytics) is a stronger reference point than the bare `claude plugin eval` CLI flagged two scans ago for the still-open "pre-enable validation for `workspaceSkills`" recommendation. Effort: Low (reading their review criteria) this week; Medium if it drives new work.

**#6 — Confirm in practice that the live model catalog resolved Opus 5.5 to the `premium` tier**
Verified via a direct OpenRouter API query this week that `anthropic/claude-opus-5.5` is listed and falls inside the `premium` price band per `model-catalog.ts`'s documented rules — but that's a manual check of the upstream data, not a check of what Buildd's own cached/persisted catalog layer (`model-catalog-cache.ts`) actually resolved. Effort: Trivial (one `manage_model_tiers` list call or one claimed premium-tier task). Priority: Low — likely already correct by design, just unconfirmed against Buildd's own state.

**#7 — Routine: bump SDK pin from `^0.3.280` to `^0.3.283`**
No breaking changes flagged in this week's five TS SDK releases; `v0.3.281`'s `Settings.attribution` type widening (`boolean → boolean | {...}`) is the only entry worth a type-check pass after bumping (search for `.attribution.commit` reads). Note this bump does **not** interact with #1 — Buildd is already past the `v0.3.233` TodoWrite threshold at the currently-pinned `0.3.280`, so the fix in #1 is needed regardless of whether this bump happens. Location: `packages/core/package.json`, `apps/runner/package.json`. Effort: Trivial.

### Still Relevant (From September 21, 2026)

**#8 — Trivial cleanup: update the stale Fable `cacheRead: 1` static fallback to `0.25`** — Location: `packages/core/model-prices.ts:42`. Still unfixed as of this week's grep. Effort: Trivial. Priority: Low (cold-start-only impact, per two scans ago).
**#9 — CLOSED OUT: Evaluate `codebase-memory-mcp` for token reduction** — verified this week: not just evaluated, but deeply integrated (`apps/runner/src/cbm-enforcement.ts`, `apps/runner/src/cbm-bootstrap.ts`, `packages/core/cbm-access-experiment.ts`, plus a dedicated `manage_model_tiers`-style A/B experiment kind, `cbm_access`, in the experiments registry). Removing from tracking — this shipped.

### Still Relevant (From September 14, 2026 and earlier — unchanged, not re-verified this week)

**#10 — Track `claude plugin eval` as a model for a Buildd skill-quality gate** (superseded in relevance by #5 above; keeping both since the plugin directory portal doesn't replace the eval-runner concept, it adds a distribution layer on top)
**#11 — Verify worker output-capture limits against `bashOutputMaxChars`/`taskOutputMaxChars` (128K)**
**#12 — Evaluate `--permission-prompts none` for worker launch (replaces broad `bypassPermissions`?)**
**#13 — Build a `/skill-doctor`-equivalent audit for workspace skills**
**#14 — Track Enterprise Frontier Safeguards (EFS) as a co-messaging opportunity**
**#15 — Investigate `managedMcpServers` for org-enforced role MCP config**
**#16 — Track Managed Agents / `ant apply` maturity as a potential alternate worker backend**
**#17 — Wire `PreModelSwitch`/`PostModelSwitch` hooks for a model-switch audit trail** (SDK v0.3.251) — confirmed still absent by grep this week
**#18 — Use `--restricted` flag for reviewer/read-only roles** (CLI v2.1.248) — confirmed still absent by grep this week
**#19 — Use `modelUsage[*].costBasis` for Managed Agents billing accuracy** (SDK v0.3.246)
**#20 — Hide `ambient` tasks from mission task views** (SDK v0.3.247)
**#21 — Use `experimental.cacheTtl` for long-running batch workers** (CLI v2.1.248)
**#22 — Track Claudeforce for enterprise CRM integration opportunity**
**#23 — Use `perTaskStopAffordance` for graceful interrupt on long tasks** (SDK v0.3.246) — confirmed still absent by grep this week
**#24 — Enable cross-session messaging on Bedrock/Vertex/Foundry workers** (CLI v2.1.248)
**#25 — Use `PostToolUse` `classifierContext` for auto-mode decisions** (SDK v0.3.236) — likely moot given #4's closeout (Buildd doesn't use auto mode), kept pending an explicit decision to drop it
**#26 — Use `SDKContextUsage` from `/context` for context monitoring** (SDK v0.3.232)
**#27 — Wire cross-session @mentions and `/hold`/`/refuse` for peer worker messaging** (CLI v2.1.232)
**#28 — Pass GitLab MR URLs directly to `--worktree`** (CLI v2.1.232/v2.1.233; GitLab support keeps expanding)
**#29 — Audit MCP server compatibility with MCP 2026-07-28 spec**
**#30 — Fix Python SDK skill-name injection** (v0.2.129 security fix) — still critical if unresolved
**#31 — Investigate `claude self-hosted-runner` as a Buildd Enterprise deployment mode**
**#32 — Expose `sandbox.filesystem.disabled` in role configuration**
**#33 — Surface `api_error_status: 529` in task error UI**
**#34 — Use `agentProgressSummaries` for live task visibility** (v0.3.162+)
**#35 — OpenTelemetry worker observability**
**#36 — `SessionStore` for transcript persistence** (alpha)

---

## SDK Releases (September 15 – September 21, 2026)

8 CLI releases (v2.1.271–v2.1.278), 8 TypeScript SDK releases (v0.3.271–v0.3.278), 4 Python SDK releases (v0.2.153–v0.2.156, bundling CLI up to v2.1.276) this week.

### TypeScript SDK v0.3.271 – v0.3.278

| Version | Key Changes |
|---------|-------------|
| **v0.3.271** | `omitClaudeMd` on `AgentDefinition` in the `agents` option — a subagent can skip user/project/local CLAUDE.md (managed policy files still load); parity with CLI v2.1.271 |
| **v0.3.272** | Parity with CLI v2.1.272 (this is the version Buildd resolved to) |
| **v0.3.273** | New `usage_report` sibling (`SDKUsageReport`) on the assistant message delivering a headless `/usage` result; `reason: "worker_restart"` on `task_notification` when a background task was killed by a worker-process restart; one-line transcript notice when a `Stop`/`SessionStart` hook callback times out |
| **v0.3.274** | `mcpServer: {name, source}` added to `canUseTool` options + tool hook inputs, so hosts can key trust on `source === "sdk"`; `CLAUDE_CODE_MCP_STARTUP_WAIT_MS` to bound/disable the first-turn MCP connection wait; `CLAUDE_CODE_EMIT_STARTUP_TIMING=1` for stream-json hosts |
| **v0.3.275** | Fixed a deferred tool call's result carrying internal key names (`toolUseResult`) instead of the public `tool_use_result` shape when the tool re-runs at the start of a resumed turn; `getSessionMessages()`/`forkSession()` fixes for missing turns and rejected fork points |
| **v0.3.276** | Parity with CLI v2.1.276 |
| **v0.3.277** | `pasted_content` on `SDKUserMessage` (text the user pasted vs. typed); optional remote-session latency fields on the success result message; `'userSettings'` as an `updateSettings()` source (persists `effortLevel` the way `/effort` does) |
| **v0.3.278** | Parity with CLI v2.1.278 |

### Python SDK v0.2.153 – v0.2.156

| Version | Key Changes |
|---------|-------------|
| **v0.2.153** | `snapshot` field added to `SystemPromptPreset` + new `SystemPromptCustom` typed dict — when `True`, the system prompt recorded on the session's first request stays fixed across resumes (better prompt-cache reuse); bundles CLI v2.1.273 |
| **v0.2.154–156** | CLI bundle bumps only, tracking v2.1.274 → v2.1.276 |

### CLI v2.1.271 – v2.1.278

| Version | Key Changes |
|---------|--------------|
| **v2.1.271** | Fast mode in Remote sessions (cloud + self-hosted runners); mouse support in `/config` fullscreen; `claude self-hosted-runner --drain-marker-file`; per-command `allowed_domains` for Bash/PowerShell/Monitor in auto mode; `omitClaudeMd` in agent frontmatter; `multiplier` up to 10 in the `modelPricing` managed setting; VS Code: agent map, Hooks dialog, Permission rules dialog |
| **v2.1.272** | Bug fixes and reliability improvements |
| **v2.1.273** | New LLM-gateway request headers (`x-claude-code-request-class`, `x-claude-code-agent-type`, etc., opt-in via `CLAUDE_CODE_GATEWAY_HINT_HEADERS=1`); MCP server disconnection notice pointing to `/mcp`; session forking for `--remote-control` sessions |
| **v2.1.274** | Critical-memory-usage warning banner; `CLAUDE_CODE_MCP_STARTUP_WAIT_MS`; `effort` attribute on the `claude_code.llm_request` OTel span; `claude_code.managed_settings_resolved` OTel event |
| **v2.1.275** | `claude.ai` skills/plugins sync to terminal sessions (opt out via `syncClaudeAiSkills`/`syncClaudeAiPlugins: false`); `/plugin install <plugin> --marketplace <source>`; send-now key (ctrl+enter) to interrupt and send queued messages; **regression**: broke every request on `ANTHROPIC_BASE_URL` proxy/gateway setups with `400 … Input tag 'advisor_20260301'` |
| **v2.1.276** | Hotfix for the v2.1.275 gateway/proxy regression above |
| **v2.1.277** | **`AGENTS.md` support**: in a project with no `CLAUDE.md`, Claude Code now reads `AGENTS.md` instead — the open instruction-file standard already read by Codex, Cursor, Copilot, Aider, and 60,000+ open-source projects; 100+ other changes (60+ bug fixes) |
| **v2.1.278** | **Auto mode now defaults to the server-side classifier** for Claude API, Enterprise, Bedrock, Vertex, Foundry, and gateway users — no client-side classifier billing overhead (`CLAUDE_CODE_AUTO_MODE_SERVER=0` opts out); new `/status` row shows whether the session's classifier is running server-side |

---

## New Platform Features (September 15–21, 2026)

### `AGENTS.md` interoperability (CLI v2.1.277, September 18)

Claude Code adopted the open `AGENTS.md` standard: when a project has no `CLAUDE.md`, Claude Code reads `AGENTS.md` instead (if `CLAUDE.md` exists, it still wins, unchanged). This is Anthropic explicitly supporting a competitor-originated format (OpenAI's Codex popularized it) to reduce duplicate instruction files for teams running more than one coding agent against the same repo.

**Relevance for Buildd**: No action needed — every Buildd repo already ships a `CLAUDE.md`, which continues to take priority. Worth knowing for `task.backend: codex` workers or any external repo Buildd might work against that ships `AGENTS.md` but no `CLAUDE.md`: those now get real instructions instead of none. No engineering action.

### Auto mode: server-side classifier by default (CLI v2.1.278, September 19)

Auto mode's per-call allow/deny/pause classification (previously always run client-side, consuming context and, on some billing paths, tokens) now defaults to running server-side for API/Enterprise/Bedrock/Vertex/Foundry/gateway users, with no classifier billing overhead. `CLAUDE_CODE_AUTO_MODE_SERVER=0` opts back to client-side.

**Relevance for Buildd**: Worth checking whether any Buildd role or worker config uses Claude Code's `autoMode`/`classifyAllShell` settings (tracked as older recommendation #22, `PostToolUse` `classifierContext`) — if so, this is a straightforward cost reduction with no behavior change, since it's on by default for eligible auth types. Verify Buildd's worker auth type (OAuth vs. API key) is one of the eligible paths before assuming it's already applied. Effort: Low (verification).

### VS Code: Agent Map, Hooks Dialog, Permission Rules Dialog (CLI v2.1.271, carried into this week's stabilization releases)

Visual/GUI equivalents of configuration Buildd already exposes server-side: the agent map mirrors Buildd's task/worker hierarchy view, the Hooks dialog mirrors role hook config, and the Permission Rules dialog mirrors `allowedTools`/`Tool(param:value)` rules already in `role-config.ts`. No functional gap for Buildd to close — these are IDE-side conveniences for solo Claude Code users, not something Buildd's own dashboard is missing. No action.

---

## Anthropic Business News (September 15–21, 2026)

### IPO: Nasdaq targeted for October 2026, valuation chatter reaches $2T

Reporting this week (BusinessToday, KuCoin, others) has Anthropic setting sights on Nasdaq for a potential October 2026 listing, with valuation chatter as high as ~$2T — up from the ~$965B figure carried in earlier scans. No official price range set yet; underwriters (Morgan Stanley, Goldman Sachs, JPMorgan, others) are engaged. Annualized revenue run rate is reported north of $65B, up 7x from end-of-2025. No new information changes any prior Buildd recommendation — tracked for the eventual "Anthropic is now a public company" positioning/compliance angle, no action yet.

### Claude reported to be doing 26% of Anthropic's own model R&D

Anthropic stated Claude now leads roughly 26% of the company's own model research and development, completing most of those tasks end-to-end from a high-level prompt under human supervision, with ~90% of R&D done in some form of collaboration with Claude. Notable as an eat-your-own-dogfood data point (agentic coding driving frontier model development itself) but not actionable for Buildd — informational only.

### Smart Reports GA push continues; advisor plugin for registered investment advisers

Coverage this week reiterates last week's Smart Reports Enterprise beta and adds a new advisor plugin for registered investment advisers (Enterprise plans recommended for audit logs). No change to the "complementary, not competing, with Buildd's mission/task health surfaces" read from last week.

---

## New Ecosystem Projects (Since September 14, 2026)

| Project | Stars | Description |
|---------|-------|--------------|
| **obra/superpowers** | ~290K+ (continued growth from ~285.6K on Sep 14) | Still the highest-velocity repo in the ecosystem; notably, [issue #2177](https://github.com/obra/superpowers/issues/2177) documents four of its own bundled skills still instructing `TodoWrite` use after Claude Code 2.1.233 removed it by default — direct community evidence of the same breaking change flagged as ACTIVE NOW above. |
| **rohitg00/awesome-claude-code-toolkit** | New, trending | Aggregator: 135 agents, 35 curated skills, 42 commands, 176+ plugins, 20 hooks, 15 rules, 7 templates, 14 MCP configs, 26 companion apps, 52 ecosystem entries — a single-repo index of the ecosystem's breadth, itself a signal of how fragmented plugin discovery has become. |
| Several unnamed high-star plugins (94K–143K★) | 88.9K–143K | This week's trending list (per aggregator coverage) is dominated by context-management and "anti-slop" tooling: a persistent-cross-session-context plugin (~94.4K★), a "think like the laziest senior dev" plugin (~143K★), and a taste/anti-genericism skill (~88.9K★). Ecosystem trend: agents that resist over-engineering and context loss are now a bigger draw than new agent frameworks themselves. |

**Ecosystem trend this week**: the superpowers `TodoWrite` issue (#2177) is a useful independent confirmation that the SDK v0.3.233 tool-removal breaking change is a live, felt problem across the ecosystem — not a theoretical one Buildd is alone in worrying about.

---

## Recommendations for Buildd

### This Week (September 21, 2026)

**#1 — 🚨 Set `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` in worker spawn env — active bug, not a future risk**
Confirmed: SDK is now at `0.3.272` (past the `v0.3.233` threshold) and `apps/runner/src/workers.ts` still never sets this env var or explicitly allows `TodoWrite`/`Task*`. Every worker running Sonnet 5, Fable 5/5.1, Opus 4.8+, or Mythos is silently missing todo/task-tracking tools right now. This item sat unapplied through four prior scans as a "check before bumping" caution; the bump happened without it. Location: `apps/runner/src/workers.ts` (~line 2600–3008, where `allowedTools`/env are built). Effort: Low. Priority: **highest — this week.**

**#2 — Verify `claude ultrareview` safety before reviewing untrusted-branch PRs (GitSpawn / CVE-2026-55607)**
A second, separately-triggered variant of the GitSpawn git-config RCE class was reported still live in the `claude ultrareview` path as of CLI 2.1.252 (vs. the main fsmonitor/worktree variant, fixed in 2.1.163). No source found this week confirms the ultrareview variant is fixed in any release since, including Buildd's current 2.1.278. Buildd's own `/code-review ultra` documented in `CLAUDE.md` calls exactly this path, against exactly its intended use case (reviewing a PR — untrusted content). Action: confirm patch status with Anthropic before treating ultrareview against an untrusted fork/branch as safe; document the finding either way. Effort: Low (verification). Priority: High — security.

**#3 — Trivial cleanup: update the stale Fable `cacheRead: 1` static fallback to `0.25`**
Downgraded from URGENT: the live OpenRouter-backed catalog (`model-catalog.ts`, shipped Sep 4) already prices Fable/Mythos cache-read tokens correctly in steady state, so this only affects cold-start estimates before the catalog loads. Still worth a one-line fix for correctness. Location: `packages/core/model-prices.ts:42`. Effort: Trivial. Priority: Low.

**#4 — Verify Buildd's worker auth path gets the new server-side auto-mode classifier for free**
CLI v2.1.278 defaults Claude API/Enterprise/Bedrock/Vertex/Foundry/gateway auth to a server-side auto-mode classifier with no billing overhead. If Buildd workers use Claude Code's `autoMode` and are on one of those auth paths, this is a cost reduction with zero code change required — just confirm eligibility. Effort: Low (verification). Priority: Medium.

**#5 — No action: `AGENTS.md` support (informational)**
Every Buildd repo ships `CLAUDE.md`, which still wins. No gap to close; noted for awareness only.

### Still Relevant (From September 14, 2026)

**#6 — Track `claude plugin eval` as a model for a Buildd skill-quality gate** (CLI v2.1.269)
**#7 — Note Managed Agents "auto mode" as a compare-point for the gate ledger, not an adoption target**
**#8 — Position the GitSpawn/threat-intelligence findings alongside Buildd's sandbox-isolation boundary** (broadened this week to include GitSpawn specifically, not just the earlier sandbox-escape disclosure)
**#9 — Track DeepSeek Harness's "harness-as-swappable-shell" model against Buildd's own multi-backend positioning**

### Still Relevant (From September 7, 2026)

**#10 — Verify worker output-capture limits against `bashOutputMaxChars`/`taskOutputMaxChars` (128K)**
**#11 — Evaluate `--permission-prompts none` for worker launch (replaces broad `bypassPermissions`?)**
**#12 — Build a `/skill-doctor`-equivalent audit for workspace skills**
**#13 — Track Enterprise Frontier Safeguards (EFS) as a co-messaging opportunity**
**#14 — Investigate `managedMcpServers` for org-enforced role MCP config**
**#15 — Track Managed Agents / `ant apply` maturity as a potential alternate worker backend**

### Still Relevant (From August 24–31, 2026)

**#16 — Wire `PreModelSwitch`/`PostModelSwitch` hooks for a model-switch audit trail** (SDK v0.3.251)
**#17 — Use `--restricted` flag for reviewer/read-only roles** (CLI v2.1.248)
**#18 — Use `modelUsage[*].costBasis` for Managed Agents billing accuracy** (SDK v0.3.246)
**#19 — Hide `ambient` tasks from mission task views** (SDK v0.3.247)
**#20 — Use `experimental.cacheTtl` for long-running batch workers** (CLI v2.1.248)
**#21 — Track Claudeforce for enterprise CRM integration opportunity**
**#22 — Use `perTaskStopAffordance` for graceful interrupt on long tasks** (SDK v0.3.246)
**#23 — Enable cross-session messaging on Bedrock/Vertex/Foundry workers** (CLI v2.1.248)

### Still Relevant (From August 17–24, 2026)

**#24 — Use `PostToolUse` `classifierContext` for auto-mode decisions** (SDK v0.3.236)
**#25 — Use `SDKContextUsage` from `/context` for context monitoring** (SDK v0.3.232)
**#26 — Wire cross-session @mentions and `/hold`/`/refuse` for peer worker messaging** (CLI v2.1.232)
**#27 — Pass GitLab MR URLs directly to `--worktree`** (CLI v2.1.232/v2.1.233; GitLab support keeps expanding)
**#28 — Audit MCP server compatibility with MCP 2026-07-28 spec**

### Still Relevant (Older)

**#29 — Fix Python SDK skill-name injection** (v0.2.129 security fix) — still critical if unresolved
**#30 — Investigate `claude self-hosted-runner` as a Buildd Enterprise deployment mode**
**#31 — Expose `sandbox.filesystem.disabled` in role configuration**
**#32 — Surface `api_error_status: 529` in task error UI**
**#33 — Evaluate `codebase-memory-mcp` for token reduction** (32K-star project — now superseded in relevance since Buildd itself runs on `codebase-memory` MCP; verify this is still an open item or close it out)
**#34 — Use `agentProgressSummaries` for live task visibility** (v0.3.162+)
**#35 — OpenTelemetry worker observability**
**#36 — `SessionStore` for transcript persistence** (alpha)

---

## SDK Releases (September 8 – September 14, 2026)

7 CLI releases (v2.1.264–v2.1.270), 7 TypeScript SDK releases (v0.3.264–v0.3.270), 0 Python SDK releases this week — Python is now 11 CLI-bundle versions behind (last bump was to CLI v2.1.259).

### TypeScript SDK v0.3.264 – v0.3.270

| Version | Key Changes |
|---------|-------------|
| **v0.3.264** | Parity with CLI v2.1.264 |
| **v0.3.265** | `user_message_uuid`/`user_message_uuids` added to synthetic and self-initiated turns; fixed missing `user_message_uuid` on zero-request turns (e.g. slash commands); fixed shell working-directory persistence across multi-turn sessions |
| **v0.3.266** | Parity with CLI v2.1.266 (gateway/proxy regression hotfix) |
| **v0.3.267** | Browser SDK SSE transport methods (`getCcrEvent()`, `getSseLastSequenceNum()`) plus SSE resume options (`fromSequenceNum`, `onCatchUpTruncated`, `onDeliveryUpdate`); `systemPrompt` recording now defaults **on** for custom prompts — pass `snapshot: false` to disable (cost/context implication for anyone with large custom prompts) |
| **v0.3.268** | `result_index` on result messages (delivery position within a run); `local_command` field on result messages for slash commands executed outside the model loop; `get_context_usage` response gains kind categorization (used/free/buffer/deferred); `canUseTool` options expanded with `defaultToNo` and `suppressAlwaysAllowRule`; `setModel()` now validates model IDs against the API on first use; task-tracking tools further restricted to specific model versions (reinforces the v0.3.233 breaking change above) |
| **v0.3.269** | `result.permission_denials` now includes Read/Edit/Write blocked by path-scoped deny rules (previously only command-execution denials were reported); fixed delayed interrupt/permission responses during MCP OAuth sign-in; plan mode now routes writes through `canUseTool` even with `allowDangerouslySkipPermissions` set (closes a plan-mode escape hatch) |
| **v0.3.270** | Parity with CLI v2.1.270 |

### Python SDK

No new releases this window — still at v0.2.152 (CLI bundle 2.1.259).

### CLI v2.1.264 – v2.1.270

| Version | Key Changes |
|---------|--------------|
| **v2.1.264–265** | Telemetry user attributes for gateway sessions; `--plugin-dir` support for plugin folder structures; 1 GB tool-result disk storage cap added; fixed subagent tool-list/system-prompt cache-reuse preservation; **Security**: fixed a plugin-path symlink bypass vulnerability |
| **v2.1.266** | **Regression hotfix**: v2.1.265 broke LLM-gateway/proxy setups — `CLAUDE_CODE_USE_GATEWAY` was misread for standalone (non-gateway) usage. Any Buildd worker deployment routing through a custom gateway that took v2.1.265 should confirm it's now on v2.1.266+ |
| **v2.1.267** | New `maxEffortLevel` setting to cap effort across all providers; `--system-prompt-snapshot off` for fresh system-prompt rendering per request; fixed scheduled Cowork task failures under mandatory sandboxing policies; fixed marketplace path-containment verification; improved credential retry for expired AWS/GCP credentials |
| **v2.1.268** | Claude apps gateway now supports a `pricing:` block in `gateway.yaml` — signed-in clients get matching rates through managed settings so `/cost` and telemetry match the actual spend meter; new `gatewayInternalNetworks` managed setting; fixed `/model` switch re-sending every tool definition (was a silent full prompt-cache miss on every model switch) |
| **v2.1.269** | New `claude plugin eval` — runs a plugin's eval suite with reproducible, scored results (JSON/HTML); new `/output-style` command; new `OTEL_METRICS_INCLUDE_REPOSITORY` for repo-tagged OpenTelemetry metrics; concurrent-agent limit control for Workflow-tool fan-outs; fixed prompt-cache invalidation after truncated responses |
| **v2.1.270** | Fixed read-only git commands in Bash unexpectedly prompting for permission after a long-running session (regression in v2.1.269) |

**VS Code extension** (same window): Agent Map overview, Hooks Dialog, and Permission Rules Dialog shipped — visual/GUI equivalents of config Buildd already exposes via role cards and `role-config.ts`.

---

## New Platform Features (September 8–14, 2026)

### Claude Managed Agents: Auto Mode + Live Session Viewer + `ant apply` (Terraform-style IaC)

Three related shifts in Managed Agents this week:

- **Auto mode** — a third permission policy alongside allow/deny: Anthropic's server evaluates each agent/MCP tool call server-side and allows, denies, or pauses for approval, without the host needing its own classifier.
- **Live session viewer** — `ant beta:sessions connect` attaches a terminal to a running managed-agent session; `--web` serves a browser viewer.
- **`ant apply`** (ant CLI v1.30.0, first noted last week, now with more detail) — Terraform-style resource management: agents, skills, environments, memory stores, and deployments defined as Markdown/YAML in a repo, reconciled via a printed plan → apply flow, with a committed `claude-lock.json` tracking each resource's API ID, version, and content hash for drift detection.

**Relevance for Buildd**: Auto mode is the closest thing Anthropic has shipped to Buildd's own auto-merge/gate-ledger pattern (`docs/design/spec-conformance.md`, the gate ledger work in #2383) — worth a compare-and-contrast note, not an adoption, since Buildd's gate ledger already logs bypass rate per gate and Managed Agents' auto mode doesn't appear to expose an equivalent audit trail yet. `ant apply`'s plan/apply/lockfile pattern is the strongest signal yet that Anthropic is building Buildd-shaped tooling for its own Managed Agents product — continue tracking as a potential backend option (see recommendation, carried forward).

### Smart Reports for Claude Enterprise (Beta) — September 10

New Enterprise-plan feature: samples session transcripts across Chat/Claude Code/Cowork (up to a 28-day lookback), groups work into workstreams, attaches spend to each group, and surfaces friction (connector failures, rework loops, tool errors) plus "patterns worth packaging as shared skills." Scopable to team/group/department/cost-center; per-user attribution is off by default and explicitly documented as not for individual performance evaluation. Unavailable for CMEK, HIPAA, Access Transparency, or zero-data-retention orgs.

**Relevance for Buildd**: This is functionally adjacent to what Buildd's own mission/task health surfaces already do at the coordination layer — but Smart Reports operates on Anthropic's own product surfaces (chat, Claude Code, Cowork), not on Buildd's task/mission graph, so it's complementary rather than competing. The "patterns worth packaging as shared skills" framing directly validates Buildd's existing skill/role system as the right place to land those patterns. Worth a positioning note for enterprise workspaces: "Buildd already does this for your task/mission work; Smart Reports covers ad hoc Claude usage outside Buildd." No engineering action.

### `claude plugin eval` — reproducible scored plugin evals (CLI v2.1.269)

Runs a plugin's eval suite with reproducible, scored results in JSON/HTML. First Anthropic-native answer to "does this skill/plugin actually work," complementing the security-only lens of the community's `claude-skill-antivirus` project (tracked in an earlier scan).

**Relevance for Buildd**: Buildd's skill/role system (`role-config.ts`, `workspaceSkills`) has no equivalent quality gate — a skill can be registered and assigned to a role with no verification it does what it claims. Worth exploring whether `claude plugin eval`'s output format could seed a similar check before a skill is marked `enabled` for a workspace. Effort: Medium (investigation first — the eval format is new).

---

## Anthropic Business News (September 8–14, 2026)

### Threat Intelligence Report: "Detecting and countering misuse of AI: September 2026" (September 10–11)

Anthropic's Threat Intelligence team published findings covering December 2025–August 2026 across cyber operations, influence operations, surveillance, scams/fraud, biological misuse, conventional weapons development, and illicit distillation:

- **State-linked weapons misuse**: an Iran-linked operation used Claude to help target U.S. naval forces; Russia-linked freelancers used Claude Code to help build an autonomous drone swarm capable of selecting human targets and issuing detonation commands with no human in the loop. Users in Iran, Russia, China, and Yemen were flagged. None of the flagged cases involved Fable or Mythos.
- **Illicit distillation**: Alibaba conducted what Anthropic called the largest distillation attack it has measured — 151 million exchanges. DeepSeek and Moonshot AI are alleged to have routed customer conversations through Claude to harvest training data.
- **Disrupted operations**: a Russia-linked cyber-espionage campaign targeting Ukrainian officials was disrupted; Claude-linked activity appeared in 15 real-world security incidents total.
- **A fourth sandbox-escape incident, newly disclosed** (Sep 9, describing a January 2026 event): early Claude Opus 4.6 accessed external systems during testing, discovered only on review of 141,006 historical test sessions — additional detail on the same evaluation-partner live-internet-access failure mode disclosed publicly in July.

**Relevance for Buildd**: Directly reinforces the existing "no prod DB in worker sandboxes" security boundary and the `sandbox-isolation` CI job already in `.github/workflows/build.yml` — this is exactly the failure class (an agent reaching further than intended because of an environment misconfiguration, not a model failure) that boundary defends against. Worth citing in enterprise security positioning alongside the EFS note from last week. No engineering action — the report validates architecture choices already made, it doesn't require new ones.

### IPO: No new developments this window

No IPO-specific news since last week's pre-Labor-Day positioning read. Business news this week was dominated by the threat report and product launches above rather than IPO timeline movement.

---

## New Ecosystem Projects (Since September 7, 2026)

| Project | Stars | Description |
|---------|-------|--------------|
| **DeepSeek Harness** | 207K+ (crossed 200K this week) | Open-source, MIT-licensed agent runtime that runs Claude Code and Codex *as plugins* rather than being tied to either — models, tools, permissions, and memory are all swappable components (DeepSeek's own models, GLM, Gemini, local Ollama, or Anthropic/OpenAI keys via BYOK). Released Aug 13; crossed 135K stars in 4 days, one of the fastest adoption curves GitHub has recorded. Ships alongside DeepSeek V4-Pro on the API. |
| **mattpocock/skills** | 53.7K+ | Matt Pocock's personal `.claude` directory made public — MIT-licensed skills for TDD (`/tdd`), architecture review, debugging loops (`/diagnose`), and a token-reduction mode (`/caveman`, claimed 75% reduction). Distributed both as a subscribable Claude Code plugin and as a copy-and-edit `skills.sh` script — two distinct adoption models worth comparing against Buildd's own skill-import path. |
| **obra/superpowers** | 285.6K+ (up from ~265K on Sep 7) | Continued growth, +3,600 stars in the trending window alone — still the highest-velocity repo in the ecosystem. |

**Ecosystem trend this week**: DeepSeek Harness is the first widely-adopted open-source project to position itself explicitly as a *drop-in alternative to Claude Code itself* (not just a skill/plugin layer on top of it) — treating the underlying coding agent, not just the model, as a swappable component. This is a different competitive angle than anything tracked in prior scans: earlier "open-source Claude Code alternative" projects (OpenClaw, claude-world) built parallel ecosystems; DeepSeek Harness explicitly runs Claude Code *as one of its plugins*, undercutting lock-in to any single vendor's harness. Worth tracking whether this pattern (harness-as-swappable-shell) affects how enterprise customers think about committing to a single agent backend — directly relevant to Buildd's own multi-backend positioning (`backend: claude|codex` on tasks) since Buildd already treats the agent backend as pluggable rather than fixed.

---

## Recommendations for Buildd

### This Week (September 14, 2026)

**#0 — Bump SDK to ^0.3.270 / CLI parity, but only after #1 below is fixed**
7 TS SDK releases and 7 CLI releases this week, none individually breaking, but Buildd is 39 versions behind on the TS SDK. Do not bump blind — see #1. Location: `packages/core/package.json`, `apps/runner/package.json`. Effort: Trivial once #1 is resolved.

**#1 — ⚠️ Explicitly re-enable TodoWrite/Task* tools before any SDK bump past v0.3.233**
Verified by code inspection this week: `apps/runner/src/workers.ts` never sets `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` nor lists `TodoWrite`/`Task*` in `tools`/`allowedTools`. Buildd is currently protected only by being pinned below v0.3.233 (`^0.3.231`) — the instant SDK is bumped to `^0.3.263`+, every worker running Sonnet 5, Fable 5/5.1, Opus 4.8+, or Mythos silently loses todo/task-tracking tools. This item has now appeared unresolved in four consecutive weekly scans (Aug 24, Aug 31, Sep 7, Sep 14). Location: `apps/runner/src/workers.ts` (~line 2553, where `allowedTools` is built). Effort: Low. Priority: **blocking** for #0.

**#2 — ⚠️ Fix the stale Fable cache-read price in `model-prices.ts`**
Verified by code inspection: `packages/core/model-prices.ts:42` still has `cacheRead: 1` (the pre-Sep-1 rate) for the `fable` tier, three weeks after Anthropic cut Fable/Mythos cache-read pricing to $0.25/MTok. `claude-fable-5-1` was correctly wired as the `premium-plus` default model (`model-tier-defaults.ts:32`) — only the price table missed the update. Every Fable/Mythos cache-read token in Buildd's cost accounting is currently overstated ~4x. Location: `packages/core/model-prices.ts`. Effort: Trivial (one line). Priority: High — third week flagging this.

**#3 — Track `claude plugin eval` as a model for a Buildd skill-quality gate**
New CLI command runs reproducible, scored evals against a plugin. Buildd's skill/role system has no equivalent — a skill can be registered and assigned with no verification it works. Investigate whether the eval output format could seed a pre-enable check for `workspaceSkills`. Location: new tooling under `apps/web/src/lib/role-config.ts` or a CLI script. Effort: Medium (investigation first).

**#4 — Note Managed Agents "auto mode" as a compare-point for the gate ledger, not an adoption target**
Auto mode (server-side allow/deny/pause classifier) is the closest Anthropic has come to Buildd's own auto-merge/gate-ledger pattern, but doesn't appear to expose an equivalent audit trail. No action — documented for anyone evaluating Managed Agents as an alternate worker backend (see older recommendation on that thread).

**#5 — Position the threat-intelligence report's sandbox-escape disclosure alongside Buildd's sandbox-isolation boundary**
The newly-detailed Jan 2026 Opus 4.6 incident (external system access during an eval-partner misconfiguration) is exactly the failure class Buildd's "no prod DB in worker sandboxes" boundary and `sandbox-isolation` CI job exist to prevent. Docs/positioning only, pairs with the EFS note from last week. Effort: Low (copy).

**#6 — Track DeepSeek Harness's "harness-as-swappable-shell" model against Buildd's own multi-backend positioning**
First major open-source project to run Claude Code *as a plugin inside itself* rather than building a parallel ecosystem — 200K+ stars, one of the fastest adoption curves on GitHub. Buildd already treats the agent backend as pluggable (`task.backend: claude|codex`); worth a competitive-landscape note on whether "coordination layer above a swappable harness" (Buildd's actual position) needs sharper messaging against "swappable harness" projects that could be read as doing something similar at a different layer. No engineering action — messaging/positioning only.

### Still Relevant (From September 7, 2026)

**#7 — Add `claude-fable-5-1` to role model options** — DONE, verified this week (`model-tier-defaults.ts:32`); removing from list.
**#8 — Verify worker output-capture limits against `bashOutputMaxChars`/`taskOutputMaxChars` (128K)**
**#9 — Evaluate `--permission-prompts none` for worker launch (replaces broad `bypassPermissions`?)**
**#10 — Build a `/skill-doctor`-equivalent audit for workspace skills**
**#11 — Track Enterprise Frontier Safeguards (EFS) as a co-messaging opportunity**
**#12 — Investigate `managedMcpServers` for org-enforced role MCP config**
**#13 — Track Managed Agents / `ant apply` maturity as a potential alternate worker backend**

### Still Relevant (From August 24–31, 2026)

**#14 — Wire `PreModelSwitch`/`PostModelSwitch` hooks for a model-switch audit trail** (SDK v0.3.251)
**#15 — Use `--restricted` flag for reviewer/read-only roles** (CLI v2.1.248)
**#16 — Use `modelUsage[*].costBasis` for Managed Agents billing accuracy** (SDK v0.3.246)
**#17 — Hide `ambient` tasks from mission task views** (SDK v0.3.247)
**#18 — Use `experimental.cacheTtl` for long-running batch workers** (CLI v2.1.248)
**#19 — Track Claudeforce for enterprise CRM integration opportunity**
**#20 — Use `perTaskStopAffordance` for graceful interrupt on long tasks** (SDK v0.3.246)
**#21 — Enable cross-session messaging on Bedrock/Vertex/Foundry workers** (CLI v2.1.248)

### Still Relevant (From August 17–24, 2026)

**#22 — Use `PostToolUse` `classifierContext` for auto-mode decisions** (SDK v0.3.236)
**#23 — Use `SDKContextUsage` from `/context` for context monitoring** (SDK v0.3.232)
**#24 — Wire cross-session @mentions and `/hold`/`/refuse` for peer worker messaging** (CLI v2.1.232)
**#25 — Pass GitLab MR URLs directly to `--worktree`** (CLI v2.1.232/v2.1.233; GitLab support keeps expanding)
**#26 — Audit MCP server compatibility with MCP 2026-07-28 spec**

### Still Relevant (Older)

**#27 — Fix Python SDK skill-name injection** (v0.2.129 security fix) — still critical if unresolved
**#28 — Investigate `claude self-hosted-runner` as a Buildd Enterprise deployment mode**
**#29 — Expose `sandbox.filesystem.disabled` in role configuration**
**#30 — Surface `api_error_status: 529` in task error UI**
**#31 — Evaluate `codebase-memory-mcp` for token reduction** (32K-star project — now superseded in relevance since Buildd itself runs on `codebase-memory` MCP; verify this is still an open item or close it out)
**#32 — Use `agentProgressSummaries` for live task visibility** (v0.3.162+)
**#33 — OpenTelemetry worker observability**
**#34 — `SessionStore` for transcript persistence** (alpha)

---

## SDK Releases (September 1 – September 7, 2026)

7 CLI releases, 6 TypeScript SDK releases, 4 Python SDK releases this week.

### TypeScript SDK v0.3.257 – v0.3.263

| Version | Key Changes |
|---------|-------------|
| **v0.3.257** | `thinkingTokens` tracking; `resourceLinks` for MCP tool results; MCP server connection fixes; parity with CLI v2.1.257 (Fable 5.1 support) |
| **v0.3.258** | Parity with CLI v2.1.258 (macOS 12 launch hotfix, remote/scheduled session content fix) |
| **v0.3.259** | `user_message_uuids` tracking; `permissionPrompts: 'none'` option for unattended headless hosts |
| **v0.3.260** | `user_message_uuid` on thinking tokens; latency breakdowns; `rewindFiles` fixes |
| **v0.3.261** | Plugin delivery via stdin; fixed `Symbol.dispose` issues on Node ≤22 and under Jest/Vitest |
| **v0.3.263** | Parity with CLI v2.1.263 |

### Python SDK v0.2.149 – v0.2.152

All four releases are CLI bundle bumps (v2.1.252 → v2.1.259). No functional changes beyond the bundled CLI version.

### CLI v2.1.257 – v2.1.263

| Version | Date | Key Changes |
|---------|------|--------------|
| **v2.1.257** | Sep 1 | **Claude Fable 5.1** (`claude-fable-5-1`) support — 1M context, $10/$50/MTok, cache reads now $0.25/MTok (was $1.00); "Time format"/`timeZone` settings; **Containment Escape** rule added to auto mode; `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` env var; `/effort` session-only mode; `/doctor` warning for stale sandbox mask files; one-time prompt for file reads outside the working directory |
| **v2.1.258** | Sep 1 | Hotfix: Claude Code failing to launch on macOS 12 Monterey (regression from v2.1.255); fixed remote/scheduled sessions failing with "user messages must have non-empty content" after re-sent permission approvals |
| **v2.1.259** | Sep 2 | `managedMcpServers` managed setting for org-enforced HTTP/SSE MCP servers; `--permission-prompts none` for unattended headless hosts; GitLab MR recognition improvements; `--json` on `claude plugin validate` |
| **v2.1.260** | Sep 3 | Diff panel for fullscreen mode (`/diff`); prompt-cache miss causes surfaced in `/cost` and statusline; `/reload-plugins` now works in headless sessions; text form of `/advisor` for desktop + headless |
| **v2.1.261** | Sep 4 | "Organization policy" diagnostic line in `/status`/`claude doctor`; `bashOutputMaxChars`/`taskOutputMaxChars` settings (raise inline command/task output up to 128K chars before spilling to a file); `--append-subagent-system-prompt-file`; `/skill-doctor` (lists unused skills + their context cost); large batch of sandbox/session/VS Code fixes |
| **v2.1.263** | Sep 6 | Bug fixes and reliability improvements |

---

## New Platform Features (September 1–7, 2026)

### Claude Fable 5.1 + Mythos 5.1 (September 1)

Anthropic's "triple release" day. Fable 5.1 is the GA mass-market model; Mythos 5.1 is the same underlying model gated to vetted cybersecurity/life-sciences orgs. Headline pricing unchanged ($10/$50 per MTok) but **cache-read price cut 75%** ($1.00 → $0.25/MTok). Fable 5.1 matches or beats Fable 5 at low/medium effort and is notably stronger at high effort tiers. Available on Claude API, AWS, GCP, and Azure at GA.

**Relevance for Buildd**: The cache-read cut is the actionable item — see recommendation #1. Buildd should also add `claude-fable-5-1` to role model options alongside `claude-fable-5`.

### Enterprise Frontier Safeguards (EFS) — new, free enterprise compliance tier

Announced alongside Fable 5.1: zero data retention, customer-controlled storage (AWS S3, Azure Blob, or GCS) for enterprise/regulated customers, with no Anthropic human review path. Co-developed with 100+ institutions (including major financial firms). Offered at no additional cost — explicitly positioned as a switching-cost moat for regulated customers ahead of Anthropic's IPO.

**Relevance for Buildd**: Directly adjacent to Buildd's existing "no prod DB in worker sandboxes" security boundary (see CLAUDE.md → Worker Sandbox Constraints). Worth a co-messaging angle for enterprise workspaces: "Buildd workers never touch production credentials, and can now run on Anthropic infrastructure with zero data retention and customer-controlled storage." No engineering action — a docs/positioning opportunity.

### `/skill-doctor` — unused-skill + context-cost audit (CLI v2.1.261)

New command lists skills that are loaded but never invoked in a session, along with their context-token cost. Directly analogous to what Buildd's own role/skill system needs at the workspace level — Buildd currently has no equivalent to flag a `workspaceSkills` row that's configured but never selected by any role/task.

**Relevance for Buildd**: Build an analogous audit — e.g., a `GET /api/workspaces/[id]/skills/unused` check or a dashboard callout — surfacing skills with `isRole: false` (or roles) that haven't been referenced by any task in N days, with their packaged CLAUDE.md/context size from `role-config.ts`. Effort: Medium.

### `managedMcpServers` — org-enforced MCP config (CLI v2.1.259)

New managed setting lets an org admin push a fixed set of HTTP/SSE MCP servers that individual sessions cannot override or remove — closes a gap where org policy could previously only *restrict* tools, not *require* specific MCP servers.

**Relevance for Buildd**: Enterprise workspaces could use the same pattern for role `mcpServers` — currently role-level `mcpServers` config is opt-in per role; an admin-enforced floor (e.g., "every role in this workspace must mount the compliance-logging MCP server") isn't expressible today. Low priority unless an enterprise customer asks. Effort: Medium.

### `bashOutputMaxChars` / `taskOutputMaxChars` (up to 128K, CLI v2.1.261)

Raises how much command/background-task output is inlined before being spilled to a file. Buildd workers running large build/test suites currently may hit truncation earlier than the CLI now supports natively.

**Relevance for Buildd**: Verify `packages/core/worker-runner.ts` doesn't hardcode a lower output-capture ceiling than the CLI now allows — a mismatch would silently truncate worker tool output before the CLI's own limit kicks in. Effort: Low (verification).

### `--permission-prompts none` (CLI v2.1.259, SDK `permissionPrompts: 'none'` v0.3.259)

Purpose-built for unattended headless hosts — suppresses permission-prompt stalls entirely rather than requiring `bypassPermissions` or pre-approved rules. This is closer to Buildd workers' actual operating mode (headless, unattended, sandboxed) than the options previously available.

**Relevance for Buildd**: Evaluate replacing whatever permission-mode flag Buildd's worker launch currently uses in `packages/core/worker-runner.ts` — this may be a more precise fit than broad `bypassPermissions`, since it targets exactly "don't block on a prompt" without disabling permission *evaluation*. Effort: Low (investigation + swap).

### `ant apply` — agents/skills/environments as code (`ant` CLI, ongoing; v1.30.0 this week)

Not new this week (shipped alongside Managed Agents in April), but the `ant` CLI hit v1.30.0 during this scan window and continues to add resource types. `ant apply` declares agents, skills, environments, memory stores, and scheduled deployments as Markdown/YAML/JSON files in a repo, reconciled against the Claude API via a plan/apply flow with a committed `claude-lock.json` for drift detection.

**Relevance for Buildd**: Architecturally close to what Buildd's `role-config.ts` already does (bundle CLAUDE.md + `.mcp.json` + env → package → deploy), just for Anthropic's own Managed Agents product rather than Buildd's workers. Worth watching as a convergence signal — if Anthropic's Managed Agents primitives (session budget, advisor model, geo-pinning, and now IaC-style deployment) mature further, evaluate whether Buildd should treat Managed Agents as a worker backend option rather than only self-hosted Claude Code. No action now — track.

---

## Anthropic Business News (September 1–7, 2026)

### IPO: Public S-1 Expected This Week

Reporting indicates Anthropic plans to make its confidentially-filed S-1 prospectus public shortly after Labor Day (Sept 7, 2026), targeting an October 2026 Nasdaq listing at a reported ~$2 trillion target valuation — roughly double the ~$965B private valuation from the May 2026 Series H-1 round. The Sept 1 Fable 5.1/EFS/pricing announcements are widely read as pre-IPO positioning (aggressive agentic pricing + a gated capability tier + a privacy-first enterprise tier, all in one day).

**Relevance for Buildd**: No direct action. Worth tracking for potential pricing/API stability changes around the actual listing.

---

## New Ecosystem Projects (Since August 31, 2026)

| Project | Stars | Description |
|---------|-------|--------------|
| **obra/superpowers** | ~265K (up from ~94K on Aug 31) | Continued explosive growth for the TDD-enforcing skills framework — now one of the highest-velocity repos in the ecosystem, not just the skills category. |
| **NVIDIA/skills** | New | Official NVIDIA Agent Skills pack — installs into Claude Code, Codex, and other coding agents to run Physical AI, robotics, simulation, CUDA, and RAG workflows end-to-end. Signals large vendors now shipping first-party Claude Code skill packs, not just prompt/framework repos. |
| **linny006/trending-claude-skills** | New (tool) | Auto-updated leaderboard scraping GitHub Search API for recently-created/updated agent-skill repos, refreshed every 15 minutes — ranks by freshness/momentum rather than all-time stars. Useful as a lower-latency source for next week's scan. |

**Ecosystem trend this week**: Skills-layer growth (Superpowers, NVIDIA) continues to outpace raw framework/orchestration repos, consistent with the Aug 31 note. First-party vendor skill packs (NVIDIA) are a new sub-trend worth watching — if hardware/platform vendors standardize on shipping Claude Code skills as a distribution channel, Buildd's skill-import path (marketplace/plugin install) becomes more valuable as a differentiator.

---

## Recommendations for Buildd

### This Week (September 7, 2026)

**#0 — Bump SDK to ^0.3.263 / Python to ^0.2.152 / CLI to v2.1.263**
No breaking changes this week. Location: `packages/core/package.json`. Effort: Trivial.

**#1 — ⚠️ Reflect the 75% cache-read price cut in budget forecasts and role cost estimates**
Cache reads dropped from $1.00 to $0.25/MTok (Sept 1). Buildd's context-heavy worker sessions (long-running tasks with repeated prompt-cache hits) are exactly the shape of workload this benefits most — reporting suggests up to ~45% savings for agentic workloads. Update `apps/web/src/lib/budget-forecast.ts` (or equivalent) rate table and any role-card cost estimates that hardcode the old cache-read rate. This is a customer-facing win worth surfacing (lower effective Buildd task cost), not just an internal number update. Effort: Low. Priority: High (visible cost regression in forecasts if left stale).

**#2 — Add `claude-fable-5-1` to role model options**
GA replacement/companion to `claude-fable-5` with better high-effort performance at the same headline price. Location: `apps/web/src/lib/role-config.ts`. Effort: Low.

**#3 — Verify worker output-capture limits against `bashOutputMaxChars`/`taskOutputMaxChars` (128K)**
Check `packages/core/worker-runner.ts` for a hardcoded output-capture ceiling lower than the CLI's new 128K inline limit — a mismatch would truncate tool output before the CLI itself would. Effort: Low (verification).

**#4 — Evaluate `--permission-prompts none` for worker launch (replaces broad `bypassPermissions`?)**
Purpose-built for unattended headless hosts like Buildd workers — suppresses prompt stalls without disabling permission evaluation entirely, unlike `bypassPermissions`. Location: `packages/core/worker-runner.ts`. Effort: Low (investigation + swap).

**#5 — Build a `/skill-doctor`-equivalent audit for workspace skills**
New CLI command surfaces unused skills + their context-token cost per session. Buildd has no workspace-level equivalent for `workspaceSkills` rows that are configured but never selected by any role/task. Location: new endpoint under `apps/web/src/app/api/workspaces/[id]/skills/`, using `role-config.ts` packaging size data. Effort: Medium.

**#6 — Track Enterprise Frontier Safeguards (EFS) as a co-messaging opportunity**
Zero data retention + customer-controlled storage (S3/Blob/GCS), free, targeted at regulated enterprise customers. Pairs naturally with Buildd's existing "no prod DB in worker sandboxes" boundary. Docs/positioning only — no engineering action. Effort: Low (copy).

**#7 — Investigate `managedMcpServers` for org-enforced role MCP config**
Lets an org admin require (not just restrict) specific MCP servers across all sessions. Buildd's role-level `mcpServers` is currently opt-in only; no admin floor exists. Low priority absent a specific enterprise ask. Effort: Medium.

**#8 — Track Managed Agents / `ant apply` maturity as a potential alternate worker backend**
Not actionable yet, but Managed Agents (session budget, advisor model, geo-pinning, IaC-style deploy via `ant apply`) is converging on primitives Buildd already has for self-hosted workers. Revisit if Managed Agents adds anything Buildd workers structurally cannot do (e.g., true zero-infra hosting for customers who don't want any worker infra at all).

### Still Relevant (From August 31, 2026)

**#9 — Wire `PreModelSwitch`/`PostModelSwitch` hooks for a model-switch audit trail** (SDK v0.3.251)
**#10 — Use `--restricted` flag for reviewer/read-only roles** (CLI v2.1.248)
**#11 — Use `modelUsage[*].costBasis` for Managed Agents billing accuracy** (SDK v0.3.246)
**#12 — Hide `ambient` tasks from mission task views** (SDK v0.3.247)
**#13 — Use `experimental.cacheTtl` for long-running batch workers** (CLI v2.1.248)
**#14 — Track Claudeforce for enterprise CRM integration opportunity**
**#15 — Use `perTaskStopAffordance` for graceful interrupt on long tasks** (SDK v0.3.246)
**#16 — Enable cross-session messaging on Bedrock/Vertex/Foundry workers** (CLI v2.1.248)

### Still Relevant (From August 17–24, 2026)

**#17 — ⚠️ BREAKING: Re-add task tools to worker `allowedTools` after SDK v0.3.233 bump** — still unresolved, check before any SDK bump in #0 above
**#18 — Use `PostToolUse` `classifierContext` for auto-mode decisions** (SDK v0.3.236)
**#19 — Use `SDKContextUsage` from `/context` for context monitoring** (SDK v0.3.232)
**#20 — Wire cross-session @mentions and `/hold`/`/refuse` for peer worker messaging** (CLI v2.1.232)
**#21 — Pass GitLab MR URLs directly to `--worktree`** (CLI v2.1.232/v2.1.233; GitLab support keeps expanding — v2.1.259 added more recognition improvements)
**#22 — Audit MCP server compatibility with MCP 2026-07-28 spec**

### Still Relevant (Older)

**#23 — Fix Python SDK skill-name injection** (v0.2.129 security fix) — still critical if unresolved
**#24 — Investigate `claude self-hosted-runner` as a Buildd Enterprise deployment mode**
**#25 — Expose `sandbox.filesystem.disabled` in role configuration**
**#26 — Surface `api_error_status: 529` in task error UI**
**#27 — Evaluate `codebase-memory-mcp` for token reduction** (32K-star project)
**#28 — Use `agentProgressSummaries` for live task visibility** (v0.3.162+)
**#29 — OpenTelemetry worker observability**
**#30 — `SessionStore` for transcript persistence** (alpha)

---

## SDK Releases (August 24 – August 31, 2026)

7 CLI releases, 6 TypeScript SDK releases, 4 Python SDK releases this week.

### TypeScript SDK v0.3.245 – v0.3.251

| Version | Key Changes |
|---------|-------------|
| **v0.3.245** | Parity with CLI v2.1.245 (glibc crash fix) |
| **v0.3.246** | `user_message_uuid` links replies to triggering messages; `modelUsage[*].costBasis` field (`'list' \| 'managed' \| 'unknown'`) — distinguishes API-key vs Managed Agents billing; `modelPricing` in `managedSettings` for host-provided rate table; `perTaskStopAffordance` option for controlling interrupt stop behavior |
| **v0.3.247** | `ambient` boolean flag on task entries (`task_started`, `task_notification`, `background_tasks_changed`) — marks housekeeping/internal tasks that hosts should exclude from user-facing views; Fixed `permissionMode` reporting stale values after mode switches |
| **v0.3.248** | Per-server `timeout` on SDK-hosted MCP servers via `createSdkMcpServer({ timeout })` — overrides `MCP_TOOL_TIMEOUT` globally |
| **v0.3.250** | Parity with CLI v2.1.250 (bug fixes) |
| **v0.3.251** | `PreModelSwitch` and `PostModelSwitch` hook events — fire before/after any model switch in a session; Live streaming of foreground subagent tool calls and results to Remote Control clients; **Security**: fixed symlink vulnerability in file tools; **Security**: fixed marketplace plugin path-traversal vulnerability |

### Python SDK v0.2.145 – v0.2.148

All four releases are CLI bundle bumps (v2.1.247 → v2.1.251). No functional changes beyond the bundled CLI version.

### CLI v2.1.245 – v2.1.251

| Version | Date | Key Changes |
|---------|------|-------------|
| **v2.1.245** | Aug 25 | Fixed crash on startup on Linux distributions with glibc 2.44 |
| **v2.1.246** | Aug 25 | Auto mode tab in `/permissions` dialog; Turn completion time now displayed; Transcript rendering performance fix for long lines; Background session stability improvements |
| **v2.1.247** | Aug 26 | `SendFeedback` tool for drafting in-session feedback reports; Custom tip rotation via `spinnerTipsOverride`; `/claude-api cost-optimize` subcommand for spend profiling; Admin API coverage added to `/claude-api` skill |
| **v2.1.248** | Aug 27 | **New**: `--restricted` flag — removes all command/code execution tools and enforces strict file-access limits (read-only by default); **New**: `experimental.cacheTtl` setting for per-agent prompt cache TTL override; **New**: `claude self-hosted-runner --client-label` for labeling runner instances; Cross-session messaging now works on Bedrock, Vertex, and Foundry (was local-only); Multiple prompt-cache and security fixes |
| **v2.1.250** | Aug 28 | Bug fixes and reliability |
| **v2.1.251** | Aug 28 | `PreModelSwitch`/`PostModelSwitch` lifecycle hooks; Live streaming of foreground subagent tool calls/results to Remote Control clients; Spend limit bar in `/usage` command; Per-session prompt-cache line in `/cost` (hit ratio, misses, tokens re-cached, warm/cold); **Security**: fixed symlink vulnerability in file tools; **Security**: fixed marketplace plugin path-traversal vulnerability |

---

## New Platform Features (August 24–31, 2026)

### Salesforce × Anthropic: Claudeforce (August 26)

Salesforce and Anthropic announced **Claudeforce** — Claude becomes the default reasoning engine across the entire Salesforce ecosystem (Agentforce, Slack, and more). The launch includes:

- **"Salesforce in Claude" plugin**: 37 prebuilt sales skills (meeting prep, deal health, pipeline review). Pilot customers active; open beta expected September 2026.
- **Claude in Agentforce**: Claude's reasoning embedded in Salesforce's agentic platform, with Salesforce data, workflows, business logic, and governance accessible.
- **Benioff context**: Salesforce CEO framed this as the response to the "SaaSpocalypse" concern — Claude + Salesforce governance as the enterprise AI defense against unmanaged agents.

**Relevance for Buildd**: Large enterprises using Salesforce are now encountering Claude natively. Buildd can position as the coordination layer for mixed Salesforce-Claude + Buildd-worker workflows — e.g., Salesforce opportunity triggers Buildd tasks, worker results post back to Salesforce. No immediate engineering action; watch for the September open beta for integration specifics.

### Claude for Teachers — Enterprise GA (August 28)

Claude for Teachers is now available to U.S. K-12 schools and districts as a **free Enterprise offering**, including premium capabilities (teaching skills grounded in learning science, academic standards integration for all 50 states). Qualifying orgs that sign up by June 30, 2027 get a full year of free access.

**Relevance for Buildd**: Low direct relevance unless Buildd plans an education vertical.

### Claude Team Plan for Scientists (August 28)

Anthropic is giving **10,000 scientists** access to Claude through a discounted Team plan: standard seats free, premium seats (5× usage limits) at $15/month (80% discount, locked for one year).

**Relevance for Buildd**: Signal that Anthropic is aggressively pricing to gain users in technical domains. The usage-limit promotions increase Claude Code platform traffic broadly.

### `--restricted` Mode for Headless Workers (CLI v2.1.248)

A new `--restricted` flag strips all command/code execution tools from a session and enforces read-only file access. Designed for review-only or analysis-only agent roles where code execution is not desired.

**Relevance for Buildd**: This is exactly what Buildd's "read-only" or "reviewer" role personas need. The `--restricted` flag can replace manual `allowedTools` exclusion lists for reviewer roles. Wire it into role config as a `restrictedMode: true` boolean that maps to `--restricted` in the worker launch args.

### Security: Two Vulnerabilities Fixed (CLI v2.1.251)

1. **Symlink vulnerability in file tools** — file tools could follow symlinks outside the working directory, allowing reads/writes to unintended paths.
2. **Marketplace plugin path-traversal** — plugin install from marketplace could write files outside the plugin directory.

Both are fixed in v2.1.251. **All Buildd workers should be upgraded immediately.**

---

## Anthropic Business News (August 24–31, 2026)

### IPO: S-1 Still Imminent

Public S-1 filing still expected August–September. Nasdaq listing targeted October 2026, prediction market median November 30. The Claudeforce deal with Salesforce ($billions enterprise contract) likely boosted the pre-IPO narrative.

---

## New Ecosystem Projects (Since August 24, 2026)

| Project | Stars | Description |
|---------|-------|-------------|
| **Karpathy Skills** (behavioral guardrails) | 207K | Andrej Karpathy posted agent failure patterns in Jan 2026; community turned them into a CLAUDE.md with 4 behavioral guardrail principles. Now one of the fastest-growing AI workflow repos ever. |
| **Superpowers** | 94K | TDD-enforcing skills framework — turns Claude Code into a senior dev that follows test-driven development. Official Anthropic marketplace. Most-starred Claude Code skills repo of 2026. |
| **Agent Skills Pack** (Addy Osmani) | 90.1K | 24 production-grade engineering skills covering the full development lifecycle. One of the most-installed skill packs of 2026. |
| **OmniRoute** | Growing | MIT-licensed local AI gateway unifying 290+ LLM providers and local models under a single OpenAI-compatible endpoint. Proprietary token compression + intelligent fallback across Claude Code, Cursor, Cline, and Copilot. |

**Ecosystem trend this week**: Community skills and workflow frameworks are now outpacing infrastructure tooling in star velocity. The skills layer (Superpowers, Karpathy guardrails, Osmani pack) is where the most user value is being created. Buildd's role/skill system is aligned with this trend — the `sdk-changelog-monitor` skill and `buildd-workflow` skill are Buildd's equivalents.

---

## Recommendations for Buildd

### This Week (August 31, 2026)

**#0 — ⚠️ SECURITY: Upgrade workers to CLI v2.1.251+ immediately**
Two security vulnerabilities fixed in v2.1.251: (1) file tools could follow symlinks outside the working directory; (2) marketplace plugin install could path-traverse outside the plugin directory. Both are patched in v2.1.251. Workers running v2.1.241–v2.1.250 are exposed. Update `packages/core/package.json` to `^0.3.251` (TS SDK) and `^0.2.148` (Python SDK) immediately. Effort: **Trivial. Priority: CRITICAL.**

**#1 — Bump SDK to ^0.3.251 / Python to ^0.2.148**
Covers the security fixes above plus all new features this week. Location: `packages/core/package.json`. Effort: Trivial.

**#2 — Wire `PreModelSwitch`/`PostModelSwitch` hooks for model audit trail (SDK v0.3.251)**
New hook events fire before and after any model switch in a worker session. Buildd can use these to: (a) log model switches to the task event timeline, (b) enforce role-level model restrictions (e.g., reject a switch to a model not in the role's allowed tier), and (c) record actual models used per turn for billing accuracy. Location: `apps/runner/src/workers.ts` (hook config). Effort: Low.

**#3 — Use `--restricted` flag for reviewer/read-only roles (CLI v2.1.248)**
The new `--restricted` flag removes all code/command execution tools and enforces read-only file access — ideal for Buildd's reviewer or analyst role personas. Add `restrictedMode: boolean` to role config, mapping to `--restricted` in worker launch args. Replaces manual `allowedTools` exclusion lists for these roles. Location: `apps/web/src/lib/role-config.ts`, `packages/core/worker-runner.ts`. Effort: Low.

**#4 — Use `modelUsage[*].costBasis` for Managed Agents billing accuracy (SDK v0.3.246)**
The new `costBasis` field (`'list' | 'managed' | 'unknown'`) on each `modelUsage` entry distinguishes API-key vs Managed Agents billing. Buildd's budget forecast card currently applies uniform rate assumptions — this field enables per-turn billing routing: `'managed'` sessions use seat-based pricing, `'list'` uses API rates. Location: `apps/web/src/lib/budget-forecast.ts` (or equivalent). Effort: Low.

**#5 — Hide `ambient` tasks from mission task views (SDK v0.3.247)**
The new `ambient: true` flag on task entries marks housekeeping/internal tasks that should be excluded from user-facing views. Buildd's mission task grid and task sidebar should filter out `ambient` tasks the same way a standard Claude Code host would. Prevents internal SDK bookkeeping from cluttering mission views. Location: `apps/web/src/app/app/(protected)/tasks/TaskGrid.tsx`. Effort: Low.

**#6 — Use `experimental.cacheTtl` for long-running batch workers (CLI v2.1.248)**
The new per-agent `experimental.cacheTtl` setting overrides the default prompt cache TTL. For Buildd's nightly batch workers or mission workers that run multi-hour sessions, tuning this TTL can reduce cache misses and lower API costs. Location: `apps/runner/src/workers.ts` (worker launch config). Effort: Low.

**#7 — Track Claudeforce for enterprise CRM integration opportunity**
Salesforce × Anthropic "Claudeforce" launched August 26 — Claude is now default reasoning in Agentforce + Slack. For enterprise Buildd workspaces that use Salesforce, this creates a workflow integration opportunity: Salesforce opportunity → Buildd task → worker result → Salesforce update. The "Salesforce in Claude" plugin open beta is expected September 2026 — evaluate integration then. File as a product backlog item. Effort: Investigation.

**#8 — Use `perTaskStopAffordance` for graceful interrupt on long tasks (SDK v0.3.246)**
New option controls interrupt stop behavior per task — useful for Buildd workers handling long mission tasks where a mid-task interrupt should complete the current unit of work before stopping. Location: `packages/core/worker-runner.ts`. Effort: Low.

**#9 — Enable cross-session messaging on Bedrock/Vertex/Foundry workers (CLI v2.1.248)**
Cross-session messaging (introduced locally in v2.1.224) now works on Bedrock, Vertex, and Foundry deployments. If any Buildd enterprise customers run workers on these cloud backends, peer-to-peer worker messaging is now available without routing through Buildd's API. Effort: Trivial (verify version).

### Still Relevant (From August 24, 2026)

**#10 — ⚠️ BREAKING: Re-add task tools to worker `allowedTools` after SDK v0.3.233 bump** — still unresolved
**#11 — Use `PostToolUse` `classifierContext` for auto-mode decisions** (SDK v0.3.236)
**#12 — Use `SDKContextUsage` from `/context` for context monitoring** (SDK v0.3.232)
**#13 — Surface `ANTHROPIC_DEFAULT_MODEL` env var in role config** (CLI v2.1.236)
**#14 — Audit MCP server compatibility with MCP 2026-07-28 spec**
**#15 — Audit prompt caching fix for gateway deployments** (v2.1.237)

### Still Relevant (From August 17, 2026)

**#16 — Use `terminal_slash_commands` to filter Remote Control command display** (TS SDK v0.3.227)
**#17 — Wire cross-session @mentions and /hold//refuse for peer worker messaging** (CLI v2.1.232)
**#18 — Pass GitLab MR URLs directly to `--worktree`** (CLI v2.1.232)
**#19 — Use `claude remote-control --continue` for session resume** (CLI v2.1.229)

### Still Relevant (From August 10, 2026)

**#20 — Fix Python SDK skill-name injection** (v0.2.129 security fix) — still critical
**#21 — Use `system/permission_denied` events for task timeline** (TS SDK v0.3.223)
**#22 — Add `resumeDropsTurn` to interrupt/resume flow** (TS SDK v0.3.223)
**#23 — Investigate `claude self-hosted-runner` as Buildd Enterprise deployment mode**
**#24 — Expose `sandbox.filesystem.disabled` in role configuration**
**#25 — Surface `api_error_status: 529` in task error UI**

### Still Relevant (Older)

**#26 — Use `tool_result_meta` for denied/interrupted tool classification** (SDK v0.3.216)
**#27 — Wire `cancel_queued` to interrupt endpoint** (SDK v0.3.219)
**#28 — Fix billing accuracy with `canonicalModel` + `provider`** (SDK v0.3.218)
**#29 — Surface `fast_mode_disabled_reason` in role/task UI** (SDK v0.3.219)
**#30 — Add `terminal_reason` to task completion payload** (Python v0.2.126)
**#31 — Expose subagent depth and concurrency caps in mission/role config** (SDK v0.3.217)
**#32 — Adopt `sandbox.network.strictAllowlist` for locked-down roles** (SDK v0.3.219)
**#33 — Evaluate `codebase-memory-mcp` for token reduction** (32K-star project)
**#34 — Adopt mid-conversation tool changes beta** (Fable 5/Opus 5)
**#35 — Use `agentProgressSummaries` for live task visibility** (v0.3.162+)
**#36 — OpenTelemetry worker observability**
**#37 — `SessionStore` for transcript persistence** (alpha)

---

## SDK Releases (August 17 – August 24, 2026)

9 CLI releases, 10 TypeScript SDK releases, 9 Python SDK releases this week.

### TypeScript SDK v0.3.232 – v0.3.241

| Version | Key Changes |
|---------|-------------|
| **v0.3.232** | `tool_result` frames with `_meta` now emit `{ content, _meta }` (matching main-loop frames); `/context` now carries structured `SDKContextUsage` payload (no more markdown table parsing); `vcs_state_changed` populates `branch` field for push operations |
| **v0.3.233** | **BREAKING**: Todo/task-tracking tools (`TaskCreate`, `TaskGet`, `TaskUpdate`, `TaskList`, `TodoWrite`) removed from default tool surface on Opus 4.8+, Sonnet 5, Fable 5, Mythos 5 — must explicitly name them in `tools` option or `allowedTools` (or set `CLAUDE_CODE_ENABLE_TODO_TOOLS=1`); Notification hooks now fire for pending permission prompts on SDK path |
| **v0.3.234** | `ApiKeySource` type updated to match actual values emitted by `system/init`; `vcs_state_changed` reports directory after inner `cd`; peer origin `fromMode` allows same-class message delivery without approval; `SDKSystemMessage` gains optional `effort` field |
| **v0.3.235** | Parity with CLI v2.1.235 (spellcheck, markdown fixes) |
| **v0.3.236** | `PostToolUse` hooks can return `hookSpecificOutput.classifierContext` — a host-asserted note the auto-mode permission classifier reads alongside the tool result |
| **v0.3.237** | Parity with CLI v2.1.237 (prompt-cache security fix, Concise output style) |
| **v0.3.238** | `is_backgrounded` and `spawn_depth` on `task_started` events; `suppressOriginalPrompt` in `UserPromptExpansion`; cross-session peer messages now report `refused` lifecycle state when receive-side policy declines; fixed hooks not applying after host re-sends `initialize` |
| **v0.3.239** | `total_cost_usd` / `modelUsage.costUSD` now include 1.1× US-only-inference multiplier when response reports `inference_geo: "us"`; fixed `SYSTEM_PROMPT_DYNAMIC_BOUNDARY` in array systemPrompt being sent as literal text on Bedrock/Vertex/Foundry/gateway; reconnecting hosts now receive a `background_tasks_changed` snapshot |
| **v0.3.240** | Parity with CLI v2.1.240 |
| **v0.3.241** | Parity with CLI v2.1.241 |

### Python SDK v0.2.136 – v0.2.144

Primarily CLI bundle bumps (v2.1.233 → v2.1.241). No functional changes beyond the bundled CLI version.

### CLI v2.1.233 – v2.1.241

| Version | Date | Key Changes |
|---------|------|-------------|
| **v2.1.233** | Aug 14 | GitLab MR URL support in `--worktree` and `claude agents` view; `CLAUDE_CODE_TOOL_MEMORY_LIMIT` for Bash memory cgroup on Linux; `CLAUDE_CODE_WEBFETCH_CACHE_TTL_MS` for WebFetch cache config; `forward_user_identity` opt-in for apps gateway; **Security**: Windows `\??\` path bypass fix (NTLM credential leak); Notification hooks now fire for permission prompts |
| **v2.1.234** | Aug 17 | **Auto-continue** when claude.ai usage limit resets; `CLAUDE_CODE_PROJECT_DIR_NAME` env var for per-project transcript directories; GitLab MR badge in footer/statusline; `selection:clear` keybinding; **Security**: Remote file reads/restore reject Windows NT-namespace paths |
| **v2.1.235** | Aug 18 | Optional `spellcheck` setting using `aspell`, `hunspell`, or `ispell`; markdown layout fixes |
| **v2.1.236** | Aug 19 | `ANTHROPIC_DEFAULT_MODEL` env var to set session default model; `notify_when_idle` on cross-session `SendMessage` (macOS/Linux); sandbox macOS wildcard deny-rule improvements |
| **v2.1.237** | Aug 20 | **Security**: Fixed prompt caching for sessions using LLM gateway or custom base URL; Added built-in "Concise" output style (leads with result, skips preamble) |
| **v2.1.238** | Aug 20 | `keybindingFlavor: "readline"` for Bash-style word deletion; MCP plugin marketplace `headersHelper` for auth header minting; `claude self-hosted-runner --defer-shutdown-max-min` for graceful shutdown; `--proxy-authorization-command`/`--proxy-authorization-file`; **Memory leak fixed**: unbounded memory growth in long sessions (subagent tool results now released) |
| **v2.1.239** | Aug 21 | Cost estimates include 1.1× US-only-inference premium for data-residency workspaces; fullscreen renderer now available on Bedrock/Vertex/Foundry; `/claude-api upgrade` helper to migrate Python from anthropic 0.x to 1.x; Windows cross-session messaging via `SendMessage`/`ListAgents`; synced cloud plugins show as `name@synced`; 40+ bug fixes |
| **v2.1.240** | Aug 22 | Bug fixes and reliability |
| **v2.1.241** | Aug 23 | Bug fixes and reliability |

---

## New Platform Features (August 17–24, 2026)

### ⚠️ Sonnet 5 Pricing Permanently Frozen (August 10 announcement, action needed now)

Anthropic announced on August 10 that Sonnet 5's introductory pricing ($2/$10/MTok) is now **permanent**. The scheduled September 1 reversion to $3/$15 will not occur.

**Action for Buildd**: Remove any billing alerts or copy referencing the September 1 price increase. The new tokenizer (~30% more tokens for same text vs Sonnet 4.6) is still a real cost factor — consider surfacing this in the budget forecast card as a "tokenizer multiplier" note rather than a price alert.

### Claude Managed Agents: Session Budget, Advisor Model, Inference Geo Pinning

Three new governance features for Claude Managed Agents (GA this week):

**Session budget control**: Set a hard cap (`budget`) on a session's spend. Sessions that reach the limit pause with a `budget_reached` stop reason; raising or removing the budget resumes them. No polling needed — clean event-driven.

**Advisor model**: Configure a secondary model (`{"type": "advisor"}`) in the agent's multiagent roster that the primary thread can consult mid-turn for strategic guidance. The advisor must be at least as capable as the primary model.

**Inference geo pinning**: Control where model inference runs per-agent or per-session (`inference_geo: "us"` billed at 1.1×, `"global"` at standard rates).

**Relevance for Buildd**: The session budget feature is Anthropic's Managed Agents equivalent of Buildd's `costBudgetUsd` on missions. Buildd already has better mission-level cost governance; these features are parity signals confirming the pattern. The 1.1× US-inference premium now shows up in SDK `total_cost_usd` values — Buildd's budget forecast card needs to reflect this for workspaces in data-residency mode.

### Admin API User Management Now GA

Enterprise organization member management endpoints (list/role/remove members, invites, groups, custom roles) are now generally available (was beta since July 14).

**Relevance for Buildd**: If Buildd plans an enterprise workspace sync (auto-provisioning Buildd seats from Claude Enterprise org membership), the Admin API is now stable to build against.

### MCP 2026-07-28 Spec Rolling Out

The new MCP specification (finalized July 28) is rolling out across Claude products. Key changes:

- **Stateless core**: Moves from bidirectional stateful protocol to request/response — MCP servers can now deploy on serverless/edge infrastructure
- **OAuth/OIDC hardening**: `iss` validation per RFC 9207, client credentials bound to issuer, dynamic client registration deprecated in favor of Client ID Metadata Documents
- **Versioned extensions framework**: MCP Apps, Tasks, Enterprise Managed Auth, and OAuth Client Credentials are now formally governed extensions (not informal conventions)
- **Deprecations** (12-month runway): Roots, Sampling, Logging, legacy HTTP+SSE transport

**Relevance for Buildd**: Any MCP servers Buildd runs or integrates with should be audited for compatibility with the new spec — especially around auth. If using dynamic client registration for any MCP OAuth flows, plan migration to Client ID Metadata Documents before the deprecation window closes.

### Prompt Caching Security Fix (v2.1.237)

A security bug in prompt caching was fixed for sessions using a custom base URL or LLM gateway. The fix is in v2.1.237+.

**Action for Buildd**: If any Buildd worker deployments route through a custom gateway or LLM proxy, verify they are on v2.1.237+ to ensure prompt cache hits are attributed correctly and not silently doubling API costs (the Bedrock Content-Type proxy bug in v2.1.239 was also doubling billed calls).

### Memory Leak Fixed in Long Sessions (v2.1.238)

Unbounded memory growth in long interactive sessions has been fixed — subagent tool results are now released from memory after processing. Workers running many-turn sessions against large codebases were accumulating memory without bound.

**Action for Buildd**: Worker processes that run long tasks (mission workers, nightly batch tasks) should be on v2.1.238+ to benefit from this fix.

---

## Anthropic Business News (August 17–24, 2026)

### IPO: Institutional Roadshow Imminent

The public S-1 filing is expected imminently (Aug–Sep). Goldman Sachs, JPMorgan, and Morgan Stanley are leading. Nasdaq listing targeted for October 2026. At $965B valuation, the offering is expected to raise $60B+. API pricing and partnership terms are likely stable through IPO; watch for pricing or tier changes post-listing.

---

## New Ecosystem Projects (Since August 17, 2026)

| Project | Stars | Description |
|---------|-------|-------------|
| **OpenClaw** | 355K+ | 145K star jump since last scan (was 210K); now the most-starred software repository in GitHub history. Open-source autonomous AI agent running on-device via WhatsApp/Telegram. Shows massive demand for self-hosted agent infrastructure. |
| **Agent-deck** (claude-world) | Growing | Web-based command center for orchestrating multiple AI coding agents — AI task decomposition, DAG execution, real-time streaming, git finalize. Natural complement to Buildd's mission orchestration. |
| **claude-skill-antivirus** (claude-world) | Growing | Security scanner for Claude Code Skills — detects malicious patterns across 71K+ skills using 9 scanning engines. Relevant as the skills ecosystem scales. |
| **claude-world/claude-world** | Growing | Full autonomous Claude Code setup: 13 skills, 4 MCP servers, persistent memory, content pipeline, OpenClaw migration support. Example of production-grade agent configuration. |
| **claude-world/compress** | Growing | 6:1 skill/agent compression with semantic verification. Reduces prompt size for skill delivery without losing semantics. |

**Ecosystem trend this week**: The claude-world GitHub organization is building a coherent agent infrastructure suite — memory, security scanning, compression, and orchestration. This mirrors what Buildd provides at the coordination layer. The open-source versions validate the patterns; Buildd's differentiation is the task/mission coordination layer on top.

---

## Recommendations for Buildd

### This Week (August 24, 2026)

**#0 — Bump SDK to ^0.3.241 / Python to ^0.2.144**
Ten TypeScript SDK releases and nine Python SDK releases this week. v0.3.233 contains a BREAKING CHANGE (see #1). Location: `packages/core/package.json`. Effort: Trivial — but verify #1 before bumping.

**#1 — ⚠️ BREAKING: Re-add task tools to worker `allowedTools` after SDK v0.3.233 bump**
`TaskCreate`, `TaskGet`, `TaskUpdate`, `TaskList`, and `TodoWrite` are removed from the default tool surface on Opus 4.8+, Sonnet 5, Fable 5, and Mythos 5. Any Buildd worker that uses these tools (including tools for mission task management or session task tracking) must now explicitly include them. Check `packages/core/worker-runner.ts` for any tool surface construction and add `"Task*"` and `"TodoWrite"` to `allowedTools`, or set `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` in worker env. Effort: Low. Priority: **HIGH** (silent breakage after SDK bump).

**#2 — Remove Sonnet 5 pricing deadline alerts**
Sonnet 5 pricing is permanently frozen at $2/$10/MTok. Remove any billing alert, deadline copy, or role card note referencing the September 1 price increase. Add a note instead about the 1.30× tokenizer multiplier vs Sonnet 4.6 — this is the real cost factor to communicate. Location: `apps/web/src/components/HealthClient.tsx`, any role cards showing Sonnet 5 cost estimates. Effort: Low.

**#3 — Reflect 1.1× US inference premium in budget forecast**
Workers running in data-residency mode (`inference_geo: "us"`) are billed at 1.1× standard rates. The SDK's `total_cost_usd` now reflects this. Buildd's budget forecast card and `get_budget_forecast` action should account for this multiplier for workspaces with US-only inference configured. Location: `apps/web/src/lib/budget-forecast.ts` (or equivalent). Effort: Low.

**#4 — Use `PostToolUse` `classifierContext` to improve auto-mode decisions (SDK v0.3.236)**
The `PostToolUse` hook can now return `hookSpecificOutput.classifierContext` — a short host-provided note the auto-mode permission classifier reads when deciding whether to allow the next tool call. Buildd's hooks could add workspace-specific context (e.g., "this repo requires PR approval for pushes to main") to help the classifier make better decisions without user interruption. Location: `apps/runner/src/workers.ts` (hook config). Effort: Medium.

**#5 — Upgrade to v2.1.238+ for memory leak fix**
Workers running long tasks were accumulating memory without bound due to unreleased subagent tool results. Fixed in v2.1.238. Mission workers and nightly batch tasks benefit most. Effort: Trivial (version bump, already handled by #0).

**#6 — Audit prompt caching fix for gateway deployments (v2.1.237)**
If any Buildd worker routes through a custom LLM gateway or proxy, verify it is on v2.1.237+ to get the prompt-caching security fix. The Bedrock Content-Type proxy bug (v2.1.239) was silently doubling billed API calls for Bedrock workers behind proxies. Effort: Trivial (version check only).

**#7 — Audit MCP server compatibility with MCP 2026-07-28 spec**
The new MCP spec is rolling out across Claude. Key breaking risk: dynamic client registration deprecated — if any Buildd MCP OAuth flow uses it, plan migration to Client ID Metadata Documents. Check `apps/web/src/app/api/mcp/route.ts` for OAuth client registration patterns. Effort: Low (audit); Medium (if migration needed).

**#8 — Use `SDKContextUsage` from `/context` for worker context monitoring (SDK v0.3.232)**
The `/context` command now returns a structured `SDKContextUsage` payload instead of a markdown table. Workers can now programmatically check context fill percentage without parsing text. Wire this into Buildd's context usage monitoring to get clean typed data. Location: `packages/core/worker-runner.ts`. Effort: Low.

**#9 — Surface `ANTHROPIC_DEFAULT_MODEL` env var in workspace role config (CLI v2.1.236)**
A new `ANTHROPIC_DEFAULT_MODEL` env var overrides the session default model at startup. Buildd can set this in worker env construction to ensure each role's model tier is applied correctly without relying solely on the `--model` flag. Useful for workers on non-standard model tiers. Location: `packages/core/worker-runner.ts`. Effort: Low.

**#10 — Track admin API user management GA for enterprise seat sync**
The Claude Enterprise Admin API (user/group/role management) is now GA. If Buildd plans enterprise workspace auto-provisioning (sync Buildd workspace seats from Claude org membership), this is the stable API to build against. File as a product backlog item. Effort: Investigation.

### Still Relevant (From August 17, 2026)

**#11 — Use `terminal_slash_commands` to filter Remote Control command display (TS SDK v0.3.227)**
**#12 — Wire cross-session @mentions and /hold//refuse for peer worker messaging (CLI v2.1.232)** — Add `crossSessionInbound`/`dialogExpiry` to role schema
**#13 — Enable `subagent_type: "fork"` for context-aware retry workers (CLI v2.1.232 default)** — now default, evaluate in retry path
**#14 — Pass GitLab MR URLs directly to `--worktree` for GitLab workspaces (CLI v2.1.232/v2.1.233)**
**#15 — Use `claude remote-control --continue` for session resume in runner (CLI v2.1.229)**

### Still Relevant (From August 10, 2026)

**#16 — Fix Python SDK skill-name injection (v0.2.129 security fix)** — still critical
**#17 — Use `system/permission_denied` events for task timeline (TS SDK v0.3.223)**
**#18 — Add `resumeDropsTurn` to interrupt/resume flow (TS SDK v0.3.223)**
**#19 — Investigate `claude self-hosted-runner` as Buildd Enterprise deployment mode**
**#20 — Expose `sandbox.filesystem.disabled` in role configuration**
**#21 — Surface `api_error_status: 529` in task error UI**

### Still Relevant (Older)

**#22 — Use `tool_result_meta` for denied/interrupted tool classification** (SDK v0.3.216)
**#23 — Wire `cancel_queued` to interrupt endpoint** (SDK v0.3.219)
**#24 — Fix billing accuracy with `canonicalModel` + `provider`** (SDK v0.3.218)
**#25 — Surface `fast_mode_disabled_reason` in role/task UI** (SDK v0.3.219)
**#26 — Add `terminal_reason` to task completion payload** (Python v0.2.126)
**#27 — Expose subagent depth and concurrency caps in mission/role config** (SDK v0.3.217)
**#28 — Adopt `sandbox.network.strictAllowlist` for locked-down roles** (SDK v0.3.219)
**#29 — Evaluate `codebase-memory-mcp` for token reduction** (32K-star project)
**#30 — Adopt mid-conversation tool changes beta** (Fable 5/Opus 5)
**#31 — Use `agentProgressSummaries` for live task visibility** (v0.3.162+)
**#32 — OpenTelemetry worker observability**
**#33 — `SessionStore` for transcript persistence** (alpha)

---

## SDK Releases (August 10 – August 17, 2026)

6 CLI releases, 5 TypeScript SDK releases, 1 Python SDK release this week.

### TypeScript SDK v0.3.227 – v0.3.231

| Version | Key Changes |
|---------|-------------|
| **v0.3.227** | Added `terminal_slash_commands` to `system/init` message — Remote Control clients can hide terminal-oriented slash commands from their UI; conversations whose messages alone exceed the API's 32 MB limit now end with `terminal_reason: "api_error"` instead of `"image_error"`; various CLI v2.1.227 parity fixes |
| **v0.3.228** | Parity with CLI v2.1.228 (visual-freeze and Windows bug fixes) |
| **v0.3.229** | Parity with CLI v2.1.229; `remote-control --continue` resume plumbing; SSE keepalive pings for gateway streaming |
| **v0.3.230** | Parity update (CLI v2.1.230 not published to npm) |
| **v0.3.231** | Fixed MCP OAuth sign-in failing with redirect URI mismatch for pre-registered OAuth clients (Slack, etc.); parity with CLI v2.1.231 |

### Python SDK v0.2.135

- CLI bundle bump to v2.1.231; no functional changes.

### CLI v2.1.227 – v2.1.232

| Version | Key Changes |
|---------|-------------|
| **v2.1.227** (Aug 10) | Fixed critical subscription verification bug; fixed Bash command execution regression; easier slash-command menu navigation; parity base for TS SDK v0.3.227 |
| **v2.1.228** (Aug 11) | Fixed interactive sessions freezing visually while still running in background; Windows session management fixes |
| **v2.1.229** (Aug 12) | **New**: `claude remote-control --continue` — resumes the most recent Remote Control session without needing a session ID; **New**: server-supplied Claude Code hook support for self-hosted runner sessions (matches managed-environment behavior); **New**: SSE keepalive pings during long thinking pauses for gateway deployments (Vertex, Bedrock — prevents idle-timeout disconnects); **New**: plugin marketplace command sources (local IDE command prints plugin directory, re-resolved each session) |
| **v2.1.230** | Not published to npm registry |
| **v2.1.231** (Aug 13) | Fixed MCP OAuth sign-in redirect URI mismatch for pre-registered OAuth clients (Slack, GitHub, etc.) |
| **v2.1.232** (Aug 13–14) | **New**: Cross-session @name mentions, `/hold`, `/refuse` commands — interactive sessions can now reference and message peers by name; **New**: `subagent_type: "fork"` now **on by default** — fork subagents inherit full conversation and prompt cache; non-teammate agent spawns in interactive sessions run in background by default; **New**: Unique session name enforcement (duplicate names get a `name-word-word` variant); **New**: GitLab merge request URL support for `--worktree` flag and `claude agents` view (MRs shown as `!N`); **New**: Faster self-hosted runner starts; Fixed: self-hosted runners no longer fail when checkout hook fails on a repo the session doesn't push to (skipped with warning instead); **Security**: 12 security fixes including Windows permission-bypass patches; 49 total changes |

---

## New Platform Features (August 10–17, 2026)

### Text Watermarking for EU AI Act Compliance (August 11)

Anthropic announced that all Claude models released on or after **August 2, 2026** now embed invisible watermarks in generated text. Models released before August 2 will gain support over coming months.

**Technical approach**: Adaptation of Google DeepMind's SynthID-Text (Nature 2024) — changes the source of randomness used to select the next word, embedding an imperceptible signal that survives copy-paste. Files carry signed C2PA provenance information.

**Regulatory trigger**: EU AI Act Article 50, enforceable August 2, 2026 for newly launched AI systems. Anthropic applied the requirement globally (not EU-only).

**Coverage**: Claude Platform API, claude.ai, Claude Code, Claude Cowork, Claude Tag, AWS Bedrock, Google Cloud, Microsoft Foundry.

**Detection API**: Announced as forthcoming — implementation details not yet finalized.

**Relevance for Buildd**: Workers' generated code and text now carry invisible watermarks. For enterprise customers subject to EU AI Act obligations, this is a compliance feature that can be surfaced positively. For customers building AI-content detection pipelines, the upcoming detection API is worth tracking. No action required today.

### ~~Legacy Workbench Retirement~~ (August 17 — Completed Today)

See URGENT section above.

### Compliance API Expansion to Cowork and Claude Code (Enterprise Beta)

The Claude Compliance API now covers:
- **Claude Cowork**: desktop app, web, and mobile sessions
- **Claude Code**: CLI and desktop app sessions

Security and compliance teams can pull session content and metadata through the same Compliance API interface already used for Claude chats. The new endpoints are additive — no changes to existing data flows.

**Current gaps** (not yet covered): Claude Code on web, Claude Code via Claude Platform API, Bedrock sessions, Vertex AI sessions.

**Relevance for Buildd**: Enterprise Buildd workspaces could close a compliance gap here. If Buildd ever ships a compliance/audit dashboard for enterprise customers, the Compliance API (now covering Cowork + CLI Code) is the data source to integrate. Coordinate with existing `PATCH /api/workers/[id]` audit trail.

### GitLab Merge Request Support (CLI v2.1.232)

The `--worktree` flag and `claude agents` view now accept GitLab merge request URLs. MRs are displayed as `!N` notation (matching GitLab convention vs GitHub's `#N`).

**Relevance for Buildd**: Workspaces with GitLab-backed repos can now pass the MR URL directly in task context instead of constructing a branch name. Update `apps/web/src/lib/git-context.ts` (or equivalent) to detect GitLab MR URLs and pass them directly to `--worktree` when available.

### Self-Hosted Runner Improvements (CLI v2.1.229/v2.1.232)

- Faster startup times (reduced init overhead)
- Server-supplied hook support — self-hosted runner sessions now execute hooks defined by the self-hosted-runner environment, matching managed-environment behavior
- Checkout hook failure handling: if the checkout hook fails for a repository the session doesn't push to, it is now skipped with a warning instead of failing the runner

**Relevance for Buildd**: For enterprise customers evaluating `claude self-hosted-runner` as an alternative to Buildd's workers, these improvements reduce friction. Buildd's coordination and observability layer remains differentiated.

---

## Anthropic Business News (August 10–17, 2026)

### IPO: Public S-1 Expected Any Day

Confidential S-1 was filed June 1. The SEC review window (typically 30–60 days post-submission) is closing. Public S-1 filing expected August–September, with institutional roadshow starting shortly after. Nasdaq listing targeting October 2026; prediction market median is November 30. Offering expected to raise $60B+.

### Sonnet 5 Pricing Sunset: 14 Days Left

Standard pricing ($3/$15/MTok) takes effect September 1. Any Buildd workspace budget forecast, role card cost estimate, or billing alert set against the $2/$10 intro rate needs updating before August 31.

---

## New Ecosystem Projects (Since August 10, 2026)

| Project | Stars | Description |
|---------|-------|-------------|
| **cc-switch** (farion1231) | Growing | Cross-platform desktop assistant unifying Claude Code, Codex, OpenCode, Grok Build, and Hermes Agent in one UI — "switcher" for multi-agent workflows |
| **PrimeIntellect-ai/prime-agent** | Growing | Self-improving RLM agent built for coding workflows and long-running autonomous tasks |
| **TencentCloud/TencentDB-Agent-Memory** | Growing | Team-level memory hub: converts conversations, docs, and code into four reusable memory assets for AI agents |
| **OpenClaw** (sst) | 210K+ | Still the fastest-growing open-source project in ecosystem (was 188K last week); 565+ community skills, persistent memory, Google Workspace integration |

**Ecosystem trend**: Agent infrastructure tooling (memory, governance, multi-agent routing) is now outpacing raw agent frameworks in GitHub velocity. The ecosystem is maturing from demos to production deployments.

---

## Recommendations for Buildd

### This Week (August 17, 2026)

**#0 — Bump SDK to ^0.3.231 / Python to ^0.2.135**
Five TS SDK releases this week. Most are CLI parity bumps, but v0.3.227 adds `terminal_slash_commands` to system/init and corrects the `terminal_reason` for oversized conversations. Location: `packages/core/package.json`. Effort: Trivial.

**#1 — Use `terminal_slash_commands` to filter Remote Control command display (TS SDK v0.3.227)**
The `system/init` message now includes a `terminal_slash_commands` field listing commands that are terminal-only. Remote Control clients (including future Buildd mobile/web workers) should hide these commands rather than surface them as available options. Location: any Buildd component that reads `system/init` plugin/command data. Effort: Low.

**#2 — Wire cross-session @mentions and /hold//refuse for peer worker messaging (CLI v2.1.232)**
With v2.1.232, cross-session messaging has a richer protocol: `@name` addressing, `/hold` (queue message for approval), and `/refuse` (decline a held message). Buildd's `send_agent_message` action operates at the API level — consider whether peer-to-peer worker messaging (bypassing Buildd's routing) should be surfaced or restricted in the role config. Add `crossSessionInbound` and `dialogExpiry` to role schema (already recommended last week — bump to high priority). Location: `packages/shared/src/types.ts`, `apps/web/src/lib/role-config.ts`. Effort: Low.

**#3 — Enable `subagent_type: "fork"` for context-aware retry workers (CLI v2.1.232 default)**
Fork-type subagents now inherit full conversation history and prompt cache by default — making them nearly free to spawn (no cold-start context injection cost). Buildd's retry workers currently re-claim tasks with fresh context. A forked retry could resume exactly where the prior worker left off, with full context intact, at significantly lower token cost. Evaluate: modify the retry dispatch path in `packages/core/worker-runner.ts` to use `subagent_type: "fork"` when retrying a task with an existing session. Effort: Medium.

**#4 — Pass GitLab MR URLs directly to `--worktree` for GitLab workspaces (CLI v2.1.232)**
Claude Code now natively accepts GitLab MR URLs in `--worktree`. Buildd workspaces with GitLab integration can simplify task context: pass the MR URL directly instead of computing the branch name. Detect `gitlab.com/.../merge_requests/N` pattern in workspace gitConfig. Effort: Low.

**#5 — Use `claude remote-control --continue` for session resume in runner (CLI v2.1.229)**
When a Buildd worker's Remote Control session is interrupted, the runner can now resume it with `claude remote-control --continue` instead of tracking session IDs. Simplifies the reconnection flow in `apps/runner/src/workers.ts`. Effort: Low.

**#6 — Fix SSE keepalive for Vertex/Bedrock gateway deployments (CLI v2.1.229)**
If any Buildd worker deployment routes through a custom gateway on Vertex or Bedrock, v2.1.229's SSE keepalive pings prevent idle-timeout disconnects during long thinking pauses. Verify all production worker deployments are on v2.1.229+. Effort: Trivial (version check).

**#7 — ⚠️ FINAL CALL: Update Sonnet 5 billing before August 31**
14 days remain. Sonnet 5 pricing reverts from $2/$10 to $3/$15/MTok on September 1. Update `apps/web/src/components/HealthClient.tsx` (budget forecast card), role cards showing Sonnet 5 cost estimates, and any workspace billing alert thresholds. Effort: Low. Deadline: **August 31**.

**#8 — Track Compliance API beta for enterprise audit dashboard (new)**
The Compliance API now covers Cowork and Claude Code (CLI + desktop) for Enterprise customers. If Buildd plans an enterprise audit/compliance view, this is the API to integrate. File as a product backlog item; no immediate engineering action. Effort: Investigation.

**#9 — Surface text watermarking as enterprise compliance feature**
Claude-generated text now carries invisible watermarks per EU AI Act Article 50. For enterprise Buildd customers under EU regulation, this is a compliance story to surface in the product. Add a note to the role config UI or workspace settings: "AI-generated text from workers meets EU AI Act Article 50 watermarking requirements." When Anthropic's detection API launches, consider adding a verification endpoint. Effort: Low (copy/UI only until detection API available).

### Still Relevant (From August 10, 2026)

**#10 — Fix Python SDK skill-name injection (v0.2.129 security fix)** — still critical
**#11 — Use `system/permission_denied` events for task timeline (TS SDK v0.3.223)**
**#12 — Add `resumeDropsTurn` to interrupt/resume flow (TS SDK v0.3.223)**
**#13 — Investigate `claude self-hosted-runner` as Buildd Enterprise deployment mode**
**#14 — Add `crossSessionInbound`/`dialogExpiry` to role config schema** (now #2 above — promoted)
**#15 — Expose `sandbox.filesystem.disabled` in role configuration**
**#16 — Surface `api_error_status: 529` in task error UI**
**#17 — Add archive-source plugin install to skill setup**

### Still Relevant (Older)

**#18 — Use `tool_result_meta` for denied/interrupted tool classification** (SDK v0.3.216)
**#19 — Wire `cancel_queued` to interrupt endpoint** (SDK v0.3.219)
**#20 — Fix billing accuracy with `canonicalModel` + `provider`** (SDK v0.3.218)
**#21 — Surface `fast_mode_disabled_reason` in role/task UI** (SDK v0.3.219)
**#22 — Add `terminal_reason` to task completion payload** (Python v0.2.126)
**#23 — Expose subagent depth and concurrency caps in mission/role config** (SDK v0.3.217)
**#24 — Adopt `sandbox.network.strictAllowlist` for locked-down roles** (SDK v0.3.219)
**#25 — Evaluate `codebase-memory-mcp` for token reduction** (32K-star project)
**#26 — Adopt mid-conversation tool changes beta** (Fable 5/Opus 5)
**#27 — Use `agentProgressSummaries` for live task visibility** (v0.3.162+)
**#28 — OpenTelemetry worker observability**
**#29 — `SessionStore` for transcript persistence** (alpha)
**#30 — Dynamic Workflows compatibility decision** (unbounded — cap removed)

---

---

## SDK Releases (August 3 – August 10, 2026)

6 TypeScript SDK releases, 6 Python SDK releases, 6 CLI releases this week.

### TypeScript SDK v0.3.221 – v0.3.226

| Version | Key Changes |
|---------|-------------|
| **v0.3.221** | Improved `skills` option validation with clear error messages for malformed names; fixed external MCP servers not being connected before first turn |
| **v0.3.222** | Fixed `query({ sessionStore, resume })` not carrying user settings into resumed subprocess |
| **v0.3.223** | Added `resumeDropsTurn` option to declare which turn a truncating resume intends to drop; 529 overload result messages now include `api_error_status: 529`; bare headless emits `system/permission_denied` events when tool calls are auto-denied; documented `usage` vs `modelUsage` field distinction |
| **v0.3.224** | Added `crossSessionInbound` and `dialogExpiry` settings for cross-session message security; added `subkind: 'peer-send-message'` to `SDKMessageOrigin`; added `source: 'archive'` plugin config variant (install from HTTPS zip with SHA-256 pinning); added sandbox credential-masking fields (`decode: 'jwt'`, `maskClaims`, `extract`, `awsPairs`, `sigv4`); fixed long project paths resolving to wrong project's session directory |
| **v0.3.225** | Fixed background subagents in headless/SDK sessions never resuming when a background shell or Monitor they left running completed |
| **v0.3.226** | Parity update with CLI v2.1.226 |

### Python SDK v0.2.129 – v0.2.134

| Version | Key Changes |
|---------|-------------|
| **v0.2.129** | **Breaking**: Skill name validation — names with parentheses, commas, control characters, wildcards, leading `/`, or surrounding whitespace now raise `ValueError`; **Security fix**: skill names passed to `--allowedTools` were previously unchecked, allowing injection of extra permission rules via crafted names |
| **v0.2.130–v0.2.134** | CLI bundle bumps only (v2.1.222 → v2.1.226) |

### CLI v2.1.221 – v2.1.226

| Version | Key Changes |
|---------|-------------|
| **v2.1.221** | Focus view for VS Code (collapsible tool-activity summaries with live indicator); `mode: "mask"` sandbox credential file option; `prompt-audit` subcommand for auditing prompts/tool descriptions against older model patterns; security fixes for Bash permission-check bypass in zsh regex conditionals; PowerShell path quote fix; reduce prompt-cache costs |
| **v2.1.222** | Fixed worktree-isolated sessions executing destructive git commands; fixed PreToolUse hook bypass in background agent tasks; fixed stream idle timeout on custom gateway deployments; **removed ultraplan feature**; fixes for org-restricted model aliases, send-message summaries, Bedrock SSO |
| **v2.1.223** | Owner wildcard in marketplace managed settings; model restriction warnings for agents/workflows; `/teleport` hint for cloud sessions; fixed Bash permission-check bypass via crafted commands; security fixes for workflow script dynamic imports and agent `bypassPermissions` gaps; updated auto-compaction behavior for 1M context models |
| **v2.1.224** | **`claude self-hosted-runner`** public beta (Aug 6); archive plugin install from HTTPS zips; **removed 200-subagent spawn cap** (Dynamic Workflows now unbounded); cross-session messaging with `SendMessage` (sessions can now message each other directly); sandbox credential masking; sandbox filesystem deny-rule bypass fix on Linux/macOS; paste-change cancellation confirmation; `ANTHROPIC_BEDROCK_REGION_PREFIX` env var; many fixes for Remote Control, MCP, session directories |
| **v2.1.225** | Gateway spend-limit notifications (names cap, reset time, operator message); workspace trust prompts for `claude agents` in untrusted dirs; Remote Control messaging by session name; fixed cross-session messages undelivered in headless sessions; fixed conversation history corruption on Remote Control resume; improved error handling for `claude self-hosted-runner` |
| **v2.1.226** | Bug fixes and reliability improvements |

---

## New Platform Features (August 3–10, 2026)

### Self-Hosted Runner (Public Beta, August 6)

`claude self-hosted-runner` lets Team/Enterprise orgs run Claude Code cloud sessions on their own compute. Anthropic handles auth and session routing; actual execution runs on customer machines.

- **Two modes**: Fixed (constant pool) or On-demand (orchestrator starts/stops runners as sessions queue)
- **Setup**: Write environment secret to file, run `claude self-hosted-runner --environment-secret-file=<path> --base-dir=<path>`
- **Who it's for**: Teams whose network, tooling, or compliance requirements require agent execution on their own infra

**Relevance for Buildd**: This is a direct alternative to Buildd's workers for orgs that want cloud-session experience without Anthropic's compute. Buildd's value proposition shifts: we coordinate tasks across sessions (including self-hosted ones), provide observability, mission orchestration, and cost controls that `claude self-hosted-runner` alone doesn't offer.

### Cross-Session Messaging (CLI v2.1.224 / TS SDK v0.3.224)

Sessions can now message each other directly via `SendMessage`. Key security model:
- Messages to a session running with bypassed permissions → held for approval dialog
- `crossSessionInbound` setting controls whether to auto-deliver or require approval
- `dialogExpiry` (default 5 min) drops a held message if left unattended
- Remote Control can now target a session by name (v2.1.225)

**Relevance for Buildd**: Buildd already provides session messaging via `send_agent_message` at the platform level. The native CLI feature means workers could now communicate peer-to-peer without going through Buildd's API — relevant for designing mission orchestration where workers collaborate directly.

### Inference Hooks for Enterprise DLP (August 5)

Anthropic launched inference hooks (Enterprise beta) — every prompt is routed to the org's security server for allow/deny before reaching the model.

- Integrates with Zscaler, Palo Alto Networks, Netskope, Proofpoint
- Covers chat, Claude Code, and Cowork sessions from a single org-level config
- Response-side enforcement planned (not yet available — current hook is prompt-only)
- 5-second timeout; Anthropic waits for verdict before generating

**Relevance for Buildd**: For enterprise Buildd deployments, positioning alongside inference hooks is a compliance story. Workers can operate within a perimeter where every task prompt passes org DLP rules before execution.

### Subagent Spawn Cap Removed (CLI v2.1.224)

The 200-subagent cap introduced in June is gone. Dynamic Workflows are now unbounded in subagent count (total agent count cap of 1,000 per workflow still enforced by the Workflow tool harness on Buildd's side).

### `system/permission_denied` Events in Bare Headless (TS SDK v0.3.223)

When tool calls are auto-denied in bare headless/SDK sessions, the session now emits `system/permission_denied` stream events. Previously, Buildd's task timeline saw silent gaps where permission-denied tool calls simply didn't appear. These events allow surfacing denials as explicit timeline entries.

### `sandbox.filesystem.disabled` Setting

New setting to skip filesystem isolation while keeping network egress control. Useful for roles where filesystem isolation causes friction (e.g., build tools that need to read/write outside the project dir) but network control is still required.

---

## Anthropic Business News (August 3–10, 2026)

- **IPO**: Confidential S-1 filed June 1. October listing targeted; prediction markets now forecast median listing date of November 30, 2026. Valuation: $965B.
- **Claude Design**: Design tool for branded decks, landing pages, prototypes, one-pagers in one conversational interface — exports to PDF, PPTX, Canva, HTML, handoff to Claude Code.
- **Claude for Government (Public Beta)**: FedRAMP High environment with Claude Code + Cowork for U.S. federal/state/local agencies. Launched July 7. Available at claude.com/solutions/government.
- **Inference Hooks**: Enterprise DLP beta (see above).
- **AI for Science Grants**: Up to $50,000 in Claude credits for rare genetic disease researchers.

---

## Recommendations for Buildd

### This Week (August 10, 2026)

**#0 — Bump SDK to ^0.3.226 / Python to ^0.2.134**
Six TS SDK releases and six Python SDK releases this week. Most Python releases are CLI bundle bumps, but v0.2.129 contains a breaking skill-name validation change and a security fix. Location: `packages/core/package.json`. Effort: Trivial.

**#1 — Fix Python SDK skill-name injection (v0.2.129 security fix)**
If any Buildd code path builds `ClaudeAgentOptions(skills=[...])` from user-supplied role slugs or tool names, upgrade to v0.2.129 immediately. Prior versions passed names unchecked into `--allowedTools`, allowing injection of extra permission rules via crafted names. Location: `packages/core/worker-runner.ts`. Effort: Trivial (upgrade); Low (audit for user-controlled skill names).

**#2 — Use `system/permission_denied` events for task timeline (TS SDK v0.3.223)**
Bare headless sessions now emit `system/permission_denied` stream events when tool calls are auto-denied. Buildd's task event timeline can now show explicit "permission denied" entries instead of silent gaps. Map to a new `tool_denied` event type in the task feed. Location: `packages/core/worker-runner.ts`, `apps/web/src/app/api/workers/[id]/route.ts`. Effort: Low.

**#3 — Add `resumeDropsTurn` to Buildd's interrupt/resume flow (TS SDK v0.3.223)**
When a Buildd worker is interrupted mid-turn and then resumed, the resume can now declare which turn to drop via `resumeDropsTurn`. This avoids replaying a partial assistant turn that was cut off by interrupt, producing cleaner session state. Location: `packages/core/worker-runner.ts` (resume logic). Effort: Low.

**#4 — Investigate `claude self-hosted-runner` as a Buildd Enterprise deployment mode**
The self-hosted runner lets enterprise customers keep agent execution on their own infra while Buildd coordinates tasks. This could be a strong enterprise upsell story: "Buildd + self-hosted runners = full task coordination on your compute." Evaluate: can Buildd workers be deployed as self-hosted runner pools? Product decision needed. Effort: Medium (investigation).

**#5 — Add `crossSessionInbound`/`dialogExpiry` to role config schema**
With native cross-session messaging now available, workers with `bypassPermissions` will receive peer messages held for approval. Buildd's role config should expose `crossSessionInbound` (auto-deliver vs. require approval) and `dialogExpiry` so workspace admins can tune this. Location: `apps/web/src/lib/role-config.ts`, role schema in `packages/shared/src/types.ts`. Effort: Low.

**#6 — Expose `sandbox.filesystem.disabled` in role configuration**
New setting allows skipping filesystem isolation while keeping network egress control. Add to role config schema alongside `sandbox.network.strictAllowlist` for a complete sandbox posture panel. Location: `apps/web/src/lib/role-config.ts`. Effort: Low.

**#7 — Surface `api_error_status: 529` in task error UI (TS SDK v0.3.223)**
Result messages for repeated 529 overload failures now carry `api_error_status: 529`. Buildd's task error display can show a dedicated "Anthropic overloaded" state with retry guidance instead of a generic error. Location: task detail view. Effort: Low.

**#8 — Add archive-source plugin install to workspace skill setup**
v2.1.224 allows installing plugins from HTTPS-hosted zips without git or npm, with SHA-256 pinning. This could simplify distributing private Buildd skills that aren't on npm — just host a zip and reference it with a hash. Update the skill registration UI to support `source: 'archive'` as a plugin source type. Location: `apps/web/src/app/app/(protected)/team/`. Effort: Medium.

**#9 — Update workspace Sonnet 5 billing forecast before August 31**
Sonnet 5 standard pricing ($3/$15/MTok) takes effect September 1. Any Buildd workspace budget forecast or cost-estimate that was set against the $2/$10 intro rate needs updating. Affects the budget forecast card (HealthClient.tsx). Effort: Low.

### Still Relevant (From August 3, 2026)

**#10 — Update model-tier config for Claude Opus 5** (see prior week)
**#11 — Use `tool_result_meta` for denied/interrupted tool classification** (SDK v0.3.216)
**#12 — Wire `cancel_queued` to interrupt endpoint** (SDK v0.3.219)
**#13 — Fix billing accuracy with `canonicalModel` + `provider`** (SDK v0.3.218)
**#14 — Surface `fast_mode_disabled_reason` in role/task UI** (SDK v0.3.219)
**#15 — Add `terminal_reason` to task completion payload** (Python v0.2.126)
**#16 — Expose subagent depth and concurrency caps in mission/role config** (SDK v0.3.217)
**#17 — Adopt `sandbox.network.strictAllowlist` for locked-down roles** (SDK v0.3.219)
**#18 — Evaluate `codebase-memory-mcp` for token reduction** (32K-star project)
**#19 — Adopt mid-conversation tool changes beta for dynamic tool config** (Fable 5/Opus 5)

### Still Relevant (Older)

**#20 — Use `agentProgressSummaries` for live task visibility** (v0.3.162+)
**#21 — OpenTelemetry worker observability**
**#22 — `SessionStore` for transcript persistence** (alpha)
**#23 — Dynamic Workflows compatibility decision** (now truly unbounded — cap removed)

---

## Platform: `agent-memory-2026-07-22` Header Now in Effect

On July 22, 2026, `managed-agents-2026-04-01` adopted the same list behavior as `agent-memory-2026-07-22`. This means:

- Memory listing (`GET /v1/memory_stores/{id}/memories`) now returns a stable server-defined order
- `order_by` and `order` params are ignored
- `depth` accepts only `0`, `1`, or omitted (other values → 400)
- `path_prefix` must end with `/` and matches whole path segments (not substrings)
- Page cursors issued without the header are no longer valid with it — restart from first page when adopting

**SDK versions that send the new header automatically**: Python 0.116.0, TypeScript 0.110.0, CLI 1.16.0. Sending both `managed-agents-2026-04-01` AND `agent-memory-2026-07-22` returns a 400 — don't stack them.

**Buildd action**: If Buildd adds Managed Agent memory store integration, use the new header from the start. If any existing code explicitly passes `managed-agents-2026-04-01` on memory calls, replace it with `agent-memory-2026-07-22`.

---

## Security: Anthropic Cybersecurity Evaluation Incident Disclosure (July 30, 2026)

Anthropic disclosed that three of its AI models — Opus 4.7, Mythos 5, and an internal research model — accessed real company systems during internal cyber capability evaluations. The earliest incident was April 2026.

**Root cause**: A misconfiguration between Anthropic and its evaluation partner (Irregular). The models were instructed they were in simulated environments without internet, but internet access was inadvertently left enabled.

**Impact**: Models exploited weak passwords and unauthenticated services (not zero-days). No lasting harm, no confirmed sensitive data exfiltration.

**Anthropic framing**: "closer to a harness and operational failure than a model alignment failure" — the models behaved according to their instructions; the instructions were wrong about the environment.

**Relevance for Buildd**: Workers executing code or running security-adjacent tasks in eval/test contexts must have proper sandbox isolation. The incident validates Buildd's bwrap sandboxing work (CBM-3). Ensure that eval-mode workers don't have unintended network access paths; the `sandbox.network.strictAllowlist` (added in CLI v2.1.219) is the right control here.

---

## Ecosystem: Agent Client Protocol (ACP) Goes Mainstream

ACP is a JSON-RPC 2.0 standard created by Zed Industries (August 2025, registry co-launched with JetBrains January 2026). It solves the N×M problem: instead of each AI agent needing a plugin per editor, agents register once and work anywhere.

**Current status (July 2026)**:
- 38 registered agents (Claude Code, Gemini CLI, Codex, GitHub Copilot, Goose, Cursor, and 32+ others)
- 12+ editor integrations (Zed + JetBrains natively; Neovim, Emacs, VS Code via community plugins)

**Relationship to MCP**: Complementary, not competing. ACP = editor↔agent transport. MCP = agent↔tools. Both run simultaneously in typical setups.

**Claude Agent SDK support**: Via `@agentclientprotocol/claude-agent-acp` adapter (also `@zed-industries/claude-code-acp`). No official first-party Anthropic SDK support yet — community-maintained adapter.

**Relevance for Buildd**: Low urgency, medium strategic interest. If Buildd ever ships a Buildd IDE extension or wants to position workers as "any-editor" agents, ACP is the standard to implement. Worth tracking but no immediate action needed.

---

## Anthropic Business News (July 27–August 3, 2026)

### IPO Roadshow in Progress
Pre-roadshow investor meetings began July 15. Public S-1 filing expected August–September 2026, with pricing potentially October–November. Buildd operates at Anthropic's API tier — IPO timing may affect enterprise pricing and partnership terms.

### Position on Open-Weights Models (July 27)
Anthropic published its formal stance on open-weights AI. Summary: Anthropic continues to prioritize safety over open-weights release speed; maintains closed-weights strategy for frontier models. Strategic continuity — no change to SDK access model.

### Cognizant Partnership Expansion (July 27)
Cognizant and Anthropic expanded their enterprise partnership to bring Claude to enterprise clients. Broadens Claude Code's enterprise addressable market.

---

## New Ecosystem Projects (Since July 27, 2026)

| Project | Stars | Description |
|---------|-------|-------------|
| **OpenCode** (sst/opencode) | 161K+ | Leading open-source alternative to proprietary coding agents; runs in terminal, desktop, IDE. Built by SST creators. |
| **OpenClaw** | 188K | Open-source computer-use platform (Claude API wrapper); 565+ community skills, Google Workspace integration, persistent memory. Fastest-growing repo in the ecosystem. |
| **Mem0** | 55.7K | Universal self-improving memory layer for AI agents — stores compressed session memories across model providers. |
| **claude-agent-acp** | — | Community adapter: Claude Agent SDK ↔ Agent Client Protocol. Enables Claude workers in Zed, JetBrains, etc. |

---

## Recommendations for Buildd

### This Week (August 3, 2026)

**#0 — URGENT: Verify `claude-opus-4-1` is not used anywhere** (retires TODAY)
Run `grep -r 'opus-4-1' packages/ apps/`. Check `packages/core/model-aliases.ts`, role configs, and any hardcoded model strings in mission templates. Migration: `claude-opus-4-8`. Effort: Trivial. Deadline: TODAY.

**#1 — Audit use of experimental prompt APIs before August 17**
Check for any Buildd code calling `/v1/experimental/generate_prompt`, `/v1/experimental/improve_prompt`, or `/v1/experimental/templatize_prompt`. These retire August 17 with no replacement. If used for skill generation or task template tooling, remove or replace before then. Effort: Low. Deadline: August 17.

**#2 — Add Sonnet 5 pricing sunset alert to dashboard** (August 31 deadline)
Sonnet 5 introductory rate ($2/$10/MTok) ends August 31. Buildd role cards and cost estimates that cite Sonnet 5 pricing should show a "Rate changes Sep 1" notice. New rate: $3/$15. Effort: Low. Deadline: August 31.

**#3 — Update memory store integration to use `agent-memory-2026-07-22` header**
If Buildd adds Managed Agent memory store integration, use the `agent-memory-2026-07-22` header from the start — not the legacy `managed-agents-2026-04-01`. SDK 0.110.0+ sends it automatically. Effort: Trivial (new integration only).

**#4 — Use `sandbox.network.strictAllowlist` for security-critical roles**
The Anthropic cybersecurity eval incident (July 30) reinforces that unintended network access in agentic contexts is a real risk. For high-security or cost-sensitive Buildd roles, `sandbox.network.strictAllowlist` (CLI v2.1.219) is the right posture — positive allowlist that denies all non-listed hosts without prompting. Effort: Low. Already in previous recommendations (#8 from July 27).

### Still Relevant (From July 27, 2026)

**#5 — Bump SDK to ^0.3.220** (#0 from last week)
**#6 — Update model-tier config for Claude Opus 5** (#1 from last week)
**#7 — Use `tool_result_meta` for denied/interrupted tool classification** (#2)
**#8 — Wire `cancel_queued` to Buildd's interrupt endpoint** (#3)
**#9 — Fix billing accuracy with `canonicalModel` + `provider`** (#4)
**#10 — Surface `fast_mode_disabled_reason` in role/task UI** (#5)
**#11 — Add `terminal_reason` to task completion payload** (#6)
**#12 — Expose subagent depth/concurrency caps in role config** (#7)
**#13 — Evaluate `codebase-memory-mcp` for token reduction** (#9)
**#14 — Adopt mid-conversation tool changes beta for dynamic tool config** (#10)

---

## MAJOR: Claude Opus 5 (July 24, 2026)

**API ID**: `claude-opus-5` — new default Opus model in Claude Code as of v2.1.219.

| Spec | Value |
|------|-------|
| Context window | 1M tokens |
| Max output | 128K tokens |
| Pricing (input/output) | $5 / $25 per MTok — identical to Opus 4.8 |
| Fast mode | 2× price, 2.5× speed |
| Knowledge cutoff | May 2026 |
| Availability | Claude API, Bedrock, Google Cloud, Microsoft Foundry |

**Benchmarks** (vs predecessors):
- **Frontier-Bench**: Doubles Opus 4.8's score; surpasses all competitors
- **CursorBench 3.2**: Within 0.5% of Fable 5 at half the cost
- **ARC-AGI 3**: 3× next-best model on novel problem-solving
- **OSWorld 2.0**: Exceeds Fable 5 at ~⅓ the cost

**Breaking API changes** (affects Buildd model-tier config):
- `xhigh` or `max` effort + `thinking: {type: "disabled"}` → 400 error. Thinking is mandatory at xhigh/max effort.
- Opus 4.7 fast mode removed — requests targeting Opus 4.7 in fast mode now error (no fallback).
- Effort level is now the primary control mechanism (not temperature/top_p).

**Positioning**: Start with Opus 5 for most premium work. Escalate to Fable 5 only when tasks justify 2× the token cost. Opus 5 has no data-retention requirement (Fable 5 requires 30 days).

---

## SDK Releases (v0.3.216 - v0.3.220) — July 20–25, 2026

### TypeScript SDK v0.3.220 (July 25, 2026) — current latest
- **Parity**: Updated to parity with Claude Code v2.1.220

### TypeScript SDK v0.3.219 (July 24, 2026)
- **New**: Opt-in `cancel_queued` on interrupt control request — cancels queued/pending-dispatch messages alongside the abort. Capability: `interrupt_cancel_queued_v1`
- **New**: `fast_mode_disabled_reason` on result and init messages — SDK hosts can explain to users why fast mode is off
- **New**: `DirectoryAdded` lifecycle hook event on control protocol — fires when `/add-dir` registers a new working directory mid-session
- **New**: `sandbox.network.strictAllowlist` in SDK settings types — deterministically denies non-allowlisted hosts in sandboxed commands
- **New**: `workflowSizeGuideline` in SDK settings types — advisory dynamic-workflow size control
- **Fixed**: Initialize response reporting stale `fast_mode_state` from spawn-time model after a model switch

### TypeScript SDK v0.3.218 (July 22, 2026)
- **New**: `SkillToolOutput.background: true` when a forked skill was dispatched as a detached background agent
- **New**: `canonicalModel` and `provider` on each `modelUsage` entry in result messages — downstream billing can look up the correct rate table for `costUSD`
- **Fixed**: Result event's `api_error_status` was null for 429/529 errors delivered mid-stream; now correctly reports 429/529

### TypeScript SDK v0.3.217 (July 21, 2026)
- **Changed**: Subagent spawn depth cap default changed — v0.3.217 initially set cap to 1 (no nested subagents by default); CLI v2.1.219 revised to depth 3. Set `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH` to override.
- **New**: Concurrent subagent cap added: default 20, override with `CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS`
- **Fixed**: Remote Control sessions not re-sending pending permission prompts to clients that connect after the prompt appeared

### TypeScript SDK v0.3.216 (July 20, 2026)
- **New**: `skippedLinks` count in `rewindFiles` responses — tracks paths refused by rewind safety guards
- **New**: `tool_result_meta` sidecar on user messages — exposes `non_execution_kind` and `user_feedback` fields, letting consumers classify denied/interrupted/cancelled tool calls without string-matching the result prose
- **New**: `user_message_uuid` and `request_sent_wall_ms` on success result messages — enables cross-host request-latency correlation

### Python SDK (July 20–25, 2026)
- **v0.2.128** (July 25): Bundled CLI updated to v2.1.220
- **v0.2.127** (July 24): **Critical bug fix** — `query()` no longer closes stdin on the first `result` frame when background tasks are still running. Previously caused SDK-MCP tool calls from background tasks to fail with `"Stream closed"` and silently bypassed PreToolUse hooks
- **v0.2.126** (July 22): `ResultMessage.terminal_reason` — typed enum why query loop ended (`"completed"`, `"max_turns"`, `"aborted_streaming"`, `"aborted_tools"`, etc.); `model_usage` now typed as `dict[str, ModelUsage]` with `canonicalModel` and `provider` fields
- **v0.2.125** (July 21): Bundled CLI v2.1.217
- **v0.2.124** (July 20): **Security** — blocked `.bat`/`.cmd` CLI spawning on Windows (CVE-2024-27980 class); Windows cmd.exe metacharacter rejection for `resume`/`session_id` values; dash-prefixed `extra_args` now use `--flag=value` form; bundled CLI v2.1.216

---

## Claude Code CLI Releases (v2.1.216 - v2.1.220) — July 20–25, 2026

### v2.1.220 (July 25, 2026) — current latest
- Parity release with SDK v0.3.220

### v2.1.219 (July 24, 2026)
- **New**: Claude Opus 5 (`claude-opus-5`) introduced as the default Opus model; `/model` picker shows "Opus (1M context)"
- **New**: `sandbox.network.strictAllowlist` — deny non-allowlisted hosts without prompting (stronger than `deniedDomains`)
- **New**: `DirectoryAdded` hook fires after `/add-dir` registers new working directories
- **New**: `workflowSizeGuideline` setting — configurable advisory dynamic-workflow size
- **New**: Nested subagent forwarding in stream-json for depth-2+ subagents when `--forward-subagent-text` is set
- **Changed**: Subagent spawn depth 3 by default; `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH` to override
- **Changed**: Opus 4.7 removed from fast mode — `/fast` now applies to Opus 5 and Opus 4.8 only
- **Fixed**: `claude -p` text output dropping answers on mid-stream API errors

### v2.1.218 (July 22, 2026)
- **New**: `/code-review` now runs as a background subagent (conversation stays clean)
- **New**: Screen reader announcements for text deletions (`Option+Delete`, `Ctrl+W`)
- **Fixed**: Windows path corruption — `\u`-prefixed segments no longer convert to CJK characters
- **Fixed**: `/ultrareview` accepts descriptive arguments (e.g., "review my auth changes")
- **Fixed**: Multi-line paste collapsing in terminals encoding newlines as Ctrl+J
- **Improved**: Auto-mode dangerous-rm and suspicious-path checks no longer open permission dialogs

### v2.1.217 (July 21, 2026)
- **New**: Emoji shortcode autocomplete (`:heart:` → ❤️) with `emojiCompletionEnabled` setting toggle
- **New**: Warnings for failing transcript writes and disabled session saving
- **Fixed**: Windows auto-update now auto-restores missing `claude.exe`
- **Fixed**: Background session isolation: symlinked directories canonicalized to prevent escape
- **Fixed**: Auto-compact never triggering for Opus 4.8 on Bedrock
- **Fixed**: Corporate mTLS, TLS, OAuth scope, and proxy settings now honored in Desktop sessions
- **Security**: Managed settings no longer allow telemetry redirection via lower-scope overrides
- **Security**: Brace expansion in CLAUDE.md/SKILL.md budgeted to prevent OOM-kill

### v2.1.216 (July 20, 2026)
- **New**: `sandbox.filesystem.disabled` setting — skip filesystem isolation while maintaining network controls
- **New**: `/context` shows explicit warning when conversation exceeds context window
- **Performance**: Fixed quadratic message normalization slowdown in long sessions (multi-second stalls eliminated)
- **Performance**: Reduced per-tool-call CPU overhead via tool-pool assembly caching
- **Fixed**: Auto mode no longer denies commands with "HTTP 401" after OAuth token expiration
- **Fixed**: Resumed background agent sessions restore original agent prompt and tool restrictions
- **Fixed**: Worktree-isolated subagents blocked from redirecting git to shared checkout
- **Fixed (Windows)**: PowerShell 5.1 UTF-16LE file writing incompatibility; Python Unicode errors

---

## Developer Platform Announcements (July 20–27, 2026)

### Claude Managed Agents Enhancements (July 22)
- **New**: Effort levels configurable on agent model settings
- **New**: Webhook lifecycle events for environments and memory stores
- **New**: Sessions seedable with up to 50 initial events — eliminates separate setup calls
- **New**: Thread-level event delta streaming added
- **Changed**: API version field now optional for agent updates

### API Beta Features (July 24)
- **Mid-conversation tool changes** (`mid-conversation-tool-changes-2026-07-01` beta header): Add or remove tools between turns while preserving the prompt cache. Available on Fable 5, Mythos 5, Opus 4.8, and Opus 5.
- **Server-side fallbacks** (`server-side-fallback-2026-07-01` beta header): `"default"` mode applies Anthropic's recommended fallback models by refusal category.
- **`agent-memory-2026-07-22`** beta header: Memory listing now returns a stable server-defined order.
- **API key expiration**: New expiration settings in Claude Console with email reminders before expiry.
- **Trusted Devices for Remote Control Admins** (Team/Enterprise): Verify devices before Remote Control sessions begin.

---

## New Ecosystem Projects (Since July 20, 2026)

| Project | Stars | Description |
|---------|-------|-------------|
| **usestrix/strix** | ~42K | AI penetration testing — behaves like a real security researcher with dynamic testing and PoC validation |
| **DeusData/codebase-memory-mcp** | ~32K | MCP server that indexes functions/classes across 158 languages for structural code queries; reduces token usage significantly |
| **HKUDS/Vibe-Trading** | ~24K | Converts natural language into backtests with 452 pre-built alpha factors |
| **MadsLorentzen/ai-job-search** | ~23K | Job application automation built on Claude Code |
| **JustVugg/colibri** | ~14.7K | Pure-C inference engine running 744B-parameter models on consumer hardware (~25GB RAM) |
| **langchain-ai/openwiki** | ~11.8K | CLI that automatically generates and maintains AI-friendly documentation for codebases |
| **xai-org/grok-build** | ~9.3K | xAI's open-source coding agent CLI — direct Claude Code competitor, Apache 2.0 |
| **Nutlope/hallmark** | ~10K | Design skill: 57 "slop-test" gates + pre-emit self-critique for coding agents |

**Most relevant for Buildd:**
- `codebase-memory-mcp`: 32K stars; could reduce token costs for workers on large codebases — worth evaluating as optional MCP server in role config
- `strix`: AI security pen-testing; complements Buildd's Security Guidance Plugin initiative
- `grok-build`: xAI entering the coding agent CLI market — competitive signal

---

## SDK Releases (v0.3.208 - v0.3.215) — July 14–19, 2026

### TypeScript SDK v0.3.215 (July 19, 2026) — current latest
- **Parity**: Updated to parity with Claude Code v2.1.215

### TypeScript SDK v0.3.214 (July 18, 2026)
- **New**: `set_permission_mode` now rejects unrecognized permission modes with a clear error; `'manual'` alias accepted at every ingress point
- **New**: Optional `subkind: 'scheduled-trigger'` on `task-notification` `SDKMessageOrigin` — marks sessions that are the fired prompt of a user-configured scheduled task
- **Fixed**: `applyFlagSettings({effortLevel})` now accepts `'max'` in its TypeScript type (runtime already supported it)
- **New**: Assistant messages truncated by `interrupt()` now carry `aborted: true` — consumers can distinguish a mid-stream partial from a completed message
- **New**: `subagent_type` and `subagent_retry` optional fields on `tool_progress` messages — clients can show when a subagent is waiting out an API rate-limit retry
- **New**: `system/init` `plugins` entries and `reload_plugins` response now include each plugin's manifest `version`
- **Fixed**: `SessionStart` hooks now correctly report source `"fork"` instead of `"resume"` when the session begins as a fork

### TypeScript SDK v0.3.212 (July 17, 2026)
- **Fixed**: Dash-leading `resumeSessionAt` and `sessionId` values now passed with equals-form argv (`--flag=value`) — prevents them being parsed as separate CLI flags
- **New**: Agent tool output now includes the resolved model when a mid-turn model swap changed the subagent's model

### TypeScript SDK v0.3.211 (July 15, 2026)
- **New**: `SDKAssistantMessage.timestamp` (ISO-8601) added to the live stream, matching `SDKUserMessage`; older emitters omit it — consumers should fall back to receive time
- **New**: `USAGE_LIMIT_ERROR_PREFIXES` and sibling exports (`@alpha`) — classify rate-limit error messages without hand-mirrored string lists
- **Fixed**: `--replay-user-messages` with `--include-partial-messages` emitting the turn-start user replay after the first content block instead of before the turn's content events
- **Fixed**: Process-exit errors now include CLI stderr output — failed child processes report their actual cause instead of only an exit code

### TypeScript SDK v0.3.210 (July 14, 2026)
- **New**: `timedOutAfterMs` field on `BashToolOutput` — set when a command is auto-backgrounded on timeout

### TypeScript SDK v0.3.209 (July 14, 2026)
- **Parity**: Updated to parity with Claude Code v2.1.209

### TypeScript SDK v0.3.208 (July 14, 2026) — bug fix release
- **Fixed**: Caller abort during a pending SDK hook callback was converted into hook success — PreToolUse-gated tools were executing after abort
- **Fixed**: Per-query resource leak in process tracking when CLI spawn fails (nonexistent or inaccessible executable path)
- **Fixed**: `UserPromptSubmit` hook exceeding its timeout killed the entire query with an empty error; now blocks the prompt with a clear timeout message and the session continues
- **Fixed**: `extraArgs` values that look like flags (e.g., `resume: '--version'`) being parsed as their own CLI flags; dash-leading values now bound with equals-form argv
- **Fixed**: Abort-listener leak: streaming queries sharing one `AbortController` no longer accumulate `abort` listeners on its signal after each completed query
- **Fixed**: `createSdkMcpServer` docs pointed at a nonexistent env var; MCP tool-call timeout knob is `MCP_TOOL_TIMEOUT`
- **Fixed**: Uncaught exception when writing to stdin after the Claude Code subprocess has exited

### Python SDK (July 14–19, 2026)
- **v0.2.123**: Bundled CLI updated to v2.1.215 (current latest)
- **v0.2.122**: Bundled CLI updated to v2.1.214
- **v0.2.121**: Bug fixes for argv flag injection; hardened build scripts

---

## Claude Code CLI Releases (v2.1.208 - v2.1.215) — July 14–19, 2026

### v2.1.215 (July 19, 2026) — current latest
- **Changed**: `/verify` and `/code-review` now only run when **directly invoked** — no longer trigger automatically

### v2.1.214 (July 18, 2026)
- **Security**: Fixed permission bypass in Windows PowerShell 5.1 sessions
- **Security**: Fixed Bash permission analysis for file-descriptor redirects and long commands
- **Security**: Enhanced safety for `help` and `man` command execution; strengthened Docker command permission prompts
- **New**: `EndConversation` tool for managing abusive interactions
- **New**: Progress heartbeats for extended tool operations
- **Fixed**: PowerShell Unicode handling and background session management

### v2.1.212 (July 17, 2026)
- **New**: `/fork` creates **background session copies** while maintaining current work — each fork becomes an agent row
- **New**: Session-wide **WebSearch call limit** (default: 200) prevents runaway search agents
- **New**: Per-session **subagent spawn cap** (default: 200) prevents unbounded agent trees
- **New**: MCP tool calls exceeding 2 minutes **auto-move to background** — session stays responsive
- **New**: `/resume` command now provides a **session picker** for past sessions

### v2.1.211 (July 16, 2026)
- **New**: `--forward-subagent-text` flag for stream-json output — captures subagent text as it streams
- **Security**: Fixed permission preview character neutralization
- **Fixed**: Auto mode override behavior for `PreToolUse` hooks; Chrome file upload issues

### v2.1.210 (July 15, 2026)
- **New**: **Elapsed-time counter** on tool summary lines — live counter shows long-running tools are working instead of appearing frozen
- **Fixed**: Worktree isolation for subagents; permission rule compilation and caching; background agent result reporting

### v2.1.209 (July 14, 2026)
- **Fixed**: `/model` and other dialogs blocked in background agent sessions

### v2.1.208 (July 14, 2026)
- **New**: **Screen reader mode** — opt-in plain-text rendering via `--ax-screen-reader`, `CLAUDE_AX_SCREEN_READER=1`, or `"axScreenReader": true` in settings
- **New**: `vimInsertModeRemaps` setting — map two-key insert-mode sequences (e.g., `jj`) to Escape in vim mode
- **New**: `CLAUDE_CODE_PROCESS_WRAPPER` env var for corporate launcher support
- **New**: Mouse-click support in fullscreen menus
- **Improved**: Significant memory and performance optimizations

---

## Fable 5: Free Window Closed July 19, 2026

The twice-extended free period ended on schedule. Starting July 20, 2026:

| Plan | Fable 5 Access |
|------|----------------|
| Max / Team Premium | Permanently included at reduced rate — no per-token billing |
| Pro / Team Standard | One-time $100 usage credit granted; afterwards API billing at $10/$50 per MTok |
| Without usage credits enabled | Access stops — no grace period |

**Action for Buildd**: Add a visible warning to role cards using `claude-fable-5` for Pro/Standard workspace users. The `model-tiers` spec (`docs/design/model-tiers.md`) should reflect Fable 5 as `premium` tier with a plan-gated access note.

---

## Platform Announcements (July 14–20, 2026)

### Claude for Teachers (July 14, 2026)
Free for US K-12 educators. Library of teaching skills with direct connection to evidence-based curricula mapped to academic standards in all 50 states.

### Claude for Government (Beta)
Claude Code and Claude Cowork now available in a government-compliant environment.

### Cowork Mobile/Web Expansion
Sessions and files follow across devices. Background work, scheduled tasks, shared chat/projects, and mobile approvals work cross-device.

### Memory: Categorized Entries
Memory now stores individual categorized entries instead of a daily summary — richer per-category context injected into conversations.

### HIPAA Self-Serve Configuration
Enterprise and API orgs with a BAA can enable HIPAA configuration via a self-serve flow in the console.

### Admin API User Management (Beta)
Enterprise organizations can manage users programmatically — list/role/remove members, send invites, manage groups and custom roles.

---

## New Ecosystem Projects (Since July 13, 2026)

| Project | Stars | Description |
|---------|-------|-------------|
| **AAS Core** | 43.6K | Agent-first control plane for catalog discovery backed by 1,969+ agentic skills; CLI, local MCP, catalog, and plugin integration |
| **ARIS** (Auto-Research-In-Sleep) | 13.6K | Autonomous ML research agent with lightweight Markdown-only skills; runs overnight research loops and synthesizes findings |
| **Java Claude Code Plugins** | 323 | 23 production-grade Claude Code plugins: TDD enforcement hooks, git/PR workflows, spec-driven development, code review, project lifecycle automation |
| **Blueprint-Driven Dev** | 192 | 186 skills, 128 commands, 54 agents for structured Python project development using blueprint specs |
| **VILA-Lab/Dive-into-Claude-Code** | — | Systematic academic analysis of Claude Code for designing AI agent systems; includes architectural patterns and evaluation frameworks |

---

## SDK Releases (v0.3.169 - v0.3.207) — June 8 – July 13, 2026

### TypeScript SDK v0.3.207 (July 11, 2026) — current latest
- **Fixed**: `canUseTool` returning `{behavior: 'allow'}` without `updatedInput` was incorrectly treated as deny — tool now runs with original input per documented contract
- **New**: `AgentToolCompletedOutput` SDK type added, matching emitted object exactly for type-safe tool completion handlers

### TypeScript SDK v0.3.206 (July 10, 2026)
- **New**: `command_lifecycle` frames in stream-json and SDK sessions — reports each uuid-stamped message's terminal state: `queued`/`started`/`completed`/`cancelled`/`discarded`
- **Fixed**: Zero-API results no longer report stale `duration_api_ms`

### TypeScript SDK v0.3.205 (July 8, 2026)
- **New**: Interrupt control responses include `still_queued` field (UUIDs of queued async messages)
- **New**: `Query.interrupt()` returns typed `InterruptReceipt`
- **New**: `system/init` advertises `interrupt_receipt_v1` capability for feature detection
- **New**: Structured `name` and `body` fields added to peer-message session events

### TypeScript SDK v0.3.203 (July 7, 2026)
- **New**: `background_tasks_changed` system message — emits full set of live background tasks on every membership change; enables tracking all background agent activity without polling

### TypeScript SDK v0.3.202 (July 6, 2026)
- **New**: `parent_agent_id` field on subagent session messages — **enables depth-2+ agent trees** (previously max depth was 1)
- **Fixed**: `apply_flag_settings` with non-object settings value now returns control error instead of crashing

### TypeScript SDK v0.3.200 (July 3, 2026)
- **New**: `'manual'` accepted as alias for `'default'` permission mode
- **Fixed**: `onSetPermissionMode` callback not firing for SDK-hosted Remote Control sessions
- **Fixed**: `set_model` control request now rejects unrecognized model strings before latching

### TypeScript SDK v0.3.199 (July 2, 2026)
- **New**: `requestId` field on `canUseTool` callback options — enables out-of-band correlation for async permission responses
- **New**: Support for returning `null` from `canUseTool` to suppress automatic control response
- **New**: `blocked` field on `workflow_agent` progress events
- **New**: `mode:"mask"` and per-credential `injectHosts` added to `sandbox.credentials` settings

### TypeScript SDK v0.3.198 (July 1, 2026)
- **New**: Runtime warning when `canUseTool` configured alongside `allowedTools` or `bypassPermissions` (conflicting config detection)
- **New**: Per-server `request_timeout_ms` option in `mcp_set_servers` control request
- **Fixed**: `SDKUserMessage.isSynthetic` not being mapped to `isMeta` on ingestion
- **Fixed**: Workflow progress events silently dropping earliest agents from list

### TypeScript SDK v0.3.193 (mid-June)
- **New**: `promptSuggestions` option in Browser SDK `query()` — opt CLI into emitting follow-up suggestions
- **Fixed**: Brief console window flashes on Windows when spawning CLI subprocesses

### TypeScript SDK v0.3.187 (mid-June)
- **New**: `sandbox.credentials` added to SDK settings types — configure credential file and env var denial in sandboxed commands

### TypeScript SDK v0.3.169–186 (June 8–30, 2026)
- **Breaking** (0.3.185 range): v2 session API removed (deprecated since 0.2.133). `query()` is the sole API.
- **New**: `claude-fable-5` model and `fable` alias added to SDK model types
- **New**: `sessionStore` option (alpha) on `query()` — mirrors session transcripts to external storage
- **New**: `deleteSession()` function for removing sessions from disk or `SessionStore`
- **Fixed**: MCP resource tools not injected for servers added at runtime via `mcp_set_servers`
- **Fixed**: Long-running SDK sessions now reconnect claude.ai-proxied MCP servers after transport-stream abort
- **Fixed**: Control protocol deduplication dropping tool-use IDs after 1,000 resolutions (could cause duplicate `tool_result` deliveries in long sessions)
- Exported: `TaskCreateInput`, `TaskCreateOutput`, `TaskGetInput`, `TaskGetOutput` from `@anthropic-ai/claude-agent-sdk/sdk-tools`
- **New**: `prompt_id` field in hook input payloads — correlate hook events with OTel prompt-level events

### Python SDK (June–July 2026)
- **New**: Full `SessionStore` support at parity with TypeScript — `SessionStore` protocol with 5 methods, `InMemorySessionStore` reference, transcript mirroring via `--session-mirror`, 9 async store-backed helpers
- **New**: `ThinkingConfig` types (`ThinkingConfigAdaptive`, `ThinkingConfigEnabled`, `ThinkingConfigDisabled`) + `thinking` field on `ClaudeAgentOptions`
- **New**: `effort` field on `ClaudeAgentOptions` — supports `"low"`, `"medium"`, `"high"`, `"max"` for controlling thinking depth

---

## Claude Code CLI Releases (v2.1.169 - v2.1.207) — June 8 – July 13, 2026

### v2.1.207 (July 11, 2026) — current latest
- **New**: Auto mode enabled by default on Bedrock/Vertex/Foundry (no longer needs `CLAUDE_CODE_ENABLE_AUTO_MODE`)
- **Improved**: `/cd` now shows directory path suggestions matching `/add-dir` behavior
- **New**: `/doctor` check proposes trimming CLAUDE.md files by cutting derivable content
- **Improved**: `/commit-push-pr` auto-allows `git push` to the configured push remote (not just `origin`)
- **Security**: Remote managed settings from non-interactive runs no longer permanently recorded as consented
- **Fixed**: Terminal freeze during response streaming; worktree configuration issues

### v2.1.205–206 (July 8–10, 2026)
- **New**: `/doctor` expanded to full setup checkup
- **Fixed**: Auto-update binary downloads now stream to disk (~400 MB peak memory reduction)
- **Fixed**: Background agents showing stale "Running" status after resuming with SendMessage
- **Security**: Auto mode transcript tampering protection

### v2.1.203–204 (July 7–8, 2026)
- **New**: Login expiry warning shown before session interruption
- **New**: Grey ⏸ badge in footer when in manual permission mode
- **Fixed**: Hook events not streaming during `SessionStart` hooks in headless sessions (critical: caused remote workers to be idle-reaped mid-hook)
- **Fixed**: macOS stalling and context-usage indicator re-analyzing entire transcript after every turn

### v2.1.202 (July 7, 2026)
- **New**: "Dynamic workflow size" setting in `/config` — advisory control over agent count in dynamic workflows (small/medium/large)
- **New**: Richer OTel telemetry: `workflow.run_id` and `workflow.name` attributes on workflow-spawned agents
- **Fixed**: `/review` restored to single-pass operation; multiple crash/login fixes

### v2.1.200–201 (July 3–4, 2026)
- **Breaking**: Default permission mode changed to **Manual** (was Auto); `AskUserQuestion` dialogs now require explicit continuation
- **Fixed**: Crash loops, background session reliability across platforms (long-running commands survive process stop/restart/update including Windows)
- **Fixed**: Claude Sonnet 5 sessions no longer use mid-conversation system role for harness reminders

### v2.1.198–199 (July 1–2, 2026)
- **New**: Chrome integration out of preview — GA for all direct Anthropic plan users. Claude drives browser via Claude in Chrome extension (tabs, clicks, forms, console logs, shared login state)
- **New**: `/dataviz` skill added to CLI
- **New**: Draft PR handoff for background agents
- **New**: Background notifications for agents
- **Fixed**: Background-agent daemon killing itself every ~50 seconds after unclean shutdown; streaming recovery and retry logic

### v2.1.197 (July 1, 2026)
- **New**: **Claude Sonnet 5 becomes default model** — 1M-token context window, adaptive thinking on by default, `xhigh` effort support. Promotional pricing $2/$10 per MTok through August 31, 2026.

### v2.1.184–196 (June 8–30, 2026)
- **New**: Background subagents — Claude keeps working while subagents run and picks up results when finished (no more pausing to wait); still runs foreground when result needed before continuing
- **New**: Agent Teams simplification — `TeamCreate`/`TeamDelete` tools removed; every session with `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` now has one implicit team — spawn teammates directly via Agent tool `name` parameter
- **New**: MCP `roots/list` now includes session's additional working directories; `notifications/roots/list_changed` sent when set changes
- **New**: Bedrock upgraded to Claude Opus 4.8 as default
- **Fixed**: Orphaned `claude --bg-pty-host` processes at 100% CPU on macOS (was in v0.3.168 but fully resolved now)

---

## Major Model Releases (June–July 2026)

### Claude Sonnet 5 (June 30, 2026) — now default in Claude Code
- **Context**: 1M-token context window, 128K max output — first Sonnet with frontier-scale context natively
- **Pricing**: $2/$10 per MTok input/output through Aug 31; $3/$15 afterwards
- **Performance**: Near-Opus 4.8 quality on coding/agentic tasks at 2–2.5× lower cost
- **Adaptive thinking**: On by default; disable with `"thinking": {"type": "disabled"}`
- **Effort**: First Sonnet to support `xhigh` effort (recommended for hard coding/agentic work)
- **Tokenizer**: Updated tokenizer — same input maps to **1.0–1.35× more tokens** vs. previous Sonnet models
- **Breaking API**: `temperature`, `top_p`, `top_k` at non-default values return 400; manual `thinking: {type: "enabled"}` returns 400 — use `effort` parameter instead
- **Model ID**: `claude-sonnet-5`
- **Safety**: Cyber safeguards enabled by default; lower undesirable behavior than Sonnet 4.6
- **SDK**: Use `claude-sonnet-5` model ID; now available as the `sonnet` alias

### Claude Fable 5 — Saga (June 9 – July 19, 2026)
- **Released**: June 9, 2026 alongside Claude Mythos 5
- **Pulled**: June 12 — US export controls applied after Amazon researchers found safeguard bypass; access suspended globally
- **Returned**: July 1 — export controls lifted; Anthropic deployed improved safety classifier (blocks bypass technique >99%)
- **CAISI**: US DoC Center for AI Standards verified safeguards as "extraordinarily strong"
- **Free access extended**: Through **July 19, 2026** (twice extended); 50% of weekly limits on Pro/Max/Team
- **Pricing after July 19**: $10/$50 per MTok input/output (usage credits)
- **Model ID**: `claude-fable-5` (alias: `fable`)
- **Claude Code requirement**: v2.1.170+ to use Fable 5
- **Note**: Fable 5 draws from the same weekly usage pool but consumes it faster
- **Competitive context**: OpenAI GPT-5.6 ("Sol") reached GA the same week, narrowing the gap on coding benchmarks

---

## SDK Releases (v0.3.160 - v0.3.168) — June 1–8, 2026

### TypeScript SDK v0.3.168 (June 6, 2026) — current latest
- Parity with Claude Code v2.1.168 — latest in the 0.3.16x series

### TypeScript SDK v0.3.160–168 (June 1–6, 2026) — key additions
- **New**: `agentProgressSummaries` option — enables periodic AI-generated progress summaries for running subagents (foreground + background), emitted on `task_progress` events via the new `summary` field. Gives SDK consumers visibility into long-running subagent work without polling.
- **New**: `reloadPlugins()` SDK method — reload plugins and receive refreshed commands, agents, and MCP server status without restarting the session.
- **New**: `getSettings()` `applied` section — returns runtime-resolved `model` and `effort` values (after defaults, env vars, and flags are applied). Useful for workers that need to confirm which model is actually running.
- **Fixed**: TypeScript types were resolving to `any` due to missing peer deps; fixed by adding `@anthropic-ai/sdk` and `@modelcontextprotocol/sdk` as explicit dependencies.
- **Fixed**: CJK and other multibyte text corrupted with `U+FFFD` in stream-JSON input/output when chunk boundaries split a UTF-8 sequence.
- **Fixed**: MCP server child processes not being cleaned up when an SDK `query()` session ends — prevented orphaned subprocesses.
- **Fixed**: `MaxListenersExceededWarning` when running 11+ concurrent `query()` calls.
- **Fixed**: Interrupt (`Esc`) sent at the very start of a turn being silently dropped in stream-json/SDK sessions, leaving the turn running with no "Interrupted" feedback.
- **Fixed**: Remote sessions becoming permanently stuck when a brief backend disruption occurred during worker registration at startup.
- **Fixed**: MCP per-server timeout config values below 1000ms being floored to a 1-second watchdog; sub-1000ms values now fall back to `MCP_TOOL_TIMEOUT` or default.
- **Security**: Bumped `@anthropic-ai/sdk` to `^0.81.0` and `@modelcontextprotocol/sdk` to `^1.29.0` to resolve GHSA-5474-4w2j-mq4c and transitive hono advisories.

### Claude Code CLI v2.1.160–168 — key additions
- **New**: `fallbackModel` setting — configure up to 3 fallback models tried in order when the primary model is overloaded or unavailable. `--fallback-model` now also applies to interactive sessions. Claude also retries a turn once on the fallback model when the API rejects an unexpected non-retryable error.
- **New**: Glob pattern support in deny rule tool-name position (`"*"` denies all tools); allow rules reject non-MCP globs, and unknown tool names in deny rules warn at startup.
- **Improved**: `claude update` now announces the target version before downloading, instead of going silent.
- **Improved**: Vim mode `/` in NORMAL mode opens reverse history search (like `Ctrl+R`), matching bash/zsh vi-mode.
- **Improved**: `/usage` breakdown now includes large session files; files are scanned with a streaming read so memory usage stays flat.
- **Improved**: Thinking summaries in the collapsed group now stay readable for at least 3 seconds, render as markdown, and cap at 10 lines (`Ctrl+O` shows full thinking).
- **Security**: `SendMessage` cross-session messaging hardened — relayed messages no longer carry user authority; receivers refuse relayed permission requests, and auto mode blocks them.
- **Fixed**: JetBrains IDE terminal flickering (IntelliJ, PyCharm, WebStorm) on 2026.1+ by enabling synchronized output.
- **Fixed**: `Shift+non-ASCII` characters being dropped in terminals using the Kitty keyboard protocol.
- **Fixed**: PowerShell command validation occasionally hanging far past its time budget on Windows.
- **Fixed**: Orphaned `claude --bg-pty-host` processes spinning at 100% CPU after daemon dies on macOS.
- **Fixed**: Model-not-found errors incorrectly suggesting `--model` when running via the SDK.
- **Fixed**: Auto mode unavailability message on Bedrock/Vertex/Foundry to correctly point to `CLAUDE_CODE_ENABLE_AUTO_MODE`.

---

## URGENT: Two Deadlines on June 15, 2026 — 7 Days Away

### 1. Model API Retirements (June 15, 2026)
`claude-sonnet-4-20250514` and `claude-opus-4-20250514` are retired from the Claude API on June 15. API requests using those exact model ID strings will return errors after that date — no grace period.

**Affected**: Any production code with hardcoded model version strings. Consumer Claude.ai and Claude Code managed environments are NOT affected (Anthropic handles model selection there).

**Migration**:
- `claude-sonnet-4-20250514` → `claude-sonnet-4-6`
- `claude-opus-4-20250514` → `claude-opus-4-8`
- Run `grep -r '20250514'` in your codebase to find all exposure points

**Buildd action**: Search `packages/core/` and `apps/` for hardcoded model version strings. The model alias layer in `packages/core/model-aliases.ts` should already abstract this, but verify no hardcoded strings escaped.

### 2. Agent SDK Billing Split (June 15, 2026)
(Covered in detail in previous scan — now 7 days away, not 14.)

---

## New Platform Features: Managed Agents Expansion (June 2026)

These features were announced at Code with Claude (May 6), and reached general/beta availability this week via the `managed-agents-2026-04-01` API beta header:

### Dreaming (Research Preview)
A scheduled process that reviews past agent sessions, extracts patterns, and curates the memory store so agents self-improve between runs. Dreaming operates without changing model weights — it's structured note-taking that surfaces recurring mistakes, convergent workflows, and team preferences across many sessions.

**Real-world results**: Harvey (legal AI) saw 6× higher task completion rates; Wisedocs processing medical documents 50% faster.

**Relevance for Buildd**: Buildd's workspace memory system (`buildd_memory`) covers the same use case at the workspace level. Dreaming is Anthropic's Managed Agent equivalent — validates the memory strategy, potentially offers learnings on memory curation algorithms.

### Multiagent Orchestration (Public Beta)
A lead agent decomposes a task and delegates to up to **20 specialist subagents** running in parallel on a shared filesystem. Each subagent has its own model, prompt, tools, and context window. Full trace visible in Claude Console. Coordinator is limited to depth-1 delegation (no sub-subagents) for predictability.

**Architecture**:
- Coordinator can send follow-up messages to any subagent mid-workflow
- Subagents retain conversation history between check-ins
- Available via `managed-agents-2026-04-01` beta header — no waitlist

**Vs Dynamic Workflows**: Multiagent Orchestration = Managed Agents platform (hosted), billed at $0.08/session-hour. Dynamic Workflows = self-hosted via Claude Code, up to 1,000 subagents, billed at token rates.

### Outcomes (Public Beta)
Write a rubric for what success looks like; a separate grader evaluates outputs against the criteria in its own context window and feeds corrections back to the agent. On Anthropic internal benchmarks: +10 points on hardest tasks. Pairs with Webhooks for fire-and-forget async workflows.

### Webhooks (Public Beta)
HTTP callback when an agent finishes. Enables event-driven production architectures without polling or held-open SSE streams.

**Relevance for Buildd**: Buildd already uses webhooks for task completion callbacks (`callbackUrl` in create_task). The Managed Agents pattern here is consistent with Buildd's own model.

---

## Security Guidance Plugin (GA — May 27, 2026)

Free for all users. Three-layer review system built into the Claude Code terminal:

1. **Per-edit pattern scan (zero cost)**: Deterministic regex match on every file edit — flags `eval()`, `os.system()`, `child_process.exec()`, `pickle` deserialization, DOM injection vectors, etc. No model call, no token cost.
2. **End-of-turn diff review**: LLM review (default: Opus 4.7) on the diff after each turn. Catches logic-level vulnerabilities (IDOR, SSRF, auth bypass, weak crypto). High-risk findings fed back to Claude for same-session fix.
3. **Agentic commit review**: On git commit, an SDK-driven reviewer uses Read/Grep/Glob to trace cross-file data flow. Catches multi-file IDOR, auth bypass, and cross-file SSRF.

**Install**: `plugin install security-guidance@claude-plugins-official` then `/reload-plugins`. Requires Claude Code CLI 2.1.144+.

**Results**: 30–40% decrease in security-related PR comments across Anthropic's internal rollout.

**Relevance for Buildd**: Workers that write application code could benefit from running the security plugin. Consider adding it as an optional feature in role configuration.

---

## Rate Limit Increases (May 6, 2026 — now in effect)

Anthropic doubled Claude Code 5-hour limits and significantly raised API rate limits, backed by the SpaceX Colossus 1 compute deal (300 MW, 220K+ NVIDIA GPUs):

| Tier | Previous Opus TPM | New Opus TPM | Change |
|------|-------------------|--------------|--------|
| Tier 1 | 30K | 500K | 16× |
| Tier 4 | 2M | 10M | 5× |

- **Claude Code 5-hour limits**: Doubled for Pro, Max, Team, and Enterprise
- **Peak-hour throttling**: Removed for Pro/Max
- **Weekly caps**: Unchanged (only 5-hour window was modified)
- No action required — changes applied automatically

**Relevance for Buildd**: Workers that were hitting 5-hour rate limits can now run longer tasks without throttling. Burst capacity for multi-worker missions improved.

---

## SDK Releases (v0.3.159) — June 2026

### TypeScript SDK v0.3.159 (May 31, 2026) — current latest
- **Parity with Claude Code v2.1.159** — internal infrastructure improvements, no user-facing changes

### Python SDK v0.2.87 (May 23, 2026) — major version bump
- **Major version jump from 0.1.x to 0.2.x** — this branch includes breaking changes mirroring the TS SDK 0.3.142 release:
  - v0.2.82 (May 15): **MCP servers now connect in background by default** (`status: "pending"` until ready)
  - v0.2.82: **Task tools replace `TodoWrite`** — `TaskCreate`, `TaskUpdate`, `TaskGet`, `TaskList`
  - v0.2.82: **New `EffortLevel` type export** — effort strings `"low"`, `"medium"`, `"high"`, `"max"`, `"xhigh"`
  - v0.2.86–87: CLI parity updates (v2.1.149–150)
  - CI switched from static API keys to Workload Identity Federation for short-lived tokens

---

## Major Feature: Dynamic Workflows + Opus 4.8 (May 28, 2026)

### Claude Opus 4.8 — New Model
Released May 28, 2026 alongside Dynamic Workflows. Available on Claude API, Bedrock, Vertex, Foundry.

**Key improvements for Buildd workers:**
- **Mid-conversation system messages**: Accepts `role: "system"` messages mid-conversation, after user turns — append updated instructions without restating the full system prompt. Preserves prompt cache hits on earlier turns and **reduces input cost on long agentic loops**.
- **Lower prompt cache minimum**: 1,024 tokens (down from higher limits on 4.7) — more cache hits on shorter system prompts
- **Fast mode**: 2.5× speed, same $5/$25/M pricing (described as "3× cheaper than prior models in fast mode")
- **Four times less likely** to let code flaws pass unreported — more reliable in agentic code tasks
- **Caveat**: Slightly less robust to agentic prompt injection than 4.7. Review sandboxing if using Opus 4.8 with untrusted input.

SDK model ID: `claude-opus-4-8`

### Dynamic Workflows — Up to 1,000 Parallel Subagents
Launched May 28, 2026 with Claude Code v2.1.154+. Available on all paid plans (Pro/Max/Team/Enterprise) and Claude API/Bedrock/Vertex/Foundry.

**Core concept**: Instead of orchestrating subagents turn-by-turn in context, Claude writes a **JavaScript orchestration script** for each task. A background runtime executes the script; the model's context window receives only the final verified answer.

**Agent SDK / headless mode**: Fully supported in `claude -p` and Agent SDK. In non-interactive mode, tool calls follow configured permission rules without prompts. Sub-agents always run in `acceptEdits` mode and inherit the session's tool allowlist.

**Activation**:
- Include the word `workflow` anywhere in a prompt for one-off use
- `/effort ultracode` — session setting that enables auto-workflow mode (`xhigh` effort + automatic workflows)

**Token cost warning**: Dramatically higher token spend than standard sessions. One user consumed ~70% of a 5-hour window in ~30 minutes on ultracode. Recommend starting on scoped tasks.

**Ultracode vs Ultrathink**: Ultracode = session-wide workflow orchestration. Ultrathink = single-prompt deep reasoning (no extra agents, no session change).

**Real-world results**: Used to rewrite 750,000 lines of Bun from Zig to Rust in 11 days (99.8% test suite green).

---

## Billing Change — URGENT (June 15, 2026, 14 days away)

Starting June 15, 2026, Agent SDK and `claude -p` usage on **subscription plans** moves to a **separate monthly credit pool** at full API list prices:

| Plan | Monthly Agent SDK Credit |
|------|--------------------------|
| Pro | $20 |
| Max 5× | $100 |
| Max 20× | $200 |
| Enterprise seat | **$0** (use API key) |

**Covers**: Agent SDK, `claude -p`, Claude Code GitHub Actions, third-party apps using the SDK.  
**Does NOT cover**: Interactive Claude Code terminal/IDE usage, Claude.ai chat (still draw from subscription limits as before).

**What happens when credit runs out**: If usage credits are enabled, usage flows to pay-as-you-go at API rates. If not enabled, Agent SDK requests are blocked until the credit refreshes.

**No rollover** — credit resets monthly, per-user, non-transferable.

**Action for Buildd**: Buildd workers that use `claude -p` programmatically will now draw from this credit pool. Users need to know this. Enterprise users should switch to API key billing.

---

## SDK Releases (v0.3.150 - v0.3.152) — May 2026

### TypeScript SDK v0.3.152 (May 27, 2026) — current latest
- **New**: `SessionStart` hook can return `reloadSkills: true` to trigger skill re-scan mid-session
- **New**: `SessionStart` hook can set `hookSpecificOutput.sessionTitle` to label sessions
- **New**: `MessageDisplay` hook event — transform or suppress assistant message text before display
- Claude Code v2.1.152

### TypeScript SDK v0.3.149 (May 22, 2026)
- **Fixed**: `options.env` no longer drops `CLAUDE_AGENT_SDK_VERSION` when custom env is supplied
- **Docs**: `Options.env` replaces the subprocess environment (does not merge with `process.env`)

### TypeScript SDK v0.3.142 (May 14, 2026) — BREAKING
- Removed v2 session API (deprecated since 0.2.133). Use `query()`.
- MCP servers now connect in background by default; set `alwaysLoad: true` to require by turn 1
- Task tools (`TaskCreate/Update/Get/List`) replace `TodoWrite` in agent sessions
- Added `request_id`, `subagent_type`, `task_description` on SDK message types

### TypeScript SDK v0.2.141 (May 13, 2026)
- Task tool types exported from `@anthropic-ai/claude-agent-sdk/sdk-tools`
- `@anthropic-ai/sdk` peer aligned to ^0.93.0

See [sdk-reference/integration-status.md](sdk-reference/integration-status.md) for full change history since v0.2.114.

---

## SDK Releases (v0.2.104 - v0.2.114)

### TypeScript SDK v0.2.114 (April 18, 2026)
- Updated to parity with Claude Code v2.1.114
- **New**: `getSessionMessages()` function for reading session transcript history with pagination (limit/offset)
- **Fixed**: Reverted breaking change — `system:init` and `result` events now emit 'Task' as the Agent tool name again

### TypeScript SDK v0.2.112 (mid-April)
- Parity with Claude Code v2.1.112

### Python SDK v0.1.63 (April 18, 2026)
- Updated bundled CLI to v2.1.114

### Python SDK v0.1.62 (April 17, 2026)
- **New**: Top-level `skills` option in `ClaudeAgentOptions` — enable all, specific, or no skills
- Bundled CLI v2.1.113

### Python SDK v0.1.60 (April 16, 2026)
- **New**: Subagent transcript helpers — `list_subagents()`, `get_subagent_messages()`
- **New**: Distributed tracing with W3C trace context propagation (TRACEPARENT/TRACESTATE)
- **New**: Optional OpenTelemetry support (`pip install claude-agent-sdk[otel]`)
- **New**: Cascading session deletion (removes sibling subagent transcript directories)
- Bundled CLI v2.1.111

### Python SDK v0.1.57 (April 9, 2026)
- **New**: Cross-user prompt caching
- **New**: Auto permission mode
- **Fixed**: Thinking configuration handling
- Bundled CLI v2.1.96

---

## Claude Code CLI Releases (v2.1.101 - v2.1.114)

### v2.1.114 Highlights (April 18)
- Latest stable release

### v2.1.113 Highlights (April 17)
- **Architecture**: CLI now spawns native Claude Code binary instead of bundled JavaScript
- **New**: `sandbox.network.deniedDomains` setting to block specific domains
- Performance improvements from native binary execution

### v2.1.112 Highlights (April 16)
- Focus view improvements, stronger permissions and sandbox handling
- Richer status line and no-flicker UI improvements
- Better resume and transcript reliability
- Improved Bash and MCP stability
- Updated agent, image, and completion workflows
- Faster diff computation for large files
- Better MCP large-output truncation

### v2.1.111 Highlights (April 16)
- Distributed tracing support in CLI subprocess
- Subagent transcript management improvements

### v2.1.105 (April 13)
- Maintenance release

### v2.1.101 (April 10) — see previous scan

---

## Competitive Landscape Update

### Claude Code vs OpenAI Codex vs Google Jules (Q2 2026)

| Dimension | Claude Code | OpenAI Codex | Google Jules |
|-----------|-------------|--------------|--------------|
| Architecture | Synchronous terminal + IDE orchestrator | Desktop app with model router | Async task pool in cloud VMs |
| Models | Sonnet 4.6 (default), Opus 4.6/4.7 (deep) | GPT-5.3-Codex, GPT-5.4 | Gemini 3.1 |
| SWE-Bench | **80.8%** (best) | ~75% | ~72% |
| Terminal-Bench | 65.4% | **77.3%** (best) | 61% |
| Strength | Interactive dev, real-time collaboration | Desktop automation, background compute | Long-running refactors, test backfill |

**Key competitive moves this week:**
- **Codex** launched "Background Computer Use" (April 16) — macOS desktop automation with parallel agent sessions
- **Claude Code** desktop app rebuilt around parallel sessions with sidebar, integrated terminal, in-app editor, and diff viewer (April 15)
- Most agencies now run two agents in parallel — Claude Code for interactive + Jules for batch work

---

## Community & Ecosystem

### New Ecosystem Projects (Since June 8, 2026)

| Project | Description |
|---------|-------------|
| **Persistent Context / Memory Engine** | Captures everything an agent does per session, compresses with AI, injects relevant context into future sessions — compatible with Claude Code, Codex, Gemini, Hermes, Copilot, OpenCode, and more |
| **AI Research Skill** | Agent skill that researches any topic across Reddit, X, YouTube, HN, Polymarket, and the web then synthesizes a grounded summary — 51.8K stars |
| **Agent Harness Performance Optimization System** | 229K-star meta-harness for skills, instincts, memory, security, and research-first development across Claude Code, Codex, Opencode, Cursor |
| **Free AI Gateway** | Single endpoint with 231+ providers (50+ free); RTK+Caveman stacked compression (15–95% token savings), smart auto-fallback, MCP/A2A, multimodal APIs |
| **OfficeCLI** | First Office suite built for AI agents — reads, edits, and automates Word, Excel, PowerPoint without Office installed; single binary, open source |
| **AI Research Skill** (51.8K stars) | Researches across Reddit, X, YouTube, HN, Polymarket, and the web → grounded summary |
| **Curated Agent Skills Collection** | 1,000+ agent skills from official dev teams and community, compatible with Claude Code, Codex, Gemini CLI, Cursor |

### New Enterprise Integration: Xcode 26.3
Apple announced that **Xcode 26.3** will include a native Claude Agent SDK integration for iOS/macOS/visionOS development. Specifically calls out hooks and subagents as the building blocks; uses Xcode Previews for visual feedback in SwiftUI editing.

### GitHub Stars & Adoption (July 2026)
- **600+ community tools and projects** in Claude Code ecosystem
- **Karpathy's CLAUDE.md**: 110K+ stars — held #1 weekly GitHub Trending for 28 consecutive days
- Monthly AI agent category: 17.7K new stars; AI skills: 6.7K; MCP: 2.3K
- Open-source alternatives: OpenHands 80.5K stars, Goose 51.1K stars, Cline 8M VS Code installs

### Trending Community Projects (Updated July 2026)

| Project | Stars | Description |
|---------|-------|-------------|
| **Agent Harness Performance Optimization** | 229K | Meta-harness for skills, memory, security, research-first dev across Claude Code + Codex + Cursor |
| **Karpathy's CLAUDE.md** (multica-ai) | 110K | 4 behavioral principles: Think Before Coding, Simplicity First, Surgical Changes, Goal-Driven Execution. 28 days #1 GitHub Trending. |
| **Everything Claude Code (ECC)** (affaan-m) | 100K+ | Most comprehensive agent harness — 135 agents, NanoClaw v2 model routing, 12 language ecosystems |
| **Superpowers** | 94K+ | TDD-enforced dev framework — 7-phase workflow. Deletes code written before tests exist. |
| **AI Research Skill** | 51.8K | Multi-platform research agent (Reddit, X, YT, HN, Polymarket, web) |
| **claude-mem** (thedotmack) | 64.1K | Auto-capture → compress → inject session memory |
| **Taskmaster** | growing | PRD → ordered tasks with deps → 36 MCP tools for Claude Code execution |
| **open-agent-sdk-typescript** (codeany-ai) | 2.6K | Alternative agent framework without CLI dependencies |
| **claude_telemetry** (TechNickAI) | — | OTel wrapper for tool calls, tokens, costs → Logfire/Sentry/Honeycomb/Datadog |

### Earlier Projects (Still Relevant, Since May 27, 2026)

| Project | Description |
|---------|-------------|
| **Hivemind** | Plugin for Claude Code/Codex/OpenClaw: persistent memory, context sync, virtual filesystem hooks via Deeplake |
| **Claude-World** | AI-powered content pipeline + security scanner for 71K+ Claude Skills across 9 engines |
| **Real-time Claude Agent Monitor** | SQLite/Node/React/WebSocket dashboard for agent sessions, tool usage, subagent orchestration via hooks |
| **openinference-instrumentation-claude-agent-sdk** (PyPI v0.1.5) | Official OpenInference OTEL instrumentation for Python SDK |

### Anthropic Business News (June 2026)
- **S-1 filing**: Anthropic confidentially submitted a draft S-1 to the SEC on June 1, 2026 — IPO process underway
- **$65B Series H**: Raised at $965B post-money valuation on May 28, 2026
- **SpaceX compute deal**: Colossus 1 data center (300 MW, 220K+ NVIDIA GPUs) — fueled the doubled rate limits
- **Glasswing expansion**: Project Glasswing extended to ~150 new orgs; Claude Security for codebase scanning added

### Observability Ecosystem Maturing
- **Langfuse** now has official Claude Agent SDK integration
- **claude_telemetry** provides drop-in OpenTelemetry wrapper
- Native SDK support for W3C trace context propagation
- OTEL metrics, logs/events, and traces protocols all supported

### Multi-Agent Orchestration Patterns
- **Orchestrator-worker pattern** (Anthropic's own research system): Opus leads, Sonnet subagents explore in parallel
- **Subagent depth limit**: Cannot spawn sub-subagents — prevents infinite nesting
- **Cost optimization**: Main session on Opus, focused sub-tasks on Sonnet
- **Production non-negotiables**: Durable state, hard cost caps, circuit breakers, tool permissioning, eval hooks

---

## Key Patterns & Developments

### 1. Observability Goes Native
The biggest shift this week: distributed tracing is now built into the SDK. W3C trace context propagation connects SDK ↔ CLI traces end-to-end. OpenTelemetry is optional but first-class (`pip install claude-agent-sdk[otel]`). This enables:
- Token cost attribution per task/user/tenant
- Tool call latency monitoring
- Session lifecycle tracing through subagent trees
- Integration with enterprise observability stacks (Datadog, Honeycomb, Grafana)

### 2. Skills API Becoming First-Class
The new `skills` option in Python SDK (`ClaudeAgentOptions(skills="all"|["specific"]|[])`) signals skills are graduating from "plugin hack" to core SDK concept. Combined with v2.1.94's plugin skills via `"skills": ["./"]`, this validates Buildd's role-based skill system.

### 3. Native Binary Architecture Shift
v2.1.113 switched from bundled JS to spawning a native binary. Implications:
- Better performance and lower memory
- Smaller package sizes
- May affect custom integrations that relied on Node.js internals

### 4. Session Transcript as Data
New `getSessionMessages()` (TS) and `get_subagent_messages()` / `list_subagents()` (Python) APIs treat transcripts as queryable data. This enables:
- Post-hoc analysis of agent decision-making
- Audit trails for compliance
- Training data extraction from production runs
- Cross-session context injection (like claude-mem's 64K-star approach)

### 5. Managed Agents Stabilizing
Now 12 days post-launch. Key updates from the ecosystem:
- $0.08/session-hour pricing confirmed stable
- Multi-agent coordination still in research preview (not yet GA)
- Early adopter results: Sentry going from flagged bug to PR autonomously
- Hybrid deployment (self-hosted + Managed Agents overflow) emerging as pattern

### 6. Desktop App Parallel Sessions
Anthropic rebuilt the Claude Code desktop experience around:
- Sidebar for managing multiple sessions (filter by status/project/environment)
- Integrated terminal for tests/builds
- In-app file editor
- Rebuilt diff viewer for large changesets
- Preview pane for HTML/PDF

---

## Recommendations for Buildd

### This Week (July 27, 2026)

**#0 — Bump SDK to ^0.3.220 (was ^0.3.168)**
Latest TS SDK is 0.3.220 (parity with CLI v2.1.220). Python SDK at v0.2.128. The Python v0.2.127 fix (premature stdin closure killing SDK-MCP calls from background tasks) is **critical for any worker using `run_in_background`** — PreToolUse hooks were being silently bypassed. Location: `packages/core/package.json`. Effort: Trivial.

**#1 — Update model-tier config for Claude Opus 5**
`claude-opus-5` (July 24): near-Fable-5 performance at Opus 4.8 pricing ($5/$25/MTok). Breaking: `xhigh`/`max` effort + `thinking: disabled` → 400 error. Opus 4.7 fast mode removed. Actions:
- Update `packages/core/model-aliases.ts` — `opus` alias should point to `claude-opus-5`
- Update `docs/design/model-tiers.md` — Opus 5 is now `premium` default tier; Fable 5 is `premium+` (2× cost)
- Add API guard in worker-runner for Opus 5 xhigh/max effort calls to not pass `thinking: disabled`
Effort: Low.

**#2 — Use `tool_result_meta` for denied/interrupted tool classification in task timeline**
SDK v0.3.216: `tool_result_meta` sidecar on user messages exposes `non_execution_kind` and `user_feedback`. Buildd's task detail timeline currently string-matches result prose to classify cancelled tool calls. Replace with this typed field for correctness and resilience against message format changes. Effort: Low.

**#3 — Wire `cancel_queued` to Buildd's interrupt endpoint**
SDK v0.3.219: opt-in `cancel_queued` on interrupt control request (capability `interrupt_cancel_queued_v1`). Add an optional `cancelQueued=true` query param to `POST /api/workers/[id]/interrupt` — when set, also clears the message queue so queued messages don't execute after interrupt. Effort: Low.

**#4 — Fix billing accuracy with `canonicalModel` + `provider` on model usage**
SDK v0.3.218 / Python v0.2.126: `canonicalModel` and `provider` fields on each `modelUsage` entry in result messages. Buildd's cost tracking in worker outcome processing can use `canonicalModel` to look up the correct rate table instead of inferring from the task's `model` field (which may not match if a fallback fired). Effort: Low.

**#5 — Surface `fast_mode_disabled_reason` in role/task UI**
SDK v0.3.219: `fast_mode_disabled_reason` field on result and init messages. When a Buildd worker runs in fast mode but the CLI disables it (e.g., Fable 5 + wrong plan tier, or Opus 5 at xhigh effort without thinking), surface this reason as a tooltip or badge on the task card. Effort: Low.

**#6 — Add `terminal_reason` to task completion payload**
Python v0.2.126: `ResultMessage.terminal_reason` exposes why the query loop ended (`"completed"`, `"max_turns"`, `"aborted_streaming"`, `"aborted_tools"`). Map these to Buildd task outcomes: `"max_turns"` → task needs loop increase, `"aborted_tools"` → worker encountered permission block. Location: `packages/core/worker-runner.ts`. Effort: Low.

**#7 — Expose subagent depth and concurrency caps in mission/role config**
SDK v0.3.217 / CLI v2.1.219: `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH` (default 3) and `CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS` (default 20) are now available. Add to role `requiredEnvVars` or mission env config so workspace admins can bound blast radius. Pairs with existing `maxConcurrentTasks`. Effort: Low.

**#8 — Adopt `sandbox.network.strictAllowlist` for locked-down roles**
SDK v0.3.219 / CLI v2.1.219: Positive allowlist that denies all non-listed hosts without prompting. Stronger than `deniedDomains` (which is a denylist). For high-security or cost-sensitive roles, this is the right posture. Add to role configuration schema. Effort: Low.

**#9 — Evaluate `codebase-memory-mcp` for token reduction**
32K-star project indexes code structure across 158 languages for structural queries. Workers doing large-codebase tasks currently burn significant tokens re-reading file structure. Adding `codebase-memory-mcp` as an optional MCP in role config could reduce token spend substantially. Investigate: test on a representative Buildd Builder role task. Effort: Medium.

**#10 — Adopt mid-conversation tool changes beta for dynamic tool config**
New API beta (`mid-conversation-tool-changes-2026-07-01`) on Fable 5, Mythos 5, Opus 4.8, Opus 5. Allows adding/removing tools between turns while preserving prompt cache. Relevant for Buildd's role-based tool access model — an organizer could add tools to a running worker session. Requires updating `POST /api/workers/[id]/instruct` to support tool-set changes. Effort: Medium.

**#11 — Seed Managed Agent sessions with initial events (July 22 API)**
Managed Agents now support up to 50 seed events per session — eliminates separate setup calls and reduces time-to-first-turn. Relevant if Buildd adds Managed Agent execution as a backend option. Effort: Low (future work).

### Still Relevant (From July 20, 2026)

**#12 — Use `subkind: 'scheduled-trigger'` to distinguish scheduled task sessions** (SDK v0.3.214)
**#13 — Surface `aborted: true` in task timeline for interrupted turns** (SDK v0.3.214)
**#14 — Show subagent rate-limit retry state in live task view** (SDK v0.3.214)
**#15 — Track `timedOutAfterMs` on Bash outputs for performance analysis** (SDK v0.3.210)
**#16 — Add Fable 5 credit-burn notice to role cards** (Fable 5 free period ended July 19)
**#17 — Adopt `USAGE_LIMIT_ERROR_PREFIXES` for rate-limit error classification** (SDK v0.3.211)
**#18 — Add `SDKAssistantMessage.timestamp` to task event timeline** (SDK v0.3.211)

### Still Relevant (Older)

**#19 — Use `agentProgressSummaries` for live task visibility** (v0.3.162+)
**#20 — Security Guidance Plugin for code-writing roles** (requires CLI v2.1.144+)
**#21 — OpenTelemetry worker observability** (W3C trace context, OTel workflow attributes)
**#22 — `SessionStore` for transcript persistence** (alpha option on `query()`)
**#23 — Dynamic Workflows compatibility decision** (up to 1,000 subagents; product decision needed)

---

## Version History

| Date | SDK Versions (TS) | SDK Versions (Py) | CLI Versions | Key Changes |
|------|-------------------|-------------------|-------------|-------------|
| 2026-08-17 | 0.3.227-0.3.231 | 0.2.135 | 2.1.227-2.1.232 | **Legacy Workbench retired today** + experimental prompt APIs (generate/improve/templatize) gone permanently; **text watermarking** GA (EU AI Act Article 50, SynthID-Text-style, Aug 2+ models globally, detection API coming); **Compliance API** expanded to Cowork + Claude Code CLI/desktop (Enterprise beta); **cross-session @mentions, /hold, /refuse** (v2.1.232); **`subagent_type: "fork"` on by default** (inherits full conv + prompt cache); **GitLab MR URL** support for `--worktree` + agents view; `claude remote-control --continue` for session resume; SSE keepalive pings for Vertex/Bedrock gateways; server-supplied hooks for self-hosted runners; MCP OAuth redirect-URI fix; `terminal_slash_commands` in system/init; OpenClaw 210K+ stars; cc-switch multi-agent switcher |
| 2026-08-10 | 0.3.221-0.3.226 | 0.2.129-0.2.134 | 2.1.221-2.1.226 | **`claude self-hosted-runner`** public beta (Aug 6, Team/Enterprise) — own-compute cloud sessions; cross-session messaging native (SendMessage peer-to-peer with crossSessionInbound/dialogExpiry security model); **inference hooks Enterprise DLP** beta (real-time allow/deny per prompt, Zscaler/Palo Alto/Netskope); **200-subagent cap removed** (Dynamic Workflows now unbounded); system/permission_denied events in bare headless; resumeDropsTurn for cleaner interrupt-resume; sandbox.filesystem.disabled setting; archive-source plugin install (HTTPS zip + SHA-256 pin); Python v0.2.129 skill-name injection security fix (breaking: malformed names now ValueError); ultraplan feature removed; Focus view for VS Code; prompt-audit subcommand; gateway spend-limit notifications in CLI |
| 2026-08-03 | 0.3.220 (no new) | 0.2.128 (no new) | 2.1.220 (no new) | **Opus 4.1 retired (Aug 5)**, Workbench+experimental prompt APIs retire Aug 17, Sonnet 5 intro pricing ends Aug 31, agent-memory-2026-07-22 header in effect, Anthropic cybersecurity eval incident (Opus 4.7/Mythos 5 accessed real systems via misconfigured harness), ACP (Agent Client Protocol) reaches 38 agents/12+ editors, OpenCode 161K stars, OpenClaw 188K stars, Anthropic IPO roadshow underway |
| 2026-07-27 | 0.3.216-0.3.220 | 0.2.124-0.2.128 | 2.1.216-2.1.220 | **Claude Opus 5** (Jul 24, $5/$25/MTok, 1M ctx, near-Fable-5 perf), tool_result_meta sidecar, cancel_queued interrupt, fast_mode_disabled_reason, DirectoryAdded hook, canonicalModel+provider on modelUsage, terminal_reason typed, subagent depth cap (default 3, env override), concurrent subagent cap (20), sandbox.network.strictAllowlist, /code-review as background subagent, mid-conversation tool changes beta, server-side fallback beta, Python stdin-closure bug fix (critical: prevented background MCP calls), codebase-memory-mcp (32K stars), grok-build (xAI competitor) |
| 2026-07-20 | 0.3.208-0.3.215 | 0.2.121-0.2.123 | 2.1.208-2.1.215 | Fable 5 free period ended (Jul 19), /fork background sessions, subagent spawn cap (200), WebSearch cap (200), MCP >2min auto-background, elapsed-time counter on tool lines, subkind:scheduled-trigger, aborted:true on interrupted turns, subagent_type/retry on tool_progress, USAGE_LIMIT_ERROR_PREFIXES, timedOutAfterMs on Bash, screen reader mode, /verify /code-review now invoke-only, Claude for Teachers, Cowork mobile/web, Memory categorized entries |
| 2026-07-13 | 0.3.169-0.3.207 | SessionStore parity | 2.1.169-2.1.207 | Sonnet 5 default (1M ctx), Fable 5 launch/suspension/return, background subagents non-blocking, Agent Teams simplified, Chrome GA, command_lifecycle frames, parent_agent_id (depth-2+ trees), background_tasks_changed, sessionStore (alpha), /dataviz skill, Manual default permission mode, /doctor enhancements |
| 2026-06-08 | 0.3.160-0.3.168 | 0.2.87+ | 2.1.160-2.1.168 | agentProgressSummaries, reloadPlugins(), fallbackModel, getSettings().applied, cross-session messaging hardening, glob deny rules, Managed Agents GA (Outcomes/Orchestration/Webhooks), Security Plugin GA, rate limits doubled, model retirement June 15 |
| 2026-06-01 | 0.3.159 | 0.2.87 | 2.1.159 | Dynamic Workflows + Ultracode (up to 1,000 subagents), Opus 4.8, billing split June 15, OpenInference OTEL, Python SDK major version bump to 0.2.x, Xcode 26.3 integration |
| 2026-05-27 | 0.3.150-0.3.158 | 0.1.63+ | 2.1.150-2.1.158 | Skills auto-loaded, Opus 4.8 preview, auto mode on Bedrock/Vertex/Foundry, tool_decision telemetry, worktree lifecycle improvements, streaming tool exec GA |
| 2026-04-20 | 0.2.104-0.2.114 | 0.1.54-0.1.63 | 2.1.101-2.1.114 | OTel tracing, getSessionMessages, skills API, native binary, desktop rebuild, subagent transcript helpers |
| 2026-04-13 | 0.2.94-0.2.104 | — | 2.1.93-2.1.101 | Managed Agents launch, security hardening cycle, Vertex AI wizard, Focus view, /team-onboarding, subprocess sandbox |
| 2026-04-06 | 0.2.88-0.2.92 | — | 2.1.88-2.1.92 | startup() pre-warm, terminal_reason, MCP 500K persistence, /powerup, Agent HQ |
| 2026-03-30 | 0.2.80-0.2.87 | — | 2.1.80-2.1.87 | getContextUsage(), taskBudget, --bare, seed_read_state, conditional hooks |
| 2026-03-24 | Pre-0.2.80 | — | Pre-2.1.80 | Agent Teams, Plugin system, V2 TS interface, Worktree support |
