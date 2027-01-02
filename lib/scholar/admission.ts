/*
 * Admission control for the chat route: a sliding window rate limit per client, and a cap
 * on requests in flight.
 *
 * The counts live in the memory of one server instance. It is not a limit across instances,
 * so a host level limit is still wanted in front of it. The client address is only used as a salted one way hash,
 * and the salt is random per process.
 * This file is identical in both site repos (see SHARED.sha256).
 */
import { createHmac, randomBytes } from 'node:crypto';
import { json } from './http';

export interface AdmissionLimits {
  windowMs: number;
  maxPerWindow: number;
  maxInFlight: number;
  maxInFlightPerClient: number;
  /** how many clients are remembered at once */
  maxClients: number;
}
export const CHAT_LIMITS: AdmissionLimits = Object.freeze({ windowMs: 60_000, maxPerWindow: 20, maxInFlight: 128, maxInFlightPerClient: 4, maxClients: 5000 });

export class AdmissionError extends Error {
  readonly status = 429;
  readonly retryAfterSeconds: number;
  constructor(retryAfterSeconds: number) {
    super('Too many requests right now. Please try again shortly.');
    this.name = 'AdmissionError';
    this.retryAfterSeconds = Math.max(1, Math.ceil(retryAfterSeconds));
  }
}

export type Release = () => void;
const BUSY_RETRY_SECONDS = 2;

export class Admission {
  private readonly limits: AdmissionLimits;
  private readonly now: () => number;
  private hits = new Map<string, number[]>();
  private perClient = new Map<string, number>();
  private inFlight = 0;

  constructor(limits: AdmissionLimits = CHAT_LIMITS, now: () => number = Date.now) {
    this.limits = limits;
    this.now = now;
  }

  /** Counts this request against the client's window. Throws when the window is full. */
  checkRate(client: string): void {
    const t = this.now();
    const { windowMs, maxPerWindow, maxClients } = this.limits;
    const recent = (this.hits.get(client) ?? []).filter((x) => x > t - windowMs);
    // taken out and put back, so the map stays ordered from least to most recently seen
    this.hits.delete(client);
    if (recent.length >= maxPerWindow) {
      this.hits.set(client, recent);
      throw new AdmissionError((recent[0] + windowMs - t) / 1000);
    }
    recent.push(t);
    this.hits.set(client, recent);
    for (const [key, times] of Array.from(this.hits)) {
      if (this.hits.size <= maxClients && times[times.length - 1] > t - windowMs) break;
      this.hits.delete(key);
    }
  }

  /** Takes a request slot. Throws when none is free. Call the result in a finally block. */
  enter(client: string): Release {
    const mine = this.perClient.get(client) ?? 0;
    if (this.inFlight >= this.limits.maxInFlight || mine >= this.limits.maxInFlightPerClient) throw new AdmissionError(BUSY_RETRY_SECONDS);
    this.inFlight++;
    this.perClient.set(client, mine + 1);
    return once(() => {
      this.inFlight--;
      const left = (this.perClient.get(client) ?? 1) - 1;
      if (left > 0) this.perClient.set(client, left);
      else this.perClient.delete(client);
    });
  }

  usage(): { inFlight: number; clients: number } {
    return { inFlight: this.inFlight, clients: this.hits.size };
  }
}

function once(fn: () => void): Release {
  let done = false;
  return () => {
    if (done) return;
    done = true;
    fn();
  };
}

const SALT = randomBytes(32);

type Env = Record<string, string | undefined>;

/**
 * A one way key for the caller. Only a header the host itself sets is believed, because a
 * caller can send any header it likes. Callers with no known address share one key.
 */
export function clientKey(request: Request, env: Env = process.env): string {
  const h = request.headers;
  const lastHop = (v: string | null) => v?.split(',').pop()?.trim() || null;
  const address = env.VERCEL
    ? lastHop(h.get('x-vercel-forwarded-for')) ?? h.get('x-real-ip')?.trim()
    : env.FLY_APP_NAME
      ? h.get('fly-client-ip')?.trim()
      : lastHop(h.get('x-forwarded-for'));
  return createHmac('sha256', SALT).update(address || 'unknown').digest('hex').slice(0, 32);
}

export function tooMany(e: AdmissionError): Response {
  return json({ error: e.message }, e.status, { 'retry-after': String(e.retryAfterSeconds) });
}

export const chatAdmission = new Admission(CHAT_LIMITS);
