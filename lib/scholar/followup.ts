/*
 * Follow up email drafts. A draft is data for a person to review. Nothing here
 * sends anything, and no send path exists in this code. Each draft is built from
 * the visitor's own thread summary, not from a stock template, and it passes the
 * same output guard as chat replies.
 * This file is identical in both site repos (see SHARED.sha256).
 */
import { CARDS, REPLIES } from './knowledge';
import { screenOutput } from './guard';
import { normalEmail, type FollowupDraft, type ThreadSummary } from './threads';
import type { SiteId, TopicKey } from './types';

const STOCK_OPENERS = /^\s*(hi\b|hello\b|hey\b|dear\b|greetings\b|good (morning|afternoon|evening)\b|i hope this (email|note|message) finds you|hope you are (doing )?well|just (checking|following) (in|up)|thank you for (reaching out|contacting|your interest)|thanks for reaching out|to whom it may concern)/i;

/** Rule checks for any draft, however it was written. Empty list means the draft is acceptable. */
export function draftViolations(draft: { subject: string; body: string }): string[] {
  const out: string[] = [];
  if (STOCK_OPENERS.test(draft.body)) out.push('stock_opener');
  if (STOCK_OPENERS.test(draft.subject)) out.push('stock_subject');
  // the signature line is the only place a draft may name a person
  const body = draft.body.replace(/\n\nNoel Pena\s*$/, '');
  const screened = screenOutput(`${draft.subject}\n${body}`, { intent: 'method', visitorText: '', fromModel: true });
  for (const v of screened.violations) out.push(v);
  return out;
}

type Env = Record<string, string | undefined>;

function pageRef(site: SiteId, topic: TopicKey): string {
  const card = CARDS[topic];
  return site === 'circuit'
    ? `The public page for this is ${card.pageTitle}, at ${card.path} on this site.`
    : `The public page for this is ${card.pageTitle}, on The Circuit Method site.`;
}

/** reply+<thread id>@<domain>, or null when the server has no reply domain. */
export function replyAddress(threadId: string, env: Env): string | null {
  return env.SCHOLAR_REPLY_DOMAIN ? normalEmail(`reply+${threadId}@${env.SCHOLAR_REPLY_DOMAIN}`) : null;
}

export function buildFollowupDraft(input: { threadId: string; site: SiteId; summary: ThreadSummary; env?: Env; now?: string; escalated?: boolean }): FollowupDraft {
  const { summary, site } = input;
  const env = input.env ?? {};
  // a thread that already went to a person stays with a person
  const special = summary.inquiry || summary.sensitive || summary.special || input.escalated === true;
  const route: FollowupDraft['route'] = special ? 'cira' : 'standard';
  const cardTopic: TopicKey | null = summary.topic !== 'general' && summary.topic !== 'booth_vendor' && summary.topic !== 'inquiry' ? summary.topic : null;
  const who = [summary.role ? `you work in ${summary.role}` : '', summary.meeting ? `you care about ${summary.meeting}` : ''].filter(Boolean).join(' and ');

  let subject: string;
  const lines: string[] = [];
  if (summary.booth) {
    subject = 'Your question about a booth or vendor spot';
    lines.push('You asked in the site chat about a booth or vendor spot.', 'That is not something the method pages cover, so a person will answer you directly.');
  } else if (summary.special) {
    subject = 'Your request from the site chat';
    lines.push('You left a personal request in the site chat.', 'That is one for a person, not for the method pages, so a person reads this thread and will answer you.');
  } else if (summary.inquiry) {
    subject = 'Your note about speaking, advisory or research work';
    lines.push(`You asked in the site chat about speaking, advisory or research work${cardTopic ? `, after we talked through ${CARDS[cardTopic].name}` : ''}.`);
    if (who) lines.push(`You said ${who}.`);
    lines.push('To make the first reply useful, say which motion you want to look at: the pipeline review, the forecast call, lead routing, or the approval before something reaches a customer.', 'A person reads this thread and will answer you.');
  } else if (cardTopic) {
    const card = CARDS[cardTopic];
    subject = `Your question about ${card.name}`;
    lines.push(`You asked about ${card.name} in the site chat, so here is the short version to keep.`, card.short);
    if (who) lines.push(`You said ${who}. ${REPLIES.tryThere}`);
    lines.push(pageRef(site, cardTopic));
  } else {
    subject = 'Your question about The Circuit Method';
    lines.push('You asked about The Circuit Method in the site chat, so here is the loop in brief.', CARDS.five_laws.short);
    if (who) lines.push(`You said ${who}.`);
    lines.push(pageRef(site, 'five_laws'));
  }
  lines.push('If a question comes up as you read, reply to this note and it stays in the same thread.', 'Noel Pena');

  let draft = { subject, body: lines.join('\n\n') };
  if (draftViolations(draft).length) {
    draft = { subject: 'Your question about The Circuit Method', body: ['You asked about The Circuit Method in the site chat.', 'A person will read this thread and answer you.', 'Noel Pena'].join('\n\n') };
  }
  // The vendor contact is copied only when the latest message itself asks for a booth, vendor spot or sponsorship, and only if the server names one.
  const vendorCc = summary.boothRequestedNow ? normalEmail(env.SCHOLAR_VENDOR_CC) : null;
  return { threadId: input.threadId, subject: draft.subject, body: draft.body, cc: vendorCc ? [vendorCc] : [], route, threadToken: input.threadId, replyTo: replyAddress(input.threadId, env), status: 'draft', createdAt: input.now ?? new Date().toISOString() };
}
