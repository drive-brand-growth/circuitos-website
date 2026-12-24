/*
 * Request reading with a hard byte limit, and the JSON reply helper. All Scholar routes
 * read their body through here. None of them calls request.text().
 * This file is identical in both site repos (see SHARED.sha256).
 */

export class PayloadTooLargeError extends Error {
  readonly status = 413;
  constructor() {
    super('Request is too large.');
    this.name = 'PayloadTooLargeError';
  }
}

/** Reads the body piece by piece and stops the moment it passes maxBytes. A Content-Length over the limit is turned away unread. */
export async function readBoundedText(request: Request, maxBytes: number): Promise<string> {
  const declared = request.headers.get('content-length');
  if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared) > maxBytes) {
    await request.body?.cancel().catch(() => undefined);
    throw new PayloadTooLargeError();
  }
  const reader = request.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    bytes += value.byteLength;
    if (bytes > maxBytes) {
      // not awaited: a sender that never lets go must not hold up the refusal
      void reader.cancel().catch(() => undefined);
      throw new PayloadTooLargeError();
    }
    text += decoder.decode(value, { stream: true });
  }
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
}

/** Reads and parses a JSON body, or gives the error response to send back. */
export async function readJson(request: Request, maxBytes: number): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  let raw: string;
  try {
    raw = await readBoundedText(request, maxBytes);
  } catch (e) {
    if (e instanceof PayloadTooLargeError) return { ok: false, response: json({ error: e.message }, e.status) };
    return { ok: false, response: json({ error: 'Could not read the request.' }, 400) };
  }
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return { ok: false, response: json({ error: 'Send valid JSON.' }, 400) };
  }
}
