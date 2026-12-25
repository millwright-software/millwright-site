// celebration.js — the ending, played once, after every billionaire is beaten. SIMPLE (docs/SIMPLE.md, 11/24, wins over the notes
// below): about 35 s. The pay-in (all eight, about 1.3 s apart; no burst for the jar), the shared things relight silently with a
// chime each, the overflow (the fountain's one burst, no win sting), "That is what taxes are for.", the lookout, the sentence's
// first half only, six gentle fireworks (no flash), then a picture card with one button. Cut: the cars, the new floors and their
// stairs, the Lego crates, the whole-valley shot and the bag rows; the lights' names; the end card's words (to ctx.note).
// It opens on the jar with every shared thing
// dark (hub.setShared(kind, false, { instant })): "In our story, this time everybody put in their share.", the billionaires walk
// in one at a time and put their own share in, and the shared things light again in hub.sharedKinds order (school, lamps,
// fountain, bell), each named as it lights ("The school!"); then "That is what taxes are for."; the jar overflows and the
// fountain leaps; the camera comes down to gerbil height while every townsperson walks to the square. The street's party plays
// silent (cars, new floors, Lego crates: the old "Free cars for everyone!" lines were cut, verify round 3). Then the lookout: ctx.longRoad() restores every
// billionaire's row and the camera eases to its lookoutShot over the valley, where the one sentence is said ("When everybody
// puts a little in the jar, there's enough for everybody. ..."), fireworks over the valley, and the last card (number-free).
// Without a Long Road it falls back to the whole-valley shot. The card defaults to 'Back to the market'; 'Play again' asks
// "Start over?" first, and only its yes wipes the progress. cel.clips lists every clip id it plays. Round 3 cut every count
// (the bags-left number, its labels and its line, the end card's Lego-set total).
// No rule-setting, no quiz: a scripted scene driven by update(dt) on a timeline (no timers), working in the hub
// city's local frame (origin = the street entrance, +z up the street, the square at (0, 0, 12.8)). Everything it adds is
// preallocated at start() (the sparks are one Points pool) and removed by dispose().
//   ctx: { scene, player, camera, city, gerbilFrom, spawnBurst, sfx, play, caption, card, closeCard, toast, state, data, makeBoss,
//          NAMES, hub, longRoad: () => unroll.longRoad, hillTop }
import * as THREE from 'three';
import { animateGerbil, makeBag } from './props.js';
import { makeJar, storybook, sbInk } from './prologue.js';
import { MOOD, setMood, mixMood, toonMat, toonRamp, lite } from './look/look.js';
import { makeBoss } from './bosses.js';
import { makeBoss2 } from './bosses2.js';

// ---------- the city's frame (mirrors city.js; the celebration only reads the city, never edits it) ----------
const SQUARE = new THREE.Vector3(0, 0, 12.8), FOUNTAIN_R = 1.0, JUNCTION = new THREE.Vector3(0, 0, 10.0), JAR_L = new THREE.Vector3(0, 0, 10.85);   // the jar for the pay-in: between the basin (1.25 + its .6 stand) and the ring, toward the camera
const COATS = [0xd9b07a, 0xc98f4e, 0xf0dcc0, 0xa87a4a, 0x8c6a4e, 0xe8c9a0, 0xb8b0a8, 0xf2e2d2, 0x6e5440, 0xdca96a, 0xffe2b8, 0x9a7b5c];
const FW_PALETTES = [[0xfff3c0, 0xffd04a, 0xff8a2a], [0xff8ad0, 0xc77dff, 0xffe6f2], [0x7fd8ff, 0x6cff9a, 0xfff8e0]];

// ---------- the timeline (seconds from start) ----------
// payin: the billionaires walk in and put their bags in the jar (the last lands by PAY_LAST, the jar overflows and the fountain
// leaps); down: the camera to gerbil height; lookout: the camera eases to the Long Road's lookout (LOOK_EASE s); the sentence;
// six fireworks over about 8 s; the end card
export const TIMELINE = { payin: 0, gather: 0, fountain: 12.4, down: 14.4, lookout: 19.5, sentence: 22.6, fireworks: 25.0, end: 35.0 };
// the clips this file plays (main.js preloads them): the NEW sentence and the old one it falls back to
const CLIPS = ['cel3_share', 'cel_taxes', 'cel5_sentence'];
const SAY = { share: .8, taxes: 14.0 };
const SENTENCE = ['When everybody puts a little in the jar, there\'s enough for everybody.', 'A few billionaires have way more than anybody needs, and they used tricks to put almost nothing in.'];
const LOOK_EASE = 3.0, KINDS = ['school', 'lamps', 'fountain', 'bell'], HILL = new THREE.Vector3(-25, 2.2, -18);
// the pay-in's pace (SIMPLE: faster): a billionaire about every PAY_GAP s, each walks at PAY_WALK m/s (bosses2 retimes the walk
// cycle to it), stops, and lobs the bag in over PAY_FLY s (the last bag lands by PAY_LAST whatever the count)
const PAY_GAP = 1.3, PAY_WALK = 3.6, PAY_FLY = 1.2, PAY_AIM = .4, PAY_LAST = TIMELINE.fountain;
const N_EXTRAS = 12, FW_N = 6, FW_SPARKS = 72, FW_STREAK = 3, FW_TRAIL = 8;
// (SIMPLE) NEW clips play once audio/render/durations.json lists them (it is rebuilt from the mp3s on disk)
const HAVE = new Set();
if (typeof fetch === 'function') fetch('audio/render/durations.json').then(r => r.ok ? r.json() : {}).then(d => { for (const k in d || {}) HAVE.add(k); }).catch(() => {});
const pick = (id, old = null) => (HAVE.has(id) ? id : old);
// the player's gerbil on the end card (index.html's #sym-face, coloured like the title's faces)
const COAT = { molly: ['#f0d2a0', '#fff3dd', '#f6c9bb'], walnut: ['#c08a52', '#e9cfa6', '#f0b8a8'] };

// ---------- scratch (no allocations per frame) ----------
const _p = new THREE.Vector3(), _q = new THREE.Vector3(), _m = new THREE.Matrix4(), _c = new THREE.Color(), _qt = new THREE.Quaternion(), _s = new THREE.Vector3(), _axisY = new THREE.Vector3(0, 1, 0);
const clamp = THREE.MathUtils.clamp, lerp = THREE.MathUtils.lerp;
const smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const easeOutBack = t => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
function rng(seed) { let s = (seed >>> 0) || 1; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

// the storybook look (prologue.js's storybook(): main.js's own test). The ending's fireworks bring the lantern night: the mood
// eases from the page's own (?mood=, golden by default) toward night, and goes back when it ends.
const Q = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
const BASE_MOOD = MOOD[Q.get('mood')] ? Q.get('mood') : 'golden', NIGHT_K = .82;
// a fountain jet in the lookbook's water (water.js flowMaterial): an opaque toon tube, bright streaks running up it, the top
// crumbling away by noise, so there is nothing transparent to sort
function jetMaterial() {
  const m = toonMat(0xffffff, { grain: false, ramp: toonRamp({ levels: [.62, .86, 1], edges: [.36, .6], soft: .04 }) });
  const own = { uWA: { value: new THREE.Color(0xa2e6d4) }, uWB: { value: new THREE.Color(0x5cc2d8) }, uWF: { value: new THREE.Color(0xfdf6e2) } };
  const prev = m.onBeforeCompile, pk = m.customProgramCacheKey;
  m.onBeforeCompile = (sh, r) => { prev(sh, r); Object.assign(sh.uniforms, own);
    sh.vertexShader = 'varying vec2 vJet;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvJet = uv;');
    sh.fragmentShader = sh.fragmentShader.replace('void main() {', 'uniform vec3 uWA, uWB, uWF; varying vec2 vJet;\nvoid main() {').replace('#include <color_fragment>', `#include <color_fragment>
{ float u = vJet.y, v = vJet.x * 6.2832; vec2 ring = vec2(cos(v), sin(v));
  float n = lbNoise(vec3(u * 3. - uTime * 2.8, ring * 2.4)), n2 = lbNoise(vec3(u * 9. - uTime * 6.4, ring * 3.6 + 5.));
  if (u > .86 && n2 + (u - .86) / .14 * .9 > 1.05) discard;
  float st = smoothstep(.6, .66, n) * .85 + smoothstep(.66, .72, n2) * .55;
  diffuseColor.rgb = mix(mix(uWA, uWB, .3), uWF, clamp(st * .8 + smoothstep(.66, 1., u) * .4 + .3, 0., 1.)); }`)
      .replace('#include <opaque_fragment>', `{ vec3 V = normalize(vViewPosition); float rim = pow(1. - abs(dot(normalize(normal), V)), 2.);
  outgoingLight = mix(outgoingLight, mix(uWA, uWF, .5) * (.7 + .3 * uSunColor), rim * .6) + diffuseColor.rgb * .2; }
#include <opaque_fragment>`); };
  m.customProgramCacheKey = () => pk() + '|cel-jet'; return m;
}
function softDot(inner = .9) { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'); const gr = g.createRadialGradient(32, 32, 1, 32, 32, 31); gr.addColorStop(0, `rgba(255,255,255,${inner})`); gr.addColorStop(.35, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); }

export function createCelebration(ctx) {
  const { scene, player, city, gerbilFrom, sfx, card, closeCard, toast, state } = ctx;
  const C = { get active() { return active; }, get done() { return done; }, get t() { return t; }, start, update, cameraTarget, skip, dispose, clips: CLIPS };
  let active = false, done = false, t = 0, root = null, onDone = null, r = rng(31);
  const disposables = [], props = []; const D = o => { disposables.push(o); return o; }; const P = o => { props.push(o); return o; };
  let actors = [], taken = [], fw = null, water = null;
  let jar = null, payers = [], jumpT = -1, overflowed = false, said = {}, lit = 0, lr = null, lookShot = null, valleyFw = false;
  const kinds = () => (Array.isArray(ctx.hub?.sharedKinds) && ctx.hub.sharedKinds.length ? ctx.hub.sharedKinds : KINDS);
  const setShared = (k, on, o) => { try { ctx.hub?.setShared?.(k, on, o); } catch (e) { console.warn('setShared', e); } };
  let finished = false, dusk = null, SBK = false, nightK = -1; const camPos = new THREE.Vector3(), camLook = new THREE.Vector3(), camA = new THREE.Vector3(), camB = new THREE.Vector3(), shoulder = { pos: new THREE.Vector3(), look: new THREE.Vector3() };
  const lots = () => city?.lots || [];
  // ink for this scene's own meshes: the hull's geometry is freed with the scene (its material is look.js's shared cache)
  const inkHull = (m, o, big) => { const h = sbInk(m, o, big); if (h) D(h.geometry); return h; };
  // what the scene must never dispose: look.js's ink materials and blob quad, prologue.js's session materials
  const shared = o => o.userData?.ink || o.userData?.noFit || o.material?.userData?.sbShared;

  // ---------- start: take over the townsfolk, build the props ----------
  function start(opts = {}) {
    if (root) dispose(); SBK = storybook(); nightK = -1; onDone = opts.onDone || null; active = true; done = false; finished = false; t = 0; r = rng(31);
    root = new THREE.Group(); if (city?.group) { city.group.updateMatrixWorld(true); root.position.copy(city.group.position); root.quaternion.copy(city.group.quaternion); } scene.add(root); root.updateMatrixWorld(true);
    sfx?.music?.start?.('market'); said = {}; lit = 0; lookShot = null; valleyFw = false;
    for (const k of kinds()) setShared(k, false, { instant: true });   // dark until they pay in
    lr = null; try { lr = ctx.longRoad?.() || null; } catch (e) { lr = null; }
    // the shoulder shot, in the city's frame: where the kid stands when it starts
    _p.copy(player?.position || root.position); root.worldToLocal(_p); shoulder.pos.set(_p.x, _p.y + 1.0, _p.z - 2.0); shoulder.look.set(_p.x, .5, _p.z + 6);
    // townsfolk: freeze the city's state machine for each (state 'away' returns before it moves them), and route them to the square
    actors = []; taken = [];
    for (const tp of city?.townsfolk || []) { const home = lots()[tp.home]; if (!home || !tp.g.visible) continue; taken.push({ tp, state: tp.state }); tp.state = 'away'; tp.g.rotation.x = 0; tp.g.position.y = 0;
      const a = actor(tp.g, home, false); a.yaw = tp.yaw; a.g.rotation.order = 'YXZ';
      // doorstep → street → spine → (stem: the junction) → the spot
      const sector = home.far ? 0 : Math.PI, spread = home.far ? 2.4 : 1.7; pickSpot(a, sector, spread);
      a.wpN = 0; addWp(a, a.g.position.x, a.g.position.z); seg(a, home.street.x, home.street.z); seg(a, home.spine.x, home.spine.z); if (!home.far) seg(a, JUNCTION.x, JUNCTION.z); seg(a, a.spot.x, a.spot.z); finishRoute(a, 4.0 + r() * 1.4); actors.push(a); }
    // the city's kid stops running round the fountain (his loop crossed the crowd and the crates) and joins the ring
    const kid = city?.kid; if (kid && kid.g.visible && kid.state === 'play') { taken.push({ tp: kid, state: kid.state, kid: true }); kid.state = 'away'; const a = actor(kid.g, null, false); a.busy = true; a.g.rotation.order = 'YXZ'; pickSpot(a, Math.PI, 2.0); a.exit.copy(a.spot); a.wpN = 0; addWp(a, kid.g.position.x, kid.g.position.z); seg(a, a.spot.x, a.spot.z); finishRoute(a, 1.5); actors.push(a); }
    // extra gerbils walk in from the three street ends
    for (let i = 0; i < N_EXTRAS; i++) { const g = gerbilFrom({ color: COATS[Math.floor(r() * COATS.length)], scale: .8 + r() * .2 }); g.rotation.order = 'YXZ'; root.add(g); const a = actor(g, null, true);
      const from = i % 5 === 0 || i % 5 === 1 ? 0 : i % 5 === 2 || i % 5 === 3 ? 1 : 2; const sx = (r() - .5) * 2.4;
      if (from === 0) { g.position.set(sx, 0, -1.6 - r() * 2); pickSpot(a, Math.PI, 1.6); a.wpN = 0; addWp(a, g.position.x, g.position.z); seg(a, sx * .5, 9.4); seg(a, a.spot.x, a.spot.z); a.exit.set(sx, 0, -3); }
      else { const side = from === 1 ? -1 : 1; g.position.set(side * (15.5 + r() * 2), 0, 12.6 + sx); pickSpot(a, side * Math.PI / 2, 1.5); a.wpN = 0; addWp(a, g.position.x, g.position.z); seg(a, a.spot.x, a.spot.z); a.exit.set(side * 17, 0, 13); }
      finishRoute(a, 3.6 + r() * 1.6); actors.push(a); }
    buildWater(); buildFireworks(); buildPayin();
    return C;
  }
  function actor(g, home, extra) { return { g, home, extra, spot: new THREE.Vector3(), exit: new THREE.Vector3(), angle: 0, wp: new Float32Array(40), wpN: 0, wpI: 0, speed: 2, yaw: g.rotation.y, yawT: g.rotation.y, state: 'walk', hopT: -1, hopLen: .4, look: 0, busy: false }; }
  function pickSpot(a, sector, spread) { for (let k = 0; k < 40; k++) { a.angle = sector + (r() - .5) * spread * (1 + k / 12); const rad = 2.3 + r() * 1.0; a.spot.set(SQUARE.x + Math.sin(a.angle) * rad, 0, SQUARE.z + Math.cos(a.angle) * rad); if (!actors.some(o => o !== a && o.spot.distanceToSquared(a.spot) < .36) && a.spot.distanceToSquared(JAR_L) > 1.2) return; } }   // never on top of another gerbil (they used to share spots)
  function addWp(a, x, z) { if (a.wpN < 20) { a.wp[a.wpN * 2] = x; a.wp[a.wpN * 2 + 1] = z; a.wpN++; } }
  // add a leg, detouring round the fountain if the straight line would cross the basin
  function seg(a, x, z) { const fx = a.wp[(a.wpN - 1) * 2], fz = a.wp[(a.wpN - 1) * 2 + 1]; const dx = x - fx, dz = z - fz, len = Math.hypot(dx, dz); if (len > 1e-3) { const u = clamp(((SQUARE.x - fx) * dx + (SQUARE.z - fz) * dz) / (len * len), 0, 1); const cx = fx + dx * u, cz = fz + dz * u; const d = Math.hypot(cx - SQUARE.x, cz - SQUARE.z); if (d < FOUNTAIN_R + .6 && u > 0 && u < 1) { const k = (FOUNTAIN_R + .9) / Math.max(d, .05); addWp(a, SQUARE.x + (cx - SQUARE.x) * k, SQUARE.z + (cz - SQUARE.z) * k); } } addWp(a, x, z); }
  function routeLen(a) { let L = 0; for (let i = 1; i < a.wpN; i++) L += Math.hypot(a.wp[i * 2] - a.wp[i * 2 - 2], a.wp[i * 2 + 1] - a.wp[i * 2 - 1]); return L; }
  function finishRoute(a, seconds) { a.wpI = 1; a.state = 'walk'; a.speed = clamp(routeLen(a) / seconds, 1.4, 3.4); }
  function walk(a, dt, speed) { if (a.wpI >= a.wpN) return true; const tx = a.wp[a.wpI * 2], tz = a.wp[a.wpI * 2 + 1]; const dx = tx - a.g.position.x, dz = tz - a.g.position.z, d = Math.hypot(dx, dz), step = speed * dt;
    if (d <= step) { a.g.position.x = tx; a.g.position.z = tz; a.wpI++; return a.wpI >= a.wpN; } a.g.position.x += dx / d * step; a.g.position.z += dz / d * step; a.yawT = Math.atan2(dx, dz); return false; }
  function face(a, x, z) { a.yawT = Math.atan2(x - a.g.position.x, z - a.g.position.z); }
  function turn(a, dt, rate) { let d = a.yawT - a.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); a.yaw += d * Math.min(1, dt * rate); a.g.rotation.y = a.yaw; }
  function hop(a, h, len) { a.hopT = 0; a.hopLen = len; a.hopH = h; }

  // ---------- props ----------
  function buildWater() {
    const g = new THREE.Group(); g.position.copy(SQUARE); root.add(g);
    const waterM = D(SBK ? jetMaterial() : new THREE.MeshPhysicalMaterial({ color: 0xbfe8ff, transparent: true, opacity: .8, roughness: .05, metalness: .05, clearcoat: 1, depthWrite: false, side: THREE.DoubleSide }));
    const col = new THREE.Mesh(D(SBK ? new THREE.CylinderGeometry(.07, .15, 1, lite ? 10 : 16, lite ? 6 : 14, true) : new THREE.CylinderGeometry(.05, .13, 1, 12, 1, true)), waterM); col.position.y = 1.2; g.add(col);
    // the splash crown at the top of the jet (the storybook's: a toon foam puff with an ink edge)
    const disc = new THREE.Mesh(D(new THREE.SphereGeometry(1, 20, 10)), D(SBK ? toonMat(0xdff6ff, { emissive: 0x4a6a78, transparent: true, opacity: .78, depthWrite: false, grain: { amount: .06, scale: 9 }, ramp: toonRamp({ levels: [.78, .92, 1], edges: [.32, .56] }) }) : new THREE.MeshBasicMaterial({ color: 0xeaf7ff, transparent: true, opacity: .8, depthWrite: false }))); g.add(disc);
    const halo = new THREE.Mesh(D(new THREE.RingGeometry(.8, 1.35, 28)), D(new THREE.MeshBasicMaterial({ color: 0xbfe6ff, transparent: true, opacity: .35, depthWrite: false, side: THREE.DoubleSide }))); halo.rotation.x = -Math.PI / 2; halo.position.y = .45; g.add(halo);
    const n = 110; const geo = D(new THREE.BufferGeometry()); geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); const ph = new Float32Array(n * 2); for (let i = 0; i < n; i++) { ph[i * 2] = r(); ph[i * 2 + 1] = (i / n) * Math.PI * 2 + r() * .2; }
    const drops = new THREE.Points(geo, D(new THREE.PointsMaterial({ map: D(softDot()), color: SBK ? 0xc8f0ff : 0xe8f6ff, size: SBK ? .24 : .3, transparent: true, opacity: .95, depthWrite: false }))); drops.frustumCulled = false; g.add(drops);
    water = { g, col, disc, halo, drops, ph, n, rise: 0 }; g.visible = false;
  }
  function buildFireworks() {
    const per = FW_SPARKS * FW_STREAK + FW_TRAIL, total = FW_N * per; const geo = D(new THREE.BufferGeometry()); const pos = new Float32Array(total * 3), col = new Float32Array(total * 3); pos.fill(-100);
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const pts = new THREE.Points(geo, D(new THREE.PointsMaterial({ map: D(softDot(1)), size: .62, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true, fog: false }))); pts.frustumCulled = false; root.add(pts);   // fog: false: over the valley they are hundreds of metres off, and the exp fog ate them
    const shells = []; for (let i = 0; i < FW_N; i++) { const pal = FW_PALETTES[i % 3]; const cols = new Float32Array(FW_SPARKS * 3); for (let k = 0; k < FW_SPARKS; k++) { _c.set(pal[k % 3 === 0 ? 0 : r() < .7 ? 1 : 2]); cols.set([_c.r, _c.g, _c.b], k * 3); }
      shells.push({ t0: TIMELINE.fireworks + i * 1.3 + r() * .2, x: (r() - .5) * 15, z: 9 + r() * 9, h: 6.5 + r() * 3.2, rise: .9 + r() * .3, pal, cols, vel: new Float32Array(FW_SPARKS * 3), phase: 0, bt: 0, seed: r() * 100, n: 56 + Math.floor(r() * 17) }); }
    fw = { pts, pos: geo.attributes.position, col: geo.attributes.color, shells, per };
    dusk = new THREE.Mesh(D(new THREE.SphereGeometry(260, 24, 12)), D(new THREE.MeshBasicMaterial({ color: 0x6a3f5a, transparent: true, opacity: 0, side: THREE.BackSide, depthWrite: false, fog: false }))); dusk.visible = false; dusk.frustumCulled = false; dusk.renderOrder = -5; root.add(dusk);   // first of the transparents, so the sparks draw over it
  }
  // ---------- update ----------
  function update(dt, now = performance.now()) {
    if (!active || done || finished) return; dt = Math.min(dt, .1); const prev = t; t += dt;
    stepActors(dt, now, prev); stepPayin(dt, now, prev); stepLookout(); stepWater(dt, now); stepFireworks(dt, prev); stepSay();
    if (t >= TIMELINE.end) finish();
  }

  function stepActors(dt, now, prev) {
    // (SIMPLE) one hop wave round the ring when the jar overflows; they look up at the fireworks, with a rare small hop
    const lookUp = t >= TIMELINE.fireworks + .4;
    for (const a of actors) { let speed = 0, air = false;
      if (lookUp && a.state !== 'look') { a.state = 'look'; a.look = 0; }
      if (a.state === 'walk') { speed = a.speed; if (walk(a, dt, speed)) { a.state = 'stand'; face(a, SQUARE.x, SQUARE.z); } }
      else {
        if (a.state === 'look') { a.look = Math.min(1, a.look + dt * 1.2); a.yawT = a.yaw; if (a.hopT < 0 && r() < dt * .12) hop(a, .16, .4); }
        else if (jumpT >= 0 && a.hopT < 0 && !a.waved) { const wave = ((a.angle + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) / (Math.PI * 2), at1 = jumpT + .3 + wave * 1.1; if (prev < at1 && t >= at1) { a.waved = true; hop(a, .28, .42); } }
        if (a.hopT >= 0) { a.hopT += dt; const u = clamp(a.hopT / a.hopLen, 0, 1); a.g.position.y = Math.sin(u * Math.PI) * a.hopH; air = u < .85; if (u >= 1) a.hopT = -1; } else a.g.position.y = 0; }
      turn(a, dt, speed ? 8 : 3); a.g.rotation.x = -.55 * smooth(a.look); animateGerbil(a.g, { speed: speed * 2.2, airborne: air, now, dt }); }
    separate();
  }
  // walkers step round each other and round whoever is standing (riders and hoppers are on their own paths)
  const MOVING = new Set(['walk']), FIXED = new Set();
  function separate() {
    for (let i = 0; i < actors.length; i++) { const a = actors[i]; if (FIXED.has(a.state)) continue; const pa = a.g.position;
      for (let j = i + 1; j < actors.length; j++) { const b = actors[j]; if (FIXED.has(b.state)) continue; const pb = b.g.position; const dx = pb.x - pa.x, dz = pb.z - pa.z, d = Math.hypot(dx, dz); if (d >= .48) continue;
        const ux = d > 1e-4 ? dx / d : 1, uz = d > 1e-4 ? dz / d : 0, o = .48 - d, wa = MOVING.has(a.state) ? 1 : .15, wb = MOVING.has(b.state) ? 1 : .15, k = o / (wa + wb);
        pa.x -= ux * k * wa; pa.z -= uz * k * wa; pb.x += ux * k * wb; pb.z += uz * k * wb; } }
  }
  // ---------- the pay-in: every billionaire in the data walks in and tosses a big bag into the jar; it overflows, the fountain jumps ----------
  function buildPayin() {
    jar = makeJar(); jar.position.copy(JAR_L); jar.rotation.y = Math.PI; jar.scale.setScalar(.001); jar.visible = false; jar.userData.setFill(.08); root.add(jar);
    let ids = (ctx.data?.bosses || []).map(b => b.id); if (!ids.length) ids = Object.keys(state?.beaten || {}); if (!ids.length) ids = ['trump', 'bezos', 'musk'];
    payers = ids.map((id, k) => { let g = null; try { g = ctx.makeBoss ? ctx.makeBoss(id) : makeBoss2(id, { scale: 1.35 }); } catch (e) { try { g = makeBoss(id, { scale: 1.4 }); } catch (e2) { return null; } }
      const side = k % 2 ? 1 : -1, j = k >> 1, spot = new THREE.Vector3(side * (4.3 + j * 1.6), 0, 12.5 + (j % 2) * .8);   // out on the bar, past the ring of gerbils, clear of the lamps
      g.position.set(side * (16 + j * 1.4), 0, spot.z); g.rotation.y = -side * Math.PI / 2; g.visible = false; root.add(g);
      const bag = makeBag(1.1); bag.visible = false; root.add(bag);
      return { id, g, B: g.userData.boss, spot, bag, side, k, walk: Math.abs(g.position.x - spot.x) / PAY_WALK, enterAt: 0, throwAt: 0, bt: -1, from: new THREE.Vector3() }; }).filter(Boolean);
    // the pace scales with how many there are: the last bag lands by PAY_LAST whatever the count (four keep the old 2.8 s gap; eight come in about every 1.2 s)
    const n = payers.length, lastWalk = n ? payers[n - 1].walk : 0, gap = n > 1 ? Math.min(PAY_GAP, Math.max(.5, (PAY_LAST - .4 - lastWalk - PAY_AIM - PAY_FLY) / (n - 1))) : PAY_GAP;
    payers.forEach((P, i) => { P.enterAt = TIMELINE.payin + .4 + i * gap; P.throwAt = P.enterAt + P.walk + PAY_AIM; });
  }
  function stepPayin(dt, now, prev) {
    if (!jar || t < TIMELINE.payin) return; const u = (t - TIMELINE.payin) / .5;
    if (!jar.visible) { jar.visible = true; sfx?.play?.('deliver', { step: 2, volume: .6 }); }   // (SIMPLE) the jar appears with no burst
    jar.scale.setScalar(Math.max(.001, smooth(u)));
    const n = payers.length;
    for (const P of payers) { const g = P.g, Bc = P.B; if (t < P.enterAt) continue; if (!g.visible) { g.visible = true; Bc?.play?.('walk'); Bc?.setSpeed?.(PAY_WALK); }
      let anim = 'idle'; const dx = P.spot.x - g.position.x, dz = P.spot.z - g.position.z, d = Math.hypot(dx, dz);
      if (d > .05 && P.bt < 0) { const st = Math.min(d, PAY_WALK * dt); g.position.x += dx / d * st; g.position.z += dz / d * st; g.rotation.y = Math.atan2(dx, dz); anim = 'walk'; }
      else { let yd = Math.atan2(JAR_L.x - g.position.x, JAR_L.z - g.position.z) - g.rotation.y; yd = Math.atan2(Math.sin(yd), Math.cos(yd)); g.rotation.y += yd * Math.min(1, dt * 6); }
      if (P.bt < 0 && t >= P.throwAt) { P.bt = 0; P.from.copy(g.position).setY(1.7); P.bag.visible = true; sfx?.play?.('grab', { rate: .9 }); }
      if (P.bt >= 0 && P.bt < 1) { P.bt = Math.min(1, P.bt + dt / PAY_FLY); const k = P.bt; P.bag.position.lerpVectors(P.from, _q.copy(JAR_L).setY(1.5), k); P.bag.position.y += Math.sin(k * Math.PI) * 2.6; P.bag.rotation.y += dt * 3.5; P.bag.scale.setScalar(Math.max(.001, 1.1 * (1 - .55 * k)));
        if (P.bt >= 1) { P.bag.visible = false; jar.userData.setFill(Math.min(1, (jar.userData.fill?.() ?? 0) + .92 / Math.max(1, n)));
          { const K = kinds(), landed = payers.filter(Q => Q.bt >= 1).length, due = Math.min(K.length, Math.floor(landed / Math.max(1, n) * K.length + 1e-6)); while (lit < due) { const k = K[lit++]; setShared(k, true); sfx?.play?.('chime'); } }   /* (SIMPLE) the lights come back in the order they went out, silently, a chime each */ sfx?.play?.('deliver', { step: payers.indexOf(P) % 5, volume: .6 }); } }
      if (P.bt >= 0 && t < P.throwAt + PAY_FLY + 1.0) anim = 'cheer';
      if (Bc && Bc.current?.() !== anim) Bc.play(anim); Bc?.update?.(dt); }
    // the last bag in: the jar overflows and the fountain leaps, one burst (SIMPLE: no win sting, no spill bursts); the ring hops once (stepActors)
    if (!overflowed && n && payers.every(P => P.bt >= 1)) { overflowed = true; jumpT = t; sfx?.play?.('built'); ctx.spawnBurst?.(scene, _p.copy(JAR_L).setY(1.6).applyMatrix4(root.matrixWorld), 0xf2c230, 16); }
  }
  // ---------- the lines (SIMPLE): story lines, captioned per core-ui's policy ({ cap, full, kind }), routed through the one gate (ctx.play) ----------
  function line(key, at, clip, text, { short = '', ms = 0 } = {}) { if (t < at || said[key]) return; said[key] = true;
    if (clip) { ctx.play?.(clip, text, { kind: 'story', cap: true }); return; }   // the voice gate captions it when it really plays (narrate.js CAP)
    ctx.caption?.(short || text, '', ms || 4000, { cap: true, full: text, kind: 'story' }); }
  function stepSay() {
    line('share', TIMELINE.payin + SAY.share, 'cel3_share', 'In our story, this time everybody put in their share.', { ms: 4200 });
    line('taxes', TIMELINE.payin + SAY.taxes, 'cel_taxes', 'That is what taxes are for.', { ms: 3200 });
    // the sentence's first half only (its second half is on the grown-ups' page); the old clip says both until cel5_sentence is rendered
    line('sentence', TIMELINE.sentence, pick('cel5_sentence', 'cel3_sentence'), SENTENCE[0], { ms: 5600 });
  }
  function stepWater(dt, now) {
    const u = clamp((t - TIMELINE.fountain) / 1.6, 0, 1); if (u <= 0) return; water.g.visible = true; const k = easeOutBack(u) * .9 + .1 * smooth(u); water.rise = k;
    const jmp = jumpT >= 0 ? Math.sin(clamp((t - jumpT) / 1.8, 0, 1) * Math.PI) : 0; const H = 1.2 + 2.3 * k + 2.6 * jmp; water.col.scale.set(1, Math.max(.001, H - 1.2) || .001, 1); water.col.position.y = 1.2 + (H - 1.2) / 2; water.col.material.opacity = .75 * u;
    const cs = (SBK ? .34 : .5) * k + .06 * Math.sin(now / 420) * k; water.disc.position.y = H + .05 + Math.sin(now / 300) * .03; water.disc.scale.set(Math.max(.001, cs), Math.max(.001, cs * .5), Math.max(.001, cs)); water.disc.material.opacity = .8 * u;
    water.halo.scale.setScalar(Math.max(.001, k * (1 + .05 * Math.sin(now / 350)))); water.halo.material.opacity = .35 * u;
    const pos = water.drops.geometry.attributes.position, ph = water.ph; const T = t;
    for (let i = 0; i < water.n; i++) { const f = ((T * .8 + ph[i * 2]) % 1 + 1) % 1; const ang = ph[i * 2 + 1] + T * .15; const far = i % 3 === 0 ? 1.6 : 1.0; const rad = .1 + f * (FOUNTAIN_R * far) * k; const y = H - f * f * (H - .45) * 1.0 + Math.sin(f * Math.PI) * (.4 + .5 * far) * k;
      pos.setXYZ(i, Math.sin(ang) * rad, y, Math.cos(ang) * rad); } pos.needsUpdate = true; water.drops.material.opacity = .95 * u;
  }

  function stepFireworks(dt, prev) {
    if (!fw || t < TIMELINE.fireworks - 1.5) return; const pos = fw.pos, col = fw.col, per = fw.per;
    { const u = smooth((t - (TIMELINE.fireworks - 1.5)) / 2.5);
      if (SBK) { const k = Math.round(u * 40) / 40 * NIGHT_K; if (k !== nightK) { nightK = k; mixMood(BASE_MOOD, 'night', k); } }   // the lantern night (stepped: mixMood builds a row)
      else { dusk.visible = u > 0; dusk.material.opacity = .42 * u; } }   // (verify) a warm dusk, not a storm: the sky stays light enough to feel like the answer
    if (t < TIMELINE.fireworks) return;
    for (let i = 0; i < fw.shells.length; i++) { const s = fw.shells[i]; const base = i * per; if (t < s.t0) continue;
      if (s.phase === 0) { const u = clamp((t - s.t0) / s.rise, 0, 1); const y = (s.y0 || 0) + s.h * (1 - (1 - u) * (1 - u)); const x = s.x + Math.sin(u * 5 + s.seed) * .15 * (s.k || 1);
        for (let k = 0; k < FW_TRAIL; k++) { const uk = Math.max(0, u - k * .035); const yk = (s.y0 || 0) + s.h * (1 - (1 - uk) * (1 - uk)); pos.setXYZ(base + FW_SPARKS * FW_STREAK + k, x, yk, s.z); const b = (1 - k / FW_TRAIL) * (k ? .5 : 1.3); col.setXYZ(base + FW_SPARKS * FW_STREAK + k, b, b * .85, b * .6); }
        if (u >= 1) { s.phase = 1; s.bt = 0; s.cx = x; s.cy = y; sfx?.play?.('secret', { rate: .85 + r() * .3, volume: .45, pan: clamp(s.x / 10, -1, 1) });   // one soft sound per firework (SIMPLE: no launch whoosh)
          for (let k = 0; k < FW_SPARKS; k++) { const th = Math.acos(2 * r() - 1), phi = r() * Math.PI * 2; const sp = k < s.n ? (5 + r() * 4.5) * (s.k || 1) : 0; s.vel[k * 3] = Math.sin(th) * Math.cos(phi) * sp; s.vel[k * 3 + 1] = Math.cos(th) * sp; s.vel[k * 3 + 2] = Math.sin(th) * Math.sin(phi) * sp; for (let q = 0; q < FW_STREAK; q++) pos.setXYZ(base + k * FW_STREAK + q, x, y, s.z); }
          for (let k = 0; k < FW_TRAIL; k++) { pos.setXYZ(base + FW_SPARKS * FW_STREAK + k, 0, -100, 0); col.setXYZ(base + FW_SPARKS * FW_STREAK + k, 0, 0, 0); }
          } }   // (SIMPLE) no white flash
      else if (s.phase === 1) { s.bt += dt; const life = 2.4, u = s.bt / life;
        if (u >= 1) { s.phase = 2; for (let k = 0; k < FW_SPARKS * FW_STREAK; k++) { pos.setXYZ(base + k, 0, -100, 0); col.setXYZ(base + k, 0, 0, 0); } }
        else { const fade = Math.pow(1 - u, .9), drag = Math.max(0, 1 - 1.5 * dt); s.shift = (s.shift || 0) + dt;
          for (let k = 0; k < s.n; k++) { const j = k * 3; s.vel[j] *= drag; s.vel[j + 1] = s.vel[j + 1] * drag - 4.0 * (s.k || 1) * dt; s.vel[j + 2] *= drag; const b3 = base + k * FW_STREAK;
            if (s.shift >= .05) { for (let q = FW_STREAK - 1; q > 0; q--) pos.setXYZ(b3 + q, pos.getX(b3 + q - 1), pos.getY(b3 + q - 1), pos.getZ(b3 + q - 1)); }   // the streak: where the head was
            pos.setXYZ(b3, pos.getX(b3) + s.vel[j] * dt, pos.getY(b3) + s.vel[j + 1] * dt, pos.getZ(b3) + s.vel[j + 2] * dt);
            const b = fade * (k % 7 === 0 ? 1.5 : 1.15);   // (SIMPLE) no twinkle: a steady, gentle fade
            for (let q = 0; q < FW_STREAK; q++) { const bq = b * (q ? .55 / q : 1); col.setXYZ(b3 + q, s.cols[j] * bq, s.cols[j + 1] * bq, s.cols[j + 2] * bq); } }
          if (s.shift >= .05) s.shift = 0; } } }
    pos.needsUpdate = col.needsUpdate = true;
  }

  // ---------- the camera: shots in the city's frame, blended ----------
  const SHOTS = [
    { at: TIMELINE.payin, pos: [0, 4.4, 3.4], look: [0, 1.5, 11.6], blend: 1.2 },          // the jar, the billionaires coming in from both sides to pay in
    { at: TIMELINE.down, pos: [0, 1.15, 6.4], look: [0, 1.35, 12.8], blend: 2.4 },          // down to gerbil height: the crowd round the leaping fountain
    { at: TIMELINE.fireworks, pos: [0, 4.0, -6], look: [0, 7.0, 13], blend: 2.5 },          // (no Long Road) the sky over the street
  ];
  function shotAt(i, pos, look) { const k = Math.max(0, i); pos.fromArray(SHOTS[k].pos); look.fromArray(SHOTS[k].look); }   // (verify) it opens on the jar shot: the old shoulder shot framed only the Lego store
  // the scripted shot at time tt, in world coordinates
  function baseShot(tt) {
    let i = SHOTS.length - 1; while (i > 0 && SHOTS[i].at > tt) i--; const s = SHOTS[i]; const u = smooth((tt - s.at) / s.blend);
    shotAt(i - 1, camA, camB); camPos.copy(camA); camLook.copy(camB); shotAt(i, camA, camB); camPos.lerp(camA, u); camLook.lerp(camB, u);
    // a slow breath so a held shot is never dead
    camPos.x += Math.sin(tt * .35) * .25; camPos.y += Math.sin(tt * .5 + 1) * .08;
    root.localToWorld(camPos); root.localToWorld(camLook);
  }
  function cameraTarget() {
    if (!root) return null;
    if (lookShot && t >= TIMELINE.lookout) { const u = smooth((t - TIMELINE.lookout) / LOOK_EASE); camPos.lerpVectors(lookShot.fromP, lookShot.pos, u); camLook.lerpVectors(lookShot.fromL, lookShot.look, u); return { pos: camPos, look: camLook }; }
    baseShot(t); return { pos: camPos, look: camLook };
  }
  // the lookout: every billionaire's row on the Long Road, seen from the hill (world coords from lr.lookoutShot), eased in over LOOK_EASE s;
  // the fireworks move over the valley, scaled to the distance
  function stepLookout() {
    if (!lr || lookShot || t < TIMELINE.lookout) return;
    try {
      const ids = (ctx.data?.bosses || []).map(b => b.id); lr.restore?.(ids.length ? ids : Object.keys(state?.beaten || {})); lr.setVisible?.(true);
      const from = ctx.hillTop?.isVector3 ? ctx.hillTop : ctx.hub?.hillTop?.isVector3 ? ctx.hub.hillTop : HILL; const s = lr.lookoutShot?.(from);
      if (!s?.pos || !s?.look) { lr = null; return; }
      baseShot(TIMELINE.lookout); lookShot = { pos: s.pos.clone(), look: s.look.clone(), fromP: camPos.clone(), fromL: camLook.clone() };
    } catch (e) { console.warn('lookout', e); lr = null; lookShot = null; return; }
    if (fw) { const c = root.worldToLocal(lookShot.look.clone()), cam = root.worldToLocal(lookShot.pos.clone()); const k = clamp(lookShot.pos.distanceTo(lookShot.look) / 14, 1, SBK ? 40 : 8); valleyFw = true;   // (storybook) the lookout is hundreds of metres off: 8 left them specks
      _s.copy(c).sub(cam).setY(0); const span = Math.max(14, _s.length() * .9); const side = new THREE.Vector3(-_s.z, 0, _s.x).normalize(); _s.normalize();
      for (const sh of fw.shells) { const a = (r() - .5) * span, b = (r() - .2) * span * .5; sh.x = c.x + side.x * a + _s.x * b; sh.z = c.z + side.z * a + _s.z * b; sh.y0 = c.y; sh.h *= k * (SBK ? .3 : .8); sh.k = k; }   // (storybook) low enough to open under the caption
      fw.pts.material.size = .62 * k; if (dusk) dusk.position.copy(cam);
      if (SBK) { fw.pts.material.depthTest = false; fw.pts.renderOrder = 20; } }   // over the Long Road's chart, not behind it
  }

  // ---------- the end ----------
  function skip() { if (!active || finished) return; t = Math.max(t, TIMELINE.end); finish(); }
  function finish() {
    if (finished) return; finished = true;   // (SIMPLE) no win sting: the sentence stays the last thing she hears
    const name = ctx.NAMES?.[state?.player] || ({ molly: 'Molly', walnut: 'Walnut' })[state?.player] || 'The gerbil', [coat, muzzle, ear] = COAT[state?.player] || COAT.molly;
    // the end card's words go to the grown-ups' page; the card itself is a picture and one button, silent
    ctx.note?.('ending', `<p><b>The ending.</b> ${name} went all the way up the road and back. The street is back, the fountain runs, and everyone is home.</p><p><b>${SENTENCE[0]}</b> ${SENTENCE[1]}</p>`);
    const pic = `<div class="endPic" role="img" aria-label="${name} by the full jar" style="display:flex;justify-content:center;margin:4px 0 2px">
<svg viewBox="0 0 240 170" width="300" height="212" aria-hidden="true">
<ellipse cx="120" cy="160" rx="104" ry="8" fill="#3b2516" opacity=".14"/>
<rect x="38" y="140" width="92" height="16" rx="5" fill="#d9c6a4" stroke="#3b2516" stroke-width="4"/>
<path d="M50 140 L48 66 Q48 46 64 42 L104 42 Q120 46 120 66 L118 140 Z" fill="#cfe8ef" stroke="#3b2516" stroke-width="5" stroke-linejoin="round"/>
<path d="M53 136 L52 62 Q53 52 64 50 L104 50 Q116 52 116 62 L115 136 Z" fill="#f2c230"/>
<g fill="#e9b324" stroke="#5a3410" stroke-width="2"><ellipse cx="66" cy="46" rx="11" ry="5"/><ellipse cx="86" cy="40" rx="11" ry="5"/><ellipse cx="104" cy="45" rx="11" ry="5"/><ellipse cx="78" cy="34" rx="10" ry="4.5"/><ellipse cx="96" cy="31" rx="10" ry="4.5"/></g>
<rect x="56" y="30" width="56" height="10" rx="5" fill="#c9923a" stroke="#3b2516" stroke-width="4"/>
<rect x="51" y="88" width="66" height="20" fill="#fbf0d4" stroke="#3b2516" stroke-width="3"/>
<g fill="#f2c230" stroke="#3b2516" stroke-width="2"><circle cx="64" cy="98" r="5"/><circle cx="78" cy="98" r="5"/><circle cx="92" cy="98" r="5"/><circle cx="106" cy="98" r="5"/></g>
<path d="M58 60 Q60 54 66 53" stroke="#fffaf0" stroke-width="5" fill="none" stroke-linecap="round" opacity=".8"/>
<svg x="128" y="64" width="98" height="98" style="--coat:${coat};--muzzle:${muzzle};--ear:${ear}"><use href="#sym-face"/></svg>
</svg></div>`;
    const end = again => { closeCard?.(); if (again) { if (state) state.beaten = {}; } done = true; active = false; dispose(); onDone?.({ again }); };
    if (card) card('', pic, [{ label: 'Back to the market', sel: true, go: true, on: () => end(false) }], { silent: true }); else end(false);   // Start over lives in the menu now
  }

  function dispose() {
    if (!root) return; scene.remove(root);
    for (const a of actors) if (a.extra) a.g.traverse(o => { if (o.isMesh) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m?.dispose?.()); });   // the hamster geometry is shared: keep it
    if (nightK > 0) setMood(BASE_MOOD); nightK = -1;   // the night ends with the scene
    for (const o of props) o.traverse(m => { if (m.isMesh && !shared(m)) { m.geometry?.dispose(); (Array.isArray(m.material) ? m.material : [m.material]).forEach(x => x?.dispose?.()); } });   // props' textures are memoised in props.js: materials only
    for (const { tp, kid } of taken) { if (kid) { tp.state = 'play'; tp.g.rotation.set(0, 0, 0); tp.g.rotation.order = 'XYZ'; tp.g.position.y = 0; continue; } const home = lots()[tp.home]; tp.g.rotation.set(0, 0, 0); tp.g.rotation.order = 'XYZ'; tp.g.position.y = 0; if (home) { tp.g.position.set(home.door.x, 0, home.door.z); tp.yaw = tp.yawT = home.ry + Math.PI; tp.g.rotation.y = tp.yaw; } tp.state = 'idle'; tp.t = 1 + r() * 3; tp.hop = 0; tp.hopT = 1 + r() * 2; }
    for (const d of disposables) { if (d.isObject3D) d.traverse(o => { if ((o.isMesh || o.isLine || o.isPoints) && !shared(o)) { o.geometry?.dispose(); (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => { m?.map?.dispose?.(); m?.dispose?.(); }); } }); else { d.map?.dispose?.(); d.dispose?.(); } }
    for (const P of payers) { P.g.userData.boss?.mixer?.stopAllAction?.(); P.bag.traverse(o => { if (o.isMesh) o.geometry?.dispose(); }); } payers = []; jar?.userData.dispose?.(); jar = null; jumpT = -1; overflowed = false;
    disposables.length = 0; props.length = 0; actors = []; taken = []; fw = water = dusk = null; lookShot = null; lr = null; root = null; active = false;
  }
  return C;
}
