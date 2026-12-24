/*
 * Visitor facing labels for the chat widget. Kept apart from the cards so the
 * browser bundle stays small. No vendor or model is named anywhere here.
 * This file is identical in both site repos (see SHARED.sha256).
 */
import type { SiteId } from './types';

export const UI_COPY = Object.freeze({
  name: 'The Scholar',
  aiLabel: 'AI assistant',
  launcherLabel: 'Open chat with the Scholar, an AI assistant',
  closeLabel: 'Close chat',
  dialogLabel: 'Chat with the Scholar, an AI assistant',
  greeting:
    'I am an AI assistant on this site. I teach The Circuit Method in plain words and point to the public page behind each claim. What are you working on?',
  placeholder: 'Ask about the method',
  send: 'Send',
  thinking: 'Thinking',
  error: 'That did not go through. Please try again in a moment.',
  sources: 'Source',
  emailOffer: 'Want this sent to you? Leave your email.',
  emailLabel: 'Your email',
  emailSend: 'Send it to me',
  emailThanks: 'Saved. A person reviews each note before it goes out.',
  emailNotSaved: 'Your note was not saved, so nobody will see it. Please use the contact link on this site instead.',
  emailFailed: 'That did not go through, so nothing was saved. Please try again in a moment.',
  emailError: 'That email address does not look right.',
  footnote: 'AI assistant. Answers come from the public method pages.',
});

export const STARTERS: Readonly<Record<SiteId, readonly string[]>> = Object.freeze({
  dbg: Object.freeze(['What are the Five Laws?', 'How does a forecast get scored?', 'What does Breaker mean?']),
  circuit: Object.freeze(['What are the Five Laws?', 'How does a forecast get scored?', 'What does Breaker mean?']),
});
