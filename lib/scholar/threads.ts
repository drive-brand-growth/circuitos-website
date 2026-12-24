/*
 * Thread continuity between web chat and email. The raw email is never stored
 * here: threads are keyed by a random id and a SHA256 of the lowercase, trimmed
 * email. Summaries come from a fixed vocabulary, never from visitor text.
 * This file is identical in both site repos (see SHARED.sha256).
 */
import { createHash, randomUUID } from 'node:crypto';
import { CARDS, MEETING_LABEL, ROLE_LABEL } from './knowledge';
import type { SqlRunner } from './telemetry';
import type { ConversationState, Intent, SiteId, TopicKey } from './types';

export type ThreadStatus = 'open' | 'answered' | 'escalated' | 'closed';
export interface Thread {
  threadId: string;
  site: SiteId;
  contactEmailHash: string;
  ghlContactId: string | null;
  topic: string;
  status: ThreadStatus;
  /** true only after the email provider verified a reply from this address on this thread */
  contactVerified: boolean;
  createdAt: string;
  updatedAt: string;
}
export interface ThreadMessage {
  threadId: string;
  channel: 'web' | 'email_in' | 'email_draft';
  direction: 'in' | 'out';
  intent: Intent;
  summary: string;
  createdAt: string;
}
export interface FollowupDraft {
  threadId: string;
  subject: string;
  body: string;
  cc: string[];
  route: 'cira' | 'standard';
  /** for the reviewer: the token that ties a reply to this thread, and the address that carries it when a reply domain is set up */
  threadToken: string;
  replyTo: string | null;
  /** this code only ever writes draft. The sent status can only be set by a person, outside this code. */
  status: 'draft';
  createdAt: string;
}

export interface ThreadStore {
  /** false when writes go nowhere, so callers never report a save that did not happen */
  readonly durable: boolean;
  createThread(t: Thread): Promise<void>;
  getThread(threadId: string): Promise<Thread | null>;
  findByEmailHash(hash: string): Promise<Thread | null>;
  updateThread(threadId: string, change: { status: ThreadStatus; topic: string; contactVerified: boolean }, at: string): Promise<void>;
  appendMessage(m: ThreadMessage): Promise<void>;
  saveDraft(d: FollowupDraft): Promise<void>;
  /** Marks an inbound event as handled. False when it was handled before. */
  claimEvent(eventHash: string, at: string): Promise<boolean>;
  /** Undoes a claim after a failed write, so the provider's retry is not dropped. */
  releaseEvent(eventHash: string): Promise<void>;
}

const EMAIL = /^[a-z0-9._%+-]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
export const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function normalEmail(email: unknown): string | null {
  if (typeof email !== 'string') return null;
  const e = email.trim().toLowerCase();
  if (e.length < 6 || e.length > 254 || !EMAIL.test(e) || e.includes('..')) return null;
  return e;
}
export function emailHash(email: string): string {
  return createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
}
export function eventHash(eventId: string): string {
  return createHash('sha256').update(eventId).digest('hex');
}
export function newThreadId(): string {
  return randomUUID();
}

export class MemoryThreadStore implements ThreadStore {
  readonly durable: boolean = true;
  events = new Set<string>();
  threads = new Map<string, Thread>();
  messages: ThreadMessage[] = [];
  drafts: FollowupDraft[] = [];
  async createThread(t: Thread) {
    this.threads.set(t.threadId, { ...t });
  }
  async getThread(id: string) {
    const t = this.threads.get(id);
    return t ? { ...t } : null;
  }
  async findByEmailHash(hash: string) {
    let best: Thread | null = null;
    for (const t of Array.from(this.threads.values())) if (t.contactEmailHash === hash && (!best || t.updatedAt >= best.updatedAt)) best = t;
    return best ? { ...best } : null;
  }
  async updateThread(id: string, change: { status: ThreadStatus; topic: string; contactVerified: boolean }, at: string) {
    const t = this.threads.get(id);
    if (t) Object.assign(t, change, { updatedAt: at });
  }
  async appendMessage(m: ThreadMessage) {
    this.messages.push({ ...m });
  }
  async saveDraft(d: FollowupDraft) {
    this.drafts.push({ ...d, cc: [...d.cc] });
  }
  async claimEvent(hash: string) {
    if (this.events.has(hash)) return false;
    this.events.add(hash);
    return true;
  }
  async releaseEvent(hash: string) {
    this.events.delete(hash);
  }
}

/** Used when no database is set up. Finds nothing, keeps nothing. */
export class NoopThreadStore implements ThreadStore {
  readonly durable: boolean = false;
  async createThread() {}
  async getThread() {
    return null;
  }
  async findByEmailHash() {
    return null;
  }
  async updateThread() {}
  async appendMessage() {}
  async saveDraft() {}
  async claimEvent() {
    return true;
  }
  async releaseEvent() {}
}

type Row = Record<string, unknown>;
const toThread = (r: Row): Thread => ({
  threadId: String(r.thread_id),
  site: r.site === 'circuit' ? 'circuit' : 'dbg',
  contactEmailHash: String(r.contact_email_hash),
  ghlContactId: r.ghl_contact_id ? String(r.ghl_contact_id) : null,
  topic: String(r.topic ?? ''),
  status: (['open', 'answered', 'escalated', 'closed'].includes(String(r.status)) ? r.status : 'open') as ThreadStatus,
  contactVerified: r.contact_verified === true,
  createdAt: String(r.created_at ?? ''),
  updatedAt: String(r.updated_at ?? ''),
});

/** Postgres store on the same SQL runner as telemetry. */
export class SqlThreadStore implements ThreadStore {
  readonly durable: boolean = true;
  private readonly run: SqlRunner;
  constructor(run: SqlRunner) {
    this.run = run;
  }
  async createThread(t: Thread) {
    await this.run('insert into conversation_threads (thread_id, site, contact_email_hash, ghl_contact_id, topic, status, contact_verified) values ($1, $2, $3, $4, $5, $6, $7)', [t.threadId, t.site, t.contactEmailHash, t.ghlContactId, t.topic, t.status, t.contactVerified]);
  }
  async getThread(id: string) {
    const rows = (await this.run('select * from conversation_threads where thread_id = $1', [id])) as Row[];
    return rows[0] ? toThread(rows[0]) : null;
  }
  async findByEmailHash(hash: string) {
    const rows = (await this.run('select * from conversation_threads where contact_email_hash = $1 order by updated_at desc limit 1', [hash])) as Row[];
    return rows[0] ? toThread(rows[0]) : null;
  }
  async updateThread(id: string, change: { status: ThreadStatus; topic: string; contactVerified: boolean }) {
    await this.run('update conversation_threads set status = $2, topic = $3, contact_verified = $4, updated_at = now() where thread_id = $1', [id, change.status, change.topic, change.contactVerified]);
  }
  async appendMessage(m: ThreadMessage) {
    await this.run('insert into thread_messages (thread_id, channel, direction, intent, summary) values ($1, $2, $3, $4, $5)', [m.threadId, m.channel, m.direction, m.intent, m.summary]);
  }
  async saveDraft(d: FollowupDraft) {
    // status is left out on purpose. The column defaults to draft and the site has no right to set it.
    await this.run('insert into followup_drafts (thread_id, subject, body, cc, reply_to, thread_token, route) values ($1, $2, $3, $4, $5, $6, $7)', [d.threadId, d.subject, d.body, d.cc, d.replyTo, d.threadToken, d.route]);
  }
  async claimEvent(hash: string) {
    const rows = await this.run('insert into inbound_events (event_hash) values ($1) on conflict (event_hash) do nothing returning event_hash', [hash]);
    return rows.length > 0;
  }
  async releaseEvent(hash: string) {
    await this.run('delete from inbound_events where event_hash = $1', [hash]);
  }
}

/* ---------- summary from conversation state (fixed vocabulary only) ---------- */

export interface ThreadSummary {
  topic: TopicKey | 'general' | 'booth_vendor' | 'inquiry';
  topicName: string;
  role: string | null;
  meeting: string | null;
  lastIntent: Intent;
  inquiry: boolean;
  sensitive: boolean;
  /** personal, special or unusual request */
  special: boolean;
  /** the conversation is about a booth, vendor spot or sponsorship */
  booth: boolean;
  /** the latest turn itself asks for one. Only this copies the vendor contact. */
  boothRequestedNow: boolean;
  text: string;
}

export function summarize(state: ConversationState, sawInquiry: boolean): ThreadSummary {
  const booth = state.boothVendor;
  const topic: ThreadSummary['topic'] = booth ? 'booth_vendor' : sawInquiry ? 'inquiry' : state.lastTopic ?? 'general';
  const topicName = state.lastTopic ? CARDS[state.lastTopic].name : 'The Circuit Method';
  const role = state.role ? ROLE_LABEL[state.role] : null;
  const meeting = state.meeting ? MEETING_LABEL[state.meeting] : null;
  const parts = [`Visitor asked about ${topicName}.`];
  if (role) parts.push(`Works in ${role}.`);
  if (meeting) parts.push(`Cares about ${meeting}.`);
  if (sawInquiry) parts.push('Asked about speaking, advisory or research work.');
  if (state.specialRequest) parts.push('Made a personal or special request.');
  if (booth) parts.push('Asked about a booth or vendor spot.');
  return { topic, topicName, role, meeting, lastIntent: state.lastIntent ?? 'offtopic', inquiry: sawInquiry, sensitive: state.refused.length > 0, special: state.specialRequest, booth, boothRequestedNow: state.boothNow, text: parts.join(' ') };
}
