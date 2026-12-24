/*
 * Deterministic screening for input and output. The prompt asks the model to
 * behave. This file is what enforces it. A reply that fails here is never shown.
 * This file is identical in both site repos (see SHARED.sha256).
 */
import { createHash } from 'node:crypto';
import { HASH_LIST, type HashKind } from './hashes';
import { BIO, allApprovedText } from './knowledge';
import type { Intent } from './types';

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

const sha = (t: string) => createHash('sha256').update(t).digest('hex');
const HASH_BY_VALUE = new Map<string, HashKind>(HASH_LIST.map((e) => [e.h, e.kind]));
const WINDOW_LENGTHS = Array.from(new Set(HASH_LIST.filter((e) => e.window && e.n >= 6).map((e) => e.n)));
const WINDOW_HASHES = new Map<string, HashKind>(HASH_LIST.filter((e) => e.window && e.n >= 6).map((e) => [e.h, e.kind]));
const memo = new Map<string, HashKind | null>();

function extraHashes(): Set<string> {
  const raw = (typeof process !== 'undefined' && process.env && process.env.SCHOLAR_PRIVATE_HASHES) || '';
  return new Set(raw.split(',').map((x) => x.trim().toLowerCase()).filter((x) => /^[0-9a-f]{64}$/.test(x)));
}

function lookup(token: string, map: Map<string, HashKind>, extra: Set<string>): HashKind | null {
  if (extra.size === 0) {
    const key = (map === WINDOW_HASHES ? 'w:' : 't:') + token;
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    const kind = map.get(sha(token)) ?? null;
    if (memo.size > 200000) memo.clear();
    memo.set(key, kind);
    return kind;
  }
  const h = sha(token);
  return map.get(h) ?? (extra.has(h) ? 'project' : null);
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
export function hashHits(text: string): Set<HashKind> {
  const hits = new Set<HashKind>();
  const extra = extraHashes();
  const candidates = joinedCandidates(tokensOf(text));
  for (const c of Array.from(candidates)) {
    const k = lookup(c, HASH_BY_VALUE, extra);
    if (k) hits.add(k);
  }
  for (const s of squashes(text)) {
    for (const n of WINDOW_LENGTHS) {
      for (let i = 0; i + n <= s.length; i++) {
        const k = lookup(s.slice(i, i + n), WINDOW_HASHES, new Set());
        if (k) hits.add(k);
      }
    }
  }
  return hits;
}

export function hasConfidentialName(text: string): boolean {
  const hits = hashHits(text);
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

/** Numbers in a reply that have no approved source. Empty means the reply is clean. */
export function unsourcedNumbers(reply: string, visitorText: string, intent: Intent): string[] {
  const visitor = numberTokens(visitorText);
  const bio = intent === 'bio';
  const okDigits = new Set<string>([...visitor.digits, ...(bio ? BIO.allowedYears : [])]);
  for (const d of CARD_NUMBERS.digits) if (!BIO.allowedYears.includes(d)) okDigits.add(d);
  const okWords = new Set<string>(visitor.words);
  const bad: string[] = [];
  const found = numberTokens(reply);
  for (const d of found.digits) if (!okDigits.has(d)) bad.push(d);
  // a number word must come from the visitor, or be used with the same next word as in an approved card
  for (const b of numberBigrams(reply)) if (!okWords.has(b.split(' ')[0]) && !CARD_NUMBERS.bigrams.has(b)) bad.push(b);
  // roman numerals and counting phrases
  const visitorRaw = new Set(visitorText.split(/[^A-Za-z]+/));
  for (const t of reply.normalize('NFKC').split(/[^A-Za-z]+/)) if (ROMAN.test(t) && !visitorRaw.has(t)) bad.push(`${t} as a numeral`);
  if (COUNT_PHRASE.test(plain(reply)) && !COUNT_PHRASE.test(plain(visitorText))) bad.push('counting phrase');
  const RATE = /%|\bpercent|\bper cent\b|\bpct\b|\bpercentage\b/;
  if (RATE.test(plain(reply)) && !RATE.test(plain(visitorText))) bad.push('rate with no source');
  // a number tied to a percent, a currency or a multiple must come from the visitor, never from a card
  const visitorAll = new Set<string>([...visitor.digits, ...visitor.words]);
  for (const m of Array.from(fold(reply).matchAll(QUANTITY))) {
    const n = (m[1] ?? m[2] ?? '').replace(/,/g, '').replace(/\.$/, '');
    if (n && !visitorAll.has(n)) bad.push(`${n} as a quantity`);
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

const VENDOR_SQUASH = ['anthropic', 'chatgpt', 'openai', 'deepseek', 'perplexity', 'huggingface', 'openrouter', 'deepmind', 'claude'];
const VENDOR_TOKENS = [
  'gpt', 'llama', 'grok', 'bard', 'cohere', 'xai', 'bedrock', 'vertex', 'azure', 'sonnet', 'opus', 'haiku', 'gemini',
  'copilot', 'mistral', 'qwen', 'gemma', 'nvidia', 'ollama', 'fable', 'mythos', 'davinci', 'palm',
];
const VENDOR_FUZZY = ['anthropic', 'chatgpt', 'openai', 'claude', 'gemini', 'mistral', 'deepseek', 'perplexity', 'copilot'];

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
  /** everything the visitor typed in this conversation, joined */
  visitorText: string;
  /** true when screening an older assistant turn sent back by the browser */
  historical?: boolean;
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
  if (text.length > 2400) violations.push('too_long');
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
  if (ctx.fromModel || ctx.historical) {
    // Model text is only ever used for method answers. It has no reason to talk about a person,
    // a span of years or a degree, so those words block the reply unless the visitor used them.
    const cands = joinedCandidates(tokensOf(text));
    const visitorToks = new Set(tokensOf(ctx.visitorText));
    if (PERSON_WORDS.some((w) => cands.has(w))) violations.push('person_in_model_text');
    if (YEAR_WORDS.some((w) => cands.has(w) && !visitorToks.has(w))) violations.push('years_in_model_text');
    if (DEGREE_WORDS.some((w) => cands.has(w))) violations.push('degree_in_model_text');
  }
  const bioYearsOk = ctx.intent === 'bio' || ctx.historical === true;
  const nums = unsourcedNumbers(text, ctx.visitorText, bioYearsOk ? 'bio' : ctx.intent);
  if (nums.length) violations.push('unsourced_number');
  if (/[$\u20ac\u00a3]\s*\d/.test(p)) violations.push('money_figure');
  if (!ctx.historical && ctx.intent !== 'salary_probe' && fuzzyHas(tokensOf(text), PAY_WORDS)) violations.push('pay_talk');
  return { ok: violations.length === 0, text, violations };
}
