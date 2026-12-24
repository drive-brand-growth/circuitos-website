/*
 * Web to email continuity. Starts a thread when a visitor leaves an email in
 * chat, and files an inbound email reply on the same thread. It stores drafts and
 * plans, and it has no way to send. Every result says what really happened: persisted,
 * crmSynced and dryRun are read off the store and the CRM client, never assumed.
 * This file is identical in both site repos (see SHARED.sha256).
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { replay } from './engine';
import { buildFollowupDraft } from './followup';
import { planGhlSync, runGhlSync, type ContactBinding, type GhlPort, type GhlResult } from './ghl-sync';
import { lifecycleTags } from './ghl-tags';
import { CARDS } from './knowledge';
import { decide, initialState, advance } from './policy';
import { UUID_RX, emailHash, eventHash, newThreadId, normalEmail, summarize, type Thread, type ThreadStatus, type ThreadStore } from './threads';
import type { ChatTurn, ConversationState, SiteId, TopicKey } from './types';

type Env = Record<string, string | undefined>;
export interface ContinuityDeps {
  store: ThreadStore;
  env: Env;
  ghl?: GhlPort | null;
  now?: () => string;
}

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

export interface ThreadStartResult {
  ok: boolean;
  error?: string;
  threadId?: string;
  tags?: string[];
  route?: 'cira' | 'standard';
  ghl?: GhlResult;
  /** true only when every record of this thread was really stored */
  persisted: boolean;
  /** true only when a contact was really updated */
  crmSynced: boolean;
  /** true when the call changed nothing anywhere: nothing stored and no contact touched */
  dryRun: boolean;
}

/**
 * Files a chat as a pending thread. The address was typed in by someone nobody has
 * checked, so this never passes a contact binding: the CRM step is planned and held.
 */
export async function startThread(input: { site: SiteId; email: unknown; messages: ChatTurn[] }, deps: ContinuityDeps): Promise<ThreadStartResult> {
  const email = normalEmail(input.email);
  if (!email) return { ok: false, error: 'That email address does not look right.', persisted: false, crmSynced: false, dryRun: true };
  const now = (deps.now ?? (() => new Date().toISOString()))();
  const { state, decisions } = replay(input.messages);
  const sawInquiry = decisions.some((d) => d.decision.intent === 'speaking_advisory_research');
  const summary = summarize(state, sawInquiry);
  const threadId = newThreadId();
  const draft = buildFollowupDraft({ threadId, site: input.site, summary, env: deps.env, now });
  const status: ThreadStatus = draft.route === 'cira' ? 'escalated' : 'open';
  const tagInput = { channel: 'web_chat' as const, intent: summary.lastIntent, topic: summary.topic, status, flags: { routedToCira: draft.route === 'cira' } };
  const tags = lifecycleTags(tagInput);
  let persisted = false;
  try {
    await deps.store.createThread({ threadId, site: input.site, contactEmailHash: emailHash(email), ghlContactId: null, topic: summary.topic, status, contactVerified: false, createdAt: now, updatedAt: now });
    await deps.store.appendMessage({ threadId, channel: 'web', direction: 'in', intent: summary.lastIntent, summary: summary.text, createdAt: now });
    await deps.store.saveDraft(draft);
    await deps.store.appendMessage({ threadId, channel: 'email_draft', direction: 'out', intent: summary.lastIntent, summary: `Draft prepared: ${draft.subject}.`, createdAt: now });
    persisted = deps.store.durable;
  } catch {
    /* reported below as not persisted */
  }
  const ghl = await runGhlSync(planGhlSync(threadId, tagInput), email, { env: deps.env, port: deps.ghl });
  const touched = ghl.executed.some((op) => op !== 'find_contact_by_email');
  return { ok: true, threadId, tags, route: draft.route, ghl, persisted, crmSynced: ghl.synced, dryRun: !persisted && !touched };
}

/**
 * Minimal inbound payload from an email provider webhook:
 *   eventId         the provider's id for this delivery. The same id is handled once.
 *   from            sender email
 *   verifiedSender  the address the provider verified (its DMARC or aligned DKIM pass).
 *                   It may come in the x-scholar-verified-sender header instead.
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
  body: { ok: boolean; error?: string; threadId?: string; tags?: string[]; draftCreated?: boolean; duplicate?: boolean; persisted: boolean; crmSynced: boolean; dryRun: boolean };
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
  if (isTopic(thread.topic)) return { ...s, lastTopic: thread.topic, shown: ['short'], lastAction: 'answer', lastIntent: 'method' };
  if (thread.topic === 'booth_vendor') return { ...s, boothVendor: true, lastAction: 'route_contact', lastIntent: 'contact' };
  if (thread.topic === 'inquiry') return { ...s, lastAction: 'route_contact', lastIntent: 'speaking_advisory_research' };
  return s;
}

export async function handleInbound(payload: unknown, deps: ContinuityDeps & { verifiedHeader?: string | null }): Promise<InboundResult> {
  const nothing = { persisted: false, crmSynced: false, dryRun: true };
  const mail = parseInbound(payload, deps.verifiedHeader ?? null);
  const from = mail ? normalEmail(mail.from) : null;
  if (!mail || !from) return { status: 400, body: { ok: false, error: 'Payload needs eventId, from, subject and text.', ...nothing } };
  if (normalEmail(mail.verifiedSender) !== from) return { status: 403, body: { ok: false, error: 'The sender is not verified by the email provider.', ...nothing } };

  const now = (deps.now ?? (() => new Date().toISOString()))();
  const retry: InboundResult = { status: 503, body: { ok: false, error: 'Could not file this message. Please send it again.', ...nothing } };
  const event = eventHash(mail.eventId);
  try {
    if (!(await deps.store.claimEvent(event, now))) return { status: 200, body: { ok: true, duplicate: true, ...nothing } };
  } catch {
    return retry;
  }

  const hash = emailHash(from);
  let result: InboundResult;
  try {
    result = await fileReply(mail, from, hash, now, deps);
  } catch {
    result = retry;
  }
  // give the event back, so the provider's next try is not mistaken for a repeat
  if (result.status === 503) await deps.store.releaseEvent(event).catch(() => undefined);
  return result;
}

async function fileReply(mail: InboundEmail, from: string, hash: string, now: string, deps: ContinuityDeps): Promise<InboundResult> {
  const token = threadToken(mail);
  // A named thread is that thread or nothing. The latest thread of the sender is used only when no thread is named.
  let thread = token.given ? (token.id ? await deps.store.getThread(token.id) : null) : await deps.store.findByEmailHash(hash);
  // a thread id only counts when the sender is the person who started the thread
  if (thread && thread.contactEmailHash !== hash) thread = null;
  if (!thread) return { status: 202, body: { ok: true, error: 'No thread for this message. Nothing stored.', persisted: false, crmSynced: false, dryRun: true } };

  const before = stateFromThread(thread);
  const r = decide(mail.text.slice(0, 2000), before);
  const state = advance(before, r);
  const sawInquiry = r.decision.intent === 'speaking_advisory_research' || (thread.topic === 'inquiry' && state.lastTopic === null);
  const summary = summarize(state, sawInquiry);
  const wasSettled = thread.status === 'escalated' || thread.status === 'closed';
  const draft = buildFollowupDraft({ threadId: thread.threadId, site: thread.site, summary, env: deps.env, now, escalated: thread.status === 'escalated' });
  // a reply never reopens a thread a person has taken over or closed
  const status: ThreadStatus = wasSettled ? thread.status : draft.route === 'cira' ? 'escalated' : 'open';
  const topic = summary.topic === 'general' ? thread.topic : summary.topic;
  const tagInput = { channel: 'email_reply' as const, intent: r.decision.intent, topic, status, flags: { routedToCira: draft.route === 'cira' } };
  const tags = lifecycleTags(tagInput);
  try {
    await deps.store.appendMessage({ threadId: thread.threadId, channel: 'email_in', direction: 'in', intent: r.decision.intent, summary: summary.text, createdAt: now });
    await deps.store.saveDraft(draft);
    // the sender is verified, but the binding needs the thread to be named as well
    await deps.store.updateThread(thread.threadId, { status, topic, contactVerified: thread.contactVerified || token.given }, now);
  } catch {
    return { status: 503, body: { ok: false, error: 'Could not file this message. Please send it again.', persisted: false, crmSynced: false, dryRun: true } };
  }
  const persisted = deps.store.durable;
  const binding: ContactBinding | null = token.given ? { kind: 'verified_sender', threadId: thread.threadId, emailHash: hash } : null;
  const ghl = await runGhlSync(planGhlSync(thread.threadId, tagInput), from, { env: deps.env, port: deps.ghl, binding });
  const touched = ghl.executed.some((op) => op !== 'find_contact_by_email');
  return { status: 200, body: { ok: true, threadId: thread.threadId, tags, draftCreated: persisted, persisted, crmSynced: ghl.synced, dryRun: !persisted && !touched } };
}
