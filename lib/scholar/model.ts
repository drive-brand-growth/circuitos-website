/*
 * The call to a model, for offline trials only (see model-trial.ts). No route, page or
 * component may import this file. Off unless SCHOLAR_MODEL_ENABLED is "true" and there is a
 * key, and even then nothing a visitor types gets here. Any error, timeout or odd response
 * gives null. Plain fetch, no SDK, so the file can be identical in both site repos
 * (see SHARED.sha256).
 *
 * Model ids are "provider/model" names, which one gateway key can serve across
 * providers. The gateway must speak the common chat completions format, and its address has
 * no default: nothing is sent to an address nobody chose. With only an
 * ANTHROPIC_API_KEY, the "anthropic/" models are called directly and any other
 * provider is skipped, because that key cannot reach it.
 */
import type { ModelFn, ModelTier } from './types';

const DIRECT_ENDPOINT = 'https://api.anthropic.com/v1/messages';
export const MODEL_TIMEOUT_MS = 12000;
/** the first model gets this long, so a hanging one still leaves time for the fallback */
export const FIRST_ATTEMPT_MS = 7000;
const MAX_TOKENS = 500;
const MAX_REPLY_CHARS = 8000;

type Env = Record<string, string | undefined>;

/** Approved defaults. Each one can be changed with the environment variable of the same name. */
export const MODEL_DEFAULTS = Object.freeze({
  AGENT_SCHOLAR_MODEL: 'anthropic/claude-sonnet-5.6',
  AGENT_FAST_MODEL: 'anthropic/claude-haiku-4.5',
  AGENT_STRONG_MODEL: 'anthropic/claude-sonnet-5.6',
  AGENT_FALLBACK_MODEL: 'openai/gpt-6-luna',
});

export function modelIds(env: Env = process.env): Record<ModelTier, string> {
  const get = (key: keyof typeof MODEL_DEFAULTS) => env[key]?.trim() || MODEL_DEFAULTS[key];
  return { scholar: get('AGENT_SCHOLAR_MODEL'), fast: get('AGENT_FAST_MODEL'), strong: get('AGENT_STRONG_MODEL'), fallback: get('AGENT_FALLBACK_MODEL') };
}

interface Target {
  url: string;
  headers: Record<string, string>;
  body: (system: string, messages: unknown[]) => unknown;
}

function httpsUrl(raw: string | undefined): string | null {
  try {
    const u = new URL(raw?.trim() ?? '');
    return u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Where to send a call for this model, or null when the keys on this server cannot reach it. */
function targetFor(modelId: string, env: Env): Target | null {
  const gatewayKey = env.AGENT_GATEWAY_API_KEY?.trim();
  if (gatewayKey) {
    const url = httpsUrl(env.AGENT_GATEWAY_URL);
    if (!url) return null;
    return {
      url,
      headers: { authorization: `Bearer ${gatewayKey}` },
      body: (system, messages) => ({ model: modelId, max_tokens: MAX_TOKENS, stream: true, messages: [{ role: 'system', content: system }, ...messages] }),
    };
  }
  const directKey = env.ANTHROPIC_API_KEY?.trim();
  if (!directKey || (modelId.includes('/') && !modelId.startsWith('anthropic/'))) return null;
  // the direct API writes the version with a dash, for example 5-6 for 5.6
  const direct = modelId.replace(/^anthropic\//, '').replace(/(\d)\.(\d)/g, '$1-$2');
  return {
    url: DIRECT_ENDPOINT,
    headers: { 'x-api-key': directKey, 'anthropic-version': '2023-06-01' },
    body: (system, messages) => ({ model: direct, max_tokens: MAX_TOKENS, stream: true, system, messages }),
  };
}

type Chunk = { type?: string; delta?: { type?: string; text?: string; stop_reason?: string | null }; error?: unknown; choices?: Array<{ delta?: { content?: string | null }; finish_reason?: string | null }> };

/** Reads a server sent event stream in either format. Gives null unless the stream ended the way it should. */
async function readStream(res: Response, onFirstToken?: () => void): Promise<string | null> {
  if (!res.body) return null;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let finished = false;
  const line = (raw: string) => {
    if (!raw.startsWith('data:')) return;
    const data = raw.slice(5).trim();
    if (data === '[DONE]') {
      finished = true;
      return;
    }
    if (!data) return;
    const chunk = JSON.parse(data) as Chunk;
    if (chunk.error) throw new Error('model stream error');
    // a reply cut off at the length limit may have lost the words that made it true
    if (chunk.delta?.stop_reason === 'max_tokens' || chunk.choices?.[0]?.finish_reason === 'length') throw new Error('model reply cut off');
    if (chunk.type === 'message_stop' || chunk.choices?.[0]?.finish_reason) finished = true;
    const piece = chunk.type === 'content_block_delta' ? (chunk.delta?.type === 'text_delta' ? chunk.delta.text : '') : chunk.choices?.[0]?.delta?.content;
    if (typeof piece !== 'string' || !piece) return;
    if (!text) onFirstToken?.();
    text += piece;
    if (text.length > MAX_REPLY_CHARS) throw new Error('model reply too long');
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = done ? '' : lines.pop() ?? '';
      lines.forEach(line);
      if (done) break;
    }
  } catch (e) {
    await reader.cancel().catch(() => undefined);
    throw e;
  }
  return finished && text.trim() ? text : null;
}

/** Returns a model function, or null unless SCHOLAR_MODEL_ENABLED is "true" and the server has a key for one. */
export function modelFromEnv(env: Env = process.env, fetchImpl: typeof fetch = fetch): ModelFn | null {
  // Every model has a default, so a key that is on the server for something else must not turn this on.
  if (env.SCHOLAR_MODEL_ENABLED !== 'true') return null;
  const ids = modelIds(env);
  if (!targetFor(ids.scholar, env) && !targetFor(ids.fallback, env)) return null;

  return async ({ system, messages, signal, tier = 'scholar', onModel, onFirstToken }) => {
    const attempt = async (as: ModelTier, capMs: number | null): Promise<string | null> => {
      const target = targetFor(ids[as], env);
      if (!target || signal?.aborted) return null;
      const controller = new AbortController();
      const stop = () => controller.abort();
      signal?.addEventListener('abort', stop, { once: true });
      const timer = capMs === null ? undefined : setTimeout(stop, capMs);
      try {
        onModel?.({ modelId: ids[as], tier: as });
        const res = await fetchImpl(target.url, {
          method: 'POST',
          signal: controller.signal,
          headers: { 'content-type': 'application/json', ...target.headers },
          body: JSON.stringify(target.body(system, messages)),
        });
        if (!res.ok) {
          await res.body?.cancel().catch(() => undefined);
          return null;
        }
        return await readStream(res, onFirstToken);
      } catch {
        return null;
      } finally {
        if (timer) clearTimeout(timer);
        signal?.removeEventListener('abort', stop);
      }
    };
    return (await attempt(tier, FIRST_ATTEMPT_MS)) ?? (tier === 'fallback' || ids[tier] === ids.fallback ? null : attempt('fallback', null));
  };
}

export interface ModelCall {
  /** null when the model failed, timed out or said nothing */
  text: string | null;
  modelId: string | null;
  tier: ModelTier | null;
  /** time to the first piece of text from the model that answered, counted from the start of the call. Null when no text came. */
  ttftMs: number | null;
  totalLatencyMs: number;
}

/** Runs the model with a hard time cap and measures it. Never throws. */
export async function callWithTimeout(model: ModelFn, input: Parameters<ModelFn>[0], timeoutMs: number = MODEL_TIMEOUT_MS, now: () => number = Date.now): Promise<ModelCall> {
  const started = now();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let open = true;
  const seen: Pick<ModelCall, 'modelId' | 'tier' | 'ttftMs'> = { modelId: null, tier: input.tier ?? null, ttftMs: null };
  let text: string | null = null;
  try {
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve(null);
      }, timeoutMs);
    });
    const run = model({
      ...input,
      signal: controller.signal,
      onModel: (info) => {
        if (open) Object.assign(seen, info, { ttftMs: null });
      },
      onFirstToken: () => {
        if (open && seen.ttftMs === null) seen.ttftMs = Math.max(0, now() - started);
      },
    }).catch(() => null);
    const result = await Promise.race([run, timeout]);
    text = typeof result === 'string' && result.trim() ? result : null;
  } catch {
    text = null;
  } finally {
    open = false;
    if (timer) clearTimeout(timer);
  }
  return { ...seen, text, totalLatencyMs: Math.max(0, now() - started) };
}
