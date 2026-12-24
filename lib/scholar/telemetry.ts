/*
 * Governed telemetry. Anonymous counts only: no message text, no reply text, no
 * IP, no user agent, no name, no email, no phone. If the database is not set up,
 * is set up wrong, is slow, or fails, every call here is a no-op and the chat
 * reply is not delayed, changed or failed.
 * The Neon call is plain fetch. It has not been run against a live database.
 * This file is identical in both site repos (see SHARED.sha256).
 */
import type { FallbackReason } from './engine';
import { normalizeApprovedPage } from './routes';
import type { Intent, ModelTier, PolicyAction, SiteId } from './types';

export const TELEMETRY_TIMEOUT_MS = 1500;

export interface SessionRecord {
  sessionId: string;
  site: SiteId;
  entryPage: string;
}
export interface AgentTurnRecord {
  sessionId: string;
  turnIndex: number;
  intent: Intent;
  action: PolicyAction;
  ruleId: string;
  mode: 'deterministic' | 'model';
  followUpResolved: boolean;
  guardBlocked: boolean;
  /** why a model reply was not used, from a fixed vocabulary. Null when none was dropped. */
  fallbackReason: FallbackReason | null;
  /** the model that was called last, or null when none was called */
  modelId: string | null;
  tier: ModelTier | null;
  /** time to the first token. Null when no model text arrived. */
  ttftMs: number | null;
  /** the whole model call when there was one, otherwise the whole turn */
  totalLatencyMs: number;
}
export type Outcome = 'resolved' | 'unresolved' | 'escalated' | 'lead_routed' | 'refused';
export interface OutcomeRecord {
  sessionId: string;
  intent: Intent;
  outcome: Outcome;
}
export interface GapRecord {
  site: SiteId;
  intent: Intent;
  /** from a fixed vocabulary, never visitor text */
  gapKey: string;
}
export interface TelemetrySink {
  /** Has to finish before a turn or an outcome is written: both rows point at the session row. */
  recordSession(r: SessionRecord): Promise<void>;
  recordTurn(r: AgentTurnRecord): Promise<void>;
  recordOutcome(r: OutcomeRecord): Promise<void>;
  recordGap(r: GapRecord): Promise<void>;
}

export class NoopSink implements TelemetrySink {
  async recordSession(): Promise<void> {}
  async recordTurn(): Promise<void> {}
  async recordOutcome(): Promise<void> {}
  async recordGap(): Promise<void> {}
}

export type SqlRunner = (query: string, params: unknown[]) => Promise<unknown[]>;

/** The SQL over HTTP address for a Neon connection string, or null if the string is not usable. */
export function neonEndpoint(databaseUrl: string | undefined): string | null {
  if (!databaseUrl || typeof databaseUrl !== 'string') return null;
  try {
    const u = new URL(databaseUrl.trim());
    if (u.protocol !== 'postgres:' && u.protocol !== 'postgresql:') return null;
    if (!u.hostname || !u.hostname.includes('.') || !u.username || !u.pathname || u.pathname === '/') return null;
    return `https://${u.hostname}/sql`;
  } catch {
    return null;
  }
}

export function neonRunner(databaseUrl: string | undefined, fetchImpl: typeof fetch = fetch, timeoutMs: number = TELEMETRY_TIMEOUT_MS): SqlRunner | null {
  const endpoint = neonEndpoint(databaseUrl);
  if (!endpoint || !databaseUrl) return null;
  return async (query, params) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(endpoint, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'content-type': 'application/json', 'neon-connection-string': databaseUrl.trim() },
        body: JSON.stringify({ query, params }),
      });
      if (!res.ok) throw new Error('telemetry write refused');
      const data = (await res.json()) as { rows?: unknown[] };
      return Array.isArray(data.rows) ? data.rows : [];
    } finally {
      clearTimeout(timer);
    }
  };
}

const ms = (n: number | null) => (n === null || !Number.isFinite(n) ? null : Math.min(2147483647, Math.max(0, Math.round(n))));

/** The SQL runner for this environment, or null when telemetry is off or DATABASE_URL is missing or unusable. */
export function runnerFromEnv(env: Record<string, string | undefined> = process.env, fetchImpl: typeof fetch = fetch): SqlRunner | null {
  return env.SCHOLAR_TELEMETRY_ENABLED === 'true' ? neonRunner(env.DATABASE_URL, fetchImpl) : null;
}

/**
 * Writes one agent_turns row, with time to first token and total latency. Gives false and
 * does nothing when there is no database. The session row must already exist.
 */
export async function recordAgentTurn(r: AgentTurnRecord, run: SqlRunner | null = runnerFromEnv()): Promise<boolean> {
  if (!run) return false;
  await run(
    'insert into agent_turns (session_id, turn_index, intent, action, rule_id, mode, follow_up_resolved, guard_blocked, fallback_reason, model_id, tier, ttft_ms, total_latency_ms) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)',
    [r.sessionId, r.turnIndex, r.intent, r.action, r.ruleId, r.mode, r.followUpResolved, r.guardBlocked, r.fallbackReason, r.modelId, r.tier, ms(r.ttftMs), ms(r.totalLatencyMs) ?? 0],
  );
  return true;
}

export class NeonHttpSink implements TelemetrySink {
  private readonly run: SqlRunner;
  constructor(run: SqlRunner) {
    this.run = run;
  }
  async recordSession(r: SessionRecord): Promise<void> {
    await this.run(
      'insert into agent_sessions (id, site, started_at, last_turn_at, turn_count, entry_page) values ($1, $2, now(), now(), 1, $3) on conflict (id) do update set last_turn_at = now(), turn_count = agent_sessions.turn_count + 1',
      [r.sessionId, r.site, normalizeApprovedPage(r.entryPage, r.site)],
    );
  }
  async recordTurn(r: AgentTurnRecord): Promise<void> {
    await recordAgentTurn(r, this.run);
  }
  async recordOutcome(r: OutcomeRecord): Promise<void> {
    await this.run('insert into intent_outcomes (session_id, intent, outcome) values ($1, $2, $3)', [r.sessionId, r.intent, r.outcome]);
  }
  async recordGap(r: GapRecord): Promise<void> {
    await this.run(
      "insert into knowledge_gaps (site, intent, gap_key, hits, first_seen, last_seen, status) values ($1, $2, $3, 1, now(), now(), 'open') on conflict (site, intent, gap_key) do update set hits = knowledge_gaps.hits + 1, last_seen = now()",
      [r.site, r.intent, r.gapKey],
    );
  }
}

type Env = Record<string, string | undefined>;

/** Off unless SCHOLAR_TELEMETRY_ENABLED is "true" and DATABASE_URL is a usable Neon string. */
export function sinkFromEnv(env: Env = process.env, fetchImpl: typeof fetch = fetch): TelemetrySink {
  const run = runnerFromEnv(env, fetchImpl);
  return run ? new NeonHttpSink(run) : new NoopSink();
}

export interface TurnEvents {
  session: SessionRecord;
  turn: AgentTurnRecord;
  outcome: OutcomeRecord;
  gap: GapRecord | null;
}

/**
 * Everything one chat turn writes, strictly in order: the session row first, then the turn
 * and the outcome that point at it. If the session write fails, those two are not tried.
 * The gap count stands on its own, so it is written either way.
 */
export async function recordTurnEvents(sink: TelemetrySink, e: TurnEvents): Promise<void> {
  try {
    await sink.recordSession(e.session);
    try {
      await sink.recordTurn(e.turn);
    } finally {
      await sink.recordOutcome(e.outcome);
    }
  } finally {
    if (e.gap) await sink.recordGap(e.gap);
  }
}

/**
 * Fire and forget. Never throws, never returns a promise the caller waits on.
 * The returned promise is only for tests; it always resolves.
 */
export function record(work: () => Promise<void>, timeoutMs: number = TELEMETRY_TIMEOUT_MS): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cap = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  let attempt: Promise<void>;
  try {
    attempt = Promise.resolve(work()).catch(() => undefined);
  } catch {
    attempt = Promise.resolve();
  }
  return Promise.race([attempt, cap]).then(() => {
    if (timer) clearTimeout(timer);
  });
}
