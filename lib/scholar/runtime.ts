/*
 * Wiring for the routes: which model, sink, thread store and GHL client to use.
 * All of them default to "off". Tests swap them with setRuntimeForTests.
 * This file is identical in both site repos (see SHARED.sha256).
 */
import type { GhlPort } from './ghl-sync';
import { modelFromEnv } from './model';
import { NoopSink, neonRunner, sinkFromEnv, type TelemetrySink } from './telemetry';
import { NoopThreadStore, SqlThreadStore, type ThreadStore } from './threads';
import type { ModelFn } from './types';

export interface Runtime {
  model: ModelFn | null;
  sink: TelemetrySink;
  store: ThreadStore;
  ghl: GhlPort | null;
}

let override: Partial<Runtime> | null = null;
let memoryStore: ThreadStore | null = null;

export function setRuntimeForTests(next: Partial<Runtime> | null): void {
  override = next;
}

type Env = Record<string, string | undefined>;

export function getRuntime(env: Env = process.env, ghlFactory?: () => GhlPort | null): Runtime {
  let sink: TelemetrySink;
  let model: ModelFn | null;
  try {
    sink = sinkFromEnv(env);
  } catch {
    sink = new NoopSink();
  }
  try {
    model = modelFromEnv(env);
  } catch {
    model = null;
  }
  let store: ThreadStore;
  const run = env.SCHOLAR_TELEMETRY_ENABLED === 'true' ? neonRunner(env.DATABASE_URL) : null;
  if (run) store = new SqlThreadStore(run);
  else store = memoryStore ?? (memoryStore = new NoopThreadStore());
  let ghl: GhlPort | null = null;
  if (env.SCHOLAR_GHL_SYNC_ENABLED === 'true' && ghlFactory) {
    try {
      ghl = ghlFactory();
    } catch {
      ghl = null;
    }
  }
  return { model, sink, store, ghl, ...(override ?? {}) };
}
