/**
 * Core events: the one way the coordination loop tells optional modules that
 * something happened. This file is the contract (event types, subscriber
 * shape) and imports nothing, so modules can depend on it freely; the
 * emitter is `lib/core-emit.ts`.
 *
 * Core code (the worker PATCH, the GitHub webhook, PR reconciliation) calls
 * `emit(event)` at the point a fact becomes true. Modules (missions,
 * knowledge, chat, notifications, ...) react by subscribing. Core never
 * imports a module: the subscriber list comes from the composition root
 * (`apps/web/src/modules.ts`), the only file allowed to import every module.
 * See knowledge-base: buildd/design/headless-core-and-modules.md.
 *
 * Semantics. This is not a bus and stores nothing:
 *   - Subscribers run in-request, in the composition root's order, each awaited
 *     in turn. The first one starts synchronously, so `void emit(...)` from a
 *     request still schedules `after()` work inside that request.
 *   - Each subscriber is isolated: a throw is logged and paged, and the next
 *     subscriber still runs. `emit` itself never throws.
 *   - At most once. A subscriber that needs at-least-once owns its own floor
 *     (a reconcile cron), exactly as the inline calls did.
 *
 * The subscriptions ledger (`lib/subscriptions.ts` `recordEvent`) is one such
 * subscriber, owned by the notifications module, so every event that maps to
 * a ledger event is recorded with no emitter knowing the ledger exists.
 */

/**
 * Why core failed a task whose worker reported it completed: a
 * completion-policy slot's verdict (lib/completion-policy.ts), or the held
 * release resolving red. `label` is fixed copy, safe in a sensitive
 * workspace; `reason` is the slot's own detail and is not.
 */
export interface SlotFailure {
  slot: 'loop' | 'release';
  label: 'Loop attempts exhausted' | 'Release failed' | 'Release CI failed' | 'Release merge failed';
  reason: string;
}

/**
 * The outcome-analytics row (`@buildd/core/routing-analytics`
 * `recordTaskOutcome`) a held release's worker report would have written,
 * minus the outcome: the worker PATCH keeps it on `tasks.context` while the
 * release waits on CI, and the resolution records it with the real outcome.
 */
export interface HeldOutcomeAnalytics {
  accountId: string | null;
  actualModel: string | null;
  totalCostUsd: number | string | null;
  totalTurns: number | null;
  durationMs: number | null;
  wasRetried: boolean;
  exitCause: string | null;
  workerId: string;
}

/**
 * The task's outcome as people are told it. The type is the task's FINAL
 * status, as core decided it, never just the status the worker reported.
 * `via: 'worker'`: settled by the worker PATCH. `via: 'release'`: a release
 * held for CI, settled later by the release PR's CI (GitHub webhook); the
 * PATCH emitted no outcome while it was held.
 */
export interface WorkerTaskOutcome {
  via: 'worker' | 'release';
  taskId: string;
  workerId: string;
  workspaceId: string | null;
  missionId: string | null;
  /** Raw title. Subscribers decide what a sensitive workspace may see. */
  title: string;
  sensitive: boolean;
  teamId: string;
  workspaceName: string | null;
  /** The worker's error text, for failures. */
  error: string | null;
  /** Set on `task.failed` when a slot, not the worker, failed the task. */
  failure?: SlotFailure | null;
  /** The runner and backend that ran the worker, for credential alerts. */
  runner?: { name?: string | null; backend?: 'claude' | 'codex' | null; authSource?: 'machine_token' | 'machine_login' | 'api_key' | 'none' | null };
  /**
   * `via: 'release'` only: the analytics row the PATCH kept while the release
   * was held. Null for a task held before the PATCH kept one.
   */
  heldAnalytics?: HeldOutcomeAnalytics | null;
}

/** One START that overrode a HOLD (docs/specs/force-start.md §Recording). */
export interface OverrideStart {
  actor: 'human_force' | 'jev_start';
  decisionId: string;
  policyPrefix: string;
  /** Primary lifted gate: `${policyPrefix}.${primary}`. */
  primary: string;
  task: { id: string; workspaceId: string; missionId: string | null; teamId: string };
  workerId: string;
  reasonsDigest: string;
  candidateCount: number;
  receipt: Record<string, unknown>;
}

type WorkerOutcomeType = 'task.completed' | 'task.failed' | 'task.retrying';
/** One member per type, so `Extract<CoreEvent, { type: 'task.completed' }>` sees it. */
type WorkerOutcomeEvent = { [T in WorkerOutcomeType]: { type: T } & WorkerTaskOutcome }[WorkerOutcomeType];

export type CoreEvent =
  /**
   * The task's terminal status is on its row: not an auto-retry, not a loop
   * requeue, not a release still held for CI. The worker PATCH emits it when
   * the report settles the task; for a held release, the release PR's CI
   * resolution emits it (lib/task-outcome-event.ts). Once per settled report.
   */
  | { type: 'task.terminal'; taskId: string; workerId: string; workspaceId: string | null; sensitive: boolean }
  /**
   * A task left a mission: PATCH /api/tasks/[id] changed its `missionId` away
   * from `missionId` (unlinked, which `manage_missions unlink_task` does, or
   * moved to another mission). A module holding per-mission state about the
   * task drops it here (the surface audit's dependsOn).
   */
  | { type: 'task.left_mission'; taskId: string; missionId: string; workspaceId: string | null }
  /**
   * An existing task joined a mission: PATCH /api/tasks/[id] set its
   * `missionId` to `missionId` (`manage_missions link_task`, or a move from
   * another mission, which also emits `task.left_mission` for the old one).
   * Filing a task into a mission is `task.created`, not this. The missions
   * module asks its scope decision (§6 scope amendments).
   */
  | { type: 'task.joined_mission'; taskId: string; missionId: string; workspaceId: string }
  /**
   * PATCH /api/tasks/[id] replaced a task's role: `from` was set and `to` is
   * a different role (clearing it is not a change of answer). The decisions
   * module labels it as a person's correction of a role pick that applied
   * `from`, if one did. `by` is the editing user or account.
   */
  | { type: 'task.role_changed'; taskId: string; teamId: string; from: string; to: string; by: string | null }
  /**
   * A claim STARTed a task a gate would have HELD, because someone overrode
   * it: a person's Force start today (lib/force-start.ts), a later Jev START
   * path tomorrow. Once per overriding claim. The decisions module records it
   * as an `orchestration_decisions` row the outcome join grades.
   */
  | { type: 'task.override_started'; override: OverrideStart }
  /**
   * A worker reported completed/failed/error and the task row is written.
   * Fires for auto-retries and loop iterations too. `status` is what the
   * worker REPORTED; `finalStatus` is the terminal status core decided (a
   * completion-policy slot or a contract guard may have failed a reported
   * completion), null when the report did not settle the task: requeued, or
   * `releaseHeld` (the release PR's CI settles it later and emits its
   * outcome then, `via: 'release'`).
   */
  | {
      type: 'worker.reported';
      taskId: string;
      workerId: string;
      workspaceId: string | null;
      missionId: string | null;
      status: 'completed' | 'failed' | 'error';
      finalStatus: 'completed' | 'failed' | null;
      releaseHeld: boolean;
      structuredOutput: unknown;
      verificationEvidence: unknown;
    }
  | WorkerOutcomeEvent
  /**
   * The runner reported verification evidence on a worker that was already
   * terminal: the agent made the terminal write first (lib/late-runner-evidence.ts).
   * Never a task-token report on a host-claimed worker; the route drops those.
   */
  | {
      type: 'worker.late_verification_reported';
      taskId: string;
      workerId: string;
      workspaceId: string | null;
      verificationEvidence: unknown;
    }
  /** A merged PR completed the task (GitHub webhook). */
  | { type: 'task.completed'; via: 'merge'; taskId: string; workerId: string; workspaceId: string | null }
  | { type: 'task.needs_input'; taskId: string; workerId: string; prompt: string | null | undefined }
  /** The worker row's terminal write landed (after the conflict check). */
  | {
      type: 'worker.finished';
      taskId: string;
      workerId: string;
      accountId: string;
      status: string;
      previousStatus: string | null;
      serverRefusal: boolean;
      summary: string | null;
      workspace: { dataClass?: string | null; gitConfig?: { dataClass?: string } | null } | null;
    }
  /**
   * POST /api/tasks committed a filing. `attached`: subject intake attached it
   * to an existing canonical task, which `taskId` then names, and nothing new
   * was inserted. Emitted after the commit; subscribers must not delay or
   * fail the request (fire-and-forget past the first await).
   */
  | {
      type: 'task.created';
      taskId: string;
      workspaceId: string;
      teamId: string;
      missionId: string | null;
      /** The task row's title. */
      title: string;
      /** The description as filed. */
      description: string | null;
      attached: boolean;
      /** The stored category, and whether the filer supplied it. */
      category: { stored: string | null; callerSet: boolean };
      dataClass: string | null;
      creator: {
        accountId: string | null;
        user: { id: string; email?: string | null; name?: string | null } | null;
        apiAccount: { id: string; name?: string | null } | null;
        workerId: string | null;
      };
    }
  /**
   * POST /api/workers/claim claimed these tasks and is about to answer. The
   * claim awaits its subscribers, so each must be bounded and fail open: it
   * may prepare what the worker starts from (a mission branch refresh), never
   * refuse or fail the claim.
   */
  | {
      type: 'tasks.claimed';
      tasks: Array<{ id: string; workspaceId: string; missionId: string | null; context: unknown }>;
    }
  /** A team row and its owner membership are written. */
  | { type: 'team.created'; teamId: string }
  /**
   * A workspace row is written (lib/workspace-create.ts). `origin` is the
   * request origin, for OAuth callbacks. `repoUrl` and `knowledgeIngest` are
   * as stored, so the knowledge module can queue the repo-link ingest.
   */
  | { type: 'workspace.created'; workspaceId: string; teamId: string; origin: string; repoUrl: string | null; knowledgeIngest: boolean }
  /**
   * A PR was opened/reopened/pushed/readied on a linked repo. The releases
   * module adopts it when it is a trusted release candidate (so get_pr/
   * merge_pr resolve it) and reports back through `outcome`, which the webhook
   * reads after emit() resolves: an adopted or already-owned candidate keeps its
   * own gate, so reviewer dispatch and no-CI auto-merge leave it alone.
   */
  | {
      type: 'pr.candidate_adoption_requested';
      action: string;
      installationId: number;
      repoFullName: string;
      /** The webhook's PR payload, passed through opaque (this file imports nothing). */
      pr: object;
      /** Set by the subscriber: true when the PR is a release candidate this module now owns. */
      outcome: { owned?: boolean };
    }
  /**
   * A PR merged. `delivery` is present when the GitHub webhook delivered the
   * merge (every delivery, redeliveries included); reconciliation emits the
   * same fact without it.
   */
  | {
      type: 'pr.merged';
      repoFullName: string;
      prNumber: number;
      url: string | null | undefined;
      delivery?: {
        installationId: number | null;
        baseRef: string | null;
        baseSha: string | null;
        headSha: string;
        mergeCommitSha: string | null;
        title: string | null;
      };
    }
  /**
   * A task's own PR merged: every webhook delivery, redeliveries included,
   * after `workers.mergedAt` is stamped and before the task's status
   * transition. Subscribers must be idempotent.
   */
  | {
      type: 'task.pr_merge_delivered';
      taskId: string;
      workerId: string;
      workspaceId: string;
      missionId: string | null;
      baseRef: string | null;
    }
  /**
   * A task's PR merged, once per merge, after the task's status transition.
   * `via: 'worker'`: the PR's own worker row, first delivery (`workers.mergedAt`
   * was unset). `via: 'branch_match'`: no worker owns the PR; the task was
   * found by its branch name and this merge completed it.
   * `transition`: whether this merge flipped the task to completed, found it
   * already completed, or lost the race to the worker's own completion.
   * Effects of the merge itself, as opposed to the transition, hang off this.
   */
  | {
      type: 'task.pr_merged';
      via: 'worker' | 'branch_match';
      transition: 'flipped' | 'already_completed' | 'not_flipped';
      taskClass: string | null;
      taskId: string;
      workerId: string | null;
      workspaceId: string;
      missionId: string | null;
      /** tasks.release: 'true' | 'false' | 'inherit'. */
      release: string | null;
      repoFullName: string;
      baseRef: string | null;
      installationId: number | null;
    }
  /**
   * A pull_request.closed delivery arrived, merged or not, for any PR on a
   * linked repo: every delivery, redeliveries included. `workspaceId` is the
   * owning worker's, when a worker owns the PR. Subscribers must be idempotent.
   */
  | {
      type: 'pr.close_delivered';
      repoFullName: string;
      prNumber: number;
      merged: boolean;
      baseRef: string | null;
      /** The PR's head branch, and the repo it lives in (a fork's differs from `repoFullName`). */
      headRef: string | null;
      headRepoFullName: string | null;
      installationId: number | null;
      workspaceId: string | null;
    }
  /**
   * A worker-owned PR closed, merged or not: every delivery. `mergeIsNew`: this
   * delivery is the first to report the merge (`workers.mergedAt` was unset);
   * false on a redelivery and on a close without merge.
   */
  | {
      type: 'pr.closed';
      workspaceId: string;
      prNumber: number;
      merged: boolean;
      mergeIsNew: boolean;
      workerId: string;
      taskId: string | null;
      headSha: string;
      repoFullName: string;
      installationId: number | null;
      /** The head branch and base, and GitHub's commits-ahead count, when the door had them. */
      headRef?: string | null;
      baseRef?: string | null;
      baseSha?: string | null;
      commits?: number | null;
    }
  /**
   * A GitHub review was submitted (any state: approved, changes_requested,
   * commented) on a PR. `owner` is the worker that owns the PR, when one does.
   * Every delivery; subscribers must be idempotent or say why not.
   */
  | { type: 'pr.review_submitted'; repoFullName: string; prNumber: number; review: GitHubReviewFact; owner: PrOwnerFact | null }
  /** An inline review comment was created on a PR (`pull_request_review_comment`). */
  | { type: 'pr.review_comment_created'; repoFullName: string; prNumber: number; comment: GitHubReviewCommentFact; owner: PrOwnerFact | null }
  /** A worker-owned PR's base moved (`edited`), after any repair: `toBase` is where it settled. */
  | { type: 'pr.base_changed'; workspaceId: string; prNumber: number; fromBase: string; toBase: string }
  /**
   * A mission's PR needs a person: held for human review, blocked from
   * auto-merge, or moved off the mission's integration branch.
   */
  | {
      type: 'pr.needs_human';
      missionId: string;
      title: string;
      prUrl: string;
      prNumber: number;
      headSha: string;
      reason: 'auto_merge_blocked' | 'awaiting_review' | 'base_retargeted';
      message: string;
    }
  /** A GitHub Actions workflow run completed (any workflow, any repo linked to an installation). */
  | { type: 'workflow_run.completed'; run: WorkflowRunFact; installationId: number | null }
  /** A check suite completed red on a PR. Every delivery, once per PR in the suite. */
  | { type: 'pr.ci_failed'; repoFullName: string; prNumber: number; headSha: string; installationId: number }
  /**
   * A red PR head was read (lib/red-check-record.ts) and no rule could say
   * whether the environment or the code failed (surface-ia §11 R-3). Once per
   * new failure signature on the head; already off the render path. The
   * decisions module judges it from `jobs`' failing lines.
   */
  | {
      type: 'pr.red_check_unclassified';
      repoFullName: string;
      prNumber: number;
      headSha: string;
      signature: string;
      jobs: Array<{ name: string; step: string | null; lines: string | null }>;
    }
  /**
   * Every check suite on a worker PR's head passed (the PR's lifecycle is now
   * ci_green). Once per transition to green, per workspace linked to the repo;
   * `workerId` / `taskId` are the worker row that owns the PR there.
   */
  | {
      type: 'pr.ci_passed';
      repoFullName: string;
      prNumber: number;
      headSha: string;
      installationId: number;
      workspaceId: string;
      workerId: string;
      taskId: string | null;
    }
  /**
   * A push (`synchronize`) to an open PR a buildd worker owns: every delivery,
   * redeliveries included. `worker` is the newest row owning the PR (a retry
   * continues on the same PR). Subscribers must be idempotent.
   */
  | {
      type: 'pr.synchronized';
      installationId: number;
      repoFullName: string;
      pr: {
        number: number; headSha: string; htmlUrl: string; baseRef: string | null; body: string | null; draft: boolean;
        /** The head branch, the base's sha and GitHub's commits-ahead count: whether the push left no diff against the base. */
        headRef?: string | null; baseSha?: string | null; commits?: number | null;
        /** The head this push replaced. */
        before?: string | null;
      };
      worker: { id: string; workspaceId: string; taskId: string | null; branch: string };
    }
  /**
   * A buildd worker's PR became visible for review: opened ready, or taken out
   * of draft. Every delivery, redeliveries included. Subscribers must be
   * idempotent.
   */
  | {
      type: 'pr.review_ready';
      installationId: number;
      repoFullName: string;
      pr: { number: number; headRef: string; headSha?: string; additions: number | null; deletions: number | null };
      worker: { id: string; workspaceId: string; taskId: string };
    }
  /**
   * The hourly PR merge-state pass ran (`/api/cron/pr-reconcile`, merge-state
   * and full scopes): the floor for module backstops whose webhook is lossy.
   * Subscribers must be bounded (the route has a 60s budget) and idempotent.
   */
  | { type: 'sweep.pr_hourly'; at: Date }
  /**
   * A person's approval of a Living Spec revision committed (lib/specs/approval.ts),
   * the confirmation link's included. Once per approval. The knowledge module
   * indexes the approved text and its references (living-specs.md §8).
   */
  | { type: 'spec.approved'; specId: string; workspaceId: string; revision: number }
  /**
   * A bearer session (MCP or chat) asked for a spec revision's approval and the
   * quality gate passed (lib/specs/approval.ts), or a task started building
   * ahead of approval against it (`buildingAhead`, claim/pin-brief.ts,
   * once per task and revision). The notifications module sends the link to
   * each approver's own key; nothing is approved until a person opens it.
   */
  | { type: 'spec.approval_requested'; workspaceId: string; title: string; revision: number; confirmUrl: string; warnings: number; buildingAhead?: boolean }
  /**
   * The kernel's epoch path recorded a settlement or retirement of a mission delivery
   * (workflow/seam.ts `missionEpochCommand`, S4b). The missions module asks its one completion
   * writer to decide: a mission held only by its deliveries completes on the transition that
   * releases it. At most once, like every event; the next task event or schedule tick decides too.
   */
  | { type: 'mission.delivery_settled'; missionId: string; steps: string[] };

/** The worker that owns a PR, as the webhook resolved it. */
export interface PrOwnerFact {
  workerId: string;
  taskId: string | null;
  workspaceId: string | null;
  missionId: string | null;
}

/** A GitHub `review` payload object, as delivered. */
export interface GitHubReviewFact {
  id?: number | string | null;
  state?: string | null;
  body?: string | null;
  user?: { login?: string | null } | null;
  [key: string]: unknown;
}

/** A GitHub review `comment` payload object, as delivered. */
export interface GitHubReviewCommentFact {
  id?: number | string | null;
  body?: string | null;
  path?: string | null;
  [key: string]: unknown;
}

/** The fields of a GitHub `workflow_run` payload the platform reads. */
export interface WorkflowRunFact {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  html_url: string;
  head_branch: string | null;
  head_sha: string;
  event?: string;
  path?: string;
  head_commit?: { id?: string; message?: string } | null;
  repository: { full_name: string };
}

export type CoreEventType = CoreEvent['type'];
export type EventOf<K extends CoreEventType> = Extract<CoreEvent, { type: K }>;

export interface Subscriber<K extends CoreEventType = CoreEventType> {
  /** Owning module, for logs and the composition-root test. */
  module: string;
  /** Stable step name. Failures page under it. */
  label: string;
  on: K;
  run: (event: EventOf<K>) => Promise<void> | void;
}

/** A subscriber to any one event type: what lists hold. */
export type AnySubscriber = { [K in CoreEventType]: Subscriber<K> }[CoreEventType];

/** Typed constructor, so `run` sees the narrowed event. */
export function subscriber<K extends CoreEventType>(
  module: string, on: K, label: string, run: (event: EventOf<K>) => Promise<void> | void,
): Subscriber<K> {
  return { module, on, label, run };
}
