import { adoptServerSessionModel, takesSessionModel } from './session-model-switch';
import { canonicalToolName, decideTaskIsolation, isolationRefusalError, reducedIsolationOptedIn, taskCodexSandboxMode, taskIsolationRequirement, readTaskIsolationStamp, type TaskIsolationDecision } from '@buildd/shared';
import { isFileAreaTool, fileAreaOf, filePathInput, recordFileArea } from './file-area';
import { query, type HookCallback, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { LocalWorker, Milestone, LocalUIConfig, BuilddTask, WorkerCommand, ChatMessage, Checkpoint, SubagentTask, CheckpointEventType, WaitingFor } from './types';
import { createBackend, ClaudeBackend, inferSandboxMode } from './backends/index.js';
import { CheckpointEvent, CHECKPOINT_LABELS } from './types';
import { BuilddClient } from './buildd';
import type { Outbox } from './outbox';
import { isServerRefusal, type ServerRefusalError } from './server-refusal';
import { createWorkspaceResolver, type WorkspaceResolver } from './workspace';

/**
 * The claim's freshness bar for the repo-scan snapshot (workspace.ts): a repo
 * cloned by hand a minute ago is still found. Local, not imported: many unit
 * tests stub ./workspace with only the resolver factory.
 */
const CLAIM_REPO_SCAN_MAX_AGE_MS = 60 * 1000;
import { branchOfRemoteRef, cloneThrottledRecently, ensureRemoteBranchAsync, isCloudExecutor } from './git-clone';
import { DepsJob, createDepsGateHook, depsPrelude, DEPS_GATE_HOOK_TIMEOUT_S, type DepsGateStats } from './deps-gate';
import { captureDependencyManifest, DEPENDENCY_MANIFEST_FILENAME } from './dependency-manifest';
import { emitPhase } from './phase-lines';
import { ClaimHandoffTracker } from './claim-handoff';
import { type SkillBundle, type ClaudeAiArtifactAccess, applyClaudeAiArtifactEnv, resolveOutputFormat, RUNNER_HEARTBEAT_INTERVAL_MS, LIVENESS_PING_INTERVAL_MS, fallbackPingDelayMs, DEFAULT_LOGIN_MODE, type LoginMode, type RunnerLoginUse } from '@buildd/shared';
import { loginUseFor } from './runner-logins';
import { HeartbeatTracker } from './heartbeat-watchdog';
import { logInfo as logHeartbeatInfo, logWarn as logHeartbeatWarn } from './log';
import { describeBackendRouting } from '@buildd/core/backend-policy';
import { existsSync, readFileSync, writeFileSync, appendFileSync, mkdirSync, copyFileSync, rmSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';
import { writeCodexMcpConfig, cleanupCodexAuth, ensureStableCodexHome, teardownStableCodexHome, writeCodexApiKeyToHome, stableCodexHomePath, stableCodexHomeIsolatedPath, linkMachineCodexAuth, worktreeGitWritableRoots } from './codex-auth.js';
import { resolveRoleEnvMapping, unmetRoleEnv, RoleEnvGapLog, overlayRoleFiles, resolveRoleCwd, buildRoleSystemPromptSection, type RoleBundle, type RoleConfig, type RoleInstructions } from './roles.js';
import { cleanupSessionPromptFiles, projectMemoryExcludes } from './session-prompt-files.js';
import { rehydratePromptBundles, writeSessionPromptFiles } from './session-prompt-bundles.js';
import {
  buildCodexInstructionDoc,
  writeCodexAgentsMd,
  restoreCodexAgentsMd,
  healStaleCodexAgentsMd,
  type AgentsMdWriteResult,
} from './codex-instructions.js';
// `cleanupWorktree` is deliberately NOT imported: every teardown path in this
// file goes through removeWorktreeIfUnowned so no site can force-remove a
// directory a live worker is sitting in. See git-operations.ts.
import { checkpointWorktree } from './worktree-archive';
import { setupWorktree, removeWorktreeIfUnowned, removeWorktreeIfUnownedSync, collectGitStats } from './git-operations';
// Namespace, not named: many tests mock.module('./git-operations') with a fixed
// export list, and a named import missing from it fails the whole file.
import * as gitOperations from './git-operations';
import { runCriterionBatch, summarizeCriterionBatch } from './criterion-batch';
import { criterionBatchOf, type CriterionBatchMarker } from '@buildd/shared';
import { normalizeDerivedFiles, registerMergeDrivers, mergeBaseWithDerivedFiles, planPreMerge, formatDerivedMergeNote, formatDerivedFilesGuidance, finishDerivedMerge, derivedMergeVerificationCommand, formatDerivedMergeSummary, formatDerivedFinishFallback, canFinishWithoutAgent, formatPreMergeMilestone, readMergirafLedgerAsync, reportAgentMerges, type DerivedMergeResult } from './merge-drivers';
import { describeInstallFailure, formatInstallDir } from './install-diagnosis';
import { buildLoopVerificationSection } from './loop-verification-section';
import { buildRetryContinuitySection, shouldPreserveWorktreeOnSessionEnd } from './worktree-utils';
import { createOwnBranchRewriteServer, ownBranchRewritePromptSection, readRemoteHead, resolveOwnBranchBinding, OWN_BRANCH_SERVER_NAME } from './own-branch-rewrite-tool';
import { reapSession } from './session-teardown';
import { hostUserMemoryExcludes, primaryCloneMemoryExcludes } from './host-memory-excludes';
import { sweepTerminalWorktrees } from './terminal-worktree-sweep';
import { resolveBuilddHome } from './buildd-home';
import { isolateAgentRunnerHome, cleanupAgentRunnerHome } from './agent-runner-home';
import { startScopedGitHubSession, hostHasGitHubCredentials, type ScopedGitHubSession } from './agent-github-credentials';
import { PusherManager, getPresenceState } from './pusher-manager';
import {
  authContextOf,
  classifyClaimError,
  isAuthError,
  NO_MODEL_AUTH_PAUSE,
  nextContextWake,
  pausedContextFor,
  ContextBreaker,
  DEFAULT_AUTH_CONTEXT,
} from './claim-breaker';
import { ProviderLimitHolds, WallFallbackCover, limitFromEvent, providerOfBackend, type ProviderLimit, type LimitProvider } from './provider-limit';
import { createKnowledgeIngestPoller, type KnowledgeIngestPoller } from './knowledge-ingest';
import { createScoutHostPoller, type ScoutHostPoller } from './scout-host';
import { CredentialCache, authBackoffMs, isWorkerScopedCredential, runnerLocalCredentialsAllowed } from './credential-cache';
import { saveWorker as storeSaveWorker, loadAllWorkers, loadWorker as storeLoadWorker, deleteWorker as storeDeleteWorker, loadTerminalWorkersCached, __resetDiskWorkersCache } from './worker-store';
import { aggregateUsage, extractResultUsage } from './usage-aggregate';
import { recordToolCall } from './tool-metrics';
import { ToolTraceRecorder, toolTraceConfigFromEnv, pruneTraceDir } from './tool-trace';
import { recordBashCommand, emptyBashCommandCounts } from './bash-classify';
import { toolActionMilestone, appendMilestone, phaseOpName, recordPhaseOp, commitMessageOf } from './tool-milestones';
import { describeInjectedMessage } from '@buildd/core/worker-message-format';
import { extractBuilddAction, BUILDD_MCP_TOOL_MATCHER, withBuilddActionTools } from './action-events';
import { scanEnvironment, checkMcpPreFlight, checkBwrapSupport, checkBwrapMountIsolationSupport } from './env-scan';
import { probeCodexWindowsSandbox } from './codex-windows-sandbox';
import { claudeSessionSandbox, decideConfinementRestart, detectHostPlatform, diagnoseClaudeBwrapFailure, isConfined, isolationModeLabel, probeIsolationRecord, probeSeatbelt, processStartedAt, type BwrapProbeFailure, type BwrapProbeResult } from './isolation-probe';
import { rescanBrowserCapability, BROWSER_RESCAN_INTERVAL_MS } from './browser-capability';
import { buildAgentBaseEnv, withWorkerResourceAttribute } from './agent-env';
import { applyHeadlessSessionEnv, withHeadlessToolDeny } from './headless-session';
import { advertisedRoleSlugs } from './role-advertising';
import { outputRequirementNudge } from './output-requirement-nudge';
import { buildReadJailDeniedPrefixes } from './read-jail.js';
import { resolveManifest, runProvisionGate } from './env-verify';
import { createResumedReadinessGuard, deferrableReadinessFailure, readinessRepairSection, type DeferredReadiness } from './resumed-readiness';
import { applyBashTimeoutEnv, createVerifyGuardHook } from './verify-guard';
import { deriveSpecCriterionIds } from './self-review-checklist';
import { createSelfReviewGuardHook, resolveSelfReviewMode } from './self-review-guard';
import { stagedSelfReviewPreToolUse, createStagedRecorder, resolveStagedConfig, stagedGitConfig } from './staged-self-review';
import { getCurrentCommit as getRunnerCommit, PKG_VERSION as RUNNER_VERSION, getRunnerUpdateSnapshot } from './updater';
import { getUpdateCanary, classifyWorkerOutcome, canaryRoleOf } from './update-canary';
import { claimsHaltedForUpdate, type PausedForUpdateReport } from './update-drain';
import { claimsHeldByPerson, currentRunnerHold, getRunnerHold, serverPauseToApply, withRunnerHold } from './runner-hold';
import { SlotPauseQueue, slotResumes, saveSlotsToConfig, serverSlotsToApply } from './runner-slots';
import { ClaimRefusalBackoff } from './claim-refusal-backoff';
import { RESTART_CONTINUE_MESSAGE, SHUTDOWN_CHECKPOINT_MS, SHUTDOWN_SAFE_POINT_MS, UPDATE_CONTINUE_MESSAGE, UPDATE_CONTINUE_PROBE_MS, commitShutdownCheckpoint, pushUpdateCheckpoint } from './restart-resume';
import { collectLoopVerificationEvidence, VERIFICATION_COMMAND_TIMEOUT_MS } from './runner-verification';
import { sessionLog, cleanupOldLogs, readSessionLogs, claimLog } from './session-logger';
import { IdlePollTracker } from './idle-poll-tracker';
import type { ClaimLogEntry } from './session-logger';
import { ClaimOutcomeStore, outcomeFromDiagnostics, outcomeFromRefusal, type ClaimOutcome, type ClaimOutcomeSnapshot } from './claim-outcomes';
import {
  SessionStderrCollector,
  flushStderrTrace,
  uploadSessionDiagnostics,
} from './session-diagnostics';
import { EvidenceWriter, buildWorkerSecretValues } from './evidence-writer';
import { resolveAgentBuilddAuth, isOrchestrationTask, usesAdminBuilddActions } from './agent-task-token';
import { archiveSession } from './history-store';
import { extractTenantContext } from './tenant-context';
import { applyModelEnv, endpointSessionModels, TRUSTED_MODEL_BASE_URL_ENV } from './agent-model-env';
import { claudeLocalModelSettings } from './local-model-endpoint';
import { resolveModelAuthSource, stripInheritedApiKeys } from './model-auth-source';
import { applyMachineLoginPolicy, claudeLoginIdentity, claudeModelAuthMissing, detectMachineLogin, machineLoginStamp, decideCodexLogin, describeCodexAuthSource, describeMachineLogin, describeModelAuthSource, detectCodexAuthSource, detectModelAuthSource, type CodexAuthSource, hostModelCredentialValues, reportIgnoredLoginSetting, localCodexAuthPath, type ModelAuthReport } from './host-seat';
import { bundledTierEntry } from '@buildd/core/model-tier-defaults';
import type { WorkerEnvironment, ClaimDiagnostics, ClaimModelEndpoint, ClaimCredentialDecision, RunnerIsolationRecord } from '@buildd/shared';
import { withFleetIdentity } from './fleet-identity';
import { heartbeatRunnerName, withRunnerName } from './runner-name';
import {
  resolveBypassPermissions,
  resolveMaxBudgetUsd,
  resolveMaxTurns,
  resolveSessionModel,
  resolveActualModel,
  discoverModelCapabilities,
  buildPromptWithComposition,
  buildSessionSummary,
  generatePromptSuggestions,
  extractFilesFromToolCalls,
} from './prompt-builder';
import { buildPromptCompositionRecord, appendPromptCompositionEvent, resolveRunnerMemoryIndex } from './memory-digest-policy';
import { retrieveTaskMemory } from './task-memory-retrieval';
import { resolveClaudeBinaryPath, resolveClaudeCliVersion } from './sdk-binary-path';
import { ModelProbePoller, createModelProbeHttpApi, sdkProbe } from './model-probe';
import { createRelayPoller, type RelayPoller } from './relay-poller';
import { BudgetWallProber, describeBudgetProbeRun, type BudgetProbeTrigger } from './budget-wall-probe';
import { HookFactory } from './hook-factory';
import { permissionPromptMode } from './local-tool-policy';
import { resolvePathClaimMode, describeEnforcement, resolvePrBaseRef, type PathCollision } from './path-claim-enforcement';
import { deferOnPathCollision } from './path-collision-defer';
import {
  runShipCheckpoint,
  CHECKPOINT_FETCH_DEADLINE_MS,
  CHECKPOINT_SYNC_DEADLINE_MS,
  SHIP_CHECKPOINT_ATTEMPTS,
  SHIP_CHECKPOINT_BACKOFF_MS,
} from './ship-checkpoint';
import { HUMAN_UI_DENIAL, RUNNER_DENIAL_MARKER } from './runner-denial';
import { scanToolResult, scanBashResult, clearWorkerThrottle } from './error-trace-scanner';
import { detectCreatedPr, prRequiredUnmet } from './pr-detection';
import { completeTaskAttemptFrom, replayCompletion, type CompletionReplayOutcome } from './completion-replay';
import { RecoveryManager } from './recovery';
import { findConnectorFor, is401Error, is403PermissionError, shouldFireCircuitBreaker } from './connector-auth-detection';
import { applyCommandLifecycle, emptyCommandLifecycle } from './command-lifecycle';
import { activateRedaction, deactivateRedaction, getRedactionCounts, createSecretRedactor, redactTranscriptMessages, type SecretRedactor } from '@buildd/core/redaction';
import { isBudgetExhaustionError, isSessionBudgetCapError } from '@buildd/core/budget-error-classifier';
import { describeWorktreeFallback } from '@buildd/core/mission-branch-trace';
import { missionIntegrationBase } from '@buildd/core/mission-integration';
import {
  resumeAtForReset,
  claimHealth,
  DEGRADED_CLAIM_POLL_MS,
  SESSION_BUDGET_CAP_ERROR,
  sdkMaxBudgetUsd,
} from './claim-budget-signals';
import { InstructionAckTracker } from './instruction-acks';
import { WorkerSync, extractPhaseLabel, isEphemeralTestBranch, TERMINAL_WORKER_RETENTION_MS, SERVER_TERMINAL_STATUSES, SERVER_TERMINAL_TASK_STATUSES } from './worker-sync';
import { buildTerminalAttributionPayload, claudeLoginUsed } from './terminal-attribution';
import { newObservationState, startVramSampler } from './model-observation';
import { claudeCostBasis, cloudCostBasis, codexCostBasis } from './cost-basis';
import { claudeRunRoute, clearRedoneLogins, cloudRunRoute, codexRunRoute, machineRoutes, nextLoginFailures, type LoginFailures, type RouteProblem, type RunRoute } from './run-route';
import { runMcpPreflight, settleOptionalConnectorFailures, type McpPreflightFailure } from './mcp-preflight';
import { handOffUnproven, isHandOffRefusal } from './hand-off-outcome';
import { preflightHookEntries } from './preflight-guard';
import { buildSubagentSpans, computeBackgroundAgentMs } from './subagent-spans';
import { resolveMcpEnvTokens } from './mcp-env-tokens.js';
import {
  buildWorkerBwrapArgv,
  createBwrapSpawn,
  isMountAllowlistEnabled,
  shouldWrapWorkerInBwrap,
} from './bwrap-mount-allowlist';
import { applyPrMutationDeny } from './pr-mutation-enforcement.js';
import { asksAQuestion } from './ask-user-question.js';
import { gateTagged, questionFromToolInput, questionHeader, questionPayload, worktreeRelative } from './question-gate.js';
import type { QuestionGateReply } from '@buildd/core/question-gate';
import { QUESTION_GATE_RUNNER_TIMEOUT_MS } from '@buildd/core/question-gate';
import {
  classifySessionEnd,
  genuinelyBlockedQuestionInput,
  GENUINELY_BLOCKED_FAIL_OPTION,
  GENUINELY_BLOCKED_RETRY_OPTION,
  isBackgroundJobOutstanding,
  lastToolWasDeniedByRunner,
  SESSION_END_LABEL_TEXT,
  SESSION_END_PUSH_TEXT,
  type SessionEndLabel,
} from './session-end-classification.js';
import { withoutRunnerKeyValues } from './runner-key-guard.js';
import { buildCodexMcpServers, describeSkippedMcpServer, gatewayConnectorsOnly, gatewayConnectorUrl, resolveMcpJsonHttpServers, urlOrigin, type BuilddCredentialExpansion } from './mcp-json.js';
// Re-export for backwards compatibility (tests import from './workers')
export { isEphemeralTestBranch };

type EventHandler = (event: any) => void;
type CommandHandler = (workerId: string, command: WorkerCommand) => void;

/**
 * Parse the HTTP status and server reason from a BuilddClient fetch error.
 *
 * A refusal now arrives typed, so read the status off the error rather than
 * recovering it from the message. That is not belt-and-braces: the typed
 * error's message is the SERVER'S prose, which matches no `API error:` shape
 * at all — so without this branch every refused claim would be logged as
 * `status: 0`, silently downgrading the one log an operator greps to find out
 * why a runner stopped claiming. The string form is kept for anything that
 * still throws a bare Error.
 */
function parseClaimError(err: Error): { status: number; reason: string } {
  if (isServerRefusal(err)) {
    return { status: err.status, reason: err.message };
  }
  const match = err.message.match(/^API error: (\d+) - ([\s\S]*)$/);
  if (!match) return { status: 0, reason: err.message };
  const status = parseInt(match[1], 10);
  try {
    const body = JSON.parse(match[2]);
    return { status, reason: body.error || body.detail || match[2] };
  } catch {
    return { status, reason: match[2] };
  }
}

// RUNNER_POLL_MIN and RUNNER_HEARTBEAT_INTERVAL_MS come from @buildd/shared so
// the server-side liveness thresholds always use the same value as the runner.

// Cached bwrap namespace check — runs once per process. When bwrap is installed
// but unprivileged user namespaces are disabled (kernel.unprivileged_userns_clone=0),
// Claude Code's sandbox makes every Bash call fail with a bwrap error. We detect
// this once and force sandbox:disabled for all tasks on this runner.
let _bwrapSupported: boolean | null = null;
let _bwrapProbeAt: string | null = null;
let _mountIsolationBwrapSupported: boolean | null = null;
/** Test-only: reset the bwrap probe caches so each test starts from a known state. */
export function __resetBwrapSupportForTest(): void {
  _bwrapSupported = null;
  _bwrapProbeAt = null;
  _mountIsolationBwrapSupported = null;
  _isolationHost = null;
  _seatbeltSupported = null;
  _codexWindowsSupported = null;
  _bwrapFailure = null;
}
// The isolation record's other inputs (./isolation-probe), cached per process
// like the bwrap probe. A probe is this process's own: R-11 reads one older
// than the process start as unknown.
const PROCESS_STARTED_AT = processStartedAt();
let _isolationHost: ReturnType<typeof detectHostPlatform> | null = null;
let _seatbeltSupported: boolean | null = null;
let _codexWindowsSupported: boolean | null = null;
let _bwrapFailure: BwrapProbeFailure | null = null;
// The pre-spawn model-auth check (host-seat.ts claudeModelAuthMissing).
let _modelAuthPreflight: typeof claudeModelAuthMissing = claudeModelAuthMissing;
/**
 * Test-only: replace the pre-spawn model-auth check; null restores it. For
 * harnesses that spawn a mocked SDK session with no model credential, where
 * the real check would refuse every run on a machine without a Claude login.
 */
export function __setModelAuthPreflightForTest(fn: typeof claudeModelAuthMissing | null): void {
  _modelAuthPreflight = fn ?? claudeModelAuthMissing;
}
/**
 * Test-only: pin the host the isolation record is computed for. Harnesses that
 * mock the bwrap probe model a Linux host; on a macOS developer machine the
 * real host detection would instead run the Seatbelt probe and refuse the run.
 * null restores real detection.
 */
export function __setIsolationHostForTest(platform: ReturnType<typeof detectHostPlatform>['platform'] | null): void {
  _isolationHost = platform === null ? null : { platform, evidence: ['test'] };
}
/** ISO timestamp of the last bwrap probe, or null if not yet probed. */
export function getBwrapProbeAt(): string | null { return _bwrapProbeAt; }
export function isBwrapSupported(): boolean {
  // BUILDD_DISABLE_SANDBOX=1 is an operator escape hatch. checkBwrapSupport()
  // also reads it, but checking here ensures the cached value reflects the flag
  // even if the env var is set after the first call. The opt-out is a decided
  // state, so it gets a probe time too: the heartbeat sends the isolation
  // record only once one is set, and without it Health read an opted-out
  // runner as "never confirmed".
  if (process.env.BUILDD_DISABLE_SANDBOX === '1') {
    _bwrapProbeAt ??= new Date().toISOString();
    return false;
  }
  if (_bwrapSupported === null) {
    _bwrapSupported = checkBwrapSupport();
    _bwrapProbeAt = new Date().toISOString();
  }
  return _bwrapSupported;
}

/**
 * The confinement each backend can apply on this host (Living Spec "Runner
 * isolation", R-2). Claude's sandbox, its env scrub and Codex's sandbox mode
 * are decided from this, never from the bwrap boolean alone: on macOS bwrap is
 * always absent and both CLIs confine with Seatbelt (R-6).
 *
 * Built fresh on each call from cached probes, so a runtime bwrap denial that
 * flips isBwrapSupported() shows in the next heartbeat.
 */
export function getIsolationRecord(): RunnerIsolationRecord {
  const bwrapOk = isBwrapSupported(); // runs and caches the probe, and sets its time
  // The same function doctor and install.sh call (R-8), over this process's cached probes.
  return probeIsolationRecord({
    host: () => (_isolationHost ??= detectHostPlatform()),
    optOut: () => process.env.BUILDD_DISABLE_SANDBOX === '1',
    bwrap: (): BwrapProbeResult => {
      if (bwrapOk) return { ok: true };
      if (_bwrapFailure === null) _bwrapFailure = diagnoseClaudeBwrapFailure();
      return { ok: false, reason: _bwrapFailure };
    },
    seatbelt: () => {
      if (_seatbeltSupported === null) _seatbeltSupported = probeSeatbelt();
      return _seatbeltSupported;
    },
    codexWindows: () => {
      if (_codexWindowsSupported === null) _codexWindowsSupported = probeCodexWindowsSandbox();
      return _codexWindowsSupported;
    },
    reducedOptIn: () => reducedIsolationOptedIn(process.env),
  }, {
    probeAt: () => _bwrapProbeAt ?? new Date().toISOString(),
    processStartedAt: PROCESS_STARTED_AT,
    runnerVersion: RUNNER_VERSION,
  });
}

/**
 * Namespace support for the OUTER mount-allowlist wrapper only.
 *
 * isBwrapSupported() carries Claude Code's inner-sandbox requirement, which
 * includes a network namespace. buildWorkerBwrapArgv never unshares net, so
 * gating the wrapper on that stricter boolean turned mount isolation off on hosts
 * where it works. Probe what this consumer actually needs.
 */
export function isMountIsolationBwrapSupported(): boolean {
  if (process.env.BUILDD_DISABLE_SANDBOX === '1') return false;
  if (_mountIsolationBwrapSupported === null) {
    _mountIsolationBwrapSupported = checkBwrapMountIsolationSupport();
    if (!_mountIsolationBwrapSupported) {
      console.log('[runner] bwrap user/pid namespaces unavailable — outer mount allowlist cannot be enforced');
    }
  }
  return _mountIsolationBwrapSupported;
}

// Async message stream for multi-turn conversations
class MessageStream implements AsyncIterable<SDKUserMessage> {
  private queue: SDKUserMessage[] = [];
  private resolvers: Array<(result: IteratorResult<SDKUserMessage>) => void> = [];
  private done = false;

  /** Messages enqueued that the session has not taken yet. */
  get pending(): number {
    return this.queue.length;
  }

  enqueue(message: SDKUserMessage) {
    if (this.done) {
      console.log(`[MessageStream] ⚠️ enqueue called after stream ended — parent_tool_use_id=${message.parent_tool_use_id}`);
      return;
    }
    const hasWaiter = this.resolvers.length > 0;
    console.log(`[MessageStream] enqueue: parent_tool_use_id=${message.parent_tool_use_id}, session_id=${message.session_id?.slice(0, 12) || '(empty)'}, hasWaiter=${hasWaiter}`);
    if (hasWaiter) {
      const resolver = this.resolvers.shift()!;
      resolver({ value: message, done: false });
    } else {
      this.queue.push(message);
    }
  }

  end() {
    this.done = true;
    for (const resolver of this.resolvers) {
      resolver({ value: undefined as any, done: true });
    }
    this.resolvers = [];
  }

  [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    return {
      next: () => {
        if (this.queue.length > 0) {
          return Promise.resolve({ value: this.queue.shift()!, done: false });
        }
        if (this.done) {
          return Promise.resolve({ value: undefined as any, done: true });
        }
        return new Promise(resolve => {
          this.resolvers.push(resolve);
        });
      }
    };
  }
}

// Build a user message for the SDK
function buildUserMessage(
  content: string | Array<{ type: string; text?: string; source?: any }>,
  opts?: { parentToolUseId?: string; sessionId?: string; uuid?: string },
): SDKUserMessage {
  const messageContent = typeof content === 'string'
    ? [{ type: 'text' as const, text: content }]
    : content;

  return {
    type: 'user',
    session_id: opts?.sessionId || '',
    message: {
      role: 'user',
      content: messageContent as any,
    },
    parent_tool_use_id: opts?.parentToolUseId || null,
    // The CLI echoes this on the assistant frame that answers it
    // (user_message_uuid / user_message_uuids): how a steering message is
    // acknowledged as read. No `priority`: its semantics are undocumented, and
    // a queued message already folds into the running turn at its next
    // boundary without one.
    ...(opts?.uuid ? { uuid: opts.uuid as SDKUserMessage['uuid'] } : {}),
  };
}

// The one instruction given on a resumed "closing turn" — see startSession's
// isClosingTurn handling. It is the ENTIRE prompt of that resumed turn: the
// original task prompt (output requirement, handoff obligations, workflow
// sections) is already in the resumed session's history, so the closing turn
// must not rebuild and re-send it. Deliberately does not restate those
// obligations either — it points back at them instead of keeping a second
// copy that could drift out of sync.
const CLOSING_TURN_INSTRUCTION =
  'Your last session ended without calling `complete_task`. You have one ' +
  'short closing turn to fix that: call `complete_task` now with a factual summary of ' +
  'what you actually delivered (including the PR or artifact link, if any), ' +
  'plus every structured field the original task prompt earlier in this ' +
  'conversation requires — the `plan` array if this is a planning task, your ' +
  '`handoff` object if one is requested, and any other field named by its ' +
  'Output Requirement section. Do no other work — no new investigation, no ' +
  'additional edits.';

// How many end-of-session pushes (session-end-classification.ts) one worker
// may receive across any resumed turns before the runner parks it instead of
// pushing or failing again. Replaces PR #3143's one-shot
// `noDeliverableNudged` boolean with a counted bound — safe to check even
// from within an already-resumed push turn (isClosingTurn=true), since the
// counter itself is the recursion guard, not the flag.
const SESSION_END_MAX_PUSHES = 2;

/**
 * SDK maxTurns for a closing turn. The SDK counts model round trips, and
 * calling `complete_task` is itself a tool_use: the call is one turn and the
 * model's reply after the tool result is a second. A cap of 1 therefore ends
 * with error_max_turns (stopReason tool_use) on the very path the closing turn
 * exists to allow. 2 fits exactly that call plus its reply; the third is slack
 * for a single preliminary round trip — loading a deferred MCP tool schema
 * before the tool is callable — so a well-behaved agent is never cut off
 * mid-completion. It stays a small FIXED cost regardless of the task's own
 * configured cap, which is what keeps a closing turn bounded.
 */
const CLOSING_TURN_MAX_TURNS = 3;

/**
 * Wraps a closing turn's backend event stream so that its failure can never
 * become the task's failure. The main session already ended; the closing turn
 * is a bonus attempt at an authored summary, and when it doesn't land the
 * runner must fall back exactly as it would have without one. So an `error`
 * event (the SDK reporting error_max_turns or any other error result) or a
 * thrown backend error just ENDS the stream here, reported via `onFailure`,
 * instead of throwing into startSession's catch-all failure path.
 *
 * Aborts and server refusals still propagate: those are decisions made about
 * this worker (user cancel, loop detection, first-writer refusal), not the
 * closing turn failing, and they have their own handling in that catch.
 */
async function* guardClosingTurnStream<T extends { type: string; error?: string }>(
  stream: AsyncIterable<T>,
  signal: AbortSignal,
  onFailure: (error: string) => void,
): AsyncGenerator<T> {
  try {
    for await (const event of stream) {
      if (event.type === 'error') {
        onFailure(event.error ?? 'error result');
        return;
      }
      yield event;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (signal.aborted || isServerRefusal(err) || /aborted/i.test(msg)) throw err;
    onFailure(msg);
  }
}

/**
 * Bounded tail of the session's own assistant text, newest last — the
 * fallback completion summary when the agent never called complete_task.
 *
 * Replaces a bare `worker.lastAssistantMessage`: the single last thing an
 * agent says is frequently a conversational aside ("waiting for CI") rather
 * than an outcome, and a short tail gives a downstream reader (or the closing
 * turn's own instruction, since this runs after it too) more of the ending to
 * judge from. Bounded by both message count and character budget so a chatty
 * session can't balloon the completion payload.
 */
function buildFallbackSummaryTail(worker: LocalWorker): string | undefined {
  const texts: string[] = [];
  for (const m of worker.messages) {
    if (m.type === 'text' && m.content.trim()) texts.push(m.content.trim());
  }
  if (texts.length === 0) return worker.lastAssistantMessage;

  const TAIL_COUNT = 5;
  const MAX_CHARS = 4000;
  let tail = texts.slice(-TAIL_COUNT);
  let joined = tail.join('\n\n---\n\n');
  while (joined.length > MAX_CHARS && tail.length > 1) {
    tail = tail.slice(1);
    joined = tail.join('\n\n---\n\n');
  }
  if (joined.length > MAX_CHARS) {
    joined = joined.slice(joined.length - MAX_CHARS);
  }
  return joined;
}

// Worker session state
interface WorkerSession {
  inputStream: MessageStream;
  abortController: AbortController;
  cwd: string;
  repoPath: string;  // Original repo path (different from cwd when using worktrees)
  queryInstance?: ReturnType<typeof query>;  // Stored for rewindFiles() access
  generation: number;  // Session generation counter — used to detect stale post-loop cleanup
  backend?: ClaudeBackend;  // Stored for queryInstance access after runStreamed() starts
  sessionId: string;  // Per-invocation CLI session ID (decoupled from worker.id so bwrap retries get a fresh ID)
  reapedAt?: number;  // Set by the post-completion watchdog (reapSession) — the abort is cleanup, not an outcome
}

// Check if Claude Code credentials exist (OAuth or API key)
// We don't validate - just check if credentials exist
/**
 * Pick the server-managed credentials (delivered inline on the claim response)
 * that the worker should use.
 *
 * Regression guard for the prod outage where Claude-backend tasks failed with
 * `401 Invalid authentication credentials`: these credentials MUST be captured
 * whenever the claim response carries them, independent of whether the runner
 * has any local credentials. A stale/invalid local credential (an expired
 * `~/.claude.json` oauthAccount, a leftover `.credentials.json`, etc.) makes
 * the legacy local-credential check (since replaced by host-seat.ts
 * `detectModelAuthSource`) return true even when those creds no longer work, so
 * gating capture on `!hasCredentials` silently dropped the valid server token.
 *
 * Final precedence (explicitly-set env var wins) is enforced downstream at
 * injection time via the `!cleanEnv.X` guards; this only decides what to carry.
 */
export function selectServerCredentials(claimed: {
  serverApiKey?: string;
}): { serverApiKey?: string } {
  return {
    serverApiKey: claimed.serverApiKey || undefined,
  };
}

// An MCP connector resolved server-side at claim time (credentials already
// decrypted). `transport` selects the SDK entry shape; `http` carries url/headers,
// `stdio` carries command/args/env. Mirrors the claim route's ResolvedMcpConnector.
// When `assertionMode` is true, the runner performs mint + exchange before connecting.
export interface ResolvedMcpConnector {
  id?: string;
  name: string;
  transport?: 'http' | 'stdio';
  url?: string;
  command?: string;
  args?: string[];
  headers?: Record<string, string>;
  env?: Record<string, string>;
  // assertion-mode fields (assertionMode=true → runner performs mint+exchange before connecting)
  assertionMode?: true;
  mintApiUrl?: string;
  audience?: string;
  tokenEndpoint?: string;
  // Gateway mode: no url/headers; mounted at <buildd origin><gatewayPath>?worker=<id>
  // with the agent's own buildd token (mcp-json.ts gatewayConnectorUrl).
  gateway?: true;
  gatewayPath?: string;
  // Mounted for every role, not opted into: dropped (not fatal) when pre-flight fails.
  optional?: true;
}

/**
 * The worker's buildd MCP URL. The server picks the tool surface (group tools,
 * since this runner advertises CAPABILITY_MCP_GROUP_TOOLS); the URL only names
 * the workspace and the worker.
 */
export function buildWorkerMcpUrl(server: string, workspaceId: string, workerId: string): string {
  const url = new URL(`${server}/api/mcp`);
  url.searchParams.set('workspace', workspaceId);
  url.searchParams.set('worker', workerId);
  return url.toString();
}

type SdkMcpServerEntry =
  | { type: 'http'; url: string; headers?: Record<string, string> }
  | { type: 'stdio'; command: string; args?: string[]; env?: Record<string, string> };

/**
 * Map claim-time connector entries to the SDK `mcpServers` record shape, keyed by
 * connector name. Handles both transports; entries missing their required fields
 * for the declared transport are skipped (never merged half-formed). Pure — unit
 * tested in apps/runner/__tests__/unit/mcp-connectors.test.ts.
 */
export function buildMcpServerEntries(
  connectors: ResolvedMcpConnector[] | undefined,
  /**
   * How gateway connectors are mounted: the runner's buildd origin, the
   * agent's own buildd token and the worker id. Without it they are skipped.
   */
  gateway?: { origin: string; token: string; workerId: string },
): Record<string, SdkMcpServerEntry> {
  const out: Record<string, SdkMcpServerEntry> = {};
  if (!connectors) return out;
  for (const g of gatewayConnectorsOnly(connectors)) {
    const url = gateway?.token ? gatewayConnectorUrl(gateway.origin, g.gatewayPath, gateway.workerId) : null;
    if (url) out[g.name] = { type: 'http', url, headers: { Authorization: `Bearer ${gateway!.token}` } };
  }
  for (const c of connectors) {
    if (!c?.name || c.gateway) continue;
    // Assertion-mode connectors require async mint+exchange — skip here; handled separately.
    if (c.assertionMode) continue;
    // Default to http for back-compat with older claim payloads that omit transport.
    const transport = c.transport ?? 'http';
    if (transport === 'stdio') {
      if (!c.command) continue;
      out[c.name] = {
        type: 'stdio',
        command: c.command,
        ...(c.args && c.args.length > 0 ? { args: c.args } : {}),
        ...(c.env && Object.keys(c.env).length > 0 ? { env: c.env } : {}),
      };
    } else {
      if (!c.url) continue;
      out[c.name] = {
        type: 'http',
        url: c.url,
        ...(c.headers && Object.keys(c.headers).length > 0 ? { headers: c.headers } : {}),
      };
    }
  }
  return out;
}

// Re-export for backward compat + direct use in this module.
export { exchangeAssertionConnector } from './assertion-exchange.js';
import { exchangeAssertionConnector } from './assertion-exchange.js';
import { PAUSED_ERROR, PAUSED_ERROR_PREFIX, PAUSED_FOR_UPDATE_ERROR, PAUSE_UNAVAILABLE_CODEX_MESSAGE, PAUSE_UNAVAILABLE_MESSAGE, decidePause, holdsRunnerSlot, isParkedAbortError, pausedWaitingFor, type PauseMode } from './pause.js';
import { resolveEffectiveThinking } from '@buildd/core/model-thinking';
import { createStuckState, detectRepetition, evaluateStuck, resultSignature, stuckMode, lastLine, type StuckCall } from './stuck-detection.js';

// Cache key for the per-team server-managed credential cache. Prefer the
// workspace's teamId (team-wide secrets cover all workspaces) and fall back to
// the workspaceId so a task without team info still gets a stable, scoped key.
export function teamKeyOf(task: Pick<BuilddTask, 'workspaceId' | 'workspace'> | null | undefined): string {
  return task?.workspace?.teamId || task?.workspaceId || 'default';
}

/**
 * Fields of the terminal PATCH that are pure MEASUREMENT — they describe how
 * the session ran, never what it decided. The server accepts these on an
 * already-terminal worker (`metricsOnly: true`), which is the only way they
 * survive when the agent completed the task itself through the buildd MCP:
 * the server terminalises the row on `complete_task`, so the runner's own
 * completion PATCH arrives late and is refused with 409 {abort:true} —
 * taking resultMeta (tool histogram, model attribution), the
 * token counts, the reported cost and the git stats down with it.
 *
 * Deliberately absent: `status`, `error`, `summary`, `milestones`,
 * `verificationEvidence`, `structuredOutput`, `reactivate`. Each of those is a
 * state change the server owns once the worker is terminal, and re-sending
 * them is how a finished worker gets resurrected.
 *
 * `actualModel` is here as an INPUT, not a stored column: `workers` has no
 * actual_model field (it lives on task_outcomes), but the server needs the
 * session's model to price seat/OAuth token totals, where costUsd is reported
 * as 0 and the tokens are the only signal. Drop it and cost attribution for
 * that cohort silently stays at zero.
 */
export const METRICS_ONLY_FIELDS = [
  'resultMeta',
  'inputTokens',
  'outputTokens',
  'costUsd',
  'costBasis',
  'actualModel',
  'lastCommitSha',
  'commitCount',
  'filesChanged',
  'linesAdded',
  'linesRemoved',
  'subagentSpans',
  'subagentSpansObserved',
  'backgroundAgentMs',
] as const;

/**
 * Narrow a terminal PATCH payload down to its measurement half.
 *
 * Zero-valued numbers are dropped: every completion payload carries
 * `subagentSpansObserved: 0` and friends, and a metrics-only PATCH exists to
 * ADD knowledge — writing zeros over whatever the server already computed
 * would make the fix a second data-loss path.
 */
export function metricsOnlyPayload(
  full: Record<string, unknown>,
): Parameters<BuilddClient['updateWorker']>[1] {
  const out: Record<string, unknown> = { metricsOnly: true };
  for (const key of METRICS_ONLY_FIELDS) {
    const value = full[key];
    if (value === undefined || value === null) continue;
    if (typeof value === 'number' && !(value > 0)) continue;
    if (Array.isArray(value) && value.length === 0) continue;
    out[key] = value;
  }
  // Cast, not `any`: METRICS_ONLY_FIELDS is a hand-maintained subset of the
  // update type's own keys, so the narrowing lives here — at the one place that
  // owns the field list — instead of at every call site.
  return out as Parameters<BuilddClient['updateWorker']>[1];
}

/**
 * Pick the diagnostic detail worth persisting from a claim response.
 *
 * Module-local on purpose. It belongs with ClaimLogEntry in session-logger, but
 * 16 test files replace that module wholesale with `mock.module`, and a new
 * runtime export there is `undefined` at every one of those call sites rather
 * than falling back to the real module. A 12-line picker is not worth widening
 * 16 mock surfaces.
 *
 * Omits each key the server did not send: an absent `deferrals` and an all-zero
 * one are different claims about the world, and claims.log is read by grep — a
 * spurious `"deferrals":{}` on every idle poll hides the entries that matter.
 */
function claimDiagnosticDetail(
  diagnostics: ClaimDiagnostics | null | undefined,
): Pick<ClaimLogEntry, 'deferrals' | 'pendingTasks' | 'matchedTasks' | 'walls' | 'until'> {
  if (!diagnostics) return {};
  const walls = diagnostics.budgetBlock?.walls;
  return {
    ...(walls && walls.length > 0
      ? { walls: walls.map(w => ({ kind: w.kind, backend: w.backend, resetsAt: w.resetsAt ?? null })) }
      : {}),
    ...(diagnostics.taskExclusion?.until ? { until: diagnostics.taskExclusion.until } : {}),
    ...(diagnostics.deferrals && Object.keys(diagnostics.deferrals).length > 0
      ? { deferrals: diagnostics.deferrals }
      : {}),
    ...(typeof diagnostics.pendingTasks === 'number' ? { pendingTasks: diagnostics.pendingTasks } : {}),
    ...(typeof diagnostics.matchedTasks === 'number' ? { matchedTasks: diagnostics.matchedTasks } : {}),
  };
}

/** The install running behind a cloud session, its gate's numbers, and a structural failure once known. */
interface DepsEntry {
  job: DepsJob;
  stats: DepsGateStats;
  block?: string;
}
/** Keyed by the worker object: never persisted, gone with the worker. */
const depsJobs = new WeakMap<LocalWorker, DepsEntry>();

export class WorkerManager {
  private config: LocalUIConfig;
  private workers = new Map<string, LocalWorker>();
  private sessions = new Map<string, WorkerSession>();
  private buildd: BuilddClient;
  private resolver: WorkspaceResolver;
  private eventHandlers: EventHandler[] = [];
  private commandHandlers: CommandHandler[] = [];
  private staleCheckInterval?: Timer;
  private syncInterval?: Timer;
  private pusherManager: PusherManager;
  private hasCredentials: boolean = false;
  private modelAuth: ModelAuthReport = { source: 'none' };
  private codexAuth: CodexAuthSource = 'none';
  /**
   * Plan logins whose last run on this runner failed to authenticate, per
   * backend (the header's "login expired", R-39). Cleared by the next run on
   * that login that ends well, or, for this machine's own login, when its
   * credential store changes (a fresh `claude login` / `codex login`).
   */
  private loginFailures: LoginFailures = {};
  private acceptRemoteTasks: boolean = true;
  private cleanupInterval?: Timer;
  private terminalWorktreeSweepTimer?: Timer;
  /** Repo paths with a setupWorktree in flight (the new tree is not yet owned by any worker record). */
  private worktreeSetupsInFlight = new Map<string, number>();
  /** Terminal records whose worktree the sweep kept (archive failed); not retried until restart. */
  private terminalWorktreesKept = new Set<string>();
  private terminalWorktreeSweepRunning = false;
  private heartbeatInterval?: Timer;
  private livenessInterval?: Timer;
  /** Every beat's outcome, read by the heartbeat watchdog (heartbeat-watchdog.ts). */
  private heartbeatTracker = new HeartbeatTracker();
  /** Content of the last heartbeat sent, and when the fallback ping next falls due (liveness tick). */
  private lastBeatFingerprint?: string;
  private nextFallbackBeatAt = 0;
  private evictionInterval?: Timer;
  private diskPersistInterval?: Timer;
  // One-shot timer that wakes the runner to poll the moment an exhausted OAuth
  // budget resets, instead of waiting up to a full hour for the fallback poll.
  private budgetResumeTimer?: Timer;
  /** Target instant of `budgetResumeTimer`, so a later wake cannot displace an earlier one. */
  private budgetResumeAtMs?: number;
  /** Consecutive claim replies whose budgetResetsAt was already past (N2 backoff). */
  private pastResetStreak = 0;
  /** Claims in flight and workers received but not yet started, reported on every heartbeat (claim-handoff.ts). */
  private claimHandoff = new ClaimHandoffTracker();
  private viewerToken?: string;
  private dirtyWorkers = new Set<string>();
  private dirtyForDisk = new Set<string>();
  // Circuit breaker: pause claims when quota exhausted or repeated rapid failures
  private consecutiveQuickFailures = 0;
  private claimsPaused = false;
  // A stop or restart is pausing the agents (pauseAllForShutdown): nothing new starts.
  private shuttingDown = false;
  private claimsPausedUntil = 0;
  // Per-auth-context breaker — scoped errors (quota, auth, billing) pause only
  // the affected account or tenant so other contexts keep claiming.
  private contextBreaker = new ContextBreaker();
  /** Providers this runner's login is at its limit on (provider-limit.ts): new work waits, running work finishes. */
  private providerLimits = new ProviderLimitHolds();
  // The team falls back when this login is walled (claim answer `wallFallback`): a held provider it covers still claims.
  private wallCover = new WallFallbackCover();
  private startableProviders(): LimitProvider[] {
    return this.codexAuth === 'none' ? ['claude'] : ['claude', 'codex'];
  }
  // Distinct role-env gaps this runner has started workers with — one warning
  // per gap, and listed in getInternalState (/api/debug/internals).
  private roleEnvGapLog = new RoleEnvGapLog();
  /** Idle-poll counter + last-poll time (claims.log `claim_idle`, debug internals). */
  private claimPolls = new IdlePollTracker();
  /** What the server said about the last claims, for `buildd top` (claim-outcomes.ts). */
  private claimOutcomes = new ClaimOutcomeStore();
  // workerId → auth context the worker was started under, for breaker routing on error.
  private workerAuthContexts = new Map<string, string>();
  // workerId → team cache key, so an auth failure can invalidate the right
  // cached server credential.
  private workerTeamKeys = new Map<string, string>();
  // In-memory per-team server-managed credential cache (NEVER persisted). Lets
  // a runner with zero local creds run off server-injected creds between claims.
  private credCache = new CredentialCache();
  // Auth-failure burn-loop guard: consecutive auth failures drive exponential
  // backoff on claims so a runner with no valid cred doesn't claim-then-fail forever.
  private consecutiveAuthFailures = 0;
  private environment?: WorkerEnvironment;
  private envScanInterval?: Timer;
  private browserScanInterval?: Timer;
  private hookFactory: HookFactory;
  private recoveryManager: RecoveryManager;
  private workerSync: WorkerSync;
  /** Served message ids injected into a session, awaiting the session's own read. */
  private instructionAcks = new InstructionAckTracker();
  // Full knowledge-ingest jobs (KM v2 A2) — claimed only when this runner is idle.
  private knowledgeIngestPoller: KnowledgeIngestPoller;
  // Quality Scout command probes (runner-host design §6) — idle ticks only, never a worker slot.
  private scoutHostPoller: ScoutHostPoller;
  private modelProbePoller: ModelProbePoller;
  /** Serves the team's embeddings and chat from this machine's local model server when the team pins this runner (relay-poller.ts). No worker slot. */
  private relayPoller: RelayPoller;
  /** Probes a held provider wall on an interval, on `buildd budget reset` and on a server request (budget-wall-probe.ts). */
  private budgetWallProber: BudgetWallProber;
  // Adaptive idle timeout: track recent worker durations to calibrate stale threshold
  private recentCycleTimes: number[] = [];  // Duration in ms of last N completed workers
  private adaptiveStaleTimeout: number = 300_000;  // Start at 5 min, adapt from cycle data
  // Graduated recovery: track which stale workers have been probed (avoid repeated probes)
  private probedWorkers = new Set<string>();
  private sessionGeneration = 0;
  // Pending permission request resolvers — keyed by worker ID.
  // When a PermissionRequest hook fires, we store a resolver here.
  // The UI calls resolvePermission() to complete the promise with allow/deny.
  private pendingPermissionRequests = new Map<string, {
    resolve: (result: any) => void;
    toolInput: Record<string, unknown>;
    suggestions: unknown[];
  }>();
  // Per-worker secret redactors — built from BUILDD_API_KEY + MCP credential values
  // at session start and used to scrub secrets from milestones, currentAction, error
  // traces, and the history archive before any of those reach the server or disk.
  // Call it for free text; use `.body()` for anything already parsed, so field
  // names (not string escaping) decide what the generic patterns may rewrite.
  private secretRedactors = new Map<string, SecretRedactor>();
  // Per-worker BYO evidence writers (command_output / test_report). Built next
  // to the redactor in startSession and dropped with it. Best-effort only.
  private evidenceWriters = new Map<string, EvidenceWriter>();

  constructor(config: LocalUIConfig, resolver?: WorkspaceResolver) {
    this.config = config;
    this.buildd = new BuilddClient(config);
    this.resolver = resolver || createWorkspaceResolver(config.projectRoots);
    this.acceptRemoteTasks = config.acceptRemoteTasks !== false;
    this.pusherManager = new PusherManager(config, this.buildd, {
      getWorkers: () => this.workers,
      emit: (event) => this.emit(event),
      emitCommand: (workerId, command) => this.emitCommand(workerId, command),
      abort: (workerId, cancelQueued) => this.abort(workerId, undefined, cancelQueued),
      pause: (workerId) => this.pauseWorker(workerId),
      sendMessage: (workerId, text) => this.sendMessage(workerId, text),
      syncWorker: (workerId) => this.workerSync.requestSync(workerId),
      rollback: (workerId, uuid) => this.rollback(workerId, uuid),
      recover: (workerId, mode) => this.recover(workerId, mode),
      sendHeartbeat: () => this.sendHeartbeat(),
      relayNudge: (data) => this.relayPoller?.nudge(data),
      claimPendingTasks: () => this.claimPendingTasks(),
      claimAndStart: (task, opts) => this.claimAndStart(task, opts),
      getProbedWorkers: () => this.probedWorkers,
    });
    this.hookFactory = new HookFactory({
      config: { inputAsRetry: config.inputAsRetry, permissionPrompts: permissionPromptMode() },
      buildd: this.buildd,
      addMilestone: (worker, milestone) => this.addMilestone(worker, milestone),
      emit: (event) => this.emit(event),
      pendingPermissionRequests: this.pendingPermissionRequests,
      onPathCollision: (worker, collision) => this.handlePathCollision(worker, collision),
      parkQuestion: (worker, toolInput, toolUseId, gateReply) => this.parkQuestion(worker, toolInput, toolUseId, gateReply),
    });
    this.recoveryManager = new RecoveryManager({
      workers: this.workers,
      sessions: this.sessions,
      buildd: this.buildd,
      resolver: this.resolver,
      pendingPermissionRequests: this.pendingPermissionRequests,
      emit: (event) => this.emit(event),
      addMilestone: (worker, milestone) => this.addMilestone(worker, milestone),
      unsubscribeFromWorker: (workerId) => this.pusherManager.unsubscribeFromWorker(workerId),
      // Every resume, retry and recovery restart goes through here. A worker
      // restored from disk (runner restart, park → reattach) lost its role and
      // skill payload; get it back before the session continues.
      startSession: async (worker, cwd, task, resumeSessionId?) => {
        await this.ensurePromptBundles(worker);
        return this.startSession(worker, cwd, task, resumeSessionId);
      },
    });
    this.workerSync = new WorkerSync({
      config,
      buildd: this.buildd,
      workers: this.workers,
      sessions: this.sessions,
      dirtyWorkers: this.dirtyWorkers,
      dirtyForDisk: this.dirtyForDisk,
      emit: (event) => this.emit(event),
      abort: (workerId, reason) => this.abort(workerId, reason),
      sendMessage: (workerId, message, ids) => this.sendMessage(workerId, message, ids),
      onPauseRequested: (worker) => { void this.pauseWorker(worker.id); },
      getAdaptiveStaleTimeout: () => this.adaptiveStaleTimeout,
      setAdaptiveStaleTimeout: (ms) => { this.adaptiveStaleTimeout = ms; },
      recentCycleTimes: this.recentCycleTimes,
      probedWorkers: this.probedWorkers,
      addMilestone: (worker, milestone) => this.addMilestone(worker, milestone),
      buildUserMessage: (content, opts) => buildUserMessage(content, opts),
      unsubscribeFromWorker: (workerId) => this.pusherManager.unsubscribeFromWorker(workerId),
      onPathCollision: (worker, collision) => this.handlePathCollision(worker, collision),
    });

    // Check for stale workers every 30s
    this.staleCheckInterval = setInterval(() => this.workerSync.checkStale(), 30_000);

    // Sync dirty worker state to server every 10s (immediate sync for critical changes via markDirty)
    this.syncInterval = setInterval(() => this.workerSync.syncToServer(), 10_000);

    // Run cleanup every 30 minutes (includes session logs). Not in single-task
    // mode: the sweeps it runs act on worktrees this process does not own.
    if (!config.singleTask) {
      this.cleanupInterval = setInterval(() => { this.runCleanup(); cleanupOldLogs(); }, 30 * 60 * 1000);
    }

    // Evict completed workers from memory every 5 minutes to prevent unbounded growth
    this.evictionInterval = setInterval(() => this.workerSync.evictCompletedWorkers(), 5 * 60 * 1000);

    // Persist dirty worker state to disk every 5s
    this.diskPersistInterval = setInterval(() => this.workerSync.persistDirtyWorkers(), 5_000);

    // Single-task mode owns exactly one worker: other workers on disk (and
    // their worktrees) belong to whichever runner created them.
    if (!config.singleTask) {
      // Restore workers from disk on startup
      this.workerSync.restoreWorkersFromDisk();

      // Already-terminal records stay on disk, unloaded, so eviction never
      // reclaims their worktrees. Deferred so boot doesn't wait on git.
      this.terminalWorktreeSweepTimer = setTimeout(() => { void this.sweepTerminalWorktreesOnDisk(); }, 5_000);
      this.terminalWorktreeSweepTimer.unref?.();
    }

    // Scan environment on startup (sync — runs once, fast enough for init)
    // The updater's health probe child skips it (updater.ts HEALTH_PROBE_ENV).
    const healthProbe = process.env.BUILDD_HEALTH_PROBE === '1';
    try {
      if (!healthProbe) {
        this.environment = scanEnvironment();
        const mcpCount = this.environment.mcpServers?.length || this.environment.mcp.length;
        console.log(`Environment scan: ${this.environment.tools.length} tools, ${this.environment.envKeys.length} env keys, ${mcpCount} MCP servers`);
      }
    } catch (err) {
      console.warn('Environment scan failed:', err);
    }

    // Probe bwrap availability at boot so the result is cached before any task
    // starts. Without this, the probe runs lazily inside the first task execution
    // and a false-positive (e.g. setuid bwrap passing the probe) can only be
    // detected after the agent loop is already deep in work.
    // The startup banner prints the result, one line per backend (index.ts).
    if (!healthProbe) getIsolationRecord();
    // Re-scan every 30 minutes
    this.envScanInterval = setInterval(() => {
      try {
        this.environment = scanEnvironment();
      } catch { /* non-fatal */ }
    }, 30 * 60_000);
    // Browser-only re-scan, cheaper and more frequent: a Chromium installed
    // after startup (or one that disappears) reaches the next heartbeat's
    // envKeys without a restart. Probe results are cached (see browser-capability.ts).
    // Async: launch probes never block heartbeats or claim polling.
    this.browserScanInterval = setInterval(() => {
      rescanBrowserCapability(() => this.environment)
        .then(env => { this.environment = env; })
        .catch(() => { /* non-fatal */ });
    }, BROWSER_RESCAN_INTERVAL_MS);
    this.browserScanInterval.unref?.();

    // Runner-executed full knowledge-ingest jobs (KM v2 spec §3.3, A2).
    // Opt-out via KNOWLEDGE_INGEST_JOBS=0; polls only on idle heartbeat ticks.
    this.knowledgeIngestPoller = createKnowledgeIngestPoller({
      builddServer: config.builddServer,
      apiKey: config.apiKey,
      // Async, TTL-cached (workspace.ts REPO_SCAN_TTL_MS): an idle poll no longer rescans every repo.
      scanRepos: () => this.resolver.scanGitRepos(),
    });

    // Quality Scout runner host. Hosts command probes only when it can wrap
    // them in bwrap (or BUILDD_SCOUT_UNSANDBOXED=1); BUILDD_SCOUT_HOST=0 opts out.
    this.scoutHostPoller = createScoutHostPoller({
      builddServer: config.builddServer,
      apiKey: config.apiKey,
      // The heartbeat's Scout advert is sync and runs every beat: serve the last
      // scan (refreshed in the background past its TTL), never a fresh one.
      scanRepos: () => this.resolver.cachedGitRepos?.() ?? [],
      bwrapSupported: isMountIsolationBwrapSupported,
      // Busy = any worker that holds a slot, including one waiting for input.
      isBusy: () => Array.from(this.workers.values()).some(
        w => w.status === 'working' || w.status === 'stale' || w.status === 'waiting',
      ),
    });

    // Model certification probe (packages/core/model-certification.ts): only
    // runs for accounts the server trusts to certify; BUILDD_MODEL_PROBE=0 opts out.
    this.modelProbePoller = new ModelProbePoller({
      api: createModelProbeHttpApi({ serverUrl: config.builddServer, apiKey: config.apiKey }),
      probe: sdkProbe,
      cliVersion: () => resolveClaudeCliVersion(),
      enabled: process.env.BUILDD_MODEL_PROBE !== '0',
    });

    // Local model relay (docs/specs/local-runner-provider.md §6): advertise what
    // the loopback model server serves and, when the team pins this runner,
    // claim its embed and chat jobs. BUILDD_LOCAL_MODEL_RELAY=0 opts out; a
    // one-task or serverless runner never hosts.
    this.relayPoller = createRelayPoller({
      builddServer: config.builddServer,
      apiKey: config.apiKey,
      held: () => claimsHeldByPerson(),
      enabled: !config.serverless && !config.singleTask,
      onAdvertChanged: () => { void this.sendHeartbeat(); },
    });

    this.budgetWallProber = new BudgetWallProber({
      probe: () => sdkProbe(process.env.BUILDD_BUDGET_PROBE_MODEL || 'haiku'),
      report: (r) => this.buildd.reportBudgetWall({
        ...r,
        backend: 'claude',
        runner: this.config.localUiUrl,
        claudeLoginId: this.claimLoginIdentity(),
      }),
      // The wall is gone: claim the held work now rather than at the old reset.
      onCleared: () => { this.pastResetStreak = 0; this.claimPendingTasks().catch(() => {}); },
    });

    // Send heartbeat to register availability (immediate + periodic)
    // Heartbeat is now a lightweight ping (no workspace queries server-side)
    if (!config.serverless) {
      // Startup hits (one-time, before the aligned loop kicks in).
      this.sendHeartbeat();
      // Probes the local model server; a change in what it serves sends its own beat.
      this.relayPoller.start();
      void this.advertiseAfterFirstScan();
      this.reconcileLocalWorkers().catch(err => {
        console.warn('[Reconcile] Startup reconciliation failed:', err instanceof Error ? err.message : err);
      });

      // Single aligned tick — heartbeat, reconcile, and claim-fallback all
      // fire together so the DB sees one burst per cycle and a long quiet
      // stretch in between (lets Neon suspend). Pusher delivers tasks in
      // realtime; the claim poll here only matters if Pusher silently fails.
      this.heartbeatInterval = setInterval(() => {
        this.sendHeartbeat();
        this.reconcileLocalWorkers().catch(err => {
          console.warn('[Reconcile] Periodic reconciliation failed:', err instanceof Error ? err.message : err);
        });
        const active = Array.from(this.workers.values()).filter(
          w => w.status === 'working' || w.status === 'stale'
        ).length;
        if (active < this.config.maxConcurrent) {
          this.claimPendingTasks().catch(() => {});
        }
        this.pollIdleJobs(active);
      }, RUNNER_HEARTBEAT_INTERVAL_MS);

      // Liveness tick: a local check every 60s that sends a beat only when one is due
      // (see sendHeartbeat's `onlyIfDue`). Presence on Pusher says the runner is up, so
      // an idle runner beats on change and on the slow fallback ping; a runner that is
      // not a presence member (older server, no Pusher) or holds workers (their leases
      // renew on the beat) keeps the 60s cadence.
      this.livenessInterval = setInterval(() => {
        this.heartbeatTracker.noteTick();
        this.sendHeartbeat({ onlyIfDue: true });
      }, LIVENESS_PING_INTERVAL_MS);
      this.heartbeatTracker.arm();
    }

    // Initialize Pusher if configured
    this.pusherManager.initialize();

    // Which model credential this machine's agents use (presence only, never
    // validated or read: the SDK handles auth). One detector feeds this line,
    // getAuthStatus() and the heartbeat label (host-seat.ts).
    // Skip the log in serverless mode — SDK handles its own auth.
    const modelAuth = this.refreshModelAuth();
    if (!config.serverless) {
      reportIgnoredLoginSetting();
      const line = `Model auth: ${describeModelAuthSource(modelAuth.source)}`;
      if (modelAuth.source === 'none') console.warn(line);
      else console.log(line);
      // Codex is optional, so `none` here is not a warning.
      console.log(`Codex auth: ${describeCodexAuthSource(this.codexAuth)}`);
    }
  }

  /** Watch these missions' channels for `buildd top` (mission-loop events; pusher-manager.ts). */
  watchMissions(missionIds: string[]) {
    this.pusherManager.watchMissions(missionIds);
  }

  // Set whether to accept remote task assignments
  setAcceptRemoteTasks(enabled: boolean) {
    this.acceptRemoteTasks = enabled;
    this.pusherManager.setAcceptRemoteTasks(enabled);
    console.log(`Accept remote tasks: ${enabled}`);
  }

  /** Re-run the model-auth detector and cache it (keychain probe is cached 60s). */
  private refreshModelAuth(): ModelAuthReport {
    this.modelAuth = detectModelAuthSource();
    this.codexAuth = detectCodexAuthSource();
    this.hasCredentials = this.modelAuth.source !== 'none';
    return this.modelAuth;
  }

  // Which model credential this runner uses (labels, never a value)
  getAuthStatus(): { modelAuthSource: ModelAuthReport['source']; codexAuthSource: CodexAuthSource } {
    return { modelAuthSource: this.modelAuth.source, codexAuthSource: this.codexAuth };
  }

  /**
   * The routes this machine's own credentials give each backend, and the ones
   * that do not work (run-route.ts machineRoutes). Labels only, never a value.
   */
  getRouteStatus(): { routes: RunRoute[]; problems: RouteProblem[] } {
    this.loginFailures = clearRedoneLogins(this.loginFailures, (b) => machineLoginStamp(b));
    let codexAuthJson: Record<string, unknown> | null = null;
    const codexAuthPath = localCodexAuthPath();
    if (codexAuthPath) {
      try { codexAuthJson = JSON.parse(readFileSync(codexAuthPath, 'utf-8')); } catch { codexAuthJson = null; }
    }
    return machineRoutes({
      env: process.env,
      llmProvider: this.config.llmProvider,
      machineLogin: detectMachineLogin(),
      trustedBaseUrl: process.env[TRUSTED_MODEL_BASE_URL_ENV],
      codexAuthJson,
      loginFailures: this.loginFailures,
    });
  }

  /** A plan run the model provider refused marks its login expired; one that ends well clears it. */
  private noteLoginOutcome(worker: LocalWorker): void {
    this.loginFailures = nextLoginFailures(this.loginFailures, worker, Date.now(), (b) => machineLoginStamp(b));
  }

  getViewerToken(): string | undefined {
    return this.viewerToken;
  }

  /** The latest claim outcome per task and of the broad claim, for `buildd top` (R-25). */
  getClaimOutcomes(): ClaimOutcomeSnapshot {
    return this.claimOutcomes.snapshot();
  }

  /** What this runner's claim body says about it, for the queue read (R-26): its runner id and advertised roles. */
  getClaimIdentity(): { runner: string | undefined; skills: string[] } {
    return { runner: this.config.localUiUrl, skills: advertisedRoleSlugs(this.environment) ?? [] };
  }

  /** Broad claims in flight right now (`buildd top`: "Looking for work…"). */
  private lookingForWork = 0;

  isLookingForWork(): boolean {
    return (this.lookingForWork || 0) > 0;
  }

  /** Keep a claim outcome and tell `top` (one `claim_outcome` frame; no taskId = the broad claim). */
  private noteClaimOutcome(taskId: string | null, outcome: ClaimOutcome): void {
    if (taskId) {
      if (outcome.reason === 'claimed') this.claimOutcomes.clearTask(taskId);
      else this.claimOutcomes.recordTask(taskId, outcome);
    } else {
      outcome = this.claimOutcomes.recordBroad(outcome);
    }
    this.emit({ type: 'claim_outcome', ...(taskId ? { taskId } : {}), outcome });
  }

  /** Expose internal state for the debug dashboard */
  getInternalState() {
    const cycleTimes = this.recentCycleTimes;
    const sorted = [...cycleTimes].sort((a, b) => a - b);
    const medianCycleMs = sorted.length > 0 ? sorted[Math.floor(sorted.length / 2)] : null;

    return {
      circuitBreaker: {
        paused: this.claimsPaused,
        pausedUntil: this.claimsPaused ? this.claimsPausedUntil : null,
        consecutiveQuickFailures: this.consecutiveQuickFailures,
      },
      // Per-auth-context pauses, keyed `account:<backend>` /
      // `tenant:<id>:<backend>` → expiry ms. Reported alongside the global flag
      // because the two are independent: the global breaker can read `paused:
      // false` while every claim for one context is walled, and a debug surface
      // that only shows the global flag answers "healthy" with false authority.
      // snapshot() prunes expired keys, so anything listed here is live.
      contextBreaker: this.contextBreaker.snapshot(),
      // Role env vars declared but unmet on workers this runner started. The
      // server now defers tasks whose gap it can see (claim role_env_unsatisfied),
      // so an entry here means a gap only the runner could see.
      roleEnvGaps: this.roleEnvGapLog.snapshot(),
      // Last claim poll + current idle streak: "idle" vs "stopped polling".
      claimPolls: this.claimPolls.snapshot(),
      adaptiveTimeout: {
        currentMs: this.adaptiveStaleTimeout,
        recentCycleTimes: cycleTimes,
        medianCycleMs,
      },
      pusher: this.pusherManager.getDebugState(),
      environment: this.environment || null,
      memory: {
        workersInMemory: this.workers.size,
        sessionsInMemory: this.sessions.size,
        dirtyWorkers: this.dirtyWorkers.size,
        dirtyForDisk: this.dirtyForDisk.size,
        probedWorkers: [...this.probedWorkers],
      },
      uptime: Math.floor(process.uptime() * 1000),
    };
  }

  // Subscribe to commands from server
  onCommand(handler: CommandHandler) {
    this.commandHandlers.push(handler);
    return () => {
      this.commandHandlers = this.commandHandlers.filter(h => h !== handler);
    };
  }

  private emitCommand(workerId: string, command: WorkerCommand) {
    for (const handler of this.commandHandlers) {
      handler(workerId, command);
    }
  }

  onEvent(handler: EventHandler) {
    this.eventHandlers.push(handler);
    return () => {
      this.eventHandlers = this.eventHandlers.filter(h => h !== handler);
    };
  }

  private emit(event: any) {
    // Auto-mark workers dirty for server sync and disk persistence when their state changes
    if (event.type === 'worker_update' && event.worker?.id) {
      this.dirtyWorkers.add(event.worker.id);
      this.dirtyForDisk.add(event.worker.id);
    }
    for (const handler of this.eventHandlers) {
      handler(event);
    }
  }

  /**
   * Environment as sent on a claim: the scan plus this process's isolation
   * record, which the claim route decides each task's isolation against
   * (Living Spec "Runner isolation", R-4). Runs the probes if they have not run.
   */
  private claimEnvironment(env: WorkerEnvironment | undefined): WorkerEnvironment | undefined {
    return env ? { ...env, isolation: getIsolationRecord() } : env;
  }

  /**
   * This machine's Claude login identity for a claim (host-seat.ts
   * claudeLoginIdentity), or null: none on a cloud run, which never uses a
   * machine login, and none when it cannot be told offline. Never throws.
   */
  private claimLoginIdentity(): string | null {
    if (cloudCostBasis(process.env)) return null;
    try { return claudeLoginIdentity({ env: process.env }); } catch { return null; }
  }

  /** Environment as sent on the heartbeat: the scan, post-update canary status and (`--once`) the fleet identity. */
  private heartbeatEnvironment(): WorkerEnvironment | undefined {
    const canary = getUpdateCanary();
    let env = !this.environment || !canary ? this.environment : { ...this.environment, updateCanary: canary.report() };
    // A single-task runner never polls for Scout runs, so it never advertises one.
    const scoutHost = env && !this.config.singleTask ? this.scoutHostPoller?.advert() : undefined;
    if (env && scoutHost) env = { ...env, scoutHost };
    // The display name (`buildd name`), read fresh each beat so a rename needs
    // no restart. A label only: localUiUrl stays the identity.
    env = withRunnerName(env, heartbeatRunnerName());
    // A person's hold (R-35): the server refuses broad claims and the dashboard shows it.
    if (!this.config.singleTask) env = withRunnerHold(env, currentRunnerHold());
    // How this runner's own logins share its slots (spec 34a48877 R-14).
    if (env && !this.config.singleTask) env = { ...env, loginMode: this.config.loginMode ?? DEFAULT_LOGIN_MODE };
    // The confinement per backend and mode (R-3); the probe has run by now.
    if (env && getBwrapProbeAt() !== null) env = { ...env, isolation: getIsolationRecord() };
    return withFleetIdentity(env, this.config.fleetIdentity);
  }

  /**
   * The startup heartbeat goes out before the first repo scan lands, so its
   * Scout advert lists no repos (or is absent), and the next aligned beat may
   * be minutes away. Beat again as soon as the scan lands, when there is a
   * Scout advert to send. Never throws.
   */
  async advertiseAfterFirstScan(): Promise<void> {
    try {
      if (this.config.singleTask || !this.resolver.whenScanned) return;
      await this.resolver.whenScanned();
      if (!this.scoutHostPoller?.advert()) return;
      await this.sendHeartbeat();
    } catch { /* the next aligned beat carries it */ }
  }

  /** `??=`: some harnesses build the manager with Object.create (no field initializers). */
  private handoff(): ClaimHandoffTracker {
    return (this.claimHandoff ??= new ClaimHandoffTracker());
  }

  /** The heartbeat tracker the watchdog reads (index.ts, heartbeat-watchdog.ts). */
  getHeartbeatTracker(): HeartbeatTracker {
    return this.heartbeatTracker;
  }

  /** Push a heartbeat right away (e.g. so a canary trip reaches the server before a restart). */
  async sendHeartbeatNow(): Promise<void> {
    await this.sendHeartbeat();
  }

  /** Broadcast assignments the server just refused (claim-refusal-backoff.ts). */
  private _refusalBackoff?: ClaimRefusalBackoff;
  private get refusalBackoff(): ClaimRefusalBackoff {
    return (this._refusalBackoff ??= new ClaimRefusalBackoff());
  }

  /** Slots raised, or the hold lifted: every refused assignment may read differently now. */
  resetRefusalBackoff(): void {
    this.refusalBackoff.reset();
  }

  /** Agents paused to free a slot (`buildd slots --pause`, `p` in top); they continue oldest first (R-45). */
  private _slotPauses?: SlotPauseQueue;
  get slotPauses(): SlotPauseQueue {
    // Lazy: some harnesses build the manager with Object.create (no field initializers).
    return (this._slotPauses ??= new SlotPauseQueue());
  }
  /** Slot-paused agents told to continue and not yet working again: they hold their slot meanwhile. */
  private _slotResuming?: Map<string, number>;
  private get slotResuming(): Map<string, number> {
    return (this._slotResuming ??= new Map());
  }

  /**
   * Set how many agents run at once (`buildd slots`, + / - in top; R-43, R-44).
   * The caller saves it in config.json. The next heartbeat reports it; a raise
   * claims for the new free slots straight away.
   */
  setSlots(slots: number, meta: { changedAt: number; origin: 'dashboard' | 'machine'; setBy: string | null } = { changedAt: Date.now(), origin: 'machine', setBy: null }): void {
    const raised = slots > this.config.maxConcurrent;
    this.config.maxConcurrent = slots;
    this.config.slotsChangedAt = meta.changedAt;
    this.config.slotsOrigin = meta.origin;
    this.config.slotsSetBy = meta.setBy;
    this.emit({ type: 'slots', maxConcurrent: slots });
    void this.sendHeartbeat();
    if (raised) {
      this.refusalBackoff.reset();
      this.claimPendingTasks().catch(() => {});
    }
  }

  /**
   * Take the slots a team owner or admin set on buildd.dev (the heartbeat reply
   * carries them, a Pusher nudge makes that beat happen now). Applied the way
   * `buildd slots` applies: a raise claims at once, a lower lets running agents
   * finish; saved to config.json so a restart keeps it. A local change made
   * after the dashboard one is not overwritten (R-20, R-21).
   */
  applyServerSlots(reply: unknown): boolean {
    const next = serverSlotsToApply(reply, { slots: this.config.maxConcurrent, changedAt: this.config.slotsChangedAt ?? null });
    if (!next) return false;
    const meta = { changedAt: next.setAt, origin: 'dashboard' as const, setBy: next.setBy };
    if (this.config.slotsConfigFile) {
      try {
        saveSlotsToConfig(this.config.slotsConfigFile, next.slots, meta);
      } catch (err) {
        // An unreadable config.json holds the API key: leave it alone and keep the number for this run only.
        console.warn('[slots] could not save the dashboard-set slots:', err instanceof Error ? err.message : err);
      }
    }
    console.log(`[slots] ${next.slots} slots, set on buildd.dev${next.setBy ? ` by ${next.setBy}` : ''}`);
    this.setSlots(next.slots, meta);
    return true;
  }

  /**
   * Take a Pause or Resume a team owner or admin set on buildd.dev (spec
   * 97b1bd0b R-18): delivered like slots, on the heartbeat reply with a nudge.
   * Paused is this runner's hold (runner-hold.ts): nothing new starts, running
   * agents finish, and the slots stay as they were, so Resume brings them
   * back. Saved in config.json with who and when. A `buildd hold` /
   * `buildd resume` made after the dashboard change is not overwritten.
   */
  applyServerHold(reply: unknown): boolean {
    const store = getRunnerHold();
    if (!store) return false;
    const next = serverPauseToApply(reply, { held: store.isHeld(), changedAt: store.changeMeta()?.changedAt ?? null });
    if (!next) return false;
    const meta = { changedAt: next.setAt, origin: 'dashboard' as const, setBy: next.setBy };
    // The store's listeners (index.ts) tell top and the server, and a resume claims at once.
    if (next.paused) store.hold(null, meta);
    else store.resume(meta);
    return true;
  }

  /**
   * How this runner's own logins share its slots (`buildd logins`, b in top;
   * spec 34a48877 R-14, R-19). The caller saves it in config.json. The next
   * heartbeat reports it and the next claim follows it; running agents keep
   * their login.
   */
  setLoginMode(mode: LoginMode): void {
    this.config.loginMode = mode;
    this.emit({ type: 'logins', loginMode: mode });
    void this.sendHeartbeat();
  }

  /** The claim's `loginUse`: this runner's mode, slots and working agents per backend (R-15). */
  private claimLoginUse(): RunnerLoginUse {
    return loginUseFor(this.config.loginMode ?? DEFAULT_LOGIN_MODE, this.config.maxConcurrent, Array.from(this.workers.values()));
  }

  /** Busy slots: working agents, plus slot-paused ones continuing right now. */
  private busySlotCount(): number {
    const now = Date.now();
    for (const [id, at] of this.slotResuming) {
      const w = this.workers.get(id);
      if (!w || w.status !== 'waiting' || now - at > 60_000) this.slotResuming.delete(id);
    }
    const working = Array.from(this.workers.values()).filter(w => w.status === 'working' || w.status === 'stale').length;
    return working + this.slotResuming.size;
  }

  /** Continue slot-paused agents on `free` slots, oldest pause first; returns how many. */
  private async continueSlotPaused(free: number): Promise<number> {
    if (free <= 0 || this.slotPauses.size === 0) return 0;
    const ids = slotResumes(this.slotPauses, id => {
      const w = this.workers.get(id);
      return !!w && w.status === 'waiting' && w.waitingFor?.type === 'pause';
    }, free);
    let n = 0;
    for (const id of ids) {
      this.slotPauses.remove(id);
      this.slotResuming.set(id, Date.now());
      console.log(`[Worker ${id}] A slot freed: continuing in its own session`);
      if (await this.sendMessage(id, 'Resume').catch(() => false)) n++;
      else this.slotResuming.delete(id);
    }
    return n;
  }

  // Send heartbeat to server announcing this runner instance is alive and ready
  /**
   * Full knowledge-ingest jobs poll whenever a worker slot is free, so an
   * always-busy runner still serves the repos it holds. A running ingest
   * counts as one slot against maxConcurrent (the poller also serialises to
   * one at a time). Scout runs and model probes are cheap to defer and keep
   * the strict idle gate (no active worker). Nothing starts while a person
   * holds this runner: "nothing new starts" (R-32); singleTask never polls.
   */
  private pollIdleJobs(active: number): void {
    if (this.config.singleTask || claimsHeldByPerson()) return;
    const ingestSlot = this.knowledgeIngestPoller.isRunning ? 1 : 0;
    if (active + ingestSlot < this.config.maxConcurrent) {
      this.knowledgeIngestPoller.poll().catch(() => {});
    }
    if (active !== 0) return;
    // Scout runs: one at a time, no worker slot, re-checks busy before checkout.
    this.scoutHostPoller.poll().catch(() => {});
    this.modelProbePoller.poll().catch(() => {});
  }

  /** What `buildd doctor` says about the local model server: the last advert and whether this runner is the relay host. */
  localModelsStatus(): { enabled: boolean; advert: import('@buildd/shared').LocalModelsAdvert | null; host: boolean } {
    return { enabled: this.relayPoller.isEnabled(), advert: this.relayPoller.advert(), host: this.relayPoller.isHost() };
  }

  /** `buildd budget reset`: probe the held wall now. Resolves the line to print. */
  async probeBudgetWall(trigger: BudgetProbeTrigger = 'cli'): Promise<string> {
    return describeBudgetProbeRun(await this.budgetWallProber.probeNow(trigger));
  }

  private async sendHeartbeat(opts: { onlyIfDue?: boolean } = {}) {
    let fingerprint: string | undefined;
    let beatToken: number | undefined;
    try {
      // A paused worker holds no slot (pause.ts), nor a question whose session
      // ended; one asked inside a live session still does.
      const activeCount = Array.from(this.workers.values()).filter(w => holdsRunnerSlot(w, this.sessions.has(w.id))).length;
      // Worker-scoped lease renewal. This runs on a TIMER, so it keeps asserting
      // liveness while a worker sits inside one long silent tool call — the case
      // where `updatedAt` freezes and the server could not tell a busy worker
      // from a dead one. Includes 'stale' because the runner still owns those and
      // is still probing them; dropping them would lapse a lease the runner has
      // not given up on. 'waiting' workers are owned too (their own
      // waiting_input timeouts are separate and unaffected).
      const activeWorkerIds = Array.from(this.workers.values())
        .filter(w => w.status === 'working' || w.status === 'stale' || w.status === 'waiting')
        .map(w => w.id);
      const probeAt = getBwrapProbeAt();
      // The legacy boolean, for servers that predate environment.isolation:
      // whether Claude is confined here, not whether bwrap is installed, so a
      // macOS runner on Seatbelt no longer reads as "user namespaces denied".
      const sandboxEnabled = probeAt !== null ? isConfined(getIsolationRecord().claude) : null;
      const environment = this.heartbeatEnvironment();
      const redactions = getRedactionCounts();
      const runnerCommit = getRunnerCommit();
      const updateSnapshot = getRunnerUpdateSnapshot();
      const modelAuth = { ...this.refreshModelAuth(), codexSource: this.codexAuth };
      const slots = this.config.singleTask ? undefined : this.config.maxConcurrent;
      const slotsChangedAt = this.config.singleTask ? undefined : this.config.slotsChangedAt;
      const holdChangedAt = this.config.singleTask ? undefined : getRunnerHold()?.changeMeta()?.changedAt;
      // What the local model server serves and the relay's last hour; null when there is none or it is opted out.
      const localModels = this.relayPoller.advert();
      // A change in the models or in the relay's counts is a change worth a beat; the probe time and the percentiles are not.
      const localModelsMark = localModels
        ? [localModels.server.kind, localModels.server.version, localModels.server.reachable, localModels.models, localModels.relayStats?.jobs, localModels.relayStats?.errors, localModels.relayStats?.lastErrorCode]
        : null;
      // What the server stores from a beat. The claim handoff is left out: the server leaves it out of its own fingerprint.
      fingerprint = JSON.stringify([activeCount, activeWorkerIds, environment, redactions, sandboxEnabled, probeAt, runnerCommit, RUNNER_VERSION, updateSnapshot, modelAuth, slots, slotsChangedAt, holdChangedAt, localModelsMark]);
      if (opts.onlyIfDue && !this.heartbeatDue(fingerprint, activeWorkerIds.length, Date.now())) return;
      this.lastBeatFingerprint = fingerprint;
      this.nextFallbackBeatAt = Date.now() + fallbackPingDelayMs();
      beatToken = this.heartbeatTracker.begin();
      const { viewerToken, pendingTaskCount, latestCommit, budgetProbeRequestedAt, desiredSlots, desiredPause, heartbeatId, relay } = (await this.buildd.sendHeartbeat(this.config.localUiUrl, activeCount, environment, redactions, sandboxEnabled, probeAt, activeWorkerIds, runnerCommit, RUNNER_VERSION, updateSnapshot, this.handoff().snapshot(), modelAuth, slots, slotsChangedAt, holdChangedAt, localModels)) ?? {};
      // Whether the team pins this runner as its relay host; starts or stops the relay poll.
      this.relayPoller.noteHeartbeat({ heartbeatId, relay });
      const recovered = this.heartbeatTracker.succeed(beatToken);
      beatToken = undefined;
      if (recovered) logHeartbeatInfo(recovered);
      // A slot change made on buildd.dev, newer than this runner's own (spec 34a48877 R-20).
      if (!this.config.singleTask) this.applyServerSlots(desiredSlots);
      if (!this.config.singleTask) this.applyServerHold(desiredPause);
      if (viewerToken) {
        this.viewerToken = viewerToken;
      }
      // A held wall is probed on an interval; a client's request probes at once.
      // Neither takes a slot, and neither runs while a person holds this runner.
      if (!this.config.singleTask && !claimsHeldByPerson()) {
        this.budgetWallProber.noteNudge(budgetProbeRequestedAt).catch(() => {});
        this.budgetWallProber.tick().catch(() => {});
      }
      // Emit version info for auto-update checks
      if (latestCommit) {
        this.emit({ type: 'version_info', latestCommit });
      }
      // If server reports pending tasks and we have capacity, claim immediately
      if (pendingTaskCount && pendingTaskCount > 0 && this.acceptRemoteTasks) {
        const active = Array.from(this.workers.values()).filter(
          w => w.status === 'working' || w.status === 'stale'
        ).length;
        if (active < this.config.maxConcurrent) {
          this.claimPendingTasks().catch(() => {});
        }
      }
    } catch (err) {
      // Non-fatal - heartbeat is best-effort. A beat that did not land is owed again on the next tick.
      // Logged (rate limited) and counted: a heartbeat that fails silently leaves a runner
      // up but invisible, and the watchdog restarts a runner whose beats stop landing.
      if (beatToken !== undefined) {
        const line = this.heartbeatTracker.fail(beatToken, err);
        if (line) logHeartbeatWarn(line);
      } else {
        // Failed before the request (building the payload) or after it landed (handling the reply).
        logHeartbeatWarn(`[heartbeat] beat handling failed: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (fingerprint !== undefined && this.lastBeatFingerprint === fingerprint) this.lastBeatFingerprint = undefined;
    }
  }

  /**
   * Whether the liveness tick owes a beat (spec runner-heartbeat, "Presence channel"):
   * the content changed, a worker's lease needs renewing, the slow fallback ping is
   * due, or this runner is not a presence member and so is still judged by a 60s beat.
   */
  private heartbeatDue(fingerprint: string, activeWorkers: number, now: number): boolean {
    const presence = getPresenceState();
    if (presence === 'none' || presence === 'failed') return true;
    return activeWorkers > 0 || fingerprint !== this.lastBeatFingerprint || now >= this.nextFallbackBeatAt;
  }

  // Periodically call the cleanup API to handle stale workers/tasks
  private async runCleanup() {
    try {
      await this.buildd.runCleanup();
    } catch (err) {
      console.warn('[Cleanup] Failed to run server cleanup:', err instanceof Error ? err.message : err);
    }

    // Sweep stale worktrees. Each worktree now carries a full node_modules (see
    // setupWorktree / installWorkspaceDeps), so worktrees leaked by crashed or
    // aborted runs are no longer cheap — reclaim them on the cleanup cadence
    // instead of only when `--doctor` is invoked manually. The sweep has its own
    // safety gates (idle > 1h, not owned by a live worker, branch pushed or
    // orphaned), so it never touches an active worktree.
    try {
      const { fixStaleWorktrees } = await import('./doctor');
      const { formatWorktreeTelemetry } = await import('./worktree-utils');
      // Pass the live in-memory view: persisted worker records are written on a
      // cadence, so a worker whose write lagged would classify as `orphan`.
      const result = fixStaleWorktrees(this.workers);
      // ALWAYS log the inventory, including the all-zero case. This used to be
      // gated on the message not starting with "No stale", which — combined
      // with a branch-prefix eligibility filter that hid every leaking shape —
      // meant a leaking runner logged nothing at all.
      if (result.telemetry) console.log(formatWorktreeTelemetry(result.telemetry));
      if (result.message && !result.message.startsWith('No stale')) {
        console.log(`[Cleanup] Worktree sweep: ${result.message}`);
      }
    } catch (err) {
      console.warn('[Cleanup] Worktree sweep failed:', err instanceof Error ? err.message : err);
    }

    void this.sweepTerminalWorktreesOnDisk();
  }

  /**
   * Reclaim worktrees of terminal workers that live only on disk (see
   * terminal-worktree-sweep.ts). In-memory workers are skipped, and any path an
   * in-memory worker points at (any status) is left alone: eviction owns
   * those. Repos with a worktree setup in flight are skipped too. A reclaimed
   * record has its worktreePath cleared so it is not revisited; a kept one is
   * not retried until restart.
   */
  async sweepTerminalWorktreesOnDisk(): Promise<void> {
    if (this.terminalWorktreeSweepRunning) return;
    this.terminalWorktreeSweepRunning = true;
    try {
      const records = loadAllWorkers().filter(w => !this.workers.has(w.id));
      const results = await sweepTerminalWorktrees({
        records,
        inMemoryWorkers: this.workers,
        busyRepos: this.worktreeSetupsInFlight,
        skipIds: this.terminalWorktreesKept,
        now: Date.now(),
        retentionMs: TERMINAL_WORKER_RETENTION_MS,
        archiveDir: join(resolveBuilddHome(), 'worktree-archive'),
      });
      for (const { id, outcome } of results) {
        if (outcome === 'kept') {
          this.terminalWorktreesKept.add(id);
          continue;
        }
        const rec = storeLoadWorker(id);
        if (rec?.worktreePath) {
          rec.worktreePath = undefined;
          storeSaveWorker(rec);
        }
      }
      if (results.length > 0) __resetDiskWorkersCache();
    } catch (err) {
      console.warn('[Cleanup] Terminal worktree sweep failed:', err instanceof Error ? err.message : err);
    } finally {
      this.terminalWorktreeSweepRunning = false;
    }
  }

  /**
   * Stop a live session whose worker has already been settled (terminal) by
   * the caller. Uses reapSession, not teardownSession: `reapedAt` makes the
   * session's catch treat the abort as cleanup (no `failed` PATCH), and its
   * finally — which is conditioned on the map entry — removes the per-worker
   * credential/config dirs and then deletes the entry.
   */
  private reapLiveSession(workerId: string): void {
    const session = this.sessions.get(workerId);
    if (!session || session.reapedAt !== undefined) return;
    reapSession(session, Date.now(), workerId);
  }

  /** Remove completed/errored workers from memory and disk. Returns count purged. */
  purgeCompleted(): number {
    let count = 0;
    // Remove from memory
    for (const [id, worker] of this.workers.entries()) {
      if (worker.status === 'done' || worker.status === 'error') {
        this.workers.delete(id);
        // Stop the `claude` subprocess, but reap rather than tear down: the
        // session's finally only cleans up (token-bearing config dir, broker
        // registration) while its map entry exists, and deletes the
        // entry itself. A session that ignores the abort keeps its entry.
        this.reapLiveSession(id);
        this.workerAuthContexts.delete(id);
        this.workerTeamKeys.delete(id);
        clearWorkerThrottle(id);
        storeDeleteWorker(id);
        this.pusherManager.unsubscribeFromWorker(id);
        // Terminal teardown: now safe to delete the stable Codex home (and its
        // resumable sessions) — the worker is fully purged, no follow-up possible.
        if (worker.taskBackend === 'codex') teardownStableCodexHome(id, this.config.workspaceIsolationRoot, worker.workspaceId);
        count++;
      }
    }
    // Remove from disk (workers not in memory)
    for (const worker of loadAllWorkers()) {
      if (worker.status === 'done' || worker.status === 'error') {
        storeDeleteWorker(worker.id);
        if (worker.taskBackend === 'codex') teardownStableCodexHome(worker.id, this.config.workspaceIsolationRoot, worker.workspaceId);
        count++;
      }
    }
    // getWorkers() serves its disk-side merge from a short-TTL cache; without
    // this, a purge would stay invisible there for up to the cache's TTL.
    __resetDiskWorkersCache();
    return count;
  }

  /**
   * Reconcile local worker state against remote server.
   * Checks all non-terminal local workers and cleans up those whose
   * remote worker/task is 404, completed, or failed.
   * Runs on startup and every 10 minutes to prevent ghost worker buildup.
   */
  async reconcileLocalWorkers(): Promise<{ checked: number; cleaned: number }> {
    const allWorkers = this.getWorkers();
    const nonTerminal = allWorkers.filter(
      w => w.status !== 'done' && w.status !== 'error'
    );

    if (nonTerminal.length === 0) {
      return { checked: 0, cleaned: 0 };
    }

    console.log(`[Reconcile] Checking ${nonTerminal.length} non-terminal local worker(s) against remote state`);

    let cleaned = 0;

    // Every worker's status in one read (GET /api/workers/status). A failed
    // read leaves them all as they are: unknown is not gone. Null means the
    // server predates the route, so each is read on its own below.
    let batch: Awaited<ReturnType<BuilddClient['getWorkerStatuses']>> = null;
    try {
      batch = (await this.buildd.getWorkerStatuses?.(nonTerminal.map(w => w.id))) ?? null;
    } catch (err) {
      console.warn('[Reconcile] Batched status read failed, leaving workers as they are:', err instanceof Error ? err.message : err);
      return { checked: nonTerminal.length, cleaned: 0 };
    }
    const missing = new Set(batch?.missing ?? []);

    for (const worker of nonTerminal) {
      try {
        let remote: Awaited<ReturnType<BuilddClient['getWorkerRemote']>>;
        if (batch) {
          if (missing.has(worker.id)) remote = null;
          else if (batch.workers[worker.id]) remote = batch.workers[worker.id];
          // Neither: a row this key does not own. The single read's 403 path: untouched.
          else continue;
        } else {
          remote = await this.buildd.getWorkerRemote(worker.id);
        }

        if (!remote) {
          // Worker not found remotely (404) — mark as error
          console.log(`[Reconcile] Worker ${worker.id} (task: ${worker.taskTitle}) not found remotely, marking as error`);
          worker.status = 'error';
          worker.error = 'Worker no longer exists on remote server';
          worker.completedAt = worker.completedAt || Date.now();
          this.dirtyForDisk.add(worker.id);
          this.emit({ type: 'worker_update', worker });
          // null is a confirmed 404 only (transport failures throw into the
          // catch below), so the session has no server-side worker left to
          // report to — stop it rather than leave a zombie CLI running.
          this.reapLiveSession(worker.id);
          cleaned++;
          continue;
        }

        // Cancelled (task or worker) is terminal too — it used to be missed, so a
        // cancelled task's local worker and session never reconciled.
        const remoteTerminal = SERVER_TERMINAL_STATUSES.has(remote.status);
        const taskTerminal = !!remote.task && SERVER_TERMINAL_TASK_STATUSES.has(remote.task.status);

        if (remoteTerminal || taskTerminal) {
          const isSuccess = remote.status === 'completed' || remote.task?.status === 'completed';
          console.log(`[Reconcile] Worker ${worker.id} (task: ${worker.taskTitle}) is ${remote.status} remotely, cleaning up locally`);

          if (isSuccess) {
            worker.status = 'done';
          } else {
            worker.status = 'error';
            worker.error = 'Task failed or was cancelled on remote server';
          }
          worker.completedAt = worker.completedAt || Date.now();
          this.dirtyForDisk.add(worker.id);
          this.emit({ type: 'worker_update', worker });

          // Abort any active SDK session for this worker. Reaped, so the
          // abort reads as cleanup and the session's finally still runs.
          this.reapLiveSession(worker.id);

          cleaned++;
        }
      } catch (err) {
        // Non-fatal — skip this worker and try the rest
        console.warn(`[Reconcile] Error checking worker ${worker.id}:`, err instanceof Error ? err.message : err);
      }
    }

    if (cleaned > 0) {
      console.log(`[Reconcile] Cleaned up ${cleaned}/${nonTerminal.length} stale local worker(s)`);
    }

    return { checked: nonTerminal.length, cleaned };
  }

  getWorkers(): LocalWorker[] {
    // Merge in-memory workers with completed workers persisted on disk (24h
    // history). Called from several hot HTTP route handlers (GET /health,
    // GET /api/workers, the GET /api/events SSE init payload) plus a 60s
    // watchdog and the periodic reconcile pass, so the disk side is a bounded
    // cache (loadTerminalWorkersCached) rather than a fresh readdirSync+parse
    // of the whole store on every call.
    const inMemory = Array.from(this.workers.values());
    const inMemoryIds = new Set(inMemory.map(w => w.id));

    const diskWorkers = loadTerminalWorkersCached().filter(w => !inMemoryIds.has(w.id));

    return [...inMemory, ...diskWorkers];
  }

  getWorker(id: string): LocalWorker | undefined {
    // Check in-memory first, then fall back to disk for evicted completed workers
    return this.workers.get(id) || storeLoadWorker(id) || undefined;
  }

  getSession(id: string): WorkerSession | undefined {
    return this.sessions.get(id);
  }

  /** True while an SDK session for this worker is still live (not yet torn down). */
  hasLiveSession(id: string): boolean {
    return this.sessions.has(id);
  }

  /** How this runner can pause a run (pause.ts): set by --once from its parking config. */
  private pauseMode(): PauseMode {
    return this.config.pauseMode ?? (this.config.singleTask ? 'none' : 'session');
  }

  /**
   * A person paused this run (POST /api/workers/[id]/pause). Stops the session
   * once no tool is executing, keeps the worktree and session id, and reports
   * waiting_input with waitingFor.type 'pause' so answering it resumes the same
   * session. Refused, with a milestone saying why, where it could not resume.
   */
  async pauseWorker(workerId: string, cause: 'person' | 'update' = 'person'): Promise<'apply' | 'defer' | 'refuse'> {
    const worker = this.workers.get(workerId);
    if (!worker) return 'refuse';
    // Already stopping: the session is being torn down (the server repeats the
    // request on every sync until it sees the park). A person asking while the
    // runner pauses it for an update makes it theirs: not continued after.
    if (worker.status === 'working' && worker.error?.startsWith(PAUSED_ERROR_PREFIX)) {
      if (cause === 'person' && worker.resumeOnStart === 'update') {
        worker.resumeOnStart = undefined;
        worker.error = PAUSED_ERROR;
        worker.waitingFor = pausedWaitingFor('person');
        try { storeSaveWorker(worker); } catch { /* the park saves it */ }
      }
      return 'apply';
    }
    const decide = () => decidePause({
      mode: this.pauseMode(),
      status: worker.status,
      hasLiveSession: this.sessions.has(workerId),
      toolInFlight: !!worker.toolInFlight,
      waitingFor: worker.waitingFor,
      backend: worker.taskBackend,
    });
    const decision = decide();
    if (decision.action === 'refuse') {
      console.log(`[Worker ${workerId}] Pause refused: ${decision.reason}`);
      const lastLabel = (worker.milestones[worker.milestones.length - 1] as { label?: string } | undefined)?.label;
      const unavailable = decision.reason === 'unavailable' ? PAUSE_UNAVAILABLE_MESSAGE
        : decision.reason === 'unavailable_backend' ? PAUSE_UNAVAILABLE_CODEX_MESSAGE
        : null;
      if (unavailable && lastLabel !== unavailable) {
        this.addMilestone(worker, { type: 'status', label: unavailable, ts: Date.now() });
        this.buildd.updateWorker(worker.id, { currentAction: unavailable, milestones: worker.milestones }).catch(() => {});
        this.emit({ type: 'worker_update', worker });
      }
      return 'refuse';
    }
    if (decision.action === 'defer') {
      if (worker.pauseRequestedAt) {
        // A person's request turns a pending update pause into theirs.
        if (cause === 'person' && worker.pauseRequestedFor === 'update') {
          worker.pauseRequestedFor = undefined;
          try { storeSaveWorker(worker); } catch { /* the next save covers it */ }
        }
        return 'defer';
      }
      worker.pauseRequestedAt = Date.now();
      worker.pauseRequestedFor = cause === 'update' ? 'update' : undefined;
      worker.currentAction = cause === 'update' ? 'Pausing for an update after the current step' : 'Pausing after the current step';
      this.addMilestone(worker, { type: 'status', label: cause === 'update' ? 'Pausing for a runner update: stopping after the current step' : 'Pause requested: stopping after the current step', ts: Date.now() });
      // Persisted: a SIGKILL before the tool ends must still read as a person's pause.
      try { storeSaveWorker(worker); } catch { /* the next save covers it */ }
      this.emit({ type: 'worker_update', worker });
      const timer = setInterval(() => {
        if (!worker.pauseRequestedAt) { clearInterval(timer); return; }
        const next = decide();
        if (next.action === 'defer') return;
        clearInterval(timer);
        const pendingCause = worker.pauseRequestedFor === 'update' ? 'update' : 'person';
        worker.pauseRequestedAt = undefined;
        worker.pauseRequestedFor = undefined;
        if (next.action === 'apply') void this.applyPause(worker, pendingCause);
      }, 1000);
      (timer as { unref?: () => void }).unref?.();
      return 'defer';
    }
    await this.applyPause(worker, cause);
    return 'apply';
  }

  /** Same shape as parkQuestion's inputAsRetry branch: report the park, then abort; the catch path parks it. */
  private async applyPause(worker: LocalWorker, cause: 'person' | 'update' = 'person'): Promise<void> {
    worker.pauseRequestedAt = undefined;
    worker.pauseRequestedFor = undefined;
    worker.error = cause === 'update' ? PAUSED_FOR_UPDATE_ERROR : PAUSED_ERROR;
    worker.waitingFor = pausedWaitingFor(cause);
    // Set before the abort, so the park and a restart both read it as the runner's.
    if (cause === 'update') worker.resumeOnStart = 'update';
    worker.currentAction = cause === 'update' ? 'Paused for update' : 'Paused';
    this.addMilestone(worker, { type: 'status', label: cause === 'update' ? 'Paused for update' : 'Paused', ts: Date.now() });
    sessionLog(worker.id, 'info', 'paused', `session stopped between tool calls${cause === 'update' ? ' to apply a runner update' : ''}; resumable by session id`, worker.taskId);
    try {
      await this.buildd.updateWorker(worker.id, {
        status: 'waiting_input',
        currentAction: worker.currentAction,
        waitingFor: worker.waitingFor as any,
      });
    } catch (err) {
      console.warn(`[Worker ${worker.id}] pause sync failed:`, err);
    }
    storeSaveWorker(worker);
    this.sessions.get(worker.id)?.abortController.abort();
  }

  /** True once a stop or restart began pausing agents: nothing new starts after that. */
  isShuttingDown(): boolean {
    return this.shuttingDown;
  }

  /**
   * A service stop or restart (R-37, restart-resume.ts): pause every running
   * agent the way `p` does, within a bounded grace, and leave each one on disk
   * as paused with `resumeOnStart: 'shutdown'` so the next start continues it.
   *
   *  1. Claims stop at once (`shuttingDown`).
   *  2. Each running agent is marked paused before anything else, so a session
   *     that dies under the stop (Ctrl-C reaches the agent's process too) parks
   *     as a pause instead of failing.
   *  3. An agent between tool calls is stopped now; one inside a tool is
   *     stopped when the tool ends, or at `safePointMs` whatever it is doing.
   *  4. One stopped mid-tool gets its worktree changes committed to its own
   *     branch, locally (commitShutdownCheckpoint), bounded by `checkpointMs`.
   *
   * Never throws and never waits past safePointMs + checkpointMs + a second.
   */
  async pauseAllForShutdown(opts: { safePointMs?: number; checkpointMs?: number; pollMs?: number; cause?: 'shutdown' | 'update' } = {}): Promise<{ paused: string[]; checkpointed: string[] }> {
    const runnerCause = opts.cause ?? 'shutdown';
    // An update pauses before it applies and may still not restart (a failed
    // apply continues the agents here); only a real stop starts nothing new.
    if (runnerCause === 'shutdown') this.shuttingDown = true;
    const safePointMs = opts.safePointMs ?? SHUTDOWN_SAFE_POINT_MS;
    const checkpointMs = opts.checkpointMs ?? SHUTDOWN_CHECKPOINT_MS;
    const pollMs = opts.pollMs ?? 200;
    const targets = [...this.workers.values()].filter(w => w.status === 'working' || w.status === 'stale');
    if (targets.length === 0) return { paused: [], checkpointed: [] };
    console.log(`[shutdown] pausing ${targets.length} running agent(s)${runnerCause === 'update' ? ' for an update' : ''}`);

    const now = Date.now();
    // A pause a person already asked for (waiting on a tool, or being applied)
    // stays theirs: paused for a person, never continued by the next start.
    // One the runner itself asked for to apply an update stays the runner's.
    const forUpdate = (w: LocalWorker) => w.pauseRequestedFor === 'update' || (w.resumeOnStart === 'update' && !!w.error?.startsWith(PAUSED_ERROR_PREFIX));
    const byPerson = new Set(targets.filter(w => !forUpdate(w) && (!!w.pauseRequestedAt || !!w.error?.startsWith(PAUSED_ERROR_PREFIX))).map(w => w.id));
    const causeOf = (w: LocalWorker): 'person' | 'shutdown' | 'update' => (byPerson.has(w.id) ? 'person' : forUpdate(w) ? 'update' : runnerCause);
    const label = runnerCause === 'update' ? 'Pausing for a runner update' : 'Pausing: the runner is stopping';
    for (const w of targets) {
      const cause = causeOf(w);
      w.pauseRequestedAt = undefined;
      w.pauseRequestedFor = undefined;
      w.error = cause === 'update' ? PAUSED_FOR_UPDATE_ERROR : PAUSED_ERROR;
      w.waitingFor = pausedWaitingFor(cause, now);
      w.resumeOnStart = cause === 'person' ? undefined : cause;
      w.currentAction = label;
      this.addMilestone(w, { type: 'status', label, ts: now });
      sessionLog(w.id, 'info', 'shutdown_pause', `runner ${runnerCause === 'update' ? 'updating' : 'stopping'}; pausing at the next safe point`, w.taskId);
      try { storeSaveWorker(w); } catch { /* the next save, or the crash restore, covers it */ }
    }

    const stoppedAt = new Map<string, boolean>(); // id -> stopped at a safe point
    const stop = (w: LocalWorker, safe: boolean) => {
      if (stoppedAt.has(w.id)) return;
      stoppedAt.set(w.id, safe);
      try { this.sessions.get(w.id)?.abortController.abort(); } catch { /* already gone */ }
    };
    // A session's park runs before its teardown deletes it from `sessions`.
    const settled = (w: LocalWorker) => !this.sessions.has(w.id);
    const deadline = Date.now() + safePointMs;
    for (;;) {
      for (const w of targets) if (!stoppedAt.has(w.id) && (!w.toolInFlight || !this.sessions.has(w.id))) stop(w, true);
      if (targets.every(w => stoppedAt.has(w.id) && settled(w))) break;
      if (Date.now() >= deadline) break;
      await new Promise(r => setTimeout(r, pollMs));
    }
    // Past the grace: stop the rest wherever they are, give each a moment to
    // tear down, then save their edits.
    const late = targets.filter(w => !stoppedAt.has(w.id));
    for (const w of late) stop(w, false);
    if (late.length > 0) {
      const settleBy = Date.now() + 1_000;
      while (Date.now() < settleBy && !late.every(settled)) await new Promise(r => setTimeout(r, Math.min(pollMs, 100)));
    }
    const checkpointed: string[] = [];
    await Promise.all(late.map(async (w) => {
      if (!w.worktreePath || !existsSync(w.worktreePath)) return;
      const cp = await commitShutdownCheckpoint(w.worktreePath, w.id, w.branch, checkpointMs);
      if (cp.committed) {
        checkpointed.push(w.id);
        if (cp.sha) w.commits.push({ sha: cp.sha, message: 'wip: checkpoint before the runner stopped' });
        this.addMilestone(w, { type: 'status', label: 'Checkpoint: uncommitted edits committed to the branch before the stop', ts: Date.now() });
      } else if (cp.reason) {
        console.warn(`[shutdown] checkpoint for ${w.id} not committed (${cp.reason}); the edits stay in its worktree`);
      }
    }));

    // Whatever the session's own park managed, each one is paused on disk now.
    const reports: Promise<unknown>[] = [];
    for (const w of targets) {
      if (w.status === 'done' || w.status === 'error') continue; // it finished on its own meanwhile
      const cause = byPerson.has(w.id) ? 'person' : w.resumeOnStart === 'update' ? 'update' : runnerCause;
      w.status = 'waiting';
      w.error = cause === 'update' ? PAUSED_FOR_UPDATE_ERROR : PAUSED_ERROR;
      w.waitingFor = w.waitingFor?.type === 'pause' ? w.waitingFor : pausedWaitingFor(cause, now);
      w.resumeOnStart = cause === 'person' ? undefined : cause;
      w.currentAction = cause === 'update' ? 'Paused for update' : 'Paused';
      try { storeSaveWorker(w); } catch (err) { console.warn(`[shutdown] could not save ${w.id}:`, err); }
      this.emit({ type: 'worker_update', worker: w });
      reports.push(this.buildd.updateWorker(w.id, {
        status: 'waiting_input',
        currentAction: w.currentAction,
        waitingFor: w.waitingFor as any,
      }).catch(() => {}));
    }
    // The server hears it now when it can; the next start reports it again.
    await Promise.race([Promise.all(reports), new Promise(r => setTimeout(r, 1_500))]);
    const paused = targets.filter(w => w.status === 'waiting').map(w => w.id);
    console.log(`[shutdown] paused ${paused.length} agent(s)${checkpointed.length ? `, ${checkpointed.length} with a checkpoint commit` : ''}`);
    return { paused, checkpointed };
  }

  /**
   * After a start (and when a hold lifts): report each agent the runner itself
   * paused (a service stop, or a crash it recovered from) to the server as
   * paused, then continue it in its own session unless the runner is on hold
   * (R-37, R-34). An agent the server ended while the runner was down (its
   * runner looked offline, a person stopped it) is not continued.
   */
  async continueRestoredAgents(opts: { updateProbeMs?: number } = {}): Promise<{ continued: string[]; held: string[]; ended: string[] }> {
    const out = { continued: [] as string[], held: [] as string[], ended: [] as string[] };
    if (this.shuttingDown || this.config?.singleTask) return out;
    const due = [...this.workers.values()].filter(w => w.status === 'waiting' && w.waitingFor?.type === 'pause' && !!w.resumeOnStart);
    // Paused for an update: read before continuing clears the mark (R-8).
    const forUpdate = due.filter(w => w.resumeOnStart === 'update' && !this.continuing.has(w.id)).map(w => w.id);
    for (const w of due) {
      // One continue per worker at a time: a hold lifting while the startup
      // pass still waits on the server must not send the carry-on twice.
      if (this.continuing.has(w.id)) continue;
      this.continuing.add(w.id);
      try {
        await this.continueRestoredAgent(w, out);
      } finally {
        this.continuing.delete(w.id);
      }
    }
    if (out.held.length > 0) console.log(`[runner-hold] ${out.held.length} paused agent(s) wait for buildd resume`);
    const tried = forUpdate.filter(id => !out.held.includes(id) && !out.ended.includes(id));
    if (tried.length > 0) {
      void this.watchUpdateContinues(tried, out.continued, opts.updateProbeMs ?? UPDATE_CONTINUE_PROBE_MS)
        .catch(err => console.warn('[update] watching the continued agents failed:', err));
    }
    return out;
  }

  /**
   * R-8: if not one agent paused for the update could continue on the new
   * version (none was sent on, or each ended in error within `probeMs`), put
   * them back as paused for the update and hand off to the post-update canary,
   * which rolls the runner back so they continue on the old version. Any one
   * that continues means the new version can run them: nothing to do.
   */
  private async watchUpdateContinues(ids: string[], sent: string[], probeMs: number): Promise<void> {
    if (ids.some(id => sent.includes(id))) await new Promise(r => setTimeout(r, probeMs));
    const failed = ids.filter(id => {
      const w = this.workers.get(id);
      return !!w && (!sent.includes(id) || w.status === 'error');
    });
    if (failed.length < ids.length) return;
    const errors: string[] = [];
    let workspaceId: string | null = null;
    for (const id of failed) {
      const w = this.workers.get(id)!;
      if (w.error && !w.error.startsWith(PAUSED_ERROR_PREFIX)) errors.push(w.error);
      workspaceId = workspaceId ?? w.workspaceId ?? null;
      w.status = 'waiting';
      w.error = PAUSED_FOR_UPDATE_ERROR;
      w.waitingFor = pausedWaitingFor('update');
      w.resumeOnStart = 'update';
      w.completedAt = undefined;
      w.currentAction = 'Paused for update';
      this.addMilestone(w, { type: 'status', label: 'Could not continue on the new version: paused for the rollback', ts: Date.now() });
      try { storeSaveWorker(w); } catch { /* the next save covers it */ }
      this.emit({ type: 'worker_update', worker: w });
      // Undo a failure the session may already have reported, then say paused.
      void this.buildd.updateWorker(w.id, { status: 'running', currentAction: 'Paused for update', reactivate: true })
        .catch(() => {})
        .then(() => this.buildd.updateWorker(w.id, { status: 'waiting_input', currentAction: 'Paused for update', waitingFor: w.waitingFor as any }))
        .catch(() => {});
    }
    const excerpt = (errors[0] ?? 'the session could not be resumed').split('\n')[0].slice(0, 300);
    console.error(`[update] none of the ${failed.length} agent(s) paused for the update could continue on this version (${excerpt}) — handing off to the update canary`);
    getUpdateCanary()?.tripOnUpdateContinueFailure({ agents: failed.length, excerpt, workspaceId });
  }

  /** Agents paused so an update can apply, for the heartbeat (spec 47c97f48, R-5). */
  pausedForUpdate(): PausedForUpdateReport[] {
    return [...this.workers.values()]
      .filter(w => w.resumeOnStart === 'update' && (w.status === 'waiting' || w.status === 'working' || w.status === 'stale'))
      .map(w => ({
        workerId: w.id,
        taskId: w.taskId ?? null,
        title: w.taskTitle ?? null,
        since: Date.parse(w.waitingFor?.type === 'pause' ? String(w.waitingFor.since ?? '') : '') || null,
      }));
  }

  /**
   * R-2: pause these agents for the update, each at its next safe point (a
   * running tool finishes first), the way a person's pause does.
   */
  async pauseForUpdate(workerIds: string[]): Promise<Record<string, 'apply' | 'defer' | 'refuse'>> {
    const out: Record<string, 'apply' | 'defer' | 'refuse'> = {};
    for (const id of workerIds) out[id] = await this.pauseWorker(id, 'update').catch(() => 'refuse' as const);
    return out;
  }

  /**
   * R-3, R-4: right before the update applies. Any agent still running is
   * paused within the stop grace (a checkpoint commit for one mid-tool), never
   * killed; then every agent paused for the update has its edits committed and
   * its branch pushed, so its work is safe off this machine.
   */
  async prepareForUpdate(opts: { safePointMs?: number; checkpointMs?: number; pollMs?: number; pushMs?: number } = {}): Promise<{ paused: string[]; pushed: string[]; notPushed: Record<string, string> }> {
    const { paused } = await this.pauseAllForShutdown({ ...opts, cause: 'update' });
    const due = [...this.workers.values()].filter(w => w.status === 'waiting' && w.resumeOnStart === 'update');
    const pushed: string[] = [];
    const notPushed: Record<string, string> = {};
    await Promise.all(due.map(async (w) => {
      if (!w.worktreePath || !existsSync(w.worktreePath)) { notPushed[w.id] = 'its worktree is gone'; return; }
      const cp = await pushUpdateCheckpoint(w.worktreePath, w.id, w.branch, opts.pushMs);
      if (cp.committed && cp.sha) w.commits.push({ sha: cp.sha, message: 'wip: checkpoint before the runner update' });
      if (cp.pushed) {
        pushed.push(w.id);
        this.addMilestone(w, { type: 'status', label: `Checkpoint pushed to ${w.branch} before the update`, ts: Date.now() });
      } else {
        notPushed[w.id] = cp.reason ?? 'not pushed';
        console.warn(`[update] checkpoint of ${w.id} not pushed (${notPushed[w.id]}); its work stays in the worktree on this machine`);
      }
      try { storeSaveWorker(w); } catch { /* the next save covers it */ }
    }));
    console.log(`[update] ${due.length} agent(s) paused for the update, ${pushed.length} checkpoint(s) pushed`);
    return { paused, pushed, notPushed };
  }

  /** Workers continueRestoredAgents is continuing right now. */
  private continuing = new Set<string>();

  private async continueRestoredAgent(w: LocalWorker, out: { continued: string[]; held: string[]; ended: string[] }): Promise<void> {
    {
      let res: any = null;
      try {
        res = await this.buildd.updateWorker(w.id, {
          status: 'waiting_input',
          currentAction: 'Paused',
          waitingFor: w.waitingFor as any,
        });
      } catch { /* unreachable server: continue anyway, the session is ours */ }
      if (res?.abort) {
        const why = typeof res.reason === 'string' && res.reason ? res.reason : 'ended on the server';
        w.status = 'error';
        w.error = `Ended while the runner was stopped (${why}); not continued`;
        w.currentAction = 'Ended while the runner was stopped';
        w.waitingFor = undefined;
        w.resumeOnStart = undefined;
        w.completedAt = Date.now();
        storeSaveWorker(w);
        this.emit({ type: 'worker_update', worker: w });
        out.ended.push(w.id);
        return;
      }
      // Another path may have continued it while the server was answering (the
      // sync draining a queued instruction into sendMessage). That is a
      // continue: counting it as not sent made the update watch call the new
      // version broken, roll the runner back and re-pause a live session.
      if (w.status !== 'waiting' || !w.resumeOnStart) {
        if (w.status === 'working') out.continued.push(w.id);
        return;
      }
      if (claimsHeldByPerson()) {
        out.held.push(w.id);
        return;
      }
      console.log(`[Worker ${w.id}] Continuing in its own session after the ${w.resumeOnStart === 'update' ? 'update' : 'restart'}`);
      if (await this.sendMessage(w.id, w.resumeOnStart === 'update' ? UPDATE_CONTINUE_MESSAGE : RESTART_CONTINUE_MESSAGE)) out.continued.push(w.id);
    }
  }

  /** --once park: write this worker's record to disk now, so the park bundle carries its latest state. */
  persistWorker(id: string): void {
    const worker = this.workers.get(id);
    if (worker) storeSaveWorker(worker);
  }

  /**
   * --once --resume-worker: take on ONE worker restored from a park bundle
   * (docs/design/cloudflare-sandbox-runner.md, Phase 2), the single-worker
   * form of restoreWorkersFromDisk that singleTask mode skips. A worker
   * parked on a question keeps `waiting`, so the 10s sync drains its queued
   * answer into sendMessage → resumeSession. A run parked mid-session after
   * an agent restart ('orphan') had no question; it is marked interrupted so
   * the caller's follow-up message resumes it the same way.
   */
  adoptParkedWorker(id: string, kind: 'waiting' | 'orphan'): LocalWorker | null {
    const worker = storeLoadWorker(id);
    if (!worker) return null;
    if (!worker.checkpoints) worker.checkpoints = [];
    if (!worker.subagentTasks) worker.subagentTasks = [];
    if (worker.subagentTasksObservedCount === undefined) worker.subagentTasksObservedCount = worker.subagentTasks.length;
    if (kind === 'orphan' || worker.status !== 'waiting') {
      worker.status = 'error';
      worker.error = 'Interrupted by a platform restart; resuming';
    }
    this.workers.set(id, worker);
    this.pusherManager.subscribeToWorker(id);
    this.dirtyWorkers.add(id);
    return worker;
  }

  /**
   * Route this manager's server mutations through an outbox, so a PATCH that
   * hits a 5xx or a network fault is queued for replay instead of lost. Used by
   * `--once` mode, which must deliver its final report before the process exits.
   */
  attachOutbox(outbox: Outbox): void {
    this.buildd.setOutbox(outbox);
  }

  /** Push every dirty worker to the server now instead of on the next 10s tick. */
  async flushToServer(): Promise<void> {
    await this.workerSync.syncToServer();
  }

  markRead(workerId: string) {
    const worker = this.workers.get(workerId);
    if (worker) {
      worker.hasNewActivity = false;
      this.emit({ type: 'worker_update', worker });
    }
  }

  // Claim any pending tasks the server has available (no specific task ID)
  async claimPendingTasks(): Promise<LocalWorker[]> {
    // Single-task mode (`--once`) only ever runs the task handed to claimAndStart.
    if (this.config?.singleTask) return [];
    if (!this.acceptRemoteTasks) return [];
    // Post-update canary tripped: this build fails a role deterministically.
    // Claiming more work would only fail it too while the rollback drains.
    if (getUpdateCanary()?.claimsHalted()) return [];
    // Draining for a self-update: running work finishes, nothing new starts.
    if (claimsHaltedForUpdate()) return [];
    // A person's hold (`buildd hold`, runner-hold.ts): the same "nothing new
    // starts", but its own state, so a drain or breaker reset never lifts it.
    if (claimsHeldByPerson()) return [];
    // Stopping or restarting: the agents are being paused (restart-resume.ts).
    if (this.shuttingDown) return [];
    // NOTE: we intentionally do NOT gate on `hasCredentials` here. A runner with
    // zero local creds must still poll — server-managed credentials arrive inline
    // on the claim response and bootstrap it. The burn-loop guard below (auth-error
    // backoff via the circuit breaker) is what prevents claim-then-fail-forever
    // when neither local nor valid server creds exist.

    // Circuit breaker: pause claims after repeated rapid failures (e.g., quota
    // exhaustion) or an auth-failure backoff window (no valid credential).
    if (this.claimsPaused) {
      if (Date.now() < this.claimsPausedUntil) return [];
      console.log('[WorkerManager] Circuit breaker reset — resuming claims');
      this.claimsPaused = false;
      this.consecutiveQuickFailures = 0;
      this.consecutiveAuthFailures = 0;
      this.emit({ type: 'circuit_breaker', paused: false, pausedUntil: 0, reason: 'reset' });
    }

    let slots = this.config.maxConcurrent - this.busySlotCount();
    if (slots <= 0) return [];
    // A slot freed: agents paused to free one continue first, oldest pause first (R-45).
    // Only awaited when there are any, so the claim below starts in the same tick otherwise.
    if (this.slotPauses.size > 0) {
      slots -= await this.continueSlotPaused(slots);
      if (slots <= 0) return [];
    }

    try {
      // No specific workspace: this is the autonomous cross-workspace poll. Opt
      // in explicitly so a multi-workspace OAuth token is allowed to claim the
      // next pending task across all accessible workspaces (server ranks/picks),
      // rather than being rejected by the ambiguous-claim guard.
      let claimPollResult: {
        workers: any[];
        diagnostics?: any;
        budgetResetsAt?: string | null;
      };
      // `buildd top` says "Looking for work…" while this is out (R-26 claim-loop line).
      this.lookingForWork = (this.lookingForWork || 0) + 1;
      this.emit({ type: 'claim_loop', looking: true });
      try {
        claimPollResult = await this.handoff().track(() => this.buildd.claimTask(slots, undefined, this.config.localUiUrl, undefined, advertisedRoleSlugs(this.environment), true, this.claimEnvironment(withRunnerHold(this.environment, currentRunnerHold())), { claudeLoginId: this.claimLoginIdentity(), loginUse: this.claimLoginUse(), limitWalls: this.providerLimits.report() }));
      } catch (err: any) {
        this.lookingForWork = Math.max(0, (this.lookingForWork || 0) - 1);
        const { status, reason } = parseClaimError(err);
        claimLog({ event: 'claim_rejected', slotsRequested: slots, workersClaimed: 0, status, reason });
        if (status === 0) {
          // No HTTP response: the server may still have minted workers for this
          // request. They are not ours to start; the next heartbeat reports we
          // hold none of them and the server releases them (lib/lost-claim.ts).
          console.warn(`[WorkerManager] Claim response lost (${reason}) — any workers it minted will be released on the next heartbeat`);
        }
        this.claimPolls.recordPoll('rejected');
        this.emit({ type: 'claim_rejected', status, reason });
        this.noteClaimOutcome(null, outcomeFromRefusal(status, reason, Date.now()));
        this.onClaimServerErrorStreak(status);
        throw err;
      }
      this.lookingForWork = Math.max(0, (this.lookingForWork || 0) - 1);
      this.clearClaimDegradedAlertIfRecovered();
      const { workers: claimed, diagnostics, budgetResetsAt } = claimPollResult;
      this.wallCover.note((claimPollResult as { wallFallback?: { claude?: boolean } }).wallFallback);

      // Server reports account budget exhausted but still served tenant tasks.
      // Emit an informational event for the UI — no circuit breaker needed since
      // the server filters non-tenant tasks correctly.
      if (budgetResetsAt) {
        const now = Date.now();
        const resetMs = new Date(budgetResetsAt).getTime();
        const delayMs = Math.max(0, resetMs - now);
        // The server names the wall when it knows it (task e7e8740a): the
        // account seat, a team rate limit, or a tenant budget.
        const wallSummary = diagnostics?.budgetBlock?.summary;
        console.warn(`[WorkerManager] ${wallSummary ?? 'Account OAuth budget exhausted.'} Next claim at ${budgetResetsAt} (${Math.round(delayMs / 60_000)} min)`);
        this.emit({ type: 'budget_exhausted', budgetResetsAt, delayMs });
        this.budgetWallProber.noteWall(budgetResetsAt);
        // Wake up to poll the instant the budget resets. Without this the runner
        // only recovered on its hourly fallback poll (RUNNER_HEARTBEAT_INTERVAL_MS)
        // — the budget-reset re-queue deliberately emits `task:updated`, which the
        // Pusher subscriber ignores, so there is no realtime nudge. That left work
        // stalled for up to an hour after the budget was back (2026-07-11 incident).
        //
        // A reset that is already past must not be scheduled as "now": the
        // wake re-polls instantly, gets the same past reset back and the
        // runner hot-loops the claim route. Back off 30s, doubling.
        const wake = resumeAtForReset(resetMs, now, this.pastResetStreak);
        this.pastResetStreak = wake.pastStreak;
        this.scheduleResumeAt(wake.atMs, wake.pastStreak > 0 ? 'past budget reset (backoff)' : 'account budget reset');
      } else {
        this.pastResetStreak = 0;
      }

      // `buildd top` reads what held this claim (R-25), or that nothing did.
      this.noteClaimOutcome(null, claimed.length > 0 ? { at: Date.now(), reason: 'claimed', started: claimed.length } : outcomeFromDiagnostics(diagnostics, Date.now()));
      for (const cw of claimed) if (cw?.taskId) this.claimOutcomes.clearTask(cw.taskId);

      if (claimed.length === 0) {
        // no_pending_tasks is the normal idle state: count it, and write one
        // claim_idle summary on entering idle then at most hourly, so an idle
        // runner is distinguishable from one that stopped polling.
        if (!diagnostics || diagnostics.reason === 'no_pending_tasks') {
          const idle = this.claimPolls.recordIdle();
          if (idle) claimLog({ event: 'claim_idle', slotsRequested: slots, workersClaimed: 0, ...idle });
        } else {
          this.claimPolls.recordPoll('empty');
        }
        if (diagnostics && diagnostics.reason !== 'no_pending_tasks' && diagnostics.reason !== 'budget_exhausted_partial') {
          claimLog({
            event: 'claim_empty',
            slotsRequested: slots,
            workersClaimed: 0,
            diagnosticReason: diagnostics.reason,
            ...claimDiagnosticDetail(diagnostics),
          });
        }
        return [];
      }

      claimLog({ event: 'claim_success', slotsRequested: slots, workersClaimed: claimed.length });
      this.claimPolls.recordPoll('claimed');

      const started: LocalWorker[] = [];
      for (const claimedWorker of claimed) {
        // Per-worker isolation. Anything that throws while preparing one claimed
        // worker (path resolution, role sync, worktree setup) used to escape this
        // loop into the outer catch, so every worker row behind it in the batch
        // was never started AND never reported: the server kept them 'idle' with
        // started_at NULL until the reaper killed them ~12 min later and booked
        // them as infra failures (2026-08-28: 3 rows minted in 53ms, 1 started).
        try {
          // The broad poll is provider-blind, so the server may hand back a row for
          // a provider this runner's login holds. Do not start it: give it back.
          const rowProvider = providerOfBackend(claimedWorker.task?.backend ?? claimedWorker.backend);
          const heldUntil = this.wallCover.covers(rowProvider) ? null : this.providerLimits.heldUntil(rowProvider);
          if (heldUntil !== null) {
            const until = new Date(heldUntil).toISOString();
            console.log(`[WorkerManager] ${rowProvider} login at its limit until ${until} — releasing claimed worker ${claimedWorker.id}`);
            this.buildd.updateWorker(claimedWorker.id, {
              status: 'failed',
              error: `Runner holds new ${rowProvider} work until ${until}`,
            }).catch(() => {});
            if (claimedWorker.taskId) this.noteClaimOutcome(claimedWorker.taskId, { at: Date.now(), reason: 'budget_exhausted', until, walls: [{ kind: 'runner_seat', backend: rowProvider, resetsAt: until }] });
            this.scheduleResumeAt(heldUntil, 'provider limit reset');
            continue;
          }
          const worker = await this.startClaimedWorker(claimedWorker);
          if (worker) started.push(worker);
        } catch (err: any) {
          const message = err instanceof Error ? err.message : String(err);
          console.error(`[WorkerManager] Failed to start claimed worker ${claimedWorker.id}:`, err);
          // Hand the row back to the server immediately so the task re-queues now
          // instead of after the staleness window.
          this.buildd.updateWorker(claimedWorker.id, {
            status: 'failed',
            error: `Runner failed to start session: ${message}`,
          }).catch(() => {});
        } finally {
          this.handoff().settle(claimedWorker.id);
        }
      }
      return started;
    } catch (err: any) {
      const errMsg = err?.message || '';
      // Server-side account OAuth budget exhaustion — pause only the account
      // context so tenant tasks can still be claimed on later polls.
      if (errMsg.includes('429') && (errMsg.includes('budget exhausted') || errMsg.includes('Budget exhausted'))) {
        const pauseMs = 60 * 60 * 1000;
        const untilMs = Date.now() + pauseMs;
        // No task is in scope here — this is the cross-backend poll, so there
        // is nothing to read a backend off. Pause the CLAUDE key only: the
        // account-level budget columns this 429 reflects are the Claude OAuth
        // seat pool, which apps/web/src/lib/backend-failover.ts folds in as a
        // `claude` pause (legacyClaudePauseResetsAt). Walling Codex from here
        // would be precisely the cross-provider conflation this key fixes.
        this.contextBreaker.pause('account:claude', untilMs);
        this.scheduleContextWake();
        console.warn('[WorkerManager] Server: OAuth budget exhausted — pausing account:claude claims ~60 min');
        this.emit({ type: 'circuit_breaker', paused: true, pausedUntil: untilMs, reason: 'Server: OAuth budget exhausted (account)' });
      } else {
        console.error('Failed to claim pending tasks:', err);
      }
      return [];
    }
  }

  /**
   * Give one agent session the task-scoped GitHub token instead of the
   * operator's credentials (agent-github-credentials.ts). Fails closed: on
   * any failure the agent has no GitHub credential, and a milestone says why.
   */
  private async startScopedGitHubCredentials(worker: LocalWorker, env: Record<string, string>, homeDir: string): Promise<ScopedGitHubSession> {
    const log = (msg: string) => console.log(`[Worker ${worker.id}] ${msg}`);
    const session = await startScopedGitHubSession({
      env,
      homeDir,
      fetchToken: () => this.buildd.getAgentGitHubToken(worker.id),
      log,
    });
    if (session.ok) {
      log('GitHub: task-scoped installation token (runner credentials withheld)');
      this.addMilestone(worker, { type: 'status', label: 'GitHub: task-scoped token', ts: Date.now() });
    } else {
      this.addMilestone(worker, { type: 'status', label: `GitHub: no credentials (${session.reason})`.slice(0, 200), ts: Date.now() });
    }
    return session;
  }

  /**
   * Prepare and start a single claimed worker from the poll path.
   * Extracted from the claim loop so a failure here is contained to one worker.
   */
  private async startClaimedWorker(claimedWorker: any): Promise<LocalWorker | null> {
    const prepared = await this.prepareClaimedWorker(claimedWorker);
    if (prepared.kind !== 'ready') return null;
    return this.startFromClaim(claimedWorker, prepared.task, prepared.cwd, prepared.role);
  }

  /**
   * Everything between "the server handed us a worker" and startFromClaim,
   * shared by the poll path (startClaimedWorker) and the Pusher path
   * (claimAndStart). They used to be two hand-copied blocks that drifted: the
   * Pusher path never announced the per-worker credentials to the broker, and
   * the poll path never marked an unresolvable task, so the next Pusher nudge
   * re-claimed it. Add a preparation step HERE, not to one caller.
   *
   * `fallbackTask` is the Pusher payload, used only when the claim response
   * carries no task (the claim response's task is the full one — see
   * claimAndStart).
   */
  private async prepareClaimedWorker(
    claimedWorker: any,
    fallbackTask?: BuilddTask,
  ): Promise<
    | { kind: 'ready'; task: BuilddTask; cwd: string; role?: { bundle: RoleBundle; overlay: boolean } }
    | { kind: 'no_task' }
    | { kind: 'unresolvable'; task: BuilddTask; wsName: string; repoHint: string; githubThrottled?: boolean }
  > {
    const task: BuilddTask | undefined = claimedWorker.task || fallbackTask;
    if (!task) return { kind: 'no_task' };

    // resolve() is sync and matches against the repo-scan snapshot: bring that
    // up to date here, async, so the claim never scans synchronously (one git
    // child per directory under the project roots) on the event loop.
    // resolveAsync also rescans once on a miss before auto-cloning, so a repo
    // cloned by hand inside the snapshot's age is found, not cloned again.
    const resolveTarget = {
      id: task.workspaceId,
      name: task.workspace?.name || 'unknown',
      repo: task.workspace?.repo,
      // The one branch a cloud clone takes (git-clone.ts).
      defaultBranch: task.workspace?.gitConfig?.defaultBranch ?? null,
    };
    const resolveContext = (task.context as Record<string, unknown> | null) ?? null;
    let workspacePath: string | null;
    if (this.resolver.resolveAsync) {
      workspacePath = await this.resolver.resolveAsync(resolveTarget, resolveContext, { maxAgeMs: CLAIM_REPO_SCAN_MAX_AGE_MS });
    } else {
      try { await this.resolver.warmGitCache?.({ maxAgeMs: CLAIM_REPO_SCAN_MAX_AGE_MS }); } catch { /* resolve() falls back */ }
      workspacePath = this.resolver.resolve(resolveTarget, resolveContext);
    }

    if (!workspacePath) {
      const wsName = task.workspace?.name || task.workspaceId;
      const repoHint = task.workspace?.repo ? ` (repo: ${task.workspace.repo})` : '';
      // The clone failed because GitHub is throttling it (git-clone.ts, after
      // its own retries). Not this runner's to fix and not the task's fault:
      // report an infrastructure failure, which buildd requeues on its
      // infra-retry budget with backoff, and leave the task offerable.
      // Awaited: a --once container exits right after this.
      const throttle = task.workspace?.repo ? cloneThrottledRecently(task.workspace.repo) : null;
      if (throttle) {
        console.error(`Cannot clone the workspace for claimed task ${task.title} (${task.id}): GitHub is rate limiting this runner; reporting an infrastructure failure for a retry`);
        await this.buildd.updateWorker(claimedWorker.id, {
          status: 'failed',
          error: `Cannot clone workspace "${wsName}"${repoHint}: GitHub is rate limiting clones from this runner (HTTP 429 / rate limit). Infrastructure failure; buildd retries it after a backoff.`,
          githubThrottled: true,
        }).catch(() => {});
        return { kind: 'unresolvable', task, wsName, repoHint, githubThrottled: true };
      }
      console.error(`Cannot resolve workspace for claimed task: ${task.title} (${task.id}) — will skip on future retries`);
      // Skip this task on future Pusher nudges; a poll re-claim would fail the
      // same way.
      this.pusherManager.markUnresolvable(task.id);
      // Fail the worker on server so it doesn't stay "running" forever
      this.buildd.updateWorker(claimedWorker.id, {
        status: 'failed',
        error: `Cannot resolve workspace "${wsName}"${repoHint}`,
      }).catch(() => {});
      return { kind: 'unresolvable', task, wsName, repoHint };
    }

    // Role cwd + bundle (fetched per claim, held in memory). The overlay is
    // deferred to startFromClaim, which runs it against the worktree once one
    // exists; role skill files are written per session in startSession.
    const roleCwd = await resolveRoleCwd((claimedWorker as any).roleConfig as RoleConfig | undefined, task, workspacePath, claimedWorker.id);
    if (roleCwd.cwd !== workspacePath) {
      console.log(`[Worker ${claimedWorker.id}] Using role dir as cwd (workspace has no repo): ${roleCwd.cwd}`);
    }
    this.workerAuthContexts.set(claimedWorker.id, authContextOf(task));

    return { kind: 'ready', task, cwd: roleCwd.cwd, ...(roleCwd.roleBundle ? { role: { bundle: roleCwd.roleBundle, overlay: !!roleCwd.overlay } } : {}) };
  }

  /**
   * Schedule a one-shot poll for the moment a pause is expected to lift.
   *
   * Two callers, same shape. (a) An exhausted account OAuth budget: the server
   * clears the exhaustion flag lazily on the next claim, and the budget-reset
   * re-queue emits `task:updated` (not `task:assigned`) to avoid a realtime
   * re-fire storm — so nothing wakes the runner at reset time. (b) A per-context
   * breaker pause: the Pusher nudge that would have restarted the work is
   * discarded while paused, so again nothing wakes the runner. Either way
   * recovery would otherwise wait for the hourly fallback poll.
   *
   * Idempotent (reschedules on each report, keeping the earliest wake) and
   * self-healing: if the pause is somehow still in force when it fires, the
   * caller reports it again and this reschedules.
   */
  private scheduleResumeAt(atMs: number, reason: string) {
    if (!Number.isFinite(atMs)) return;
    // Small buffer so we land after the boundary the server/breaker checks.
    const fireAtMs = atMs + 5_000;
    const delayMs = Math.max(0, fireAtMs - Date.now());
    // Guard against a bad/implausible reset time scheduling a useless far-future
    // timer; the hourly fallback poll still covers anything beyond this.
    const MAX_DELAY_MS = 6 * 60 * 60 * 1000;
    if (delayMs > MAX_DELAY_MS) return;
    // Idempotent: one timer, always armed for the EARLIEST outstanding wake, so
    // a later reason (e.g. an 11h Codex wall) cannot push out an imminent one.
    // A wake that fires too early is harmless — the poll re-reports and this
    // reschedules.
    if (this.budgetResumeTimer && this.budgetResumeAtMs !== undefined && this.budgetResumeAtMs <= fireAtMs) return;
    if (this.budgetResumeTimer) clearTimeout(this.budgetResumeTimer);
    this.budgetResumeAtMs = fireAtMs;
    this.budgetResumeTimer = setTimeout(() => {
      this.budgetResumeTimer = undefined;
      this.budgetResumeAtMs = undefined;
      const active = Array.from(this.workers.values()).filter(
        w => w.status === 'working' || w.status === 'stale'
      ).length;
      if (active < this.config.maxConcurrent) {
        console.log(`[WorkerManager] Resume wake (${reason}) — polling for held tasks`);
        this.claimPendingTasks().catch(() => {});
      }
      // Re-arm for whatever context pause is still in force behind this one.
      this.scheduleContextWake();
    }, delayMs);
    // Don't let this timer alone keep the process alive.
    (this.budgetResumeTimer as any)?.unref?.();
  }

  /** True once the current claim-5xx streak has been alerted (one alert per streak). */
  private claimDegradedAlerted = false;

  /** Emit the recovery event once the alerted streak has ended (by a 2xx or a 4xx). */
  private clearClaimDegradedAlertIfRecovered(): void {
    if (this.claimDegradedAlerted && !claimHealth.isDegraded()) {
      this.claimDegradedAlerted = false;
      this.emit({ type: 'claim_health', degraded: false });
    }
  }

  /**
   * N3: while the claim endpoint is returning a run of 5xx, alert once and
   * poll every 5 minutes instead of waiting for the hourly fallback tick.
   * The streak itself is counted in BuilddClient.claimTask.
   */
  private onClaimServerErrorStreak(status: number): void {
    // A 4xx ends the streak (BuilddClient.claimTask records it as a success)
    // but lands here on the catch path, so release the latch here too.
    this.clearClaimDegradedAlertIfRecovered();
    if (status < 500 || !claimHealth.isDegraded()) return;
    if (!this.claimDegradedAlerted) {
      this.claimDegradedAlerted = true;
      console.error(`[WorkerManager] ALERT claim endpoint degraded — ${claimHealth.describe()}; polling every ${DEGRADED_CLAIM_POLL_MS / 60_000} min`);
      this.emit({ type: 'claim_health', degraded: true, streak: claimHealth.streak, status });
    }
    this.scheduleResumeAt(Date.now() + DEGRADED_CLAIM_POLL_MS, 'claim 5xx streak (degraded poll)');
  }

  /**
   * Hold new work on one provider until its reset time (spec 0dc7c6de R-18).
   * Memory only: the reset time is the whole state, and it lapses by itself.
   */
  private holdProvider(limit: ProviderLimit, worker: LocalWorker): void {
    const was = this.providerLimits.heldUntil(limit.provider);
    this.providerLimits.hold(limit);
    const untilMs = this.providerLimits.heldUntil(limit.provider) ?? limit.untilMs;
    if (was !== untilMs) {
      const until = new Date(untilMs).toISOString();
      console.warn(`[WorkerManager] ${limit.provider} login ${limit.status === 'rejected' ? 'rejected' : 'warned'} (${limit.kind}) — no new ${limit.provider} work until ${until}`);
      sessionLog(worker.id, 'warn', 'provider_limit_hold', `${limit.provider} ${limit.status} (${limit.kind}): no new ${limit.provider} work until ${until}`, worker.taskId);
    }
    this.noteProviderLimitOutcome();
    this.scheduleResumeAt(untilMs, 'provider limit reset');
    // `circuit_breaker` paused:true reads as every claim paused; only say so when both providers are held.
    // A runner with no Codex login of its own cannot start Codex work, so a held Claude login holds every claim:
    // pause the poll (running sessions are untouched) until the first hold lifts.
    // A provider the team's wall fallback covers is still startable: the claim brings its credential.
    if (this.providerLimits.allHeld(Date.now(), this.startableProviders().filter(p => !this.wallCover?.covers(p)))) {
      this.claimsPaused = true;
      this.claimsPausedUntil = Math.max(this.claimsPausedUntil, this.providerLimits.nextLift() ?? untilMs);
      // The global pause lifts at nextLift, which can precede this limit's reset.
      this.scheduleResumeAt(this.claimsPausedUntil, 'provider limit global pause');
      this.emit({ type: 'circuit_breaker', paused: true, pausedUntil: untilMs, reason: `${limit.provider} login at its limit (${limit.kind})` });
    } else {
      this.emit({ type: 'provider_limit', provider: limit.provider, pausedUntil: untilMs, kind: limit.kind });
    }
  }

  /** `buildd top` reads the runner's own holds as login walls on the last broad claim. */
  private noteProviderLimitOutcome(): void {
    const walls = this.providerLimits.report().map(w => ({ kind: 'runner_seat', backend: w.provider, resetsAt: w.resetsAt }));
    if (walls.length === 0) return;
    this.noteClaimOutcome(null, { at: Date.now(), reason: 'budget_exhausted', walls });
  }

  /**
   * Arm the resume timer for the soonest context pause still in force.
   *
   * Without this a context pause had no wake-up at all: the nudge that would
   * have restarted work is discarded while paused, and `task:updated` is
   * ignored by the Pusher subscriber — so recovery waited for the hourly
   * fallback poll. Safe to call on every pause; scheduleResumeAt is idempotent.
   */
  private scheduleContextWake(): void {
    const wakeAt = nextContextWake(this.contextBreaker.snapshot());
    if (wakeAt !== null) this.scheduleResumeAt(wakeAt, 'context pause expiry');
  }

  /**
   * Burn-loop guard for an auth failure on a spawned worker.
   *
   * A runner with neither local nor valid server credentials would otherwise
   * claim-then-fail forever. On an auth failure we:
   *   1. Invalidate the cached server credential for the worker's team, so a
   *      rotated/fixed credential is picked up promptly on the next claim
   *      rather than serving the cached-bad one.
   *   2. Pause the affected auth context via the per-context breaker (the
   *      account/tenant that failed), so other contexts keep claiming.
   *   3. Pause global claims with exponential backoff keyed to the count of
   *      consecutive auth failures, so polling backs off instead of hammering.
   *
   * Resumes after the backoff window (or when a credential change resets the
   * counter via a successful claim/completion).
   */
  private handleAuthFailure(workerId: string): void {
    const teamKey = this.workerTeamKeys.get(workerId);
    if (teamKey) {
      this.credCache.invalidate(teamKey);
      console.warn(`[WorkerManager] Auth failure — invalidated cached server credential for team ${teamKey}`);
    }

    // Pause the affected auth context so sibling contexts keep claiming.
    const ctx = this.workerAuthContexts.get(workerId) ?? DEFAULT_AUTH_CONTEXT;

    this.consecutiveAuthFailures++;
    const backoff = authBackoffMs(this.consecutiveAuthFailures);
    const until = Date.now() + backoff;
    this.contextBreaker.pause(ctx, until);

    // Also trip the global breaker: a runner with no valid credential at all
    // would keep claiming cross-context tasks and failing them identically.
    this.claimsPaused = true;
    this.claimsPausedUntil = Math.max(this.claimsPausedUntil, until);
    this.scheduleResumeAt(this.claimsPausedUntil, 'auth failure backoff');
    console.warn(`[WorkerManager] Circuit breaker: auth failure #${this.consecutiveAuthFailures} (context ${ctx}) — pausing claims ${Math.round(backoff / 1000)}s until ${new Date(until).toISOString()}`);
    this.emit({ type: 'circuit_breaker', paused: true, pausedUntil: until, reason: `Auth failure #${this.consecutiveAuthFailures} (${ctx})` });
  }

  /**
   * `byPerson`: a person chose this task for this runner (`c` in top, POST
   * /api/claim, a dashboard Start aimed at this runner), so a hold does not
   * stop it (R-34). A broadcast assignment is the runner choosing, and is held.
   */
  async claimAndStart(task: BuilddTask, opts: { byPerson?: boolean } = {}): Promise<LocalWorker | null> {
    if (!opts.byPerson && !this.config?.singleTask && claimsHeldByPerson()) {
      console.log(`[WorkerManager] On hold — not claiming task ${task.id}`);
      return null;
    }
    if (this.shuttingDown) {
      console.log(`[WorkerManager] Stopping — not claiming task ${task.id}`);
      return null;
    }
    if (getUpdateCanary()?.claimsHalted()) {
      console.log(`[WorkerManager] Update canary tripped — not claiming task ${task.id}`);
      return null;
    }
    if (claimsHaltedForUpdate()) {
      console.log(`[WorkerManager] Draining for update — not claiming task ${task.id}`);
      return null;
    }
    // The claim storm: a broadcast assignment the server just refused for a
    // reason that has not moved is not claimed again (claim-refusal-backoff.ts).
    if (!opts.byPerson && this.refusalBackoff.skip(task.id, Date.now())) return null;
    // Scoped breaker: if this task's auth context is paused (e.g. account OAuth
    // quota exhausted), skip without re-claiming — tenant tasks can still run.
    // pausedContextFor fails toward claiming when the payload carries no
    // `backend` (a server predating that field), so an unkeyable nudge is
    // attempted rather than silently dropped.
    const pausedCtx = pausedContextFor(this.contextBreaker, task);
    const coveredByFallback = (task.backend || 'claude') === 'claude' && this.wallCover.covers('claude')
      && pausedCtx?.key === 'account:claude';
    if (pausedCtx && !coveredByFallback) {
      const until = pausedCtx.until;
      console.log(`[WorkerManager] Context ${pausedCtx.key} paused (until ${until ? new Date(until).toISOString() : 'unknown'}) — skipping Pusher assignment for task ${task.id}`);
      claimLog({ event: 'claim_empty', slotsRequested: 1, workersClaimed: 0, taskId: task.id, diagnosticReason: 'context_paused' });
      this.noteClaimOutcome(task.id, { at: Date.now(), reason: 'context_paused', until: until ? new Date(until).toISOString() : null });
      // The discarded nudge was the only thing that would have restarted this
      // work; make sure something wakes us when the pause lifts.
      this.scheduleContextWake();
      return null;
    }

    // This runner's login is at its limit on the task's provider (provider-limit.ts).
    const taskProvider = providerOfBackend(task.backend);
    const providerUntil = this.wallCover.covers(taskProvider) ? null : this.providerLimits.heldUntil(taskProvider);
    if (providerUntil !== null) {
      console.log(`[WorkerManager] ${taskProvider} login at its limit until ${new Date(providerUntil).toISOString()} — not claiming task ${task.id}`);
      this.noteClaimOutcome(task.id, { at: Date.now(), reason: 'budget_exhausted', until: new Date(providerUntil).toISOString(), walls: [{ kind: 'runner_seat', backend: taskProvider, resetsAt: new Date(providerUntil).toISOString() }] });
      this.scheduleResumeAt(providerUntil, 'provider limit reset');
      return null;
    }

    // Warn if no credentials found (but let SDK handle actual auth)
    if (!this.hasCredentials && !this.config.serverless) {
      console.warn(`Model auth: ${describeModelAuthSource('none')} (the task fails unless its claim brings a credential)`);
    }

    // Claim from buildd first (pass taskId for targeted claiming). The claim
    // response carries the FULL task — including workspace.repo/name — whereas
    // the Pusher assignment payload is minimal and frequently omits
    // workspace.repo. Resolving from the minimal payload makes the resolver
    // fabricate a bogus 'project/unknown' directory (no origin/<branch>), so
    // worktree setup fails with "invalid reference: origin/<branch>". Resolve
    // from the full task instead — matching the polling path (claimPendingTasks).
    let claimResult: { workers: any[]; diagnostics?: any };
    try {
      claimResult = await this.handoff().track(() => this.buildd.claimTask(1, task.workspaceId, this.config.localUiUrl, task.id, advertisedRoleSlugs(this.environment), false, this.claimEnvironment(this.environment), { byPerson: !!opts.byPerson, claudeLoginId: this.claimLoginIdentity(), loginUse: this.claimLoginUse(), limitWalls: this.providerLimits.report() }));
    } catch (err: any) {
      const { status, reason } = parseClaimError(err);
      claimLog({ event: 'claim_rejected', slotsRequested: 1, workersClaimed: 0, taskId: task.id, status, reason });
      this.emit({ type: 'claim_rejected', taskId: task.id, status, reason });
      this.noteClaimOutcome(task.id, outcomeFromRefusal(status, reason, Date.now()));
      throw err;
    }
    const { workers: claimed, diagnostics } = claimResult;
    this.wallCover.note((claimResult as { wallFallback?: { claude?: boolean } }).wallFallback);
    const outcome: ClaimOutcome = claimed.length > 0 ? { at: Date.now(), reason: 'claimed' } : outcomeFromDiagnostics(diagnostics, Date.now());
    this.noteClaimOutcome(task.id, outcome);
    if (claimed.length > 0) this.refusalBackoff.clear(task.id);
    else this.refusalBackoff.refused(task.id, outcome.exclusion ?? outcome.reason, outcome.holderTaskId ?? null, outcome.at);
    if (claimed.length === 0) {
      const reason = diagnostics?.reason || 'unknown';
      claimLog({
        event: 'claim_empty',
        slotsRequested: 1,
        workersClaimed: 0,
        diagnosticReason: diagnostics?.reason,
        taskId: task.id,
        ...claimDiagnosticDetail(diagnostics),
        ...(diagnostics?.taskExclusion?.code ? { taskExclusion: diagnostics.taskExclusion.code } : {}),
      });
      console.log(`No tasks claimed (reason: ${reason}${diagnostics?.taskExclusion?.code ? `, excluded by ${diagnostics.taskExclusion.code}` : ''})`);
      throw Object.assign(
        new Error(`Server rejected claim for task "${task.title}" — ${reason === 'no_pending_tasks' ? 'task is no longer available (may already be claimed or completed)' : `reason: ${reason}`}`),
        {
          claimError: 'server_rejected' as const,
          claimReason: reason,
          // The specific gate that excluded this explicit taskId claim (e.g.
          // `mission_concurrent`, `path_overlap`), when the server named one —
          // finer-grained than `reason` and what classifyClaimFailure
          // (run-once.ts) uses to tell a temporary capacity defer from a
          // permanent refusal.
          claimTaskExclusionCode: diagnostics?.taskExclusion?.code,
          claimTaskExclusionDetail: diagnostics?.taskExclusion?.detail,
        },
      );
    }

    claimLog({ event: 'claim_success', slotsRequested: 1, workersClaimed: 1, taskId: task.id });

    const claimedWorker = claimed[0];
    try {
      return await this.startTargetedClaim(claimedWorker, task);
    } finally {
      this.handoff().settle(claimedWorker.id);
    }
  }

  private async startTargetedClaim(claimedWorker: any, task: BuilddTask): Promise<LocalWorker | null> {
    // Prefer claim response task data (full) over Pusher event task data
    // (minimal payload); resolve the workspace from the FULL task (see note
    // above). Same preparation as the poll path — one shared routine.
    const prepared = await this.prepareClaimedWorker(claimedWorker, task);
    if (prepared.kind === 'unresolvable') {
      if (prepared.githubThrottled) {
        throw Object.assign(
          new Error(`Workspace "${prepared.wsName}" could not be cloned${prepared.repoHint}: GitHub is rate limiting this runner (reported as an infrastructure failure)`),
          { claimError: 'github_throttled' as const },
        );
      }
      throw Object.assign(
        new Error(`Workspace "${prepared.wsName}" is not cloned locally${prepared.repoHint} — clone the repo first`),
        { claimError: 'workspace_not_found' as const },
      );
    }
    if (prepared.kind !== 'ready') return null; // unreachable: `task` is the fallback
    return this.startFromClaim(claimedWorker, prepared.task, prepared.cwd, prepared.role);
  }

  private async startFromClaim(
    claimedWorker: { id: string; branch?: string; task?: BuilddTask; serverApiKey?: string; modelEndpoint?: ClaimModelEndpoint; modelEndpointIgnored?: boolean; toolSearchDisabled?: boolean; githubCredentials?: { mode: 'scoped' | 'runner' }; claudeAiArtifacts?: ClaudeAiArtifactAccess; mcpSecrets?: Record<string, string>; mcpConnectors?: ResolvedMcpConnector[]; codexCredential?: { credentialType?: 'api_key'; apiKey?: string; expiresAt: Date | null }; roleConfig?: RoleConfig; roleInstructions?: RoleInstructions; roleEnvSecrets?: Record<string, string>; roleEnvMissing?: string[]; skillBundles?: SkillBundle[]; questionGate?: { experimentId: string; policyVersion: number; arm: 'control' | 'treatment'; maxPushbacks: number }; credentialDecision?: ClaimCredentialDecision },
    fullTask: BuilddTask,
    workspacePath: string,
    /** Role bundle; `overlay` = merge its .mcp.json into the session cwd once the worktree exists. */
    role?: { bundle: RoleBundle; overlay: boolean },
  ): Promise<LocalWorker | null> {

    // Refresh the runner heartbeat record immediately so the stale-workers cron
    // can't flag this worker dead due to a pre-existing stale/absent heartbeat.
    // Fire-and-forget — non-fatal if it fails.
    this.sendHeartbeat();

    // Use server-managed secrets (delivered inline during claim).
    //
    // These are ALWAYS captured when present — we must NOT gate them behind
    // `!this.hasCredentials`. A leftover/stale local credential (e.g. an
    // expired `~/.claude.json` oauthAccount or a `.credentials.json` from a
    // previous login) makes the local credential check report one even when
    // those creds are invalid; gating here silently dropped the valid
    // server-managed OAuth token and the worker spawned with broken local
    // auth, failing with `401 Invalid authentication credentials`.
    //
    // Precedence is enforced safely at injection time: the server-managed
    // values only fill an env var that isn't already explicitly set, so a
    // genuinely-configured ANTHROPIC_API_KEY / CLAUDE_CODE_OAUTH_TOKEN still
    // wins. Capturing them unconditionally just guarantees a working fallback.
    const fromClaim = selectServerCredentials(claimedWorker);
    const teamKey = teamKeyOf(fullTask);
    // A personal (or deliberately withheld) model credential is this worker's
    // alone: never written to the per-team cache, never filled from it, and an
    // auth failure on it says nothing about the team's credential. Read
    // defensively: an older server sends no credentialDecision at all.
    const workerScoped = isWorkerScopedCredential(claimedWorker.credentialDecision);
    if (!workerScoped) this.workerTeamKeys.set(claimedWorker.id, teamKey);

    // Populate/refresh the in-memory per-team cred cache from this claim's
    // payload (the common path — no extra endpoint needed).
    if (!workerScoped) {
      this.credCache.set(teamKey, {
        apiKey: fromClaim.serverApiKey,
      });
    }

    // Prefer the freshly-delivered claim credential; otherwise fall back to a
    // fresh cached entry for this team (e.g. the server didn't re-inject on this
    // particular claim but a valid one was delivered recently).
    let serverApiKey = fromClaim.serverApiKey;
    // A team agent model endpoint won the claim's ranking: it is the only model
    // credential for this worker, so no cached Anthropic credential is reused.
    if (!workerScoped && !serverApiKey && !claimedWorker.modelEndpoint) {
      const cached = this.credCache.get(teamKey);
      if (cached) {
        serverApiKey = cached.apiKey;
        console.log(`[Worker ${claimedWorker.id}] Using cached server-managed credential for team ${teamKey}`);
      }
    }
    if (serverApiKey) {
      console.log(`[Worker ${claimedWorker.id}] Using server-managed API key`);
    }

    // Sequential enforcement for Codex: at most 1 active Codex worker per workspace.
    // Codex uses a shared 5-hour plan window, so concurrent runs exhaust it quickly.
    //
    // Primary enforcement now lives at claim time (POST /api/workers/claim defers
    // with reason `codex_single_flight` before ever handing back a claimed worker),
    // so this should fire rarely. It stays as a backstop for the race the claim
    // route's in-memory, per-request tracking can't see: two concurrent claim
    // requests (this runner polling twice, or two runners) that each pass the
    // server-side check before either has actually claimed. Losing this backstop
    // would mean that race goes back to running two Codex workers on one 5-hour
    // window instead of costing one already-started worker.
    // On its own Codex login the runner's Codex share is its limit, not one per
    // workspace (spec 34a48877 R-17): the server counted it against the share.
    if (fullTask.backend === 'codex' && this.codexAuth === 'none') {
      const activeCodexWorker = Array.from(this.workers.values()).find(w =>
        w.workspaceId === fullTask.workspaceId &&
        w.taskBackend === 'codex' &&
        (w.status === 'working' || w.status === 'stale') &&
        w.id !== claimedWorker.id,
      );
      if (activeCodexWorker) {
        console.log(`[Worker ${claimedWorker.id}] Codex sequential enforcement: workspace ${fullTask.workspaceId} already has active codex worker ${activeCodexWorker.id} — deferring`);
        this.buildd.updateWorker(claimedWorker.id, {
          status: 'failed',
          error: `Deferred: another Codex worker (${activeCodexWorker.id}) is already active in this workspace`,
        }).catch(() => {});
        return null;
      }
    }

    // Create local worker
    const worker: LocalWorker = {
      id: claimedWorker.id,
      // Why it runs on this backend when the claim moved it (spec c7410e76 R-40, 34a48877 R-18).
      routedWhy: describeBackendRouting(fullTask.context, fullTask.backend)?.summary ?? null,
      taskId: fullTask.id,
      taskTitle: fullTask.title,
      taskDescription: fullTask.description,
      // What the run will use, named to the person who started it (ACP bridge's first message).
      roleName: claimedWorker.roleInstructions?.name?.trim() || claimedWorker.roleInstructions?.slug || fullTask.roleSlug || undefined,
      claimedModel: resolveSessionModel(fullTask.context, this.config.model)?.trim() || undefined,
      parentTaskId: fullTask.parentTaskId ?? null,
      missionId: fullTask.missionId ?? null,
      attemptKind: fullTask.ciRetryPrNumber != null && (fullTask.context as any)?.driftDiagnosis !== true ? 'ci'
        : fullTask.reviewerRetryPrNumber != null ? 'reviewer'
        : fullTask.conflictRetryPrNumber != null ? 'conflict' : null,
      taskMode: fullTask.mode,
      taskBackend: fullTask.backend || 'claude',
      workspaceId: fullTask.workspaceId,
      workspaceName: fullTask.workspace?.name || 'unknown',
      workspaceDataClass: fullTask.workspace?.dataClass ?? 'standard',
      branch: claimedWorker.branch,
      status: 'working',
      hasNewActivity: false,
      startedAt: Date.now(),
      lastActivity: Date.now(),
      milestones: [],
      currentAction: 'Starting...',
      commits: [],
      output: [],
      toolCalls: [],
      messages: [],
      checkpoints: [],
      subagentTasks: [],
      subagentTasksObservedCount: 0,
      checkpointEvents: new Set<CheckpointEventType>(),
      pendingMcpCalls: [],
      toolCounts: {},
      bashCommandCounts: emptyBashCommandCounts(),
      phaseText: null,
      phaseStart: null,
      phaseToolCount: 0,
      phaseTools: [],
    };

    // Attach server-managed credentials if redeemed
    if (serverApiKey) {
      worker.serverApiKey = serverApiKey;
    }
    if (claimedWorker.modelEndpoint) {
      worker.modelEndpoint = claimedWorker.modelEndpoint;
      console.log(`[Worker ${claimedWorker.id}] Received team agent model endpoint (${claimedWorker.modelEndpoint.kind})`);
    }
    if (claimedWorker.modelEndpointIgnored) worker.modelEndpointIgnored = true;
    if (claimedWorker.credentialDecision && typeof claimedWorker.credentialDecision === 'object') {
      // No secret in it; startSession reads runnerLocalAllowed from here.
      worker.credentialDecision = claimedWorker.credentialDecision;
      if (workerScoped) console.log(`[Worker ${claimedWorker.id}] Model credential scope: ${claimedWorker.credentialDecision.scope} (this worker only, not cached for the team)`);
    }
    if (claimedWorker.toolSearchDisabled) worker.toolSearchDisabled = true;
    if (claimedWorker.githubCredentials?.mode === 'scoped' || claimedWorker.githubCredentials?.mode === 'runner') {
      worker.githubCredentials = { mode: claimedWorker.githubCredentials.mode };
    }
    if (claimedWorker.mcpSecrets && Object.keys(claimedWorker.mcpSecrets).length > 0) {
      worker.mcpSecrets = claimedWorker.mcpSecrets;
      console.log(`[Worker ${claimedWorker.id}] Received ${Object.keys(claimedWorker.mcpSecrets).length} MCP credential secret(s): ${Object.keys(claimedWorker.mcpSecrets).join(', ')}`);
    }
    if (claimedWorker.questionGate) {
      worker.questionGate = claimedWorker.questionGate;
      console.log(`[Worker ${claimedWorker.id}] Question gate on: experiment ${claimedWorker.questionGate.experimentId} arm ${claimedWorker.questionGate.arm}`);
    }
    if (claimedWorker.mcpConnectors && claimedWorker.mcpConnectors.length > 0) {
      (worker as any).mcpConnectors = claimedWorker.mcpConnectors;
      console.log(`[Worker ${claimedWorker.id}] Received ${claimedWorker.mcpConnectors.length} MCP connector(s): ${claimedWorker.mcpConnectors.map(c => c.name).join(', ')}`);
    }
    if (claimedWorker.codexCredential) {
      worker.codexCredential = claimedWorker.codexCredential;
      console.log(`[Worker ${claimedWorker.id}] Received Codex credential for accountId=${claimedWorker.codexCredential.accountId}`);
    }
    if (role) worker.roleBundle = role.bundle;
    // The claim IS the payload; a resume in this process needs no re-fetch.
    worker.promptBundlesLoaded = true;
    if (claimedWorker.roleConfig) {
      worker.roleConfig = claimedWorker.roleConfig;
      console.log(`[Worker ${claimedWorker.id}] Received role config: ${claimedWorker.roleConfig.slug} (${claimedWorker.roleConfig.type})`);
    }
    // The persona rides the claim independently of the bundle — a seeded role
    // has one and no bundle at all. Both backends read it from here.
    if (claimedWorker.roleInstructions?.content) {
      worker.roleInstructions = claimedWorker.roleInstructions;
      console.log(`[Worker ${claimedWorker.id}] Received role persona: ${claimedWorker.roleInstructions.slug} (${claimedWorker.roleInstructions.content.length} chars)`);
    }
    if (claimedWorker.roleEnvSecrets && Object.keys(claimedWorker.roleEnvSecrets).length > 0) {
      worker.roleEnvSecrets = claimedWorker.roleEnvSecrets;
      console.log(`[Worker ${claimedWorker.id}] Received ${Object.keys(claimedWorker.roleEnvSecrets).length} role env secret(s): ${Object.keys(claimedWorker.roleEnvSecrets).join(', ')}`);
    }
    if (claimedWorker.roleEnvMissing && claimedWorker.roleEnvMissing.length > 0) {
      worker.roleEnvMissing = claimedWorker.roleEnvMissing;
    }
    if (claimedWorker.skillBundles && claimedWorker.skillBundles.length > 0) {
      worker.skillBundles = claimedWorker.skillBundles;
      console.log(`[Worker ${claimedWorker.id}] Received ${claimedWorker.skillBundles.length} skill bundle(s): ${claimedWorker.skillBundles.map(b => b.slug).join(', ')}`);
    }
    if (claimedWorker.claudeAiArtifacts) {
      worker.claudeAiArtifacts = claimedWorker.claudeAiArtifacts;
      console.log(`[Worker ${claimedWorker.id}] claude.ai artifact access: ${claimedWorker.claudeAiArtifacts}`);
    }
    if ((claimedWorker as any).degradedConnectors?.length) {
      worker.degradedConnectors = (claimedWorker as any).degradedConnectors;
    }

    this.workers.set(worker.id, worker);
    this.emit({ type: 'worker_update', worker });

    // Immediately persist new worker to disk
    storeSaveWorker(worker);

    // Subscribe to Pusher for commands
    this.pusherManager.subscribeToWorker(worker.id);

    // Register localUiUrl with server. AWAITED on purpose: this is the PATCH
    // that moves the row idle -> running. Firing it non-awaited let it overlap
    // the other startup PATCHes below (resume branch, error traces), whose own
    // writes then raced this one on the server's worker-row compare-and-swap.
    // Settling it first keeps the startup writes serialized.
    if (this.config.localUiUrl) {
      try {
        await this.buildd.updateWorker(worker.id, {
          localUiUrl: this.config.localUiUrl,
          status: 'running',
        });
      } catch (err) {
        console.error('Failed to register localUiUrl:', err);
      }
    }

    // Set up git worktree for isolation (if branching strategy is not 'none')
    // Skip worktree setup entirely for coordination workspaces (no repo)
    const hasRepo = !!fullTask.workspace?.repo;
    const gitConfig = fullTask.workspace?.gitConfig;
    const branchingStrategy = gitConfig?.branchingStrategy || 'feature';
    const defaultBranch = gitConfig?.defaultBranch || 'main';

    let sessionCwd = workspacePath;
    /** True once `git worktree add` has produced the session cwd. */
    let worktreeCreated = false;
    /** True when a worktree was required and `setupWorktree` returned null. */
    let worktreeSetupFailed = false;
    /** git's reason, when setupWorktree recorded one. */
    let worktreeSetupError: string | undefined;
    /** Set when a structural install fault must kill the session pre-budget. */
    let installBlock: string | undefined;
    /** Set when the resolved session cwd cannot host the task at all. */
    let startBlock: string | undefined;
    /** A conflict retry whose base merged cleanly once derived files were regenerated. */
    let derivedMerge: { result: DerivedMergeResult; baseRef: string } | undefined;
    if (hasRepo && branchingStrategy !== 'none' && claimedWorker.branch) {
      worker.currentAction = 'Setting up worktree...';
      this.emit({ type: 'worker_update', worker });

      // Until setupWorktree returns, the new tree (created before the
      // dependency install) is not on any worker record — mark the repo busy
      // so the terminal-worktree sweep cannot remove it mid-install.
      // `??=`: some harnesses build the manager with Object.create (no field initializers).
      const setupsInFlight = (this.worktreeSetupsInFlight ??= new Map());
      setupsInFlight.set(workspacePath, (setupsInFlight.get(workspacePath) ?? 0) + 1);
      let setupResult: Awaited<ReturnType<typeof setupWorktree>>;
      try {
        // The tolerant install for an undeclared repo runs inside setupWorktree,
        // long before cleanEnv exists. Hand it the same role env the agent will
        // get, so a private registry token mapped on the role reaches `bun
        // install` instead of only the host container env. (Declared repos
        // install in the provision gate, against cleanEnv itself.) Deliberately
        // role env only: LLM creds and connector bearers have no business in a
        // package manager's postinstall scripts.
        let installEnv: Record<string, string> | undefined;
        try {
          installEnv = (await this.resolveWorkerRoleEnv(worker)).resolved;
        } catch (err) {
          console.warn(`[Worker ${worker.id}] Could not resolve role env for install (continuing without): ${err instanceof Error ? err.message : String(err)}`);
        }
        if (isCloudExecutor(process.env) && process.env.BUILDD_WARM_HANDOVER === 'deps') await depsPrelude();
        setupResult = await setupWorktree(
          workspacePath,
          claimedWorker.branch,
          defaultBranch,
          worker.id,
          fullTask.context,
          // Live-worker view: a path another running session owns must never be
          // reclaimed, not even when its tree reads clean (committed-but-unpushed).
          this.workers,
          installEnv,
          // M1: lets a terminal prior attempt of this lineage give up the
          // resume branch (flag-gated; shadow logs only by default).
          {
            taskId: fullTask.id,
            parentTaskId: fullTask.parentTaskId ?? null,
            onHolderReleased: (holderId) => this.markWorktreeReleased(holderId, worker.id),
          },
          // Cloud: the install runs behind the agent session (deps-gate.ts).
          // A host runner installs inline, as before.
          {
            deferInstall: isCloudExecutor(process.env) && process.env.BUILDD_WARM_HANDOVER !== 'deps',
            // `buildd top` shows a starting agent's setup step in words.
            onStep: (words) => { worker.currentAction = words; this.emit({ type: 'worker_update', worker }); },
          },
        );
      } finally {
        // No await between here and `worker.worktreePath = ...` below, so the
        // ownership check never sees the path unrecorded and unreserved.
        gitOperations.releaseWorktreeReservation?.(worker.id);
        const n = (setupsInFlight.get(workspacePath) ?? 1) - 1;
        if (n > 0) setupsInFlight.set(workspacePath, n);
        else setupsInFlight.delete(workspacePath);
      }

      if (setupResult) {
        worker.worktreePath = setupResult.path;
        sessionCwd = setupResult.path;
        worktreeCreated = true;
        // The base this worktree was actually cut from. Carried on the worker
        // so later steps (git stats, the prompt, parking) read the ref the
        // worktree really uses instead of re-deriving it.
        worker.worktreeBaseRef = setupResult.base;
        worker.worktreeBaseSha = setupResult.baseSha;
        worker.resumedFrom = setupResult.resumed?.from;
        // The PR's base, which the path-claim sweep measures against. Read
        // after setup: a fallback to a fresh base has already cleared the
        // resume fields from the context.
        worker.prBaseRef = resolvePrBaseRef({
          task: fullTask,
          head: setupResult.branch,
          worktreeBase: setupResult.base,
          fallbacks: [gitConfig?.targetBranch, defaultBranch],
          worktreeFallback: setupResult.fallback ?? null,
        });
        // A narrow (cloud) clone holds the default branch and whatever setup
        // fetched; a PR base beyond those (a target branch, a stacked
        // predecessor) is fetched now, by name, so the path-claim sweep and the
        // PR diff measure against a real ref. A full clone: a no-op.
        const prBaseBranch = branchOfRemoteRef(worker.prBaseRef);
        if (prBaseBranch && worker.prBaseRef !== setupResult.base) {
          await ensureRemoteBranchAsync(workspacePath, prBaseBranch, { log: (m) => console.log(`[Worker ${worker.id}] ${m}`) });
        }
        // Resume and shared-branch collision recovery can both change the ref.
        // The server must acknowledge this actual branch before the agent starts
        // (see startWithPersistedBranch below), since create_pr derives its head
        // from workers.branch rather than the claim-time prediction.
        worker.branch = setupResult.branch;
        // Derived files (gitConfig.derivedFiles): drivers in this clone resolve
        // lockfiles and generated indexes by regenerating them, for the runner's
        // merges and the agent's alike. A conflict retry merges its base here,
        // before the agent starts, so a derived-only conflict needs no agent work
        // and a mixed one hands it only the real files. Best-effort throughout:
        // any failure leaves the branch as it was and the agent merges as before.
        const derivedRules = normalizeDerivedFiles(gitConfig?.derivedFiles);
        if (derivedRules.length > 0 || gitConfig?.mergiraf === true) {
          try {
            await registerMergeDrivers(setupResult.path, derivedRules, { mergiraf: gitConfig?.mergiraf === true });
            const plan = derivedRules.length > 0
              ? planPreMerge(fullTask.context, worker.prBaseRef, gitConfig?.targetBranch || defaultBranch)
              : null;
            if (plan) {
              const merged = await mergeBaseWithDerivedFiles(setupResult.path, plan.ref, derivedRules);
              console.log(`[Worker ${worker.id}] Pre-merged ${plan.ref} (${plan.kind}): ${merged.status}` +
                (merged.conflicted.length ? ` (${merged.conflicted.length} real conflict(s))` : '') +
                (merged.structurallyResolved.length ? ` (mergiraf resolved ${merged.structurallyResolved.length}: ${merged.structurallyResolved.join(', ')})` : '') +
                (merged.error ? ` — ${merged.error}` : ''));
              worker.derivedMergeNote = formatDerivedMergeNote(merged, plan.ref) ?? undefined;
              if (plan.mayFinishWithoutAgent && canFinishWithoutAgent(merged)) derivedMerge = { result: merged, baseRef: plan.ref };
              // Synced to the server, so the outcome (and what mergiraf did) is
              // readable from the task record without access to the runner's log.
              this.addMilestone(worker, { type: 'status', label: formatPreMergeMilestone(merged), ts: Date.now() });
            }
            // Agent merges are reported from here on: entries already in the
            // ledger (the pre-merge's, or a retained worktree's earlier session)
            // are not the agent's.
            worker.mergirafLedgerOffset = (await readMergirafLedgerAsync(setupResult.path, 0)).offset;
          } catch (err) {
            console.warn(`[Worker ${worker.id}] Derived-file merge drivers skipped: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
        // Fallback warning: the resume branch or the declared base was
        // missing/diverged — make it visible rather than silently starting
        // fresh. A missing MISSION INTEGRATION branch gets its own signature
        // (`mission_branch_unresolved`): it is not retry noise, it means every
        // task of that mission is landing on trunk.
        if (setupResult.fallback) {
          const { candidate, reason } = setupResult.fallback;
          const described = describeWorktreeFallback({
            candidate,
            reason,
            defaultBranch,
            integrationBase: missionIntegrationBase(fullTask.mission),
            missionId: fullTask.missionId ?? null,
          });
          console.warn(`[Worker ${worker.id}] ${described.label}`);
          this.addMilestone(worker, { type: 'status', label: described.label, ts: Date.now() });
          this.buildd.updateWorker(worker.id, {
            appendErrorTraces: [{
              pattern: described.pattern,
              excerpt: described.excerpt,
              source: 'git-operations',
            }],
          }).catch(() => {});
        }
        // Stale-base warning: the ref this worktree is cut from has drifted
        // far behind the default branch. Previously console.warn-only (docs/
        // design/mission-delivery-arc.md P5) — surfaced the same way as the
        // fallback warning above so it is visible on the dashboard and to
        // get_error_traces, not just in runner logs nobody tails.
        if (setupResult.staleBase) {
          const { ref, defaultBranch: staleDefault, commitsBehind } = setupResult.staleBase;
          const label = `Base "${ref}" is ${commitsBehind} commits behind origin/${staleDefault} — risk of merge conflicts or CI failures from unrelated upstream changes`;
          this.addMilestone(worker, { type: 'status', label, ts: Date.now() });
          this.buildd.updateWorker(worker.id, {
            appendErrorTraces: [{
              pattern: 'worktree_stale_base',
              excerpt: `${label}. Consider: git fetch origin && git rebase origin/${staleDefault}.`,
              source: 'git-operations',
            }],
          }).catch(() => {});
        }
        // Dependency install outcome (surfaceInstallOutcome). Cloud: the
        // install (and the cache restore it needs) runs behind the session;
        // its outcome is surfaced the same way when it lands, and a
        // structural failure then aborts the session instead of blocking its
        // start. Everywhere else: inline, before the session, as before.
        if (setupResult.deferredInstall) {
          const runInstall = setupResult.deferredInstall;
          const entry: DepsEntry = {
            job: new DepsJob(async () => { await depsPrelude(); return runInstall(); }),
            stats: { firstGatedToolAt: null, gateWaitMs: 0, holds: 0, denials: 0 },
          };
          depsJobs.set(worker, entry);
          this.addMilestone(worker, { type: 'status', label: 'Installing dependencies in the background', ts: Date.now() });
          void entry.job.promise.then((outcome) => {
            const block = this.surfaceInstallOutcome(worker, outcome);
            if (outcome.status === 'ok') {
              this.addMilestone(worker, { type: 'status', label: `Dependencies installed (${Math.round((Date.now() - entry.job.startedAt) / 1000)} s)`, ts: Date.now() });
            }
            if (!block) return;
            entry.block = block;
            // Not yet started: the start boundary below throws it instead.
            if (this.sessions?.has(worker.id)) void this.abort(worker.id, block);
          });
        } else {
          // A warm restore's cache extract may still be running (deferCache);
          // a declared manifest's provision gate installs from it.
          await depsPrelude();
          installBlock = this.surfaceInstallOutcome(worker, setupResult.install);
        }
        this.addMilestone(worker, { type: 'status', label: 'Worktree ready', ts: Date.now() });
      } else {
        // Worktree setup failed. This used to fall back to the base checkout,
        // which is the clone every other worker on this repo shares: no
        // filesystem isolation, commits landing on whatever the clone has
        // checked out. Fail the worker instead
        // — the claim is retryable, a silently shared clone is not recoverable.
        worktreeSetupFailed = true;
        worktreeSetupError = gitOperations.takeSetupWorktreeError?.(worker.id);
        console.warn(`[Worker ${worker.id}] Worktree setup failed for ${claimedWorker.branch} — failing the worker rather than running in the shared clone at ${workspacePath}`);
        this.addMilestone(worker, { type: 'status', label: 'Worktree setup failed — not running in the shared clone', ts: Date.now() });
      }
    }

    /**
     * A repo task must end up in a git checkout, full stop.
     *
     * The old cwd rule could hand one `~/.buildd/roles/<slug>` — not a git
     * directory, and with none of the task's code in it. `setupWorktree` then
     * failed, the fallback "used the repo" that was never a repo, and the agent
     * burned a full budget in an empty directory. Fail here instead, before any
     * budget is spent, with an error that names the directory.
     *
     * Only checked when git did NOT produce the cwd: a path `git worktree add`
     * just created is a checkout by construction.
     */
    if (hasRepo && !worktreeCreated && !existsSync(join(sessionCwd, '.git'))) {
      startBlock = `Session cwd is not a git checkout: ${sessionCwd} (workspace ${fullTask.workspace?.repo})`;
    } else if (worktreeSetupFailed) {
      startBlock = `Worktree setup failed for branch ${claimedWorker.branch} in ${workspacePath}; refusing to run in the shared clone` +
        (worktreeSetupError ? `: ${worktreeSetupError}` : '');
    }

    // Role overlay — AFTER worktree setup, against the session cwd.
    //
    // `git worktree add` only checks out tracked content, so role skills and
    // .mcp.json written into the base clone first never reached the directory
    // the agent actually runs in (and `settingSources: 'project'` reads from).
    if (role?.overlay && !startBlock) {
      try {
        await overlayRoleFiles(role.bundle, sessionCwd);
      } catch (err) {
        // Non-fatal: the persona still arrives via the system prompt. Visible
        // rather than silent, because missing skills change what the agent can do.
        const label = `Role file overlay failed: ${err instanceof Error ? err.message : String(err)}`;
        console.warn(`[Worker ${worker.id}] ${label}`);
        this.addMilestone(worker, { type: 'status', label, ts: Date.now() });
      }
    }

    // Pre-flight check: warn about missing MCP server env vars (non-blocking)
    const mcpJsonPath = join(sessionCwd, '.mcp.json');
    const { warnings } = checkMcpPreFlight(mcpJsonPath, process.env as Record<string, string | undefined>);
    for (const warning of warnings) {
      console.warn(`[Worker ${worker.id}] ${warning}`);
    }

    // NOTE: the provision gate (env-verify) runs inside startSession, once the
    // worker env (cleanEnv, with server creds + connector + role secrets injected)
    // is fully assembled — so env.required is checked against the values the agent
    // will actually see, not raw process.env. It still runs before the budget loop.

    // A lost branch PATCH used to leave the agent working on a different ref
    // from the server, making every legitimate create_pr attempt fail. Keep
    // this in the session-start error boundary so rejection also cleans up the
    // worktree and reports failure instead of launching an unusable session.
    const startWithPersistedBranch = async () => {
      // A host-level install fault (registry credentials, missing runtime)
      // blocks here, inside the error boundary, so it is reported and cleaned up
      // like any other session-start failure — with zero agent budget spent.
      if (installBlock) throw new Error(installBlock);
      const deps = depsJobs.get(worker);
      // Codex has no PreToolUse seam to gate on: it waits for the install here.
      if (deps && ((fullTask.backend || 'claude') === 'codex' || process.env.BUILDD_WARM_HANDOVER === 'deps')) await deps.job.promise;
      // A background install that already failed structurally blocks like an inline one.
      if (deps?.block) throw new Error(deps.block);
      // A cwd that cannot host the task blocks on the same rail, for the same
      // reason: reported, cleaned up, zero agent budget spent.
      if (startBlock) throw new Error(startBlock);
      if (worker.branch && worker.branch !== claimedWorker.branch) {
        for (let attempt = 1; attempt <= 3; attempt++) {
          const response = await this.buildd.updateWorker(worker.id, { branch: worker.branch }) as
            { branch?: string; abort?: boolean; conflict?: boolean; retryable?: boolean; reason?: string } | null;
          if (response?.abort) {
            throw new Error(`Checkout branch update aborted: ${response.reason || 'worker terminated'}`);
          }
          if (response?.conflict || response?.retryable) {
            if (response.retryable && attempt < 3) continue;
            throw new Error('Checkout branch could not be persisted due to a worker update conflict');
          }
          if (response?.branch !== worker.branch) {
            throw new Error('Server did not acknowledge the actual checkout branch; refusing to start with a stale worker branch');
          }
          break;
        }
        storeSaveWorker(worker);
      }
      // After the branch is persisted: the completion's PR lookup reads it.
      if (derivedMerge && await this.finishDerivedMergeWithoutAgent(worker, fullTask, sessionCwd, derivedMerge.result, derivedMerge.baseRef)) {
        return;
      }
      // A mission's criterion checks: the runner runs them all, no agent session.
      const criterionBatch = criterionBatchOf(fullTask.context);
      if (criterionBatch) {
        if (deps) await deps.job.promise;
        if (deps?.block) throw new Error(deps.block);
        await this.finishCriterionBatchWithoutAgent(worker, sessionCwd, criterionBatch);
        return;
      }
      await this.startSession(worker, sessionCwd, fullTask);
    };

    // Start SDK session (async, runs in background)
    startWithPersistedBranch().catch(err => {
      console.error(`[Worker ${worker.id}] Session failed to start:`, err);

      // Critical: notify server that session failed to start
      // Without this, worker stays "running" forever with 0 turns
      worker.status = 'error';
      worker.error = err instanceof Error ? err.message : 'Failed to start session';
      worker.currentAction = 'Session failed to start';
      worker.hasNewActivity = true;
      worker.completedAt = Date.now();

      this.buildd.updateWorker(worker.id, {
        status: 'failed',
        error: worker.error,
      }).catch(updateErr => {
        console.error(`[Worker ${worker.id}] Failed to report session start failure to server:`, updateErr);
      });
      this.recordCanaryOutcome(worker, fullTask.roleSlug);

      this.emit({ type: 'worker_update', worker });

      // Clean up worktree on session start failure — unless another live worker
      // has since taken this path (branch-keyed paths make that reachable).
      if (worker.worktreePath) {
        removeWorktreeIfUnowned({
          repoPath: workspacePath,
          worktreePath: worker.worktreePath,
          workerId: worker.id,
          workers: this.workers,
        }).catch(() => {});
      }
    });

    return worker;
  }

  // Resolve a pending permission request for a worker.
  // Called when the user clicks Allow, Always Allow, or Deny in the UI.
  resolvePermission(workerId: string, decision: 'allow' | 'allow_always' | 'deny'): boolean {
    const pending = this.pendingPermissionRequests.get(workerId);
    if (!pending) return false;

    this.pendingPermissionRequests.delete(workerId);
    const worker = this.workers.get(workerId);

    if (pending.resolvePayloadType === 'canUseTool') {
      // canUseTool callback path: resolve with PermissionResult (not hookSpecificOutput)
      if (decision === 'allow') {
        pending.resolve({ behavior: 'allow' });
      } else if (decision === 'allow_always') {
        pending.resolve({ behavior: 'allow', updatedPermissions: pending.suggestions });
      } else {
        pending.resolve({ behavior: 'deny', message: HUMAN_UI_DENIAL });
      }
    } else {
      // PermissionRequest hook path: resolve with hookSpecificOutput
      if (decision === 'allow') {
        pending.resolve({
          hookSpecificOutput: {
            hookEventName: 'PermissionRequest',
            decision: {
              behavior: 'allow',
              updatedInput: pending.toolInput,
            },
          },
        });
      } else if (decision === 'allow_always') {
        // Pass back the SDK's suggested permission updates so the session remembers
        pending.resolve({
          hookSpecificOutput: {
            hookEventName: 'PermissionRequest',
            decision: {
              behavior: 'allow',
              updatedInput: pending.toolInput,
              updatedPermissions: pending.suggestions,
            },
          },
        });
      } else {
        pending.resolve({
          hookSpecificOutput: {
            hookEventName: 'PermissionRequest',
            decision: {
              behavior: 'deny',
              message: HUMAN_UI_DENIAL,
            },
          },
        });
      }
    }

    // Clear waiting state
    if (worker) {
      worker.status = 'working';
      worker.waitingFor = undefined;
      worker.currentAction = decision === 'deny' ? 'Permission denied' : 'Resuming...';
      worker.hasNewActivity = true;
      worker.lastActivity = Date.now();
      this.buildd.updateWorker(worker.id, {
        status: 'running',
        currentAction: worker.currentAction,
        waitingFor: null,
      }).catch(() => {});
      storeSaveWorker(worker);
      this.emit({ type: 'worker_update', worker });
    }

    return true;
  }

  /**
   * Whether the agent's own `complete_task` call has already terminalized
   * this worker server-side — the race a closing-turn decision must check
   * before attempting one (giving a closing turn to a session that already
   * completed would waste a whole extra session for nothing).
   *
   * `worker.status === 'done'` is the fast local signal (set by the
   * `worker:completed` Pusher push), but that push can lag the SDK stream
   * finishing, so a `false` from the local check falls through to the same
   * remote read the post-loop catch block already uses for the identical
   * race on the failure side.
   */
  private async isAlreadyTerminalOnServer(worker: LocalWorker): Promise<boolean> {
    return (await this.remoteSessionState(worker)).workerTerminal;
  }

  /**
   * Same read as isAlreadyTerminalOnServer, plus whether the worker's TASK has
   * been cancelled server-side. A cancel's abort push is best-effort, so a
   * session can outlive its task; the MCP write fence then refuses the
   * agent's complete_task, which makes a closing turn pointless.
   */
  private async remoteSessionState(worker: LocalWorker): Promise<{ workerTerminal: boolean; taskCancelled: boolean }> {
    if (worker.status === 'done') return { workerTerminal: true, taskCancelled: false };
    try {
      const remote = await this.buildd.getWorkerRemote(worker.id);
      return {
        workerTerminal: remote?.status === 'completed' || remote?.status === 'failed',
        taskCancelled: remote?.task?.status === 'cancelled',
      };
    } catch {
      return { workerTerminal: false, taskCancelled: false };
    }
  }

  /**
   * End a worker whose task was cancelled under its running session. Not an
   * error: nothing about the work failed, the task simply stopped being
   * wanted. Local status is `done` (the runner has no `cancelled` state);
   * the server records it as exitCause `task_cancelled`.
   */
  private markCancelledUnderSession(worker: LocalWorker, detail: string): void {
    console.log(`[Worker ${worker.id}] Task was cancelled while the session was running — ${detail}`);
    sessionLog(worker.id, 'info', 'task_cancelled', detail, worker.taskId);
    this.addMilestone(worker, { type: 'status', label: 'Task cancelled on server', ts: Date.now() });
    worker.status = 'done';
    worker.currentAction = 'Cancelled';
    worker.hasNewActivity = true;
    worker.completedAt = worker.completedAt || Date.now();
  }

  /**
   * Build and send the 'failed' completion PATCH for a session that ended on
   * a thrown error — the shared tail of startSession's catch-all error
   * branch and its turn-budget closing-turn path when that has no resume id
   * to attempt with. Only ever called once a closing turn has been ruled out
   * entirely, hence the required `closingTurnOutcome`: 'declined' when this
   * IS (or followed) a closing-turn attempt that still didn't call
   * complete_task, `skipped:<reason>` when none was attempted at all.
   *
   * A budget/rate-limit wall or an infra-side spawn crash is a more specific,
   * more useful skip reason than a generic caller-supplied one — this method
   * upgrades to those automatically from the error text/stderr rather than
   * asking every call site to re-derive the same classification.
   */
  private async reportUnexpectedError(
    worker: LocalWorker,
    error: unknown,
    stderrCollector: SessionStderrCollector,
    spanPayload: Record<string, unknown>,
    closingTurnOutcome: 'declined' | `skipped:${string}`,
  ): Promise<void> {
    // The CLI's model-id rejection is only ever on stderr; the thrown error is
    // just the exit code. Name the id so the failure says what to fix.
    const modelRejection = stderrCollector.unrecognizedModel;
    const rawErrMsg = error instanceof Error ? error.message : 'Unknown error';
    const errMsg = modelRejection
      ? `[claude-code:unrecognized_model] ${JSON.stringify({ model: modelRejection.model })} — this runner's Claude Code does not recognise the model id (${rawErrMsg})`
      : rawErrMsg;
    const errStack = error instanceof Error ? error.stack : undefined;
    console.error(`Worker ${worker.id} error:`, error);
    sessionLog(worker.id, 'error', 'session_error', `${errMsg}${errStack ? '\n' + errStack : ''}`, worker.taskId);
    worker.status = 'error';
    worker.error = errMsg;
    worker.hasNewActivity = true;
    worker.completedAt = Date.now();
    // OAuth seat session caps ("You've hit your session limit") and Codex
    // quota walls ("You've hit your usage limit") are a usage exhaustion
    // just like a dollar budget — flag them so the server fails the task
    // over (Codex <-> Claude) / holds it until reset instead of hard-
    // failing. Shared with the web route's isBudgetExhaustionError and the
    // claim breaker's classifyClaimError so all three can't drift apart.
    // A per-session dollar cap (a backend's own maxBudgetUsd stop) is a task
    // failure, not a usage wall — carve it out before the wall check, whose
    // patterns also match the legacy "budget limit exceeded" wording.
    const isSessionBudgetCap = isSessionBudgetCapError(errMsg);
    const isBudgetError = !isSessionBudgetCap && isBudgetExhaustionError(errMsg);
    // Steering-delivery crash: the CLI rejected a malformed spawn invocation
    // (e.g. --session-id + --resume without --fork-session). This is an infra
    // failure — must not consume a task retry attempt.
    const isSteeringDeliveryCrash = stderrCollector.isSteeringDeliveryCrash;
    // Refused before spawn for want of any model credential: the machine's
    // setup, not the task. The server requeues it as an infra failure.
    const isModelAuthMissing = (error as { modelAuthMissing?: unknown })?.modelAuthMissing === true;
    // Refused at preflight by this runner's isolation record: nothing ran.
    const isIsolationRefused = (error as { isolationRefused?: unknown })?.isolationRefused === true;
    // Flush buffered CLI stderr into error traces so get_error_traces surfaces
    // them. Idempotent — a no-op when the eager stderr-callback flush already
    // staged this text and nothing new arrived since.
    flushStderrTrace(worker, stderrCollector);
    // A provision-gate block carries a stable failure classification — surface
    // it as structured resultMeta so the server/organizer can act on the code
    // (escalate a missing secret vs. retry a flaky readiness) rather than
    // regex-matching the free-text error.
    const provisionFailure = (error as { provisionFailure?: unknown })?.provisionFailure;
    // MCP pre-flight failures carry structured failure info for each failed
    // server — surface so the organizer can escalate a missing connector credential.
    const mcpPreflightFailures = (error as { mcpPreflightFailures?: McpPreflightFailure[] })?.mcpPreflightFailures;
    // Drain rather than read: worker-sync's periodic PATCH also ships
    // pendingErrorTraces, so leaving the buffer populated files the same
    // stderr twice in worker_error_traces.
    const terminalTraces = worker.pendingErrorTraces?.length ? worker.pendingErrorTraces : null;
    if (terminalTraces) worker.pendingErrorTraces = [];
    const resolvedOutcome = closingTurnOutcome === 'declined'
      ? closingTurnOutcome
      : isBudgetError ? ('skipped:rate_limit' as const)
      : isSessionBudgetCap ? ('skipped:session_budget_capped' as const)
      : isSteeringDeliveryCrash || isModelAuthMissing || isIsolationRefused ? ('skipped:infra_failure' as const)
      : closingTurnOutcome;
    // A usage/session-limit death leaves the agent's whole session in the
    // worktree, usually uncommitted. Save it before anything can remove the
    // tree, and say where it went in the error so the next attempt resumes.
    let recoveryRef: string | undefined;
    if (isBudgetError && worker.worktreePath && worker.branch && existsSync(worker.worktreePath)) {
      const cp = await checkpointWorktree({
        worktreePath: worker.worktreePath,
        branch: worker.branch,
        workerId: worker.id,
        reason: 'usage limit',
      });
      if (cp.kind === 'pushed' || cp.kind === 'archived') {
        recoveryRef = cp.ref;
        worker.recoveryRef = cp.ref;
        if (cp.kind === 'pushed') worker.commits.push({ sha: cp.sha, message: 'wip: checkpoint after usage limit' });
        worker.error = `${worker.error} [work preserved: ${cp.ref}]`;
        sessionLog(worker.id, 'info', 'recovery_checkpoint', `Preserved work at ${cp.ref}`, worker.taskId);
      } else if (cp.kind === 'failed') {
        // Quiet-loss risk: the tree stays (removal archives or refuses), but
        // nothing was written. Make that visible rather than silent.
        worker.error = `${worker.error} [work NOT checkpointed: ${cp.error}]`;
        sessionLog(worker.id, 'warn', 'recovery_checkpoint_failed', cp.error, worker.taskId);
      }
    }
    const errorPayload = {
      status: 'failed',
      error: worker.error,
      ...(recoveryRef && worker.commits.length > 0 && { lastCommitSha: worker.commits[worker.commits.length - 1].sha }),
      ...this.terminalAttributionPayload(worker),
      ...(isBudgetError && { budgetExhausted: true }),
      ...(isSessionBudgetCap && { sessionBudgetCapped: true }),
      ...(isSteeringDeliveryCrash && { steeringDelivery: true }),
      ...(isModelAuthMissing && { modelAuthMissing: true }),
      ...(isIsolationRefused && { isolationRefused: true }),
      ...(modelRejection && {
        unrecognizedModel: true,
        ...(modelRejection.model ? { rejectedModel: modelRejection.model } : {}),
      }),
      ...(terminalTraces ? { appendErrorTraces: terminalTraces } : {}),
      resultMeta: {
        ...(provisionFailure ? { provisionFailure } : {}),
        ...(mcpPreflightFailures ? { mcpPreflightFailures } : {}),
        ...(recoveryRef ? { recoveryRef } : {}),
        closingTurnOutcome: resolvedOutcome,
      },
      ...spanPayload,
    };
    const errorResult = await this.buildd.updateWorker(worker.id, errorPayload)
      .catch(err => { console.error(`[Worker ${worker.id}] Failed to sync error status:`, err); return null; }) as
      { abort?: boolean; actualStatus?: string } | null;
    if (errorResult?.abort === true) {
      await this.persistTerminalMetrics(worker, errorPayload, errorResult.actualStatus);
    }
  }

  /**
   * Re-send the measurement half of a terminal PATCH the server refused.
   *
   * Called whenever a terminal PATCH comes back `abort: true`, which is the
   * NORMAL outcome when the agent completed (or failed) the task itself through
   * the buildd MCP: the server terminalises the row, pushes worker:completed,
   * and the runner's PATCH arrives afterwards. Everything on it that is
   * measurement rather than state — resultMeta with the tool
   * histogram, tokens, cost, model, git stats, subagent spans — used to be lost
   * with the refused status write, and that cohort is the long-session one, so
   * every usage rollup was biased toward short sessions.
   *
   * Retries once on a retryable conflict. The server's write is a CAS on the
   * status it read, so a row moving underneath us returns
   * `{conflict: true, retryable: true}` with NOTHING written — treating that as
   * success would make the one log line an operator greps to confirm this fix
   * report a dropped write.
   *
   * Never throws: this is bookkeeping about a session that is already over.
   */
  private async persistTerminalMetrics(
    worker: LocalWorker,
    terminalPayload: Record<string, unknown>,
    actualStatus?: string,
  ): Promise<void> {
    const payload = metricsOnlyPayload(terminalPayload);
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const res = await this.buildd.updateWorker(worker.id, payload) as
          { abort?: boolean; conflict?: boolean; retryable?: boolean; reason?: string; updated?: string[] } | null | undefined;
        if (res?.abort === true) {
          // The server itself terminated this worker (expiry / reassign / takeover).
          // Its late report does not describe the outcome that was recorded.
          console.warn(`[Worker ${worker.id}] Terminal metrics rejected by server: ${res.reason || 'unknown'}`);
          return;
        }
        if (res?.retryable === true) {
          if (attempt < 2) continue;
          console.warn(`[Worker ${worker.id}] Terminal metrics lost to contention after ${attempt} attempts — resultMeta NOT persisted`);
          return;
        }
        console.log(
          `[Worker ${worker.id}] Completion already recorded server-side (${actualStatus || 'terminal'})`
          + ` — terminal metrics persisted (${(res?.updated ?? []).length} field(s))`,
        );
        return;
      } catch (err) {
        console.warn(`[Worker ${worker.id}] Failed to persist terminal metrics: ${err instanceof Error ? err.message : 'unknown'}`);
        return;
      }
    }
  }

  /**
   * Report a server refusal as a refusal, not a crash.
   *
   * Two things this has to get right:
   *
   * 1. **`error` carries the SERVER'S OWN MESSAGE**, never
   *    `API error: <status> - <json>`. The server already wrote a gate_events
   *    row whose `reason` went through normalizeErrorSignature; reusing the
   *    same prose puts the worker row in that same cluster instead of minting
   *    a blob that clusters with nothing.
   *
   * 2. **The flags are a report, not a decision.** The runner holds no retry
   *    counter — chargeability is derived server-side from `exit_cause` — so
   *    all this does is say which kind of refusal happened and let
   *    classifyReportedFailure decide. `serverRefused` is also what makes the
   *    terminal record read 'refused' instead of 'failed'.
   *
   * Deliberately NOT here: re-sending the refused completion's measurement as
   * a metrics-only PATCH. The route salvages it at the refusal site —
   * `persistRejectedCompletionPayload` calls `applyMetricsOnlyPatch` on the
   * body it is already holding, before returning the 400 — so a second round
   * trip from here would write the same numbers twice for the one cohort that
   * has them. For every other refusal (a dead credential, a missing row, a
   * rate limit) the salvage PATCH would be refused by the same endpoint for
   * the same reason the completion was, so it buys nothing there either.
   */
  private async reportServerRefusal(
    worker: LocalWorker,
    refusal: ServerRefusalError,
  ): Promise<void> {
    const label = refusal.gate ?? `HTTP ${refusal.status}`;
    console.warn(`[Worker ${worker.id}] Server refused ${refusal.method} ${refusal.endpoint} (${label}): ${refusal.message}`);
    // A distinct event name from session_error, so a /tmp/buildd.log grep can
    // separate "we refused it" from "it crashed" — two different triages.
    sessionLog(worker.id, 'warn', 'server_refusal', `${label}: ${refusal.message}`, worker.taskId);
    this.addMilestone(worker, { type: 'status', label: `Server refused completion: ${label}`, ts: Date.now() });
    this.addCheckpoint(worker, CheckpointEvent.TASK_ERROR);

    worker.status = 'error';
    worker.error = refusal.message;
    worker.hasNewActivity = true;
    worker.completedAt = Date.now();

    const failSpans = buildSubagentSpans(worker.subagentTasks);
    // S30 (workflow-state-kernel.md §6.6): the output gate refused a session
    // that ran — its work is not on GitHub, which is not the work failing.
    const handOff = isHandOffRefusal(refusal)
      ? handOffUnproven(
        await collectGitStats(this.sessions.get(worker.id)?.cwd, worker.id, worker.commits.length, worker.worktreeBaseRef, worker.worktreeBaseSha),
        worker.commits.length,
      )
      : null;
    await this.buildd.updateWorker(worker.id, {
      status: 'failed',
      error: refusal.message,
      ...(handOff ?? {}),
      serverRefused: true,
      refusal: {
        status: refusal.status,
        method: refusal.method,
        endpoint: refusal.endpoint,
        ...(refusal.gate ? { gate: refusal.gate } : {}),
        ...(refusal.hint ? { hint: refusal.hint } : {}),
      },
      ...this.terminalAttributionPayload(worker),
      ...(failSpans.length > 0 ? { subagentSpans: failSpans } : {}),
      subagentSpansObserved: worker.subagentTasksObservedCount ?? 0,
      backgroundAgentMs: computeBackgroundAgentMs(failSpans),
    }).catch(err => {
      console.error(`[Worker ${worker.id}] Failed to report server refusal:`, err);
    });

    this.emit({ type: 'worker_update', worker });
    storeSaveWorker(worker);
  }

  /**
   * Park an AskUserQuestion: waiting state, milestone, the server's
   * waiting_input row (with the question brief), and under inputAsRetry the
   * session abort. Called from handleMessage, or for a gated worker from the
   * PreToolUse hook once the question gate let the question through.
   */
  async parkQuestion(worker: LocalWorker, input: Record<string, unknown>, toolUseId?: string, gateReply?: QuestionGateReply): Promise<void> {
    const questions = input.questions as Array<{ question: string; header?: string }> | undefined;
    const firstQuestion = questions?.[0];
    const questionText = firstQuestion?.question || 'Awaiting input';
    console.log(`[Worker ${worker.id}] AskUserQuestion detected — toolUseId=${toolUseId}, question="${questionText.slice(0, 60)}"`);
    const question = gateTagged(questionFromToolInput(worker, input, toolUseId), gateReply);
    worker.waitingFor = question;
    worker.currentAction = questionHeader(input) || 'Question';
    this.addMilestone(worker, { type: 'status', label: `Question: ${questionHeader(input) || 'Awaiting input'}`, ts: Date.now() });

    if (this.config.inputAsRetry !== false) {
      // inputAsRetry mode: snapshot state, sync notification, then abort.
      // The retry/loop system will create a follow-up task with the user's answer.
      console.log(`[Worker ${worker.id}] inputAsRetry: aborting session — question="${questionText.slice(0, 60)}"`);
      worker.error = `needs_input: ${questionText}`;
      // Persist waitingFor on the worker so the post-loop cleanup
      // re-sends it with the failed update (defense in depth — if the
      // waiting_input update below races and loses, the cleanup still
      // carries the structured question to the server).
      const parked = { ...question };
      delete parked.toolUseId;
      worker.waitingFor = parked;
      // Await the waiting_input sync — fire-and-forget races against
      // the cleanup's status=failed update and the server then 409s
      // this one as "worker already terminated", dropping waitingFor.
      try {
        await this.buildd.updateWorker(worker.id, {
          status: 'waiting_input',
          currentAction: worker.currentAction,
          waitingFor: questionPayload(question) as any,
        });
      } catch (err) {
        console.warn(`[Worker ${worker.id}] waiting_input sync failed:`, err);
      }
      storeSaveWorker(worker);
      // Abort the subprocess — the post-loop cleanup will detect worker.error
      // and mark the worker as failed with the needs_input context.
      const session = this.sessions.get(worker.id);
      if (session) {
        session.abortController.abort();
      }
    } else {
      // Default mode: block and wait for user input via the debug UI
      worker.status = 'waiting';
      this.buildd.updateWorker(worker.id, {
        status: 'waiting_input',
        currentAction: worker.currentAction,
        waitingFor: questionPayload(question) as any,
      }).catch(() => {});
      storeSaveWorker(worker);
    }
  }

  /**
   * Park a `needs_input` abort as `waiting_input` instead of reporting it as a
   * failure. Shared by two call sites that both see this same abort: the
   * natural post-loop path (the query loop breaks cleanly after
   * `AskUserQuestion` sets `worker.status = 'waiting'`) and the thrown-AbortError
   * path (`session.abortController.abort()` makes the SDK's async generator
   * throw, which skips the post-loop path entirely and lands in the outer
   * catch). The first fix here (see docs/specs/human-in-the-loop-protocol.md)
   * only handled the post-loop path; the thrown path is the one that actually
   * fires for the AskUserQuestion abort, since abort() always makes the
   * in-flight `for await` throw before control ever reaches post-loop cleanup.
   */
  private async parkNeedsInputAbort(worker: LocalWorker): Promise<void> {
    console.log(`[Worker ${worker.id}] inputAsRetry: parking as waiting_input — ${worker.error}`);
    sessionLog(worker.id, 'info', 'input_as_retry', worker.error || 'needs_input', worker.taskId);
    // No TASK_ERROR checkpoint: a parked question or a pause is not a failure,
    // and a "Task failed" milestone right after "Paused" read as one.
    const gitStats = await collectGitStats(this.sessions.get(worker.id)?.cwd, worker.id, worker.commits.length, worker.worktreeBaseRef, worker.worktreeBaseSha);
    // Mirrors the sibling non-abort branch's local 'waiting' state — the
    // session is gone here, but 'waiting' + no live session is already a
    // recognized local state elsewhere in this file.
    worker.status = 'waiting';
    worker.currentAction = worker.waitingFor?.type === 'pause' ? 'Paused' : 'Needs input';
    worker.hasNewActivity = true;
    // Not terminal — no completedAt. The worker is still open.
    // Re-send waitingFor so the dashboard can render the answer UI even
    // if the earlier sync got 409'd.
    await this.buildd.updateWorker(worker.id, {
      status: 'waiting_input',
      error: worker.error,
      milestones: worker.milestones,
      ...(worker.waitingFor ? { waitingFor: worker.waitingFor as any } : {}),
      ...gitStats,
    });
    this.emit({ type: 'worker_update', worker });
    storeSaveWorker(worker);
  }

  /**
   * Replay the agent's own complete_task after it failed on the transport
   * (completion-replay.ts). `landed` sends the session down the ordinary
   * completed path, which already handles a worker the server terminalised
   * first; anything else leaves the existing session-end handling to decide.
   */
  private async replayAgentCompletion(worker: LocalWorker): Promise<CompletionReplayOutcome> {
    const attempt = worker.lastCompleteTaskAttempt;
    if (!attempt) return 'unreachable';
    const { outcome, sends } = await replayCompletion({
      remoteStatus: async () => {
        try { return (await this.buildd.getWorkerRemote(worker.id))?.status ?? null; } catch { return null; }
      },
      send: payload => this.buildd.updateWorker(worker.id, payload as Parameters<BuilddClient['updateWorker']>[1]),
      sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    }, attempt.params);
    sessionLog(worker.id, outcome === 'landed' ? 'info' : 'warn', 'completion_replay', `outcome=${outcome} sends=${sends}`, worker.taskId);
    if (outcome === 'landed') {
      this.addMilestone(worker, { type: 'status', label: sends > 0 ? 'complete_task failed on the connection — the runner delivered it' : 'complete_task had landed despite the connection error', ts: Date.now() });
    }
    // Spent either way: a later branch must not replay it again.
    worker.lastCompleteTaskAttempt = { ...attempt, transientFailure: false };
    return outcome;
  }

  /**
   * Give a session ending without delivering one more bounded turn, with
   * label-specific text (session-end-classification.ts) instead of PR
   * #3143's one generic nudge. Records the push (label, text, timestamp) on
   * the worker BEFORE resuming, so the sequence is reconstructable even if
   * the resumed turn itself throws or never reaches a completion PATCH.
   */
  private async pushSessionEnd(
    worker: LocalWorker,
    cwd: string,
    task: BuilddTask,
    label: SessionEndLabel,
    text: string,
    resumeId: string,
    carriedStructuredOutput?: Record<string, unknown>,
  ): Promise<void> {
    worker.sessionEndPushCount = (worker.sessionEndPushCount ?? 0) + 1;
    worker.sessionEndPushes = [...(worker.sessionEndPushes ?? []), { label, at: Date.now(), text }];
    sessionLog(worker.id, 'info', 'session_end_push', `label=${label} count=${worker.sessionEndPushCount} resume=${resumeId}`, worker.taskId);
    this.addMilestone(worker, { type: 'status', label: `Session ended with nothing delivered (${label}) — one more turn`, ts: Date.now() });
    const pushTask: BuilddTask = { ...task, description: text };
    await this.startSession(worker, cwd, pushTask, resumeId, true, carriedStructuredOutput);
    // The nested call owns this worker's whole completion lifecycle from
    // here, exactly as with an ordinary closing turn.
  }

  /**
   * Park with the classified reason recorded and visible on the task page —
   * reusing the same `waitingFor`/`waiting_input` surface a live
   * `AskUserQuestion` already renders, so no new UI is needed. `disposition`
   * 'hold' tags it the same way the Jev gate tags a live held question (the
   * server parks it without a notification until its deadline; see
   * apps/web/src/lib/question-hold.ts).
   */
  private async parkSessionEnd(
    worker: LocalWorker,
    label: SessionEndLabel,
    disposition: 'ask' | 'hold',
    note: string,
    gateReply?: QuestionGateReply,
  ): Promise<void> {
    sessionLog(worker.id, 'info', 'session_end_park', `label=${label} disposition=${gateReply?.disposition ?? disposition}`, worker.taskId);
    const base: WaitingFor = {
      type: 'question',
      prompt: 'Ended with nothing delivered',
      context: `${SESSION_END_LABEL_TEXT[label]}. ${note}`.trim(),
    };
    // The gate's own disposition when it answered (so a recovered blocker is
    // not admitted to Needs You); with no reply the server re-checks the park.
    const question: WaitingFor = gateReply
      ? gateTagged(base, gateReply)
      : disposition === 'hold' ? { ...base, disposition: 'hold', holdReason: note } : base;
    worker.waitingFor = question;
    worker.status = 'waiting';
    // A recovered park waits on its repair task, not on a person.
    worker.currentAction = question.disposition === 'recovered' ? 'Waiting on a platform repair' : 'Needs a person';
    worker.hasNewActivity = true;
    this.addMilestone(worker, { type: 'status', label: `Parked — ${label}`, ts: Date.now() });
    await this.buildd.updateWorker(worker.id, {
      status: 'waiting_input',
      currentAction: worker.currentAction,
      milestones: worker.milestones,
      waitingFor: questionPayload(question) as any,
    }).catch(() => {});
    this.emit({ type: 'worker_update', worker });
    storeSaveWorker(worker);
  }

  /**
   * Route a `genuinely_blocked` session end through the same Jev decide/
   * hold/ask question gate a live `AskUserQuestion` goes through
   * (`@buildd/core/question-gate`, `POST /api/workers/[id]/question-check`) —
   * there is no live question here (the agent never called
   * `AskUserQuestion`), so this asks on the agent's behalf whether to retry,
   * fail, or hand it to a person. Only a `decide` on one of the two offered
   * options ever avoids a human-facing park; every other reply (`hold`,
   * `ask`, a hard rail, or any failure) fails open to one — never throws.
   */
  private async routeGenuinelyBlocked(
    worker: LocalWorker,
    task: BuilddTask,
  ): Promise<
    | { action: 'retry' | 'fail'; text: string }
    | { action: 'park'; disposition: 'ask' | 'hold'; text: string; reply?: QuestionGateReply }
  > {
    const diagnosis = (worker.lastAssistantMessage || '').trim().slice(0, 300);
    const input = genuinelyBlockedQuestionInput(diagnosis || undefined);
    const question = questionFromToolInput(worker, input);
    let reply: QuestionGateReply;
    try {
      reply = await this.buildd.checkQuestion(
        worker.id,
        { question: questionPayload(question), priorPushbacks: 0 },
        QUESTION_GATE_RUNNER_TIMEOUT_MS,
      );
    } catch {
      return { action: 'park', disposition: 'ask', text: 'Could not reach the decision gate for this; a person should look at it.' };
    }
    sessionLog(worker.id, 'info', 'genuinely_blocked_gate', `verdict=${reply.verdict} outcome=${reply.outcome}`, task.id);

    if (reply.verdict === 'decide' && reply.decision) {
      if (reply.decision.label === GENUINELY_BLOCKED_RETRY_OPTION) {
        return {
          action: 'retry',
          text: reply.reason || 'Jev decided you should take one more shot at this. Deliver now, or call complete_task.',
        };
      }
      if (reply.decision.label === GENUINELY_BLOCKED_FAIL_OPTION) {
        return { action: 'fail', text: reply.reason || '' };
      }
    }
    // Any other reply (hard rail, ask, hold, max_pushbacks, sensitive, off,
    // error, or a `decide` on neither offered option) fails open to a
    // human-facing park — the only gate reply this mechanism ever treats as
    // "apply the decision without a person" is an actual `decide` on one of
    // the two options above. A `recovered` reply still parks, but tagged
    // with its repair task (`gateTagged`), so it never reaches Needs You.
    return {
      action: 'park',
      disposition: reply.disposition === 'hold' ? 'hold' : 'ask',
      reply,
      text: reply.reason || (reply.disposition === 'hold' ? 'Held: not urgent enough to interrupt anyone.' : 'Needs a person.'),
    };
  }

  /**
   * @param isClosingTurn Set only by the recursive self-call from this same
   * method's post-loop logic: this invocation IS a session's one bounded
   * closing turn (see CLOSING_TURN_INSTRUCTION), not a fresh dispatch or an
   * ordinary follow-up resume. Gates two things: the closing-turn decision
   * itself never fires twice (no recursion past depth 1), and maxTurns is
   * forced to CLOSING_TURN_MAX_TURNS regardless of the task/workspace cap.
   * @param carriedStructuredOutput Closing turn only: the structured output
   * the main session already produced, so the closing turn's completion
   * payload still carries it even if the resumed turn emits none.
   */
  /**
   * The role's env (secret labels → values). One resolver for both consumers —
   * the worktree dependency install and the agent's cleanEnv — so the install
   * can never see a different set of secrets from the agent.
   *
   * Two sources, merged: the local env-mapping.json resolved against process
   * env (file-based, requires a packaged `roleConfig` bundle — today always
   * empty, see roles.ts), and `roleEnvSecrets`/`roleEnvMissing` delivered
   * inline at claim time against the `secrets` table (role-env-injection.ts on
   * the server). The claim-delivered source is independent of `roleConfig` so
   * an MCP-registered role with no R2 bundle still gets its declared vars.
   */
  /**
   * Re-fetch a restored worker's role and skill payload (see
   * session-prompt-bundles.ts). Fail-open: a session that cannot get it back
   * resumes without, with a visible milestone, and the next resume retries.
   */
  private async ensurePromptBundles(worker: LocalWorker): Promise<void> {
    const outcome = await rehydratePromptBundles(worker, {
      fetchPromptBundles: (id) => this.buildd.getWorkerPromptBundles(id),
    });
    if (outcome.kind === 'restored') {
      const parts = [
        outcome.skills.length ? `${outcome.skills.length} skill(s)` : '',
        outcome.role ? `role ${outcome.role}` : '',
      ].filter(Boolean);
      if (parts.length) {
        console.log(`[Worker ${worker.id}] Restored prompt bundles for resume: ${parts.join(', ')}`);
        this.addMilestone(worker, { type: 'status', label: `Resume: restored ${parts.join(', ')}`, ts: Date.now() });
      }
    } else if (outcome.kind === 'failed') {
      console.warn(`[Worker ${worker.id}] Could not restore role/skills for resume: ${outcome.reason}`);
      this.addMilestone(worker, { type: 'status', label: 'Resume: role/skills unavailable, continuing without', ts: Date.now() });
    }
  }

  private async resolveWorkerRoleEnv(worker: Pick<LocalWorker, 'roleBundle' | 'roleEnvSecrets' | 'roleEnvMissing'>): Promise<{ resolved: Record<string, string>; missing: string[] }> {
    const fileBased = worker.roleBundle
      ? resolveRoleEnvMapping(worker.roleBundle.envMapping, process.env as Record<string, string>)
      : { resolved: {}, missing: [] };
    // Role env lands in the agent's env (and the install env). The file-based
    // mapping reads the runner's own process.env, so a label naming the
    // runner's key variable would hand the agent that key; drop any value equal
    // to the runner key, whatever the label or source.
    const { env: resolved, dropped } = withoutRunnerKeyValues(
      { ...fileBased.resolved, ...(worker.roleEnvSecrets ?? {}) },
      this.config.apiKey,
    );
    if (dropped.length > 0) {
      console.warn(`[roles] role env ${dropped.join(', ')} not given to the agent: the value is this runner's own key`);
    }
    return {
      resolved,
      missing: [...fileBased.missing, ...(worker.roleEnvMissing ?? []), ...dropped],
    };
  }

  private async startSession(worker: LocalWorker, cwd: string, task: BuilddTask, resumeSessionId?: string, isClosingTurn = false, carriedStructuredOutput?: Record<string, unknown>) {
    sessionLog(worker.id, 'info', 'session_start', `mode=${task.mode || 'execution'} resume=${!!resumeSessionId}${isClosingTurn ? ' closingTurn=true' : ''} cwd=${cwd}`, task.id);
    worker.sessionCwd = cwd;
    const isSensitive = worker.workspaceDataClass === 'sensitive';
    if (isSensitive) activateRedaction();

    const inputStream = new MessageStream();
    const abortController = new AbortController();

    // Resolve the original repo path (for worktree cleanup).
    // When using worktrees, cwd is inside <repoPath>/.buildd-worktrees/<branch>/
    const worktreeMarker = `${join('.buildd-worktrees', '')}`;
    const worktreeIdx = cwd.indexOf(worktreeMarker);
    const repoPath = worktreeIdx > 0 ? cwd.substring(0, worktreeIdx) : cwd;

    // Fresh session ID per invocation so that bwrap retries (which call startSession
    // again on the same worker object) never present an already-registered session
    // ID to the Claude CLI. The CLI rejects duplicate IDs with exit code 1.
    const invocationSessionId = crypto.randomUUID();

    // Store session state for sendMessage and abort
    const generation = ++this.sessionGeneration;
    this.sessions.set(worker.id, { inputStream, abortController, cwd, repoPath, generation, sessionId: invocationSessionId });
    // A background install can fail structurally between the start check and
    // this registration; after it, the install's own handler aborts the session.
    const depsBlock = depsJobs.get(worker)?.block;
    if (depsBlock) {
      this.sessions.delete(worker.id);
      throw new Error(depsBlock);
    }

    // The agent's buildd MCP auth: a per-task token minted for this session
    // (fresh start, resume and follow-up all pass through here), falling back
    // to the runner key on any failure. Only the agent's buildd MCP entry uses
    // it — every runner-side call keeps this.config.apiKey. Never persisted:
    // it lives in this local and in the per-worker redactor below. Minted
    // after the session is registered, so a message arriving meanwhile finds it.
    const agentBuilddAuth = await resolveAgentBuilddAuth({
      runnerKey: this.config.apiKey,
      taskId: task.id,
      // Organizer / planning / heartbeat sessions ask for an admin-level
      // token confined to their own mission; refused, they keep the key.
      orchestration: isOrchestrationTask(task),
      // Roles whose deliverable is itself an admin action (consolidator).
      adminRole: usesAdminBuilddActions(task),
      info: line => console.log(`[Worker ${worker.id}] ${line}`),
      mint: typeof (this.buildd as any).mintTaskToken === 'function'
        ? (taskId, ttlMs, signal, level) => (this.buildd as any).mintTaskToken(taskId, ttlMs, signal, level)
        : undefined,
      warn: line => console.warn(`[Worker ${worker.id}] ${line}`),
    });
    const agentBuilddToken = agentBuilddAuth.token;
    if (agentBuilddAuth.source === 'task-token') {
      sessionLog(worker.id, 'info', 'agent_buildd_auth', agentBuilddAuth.level === 'admin' ? 'source=task-token level=admin' : 'source=task-token', task.id);
    } else if (agentBuilddAuth.reason === 'orchestration-role' || agentBuilddAuth.reason === 'admin-role') {
      sessionLog(worker.id, 'info', 'agent_buildd_auth', `source=runner-key reason=${agentBuilddAuth.reason}`, task.id);
    } else if (agentBuilddAuth.source === 'none') {
      sessionLog(worker.id, 'warn', 'agent_buildd_auth', `source=none reason=${agentBuilddAuth.reason}`, task.id);
    } else if (agentBuilddAuth.reason === 'mint-failed') {
      sessionLog(worker.id, 'warn', 'agent_buildd_auth', `source=runner-key reason=${agentBuilddAuth.detail ?? 'unknown'}`, task.id);
    }

    // Build a secret redactor for this worker from the BUILDD_API_KEY and every
    // claim-delivered secret channel (mcpSecrets, roleEnvSecrets, agent-backend
    // credentials — see buildWorkerSecretValues). Applies to milestones,
    // currentAction, error traces, evidence bodies and the history archive.
    const secretValues = [
      ...buildWorkerSecretValues(
        this.config.apiKey,
        worker,
        agentBuilddAuth.source === 'task-token' ? agentBuilddToken : undefined,
      ),
      // The machine's own model credentials the agent env may carry (a host
      // seat token, operator API keys): exact-value redacted like a claim secret.
      ...hostModelCredentialValues(),
    ];
    const redactWorkerSecrets = createSecretRedactor(secretValues);
    this.secretRedactors.set(worker.id, redactWorkerSecrets);
    // BYO evidence: requestEvidenceUploadUrl is optional-called so this no-ops
    // on a client that does not have the method.
    this.evidenceWriters.set(worker.id, new EvidenceWriter({
      workerId: worker.id,
      taskId: task.id,
      redact: redactWorkerSecrets,
      deps: {
        requestEvidenceUploadUrl: async (workerId, req) =>
          (await (this.buildd as any).requestEvidenceUploadUrl?.(workerId, req)) ?? null,
        confirmEvidenceUpload: async (workerId, evidenceId) =>
          (await (this.buildd as any).confirmEvidenceUpload?.(workerId, evidenceId)) ?? false,
      },
    }));

    // bwrap auto-retry flag: set in the catch block when a bwrap_namespace_denied
    // abort fires mid-run. Signals the finally block to skip worktree cleanup and
    // the post-finally code to restart the session without sandbox. Loop-guarded:
    // _bwrapSupported is already false when the retry runs, so a second bwrap
    // abort cannot occur.
    let bwrapRetryAfterCleanup = false;

    // Set right before recursing into a nested closing-turn startSession call
    // (post-loop, below). That nested call owns this worker's ENTIRE cleanup
    // lifecycle end to end — session map entry, worktree, credentials,
    // transcript archive/upload, circuit-breaker bookkeeping — using the
    // final worker.status the closing turn actually produced. Running this
    // invocation's own finally block after that would redo all of it against
    // the same already-final state: a second archive write, a second
    // transcript upload, a second circuit-breaker classification. The finally
    // block below checks this flag and returns immediately instead.
    let delegatedToClosingTurn = false;

    // Declared here (before the try) rather than at its point of first
    // assignment inside it, so the catch block's turn-budget closing-turn
    // check below can read the SDK result subtype a thrown error left
    // behind — try/catch/finally are separate lexical scopes, so a `let`
    // inside try is invisible to catch.
    let resultSubtype: string | undefined;
    // Set only on a closing turn whose own stream ended in an error result or
    // a thrown backend error (see guardClosingTurnStream): the reason it
    // didn't land, recorded as `declined:<reason>`.
    let closingTurnFailure: 'max_turns' | 'error' | undefined;
    // Hoisted above the try for the same reason as resultSubtype: the catch
    // block's turn-budget closing turn must carry it forward.
    let structuredOutput: Record<string, unknown> | undefined = carriedStructuredOutput;

    // Declared before try so the finally block can always clean up the correct
    // temp dir, even if the session is superseded by a newer generation.
    let codexHome: string | undefined;
    // Set when this session wrote role/skill files into <cwd>/.claude/skills,
    // which the SDK reads only through the `project` setting source.
    let wroteSessionSkills = false;
    // Codex AGENTS.md handle (Phase 2A): records whether we created or appended
    // to an AGENTS.md in the repo cwd so the finally block can restore/remove it
    // and avoid dirtying the repo.
    let codexAgentsMd: AgentsMdWriteResult | undefined;
    // Per-session throwaway BUILDD_HOME for the agent env; removed in finally.
    let agentRunnerHome: string | undefined;
    // Keeps this session's task-scoped GitHub token fresh; stopped in finally.
    let githubTokenRefresher: ScopedGitHubSession | undefined;
    // Capture CLI stderr durably. Every chunk is filed into the per-worker session
    // log the instant it arrives (previously stderr only reached console.log, i.e.
    // the runner's screen buffer, and died with it — 0 of 201 per-worker log files
    // held a single stderr line). Bounded so a chatty session can't exhaust
    // memory or disk. The buffered text also becomes a worker_error_traces row on
    // EVERY session end via flushStderrTrace, and mid-flight via worker-sync's
    // pendingErrorTraces drain — which is the only channel a hung session has.
    const stderrCollector = new SessionStderrCollector(worker.id, task.id);

    try {
      // Fetch workspace git config from server
      const workspaceConfig = await this.buildd.getWorkspaceConfig(task.workspaceId);
      const gitConfig = workspaceConfig.gitConfig;
      const isConfigured = workspaceConfig.configStatus === 'admin_confirmed';

      // Path-claim enforcement is a workspace opt-in (off by default). Say
      // what this backend can actually promise: pre-edit denial needs a
      // PreToolUse seam, which Codex does not have.
      worker.pathClaimMode = resolvePathClaimMode(gitConfig);
      if (worker.pathClaimMode === 'enforce') {
        this.addMilestone(worker, { type: 'status', label: describeEnforcement(worker.taskBackend, 'enforce'), ts: Date.now() });
      }

      // Extract image attachments from task context (if any)
      // Supported formats: image/jpeg, image/png, image/gif, image/webp (Anthropic API)
      const SUPPORTED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);
      const MAX_IMAGE_BYTES = 20 * 1024 * 1024; // 20MB per image
      const imageBlocks: Array<{ type: 'image'; source: { type: 'base64'; media_type: string; data: string } }> = [];

      const ctx = task.context as { attachments?: Array<{ filename: string; mimeType: string; data?: string; url?: string }> } | undefined;
      if (ctx?.attachments && Array.isArray(ctx.attachments)) {
        for (const att of ctx.attachments) {
          if (!SUPPORTED_IMAGE_TYPES.has(att.mimeType)) {
            this.addMilestone(worker, { type: 'status', label: `Skipped unsupported: ${att.filename} (${att.mimeType})`, ts: Date.now() });
            continue;
          }

          if (att.url) {
            // R2 presigned URL format — fetch and convert to base64
            try {
              const response = await fetch(att.url);
              if (!response.ok) {
                this.addMilestone(worker, { type: 'status', label: `Failed to fetch image: ${att.filename} (${response.status})`, ts: Date.now() });
                continue;
              }
              const arrayBuffer = await response.arrayBuffer();
              if (arrayBuffer.byteLength > MAX_IMAGE_BYTES) {
                this.addMilestone(worker, { type: 'status', label: `Skipped oversized: ${att.filename} (${Math.round(arrayBuffer.byteLength / 1024 / 1024)}MB)`, ts: Date.now() });
                continue;
              }
              const base64Data = Buffer.from(arrayBuffer).toString('base64');
              imageBlocks.push({
                type: 'image',
                source: { type: 'base64', media_type: att.mimeType, data: base64Data },
              });
              this.addMilestone(worker, { type: 'status', label: `Image: ${att.filename}`, ts: Date.now() });
            } catch (err) {
              this.addMilestone(worker, { type: 'status', label: `Failed to fetch image: ${att.filename}`, ts: Date.now() });
            }
          } else if (att.data) {
            // Inline base64 data URL format (legacy)
            const base64Match = att.data.match(/^data:([^;]+);base64,(.+)$/);
            if (base64Match) {
              imageBlocks.push({
                type: 'image',
                source: { type: 'base64', media_type: base64Match[1], data: base64Match[2] },
              });
              this.addMilestone(worker, { type: 'status', label: `Image: ${att.filename}`, ts: Date.now() });
            }
          }
        }
      }

      // Fetch workspace memory context in parallel: full digest + task-specific matches + feedback memories
      const [compactResult, taskMemory, feedbackMemories] = await Promise.all([
        this.buildd.getCompactObservations(task.workspaceId),
        // Declared paths first, task title as fallback — see
        // task-memory-retrieval.ts for why these are ordered steps rather than
        // one blended query, and why the provenance is recorded.
        retrieveTaskMemory(this.buildd, {
          workspaceId: task.workspaceId,
          title: task.title,
          description: task.description,
          pathManifest: task.pathManifest,
          // Carries the claim-time predicted file area for treatment-arm tasks.
          context: (task as any).context,
          taskId: task.id,
          workerId: worker.id,
        }, 5),
        this.buildd.searchFeedbackMemories(task.workspaceId),
      ]);
      const taskSearchResults = taskMemory.results;
      // Which step produced the match, emitted by the code that did the work
      // rather than inferred later. A bare count cannot distinguish five hits
      // from a declared path overlap from five hits sharing a stopword.
      sessionLog(worker.id, 'info', 'task-memory-retrieval', JSON.stringify({
        derivedBy: taskMemory.derivedBy,
        results: taskMemory.results.length,
        scopePaths: taskMemory.scopePaths.length,
        predictedPaths: taskMemory.predictedPaths.length,
        inferredPaths: taskMemory.inferredPaths.length,
        pathScopeMissed: taskMemory.pathScopeMissed,
      }), task.id);

      // Index injection (workspace flag, see @buildd/core/memory-claim-index):
      // the task matches render as index lines, so their bodies are not
      // fetched, and what the claim-time block already listed is skipped.
      // Needs the server's signal too; see resolveRunnerMemoryIndex.
      const memoryIndex = resolveRunnerMemoryIndex(gitConfig, (task as any).context, taskMemory.derivedBy);

      // Fetch full content for task-specific memory matches
      const fullObservations = taskSearchResults.length > 0 && !memoryIndex
        ? await this.buildd.getBatchObservations(
            task.workspaceId,
            taskSearchResults.map(r => r.id),
          )
        : [];

      // Write role and skill files for THIS session only (no prompt injection,
      // no cross-task disk cache): into <cwd>/.claude/skills, where the SDK
      // discovers them via the `project` setting source. Recorded in the
      // worker's session manifest and removed in this invocation's finally.
      // Bundles arrive on the claim response (worker.skillBundles), resolved
      // from task.context.skillSlugs by attachSkillBundles server-side —
      // never on task.context itself, which only ever carries the slugs.
      const skillBundles = worker.skillBundles;
      const skillSlugs: string[] = (task.context as any)?.skillSlugs || [];

      // Same writer for a fresh and a resumed session (session-prompt-bundles.ts).
      const promptFiles = await writeSessionPromptFiles(worker, cwd, (label) =>
        this.addMilestone(worker, { type: 'status', label, ts: Date.now() }));
      if (promptFiles.wroteSkills) wroteSessionSkills = true;
      for (const slug of promptFiles.syncedSkills) {
        if (!skillSlugs.includes(slug)) skillSlugs.push(slug);
      }

      // Build prompt with workspace context
      const inputPolicy = (task.context?.inputPolicy as string) || 'autonomous';
      const built = buildPromptWithComposition({
        task,
        worker,
        gitConfig,
        isConfigured,
        compactResult,
        taskSearchResults,
        fullObservations,
        ...(memoryIndex ? { memoryIndex } : {}),
        inputPolicy,
        hasApiKey: !!this.config.apiKey,
        inputAsRetry: this.config.inputAsRetry,
        resolvedContextProviders: (task.context as any)?.resolvedContextProviders as string[] | undefined,
        feedbackMemories,
      });
      let promptText = built.promptText;

      // Add tenant context to prompt (Dispatch multi-tenant mode)
      const promptTenantCtx = extractTenantContext(task.context as Record<string, unknown>);
      if (promptTenantCtx) {
        const tenantLines = [
          `## Tenant Context`,
          `You are processing work for tenant **${promptTenantCtx.displayName || promptTenantCtx.tenantId}** (ID: ${promptTenantCtx.tenantId}).`,
          `All Dispatch API calls must include the header \`X-Tenant-ID: ${promptTenantCtx.tenantId}\`.`,
          `Results and data must be scoped to this tenant — never mix data across tenants.`,
        ];
        if (promptTenantCtx.dispatchUrl) {
          tenantLines.push(`Dispatch API base URL: ${promptTenantCtx.dispatchUrl}`);
        }
        promptText = promptText + '\n\n' + tenantLines.join('\n');
      }

      // Degraded-environment banner. Impossible to miss, because the failure
      // mode being closed is a worker that completed successfully on a tree
      // whose dependencies were never installed.
      if (worker.envDegraded) {
        const { failure, dir } = worker.envDegraded;
        promptText = promptText + '\n\n' + [
          '## ⚠ Degraded Environment — Dependencies NOT Installed',
          '',
          `Dependency install failed in this worktree (\`${failure}\` at ${formatInstallDir(dir)}).`,
          '`node_modules` is absent or incomplete, so workspace imports and any',
          'command that needs them will fail.',
          '',
          'Run the install yourself before trusting a test result. If it cannot be',
          'fixed, report **blocked** rather than completing.',
        ].join('\n');
      }

      // Build the agent subprocess environment from an allowlist rather than
      // forwarding all of process.env. Runner-level secrets (BUILDD_API_KEY,
      // DISPATCH_API_KEY, TENANT_MASTER_KEY, etc.) must never appear in the env
      // visible to the agent — capability scoping, not permission prompts.
      // Credentials the agent actually needs are injected explicitly below.
      const cleanEnv = buildAgentBaseEnv();
      // With OpenTelemetry on, tag the agent's exports with this worker.
      withWorkerResourceAttribute(cleanEnv, worker.id);
      // Any runner code the agent runs (its tests, from any checkout on this
      // host, including ones that predate the in-repo test-home guard) would
      // otherwise fall back to ~/.buildd, which is THIS runner's live store.
      agentRunnerHome = isolateAgentRunnerHome(cleanEnv, worker.id);

      // GitHub: when the claim says `scoped`, the agent gets only the
      // installation token minted for its task's repo — the operator's
      // GITHUB_TOKEN/GH_TOKEN and host git/gh credentials are withheld. See
      // agent-github-credentials.ts. Absent or `runner`: unchanged.
      // A claim with no marker (rollout off) on a host that holds no GitHub
      // credential at all (fresh WSL, no helper, no gh, no key) would fail
      // every push, so it gets the scoped token too: nothing is withheld.
      const bareHost = !worker.githubCredentials?.mode && !hostHasGitHubCredentials();
      if (worker.githubCredentials?.mode === 'scoped' || bareHost) {
        githubTokenRefresher = await this.startScopedGitHubCredentials(worker, cleanEnv, agentRunnerHome);
        if (!githubTokenRefresher.ok) {
          promptText += '\n\n' + [
            '## GitHub access unavailable',
            '',
            `This session has no GitHub credentials (${githubTokenRefresher.reason}).`,
            'Do not look for other credentials on this machine. If the task needs a',
            'push or a PR, report it as **blocked** with that reason.',
          ].join('\n');
        }
      }

      // Determine backend early — needed to gate Anthropic credential injection below.
      const isCodexTask = (task.backend || 'claude') === 'codex';

      // Model auth: provider config and server-managed Anthropic API keys. See
      // agent-model-env.ts — server Anthropic credentials are only given
      // to an agent whose model traffic goes to Anthropic. Codex tasks run
      // against OpenAI, so an inherited ANTHROPIC_API_KEY is stripped and no
      // server-managed Anthropic credential is injected for them.
      // personal_only keeps the machine's login and provider from displacing
      // the requester's own key. Older servers omit the decision.
      const runnerLocalAllowed = runnerLocalCredentialsAllowed(worker.credentialDecision);
      if (!runnerLocalAllowed) {
        console.log(`[Worker ${worker.id}] This machine's own model credentials are not used: the claim carries the requester's own key and the team policy is personal keys only`);
      }
      // BUILDD_MODEL_AUTH_SOURCE=runner: a stored/inherited API key or server
      // seat is not consent to spend. Only a selected paid route is metered.
      const resolved = resolveModelAuthSource(process.env, {
        isCodexTask,
        runnerLocalAllowed,
        modelEndpoint: worker.modelEndpoint,
        llmProvider: this.config.llmProvider,
        cloud: !!cloudCostBasis(process.env),
        credentials: {
          serverApiKey: worker.serverApiKey,
        },
      });
      const authSource = resolved.decision;
      // Everything below reads claim credentials through this view only.
      const claimCreds = resolved.credentials;
      if (authSource.active) {
        sessionLog(worker.id, 'info', 'model_auth_source', `source=${authSource.label}`, task.id);
      }
      if (authSource.dropInheritedApiKeys) stripInheritedApiKeys(cleanEnv);
      const loginDecision = applyMachineLoginPolicy(cleanEnv, {
        isCodexTask,
        runnerLocalAllowed,
      });
      const machineLogin = loginDecision.machineLogin;
      const modelEnv = applyModelEnv(cleanEnv, {
        machineLogin,
        llmProvider: this.config.llmProvider,
        serverApiKey: claimCreds.serverApiKey,
        isCodexTask,
        trustedBaseUrl: process.env[TRUSTED_MODEL_BASE_URL_ENV],
        modelEndpoint: worker.modelEndpoint,
        teamEndpointWithheld: worker.modelEndpointIgnored,
        toolSearchDisabled: worker.toolSearchDisabled,
        budgetModel: bundledTierEntry('budget').model,
        runnerLocalAllowed,
        localModel: this.config.localModel,
      });
      const localModel = modelEnv.local ? this.config.localModel : undefined;
      // Preflight: a Codex task whose team agent model endpoint has no
      // OpenAI-compatible route (anthropic-compatible kind) can't run at all —
      // fail clearly rather than silently falling back to local Codex auth as
      // if no endpoint had been configured.
      if (modelEnv.error) {
        throw new Error(modelEnv.error);
      }
      // Preflight (model credentials spec R-5): a Claude run headed for
      // Anthropic with no login and no key would only die inside the run on
      // Claude's own auth error. Refuse it here, flagged so the server hands
      // the task back to the queue and the breaker does not read it by text.
      const missingModelAuth = _modelAuthPreflight({
        isCodexTask,
        modelEnv,
        env: cleanEnv,
      });
      worker.modelAuthMissing = !!missingModelAuth;
      if (missingModelAuth) {
        throw Object.assign(new Error(missingModelAuth), { modelAuthMissing: true });
      }
      // Isolation (Living Spec "Runner isolation", R-4, R-5): the claim
      // decided this against the record sent with it; decide again against
      // the record as it is now, so a probe that flipped since (a mid-run
      // bwrap denial on another task) never starts this one with less. A task
      // with no stamp is held to protected. Refused = nothing runs, and the
      // attempt is handed back to the queue as infra (isolationRefused), like
      // a missing model login; it never runs reduced without the opt-in.
      const isolationBackend = isCodexTask ? 'codex' as const : 'claude' as const;
      // Kept on the worker so a resume, retry or recovery stub (recovery.ts)
      // carries the same stamp instead of reading as unstamped (protected).
      const claimStamp = readTaskIsolationStamp(task.context);
      if (claimStamp) worker.taskIsolation = claimStamp;
      const isolationDecision = this.decideSessionIsolation(task, isolationBackend);
      if (!isolationDecision.ok) {
        throw Object.assign(new Error(isolationRefusalError(isolationDecision)), { isolationRefused: true });
      }
      this.addMilestone(worker, { type: 'status', label: isolationModeLabel(isolationDecision, isolationBackend, getIsolationRecord().platform), ts: Date.now() });
      sessionLog(worker.id, isolationDecision.mode === 'reduced' ? 'warn' : 'info', 'isolation_mode', `requirement=${isolationDecision.requirement} mode=${isolationDecision.mode} backend=${isolationBackend} mechanism=${isolationDecision.confinement.mechanism}`, task.id);
      const teamEndpointApplied = modelEnv.endpoint === 'team';
      if (teamEndpointApplied) {
        console.log(`[Worker ${worker.id}] Using the team agent model endpoint (${modelEnv.baseUrlOrigin}); no ${isCodexTask ? 'Codex' : 'Anthropic'} credential given to the agent`);
        // Effective deferred tool loading per endpoint kind, so input-token
        // savings and ToolSearch failures can be compared by kind. Kind and
        // on/off only: no URL, no key.
        if (!isCodexTask && worker.modelEndpoint) {
          sessionLog(worker.id, 'info', 'tool_search', `endpoint_kind=${worker.modelEndpoint.kind} enabled=${modelEnv.toolSearch}`, task.id);
        }
      }
      if (modelEnv.teamEndpointIgnored) {
        console.log(`[Worker ${worker.id}] Team agent model endpoint ignored: this runner's ${isCodexTask ? 'OPENAI_BASE_URL' : "LLM_PROVIDER"} (per-machine config) takes priority`);
      }
      if (runnerLocalAllowed && this.config.llmProvider?.provider === 'openrouter') {
        console.log(`[Worker ${worker.id}] Using OpenRouter provider`);
      }
      if (modelEnv.injected.includes('serverApiKey')) {
        console.log(`[Worker ${worker.id}] Injected server-managed ANTHROPIC_API_KEY`);
      }
      if (modelEnv.machineLoginUsed && machineLogin) {
        console.log(`[Worker ${worker.id}] Claude login: ${describeMachineLogin(machineLogin)}`);
        sessionLog(worker.id, 'info', 'claude_login_source', `source=${machineLogin === 'env' ? 'machine_token' : 'machine_login'}`, task.id);
      }
      // How this run's usage is charged (docs/specs/real-and-virtual-cost.md),
      // sent with every usage report. A cloud run's container only holds a
      // placeholder key, so its supervisor's hint decides there. Codex is
      // classified below, once its CODEX_HOME auth is in place.
      worker.costBasis = cloudCostBasis(process.env)
        ?? (isCodexTask ? 'unknown' : claudeCostBasis(modelEnv));
      worker.claudeLoginUsed = claudeLoginUsed({
        isCodexTask,
        cloud: !!cloudCostBasis(process.env),
        machineLoginUsed: modelEnv.machineLoginUsed,
        machineLogin,
      });
      // Which login that was, when it is this machine's `claude login`: the
      // server keys the wall on it so it holds every runner on the login.
      worker.claudeLoginId = worker.claudeLoginUsed === 'machine_login'
        ? (claudeLoginIdentity({ env: process.env }) ?? undefined)
        : undefined;
      sessionLog(worker.id, 'info', 'cost_basis', `basis=${worker.costBasis}`, task.id);
      // The route behind that basis (run-route.ts), from the same inputs.
      // Codex is classified below with its basis. A new session starts with
      // no login refusal recorded.
      worker.modelLoginFailed = false;
      worker.route = cloudRunRoute(process.env, isCodexTask ? 'codex' : 'claude')
        ?? (isCodexTask ? null : claudeRunRoute({
          modelEnv,
          llmProvider: runnerLocalAllowed ? this.config.llmProvider : undefined,
          teamEndpoint: worker.modelEndpoint,
          credentialScope: worker.credentialDecision?.scope,
        }));
      if (worker.route) sessionLog(worker.id, 'info', 'run_route', `bucket=${worker.route.bucket} provider=${worker.route.provider} owner=${worker.route.owner}`, task.id);
      if (modelEnv.withheld.length > 0) {
        console.log(`[Worker ${worker.id}] Custom model endpoint (${modelEnv.baseUrlOrigin || 'unparseable ANTHROPIC_BASE_URL'}): server-managed Anthropic credentials not given to the agent (${modelEnv.withheld.join(', ')}). Set ${TRUSTED_MODEL_BASE_URL_ENV} to that origin only if it forwards to Anthropic.`);
      }

      // Build a separate expansion env for resolving ${VAR} references in .mcp.json
      // HTTP server headers. This env is never the agent's env, but what it
      // resolves is agent-visible: resolved headers go to the Claude CLI on its
      // argv, and Codex bearer tokens go into the agent env. So the runner key is
      // NOT in it. `${BUILDD_API_KEY}` resolves through `builddMcpCredential`
      // instead: to the agent's own buildd credential (the per-task token when
      // minted), and only for a server on this runner's buildd origin. A server
      // anywhere else asking for it is refused with a warning (mcp-json.ts).
      const headerExpansionEnv: Record<string, string> = {
        ...cleanEnv,
        ...(worker.mcpSecrets ?? {}),
      };
      const builddMcpCredential: BuilddCredentialExpansion = {
        origin: urlOrigin(this.config.builddServer) ?? '',
        token: agentBuilddToken ?? '',
      };
      if (worker.mcpSecrets && Object.keys(worker.mcpSecrets).length > 0) {
        console.log(`[Worker ${worker.id}] MCP credential secrets available for header resolution (NOT in agent env): ${Object.keys(worker.mcpSecrets).join(', ')}`);
      }

      // Phase 1C / R5 + B (seed-if-missing): Codex tasks use a STABLE per-worker
      // CODEX_HOME (keyed by worker id) so `sessions/` rollouts survive restarts.
      //
            // - API key credential: inject as OPENAI_API_KEY; stable home holds config.toml only.
      // - No server credential: fall back to operator's local CODEX_HOME/auth.json.
      //   (A subscription login is never delivered; the machine's own is linked below.)
      //
      // The home is torn down ONLY on true terminal teardown (purge past follow-up TTL)
      // — never in the finally block (would destroy resumable sessions).
      //
      // For non-Codex tasks that still carry a codexCredential (legacy/transient),
      // keep the temp-dir behavior (cleaned up in finally via `codexHome`).
      if (isCodexTask) {
        // Tier 3B: when isolation is active, scope the Codex home under the workspace dir.
        const codexIsolatedPath = this.config.workspaceIsolationRoot
          ? stableCodexHomeIsolatedPath(task.workspaceId, worker.id, this.config.workspaceIsolationRoot)
          : undefined;

        // Use this machine's Codex login unless personal_only forbids it.
        // A local model needs no login; the machine's own is never linked in.
        const machineCodexAuth = localModel ? null : localCodexAuthPath();
        const codexLogin = decideCodexLogin({
          serverCredentialType: worker.codexCredential?.credentialType ?? null,
          localAuthPath: machineCodexAuth,
          runnerLocalAllowed,
        });
        (worker as any).codexLoginSource = codexLogin;

        let _ch: string;
        if (codexLogin === 'machine' && machineCodexAuth) {
          // The stable per-worker home keeps its own config.toml and sessions/;
          // auth.json links to the machine's login so CLI refreshes land there.
          _ch = ensureStableCodexHome(worker.id, codexIsolatedPath).codexHome;
          linkMachineCodexAuth(_ch, machineCodexAuth);
          console.log(`[Worker ${worker.id}] Codex login: this machine's own (codex login on the runner host)${worker.codexCredential ? '; the server-delivered Codex login is not used' : ''}`);
          sessionLog(worker.id, 'info', 'codex_login_source', `source=machine${worker.codexCredential ? ' server_login=skipped' : ''}`, task.id);
        } else if (!localModel && worker.codexCredential?.credentialType === 'api_key' && worker.codexCredential.apiKey) {
          // A: API key credential — inject as env var. Stable home still needed for
          // config.toml (MCP servers, reasoning effort) but auth.json is not used.
          const { codexHome: home } = ensureStableCodexHome(worker.id, codexIsolatedPath);
          _ch = home;
          // Write api_key into auth.json so resolveAuth picks it up (codex-backend.ts
          // reads CODEX_HOME/auth.json; api_key there maps to OPENAI_API_KEY internally).
          writeCodexApiKeyToHome(_ch, worker.codexCredential.apiKey);
          console.log(`[Worker ${worker.id}] Injecting Codex API key credential`);
        } else {
          _ch = ensureStableCodexHome(worker.id, codexIsolatedPath).codexHome;
        }
        cleanEnv.CODEX_HOME = _ch;
        if (!cloudCostBasis(process.env)) {
          let authJson: Record<string, unknown> | null = null;
          try { authJson = JSON.parse(readFileSync(join(_ch, 'auth.json'), 'utf-8')); } catch { /* none */ }
          worker.costBasis = codexCostBasis({
            teamEndpoint: modelEnv.endpoint === 'team',
            authJson,
            envApiKey: cleanEnv.OPENAI_API_KEY || process.env.OPENAI_API_KEY,
            local: modelEnv.local,
          });
          sessionLog(worker.id, 'info', 'cost_basis', `basis=${worker.costBasis}`, task.id);
          worker.route = codexRunRoute({
            endpoint: modelEnv.endpoint,
            teamEndpoint: worker.modelEndpoint,
            authJson,
            envApiKey: cleanEnv.OPENAI_API_KEY || process.env.OPENAI_API_KEY,
            openAiBaseUrl: modelEnv.endpoint === 'team' ? undefined : cleanEnv.OPENAI_BASE_URL,
            codexLogin,
            credentialScope: worker.credentialDecision?.scope,
            local: modelEnv.local,
          });
          if (worker.route) sessionLog(worker.id, 'info', 'run_route', `bucket=${worker.route.bucket} provider=${worker.route.provider} owner=${worker.route.owner}`, task.id);
        }
        const session = this.sessions.get(worker.id);
        if (session) (session as any).codexHome = _ch;

        // Codex reads MCP servers from CODEX_HOME/config.toml, not from Claude's
        // queryOptions. Rewrite it each run with the bearer token supplied via env
        // so it never lands in config.toml. Does not touch `sessions/`.
        // The agent's own per-task token (or the runner key on fallback).
        cleanEnv.BUILDD_MCP_BEARER_TOKEN = agentBuilddToken;
        // Phase 3C: map buildd's configuredEffort → config.toml model_reasoning_effort
        // (ThreadOptions has no reasoning-effort field). task.context.effort wins
        // over the workspace gitConfig.effort, mirroring the Claude path below.
        const codexEffort = ((task.context as any)?.effort ?? gitConfig?.effort) as
          | 'low' | 'medium' | 'high' | 'max' | undefined;
        // Inject additional workspace/role MCP servers from .mcp.json so Codex workers
        // can reach them (e.g. Cue). The Claude path gets these via settingSources +
        // overlayRoleFiles; Codex reads only config.toml so they'd be silently dropped
        // without this. Bearer tokens are put in env vars (MCP_BEARER_<SLUG>), never
        // written into config.toml, mirroring BUILDD_MCP_BEARER_TOKEN above.
        // NOTE: mcpJsonPath is resolved here from startSession's own `cwd` — it is NOT
        // in scope from the caller, so referencing the caller's local would throw
        // "mcpJsonPath is not defined" (only the Codex path reads it, so the Claude
        // path never tripped this).
        const mcpJsonPath = join(cwd, '.mcp.json');
        let codexMcpJson: unknown;
        if (existsSync(mcpJsonPath)) {
          try {
            codexMcpJson = JSON.parse(readFileSync(mcpJsonPath, 'utf-8'));
          } catch (err) {
            console.warn(`[Worker ${worker.id}] Failed to parse .mcp.json for Codex MCP injection:`, err);
          }
        }
        // Claim-time connectors (worker.mcpConnectors) and .mcp.json servers both
        // go into config.toml. Only http+Bearer connectors fit its
        // `bearer_token_env_var` field. ${VAR} refs (url AND headers) resolve from
        // headerExpansionEnv (includes mcpSecrets) through the same expandVarRefs
        // the Claude path uses; a server with an unresolved ref is skipped, not
        // mounted without auth. A connector beats a .mcp.json entry of the same
        // name, as on the Claude path — see PRECEDENCE in mcp-json.ts. Tokens go
        // into cleanEnv under per-server MCP_BEARER_* names, never config.toml.
        const codexMcp = buildCodexMcpServers({
          mcpJson: codexMcpJson,
          connectors: (worker as any).mcpConnectors as ResolvedMcpConnector[] | undefined,
          env: headerExpansionEnv,
          builddCredential: builddMcpCredential,
          workerId: worker.id,
        });
        Object.assign(cleanEnv, codexMcp.bearerEnv);
        for (const w of codexMcp.warnings) console.warn(`[Worker ${worker.id}] Codex: ${w}`);
        const codexAdditionalServers = codexMcp.servers;
        if (codexAdditionalServers.length > 0) {
          console.log(`[Worker ${worker.id}] Injecting ${codexAdditionalServers.length} additional MCP server(s) into Codex config: ${codexAdditionalServers.map(s => s.name).join(', ')}`);
        }

        writeCodexMcpConfig(_ch, {
          builddServer: this.config.builddServer,
          workspaceId: task.workspaceId,
          workerId: worker.id,
          bearerTokenEnvVar: 'BUILDD_MCP_BEARER_TOKEN',
          writableRoots: worktreeGitWritableRoots(cwd),
          ...(localModel ? { localModel } : {}),
          ...(codexEffort ? { effort: codexEffort } : {}),
          ...(codexAdditionalServers.length > 0 ? { additionalMcpServers: codexAdditionalServers } : {}),
        });
        // NOTE: deliberately NOT assigning the local `codexHome` var here — that
        // var drives the finally-block teardown, which must not delete a stable
        // home (would destroy resumable sessions).
      }

      // Preflight: fail fast with a clear message if no Codex auth is available.
      // worker.codexCredential is set whenever a server credential row exists (even
      // if expired — the CLI refreshes it). Otherwise accept a local fallback that
      // resolveAuth can actually use: the runner's OPENAI_API_KEY (API-key auth) or a
      // local CODEX_HOME/auth.json (OAuth) seeded into the stable home above. This
      // mirrors the claim route's local-auth capability check.
      const codexAuthAvailable =
        Boolean(worker.codexCredential) ||
        Boolean(cleanEnv.OPENAI_API_KEY) ||
        (Boolean(cleanEnv.CODEX_HOME) && existsSync(join(cleanEnv.CODEX_HOME, 'auth.json')));
      if (isCodexTask && !codexAuthAvailable) {
        throw new Error(
          'No Codex credential configured. Connect a ChatGPT / OpenAI account in Settings → Credentials before running Codex tasks.',
        );
      }

      // Keep task-tracking tools available on newer Claude models.
      cleanEnv.CLAUDE_CODE_ENABLE_TODO_TOOLS = '1';
      // Nothing re-invokes a session after its turn ends, so background work
      // and scheduled wakeups can only strand it. See headless-session.ts.
      applyHeadlessSessionEnv(cleanEnv);
      // The Bash tool's own 2-minute default killed every full test suite and
      // project typecheck (exit 143), and the agent then reported success over
      // the partial output. Raise it to what those runs need. See verify-guard.ts.
      applyBashTimeoutEnv(cleanEnv);

      // Resolve role env vars (secret labels → actual values). Not gated on
      // `roleConfig` alone: `roleEnvSecrets`/`roleEnvMissing` are delivered
      // independently of the packaged R2 bundle (see resolveWorkerRoleEnv).
      if (worker.roleConfig || worker.roleEnvSecrets || worker.roleEnvMissing) {
        try {
          const { resolved: roleEnv, missing: declaredMissing } = await this.resolveWorkerRoleEnv(worker);
          Object.assign(cleanEnv, roleEnv);
          const roleLabel = worker.roleConfig?.slug ?? worker.roleInstructions?.slug ?? 'role';
          console.log(`[Worker ${worker.id}] Resolved ${Object.keys(roleEnv).length} role env var(s) for ${roleLabel}`);
          // Count what this runner supplies itself before calling it missing:
          // the runner's BUILDD_API_KEY and the mcpSecrets (both reach the MCP
          // header expansion below). Every default role declares BUILDD_API_KEY,
          // which the server's list cannot see as satisfied.
          const missing = unmetRoleEnv(declaredMissing, {
            ...cleanEnv,
            ...(this.config.apiKey ? { BUILDD_API_KEY: this.config.apiKey } : {}),
            ...(worker.mcpSecrets ?? {}),
          });
          if (missing.length > 0) {
            // A role that declares a requirement and loses it is worse than one
            // that declares nothing — record it as a visible degraded milestone
            // instead of letting the session start looking identical to a role
            // with no requirements at all. The log line is once per distinct gap.
            const label = `Role env degraded: ${roleLabel} missing ${missing.join(', ')}`;
            if (this.roleEnvGapLog.record(roleLabel, missing)) console.warn(`[Worker ${worker.id}] ${label}`);
            this.addMilestone(worker, { type: 'status', label, ts: Date.now() });
          }
        } catch (err) {
          console.error(`[Worker ${worker.id}] Failed to resolve role env:`, err);
        }
      }

      // claude.ai artifact access (Artifact / DesignSync tools). Applied after
      // every other env source, role env secrets included, so the claim's
      // resolved flag is the only thing that sets CLAUDE_CODE_ARTIFACT. Opted
      // in, it also swaps the --once image's umbrella no-traffic switch (which
      // withholds the tool) for its telemetry/error-report/updater parts.
      // Codex has no such tool. See @buildd/shared claude-ai-artifacts.ts.
      applyClaudeAiArtifactEnv(cleanEnv, isCodexTask ? 'off' : (worker.claudeAiArtifacts ?? 'off'));

      let deferredReadiness: DeferredReadiness | null = null;
      // Provision gate — prove the environment is runnable BEFORE the budget loop.
      // cleanEnv is now fully assembled (server creds + connector + role secrets),
      // so env.required is validated against exactly what the agent will see, not
      // raw process.env. Enforcement is opt-in (only a declared .buildd/env.yaml
      // blocks), and for those repos setupWorktree deliberately does NOT run its
      // own install — the gate owns it. On a real block we throw — matching the
      // codex-credential guard above, so the outer catch marks the worker failed with this reason and
      // cleans up, with zero agent budget spent. A gate that itself errors fails
      // open. See docs/design/reliable-env-provisioning.md.
      try {
        // Base commit of the freshly-created worktree (== the branch's base at
        // gate time, before the agent modifies anything). Lets the gate reuse a
        // cached pass across tasks off the same base on this runner. Fail-open.
        let baseCommit: string | undefined;
        try {
          const cp = await import('child_process');
          const { promisify } = await import('util');
          const { stdout } = await promisify(cp.execFile)('git', ['rev-parse', 'HEAD'], { cwd, timeout: 5000, encoding: 'utf-8' });
          baseCommit = stdout.trim() || undefined;
        } catch { /* no commit → gate runs fresh (no caching) */ }

        // `install` is no longer skipped. The old justification was "the runner
        // already ran its own tolerant install", which is false whenever that
        // install found nothing to install — which is exactly the population
        // this whole change exists to close. Safe to enforce because the gate
        // only enforces for a repo that committed `.buildd/env.yaml`, and
        // setupWorktree now defers its own install to that same case, so there
        // is one owner each and no double install. The pass is cached per
        // (baseCommit, manifestHash), so the cost is once per base per runner.
        worker.currentAction = 'Checking the environment';
        this.emit({ type: 'worker_update', worker });
        const gate = await runProvisionGate({ root: cwd, env: cleanEnv, commit: baseCommit });
        if (gate.enforced) {
          for (const s of gate.steps) {
            if (s.phase === 'install' && s.durationMs != null) {
              const endedAt = Date.now();
              emitPhase('install_start', { now: () => endedAt - s.durationMs! });
              emitPhase('install_end', { now: () => endedAt });
            }
            const dur = s.durationMs != null ? ` (${s.durationMs}ms)` : '';
            console.log(`[Worker ${worker.id}] provision ${s.status} [${s.phase}] ${s.label} — ${s.message}${dur}`);
          }
          // A resumed checkpoint that fails ONLY readiness is this task's own
          // unfinished work: start the session to repair it rather than block
          // every retry before an agent turn. The check is re-run before every
          // ship (createResumedReadinessGuard below). A fresh claim, or any other
          // phase, still blocks. See resumed-readiness.ts.
          deferredReadiness = gate.ok ? null : deferrableReadinessFailure({
            gate,
            resumed: worker.resumedFrom ? { from: worker.resumedFrom } : resumeSessionId ? { from: worker.branch } : null,
            canEnforceAtShip: !isCodexTask,
            root: cwd,
          });
          if (deferredReadiness) {
            const label = `Readiness fails on the resumed branch — repairing it first (${deferredReadiness.message})`;
            console.warn(`[Worker ${worker.id}] ${label}`);
            sessionLog(worker.id, 'warn', 'readiness_deferred_for_repair', `${deferredReadiness.step.command}: ${deferredReadiness.message}`, worker.taskId);
            this.addMilestone(worker, { type: 'status', label, ts: Date.now() });
          } else if (!gate.ok) {
            this.addMilestone(worker, { type: 'status', label: 'Provision failed', ts: Date.now() });
            // Attach the stable failure classification so the outer catch can
            // surface it as structured resultMeta (server/organizer act on the code).
            const provErr = new Error(gate.reason ?? 'Provision failed') as Error & { provisionFailure?: unknown };
            provErr.provisionFailure = gate.failure;
            throw provErr;
          }
          if (gate.ok) {
            console.log(`[Worker ${worker.id}] Environment verified${gate.cached ? ' (cached)' : ''}`);
            this.addMilestone(worker, { type: 'status', label: gate.cached ? 'Environment verified (cached)' : 'Environment verified', ts: Date.now() });
          }
        }
      } catch (gateErr) {
        const msg = gateErr instanceof Error ? gateErr.message : String(gateErr);
        if (msg.startsWith('Provision failed')) throw gateErr; // real block → outer catch reports it
        // Gate internals errored (not a policy block) — never wedge a task; log and proceed.
        console.warn(`[Worker ${worker.id}] Provision gate errored (proceeding): ${msg}`);
      }

      if (!resumeSessionId && isCloudExecutor(process.env) && process.env.BUILDD_WARM_HANDOVER === 'deps' && existsSync(join(cwd, '.git', 'HEAD'))) {
        // The supervisor retains this digest. Disk metadata is never an expected value.
        const manifest = captureDependencyManifest(cwd);
        writeFileSync(join(cwd, DEPENDENCY_MANIFEST_FILENAME), JSON.stringify(manifest));
        mkdirSync(join(cwd, '.git', 'info'), { recursive: true });
        appendFileSync(join(cwd, '.git', 'info', 'exclude'), `\n/${DEPENDENCY_MANIFEST_FILENAME}\n`);
        console.log(`BUILDD_DEPS_MANIFEST=${manifest.digest}`);
      }

      // Determine whether to load CLAUDE.md
      // Default to true if not configured, respect admin setting if configured
      const useClaudeMd = !isConfigured || gitConfig?.useClaudeMd !== false;

      // Resolve permission mode
      const bypassPermissions = resolveBypassPermissions(workspaceConfig, this.config.bypassPermissions);
      const permissionMode: 'acceptEdits' | 'bypassPermissions' = bypassPermissions ? 'bypassPermissions' : 'acceptEdits';

      // Check if skills should be used as subagents
      const useSkillAgents = !!(task.context as any)?.useSkillAgents;

      // Build allowedTools with skill scoping
      const allowedTools: string[] = [];
      if (skillSlugs.length > 0 && !useSkillAgents) {
        // Scoped: only allow assigned skills (unless using as subagents)
        for (const slug of skillSlugs) {
          allowedTools.push(`Skill(${slug})`);
        }
      }
      // Note: when no skills assigned or useSkillAgents, don't add Skill to allowedTools — let SDK defaults apply

      // Build system prompt with optional skill usage instruction
      const systemPrompt: any = { type: 'preset', preset: 'claude_code' };
      if (skillSlugs.length > 0 && !useSkillAgents) {
        if (skillSlugs.length === 1) {
          systemPrompt.append = `You MUST use the ${skillSlugs[0]} skill for this task. Invoke it with the Skill tool before starting work.`;
        } else {
          systemPrompt.append = `Use these skills for this task: ${skillSlugs.join(', ')}. Invoke them with the Skill tool as needed.`;
        }
      }

      // Inject retry-continuity prompt section when a usable resumeBranch is set.
      // If the prior attempt's branch was gone/diverged on remote, setupWorktree
      // has already cleared the resume fields from task.context (fresh start), so
      // this returns null and no "prior attempt" instructions are appended.
      // `defaultBranch` is derived here (not in this method's scope previously —
      // referencing it threw a ReferenceError on every resume).
      const retryContinuitySection = buildRetryContinuitySection({
        resumeBranch: (task.context as any)?.resumeBranch,
        lastCommitSha: (task.context as any)?.lastCommitSha,
        failureContext: (task.context as any)?.failureContext,
        recoveryRef: (task.context as any)?.recoveryRef,
        loop: buildLoopVerificationSection({ loopConfig: task.loopConfig, context: task.context as Record<string, unknown> | undefined }) !== null,
        defaultBranch: gitConfig?.defaultBranch || 'main',
      });
      if (retryContinuitySection) {
        systemPrompt.append = (systemPrompt.append ?? '') + retryContinuitySection;
      }
      if (deferredReadiness) {
        systemPrompt.append = (systemPrompt.append ?? '') + readinessRepairSection(deferredReadiness);
      }
      if (worker.derivedMergeNote) {
        systemPrompt.append = (systemPrompt.append ?? '') + worker.derivedMergeNote;
      }
      const derivedFilesGuidance = formatDerivedFilesGuidance(normalizeDerivedFiles(gitConfig?.derivedFiles));
      if (derivedFilesGuidance && worker.worktreePath) {
        systemPrompt.append = (systemPrompt.append ?? '') + derivedFilesGuidance;
      }

      // Degraded connectors (advisory mode): inform the agent which connector tools
      // are unavailable so it can work around them or note the gap in its output.
      const degradedConnectors = worker.degradedConnectors;
      if (degradedConnectors && degradedConnectors.length > 0) {
        const connectorList = degradedConnectors
          .map(c => `- **${c.name}** (${c.failureMode})`)
          .join('\n');
        systemPrompt.append = (systemPrompt.append ?? '') +
          `\n\n## Connector Availability Notice\nThe following MCP connectors are currently unavailable for this task:\n${connectorList}\nTools provided by these connectors will not be accessible. Work around their absence where possible, and note any limitations in your output.`;
      }

      // Role persona. This is the ONLY channel that carries it to a Claude
      // session: `settingSources: ['project']` loads the session cwd's own
      // CLAUDE.md, never the role's, and overlayRoleFiles deliberately does not
      // overlay one. Appended before the tool-channel policy below so the
      // policy stays the last word on its own subject.
      const rolePersonaSection = buildRoleSystemPromptSection(worker.roleInstructions);
      if (rolePersonaSection) {
        // A session whose cwd IS the role dir (a workspace with no repo) already
        // loads this exact text as its project CLAUDE.md; appending it there
        // would spend the persona's byte count twice.
        let alreadyLoadedFromCwd = false;
        if (useClaudeMd) {
          try {
            const cwdClaudeMd = join(cwd, 'CLAUDE.md');
            alreadyLoadedFromCwd = existsSync(cwdClaudeMd)
              && readFileSync(cwdClaudeMd, 'utf-8').trim() === worker.roleInstructions!.content.trim();
          } catch {
            alreadyLoadedFromCwd = false;
          }
        }
        if (!alreadyLoadedFromCwd) {
          systemPrompt.append = (systemPrompt.append ?? '') + rolePersonaSection;
        }
      }

      // Tool channel policy: agents must not improvise when an MCP tool channel
      // is unavailable. This instruction prevents the credential-scavenging pattern
      // (reading secrets from disk, env vars, or response headers and calling APIs
      // directly) that two incidents demonstrated agents will attempt on their own.
      systemPrompt.append = (systemPrompt.append ?? '') + '\n\n## Tool Channel Policy\nIf a required MCP tool channel is unavailable during this task, STOP IMMEDIATELY and report the failure. Never substitute direct API access using credentials found in config files, environment variables, disk, or response headers. Tool channel unavailability is a deployment issue that must surface as a task failure — not be silently worked around.';

      // Tool parameter policy: prevent background tasks from hanging the session.
      // The `run_in_background` parameter in Bash tool calls is designed for
      // interactive CLI usage where the agent can be re-invoked after the task
      // completes. In a non-interactive cloud runner, that re-invocation mechanism
      // does not exist — the session ends while the background task is still
      // running, and the agent's interim "waiting for notification" message
      // becomes the task summary instead of actual results. Agents should not use
      // run_in_background; they should poll synchronously or wait for results.
      systemPrompt.append = (systemPrompt.append ?? '') + '\n\n## Tool Parameter Policy\nDo NOT use `run_in_background: true` in Bash tool calls. This parameter expects to re-invoke you after the task completes, but that mechanism does not exist in this execution environment. Instead: poll the task status synchronously in a loop, or wait for the tool result directly. If a long-running task would exceed your tool timeout, that is a blocker you should report to the user rather than work around with background execution.';

      // Process kill policy: the runner is a bun process, so a kill by name
      // (`Get-Process bun | Stop-Process`, `taskkill /IM bun.exe`) ends it and
      // every agent on the machine. The permission hook refuses those
      // (kill-guard.ts); this tells the agent how to stop its own work instead.
      systemPrompt.append = (systemPrompt.append ?? '') + '\n\n## Process Kill Policy\nNever kill processes by name (`Stop-Process -Name`, `Get-Process bun | Stop-Process`, `taskkill /IM`, `pkill`, `killall`). The buildd runner and other agents run as bun, node and git on this machine, so a kill by name ends them and your own session. Record the PID of anything you start (`Start-Process -PassThru`, `$!`) and stop it with `Stop-Process -Id <pid>` or `kill <pid>`.';

      // Narration policy: a text block right before a tool call becomes an
      // Activity milestone, so "Now let me check X…" filler stacked up as rows.
      // The dashboard names such phases by their calls (milestone-log.ts) — that
      // is the durable fix; this only cuts the noise at the source.
      systemPrompt.append = (systemPrompt.append ?? '') + '\n\n## Narration Policy\nCall tools directly. Do not narrate an imminent tool call with filler such as "Let me…", "Now I\'ll…" or "I\'m going to check…" — the call itself shows what you are doing. Write text when it carries a finding, a decision, a warning or a result.';

      // Convert skills to subagent definitions when useSkillAgents is enabled
      // Resolve worktree isolation: task-level override > workspace-level setting
      const taskWorktreeIsolation = (task.context as any)?.useWorktreeIsolation;
      const useWorktreeIsolation = taskWorktreeIsolation !== undefined
        ? Boolean(taskWorktreeIsolation)
        : Boolean(gitConfig?.useWorktreeIsolation);

      // Resolve background agents: task-level override > workspace-level setting
      const taskBackgroundAgents = (task.context as any)?.useBackgroundAgents;
      const useBackgroundAgents = taskBackgroundAgents !== undefined
        ? Boolean(taskBackgroundAgents)
        : Boolean(gitConfig?.useBackgroundAgents);

      let agents: Record<string, { description: string; prompt: string; tools: string[]; model: string; isolation?: string; background?: boolean; maxTurns?: number }> | undefined;
      if (useSkillAgents && skillBundles && skillBundles.length > 0) {
        agents = {};
        for (const bundle of skillBundles) {
          const defaultTools = ['Read', 'Grep', 'Glob', 'Bash', 'Edit', 'Write'];
          const tools = bundle.allowedTools && bundle.allowedTools.length > 0
            ? bundle.allowedTools
            : defaultTools;

          // Add delegation tools for each delegatee
          const delegationTools = bundle.canDelegateTo && bundle.canDelegateTo.length > 0
            ? bundle.canDelegateTo.map((slug: string) => `Task(${slug})`)
            : [];

          agents[bundle.slug] = {
            description: bundle.description || bundle.name,
            prompt: bundle.content,
            tools: [...withBuilddActionTools(tools), ...delegationTools],
            model: bundle.model || 'inherit',
            // SDK v0.2.49+: run subagent in isolated git worktree to prevent file conflicts
            ...(useWorktreeIsolation ? { isolation: 'worktree' } : {}),
            // Background: bundle-level override > workspace-level setting
            ...(bundle.background || useBackgroundAgents ? { background: true } : {}),
            // Max turns from role config
            ...(bundle.maxTurns ? { maxTurns: bundle.maxTurns } : {}),
          };
        }
      }

      // Build sandbox config from workspace config, against the confinement
      // Claude actually has on this host (Seatbelt on macOS, bwrap on Linux).
      // Where it has none, force the sandbox off so Claude Code doesn't fail
      // every Bash call trying to start it, and turn off the subprocess env
      // scrub, which on Linux needs bwrap independently of the sandbox feature
      // ("No permissions to create a new namespace"). The bwrap probe alone
      // never decides this: on macOS it always fails and Seatbelt works.
      const claudeSandbox = claudeSessionSandbox(getIsolationRecord().claude, gitConfig?.sandbox);
      const sandboxConfig = claudeSandbox.sandbox;
      if (claudeSandbox.disableEnvScrub) {
        cleanEnv.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB = '0';
      }

      // Resolve max budget for SDK-level cost control. A dollar cap only
      // means something on a metered (API-key) credential: on a seat (OAuth)
      // the reported cost is an estimate, so a cap would stop real work on a
      // virtual number. Matches the Codex backend, which skips it for OAuth.
      const maxBudgetUsd = sdkMaxBudgetUsd(
        resolveMaxBudgetUsd(workspaceConfig, this.config.maxBudgetUsd),
        { backend: task.backend || 'claude', env: cleanEnv },
      );

      // Resolve the session model: the model the claim route resolved for THIS
      // task (task.context.model — smart-routing tier decision or an explicit
      // per-task override) wins; the runner-global config.model stays the
      // default and the local-UI override. A task with no resolved model
      // behaves exactly as before.
      const sessionModel = resolveSessionModel(task.context, this.config.model);
      worker.sessionModel = sessionModel;
      {
        // Per-attempt observation: a label for how the model is reached (never the URL), and
        // bounded optional VRAM sampling. Content is never recorded.
        const localObs = modelEnv.local ? this.config.localModel : undefined;
        worker.observation = newObservationState({
          ...(localObs ? { endpointKind: 'local_loopback' as const } : {}),
          ...(localObs?.contextWindow ? { contextWindow: localObs.contextWindow } : {}),
        });
        startVramSampler(worker.observation);
      }
      if (sessionModel !== this.config.model) {
        console.log(`[Worker ${worker.id}] Using per-task model from claim: ${sessionModel} (runner default: ${this.config.model})`);
      }

      // Resolve fallback model: task-level override > workspace-level setting
      const taskFallbackModel = (task.context as any)?.fallbackModel as string | undefined;
      const fallbackModel = taskFallbackModel || gitConfig?.fallbackModel || undefined;

      // Resolve 1M context beta: task-level override > workspace-level setting
      const taskExtendedContext = (task.context as any)?.extendedContext;
      const extendedContext = taskExtendedContext !== undefined
        ? Boolean(taskExtendedContext)
        : Boolean(gitConfig?.extendedContext);
      const betas = extendedContext && /sonnet/i.test(sessionModel)
        ? ['context-1m-2025-08-07' as const]
        : undefined;

      // Resolve max turns for SDK-level turn limiting. A closing turn is a
      // single bounded attempt regardless of the task/workspace cap — it
      // exists to let the agent call complete_task, not to resume normal
      // work, and a small fixed budget is what keeps it a one-time cost even
      // when the original session burned its own cap in full. See
      // CLOSING_TURN_MAX_TURNS for why that budget is not 1.
      const maxTurns = isClosingTurn ? CLOSING_TURN_MAX_TURNS : resolveMaxTurns(workspaceConfig, this.config.maxTurns);

      // Resolve thinking/effort: task-level override > workspace-level setting
      const taskThinking = (task.context as any)?.thinking;
      const configuredThinking = taskThinking !== undefined ? taskThinking : gitConfig?.thinking;
      const taskEffort = (task.context as any)?.effort;
      const configuredEffort = taskEffort !== undefined ? taskEffort : gitConfig?.effort;
      const effectiveThinking = resolveEffectiveThinking(sessionModel, configuredEffort, configuredThinking);
      if (configuredThinking && !effectiveThinking) {
        console.log(`[Worker ${worker.id}] Dropped thinking:disabled — ${sessionModel} rejects it${configuredEffort ? ` at effort ${configuredEffort}` : ''}`);
      }

      // Resolve SDK native binary explicitly — Bun's isolated linker layout
      // breaks the SDK's own resolver. See ./sdk-binary-path.ts.
      const pathToClaudeCodeExecutable = resolveClaudeBinaryPath();

      // Phase-1 rollout: opted-in runners wrap the agent process in an outer
      // bwrap namespace containing only this task's required paths. The SDK
      // currently has no sandbox.extraMounts option, so its supported custom
      // spawn hook is the injection point prescribed by the design fallback.
      // BUILDD_DISABLE_SANDBOX remains the global kill switch, and the cached
      // support probe/runtime false-positive recovery remain the sole bwrap gate.
      // Codex is excluded by the gate: it has no equivalent spawn hook, so an
      // argv built for it was only ever discarded.
      let workerBwrapArgv: string[] | undefined;
      if (shouldWrapWorkerInBwrap({
        isCodexTask,
        mountAllowlistEnabled: isMountAllowlistEnabled(),
        bwrapSupported: isMountIsolationBwrapSupported(),
      })) {
        workerBwrapArgv = buildWorkerBwrapArgv({
          worktreePath: cwd,
          repoPath,
          homePath: cleanEnv.HOME,
          bunInstallPath: cleanEnv.BUN_INSTALL,
          codexHome: cleanEnv.CODEX_HOME,
          isCodexTask,
          executablePath: pathToClaudeCodeExecutable,
          extraMounts: process.env.BUILDD_MOUNT_ALLOWLIST_EXTRA,
        });
      }

      // Build query options
      const outputFormat = resolveOutputFormat(task);
      const queryOptions: Parameters<typeof query>[0]['options'] = {
        sessionId: invocationSessionId,
        cwd,
        // Through a team endpoint the wire name may be an alias (§5); the
        // native id stays what is recorded and priced.
        ...(() => {
          const wire = localModel
            ? { model: localModel.model, fallbackModel: undefined as string | undefined }
            : endpointSessionModels(teamEndpointApplied ? worker.modelEndpoint : undefined, { model: sessionModel, fallbackModel });
          return { model: wire.model, ...(wire.fallbackModel ? { fallbackModel: wire.fallbackModel } : {}) };
        })(),
        ...(pathToClaudeCodeExecutable ? { pathToClaudeCodeExecutable } : {}),
        ...(!isCodexTask && workerBwrapArgv
          ? {
              spawnClaudeCodeProcess: createBwrapSpawn(workerBwrapArgv, () => {
                // The outer wrapper can expose the same probe false-positive as
                // Claude's inner bwrap. Flip the caches once and signal startSession
                // to auto-retry without sandbox rather than marking the task Failed.
                // The outer wrapper needs a strict subset of the inner sandbox's
                // namespaces, so a denial here rules both out.
                if (_bwrapSupported !== false || _mountIsolationBwrapSupported !== false) {
                  _bwrapSupported = false;
                  _mountIsolationBwrapSupported = false;
                  worker.bwrapRetryPending = true;
                  abortController.abort();
                }
              }),
            }
          : {}),
        abortController,
        env: cleanEnv,
        // 'user' keeps the operator's own ~/.claude/skills available, but must
        // not carry the host operator's own CLAUDE.md / rules into the worker.
        // 'project' loads CLAUDE.md AND the session skills written into
        // <cwd>/.claude/skills — so a workspace that opted out of CLAUDE.md
        // still gets 'project' when this session wrote skills, with the
        // project memory files excluded instead. 'project' walks every ancestor
        // of the cwd, which for a nested worktree includes the primary clone —
        // its CLAUDE.md arrived headed with the primary path and sent agents
        // there (see primaryCloneMemoryExcludes).
        settingSources: useClaudeMd || wroteSessionSkills ? ['user', 'project'] : ['user'],
        settings: {
          claudeMdExcludes: [
            ...hostUserMemoryExcludes(homedir(), cleanEnv.CLAUDE_CONFIG_DIR),
            ...primaryCloneMemoryExcludes(cwd, repoPath),
            ...(!useClaudeMd && wroteSessionSkills ? projectMemoryExcludes(cwd) : []),
          ],
          // A local model's tag (e.g. an Ollama tag) resolves to a model this
          // Claude Code knows, so the CLI never flags it unrecognized; the tag
          // itself is still what goes to the local endpoint.
          ...(localModel ? claudeLocalModelSettings(localModel) : {}),
        },
        permissionMode,
        systemPrompt,
        enableFileCheckpointing: true,
        ...(maxBudgetUsd ? { maxBudgetUsd } : {}),
        ...(maxTurns ? { maxTurns } : {}),
        ...(allowedTools.length > 0 ? { allowedTools } : {}),
        ...(agents ? { agents } : {}),
        ...(sandboxConfig ? { sandbox: sandboxConfig } : {}),
        // SDK debug logging from workspace config
        ...(gitConfig?.debug ? { debug: true } : {}),
        ...(gitConfig?.debugFile ? { debugFile: gitConfig.debugFile } : {}),
        // Structured output: planning tasks always get the planning schema (so the
        // plan returns as validated structured_output, not free-form text); an
        // explicit task.outputSchema wins. See @buildd/shared planning contract.
        ...(outputFormat ? { outputFormat } : {}),
        stderr: (data: string) => {
          console.log(`[Worker ${worker.id}] stderr: ${data}`);
          // Durable: files the chunk into ~/.buildd/logs/<workerId>.log immediately.
          stderrCollector.push(data);
          // Eagerly stage the first trace so a session that HANGS (and therefore
          // never reaches the catch/finally below) still ships its stderr on the
          // next periodic worker-sync PATCH. flushStderrTrace is idempotent, so the
          // terminal flush only re-emits if new stderr arrived after this point.
          flushStderrTrace(worker, stderrCollector);
        },
        // Resume previous session if provided (loads full conversation history from disk).
        // Claude-only: the Codex backend resumes via runStreamed's resumeThreadId
        // (R5), not this query option. resumeSessionId carries the Codex thread id
        // for Codex tasks, so don't feed it to Claude's resume there.
        ...(resumeSessionId && (task.backend || 'claude') !== 'codex' ? { resume: resumeSessionId } : {}),
        // 1M context beta for Sonnet models (4.5, 4.6+) — reduces compaction at higher cost
        ...(betas ? { betas } : {}),
        // Thinking/effort controls — validated against model capabilities below.
        // effectiveThinking, not configuredThinking: some models 400 on an
        // explicit `{ type: "disabled" }` (Fable/Mythos always, Opus 5 at
        // xhigh/max). resolveEffectiveThinking drops the override in exactly
        // those cases. It existed for this before but was never called from
        // anywhere, so the Opus 5 guard had no effect in production either.
        ...(effectiveThinking ? { thinking: effectiveThinking } : {}),
        ...(configuredEffort ? { effort: configuredEffort } : {}),
      };

      // Attach Buildd MCP server (HTTP remote) so workers can list/update/create tasks
      queryOptions.mcpServers = {
        buildd: {
          type: 'http',
          url: buildWorkerMcpUrl(this.config.builddServer, task.workspaceId, worker.id),
          // The agent's own per-task token (or the runner key on fallback).
          headers: {
            Authorization: `Bearer ${agentBuilddToken}`,
          },
        },
      };

      // Merge team MCP connectors resolved at claim time (role opt-in ∩ workspace-
      // enabled). Credentials were decrypted server-side; both http (url/headers)
      // and stdio (command/args/env) transports are supported. `buildd` is reserved.
      const claimConnectors = (worker as any).mcpConnectors as ResolvedMcpConnector[] | undefined;
      if (claimConnectors && claimConnectors.length > 0) {
        // Non-assertion connectors: build entries synchronously (credentials already decrypted).
        const entries = buildMcpServerEntries(claimConnectors, {
          origin: urlOrigin(this.config.builddServer) ?? '',
          token: agentBuilddToken ?? '',
          workerId: worker.id,
        });
        for (const [name, cfg] of Object.entries(entries)) {
          if (name === 'buildd') continue; // never override the buildd coordination server
          // Resolve per-worker placeholder tokens in stdio server env values.
          // Throws on unrecognised tokens so misconfigurations surface at launch.
          if (cfg.type === 'stdio' && cfg.env && Object.keys(cfg.env).length > 0) {
            queryOptions.mcpServers[name] = {
              ...cfg,
              env: resolveMcpEnvTokens(cfg.env, { workerId: worker.id, worktreePath: cwd }),
            };
          } else {
            queryOptions.mcpServers[name] = cfg;
          }
        }

        // Assertion-mode connectors: mint assertion → exchange at RS → mount with Bearer token.
        // Performed async here so the MCP entry has a real access token before the SDK starts.
        const assertionConns = claimConnectors.filter(c => c.assertionMode === true);
        for (const c of assertionConns) {
          if (c.name === 'buildd' || !c.url || !c.mintApiUrl || !c.tokenEndpoint) continue;
          try {
            const { accessToken, expiresAt } = await exchangeAssertionConnector(
              { mintApiUrl: c.mintApiUrl, tokenEndpoint: c.tokenEndpoint },
              this.config.apiKey,
              worker.id,
              worker.taskId,
            );
            queryOptions.mcpServers[c.name] = {
              type: 'http',
              url: c.url,
              headers: { Authorization: `Bearer ${accessToken}` },
            };
            // Cache token + metadata for mid-task re-auth (§F.2).
            worker.assertionTokenCache ??= new Map();
            worker.assertionConnectors ??= [];
            worker.assertionTokenCache.set(c.name, { accessToken, expiresAt });
            if (!worker.assertionConnectors.find(a => a.name === c.name)) {
              worker.assertionConnectors.push({ name: c.name, mintApiUrl: c.mintApiUrl, tokenEndpoint: c.tokenEndpoint });
            }
            console.log(`[Worker ${worker.id}] Assertion exchange succeeded for connector ${c.name} (expires ${new Date(expiresAt).toISOString()})`);
          } catch (err) {
            // Exchange failed — connector cannot be mounted. Log and continue (don't abort the task).
            console.error(`[Worker ${worker.id}] Assertion exchange failed for connector ${c.name}:`, err);
          }
        }

        const totalMounted = Object.keys(queryOptions.mcpServers).length - 1; // subtract 'buildd'
        console.log(`[Worker ${worker.id}] Merged ${totalMounted} MCP connector(s) into query options`);
      }

      // A fix run's one sanctioned history rewrite (own-branch-rewrite.ts): rebase
      // its own PR head onto the base, dropping named commits, force-pushed with a
      // lease on the head the run started from. Claude backend only (in-process
      // MCP); mounted before .mcp.json so a repo server cannot take the name.
      if (!isCodexTask) {
        const ownBranchBinding = resolveOwnBranchBinding({
          worktreePath: worker.worktreePath,
          branch: worker.branch,
          context: task.context as Record<string, unknown> | null,
          targetBranch: gitConfig?.targetBranch ?? null,
          defaultBranch: gitConfig?.defaultBranch ?? null,
          remoteHeadAtStart: worker.worktreePath && worker.branch ? await readRemoteHead(worker.worktreePath, worker.branch) : null,
        });
        if (ownBranchBinding) {
          (queryOptions.mcpServers as Record<string, unknown>)[OWN_BRANCH_SERVER_NAME] = await createOwnBranchRewriteServer(ownBranchBinding, (r) => {
            this.addMilestone(worker, {
              type: 'status',
              label: r.ok ? `Rewrote own PR branch onto ${r.base}${r.dropped.length ? `, dropped ${r.dropped.length} commit(s)` : ''}` : `Branch rewrite refused: ${r.reason}`,
              ts: Date.now(),
            });
          });
          systemPrompt.append = (systemPrompt.append ?? '') + ownBranchRewritePromptSection(ownBranchBinding);
        }
      }

      // Inject HTTP MCP servers from .mcp.json in cwd into queryOptions.mcpServers,
      // resolving ${VAR} references (url and headers) using headerExpansionEnv
      // (mcpSecrets; ${BUILDD_API_KEY} via builddMcpCredential). Claude Code SDK does not
      // expand ${VAR} in HTTP server headers when reading .mcp.json — servers with
      // unresolved refs would connect without auth and receive 401 (which the
      // agent sees as "OAuth required"), so they are skipped and warned instead.
      // Connectors already in queryOptions.mcpServers take precedence (see
      // PRECEDENCE in mcp-json.ts). buildd is reserved. Codex path handles its own
      // .mcp.json injection above, through the same expansion helper.
      if (!isCodexTask) {
        const cwdMcpJsonPath = join(cwd, '.mcp.json');
        if (existsSync(cwdMcpJsonPath)) {
          try {
            const cwdMcpData = JSON.parse(readFileSync(cwdMcpJsonPath, 'utf-8'));
            const { servers, skipped } = resolveMcpJsonHttpServers(cwdMcpData, headerExpansionEnv, {
              requireHttpType: true,
              isTaken: name => Boolean(queryOptions.mcpServers[name]),
              builddCredential: builddMcpCredential,
            });
            for (const srv of servers) {
              queryOptions.mcpServers[srv.name] = { type: 'http', url: srv.url, headers: srv.headers };
              console.log(`[Worker ${worker.id}] Injected .mcp.json server "${srv.name}" into queryOptions (${Object.keys(srv.headers).length} header(s))`);
            }
            for (const sk of skipped) {
              console.warn(`[Worker ${worker.id}] ${describeSkippedMcpServer(sk)}`);
            }
          } catch {
            console.warn(`[Worker ${worker.id}] Failed to read .mcp.json for MCP injection`);
          }
        }
      }

      // Defence in depth, not the gate (see pr-mutation-enforcement.ts): deny the
      // shell `gh pr` mutation subcommands and known connector PR-write tool names
      // for roles that have no legitimate reason to reach for them. Placed after all
      // mcpServers mounting above so mountedServerNames reflects the final set.
      (queryOptions as any).disallowedTools = withHeadlessToolDeny(applyPrMutationDeny((queryOptions as any).disallowedTools, {
        roleSlug: task.roleSlug,
        hasApiKey: !!this.config.apiKey,
        mountedServerNames: Object.keys(queryOptions.mcpServers ?? {}),
      }));

      // MCP pre-flight: verify all connector-required servers are mounted and
      // reachable BEFORE the agent loop starts. Connectors are servers the role
      // explicitly opted into via connectorRefs — their absence means the agent
      // cannot perform its primary function and will improvise (historical
      // incidents: Cue secret scavenged from disk, DISPATCH_API_KEY resolved from
      // headers and called directly). Hard-fail here so the failure surfaces in
      // Health and get_error_traces rather than propagating as a silent workaround.
      // Optional connectors (gateway ones the role never listed) are probed too,
      // but a failed one is dropped from the session with a prompt note instead.
      const probedConnectorNames = (claimConnectors ?? []).map(c => c.name);
      if (probedConnectorNames.length > 0) {
        const optionalConnectorNames = new Set((claimConnectors ?? []).filter(c => c.optional).map(c => c.name));
        const preflightResult = await runMcpPreflight({
          mcpServers: queryOptions.mcpServers as Record<string, { type: string; url?: string; headers?: Record<string, string>; command?: string }>,
          requiredConnectorNames: probedConnectorNames,
        });
        const settled = settleOptionalConnectorFailures(
          queryOptions.mcpServers as Record<string, unknown>,
          preflightResult.failures,
          optionalConnectorNames,
        );
        worker.pendingErrorTraces ??= [];
        for (const failure of settled.dropped) {
          console.warn(`[Worker ${worker.id}] MCP pre-flight: optional connector ${failure.server} dropped — ${failure.reason}`);
          worker.pendingErrorTraces.push({
            pattern: 'mcp_preflight_optional_dropped',
            excerpt: `MCP_PREFLIGHT_OPTIONAL_DROPPED: ${failure.server} — ${failure.reason}`,
            source: 'preflight',
          });
        }
        if (settled.promptNote) {
          systemPrompt.append = (systemPrompt.append ?? '') + '\n\n' + settled.promptNote;
          this.addMilestone(worker, { type: 'status', label: `Optional connector unavailable, started without it: ${settled.dropped.map(f => f.server).join(', ')}`, ts: Date.now() });
        }
        if (settled.required.length > 0) {
          for (const failure of settled.required) {
            console.error(`[Worker ${worker.id}] MCP pre-flight FAILED: ${failure.server} — ${failure.reason}`);
          }
          const firstFailure = settled.required[0];
          const errorMsg = `MCP_PREFLIGHT_FAILED: ${firstFailure.server} unreachable — ${firstFailure.reason}. Check workspace resolution and connector credential injection.`;
          // Buffer error traces so they surface in get_error_traces
          for (const failure of settled.required) {
            worker.pendingErrorTraces.push({
              pattern: 'mcp_preflight_failed',
              excerpt: `MCP_PREFLIGHT_FAILED: ${failure.server} — ${failure.reason}`,
              source: 'preflight',
            });
          }
          this.addMilestone(worker, { type: 'status', label: `MCP preflight failed: ${settled.required.map(f => f.server).join(', ')}`, ts: Date.now() });
          const preflightErr = new Error(errorMsg) as Error & { mcpPreflightFailures?: McpPreflightFailure[] };
          preflightErr.mcpPreflightFailures = settled.required;
          throw preflightErr;
        }
        const verified = probedConnectorNames.length - settled.dropped.length;
        console.log(`[Worker ${worker.id}] MCP pre-flight passed: ${verified} connector(s) verified`);
        this.addMilestone(worker, { type: 'status', label: `MCP pre-flight passed (${verified} connector${verified !== 1 ? 's' : ''})`, ts: Date.now() });
      }

      // Tier-2 read-jail: Claude tasks only (Codex has no PreToolUse hooks).
      // Denies Read/Glob/Grep calls to sibling worktrees, ~/.buildd/, and per-worker
      // credential dirs — enforced as the first PreToolUse hook so it fires before
      // the permission hook and cannot be overridden by permission suggestions.
      const readJailPrefixes = !isCodexTask
        ? buildReadJailDeniedPrefixes(repoPath)
        : null;

      // Attach permission hook (blocks dangerous commands, allows safe bash),
      // tool activity hook (clears toolInFlight after each tool),
      // and lifecycle hooks (TaskCompleted, SubagentStart, SubagentStop).
      const stagedCfg = resolveStagedConfig(stagedGitConfig(gitConfig as any, (task as any).workspace?.gitConfig) as any, String((task as any).id ?? ''));
      queryOptions.hooks = {
        PreToolUse: [
          ...(readJailPrefixes
            ? [{ hooks: [this.hookFactory.createReadJailHook(worker, cwd, readJailPrefixes)] }]
            : []),
          // Worktree confinement: a nested worktree's session must not cd into,
          // run in, or edit the primary clone (or a sibling worktree). Claude
          // only — Codex has no PreToolUse seam. See worktree-confinement.ts.
          ...(!isCodexTask && cwd !== repoPath
            ? [{ hooks: [this.hookFactory.createWorktreeConfinementHook(worker, cwd, repoPath)] }]
            : []),
          // claude.ai artifact gate: read/list/get when opted in, publish only
          // for producer roles, delete never. Registered even when not opted
          // in, so a tool that shows up some other way is still refused.
          ...(!isCodexTask
            ? [{ hooks: [this.hookFactory.createClaudeAiArtifactHook(worker, worker.claudeAiArtifacts ?? 'off')] }]
            : []),
          { hooks: [this.hookFactory.createPermissionHook(worker, { inputPolicy })] },
          // Verify guard (verify-guard.ts): a whole-project test, typecheck or
          // build may not be capped below the time it needs, and complete_task
          // is refused while the last test / typecheck / lint failed with no
          // later pass. Claude only: Codex has no PreToolUse seam.
          ...(!isCodexTask
            ? [{ hooks: [createVerifyGuardHook({ worker, isReviewer: Boolean(task.context?.reviewerFor) })] }]
            : []),
          // Self-review recording (self-review-guard.ts): after the verify guard,
          // so its refusal wins. Records only, never denies; off by default.
          ...(!isCodexTask && stagedCfg.mode !== 'acting'
            ? [{ hooks: [createSelfReviewGuardHook({ worker, task: { ...(task as any), specCriterionIds: deriveSpecCriterionIds(task), taskClass: (task as any).taskClass ?? null, mode: (task as any).mode ?? null }, mode: resolveSelfReviewMode(gitConfig as any), addMilestone: m => this.addMilestone(worker, m) })] }]
            : []),
          // Staged self-review acting mode (staged-self-review.ts): treatment
          // arm is denied once with an intent checklist; control and
          // recording only record. Replaces the recording-only hook above.
          ...stagedSelfReviewPreToolUse({
            cfg: stagedCfg, isCodexTask, worker,
            task: { ...(task as any), specCriterionIds: deriveSpecCriterionIds(task), taskClass: (task as any).taskClass ?? null, mode: (task as any).mode ?? null },
            record: createStagedRecorder(worker, m => this.addMilestone(worker, m)),
            hookOverrides: { turns: () => worker.assistantTurns },
          }),
          // Deps gate (cloud): while the install runs behind the session,
          // hold the Bash commands that need it. After the permission hook,
          // so a command it refuses never waits. See deps-gate.ts.
          ...(!isCodexTask && depsJobs.get(worker)
            ? [{
                matcher: 'Bash',
                timeout: DEPS_GATE_HOOK_TIMEOUT_S,
                hooks: [createDepsGateHook(depsJobs.get(worker)!.job, depsJobs.get(worker)!.stats)],
              }]
            : []),
          // Path-claim hook: auto-claims file paths on Edit/Write/MultiEdit (§6c).
          // Advisory + fail-open — never blocks the edit; Codex tasks have no PreToolUse hooks.
          ...(!isCodexTask
            ? [{ hooks: [this.hookFactory.createPathClaimHook(worker)] }]
            : []),
          // Ship checkpoint (both modes): before a push, create_pr or
          // completion, recompute the task's owned file set and reconcile it
          // with the server; enforce mode refuses the ship on a blocked path
          // or on coverage the server could not confirm (ship-checkpoint.ts).
          // Checkpoint enforcement (a Bash write is found here after it
          // happened), not a pre-edit guarantee. Codex has no seam for this;
          // its writes reach the server through the sync tick's deltas.
          // Timeout covers the base fetch plus every retried round trip.
          ...(!isCodexTask
            ? [{
                timeout: Math.ceil((CHECKPOINT_FETCH_DEADLINE_MS + SHIP_CHECKPOINT_ATTEMPTS * CHECKPOINT_SYNC_DEADLINE_MS
                  + SHIP_CHECKPOINT_BACKOFF_MS.reduce((a, b) => a + b, 0)) / 1000) + 15,
                hooks: [this.hookFactory.createPathCheckpointGuardHook(worker, (w, source) =>
                  runShipCheckpoint(w, source, {
                    buildd: this.buildd,
                    addMilestone: (wk, m) => this.addMilestone(wk, m),
                    refreshBase: true,
                  }))],
              }]
            : []),
          // Command-loop tasks: verify before the agent's own complete_task
          // lands, so the server's loop decision sees the evidence. Timeout
          // is the command's own budget plus headroom for the PATCH — the
          // SDK's default hook timeout would cut a full-length run short.
          // Codex has no PreToolUse seam: an agent-authored completion there
          // still reaches the server without evidence.
          ...(!isCodexTask && task.loopConfig?.exitCondition?.type === 'command'
            ? [{
                matcher: BUILDD_MCP_TOOL_MATCHER,
                timeout: Math.ceil(VERIFICATION_COMMAND_TIMEOUT_MS / 1000) + 30,
                hooks: [this.hookFactory.createLoopVerificationHook(worker, () => this.runLoopVerification(worker, task, cwd))],
              }]
            : []),
          // Resumed checkpoint that failed readiness at start: re-run the same
          // command before every push, create_pr and successful complete_task,
          // and refuse the call until it passes (resumed-readiness.ts). Only
          // ever set for a backend with this seam, so never for Codex.
          ...(deferredReadiness
            ? [{
                timeout: Math.ceil((deferredReadiness.step.timeoutMs ?? 180_000) / 1000) + 15,
                hooks: [createResumedReadinessGuard({
                  deferred: deferredReadiness,
                  cwd,
                  env: cleanEnv,
                  milestone: (label) => this.addMilestone(worker, { type: 'status', label, ts: Date.now() }),
                })],
              }]
            : []),
          // Workspace preflight (workflow-state-kernel.md §6.10, S31): the cheap
          // checks CI would fail on run before a push or create_pr; a failure
          // denies that call with the output as the agent's next instruction.
          // Off unless gitConfig.preflight.commands lists any. Codex has no seam.
          ...preflightHookEntries({
            gitConfig, isCodexTask, cwd,
            milestone: (label) => this.addMilestone(worker, { type: 'status', label, ts: Date.now() }),
          }) as unknown as Array<{ timeout: number; hooks: HookCallback[] }>,
        ],
        PostToolUse: [
          { hooks: [this.hookFactory.createToolActivityHook(worker)] },
          { hooks: [this.hookFactory.createMergeLedgerHook(worker)] },
        ],
        PostToolUseFailure: [{ hooks: [this.hookFactory.createMcpFailureHook(worker, queryOptions.mcpServers, this.config.apiKey)] }],
        Notification: [{ hooks: [this.hookFactory.createNotificationHook(worker)] }],
        PreCompact: [{ hooks: [this.hookFactory.createPreCompactHook(worker)] }],
        PermissionRequest: [{ hooks: [this.hookFactory.createPermissionRequestHook(worker)] }],
        TaskCompleted: [{ hooks: [this.hookFactory.createTaskCompletedHook(worker)] }],
        SubagentStart: [{ hooks: [this.hookFactory.createSubagentStartHook(worker)] }],
        SubagentStop: [{ hooks: [this.hookFactory.createSubagentStopHook(worker)] }],
        Stop: [{ hooks: [this.hookFactory.createStopHook(worker)] }],
        ConfigChange: [{ hooks: [this.hookFactory.createConfigChangeHook(worker, gitConfig?.blockConfigChanges ?? false)] }],
      };

      // canUseTool: forward background agent permission prompts to the user instead of
      // auto-denying (SDK v0.3.186). agentID and requestId (v0.3.199) identify the
      // specific subagent and request for multi-agent routing.
      queryOptions.canUseTool = this.hookFactory.createCanUseToolCallback(worker, bypassPermissions);

      // Phase 2A — Codex role/skills/context via AGENTS.md.
      //
      // Claude receives its persona via systemPrompt.append (see the role
      // persona block above), skills via the
      // Skill() allowlist, and CLAUDE.md via settingSources. Codex's ThreadOptions
      // has none of these (no instructions/system-prompt option in codex-sdk@0.44.0),
      // and there is no Skill tool. We therefore compose a single instruction
      // document — role persona + INLINED skill content + (optionally) project
      // CLAUDE.md — and deliver it through Codex's native AGENTS.md, which it
      // re-reads from cwd on every turn (durable across the multi-turn
      // output-requirement-nudge/steering loop below, unlike a
      // first-turn-only prompt preamble). Must run before promptArg is built
      // so the prompt pointer below is included.
      // Whatever backend this run uses, first clear what a killed earlier run
      // left in this checkout (stale skip-worktree flag, stale exclude line).
      await healStaleCodexAgentsMd(cwd);
      if (isCodexTask) {
        try {
          // Role persona — the same claim-delivered text Claude appends to its
          // system prompt above, so the two backends cannot disagree about who
          // the agent is. This used to be read off the role dir's CLAUDE.md,
          // which only exists for a role packaged to R2: a seeded role gave
          // Codex no persona at all, and Claude none either.
          const rolePersona = worker.roleInstructions?.content || undefined;

          // Project instructions: include repo CLAUDE.md content when the workspace
          // opts into CLAUDE.md (mirrors Claude's settingSources project). We read
          // CLAUDE.md only — not a pre-existing AGENTS.md, which writeCodexAgentsMd
          // appends to (reading it back would duplicate content into our section).
          let projectInstructions: string | undefined;
          if (useClaudeMd) {
            const claudeMdPath = join(cwd, 'CLAUDE.md');
            if (existsSync(claudeMdPath)) {
              projectInstructions = readFileSync(claudeMdPath, 'utf-8');
            }
          }

          const instructionBody = buildCodexInstructionDoc({
            rolePersona,
            skillBundles: (skillBundles || []).map(b => ({ slug: b.slug, name: b.name, content: b.content })),
            projectInstructions,
          });

          codexAgentsMd = await writeCodexAgentsMd(cwd, instructionBody);
          console.log(`[Worker ${worker.id}] Wrote Codex AGENTS.md (${codexAgentsMd.existed ? 'appended to existing' : 'created'}) at ${codexAgentsMd.path}`);

          // Short pointer in the prompt so the very first turn is anchored to the
          // file even before the model decides to read it. AGENTS.md carries the
          // durable detail; this is just a nudge.
          promptText = `Read AGENTS.md in the working directory for your role and applicable skills.\n\n${promptText}`;
        } catch (err) {
          console.error(`[Worker ${worker.id}] Failed to write Codex AGENTS.md:`, err);
        }
      }

      // A closing turn resumes a session whose history already holds the full
      // task prompt. Send ONLY the closing instruction — rebuilding the prompt
      // re-sent every section (workflow, output requirement, memory) as if it
      // were a fresh task, inviting the model to start over.
      if (isClosingTurn) promptText = task.description;

      // One composition record per prompt build — what the workspace-memory
      // block cost, on the durable rail the concluded memory-digest
      // experiment left behind (see memory-digest-policy.ts).
      //
      // Deliberately emitted HERE — below the Codex AGENTS.md prepend above and
      // below the tenant-context append — because this is the last line that
      // mutates promptText. Built any earlier, promptBytes is short by whatever
      // a later branch adds and memoryShare is correspondingly inflated.
      const composition = buildPromptCompositionRecord({
        memory: built.memory,
        promptText,
        backend: task.backend,
        taskMatchDerivedBy: taskMemory.derivedBy,
        sections: built.sections,
      });
      sessionLog(worker.id, 'info', 'prompt-composition', JSON.stringify(composition), task.id);
      // Also on stdout, as a live "is this firing at all" signal. Whether
      // that outlives the process is a property of the deployment's launcher,
      // not of this code: the reference one appends to a container-local file
      // inside a restart loop, so it accumulates history but is unrotated and
      // dies with the container. Neither sink is a queryable rail.
      console.log('[prompt-composition]', JSON.stringify({ workerId: worker.id, taskId: task.id, ...composition }));
      // Durable, queryable rail: neither of the above survives long enough or
      // is queryable enough to analyse the arm across a task's retry chain.
      const { buffer: promptCompositionBuffer, nextBuildIndex } = appendPromptCompositionEvent(
        worker.pendingPromptCompositionEvents,
        worker.promptBuildIndex,
        composition,
        Date.now(),
      );
      worker.pendingPromptCompositionEvents = promptCompositionBuffer;
      worker.promptBuildIndex = nextBuildIndex;

      // Build prompt: use AsyncIterable<SDKUserMessage> when images are attached,
      // so image content blocks are included in the initial message to the agent.
      const promptArg: string | AsyncIterable<SDKUserMessage> = imageBlocks.length > 0 && !isClosingTurn
        ? (async function* () {
            yield buildUserMessage([
              { type: 'text', text: promptText },
              ...imageBlocks,
            ]);
          })()
        : promptText;

      // Infer sandboxMode from task.kind when not explicitly set
      const taskSandboxMode = (task.context as any)?.sandboxMode as 'read-only' | 'workspace-write' | undefined
        || inferSandboxMode(task.kind);

      // Select agent backend (claude default, codex if task.backend === 'codex')
      const taskBackend = (task.backend || 'claude') as 'claude' | 'codex';

      const backend = createBackend(taskBackend, taskBackend === 'claude' ? {
        options: queryOptions as Record<string, unknown>,
        inputStream,
        onInit: (qi: ReturnType<typeof query>) => {
          // Wire up queryInstance for rewindFiles() and model capability discovery
          const session = this.sessions.get(worker.id);
          if (session) {
            session.queryInstance = qi;
            session.backend = backend as ClaudeBackend;
          }
          discoverModelCapabilities(qi, worker, {
            effort: configuredEffort,
            thinking: configuredThinking,
            extendedContext,
          }, sessionModel, (e: any) => this.emit(e));
        },
      } : {
        // Codex branch: wire the shared MessageStream so nudge/steering
        // enqueues drive multi-turn runs on a persistent Codex thread (Phase 1B),
        // mirroring how the Claude branch consumes `inputStream` via streamInput.
        inputStream,
      });

      // Stream responses, nudging the agent while the session is still alive
      // when an explicit output requirement (PR/artifact) isn't met yet.
      // (resultSubtype itself is declared above the try — see comment there.)
      let outputReqNudgeCount = 0;
      // A closing/nudge turn is one bounded extra turn: the in-loop nudge must
      // not stretch it into more.
      const maxOutputReqNudges = isClosingTurn ? 0 : 2;

      // Codex rejects Claude model ids ("claude-* not supported with a ChatGPT
      // account"). The runner's configured model is Claude by default, so for Codex
      // tasks strip a Claude model id and let Codex use the account default (or a
      // genuine codex model id passes through). Claude tasks are unaffected.
      const backendModel = localModel
        ? localModel.model
        : isCodexTask && /^claude/i.test(sessionModel || '')
          ? undefined
          : sessionModel;

      emitPhase('session_start');
      const backendStream = backend.runStreamed({
        prompt: promptArg as string | AsyncIterable<unknown>,
        sessionId: invocationSessionId,
        cwd,
        ...(backendModel ? { model: backendModel } : {}),
        ...(maxTurns ? { maxTurns } : {}),
        sandboxMode: taskSandboxMode,
        env: cleanEnv,
        // R3: the Claude backend bakes abortController into its query options;
        // the Codex backend reads this signal to break its turn loop (no SDK
        // interrupt exists — breaking the event for-await kills `codex exec`).
        signal: abortController.signal,
        // R5: a Codex follow-up resumes the prior thread by id. resumeSessionId
        // carries worker.codexThreadId for Codex tasks (set by resumeSession).
        ...(resumeSessionId && taskBackend === 'codex' ? { resumeThreadId: resumeSessionId } : {}),
        ...(maxBudgetUsd ? { maxBudgetUsd } : {}),
        ...(task.outputSchema ? { outputSchema: task.outputSchema as Record<string, unknown> } : {}),
        sandboxConfinement: getIsolationRecord().codex[taskSandboxMode ?? 'workspace-write'],
        // R-5: danger-full-access only for a run decided reduced above.
        allowReducedConfinement: isolationDecision.mode === 'reduced',
        onProgress: async (msg: unknown) => {
          const sdkMsg = msg as any;
          // Capture result metadata for post-loop handling
          if (sdkMsg.type === 'result') {
            resultSubtype = sdkMsg.subtype;
            console.log(`[Worker ${worker.id}] SDK result: subtype=${sdkMsg.subtype}, worker.status=${worker.status}`);
            if (worker.status === 'waiting') {
              console.log(`[Worker ${worker.id}] ⚠️ Result received while still waiting — toolUseId=${worker.waitingFor?.toolUseId}`);
            }
            if (sdkMsg.structured_output && typeof sdkMsg.structured_output === 'object') {
              structuredOutput = sdkMsg.structured_output;
            }
          }
          await this.handleMessage(worker, sdkMsg as SDKMessage);
        },
      });
      // A closing turn's own error result / thrown error ends its stream
      // instead of throwing: see guardClosingTurnStream. The post-loop logic
      // below then records the outcome and runs the ordinary fallback.
      const eventStream = isClosingTurn
        ? guardClosingTurnStream(backendStream, abortController.signal, (err) => {
          closingTurnFailure = resultSubtype === 'error_max_turns' ? 'max_turns' : 'error';
          sessionLog(worker.id, 'warn', 'closing_turn_failed', `reason=${closingTurnFailure} subtype=${resultSubtype ?? 'none'} error=${err.slice(0, 200)}`, worker.taskId);
        })
        : backendStream;
      for await (const event of eventStream) {
        if (event.type === 'error') {
          throw new Error(event.error);
        }

        // Codex took a queued message as its next turn's prompt: read.
        if (event.type === 'input_consumed') {
          this.acknowledgeInstructions(worker.id, this.instructionAcks.onInputConsumed(worker.id, event.uuids));
          continue;
        }

        if (event.type === 'turn_complete') {
          // Accumulate per-turn usage as the last-resort token source. Assistant
          // messages always carry usage, including on seat auth.
          if (event.usage) {
            const tally = worker.tokenTally ?? { inputTokens: 0, outputTokens: 0 };
            worker.tokenTally = {
              inputTokens: tally.inputTokens + (event.usage.inputTokens || 0),
              outputTokens: tally.outputTokens + (event.usage.outputTokens || 0),
            };
          }

          // Sync structured output from BackendEvent (Codex path — Claude uses onProgress)
          if (event.structuredOutput && typeof event.structuredOutput === 'object') {
            structuredOutput = event.structuredOutput as Record<string, unknown>;
          }

          // Output requirement gate: before letting the session end, verify the agent
          // created the required deliverable (PR or artifact). If not, nudge the agent
          // while the session is still alive rather than failing post-loop.
          let outputReqNudged = false;
          const outputReq = task.outputRequirement || 'auto';
          if (outputReqNudgeCount < maxOutputReqNudges) {
            // A create_pr *call* is not proof of a PR — GitHub can reject it
            // (e.g. 422 when the branch was never pushed). Only count a PR that
            // a create_pr result actually confirmed (worker.prCreated, set in
            // handleMessage from the tool result), or a commit carrying PR info.
            const hasPR = worker.prCreated === true ||
              worker.commits.some((c: any) => c.prUrl || c.prNumber);
            const nudge = outputRequirementNudge({
              outputRequirement: outputReq,
              roleSlug: task.roleSlug,
              hasPR,
              toolCalls: worker.toolCalls,
            });

            if (nudge) {
              const sessionRef = this.sessions.get(worker.id);
              if (sessionRef) {
                console.log(`[Worker ${worker.id}] Output requirement not met (${outputReq}) — nudging agent`);
                sessionLog(worker.id, 'info', 'output_requirement_nudge', outputReq, worker.taskId);
                this.addMilestone(worker, { type: 'status', label: `Output requirement nudge: ${outputReq}`, ts: Date.now() });
                worker.currentAction = `Creating ${outputReq === 'pr_required' ? 'PR' : 'deliverable'}...`;
                this.emit({ type: 'worker_update', worker });
                sessionRef.inputStream.enqueue(buildUserMessage(nudge, { sessionId: invocationSessionId }));
                outputReqNudged = true;
                outputReqNudgeCount++;
              }
            }
          }
          if (outputReqNudged) {
            continue; // Keep session alive — agent needs to create the deliverable
          }

          // A steering message queued during the turn that just ended is
          // delivered at this boundary, not dropped: Codex takes it as the next
          // turn's prompt (it parks on the input stream after turn.completed).
          if ((this.sessions.get(worker.id)?.inputStream.pending ?? 0) > 0) {
            continue;
          }

          // No more turns to force — the SDK session ended naturally (or the
          // worker is waiting/errored). Let post-loop cleanup below handle
          // completion, including the fallback-summary path when the agent
          // never called complete_task itself.
          break;
        }

        if (event.type === 'progress' && event.message) {
          const lines = event.message.split('\n');
          for (const line of lines) {
            if (line.trim()) {
              worker.output.push(line);
              if (worker.output.length > 100) worker.output.shift();
              this.emit({ type: 'output', workerId: worker.id, line });
            }
          }
          worker.currentAction = event.message.slice(0, 120);
          worker.hasNewActivity = true;
          this.emit({ type: 'worker_update', worker });
        }

        // event.type === 'complete': backend loop ended naturally — break out
      }

      // If a newer session has been started (e.g. plan approval killed this one),
      // skip all post-loop cleanup to avoid overwriting the new session's state.
      const currentSession = this.sessions.get(worker.id);
      if (currentSession && currentSession.generation !== generation) {
        console.log(`[Worker ${worker.id}] Session generation mismatch (${generation} vs ${currentSession.generation}) — skipping post-loop cleanup`);
        sessionLog(worker.id, 'info', 'session_superseded', `gen=${generation} replaced by gen=${currentSession.generation}`, worker.taskId);
        return;
      }

      // Post-completion reap (checkStale watchdog): the worker already reached
      // done/error before its session was aborted. Nothing here describes an
      // outcome — let finally clean up and leave the worker record alone.
      if (currentSession?.reapedAt !== undefined) {
        sessionLog(worker.id, 'info', 'post_completion_reap_settled', `status=${worker.status} (post-loop)`, worker.taskId);
        return;
      }

      // Whatever mergiraf did in merges the hook did not see (a command it
      // did not recognise, a Codex session with no hooks) is recorded now.
      try {
        reportAgentMerges(worker, (label) => this.addMilestone(worker, { type: 'status', label, ts: Date.now() }));
      } catch (err) {
        console.warn(`[Worker ${worker.id}] mergiraf ledger sweep failed: ${err instanceof Error ? err.message : String(err)}`);
      }

      // inputAsRetry: AskUserQuestion triggered an abort. The worker is
      // PARKED waiting_input, not failed — a hard blocker with a pending
      // question is not a crash. Reporting this as 'failed' used to feed the
      // server's generic mission auto-retry gate (blind re-dispatch into the
      // same unanswered question before any human saw it) and the
      // failure-analytics / success-rate-by-role aggregates, and hid the task
      // behind deriveTaskPhase's failed-wins-over-waiting_input precedence
      // (apps/web/src/lib/task-presentation.ts) instead of its dedicated
      // 'waiting_input' phase. See docs/specs/human-in-the-loop-protocol.md.
      // `/respond` and `cleanupStuckWaitingInput` own the eventual resolution
      // (answer, or timeout after 4h/24h) — this path only parks.
      if (isParkedAbortError(worker.error)) {
        await this.parkNeedsInputAbort(worker);
        return;
      }

      // If the worker is waiting for user input (e.g. AskUserQuestion set status to 'waiting'),
      // don't overwrite that state with 'done'. The session ended naturally but the worker
      // needs human input before it can proceed.
      if (worker.status === 'waiting') {
        console.log(`[Worker ${worker.id}] Session ended while worker is waiting — skipping post-loop cleanup`);
        sessionLog(worker.id, 'info', 'session_ended_waiting', `waitingFor=${worker.waitingFor?.type}`, worker.taskId);
        return;
      }

      // Check if session actually did work or just errored
      // Only check early output (first 500 chars) to avoid false positives
      // from agent responses that discuss auth topics, and only for a session
      // that never ran a tool: a rejected credential fails the first model
      // call, so a session that used tools was authenticated. Without this, a
      // task ABOUT a 401 ("why does X return 401 Unauthorized") was failed as
      // an auth error after doing its work.
      const earlyOutput = worker.output.slice(0, 3).join('\n').toLowerCase();
      const authFailed = worker.toolCalls.length === 0 && isAuthError(earlyOutput);

      // The agent's complete_task failed on the transport (ECONNRESET, 5xx):
      // its outcome was decided, the server may not have heard it. Replay it
      // (bounded, confirmed by read-back) before anything below reads this
      // session as one that delivered nothing — that read is what turned a
      // transient platform error into a parked question.
      const completionReplay = !authFailed && worker.lastCompleteTaskAttempt?.transientFailure
        ? await this.replayAgentCompletion(worker)
        : null;

      if (authFailed) {
        // The session died on its first model call: the backend's own auth refusal.
        worker.modelLoginFailed = true;
        // Auth error - mark as failed, not completed
        sessionLog(worker.id, 'error', 'auth_error', 'Agent authentication failed — check API key', worker.taskId);
        this.addCheckpoint(worker, CheckpointEvent.TASK_ERROR);
        worker.status = 'error';
        worker.error = 'Agent authentication failed';
        worker.currentAction = 'Auth failed';
        worker.hasNewActivity = true;
        worker.completedAt = Date.now();
        await this.buildd.updateWorker(worker.id, {
          status: 'failed',
          error: 'Agent authentication failed - check API key',
          resultMeta: { closingTurnOutcome: 'skipped:auth_error' },
        });
        this.emit({ type: 'worker_update', worker });
        storeSaveWorker(worker);
        // Burn-loop guard (cache invalidation + exponential backoff) is applied
        // by the circuit-breaker block below, which classifies worker.error.
      } else if (resultSubtype === 'error_max_budget_usd' && !closingTurnFailure) {
        // The session hit its OWN per-session dollar cap (maxBudgetUsd). That
        // is a task-level stop, not a provider usage wall: report it as
        // sessionBudgetCapped, never budgetExhausted, with text that matches
        // no budget-exhaustion pattern — otherwise the server pauses the whole
        // backend and the claim breaker walls the seat for an hour.
        sessionLog(worker.id, 'error', 'session_budget_capped', 'maxBudgetUsd limit hit', worker.taskId);
        this.addCheckpoint(worker, CheckpointEvent.TASK_ERROR);
        const gitStats = await collectGitStats(this.sessions.get(worker.id)?.cwd, worker.id, worker.commits.length, worker.worktreeBaseRef, worker.worktreeBaseSha);
        worker.status = 'error';
        worker.error = SESSION_BUDGET_CAP_ERROR;
        worker.currentAction = 'Session cost cap';
        worker.hasNewActivity = true;
        worker.completedAt = Date.now();
        await this.buildd.updateWorker(worker.id, {
          status: 'failed',
          error: SESSION_BUDGET_CAP_ERROR,
          sessionBudgetCapped: true,
          milestones: worker.milestones,
          resultMeta: { closingTurnOutcome: 'skipped:session_budget_capped' },
          ...gitStats,
        });
        this.emit({ type: 'worker_update', worker });
        storeSaveWorker(worker);
      } else if (completionReplay !== 'landed' && prRequiredUnmet({ outputRequirement: task.outputRequirement, prCreated: worker.prCreated })) {
        // pr_required, but the session produced no runner-confirmed PR. Does
        // NOT require zero commits — the mission's own motivating case (dozens
        // of commits, no PR, a session that just stopped mid-wait) has real
        // commits, and classifying it is the whole point. Attempting
        // completion with nothing resolved would only earn the server's
        // generic "requires a pull request" 400, whose text buries the
        // agent's real explanation.
        const commitCountAtEntry = worker.commits.length;
        sessionLog(worker.id, 'warn', 'output_requirement_unmet', `pr_required (commits=${commitCountAtEntry})`, worker.taskId);

        // Classify why, then push, route or park — before giving up. The
        // session ended by its own choice (it paused to wait, stopped after a
        // denied tool, asked in prose), so failing outright throws away real
        // work the agent may still be able to hand over. Everything that is
        // not a voluntary end never reaches this branch (auth, budget and
        // rate-limit exits, aborts, needs_input parks and waiting workers all
        // returned above or went through the catch block).
        //
        // Bounded by SESSION_END_MAX_PUSHES (a counter), not by `isClosingTurn`
        // (a flag) — the counter is itself the recursion guard, so this check
        // runs even from within an already-pushed turn, up to the cap.
        const pushesSoFar = worker.sessionEndPushCount ?? 0;
        if (pushesSoFar < SESSION_END_MAX_PUSHES) {
          const remote = await this.remoteSessionState(worker);
          const resumeId = isCodexTask ? worker.codexThreadId : worker.sessionId;
          if (!remote.workerTerminal && !remote.taskCancelled && resumeId) {
            const label = classifySessionEnd({
              alreadyTerminalOnServer: false, // remote.workerTerminal is false here
              hasProgress: worker.commits.length > 0,
              backgroundJobOutstanding: isBackgroundJobOutstanding(worker),
              lastToolDeniedByRunner: lastToolWasDeniedByRunner(worker),
            });

            if (label === 'genuinely_blocked') {
              const routed = await this.routeGenuinelyBlocked(worker, task);
              if (routed.action === 'park') {
                await this.parkSessionEnd(worker, label, routed.disposition, routed.text, routed.reply);
                return;
              }
              if (routed.action === 'retry') {
                delegatedToClosingTurn = true;
                await this.pushSessionEnd(worker, cwd, task, label, routed.text, resumeId, structuredOutput);
                return;
              }
              // routed.action === 'fail' falls through to the standard failure below.
            } else {
              delegatedToClosingTurn = true;
              await this.pushSessionEnd(worker, cwd, task, label, SESSION_END_PUSH_TEXT[label], resumeId, structuredOutput);
              return;
            }
          }
        } else {
          // Cap reached: park with the classified reason recorded and visible,
          // rather than failing outright — the task may still be salvageable
          // by a person even though the runner is out of pushes to give it.
          const lastLabel: SessionEndLabel = worker.sessionEndPushes?.[worker.sessionEndPushes.length - 1]?.label ?? 'genuinely_blocked';
          await this.parkSessionEnd(
            worker, lastLabel, 'ask',
            `Used all ${SESSION_END_MAX_PUSHES} pushes. Nothing delivered.`,
          );
          return;
        }

        // Nothing pushed or parked above (not resumable, the push cap was
        // already spent in a way that fell through, or Jev decided this
        // should simply fail) — fail truthfully. A non-zero commit count
        // used to fall through to the server's own auto-detect-by-branch
        // lookup instead of failing locally; that case now gets a real
        // chance to resolve itself via a push first (above), so reaching
        // here with commits means that chance didn't change anything either.
        this.addCheckpoint(worker, CheckpointEvent.TASK_ERROR);
        const diagnosis = (worker.lastAssistantMessage || '').trim();
        const commitClause = commitCountAtEntry === 0 ? ' and no commits were made' : '';
        const errMsg = diagnosis
          ? `No PR was created${commitClause}. Agent's final report:\n\n${diagnosis}`
          : `No PR was created${commitClause} before the session ended (pr_required).`;
        worker.status = 'error';
        worker.error = errMsg;
        worker.currentAction = 'No deliverable produced';
        worker.hasNewActivity = true;
        worker.completedAt = Date.now();
        await this.buildd.updateWorker(worker.id, {
          status: 'failed',
          error: errMsg,
          // S30: an unmet output requirement after work is a hand-off failure, not a failed attempt.
          ...handOffUnproven(
            await collectGitStats(this.sessions.get(worker.id)?.cwd, worker.id, worker.commits.length, worker.worktreeBaseRef, worker.worktreeBaseSha),
            worker.commits.length,
          ),
          milestones: worker.milestones,
          resultMeta: {
            closingTurnOutcome: isClosingTurn
              ? (closingTurnFailure ? `declined:${closingTurnFailure}` as const : 'declined' as const)
              : 'skipped:no_deliverable' as const,
            ...(worker.sessionEndPushes?.length ? { sessionEndPushes: worker.sessionEndPushes } : {}),
          },
        });
        this.emit({ type: 'worker_update', worker });
        storeSaveWorker(worker);
      } else {
        // Actually completed
        sessionLog(worker.id, 'info', 'session_complete', `resultSubtype=${resultSubtype}`, worker.taskId);

        // Closing turn: a session that ends up here ended naturally with no
        // error signal, which is exactly the shape that silently produces a
        // summarySource:'fallback' completion when the agent never called
        // complete_task. Give it ONE resumed turn to author its own outcome
        // before falling back to whatever it last said.
        //
        // Only the top-level invocation (isClosingTurn=false) makes this
        // decision. The closing turn's own natural end (isClosingTurn=true)
        // always falls straight through to the completion payload below,
        // authored or not — recursing a second time would turn a bounded
        // one-shot into an unbounded chain.
        let closingTurnOutcome: 'authored' | 'declined' | `declined:${string}` | `skipped:${string}` | undefined;
        let remoteState: { workerTerminal: boolean; taskCancelled: boolean } | undefined;
        if (isClosingTurn) {
          // Server state is the authority on whether complete_task landed —
          // so a closing turn that made the call and THEN ran out of turns
          // (or errored) still counts as authored.
          closingTurnOutcome = (await this.isAlreadyTerminalOnServer(worker))
            ? 'authored'
            : closingTurnFailure ? `declined:${closingTurnFailure}` : 'declined';
        } else if (structuredOutput) {
          // The session authored its outcome through the SDK's structured
          // output (a task with an outputSchema, e.g. a reviewer verdict) —
          // that IS the result, delivered in the completion payload below.
          // Such sessions never call complete_task, so "not terminal on the
          // server" is expected here, not a missing outcome. A closing turn
          // would prompt the agent to call complete_task, and that call
          // carries no structuredOutput — terminalising the worker without
          // the verdict and refusing this payload, which has it.
          closingTurnOutcome = 'skipped:structured_output';
        } else if (!(remoteState = await this.remoteSessionState(worker)).workerTerminal) {
          const resumeId = isCodexTask ? worker.codexThreadId : worker.sessionId;
          if (remoteState.taskCancelled) {
            // The task was cancelled under this session. A closing turn
            // would only ask the agent to call complete_task, which the MCP
            // write fence refuses for a cancelled task — a whole extra turn
            // spent to be told TASK CANCELLED again.
            closingTurnOutcome = 'skipped:task_cancelled';
          } else if (!resumeId) {
            closingTurnOutcome = 'skipped:not_resumable';
          } else {
            sessionLog(worker.id, 'info', 'closing_turn_attempt', `resume=${resumeId}`, worker.taskId);
            this.addMilestone(worker, { type: 'status', label: 'Session ended without complete_task — giving one closing turn', ts: Date.now() });
            const closingTask: BuilddTask = { ...task, description: CLOSING_TURN_INSTRUCTION };
            delegatedToClosingTurn = true;
            await this.startSession(worker, cwd, closingTask, resumeId, true, structuredOutput);
            // The nested call above owns this worker's entire completion
            // lifecycle from here (its own post-loop logic runs this exact
            // branch again with isClosingTurn=true, decides authored vs
            // declined, and sends the one completion PATCH). Sending a
            // second one here would race it.
            return;
          }
        }
        // Else: already terminal at the top level — the agent's own
        // complete_task call won the race before this decision was made.
        // closingTurnOutcome stays undefined and nothing below is aware a
        // closing turn was ever considered, so this path is byte-identical
        // to before this feature existed: the completion PATCH below is
        // still built and sent, the server still refuses it (abort: true),
        // and persistTerminalMetrics still runs exactly as it always has.

        // A clean completion proves the credential works — reset the auth-failure
        // backoff so claims resume at full cadence.
        this.consecutiveAuthFailures = 0;
        const gitStats = await collectGitStats(this.sessions.get(worker.id)?.cwd, worker.id, worker.commits.length, worker.worktreeBaseRef, worker.worktreeBaseSha);

        // The checkpoint is the one "Task completed" entry; a status milestone
        // with the same label beside it logged the completion twice.
        this.addCheckpoint(worker, CheckpointEvent.TASK_COMPLETED);
        worker.currentAction = 'Completed';
        worker.hasNewActivity = true;
        worker.completedAt = Date.now();
        this.workerSync.recordCycleTime(worker);
        this.probedWorkers.delete(worker.id);  // Clean up probe tracking
        // Generate follow-up prompt suggestions if Stop hook didn't already
        if (!worker.promptSuggestions || worker.promptSuggestions.length === 0) {
          worker.promptSuggestions = generatePromptSuggestions(worker);
          if (worker.promptSuggestions.length > 0) {
            console.log(`[Worker ${worker.id}] Prompt suggestions (fallback): ${worker.promptSuggestions.join('; ')}`);
          }
        }
        // Aggregate token counts: per-model breakdown → result totals → per-turn
        // tally. The fallbacks matter on OAuth, where byModel is never populated
        // and tokens are the only real consumption signal (cost is always 0).
        // Read for usage aggregation only. The toolCounts block below can
        // CREATE worker.resultMeta, so this snapshot must never be what the
        // PATCH sends — see the re-read after them.
        const sdkResultMeta = worker.resultMeta || undefined;
        const totals = aggregateUsage(sdkResultMeta, worker.tokenTally ?? { inputTokens: 0, outputTokens: 0 });
        const inputTokens = totals?.inputTokens;
        const outputTokens = totals?.outputTokens;

        // Tool histogram: attach the full per-tool-name counts; skipped entirely when no tool ran
        // so a provision-failed worker doesn't get a resultMeta shell it never earned.
        // The Bash sub-classification rides the same object: a bucket histogram
        // is only useful next to the tool histogram it decomposes. Omitted when
        // the session made no Bash call, so absence stays distinguishable from
        // "made Bash calls, none of them searches".
        const toolCounts = worker.toolCounts ?? {};
        const bashCommandCounts = worker.bashCommandCounts;
        const fileToolAreas = worker.fileToolAreas;
        const measured = {
          ...(Object.keys(toolCounts).length > 0 ? { toolCounts } : {}),
          ...(bashCommandCounts && bashCommandCounts.total > 0 ? { bashCommandCounts } : {}),
          ...(fileToolAreas && Object.keys(fileToolAreas).length > 0 ? { fileToolAreas } : {}),
          ...(worker.stagedSelfReview && worker.stagedSelfReview.length > 0 ? { stagedSelfReview: worker.stagedSelfReview } : {}),
        };
        if (Object.keys(measured).length > 0) {
          if (worker.resultMeta) {
            Object.assign(worker.resultMeta, measured);
          } else {
            worker.resultMeta = {
              stopReason: null,
              durationMs: 0,
              durationApiMs: 0,
              numTurns: 0,
              modelUsage: {},
              ...measured,
            };
          }
        }

        // Closing-turn outcome: only present when this invocation actually
        // made (or explicitly skipped) a closing-turn decision above — never
        // set on the already-terminal top-level race, which is what keeps
        // that path's payload byte-identical to before this field existed.
        if (closingTurnOutcome !== undefined) {
          if (worker.resultMeta) {
            worker.resultMeta.closingTurnOutcome = closingTurnOutcome;
          } else {
            worker.resultMeta = {
              stopReason: null,
              durationMs: 0,
              durationApiMs: 0,
              numTurns: 0,
              modelUsage: {},
              closingTurnOutcome,
            };
          }
        }

        // A completion that followed one or more session-end-classification.ts
        // pushes — "pushes per session and how often a push led to delivery"
        // needs this on the SUCCESS path too, not just the failure path (see
        // the hard-failure resultMeta below), or a push that worked would be
        // invisible to that query.
        if (worker.sessionEndPushes?.length) {
          if (worker.resultMeta) {
            worker.resultMeta.sessionEndPushes = worker.sessionEndPushes;
          } else {
            worker.resultMeta = {
              stopReason: null,
              durationMs: 0,
              durationApiMs: 0,
              numTurns: 0,
              modelUsage: {},
              sessionEndPushes: worker.sessionEndPushes,
            };
          }
        }

        // Re-read AFTER the blocks above. Each one can assign a brand-new
        // object to worker.resultMeta (the SDK never emitted a result
        // message, e.g. the provision-failure path), and the completion PATCH
        // used to spread a const captured before them — so on exactly the
        // path whose comment promises the metrics "travel with the
        // completion payload", the toolCounts objects were built and
        // then silently dropped.
        const resultMeta = worker.resultMeta || undefined;

        // Loop-until-verified: run verification command and collect evidence (spec §2).
        // Only executes for loopConfig.exitCondition.type='command'; other types need no
        // runner work (pr_checks_green = server reads webhooks; structured_predicate =
        // server reads the structuredOutput field already in this payload).
        //
        // This evidence only decides the loop when THIS payload is the first
        // terminal write. When the agent called complete_task itself, the
        // server has already decided — against the evidence the PreToolUse
        // hook recorded before that call (see createLoopVerificationHook) —
        // and this payload is refused; verificationEvidence is deliberately
        // not a METRICS_ONLY_FIELDS member, so it is dropped with it.
        const verificationEvidence = await this.runLoopVerification(worker, task, cwd);

        // Build subagent spans for terminal flush (not on hot path — only at completion).
        const subagentSpans = buildSubagentSpans(worker.subagentTasks);
        const backgroundAgentMs = computeBackgroundAgentMs(subagentSpans);

        // Fallback summary, only meaningful when this PATCH is actually the
        // first write (closingTurnOutcome !== 'authored') — an 'authored' or
        // already-terminal payload gets refused (abort: true) and this field
        // is dropped with the rest of the status half; see METRICS_ONLY_FIELDS.
        const fallbackSummary = buildFallbackSummaryTail(worker);

        const completionPayload = {
          status: 'completed',
          milestones: worker.milestones,
          ...gitStats,
          // Cost + model attribution: without these the server can only guess,
          // and workers.cost_usd stayed at its '0' default for every runner task.
          ...this.terminalAttributionPayload(worker),
          ...(resultMeta && { resultMeta }),
          ...(inputTokens && { inputTokens }),
          ...(outputTokens && { outputTokens }),
          // Include structured output if the SDK returned validated JSON
          ...(structuredOutput ? { structuredOutput } : {}),
          // Bounded tail of the session's own assistant text (newest last),
          // used as the summary when the session ended without the agent
          // calling complete_task itself — after a closing turn if one was
          // attempted, so this reflects whatever it said too. Tag 'fallback'
          // so downstream consumers (KB ingestion, UI) never present it as an
          // authored result. See docs/specs — the agent's own complete_task
          // PATCH (packages/core/mcp-tools.ts) tags 'agent' and wins first-writer.
          //
          // Exception: when the session returned a structured result, that
          // result IS the agent-authored outcome (outputSchema sessions never
          // call complete_task — see closingTurnOutcome 'skipped:structured_output').
          // Tagging it 'fallback' made the server's bookkeeping gate read the
          // payload as "never reported" and reject a complete, valid result.
          // 'agent' is the only other value the server accepts
          // (packages/shared/src/types.ts summarySource).
          ...(fallbackSummary
            ? { summary: fallbackSummary, summarySource: structuredOutput ? 'agent' as const : 'fallback' as const }
            : {}),
          // Loop verification evidence (only present for command exit condition)
          ...(verificationEvidence ? { verificationEvidence } : {}),
          // Subagent spans — terminal-only flush
          ...(subagentSpans.length > 0 ? { subagentSpans } : {}),
          subagentSpansObserved: worker.subagentTasksObservedCount ?? 0,
          backgroundAgentMs,
        };
        const completionResult = await this.buildd.updateWorker(worker.id, completionPayload) as
          { abort?: boolean; actualStatus?: string; reason?: string; exitCause?: string | null } | null | undefined;

        // The server refused the status write because the row is ALREADY
        // terminal — the normal outcome when the agent called the buildd MCP
        // `complete_task` itself: the server completed the worker, pushed
        // worker:completed, and this PATCH arrives afterwards. Everything above
        // that is measurement rather than state (resultMeta with the tool
        // histogram, tokens, cost, model, git stats, subagent
        // spans) would be lost with it, and that cohort is the long-session
        // one — which quietly biased every usage rollup toward short sessions.
        // Re-send it as a metrics-only PATCH: the server accepts those on a
        // terminal worker without reviving status, and still refuses a worker
        // IT expired (stale cleanup / reassign / takeover).
        if (completionResult?.abort === true) {
          await this.persistTerminalMetrics(worker, completionPayload, completionResult.actualStatus);
        }
        // The task was cancelled under this session and the server recorded
        // the completion as a cancellation rather than gating it — say so
        // locally instead of reading as an ordinary completion.
        if (completionResult?.exitCause === 'task_cancelled') {
          this.markCancelledUnderSession(worker, 'completion recorded as task_cancelled');
        }
        // Set 'done' only after the server update so any poll of local status
        // reflects the server's task state (prevents getMission race in E2E tests).
        worker.status = 'done';
        this.emit({ type: 'worker_update', worker });
        storeSaveWorker(worker);

        // Task outcomes are indexed into the knowledge store via complete_task → mirrorWorkProduct (task corpus).
        // The legacy createObservation path that wrote type:'summary' to the memory corpus has been removed:
        // summary entries duplicated task-corpus data with worse fidelity and polluted memory recall.
      }

    } catch (error) {
      // A server REFUSAL is not a crash: it is a decision the coordination
      // server made about this request, and it has to be tested BEFORE the
      // abort heuristic below. That heuristic is a substring match on the
      // error message, and a refusal's message is the server's own prose — so
      // a refusal worded "completion aborted: …" would otherwise be handled as
      // a clean session abort and reported with no refusal signal at all.
      const refusal = isServerRefusal(error) ? error : null;

      // Post-completion reap (checkStale watchdog → reapSession): this abort is
      // cleanup of a session whose worker ALREADY reached done/error. It is not
      // an outcome, so it must not be reported as one — the abort arm below
      // would PATCH `failed`, flip a `done` worker to `error` and overwrite
      // completedAt whenever the server did not answer "completed" to the
      // reconciliation probe. finally still runs the session's cleanup.
      const reapedSession = this.sessions.get(worker.id);
      if (reapedSession?.reapedAt !== undefined && reapedSession.generation === generation) {
        sessionLog(worker.id, 'info', 'post_completion_reap_settled', `status=${worker.status}`, worker.taskId);
        return;
      }

      // Check if this is an expected abort (from loop detection or user)
      const isAbortError = !refusal && error instanceof Error &&
        (error.message.includes('aborted') || error.message.includes('Aborted'));

      // Recomputed rather than reused: the `isCodexTask` declared earlier in
      // this method lives inside the try block's own lexical scope (a
      // separate scope from catch), so it isn't visible here. Same
      // expression, needed below for the turn-budget closing-turn's resume id.
      const isCodexTask = (task.backend || 'claude') === 'codex';

      // Before marking as failed, check if server already has this as completed.
      // This handles the race where complete_task succeeded but sync abort threw.
      let remoteTaskCancelled = false;
      try {
        const remote = await this.buildd.getWorkerRemote(worker.id);
        remoteTaskCancelled = remote?.task?.status === 'cancelled';
        if (remote?.status === 'completed') {
          console.log(`[Worker ${worker.id}] Server shows completed despite local error — honoring server state`);
          sessionLog(worker.id, 'info', 'session_reconciled', 'Server confirms completed, local error ignored', worker.taskId);
          worker.status = 'done';
          worker.completedAt = worker.completedAt || Date.now();
          this.emit({ type: 'worker_update', worker });
          storeSaveWorker(worker);
          return;
        }
      } catch { /* non-fatal — proceed with fail */ }

      // The AskUserQuestion abort handler (handleMessage) sets worker.error to
      // 'needs_input: <question>' and calls abortController.abort() BEFORE this
      // catch runs — that abort() is exactly what makes the SDK's async
      // generator throw and lands us here, so this is the path that actually
      // fires for that abort, not the post-loop branch below (which only runs
      // when the query loop exits without throwing). Must be checked before the
      // generic isAbortError handling: a parked question is not a crash, and
      // reporting status:'failed' here fed the mission auto-retry gate and
      // classifyReportedFailure's code_failure default. See
      // docs/specs/human-in-the-loop-protocol.md.
      if (isParkedAbortError(worker.error)) {
        await this.parkNeedsInputAbort(worker);
        return;
      }

      // Returning here deliberately skips the `if (resumeSessionId) throw
      // error` at the bottom of this catch: that re-throw exists so
      // resumeSession can fall through to Layer 2 (reconstructed context) when
      // a RESUME failed. A refusal is not a resume failure — the session ran,
      // we already reported its terminal outcome, and re-running it would
      // spend a whole second session arguing with a decision the server has
      // already made. Same shape as the needs_input park above.
      // A refusal of a session whose task was cancelled under it (e.g. the
      // output gate asking for a PR the task no longer wants) is not a
      // refusal of the work — report the cancellation, without the refusal
      // flags that would book it as output_unmet / server_refused. The server
      // classifies it task_cancelled from the task's own status.
      if (refusal && remoteTaskCancelled) {
        this.markCancelledUnderSession(worker, `server refused ${refusal.method} ${refusal.endpoint} (${refusal.gate ?? `HTTP ${refusal.status}`}) after the task was cancelled`);
        await this.buildd.updateWorker(worker.id, {
          status: 'failed',
          error: 'Task was cancelled while the session was running',
          ...this.terminalAttributionPayload(worker),
        }).catch(err => {
          console.error(`[Worker ${worker.id}] Failed to report cancellation:`, err);
        });
        this.emit({ type: 'worker_update', worker });
        storeSaveWorker(worker);
        return;
      }

      if (refusal) {
        await this.reportServerRefusal(worker, refusal);
        return;
      }

      this.addCheckpoint(worker, CheckpointEvent.TASK_ERROR);

      // Flush subagent spans on terminal failure (spans still running persist as-is).
      const failSpans = buildSubagentSpans(worker.subagentTasks);
      const failBgMs = computeBackgroundAgentMs(failSpans);
      const spanPayload = {
        ...(failSpans.length > 0 ? { subagentSpans: failSpans } : {}),
        subagentSpansObserved: worker.subagentTasksObservedCount ?? 0,
        backgroundAgentMs: failBgMs,
      };

      // R-7: a mid-run confinement failure restarts with less only for a
      // trusted_local task on an opted-in runner, as a recorded degradation.
      // A protected task's attempt fails with the cause instead.
      if (isAbortError && worker.bwrapRetryPending) {
        const backendForRestart = (task.backend || 'claude') === 'codex' ? 'codex' as const : 'claude' as const;
        const verdict = decideConfinementRestart(this.decideSessionIsolation(task, backendForRestart), backendForRestart);
        if (verdict.restart) {
          this.addMilestone(worker, { type: 'status', label: verdict.label, ts: Date.now() });
          sessionLog(worker.id, 'warn', 'isolation_degraded', verdict.label, worker.taskId);
        } else {
          worker.bwrapRetryPending = false;
          worker.error = verdict.error;
          console.warn(`[Worker ${worker.id}] ${verdict.error}`);
          this.addMilestone(worker, { type: 'status', label: 'isolation: confinement failed mid-run; attempt failed, not restarted reduced', ts: Date.now() });
        }
      }

      if (isAbortError && worker.bwrapRetryPending) {
        // bwrap namespace denied mid-run: sandbox is already disabled globally
        // (_bwrapSupported = false). Don't mark as Failed — restart the session
        // without sandbox so the task completes normally. Loop-guarded: the retry
        // runs with _bwrapSupported=false so a second bwrap abort cannot occur.
        worker.bwrapRetryPending = false;
        bwrapRetryAfterCleanup = true;
        console.warn(`[Worker ${worker.id}] bwrap abort mid-run — will restart without sandbox`);
        this.addMilestone(worker, { type: 'status', label: 'bwrap_retry: restarting without sandbox', ts: Date.now() });
        // Fall through to finally (skipping worktree cleanup) then restart below
      } else if (isAbortError) {
        // Clean abort - already handled by abort() method which set worker.error
        console.log(`[Worker ${worker.id}] Session aborted: ${worker.error || 'Unknown reason'}`);
        sessionLog(worker.id, 'warn', 'session_abort', worker.error || 'Session aborted', worker.taskId);
        worker.status = 'error';
        worker.hasNewActivity = true;
        worker.completedAt = Date.now();
        const abortPayload = {
          status: 'failed',
          error: worker.error || 'Session aborted',
          ...(worker.sandboxMountGap && { sandboxMountGap: true }),
          // An aborted session still spent money before it was killed.
          ...this.terminalAttributionPayload(worker),
          resultMeta: { closingTurnOutcome: 'skipped:aborted' as const },
          ...spanPayload,
        };
        const abortResult = await this.buildd.updateWorker(worker.id, abortPayload)
          .catch(err => { console.error(`[Worker ${worker.id}] Failed to sync abort status:`, err); return null; }) as
          { abort?: boolean; actualStatus?: string } | null;
        // Same loss as the success path: an agent that reported its own failure
        // through the MCP terminalises the row first, so this PATCH is refused
        // and the spend it was carrying goes with it.
        if (abortResult?.abort === true) {
          await this.persistTerminalMetrics(worker, abortPayload, abortResult.actualStatus);
        }
      } else if (!isClosingTurn && resultSubtype === 'error_max_turns' && !(await this.isAlreadyTerminalOnServer(worker))) {
        // Turn-budget closing turn: the loop ended specifically because it
        // hit its configured maxTurns cap, not because anything broke. That's
        // still eligible for the same one-shot closing turn as a natural end
        // — bounded to exactly one turn past the cap (maxTurns override
        // above), so a session that burned its whole budget refusing to
        // finish cannot burn a second one doing it again.
        const resumeId = isCodexTask ? worker.codexThreadId : worker.sessionId;
        if (resumeId) {
          sessionLog(worker.id, 'info', 'closing_turn_attempt', `resume=${resumeId} reason=max_turns`, worker.taskId);
          this.addMilestone(worker, { type: 'status', label: 'Max turns reached — giving one closing turn', ts: Date.now() });
          const closingTask: BuilddTask = { ...task, description: CLOSING_TURN_INSTRUCTION };
          delegatedToClosingTurn = true;
          await this.startSession(worker, cwd, closingTask, resumeId, true, structuredOutput);
          return; // nested call owns the rest of this worker's lifecycle
        }
        // No resume id — fall through to the generic error handling below,
        // tagged the same as any other unresumable skip.
        await this.reportUnexpectedError(worker, error, stderrCollector, spanPayload, 'skipped:not_resumable');
      } else {
        // Unexpected error — a genuine crash/abort-adjacent failure (or a
        // closing turn's own error-terminated attempt), never eligible for a
        // closing turn of its own.
        await this.reportUnexpectedError(worker, error, stderrCollector, spanPayload, isClosingTurn ? 'declined' : 'skipped:error');
      }
      if (!bwrapRetryAfterCleanup) {
        this.emit({ type: 'worker_update', worker });
        storeSaveWorker(worker);
        // When this is a resume attempt, re-throw so the caller (resumeSession)
        // can fall through to Layer 2 (reconstructed context). Without this,
        // startSession swallows the error and Layer 2 never gets a chance.
        //
        // Never from a closing turn: its caller is the parent startSession,
        // not resumeSession, and this invocation has already reported the
        // terminal outcome — re-throwing would make the parent report it a
        // second time.
        if (resumeSessionId && !isClosingTurn) throw error;
      }
    } finally {
      if (isSensitive) deactivateRedaction();
      // This invocation's own throwaway BUILDD_HOME. First and unconditional:
      // it is unique to this call, so neither the closing-turn early return
      // below nor a superseded/deregistered session may skip it.
      githubTokenRefresher?.stop();
      if (agentRunnerHome) {
        cleanupAgentRunnerHome(agentRunnerHome);
      }
      // Role and skill text written for this session. Unconditional and per
      // invocation, like the runner home above: a resumed or closing-turn
      // session writes its own copy from the in-memory bundles.
      cleanupSessionPromptFiles(worker.id);
      // The Codex AGENTS.md block (Phase 2A) must never outlive the invocation
      // that wrote it. Per invocation and unconditional, like the two cleanups
      // above: not behind the closing-turn early return (the nested call shares
      // the handle and has finished by now) and not behind `if (session)`.
      if (codexAgentsMd) {
        await restoreCodexAgentsMd(cwd, codexAgentsMd);
      }
      if (delegatedToClosingTurn) {
        // The nested closing-turn call above already ran ITS OWN full
        // try/catch/finally to completion — including this exact cleanup
        // (session map entry, worktree, credentials) plus the archive/
        // diagnostics-upload/circuit-breaker bookkeeping further below — off
        // the same shared `worker` object, ending in its actual final state.
        // Doing any of that again here would double it: a second transcript
        // archive write, a second diagnostics upload, a second
        // circuit-breaker classification of a status this invocation never
        // itself produced.
        return;
      }
      // BYO evidence: read the session's test report BEFORE the worktree can be
      // removed below (error/abort sessions lose it). Upload is awaited later by
      // drain(). Best-effort; never touches worker.status.
      if (!bwrapRetryAfterCleanup) {
        this.evidenceWriters.get(worker.id)?.queueTestReport(cwd);
      }
      // Clean up session
      const session = this.sessions.get(worker.id);
      if (session) {
        session.inputStream.end();

        // Only clean up the worktree immediately on error/abort — completed and
        // waiting workers keep theirs alive for session resume (follow-up
        // messages, answered questions), including the unpushed commits and
        // uncommitted changes a parked question leaves behind. The eviction
        // sweep reclaims them later. The rule itself lives in
        // shouldPreserveWorktreeOnSessionEnd so it is testable on its own.
        //
        // WHETHER to remove and HOW to remove are separate decisions: the rule
        // below decides whether, and removeWorktreeIfUnowned still refuses to
        // touch a directory another live worker owns.
        const preserveWorktree = shouldPreserveWorktreeOnSessionEnd({
          status: worker.status,
          isEphemeralBranch: isEphemeralTestBranch(worker.branch),
          bwrapRetryPending: bwrapRetryAfterCleanup,
        });
        if (!preserveWorktree && worker.worktreePath) {
          await removeWorktreeIfUnowned({
            repoPath: session.repoPath,
            worktreePath: worker.worktreePath,
            workerId: worker.id,
            workers: this.workers,
          }).catch(err => {
            console.error(`[Worker ${worker.id}] Worktree cleanup failed:`, err);
          });
        }

        // Clean up Codex auth temp dir (written before backend spawn).
        // Use the local var (not session.codexHome) so cleanup runs correctly
        // even when the session was superseded by a newer generation.
        if (codexHome) {
          cleanupCodexAuth(worker.id, codexHome);
        }

        this.sessions.delete(worker.id);
      }

      // Archive to SQLite history (non-fatal).
      // Apply secret redaction to the worker's text fields before writing to
      // disk — the redactor is available until we remove it below.
      if (worker.status === 'done' || worker.status === 'error') {
        const redactArchive = this.secretRedactors.get(worker.id);
        if (redactArchive) {
          if (worker.lastAssistantMessage) {
            worker.lastAssistantMessage = redactArchive(worker.lastAssistantMessage);
          }
          worker.output = worker.output.map(line => redactArchive(line));
          // Field-blind before: every string in a tool_use input got the
          // generic credential-shaped patterns, which rewrite any long
          // kebab-case identifier — a branch name, for one — to
          // "[REDACTED:credential]", and skipped nested leaves entirely.
          // redactTranscriptMessages redacts the input as the structure it is,
          // so the field allowlist decides which values the heuristics see.
          worker.messages = redactTranscriptMessages(worker.messages, redactArchive);
        }
        try { archiveSession(worker); } catch {}
      }

      // ── Durable session diagnostics ──────────────────────────────────────────
      // Runs on EVERY session end — normal completion, failure, abort, waiting,
      // superseded — not just the failure branch above. A session that produced
      // zero turns still reports whatever stderr it produced.
      //
      // Strictly best-effort: never throws, never touches worker.status. This is
      // diagnostics, not a task-failure path.
      if (!bwrapRetryAfterCleanup) {
        try {
          // 1. Any stderr the terminal branches didn't already stage.
          if (flushStderrTrace(worker, stderrCollector) && worker.pendingErrorTraces?.length) {
            const traces = worker.pendingErrorTraces;
            worker.pendingErrorTraces = [];
            await this.buildd
              .updateWorker(worker.id, { appendErrorTraces: traces })
              .catch(err => console.warn(`[Worker ${worker.id}] stderr trace flush failed (non-fatal): ${err instanceof Error ? err.message : err}`));
          }

          // 2. Ship the transcript + session log to object storage. The server
          // derives the key, authorizes ownership, refuses sensitive workspaces and
          // re-uploads, and caps the size inside the signature — this side only
          // redacts (redactSecretsInBody, inside buildSessionTranscript) and PUTs.
          if (worker.status === 'done' || worker.status === 'error') {
            await uploadSessionDiagnostics(
              worker,
              secretValues,
              {
                requestUploadUrl: (workerId, kind, sizeBytes) =>
                  this.buildd.requestSessionUploadUrl(workerId, kind, sizeBytes),
              },
              stderrCollector.text(),
            );
          }
        } catch (err) {
          console.warn(`[Worker ${worker.id}] session diagnostics failed (non-fatal): ${err instanceof Error ? err.message : err}`);
        }
      }

      // BYO evidence: wait for in-flight command_output / test_report uploads. Never throws, never touches worker.status.
      const evidenceWriter = this.evidenceWriters.get(worker.id);
      if (evidenceWriter && !bwrapRetryAfterCleanup) {
        try {
          await evidenceWriter.drain();
        } catch (err) {
          console.warn(`[Worker ${worker.id}] evidence write failed (non-fatal): ${err instanceof Error ? err.message : err}`);
        }
      }
      this.evidenceWriters.delete(worker.id);

      // Clean up the per-worker secret redactor now that the session is fully done.
      this.secretRedactors.delete(worker.id);
      try { worker.toolTrace?.close(); } catch { /* observation only */ }

      if (!bwrapRetryAfterCleanup) this.recordCanaryOutcome(worker, task.roleSlug);

      this.noteLoginOutcome(worker);

      // A task refused while waiting for this one, or for a free slot, may start now.
      if (worker.status === 'done' || worker.status === 'error') this.refusalBackoff.agentEnded(worker.taskId);

      // Circuit breaker: detect errors that affect all workers and pause claims
      if (worker.status === 'error' && worker.error) {
        const err = worker.error.toLowerCase();
        // A pre-spawn model-auth refusal is routed by its flag: its fix text
        // says "billing", which the text classifier reads as an hour's pause.
        const pauseReason = worker.modelAuthMissing ? NO_MODEL_AUTH_PAUSE : classifyClaimError(err);

        if (!worker.modelAuthMissing && isAuthError(err)) {
          // Auth failure burn-loop guard: a runner with neither local nor valid
          // server creds must not claim-then-fail forever. Invalidate the cached
          // (bad) credential for this team so a rotated/fixed one is picked up on
          // the next claim, and pause with EXPONENTIAL backoff (escalating with
          // consecutive auth failures) — both per-context and globally, since a
          // process-wide bad credential fails every context identically. This
          // takes precedence over the flat-pause auth branch in classifyClaimError.
          this.consecutiveQuickFailures = 0;
          this.handleAuthFailure(worker.id);
        } else if (pauseReason) {
          const pauseMs = pauseReason.pauseMs;
          const untilMs = Date.now() + pauseMs;
          if (pauseReason.scope === 'context') {
            const ctx = this.workerAuthContexts.get(worker.id) ?? DEFAULT_AUTH_CONTEXT;
            this.contextBreaker.pause(ctx, untilMs);
            this.scheduleContextWake();
            console.warn(`[WorkerManager] ${pauseReason.label} [${ctx}] — pausing ${ctx} claims ~${Math.round(pauseMs / 60_000)} min`);
            sessionLog(worker.id, 'warn', 'circuit_breaker', `${pauseReason.label} [${ctx}]: pausing ~${Math.round(pauseMs / 60_000)} min`, worker.taskId);
            this.emit({ type: 'circuit_breaker', paused: true, pausedUntil: untilMs, reason: `${pauseReason.label} (${ctx})` });
          } else {
            this.claimsPaused = true;
            this.claimsPausedUntil = untilMs;
            this.consecutiveQuickFailures = 0;
            this.scheduleResumeAt(this.claimsPausedUntil, 'classified failure pause');
            console.warn(`[WorkerManager] ${pauseReason.label} — pausing all claims ~${Math.round(pauseMs / 60_000)} min`);
            sessionLog(worker.id, 'warn', 'circuit_breaker', `${pauseReason.label}: pausing ~${Math.round(pauseMs / 60_000)} min`, worker.taskId);
            this.emit({ type: 'circuit_breaker', paused: true, pausedUntil: untilMs, reason: pauseReason.label });
          }
        } else {
          // Generic rapid failure detection (non-classified errors)
          const sessionDuration = worker.completedAt ? worker.completedAt - (worker.startedAt || worker.completedAt) : 0;
          if (sessionDuration < 30_000) {
            this.consecutiveQuickFailures++;
            if (this.consecutiveQuickFailures >= 3 && !this.claimsPaused) {
              this.claimsPaused = true;
              this.claimsPausedUntil = Date.now() + 5 * 60 * 1000;
              this.scheduleResumeAt(this.claimsPausedUntil, 'rapid failure breaker');
              console.warn(`[WorkerManager] Circuit breaker: ${this.consecutiveQuickFailures} rapid failures. Pausing 5 min. Error: ${worker.error}`);
              sessionLog(worker.id, 'warn', 'circuit_breaker', `${this.consecutiveQuickFailures} rapid failures: ${worker.error}`, worker.taskId);
              this.emit({ type: 'circuit_breaker', paused: true, pausedUntil: this.claimsPausedUntil, reason: `${this.consecutiveQuickFailures} rapid failures` });
            }
          }
        }
      } else if (worker.status === 'done') {
        this.consecutiveQuickFailures = 0;
        // A slot freed up — check for pending tasks. Skip in serverless (no
        // claim endpoint/mock can return an unbounded stream of tasks).
        if (!this.config.serverless) {
          this.claimPendingTasks().catch(() => {});
        }
      }

      // bwrap auto-retry: session cleaned up, worktree preserved — restart now.
      // _bwrapSupported is already false so the retry runs without sandbox and
      // cannot trigger another bwrap abort (loop-guarded by the cache flip).
      if (bwrapRetryAfterCleanup) {
        console.log(`[Worker ${worker.id}] Restarting session without bwrap sandbox`);
        return this.startSession(worker, cwd, task);
      }
    }
  }

  /**
   * A conflict retry whose only conflicts were derived files is already merged
   * and regenerated by the time we get here. Verify it, push it and complete
   * the worker, so no agent session is spent on it. True when the worker is
   * finished (or was stopped meanwhile); false means start the agent as
   * before, with the merge note saying what the runner tried.
   *
   * Loop tasks are left to the agent: their completion carries loop evidence.
   */
  private async finishDerivedMergeWithoutAgent(
    worker: LocalWorker,
    task: BuilddTask,
    cwd: string,
    merge: DerivedMergeResult,
    baseRef: string,
  ): Promise<boolean> {
    if (!worker.branch || task.loopConfig) return false;
    worker.currentAction = 'Verifying and pushing the base merge...';
    this.emit({ type: 'worker_update', worker });

    const finish = await finishDerivedMerge(cwd, worker.branch, {
      verificationCommand: derivedMergeVerificationCommand(task.context),
    });
    // Aborted while verifying: the abort path already reported it.
    if (worker.status === 'error' || worker.status === 'done') return true;
    if (finish.status !== 'pushed') {
      console.warn(`[Worker ${worker.id}] Derived-file merge not finished by the runner (${finish.status}) — starting the agent`);
      worker.derivedMergeNote = (worker.derivedMergeNote ?? '') + formatDerivedFinishFallback(finish);
      this.addMilestone(worker, {
        type: 'status',
        label: finish.status === 'verify_failed' ? 'Verification failed after the base merge; handing to the agent' : 'Push failed after the base merge; handing to the agent',
        ts: Date.now(),
      });
      return false;
    }

    const summary = formatDerivedMergeSummary(merge, baseRef, finish);
    this.addMilestone(worker, { type: 'status', label: 'Base merge pushed by the runner; no agent needed', ts: Date.now() });
    try {
      // A 409 {abort} means the row is already terminal on the server: done either way.
      await this.buildd.updateWorker(worker.id, {
        status: 'completed',
        summary,
        // Runner-authored but deliberate and factual, not a captured aside.
        summarySource: 'agent',
        milestones: worker.milestones,
        ...(finish.headSha ? { lastCommitSha: finish.headSha } : {}),
        derivedMergeFinish: {
          baseRef,
          regenerated: merge.regenerated,
          verification: finish.verification,
          ...(finish.headSha ? { headSha: finish.headSha } : {}),
        },
      });
    } catch (err) {
      // The merge is pushed; the agent only has to confirm it and complete.
      console.warn(`[Worker ${worker.id}] Completion after the runner's base merge was refused — starting the agent: ${err instanceof Error ? err.message : String(err)}`);
      worker.derivedMergeNote = (worker.derivedMergeNote ?? '') +
        `\n\nThe runner already pushed this merge, but its completion was refused: ${err instanceof Error ? err.message : String(err)}. Check the PR and complete the task.`;
      return false;
    }
    worker.status = 'done';
    worker.currentAction = 'Completed by the runner (no agent)';
    worker.hasNewActivity = true;
    worker.completedAt = Date.now();
    this.emit({ type: 'worker_update', worker });
    storeSaveWorker(worker);
    return true;
  }

  /**
   * Run a mission's criterion checks (context.specCriterionBatch) and complete
   * the worker with their evidence, on the runner's own key. No agent session
   * is started: the exit codes are the result, and nothing needs judging.
   * A refused completion is left for the server's late-evidence path; the
   * worker still ends here.
   */
  private async finishCriterionBatchWithoutAgent(worker: LocalWorker, cwd: string, marker: CriterionBatchMarker): Promise<void> {
    this.addMilestone(worker, { type: 'status', label: `Running ${marker.checks.length} criterion check(s) at ${marker.headSha.slice(0, 7)}; no agent needed`, ts: Date.now() });
    // A declared repo's install belongs to the provision gate, which only an agent
    // session runs (setupWorktree skips it), so this path has to run it itself.
    const declared = resolveManifest(cwd);
    const installCommand = declared.source === 'manifest' ? declared.manifest?.install?.command : undefined;
    const evidence = await runCriterionBatch({
      workerId: worker.id, cwd, marker, installCommand,
      onCheck: (criterionId, i) => {
        worker.currentAction = `Checking ${criterionId} (${i + 1} of ${marker.checks.length})`;
        this.emit({ type: 'worker_update', worker });
      },
    });
    // Aborted while running: the abort path already reported it.
    if (worker.status === 'error' || worker.status === 'done') return;
    const summary = summarizeCriterionBatch(evidence);
    this.addMilestone(worker, { type: 'status', label: `Criterion checks finished: ${evidence.results.filter((r) => r.outcome === 'ok').length} of ${evidence.results.length} exit 0`, ts: Date.now() });
    try {
      await this.buildd.updateWorker(worker.id, {
        status: 'completed',
        summary,
        // Runner-authored but deliberate and factual, not a captured aside.
        summarySource: 'agent',
        milestones: worker.milestones,
        verificationEvidence: evidence as unknown as Record<string, unknown>,
      });
    } catch (err) {
      console.warn(`[Worker ${worker.id}] Completion of the criterion checks was refused: ${err instanceof Error ? err.message : String(err)}`);
    }
    worker.status = 'done';
    worker.currentAction = 'Completed by the runner (no agent)';
    worker.hasNewActivity = true;
    worker.completedAt = Date.now();
    this.emit({ type: 'worker_update', worker });
    storeSaveWorker(worker);
  }

  /**
   * Feed a terminal outcome to the post-update canary (update-canary.ts). A
   * no-op unless this process booted the canary and is on probation.
   */
  private recordCanaryOutcome(worker: LocalWorker, roleSlug: string | null | undefined): void {
    const canary = getUpdateCanary();
    if (!canary || (worker.status !== 'done' && worker.status !== 'error')) return;
    try {
      canary.recordOutcome({
        role: canaryRoleOf(roleSlug),
        workspaceId: worker.workspaceId ?? null,
        ...classifyWorkerOutcome({ status: worker.status, error: worker.error }),
      });
    } catch (err) {
      console.warn(`[update-canary] failed to record outcome (non-fatal): ${err instanceof Error ? err.message : err}`);
    }
  }

  /**
   * Run the loop's verification command (command exit condition only) with
   * the progress milestones around it. Undefined for any other task shape.
   */
  private async runLoopVerification(
    worker: LocalWorker,
    task: BuilddTask,
    cwd: string,
  ): Promise<Record<string, unknown> | undefined> {
    if (task.loopConfig?.exitCondition?.type !== 'command') return undefined;
    this.addMilestone(worker, { type: 'status', label: 'Running verification command…', ts: Date.now() });
    const evidence = await collectLoopVerificationEvidence({ workerId: worker.id, task, cwd });
    if (!evidence) return undefined;
    const label = evidence.outcome === 'ok'
      ? `Verification passed (exit ${evidence.exitCode})`
      : `Verification ${evidence.outcome} (exit ${evidence.exitCode ?? '?'})`;
    this.addMilestone(worker, { type: 'status', label, ts: Date.now() });
    console.log(`[Worker ${worker.id}] Verification evidence: outcome=${evidence.outcome} exitCode=${evidence.exitCode} durationMs=${evidence.durationMs}`);
    return evidence as unknown as Record<string, unknown>;
  }

  /**
   * Cost + model attribution for a terminal worker update. Delegates to the
   * shared, dependency-free builder in terminal-attribution.ts — see its doc
   * for why this is pulled out rather than kept private to this class.
   */
  private terminalAttributionPayload(worker: LocalWorker): ReturnType<typeof buildTerminalAttributionPayload> {
    return buildTerminalAttributionPayload(worker);
  }

  private async handleMessage(worker: LocalWorker, msg: SDKMessage) {
    worker.lastActivity = Date.now();
    worker.hasNewActivity = true;

    // Recover from stale status when activity resumes
    if (worker.status === 'stale') {
      worker.status = 'working';
    }
    // Clear probe tracking when activity resumes (probe succeeded or agent was active)
    this.probedWorkers.delete(worker.id);

    if (msg.type === 'system' && (msg as any).subtype === 'init') {
      // Codex (R5): the adapter surfaces the Codex thread id as session_id on the
      // synthetic init. Keep it in codexThreadId — NOT sessionId — so the resume
      // branch (recovery.ts) stays unambiguous between Claude and Codex.
      if (worker.taskBackend === 'codex') {
        worker.codexThreadId = msg.session_id;
      } else {
        worker.sessionId = msg.session_id;
      }
      // Model attribution: the init message names the model the CLI actually
      // resolved, which can differ from what we asked for (alias expansion).
      const initModel = (msg as any).model;
      if (typeof initModel === 'string' && initModel.trim()) worker.reportedModel = initModel.trim();
      this.addCheckpoint(worker, CheckpointEvent.SESSION_STARTED);
      // Immediately persist the captured id (critical for resume)
      storeSaveWorker(worker);
    }

    // Surface rate limit events from SDK (v0.2.45+)
    if (msg.type === 'system' && (msg as any).subtype === 'rate_limit') {
      const event = msg as any;
      const info = event.rate_limit_info;
      const retryMs = event.retry_after_ms;
      const utilization = info?.utilization ?? event.utilization;

      const label = info?.status === 'rejected'
        ? `Rate limit rejected (${info.rateLimitType || 'unknown'})`
        : retryMs
          ? `Rate limited — retrying in ${Math.ceil(retryMs / 1000)}s`
          : utilization
            ? `Rate limit: ${Math.round(utilization * 100)}% utilized`
            : 'Rate limited';
      worker.currentAction = label;
      this.addMilestone(worker, { type: 'status', label, ts: Date.now() });
      console.log(`[Worker ${worker.id}] Rate limit event: ${label}`);

      // The provider's own word about this login (provider-limit.ts): on a
      // warning or a rejection, start no new work on that provider until its
      // resetsAt. Running sessions finish; the other provider keeps starting.
      const limit = limitFromEvent(event, providerOfBackend(worker.taskBackend), Date.now());
      if (limit) this.holdProvider(limit, worker);

      this.emit({ type: 'worker_update', worker });
      return;
    }

    // Track file checkpoints from SDK files_persisted events
    if (msg.type === 'system' && (msg as any).subtype === 'files_persisted') {
      const event = msg as any;
      const checkpoint: Checkpoint = {
        uuid: event.uuid,
        timestamp: Date.now(),
        files: (event.files || []).map((f: any) => ({ filename: f.filename, file_id: f.file_id })),
      };
      worker.checkpoints.push(checkpoint);
      // Keep last 50 checkpoints
      if (worker.checkpoints.length > 50) {
        worker.checkpoints.shift();
      }
      console.log(`[Worker ${worker.id}] File checkpoint: ${checkpoint.files.length} file(s), uuid=${checkpoint.uuid.slice(0, 12)}`);
      this.emit({ type: 'worker_update', worker });
    }

    // SDK v0.2.45: Subagent task started — track lifecycle from start to completion
    if (msg.type === 'system' && (msg as any).subtype === 'task_started') {
      const event = msg as any;
      const isBackground = Boolean(event.is_background);
      // SDK v0.3.202+: agent identity for depth-2+ trees. Fields read defensively
      // (not in the installed SDK's typed surface yet); absent on older CLIs.
      const agentId = event.agent_id ?? event.agentID ?? undefined;
      const parentAgentId = event.parent_agent_id ?? event.parentAgentId ?? undefined;
      const subagentTask: SubagentTask = {
        taskId: event.task_id,
        toolUseId: event.tool_use_id,
        description: event.description || '',
        taskType: event.task_type || 'unknown',
        startedAt: Date.now(),
        status: 'running',
        ...(isBackground ? { isBackground: true } : {}),
        ...(agentId ? { agentId } : {}),
        ...(parentAgentId ? { parentAgentId } : {}),
      };
      worker.subagentTasksObservedCount = (worker.subagentTasksObservedCount ?? 0) + 1;
      worker.subagentTasks.push(subagentTask);
      // Keep last 100 subagent tasks
      if (worker.subagentTasks.length > 100) {
        worker.subagentTasks.shift();
      }
      const bgLabel = isBackground ? ' (background)' : '';
      this.addMilestone(worker, { type: 'status', label: `Subagent started${bgLabel}: ${subagentTask.description.slice(0, 50)}`, ts: Date.now() });
      console.log(`[Worker ${worker.id}] Subagent task started${bgLabel}: ${subagentTask.taskId} (${subagentTask.taskType}) — ${subagentTask.description}`);
      this.emit({ type: 'worker_update', worker });
    }

    // SDK v0.2.47: Subagent task notification — completion/status update for a tracked task
    // tool_use_id added in v0.2.47 for start→completion correlation
    if (msg.type === 'system' && (msg as any).subtype === 'task_notification') {
      const event = msg as any;
      const taskId = event.task_id as string;
      const toolUseId = event.tool_use_id as string | undefined;
      const status = event.status as string;
      const message = event.message as string | undefined;

      // Update tracked subagent task — match by taskId first, fallback to toolUseId
      const tracked = worker.subagentTasks.find(t => t.taskId === taskId)
        || (toolUseId ? worker.subagentTasks.find(t => t.toolUseId === toolUseId) : undefined);
      if (tracked) {
        tracked.status = status === 'completed' ? 'completed' : status === 'failed' ? 'failed' : tracked.status;
        tracked.completedAt = Date.now();
        if (message) tracked.message = message;
      }

      const label = tracked
        ? `Subagent ${status}: ${tracked.description.slice(0, 50)}`
        : `Subagent ${status}: ${taskId.slice(0, 12)}`;
      this.addMilestone(worker, { type: 'status', label, ts: Date.now() });
      console.log(`[Worker ${worker.id}] Subagent task ${status}: ${taskId}${toolUseId ? ` (tool_use_id=${toolUseId.slice(0, 12)})` : ''}${message ? ` — ${message}` : ''}`);
      this.emit({ type: 'worker_update', worker });
    }

    // SDK v0.2.51+: Subagent task progress — cumulative metrics for background subagents
    if (msg.type === 'system' && (msg as any).subtype === 'task_progress') {
      const event = msg as any;
      const taskId = event.task_id as string;
      const toolUseId = event.tool_use_id as string | undefined;

      // Update tracked subagent task with progress data
      const tracked = worker.subagentTasks.find(t => t.taskId === taskId)
        || (toolUseId ? worker.subagentTasks.find(t => t.toolUseId === toolUseId) : undefined);
      if (tracked) {
        tracked.progress = {
          toolCount: event.tool_count ?? 0,
          durationMs: event.duration_ms ?? 0,
          agentName: event.agent_name ?? null,
          cumulativeUsage: event.cumulative_usage ?? null,
        };
        // Backfill agent identity if task_started didn't carry it (SDK v0.3.202+).
        const agentId = event.agent_id ?? event.agentID;
        const parentAgentId = event.parent_agent_id ?? event.parentAgentId;
        if (agentId && !tracked.agentId) tracked.agentId = agentId;
        if (parentAgentId && !tracked.parentAgentId) tracked.parentAgentId = parentAgentId;
      }
      this.emit({ type: 'worker_update', worker });
    }

    // SDK v0.3.206+: command_lifecycle — terminal state of each queued message
    // (queued/started/completed/cancelled/discarded). Surfaces cancelled/discarded
    // steers (which otherwise vanish silently) as milestones without the agent
    // having to report progress manually. No-op on CLIs that never emit it.
    // Accept both plausible envelopes: a system-message subtype or a top-level
    // frame, since the exact shape isn't in the installed SDK's typed surface.
    if (
      (msg.type === 'system' && (msg as any).subtype === 'command_lifecycle') ||
      (msg as any).type === 'command_lifecycle'
    ) {
      const event = msg as any;
      if (!worker.commandLifecycle) worker.commandLifecycle = emptyCommandLifecycle();
      const result = applyCommandLifecycle(worker.commandLifecycle, {
        uuid: event.uuid ?? event.message_uuid,
        state: event.state,
        status: event.status,
      });
      if (result.changed && result.milestoneLabel) {
        worker.currentAction = result.currentAction ?? worker.currentAction;
        this.addMilestone(worker, { type: 'status', label: result.milestoneLabel, ts: Date.now() });
        sessionLog(worker.id, 'info', 'command_lifecycle', `${result.state}`, worker.taskId);
      }
      if (result.changed) this.emit({ type: 'worker_update', worker });
    }

    if (msg.type === 'assistant') {
      worker.assistantTurns = (worker.assistantTurns ?? 0) + 1;
      // A steering message this reply answers has been read (instruction-acks.ts).
      this.acknowledgeInstructions(worker.id, this.instructionAcks.onAssistant(worker.id, msg as any));

      // Surface rate_limit errors on assistant messages
      // The model provider refused this run's login (not a tool's 401): the
      // header says the login expired (run-route.ts nextLoginFailures).
      if ((msg as any).error === 'authentication_failed' || (msg as any).error === 'oauth_org_not_allowed') {
        worker.modelLoginFailed = true;
      }
      if ((msg as any).error === 'rate_limit') {
        worker.currentAction = 'Rate limited — retrying...';
        console.log(`[Worker ${worker.id}] Assistant rate_limit error — SDK retrying automatically`);
      }

      // Extract text from assistant message
      const content = (msg as any).message?.content || [];
      for (const block of content) {
        if (block.type === 'text') {
          const redactText = this.secretRedactors.get(worker.id) ?? ((s: string) => s);
          const cleanBlockText = redactText(block.text);
          const text = cleanBlockText.trim();
          if (text) {
            // R1: track the latest assistant text as worker.lastAssistantMessage.
            // For Claude this is also set authoritatively by the Stop hook
            // (hook-factory.ts), but Codex has no Stop hook — its agent_message
            // text arrives only through this channel-2 adapter path. Without
            // this, the review-loop DONE gate (workers.ts ~1567) and the
            // completion summary (~1758) stay empty for Codex, so every task
            // burns all review iterations and exits with no summary. Setting it
            // per text block (last write wins) is harmless for Claude.
            worker.lastAssistantMessage = text;

            // Add to unified timeline
            this.addChatMessage(worker, { type: 'text', content: text, timestamp: Date.now() });

            // Phase detection: text block signals reasoning
            // If active phase has tool calls, close it and start new
            if (worker.phaseText && worker.phaseToolCount > 0) {
              this.closePhase(worker);
            }
            // Start new phase (or update if consecutive text blocks)
            worker.phaseText = text;
            worker.phaseStart = Date.now();
            worker.phaseToolCount = 0;
            worker.phaseTools = [];
            worker.phaseOps = [];
          }
          const lines = cleanBlockText.split('\n');
          for (const line of lines) {
            if (line.trim()) {
              const cleanLine = line;
              worker.output.push(cleanLine);
              // Keep last 100 lines
              if (worker.output.length > 100) {
                worker.output.shift();
              }
              this.emit({ type: 'output', workerId: worker.id, line: cleanLine });
            }
          }
        }

        // Detect tool use for phase tracking
        if (block.type === 'tool_use') {
          const toolName = block.name;
          const rawInput = block.input || {};
          const redactInput = this.secretRedactors.get(worker.id) ?? ((s: string) => s);
          const input = JSON.parse(redactInput(JSON.stringify(rawInput)));

          // Add to unified timeline
          this.addChatMessage(worker, { type: 'tool_use', name: toolName, input, timestamp: Date.now() });

          // Track tool calls (keep last 200). Persist the tool_use block id
          // (R2) so a later tool_result can be correlated back to its source
          // tool for error-trace scanning (see the `user`/tool_result branch).
          const toolUseId = (block.id as string | undefined) || undefined;
          worker.toolCalls.push({
            name: toolName,
            timestamp: Date.now(),
            input: input,
            ...(toolUseId ? { toolUseId } : {}),
          });
          if (worker.toolCalls.length > 200) {
            worker.toolCalls.shift();
          }

          // Track MCP tool calls for server sync
          if (toolName.startsWith('mcp__')) {
            const parts = toolName.split('__');
            const server = parts[1] || 'unknown';
            const tool = parts.slice(2).join('__') || toolName;
            if (!worker.pendingMcpCalls) worker.pendingMcpCalls = [];
            worker.pendingMcpCalls.push({
              server,
              tool,
              ts: Date.now(),
              ok: true,
            });
          }

          // Usage observability: count every tool call by exact name. This is
          // the complete histogram the usage rollups read.
          // Counted under one canonical name per tool (bash -> Bash, Codex's
          // mcp__codex_apps__buildd.recall -> mcp__buildd__recall), so a tool
          // never splits into two rows and its breakdowns attach to the one row.
          const countedName = canonicalToolName(toolName);
          if (!worker.toolCounts) worker.toolCounts = {};
          recordToolCall(worker.toolCounts, countedName);

          // Which repo area a file tool touched (file-area.ts): the area only,
          // never the path, so usage can say where reading and editing go.
          if (isFileAreaTool(countedName)) {
            const area = fileAreaOf(filePathInput(countedName, rawInput), worker.worktreePath);
            if (area) {
              if (!worker.fileToolAreas) worker.fileToolAreas = {};
              recordFileArea(worker.fileToolAreas, countedName, area);
            }
          }

          // Bash sub-classification (bash-classify.ts). `Bash` is the single
          // most-called tool, and the histogram above records it as one opaque
          // bar — so a shell content search counted as "Bash" while the same
          // work done through the Grep TOOL counted as file access. That made
          // the search share of a session unknowable. Buckets and
          // coarse pattern shapes only: the command string is classified and
          // discarded, never stored.
          if (countedName === 'Bash') {
            if (!worker.bashCommandCounts) worker.bashCommandCounts = emptyBashCommandCounts();
            recordBashCommand(worker.bashCommandCounts, (input as { command?: unknown })?.command);
          }

          // Local per-call trace (tool-trace.ts): observation only, bounded, raw
          // text stays on this machine. Wrapped so it can never affect the run.
          try {
            if (!worker.toolTrace) {
              const cfg = toolTraceConfigFromEnv(process.env);
              if (cfg.enabled) {
                if (cfg.persistDir) pruneTraceDir(cfg.persistDir);
                worker.toolTrace = new ToolTraceRecorder({
                  taskId: worker.taskId,
                  workerId: worker.id,
                  harness: worker.taskBackend ?? 'unknown',
                  model: worker.sessionModel ?? null,
                  root: worker.worktreePath,
                  persistDir: cfg.persistDir,
                  captureExcerpts: cfg.captureExcerpts,
                  redact: this.secretRedactors.get(worker.id),
                });
              }
            }
            worker.toolTrace?.onToolUse({ id: toolUseId, name: toolName, input: rawInput });
          } catch { /* observation only */ }

          // Per-call event for the buildd MCP tool's decomposed action (see
          // action-events.ts). The tool histogram above can only ever show one
          // aggregate bar for this tool; RUNTIME-vs-WORK classification for an
          // action like create_pr/create_artifact/merge_pr depends on the
          // CALLING TASK's outputRequirement/loopConfig, not the action name
          // alone, so it can't be resolved into a count at capture time — this
          // buffers a raw event (action + when) for a later join, same pattern
          // as pendingErrorTraces. No-ops for every other tool name.
          const builddAction = extractBuilddAction(countedName, input);
          if (builddAction) {
            if (!worker.pendingActionEvents) worker.pendingActionEvents = [];
            worker.pendingActionEvents.push({ action: builddAction, ts: Date.now() });
          }

          // Check for repetitive tool calls (infinite loop detection)
          const repetitionCheck = detectRepetition(worker.toolCalls);
          if (repetitionCheck.action === 'nudge') {
            if (!worker.loopNudgeSent) {
              worker.loopNudgeSent = true;
              const sessionRef = this.sessions.get(worker.id);
              if (sessionRef) {
                sessionRef.inputStream.enqueue(
                  buildUserMessage(repetitionCheck.nudgeMessage!, { sessionId: sessionRef.sessionId })
                );
              }
              console.log(`[Worker ${worker.id}] ⚠️ Loop nudge: ${repetitionCheck.nudgeMessage}`);
              this.addMilestone(worker, { type: 'status', label: `⚠️ ${repetitionCheck.nudgeMessage}`, ts: Date.now() });
            }
            // do not abort on nudge
          } else if (repetitionCheck.action === 'abort') {
            console.log(`[Worker ${worker.id}] 🛑 ${repetitionCheck.reason}`);
            this.addMilestone(worker, { type: 'status', label: `🛑 ${repetitionCheck.reason}`, ts: Date.now() });
            worker.error = repetitionCheck.reason;
            this.abort(worker.id).catch(err =>
              console.error(`[Worker ${worker.id}] Failed to abort:`, err)
            );
            return;
          }

          // Increment phase tool count, and record what the phase did so the
          // dashboard can name it by its calls when its text was only a lead-in
          // ("Now let me check the decision…" + get_decision → "Checked decision").
          worker.phaseToolCount++;
          if (!worker.phaseOps) worker.phaseOps = [];
          recordPhaseOp(worker.phaseOps, phaseOpName(toolName, rawInput));

          // Track notable tools in phaseTools (cap 5)
          if (['Edit', 'Write', 'Bash'].includes(toolName) && worker.phaseTools.length < 5) {
            if (toolName === 'Edit' || toolName === 'Write') {
              const filePath = input.file_path as string;
              const shortPath = filePath ? filePath.split('/').pop() || filePath : toolName;
              worker.phaseTools.push(`${toolName}: ${shortPath}`);
            } else if (toolName === 'Bash') {
              const cmd = (input.command as string) || '';
              worker.phaseTools.push(cmd.slice(0, 40));
            }
          }

          // Fire checkpoint milestones for meaningful first-time events
          if (toolName === 'Read') {
            this.addCheckpoint(worker, CheckpointEvent.FIRST_READ);
          } else if (toolName === 'Edit' || toolName === 'Write') {
            this.addCheckpoint(worker, CheckpointEvent.FIRST_EDIT);
          }

          // Emit structured action milestones for tool calls (Edit, Write,
          // MultiEdit, Read, notable Bash) — see tool-milestones.ts.
          const actionMilestone = toolActionMilestone(toolName, input, worker.sessionCwd ?? worker.worktreePath);
          if (actionMilestone) this.addMilestone(worker, actionMilestone);

          // Update currentAction (still useful for live display)
          const redactAction = this.secretRedactors.get(worker.id) ?? ((s: string) => s);
          if (toolName === 'Read') {
            worker.currentAction = redactAction(`Reading ${input.file_path}`);
          } else if (toolName === 'Edit') {
            worker.currentAction = redactAction(`Editing ${input.file_path}`);
            if (typeof input.file_path === 'string') worker.lastEditedFile = redactAction(worktreeRelative(input.file_path, worker.worktreePath));
          } else if (toolName === 'Write') {
            worker.currentAction = redactAction(`Writing ${input.file_path}`);
            if (typeof input.file_path === 'string') worker.lastEditedFile = redactAction(worktreeRelative(input.file_path, worker.worktreePath));
          } else if (toolName === 'Bash') {
            const cmd = input.command || '';
            worker.currentAction = redactAction(`Running: ${(cmd as string).slice(0, 40)}...`);

            // Detect git commits — standalone status milestone
            if ((cmd as string).includes('git commit')) {
              const parsed = commitMessageOf(cmd as string);
              const message = parsed ?? 'commit';
              worker.commits.push({ sha: 'pending', message });
              if (worker.commits.length > 50) {
                worker.commits.shift();
              }
              this.addMilestone(worker, { type: 'status', label: parsed ? `Commit: ${parsed}` : 'Committed changes', ts: Date.now() });
            }
          } else if (toolName === 'Glob' || toolName === 'Grep') {
            worker.currentAction = `Searching...`;
          } else if (toolName.startsWith('mcp__')) {
            // An agent that starts with MCP calls (recall, update_progress)
            // otherwise sits on "Setting up worktree..." until its first Bash.
            worker.currentAction = `Using ${toolName.split('__')[1] || 'a tool'}`;
          } else if (toolName === 'AskUserQuestion' && !asksAQuestion(input)) {
            // Asks nothing (e.g. `questions: []` used to "wait" on background
            // work). Not a question: never park, abort, or notify — the
            // PreToolUse hook denies it and the session continues.
            console.log(`[Worker ${worker.id}] AskUserQuestion with no question text — not parking (toolUseId=${block.id})`);
          } else if (toolName === 'AskUserQuestion') {
            if (worker.questionGate) {
              // Gated worker: the PreToolUse hook checks the question first and
              // parks it only if it passes (question-gate.ts). Parking here too
              // would notify a person about a question the gate sends back.
              console.log(`[Worker ${worker.id}] AskUserQuestion detected — gated, parking deferred to the PreToolUse hook (toolUseId=${block.id})`);
            } else {
              await this.parkQuestion(worker, input, block.id as string | undefined);
            }
          }
        }
      }
    }

    // Tool-result inspection: agent SDK sends tool outputs back to the model
    // as synthetic user messages containing tool_result blocks. Scan each
    // result against the error-pattern list and buffer matches for sync.
    if (msg.type === 'user') {
      const content = (msg as any).message?.content;
      if (Array.isArray(content)) {
        for (const block of content) {
          if (block?.type !== 'tool_result') continue;
          try { worker.toolTrace?.onToolResult(block); } catch { /* observation only */ }
          // Tool result content can be a string or an array of text blocks.
          let text = '';
          if (typeof block.content === 'string') {
            text = block.content;
          } else if (Array.isArray(block.content)) {
            text = block.content
              .filter((b: any) => b && b.type === 'text' && typeof b.text === 'string')
              .map((b: any) => b.text)
              .join('\n');
          }

          // Stuck detection: resolve the originating call by tool_use_id and record
          // what the result was (hash only — no text kept). This runs BEFORE the
          // empty-text and non-execution `continue`s below: an errored result with no
          // text must still count, and a denied call must be marked so it is skipped.
          {
            const outcomeId = block.tool_use_id as string | undefined;
            const outcomeCall = outcomeId
              ? [...worker.toolCalls].reverse().find(c => c.toolUseId === outcomeId)
              : undefined;
            if (outcomeCall) {
              const denied = !!(block as any).tool_result_meta?.non_execution_kind;
              outcomeCall.outcome = {
                isError: block.is_error === true,
                sig: resultSignature(text),
                ...(denied ? { skipped: true } : {}),
              };
              if (!denied && block.is_error === true && worker.observation) worker.observation.toolFailures++;
              if (!denied) {
                const mode = stuckMode();
                if (mode !== 'off') {
                  if (!worker.stuckState) worker.stuckState = createStuckState();
                  const redactStuck = this.secretRedactors.get(worker.id) ?? ((x: string) => x);
                  // Join each call with its outcome; unresolved calls are skipped, never success.
                  // Only the call being resolved carries its last error line, and only for this evaluation.
                  const stuckCalls: StuckCall[] = worker.toolCalls.map((c, idx) => ({
                    id: c.toolUseId ?? `call-${idx}`,
                    name: c.name,
                    timestamp: c.timestamp,
                    input: c.input,
                    isError: c.outcome?.isError,
                    resultSignature: c.outcome?.sig,
                    ...(c === outcomeCall && block.is_error === true ? { errorLine: lastLine(text) } : {}),
                    ...(!c.outcome || c.outcome.skipped ? { nonExecutionKind: 'unresolved' } : {}),
                  }));
                  const result = evaluateStuck({ calls: stuckCalls, state: worker.stuckState, mode, redact: redactStuck });
                  if (result.action !== 'none' && result.signal) {
                    console.log(
                      `[Worker ${worker.id}] stuck-detection(${mode}) ${result.signal.scenario} ` +
                      `length=${result.signal.length} tools=${result.signal.tools.join(',')} callIndex=${result.signal.callIndex}`,
                    );
                    if (result.action === 'nudge' && result.message) {
                      const sessionRef = this.sessions.get(worker.id);
                      if (sessionRef) {
                        sessionRef.inputStream.enqueue(
                          buildUserMessage(result.message, { sessionId: sessionRef.sessionId })
                        );
                      }
                      this.addMilestone(worker, { type: 'status', label: `⚠️ ${result.message}`, ts: Date.now() });
                    }
                  }
                }
              }
            }
          }

          // tool_result_meta sidecar (SDK 0.3.216+): typed classification of
          // denied/cancelled/interrupted tool calls. Replaces string-matching on
          // tool result prose — non_execution_kind is authoritative.
          // Non-executions are permission decisions, not errors — skip the scanner
          // entirely so they never emit a false permission_denied trace.
          const nonExecMeta = (block as any).tool_result_meta;
          const nonExecKind = nonExecMeta?.non_execution_kind as string | undefined;
          if (nonExecKind) {
            const feedback = nonExecMeta?.user_feedback as string | undefined;
            // Resolve source tool for the milestone label (best-effort).
            const toolUseId = block.tool_use_id as string | undefined;
            let nonExecSource: string | undefined;
            if (toolUseId) {
              for (let i = worker.toolCalls.length - 1; i >= 0; i--) {
                const tc: any = worker.toolCalls[i];
                if (tc.toolUseId === toolUseId || tc.id === toolUseId) {
                  nonExecSource = tc.name;
                  break;
                }
              }
            }
            const label = feedback
              ? `Tool not run (${nonExecKind}): "${feedback.slice(0, 80)}"`
              : `Tool not run: ${nonExecKind}`;
            this.addMilestone(worker, { type: 'status', label, ts: Date.now() });
            // Recorded for session-end-classification.ts: a session that ends
            // right after a runner-attributed denial (PR #3146's runnerDenial,
            // not a person) is "asking_permission_it_has", not genuinely
            // blocked — the denial text itself already says to carry on.
            // Overwritten on every non-execution; only meaningful when it
            // matches the LAST recorded tool call (lastToolWasDeniedByRunner).
            worker.lastToolDenial = {
              ...(toolUseId ? { toolUseId } : {}),
              kind: nonExecKind,
              runnerAttributed: typeof feedback === 'string' && feedback.includes(RUNNER_DENIAL_MARKER),
              ts: Date.now(),
            };
            console.log(
              `[Worker ${worker.id}] tool non-execution: kind=${nonExecKind} ` +
              `tool=${nonExecSource ?? '?'}` +
              (feedback ? ` feedback="${feedback.slice(0, 60)}"` : ''),
            );
            continue; // Permission decision — not a tool error; skip scanner
          }

          if (!text) continue;

          // Source tool: look up the originating tool_use_id in recent tool calls.
          // Best-effort — if we can't find it, the trace still records useful info.
          const toolUseId = block.tool_use_id as string | undefined;
          let source: string | undefined;
          let sourceInput: unknown;
          if (toolUseId) {
            for (let i = worker.toolCalls.length - 1; i >= 0; i--) {
              const tc: any = worker.toolCalls[i];
              if (tc.toolUseId === toolUseId || tc.id === toolUseId) {
                source = tc.name;
                sourceInput = tc.input;
                break;
              }
            }
          }

          // Confirm a real PR from the create_pr result (not just the call).
          // Gates the pr_required output requirement — see pr-detection.ts.
          const prResult = detectCreatedPr({
            toolName: source,
            input: sourceInput,
            resultText: text,
            isError: block.is_error === true,
          });
          if (prResult.created) {
            worker.prCreated = true;
            if (prResult.url) worker.prUrl = prResult.url;
          }
          const completionAttempt = completeTaskAttemptFrom({
            toolName: source,
            input: sourceInput,
            resultText: text,
            isError: block.is_error === true,
          });
          if (completionAttempt) worker.lastCompleteTaskAttempt = completionAttempt;

          // `is_error` gates the broad patterns — see error-trace-scanner.ts.
          // Without it, five in six firings landed on successful output.
          const traces = scanToolResult(worker.id, text, source, {
            isError: block.is_error === true,
          });
          // BYO evidence: full redacted output of a failing Bash call.
          // Fire-and-forget; drained at session end.
          this.evidenceWriters.get(worker.id)?.onToolResult({
            source,
            isError: block.is_error === true,
            text,
          });
          // Every non-zero Bash exit, not just the known patterns — so a red
          // test run or tsc leaves a record. See scanBashResult.
          if (source === 'Bash') {
            const bashCommand = (sourceInput as { command?: unknown } | undefined)?.command;
            traces.push(...scanBashResult(
              worker.id,
              { command: typeof bashCommand === 'string' ? bashCommand : undefined, content: text, isError: block.is_error === true },
              this.secretRedactors.get(worker.id),
            ));
          }
          if (traces.length > 0) {
            if (!worker.pendingErrorTraces) worker.pendingErrorTraces = [];
            const redact = this.secretRedactors.get(worker.id);
            const cleanedTraces = redact
              ? traces.map(t => ({ ...t, excerpt: redact(t.excerpt) }))
              : traces;
            worker.pendingErrorTraces.push(...cleanedTraces);
            for (const t of cleanedTraces) {
              console.log(`[Worker ${worker.id}] error-trace match: pattern=${t.pattern} excerpt="${t.excerpt.slice(0, 80)}"`);
            }

            // bwrap namespace recovery: the preflight check may have given a false
            // positive (e.g. runner started with old code, or setuid bwrap let the
            // probe pass while Claude Code's non-root invocation fails). When the
            // first actual failure surfaces, flip the cache and abort the current
            // task. startSession's catch block will detect bwrapRetryPending and
            // restart the session without sandbox rather than marking it Failed.
            // Scoped to the inner sandbox on purpose: this trace comes from
            // Claude Code's own bwrap (which unshares net too). The outer wrapper
            // needs less, and its own denials arrive via createBwrapSpawn's stderr
            // hook above — do not flip _mountIsolationBwrapSupported from here.
            if (traces.some(t => t.pattern === 'bwrap_namespace_denied') && _bwrapSupported !== false) {
              _bwrapSupported = false;
              console.warn(
                `[runner] bwrap namespace creation failed at runtime for worker ${worker.id} — ` +
                'sandbox disabled globally. Auto-retrying without sandbox.',
              );
              worker.bwrapRetryPending = true;
              const session = this.sessions.get(worker.id);
              if (session) session.abortController.abort();
            }

            // sandbox_mount_gap: a path needed by npm postinstall, a config read, or a tool
            // binary is not mounted in the bwrap sandbox. Unlike bwrap_namespace_denied, the
            // sandbox itself is functional — only the allowlist config is missing.
            //
            // This used to fast-fail the session (abort + worker.sandboxMountGap = true, which
            // the server reads as a requeue exempt from the retry cap). That made the detector's
            // precision the blast radius of a whole task: the scanner's own regexes turned out to
            // match file CONTENT (a test title, a grepped source line) as readily as a real
            // denial, and a false positive killed 58 turns of legitimate work with no way back.
            // Until precision is demonstrated in production, annotate only — log it and record a
            // milestone for triage — and let the session keep running. A missed real gap still
            // surfaces: the agent's own subsequent commands will keep failing and that failure
            // reaches the normal path. Re-enable the abort once the tightened scanner (see
            // error-trace-scanner.ts's validate/requiresError gates) has a track record.
            if (traces.some(t => t.pattern === 'sandbox_mount_gap')) {
              const gapTrace = traces.find(t => t.pattern === 'sandbox_mount_gap')!;
              const pathMatch = gapTrace.excerpt.match(/(?:\bENOENT\b|\bEACCES\b)[^'":]*['"]?([/~][\w./-]+)/i);
              const gapPath = pathMatch?.[1] ?? gapTrace.excerpt.slice(0, 120);
              console.warn(
                `[runner] Suspected sandbox mount gap for worker ${worker.id}: "${gapPath}" may not be ` +
                'in the bwrap allowlist. Not aborting — annotating only until precision is demonstrated.',
              );
              this.addMilestone(worker, {
                type: 'status',
                label: `sandbox_mount_gap_suspected: ${gapPath}`,
                ts: Date.now(),
              });
            }
          }

          // Auth-error circuit breaker: detect 401/403 failures from MCP connector tool results.
          // For assertion-mode connectors, re-exchange runs silently via the PostToolUseFailure
          // hook (§F.2 in assertion-grant spec); the 401 breaker fires only when re-exchange has
          // already been exhausted (assertionReAuthFailed flag set by hook-factory).
          // For oauth/static connectors the breaker fires immediately on 401.
          // 403 "Resource not accessible by integration" is a separate class: the token is valid
          // but the GitHub App installation lacks the required permission scope — signal
          // connector_permission_insufficient so the workspace can surface a fix hint.
          if (
            block.is_error === true &&
            worker.mcpConnectors && worker.mcpConnectors.length > 0 &&
            source?.startsWith('mcp__')
          ) {
            const connector = findConnectorFor(source, worker.mcpConnectors as any[]);
            // A gateway connector's provider auth is refreshed server-side and a
            // dead credential comes back as a structured `reconnect_required`
            // tool result, so the session is never aborted for it here.
            if (connector && !(connector as { gateway?: unknown }).gateway) {
              if (is403PermissionError(text)) {
                console.log(`[Worker ${worker.id}] 403 permission gap from connector "${connector.name}" (${connector.id}) — signaling API`);
                worker.error = `connector_permission_insufficient:${connector.id}`;
                this.buildd.updateWorker(worker.id, {
                  event: 'connector_permission_insufficient',
                  connectorId: connector.id,
                  connectorUrl: connector.url,
                  status: 'waiting_input',
                }).catch((err: unknown) => {
                  console.warn(`[Worker ${worker.id}] connector_permission_insufficient sync failed:`, err);
                });
                const session = this.sessions.get(worker.id);
                if (session) session.abortController.abort();
              } else if (is401Error(text)) {
                if (shouldFireCircuitBreaker(connector as any, worker.assertionConnectors ?? [], worker.assertionReAuthFailed ?? new Set())) {
                  console.log(`[Worker ${worker.id}] 401 from connector "${connector.name}" (${connector.id}) — signaling API and aborting`);
                  worker.error = `connector_auth_expired:${connector.id}`;
                  this.buildd.updateWorker(worker.id, {
                    event: 'connector_auth_expired',
                    connectorId: connector.id,
                    connectorUrl: connector.url,
                    status: 'waiting_input',
                  }).catch((err: unknown) => {
                    console.warn(`[Worker ${worker.id}] connector_auth_expired sync failed:`, err);
                  });
                  const session = this.sessions.get(worker.id);
                  if (session) session.abortController.abort();
                }
              }
            }
          }
        }
      }
    }

    if (msg.type === 'result') {
      // Close any open phase on result
      if (worker.phaseText && worker.phaseToolCount > 0) {
        this.closePhase(worker);
      }
      const result = msg as any;
      if (result.subtype === 'error_max_budget_usd') {
        this.addMilestone(worker, { type: 'status', label: `${SESSION_BUDGET_CAP_ERROR} ($${result.total_cost_usd?.toFixed(2) || '?'})`, ts: Date.now() });
        sessionLog(worker.id, 'error', 'result_budget_exceeded', `cost=$${result.total_cost_usd?.toFixed(2) || '?'}`, worker.taskId);
      } else if (result.subtype !== 'success') {
        this.addMilestone(worker, { type: 'status', label: `Error: ${result.subtype}`, ts: Date.now() });
        sessionLog(worker.id, 'error', 'result_error', `subtype=${result.subtype} stopReason=${result.stop_reason}`, worker.taskId);
      }

      // terminal_reason (SDK 0.3.216+): surface distinguishable outcomes for
      // max_turns and aborted_tools so they're visible in milestones, not
      // collapsed into the same generic "completed" terminal state.
      const terminalReason = result.terminal_reason as string | undefined;
      if (terminalReason === 'max_turns') {
        this.addMilestone(worker, {
          type: 'status',
          label: 'Max turns reached — consider raising maxTurns for this task',
          ts: Date.now(),
        });
        sessionLog(worker.id, 'warn', 'result_max_turns', `turns=${result.num_turns ?? '?'}`, worker.taskId);
      } else if (terminalReason === 'aborted_tools') {
        const blocked = (result.permission_denials as Array<{ tool_name?: string; tool?: string }> | undefined)?.[0];
        const blockedTool = blocked?.tool_name || blocked?.tool || 'a tool';
        this.addMilestone(worker, {
          type: 'status',
          label: `Session blocked: "${blockedTool}" was denied — grant permission or switch approach`,
          ts: Date.now(),
        });
        sessionLog(worker.id, 'warn', 'result_aborted_tools', `blocked_tool=${blockedTool}`, worker.taskId);
      }

      // Capture SDK result metadata for server sync
      const modelUsage = result.usage?.byModel ?? {};
      worker.resultMeta = {
        stopReason: result.stop_reason ?? null,
        terminalReason: result.terminal_reason ?? null,
        durationMs: result.duration_ms ?? 0,
        durationApiMs: result.duration_api_ms ?? 0,
        numTurns: result.num_turns ?? 0,
        modelUsage,
        // Spend the backend reported for this session. 0 on seat/OAuth auth (and
        // on some Codex paths) — the server falls back to a token-derived
        // estimate in that case, so never send a 0 as if it were a real cost.
        totalCostUsd: typeof result.total_cost_usd === 'number' ? result.total_cost_usd : null,
        // What actually ran, for task_outcomes.actual_model.
        actualModel: resolveActualModel({
          modelUsage,
          reportedModel: worker.reportedModel ?? null,
          requestedModel: worker.sessionModel ?? null,
        }),
        // Seat-based (OAuth) auth reports top-level usage but no byModel map.
        // Reading only byModel is why OAuth workers persisted 0 tokens.
        totalUsage: extractResultUsage(result),
        ...(result.permission_denials?.length > 0 && {
          permissionDenials: result.permission_denials.map((d: any) => ({
            tool: d.tool_name || d.tool || 'unknown',
            reason: d.reason || d.message || '',
          })),
        }),
      };
    }

    this.emit({ type: 'worker_update', worker });
  }

  private addChatMessage(worker: LocalWorker, msg: ChatMessage) {
    worker.messages.push(msg);
    // Keep last 200 messages
    if (worker.messages.length > 200) {
      worker.messages.shift();
    }
  }

  // Close the current reasoning phase as a milestone
  private closePhase(worker: LocalWorker) {
    if (!worker.phaseText || worker.phaseToolCount === 0) return;
    const milestone: Milestone = {
      type: 'phase',
      label: extractPhaseLabel(worker.phaseText),
      toolCount: worker.phaseToolCount,
      ts: worker.phaseStart || Date.now(),
      ...(worker.phaseOps?.length ? { ops: [...worker.phaseOps] } : {}),
    };
    this.addMilestone(worker, milestone);
    worker.phaseText = null;
    worker.phaseStart = null;
    worker.phaseToolCount = 0;
    worker.phaseTools = [];
    worker.phaseOps = [];
  }

  /**
   * A retry of this worker's lineage took its branch (setupWorktree detached
   * the retained tree under it — M1). Drop the session resume handles so a
   * late follow-up starts fresh instead of resuming onto a detached tree that
   * no longer owns the PR branch.
   */
  markWorktreeReleased(holderWorkerId: string, byWorkerId: string): void {
    const holder = this.workers.get(holderWorkerId);
    if (!holder) return;
    holder.sessionId = undefined;
    holder.codexThreadId = undefined;
    this.addMilestone(holder, {
      type: 'status',
      label: `Branch ${holder.branch} handed to retry worker ${byWorkerId.slice(0, 8)} — worktree detached, session no longer resumable`,
      ts: Date.now(),
    });
    try { storeSaveWorker(holder); } catch { /* best effort */ }
  }

  /** R-4, R-5: the task's isolation requirement decided against this process's record now. */
  private decideSessionIsolation(task: BuilddTask, backend: 'claude' | 'codex'): TaskIsolationDecision {
    return decideTaskIsolation({
      requirement: taskIsolationRequirement(task.context),
      record: getIsolationRecord(),
      backend,
      codexMode: taskCodexSandboxMode(task.kind, task.context),
    });
  }

  private addMilestone(worker: LocalWorker, milestone: Milestone) {
    const redact = this.secretRedactors.get(worker.id);
    if (redact && 'label' in milestone && typeof milestone.label === 'string') {
      milestone = { ...milestone, label: redact(milestone.label) };
    }
    if (redact && milestone.type === 'action') {
      if (typeof milestone.cmd === 'string') milestone = { ...milestone, cmd: redact(milestone.cmd) };
      if (typeof milestone.path === 'string') milestone = { ...milestone, path: redact(milestone.path) };
    }
    // Cap 100; same-path consecutive Reads fold; trims Reads, then other
    // actions, then oldest (see appendMilestone).
    const { folded } = appendMilestone(worker.milestones, milestone);
    if (!folded) this.emit({ type: 'milestone', workerId: worker.id, milestone });

    // Reads are high-frequency — leave them to the 10s periodic sync rather
    // than PATCHing on every file read.
    if (milestone.type === 'action' && milestone.tool === 'Read') return;

    // Sync this worker immediately so web dashboard sees milestones right away
    if (worker.status === 'working' || worker.status === 'stale' || worker.status === 'waiting') {
      this.workerSync.syncWorkerToServer(worker).catch(() => {});
    }
  }

  // Fire a meaningful checkpoint milestone (each event fires at most once per worker)
  private addCheckpoint(worker: LocalWorker, event: CheckpointEventType) {
    if (!worker.checkpointEvents) worker.checkpointEvents = new Set<CheckpointEventType>();
    if (worker.checkpointEvents.has(event)) return;
    worker.checkpointEvents.add(event);
    this.addMilestone(worker, {
      type: 'checkpoint',
      event,
      label: CHECKPOINT_LABELS[event],
      ts: Date.now(),
    });
  }

  /**
   * Surface the runner's own dependency install outcome. Returns the start
   * block for a structural failure (the caller fails or aborts the worker
   * with it), undefined otherwise.
   *
   * This used to be unobservable — installWorkspaceDeps returned void — so a
   * worker could run a full budget and report `done` with an empty
   * node_modules and nothing anywhere saying so.
   *
   * Fail-vs-degrade splits on whether the runner GUESSED that install
   * mattered. `skipped` means it did not matter (no manifest, non-bun
   * toolchain, a declared manifest the provision gate owns, or deferred) and
   * raises nothing at all — that is the population that produced the old
   * false-alarm noise.
   */
  private surfaceInstallOutcome(worker: LocalWorker, install: gitOperations.InstallOutcome | undefined): string | undefined {
    if (install?.status !== 'failed') return undefined;
    const where = formatInstallDir(install.dir);
    const label = `Dependency install failed (${install.failure}) at ${where} — imports may fail`;
    console.warn(`[Worker ${worker.id}] ${label}`);
    this.addMilestone(worker, { type: 'status', label, ts: Date.now() });
    this.buildd.updateWorker(worker.id, {
      appendErrorTraces: [{
        pattern: 'worktree_install_failed',
        excerpt: `${install.failure} installing at ${where}: ${install.message}`,
        source: 'git-operations',
      }],
    }).catch(() => {});

    if (install.failure === 'registry-auth' || install.failure === 'toolchain-missing') {
      // Structural and host-level: not fixable by the agent, and it will
      // hit every task on this runner. Fail before a budget is spent
      // rather than producing a `done` with broken imports. The trace
      // above still lands, so this dedupes into one friction report per
      // host fault instead of one per worker. Raised through the
      // session-start boundary so it gets the same server report
      // and worktree cleanup as any other start failure.
      // registry-auth names host, package and the env var the repo's
      // registry config reads, so the fix is readable off the task card.
      return describeInstallFailure(install);
    }
    // Drift / timeout / unknown: proceed, but visibly. The banner goes
    // in the prompt (see startSession; a background install that lands
    // later tells the agent through the deps gate instead) and the flag
    // rides the worker record so a `done` carrying it is machine-visible
    // rather than invisible.
    worker.envDegraded = { phase: 'install', failure: install.failure, dir: install.dir };
    return undefined;
  }

  async abort(workerId: string, reason?: string, cancelQueued?: boolean) {
    return this.recoveryManager.abort(workerId, reason, cancelQueued);
  }

  /**
   * Enforce-mode path collision (from the edit hook's pending flush, the sync
   * sweep or a pre-push/completion sweep): checkpoint, report a `Deferred:`
   * failure the server requeues behind the holder, and end the session.
   * Deferred off the calling hook so a deny can return first.
   */
  private handlePathCollision(worker: LocalWorker, collision: PathCollision): void {
    if (worker.pathClaimMode !== 'enforce' || worker.pathCollisionDeferring) return;
    setTimeout(() => {
      deferOnPathCollision(worker, collision, {
        buildd: this.buildd,
        abort: (id, reason) => this.abort(id, reason),
        save: (w) => storeSaveWorker(w),
        addMilestone: (w, m) => this.addMilestone(w, m),
      }).catch(err => console.error(`[Worker ${worker.id}] Path-collision deferral failed:`, err));
    }, 0);
  }

  getSessionLogs(workerId: string, maxLines = 100) {
    return readSessionLogs(workerId, maxLines);
  }

  async rollback(workerId: string, checkpointUuid: string, dryRun = false): Promise<{ success: boolean; error?: string; filesChanged?: number; insertions?: number; deletions?: number }> {
    return this.recoveryManager.rollback(workerId, checkpointUuid, dryRun);
  }

  async retry(workerId: string) {
    return this.recoveryManager.retry(workerId);
  }

  async recover(workerId: string, mode: 'diagnose' | 'complete' | 'restart') {
    return this.recoveryManager.recover(workerId, mode);
  }

  async markDone(workerId: string) {
    const worker = this.workers.get(workerId);
    if (worker) {
      worker.status = 'done';
      worker.currentAction = 'Marked done';
      await this.buildd.updateWorker(workerId, { status: 'completed' });
      this.emit({ type: 'worker_update', worker });
    }
  }

  /**
   * Report served message ids as read by the agent's turn (see
   * instruction-acks.ts). Fire-and-forget: an unreported read leaves the
   * message Delivered, which is true, never wrong.
   */
  private acknowledgeInstructions(workerId: string, ids: string[]) {
    if (ids.length === 0) return;
    this.buildd.updateWorker(workerId, { instructionsAcknowledged: ids } as any).catch(() => {});
  }

  async sendMessage(workerId: string, message: string, ids: string[] = []): Promise<boolean> {
    let worker = this.workers.get(workerId);

    // If evicted from memory, try loading from disk (24h TTL) for resume
    if (!worker) {
      const diskWorker = storeLoadWorker(workerId);
      if (diskWorker && (diskWorker.status === 'done' || diskWorker.status === 'error')) {
        this.workers.set(workerId, diskWorker);
        worker = diskWorker;
        console.log(`[Worker ${workerId}] Restored from disk for follow-up (status: ${diskWorker.status})`);
      }
    }

    if (!worker) {
      return false;
    }

    const session = this.sessions.get(workerId);

    // If worker is done, errored, stale, or waiting with no session — restart with a new session.
    // Handle both cases: session already cleaned up (!session) or still lingering
    // during the completion window (race between status='done' and finally-block cleanup).
    // 'waiting' without a session happens when AskUserQuestion causes the SDK to send a result
    // (ending the for-await loop) but the worker stays in waiting status — the finally block
    // cleans up the session, so the user's late answer needs a fresh resume.
    if (worker.status === 'done' || worker.status === 'error' || (worker.status === 'stale' && !session) || (worker.status === 'waiting' && !session)) {
      // If old session is still lingering (race condition), clean it up first
      if (session) {
        session.abortController.abort();
        session.inputStream.end();
        this.sessions.delete(workerId);
      }
      console.log(`Restarting session for worker ${workerId} with follow-up message`);

      // Update worker status (clear any previous error)
      worker.status = 'working';
      worker.error = undefined;
      // Continued now: a later pause is a person's, not the runner's.
      worker.resumeOnStart = undefined;
      worker.currentAction = 'Processing follow-up...';
      worker.hasNewActivity = true;
      worker.lastActivity = Date.now();
      worker.completedAt = undefined;
      this.addChatMessage(worker, { type: 'user', content: message, timestamp: Date.now() });
      this.addMilestone(worker, { type: 'status', label: describeInjectedMessage(message).label, ts: Date.now() });
      this.emit({ type: 'worker_update', worker });
      storeSaveWorker(worker);

      // Update server. `reactivate` marks this as a DELIBERATE resume of a
      // possibly-terminal worker, as opposed to the periodic keepalive sync
      // (which sends the same status:'running' and must never resurrect a
      // completed worker — see the reactivation guard in the worker PATCH route).
      // The reply may carry the model the session continues on: the task's
      // tier or model was changed while this session existed (resume in
      // place, session-model-switch.ts). Adopted before the resume below.
      const reactivated = await this.buildd.updateWorker(worker.id, {
        status: 'running',
        currentAction: 'Processing follow-up...',
        reactivate: true,
        ...(takesSessionModel() ? { takesSessionModel: true } : {}),
      });
      const modelSwitch = adoptServerSessionModel(worker, reactivated);
      if (modelSwitch) {
        console.log(`[Worker ${worker.id}] Resuming the same session on ${modelSwitch.to} (was ${modelSwitch.from ?? 'the runner default'})`);
        this.addMilestone(worker, { type: 'status', label: `Model changed: ${modelSwitch.from ?? 'default'} → ${modelSwitch.to} (same session)`, ts: Date.now() });
        storeSaveWorker(worker);
      }

      // Get workspace path. A follow-up in the first seconds after start
      // waits for the first repo scan rather than scanning synchronously.
      try { await this.resolver.whenScanned?.(); } catch { /* resolve() falls back */ }
      const workspacePath = this.resolver.resolve({
        id: worker.workspaceId,
        name: worker.workspaceName,
        repo: undefined,
      });

      if (!workspacePath) {
        console.error(`Cannot resolve workspace for worker: ${worker.id}`);
        worker.status = 'error';
        worker.error = 'Cannot resolve workspace path - check PROJECTS_ROOT or set a path override';
        worker.currentAction = 'Workspace not found';
        worker.hasNewActivity = true;
        worker.completedAt = Date.now();
        this.emit({ type: 'worker_update', worker });
        await this.buildd.updateWorker(worker.id, { status: 'failed', error: worker.error });
        return false;
      }

      // Use worktree path for resume if available (session was created in worktree)
      const sessionCwd = worker.worktreePath && existsSync(worker.worktreePath)
        ? worker.worktreePath
        : workspacePath;

      // The message is the resumed session's prompt: its first reply reads it.
      this.instructionAcks.register(worker.id, ids, { ackOnNextAssistant: true });

      // Resume session with automatic fallback: SDK resume → reconstructed context
      this.recoveryManager.resumeSession(worker, sessionCwd, message).catch(err => {
        console.error(`[Worker ${worker.id}] Resume failed:`, err);
        if (worker.status === 'working') {
          worker.status = 'error';
          worker.error = err instanceof Error ? err.message : 'Follow-up session failed';
          worker.currentAction = 'Follow-up failed';
          worker.hasNewActivity = true;
          worker.completedAt = Date.now();
          this.emit({ type: 'worker_update', worker });
        }
      });

      return true;
    }

    // Normal case - active session (also handle 'waiting' and 'stale' status)
    if (!session || !['working', 'waiting', 'stale'].includes(worker.status)) {
      return false;
    }

    // Permission request: route to resolvePermission
    if (worker.status === 'waiting' && worker.waitingFor?.type === 'permission') {
      const decision = message === 'Deny' ? 'deny'
        : message === 'Always allow' ? 'allow_always'
        : 'allow';  // "Allow once" or any other text
      return this.resolvePermission(workerId, decision);
    }

    try {
      // Build the response message with proper tool_use linkage
      const parentToolUseId = worker.waitingFor?.toolUseId;
      const sessionId = worker.sessionId;
      if (parentToolUseId) {
        console.log(`[Worker ${worker.id}] Responding to tool_use ${parentToolUseId} with sessionId=${sessionId}`);
      }
      // An answer to a parked tool call goes in as its tool_result, which the
      // CLI never echoes: the next top-level reply is the model reading it.
      // Anything else gets a uuid the reply frame will echo.
      const uuid = this.instructionAcks.register(worker.id, ids, { ackOnNextAssistant: !!parentToolUseId }) ?? undefined;
      session.inputStream.enqueue(buildUserMessage(message, {
        parentToolUseId,
        sessionId,
        ...(uuid && !parentToolUseId ? { uuid } : {}),
      }));
      worker.hasNewActivity = true;
      worker.lastActivity = Date.now();
      // Clear waiting/stale state
      const wasWaiting = worker.status === 'waiting';
      if (worker.status === 'waiting') {
        worker.status = 'working';
        worker.waitingFor = undefined;
        worker.currentAction = 'Processing response...';
      } else if (worker.status === 'stale') {
        worker.status = 'working';
        worker.currentAction = 'Processing message...';
      }
      this.addChatMessage(worker, { type: 'user', content: message, timestamp: Date.now() });
      this.addMilestone(worker, { type: 'status', label: describeInjectedMessage(message).label, ts: Date.now() });
      this.emit({ type: 'worker_update', worker });
      // Immediately sync cleared waiting state to server
      if (wasWaiting) {
        this.buildd.updateWorker(worker.id, {
          status: 'running',
          currentAction: 'Processing response...',
          waitingFor: null,
        }).catch(() => {});
      }
      return true;
    } catch (err) {
      console.error('Failed to send message:', err);
      return false;
    }
  }

  destroy() {
    // Persist all current workers before shutdown (graceful save)
    for (const worker of this.workers.values()) {
      try {
        storeSaveWorker(worker);
      } catch (err) {
        console.error(`[WorkerStore] Failed to save worker ${worker.id} on destroy:`, err);
      }
    }

    if (this.staleCheckInterval) {
      clearInterval(this.staleCheckInterval);
    }
    if (this.syncInterval) {
      clearInterval(this.syncInterval);
    }
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
    }
    if (this.terminalWorktreeSweepTimer) {
      clearTimeout(this.terminalWorktreeSweepTimer);
    }
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
    }
    if (this.livenessInterval) {
      clearInterval(this.livenessInterval);
    }
    this.relayPoller?.stop();
    if (this.evictionInterval) {
      clearInterval(this.evictionInterval);
    }
    if (this.diskPersistInterval) {
      clearInterval(this.diskPersistInterval);
    }
    if (this.browserScanInterval) {
      clearInterval(this.browserScanInterval);
      this.browserScanInterval = undefined;
    }
    if (this.envScanInterval) {
      clearInterval(this.envScanInterval);
    }
    if (this.budgetResumeTimer) {
      this.budgetResumeAtMs = undefined;
      clearTimeout(this.budgetResumeTimer);
    }
    // Unsubscribe from all Pusher channels and disconnect
    this.pusherManager.destroy();
    // Abort all active sessions and clean up worktrees
    for (const [workerId, session] of this.sessions.entries()) {
      session.abortController.abort();
      session.inputStream.end();

      // Synchronously clean up worktrees on destroy.
      //
      // Two guards this used to lack. (1) It removed the worktree of EVERY
      // worker with a live session, including `done` and `waiting` ones whose
      // tree is deliberately retained for session resume (see the finally
      // block's retention rule) — so a runner restart ate resumable trees and
      // left the persisted record pointing at a path that no longer existed.
      // (2) It force-removed with no ownership check at all, on the one code
      // path where every worker is being torn down at once.
      const worker = this.workers.get(workerId);
      if (worker?.worktreePath && worker.status !== 'done' && worker.status !== 'waiting') {
        removeWorktreeIfUnownedSync({
          repoPath: session.repoPath,
          worktreePath: worker.worktreePath,
          workerId,
          workers: this.workers,
          branch: worker.branch,
          protectUnpushed: true,
        });
      }
    }
    this.sessions.clear();
  }
}
