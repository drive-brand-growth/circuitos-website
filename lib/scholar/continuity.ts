/*
 * Web to email continuity. Starts a thread when a visitor leaves an email in
 * chat, and files an inbound email reply on the same thread. Everything here is
 * dry run safe: it stores drafts and plans, and it has no way to send.
 * This file is identical in both site repos (see SHARED.sha256).
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { replay } from './engine';
import { buildFollowupDraft } from './followup';
import { planGhlSync, runGhlSync, type GhlPort, type GhlResult } from './ghl-sync';
import { lifecycleTags } from './ghl-tags';
import { decide, initialState, advance } from './policy';
import { UUID_RX, emailHash, newThreadId, normalEmail, summarize, type ThreadStatus, type ThreadStore } from './threads';
import type { ChatTurn, SiteId } from './types';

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
  dryRun: true;
}

export async function startThread(input: { site: SiteId; email: unknown; messages: ChatTurn[] }, deps: ContinuityDeps): Promise<ThreadStartResult> {
  const email = normalEmail(input.email);
  if (!email) return { ok: false, error: 'That email address does not look right.', dryRun: true };
  const now = (deps.now ?? (() => new Date().toISOString()))();
  const { state, decisions } = replay(input.messages);
  const sawInquiry = decisions.some((d) => d.decision.intent === 'speaking_advisory_research');
  const summary = summarize(state, sawInquiry);
  const threadId = newThreadId();
  const draft = buildFollowupDraft({ threadId, site: input.site, summary, env: deps.env, now });
  const status: ThreadStatus = draft.route === 'cira' ? 'escalated' : 'open';
  const tagInput = { channel: 'web_chat' as const, intent: summary.lastIntent, topic: summary.topic, status, flags: { routedToCira: draft.route === 'cira' } };
  const tags = lifecycleTags(tagInput);
  try {
    await deps.store.createThread({ threadId, site: input.site, contactEmailHash: emailHash(email), ghlContactId: null, topic: summary.topic, status, createdAt: now, updatedAt: now });
    await deps.store.appendMessage({ threadId, channel: 'web', direction: 'in', intent: summary.lastIntent, summary: summary.text, createdAt: now });
    await deps.store.saveDraft(draft);
    await deps.store.appendMessage({ threadId, channel: 'email_draft', direction: 'out', intent: summary.lastIntent, summary: `Draft prepared: ${draft.subject}.`, createdAt: now });
  } catch {
    /* storage is best effort; the visitor still gets an answer */
  }
  const ghl = await runGhlSync(planGhlSync(threadId, tagInput), email, { env: deps.env, port: deps.ghl });
  return { ok: true, threadId, tags, route: draft.route, ghl, dryRun: true };
}

/**
 * Minimal inbound payload from an email provider webhook:
 *   from     sender email
 *   subject  subject line
 *   text     plain text body
 *   threadId the thread id, or
 *   to       a reply address that carries it, for example reply+<thread id>@your-domain
 */
export interface InboundEmail {
  from: string;
  subject: string;
  text: string;
  threadId?: string;
  to?: string;
}
export interface InboundResult {
  status: number;
  body: { ok: boolean; error?: string; threadId?: string; tags?: string[]; draftCreated?: boolean; dryRun: true };
}

export function parseInbound(payload: unknown): InboundEmail | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const p = payload as Record<string, unknown>;
  if (typeof p.from !== 'string' || typeof p.subject !== 'string' || typeof p.text !== 'string') return null;
  if (p.subject.length > 300 || p.text.length > 20000 || !p.text.trim()) return null;
  if (p.threadId !== undefined && typeof p.threadId !== 'string') return null;
  if (p.to !== undefined && typeof p.to !== 'string') return null;
  return { from: p.from, subject: p.subject, text: p.text, threadId: p.threadId as string | undefined, to: p.to as string | undefined };
}

function threadToken(mail: InboundEmail): string | null {
  const direct = (mail.threadId ?? '').trim().toLowerCase();
  if (UUID_RX.test(direct)) return direct;
  const m = (mail.to ?? '').toLowerCase().match(/\+([0-9a-f-]{36})@/);
  return m && UUID_RX.test(m[1]) ? m[1] : null;
}

export async function handleInbound(payload: unknown, deps: ContinuityDeps): Promise<InboundResult> {
  const mail = parseInbound(payload);
  const from = mail ? normalEmail(mail.from) : null;
  if (!mail || !from) return { status: 400, body: { ok: false, error: 'Payload needs from, subject and text.', dryRun: true } };
  const now = (deps.now ?? (() => new Date().toISOString()))();
  const hash = emailHash(from);
  const token = threadToken(mail);
  let thread = token ? await deps.store.getThread(token).catch(() => null) : null;
  // a thread id only counts when the sender is the person who started the thread
  if (thread && thread.contactEmailHash !== hash) thread = null;
  if (!thread) thread = await deps.store.findByEmailHash(hash).catch(() => null);
  if (!thread) return { status: 202, body: { ok: true, error: 'No thread for this sender. Nothing stored.', dryRun: true } };

  const r = decide(mail.text.slice(0, 2000), initialState());
  const state = advance(initialState(), r);
  const sawInquiry = r.decision.intent === 'speaking_advisory_research';
  const summary = summarize(state, sawInquiry);
  const draft = buildFollowupDraft({ threadId: thread.threadId, site: thread.site, summary, env: deps.env, now });
  const status: ThreadStatus = draft.route === 'cira' ? 'escalated' : 'open';
  const tagInput = { channel: 'email_reply' as const, intent: r.decision.intent, topic: summary.topic === 'general' ? thread.topic : summary.topic, status, flags: { routedToCira: draft.route === 'cira' } };
  const tags = lifecycleTags(tagInput);
  let draftCreated = false;
  try {
    await deps.store.appendMessage({ threadId: thread.threadId, channel: 'email_in', direction: 'in', intent: r.decision.intent, summary: summary.text, createdAt: now });
    await deps.store.setStatus(thread.threadId, status, now);
    await deps.store.saveDraft(draft);
    draftCreated = true;
  } catch {
    /* best effort */
  }
  await runGhlSync(planGhlSync(thread.threadId, tagInput), from, { env: deps.env, port: deps.ghl });
  return { status: 200, body: { ok: true, threadId: thread.threadId, tags, draftCreated, dryRun: true } };
}
