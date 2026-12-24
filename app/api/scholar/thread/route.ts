import { continuityEnabled, startThread } from '@/lib/scholar/continuity';
import { validateRequest } from '@/lib/scholar/engine';
import { getRuntime } from '@/lib/scholar/runtime';
import { LIMITS } from '@/lib/scholar/types';
import { ghlPort } from '@/lib/scholar-ghl-port';

/*
 * Starts an email thread for a chat when the visitor leaves an email.
 * Off by default (SCHOLAR_EMAIL_CONTINUITY_ENABLED). Stores a draft for a
 * person to review. Nothing is sent. The email is never logged.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}

export async function POST(request: Request): Promise<Response> {
  if (!continuityEnabled(process.env)) return json({ error: 'Not found.' }, 404);
  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return json({ error: 'Could not read the request.' }, 400);
  }
  if (new TextEncoder().encode(raw).length > LIMITS.maxBodyBytes) return json({ error: 'Request is too large.' }, 400);
  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('shape');
    body = parsed;
  } catch {
    return json({ error: 'Send valid JSON.' }, 400);
  }
  const all = Array.isArray(body.messages) ? body.messages : [];
  let lastUser = -1;
  all.forEach((m, i) => {
    if (m && typeof m === 'object' && (m as { role?: unknown }).role === 'user') lastUser = i;
  });
  const checked = validateRequest({ site: body.site, messages: all.slice(0, lastUser + 1) });
  if (!checked.ok) return json({ error: checked.error }, 400);
  try {
    const rt = getRuntime(process.env, ghlPort);
    const result = await startThread({ site: checked.value.site, email: body.email, messages: checked.value.messages }, { store: rt.store, env: process.env, ghl: rt.ghl });
    if (!result.ok) return json({ error: result.error }, 400);
    return json({ ok: true, threadId: result.threadId, dryRun: true });
  } catch {
    return json({ error: 'Something went wrong. Please try again.' }, 500);
  }
}
