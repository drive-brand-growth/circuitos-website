/*
 * Optional model call. Used only when the server has both a key and a model id
 * in its environment. Any error, timeout or odd response returns null and the
 * engine answers from the approved cards. Plain fetch, no SDK, so the file can
 * be identical in both site repos (see SHARED.sha256).
 */
import type { ModelFn } from './types';

const ENDPOINT = 'https://api.anthropic.com/v1/messages';
export const MODEL_TIMEOUT_MS = 12000;

type Env = Record<string, string | undefined>;

/** Returns a model function, or null when the server is not set up for one. */
export function modelFromEnv(env: Env = process.env, fetchImpl: typeof fetch = fetch): ModelFn | null {
  const key = env.ANTHROPIC_API_KEY;
  const model = env.SCHOLAR_MODEL;
  if (!key || !model) return null;
  return async ({ system, messages, signal }) => {
    try {
      const res = await fetchImpl(ENDPOINT, {
        method: 'POST',
        signal,
        headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model, max_tokens: 500, system, messages }),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { content?: Array<{ type?: string; text?: string }> };
      const text = (data.content ?? []).filter((b) => b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n');
      return text.trim() || null;
    } catch {
      return null;
    }
  };
}

/** Runs the model with a hard time cap. Never throws. */
export async function callWithTimeout(model: ModelFn, input: Parameters<ModelFn>[0], timeoutMs: number = MODEL_TIMEOUT_MS): Promise<string | null> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve(null);
      }, timeoutMs);
    });
    const result = await Promise.race([model({ ...input, signal: controller.signal }).catch(() => null), timeout]);
    return typeof result === 'string' && result.trim() ? result : null;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
