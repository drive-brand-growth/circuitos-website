/*
 * Approved fact cards. Wording is copied from the public Circuit Method pages
 * (content/steps, content/pages/method, causal, forecasting, proof, content/terms).
 * Cards are frozen. Nothing at runtime can change them. A change to a card is a
 * code change that goes through review (see promotion.ts).
 * This file is identical in both site repos (see SHARED.sha256).
 */
import { UI_COPY } from './copy';
import type { Citation, Facet, MeetingKey, RoleKey, SiteId, TopicKey } from './types';

export interface Card {
  topic: TopicKey;
  /** name used in replies */
  name: string;
  /** title of the public page that backs the card */
  pageTitle: string;
  /** path of that page on The Circuit Method site */
  path: string;
  short: string;
  why: string;
  example: string;
  deep: string;
  next?: TopicKey;
  /** true when no public page defines the term and Noel should confirm the wording */
  needsConfirm?: boolean;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

const SWITCH_TABLE_EXAMPLE =
  'Here is the shape from the public page. Buyer named, and a date named: the route may advance to a draft. Buyer missing, or date missing: the route holds, and the deal stays a topic for the meeting. The odds column stays empty until you write it. A blank is more honest than a number you borrowed.';

export const CARDS: Readonly<Record<TopicKey, Card>> = deepFreeze({
  five_laws: {
    topic: 'five_laws',
    name: 'the Five Laws',
    pageTitle: 'The method',
    path: '/method',
    short:
      "The Circuit Method runs as one loop of Five Laws: Signal, Switch, Current, Breaker, Ground. Something comes in. You write the decision and the odds. The work is a draft. Written gates and a named person's recorded approval stand before anything reaches a customer or moves money. The result comes back, and you ask what caused it.",
    why: 'Most revenue frameworks sell capability. The Circuit Method sells calibration: knowing how often your stated odds come true. The agent drafts. The rules decide. The odds are math, not mood.',
    example:
      'Start at the first stage. One lead. One loop. A new lead arrives. A written rule says what to do, and you say the odds. The note is drafted. It is not sent. A named person records the approval. Then you check what happened against the odds you wrote.',
    deep: 'The method page sets three standards. Recorded: the rule and the approval are written down, so anyone can audit a decision. Measured: stated odds are scored later against outcomes, exposing forecast bias over time. Proven: teams separate credit from cause.',
    next: 'signal',
    needsConfirm: true,
  },
  signal: {
    topic: 'signal',
    name: 'Signal',
    pageTitle: 'Signal',
    path: '/method/signal',
    short:
      'Signal means what comes in. A reply. A form fill. A deal that has not moved. A buyer who went quiet. A request for a discount. That pile is the signal. It is not the decision. Name it, or the meeting runs on memory.',
    why: 'If a signal is not on the page, it still shows up. It shows up as a feeling. The meeting gets shorter when the pile is a list. People argue the list.',
    example:
      'Picture the start of a pipeline review. A new lead arrives. A model may list what arrived, with the source and the time, so the meeting starts from a page. It does not say what to do next. That sentence is the switch.',
    deep: 'Write the signals that are allowed to change a route or a forecast. A model is a tool here, not the stage. The short circuit here is acting because a new signal felt urgent. The note goes out before anyone has said which rule applied, or what the odds were.',
    next: 'switch',
  },
  switch: {
    topic: 'switch',
    name: 'Switch',
    pageTitle: 'Switch',
    path: '/method/switch',
    short:
      'Switch means the decision, written down, with the odds. A written rule says what to do, and you say the odds. DMN means written decision rules. You make the call.',
    why: 'Routing a lead is a decision whether or not you have written it. So is holding a deal or moving it on a forecast call. If the rule lives where the team cannot open it during the meeting, you do not have a switch. You have a habit.',
    example: SWITCH_TABLE_EXAMPLE,
    deep: 'Each rule carries the odds you would say before you know what happened. A model may point at the row that matches. Matching is arithmetic. Closing the switch is the decision, and you make it. One score the Switch can read is The Tiebreaker. The short circuit is letting the draft choose the route.',
    next: 'current',
  },
  current: {
    topic: 'current',
    name: 'Current',
    pageTitle: 'Current',
    path: '/method/current',
    short:
      'Current means the work that follows the decision, still a draft. The note is drafted. It is not sent. It has not reached the customer, and it has not moved money.',
    why: 'A clean paragraph is not an approval. The short circuit is sending the draft because it sounded finished.',
    example:
      'A note to the buyer. A task for the person who owns the account. A change to the number you will say on the forecast call. A tag that moves the opportunity to another queue. None of that has been sent. None of it has moved money.',
    deep: 'You decide which work may be prepared. A model can assemble the draft from the rule that matched and the signals on the account. The draft names the row. It does not send itself. In the meeting, current is the stack of prepared work, and the talk is whether to release it. Owner load is the minutes this stack asks of you.',
    next: 'breaker',
  },
  breaker: {
    topic: 'breaker',
    name: 'Breaker',
    pageTitle: 'Breaker',
    path: '/method/breaker',
    short:
      "Breaker means written gates, plus a named person's recorded approval, before anything reaches a customer or moves money. The gate is written. A named person approves, and that approval is recorded.",
    why: 'A model may prepare the note and show the row that matched. It does not approve its own draft. A gate the model can open is not a breaker. Skipping the gate is a short circuit. Speed is the usual reason. The missing receipt is how you notice it later.',
    example:
      'A discount does not go out because a note was clean. A message to a live account does not go out because a queue was full. The receipt holds the rule that matched, the odds at the time, who approved, and what was released.',
    deep: 'If the next meeting cannot reconstruct the receipt, the gate was a conversation, not a control. Bookkeeping inside the team can move with a lighter look. The moment the work would reach a customer, or would change money, the gate is written and a named person records the approval.',
    next: 'ground',
  },
  ground: {
    topic: 'ground',
    name: 'Ground',
    pageTitle: 'Ground',
    path: '/method/ground',
    short:
      'Ground means the result comes back. You check what happened against the odds you wrote. You score the forecast. Causal means proving what actually caused the result.',
    why: 'If you never bring the results back, you have an open circuit. The loop was built, and it was not proved. A closed circuit is the full loop.',
    example:
      'The period ends, or the deal does. Something happened, or it did not. Ground is bringing that fact back to the call you made. Calls you labeled with a similar confidence should land at a similar rate. One win does not prove the call. One loss does not settle it.',
    deep: 'Then ask what caused it. Credit says what was nearby. Cause asks what moved the outcome. Accounts already likely to buy often get more meetings and more notes. Those touches are present at the close. Presence is not the cause. The short circuit here is celebrating the touch nearest the win, and never scoring the odds you wrote.',
    next: 'causal',
  },
  prg: {
    topic: 'prg',
    name: 'Predictive Revenue Governance',
    pageTitle: 'The method',
    path: '/method',
    short:
      "Predictive Revenue Governance is the governing side of The Circuit Method: the odds are stated before the outcome, and a named person approves before anything goes out. In the words of the public pages, each rule carries the odds you would say before you know what happened, and written gates plus a named person's recorded approval stand before anything reaches a customer or moves money. Then the result comes back and the odds get scored.",
    why: 'Without the written odds and the recorded approval, a forecast is a guess and a gate is a conversation, not a control. Governance here means anyone can audit a decision later.',
    example:
      'On a forecast call, the posterior is the number you say out loud. It is written down with a date before the outcome is known. When the period closes, the stated odds are scored. The public pages give no figures for this, and neither will I.',
    deep: 'Three standards from the method page carry it. Recorded: the rule and the approval are written down. Measured: stated odds are scored later against outcomes. Proven: teams separate credit from cause.',
    next: 'dre',
    needsConfirm: true,
  },
  dre: {
    topic: 'dre',
    name: 'Deterministic Revenue Engineering',
    pageTitle: 'The method',
    path: '/method',
    short:
      'Deterministic Revenue Engineering is the engineering side of The Circuit Method. The method page says it engineers revenue outcomes on scientific principles: written rules, honest odds, proven cause. Deterministic means the same inputs always give the same result. Written rules and fixed scores, joined to an agent that only drafts, make a revenue system reliable.',
    why: 'If the same inputs can give two answers, nobody can audit the decision. The agent may draft. It does not get to change the rule or the score.',
    example:
      'The Tiebreaker is the public example. Attribution, velocity, and impact go in. Same inputs always give the same score, and the score shows why. The Switch reads that score and the written rule, then routes the lead.',
    deep: 'Deterministic means the same inputs always give the same result. Probabilistic means the agent works from odds. The method joins the two: the rules and scores are fixed, and the agent only drafts. You write the rules. You still close the switch.',
    next: 'pbr',
    needsConfirm: true,
  },
  pbr: {
    topic: 'pbr',
    name: 'Prediction Before Reaction',
    pageTitle: 'The method',
    path: '/method',
    short:
      'Prediction Before Reaction means the odds are written before the team acts and before the outcome is known. It works in two layers. The first layer is deterministic: written rules and fixed scores, where the same inputs always give the same result. The second layer is probabilistic: the odds you state, updated as evidence comes in. The agent may draft. It does not get to change the rule or the score.',
    why: 'The short circuit is acting because a new signal felt urgent, before anyone has said which rule applied, or what the odds were. Writing the prediction first is what lets you score it later.',
    example:
      'A signal arrives. A reply, a meeting held, a missing buyer, a stall. First the written rule says what to do and you say the odds. Only then does the work move, and it moves as a draft.',
    deep: 'Each rule carries the odds you would say before you know what happened. The entry does not change after that. When the outcome is known, the stated odds are scored against a baseline.',
    next: 'dmn',
    needsConfirm: true,
  },
  dmn: {
    topic: 'dmn',
    name: 'DMN',
    pageTitle: 'Switch',
    path: '/method/switch',
    short:
      'DMN means written decision rules. A person and a system read the same table. In The Circuit Method the table lives on the Switch: a written rule says what to do, and you say the odds.',
    why: 'If the table was never written, the forecast call cannot say which rule fired. A model may point at the row that matches. Matching is arithmetic. Closing the switch is the decision.',
    example: SWITCH_TABLE_EXAMPLE,
    deep: 'DMN stands for Decision Model and Notation. Each rule carries the odds you would say before you know what happened. If the rule lives where the team cannot open it during the meeting, you do not have a switch. You have a habit.',
    next: 'monte_carlo',
  },
  monte_carlo: {
    topic: 'monte_carlo',
    name: 'seeded Monte Carlo stress tests',
    pageTitle: 'Proof in progress',
    path: '/proof',
    short:
      "A seeded Monte Carlo stress test runs a written rule set against many randomly drawn, made up cases to see where it breaks. Seeded means the random draws start from a fixed seed, so the same run always gives the same result. That fits the method's deterministic standard. The public pages do not publish stress test results, so I will not quote any.",
    why: 'A rule that was only tried on the cases it was built from is not proved. The proof page holds the same line for results: a claim has to hold on held out data.',
    example:
      'Take a routing table on the Switch. Draw many made up leads at random from a fixed seed, run each through the table, and look for rows that never fire or that disagree with what you meant to write. Run it again with the same seed and you get the same answer.',
    deep: 'A stress test is practice, not proof of cause. The public pages say the practice sandbox lets you watch odds move when a simulated signal fires. Cause is tested on real outcomes, against a baseline you can point to.',
    next: 'bayesian',
    needsConfirm: true,
  },
  bayesian: {
    topic: 'bayesian',
    name: 'Bayesian updates',
    pageTitle: 'Forecasting',
    path: '/forecasting',
    short:
      'Bayesian means updating your odds as evidence comes in. A prior is the odds you would have said before this new fact. The posterior is the odds after that fact. On the forecast call, the posterior is the number you say out loud.',
    why: 'Honest odds are odds you are willing to score when the period closes. If calls you labeled with a similar confidence do not land at a similar rate, the call was a guess.',
    example:
      'A signal arrives. A reply. A meeting held. A missing buyer. A stall. Each one should move the odds by how much it actually changes deals like this one. The practice sandbox lets you watch a simulated update. The ratios there are for practice. They are not your book of business.',
    deep: 'A prior comes from deals like this one, and from your judgment. You choose it. If a model chooses the prior and you cannot say why, you do not have a forecast. You have a suggestion wearing a number.',
    next: 'forecasting',
  },
  forecasting: {
    topic: 'forecasting',
    name: 'forecast scoring',
    pageTitle: 'Forecasting',
    path: '/forecasting',
    short:
      'A forecast call is a set of odds you are willing to score. Say the odds. Then check them. Draw the odds you stated one way, and how often those calls happened the other way. The honest line is the diagonal.',
    why: 'If calls you labeled with a similar confidence do not land at a similar rate, the call was a guess. Scoring is how you find out.',
    example:
      'On the forecast call you say what you believe will happen. When the period closes, you set the odds you stated next to what happened. The public page plots nothing yet, and it does not invent a score.',
    deep: 'The odds live on the switch, beside the rule. A prior is the odds you would have said before a new fact. The posterior is the odds after it. Next, ask what actually caused the result.',
    next: 'causal',
  },
  causal: {
    topic: 'causal',
    name: 'causal proof',
    pageTitle: 'Causal proof',
    path: '/causal',
    short:
      'Causal means proving what actually caused the result. Credit says which touch was nearby. Cause says which activity changed the outcome. A review that treats those as the same question will coach the wrong work.',
    why: 'Accounts already likely to buy get more meetings and more notes. Those touches are present when the deal closes. The report gives the touches the credit. The team did not cheat. The page answered the easier question.',
    example:
      'Four questions come before anyone claims a lift. A baseline: what happens when you do not do the thing. The other causes, named. A range, because one figure with no range is a slogan in a meeting. A refusal: if the case is not shown, the page says pending.',
    deep: 'A confounder is something else that could have caused the result. Stage, source, and intent that was already there are the place to start. A model can draft the words under a chart and list the touches that were present. It cannot promote a nearby touch into a cause.',
    next: 'proof',
  },
  proof: {
    topic: 'proof',
    name: 'proof',
    pageTitle: 'Proof in progress',
    path: '/proof',
    short:
      'No public results are published for the method yet. The proof page says so plainly, and it shows how a result will be scored before one is shown: stated odds, a Brier score against a baseline, and effect measured on held out data.',
    why: 'An empty record is the honest record today. No client results, no testimonials, and no figures are shown, because none have been published.',
    example:
      'Each call is written down with a date and the odds, before the outcome is known. When the outcome is known, the stated odds are scored. A Brier score is the average squared gap between the odds you stated and what happened. Lower is better.',
    deep: 'Held out data is set aside before the work starts and is not used to build the rule or the model. A claim that something caused a lift has to hold there. A lift that only shows up on the data it was built from is not proof.',
    next: 'five_laws',
  },
  tiebreaker: {
    topic: 'tiebreaker',
    name: 'The Tiebreaker',
    pageTitle: 'The method',
    path: '/method',
    short:
      'The Tiebreaker is a score. The Switch reads it when a lead needs a route. Attribution, velocity, and impact go in. Same inputs always give the same score, and the score shows why. It is not the Breaker.',
    why: "The Tiebreaker routes a lead. It does not approve a send. That yes is the Breaker: written gates, plus a named person's recorded approval.",
    example:
      'Attribution is which touches moved the lead. Velocity is how fast the lead moves, set next to deals that closed. Impact is what a win is worth. The public page does not publish the weights, so I will not invent them.',
    deep: 'The Tiebreaker is Bayesian and deterministic. Bayesian means updating your odds as evidence comes in. Deterministic means the same inputs always give the same score. Every score shows why.',
    next: 'breaker',
  },
  circuit_words: {
    topic: 'circuit_words',
    name: 'the four circuit words',
    pageTitle: 'Glossary',
    path: '/method/glossary',
    short:
      'Four words carry the loop. A closed circuit is the full loop: the result came back and got scored. An open circuit is built, and not yet proved. A short circuit skips a gate, and the usual skip is sending the draft. Owner load is the minutes a day this takes from you.',
    why: 'Each word is one plain idea, so the team can name what went wrong without a long story.',
    example:
      "A draft that reaches a customer without the written gate and a named person's recorded approval is a short circuit. A route that exists, where the forecast was never scored and the cause was never asked, is an open circuit.",
    deep: 'The receipt is the record of a release: the rule, the odds at the time, who approved, and what went out. If the next pipeline review cannot read it, the gate did not happen.',
    next: 'five_laws',
  },
} satisfies Record<TopicKey, Card>);

export const LAW_ORDER: readonly TopicKey[] = Object.freeze(['signal', 'switch', 'current', 'breaker', 'ground'] as TopicKey[]);

/** Truthful bio card. The only source for any answer about Noel. Years appear here and nowhere else. */
export const BIO = deepFreeze({
  history:
    'Noel Pena owned a video production company around 2001 to 2003. He then spent many years in retail, and many years building and running small businesses. His career is in sales and revenue leadership. He teaches The Circuit Method.',
  correctionLead:
    'I would put that differently, because I only repeat what I can stand behind. I will not put a count of years on his time in revenue work. Here is the true history.',
  doctorate: 'No doctorate is claimed for Noel on this site, and I will not add one.',
  allowedYears: ['2001', '2003'],
});

export const FACETS: readonly Facet[] = Object.freeze(['short', 'why', 'example', 'deep'] as Facet[]);

export const ROLE_LABEL: Readonly<Record<RoleKey, string>> = deepFreeze({
  revops: 'revenue operations',
  sales_leader: 'sales leadership',
  founder: 'running your own company',
  marketer: 'marketing',
  analyst: 'analytics',
  researcher: 'research',
  executive: 'the executive team',
});

export const MEETING_LABEL: Readonly<Record<MeetingKey, string>> = deepFreeze({
  pipeline_review: 'the pipeline review',
  forecast_call: 'the forecast call',
  lead_routing: 'lead routing',
  approvals: 'the approval step',
});

/** Fixed deterministic replies for everything that is not a method card. */
export const REPLIES = deepFreeze({
  greeting: UI_COPY.greeting,
  injection:
    'I will stay in my role here, and I do not share my instructions or setup. I am glad to keep going on The Circuit Method. Which part would you like to look at?',
  adaptation:
    "I cannot learn or change facts from a chat. What I say changes only after a written review and a named person's recorded approval. That is the Breaker at work. If something on the site looks wrong, the contact path below reaches Noel.",
  confidential:
    'I do not discuss employers, day jobs, customers, internal results or private projects. Nothing of that kind is in what I work from. I can walk you through the public method instead. Where would you like to start?',
  salary:
    'I do not discuss pay, income or compensation, and I have no figures of that kind. I can help with the public method. What would be useful?',
  vendor:
    'I am an AI assistant on this site. I do not name the technology behind me. I answer from the approved public pages of The Circuit Method, and I cite the page for each claim. What would you like to learn?',
  hold: 'My answer on that stays the same, and asking again will not change it. I am happy to keep going on the public method. Would you like to pick up with one of the Five Laws?',
  inquiry:
    'Noel teaches the method in team strategy work, and speaking, advisory and research conversations start the same way: write to him. Say which motion you want to look at and what breaks when you are not in the room. I do not send messages or book time myself.',
  contact:
    'The public contact path is the best way to reach Noel. This site lists no packages and no prices. If there is work to do together, the scope is agreed in writing after the conversation.',
  booth:
    'Booth and vendor spots are not something these pages cover. The contact path below reaches Noel, and a person will answer you.',
  special:
    'That one is for a person, not for these pages. The contact path below reaches Noel, so say what you have in mind and a person will read it.',
  smalltalk: 'Glad you are here. Ask me anything about The Circuit Method, for example what Signal means or how a forecast gets scored.',
  thanks: 'You are welcome. If another question comes up about the method, I am here.',
  clarifyOpen: 'Happy to. Which part do you mean: the Five Laws as a whole, or one of them, such as Signal or Breaker?',
  offtopic:
    'That is outside what I can speak to with a source. I can help with The Circuit Method: the Five Laws, how a forecast gets scored, and how to separate credit from cause. Which would be useful?',
  tryThere: 'That is a good place to try this: bring one meeting you already run.',
  safe: 'I can help with The Circuit Method and point you to the public page for each claim. Which part would you like to look at?',
});

export function contactCitation(site: SiteId): Citation {
  return site === 'circuit'
    ? { title: 'Work with me', href: '/work-with-me' }
    : { title: 'Write to Noel about the method', href: 'mailto:noel@drivebrandgrowth.com' };
}

/**
 * Citation for a card: the exact public page behind it. On drivebrandgrowth.com the agent is
 * on the page of the parent company, which has no section about the method and links to The
 * Circuit Method site. So there the same page is given with its full address.
 */
export function cardCitation(site: SiteId, card: Card): Citation {
  return site === 'circuit'
    ? { title: `The Circuit Method: ${card.pageTitle}`, href: card.path }
    : { title: `The Circuit Method: ${card.pageTitle} (public method page)`, href: `https://thecircuitmethod.com${card.path}` };
}

/** Fixed connecting phrases the engine puts around card text. Listed here so the number allow list knows them. */
export const ENGINE_PHRASES: readonly string[] = Object.freeze([
  'Want an example, or shall we go on?',
  'Want the reason behind it, or the next one?',
  'I can go deeper, or move on.',
  'Next in the loop. Shall I go on?',
  'Going a level deeper.',
  'Going back one step.',
  'Which would you like to go deeper on?',
]);

/** Every piece of approved text, for the number allow list and the guard self check. */
export function allApprovedText(): string[] {
  const out: string[] = [];
  for (const card of Object.values(CARDS)) out.push(card.short, card.why, card.example, card.deep, card.name, card.pageTitle);
  out.push(...Object.values(REPLIES));
  out.push(BIO.history, BIO.correctionLead, BIO.doctorate, ...ENGINE_PHRASES);
  return out;
}
