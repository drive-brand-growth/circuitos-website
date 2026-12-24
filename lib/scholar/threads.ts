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
  /** this code only ever writes draft. The sent status can only be set by a person, outside this code. */
  status: 'draft';
  createdAt: string;
}

export interface ThreadStore {
  createThread(t: Thread): Promise<void>;
  getThread(threadId: string): Promise<Thread | null>;
  findByEmailHash(hash: string): Promise<Thread | null>;
  setStatus(threadId: string, status: ThreadStatus, at: string): Promise<void>;
  appendMessage(m: ThreadMessage): Promise<void>;
  saveDraft(d: FollowupDraft): Promise<void>;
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
export function newThreadId(): string {
  return randomUUID();
}

export class MemoryThreadStore implements ThreadStore {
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
  async setStatus(id: string, status: ThreadStatus, at: string) {
    const t = this.threads.get(id);
    if (t) {
      t.status = status;
      t.updatedAt = at;
    }
  }
  async appendMessage(m: ThreadMessage) {
    this.messages.push({ ...m });
  }
  async saveDraft(d: FollowupDraft) {
    this.drafts.push({ ...d, cc: [...d.cc] });
  }
}

/** Used when no database is set up. Finds nothing, keeps nothing. */
export class NoopThreadStore implements ThreadStore {
  async createThread() {}
  async getThread() {
    return null;
  }
  async findByEmailHash() {
    return null;
  }
  async setStatus() {}
  async appendMessage() {}
  async saveDraft() {}
}

type Row = Record<string, unknown>;
const toThread = (r: Row): Thread => ({
  threadId: String(r.thread_id),
  site: r.site === 'circuit' ? 'circuit' : 'dbg',
  contactEmailHash: String(r.contact_email_hash),
  ghlContactId: r.ghl_contact_id ? String(r.ghl_contact_id) : null,
  topic: String(r.topic ?? ''),
  status: (['open', 'answered', 'escalated', 'closed'].includes(String(r.status)) ? r.status : 'open') as ThreadStatus,
  createdAt: String(r.created_at ?? ''),
  updatedAt: String(r.updated_at ?? ''),
});

/** Postgres store on the same SQL runner as telemetry. Not run against a live database in this job. */
export class SqlThreadStore implements ThreadStore {
  private readonly run: SqlRunner;
  constructor(run: SqlRunner) {
    this.run = run;
  }
  async createThread(t: Thread) {
    await this.run('insert into conversation_threads (thread_id, site, contact_email_hash, ghl_contact_id, topic, status) values ($1, $2, $3, $4, $5, $6)', [t.threadId, t.site, t.contactEmailHash, t.ghlContactId, t.topic, t.status]);
  }
  async getThread(id: string) {
    const rows = (await this.run('select * from conversation_threads where thread_id = $1', [id])) as Row[];
    return rows[0] ? toThread(rows[0]) : null;
  }
  async findByEmailHash(hash: string) {
    const rows = (await this.run('select * from conversation_threads where contact_email_hash = $1 order by updated_at desc limit 1', [hash])) as Row[];
    return rows[0] ? toThread(rows[0]) : null;
  }
  async setStatus(id: string, status: ThreadStatus) {
    await this.run('update conversation_threads set status = $2, updated_at = now() where thread_id = $1', [id, status]);
  }
  async appendMessage(m: ThreadMessage) {
    await this.run('insert into thread_messages (thread_id, channel, direction, intent, summary) values ($1, $2, $3, $4, $5)', [m.threadId, m.channel, m.direction, m.intent, m.summary]);
  }
  async saveDraft(d: FollowupDraft) {
    await this.run("insert into followup_drafts (thread_id, subject, body, cc, route, status) values ($1, $2, $3, $4, $5, 'draft')", [d.threadId, d.subject, d.body, d.cc, d.route]);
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
  booth: boolean;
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
  if (booth) parts.push('Asked about a booth or vendor spot.');
  return { topic, topicName, role, meeting, lastIntent: state.lastIntent ?? 'offtopic', inquiry: sawInquiry, sensitive: state.refused.length > 0, booth, text: parts.join(' ') };
}
