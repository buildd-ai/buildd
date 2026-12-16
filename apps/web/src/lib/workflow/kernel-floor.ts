/**
 * The kernel's drain and floor as one pass (docs/specs/workflow-kernel-library.md
 * §3): the outbox floor drain (workflow-state-kernel.md §10.3), the trunk
 * circuit breaker's recovery (§6.10), the reconciliation floor (§11), the S15
 * treadmill restart, re-submitting the door commands the control plane never
 * answered (command-outbox.ts), pruning the command ledger, and `Buildd / Review approval`
 * on every open PR head in a linked repo with its coverage (open-pr-status.ts). Each step is isolated: one
 * failing never discards the others.
 *
 * Hosted by exactly one process per mode: the control plane's cron trigger in
 * `own` (`runScheduledKernelFloor`, apps/control-plane/wrangler.jsonc), and the
 * web host's hourly `/api/cron/pr-reconcile` in `shadow`.
 */
import { NextRequest, NextResponse } from 'next/server';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '@buildd/core/db';
import { cronRuns } from '@buildd/core/db/schema';
import { sqlOrderBy, sqlWhere } from '@buildd/core/db/relational-sql';
import { withCronRun } from '@/lib/cron-run';
import { drainDueEffects, reconcileKernelDeliveries, reconcileTrunkIncidents, restartTreadmillCycles, type FloorSummary, type TreadmillCycleSummary, type TrunkSweepSummary } from './seam';
import type { DrainSummary } from './effects';
import { postgresCommandLedger } from './command-ledger';
import { drainParkedCommands, readOutboxDepth, type ParkedDrainSummary } from './command-outbox';
import { kernelHost } from './kernel-host';
import { commandsConfigured, executionModeOf } from './command-api';
import { publishOpenPrStatuses, type OpenPrStatusSummary } from './open-pr-status';
import { runDueEffectDrains, type EffectTickResult } from './effect-timer';
import { runDueTrunkRechecks, type TrunkRecheckOutcome, type TrunkRecheckTickResult } from './trunk-recheck';
import { drainDueEpochEffects, type EpochDrainSummary } from './epoch-effects';
import { sweepDeadEffects, type DeadEffectsSummary } from './dead-effect-sweep';
import { KERNEL_SPAN, emitKernelSpan, floorSpanAttributes, type FloorRepairs, type OutboxDepth } from './kernel-telemetry';

export { readOutboxDepth } from './command-outbox';

type Isolated<T> = T | { error: string };

/**
 * The S15 cooldown before a spent treadmill cycle restarts: the landing sweep's
 * `LANDING_CYCLE_COOLDOWN_MS`, restated here because the kernel (core) never imports
 * the landing module; kernel-floor.test.ts pins the two equal.
 */
export const TREADMILL_COOLDOWN_MS = 60 * 60_000;

export interface KernelFloorResult {
  kernelOutbox: Isolated<DrainSummary>;
  /** The mission epochs' outbox (§6): the writable epoch's refresh a request left due. */
  epochOutbox: Isolated<EpochDrainSummary>;
  trunk: Isolated<TrunkSweepSummary>;
  kernelFloor: Isolated<FloorSummary>;
  treadmillCycles: Isolated<TreadmillCycleSummary>;
  commandsPruned: Isolated<number>;
  parkedCommands: Isolated<ParkedDrainSummary>;
  openPrStatuses: Isolated<OpenPrStatusSummary>;
  /** Dead effects: moot ones closed as superseded, the rest reported (dead-effect-sweep.ts). */
  deadEffects: Isolated<DeadEffectsSummary>;
}

export interface KernelFloorDeps {
  drainDueEffects?: typeof drainDueEffects;
  drainDueEpochEffects?: () => Promise<EpochDrainSummary>;
  reconcileTrunkIncidents?: () => Promise<TrunkSweepSummary>;
  reconcileKernelDeliveries?: () => Promise<FloorSummary>;
  restartTreadmillCycles?: typeof restartTreadmillCycles;
  pruneCommands?: () => Promise<number>;
  drainParkedCommands?: () => Promise<ParkedDrainSummary>;
  publishOpenPrStatuses?: () => Promise<OpenPrStatusSummary>;
  sweepDeadEffects?: () => Promise<DeadEffectsSummary>;
  /** The outboxes' depth after the pass, for its span (`kernel.floor`). */
  readOutboxDepth?: () => Promise<OutboxDepth>;
}

const isolate = <T>(p: () => Promise<T>): Promise<Isolated<T>> =>
  Promise.resolve().then(p).catch((err): { error: string } => ({ error: err instanceof Error ? err.message : String(err) }));

export async function runKernelFloor(deps: KernelFloorDeps = {}): Promise<KernelFloorResult> {
  const startedAt = Date.now();
  const [kernelOutbox, epochOutbox, trunk, kernelFloor, treadmillCycles, commandsPruned, parkedCommands, openPrStatuses, deadEffects] = await Promise.all([
    isolate(() => (deps.drainDueEffects ?? drainDueEffects)()),
    isolate(() => (deps.drainDueEpochEffects ?? (() => drainDueEpochEffects()))()),
    isolate(() => (deps.reconcileTrunkIncidents ?? (() => reconcileTrunkIncidents()))()),
    isolate(() => (deps.reconcileKernelDeliveries ?? (() => reconcileKernelDeliveries()))()),
    isolate(() => (deps.restartTreadmillCycles ?? restartTreadmillCycles)({ cooldownMs: TREADMILL_COOLDOWN_MS })),
    isolate(() => (deps.pruneCommands ?? (() => postgresCommandLedger().prune()))()),
    isolate(() => (deps.drainParkedCommands ?? (() => drainParkedCommands()))()),
    isolate(() => (deps.publishOpenPrStatuses ?? (() => publishOpenPrStatuses()))()),
    isolate(() => (deps.sweepDeadEffects ?? (() => sweepDeadEffects()))()),
  ]);
  const result = { kernelOutbox, epochOutbox, trunk, kernelFloor, treadmillCycles, commandsPruned, parkedCommands, openPrStatuses, deadEffects };
  // After the pass: what it left waiting. A failed read is reported as unread, never as empty.
  const depth = await (deps.readOutboxDepth ?? readOutboxDepth)().catch((err: unknown) => {
    console.error('[kernel-floor] the outbox depth could not be read:', err instanceof Error ? err.message : err);
    return null;
  });
  reportKernelFloor(result, depth, startedAt);
  return result;
}

/** The floor's repairs per kind, from one pass's result (a failed step repaired nothing). */
export function floorRepairsOf(r: KernelFloorResult): FloorRepairs {
  const floor = ok(r.kernelFloor) ? r.kernelFloor : null;
  const trunk = ok(r.trunk) ? r.trunk : null;
  const tread = ok(r.treadmillCycles) ? r.treadmillCycles : null;
  const parked = ok(r.parkedCommands) ? r.parkedCommands : null;
  return {
    factsImported: floor?.imported ?? 0, effectsEnqueued: floor?.enqueued ?? 0, trunkRecovered: trunk?.recovered ?? 0,
    treadmillRestarted: tread?.restarted ?? 0, parkedAnswered: parked?.done ?? 0, parkedDead: parked?.dead ?? 0,
  };
}

/** The dead-effect sweep as span facts; null when the sweep failed (the run's errors say so). */
export function deadEffectsOf(r: KernelFloorResult): DeadEffectsSummary | null {
  return ok(r.deadEffects) ? r.deadEffects : null;
}

function reportKernelFloor(r: KernelFloorResult, depth: OutboxDepth | null, startedAt: number): void {
  const errors = kernelFloorOutcome(r).errors;
  emitKernelSpan({
    name: KERNEL_SPAN.floor, startMs: startedAt, durationMs: Date.now() - startedAt, error: errors > 0,
    attributes: floorSpanAttributes({ host: kernelHost(), depth, repairs: floorRepairsOf(r), errors, deadEffects: deadEffectsOf(r) }),
  });
}

const ok = <T>(v: Isolated<T>): v is T => !(v && typeof v === 'object' && 'error' in (v as object));

/** The cron-run verdict of one pass: what it moved, and what failed. */
export function kernelFloorOutcome(r: KernelFloorResult): { processed: number; changed: number; errors: number } {
  const outbox = ok(r.kernelOutbox) ? r.kernelOutbox : null;
  const epochs = ok(r.epochOutbox) ? r.epochOutbox : null;
  const floor = ok(r.kernelFloor) ? r.kernelFloor : null;
  const trunk = ok(r.trunk) ? r.trunk : null;
  const tread = ok(r.treadmillCycles) ? r.treadmillCycles : null;
  // A parked command given up is an error: a verdict or an end that never landed.
  const parked = ok(r.parkedCommands) ? r.parkedCommands : null;
  // AC-76: an open head still without Buildd / Review approval is an error of the run, so the coverage can fail.
  const open = ok(r.openPrStatuses) ? r.openPrStatuses : null;
  const dead = ok(r.deadEffects) ? r.deadEffects : null;
  return {
    processed: (outbox?.claimed ?? 0) + (epochs?.claimed ?? 0) + (floor?.checked ?? 0) + (trunk?.checked ?? 0) + (tread?.checked ?? 0) + (parked?.claimed ?? 0) + (open?.checked ?? 0),
    changed: (outbox?.done ?? 0) + (epochs?.done ?? 0) + (floor ? floor.imported + floor.enqueued : 0) + (trunk?.resolved ?? 0) + (tread?.restarted ?? 0) + (parked?.done ?? 0)
      + (open ? open.published + open.republished : 0) + (dead?.closed ?? 0),
    errors: (outbox ? outbox.failed : 1) + (epochs ? epochs.failed + epochs.dead : 1) + (floor ? floor.errors : 1) + (trunk ? trunk.errors : 1) + (tread ? tread.errors : 1) + (ok(r.commandsPruned) ? 0 : 1) + (parked ? parked.dead : 1)
      + (open ? open.errors + open.coverage.missing.length : 1) + (dead ? 0 : 1),
  };
}

/**
 * Which steps added errors to a pass, in words: a steady "N errors per run" alert is useless without
 * it. Mirrors the sum in `kernelFloorOutcome` term for term; a thrown step names its message.
 */
export function kernelFloorFailures(r: KernelFloorResult): string[] {
  const out: string[] = [];
  const threw = (name: string, v: Isolated<unknown>): boolean => {
    if (ok(v)) return false;
    out.push(`${name}: threw "${(v as { error: string }).error}"`);
    return true;
  };
  const count = (name: string, n: number, what = 'error') => { if (n > 0) out.push(`${name}: ${n} ${what}${n === 1 ? '' : 's'}`); };
  if (!threw('kernelOutbox', r.kernelOutbox)) count('kernelOutbox', (r.kernelOutbox as { failed: number }).failed, 'failed effect');
  if (!threw('epochOutbox', r.epochOutbox)) { const e = r.epochOutbox as { failed: number; dead: number }; count('epochOutbox', e.failed + e.dead, 'failed or dead effect'); }
  if (!threw('kernelFloor', r.kernelFloor)) count('kernelFloor', (r.kernelFloor as { errors: number }).errors);
  if (!threw('trunk', r.trunk)) count('trunk', (r.trunk as { errors: number }).errors);
  if (!threw('treadmillCycles', r.treadmillCycles)) count('treadmillCycles', (r.treadmillCycles as { errors: number }).errors);
  threw('commandsPruned', r.commandsPruned);
  if (!threw('parkedCommands', r.parkedCommands)) count('parkedCommands', (r.parkedCommands as { dead: number }).dead, 'command given up');
  if (!threw('openPrStatuses', r.openPrStatuses)) {
    const o = r.openPrStatuses as { errors: number; coverage: { missing: { repoFullName: string; prNumber: number }[] } };
    count('openPrStatuses', o.errors);
    const m = o.coverage.missing;
    if (m.length) out.push(`openPrStatuses: ${m.length} head${m.length === 1 ? '' : 's'} without status (${m.slice(0, 5).map((h) => `${h.repoFullName}#${h.prNumber}`).join(', ')}${m.length > 5 ? ', …' : ''})`);
  }
  threw('deadEffects', r.deadEffects);
  return out;
}

export function logKernelFloor(r: KernelFloorResult, where: string): void {
  const line = (label: string, v: Isolated<object | number>) =>
    ok(v) ? console.log(`[${label}] ${where} ${JSON.stringify(v)}`) : console.error(`[${label}] ${where} error:`, (v as { error: string }).error);
  line('KernelOutbox', r.kernelOutbox);
  line('EpochOutbox', r.epochOutbox);
  line('TrunkIncidents', r.trunk);
  line('KernelFloor', r.kernelFloor);
  line('TreadmillCycles', r.treadmillCycles);
  line('KernelCommandsPruned', r.commandsPruned);
  line('KernelParkedCommands', r.parkedCommands);
  line('OpenPrStatuses', r.openPrStatuses);
  line('DeadEffects', r.deadEffects);
  const failing = kernelFloorFailures(r);
  if (failing.length) console.error(`[KernelFloor] ${where} failing: ${failing.join('; ')}`);
}

export const KERNEL_FLOOR_JOB = 'kernel-floor';

/** The control plane's cron period (wrangler.jsonc `10 * * * *`). */
export const KERNEL_FLOOR_PERIOD_MS = 60 * 60_000;
/**
 * Past this the control plane's floor is presumed not running (a trigger never deployed, a broken
 * Worker). Both crons fire at :10, so a healthy floor is about one period old when the web host
 * looks, and one missed tick makes it about two periods old at the web host's next tick. The cutoff
 * sits between the two, at one and a half periods, so that next tick catches it whatever the jitter.
 */
export const KERNEL_FLOOR_STALE_MS = 1.5 * KERNEL_FLOOR_PERIOD_MS;

/** When the control plane's floor last completed: its newest successful `kernel-floor` run, or null for never. */
export async function lastControlPlaneFloorAt(): Promise<Date | null> {
  const row = await db.query.cronRuns.findFirst({
    where: sqlWhere(and(eq(cronRuns.job, KERNEL_FLOOR_JOB), eq(cronRuns.ok, true))),
    columns: { startedAt: true },
    orderBy: sqlOrderBy(desc(cronRuns.startedAt)),
  });
  return row?.startedAt ? new Date(row.startedAt) : null;
}

/**
 * The liveness fallback: the web host runs the drain and floor itself, even cut over,
 * when the control plane's floor has not completed within `KERNEL_FLOOR_STALE_MS`. A cron
 * trigger that was never deployed, or a Worker that stopped, costs at most one missed tick.
 */
export function controlPlaneFloorStale(lastAt: Date | null, now: number = Date.now()): boolean {
  return !lastAt || now - lastAt.getTime() > KERNEL_FLOOR_STALE_MS;
}

/**
 * The control plane's cron trigger. Runs only on the control plane in `own`;
 * anywhere else it does nothing and touches nothing (no database read, so a
 * shadow-mode Worker's tick costs no Neon wake). Recorded as the
 * `kernel-floor` cron run when `CRON_SECRET` is configured, so a floor that
 * stops changing anything is noticed like any other sweep.
 */
export async function runScheduledKernelFloor(o: { env?: Record<string, string | undefined>; deps?: KernelFloorDeps } = {}): Promise<{ ran: boolean; reason?: string; result?: KernelFloorResult }> {
  const env = o.env ?? process.env;
  if (kernelHost() !== 'control-plane') return { ran: false, reason: 'not_control_plane' };
  if (executionModeOf(env.EXECUTION_MODE) !== 'own') return { ran: false, reason: 'shadow' };
  // Not switched over: without the command key the web host is the kernel's host and drains.
  if (!commandsConfigured(env)) return { ran: false, reason: 'no_command_key' };
  let result: KernelFloorResult | undefined;
  const pass = async () => {
    result = await runKernelFloor(o.deps);
    logKernelFloor(result, 'control-plane');
  };
  if (env.CRON_SECRET) {
    const req = new NextRequest('https://control-plane.internal/__cron/kernel-floor', { headers: { authorization: `Bearer ${env.CRON_SECRET}` } });
    await withCronRun(KERNEL_FLOOR_JOB, req, async (report) => {
      await pass();
      report({ ...kernelFloorOutcome(result!), result: { host: 'control-plane', failing: kernelFloorFailures(result!), ...result } as Record<string, unknown> });
      return NextResponse.json({ ok: true });
    });
    // withCronRun reads its secret from process.env; a mismatch refuses before the handler. Never skip the floor for that.
    if (!result) {
      console.warn('[kernel-floor] the run could not be recorded; the pass runs unrecorded');
      await pass();
    }
  } else {
    console.warn('[kernel-floor] CRON_SECRET is not configured; the pass runs unrecorded');
    await pass();
  }
  return { ran: true, result };
}

/**
 * The control plane's per-minute tick (apps/control-plane/wrangler.jsonc): drain the deliveries whose
 * effect came due (effect-timer.ts), then recheck the trunk incidents that came due (trunk-recheck.ts:
 * a base suite completed, or the fallback elapsed) and recover what they blocked. It reads Redis and,
 * when nothing is due, touches no Postgres and no GitHub. The hourly floor above stays the backstop
 * for a lost queue write. Each step is isolated: a failed drain never skips the trunk recheck.
 */
export async function runScheduledEffectTick(o: {
  env?: Record<string, string | undefined>;
  drain?: (deliveryId: string) => Promise<unknown>;
  recheckTrunk?: (incidentIds: string[]) => Promise<TrunkRecheckOutcome>;
} = {}): Promise<{ ran: boolean; reason?: string; result?: EffectTickResult | null; trunk?: Isolated<TrunkRecheckTickResult | null> }> {
  const env = o.env ?? process.env;
  if (kernelHost() !== 'control-plane') return { ran: false, reason: 'not_control_plane' };
  if (executionModeOf(env.EXECUTION_MODE) !== 'own') return { ran: false, reason: 'shadow' };
  if (!commandsConfigured(env)) return { ran: false, reason: 'no_command_key' };
  const drain = o.drain ?? (async (id: string) => (await import('./seam')).drainDelivery(id));
  const result = await runDueEffectDrains({ drain }).catch((err: unknown) => {
    console.error('[EffectTimer] control-plane tick failed:', err instanceof Error ? err.message : err);
    return null;
  });
  if (result && result.due > 0) console.log(`[EffectTimer] control-plane ${JSON.stringify(result)}`);
  const recheck = o.recheckTrunk ?? (async (ids: string[]) => (await import('./seam')).recheckTrunkIncidents(ids));
  const trunk = await isolate(() => runDueTrunkRechecks({ recheck }));
  if (trunk && (!ok(trunk) || trunk.due > 0)) console.log(`[TrunkRecheck] control-plane ${JSON.stringify(trunk)}`);
  return { ran: true, result, trunk };
}
