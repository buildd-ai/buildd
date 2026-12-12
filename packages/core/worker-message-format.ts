/**
 * Worker→worker message envelope + rendering. No DB, no imports with side
 * effects: `mcp-tools.ts` reaches the queue over HTTP only and must not gain a
 * DB coupling to render a message.
 *
 * The queue itself lives in ./worker-messages.
 */

/**
 * Max messages held per recipient task. Oldest are dropped on overflow: a
 * blocked agent that has already been told three times does not need a fourth
 * copy more than it needs the newest one.
 */
export const WORKER_MESSAGE_CAP = 3;

export type WorkerMessageType =
  | 'path_released'
  | 'question'
  | 'answer';

export interface WorkerMessage {
  id: string;
  type: WorkerMessageType;
  fromTaskId: string;
  /**
   * The sending task's title, stamped at enqueue (see buildEnqueueContextSql)
   * so a follow-up's activity row can name the sender. Absent on envelopes
   * queued before it existed.
   */
  fromTaskTitle?: string;
  toTaskId?: string;
  fromWorkerId?: string | null;
  sentAt: string;
  hopCount: number;
  body: Record<string, unknown>;
}

export interface WorkerMessageInput {
  type: WorkerMessageType;
  fromTaskId: string;
  toTaskId?: string;
  fromWorkerId?: string | null;
  body: Record<string, unknown>;
  hopCount?: number;
}

/** Build a message envelope with a fresh id and timestamp. */
export function buildWorkerMessage(input: WorkerMessageInput): WorkerMessage {
  return {
    id: crypto.randomUUID(),
    type: input.type,
    fromTaskId: input.fromTaskId,
    ...(input.toTaskId ? { toTaskId: input.toTaskId } : {}),
    ...(input.fromWorkerId !== undefined ? { fromWorkerId: input.fromWorkerId } : {}),
    sentAt: new Date().toISOString(),
    hopCount: input.hopCount ?? 0,
    body: input.body,
  };
}

/**
 * A send_worker_message call an agent can paste and have succeed.
 *
 * The tool requires recipientTaskId, type and body; replyToMsgId lives INSIDE
 * body, not at the top level; and hopCount must be echoed or every hop stores
 * as 1 and the loop cap never trips. A recipe that omits any of those reads as
 * an instruction and fails schema validation.
 */
function replyRecipe(m: WorkerMessage, type: WorkerMessageType, text: string): string {
  return `send_worker_message({ recipientTaskId: "${m.fromTaskId}", type: "${type}", `
    + `body: { replyToMsgId: "${m.id}", text: "${text}" }, hopCount: ${m.hopCount ?? 0} })`;
}

export function formatWorkerMessages(messages: WorkerMessage[]): string {
  const seen = new Set<string>();
  return messages.filter(m => {
    if (!m.id) return true;
    if (seen.has(m.id)) return false;
    seen.add(m.id);
    return true;
  }).map(m => {
    // The title rides in the head as a JSON string so describeInjectedMessage
    // can read it back whatever characters it holds.
    const from = `from task ${m.fromTaskId}${m.fromTaskTitle ? ` ${JSON.stringify(m.fromTaskTitle)}` : ''}`;
    switch (m.type) {
      case 'path_released': {
        const paths = Array.isArray(m.body?.paths) ? (m.body.paths as string[]) : [];
        const pathList = paths.join(', ') || 'the paths you were blocked on';
        // The reason decides whether "rebase" is advice or a mistake: claims are
        // released when the holder goes terminal, which on the happy path is
        // BEFORE its PR merges, and also happens when a PR is closed unmerged or
        // a worker is reaped. Telling a waiter to rebase onto work that never
        // landed is worse than telling it nothing.
        const reason = typeof m.body?.reason === 'string' ? m.body.reason : null;
        const detail = reason === 'merged'
          ? 'merged into your base branch. Your base moved — rebase before you push.'
          : reason === 'pending_merge'
            ? 'are free to claim: the holding task finished and dropped its locks, but its PR has NOT merged yet. '
              + 'Your base has not moved — do NOT rebase, and expect a second path_released (reason: merged) when it lands.'
            : reason === 'abandoned'
              ? 'are free to claim: the holding task ended without merging (failed, closed unmerged, or expired). '
                + 'Nothing landed — do NOT rebase, and treat any of its work you were building on as absent.'
              : 'are free to claim. Release reason unknown — confirm whether the holding task\'s PR merged before you rebase.';
        return `**AGENT MESSAGE** (path_released, ${from}): ${pathList} ${detail}`;
      }
      case 'question': {
        const t = typeof m.body?.text === 'string' ? m.body.text : JSON.stringify(m.body);
        return `**AGENT MESSAGE** (question, ${from}): ${t}\n`
          + `If the answer changes what they do next, reply with exactly this call:\n`
          + replyRecipe(m, 'answer', '<your answer>');
      }
      case 'answer': {
        const t = typeof m.body?.text === 'string' ? m.body.text : JSON.stringify(m.body);
        // A person answering this session's own question (/respond's
        // interactive path), not another agent replying.
        if (m.body?.source === 'human') {
          const q = typeof m.body?.question === 'string' && m.body.question ? ` "${m.body.question}"` : '';
          return `**HUMAN ANSWER** to your question${q}: ${t}\nCarry on with this answer.`;
        }
        return `**AGENT MESSAGE** (answer, ${from}): ${t}`;
      }
      default:
        return `**AGENT MESSAGE** (${m.type}, ${from}): ${JSON.stringify(m.body)}`;
    }
  }).join('\n\n');
}

/** The marker every rendered worker→worker message starts with. */
export const AGENT_MESSAGE_MARKER = '**AGENT MESSAGE**';

const MAX_TITLE_IN_LABEL = 60;

/** "Path released by …", "Question from …": the kind, then the sender. */
function kindLabel(type: string, sender: string | null): string {
  if (type === 'path_released') return sender ? `Path released by ${sender}` : 'Path released';
  const kind = type.replace(/_/g, ' ');
  const Kind = kind.charAt(0).toUpperCase() + kind.slice(1);
  return sender ? `${Kind} from ${sender}` : Kind;
}

/**
 * Who an injected follow-up came from, for the activity label. Structural: a
 * message is another task's only when it starts with the marker
 * `formatWorkerMessages` writes; anything else is attributed to a person as
 * before. The label is the message's kind and the sending task's title
 * (Mission History R-10); the short id stands in only on an older envelope
 * that carries no title. No sender is inferred beyond the envelope.
 */
export function describeInjectedMessage(text: string): { source: 'agent' | 'user'; label: string } {
  if (text.startsWith(AGENT_MESSAGE_MARKER)) {
    const head = /^\*\*AGENT MESSAGE\*\* \(([a-z_]+)(?:, from task ([^,)\s"]+)(?: ("(?:[^"\\]|\\.)*"))?)?\)/.exec(text);
    if (!head) return { source: 'agent', label: 'Message from another task' };
    let title: string | null = null;
    if (head[3]) {
      try {
        const parsed = JSON.parse(head[3]);
        if (typeof parsed === 'string' && parsed.trim()) title = parsed.trim();
      } catch {
        // Unreadable title: fall back to the id below.
      }
    }
    if (title && title.length > MAX_TITLE_IN_LABEL) title = `${title.slice(0, MAX_TITLE_IN_LABEL)}...`;
    const sender = title ?? (head[2] ? `task ${head[2].slice(0, 8)}` : null);
    return { source: 'agent', label: kindLabel(head[1], sender) };
  }
  return { source: 'user', label: text.length > 30 ? `User: ${text.slice(0, 30)}...` : `User: ${text}` };
}
