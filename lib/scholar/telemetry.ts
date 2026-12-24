/*
 * Governed telemetry. Anonymous counts only: no message text, no reply text, no
 * IP, no user agent, no name, no email, no phone. If the database is not set up,
 * is set up wrong, is slow, or fails, every call here is a no-op and the chat
 * reply is not delayed, changed or failed.
 * The Neon call is plain fetch. It has not been run against a live database.
 * This file is identical in both site repos (see SHARED.sha256).
 */
import type { Intent, PolicyAction, SiteId } from './types';

export const TELEMETRY_TIMEOUT_MS = 1500;

export interface TurnRecord {
  sessionId: string;
  site: SiteId;
  entryPage: string;
  turnIndex: number;
  intent: Intent;
  action: PolicyAction;
  ruleId: string;
  mode: 'deterministic' | 'model';
  followUpResolved: boolean;
  guardBlocked: boolean;
  latencyMs: number;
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
  recordTurn(r: TurnRecord): Promise<void>;
  recordOutcome(r: OutcomeRecord): Promise<void>;
  recordGap(r: GapRecord): Promise<void>;
}

export class NoopSink implements TelemetrySink {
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

const cleanPage = (page: string) => page.replace(/[^a-zA-Z0-9/_-]/g, '').slice(0, 100) || '/';

export class NeonHttpSink implements TelemetrySink {
  private readonly run: SqlRunner;
  constructor(run: SqlRunner) {
    this.run = run;
  }
  async recordTurn(r: TurnRecord): Promise<void> {
    await this.run(
      'insert into agent_sessions (id, site, started_at, last_turn_at, turn_count, entry_page) values ($1, $2, now(), now(), 1, $3) on conflict (id) do update set last_turn_at = now(), turn_count = agent_sessions.turn_count + 1',
      [r.sessionId, r.site, cleanPage(r.entryPage)],
    );
    await this.run(
      'insert into agent_turns (session_id, turn_index, intent, action, rule_id, mode, follow_up_resolved, guard_blocked, latency_ms) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
      [r.sessionId, r.turnIndex, r.intent, r.action, r.ruleId, r.mode, r.followUpResolved, r.guardBlocked, Math.round(r.latencyMs)],
    );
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
  if (env.SCHOLAR_TELEMETRY_ENABLED !== 'true') return new NoopSink();
  const run = neonRunner(env.DATABASE_URL, fetchImpl);
  return run ? new NeonHttpSink(run) : new NoopSink();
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
