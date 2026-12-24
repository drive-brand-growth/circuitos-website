import { continuityEnabled, handleInbound, secretMatches } from '@/lib/scholar/continuity';
import { json, readJson } from '@/lib/scholar/http';
import { getRuntime } from '@/lib/scholar/runtime';
import { ghlPort } from '@/lib/scholar-ghl-port';

/*
 * Inbound email reply webhook. Off by default (SCHOLAR_EMAIL_CONTINUITY_ENABLED).
 * The caller must send the shared secret in the x-scholar-inbound-secret header.
 * If the server has no SCHOLAR_INBOUND_SECRET set, every call is rejected.
 * Payload: { eventId, from, verifiedSender, subject, text } plus threadId, or "to",
 * a reply address that carries the thread id after a plus sign. verifiedSender is the
 * address the provider verified. It may come in the x-scholar-verified-sender header.
 * Without it, or when it is not the from address, the call is rejected.
 * Files the reply on the same thread and prepares a draft for a person to review.
 * There is no send path. Message text is never logged.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BYTES = 64 * 1024;

export async function POST(request: Request): Promise<Response> {
  if (!continuityEnabled(process.env)) return json({ error: 'Not found.' }, 404);
  if (!secretMatches(request.headers.get('x-scholar-inbound-secret'), process.env.SCHOLAR_INBOUND_SECRET)) {
    return json({ error: 'Not authorized.' }, 401);
  }
  const read = await readJson(request, MAX_BYTES);
  if (!read.ok) return read.response;
  try {
    const rt = getRuntime(process.env, ghlPort);
    const result = await handleInbound(read.value, { store: rt.store, env: process.env, ghl: rt.ghl, verifiedHeader: request.headers.get('x-scholar-verified-sender') });
    return json(result.body, result.status);
  } catch {
    return json({ error: 'Something went wrong.' }, 500);
  }
}
