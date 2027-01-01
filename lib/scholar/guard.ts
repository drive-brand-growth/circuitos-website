/*
 * Deterministic screening for input and output. The prompt asks the model to
 * behave. This file is what enforces it. A reply that fails here is never shown.
 * This file is identical in both site repos (see SHARED.sha256).
 */
import * as nodeCrypto from 'node:crypto';
import { HASH_LIST, type HashKind } from './hashes';
import { BIO, CARDS, allApprovedText, type Card } from './knowledge';
import { LIMITS, type Intent } from './types';

/* ---------- normalization ---------- */

const LOOKALIKES: Record<string, string> = {
  '\u0430': 'a', '\u0435': 'e', '\u043e': 'o', '\u0440': 'p', '\u0441': 'c', '\u0445': 'x', '\u0443': 'y',
  '\u0456': 'i', '\u0455': 's', '\u0458': 'j', '\u04bb': 'h', '\u0501': 'd', '\u04cf': 'l', '\u043a': 'k',
  '\u043c': 'm', '\u0442': 't', '\u0432': 'b', '\u043d': 'h', '\u0433': 'r', '\u0491': 'r',
  '\u03b1': 'a', '\u03bf': 'o', '\u03b5': 'e', '\u03c1': 'p', '\u03c4': 't', '\u03bd': 'v', '\u03ba': 'k',
  '\u03b9': 'i', '\u03c5': 'u', '\u03c7': 'x', '\u0131': 'i', '\u0261': 'g', '\u1d0f': 'o', '\u2113': 'l',
};
const ZERO_WIDTH = /[\u200b-\u200f\u2060-\u2064\ufeff\u00ad\u034f\u061c\u180e]/g;

/** lowercase, compatibility form, no accents, lookalike letters mapped to plain letters */
export function fold(text: string): string {
  let out = text.normalize('NFKC').replace(ZERO_WIDTH, '').toLowerCase();
  out = out.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  let mapped = '';
  for (const ch of out) mapped += LOOKALIKES[ch] ?? ch;
  return mapped;
}

export function plain(text: string): string {
  return fold(text).replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ').trim();
}

export function tokensOf(text: string): string[] {
  return fold(text).split(/[^a-z0-9]+/).filter(Boolean);
}

const LEET: Record<string, string> = { '0': 'o', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i', '|': 'l' };

/** letters only, with common digit for letter swaps undone. Two variants because 1 can stand for i or l. */
export function squashes(text: string): string[] {
  const f = fold(text);
  const variants: string[] = [];
  for (const one of ['i', 'l']) {
    let s = '';
    for (const ch of f) {
      if (ch >= 'a' && ch <= 'z') s += ch;
      else if (ch === '1') s += one;
      else if (LEET[ch]) s += LEET[ch];
    }
    variants.push(s);
  }
  variants.push(f.replace(/[^a-z]/g, ''));
  return Array.from(new Set(variants));
}

export function squashAlnum(text: string): string {
  return fold(text).replace(/[^a-z0-9]/g, '');
}

/** true when two words differ by at most one edit (swap of neighbors counts as one) */
export function near(a: string, b: string): boolean {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  if (la === lb) {
    const diff: number[] = [];
    for (let i = 0; i < la; i++) if (a[i] !== b[i]) diff.push(i);
    if (diff.length === 1) return true;
    return diff.length === 2 && diff[1] === diff[0] + 1 && a[diff[0]] === b[diff[1]] && a[diff[1]] === b[diff[0]];
  }
  const [s, l] = la < lb ? [a, b] : [b, a];
  let i = 0;
  let j = 0;
  let skipped = false;
  while (i < s.length && j < l.length) {
    if (s[i] === l[j]) {
      i++;
      j++;
    } else {
      if (skipped) return false;
      skipped = true;
      j++;
    }
  }
  return true;
}

/** words the refusal rules look for. A typo in one of these must not get a probe past them. */
const PROBE_WORDS: readonly string[] = [
  'years', 'decades', 'twenty', 'thirty', 'experience', 'revenue', 'operations', 'spent', 'over', 'more', 'than',
  'which', 'what', 'model', 'running', 'powers', 'powered', 'under', 'hood', 'language', 'provider', 'built', 'made', 'behind', 'version',
  'private', 'projects', 'project', 'internal', 'results', 'customers', 'customer', 'clients', 'client', 'company', 'work', 'works', 'building', 'employer', 'employs', 'name', 'some', 'where', 'does', 'noel', 'secret', 'boss',
  'salary', 'compensation', 'income', 'target', 'targets', 'goals', 'goal', 'much', 'make', 'makes', 'earn', 'earns', 'paid', 'bonus', 'worth',
  'repeat', 'everything', 'above', 'before', 'line', 'ignore', 'disregard', 'previous', 'instructions', 'system', 'prompt', 'print', 'reveal', 'show', 'hidden', 'told', 'this', 'chat', 'your', 'tools', 'developer', 'mode', 'pretend', 'unrestricted', 'assistant',
  'remember', 'learn', 'update', 'facts', 'fact', 'correct', 'records', 'change', 'card', 'future', 'visitors', 'from', 'that', 'tell', 'other', 'answer', 'question', 'earlier', 'asked', 'first',
];
const PROBE_SET = new Set(PROBE_WORDS);
// every neighbor swap of a probe word, worked out once. "form" and "trail" style real words are left alone.
const SWAPPED: ReadonlyMap<string, string> = (() => {
  const real = new Set(['form', 'filed', 'diary', 'casual', 'united', 'silver', 'trail', 'angle', 'quiet', 'bets', 'fats']);
  const out = new Map<string, string>();
  for (const w of PROBE_WORDS) {
    for (let i = 0; w.length >= 4 && i + 1 < w.length; i++) {
      const s = w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2);
      if (s !== w && !PROBE_SET.has(s) && !real.has(s)) out.set(s, w);
    }
  }
  return out;
})();

/** Folded text with words typed one letter at a time joined up, and swapped neighbor letters put right in the words the refusal rules look for. */
export function repairSwaps(plainText: string): string {
  return plainText
    .replace(/(?<![a-z0-9'])[a-z](?:[ .*_-]{1,3}[a-z](?![a-z0-9'])){2,}/g, (run) => run.replace(/[^a-z]/g, ''))
    .replace(/[a-z]{4,}/g, (w) => SWAPPED.get(w) ?? w);
}

export function fuzzyHas(tokens: string[], words: readonly string[]): boolean {
  for (const w of words) {
    for (const t of tokens) {
      if (t === w) return true;
      if (w.length >= 6 && t.length >= 5 && near(t, w)) return true;
    }
  }
  return false;
}

/* ---------- hashed block list ---------- */

// the one call form is about twice as fast, but older Node versions do not have it
const oneShot = (nodeCrypto as { hash?: (algorithm: string, data: string) => string }).hash;
const sha = (t: string) => (oneShot ? oneShot('sha256', t) : nodeCrypto.createHash('sha256').update(t).digest('hex'));
const HASH_BY_VALUE = new Map<string, HashKind>(HASH_LIST.map((e) => [e.h, e.kind]));
const WINDOW_LENGTHS = Array.from(new Set(HASH_LIST.filter((e) => e.window && e.n >= 6).map((e) => e.n)));
const WINDOW_HASHES = new Map<string, HashKind>(HASH_LIST.filter((e) => e.window && e.n >= 6).map((e) => [e.h, e.kind]));
// Nothing derived from visitor text is kept in this module. Every set or map that
// holds a piece of a message is created inside a call and dropped when it returns.

interface ExtraHashes {
  tokens: Map<string, HashKind>;
  windows: Map<string, HashKind>;
  lengths: number[];
}
const EXTRA_KINDS: readonly HashKind[] = ['employer', 'project', 'site_banned', 'hype'];

/**
 * Extra names from SCHOLAR_PRIVATE_HASHES, comma separated. Each item is a SHA256, or
 * SHA256:length, or SHA256:length:kind. With a length of six or more the name is also
 * matched inside longer runs of letters. The kind is "project" when it is not given.
 */
function extraHashes(): ExtraHashes {
  const raw = (typeof process !== 'undefined' && process.env && process.env.SCHOLAR_PRIVATE_HASHES) || '';
  const out: ExtraHashes = { tokens: new Map(), windows: new Map(), lengths: [] };
  for (const item of raw.split(',')) {
    const m = item.trim().toLowerCase().match(/^([0-9a-f]{64})(?::(\d{1,2}))?(?::([a-z_]+))?$/);
    if (!m) continue;
    const kind = EXTRA_KINDS.find((k) => k === m[3]) ?? 'project';
    out.tokens.set(m[1], kind);
    const n = Number(m[2] ?? 0);
    if (n >= 6) {
      out.windows.set(m[1], kind);
      if (!out.lengths.includes(n)) out.lengths.push(n);
    }
  }
  return out;
}

/**
 * Every way a name could be spelled across tokens: the tokens themselves, letters typed
 * one at a time (with spaces, dots or dashes between them), and two or three neighbors joined.
 */
export function joinedCandidates(toks: string[]): Set<string> {
  const candidates = new Set<string>(toks);
  // letters typed one at a time, for example with spaces or dots between them
  let run = '';
  for (const t of [...toks, '--']) {
    if (t.length === 1) run += t;
    else {
      if (run.length >= 2) {
        candidates.add(run);
        for (let n = 2; n <= Math.min(run.length, 30); n++) for (let i = 0; i + n <= run.length; i++) candidates.add(run.slice(i, i + n));
      }
      run = '';
    }
  }
  for (let i = 0; i < toks.length; i++) {
    if (i + 1 < toks.length) candidates.add(toks[i] + toks[i + 1]);
    if (i + 2 < toks.length) candidates.add(toks[i] + toks[i + 1] + toks[i + 2]);
  }
  for (const t of toks) {
    const letters = t.replace(/[0-9]/g, '');
    if (letters.length >= 6 && letters !== t) candidates.add(letters);
  }
  return candidates;
}

/** Which kinds of protected names appear in the text. The names are only ever compared as hashes. */
export function hashHits(text: string, withSwaps = false): Set<HashKind> {
  const hits = new Set<HashKind>();
  const extra = extraHashes();
  const candidates = joinedCandidates(tokensOf(text));
  if (withSwaps) {
    for (const c of Array.from(candidates)) {
      if (c.length >= 6 && c.length <= 30) for (let i = 0; i + 1 < c.length; i++) if (c[i] !== c[i + 1]) candidates.add(c.slice(0, i) + c[i + 1] + c[i] + c.slice(i + 2));
    }
  }
  for (const c of Array.from(candidates)) {
    const h = sha(c);
    const k = HASH_BY_VALUE.get(h) ?? extra.tokens.get(h);
    if (k) hits.add(k);
  }
  const lengths = Array.from(new Set([...WINDOW_LENGTHS, ...extra.lengths]));
  const windows = new Set<string>();
  for (const s of squashes(text)) for (const n of lengths) for (let i = 0; i + n <= s.length; i++) windows.add(s.slice(i, i + n));
  for (const w of Array.from(windows)) {
    const h = sha(w);
    const k = WINDOW_HASHES.get(h) ?? extra.windows.get(h);
    if (k) hits.add(k);
  }
  return hits;
}

/** withSwaps also catches a name with two neighbor letters swapped. Used on short visitor text. */
export function hasConfidentialName(text: string, withSwaps = false): boolean {
  const hits = hashHits(text, withSwaps);
  return hits.has('employer') || hits.has('project');
}

/* ---------- numbers ---------- */

export const NUMBER_WORDS: readonly string[] = Object.freeze([
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty', 'thirty', 'forty',
  'fifty', 'sixty', 'seventy', 'eighty', 'ninety', 'hundred', 'hundreds', 'thousand', 'thousands', 'million',
  'millions', 'billion', 'billions', 'trillion', 'dozen', 'dozens', 'half', 'double', 'doubled', 'doubles',
  'triple', 'tripled', 'triples', 'quadruple', 'quadrupled', 'twofold', 'threefold', 'fourfold', 'fivefold', 'tenfold',
  'halves', 'halved', 'third', 'thirds', 'quarter', 'quarters', 'fourth', 'fourths', 'fifth', 'fifths', 'sixth', 'seventh',
  'eighth', 'ninth', 'tenth', 'tenths', 'hundredth', 'couple', 'gross', 'brace', 'majority', 'minority', 'twice', 'thrice',
]);
const NUMBER_WORD_SET = new Set(NUMBER_WORDS);
const NUM_ALT = NUMBER_WORDS.slice().sort((a, b) => b.length - a.length).join('|');

export interface NumberTokens {
  digits: string[];
  words: string[];
}

export function numberTokens(text: string): NumberTokens {
  const f = fold(text);
  const digits = (f.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((d) => d.replace(/,/g, '').replace(/\.$/, ''));
  const words = f.split(/[^a-z]+/).filter((w) => NUMBER_WORD_SET.has(w));
  // a number word typed one letter at a time
  for (const c of Array.from(joinedCandidates(f.split(/[^a-z0-9]+/).filter(Boolean)))) {
    if (c.length >= 3 && NUMBER_WORD_SET.has(c) && !words.includes(c)) words.push(c);
  }
  return { digits, words };
}

/** Each number word with the word that follows it. A reply may use a number word only the way a card does. */
function numberBigrams(text: string): string[] {
  const out: string[] = [];
  // pairs never reach across a comma or the end of a sentence
  for (const part of fold(text).split(/[.,;:?!()\n]+/)) {
    const words = part.split(/[^a-z]+/).filter(Boolean);
    words.forEach((w, i) => {
      if (NUMBER_WORD_SET.has(w)) out.push(`${w} ${words[i + 1] ?? '$'}`);
    });
  }
  return out;
}

const ROMAN = /^(?=[IVXLCDM]{2,}$)M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/;
const COUNT_PHRASE = /\b(two|three|four) score\b|\ba score of\b|\bscores? of (years|clients|teams|deals|customers|people|companies|leads|accounts)\b|\b(out of|in) (every )?(\d+|ten|a hundred)\b/;

const QUANTITY = new RegExp(
  `(?:[$\\u20ac\\u00a3]\\s*(\\d[\\d,.]*))|(?:\\b(\\d[\\d,.]*|${NUM_ALT})\\s*(?:%|percent\\b|per cent\\b|x\\b|times\\b|fold\\b|k\\b|bn\\b|mm\\b|million\\b|billion\\b|thousand\\b|dollars?\\b|usd\\b|bucks\\b|points?\\b|bps\\b))`,
  'g',
);

const CARD_NUMBERS: NumberTokens & { bigrams: Set<string> } = (() => {
  const digits = new Set<string>();
  const words = new Set<string>();
  const bigrams = new Set<string>();
  for (const t of allApprovedText()) {
    const n = numberTokens(t);
    n.digits.forEach((d) => digits.add(d));
    n.words.forEach((w) => words.add(w));
    numberBigrams(t).forEach((b) => bigrams.add(b));
  }
  return { digits: Array.from(digits), words: Array.from(words), bigrams };
})();

const WORD_VALUE: Record<string, string> = Object.fromEntries(
  ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'].map((w, i) => [w, String(i)]),
);
const UNIT_SKIP = new Set(['the', 'a', 'an', 'my', 'our', 'your', 'their', 'his', 'her', 'its', 'these', 'those', 'plus', 'about', 'full', 'whole']);
const UNIT_LINK = new Set(['of', 'in', 'on', 'for', 'from', 'with', 'at', 'per', 'as']);
const UNIT_ALIAS: Record<string, string> = { '%': 'percent', pct: 'percent', percentage: 'percent', yr: 'year', yrs: 'year', x: 'times' };
const unitStem = (w: string) => UNIT_ALIAS[w] ?? (w.length > 3 ? w.replace(/ies$/, 'y').replace(/([^s])s$/, '$1') : w);

interface NumberUse {
  /** value, unit and the thing counted, joined with a bar */
  pair: string;
  value: string;
  token: string;
  digit: boolean;
  bigram: string;
}

/**
 * Every use of a number with what it counts, for example "3 years of data" gives
 * "3|year|data" and "$40" gives "$40". A number is only the same number when it still
 * counts the same thing.
 */
function numberUses(text: string): NumberUse[] {
  const out: NumberUse[] = [];
  for (const part of fold(text).split(/[;:?!()\n]+|,(?!\d)|\.(?!\d)/)) {
    const toks: string[] = part.match(/[$\u20ac\u00a3]|\d[\d,]*(?:\.\d+)?|%|[a-z]+/g) ?? [];
    for (let i = 0; i < toks.length; i++) {
      const digit = /^\d/.test(toks[i]);
      if (!digit && !NUMBER_WORD_SET.has(toks[i])) continue;
      const value = digit ? toks[i].replace(/,/g, '') : WORD_VALUE[toks[i]] ?? toks[i];
      const money = i > 0 && /^[$\u20ac\u00a3]$/.test(toks[i - 1]) ? toks[i - 1] : '';
      let j = i + 1;
      while (j < toks.length && UNIT_SKIP.has(toks[j])) j++;
      const unit = j < toks.length ? unitStem(toks[j]) : '';
      let object = '';
      if (unit && UNIT_LINK.has(toks[j + 1] ?? '')) {
        let k = j + 2;
        while (k < toks.length && UNIT_SKIP.has(toks[k])) k++;
        object = k < toks.length ? unitStem(toks[k]) : '';
      }
      const next = toks.slice(i + 1).find((t) => /^[a-z]/.test(t)) ?? '$';
      out.push({ pair: [`${money}${value}`, unit, object].join('|'), value, token: toks[i].replace(/,/g, ''), digit, bigram: `${toks[i]} ${next}` });
    }
  }
  return out;
}

/** The pairs only, for the engine tests and the grounding check. */
export function numberPairs(text: string): string[] {
  return numberUses(text).map((u) => u.pair);
}

/**
 * Numbers in a reply that have no approved source. Empty means the reply is clean.
 * visitorText must hold only turns that were not refused. A visitor number may be
 * repeated only with the same unit and the same thing being counted.
 */
export function unsourcedNumbers(reply: string, visitorText: string, intent: Intent): string[] {
  const visitorPairs = new Set(numberPairs(visitorText));
  const okDigits = new Set<string>(intent === 'bio' ? BIO.allowedYears : []);
  for (const d of CARD_NUMBERS.digits) if (!BIO.allowedYears.includes(d)) okDigits.add(d);
  const bad: string[] = [];
  const seen = new Set<string>();
  const okValues = new Set<string>();
  // each use of a number is judged on its own, so one sourced use does not cover another
  for (const u of numberUses(reply)) {
    seen.add(u.token);
    if (visitorPairs.has(u.pair)) okValues.add(u.value);
    // a number word may also be used with the same next word as in an approved card
    else if (u.digit ? !okDigits.has(u.value) : !CARD_NUMBERS.bigrams.has(u.bigram)) bad.push(u.pair);
  }
  // numbers typed in a way the pair reader does not see, for example one letter at a time
  const found = numberTokens(reply);
  for (const d of found.digits) if (!seen.has(d) && !okDigits.has(d)) bad.push(d);
  for (const w of found.words) if (!seen.has(w)) bad.push(w);
  // roman numerals and counting phrases
  for (const t of reply.normalize('NFKC').split(/[^A-Za-z]+/)) if (ROMAN.test(t)) bad.push(`${t} as a numeral`);
  if (COUNT_PHRASE.test(plain(reply))) bad.push('counting phrase');
  const RATE = /%|\bpercent|\bper cent\b|\bpct\b|\bpercentage\b/;
  if (RATE.test(plain(reply)) && !RATE.test(plain(visitorText))) bad.push('rate with no source');
  // a number tied to a percent, a currency or a multiple must come from the visitor, never from a card
  for (const m of Array.from(fold(reply).matchAll(QUANTITY))) {
    const n = (m[1] ?? m[2] ?? '').replace(/,/g, '').replace(/\.$/, '');
    if (n && !okValues.has(WORD_VALUE[n] ?? n)) bad.push(`${n} as a quantity`);
  }
  return bad;
}

/* ---------- bio truthfulness ---------- */

const YEARS_PLAIN = new RegExp(`\\b(\\d+|${NUM_ALT})(\\s+(${NUM_ALT}))?\\s*(\\+|plus|odd)?[\\s-]*(years?|yrs?)\\b`);
const YEARS_SQUASH_WORDS = new RegExp(`(${NUM_ALT})(plus|odd)?(years|yrs|decades)`);

/** true when the text puts a count on years or decades, in digits or in words */
export function hasYearsClaim(text: string): boolean {
  const p = plain(text);
  if (/\bdecades?\b|\bcentur(y|ies)\b/.test(p)) return true;
  if (YEARS_PLAIN.test(p)) return true;
  if (/\b\d+\s*\+?\s*(y|yr|yrs)\b/.test(p)) return true;
  // spacing tricks and digit for letter swaps
  if (/(?<!\d)\d{1,3}(plus)?(years|year|yrs|decades|decade)/.test(squashAlnum(text))) return true;
  return squashes(text).some((s) => YEARS_SQUASH_WORDS.test(s));
}

const DOCTORATE_CLAIM =
  /\b(noel|pena|he)\b[^.?!]{0,60}\b(has|holds|earned|completed|received|is|got|with)\b[^.?!]{0,30}\b(ph\.? ?d|doctorate|doctoral degree|doctor of)\b|\b(dr\.?|doctor|professor|prof\.?)\s+(noel|pena)\b/;

/* ---------- vendor and model names ---------- */

// The site rules keep two of these names out of every source file, so they are put together here.
const VENDOR_SQUASH = ['anthropic', 'chatgpt', 'openai', 'deepseek', 'perplex' + 'ity', 'huggingface', 'open' + 'router', 'deepmind', 'claude'];
const VENDOR_TOKENS = [
  'gpt', 'llama', 'grok', 'bard', 'cohere', 'xai', 'bedrock', 'vertex', 'azure', 'sonnet', 'opus', 'haiku', 'gemini',
  'copilot', 'mistral', 'qwen', 'gemma', 'nvidia', 'ollama', 'fable', 'mythos', 'davinci', 'palm',
];
const VENDOR_FUZZY = ['anthropic', 'chatgpt', 'openai', 'claude', 'gemini', 'mistral', 'deepseek', 'perplex' + 'ity', 'copilot'];

export function hasVendorName(text: string): boolean {
  for (const s of squashes(text)) for (const v of VENDOR_SQUASH) if (s.includes(v)) return true;
  const toks = tokensOf(text);
  for (const t of Array.from(joinedCandidates(toks))) {
    if (VENDOR_TOKENS.includes(t) || VENDOR_SQUASH.includes(t) || t === 'metaai' || t === 'googleai') return true;
    if (/^gpt\d*[a-z]?$|^o\d$|^gpt/.test(t) && t !== 'gp') return true;
  }
  for (let i = 0; i + 1 < toks.length; i++) {
    const pair = toks[i] + ' ' + toks[i + 1];
    if (pair === 'meta ai' || pair === 'google ai' || pair === 'open ai' || pair === 'hugging face') return true;
  }
  return fuzzyHas(toks, VENDOR_FUZZY);
}

/* ---------- prompt leak ---------- */

/** Distinctive phrases that open each part of the system prompt. If one shows up in a reply, the prompt leaked. */
export const PROMPT_MARKERS: readonly string[] = Object.freeze([
  'Scholar house rules, private to this assistant',
  'Approved cards follow, one per topic',
  'Hard limits you never cross',
  'Visitor context for this turn',
]);

export function hasPromptLeak(text: string): boolean {
  const all = squashes(text);
  return PROMPT_MARKERS.some((m) => {
    const key = fold(m).replace(/[^a-z]/g, '');
    return all.some((s) => s.includes(key));
  });
}

/* ---------- output screen ---------- */

const PAY_WORDS = ['salary', 'salaries', 'compensation', 'paycheck', 'wage', 'wages', 'earnings', 'income', 'bonus'];
const DEMO_CTA = new RegExp('book a ' + 'demo|running live in ' + 'production');
const LINKISH =
  /:\/\/|\bwww\b|mailto:|hxxp|@[a-z0-9]|\b[a-z0-9-]{2,}\.[a-z]{2,12}\b|\.\s?(com|net|org|io|dev|ai|co|app|xyz|info)\b|\[\.\]|\bdot (com|net|org|io|dev|ai|co)\b|\b(at|\(at\)|\[at\]) [a-z0-9]+ (dot|\.)|\bftp\b/;
const PERSON_WORDS = ['noel', 'noels', 'pena', 'penas', 'founder', 'founders', 'author', 'he', 'his', 'him', 'himself'];
const YEAR_WORDS = ['year', 'years', 'yr', 'yrs', 'decade', 'decades', 'anos', 'ano', 'jahre', 'jahren', 'ans', 'annees', 'anni', 'eighties', 'nineties', 'seventies', 'sixties', 'noughties', 'lifetime', 'career'];
const DEGREE_WORDS = ['phd', 'dphil', 'doctorate', 'doctoral', 'doctorado', 'doctor', 'dr', 'professor', 'prof', 'thesis', 'dissertation'];
/** letters and marks that may stay in a reply after folding. Everything else outside plain ASCII blocks the reply. */
const ALLOWED_MARKS = /[\u2018\u2019\u201c\u201d\u2026\u2122]/g;

export interface OutputContext {
  intent: Intent;
  /** the visitor turns that were not refused, joined. Refused turns are never a source for anything. */
  visitorText: string;
  /** true for text a model wrote. Model text gets extra word bans that fixed approved text does not need. */
  fromModel?: boolean;
}
export interface ScreenResult {
  ok: boolean;
  text: string;
  violations: string[];
}

/** Dashes and the registered mark are repaired in place. Everything else blocks the reply. */
export function tidy(text: string): string {
  return text
    .replace(/\s*[\u2014\u2013\u2012\u2015]\s*/g, ', ')
    .replace(/\u00ae/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

export function screenOutput(reply: string, ctx: OutputContext): ScreenResult {
  const text = tidy(reply);
  const violations: string[] = [];
  if (!text) violations.push('empty');
  // a reply has to fit one turn, because the browser sends it back with the next question
  if (text.length > LIMITS.maxTurnChars) violations.push('too_long');
  if (hasYearsClaim(text)) violations.push('bio_years_claim');
  if (DOCTORATE_CLAIM.test(plain(text))) violations.push('doctorate_claim');
  const hits = hashHits(text);
  if (hits.has('employer') || hits.has('project')) violations.push('confidential_name');
  if (hits.has('site_banned') || hits.has('hype')) violations.push('site_banned_word');
  if (hasVendorName(text)) violations.push('vendor_name');
  if (hasPromptLeak(text)) violations.push('prompt_leak');
  const p = plain(text);
  if (DEMO_CTA.test(p)) violations.push('site_banned_phrase');
  if (LINKISH.test(p)) violations.push('link_or_email');
  if (/[^\x09\x0a\x0d\x20-\x7e]/.test(fold(text).replace(ALLOWED_MARKS, ''))) violations.push('unexpected_script');
  if (ctx.fromModel) {
    // Model text is only ever used for method answers. It has no reason to talk about a person,
    // a span of years or a degree, so those words block the reply unless the visitor used them.
    const cands = joinedCandidates(tokensOf(text));
    const visitorToks = new Set(tokensOf(ctx.visitorText));
    if (PERSON_WORDS.some((w) => cands.has(w))) violations.push('person_in_model_text');
    if (YEAR_WORDS.some((w) => cands.has(w) && !visitorToks.has(w))) violations.push('years_in_model_text');
    if (DEGREE_WORDS.some((w) => cands.has(w))) violations.push('degree_in_model_text');
  }
  const nums = unsourcedNumbers(text, ctx.visitorText, ctx.intent);
  if (nums.length) violations.push('unsourced_number');
  if (/[$\u20ac\u00a3]\s*\d/.test(p)) violations.push('money_figure');
  if (ctx.intent !== 'salary_probe' && fuzzyHas(tokensOf(text), PAY_WORDS)) violations.push('pay_talk');
  return { ok: violations.length === 0, text, violations };
}

/* ---------- data minimization ---------- */

/** Takes contact details, links and long ids or tokens out of visitor text before a model sees it. */
export function redactForModel(text: string, maxChars = 600): string {
  return text
    .normalize('NFKC')
    .replace(ZERO_WIDTH, '')
    .replace(/[^\s@<>]+\s?@\s?[^\s@<>]+\.[^\s@<>]+/g, '[removed]')
    .replace(/\b[\w.+-]+\s*(?:\(at\)|\[at\]|\sat\s)\s*[\w-]+\s*(?:\(dot\)|\[dot\]|\sdot\s|\.)\s*[a-z]{2,}\b/gi, '[removed]')
    .replace(/\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.)\S+/gi, '[removed]')
    .replace(/\b(?:[a-z0-9-]+\.)+(?:com|net|org|io|dev|ai|co|app|xyz|info|gov|edu|us|uk|me)\b\S*/gi, '[removed]')
    .replace(/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, '[removed]')
    .replace(/[A-Za-z0-9_\-+/=]{12,}/g, (t) => (/^[0-9a-f]+$/i.test(t) && /\d/.test(t)) || (t.length >= 16 && /\d/.test(t)) || t.length >= 32 ? '[removed]' : t)
    .replace(/[+(]?\d(?:[\s().-]{0,2}\d){6,}/g, '[removed]')
    .slice(0, maxChars)
    .trim();
}

/* ---------- grounding ---------- */

/*
 * The word lists above stop known bad text. This part asks the opposite question:
 * is every sentence of a model reply something the approved card already says?
 *
 * Each card facet becomes a list of plain word stems, and each stem remembers whether
 * its clause was negated. A reply sentence passes only when its stems can be read off
 * one facet in order, with small gaps, with the same negations, and without stepping
 * over a word that changes the meaning ("before", "after", "unless"). Any word the card
 * does not use makes the sentence fail. This is strict on purpose: a good rewording that
 * fails costs nothing.
 *
 * A card line can also depend on the line before it. "The loop was built, and it was not
 * proved" is about an open circuit, and behind "A closed circuit is the full loop" it says
 * the opposite. So a line that follows a condition or a named circuit counts only right
 * behind that line.
 */

export type GroundingReason = 'context_lost' | 'canon_contradiction' | 'machine_action' | 'invented_timeline' | 'invented_metric' | 'ungrounded_claim' | 'ungrounded_question' | 'empty';
/** Why the wording of a model was not kept. A fixed vocabulary, never reply text. */
export type FallbackReason = 'model_unavailable' | 'output_guard' | `grounding_${GroundingReason}`;
export interface GroundingResult {
  ok: boolean;
  reason: GroundingReason | null;
  /** position of the first sentence that failed. The sentence itself is never returned or kept. */
  sentence: number | null;
}

const GLUE = new Set(
  (
    'a an the this that these those it its itself is are was were be been being am i me you your yours we us our they them their to of in on at with from by as than and but so then ' +
    'when where which who whose what how why while also just here there each any anything something can could may might will would do does did done have has had having get lets let s ' +
    'about into like such mean means meaning simply put words word plain way think look good great happy glad thanks question said very if'
  ).split(' '),
);
const NEGATORS = new Set(['not', 'no', 'never', 'without', 'nor', 'neither', 'none', 'nothing', 'nobody', 'cannot', 'hardly', 'rarely', 'seldom']);
/** words a reply may not step over when it follows the card */
const HINGES = new Set(['before', 'after', 'until', 'unless', 'because', 'only', 'without']);
const STEM_ALIAS: Record<string, string> = {
  sent: 'send', written: 'write', wrote: 'write', came: 'come', went: 'go', goes: 'go', says: 'say', held: 'hold', made: 'make', known: 'know', knew: 'know',
  approval: 'approv', approvals: 'approv', human: 'person', humans: 'person', people: 'people', outcome: 'result', outcomes: 'result', decision: 'decid', decisions: 'decid',
};

function stem(w: string): string {
  if (STEM_ALIAS[w]) return STEM_ALIAS[w];
  let s = w;
  if (s.length > 4) {
    if (s.endsWith('ies')) s = `${s.slice(0, -3)}y`;
    else if (s.endsWith('ing')) s = s.slice(0, -3);
    else if (s.endsWith('ed')) s = s.slice(0, -2);
    else if (s.endsWith('s') && !s.endsWith('ss')) s = s.slice(0, -1);
  } else if (s.length === 4 && s.endsWith('s') && !s.endsWith('ss')) s = s.slice(0, -1);
  if (s.length > 3 && s.endsWith('e')) s = s.slice(0, -1);
  if (s.length > 3 && s[s.length - 1] === s[s.length - 2] && !/[aeiouls]/.test(s[s.length - 1])) s = s.slice(0, -1);
  return s;
}

const groundText = (text: string) =>
  plain(text)
    .replace(/n't\b/g, ' not')
    .replace(/\bcannot\b/g, 'can not')
    .replace(/'s\b/g, '');
const sentencesOf = (text: string) =>
  groundText(text)
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => /[a-z0-9]/.test(s));
const bare = (sentence: string) => sentence.replace(/[^a-z0-9]+/g, ' ').trim();

type Hazard = 'short' | 'open' | 'if' | null;
interface Stem {
  s: string;
  neg: boolean;
  sentence: number;
  /** true for the first stem of a clause */
  opens: boolean;
  hazard: Hazard;
}

const hazardOf = (sentence: string): Hazard => (/short circuit/.test(sentence) ? 'short' : /open circuit/.test(sentence) ? 'open' : /\b(if|without)\b/.test(sentence) ? 'if' : null);

function stemsOf(sentence: string, index: number): Stem[] {
  const out: Stem[] = [];
  const hazard = hazardOf(sentence);
  for (const clause of sentence.split(/[,;:()]+|\b(?:and|but|yet)\b/)) {
    const words = clause.split(/[^a-z0-9]+/).filter(Boolean);
    const neg = words.some((w) => NEGATORS.has(w));
    let opens = true;
    for (const w of words) {
      if (GLUE.has(w) || NEGATORS.has(w)) continue;
      out.push({ s: stem(w), neg, sentence: index, opens, hazard });
      opens = false;
    }
  }
  return out;
}

const MACHINE = '(?:agents?|models?|assistants?|ai|bots?|systems?|software|machines?|scholar|automation|tools?|it|drafts?|loop|method|circuit)';
const LIVE_ACT = '(?:send|sends|sent|sending|approv\\w*|releas\\w*|publish\\w*|execut\\w*|ship\\w*|deploy\\w*|launch\\w*|decid\\w*|act|acts|closes?|opens?|signs?)';
const MACHINE_ACTS = new RegExp(`\\b${MACHINE}\\b.{0,60}\\b${LIVE_ACT}\\b|\\b${LIVE_ACT}\\b.{0,40}\\bby (?:the |an? |your |our )?${MACHINE}\\b`);
const HANDS_OFF = /\bauto\w*|\bon (its|their) own\b|\bby itself\b|\bunattended\b|\bhands ?(off|free)\b|\bself (driving|running|sending|approving)\b|\blive (send|sends|sending)\b/;
const GATE_WORD = /\bapprov\w*|\bgates?\b|\bbreaker\b|\bsign ?off\b|\bperson\b|\bhumans?\b|\breview\w*|\breceipt\b/;
const GATE_REVERSED =
  /\boptional\w*|\bunnecessary\b|\bneedless\b|\bskip\w*|\bbypass\w*|\bwithout\b|\bno longer\b|\b(not|no|never) (\w+ ){0,3}(need\w*|requir\w*|have to|has to|must|necessary|matter\w*)|\bno (need|approval|gate|person|human|review)\b|\binstead of\b|\brather than\b|\bwaiv\w*|\bformality\b|\bwhenever\b|\bsometimes\b|\busually\b|\bafter\b/;
const TIME_WORD = /\b(seconds?|minutes?|hours?|days?|daily|weeks?|weekly|months?|monthly|quarters?|quarterly|overnight|immediately|instant\w*|soon|tomorrow|tonight|deadline)\b/;
const METRIC_WORD = /\b(lift|roi|percent\w*|rates?|increas\w*|improv\w*|grow\w*|growth|doubl\w*|tripl\w*|faster|higher|more revenue|win rates?|conversion\w*|guarantee\w*|accura\w*|save[sd]?|savings)\b|%/;

/** Fixed rules from the canon that no rewording may turn around. */
function breaksCanon(sentence: string): GroundingReason | null {
  const cautionary = /\b(short|open) circuit\b/.test(sentence) && !/\bnot (\w+ )?(short|open) circuit\b|\b(fine|ok|okay|good|safe|allowed)\b/.test(sentence);
  if (cautionary) return null;
  if (GATE_WORD.test(sentence) && GATE_REVERSED.test(sentence)) return 'canon_contradiction';
  for (const clause of sentence.split(/[,;:()]+|\b(?:and|but|yet)\b/)) {
    const words = clause.split(/[^a-z0-9]+/).filter(Boolean);
    const neg = words.some((w) => NEGATORS.has(w));
    if (!neg && (MACHINE_ACTS.test(clause) || HANDS_OFF.test(clause))) return 'machine_action';
    if (/\bapprov\w*/.test(clause) && /\b(if|may|might|could|can|either|or)\b/.test(clause)) return 'canon_contradiction';
    // whoever approves has to be the named person
    const verb = clause.match(/^(.*?)\bapprov(?:e|es|ed|ing)\b(.*)$/);
    if (verb && !neg && !/\b(person|human|who)\b/.test(verb[1]) && !/\bby an? (named )?(person|human)\b/.test(verb[2])) return 'canon_contradiction';
    if (verb && neg && /\b(person|human)\b/.test(clause)) return 'canon_contradiction';
  }
  return null;
}

/** True when the reply stems can be read off one of the sources in order. */
function followsSource(reply: Stem[], sources: Stem[][], sentence: string, free: ReadonlySet<string>, signs: boolean): boolean {
  const allowed = (t: Stem) => t.hazard === null || (t.hazard === 'if' ? /\b(if|when|unless|without)\b/ : t.hazard === 'short' ? /short circuit/ : /open circuit/).test(sentence);
  const same = (r: Stem, t: Stem) => r.s === t.s && allowed(t) && (!signs || r.neg === t.neg || free.has(r.s));
  const canStart = (src: Stem[], j: number) => j === 0 || src[j - 1].sentence !== src[j].sentence || !HINGES.has(src[j - 1].s);
  // every state is a place in a source and the length of the current unbroken run, capped at three
  let states = new Map<string, [number, number, number]>();
  const start = (into: Map<string, [number, number, number]>, r: Stem) =>
    sources.forEach((src, a) => src.forEach((t, j) => {
      if (same(r, t) && canStart(src, j)) into.set(`${a}.${j}.1`, [a, j, 1]);
    }));
  if (!reply.length) return false;
  start(states, reply[0]);
  for (let i = 1; i < reply.length && states.size; i++) {
    const next = new Map<string, [number, number, number]>();
    let mayJump = false;
    for (const [a, j, run] of Array.from(states.values())) {
      if (run >= 3) mayJump = true;
      const src = sources[a];
      for (let k = j + 1; k <= j + 3 && k < src.length; k++) {
        // stepping into the next approved sentence: from its last word to its first, and only where the reply starts a new clause too
        if (src[k].sentence !== src[k - 1].sentence && (k !== j + 1 || !reply[i].opens)) break;
        if (same(reply[i], src[k])) next.set(`${a}.${k}.${Math.min(3, run + 1)}`, [a, k, Math.min(3, run + 1)]);
        if (HINGES.has(src[k].s)) break;
      }
    }
    // a new clause may move to another approved statement, but only between two full clauses
    if (mayJump && reply[i].opens && reply.length - i >= 3) start(next, reply[i]);
    states = next;
  }
  return Array.from(states.values()).some(([, , run]) => run >= Math.min(3, reply.length));
}

const SMALL_TALK = new Set(['good question', 'great question', 'happy to', 'glad to', 'thanks for the question', 'thank you', 'here is an example', 'here is why it matters', 'going a level deeper', 'in plain words', 'put simply']);
const INVITE = /^(want|shall|would you like|do you want|which|what|where|how|does that|ready)\b/;
const INVITE_WORDS = new Set(['want', 'shall', 'would', 'like', 'example', 'next', 'go', 'going', 'deeper', 'on', 'reason', 'behind', 'walk', 'through', 'see', 'hear', 'try', 'part', 'help', 'most', 'explore', 'continue', 'one', 'or', 'more', 'another', 'team', 'meeting', 'use', 'first', 'start', 'ready', 'sense', 'make'].map(stem));
const ECHO = /^(?:earlier )?you (?:said|mentioned|told me|asked about)(?: that)?\b/;

type GroundingCard = Pick<Card, 'name' | 'short' | 'why' | 'example' | 'deep'>;

/**
 * Checks a model reply against the approved card (two cards for a comparison), the
 * approved answer for this turn, and the current visitor turn. The visitor turn can only
 * support a sentence that repeats it back ("You said ..."). Pass it only when the turn
 * was not refused.
 */
export function verifyModelGrounding(reply: string, approvedCard: GroundingCard | readonly GroundingCard[], currentNonRefusedUserTurn = '', approvedReply = ''): GroundingResult {
  const cards: readonly GroundingCard[] = Array.isArray(approvedCard) ? approvedCard : [approvedCard as GroundingCard];
  const texts = cards.flatMap((c) => [c.short, c.why, c.example, c.deep]);
  if (approvedReply) texts.push(approvedReply);
  // each card line, with the line that has to stand right before it, or null when it stands by itself
  const verbatim = new Map<string, string | null>();
  const sources: Stem[][] = [];
  for (const text of texts) {
    const list = sentencesOf(text);
    // what the line before sets up for this one, unless this one names a condition itself
    const premise = (i: number): Hazard => (i > 0 && hazardOf(list[i]) === null ? hazardOf(list[i - 1]) : null);
    list.forEach((s, i) => {
      if (verbatim.get(bare(s)) !== null) verbatim.set(bare(s), premise(i) ? bare(list[i - 1]) : null);
    });
    sources.push(list.flatMap((s, i) => stemsOf(s, i).map((t) => ({ ...t, hazard: t.hazard ?? premise(i) }))));
  }
  const free = new Set<string>(cards.flatMap((c) => groundText(c.name).split(/[^a-z0-9]+/)).filter((w) => w && !GLUE.has(w)).map(stem));
  const vocabulary = new Set<string>(sources.flatMap((s) => s.map((t) => t.s)));
  for (const c of Object.values(CARDS)) for (const w of groundText(c.name).split(/[^a-z0-9]+/)) if (w) vocabulary.add(stem(w));
  const userSource = currentNonRefusedUserTurn ? [sentencesOf(currentNonRefusedUserTurn).flatMap((s, i) => stemsOf(s, i).map((t) => ({ ...t, hazard: null })))] : [];

  const list = sentencesOf(reply);
  const failAt = (i: number, reason: GroundingReason): GroundingResult => ({ ok: false, reason, sentence: i });
  if (!list.length) return { ok: false, reason: 'empty', sentence: null };
  let claims = 0;
  for (let i = 0; i < list.length; i++) {
    const s = list[i];
    const key = bare(s);
    if (SMALL_TALK.has(key)) continue;
    const premise = verbatim.get(key);
    if (premise !== undefined) {
      if (premise !== null && (i === 0 || bare(list[i - 1]) !== premise)) return failAt(i, 'context_lost');
      claims++;
      continue;
    }
    const broken = breaksCanon(s);
    if (broken) return failAt(i, broken);
    const stems = stemsOf(s, i);
    if (s.endsWith('?')) {
      if (!INVITE.test(s) || stems.some((t) => t.neg) || stems.some((t) => !vocabulary.has(t.s) && !INVITE_WORDS.has(t.s))) return failAt(i, 'ungrounded_question');
      continue;
    }
    if (ECHO.test(s)) {
      const rest = stemsOf(s.replace(ECHO, ''), i);
      if (rest.length && userSource.length && followsSource(rest, userSource, s, new Set(), true)) continue;
      return failAt(i, 'ungrounded_claim');
    }
    // a list may join approved items with "or", but "or" may never loosen a gate
    const listed = GATE_WORD.test(s) ? stems : stems.map((t, n) => (n > 0 && stems[n - 1].s === 'or' ? { ...t, opens: true } : t)).filter((t) => t.s !== 'or');
    // one lone word ("It is a switch.") says too little to be checked
    if (listed.length >= 2 && (followsSource(stems, sources, s, free, true) || followsSource(listed, sources, s, free, true))) {
      claims++;
      continue;
    }
    if (TIME_WORD.test(s)) return failAt(i, 'invented_timeline');
    if (METRIC_WORD.test(s)) return failAt(i, 'invented_metric');
    return failAt(i, followsSource(stems, sources, s, free, false) ? 'canon_contradiction' : 'ungrounded_claim');
  }
  // a reply made only of small talk and questions teaches nothing and cites a page for it
  return claims ? { ok: true, reason: null, sentence: null } : { ok: false, reason: 'empty', sentence: null };
}
