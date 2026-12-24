import { continuityEnabled, handleInbound, secretMatches } from '@/lib/scholar/continuity';
import { getRuntime } from '@/lib/scholar/runtime';
import { ghlPort } from '@/lib/scholar-ghl-port';

/*
 * Inbound email reply webhook. Off by default (SCHOLAR_EMAIL_CONTINUITY_ENABLED).
 * The caller must send the shared secret in the x-scholar-inbound-secret header.
 * If the server has no SCHOLAR_INBOUND_SECRET set, every call is rejected.
 * Payload: { from, subject, text, threadId } or { from, subject, text, to } where
 * "to" is a reply address that carries the thread id after a plus sign.
 * Files the reply on the same thread and prepares a draft for a person to review.
 * There is no send path. Message text is never logged.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BYTES = 64 * 1024;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}

export async function POST(request: Request): Promise<Response> {
  if (!continuityEnabled(process.env)) return json({ error: 'Not found.' }, 404);
  if (!secretMatches(request.headers.get('x-scholar-inbound-secret'), process.env.SCHOLAR_INBOUND_SECRET)) {
    return json({ error: 'Not authorized.' }, 401);
  }
  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return json({ error: 'Could not read the request.' }, 400);
  }
  if (new TextEncoder().encode(raw).length > MAX_BYTES) return json({ error: 'Request is too large.' }, 400);
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return json({ error: 'Send valid JSON.' }, 400);
  }
  try {
    const rt = getRuntime(process.env, ghlPort);
    const result = await handleInbound(payload, { store: rt.store, env: process.env, ghl: rt.ghl });
    return json(result.body, result.status);
  } catch {
    return json({ error: 'Something went wrong.' }, 500);
  }
}
