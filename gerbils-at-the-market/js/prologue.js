// prologue.js — the opening and the level beats (round 3: docs/LESSON-PLAN.md's arc; rounded smooth for a four-year-old in
// docs/SIMPLE.md, which wins where the notes below disagree).
// SIMPLE (11/24): one A walks her to the step's target and does it (the jar is one press for the four townsgerbils, one for her
// coin); no prompt text (P.prompt is always null); the beacon (ctx.guide) marks the one place to go; one go line per step and one
// reminder after 25 s idle; only the four leaders come down the road in the hook; one shot for the lights going out; no
// p_before; the short tag (its place goes to ctx.note); no camera sway, every shot change eased over 1.4 s; no per-coin bursts.
// NEW clips (o5_/p5_) play once audio/render/durations.json lists them, else the old clip named beside them (or nothing).
//
// THE OPENING (pro.start): Molly is in the square, in control, with $20 over her head.
//  1) BUY: "Buy a Lego set at the Lego store": at the stall A buys one (the set pops into her arms: "$20 = one Lego set").
//  2) THE JAR, playable: four townsgerbils line up at the jar. Each A lets the next one drop a coin, and each coin lights one
//     shared thing, in hub.sharedKinds order (school, lamps, fountain, bell): a ~2.5 s cinematic aims the camera at it
//     (hub.sharedPos), then control comes back. After the four, Molly's own A drops her coin, and only then "This jar has a
//     grown-up name: taxes."
//  3) FAIR SHARE, cinematic, ~15 s, said "in our story": a gerbil with one coin stack drops one coin, one with two drops two.
//  4) THE HOOK: "Then the billionaires came down the road." They walk to the jar, Musk tips it into his sack, coins fly into
//     the others' sacks, and they walk off up the road with the loot. The townsfolk run.
//  5) CONTROL COMES BACK: "Look in the jar." Molly walks to it and presses A: nothing comes out (a shake, 'oops'). The lights go
//     out one at a time in the same order, the street falls, "Molly, go get it back." It ends with every shared thing off,
//     the jar empty at JAR_POS and the city at progress 0. A skip (hold A) anywhere after her coin jumps to the catch-up tail
//     (p3_catchup, "In our story, ..."), then onDone({ skipped: true }).
// CUT this round (never played again; their mp3s say cut lines): the price flip in the opening and its clips, the hook's
// fact lists, the four-billionaires line, the other bosses' price lines. Prices belong to Trump's level now.
//
// THE BEATS (pro.playBeat(id, { bossId, onDone }), pro.beatFor(bossId)): a flashback before each level ("Before, at the
// market...", a warm tint), then ONE trick, then the tag (the picked billionaire alone, walking up the road: "<name> took his
// money to the <place>. Go get him!"). Only the picked billionaire is cast. beatFor: trump → prices, ellison → market,
// bezos → news (all three playable), musk → jar, bloomberg / walton / zuckerberg / page → story (cinematic).
//  prices (Trump): Molly has $20 and her one Lego box. A at the Lego stall: the sign flips $20 → $60, three box outlines appear on
//    the counter and her one box fills only one. "In our story, Trump made things cost more."
//  market (Ellison): A at the market crate: ten coins pop out, seven roll up to three gold houses on the lookout mound and three
//    trickle down Gerbil Street (the Fed's new-money split, market.new_money: "the richest gerbils", never his name). Then
//    "Is that fair?" (the beat clock pauses while the card is open); either answer: "You get to decide."
//  news (Bezos): "This part is true: Jeff Bezos bought a newspaper." "In our story, his paper said the jar was fine." The stand
//    shows a full, smiling jar. Molly looks at the real (empty) jar, then A at the stand flips the paper to the true picture.
//  jar (Musk): the teacher drops her coin (clink). Musk opens his hand over the jar and nothing falls. "This part is true. One
//    year, Elon Musk put in zero dollars. The rules let him."
//  story: he walks into the square alone and the narrator says what he did in two number-free lines (STORY below).
// A playable phase sets playable/prompt/walkTarget exactly like the opening, puts Molly at a start spot once (player.visible =
// true), and never writes her position after that: main.js moves, turns and animates her, and walks her toward walkTarget.
// Clip lengths are estimates until audio/render/durations.json has them (read at start-up). pro.clips lists only the clip
// ids this file plays (main.js preloads them); every new line has a new id (p3_/o3_) and falls back to the browser voice.
//
//   const pro = createPrologue({ scene, player, camera, hub, city, gerbilFrom, makeBoss, spawnBurst, sfx, play, toast, caption, card, closeCard, data, name, playerId, state });
//   pro.start({ onDone(r) }) with r = { skipped } / pro.playBeat(id, { bossId, onDone }); each frame: hub.update(dt); pro.update(dt, now); camera ← pro.cameraTarget()
//   pro.act(): the A press in a playable phase. pro.skip(): in a playable phase it is act(); in the opening's cinematic it
//   jumps to the catch-up tail (a second skip ends it); in a beat it jumps to the tag (a second skip ends it).
//   pro.dispose() removes everything.
//   makeJar() is also the hub's, fight's and celebration's jar: userData.setFill(f) fills it 0..1, userData.fill() reads it.
// World frame = the hub's (hub.js): the square x ∈ [-11, 11], z ∈ [-6.5, 7.6]; the road along +x at z = 0; the fountain (0, 0, 4);
// the Lego stall (-6.8, 0, 4.6), fronts toward -z (keepers at z 2.5); Gerbil Street from (0, 0, 8) north; the jar JAR_POS.
import * as THREE from 'three';
import * as Props from './props.js';
import { textCanvas, makeBag, makeCrate, animateGerbil } from './props.js';
import { toonMat, toonRamp, inkOutline, blobShadow, PAL, lite } from './look/look.js';

// ---------- the storybook look (web/lookbook): toon, grain, ink, the mood's light. On only where main.js runs it ----------
// (the paper art with ?storybook not 0, main.js's own test); ?art=old and ?storybook=0 keep the previous materials.
// Exported for celebration.js. Materials made here are cached for the session (shared by every jar and every beat), so
// nothing disposes them; the ink hulls' materials are look.js's own cache, and blob shadows share one quad.
const QS = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
export const storybook = () => Props.artMode?.() === 'paper' && QS.get('storybook') !== '0';
const SBM = new Map();
export function sbMat(key, make) { let m = SBM.get(key); if (!m) { m = make(); m.userData.sbShared = true; SBM.set(key, m); } return m; }
// sbMat(key, make): one per session, for materials, geometries and textures alike (never disposed)
// a warm cel rim on the sun side (the lookbook's billionaire.js rim, for coins and gold)
export function rimLight(mat, k = .5) {
  const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey, uRimK = { value: k };
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r); sh.uniforms.uRimK = uRimK;
    sh.fragmentShader = 'uniform float uRimK;\n' + sh.fragmentShader.replace('#include <opaque_fragment>', /* glsl */`
{ vec3 rV = normalize(vViewPosition), rN = normalize(normal), rS = normalize((viewMatrix * vec4(uSunDir, 0.)).xyz);
  float rF = smoothstep(.5, .62, 1. - clamp(dot(rN, rV), 0., 1.)) * smoothstep(-.1, .45, dot(rN, rS));
  outgoingLight += uSunColor * diffuseColor.rgb * rF * uRimK; }
#include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => (prevKey ? prevKey.call(mat) : '') + '|rim'; mat.needsUpdate = true; return mat;
}
export const sbCoinGeo = () => sbMat('coinGeo', () => new THREE.CylinderGeometry(.09, .09, .022, lite ? 12 : 18));
export const sbGold = () => sbMat('gold', () => rimLight(toonMat(PAL.yellow, { grain: false, emissive: 0x3a2200 }), .8));
// ink on a mesh (skipped on the light path for small things: big = true keeps it there too)
export function sbInk(mesh, o = {}, big = false) { if (lite && !big) return null; return inkOutline(mesh, o); }
// a sign in the lookbook's style (buildings.js signTexture): an ink edge, a coloured board, a faint inner rule, big round
// letters with an ink stroke when the letters are coloured. Lines are fitted to the width like textCanvas.
const FONT_SB = 'Fredoka, "Arial Rounded MT Bold", "Nunito", sans-serif';
export function storyCanvas(lines, { w = 640, pad = 30, bg = '#fbf0d4', fg = '#3b2516', stroke = null, size = 0 } = {}) {
  lines = (lines || []).map(String); const probe = document.createElement('canvas').getContext('2d'); probe.font = `700 100px ${FONT_SB}`;
  const edge = Math.round(w * .016) + 4; let fs = size;
  if (!fs) { fs = 1000; for (const l of lines) fs = Math.min(fs, (w - pad * 2 - edge * 2) / Math.max(1, probe.measureText(l).width) * 100); fs = Math.min(fs, (w - pad * 2) / 2.4); }
  const lh = fs * 1.16, h = Math.round(pad * 2 + edge * 2 + lines.length * lh); const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
  const R = Math.min(h * .22, 60);
  g.fillStyle = '#3b2516'; g.beginPath(); g.roundRect(2, 2, w - 4, h - 4, R); g.fill();
  g.fillStyle = bg; g.beginPath(); g.roundRect(edge, edge, w - edge * 2, h - edge * 2, R * .8); g.fill();
  g.strokeStyle = fg === '#3b2516' ? '#a8743f' : fg; g.globalAlpha = .5; g.lineWidth = Math.max(3, edge * .45); g.beginPath(); g.roundRect(edge * 2.1, edge * 2.1, w - edge * 4.2, h - edge * 4.2, R * .6); g.stroke(); g.globalAlpha = 1;
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round'; g.font = `700 ${fs}px ${FONT_SB}`;
  const sk = stroke ?? (fg !== '#3b2516' && bg !== '#3b2516' ? '#3b2516' : null);
  lines.forEach((l, i) => { const y = pad + edge + lh * (i + .5) + fs * .05;
    if (sk) { g.lineWidth = fs * .2; g.strokeStyle = sk; g.strokeText(l, w / 2, y); } g.fillStyle = fg; g.fillText(l, w / 2, y); });
  return c;
}
// textCanvas in the old looks, storyCanvas in the storybook (their option names line up: bg, fg, w, pad)
export function sbText(lines, o = {}) { if (!storybook()) return textCanvas(lines, o); const { bg, fg, w, pad } = o; return storyCanvas(lines, { w, pad, bg: SB_BG[bg] || bg || '#fbf0d4', fg: SB_FG[fg] || fg || '#3b2516' }); }
// the old pastel and dark tints, moved onto the palette (a cream, a mint, a butter, a sky; ink, red, blue)
const SB_BG = { '#f6ecd4': '#fbf0d4', '#e9f7dc': '#dff0c8', '#fff4c8': '#fbe6a2', '#dbe9fb': '#d6e6f8', '#f4f1e8': '#fbf0d4', '#ffffff': '#fffaf0' };
const SB_FG = { '#2b2418': '#3b2516', '#b3261e': '#d7262c', '#1d3f8a': '#3a7bd5', '#0b3d91': '#3a7bd5' };
function srgbTex(c) { const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = 8; return tx; }

// every clip's length in seconds (ffprobe of web/audio/<id>.mp3 where it exists; ~2.8 words a second for the new lines until
// audio/render/durations.json has them), so each line ends before the next event's line starts
const LEN = { o_buy: 3.37, o_bought: 2.72, o_leave: 1.82, o_fall: 2.36, o_call_molly: 3.07, o_call_walnut: 3.18, o_press_touch: 1.97, o_press_keys: 1.81,
  p_before: 1.42,
  // ESTIMATES (round 3): replaced by audio/render/durations.json once rendered
  o3_jar: 4.6, o3_lit_school: 1.4, o3_lit_lamps: 1.4, o3_lit_fountain: 1.4, o3_lit_bell: 1.4, o3_your_turn: 2.2, o3_taxes: 2.9, o3_share_1: 4.2, o3_share_2: 3.4,
  p3_giants_story: 3.2, p3_catchup: 4.4, o3_look: 1.4, o3_empty: 1.6, p3_prices_trump: 4.6, p3_market_go: 2.0, p3_market: 9.4, p3_fair_decide: 3.6,
  p3_news_bezos_1: 3.0, p3_news_bezos_2: 3.2, p3_news_go: 1.8, p3_news_look: 1.8, p3_news_fixed: 2.6, p3_jar_musk: 5.6,
  p3_story_bloomberg_1: 6.4, p3_story_bloomberg_2: 4.2, p3_story_walton_1: 6.4, p3_story_walton_2: 5.2, p3_story_zuckerberg_1: 4.4, p3_story_zuckerberg_2: 4.4,
  p3_story_page_1: 6.0, p3_story_page_2: 5.0,
  p3_tag3_trump: 5.0, p3_tag3_ellison: 5.0, p3_tag3_bezos: 4.6, p3_tag3_musk: 4.8, p3_tag3_bloomberg: 5.2, p3_tag3_zuckerberg: 5.2, p3_tag3_page: 5.0, p3_tag3_walton: 5.6,
  // ESTIMATES (SIMPLE): the NEW clips, until durations.json has them
  o5_buy: 2.9, o5_jar: 2.4, o5_fall: 1.5, o5_call_molly: 1.9, o5_call_walnut: 1.4, p5_market_go: 1.0, p5_market: 4.8, p5_fair: 1.1, w5_fair: .7, w5_notfair: .9, p5_decide: 1.3,
  p5_news_stand: 1.1, p5_story_bloomberg: 6.0, p5_story_walton: 6.6, p5_story_page: 5.6,
  p5_tag_trump: 3.4, p5_tag_ellison: 3.4, p5_tag_bezos: 3.4, p5_tag_musk: 3.4, p5_tag_bloomberg: 3.6, p5_tag_walton: 3.8, p5_tag_zuckerberg: 3.6, p5_tag_page: 3.4 };
// HAVE: every clip durations.json lists (it is rebuilt from the mp3s on disk), so a NEW clip is played only once it is rendered
const HAVE = new Set();
if (typeof fetch === 'function') fetch('audio/render/durations.json').then(r => r.ok ? r.json() : {}).then(d => { for (const k in d || {}) { HAVE.add(k); if (typeof d[k] === 'number') LEN[k] = d[k]; } }).catch(() => {});
// the NEW clip if it exists, else the old one named beside it in docs/SIMPLE.md section 3 (null: nothing is played)
const pick = (id, old = null) => (HAVE.has(id) ? id : old);
// the hook's clock (seconds from Molly's coin landing): taxes, the two sharers, the four leaders, the tip, they leave, she looks
export const TIMELINE = { taxes: .9, share: 4.4, share2: 5.4, giants: 10.6, tip: 17.2, leave: 23.8, look: 28.8 };
const H = TIMELINE;
// the dark (seconds from her A on the empty jar): the shake, the four lights out in one slow sweep, the street falls, the call
const DARK = { empty: .3, out0: 2.4, gap: .9, fall: 6.4, call: 9.8, end: 13.0 };
// the jar, one press (SIMPLE section 5): the four townsgerbils' coins 1 s apart, each lighting its shared thing as it lands
const JAR_RUN = { first: .5, gap: 1.0, fly: .95, end: 6.2 };
const CAM_EASE = 1.4;   // every change of shot eases (smoothstep) over this long: no hard cuts in the story
const IDLE_REMIND = 25;   // seconds with no move and no A: the beacon's nudge and the step's go line, once per step
// the jar shot (round 3 verify): the jar centred, Molly beside it, the line of townsgerbils in front. It looks the way the play
// camera does (toward -x), so Up still means away from the viewer. Used for the playable jar and look phases once she is near.
// (SIMPLE) the jar run and the lights going out share one wide shot: the jar in front, the lamps and the fountain to one side,
// the school and the bell tower to the other, from the square's west edge at a gerbil-friendly height
const SHARED_SHOT = { pos: [-11.0, 6.0, 1.6], look: [2.6, 1.2, -5.0] };
const PACE = { go: 2.0, flee: 2.6, tipLen: 5.5, lotGap: .3, tagPad: 1.0, catchPad: 1.2 };
const GIANT_WALK = 2.8;   // m/s; bosses2's setSpeed retimes the walk cycle to it (stride 1.3 m), so the feet don't slide
export const JAR_POS = new THREE.Vector3(0, 0, -5.3);
const V = (x, z, y = 0) => new THREE.Vector3(x, y, z);
const SPAWN = V(-6, .8), START = V(-5.2, -.4), LOOK_START = V(-3.4, -2.4);   // (SIMPLE) she starts close to the stall, framed big with it
// the playable part's camera: a fixed direction (it pans and zooms, never turns); PLAY_YAW is main's movement basis then
const PLAY_YAW = -Math.PI / 2, PLAY_DX = Math.sin(PLAY_YAW), PLAY_DZ = Math.cos(PLAY_YAW);
const BUY = V(-7.5, 1.85), COIN = V(-1.25, -4.55);   // where she buys, where she stands at the jar
const FONT = 'Fredoka, "Arial Rounded MT Bold", sans-serif';
const KINDS = ['school', 'lamps', 'fountain', 'bell'];   // hub.sharedKinds when the hub doesn't say
const KIND_POS = { school: V(6, -11.8, 1.95), lamps: V(0, 2.3, 3.03), fountain: V(0, 4, 1.2), bell: V(9.6, -13.5, 6.05) };   // where to look when the hub has no sharedPos
const KIND_SAY = { school: 'The school!', lamps: 'The lamps!', fountain: 'The fountain!', bell: 'The bell!' };   // (SIMPLE: no longer said; kept for importers)
export { KIND_SAY };
const LINE = [V(.45, -4.45), V(.45, -3.9), V(.45, -3.35), V(.45, -2.8)];   // the townsgerbils' line at the jar (north-east of it)
// the price signs over each front (only the Lego sign flips, in Trump's beat)
const STALLS = { lego: { sign: V(-6.8, 2.7, 4.0), lines: ['Lego set', '$20'], after: ['Lego set', '$60'] } };   // (integrate, decision 5) the house's $100 and the car's $50 tags are gone: $20 and $60 are the only prices on screen
const COUNTER = V(-8.6, 2.55);   // Trump's beat: a little counter in front of the Lego stall's left side, the three box outlines on it
const MARKET_AT = V(-2.2, -2.6), MARKET_START = V(1.8, -1.6);   // Ellison's beat: the market crate; where Molly starts
const MARKET_SHOT = { pos: [8.0, 6.6, 8.6], look: [-10, -.6, 4.4] };   // (SIMPLE) the coins' one shot: lower and closer than the old sky shot, both ends in it
const STAND = V(-3.8, -6.0), STAND_AT = V(-2.5, -6.0), NEWS_START = V(1.6, -1.4);   // Bezos's beat: the newspaper stand (facing +x), where she fixes it
const HILL = V(-25, -18, 2.2);   // the lookout mound when the hub has no hillTop
// the billionaires: where they wait up the road, their spot at the jar in the hook (with waypoints), the lane out
const GIANTS = {
  trump: { start: V(13, -.9), jar: [V(-2.7, -6.8)], out: 0 },
  bezos: { start: V(15, .9), jar: [V(-1.4, -4.3), V(-1.3, -6.2), V(-.2, -7.4)], out: .9 },
  musk: { start: V(14, .9), jar: [V(2.5, -6.7)], out: -.9 },
  ellison: { start: V(18.5, -.9), jar: [V(1.6, -3.6), V(-1.4, -7.7)], out: 1.8 },
};
const STORY_AT = V(2.4, -1.0);
const TEACH_TAG_Y = .62;   // the teacher's badge, just over her head
for (const id of ['bloomberg', 'walton', 'zuckerberg', 'page']) GIANTS[id] = { start: V(14, 0), jar: [STORY_AT], out: 0 };
// (SIMPLE, decided) only the four leaders come down the road in the hook (Musk tips the jar); the other four meet her in
// their own beats, and all eight faces are on the road sign
const IDS = ['trump', 'bezos', 'musk', 'ellison'];   // the hook's four
// where each beat's billionaire stands (and looks) while it plays
const BEAT_SPOT = { trump: [V(-11.0, 1.9), V(-6.5, -.5)], ellison: [V(-3.9, -3.9), MARKET_AT], bezos: [V(-3.0, -7.8), V(0, -4.0)], musk: [V(.75, -6.55), V(-.4, -2.0)] };
// the tag's places (hub.js ARROW_STYLE's arrow names): for grown-ups only now (ctx.note), the voice says "took the money"
const PLACES = { trump: 'the Golden Tower', ellison: 'the Data Harbor', bezos: 'the Warehouse', musk: 'the Rocket Yard', bloomberg: 'the Campaign Stage', walton: 'the Superstore', zuckerberg: 'the Giant Phone', page: 'the Search Tower' };
const NAMES0 = { trump: 'Donald Trump', ellison: 'Larry Ellison', bezos: 'Jeff Bezos', musk: 'Elon Musk', bloomberg: 'Michael Bloomberg', walton: 'Rob Walton and family', zuckerberg: 'Mark Zuckerberg', page: 'Larry Page' };
// where the townsfolk stand to watch: off every path the billionaires and Molly take
const WATCH = [[-1.9, 2.3], [1.9, 2.3], [-.8, 2.2], [.8, 2.2], [-1.4, 6.9], [1.4, 6.9], [-9.6, .2], [-10.2, 2.4], [10.2, 2.4], [-4.8, -6.2], [6.2, -5.6], [8.8, -4.2], [-9.4, -1.6], [7.4, -2.0]].map(([x, z]) => V(x, z));
// round obstacles (centre, radius) that walkers are pushed out of: stalls, stairs, fountain, lamps, benches
const OBST = [[-6.8, 4.6, 1.75], [6.8, 4.6, 1.75], [-7.5, -5, 1.75], [-5.9, -4.6, .55], [0, 4, 1.45], [-3.4, 2.3, .15], [3.4, 2.3, .15], [-3.4, 6.3, .15], [3.4, 6.3, .15], [-9.5, -2.6, .15], [9.5, -2.6, .15], [-3, 4, .75], [3, 4, .75]];
const COATS = [0xd9b07a, 0xc98f4e, 0xf0dcc0, 0xa87a4a, 0x8c6a4e, 0xe8c9a0, 0xb8b0a8, 0xf2e2d2, 0x6e5440, 0xdca96a];
const N_FOLK = 14, N_COINS = 40, HOOK_JAR = .75;   // HOOK_JAR: the jar's level once everybody has put in
const PLAYABLE = new Set(['buy', 'jar', 'look', 'bplay']);
const _p = new THREE.Vector3(), _q = new THREE.Vector3(), _m = new THREE.Matrix4(), _qt = new THREE.Quaternion(), _s = new THREE.Vector3();
const clamp = THREE.MathUtils.clamp, lerp = THREE.MathUtils.lerp;
const smooth = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const easeOutBack = x => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };
const yawTo = (from, to) => Math.atan2(to.x - from.x, to.z - from.z);
function rng(seed) { let s = (seed >>> 0) || 1; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
// (verify) free a prop's own geometry, never the paper sprites' shared cards (paper-props caches them; userData.shared marks them,
// and every paper sprite group is userData.paper): disposing those made three.js re-upload them on the next frame
function disposeOwnGeo(g) { g?.traverse?.(o => { if (!o.isMesh || o.isSprite || o.userData?.paper || o.parent?.userData?.paper || o.geometry?.userData?.shared) return; o.geometry?.dispose?.(); }); }
function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; }

// ---------- the beats: their clocks and lines ----------
// every beat: its trick, then the tag (SIMPLE: no p_before; the warm tint carries the flashback). A playable beat (play: when
// control comes) times its trick from the A press (B.actT) and sets B.tag then; a cinematic beat has B.tag fixed here.
const BEATS = {
  prices: { play: 1.0, tag: Infinity },
  market: { play: 1.0, tag: Infinity, say: .9, roll: 1.2, card: 0 },   // card: set from the line's length at the press
  news: { walk: .4, buy: 3.0, say1: 3.2, lie: 6.6, play: 10.2, tag: Infinity },
  jar: { teacher: .6, clink: 3.2, musk: 3.6, hand: 6.8, say: 7.2, tag: 0 },   // the teacher's coin first, in her own shot; then he walks in
  story: { walk: .3, say1: 2.9, tagGap: 1.0, tag: 0 },   // (SIMPLE) about 13 s: he walks in (2.4 s), one line, the tag
};
BEATS.jar.tag = BEATS.jar.say + LEN.p3_jar_musk + 1.4;
const BEAT_FOR = { trump: 'prices', bloomberg: 'story', walton: 'story', ellison: 'market', zuckerberg: 'story', page: 'story', bezos: 'news', musk: 'jar' };
// the story beat (SIMPLE): ONE number-free line (sourced: boss.story.source), its clip, and when its one picture event starts,
// in seconds into the line (e1). The full fact (boss.story.lesson) and its source go to the grown-ups' page (ctx.note).
const STORY = {
  bloomberg: { clip: 'p5_story_bloomberg', line: 'This part is true. Michael Bloomberg spent a giant pile of his own money to try to be president.', e1: 2.0 },
  walton: { clip: 'p5_story_walton', line: "This part is true. Rob Walton's family owns Walmart. Some people who work there need help buying food.", e1: 1.2 },
  zuckerberg: { clip: 'p3_story_zuckerberg_1', line: 'This part is true. When new apps got popular, Mark Zuckerberg bought them.', e1: 1.0 },
  page: { clip: 'p5_story_page', line: "This part is true. A judge said Larry Page's Google keeps almost all the searching to itself.", e1: 1.2 },
};
// every clip this file may play (main.js preloads them): the NEW ids and the old ones they fall back to
const CLIPS = ['o5_buy', 'o_bought', 'o5_jar', 'o3_your_turn', 'o3_taxes', 'o3_share_2', 'p3_giants_story', 'o_leave',
  'o3_look', 'o3_empty', 'o5_fall', 'o5_call_molly', 'o5_call_walnut', 'p3_catchup', ...Object.keys(NAMES0).map(id => `p5_tag_${id}`),
  'p3_prices_trump', 'p5_market_go', 'p5_market', 'p5_fair', 'w5_fair', 'w5_notfair', 'p5_decide', 'p3_news_bezos_1', 'p3_news_bezos_2', 'p3_news_go', 'p3_news_look',
  'p5_news_stand', 'p3_news_fixed', 'p3_jar_musk', ...Object.values(STORY).map(s => s.clip)];   // (the old clips the NEW ones replaced were deleted once these were rendered)

// ---------- the jar: glass on a stone stand, coins inside, a sign (the paper sprite in paper art mode) ----------
// The storybook jar (3D, toon, ink): a stone plinth, a glass jar whose far wall is opaque (so its ink hull only shows as a
// silhouette, and the coins read against it), a gold column of coins with a heap on top, a cream label band that says
// THE JAR three times round (it reads from every camera), a brass rim at the neck, a soft highlight on the glass's upper
// left in view space (ART-DIRECTION rule 3), and a blob shadow. Same size and API as the sprite: 1.45 m, coins enter at
// y 1.3, setFill(0..1) / fill() / dispose().
const JAR = { base: .17, body: .44, top: 1.06, neck: 1.32, rimY: 1.36 };
function jarProfile() {
  const p = [[0, JAR.base], [.34, JAR.base], [.41, JAR.base + .04], [.44, .3], [JAR.body, JAR.top - .06], [.42, JAR.top + .04], [.36, 1.18], [.31, 1.25], [.3, JAR.neck]];
  return p.map(([r, y]) => new THREE.Vector2(r, y));
}
function jarLabelCanvas() {
  const w = 1536, h = 192, c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
  g.fillStyle = '#fbf0d4'; g.fillRect(0, 0, w, h); g.fillStyle = '#3b2516'; g.fillRect(0, 0, w, 14); g.fillRect(0, h - 14, w, 14);
  g.strokeStyle = '#d7262c'; g.globalAlpha = .55; g.lineWidth = 5; g.beginPath(); g.moveTo(0, 26); g.lineTo(w, 26); g.moveTo(0, h - 26); g.lineTo(w, h - 26); g.stroke(); g.globalAlpha = 1;
  g.font = `700 112px ${FONT_SB}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  // one THE JAR on the front third (the band turns to face the camera: makeStoryJar's label), coins round the rest
  g.font = `700 104px ${FONT_SB}`; g.fillStyle = '#3b2516'; g.fillText('THE JAR', w / 6, h / 2 + 6);
  g.fillStyle = '#f2c230'; g.strokeStyle = '#3b2516'; g.lineWidth = 6;
  for (let i = 0; i < 6; i++) { const x = w / 3 + (i + .5) * w * 2 / 3 / 6; g.beginPath(); g.arc(x, h / 2, 26, 0, 7); g.fill(); g.stroke(); }
  return c;
}
function coinRowsCanvas() {   // the coin column's side: rows of coin edges, staggered, inked
  // (revision) thick coin edges, not a weave: two tall rows per tile, each coin a wide rounded bar with a dark rim line,
  // a bright top face sliver and a white glint, so the column reads as stacked coins even close up
  const w = 256, h = 128, c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
  g.fillStyle = '#7a4a12'; g.fillRect(0, 0, w, h);
  for (let row = 0; row < 2; row++) for (let x = -64 + (row % 2) * 64; x < w + 64; x += 128) { const y = row * 64 + 32, k = ((row * 3 + x / 64) % 3 + 3) % 3;
    g.fillStyle = ['#e9b324', '#f2c230', '#dca21c'][k]; g.strokeStyle = '#5a3410'; g.lineWidth = 6;
    g.beginPath(); g.roundRect(x - 60, y - 27, 120, 54, 20); g.fill(); g.stroke();
    g.fillStyle = '#fbe08a'; g.beginPath(); g.roundRect(x - 52, y - 22, 104, 12, 6); g.fill();   // the top face, catching light
    g.strokeStyle = 'rgba(90,52,16,.55)'; g.lineWidth = 3; for (let i = -44; i <= 44; i += 11) { g.beginPath(); g.moveTo(x + i, y - 4); g.lineTo(x + i, y + 20); g.stroke(); }   // the milled edge
    g.fillStyle = 'rgba(255,253,235,.95)'; g.beginPath(); g.ellipse(x - 26, y - 16, 13, 4, 0, 0, 7); g.fill(); }
  return c;
}
function glassMaterial() {   // the near glass: pale, mostly see-through, a white streak where the view-space normal faces upper left
  const m = toonMat(0xd6eef6, { grain: false, transparent: true, opacity: .28, depthWrite: false, ramp: toonRamp({ levels: [.8, .92, 1], edges: [.3, .55] }) });
  const prev = m.onBeforeCompile, pk = m.customProgramCacheKey;
  m.onBeforeCompile = (sh, r) => { prev(sh, r);
    sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', /* glsl */`
{ vec3 gN = normalize(normal); float edge = 1. - abs(dot(gN, normalize(vViewPosition)));
  float streak = smoothstep(-.78, -.70, gN.x) * (1. - smoothstep(-.56, -.48, gN.x)) * smoothstep(-.3, .2, gN.y + .1);
  float dot2 = smoothstep(.36, .42, gN.x) * (1. - smoothstep(.46, .52, gN.x)) * .5;
  outgoingLight = mix(outgoingLight, vec3(1., .99, .95), clamp(streak + dot2, 0., 1.) * .85);
  diffuseColor.a = clamp(diffuseColor.a + edge * edge * .35 + (streak + dot2) * .6, 0., 1.); }
#include <opaque_fragment>`); };
  m.customProgramCacheKey = () => pk() + '|jarglass'; return m;
}
const _lbV = new THREE.Vector3();
function makeStoryJar() {
  const g = new THREE.Group(); g.name = 'jar';
  const prof = jarProfile(), seg = lite ? 22 : 36, glassG = sbMat('jarGeo', () => new THREE.LatheGeometry(prof, seg));
  const stone = sbMat('jarStone', () => toonMat(0xd9c6a4, { grain: { amount: .1, scale: 6 } }));   // (revision) a warm pale stone: the plinth read as a big dark disc
  const plinth = new THREE.Mesh(sbMat('jarPlinthG', () => new THREE.CylinderGeometry(.5, .55, JAR.base, seg)), stone);
  plinth.position.y = JAR.base / 2; plinth.castShadow = plinth.receiveShadow = true; g.add(plinth); sbInk(plinth, {}, true);
  // the far wall, from inside: opaque, a cool glass blue that darkens toward the bottom
  const back = new THREE.Mesh(glassG, sbMat('jarBack', () => toonMat(0xcfe8ef, { side: THREE.BackSide, emissive: 0x2a4a55, grain: { amount: .04, scale: 8 }, ramp: toonRamp({ levels: [.62, .84, 1], edges: [.34, .58] }) }))); back.castShadow = true; g.add(back);
  const bottom = new THREE.Mesh(sbMat('jarBottomG', () => new THREE.CircleGeometry(.36, seg).rotateX(-Math.PI / 2)), sbMat('jarBottom', () => toonMat(0x9cc4d2))); bottom.position.y = JAR.base + .005; g.add(bottom);
  // the coins: a column (its side texture repeats with the height) and a heap on top that rides up with it
  const rowsTex = sbMat('jarRowsTex', () => { const t = srgbTex(coinRowsCanvas()); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; }).clone(); rowsTex.needsUpdate = true;
  const colM = rimLight(toonMat(0xffffff, { map: rowsTex, grain: false, emissive: 0x2a1800 }), .5);
  const column = new THREE.Mesh(sbMat('jarColG', () => new THREE.CylinderGeometry(.405, .405, 1, seg, 1, false).translate(0, .5, 0)), colM);
  column.position.y = JAR.base + .01; column.castShadow = true; g.add(column);
  const heapN = lite ? 14 : 30, heap = new THREE.InstancedMesh(sbCoinGeo(), sbGold(), heapN);
  { const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3(1, 1, 1); const rr = rng(7);
    for (let i = 0; i < heapN; i++) { const a = i * 2.4 + rr() * .5, rad = Math.sqrt((i + .5) / heapN) * .33; p.set(Math.cos(a) * rad, .012 + (1 - rad / .36) * .07 + rr() * .02, Math.sin(a) * rad);
      e.set((rr() - .5) * .6, rr() * 3, (rr() - .5) * .6); q.setFromEuler(e); m.compose(p, q, s); heap.setMatrixAt(i, m); } }
  heap.castShadow = true; g.add(heap); sbInk(heap, { px: 1.4 });
  // the glass, near side, and its ink (the hull's far side hides behind the opaque back wall)
  const glass = new THREE.Mesh(glassG, sbMat('jarGlass', glassMaterial)); glass.renderOrder = 2; g.add(glass);
  inkOutline(back, { px: 2.4, maxWorld: .03 });
  // the label band and the brass rim at the neck
  const label = new THREE.Mesh(sbMat('jarLabelG', () => new THREE.CylinderGeometry(JAR.body + .006, JAR.body + .006, .3, seg * 2, 1, true)),
    sbMat('jarLabel', () => toonMat(0xffffff, { map: srgbTex(jarLabelCanvas()), grain: { amount: .03, scale: 10 }, ramp: toonRamp({ levels: [.62, .86, 1], edges: [.34, .58] }) })));
  label.position.y = .64; g.add(label);
  label.onBeforeRender = (r, sc, cam) => {   // the band turns so THE JAR (the texture's first third, centred at u 1/6 = 60 deg) faces whoever looks
    _lbV.setFromMatrixPosition(cam.matrixWorld); label.parent.worldToLocal(_lbV); label.rotation.y = Math.atan2(_lbV.x, _lbV.z) - Math.PI / 3; label.updateMatrixWorld(); };
  const rim = new THREE.Mesh(sbMat('jarRimG', () => new THREE.TorusGeometry(.31, .045, 8, seg).rotateX(Math.PI / 2)), sbMat('jarRim', () => rimLight(toonMat(0xc9923a, { grain: false }), .6)));
  rim.position.y = JAR.rimY - .03; rim.castShadow = true; g.add(rim); sbInk(rim, {}, true);
  const blob = blobShadow({ radius: .72, opacity: .3 }); blob.position.y = .012; g.add(blob);
  let f = -1;
  const setFill = v => { v = clamp(+v || 0, 0, 1); if (v === f) return; f = v; const h = Math.max(.001, v * (JAR.top - JAR.base - .04)); column.scale.y = h; column.visible = heap.visible = v > .002;
    heap.position.y = JAR.base + .01 + h; const sq = Math.min(1, .55 + v * 3); heap.scale.set(sq, 1, sq); rowsTex.repeat.set(3, h / .14); };
  setFill(0);
  g.userData.setFill = setFill; g.userData.fill = () => Math.max(0, f); g.userData.coins = column; g.userData.glass = glass; g.userData.storybook = true;
  g.userData.dispose = () => { g.parent?.remove(g); colM.dispose(); rowsTex.dispose(); blob.material.dispose(); heap.dispose(); };
  return g;
}

export function makeJar() {
  if (storybook()) { try { return makeStoryJar(); } catch (e) { console.warn('storybook jar', e); } }
  if (Props.artMode?.() === 'paper' && typeof Props.makeJarSprite === 'function') {
    const g = Props.makeJarSprite();
    if (g?.userData?.setFill) {
      if (typeof g.userData.fill !== 'function') { let f = 0; const set = g.userData.setFill; g.userData.setFill = v => { f = clamp(v, 0, 1); set(f); }; g.userData.fill = () => f; }
      if (typeof g.userData.dispose !== 'function') g.userData.dispose = () => {};
      return g;
    }
  }
  const g = new THREE.Group(); const stone = new THREE.MeshStandardMaterial({ color: 0x8f8880, roughness: .95 });
  const stand = new THREE.Mesh(new THREE.CylinderGeometry(.5, .6, .5, 16), stone); stand.position.y = .25; stand.castShadow = stand.receiveShadow = true; g.add(stand);
  const glass = new THREE.Mesh(new THREE.CylinderGeometry(.42, .36, .9, 24, 1, true), new THREE.MeshPhysicalMaterial({ color: 0xcfe9f5, transparent: true, opacity: .32, roughness: .05, metalness: 0, transmission: 0, side: THREE.DoubleSide, depthWrite: false })); glass.position.y = .5 + .45; g.add(glass);
  const bottom = new THREE.Mesh(new THREE.CircleGeometry(.36, 24), new THREE.MeshStandardMaterial({ color: 0x9fb8c4, roughness: .3, side: THREE.DoubleSide })); bottom.rotation.x = -Math.PI / 2; bottom.position.y = .505; g.add(bottom);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(.42, .035, 10, 28), new THREE.MeshStandardMaterial({ color: 0xd9c08a, roughness: .35, metalness: .4 })); rim.rotation.x = Math.PI / 2; rim.position.y = 1.4; g.add(rim);
  const coins = new THREE.Mesh(new THREE.CylinderGeometry(.33, .33, 1, 20), new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: .35, metalness: .6, emissive: 0x6a4a00, emissiveIntensity: .25 })); coins.position.y = .51; coins.scale.y = .001; g.add(coins);
  const board = textCanvas(['THE JAR', 'everybody puts in a little'], { w: 900, pad: 40 }); const tex = new THREE.CanvasTexture(board); tex.colorSpace = THREE.SRGBColorSpace;
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5 * board.height / board.width), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide })); sign.position.set(0, .34, .62); sign.rotation.x = -.35; g.add(sign);
  const label = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5 * board.height / board.width), sign.material); label.position.set(0, .34, -.62); label.rotation.set(.35, Math.PI, 0); g.add(label);
  g.userData.coins = coins; g.userData.glass = glass; g.userData.setFill = f => { f = clamp(f, 0, 1); coins.scale.y = Math.max(.001, f * .84); coins.position.y = .51 + coins.scale.y / 2; };
  g.userData.fill = () => coins.scale.y <= .0011 ? 0 : coins.scale.y / .84;
  g.userData.dispose = () => { for (const o of [stand, glass, bottom, rim, coins, sign]) { o.geometry.dispose(); o.material.dispose(); } tex.dispose(); };
  return g;
}

// ---------- canvases ----------
// the newspaper's front page: a jar, full and smiling (our story's paper) or empty (the true picture)
function jarPageCanvas(full) {
  const sb = storybook(), [c, g] = canvas(512, 400); g.fillStyle = sb ? '#fbf0d4' : '#fbf7ec'; g.fillRect(0, 0, 512, 400); g.fillStyle = sb ? '#3b2516' : '#2b2418'; g.fillRect(0, 0, 512, 70);
  if (sb) { g.strokeStyle = '#a8743f'; g.globalAlpha = .5; g.lineWidth = 4; for (const y of [84, 380]) { g.beginPath(); g.moveTo(20, y); g.lineTo(492, y); g.stroke(); } for (let i = 0; i < 6; i++) { g.beginPath(); g.moveTo(30, 120 + i * 40); g.lineTo(140, 120 + i * 40); g.stroke(); } g.globalAlpha = 1; }
  g.fillStyle = '#fbf7ec'; g.font = `700 46px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(full ? 'THE JAR IS FINE!' : 'THE JAR IS EMPTY', 256, 37);
  const x = 166, y = 100, w = 180, h = 260;
  if (full) { g.fillStyle = '#f2c230'; g.beginPath(); g.roundRect(x + 10, y + 40, w - 20, h - 50, 26); g.fill(); g.fillStyle = '#d9a514'; for (let i = 0; i < 18; i++) { g.beginPath(); g.arc(x + 32 + (i % 4) * 40 + (i >> 2) % 2 * 18, y + 70 + (i >> 2) * 40, 15, 0, 7); g.fill(); } }
  g.lineWidth = 9; g.strokeStyle = '#3b2516'; g.beginPath(); g.roundRect(x, y + 20, w, h - 20, 30); g.stroke(); g.fillStyle = '#c9a26a'; g.fillRect(x + 20, y, w - 40, 26); g.strokeRect(x + 20, y, w - 40, 26);
  g.fillStyle = '#3b2516'; g.beginPath(); g.arc(x + 62, y + 150, 12, 0, 7); g.arc(x + w - 62, y + 150, 12, 0, 7); g.fill();
  g.lineWidth = 8; g.beginPath(); if (full) g.arc(x + w / 2, y + 180, 42, .15 * Math.PI, .85 * Math.PI); else { g.moveTo(x + w / 2 - 34, y + 205); g.lineTo(x + w / 2 + 34, y + 205); } g.stroke();
  if (full) { g.fillStyle = sb ? '#6aa84a' : '#3a9a4a'; g.font = `900 120px ${FONT}`; g.fillText('✓', 430, 230); } else { g.fillStyle = sb ? '#d7262c' : '#b3261e'; g.font = `900 120px ${FONT}`; g.fillText('?', 430, 230); }
  return c;
}
// a made-up app tile: the shared icon from props (P.appIconCanvas), else a plain palette tile with a simple shape
function appTile(kind, bg) {
  const ic = Props.appIconCanvas?.(kind, 256); if (ic) return ic;
  const [c, g] = canvas(256, 256); g.fillStyle = bg; g.beginPath(); g.roundRect(8, 8, 240, 240, 54); g.fill(); g.fillStyle = '#fbf0d4';
  if (kind === 'seed') { g.beginPath(); g.ellipse(128, 132, 46, 70, .5, 0, 7); g.fill(); } else { for (const [x, y, r] of [[128, 150, 46], [80, 92, 22], [128, 72, 22], [176, 92, 22]]) { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); } }
  return c;
}
// a phone, no brand: a dark slab with a bright screen
// (storybook) the phone redrawn: a warm rounded body with an ink edge and a highlight, a soft glow round it, a lit screen
// with a search bar (magnifier, cursor) and a few result lines, a camera dot and a home button. No brand.
function storyPhoneCanvas() {
  const [c, g] = canvas(300, 440), x = 50, y = 40, w = 200, h = 360;
  const halo = g.createRadialGradient(0, 0, 40, 0, 0, 148); halo.addColorStop(0, 'rgba(255,244,200,.9)'); halo.addColorStop(.55, 'rgba(255,236,170,.4)'); halo.addColorStop(1, 'rgba(255,236,170,0)');
  g.save(); g.translate(150, 220); g.scale(1, 1.46); g.fillStyle = halo; g.beginPath(); g.arc(0, 0, 148, 0, 7); g.fill(); g.restore();   // the glow, fading to nothing inside the canvas
  g.fillStyle = '#e8573a'; g.strokeStyle = '#3b2516'; g.lineWidth = 9; g.beginPath(); g.roundRect(x, y, w, h, 40); g.fill(); g.stroke();   // the case
  g.fillStyle = 'rgba(255,220,190,.55)'; g.beginPath(); g.roundRect(x + 10, y + 10, 16, h - 60, 8); g.fill();   // its highlight, upper left
  const sx = x + 20, sy = y + 44, sw = w - 40, sh = h - 104;
  const scr = g.createLinearGradient(0, sy, 0, sy + sh); scr.addColorStop(0, '#fffbe8'); scr.addColorStop(1, '#cfeaf7');
  g.fillStyle = scr; g.lineWidth = 5; g.beginPath(); g.roundRect(sx, sy, sw, sh, 16); g.fill(); g.stroke();
  g.fillStyle = '#ffffff'; g.strokeStyle = '#3b2516'; g.lineWidth = 4; g.beginPath(); g.roundRect(sx + 12, sy + 22, sw - 24, 40, 20); g.fill(); g.stroke();   // the search bar
  g.lineWidth = 5; g.beginPath(); g.arc(sx + 34, sy + 40, 9, 0, 7); g.stroke(); g.beginPath(); g.moveTo(sx + 41, sy + 47); g.lineTo(sx + 49, sy + 55); g.stroke();
  g.fillStyle = '#3a7bd5'; g.fillRect(sx + 60, sy + 30, 4, 22);   // the cursor
  const bars = [['#3a7bd5', .8], ['#c9b08a', .62], ['#c9b08a', .5], ['#3a7bd5', .7], ['#c9b08a', .56], ['#c9b08a', .4]];
  bars.forEach(([col, k], i) => { g.fillStyle = col; g.beginPath(); g.roundRect(sx + 16, sy + 84 + i * 26, (sw - 32) * k, 11, 6); g.fill(); });
  g.fillStyle = '#3b2516'; g.beginPath(); g.roundRect(146 - 20, y + 18, 40, 9, 5); g.fill(); g.beginPath(); g.arc(178, y + 22, 5, 0, 7); g.fill();   // speaker and camera
  g.fillStyle = '#fbf0d4'; g.lineWidth = 4; g.beginPath(); g.arc(150, y + h - 30, 15, 0, 7); g.fill(); g.stroke();   // home button
  return c;
}
// (storybook) a question bubble: big, round, a red ? on cream with an ink edge and a little tail
function storyQCanvas() {
  const [c, g] = canvas(220, 240); g.fillStyle = '#fffaf0'; g.strokeStyle = '#3b2516'; g.lineWidth = 10;
  g.beginPath(); g.arc(110, 104, 92, 0, 7); g.fill(); g.stroke(); g.beginPath(); g.moveTo(88, 186); g.lineTo(110, 232); g.lineTo(132, 186); g.closePath(); g.fill(); g.stroke();
  g.fillStyle = '#fffaf0'; g.fillRect(84, 176, 52, 16);
  g.fillStyle = '#d7262c'; g.font = `700 150px ${FONT_SB}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('?', 110, 112); return c;
}
// (SIMPLE) Bloomberg's vote sign as a picture: a placard on a stick, a big check mark and a star, no words
function voteCanvas() {
  const [c, g] = canvas(220, 260); g.lineWidth = 9; g.strokeStyle = '#3b2516'; g.lineJoin = 'round'; g.lineCap = 'round';
  g.fillStyle = '#a8743f'; g.fillRect(102, 150, 16, 104); g.strokeRect(102, 150, 16, 104);
  g.fillStyle = '#fbf0d4'; g.beginPath(); g.roundRect(14, 12, 192, 150, 22); g.fill(); g.stroke();
  g.fillStyle = '#3a7bd5'; g.beginPath(); g.roundRect(30, 28, 70, 70, 12); g.fill(); g.stroke();
  g.strokeStyle = '#fbf0d4'; g.lineWidth = 12; g.beginPath(); g.moveTo(44, 62); g.lineTo(60, 80); g.lineTo(88, 40); g.stroke();
  g.fillStyle = '#d7262c'; g.strokeStyle = '#3b2516'; g.lineWidth = 7; g.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 15 : 34; g.lineTo(152 + Math.cos(a) * r, 64 + Math.sin(a) * r); } g.closePath(); g.fill(); g.stroke();
  g.fillStyle = '#d7262c'; g.fillRect(30, 116, 160, 14); g.fillStyle = '#3a7bd5'; g.fillRect(30, 134, 160, 12);
  return c;
}
// (SIMPLE) Walton's store as a picture: a big shop with a striped awning, a window of shelves and a cart, no name
function storeCanvas() {
  const [c, g] = canvas(360, 280); g.lineWidth = 9; g.strokeStyle = '#3b2516'; g.lineJoin = 'round';
  g.fillStyle = '#d6e6f8'; g.beginPath(); g.roundRect(20, 70, 320, 190, 14); g.fill(); g.stroke();
  for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#fbf0d4' : '#3a7bd5'; g.beginPath(); g.moveTo(12 + i * 42, 34); g.lineTo(54 + i * 42, 34); g.lineTo(54 + i * 42, 92); g.quadraticCurveTo(33 + i * 42, 110, 12 + i * 42, 92); g.closePath(); g.fill(); }
  g.beginPath(); g.moveTo(12, 34); g.lineTo(348, 34); g.stroke(); g.fillStyle = '#f2c230'; g.beginPath(); g.roundRect(150, 10, 60, 30, 10); g.fill(); g.stroke();
  g.fillStyle = '#fffaf0'; g.beginPath(); g.roundRect(40, 124, 170, 108, 8); g.fill(); g.stroke();
  const cols = ['#d7262c', '#f2c230', '#6aa84a', '#3a7bd5']; for (let r = 0; r < 3; r++) { g.fillStyle = '#a8743f'; g.fillRect(48, 150 + r * 30, 154, 6); for (let k = 0; k < 6; k++) { g.fillStyle = cols[(r + k) % 4]; g.fillRect(54 + k * 24, 132 + r * 30, 16, 18); } }
  g.fillStyle = '#6b4423'; g.beginPath(); g.roundRect(236, 124, 82, 136, 8); g.fill(); g.stroke();
  return c;
}
// (SIMPLE) the teacher's badge: a red apple with a leaf, inked (a picture a four-year-old reads; no word)
function appleCanvas() {
  const [c, g] = canvas(200, 200); g.lineWidth = 10; g.strokeStyle = '#3b2516'; g.lineJoin = 'round';
  g.fillStyle = '#fffaf0'; g.beginPath(); g.arc(100, 106, 90, 0, 7); g.fill(); g.stroke();
  g.fillStyle = '#d7262c'; g.beginPath(); g.moveTo(100, 74); g.bezierCurveTo(64, 46, 30, 76, 40, 118); g.bezierCurveTo(48, 156, 80, 176, 100, 160); g.bezierCurveTo(120, 176, 152, 156, 160, 118); g.bezierCurveTo(170, 76, 136, 46, 100, 74); g.closePath(); g.fill(); g.stroke();
  g.fillStyle = 'rgba(255,230,210,.7)'; g.beginPath(); g.ellipse(70, 100, 9, 16, -.4, 0, 7); g.fill();
  g.lineWidth = 8; g.beginPath(); g.moveTo(100, 74); g.lineTo(104, 44); g.stroke();
  g.fillStyle = '#6aa84a'; g.lineWidth = 6; g.beginPath(); g.ellipse(124, 50, 20, 10, -.5, 0, 7); g.fill(); g.stroke();
  return c;
}
function phoneCanvas() { const [c, g] = canvas(200, 320); g.fillStyle = '#3b2516'; g.beginPath(); g.roundRect(10, 10, 180, 300, 34); g.fill(); g.fillStyle = '#cfe9f5'; g.beginPath(); g.roundRect(26, 40, 148, 236, 12); g.fill(); g.fillStyle = '#fbf0d4'; g.beginPath(); g.arc(100, 292, 9, 0, 7); g.fill(); return c; }

export function createPrologue(ctx) {
  const { scene, player, hub, city, gerbilFrom, makeBoss, play: play0, caption: caption0, data } = ctx;
  // while a skip fast-forwards to a beat's tag, the events in between run quietly (no voice, captions, sounds or bursts)
  let quiet = false;
  const sfx = { play: (...a) => quiet ? undefined : ctx.sfx?.play?.(...a), music: ctx.sfx?.music };
  const spawnBurst = (...a) => quiet ? undefined : ctx.spawnBurst?.(...a);
  const play = (...a) => quiet ? undefined : play0?.(...a);
  const caption = (...a) => quiet ? undefined : caption0?.(...a);
  const P = { get active() { return active; }, get t() { return t; }, get playable() { return active && !finished && PLAYABLE.has(phase); }, get prompt() { return null; }, get kind() { return kind; }, get phase() { return phase; },
    get _dbg() { return { beatX, folk, giants, phase, t, cineT, jarN, darkT, B }; },
    get walkTarget() { return P.playable && walking ? { x: walking.x, z: walking.z } : null; },
    get playYaw() { return playYaw; },   // the playable shot's yaw (main's movement basis): fixed for a step, set when the step starts
    start, playBeat, beatFor, act, update, cameraTarget, playCamera, takeCut, skip, dispose, TIMELINE, BEATS, clips: CLIPS };
  let active = false, finished = false, t = 0, root = null, onDone = null, r = rng(11), kind = null, phase = '', B = null;
  let cast = [], chosen = null, lastBoss = null, tagG = null, tint = null, pend = [], clock = 0, catchT = 0, skipped = false;
  let folk = [], giants = {}, coins = null, coinS = [], jar = null, signs = {}, collapsed = 0, order = [], once = {}, tip = null, jarTarget = new THREE.Vector3(), jarAxis = new THREE.Vector3(), jarFill0 = 0;
  let snapped = false, stand = null, sharers = [], jarN = 0, cineT = 0, darkT = 0;
  let tag = null, tagTex = {}, legoSet = null, walking = null, idleT = 0, phaseT = 0, shots = null, cardOpen = false, beatX = {};
  let SBK = false;   // the storybook look for this scene (set in setup)
  let cutPlay = false;   // main's next playable frame cuts (P.takeCut): only when the opening first hands her control
  // a playable step (SIMPLE): its go line [clip, text], whether she was already in reach when it started (walking up and touching
  // the target does the step; standing there does not), the idle reminder (once per step), the shot's fixed direction
  let goLine = null, wasNear = true, reminded = false, playYaw = PLAY_YAW, jarGlow = null;
  const frameDir = new THREE.Vector3(1, 0, 0);
  // every change of shot eases from where the camera was (no hard cuts): the shot's key, when it changed, where it eased from
  const ease = { key: null, t0: 0, fromP: new THREE.Vector3(), fromL: new THREE.Vector3(), outP: new THREE.Vector3(), outL: new THREE.Vector3() };
  const lastPos = new THREE.Vector3();
  // ink on this scene's props; a hull made for a geometry of the scene's own is freed with it
  const ink = (m, o, big) => { const h = sbInk(m, o, big); if (h && !m.geometry?.userData?.sbShared) D(h.geometry); return h; };
  const later = (sec, fn) => pend.push({ at: clock + sec, fn });   // run fn sec seconds from now (frame clock; no timers)
  const disposables = []; const D = o => { disposables.push(o); return o; };
  const camPos = new THREE.Vector3(), camLook = new THREE.Vector3(), camA = new THREE.Vector3(), camB = new THREE.Vector3();
  const name = () => ctx.name?.() || 'Molly';
  const kinds = () => (Array.isArray(hub?.sharedKinds) && hub.sharedKinds.length ? hub.sharedKinds : KINDS);
  const setShared = (k, on, o) => { try { hub?.setShared?.(k, on, o); } catch (e) { console.warn('setShared', e); } };
  const sharedPos = (k, out) => { const p = hub?.sharedPos?.(k); return out.copy(p && p.isVector3 ? p : KIND_POS[k] || _q.copy(JAR_POS).setY(1)); };
  const hillTop = () => (hub?.hillTop?.isVector3 ? hub.hillTop : HILL);
  const boss = id => (data?.bosses || []).find(b => b.id === id);
  const shownName = id => { const b = boss(id); return b?.display_name || b?.name || NAMES0[id] || id; };
  const at = (key, time) => { if (t < time || once[key]) return false; once[key] = true; return true; };   // fire once when t passes time
  const between = (a, b) => t >= a && t < b;
  // the beacon (SIMPLE section 2): main.js owns the one guide and passes it in; a missing guide never breaks the story
  const guide = (tg, o) => { if (!quiet) ctx.guide?.point?.(tg, o); };
  // one spoken line (SIMPLE section 3). id: the clip (null: nothing is played until its NEW clip is rendered). cap: a story or
  // lesson line, captioned with the voice on (in its short form when it has one); every other line is captioned only with the
  // voice off (core-ui's caption policy reads { cap, full, kind }). go: the step's own line (the voice gate never drops it).
  const say = (id, text, { cap = false, short = '', go = false, ms = 0 } = {}) => {
    const len = (id && LEN[id]) || text.split(/\s+/).length / 2.8, kd = go ? 'go' : 'story';
    // a line with a clip is captioned by the voice gate when it really plays (narrate.js CAP), so the caption and the voice stay together;
    // a line with no clip yet is only a caption
    if (id) play?.(id, text, { kind: kd, cap }); else caption?.(cap && short ? short : text, '', ms || (len + 1) * 1000, { cap, full: text, kind: kd });
  };

  // ---------- the shared set: townsfolk, coins, signs, the billionaires ----------
  function setup(k, ids) {
    if (root) dispose(); SBK = storybook(); kind = k; active = true; finished = false; t = 0; r = rng(11); collapsed = 0; once = {}; snapped = false; walking = null; idleT = 0; phaseT = 0; pend = []; clock = 0; catchT = 0; skipped = false; quiet = false; tagG = null;
    tip = null; jarN = 0; cineT = 0; darkT = 0; cardOpen = false; beatX = {}; sharers = []; goLine = null; wasNear = true; reminded = false; playYaw = PLAY_YAW; ease.key = null;
    root = new THREE.Group(); root.name = 'prologue'; scene.add(root); hub.prologueActive = true;
    ctx.city?.hideSigns?.(true); guide(null);   // (SIMPLE) the ruined street's signs stay out of the story's shots; no beacon until a step asks
    jar = hub.jar?.(); if (jar) { jarFill0 = jar.userData.fill?.() ?? 0; jar.position.copy(JAR_POS); jar.rotation.set(0, 0, 0); }
    folk = []; for (let i = 0; i < N_FOLK; i++) { const g = gerbilFrom({ color: COATS[i % COATS.length], scale: .78 + r() * .24 }); const f = { i, g, state: 'wander', t: r() * 2, spot: new THREE.Vector3(), speed: 1.3 + r() * .6, yaw: 0, yawT: 0, hop: -1, k: -1 };
      pickSpot(f); g.position.copy(f.spot); pickSpot(f); f.yaw = f.yawT = yawTo(g.position, f.spot); g.rotation.y = f.yaw; root.add(g); folk.push(f); }
    coins = SBK ? new THREE.InstancedMesh(sbCoinGeo(), sbGold(), N_COINS) : new THREE.InstancedMesh(D(new THREE.CylinderGeometry(.09, .09, .022, 14)), D(new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: .3, metalness: .7 })), N_COINS); coins.castShadow = !lite; coins.frustumCulled = false; root.add(coins); if (SBK) ink(coins, { px: 1.4 });
    coinS = []; for (let i = 0; i < N_COINS; i++) { coinS.push({ live: false, t: 0, out: false, who: null, fill: 0, from: new THREE.Vector3(), to: new THREE.Vector3() }); _m.makeScale(0, 0, 0); coins.setMatrixAt(i, _m); } coins.instanceMatrix.needsUpdate = true;
    signs = {}; for (const key in STALLS) { const S = STALLS[key], sp = SBK && kind === 'opening' ? _p.copy(S.sign).add(_s.set(.7, -.4, -.3)) : S.sign;   // (storybook, the opening) the sign a little lower and in front of the roof, so the buy shot holds it under the caption
      const A = priceSprite(S.lines, '#2b2418', sp), Bs = S.after ? priceSprite(S.after, '#b3261e', sp) : null; if (Bs) Bs.visible = false; signs[key] = { A, B: Bs, flipAt: Infinity }; }
    giants = {}; for (const id of ids) { const C = GIANTS[id]; const g = makeBoss(id); g.position.copy(C.start); g.rotation.y = -Math.PI / 2; root.add(g);
      const sack = makeBag(1); root.add(sack); giants[id] = { id, C, g, sack, s: 1.2, sT: 1.2, B: g.userData.boss, path: [], speed: 0, yawT: -Math.PI / 2, faceYaw: -Math.PI / 2, gone: false, laugh: [] }; giants[id].B?.play('idle'); placeSack(giants[id], 0); }
    sfx?.music?.start?.('market');
  }
  function placeGiant(G, p, look) { G.g.position.copy(p); G.g.rotation.y = G.yawT = G.faceYaw = yawTo(p, look); G.path = []; placeSack(G, 0); }
  function srgb(c) { const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = 4; return tx; }
  const textCanvas = sbText;   // every sign this file draws: the lookbook's signs in the storybook, the old boards otherwise
  function priceSprite(lines, fg, pos) { const c = textCanvas(lines, { w: 700, pad: 36, fg }); const s = new THREE.Sprite(D(new THREE.SpriteMaterial({ map: D(srgb(c)), transparent: true }))); const w = 2.0; s.scale.set(w, w * c.height / c.width, 1); s.userData.w = w; s.userData.h = s.scale.y; s.position.copy(pos); root.add(s); return s; }
  function labelSprite(lines, pos, w, tc = {}) { const c = textCanvas(lines, { w: 640, pad: 30, ...tc }); const s = new THREE.Sprite(D(new THREE.SpriteMaterial({ map: D(srgb(c)), transparent: true }))); s.scale.set(w, w * c.height / c.width, 1); s.userData.w = w; s.userData.h = s.scale.y; s.position.copy(pos); root.add(s); return s; }
  function picSprite(c, pos, w) { const s = new THREE.Sprite(D(new THREE.SpriteMaterial({ map: D(srgb(c)), transparent: true }))); s.scale.set(w, w * c.height / c.width, 1); s.userData.w = w; s.userData.h = s.scale.y; s.position.copy(pos); root.add(s); return s; }
  function pickSpot(f) { let tries = 12; do { f.spot.set(-9 + r() * 18, 0, -5.5 + r() * 12); } while (--tries > 0 && (blocked(f.spot, .5) || f.spot.distanceTo(JAR_POS) < 1.8 || Math.abs(f.spot.z) < .4 || (kind === 'opening' && (f.spot.distanceTo(BUY) < 1.4 || f.spot.distanceTo(COIN) < 1.4 || f.spot.distanceTo(LINE[3]) < 1.4)))); }
  function blocked(p, rad) { for (const [x, z, R] of OBST) if (Math.hypot(p.x - x, p.z - z) < R + rad) return true; return false; }
  // push a walker out of the static obstacles, the jar, the billionaires and Molly
  function pushOut(p, rad, self = null) {
    for (const [x, z, R] of OBST) push(p, x, z, R + rad);
    if (jar && jar.position.y < .05) push(p, JAR_POS.x, JAR_POS.z, .6 + rad);
    for (const id in giants) { const G = giants[id]; if (G === self || G.gone || !G.g.visible) continue; push(p, G.g.position.x, G.g.position.z, (self ? .6 : .55) + rad); }
    if (player.visible && self !== player) push(p, player.position.x, player.position.z, .3 + rad);
  }
  function push(p, x, z, R) { const dx = p.x - x, dz = p.z - z, d = Math.hypot(dx, dz); if (d < R && d > 1e-4) { p.x = x + dx / d * R; p.z = z + dz / d * R; } }

  // the newspaper stand (Bezos's beat): a green kiosk, a header that changes hands, a front page that can be fixed
  function makeStand() {
    const g = new THREE.Group(); const T = SBK ? (c, o) => D(toonMat(c, o)) : null;
    const green = SBK ? T(0x3f8a5c, { grain: { amount: .1, scale: 5 } }) : D(new THREE.MeshStandardMaterial({ color: 0x2f6b4a, roughness: .7 })), wood = SBK ? T(PAL.wood, { grain: { amount: .12, scale: 7 } }) : D(new THREE.MeshStandardMaterial({ color: 0x8a5a30, roughness: .85 })), cream = SBK ? T(PAL.cream, { grain: { amount: .05, scale: 9 } }) : D(new THREE.MeshStandardMaterial({ color: 0xf4e9d2, roughness: .8 }));
    const box = (w, h, d, x, y, z, m, inked = true) => { const o = new THREE.Mesh(D(new THREE.BoxGeometry(w, h, d)), m); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; g.add(o); if (SBK && inked) ink(o, {}, true); return o; };
    box(1.6, 1.0, .8, 0, .5, 0, green); box(1.7, .06, .9, 0, 1.03, .02, wood);
    for (const sx of [-1, 1]) box(.07, 1.2, .07, sx * .76, 1.66, -.32, wood);
    box(1.9, .08, 1.05, 0, 2.28, -.05, green);
    for (let i = 0; i < 4; i++) box(.48, .03 + i * .004, .34, -.5 + (i % 2) * .05, 1.07 + i * .025, .08, cream, i === 3);   // a stack of papers on the counter
    if (SBK) {   // the lookbook's kiosk: a plinth, a panel on the front, a striped valance that moves in the wind, a blob of shade
      box(1.72, .12, .92, 0, .06, 0, D(toonMat(PAL.stone, { grain: { amount: .12, scale: 6 } })));
      box(1.3, .62, .03, 0, .52, .41, D(toonMat(0x58a874, { grain: { amount: .08, scale: 5 } })), false);
      const st = document.createElement('canvas'); st.width = 256; st.height = 32; const sg = st.getContext('2d'); for (let i = 0; i < 8; i++) { sg.fillStyle = i % 2 ? '#fbf0d4' : '#3f8a5c'; sg.fillRect(i * 32, 0, 32, 32); }
      sg.fillStyle = '#3b2516'; sg.fillRect(0, 0, 256, 3); const stT = D(srgb(st)); stT.wrapS = THREE.RepeatWrapping; stT.repeat.x = 2;
      const vg = D(new THREE.BoxGeometry(1.94, .2, .02, 12, 2, 1)); vg.translate(0, -.1, 0); const val = new THREE.Mesh(vg, D(toonMat(0xffffff, { map: stT, wind: { amount: .05, from: -.2, stiffness: 1.2 }, grain: { amount: .05 } })));
      val.position.set(0, 2.24, .48); val.castShadow = true; g.add(val); ink(val, { wind: { amount: .05, from: -.2, stiffness: 1.2 } }, true);
      const bl = blobShadow({ radius: 1.2, squash: .62, opacity: .42 }); bl.position.y = .012; g.add(bl); D(bl.material); }
    const hdrA = D(srgb(textCanvas(['THE NEWSPAPER'], { w: 900, pad: 28, frameW: 16 }))), hdrB = D(srgb(textCanvas(['BEZOS NEWS'], { w: 900, pad: 28, frameW: 16, bg: '#2d3a5a', fg: '#ffffff' })));
    const hm = D(SBK ? toonMat(0xffffff, { map: hdrA, grain: { amount: .03 } }) : new THREE.MeshStandardMaterial({ map: hdrA, roughness: .8 })); const hdr = new THREE.Mesh(D(new THREE.PlaneGeometry(1.8, 1.8 * hdrA.image.height / hdrA.image.width)), hm); hdr.position.set(0, 2.32 + .9 * hdrA.image.height / hdrA.image.width + .04, .2); g.add(hdr);
    const hdrBack = new THREE.Mesh(hdr.geometry, hm); hdrBack.position.copy(hdr.position).setZ(-.3); hdrBack.rotation.y = Math.PI; g.add(hdrBack);
    // the front page: a big board standing on the counter's front edge, blank until the paper says the jar is fine
    const blank = D(srgb(textCanvas(['THE NEWS'], { w: 512, pad: 40, frameW: 10 }))), lie = D(srgb(jarPageCanvas(true))), truth = D(srgb(jarPageCanvas(false)));
    const pm = D(SBK ? toonMat(0xffffff, { map: blank, grain: { amount: .03 }, ramp: toonRamp({ levels: [.7, .9, 1], edges: [.3, .55] }) }) : new THREE.MeshBasicMaterial({ map: blank })); const page = new THREE.Mesh(D(new THREE.PlaneGeometry(1.5, 1.5 * 400 / 512)), pm); page.position.set(0, 1.62, .46); page.userData.popT = -1; g.add(page); if (SBK) { const bk = new THREE.Mesh(D(new THREE.BoxGeometry(1.56, 1.56 * 400 / 512, .04)), D(toonMat(PAL.wood))); bk.position.z = -.025; page.add(bk); ink(bk, {}, true); }
    const face = tex => { pm.map = tex; pm.needsUpdate = true; page.userData.popT = 0; page.scale.y = .01; };
    g.userData.sold = () => { hm.map = hdrB; hm.needsUpdate = true; hdr.scale.y = .01; hdrBack.scale.y = .01; g.userData.popT = 0; };
    g.userData.lie = () => face(lie); g.userData.truth = () => face(truth);
    g.userData.step = dt => { if (page.userData.popT >= 0) { page.userData.popT += dt; page.scale.y = Math.max(.01, easeOutBack(clamp(page.userData.popT / .6, 0, 1))); if (page.userData.popT > .6) page.userData.popT = -1; }
      if (g.userData.popT >= 0) { g.userData.popT += dt; const k = Math.max(.01, easeOutBack(clamp(g.userData.popT / .7, 0, 1))); hdr.scale.y = hdrBack.scale.y = k; if (g.userData.popT > .7) g.userData.popT = -1; } };
    g.userData.popT = -1; g.userData.top = V(0, .1, 1.08);
    return g;
  }

  // ---------- THE OPENING ----------
  function start(opts = {}) {
    setup('opening', IDS); onDone = opts.onDone || null; jarLine = false; phase = 'buy'; cast = IDS; chosen = null;
    city.setProgress(15, { instant: true }); jar?.userData.setFill(.12);
    for (const k of kinds()) setShared(k, false, { instant: true });
    for (const id of IDS) { giants[id].g.visible = false; giants[id].sack.visible = false; }
    player.visible = true; player.position.copy(START); player.rotation.set(0, yawTo(START, BUY), 0); lastPos.copy(START);   // where she starts; from here on main.js owns her
    makeTag(); setTag('$20');
    buildSharers(); makeJarGlow();
    order = city.lots.map(l => l.i).sort((a, b) => city.lots[b].d2 - city.lots[a].d2);
    beginStep(.8);   // (SIMPLE) the opening's first line 0.8 s after the title fades
    const testT = +(new URLSearchParams(location.search).get('t') || 0); if (testT > 0) { buy(true); for (const k of kinds()) setShared(k, true, { instant: true }); jarN = 4; jar?.userData.setFill(.36); dropCoin(true); }   // ?t= jumps into the hook (the game then fast-forwards t)
    return P;
  }
  function makeTag() { tag = new THREE.Sprite(D(new THREE.SpriteMaterial({ transparent: true, depthTest: false }))); tag.renderOrder = 12; tag.visible = false; root.add(tag); }
  function setTag(text) { if (!tagTex[text]) { const c = textCanvas([text], { w: 360, pad: 26, frameW: 12, bg: text === '$20' ? '#e9f7dc' : '#fff4c8' }); tagTex[text] = D(srgb(c)); } tag.material.map = tagTex[text]; tag.material.needsUpdate = true; const im = tagTex[text].image; tag.scale.set(.5, .5 * im.height / im.width, 1); tag.visible = true; }
  function holdLego() { legoSet = makeCrate(.12); legoSet.position.set(0, .1, .19); legoSet.scale.setScalar(.001); player.add(legoSet); legoSet.userData.pop = 0; }   // held against her chest
  // (SIMPLE) her coin's reward: a soft warm glow behind the jar that swells and fades once (no burst)
  function makeJarGlow() {
    const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'); const gr = g.createRadialGradient(64, 64, 4, 64, 64, 62);
    gr.addColorStop(0, 'rgba(255,236,160,1)'); gr.addColorStop(.45, 'rgba(255,214,110,.45)'); gr.addColorStop(1, 'rgba(255,214,110,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    jarGlow = new THREE.Sprite(D(new THREE.SpriteMaterial({ map: D(srgb(c)), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending })));
    jarGlow.position.copy(JAR_POS).setY(.85); jarGlow.scale.set(2.6, 2.6, 1); jarGlow.visible = false; jarGlow.userData.t = -1; root.add(jarGlow);
  }
  function glowJar() { if (!jarGlow || quiet) return; jarGlow.userData.t = 0; jarGlow.visible = true; }
  function stepJarGlow(dt) { if (!jarGlow || jarGlow.userData.t < 0) return; const u = (jarGlow.userData.t += dt) / 2.0;
    if (u >= 1) { jarGlow.userData.t = -1; jarGlow.visible = false; jarGlow.material.opacity = 0; return; }
    jarGlow.material.opacity = .6 * Math.sin(u * Math.PI); jarGlow.scale.setScalar(2.3 + .5 * Math.sin(u * Math.PI)); }
  // where she walks for the step (main.js walks her there after one A)
  function target() {
    if (phase === 'buy') return BUY; if (phase === 'jar' || phase === 'look') return COIN;
    if (phase === 'bplay') { if (kind === 'prices') return BUY; if (kind === 'market') return _q.copy(MARKET_AT).add(_s.set(1.1, 0, .3)); if (kind === 'news') return beatX.sawJar ? STAND_AT : COIN; }
    return null;
  }
  const REACH = 1.6;   // F: was 1.3, scaled for the 1.5x player
  function near(tg = target()) { return tg && Math.hypot(player.position.x - tg.x, player.position.z - tg.z) < REACH; }
  // the playable step (SIMPLE): the beacon's place (and its delay), and its go line [new clip, old clip, text, captioned]
  function stepInfo() {
    if (phase === 'buy' || (phase === 'bplay' && kind === 'prices')) return { at: BUY, delay: phase === 'buy' ? 2 : 3, go: ['o5_buy', 'o_buy', 'You have twenty dollars. Buy a Lego set!'] };
    if (phase === 'jar') return jarN < 4 ? { at: JAR_POS, go: ['o5_jar', 'o3_jar', 'Everybody puts a little in the jar.', true] } : { at: JAR_POS, go: ['o3_your_turn', 'o3_your_turn', 'Now you. Put your coin in.'] };
    if (phase === 'look') return { at: JAR_POS, go: ['o3_look', 'o3_look', 'Look in the jar.'] };
    if (phase === 'bplay' && kind === 'market') return { at: MARKET_AT, go: ['p5_market_go', null, 'Open the box!'] };
    if (phase === 'bplay' && kind === 'news') return beatX.sawJar ? { at: STAND_AT, go: ['p5_news_stand', null, 'Fix the paper!'] } : { at: JAR_POS, go: ['p3_news_go', 'p3_news_go', 'Look at the real jar.'] };
    return null;
  }
  let jarLine = false;   // the jar's line is the opening's lesson: if one quick A starts the jar run before its go line had its turn, the run says it
  function sayGo() { const S = stepInfo(); if (!S) return; const [nw, old, text, cap] = S.go; if (nw === 'o5_jar') jarLine = true; say(pick(nw, old), text, { go: true, cap: !!cap }); }
  // a step starts: the beacon on its place, the shot's direction fixed for the step, its go line `delay` s from now (if the step
  // is still on). Being in reach when it starts does nothing; walking up to it, or one A, does the step.
  function beginStep(delay = 0) {
    const S = stepInfo(); if (!S) return; walking = null; idleT = 0; reminded = false; wasNear = !!near();
    guide(S.at, { delay: S.delay ?? 3 }); setFrame();
    const ph = phase, n = jarN, sj = !!beatX.sawJar;
    if (delay > 0) later(delay, () => { if (active && !finished && phase === ph && jarN === n && !!beatX.sawJar === sj) sayGo(); }); else sayGo();
  }
  // the A press in a playable phase: do it here, or set the walk target (main.js walks her there; stepPlay does the step on arrival)
  function act() {
    if (!P.playable) return false; idleT = 0;
    if (near()) { doStep(); return true; }
    walking = target().clone(); return true;
  }
  function doStep() {
    walking = null;
    if (phase === 'buy') buy();
    else if (phase === 'jar') { if (jarN < 4) jarRun(); else dropCoin(); }
    else if (phase === 'look') emptyJar();
    else if (phase === 'bplay') beatAct();
  }
  function buy(q) {
    phase = 'jar'; phaseT = 0; tag.visible = false; walking = null; holdLego();
    folk.slice(0, 4).forEach((f, k) => { f.state = 'line'; f.k = k; f.speed = 1.8; });   // four townsgerbils line up at the jar
    if (q) { legoSet.scale.setScalar(1); legoSet.userData.pop = 1; if (signs.lego) signs.lego.A.visible = false; return; }
    sfx.play('built'); spawnBurst(scene, _p.copy(player.position).setY(1.2), 0xf2c230, 12);   // one sound, one small burst
    say('o_bought', 'Twenty dollars is one Lego set. Yay!', { cap: true, short: '$20 = one Lego set.' });
    if (signs.lego) signs.lego.A.visible = false;   // (SIMPLE) the price sign hides as the box pops (it comes back in Trump's beat)
    beginStep(LEN.o_bought + 1.6);   // the jar's line once the cheer is over
  }
  // the jar, one press (SIMPLE): the four townsgerbils drop their coins 1 s apart while one wide shot holds the jar and the four
  // shared things; each lights as its coin lands (its own glow, one chime). No cuts and no per-thing lines. Then "Now you."
  function jarRun() {
    phase = 'jarcine'; cineT = 0; walking = null; guide(null); const K = kinds();
    if (kind === 'opening' && !jarLine) { jarLine = true; say(pick('o5_jar', 'o3_jar'), 'Everybody puts a little in the jar.', { cap: true }); }
    for (let k = 0; k < 4; k++) later(JAR_RUN.first + k * JAR_RUN.gap, () => {
      const f = folk.find(x => x.state === 'line' && x.k === k), from = f ? _p.copy(f.g.position).setY(.4) : _p.copy(LINE[k]).setY(.4);
      if (f) { f.state = 'give'; f.hop = .3; f.yawT = yawTo(f.g.position, JAR_POS); f.t = .6; }
      launchCoin(from, _q.copy(JAR_POS).setY(1.3), false, null, .06);   // the jar fills a little per coin (it must not look full before the hook)
      const kd = K[k] || KINDS[k]; later(JAR_RUN.fly, () => { setShared(kd, true); sfx.play('chime'); });
    });
  }
  function dropCoin(q) {
    phase = 'hook'; t = 0; tag.visible = false; walking = null; guide(null);
    launchCoin(_p.copy(player.position).setY(.6), _q.copy(JAR_POS).setY(1.3), false, null, .06);
    if (q) return;
    later(.9, () => { sfx.play('chime'); glowJar(); });   // (SIMPLE) her coin: one chime and a soft glow on the jar, no burst
  }
  // control comes back after they leave: she looks in the jar
  function startLook() {
    phase = 'look'; phaseT = 0; walking = null; idleT = 0;
    for (const id in giants) { giants[id].g.visible = false; giants[id].sack.visible = false; }
    if (jar) { jar.position.copy(JAR_POS); jar.rotation.set(0, 0, 0); jar.userData.setFill(0); }
    player.visible = true; player.rotation.x = 0; player.position.copy(LOOK_START); player.rotation.set(0, yawTo(LOOK_START, JAR_POS), 0); lastPos.copy(LOOK_START);   // once, at the phase start
    beginStep(.6);
  }
  // her A on the empty jar: nothing comes out, then the dark
  function emptyJar() { phase = 'dark'; darkT = 0; guide(null); sfx.play('oops'); once.darkOut = 0; }
  // a skip in the hook: the short tail. The lights go out, the street falls at once, one line says what happened, then the town.
  function catchUp() {
    phase = 'catchup'; catchT = 0; skipped = true; tip = null; guide(null);
    for (const id in giants) { giants[id].g.visible = false; giants[id].sack.visible = false; }
    for (const f of folk) f.g.visible = false; for (const s of sharers) s.g.visible = false;
    if (tag) tag.visible = false; player.visible = false; if (jar) { jar.position.copy(JAR_POS); jar.rotation.set(0, 0, 0); jar.userData.setFill(0); }
    for (const k of kinds()) setShared(k, false, { instant: true });
    say('p3_catchup', 'In our story, the billionaires took the money from the jar, and the street fell down.', { cap: true, ms: (LEN.p3_catchup + PACE.catchPad) * 1000 });
  }

  // ---------- fair share: two gerbils, one with one coin stack, one with two ----------
  function buildSharers() {
    const cg = D(new THREE.CylinderGeometry(.11, .11, .035, 16)), cm = SBK ? sbGold() : D(new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: .3, metalness: .6, emissive: 0x6a4a00, emissiveIntensity: .2 }));
    const mk = (spot, stacks, color) => { const g = gerbilFrom({ color, scale: .95 }); g.position.copy(spot); g.rotation.y = yawTo(spot, JAR_POS); g.visible = false; root.add(g);
      const st = stacks.map(([dx, dz]) => { const s = new THREE.Group(); s.position.set(spot.x + dx, 0, spot.z + dz); for (let i = 0; i < 5; i++) { const c = new THREE.Mesh(cg, cm); c.position.y = .02 + i * .038; c.castShadow = true; s.add(c); if (SBK) ink(c, { px: 1.6 }); } if (SBK) { const bl = blobShadow({ radius: .2, opacity: .4 }); bl.position.y = .012; s.add(bl); D(bl.material); } s.visible = false; root.add(s); return s; });
      return { g, stacks: st, hop: -1, pop: -1 }; };
    sharers = [mk(V(-1.15, -3.3), [[-.42, -.12]], 0xc98f4e), mk(V(1.25, -3.3), [[.4, -.2], [.62, .14]], 0xe8c9a0)];
  }
  function startShare() { for (const s of sharers) { s.g.visible = true; s.pop = 0; for (const st of s.stacks) st.visible = true; } }   // (SIMPLE) no pop sound
  function shareDrop(i, si) { const S = sharers[i], st = S?.stacks[si]; if (!st) return; const top = [...st.children].reverse().find(c => c.visible); if (!top) return; top.visible = false; st.updateMatrixWorld(true);
    S.hop = .3; launchCoin(top.getWorldPosition(_p), _q.copy(JAR_POS).setY(1.3), false, null, .03); }
  function stepSharers(dt) { for (const S of sharers) { if (!S.g.visible) continue;
    if (S.pop >= 0) { S.pop += dt; const k = Math.max(.001, easeOutBack(clamp(S.pop / .5, 0, 1))); S.g.scale.setScalar(k * .95 / .95); for (const st of S.stacks) st.scale.setScalar(k); if (S.pop > .5) S.pop = -1; }
    if (S.hop >= 0) { S.hop -= dt; const u = 1 - clamp(S.hop / .3, 0, 1); S.g.position.y = Math.sin(u * Math.PI) * .14; if (S.hop < 0) S.g.position.y = 0; }
    animateGerbil(S.g, { speed: 0, airborne: S.hop > .04, now: performance.now(), dt }); } }

  // ---------- THE BEATS ----------
  function beatFor(bossId) {
    lastBoss = bossId || null;
    if (bossId && BEAT_FOR[bossId]) return BEAT_FOR[bossId];
    const n = hub.beatenCount ? hub.beatenCount() : 0; return ['prices', 'market', 'news', 'jar'][n] || null;
  }
  function setTint(on) {   // the flashback's warm tint, a DOM layer under the captions
    if (on && !tint && typeof document !== 'undefined') { tint = document.createElement('div'); tint.id = 'flashbackTint'; tint.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:1;background:radial-gradient(ellipse at center, rgba(255,196,120,.16) 40%, rgba(110,70,30,.52) 100%);mix-blend-mode:multiply;'; document.body.appendChild(tint); }
    else if (!on && tint) { tint.remove(); tint = null; }
  }
  function setTagAt(x) { B.tag = x; B.end = x + Math.max(3.5, (LEN[tagClip(chosen)] ?? 3.5) + PACE.tagPad); }
  const tagClip = id => pick(`p5_tag_${id}`, `p3_tag3_${id}`);   // (SIMPLE) the short tag; every tag says "In our story"
  function playBeat(id, opts = {}) {
    if (!BEATS[id]) return false;
    chosen = opts.bossId || lastBoss || null; if (!GIANTS[chosen]) chosen = null;
    if (!chosen) chosen = { prices: 'trump', market: 'ellison', news: 'bezos', jar: 'musk' }[id] || null;
    if (!chosen || (id === 'story' && !STORY[chosen])) return false;   // the story beat is his own: nobody to tell it about, no beat
    setup(id, [chosen]); onDone = opts.onDone || null; phase = 'beat'; cast = [chosen];
    B = { ...BEATS[id] }; B.acted = false;
    if (id === 'story') setTagAt(B.say1 + (LEN[STORY[chosen].clip] ?? 6) + B.tagGap);
    else setTagAt(B.tag);
    shots = [...(id === 'story' ? storyShots() : SHOTS[id])];
    folk.forEach((f, i) => { f.state = 'watching'; f.g.position.copy(WATCH[i % WATCH.length]); f.spot.copy(f.g.position); });
    setTint(true);
    const G = giants[chosen]; G.g.visible = true;
    if (BEAT_SPOT[chosen] && id !== 'story') { const [p, look] = BEAT_SPOT[chosen]; placeGiant(G, p, look); }
    if (B.play != null) {   // a playable beat: Molly in the square from the start, at her spot (once); main moves her once it is playable
      const st = id === 'prices' ? START : id === 'market' ? MARKET_START : NEWS_START;
      player.visible = true; player.rotation.x = 0; player.position.copy(st); player.rotation.set(0, yawTo(st, id === 'prices' ? BUY : id === 'market' ? MARKET_AT : JAR_POS), 0); lastPos.copy(st);
    } else player.visible = false;
    jar?.userData.setFill(id === 'news' ? 0 : id === 'jar' ? .08 : jarFill0);
    if (id !== 'prices' && signs.lego) signs.lego.A.visible = false;   // (SIMPLE) the price sign is Trump's beat's only
    if (id === 'prices') setupPrices();
    if (id === 'market') setupMarket();
    if (id === 'news') { stand = makeStand(); stand.position.copy(STAND); stand.rotation.y = Math.PI / 2; root.add(stand); G.g.position.set(4.2, 0, -2.2); G.g.rotation.y = G.yawT = G.faceYaw = -Math.PI / 2; G.g.visible = false; }
    if (id === 'jar') setupJarBeat();
    if (id === 'story') { G.g.visible = false; G.sT = G.s = 1.4; setupStory(chosen); }
    return true;
  }
  function startPlay() { phase = 'bplay'; phaseT = 0; walking = null; idleT = 0; beginStep(0); }
  function beatAct() {
    if (kind === 'news' && !beatX.sawJar) return;   // her A before she has looked: main walks her (act set the target)
    B.acted = true; B.actT = t; phase = 'bcine'; guide(null);
    if (kind === 'prices') {   // (SIMPLE) she buys the box (it pops into her arms); then the sign flips, he laughs, the outlines, her box flies into one
      tag.visible = false; holdLego(); sfx.play('built');
      signs.lego.flipAt = t + 1.0; giants.trump.laugh = [t + 2.0, t + 4.6];
      shots.push({ at: t + .6, pos: [-3.5, 3.9, -4.3], look: [-7.8, 2.55, 2.4], blend: 1.6 });   // (verify) the sign, the counter's three outlines and Molly with her box in one frame
      setTagAt(t + 2.4 + LEN.p3_prices_trump + 1.4);
    }
    if (kind === 'market') {
      const clip = pick('p5_market', 'p3_market'); B.marketClip = clip;
      B.cardAt = t + B.say + (LEN[clip] ?? 5) + .6; setTagAt(B.cardAt + (LEN[pick('p5_decide', 'p3_fair_decide')] ?? 1.4) + 1.0);
      // (SIMPLE) one lower, closer shot that holds both ends: the gold houses up the hill and Gerbil Street, while the coins go one at a time
      shots.push({ at: t, pos: MARKET_SHOT.pos, look: MARKET_SHOT.look, blend: 1.6 });
      sfx.play('built'); beatX.crate.userData.pop = 0;
      beatX.coins.forEach((c, i) => { c.t0 = t + .1 + i * .07; });
    }
    if (kind === 'news') {
      stand.userData.truth(); sfx.play('right');   // one sound, no burst
      shots.push({ at: t, pos: [-.3, 2.6, -4.2], look: [-3.8, 1.9, -6.0], blend: 1.4 });
      say('p3_news_fixed', 'Now the paper shows the real jar.', { cap: true }); setTagAt(t + LEN.p3_news_fixed + 1.6);
    }
  }
  // Trump: the $20 tag over her head (SIMPLE: no box until she buys it), a little counter with three box outlines (hidden until the flip)
  function setupPrices() {
    makeTag(); setTag('$20');
    const wood = D(SBK ? toonMat(PAL.wood, { grain: { amount: .12, scale: 7 } }) : new THREE.MeshStandardMaterial({ color: 0xa8743f, roughness: .85 })); const top = new THREE.Mesh(D(new THREE.BoxGeometry(2.5, .08, .7)), wood); top.position.set(COUNTER.x, .82, COUNTER.z); top.castShadow = top.receiveShadow = true; root.add(top); if (SBK) ink(top, {}, true);
    for (const sx of [-1, 1]) { const leg = new THREE.Mesh(D(new THREE.BoxGeometry(.08, .82, .6)), wood); leg.position.set(COUNTER.x + sx * 1.15, .41, COUNTER.z); leg.castShadow = true; root.add(leg); if (SBK) ink(leg, {}, true); }
    if (SBK) { const bl = blobShadow({ radius: 1.4, squash: .35, opacity: .38 }); bl.position.set(COUNTER.x, .012, COUNTER.z); root.add(bl); D(bl.material); }
    const box = makeCrate(.46); const bb = new THREE.Box3().setFromObject(box); const sz = bb.getSize(new THREE.Vector3()); disposeOwnGeo(box);
    // (verify) each slot is a thick dashed ink outline drawn on a card that faces the camera (the 1 px cream line edges were faint dashes)
    const oc = document.createElement('canvas'); oc.width = 256; oc.height = Math.round(256 * Math.max(.5, sz.y / Math.max(.01, sz.x))); const og = oc.getContext('2d');
    og.fillStyle = 'rgba(251,240,212,.55)'; og.beginPath(); og.roundRect(12, 12, oc.width - 24, oc.height - 24, 22); og.fill(); og.setLineDash([30, 18]); og.lineWidth = 14; og.strokeStyle = '#3b2516'; og.lineCap = 'round'; og.stroke();
    const om = D(new THREE.SpriteMaterial({ map: D(srgb(oc)), transparent: true, depthWrite: false })), ow = sz.x * 1.2, oh = ow * oc.height / oc.width;
    beatX.outlines = [-.8, 0, .8].map(dx => { const l = new THREE.Sprite(om); l.position.set(COUNTER.x + dx, .86 + oh / 2, COUNTER.z); l.userData.w = ow; l.userData.h = oh; l.visible = false; l.scale.set(.001, .001, 1); l.renderOrder = 3; root.add(l); return l; });
    beatX.boxH = sz.y;
  }
  // Ellison: the market crate, ten coins inside, three gold houses on the lookout mound
  function setupMarket() {
    const crate = makeCrate(.6); crate.position.copy(MARKET_AT); root.add(crate); crate.userData.pop = -1; beatX.crate = crate;
    const gold = SBK ? D(rimLight(toonMat(0xf6cf3c, { grain: { amount: .08, scale: 3 }, emissive: 0x5a3c00 }), .7)) : D(new THREE.MeshStandardMaterial({ color: 0xffd447, roughness: .4, metalness: .2, emissive: 0xb07a00, emissiveIntensity: .55 })), roofM = SBK ? D(toonMat(PAL.red, { grain: { amount: .1, scale: 4 } })) : D(new THREE.MeshStandardMaterial({ color: 0xd7262c, roughness: .6 }));
    const body = D(new THREE.BoxGeometry(3.0, 2.4, 2.7)), roof = D(new THREE.ConeGeometry(2.4, 1.6, 4)); roof.rotateY(Math.PI / 4);
    const hl = hillTop(); beatX.houses = [[-3.4, .6], [0, -2.2], [3.4, .3]].map(([dx, dz]) => { const g = new THREE.Group(); const b = new THREE.Mesh(body, gold); b.position.y = 1.2; const rf = new THREE.Mesh(roof, roofM); rf.position.y = 3.2; b.castShadow = rf.castShadow = true; g.add(b, rf); g.position.set(hl.x + dx, hl.y - .25, hl.z + dz); g.rotation.y = .5; root.add(g);
      if (SBK) { ink(b, {}, true); ink(rf, {}, true); const dm = sbMat('mkDoor', () => toonMat(0x6b4423)), wm = sbMat('mkWin', () => toonMat(0xfff1c4, { emissive: 0x8a6a20, grain: false }));
        const dr = new THREE.Mesh(sbMat('mkDoorG', () => new THREE.BoxGeometry(.6, 1.1, .06)), dm); dr.position.set(0, .55, 1.36); g.add(dr);
        for (const sx of [-1, 1]) { const w = new THREE.Mesh(sbMat('mkWinG', () => new THREE.BoxGeometry(.5, .5, .06)), wm); w.position.set(sx * .9, 1.5, 1.36); g.add(w); ink(w, {}, true); } }
      return g; });
    // the coins: big, upright, they roll. Seven up the hill to the houses (by the square's west edge), three down Gerbil Street
    const cg = D(new THREE.CylinderGeometry(.55, .55, .12, 22)); cg.rotateZ(Math.PI / 2); const cm = SBK ? sbGold() : D(new THREE.MeshStandardMaterial({ color: 0xffd447, roughness: .3, metalness: .3, emissive: 0xb07a00, emissiveIntensity: .6 }));
    beatX.coins = []; for (let i = 0; i < 10; i++) { const up = i < 7; const g = new THREE.Group(); const m = new THREE.Mesh(cg, cm); m.position.y = .55; m.castShadow = true; g.add(m); if (SBK) { ink(m, { px: 2 }, true); const fc = new THREE.Mesh(sbMat('mkFaceG', () => new THREE.CylinderGeometry(.38, .38, .14, 22).rotateZ(Math.PI / 2)), sbMat('mkFace', () => rimLight(toonMat(0xe9a823, { grain: false }), .5))); m.add(fc); const bl = blobShadow({ radius: .45, squash: .5, opacity: .4 }); bl.position.y = .012; g.add(bl); D(bl.material); } g.visible = false; g.position.copy(MARKET_AT); root.add(g);
      const pop = V(MARKET_AT.x - .9 + Math.cos(i * 2.4) * .45, MARKET_AT.z + Math.sin(i * 2.4) * .8);   // the crate's far side from Molly
      const h = beatX.houses[up ? i % 3 : 0].position, pts = up ? [pop, V(-10.5, -1.2), V(h.x + (i % 2 ? .9 : -.9) * 1.6, h.z + 2.2 + (i >> 1) * .3, hl.y - .25)] : [pop, V(-1.9, 8.5), V(-1.6 + (i - 7) * .9, 10 + (i - 7) * .6)];   // (SIMPLE) just into the street mouth, so one closer shot holds both ends
      beatX.coins.push({ g, m, up, pts, t0: Infinity, dur: up ? 3.4 : 2.6, delay: up ? i * .5 : 3.9 + (i - 7) * .55, landed: false }); }   // one at a time: seven up, then three down
  }
  function stepMarket(dt) {
    const X = beatX; if (!X.crate) return;
    if (X.crate.userData.pop >= 0) { X.crate.userData.pop += dt; const u = X.crate.userData.pop; X.crate.scale.set(1 + Math.sin(Math.min(1, u / .5) * Math.PI) * .25, 1 - Math.sin(Math.min(1, u / .5) * Math.PI) * .15, 1 + Math.sin(Math.min(1, u / .5) * Math.PI) * .25); if (u > .5) { X.crate.userData.pop = -1; X.crate.scale.setScalar(1); } }
    for (const c of X.coins) { if (t < c.t0) continue; c.g.visible = true; const u = t - c.t0;
      if (u < .6) { const k = u / .6; c.g.position.lerpVectors(MARKET_AT, c.pts[0], k); c.g.position.y = .6 + Math.sin(k * Math.PI) * 1.4; c.m.rotation.x += dt * 12; continue; }
      const rollStart = B.actT + B.roll; if (t < rollStart) { c.g.position.copy(c.pts[0]); continue; }
      const k = clamp((t - rollStart - c.delay) / c.dur, 0, 1), e = smooth(k);
      const a = c.pts[0], b = c.pts[1], d = c.pts[2]; const L1 = a.distanceTo(b), L2 = b.distanceTo(d), s = e * (L1 + L2);
      if (s < L1) c.g.position.lerpVectors(a, b, s / L1); else c.g.position.lerpVectors(b, d, (s - L1) / Math.max(.01, L2));
      if (k < 1) { _s.copy(s < L1 ? b : d).sub(s < L1 ? a : b); c.g.rotation.y = Math.atan2(_s.x, _s.z); if (k > 0) c.m.rotation.x += dt * (L1 + L2) / c.dur / .4; }
      else if (!c.landed) c.landed = true; }   // (SIMPLE) no sound or burst per coin: one glint for the whole roll
    if (B.acted && at('marketGlint', B.actT + B.roll)) sfx.play('glint');
    if (B.acted && at('marketSay', B.actT + B.say)) {
      say(B.marketClip, 'This part is true. Seven went up the hill. Three went down the street.', { cap: true, short: 'This part is true: 7 up the hill, 3 down the street.' });
      ctx.note?.('market', '<p><b>The market grows (Larry Ellison\'s beat).</b> This part is true: when the market grew, the richest gerbils got most of the new coins. In our story, seven of ten new coins go up the hill to the richest tenth of families and three go down the street (the Federal Reserve\'s figures for new money, not Ellison\'s own). Lots of grown-ups argue about whether that is fair.</p>');
    }
    if (B.acted && at('fairCard', B.cardAt)) {
      // (SIMPLE) the question and two big thumbs, no body text; the beat's clock waits until she picks (cardOpen pauses t)
      const decide = () => { if (!cardOpen) return; cardOpen = false; ctx.closeCard?.(); say(pick('p5_decide', 'p3_fair_decide'), 'You get to decide.', { cap: true }); };
      if (!quiet && ctx.card) { cardOpen = true; ctx.card('', '', [{ label: '<span style="display:block;font-size:64px;line-height:1.1" aria-hidden="true">👍</span>Fair', say: ['w5_fair', 'Fair.'], on: decide }, { label: '<span style="display:block;font-size:64px;line-height:1.1" aria-hidden="true">👎</span>Not fair', say: ['w5_notfair', 'Not fair.'], on: decide }]   /* two big thumbs (SIMPLE section 5) */, { ask: [pick('p5_fair', null), 'Is that fair?'] }); }
      else say(pick('p5_decide', 'p3_fair_decide'), 'You get to decide.', { cap: true });
    }
  }
  // Musk: the teacher (a townsgerbil with a badge) walks to the jar and drops her coin; he stands over it and opens his hand
  function setupJarBeat() {
    // (verify) drawn at Molly's size so she reads as the teacher, not a speck under a floating word; the badge sits just over her
    const w = gerbilFrom({ color: 0xe8c9a0, scale: 1.45 }); w.position.set(-2.6, 0, -2.6); w.rotation.y = 2.4; root.add(w);
    beatX.teacher = { g: w, state: 'wait', yaw: 2.4 }; beatX.badge = picSprite(appleCanvas(), V(-2.6, -2.6, TEACH_TAG_Y + .1), .42);   // (SIMPLE) a picture badge, the teacher's apple, not a word
    // the $0 by the jar's lid, beside his hand, never over his face
    beatX.zero = labelSprite(['$0'], _p.copy(JAR_POS).setY(1.55).add(_s.set(.62, 0, .15)), storybook() ? .72 : .55, { bg: '#fff4c8', fg: '#b3261e' }); beatX.zero.visible = false;
    const G = giants.musk; G.g.position.set(5.0, 0, -2.6); G.g.rotation.y = G.yawT = G.faceYaw = -Math.PI / 2;
  }
  function stepJarBeat(dt) {
    const X = beatX, W = X.teacher, G = giants.musk; if (!W) return;
    if (at('teacherGo', B.teacher)) W.state = 'go';
    let speed = 0; if (W.state === 'go') { _p.set(-1.05, 0, -5.0).sub(W.g.position); const d = _p.length(); if (d > .06) { speed = 1.4; W.g.position.addScaledVector(_p.normalize(), Math.min(d, speed * dt)); W.yaw = Math.atan2(_p.x, _p.z); } else { W.state = 'jar'; W.yaw = yawTo(W.g.position, JAR_POS); } }
    if (at('clink', B.clink)) { launchCoin(_p.copy(W.g.position).setY(.5), _q.copy(JAR_POS).setY(1.3), false, null, .05); W.hop = .3; }
    if (W.hop >= 0) { W.hop -= dt; W.g.position.y = Math.sin((1 - clamp(W.hop / .3, 0, 1)) * Math.PI) * .12; if (W.hop < 0) W.g.position.y = 0; }
    W.g.rotation.y += Math.atan2(Math.sin(W.yaw - W.g.rotation.y), Math.cos(W.yaw - W.g.rotation.y)) * Math.min(1, dt * 8); X.badge.position.set(W.g.position.x, TEACH_TAG_Y + .1 + W.g.position.y, W.g.position.z);
    animateGerbil(W.g, { speed: speed * 2.2, airborne: (W.hop ?? -1) > .04, now: performance.now(), dt });
    if (at('muskGo', B.musk)) { goTo(G, [V(2.8, -6.3), BEAT_SPOT.musk[0]], GIANT_WALK); G.faceYaw = yawTo(BEAT_SPOT.musk[0], BEAT_SPOT.musk[1]); }
    if (at('hand', B.hand)) { X.zero.visible = true; X.zero.userData.popT = 0; sfx.play('oops'); G.laugh = [B.hand + .3, B.hand + 3.5]; }   // (SIMPLE) empty hand, $0, his laugh: no burst
    if (X.zero.visible && X.zero.userData.popT >= 0) { X.zero.userData.popT += dt; const k = Math.max(.001, easeOutBack(clamp(X.zero.userData.popT / .6, 0, 1))); X.zero.scale.set(X.zero.userData.w * k, X.zero.userData.h * k, 1); }
    if (at('muskSay', B.say)) say('p3_jar_musk', 'This part is true. One year, Elon Musk put in zero dollars. The rules let him.', { cap: true, short: 'This part is true: Musk put in $0.' });
  }
  // Bezos: he walks to the stand and buys it; the true line; then the paper shows the full jar (our story); then control
  function stepNews(dt) {
    const G = giants.bezos; if (!G || !stand) return;
    if (at('bezWalk', B.walk)) { G.g.visible = true; goTo(G, [V(1.9, -7.4), BEAT_SPOT.bezos[0]], GIANT_WALK); G.faceYaw = yawTo(BEAT_SPOT.bezos[0], V(0, -4.0)); }
    if (at('bezBuy', B.buy)) buyProp(G, stand);
    if (at('bez1', B.say1)) say('p3_news_bezos_1', 'This part is true: Jeff Bezos bought a newspaper.', { cap: true });
    if (at('bezLie', B.lie)) { stand.userData.lie(); sfx.play('wrong'); G.laugh = [B.lie + .4, B.lie + 3.6]; say('p3_news_bezos_2', 'In our story, his paper said the jar was fine.', { cap: true }); }
    stand.userData.step(dt);
  }
  // the tag: the picked billionaire alone, walking up the road with his sack
  function startTag() {
    setTint(false); endStory(); if (cardOpen) { cardOpen = false; ctx.closeCard?.(); }
    if (beatX.zero) beatX.zero.visible = false;
    const G = giants[chosen]; if (!G) return; tagG = G;
    G.gone = false; G.g.visible = true; G.laugh = []; G.g.position.set(1.0, 0, .2); G.g.rotation.y = G.yawT = G.faceYaw = Math.PI / 2; G.sT = G.s = 2.4;
    goTo(G, [V(60, .2)], GIANT_WALK); placeSack(G, 0);
    shots.push({ at: t, pos: [-2.6, 2.3, -3.6], look: [9, 1.5, .3], blend: CAM_EASE });   // the tag: looking up the road at his back (eased, no cut)
    for (const f of folk) if (f.g.position.z > -1.5 && f.g.position.z < 1.5 && f.g.position.x > 0) f.g.visible = false;   // nobody standing on the road in front of him
    const nm = shownName(chosen), place = PLACES[chosen] || 'his tower', fam = chosen === 'walton';   // "Rob Walton and family": they, them
    say(tagClip(chosen), `In our story, ${nm} took the money. ${fam ? 'Go get them!' : 'Go get him!'}`, { cap: true, short: fam ? 'Go get them!' : 'Go get him!' });
    ctx.note?.(`place-${chosen}`, `<p><b>${nm}</b>: in our story, ${fam ? 'they' : 'he'} took the money to ${place}.</p>`);   // (SIMPLE) the place leaves the voice
  }
  // a skip in a beat: run the events up to the playable part (or the tag) quietly, so the scene is where it would be
  function jumpToTag() {
    skipped = true; const now = performance.now();
    const stepTo = end => { quiet = true; try { while (t < end - 1e-4 && active) { const d = Math.min(1 / 30, end - 1e-4 - t); t += d; stepBeat(d); stepGiants(d); stepFolk(d, now); stepCoins(d); } } finally { quiet = false; } };
    if (B.play != null && !B.acted) { stepTo(B.play); if (phase === 'beat') startPlay(); else if (phase === 'bplay') beginStep(0); return; }
    if (cardOpen) { cardOpen = false; ctx.closeCard?.(); }
    stepTo(B.tag);
  }

  // ---------- per frame ----------
  function update(dt, now = performance.now()) {
    if (!active || finished) return; dt = clamp(dt || 0, 0, .1); clock += dt;
    for (let i = 0; i < pend.length; i++) if (clock >= pend[i].at) { const f = pend[i].fn; pend.splice(i--, 1); f(); }
    if (!active) return;
    if (P.playable) stepPlay(dt);
    if (kind === 'opening') stepOpening(dt, now); else { if (!cardOpen) t += dt; stepBeat(dt); }
    if (!active) return;   // the hook can finish mid-frame
    stepGiants(dt); stepFolk(dt, now); stepCoins(dt); stepProps(dt); stepSharers(dt); stepJarGlow(dt);
    if (legoSet && legoSet.userData.pop < 1) { legoSet.userData.pop = Math.min(1, legoSet.userData.pop + dt / .35); legoSet.scale.setScalar(Math.max(.001, easeOutBack(legoSet.userData.pop))); }
    if (tag && tag.visible) tag.position.set(player.position.x, player.position.y + .58, player.position.z);   // just above her head (still: no bob)
    if (kind !== 'opening' && t >= B.end) finish();
  }
  // a playable phase: main.js walks, turns and animates her (toward walkTarget after one A); here: arrival, touching, the reminder
  function stepPlay(dt) {
    phaseT += dt;
    if (kind === 'news' && !beatX.sawJar && near(COIN)) {   // Bezos step 1 done: the real jar is empty; step 2 is the stand
      beatX.sawJar = true; walking = null; sfx.play('oops'); say('p3_news_look', 'The real jar is empty!', { cap: true }); beginStep(LEN.p3_news_look + 1.6); return; }
    const n = !!near();
    if (n && (walking || !wasNear)) { wasNear = true; doStep(); return; }   // one A walked her there, or she walked up and touched it
    wasNear = n;
    const moved = Math.hypot(player.position.x - lastPos.x, player.position.z - lastPos.z) > .005; lastPos.copy(player.position);
    // (SIMPLE) one reminder per step: after 25 s with no move and no A, the beacon's nudge and the step's go line once more
    if (!walking && !moved) { idleT += dt; if (idleT >= IDLE_REMIND && !reminded) { reminded = true; ctx.guide?.nudge?.(); sayGo(); } } else idleT = 0;
  }
  function stepOpening(dt, now) {
    if (phase === 'jarcine') { cineT += dt; if (cineT >= JAR_RUN.end) { jarN = 4; phase = 'jar'; phaseT = 0; beginStep(0); } }
    else if (phase === 'hook') { t += dt; stepHook(dt); }
    else if (phase === 'dark') stepDark(dt);
    else if (phase === 'catchup') { catchT += dt; const due = Math.min(order.length, Math.floor(catchT / .12) + 1); while (collapsed < due) city.collapse(order[collapsed++]); if (catchT >= LEN.p3_catchup + PACE.catchPad) finish(true); }
  }
  // the hook: taxes, fair share, the four leaders walk in, tip the jar into their sacks and walk off; then control comes back
  function stepHook(dt) {
    if (at('taxes', H.taxes)) say('o3_taxes', 'This jar has a grown-up name: taxes.', { cap: true });
    if (at('share', H.share)) { startShare(); for (const f of folk) if (f.state !== 'flee' && Math.hypot(f.g.position.x - JAR_POS.x, f.g.position.z - (JAR_POS.z + 2)) < 2.4) { f.state = 'watch'; f.spot.copy(WATCH[f.i % WATCH.length]); } }   // (SIMPLE) Molly stays in the shot
    if (at('share2', H.share2)) say('o3_share_2', 'One stack, one coin. Two stacks, two coins.', { cap: true });
    if (at('shareA', H.share2 + .5)) shareDrop(0, 0);
    if (at('shareB1', H.share2 + 2.1)) shareDrop(1, 0);
    if (at('shareB2', H.share2 + 2.6)) shareDrop(1, 1);
    if (at('giants', H.giants)) { sfx.music?.start?.('hook');   // a quiet minor track if sfx has one; otherwise start() just fades the market loop out
      say('p3_giants_story', 'Then, in our story, the billionaires came down the road.', { cap: true }); /* (verify) the hook is fiction about real people: the label is spoken */ for (const s of sharers) { s.g.visible = false; for (const st of s.stacks) st.visible = false; }
      for (const id of IDS) { const G = giants[id]; G.g.visible = true; if (id !== 'ellison') walkInJar(G); } player.visible = false; if (tag) tag.visible = false; }
    if (at('ellisonIn', H.giants + 1.4)) walkInJar(giants.ellison);
    if (at('tip', H.tip)) { const M = giants.musk; tip = { at: H.tip, len: PACE.tipLen, M }; for (const id of IDS) giants[id].laugh = [H.tip + 1.0, H.tip + PACE.tipLen]; }
    if (at('glint', H.tip + 1.2)) sfx.play('glint');   // (SIMPLE) one glint for the whole stream of coins
    if (between(H.tip + 1.2, H.tip + 4.6)) { const n = Math.floor((t - H.tip - 1.2) / .36); while ((once.coinOut || 0) <= n && (once.coinOut || 0) < 9) { const k = once.coinOut || 0; once.coinOut = k + 1; const G = giants[['trump', 'bezos', 'ellison'][k % 3]] || giants.trump; launchCoin(_p.copy(JAR_POS).setY(1.45), sackTop(G, _q), true, G.id); } }
    if (at('leave', H.leave)) say('o_leave', 'They took all the money up the road.', { cap: true });
    if (at('leaveGo', H.leave + PACE.go)) walkOff();
    if (at('flee', H.leave + PACE.flee)) flee();
    if (at('look', H.look)) startLook();
  }
  function walkInJar(G) { const C = G.C; G.g.visible = true; goTo(G, [V(4.5, C.start.z), ...C.jar], GIANT_WALK); G.faceYaw = yawTo(C.jar[C.jar.length - 1], JAR_POS); }
  // the dark (SIMPLE): one shot; the jar wobbles and nothing comes out, the four lights go out in one slow sweep with one soft
  // sound, the street falls, then close behind her looking up the road: the call. The town begins in silence.
  function stepDark(dt) {
    darkT += dt; const K = kinds();
    if (jar) jar.rotation.z = darkT < 1.2 ? Math.sin(darkT * 11) * .07 * (1 - darkT / 1.2) : 0;
    if (darkT >= DARK.empty && !once.empty) { once.empty = true; say('o3_empty', 'The jar is empty.', { cap: true }); }
    if (darkT >= DARK.out0 && !once.sweep) { once.sweep = true; sfx.play('wrong', { rate: .7, volume: .45 }); }
    while ((once.darkOut || 0) < K.length && darkT >= DARK.out0 + (once.darkOut || 0) * DARK.gap) { const k = K[once.darkOut]; once.darkOut = (once.darkOut || 0) + 1; setShared(k, false); }
    if (darkT >= DARK.fall) { const due = Math.min(order.length, Math.floor((darkT - DARK.fall) / PACE.lotGap) + 1); while (collapsed < due) city.collapse(order[collapsed++]); if (!once.fallSay) { once.fallSay = true; say(pick('o5_fall', 'o_fall'), 'The street fell down.', { cap: true }); } }
    if (darkT >= DARK.call && !once.call) { once.call = true; sfx.music?.start?.('market'); player.visible = true; player.position.copy(CALL_AT); player.rotation.set(0, yawTo(CALL_AT, CALL_ROAD), 0); const who = ctx.playerId?.() === 'walnut' ? 'walnut' : 'molly';
      say(pick(`o5_call_${who}`, null), `${name()}, go get it back!`, { cap: true }); }   // (SIMPLE) the old o_call clip says "Follow the arrows": not played
    if (darkT >= DARK.end) finish(false);
  }
  function stepBeat(dt) {
    if (B.play != null && !B.acted && phase === 'beat' && at('play', B.play)) startPlay();
    if (kind === 'prices' && B.acted) {
      const X = beatX;
      if (at('outlines', B.actT + 2.1)) { for (const l of X.outlines) l.visible = true; }   // (SIMPLE) no pop sound
      const ok = clamp((t - B.actT - 2.1) / .6, 0, 1); for (const l of X.outlines) if (l.visible) { const k = Math.max(.001, smooth(ok)); l.scale.set(l.userData.w * k, l.userData.h * k, 1); }
      if (at('pricesSay', B.actT + 2.4)) say('p3_prices_trump', 'In our story, Trump made things cost more. Your twenty dollars buys less now.', { cap: true, short: 'In our story, Trump made things cost more.' });
      if (at('boxFly', B.actT + 3.4) && legoSet) { legoSet.updateMatrixWorld(true); const from = legoSet.getWorldPosition(new THREE.Vector3()); player.remove(legoSet); disposeOwnGeo(legoSet); legoSet = null;
        const b = makeCrate(.46); b.position.copy(from); b.scale.setScalar(.26); root.add(b); X.fly = { g: b, from, to: X.outlines[0].position.clone().setY(.86), t: 0 }; }   // into the first outline; two stay empty
      if (X.fly && X.fly.t < 1) { X.fly.t = Math.min(1, X.fly.t + dt / 1.1); const k = smooth(X.fly.t); X.fly.g.position.lerpVectors(X.fly.from, X.fly.to, k); X.fly.g.position.y += Math.sin(k * Math.PI) * .7; X.fly.g.scale.setScalar(lerp(.26, 1, k)); if (X.fly.t >= 1) sfx.play('deliver', { step: 2, volume: .6 }); }   // no burst
    }
    if (kind === 'market') stepMarket(dt);
    if (kind === 'news') stepNews(dt);
    if (kind === 'jar') stepJarBeat(dt);
    if (kind === 'story') stepStory(dt);
    if (chosen && at('tag', B.tag)) startTag();
  }
  // ---------- the story beat (SIMPLE): he walks into the square alone (no name sign), one picture prop with no words, one line ----------
  let story = null;
  function storyShots() { return [
    { at: 0, pos: [-6.8, 4.2, -2.4], look: [4.5, 1.0, -.6], blend: .01 },                         // the square from the west, the road behind it: he walks in toward us
    { at: BEATS.story.say1 - .8, pos: [-4.4, 2.7, -2.4], look: [1.4, 1.5, -1.0], blend: 1.8 },    // closer: him and his one prop
  ]; }
  // a sprite that pops up at S.at (and, with S.fly, flies into his sack)
  function popSprite(c, pos, w) {
    const sp = new THREE.Sprite(D(new THREE.SpriteMaterial({ map: D(srgb(c)), transparent: true })));
    sp.userData.w = w; sp.userData.h = w * c.height / c.width; sp.position.copy(pos); sp.scale.set(.001, .001, 1); sp.visible = false; root.add(sp);
    const S = { s: sp, at: Infinity, home: pos.clone(), fly: null }; story.props.push(S); return S;
  }
  function setupStory(id) {
    story = { id, props: [], qs: [], done: false }; const G = giants[id];
    G.g.position.copy(GIANTS[id].start); G.g.rotation.y = G.yawT = G.faceYaw = -Math.PI / 2; G.path = [];   // waits up the road until B.walk
    const A = STORY_AT, b = boss(id);
    if (b?.story?.lesson) ctx.note?.(`story-${id}`, `<p><b>${shownName(id)}.</b> This part is true: ${b.story.lesson}${b.story.source?.url ? ` <a href="${b.story.source.url}" target="_blank" rel="noopener">${String(b.story.source.title || 'Source').split(':')[0]}</a>` : ''}</p>`);
    if (id === 'bloomberg') story.signs = [[-1.4, -2.9], [1.0, -3.8], [-1.2, 1.6]].map(([x, z]) => popSprite(voteCanvas(), V(x, z, 1.7), 1.0));   // three vote signs, a coin from his sack to each
    if (id === 'walton') story.store = popSprite(storeCanvas(), V(A.x - .2, A.z + .2, 3.5), 2.2);   // the store, over him; his sack grows
    if (id === 'zuckerberg') story.apps = [['seed', '#3a7bd5', [-.3, -3.3]], ['paw', '#d7262c', [-.3, 1.5]]].map(([k, bg, [x, z]]) => popSprite(appTile(k, bg), V(x, z, 1.5), 1.0));   // two made-up apps, then each flies into his sack
    if (id === 'page') {   // the phone; then three questions fly to him
      story.phone = storybook() ? popSprite(storyPhoneCanvas(), V(-.4, -3.6, 1.6), 1.2) : popSprite(phoneCanvas(), V(-.4, -3.6, 1.6), .8);
      story.qs = folk.filter(f => f.g.visible).slice(0, 3).map(f => popSprite(storyQCanvas(), V(f.g.position.x, f.g.position.z, 1.55), .85)); }
  }
  function flyToSack(S, at0, dur = 1.0) { S.fly = { at: at0, dur, done: false }; if (S.at > at0) S.at = at0 - .01; }
  function stepStory(dt) {
    const S = story; if (!S || S.done) return; const G = giants[S.id], st = STORY[S.id], e1 = B.say1 + st.e1;
    if (at('storyWalk', B.walk)) { G.g.visible = true; goTo(G, [STORY_AT], GIANT_WALK); G.faceYaw = -Math.PI / 2; }
    if (at('story1', B.say1)) say(pick(st.clip, null), st.line, { cap: true });
    if (S.id === 'bloomberg') {
      S.signs.forEach((Q, i) => { const tt = e1 + i * .8; if (at('sign' + i, tt)) { Q.at = tt + .5; launchCoin(sackTop(G, _p), _q.copy(Q.home), true, null); G.sT = Math.max(.7, G.sT - .1); } });
      if (at('bLaugh', e1)) G.laugh = [e1, e1 + 4]; }
    if (S.id === 'walton' && at('store', e1)) { S.store.at = e1; G.sT = 2.6; G.laugh = [e1 + .4, e1 + 3.4]; }
    if (S.id === 'zuckerberg') S.apps.forEach((a, i) => { if (at('app' + i, e1 + i * .9)) a.at = e1 + i * .9; if (at('buy' + i, e1 + 2.4 + i * 1.0)) { flyToSack(a, e1 + 2.4 + i * 1.0, 1.1); G.laugh = [e1 + 2.6, e1 + 4.6]; } });
    if (S.id === 'page') {
      if (at('phone', e1)) S.phone.at = e1;
      S.qs.forEach((Q, i) => { if (at('q' + i, e1 + 1.2 + i * .3)) Q.at = e1 + 1.2 + i * .3; if (at('qf' + i, e1 + 2.6 + i * .5)) flyToSack(Q, e1 + 2.6 + i * .5, 1.0); });
      if (at('pLaugh', e1 + 3.4)) G.laugh = [e1 + 3.4, e1 + 5.4]; }
    // every prop: pop in, hold still, or fly into his sack (one soft sound when it lands, no burst)
    for (const Q of S.props) { if (t < Q.at) continue; const s = Q.s; if (Q.fly?.done) continue; s.visible = true;
      const k = Math.max(.001, smooth((t - Q.at) / .6)); let sc = 1;
      if (Q.fly && t >= Q.fly.at) { const u = clamp((t - Q.fly.at) / Q.fly.dur, 0, 1); sackTop(G, _q); s.position.lerpVectors(Q.home, _q, smooth(u)); s.position.y += Math.sin(u * Math.PI) * 1.0; sc = Math.max(.001, 1 - u * .8);
        if (u >= 1) { Q.fly.done = true; s.visible = false; G.sT = Math.min(3, G.sT + .25); sfx?.play?.('grab', { rate: 1.1, volume: .45 }); } }
      else s.position.copy(Q.home);
      s.scale.set(s.userData.w * k * sc, s.userData.h * k * sc, 1); }
  }
  function endStory() { if (!story) return; story.done = true; for (const Q of story.props) Q.s.visible = false; }
  function walkOff() { for (const id of IDS) { const G = giants[id], C = G.C; goTo(G, [V(6, C.out), V(60, C.out)], GIANT_WALK); } }
  function flee() { for (const f of folk) { f.state = 'flee'; f.spot.set((r() - .5) * 4, 0, 9.5 + r() * 4); f.speed = 1.8 + r() * .6; } }

  // ---------- the townsfolk: wander, line up at the jar, watch from the edges, flee ----------
  function stepFolk(dt, now) {
    const watchT = kind === 'opening' ? H.giants + .6 : -1;
    let fx = 0, fz = 0, fn = 0; for (const id in giants) { const g = giants[id].g; if (!giants[id].gone && g.visible && g.position.x < 14) { fx += g.position.x; fz += g.position.z; fn++; } } if (fn) { fx /= fn; fz /= fn; }
    for (const f of folk) { const g = f.g; let speed = 0;
      if (kind === 'opening' && phase === 'hook' && t >= watchT && f.state !== 'flee' && f.state !== 'watch' && f.state !== 'watching') { f.state = 'watch'; f.spot.copy(WATCH[f.i % WATCH.length]); f.speed = 1.6; }
      let tg = null;
      if (f.state === 'line') { tg = LINE[Math.max(0, f.k - jarN)]; }
      else if (f.state === 'wander' || f.state === 'watch' || f.state === 'flee') tg = f.spot;
      if (tg) { const dx = tg.x - g.position.x, dz = tg.z - g.position.z, d = Math.hypot(dx, dz);
        if (d > .1) { const st = Math.min(d, f.speed * dt); g.position.x += dx / d * st; g.position.z += dz / d * st; f.yawT = Math.atan2(dx, dz); speed = f.speed; }
        else if (f.state === 'flee') g.visible = false;
        else if (f.state === 'wander') { f.state = 'idle'; f.t = 1 + r() * 3; }
        else if (f.state === 'watch') f.state = 'watching';
        else if (f.state === 'line') f.yawT = yawTo(g.position, JAR_POS); }
      else if (f.state === 'give') { f.t -= dt; if (f.t <= 0) { f.state = 'idle'; f.t = .8; } }
      else if (f.state === 'idle') { f.t -= dt; if (f.t <= 0) { f.speed = 1.3 + r() * .6; pickSpot(f); f.state = 'wander'; } }
      if (f.state === 'watching' && fn) f.yawT = Math.atan2(fx - g.position.x, fz - g.position.z);   // (SIMPLE) they watch and back away; no random hops
      if (f.state !== 'line' && f.state !== 'give') pushOut(g.position, .3);
      if (f.hop >= 0) { f.hop -= dt; const u = 1 - clamp(f.hop / .3, 0, 1); g.position.y = Math.sin(u * Math.PI) * .12; if (f.hop < 0) g.position.y = 0; }
      let d = f.yawT - f.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); f.yaw += d * Math.min(1, dt * 7); g.rotation.y = f.yaw;
      animateGerbil(g, { speed: speed * 2.2, airborne: f.hop > .04, now, dt }); }
    // and nobody walks through anybody
    for (let i = 0; i < folk.length; i++) { const a = folk[i]; if (!a.g.visible || a.state === 'line') continue; for (let j = i + 1; j < folk.length; j++) { const b = folk[j]; if (!b.g.visible || b.state === 'line') continue; const dx = b.g.position.x - a.g.position.x, dz = b.g.position.z - a.g.position.z, d = Math.hypot(dx, dz); if (d < .5 && d > 1e-4) { const o = (.5 - d) / 2; a.g.position.x -= dx / d * o; a.g.position.z -= dz / d * o; b.g.position.x += dx / d * o; b.g.position.z += dz / d * o; } } }
  }

  // ---------- coins: into the jar (everybody), out of the jar (the billionaires) ----------
  function launchCoin(from, to, out, who, fill = 0) { const c = coinS.find(c => !c.live); if (!c) return; c.live = true; c.t = 0; c.out = out; c.who = who; c.fill = fill; c.from.copy(from); c.to.copy(to); }
  function stepCoins(dt) {
    let any = false; for (let i = 0; i < coinS.length; i++) { const c = coinS[i]; if (!c.live) continue; any = true; c.t += dt * (c.out ? .8 : 1.1); const u = clamp(c.t, 0, 1);
      _p.lerpVectors(c.from, c.to, u); _p.y += Math.sin(u * Math.PI) * (c.out ? 1.4 : .8); _qt.setFromAxisAngle(_s.set(1, 0, 0), u * 9); _s.setScalar(1.6); _m.compose(_p, _qt, _s); coins.setMatrixAt(i, _m);
      if (u >= 1) { c.live = false; _m.makeScale(0, 0, 0); coins.setMatrixAt(i, _m);
        if (c.out) { const G = giants[c.who]; if (G) G.sT = Math.min(3, G.sT + .09); }   // (SIMPLE) the stream is one glint (stepHook): no sound or burst per coin
        else { sfx?.play?.('deliver', { step: i % 5, volume: .35 }); if (jar && c.fill) jar.userData.setFill(Math.min(.95, (jar.userData.fill?.() ?? 0) + c.fill)); } } }   // a soft clink, no burst
    if (any) coins.instanceMatrix.needsUpdate = true;
  }

  // ---------- the billionaires ----------
  function goTo(G, pts, speed) { G.path = pts.map(p => p.clone()); G.speed = speed; G.B?.setSpeed(speed); }
  function sackTop(G, out) { return out.copy(G.sack.position).setY(G.sack.position.y + .44 * G.s); }
  function placeSack(G, dt) {
    G.s += (G.sT - G.s) * Math.min(1, dt * 5 || 1); const g = G.g, yaw = g.rotation.y, s = G.s; const lx = .58 + .23 * s, lz = -.18;
    G.sack.scale.setScalar(s); G.sack.position.set(g.position.x + lx * Math.cos(yaw) + lz * Math.sin(yaw), G.path.length ? Math.abs(Math.sin(t * 7)) * .08 : 0, g.position.z - lx * Math.sin(yaw) + lz * Math.cos(yaw));
    G.sack.rotation.y = yaw; G.sack.visible = g.visible;
  }
  function stepGiants(dt) {
    for (const id in giants) { const G = giants[id], g = G.g, Bc = G.B; if (G.gone || !g.visible) { G.sack.visible = false; continue; } let anim = 'idle';
      if (G.path.length) { const tg = G.path[0]; const dx = tg.x - g.position.x, dz = tg.z - g.position.z, d = Math.hypot(dx, dz);
        if (d < .08) { G.path.shift(); if (!G.path.length && g.position.x >= 59) { G.gone = true; g.visible = false; G.sack.visible = false; continue; } }
        else { const st = Math.min(d, G.speed * dt); g.position.x += dx / d * st; g.position.z += dz / d * st; G.yawT = Math.atan2(dx, dz); }
        anim = 'walk'; }
      else { G.yawT = G.faceYaw; if (G.laugh.length && between(G.laugh[0], G.laugh[1])) anim = 'laugh';
        if (tip && G === tip.M && between(tip.at, tip.at + tip.len)) anim = 'laugh';
        if (kind === 'news' && between(B.buy + .8, B.buy + 3.4)) anim = 'cheer'; }
      if (G.path.length && g.position.x < 14) pushOut(g.position, .5, G);
      if (Bc && Bc.current() !== anim) Bc.play(anim);
      let d = G.yawT - g.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d)); g.rotation.y += d * Math.min(1, dt * 6);
      placeSack(G, dt); Bc?.update(dt); }
  }

  // ---------- the props: the price flip, the jar tip, the purchase ----------
  let drops = [];
  function stepProps(dt) {
    for (const k in signs) { const S = signs[k], A = S.A, Bs = S.B; if (!Bs) continue;
      if (t >= S.flipAt && A.visible) { const u = (t - S.flipAt) / 1.0; if (u < 1) A.scale.set(A.userData.w * Math.max(.001, 1 - u), A.userData.h * (1 + u * .3), 1);
        else { A.visible = false; Bs.visible = true; sfx?.play?.('wrong'); } }   // (SIMPLE) the price flip: no burst
      if (Bs.visible) { const k2 = easeOutBack(clamp((t - S.flipAt - 1.0) / .8, 0, 1)); Bs.scale.set(Bs.userData.w * Math.max(.001, k2), Bs.userData.h * Math.max(.001, k2), 1); Bs.position.y = A.position.y; } }
    // the hook: Musk lifts the jar, carries it to his sack, tips the rest in and sets it back empty
    if (tip && jar && kind === 'opening') { const M = tip.M; const u = (t - tip.at) / tip.len;
      if (u >= 0 && u < 1) {
        if (at('jarAim', tip.at)) { _s.copy(M.sack.position).sub(M.g.position).setY(0).normalize(); jarTarget.copy(M.sack.position).addScaledVector(_s, 1.25).setY(.45 * M.s + .35); jarAxis.set(0, 1, 0).cross(_q.copy(_s).negate()).normalize(); }
        const lift = smooth(u / .3), tp = smooth((u - .3) / .2), back = smooth((u - .72) / .28), k = lift * (1 - back);
        jar.position.lerpVectors(JAR_POS, jarTarget, k); jar.position.y += Math.sin(k * Math.PI) * .6; jar.quaternion.setFromAxisAngle(jarAxis, tp * (1 - back) * 1.6);
        if (u > .4 && u < .68) { jar.userData.setFill(Math.max(0, (jar.userData.fill?.() ?? 0) - dt * .3)); M.sT = Math.max(M.sT, 2.6); }   // (SIMPLE) no bursts; the stream's one glint is in stepHook
        if (back >= 1 && at('jarBack', 0)) sfx?.play?.('oops'); }
      else if (u >= 1 && at('jarHome', 0)) { jar.position.copy(JAR_POS); jar.rotation.set(0, 0, 0); jar.userData.setFill(0); } }
    for (const b of drops) { if (b.t >= 1) continue; b.t = Math.min(1, b.t + dt / 1.1); b.g.position.lerpVectors(b.from, b.to, b.t); b.g.position.y += Math.sin(b.t * Math.PI) * 1.1; b.g.rotation.y += dt * 3;
      if (b.t >= 1) { b.g.visible = false; b.on.userData.sold(); sfx?.play?.('deliver', { step: 4 }); } }   // (SIMPLE) no burst
    if (stand && kind !== 'news') stand.userData.step(dt);
  }
  function buyProp(G, on) { const b = makeBag(.75); root.add(b); const from = sackTop(G, new THREE.Vector3()); on.updateMatrixWorld(true); const to = on.localToWorld(on.userData.top.clone()); drops.push({ g: b, t: 0, from, to, on }); G.sT = Math.max(.9, G.sT - .2); sfx?.play?.('grab'); }

  // ---------- the camera ----------
  const SHOTS = {
    hook: [
      { at: 0, pos: [-1.9, 2.0, -2.0], look: [0, 1.1, -5.3], blend: .01 },             // the jar, close: her coin lands, "taxes"
      { at: H.share, pos: [0, 2.0, -.9], look: [0, .6, -4.4], blend: 1.2 },           // the two gerbils and their stacks, the jar behind them, close
      { at: H.giants, pos: [-6.0, 3.8, -2.6], look: [8, 1.2, .3], blend: 1.8 },          // down the road (SIMPLE: lower): they walk toward us
      { at: H.giants + 4.6, pos: [-1.4, 4.4, 1.6], look: [0, 1.0, -5.6], blend: 2.2 },  // the jar from the north (lower): each to his spot round it
      { at: H.tip - .4, pos: [-4.4, 4.7, -1.0], look: [.8, 1.3, -6.0], blend: 1.4 },    // Musk tips it into his sack (raised: the storybook billionaires are bulkier, so it looks over Walton's head)
      { at: H.leave, pos: [-9.0, 3.6, -1.2], look: [8, 1.4, -.4], blend: 2.0 },           // they walk off up the road (SIMPLE: no high wide shot)
    ],
    prices: [{ at: 0, pos: [-2.0, 3.6, -2.6], look: [-6.4, 1.6, 2.4], blend: .01 }],
    market: [{ at: 0, pos: [2.6, 3.4, .4], look: [-2.6, .8, -3.0], blend: .01 }],
    news: [
      { at: 0, pos: [1.4, 3.4, -.8], look: [-3.0, 1.2, -5.4], blend: .01 },
      { at: BEATS.news.lie - .6, pos: [-.1, 2.8, -4.4], look: [-3.8, 1.9, -6.0], blend: 1.4 },   // the paper says the jar is fine
    ],
    jar: [
      { at: 0, pos: [-2.4, 2.0, -2.0], look: [-.4, .7, -5.0], blend: .01 },          // the teacher walks to the jar and drops her coin, close
      { at: BEATS.jar.clink + 1.0, pos: [-1.7, 2.7, -.6], look: [.05, 1.05, -5.6], blend: 1.6 },   // then he comes to the jar
      { at: BEATS.jar.hand - .8, pos: [-2.3, 2.75, .6], look: [.25, 1.95, -5.8], blend: 1.6 },   // (revision) pulled back, aimed higher: his laughing face sits below the caption   // his empty hand over the jar, the teacher beside it
    ],
  };
  const FALL = { pos: [-16, 9, -6], look: [0, 1, 14] }, CALL = { pos: [-10, 1.7, 2.6], look: [-3, .6, .6] };
  // the call: close on her, three-quarter from behind, looking past her up the road she is about to take (the storybook look;
  // the paper look keeps the wide CALL shot)
  const CALL_ROAD = V(10, .2), CALL_AT = V(1.2, -1.2);   // (SIMPLE) she stands in the open square for the call (unseen: the fall shot is wide), clear of the houses' stairs
  function callShot() {
    if (!storybook()) { camPos.fromArray(CALL.pos); camLook.fromArray(CALL.look); return; }
    const P0 = player.position; _s.copy(CALL_ROAD).sub(P0).setY(0); if (_s.lengthSq() < 1) _s.set(1, 0, 0); _s.normalize();
    camPos.copy(P0).addScaledVector(_s, -2.3).add(_q.set(-_s.z, 0, _s.x).multiplyScalar(1.25)); camPos.y = P0.y + 1.15;
    camLook.copy(P0).addScaledVector(_s, 2.4); camLook.y = P0.y + .75;
  }
  function shotAt(list, i, pos, look) { const s = list[Math.max(0, i)]; pos.fromArray(s.pos); look.fromArray(s.look); }
  function listShot(list, time) { let i = list.length - 1; while (i > 0 && list[i].at > time) i--; const s = list[i]; const u = smooth((time - s.at) / Math.max(s.blend, i ? 1.2 : .01));
    shotAt(list, i - 1, camA, camB); camPos.copy(camA); camLook.copy(camB); shotAt(list, i, camA, camB); camPos.lerp(camA, u); camLook.lerp(camB, u); }
  // the framing helper (SIMPLE section 4): her and the step's place in one frame, looking at their midpoint at y .5; the camera
  // behind her on the line from the place through her (that direction is fixed when the step starts, so Up keeps its meaning),
  // max(6, 1.4 x their separation) back and .55 of that up
  // A stall or the fountain between her and the camera turns the line a little (the nearest clear turn), so she is never behind a roof.
  function setFrame() {
    const S = stepInfo(); if (!S) return; const P0 = player.position; frameDir.copy(P0).sub(S.at).setY(0); if (frameDir.lengthSq() < .04) frameDir.set(-PLAY_DX, 0, -PLAY_DZ); frameDir.normalize();
    const D = frameBack(Math.hypot(P0.x - S.at.x, P0.z - S.at.z)), bx = frameDir.x, bz = frameDir.z;
    for (const da of [0, .3, -.3, .6, -.6, .9, -.9, 1.2, -1.2]) { const c = Math.cos(da), sn = Math.sin(da), dx = bx * c - bz * sn, dz = bx * sn + bz * c; if (!frameBlocked(P0, dx, dz, D)) { frameDir.set(dx, 0, dz); break; } }
    playYaw = Math.atan2(-frameDir.x, -frameDir.z);
  }
  function frameBlocked(P0, dx, dz, D) { for (const [x, z, R] of OBST) { if (R < 1) continue; const u = clamp((x - P0.x) * dx + (z - P0.z) * dz, .6, D); if (Math.hypot(P0.x + dx * u - x, P0.z + dz * u - z) < R + 1.2) return true; } return false; }   // (+1.2: a stall's roof overhangs its footprint)
  // (simple pass, playtest 11/24) the camera stands behind HER, not behind the midpoint: at 1.4 x a 15 m separation the old
  // shot was 21 m back and 12 m up, Molly a 15 px speck under a stall roof. Now it is close to the town's follow camera
  // (3.8 back, 2.3 up): 4 to 5.5 m behind her on the place-to-her line and .6 of that up, looking from her toward the place
  // (at most 4 m along), so she is big in the lower middle and the place (and its beacon) sits up the frame beyond her.
  function frameBack(sep) { return clamp(3.8 + .1 * sep, 4, 5.5); }
  function frameShot() {
    const S = stepInfo(), tg = S ? S.at : player.position, P0 = player.position, sep = Math.hypot(P0.x - tg.x, P0.z - tg.z), D = frameBack(sep), k = sep > .01 ? Math.min(sep / 2, 4) / sep : 0;
    camLook.set(P0.x + (tg.x - P0.x) * k, tg === BUY ? 1.1 : .5, P0.z + (tg.z - P0.z) * k); camPos.set(P0.x + frameDir.x * D, .6 * D, P0.z + frameDir.z * D);   // (at the stall the look rises: its price sign stays in frame)
  }
  // every change of shot eases (smoothstep, CAM_EASE s) from where the camera was: no hard cuts in the story
  function easeShot(key) {
    const cam = ctx.camera;
    if (ease.key !== key) { const first = ease.key === null; ease.key = key; ease.t0 = clock;
      if (first || !cam) { ease.fromP.copy(camPos); ease.fromL.copy(camLook); }
      else { ease.fromP.copy(cam.position); cam.getWorldDirection(_s); ease.fromL.copy(cam.position).addScaledVector(_s, Math.max(2, camPos.distanceTo(camLook))); } }
    const u = smooth((clock - ease.t0) / CAM_EASE); if (u >= 1) return;
    camPos.lerpVectors(ease.fromP, camPos, u); camLook.lerpVectors(ease.fromL, camLook, u);
  }
  function cameraTarget() {
    if (!root) return null; let key = kind;
    if (P.playable) { frameShot(); key = 'play'; }
    else if (kind === 'opening') {
      if (phase === 'jarcine' || (phase === 'dark' && darkT < DARK.fall - .3)) { camPos.fromArray(SHARED_SHOT.pos); camLook.fromArray(SHARED_SHOT.look); key = 'shared'; }   // one shot: the jar and the four shared things
      else if (phase === 'hook') { listShot(SHOTS.hook, t); key = 'hook'; }
      else if (phase === 'dark' && darkT >= DARK.call) { callShot(); key = 'call'; }
      else { camPos.fromArray(FALL.pos); camLook.fromArray(FALL.look); key = 'fall'; }
    } else {
      listShot(shots || SHOTS[kind], t); key = 'beat';
      if (tagG && t >= B.tag) camLook.lerp(_q.set(tagG.g.position.x * .5 + 4.5, 1.5, .2), smooth((t - B.tag) / CAM_EASE));   // the tag: his back, walking up the road
    }
    easeShot(key);
    if (ctx.camera && !snapped) { snapped = true; ctx.camera.position.copy(camPos); ctx.camera.lookAt(camLook); }   // the scene's first frame only
    return { pos: camPos, look: camLook };
  }

  // every playable step: the framing helper (main.js uses it instead of its follow camera, with P.playYaw as the movement basis)
  function playCamera() {
    if (!P.playable) return null;
    ease.key = 'play'; frameShot(); return { pos: camPos, look: camLook };   // (the next cinematic shot eases from here)
  }
  function takeCut() { const c = cutPlay; cutPlay = false; return c; }

  // ---------- the end ----------
  function skip() {
    if (!active || finished) return;
    if (P.playable) { act(); return; }
    if (kind === 'opening') { if (phase === 'jarcine') return; if (phase === 'hook' || (phase === 'dark' && darkT < DARK.call)) catchUp(); else finish(true); return; }
    if (phase === 'beat' || phase === 'bcine') { if (chosen && t < B.tag) { jumpToTag(); return; } }
    finish(true);
  }
  function finish(sk = skipped) {
    if (finished) return; finished = true; quiet = false; caption('', '', 0); guide(null); if (cardOpen) { cardOpen = false; ctx.closeCard?.(); }
    if (kind === 'opening') { city.setProgress(0); for (const k of kinds()) setShared(k, false, { instant: true }); if (jar) { jar.position.copy(JAR_POS); jar.rotation.set(0, 0, 0); jar.userData.setFill(0); } player.position.copy(SPAWN); player.rotation.set(0, Math.PI / 2, 0); sfx.music?.start?.('market'); }
    const cb = onDone; onDone = null; dispose(); cb?.({ skipped: !!sk });
  }
  function dispose() {
    setTint(false);
    if (!root) return; scene.remove(root); active = false; hub.prologueActive = false; ctx.city?.hideSigns?.(false); ctx.guide?.point?.(null);
    player.visible = true; player.rotation.x = 0; if (legoSet) { player.remove(legoSet); disposeOwnGeo(legoSet); legoSet = null; }
    if (jar) { jar.position.copy(JAR_POS); jar.rotation.set(0, 0, 0); if (kind !== 'opening') jar.userData.setFill(jarFill0); }
    for (const f of folk) f.g.traverse(o => { if (o.isMesh) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m?.dispose?.()); });   // the hamster geometry is shared: keep it
    for (const s of sharers) s.g.traverse(o => { if (o.isMesh) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m?.dispose?.()); });
    const geoOnly = g => disposeOwnGeo(g);   // bag and crate textures are memoised in props.js
    for (const b of drops) geoOnly(b.g); if (beatX.crate) geoOnly(beatX.crate); if (beatX.fly) geoOnly(beatX.fly.g);
    for (const id in giants) { geoOnly(giants[id].sack); giants[id].g.userData.boss?.mixer?.stopAllAction?.(); }
    if (beatX.teacher) beatX.teacher.g.traverse(o => { if (o.isMesh) o.material?.dispose?.(); });
    for (const d of disposables) { if (d.isObject3D) d.traverse(o => { if (o.isMesh) { o.geometry?.dispose(); (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => { m?.map?.dispose?.(); m?.dispose?.(); }); } }); else d.dispose?.(); }
    disposables.length = 0; story = null; jarGlow = null; folk = []; giants = {}; coinS = []; drops = []; sharers = []; signs = {}; tagTex = {}; coins = stand = tag = null; root = null; phase = ''; kind = null; pend = []; tagG = null; shots = null; tip = null; beatX = {}; cardOpen = false;
  }
  return P;
}
