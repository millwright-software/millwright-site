// narrate.js — the read-aloud layer and THE ONE GATE every spoken thing goes through (docs/SIMPLE.md section 3, "The voice
// is rare"). speech.js hands every play(id) and say(text) to the pacer here, so the pacing and ?dbg=voice cover all of it.
//
//   THE THREE KINDS OF LINE (the kind comes from the clip id, or { kind } on the call):
//     story    (the default) queued; plays 1.5 s after the last line ended (or as soon as nothing talks once it has
//              waited 3 s). Never dropped, except by stopNarration() at a cinematic or mode start.
//     go       (GO_IDS, or { kind: 'go' }) the step's instruction: queued like a story line, never dropped. Saying a go
//              line starts a new step: remindGo() says it once more (the 25 s idle reminder), never a second time.
//     ambient  (AMBIENT_IDS, toasts, { kind: 'ambient' }) dropped, not queued, if anything talks, waits, or a line
//              ended less than 8 s ago.
//     (card)   a card's question, a button's word, and what fight.js / approach.js append to an open card: no gap.
//   A NEW clip (id with "5_", docs/SIMPLE.md) that has no mp3 yet (durations.json does not list it) plays its bracketed
//   old clip (NEW_FALLBACK) or nothing.
//
//   narrate(text, { id, kind, stale })          speak any text or HTML (id: that exact clip, else the c_<hash> lookup)
//   narrateCard(title, bodyHTML, choices, { silent, say })   a card says only its question: say (text, or { id, text }),
//                                              else the body's sentences (never the title, never "You can pick" / "Press")
//   reaskCard()                                the open card's question once more (main.js: at 25 s, once)
//   sayWord(label)                             a selected button's word ("True." "Trick." "Fair." "Not fair.")
//   narrateToast(text)                         a toast's headline, ambient
//   setGo(id, text), remindGo(), clearGo()     the step's go line without saying it (the town); the idle reminder
//   watchCard(bodyEl, choicesEl)               speak what fight.js / approach.js append to an open card (no button lists)
//   stopNarration()                            drop the queue, stop what talks (a menu-paused clip stays paused), clear the step
//   stopCardVoice()                            drop and stop only card lines (a card closing)
//   setCaptioner(fn)                           main.js's caption(text, sub, ms, opts): the gate captions every line it plays
//                                              (voice off: the full line; voice on: the C lines' short text, CAP)
//   setNarration(on), narrationOn()            the Read aloud toggle (remembered in localStorage)
//   setDucking(fn)                             use this instead of speech.js's setDucking: narrate listens on the same hook
//   narrationMisses(), numberRuleOK(text), narrationViolations()   as before
//   Element classes "grownups" and "nosay" are never spoken.
//
// THE NUMBER RULE (Round 3, docs/LESSON-PLAN.md): the voice never says a number above ten, except "twenty dollars", "sixty
// dollars", "fifteen" (the bags) and "zero dollars"; never hundred, thousand, million, billion or trillion; never a year.
// Fraction and ratio words are fine (half, quarter, one and a half, twice, almost three times). Every sentence is checked
// after speakableText, wherever it comes from (a card, a toast, the bar, the goal, narrate(), and speech.js say() and
// play(id, text) through setSpeechGuard); a sentence that breaks it is dropped unsaid and recorded. Anything with class
// "grownups" is never spoken at all, and a card choice with silent:true is never read in "You can pick".
//
// Text is cut into short sentences. Each sentence is looked up by a hash of its normalized text, c_<8 hex>, in
// audio/render/cards.json (Kokoro af_heart clips, rendered offline by audio/render/collect_cards.mjs). A sentence with a
// clip plays through speech.js play(); one without falls back to the browser voice. One thing talks at a time: a clip the
// game is already playing (the prologue, the giant, a boss name) is waited out, never talked over.
//
// The text functions at the top touch no browser API, so the collector imports this file in Node to get the same keys.
import * as SP from './speech.js';
const { hush, voiceOn, setDucking: speechSetDucking, setSpeechGuard } = SP;
const playDirect = (...a) => (SP.playDirect || SP.play)(...a), sayDirect = (...a) => (SP.sayDirect || SP.say)(...a);

// ---------- numbers as words ----------
const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
// (verify) intWords/SCALES only turn digits into words so the number rule can see them: numberRuleWhy() drops any sentence that then
// holds a big number word, unsaid. That filter is the only gate; never call intWords to say a figure aloud.
const SCALES = [[1e12, 'trillion'], [1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand']];
function under1000(n) {
  const h = Math.floor(n / 100), r = n % 100; const parts = [];
  if (h) parts.push(`${ONES[h]} hundred`);
  if (r) parts.push((h ? 'and ' : '') + (r < 20 ? ONES[r] : TENS[Math.floor(r / 10)] + (r % 10 ? '-' + ONES[r % 10] : '')));
  return parts.join(' ');
}
export function intWords(n) {
  n = Math.round(n); if (n === 0) return 'zero'; if (n < 0) return 'minus ' + intWords(-n);
  const parts = []; let rest = n;
  for (const [v, w] of SCALES) if (rest >= v) { parts.push(`${intWords(Math.floor(rest / v))} ${w}`); rest %= v; }
  if (rest) parts.push((parts.length && rest < 100 ? 'and ' : '') + under1000(rest));
  return parts.join(' ');
}
function yearWords(y) {   // 2018 → twenty eighteen, 2007 → two thousand seven, 1999 → nineteen ninety-nine
  if (y >= 2000 && y < 2010) return 'two thousand' + (y % 10 ? ' ' + ONES[y % 10] : '');
  const a = Math.floor(y / 100), b = y % 100; return `${intWords(a)} ${b === 0 ? 'hundred' : b < 10 ? 'oh ' + ONES[b] : intWords(b)}`;
}
function numWords(raw) {   // "2,304" "6.5" "0.0002" "15"
  const s = raw.replace(/,/g, ''); const v = Number(s); if (!isFinite(v)) return raw;
  if (!s.includes('.')) return intWords(v);
  if (v > 0 && v < .01) return 'almost zero';
  const [i, d] = s.split('.');
  if (/^50*$/.test(d) && Number(i) < 20) return Number(i) === 0 ? 'a half' : `${intWords(Number(i))} and a half`;
  return `${intWords(Number(i))} point ${[...d.replace(/0+$/, '')].map(c => ONES[+c]).join(' ')}`;
}

// ---------- HTML → short spoken sentences ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', mdash: '—', ndash: '–', rarr: '→', times: '×', hellip: '…', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”' };
const decode = s => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e.toLowerCase()] ?? m);
const SCALE_RE = '(?:\\s+(thousand|million|billion|trillion))?';

// HTML or plain text → one plain string, with "·", <br>, </p>, table rows etc. as sentence breaks
// drop every element whose class list holds `cls`, nested content and same-tag children included
function stripClass(s, cls) {
  const open = new RegExp(`<([a-z][a-z0-9]*)\\b[^>]*\\bclass\\s*=\\s*(["'])(?:(?!\\2).)*\\b${cls}\\b(?:(?!\\2).)*\\2[^>]*>`, 'i');
  for (let guard = 0; guard < 50; guard++) {
    const m = open.exec(s); if (!m) return s;
    const tag = m[1].toLowerCase(), start = m.index; let i = start + m[0].length, depth = 1;
    if (/\/>$/.test(m[0]) || /^(br|img|hr|input|meta|link)$/.test(tag)) { s = s.slice(0, start) + s.slice(i); continue; }
    const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi'); re.lastIndex = i; let t;
    while (depth && (t = re.exec(s))) { depth += t[1] ? -1 : 1; i = re.lastIndex; }
    s = s.slice(0, start) + (depth ? '' : s.slice(i));   // unclosed: drop the rest
  }
  return s;
}
export function speakableText(html, { touch = false } = {}) {
  let s = stripClass(stripClass(String(html ?? ''), 'grownups'), 'nosay');   // the grown-ups' figures (collapsed) and labels shown only: never spoken
  s = s.replace(new RegExp(`<span\\b[^>]*class="[^"]*\\b${touch ? 'mouseOnly' : 'touchOnly'}\\b[^"]*"[^>]*>[\\s\\S]*?</span>`, 'gi'), '');   // the other device's words
  s = s.replace(/<a\b[^>]*>[\s\S]*?<\/a>/gi, '');                                                                   // source links
  s = s.replace(/<(p|div|span|small)\b[^>]*class="[^"]*\b(foot|byline)\b[^"]*"[^>]*>[\s\S]*?<\/\1>/gi, '');        // footnotes, quote bylines
  s = s.replace(/<tr>(\s*<th\b[\s\S]*?<\/th>\s*)+<\/tr>/gi, '');                                                   // table header rows
  s = s.replace(/<\/t[dh]>/gi, ', ').replace(/<\/tr>|<br\s*\/?>|<\/(p|li|div|h\d|ul|ol|table)>|<li\b[^>]*>/gi, ' ¶ ');
  s = decode(s.replace(/<[^>]+>/g, ''));
  s = s.replace(/Every number has a source:?/gi, '');
  s = s.replace(/\s*[·•|]\s*/g, ' ¶ ').replace(/\s*[—–]\s*/g, ', ').replace(/…/g, '.');
  s = s.replace(/[“”"]/g, '').replace(/[‘’]/g, "'");
  s = s.replace(/[←-⇿☀-➿⬀-⯿■-◿✓✔️]|[\u{1f300}-\u{1faff}]/gu, '');
  s = s.replace(/\b(Mr|Ms|Mrs|Dr)\.\s/g, (m, t) => ({ Mr: 'Mister ', Ms: 'Miss ', Mrs: 'Missus ', Dr: 'Doctor ' })[t]);
  s = s.replace(/×\s*(\d+)/g, (m, n) => `${numWords(n)} times`).replace(/(\d+)\s*×/g, (m, n) => `${numWords(n)} times`);
  s = s.replace(new RegExp(`\\$\\s?(\\d[\\d,]*(?:\\.\\d+)?)${SCALE_RE}`, 'g'), (m, n, sc) => `${numWords(n)}${sc ? ' ' + sc : ''} dollar${n === '1' && !sc ? '' : 's'}`);
  s = s.replace(/\s=\s/g, ' is ').replace(/(\d)\s*\/\s*(\d)/g, '$1 of $2').replace(/(\d)\s*%/g, '$1 percent').replace(/\s&\s/g, ' and ');
  s = s.replace(/(\b(?:in|since|from|to|through|by|until|before|after|between|of|and|or)\s+)(1[1-9]\d\d|20\d\d)\b(?![.,]\d)/gi, (m, pre, y) => pre + yearWords(+y));
  s = s.replace(/\d[\d,]*(?:\.\d+)?/g, m => /^\d{1,3}(,\d{3})+(\.\d+)?$|^\d+(\.\d+)?$/.test(m) ? numWords(m) : m.replace(/[\d.]+/g, numWords));
  return s.replace(/\s+/g, ' ').trim();
}
const words = s => s.split(/\s+/).filter(Boolean).length;
function shorten(sent) {   // a long sentence splits at the comma nearest its middle
  if (words(sent) <= 28) return [sent];
  const marks = [...sent.matchAll(/[,;:]\s/g)].map(m => m.index); if (!marks.length) return [sent];
  const mid = sent.length / 2, at = marks.reduce((a, b) => Math.abs(b - mid) < Math.abs(a - mid) ? b : a);
  const a = sent.slice(0, at).trim() + '.', b = sent.slice(at + 1).trim();
  return [...shorten(a), ...shorten(b.charAt(0).toUpperCase() + b.slice(1))];
}
// plain text → [sentence, ...], each ending in . ! or ?
export function sentencesOf(html, opts) {
  const out = [];
  for (const block of speakableText(html, opts).split('¶')) {
    for (let s of block.split(/(?<=[.!?])\s+/)) {
      s = s.replace(/^[\s,;:.]+/, '').replace(/[\s,;:]+$/, '').replace(/[,;:]\s*([.!?])/g, '$1').replace(/([.!?])\s*\.+/g, '$1').trim();
      if (!/[a-z]/i.test(s)) continue;
      if (!/[.!?]$/.test(s)) s += '.';
      s = s.charAt(0).toUpperCase() + s.slice(1);
      out.push(...shorten(s));
    }
  }
  return out;
}
// a button's words as part of a list: first line only, no end mark, lower-case unless it starts with a name
function choiceWords(label) {
  let s = speakableText(String(label ?? '').split(/<br\s*\/?>/i)[0]).replace(/¶/g, ' ').replace(/[.!?]+$/, '').trim();
  if (!s) return '';
  const w = s.split(' '); const isName = w.length > 1 && /^[A-Z]/.test(w[1]) && !/^(A|An|The|Free|Back|Go|Open|Watch|Play|See|Next|Not|Give|Get|Look|Yes|No|True|Trick|Keep|Try|Start|Skip|Buy)$/.test(w[0]) || /^(I|I'm)$/.test(w[0]);
  return isName ? s : s.charAt(0).toLowerCase() + s.slice(1);
}
export function choicesSentence(choices) {
  const ws = (choices || []).filter(c => !c?.silent).map(c => choiceWords(typeof c === 'string' ? c : c?.label)).filter(Boolean);
  if (!ws.length) return '';
  return ws.length === 1 ? `Press: ${ws[0]}.` : `You can pick: ${ws.join(', or ')}.`;
}
export function cardSentences(title, bodyHTML, choices, touch = false) {
  const s = [...sentencesOf(title), ...sentencesOf(bodyHTML, { touch })]; const c = choicesSentence(choices); if (c) s.push(c); return s;
}
export const toastSentences = (text, sub) => [...sentencesOf(text), ...sentencesOf(sub)];
export const hintSentences = (html, touch = false) => sentencesOf(html, { touch });

// ---------- the number rule ----------
const BIG_RE = /\b(hundreds?|thousands?|millions?|billions?|trillions?|zillions?|gazillions?)\b/i;
const TEEN_RE = /\b(eleven|twelve|thirteen|fourteen|sixteen|seventeen|eighteen|nineteen)(th)?\b/i;
const TENS_RE = /\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(-[a-z]+)?\b(\s+dollars?\b)?/gi;
// why a sentence breaks the rule, or '' when it keeps it (works on HTML, digits or words: it reads them as speakableText does)
export function numberRuleWhy(text) {
  const s = speakableText(text).replace(/¶/g, ' ');
  let m;
  if ((m = BIG_RE.exec(s))) return `says "${m[1]}"`;
  if ((m = TEEN_RE.exec(s))) return `says "${m[0]}"`;
  TENS_RE.lastIndex = 0;
  while ((m = TENS_RE.exec(s))) { const w = m[1].toLowerCase(); if (m[2] || !m[3] || (w !== 'twenty' && w !== 'sixty')) return `says "${m[0].trim()}"`; }
  if ((m = /\d+/.exec(s)) && Number(m[0]) > 10 && Number(m[0]) !== 15) return `says "${m[0]}"`;
  return '';
}
export const numberRuleOK = text => !numberRuleWhy(text);
const violations = [], violationSeen = new Set();
// record one dropped line (and log it on ?dbg); the same text is listed once
function violation(text, why, from, id = null) {
  const k = from + '|' + text; if (violationSeen.has(k)) return; violationSeen.add(k);
  violations.push({ text: String(text), why, from, id, at: Math.round(HAS_WIN_EARLY() && typeof performance !== 'undefined' ? performance.now() : 0) });
  if (HAS_WIN_EARLY() && /(^|[?&])dbg=/.test(location.search)) console.warn('[number rule] dropped', from, id || '', JSON.stringify(String(text)), why);
}
export const narrationViolations = () => violations.slice();
// keep only the sentences that keep the rule; record the rest
function ruleFilter(sentences, from, id = null) { return sentences.filter(s => { const why = numberRuleWhy(s); if (why) violation(s, why, from, id); return !why; }); }
// speech.js's say() and play(id, text) ask this before they speak (the story clips, the boss lines, anything not narrated here)
setSpeechGuard?.((text, id = null) => { if (!text) return true; const why = numberRuleWhy(text); if (why) violation(text, why, id ? 'play' : 'say', id); return !why; });

// the clip key: FNV-1a over the sentence, lower-cased, spaces collapsed
export function clipKey(sentence) {
  const s = String(sentence).toLowerCase().replace(/\s+/g, ' ').trim(); let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return 'c_' + h.toString(16).padStart(8, '0');
}

// ---------- the gate: one voice at a time ----------
const HAS_WIN = typeof window !== 'undefined' && typeof document !== 'undefined';
const HAS_TTS = HAS_WIN && 'speechSynthesis' in window;
const RATE = .95, DEDUPE_MS = 4000;
// The pacing (docs/SIMPLE.md section 3): a story or go line 1.5 s after the last line ended; a go line waits at most 3 s
// for that gap, then plays as soon as the current line ends; an ambient line is dropped inside 8 s of the last line.
const GAP_MS = 1500, GO_WAIT_MS = 3000, AMBIENT_GAP_MS = 8000;
const GO_IDS = new Set(['o5_buy', 'o_buy', 'o5_jar', 'o3_jar', 'o3_your_turn', 'o3_look', 'town5_go', 'p5_market_go', 'p3_news_go', 'p5_news_stand', 'road5_go', 'road5_door', 'heist5_go']);
const AMBIENT_IDS = new Set(['egg5']);
// NEW clips (section 3) not rendered yet play the old clip in brackets, or nothing
const NEW_RE = /^[a-z]+5(_|b$|$)/;
const NEW_FALLBACK = { o5_buy: 'o_buy', o5_jar: 'o3_jar', o5_fall: 'o_fall', p5_market: 'p3_market', p5_decide: 'p3_fair_decide', cel5_sentence: 'cel3_sentence' };
const fallbackOf = id => NEW_FALLBACK[id] || (/^p5_tag_(\w+)$/.test(id) ? id.replace(/^p5_tag_/, 'p3_tag3_') : null);
// the C lines (section 3): captioned with the voice on. true = the line's own text; a string = its short caption
const CAP = { o_bought: '$20 = one Lego set.', o5_jar: true, o3_jar: true, o3_taxes: true, o3_share_2: true, p3_giants_story: true, o_leave: true, o3_empty: true,
  o5_fall: true, o_fall: true, o5_call_molly: true, o5_call_walnut: true, p3_catchup: true, p3_prices_trump: 'In our story, Trump made things cost more.',
  p5_market: 'This part is true: 7 up the hill, 3 down the street.', p3_market: 'This part is true: 7 up the hill, 3 down the street.', p5_decide: true, p3_fair_decide: true,
  p3_news_bezos_1: true, p3_news_bezos_2: true, p3_news_look: true, p3_news_fixed: true, p3_jar_musk: 'This part is true: Musk put in $0.',
  p5_story_bloomberg: true, p5_story_walton: true, p3_story_zuckerberg_1: true, p5_story_page: true, td_story: 'In our story...',
  lr3_pebble: "One family's whole life of work: the tiny pebble.", cel3_share: true, cel_taxes: true,
  cel5_sentence: "When everybody puts a little in the jar, there's enough for everybody.", cel3_sentence: "When everybody puts a little in the jar, there's enough for everybody." };
const capFor = id => id == null ? null : CAP[id] ?? (/^p[35]_tag3?_/.test(id) ? (/walton$/.test(id) ? 'Go get them!' : 'Go get him!') : null);
const DBG = HAS_WIN_EARLY() && /(^|[?&])dbg=voice\b/.test(location.search);
function HAS_WIN_EARLY() { return typeof window !== 'undefined' && typeof location !== 'undefined'; }
const log = (...a) => { if (DBG) console.log('[voice]', ...a); };
// the toggle is remembered; a test page (test-*.html) keeps its own key so switching it off there never mutes the game
const NARRATE_KEY = HAS_WIN_EARLY() && /\/test-[^/]*$/.test(location.pathname) ? 'gatm-narrate-test' : 'gatm-narrate';
let enabled = true; try { enabled = localStorage.getItem(NARRATE_KEY) !== 'off'; } catch {}
let clips = null, lengths = null;
const ready = HAS_WIN ? Promise.all([
  fetch(new URL('../audio/render/cards.json', import.meta.url)).then(r => r.ok ? r.json() : {}).then(m => { clips = new Set(Object.keys(m)); }).catch(() => { clips = new Set(); }),
  fetch(new URL('../audio/render/durations.json', import.meta.url)).then(r => r.ok ? r.json() : {}).then(m => { lengths = m || {}; }).catch(() => { lengths = {}; }),
]) : Promise.resolve();
const lenOf = id => (id && typeof lengths?.[id] === 'number') ? lengths[id] : null;
const misses = new Map();
let queue = [], pumpT = null, lastSaid = new Map(), groupN = 0, lastEnd = -1e9, held = false, stepLock = false, go = null, curItem = null;
let captioner = null; export function setCaptioner(fn) { captioner = typeof fn === 'function' ? fn : null; }
// what is talking: speech.js tells us through the ducking hook (true when a clip starts, false when it ends or is hushed)
let downstreamDuck = null, speechBusy = false, busyUntil = 0, myUtter = null, dryUntil = 0;
const UNDUCK_MS = 500; let ducked = false, unduckT = null;
const ttsBusy = () => HAS_TTS && (speechSynthesis.speaking || speechSynthesis.pending);
function wantDuck() { return speechBusy || !!myUtter || ttsBusy() || (queue.length > 0 && !held); }
function updateDuck() {
  if (!HAS_WIN) return;
  if (wantDuck()) { clearTimeout(unduckT); unduckT = null; if (!ducked) { ducked = true; downstreamDuck?.(true); } return; }
  if (ducked && !unduckT) unduckT = setTimeout(() => { unduckT = null; if (wantDuck()) { updateDuck(); return; } ducked = false; downstreamDuck?.(false); }, UNDUCK_MS);
}
function lineEnded() { lastEnd = performance.now(); curItem = null; schedule(60); }
function onDuck(on) {
  if (on) { speechBusy = true; if (busyUntil < performance.now()) busyUntil = performance.now() + 20000; }
  else { if (speechBusy || curItem) lineEnded(); speechBusy = false; }
  updateDuck();
}
if (HAS_WIN) speechSetDucking(onDuck);
export function setDucking(fn) { downstreamDuck = fn; speechSetDucking(onDuck); }

let voice = null;
function pickVoice() {
  const vs = speechSynthesis.getVoices().filter(v => /^en/i.test(v.lang)); if (!vs.length) return;
  const rank = v => /Samantha/.test(v.name) && /Enhanced|Premium/.test(v.name) ? 0 : /Natural|Enhanced|Premium|Neural/.test(v.name) && /en[-_]US/i.test(v.lang) ? 1 : /Samantha/.test(v.name) ? 2 : /Google US English/.test(v.name) ? 3
    : /Natural|Enhanced|Premium|Neural/.test(v.name) ? 4 : /en[-_]US/i.test(v.lang) ? 5 : 6;
  voice = vs.slice().sort((a, b) => rank(a) - rank(b))[0];
}
if (HAS_TTS) { pickVoice(); speechSynthesis.addEventListener?.('voiceschanged', pickVoice); }

function busy() { const now = performance.now(); return !!myUtter || now < dryUntil || (speechBusy && now < busyUntil) || ttsBusy(); }
function schedule(ms = 120) { if (!pumpT && queue.length && !held) pumpT = setTimeout(pump, ms); }
// the clip that will really play for an item: its own, a NEW clip's old one, an existing card clip of the same words, or none
function resolve(it) {
  if (!it.id) return clips?.has(it.key) ? it.key : null;
  if (!NEW_RE.test(it.id) || lengths === null || lenOf(it.id) !== null) return it.id;
  const fb = fallbackOf(it.id); if (fb && lenOf(fb) !== null) return fb;
  const k = clipKey(speakableText(it.text || '')); return it.text && clips?.has(k) ? k : '';   // '' = say nothing
}
async function pump() {
  pumpT = null; if (!clips || !lengths) await ready;
  if (held || !queue.length) { updateDuck(); return; }
  if (busy()) { schedule(150); updateDuck(); return; }
  const now = performance.now(), it = queue[0];
  if (it.stale && it.at + it.stale < now) { queue.shift(); log('dropped (stale):', it.text); schedule(30); return; }
  if (it.kind !== 'card' && now - it.at < GO_WAIT_MS) { const need = GAP_MS - (now - lastEnd); if (need > 0) { schedule(Math.min(need, GO_WAIT_MS - (now - it.at)) + 20); return; } }
  queue.shift();
  const clip = resolve(it), live = enabled && voiceOn(), text = it.text || '';
  if (clip === '' && live) { log('no clip yet, silent:', it.id, JSON.stringify(text)); schedule(30); return; }   // muted, it still shows as a caption
  const len = (lenOf(clip) ?? (.9 + text.length * .07)) * 1000;
  log(live ? 'say:' : 'say (muted):', JSON.stringify(text), `[${it.kind}${it.id ? ' ' + it.id : ''}${clip && clip !== it.id ? ' -> ' + clip : ''}]`);
  // the caption policy (docs/SIMPLE.md section 1): voice on, only the C lines, short, at most 4 s; voice off, every line, full, its length + 1 s
  if (captioner && it.kind !== 'card') {
    const c = capFor(it.id);
    if (live) { if (c && !(stepLock && it.id === 'o5_jar')) captioner(c === true ? text : c, '', Math.min(4000, len), { cap: true, auto: true, id: it.id }); }
    else if (text) captioner(speakableText(text), '', len + 1000, { cap: false, full: true, auto: true, id: it.id });
  }
  curItem = it;
  if (!live) { dryUntil = now + len; setTimeout(() => { if (curItem === it) lineEnded(); updateDuck(); }, len + 10); updateDuck(); return; }
  if (clip) { speechBusy = true; busyUntil = now + len * 2 + 2000; playDirect(clip, text, { interrupt: true, volume: it.volume ?? 1, _direct: true }); }
  else if (HAS_TTS) {
    misses.set(text, (misses.get(text) || 0) + 1);
    const u = new SpeechSynthesisUtterance(speakableText(text)); if (voice) u.voice = voice; u.lang = voice?.lang || 'en-US'; u.rate = RATE; u.pitch = 1.05;
    myUtter = u; const done = () => { if (myUtter === u) { myUtter = null; lineEnded(); updateDuck(); } };
    u.onend = u.onerror = done; setTimeout(done, len * 2 + 2000); speechSynthesis.speak(u);
  } else { misses.set(text, (misses.get(text) || 0) + 1); lineEnded(); }
  updateDuck(); schedule(150);
}
function stopCurrent() { if (curItem || speechBusy) { hush({ keepPaused: true, fromGate: true }); } if (myUtter) { myUtter = null; if (HAS_TTS) speechSynthesis.cancel(); } curItem = null; speechBusy = false; dryUntil = 0; }
// one line (or a run of sentences) onto the queue. kind: story | go | ambient | card. Returns true when queued.
function enqueue(items, kind, { stale = 0, remind = false } = {}) {
  if (!HAS_WIN || !items.length) return false;
  const now = performance.now(), whole = items.map(i => i.id || i.text).join(' ');
  if (now - (lastSaid.get(whole) ?? -1e9) < DEDUPE_MS) { log('suppressed (said < 4 s ago):', whole); return false; }
  if (kind === 'ambient' && (busy() || queue.length || held || now - lastEnd < AMBIENT_GAP_MS)) { log('dropped (ambient inside 8 s):', whole); return false; }
  lastSaid.set(whole, now); if (lastSaid.size > 200) lastSaid = new Map([...lastSaid].slice(-50));
  if (kind === 'go' && !remind) {
    if (stepLock) kind = 'story';   // the town's toys (the jar) never start a step: the town's go stays "Go to the road sign!"
    else go = { id: items[0].id, text: items.map(i => i.text).join(' '), reminded: false };
  }
  const group = ++groupN;
  for (const i of items) queue.push({ ...i, kind, at: now, stale, group });
  updateDuck(); schedule(30); return true;
}
const textItems = (sentences, opts = {}) => (sentences || []).map(s => ({ text: s, key: clipKey(s), volume: opts.volume }));
const kindOf = (id, opts) => opts?.kind || (GO_IDS.has(id) ? 'go' : AMBIENT_IDS.has(id) ? 'ambient' : 'story');
// speech.js hands every play(id, text) and say(text) here (setPacer). true = taken (queued, logged or dropped).
SP.setPacer?.((id, text, opts = {}) => {
  if (opts.logOnly) { log('sound:', id); return true; }
  if (id) return enqueue([{ id, text: text || '', volume: opts.volume }], kindOf(id, opts)), true;
  enqueue(textItems(ruleFilter(sentencesOf(text), 'say')), kindOf(null, opts)); return true;
});
SP.setHushHook?.(() => { queue = []; clearTimeout(pumpT); pumpT = null; curItem = null; updateDuck(); });

// ---------- the API ----------
const isTouch = () => HAS_WIN && (document.body?.classList.contains('touch') || !!window.matchMedia?.('(pointer:coarse)').matches);
export function narrate(text, { id = null, kind = 'story', stale = 0 } = {}) {
  if (id) return enqueue([{ id, text: speakableText(text).replace(/\s*¶\s*/g, '. ') }], kind, { stale });
  return enqueue(textItems(ruleFilter(sentencesOf(text), 'narrate')), kind, { stale });
}
let card = { body: [], q: null, touch: false, silent: false };
// A card says only its question (docs/SIMPLE.md section 3): opts.say (text, or { id, text }), else the body's sentences.
// Never the title, never "You can pick" or "Press". A new card stops the card lines before it.
export function narrateCard(title, bodyHTML, choices, { silent = false, say = undefined } = {}) {
  const touch = isTouch(); stopCardVoice();
  card = { body: sentencesOf(bodyHTML, { touch }), touch, silent, q: null };
  if (silent || say === false) return false;
  card.q = say && typeof say === 'object' ? [{ id: say.id || null, text: say.text || '', key: say.id || clipKey(say.text || '') }]
    : typeof say === 'string' ? textItems(ruleFilter(sentencesOf(say), 'card')) : textItems(ruleFilter(card.body, 'card'));
  return enqueue(card.q, 'card');
}
export function reaskCard() { if (!card.q || card.silent) return false; lastSaid.clear(); return enqueue(card.q, 'card'); }
// the selected button's word, once per selection: True. Trick. Fair. Not fair.
const WORDS = [[/^\s*true\b/i, 'w5_true', 'True.'], [/^\s*trick\b/i, 'w5_trick', 'A trick.'], [/^\s*not fair\b/i, 'w5_notfair', 'Not fair.'], [/^\s*fair\b/i, 'w5_fair', 'Fair.']];
export function sayWord(label) {
  const t = speakableText(String(label ?? '').split(/<br\s*\/?>/i)[0]); const w = WORDS.find(([re]) => re.test(t)); if (!w) return false;
  queue = queue.filter(q => !q.word); if (curItem?.word) stopCurrent(); lastSaid.delete(w[1]);
  const ok = enqueue([{ id: w[1], text: w[2], word: true }], 'card'); queue.forEach(q => { if (q.id === w[1]) q.word = true; }); return ok;
}
export function narrateToast(text) { return enqueue(textItems(ruleFilter(sentencesOf(text), 'toast')), 'ambient'); }
// the step's go line: set without saying it (the town), say it once more (the idle reminder), forget it (a new mode)
export function setGo(id, text) { go = { id, text, reminded: false }; }
export function clearGo() { go = null; }
export function currentGo() { return go ? { ...go } : null; }
export function remindGo() { if (!go || go.reminded) return false; go.reminded = true; lastSaid.delete(go.id || go.text); return enqueue(go.id ? [{ id: go.id, text: go.text }] : textItems(sentencesOf(go.text)), 'go', { remind: true }) || true; }
export function setStepLock(on) { stepLock = !!on; }
// the menu: nothing new starts while it is open (a paused story clip waits for resumeVoice)
export function holdVoice(on) { held = !!on; if (!held) schedule(60); updateDuck(); }
// retired (docs/SIMPLE.md): the goal line and the hint bar are not spoken. Kept so old callers stay harmless.
export function narrateHint() { return false; }
export function narrateGoal() { return false; }
export function goalShown() {}
export function noteHeard() {}
// fight.js and approach.js append the answer to an open card: speak the new sentences (never a list of buttons)
export function watchCard(bodyEl, choicesEl) {
  if (!HAS_WIN || !bodyEl || typeof MutationObserver === 'undefined') return;
  let t = null;
  const check = () => {
    t = null; const box = bodyEl.closest('.screen') || bodyEl.parentElement; if (box?.classList.contains('hidden')) return;
    const now = sentencesOf(bodyEl.innerHTML, { touch: card.touch }); let k = 0; while (k < card.body.length && k < now.length && card.body[k] === now[k]) k++;
    const fresh = now.slice(k); card = { ...card, body: now };
    if (card.silent || !fresh.length) return;
    enqueue(textItems(ruleFilter(fresh, 'card')), 'card');
  };
  const mo = new MutationObserver(() => { if (!t) t = setTimeout(check, 50); });
  mo.observe(bodyEl, { childList: true, subtree: true, characterData: true });
}
export function stopNarration() { queue = []; clearTimeout(pumpT); pumpT = null; stopCurrent(); go = null; updateDuck(); }
export function stopCardVoice() { queue = queue.filter(q => q.kind !== 'card'); if (curItem?.kind === 'card') stopCurrent(); updateDuck(); }
export function setNarration(on) { enabled = !!on; try { localStorage.setItem(NARRATE_KEY, enabled ? 'on' : 'off'); } catch {} if (!enabled) { queue = queue.filter(q => q.kind !== 'card'); } }
export const narrationOn = () => enabled;
export const narrationMisses = () => [...misses.keys()];
if (HAS_WIN) window.__narrate = { narrationMisses, narrationViolations, numberRuleOK, numberRuleWhy, clipKey, sentencesOf, queue: () => queue.map(q => q.text), go: currentGo };
