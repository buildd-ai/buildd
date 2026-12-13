/**
 * Policy tokens: the only credential this service knows.
 *
 * A token authorises `resolve` and `outcomes`, nothing else. It is not a
 * buildd key, is never exchanged for one, and there are no provider secrets
 * behind it to export. Rotation: the ring holds `id:token` pairs, so a new
 * token goes in beside the old one before the old one is removed.
 *
 * Two places hold tokens, and both count:
 *   - `POLICY_TOKENS`, the ring `id:token[,id:token]`;
 *   - one secret per consumer, `POLICY_TOKEN_<ID>` (id `LOCAL_AGENTS` →
 *     `local-agents`), whose value is the bare token.
 * Worker secrets are write-only, so adding a consumer to the ring means
 * knowing every other consumer's token. A per-consumer secret is added,
 * rotated or deleted on its own (`wrangler secret put POLICY_TOKEN_<ID>`).
 */

import { PROVIDER_KEY_PATTERN } from '@buildd/ai-kit/policy';

export interface PolicyToken {
  id: string;
  token: string;
}

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/;
/** A policy token must be long enough to be a secret. */
export const MIN_TOKEN_LENGTH = 24;

/**
 * `id:token[,id:token]`. A malformed entry voids the whole ring: fail closed, never half-configured.
 * One id may hold two tokens while it rotates (new beside old, then old removed).
 */
export function parseTokenRing(raw: string | undefined): PolicyToken[] {
  if (!raw || !raw.trim()) return [];
  const out: PolicyToken[] = [];
  for (const part of raw.split(',')) {
    const at = part.indexOf(':');
    const id = part.slice(0, at).trim();
    const token = part.slice(at + 1).trim();
    if (at < 1 || !ID_RE.test(id) || token.length < MIN_TOKEN_LENGTH) return [];
    out.push({ id, token });
  }
  return out;
}

/** A per-consumer secret's name: `POLICY_TOKEN_` + words of `[A-Z0-9]` joined by single `_`, ≤32 characters. */
export const CONSUMER_TOKEN_KEY = /^POLICY_TOKEN_((?=[A-Z0-9_]{1,32}$)[A-Z0-9]+(?:_[A-Z0-9]+)*)$/;

/** A consumer secret's value that can be a secret: long enough, no separators, not a pasted provider key. */
function usableToken(token: string): boolean {
  return token.length >= MIN_TOKEN_LENGTH && !/[\s,]/.test(token) && !PROVIDER_KEY_PATTERN.test(token);
}

/** Ids compare case-insensitively with `_` as `-`, so `LOCAL_AGENTS` and `local-agents` are one consumer. */
const sameId = (a: string, b: string) => a.toLowerCase().replace(/_/g, '-') === b.toLowerCase().replace(/_/g, '-');

/**
 * Every `POLICY_TOKEN_<ID>` secret in `env`. A name or value that cannot be
 * one (lowercase, `__`, too long; short, a separator, a provider key) is
 * rejected: that consumer fails closed, and its env name is reported.
 */
export function consumerTokens(env: Record<string, unknown>): { tokens: PolicyToken[]; rejected: string[] } {
  const tokens: PolicyToken[] = [];
  const rejected: string[] = [];
  for (const [key, value] of Object.entries(env)) {
    if (!key.startsWith('POLICY_TOKEN_')) continue;
    const m = CONSUMER_TOKEN_KEY.exec(key);
    const token = typeof value === 'string' ? value.trim() : '';
    if (!m || !usableToken(token)) { rejected.push(key); continue; }
    tokens.push({ id: m[1]!.toLowerCase().replace(/_/g, '-'), token });
  }
  tokens.sort((a, b) => a.id.localeCompare(b.id));
  return { tokens, rejected: rejected.sort() };
}

export interface TokenRingState {
  tokens: PolicyToken[];
  /** POLICY_TOKENS was set but malformed, so none of its entries count. */
  ringVoid: boolean;
  /** Consumer secrets not used (env names only): malformed, or an id or token value the ring already has. */
  skipped: string[];
}

/**
 * The ring (void if malformed) plus the per-consumer secrets. A consumer
 * secret whose id (compared as `sameId`) or token value the ring already has
 * is skipped, so a log's tokenId names one consumer. Empty: no `/v1` route
 * is served.
 */
export function tokenRing(env: { POLICY_TOKENS?: string } & Record<string, unknown>): TokenRingState {
  const ring = parseTokenRing(env.POLICY_TOKENS);
  const ringVoid = !!env.POLICY_TOKENS?.trim() && ring.length === 0;
  const tokens = [...ring];
  const consumers = consumerTokens(env);
  const skipped = [...consumers.rejected];
  for (const c of consumers.tokens) {
    if (tokens.some((t) => sameId(t.id, c.id) || t.token === c.token)) skipped.push(`POLICY_TOKEN_${c.id.toUpperCase().replace(/-/g, '_')}`);
    else tokens.push(c);
  }
  return { tokens, ringVoid, skipped: skipped.sort() };
}

/**
 * What to say about the configuration, once per isolate per distinct state:
 * a void ring or skipped consumer secrets, content-free. Null when there is
 * nothing to say or it was already said.
 */
let lastConfigNote = '';
export function configNote(state: TokenRingState): Record<string, unknown> | null {
  if (!state.ringVoid && state.skipped.length === 0) return null;
  const note = { event: 'policy.config', ringVoid: state.ringVoid, skipped: state.skipped, tokens: state.tokens.length };
  const key = JSON.stringify(note);
  if (key === lastConfigNote) return null;
  lastConfigNote = key;
  return note;
}

async function digest(s: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
}

/** Compares fixed-length digests in constant time, so timing reveals nothing about a token. */
export async function authenticate(header: string | null, ring: readonly PolicyToken[]): Promise<PolicyToken | null> {
  const m = /^Bearer\s+(\S+)$/i.exec(header ?? '');
  if (!m) return null;
  const presented = await digest(m[1]!);
  let found: PolicyToken | null = null;
  for (const entry of ring) {
    const want = await digest(entry.token);
    let diff = 0;
    for (let i = 0; i < want.length; i++) diff |= want[i]! ^ presented[i]!;
    if (diff === 0 && found === null) found = entry;
  }
  return found;
}
