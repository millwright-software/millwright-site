// shatter.js — the giant's heap of money bags gets knocked apart (Eric: "knock their piles apart, and they break apart into
// large blocks and then eventually smaller blocks until everybody can have Legos"). Simple (docs/SIMPLE.md, 11/24): about 7.5 s
// on the clock in two stages, driven only by update(dt) on a timeline (no timers, so it can be pre-rolled or skipped):
//
//   stage 1  burst  0–2.2 s   the heap (hidden at start) bursts (one big burst) into ~48 big blocks, burlap-brown, that warm
//                             softly to Lego colours as they tumble outward and bounce (no white flash)
//   stage 2  river  2.2–7.5 s the blocks pop straight into Lego set boxes (0.3 m, one box = one Lego set; the old 8-cube split
//                             stage is merged away) that stream in a happy river along roadDir past the player toward town,
//                             bobbing, shrinking away once 40 m down the road; one `glint` for the whole stream, no second `win`
//
//   const sh = createShatter({ scene, sfx, spawnBurst });
//   sh.start({ heap, center, radius, count, roadDir, player, onDone, restoreHeap, bagSets, slow });   // world coords
//   count 0 = ring mode (the market's 15 bags round the pile); slow overrides SLOW. "Legos for everybody!" is fight.js's line.
//   each frame: sh.update(dt); const c = sh.cameraTarget(); camera.position.lerp(c.pos, k); camera.lookAt(c.look);
//   sh.active; sh.skip() ends it at once (onDone once); sh.dispose() removes everything.
//
// Instancing only: two InstancedMeshes (big blocks, Lego boxes), Float32Array state, scratch vectors at module scope, nothing
// allocated per frame; the one burst at the start is spawnBurst's (the game's own).
import * as THREE from 'three';
import { legoBoxTexture } from './parts.js';
import { roundedBox } from './props.js';
import { toonMat, inkOutline, lite } from './look/look.js';
import { storyOn, storyMat } from './trail.js';   // the levels' storybook pass: toon, grain, fog, ink (the lookbook's look)

export const TIMELINE = { burst: 0, river: 2.2, end: 7.5 };
const N_BIG = 48, N_BIG_RING = 16, MAX_SMALL = 400, BOX = .3, BAG_SETS = 21.7e6, G = 9.8;
let BURLAP = 0x9c6a3a; const LEGO = [0xd7262c, 0xf2c230, 0x2d6fd3, 0x3b8f4a, 0xf4f4f4, 0xe07a2a];
const FADE_FROM = 34, FADE_AT = 40;              // metres down the road from the heap's centre: boxes shrink between these and are gone past the second
const RIVER_SPEED = 11, RIVER_HALF_WIDTH = 2.4, DEPART_SPREAD = 1.2;
const SLOW = 1;                                    // story seconds per clock second (SIMPLE: about 7.5 s on the clock)
// per-body state, one Float32Array per pool: position, velocity, euler, spin, size, colour index, warm time / depart time, lane, phase
const S = 16, X = 0, Y = 1, Z = 2, VX = 3, VY = 4, VZ = 5, RX = 6, RY = 7, RZ = 8, WX = 9, WY = 10, WZ = 11, SIZE = 12, COL = 13, T0 = 14, LANE = 15;

const _p = new THREE.Vector3(), _v = new THREE.Vector3(), _s = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _c = new THREE.Color(), _c2 = new THREE.Color();
const _side = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _a = new THREE.Vector3(), _b = new THREE.Vector3();
const clamp = THREE.MathUtils.clamp, lerp = THREE.MathUtils.lerp;
const smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const easeOutBack = t => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
const rnd = (a, b) => a + Math.random() * (b - a);
// storybook piece, built once and kept: a softly rounded block
let blockGeo = null;
function storyBlock() { return blockGeo || (blockGeo = roundedBox(1, 1, 1, .1, 3)); }
// ink on an instanced pool: the hull shares its matrices and follows its count
function inkPool(mesh, px, maxWorld = .05) { const h = inkOutline(mesh, { px, maxWorld }); h.frustumCulled = false; mesh.userData.hull = h; return h; }
const syncInk = mesh => { const h = mesh?.userData.hull; if (h) h.count = mesh.count; };   // after every count change

export function createShatter(ctx) {
  const { scene, sfx, spawnBurst } = ctx;
  const Sh = { get active() { return active; }, get done() { return finished; }, get t() { return t; }, start, update, cameraTarget, skip, dispose };
  let active = false, finished = false, t = 0, onDone = null, heap = null, restoreHeap = false;
  const center = new THREE.Vector3(), roadDir = new THREE.Vector3(-1, 0, 0), playerPos = new THREE.Vector3(); let player = null, R = 6, count = 0, bagSets = BAG_SETS, ring = false;
  let big = null, boxes = null, nBig = 0, nBox = 0, bigS = null, boxS = null, sizeK = 1;
  let riverDone = false, slow = SLOW;
  const disposables = []; const D = o => { disposables.push(o); return o; };
  const camPos = new THREE.Vector3(), camLook = new THREE.Vector3(), camA = new THREE.Vector3(), camB = new THREE.Vector3();

  // ---------- start: hide the heap, build the three pools, throw the big blocks ----------
  function start(opts) {
    if (big) dispose(); onDone = opts.onDone || null; heap = opts.heap || null; restoreHeap = !!opts.restoreHeap; active = true; finished = false; t = 0; slow = opts.slow > 0 ? opts.slow : SLOW;
    riverDone = false;
    center.copy(opts.center); R = Math.max(.8, opts.radius || 1.1); count = opts.count || 0; ring = count === 0; bagSets = opts.bagSets || BAG_SETS; player = opts.player || null;
    roadDir.copy(opts.roadDir || _a.set(-1, 0, 0)); roadDir.y = 0; if (roadDir.lengthSq() < 1e-6) roadDir.set(-1, 0, 0); roadDir.normalize(); _side.crossVectors(_up, roadDir).normalize();
    if (player) playerPos.copy(player.position); else playerPos.copy(center).addScaledVector(roadDir, R + 10);
    if (heap) heap.visible = false;
    sizeK = ring ? .8 : clamp(R / 6, 1, 2.5);    // the brief's 1–2 m blocks at the test heap (R 6); bigger heaps (Bezos R≈10, Musk R≈18) throw bigger blocks so the burst still fills the shape
    nBig = ring ? N_BIG_RING : N_BIG; nBox = Math.min(MAX_SMALL, nBig * 8);
    const story = storyOn(); BURLAP = story ? 0xd9bf8a : 0x9c6a3a;   // storybook: the heap's sacks are the pale lookbook bag
    const cube = story ? null : D(new THREE.BoxGeometry(1, 1, 1));
    big = new THREE.InstancedMesh(story ? storyBlock() : cube, D(story ? toonMat(0xffffff, { grain: { amount: .1, scale: 3 } }) : new THREE.MeshStandardMaterial({ roughness: .8 })), nBig); big.castShadow = true; big.frustumCulled = false; scene.add(big);
    let tex = null; try { tex = legoBoxTexture(1); } catch (e) { console.warn('legoBoxTexture', e); }   // a broken painter must not stop the river
    if (!tex) { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'); g.fillStyle = '#d7262c'; g.fillRect(0, 0, 64, 64); g.fillStyle = '#f2c230'; g.fillRect(8, 8, 48, 20); tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; }
    if (!tex.userData?.shared) D(tex); const boxM = new THREE.MeshStandardMaterial({ map: tex, roughness: .6 }); D(boxM);
    boxes = new THREE.InstancedMesh(D(story ? roundedBox(BOX, BOX, BOX, .02, 3) : new THREE.BoxGeometry(BOX, BOX, BOX)), story ? D(storyMat(boxM)) : boxM, nBox); boxes.castShadow = !(story && lite); boxes.frustumCulled = false; boxes.count = 0; boxes.visible = false; scene.add(boxes);
    if (story) { inkPool(big, 3.0, .07); if (!lite) inkPool(boxes, 2.6, .05); }   // the lookbook's ink: the big blocks always, the boxes on the laptop; ~3 px (art director 11/24: at 2 px the line was lost against the grass in the wide shot)
    bigS = new Float32Array(nBig * S); boxS = new Float32Array(nBox * S);
    // the big blocks start inside the heap's cone (or round the ring) and fly out from its axis
    const H = ring ? .6 : R / .42 * .36; const outK = 1 + R / 12;
    for (let i = 0; i < nBig; i++) { const o = i * S, a = i / nBig * Math.PI * 2 + rnd(-.2, .2), y = ring ? .3 : rnd(.2, H * .9), rr = ring ? R : rnd(0, R * (1 - y / H) * .9), size = rnd(1, 2) * sizeK;
      bigS[o + X] = center.x + Math.cos(a) * rr; bigS[o + Y] = Math.max(size / 2, y); bigS[o + Z] = center.z + Math.sin(a) * rr;
      const sp = rnd(2.5, 6.5) * outK; bigS[o + VX] = Math.cos(a) * sp + rnd(-1, 1); bigS[o + VZ] = Math.sin(a) * sp + rnd(-1, 1); bigS[o + VY] = rnd(4, 8) + (ring ? 0 : y * .25);
      bigS[o + RX] = rnd(0, 6.28); bigS[o + RY] = rnd(0, 6.28); bigS[o + RZ] = rnd(0, 6.28); bigS[o + WX] = rnd(-4, 4); bigS[o + WY] = rnd(-4, 4); bigS[o + WZ] = rnd(-4, 4);
      bigS[o + SIZE] = size; bigS[o + COL] = Math.floor(Math.random() * LEGO.length); bigS[o + T0] = rnd(.3, 1.1); bigS[o + LANE] = 0;
      big.setColorAt(i, _c.set(BURLAP)); }
    big.instanceColor.needsUpdate = true; writePool(big, bigS, nBig, 1);
    sfx?.play?.('bonk'); spawnBurst?.(scene, _p.set(center.x, H * .5, center.z), 0xf2c230, 28, { big: true });   // the heap breaking: the one big burst
    return Sh;
  }

  // ---------- physics: gravity, a ground bounce at half the body's height, a little spin ----------
  function fall(buf, n, dt, k) {
    for (let i = 0; i < n; i++) { const o = i * S, h = buf[o + SIZE] * k / 2;
      buf[o + VY] -= G * dt; buf[o + X] += buf[o + VX] * dt; buf[o + Y] += buf[o + VY] * dt; buf[o + Z] += buf[o + VZ] * dt;
      if (buf[o + Y] < h) { buf[o + Y] = h; if (buf[o + VY] < -1) { buf[o + VY] = -buf[o + VY] * .38; buf[o + VX] *= .75; buf[o + VZ] *= .75; buf[o + WX] *= .6; buf[o + WY] *= .6; buf[o + WZ] *= .6; } else { buf[o + VY] = 0; const f = Math.max(0, 1 - dt * 3); buf[o + VX] *= f; buf[o + VZ] *= f; buf[o + WX] *= f; buf[o + WY] *= f; buf[o + WZ] *= f; } }
      buf[o + RX] += buf[o + WX] * dt; buf[o + RY] += buf[o + WY] * dt; buf[o + RZ] += buf[o + WZ] * dt; }
  }
  function writePool(mesh, buf, n, k) {
    for (let i = 0; i < n; i++) { const o = i * S; _p.set(buf[o + X], buf[o + Y], buf[o + Z]); _e.set(buf[o + RX], buf[o + RY], buf[o + RZ]); _q.setFromEuler(_e); _s.setScalar(Math.max(.001, buf[o + SIZE] * k)); _m.compose(_p, _q, _s); mesh.setMatrixAt(i, _m); }
    mesh.instanceMatrix.needsUpdate = true;
  }

  // ---------- stage 2: each big block pops straight into Lego boxes (round its footprint) that stream to town ----------
  function river() {
    riverDone = true; boxes.count = nBox; boxes.visible = true; big.visible = false; big.count = 0; syncInk(boxes); syncInk(big); const yaw = Math.atan2(roadDir.x, roadDir.z);
    const per = Math.max(1, Math.floor(nBox / nBig));
    for (let i = 0; i < nBox; i++) { const o = i * S, b = Math.min(nBig - 1, Math.floor(i / per)) * S, sz = bigS[b + SIZE] * .5; boxS[o + X] = bigS[b + X] + rnd(-sz, sz); boxS[o + Y] = BOX / 2; boxS[o + Z] = bigS[b + Z] + rnd(-sz, sz);
      boxS[o + VX] = boxS[o + VY] = boxS[o + VZ] = 0; boxS[o + RX] = 0; boxS[o + RY] = yaw + rnd(-.3, .3); boxS[o + RZ] = 0; boxS[o + WX] = rnd(0, 6.28); boxS[o + WY] = 0; boxS[o + WZ] = 0;   // WX holds the bob phase
      boxS[o + SIZE] = 1; boxS[o + COL] = bigS[b + COL]; boxS[o + T0] = TIMELINE.river + rnd(0, DEPART_SPREAD); boxS[o + LANE] = rnd(-RIVER_HALF_WIDTH, RIVER_HALF_WIDTH);
    }
    writeBoxes();
    sfx?.play?.('glint');   // one shimmer for the whole stream (no burst, no second win; the line is fight.js's)
  }
  function flowBoxes(dt) {
    const endK = 1 - smooth((t - (TIMELINE.end - .6)) / .6);    // everything still on the road shrinks away in the last .6 s
    for (let i = 0; i < nBox; i++) { const o = i * S; const age = t - boxS[o + T0]; if (age < 0) { boxS[o + SIZE] = 0; continue; }
      _p.set(boxS[o + X] - playerPos.x, 0, boxS[o + Z] - playerPos.z); const lat = _p.dot(_side); const along = (boxS[o + X] - center.x) * roadDir.x + (boxS[o + Z] - center.z) * roadDir.z;
      const go = smooth(age / .8); const sp = RIVER_SPEED * go; const steer = (boxS[o + LANE] - lat) * clamp(go * 3, 0, 2.5);
      boxS[o + X] += (roadDir.x * sp + _side.x * steer) * dt; boxS[o + Z] += (roadDir.z * sp + _side.z * steer) * dt;
      boxS[o + Y] = BOX / 2 + go * Math.abs(Math.sin(t * 7 + boxS[o + WX])) * .35; boxS[o + RZ] = Math.sin(t * 7 + boxS[o + WX]) * .18 * go;
      const pop = age < .5 ? easeOutBack(age / .5) : 1, far = 1 - smooth((along - FADE_FROM) / (FADE_AT - FADE_FROM)); boxS[o + SIZE] = pop * far * endK; }
    writeBoxes();
  }
  function writeBoxes() {
    for (let i = 0; i < nBox; i++) { const o = i * S; _p.set(boxS[o + X], boxS[o + Y], boxS[o + Z]); _e.set(boxS[o + RX], boxS[o + RY], boxS[o + RZ]); _q.setFromEuler(_e); _s.setScalar(Math.max(.001, boxS[o + SIZE])); _m.compose(_p, _q, _s); boxes.setMatrixAt(i, _m); }
    boxes.instanceMatrix.needsUpdate = true;
  }

  // ---------- update ----------
  function update(dt) {
    if (!active || finished) return; dt = Math.min(dt, .05) * slow; t += dt; if (player) playerPos.copy(player.position);
    if (t < TIMELINE.river) {
      fall(bigS, nBig, dt, 1); writePool(big, bigS, nBig, 1);
      // each block warms from burlap to its Lego colour over half a second (no white flash)
      for (let i = 0; i < nBig; i++) { const o = i * S, f = smooth((t - bigS[o + T0]) / .5); big.setColorAt(i, _c.set(BURLAP).lerp(_c2.set(LEGO[bigS[o + COL]]), f)); } big.instanceColor.needsUpdate = true;
    } else {
      if (!riverDone) river(); flowBoxes(dt);
      if (t >= TIMELINE.end) finish();
    }
  }
  function finish() { if (finished) return; finished = true; active = false; if (big) big.visible = false; if (boxes) boxes.visible = false; const cb = onDone; onDone = null; cb?.(); }
  function skip() { if (!active || finished) return; t = Math.max(t, TIMELINE.end); finish(); }

  // ---------- the camera: a wide shot on the heap and the player for the burst, then eased (1.6 s) low along the river; no sway ----------
  function cameraTarget() {
    // shot A: from the side of the road, high and back, on a point between the heap and the player
    camA.copy(center).lerp(playerPos, .35); camB.copy(camA); camB.y += R * .25;
    camA.addScaledVector(_side, R * 2.2 + 8); camA.y += R * .9 + 4; camA.addScaledVector(roadDir, R * .15);
    const u = smooth((t - (TIMELINE.river - .6)) / 1.6);
    if (u > 0) {   // shot B: behind the player, low, looking down the road the boxes run along
      _a.copy(playerPos).addScaledVector(roadDir, -(R * .5 + 7)).addScaledVector(_side, 1.8); _a.y += 3.4;   // (simple pass: 1.8 off the road's middle, was 4.5: a roadside gold tree filled the left third)
      _b.copy(playerPos).addScaledVector(roadDir, 9); _b.y += .6;
      camA.lerp(_a, u); camB.lerp(_b, u); }
    camPos.copy(camA); camLook.copy(camB);
    return { pos: camPos, look: camLook };
  }

  function dispose() {
    for (const m of [big, boxes]) if (m) { scene.remove(m); m.dispose(); for (const c of m.children) if (c.isInstancedMesh) c.dispose(); }
    for (const d of disposables) { d.map?.dispose?.(); d.dispose?.(); } disposables.length = 0;
    if (heap && restoreHeap) heap.visible = true;
    big = boxes = null; bigS = boxS = null; heap = null; player = null; active = false; onDone = null;
  }
  return Sh;
}
