import { AdmissionError, chatAdmission, clientKey, tooMany, type Release } from '@/lib/scholar/admission';
import { continuityEnabled } from '@/lib/scholar/continuity';
import { handleTurn, validateRequest } from '@/lib/scholar/engine';
import { json, readJson } from '@/lib/scholar/http';
import { normalizeApprovedPage } from '@/lib/scholar/routes';
import { getRuntime } from '@/lib/scholar/runtime';
import { record, recordTurnEvents } from '@/lib/scholar/telemetry';
import { LIMITS, type ScholarResponse } from '@/lib/scholar/types';

/*
 * Scholar chat. Stateless: the browser holds the history, the server stores
 * nothing. Message text is never logged.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  let release: Release | null = null;
  try {
    const client = clientKey(request);
    chatAdmission.checkRate(client);
    const read = await readJson(request, LIMITS.maxBodyBytes);
    if (!read.ok) return read.response;
    const checked = validateRequest(read.value);
    if (!checked.ok) return json({ error: checked.error }, 400);
    // taken after the body is in, so a slow sender cannot sit on a slot
    release = chatAdmission.enter(client);

    const req = { ...checked.value, page: normalizeApprovedPage(checked.value.page, checked.value.site) };
    const rt = getRuntime(process.env);
    const { response, meta } = await handleTurn(req, { model: rt.model, admitModel: () => chatAdmission.enterModel() });

    // Telemetry is one ordered chain and the reply does not wait for it, so it cannot delay or fail the reply.
    if (req.sessionId) {
      const sessionId = req.sessionId;
      const { decision } = response;
      void record(() =>
        recordTurnEvents(rt.sink, {
          session: { sessionId, site: req.site, entryPage: req.page },
          turn: {
            sessionId,
            turnIndex: meta.turnIndex,
            intent: decision.intent,
            action: decision.action,
            ruleId: decision.ruleId,
            mode: response.mode,
            followUpResolved: meta.followUpResolved,
            guardBlocked: meta.guardBlocked,
            fallbackReason: meta.fallbackReason,
            modelId: meta.modelId,
            tier: meta.tier,
            ttftMs: meta.ttftMs,
            totalLatencyMs: meta.modelLatencyMs ?? meta.latencyMs,
          },
          outcome: { sessionId, intent: decision.intent, outcome: meta.outcome },
          gap: meta.gapKey ? { site: req.site, intent: decision.intent, gapKey: meta.gapKey } : null,
        }),
      );
    }

    const out: ScholarResponse = { ...response };
    if (continuityEnabled(process.env) && response.decision.intent === 'method' && response.decision.action === 'answer' && meta.state.answeredTurns >= 2) {
      out.offerEmail = true;
    }
    return json(out);
  } catch (e) {
    if (e instanceof AdmissionError) return tooMany(e);
    return json({ error: 'Something went wrong. Please try again.' }, 500);
  } finally {
    release?.();
  }
}
