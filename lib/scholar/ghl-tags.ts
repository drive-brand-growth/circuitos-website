/*
 * Lifecycle tags for GoHighLevel. Pure function. It never emits, adds or
 * removes the follow-up-due tag: that tag belongs to people and workflows.
 * This file is identical in both site repos (see SHARED.sha256).
 */
export type TagChannel = 'web_chat' | 'form' | 'email_reply';
export interface TagFlags {
  routedToCira?: boolean;
  /** set only when the referral source is explicitly known */
  referral?: 'brian-dobson' | 'branch-warren';
  /** set only when payment status is explicitly known */
  payment?: 'paid' | 'pending-payment';
}
export interface TagInput {
  channel: TagChannel;
  intent: string;
  topic?: string | null;
  source?: string | null;
  status: string;
  flags?: TagFlags;
}

const CHANNEL_SOURCE: Record<TagChannel, string> = { web_chat: 'web-chat', form: 'form', email_reply: 'email-reply' };
const BLOCKED = 'follow-up-due';
const REFERRALS = new Set(['brian-dobson', 'branch-warren']);
const PAYMENTS = new Set(['paid', 'pending-payment']);

const slug = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

export function lifecycleTags(input: TagInput): string[] {
  const flags = input.flags ?? {};
  const tags: string[] = [];
  const add = (key: string, value: string | null | undefined) => {
    const v = value ? slug(value) : '';
    if (v) tags.push(`${key}: ${v}`);
  };
  add('intent', input.intent);
  add('topic', input.topic);
  // referral and payment words are never taken from free input, only from the explicit flags below
  const source = input.source && !REFERRALS.has(slug(input.source)) ? input.source : CHANNEL_SOURCE[input.channel];
  add('source', source ?? CHANNEL_SOURCE[input.channel]);
  const status = PAYMENTS.has(slug(input.status)) ? '' : input.status;
  add('status', status);
  if (flags.routedToCira === true) tags.push('handled-by: cira');
  if (flags.referral && REFERRALS.has(flags.referral)) tags.push(`source: ${flags.referral}`);
  if (flags.payment && PAYMENTS.has(flags.payment)) tags.push(`status: ${flags.payment}`);
  return Array.from(new Set(tags)).filter((t) => !t.includes(BLOCKED));
}
