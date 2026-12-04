import { slotsOriginLine, readSlotsMeta } from './runner-slots';
import { createPeriodicSelfHeal } from './self-heal';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { bundledTierEntry } from '@buildd/core/model-tier-defaults';
import { fetchOpenRouterCatalog } from '@buildd/core/model-catalog';
import { setCatalogPrices } from '@buildd/core/model-prices';
import { join } from 'path';
import { resolveBuilddHome } from './buildd-home';
import { headlessRunnerKey, runnerHostName, wslIdentityNotice } from './runner-host';
import { resolveBuilddServer } from './server-url';
import { resolveLocalModelEndpoint } from './local-model-endpoint';
import type { LocalUIConfig, LLMProvider, LocalWorker, ProviderConfig } from './types';
import { DEFAULT_LOGIN_MODE, freeSlots, parseLoginMode } from '@buildd/shared';
import { sandboxPosture } from './isolation-check';
import { BuilddClient, getLastServerContactAt } from './buildd';
import { WorkerManager, getIsolationRecord } from './workers';
import { toPublicEvent, toPublicWorker, toPublicWorkers } from './public-worker';
import { createWorkspaceResolver, parseProjectRoots, normalizeGitUrl, getGitRemoteAsync } from './workspace';
import { gitShellAsync } from './git-async';
import { toTopWorkerSummaries } from './top-worker-summary';
import { todayTotals } from './run-route';
import { Outbox, createReplayHandler } from './outbox';
import { parseOnceArgs, runOnceFromCli, ONCE_USAGE, EXIT_USAGE } from './run-once';
import { classifyCliArgs, refuseInDevCheckout, RUNNER_USAGE, EXIT_CLI_USAGE, acpLauncherRefusal } from './cli-args';
import { getCurrentCommit as getDiskCommit, checkForUpdate, applyUpdate, rollbackTo, hasTrackedChanges, hasCommitDrift, shouldShowUpdateAvailable, isUpdateStuck,
  buildHealthProbeSpawn, pickHealthProbePort, AUTO_UPDATE_RETRY_LIMIT, PKG_VERSION,
  isUpdateTargetReachable, classifyUpdateTarget, isNoProgressUpdate, canAttemptAutoUpdate, isAutoUpdateDisabled,
  reapChild, withTimeout, TRACKED_BRANCH, setRunnerUpdateSnapshotProvider, type RunnerUpdateSnapshot } from './updater';
import { evaluateManualUpdateGate, performManualUpdate, type ManualUpdateDeps } from './update-gate';
import { initUpdateCanary, runCanaryTrip } from './update-canary';
import { initUpdateDrain, getUpdateDrain, planDrain, pollAfterBootRelease, resumingSnapshot } from './update-drain';
import { initRunnerHold, currentRunnerHold, holdOriginLine } from './runner-hold';
import { installRunnerShutdown, NO_LAUNCHER_WARNING, restartLauncherKnown, SHUTDOWN_DEADLINE_MS } from './restart-resume';
import { ensureAcpShim } from './acp/shim';
import { initHistory, searchSessions, getSession, getArchivedData, getStats as getHistoryStats } from './history-store';
import { readClaimLogs } from './session-logger';
import { writeSecretJsonFile } from './secure-file';
import { emitHeartbeatTick } from './heartbeat-log';
import { HeartbeatWatchdog, HEARTBEAT_WATCHDOG_INTERVAL_MS } from './heartbeat-watchdog';
import { logError } from './log';
import { sweepStaleSessionPromptFiles } from './session-prompt-files';
import { heartbeatState, withClaimHealthCheck } from './claim-budget-signals';
import { getPusherConfirmedAt } from './pusher-manager';
import { authorizeLocalRequest, escapeHtml, injectLocalToken, isLoopbackAddress, loadOrCreateLocalToken, resolveBindHost } from './local-server-auth';
import { bannerPalette, renderBanner } from './banner';
import { checkSingleInstance, createSocketWatchdog, decideStart, enqueueEvent, probeRunnerSocket, matchWorkerAction, relayWorkerAction, runnerSocketPath, serveRunnerSocket, socketHealthCheck, SOCKET_WATCHDOG_INTERVAL_MS, type RunnerIdentity, type RunnerSocketServer } from './runner-socket';
import { openMissionIds, readTaskListWithStages } from './mission-stages';
import { rateLimitedRetryAfterSec } from './read-backoff';
import { consumeRestartMarker, shouldAutoOpenBrowser, writeRestartMarker } from './browser-open';
import { openInBrowser } from './open-url';
import { claimEntryWords } from './claim-words';
import { isCloudExecutor } from './git-clone';
import { cloneIntoPlace, createT3ProjectSync, findT3Binary, t3AddProject, SYNC_FIRST_DELAY_MS as T3_SYNC_FIRST_DELAY_MS, SYNC_INTERVAL_MS as T3_SYNC_INTERVAL_MS } from './t3-projects';

const PORT = parseInt(process.env.PORT || '8766');
// Entrypoint: resolving once at load is fine here (see buildd-home.ts).
const BUILDD_DIR = resolveBuilddHome();
const CONFIG_FILE = process.env.BUILDD_CONFIG || join(BUILDD_DIR, 'config.json');
const REPOS_CACHE_FILE = join(BUILDD_DIR, 'repos-cache.json');
const BROWSER_OPEN_FILE = join(BUILDD_DIR, '.last-browser-open');
// Single source of truth, shared with the heartbeat payload — see updater.ts.
const BRANCH = TRACKED_BRANCH;

// --help / unknown arguments: answer and exit before anything can start. A
// typo'd flag used to be ignored and the runner started anyway (cli-args.ts).
const CLI = classifyCliArgs(process.argv);
if (CLI.kind === 'help') {
  console.log(RUNNER_USAGE);
  process.exit(0);
}
if (CLI.kind === 'unknown') {
  console.error(`Unknown argument: ${CLI.arg}\n\n${RUNNER_USAGE}`);
  process.exit(EXIT_CLI_USAGE);
}

// The dev checkout (`buildd top --dev`) runs top and nothing else; `--dev` on
// anything but top is refused. Only top has a dev build: the runner, its
// service and its auto-update stay on the production release (top-dev.ts).
{
  const refusal = refuseInDevCheckout(CLI) ?? (CLI.kind === 'dev-refused' ? CLI.message : null);
  if (refusal) {
    console.error(refusal);
    process.exit(EXIT_CLI_USAGE);
  }
}
if (CLI.kind === 'top-dev') {
  const { runTopDev, defaultDevDir } = await import('./top-dev');
  // This checkout (the production install) is only read: see top-dev.ts.
  process.exit(await runTopDev({ prodDir: join(import.meta.dir, '..', '..', '..'), devDir: defaultDevDir(), topArgs: CLI.args, configFile: CONFIG_FILE }));
}
// `buildd config set devChannel on|off`: the per-machine opt-in for top --dev (top-dev.ts).
if (CLI.kind === 'config-dev-channel') {
  const { setDevChannel, defaultDevDir } = await import('./top-dev');
  const { terminalConfirm } = await import('./runner-hold');
  const r = await setDevChannel(CLI.on, { configFile: CONFIG_FILE, prodDir: join(import.meta.dir, '..', '..', '..'), devDir: defaultDevDir(), confirm: terminalConfirm() });
  if (r.stdout) console.log(r.stdout);
  if (r.stderr) console.error(r.stderr);
  process.exit(r.code);
}

// `buildd name [<name>|--clear]`: read or set the display name, then exit. It
// never starts a runner; a running one picks the new name up on its next
// heartbeat (runner-name.ts).
if (CLI.kind === 'name') {
  const { runNameCommand } = await import('./runner-name');
  const r = runNameCommand(CLI.args, { configFile: CONFIG_FILE });
  if (r.stdout) console.log(r.stdout);
  if (r.stderr) console.error(r.stderr);
  process.exit(r.code);
}

// `buildd hold [--for <time>]` / `buildd resume`: ask the runner on this
// machine to stop or resume taking new work; with none running, save it for
// the next start (runner-hold.ts). Never starts a runner.
if (CLI.kind === 'hold' || CLI.kind === 'resume') {
  const { runHoldCommand } = await import('./runner-hold');
  const { runnerSocketPath: socketPathFor } = await import('./runner-socket');
  const r = await runHoldCommand(CLI.kind === 'hold' ? { kind: 'hold', forArg: CLI.forArg } : { kind: 'resume' }, {
    configFile: CONFIG_FILE,
    socketPath: socketPathFor(BUILDD_DIR),
  });
  if (r.stdout) console.log(r.stdout);
  if (r.stderr) console.error(r.stderr);
  process.exit(r.code);
}

// `buildd stop [--abort] [--yes]`: pause every running agent the way `p` in
// top does (`--abort`: end them the way `x` does) and leave the runner on
// hold (runner-hold.ts). Never starts a runner.
if (CLI.kind === 'stop') {
  const { runStopCommand } = await import('./runner-hold');
  const { runnerSocketPath: socketPathFor } = await import('./runner-socket');
  const r = await runStopCommand({ yes: CLI.yes, abort: CLI.abort }, { configFile: CONFIG_FILE, socketPath: socketPathFor(BUILDD_DIR) });
  if (r.stdout) console.log(r.stdout);
  if (r.stderr) console.error(r.stderr);
  process.exit(r.code);
}

// `buildd slots [<n>] [--pause|--abort] [--yes]`: how many agents the runner
// on this machine runs at once (runner-slots.ts, R-43..R-46). With none
// running it saves N for the next start. Never starts a runner.
if (CLI.kind === 'slots') {
  const { runSlotsCommand } = await import('./runner-slots');
  const { runnerSocketPath: socketPathFor } = await import('./runner-socket');
  const r = await runSlotsCommand(CLI.cmd, { configFile: CONFIG_FILE, socketPath: socketPathFor(BUILDD_DIR) });
  if (r.stdout) console.log(r.stdout);
  if (r.stderr) console.error(r.stderr);
  process.exit(r.code);
}

// `buildd logins [<mode>]`: how this runner's own logins share its slots (runner-logins.ts).
if (CLI.kind === 'logins') {
  const { runLoginsCommand } = await import('./runner-logins');
  const { runnerSocketPath: socketPathFor } = await import('./runner-socket');
  const r = await runLoginsCommand(CLI.cmd, { configFile: CONFIG_FILE, socketPath: socketPathFor(BUILDD_DIR) });
  if (r.stdout) console.log(r.stdout);
  if (r.stderr) console.error(r.stderr);
  process.exit(r.code);
}

// `buildd budget reset`: probe a held provider wall now and clear it when the
// probe passes (budget-wall-probe.ts). Asks the running runner; never starts one.
if (CLI.kind === 'budget-reset') {
  const { runnerSocketPath: socketPathFor } = await import('./runner-socket');
  const { RUNNER_SOCKET_TIMEOUT_MS } = await import('./runner-hold');
  try {
    const res = await fetch('http://localhost/api/budget/probe', {
      unix: socketPathFor(BUILDD_DIR), method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
      signal: AbortSignal.timeout(Math.max(RUNNER_SOCKET_TIMEOUT_MS, 150_000)),
    } as RequestInit);
    const b = await res.json().catch(() => ({})) as { message?: string; error?: string };
    if (res.ok) { console.log(b.message ?? 'Probed.'); process.exit(0); }
    console.error(b.error ?? `The runner refused (HTTP ${res.status}).`);
  } catch (err) {
    console.error(`No runner answered on this machine (${(err as Error)?.message ?? err}).`);
  }
  process.exit(1);
}

// `buildd web`: open the running runner's web UI, or say in one line how to
// turn it on. It never starts or restarts a runner (runner-web.ts).
if (CLI.kind === 'web') {
  const { runWebCommand } = await import('./runner-web');
  const { runnerSocketPath: socketPathFor } = await import('./runner-socket');
  process.exit(await runWebCommand({ socketPath: socketPathFor(BUILDD_DIR) }));
}

// `buildd acp`: this runner as an ACP agent on stdio (acp/main.ts). Current
// launchers exec acp/main.ts themselves; this path serves `bun src/index.ts acp`
// and older launchers, refusing the case where their loop took stdin away.
if (CLI.kind === 'acp') {
  const refusal = acpLauncherRefusal(process.env, !!process.stdin.isTTY);
  if (refusal) {
    console.error(refusal);
    process.exit(EXIT_CLI_USAGE);
  }
  const { runAcp } = await import('./acp/main');
  const { runnerSocketPath: socketPathFor } = await import('./runner-socket');
  await runAcp({ socketPath: socketPathFor(BUILDD_DIR), version: PKG_VERSION, builddHome: BUILDD_DIR });
  process.exit(0);
}

// `buildd wsl install [--distro <name>]`: Windows only. Asks before installing
// WSL and Ubuntu, then runs the Linux installer inside the distribution
// (wsl-setup.ts). Never starts a runner here.
if (CLI.kind === 'wsl-install') {
  const { installWsl, realWslCommand, realWslInteractive } = await import('./wsl-setup');
  const { terminalConfirm } = await import('./runner-hold');
  const { release } = await import('os');
  process.exit(await installWsl(CLI.distro ?? undefined, {
    platform: process.platform, release: release(),
    run: realWslCommand, runInteractive: realWslInteractive,
    confirm: terminalConfirm(), out: line => console.log(line),
  }));
}

// --version: print and exit. Deliberately after every static import above, so a
// zero exit also proves the runner's whole module graph loads (the installer
// smoke test relies on that).
if (process.argv.includes('--version') || process.argv[2] === 'version') {
  console.log(`buildd runner ${PKG_VERSION}`);
  process.exit(0);
}

// --doctor: run diagnostics and exit
if (process.argv.includes('--doctor')) {
  const doctor = await import('./doctor');
  const doFix = process.argv.includes('--fix');

  // Find the runner the way `buildd top` does: through its socket.
  const { probeRunnerSocket: probe, runnerSocketPath: socketPathFor, runnerProcessFromProbe } = await import('./runner-socket');
  const socketPath = socketPathFor(BUILDD_DIR);
  // The local model server, looked at from here: whether this runner is the
  // pinned relay host is only known inside the running runner (its /api/doctor).
  const { LocalModelServer, resolveLocalModelServer } = await import('./local-model-server');
  const localTarget = resolveLocalModelServer(process.env);
  const localServer = localTarget ? new LocalModelServer({ origin: localTarget.origin }) : null;
  await localServer?.probe();
  const localModels = doctor.checkLocalModels({ enabled: !!localTarget, advert: localServer?.advert() ?? null, host: null });
  const report = doctor.runDiagnostics({ localModels, runnerProcess: runnerProcessFromProbe(await probe(socketPath), socketPath, doctor.isRunnerNeverStarted()) });

  const RED = '\x1b[31m';
  const GREEN = '\x1b[32m';
  const YELLOW = '\x1b[33m';
  const DIM = '\x1b[2m';
  const BOLD = '\x1b[1m';
  const RESET = '\x1b[0m';

  const icon = (s: string) => s === 'ok' ? `${GREEN}✓${RESET}` : s === 'warn' ? `${YELLOW}!${RESET}` : `${RED}✗${RESET}`;

  console.log(`\n${BOLD}buildd doctor${RESET}  ${DIM}${report.timestamp}${RESET}\n`);
  for (const c of report.checks) {
    const fixTag = c.fixable ? ` ${DIM}[fixable]${RESET}` : '';
    console.log(`  ${icon(c.status)} ${c.name}  ${DIM}${c.message}${RESET}${fixTag}`);
    // The steps for what is wrong, e.g. the sandbox check's platform remediation.
    if (c.status !== 'ok' && c.detail) {
      for (const line of c.detail.split('\n')) console.log(`      ${DIM}${line}${RESET}`);
    }
  }
  console.log(`\n  ${GREEN}${report.summary.ok} ok${RESET}  ${YELLOW}${report.summary.warn} warn${RESET}  ${RED}${report.summary.error} error${RESET}\n`);

  if (doFix) {
    const fixResults = doctor.autoFix(report);
    if (fixResults.length > 0) {
      console.log(`${BOLD}Auto-fixes:${RESET}\n`);
      for (const f of fixResults) {
        console.log(`  ${f.success ? `${GREEN}✓${RESET}` : `${RED}✗${RESET}`} ${f.check}  ${DIM}${f.message}${RESET}`);
      }
      console.log('');
    }
  } else if (report.summary.error > 0 || report.summary.warn > 0) {
    console.log(`${DIM}Run with --fix to auto-repair fixable issues${RESET}\n`);
  }

  process.exit(report.summary.error > 0 ? 1 : 0);
}

// `env verify` (or --env-verify): prove the current repo is runnable, then exit.
// Backs the reliable-env-provisioning design — same contract the runner's
// provision phase will use, exposed as a CLI for CI and humans on a fresh clone.
if (
  process.argv.includes('--env-verify') ||
  (process.argv[2] === 'env' && process.argv[3] === 'verify')
) {
  const { runEnvVerify, formatReport, reportToJson } = await import('./env-verify');
  const root = process.env.BUILDD_ENV_ROOT || process.cwd();
  const report = await runEnvVerify({ root });
  console.log(process.argv.includes('--json') ? reportToJson(report) : formatReport(report));
  process.exit(report.ok ? 0 : 1);
}

// `--once --task <id>` (run-once.ts): run one task and exit. Argument errors
// exit here; the run itself is dispatched once the config is built, below.
const ONCE_ARGS = parseOnceArgs(process.argv);
if (ONCE_ARGS.once && 'error' in ONCE_ARGS) {
  console.error(`${ONCE_ARGS.error}\n\n${ONCE_USAGE}`);
  process.exit(EXIT_USAGE);
}
const ONCE_RUN = ONCE_ARGS.once && 'taskId' in ONCE_ARGS ? ONCE_ARGS : null;
// Non-null (possibly '') in every --once mode: a resume may not name its task.
const ONCE_TASK_ID = ONCE_RUN ? ONCE_RUN.taskId : null;

// --debug flag: opt-in to HTTP server + debug UI (default: headless)
// Also enabled when PORT env var is explicitly set, since headless mode never uses a port.
// Never in --once mode: there is no UI server to point at.
const DEBUG_MODE = ONCE_TASK_ID === null && (process.argv.includes('--debug') || !!process.env.PORT);

// The local UI server listens on loopback unless BUILDD_UI_BIND names another
// interface (e.g. a Tailscale address for remote viewing).
const BIND_HOST = resolveBindHost(process.env as Record<string, string | undefined>);
const BIND_IS_LOOPBACK = isLoopbackAddress(BIND_HOST) || BIND_HOST === 'localhost';

// ── One runner per machine (runner-socket.ts) ───────────────────────────────
// Before anything with side effects (worker restore, Pusher, the broker, the
// claim loop): if a runner already answers on this home's socket, start
// nothing. Then claim the socket straight away, so a second start that races
// this one finds it. Until the request handler below exists the socket answers
// only GET /api/runner; everything else gets 503 "starting".
// --once is a one-shot task run (cloud and run-once) and neither probes nor
// serves the socket.
const RUNNER_SOCKET = runnerSocketPath(BUILDD_DIR);
const RUNNER_STARTED_AT = new Date().toISOString();
let socketHandler: ((req: Request) => Promise<Response>) | null = null;

function runnerIdentity(): RunnerIdentity {
  return {
    pid: process.pid,
    version: PKG_VERSION,
    startedAt: RUNNER_STARTED_AT,
    socket: RUNNER_SOCKET,
    httpPort: DEBUG_MODE ? PORT : null,
  };
}

function exitAlreadyRunning(decision: { code: number; message: string; stream: 'stdout' | 'stderr' }): never {
  (decision.stream === 'stdout' ? console.log : console.error)(decision.message);
  process.exit(decision.code);
}

/** Open `buildd top` on the runner holding the socket, then exit with its code. */
async function attachTop(missionId: string | null, notice?: string, workspace: string | null = null, team: string | null = null): Promise<never> {
  const { runTop, devBuildFromEnv } = await import('./top/run');
  const build = devBuildFromEnv(process.env);
  process.exit(await runTop({ socketPath: RUNNER_SOCKET, missionId, workspace, team, notice: notice ?? build?.notice, build }));
}

// `buildd top`: watch the runner already running on this machine. Never starts one.
if (CLI.kind === 'top') {
  if (CLI.frame) {
    // Hidden: one frame on stdout, read-only (top/frame.ts).
    const { runFrameOnce } = await import('./top/frame');
    const { devBuildFromEnv } = await import('./top/run');
    process.exit(await runFrameOnce({ socketPath: RUNNER_SOCKET, missionId: CLI.missionId, workspace: CLI.workspace, team: CLI.team, ...CLI.frame, build: devBuildFromEnv(process.env) }));
  }
  await attachTop(CLI.missionId, undefined, CLI.workspace, CLI.team);
}

let runnerSocket: RunnerSocketServer | null = null;
if (ONCE_TASK_ID === null) {
  const foreground = process.argv.includes('--foreground');
  // `top` needs both ends of the terminal (raw keys in, frames out).
  const isTTY = !!process.stdout.isTTY && !!process.stdin.isTTY;
  const { decision } = await checkSingleInstance({ socketPath: RUNNER_SOCKET, isTTY, foreground, log: (m) => console.log(m) });
  if (decision.action === 'exit') exitAlreadyRunning(decision);
  if (decision.action === 'attach') await attachTop(null, decision.message);
  try {
    mkdirSync(BUILDD_DIR, { recursive: true });
    runnerSocket = serveRunnerSocket(RUNNER_SOCKET, (req) => {
      if (new URL(req.url).pathname === '/api/runner' && req.method === 'GET') {
        return Response.json(runnerIdentity());
      }
      return socketHandler ? socketHandler(req) : Response.json({ error: 'starting' }, { status: 503 });
    }, {
      error: (err) => localServerError(err),
      // Manual update runs git + install + a health probe, minutes by design.
      noDeadline: (req) => new URL(req.url).pathname === '/api/update',
    });
  } catch (err: any) {
    // Lost a race with another start that bound first: that one is the runner.
    // serveRunnerSocket never unlinks an existing file, so the bind fails here
    // rather than stealing the other runner's socket.
    const again = decideStart({ probe: await probeRunnerSocket(RUNNER_SOCKET), isTTY, foreground, socketPath: RUNNER_SOCKET });
    if (again.action === 'attach') await attachTop(null, again.message);
    if (again.action === 'exit') exitAlreadyRunning(again);
    console.warn(`[runner-socket] could not serve ${RUNNER_SOCKET} (${err?.message ?? err}); continuing without it — buildd top will not find this runner`);
  }
}

// Non-blocking git command helper using Bun.spawn
async function gitAsync(args: string[], cwd = BUILDD_DIR, timeout = 10_000): Promise<string> {
  const proc = Bun.spawn(['git', ...args], { cwd, stdout: 'pipe', stderr: 'pipe' });
  const timeoutId = setTimeout(() => proc.kill(), timeout);
  try {
    const output = await new Response(proc.stdout).text();
    const exitCode = await proc.exited;
    clearTimeout(timeoutId);
    if (exitCode !== 0) {
      const stderr = await new Response(proc.stderr).text();
      throw new Error(`git ${args[0]} failed (exit ${exitCode}): ${stderr.trim()}`);
    }
    return output.trim();
  } catch (err) {
    clearTimeout(timeoutId);
    throw err;
  }
}

// Lazy-initialized git commit — populated asynchronously on startup
let _currentCommit: string | null = null;
async function initCurrentCommit(): Promise<void> {
  try { _currentCommit = await gitAsync(['rev-parse', 'HEAD']); } catch { /* non-fatal */ }
}

function getCurrentCommit(): string | null { return _currentCommit; }

// Compare two commit SHAs — an update is available when they differ

// True when the local install is a shallow clone (`git clone --depth 1`).
// A shallow history can make `git log fromCommit..toCommit` return an empty
// range for reasons that have nothing to do with the release content, so an
// empty changelog is only trustworthy on a non-shallow repo.
async function isShallowRepo(): Promise<boolean> {
  try {
    return (await gitAsync(['rev-parse', '--is-shallow-repository'], BUILDD_DIR, 5000)) === 'true';
  } catch {
    return false;
  }
}

// Get changelog between two commits (for release notes). `reliable` is false
// when an empty result can't be trusted to mean "no runner changes" — see
// isShallowRepo above; callers must not gate update-availability on an
// unreliable empty changelog (that's the mechanism behind a runner silently
// never picking up new releases).
async function getChangelog(fromCommit: string, toCommit: string): Promise<{ entries: string[]; reliable: boolean }> {
  try {
    // Fetch first so the target commit exists locally
    await gitAsync(['fetch', 'origin', BRANCH], BUILDD_DIR, 30_000).catch(() => {});
    const log = await gitAsync(['log', '--oneline', '--no-merges', `${fromCommit}..${toCommit}`], BUILDD_DIR, 5000);
    const entries = log.split('\n').filter(Boolean).slice(0, 15); // Cap at 15 entries
    if (entries.length > 0) return { entries, reliable: true };
    const shallow = await isShallowRepo();
    return { entries: [], reliable: !shallow };
  } catch { return { entries: [], reliable: false }; }
}

// Check if the working tree has uncommitted tracked-file changes.
// Uses --untracked-files=no so runtime artifacts (config.json, history.db,
// workers/, roles/) never block an update — only real edits to tracked files do.
function isWorkingTreeClean(): boolean {
  return !hasTrackedChanges(BUILDD_DIR);
}

/**
 * Single writer for `updateState.updating`, so the "when did this start"
 * timestamp can never drift out of sync with the flag it describes. The
 * watchdog on the 60s tick reads both.
 */
function setUpdating(on: boolean): void {
  updateState.updating = on;
  updateState.updatingSince = on ? Date.now() : null;
}

// Parse project roots (supports ~/path, comma-separated, auto-discovery)
const projectRoots = parseProjectRoots(process.env.PROJECTS_ROOT);

// --once can run with no local checkouts: it clones on demand (run-once.ts).
if (projectRoots.length === 0 && ONCE_TASK_ID === null) {
  console.error('No valid project roots found. Set PROJECTS_ROOT env var (e.g., ~/projects,~/work)');
  process.exit(1);
}

// =============================================================================
// CONFIG MANAGEMENT
// =============================================================================
// Single source of truth: ~/.buildd/config.json
// Env vars (BUILDD_API_KEY, etc.) override for CI/Docker but are NOT recommended
// for normal use. The web UI handles API key setup via OAuth.
// =============================================================================

interface SavedConfig {
  apiKey?: string;
  serverless?: boolean;
  model?: string;
  maxConcurrent?: number; // Max concurrent workers (default: 3)
  slotsSetAt?: number; // Epoch ms of the last change of maxConcurrent (runner-slots.ts SlotsMeta)
  slotsOrigin?: string; // 'dashboard' | 'machine'
  slotsSetBy?: string | null;
  loginMode?: string; // How this runner's own logins share its slots (runner-logins.ts; default balanced)
  acceptRemoteTasks?: boolean; // Accept task assignments from dashboard (default: true)
  bypassPermissions?: boolean; // Bypass permission prompts (dangerous commands still blocked)
  openBrowser?: boolean; // Auto-open browser on startup
  builddServer?: string; // Server URL override
  localUiUrl?: string; // Direct access URL override (Tailscale IP, Coder subdomain, etc.)
  pusherKey?: string; // Pusher public key for realtime events
  pusherCluster?: string; // Pusher cluster (e.g. 'us2')
  pusherChannelPrefix?: string; // Channel prefix for environment isolation
  // LLM provider settings
  llmProvider?: LLMProvider; // 'anthropic' or 'openrouter'
  llmApiKey?: string; // Provider-specific API key (OpenRouter key, etc.)
  llmBaseUrl?: string; // Custom base URL
  maxTurns?: number; // Max turns per worker session (default: no limit)
}

/**
 * Retired: the task-scoped workspace-memory arm is now unconditional
 * behaviour, not a config knob. An operator's saved config left over from
 * before the retirement must not crash the runner — ignore it and log once
 * so the file can be cleaned up. (The env var equivalent is checked
 * separately, below, since it can be set with no config.json on disk.)
 */
function loadSavedConfig(): SavedConfig {
  try {
    if (existsSync(CONFIG_FILE)) {
      const data = JSON.parse(readFileSync(CONFIG_FILE, 'utf-8'));
      if (data.memoryDigestTaskScopedFraction !== undefined) {
        console.warn('[config] memoryDigestTaskScopedFraction is retired and ignored — the task-scoped workspace-memory block is now always on. Remove it from config.json.');
      }
      return {
        apiKey: data.apiKey?.trim(), // Always trim to avoid whitespace issues
        serverless: data.serverless,
        model: data.model,
        maxConcurrent: data.maxConcurrent,
        slotsSetAt: data.slotsSetAt,
        slotsOrigin: data.slotsOrigin,
        slotsSetBy: data.slotsSetBy,
        loginMode: data.loginMode,
        acceptRemoteTasks: data.acceptRemoteTasks,
        bypassPermissions: data.bypassPermissions,
        openBrowser: data.openBrowser,
        builddServer: data.builddServer,
        localUiUrl: data.localUiUrl,
        pusherKey: data.pusherKey,
        pusherCluster: data.pusherCluster,
        pusherChannelPrefix: data.pusherChannelPrefix,
        llmProvider: data.llmProvider,
        llmApiKey: data.llmApiKey,
        llmBaseUrl: data.llmBaseUrl,
        maxTurns: data.maxTurns,
      };
    }
  } catch (err) {
    console.error('Failed to load config:', err);
  }
  return {};
}


// Prompt user for yes/no input
async function promptYesNo(question: string): Promise<boolean> {
  process.stdout.write(`${question} [y/n]: `);

  return new Promise((resolve) => {
    const onData = (data: Buffer) => {
      const input = data.toString().trim().toLowerCase();
      if (input === 'y' || input === 'yes') {
        process.stdin.removeListener('data', onData);
        process.stdin.pause();
        resolve(true);
      } else if (input === 'n' || input === 'no') {
        process.stdin.removeListener('data', onData);
        process.stdin.pause();
        resolve(false);
      } else {
        process.stdout.write('Please enter y or n: ');
      }
    };

    process.stdin.resume();
    process.stdin.on('data', onData);
  });
}

function saveConfig(data: Partial<SavedConfig>) {
  try {
    // Merge with existing, but don't recursively call loadSavedConfig
    let existing: SavedConfig = {};
    if (existsSync(CONFIG_FILE)) {
      try {
        existing = JSON.parse(readFileSync(CONFIG_FILE, 'utf-8'));
      } catch { /* ignore */ }
    }
    const merged = { ...existing, ...data };
    // Clean up: remove empty/null values
    if (!merged.apiKey) delete merged.apiKey;
    // config.json holds a plaintext bld_* API key -- 0600, like codex-auth.ts does
    // for its auth.json.
    writeSecretJsonFile(CONFIG_FILE, merged);
    console.log(`Config saved to ${CONFIG_FILE}`);
  } catch (err) {
    console.error('Failed to save config:', err);
  }
}

// Load config with clear priority logging
const savedConfig = loadSavedConfig();
if (process.env.BUILDD_MEMORY_DIGEST_TASK_SCOPED_FRACTION !== undefined) {
  console.warn('[config] BUILDD_MEMORY_DIGEST_TASK_SCOPED_FRACTION is retired and ignored — the task-scoped workspace-memory block is now always on.');
}
const envApiKey = process.env.BUILDD_API_KEY?.trim();

// Determine API key source
let apiKeySource: 'env' | 'config' | 'none' = 'none';
let resolvedApiKey = '';
if (envApiKey) {
  resolvedApiKey = envApiKey;
  apiKeySource = 'env';
} else if (savedConfig.apiKey) {
  resolvedApiKey = savedConfig.apiKey;
  apiKeySource = 'config';
}

// Log config source clearly
console.log('');
console.log('Config:');
console.log(`  File: ${CONFIG_FILE}`);
if (apiKeySource === 'env') {
  console.log(`  API Key: from BUILDD_API_KEY env var (${resolvedApiKey.slice(0, 10)}...${resolvedApiKey.slice(-4)})`);
  console.log('  Note: Env var overrides config.json. Unset BUILDD_API_KEY to use saved config.');
} else if (apiKeySource === 'config') {
  console.log(`  API Key: from config.json (${resolvedApiKey.slice(0, 10)}...${resolvedApiKey.slice(-4)})`);
} else {
  console.log('  API Key: not configured');
}
console.log(`  Serverless: ${savedConfig.serverless || false}`);
console.log('');

// Repos cache
interface CachedRepo {
  path: string;
  remoteUrl: string | null;
  normalizedUrl: string | null;
}

let cachedRepos: CachedRepo[] | null = null;

function loadReposCache(): CachedRepo[] | null {
  try {
    if (existsSync(REPOS_CACHE_FILE)) {
      const data = JSON.parse(readFileSync(REPOS_CACHE_FILE, 'utf-8'));
      if (data.repos && Array.isArray(data.repos)) {
        console.log(`Loaded ${data.repos.length} repos from cache`);
        return data.repos;
      }
    }
  } catch {
    // Ignore
  }
  return null;
}

function saveReposCache(repos: CachedRepo[]) {
  try {
    const dir = BUILDD_DIR;
    if (!existsSync(dir)) {
      const { mkdirSync } = require('fs');
      mkdirSync(dir, { recursive: true });
    }
    writeFileSync(REPOS_CACHE_FILE, JSON.stringify({ repos, updatedAt: Date.now() }, null, 2));
    console.log(`Saved ${repos.length} repos to cache`);
  } catch (err) {
    console.error('Failed to save repos cache:', err);
  }
}

// Extract owner from normalized URL (e.g. "owner/repo" -> "owner")
function getOwnerFromUrl(normalizedUrl: string | null): string | null {
  if (!normalizedUrl) return null;
  const parts = normalizedUrl.split('/');
  return parts.length >= 2 ? parts[0] : null;
}

// Extract repo name from normalized URL (e.g. "owner/repo" -> "repo")
function getRepoNameFromUrl(normalizedUrl: string | null): string | null {
  if (!normalizedUrl) return null;
  const parts = normalizedUrl.split('/');
  return parts.length >= 2 ? parts[1] : null;
}

let reposLoadedFromCache = false;

async function getRepos(forceRescan = false): Promise<CachedRepo[]> {
  if (!forceRescan && cachedRepos) {
    return cachedRepos;
  }

  if (!forceRescan) {
    const cached = loadReposCache();
    if (cached) {
      cachedRepos = cached;
      reposLoadedFromCache = true;
      return cached;
    }
  }

  // Scan fresh (async: the scan runs git in every directory under the roots)
  console.log('Scanning for git repositories...');
  const scanned = await resolver.scanGitRepos({ maxAgeMs: forceRescan ? 0 : undefined });
  cachedRepos = scanned;
  reposLoadedFromCache = false;
  saveReposCache(scanned);
  return scanned;
}

// Auto-detect Tailscale IPv4 (runs once at startup, fails silently)
function detectTailscaleIp(): string | null {
  try {
    const result = Bun.spawnSync(['tailscale', 'ip', '-4']);
    if (result.exitCode === 0) {
      const ip = new TextDecoder().decode(result.stdout).trim();
      if (ip && /^\d+\.\d+\.\d+\.\d+$/.test(ip)) return ip;
    }
  } catch {
    // tailscale not installed or not running — that's fine
  }
  return null;
}

// Resolve localUiUrl: env var > config.json > Tailscale auto-detect > localhost
// In headless mode (no --debug), returns a sentinel for heartbeat identification only
function resolveLocalUiUrl(): string {
  if (!DEBUG_MODE) {
    // Headless sentinel — unique per host, used as heartbeat upsert key only.
    // Inside WSL it is `headless://<hostname>-wsl`, apart from a Windows runner
    // on this machine (spec a0b82b5d R-22); say so once (R-26).
    const notice = wslIdentityNotice({ builddHome: BUILDD_DIR });
    if (notice) console.log(`  ${notice}`);
    return headlessRunnerKey();
  }
  if (process.env.LOCAL_UI_URL) return process.env.LOCAL_UI_URL;
  if (savedConfig.localUiUrl) return savedConfig.localUiUrl;
  if (BIND_IS_LOOPBACK) return `http://localhost:${PORT}`;
  const tsIp = detectTailscaleIp();
  if (tsIp) {
    console.log(`  Tailscale IP detected: ${tsIp}`);
    return `http://${tsIp}:${PORT}`;
  }
  return `http://localhost:${PORT}`;
}

const resolvedLocalUiUrl = resolveLocalUiUrl();

// Build LLM provider config
function buildProviderConfig(): ProviderConfig | undefined {
  const provider = (process.env.LLM_PROVIDER || savedConfig.llmProvider || 'anthropic') as LLMProvider;
  if (provider === 'anthropic') {
    // Default Anthropic - no special config needed (uses ANTHROPIC_API_KEY or Claude OAuth)
    return undefined;
  }

  // OpenRouter or custom provider
  return {
    provider,
    apiKey: process.env.LLM_API_KEY || savedConfig.llmApiKey,
    baseUrl: process.env.LLM_BASE_URL || savedConfig.llmBaseUrl ||
      (provider === 'openrouter' ? 'https://openrouter.ai/api' : undefined),
  };
}

// Slots saved in config.json; 0 is a real setting (claims nothing, spec 97b1bd0b R-18), so not `||`.
const savedSlots = typeof savedConfig.maxConcurrent === 'number' && Number.isInteger(savedConfig.maxConcurrent) && savedConfig.maxConcurrent >= 0 ? savedConfig.maxConcurrent : null;

// Build runtime config
const config: LocalUIConfig = {
  projectRoots, // All roots
  builddServer: resolveBuilddServer({ env: process.env, saved: savedConfig.builddServer }),
  apiKey: resolvedApiKey,
  maxConcurrent: savedSlots ?? parseInt(process.env.MAX_CONCURRENT || '3'),
  // Who set it and when, so the heartbeat can say and the later change wins (spec 34a48877 R-21).
  slotsChangedAt: savedSlots !== null && typeof savedConfig.slotsSetAt === 'number' ? savedConfig.slotsSetAt : undefined,
  slotsOrigin: savedConfig.slotsOrigin === 'dashboard' ? 'dashboard' : savedConfig.slotsSetAt ? 'machine' : undefined,
  slotsSetBy: savedConfig.slotsSetBy ?? null,
  slotsConfigFile: CONFIG_FILE,
  // How this runner's own logins share its slots (spec 34a48877 R-14).
  loginMode: parseLoginMode(savedConfig.loginMode) ?? DEFAULT_LOGIN_MODE,
  model: process.env.MODEL || savedConfig.model || bundledTierEntry('standard').model,
  // LLM provider (OpenRouter, etc.)
  llmProvider: buildProviderConfig(),
  localModel: resolveLocalModelEndpoint(process.env),
  // Serverless only if no API key configured
  serverless: resolvedApiKey ? false : (savedConfig.serverless || false),
  // Direct access URL (auto-detected or explicit override)
  localUiUrl: resolvedLocalUiUrl,
  // Pusher config for command relay from server
  pusherKey: process.env.PUSHER_KEY || process.env.NEXT_PUBLIC_PUSHER_KEY || savedConfig.pusherKey,
  pusherCluster: process.env.PUSHER_CLUSTER || process.env.NEXT_PUBLIC_PUSHER_CLUSTER || savedConfig.pusherCluster,
  pusherChannelPrefix: process.env.PUSHER_CHANNEL_PREFIX || savedConfig.pusherChannelPrefix || '',
  // Accept remote task assignments (default: true)
  acceptRemoteTasks: savedConfig.acceptRemoteTasks !== false,
  // Bypass permission prompts (default: false)
  bypassPermissions: savedConfig.bypassPermissions || false,
  // Max turns per worker session
  maxTurns: savedConfig.maxTurns,
  // Tier 3 structural isolation root (opt-in via env var)
  workspaceIsolationRoot: process.env.BUILDD_WORKSPACE_ISOLATION_ROOT || undefined,
};

const resolver = createWorkspaceResolver(projectRoots, config.workspaceIsolationRoot);

// --once: everything below this point is the long-running runner (UI server,
// claim loop, Pusher assignment, self-updater, update canary/drain, worktree
// sweeps). Hand off before any of it starts.
if (ONCE_RUN) {
  // The run leaves its pid and exit code on disk so a restarted cloud agent
  // can re-attach (run-attach.ts). The park and attach helpers are not runs.
  const isRun = !ONCE_RUN.parkOrphanWorkerId && !ONCE_RUN.attachOrphanWorkerId;
  const recordTask = ONCE_RUN.taskId || ONCE_RUN.resumeWorkerId || '';
  if (isRun) await (await import('./run-attach')).recordRunStart(BUILDD_DIR, recordTask);
  const code = await runOnceFromCli({
    taskId: ONCE_RUN.taskId,
    resumeWorkerId: ONCE_RUN.resumeWorkerId,
    parkOrphanWorkerId: ONCE_RUN.parkOrphanWorkerId,
    attachOrphanWorkerId: ONCE_RUN.attachOrphanWorkerId,
    config,
    resolver,
    builddHome: BUILDD_DIR,
    host: runnerHostName(),
    env: process.env as Record<string, string | undefined>,
  });
  if (isRun) await (await import('./run-attach')).recordRunExit(BUILDD_DIR, recordTask, code);
  process.exit(code);
}

// Crash recovery: role/skill text a previous runner process left on disk (a
// session that never reached its cleanup) plus the persistent caches older
// runner versions kept. Sessions of another live runner are left alone.
{
  const swept = sweepStaleSessionPromptFiles();
  const n = swept.sessions.length + swept.legacy.length;
  if (n > 0) console.log(`[session-prompts] Removed ${n} leftover role/skill dir(s) from earlier runs`);
}

// A person's hold (`buildd hold`, runner-hold.ts), read from config.json so a
// restart of any kind keeps it. `--once` runs one named task and has none.
//
// Set up BEFORE any WorkerManager: its constructor sends a heartbeat and, via
// Pusher setup, runs a startup claim poll at once. With no hold store yet that
// poll read "not held" and told the server `hold: null`, so a runner restarted
// on hold (an auto-update included) started new agents (task 7d42431c).
const runnerHold = ONCE_TASK_ID === null ? initRunnerHold({ configFile: CONFIG_FILE }) : null;
if (runnerHold?.isHeld()) {
  const h = runnerHold.current()!;
  console.log(`[runner-hold] Started on hold since ${h.since}${h.until ? `, until ${h.until}` : ''}: nothing new starts until buildd resume`);
}

// The self-update drain (update-drain.ts), set up BEFORE any WorkerManager for
// the same reason as the hold above: the constructor's startup claim poll
// consults it. A fresh start claims nothing until the first version answer
// says whether an update waits (setLatestCommit), or for the boot hold's bound,
// so it never starts work on the old build only to pause it a minute later.
const updateDrain = initUpdateDrain();

// `buildd-acp` on the PATH for ACP clients (T3 Code): see acp/shim.ts. Best
// effort: a read-only home must not stop the runner.
try {
  if (ensureAcpShim({ installDir: BUILDD_DIR }) === 'written') console.log('[acp] wrote ~/.local/bin/buildd-acp');
} catch (err) {
  console.warn(`[acp] could not write ~/.local/bin/buildd-acp: ${(err as Error)?.message ?? err}`);
}
if (config.apiKey && ONCE_TASK_ID === null && !isAutoUpdateDisabled()) {
  updateDrain.holdForBoot(Date.now());
  if (!restartLauncherKnown()) console.warn(`[update] ${NO_LAUNCHER_WARNING}`);
}

// Initialize clients (null if no API key - will show setup UI)
let buildd: BuilddClient | null = config.apiKey ? new BuilddClient(config) : null;
let workerManager: WorkerManager | null = config.apiKey ? new WorkerManager(config, resolver) : null;

// Every claimable workspace as a T3 Code project, cloned if need be: see
// t3-projects.ts. Reads `buildd` at each pass, so a later login takes effect.
const t3Bin = findT3Binary();
if (t3Bin && process.env.BUILDD_T3_PROJECTS !== 'off' && process.platform !== 'win32'
  && ONCE_TASK_ID === null && !config.serverless && !isCloudExecutor(process.env)
  && !config.workspaceIsolationRoot && projectRoots.length > 0) {
  const t3Sync = createT3ProjectSync({
    listWorkspaces: async () => (buildd ? await buildd.listWorkspaces() : []),
    findLocal: async (ws) => (await resolver.resolveExisting?.(ws)) ?? null,
    cloneInto: (url, path) => cloneIntoPlace(url, path),
    addProject: (path, title) => t3AddProject(t3Bin, path, title),
    pathExists: existsSync,
    rescan: async () => { cachedRepos = null; await resolver.scanGitRepos({ maxAgeMs: 0 }); },
    log: (m) => console.log(m),
    now: Date.now,
  }, { root: projectRoots[0] });
  const runT3Sync = () => { void t3Sync.run().catch((err) => console.warn(`[t3-projects] ${(err as Error)?.message ?? err}`)); };
  setTimeout(runT3Sync, T3_SYNC_FIRST_DELAY_MS).unref?.();
  setInterval(runT3Sync, T3_SYNC_INTERVAL_MS).unref?.();
}

runnerHold?.onChange((hold) => {
  // top's header, and the server, learn at once; a lifted hold claims straight away.
  broadcast({ type: 'runner_hold', hold });
  const wm = workerManager;
  if (!wm) return;
  void wm.sendHeartbeatNow().catch(() => {}).then(async () => {
    if (hold) return;
    wm.resetRefusalBackoff();
    // Agents a stop or restart paused while held continue now (R-37).
    await wm.continueRestoredAgents().catch(() => {});
    wm.claimPendingTasks().catch(() => {});
  });
});

/** Agents the hold lets finish: the busy ones, the same count top's header uses. */
function liveAgentCount(): number {
  return (workerManager?.getWorkers() ?? []).filter((w: LocalWorker) => w.status === 'working' || w.status === 'stale').length;
}

// Offline outbox for queuing failed mutations (not used in permanent serverless)
const outbox = new Outbox();

// Initialize history store (SQLite-backed session history)
try { initHistory(); } catch (err) { console.error('History store init failed:', err); }

// Auto-update state
interface UpdateState {
  currentCommit: string | null;
  latestCommit: string | null;
  updateAvailable: boolean;
  updating: boolean;
  changelog: string[];
  lastIdleAt: number | null; // Timestamp when workers last became idle
  autoUpdateRetries: number; // Prevent infinite retry loops
  /**
   * Which commit `autoUpdateRetries` was spent against, so a newer release
   * refills the budget. Keying it to a state transition instead is what made
   * three failures disable auto-update permanently — see hasAutoUpdateBudget.
   */
  autoUpdateRetriesCommit: string | null;
  /**
   * When `updating` was last set true, so a hang can be distinguished from a
   * slow update. See isUpdateStuck — `updating` gates both the auto-updater
   * and the drift check, so a flag stuck true silences both.
   */
  updatingSince: number | null;
}

const updateState: UpdateState = {
  currentCommit: null, // Populated async on startup
  latestCommit: null,
  updateAvailable: false,
  updating: false,
  changelog: [],
  lastIdleAt: Date.now(),
  autoUpdateRetries: 0,
  autoUpdateRetriesCommit: null,
  updatingSince: null,
};

/**
 * Targets this process has already proven it cannot make progress on — either
 * unreachable from the tracked branch, or reached without HEAD moving.
 *
 * In-process and keyed on the SHA, because a plain retry counter cannot hold
 * the line: `hasAutoUpdateBudget` re-arms on every change of the advertised
 * commit by design, and the advertised commit follows a moving branch.
 *
 * Cleared only when something real has happened: an operator hitting a manual
 * update endpoint, or the commit actually moving — which within one process can
 * only happen via a restart, and a restart starts from an empty set anyway.
 * Nothing else may clear it, or the loop it prevents comes back.
 */
const skippedUpdateTargets = new Set<string>();

/**
 * Give up on `sha` and stop advertising it. Called on every not-a-success exit
 * from an update attempt, so the next tick does not simply try again.
 */
function abandonUpdateTarget(sha: string | null): void {
  if (sha) skippedUpdateTargets.add(sha);
  updateState.updateAvailable = false;
  updateState.changelog = [];
}

// Kick off async commit resolution (non-blocking)
initCurrentCommit().then(() => {
  updateState.currentCommit = getCurrentCommit();
});

/** What the heartbeat says about an update in progress (spec 47c97f48, R-5), or null. */
function updateDrainReport() {
  const paused = workerManager?.pausedForUpdate() ?? [];
  const drain = getUpdateDrain();
  const open = drain?.snapshot({ targetVersion: updateState.latestCommit?.slice(0, 7) ?? null, paused });
  return open ?? resumingSnapshot(paused, Date.now(), `v${PKG_VERSION}`);
}

// Registered once so workers.ts can read a live snapshot on every heartbeat
// tick without a circular import — see setRunnerUpdateSnapshotProvider's doc.
setRunnerUpdateSnapshotProvider((): RunnerUpdateSnapshot => {
  const diskCommit = getDiskCommit();
  return {
    currentCommit: updateState.currentCommit,
    diskCommit,
    commitDrift: hasCommitDrift(diskCommit, updateState.currentCommit),
    updating: updateState.updating,
    updateAvailable: updateState.updateAvailable,
    // R-5: "updating", with the target and the agents paused for it, while a
    // drain is open, while it applies, and after the restart until they continue.
    updateDrain: updateDrainReport(),
    trackedBranch: TRACKED_BRANCH,
  };
});

// =============================================================================
// POST-UPDATE CANARY (update-canary.ts)
// =============================================================================
// Boot is where an update is detected: a different commit than the last boot
// puts the runner on probation with the previous commit as rollback target,
// whichever path moved the tree. The persisted skip latch is seeded into the
// same set every update path already consults, so a rolled-back SHA is never
// re-applied; a newer advertised SHA is not in it and goes through normally.
const updateCanary = initUpdateCanary();
updateCanary.boot(getDiskCommit());
{
  const skipped = updateCanary.skippedCommit();
  if (skipped) {
    skippedUpdateTargets.add(skipped);
    console.warn(`[update-canary] ${skipped.slice(0, 7)} was rolled back after a deterministic role failure — it will not be re-applied`);
  }
}
if (!updateCanary.config.enabled) {
  console.log('[update-canary] BUILDD_UPDATE_CANARY is off — no post-update probation or automatic rollback.');
}
let canaryRollbackInFlight = false;
updateCanary.setTripHandler((trip) => {
  canaryRollbackInFlight = trip.rollback;
  void runCanaryTrip(updateCanary, trip, {
    emit: (event) => {
      broadcast(event);
      workerManager?.sendHeartbeatNow().catch(() => {});
    },
    reportFriction: async (f) => {
      if (!buildd) return;
      await withTimeout(
        buildd.createTask({
          workspaceId: f.workspaceId,
          title: f.title,
          description: f.description,
          context: { frictionSignature: f.signature, frictionExcerpt: f.excerpt },
        }),
        15_000,
        null,
      );
    },
    // Running agents only: one paused for an update (R-8) waits for this very
    // rollback, and a parked one survives the restart as it is.
    waitForIdle: async () => {
      while (getDrainBlockingWorkers().length > 0) {
        await new Promise((r) => setTimeout(r, 5_000));
      }
    },
    rollbackTo: (sha) => rollbackTo(sha),
    setUpdating,
    restart: (reason) => {
      // The restarted process must be on the rolled-back code; the in-memory
      // skip set is rebuilt from the persisted latch above.
      skippedUpdateTargets.add(trip.badCommit);
      scheduleGracefulRestart(reason);
    },
  }).finally(() => { canaryRollbackInFlight = false; });
});

// Cached models from Anthropic API (auto-refreshes every hour)
let modelsCache: { models: { id: string; name: string }[]; fetchedAt: number } | null = null;
const MODELS_CACHE_TTL = 60 * 60 * 1000; // 1 hour
// Last-resort floor when NEITHER the keyed Anthropic endpoint NOR the public
// catalog (see `loadModelCatalog` below) can be read — no key, no network at
// all. It is hand-maintained, so it drifts on its own: it once listed neither
// Opus 5 nor Sonnet 5 while TIER_DEFAULTS pointed at both. `catalogOrFallback`
// is what keeps this from being the only source most runners ever see.
const FALLBACK_MODELS = [
  { id: 'claude-opus-5', name: 'Claude Opus 5' },
  { id: 'claude-sonnet-5', name: 'Claude Sonnet 5' },
  { id: 'claude-opus-4-8', name: 'Claude Opus 4.8' },
  { id: 'claude-opus-4-6', name: 'Claude Opus 4.6' },
  { id: 'claude-opus-4-5-20251101', name: 'Claude Opus 4.5' },
  { id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6' },
  { id: 'claude-sonnet-4-5-20250929', name: 'Claude Sonnet 4.5' },
  { id: 'claude-haiku-4-5-20251001', name: 'Claude Haiku 4.5' },
];

// Populated by `loadModelCatalog` (below), which every runner already fetches
// — no key, no DB — for cost math. Reusing it here means the picker list
// derives from the same live source instead of a second hand-maintained one.
let publicCatalogEntries: import('@buildd/core/model-catalog').CatalogEntry[] = [];

/** The live catalog's Anthropic models, newest first, or the static floor if it's empty. */
function catalogOrFallback(): { id: string; name: string }[] {
  const fromCatalog = publicCatalogEntries
    .filter((e) => e.provider === 'anthropic')
    .sort((a, b) => b.created - a.created)
    .map((e) => ({ id: e.id, name: e.displayName }));
  return fromCatalog.length > 0 ? fromCatalog : FALLBACK_MODELS;
}

async function fetchAnthropicModels(): Promise<{ id: string; name: string }[]> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return catalogOrFallback();

  try {
    const res = await fetch('https://api.anthropic.com/v1/models?limit=100', {
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
    });
    if (!res.ok) return catalogOrFallback();

    const data = await res.json() as { data?: { id: string; display_name?: string }[] };
    const models = (data.data || [])
      .filter((m) => m.id.startsWith('claude-') && !m.id.includes('claude-2') && !m.id.includes('claude-3'))
      .map((m) => ({ id: m.id, name: m.display_name || m.id }));

    return models.length > 0 ? models : catalogOrFallback();
  } catch {
    return catalogOrFallback();
  }
}

async function getCachedModels(): Promise<{ id: string; name: string }[]> {
  if (modelsCache && Date.now() - modelsCache.fetchedAt < MODELS_CACHE_TTL) {
    return modelsCache.models;
  }
  const models = await fetchAnthropicModels();
  modelsCache = { models, fetchedAt: Date.now() };
  return models;
}

/** Head of the branch this install tracks, as of the last fetch. */
async function getTrackedBranchHead(): Promise<string | null> {
  try { return await gitAsync(['rev-parse', `origin/${BRANCH}`], BUILDD_DIR, 10_000); } catch { return null; }
}

async function setLatestCommit(sha: string) {
  try {
    await adoptLatestCommit(sha);
  } finally {
    // The version is known now: decide the update first (the drain's tick
    // runs before its first await, so an update found here halts claims
    // synchronously), then lift the boot hold.
    void updateTick();
    const released = updateDrain.releaseBootHold(updateState.updateAvailable ? 'an update is waiting' : 'version known, no update waiting');
    // The startup poll ran while held and returned nothing: poll once now.
    void pollAfterBootRelease(released, updateState.updateAvailable || updateDrain.claimsHalted(), workerManager ? () => workerManager!.claimPendingTasks() : null);
  }
}

async function adoptLatestCommit(sha: string) {
  if (updateState.latestCommit === sha) return;
  updateState.latestCommit = sha;
  if (updateCanary.isSkipped(sha)) {
    // Logged once per advertised SHA (this function early-returns on a repeat).
    console.warn(`[update-canary] not advertising ${sha.slice(0, 7)}: this runner rolled it back after a role failed deterministically on it`);
    abandonUpdateTarget(sha);
    return;
  }
  const wasAvailable = updateState.updateAvailable;
  if (checkForUpdate(updateState.currentCommit, sha)) {
    // Reachability FIRST. The server may advertise a commit on a branch this
    // install does not track, and no number of `git reset --hard
    // origin/$BRANCH` will ever land on it. Refusing here — rather than only
    // at apply time — is what keeps an old or misconfigured server from
    // starting the loop at all. See isUpdateTargetReachable.
    let fetchSucceeded = true;
    await gitAsync(['fetch', 'origin', BRANCH], BUILDD_DIR, 30_000).catch((err) => {
      fetchSucceeded = false;
      console.warn(`[update] fetch of origin/${BRANCH} failed: ${err?.message ?? err}`);
    });
    const branchHead = await getTrackedBranchHead();
    const verdict = classifyUpdateTarget(sha, fetchSucceeded, branchHead, updateState.currentCommit);
    if (verdict === 'unknown') {
      // The local origin/$BRANCH is stale because the fetch failed, so it
      // cannot say whether `sha` is reachable. Do not abandon: forget that we
      // saw it so the next poll re-evaluates against a fresh fetch.
      console.warn(`[update] cannot verify advertised commit ${sha.slice(0, 7)} (fetch failed); will re-check on the next poll`);
      updateState.latestCommit = null;
      return;
    }
    const reachable = verdict === 'reachable';
    if (!reachable) {
      // Logged once per advertised SHA (this function early-returns on a repeat).
      console.error(
        `[update] refusing advertised commit ${sha.slice(0, 7)}: it is not the head of the tracked branch ` +
        `'${BRANCH}' (origin/${BRANCH} is ${branchHead?.slice(0, 7) ?? 'unknown'}), so this runner cannot reach it. ` +
        'Not advertising an update. Check that the server resolves this runner\'s branch.',
      );
      abandonUpdateTarget(sha);
      return;
    }

    // Fetch changelog for release notes
    let changelogReliable = true;
    if (updateState.currentCommit) {
      const changelog = await getChangelog(updateState.currentCommit, sha);
      updateState.changelog = changelog.entries;
      changelogReliable = changelog.reliable;
    }
    // Only skip empty releases when we can trust the changelog was actually
    // empty — see shouldShowUpdateAvailable for why an unreliable (shallow
    // clone) empty result must not be read as "no changes".
    updateState.updateAvailable = shouldShowUpdateAvailable(updateState.changelog, changelogReliable, reachable);
    if (updateState.updateAvailable && !wasAvailable) {
      console.log(`Update available: ${updateState.currentCommit?.slice(0, 7)} → ${sha.slice(0, 7)} (${updateState.changelog.length} changes)`);
      broadcast({
        type: 'update_available',
        currentCommit: updateState.currentCommit,
        latestCommit: sha,
        changelog: updateState.changelog,
      });
    } else if (!updateState.updateAvailable) {
      console.log(`New commit ${sha.slice(0, 7)} has no runner changes, skipping update`);
    }
  }
}

// Serverless mode version polling (every 30 minutes)
let versionPollInterval: Timer | undefined;
async function pollVersion() {
  try {
    // `?branch=` matters: an unscoped /api/version answers with the version
    // cache's default branch, which this install may not even track — the
    // same bug the heartbeat path fixed by resolving per-runner (see
    // buildd.ts:sendHeartbeat). `latestAvailable.commit` (not the old flat
    // `latestCommit`) is the head of THAT branch specifically.
    const res = await fetch(`${config.builddServer}/api/version?branch=${encodeURIComponent(TRACKED_BRANCH)}`, {
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.latestAvailable?.commit) {
        setLatestCommit(data.latestAvailable.commit);
      }
    }
  } catch {
    // Non-fatal
  }
}

function attachOutbox(client: BuilddClient | null) {
  if (client && !config.serverless) {
    client.setOutbox(outbox);
    // Set up flush handler to replay entries via raw fetch
    // 2xx or 409 (already completed) = success
    outbox.setFlushHandler(createReplayHandler(() => config));
  }
}

attachOutbox(buildd);

// Try flushing outbox on startup if connected
if (buildd && outbox.count() > 0) {
  setTimeout(() => outbox.flush(), 5_000);
}

// Current account info (fetched when clients initialize)
let currentAccountId: string | null = null;

// Fetch and store account info
async function fetchAccountInfo() {
  if (buildd) {
    const info = await buildd.getAccountInfo();
    if (info) {
      currentAccountId = info.id;
      console.log(`Account: ${info.name} (${info.id.slice(0, 8)}...)`);
    }
  }
}

// Reinitialize clients after API key is set
async function initializeClients() {
  if (config.apiKey) {
    buildd = new BuilddClient(config);
    attachOutbox(buildd);
    workerManager = new WorkerManager(config, resolver);
    workerManager.onEvent(broadcast);
    void workerManager.continueRestoredAgents().catch(() => {});
    console.log('API key configured, clients initialized');
    await fetchAccountInfo();
    // Flush any queued mutations now that we're connected
    if (outbox.count() > 0) {
      outbox.flush();
    }
  }
}

// SSE clients
const sseClients = new Set<ReadableStreamDefaultController>();

// Broadcast to all SSE clients
function broadcast(event: any) {
  // Never serialise credential material — see public-worker.ts.
  const data = new TextEncoder().encode(`data: ${JSON.stringify(toPublicEvent(event))}\n\n`);
  for (const controller of sseClients) {
    // A reader that stopped reading is closed, not queued for forever (runner-socket.ts).
    if (!enqueueEvent(controller, data)) sseClients.delete(controller);
  }
}

// Dedup flag for the drift warning below: true once we've logged "restart
// deferred" for the drift currently in progress, so a long-running worker
// doesn't produce a fresh warning line every 60s tick while we wait for it
// to go idle.
let pendingTreeSyncRestart = false;

/**
 * How long the freshly-updated build gets to answer /health.
 *
 * A healthy boot binds in about a second, so this is headroom for a cold
 * dependency cache rather than a real expectation. It costs nothing in the
 * failure case either: a crashed child is detected by its exit code on the same
 * poll and returns immediately instead of waiting out the deadline.
 */
const HEALTH_PROBE_TIMEOUT_MS = 60_000;

/**
 * Hard ceiling on the WHOLE probe call, teardown included.
 *
 * `runHealthProbe` gates `updateState.updating`, and an unbounded await anywhere
 * inside it wedges that flag — which silences both the auto-updater and the
 * drift check until a watchdog notices ten minutes later. Every individual step
 * is bounded below; this is the backstop that makes "can never wedge" a
 * property of the function rather than a property of its current body.
 */
const HEALTH_PROBE_CEILING_MS = HEALTH_PROBE_TIMEOUT_MS + 30_000;

/**
 * Boot the code currently on disk on a spare port and see whether it serves
 * /health — the gate that decides whether restarting into it is safe.
 *
 * **There is no single launcher, so do not reason from one.** Two ship
 * simultaneously and they disagree on exactly the case that matters here:
 *
 *   - The CLI launcher (`apps/runner/install.sh`), used by self-installed and
 *     third-party runners, loops on exit code 75 and only 75
 *     (`if [ "$EXIT_CODE" -ne 75 ]; then exit $EXIT_CODE; fi`). A build that
 *     dies on boot therefore takes that runner OFFLINE and leaves it down
 *     until a human notices.
 *   - The Coder-template launcher (`launch-buildd.sh`, generated by the
 *     workspace Terraform template — NOT in this repo, so grepping here will
 *     not find it) restarts on ANY exit code after a 5s sleep. A build that
 *     dies on boot crash-loops there instead. Confirmed empirically: SIGKILL
 *     to the main runner (exit 137, not 75) was followed by a new PID.
 *
 * An earlier comment here asserted the second behaviour universally; a later
 * edit asserted the first universally. Both were wrong. The probe is worth its
 * cost under either: an unbootable build is either a permanently-dead runner or
 * a 5s crash-loop, and no other pre-restart check can tell whether the new
 * module graph even loads.
 *
 * Returns the child's own output on failure. It was previously piped and never
 * read, which discarded the one thing that would have explained the failure —
 * and risked wedging the child on a full 64KB pipe buffer. The pipes are now
 * drained concurrently with the polling.
 *
 * See buildHealthProbeSpawn for why the cwd and the entry path have to match
 * the launcher's, and why the probe is pointed away from the live server.
 */
async function runHealthProbe(): Promise<{ ok: boolean; detail: string }> {
  return withTimeout(
    runHealthProbeInner(),
    HEALTH_PROBE_CEILING_MS,
    {
      ok: false,
      detail:
        `the health probe did not finish within ${Math.round(HEALTH_PROBE_CEILING_MS / 1000)}s ` +
        '(including teardown) — treating the update as failed rather than holding the updating flag',
    },
  );
}

async function runHealthProbeInner(): Promise<{ ok: boolean; detail: string }> {
  const probePort = await pickHealthProbePort();
  const probeHome = join(BUILDD_DIR, '.health-probe');
  try { mkdirSync(probeHome, { recursive: true }); } catch { /* the probe tolerates a missing home */ }

  const spec = buildHealthProbeSpawn({
    installDir: BUILDD_DIR,
    probePort,
    probeHome,
    configFile: CONFIG_FILE,
    baseEnv: process.env as Record<string, string | undefined>,
  });

  const proc = Bun.spawn(spec.cmd, { cwd: spec.cwd, env: spec.env, stdout: 'pipe', stderr: 'pipe' });
  const collected = Promise.all([
    new Response(proc.stdout).text().catch(() => ''),
    new Response(proc.stderr).text().catch(() => ''),
  ]);

  let ok = false;
  let reason = `no response from /health within ${Math.round(HEALTH_PROBE_TIMEOUT_MS / 1000)}s`;
  const deadline = Date.now() + HEALTH_PROBE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 1000));
    try {
      const res = await fetch(`http://127.0.0.1:${probePort}/health`, { signal: AbortSignal.timeout(3000) });
      if (res.ok) { ok = true; break; }
    } catch { /* not listening yet */ }
    // A build that cannot even load its modules exits in about a second. Give
    // up on it now rather than polling a dead process for the full deadline.
    if (proc.exitCode !== null) {
      reason = `the new build exited (code ${proc.exitCode}) before serving /health`;
      break;
    }
  }

  // Bounded teardown, escalating SIGTERM -> SIGKILL. A plain
  // `proc.kill(); await proc.exited;` is what leaked a probe per attempt: the
  // runner installs a SIGTERM handler that never exits (see reapChild's doc
  // comment), so the signal was handled and the unbounded await never
  // returned. Consistent with the `bun install` children below, which are all
  // killed on a timer rather than awaited indefinitely.
  const reaped = await reapChild(proc);
  if (!reaped.exited) {
    // SIGKILL is uncatchable, so this should be unreachable; if it is not, the
    // one thing we must not do is restart into a build we cannot vouch for.
    console.error(`[health-probe] child pid ${proc.pid} survived SIGKILL — refusing to treat this probe as a pass`);
    return { ok: false, detail: `the probe child (pid ${proc.pid}) could not be terminated` };
  }
  if (reaped.escalated) {
    console.warn(`[health-probe] child pid ${proc.pid} ignored SIGTERM and needed SIGKILL`);
  }

  // Belt and braces: if anything still answers on the probe port after
  // teardown, a previous probe is still alive and this probe's verdict may not
  // even be about the code we just installed. Fail rather than restart into a
  // half-torn-down state.
  const stillListening = await fetch(`http://127.0.0.1:${probePort}/health`, { signal: AbortSignal.timeout(2000) })
    .then(() => true)
    .catch(() => false);
  if (stillListening) {
    console.error(`[health-probe] port ${probePort} still answering after teardown — a leaked probe is alive; failing this attempt`);
    return { ok: false, detail: `probe port ${probePort} still answering after teardown (leaked probe process)` };
  }

  // Bounded even on the success path: the pipe readers must not be left
  // attached to a process nobody is waiting on.
  const [out, err] = await withTimeout(collected, 2_000, ['', ''] as [string, string]);
  if (ok) return { ok: true, detail: '' };
  const tail = `${err}\n${out}`.split('\n').map(l => l.trim()).filter(Boolean).slice(-8).join(' | ');
  return { ok: false, detail: tail ? `${reason} — child output: ${tail}` : reason };
}

// Gracefully restart the process so it picks up on-disk code changes:
// drain SSE connections, then exit 75 for the launcher's restart loop.
// Every step is defensive — a failure anywhere in the drain sequence still
// falls through to process.exit(75) rather than leaving `updateState.updating`
// stuck true with no restart ever happening (the exact "19 wedged attempts"
// failure mode this replaces). A failsafe forces the exit even if the happy
// path never reaches its own process.exit call.
//
// Running agents are paused first, the way a service stop pauses them (R-37,
// restart-resume.ts), so the start that follows continues each in its own
// session instead of failing it as "Process restarted". Bounded by
// SHUTDOWN_DEADLINE_MS, inside the failsafe.
function scheduleGracefulRestart(reason: string, opts: { pauseCause?: 'shutdown' | 'update' } = {}) {
  console.log(`[restart] scheduling graceful restart (${reason})`);
  if (!restartLauncherKnown()) console.warn(`[restart] ${NO_LAUNCHER_WARNING}`);
  setUpdating(true);
  // So the start that follows knows it is a restart and does not open a browser.
  writeRestartMarker(BUILDD_DIR);
  const failsafeMs = SHUTDOWN_DEADLINE_MS + 5_000;
  const failsafe = setTimeout(() => {
    console.error(`[restart] graceful restart did not complete within ${Math.round(failsafeMs / 1000)}s (${reason}) — forcing exit`);
    process.exit(75);
  }, failsafeMs);
  try {
    const pausing: Promise<unknown> = Promise.race([
      (workerManager?.pauseAllForShutdown({ cause: opts.pauseCause }) ?? Promise.resolve()).catch((err) => {
        console.error(`[restart] pausing agents failed (${reason}): ${err?.message ?? err} — restarting anyway`);
      }),
      new Promise(r => setTimeout(r, SHUTDOWN_DEADLINE_MS)),
    ]);
    void pausing.then(() => setTimeout(() => {
      try {
        console.log('Graceful restart: draining connections...');
        for (const controller of sseClients) {
          try { controller.close(); } catch { /* ignore */ }
        }
        sseClients.clear();
        setTimeout(() => {
          clearTimeout(failsafe);
          console.log('Restarting...');
          process.exit(75);
        }, 500);
      } catch (err: any) {
        clearTimeout(failsafe);
        console.error(`[restart] failed while draining connections (${reason}): ${err.message} — forcing exit anyway`);
        process.exit(75);
      }
    }, 1000));
  } catch (err: any) {
    clearTimeout(failsafe);
    console.error(`[restart] failed to schedule restart (${reason}): ${err.message}`);
    setUpdating(false);
  }
}

// Wires the shared manual-update orchestration (update-gate.ts) to this
// process's real git/install/health/restart machinery. Both /api/update and
// /api/update/apply call performManualUpdate with this same object, so they
// cannot drift back apart the way they did before.
const manualUpdateDeps: ManualUpdateDeps = {
  clearSkippedTargets: () => skippedUpdateTargets.clear(),
  setUpdating,
  broadcast,
  applyUpdate: () => applyUpdate(),
  rollbackTo: (targetCommit) => rollbackTo(targetCommit),
  runHealthProbe,
  scheduleGracefulRestart,
  abandonUpdateTarget,
  getLatestCommit: () => updateState.latestCommit,
  isNoProgressUpdate,
};

// Subscribe to worker events (if configured)
if (workerManager) {
  workerManager.onEvent(broadcast);
  // Listen for version_info events from heartbeat for auto-update
  workerManager.onEvent((event: any) => {
    if (event.type === 'version_info' && event.latestCommit) {
      setLatestCommit(event.latestCommit);
    }
  });
  // R-37: agents the last stop paused (or a crash left with their worktree and
  // session intact) continue in their own sessions, unless the runner is on hold.
  void workerManager.continueRestoredAgents().catch((err) => console.warn('[restart] continuing paused agents failed:', err));
} else if (config.serverless || !config.apiKey) {
  // In serverless mode, poll the public /api/version endpoint
  pollVersion();
  versionPollInterval = setInterval(pollVersion, 30 * 60_000);
}

// A service stop (SIGTERM from launchd or systemd), Ctrl-C on a foreground
// runner (SIGINT): pause the running agents within a bounded grace, release
// the broker's leases, then exit (R-37, restart-resume.ts). The only
// SIGTERM/SIGINT listener in this process. A second signal exits at once.
installRunnerShutdown({
  pauseAgents: async () => { await workerManager?.pauseAllForShutdown(); },
  exit: (code) => process.exit(code),
});

// Fetch account info on startup if already configured
if (buildd) {
  fetchAccountInfo();
}

/**
 * Load the public model catalog so cost math uses live prices.
 *
 * Needs no credential (OpenRouter's list is public), so this runs on every
 * runner regardless of auth mode. Best-effort and non-blocking: on failure the
 * static price tables apply, which is the behaviour that existed before.
 * Refreshed daily — model prices change on the order of months.
 */
async function loadModelCatalog() {
  const entries = await fetchOpenRouterCatalog();
  if (entries.length > 0) {
    setCatalogPrices(entries);
    publicCatalogEntries = entries;
    console.log(`[runner] Loaded ${entries.length} models from the public catalog for cost math`);
  }
}
loadModelCatalog();
setInterval(loadModelCatalog, 24 * 60 * 60_000);

// Serve static files
function serveStatic(path: string, req?: Request): Response {
  const uiDir = join(import.meta.dir, '..', 'ui');
  try {
    const content = readFileSync(join(uiDir, path));
    const ext = path.split('.').pop();
    const types: Record<string, string> = {
      html: 'text/html',
      css: 'text/css',
      js: 'application/javascript',
      png: 'image/png',
      jpg: 'image/jpeg',
      svg: 'image/svg+xml',
    };

    // ETag from file size (cheap, stable between reads)
    const etag = `"${content.length.toString(16)}"`;

    // 304 Not Modified if ETag matches
    if (req?.headers.get('if-none-match') === etag) {
      return new Response(null, { status: 304 });
    }

    return new Response(content, {
      headers: {
        'Content-Type': types[ext || 'html'] || 'text/plain',
        'Content-Length': content.length.toString(),
        'Cache-Control': ext === 'html' ? 'no-cache' : 'public, max-age=300',
        'ETag': etag,
      },
    });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}

// Parse JSON body
async function parseBody(req: Request) {
  try {
    return await req.json();
  } catch {
    return {};
  }
}

// Handle requests. The TCP server (and its web UI) only starts in --debug mode;
// the owner-only runner socket serves the same handler in every mode, so a
// headless runner can still be watched from this machine (`buildd top`).

// Local token for state-changing requests to the local UI server. Written to
// the runner's config dir (mode 0600) so local tools can read it; the runner's
// own UI receives it injected into the served page.
const localToken = DEBUG_MODE ? loadOrCreateLocalToken(BUILDD_DIR, process.env as Record<string, string | undefined>) : null;

// One-time state values for the /auth/login -> /auth/callback round trip.
const pendingAuthStates = new Map<string, number>();
const AUTH_STATE_TTL_MS = 10 * 60 * 1000;

function builddServerOrigin(): string | null {
  try { return config.builddServer ? new URL(config.builddServer).origin : null; } catch { return null; }
}

/**
 * Who sent a request to the local handler. The TCP server (--debug) knows the
 * peer's address and authorizes it with the local token; the unix socket's
 * peer is always this machine's owner (the socket is owner-only: mode 0600, or
 * an owner-only ACL on Windows), so it skips that.
 */
interface LocalPeer {
  remoteAddr: string | null;
  viaSocket: boolean;
}

// One handler for both the --debug HTTP server and the runner socket.
async function handleLocalRequest(req: Request, peer: LocalPeer): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;

    // No wildcard CORS. The only cross-origin read is the dashboard's capacity
    // ping to GET /health, allowed for the configured buildd server origin.
    const corsHeaders: Record<string, string> = {};
    const dashboardOrigin = builddServerOrigin();
    const requestOrigin = req.headers.get('origin');
    const isHealthPing = path === '/health' && (req.method === 'GET' || req.method === 'OPTIONS');
    if (isHealthPing && dashboardOrigin && requestOrigin === dashboardOrigin) {
      corsHeaders['Access-Control-Allow-Origin'] = dashboardOrigin;
      corsHeaders['Access-Control-Allow-Methods'] = 'GET, OPTIONS';
      corsHeaders['Vary'] = 'Origin';
    }

    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    // Local peer = socket remote address, never the Host/Origin headers.
    const remoteAddr = peer.remoteAddr;
    const ownOrigins = [`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`, `http://[::1]:${PORT}`];
    if (!BIND_IS_LOOPBACK) ownOrigins.push(`http://${BIND_HOST}:${PORT}`);
    try { if (config.localUiUrl) ownOrigins.push(new URL(config.localUiUrl).origin); } catch { /* ignore */ }
    const denial = peer.viaSocket ? null : authorizeLocalRequest({
      method: req.method,
      path,
      headers: req.headers,
      query: url.searchParams,
      remoteAddr,
      token: localToken!.token,
      viewerToken: workerManager?.getViewerToken() ?? null,
      // The dashboard's /health ping is the one cross-origin read accepted.
      ownOrigins: isHealthPing && dashboardOrigin ? [...ownOrigins, dashboardOrigin] : ownOrigins,
    });
    if (denial) {
      return Response.json({ error: denial.error }, { status: denial.status, headers: corsHeaders });
    }
    const isLocalPeer = peer.viaSocket || isLoopbackAddress(remoteAddr);

    // Health check for browser-side capacity pings
    if (path === '/health' && req.method === 'GET') {
      const activeCount = workerManager
        ? Array.from(workerManager.getWorkers()).filter(
            (w: any) => w.status === 'working' || w.status === 'waiting'
          ).length
        : 0;
      return Response.json({
        alive: true,
        activeWorkers: activeCount,
        maxConcurrent: config.maxConcurrent,
        capacity: freeSlots(config.maxConcurrent, activeCount),
      }, { headers: corsHeaders });
    }

    // Version endpoint
    if (path === '/api/version' && req.method === 'GET') {
      const diskCommit = getDiskCommit();
      return Response.json({
        version: PKG_VERSION,
        currentCommit: updateState.currentCommit?.slice(0, 7) || null,
        updateAvailable: updateState.updateAvailable,
        latestCommit: updateState.latestCommit?.slice(0, 7) || null,
        updating: updateState.updating,
        changelog: updateState.changelog,
        // Fresh disk read vs the process's cached commit — a mismatch here
        // means an external process rewrote ~/.buildd without restarting
        // this runner (see hasCommitDrift). Should self-correct within 60s;
        // a value that's stuck true across repeated polls is a real bug.
        diskCommit: diskCommit?.slice(0, 7) || null,
        commitDrift: hasCommitDrift(diskCommit, updateState.currentCommit),
      }, { headers: corsHeaders });
    }

    // Safe auto-update: preflight checks → git pull → health check → graceful restart
    if (path === '/api/update' && req.method === 'POST') {
      const gate = evaluateManualUpdateGate({
        isLocalPeer,
        updating: updateState.updating,
        workers: workerManager ? workerManager.getWorkers() : [],
        treeClean: isWorkingTreeClean(),
      });
      if (!gate.ok) {
        return Response.json(gate.body, { status: gate.status, headers: corsHeaders });
      }

      const outcome = await performManualUpdate('manual update via /api/update', manualUpdateDeps);
      return Response.json(outcome.body, { status: outcome.status, headers: corsHeaders });
    }

    // Auth & Config endpoints (work without API key)

    // Check if configured
    if (path === '/api/config' && req.method === 'GET') {
      const authStatus = workerManager?.getAuthStatus() || { modelAuthSource: undefined, codexAuthSource: undefined };
      const routeStatus = workerManager ? (() => {
        const { routes, problems } = workerManager.getRouteStatus();
        return { routes, routeProblems: problems, spendToday: todayTotals(workerManager.getWorkers(), Date.now()) };
      })() : {};
      return Response.json({
        configured: !!config.apiKey,
        serverless: config.serverless || false,
        builddServer: config.builddServer,
        projectRoots: config.projectRoots,
        // Labels only (host-seat.ts detectModelAuthSource /
        // detectCodexAuthSource), never a value.
        modelAuthSource: authStatus.modelAuthSource,
        codexAuthSource: authStatus.codexAuthSource,
        // The routes this machine's own credentials give each backend, the
        // ones that do not work, and today's dollars on this runner per
        // bucket (run-route.ts). `buildd top`'s header reads these.
        ...routeStatus,
        model: config.model,
        maxConcurrent: config.maxConcurrent,
        // Where N came from and when (spec 34a48877 R-22); top's header says it.
        slotsNote: slotsOriginLine(readSlotsMeta(CONFIG_FILE)),
        // How this runner's own logins share its slots (spec 34a48877 R-14); top's header says it (c7410e76 R-60).
        loginMode: config.loginMode,
        // What confines each backend here and where its tasks go (isolationVerdict); top's header says it.
        ...(workerManager ? { sandbox: sandboxPosture(getIsolationRecord()) } : {}),
        acceptRemoteTasks: config.acceptRemoteTasks !== false,
        bypassPermissions: config.bypassPermissions || false,
        openBrowser: savedConfig.openBrowser !== false, // default true
        accountId: currentAccountId,
        viewerToken: workerManager?.getViewerToken() || null,
        outboxCount: outbox.count(),
        maxTurns: config.maxTurns || null,
        // Version info
        version: PKG_VERSION,
        currentCommit: updateState.currentCommit?.slice(0, 7) || null,
        updateAvailable: updateState.updateAvailable,
        // LLM provider info
        llmProvider: config.llmProvider?.provider || 'anthropic',
        llmBaseUrl: config.llmProvider?.baseUrl,
        hasLlmApiKey: !!config.llmProvider?.apiKey,
      }, { headers: corsHeaders });
    }

    // Enable serverless mode (local-only, no server) - preserves API key for easy reconnect
    if (path === '/api/config/serverless' && req.method === 'POST') {
      config.serverless = true;
      buildd = null;
      workerManager = null;
      saveConfig({ serverless: true });

      return Response.json({ ok: true, serverless: true }, { headers: corsHeaders });
    }

    // Disable serverless mode - reconnect to server if API key is available
    if (path === '/api/config/serverless' && req.method === 'DELETE') {
      config.serverless = false;
      saveConfig({ serverless: false });

      // Restore server connection if API key exists
      if (config.apiKey) {
        buildd = new BuilddClient(config);
        attachOutbox(buildd);
        workerManager = new WorkerManager(config, resolver);
        workerManager.onEvent(broadcast);
        void workerManager.continueRestoredAgents().catch(() => {});
        console.log('Server connection restored');
        await fetchAccountInfo();
        // Flush any queued mutations from when server was unreachable
        if (outbox.count() > 0) {
          outbox.flush();
        }
      }

      return Response.json({ ok: true, serverless: false, connected: !!config.apiKey }, { headers: corsHeaders });
    }

    // Update server URL
    if (path === '/api/config/server' && req.method === 'POST') {
      const body = await parseBody(req);
      const { server } = body;

      if (!server || typeof server !== 'string') {
        return Response.json({ error: 'server URL required' }, { status: 400, headers: corsHeaders });
      }

      // Basic URL validation
      const trimmed = server.trim().replace(/\/+$/, ''); // Remove trailing slashes
      if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
        return Response.json({ error: 'Server URL must start with http:// or https://' }, { status: 400, headers: corsHeaders });
      }

      config.builddServer = trimmed;
      saveConfig({ builddServer: trimmed });

      // Reinitialize clients with new server URL
      if (config.apiKey) {
        buildd = new BuilddClient(config);
        attachOutbox(buildd);
        workerManager = new WorkerManager(config, resolver);
        workerManager.onEvent(broadcast);
        void workerManager.continueRestoredAgents().catch(() => {});
        fetchAccountInfo(); // fire-and-forget — don't block the response
        // Flush queued mutations to the new server
        if (outbox.count() > 0) {
          outbox.flush();
        }
      }

      console.log(`Server URL updated to: ${trimmed}`);
      return Response.json({ ok: true, builddServer: trimmed }, { headers: corsHeaders });
    }

    // List available models (fetched from Anthropic API, cached 1hr)
    if (path === '/api/config/models' && req.method === 'GET') {
      const models = await getCachedModels();
      return Response.json({ models }, { headers: corsHeaders });
    }

    // Update model setting
    if (path === '/api/config/model' && req.method === 'POST') {
      const body = await parseBody(req);
      const { model } = body;

      if (typeof model !== 'string') {
        return Response.json({ error: 'Invalid model' }, { status: 400, headers: corsHeaders });
      }

      config.model = model;
      saveConfig({ model });

      return Response.json({ ok: true, model }, { headers: corsHeaders });
    }

    // Toggle accept remote tasks setting
    if (path === '/api/config/accept-remote-tasks' && req.method === 'POST') {
      const body = await parseBody(req);
      const { enabled } = body;

      config.acceptRemoteTasks = enabled !== false;
      saveConfig({ acceptRemoteTasks: config.acceptRemoteTasks });

      // Notify worker manager to update Pusher subscriptions
      if (workerManager) {
        workerManager.setAcceptRemoteTasks(config.acceptRemoteTasks);
      }

      return Response.json({ ok: true, acceptRemoteTasks: config.acceptRemoteTasks }, { headers: corsHeaders });
    }

    // Toggle bypass permissions setting
    if (path === '/api/config/bypass-permissions' && req.method === 'POST') {
      const body = await parseBody(req);
      const { enabled } = body;

      config.bypassPermissions = enabled === true;
      saveConfig({ bypassPermissions: config.bypassPermissions });

      return Response.json({ ok: true, bypassPermissions: config.bypassPermissions }, { headers: corsHeaders });
    }

    // Toggle open browser setting
    if (path === '/api/config/open-browser' && req.method === 'POST') {
      const body = await parseBody(req);
      const { enabled } = body;

      saveConfig({ openBrowser: enabled !== false });

      return Response.json({ ok: true, openBrowser: enabled !== false }, { headers: corsHeaders });
    }

    // Update max concurrent setting
    if (path === '/api/config/max-concurrent' && req.method === 'POST') {
      const body = await parseBody(req);
      const { maxConcurrent } = body;

      if (typeof maxConcurrent !== 'number' || maxConcurrent < 1 || maxConcurrent > 20) {
        return Response.json({ error: 'maxConcurrent must be 1-20' }, { status: 400, headers: corsHeaders });
      }

      config.maxConcurrent = maxConcurrent;
      saveConfig({ maxConcurrent });

      return Response.json({ ok: true, maxConcurrent }, { headers: corsHeaders });
    }

    // Update max turns setting
    if (path === '/api/config/max-turns' && req.method === 'POST') {
      const body = await parseBody(req);
      const { maxTurns } = body;

      // null/0 means no limit
      if (maxTurns !== null && maxTurns !== undefined && (typeof maxTurns !== 'number' || maxTurns < 1 || maxTurns > 10000)) {
        return Response.json({ error: 'maxTurns must be 1-10000 or null for no limit' }, { status: 400, headers: corsHeaders });
      }

      const value = (typeof maxTurns === 'number' && maxTurns > 0) ? maxTurns : undefined;
      config.maxTurns = value;
      saveConfig({ maxTurns: value });

      return Response.json({ ok: true, maxTurns: value || null }, { headers: corsHeaders });
    }

    // Update LLM provider settings (OpenRouter, etc.)
    if (path === '/api/config/llm-provider' && req.method === 'POST') {
      const body = await parseBody(req);
      const { provider, apiKey: llmApiKey, baseUrl } = body;

      const validProviders = ['anthropic', 'openrouter'];
      if (!provider || !validProviders.includes(provider)) {
        return Response.json({ error: 'Invalid provider. Must be: anthropic, openrouter' }, { status: 400, headers: corsHeaders });
      }

      if (provider === 'openrouter' && !llmApiKey) {
        return Response.json({ error: 'OpenRouter requires an API key (sk-or-...)' }, { status: 400, headers: corsHeaders });
      }

      // Update config
      if (provider === 'anthropic') {
        config.llmProvider = undefined;
        saveConfig({ llmProvider: 'anthropic', llmApiKey: undefined, llmBaseUrl: undefined });
      } else {
        config.llmProvider = {
          provider,
          apiKey: llmApiKey,
          baseUrl: baseUrl || 'https://openrouter.ai/api',
        };
        saveConfig({
          llmProvider: provider,
          llmApiKey: llmApiKey,
          llmBaseUrl: baseUrl || 'https://openrouter.ai/api',
        });
      }

      // Reinitialize worker manager with new provider config
      if (workerManager) {
        workerManager.destroy();
        workerManager = new WorkerManager(config, resolver);
        workerManager.onEvent(broadcast);
        void workerManager.continueRestoredAgents().catch(() => {});
      }

      return Response.json({
        ok: true,
        provider,
        baseUrl: config.llmProvider?.baseUrl,
      }, { headers: corsHeaders });
    }

    // Get LLM provider info
    if (path === '/api/config/llm-provider' && req.method === 'GET') {
      return Response.json({
        provider: config.llmProvider?.provider || 'anthropic',
        baseUrl: config.llmProvider?.baseUrl,
        hasApiKey: !!config.llmProvider?.apiKey,
      }, { headers: corsHeaders });
    }

    // Set API key
    if (path === '/api/config' && req.method === 'POST') {
      const body = await parseBody(req);
      const { apiKey } = body;

      if (!apiKey || !apiKey.startsWith('bld_')) {
        return Response.json({ error: 'Invalid API key format (should start with bld_)' }, { status: 400, headers: corsHeaders });
      }

      // Test the API key
      const testConfig = { ...config, apiKey };
      const testClient = new BuilddClient(testConfig);
      try {
        await testClient.listWorkspaces();
      } catch (err) {
        return Response.json({ error: 'Invalid API key - failed to connect to server' }, { status: 401, headers: corsHeaders });
      }

      // Save and activate
      config.apiKey = apiKey;
      saveConfig({ apiKey });
      initializeClients();

      return Response.json({ ok: true, configured: true }, { headers: corsHeaders });
    }

    // OAuth: Redirect to server login
    if (path === '/auth/login') {
      const now = Date.now();
      for (const [k, exp] of pendingAuthStates) if (exp < now) pendingAuthStates.delete(k);
      const state = crypto.randomUUID();
      pendingAuthStates.set(state, now + AUTH_STATE_TTL_MS);
      const callbackUrl = `http://localhost:${PORT}/auth/callback?state=${encodeURIComponent(state)}`;
      const loginUrl = `${config.builddServer}/api/auth/cli?client=runner&callback=${encodeURIComponent(callbackUrl)}`;
      return Response.redirect(loginUrl, 302);
    }

    // OAuth: Callback from server with token
    if (path === '/auth/callback') {
      const token = url.searchParams.get('token');
      const error = url.searchParams.get('error');
      const state = url.searchParams.get('state');
      const stateExpiry = state ? pendingAuthStates.get(state) : undefined;
      if (state) pendingAuthStates.delete(state);
      if (!stateExpiry || stateExpiry < Date.now()) {
        return new Response(`
          <!DOCTYPE html>
          <html>
          <head><title>Auth Error</title></head>
          <body style="font-family: system-ui; padding: 40px; text-align: center;">
            <h1>Authentication Failed</h1>
            <p>This sign-in link has expired or was not started from this runner.</p>
            <a href="/auth/login">Try again</a>
          </body>
          </html>
        `, { status: 400, headers: { 'Content-Type': 'text/html' } });
      }

      if (error) {
        return new Response(`
          <!DOCTYPE html>
          <html>
          <head><title>Auth Error</title></head>
          <body style="font-family: system-ui; padding: 40px; text-align: center;">
            <h1>Authentication Failed</h1>
            <p>${escapeHtml(error)}</p>
            <a href="/">Go back</a>
          </body>
          </html>
        `, { headers: { 'Content-Type': 'text/html' } });
      }

      if (token && token.startsWith('bld_')) {
        config.apiKey = token;
        saveConfig({ apiKey: token });
        initializeClients();

        return new Response(`
          <!DOCTYPE html>
          <html>
          <head><title>Auth Success</title></head>
          <body style="font-family: system-ui; padding: 40px; text-align: center;">
            <h1>Success!</h1>
            <p>API key configured. Redirecting...</p>
            <script>setTimeout(() => window.location.href = '/', 1000);</script>
          </body>
          </html>
        `, { headers: { 'Content-Type': 'text/html' } });
      }

      return new Response(`
        <!DOCTYPE html>
        <html>
        <head><title>Auth Error</title></head>
        <body style="font-family: system-ui; padding: 40px; text-align: center;">
          <h1>Invalid Token</h1>
          <p>No valid token received</p>
          <a href="/">Go back</a>
        </body>
        </html>
      `, { headers: { 'Content-Type': 'text/html' } });
    }

    // SSE endpoint
    if (path === '/api/events') {
      let sseController: ReadableStreamDefaultController | null = null;

      // Prepare initial state outside the stream to ensure it's ready
      // Only send active workers in init — completed workers are fetched on demand.
      // Full worker list was 4MB+ and broke reverse proxies (Coder).
      const activeWorkers = (workerManager?.getWorkers() || [])
        .filter((w: any) => w.status !== 'done' && w.status !== 'error');

      const internals = workerManager?.getInternalState();
      const init = {
        type: 'init',
        configured: !!config.apiKey,
        workers: toPublicWorkers(activeWorkers),
        // What held the last claims, so `buildd top` says why work waits (spec c7410e76 R-25).
        claimOutcomes: workerManager?.getClaimOutcomes() ?? { tasks: {}, broad: null },
        // A person's hold, so top's header says "on hold" from its first frame (R-33).
        hold: currentRunnerHold(),
        // A broad claim is out right now: top says "Looking for work…".
        lookingForWork: workerManager?.isLookingForWork() ?? false,
        config: {
          projectRoots: config.projectRoots,
          builddServer: config.builddServer,
          maxConcurrent: config.maxConcurrent,
          loginMode: config.loginMode,
          model: config.model,
          bypassPermissions: config.bypassPermissions || false,
          acceptRemoteTasks: config.acceptRemoteTasks !== false,
          openBrowser: savedConfig.openBrowser !== false,
          maxTurns: config.maxTurns || null,
        },
        update: {
          currentCommit: updateState.currentCommit,
          latestCommit: updateState.latestCommit,
          updateAvailable: updateState.updateAvailable,
        },
        // Debug dashboard fields
        circuitBreaker: internals?.circuitBreaker || { paused: false, pausedUntil: null, consecutiveQuickFailures: 0 },
        pusherConnected: internals?.pusher.connected || false,
        uptime: internals?.uptime || 0,
      };
      const initMessage = `data: ${JSON.stringify(init)}\n\n`;

      const stream = new ReadableStream({
        start(controller) {
          sseController = controller;
          sseClients.add(controller);
          // Send init message immediately in start() to ensure it's available on first read()
          controller.enqueue(new TextEncoder().encode(initMessage));
        },
        cancel() {
          if (sseController) sseClients.delete(sseController);
        },
      });

      return new Response(stream, {
        headers: {
          ...corsHeaders,
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          'Connection': 'keep-alive',
        },
      });
    }

    // API endpoints that require authentication (unless serverless)
    if (!buildd || !workerManager) {
      // In serverless mode, allow local workspace operations
      if (config.serverless) {
        // Allow combined-workspaces and local-repos in serverless
        if (path === '/api/combined-workspaces' || path === '/api/local-repos') {
          // Will be handled below
        } else if (['/api/tasks', '/api/workspaces', '/api/missions/recent', '/api/queue', '/api/workers', '/api/claim', '/api/abort', '/api/retry', '/api/done', '/api/read'].some(p => path.startsWith(p))) {
          return Response.json({ error: 'Server features not available in local-only mode', serverless: true }, { status: 400, headers: corsHeaders });
        }
      } else {
        if (['/api/tasks', '/api/workspaces', '/api/missions/recent', '/api/queue', '/api/workers', '/api/claim', '/api/abort', '/api/retry', '/api/done', '/api/read'].some(p => path.startsWith(p))) {
          return Response.json({ error: 'Not configured. Set API key first.', needsSetup: true }, { status: 401, headers: corsHeaders });
        }
      }
    }

    if (path === '/api/tasks' && req.method === 'GET') {
      try {
        // mission.stage comes from the missions module's own endpoint (R-18), best effort.
        // One server read where the server knows include=missionStages; an
        // older server answers without it and the stages are asked separately.
        const tasks = await readTaskListWithStages(buildd!);
        return Response.json({ tasks }, { headers: corsHeaders });
      } catch (err: any) {
        // If 401, API key is invalid - clear and show setup
        if (err.message?.includes('401')) {
          console.log('API key rejected by server, clearing config');
          config.apiKey = '';
          buildd = null;
          workerManager = null;
          // Also clear saved config so restart doesn't reuse bad key
          saveConfig({ apiKey: '' });
          return Response.json({ error: 'API key invalid', needsSetup: true }, { status: 401, headers: corsHeaders });
        }
        // The server's read rate limit: hand `buildd top` the wait so it holds instead of asking again.
        const wait = rateLimitedRetryAfterSec(err);
        if (wait !== null) {
          return Response.json({ error: err.message, retryAfterSec: wait, tasks: [] }, { status: 429, headers: { ...corsHeaders, 'Retry-After': String(wait) } });
        }
        console.error('Failed to list tasks:', err.message);
        return Response.json({ error: err.message || 'Failed to load tasks', tasks: [] }, { status: 502, headers: corsHeaders });
      }
    }

    if (path === '/api/workspaces' && req.method === 'GET') {
      try {
        const workspaces = await buildd!.listWorkspaces();
        return Response.json({ workspaces }, { headers: corsHeaders });
      } catch (err: any) {
        console.error('Failed to list workspaces:', err.message);
        return Response.json({ error: err.message || 'Failed to load workspaces', workspaces: [] }, { status: 502, headers: corsHeaders });
      }
    }

    // `buildd top`'s talk session (talk.ts): where the workspace's checkout is,
    // what to connect to, and what the server says about the mission or task.
    // Owner-only socket, so the key may travel to the `buildd top` process; it
    // goes into a 0600 file there, never onto a command line.
    if (path === '/api/talk-context' && req.method === 'POST') {
      try {
        const body = await req.json().catch(() => ({})) as { kind?: string; id?: string; workspaceId?: string };
        if ((body.kind !== 'mission' && body.kind !== 'task') || !body.id) {
          return Response.json({ error: 'kind (mission or task) and id are required' }, { status: 400, headers: corsHeaders });
        }
        const [workspaces, explain, mission] = await Promise.all([
          buildd!.listWorkspaces(),
          buildd!.getExplain(body.kind, body.id),
          body.kind === 'mission' ? buildd!.getMission(body.id) : Promise.resolve(null),
        ]);
        const ws = workspaces.find((w: any) => w.id === (body.workspaceId ?? mission?.workspaceId));
        const cwd = ws ? await resolver.resolveAsync?.({ id: ws.id, name: ws.name, repo: ws.repo, defaultBranch: ws.gitConfig?.defaultBranch ?? null }, null, { maxAgeMs: 60_000 }) ?? null : null;
        return Response.json({ cwd, workspaceId: ws?.id ?? null, server: config.builddServer, apiKey: config.apiKey ?? null, explain, mission }, { headers: corsHeaders });
      } catch (err: any) {
        return Response.json({ error: err.message || 'Failed to read the context' }, { status: 502, headers: corsHeaders });
      }
    }

    // The missions `buildd top` lists (R-24): open, and delivered in the last 7 days.
    if (path === '/api/missions/recent' && req.method === 'GET') {
      try {
        const missions = await buildd!.listRecentMissions();
        // Top rereads these when one of them moves (mission-loop events), not on a timer.
        workerManager?.watchMissions(openMissionIds(missions));
        return Response.json({ missions }, { headers: corsHeaders });
      } catch (err: any) {
        const wait = rateLimitedRetryAfterSec(err);
        if (wait !== null) {
          return Response.json({ error: err.message, retryAfterSec: wait, missions: [] }, { status: 429, headers: { ...corsHeaders, 'Retry-After': String(wait) } });
        }
        console.error('Failed to list missions:', err.message);
        return Response.json({ error: err.message || 'Failed to load missions', missions: [] }, { status: 502, headers: corsHeaders });
      }
    }

    // `buildd top`'s Queue view (R-26): the claim route's order for this runner, per team.
    if (path === '/api/queue' && req.method === 'GET') {
      try {
        const queue = await buildd!.listQueue(workerManager!.getClaimIdentity());
        return Response.json(queue, { headers: corsHeaders });
      } catch (err: any) {
        console.error('Failed to read the queue:', err.message);
        return Response.json({ error: err.message || 'Failed to read the queue', teams: [] }, { status: 502, headers: corsHeaders });
      }
    }

    if (path === '/api/workers' && req.method === 'GET') {
      // `buildd top` asks for what it draws (top-worker-summary.ts); the full
      // list stays the default for the local UI and scripts.
      if (url.searchParams.get('view') === 'top') {
        return Response.json({ workers: toTopWorkerSummaries(workerManager!.getWorkers()) }, { headers: corsHeaders });
      }
      return Response.json({ workers: toPublicWorkers(workerManager!.getWorkers()) }, { headers: corsHeaders });
    }

    // `buildd hold` / `buildd resume` / `h` in top (runner-hold.ts, R-32/R-33).
    if (path === '/api/hold' && req.method === 'GET') {
      const hold = currentRunnerHold();
      // Who last paused or resumed it: "paused on buildd.dev by Max, 10:44" (spec 97b1bd0b R-18).
      const origin = runnerHold ? holdOriginLine(runnerHold.changeMeta(), hold !== null, Date.now()) : null;
      return Response.json({ hold, running: liveAgentCount(), origin }, { headers: corsHeaders });
    }
    if (path === '/api/hold' && req.method === 'POST') {
      if (!runnerHold) return Response.json({ error: 'This runner runs one task and cannot be held.' }, { status: 409, headers: corsHeaders });
      const body = await parseBody(req).catch(() => ({}));
      const forMs = typeof body?.forMs === 'number' && Number.isFinite(body.forMs) && body.forMs > 0 ? body.forMs : null;
      const hold = runnerHold.hold(forMs);
      return Response.json({ hold, running: liveAgentCount() }, { headers: corsHeaders });
    }
    if (path === '/api/resume' && req.method === 'POST') {
      if (!runnerHold) return Response.json({ error: 'This runner runs one task and cannot be held.' }, { status: 409, headers: corsHeaders });
      const was = runnerHold.resume();
      return Response.json({ hold: null, wasHeld: was !== null, running: liveAgentCount() }, { headers: corsHeaders });
    }

    // `buildd logins` / b in top (runner-logins.ts, spec 34a48877 R-14, R-19).
    if (path === '/api/logins' && req.method === 'GET') {
      const { loginUseFor } = await import('./runner-logins');
      const use = loginUseFor(config.loginMode ?? DEFAULT_LOGIN_MODE, config.maxConcurrent, (workerManager?.getWorkers() ?? []) as any[]);
      return Response.json(use, { headers: corsHeaders });
    }
    if (path === '/api/logins' && req.method === 'POST') {
      const { applyLoginMode } = await import('./runner-logins');
      const body = await parseBody(req).catch(() => ({}));
      const wm = workerManager;
      const result = applyLoginMode(body, {
        setLoginMode: (mode) => {
          saveConfig({ loginMode: mode });
          if (wm) wm.setLoginMode(mode);
          else { config.loginMode = mode; broadcast({ type: 'logins', loginMode: mode }); }
        },
      });
      return Response.json(result.body, { status: result.status, headers: corsHeaders });
    }

    // `buildd slots` / + and - in top (runner-slots.ts, R-43..R-46).
    if (path === '/api/slots' && req.method === 'GET') {
      const { slotsSource } = await import('./runner-slots');
      return Response.json({
        slots: config.maxConcurrent,
        running: liveAgentCount(),
        source: slotsSource(loadSavedConfig(), process.env),
        // Where N came from and when (spec 34a48877 R-22): "set on buildd.dev by Max, 14:02".
        origin: slotsOriginLine(readSlotsMeta(CONFIG_FILE)),
        paused: workerManager?.slotPauses.size ?? 0,
      }, { headers: corsHeaders });
    }
    if (path === '/api/slots' && req.method === 'POST') {
      const { applySlots, SlotPauseQueue } = await import('./runner-slots');
      const body = await parseBody(req).catch(() => ({}));
      const wm = workerManager;
      const client = buildd;
      const result = await applySlots(body, {
        setSlots: (n) => {
          // A change on this machine: the later change wins over one from buildd.dev (R-21).
          const meta = { changedAt: Date.now(), origin: 'machine' as const, setBy: null };
          saveConfig({ maxConcurrent: n, slotsSetAt: meta.changedAt, slotsOrigin: meta.origin, slotsSetBy: null });
          if (wm) wm.setSlots(n, meta);
          else { config.maxConcurrent = n; config.slotsChangedAt = meta.changedAt; config.slotsOrigin = meta.origin; config.slotsSetBy = null; }
        },
        agents: () => (wm?.getWorkers() ?? []).map((w: LocalWorker) => ({ id: w.id, title: w.taskTitle || w.id, status: w.status, startedAt: w.startedAt ?? 0 })),
        // The same server path as p and x in top, so the dashboard sees the same thing.
        act: async (workerId, action) => {
          if (!client) return { ok: false, why: 'not configured' };
          const r = await relayWorkerAction(workerId, action, {}, (endpoint, payload) => client.relayDashboardAction(endpoint, payload));
          const b = r.body as { error?: unknown } | null;
          return r.status >= 200 && r.status < 300 ? { ok: true } : { ok: false, why: `${typeof b?.error === 'string' ? b.error : 'refused'} (HTTP ${r.status})` };
        },
        pauses: wm?.slotPauses ?? new SlotPauseQueue(),
      });
      // Without a worker manager nothing else says it; with one, setSlots did.
      if (result.status === 200 && !wm) broadcast({ type: 'slots', maxConcurrent: config.maxConcurrent });
      if (result.status === 200) result.body.origin = slotsOriginLine(readSlotsMeta(CONFIG_FILE));
      return Response.json(result.body, { status: result.status, headers: corsHeaders });
    }

    // `buildd budget reset`: probe the held provider wall now (budget-wall-probe.ts).
    if (path === '/api/budget/probe' && req.method === 'POST') {
      if (!workerManager) return Response.json({ error: 'This runner is not set up to claim work.' }, { status: 409, headers: corsHeaders });
      return Response.json({ message: await workerManager.probeBudgetWall('cli') }, { headers: corsHeaders });
    }

    if (path === '/api/workers/purge' && req.method === 'POST') {
      const count = workerManager!.purgeCompleted();
      return Response.json({ purged: count }, { headers: corsHeaders });
    }

    if (path === '/api/claim' && req.method === 'POST') {
      const body = await parseBody(req);
      const { taskId } = body;

      // Fetch the individual task (not the full list)
      const task = await buildd!.getTask(taskId);

      if (!task) {
        return Response.json({ error: 'Task not found' }, { status: 404, headers: corsHeaders });
      }

      try {
        // A person picked this task (`c` in top, the local UI): a hold does not stop it (R-34).
        const worker = await workerManager!.claimAndStart(task, { byPerson: true });
        if (!worker) {
          // claimAndStart returns null only when the auth context is paused (rate
          // limit) or a Codex sequential-enforcement deferral. The server-rejected
          // and workspace-not-found cases throw typed errors (caught below).
          return Response.json({
            error: `Cannot claim task "${task.title}" right now — account context is temporarily paused (rate limit). Try again shortly.`,
          }, { status: 400, headers: corsHeaders });
        }
        return Response.json({ worker: toPublicWorker(worker) }, { headers: corsHeaders });
      } catch (err: any) {
        // The refusal's own fields, so top can say why in words (top/claim-refusal.ts).
        const { claimRefusalBody } = await import('./top/claim-refusal');
        return Response.json(claimRefusalBody(err), { status: 400, headers: corsHeaders });
      }
    }

    if (path === '/api/abort' && req.method === 'POST') {
      const body = await parseBody(req);
      await workerManager!.abort(body.workerId);
      return Response.json({ ok: true }, { headers: corsHeaders });
    }

    if (path === '/api/retry' && req.method === 'POST') {
      const body = await parseBody(req);
      await workerManager!.retry(body.workerId);
      return Response.json({ ok: true }, { headers: corsHeaders });
    }

    if (path === '/api/done' && req.method === 'POST') {
      const body = await parseBody(req);
      await workerManager!.markDone(body.workerId);
      return Response.json({ ok: true }, { headers: corsHeaders });
    }

    if (path === '/api/read' && req.method === 'POST') {
      const body = await parseBody(req);
      workerManager!.markRead(body.workerId);
      return Response.json({ ok: true }, { headers: corsHeaders });
    }

    if (path === '/api/tasks/thread-events' && req.method === 'GET') {
      const threadId = url.searchParams.get('threadId') ?? '';
      try {
        return Response.json({ events: await buildd!.threadEvents(threadId) }, { headers: corsHeaders });
      } catch (err: any) {
        return Response.json({ error: err.message || 'Failed to load thread events', events: [] }, { status: 502, headers: corsHeaders });
      }
    }

    if (path === '/api/tasks' && req.method === 'POST') {
      const body = await parseBody(req);
      try {
        const task = await buildd!.createTask(body);
        return Response.json({ task }, { headers: corsHeaders });
      } catch (err: any) {
        console.error('Failed to create task:', err.message);
        return Response.json({ error: err.message || 'Failed to create task' }, { status: 502, headers: corsHeaders });
      }
    }

    // Delete a task
    const deleteTaskMatch = path.match(/^\/api\/tasks\/([^/]+)$/);
    if (deleteTaskMatch && req.method === 'DELETE') {
      const taskId = deleteTaskMatch[1];
      try {
        const result = await buildd!.deleteTask(taskId);
        if (!result.success) {
          // Check for auth error
          if (result.error?.includes('401')) {
            console.log('API key rejected by server, clearing config');
            config.apiKey = '';
            buildd = null;
            workerManager = null;
            saveConfig({ apiKey: '' });
            return Response.json({ error: 'API key invalid', needsSetup: true }, { status: 401, headers: corsHeaders });
          }
          return Response.json({ error: result.error || 'Failed to delete task' }, { status: 400, headers: corsHeaders });
        }
        return Response.json({ success: true }, { headers: corsHeaders });
      } catch (err: any) {
        return Response.json({ error: err.message || 'Failed to delete task' }, { status: 400, headers: corsHeaders });
      }
    }

    // Takeover an assigned task (force reassign + claim)
    if (path === '/api/takeover' && req.method === 'POST') {
      const body = await parseBody(req);
      const { taskId } = body;

      if (!taskId) {
        return Response.json({ error: 'taskId required' }, { status: 400, headers: corsHeaders });
      }

      try {
        // Force reassign the task (resets it to pending)
        const reassignResult = await buildd!.reassignTask(taskId, true);

        if (!reassignResult.reassigned) {
          return Response.json({
            error: reassignResult.reason || 'Cannot take over task',
            canTakeover: reassignResult.canTakeover,
            isStale: reassignResult.isStale,
          }, { status: 400, headers: corsHeaders });
        }

        // Fetch the individual task and claim it
        const task = await buildd!.getTask(taskId);

        if (!task) {
          return Response.json({ error: 'Task not found after reassign' }, { status: 404, headers: corsHeaders });
        }

        const worker = await workerManager!.claimAndStart(task, { byPerson: true });
        if (!worker) {
          return Response.json({ error: 'Failed to claim task after reassign' }, { status: 400, headers: corsHeaders });
        }

        return Response.json({ worker: toPublicWorker(worker), reassigned: true }, { headers: corsHeaders });
      } catch (err: any) {
        // Check for auth error
        if (err.message?.includes('401')) {
          console.log('API key rejected by server, clearing config');
          config.apiKey = '';
          buildd = null;
          workerManager = null;
          saveConfig({ apiKey: '' });
          return Response.json({ error: 'API key invalid', needsSetup: true }, { status: 401, headers: corsHeaders });
        }
        return Response.json({ error: err.message || 'Failed to take over task' }, { status: 400, headers: corsHeaders });
      }
    }

    // Worker actions for `buildd top` (runner-socket.ts WORKER_ACTIONS):
    // answer / message / pause / stop, each relayed to the buildd server route
    // the dashboard uses for the same button, so the result (or the server's
    // refusal reason) is exactly what the dashboard would get.
    const workerAction = req.method === 'POST' ? matchWorkerAction(path) : null;
    if (workerAction) {
      if (!buildd) {
        return Response.json({ error: 'Not configured', needsSetup: true }, { status: 401, headers: corsHeaders });
      }
      const body = await parseBody(req);
      const client = buildd;
      const result = await relayWorkerAction(workerAction.workerId, workerAction.action, body, (endpoint, payload) =>
        client.relayDashboardAction(endpoint, payload));
      return Response.json(result.body, { status: result.status, headers: corsHeaders });
    }

    // Send message to running worker session
    if (path.startsWith('/api/workers/') && path.endsWith('/send') && req.method === 'POST') {
      if (!workerManager) {
        return Response.json({ error: 'Not configured', needsSetup: true }, { status: 401, headers: corsHeaders });
      }
      const workerId = path.split('/')[3];
      const body = await parseBody(req);
      const success = await workerManager.sendMessage(workerId, body.message);
      if (!success) {
        return Response.json({ error: 'Worker not found or not running' }, { status: 404, headers: corsHeaders });
      }
      return Response.json({ ok: true }, { headers: corsHeaders });
    }

    // Checkpoints endpoint — returns file checkpoints for rollback
    if (path.startsWith('/api/workers/') && path.endsWith('/checkpoints') && req.method === 'GET') {
      if (!workerManager) {
        return Response.json({ error: 'Not configured' }, { status: 401, headers: corsHeaders });
      }
      const workerId = path.split('/')[3];
      const worker = workerManager.getWorker(workerId);
      if (!worker) {
        return Response.json({ error: 'Worker not found' }, { status: 404, headers: corsHeaders });
      }
      return Response.json({ checkpoints: worker.checkpoints || [] }, { headers: corsHeaders });
    }

    // Prompt suggestions endpoint — returns follow-up suggestions for completed workers
    if (path.startsWith('/api/workers/') && path.endsWith('/suggestions') && req.method === 'GET') {
      if (!workerManager) {
        return Response.json({ error: 'Not configured' }, { status: 401, headers: corsHeaders });
      }
      const workerId = path.split('/')[3];
      const worker = workerManager.getWorker(workerId);
      if (!worker) {
        return Response.json({ error: 'Worker not found' }, { status: 404, headers: corsHeaders });
      }
      return Response.json({
        suggestions: worker.promptSuggestions || [],
        lastAssistantMessage: worker.lastAssistantMessage || null,
      }, { headers: corsHeaders });
    }

    // Rollback endpoint — rewind files to a checkpoint
    if (path.startsWith('/api/workers/') && path.endsWith('/rollback') && req.method === 'POST') {
      if (!workerManager) {
        return Response.json({ error: 'Not configured', needsSetup: true }, { status: 401, headers: corsHeaders });
      }
      const workerId = path.split('/')[3];
      const body = await parseBody(req);
      const { checkpointUuid, dryRun } = body;

      if (!checkpointUuid) {
        return Response.json({ error: 'checkpointUuid required' }, { status: 400, headers: corsHeaders });
      }

      const result = await workerManager.rollback(workerId, checkpointUuid, dryRun === true);
      if (!result.success) {
        return Response.json({ error: result.error }, { status: 400, headers: corsHeaders });
      }
      return Response.json(result, { headers: corsHeaders });
    }

    // Sessions endpoint — list past sessions or get session messages via SDK
    if (path.startsWith('/api/workers/') && path.endsWith('/sessions') && req.method === 'GET') {
      if (!workerManager) {
        return Response.json({ error: 'Not configured' }, { status: 401, headers: corsHeaders });
      }
      const workerId = path.split('/')[3];
      const worker = workerManager.getWorker(workerId);
      if (!worker) {
        return Response.json({ error: 'Worker not found' }, { status: 404, headers: corsHeaders });
      }

      const sessionId = url.searchParams.get('sessionId');

      try {
        // Dynamic import — listSessions/getSessionMessages added in SDK v0.2.53/v0.2.59
        const sdk = await import('@anthropic-ai/claude-agent-sdk');

        if (sessionId) {
          // Get messages for a specific session
          if (typeof sdk.getSessionMessages !== 'function') {
            return Response.json({ error: 'getSessionMessages not available in this SDK version' }, { status: 501, headers: corsHeaders });
          }
          const limit = parseInt(url.searchParams.get('limit') || '50', 10);
          const offset = parseInt(url.searchParams.get('offset') || '0', 10);
          const messages = await sdk.getSessionMessages(sessionId, { limit, offset });
          return Response.json({ messages }, { headers: corsHeaders });
        } else {
          // List sessions scoped to worker's CWD
          if (typeof sdk.listSessions !== 'function') {
            return Response.json({ error: 'listSessions not available in this SDK version' }, { status: 501, headers: corsHeaders });
          }
          const session = workerManager.getSession(workerId);
          const cwd = session?.cwd || session?.repoPath || undefined;
          const sessions = await sdk.listSessions({ cwd });
          return Response.json({ sessions }, { headers: corsHeaders });
        }
      } catch (err: any) {
        console.error(`[Sessions] Error fetching sessions for worker ${workerId}:`, err.message);
        return Response.json({ error: err.message || 'Failed to fetch sessions' }, { status: 500, headers: corsHeaders });
      }
    }

    // Trace endpoint — returns tool calls and messages for a worker
    if (path.startsWith('/api/workers/') && path.endsWith('/trace') && req.method === 'GET') {
      if (!workerManager) {
        return Response.json({ error: 'Not configured' }, { status: 401, headers: corsHeaders });
      }
      const workerId = path.split('/')[3];
      const worker = workerManager.getWorker(workerId);
      if (!worker) {
        return Response.json({ error: 'Worker not found' }, { status: 404, headers: corsHeaders });
      }
      return Response.json({ toolCalls: worker.toolCalls, messages: worker.messages }, { headers: corsHeaders });
    }

    // Session logs endpoint — returns structured log entries from file
    if (path.startsWith('/api/workers/') && path.endsWith('/logs') && req.method === 'GET') {
      if (!workerManager) {
        return Response.json({ error: 'Not configured' }, { status: 401, headers: corsHeaders });
      }
      const workerId = path.split('/')[3];
      const maxLines = parseInt(url.searchParams.get('limit') || '100', 10);
      const logs = workerManager.getSessionLogs(workerId, maxLines);
      return Response.json({ logs }, { headers: corsHeaders });
    }

    // Command endpoint for direct access (when server relays or user accesses directly)
    if (path === '/cmd' && req.method === 'POST') {
      if (!workerManager) {
        return Response.json({ error: 'Not configured', needsSetup: true }, { status: 401, headers: corsHeaders });
      }
      const body = await parseBody(req);
      const { workerId, action, text } = body;

      if (!workerId || !action) {
        return Response.json({ error: 'workerId and action required' }, { status: 400, headers: corsHeaders });
      }

      const validActions = ['pause', 'resume', 'abort', 'message'];
      if (!validActions.includes(action)) {
        return Response.json({ error: `Invalid action. Must be one of: ${validActions.join(', ')}` }, { status: 400, headers: corsHeaders });
      }

      if (action === 'abort') {
        await workerManager.abort(workerId);
      } else if (action === 'message' && text) {
        const success = await workerManager.sendMessage(workerId, text);
        if (!success) {
          return Response.json({ error: 'Worker not found or not running' }, { status: 404, headers: corsHeaders });
        }
      }
      // pause/resume would need SDK support

      return Response.json({ ok: true, action }, { headers: corsHeaders });
    }

    // Worker-specific command shorthand
    if (path.startsWith('/api/workers/') && path.endsWith('/cmd') && req.method === 'POST') {
      if (!workerManager) {
        return Response.json({ error: 'Not configured', needsSetup: true }, { status: 401, headers: corsHeaders });
      }
      const workerId = path.split('/')[3];
      const body = await parseBody(req);
      const { action, text } = body;

      if (!action) {
        return Response.json({ error: 'action required' }, { status: 400, headers: corsHeaders });
      }

      if (action === 'abort') {
        await workerManager.abort(workerId);
      } else if (action === 'message' && text) {
        const success = await workerManager.sendMessage(workerId, text);
        if (!success) {
          return Response.json({ error: 'Worker not found or not running' }, { status: 404, headers: corsHeaders });
        }
      } else if (action === 'recover') {
        const { recoveryMode } = body;
        if (!recoveryMode || !['diagnose', 'complete', 'restart'].includes(recoveryMode)) {
          return Response.json({ error: 'recoveryMode required (diagnose|complete|restart)' }, { status: 400, headers: corsHeaders });
        }
        await workerManager.recover(workerId, recoveryMode);
      }

      return Response.json({ ok: true, action }, { headers: corsHeaders });
    }

    // Outbox status (pending sync items)
    if (path === '/api/outbox' && req.method === 'GET') {
      return Response.json({
        count: outbox.count(),
        entries: outbox.getEntries(),
      }, { headers: corsHeaders });
    }

    // Manual outbox flush
    if (path === '/api/outbox/flush' && req.method === 'POST') {
      if (outbox.count() === 0) {
        return Response.json({ flushed: 0, failed: 0, remaining: 0 }, { headers: corsHeaders });
      }
      const result = await outbox.flush();
      return Response.json(result, { headers: corsHeaders });
    }

    // Clear outbox
    if (path === '/api/outbox' && req.method === 'DELETE') {
      outbox.clear();
      return Response.json({ ok: true }, { headers: corsHeaders });
    }

    // Rescan local repos
    if (path === '/api/rescan' && req.method === 'POST') {
      const repos = await getRepos(true); // Force rescan
      return Response.json({ ok: true, count: repos.length }, { headers: corsHeaders });
    }

    // Combined workspaces endpoint - merges server workspaces with local repos
    if (path === '/api/combined-workspaces' && req.method === 'GET') {
      const localRepos = await getRepos(); // Use cached
      let serverWorkspaces: any[] = [];
      let serverError: string | null = null;
      if (buildd) {
        try {
          serverWorkspaces = await buildd.listWorkspaces();
        } catch (err: any) {
          serverError = err.message || 'Server unreachable';
          console.error('Failed to fetch server workspaces:', serverError);
        }
      }
      const isServerless = config.serverless || !config.apiKey;

      // Normalize git URL for comparison
      const normalizeUrl = (url: string | null) => {
        if (!url) return null;
        return url.toLowerCase()
          .replace(/\.git$/, '')
          .replace(/^https?:\/\/[^/]+\//, '')
          .replace(/^git@[^:]+:/, '');
      };

      // Extract org/owner from normalized URL
      const getOwner = (url: string | null) => {
        const normalized = normalizeUrl(url);
        if (!normalized) return null;
        const parts = normalized.split('/');
        return parts.length >= 2 ? parts[0] : null;
      };

      // Get set of orgs/owners from server workspaces
      const serverOwners = new Set<string>();
      for (const ws of serverWorkspaces) {
        const owner = getOwner(ws.repo);
        if (owner) serverOwners.add(owner);
      }

      // Build combined list
      const combined: any[] = [];
      const matchedLocalPaths = new Set<string>();

      // Process server workspaces
      for (const ws of serverWorkspaces) {
        const normalizedWsRepo = normalizeUrl(ws.repo);

        // Find matching local repo
        const localMatch = localRepos.find(r => r.normalizedUrl === normalizedWsRepo);

        if (localMatch) {
          matchedLocalPaths.add(localMatch.path);
          combined.push({
            id: ws.id,
            name: ws.name,
            repo: ws.repo,
            localPath: localMatch.path,
            status: 'ready', // Both server and local
            source: 'matched',
          });
        } else {
          combined.push({
            id: ws.id,
            name: ws.name,
            repo: ws.repo,
            localPath: null,
            status: 'needs-clone', // Server only, needs clone
            source: 'server',
          });
        }
      }

      // Add local-only repos (filtered by matching orgs, unless serverless)
      for (const repo of localRepos) {
        if (!matchedLocalPaths.has(repo.path) && repo.normalizedUrl) {
          const owner = getOwner(repo.remoteUrl);

          // Show all local repos when serverless, server unreachable, or no server workspaces
          // In server mode with workspaces, only show repos from matching orgs
          const shouldInclude = isServerless || serverError || serverOwners.size === 0 || (owner && serverOwners.has(owner));

          if (shouldInclude) {
            combined.push({
              id: null,
              name: repo.path.split('/').pop(),
              repo: repo.remoteUrl,
              localPath: repo.path,
              normalizedUrl: repo.normalizedUrl,
              status: 'local-only', // Local only, can sync to server
              source: 'local',
            });
          }
        }
      }

      // Sort: ready first, then needs-clone, then local-only
      const order = { ready: 0, 'needs-clone': 1, 'local-only': 2 };
      combined.sort((a, b) => order[a.status as keyof typeof order] - order[b.status as keyof typeof order]);

      return Response.json({
        workspaces: combined,
        serverless: isServerless,
        serverOwners: Array.from(serverOwners),
        ...(serverError ? { serverError } : {}),
      }, { headers: corsHeaders });
    }

    // Clone a server workspace locally
    if (path === '/api/workspaces/clone' && req.method === 'POST') {
      const body = await parseBody(req);
      const { workspaceId, repoUrl, targetPath } = body;

      if (!repoUrl) {
        return Response.json({ error: 'repoUrl required' }, { status: 400, headers: corsHeaders });
      }

      // Normalize GitHub-style slugs (e.g. "buildd-ai/buildd") to full URLs
      let cloneUrl = repoUrl;
      if (/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(cloneUrl)) {
        cloneUrl = `https://github.com/${cloneUrl}.git`;
      }

      const clonePath = targetPath || `${config.projectRoots[0]}/${cloneUrl.split('/').pop()?.replace('.git', '')}`;

      try {
        // Check if the target directory already exists
        if (existsSync(clonePath)) {
          const existingRemote = await getGitRemoteAsync(clonePath);
          if (existingRemote) {
            // Compare normalized URLs to see if it's the same repo
            const normalizedExisting = normalizeGitUrl(existingRemote);
            const normalizedRequested = normalizeGitUrl(cloneUrl);
            if (normalizedExisting && normalizedRequested && normalizedExisting === normalizedRequested) {
              // Same repo already exists - invalidate caches so it's discoverable
              cachedRepos = null;
              await resolver.scanGitRepos({ maxAgeMs: 0 });
              return Response.json({ ok: true, path: clonePath, alreadyExists: true, message: 'Repository already exists at path' }, { headers: corsHeaders });
            } else {
              return Response.json({
                error: `Directory already exists with a different remote (existing: ${existingRemote}, requested: ${cloneUrl})`,
              }, { status: 409, headers: corsHeaders });
            }
          } else {
            return Response.json({
              error: `Directory already exists at ${clonePath} but is not a git repository`,
            }, { status: 409, headers: corsHeaders });
          }
        }

        // Async: a clone takes minutes at worst, and a sync one froze the runner.
        // Same command line (through sh, posixShell()) and timeout as the execSync it replaces.
        await gitShellAsync(`git clone ${cloneUrl} "${clonePath}"`, { cwd: process.cwd(), timeoutMs: 120000 });

        // Invalidate caches so the new repo is immediately discoverable
        cachedRepos = null;
        await resolver.scanGitRepos({ maxAgeMs: 0 });

        return Response.json({ ok: true, path: clonePath }, { headers: corsHeaders });
      } catch (err: any) {
        return Response.json({ error: err.message }, { status: 500, headers: corsHeaders });
      }
    }

    // Discovered repos with server matching
    if (path === '/api/discovered-repos' && req.method === 'GET') {
      const repos = await getRepos(); // Use cached
      if (!buildd) {
        // No server connection - return all local repos as unmatched
        return Response.json({
          matched: [],
          unmatchedInOrg: [],
          unmatchedExternal: repos.map(r => ({
            path: r.path,
            remoteUrl: r.remoteUrl,
            owner: getOwnerFromUrl(r.normalizedUrl),
            repo: getRepoNameFromUrl(r.normalizedUrl),
            provider: null,
            inOrg: false,
          })),
        }, { headers: corsHeaders });
      }

      try {
        const repoDescriptors = repos
          .filter(r => r.remoteUrl)
          .map(r => ({
            path: r.path,
            remoteUrl: r.remoteUrl,
            owner: getOwnerFromUrl(r.normalizedUrl),
            repo: getRepoNameFromUrl(r.normalizedUrl),
            provider: null,
          }));
        const result = await buildd.matchRepos(repoDescriptors);
        return Response.json(result, { headers: corsHeaders });
      } catch (err: any) {
        console.error('Failed to match repos:', err.message);
        return Response.json({
          matched: [],
          unmatchedInOrg: [],
          unmatchedExternal: [],
          error: err.message,
        }, { headers: corsHeaders });
      }
    }

    // Legacy local repos endpoint
    if (path === '/api/local-repos' && req.method === 'GET') {
      const repos = await getRepos(); // Use cached
      return Response.json({ repos }, { headers: corsHeaders });
    }

    // Create workspace from local repo
    if (path === '/api/local-repos/sync' && req.method === 'POST') {
      if (!buildd) {
        return Response.json({ error: 'Not configured', needsSetup: true }, { status: 401, headers: corsHeaders });
      }

      const body = await parseBody(req);
      const { repoPath, name } = body;

      if (!repoPath) {
        return Response.json({ error: 'repoPath required' }, { status: 400, headers: corsHeaders });
      }

      // Get git remote for this repo
      const repos = await resolver.scanGitRepos();
      const repo = repos.find(r => r.path === repoPath);

      if (!repo || !repo.remoteUrl) {
        return Response.json({ error: 'Not a git repository or no remote configured' }, { status: 400, headers: corsHeaders });
      }

      // Create workspace on server
      try {
        const workspace = await buildd.createWorkspace({
          name: name || repo.path.split('/').pop() || 'unnamed',
          repoUrl: repo.remoteUrl,
        });
        return Response.json({ workspace }, { headers: corsHeaders });
      } catch (err: any) {
        return Response.json({ error: err.message }, { status: 500, headers: corsHeaders });
      }
    }

    // List workspace skills
    if (path === '/api/skills/list' && req.method === 'POST') {
      if (!buildd) {
        return Response.json({ error: 'Not configured', needsSetup: true }, { status: 401, headers: corsHeaders });
      }

      const body = await parseBody(req);
      const { workspaceId, enabled } = body;

      if (!workspaceId) {
        return Response.json({ error: 'workspaceId required' }, { status: 400, headers: corsHeaders });
      }

      try {
        const skills = await buildd.listWorkspaceSkills(workspaceId, enabled);
        return Response.json({ skills }, { headers: corsHeaders });
      } catch (err: any) {
        return Response.json({ error: err.message || 'Failed to list skills' }, { status: 502, headers: corsHeaders });
      }
    }

    // Toggle skill enabled status
    if (path === '/api/skills/toggle' && req.method === 'POST') {
      if (!buildd) {
        return Response.json({ error: 'Not configured', needsSetup: true }, { status: 401, headers: corsHeaders });
      }

      const body = await parseBody(req);
      const { workspaceId, skillId, enabled } = body;

      if (!workspaceId || !skillId || typeof enabled !== 'boolean') {
        return Response.json({ error: 'workspaceId, skillId, and enabled (boolean) required' }, { status: 400, headers: corsHeaders });
      }

      try {
        const skill = await buildd.patchWorkspaceSkill(workspaceId, skillId, { enabled });
        return Response.json({ skill }, { headers: corsHeaders });
      } catch (err: any) {
        return Response.json({ error: err.message || 'Failed to toggle skill' }, { status: 502, headers: corsHeaders });
      }
    }

    // Delete a workspace skill
    if (path === '/api/skills/delete' && req.method === 'DELETE') {
      if (!buildd) {
        return Response.json({ error: 'Not configured', needsSetup: true }, { status: 401, headers: corsHeaders });
      }

      const body = await parseBody(req);
      const { workspaceId, skillId } = body;

      if (!workspaceId || !skillId) {
        return Response.json({ error: 'workspaceId and skillId required' }, { status: 400, headers: corsHeaders });
      }

      try {
        await buildd.deleteWorkspaceSkill(workspaceId, skillId);
        return Response.json({ success: true }, { headers: corsHeaders });
      } catch (err: any) {
        return Response.json({ error: err.message || 'Failed to delete skill' }, { status: 502, headers: corsHeaders });
      }
    }

    // Auto-update endpoints
    if (path === '/api/update/check' && req.method === 'GET') {
      return Response.json({
        currentCommit: updateState.currentCommit,
        latestCommit: updateState.latestCommit,
        updateAvailable: updateState.updateAvailable,
        updating: updateState.updating,
      }, { headers: corsHeaders });
    }

    // Routed through the exact same gate + orchestration as /api/update (see
    // manualUpdateDeps above) — this used to only check `updateState.updating`,
    // which meant it could fire from a non-local caller, while tasks were
    // running, or with a dirty tree, and it applied the update synchronously
    // (execSync) with no health probe before restarting.
    if (path === '/api/update/apply' && req.method === 'POST') {
      const gate = evaluateManualUpdateGate({
        isLocalPeer,
        updating: updateState.updating,
        workers: workerManager ? workerManager.getWorkers() : [],
        treeClean: isWorkingTreeClean(),
      });
      if (!gate.ok) {
        return Response.json(gate.body, { status: gate.status, headers: corsHeaders });
      }

      const outcome = await performManualUpdate('manual update via /api/update/apply', manualUpdateDeps);
      return Response.json(outcome.body, { status: outcome.status, headers: corsHeaders });
    }

    // =============================================================================
    // HISTORY API
    // =============================================================================

    if (path === '/api/history/stats' && req.method === 'GET') {
      try {
        const stats = getHistoryStats();
        return Response.json(stats, { headers: corsHeaders });
      } catch (err: any) {
        return Response.json({ error: err.message }, { status: 500, headers: corsHeaders });
      }
    }

    if (path.startsWith('/api/history/') && req.method === 'GET') {
      const workerId = path.slice('/api/history/'.length);
      if (workerId && workerId !== 'stats') {
        try {
          const session = getSession(workerId);
          if (!session) {
            return Response.json({ error: 'Session not found' }, { status: 404, headers: corsHeaders });
          }
          const archived = getArchivedData(workerId);
          return Response.json({ ...session, archived }, { headers: corsHeaders });
        } catch (err: any) {
          return Response.json({ error: err.message }, { status: 500, headers: corsHeaders });
        }
      }
    }

    if (path === '/api/history' && req.method === 'GET') {
      try {
        const params = url.searchParams;
        const result = searchSessions({
          q: params.get('q') || undefined,
          workspace: params.get('workspace') || undefined,
          status: params.get('status') || undefined,
          from: params.get('from') ? parseInt(params.get('from')!) : undefined,
          to: params.get('to') ? parseInt(params.get('to')!) : undefined,
          sort: (params.get('sort') as any) || undefined,
          dir: (params.get('dir') as any) || undefined,
          page: params.get('page') ? parseInt(params.get('page')!) : undefined,
          limit: params.get('limit') ? parseInt(params.get('limit')!) : undefined,
        });
        return Response.json(result, { headers: corsHeaders });
      } catch (err: any) {
        return Response.json({ error: err.message }, { status: 500, headers: corsHeaders });
      }
    }

    // Debug endpoints for workspace resolution testing
    if (path === '/api/debug/directories' && req.method === 'GET') {
      return Response.json({
        projectRoots: resolver.getProjectRoots(),
        directories: resolver.listLocalDirectories(),
        pathOverrides: resolver.getPathOverrides(),
        gitRepos: await resolver.scanGitRepos({ maxAgeMs: 0 }),
      }, { headers: corsHeaders });
    }

    if (path === '/api/debug/resolve' && req.method === 'POST') {
      const body = await parseBody(req);
      const { id, name, repo } = body;
      if (!name) {
        return Response.json({ error: 'name is required' }, { status: 400, headers: corsHeaders });
      }
      const debug = await resolver.debugResolve({ id: id || '', name, repo });
      return Response.json(debug, { headers: corsHeaders });
    }

    if (path === '/api/debug/resolve-all' && req.method === 'GET') {
      // Fetch all workspaces from API and try to resolve each one
      const workspaces = buildd ? await buildd.listWorkspaces() : [];
      const results = [];
      for (const ws of workspaces as any[]) {
        results.push({
          workspace: { id: ws.id, name: ws.name, repo: ws.repo },
          ...(await resolver.debugResolve({ id: ws.id, name: ws.name, repo: ws.repo })),
        });
      }
      return Response.json({
        projectRoots: config.projectRoots,
        localDirectories: resolver.listLocalDirectories(),
        pathOverrides: resolver.getPathOverrides(),
        workspaces: results,
      }, { headers: corsHeaders });
    }

    if (path === '/api/debug/override' && req.method === 'POST') {
      const body = await parseBody(req);
      const { workspaceName, localPath } = body;
      if (!workspaceName || !localPath) {
        return Response.json({ error: 'workspaceName and localPath required' }, { status: 400, headers: corsHeaders });
      }
      resolver.setPathOverride(workspaceName, localPath);
      return Response.json({ ok: true, overrides: resolver.getPathOverrides() }, { headers: corsHeaders });
    }

    // Debug internals — expose WorkerManager + PusherManager state for dashboard
    if (path === '/api/debug/internals' && req.method === 'GET') {
      const state = workerManager.getInternalState();
      return Response.json(state, { headers: corsHeaders });
    }

    // Debug claims — recent claim log entries
    if (path === '/api/debug/claims' && req.method === 'GET') {
      const now = Date.now();
      const entries = readClaimLogs(50).map(e => ({ ...e, words: claimEntryWords(e, now) }));
      return Response.json({ entries }, { headers: corsHeaders });
    }

    // Doctor — self-diagnostics and auto-fix
    if (path === '/api/doctor' && req.method === 'GET') {
      const { runDiagnostics, checkLocalModels } = await import('./doctor');
      const localModels = workerManager?.localModelsStatus ? checkLocalModels(workerManager.localModelsStatus()) : undefined;
      // This process's own isolation record, the one its heartbeat carries.
      const report = withClaimHealthCheck(runDiagnostics({ isolation: getIsolationRecord(), runnerProcess: ownRunnerProcessCheck(), localModels }));
      return Response.json(report, { headers: corsHeaders });
    }

    if (path === '/api/doctor/fix' && req.method === 'POST') {
      const { runDiagnostics, autoFix } = await import('./doctor');
      const report = runDiagnostics({ runnerProcess: ownRunnerProcessCheck() });
      const fixes = autoFix(report);
      // Re-run diagnostics after fixes
      const afterReport = withClaimHealthCheck(runDiagnostics({ isolation: getIsolationRecord(), runnerProcess: ownRunnerProcessCheck() }));
      return Response.json({ fixes, report: afterReport }, { headers: corsHeaders });
    }

    // Static files — serve debug UI (single HTML file)
    if (path === '/' || path === '/index.html') {
      const debugHtml = join(import.meta.dir, '..', 'ui-debug', 'debug.html');
      try {
        const raw = readFileSync(debugHtml, 'utf8');
        // Only a local peer receives the local token; a remote viewer gets the read-only page.
        const content = isLocalPeer && localToken ? injectLocalToken(raw, localToken.token) : raw;
        return new Response(content, {
          headers: { 'Content-Type': 'text/html', 'Cache-Control': 'no-cache' },
        });
      } catch {
        return new Response('Debug UI not found', { status: 404 });
      }
    }

    // Legacy static files (kept for API endpoints above)
    if (path === '/icon.png') {
      return serveStatic('icon.png', req);
    }

    return new Response('Not found', { status: 404 });
}

function localServerError(err: Error): Response {
  // Return JSON errors instead of Bun's HTML error overlay
  console.error('Unhandled server error:', err.message);
  return Response.json(
    { error: err.message || 'Internal server error' },
    { status: 500 },
  );
}

const server = DEBUG_MODE ? Bun.serve({
  port: PORT,
  hostname: BIND_HOST,
  development: false, // Disable Bun's HTML error overlay; we handle errors in JSON
  idleTimeout: 120, // 2 minutes for long-running requests
  fetch: (req, srv) => handleLocalRequest(req, { remoteAddr: srv.requestIP(req)?.address ?? null, viaSocket: false }),
  error: localServerError,
}) : null;

// The runner socket (bound at startup, above) now answers everything the
// --debug server does, in headless mode too.
socketHandler = (req) => handleLocalRequest(req, { remoteAddr: null, viaSocket: true });

// Socket watchdog: the runner asks its own socket for /health every minute. A
// socket that accepts and never answers cuts `buildd top`, `hold` and `stop`
// off from a runner that is otherwise working, so a miss is logged with the
// requests still open, and two in a row rebind the socket.
const socketWatchdog = runnerSocket ? createSocketWatchdog({
  server: runnerSocket,
  log: (m) => console.log(m),
  warn: (m) => console.error(m),
}) : null;
if (socketWatchdog) setInterval(() => { void socketWatchdog.tick(); }, SOCKET_WATCHDOG_INTERVAL_MS);
/** The doctor's runner-process line, run by this runner on itself. */
const ownRunnerProcessCheck = () => socketHealthCheck(socketWatchdog?.state() ?? null);

const localUrl = `http://localhost:${PORT}`;

// Repos for the banner count: the disk cache, or an async scan when there is none.
const repos = process.env.BUILDD_HEALTH_PROBE === '1' ? [] : await getRepos(); // the health probe skips the scan (updater.ts HEALTH_PROBE_ENV)

// ── Startup banner ──────────────────────────────────────────────────────────

// Colours come from the shared terminal palette (terminal-palette.ts), themed
// from the environment only (BUILDD_THEME, COLORFGBG, else Night). The banner
// never queries the terminal: a runner started with `buildd &` would be
// stopped by the shell for touching the TTY. Values are the terminal's own
// foreground (R-17). NO_COLOR or a non-TTY drops every colour.
const PAL = bannerPalette();
for (const line of renderBanner({
  version: PKG_VERSION,
  commit: updateState.currentCommit ? updateState.currentCommit.slice(0, 7) : '',
  debug: DEBUG_MODE,
  port: PORT,
  server: config.builddServer,
  apiKey: config.apiKey || '',
  socketPath: runnerSocket?.path ?? null,
  localUrl,
  remoteUrl: config.localUiUrl || null,
  bindHost: BIND_HOST,
  tokenPath: localToken?.path ?? null,
  repos: repos.length,
  reposCached: reposLoadedFromCache,
  roots: projectRoots.length,
  serverless: !!config.serverless,
  // The health probe never claims, so it skips the sandbox probes too.
  sandbox: process.env.BUILDD_HEALTH_PROBE === '1' ? undefined : sandboxPosture(getIsolationRecord()).backends,
}, PAL)) console.log(line);

// Auto-install HTTP MCP for onboarded repos (non-blocking)
async function autoInstallMcp() {
  if (!buildd || !config.apiKey) return;

  const reposWithRemotes = repos.filter(r => r.normalizedUrl);
  if (reposWithRemotes.length === 0) return;

  const repoDescriptors = reposWithRemotes.map(r => ({
    path: r.path,
    remoteUrl: r.remoteUrl,
    owner: getOwnerFromUrl(r.normalizedUrl),
    repo: getRepoNameFromUrl(r.normalizedUrl),
    provider: null,
  }));

  try {
    const result = await buildd.matchRepos(repoDescriptors);
    const matched = result.matched || [];
    if (matched.length === 0) return;

    const serverUrl = config.builddServer || 'https://buildd.dev';

    for (const match of matched) {
      if (!match.path || !match.owner || !match.repo) continue;

      const mcpJsonPath = join(match.path, '.mcp.json');
      const repoSlug = `${match.owner}/${match.repo}`;

      const desiredUrl = `${serverUrl}/api/mcp?repo=${repoSlug}`;

      // Check if already configured
      try {
        if (existsSync(mcpJsonPath)) {
          const existing = JSON.parse(readFileSync(mcpJsonPath, 'utf-8'));
          const currentUrl = existing?.mcpServers?.buildd?.url;
          if (currentUrl === desiredUrl) continue; // Already correct
          // Merge: update buildd entry, keep others
          existing.mcpServers = existing.mcpServers || {};
          existing.mcpServers.buildd = {
            type: 'http',
            url: desiredUrl,
            headers: { Authorization: 'Bearer ${BUILDD_API_KEY}' },
          };
          writeFileSync(mcpJsonPath, JSON.stringify(existing, null, 2) + '\n');
          console.log(`  Updated MCP config: ${mcpJsonPath}`);
          continue;
        }
      } catch {
        // File exists but invalid JSON — overwrite
      }

      // Create new .mcp.json
      const mcpConfig = {
        mcpServers: {
          buildd: {
            type: 'http',
            url: desiredUrl,
            headers: { Authorization: 'Bearer ${BUILDD_API_KEY}' },
          },
        },
      };
      writeFileSync(mcpJsonPath, JSON.stringify(mcpConfig, null, 2) + '\n');
      console.log(`  Installed MCP config: ${mcpJsonPath}`);
    }
  } catch (err: any) {
    // Non-fatal — don't block startup
    console.error('  MCP auto-install failed:', err.message);
  }
}

autoInstallMcp();

// Browser auto-open: first interactive start only (browser-open.ts). The
// restart marker is read at boot, before anything can write a new one.
const STARTED_AFTER_RESTART = consumeRestartMarker(BUILDD_DIR);

function shouldOpenBrowser(): boolean {
  let lastOpenAt: number | null = null;
  try {
    if (existsSync(BROWSER_OPEN_FILE)) {
      const t = parseInt(readFileSync(BROWSER_OPEN_FILE, 'utf-8').trim(), 10);
      if (!Number.isNaN(t)) lastOpenAt = t;
    }
  } catch {}
  return shouldAutoOpenBrowser({
    preference: true,
    isTTY: process.stdin.isTTY ?? false,
    env: process.env as Record<string, string | undefined>,
    restartMarkerPresent: STARTED_AFTER_RESTART,
    lastOpenAt,
    now: Date.now(),
  });
}

function markBrowserOpened() {
  try {
    writeFileSync(BROWSER_OPEN_FILE, String(Date.now()));
  } catch {}
}

(async () => {
  // Browser auto-open only in debug mode
  if (!DEBUG_MODE) return;

  // Check if this is first run (openBrowser preference not set)
  if (savedConfig.openBrowser === undefined) {
    // Skip interactive prompt when running without a TTY (e.g. in screen, CI)
    const isTTY = process.stdin.isTTY ?? false;
    if (!isTTY) {
      saveConfig({ openBrowser: false });
    } else {
      console.log('');
      const shouldOpen = await promptYesNo('Auto-open browser on startup?');
      saveConfig({ openBrowser: shouldOpen });

      if (shouldOpen && shouldOpenBrowser()) {
        console.log('Opening browser...');
        void openInBrowser(localUrl);
        markBrowserOpened();
      }
      console.log(`Preference saved. Change anytime in ${CONFIG_FILE}`);
    }
  } else if (savedConfig.openBrowser && shouldOpenBrowser()) {
    void openInBrowser(localUrl);
    markBrowserOpened();
  }
})();

// =============================================================================
// AUTO-UPDATE (drain-before-restart — see update-drain.ts)
// =============================================================================
// Checks every 60s. Once an update is eligible the runner stops claiming; it
// applies immediately if idle, otherwise after running workers finish or the
// drain window expires, whichever comes first.
// =============================================================================

// `updateDrain` is created near the top, before any WorkerManager (boot hold).

function getActiveWorkerCount(): number {
  if (!workerManager) return 0;
  return Array.from(workerManager.getWorkers()).filter(
    (w: any) => w.status === 'working' || w.status === 'waiting' || w.status === 'stale'
  ).length;
}

// Workers whose session dies on restart. `waiting` is excluded on purpose: a
// parked worker keeps its status across a restart and resumes on its answer.
function getDrainBlockingWorkers(): LocalWorker[] {
  if (!workerManager) return [];
  return Array.from(workerManager.getWorkers()).filter(
    (w: LocalWorker) => w.status === 'working' || w.status === 'stale'
  );
}

if (isAutoUpdateDisabled()) {
  console.log(
    '[update] BUILDD_DISABLE_AUTO_UPDATE is set — the idle self-updater is OFF. ' +
    'Manual /api/update and the commit-drift restart still work.',
  );
}

/**
 * R-2: the window just opened. Each running agent whose task estimate says it
 * finishes inside the window may finish; every other one (and one with no
 * estimate, or when the estimates cannot be read) is paused now, at its next
 * safe point.
 */
async function planUpdateDrain(running: LocalWorker[]): Promise<void> {
  const wm = workerManager;
  if (!wm || running.length === 0) return;
  let estimates: Record<string, number | null> = {};
  try {
    estimates = await withTimeout(buildd?.getWorkerEstimates(running.map(w => w.id)) ?? Promise.resolve({}), 10_000, {});
  } catch (err: any) {
    console.warn(`[update-drain] task estimates unavailable (${err?.message ?? err}): pausing every running agent`);
  }
  const now = Date.now();
  const plan = planDrain(
    running.map(w => ({ workerId: w.id, startedAt: w.startedAt ?? null, estimateMinutes: estimates[w.id] ?? null })),
    now,
    updateDrain.config.windowMs,
  );
  for (const id of plan.finish) console.log(`[update-drain] ${id} finishes before the update (${plan.why[id]})`);
  for (const id of plan.pause) console.log(`[update-drain] pausing ${id} for the update (${plan.why[id]})`);
  await wm.pauseForUpdate(plan.pause);
  wm.sendHeartbeatNow().catch(() => {});
}

/**
 * R-3, R-4: right before the update applies. Pauses anything still running
 * (within the stop grace, a checkpoint commit for one mid-tool), then commits
 * and pushes every paused agent's branch. Bounded: the pushes run in parallel,
 * each within its own budget.
 */
async function prepareAgentsForUpdate(reason: string): Promise<void> {
  const wm = workerManager;
  if (!wm) return;
  for (const w of getDrainBlockingWorkers()) {
    console.warn(`[update-drain] pausing in-flight worker ${w.id} for the update (${reason}; task ${w.taskId}: ${w.taskTitle})`);
  }
  try {
    await wm.prepareForUpdate();
  } catch (err: any) {
    console.error(`[update-drain] preparing agents for the update failed: ${err?.message ?? err} (the stop pause still runs before the restart)`);
  }
  // The server hears "updating" with the paused agents before the process goes.
  await withTimeout(wm.sendHeartbeatNow(), 5_000, undefined).catch(() => {});
}

let updateTickRunning = false;

/** One self-update tick (drift check, then the drain). Every 60s, every 10s while draining, and when the version arrives. */
async function updateTick(): Promise<void> {
  if (updateTickRunning) return;
  updateTickRunning = true;
  try {
    await updateTickBody();
  } finally {
    updateTickRunning = false;
  }
}

async function updateTickBody(): Promise<void> {
  const activeCount = getActiveWorkerCount();
  updateCanary.tick();

  // Track idle state
  if (activeCount > 0) {
    updateState.lastIdleAt = null; // Reset — not idle
  } else if (!updateState.lastIdleAt) {
    updateState.lastIdleAt = Date.now(); // Just became idle
  }

  // Watchdog: `updating` gates both the auto-updater below and the drift check
  // that follows, so a flag stuck true silences both and reproduces the
  // original failure — tree moves on, process keeps its old modules, nothing
  // logs. Every path that sets it either exits or clears it in a catch, but
  // only for failures that THROW; an await that hangs leaves it set forever.
  // Clear it rather than exiting: the drift check immediately below is the
  // tested recovery path and it waits for idle, so unwedging is enough.
  if (isUpdateStuck(updateState.updating, updateState.updatingSince, Date.now())) {
    const heldMin = Math.round((Date.now() - updateState.updatingSince!) / 60_000);
    console.error(`[update-watchdog] 'updating' has been set for ${heldMin}min — the update path is wedged, not slow. Clearing it so drift detection can recover.`);
    setUpdating(false);
  }

  // Drift check: the on-disk HEAD no longer matches the commit this process
  // loaded. This is a fresh disk read each tick, so it catches drift from
  // ANY external cause — self-heal's fixGitBranch (since removed), a host-level force-reset —
  // not just this runner's own update paths, and it's cheap enough to run
  // every 60s. See hasCommitDrift's doc comment for why this matters.
  const diskCommit = getDiskCommit();
  const drifted = hasCommitDrift(diskCommit, updateState.currentCommit);
  if (drifted && !updateState.updating) {
    if (activeCount === 0) {
      console.error(`[drift] on-disk HEAD ${diskCommit!.slice(0, 7)} no longer matches running commit ${updateState.currentCommit!.slice(0, 7)} — restarting now (idle)`);
      pendingTreeSyncRestart = false;
      scheduleGracefulRestart(`tree drift: disk ${diskCommit!.slice(0, 7)} vs running ${updateState.currentCommit!.slice(0, 7)}`);
    } else if (!pendingTreeSyncRestart) {
      pendingTreeSyncRestart = true;
      console.error(`[drift] on-disk HEAD ${diskCommit!.slice(0, 7)} no longer matches running commit ${updateState.currentCommit!.slice(0, 7)} — ${activeCount} active worker(s), restart deferred until idle`);
    }
  } else if (!drifted) {
    pendingTreeSyncRestart = false;
  }

  // An update is eligible when: the operator has not disabled auto-update, an
  // update is available, we are not already updating, and this target still
  // has attempts left AND has not already been abandoned. Idleness is NOT part
  // of eligibility any more — requiring it meant a busy runner never updated.
  // The drain decides WHEN: it halts claims at once and applies when idle,
  // drained, or out of time.
  //
  // The skip latch is the part that makes the retry cap real. It used to be
  // reachable only through a throwing failure: a no-op reset counted as a
  // success, restarted the process, and re-initialised the per-process counter
  // — so the loop had no bound at all.
  const now = Date.now();
  const drainBlocking = getDrainBlockingWorkers();
  const decision = updateDrain.tick({
    eligible:
      updateState.updateAvailable &&
      !updateState.updating &&
      !canaryRollbackInFlight &&
      !isAutoUpdateDisabled() &&
      canAttemptAutoUpdate({
        target: updateState.latestCommit,
        skipped: skippedUpdateTargets,
        retriesSpent: updateState.autoUpdateRetries,
        spentAgainstCommit: updateState.autoUpdateRetriesCommit,
        lastIdleAt: now,
        now,
        idleDelayMs: 0,
      }),
    busy: drainBlocking.length,
    now,
  });
  if (decision.action === 'wait' && decision.started) {
    await planUpdateDrain(drainBlocking);
    return;
  }
  if (decision.action === 'apply') {
    const target = updateState.latestCommit;
    // A new target gets a fresh budget. Previously the counter was only reset
    // on the updateAvailable false -> true edge, which a runner that is already
    // stale never crosses — so three failures wedged auto-update until a manual
    // restart.
    if (updateState.autoUpdateRetriesCommit !== target) {
      updateState.autoUpdateRetries = 0;
      updateState.autoUpdateRetriesCommit = target;
    }
    console.log(`Auto-updating (drain: ${decision.reason})... (attempt ${updateState.autoUpdateRetries + 1}/${AUTO_UPDATE_RETRY_LIMIT})`);
    setUpdating(true);
    updateState.autoUpdateRetries++;
    const prevCommit = updateState.currentCommit;
    broadcast({ type: 'update_started' });

    // `updating` gates both this block and the drift check, so it MUST be
    // cleared on every exit path that does not restart. That is this
    // try/finally — not the watchdog, which only limits the damage of a wedge
    // rather than preventing one.
    let restartScheduled = false;
    // Set once the agents were paused for this update: an apply that does not
    // restart continues them here, on the version they paused on.
    let pausedForThisUpdate = false;
    // applyUpdate already put code and packages back (task c08b35ae): a second
    // rollback would reinstall for nothing.
    let alreadyRolledBack = false;
    try {
      await gitAsync(['fetch', 'origin', BRANCH], BUILDD_DIR, 30_000);

      // Reachability, re-checked against the freshly-fetched ref and BEFORE
      // anything destructive. `setLatestCommit` already refused unreachable
      // targets, but the branch head moves between then and now, and this is
      // the check that stands between an unreachable target and a `git reset
      // --hard`. An unreachable target is abandoned, not retried: retrying is
      // the loop.
      const branchHead = await getTrackedBranchHead();
      if (!isUpdateTargetReachable(target, branchHead, prevCommit)) {
        const detail =
          `target ${target?.slice(0, 7) ?? 'unknown'} is not the head of the tracked branch '${BRANCH}' ` +
          `(origin/${BRANCH} is ${branchHead?.slice(0, 7) ?? 'unknown'}, HEAD is ${prevCommit?.slice(0, 7) ?? 'unknown'})`;
        console.error(`Auto-update refused — ${detail}. This runner cannot reach that commit; abandoning it instead of retrying.`);
        abandonUpdateTarget(target);
        broadcast({ type: 'update_failed', error: `Auto-update refused — ${detail}` });
        return;
      }

      // Nothing is killed by an update: pause what still runs, push every
      // paused agent's checkpoint, then apply (R-3, R-4).
      pausedForThisUpdate = true;
      await prepareAgentsForUpdate(decision.reason);

      // Same clean-reinstall the manual endpoints use (fetches again — cheap
      // and idempotent — then resets to origin/$BRANCH and reinstalls).
      const applied = await applyUpdate();
      if (!applied.success) {
        alreadyRolledBack = applied.rolledBack === true;
        throw new Error(applied.error || 'Update failed');
      }
      const newCommit = applied.newCommit ?? null;

      // The no-progress guard, BEFORE the health probe: if the tree did not
      // move there is nothing new to boot, and booting the same code to justify
      // a restart into the same code is the whole defect. `Auto-updated to
      // <the same commit>` is now impossible to log.
      if (isNoProgressUpdate(prevCommit, newCommit)) {
        const detail =
          `the reset did not move HEAD (still ${newCommit?.slice(0, 7) ?? 'unknown'}) while target was ` +
          `${target?.slice(0, 7) ?? 'unknown'}`;
        console.error(
          `Auto-update FAILED — ${detail}. A no-op update is not a success: not restarting, and abandoning this target ` +
          'so it is never retried (a restart would reset the retry budget and loop).',
        );
        abandonUpdateTarget(target);
        broadcast({ type: 'update_failed', error: `Auto-update made no progress — ${detail}` });
        return;
      }

      // Gate the restart on the new build actually booting. Exiting 75 into a
      // build that cannot boot is bad under both launchers, differently: the
      // CLI launcher takes the runner offline for good, the Coder-template
      // launcher crash-loops it every 5s. See runHealthProbe's doc comment —
      // neither launcher's behaviour is the universal one.
      const health = await runHealthProbe();

      if (!health.ok && prevCommit) {
        // This rollback used to be the one outcome that logged NOTHING — not a
        // success, not a failure. It is why a permanently-failing health check
        // went undiagnosed for days while the fleet silently reset itself to the
        // same stale commit three times a release. Say so, and say why.
        console.error(`Auto-update health check failed — rolling back to ${prevCommit.slice(0, 7)}: ${health.detail}`);
        await rollbackTo(prevCommit);
        broadcast({ type: 'update_failed', error: `Auto-update health check failed — rolled back: ${health.detail}` });
        return;
      }
      if (!health.ok) {
        // Nothing to roll back to, so the tree keeps the new code and the
        // running process keeps its old modules. The drift check restarts us.
        console.error(`Auto-update health check failed and no previous commit is known: ${health.detail}`);
        broadcast({ type: 'update_failed', error: health.detail });
        return;
      }

      console.log(`Auto-updated ${prevCommit?.slice(0, 7)} → ${newCommit?.slice(0, 7)}`);
      broadcast({ type: 'update_complete', newCommit: newCommit?.slice(0, 7) });

      restartScheduled = true;
      scheduleGracefulRestart('idle auto-update', { pauseCause: 'update' });
    } catch (err: any) {
      if (prevCommit && !alreadyRolledBack) {
        try {
          await rollbackTo(prevCommit);
        } catch { /* best effort */ }
      }
      console.error('Auto-update failed:', err.message);
      if (updateState.autoUpdateRetries >= AUTO_UPDATE_RETRY_LIMIT) {
        console.error(`Auto-update retries exhausted for ${target?.slice(0, 7) ?? 'unknown'} — will not retry until a newer commit is published`);
      }
      broadcast({ type: 'update_failed', error: err.message });
    } finally {
      // scheduleGracefulRestart sets `updating` itself and exits the process;
      // clearing it here would race that. Every other path clears it — and
      // releases the drain's claim halt, since no restart is coming.
      if (!restartScheduled) {
        setUpdating(false);
        updateDrain.applyFailed('see the auto-update log line above');
        if (pausedForThisUpdate) {
          void workerManager?.continueRestoredAgents().catch((err) => console.warn('[update-drain] continuing the paused agents failed:', err));
        }
      }
    }
  }
}

setInterval(() => { void updateTick(); }, 60_000); // Check every 60 seconds
// While a drain is open, notice within seconds that every agent has finished
// or paused, so the update applies then and not up to a minute later.
setInterval(() => { if (updateDrain.isDraining()) void updateTick(); }, 10_000);

// Periodic self-heal: run doctor checks every 30 minutes and auto-fix silently
// Doctor uses synchronous git and filesystem checks. Run it in a child so
// the local socket continues serving health and worker requests during repairs.
setInterval(createPeriodicSelfHeal(), 60_000);

// Liveness heartbeat: a positive log signal so host-level monitors that watch
// stdout staleness can distinguish "runner idle" from "runner wedged". Worker
// activity / pusher reconnects / update checks aren't guaranteed during quiet
// periods, so without this the log can stay silent for hours on a healthy runner.
//
// Honest heartbeat: only claim "runner alive" when the server has actually been
// reachable recently. A runner wedged on an unreachable server (e.g. a stale
// localhost builddServer) would otherwise keep logging "alive" while failing
// every claim — which is exactly what hid the 2026-06-22 outage. When contact is
// stale we emit a DEGRADED line instead, so a host monitor keyed on "runner alive"
// freshness (and humans reading the log) see the truth.
// The stale threshold and the claim-5xx-streak rule live in heartbeatState. A connected
// Pusher socket counts as contact: an idle presence-connected runner makes no HTTP calls.
setInterval(() => {
  const { degraded, reason } = heartbeatState(getLastServerContactAt(), Date.now(), undefined, getPusherConfirmedAt());
  emitHeartbeatTick(degraded, reason);
}, 60_000);

// Heartbeat watchdog (2026-11-22: a runner stopped heartbeating with the process
// still up and nothing logged, so the server showed it offline and it never took
// the next update). When the liveness timer stops firing, a beat hangs, or no beat
// lands for HEARTBEAT_STALE_MS on a transport fault, log an error and restart the
// way an update does: agents pause and continue on the next start, and exit 75 is
// non-zero, so the launcher loop and a service manager both start the runner again.
// A server that answers with a refusal gets an error line instead: a restart would
// not fix it. See heartbeat-watchdog.ts.
const heartbeatWatchdog = new HeartbeatWatchdog();
setInterval(() => {
  if (!workerManager || config.serverless || updateState.updating) return;
  const decision = heartbeatWatchdog.check(workerManager.getHeartbeatTracker());
  if (!decision) return;
  logError(decision.message);
  if (decision.action === 'restart') scheduleGracefulRestart('heartbeat watchdog');
}, HEARTBEAT_WATCHDOG_INTERVAL_MS);
