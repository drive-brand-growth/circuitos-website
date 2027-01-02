import { AdmissionError, chatAdmission, clientKey, tooMany, type Release } from '@/lib/scholar/admission';
import { handleTurn, validateRequest } from '@/lib/scholar/engine';
import { json, readJson } from '@/lib/scholar/http';
import { normalizeApprovedPage } from '@/lib/scholar/routes';
import { getRuntime } from '@/lib/scholar/runtime';
import { record, recordTurnEvents } from '@/lib/scholar/telemetry';
import { LIMITS } from '@/lib/scholar/types';
import { chatIsOpen } from '@/lib/scholar-site';

/*
 * Scholar chat. Answers only from approved cards and fixed replies, whatever the model
 * switches say: no model code is loaded here, and nothing a visitor types leaves the server.
 * Stateless: the browser holds the history. Message text is never stored and never logged.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  if (!chatIsOpen()) return json({ error: 'Not found.' }, 404);
  let release: Release | null = null;
  try {
    const client = clientKey(request);
    chatAdmission.checkRate(client);
    // one slot for the whole request. A slow sender holds it no longer than the deadline on the body.
    release = chatAdmission.enter(client);
    const read = await readJson(request, LIMITS.maxBodyBytes);
    if (!read.ok) return read.response;
    const checked = validateRequest(read.value);
    if (!checked.ok) return json({ error: checked.error }, 400);
    const req = checked.value;
    const { response, meta } = handleTurn(req);

    // Telemetry runs next to the reply on a budget of its own, so it cannot delay or fail the reply.
    if (req.sessionId) {
      const sessionId = req.sessionId;
      const { intent, action, ruleId } = response.decision;
      const { sink } = getRuntime(process.env);
      void record((signal) =>
        recordTurnEvents(
          sink,
          {
            session: { sessionId, site: req.site, entryPage: normalizeApprovedPage(req.page, req.site) },
            turn: { sessionId, turnIndex: meta.turnIndex, intent, action, ruleId, mode: response.mode, followUpResolved: meta.followUpResolved, guardBlocked: meta.guardBlocked, fallbackReason: null, modelId: null, tier: null, ttftMs: null, totalLatencyMs: meta.latencyMs },
            outcome: { sessionId, intent, outcome: meta.outcome },
            gap: meta.gapKey ? { site: req.site, intent, gapKey: meta.gapKey } : null,
          },
          signal,
        ),
      );
    }
    return json(response);
  } catch (e) {
    if (e instanceof AdmissionError) return tooMany(e);
    return json({ error: 'Something went wrong. Please try again.' }, 500);
  } finally {
    release?.();
  }
}
