/*
 * GoHighLevel sync, planned first and run only when allowed. With the flag off,
 * or with no GHL settings, or with no client, the plan is returned as a dry run
 * record and nothing touches the network. The client is passed in by each site
 * (see lib/scholar-ghl-port.ts) so this file can be identical in both repos.
 */
import { lifecycleTags, type TagInput } from './ghl-tags';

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
  reason: string;
}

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

/** The email is used for the contact lookup only. It is never put in the returned record. */
export async function runGhlSync(plan: GhlPlan, email: string, deps: { env: Env; port?: GhlPort | null }): Promise<GhlResult> {
  const base = { planned: plan.actions, executed: [] as string[], contactId: null as string | null };
  if (!ghlSyncAllowed(deps.env)) return { ...base, dryRun: true, reason: 'flag off or GHL settings missing' };
  if (!deps.port) return { ...base, dryRun: true, reason: 'no GHL client' };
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
    return { ...base, dryRun: false, reason: 'synced' };
  } catch {
    return { ...base, dryRun: false, reason: 'GHL call failed, stopped' };
  }
}
