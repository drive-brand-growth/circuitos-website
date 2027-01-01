/*
 * Email threads. The raw email is never stored here: threads are keyed by a random id and a
 * SHA256 of the lowercase, trimmed email. Summaries come from a fixed vocabulary, never from
 * visitor text. The site cannot open a thread or say who it belongs to. A person does both.
 * This file is identical in both site repos (see SHARED.sha256).
 */
import { createHash } from 'node:crypto';
import { CARDS, MEETING_LABEL, ROLE_LABEL } from './knowledge';
import type { SqlRunner } from './telemetry';
import type { ConversationState, Intent, SiteId, Subject, TopicKey } from './types';

export type ThreadStatus = 'open' | 'answered' | 'escalated' | 'closed';
export interface Thread {
  threadId: string;
  site: SiteId;
  contactEmailHash: string;
  /** The contact a person has tied to this thread, and the only thing a draft can be addressed by. */
  ghlContactId: string | null;
  topic: string;
  status: ThreadStatus;
  /** Set by a person. What a mail says about its own sender never sets it. */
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
  /** who it goes to: the contact on the thread. There is no draft without one. */
  recipientRef: string;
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

/** Everything one inbound reply changes. */
export interface InboundCommit {
  eventHash: string;
  threadId: string;
  /** the status the thread had when it was read. If it has another one by now, nothing is stored. */
  readStatus: ThreadStatus;
  status: ThreadStatus;
  topic: string;
  message: ThreadMessage;
  draft: FollowupDraft | null;
  at: string;
}
/** stored: all of it. duplicate: this event was stored before. stale: the thread changed since it was read. Only the first changes anything. */
export type CommitOutcome = 'stored' | 'duplicate' | 'stale';

export interface ThreadStore {
  /** false when writes go nowhere, so callers never report a save that did not happen */
  readonly durable: boolean;
  getThread(threadId: string): Promise<Thread | null>;
  findByEmailHash(hash: string): Promise<Thread | null>;
  /** The one write there is. The event, the message, the draft and the thread are stored together, or none of them is. */
  commitInbound(c: InboundCommit): Promise<CommitOutcome>;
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

/** Keeps everything in memory. For tests. */
export class MemoryThreadStore implements ThreadStore {
  readonly durable: boolean = true;
  events = new Set<string>();
  threads = new Map<string, Thread>();
  messages: ThreadMessage[] = [];
  drafts: FollowupDraft[] = [];
  async getThread(id: string) {
    const t = this.threads.get(id);
    return t ? { ...t } : null;
  }
  async findByEmailHash(hash: string) {
    let best: Thread | null = null;
    for (const t of Array.from(this.threads.values())) if (t.contactEmailHash === hash && (!best || t.updatedAt >= best.updatedAt)) best = t;
    return best ? { ...best } : null;
  }
  async commitInbound(c: InboundCommit): Promise<CommitOutcome> {
    const t = this.threads.get(c.threadId);
    if (!t || t.status !== c.readStatus) return 'stale';
    if (this.events.has(c.eventHash)) return 'duplicate';
    this.events.add(c.eventHash);
    this.messages.push({ ...c.message });
    if (c.draft) this.drafts.push({ ...c.draft, cc: [...c.draft.cc] });
    Object.assign(t, { status: c.status, topic: c.topic, updatedAt: c.at });
    return 'stored';
  }
}

/** Used when no database is set up. Finds nothing, keeps nothing. */
export class NoopThreadStore implements ThreadStore {
  readonly durable: boolean = false;
  async getThread() {
    return null;
  }
  async findByEmailHash() {
    return null;
  }
  async commitInbound(): Promise<CommitOutcome> {
    return 'stale';
  }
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

/*
 * One statement, so Postgres stores all of it or none of it. The thread row is locked first,
 * and only if it still has the status that was read: a person who closed or took over the
 * thread in the meantime wins. Every other part hangs on that row and on the event being new.
 * checks/test_scholar_sql.py runs this text on a real Postgres.
 */
export const COMMIT_INBOUND_SQL = `
with thread as (
  select thread_id from conversation_threads where thread_id = $2::uuid and status = $3 for update
), event as (
  insert into inbound_events (event_hash) select $1::text from thread
  on conflict (event_hash) do nothing returning event_hash
), message as (
  insert into thread_messages (thread_id, channel, direction, intent, summary)
  select thread_id, 'email_in', 'in', $6::text, $7::text from thread, event
), draft as (
  insert into followup_drafts (thread_id, recipient_ref, subject, body, cc, reply_to, thread_token, route)
  select thread_id, $8::text, $9::text, $10::text, $11::text[], $12::text, thread_id, $13::text from thread, event where $8::text is not null
), change as (
  update conversation_threads t set status = $4, topic = $5, updated_at = now()
  from thread, event where t.thread_id = thread.thread_id returning t.status
)
select (select count(*) from thread)::int as matched, (select count(*) from event)::int as claimed, (select status from change) as status`;

/** Postgres store on the same SQL runner as telemetry. */
export class SqlThreadStore implements ThreadStore {
  readonly durable: boolean = true;
  private readonly run: SqlRunner;
  constructor(run: SqlRunner) {
    this.run = run;
  }
  async getThread(id: string) {
    const rows = (await this.run('select * from conversation_threads where thread_id = $1', [id])) as Row[];
    return rows[0] ? toThread(rows[0]) : null;
  }
  async findByEmailHash(hash: string) {
    const rows = (await this.run('select * from conversation_threads where contact_email_hash = $1 order by updated_at desc limit 1', [hash])) as Row[];
    return rows[0] ? toThread(rows[0]) : null;
  }
  async commitInbound(c: InboundCommit): Promise<CommitOutcome> {
    const d = c.draft;
    // the status of a draft is left out on purpose. The column defaults to draft and the site has no right to set it.
    const rows = (await this.run(COMMIT_INBOUND_SQL, [
      c.eventHash, c.threadId, c.readStatus, c.status, c.topic, c.message.intent, c.message.summary,
      d?.recipientRef ?? null, d?.subject ?? '', d?.body ?? '', d?.cc ?? [], d?.replyTo ?? null, d?.route ?? 'standard',
    ])) as Row[];
    if (Number(rows[0]?.matched) !== 1) return 'stale';
    return Number(rows[0].claimed) === 1 ? 'stored' : 'duplicate';
  }
}

/* ---------- summary from conversation state (fixed vocabulary only) ---------- */

export interface ThreadSummary {
  /** what a draft would be about: the subject of the latest turn that had one */
  topic: Subject | 'general';
  role: string | null;
  meeting: string | null;
  lastIntent: Intent;
  /** a request that was refused is in the talk, so a person looks at it */
  sensitive: boolean;
  /** a personal, special or unusual request is in the talk */
  special: boolean;
  /** the latest turn asks for a booth, a vendor spot or a sponsorship and for nothing else. Only this copies the vendor contact. */
  boothRequestedNow: boolean;
  text: string;
}

const ASKED_ABOUT: Record<Exclude<Subject, TopicKey>, string> = {
  booth_vendor: 'Visitor asked for a booth or vendor spot.',
  inquiry: 'Visitor asked about speaking, advisory or research work.',
  special: 'Visitor made a personal or special request.',
};

export function summarize(state: ConversationState): ThreadSummary {
  const topic = state.subject ?? 'general';
  const role = state.role ? ROLE_LABEL[state.role] : null;
  const meeting = state.meeting ? MEETING_LABEL[state.meeting] : null;
  const about = topic === 'booth_vendor' || topic === 'inquiry' || topic === 'special' ? ASKED_ABOUT[topic] : `Visitor asked about ${topic === 'general' ? 'The Circuit Method' : CARDS[topic].name}.`;
  const text = [about, role ? `Works in ${role}.` : '', meeting ? `Cares about ${meeting}.` : ''].filter(Boolean).join(' ');
  return { topic, role, meeting, lastIntent: state.lastIntent ?? 'offtopic', sensitive: state.refused.length > 0, special: state.specialRequest, boothRequestedNow: state.boothNow, text };
}
