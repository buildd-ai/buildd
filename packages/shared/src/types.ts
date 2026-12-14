import type { TaskStatusValue, WorkerStatusValue, MissionStatusValue } from './status';
import type { RunnerFleetIdentity } from './runner-fleet';
import type { RunnerHold } from './runner-hold';
import type { RunnerIsolationRecord } from './runner-isolation';
import type { ClaudeAiArtifactAccess } from './claude-ai-artifacts';

// ============================================================================
// UTILS
// ============================================================================

/** System workspaces (prefixed with __) are auto-managed and hidden from UI */
export function isSystemWorkspace(name: string): boolean {
  return name.startsWith('__');
}

/** Returns a user-friendly display name for a workspace, replacing internal names */
export function displayWorkspaceName(name: string): string {
  if (isSystemWorkspace(name)) return 'Organizer';
  return name;
}

/**
 * A team as a person reads it: its name, or, when the name is blank or
 * missing, "Unnamed team" with the first 8 characters of its id so two such
 * teams still read apart. Never an empty string.
 */
export function displayTeamName(name: string | null | undefined, id: string | null | undefined): string {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (trimmed) return trimmed;
  const short = typeof id === 'string' ? id.slice(0, 8) : '';
  return short ? `Unnamed team ${short}` : 'Unnamed team';
}

// ============================================================================
// ENUMS & CONSTANTS
// ============================================================================

export const WorkerStatus = {
  IDLE: 'idle',
  STARTING: 'starting',
  RUNNING: 'running',
  WAITING_INPUT: 'waiting_input',
  PAUSED: 'paused',
  COMPLETED: 'completed',
  FAILED: 'failed',
  ERROR: 'error',
  SUPERSEDED: 'superseded',
  /** Legacy: old rows only. */
  DONE: 'done',
} as const satisfies Record<string, WorkerStatusValue>;

/** Same union as `WorkerStatusValue` (./status). */
export type WorkerStatusType = typeof WorkerStatus[keyof typeof WorkerStatus];

export const TaskMode = {
  EXECUTION: 'execution',
  PLANNING: 'planning',
} as const;

export type TaskModeValue = typeof TaskMode[keyof typeof TaskMode];

export const TaskStatus = {
  PENDING: 'pending',
  ASSIGNED: 'assigned',
  IN_PROGRESS: 'in_progress',
  /** Legacy: never written today. */
  REVIEW: 'review',
  COMPLETED: 'completed',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
} as const satisfies Record<string, TaskStatusValue>;

export type TaskStatusType = typeof TaskStatus[keyof typeof TaskStatus];

export const AccountType = {
  USER: 'user',
  SERVICE: 'service',
  ACTION: 'action',
} as const;

export type AccountTypeValue = typeof AccountType[keyof typeof AccountType];

export const AuthType = {
  API: 'api',
  OAUTH: 'oauth',
} as const;

export type AuthTypeValue = typeof AuthType[keyof typeof AuthType];

export const RunnerPreference = {
  ANY: 'any',
  USER: 'user',
  SERVICE: 'service',
  ACTION: 'action',
} as const;

export type RunnerPreferenceValue = typeof RunnerPreference[keyof typeof RunnerPreference];

export const ArtifactType = {
  IMPL_PLAN: 'impl_plan',
  SCREENSHOT: 'screenshot',
  RECORDING: 'recording',
  DIFF: 'diff',
  WALKTHROUGH: 'walkthrough',
  SUMMARY: 'summary',
  CONTENT: 'content',
  REPORT: 'report',
  DATA: 'data',
  LINK: 'link',
  EMAIL_DRAFT: 'email_draft',
  SOCIAL_POST: 'social_post',
  ANALYSIS: 'analysis',
  RECOMMENDATION: 'recommendation',
  ALERT: 'alert',
  CALENDAR_EVENT: 'calendar_event',
  FILE: 'file',
} as const;

export type ArtifactTypeValue = typeof ArtifactType[keyof typeof ArtifactType];

/**
 * The one authoritative artifact vocabulary.
 *
 * Every writer (worker / mission / initiative / upload-url routes and the MCP
 * `create_artifact` action) MUST validate against this via `isArtifactType`.
 * Four sites used to keep private accepted-type sets of 17, 12, 8 and 6 entries,
 * so whether an agent's artifact was accepted depended on which route it hit.
 * Add a type here and it is accepted everywhere; nowhere else gets a list.
 */
export const ARTIFACT_TYPES: readonly ArtifactTypeValue[] = Object.values(ArtifactType);

/** Type guard for untrusted input (request bodies, MCP params). */
export function isArtifactType(value: unknown): value is ArtifactTypeValue {
  return typeof value === 'string' && (ARTIFACT_TYPES as readonly string[]).includes(value);
}

/**
 * Human labels for the vocabulary, keyed by type. The artifact UI reads these
 * instead of keeping its own table — a duplicated table is how four of these
 * types ended up renderable but unwritable.
 */
export const ARTIFACT_TYPE_LABELS: Record<ArtifactTypeValue, string> = {
  [ArtifactType.IMPL_PLAN]: 'Implementation Plan',
  [ArtifactType.SCREENSHOT]: 'Screenshot',
  [ArtifactType.RECORDING]: 'Recording',
  [ArtifactType.DIFF]: 'Diff',
  [ArtifactType.WALKTHROUGH]: 'Walkthrough',
  [ArtifactType.SUMMARY]: 'Summary',
  [ArtifactType.CONTENT]: 'Content',
  [ArtifactType.REPORT]: 'Report',
  [ArtifactType.DATA]: 'Data',
  [ArtifactType.LINK]: 'Link',
  [ArtifactType.EMAIL_DRAFT]: 'Email Draft',
  [ArtifactType.SOCIAL_POST]: 'Social Post',
  [ArtifactType.ANALYSIS]: 'Analysis',
  [ArtifactType.RECOMMENDATION]: 'Recommendation',
  [ArtifactType.ALERT]: 'Alert',
  [ArtifactType.CALENDAR_EVENT]: 'Calendar Event',
  [ArtifactType.FILE]: 'File',
};

export const CreationSource = {
  DASHBOARD: 'dashboard',
  API: 'api',
  MCP: 'mcp',
  GITHUB: 'github',
  LOCAL_UI: 'local_ui',
  SCHEDULE: 'schedule',
  WEBHOOK: 'webhook',
  ORCHESTRATOR: 'orchestrator',
} as const;

export type CreationSourceValue = typeof CreationSource[keyof typeof CreationSource];

export const TaskCategory = {
  BUG: 'bug',
  FEATURE: 'feature',
  REFACTOR: 'refactor',
  CHORE: 'chore',
  DOCS: 'docs',
  TEST: 'test',
  INFRA: 'infra',
  DESIGN: 'design',
  REVIEW: 'review',
  RESEARCH: 'research',
} as const;

export type TaskCategoryValue = typeof TaskCategory[keyof typeof TaskCategory];

export const MissionStatus = {
  ACTIVE: 'active',
  PAUSED: 'paused',
  COMPLETED: 'completed',
  ARCHIVED: 'archived',
  BUDGET_EXHAUSTED: 'budget_exhausted',
} as const satisfies Record<string, MissionStatusValue>;

export type AgentBackend = 'claude' | 'codex';

export const OutputRequirement = {
  PR_REQUIRED: 'pr_required',
  ARTIFACT_REQUIRED: 'artifact_required',
  NONE: 'none',
  AUTO: 'auto',
} as const;

export type OutputRequirementValue = typeof OutputRequirement[keyof typeof OutputRequirement];

// ============================================================================
// ENTITIES
// ============================================================================

export const TeamRole = {
  OWNER: 'owner',
  ADMIN: 'admin',
  MEMBER: 'member',
} as const;

export type TeamRoleValue = typeof TeamRole[keyof typeof TeamRole];

export type TeamPlan = 'free' | 'pro' | 'team';

// Billing routes (apps/web/src/app/api/teams/[id]/billing/*). Plan changes land
// only through the Stripe webhook; these routes hand the owner a Stripe URL.
export type PaidTeamPlan = Exclude<TeamPlan, 'free'>;

/** POST /api/teams/[id]/billing/checkout. `seats` is Team only; never below 5 or current members + invites. */
export interface BillingCheckoutRequest {
  plan: PaidTeamPlan;
  seats?: number;
}

/** POST /api/teams/[id]/billing/seats — the Team plan's new total seat count. */
export interface BillingSeatsRequest {
  seats: number;
}

/** checkout and portal answer with the Stripe page to send the owner to. */
export interface BillingRedirectResponse {
  url: string;
}

export interface Team {
  id: string;
  name: string;
  slug: string;
  plan: TeamPlan;
  createdAt: Date;
  updatedAt: Date;
}

export interface TeamMember {
  teamId: string;
  userId: string;
  role: TeamRoleValue;
  joinedAt: Date;
}

export interface TeamInvitation {
  id: string;
  teamId: string;
  email: string;
  role: 'admin' | 'member';
  token: string;
  invitedBy: string | null;
  status: 'pending' | 'accepted' | 'expired';
  createdAt: Date;
  expiresAt: Date;
}

export interface Account {
  scopes?: string[] | null;
  workspaceIds?: string[] | null;
  expiresAt?: Date | string | null;
  lastUsedAt?: Date | string | null;
  id: string;
  type: AccountTypeValue;
  name: string;
  apiKey: string;
  apiKeyPrefix: string | null;
  githubId: string | null;

  // Authentication type
  authType: AuthTypeValue;

  // For API-based auth (pay-per-token)
  maxCostPerDay: number | null;
  totalCost: number;

  // For OAuth-based auth (seat-based)
  /** @deprecated OAuth tokens are now stored encrypted in the secrets table. */
  oauthToken: string | null;
  seatId: string | null;
  maxConcurrentSessions: number | null;
  activeSessions: number;
  budgetExhaustedAt: string | null;
  budgetResetsAt: string | null;
  /** Single-use ref for retrieving the encrypted OAuth token (set during claim). */
  oauthSecretRef?: string;

  // Common
  maxConcurrentWorkers: number;
  totalTasks: number;
  createdAt: Date;
}

export interface AccountWorkspace {
  accountId: string;
  workspaceId: string;
  canClaim: boolean;
  canCreate: boolean;
}

export interface WebhookConfig {
  url: string;
  token: string;
  enabled: boolean;
  runnerPreference?: 'any' | 'user' | 'service' | 'action';
}

/**
 * `webhookConfig` as the workspace API returns it: the bearer token is never
 * serialised, only whether one is set (apps/web/src/lib/workspace-public.ts).
 */
export interface PublicWebhookConfig {
  url: string | null;
  enabled: boolean;
  runnerPreference?: 'any' | 'user' | 'service' | 'action';
  hasToken: boolean;
}

export interface WorkspaceProject {
  name: string;
  path?: string;
  description?: string;
  color?: string;
}

export interface Workspace {
  id: string;
  name: string;
  repo: string | null;
  localPath: string | null;
  memory: Record<string, unknown>;
  projects?: WorkspaceProject[];
  webhookConfig?: PublicWebhookConfig | null;
  accessMode?: 'open' | 'restricted';
  dataClass?: 'standard' | 'sensitive';
  /**
   * Whether this workspace's repo content (code, docs, PR diffs) is chunked and
   * embedded for search. Default true. false = no ingest job is enqueued,
   * claimed or run; stored chunks stay until a PATCH with purgeKnowledge: true.
   */
  knowledgeIngest?: boolean;
  /**
   * Whether the `code` corpus is chunked and embedded (docs, specs and PR diffs
   * are governed by knowledgeIngest alone). New workspaces start false; existing
   * ones are true. false deletes nothing.
   */
  knowledgeCodeIngest?: boolean;
  createdAt: Date;
  updatedAt: Date;
  taskCount?: number;
  activeWorkerCount?: number;
}

/**
 * Who executes a mission's tasks. 'runner' (default): background runners
 * auto-claim them. 'local': a person runs them from their own interactive
 * session (explicit claim_task {taskId}); runners never auto-claim. Orthogonal
 * to the held pause, which wins over both.
 */
export type MissionExecutor = 'runner' | 'local';

export interface Mission {
  id: string;
  teamId: string;
  workspaceId: string | null;
  title: string;
  description: string | null;
  status: MissionStatusValue;
  priority: number;
  defaultBackend?: AgentBackend | null;
  scheduleId: string | null;
  parentMissionId: string | null;
  createdByUserId: string | null;
  requiresReview: boolean;
  mergePolicy?: MergePolicy | null;
  isHeld?: boolean;
  executor?: MissionExecutor;
  startAt?: Date | null;
  startResolution?: 'explicit' | 'relative' | 'known_budget_reset' | 'default_budget_window' | null;
  createdAt: Date;
  updatedAt: Date;
  // Relations
  workspace?: Workspace;
  tasks?: Task[];
  subMissions?: Mission[];
  parentMission?: Mission;
  // Computed
  progress?: number;
  totalTasks?: number;
  completedTasks?: number;
}

// ============================================================================
// WORKSPACE POLICY — semantic risk classes and preset tiers
// ============================================================================

/** A workspace-level policy preset. Controls how each risk class is escalated. */
export type WorkspacePolicyPreset = 'cautious' | 'balanced' | 'autonomous';

/**
 * Universal semantic risk classes — these are the same across every repo.
 * What paths satisfy each class is detected per-repo, never hand-typed.
 */
export type RiskClassName =
  | 'destructive_schema_change'  // ORM migrations + schema files
  | 'ci_deploy_config'           // GitHub Actions, Dockerfiles, deploy configs
  | 'auth_and_secrets'           // Auth modules, secret loaders, .env schemas
  | 'dependency_bump'            // Lockfiles and package manifests
  | 'public_api_contract';       // Shared types, OpenAPI specs, public surface

/** Action for a risk class within a given preset tier. */
export type RiskClassAction = 'human' | 'agent-review' | 'auto';

/** One risk class entry in a workspace policy. Paths are always detected, never typed. */
export interface RiskClassEntry {
  name: RiskClassName;
  /** Auto-detected paths for this class in this repo. Set by init scan, never by user. */
  detectedPaths: string[];
  /**
   * @deprecated Hand-written additions are no longer accepted on write and are
   * ignored when matching. Refresh `detectedPaths` with a re-scan instead.
   */
  userPaths?: string[];
}

/**
 * Workspace policy model — the only source of merge-policy paths.
 * A single preset selects per-class escalation behavior; detected paths are derived,
 * not authored. The reviewer sees intent ("destructive schema changes escalate here"),
 * not a raw glob list.
 */
export interface WorkspacePolicyConfig {
  preset: WorkspacePolicyPreset;
  riskClasses: RiskClassEntry[];
  /** Required when preset implies agent-review escalation for any class. */
  reviewerRole?: string;
  /**
   * Pre-inject the PR's patch text into the reviewer task, instead of only the
   * changed-filename list. Off by default: it changes what the reviewer's
   * verdict is based on, so a workspace opts in rather than discovering it.
   * See `docs/design/reviewer-evidence-and-verification.md`.
   */
  reviewerPatchEvidence?: boolean;
  /** Token ceiling for that patch. Defaults to `REVIEWER_PATCH_TOKEN_BUDGET`. */
  reviewerPatchTokenBudget?: number;
}

// ============================================================================
// MERGE POLICY
// ============================================================================

export type MergePolicyTier =
  | 'auto-threshold'  // Tier 1 — CI-gated with size/path constraints
  | 'agent-review'    // Tier 2 — agent reviewer judges before merging
  | 'human';          // Tier 3 — explicit human gate, no auto-merge

export interface MergePolicy {
  tier: MergePolicyTier;

  // Tier 1 config (all optional; defaults match existing gitConfig behavior)
  threshold?: {
    maxLines?: number;          // total additions+deletions; default 800
    maxSourceLines?: number;    // non-test lines only; default = maxLines
    /**
     * @deprecated Hand-written; rejected on write. Still read (prefix match) as a
     * one-release fallback for stored values — see `LEGACY_PATH_FALLBACK_NOTE`.
     */
    denyPaths?: string[];
  };

  // Tier 2 config (required when tier = 'agent-review')
  agentReview?: {
    reviewerRole: string;               // slug of reviewer skill in workspace_skills
    /**
     * @deprecated Hand-written; rejected on write. Still read (prefix match) as a
     * one-release fallback for stored values — see `LEGACY_PATH_FALLBACK_NOTE`.
     */
    escalateToPaths?: string[];
    maxConfidenceThreshold?: number;    // 0–1; escalate if confidence < threshold (default 0.6)
    gateCondition?: 'approve-and-merge' | 'approve-only'; // default 'approve-and-merge'
  };

  // How long a PR can sit at this tier before notifying
  stallNotifyMinutes?: number;  // default: 30 for human/agent-review, 5 for auto-threshold

  /**
   * Who decides a migration that moves data (INSERT/UPDATE/DELETE/MERGE).
   * 'person' (default): a person merges it, as before. 'agent-review': it goes
   * through the reviewer agent like any other PR and lands on approval. Only
   * takes effect under tier 'agent-review' (there is no reviewer otherwise).
   * Destructive DDL, rewritten migrations and mixed PRs are unaffected.
   */
  dataMigrations?: DataMigrationsPolicy;

  /**
   * Who may approve a PR past review findings that are still open or awaiting
   * verification ("Approve and override" on a review escalation). 'admins'
   * (default): a team owner or admin who also holds merge permission on the repo
   * on GitHub. 'off': nobody; the findings have to be fixed, waived or deferred.
   */
  reviewOverride?: ReviewOverridePolicy;

  /**
   * Ask for buildd's own review of an open PR buildd did not open (a person's,
   * or an agent's `gh pr create`), on the PR webhook, so it goes through the same
   * review, verdict and merge-policy path as a buildd PR instead of reading
   * "Review not requested" until someone asks. Drafts, bots' PRs and release
   * candidates are never auto-reviewed. Each review is a reviewer agent run, so
   * it spends model budget per PR. Unset: on under tier 'agent-review' (the team
   * already chose agent review for its PRs), off otherwise
   * (`autoReviewUnownedEnabled`).
   */
  autoReviewUnowned?: boolean;

  /**
   * Review by risk (spec 62e985a8): a mode next to the tier, off unless
   * `enabled`. Read from the WORKSPACE policy only (a mission's policy never
   * turns it on). While on, a worker PR into the workspace's integration branch
   * merges on its own when green, conflict-free, not change-requested and
   * AC-tested; a PR touching a risk area waits for a person; and a release
   * waits for a person to approve one summary. Only a person changes it.
   * See apps/web/src/lib/review-by-risk.ts.
   */
  reviewByRisk?: ReviewByRiskPolicy;
}

/** The three risk areas a workspace lists paths for (R-5). Acceptance tests are found by AC id, so they need none. */
export const REVIEW_BY_RISK_PATH_AREAS = ['access', 'credentials', 'dataMigrations'] as const;
export type ReviewByRiskPathArea = (typeof REVIEW_BY_RISK_PATH_AREAS)[number];
/** Every R-4 area, path-listed or not. */
export type ReviewByRiskArea = ReviewByRiskPathArea | 'acceptanceTests';

export interface ReviewByRiskPolicy {
  enabled: boolean;
  /**
   * Repo paths per area: a path ending in `/` matches everything under it, one
   * ending in `*` is a prefix, anything else is an exact file (or a directory
   * prefix). An area with no paths holds nothing.
   */
  areas?: Partial<Record<ReviewByRiskPathArea, string[]>>;
}

const REVIEW_BY_RISK_KEYS = new Set(['enabled', 'areas']);
const MAX_REVIEW_BY_RISK_PATHS = 100;

/** Shape-check `mergePolicy.reviewByRisk`. Null = valid; a string = the error. */
export function reviewByRiskShapeError(val: unknown): string | null {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return 'mergePolicy.reviewByRisk must be an object';
  const o = val as Record<string, unknown>;
  for (const key of Object.keys(o)) {
    if (!REVIEW_BY_RISK_KEYS.has(key)) return `mergePolicy.reviewByRisk has unknown field: ${key}`;
  }
  if (typeof o.enabled !== 'boolean') return 'mergePolicy.reviewByRisk.enabled must be a boolean';
  if (o.areas === undefined) return null;
  if (!o.areas || typeof o.areas !== 'object' || Array.isArray(o.areas)) return 'mergePolicy.reviewByRisk.areas must be an object';
  for (const [area, paths] of Object.entries(o.areas as Record<string, unknown>)) {
    if (!(REVIEW_BY_RISK_PATH_AREAS as readonly string[]).includes(area)) {
      return `mergePolicy.reviewByRisk.areas has unknown area: ${area} (one of ${REVIEW_BY_RISK_PATH_AREAS.join(', ')}; acceptance tests are found by AC id and need no paths)`;
    }
    if (!Array.isArray(paths) || paths.length > MAX_REVIEW_BY_RISK_PATHS
      || !paths.every((p) => typeof p === 'string' && p.trim() && !p.startsWith('/') && !p.includes('..'))) {
      return `mergePolicy.reviewByRisk.areas.${area} must be a list of at most ${MAX_REVIEW_BY_RISK_PATHS} repo-relative paths`;
    }
  }
  return null;
}

/** The workspace's review-by-risk setting, or null when it is off or malformed (a malformed one reads as off). */
export function reviewByRiskOf(mergePolicy: unknown): ReviewByRiskPolicy | null {
  if (!mergePolicy || typeof mergePolicy !== 'object' || Array.isArray(mergePolicy)) return null;
  const raw = (mergePolicy as { reviewByRisk?: unknown }).reviewByRisk;
  if (raw == null || reviewByRiskShapeError(raw)) return null;
  const rbr = raw as ReviewByRiskPolicy;
  return rbr.enabled ? rbr : null;
}

export type DataMigrationsPolicy = 'person' | 'agent-review';
export type ReviewOverridePolicy = 'admins' | 'off';
export const VALID_REVIEW_OVERRIDE: ReviewOverridePolicy[] = ['admins', 'off'];
const VALID_DATA_MIGRATIONS: DataMigrationsPolicy[] = ['person', 'agent-review'];

/**
 * True when the reviewer agent, not a person, decides data migrations: tier
 * 'agent-review' and `dataMigrations: 'agent-review'`. Tolerates any stored
 * shape (a malformed or missing policy is the default: a person decides).
 */
export function agentReviewsDataMigrations(mergePolicy: unknown): boolean {
  if (!mergePolicy || typeof mergePolicy !== 'object' || Array.isArray(mergePolicy)) return false;
  const mp = mergePolicy as Record<string, unknown>;
  return mp.tier === 'agent-review' && mp.dataMigrations === 'agent-review';
}

/**
 * Whether a PR buildd did not open asks for buildd's review on its own
 * (`mergePolicy.autoReviewUnowned`). An explicit boolean wins; unset, it follows
 * the tier: on under 'agent-review', off otherwise. Tolerates any stored shape
 * (a missing or malformed policy is the default policy, which is off).
 */
export function autoReviewUnownedEnabled(mergePolicy: unknown): boolean {
  if (!mergePolicy || typeof mergePolicy !== 'object' || Array.isArray(mergePolicy)) return false;
  const mp = mergePolicy as Record<string, unknown>;
  if (typeof mp.autoReviewUnowned === 'boolean') return mp.autoReviewUnowned;
  return mp.tier === 'agent-review';
}

/**
 * A workspace's copy review (`gitConfig.copyReview`; absent = off). When a PR
 * changes user-facing strings, the reviewer judges just those strings against
 * the workspace's voice guide. 'review' posts the findings; 'gate' turns an
 * approval with strings to rewrite into request-changes carrying the rewrites.
 */
export type CopyReviewMode = 'review' | 'gate';
export interface CopyReviewConfig {
  /** Repo path of the voice guide the strings are judged against. */
  voiceGuide: string;
  /** Optional lint the reviewer runs in its checkout (e.g. `bun run copy:check`). */
  lintCommand?: string;
  /** Globs of UI files whose strings count. Default: UI-looking files under app/components/pages. */
  paths?: string[];
  mode: CopyReviewMode;
}
const COPY_REVIEW_MODES: CopyReviewMode[] = ['review', 'gate'];
const COPY_REVIEW_KEYS = new Set(['voiceGuide', 'lintCommand', 'paths', 'mode']);

export type CopyReviewParseResult =
  | { ok: true; config: CopyReviewConfig }
  | { ok: false; error: string; field?: string };

/** Shape-check a copy review config for the write path. */
export function parseCopyReviewConfig(val: unknown): CopyReviewParseResult {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return { ok: false, error: 'copyReview must be an object' };
  const o = val as Record<string, unknown>;
  for (const key of Object.keys(o)) {
    if (!COPY_REVIEW_KEYS.has(key)) return { ok: false, error: `copyReview has unknown field: ${key}`, field: key };
  }
  if (typeof o.voiceGuide !== 'string' || !o.voiceGuide.trim()) {
    return { ok: false, error: 'copyReview.voiceGuide must name the voice guide file', field: 'voiceGuide' };
  }
  if (!COPY_REVIEW_MODES.includes(o.mode as CopyReviewMode)) {
    return { ok: false, error: `copyReview.mode must be one of: ${COPY_REVIEW_MODES.join(', ')}`, field: 'mode' };
  }
  if (o.lintCommand !== undefined && (typeof o.lintCommand !== 'string' || !o.lintCommand.trim())) {
    return { ok: false, error: 'copyReview.lintCommand must be a command', field: 'lintCommand' };
  }
  if (o.paths !== undefined && (!Array.isArray(o.paths) || !o.paths.every((p) => typeof p === 'string' && p.trim()))) {
    return { ok: false, error: 'copyReview.paths must be a list of globs', field: 'paths' };
  }
  const config: CopyReviewConfig = { voiceGuide: o.voiceGuide.trim(), mode: o.mode as CopyReviewMode };
  if (typeof o.lintCommand === 'string') config.lintCommand = o.lintCommand.trim();
  if (Array.isArray(o.paths)) config.paths = o.paths as string[];
  return { ok: true, config };
}

/** The copy review a stored gitConfig asks for, or null (off). A malformed config reads as off. */
export function copyReviewConfigOf(gitConfig: unknown): CopyReviewConfig | null {
  if (!gitConfig || typeof gitConfig !== 'object') return null;
  const raw = (gitConfig as { copyReview?: unknown }).copyReview;
  if (raw == null) return null;
  const parsed = parseCopyReviewConfig(raw);
  return parsed.ok ? parsed.config : null;
}

// ── Visual review policy ─────────────────────────────────────────────────────
// Owner decision: visual audit is an automatic, workspace-governed process, never a
// routine owner prompt. Resolved team default -> workspace override -> mission
// exception by `resolveVisualReviewPolicy` (apps/web/src/lib/workflow/visual-review-policy.ts).

export const VISUAL_REVIEW_POLICY_MODES = ['strict', 'automatic', 'ask', 'off'] as const;
export type VisualReviewPolicyMode = (typeof VISUAL_REVIEW_POLICY_MODES)[number];
/** What applies when neither the team, the workspace nor the mission says. */
export const DEFAULT_VISUAL_REVIEW_POLICY: VisualReviewPolicyMode = 'automatic';

export function isVisualReviewPolicyMode(v: unknown): v is VisualReviewPolicyMode {
  return typeof v === 'string' && (VISUAL_REVIEW_POLICY_MODES as readonly string[]).includes(v);
}

/** The workspace override a stored gitConfig carries (`gitConfig.visualReview.policy`), or null (inherit). A malformed value reads as inherit. */
export function visualReviewPolicyOf(gitConfig: unknown): VisualReviewPolicyMode | null {
  if (!gitConfig || typeof gitConfig !== 'object') return null;
  const raw = (gitConfig as { visualReview?: unknown }).visualReview;
  if (!raw || typeof raw !== 'object') return null;
  const policy = (raw as { policy?: unknown }).policy;
  return isVisualReviewPolicyMode(policy) ? policy : null;
}

const VALID_TIERS: MergePolicyTier[] = ['auto-threshold', 'agent-review', 'human'];
const KNOWN_TOP_KEYS = new Set(['tier', 'threshold', 'agentReview', 'stallNotifyMinutes', 'dataMigrations', 'reviewOverride', 'autoReviewUnowned', 'reviewByRisk']);
const KNOWN_THRESHOLD_KEYS = new Set(['maxLines', 'maxSourceLines', 'denyPaths']);
const KNOWN_AGENT_REVIEW_KEYS = new Set(['reviewerRole', 'escalateToPaths', 'maxConfidenceThreshold', 'gateCondition']);

// ── Removed hand-written path fields ────────────────────────────────────────
//
// Merge-policy paths are auto-detected from the repo (POST /policy-init →
// policyConfig.riskClasses[].detectedPaths). The hand-typed lists below are
// refused on every write path; stored values are still read for one release.

/**
 * Dated marker for the read-only fallback that still honours stored
 * `escalateToPaths` / `denyPaths`. Added 2026-09-24; remove the fallback (and
 * these fields from the types) in the next release.
 */
export const LEGACY_PATH_FALLBACK_NOTE = 'legacy-hand-written-paths: read-only fallback added 2026-09-24, remove next release';

/** 400 body text for a request that carries a removed path field. */
export function removedPolicyPathFieldError(field: string): string {
  return `${field} is no longer accepted: merge-policy paths are detected from the repo, not typed. ` +
    `Use "Re-scan repo" on the workspace Merge Policy page (or MCP manage_workspaces action=init) to refresh them.`;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** First removed path field present in a MergePolicy-shaped value, as a dotted path under `prefix`. */
export function findRemovedPathFieldInMergePolicy(mp: unknown, prefix = 'mergePolicy'): string | null {
  if (!isObj(mp)) return null;
  if (isObj(mp.threshold) && 'denyPaths' in mp.threshold) return `${prefix}.threshold.denyPaths`;
  if (isObj(mp.agentReview) && 'escalateToPaths' in mp.agentReview) return `${prefix}.agentReview.escalateToPaths`;
  return null;
}

/** First removed path field present in a WorkspacePolicyConfig-shaped value. */
export function findRemovedPathFieldInPolicyConfig(pc: unknown, prefix = 'policyConfig'): string | null {
  if (!isObj(pc) || !Array.isArray(pc.riskClasses)) return null;
  const hit = pc.riskClasses.findIndex((e) => isObj(e) && 'userPaths' in e);
  return hit === -1 ? null : `${prefix}.riskClasses[${hit}].userPaths`;
}

/**
 * First removed path field present in a gitConfig-shaped write body (a full
 * gitConfig, a partial one, or the config form's flat body). Presence is what
 * counts — an empty array is refused too, so a stale client learns immediately.
 */
export function findRemovedPathFieldInGitConfig(gc: unknown, prefix = ''): string | null {
  if (!isObj(gc)) return null;
  const at = (k: string) => (prefix ? `${prefix}.${k}` : k);
  for (const key of ['autoMergeDenyPaths', 'escalateToPaths']) {
    if (key in gc) return at(key);
  }
  return findRemovedPathFieldInMergePolicy(gc.mergePolicy, at('mergePolicy'))
    ?? findRemovedPathFieldInPolicyConfig(gc.policyConfig, at('policyConfig'));
}

export type MergePolicyParseResult =
  | { ok: true; policy: MergePolicy }
  | { ok: false; error: string; field?: string };

/**
 * Shape-check a MergePolicy. Deliberately still tolerates the deprecated
 * `threshold.denyPaths` / `agentReview.escalateToPaths` keys, because this also
 * backs the fail-soft READ path — rejecting them here would drop a stored legacy
 * policy to the default. Write paths must call
 * `findRemovedPathFieldInMergePolicy` first and refuse with
 * `removedPolicyPathFieldError`.
 */
export function parseMergePolicy(val: unknown): MergePolicyParseResult {
  if (!val || typeof val !== 'object' || Array.isArray(val)) {
    return { ok: false, error: 'mergePolicy must be an object' };
  }
  const obj = val as Record<string, unknown>;

  // Reject unknown top-level keys
  for (const key of Object.keys(obj)) {
    if (!KNOWN_TOP_KEYS.has(key)) {
      return { ok: false, error: `mergePolicy has unknown field: ${key}`, field: key };
    }
  }

  if (!VALID_TIERS.includes(obj.tier as MergePolicyTier)) {
    return {
      ok: false,
      error: `mergePolicy.tier must be one of: ${VALID_TIERS.join(', ')}`,
      field: 'tier',
    };
  }

  if (obj.dataMigrations !== undefined && !VALID_DATA_MIGRATIONS.includes(obj.dataMigrations as DataMigrationsPolicy)) {
    return {
      ok: false,
      error: `mergePolicy.dataMigrations must be one of: ${VALID_DATA_MIGRATIONS.join(', ')}`,
      field: 'dataMigrations',
    };
  }

  if (obj.reviewOverride !== undefined && !VALID_REVIEW_OVERRIDE.includes(obj.reviewOverride as ReviewOverridePolicy)) {
    return {
      ok: false,
      error: `mergePolicy.reviewOverride must be one of: ${VALID_REVIEW_OVERRIDE.join(', ')}`,
      field: 'reviewOverride',
    };
  }

  if (obj.autoReviewUnowned !== undefined && typeof obj.autoReviewUnowned !== 'boolean') {
    return { ok: false, error: 'mergePolicy.autoReviewUnowned must be a boolean', field: 'autoReviewUnowned' };
  }

  // Not tied to the tier (see the memory on write-time threshold validation):
  // the mode sits next to whatever tier the workspace runs.
  if (obj.reviewByRisk !== undefined) {
    const err = reviewByRiskShapeError(obj.reviewByRisk);
    if (err) return { ok: false, error: err, field: 'reviewByRisk' };
  }

  if (obj.threshold !== undefined) {
    if (!obj.threshold || typeof obj.threshold !== 'object' || Array.isArray(obj.threshold)) {
      return { ok: false, error: 'mergePolicy.threshold must be an object', field: 'threshold' };
    }
    for (const key of Object.keys(obj.threshold as object)) {
      if (!KNOWN_THRESHOLD_KEYS.has(key)) {
        return { ok: false, error: `mergePolicy.threshold has unknown field: ${key}`, field: `threshold.${key}` };
      }
    }
  }

  if (obj.agentReview !== undefined) {
    if (!obj.agentReview || typeof obj.agentReview !== 'object' || Array.isArray(obj.agentReview)) {
      return { ok: false, error: 'mergePolicy.agentReview must be an object', field: 'agentReview' };
    }
    for (const key of Object.keys(obj.agentReview as object)) {
      if (!KNOWN_AGENT_REVIEW_KEYS.has(key)) {
        return { ok: false, error: `mergePolicy.agentReview has unknown field: ${key}`, field: `agentReview.${key}` };
      }
    }
    const ar = obj.agentReview as Record<string, unknown>;
    if (typeof ar.reviewerRole !== 'string' || !ar.reviewerRole) {
      return { ok: false, error: 'mergePolicy.agentReview.reviewerRole must be a non-empty string', field: 'agentReview.reviewerRole' };
    }
  }

  return { ok: true, policy: obj as unknown as MergePolicy };
}

export type MissionNoteAuthorType = 'agent' | 'user' | 'system' | 'mcp';
export type MissionNoteType =
  | 'decision'
  | 'question'
  | 'warning'
  | 'suggestion'
  | 'update'
  | 'reply'
  | 'guidance'
  | 'reviewer_approved'
  | 'reviewer_request_changes'
  | 'reviewer_escalated';
export type MissionNoteStatus = 'open' | 'answered' | 'dismissed';

export interface MissionNote {
  id: string;
  missionId: string;
  taskId: string | null;
  workerId: string | null;
  authorType: MissionNoteAuthorType;
  type: MissionNoteType;
  title: string;
  body: string | null;
  actorLabel: string | null;
  collapseKey: string | null;
  collapseCount: number;
  replyTo: string | null;
  defaultChoice: string | null;
  /** The task a question is about when it is not `taskId` (an organizer's decision about a build task). */
  subjectTaskId?: string | null;
  /** A question's structured options; null when they live only in the body. */
  options?: WaitingForOption[] | null;
  status: MissionNoteStatus;
  createdAt: Date;
}

export interface McpToolCall {
  server: string;
  tool: string;
  ts: number;
  ok: boolean;
  durationMs?: number;
}

export interface TaskHandoff {
  /** One-line delivery summary, required when handoff exists. */
  delivered: string;
  /** Interfaces/exports added — function/type/route/table names, not prose. */
  interfaces?: string[];
  /** Decisions made, each with a one-line why. */
  decisions?: Array<{ decision: string; why: string }>;
  /** Non-obvious traps a consumer of this work would otherwise re-discover. */
  gotchas?: string[];
  /** Named, explicitly — not "everything else". */
  leftUndone?: string[];
}

/**
 * `structuredOutput.blockedByCapability`: the run could not finish part of its
 * work because an access request it made (`request_capability`) was not
 * granted: refused by a person, expired after the wait window, withdrawn, or
 * granted but unusable (e.g. no query role configured). Accepted only for a
 * request this worker made; naming a live grant is refused ("use it").
 * The server fills `outcome` and `reason` from the request row.
 */
export interface BlockedByCapability {
  /** The request id `request_capability` returned (`grant.id`). */
  requestId: string;
  /** What could not be delivered without it, in a sentence. */
  whatIsMissing?: string;
  /** Server-filled: how the request ended (`denied`, `expired`, `revoked`, `withdrawn`, `query_role_unconfigured`, …). */
  outcome?: string;
  /** Server-filled: the person's reason, or the closing reason code. */
  reason?: string | null;
}

/**
 * `structuredOutput.proceededWithout`: the run asked for access, did not get
 * it, and finished anyway. Required on any completion whose worker has a
 * request that was never granted and is not named in `blockedByCapability`,
 * so a result never quietly ships with the data it asked for missing. The
 * task summary leads with it.
 */
export interface ProceededWithout {
  requestId: string;
  /** What the result lacks because of it, in a sentence. */
  whatIsMissing: string;
  /** Server-filled, as on BlockedByCapability. */
  outcome?: string;
  reason?: string | null;
}

export interface TaskResult {
  summary?: string;
  branch?: string;
  commits?: number;
  sha?: string;
  files?: number;
  added?: number;
  removed?: number;
  prUrl?: string;
  prNumber?: number;
  structuredOutput?: Record<string, unknown>;
  mcpServers?: string[];
  nextSuggestion?: string;
  /** Set by the stale-worker reaper when it auto-completes a task that delivered a PR/artifact. */
  reaperAutoCompleted?: boolean;
  /** The summary this replaced, when an admin corrected it after completion. See correct_task_result. */
  previousSummary?: string;
  /** ISO timestamp of the last admin correction to `summary`. */
  summaryCorrectedAt?: string;
  /** Identifier of the caller that made the correction (worker id or token label). */
  correctedBy?: string;
  /**
   * Provenance of `summary`. 'agent' = the agent explicitly passed it to
   * complete_task. 'fallback' = the runner derived it from the SDK's last
   * assistant message because the session ended without a complete_task
   * call — often a stray conversational aside, not an outcome. Consumers
   * (KB ingestion, UI) must not present a 'fallback' summary as an
   * authored outcome. Missing = written before this field existed.
   */
  summarySource?: 'agent' | 'fallback';
  /** Compact failure evidence written on a terminal state. See TaskEvidence. */
  evidence?: TaskEvidence;
  /** Claims the record contradicts. See TaskMismatch. */
  mismatch?: TaskMismatch[];
}

export const TASK_EVIDENCE_ERROR_CLASSES = [
  'test_failure', 'type_error', 'lint_ratchet', 'timeout', 'infra', 'auth', 'unknown',
] as const;
export type TaskEvidenceErrorClass = (typeof TASK_EVIDENCE_ERROR_CLASSES)[number];

/**
 * A small, structured record of what a task hit — the key error lines, never
 * the full log. Written by the server on a terminal state (`result.evidence`).
 */
export interface TaskEvidence {
  errorClass: TaskEvidenceErrorClass;
  /** Up to ~40 lines: failing test names and assertion/error messages, cleaned and redacted. */
  keyLines: string[];
  /** The last Bash command that exited non-zero, redacted, with its exit code. */
  lastFailingCommand?: { command: string; exitCode: number | null };
  /** Each check's name and state when the task ended. */
  ciChecks?: Array<{ name: string; state: 'passed' | 'failed' | 'pending'; url: string | null }>;
  /** Server-recorded diff size. */
  diff: { files: number; added: number; removed: number };
  /** Pointers only: the full log stays on GitHub. */
  links: { ciRunUrl?: string; prUrl?: string; fullLogUrl?: string };
  /** Where keyLines came from. `ci_digest` = seeded from the digest the task was given. */
  keyLinesSource: 'traces' | 'ci_digest' | 'error' | 'none';
  capturedAt: string;
}

/**
 * `fix_check_still_red`: a CI-fix attempt reported success while the check it
 * was sent to fix was still red (or not yet green) on the PR head.
 * `fix_head_unchanged`: a review or CI fix attempt completed with the PR head
 * still at the commit it was filed for: it pushed nothing (apps/web/src/lib/fix-no-change.ts).
 */
export type TaskMismatchKind = 'pushed_without_diff' | 'success_with_red_check' | 'last_command_failed' | 'fix_check_still_red' | 'fix_head_unchanged';

/** One claim the task made that its own record contradicts. */
export interface TaskMismatch {
  kind: TaskMismatchKind;
  detail: string;
}

/**
 * Structured artifact protocol for task results.
 *
 * This defines the TARGET shape that task results should converge towards.
 * Existing tasks may not match this shape — consumers must handle missing fields.
 * The orchestrator uses this structure to reason about completed work and decide next steps.
 */
export interface TaskArtifactResult {
  type: 'summary' | 'finding' | 'report' | 'review' | 'error';
  output: string;
  status: 'completed' | 'needs_followup' | 'blocked';
  nextSuggestion?: string;
  metadata?: {
    pr?: string;
    prNumber?: number;
    branch?: string;
    filesChanged?: number;
    commitCount?: number;
    custom?: Record<string, unknown>;
  };
}

export interface RetryFailureContext {
  /** Human-readable summary of the failure (CI log excerpt, reviewer feedback, error message). */
  summary: string;
  /** Broad category for programmatic routing. */
  errorType?: 'ci_failure' | 'reviewer_request_changes' | 'runtime_error' | 'timeout' | 'budget_exhausted';
  /** SHA of the last commit on the prior attempt's branch (same as context.lastCommitSha). */
  commitSha?: string;
}

export interface TaskRetryContext {
  /** Branch name from the prior attempt (e.g. "buildd/abc123-fix-login-flow"). */
  resumeBranch?: string;
  /** SHA of the last commit on resumeBranch, captured at failure time. */
  lastCommitSha?: string;
  /** Structured failure context from the prior attempt. */
  failureContext?: RetryFailureContext | string; // string for backward compat with existing tasks
}

export interface Task {
  id: string;
  workspaceId: string;
  externalId: string | null;
  externalUrl: string | null;
  title: string;
  /** Short 2–4 word display label (≤48 chars). Supplied by the creator or the
   * creation-time classifier; NULL on legacy rows. Draw it via
   * `taskDisplayLabel` (`@buildd/core/task-label`), which falls back to the title. */
  label?: string | null;
  description: string | null;
  context: Record<string, unknown>;
  status: TaskStatusType;
  priority: number;
  mode: TaskModeValue;
  runnerPreference: RunnerPreferenceValue;
  requiredCapabilities: string[];
  claimedBy: string | null;
  claimedAt: Date | null;
  expiresAt: Date | null;
  // Creator tracking
  createdByAccountId: string | null;
  createdByWorkerId: string | null;
  creationSource: CreationSourceValue;
  parentTaskId: string | null;
  project?: string | null;
  category?: TaskCategoryValue | null;
  outputRequirement?: OutputRequirementValue;
  outputSchema?: Record<string, unknown> | null;
  // Mission linking
  missionId: string | null;
  // Workflow DAG: task IDs that must complete before this task is claimable
  dependsOn: string[];
  // Declared files/globs this task expects to create or modify
  pathManifest?: string[] | null;
  // Declaration snapshot + provenance for pathManifest (see PathDeclaration)
  pathDeclaration?: PathDeclaration | null;
  // Ownership revision: bumped by every lease acquisition, narrowing and release
  pathClaimRevision?: number;
  // Connector IDs this task requires — subset of the role's connectorRefs.
  // Only these connectors trigger a hard claim-block when unavailable.
  requiredConnectors?: string[] | null;
  result: TaskResult | null;
  backend?: AgentBackend;
  requiresReview?: boolean;
  startAt?: Date | null;
  // Loop primitive — null when not a looped task (behaves exactly as today)
  loopConfig?: LoopConfig | null;
  loopIteration?: number;
  loopState?: LoopState | null;
  createdAt: Date;
  updatedAt: Date;
  workspace?: Workspace;
  mission?: Mission;
  worker?: Worker;
  account?: Account;
  // Creator tracking relations
  creatorAccount?: Account;
  creatorWorker?: Worker;
  parentTask?: Task;
  subTasks?: Task[];
}

export type WorkerExitCause =
  | 'code_failure'
  | 'budget_limited'
  | 'infra_failure'
  /**
   * The backend credential was rejected (401, expired or invalid login).
   * Infrastructure, not the work: never charged against the task's retry
   * budget; the task is held for the credential (failure-incident-recovery §18).
   */
  | 'auth_failure'
  /** Row created at claim, never started by any runner (over-claim artifact). */
  | 'never_started'
  /** Session started but streamed no output at all (0 turns, $0). */
  | 'silent_start'
  | 'reassigned'
  | 'condition_unmet'
  | 'sandbox_mount_gap'
  /**
   * The agent correctly stopped to ask a human a question (AskUserQuestion),
   * and nobody answered before the waiting_input timeout — not a crash, not a
   * code defect. Excluded from the failure rate and failure-signature ranking,
   * but still queryable by this exit cause.
   */
  | 'needs_input'
  /**
   * This server refused a mutation from the session (a 4xx, or an unqueueable
   * 5xx) rather than the session crashing. Describes the REQUEST, not the work
   * — not charged against the task's retry budget, but bounded by the PATCH
   * route's infraRetryCount budget so the exemption cannot loop forever.
   */
  | 'server_refused'
  /**
   * A declared output gate refused the completion: the session ran and shipped
   * nothing reviewable. Charged — but not as a code failure.
   */
  | 'output_unmet'
  /**
   * The task was cancelled while this worker's session was still running.
   * Bookkeeping — excluded from the failure rate, never charged a retry.
   */
  | 'task_cancelled';

export interface Worker {
  id: string;
  taskId: string | null;
  workspaceId: string;
  accountId: string | null;
  name: string;
  runner: string;
  branch: string;
  status: WorkerStatusType;
  waitingFor: WaitingFor | null;
  costUsd: number;
  /** How costUsd and the tokens were charged (docs/specs/real-and-virtual-cost.md). NULL = no usage. */
  costBasis?: 'real' | 'virtual' | 'mixed' | 'unknown' | null;
  turns: number;
  startedAt: Date | null;
  completedAt: Date | null;
  error: string | null;
  exitCause?: WorkerExitCause | null;
  /**
   * A running worker with no progress (milestone, tool call, MCP call) for
   * longer than 30 minutes: how long, in ms. Absent when not stalled. Heartbeats
   * do not count. Computed by `stalledFor` (apps/web/src/lib/stalled-run.ts).
   */
  stalledForMs?: number;
  createdAt: Date;
  updatedAt: Date;
  mcpCalls?: McpToolCall[];
  task?: Task;
  workspace?: Workspace;
  account?: Account;
  artifacts?: Artifact[];
}

/**
 * `POST /api/workers/[id]/replacement` (body `{ prNumber }`): a person named
 * the PR that replaces this worker's closed-unmerged PR. Display only, stored
 * as `workers.namedReplacementPrNumber` / `namedReplacementPrUrl`.
 */
export interface LinkWorkerReplacementResponse {
  ok: true;
  prNumber: number;
  url: string;
}

export interface WaitingForOption {
  label: string;
  description?: string;
  recommended?: boolean;
  /**
   * What choosing this option leads to, in one line (question brief). Absent
   * on older questions; renderers fall back to `description`.
   */
  consequence?: string;
  /** The consequence cut to the button line, under 40 characters (Navigation R-16). */
  effect?: string;
  /** What the option does to the task: continues, finishes, stops or changes (packages/core/question-waits.ts). */
  outcome?: 'continues' | 'finishes' | 'stops' | 'changes';
}

/**
 * Where a question was asked from, filled in by the runner from facts it has
 * (never by the agent): the task, its branch, the file last edited.
 */
export interface QuestionWhere {
  taskTitle?: string;
  branch?: string;
  file?: string;
}

/** Claim-time capability marker for the question gate (see ClaimTasksResponse). */
export interface QuestionGateMarker {
  /** Pushbacks per worker before a question is sent as-is. */
  maxPushbacks: number;
}

/** The agent's recommended default for a question, and why (one line). */
export interface QuestionRecommendation {
  label: string;
  reason?: string;
}

export interface WaitingFor {
  /** `pause`: a person paused a running agent; answering it (Resume) continues the same session. */
  type: 'question' | 'permission' | 'confirmation' | 'pause';
  prompt: string;
  options?: (string | WaitingForOption)[];
  /**
   * Set server-side when a `question` carries no real prompt (the runner's
   * fallback text, or empty/whitespace) — the agent stopped and asked, but the
   * contract that it state what it needs was not met. Surfaced distinctly
   * rather than accepted silently.
   */
  contractViolation?: boolean;
  /**
   * Advisory, set server-side: the question names no decision ("How should I
   * proceed?"; packages/core/human-attention.ts `isGenericDecisionTitle`). The
   * question is still parked.
   */
  genericTitle?: boolean;
  /**
   * The task the decision is about, when it is not the asking worker's own
   * task. Validated on park: same mission, or same workspace.
   */
  subjectTaskId?: string;
  /**
   * Question brief (module header: packages/core/question-brief.ts): at most two
   * sentences saying which task this is and exactly what is being decided.
   * Optional; questions without it still render.
   */
  context?: string;
  /** The agent's recommended option and why. */
  recommended?: QuestionRecommendation;
  /** Deterministic origin facts the runner adds. */
  where?: QuestionWhere;
  /**
   * Human-attention disposition (packages/core/needs-you.ts), stamped
   * by the worker PATCH route on every park: only `ask` (or a `hold` past its
   * `resurfaceAt`) is admitted to Needs You. A runner may send `ask`/`hold`
   * from its question-gate reply, or `recovered` with a `repairTaskId` the
   * server verifies; anything else is re-checked server-side.
   */
  disposition?: 'ask' | 'hold' | 'recovered';
  dispositionBy?: 'gate' | 'server_recheck' | 'permission' | 'backfill';
  /** The question gate's outcome that produced the disposition, when the gate did. */
  gateOutcome?: string;
  /** The hard rail that forced an `ask`. */
  rail?: string;
  /** The repair task that owns a `recovered` park. */
  repairTaskId?: string;
  holdReason?: string;
  /** ISO timestamp a `hold` is surfaced at. */
  resurfaceAt?: string;
}

/** Normalize mixed options (string[] or WaitingForOption[]) to WaitingForOption[] */
export function normalizeWaitingForOptions(
  raw?: (string | WaitingForOption)[] | null
): WaitingForOption[] | undefined {
  if (!raw?.length) return undefined;
  return raw.map((o) =>
    typeof o === 'string' ? { label: o } : o
  );
}

/** Artifact access control. Private artifacts are visible only to logged-in
 *  workspace members; public artifacts are viewable by anyone with the share link. */
export type ArtifactVisibility = 'private' | 'public';

export interface Artifact {
  id: string;
  workerId: string;
  workspaceId: string | null;
  key: string | null;
  type: ArtifactTypeValue;
  title: string | null;
  content: string | null;
  storageKey: string | null;
  shareToken: string | null;
  visibility: ArtifactVisibility;
  metadata: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
  url?: string;
}

export interface CreateArtifactInput {
  type: ArtifactTypeValue;
  title: string;
  content?: string;
  url?: string;
  key?: string;
  metadata?: Record<string, unknown>;
}

export interface UpdateArtifactInput {
  title?: string;
  content?: string;
  metadata?: Record<string, unknown>;
}

/** @deprecated Use Memory service types instead. Kept for backward compat. */
export interface Observation {
  id: string;
  workspaceId: string;
  workerId: string | null;
  taskId: string | null;
  project: string | null;
  type: 'discovery' | 'decision' | 'gotcha' | 'pattern' | 'architecture' | 'summary';
  title: string;
  content: string;
  files: string[];
  concepts: string[];
  createdAt: Date;
}

export interface TaskScheduleTemplate {
  title: string;
  description?: string;
  mode?: TaskModeValue;
  priority?: number;
  runnerPreference?: RunnerPreferenceValue;
  requiredCapabilities?: string[];
  context?: Record<string, unknown>;
}

export interface TaskSchedule {
  id: string;
  workspaceId: string;
  name: string;
  cronExpression: string;
  timezone: string;
  taskTemplate: TaskScheduleTemplate;
  enabled: boolean;
  nextRunAt: Date | null;
  lastRunAt: Date | null;
  lastTaskId: string | null;
  totalRuns: number;
  consecutiveFailures: number;
  lastError: string | null;
  maxConcurrentFromSchedule: number;
  pauseAfterFailures: number;
  createdByUserId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type WorkspaceSkillOrigin = 'scan' | 'manual';

export type SkillModel = 'sonnet' | 'opus' | 'haiku' | 'inherit' | (string & {});

export interface WorkspaceSkill {
  id: string;
  workspaceId: string;
  slug: string;
  name: string;
  description: string | null;
  content: string;
  contentHash: string;
  source: string | null;
  enabled: boolean;
  origin: WorkspaceSkillOrigin;
  metadata: SkillMetadata;
  // Role config
  model: SkillModel;
  allowedTools: string[];
  canDelegateTo: string[];
  background: boolean;
  maxTurns: number | null;
  color: string;
  /** @deprecated Superseded by `connectorRefs`. Kept for back-compat during rollout. */
  mcpServers: string[];
  /** @deprecated Superseded by `connectorRefs`. Kept for back-compat during rollout. */
  requiredEnvVars: Record<string, string>;
  /** IDs of connectors (connectors table) this role mounts. */
  connectorRefs: string[];
  createdAt: Date;
  updatedAt: Date;
}

export interface SkillBundleFile {
  path: string;
  content: string;
  executable?: boolean;
  encoding?: 'utf-8' | 'base64';
}

export interface SkillBundle {
  slug: string;
  name: string;
  description?: string;
  content: string;
  contentHash?: string;
  referenceFiles?: Record<string, string>;
  files?: SkillBundleFile[];
  // Role config
  model: SkillModel;
  allowedTools: string[];
  canDelegateTo: string[];
  background: boolean;
  maxTurns: number | null;
  /** @deprecated Superseded by `connectorRefs`. Kept for back-compat during rollout. */
  mcpServers: string[];
  /** @deprecated Superseded by `connectorRefs`. Kept for back-compat during rollout. */
  requiredEnvVars: Record<string, string>;
  /** IDs of connectors (connectors table) this role mounts. */
  connectorRefs?: string[];
}

export interface McpServerConfig {
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  type?: 'stdio' | 'http';
  url?: string;
}

export interface RoleConfig {
  slug: string;
  configHash: string;
  configUrl: string;
  type: 'builder' | 'service';
  repoUrl?: string;
  model: string;
  allowedTools: string[];
  canDelegateTo: string[];
  background: boolean;
  maxTurns: number | null;
}

/**
 * The role's persona text, delivered on every claim whose task resolves a role
 * row — packaged to object storage or not.
 *
 * `RoleConfig` above only exists for roles that were packaged to R2, and a
 * seeded default role never is. The persona is the one part of a role the agent
 * cannot do without, so it rides the claim response directly rather than
 * through the bundle.
 */
export interface RoleInstructions {
  slug: string;
  name: string;
  content: string;
}

export interface SkillMetadata {
  version?: string;
  author?: string;
  referenceFiles?: Record<string, string>;
  repoUrl?: string;
  commitSha?: string;
}

// ============================================================================
// MODEL CAPABILITIES (SDK v0.2.49+)
// ============================================================================

export interface ModelCapabilities {
  supportsEffort: boolean;
  supportedEffortLevels: string[];
  supportsAdaptiveThinking: boolean;
}

export interface ModelCapabilitiesEvent {
  model: string;
  capabilities: ModelCapabilities | null;
  warnings: string[];
}

// ============================================================================
// WORKER ENVIRONMENT
// ============================================================================

export interface WorkerTool {
  name: string;
  version?: string;
}

export interface McpServerInfo {
  name: string;
  requiredVars: string[];
  resolved: boolean;
}

/**
 * What a runner reports about serving the ACP bridge (`buildd acp`, the
 * `buildd-acp` shim). Reported by the runner, never derived on the server:
 * buildd cannot see T3, so only the runner can say the bridge works.
 */
export interface RunnerAcpCapability {
  /** Absolute path of the `buildd-acp` shim, or null when none exists (Windows, or not written). */
  shimPath: string | null;
  /** The main.ts the shim execs; null when there is no shim or it is not ours. */
  target: string | null;
  /** The shim launches THIS runner's install. On Windows (no shim) true: the direct command is used. */
  pointsHere: boolean;
  /** Runner version that reported this. */
  version: string;
  platform: string;
  /** This runner's bun and bridge entry: the direct command where there is no shim. */
  bunPath: string;
  mainPath: string;
}

export interface WorkerEnvironment {
  /** ACP bridge capability; absent on runner builds that predate it. */
  acp?: RunnerAcpCapability;
  /** Latest real launch/CDP round trip; configuration alone is not capability. */
  browserProvider?: {
    provider: 'local' | 'cloudflare';
    ok: boolean;
    checkedAt: string;
    code?: string;
    detail?: string;
    handle?: string;
    browserVersion?: string;
    latencyMs?: number;
  };
  tools: WorkerTool[];
  envKeys: string[];
  mcp: string[] | McpServerInfo[];
  mcpServers?: McpServerInfo[];
  labels: Record<string, string>;
  scannedAt: string;
  /**
   * Claude Code CLI version bundled by this runner's installed
   * @anthropic-ai/claude-agent-sdk (read from its manifest.json, not the SDK's
   * own npm version). Lets the claim route refuse a task whose resolved model
   * needs a newer client before a worker session starts — see
   * packages/core/model-capability-requirements.ts. Absent on runner builds
   * that predate this field; the claim gate fails open in that case.
   */
  claudeCliVersion?: string;
  /**
   * Post-update canary status (apps/runner/src/update-canary.ts). Present on
   * runner builds that ship the canary; `lastTrip` is the loud part — a role
   * that failed deterministically right after an update, and whether the
   * runner rolled itself back.
   */
  updateCanary?: RunnerUpdateCanaryReport;
  /**
   * What this runner is in the fleet (./runner-fleet): a `--once` run reports
   * `ephemeral: true`, concurrency 1, its executor and, in a cloud container,
   * the dispatcher's group. Absent on host runners and on older builds; the
   * server then derives it from the heartbeat URL.
   */
  fleet?: RunnerFleetIdentity;
  /**
   * Quality Scout host advert (apps/runner/src/scout-host.ts): the repos this
   * runner can host Scout probes for and which ports. Present only when the
   * runner can sandbox a probe command (bwrap) or the operator set
   * BUILDD_SCOUT_UNSANDBOXED=1; absent with BUILDD_SCOUT_HOST=0.
   */
  scoutHost?: { repos: string[]; command?: boolean; capture?: boolean; appBoot?: boolean };
  /**
   * A person's hold on this runner (`buildd hold`, ./runner-hold): nothing new
   * starts while it is in force; running work finishes. Null or absent = not
   * held. The claim route gives a held runner's broad claim nothing, and the
   * dashboard shows it as on hold instead of idle.
   */
  hold?: RunnerHold | null;
  /**
   * How this runner's own logins share its slots (./runner-login-mode, spec
   * 34a48877 R-14): balanced, claude-first or codex-first. Absent on runner
   * builds that predate it, which behave as claude-first.
   */
  loginMode?: import('./runner-login-mode').LoginMode;
  /**
   * The confinement this runner can apply, per backend and mode, from this
   * process's own probe (./runner-isolation). Absent on runner builds that
   * predate it: readers then fall back to the legacy `sandboxEnabled` boolean,
   * whose cause is unknown.
   */
  isolation?: RunnerIsolationRecord;
}

export interface RunnerUpdateCanaryReport {
  enabled: boolean;
  onProbation: boolean;
  probationFrom: string | null;
  probationTo: string | null;
  probationStartedAt: string | null;
  claimsHalted: boolean;
  /** Commit the updater refuses to re-apply until a newer one is published. */
  skippedCommit: string | null;
  lastTrip: {
    at: string;
    role: string;
    badCommit: string;
    rolledBackTo: string;
    failures: number;
    signature: string;
    rollbackStatus: 'pending' | 'started' | 'succeeded' | 'failed' | 'not_attempted';
    rollbackError?: string;
  } | null;
}

/**
 * The workspaces one runner row of `GET /api/workers/active` serves, as the
 * caller can see them. The three arrays run index for index. A team name is
 * null when the team is unknown; older servers omit `workspaceTeamNames`.
 */
export interface ActiveRunnerWorkspaces {
  workspaceIds: string[];
  workspaceNames: string[];
  workspaceTeamNames?: Array<string | null>;
}

/**
 * The runner's own live update-state — the same fields it reports on its
 * local, unauthenticated-off-box `/api/version` endpoint
 * (`apps/runner/src/index.ts`) — now also sent on every heartbeat (see
 * `apps/runner/src/updater.ts`'s `getRunnerUpdateSnapshot` and
 * `apps/runner/src/buildd.ts`'s `sendHeartbeat`) and persisted on
 * `worker_heartbeats`. Lets `GET /api/workers/active` show a runner's
 * drift/update status without SSH into the host.
 */
export interface RunnerUpdateSnapshot {
  /** The commit this process loaded at boot (or after its last successful self-update) — not a fresh disk read. */
  currentCommit: string | null;
  /** Fresh `git rev-parse HEAD`, read at snapshot time. */
  diskCommit: string | null;
  /** True when diskCommit and currentCommit disagree — an external process rewrote the tree without restarting this runner. */
  commitDrift: boolean;
  updating: boolean;
  updateAvailable: boolean;
  /**
   * Set while a self-update is in progress (epoch ms); null otherwise. `phase`
   * `draining`: claims halted, agents finishing or being paused; `updating`:
   * the update applied (`endsAt` = when), or the new version has not yet
   * continued the agents paused for it (spec 47c97f48, R-5). Older runners
   * send only since/endsAt/busy.
   */
  updateDrain?: {
    since: number;
    endsAt: number;
    busy: number;
    phase?: 'draining' | 'updating';
    targetVersion?: string | null;
    paused?: Array<{ workerId: string; taskId: string | null; title: string | null; since: number | null }>;
  } | null;
  /** The branch this install tracks (its `BUILDD_BRANCH`). */
  trackedBranch: string;
}

/**
 * Which model login a runner's agents use, as the runner detects it on its own
 * machine (docs/specs/runner-model-login-detect-say-report.md). A label only: the runner
 * never sends the credential, and the server stores nothing but one of these
 * words. Sent on every heartbeat as `modelAuthSource`.
 */
export const RUNNER_MODEL_AUTH_SOURCES = ['machine_token', 'machine_login', 'api_key', 'none'] as const;
export type RunnerModelAuthSource = (typeof RUNNER_MODEL_AUTH_SOURCES)[number];

export function isRunnerModelAuthSource(value: unknown): value is RunnerModelAuthSource {
  return typeof value === 'string' && (RUNNER_MODEL_AUTH_SOURCES as readonly string[]).includes(value);
}

/**
 * Which Codex login a runner's Codex agents use, detected by the same rules as
 * the Claude label (docs/specs/runner-model-login-detect-say-report.md R-10..R-13). A label
 * only, sent on every heartbeat as `codexAuthSource`.
 */
export const RUNNER_CODEX_AUTH_SOURCES = ['machine_login', 'api_key', 'none'] as const;
export type RunnerCodexAuthSource = (typeof RUNNER_CODEX_AUTH_SOURCES)[number];

export function isRunnerCodexAuthSource(value: unknown): value is RunnerCodexAuthSource {
  return typeof value === 'string' && (RUNNER_CODEX_AUTH_SOURCES as readonly string[]).includes(value);
}

/**
 * The model route a claim recorded for a task's run (`workers.model_route`):
 * which credential the run was set up to spend, never the credential. Words
 * mirror the claim's own route decision (api/workers/claim/claude-model-route.ts).
 */
export const RECORDED_MODEL_ROUTES = ['oauth_seat', 'agent_endpoint', 'anthropic_api_key', 'runner_provider', 'cloud_egress'] as const;
export type RecordedModelRoute = (typeof RECORDED_MODEL_ROUTES)[number];

export function isRecordedModelRoute(value: unknown): value is RecordedModelRoute {
  return typeof value === 'string' && (RECORDED_MODEL_ROUTES as readonly string[]).includes(value);
}

/** The model-auth fields a runner adds to its heartbeat body. Both optional: older runners omit them. */
export interface RunnerModelAuthHeartbeatFields {
  modelAuthSource?: RunnerModelAuthSource;
  codexAuthSource?: RunnerCodexAuthSource;
}

// ============================================================================
// API INPUT TYPES
// ============================================================================

export interface CreateWorkspaceInput {
  name: string;
  repo?: string;
  localPath?: string;
}

export interface CreateTaskInput {
  workspaceId: string;
  externalId?: string;
  externalUrl?: string;
  title: string;
  /** Optional short 2–4 word display label (≤48 chars, e.g. "rates service").
   * Omit it and the server derives one from the title. */
  label?: string;
  description?: string;
  context?: Record<string, unknown>;
  priority?: number;
  mode?: TaskModeValue;
  // Optional creator tracking (typically set by API)
  createdByWorkerId?: string;
  parentTaskId?: string;
  creationSource?: CreationSourceValue;
  // Project scoping
  project?: string;
  // Task category
  category?: TaskCategoryValue;
  // Output requirement — what deliverables are enforced on completion
  outputRequirement?: OutputRequirementValue;
  // JSON Schema for structured output — passed to SDK outputFormat
  outputSchema?: Record<string, unknown>;
  // Mission linking
  missionId?: string;
  // Workflow DAG: task IDs that must complete before this task is claimable
  dependsOn?: string[];
  // Declared files/globs this task expects to create or modify
  pathManifest?: string[];
  // Agent backend that executes this task
  backend?: AgentBackend;
  // Spec-to-build opt-in: forces mode: 'planning' + context.requiresPlanApproval: true
  // (non-overridable) and requires a non-empty pathManifest naming the spec document
  // this task authors. Default false — every other caller is unaffected.
  emitsPlan?: boolean;
}

/** Task model tier vocabulary (mirrors @buildd/core model-tier-defaults TIERS). */
export type TaskModelTier = 'premium-plus' | 'premium' | 'standard' | 'budget';

/**
 * Body of PATCH /api/tasks/[id] (MCP `update_task`). Every field is optional;
 * `null` clears an override.
 */
export interface UpdateTaskInput {
  title?: string;
  description?: string;
  priority?: number;
  project?: string | null;
  status?: 'pending' | 'completed' | 'failed' | 'cancelled';
  backend?: AgentBackend | null;
  /**
   * Tier pin for the NEXT claim or retry (never the running session). Setting
   * a tier without `model` also drops an existing model pin.
   */
  tier?: TaskModelTier | null;
  /**
   * Exact model pin (Anthropic id) for the NEXT claim or retry; stored as
   * `context.model` with `context.modelPinned: true`. Outranks `tier`.
   */
  model?: string | null;
  maxLoops?: number;
}

export interface CreateMissionInput {
  title: string;
  description?: string;
  workspaceId?: string;
  cronExpression?: string;
  priority?: number;
  parentMissionId?: string;
}

export interface CreateWorkerInput {
  workspaceId: string;
  taskId?: string;
  name?: string;
  branch?: string;
}

export interface StartWorkerInput {
  prompt: string;
  attachments?: string[];
}

export interface SendMessageInput {
  content: string;
  attachments?: string[];
}

export interface CreateAccountInput {
  type: AccountTypeValue;
  name: string;
  githubId?: string;
  maxConcurrentWorkers?: number;

  // Auth type selection
  authType?: AuthTypeValue;

  // For API auth
  maxCostPerDay?: number;

  // For OAuth auth
  /** @deprecated Use the secrets API (purpose='oauth_token') instead. */
  oauthToken?: string;
  seatId?: string;
  maxConcurrentSessions?: number;
}

export interface ClaimTasksInput {
  workspaceId?: string;
  taskId?: string;
  capabilities?: string[];
  maxTasks?: number;
  runner: string;
  environment?: WorkerEnvironment;
  /**
   * An interactive session's own git state at claim: the branch it is on and
   * how many commits that branch has ahead of the task's base. When it already
   * carries work, the claim response recommends the assigned branch
   * (`branchHint`); the session's branch is never changed.
   */
  sessionBranch?: string;
  sessionCommitsAhead?: number;
  // Skill slugs this runner can execute. Omitted/empty = may claim any
  // role-routed task EXCEPT the opt-in EXPLICIT_ROLE_SLUGS, which always need
  // an explicit match.
  availableSkills?: string[];
  // Explicit opt-in for a multi-workspace OAuth token to claim the next pending
  // task across ALL its accessible workspaces in one call (server ranks/picks).
  // Distinguishes a deliberate cross-workspace runner poll from an accidental
  // ambiguous claim (the 2026-05-25 misroute class), which stays rejected.
  claimAcrossAccessible?: boolean;
  /**
   * A person chose this named task for this runner (`c` in top, a task aimed
   * at it). With a taskId, the account-wide worker count does not refuse it:
   * the runner claims only into a free slot of its own.
   */
  requestedByPerson?: boolean;
  /**
   * Which Claude login this runner's agents run on, when it is the machine's
   * own `claude login`: a one-way hash of the CLI profile's account id (32 hex
   * characters, never a credential). A limit another runner on the same login
   * hit holds this runner too (apps/web/src/lib/runner-seat-wall.ts).
   */
  claudeLoginId?: string;
  /**
   * Protocol features this runner build implements, so the server does not send
   * a payload field an older runner would silently ignore.
   */
  runnerFeatures?: string[];
  /**
   * Admin-only, only with `taskId`, and only for a task in the admin's own
   * team's workspace: claim that one task past the gates a person may override,
   * the MCP equivalent of the dashboard's "Start with override". Skips
   * dependencies, a held mission, a dead subject, a future startAt, mission
   * concurrency and path overlap. Never skips a
   * live worker, a person's hold on the task, the mission budget,
   * role/runner routing, provider walls or account limits. Ignored otherwise. Audited on the task and the gate ledger.
   */
  forceOverride?: boolean;
  /**
   * Where this runner executes (see ./executor). `cloud`: the claim response
   * carries no credential material at all (CLAIM_CREDENTIAL_FIELDS). Omitted
   * means a host runner. Any other value is rejected with 400.
   */
  executor?: 'host' | 'cloud';
  /**
   * True when this runner has a per-machine model provider (LLM_PROVIDER other
   * than `anthropic`), which beats the team's agent model endpoint. A boolean
   * only, never the provider's values.
   */
  llmProviderOverride?: boolean;
  /**
   * True when this runner's machine already has `OPENAI_BASE_URL` set, which
   * beats the team's agent model endpoint for a Codex task the same way
   * `llmProviderOverride` beats it for Claude. A boolean only, never the URL.
   */
  codexBaseUrlOverride?: boolean;
}

/** The agent model endpoint as a claim delivers it (packages/core/agent-endpoint.ts). */
export interface ClaimModelEndpoint {
  kind: 'gateway' | 'openrouter' | 'anthropic-compatible' | 'cloudflare';
  /** Anthropic-compatible root; the agent's ANTHROPIC_BASE_URL. */
  baseUrl: string;
  authToken: string;
  /** `authorization` ⇒ ANTHROPIC_AUTH_TOKEN (Bearer); `x-api-key` ⇒ ANTHROPIC_API_KEY. */
  authHeader: 'authorization' | 'x-api-key';
  /** Native model id → proxy alias (gateway / anthropic-compatible only). */
  models: Record<string, string>;
  /**
   * The OpenAI-compatible root (e.g. `…/v1`), present only for `gateway` and
   * `openrouter`. A Codex task's `OPENAI_BASE_URL` + `authToken` as
   * `OPENAI_API_KEY`. Absent (including for `anthropic-compatible`, which has
   * no OpenAI-format route) means a Codex task given this endpoint must fail
   * clearly rather than guess a wire format.
   */
  openAiBaseUrl?: string;
  /**
   * Claude's deferred MCP/tool loading (ToolSearch / `tool_reference`) is
   * supported through this endpoint: the runner sets ENABLE_TOOL_SEARCH=true
   * in a Claude run's env. The effective value for this endpoint
   * (@buildd/core/agent-endpoint `effectiveToolSearch`), not the kind's
   * default. Absent/false: not set. Never applied to a Codex run.
   */
  toolSearch?: boolean;
  /** `cloudflare` only: the provider the AI Gateway forwards to (`openrouter` ⇒ OpenRouter model names). */
  upstream?: 'anthropic' | 'openrouter';
  /**
   * Extra headers every model call sends: an authenticated AI Gateway's
   * `cf-aig-authorization` (a Run-only token). The runner sets them as
   * ANTHROPIC_CUSTOM_HEADERS. Sent only to a runner that declares
   * `agent_endpoint_headers`. Secret.
   */
  headers?: Record<string, string>;
}

export type ClaimDiagnosticReason =
  | 'no_slots'
  | 'no_workspaces'
  | 'no_pending_tasks'
  | 'capability_mismatch'
  | 'race_lost'
  | 'all_candidates_deferred'
  | 'deps_blocked'
  | 'repo_busy'
  | 'budget_exhausted'
  | 'budget_exhausted_partial'
  | 'context_paused'
  | 'path_overlap_blocked'
  /** An interactive session's explicit claim of this task came too soon after its last one. */
  | 'rate_limited'
  /** A broad claim from a runner a person put on hold (`buildd hold`); a named task still claims. */
  | 'runner_held';

/**
 * Which gate excluded an explicitly requested task (claim with `taskId`). The
 * SQL-level codes come from the probe in
 * apps/web/src/app/api/workers/claim/explicit-task-exclusion.ts; the
 * dispatch-loop codes are the `deferrals` keys, set when the named task itself
 * was the one deferred. There is deliberately no "unknown": every exclusion
 * names its filter (friction cad81659).
 */
export type ClaimTaskExclusionCode =
  | 'not_found'
  | 'not_pending'
  | 'already_claimed'
  | 'deferred'
  | 'active_worker'
  | 'task_held'
  | 'task_reserved'
  | 'mission_held'
  | 'mission_local'
  | 'deps_blocked'
  | 'subject_dead'
  | 'runner_preference'
  | 'role_mismatch'
  | 'runner_cooldown'
  /** The workspace's work runs on the other executor (gitConfig.executor: cloud vs host). */
  | 'workspace_executor'
  /** The workspace paused new starts until a set time (runner claims only). */
  | 'workspace_paused'
  | 'path_overlap'
  /** Codex task and this caller can run neither Codex nor its credential. */
  | 'capability_mismatch'
  /** Pinned to a project the workspace does not have; the task was failed. */
  | 'workspace_mismatch'
  /** The account filled its concurrent-worker limit before this task's insert. */
  | 'account_cap'
  /** Every filter passes on re-check: the task changed between query and probe. Retry. */
  | 'state_changed'
  /** An interactive session claimed this task too recently; retry after the window. */
  | 'rate_limited'
  | keyof NonNullable<ClaimDiagnostics['deferrals']>;

/** A wall that held a claim: what it is, on which provider, and when it lifts (ISO, or null when unknown). */
export interface ClaimBudgetWall {
  /** account_seat: the account's own OAuth session or budget; provider_pause: a rate limit or budget wall a run recorded for the team; runner_seat: this runner's own machine login hit its limit (other runners are not held); tenant_budget: the tenant's own budget. */
  kind: 'account_seat' | 'provider_pause' | 'runner_seat' | 'tenant_budget';
  backend: AgentBackend;
  resetsAt: string | null;
}

/** Why the account refused a claim outright (HTTP 429), named for the caller. */
export type ClaimAccountLimitCode = 'max_concurrent_workers' | 'daily_cost_limit' | 'max_concurrent_sessions';

export interface ClaimTaskExclusion {
  code: ClaimTaskExclusionCode;
  /** One human sentence, including the override when there is one. */
  detail: string;
  /**
   * When this exclusion lifts on its own (ISO), when the gate knows it: a
   * deferred task's startAt, a workspace pause's end. The same time `detail`
   * names in prose, so a caller (`buildd top`) can show it in local time
   * without parsing the sentence. Absent when there is no known end.
   */
  until?: string;  /**
   * The task this one waits for, on an overlap (`soft_overlap`, or a
   * `path_overlap` behind another task's active claim): the same task `detail`
   * names in prose, so `buildd top` can say "when #3 ends (same files)" or name
   * it by title (spec c7410e76 R-26). Absent for any other code.
   */
  holderTaskId?: string;
}

/** A task a claim turned away: the dispatch-loop code that held it and when the hold lifts, when known. */
export interface ClaimDeferredTask {
  taskId: string;
  code: string;
  until?: string;
}

/**
 * The deferral counters a claim response fills in: every declared key except
 * the retired undeclared-scope one, which nothing counts any more.
 */
export type ClaimDeferralCounters = Required<Omit<NonNullable<ClaimDiagnostics['deferrals']>, 'advisory_manifest'>>;

export interface ClaimDiagnostics {
  reason: ClaimDiagnosticReason;
  /**
   * The specific gate that excluded an explicit `taskId` claim. Set either when
   * the claim query filtered the task out entirely (reason `no_pending_tasks`),
   * or when the task reached the dispatch loop but was itself the one deferred
   * by the path-overlap backstop (reason `all_candidates_deferred`/`race_lost`)
   * — the two mechanisms that can silently exclude a named task without a claim
   * attempt ever being made.
   */
  taskExclusion?: ClaimTaskExclusion;
  pendingTasks?: number;
  matchedTasks?: number;
  activeWorkers?: number;
  maxConcurrent?: number;
  availableSlots?: number;
  /**
   * Set when any candidate in this poll was deferred on layer-1 path overlap
   * (its pathManifest overlaps an open PR): the first such PR. Appears on
   * all_candidates_deferred and race_lost responses.
   */
  blockedByPr?: { prNumber: number | null; prUrl: string | null };
  /**
   * The budget and rate-limit walls this claim was held by, set on a
   * budget_exhausted refusal: which wall, on which provider, and when it lifts.
   * `summary` is the same thing as one or two sentences for a person.
   * A wall is listed only where a task was actually deferred on it.
   *
   * Only these hard walls produce budget_exhausted. Plan allowances (hosted
   * runner hours) never do: they hold a claim under their own deferral reason.
   */
  budgetBlock?: { walls: ClaimBudgetWall[]; summary: string };
  /**
   * Populated when reason=all_candidates_deferred: per-reason breakdown of why
   * every candidate in the window was skipped without a claim attempt.
   */
  deferrals?: {
    connector_mismatch?: number;
    subject_dead?: number;
    path_overlap?: number;
    /** Retired: undeclared scope no longer holds a task. Always 0; kept for older readers. */
    advisory_manifest?: number;
    /**
     * Declared scope overlaps an in-flight task's only softly (directory
     * prefix, or a pre-v2 inferred edge): held unless HOLD/START said START.
     */
    soft_overlap?: number;
    mission_budget?: number;
    mission_concurrent?: number;
    provider_unavailable?: number;
    budget_paused?: number;
    routing_paused?: number;
    /** Task already had a live worker when the atomic insert ran (dup guard). */
    duplicate_worker?: number;
    /**
     * Retry attempt cancelled instead of claimed: another fix attempt in its
     * retry family is already open (one open retry per subject).
     */
    sibling_retry_open?: number;
    /** Fix attempt held: it ended on a question to a person, unanswered. */
    awaiting_owner_answer?: number;
    /**
     * Workflow-kernel review fix skipped at claim: its target was resolved
     * while it queued (approved, merged, head moved, round superseded), or the
     * live revalidation could not run and the claim was rolled back.
     */
    fix_not_needed?: number;
    /**
     * Workflow-kernel fix claim rolled back to pending because the kernel could not answer: the
     * control plane did not respond in time, or the claim request's control-plane budget was spent.
     * Retried on the next poll.
     */
    kernel_unavailable?: number;
    /**
     * Workflow-kernel fix claim rolled back to pending because the control plane refused it (auth, the
     * claiming account's reach, a malformed input): not an outage, so a retry gets the same answer.
     */
    kernel_refused?: number;
    /**
     * Claim planner in `apply` mode ordered this task behind a picked, in-flight
     * or open-PR node it would collide with. Replaces the per-poll
     * path_overlap / advisory_manifest deferral for that task.
     */
    ordered_behind?: number;
    /** Codex task deferred: the workspace's one Codex slot is already taken. */
    codex_single_flight?: number;
    /** Resolved model needs a newer Claude Code CLI than this runner reports. */
    runner_capability?: number;
    /**
     * Its role (or workspace envMapping) declares env vars no delivery channel
     * can satisfy — no role_env_secret under the mapped label, no mcp_credential
     * of that name, not runner-provided. Held rather than claimed to run
     * degraded or fail at provisioning. See claim/role-env-injection.ts.
     */
    role_env_unsatisfied?: number;
    /**
     * Its cross-workspace needs are not covered by the token this claim would
     * mint: a declared filing target no delegation grants tasks:create on, or
     * a grant naming a workspace the claiming account does not reach. Held
     * before any agent turn; not forceable. See claim/delegation-gate.ts.
     */
    delegation_unmet?: number;
    access_unmet?: number;
    /**
     * Commercial entitlement, managed-runner claims only (accounts.managedRunner):
     * the team is at its plan's parallel managed-run limit. Not an error; the
     * task stays pending and starts when a managed run ends.
     * See packages/shared/src/entitlements.ts.
     */
    managed_concurrency?: number;
    /** Same, for the plan's monthly managed runner-hours allowance. */
    managed_runner_hours?: number;
    /**
     * A cloud claim held because the team's monthly hosted runner allowance
     * (counted hours) is used. Only when an allowance is set.
     */
    hosted_runner_hours?: number;
    /**
     * The team's credential policy needs the requester's own key for this task
     * (`personal_only`) and this claim cannot deliver one: no requester, no key
     * stored (for a cloud claim: no personal route for egress), or a runner
     * without the personal-credential feature.
     */
    no_personal_credential?: number;
    /**
     * The Coding provider policy (team / workspace / requester) does not allow
     * this task's backend or the payment source its run would use. Held, not
     * failed, and never redirected to another provider. The gate event's detail
     * is the structured `provider_not_allowed` / `payment_source_not_allowed` /
     * `no_model_credential` error. See packages/core/coding-policy.ts.
     */
    provider_not_allowed?: number;
    /**
     * The task's tier or model is above the effective model-tier ceiling for
     * its team / workspace / requester (docs/specs/model-tier-ceilings.md).
     * Held, not failed: it runs when the ceiling is raised or the task is
     * re-tiered. The gate event's detail is the structured policy_denied error.
     */
    tier_policy?: number;
    /**
     * The task's isolation requirement (`protected`, or `trusted_local`
     * without the operator's reduced-mode opt-in) is not met by this runner's
     * current isolation probe for its backend and mode. Held for an eligible
     * runner, never run with less confinement. See
     * packages/shared/src/isolation-policy.ts.
     */
    isolation_unenforced?: number;
  };
  /** Which tasks the claim turned away (window it read), each with its deferral code. Absent from an older server. */
  deferredTasks?: ClaimDeferredTask[];
}

/**
 * Claim payload shape for assertion-mode connectors (spec §E.3).
 * The runner performs the mint + exchange flow before opening the MCP connection.
 */
export interface AssertionConnectorEntry {
  name: string;
  transport?: 'http';
  url: string;
  assertionMode: true;
  mintApiUrl: string;
  audience: string;
  tokenEndpoint: string;
}

/** A connector that failed availability checks but is not hard-required for the task.
 *  Delivered when the workspace has connector_advisory_mode=true and the task has no
 *  requiredConnectors overlap with the failing connector. The runner injects a
 *  system-prompt notice so the agent knows which tools are unavailable. */
export interface DegradedConnector {
  id: string;
  name: string;
  failureMode: 'never_mounted' | 'blocked_by_policy' | 'expired_or_revoked' | 'transient';
  detail?: string;
}

/**
 * GET /api/workers/[id]/prompt-bundles — the claim response's role and skill
 * payload, resolved again for a session resumed by a runner that no longer
 * holds it (restart, park → reattach). Each field is absent when the task has
 * nothing of that kind.
 */
export interface WorkerPromptBundlesResponse {
  skillBundles?: SkillBundle[];
  roleConfig?: RoleConfig;
  roleInstructions?: RoleInstructions;
}

/**
 * How a claimed worker's model credential was chosen, when the team has set a
 * credential policy (`teams.credential_policy`). No secret material. Absent
 * when the team has no policy: the claim is exactly what it was before.
 */
export interface ClaimCredentialDecision {
  surface: 'agent-claude' | 'agent-codex';
  policy: 'team' | 'personal_first' | 'personal_only';
  /**
   * `personal`: the requester's own key is the only model credential attached.
   * `team`: the team's credentials, chosen as before.
   * `none`: no model credential (an interactive session under personal_only).
   */
  scope: 'personal' | 'team' | 'none';
  /** Provider of the personal key, when `scope` is `personal`. */
  provider?: string;
  /** May the runner's own machine credentials (machine login, llmProvider) take precedence? */
  runnerLocalAllowed: boolean;
}

export interface ClaimTasksResponse {
  workers: Array<{
    id: string;
    taskId: string;
    branch: string;
    /** Interactive claims only: the session's branch already has commits of its own; start from `branch`. */
    branchHint?: string;
    task: Task;
    skillBundles?: SkillBundle[];
    childResults?: Array<{ id: string; title: string; status: string; result: TaskResult | null }>;
    /**
     * Set when the team runs a `question_gate` experiment and the runner sent
     * the `question_gate` feature. The runner then routes AskUserQuestion
     * through POST /api/workers/[id]/question-check before parking.
     */
    questionGate?: QuestionGateMarker;
    /**
     * claude.ai artifact access for this session, resolved from the role's
     * `metadata.claudeAiArtifacts` and the task's `context.claudeAiArtifacts`.
     * Absent means off. See claude-ai-artifacts.ts.
     */
    claudeAiArtifacts?: ClaudeAiArtifactAccess;
    /** Decrypted server-managed API key (inline) */
    serverApiKey?: string;
    /**
     * The team's agent model endpoint, when it won the §2 ranking for this task
     * (docs/design/agent-model-endpoint.md). When set, serverApiKey and
     * codexCredential are absent for this worker: it is the only model
     * credential the agent sees.
     */
    modelEndpoint?: ClaimModelEndpoint;
    /**
     * True when an endpoint won but the runner reported `llmProviderOverride`:
     * the machine routes to its own provider, so the key is not sent. Carries
     * no credential; it only lets the runner log that the team setting was
     * bypassed.
     */
    modelEndpointIgnored?: boolean;
    /**
     * Cloud claims only: the team's agent model endpoint won for this task but
     * does not pass deferred tool loading (ToolSearch / `tool_reference`)
     * through. The container's Claude Code believes it talks to Anthropic (the
     * dispatcher's egress rewrites the traffic), so the runner sets
     * ENABLE_TOOL_SEARCH=false. A per-run marker, not a credential; absent
     * means "leave Claude Code's default".
     */
    toolSearchDisabled?: boolean;
    /** How the model credential was chosen; set only for a team with a credential policy. */
    credentialDecision?: ClaimCredentialDecision;
    /**
     * Which GitHub credentials the agent gets (@buildd/core/agent-github-credentials).
     * `scoped`: the runner strips inherited GitHub tokens and host git/gh
     * credentials and fetches a task-scoped token from
     * POST /api/runner/agent-github-token. `runner`: the workspace opted out.
     * Absent: unchanged behaviour. A marker, not a credential; sent only to a
     * runner that declares the `scoped_github_token` feature, never on a cloud claim.
     */
    githubCredentials?: { mode: 'scoped' | 'runner' };
    /** Decrypted MCP credential secrets mapped by label (env var name) → value */
    mcpSecrets?: Record<string, string>;
    /** Active MCP connector configs resolved at claim time (URL + optional auth headers, or assertion-mode exchange metadata) */
    mcpConnectors?: Array<
      | { name: string; transport?: 'http' | 'stdio'; url?: string; command?: string; args?: string[]; headers?: Record<string, string>; env?: Record<string, string> }
      | AssertionConnectorEntry
    >;
    /**
     * A decrypted Codex API key (only present for backend=codex tasks). A
     * stored ChatGPT/OAuth login is never sent: the runner uses its own.
     */
    codexCredential?: {
      credentialType: 'api_key';
      apiKey?: string;
      expiresAt: Date | null;
    };
    /** Role configuration for the claimed task's assigned role — packaged roles only */
    roleConfig?: RoleConfig;
    /** Role persona for the claimed task's assigned role — present whenever a role row resolves */
    roleInstructions?: RoleInstructions;
    /**
     * Decrypted secrets resolved against the role's (or workspace's) declared
     * ENV_NAME → secret label mapping (purpose='role_env_secret'), keyed by the
     * ENV_NAME the value should be injected under. Merged into the role env by
     * the runner's `resolveWorkerRoleEnv`, alongside whatever the local
     * env-mapping.json/process-env resolution already provides.
     */
    roleEnvSecrets?: Record<string, string>;
    /** ENV_NAME keys declared in that mapping with no matching secrets row — surfaced as a degraded-role-env milestone. */
    roleEnvMissing?: string[];
    /** Connectors that failed availability checks but are not hard-required (advisory mode only).
     *  Present when workspace.connectorAdvisoryMode=true and the task claimed despite connector failures. */
    degradedConnectors?: DegradedConnector[];
  }>;
  diagnostics?: ClaimDiagnostics;
  /** ISO timestamp when the account's OAuth budget resets (present when budget is exhausted but tenant tasks were still served) */
  budgetResetsAt?: string | null;
  /**
   * The caller's team falls back when its subscription login hits a usage
   * wall (packages/core/wall-fallback.ts): a runner whose own login is held
   * for that provider keeps claiming it, and the claim delivers the team's
   * fallback credential for the walled run. Absent: hold the login as before.
   */
  wallFallback?: { claude?: boolean };
}

/** Settings › Models: the team's subscription-wall fallback (GET/PUT /api/teams/[id]/wall-fallback). */
export interface WallFallbackOption {
  id: 'anthropic' | 'openrouter' | 'litellm' | 'endpoint';
  /** "the team's Anthropic API key" */
  label: string;
  available: boolean;
  /** Last four characters of the key it would use; never more. */
  last4: string | null;
}

export interface WallFallbackSettingsResponse {
  setting: { fallback: 'wait' | WallFallbackOption['id']; maxCostPerDayUsd: number | null };
  options: WallFallbackOption[];
  /** What fallback runs cost since UTC midnight. */
  spentTodayUsd: number;
  canManage: boolean;
}

/** @deprecated Use Memory service types instead. Kept for backward compat. */
export interface CreateObservationInput {
  type: 'discovery' | 'decision' | 'gotcha' | 'pattern' | 'architecture' | 'summary';
  title: string;
  content: string;
  files?: string[];
  concepts?: string[];
  workerId?: string;
  taskId?: string;
  project?: string;
}

export interface CreateScheduleInput {
  name: string;
  cronExpression: string;
  timezone?: string;
  taskTemplate: TaskScheduleTemplate;
  enabled?: boolean;
  maxConcurrentFromSchedule?: number;
  pauseAfterFailures?: number;
}

export interface CreateWorkspaceSkillInput {
  slug?: string;
  name: string;
  description?: string;
  content: string;
  source?: string;
  metadata?: SkillMetadata;
  enabled?: boolean;
  // Role config
  model?: SkillModel;
  allowedTools?: string[];
  canDelegateTo?: string[];
  background?: boolean;
  maxTurns?: number;
  color?: string;
  /** @deprecated Superseded by `connectorRefs`. Kept for back-compat during rollout. */
  mcpServers?: string[];
  /** @deprecated Superseded by `connectorRefs`. Kept for back-compat during rollout. */
  requiredEnvVars?: Record<string, string>;
  /** IDs of connectors (connectors table) this role mounts. */
  connectorRefs?: string[];
}


export interface UpdateScheduleInput {
  name?: string;
  cronExpression?: string;
  timezone?: string;
  taskTemplate?: TaskScheduleTemplate;
  enabled?: boolean;
  maxConcurrentFromSchedule?: number;
  pauseAfterFailures?: number;
}

// ============================================================================
// SSE EVENTS
// ============================================================================

export type SSEEventType =
  | 'worker:status'
  | 'worker:progress'
  | 'worker:message'
  | 'worker:artifact'
  | 'worker:cost'
  | 'worker:error'
  | 'worker:waiting'
  | 'worker:completed'
  | 'worker:tool_failure'
  | 'worker:task_started'
  | 'worker:task_notification'
  | 'worker:task_progress'
  | 'worker:notification'
  | 'worker:session_start'
  | 'worker:session_end'
  | 'worker:permission_request'
  | 'worker:config_change'
  | 'worker:rate_limit'
  | 'worker:model_capabilities'
  | 'task:updated'
  | 'task:children_completed'
  | 'task:unblocked';

export interface SSEEvent<T = unknown> {
  type: SSEEventType;
  workspaceId?: string;
  workerId?: string;
  taskId?: string;
  data: T;
  timestamp: Date;
}

// ============================================================================
// LOOP PRIMITIVE (condition-driven task loops)
// See docs/design/loop-until-verified.md
// ============================================================================

export type LoopExitCondition =
  | { type: 'command'; command?: string }
  | { type: 'pr_checks_green' }
  | { type: 'pr_merged' }
  | {
      type: 'structured_predicate';
      predicate?: {
        /** JSON Pointer into TaskResult.structuredOutput */
        path: string;
        operator: 'eq' | 'neq' | 'exists' | 'gt' | 'gte' | 'lt' | 'lte';
        value?: string | number | boolean | null;
      };
    };

export interface LoopConfig {
  exitCondition: LoopExitCondition;
  /** 1–50, defaults to 5 */
  maxLoops?: number;
  /** 0–10080 (7 days in minutes), defaults to 0 */
  backoffMinutes?: number;
  /** Max minutes to wait for a pr_merged condition before the reaper may fail the task. Default 240 (4h). */
  waitExpiryMinutes?: number;
}

export type LoopState =
  | 'running'
  | 'condition_unmet'
  | 'exhausted'
  | 'satisfied';

export interface LoopHistoryEntry {
  iteration: number;
  workerId: string;
  evaluatedAt: string;
  conditionType: LoopExitCondition['type'];
  satisfied: boolean;
  summary: string;
  evidence?: Record<string, unknown>;
}

/**
 * Declaration snapshot + provenance for a task's pathManifest, stored as JSONB
 * in tasks.path_declaration. `pathManifest` is the current *effective* scope
 * and shrinks when a stale claim is narrowed; this keeps what was declared so
 * conformance checks and audits can compare the two. First write wins:
 * `declared` is set at creation, or on the first runtime mutation for a task
 * created before this column existed. See
 * knowledge-base: buildd/design/conflict-aware-orchestration.md §1.
 */
export interface PathDeclaration {
  declared: string[] | null;
  source: 'creation' | 'runtime';
  snapshotAt: string;
  /**
   * dependsOn edges added at creation because manifests overlapped, as opposed
   * to caller-supplied edges. Only these may ever be removed on narrowing.
   */
  inferredDependsOn?: string[];
  /**
   * `v2`: `inferredDependsOn` holds only HARD inferred edges (same file,
   * migration, serialized surface). Prefix-only overlap is never a dependsOn
   * edge; it is recorded in `softOverlaps` and decided at claim time. Absent on
   * rows written before the rule; migration 0267 converted the pending ones.
   */
  overlapPolicy?: 'v2';
  /**
   * Soft overlap evidence: in-flight tasks whose declared scope overlapped this
   * one's by directory prefix or on the same ordinary file (`same_file`; a
   * generated, hotspot or migration file stays a hard edge), or, `legacy_inferred`, an inferred edge
   * minted before the hard/soft rule, reclassified against current manifests
   * at claim). Never a dependsOn edge: the claim route defers on it only while
   * the other task is in flight, and the HOLD/START decision may start it.
   */
  softOverlaps?: Array<{ taskId: string; paths: string[]; kind: 'prefix' | 'same_file' | 'legacy_inferred' }>;
  /** Most recent narrowings, oldest first, capped. */
  narrowings?: PathNarrowing[];
  /**
   * Where `declared` came from when it was not the task's own filer: a plan
   * step (approvePlan), or the doc-fix override, which outranks the step.
   */
  origin?: { kind: 'plan_step' | 'doc_fix'; planningTaskId: string; stepRef?: string };
  /**
   * The last reconciliation of this task's scope against its PR's actual diff
   * (lib/pr-scope-reconcile.ts). `status` other than `complete` means the read
   * could not be trusted and nothing was narrowed; `reason` says why.
   */
  prScope?: PrScopeRecord;
  /**
   * Set when the file-prediction decision supplied this task's scope (the
   * platform owner switched it to acting): `declared` stays what the filer
   * gave, `pathManifest` is the prediction.
   */
  predicted?: { source: 'orchestration_manifest'; decisionId: string; candidatePolicyVersion: string; fingerprints: string[]; threshold: number; at: string };
  /**
   * The last enforce-mode checkpoint collision (lib/path-collision-deferral.ts):
   * a path this task had already changed was held by another live task, so the
   * runner checkpointed and deferred. `path` was appended to the effective
   * manifest so the claim route holds the task until the holder releases.
   */
  collision?: PathCollisionRecord;
  /**
   * The last authoritative working-set reconciliation this task's runner ran
   * (lib/working-set-sync.ts): the proof a ship checkpoint rests on. Bounded —
   * the set itself lives in `path_claims`, never here.
   */
  workingSet?: WorkingSetRecord;
  /**
   * Written when the task's worker ended with its PR still open: the leases it
   * held were promoted into the effective manifest so the open-PR overlap
   * surface (claim route layer 1) covers the PR's actual changed files, not
   * what the author declared. Merge or close releases it with the PR.
   */
  prHandoff?: PrHandoffRecord;
}

// ── Authoritative working set (path-claim-ownership.md) ─────────────────────
//
// The runner tracks the task-owned file set from git (branch-owned diff from
// the PR base plus uncommitted changes) and sends only what changed since the
// server's last ACK. `path_claims` rows are the authoritative current set;
// `workers.observedTouches` is a bounded diagnostic sample and is never what
// coordination is decided on.

/** Chunk bound for one delta: no PATCH carries more paths than this per side. */
export const WORKING_SET_CHUNK = 500;

export type WorkingSetCheckpoint = 'pre_push' | 'completion';

/** Runner → server, on `PATCH /api/workers/[id]`. */
export interface WorkingSetDelta {
  /** Runner-local generation of the set this delta was computed from; monotonic per worker session. */
  generation: number;
  /** Paths now in the task-owned set the server has not acknowledged for this session. */
  add: string[];
  /** Paths the server acknowledged earlier that have left the set (reverted / no longer differ from base). */
  remove: string[];
  /** After this delta is applied, every path in the current set has been offered. */
  complete: boolean;
  /** Set when this delta is the full reconciliation before a ship. */
  checkpoint?: WorkingSetCheckpoint;
  /** Ask for the server's current held paths for this task (a restart seeds its local state from them). */
  includeHeld?: boolean;
}

/** Server → runner, on the same PATCH response as `workingSetAck`. */
export interface WorkingSetAck {
  generation: number;
  /** Paths newly leased by this delta. */
  acquired: string[];
  /** Paths of `add` another live task holds, with the holder. Not leased. */
  blocked: PathCollisionNotice[];
  /** Paths of `remove` whose lease this delta gave back. */
  released: string[];
  /** Active leases this task holds after the delta. */
  heldCount: number;
  /** Only with `includeHeld`; capped at WORKING_SET_HELD_CAP. */
  heldPaths?: string[];
  /** Whether the server could apply the delta at all (a closed task leases nothing). */
  applied: boolean;
  /** `complete`: nothing blocked and the runner said the set was fully offered. `blocked`: a holder stands in the way. `partial`: more chunks to come. */
  coverage: 'complete' | 'blocked' | 'partial';
}

/**
 * Server → runner, on the PATCH response: run `git merge-tree` between this
 * worker's HEAD and a live sibling's pushed branch (sibling-conflict-probe).
 */
export interface SiblingProbeRequest {
  probeId: string;
  /** The sibling's branch on `origin`. */
  otherBranch: string;
  /** Files both workers touched; a conflict outside them still counts. */
  sharedFiles: string[];
  /** Workspace `gitConfig.mergiraf`: try mergiraf on each conflicted file before calling it real. */
  mergiraf: boolean;
}

/** One conflicted file, with its conflict regions (line ranges in the merged result). */
export interface SiblingProbeConflict {
  path: string;
  hunks: Array<{ startLine: number; endLine: number }>;
}

/** Runner → server, on the next PATCH: what the merge-tree found. */
export interface SiblingProbeResult {
  probeId: string;
  outcome: 'clean' | 'conflict' | 'mergiraf_resolved' | 'error';
  conflicts?: SiblingProbeConflict[];
  /** Files mergiraf merged cleanly (counted out of `conflicts`). */
  resolvedByMergiraf?: string[];
  error?: string;
  headSha?: string | null;
  otherSha?: string | null;
}

/** Cap on `heldPaths` in an ACK; above it the runner re-offers from its own sweep instead. */
export const WORKING_SET_HELD_CAP = 5000;

/** Bounded proof kept on `tasks.path_declaration.workingSet`. */
export interface WorkingSetRecord {
  generation: number;
  coverage: WorkingSetAck['coverage'];
  heldCount: number;
  blockedCount: number;
  /** First few blocked paths with their holders, for explain/UI. */
  blockedSample: Array<{ path: string; blockingTaskId: string }>;
  checkpoint: WorkingSetCheckpoint | null;
  workerId: string | null;
  at: string;
}

/**
 * Runner → server: the outcome of a ship checkpoint the runner could not
 * prove, reported on the next sync that reaches the server. The server records
 * it on the gate ledger as `coverage_unknown_at_ship`.
 */
export interface ShipCheckpointReport {
  source: WorkingSetCheckpoint;
  result: 'unknown';
  /** Why coverage could not be established. */
  cause: 'timeout' | 'error' | 'sweep_incomplete' | 'server_rejected';
  /** Whether the ship was refused (enforce mode) or let through advisory. */
  refused: boolean;
  attempts: number;
  at: number;
}

export interface PrHandoffRecord {
  at: string;
  workerId: string | null;
  prNumber: number | null;
  /** How many lease paths were promoted into the effective manifest. */
  promoted: number;
  /** The manifest was the repo-wide sentinel or absent and is now concrete. */
  replacedSentinel: boolean;
}

/** Enforce-mode path claims: why a task was deferred at a checkpoint. */
export interface PathCollisionRecord {
  path: string;
  blockingTaskId: string;
  blockingTaskTitle?: string | null;
  blockingPath?: string | null;
  source: 'hook_flush' | 'sync' | 'pre_push' | 'completion';
  checkpoint?: { committed: boolean; sha?: string; pushed: boolean; reason?: string };
  recordedAt: string;
}

/** Workspace opt-in for path-claim enforcement (gitConfig.pathClaimEnforcement). Absent = advisory. */
export type PathClaimEnforcementMode = 'advisory' | 'enforce';

/**
 * A path a worker's sync reported as changed that another live task holds —
 * returned on the worker PATCH response as `pathCollisions`.
 */
export interface PathCollisionNotice {
  path: string;
  blockingTaskId: string;
  blockingTaskTitle: string | null;
  blockingPath: string;
}

export interface PrScopeRecord {
  prNumber: number;
  /**
   * `live_writer`: the PR owner's worker was live, so its own declaration was
   * left whole (a remote snapshot cannot see its dirty worktree).
   */
  status: 'complete' | 'incomplete' | 'closed' | 'revision_conflict' | 'live_writer';
  reason: string | null;
  headSha: string | null;
  baseSha: string | null;
  /** Distinct paths in the diff, rename sources included. Null unless complete. */
  fileCount: number | null;
  /** Paths this reconciliation gave back. */
  dropped: string[];
  /** Paths an earlier reconciliation dropped that this read found in the diff, put back. */
  restored?: string[];
  readAt: string;
}

export interface PathNarrowing {
  at: string;
  dropped: string[];
  surface: string;
  reason: string | null;
}

// Subject anchor — normalized external identity for what a task acts on.
// Stored as JSONB in tasks.subject_anchor; relational columns are write-through
// projections for indexed lookup. See docs/design/task-subject-anchors.md §1.
export interface TaskSubjectAnchor {
  version: 1;
  kind: 'pull_request' | 'error' | 'mission' | 'branch';
  prNumber?: number;
  headSha?: string;
  branch?: string;
  errorSignature?: string;
  failingCheckNames?: string[];
  subjectMissionId?: string;
  source: 'context' | 'url' | 'text' | 'system' | 'backfill';
  confidence: 'exact' | 'derived';
  /**
   * Coordination-step classification (wait/aggregate/merge/verify), set only on
   * kind='mission' anchors created for planner-generated coordination tasks.
   * Lets successive heartbeat cycles dedupe repeated wait/monitor/aggregate/merge
   * steps by INTENT instead of by title wording — see approve-plan.ts.
   */
  coordinationIntent?: 'wait' | 'aggregate' | 'merge' | 'verify';
  /**
   * Sorted, deduped PR numbers referenced by a coordination step's own title/
   * description — the "subject PR set" half of its dedupe key. Empty when the
   * step names no specific PR (the common case for generic wait/aggregate steps).
   */
  subjectPrNumbers?: number[];
}

export type SubjectIntakeOutcome =
  | { action: 'attached'; taskId: string; reportId: string }
  | { action: 'superseded'; taskId: string; successorTaskId: string }
  | {
      action: 'filed_anyway';
      taskId: string;
      relatedTaskId: string;
      reason: string;
    }
  | { action: 'created'; taskId: string };

// ============================================================================
// CONSTANTS
// ============================================================================

export const DANGEROUS_PATTERNS = [
  // Excludes a subdirectory of /tmp or /var/tmp (optionally quoted) — the
  // `$(mktemp -d)` scratch-directory cleanup pattern is a safe, isolated
  // backup/test/restore idiom, not a destructive command. The bare root
  // (`rm -rf /tmp`) and everything else under [/~] is still blocked.
  /rm\s+-rf\s+["']?(?!\/tmp\/|\/var\/tmp\/)[\/~]/,
  // The exemption above only checks the literal prefix, not where the path
  // actually resolves — `/tmp/../etc` starts with `/tmp/` but escapes it.
  // Re-block any /tmp or /var/tmp path containing a `..` segment.
  /rm\s+-rf\s+["']?\/(?:tmp|var\/tmp)\/[^\s"']*\.\.[^\s"']*/,
  /sudo\s+/,
  />\s*\/dev\/(?!null)/,
  /mkfs\./,
  /dd\s+if=/,
  /:(){.*};:/,
  /chmod\s+777/,
  /curl.*\|\s*sh/,
] as const;

export const SENSITIVE_PATHS = [
  /^\/etc\//,
  /^\/usr\//,
  /^\/var\//,
  /^\/root\//,
  /\.env$/,
  /\.ssh\//,
  /id_rsa/,
] as const;

// Paths that must not be readable by the agent (runner credential files at known locations).
// Enforced in PreToolUse hook for the Read tool — capability scoping: the env
// simply should not contain these files in readable form from agent context.
export const SENSITIVE_READ_PATHS = [
  /[/\\]\.buildd[/\\]config(\.json)?$/,      // runner API key (~/.buildd/config.json)
  /[/\\]\.claude[/\\]\.credentials\.json$/,  // Claude OAuth token file
] as const;

// Bash command patterns that read runner-level credential files.
// Used by the permission hook alongside DANGEROUS_PATTERNS to block bash
// commands that would exfiltrate runner secrets even if the Read tool is blocked.
export const DANGEROUS_CREDENTIAL_READ_PATTERNS = [
  // Matches cat/head/tail/less/more reading the runner config file
  /\b(?:cat|head|tail|less|more|bat)\b[^|]*[/\\]\.buildd[/\\]config/,
  // Matches reading Claude credential files
  /\b(?:cat|head|tail|less|more|bat)\b[^|]*\.credentials\.json/,
  // Direct printenv/env output that names the runner coordination key
  /\bprintenv\s+BUILDD_API_KEY\b/,
  /\benv\b.*\bBUILD_API_KEY\b/,
] as const;

// Bash commands an agent must not run with whatever GitHub login its host holds.
// On a runner whose agents still inherit the operator's `gh` login, GitHub
// records these as the owner, and nothing tells an agent apart from the person.
// Dispatching the Release workflow cuts or amends a candidate (voiding its
// checks and approvals): buildd amends a candidate itself when its fix merges,
// and an owner-requested release goes through the `trigger_release` action,
// which buildd records. A guard against an honest mistake, not a sandbox: the
// credential fix is task-scoped GitHub tokens (docs/runner-github-credentials.md).
export const OWNER_ONLY_GITHUB_COMMAND_PATTERNS = [
  /\bgh\s+workflow\s+run\b(?:\s+-\S+(?:\s+[^-\s]\S*)?)*\s+["']?release(?:\.ya?ml)?["']?(?=\s|$)/i,
  /\/actions\/workflows\/release\.ya?ml\/dispatches\b/i,
] as const;

// Runner capability keys — advertised in WorkerEnvironment.envKeys, matched
// against Task.requiredCapabilities during claim.
// Use these constants everywhere so typos can't cause silent mismatches.
export const CAPABILITY_BROWSER = 'browser';

// Role slug for the mission visual auditor (see docs/design/visual-qa-auditor.md).
// Its tasks need a runner that can actually launch a browser, so a runner
// advertises this slug in `availableSkills` only when env-scan reports
// CAPABILITY_BROWSER.
export const VISUAL_AUDITOR_ROLE_SLUG = 'visual-auditor';

// Role slugs that are opt-in: a task routed to one of these is claimable ONLY
// by a runner that lists the slug in `availableSkills`. Every other roleSlug
// keeps the legacy rule (an empty `availableSkills` list claims anything).
export const EXPLICIT_ROLE_SLUGS: readonly string[] = [VISUAL_AUDITOR_ROLE_SLUG];

// Role slugs a person never picks for a task they write. buildd files these
// tasks itself: a visual review is a mission command (POST
// /api/missions/[id]/surface-audit), and a hand-written visual-auditor task
// would miss its dependencies, routes and evidence contract.
export const SYSTEM_ROLE_SLUGS: readonly string[] = [VISUAL_AUDITOR_ROLE_SLUG];

export function isSystemRoleSlug(slug: string | null | undefined): boolean {
  return !!slug && SYSTEM_ROLE_SLUGS.includes(slug);
}

/** The roles a generic task picker offers a person: everything but the system roles. */
export function humanPickableRoles<T extends { slug: string }>(roles: readonly T[]): T[] {
  return roles.filter(r => !isSystemRoleSlug(r.slug));
}

// ============================================================================
// VISUAL REVIEW (docs/design/visual-qa-human-review.md)
// ============================================================================
//
// One model every surface reads: cells (route × viewport × variant) with their
// round history, the audit phase, a triage queue and a summary. Built by
// `buildVisualReviewModel` (apps/web/src/lib/visual-review-model.ts), served by
// GET /api/missions/[id]/visual-review. Human decisions live in the
// `visual_shot_reviews` table, never in `artifacts.metadata.qa`.

export type VisualQaVerdict = 'ok' | 'issue' | 'unsure';
export type VisualQaViewport = 'mobile' | 'desktop';

/** The two buttons a human sees, whatever the agent said. */
export type VisualReviewDecision = 'looks_right' | 'needs_fix';
export const VISUAL_REVIEW_DECISIONS: readonly VisualReviewDecision[] = ['looks_right', 'needs_fix'];

/** How the human decision relates to the agent's verdict. Derived by the server, never sent. */
export type VisualReviewRelation = 'agree' | 'dispute' | 'waive';

/**
 * The relation a decision implies (the table in the design doc, part 1):
 * ok + looks right = agree, ok + needs fix = dispute, issue + looks right =
 * dispute (it waives the fix), issue + needs fix = agree, unsure + looks right
 * = waive, unsure + needs fix = dispute (a fix is filed, as for ok).
 */
export function visualReviewRelation(agentVerdict: VisualQaVerdict, decision: VisualReviewDecision): VisualReviewRelation {
  if (agentVerdict === 'unsure') return decision === 'looks_right' ? 'waive' : 'dispute';
  const agentSaysFine = agentVerdict === 'ok';
  return agentSaysFine === (decision === 'looks_right') ? 'agree' : 'dispute';
}

/** The audit as a whole, one value. Phase copy is written in one place (visual-review-model.ts). */
export const VISUAL_REVIEW_PHASES = [
  'off',
  'waiting_deps',
  /** The latest audit never ran: build work it depends on failed (spec 072de598 I-14). `waitingOn` names it. */
  'waiting_on_failed_work',
  'queued',
  'no_browser_runner',
  'capturing',
  'boot_failed',
  'stalled',
  'failed',
  'needs_you',
  'fixing',
  'reviewed',
] as const;
export type VisualReviewPhase = (typeof VISUAL_REVIEW_PHASES)[number];

/** `artifacts.metadata.qa`, validated (`parseQaMeta`). Written only by visual-auditor workers. */
export interface VisualQaMeta {
  /** `''` when the auditor sent none. */
  runKey: string;
  /** The route pattern (`/app/tasks/:id`), not a concrete URL. */
  route: string;
  viewport: VisualQaViewport;
  finding: string;
  verdict: VisualQaVerdict;
  theme?: string;
  /** The auditor's own fix link. A human-filed fix is on the review row instead. */
  fixTaskId?: string;
  variant?: string;
  /** A QA_PLAN state key (`force-start-dialog`): the dialog, panel or menu the shot opened. Absent: the page as it loads. */
  state?: string;
  /**
   * The branch the shot was captured from, and why that branch
   * (`CaptureRefSource` in @buildd/core/visual-qa-capture-ref). Absent on
   * shots that predate the capture ref; those are never judged wrong-ref.
   */
  ref?: string;
  refSource?: string;
}

/**
 * A shot captured from a ref other than the mission's capture ref, with a
 * correct-ref shot at the same route, viewport and state. Hidden from the deck;
 * the artifact is kept for audit (docs/design/visual-qa-auditor.md, "Page source").
 */
export interface VisualReviewSupersededShot {
  shotId: string;
  route: string;
  viewport: VisualQaViewport;
  /** The ref the shot recorded, normalized. */
  ref: string;
  expectedRef: string;
  /** The correct-ref shot that replaces it. */
  supersededBy: string;
}

/**
 * A wrong-ref shot with no correct-ref sibling: a capture the auditor still
 * owes, never a question for a person.
 */
export interface VisualReviewCaptureGap {
  shotId: string;
  route: string;
  viewport: VisualQaViewport;
  ref: string;
  expectedRef: string;
  auditTaskId: string | null;
  round: number;
}

/**
 * A cell hidden because another cell covers the same screen: a later round's
 * shot of the same route, viewport and known state (`qa.state`), or a
 * duplicate ("shot 2") of a cell whose fix check took that shot. A cell with
 * no known state is never resolved this way (spec 072de598 I-15, AC-15).
 * Hidden from `cells`/`queue`/the summary counts; kept here for audit.
 */
export interface VisualReviewResolvedElsewhere {
  key: string;
  route: string;
  viewport: VisualQaViewport;
  variant: string | null;
  /** The cell key whose current shot, captured after the merge, resolves this one. */
  resolvedBy: string;
}

/**
 * A failed audit whose obligation a later audit met: every route the failed
 * one was sent to check has a passing phone and desktop shot from an audit
 * that completed after it started, and nothing in the review is unresolved.
 * The failed task stays failed (its attempt is history); it just no longer
 * reads as the mission's failure.
 */
export interface VisualReviewReplacedAudit {
  auditTaskId: string;
  /** The completed audits whose shots cover it. */
  replacedBy: string[];
}

/** One audit screenshot, as every surface renders it. */
export interface VisualReviewShot {
  /** The artifact id. */
  id: string;
  workerId?: string | null;
  /** The visual-auditor task whose worker wrote the shot, when known. */
  auditTaskId: string | null;
  /** The audit round of that task (`surfaceAuditRound`); 1 when unknown. */
  round: number;
  createdAt: string;
  /** Always `/api/artifacts/:id/download` for real rows, never a signed URL. */
  src: string;
  title?: string | null;
  qa: VisualQaMeta;
  /** The distinguishing variant in the caption (`withVariants`). */
  variant?: string | null;
}

/** A human decision on one shot: a `visual_shot_reviews` row. */
export interface HumanShotReview {
  id: string;
  artifactId: string;
  auditTaskId: string | null;
  round: number;
  cellKey: string;
  route: string;
  viewport: VisualQaViewport;
  /** The agent's verdict when the human decided. */
  agentVerdict: VisualQaVerdict;
  decision: VisualReviewDecision;
  relation: VisualReviewRelation;
  note: string | null;
  /** The `[surface fix]` task this decision filed. */
  fixTaskId: string | null;
  /** The auditor's fix this decision cancelled, so undo can reopen it. */
  cancelledFixTaskId: string | null;
  reviewerUserId: string | null;
  reviewerLabel: string | null;
  createdAt: string;
  /** Null while active. At most one active review per artifact. */
  supersededAt: string | null;
}

/** A `[surface fix]` task as a cell shows it. */
export interface VisualReviewFixTask {
  id: string;
  title: string;
  status: string;
  prUrl: string | null;
  prNumber: number | null;
  mergedAt: string | null;
  /**
   * Where a merged PR landed. `null` unless `mergedAt` is set: `'trunk'` for an
   * ordinary merge, `'mission_branch'` when the mission uses an integration
   * branch and this PR based on it — merged there, but not yet shipped to trunk.
   */
  mergedInto: 'trunk' | 'mission_branch' | null;
  /** Who filed it: the auditor (`qa.fixTaskId`) or a human decision (the review row). */
  origin: 'auditor' | 'human';
}

/** One round's look at a cell. */
export interface VisualReviewCellEntry {
  round: number;
  shot: VisualReviewShot;
  agentVerdict: VisualQaVerdict;
  finding: string;
  fixTask: VisualReviewFixTask | null;
  /** The active human review of this shot, if any. */
  review: HumanShotReview | null;
}

/**
 * A thumbnail's human-review marker: hollow, solid, strike. `fix_merged`: the
 * cell's fix merged and no screenshot was taken since, so there is nothing to
 * decide (never hollow).
 */
export type VisualReviewMarker = 'awaiting' | 'confirmed' | 'disputed' | 'waived' | 'fix_merged';

/**
 * Where a cell stands once a fix for it merged. The question is no longer
 * "is this a bug?" but "did the fix work?".
 * - `awaiting_capture`: no screenshot since the merge, and one is queued or
 *   owed (`VisualReviewModel.recapture`). No buttons, not in the queue.
 * - `check`: the current screenshot was taken after the merge. Before/after,
 *   with Fixed (looks right) and Still broken (needs fix, files a new fix).
 * - `decide`: no screenshot since the merge and none will be taken
 *   automatically (spec 072de598 I-15): a person decides Fixed or Still
 *   broken from the before shot and the merged fix. In the queue.
 */
export type VisualReviewFixCheckState = 'awaiting_capture' | 'check' | 'decide';

/** One screen a merged fix waits on a new screenshot of. */
export interface VisualReviewRecaptureScreen {
  /** The cell key. */
  key: string;
  route: string;
  viewport: VisualQaViewport;
  /** The QA_PLAN state to open (`qa.state`), null for the page as it loads. */
  state: string | null;
  variant: string | null;
  fixTaskId: string;
  fixPrNumber: number | null;
}

/**
 * Screens whose fix merged with no screenshot since (spec 072de598 I-15).
 * - `queued`: an audit that has not finished will take them.
 * - `capture`: the last audit finished without them; the scheduler files one
 *   recapture audit naming exactly these screens.
 * - `decide`: no automatic capture is left (the round cap, or a recapture
 *   audit already missed them): a person decides, and the cells read `decide`.
 */
export interface VisualReviewRecapture {
  next: 'queued' | 'capture' | 'decide';
  screens: VisualReviewRecaptureScreen[];
}

/**
 * Where a cell stands for the review deck (`standingOf`). `to_review`: waits
 * on a human decision, so it is in `VisualReviewModel.queue`. `fine`: the
 * agent or a person found it right. `fixing`: a fix is open, merged and not
 * yet re-shot, or a person asked for one.
 */
export type VisualReviewStanding = 'to_review' | 'fine' | 'fixing';

export interface VisualReviewFixCheck {
  state: VisualReviewFixCheckState;
  /** The merged fix. */
  fix: VisualReviewFixTask;
  /** The screenshot the fix was filed against: the "before". */
  beforeShotId: string;
  beforeRound: number;
}

/** One route × viewport × variant, across rounds. */
export interface VisualReviewCell {
  /** `route|viewport|variant` (`visualReviewCellKey`). */
  key: string;
  route: string;
  viewport: VisualQaViewport;
  variant: string | null;
  /** The newest round that shot this cell. A cell a later round did not re-shoot stays current. */
  current: VisualReviewCellEntry;
  /** One entry per round that shot the cell, oldest round first. */
  history: VisualReviewCellEntry[];
  /** The active human decision if there is one (looks right = ok, needs fix = issue), else the agent's verdict. */
  effectiveVerdict: VisualQaVerdict;
  marker: VisualReviewMarker;
  /** An unsure cell nobody has decided: the only kind that puts the audit in `needs_you`. */
  needsHuman: boolean;
  /**
   * Set once a fix for this cell merged and the current screenshot has no
   * unmerged fix of its own (`fixCheckOf`). Absent or null: the usual
   * Looks right / Needs fix apply.
   */
  fixCheck?: VisualReviewFixCheck | null;
  /** Server-derived (`standingOf`). Absent only on a model built before the field existed. */
  standing?: VisualReviewStanding;
  /**
   * Earlier shots of this same screen (route, viewport and known state) that a
   * later capture replaced. Viewable, never a current screen: not counted, not
   * in the queue. Absent when there are none.
   */
  earlier?: VisualReviewCellEntry[];
}

export interface VisualReviewSummary {
  /** Current cells. Equals `summarizeVisualRun(...).shots` for a single-run mission. */
  shots: number;
  /** Agent verdicts over current cells. */
  ok: number;
  issues: number;
  unsure: number;
  /** `effectiveVerdict` over current cells: the human decision where there is one. For display copy; parity reads the agent counts above. */
  effectiveOk: number;
  effectiveIssues: number;
  /** Current cells with an active human review, and without one. */
  reviewed: number;
  unreviewed: number;
  /** Current unsure cells without an active review (`needsHuman`). */
  awaitingHuman: number;
  /** Cells awaiting a human decision: the length of `VisualReviewModel.queue`. */
  toReview?: number;
  /** Cells whose fix merged with a new screenshot nobody has checked yet (`fixCheck.state` `check`, no review). */
  fixChecks?: number;
  /** Cells whose fix merged with no screenshot since (`fixCheck.state` `awaiting_capture`): a capture is queued or owed. */
  awaitingCapture?: number;
  confirmed: number;
  disputed: number;
  waived: number;
  /** Required route × viewport cells, when code named routes. */
  required?: number;
  covered?: number;
  bootFailed?: boolean;
  rounds: number;
  /** `[surface fix]` tasks of the mission still open. */
  openFixes: number;
  /** Wrong-ref shots with no correct-ref sibling (`VisualReviewModel.captureGaps`). */
  captureGaps?: number;
}

export interface VisualReviewAuditTask {
  id: string;
  title: string;
  status: string;
  round: number;
  createdAt: string | null;
  /** When it reached completed, failed or cancelled (the task's `updatedAt` then); null while live. */
  endedAt?: string | null;
  /** `result.errorType`, e.g. `infra_stalled`. */
  errorType: string | null;
  /** Why it ended as it did, when known: the task's result summary, else its newest worker's error. */
  why?: string | null;
}

/**
 * Why the audit needs a human. `question`: the auditor's worker waits on a
 * question that is not the boot failure. `unsure`: unsure cells nobody
 * decided. `round_cap`: the round-cap note is open. `fix_check`: a merged
 * fix no screenshot will be taken of automatically (spec 072de598 I-15).
 */
export type VisualReviewNeedsYouReason = 'question' | 'unsure' | 'round_cap' | 'fix_check';

export interface VisualReviewNeedsYou {
  reason: VisualReviewNeedsYouReason;
  /** For `question`: the worker's prompt, answered like the boot-failure question. */
  prompt?: string;
  taskId?: string;
  workerId?: string;
}

export interface VisualReviewModel {
  missionId: string;
  phase: VisualReviewPhase;
  /** For `capturing`: shots of the running round so far, of `expected` (null when code named no route). */
  progress: { captured: number; expected: number | null } | null;
  /** The latest visual-auditor task (highest round, newest). */
  audit: VisualReviewAuditTask | null;
  /** Every visual-auditor task of the mission, cancelled and failed ones too: round, then oldest first. */
  audits?: VisualReviewAuditTask[];
  /** For `boot_failed`: the parked worker and its question. */
  bootFailure: { taskId: string; workerId: string; prompt: string } | null;
  /** The round-cap question note is open. */
  roundCapOpen: boolean;
  /** For `needs_you`: why, and for a question the parked worker and its prompt. Null in every other phase. */
  needsYou: VisualReviewNeedsYou | null;
  cells: VisualReviewCell[];
  /**
   * Keys of the cells awaiting a human decision (`standing` `to_review`), in
   * review order: unsure, fix checks, then issue. Decided, fine and settled
   * cells are never in it.
   */
  queue: string[];
  summary: VisualReviewSummary;
  fixTasks: VisualReviewFixTask[];
  /** Wrong-ref shots hidden because a correct-ref sibling exists. Never in `cells` or `queue`. */
  superseded?: VisualReviewSupersededShot[];
  /** Wrong-ref shots the auditor still has to recapture. Never in `cells` or `queue`. */
  captureGaps?: VisualReviewCaptureGap[];
  /** Cells resolved by a later round's capture of the same place under a different variant. Never in `cells` or `queue`. */
  resolvedElsewhere?: VisualReviewResolvedElsewhere[];
  /** Screens whose fix merged with no screenshot since, and who takes the next step. Null when there are none. */
  recapture?: VisualReviewRecapture | null;
  /** Failed audits a later completed audit replaced. Still in `audits`, never the phase. */
  replacedAudits?: VisualReviewReplacedAudit[];
  /** For `waiting_on_failed_work`: the failed build task the audit waits on; its recovery is there. */
  waitingOn?: { taskId: string; title: string | null } | null;
  /** The branch moved after these shots, so the counts describe an earlier commit. Set by the page from the check's own state, never by the loader. */
  onEarlierCommit?: boolean;
  generatedAt: string;
}

// ── Decisions contract (POST /api/missions/[id]/visual-review/decisions) ────

export const VISUAL_REVIEW_MAX_ARTIFACTS = 50;
/** Longest `note` the decisions route accepts. */
export const VISUAL_REVIEW_NOTE_MAX = 2000;

export interface VisualReviewDecisionRequest {
  /** 1..VISUAL_REVIEW_MAX_ARTIFACTS shots of this mission (both viewports of a route: one fix). */
  artifactIds: string[];
  decision: VisualReviewDecision;
  note?: string;
  /** The agent verdict the client saw per artifact: the stale guard. */
  expected: Record<string, VisualQaVerdict>;
}

export interface VisualReviewDecisionResponse {
  reviews: HumanShotReview[];
  /** The fix filed (needs fix on ok or unsure). */
  fixTaskId: string | null;
  /** The auditor fix cancelled (looks right on issue, fix still pending and unclaimed). */
  cancelledFixTaskId: string | null;
  /** The fix that got a `guidance` note instead, because it had started. */
  guidanceTaskId: string | null;
  /**
   * Every fix of the request, for a request that spans routes (one fix per
   * route; both viewports of a route share one). The singular fields above
   * are the first of each, or null.
   */
  fixTaskIds: string[];
  cancelledFixTaskIds: string[];
  /** Fixes annotated with a `guidance` note (started, so not cancelled; or a needs-fix note on the auditor's fix). */
  guidanceTaskIds: string[];
  /** Why each fix in `guidanceTaskIds` got a note instead of a cancel, for an honest toast. */
  annotated: VisualReviewAnnotation[];
  /** What the decision did, for the confirmation (`decisionOutcome`). Absent from an older server. */
  outcome?: VisualReviewOutcome;
  model: VisualReviewModel;
}

/**
 * What a decision did, as the server applied it
 * (docs/design/visual-qa-human-review.md, "The deck queue"):
 * - `fix_filed`: a new fix was filed; a re-check round opens or extends.
 * - `fix_added`: the route's open human fix was reused.
 * - `fix_kept` / `fix_kept_no_recheck`: agreed with an issue whose fix is
 *   open; the second when the last automatic round already ran.
 * - `fix_noted`: a note went to the open fix.
 * - `fix_done`: the fix had completed; recorded only.
 * - `fix_cancelled`: a pending, unclaimed fix was cancelled.
 * - `fix_started`: the fix had started, so it got a note instead.
 * - `fix_still_linked`: another screen still links the fix, so it stays open.
 * - `not_a_bug`, `marked_fixed`, `marked_fine`: recorded only.
 */
export type VisualReviewOutcome =
  | 'fix_filed'
  | 'fix_added'
  | 'fix_kept'
  | 'fix_kept_no_recheck'
  | 'fix_noted'
  | 'fix_done'
  | 'fix_cancelled'
  | 'fix_started'
  | 'fix_still_linked'
  | 'not_a_bug'
  | 'marked_fixed'
  | 'marked_fine';

/**
 * `started`: a looks-right could not cancel the fix because it had started.
 * `still_linked`: another viewport or screen still links the fix, so it stays open.
 * `note`: a needs-fix note sent to the open fix.
 */
export interface VisualReviewAnnotation {
  fixTaskId: string;
  reason: 'started' | 'still_linked' | 'note';
}

/** DELETE /api/missions/[id]/visual-review/decisions/[reviewId] (undo). */
export interface VisualReviewUndoResponse {
  superseded: string;
  /** Every review of the same decision (one tap on both viewports writes two rows; undo takes both back). */
  supersededIds: string[];
  /** The reviews this decision had replaced, active again: undo returns the cells to their state before the tap. */
  restoredIds: string[];
  /** The first of each list below, or null. */
  reopenedFixTaskId: string | null;
  cancelledFixTaskId: string | null;
  /** Every fix the undo reopened or cancelled (a request can span routes, one fix per route). */
  reopenedFixTaskIds: string[];
  cancelledFixTaskIds: string[];
  model: VisualReviewModel;
}

/**
 * Errors: 409 `stale` (a newer-round shot exists or the agent verdict
 * changed), 409 `fix_started` (undo after the fix was claimed), 409
 * `round_ceiling` (at MAX_TOTAL_SURFACE_AUDIT_ROUNDS), 422 `not_in_mission`.
 */
export type VisualReviewDecisionError =
  /** Every stale cell of the request (both viewports can go stale at once), plus the fresh model to re-render from. */
  | { error: 'stale'; stale: true; cells: VisualReviewCell[]; model: VisualReviewModel }
  | { error: 'fix_started'; fixTaskId: string }
  | { error: 'round_ceiling'; message: string }
  | { error: 'not_in_mission'; artifactIds: string[] };

/** Realtime: fired on the mission channel after a decision or an undo. */
export const VISUAL_REVIEW_EVENT = 'mission:visual_review';

// ============================================================================
// GOAL CRITERIA & INITIATIVE KPIs
// ============================================================================

export type GoalCriterionType =
  | 'all_prs_merged'
  | 'command'
  | 'no_open_tasks'
  | 'artifact_exists'
  | 'metric'
  | 'description'
  | 'living_spec';

/**
 * Refuse a `goalCriteria` write that drops or changes a stored `living_spec`
 * criterion (the mission's outcome spec, Living Specs Slice 12). Removing or
 * changing it goes through `outcomeSpec` only, where removal and waivers are a
 * person's acts with a reason. An unchanged entry in a full-list save passes,
 * in any position. `incoming` null clears every criterion, so it counts as a drop.
 */
export function outcomeSpecWriteRefusal(stored: unknown, incoming: unknown): string | null {
  const kept = (Array.isArray(stored) ? stored : []).filter(
    (c): c is GoalCriterion => !!c && typeof c === 'object' && (c as { type?: unknown }).type === 'living_spec',
  );
  if (kept.length === 0) return null;
  const next = new Set((Array.isArray(incoming) ? incoming : []).map(c => JSON.stringify(c)));
  const lost = kept.filter(c => !next.has(JSON.stringify(c)));
  if (lost.length === 0) return null;
  return (
    'goalCriteria would drop or change the mission\'s outcome spec. Keep that entry unchanged here; ' +
    'change it with outcomeSpec { specId, revision?, criteria?, narrowedReason?, waive?, unwaive? }, ' +
    'or remove it with outcomeSpec { remove: true, reason } (a person, 10+ characters)'
  );
}

/**
 * Goal-criterion types a person or agent writes by hand. Living Specs D-44
 * retires them: product intent is a criterion in the mission's outcome spec, a
 * command is that criterion's check line, merged and no-open-tasks are what
 * delivery already means, and an unchecked metric is dropped. Only
 * `living_spec` (written by selecting a spec) is not in this list.
 */
export const HAND_WRITTEN_CRITERION_TYPES = [
  'command',
  'all_prs_merged',
  'no_open_tasks',
  'artifact_exists',
  'metric',
  'description',
] as const;

/** True when `criteria` holds at least one hand-written (retired) criterion. */
export function hasHandWrittenCriteria(criteria: unknown): boolean {
  return (Array.isArray(criteria) ? criteria : []).some(
    c => !!c && typeof c === 'object'
      && (HAND_WRITTEN_CRITERION_TYPES as readonly string[]).includes((c as { type?: unknown }).type as string),
  );
}

/**
 * Refuse a `goalCriteria` write that starts hand-written criteria on a mission
 * that holds none (Living Specs D-44). A mission that already carries them is
 * grandfathered as a whole: it keeps, edits or removes them under
 * `validateGoalCriteria` until it completes. Nothing is migrated.
 *
 * Shape faults are left to `validateGoalCriteria`; this only answers "may this
 * mission have hand-written criteria at all". Shared by POST and PATCH
 * /api/missions.
 */
export function handWrittenCriteriaRefusal(stored: unknown, incoming: unknown): string | null {
  if (!Array.isArray(incoming) || hasHandWrittenCriteria(stored)) return null;
  const i = incoming.findIndex(c => hasHandWrittenCriteria([c]));
  if (i < 0) return null;
  const type = (incoming[i] as { type: string }).type;
  return (
    `goalCriteria[${i}]: hand-written ${type} criteria are retired. Select the spec this mission ` +
    `delivers instead (outcomeSpec: { specId, revision?, criteria?, narrowedReason? }): put product ` +
    `intent in that spec as a criterion, and a command as the criterion's check line. Merged PRs ` +
    `and no open tasks are what delivery already means. A mission with no product intent selects no spec.`
  );
}

/**
 * A criterion's verdict.
 *
 * Only `pass` may gate a mission to `completed`. Everything else — including
 * `PENDING` and `NOT_EVALUATED` — means "we do not have a verdict", which is
 * never the same thing as "satisfied".
 *
 * - `pass` / `fail`      — a verdict was produced from evidence.
 * - `UNVERIFIED`         — checked, but the evidence was ambiguous or absent.
 * - `PENDING`            — a verification run is in flight (e.g. a `command`
 *                          criterion whose verification task is dispatched).
 * - `NOT_EVALUATED`      — never checked: no evaluator was reachable.
 */
export type CriterionVerdict = 'pass' | 'fail' | 'UNVERIFIED' | 'PENDING' | 'NOT_EVALUATED';

export type GoalCriterion =
  | {
      type: 'all_prs_merged';
      requireBranchDeleted?: boolean;
      label?: string;
    }
  | {
      /**
       * Mechanical criterion: a command that must exit 0. Verified by dispatching
       * a verification task whose runner executes the command and returns
       * tamper-evident evidence — never by asking a model whether it would pass.
       */
      type: 'command';
      command: string;
      label?: string;
    }
  | {
      type: 'no_open_tasks';
      label?: string;
    }
  | {
      type: 'artifact_exists';
      key?: string;
      artifactType?: string;
      label?: string;
    }
  | {
      /**
       * Reserved for the metric-query registry, which does not exist yet: these
       * evaluate to UNVERIFIED forever and so would block completion
       * permanently. Rejected at the write boundary — do not use as a gate.
       */
      type: 'metric';
      query: string;
      operator: 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq';
      threshold: number;
      unit?: string;
      label?: string;
    }
  | {
      /**
       * Free-form natural-language criterion, graded by an inference call
       * (`api`) or a read-only runner task (`runner`) — see {@link CriteriaGrader}.
       * The escape hatch of last resort: its verdict is a model's judgment, so it
       * is the one criterion form that can land NOT_EVALUATED (no key, no runner,
       * an `unsure` answer).
       *
       * Because of that, writing one requires stating why no mechanical form
       * (`command` / `all_prs_merged` / `no_open_tasks` / `artifact_exists`)
       * could express the same thing — see `notMechanizableReason`.
       */
      type: 'description';
      description: string;
      /**
       * Why this criterion could not be expressed mechanically. Required on write
       * (POST/PATCH /api/missions); rows written before this field existed are
       * read back unchanged.
       */
      notMechanizableReason?: string;
      /**
       * Who grades this criterion. Overrides the workspace's
       * `gitConfig.criteriaGrader`; absent falls through to it, then to `auto`.
       * See {@link CriteriaGrader}.
       */
      grader?: CriteriaGrader;
      label?: string;
    }
  | LivingSpecGoalCriterion;

/**
 * The mission's selected outcome spec (Living Specs Slice 12, D-19/D-20): the
 * mission completes only when every in-scope requirement of this pinned
 * revision passes on the mission's integrated target. Written by the server
 * (`selectMissionSpec`): the revision id, number and hash come from the
 * database, never from the caller. Verdicts are mission-level rows in
 * `spec_outcome_verdicts` recorded by the final verification, a check run, the
 * visual audit or a person; a task PR's own verdicts are never read here, so a
 * union of PR passes cannot stand in for the integrated audit.
 */
export interface LivingSpecGoalCriterion {
  type: 'living_spec';
  specId: string;
  specRevisionId: string;
  revision: number;
  contentHash: string;
  /** Pinned to a revision nobody has approved yet: shown as provisional. */
  provisional?: true;
  /** Narrowed scope (R-n / AC-n ids). Absent = every criterion of the revision. */
  criteria?: string[];
  /** Why the scope is narrowed (10+ chars). Required with `criteria`. */
  narrowedReason?: string;
  /** Criteria a person waived, with why. Shown as waived, never as passed. */
  waived?: Array<{ criterionId: string; reason: string; by: string; at: string }>;
  /**
   * `standard`: a workspace standard (Living Specs D-43), snapshotted when the
   * mission's build started (`snapshotMissionStandards`), not selected. Its
   * criteria are checked like an outcome spec's, but it never counts toward
   * `MAX_GOAL_CRITERIA` or the goal criteria's overall verdict: the completion
   * gate reads it separately (shadow unless STANDARDS_GATE=enforce).
   * Absent: the mission's selected outcome spec.
   */
  role?: 'standard';
  label?: string;
}

/** One criterion's standing under a `living_spec` goal criterion, for UI and MCP. */
export interface LivingSpecCriterionStanding {
  /** Deciding signal; older stored standings may omit it (review). */
  source?: 'test' | 'review';
  criterionId: string;
  standing: 'pass' | 'fail' | 'inconclusive' | 'unsupported' | 'missing' | 'stale' | 'waived';
  headSha: string | null;
  verdictId?: string;
  /** Review verdicts a deciding test result outranks (spec 1dc6cc39 R-85); absent reads 0. */
  overriddenReviews?: number;
  /** How a required registered check was evaluated; absent for tests and ordinary reviews. */
  method?: 'deterministic' | 'model' | 'visual' | 'fallback';
  /** The criterion's own words, kept with the evaluation so a page can show them without reading the spec. Absent on older states. */
  text?: string;
  /** Why a check did not reach a pass or fail, in a few words (`verdictReason`). Absent when it did or when unknown. */
  reason?: 'test file not found' | 'test could not run' | 'test failed' | 'test held';
  /** With `reason: 'test held'`: the PR whose acceptance-test edit holds this result until a person accepts it (spec 1dc6cc39 R-80). */
  heldByPr?: number;
}

/**
 * How a `description` (prose) criterion is graded.
 *
 * - `api`    — one inference call against the team's API-key credential (or the
 *              server env fallback). Seconds, billed per token. With no key the
 *              criterion reads NOT_EVALUATED saying so; it never switches to a
 *              runner behind the caller's back.
 * - `runner` — a read-only verification task per criterion, claimed by one of the
 *              team's runners on whatever agent credential it has (an OAuth seat
 *              included). Asynchronous; no per-token call from the web app.
 * - `auto`   — `api` when the inference client resolves a key for the team,
 *              otherwise `runner`. The default.
 *
 * Resolution: criterion `grader` > workspace `gitConfig.criteriaGrader` > `auto`.
 */
export type CriteriaGrader = 'auto' | 'api' | 'runner';

export const CRITERIA_GRADERS: readonly CriteriaGrader[] = ['auto', 'api', 'runner'];

export interface GoalCriteriaEvidenceRef {
  type: 'artifact' | 'task';
  id: string;
  title?: string;
}

/**
 * A mission's stage as `GET /api/missions/stages` sends it, keyed by mission
 * id; the runner puts it on each listed task's mission as `mission.stage`.
 * The current step of the mission page's Build / Verify / Deliver rail in words, and what that step waits on in the rail's own words.
 * Absent when the server could not derive it; clients then show done/total.
 */
export type MissionStageStep = 'building' | 'verifying' | 'delivering' | 'delivered' | 'on_hold' | 'planning';
export interface MissionStage {
  step: MissionStageStep;
  waitingOn: string | null;
  /**
   * One cell per task of the mission, in the mission page's Overview strip
   * order and groups (done, in progress, waiting, then checks), from the same
   * projection (`overviewProgress`, lib/mission-overview.ts). `buildd top`
   * draws it as the selected mission's progress row (spec c7410e76 R-29).
   * Organizer runs and cancelled tasks have no cell. Absent from older servers.
   */
  progress?: MissionProgressCell[];
}

/** The four groups of the mission page's Overview strip, in display order. */
export type MissionProgressGroup = 'done' | 'active' | 'waiting';

export interface MissionProgressCell {
  /** The strip's display state (`StateKey` in components/ui/states.ts): landed, running, failed, ready, blocked... */
  state: string;
  group: MissionProgressGroup;
}

/**
 * Bumped whenever `computeMissionSummary` (apps/web/src/lib/mission-summary.ts)
 * changes what it derives. A stored summary of another version is read as
 * missing: readers derive live, and the reconcile job rewrites it first.
 */
export const MISSION_SUMMARY_VERSION = 3;

/** The mission's current delivery: its mission PR, else the newest deliverable task PR. */
export interface MissionSummaryDelivery {
  source: 'mission_pr' | 'task_pr';
  prNumber: number | null;
  prUrl: string | null;
  state: 'not_opened' | 'open' | 'merged' | 'closed';
}

/**
 * A mission's state as every list surface shows it, stored when its work
 * changes (`mission_summaries`, spec 3ef37387 R-13, R-24) rather than worked
 * out from its tasks and workers on every read. One derivation writes it:
 * `computeMissionSummary`. Time-dependent readings (a schedule gone stale, an
 * auto-merge grace) are as of `computedAt`; the reconcile job refreshes them.
 */
export interface MissionSummary {
  v: number;
  /** The Build / Verify / Deliver rail's step and progress cells (`missionStage`, `taskRowsProgress`). */
  stage: MissionStage;
  /** Build deliverables landed of those counted: the card's `n/N` (`missionCardProgress`). */
  progress: { done: number; total: number; percent: number };
  /** `deriveMissionHealth`: active, on-schedule, stalled, shipped, paused, idle, budget-exhausted, held, escalated. */
  health: string;
  /** `deriveTaskHealthSignal`: NOMINAL, BLOCKED, FAILING, STALLED. */
  healthSignal: string;
  /** The card's state kind (`deriveMissionStateView`) and whether its next step is the owner's. */
  stateKind: string;
  needsYou: boolean;
  /** The list section (`missionCardGroup`): running, attention, review, scheduled, paused, completed. */
  group: string;
  liveWorkers: number;
  hasPendingDeliverableWork: boolean;
  /** Every task of the mission by `tasks.status`, attempts and bookkeeping included. */
  taskCounts: Record<string, number>;
  delivery: MissionSummaryDelivery | null;
  /** The latest task start or task update, else the mission's own update. ISO. */
  lastActivityAt: string | null;
  /** What Home shows of the mission: its delivery row, quiet cause and card facts. */
  home: MissionSummaryHome;
  /** What the missions list shows beside Home's reading: the row's strip, last advance and next run. */
  list: MissionSummaryList;
  /**
   * The visual review state (`getMissionVisualReviewState`), read only while
   * the review can still say something: an open audit or fix, or an open
   * mission with an integration branch. Null otherwise.
   */
  visualReview: Record<string, unknown> | null;
  /**
   * An open mission with an integration branch: why its mission PR may not
   * merge yet because of its work (`missionWorkHolder`), else null.
   */
  missionPrWorkHolder: string | null;
}

/**
 * The missions list's reading of one mission, beside Home's (spec 3ef37387
 * R-13): the row's delivery is `home.delivery`, the same card Home shows.
 */
export interface MissionSummaryList {
  /** One display state per task in strip order (`taskRowsStripProjection`, a `StateKey` each). */
  strip: string[];
  /** The latest task update or task start; null when the mission has neither. ISO. */
  lastAdvancedAt: string | null;
  /** A recurring open mission (a schedule that is not the check-in): its next run, ISO. Null otherwise. */
  nextRunAt: string | null;
}

/**
 * Home's reading of one mission (spec 3ef37387 R-13). The precise shapes live
 * with their derivations in apps/web (`MissionDeliveryRow` in
 * lib/delivery-projection.ts, the list card in lib/mission-list-card.ts).
 */
export interface MissionSummaryHome {
  /** The delivery projection without its per-task rows, plus each task's kind for the strip. */
  delivery: { kind: string; open: boolean; [key: string]: unknown };
  /** Open and not moving (waiting, held, planning): what it waits on. Null otherwise. */
  quietCause: string | null;
  card: {
    /** The list card's kind: active, recurring, held, scheduled, paused, done. */
    kind: string;
    /** Recurring, live or held: Home lists it (a mission done in the last 12h is listed too). */
    listed: boolean;
    done: number;
    total: number;
    /** Merged PRs of a done mission, else null. */
    donePrs: number | null;
    held: { ready: number; roles: string[]; since: string | null; startState: string } | null;
    /** A stranded local mission's call to action; `quietMs` as of `computedAt`. */
    strand: { missionId: string; quietMs: number; taskId: string | null; claimable: number; blockedReason: string | null; order: string } | null;
  };
}

/**
 * One mission as `GET /api/missions/recent` sends it (spec c7410e76 R-24):
 * open missions and those finished in the last 7 days, in the caller's
 * reachable workspaces. All open missions are included; only recent deliveries
 * are capped. `completedAt` is set only on a finished mission.
 */
export interface RecentMission {
  id: string;
  title: string;
  workspaceId: string;
  status: string;
  isHeld: boolean;
  executor: 'runner' | 'local' | string;
  completedAt: string | null;
  stage: MissionStage | null;
}

/**
 * A claim gate that holds a task for now: the runner takes it once the hold
 * lifts (spec c7410e76 R-26). `deferred` is a future startAt.
 */
export type RunnerQueueHold =
  | 'deferred'
  | 'deps_blocked'
  | 'mission_held'
  | 'task_held'
  | 'workspace_paused'
  | 'runner_cooldown'
  /** It is in a serial lane (schema, migrations, a hard surface) that another task holds, or someone came first: see `lane`. */
  | 'serial_lane'
  /** Its mission already runs a task that, like it, declares no files: the claim starts one such task per mission at a time. */
  | 'advisory_manifest';

/** Why waiting work is never this runner's to take (R-26 "Not for this runner"). */
export type RunnerQueueExclusion =
  | 'local_session'
  | 'another_runner'
  | 'role_missing'
  | 'runner_type'
  | 'workspace_executor'
  | 'subject_dead';

/** Why a task carries a start time: failures it is retrying after, a usage-limit reset, a credential probe, or a plain start time. */
export type RunnerQueueHoldCause = 'retry_after_failures' | 'usage_limit_reset' | 'credential_probe' | 'scheduled';

export interface RunnerQueueTask {
  id: string;
  title: string;
  workspaceId: string;
  workspaceName: string;
  missionId: string | null;
  missionTitle: string | null;
  roleSlug: string | null;
  backend: string | null;
  priority: number;
  createdAt: string;
  dependsOn: string[];
  /** The claim gates holding it now, in the claim's own check order; empty = claimable now. */
  holds: RunnerQueueHold[];
  /** When its timed hold lifts (a start time, a workspace pause), else null. */
  holdUntil: string | null;
  /** What set the start time in `holdUntil` when it is `deferred`; absent from an older server. */
  holdCause?: RunnerQueueHoldCause | null;
  /** The task's frozen p50 estimate in minutes; null when the team has estimates off or none was made. */
  estimateMinutes: number | null;
  /**
   * Work it shares only mergeable files with (an open PR, else a live lease):
   * the claim starts it alongside, and the merge settles it. Absent when it
   * overlaps nothing, or overlaps something that holds it.
   */
  alongside?: { prNumber: number | null; holderTaskId: string | null } | null;
  /** With the `advisory_manifest` hold: the task it waits for, running or ahead of it in this queue. */
  holderTaskId?: string | null;
  /** Its mission's cap on tasks at once (spec 0dc7c6de R-7); absent or null = no mission limit. */
  missionCap?: number | null;
  /**
   * With the `serial_lane` hold: which lane, the task holding it (null when the
   * lane is free and `aheadTaskId` came first), and how many go first. The same
   * stored order the claim route serves (spec: Overlap scheduling, I-3).
   */
  lane?: { lane: string; position: number; holderTaskId: string | null; aheadTaskId?: string | null; stuckSince?: string | null } | null;
  /**
   * The one reason it waits, from the claim route's own query and gates
   * (spec: Overlap scheduling, AC-10): the same reason explain, the task page
   * and the web Queue give. `slot` = the claim query would return it now.
   * Absent from an older server, or when the read failed.
   */
  wait?: import('./queue-wait').QueueWait | null;
  /**
   * Whose work it is (spec c7410e76 R-58): the task's owner (who filed it, else
   * its mission's, else its schedule's) against the person behind the runner's
   * key, never the runner or login that runs it. Absent from an older server.
   */
  owner?: RunnerQueueOwner;
  /** With owner 'teammate': their first name, when buildd knows it. */
  ownerName?: string;
}

export type RunnerQueueOwner = 'you' | 'teammate' | 'unattributed';

export interface RunnerQueueTeam {
  teamId: string;
  teamName: string;
  /** The team has task estimates switched on (the est. column shows only then). */
  estimatesOn: boolean;
  /** In the claim route's order: what this runner takes next, first. */
  queue: RunnerQueueTask[];
  /** Waiting work it never takes, with the reason, in the same order. */
  notForRunner: Array<RunnerQueueTask & { reason: RunnerQueueExclusion }>;
}

/** `GET /api/workers/queue`: per team, the order the calling runner's claims take work. */
export interface RunnerQueueResponse {
  teams: RunnerQueueTeam[];
  /** Set when the read was cut at its row limit. */
  truncated: boolean;
}

/** One worker as `GET /api/workers/[id]?view=status` and `GET /api/workers/status` answer it. */
export interface WorkerStatusView {
  status: string;
  error: string | null;
  task: { status: string } | null;
}

/**
 * `GET /api/workers/status?ids=…`: the caller's own workers by id, and the ids
 * no worker row has. An id that exists but is not the caller's is in neither.
 */
export interface WorkerStatusesResponse {
  workers: Record<string, WorkerStatusView>;
  missing: string[];
}

export interface GoalCriteriaState {
  evaluatedAt: string;
  evaluatedBy: 'auto' | 'manual' | 'mcp';
  overall: CriterionVerdict;
  criteria: Array<{
    index: number;
    type: GoalCriterionType;
    label?: string;
    verdict: CriterionVerdict;
    evidence?: string;
    evidenceRefs?: GoalCriteriaEvidenceRef[];
    /**
     * The verification task that owns this criterion's verdict (`command`
     * criteria). Present while the verdict is PENDING and kept afterwards as
     * the provenance of a pass/fail.
     */
    workerTaskId?: string;
    /**
     * When this criterion's own verdict was produced (a runner-graded prose
     * criterion lands asynchronously, after the state-level `evaluatedAt`).
     */
    evaluatedAt?: string;
    /**
     * Set while a runner-graded criterion's verification task has sat unclaimed
     * past the wait bound: no runner has picked it up, so the verdict is not
     * merely slow — it is waiting on capacity someone may need to provide.
     */
    awaitingRunner?: boolean;
    /**
     * Identity of the criterion this verdict was produced for, from
     * `criterionFingerprint()`. Array index alone is NOT identity: deleting one
     * criterion renumbers the rest, and a cached verdict keyed on index would
     * then be read as belonging to a criterion nobody evaluated. Any reuse of a
     * stored verdict MUST match on this.
     */
    fingerprint?: string;
    /**
     * `living_spec` criteria: the integrated target the verdicts were read
     * against and each in-scope criterion's standing there.
     */
    spec?: {
      specId: string;
      revision: number;
      targetSha: string | null;
      standings: LivingSpecCriterionStanding[];
      /** Whether the mission's build work was done when this was evaluated. Absent on older states. */
      buildDone?: boolean;
    };
    /**
     * A workspace standard's entry (`LivingSpecGoalCriterion.role`): left out
     * of `overall`, which is the goal criteria's verdict. The completion gate
     * reads standards on their own.
     */
    standard?: true;
  }>;
}

/**
 * What a PR reviewer said about one prose criterion, from the one moment the
 * evidence is actually in front of a model: the diff review.
 *
 * Deliberately NOT a `CriterionVerdict`. A reviewer judges one PR, not the
 * mission — "this PR supports the criterion" is not "the criterion passes", and
 * collapsing the two would let a single approved PR complete a mission.
 * Folding findings into a verdict is `applyReviewerFindings`'s job.
 */
export type CriterionReviewerFinding = 'supports' | 'contradicts' | 'not_applicable';

export interface CriteriaReviewerFindingEntry {
  /** Criterion index as it stood when the reviewer was prompted. */
  index: number;
  /**
   * Criterion identity from `criterionFingerprint()`. Index is a position and
   * positions get reused when criteria are edited; a finding whose fingerprint
   * no longer matches is discarded rather than transplanted onto a new claim.
   */
  fingerprint?: string;
  finding: CriterionReviewerFinding;
  /** One line, citing what in the diff justifies it. */
  reason: string;
}

/**
 * One reviewer's report on a mission's prose criteria, appended to
 * `missions.criteriaReviewerFindings` when the reviewer task completes.
 *
 * Append-only and newest-first. Merged-ness is deliberately NOT stored: a
 * report is recorded at verdict time, usually before the PR merges, so it is
 * resolved at read time from the PR's worker row instead.
 */
export interface CriteriaReviewerReport {
  prNumber: number;
  headSha?: string;
  /** The reviewer task that produced this report. */
  reviewerTaskId: string;
  /** The task whose PR was reviewed — the join key for merged-ness. */
  originalTaskId?: string;
  /** ISO 8601. The recency key: reports are stored and read newest-first. */
  recordedAt: string;
  /** The reviewer's own verdict, recorded for provenance only. */
  verdict?: 'approve' | 'request-changes' | 'escalate';
  findings: CriteriaReviewerFindingEntry[];
}

/** @deprecated Initiative KPIs were removed; kept only to type the column until it is dropped. */
export interface InitiativeKPI {
  name: string;
  metric: string;
  operator: 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq';
  threshold: number;
  unit?: string;
  blocking?: boolean;
}

/** @deprecated See InitiativeKPI. */
export interface InitiativeKPIState {
  evaluatedAt: string;
  evaluatedBy: 'auto' | 'manual' | 'mcp';
  overall: CriterionVerdict;
  kpis: Array<{
    index: number;
    name: string;
    verdict: CriterionVerdict;
    observedValue?: number;
    evidence?: string;
  }>;
}
export const CAPABILITY_SANDBOX_MOUNT_ALLOWLIST = 'sandbox:mount-allowlist';

/**
 * Runner capability: this runner matches buildd actions on the group tools
 * (`mcp__buildd__buildd_<group>`), not only the legacy one-tool name. The MCP
 * route serves a `?worker=` session the group tools only when the worker's
 * runner advertised this on its heartbeat; any other runner keeps the legacy
 * tool. Not `mcp:`-prefixed: the claim route reserves that prefix for the MCP
 * servers a runner has.
 */
export const CAPABILITY_MCP_GROUP_TOOLS = 'buildd-mcp:group-tools';

// ============================================================================
// WORKER FAILURE ANALYTICS
// ============================================================================

/** Selectable lookback windows for failure analytics. */
export type FailureWindow = '24h' | '7d' | '30d';

/** Exit-cause bucket, with `null` exit causes surfaced as 'unclassified'. */
export type FailureExitCauseBucket = WorkerExitCause | 'unclassified';

export interface FailureTotals {
  /** Workers created inside the window. NOT the failure-rate denominator. */
  started: number;
  /**
   * Workers created inside the window that have since reached a terminal status
   * (completed / failed / error / anything not still in flight). This is the
   * failure-rate denominator: an in-flight worker has not had the chance to fail
   * yet, so counting it biases the rate down and makes it drift as work lands.
   */
  terminal: number;
  /** started − terminal — workers still in flight, a STATE, not a trend. */
  stillRunning: number;
  completed: number;
  failed: number;
  /** failed / terminal, 0-100, rounded. */
  failureRatePct: number;
  /** Failures with turns <= 2 AND costUsd === 0 — consumed a slot, produced nothing. */
  diedEarly: number;
  /** diedEarly / failed, 0-100, rounded. */
  diedEarlySharePct: number;
}

export interface FailureExitCauseRow {
  exitCause: FailureExitCauseBucket;
  count: number;
  /** Share of all failures in the window, 0-100, rounded. */
  sharePct: number;
}

/** A cluster of failures whose error messages normalize to the same signature. */
export interface FailureSignatureRow {
  /** Normalized error text (UUIDs/numbers/paths/timestamps replaced by placeholders). */
  signature: string;
  count: number;
  /** ISO timestamp of the earliest failure in the cluster. */
  firstSeen: string;
  /** ISO timestamp of the most recent failure in the cluster. */
  lastSeen: string;
  /** Up to 3 worker IDs for drill-down. */
  exampleWorkerIds: string[];
  /** Raw (un-normalized) error text from one member of the cluster. */
  exampleError: string | null;
  /** A task ID from the cluster, for linking into the dashboard. */
  exampleTaskId: string | null;
  /** How many members of this cluster are in the died-early cohort. */
  diedEarlyCount: number;
  /** Distinct exit causes observed in this cluster, sorted. */
  exitCauses: FailureExitCauseBucket[];
}

export interface FailureRoleRow {
  /** Role slug, or '(no role)' for workers whose task had no role. */
  roleSlug: string;
  started: number;
  /** Terminal subset of `started` — the failure-rate denominator. */
  terminal: number;
  failed: number;
  /** failed / terminal, 0-100, rounded. */
  failureRatePct: number;
}

export interface FailureWorkspaceRow {
  workspaceId: string;
  workspaceName: string;
  started: number;
  /** Terminal subset of `started` — the failure-rate denominator. */
  terminal: number;
  failed: number;
  /** failed / terminal, 0-100, rounded. */
  failureRatePct: number;
}

/** A task that burned more than one worker inside the window. */
export interface FailureRepeatTaskRow {
  taskId: string;
  taskTitle: string | null;
  workspaceId: string;
  failedWorkers: number;
  lastFailureAt: string;
}

export interface FailureAnalytics {
  window: FailureWindow;
  /** ISO timestamp the report was computed at. */
  generatedAt: string;
  /** ISO timestamp of the window's lower bound. */
  windowStart: string;
  totals: FailureTotals;
  byExitCause: FailureExitCauseRow[];
  signatures: FailureSignatureRow[];
  /** Signature ranking restricted to the died-early cohort. */
  diedEarlySignatures: FailureSignatureRow[];
  byRole: FailureRoleRow[];
  byWorkspace: FailureWorkspaceRow[];
  repeatFailureTasks: FailureRepeatTaskRow[];
}

/**
 * Answer to "is this error already a known failure pattern?" for one error
 * string, resolved against the signature clusters in the requested window.
 *
 * Decision-shaped on purpose: an agent about to file a friction report needs
 * known/unknown, how often, and a dedupe key — not the whole dashboard payload.
 */
export interface FailureSignatureLookup {
  /** The caller's error text, truncated for echo-back. */
  query: string;
  /** The caller's text run through the same normalizer the clusters use. */
  signature: string;
  /**
   * `namespace:slug` key safe to pass as `create_task` context.frictionSignature,
   * so a report about this failure appends to any existing friction task
   * instead of filing a duplicate.
   */
  frictionSignature: string;
  /** True when this signature already appears in the window. */
  known: boolean;
  /** Occurrences in the window. 0 when `known` is false. */
  count: number;
  firstSeen: string | null;
  lastSeen: string | null;
  /** How many occurrences never did any billable work (turns <= 2 at $0). */
  diedEarlyCount: number;
  exitCauses: FailureExitCauseBucket[];
  /** A task ID from the cluster, for drill-down. Null when unknown. */
  exampleTaskId: string | null;
  /**
   * True when the signature ranking covered every failure in the window, so a
   * `known: false` answer is definitive. False when the ranking was capped,
   * in which case a rare match may have been missed.
   */
  exhaustive: boolean;
  /**
   * True when every occurrence came from a worker `/respond` had already
   * marked `superseded` (its question was answered) by the time the error
   * landed — recorded via `workers.postSupersessionError`, never counted in
   * `analytics.totals`/`signatures` at all, because a superseded worker's
   * outcome must not move the failure rate. Absent when `known` is false, or
   * when the match came from the normal failure population.
   */
  supersededOnly?: boolean;
}

/**
 * Aggregate rollup across every failure signature sharing a literal prefix.
 *
 * Built for a family of errors that differ only in embedded free text (e.g.
 * `needs_input: <question>`, `Sandbox mount gap: "<quoted text>"`) — each
 * variant normalizes to its own singleton signature, so none individually
 * rank into the top-N `FailureAnalytics.signatures` list and the family's
 * true size is invisible to both the overview and an exact-match lookup.
 */
export interface FailureSignatureFamily {
  /** The literal prefix the caller searched for. */
  prefix: string;
  /** True when at least one signature in the window starts with the prefix. */
  known: boolean;
  /** Total failed workers across every signature in the family. */
  count: number;
  /** How many distinct normalized signatures share this prefix. */
  distinctSignatures: number;
  firstSeen: string | null;
  lastSeen: string | null;
  /** How many family occurrences never did any billable work. */
  diedEarlyCount: number;
  exitCauses: FailureExitCauseBucket[];
  /** A task ID from the family, for drill-down. Null when unknown. */
  exampleTaskId: string | null;
  /** Dedupe key derived from the prefix — shared by every occurrence in the family. */
  frictionSignature: string;
  /** Up to 5 most common distinct signatures in the family, for spot-checking the match. */
  topSignatures: { signature: string; count: number }[];
}

/** Response body of GET /api/health/failures. */
export interface FailureAnalyticsResponse {
  analytics: FailureAnalytics;
  /** Present only when the request carried an `error` param. */
  lookup?: FailureSignatureLookup;
  /** Present only when the request carried an `errorPrefix` param. */
  family?: FailureSignatureFamily;
  /** Present only when the request carried `family=gate`. */
  gates?: GateAnalytics;
  /** Present only when the request carried `family=gate` AND `errorPrefix`. */
  gateFamily?: GateReasonFamily;
}

// ── Gate ledger analytics ─────────────────────────────────────────────────────
//
// The gate ledger answers a question the failure table structurally cannot:
// how often does the platform REFUSE, DEFER, WARN or get TALKED OUT OF a
// decision, for a caller that never became a failed worker? Same windows and
// the same first/last-seen framing as `FailureAnalytics`, deliberately.

/** Shares the failure vocabulary — one window concept across both surfaces. */
export type GateWindow = FailureWindow;

export type GateOutcome = 'rejected' | 'deferred' | 'bypassed' | 'warned' | 'stranded';

export interface GateOutcomeCounts {
  rejected: number;
  deferred: number;
  bypassed: number;
  warned: number;
  /** A task deferred long enough to be flagged by the stranded-task sweep. Excluded from bypassRatePct's denominator, same as `deferred`. */
  stranded: number;
}

/** One normalized reason within a gate. */
export interface GateReasonRow {
  /** Already normalized on write — never re-normalized by the aggregation. */
  reason: string;
  count: number;
  outcomes: GateOutcomeCounts;
  /** See `bypassRatePct` — deferrals are excluded from the denominator. */
  bypassRatePct: number;
  firstSeen: string;
  lastSeen: string;
}

export interface GateRow {
  /** Stable rule slug, e.g. 'manifest_required'. */
  gate: string;
  /** Every route/tool that fired this gate in the window. */
  surfaces: string[];
  count: number;
  outcomes: GateOutcomeCounts;
  /**
   * bypassed / (bypassed + rejected + warned). For a lint, this IS its
   * false-positive rate — measured, not inferred from friction reports.
   */
  bypassRatePct: number;
  firstSeen: string;
  lastSeen: string;
  /** A task from this gate's events, for drill-down. Null when unknown. */
  exampleTaskId: string | null;
  distinctReasons: number;
  topReasons: GateReasonRow[];
}

export interface GateAnalytics {
  window: GateWindow;
  generatedAt: string;
  windowStart: string;
  totals: GateOutcomeCounts & {
    events: number;
    distinctGates: number;
  };
  /** Ranked by count. */
  gates: GateRow[];
  /** How many gates ranked out of `gates`. Zero means the list is exhaustive. */
  truncatedGates: number;
  /**
   * Path-coordination events (`path_claim` / `path_declaration`) sorted into
   * the signals a sentinel must keep apart: history truncation and healthy
   * contention are not an outage. See packages/core/path-coordination-signal.ts.
   */
  pathCoordination: PathCoordinationSummary;
}

export type PathCoordinationSignal =
  /** The bounded observed-touch sample hit its cap. Advisory: coverage is unaffected. */
  | 'observation_truncated'
  /** A live holder blocked a claim. Healthy coordination, not an incident. */
  | 'claim_blocked'
  /** A circular wait was detected. A conflict to resolve, tracked on its own. */
  | 'deadlock_detected'
  /** Timeout, network, 5xx or DB failure reaching the coordinator. Real degradation. */
  | 'coordination_unavailable'
  /** A ship checkpoint could not prove coverage, so the ship was refused (or, advisory, let through). */
  | 'coverage_unknown_at_ship';

export type PathCoordinationSeverity = 'advisory' | 'healthy' | 'conflict' | 'degraded' | 'critical';

export interface PathCoordinationSummary {
  counts: Record<PathCoordinationSignal, number>;
  /** Path events in the window the classifier could not place. */
  unclassified: number;
  /** True only on `coordination_unavailable` or `coverage_unknown_at_ship` events. */
  incident: boolean;
  /** Highest severity present, or null with no path events. */
  severity: PathCoordinationSeverity | null;
  /** One line a sentinel can quote. */
  verdict: string;
}

/** One full knowledge-ingest job no runner has taken (GET /api/health/failures `stalledIngest`). */
export interface StalledIngestJob {
  id: string;
  workspaceId: string;
  /** "owner/name" */
  repo: string;
  /** `stalled`: queued past the stall window, waiting on the serverless fallback. `fallback`: the fallback is running it. */
  state: 'stalled' | 'fallback';
  /** How long the job has waited (queued age, or since creation once the fallback runs it). */
  ageMs: number;
  attempts: number;
  /** Why the last runner to claim it handed it back (e.g. its checkout cannot fetch). */
  checkoutReason?: string;
  /** Fallback cursor over the repo's ingestible files. */
  progress?: { cursor: number; total: number | null };
  /** Last failing fallback slice, when the most recent tick failed. */
  lastError?: string;
}

/**
 * Full knowledge-ingest jobs that are stuck or being rescued. These never
 * become failed workers, so without this block they are invisible to
 * get_failure_analytics. Omitted from the response when there are none.
 */
export interface StalledIngestReport {
  stalled: number;
  inFallback: number;
  oldestAgeMs: number;
  /** Oldest first, capped; the counts cover every job. */
  jobs: StalledIngestJob[];
}

/**
 * How long approved-and-green PRs wait before they land, from the `pr_landing`
 * gate events (knowledge-base: buildd/design/pr-landing-guarantee.md §J). A regression shows up
 * here before anyone files a friction report.
 */
export interface LandingMetrics {
  window: GateWindow;
  /** PRs merged by the landing function in the window. */
  landed: number;
  /** Of those, how many had no measurable start (no approval or check time was readable). */
  unmeasured: number;
  /** Approved-and-green to merge, over the measured landings. Null when none were measured. */
  timeToLand: { count: number; p50Ms: number; p90Ms: number; maxMs: number } | null;
  stuck: {
    /** A PR approved and green for longer than this without merging is stuck. */
    thresholdMs: number;
    /** Open PRs whose latest landing decision found them approved and green, past the threshold. */
    count: number;
    /** Age of the longest-waiting one, in ms; null when none are stuck. */
    oldestMs: number | null;
  };
}

/**
 * Review rounds per merged PR, split by why each round started (58c8961e):
 * the kernel's `RoundTrigger`, or `unrecorded` for a round from before rounds
 * carried one. Returned with the gate overview of get_failure_analytics.
 */
export interface ReviewRoundMetrics {
  window: GateWindow;
  /** Kernel-owned PRs merged in the window. */
  mergedPrs: number;
  /** Every review round those PRs had. */
  rounds: number;
  roundsPerMergedPr: number;
  byTrigger: Array<{ trigger: string; rounds: number; perMergedPr: number }>;
  /** Delta reviews that carried an approval to a new head. */
  deltaApprovalRounds: number;
  /** Rounds a newer round replaced before they reached a verdict. */
  supersededRounds: number;
  /**
   * Of those, how many recorded no end reason. Only a push records one today
   * (`superseded_by_push`); a merge, close, policy approval, composition carry or
   * retarget supersedes without one, so this is not expected to be zero.
   */
  supersededWithoutReason: number;
  /** The read hit its row cap: the counts are a floor. */
  truncated: boolean;
}

/**
 * A rollup across every gate reason sharing a literal prefix — the gate-ledger
 * counterpart to `FailureSignatureFamily`, for a reason family whose surviving
 * free text makes each occurrence its own singleton.
 */
export interface GateReasonFamily {
  prefix: string;
  known: boolean;
  count: number;
  distinctReasons: number;
  /** Gates that produced a reason in this family — usually one. */
  gates: string[];
  outcomes: GateOutcomeCounts;
  bypassRatePct: number;
  firstSeen: string | null;
  lastSeen: string | null;
  exampleTaskId: string | null;
  /** Dedupe key derived from the prefix, for friction reports. */
  frictionSignature: string;
  topReasons: { reason: string; count: number }[];
}

// ── Experiments (/api/experiments, MCP manage_experiments) ──────────────────

export type ExperimentStatus = 'draft' | 'running' | 'paused' | 'concluded';
export type ExperimentVisibility = 'admins' | 'team';
export type ExperimentKind = 'model_routing' | 'heartbeat_triage' | 'question_gate' | 'staged_self_review';

/** An `experiments` row as the API returns it. Dates are ISO strings. */
export interface Experiment {
  id: string;
  key: string;
  title: string;
  hypothesis: string | null;
  status: ExperimentStatus;
  kind: ExperimentKind;
  treatmentFraction: number;
  /**
   * Salt of the arm draw. Bumped whenever the fraction or config changes after
   * the experiment first started, so rows drawn under different settings are
   * read out separately rather than pooled.
   */
  policyVersion: number;
  config: Record<string, unknown>;
  visibility: ExperimentVisibility;
  decision: string | null;
  startedAt: string | null;
  concludedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** POST /api/experiments. Status always starts at `draft`. */
export interface CreateExperimentInput {
  key: string;
  title: string;
  hypothesis?: string | null;
  kind?: ExperimentKind;
  treatmentFraction?: number;
  config?: Record<string, unknown>;
  visibility?: ExperimentVisibility;
}

/**
 * PATCH /api/experiments/[id]. Legal status moves: draft→running,
 * running⇄paused, draft|running|paused→concluded (needs `decision`).
 * `concluded` is terminal.
 */
export interface UpdateExperimentInput {
  title?: string;
  hypothesis?: string | null;
  treatmentFraction?: number;
  config?: Record<string, unknown>;
  visibility?: ExperimentVisibility;
  status?: ExperimentStatus;
  decision?: string;
}

/**
 * One enrolment-health finding for a running experiment
 * (packages/core/experiment-health.ts). Returned as `health` by
 * GET /api/experiments/[id]/readout (an array, or null when the check failed)
 * and GET /api/experiments (a map of experiment id → findings, running only).
 */
export type ExperimentHealthCode =
  | 'no_recent_assignments'
  | 'arm_never_drawn'
  | 'split_imbalance'
  | 'unit_concentration'
  | 'past_duration_cap';

export interface ExperimentHealthFinding {
  code: ExperimentHealthCode;
  severity: 'warning' | 'critical';
  detail: string;
  arm?: string;
  unitId?: string;
}

// ── Error traces ─────────────────────────────────────────────────────────────

/** One recurring trace pattern in a workspace, from GET /api/workspaces/[id]/error-traces. */
export interface WorkspaceErrorTracePattern {
  /** Pattern slug, e.g. 'git_fatal', 'cd_no_such_file'. */
  pattern: string;
  /** Trace rows matching this pattern in the window. */
  count: number;
  /** Distinct tasks that hit it. */
  taskCount: number;
  firstSeen: string;
  lastSeen: string;
  /** Excerpt and source of the most recent occurrence. */
  exampleExcerpt: string;
  exampleSource: string | null;
  /** Up to three task ids that hit this pattern. */
  exampleTaskIds: string[];
}

export interface WorkspaceErrorTracesResponse {
  workspaceId: string;
  since: string;
  limit: number;
  patterns: WorkspaceErrorTracePattern[];
}

// ─── Home fleet (runners × slots) ─────────────────────────────────────────────

/**
 * One bar on a lane timeline: a worker's run on one runner slot. Generic
 * `{ lane, bars[] }` shape, shared by Home's fleet panel and any other lane
 * grid, so the two can render through one component.
 */
export interface LaneBar {
  id: string;
  /** Epoch ms. */
  start: number;
  /** Epoch ms; null while still running. */
  end: number | null;
  /** The task's short label ("reconcile exports spec"). */
  label: string;
  /** One-word scope chip ("exports"), or null. */
  scope?: string | null;
  /** Full task title, for the hover tooltip. */
  title?: string | null;
  /** Role colour from the role's own data; null = neutral. */
  color: string | null;
  roleSlug?: string | null;
  /** The role's display name ("Builder"), for the hover card. */
  roleName?: string | null;
  /** The PR this run opened, if any. */
  prNumber?: number | null;
  state: 'running' | 'waiting' | 'done' | 'failed';
  href?: string | null;
  /** The task's mission, so a chart can light up one mission's runs; null when standalone. */
  missionId?: string | null;
  /** The run's task, for an explicit "Open task" link. */
  taskId?: string | null;
  /** How the run stands or ended, in words ("Stopped: session limit · work kept"). lib/fleet-view-end-reason.ts. */
  endReason?: string | null;
}

export interface Lane {
  id: string;
  bars: LaneBar[];
}

/** A live worker occupying a runner slot. */
export interface FleetSlotWorker {
  workerId: string;
  taskId: string | null;
  missionId: string | null;
  /** One-word task name ("checkout") and its short label. */
  label: string;
  rest: string;
  /** The single display name for a narrow row: the task label or its cleaned title, never both. */
  name?: string;
  /** The task's full title, for a readable name when the label is a machine identifier. */
  title?: string | null;
  roleSlug: string | null;
  roleName: string | null;
  roleColor: string | null;
  status: string;
  /** Latest phase supported by lifecycle evidence. */
  phase: string | null;
  /** A helper run (check, audit, final verification): counted under its host, not listed as work. */
  helper?: boolean;
  /** The task a helper run checks, when it checks one; else it belongs to its mission. */
  hostTaskId?: string | null;
  startedAt: string | null;
  /** Set while the worker is parked on a question. */
  question: string | null;
  /** Whether the viewer owns this run: true/false, or null when its owner is unknown. Absent when no viewer was given. */
  mine?: boolean | null;
}

export interface FleetSlot {
  index: number;
  worker: FleetSlotWorker | null;
  /**
   * Last finished run on this slot, for an idle slot's "last …" line. `label`
   * is the task's own short label (null when it has none worth showing);
   * `scope` the one-word chip; `at` when it ended (epoch ms).
   */
  last: { label: string | null; scope: string | null; prNumber: number | null; fix: boolean; failed?: boolean; at?: number | null; mine?: boolean | null } | null;
  lane: Lane;
}

export interface FleetRunner {
  /** ACP bridge capability as the runner reported it (environment.acp); absent on older runners. */
  acp?: RunnerAcpCapability;
  /** Heartbeat id, or a synthetic key for workers on an unknown runner. */
  id: string;
  name: string;
  /** Set while a person holds this runner (`buildd hold`): it starts nothing new. */
  hold?: RunnerHold | null;
  /**
   * Set while this runner's own model login is at a usage limit (a seat-keyed
   * `backend_pauses` row this runner's worker reported): it waits for the
   * reset and starts nothing on that provider until then. `resetsAt` is ISO.
   */
  usageWall?: { backend: string; resetsAt: string } | null;
  /** Set while it applies a self-update (spec 47c97f48): updating, with the agents paused for it, or stuck. No free slots. */
  update?: import('./runner-update').RunnerUpdateView | null;
  /** Readable machine description ("Mac Studio", "macOS · arm64"), or null. */
  machine: string | null;
  maxSlots: number;
  online: boolean;
  slots: FleetSlot[];
  /** Recorded model route of the runs on this runner in the window, by count. Absent when none was recorded. */
  routes?: { route: RecordedModelRoute; count: number }[];
  /**
   * Set when this row is an elastic group of ephemeral `--once` runs (one cloud
   * dispatcher, lib/fleet-view.ts) rather than one machine. Its slots are its
   * live runs, one each; finished runs leave the group.
   */
  elastic?: {
    executor: 'host' | 'cloud' | null;
    group: string | null;
    /** Live runs in the group now (== slots.length). */
    running: number;
  };
  /**
   * Set on the one `FleetSnapshot.sessions` lane: the tasks people's own coding
   * sessions (Claude Code, Codex, Cursor) claimed, one slot per live claim.
   * Not a runner and no runner capacity (docs/specs/local-agent-presence.md).
   */
  interactive?: {
    /** Live session claims (== slots.length). */
    running: number;
    /** Sessions online now, with or without a task; null when not loaded. */
    online: number | null;
  };
}

export interface FleetSnapshot {
  runners: FleetRunner[];
  /**
   * Live claims from interactive sessions, as their own lane. Never one of
   * `runners`, never in `live` or `capacity`. Null (or absent) when none is live.
   */
  sessions?: FleetRunner | null;
  /** Live workers on runner slots (session claims are in `sessions`). */
  live: number;
  capacity: number;
  /** Runner slots by state, now (lib/fleet-view.ts fleetSlotCounts). Absent on older snapshots. */
  slots?: FleetSlotCounts;
  /** Timeline window, epoch ms. */
  window: { from: number; to: number };
}

/**
 * Runner slots as of one moment, from the runners' heartbeats. configured ≥
 * online ≥ schedulable, but busy can exceed schedulable (a held runner still
 * finishing its work), so they are four numbers, never one derived from another.
 */
export interface FleetSlotCounts {
  /** Advertised by every runner in scope that is not presumed dead, online or not. */
  configured: number;
  /** On runners whose last beat is inside `windowMs` of `asOf`. Equals `FleetSnapshot.capacity`. */
  online: number;
  /** Online slots a claim can fill: online, minus runners a person put on hold. */
  schedulable: number;
  /** Live runner workers on online runners. */
  busy: number;
  /** When the heartbeats were read, epoch ms. */
  asOf: number;
  /** How fresh a beat must be to count online, ms. */
  windowMs: number;
}

// ── GET /api/prs (list_prs) ─────────────────────────────────────────────────

/** Which PRs `GET /api/prs` lists. There is deliberately no `closed`. */
export type PrListState = 'open' | 'attention' | 'conflict' | 'ci_failed' | 'merged';

/** One PR, collapsed from all the workers that share it (apps/web/src/lib/pr-list.ts). */
export interface PrListItem {
  workerId: string;
  prNumber: number | null;
  prUrl: string;
  status: string | null;
  mergedAt: string | null;
  lastCheckedAt: string | null;
  conflictDetectedAt: string | null;
  startedAt: string | null;
  workspaceId: string;
  workspaceName: string | null;
  taskId: string | null;
  taskTitle: string | null;
  missionId: string | null;
  missionTitle: string | null;
  baseRef: string | null;
  // Present only when they matter (apps/web/src/lib/pr-list.ts prSignals):
  /** Why a person is needed: the escalation inbox's decision. */
  waitingOnYou?: string;
  /** The escalation gate kept it from you: the next step Buildd is taking, in words. */
  builddOwns?: string;
  /** An agent is already on it. */
  resolving?: 'conflict' | 'ci' | 'review';
  /** CI fix tasks buildd has dispatched for this PR (red only). */
  ciFixAttempts?: number;
  /** Targets a mission integration branch. */
  intoMissionBranch?: string;
  /** State last read from GitHub this many hours ago (over an hour). */
  checkedHoursAgo?: number;
}

export interface ListPrsResponse {
  state: PrListState;
  /** How many workspaces the list covered. */
  workspaceCount: number;
  /** merged only: the window. */
  sinceDays?: number;
  prs: PrListItem[];
}

// ── Evidence reads (docs/specs/byo-evidence-storage.md, "Read paths") ──────

export type EvidenceKind = 'command_output' | 'test_report' | 'ci_job_log' | 'transcript' | 'pr_diff';

/** One `evidence_objects` pointer as the read routes list it. Never a bucket URL. */
export interface EvidenceObjectSummary {
  id: string;
  workspaceId: string;
  /** Null exactly when the object belongs to a Scout run (`scoutRunId`) instead of a task run. */
  taskId: string | null;
  rootTaskId: string | null;
  workerId: string | null;
  /** The runner-hosted Quality Scout run that wrote it; null for task-run evidence. */
  scoutRunId: string | null;
  prNumber: number | null;
  kind: EvidenceKind;
  bytes: number;
  uploadState: 'pending' | 'stored' | 'failed' | 'unreadable';
  indexState: 'skipped' | 'queued' | 'indexed' | 'failed';
  createdAt: string;
  expiresAt: string | null;
}

/** Text cut from one object: at most 64 KB, redacted. */
export interface EvidenceReadResult {
  text: string;
  /** More matched than fits the cap, or the scan hit one of its bounds. */
  truncated: boolean;
  /** Pass back as `cursor=` to continue a forward read; null when nothing is left, and in tail mode. */
  cursor: string | null;
  fromLine: number | null;
  toLine: number | null;
  lineCount: number;
  scannedLines: number;
  /** The decompressed-size bound was hit before the end of the object. */
  scanLimited: boolean;
}

/** GET /api/tasks/:id/evidence (no evidenceId). */
export interface TaskEvidenceListResponse {
  taskId: string;
  workspaceId: string;
  objects: EvidenceObjectSummary[];
  resolvedFrom?: string;
}

/** GET /api/tasks/:id/evidence?evidenceId=… */
export interface TaskEvidenceReadResponse extends EvidenceReadResult {
  taskId: string;
  workspaceId: string;
  object: EvidenceObjectSummary;
}

/** GET /api/evidence?workspaceId=&prNumber=|evidenceId=&kind= */
export interface EvidenceLookupResponse {
  workspaceId: string;
  prNumber: number | null;
  taskIds: string[];
  objects: EvidenceObjectSummary[];
}

/** GET /api/quality-scout/runs/:id/evidence */
export interface ScoutRunEvidenceListResponse {
  scoutRunId: string;
  workspaceId: string;
  objects: EvidenceObjectSummary[];
}

/** GET /api/quality-scout/runs/:id/evidence?evidenceId=… */
export interface ScoutRunEvidenceReadResponse extends EvidenceReadResult {
  scoutRunId: string;
  workspaceId: string;
  object: EvidenceObjectSummary;
}

/**
 * POST /api/quality-scout/runs/:id/evidence — a lease-holding runner asks for
 * a presigned PUT for one command log. The runner gets a URL bound to one key
 * and one byte length, never a backend credential; it cites the object in a
 * probe result as `{ kind: 'evidence', ref: 'evidence:<evidenceId>' }` after
 * confirming the upload (POST …/evidence/:evidenceId/confirm).
 */
export interface ScoutRunEvidenceUploadRequest {
  leaseId: string;
  kind: 'command_output' | 'test_report';
  seq: number;
  sizeBytes: number;
}

export interface ScoutRunEvidenceUploadResponse {
  uploadUrl: string;
  evidenceId: string;
  contentLength: number;
  expiresIn: number;
}

/** Aggregate coordination telemetry; no worker, user or cost details. */
export interface CoordinationMetricFilters {
  window: '24h' | '7d' | '30d';
  windowStart: string;
  workspaceIds: string[];
  missionId: string | null;
}
export interface ManifestCoverageCounts {
  total: number;
  concrete: number;
  advisory: number;
  none: number;
  /** Fraction in [0, 1]; null for an empty population. */
  concreteShare: number | null;
}
export interface CoordinationDecisionCapability {
  workspaceId: string;
  capability: string;
  status: 'enabled' | 'capability_disabled';
}
export interface ManifestCoverageStats extends CoordinationMetricFilters, ManifestCoverageCounts {
  decisionCapabilities?: CoordinationDecisionCapability[];
  groups: Array<ManifestCoverageCounts & { workspaceId: string; missionId: string | null; kind: string | null }>;
}
export interface PathClaimCallCounts {
  claimed: number;
  blocked: number;
  deadlock: number;
  rejected: number;
}
export interface PathClaimStats extends CoordinationMetricFilters, PathClaimCallCounts {
  decisionCapabilities?: CoordinationDecisionCapability[];
  calls: number;
  bySurface: Array<PathClaimCallCounts & { surface: string; firstRecordedAt: string | null }>;
  coverage: { completeHistoricalCalls: boolean; note: string };
}
/** n / p50 / p90 over a set of durations, in milliseconds; null quantiles when n = 0. */
export interface DurationSummary {
  n: number;
  p50Ms: number | null;
  p90Ms: number | null;
}
/**
 * Early-release rollout measure (knowledge-base: buildd/design/early-release.md
 * "Failure modes & the measure"), read off `dependency_releases` rows and the
 * `early_release` gate ledger. Served as `earlyRelease` on
 * `GET /api/stats/coordination` (or alone with `?metric=earlyRelease`).
 */
export interface EarlyReleaseStats extends CoordinationMetricFilters {
  /** Each workspace's resolved `gitConfig.earlyRelease.mode`, so zero releases can be told apart from "never opted in". */
  modes: Array<{ workspaceId: string; mode: 'off' | 'rule_only' | 'rule_and_jev' }>;
  /** Release decisions made in the window, by decision. */
  decisions: { start_now: number; start_stacked: number; wait: number };
  /**
   * Of the dependents released (start_now / start_stacked) in the window, how
   * many the reconciler later had to refresh or escalate, or whose release was
   * revoked or whose task was cancelled. A dependent counts once in `reworked`
   * even if several apply; the per-cause counts may overlap.
   */
  rework: {
    released: number;
    reworked: number;
    rate: number | null;
    refreshed: number;
    escalated: number;
    cancelled: number;
  };
  /**
   * Upstream PR raised → dependent's own PR merged, over dependents whose PR
   * merged in the window. `released` = dependents with a start_now/start_stacked
   * release; `notOptedIn` = dependents in workspaces whose mode is 'off' and that
   * were never released (today's merge-gated path). Opted-in dependents held at
   * `wait` are in neither cohort.
   */
  chainDuration: { released: DurationSummary; notOptedIn: DurationSummary };
  /** Release decision (≈ upstream PR raised) → dependent's first claim, for dependents released in the window. */
  raisedToClaimed: DurationSummary;
  coverage: { note: string };
}
export interface CoordinationStats {
  manifestCoverage: ManifestCoverageStats;
  pathClaims: PathClaimStats;
  earlyRelease?: EarlyReleaseStats;
}
/**
 * Aggregate counts over the orchestration decision ledger
 * (`orchestration_decisions`, `orchestration_manifest_predictions`) — the
 * DB-free answer to "is this decision shadow collecting evidence?".
 * Served by `GET /api/stats/coordination?metric=orchestrationDecisions`.
 */
export interface OrchestrationDecisionCounts {
  total: number;
  applied: number;
  suggested: number;
  fallback: number;
  /** Rows whose task has an `orchestration_touch_labels` row (an outcome label). */
  labelled: number;
  unlabelled: number;
}
export interface OrchestrationDecisionGroup extends OrchestrationDecisionCounts {
  actor?: string;
  gate?: string;
  areaClass?: string;
  capability: string;
  decisionId: string;
  fingerprint: string;
  candidatePolicyVersion: string;
  experimentArm: string;
  mode: string;
  firstAt: string | null;
  lastAt: string | null;
}
export interface OrchestrationPredictionCounts {
  total: number;
  complete: number;
  unknownScope: number;
  allApplied: number;
  labelled: number;
  unlabelled: number;
}
/** One cell of the overlap-START merge-conflict readout (spec: Claim Overlap Scheduling, Measurement). */
export interface OverlapStartConflictCell {
  areaClass: string;
  /** `soft_overlap`, `open_pr_overlap`, `lease_overlap`, or `all` for the area's total. */
  gate: string;
  starts: number;
  /** Starts whose task finished, so whether its PR conflicted is known. */
  observed: number;
  /** Observed starts whose PR got a conflict retry. */
  conflicted: number;
  /** Still running or unknown: in neither share. */
  pending: number;
  /** conflicted / observed; null with nothing observed. */
  conflictShare: number | null;
}

export interface OverlapStartConflictReadout {
  /** One `gate: all` row per area class, then one per gate in it; area classes by name. */
  cells: OverlapStartConflictCell[];
  total: OverlapStartConflictCell;
}

export interface OrchestrationDecisionStats extends CoordinationMetricFilters {
  decisionCapabilities: CoordinationDecisionCapability[];
  decisions: OrchestrationDecisionCounts & {
    firstAt: string | null;
    lastAt: string | null;
    byGroup: OrchestrationDecisionGroup[];
    /** `day` is a UTC calendar date (YYYY-MM-DD). */
    byDay: Array<OrchestrationDecisionCounts & { day: string; capability: string }>;
    byReason: Array<{ capability: string; status: string; reason: string | null; total: number }>;
  };
  manifestPredictions: OrchestrationPredictionCounts & {
    byDay: Array<OrchestrationPredictionCounts & { day: string }>;
    byStopReason: Array<{ stopReason: string; total: number }>;
  };
  /**
   * Of every overlap START in the window (soft overlap, open PR, live lease),
   * the share whose PR later hit a merge conflict, by area class and gate.
   * Absent with a missionId filter (the start rows carry no mission), or when
   * the read failed (`overlapStartsError`).
   */
  overlapStarts?: OverlapStartConflictReadout;
  overlapStartsError?: string;
  coverage: { note: string };
}

// ── Workspace onboarding (docs/design/workspace-onboarding.md §2) ──────────
// The readiness report is recomputed from the repo on every request and never
// stored; only what the repo cannot tell us is persisted, in
// `workspaces.gitConfig.onboarding`. Absent means current behaviour.

export type WorkspaceReadinessItemId =
  | 'agent-instructions'
  | 'spec-root'
  | 'spec-format'
  | 'test-command'
  | 'typecheck-command'
  | 'build-command'
  | 'env-manifest'
  | 'migrations-dir'
  | 'merge-policy'
  | 'release-path'
  | 'visual-qa-source';

export type WorkspaceReadinessNextStep =
  | 'link-repo'
  | 'review-policy'
  | 'propose-fixes'
  | 'author-spec'
  | 'first-mission'
  | 'done';

export interface WorkspaceOnboardingConfig {
  /** Items the owner said are not for this repo. */
  waived?: Record<string, { reason: string; at: string }>;
  /** The open scaffold PR, when one exists. */
  scaffoldPr?: { number: number; branch: string };
  lastSeenPolicyInitAt?: string;
}

/**
 * `gitConfig.qualityScout`: what an owner declares so Quality Scout can probe
 * the workspace safely. Only what the repo cannot tell us; everything else is
 * projected from the readiness report. Stored as typed but untrusted: read it
 * only through `resolveScoutExtension` (packages/core/scout-capabilities.ts).
 */
export interface WorkspaceQualityScoutConfig {
  /**
   * `off` (default when absent): no runs. `shadow`: run and record, never file.
   * `propose`: apply the deduped follow-up policy. No blocking mode exists.
   * Read only through `resolveScoutMode` (packages/core/quality-scout/ledger.ts).
   */
  mode?: 'off' | 'shadow' | 'propose';
  /** Overrides the detected test command as Scout's verification command. */
  verificationCommand?: string;
  /** Where probes may run. `ephemeral: true` is the only thing that permits writes. */
  testEnvironment?: { baseUrl?: string; ephemeral?: boolean; description?: string };
  /**
   * Critical journeys. API `path` is relative to the test environment (or the
   * app booted in the sandbox); absolute URLs are refused. `mutates` defaults to
   * true for a CLI journey and to "not GET/HEAD/OPTIONS" for an API journey.
   * `paths` (exact, `dir/` prefix or glob) scopes a journey to the code it
   * exercises: Scout uses it for changes there and not for unrelated ones;
   * unscoped journeys are shared across changes in turn.
   */
  journeys?: Array<
    | { name: string; kind: 'cli'; command: string; mutates?: boolean; expect?: string; paths?: string[] }
    | { name: string; kind: 'api'; method?: string; path: string; mutates?: boolean; expect?: string; paths?: string[] }
  >;
  /** UI route patterns worth looking at, e.g. `/`, `/items/:id`. */
  uiRoutes?: string[];
  /** Command that seeds fixtures. Always treated as mutating. */
  fixtureSetup?: { command: string };
  constraints?: {
    /** Default `ephemeral-only`. `never` = read-only probes only. */
    allowWrites?: 'never' | 'ephemeral-only';
    /** A probe command containing any of these substrings is never run. */
    forbiddenPatterns?: string[];
  };
  /**
   * Follow-up thresholds (`propose` mode). Read only through
   * `resolveScoutActionPolicy` (apps/web/src/lib/quality-scout-actions.ts);
   * an out-of-range value falls back to the default rather than being clamped.
   */
  policy?: {
    /** critical/high/medium file only at or above this confidence. Default 0.7. */
    minConfidence?: number;
    /** A medium finding files once seen `count` times, the last within `windowDays`. Default 2 in 7. */
    mediumRecurrence?: { count?: number; windowDays?: number };
  };
  /**
   * When runs start on their own. Read only through `resolveScoutTriggerConfig`
   * (apps/web/src/lib/quality-scout-trigger.ts). A manual run is always allowed
   * unless the mode is `off`.
   */
  triggers?: {
    /** Run when a mission's integration branch becomes a candidate. Default true. */
    missionCandidate?: boolean;
    /** Optional periodic run on the default branch. Absent: never periodic. */
    periodicHours?: number;
  };
  /**
   * Where probes may run. `auto` (default): probes only a runner can host
   * (command, capture, app-boot) go to a runner of the team that advertised a
   * Scout host for this repo in the last 15 minutes; the run waits for it, and
   * whatever no runner reports ends `unsupported`. `server`: server ports only,
   * nothing waits.
   */
  host?: 'auto' | 'server';
  /** Per-run bounds. `runnerMaxDurationMs` bounds a runner's execution of a parked run (default 20 min, max 60). */
  budget?: { maxProbes?: number; maxCostUsd?: number; maxDurationMs?: number; runnerMaxDurationMs?: number };
}

// ── Quality Scout runner host API (/api/quality-scout/runs/*) ──────────────
//
// A runner hosts the probes of a parked (`awaiting_host`) Scout run that only
// a runner can run. Wire shapes only: the probe, profile and result payloads
// are the core Quality Scout types (packages/core/quality-scout/types.ts,
// verification-check.ts), carried here structurally because this package
// depends on nothing.

/** What the runner can host right now. A probe goes only to a runner whose ports serve its need. */
export interface ScoutHostPortsAdvert {
  command: boolean;
  capture: boolean;
  /** A launch-tested local browser. Not used to route anything yet (preview capture is a later slice). */
  browser: boolean;
  /** Can boot the app for `app-boot` API journeys. Optional; absent is false. */
  appBoot?: boolean;
}

/**
 * A capture credential minted for one claimed Scout run: a GitHub App
 * installation token scoped to the run's one repository with Actions write
 * (dispatch the workflow, read its runs and artifacts) and nothing else.
 * `expiresAt` is the earlier of the token's own expiry and the lease's.
 */
export interface ScoutCaptureGrant {
  token: string;
  expiresAt: string;
  /** `owner/name`: the only repository the token reaches. */
  repository: string;
  /** Always `sandbox` in this slice: a preview page source gets no grant. */
  pageSource: 'sandbox';
}

export type ScoutCaptureUnavailableReason =
  | 'page_source_not_sandbox'
  | 'no_linked_repo'
  | 'installation_suspended'
  | 'permissions_unavailable'
  | 'mint_failed';

/** POST /api/quality-scout/runs/claim */
export interface ScoutRunClaimRequest {
  /** `owner/name` of the clones this runner can check a SHA out of. */
  repos: string[];
  ports: ScoutHostPortsAdvert;
  /** Self-reported runner id, for diagnostics only. The lease is bound to the API key, not to this. */
  runnerId?: string;
}

/** The run a runner claimed: the core `ScoutRun` without its server-side parking state. */
export interface ScoutHostedRun {
  id: string;
  workspaceId: string;
  missionId: string | null;
  trigger: string;
  mode: string;
  status: 'awaiting_host';
  candidate: { ref: string; sha: string };
  prior: { runId: string; sha: string } | null;
  budget: { maxProbes: number; maxCostUsd: number | null; maxCaptureProbes?: number };
  policyVersion: string;
  startedAt: string;
  completedAt: null;
  error: null;
}

/**
 * The lease a claim grants. Every later call for this run must send `leaseId`
 * with the same API key; past `expiresAt` the run is someone else's to claim.
 */
export interface ScoutRunLease {
  leaseId: string;
  expiresAt: string;
  /** Wall-clock bound for executing this run's probes. */
  runnerMaxDurationMs: number;
  /** The run is finalized at this time whatever the runner has reported. */
  hostDeadline: string;
}

export type ScoutRunClaimResponse =
  | {
      run: ScoutHostedRun;
      /** The runner-assigned probes still waiting for a result: frozen core `ScoutProbeRecord`s. */
      probes: Array<Record<string, unknown> & { candidateId: string; host: 'runner' }>;
      /** The capability profile the server planned against (core `ScoutCapabilityProfile`). Judge against this, never a local one. */
      profile: Record<string, unknown>;
      lease: ScoutRunLease;
      /** `owner/name` of the run's workspace repo: which of the offered clones to check the SHA out of. */
      repo?: string;
      /** Parked runs of these workspaces that the pre-claim sweep finalized. */
      expired?: string[];
      /**
       * Only when a claimed probe is a surface probe: the run-scoped GitHub
       * token its capture dispatches `visual-qa.yml` with. Held in the runner
       * process for the capture port; never written to disk, never in a
       * probe's env. Revoke it when the run ends.
       */
      capture?: ScoutCaptureGrant;
      /** A surface probe was claimed but no capture token could be handed out: why. The probe runs without a capture port (`unsupported`). */
      captureUnavailable?: ScoutCaptureUnavailableReason;
    }
  | {
      run: null;
      /** `disabled`: the fleet kill switch is on. `none`: nothing this runner can host is waiting. */
      reason: 'disabled' | 'none';
      expired?: string[];
    };

/**
 * One runner-hosted probe's substrate result (core `VerificationResult` shape).
 * The server derives `signature` as `verificationSignature([checkId, ...signatureParts])`
 * and the recurrence key as `checkId`; it caps `severity` at the probe's risk and
 * `confidence` below the filing threshold. Send the core result as-is: its
 * `signatureParts` are what count.
 */
export interface ScoutHostedProbeResult {
  candidateId: string;
  result: {
    checkId: string;
    verdict: 'pass' | 'fail' | 'inconclusive' | 'unsupported';
    severity?: 'critical' | 'high' | 'medium' | 'low' | null;
    confidence?: number | null;
    observed?: string | null;
    evidenceRefs?: Array<{ kind: string; ref: string }>;
    reason?: string | null;
    evidenceShortfall?: Array<{ key: string; need: 'complete' | 'partial'; have: 'complete' | 'partial' | 'absent' }>;
    /** Executor dedupe parts (at most 20 strings, each clipped to 120 chars). Absent: none. */
    signatureParts?: string[];
    /** @deprecated Ignored: the server derives the signature from `checkId` and `signatureParts`. */
    signature?: string;
    /** @deprecated Ignored: the recurrence key is the check id. */
    recurrenceKey?: string;
    subject?: { kind: string; ref: string };
    provenance?: { executor?: string; ranAt?: string };
  };
  reproducibility?: 'deterministic' | 'intermittent' | 'unknown';
}

/** POST /api/quality-scout/runs/[id]/probes */
export interface ScoutProbeResultsRequest {
  leaseId: string;
  results: ScoutHostedProbeResult[];
}

export interface ScoutProbeResultsResponse {
  accepted: string[];
  /** Runner probes of this run still waiting for a result. */
  remaining: number;
  /** True when this call delivered the last result and the server finalized the run. */
  finalized: boolean;
  /** The finalized run's status (`completed`, or `failed` if finalize itself failed). */
  runStatus?: 'completed' | 'failed';
}

/** POST /api/quality-scout/runs/[id]/release: the checkout cannot serve the run's SHA. */
export interface ScoutRunReleaseRequest {
  leaseId: string;
  reason: string;
}

export interface ScoutRunReleaseResponse {
  released: true;
}

export interface WorkspaceReadinessItem {
  id: WorkspaceReadinessItemId;
  label: string;
  /** `unknown` = could not tell (truncated tree, unreadable manifest, detector not available). */
  status: 'detected' | 'missing' | 'unknown';
  importance: 'core' | 'recommended';
  evidence: Array<{ kind: 'path' | 'manifest' | 'signal' | 'absent'; paths?: string[]; note: string }>;
  fix: {
    kind: 'scaffold' | 'apply-config' | 'owner-decision' | 'none';
    summary: string;
    templateId?: string;
    configPatch?: Record<string, unknown>;
  } | null;
  /** The detected value when there is one: a command, a directory, a source name. */
  value?: string;
  waived?: { reason: string; at: string };
}

/** Response of `GET /api/workspaces/[id]/readiness`. */
export interface WorkspaceReadinessReport {
  items: WorkspaceReadinessItem[];
  nextStep: WorkspaceReadinessNextStep;
  skill: 'workspace-onboarding';
  /** The git tree response was truncated. */
  truncated: boolean;
}

/** One benchmark set's scores in a prompt eval run. Never carries prompt text. */
export interface PromptEvalResultSummary {
  benchmarkSet: string;
  promptId: string;
  promptSource: 'private' | 'public default';
  /** Row version; null for a public default. */
  promptRowVersion: number | null;
  /** First 12 hex of the sha256 of the text scored. */
  promptHash: string;
  promptVersion: string;
  /**
   * The model that scored it, or for `no_eval_set` the model that serves it in
   * production (nothing was called). Null for a dry run.
   */
  model: string | null;
  /** `no_eval_set`: no benchmark set or no labelled cases; every score is null. `no_cases` is the older name. */
  status: 'scored' | 'dry_run' | 'no_eval_set' | 'no_cases';
  cases: number;
  accuracy: number | null;
  baselineAccuracy: number | null;
  coverageAt90: number | null;
  accuracyAt90: number | null;
  errors: number;
  notRun: number;
  costUsd: number | null;
}

/** One run in `GET /api/admin/prompt-evals`. */
export interface PromptEvalRunSummary {
  id: string;
  teamId: string | null;
  /** `cron`: a run from the retired weekly schedule. */
  trigger: 'push' | 'cron' | 'manual';
  status: 'running' | 'passed' | 'failed' | 'refused' | 'skipped';
  promptsRef: string | null;
  evalModel: string | null;
  /** The model the team's live decisions use. */
  prodModel: string | null;
  modelMismatch: boolean;
  /** Set only when a per-run override scored on another model than production: the scores do not predict production behaviour. */
  modelMismatchNote?: string;
  dryRun: boolean;
  loadedPrompts: number | null;
  costUsd: number | null;
  problems: string[] | null;
  startedAt: string;
  finishedAt: string | null;
  results: PromptEvalResultSummary[];
}

/**
 * A file the workspace regenerates rather than merges (`gitConfig.derivedFiles`).
 *
 * Runners register a merge driver for `glob` in their own clone (never the
 * repo): on a conflict it takes one side whole, then `regenerate` runs from the
 * repo root once the merge has no other conflicts. Lockfiles, generated indexes.
 * Never a migration chain: renumbering reorders schema changes.
 */
export interface DerivedFileRule {
  /** A gitattributes pattern, e.g. `bun.lock` or `docs/specs/INDEX.md`. */
  glob: string;
  /** Shell command run from the repo root, e.g. `bun install`. */
  regenerate: string;
  /** Which side the driver keeps before regenerating. Default `theirs` (the incoming base). */
  strategy?: 'ours' | 'theirs';
}

// ── Root causes ─────────────────────────────────────────────────────────────
// One row per root cause per team (`root_causes`), written by detection
// (`apps/web/src/lib/root-cause-record.ts`) and served on the platform-owner
// API. Classification only, never operator state: no severity, paging,
// acknowledgement, fix task or verdict.

/**
 * Deterministic, from structured fields only. `credential_expired`: a runner's
 * own subscription sign-in failed. `api_key_rejected`: a key-billed runner
 * (self-hosted `api`, or any hosted runner) had its key refused; never a
 * sign-in. `platform_managed`: buildd's own machinery, no one on the team holds
 * the fix. `unknown`: a pattern with no established cause.
 */
export type RootCauseClassification = 'credential_expired' | 'api_key_rejected' | 'platform_managed' | 'unknown';

/** What broke: one runner's credential, a provider key on a hosted runner, or a platform component. */
export type RootCauseCapabilityKind = 'runner' | 'provider' | 'platform';

export interface RootCauseCapability {
  kind: RootCauseCapabilityKind;
  /** The runner account the failing work ran on. */
  runnerId: string | null;
  /** Agent backend, e.g. `claude`, `codex`. */
  provider: string | null;
  /** Platform component, for `platform` causes. */
  component: string | null;
  /** The workspace a `platform` cause was seen in. */
  workspaceId: string | null;
}

export interface RootCauseRecord {
  /** Stable per team: a repeat of the same cause lands on the same record. */
  key: string;
  teamId: string;
  capability: RootCauseCapability;
  classification: RootCauseClassification;
  /** Newest first, bounded. */
  affectedTaskIds: string[];
  firstSeenAt: string;
  lastSeenAt: string;
  /** Set only by a passing capability check on the affected runner/provider; null while active. */
  verifiedRestoredAt: string | null;
}

// ── Failure Pattern Sentinel: durable incidents ─────────────────────────────
// One row per stable systemic-failure pattern (`failure_incidents`), written by
// `apps/web/src/lib/failure-incident-store.ts` from the candidates the pure
// rules in `apps/web/src/lib/failure-pattern-sentinel.ts` produce. The raw
// events stay where they already live (workers / worker_terminal_records /
// gate_events); an incident only carries bounded refs back to them.

/** Ordered: low < medium < high < critical. */
export type FailureIncidentSeverity = 'low' | 'medium' | 'high' | 'critical';

export type FailureIncidentStatus = 'open' | 'acknowledged' | 'resolved';

/** The deterministic rule that raised an incident. Renaming one forks its history. */
export type FailureIncidentRule =
  | 'retry_fork'
  | 'lineage_multi_pr'
  | 'repeated_failure'
  | 'stranded_gate'
  | 'path_overlap_stall'
  | 'provider_attribution_mismatch'
  | 'failure_rate_spike'
  | 'output_unmet_boundary'
  /** Buildd's own machinery failed: a rejected credential, lost sessions, a capture step (failure-incident-recovery §16, §18). */
  | 'infrastructure_failure'
  /** Claims keep refusing the model they resolved and serving a fallback: the run succeeds, degraded. */
  | 'model_dispatch_fallback';

/** A pointer at an existing row — never a copy of it. */
export interface FailureIncidentEvidenceRef {
  kind: 'task' | 'worker' | 'gate_event' | 'pr' | 'terminal_record';
  /** Row id, or the PR number as a string for `kind: 'pr'`. */
  id: string;
  /** ISO timestamp of the underlying event; drives the occurrence watermark. */
  at: string;
  note?: string;
}

/** Bounded (newest kept) sets of what the incident touched. */
export interface FailureIncidentAffectedRefs {
  taskIds: string[];
  workerIds: string[];
  prNumbers: number[];
}

export interface FailureIncident {
  id: string;
  workspaceId: string | null;
  signature: string;
  detectorVersion: string;
  rule: FailureIncidentRule;
  reasonCode: string;
  title: string;
  severity: FailureIncidentSeverity;
  status: FailureIncidentStatus;
  firstSeenAt: string;
  lastSeenAt: string;
  occurrenceCount: number;
  recurrenceCount: number;
  affectedRefs: FailureIncidentAffectedRefs;
  evidenceRefs: FailureIncidentEvidenceRef[];
  impact: Record<string, number>;
  lastAlertedAt: string | null;
  lastAlertSeverity: FailureIncidentSeverity | null;
  linkedFixTaskId: string | null;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  /** The recovery assessment (docs/specs/failure-incident-recovery.md §3). Null or absent: not assessed yet, reads as `observing`. */
  recovery?: FailureIncidentRecovery | null;
}

// ── Failure incident recovery (docs/specs/failure-incident-recovery.md) ──────

/** Where an incident's recovery stands. Mapped onto existing statuses and verdicts (§4); never a new `status`. */
export type FailureRecoveryState =
  | 'observing'
  | 'recovering'
  | 'waiting'
  | 'needs_decision'
  /** Recovery Buildd cannot run itself and no person's decision is needed: an operator must act (§16). */
  | 'needs_operator'
  | 'inconclusive'
  | 'recovered';

/** Who acts next. `operator`: the platform operator, for a capability gap no workspace person can close. */
export type FailureRecoveryOwner = 'buildd' | 'operator' | 'person';

/** Who owns the failure's cause (§16): decides whether a person is ever asked. */
export type FailureCauseOwnership = 'workflow' | 'infrastructure' | 'person';

/** The closed, versioned set of typed actions a decision can offer (§9). */
export type FailureRecoveryCapability =
  | 'dismiss'
  | 'retry_recovery'
  | 'cancel_attempt'
  | 'narrow_subject_manifest'
  | 'narrow_blocker_manifest'
  | 'open_blocker';

export interface FailureRecoveryRef {
  kind: 'task' | 'pr' | 'worker' | 'mission';
  id: string;
}

export interface FailureRecoveryBlocker {
  kind: 'pr' | 'task' | 'lease';
  id: string;
  state: string;
  observedAt: string;
}

export interface FailureRecoveryDecision {
  question: string;
  options: Array<{ capability: FailureRecoveryCapability; label: string; effect: string }>;
  recommended: FailureRecoveryCapability;
  /** The capability a person chose, once they did. */
  chosen?: FailureRecoveryCapability;
}

/** One repair Buildd actually ran or tried. Kept as history (bounded, newest last). */
export interface FailureRecoveryAttempt {
  key: string;
  action: string;
  subject: FailureRecoveryRef;
  at: string;
  generation: number;
}

/** Recovery assessment, contract v1. Written only through the incident CAS on `version`. */
export interface FailureIncidentRecovery {
  v: 1;
  /** Bumps on every change of cause, subject set or blocker set, and on reopen. */
  generation: number;
  cause: { reasonCode: string; rule: FailureIncidentRule; ownership: FailureCauseOwnership };
  subjects: FailureRecoveryRef[];
  blockers: FailureRecoveryBlocker[];
  /** Path-overlap family only; [] when unknown. Bounded (≤ 20). */
  overlappingPaths: string[];
  observation: {
    observedAt: string;
    source: 'sweep' | 'merge_hook' | 'release_hook' | 'click' | 'backstop';
    /** Hash of the facts read; same facts give the same revision. */
    evidenceRevision: string;
  };
  /** This episode's start, not the incident's first sighting. */
  firstSeenAt: string;
  lastSeenAt: string;
  lastProgressAt: string | null;
  owner: FailureRecoveryOwner;
  state: FailureRecoveryState;
  /** What Buildd does next, or asks for. */
  nextAction: { kind: string; label: string; key: string } | null;
  /** Required unless `recovered`, person-owned, or operator-owned. */
  nextCheckAt: string | null;
  decision?: FailureRecoveryDecision;
  /** Operator-owned recovery: the capability Buildd lacks to recover on its own. */
  capabilityGap?: { capability: string; reason: string };
  verification: { predicate: string; params: Record<string, unknown> };
  /** `extended`: repairs the platform owner added to `limit` this generation (operator-recovery §8.1, at most 2). */
  budget: { spent: number; limit: number; deadlineAt: string; spentKeys: string[]; extended?: number };
  /** The repairs actually run, across generations (bounded). Never rewritten. */
  attempts: FailureRecoveryAttempt[];
  /**
   * The cause this incident groups under (operator-recovery §4.2). Additive and
   * optional: absent reads as unknown, and readers fall back to the rule key.
   */
  causeGroup?: FailureRecoveryCauseGroup;
}

/** Cause membership of one incident. A rule key always exists; operator and promoted model groupings override it. */
export interface FailureRecoveryCauseGroup {
  /** `c1:<20 hex>` (apps/web/src/lib/failure-incident-cause-key.ts). */
  key: string;
  source: 'rule' | 'model' | 'operator';
  /** decision_records.id for `model`; the audit event id for `operator`. */
  decisionId: string | null;
  /** Model only. */
  confidence: number | null;
  assignedAt: string;
  /** A newer causeKey this membership was merged into. */
  supersededBy?: string;
  /** The rule key when this membership was assigned: an override lapses once the rule key changes. */
  ruleKey?: string;
}

// ── Team embedding usage (GET /api/workspaces/[id]/knowledge-health `embeddingUsage`) ──

/** Whose key paid for embedding calls: buildd's platform key, the team's own provider key, nobody (a free/local model), or not recorded. */
export type EmbeddingBilledKey = 'buildd' | 'team' | 'none' | 'unknown';

/** Embedding usage over a window. Cost is an ESTIMATE from a built-in list-price table, never a billed figure. */
export interface EmbeddingUsageTotals {
  /** First UTC day in the window (`YYYY-MM-DD`); the window runs through today. */
  since: string;
  /** Input tokens: provider-reported where the API returns usage, else estimated. */
  tokens: number;
  /** The part of `tokens` that was estimated because the API reported no usage. */
  estimatedTokens: number;
  requests: number;
  vectors: number;
  /** Estimated USD for the priced tokens; null when tokens were spent and none of them is priced. Free providers count as 0. */
  estimatedCostUsd: number | null;
  /** Paid tokens on a model with no known price: not in `estimatedCostUsd`. */
  unpricedTokens: number;
}

/** One provider, key and model over the 30-day window. */
export interface EmbeddingUsageByModel {
  /** `voyage`, `openrouter`, `openai`, `litellm`, `local_runner`; null when not recorded. */
  embeddingProvider: string | null;
  billedKey: EmbeddingBilledKey;
  model: string;
  tokens: number;
  estimatedTokens: number;
  requests: number;
  vectors: number;
  /** USD per 1M tokens used for the estimate; null when the model is unpriced. */
  pricePer1MTokensUsd: number | null;
  estimatedCostUsd: number | null;
}

export interface TeamEmbeddingUsage {
  teamId: string;
  /** Always true: every cost here is an estimate. */
  estimate: true;
  windows: { '1d': EmbeddingUsageTotals; '7d': EmbeddingUsageTotals; '30d': EmbeddingUsageTotals };
  /** Last 30 days by provider, key and model, largest first. */
  byModel: EmbeddingUsageByModel[];
}

/** How a spec revision was approved, as recorded with the approval. `conversation` is approval by the owner's own message. */
export type SpecApprovedVia = 'dashboard' | 'mcp' | 'chat' | 'conversation' | 'check';

/** The link recorded on a revision approved in a conversation. */
export interface SpecApprovalConversationLink {
  conversationId: string;
  messageId: string;
  /** ISO time the owner's message was written. */
  messageAt: string;
}

/** POST /api/specs/[specId]/approve/conversation */
export interface ApproveSpecInConversationRequest {
  revision: number;
  expectedVersion: number;
  conversationId: string;
  messageId: string;
  /** Criterion id → short source reference within the conversation. */
  criterionSources?: Record<string, string>;
  overrideReason?: string;
  retire?: unknown;
}
