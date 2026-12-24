/*
 * GoHighLevel sync, planned first and run only when allowed. With the flag off,
 * or with no GHL settings, or with no client, the plan is returned as a dry run
 * record and nothing touches the network. An email someone typed into a chat proves
 * nothing about who they are, so a contact is only looked up or changed with a verified
 * binding: a reply the email provider verified, or an approval token a person issued for
 * this thread and this address. The client is passed in by each site
 * (see lib/scholar-ghl-port.ts) so this file can be identical in both repos.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { lifecycleTags, type TagInput } from './ghl-tags';
import { emailHash } from './threads';

export interface GhlPort {
  findContactByEmail(email: string): Promise<{ id?: string } | null>;
  addTags(contactId: string, tags: string[]): Promise<void>;
  addNote(contactId: string, body: string): Promise<void>;
}

export type GhlAction =
  | { op: 'find_contact_by_email' }
  | { op: 'add_tags'; tags: string[] }
  | { op: 'store_thread_id'; note: string };

export interface GhlPlan {
  threadId: string;
  actions: GhlAction[];
}
export interface GhlResult {
  dryRun: boolean;
  planned: GhlAction[];
  executed: string[];
  contactId: string | null;
  /** true only when every planned write went through */
  synced: boolean;
  reason: string;
}

/** What ties a contact to a thread. Nothing in a public request body can become one of these. */
export type ContactBinding =
  | { kind: 'verified_sender'; threadId: string; emailHash: string }
  | { kind: 'human_approval'; token: string };

export function planGhlSync(threadId: string, tagInput: TagInput): GhlPlan {
  return {
    threadId,
    actions: [
      { op: 'find_contact_by_email' },
      { op: 'add_tags', tags: lifecycleTags(tagInput) },
      { op: 'store_thread_id', note: `Scholar chat thread_id: ${threadId}` },
    ],
  };
}

type Env = Record<string, string | undefined>;

export function ghlSyncAllowed(env: Env): boolean {
  return env.SCHOLAR_GHL_SYNC_ENABLED === 'true' && Boolean(env.GHL_API_KEY) && Boolean(env.GHL_LOCATION_ID);
}

const approvalMac = (secret: string, threadId: string, emailHash: string, expires: string) => createHmac('sha256', secret).update(`${threadId}.${emailHash}.${expires}`).digest('hex');

/** Issued by a person's own tool, never by a route. Good for one thread, one address and a limited time. */
export function issueContactApproval(secret: string, threadId: string, emailHash: string, expiresAt: number): string {
  if (secret.length < 16) throw new Error('approval secret is too short');
  return `${expiresAt}.${approvalMac(secret, threadId, emailHash, String(expiresAt))}`;
}

export function bindingHolds(binding: ContactBinding | null | undefined, threadId: string, emailHash: string, env: Env, now: number = Date.now()): boolean {
  if (!binding) return false;
  if (binding.kind === 'verified_sender') return binding.threadId === threadId && binding.emailHash === emailHash;
  const secret = env.SCHOLAR_CONTACT_APPROVAL_SECRET ?? '';
  const m = binding.token.match(/^(\d{10,16})\.([0-9a-f]{64})$/);
  if (secret.length < 16 || !m || Number(m[1]) <= now) return false;
  return timingSafeEqual(Buffer.from(m[2], 'hex'), Buffer.from(approvalMac(secret, threadId, emailHash, m[1]), 'hex'));
}

/** The email is used for the contact lookup only. It is never put in the returned record. */
export async function runGhlSync(plan: GhlPlan, email: string, deps: { env: Env; port?: GhlPort | null; binding?: ContactBinding | null }): Promise<GhlResult> {
  const base = { planned: plan.actions, executed: [] as string[], contactId: null as string | null, synced: false };
  if (!ghlSyncAllowed(deps.env)) return { ...base, dryRun: true, reason: 'flag off or GHL settings missing' };
  if (!deps.port) return { ...base, dryRun: true, reason: 'no GHL client' };
  if (!bindingHolds(deps.binding, plan.threadId, emailHash(email), deps.env)) return { ...base, dryRun: true, reason: 'contact not verified, held for a person' };
  try {
    const contact = await deps.port.findContactByEmail(email);
    base.executed.push('find_contact_by_email');
    if (!contact?.id) return { ...base, dryRun: false, reason: 'contact not found, nothing written' };
    base.contactId = contact.id;
    for (const a of plan.actions) {
      if (a.op === 'add_tags') {
        await deps.port.addTags(contact.id, a.tags);
        base.executed.push('add_tags');
      } else if (a.op === 'store_thread_id') {
        await deps.port.addNote(contact.id, a.note);
        base.executed.push('store_thread_id');
      }
    }
    return { ...base, dryRun: false, synced: true, reason: 'synced' };
  } catch {
    return { ...base, dryRun: false, reason: 'GHL call failed, stopped' };
  }
}
