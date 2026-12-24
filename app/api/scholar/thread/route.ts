import { AdmissionError, clientKey, threadAdmission, tooMany, type Release } from '@/lib/scholar/admission';
import { continuityEnabled, startThread } from '@/lib/scholar/continuity';
import { validateRequest } from '@/lib/scholar/engine';
import { json, readJson } from '@/lib/scholar/http';
import { getRuntime } from '@/lib/scholar/runtime';
import { LIMITS } from '@/lib/scholar/types';

/*
 * Starts an email thread for a chat when the visitor leaves an email.
 * Off by default (SCHOLAR_EMAIL_CONTINUITY_ENABLED). Stores a pending thread and
 * a draft for a person to review. Nothing is sent. The email is never logged.
 * This route is public and the email is unverified, so it is not given a CRM
 * client at all. The reply says what really happened: persisted, crmSynced, dryRun.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  if (!continuityEnabled(process.env)) return json({ error: 'Not found.' }, 404);
  let release: Release | null = null;
  try {
    const client = clientKey(request);
    threadAdmission.checkRate(client);
    const read = await readJson(request, LIMITS.maxBodyBytes);
    if (!read.ok) return read.response;
    if (!read.value || typeof read.value !== 'object' || Array.isArray(read.value)) return json({ error: 'Send valid JSON.' }, 400);
    const body = read.value as Record<string, unknown>;
    const all = Array.isArray(body.messages) ? body.messages : [];
    let lastUser = -1;
    all.forEach((m, i) => {
      if (m && typeof m === 'object' && (m as { role?: unknown }).role === 'user') lastUser = i;
    });
    const checked = validateRequest({ site: body.site, messages: all.slice(0, lastUser + 1) });
    if (!checked.ok) return json({ error: checked.error }, 400);
    release = threadAdmission.enter(client);
    const rt = getRuntime(process.env);
    const result = await startThread({ site: checked.value.site, email: body.email, messages: checked.value.messages }, { store: rt.store, env: process.env, ghl: null });
    if (!result.ok) return json({ error: result.error }, 400);
    return json({
      ok: true,
      status: result.persisted ? 'pending_verification' : 'not_saved',
      ...(result.persisted ? { threadId: result.threadId } : {}),
      persisted: result.persisted,
      crmSynced: result.crmSynced,
      dryRun: result.dryRun,
    });
  } catch (e) {
    if (e instanceof AdmissionError) return tooMany(e);
    return json({ error: 'Something went wrong. Please try again.' }, 500);
  } finally {
    release?.();
  }
}
