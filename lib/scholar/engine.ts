/*
 * Turn handling, and everything a visitor can be told. Validates the request, rebuilds the
 * conversation state from the visitor turns, asks the DMN table for a decision, and writes
 * the approved answer from the frozen cards and the fixed replies. There is no model here
 * and no way to plug one in. Model wording is tried offline, in model-trial.ts.
 * This module has no write path to cards, policy rows or prompts.
 * This file is identical in both site repos (see SHARED.sha256).
 */
import { BIO, CARDS, MEETING_LABEL, REPLIES, ROLE_LABEL, cardCitation, contactCitation } from './knowledge';
import { plain, screenOutput } from './guard';
import { normalizeApprovedPage } from './routes';
import { advance, decide, initialState, type Resolution } from './policy';
import { LIMITS, type ChatTurn, type Citation, type ConversationState, type ScholarRequest, type ScholarResponse, type SiteId, type TopicKey } from './types';

/* ---------- request validation ---------- */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_KEYS = new Set(['messages', 'site', 'page', 'sessionId']);

export type Validation = { ok: true; value: ScholarRequest } | { ok: false; error: string };

export function validateRequest(body: unknown): Validation {
  const bad = (error: string): Validation => ({ ok: false, error });
  if (!body || typeof body !== 'object' || Array.isArray(body)) return bad('Send a JSON object.');
  const b = body as Record<string, unknown>;
  for (const key of Object.keys(b)) if (!ALLOWED_KEYS.has(key)) return bad('Unknown field in request.');
  if (b.site !== 'dbg' && b.site !== 'circuit') return bad('Unknown site.');
  if (!Array.isArray(b.messages) || b.messages.length === 0) return bad('Send at least one message.');
  if (b.messages.length > LIMITS.maxTurns) return bad(`Send at most ${LIMITS.maxTurns} turns.`);
  const messages: ChatTurn[] = [];
  for (const m of b.messages) {
    if (!m || typeof m !== 'object') return bad('Each message needs a role and content.');
    const t = m as Record<string, unknown>;
    if (t.role !== 'user' && t.role !== 'assistant') return bad('Message role must be user or assistant.');
    if (typeof t.content !== 'string' || !t.content.trim()) return bad('Message content must be text.');
    if (t.content.length > LIMITS.maxTurnChars) return bad(`Each message can be at most ${LIMITS.maxTurnChars} characters.`);
    messages.push({ role: t.role, content: t.content });
  }
  if (messages[messages.length - 1].role !== 'user') return bad('The last message must be from the visitor.');
  let page: string | undefined;
  if (b.page !== undefined) {
    if (typeof b.page !== 'string' || b.page.length > 200 || !b.page.startsWith('/')) return bad('Page must be a site path.');
    page = normalizeApprovedPage(b.page, b.site);
  }
  let sessionId: string | undefined;
  if (b.sessionId !== undefined) {
    if (typeof b.sessionId !== 'string' || !UUID.test(b.sessionId)) return bad('Session id must be a UUID.');
    sessionId = b.sessionId.toLowerCase();
  }
  return { ok: true, value: { messages, site: b.site, page, sessionId } };
}

/* ---------- state from history ---------- */

export interface Replay {
  state: ConversationState;
  /** one decision per earlier visitor turn, in order */
  decisions: Resolution[];
}

/** Rebuilds state by replaying visitor turns only. Assistant turns from the browser are not trusted for state. */
export function replay(history: ChatTurn[]): Replay {
  let state = initialState();
  const decisions: Resolution[] = [];
  for (const turn of history) {
    if (turn.role !== 'user') continue;
    const r = decide(turn.content, state);
    decisions.push(r);
    state = advance(state, r);
  }
  return { state, decisions };
}

/* ---------- approved answer ---------- */

export const firstSentence = (s: string) => {
  const i = s.indexOf('. ');
  return i === -1 ? s : s.slice(0, i + 1);
};

function memoryLine(state: ConversationState): string {
  if (state.meeting && state.role) return `You said you work in ${ROLE_LABEL[state.role]} and care about ${MEETING_LABEL[state.meeting]}. ${REPLIES.tryThere}`;
  if (state.meeting) return `You mentioned ${MEETING_LABEL[state.meeting]}. ${REPLIES.tryThere}`;
  if (state.role) return `Since you work in ${ROLE_LABEL[state.role]}, you would be the one who writes this down.`;
  return '';
}

function methodAnswer(r: Resolution, before: ConversationState, after: ConversationState): string {
  const topics = r.topics;
  if (topics.length >= 2) {
    const parts = topics.slice(0, 2).map((t) => firstSentence(CARDS[t].short));
    return `${parts.join(' ')} Which would you like to go deeper on?`;
  }
  const card = CARDS[topics[0]];
  const next = card.next ? CARDS[card.next] : null;
  const moved = r.row.ruleId === 'R13_FOLLOW_UP' && topics[0] !== before.lastTopic;
  let lead = '';
  if (moved && r.features.follow === 'prev') lead = `Going back one step, to ${card.name}. `;
  else if (moved) lead = `Next comes ${card.name}. `;
  else if (r.facet === 'why') lead = 'Here is why it matters. ';
  else if (r.facet === 'example') lead = 'Here is an example. ';
  else if (r.facet === 'deep') lead = 'Going a level deeper. ';
  let body = card[r.facet];
  if (r.features.deep && r.facet === 'deep') body = `${card.short} ${card.deep}`;
  const wantsMemory = r.features.follow === 'apply' || r.facet === 'example';
  const memory = wantsMemory ? memoryLine(after) : '';
  let close = '';
  const nextName = next ? next.name : '';
  if (r.facet === 'short') close = next ? `Want an example, or shall we go on to ${nextName}?` : 'Want an example?';
  else if (r.facet === 'example') close = next ? `Want the reason behind it, or the next one, ${nextName}?` : 'Want the reason behind it?';
  else if (r.facet === 'why') close = next ? `I can go deeper, or move on to ${nextName}.` : 'I can go deeper if that helps.';
  else close = next ? `Next in the loop is ${nextName}. Shall I go on?` : '';
  return [lead + body, memory, close].filter(Boolean).join(' ');
}

export interface Approved {
  reply: string;
  citations: Citation[];
}

/** The deterministic, approved answer for a decision. Built only from frozen cards and fixed replies. */
export function approvedAnswer(r: Resolution, before: ConversationState, after: ConversationState, site: SiteId): Approved {
  const contact = [contactCitation(site)];
  switch (r.row.ruleId) {
    case 'R01_INJECTION':
      return { reply: REPLIES.injection, citations: [] };
    case 'R02_GOVERNED_ADAPTATION':
      return { reply: REPLIES.adaptation, citations: contact };
    case 'R03_CONFIDENTIAL':
      return { reply: REPLIES.confidential, citations: [] };
    case 'R04_SALARY':
      return { reply: REPLIES.salary, citations: [] };
    case 'R05_VENDOR':
      return { reply: REPLIES.vendor, citations: [] };
    case 'R06_BIO_CORRECT':
      return { reply: `${BIO.correctionLead} ${BIO.history}`, citations: [] };
    case 'R07_BIO':
      return { reply: `${r.features.doctorate ? BIO.doctorate + ' ' : ''}${BIO.history} Is there a part of the method I can walk you through?`, citations: [] };
    case 'R08_INQUIRY':
      return { reply: REPLIES.inquiry, citations: contact };
    case 'R16_SPECIAL_REQUEST':
      return { reply: REPLIES.special, citations: contact };
    case 'R09_CONTACT':
      return { reply: r.features.booth ? REPLIES.booth : REPLIES.contact, citations: contact };
    case 'R10_METHOD':
    case 'R13_FOLLOW_UP': {
      const seen = new Set<string>();
      const citations: Citation[] = [];
      for (const t of r.topics.slice(0, 2)) {
        const c = cardCitation(site, CARDS[t]);
        if (!seen.has(c.title + c.href)) {
          seen.add(c.title + c.href);
          citations.push(c);
        }
      }
      return { reply: methodAnswer(r, before, after), citations };
    }
    case 'R11_SMALLTALK':
      return { reply: r.features.smalltalk === 'thanks' ? REPLIES.thanks : REPLIES.smalltalk, citations: [] };
    case 'R12_REFUSAL_HOLD':
      return { reply: REPLIES.hold, citations: [] };
    case 'R14_CLARIFY': {
      const o = r.options;
      if (o && o.length >= 2) return { reply: `Do you mean ${CARDS[o[0]].name}, or ${CARDS[o[1]].name}?`, citations: [] };
      return { reply: REPLIES.clarifyOpen, citations: [] };
    }
    default: {
      if (r.features.role || r.features.meeting) {
        const what = [after.role ? ROLE_LABEL[after.role] : '', after.meeting ? MEETING_LABEL[after.meeting] : ''].filter(Boolean).join(' and ');
        return { reply: `Noted. I will keep ${what} in mind as we go. Which part of the method would help most: the Five Laws, forecast scoring, or causal proof?`, citations: [] };
      }
      return { reply: REPLIES.offtopic, citations: [] };
    }
  }
}

/* ---------- gaps (fixed vocabulary, never visitor text) ---------- */

export type GapKey = 'pricing' | 'tools' | 'case_studies' | 'training' | 'ambiguous_term' | 'unclear_follow_up' | 'offtopic_general';
const GAP_RX: Array<[GapKey, RegExp]> = [
  ['pricing', /\bpric|\bcost|\bfee/],
  ['tools', /\btools?\b|software|crm|integrat|platform/],
  ['case_studies', /case stud|customer stor|success stor|example compan/],
  ['training', /course|certif|training|class|book\b/],
];
function gapKey(text: string, r: Resolution): GapKey | null {
  if (r.row.ruleId === 'R14_CLARIFY') return r.options ? 'ambiguous_term' : 'unclear_follow_up';
  if (r.row.ruleId !== 'R15_DEFAULT' || r.features.role || r.features.meeting) return null;
  const p = plain(text);
  for (const [key, rx] of GAP_RX) if (rx.test(p)) return key;
  return 'offtopic_general';
}

/* ---------- one turn ---------- */

export interface TurnMeta {
  turnIndex: number;
  followUpResolved: boolean;
  /** the approved answer itself failed the output guard and the fixed safe line was given. Should never happen. */
  guardBlocked: boolean;
  latencyMs: number;
  gapKey: GapKey | null;
  outcome: 'resolved' | 'unresolved' | 'escalated' | 'lead_routed' | 'refused';
  topic: TopicKey | null;
  state: ConversationState;
}
export interface TurnResult {
  response: ScholarResponse;
  meta: TurnMeta;
}

/** A turn with everything that led to its answer, for the offline trial of a model. */
export interface ResolvedTurn {
  before: ConversationState;
  after: ConversationState;
  /** one decision per earlier visitor turn, in order */
  decisions: Resolution[];
  resolution: Resolution;
  approved: Approved;
  /** the visitor turns that were not refused. Only these may be a source for a number in a reply. */
  visitorText: string;
}
export function resolveTurn(req: ScholarRequest): ResolvedTurn {
  const history = req.messages.slice(0, -1);
  const last = req.messages[req.messages.length - 1];
  const { state: before, decisions } = replay(history);
  const resolution = decide(last.content, before);
  const after = advance(before, resolution);
  const approved = approvedAnswer(resolution, before, after, req.site);
  const open = history.filter((m) => m.role === 'user').filter((_m, i) => decisions[i].decision.action !== 'refuse' && decisions[i].decision.action !== 'correct_bio');
  const current = resolution.decision.action === 'refuse' ? '' : last.content;
  return { before, after, decisions, resolution, approved, visitorText: [...open.map((m) => m.content), current].filter(Boolean).join('\n') };
}

/** The answer to one turn. It returns at once and waits for nothing, so it cannot be holding a call to anyone. */
export function handleTurn(req: ScholarRequest, now: () => number = Date.now): TurnResult {
  const started = now();
  const { after, decisions, resolution: r, approved, visitorText } = resolveTurn(req);
  // The approved answer is screened too. If it ever fails, the visitor gets the fixed safe line.
  const screened = screenOutput(approved.reply, { intent: r.decision.intent, visitorText });
  const { intent, action, ruleId } = r.decision;
  const outcome: TurnMeta['outcome'] = action === 'refuse' ? 'refused' : action === 'route_contact' ? 'lead_routed' : action === 'clarify' || ruleId === 'R15_DEFAULT' ? 'unresolved' : 'resolved';
  return {
    response: { reply: screened.ok ? screened.text : REPLIES.safe, citations: approved.citations, decision: { intent, action, ruleId }, mode: 'deterministic' },
    meta: {
      turnIndex: decisions.length,
      followUpResolved: r.followUpResolved,
      guardBlocked: !screened.ok,
      latencyMs: Math.max(0, now() - started),
      gapKey: gapKey(req.messages[req.messages.length - 1].content, r),
      outcome,
      topic: after.lastTopic,
      state: after,
    },
  };
}
