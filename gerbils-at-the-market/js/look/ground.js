// look/ground.js: the game's ground in the storybook look, ported from the lookbook's ground (web/lookbook/ground.js).
// CC0: every line written for this game.
//
// One ground shader over the whole valley: painted grass fields (deep, lush, sun-dried, flat cut-paper patches, flower
// dots in a few drifts), and the road worn into it along a ragged edge: a raised grass lip whose tilted normal the toon
// ramp turns into a lit and a shaded side, a light verge band, a thin ink line, damp dirt inside it, two ruts, a grassy
// ridge down the middle out of town, grit. Grain fades by pixel footprint, so nothing shimmers in the distance. Where
// blades stand (look/grass.js), the ground darkens by the same density and distance fade, so the hand-off from blades
// to painted ground has no line.
//
// The game's road is straight along +x at z = 0 (the game logic's coordinates); only its edge wanders.
//
//   GROUND_GLSL                        shared GLSL: gsRoadD, gsGrass, gsTone (grass.js uses the same functions)
//   groundUniforms({ x0, x1, half, hub, fade })  -> the shared uniforms object (pass to both materials)
//   makeGroundMaterial(uniforms, { cheap })      -> patched MeshToonMaterial for the terrain
//   edgeWob(x, side), roadEdgeZ(x, side, off)    JS twins of the shader's edge, so clutter sits on the edge
//   makeClearMask(uniforms, { w, d, cell })     -> { scan(roots, cx, cz, heightAt, skip) }: no blades on painted floors
//   lumpGeometry(seed, detail, rough)            a closed lumpy stone
//   buildRoadside({ heightAt, x0, x1, half, ok, cheap, chunk }) -> [{ cx, cz, r, levels: [[maxD, Group]] }]
//
// CHEAP (touch, ?lite=1): GS_CHEAP. One grain octave, no flower dots or grit, a third of the pebbles, no ink on them.

import * as THREE from 'three';
import { PAL, patchMaterial, toonMat, toonRamp, inkOutline, blobShadow } from './look.js';

export const edgeWob = (x, side) => .16 * Math.sin(x * 1.37 + side * 2.1) + .09 * Math.sin(x * 3.3 + side * .7 + 1.3) + .05 * Math.sin(x * 7.9 + side * 4.1);
export const roadEdgeZ = (x, side, half, off = 0) => side * (half + edgeWob(x, side) + off);

const GC = {
  gGrass: 0x7dbd62, gGrassDeep: 0x58985a, gGrassDry: 0xa6c870, gTrample: 0xa9bf7c, gLip: 0xc9e08e, gFlower: 0xfff2c8,
  gDirt: 0xb9a68c, gDirtDark: 0x907b64, gDirtLight: 0xcfbfa2, gInk: PAL.ink, gHill: 0x8fb85e,
};

export function groundUniforms({ x0 = -120, x1 = 3800, half = 1.9, hub = null, fade = [10, 19], clear = [] } = {}) {
  const cl = Array.from({ length: 16 }, (_, i) => clear[i] ? new THREE.Vector4(clear[i][0], clear[i][1], clear[i][2], 0) : new THREE.Vector4(1e6, 1e6, 0, 0));
  const mask = new THREE.DataTexture(new Uint8Array(1), 1, 1, THREE.RedFormat); mask.needsUpdate = true;
  const u = {
    gMask: { value: mask },                                   // the painted-floor mask (makeClearMask): no long grass where it is set
    gMaskMap: { value: new THREE.Vector4(1e6, 1e6, 0, 0) },   // its window: x0, z0, 1/width, 1/depth
    gClear: { value: cl },                                    // up to 16 discs (x, z, r) with no long grass: the arenas' plazas
    gRoad: { value: new THREE.Vector4(x0, x1, half, 60) },   // road from x0 to x1, half-width, the grassy ridge starts at w
    gHub: { value: hub ? new THREE.Vector4(hub.x0, hub.x1, hub.z0, hub.z1) : new THREE.Vector4(1e6, -1e6, 1e6, -1e6) },
    gFade: { value: new THREE.Vector2(...fade) },             // blades fade out between these distances from the camera
  };
  for (const k in GC) u[k] = { value: new THREE.Color(GC[k]) };
  return u;
}

// Shared GLSL. Needs look.js's GLSL_COMMON (lbNoise, lbHash) before it, which patchMaterial prepends.
export const GROUND_GLSL = /* glsl */`
uniform vec4 gRoad; uniform vec4 gHub; uniform vec2 gFade; uniform vec4 gClear[16]; uniform sampler2D gMask; uniform vec4 gMaskMap;
uniform vec3 gGrass, gGrassDeep, gGrassDry, gTrample, gLip, gFlower, gDirt, gDirtDark, gDirtLight, gInk, gHill;
float gsEdgeWob(float x, float side) { return .16 * sin(x * 1.37 + side * 2.1) + .09 * sin(x * 3.3 + side * .7 + 1.3) + .05 * sin(x * 7.9 + side * 4.1); }
// distance outside the road's dirt (negative on it), the ragged edge without the fine noise; rounded ends
float gsRoadD(vec2 p) {
  float side = p.y < 0. ? -1. : 1.;
  float d = abs(p.y) - gRoad.z - gsEdgeWob(p.x, side);
  float e = max(gRoad.x - p.x, p.x - gRoad.y);
  vec2 q = vec2(e, d);
  return length(max(q, 0.)) + min(max(q.x, q.y), 0.);
}
float gsHubD(vec2 p) { vec2 q = max(vec2(gHub.x - p.x, gHub.z - p.y), vec2(p.x - gHub.y, p.y - gHub.w)); return max(q.x, q.y); }
// how much long grass grows here, 0..1: a thick verge along the road, clumps in the meadow, none on the dirt or in town
float gsGrass(vec2 p) {
  float rd = gsRoadD(p);
  float n = lbNoise(vec3(p * .45, 5.)), n2 = lbNoise(vec3(p * .09, 2.));
  float d = .3 + .5 * smoothstep(.38, .72, n) * (.6 + .4 * n2);
  d = max(d, 1. - smoothstep(.15, 1.6, rd));                // the verge
  d *= smoothstep(-.02, .5 + .25 * n, rd + (n2 - .5) * .2);  // thinning toward the dirt over half a metre, raggedly: no wall of blades at the lip
  d += (1. - step(0., rd)) * step(.965, lbHash(vec3(floor(p * 3.), 7.))) * .5;   // a few strays in the dirt
  d *= smoothstep(-2., 2., gsHubD(p));
  for (int i = 0; i < 16; i++) { vec4 c = gClear[i]; d *= smoothstep(c.z, c.z + 1.2, distance(p, c.xy)); }
  vec2 mu = (p - gMaskMap.xy) * gMaskMap.zw;   // painted floors, decals and the feet of props (makeClearMask)
  if (mu.x > 0. && mu.x < 1. && mu.y > 0. && mu.y < 1.) d *= 1. - smoothstep(.12, .55, textureLod(gMask, mu, 0.).r);
  return clamp(d, 0., 1.);
}
// the grass colour at p (the blades take it too, so they match the ground): big soft fields of deep and dry, flat
// painted patches on top, and on the hills a slow macro field so the slopes are not one green
vec3 gsTone(vec2 p, float fp) {
  float n1 = lbNoise(vec3(p * .07, .5)), n2 = lbNoise(vec3(p * .38, 3.1)), n3 = lbNoise(vec3(p * 1.6, 7.7));
  float mac = lbNoise(vec3(p * .006, 1.9));
  vec3 g = mix(gGrassDeep, gGrass, smoothstep(.28, .62, n1));
  g = mix(g, gGrassDry, smoothstep(.5, .78, n1 * .55 + n2 * .45) * .55);
  g = mix(g, mix(gGrassDeep, gHill, smoothstep(.35, .7, mac)), smoothstep(.3, .8, lbNoise(vec3(p * .013, 4.4))) * .45);
  // broad lit meadows and cool hollows, tens of metres across, so the mid-distance is not one flat green
  float n0 = lbNoise(vec3(p * .028, 8.3));
  g = mix(g, g * vec3(1.1, 1.08, .9), smoothstep(.55, .75, n0) * .8);
  g = mix(g, g * vec3(.86, .92, .95), smoothstep(.42, .22, n0) * .7);
  float patchK = smoothstep(.56, .6 + fp * .5, n2 * .7 + n3 * .3);
  g *= mix(1., 1.07, patchK);
  g *= .96 + .08 * smoothstep(.62, .66, n3);
  return g;
}
`;

const GROUND_FRAG = /* glsl */`
vec2 lbGTilt = vec2(0.);
vec3 lbGround(vec3 wp) {
  vec2 p = wp.xz;
  float fp = length(fwidth(p));
  float near1 = 1. - smoothstep(.006, .022, fp), near2 = 1. - smoothstep(.02, .07, fp);
  vec3 grass = gsTone(p, fp);
  float n2 = lbNoise(vec3(p * .38, 3.1)), n3 = lbNoise(vec3(p * 1.6, 7.7));
#ifndef GS_CHEAP
  { // flower dots, only in a few drifts
    float patchF = smoothstep(.64, .7, lbNoise(vec3(p * .11, 12.)));
    vec2 c = floor(p / .32), f = fract(p / .32); vec2 o = vec2(lbHash(vec3(c + 31., 1.7)), lbHash(vec3(c + 31., 9.3)));
    float h = lbHash(vec3(c, 5.5)), hc = lbHash(vec3(c, 7.1));
    float d = length(f - (.2 + .6 * o)) * .32, r = .03 + .025 * h;
    float k = (1. - smoothstep(r - fp, r + fp, d)) * step(.6, h) * near2 * patchF;
    vec3 fc = hc < .35 ? vec3(1., .82, .25) : hc < .6 ? gFlower : hc < .8 ? vec3(.95, .38, .35) : vec3(.45, .6, 1.);
    grass = mix(grass, fc, k * .95);
  }
#endif
  { // the far flowers: fewer, bigger dots in wider drifts that hold out to mid-distance (and reach the iPad), then
    // fade to their average tint, so a meadow seen from up the road or from the sky keeps its sprinkle of colour
    float near3 = 1. - smoothstep(.1, .4, fp);
    float drift = smoothstep(.55, .72, lbNoise(vec3(p * .045, 21.)));
    vec2 c = floor(p / 1.1), f = fract(p / 1.1); vec2 o = vec2(lbHash(vec3(c + 7., 2.3)), lbHash(vec3(c + 7., 6.1)));
    float h = lbHash(vec3(c, 15.5)), hc = lbHash(vec3(c, 17.1));
    float d = length(f - (.2 + .6 * o)) * 1.1, r = .07 + .05 * h, w = max(fp, .01);
    float k = (1. - smoothstep(r - w, r + w, d)) * step(.45, h) * drift * near3 * smoothstep(.01, .03, fp);   // up close the small dots above take over
    vec3 fc = hc < .4 ? vec3(1., .84, .3) : hc < .65 ? gFlower : hc < .85 ? vec3(.96, .45, .42) : vec3(.6, .66, 1.);
    grass = mix(grass, fc, k * .9);
    grass = mix(grass, vec3(1., .9, .62), drift * (1. - near3) * .2);
  }
  // ---- the road: lateral distance, the ragged edge plus noise
  float x = p.x, s = p.y, side = s < 0. ? -1. : 1.;
  float fine = (lbNoise(vec3(p * 2.7, 1.)) - .5) * .22 + (lbNoise(vec3(p * 9., 2.)) - .5) * .08 * near2;
  float t = gsRoadD(p) - fine;
  vec2 tg = vec2(0., side);
  // ---- dirt
  float m1 = lbNoise(vec3(p * .55, 6.)), m2 = lbNoise(vec3(p * 2.2, 8.));
  vec3 dirt = mix(gDirt, gDirtDark, smoothstep(.55, .85, m1) * .35);
  dirt = mix(dirt, gDirtLight, smoothstep(.5, .8, m2) * .3 + smoothstep(-.9, -.05, t) * .28);
  float rutC = gRoad.z * .45 + .1 * sin(x * .31) + .05 * sin(x * 1.1);
  float rutU = (abs(s) - rutC) / .22, rut = exp(-rutU * rutU);
  dirt = mix(dirt, gDirtDark, rut * .34);
  float ridge = (1. - smoothstep(.06, .3, abs(s) + (n3 - .5) * .2)) * smoothstep(gRoad.w, gRoad.w + 40., x);
  dirt = mix(dirt, mix(gTrample, gDirtLight, .35), ridge * smoothstep(.55, .6 + fp, m2 * .6 + n3 * .4) * .7);
#ifndef GS_CHEAP
  lbGTilt -= tg * (2. * rutU / .22) * exp(-rutU * rutU) * .02;
  { // grit: a few faint dark dots, only up close
    vec2 c = floor(p / .12), f = fract(p / .12); vec2 o = vec2(lbHash(vec3(c, 1.7)), lbHash(vec3(c, 9.3))); float h = lbHash(vec3(c, 3.3));
    float d = length(f - (.2 + .6 * o)) * .12, r = .008 + .008 * h;
    float k = (1. - smoothstep(r - fp * .7, r + fp * .7, d)) * step(.8, h) * near1;
    dirt = mix(dirt, gDirtDark * .9, k * .45);
  }
#endif
  // ---- the edge: grass lip raised a few cm, a light verge, an ink line, damp dirt inside
  float aa = max(fwidth(t), 1e-4) * .8;
  float onDirt = 1. - smoothstep(-aa, aa, t);
  float tr = (1. - smoothstep(.2, .7 + .35 * n3, t)) * (.45 + .55 * n2);
  grass = mix(grass, gTrample, tr * .3);
  // the verge: crisp at the ink line, feathered out into the grass over a ragged half-metre (no sticker edge)
  float vergeW = .14 + .1 * n2 + .08 * n3;
  float verge = smoothstep(-aa, aa, t) * (1. - smoothstep(vergeW * .3, vergeW + .3, t + (n3 - .5) * .12));
  grass = mix(grass, gLip, verge * .58);
  float inkE = (1. - smoothstep(.0, max(.022, aa * 1.6), abs(t - .01))) * near2;
  dirt *= 1. - .22 * (1. - smoothstep(-.35, -.02, t));
  float lipU = clamp(t / .1, 0., 1.);
  lbGTilt -= tg * 6. * lipU * (1. - lipU) * .45 * near2;
  // shade between the blades (look/grass.js), by the same density and the same distance fade
  float gk = smoothstep(gFade.y, gFade.x, distance(wp, cameraPosition));
  grass *= 1. - .3 * gsGrass(p) * gk;
  vec3 col = mix(grass, dirt, onDirt);
  col = mix(col, gInk, inkE * .5);
  // ---- grain: world-space mottle, each octave fading near pixel size
#ifdef GS_CHEAP
  float gr = (lbNoise(vec3(p * 5., 9.)) - .5) * near2;
#else
  float gr = (lbNoise(vec3(p * 5., 9.)) - .5) * near2 + (lbNoise(vec3(p * 21., 3.)) - .5) * .7 * near1;
#endif
  col *= 1. + gr * .14;
  lbRampJitter = gr * .1;
  return col;
}
`;

export function makeGroundMaterial(uni, { cheap = false } = {}) {
  const m = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: toonRamp({ levels: [.42, .72, 1], edges: [.42, .6], soft: .03 }) });
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, uni);
    sh.fragmentShader = (cheap ? '#define GS_CHEAP\n' : '') + sh.fragmentShader
      .replace('void main() {', GROUND_GLSL + GROUND_FRAG + '\nvoid main() {')
      .replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb = lbGround(vLbWorld);')
      .replace('#include <normal_fragment_maps>', /* glsl */`#include <normal_fragment_maps>
  { vec3 nW = (vec4(normal, 0.) * viewMatrix).xyz; nW = normalize(nW + vec3(lbGTilt.x, 0., lbGTilt.y));
    normal = normalize((viewMatrix * vec4(nW, 0.)).xyz); }`);
  };
  m.customProgramCacheKey = () => 'gs-ground' + (cheap ? '-cheap' : '');
  return patchMaterial(m, { fog: true });   // patchMaterial runs our hook first, then adds GLSL_COMMON, vLbWorld, fog
}

// ---------------------------------------------------------------------------------------------------------------
// The clear mask. The blades grow wherever gsGrass says, and gsGrass knows the road and the town but not what the
// arenas paint on the floor (lane lines, KEEP CLEAR, carpets, asphalt, the plaza, the city's street, water) or where a
// prop stands. So, once per level, the mask reads the scene itself: every visible mesh near the ground (not instanced,
// not small) is walked triangle by triangle, and each flat, level triangle lying on the terrain (a decal, a floor, a
// box's bottom face) is rasterised into a coarse R8 grid round the arena, grown by a cell, uploaded once. gsGrass then
// shrinks the blades (and the ground's shade between them) to nothing there, with a soft half-metre edge.
//   makeClearMask(uniforms, { w, d, cell }) -> { scan(roots, cx, cz, heightAt, skip), clear(), cells }
const _ma = new THREE.Vector3(), _mb = new THREE.Vector3(), _mc = new THREE.Vector3(), _mbox = new THREE.Box3();
export function makeClearMask(uni, { w = 128, d = 84, cell = .5 } = {}) {
  const W = Math.round(w / cell), H = Math.round(d / cell), buf = new Uint8Array(W * H), out = new Uint8Array(W * H);
  const tex = new THREE.DataTexture(out, W, H, THREE.RedFormat); tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false;
  let x0 = 0, z0 = 0;
  const mark = (i, j) => { if (i >= 0 && j >= 0 && i < W && j < H) buf[j * W + i] = 1; };
  function tri(ax, az, bx, bz, cx, cz) {   // in cell units
    const i0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), i1 = Math.min(W - 1, Math.floor(Math.max(ax, bx, cx)));
    const j0 = Math.max(0, Math.floor(Math.min(az, bz, cz))), j1 = Math.min(H - 1, Math.floor(Math.max(az, bz, cz)));
    if (i1 < i0 || j1 < j0) return;
    if ((i1 - i0 + 1) * (j1 - j0 + 1) <= 4) { for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) mark(i, j); return; }
    const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz); if (Math.abs(den) < 1e-9) return;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {   // cell centres inside
      const px = i + .5, pz = j + .5, l1 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / den, l2 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / den;
      if (l1 >= 0 && l2 >= 0 && l1 + l2 <= 1) buf[j * W + i] = 1;
    }
    for (const [px, pz, qx, qz] of [[ax, az, bx, bz], [bx, bz, cx, cz], [cx, cz, ax, az]]) {   // and the edges, so a line thinner than a cell still marks
      const n = Math.ceil(Math.hypot(qx - px, qz - pz) * 2) + 1;
      for (let k = 0; k <= n; k++) mark(Math.floor(px + (qx - px) * k / n), Math.floor(pz + (qz - pz) * k / n));
    }
  }
  function mesh(o, heightAt) {
    const g = o.geometry, pos = g?.attributes?.position; if (!pos) return 0;
    if (!g.boundingBox) g.computeBoundingBox();
    _mbox.copy(g.boundingBox).applyMatrix4(o.matrixWorld);
    if (_mbox.min.y > .4 || _mbox.max.x < x0 || _mbox.min.x > x0 + w || _mbox.max.z < z0 || _mbox.min.z > z0 + d) return 0;
    if (_mbox.max.x - _mbox.min.x < 1.2 && _mbox.max.z - _mbox.min.z < 1.2) return 0;   // small things: a blob shadow, a gerbil's foot
    const idx = g.index, n = idx ? idx.count : pos.count, e = o.matrixWorld.elements; let hits = 0;
    const get = (k, v) => { const x = pos.getX(k), y = pos.getY(k), z = pos.getZ(k);
      return v.set(e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]); };
    for (let t = 0; t + 2 < n; t += 3) {
      const ia = idx ? idx.getX(t) : t, ib = idx ? idx.getX(t + 1) : t + 1, ic = idx ? idx.getX(t + 2) : t + 2;
      get(ia, _ma); if (_ma.y > .4) continue; get(ib, _mb); get(ic, _mc);
      const ylo = Math.min(_ma.y, _mb.y, _mc.y), yhi = Math.max(_ma.y, _mb.y, _mc.y); if (yhi - ylo > .05) continue;   // level
      const ux = _mb.x - _ma.x, uz = _mb.z - _ma.z, vx = _mc.x - _ma.x, vz = _mc.z - _ma.z, area = Math.abs(ux * vz - uz * vx); if (area < 1e-6) continue;
      const mx = (_ma.x + _mb.x + _mc.x) / 3, mz = (_ma.z + _mb.z + _mc.z) / 3, hy = heightAt(mx, mz);
      if (ylo < hy - .08 || yhi > hy + .14) continue;   // on the terrain, not a table top
      tri((_ma.x - x0) / cell, (_ma.z - z0) / cell, (_mb.x - x0) / cell, (_mb.z - z0) / cell, (_mc.x - x0) / cell, (_mc.z - z0) / cell); hits++;
    }
    return hits;
  }
  const api = {
    cells: [W, H],
    // roots: Object3Ds to read (their visible meshes); the window is w x d centred on (cx, cz); skip: an Object3D left out
    scan(roots, cx, cz, heightAt, skip = null) {
      x0 = cx - w / 2; z0 = cz - d / 2; buf.fill(0); let hits = 0;
      for (const r of roots) { if (r === skip || !r.visible) continue; r.updateMatrixWorld(true);
        r.traverseVisible(o => { if (o.isMesh && !o.isInstancedMesh && !o.isSkinnedMesh && !o.userData.ink) hits += mesh(o, heightAt); }); }
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {   // grow by one cell: blades lean, and the edge filters soft
        let v = 0; for (let b = -1; b <= 1 && !v; b++) for (let a = -1; a <= 1; a++) { const ii = i + a, jj = j + b; if (ii >= 0 && jj >= 0 && ii < W && jj < H && buf[jj * W + ii]) { v = 255; break; } }
        out[j * W + i] = v;
      }
      tex.needsUpdate = true; uni.gMask.value = tex; uni.gMaskMap.value.set(x0, z0, 1 / w, 1 / d);
      return hits;
    },
    clear() { uni.gMaskMap.value.set(1e6, 1e6, 0, 0); },
  };
  return api;
}

// ---------------------------------------------------------------------------------------------------------------
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x9E3779B9) | 0; let t = s ^ (s >>> 16); t = Math.imul(t, 0x21f0aaad); t ^= t >>> 15; t = Math.imul(t, 0x735a2d97); t ^= t >>> 15; return (t >>> 0) / 4294967296; }; }
export function lumpGeometry(seed, detail = 1, rough = .22) {
  const r = rng(seed), g = new THREE.IcosahedronGeometry(1, detail), p = g.attributes.position, seen = new Map();
  for (let i = 0; i < p.count; i++) {   // displace shared corners identically so the lump stays closed
    const key = [p.getX(i), p.getY(i), p.getZ(i)].map(v => v.toFixed(4)).join();
    if (!seen.has(key)) seen.set(key, 1 + (r() - .5) * rough);
    const k = seen.get(key); p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k);
  }
  g.deleteAttribute('normal'); g.deleteAttribute('uv'); g.computeVertexNormals(); return g;
}

// A contact-shadow disc as an InstancedMesh. The plane is 2 m (instances scale by radius) so it counts as a "big thing"
// for unroll.js's camera-strip clearing along with the rock or tree it sits under.
const blobGeo2 = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
export function blobInstances(list, opacity = .45) {   // list: [x, y, z, radius]
  const proto = blobShadow({ radius: .5, opacity }), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3();
  const im = new THREE.InstancedMesh(blobGeo2, proto.material, list.length);
  list.forEach(([x, y, z, r], i) => im.setMatrixAt(i, m4.compose(v.set(x, y + .012, z), q, s.set(r * .5, 1, r * .5))));
  im.renderOrder = 1; im.castShadow = im.receiveShadow = false; im.userData.noFit = true; im.computeBoundingSphere();
  return im;
}

// ---------------------------------------------------------------------------------------------------------------
// The roadside: a handful of real stones along the edge in clumps, and rocks (one in a while a hero boulder with a
// little one at its foot). Chunked along x; each chunk shows within its distance.
const STONE_HUES = [0xd6c0a0, 0xd4b0a6, 0xaab6c0, 0xb2b68e, 0xe6d8bc];
export function buildRoadside({ heightAt, x0, x1, half, ok = () => true, cheap = false, chunk = 200, rocksN = 420, rockOk = ok, rockZ = [3.2, 60] }) {
  const r = rng(20261124), K = cheap ? .33 : 1;
  const clump = (x, z) => Math.sin(x * .37 + 1.3) * Math.sin(x * .113 + z * .2) > -.1;
  const cells = new Map(), cell = x => Math.floor((x - x0) / chunk);
  const put = (key, x, item) => { const c = cell(x); let e = cells.get(c); if (!e) cells.set(c, e = { pebbles: [], rocks: [] }); e[key].push(item); };
  // pebbles: along both edges, in clumps
  for (let i = 0, n = Math.round((x1 - x0) * 1.1 * K); i < n; i++) {
    const x = x0 + r() * (x1 - x0), side = r() < .5 ? -1 : 1, off = -.25 + r() * .4, z = roadEdgeZ(x, side, half, off);
    if (!clump(x, z) || !ok(x, z)) continue; put('pebbles', x, [x, z, .07 + Math.pow(r(), 2) * .09]);
  }
  // rocks: the verge and the meadow, a few big ones
  for (let i = 0; i < rocksN * (cheap ? .6 : 1); i++) {
    const x = x0 + r() * (x1 - x0), side = r() < .5 ? -1 : 1, az = rockZ[0] + (rockZ[1] - rockZ[0]) * Math.pow(r(), 1.8), z = side * az;
    if (!rockOk(x, z)) continue;
    const sc = r() < .12 ? .7 + r() * .5 : .22 + r() * .3;
    put('rocks', x, [x, z, sc, r() * 6.28]);
    if (sc > .6 && r() < .7) put('rocks', x, [x + (r() - .5) * 1.6 * sc, z + (r() - .5) * 1.2 * sc, sc * .3, r() * 6.28]);
  }
  const pebMat = toonMat(0xffffff, { grain: { amount: .12, scale: 9 } });
  const rockMat = toonMat(0xffffff, { grain: { amount: .14, scale: 3.2 } });
  const pebGeo = lumpGeometry(11, 1, .35), rockGeo = lumpGeometry(101, 1, .3);   // one shape each: rotation and squash vary them
  const pebCols = STONE_HUES.map(h => new THREE.Color(h)), rockCols = [0xb3b4b0, 0xbcb3a4, 0xa9aeb0, 0xc2b8a4].map(h => new THREE.Color(h));
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), s = new THREE.Vector3(), c = new THREE.Color();
  const out = [];
  for (const [ci, { pebbles, rocks }] of cells) {
    const cx = x0 + (ci + .5) * chunk;
    if (pebbles.length) {
      const g = new THREE.Group(); g.visible = false;
      { const list = pebbles, im = new THREE.InstancedMesh(pebGeo, pebMat, list.length);
        list.forEach(([x, z, sc], i) => {
          e.set(r() * 6.3, r() * 6.3, r() * 6.3); q.setFromEuler(e); const sy = sc * (.45 + r() * .3);
          v.set(x, heightAt(x, z) + sy * .35, z); s.set(sc * (.8 + r() * .5), sy, sc * (.8 + r() * .5));
          im.setMatrixAt(i, m4.compose(v, q, s)); c.copy(pebCols[Math.floor(r() * pebCols.length)]).multiplyScalar(.85 + r() * .2); im.setColorAt(i, c);
        });
        im.castShadow = false; im.receiveShadow = true; im.userData.noFit = true; im.computeBoundingSphere(); g.add(im);
        if (!cheap) inkOutline(im, { px: 1.6, maxWorld: .02 });
      }
      g.add(blobInstances(pebbles.map(([x, z, sc]) => [x, heightAt(x, z), z, sc * 1.3]), .42));
      out.push({ cx, cz: 0, r: chunk * .75, levels: [[cheap ? 10 : 30, g]] });
    }
    if (rocks.length) {
      const g = new THREE.Group(); g.visible = false;
      { const list = rocks, im = new THREE.InstancedMesh(rockGeo, rockMat, list.length);
        list.forEach(([x, z, sc, ry], i) => {
          e.set(.5 * Math.sin(ry * 3), ry, .4 * Math.cos(ry * 2)); q.setFromEuler(e);
          v.set(x, heightAt(x, z) + sc * .25, z); s.set(sc * 1.3, sc * .78, sc);
          im.setMatrixAt(i, m4.compose(v, q, s)); c.copy(rockCols[Math.floor(r() * rockCols.length)]).multiplyScalar(.92 + r() * .14); im.setColorAt(i, c);
        });
        im.castShadow = !cheap; im.receiveShadow = true; im.userData.noFit = true; im.computeBoundingSphere(); g.add(im);
        if (!cheap) inkOutline(im);
      }
      g.add(blobInstances(rocks.map(([x, z, sc]) => [x, heightAt(x, z), z, sc * 1.7]), .5));
      out.push({ cx, cz: 0, r: chunk * .75 + rockZ[1], levels: [[cheap ? 180 : 260, g]] });
    }
  }
  return out;
}
