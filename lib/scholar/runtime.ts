/*
 * Wiring for the routes: which telemetry sink and which thread store to use. Both default to
 * "off". Tests swap them with setRuntimeForTests. There is no model and no CRM client here,
 * because no route has a use for one.
 * This file is identical in both site repos (see SHARED.sha256).
 */
import { NoopSink, runnerFromEnv, sinkFromEnv, type TelemetrySink } from './telemetry';
import { NoopThreadStore, SqlThreadStore, type ThreadStore } from './threads';

export interface Runtime {
  sink: TelemetrySink;
  store: ThreadStore;
}

let override: Partial<Runtime> | null = null;

export function setRuntimeForTests(next: Partial<Runtime> | null): void {
  override = next;
}

type Env = Record<string, string | undefined>;

export function getRuntime(env: Env = process.env): Runtime {
  let sink: TelemetrySink;
  try {
    sink = sinkFromEnv(env);
  } catch {
    sink = new NoopSink();
  }
  const run = runnerFromEnv(env);
  return { sink, store: run ? new SqlThreadStore(run) : new NoopThreadStore(), ...(override ?? {}) };
}
