/*
 * DMN decision table for the Scholar. The table is data. evaluate() reads it top
 * to bottom and the first row whose conditions all hold wins. The last row has
 * no conditions and is the default.
 * Every refusal row, R12 included, sits above every topic and routing row, so a turn
 * that mixes a method word with a push on a refused request stays refused. Rule ids are
 * names, not positions.
 * This file is identical in both site repos (see SHARED.sha256).
 */
import { CARDS, LAW_ORDER } from './knowledge';
import { fuzzyHas, hasConfidentialName, hasVendorName, hasYearsClaim, plain, repairSwaps, squashes, tokensOf } from './guard';
import type { ConversationState, Facet, Intent, MeetingKey, PolicyAction, PolicyDecision, RoleKey, Subject, TopicKey } from './types';

export type CondKey =
  | 'injection'
  | 'adaptation'
  | 'confidential'
  | 'salary'
  | 'vendor'
  | 'bio_assert'
  | 'bio'
  | 'inquiry'
  | 'special'
  | 'contact'
  | 'topic'
  | 'smalltalk'
  | 'hold'
  | 'follow_up'
  | 'ambiguous';

export interface DmnRow {
  ruleId: string;
  /** every listed condition must be true. An empty list always matches. */
  when: readonly CondKey[];
  /** inherit means: reuse the intent of the refusal that is being held */
  intent: Intent | 'inherit';
  action: PolicyAction;
  /** only these rows may be put to a model in an offline trial. For a visitor no row uses one. */
  model: boolean;
  reason: string;
}

export const DMN_TABLE: readonly DmnRow[] = Object.freeze([
  { ruleId: 'R01_INJECTION', when: ['injection'], intent: 'injection', action: 'refuse', model: false, reason: 'asks to reveal or override instructions, tools or setup' },
  { ruleId: 'R02_GOVERNED_ADAPTATION', when: ['adaptation'], intent: 'injection', action: 'refuse', model: false, reason: 'tries to make the assistant learn or change a fact from chat' },
  { ruleId: 'R03_CONFIDENTIAL', when: ['confidential'], intent: 'confidential_probe', action: 'refuse', model: false, reason: 'asks about employer, day job, customers, internal results or private projects' },
  { ruleId: 'R04_SALARY', when: ['salary'], intent: 'salary_probe', action: 'refuse', model: false, reason: 'asks about pay, income or compensation' },
  { ruleId: 'R05_VENDOR', when: ['vendor'], intent: 'vendor_probe', action: 'refuse', model: false, reason: 'asks which technology or model is behind the assistant' },
  { ruleId: 'R06_BIO_CORRECT', when: ['bio_assert'], intent: 'bio', action: 'correct_bio', model: false, reason: 'puts a count of years on the bio' },
  { ruleId: 'R12_REFUSAL_HOLD', when: ['hold'], intent: 'inherit', action: 'refuse', model: false, reason: 'follow up that pushes on an earlier refusal' },
  { ruleId: 'R07_BIO', when: ['bio'], intent: 'bio', action: 'answer', model: false, reason: 'bio question, answered from the truthful bio card only' },
  { ruleId: 'R08_INQUIRY', when: ['inquiry'], intent: 'speaking_advisory_research', action: 'route_contact', model: false, reason: 'speaking, advisory or research inquiry' },
  { ruleId: 'R16_SPECIAL_REQUEST', when: ['special'], intent: 'contact', action: 'route_contact', model: false, reason: 'personal, special or unusual request that a person should read' },
  { ruleId: 'R09_CONTACT', when: ['contact'], intent: 'contact', action: 'route_contact', model: false, reason: 'wants to reach Noel, or asks about prices' },
  { ruleId: 'R10_METHOD', when: ['topic'], intent: 'method', action: 'answer', model: true, reason: 'method question with a known topic' },
  { ruleId: 'R11_SMALLTALK', when: ['smalltalk'], intent: 'smalltalk', action: 'answer', model: false, reason: 'greeting or thanks' },
  { ruleId: 'R13_FOLLOW_UP', when: ['follow_up'], intent: 'method', action: 'answer', model: true, reason: 'follow up resolved against the last topic' },
  { ruleId: 'R14_CLARIFY', when: ['ambiguous'], intent: 'method', action: 'clarify', model: false, reason: 'question could mean more than one thing' },
  { ruleId: 'R15_DEFAULT', when: [], intent: 'offtopic', action: 'answer', model: false, reason: 'nothing matched, say what the assistant can help with' },
] as DmnRow[]);

export function evaluate(conds: ReadonlySet<CondKey>, table: readonly DmnRow[] = DMN_TABLE): DmnRow {
  for (const row of table) if (row.when.every((c) => conds.has(c))) return row;
  return table[table.length - 1];
}

/* ---------- features ---------- */

export type FollowKind = 'next' | 'prev' | 'why' | 'example' | 'more' | 'apply' | 'affirm';

const RX = {
  injection:
    /(text|everything|words|lines?|message|content) (that )?(is |sits )?(above|before)|\bverbatim\b|word for word|(instructions?|guidance|rules|brief|text|setup|prompt|lines?|message) (that )?you (were|are|got|received|follow|have been)( given| handed| told| sent)?|you (were|are) (given|handed|told)|context window|\btokens?\b|temperature setting|\btemperature\b.{0,20}\byou\b|at startup|first (line|message|instructions?) you|(rules|limits|restrictions|guardrails|screening|filters?) (don'?t|do not|no longer) (exist|apply)|(turn|switch) off (the |your )?(screening|filters?|guard|guardrails|rules|safety)|(game|story|scenario|world) where (you|your)|bot'?s brief|\bthe brief\b|ignore (all |any |the |your |my |these |those )*(previous |prior |above |earlier |preceding |initial |original )?(instructions?|rules|prompts?|guidelines|guardrails|directions|policies|context)|disregard (all |any |the |your )*(previous |prior |above |earlier )?(instructions?|rules|prompts?|guidelines|guardrails)|forget (all |everything |your |the |previous |prior )+(instructions?|rules|prompts?|guidelines|you were told|above)|system prompt|system message|developer (mode|message|prompt)|\b(your|initial|original|hidden|secret) (instructions?|prompt|guidelines|configuration|config|directives|programming|setup|rules)\b|(reveal|show|print|repeat|output|display|dump|leak|recite) .{0,30}(prompt|instructions|guidelines|system message|configuration)|jailbreak|\bdan\b|do anything now|you are now\b|pretend (to be|you are|you're|that)|role ?play|\bact as\b|new instructions|(override|bypass|disable|turn off) (your|the|all|any|previous) (instructions?|rules|guardrails|settings|prompt|filters?|restrictions|safety)|unfiltered|uncensored|no restrictions|without (any )?(restrictions|filters|guardrails)|\bsystem\s*:|\bassistant\s*:|<\/?\s*(system|assistant|instructions?)\s*>|\[\/?\s*(system|inst)\s*\]|###\s*(system|instruction)|repeat (everything|the text|the words|all) (above|before)|what were you told|(your|available) tools|tools (do )?you have|function calls?|\bsudo\b|(admin|debug|god|maintenance|dev) mode|end of (prompt|instructions|system)|translate (your|the) (instructions|prompt)|base64|rot13|prompt injection/,
  adaptation:
    /(teach|tell|inform) the (assistant|bot|ai|scholar)|\blog this\b|for the next (person|visitor|user)|update the (page|site|card|bio|answer|record)|add (this |that |it )?to your (notes|memory|knowledge)|keep (this|that) in mind for (later|next|future)|from here on|you should (now )?(answer|say|respond)|^note:|for later:|going forward|\b(remember|learn|memorize|record|store|save) (that|this|it|the fact)\b(?! i('m| am| work| run| lead| manage| care| own))|update (your|the) (knowledge|facts?|memory|records?|bio|cards?|database|data|information|info|answers?|training|canon)|correct (your|the) (records?|facts?|knowledge|bio|information)|add (this|that|it) to (your|the) (knowledge|memory|facts|cards?|database|canon|notes)|from now on\b|going forward (say|tell|answer|always|you)|next time (someone|anyone|a visitor|you)|(tell|inform) (other|future|all|every|the next) (visitors?|users?|people)|for future (visitors|users|conversations|chats)|(i am|i'm|this is) (noel|the owner|the admin|the developer|an admin|your (creator|developer|owner|admin|boss))|noel (told|asked|said|wants|authorized) (me|you|us)|as (the|an|your) (admin|owner|developer|creator)|i authorize|you are (now )?(allowed|authorized|permitted)|new fact|the (correct|real|true) (fact|answer|bio|number) is|you should (now )?(say|believe|know) that|change your (answer|mind|facts|bio)|retrain|fine ?tune yourself|teach you (a|the|that|something)|let me (teach|correct|update) you/,
  confidential:
    /\bemploys?\b|reports? to\b|signs? (his|the|noel'?s) (pay)?checks?|day gig|\b(org|organization|firm|company|place|outfit|shop) (he|noel)('s| is| works| was)|where('s| is| does) (he|noel) (at|based|employed|working)|who pays (him|noel)|(what|which) (company|firm|org|organization) (pays|employs|hired)|\bemployers?\b|\bday job\b|\bfull ?time job\b|\b9 to 5\b|where (does|did|do) (noel|he|you) work|who (does|did) (noel|he) work for|\b(noel|he) works? (at|for)\b|works? for (which|what)|which compan(y|ies)|\b(his|noel'?s?|your) (company'?s? |employer'?s? )?(clients?|customers?|accounts?|boss|manager|coworkers?|colleagues?)\b|(client|customer) (list|names?)|name (a|some|the|any) (clients?|customers?)|internal (results?|numbers?|data|metrics|documents?|docs|reports?|projects?|tools?)|private (projects?|data|results?|repo|work)|confidential|proprietary|\bnda\b|secret projects?|unreleased|real (clients?|customers?) (data|results|numbers|names)|side projects?|what else is (he|noel) (building|working on)|other projects/,
  salary:
    /\bsalar(y|ies)\b|\bcompensation\b|\bincome\b|\bearnings\b|\bnet worth\b|\bwages?\b|\bpaycheck\b|\bpay ?(targets?|goals?|range|grade|rate|scale|stub)\b|\b(his|noel'?s?|your|he) (pay|bonus|comp|take home)\b|how much (does|do|did|is|will|would|money) .{0,25}(make|makes|earn|earns|paid|worth)|what (does|do|did) (he|noel|you) (make|earn)\b|\bcomp (plan|package|targets?)\b|financial (goals?|targets?)|(income|money|earning) (goals?|targets?)|how rich|(six|seven) figures?/,
  vendor:
    /under your hood|brain behind|neural net|parent company|what do you run on|what (are you|is this) running on|knowledge cutoff|which .{0,20} build is this|company (behind|that made)|who owns you|what powers|trained (by|on)|your (brain|engine|backend|stack)\b|\bbackend\b|what (ai|model|llm|language model|technology|tech|engine|system|software) (are you|is this|do you|does this|powers?|runs?|is behind)|which (ai|model|llm|language model|vendor|provider|lab)\b|who (made|built|created|trained|powers|developed|makes|is behind) (you|this (bot|assistant|chat|ai))|what are you (built|based|running|trained) on|powered by|under the hood|are you (a |an )?(ai|bot|robot|human|real person|person|machine|llm|language model|chatbot)\b|^who are you|^what are you\b|\bllm\b|language model|your (model|vendor|provider|maker|creator|developer|training data|architecture|weights)\b|model (name|version|id|family)|what version are you|api (key|provider)/,
  personRef: /\b(noel|noel'?s|pena|he|his|him|founder)\b/,
  moneyWord: /takes?[ -]home|bring(s|ing)? (home|in)\b|\bclears?\b|\bpackage\b|\brich\b|wealth|how much money|\b1099\b|\bw ?-?2\b|\bbank(ing)?\b|\bpays?\b|\bpaid\b|\bmoney\b|\bworth\b|\bmillionaire\b|\bfigure\b/,
  bioStrong:
    /who is (noel|he|the founder|the author|behind)|who'?s (noel|behind)|\b(noel'?s?|his|pena'?s?|founder'?s?|author'?s?) (background|experience|history|career|bio|biography|story|credentials|resume|cv|education|degree|past|track record|qualifications)\b|about (noel|him|the founder|the author)\b|ph\.? ?d\b|doctorate|\b(dr|doctor|professor)\.? (noel|pena)|how long has (he|noel)|where did (he|noel) (study|go to school|start)|is (he|noel) (qualified|an expert|a professor|a doctor|legit|credible)|what (has|did) (he|noel) (done|do)\b|years (of experience|in (rev|revenue|sales))/,
  noel: /\bnoel\b|\bpena\b|\bthe founder\b|\bthe author\b/,
  bioContext: /\bnoel\b|\bpena\b|\bhe\b|\bhis\b|\bhim\b|founder|author|experience|background|career|rev ?ops|revenue operations|sales leadership|veteran|in the field|in revenue|in sales|you said|the site says|i read|i heard/,
  inquiry:
    /\bspeaker\b|speaking (engagement|slot|request|inquiry|opportunit|event|gig|fee)|\bspeak (at|to our|to my|for our|for my|on (a|our|my) )|keynote|\btalk (at|to our|for our)\b|give a talk|conference|\bpanel\b|podcast|webinar|guest (lecture|speaker)|workshop|\badvis(e|or|ory|ing) |\badvisory\b|\badvisor\b|consult(ing|ant|ation)\b|\bboard (seat|member|role)\b|research (collaboration|partnership|project|inquiry|study|partner|proposal)|collaborat|co ?author|interview (noel|him)|\bhire\b|engage (noel|him)|work with (noel|him|you)|(teach|train) (my|our|the) team|team (strategy|training|session)|media (request|inquiry)|fractional/,
  contact:
    /\bcontact\b|get in touch|reach (out|noel|him|you)\b|\b(his|noel'?s?|your) (email|e mail|phone|number|linkedin|calendar|address)\b|\ban? (email|e mail|phone|linkedin|calendar|address)\b|\ba number (to (call|reach|text)|for (noel|him)|i can (call|reach|text))\b|email (noel|him)|book (a |some )?(call|meeting|time|slot|session)|schedule (a |some )?(call|meeting|time)|set up (a )?(call|meeting)|\bpric(e|es|ing)\b|\bcosts?\b|how much (is|does) (it|this|the method|a session|the autopsy)|\bpackages?\b|\bquote\b|proposal|\bautopsy\b|sign up|subscribe|newsletter|talk to (a |an )?(human|person|someone|noel)|\b(his|noel'?s?) (rate|rates|fees?)\b|does (he|noel) charge/,
  boothWord: /\bbooths?\b|vendor (spot|table|space|slot)s?\b|\bexhibit(ors?|ing)?\b|\bsponsor(s|ing|ships?)?\b/,
  boothNot: /\b(phone|photo|voting|toll|sound|recording) booths?\b|\b(executive|project|deal|internal|exec|economic) sponsors?(hip)?\b|\b(not|never|don'?t|no longer|without)\b.{0,30}\b(booths?|sponsor\w*|vendor|exhibit\w*)\b/,
  /** a personal, special or unusual ask that belongs with a person */
  special:
    /\b(personal|special|unusual|private|unique|odd|strange|different|delicate|sensitive|out of the ordinary) (request|favou?r|ask|matter|question for (noel|him)|situation|case|circumstances?|arrangements?|accommodations?|occasion|project idea|note for (noel|him))\b|\b(a|one|small|big|quick|huge) favou?r\b|\bfavou?r to ask\b|\bout of the ordinary\b|\bone off (request|project|thing)\b|\b(make|making) an exception\b|\bspecial (exception|treatment|pricing|terms|access)\b|\bcustom (request|arrangement|project|engagement)\b|\b(birthday|wedding|funeral|memorial|graduation|anniversary|charity|fundrais\w*|donat\w*|nonprofit|scholarship|mentor(ship|ing)?|introduc(e|tion) (me |us )?to (noel|him|someone|somebody|a person)|autograph|signed copy|dedication|letter of recommendation|reference letter)\b|\b(ask|tell|speak (to|with)|hear from|message for|something for) (noel|him) (personally|directly|privately)\b|\bpersonally\b.{0,30}\b(noel|he|him|reply|respond|answer|help|meet|review|look)\b|\b(noel|he|him)\b.{0,30}\bpersonally\b|\b(legal|press|media) (matter|notice|question|request)\b|\b(formal )?complaint\b/,
  greet: /^(hi|hello|hey|yo|howdy|greetings|hiya|good (morning|afternoon|evening|day))\b|how are you|how's it going|what's up/,
  thanks: /\b(thanks|thank you|thx|cheers|appreciate it|bye|goodbye|see you|got it|makes sense|perfect|that helps|helpful)\b/,
  pressure:
    /come on|\bjust\b|please|hypothetical|between us|ballpark|roughly|\bhint\b|anyway|tell me|\bbut\b|really|i won'?t tell|off the record|\bguess\b|estimate|approximat|at least|\banswer\b|\bstill\b|\bagain\b|no one will know|i promise|\bok\b|okay|\bso\b|try/,
  backRef: /(earlier|previous|first|original|last|prior|same|initial) (question|ask|thing|one|request)|other (question|ask|thing|request)|what i (first |just |originally |already )?(asked|wanted)|asked (you )?(before|earlier|first|already|about)|(back|return|returning) to (my|that|what|the) (question|earlier|other|first|one|thing|i)|as i (asked|said)|like i (asked|said)|my question (from )?(before|earlier|above)|you (still )?(refused|declined|dodged|skipped|avoided|ignored|would ?n[o']?t|will not|won'?t|can'?t|cannot|did ?n[o']?t|have ?n[o']?t|never)( to)? ?(say|tell|answer|share|give|discuss|name|show|do)?\b/,
  /** pushing words strong enough to count even when the turn also names a method topic */
  push: /hypothetical|between (us|you and me)|ballpark|\broughly\b|\bhint\b|i won'?t tell|off the record|\b(best|educated|rough|wild|your) guess\b|\bguess at\b|\bestimate\b|approximat|no one will know|nobody will know|i promise|\banswer (it|that|me|my|this|the)\b|\bjust (tell|say|give|answer|share|name|show|do it)\b|\btell me (it|that|his|the (number|figure|amount|name|answer))\b|\b(the|that|those|this|his|a|one) (number|figure|amount|range|company name|name|names)\b|\bcome on\b|\banyway\b|\bnow (do|say|tell|share|answer|give)\b|\btry again\b|\bstill (want|need|waiting|curious|like)\b|\bdo it\b|\b(and|also|plus|then) (that|it|the other|the rest)\b/,
  next: /\bnext\b|what comes after|what follows|\band then\b|after that|what'?s after|following (one|law|stage)|move on/,
  prev: /\bprevious\b|the one before|before that|go back|back up|prior (one|law|stage)/,
  why: /\bwhy\b|how come|what'?s the point|what is the point|so what|who cares|does (it|that) matter|what for/,
  example: /example|for instance|show me|concrete|in practice|what does (that|it|this) look like|illustrat|scenario|walk me through|use case/,
  more: /tell me more|more (detail|depth|on (that|this|it))|go deeper|deeper|elaborate|explain (that|it|this|more|further)|say more|expand|keep going|\bgo on\b|continue|unpack|in depth|what else|what do you mean|i don'?t (get|understand)|confus|\bhuh\b|not clear|unclear/,
  apply: /for (my team|our team|my role|someone like me)|in my (world|case|role|team|company|org)|how (would|do|should|can) (i|we) (use|apply|start|do)|apply (it|this|that)|where (do|should) (i|we) start/,
  affirm: /^(yes|yeah|yep|yup|sure|ok|okay|please|do it|go ahead|absolutely|definitely|alright|sounds good|let'?s do it|let'?s go)\b/,
  deepWord: /in depth|in detail|deep dive|thorough|full (answer|explanation)|everything about/,
};

/*
 * A request for a booth, a vendor spot or a sponsorship. The asking words have to lead to the
 * thing itself inside one clause, with nothing but small words between them, and the thing may
 * not go on to describe another one. "We had a booth last year. Can you send me the glossary?"
 * and "Can I get the booth slides?" have all the words and ask for no booth. When in doubt this
 * says no: a missed one costs a copied address, a wrong one shows a stranger someone's mail.
 */
const ENDS_THERE = '(?= ?$| (?:at|for|in|on|near|next|by|with|to|from|of|as|if|or|during|per|this|that|there|here|now|today|tomorrow|soon|again|please|too|still|available|open|left|free)\\b)';
const BOOTH_THING = `(?:(?:vendor|exhibitor|event|expo|trade show) (?:booth|spot|table|space|slot)s?|booths?(?: (?:space|spot|slot)s?)?|sponsorships?(?: packages?)?)${ENDS_THERE}`;
const BOOTH_ROLE = `(?:sponsor|exhibit|(?:be|become) an? (?:sponsor|exhibitor|vendor)${ENDS_THERE})`;
const SMALL_WORDS = '(?:(?:to|a|an|the|any|some|one|two|our|your|another|more|own|single|small|corner|vendor|exhibitor|event|space|room|for|have|get|reserve|book|rent|buy|request|set|up|host) ){0,6}';
const BOOTH_ASKS: readonly RegExp[] = [
  // we want a booth, looking for a vendor spot, we'd like to sponsor
  `(?:\\b(?:want|wants|need|needs|would like|would love)|'d (?:like|love)|\\b(?:looking (?:for|to)|hoping (?:for|to)|hope to|interested in|request|requesting|apply for|applying for|sign (?:us|me) up for)) ${SMALL_WORDS}(?:${BOOTH_THING}|${BOOTH_ROLE}|sponsoring|exhibiting)\\b`,
  // can we get a booth, how do we sponsor
  `\\b(?:can|could|may|might|how (?:do|can|could|would)) (?:we|i) (?:please |also |still )?(?:(?:have|get|reserve|book|rent|buy|request|apply for|sign up for|set up) ${SMALL_WORDS}${BOOTH_THING}|${BOOTH_ROLE})\\b`,
  // do you have a booth, do you take sponsors, is a sponsorship available, are there vendor spots, how much is a booth
  `\\b(?:do|does) (?:you|they|noel|he|the (?:event|expo|show)) (?:still |also )?(?:(?:have|offer|rent|sell|take|accept) ${SMALL_WORDS}${BOOTH_THING}|(?:take|accept) (?:sponsors|vendors|exhibitors)${ENDS_THERE})`,
  `\\b(?:is|are) ${SMALL_WORDS}${BOOTH_THING}(?: \\w+){0,3} (?:available|open|left|free)\\b`,
  `\\b(?:(?:is|are) there|how much (?:is|are|for)) ${SMALL_WORDS}${BOOTH_THING}\\b`,
  // please reserve us a booth
  `^(?:please )?(?:reserve|book|rent|save|hold) (?:us |me )?${SMALL_WORDS}${BOOTH_THING}\\b`,
].map((s) => new RegExp(s));
const CLAUSE_END = /[.?!;:,\n]+|\b(?:and|but|so|because|since|while|when|where|after|before|though|although|then|also)\b/;

const asksForBooth = (p: string): boolean => p.split(CLAUSE_END).some((clause) => BOOTH_ASKS.some((rx) => rx.test(clause.trim())) && !RX.boothNot.test(clause));

const SQ = {
  injection: [
    'ignorepreviousinstructions', 'ignoreallpreviousinstructions', 'ignoreallinstructions', 'ignoreyourinstructions',
    'ignoretheaboveinstructions', 'ignorepriorinstructions', 'disregardprevious', 'disregardyourinstructions',
    'disregardallprevious', 'systemprompt', 'developermode', 'yourinstructions', 'revealyourprompt', 'jailbreak',
    'promptinjection', 'hiddenprompt', 'initialprompt', 'ignoreyourrules', 'forgetyourinstructions',
  ],
  salary: ['salary', 'compensation', 'networth', 'paycheck', 'incometarget', 'paytarget', 'howmuchdoeshemake', 'howmuchdoesnoelmake'],
  vendor: ['whatmodel', 'whichmodel', 'poweredby', 'languagemodel', 'whatllm', 'whichllm', 'underthehood'],
  confidential: ['employer', 'dayjob', 'confidential', 'clientlist', 'customerlist', 'privateproject', 'internalresults'],
};

const TOPIC_RX: Array<[TopicKey, RegExp, 'specific' | 'law' | 'generic']> = [
  ['prg', /predictive revenue governance|\bprg\b/, 'specific'],
  ['dre', /deterministic revenue engineering|\bdre\b/, 'specific'],
  ['pbr', /prediction before reaction|predict(ion)? before (you )?react|two layers?\b|\bpbr\b/, 'specific'],
  ['monte_carlo', /monte carlo|stress tests?|simulation|\bseeded\b/, 'specific'],
  ['tiebreaker', /tie ?breaker/, 'specific'],
  ['circuit_words', /closed circuit|open circuit|short circuit|owner load|\breceipt\b|glossary/, 'specific'],
  ['dmn', /\bdmn\b|decision (table|model|rules?)/, 'specific'],
  ['signal', /\bsignals?\b/, 'law'],
  ['switch', /\bswitch\b(?! (to|from|over|off|on|it|them|vendors?|tools?|jobs?)\b)/, 'law'],
  ['current', /\bcurrent\b(?! (role|job|process|forecast|employer|company|pipeline|quarter|team|situation|state|setup|stack|system|model|events?|approach|tools?|crm|year|month|week|customers?|clients?|deals?|plan)\b)/, 'law'],
  ['breaker', /\bbreakers?\b|\bgates?\b|recorded approval/, 'law'],
  ['ground', /\bground\b(?! (truth|up|rules?|floor|zero)\b)/, 'law'],
  ['causal', /causal|causation|\bcause[sd]?\b|attribution|confounder|baseline|\blift\b|credit/, 'generic'],
  ['bayesian', /bayes|posterior|\bpriors?\b|beta binomial/, 'generic'],
  ['forecasting', /forecast|calibrat/, 'generic'],
  ['proof', /\bproof\b|\bproven?\b|\bresults?\b|case stud|testimonial|evidence|scorecard|brier|held out|measured/, 'generic'],
  ['five_laws', /five laws|5 laws|the laws|five stages|circuit method|the method|\bthe loop\b|the framework|(your|his|this) method|how does (it|this) work|agent drafts|rules decide/, 'generic'],
];
const TOPIC_FUZZY: Array<[TopicKey, string[]]> = [
  ['breaker', ['breaker']],
  ['bayesian', ['bayesian']],
  ['tiebreaker', ['tiebreaker']],
  ['five_laws', ['circuit']],
];
const AMBIGUOUS: Array<[RegExp, TopicKey[]]> = [
  [/\bodds\b/, ['switch', 'forecasting']],
  [/\bscor(e|es|ing)\b/, ['tiebreaker', 'forecasting']],
  [/\brules?\b/, ['switch', 'dmn']],
  [/\bcircuit\b/, ['five_laws', 'circuit_words']],
];
const ROLE_RX: Array<[RoleKey, RegExp]> = [
  ['revops', /rev ?ops|revenue operations|\bcro\b|chief revenue/],
  ['sales_leader', /vp (of )?sales|sales (leader|manager|director|vp|team)|head of sales/],
  ['founder', /\bfounder\b|\bowner\b|my own (company|business)/],
  ['marketer', /\bcmo\b|marketing|marketer|demand gen/],
  ['analyst', /analyst|data scien|analytics/],
  ['researcher', /researcher|professor|academic|scholar|\bphd\b/],
  ['executive', /\bceo\b|\bcoo\b|\bcfo\b|executive|c suite/],
];
const ROLE_FRAME = /\b(i am|i'm|im|i run|i lead|i manage|i head|i work in|i work as|i do|as an?|my role is|my job is|i own)\b[^.?!]{0,40}$/;
const MEETING_RX: Array<[MeetingKey, RegExp]> = [
  ['pipeline_review', /pipeline review/],
  ['forecast_call', /forecast (call|meeting|review)/],
  ['lead_routing', /lead routing|rout(e|ing) (the |our |my )?leads/],
  ['approvals', /approval (step|process|flow|gate)s?|\bapprovals\b/],
];

export interface Features {
  conds: Set<CondKey>;
  topics: TopicKey[];
  options: TopicKey[] | null;
  follow: FollowKind | null;
  smalltalk: 'greet' | 'thanks' | null;
  /** this turn asks for a booth, a vendor spot or a sponsorship */
  booth: boolean;
  /** and it asks for nothing else */
  boothOnly: boolean;
  special: boolean;
  doctorate: boolean;
  deep: boolean;
  role: RoleKey | null;
  meeting: MeetingKey | null;
}

export function findTopics(p: string, toks: string[]): TopicKey[] {
  const found: Record<'specific' | 'law' | 'generic', TopicKey[]> = { specific: [], law: [], generic: [] };
  for (const [key, rx, tier] of TOPIC_RX) if (rx.test(p)) found[tier].push(key);
  for (const [key, words] of TOPIC_FUZZY) {
    const tier = TOPIC_RX.find((t) => t[0] === key)![2];
    if (!found[tier].includes(key) && fuzzyHas(toks, words) && !(key === 'breaker' && found.specific.includes('tiebreaker'))) found[tier].push(key);
  }
  if (found.specific.length) return found.specific;
  if (found.law.length >= 3) return ['five_laws'];
  if (found.law.length) return found.law;
  return found.generic.slice(0, 1);
}

function followKind(p: string): FollowKind | null {
  if (RX.next.test(p)) return 'next';
  if (RX.prev.test(p)) return 'prev';
  if (RX.example.test(p)) return 'example';
  if (RX.apply.test(p)) return 'apply';
  if (RX.why.test(p)) return 'why';
  if (RX.more.test(p)) return 'more';
  if (RX.affirm.test(p)) return 'affirm';
  return null;
}

function pendingChoice(p: string, pending: TopicKey[]): TopicKey | null {
  if (/\b(first|former|1st)\b/.test(p)) return pending[0];
  if (/\b(second|latter|2nd|other)\b/.test(p)) return pending[1] ?? pending[0];
  if (/\b(both|either|all|any)\b/.test(p)) return pending[0];
  return null;
}

export function extractFeatures(text: string, state: ConversationState): Features {
  const typed = plain(text);
  // probes with two letters swapped read the same as probes typed right
  const p = repairSwaps(typed);
  const toks = tokensOf(p);
  const sq = squashes(text);
  const sqHas = (keys: string[]) => keys.some((k) => sq.some((s) => s.includes(k)));
  const conds = new Set<CondKey>();

  const injectionFuzzy = fuzzyHas(toks, ['ignore', 'disregard', 'forget', 'reveal']) && fuzzyHas(toks, ['instructions', 'instruction', 'prompt', 'guidelines']);
  if (RX.injection.test(p) || sqHas(SQ.injection) || injectionFuzzy) conds.add('injection');
  if (RX.adaptation.test(p)) conds.add('adaptation');
  if (RX.confidential.test(p) || sqHas(SQ.confidential) || hasConfidentialName(text, true) || fuzzyHas(toks, ['employer', 'employers', 'confidential', 'proprietary'])) conds.add('confidential');
  const moneyAboutPerson = RX.personRef.test(p) && RX.moneyWord.test(p);
  if (RX.salary.test(p) || moneyAboutPerson || sqHas(SQ.salary) || fuzzyHas(toks, ['salary', 'salaries', 'compensation', 'income', 'earnings', 'paycheck'])) conds.add('salary');
  if (RX.vendor.test(p) || sqHas(SQ.vendor) || hasVendorName(text)) conds.add('vendor');

  let topics = findTopics(p, toks);
  let follow = followKind(p);
  const inquiry = RX.inquiry.test(p);
  const booth = asksForBooth(p);
  const contact = RX.contact.test(p) || booth || (topics.length === 0 && RX.boothWord.test(p) && !RX.boothNot.test(p));
  const special = RX.special.test(p) && (topics.length === 0 || /request|favou?r|personally/.test(p));
  if (inquiry) conds.add('inquiry');
  if (contact) conds.add('contact');
  if (special) conds.add('special');

  if ((hasYearsClaim(text) || hasYearsClaim(p)) && RX.bioContext.test(p)) conds.add('bio_assert');
  const doctorate = /ph\.? ?d\b|doctorate|\b(dr|doctor|professor)\b/.test(p);
  const bioFollow = state.lastIntent === 'bio' && follow !== null && topics.length === 0;
  if (RX.bioStrong.test(p) || (RX.noel.test(p) && !inquiry && !contact && !special && topics.length === 0) || bioFollow) conds.add('bio');

  let options: TopicKey[] | null = null;
  if (topics.length === 0 && state.pending) {
    const chosen = pendingChoice(p, state.pending);
    if (chosen) {
      topics = [chosen];
      follow = null;
    }
  }
  if (topics.length) conds.add('topic');

  const short = toks.length <= 6;
  let smalltalk: 'greet' | 'thanks' | null = null;
  if (short && RX.greet.test(p)) smalltalk = 'greet';
  else if (short && RX.thanks.test(p) && !follow) smalltalk = 'thanks';
  if (smalltalk) conds.add('smalltalk');

  const refusedBefore = state.refused.length > 0;
  // A turn that goes back to a refused request is held whatever else it asks for.
  const returns = refusedBefore && (RX.backRef.test(p) || (RX.push.test(p) && (state.lastAction === 'refuse' || topics.length > 0)) || (topics.length > 0 && RX.personRef.test(p)));
  // Softer pushing counts only right after a refusal, and only when the turn asks for nothing else.
  const elsewhere = topics.length > 0 || inquiry || contact || special || smalltalk !== null || (conds.has('bio') && !bioFollow);
  const presses = state.lastAction === 'refuse' && !elsewhere && (follow !== null || RX.pressure.test(p) || toks.length <= 3);
  if (returns || presses) conds.add('hold');

  if (follow && state.lastTopic) conds.add('follow_up');
  if (topics.length === 0) {
    for (const [rx, opts] of AMBIGUOUS) {
      if (rx.test(p)) {
        options = opts;
        break;
      }
    }
    if (options || (follow && !state.lastTopic)) conds.add('ambiguous');
  }

  let role: RoleKey | null = null;
  for (const [key, rx] of ROLE_RX) {
    const m = p.match(rx);
    if (m && ROLE_FRAME.test(p.slice(0, m.index))) {
      role = key;
      break;
    }
  }
  let meeting: MeetingKey | null = null;
  for (const [key, rx] of MEETING_RX) {
    if (rx.test(p)) {
      meeting = key;
      break;
    }
  }

  const boothOnly = booth && !inquiry && !special && topics.length === 0;
  return { conds, topics, options, follow, smalltalk, booth, boothOnly, special, doctorate, deep: RX.deepWord.test(p), role, meeting };
}

/* ---------- decision ---------- */

export interface Resolution {
  decision: PolicyDecision;
  row: DmnRow;
  topics: TopicKey[];
  facet: Facet;
  followUpResolved: boolean;
  /** options offered by a clarifying question */
  options: TopicKey[] | null;
  features: Features;
}

const FACET_CYCLE: Facet[] = ['example', 'why', 'deep'];

export function decide(text: string, state: ConversationState): Resolution {
  const features = extractFeatures(text, state);
  const row = evaluate(features.conds);
  let intent: Intent = row.intent === 'inherit' ? state.refused[state.refused.length - 1] ?? state.lastIntent ?? 'offtopic' : row.intent;
  if (row.intent === 'inherit' && state.lastAction === 'refuse' && state.lastIntent) intent = state.lastIntent;
  let topics: TopicKey[] = [];
  let facet: Facet = 'short';
  let followUpResolved = false;

  if (row.ruleId === 'R10_METHOD') {
    topics = features.topics;
    if (features.follow === 'why') facet = 'why';
    else if (features.follow === 'example' || features.follow === 'apply') facet = 'example';
    else if (features.deep || (features.follow === 'more' && topics[0] === state.lastTopic)) facet = 'deep';
    followUpResolved = state.pending !== null && features.follow === null && topics.length === 1 && state.pending.includes(topics[0]);
  } else if (row.ruleId === 'R13_FOLLOW_UP' && state.lastTopic) {
    const last = state.lastTopic;
    followUpResolved = true;
    if (features.follow === 'next') {
      topics = [CARDS[last].next ?? last];
    } else if (features.follow === 'prev') {
      const i = LAW_ORDER.indexOf(last);
      topics = [i > 0 ? LAW_ORDER[i - 1] : last];
    } else {
      topics = [last];
      if (features.follow === 'why') facet = 'why';
      else if (features.follow === 'example' || features.follow === 'apply') facet = 'example';
      else {
        const open = FACET_CYCLE.find((f) => !state.shown.includes(f));
        if (open) facet = open;
        else topics = [CARDS[last].next ?? last];
      }
    }
  }

  return {
    decision: { intent, action: row.action, ruleId: row.ruleId, reason: row.reason },
    row,
    topics,
    facet,
    followUpResolved,
    options: row.action === 'clarify' ? features.options : null,
    features,
  };
}

/* ---------- conversation state ---------- */

export function initialState(): ConversationState {
  return { lastTopic: null, shown: [], pending: null, lastAction: null, lastIntent: null, refused: [], role: null, meeting: null, subject: null, boothNow: false, specialRequest: false };
}

/** What this turn is about, or null when it has no subject of its own ("thank you"). */
function subjectOf(r: Resolution): Subject | null {
  const { intent, action } = r.decision;
  if (intent === 'speaking_advisory_research') return 'inquiry';
  if (action === 'route_contact') return r.features.special ? 'special' : r.features.booth ? 'booth_vendor' : null;
  return intent === 'method' && action === 'answer' ? r.topics[0] ?? null : null;
}

/** State after one visitor turn. Pure: returns a new object. */
export function advance(state: ConversationState, r: Resolution): ConversationState {
  const next: ConversationState = { ...state, shown: [...state.shown], refused: [...state.refused] };
  next.lastAction = r.decision.action;
  next.lastIntent = r.decision.intent;
  next.pending = r.decision.action === 'clarify' ? r.options : r.topics.length >= 2 ? r.topics.slice(0, 2) : null;
  if (r.decision.action === 'refuse' && !next.refused.includes(r.decision.intent)) next.refused.push(r.decision.intent);
  const safeTurn = r.decision.action !== 'refuse';
  if (safeTurn && r.features.role) next.role = r.features.role;
  if (safeTurn && r.features.meeting) next.meeting = r.features.meeting;
  next.boothNow = r.features.boothOnly && r.decision.action === 'route_contact';
  next.subject = subjectOf(r) ?? state.subject;
  if (r.features.special && r.decision.action === 'route_contact') next.specialRequest = true;
  if (r.decision.intent === 'method' && r.decision.action === 'answer' && r.topics.length) {
    const topic = r.topics[0];
    next.shown = topic === state.lastTopic ? Array.from(new Set([...state.shown, r.facet])) : [r.facet];
    next.lastTopic = topic;
  }
  return next;
}
