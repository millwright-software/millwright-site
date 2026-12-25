// The fight: a giant bearded gerbil on his pile of money bags. Bricks knock bags loose, cheeks carry them to THE JAR (the share
// he skipped), and every bag in the jar lights one shared thing (school, lamp, fountain, road, bell). At 15 carrying stops and
// the camera pulls back. Then the takedown and the shatter, and straight on to the Long Road.
// No dying, no timer, no end card, no ending choices (round 3, 10/31).
//
// Simple pass (docs/SIMPLE.md, 11/24): no goal line, HUD writes, toasts, cone marker or arrow trail. The one beacon
// (ctx.guide, read lazily) points at the nearest loose bag, else the pile, until her cheeks are full or she has carried 3 s
// with no new pickup; then the jar's ring; back to bags after a delivery; at most one retarget every 2 s, each at once
// (delay 0). The bump costs nothing (he laughs). A bonk stuns him 3.5 s and drops what he carries; no shake, no burst. No
// burst on a grab or a delivery; one `chord` per trip when her cheeks empty. The first time he comes within 6 m, A is taught
// once, wordless (the touch A button pulses, or a brick glows at her feet). The bridge at 15: the voice queue cleared, one
// `win`, a 3 s pull-back and a 1.5 s hold for every boss; `pull5_all` for Trump only; Musk's growth line to the grown-ups
// page; "Legos for everybody!" voice-only.
//
// CONTRACT with main.js (round 3, 10/31):
//   F.focus        the arena jar {x, z} while carrying, the pile while the cheeks are empty, null when done
//   F.delivered, F.need (=15)   how far she is (never shown in play)
//   F.cinematic    true from the 15th bag (pull-back, takedown, shatter) until ctx.onEnd; F.skipCinematic() jumps to ctx.onEnd
//   F.cameraTarget()  {pos, look} while fight owns the camera (the pull-back at 15), null otherwise (main checks it first)
//   F.cameraBoxes()   THREE.Box3[] world: the two stalls, the jar stand, the place's facade when places.js exposes one
//   ctx.onEnd(stop, { grown, grownUSD, playSeconds })   grown = bags his heap grew in real time (fractional), grownUSD the dollars,
//                  playSeconds the live play time; no card in between
//   ctx.ordinary   data.ordinary (the teacher, for the Musk line); ctx.asking?.() a card is up (growth pauses)
//   ctx.aWord?.()  the written word for the A button ('Space' on a keyboard); ctx.looking?.() pauses the opening and growth
// Radii (E scales the player ~1.5x; F retunes these after): DELIVER_R, GRAB_R, PICKUP_R, the boss's CHASE_* and BUMP_*.
import * as THREE from 'three';
import { storyOn, storyDress, storyBlob } from './trail.js';   // the levels' storybook pass
import { toonMat, patchMaterial, PAL, lite } from './look/look.js';
import * as Narr from './narrate.js';    // the one voice gate (namespace imports, read with ?., so a renamed export never breaks the heist):
import * as Speech from './speech.js';  // cleared at the 15th bag, and the shatter's line voice-only
import { textSprite, spawnBurst } from './parts.js';
import { makeBag, makeStall, makeBrick } from './props.js';
import * as Props from './props.js';   // round-3 factories (makeSharedThing) are read with ?. and a fallback
import { makeJar } from './prologue.js';
import { makeBoss } from './bosses.js';
import { loadBosses2, makeBoss2 } from './bosses2.js';
let bosses2Ready = false; loadBosses2().then(ok => { bosses2Ready = !!ok; }).catch(() => { bosses2Ready = false; });
import { createTakedown } from './takedowns.js';
import { createShatter } from './shatter.js';
import { createCity } from './city.js';
import { createPlace } from './places.js';
import { gerbilFrom } from './parts.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
export const BAG_SETS = 21.7e6;   // Lego sets in one bag: Trump's $6.5B is 15 bags; the market needs 15

// Bricks (son's request 10/30: farther): aimed at the boss inside AIM_R on a solved arc that leads him; otherwise straight ahead.
const GRAV = 5;            // brick gravity, m/s^2 (was 9): a flatter arc
const AIM_R = 40;          // auto-aim range at the boss, m (was 22)
const VH_MIN = 14, VH_MAX = 26, VH_PER_M = 1.3;   // aimed horizontal speed: 1.3 x distance, clamped (was max(8, 1.1 d))
const FREE_V = 18, FREE_VY = 2.2;                 // un-aimed throw: ~17 m before the bounce (was 10 / 2.5, ~6 m)
const BRICK_LIFE = 4;      // s (was 3)
// The stun (son's request 10/30: stunned for several seconds): one dizzy state for brick hits and the trick card.
const STUN_HIT = 3.5, STUN_ADD = 1.2, STUN_CAP = 6, STUN_TRICK = 8, RECOVER = .6;
const BOSS_CARRY = 2;      // bags he can carry back to the pile on his head
// A fair boss (plan B): he walks slower than she does, chases only briefly, and bumps at most once per chase.
const BOSS_WALK = 1.5;     // m/s, going for loose bags or circling the pile (was 1.9)
const CHASE_V = 1.3, CHASE_START_M = 5, CHASE_MAX_S = 3, CHASE_GIVEUP_M = 6, CHASE_REST_S = 3;   // chase speed, start range, give up after 3 s or past 6 m, then rest
const BUMP_R = 1.4, BUMP_COOLDOWN_S = 5, BUMP_STALL_SAFE = 3;   // one bump per chase, 5 s apart, never within 3 m of a stall
// Easy for kids (plan B): generous reach. E scales the player ~1.5x and F retunes after.
const DELIVER_R = 3.5;     // m from the jar's centre (was a stall's)
const GRAB_R = 1.7;        // m from a pile bag (was 1.1, then 1.45; F scaled it for the 1.5x player)
const PICKUP_R = 1.4;      // F: 1.2 before the 1.5x player; loose bags inside this are picked up at once (was .75); MAGNET_R pulls them in
const MAGNET_R = 2.0;
const ARENA_Z = 9;         // the arena's edge: |z| <= 9, x from pile.x - 16 to past the heap
// The stalls, pile-local, all in front of the fixed camera (it looks up the road, +x) and clear of the heap. Round 3: the
// middle slot (places.js keeps it clear) holds the jar; the other two stalls are scenery only.
const STALL_AT = [[-3, -5.5], [2, 5.5], [7, -5.5]];
const JAR_AT = STALL_AT[1], JAR_SCALE = 1.5, PLINTH_H = .22;
// The 15 shared things: an arc behind the jar (as the camera sees it, +x), just outside the delivery ring.
const SHARED_KINDS = ['school', 'lamp', 'fountain', 'road', 'bell'];
const SHARED_R = 4.2;                                  // m from the jar: DELIVER_R + .7, so none stands inside the ring
const SHARED_A0 = -1.25, SHARED_A1 = 1.75;             // radians from +x: from the pile side round to the arena's far edge
const SHARED_H = 1.7, SHARED_W = .95;                  // each one fitted into this height and width
const PULL_S = 3, PULL_HOLD = 1.5;                     // the pull-back at 15: 3 s out, 1.5 s held, the same for every boss
const ALL_LINE = 'That was all of it!';                // Trump only (his heap is the 15 bags): pull5_all
// the heist beacon (SIMPLE section 2): retarget at most every 2 s; after 3 s carrying with no new pickup, the jar
const BEACON_HOLD = 2, CARRY_GO = 3;
const TEACH_R = 6, TEACH_S = 3;                        // the one-time wordless A cue: the first time he comes within 6 m, for 3 s
const NUMW = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
// takedowns.js builds a finisher for each of these; any other boss borrows Bezos's delivery box.
const TAKEDOWN_IDS = ['trump', 'bezos', 'musk', 'ellison', 'zuckerberg', 'page', 'walton', 'bloomberg'], TAKEDOWN_LIKE = {};
const takedownFor = id => TAKEDOWN_IDS.includes(id) ? id : TAKEDOWN_LIKE[id] || 'bezos';
// The heap grows while you play, in REAL time (round 3): gain.usd_per_day / 86400 dollars each live second, and one bag on
// the heap only when the total passes a whole bag. Honest and silent: no counter, no sign. Musk's level says it once, at 15.
const GROW_ROOM_S = 7200;
const GROWS = new Set(['musk']);     // heap room pre-allocated for two hours of real-time growth
const _camP = new THREE.Vector3(), _camL = new THREE.Vector3();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _bossPrev = new THREE.Vector3(), _bossVel = new THREE.Vector3();

export function createFight(ctx) {
  const { scene, player, state, save, sfx } = ctx;
  const F = { active: false, stop: null, done: false };
  const looking = () => !!ctx.looking?.();
  let cin = false, pouchTold = false;
  const guide = () => ctx.guide;   // main.js owns the one beacon
  Object.defineProperty(F, 'cinematic', { get: () => cin });
  // the takedown and the shatter get the contract's keys (main.js can't reach them): the beacon, the notes, the captions, the A pulse
  const takedown = createTakedown({ scene, spawnBurst, play: ctx.play, caption: (...a) => ctx.caption?.(...a), get guide() { return ctx.guide; }, note: (...a) => ctx.note?.(...a), canAct: v => ctx.canAct?.(v) }); F.takedown = takedown;   // no shake (SIMPLE section 4)
  // the shatter's one line ("Legos for everybody!") is fight.js's, voice-only, timed to the river (shatter TIMELINE.river, 2.2 s)
  const shatter = createShatter({ scene, sfx: ctx.sfx, spawnBurst, get guide() { return ctx.guide; }, note: (...a) => ctx.note?.(...a) }); F.shatter = shatter;
  const city = createCity({ scene, hamsterReady: true, gerbilFrom, spawnBurst, sfx: ctx.sfx }); F.city = city;
  const place = createPlace({ scene }); F.place = place;
  let group, boss, bags, bricks, stalls, pile, stunned, popCount, lastDrop, bagSets, recoverT = 0, dizzyVoiced = false, bossBags = [];
  let jar = null, jarStand = null, jarSpot = new THREE.Vector3(), shared = [], delivered = 0, pull = null, label = null;
  F.jarSpot = jarSpot;   // main.js frames the heist's opening shot on the pile and the jar
  // (verify) the pile's name label is its own canvas texture and material: freed with the level (the shared sprite materials
  // of the paper props are cached in props.js and never come through here, since only this label is disposed by name)
  function freeLabel() { if (!label) return; label.parent?.remove(label); label.material?.map?.dispose?.(); label.material?.dispose?.(); label = null; }
  const displayName = () => F.stop?.boss?.display_name || F.stop?.boss?.name || '';
  // The gerbil's cheeks: P.carrying (count), P.carried (the bags), and her timers P.grabT / P.deliverT / P.lastShot.
  const P = { group: player, carrying: 0, carried: [] };
  const carryingAny = () => P.carrying > 0;
  let grow = null;   // { perDay, bagUSD, cap, slot() } while his heap grows
  const STALL_DEFS = [
    { id: 'lego', name: 'Lego store', color: 0xd7262c, line: 'Free Legos for everyone' },
    { id: 'cars', name: 'Car store', color: 0x2d6fd3, line: 'Free cars for everyone' },
    { id: 'house', name: 'House with stairs', color: 0x3b8f4a, line: 'A house with stairs for everyone' },
  ];

  F.start = stop => {
    F.active = true; F.done = false; F.aborted = false; F.stop = stop; group = new THREE.Group(); scene.add(group);
    bags = []; bricks = []; stalls = []; shared = []; delivered = 0; pull = null; F.grown = 0; F.grownUSD = 0; F.playSeconds = 0; F.ended = false; stunned = 0; popCount = 0; lastDrop = 0; recoverT = 0;
    emptyCheeks(P); dizzyVoiced = false; bossBags = []; F.bonked = false; cin = false; F.introPending = true; beacon.t = 0; beacon.want = null; beacon.carryT = 0; beacon.lastCarry = 0; teach.done = false; teach.t = 0; F.firstDelivery = false; F.endShown = false; F.saved = false; F.chasing = false; F.chaseT = 0; F.chaseRest = 0; F.bumped = false; F.grabbed = false;
    F.pouch = Object.values(state.friends || {}).some(list => (list || []).some(f => /builder/i.test(f))) ? 5 : 3;
    const x0 = stop.x; pile = new THREE.Vector3(x0 - 9, 0, 0);
    const N = 15; bagSets = BAG_SETS; const total = Math.max(15, Math.round(stop.sets / BAG_SETS)); F.total = total;
    // the pile: rings of bags
    let i = 0; for (let ring = 0; i < N; ring++) { const count = ring === 0 ? 1 : ring * 6; for (let k = 0; k < count && i < N; k++, i++) {
      const a = k / count * Math.PI * 2, r = ring * .55; const b = makeBag(1); b.position.set(pile.x + Math.cos(a) * r, 0, pile.z + Math.sin(a) * r); b.rotation.y = a; group.add(b);
      bags.push({ mesh: b, state: 'pile', home: b.position.clone(), v: new THREE.Vector3() }); } }
    let R = 0; F.heap = null; F.heapCenter = pile.clone(); F.heapR = 1.2;
    const perDay = Number(stop.boss.gain?.usd_per_day) || 0, bagUSD = ctx.bagUSD || BAG_SETS * 20;
    // (verify) real-time growth is Musk's level only (decision 2c and the plan's table); Bezos and Page grew with no line to say why
    const growCap = perDay > 0 && GROWS.has(stop.id) ? Math.min(20000, Math.ceil(perDay * GROW_ROOM_S / 86400 / bagUSD) + 1) : 0;
    grow = null;
    if (total > N || growCap > 0) { // the rest of his pile, as a heap behind the ring (and the room it grows into while you play)
      const story = storyOn(); let geo, heapMat;
      if (story) { geo = heapSackGeometry(); heapMat = heapSackMaterial(); }   // storybook: the pile's own lathed sack (billionaire.js), vertex-coloured, one draw
      else { const sack = new THREE.SphereGeometry(.22, 8, 6); sack.scale(1, 1.15, 1); sack.translate(0, .24, 0); const neck = new THREE.CylinderGeometry(.06, .1, .12, 6); neck.translate(0, .5, 0);
        geo = mergeGeometries([sack, neck]); heapMat = new THREE.MeshStandardMaterial({ color: 0x9c6a3a, roughness: .95 }); }
      const heap = new THREE.InstancedMesh(geo, heapMat, Math.max(1, total - N + growCap)); heap.castShadow = !(story && lite); heap.receiveShadow = story;
      R = Math.max(1.2, Math.sqrt(Math.max(0, total - N) * .21 / Math.PI) + .6);   // rings .42 m apart radially, a bag every .5 m round each: a full cone holds ~pi*R^2/.21 bags (integrate: was /.42, twice too wide, so the bags only reached a hollow ring wall)
      const cx = pile.x + 14 + R, cz = R + 2.5; const slot = heapSlots(cx, cz, R); let k = 0;
      for (; k < total - N; k++) { if (!slot(heap, k)) break; }
      heap.count = k; heap.computeBoundingSphere(); group.add(heap); F.heap = heap; F.heapCenter = new THREE.Vector3(cx, 0, cz); F.heapR = R; if (k < total - N) console.warn('heap truncated', k, total - N);
      if (story) { heapInk(heap); storyBlob(heap, cx, cz, R + .9, { opacity: .5 }); }   // ink (laptop), and the heap's contact shadow (its child: the shatter hides both)
      if (growCap > 0) grow = { perDay, bagUSD, cap: total - N + growCap, slot };
    }
    // the boss
    boss = bosses2Ready ? makeBoss2(stop.id, { scale: 1.15 }) : makeBoss(stop.id, { scale: 1.2 }); boss.position.set(pile.x - 2, 0, 2.5); group.add(boss); boss.userData.boss.play('idle'); F.anim = 'idle'; _bossPrev.copy(boss.position); _bossVel.set(0, 0, 0);
    label = null;   // (simple pass: no floating name plate; a four-year-old can't read it)
    pileSpot.set(pile.x, 0, pile.z);
    // the two stalls: scenery only (no beacon, ring, meter or sign count); the middle slot holds the jar
    [[STALL_DEFS[0], STALL_AT[0]], [STALL_DEFS[2], STALL_AT[2]]].forEach(([d, at]) => {
      const x = pile.x + at[0], z = pile.z + at[1]; const g = new THREE.Group(); g.position.set(x, 0, z);
      const stall = makeStall(d.id, { name: d.name }); g.add(stall); stall.rotation.y = Math.atan2(pile.x - 6 - x, pile.z - z);   // face the way she comes in, so the camera sees the fronts
      (stall.userData.parts || []).forEach(p => { p.visible = true; }); stall.userData.sign?.userData.setLines?.([d.name]);
      group.add(g); stalls.push({ ...d, group: g });
    });
    // THE JAR on a low stand, its sign toward the camera, and the delivery ring round it (DELIVER_R)
    jarSpot.set(pile.x + JAR_AT[0], 0, pile.z + JAR_AT[1]);
    jarStand = new THREE.Group(); jarStand.position.copy(jarSpot); group.add(jarStand);
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.1, PLINTH_H, 28), new THREE.MeshStandardMaterial({ color: storyOn() ? 0xb7a083 : 0xa8743f, roughness: .9 })); plinth.position.y = PLINTH_H / 2; plinth.castShadow = plinth.receiveShadow = true; jarStand.add(plinth);
    storyDress(plinth); storyBlob(jarStand, 0, 0, 1.45, { opacity: .45 });   // storybook: a stone step with ink, sitting in its own shade
    jar = makeJar(); jar.scale.setScalar(JAR_SCALE); jar.position.y = PLINTH_H; jar.rotation.y = -Math.PI / 2; jarStand.add(jar); jar.userData.setFill?.(0);
    const lot = storyOn() ? paintedRing(DELIVER_R) : new THREE.Mesh(new THREE.RingGeometry(DELIVER_R - .18, DELIVER_R, 48), new THREE.MeshBasicMaterial({ color: 0xf2c230, transparent: true, opacity: .55, depthWrite: false })); lot.rotation.x = -Math.PI / 2; lot.position.y = .03; lot.renderOrder = 2; jarStand.add(lot);
    // the 15 shared things behind the jar, all dark until a bag lands in the jar
    for (let k = 0; k < N; k++) {
      const kind = SHARED_KINDS[k % SHARED_KINDS.length]; let o = null;
      try { o = Props.makeSharedThing?.(kind) || null; } catch (e) { console.warn('makeSharedThing', kind, e); o = null; }
      if (!o || typeof o.userData?.setLit !== 'function') o = storyDress(lampPost());
      fitInto(o, SHARED_H, SHARED_W);
      const a = SHARED_A0 + (k / (N - 1)) * (SHARED_A1 - SHARED_A0);
      o.position.set(jarSpot.x + Math.cos(a) * SHARED_R, 0, jarSpot.z + Math.sin(a) * SHARED_R);
      o.userData.setLit(false); o.userData.kind = kind; group.add(o); shared.push(o);
    }
    city.build(new THREE.Vector3(pile.x - 3, 0, 9), { houses: N, seed: stop.id.length * 7 + 3 });
    place.build(stop.id, pile, { name: displayName(), display_name: stop.boss?.display_name, streetOrigin: new THREE.Vector3(pile.x - 3, 0, 9), heapCenter: F.heap ? F.heapCenter.clone() : null, heapRadius: F.heap ? R : 0 });
    // the gerbil walks in from the road, launcher in hand
    player.position.set(pile.x - 6, 0, 0);
    if (storyOn()) group.add(storyPlaza(pile));   // the lookbook's square: mortar, cobbles, a curb, trodden earth, a few spilled coins
    else { const plaza = new THREE.Mesh(new THREE.CircleGeometry(4.5, 40), new THREE.MeshStandardMaterial({ color: 0xd8c39a, roughness: 1 })); plaza.rotation.x = -Math.PI / 2; plaza.position.set(pile.x, .015, pile.z); plaza.receiveShadow = true; group.add(plaza); }
    // Shadows: the look draws the shadow map on demand. Laptops redraw every frame (storyLook.liveShadows); the iPad at
    // storyLook.shadowHz. With liveShadows off and shadowHz 0, main.js must call storyLook.updateShadows() after fight.start
    // (and approach.start), or the heist keeps the road's shadows. ctx.updateShadows, when main passes it, does that here.
    ctx.updateShadows?.();
  };

  Object.defineProperty(F, 'delivered', { get: () => delivered }); F.need = 15;   // never shown in play (no counts)
  // ---------- the beacon (SIMPLE section 2, the heist rule with hysteresis) ----------
  const pileSpot = new THREE.Vector3();
  const beacon = { t: 0, want: null, carryT: 0, lastCarry: 0 };
  function stepBeacon(dt) {
    const g = guide(); if (!g?.point) return;
    if (beacon.want && !g.target) beacon.want = null;   // main.js cleared it (a mode or look change): point again
    if (looking()) { g.point(null); beacon.want = null; return; }   // main.js's opening look at the pile: no beacon yet
    beacon.t -= dt;
    // carrying: the clock since her last new pickup
    if (P.carrying > beacon.lastCarry) beacon.carryT = 0; else if (P.carrying > 0) beacon.carryT += dt; else beacon.carryT = 0;
    beacon.lastCarry = P.carrying;
    const toJar = P.carrying > 0 && (P.carrying >= F.pouch || beacon.carryT >= CARRY_GO);
    let want;
    if (toJar) want = jarStand;
    else { let best = null, bd = 1e9; for (const b of bags) if (b.state === 'loose' && b.mesh.visible) { const d = b.mesh.position.distanceTo(player.position); if (d < bd) { bd = d; best = b.mesh; } } want = best || pileSpot; }
    if (want === beacon.want) return;
    if (beacon.want && beacon.t > 0) return;   // hysteresis: at most one retarget every 2 s
    const first = !beacon.want; beacon.want = want; beacon.t = BEACON_HOLD;
    g.point(null); g.point(want, want === jarStand ? { delay: first ? 3 : 0, radius: DELIVER_R - 1 } : want === pileSpot ? { delay: first ? 3 : 0, radius: 1.4 } : { delay: 0, radius: .8 });
  }
  // ---------- the one-time A cue (SIMPLE section 5): wordless, once per heist ----------
  const teach = { done: false, t: 0, brick: null, glow: null };
  const touchUI = () => typeof document !== 'undefined' && document.body.classList.contains('touch');
  function startTeach() {
    teach.done = true; teach.t = TEACH_S;
    if (touchUI()) { ctx.canAct?.(true); return; }
    // keyboard and pad: a brick glows softly at her feet
    teach.brick = makeBrick(); teach.brick.scale.multiplyScalar(2.2); group.add(teach.brick);
    teach.glow = new THREE.Mesh(new THREE.CircleGeometry(.55, 32), new THREE.MeshBasicMaterial({ color: 0xf2c230, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
    teach.glow.rotation.x = -Math.PI / 2; teach.glow.renderOrder = 3; group.add(teach.glow);
  }
  function stopTeach() {
    teach.t = 0; if (touchUI()) ctx.canAct?.(false);
    if (teach.brick) { group?.remove(teach.brick); teach.brick = null; }
    if (teach.glow) { group?.remove(teach.glow); teach.glow.geometry.dispose(); teach.glow.material.dispose(); teach.glow = null; }
  }
  function stepTeach(dt, now) {
    // (not in the first 3 s of play: she walks in within 6 m of him, and the cue would come under the go line)
    if (!teach.done && boss && !looking() && F.playSeconds >= 3 && Math.hypot(boss.position.x - player.position.x, boss.position.z - player.position.z) < TEACH_R) startTeach();
    if (teach.t <= 0) return; teach.t -= dt;
    const s = Math.sin(now / 1000 * Math.PI * 2 / 1.6);   // a slow breath, 1.6 s
    if (teach.brick) { const yaw = player.rotation.y; teach.brick.position.set(player.position.x + Math.sin(yaw) * .9, .08, player.position.z + Math.cos(yaw) * .9); teach.brick.rotation.y = now / 1600; }
    if (teach.glow) { teach.glow.position.set(teach.brick.position.x, .03, teach.brick.position.z); teach.glow.material.opacity = Math.min(1, teach.t, TEACH_S - teach.t) * (.35 + .15 * s); }
    if (teach.t <= 0) stopTeach();
  }
  // ---------- the storybook arena (web/lookbook/billionaire.js buildSet), only when the look is on ----------
  // The heap's sack: the pile bags' own lathed profile with lumps, a rope tie and a gold badge, merged with vertex colours,
  // so his heap and the 15 bags in the ring are one kind of bag. Built once, kept for every level (never disposed).
  let heapGeo = null, heapMatS = null;
  function heapSackGeometry() {
    if (heapGeo) return heapGeo;
    const prof = [[0, 0], [.2, .01], [.34, .1], [.38, .26], [.32, .44], [.16, .56], [.1, .6], [.16, .68], [.2, .74], [.12, .76], [0, .76]];
    let sack = new THREE.LatheGeometry(new THREE.SplineCurve(prof.map(([r, y]) => new THREE.Vector2(r, y))).getPoints(lite ? 6 : 10), lite ? 8 : 12);   // ~110 / ~240 triangles a sack: the big heaps hold over a thousand
    const p = sack.attributes.position;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), r = Math.hypot(x, z); if (r < .02 || y > .58) continue;
      const a = Math.atan2(x, z), k = 1 + (.05 * Math.sin(3 * a + y * 9) + .03 * Math.sin(5 * a - y * 6 + 1)) * Math.min(1, y * 8); p.setXYZ(i, x * k, y, z * k); }
    const c = new THREE.Color(), tint = (g0, hex) => { const g = g0.index ? g0.toNonIndexed() : g0; for (const k of Object.keys(g.attributes)) if (k !== 'position') g.deleteAttribute(k);
      g.computeVertexNormals(); c.set(hex); const a = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < a.length; i += 3) { a[i] = c.r; a[i + 1] = c.g; a[i + 2] = c.b; }
      g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g; };
    const parts = [tint(sack, 0xe7cf9c), tint(new THREE.TorusGeometry(.112, .028, 4, lite ? 6 : 10).rotateX(Math.PI / 2).translate(0, .6, 0), 0x9a5a2a),
      tint(new THREE.CircleGeometry(.12, lite ? 8 : 12).rotateX(-.16).translate(0, .3, .39), PAL.yellow)];
    heapGeo = mergeGeometries(parts); heapGeo.scale(.72, .72, .72); heapGeo.computeBoundingSphere(); return heapGeo;
  }
  function heapSackMaterial() { return heapMatS || (heapMatS = toonMat(0xffffff, { vertexColors: true, grain: { amount: .13, scale: 10 } })); }
  // ink on the heap's sacks, sharing its instance matrices (laptop; the iPad keeps one draw). The hull follows heap.count.
  function heapInk(heap) {
    if (lite) return; const before = heap.children.length; storyDress(heap, { inkPx: 1.1 });
    const hull = heap.children.slice(before).find(c => c.userData.ink); if (!hull) return;
    hull.count = heap.count; hull.onBeforeRender = () => { hull.count = heap.count; };
  }
  // the delivery ring, painted: an ink band, a yellow band, cream dashes (the RingGeometry's planar UVs map a centred canvas)
  let ringTex = null, ringMesh = null;
  function paintedRing(R) {
    if (ringMesh) return ringMesh; const r0 = R - .32, r1 = R + .04;
    if (!ringTex) { const n = 1024, cv = document.createElement('canvas'); cv.width = cv.height = n; const g = cv.getContext('2d'), m = n / 2, px = m / r1;
      g.lineCap = 'round'; g.strokeStyle = '#' + PAL.ink.toString(16).padStart(6, '0'); g.lineWidth = (r1 - r0) * px; g.beginPath(); g.arc(m, m, (r0 + r1) / 2 * px, 0, 7); g.stroke();
      g.strokeStyle = '#f2c230'; g.lineWidth = (r1 - r0) * px - 14; g.beginPath(); g.arc(m, m, (r0 + r1) / 2 * px, 0, 7); g.stroke();
      g.strokeStyle = '#fbf0d4'; g.lineWidth = (r1 - r0) * px * .22; for (let i = 0; i < 28; i++) { const a = i / 28 * Math.PI * 2; g.beginPath(); g.arc(m, m, (r0 + r1) / 2 * px, a, a + .09); g.stroke(); }
      ringTex = new THREE.CanvasTexture(cv); ringTex.colorSpace = THREE.SRGBColorSpace; ringTex.anisotropy = 8; }
    const mat = patchMaterial(new THREE.MeshBasicMaterial({ map: ringTex, transparent: true, opacity: .92, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), { fog: 'alpha' });
    ringMesh = new THREE.Mesh(new THREE.RingGeometry(r0, r1, 72), mat); ringMesh.userData.noFit = true; return ringMesh;   // one, kept: each level's stand takes it
  }
  // the square under the pile: grout, cobbles (a hashed, jittered grid thinning to the edge), a curb, a ring of trodden earth,
  // a few coins spilled round the bags. Instanced; built once and kept, each level moves it under its pile.
  const hash = i => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  let plazaG = null;
  // the cobbles as paint (lite): the same hashed, jittered rows thinning to the curb, each stone a rounded blob with a lit
  // upper-left and a shaded lower-right on grout, on the mortar disc's planar UVs (CircleGeometry maps -R..R to 0..1)
  function cobbleMap(Rc, cols) {
    const n = 1024, px = n / (2 * Rc), cv = document.createElement('canvas'); cv.width = cv.height = n; const g = cv.getContext('2d');
    g.fillStyle = '#a8977c'; g.fillRect(0, 0, n, n); const step = .26; let i = 0;
    for (let ix = -Rc; ix <= Rc; ix += step) for (let iz = -Rc; iz <= Rc; iz += step) {
      const id = i++ * 7.13 + ix * 13.7 + iz * 3.1, x = ix + (hash(id) - .5) * step * .35 + ((Math.round(iz / step) & 1) * step * .5), z = iz + (hash(id + 1) - .5) * step * .3;
      const r = Math.hypot(x, z); if (r > Rc - .1 || hash(id + 2) > 1.05 - THREE.MathUtils.smoothstep(r, Rc - 1.8, Rc)) continue;
      const cx = (x + Rc) * px, cy = (Rc - z) * px, rx = step * (.42 + .06 * hash(id + 4)) * px, ry = step * (.38 + .06 * hash(id + 6)) * px, a = hash(id + 3) * Math.PI;
      const c = cols[Math.floor(hash(id + 7) * cols.length)], k = .95 + .1 * hash(id + 8), css = (m, d = 0) => `rgb(${Math.min(255, c.r * 255 * k * m + d) | 0},${Math.min(255, c.g * 255 * k * m + d) | 0},${Math.min(255, c.b * 255 * k * m + d) | 0})`;
      g.fillStyle = css(.78); g.beginPath(); g.ellipse(cx + rx * .12, cy + ry * .14, rx, ry, a, 0, 7); g.fill();
      g.fillStyle = css(1); g.beginPath(); g.ellipse(cx, cy, rx * .92, ry * .9, a, 0, 7); g.fill();
      g.fillStyle = css(1.06, 8); g.beginPath(); g.ellipse(cx - rx * .22, cy - ry * .24, rx * .45, ry * .38, a, 0, 7); g.fill();
    }
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; return t;
  }
  function storyPlaza(c) {
    if (plazaG) { plazaG.position.set(c.x, 0, c.z); return plazaG; }
    const g = plazaG = new THREE.Group(); g.position.set(c.x, 0, c.z); const Rc = 4.5;
    // trodden earth: the lookbook's path dirt (mottled light and dark in the vertex colours), feathered into the grass over its
    // outer metre with a ragged edge, a few tufts where it gives out (playtest 11/24: a flat orange disc read as a cut-out)
    { const RO = Rc + 1.6, seg = lite ? 72 : 128, rings = lite ? 8 : 14, geo = new THREE.RingGeometry(Rc - .1, RO, seg, rings).rotateX(-Math.PI / 2);
      const P = geo.attributes.position, col = new Float32Array(P.count * 4), lo = new THREE.Color(0x957f66), hi = new THREE.Color(0xc2ad8e), cc = new THREE.Color();
      const wob = a => .32 * Math.sin(a * 5 + 1.1) + .18 * Math.sin(a * 11 + 2.3) + .1 * Math.sin(a * 23 + .4);
      for (let i = 0; i < P.count; i++) { const x = P.getX(i), z = P.getZ(i), r = Math.hypot(x, z), a = Math.atan2(z, x);
        const m = .5 + .25 * Math.sin(x * 1.7 + z * .6) * Math.sin(z * 1.3 - x * .4) + .25 * Math.sin(x * 4.1 + z * 3.3 + 1.7) * .6;
        cc.copy(lo).lerp(hi, THREE.MathUtils.clamp(m, 0, 1)); const edge = THREE.MathUtils.smoothstep(r, Rc + .25 + wob(a) * .5, RO - .15 + wob(a) * .2);
        cc.multiplyScalar(1 - .1 * edge); col.set([cc.r, cc.g, cc.b, 1 - edge], i * 4); }
      geo.setAttribute('color', new THREE.BufferAttribute(col, 4));
      const earth = new THREE.Mesh(geo, toonMat(0xffffff, { vertexColors: true, transparent: true, depthWrite: false, grain: { amount: .1, scale: 1.6 } }));
      earth.position.y = .008; earth.receiveShadow = true; earth.renderOrder = 1; g.add(earth);
      // tufts round the feathered rim: three-blade clumps, one instanced mesh
      const NT = lite ? 22 : 48, blade = (a, lean, h) => new THREE.ConeGeometry(.05, h, 3, 1).translate(0, h / 2, 0).rotateZ(lean).rotateY(a);
      const parts = [blade(0, .35, .22), blade(2.1, .4, .17), blade(4.2, .3, .19), blade(1, .1, .24)].map(b => b.toNonIndexed()), tg = mergeGeometries(parts); parts.forEach(b => b.dispose());
      const tf = new THREE.InstancedMesh(tg, toonMat(0x7fb45a, { grain: false }), NT), tm = new THREE.Matrix4(), tq = new THREE.Quaternion(), ts = new THREE.Vector3(), tp = new THREE.Vector3(), tc = new THREE.Color(), up = new THREE.Vector3(0, 1, 0);
      for (let i = 0; i < NT; i++) { const a = (i + hash(i * 2.7) * .8) / NT * Math.PI * 2, r = Rc + .9 + wob(a) * .35 + hash(i * 5.3) * .6, k = .8 + hash(i * 1.9) * .6;
        if (Math.abs(Math.sin(a) * r) < 2.4) { tf.setMatrixAt(i, tm.makeScale(0, 0, 0)); continue; }   // none on the road in and out (Trump's carpet, the lanes)
        tm.compose(tp.set(Math.cos(a) * r, 0, Math.sin(a) * r), tq.setFromAxisAngle(up, hash(i * 3.1) * 6.28), ts.set(k, k * (.8 + hash(i * 7.7) * .5), k)); tf.setMatrixAt(i, tm);
        tf.setColorAt(i, tc.set(0x7fb45a).offsetHSL((hash(i * 4.1) - .5) * .03, 0, (hash(i * 8.3) - .5) * .08)); }
      tf.receiveShadow = true; g.add(tf); }
    const cobCols = [0xcdbb9c, 0xc4b194, 0xd5c4a6, 0xbfae92, 0xcfbb98].map(h => new THREE.Color(h));
    // the iPad paints the cobbles into the mortar's map (mipmapped, so they soften with distance instead of crawling: the
    // instanced half-spheres moiréd there with no MSAA to hide it); the laptop keeps them as stones
    const mortarMap = lite ? cobbleMap(Rc, cobCols) : null;
    const mortar = new THREE.Mesh(new THREE.CircleGeometry(Rc, 64).rotateX(-Math.PI / 2), toonMat(mortarMap ? 0xffffff : 0xa8977c, { map: mortarMap, grain: { amount: mortarMap ? .05 : .12, scale: 2 } }));
    mortar.position.y = .014; mortar.receiveShadow = true; g.add(mortar);
    if (!lite) {
    const step = .26, cobGeo = new THREE.SphereGeometry(1, lite ? 7 : 10, lite ? 3 : 4, 0, Math.PI * 2, 0, Math.PI / 2);
    const cols = cobCols;
    const N = Math.ceil((2 * Rc / step) ** 2), cob = new THREE.InstancedMesh(cobGeo, toonMat(0xffffff, { grain: { amount: .12, scale: 4 } }), N);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0), cc = new THREE.Color(); let n = 0;
    for (let ix = -Rc; ix <= Rc; ix += step) for (let iz = -Rc; iz <= Rc; iz += step) {
      const id = n * 7.13 + ix * 13.7 + iz * 3.1, x = ix + (hash(id) - .5) * step * .35 + ((Math.round(iz / step) & 1) * step * .5), z = iz + (hash(id + 1) - .5) * step * .3;
      const r = Math.hypot(x, z); if (r > Rc - .1 || hash(id + 2) > 1.05 - THREE.MathUtils.smoothstep(r, Rc - 1.8, Rc)) continue; if (n >= N) break;
      ps.set(x, .014, z); q.setFromAxisAngle(Y, hash(id + 3) * Math.PI); sc.set(step * (.42 + .06 * hash(id + 4)), .018 + .014 * hash(id + 5), step * (.38 + .06 * hash(id + 6)));
      m4.compose(ps, q, sc); cob.setMatrixAt(n, m4); cob.setColorAt(n, cc.copy(cols[Math.floor(hash(id + 7) * cols.length)]).multiplyScalar(.95 + .1 * hash(id + 8))); n++;
    }
    cob.count = n; cob.receiveShadow = true; g.add(cob);
    }
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);
    // the curb: a ring of dressed stones, ink-outlined (one hull for the lot)
    const NK = lite ? 40 : 56, curb = new THREE.InstancedMesh(new THREE.BoxGeometry(.5, .14, .26), toonMat(0xffffff, { grain: { amount: .1, scale: 3 } }), NK);
    const kc = [0xd4bf98, 0xc4ad86, 0xb9a27e].map(h => new THREE.Color(h));
    for (let i = 0; i < NK; i++) { const a = i / NK * Math.PI * 2; ps.set(Math.sin(a) * (Rc + .02), .07, Math.cos(a) * (Rc + .02)); q.setFromAxisAngle(Y, a + Math.PI / 2 + (hash(i) - .5) * .1);
      m4.compose(ps, q, sc.set(1, 1, 1)); curb.setMatrixAt(i, m4); curb.setColorAt(i, kc[i % 3]); }
    curb.receiveShadow = true; curb.castShadow = !lite; g.add(curb); storyDress(curb);
    // spilled coins: flat on the stones between the bags and the curb, a few on their edge
    const NC = lite ? 14 : 34, coins = new THREE.InstancedMesh(new THREE.CylinderGeometry(.09, .09, .024, lite ? 10 : 16), toonMat(PAL.yellow, { grain: false, emissive: 0x3a2200 }), NC);
    for (let i = 0; i < NC; i++) { const a = hash(i * 3.3 + 1) * Math.PI * 2, r = 2.3 + hash(i * 5.1 + 2) * 1.9, edge = hash(i * 9.7) > .85;
      ps.set(Math.cos(a) * r, edge ? .09 : .03, Math.sin(a) * r); q.setFromEuler(new THREE.Euler(edge ? Math.PI / 2 : (hash(i) - .5) * .2, hash(i * 4.4) * Math.PI, 0));
      m4.compose(ps, q, sc.set(1, 1, 1)); coins.setMatrixAt(i, m4); }
    coins.castShadow = !lite; g.add(coins); storyDress(coins, { inkPx: .8 });
    return g;
  }
  // the fallback shared thing: a lamp post whose bulb glows when lit
  function lampPost() {
    const g = new THREE.Group(); const pole = new THREE.Mesh(new THREE.CylinderGeometry(.05, .07, 1.25, 8), new THREE.MeshStandardMaterial({ color: 0x3b2516, roughness: .6 })); pole.position.y = .625; g.add(pole);
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(.14, .17, .1, 10), pole.material); foot.position.y = .05; g.add(foot);
    const bulbM = new THREE.MeshStandardMaterial({ color: 0x6e675c, emissive: 0xffd36a, emissiveIntensity: 0, roughness: .4 });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(.17, 16, 12), bulbM); bulb.position.y = 1.38; g.add(bulb);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(.2, .12, 12), pole.material); cap.position.y = 1.58; g.add(cap);
    g.userData.setLit = on => { bulbM.emissiveIntensity = on ? 1.8 : 0; bulbM.color.setHex(on ? 0xfff2c0 : 0x6e675c); };
    return g;
  }
  // scale an object so it fits inside h tall and w wide (feet stay on the ground)
  function fitInto(o, h, w) {
    const b = new THREE.Box3().setFromObject(o); if (b.isEmpty()) return; const sz = b.getSize(_a);
    const k = Math.min(h / Math.max(.01, sz.y), w / Math.max(.01, Math.max(sz.x, sz.z))); if (isFinite(k) && k > 0) o.scale.multiplyScalar(k);
  }
  function setCheeks(p) { const n = p.carrying; p.group?.userData.cheeks?.forEach(c => { c.visible = n > 0; c.scale.setScalar(.6 + n * (F.pouch === 5 ? .22 : .35)); }); }
  function emptyCheeks(p) { p.carrying = 0; p.carried.length = 0; p.grabT = 0; p.deliverT = 0; setCheeks(p); }
  // the first grab of the heist: with Mr. Nib freed (five-bag cheeks), his one line, once a session
  function firstGrab() {
    if (P.carrying !== 1 || F.grabbed) return; F.grabbed = true;
    if (F.pouch === 5 && !pouchTold) { pouchTold = true; ctx.play?.('pouch5b', 'Mr. Nib made your cheeks bigger!'); }
  }
  F.fire = () => {
    if (!F.active || F.done) return;
    const p = P, me = player;
    if (performance.now() - (p.lastShot || 0) < 250) return; p.lastShot = F.lastShot = performance.now(); sfx?.play('fire');
    const m = makeBrick(); m.position.copy(me.position); m.position.y += .6; m.rotation.y = me.rotation.y; group.add(m);
    const v = new THREE.Vector3(); const bd = boss.position.distanceTo(me.position);
    if (bd < AIM_R) {   // solve the arc to where he will be: lead by his current velocity, once
      let vh = THREE.MathUtils.clamp(bd * VH_PER_M, VH_MIN, VH_MAX), T = bd / vh;
      _a.copy(boss.position).addScaledVector(_bossVel, T); _a.y = 1.0; _a.sub(m.position); const dy = _a.y; _a.y = 0;
      const D = _a.length(); vh = THREE.MathUtils.clamp(D * VH_PER_M, VH_MIN, VH_MAX); T = Math.max(.05, D / vh);
      if (D > .01) _a.multiplyScalar(vh / D); v.set(_a.x, (dy + .5 * GRAV * T * T) / T, _a.z);
    } else v.set(Math.sin(me.rotation.y) * FREE_V, FREE_VY, Math.cos(me.rotation.y) * FREE_V);
    const spin = new THREE.Vector3(6 + Math.random() * 6, (Math.random() - .5) * 8, (Math.random() - .5) * 4);
    bricks.push({ mesh: m, v, spin, t: 0, bounced: false, from: me });
  };

  // Drop the bags he is carrying: they fall loose around him, grabbable.
  function dropBossBags() {
    for (const b of bossBags) { b.state = 'loose'; b.mesh.position.y = Math.max(b.mesh.position.y, 1.5);
      const a = Math.random() * Math.PI * 2; b.v.set(Math.cos(a) * 3, 3, Math.sin(a) * 3); }
    bossBags.length = 0;
  }
  // The dizzy state: a brick hit (extends a running stun a little, capped) or a right trick-card answer (long). One path.
  function stun(kind) {
    const fresh = stunned <= 0;
    if (kind === 'trick') stunned = Math.max(stunned, STUN_TRICK);
    else stunned = fresh ? Math.max(stunned, STUN_HIT) : Math.max(stunned, Math.min(STUN_CAP, stunned + STUN_ADD));
    recoverT = 0; boss.position.y = 0; dropBossBags();
    if (fresh) dizzyVoiced = false;
    if (!dizzyVoiced) { dizzyVoiced = true; ctx.play?.('v_dizzy'); }
    if (kind !== 'trick') F.bonked = true;
  }

  function popBag(b, from) {
    b.state = 'loose'; popCount++; const away = b.mesh.position.clone().sub(from).setY(0).normalize(); if (away.length() < .1) away.set(-1, 0, 0);
    b.v.copy(away.multiplyScalar(3.5)).add(new THREE.Vector3((Math.random() - .5) * 2, 3.5, (Math.random() - .5) * 2));
  }

  // (the mid-fight trick card is gone: the gate's card is the only one, approach.js)

  // his heap's slots, in the cone's own layer rule: rings .5 m apart round the axis, layers .42 m in and .36 m up, bottom first.
  // When the cone is full the next bag starts a new shell one layer-step wider, so a growing heap gets wider and taller.
  function heapSlots(cx, cz, R0) {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
    let Rs = R0, layer = 0, i = 0, count = Math.max(1, Math.floor(R0 * 2 * Math.PI / .5));
    return (heap, k) => {
      if (k >= heap.instanceMatrix.count) return false;
      while (i >= count) { layer++; i = 0; let r = Rs - layer * .42; if (r < .5) { Rs += .42; layer = 0; r = Rs; } count = Math.max(1, Math.floor(r * 2 * Math.PI / .5)); }
      const r = Rs - layer * .42, a = i / count * Math.PI * 2 + layer * .3, rr = r - Math.random() * .3; i++;
      v.set(cx + Math.cos(a) * rr, layer * .36, cz + Math.sin(a) * rr); q.setFromAxisAngle(up, a); m.compose(v, q, sc); heap.setMatrixAt(k, m); return true;
    };
  }
  // real-time growth: only while play is live (no Look shot, no card)
  function stepGrow(dt) {
    if (looking() || ctx.asking?.()) return;
    F.playSeconds += dt;
    if (!grow) return;
    F.grownUSD += grow.perDay / 86400 * dt; F.grown = F.grownUSD / grow.bagUSD;
    const heap = F.heap; if (!heap) return;
    const want = Math.min(grow.cap, F.total - 15 + Math.floor(F.grown)); let added = false;
    while (heap.count < want && grow.slot(heap, heap.count)) { heap.count++; added = true; }
    if (added) { heap.instanceMatrix.needsUpdate = true; heap.computeBoundingSphere(); }
  }
  // the Musk level's one growth line, in teacher-pay words (no numbers above ten)
  function growthLine() {
    const t = (ctx.ordinary || ctx.data?.ordinary || []).find?.(o => o.id === 'teacher') || {};
    const usd = Number(t.usd) || 72030, life = Number(t.life_years) || 40;
    const years = (F.grownUSD || 0) / usd, f = years / life; let what;
    if (years < 1 / 12) what = "a few weeks of a teacher's pay";              // honest for a very short game (skips, tests)
    else if (years < .4) what = "a few months of a teacher's pay";
    else if (years < .75) what = "almost a year of a teacher's pay";
    else if (years < 9.5) { const n = Math.round(years); what = n === 1 ? "about one year of a teacher's pay" : `about ${NUMW[n]} years of a teacher's pay`; }
    else if (f < .4) what = "about a quarter of a teacher's whole life of teaching";
    else if (f < .65) what = "about half of a teacher's whole life of teaching";
    else if (f < .9) what = "almost all of a teacher's whole life of teaching";
    else if (f < 1.15) what = "about all of a teacher's whole life of teaching";
    else { const n = Math.round(f); what = n >= 2 && n <= 10 ? `about ${NUMW[n]} teachers' whole lives of teaching` : n > 10 ? "more than ten teachers' whole lives of teaching" : "more than all of a teacher's whole life of teaching"; }
    return `While you played, his pile grew by ${what}.`;
  }

  // the 15th bag: carrying stops, the camera pulls back, "Look how much he still has."
  function reachFifteen() {
    if (F.done) return;
    F.done = true; cin = true; stunned = 999; dropBossBags(); ctx.onFinish?.(); guide()?.point?.(null); stopTeach();
    // clear the voice queue first, then the one win sting of the payoff chain
    Narr.stopNarration?.(); Speech.hush?.(); sfx?.play('win');
    if (F.stop?.id === 'musk') ctx.note?.('musk-growth', `<p>${growthLine()}</p>`);   // the heap grew silently while she played; the line is for grown-ups
    pull = { t: 0, said: false, next: PULL_S + PULL_HOLD, pos0: new THREE.Vector3(), look0: new THREE.Vector3(), pos1: new THREE.Vector3(), look1: new THREE.Vector3() };
    pull.pos0.copy(player.position).add(_a.set(-6.5, 3.4, 0)); pull.look0.copy(player.position).add(_a.set(4, .8, 0));
    // the end shot: one sphere round the jar, the shared arc, the pile and his whole heap, seen from behind and above
    const box = new THREE.Box3(); const add = (c, r, h = r) => { box.expandByPoint(_b.set(c.x - r, 0, c.z - r)); box.expandByPoint(_b.set(c.x + r, h, c.z + r)); };
    add(jarSpot, SHARED_R + .6, 2.6); add(pile, 1.6, 3);
    if (F.heap) { const hh = F.heapR / .42 * .36 + .6; add(F.heapCenter, F.heapR + .3, hh); }
    const sph = box.getBoundingSphere(new THREE.Sphere()); const pitch = (F.total || 0) > F.need ? .5 : .85, yaw = .3, d = sph.radius / Math.sin(THREE.MathUtils.degToRad(58) / 2) * .82;   // (integrate) no heap left (Trump): the small sphere put the camera among his gold lamps, so it looks down over them
    const dir = _c.set(Math.cos(pitch) * Math.cos(yaw), -Math.sin(pitch), Math.cos(pitch) * Math.sin(yaw));
    pull.look1.copy(sph.center); pull.look1.y = Math.max(.5, sph.center.y * .6); pull.pos1.copy(pull.look1).addScaledVector(dir, -d);
  }
  function stepPull(dt, now) {
    pull.t += dt;
    for (const b of bags) if (b.state === 'loose' || b.state === 'boss' || b.state === 'pile') {   // anything still loose fades out
      const k = Math.max(0, b.mesh.scale.x - dt * 1.5); b.mesh.scale.setScalar(k); if (k <= 0) { b.mesh.visible = false; b.state = 'gone'; } }
    if (!pull.said && pull.t > .8) { pull.said = true; if (F.stop?.id === 'trump') ctx.play?.('pull5_all', ALL_LINE); }   // the others: silent, the pull-back shows it
    boss?.userData.boss?.update(dt); city.update(dt, now); place.update(dt, now);
    if (pull.t >= pull.next) startTakedown();
  }
  F.growthLine = growthLine;
  // then the takedown and the shatter as before, and on to the Long Road with no card
  function startTakedown() {
    pull = null; const stop = F.stop;
    takedown.start(takedownFor(stop.id), boss, pile.clone(), { facing: 0, onDone: () => { if (F.aborted) return;
      shatter.start({ heap: null, center: pile.clone(), radius: 1.1, count: 0, restoreHeap: true, roadDir: new THREE.Vector3(-1, 0, 0), player, bagSets: BAG_SETS,
        onDone: () => finishLevel() });
      const run = F.runN = (F.runN || 0) + 1;   // "Legos for everybody!" as the river starts (a skip or an abort cancels it)
      setTimeout(() => { if (F.runN === run && shatter.active && !F.aborted) { if (Narr.narrate) Narr.narrate('Legos for everybody!'); else ctx.say?.('Legos for everybody!'); } }, 2200); } });
  }
  function finishLevel() {
    if (F.aborted || F.ended || !F.active) return; F.ended = true; cin = false; pull = null;
    const stop = F.stop; const total = delivered * bagSets;
    if (!F.saved) { F.saved = true; state.beaten = state.beaten || {}; state.beaten[stop.id] = { ...(state.beaten[stop.id] || {}), bags: delivered, sets: total, on: new Date().toISOString().slice(0, 10), ending: 'jar' }; state.returned = (state.returned || 0) + total; save(state); }
    F.end();
  }
  F.skipCinematic = () => { if (!cin) return; if (pull) { finishLevel(); return; } if (takedown.active) takedown.skip(); if (shatter.active) shatter.skip(); if (cin) finishLevel(); };
  F.cameraTarget = () => {
    if (!F.active || !pull || takedown.active || shatter.active) return null;
    const k = THREE.MathUtils.smoothstep(Math.min(1, pull.t / PULL_S), 0, 1);
    return { pos: _camP.lerpVectors(pull.pos0, pull.pos1, k), look: _camL.lerpVectors(pull.look0, pull.look1, k) };
  };
  F.cameraBoxes = () => {
    if (!F.active || !group) return [];
    const out = []; for (const st of stalls || []) out.push(new THREE.Box3().setFromObject(st.group));
    if (jarStand) out.push(new THREE.Box3().setFromObject(jarStand));
    const fb = place.facadeBox?.() ?? place.cameraBoxes?.() ?? null; if (Array.isArray(fb)) out.push(...fb.filter(b => b?.isBox3)); else if (fb?.isBox3) out.push(fb);
    return out;
  };
  Object.defineProperty(F, 'focus', { get: () => {
    if (!F.active || F.done || !pile) return null;
    if (P.carrying > 0) return { x: jarSpot.x, z: jarSpot.z };
    return { x: pile.x, z: pile.z };
  } });

  F.end = () => { F.active = false; cin = false; pull = null; stopTeach(); guide()?.point?.(null); shatter.dispose(); scene.remove(group); freeLabel(); jar?.userData.dispose?.(); jar = null; city.dispose(); place.dispose(); emptyCheeks(P); ctx.onEnd?.(F.stop, { grown: F.grown || 0, grownUSD: F.grownUSD || 0, playSeconds: F.playSeconds || 0 }); };
  F.abort = () => { if (!F.active) return; F.aborted = true; cin = false; pull = null; stopTeach(); guide()?.point?.(null); if (takedown.active) takedown.skip(); if (shatter.active) shatter.skip(); shatter.dispose(); F.aborted = false; F.active = false; scene.remove(group); freeLabel(); jar?.userData.dispose?.(); jar = null; city.dispose(); place.dispose(); emptyCheeks(P); };
  // fill the jar to 15 and light everything; the next update reaches 15 (the pull-back)
  F.debugWin = () => { if (!F.active || F.done) return; for (const b of bags) if (b.state !== 'delivered') { b.state = 'delivered'; b.mesh.visible = false; }
    emptyCheeks(P); delivered = F.need; jar?.userData.setFill?.(1); for (const o of shared) o.userData.setLit?.(true); city.setProgress(delivered); };

  // (verify) the jar's stand and the two stalls step out of the picture while they stand between the camera and who it is
  // watching (Molly in play, the boss in the takedown); the boss himself is never hidden
  const _oc = new THREE.Vector3(), _ot = new THREE.Vector3(), _op = new THREE.Vector3();
  function clearSightline() {
    const cam = ctx.camera; if (!cam || !group) return; const target = takedown.active || shatter.active || pull ? boss : player; if (!target) return;
    _oc.copy(cam.position); target.getWorldPosition(_ot); _ot.y += 1.0; const L = _ot.distanceTo(_oc);
    const test = (obj, r) => { if (!obj) return; obj.getWorldPosition(_op); _op.y = Math.min(Math.max(_op.y + 1, Math.min(_oc.y, _ot.y)), Math.max(_oc.y, _ot.y));
      const k = THREE.MathUtils.clamp(_op.clone().sub(_oc).dot(_ot.clone().sub(_oc)) / Math.max(1e-6, L * L), 0, 1); const d = _op.distanceTo(_oc.clone().lerp(_ot, k));
      obj.visible = !(k > .02 && k < .92 && d < r); };
    test(jarStand, 1.5); for (const st of stalls || []) test(st.group, 2.2);
  }
  F.update = (dt, now) => {
    clearSightline();
    if (takedown.active) { takedown.update(dt); city.update(dt, now); place.update(dt, now); return; }
    if (shatter.active) { shatter.update(dt); city.update(dt, now); place.update(dt, now); return; }
    if (F.active && pull) { stepPull(dt, now); return; }
    if (!F.active || F.done) return;
    if (delivered >= F.need) { reachFifteen(); return; }
    if (F.introPending && !looking()) F.introPending = false;   // (the go line, heist5_go, is main.js's; no toast here)
    // the arena's edge: a soft push back, no voice
    { const pp = player.position, k = Math.min(1, dt * 12), xMin = pile.x - 16, xMax = Math.max(pile.x + 12, F.heapCenter.x + F.heapR + 4);
      if (pp.z > ARENA_Z) pp.z -= (pp.z - ARENA_Z) * k; else if (pp.z < -ARENA_Z) pp.z -= (pp.z + ARENA_Z) * k;
      if (pp.x < xMin) pp.x += (xMin - pp.x) * k; else if (pp.x > xMax) pp.x -= (pp.x - xMax) * k; }
    // bricks: fly, spin, bonk the boss, knock pile bags loose, bounce once on the ground
    _c.copy(boss.position); _c.y = 1.0;
    for (let i = bricks.length - 1; i >= 0; i--) { const br = bricks[i], p = br.mesh.position;
      br.t += dt; br.v.y -= GRAV * dt; p.addScaledVector(br.v, dt);
      br.mesh.rotation.x += br.spin.x * dt; br.mesh.rotation.y += br.spin.y * dt; br.mesh.rotation.z += br.spin.z * dt;
      let gone = br.t > BRICK_LIFE;
      if (!gone && !br.bounced && p.distanceTo(_c) < 1.3) { gone = true; sfx?.play('bonk'); stun('hit');   // no shake, no burst: the bonk, the dizzy stars, v_dizzy
        _a.copy(boss.position).sub(br.from.position).setY(0); if (_a.lengthSq() > 1e-4) { _a.normalize().multiplyScalar(3); boss.userData.push = (boss.userData.push || new THREE.Vector3()).copy(_a); } }
      if (!gone) for (const b of bags) if (b.state === 'pile') { const bp = b.mesh.position, dx = p.x - bp.x, dz = p.z - bp.z;
        if (p.y < .9 && dx * dx + dz * dz < .36) { popBag(b, pile); gone = true; break; } }
      if (!gone && p.y < 0) {
        if (br.bounced) gone = true;
        else { br.bounced = true; p.y = 0; br.v.y = Math.abs(br.v.y) * .35; br.v.x *= .45; br.v.z *= .45; br.spin.multiplyScalar(.5);
          // landing in the pile still knocks the nearest bag loose
          let near = null, nd = 1.0; for (const b of bags) if (b.state === 'pile') { const d = Math.hypot(p.x - b.mesh.position.x, p.z - b.mesh.position.z); if (d < nd) { nd = d; near = b; } }
          if (near) { popBag(near, pile); gone = true; } }
      }
      if (gone) { group.remove(br.mesh); bricks[i] = bricks[bricks.length - 1]; bricks.pop(); } }
    // loose bags: she hoovers up the ones at her feet
    for (const b of bags) if (b.state === 'loose') { b.v.y -= 9.8 * dt; b.mesh.position.addScaledVector(b.v, dt);
      if (b.mesh.position.y < 0) { b.mesh.position.y = 0; b.v.y = -b.v.y * .3; b.v.x *= .6; b.v.z *= .6; if (b.v.length() < .3) b.v.set(0, 0, 0); }
      { const p = P, pos = p.group.position, dp = b.mesh.position.distanceTo(pos); if (p.carrying < F.pouch && dp < MAGNET_R && dp > .5 && b.v.length() < .5) b.mesh.position.lerp(_b.copy(pos).setY(b.mesh.position.y), Math.min(1, dt * 6));
        if (p.carrying < F.pouch && dp < PICKUP_R && b.mesh.position.y < 1.2) { b.state = 'carried'; b.mesh.visible = false; p.carried.push(b); p.carrying = p.carried.length; setCheeks(p); sfx?.play('grab'); firstGrab(); } } }
    {
      const p = P, pos = p.group.position;
      // grab from the pile by touching it
      p.grabT = (p.grabT || 0) - dt; if (p.carrying < F.pouch && p.grabT <= 0) { let near = null, nd = GRAB_R; for (const b of bags) if (b.state === 'pile') { const d = b.mesh.position.distanceTo(pos); if (d < nd) { nd = d; near = b; } }
        if (near) { near.state = 'carried'; near.mesh.visible = false; p.carried.push(near); p.carrying = p.carried.length; p.grabT = .3; setCheeks(p); sfx?.play('grab'); firstGrab(); } }   // no burst on a grab
      // deliver: one bag into the jar every .25 s inside the ring; each lights the next shared thing
      p.deliverT = (p.deliverT || 0) - dt;
      if (p.carrying > 0 && p.deliverT <= 0 && delivered < F.need && Math.hypot(jarSpot.x - pos.x, jarSpot.z - pos.z) < DELIVER_R) {
        const b = p.carried.pop(); p.carrying = p.carried.length; b.state = 'delivered'; b.mesh.visible = false; delivered++; F.firstDelivery = true; p.deliverT = .25; setCheeks(p);
        jar?.userData.setFill?.(delivered / F.need);
        const o = shared[delivered - 1]; if (o) o.userData.setLit?.(true);   // no bursts: the jar fills and the thing lights
        city.setProgress(delivered);
        if (p.carrying === 0) sfx?.play('chord');   // one warm chord per trip, when her cheeks empty
      }
    }
    stepBeacon(dt); stepTeach(dt, now);
    stepGrow(dt);
    // the boss
    const B = boss.userData.boss; const act = n => { if (F.anim !== n) { F.anim = n; B.play(n); } };
    if (boss.userData.push) { boss.position.addScaledVector(boss.userData.push, dt); boss.userData.push.multiplyScalar(Math.max(0, 1 - dt * 5)); if (boss.userData.push.length() < .2) boss.userData.push = null; }
    if (stunned > 0) { stunned -= dt; act('dizzy'); if (stunned <= 0) { recoverT = RECOVER; act('idle'); } }
    else if (recoverT > 0) { recoverT -= dt; act('idle'); }
    else {
      boss.position.y = 0; let target = null, bd = 1e9;
      if (bossBags.length >= BOSS_CARRY) target = pile;
      else for (const b of bags) if (b.state === 'loose') { const d = b.mesh.position.distanceTo(boss.position); if (d < bd) { bd = d; target = b.mesh.position; } }
      if (!target && bossBags.length) target = pile;
      // he chases her when she has bags in her cheeks: briefly (3 s, or until she is 6 m away), then he rests
      F.chaseRest = Math.max(0, F.chaseRest - dt); const toPlayer = Math.hypot(player.position.x - boss.position.x, player.position.z - boss.position.z); let chasing = false;
      if (!target && P.carrying > 0 && F.chaseRest <= 0) {
        if (!F.chasing && toPlayer < CHASE_START_M) { F.chasing = true; F.chaseT = 0; F.bumped = false; }
        if (F.chasing) { F.chaseT += dt; if (F.chaseT > CHASE_MAX_S || toPlayer > CHASE_GIVEUP_M) { F.chasing = false; F.chaseRest = CHASE_REST_S; } else { target = player.position; chasing = true; } }
      } else F.chasing = false;
      if (!target) { const a = now / 2500; target = _b.set(pile.x + Math.cos(a) * 4, 0, pile.z + Math.sin(a) * 4); }
      const d = _a.copy(target).sub(boss.position).setY(0); const dist = d.length(); if (dist > .3) { d.normalize(); boss.position.addScaledVector(d, (chasing ? CHASE_V : BOSS_WALK) * dt); boss.rotation.y = Math.atan2(d.x, d.z); if (F.laughT > 0) act('laugh'); else act(chasing ? 'run' : 'walk'); } else act('idle');
      F.laughT = Math.max(0, (F.laughT || 0) - dt);
      // he picks loose bags up and carries them back on his head (a brick makes him drop them)
      for (const b of bags) if (b.state === 'loose' && bossBags.length < BOSS_CARRY && b.mesh.position.distanceTo(boss.position) < 1.0) { b.state = 'boss'; b.v.set(0, 0, 0); bossBags.push(b); }
      if (bossBags.length && Math.hypot(boss.position.x - pile.x, boss.position.z - pile.z) < 1.6) { for (const b of bossBags) { b.state = 'pile'; b.mesh.position.copy(b.home); } bossBags.length = 0; }
      // one bump per chase, 5 s apart, only while he is chasing her, and never next to the jar (she is nearly there)
      const nearStall = Math.hypot(jarSpot.x - player.position.x, jarSpot.z - player.position.z) < BUMP_STALL_SAFE + 1;
      // the bump costs nothing (SIMPLE decision 3): he laughs, she keeps her bags
      if (chasing && !F.bumped && !nearStall && toPlayer < BUMP_R && now - lastDrop > BUMP_COOLDOWN_S * 1000) { lastDrop = now; F.bumped = true; F.chasing = false; F.chaseRest = CHASE_REST_S;
        ctx.play?.('v_laugh'); F.laughT = 1.5; }
    }
    for (let k = 0; k < bossBags.length; k++) { const bp = bossBags[k].mesh.position; bp.copy(boss.position); bp.y = 2.7 + k * .45; }
    if (dt > 0) { _bossVel.subVectors(boss.position, _bossPrev).divideScalar(dt); _bossVel.y = 0; } _bossPrev.copy(boss.position);
    B.update(dt); city.update(dt, now); place.update(dt, now);
    if (delivered >= F.need) reachFifteen();
  };
  return F;
}
