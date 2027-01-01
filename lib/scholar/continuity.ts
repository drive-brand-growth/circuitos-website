/*
 * Inbound email replies. Files a reply on a thread that is already there, and prepares a
 * draft when a person has recorded who it goes to. The chat does not offer email, and no
 * route opens a thread. Nothing here can send, and nothing here can reach the CRM: a mail
 * that names its own sender proves nothing, so tying a contact to a thread is for a person.
 * Every result says what really happened. It is read off the store, never assumed.
 * This file is identical in both site repos (see SHARED.sha256).
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { buildFollowupDraft, followupRoute } from './followup';
import { lifecycleTags } from './ghl-tags';
import { CARDS } from './knowledge';
import { decide, initialState, advance } from './policy';
import { UUID_RX, emailHash, eventHash, normalEmail, summarize, type Thread, type ThreadStatus, type ThreadStore } from './threads';
import type { ConversationState, TopicKey } from './types';

type Env = Record<string, string | undefined>;
export interface ContinuityDeps {
  store: ThreadStore;
  env: Env;
  now?: () => string;
}

/** Lets the inbound route run. It offers nothing to a visitor. */
export function continuityEnabled(env: Env): boolean {
  return env.SCHOLAR_EMAIL_CONTINUITY_ENABLED === 'true';
}

/** Constant time compare. False when the server has no secret set, so everything is rejected. */
export function secretMatches(given: string | null | undefined, expected: string | undefined): boolean {
  if (!expected || !given) return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * Minimal inbound payload from an email provider webhook:
 *   eventId         the provider's id for this delivery. The same id is handled once.
 *   from            sender email
 *   verifiedSender  the address the caller says the provider verified. It may come in the
 *                   x-scholar-verified-sender header instead. It is enough to file a reply
 *                   on a thread of that address, and for nothing else.
 *   subject         subject line
 *   text            plain text body
 *   threadId        the thread id, or
 *   to              a reply address that carries it, for example reply+<thread id>@your-domain
 */
export interface InboundEmail {
  eventId: string;
  from: string;
  verifiedSender: string | null;
  subject: string;
  text: string;
  threadId?: string;
  to?: string;
}
export interface InboundResult {
  status: number;
  body: {
    ok: boolean;
    error?: string;
    threadId?: string;
    tags?: string[];
    draftCreated?: boolean;
    /** this event was filed by an earlier call, whole */
    duplicate?: boolean;
    /** this call stored the reply and everything that goes with it */
    persisted: boolean;
    /** inbound mail never touches a contact */
    crmSynced: false;
    dryRun: boolean;
  };
}

export function parseInbound(payload: unknown, verifiedHeader: string | null = null): InboundEmail | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const p = payload as Record<string, unknown>;
  if (typeof p.from !== 'string' || typeof p.subject !== 'string' || typeof p.text !== 'string') return null;
  if (typeof p.eventId !== 'string' || !p.eventId.trim() || p.eventId.length > 300) return null;
  if (p.subject.length > 300 || p.text.length > 20000 || !p.text.trim()) return null;
  if (p.threadId !== undefined && typeof p.threadId !== 'string') return null;
  if (p.to !== undefined && typeof p.to !== 'string') return null;
  if (p.verifiedSender !== undefined && typeof p.verifiedSender !== 'string') return null;
  // when both are given they have to agree
  const field = p.verifiedSender as string | undefined;
  const agree = field === undefined || verifiedHeader === null || normalEmail(field) === normalEmail(verifiedHeader);
  return {
    eventId: p.eventId.trim(),
    from: p.from,
    verifiedSender: agree ? field ?? verifiedHeader : null,
    subject: p.subject,
    text: p.text,
    threadId: p.threadId as string | undefined,
    to: p.to as string | undefined,
  };
}

/** given is true when the mail names a thread at all, even one that cannot be read. */
function threadToken(mail: InboundEmail): { given: boolean; id: string | null } {
  const direct = (mail.threadId ?? '').trim().toLowerCase();
  if (direct) return { given: true, id: UUID_RX.test(direct) ? direct : null };
  const m = (mail.to ?? '').toLowerCase().match(/\+([^@\s]*)@/);
  return m ? { given: true, id: UUID_RX.test(m[1]) ? m[1] : null } : { given: false, id: null };
}

const isTopic = (t: string): t is TopicKey => Object.prototype.hasOwnProperty.call(CARDS, t);

/** Starts from what the thread was already about, so a short "why?" still means the same topic. */
function stateFromThread(thread: Thread): ConversationState {
  const s = initialState();
  if (isTopic(thread.topic)) return { ...s, subject: thread.topic, lastTopic: thread.topic, shown: ['short'], lastAction: 'answer', lastIntent: 'method' };
  if (thread.topic === 'booth_vendor' || thread.topic === 'special') return { ...s, subject: thread.topic, lastAction: 'route_contact', lastIntent: 'contact' };
  if (thread.topic === 'inquiry') return { ...s, subject: 'inquiry', lastAction: 'route_contact', lastIntent: 'speaking_advisory_research' };
  return s;
}

const NOTHING = { persisted: false, crmSynced: false, dryRun: true } as const;
/** a person can change a thread while a reply is being filed, but hardly this often in a row */
const MAX_READS = 3;

export async function handleInbound(payload: unknown, deps: ContinuityDeps & { verifiedHeader?: string | null }): Promise<InboundResult> {
  const mail = parseInbound(payload, deps.verifiedHeader ?? null);
  const from = mail ? normalEmail(mail.from) : null;
  if (!mail || !from) return { status: 400, body: { ok: false, error: 'Payload needs eventId, from, subject and text.', ...NOTHING } };
  if (normalEmail(mail.verifiedSender) !== from) return { status: 403, body: { ok: false, error: 'The sender is not verified by the email provider.', ...NOTHING } };

  const now = (deps.now ?? (() => new Date().toISOString()))();
  try {
    for (let i = 0; i < MAX_READS; i++) {
      const filed = await fileReply(mail, emailHash(from), now, deps);
      if (filed) return filed;
    }
  } catch {
    /* The store files all of it or none of it, and knows the event if it did. So the provider can simply send it again. */
  }
  return { status: 503, body: { ok: false, error: 'Could not file this message. Please send it again.', ...NOTHING } };
}

/** Files the reply on the thread as it is right now. Null when the thread changed in the meantime and has to be read again. */
async function fileReply(mail: InboundEmail, hash: string, now: string, { store, env }: ContinuityDeps): Promise<InboundResult | null> {
  const token = threadToken(mail);
  // A named thread is that thread or nothing. The latest thread of the sender is used only when no thread is named.
  const thread = token.given ? (token.id ? await store.getThread(token.id) : null) : await store.findByEmailHash(hash);
  // a thread id only counts when the thread belongs to the sender
  if (!thread || thread.contactEmailHash !== hash) return { status: 202, body: { ok: true, error: 'No thread for this message. Nothing stored.', ...NOTHING } };

  const before = stateFromThread(thread);
  const r = decide(mail.text.slice(0, 2000), before);
  const summary = summarize(advance(before, r));
  const { intent } = r.decision;
  const escalated = thread.status === 'escalated';
  const route = followupRoute(summary, escalated);
  // a reply never reopens a thread a person has taken over or closed
  const status: ThreadStatus = escalated || thread.status === 'closed' ? thread.status : route === 'cira' ? 'escalated' : 'open';
  const topic = summary.topic === 'general' ? thread.topic : summary.topic;
  const draft = thread.ghlContactId ? buildFollowupDraft({ threadId: thread.threadId, recipientRef: thread.ghlContactId, site: thread.site, summary, env, now, escalated }) : null;

  const outcome = await store.commitInbound({
    eventHash: eventHash(mail.eventId),
    threadId: thread.threadId,
    readStatus: thread.status,
    status,
    topic,
    message: { threadId: thread.threadId, channel: 'email_in', direction: 'in', intent, summary: summary.text, createdAt: now },
    draft,
    at: now,
  });
  if (outcome === 'stale') return null;
  if (outcome === 'duplicate') return { status: 200, body: { ok: true, duplicate: true, ...NOTHING } };
  const tags = lifecycleTags({ channel: 'email_reply', intent, topic, status, flags: { routedToCira: route === 'cira' } });
  return { status: 200, body: { ok: true, threadId: thread.threadId, tags, draftCreated: store.durable && draft !== null, persisted: store.durable, crmSynced: false, dryRun: !store.durable } };
}
