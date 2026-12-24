import { continuityEnabled } from '@/lib/scholar/continuity';
import { handleTurn, validateRequest } from '@/lib/scholar/engine';
import { getRuntime } from '@/lib/scholar/runtime';
import { record } from '@/lib/scholar/telemetry';
import { LIMITS, type ScholarResponse } from '@/lib/scholar/types';

/*
 * Scholar chat. Stateless: the browser holds the history, the server stores
 * nothing. Message text is never logged.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export async function POST(request: Request): Promise<Response> {
  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return json({ error: 'Could not read the request.' }, 400);
  }
  if (new TextEncoder().encode(raw).length > LIMITS.maxBodyBytes) return json({ error: 'Request is too large.' }, 400);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: 'Send valid JSON.' }, 400);
  }
  const checked = validateRequest(body);
  if (!checked.ok) return json({ error: checked.error }, 400);
  const req = checked.value;

  try {
    const rt = getRuntime(process.env);
    const { response, meta } = await handleTurn(req, { model: rt.model });

    // Telemetry is fire and forget. It is never awaited, so it cannot delay or fail the reply.
    if (req.sessionId) {
      const sessionId = req.sessionId;
      const { decision } = response;
      void record(() =>
        rt.sink.recordTurn({
          sessionId,
          site: req.site,
          entryPage: req.page ?? '/',
          turnIndex: meta.turnIndex,
          intent: decision.intent,
          action: decision.action,
          ruleId: decision.ruleId,
          mode: response.mode,
          followUpResolved: meta.followUpResolved,
          guardBlocked: meta.guardBlocked,
          latencyMs: meta.latencyMs,
        }),
      );
      void record(() => rt.sink.recordOutcome({ sessionId, intent: decision.intent, outcome: meta.outcome }));
      const gap = meta.gapKey;
      if (gap) void record(() => rt.sink.recordGap({ site: req.site, intent: decision.intent, gapKey: gap }));
    }

    const out: ScholarResponse = { ...response };
    if (continuityEnabled(process.env) && response.decision.intent === 'method' && response.decision.action === 'answer' && meta.state.answeredTurns >= 2) {
      out.offerEmail = true;
    }
    return json(out);
  } catch {
    return json({ error: 'Something went wrong. Please try again.' }, 500);
  }
}
