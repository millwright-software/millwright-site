// The storybook gerbil for the game: the lookbook's heroine (web/lookbook/gerbil.js) made to fit the game's gerbil API.
// CC0: every line written for this game.
//
// WHY: the lookbook's gerbil is the look Eric signed off ("Everything looks absolutely perfect"). The game makes every
// gerbil through parts.js gerbilFrom (+ fur.js furify / addPaws / animateGerbil), and those signatures and the whole
// animation system stay. So this file builds her the lookbook's way (a body from a signed distance field lofted into
// rings, big glossy eyes with a highlight and a lower lid, the fur light: wrap, warm terminator, warm under-shading,
// back-lit rim, ears that glow through, painted fur strokes, a hand-weighted ink line) and hands parts.js a group laid out
// the way fur.js's rig expects: ud.body holds a SkinnedMesh with four bones (hips, spine, chest, head), the face hangs from
// the head bone, the tail from the hips, ud.cheeks / ud.ears / ud.nose / ud.whiskers / ud.tail where the animator looks.
//
//   makeStoryGerbil({ color, scale })   -> THREE.Group (nose toward +z, origin on the ground under her middle)
//   storyFurHandle(group)               -> furify's handle for a storybook gerbil (setColor recolours the coat)
//   STORY_RIG                           the rig numbers fur.js uses for her (paw spots, hip height, rear pivot, hands)
//   storyFoot(group, front)             -> a foot mesh for addPaws (the lookbook's pad and toes, ink on the near level)
//   tickStory(group, dt)                per frame from animateGerbil: blinks, and the level of detail
//   fursFrom(hex)                       a coat colour -> the four-tone fur set (light, base, dark, belly) + blush, skin
//
// The coat is not baked: the body carries region weights (head, back, belly, eye ring, blush, skin) and the shader mixes
// the gerbil's own six colours, so one body geometry serves every gerbil and setColor is six uniform writes.
//
// Two levels of detail. Near (laptop, within ~6 m per unit of scale): the 96x60 body, painted fur strokes, ink on the eyes,
// nose, ears, tail and feet, whiskers. Far, or many, or the iPad (look.js `lite`): the 44x30 body, no strokes, ink on the
// body only, no whiskers, no shadow casting on lite (the blob shadow grounds her). Switching swaps a geometry and a material
// and flips a few visible flags: no allocation.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { U, PAL, GLSL_COMMON, lite, patchMaterial, toonMat, toonRamp, inkOutline, blobShadow } from './look.js';

const clamp01 = x => x < 0 ? 0 : x > 1 ? 1 : x;
const sstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const TAU = Math.PI * 2;

// ---------------------------------------------------------------------------------------------------------------
// Coats. The lookbook's hand-picked sets, and a rule that makes a set from any one colour (the game's coats are data).
export const FURS = {
  golden: { light: 0xf7e4c2, base: 0xe0b783, dark: 0xb5824f, belly: 0xfff6e6, blush: 0xf2a296, skin: 0xf2aaa8 },
  cream: { light: 0xfff3dc, base: 0xf1d6a8, dark: 0xc89a62, belly: 0xfffaf0, blush: 0xf5a99a, skin: 0xf6b2ac },
  cocoa: { light: 0xd9a77a, base: 0xa86e45, dark: 0x6e4126, belly: 0xf4e2c6, blush: 0xe98f80, skin: 0xe89c98, glow: .6 },
  silver: { light: 0xeeeae2, base: 0xc9c2b6, dark: 0x8d8579, belly: 0xfbf8f2, blush: 0xf0a4a0, skin: 0xf1aeb0 },
  // Walnut's own (revision 2): a cool walnut brown, not an orange, so under the golden grade he stays a brown boy beside
  // Molly's cream; muted blush and skin, and less glow through the ears and rim (glow scales the rim and see-through light)
  walnut: { light: 0xc8ac94, base: 0x8c6a54, dark: 0x543e30, belly: 0xe6d6c2, blush: 0xc58c80, skin: 0xcf9d94, glow: .42 },
};
// The heroes' coats are fixed by the game's data (state.js COLORS): those exact colours take their own sets.
const HERO_COATS = { 0xc08a52: 'walnut' };
// in sRGB 0..1: light = a third of the way to warm white; dark = the base pulled down, its weaker channels more (fur
// darkens warmer); belly = most of the way to cream. A derived coat keeps more of its colour than the lookbook sets do
// (the town's blue-grey folk are read from across the square, revision 2), and its glow drops with its darkness.
// A coat within a short distance of a lookbook set takes that set (Molly's cream is the lookbook's cream), so the heroes
// wear the signed-off colours; anything else is derived.
const derived = new Map();
export function fursFrom(hex) {
  if (HERO_COATS[hex]) return FURS[HERO_COATS[hex]];
  let best = null, bd = 40;
  for (const k in FURS) { const b = FURS[k].base, d = Math.hypot((hex >> 16 & 255) - (b >> 16 & 255), (hex >> 8 & 255) - (b >> 8 & 255), (hex & 255) - (b & 255)); if (d < bd) { bd = d; best = FURS[k]; } }
  if (best) return best;
  if (derived.has(hex)) return derived.get(hex);
  const r = (hex >> 16 & 255) / 255, g = (hex >> 8 & 255) / 255, b = (hex & 255) / 255, m = Math.max(r, g, b, 1e-3), k = .5 + .22 * m;
  const mix = (a, t, w) => a + (t - a) * w, toHex = (x, y, z) => (Math.round(clamp01(x) * 255) << 16) | (Math.round(clamp01(y) * 255) << 8) | Math.round(clamp01(z) * 255);
  const dk = c => c * k * Math.pow(c / m, .45);
  // a touch more saturation in the base itself: pushed away from its grey
  const grey = (r + g + b) / 3, sat = c => mix(grey, c, 1.18);
  const lum = .2126 * r + .7152 * g + .0722 * b;
  const f = { light: toHex(mix(r, 1, .34), mix(g, .975, .34), mix(b, .92, .34)), base: toHex(sat(r), sat(g), sat(b)), dark: toHex(dk(r), dk(g), dk(b)),
    belly: toHex(mix(r, 1, .66), mix(g, .98, .66), mix(b, .94, .66)), blush: 0xf2a296, skin: 0xf2aaa8, glow: .45 + .55 * sstep(.25, .7, lum) };
  derived.set(hex, f); return f;
}

// ---------------------------------------------------------------------------------------------------------------
// The shape (the lookbook's, unchanged): a signed distance field in metres, nose toward +z, ground at y = 0.
function sdEll(x, y, z, c, r) {
  const ax = (x - c[0]) / r[0], ay = (y - c[1]) / r[1], az = (z - c[2]) / r[2];
  const k0 = Math.sqrt(ax * ax + ay * ay + az * az), bx = ax / r[0], by = ay / r[1], bz = az / r[2];
  const k1 = Math.sqrt(bx * bx + by * by + bz * bz);
  return k1 < 1e-9 ? -Math.min(r[0], r[1], r[2]) : k0 * (k0 - 1) / k1;
}
function smin(a, b, k) { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * .25; }
function smax(a, b, k) { return -smin(-a, -b, k); }
const S = {
  rump: [[0, .077, -.082], [.082, .077, .1]],
  belly: [[0, .074, .016], [.071, .067, .078]],
  haunch: [[.05, .06, -.098], [.042, .048, .058]],
  ruff: [[0, .083, .084], [.05, .048, .036]],
  head: [[0, .126, .114], [.066, .061, .062]],
  cheek: [[.035, .104, .136], [.035, .032, .033]],
  muzzle: [[0, .107, .168], [.032, .028, .031]],
};
function tuft(x, y, z) {
  const ax = Math.abs(x), c = S.cheek[0];
  const dy = y - c[1], dz = z - c[2], a = Math.atan2(dy, dz);
  const backness = sstep(.2, .9, -(dz * .8 + dy * .9) / .03) * sstep(.015, .045, ax);
  const tw = 1 - Math.abs(((a * 7 / TAU) % 1 + 1) % 1 * 2 - 1);
  let t = backness * Math.pow(tw, 2.2) * .0055;
  const rz = z - S.ruff[0][2], ry = y - S.ruff[0][1];
  const ruffMask = sstep(.0, .03, -ry) * sstep(.05, .0, Math.abs(rz)) * sstep(.04, .0, ax - .02);
  const rw = 1 - Math.abs(((x * 70) % 1 + 1) % 1 * 2 - 1);
  t += ruffMask * Math.pow(rw, 2) * .004;
  return t;
}
function bodySDF(x, y, z, withTufts = true) {
  const ax = Math.abs(x);
  let d = smin(sdEll(x, y, z, ...S.rump), sdEll(x, y, z, ...S.belly), .06);
  d = smin(d, sdEll(ax, y, z, ...S.haunch), .035);
  d = smin(d, sdEll(x, y, z, ...S.ruff), .03);
  let h = smin(sdEll(x, y, z, ...S.head), sdEll(x, y, z, ...S.muzzle), .032);
  h = smin(h, sdEll(ax, y, z, ...S.cheek), .022);
  d = smin(d, h, .034);
  d = smax(d, .017 - y, .022);
  if (withTufts) d -= tuft(x, y, z);
  return d;
}
function sdfNormal(x, y, z, out) {
  const e = .0012;
  out.set(bodySDF(x + e, y, z) - bodySDF(x - e, y, z), bodySDF(x, y + e, z) - bodySDF(x, y - e, z), bodySDF(x, y, z + e) - bodySDF(x, y, z - e));
  return out.normalize();
}
function toSurface(p, dir, tMax = .14) {
  let t = tMax, prev = t;
  while (t > 0 && bodySDF(p.x + dir.x * t, p.y + dir.y * t, p.z + dir.z * t) > 0) { prev = t; t -= .0018; }
  if (t <= 0) return 0;
  let lo = t, hi = prev;
  for (let i = 0; i < 14; i++) { const m = (lo + hi) / 2; if (bodySDF(p.x + dir.x * m, p.y + dir.y * m, p.z + dir.z * m) > 0) hi = m; else lo = m; }
  return (lo + hi) / 2;
}
function hash3(x, y, z) { const h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return h - Math.floor(h); }
function vnoise(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z); let fx = x - ix, fy = y - iy, fz = z - iz;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
  const L = (a, b, t) => a + (b - a) * t, h = (i, j, k) => hash3(ix + i, iy + j, iz + k);
  return L(L(L(h(0, 0, 0), h(1, 0, 0), fx), L(h(0, 1, 0), h(1, 1, 0), fx), fy), L(L(h(0, 0, 1), h(1, 0, 1), fx), L(h(0, 1, 1), h(1, 1, 1), fx), fy), fz);
}
function surfacePoint(from, dir) { const d = dir.clone().normalize(), t = toSurface(from, d, .12); return from.clone().addScaledVector(d, t); }
const EYE_R = .0215, EYE_FLAT = .8;
let featCache = null;
function featureSpots() {
  if (featCache) return featCache;
  const HEAD_C = new THREE.Vector3(...S.head[0]);
  // (revision 2) a touch more to the front and set deeper than the lookbook's, and flattened along its axis (EYE_FLAT), so in a
  // 3/4 view the far eye stays inside the head's outline instead of standing off it as a dark bump
  const eyeSurf = surfacePoint(HEAD_C, new THREE.Vector3(.5, .35, .8)), eN = sdfNormal(eyeSurf.x, eyeSurf.y, eyeSurf.z, new THREE.Vector3());
  const eye = eyeSurf.clone().addScaledVector(eN, -EYE_R * .5);
  const eyeAxis = eN.clone().lerp(new THREE.Vector3(0, 0, 1), .3).normalize();
  const nose = surfacePoint(new THREE.Vector3(0, .108, .16), new THREE.Vector3(0, .12, 1));
  const mouth = surfacePoint(new THREE.Vector3(0, .1, .15), new THREE.Vector3(0, -.55, 1));
  const ear = surfacePoint(HEAD_C, new THREE.Vector3(.62, .8, -.18));
  const blush = surfacePoint(new THREE.Vector3(.03, .1, .135), new THREE.Vector3(1, -.35, .35));
  return (featCache = { eye, eyeAxis, nose, mouth, ear, blush });
}

// ---------------------------------------------------------------------------------------------------------------
// The rig. Four bones for fur.js's animator (root = hips, spine, chest, head), positions in the group's frame at scale 1.
// The head pivots low in the throat (the lookbook's choice: a nod stretches the nape instead of folding the throat).
const BONES = [[0, .062, -.1], [0, .078, -.05], [0, .08, -.005], [0, .062, .088]].map(a => new THREE.Vector3(...a));
// what fur.js reads for a storybook gerbil: the paw spots [x, z, isFront, hip height], the rear pivot (her hind feet), how
// far the body is lifted for the paws (none: she sits on her flat belly, the feet show at its edges), and where the hands
// go when she stands up or grooms (offsets from the front hip, in the chest's frame; x toward the middle)
export const STORY_RIG = {
  spots: [[-.034, .072, true, .045], [.034, .072, true, .045], [-.046, -.072, false, .045], [.046, -.072, false, .045]],
  rearZ: -.08, clearance: 0,
  hands: { stand: [.016, -.035, .045], groom: [.025, -.007, .14] },
};

// The body mesh, rings lofted along the spine (the lookbook's buildBody), with the coat as region weights:
//   aFur  = (ambient occlusion, see-through, fur-stroke strength)
//   aReg  = (head light, back dark, belly cream, eye ring light) aReg2 = (blush, bare skin, tuft darkening)
const SPINE = [[0, .074, -.16], [0, .079, -.075], [0, .08, .015], [0, .11, .1], [0, .107, .172]].map(a => new THREE.Vector3(...a));
const bodyGeos = {};
function bodyGeometry(cheap) {
  const key = cheap ? 'c' : 'f'; if (bodyGeos[key]) return bodyGeos[key];
  const nu = cheap ? 44 : 96, nv = cheap ? 30 : 60;
  const curve = new THREE.CatmullRomCurve3(SPINE, false, 'centripetal');
  const Zf = new THREE.Vector3(0, 0, 1), Zb = new THREE.Vector3(0, 0, -1);
  const p0 = curve.getPoint(0), p1 = curve.getPoint(1);
  const tip0 = p0.clone().addScaledVector(Zb, toSurface(p0, Zb, .1)), tip1 = p1.clone().addScaledVector(Zf, toSurface(p1, Zf, .1));
  const centreAt = (zz, out) => {
    if (zz <= p0.z) return out.lerpVectors(p0, tip0, (p0.z - zz) / Math.max(1e-6, p0.z - tip0.z));
    if (zz >= p1.z) return out.lerpVectors(p1, tip1, (zz - p1.z) / Math.max(1e-6, tip1.z - p1.z));
    let lo = 0, hi = 1; for (let k = 0; k < 24; k++) { const m = (lo + hi) / 2; if (curve.getPoint(m, out).z < zz) lo = m; else hi = m; }
    return curve.getPoint((lo + hi) / 2, out);
  };
  const F = featureSpots();
  const cols = nv + 1, count = (nu + 1) * cols;
  const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), aFur = new Float32Array(count * 3), aReg = new Float32Array(count * 4), aReg2 = new Float32Array(count * 3);
  const si = new Uint16Array(count * 4), sw = new Float32Array(count * 4);
  const P = new THREE.Vector3(), Sv = new THREE.Vector3(), X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(), D = new THREE.Vector3(), N = new THREE.Vector3();
  const eyeL = F.eye.clone(), eyeR = F.eye.clone(); eyeR.x = -eyeR.x;
  for (let i = 0; i <= nu; i++) {
    const s = .5 - .5 * Math.cos(Math.PI * i / nu);
    const cap = i === 0 ? tip0 : i === nu ? tip1 : null;
    centreAt(tip0.z + (tip1.z - tip0.z) * s, P); Y.crossVectors(Zf, X).normalize();
    for (let j = 0; j <= nv; j++) {
      const k = i * cols + j, a = (j % nv) / nv * TAU;
      let x, y, z;
      if (cap) { x = cap.x; y = cap.y; z = cap.z; }
      else { D.copy(X).multiplyScalar(Math.cos(a)).addScaledVector(Y, Math.sin(a)); const t = toSurface(P, D); x = P.x + D.x * t; y = P.y + D.y * t; z = P.z + D.z * t; }
      pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z;
      sdfNormal(x, y, z, N); nor[k * 3] = N.x; nor[k * 3 + 1] = N.y; nor[k * 3 + 2] = N.z;
      let occ = 0; for (let m = 1; m <= 4; m++) { const h = .007 * m; occ += (h - Math.max(bodySDF(x + N.x * h, y + N.y * h, z + N.z * h, false), 0)) / h * Math.pow(.5, m); }
      const ao = clamp01(1 - 1.5 * occ) * (.5 + .5 * sstep(.004, .05, y));
      const wob = (vnoise(x * 70, y * 70, z * 70) - .5) * .22 + (vnoise(x * 190, y * 190, z * 190) - .5) * .08;
      const head = sstep(.05, .085, z + (y - .1) * .3);
      // the back: a broad saddle (revision 2; the lookbook's thin dorsal line vanished from behind), darkest along the spine,
      // running up over the crown between the ears
      const spine = sstep(.55, .9, N.y + wob * .6) * sstep(.045, .012, Math.abs(x) + wob * .01);
      const saddle = sstep(.05, .62, N.y + wob * .7) * sstep(.075, .03, Math.abs(x) + wob * .012) * sstep(.1, .06, z + (y - .1) * .2);
      const back = Math.max(spine, saddle * .8) * (1 - head * .55);
      const bellyS = -N.y * .95 + .45 * clamp01(N.z) * sstep(.12, .07, y) * sstep(-.02, .06, z) + .22 * sstep(.085, .045, y) - .05 + wob;
      const muz = sstep(.034, .016, Math.hypot(x * .8, (y - .098) * 1.1, z - .165)) + sstep(.05, .02, Math.hypot(x, (y - .085) * .8, z - .14)) * sstep(.0, .3, -N.y + .2);
      const belly = Math.max(sstep(-.02, .08, bellyS), clamp01(muz + wob * .5));
      Sv.set(x, y, z);
      const ring = Math.max(sstep(.034, .022, eyeL.distanceTo(Sv) + wob * .02), sstep(.034, .022, eyeR.distanceTo(Sv) + wob * .02));
      const bl = sstep(.022, .006, Math.hypot(Math.abs(x) - F.blush.x, y - F.blush.y, z - F.blush.z));
      aReg.set([head * .55, back * .85, belly, ring * .85], k * 4); aReg2.set([bl * .75, 0, 0], k * 3);
      aFur.set([ao, 0, (1 - head * .55) * (1 - bl)], k * 3);
      // skin weights: the head as in the lookbook; the rest from the hips to the chest along the body
      const wh = sstep(.03, .1, z + (y - .1) * .35), r = 1 - wh, t1 = sstep(-.13, -.06, z), t2 = sstep(-.06, .0, z);
      si.set([0, 1, 2, 3], k * 4); sw.set([r * (1 - t1), r * t1 * (1 - t2), r * t1 * t2, wh], k * 4);
    }
  }
  const idx = [];
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const a = i * cols + j, b = a + 1, d = a + cols, e = d + 1; idx.push(a, d, b, b, d, e); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('aFur', new THREE.BufferAttribute(aFur, 3)); g.setAttribute('aReg', new THREE.BufferAttribute(aReg, 4)); g.setAttribute('aReg2', new THREE.BufferAttribute(aReg2, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  g.setIndex(idx); g.computeBoundingSphere(); fixWinding(g); g.userData.shared = true;
  return (bodyGeos[key] = g);
}
function fixWinding(g) {
  const p = g.attributes.position, n = g.attributes.normal, ix = g.index.array; let out = 0, tot = 0;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), fn = new THREE.Vector3(), nn = new THREE.Vector3();
  for (let t = 0; t < ix.length; t += 3 * 17) {
    a.fromBufferAttribute(p, ix[t]); b.fromBufferAttribute(p, ix[t + 1]); c.fromBufferAttribute(p, ix[t + 2]);
    fn.subVectors(b, a).cross(c.sub(a)); if (fn.lengthSq() < 1e-14) continue;
    tot++; if (fn.dot(nn.fromBufferAttribute(n, ix[t])) > 0) out++;
  }
  if (out < tot / 2) for (let t = 0; t < ix.length; t += 3) { const s = ix[t + 1]; ix[t + 1] = ix[t + 2]; ix[t + 2] = s; }
}
// give a plain geometry the fur attributes (constant over it, or from a function of the vertex)
function furAttrs(g, fn) {
  const p = g.attributes.position, n = p.count, f = new Float32Array(n * 3), r = new Float32Array(n * 4), r2 = new Float32Array(n * 3);
  const o = { fur: [1, 0, .5], reg: [0, 0, 0, 0], reg2: [0, 0, 0] };
  for (let i = 0; i < n; i++) { fn(p.getX(i), p.getY(i), p.getZ(i), o, i); f.set(o.fur, i * 3); r.set(o.reg, i * 4); r2.set(o.reg2, i * 3); }
  g.setAttribute('aFur', new THREE.BufferAttribute(f, 3)); g.setAttribute('aReg', new THREE.BufferAttribute(r, 4)); g.setAttribute('aReg2', new THREE.BufferAttribute(r2, 3));
  if (g.attributes.uv) g.deleteAttribute('uv');
  g.userData.shared = true; return g;
}

// ---------------------------------------------------------------------------------------------------------------
// The fur material (the lookbook's light functions), with the coat mixed from region weights and six colour uniforms.
const FUR_LIGHT = /* glsl */`
varying vec3 vViewPosition;
varying vec3 vFur;
uniform vec3 uGbWarm; uniform vec3 uGbUnder; uniform float uGbRim; uniform float uGbGlow;
struct ToonMaterial { vec3 diffuseColor; };
float gbStep(float x, float e, float s) { return smoothstep(e - s, e + s, x); }
void RE_Direct_Toon(const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in ToonMaterial material, inout ReflectedLight reflectedLight) {
  vec3 N = geometryNormal, L = directLight.direction, V = geometryViewDir;
  float nl = dot(N, L);
  float w = (nl + .5) / 1.5 + lbRampJitter;
  float lit = .30 + .34 * gbStep(w, .34, .07) + .36 * gbStep(w, .62, .09);
  float term = gbStep(w, .2, .14) * (1. - gbStep(w, .56, .16));
  vec3 c = material.diffuseColor;
  float cream = smoothstep(.6, .78, min(c.r, min(c.g, c.b)) / max(max(c.r, c.g), 1e-3));
  lit = mix(lit, max(lit, .62), cream * .7);
  vec3 direct = c * lit + uGbWarm * c * term * .7 * (1. - .8 * cream) * (.35 + .65 * uGbGlow);   // a dark coat takes less of the orange edge (it went maroon at night)
  float ao = vFur.x;
  float fr = pow(1. - clamp(dot(N, V), 0., 1.), 3.);
  float back = pow(clamp(dot(-V, L), 0., 1.), 1.4);
  // the rim (revision 2): the lookbook's back-lit glow, held down in the game, where the camera often looks into the sun
  // from behind her (it washed her back to a pale blob) and a darker coat went glassy: less back light, less constant
  // sheen, a rim tinted by the fur rather than whitened, all scaled by the coat's glow
  float rim = fr * (gbStep(nl, -.1, .3) * .55 + back * .75 + .12) * uGbRim * uGbGlow;
  vec3 rimC = (c * .75 + .22) * rim;
  float thru = (vFur.y * pow(clamp(dot(-V, L), 0., 1.), 1.5) * 1.1 + vFur.y * .14 * gbStep(-nl, 0., .4)) * uGbGlow;
  vec3 lc = mix(directLight.color, vec3(dot(directLight.color, vec3(.2126, .7152, .0722))) * vec3(1., .94, .82), cream * .5);
  vec3 o = lc * (direct * mix(1., ao, .45) + rimC + uGbWarm * c * thru);
  reflectedLight.directDiffuse += o * RECIPROCAL_PI;
}
void RE_IndirectDiffuse_Toon(const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in ToonMaterial material, inout ReflectedLight reflectedLight) {
  vec3 upV = normalize((viewMatrix * vec4(0., 1., 0., 0.)).xyz);
  float up = dot(geometryNormal, upV);
  vec3 under = mix(uGbUnder, vec3(1.), smoothstep(-.75, .4, up));
  reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert(material.diffuseColor) * under * mix(.35, 1., vFur.x) * 1.25;
}
#define RE_Direct RE_Direct_Toon
#define RE_IndirectDiffuse RE_IndirectDiffuse_Toon
`;
const FUR_COAT = /* glsl */`
{ vec3 gbC = uGbBase;
  gbC = mix(gbC, uGbLight, vReg.x); gbC = mix(gbC, uGbDark, vReg.y); gbC = mix(gbC, uGbBelly, vReg.z); gbC = mix(gbC, uGbLight, vReg.w);
  gbC = mix(gbC, uGbBlush, vReg2.x); gbC = mix(gbC, uGbSkin, vReg2.y); gbC *= 1. - vReg2.z;
  diffuseColor.rgb = gbC; }
#ifndef GB_CHEAP
{ vec3 q = vGbObj * vec3(150., 120., 40.);
  float s = lbNoise(q) * .6 + lbNoise(q * 2.1 + 7.3) * .4;
  float fp = length(fwidth(q));
  float k = (s - .5) * (1. - smoothstep(.5, 1.4, fp)) * vFur.z;
  diffuseColor.rgb *= 1. + k * .2;
  lbRampJitter = k * .3; }
#endif
`;
const furUniforms = { uGbWarm: { value: new THREE.Color(0xff6a2a) }, uGbUnder: { value: new THREE.Color(0xc07a4e) }, uGbRim: { value: 1 } };
const COAT_KEYS = ['light', 'base', 'dark', 'belly', 'blush', 'skin'], COAT_U = { light: 'uGbLight', base: 'uGbBase', dark: 'uGbDark', belly: 'uGbBelly', blush: 'uGbBlush', skin: 'uGbSkin' };
function coatUniforms(fur) { const u = { uGbGlow: { value: fur.glow ?? 1 } }; for (const k of COAT_KEYS) u[COAT_U[k]] = { value: new THREE.Color(fur[k]) }; return u; }
function setCoat(u, fur) { for (const k of COAT_KEYS) u[COAT_U[k]].value.set(fur[k]); u.uGbGlow.value = fur.glow ?? 1; }
function furMaterial(cheap, coat, extra = '') {
  const m = new THREE.MeshToonMaterial({ color: 0xffffff });
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, furUniforms, coat);
    sh.vertexShader = 'attribute vec3 aFur; attribute vec4 aReg; attribute vec3 aReg2;\nvarying vec3 vFur; varying vec4 vReg; varying vec3 vReg2;\nvarying vec3 vGbObj;\n' + sh.vertexShader
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFur = aFur; vReg = aReg; vReg2 = aReg2; vGbObj = position;');
    sh.fragmentShader = (cheap ? '#define GB_CHEAP\n' : '') + 'varying vec3 vGbObj; varying vec4 vReg; varying vec3 vReg2;\nuniform vec3 uGbLight; uniform vec3 uGbBase; uniform vec3 uGbDark; uniform vec3 uGbBelly; uniform vec3 uGbBlush; uniform vec3 uGbSkin;\n' + sh.fragmentShader
      .replace('#include <lights_toon_pars_fragment>', FUR_LIGHT)
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + FUR_COAT);
  };
  patchMaterial(m, { fog: true });
  const k = m.customProgramCacheKey; m.customProgramCacheKey = () => k.call(m) + '|gbfur' + (cheap ? 'c' : '') + extra;
  return m;
}

// The ink for skinned and rebuilt meshes (the lookbook's): constant pixel width, heavier away from the sun, a slow wobble,
// and (new here) capped at a fraction of her size, so a gerbil across the square is not a dark smudge of outline.
const inkDpr = { value: 1 };
const inkMats = new Map();
function inkMaterial(px, wobble = .35, maxWorld = .02) {
  const key = px + '/' + wobble + '/' + maxWorld; if (inkMats.has(key)) return inkMats.get(key);
  const m = new THREE.MeshBasicMaterial({ color: PAL.ink, side: THREE.BackSide });
  const own = { uInkPx: { value: px }, uInkDpr: inkDpr, uInkWob: { value: wobble }, uInkMax: { value: maxWorld } };
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, own);
    sh.vertexShader = 'uniform float uInkPx; uniform float uInkDpr; uniform float uInkWob; uniform float uInkMax;\n' + sh.vertexShader.replace('#include <project_vertex>', /* glsl */`
#include <project_vertex>
{
#if defined( USE_ENVMAP ) || defined( USE_SKINNING )
  vec3 gbN = objectNormal;
#else
  vec3 gbN = normal;
#endif
  vec3 gbV = normalize(normalMatrix * gbN);
  vec3 gbW = normalize(mat3(modelMatrix) * gbN);
  vec2 gbS = (projectionMatrix * vec4(gbV, 0.)).xy * uRes;
  vec2 gbDir = length(gbS) > 1e-5 ? normalize(gbS) : vec2(0.);
  float gbWeight = .86 + .5 * (1. - max(dot(gbW, normalize(uSunDir)), 0.));   // (revision 2) the sun side keeps more line
  gbWeight *= 1. + uInkWob * (lbNoise(position * 70.) - .5);
  float gbPxPerM = uRes.y * projectionMatrix[1][1] * .5 / max(gl_Position.w, 1e-4);
  // (revision 2) the line thickens with distance, up to half again by 10 m per unit of her size, and the cap is looser,
  // so a gerbil across the square or down the road keeps her outline instead of fading to a smudge
  float gbSc = length(modelMatrix[0].xyz);
  float gbPx = min(uInkPx * uInkDpr * (1. + .5 * smoothstep(2.5, 10., gl_Position.w / max(gbSc, 1e-3))), uInkMax * gbSc * gbPxPerM);
  gl_Position.xy += gbDir * gbPx * gbWeight * 2. / uRes * gl_Position.w;
}`);
  };
  patchMaterial(m, { fog: true });
  const k = m.customProgramCacheKey; m.customProgramCacheKey = () => k.call(m) + '|gbink';
  inkMats.set(key, m); return m;
}
// the drawing buffer's pixels per CSS pixel, read once a frame by whichever gerbil ink draws first
function inkBefore(renderer) { const h = renderer.domElement.clientHeight || innerHeight; inkDpr.value = U.uRes.value.y > 1 ? U.uRes.value.y / h : renderer.getPixelRatio(); }

// The eye (the lookbook's): one sphere, everything drawn in its fragment shader.
const EYE_VERT = /* glsl */`
varying vec3 vLocal; varying vec3 vNV; varying vec3 vWorldE; varying vec3 vWN; varying vec3 vVP;
void main() {
  vLocal = position; vNV = normalize(normalMatrix * normal); vWN = normalize(mat3(modelMatrix) * normal);
  vec4 w = modelMatrix * vec4(position, 1.); vWorldE = w.xyz; vVP = (viewMatrix * w).xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const EYE_FRAG = /* glsl */`
uniform float uBlink; uniform vec3 uLidCol; uniform vec3 uAmb; uniform vec3 uSunLin; uniform vec3 uInk; uniform mat4 uHeadInv;
varying vec3 vLocal; varying vec3 vNV; varying vec3 vWorldE; varying vec3 vWN; varying vec3 vVP;
float aastep(float e, float x) { float w = fwidth(x) * .75; return smoothstep(e - w, e + w, x); }
void main() {
  // (revision 2) clipped to the head: a fragment whose view ray misses her head (an ellipsoid a little bigger than the
  // skull, uHeadInv maps it to the unit sphere) is the far eye standing off the silhouette in a 3/4 view, so it goes
  vec3 ro = (uHeadInv * vec4(cameraPosition, 1.)).xyz, rd = normalize((uHeadInv * vec4(vWorldE - cameraPosition, 0.)).xyz);
  float hb = dot(ro, rd), hc = dot(ro, ro) - 1.;
  if (hc > 0. && hb * hb - hc < 0.) discard;
  vec3 p = normalize(vLocal);
  vec3 n = normalize(vNV);
  vec3 dark = vec3(.018, .010, .006), warm = vec3(.36, .14, .05);
  vec3 c = mix(dark, warm, smoothstep(-.05, -.75, p.y) * smoothstep(.2, .7, p.z) * .9);
  c += (uAmb * .05) * smoothstep(.2, .85, n.y);
  float h1 = aastep(.962, dot(n, normalize(vec3(-.45, .52, 1.))));
  float h2 = aastep(.992, dot(n, normalize(vec3(.32, -.34, 1.))));
  vec3 hl = vec3(1.25, 1.18, 1.05) * (.75 + .25 * length(uSunLin) / 2.6);
  c = mix(c, hl, max(h1, h2 * .85));
  float lower = -.5 + .2 * (1. - p.x * p.x * 1.6);
  float upper = mix(1.1, lower + .05, uBlink);
  float lid = 1. - aastep(lower, p.y) + aastep(upper, p.y);
  float wrap = clamp((dot(normalize(vWN), normalize(uSunDir)) + .5) / 1.5, 0., 1.);
  vec3 lidC = uLidCol * (uAmb + uSunLin * (.45 + .55 * wrap)) * RECIPROCAL_PI;
  c = mix(c, lidC, clamp(lid, 0., 1.));
  float edge = min(abs(p.y - lower), uBlink > .02 ? abs(p.y - upper) : 1.);
  float line = 1. - aastep(.035, edge);
  c = mix(c, uInk, line * .9 * step(-.95, p.z));
  // its outline drawn on itself (an outline hull could not be clipped with it): ink where the eye turns from the camera
  float ndv = dot(n, normalize(-vVP));
  c = mix(c, uInk, 1. - aastep(.34, ndv));
  vec3 v = vWorldE - cameraPosition; float d = length(v);
  float f = 1. - exp(-pow(uFogDensity * d, uFogExp));
  c = mix(c, lbFogColor(v / d), f);
  gl_FragColor = vec4(c, 1.);
}`;
// the eye's light follows the mood: the scene's hemisphere and sun, read once a frame (found once per scene)
const eyeAmb = { value: new THREE.Color(1, 1, 1) }, eyeSun = { value: new THREE.Color(2.4, 2.3, 2.1) }, eyeInk = { value: new THREE.Color(PAL.ink) };
const lightsOf = new WeakMap(); let eyeFrame = -1;
// the head ellipsoid in the head bone's frame: the skull, widened over the cheeks and stretched to the muzzle
const HEAD_ELL = new THREE.Matrix4();
function eyeBefore(renderer, scene, camera, geometry, material) {
  const head = this.parent; if (head) material.uniforms.uHeadInv.value.multiplyMatrices(head.matrixWorld, HEAD_ELL).invert();
  const f = renderer.info.render.frame; if (f === eyeFrame) return; eyeFrame = f;
  let L = lightsOf.get(scene);
  if (!L || (!L.hemi && f % 120 === 0)) { L = { hemi: null, sun: null }; scene.traverse(o => { if (o.isHemisphereLight && !L.hemi) L.hemi = o; else if (o.isDirectionalLight && (!L.sun || o.castShadow && !L.sun.castShadow)) L.sun = o; }); lightsOf.set(scene, L); }
  if (L.hemi) eyeAmb.value.copy(L.hemi.color).lerp(L.hemi.groundColor, .35).multiplyScalar(L.hemi.intensity);
  if (L.sun) eyeSun.value.copy(L.sun.color).multiplyScalar(L.sun.intensity);
}
function eyeMaterial(fur) {
  return new THREE.ShaderMaterial({
    uniforms: { ...U, uBlink: { value: 0 }, uLidCol: { value: new THREE.Color(fur.light) }, uAmb: eyeAmb, uSunLin: eyeSun, uInk: eyeInk, uHeadInv: { value: new THREE.Matrix4() } },
    vertexShader: EYE_VERT, fragmentShader: '#include <common>\n' + GLSL_COMMON + EYE_FRAG,
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Small parts: shared geometries and materials, made once.
let parts = null;
function sharedParts() {
  if (parts) return parts;
  HEAD_ELL.compose(new THREE.Vector3(0, .122, .128).sub(BONES[3]), new THREE.Quaternion(), new THREE.Vector3(.072, .066, .076));
  const ear = (() => {   // a rounded leaf, wider at the top, its front pressed into a cup; pink inside, fur outside
    const g = new THREE.SphereGeometry(1, 22, 16); const p = g.attributes.position, n = p.count, inner = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let x = p.getX(i), y = p.getY(i), z = p.getZ(i); const r2 = x * x + y * y, wTop = .82 + .18 * y;
      x *= .025 * wTop; y = y * .029 + .026; z = z * .009 - (z > 0 ? (1 - r2) * .007 : -(1 - r2) * .002);
      p.setXYZ(i, x, y, z); inner[i] = z > -.001 ? sstep(.92, .6, Math.sqrt(r2)) : 0;
    }
    g.computeVertexNormals();
    return furAttrs(g, (x, y, z, o, i) => { o.fur = [.85 + .15 * inner[i], 1, .3]; o.reg = [.3, 0, 0, 0]; o.reg2 = [0, inner[i], 0]; });
  })();
  const paw = (() => {
    const ps = [];
    // (revision 2) a third bigger than the lookbook's, sitting on the ground (its underside at y = 0)
    const pad = new THREE.SphereGeometry(1, 14, 10); pad.scale(.0165, .0095, .025); pad.translate(0, .0085, .002); ps.push(pad);
    for (let t = -1; t <= 1; t++) { const toe = new THREE.SphereGeometry(.0068, 8, 6); toe.translate(t * .0095, .006, .0235 - Math.abs(t) * .004); ps.push(toe); }
    const g = mergeGeometries(ps.map(g => { g.deleteAttribute('uv'); return g; })); g.userData.shared = true; return g;
  })();
  const mouth = (() => {   // a small "w" under the nose, and the philtrum
    const ps = [], tube = pts => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(a => new THREE.Vector3(...a))), 10, .0016, 5, false);
    ps.push(tube([[0, .006, 0], [0, -.002, .001]]));
    for (const s of [-1, 1]) ps.push(tube([[0, -.002, .001], [s * .006, -.007, .0005], [s * .012, -.004, -.002]]));
    const g = mergeGeometries(ps); g.userData.shared = true; return g;
  })();
  const nose = (() => {
    const g = new THREE.SphereGeometry(1, 16, 12); g.scale(.0125, .0095, .0085);
    const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i); p.setX(i, p.getX(i) * (1 + y / .0095 * .35)); }
    g.computeVertexNormals(); g.userData.shared = true; return g;
  })();
  const eye = new THREE.SphereGeometry(EYE_R, 28, 20); eye.userData.shared = true;
  const shine = new THREE.SphereGeometry(.0028, 8, 6); shine.userData.shared = true;
  // the cheek pouch (the fight's carried bags): a round fur ball, light, creamier underneath, with a soft lit patch high on
  // its front (the eye-ring light) so it reads as a full round cheek, not a smudge; its own ink line (revision 2)
  const cheek = furAttrs(new THREE.SphereGeometry(.03, 18, 14), (x, y, z, o) => {
    const up = clamp01(y / .03 * .5 + .5), hi = sstep(.55, .9, (y * .6 + z * .55 + Math.abs(x) * .45) / .03);
    const front = sstep(.1, .8, (z * .7 + Math.abs(x) * .7) / .03);
    o.fur = [.9 + .1 * up, 0, .25]; o.reg = [.3, .12 * up, .2 + .5 * (1 - up), hi]; o.reg2 = [.32 * front * (1 - hi), 0, 0]; });
  // the tail: four tapering segments (fur.js swings and curls them), round caps hide the joints, a darker tuft at the tip
  const TL = .2, NS = 4, L = TL / NS, R0 = .0135, R1 = .0062;   // (revision 2) thicker, so it reads on the cobbles
  const tail = [];
  for (let i = 0; i < NS; i++) {
    const s0 = i / NS, s1 = (i + 1) / NS, r0 = R0 + (R1 - R0) * s0, r1 = R0 + (R1 - R0) * s1, seg = lite ? 7 : 10;
    const ps = [];
    const cyl = new THREE.CylinderGeometry(r1, r0, L, seg, 2, true); cyl.rotateX(-Math.PI / 2); cyl.translate(0, 0, -L / 2); ps.push(cyl);
    const cap = new THREE.SphereGeometry(r0, seg, 6); ps.push(cap);
    if (i === NS - 1) { const tu = new THREE.SphereGeometry(1, seg, 8); tu.scale(.0075, .0075, .022); tu.translate(0, 0, -L - .006); ps.push(tu); }
    const g = mergeGeometries(ps.map(g => { g.deleteAttribute('uv'); return g.index ? g.toNonIndexed() : g; }));
    // the coat's dark along the whole tail (a pale tail vanished on the tan path), deepening to a dark tuft at the tip
    furAttrs(g, (x, y, z, o) => { const s = s0 + (-z / L) * (1 / NS), tip = sstep(.6, .88, s); o.fur = [.9, .15, .6]; o.reg = [0, .7 + .3 * tip, 0, 0]; o.reg2 = [0, 0, .12 + .33 * tip]; });
    g.computeBoundingSphere(); tail.push(g);
  }
  const ramp = toonRamp({ levels: [.62, .85, 1.15], edges: [.35, .7] });
  parts = { ear, paw, mouth, nose, eye, shine, cheek, tail, tailL: L,
    mouthMat: patchMaterial(new THREE.MeshBasicMaterial({ color: PAL.ink }), { fog: true }),
    shineMat: new THREE.MeshBasicMaterial({ color: 0xfff4ea }),
    ramp, skinMat: toonMat(FURS.golden.skin, { grain: false }),
    // the feet (revision 2): a darker, dustier pink than the ears, so they read as feet on the ground and not as dabs
    pawMat: toonMat(0xd98e84, { grain: false }),
    footBlob: blobShadow({ radius: .5, opacity: .5 }),
    whiskerMat: new THREE.LineBasicMaterial({ color: PAL.ink, transparent: true, opacity: .5 }),
  };
  return parts;
}
// the nose in each coat's own skin pink (Walnut's is muted), one material per pink
const noseMats = new Map();
function noseMat(hex) { if (!noseMats.has(hex)) noseMats.set(hex, toonMat(hex, { grain: false, ramp: sharedParts().ramp })); return noseMats.get(hex); }
const _noShadow = { get() { return false; }, set() {} };
const noCast = o => { Object.defineProperty(o, 'castShadow', _noShadow); return o; };
// an ink line or a contact shadow keeps its material: a caller that re-skins every mesh (the gold statues) would otherwise
// turn a back-faced outline into a fatter gold body, or a shadow into a floating plate
const lockMat = o => { const m = o.material; Object.defineProperty(o, 'material', { get() { return m; }, set() {} }); return o; };
const inkOn = (mesh, opts) => lockMat(noCast(inkOutline(mesh, opts)));

// ---------------------------------------------------------------------------------------------------------------
// makeStoryGerbil: the group gerbilFrom returns in the storybook look.
export function makeStoryGerbil({ color = 0xd9b07a, scale = 1 } = {}) {
  const P = sharedParts(), F = featureSpots();
  const fur = fursFrom(color);
  const group = new THREE.Group(); group.name = 'gerbil';
  const body = new THREE.Group(); body.name = 'storyBody'; group.add(body);
  const coat = coatUniforms(fur);
  const matFull = lite ? null : furMaterial(false, coat), matCheap = furMaterial(true, coat);
  const geo0 = lite ? bodyGeometry(true) : bodyGeometry(false);
  const mesh = new THREE.SkinnedMesh(geo0, lite ? matCheap : matFull); mesh.name = 'gerbilBody'; mesh.castShadow = !lite; mesh.receiveShadow = false;
  mesh.onBeforeRender = noteCamera; body.add(mesh);
  // bones: root (hips) -> spine -> chest -> head, each placed relative to its parent
  const bones = BONES.map(() => new THREE.Bone()); let prev = null;
  bones.forEach((b, i) => { b.position.copy(BONES[i]); if (prev) b.position.sub(BONES[i - 1]); (prev || body).add(b); prev = b; });
  group.updateMatrixWorld(true); mesh.bind(new THREE.Skeleton(bones));
  const bs = geo0.boundingSphere.clone(); bs.radius *= 1.6; mesh.boundingSphere = bs;
  const ink = new THREE.SkinnedMesh(geo0, inkMaterial(lite ? 2.2 : 2.6)); ink.name = 'ink'; ink.userData.ink = true; noCast(ink); lockMat(ink);
  ink.boundingSphere = bs; ink.onBeforeRender = inkBefore; body.add(ink); ink.bind(mesh.skeleton, mesh.bindMatrix);
  const head = bones[3], hips = bones[0];
  const detail = [], casters = [];   // what the far level hides; the small parts that cast a sun shadow only near
  const inHead = (o, at) => { o.position.copy(at).sub(BONES[3]); head.add(o); return o; };
  // eyes
  const eyeMat = eyeMaterial(fur); const eyes = [];
  for (const s of [-1, 1]) {
    const m = new THREE.Mesh(P.eye, eyeMat); const at = F.eye.clone(); at.x *= s; const axis = F.eyeAxis.clone(); axis.x *= s;
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), axis); m.scale.z = EYE_FLAT; inHead(m, at); noCast(m); m.onBeforeRender = eyeBefore; eyes.push(m);
  }
  // nose (a wrapper: the animator squashes nose.scale.y to .8 and sniffs from there; the mesh undoes the .8)
  const nose = new THREE.Group(); inHead(nose, F.nose); nose.position.z -= .003;
  const noseM = new THREE.Mesh(P.nose, noseMat(fur.skin)); noseM.rotation.x = .25; noseM.scale.y = 1.25; noCast(noseM); nose.add(noseM);
  if (!lite) { detail.push(inkOn(noseM, { px: 1.5 })); const sh = new THREE.Mesh(P.shine, P.shineMat); sh.position.set(-.004, .0035, .0075); noCast(sh); noseM.add(sh); detail.push(sh); }
  const mouth = new THREE.Mesh(P.mouth, P.mouthMat); inHead(mouth, F.mouth); mouth.position.y += .001; mouth.position.z -= .001; noCast(mouth);
  // ears: an outer pivot the animator turns (rest 0), an inner one in the lookbook's pose. ears[0] is her left (-x).
  const earMat = matCheap, ears = [];
  for (const s of [-1, 1]) {
    const piv = new THREE.Group(); const at = F.ear.clone(); at.x *= s; at.y -= .006; inHead(piv, at); piv.userData.rz = 0;
    const inner = new THREE.Group(); inner.rotation.set(-.12, s * .55, -s * .42, 'YXZ'); piv.add(inner);
    const e = new THREE.Mesh(P.ear, earMat); e.castShadow = false; inner.add(e); casters.push(e);
    if (!lite) { const ei = new THREE.Mesh(P.ear, inkMaterial(1.7, .2)); ei.userData.ink = true; noCast(ei); lockMat(ei); inner.add(ei); detail.push(ei); }
    ears.push(piv);
  }
  // whiskers (laptop): three a side
  let whiskers = null;
  if (!lite) {
    const pts = [];
    for (const s of [-1, 1]) for (let i = 0; i < 3; i++) { const a = (i - 1) * .28; pts.push(new THREE.Vector3(s * .016, 0, 0), new THREE.Vector3(s * .072, .004 + a * .05, -.018 - Math.abs(a) * .01)); }
    whiskers = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), P.whiskerMat);
    const at = F.nose.clone(); at.y -= .008; at.z -= .016; inHead(whiskers, at); detail.push(whiskers);
  }
  // cheek pouches (hidden until the fight fills them)
  const cheekMat = matCheap, cheeks = [];
  for (const s of [-1, 1]) {
    const c = new THREE.Mesh(P.cheek, cheekMat); inHead(c, new THREE.Vector3(s * .05, .098, .128)); c.visible = false; c.castShadow = !lite; cheeks.push(c);
    inkOn(c, { px: lite ? 1.6 : 2, maxWorld: .02 });   // its own continuous line (on the iPad too: a full cheek is the fight's main cue)
  }
  // the tail, from the hips: fur.js's makeTail layout (root.userData.segs, each with a rest rotation.x)
  const tailMat = matCheap;
  const tail = new THREE.Group(); tail.name = 'tail'; tail.position.copy(new THREE.Vector3(0, .052, -.162)).sub(BONES[0]); hips.add(tail);
  const segs = []; let par = tail;
  P.tail.forEach((g, i) => {
    const seg = new THREE.Group(); seg.position.z = i ? -P.tailL : 0; par.add(seg);
    // its ink on both laptop levels (revision 2: a tail with no line vanished on the road); the iPad keeps it bare
    const m = new THREE.Mesh(g, tailMat); m.castShadow = false; seg.add(m); casters.push(m); if (!lite) inkOn(m, { px: 1.8, maxWorld: .012 });
    segs.push(seg); par = seg;
  });
  [.32, -.42, -.32, -.18].forEach((rx, i) => { segs[i].rotation.x = segs[i].userData.rx = rx; });
  tail.userData.segs = segs;
  // the soft blob under her (stays in the group's ground frame; fur.js leaves noFit children alone)
  // (its material is locked: a caller that re-skins every mesh, like the gold statues, would turn it into a floating plate)
  const blob = lockMat(noCast(blobShadow({ radius: .11, opacity: .42, squash: 1.7 }))); blob.position.set(0, .012, -.01); group.add(blob);

  const ud = group.userData;
  Object.assign(ud, { body, mat: matFull || matCheap, cheeks, ears, nose, tail, whiskers, eyes, dressed: true, storyGerbil: true });
  ud.story = { fur, coat, eyeMat, mesh, ink, matFull, matCheap, detail, casters, level: lite ? 1 : 0, blink: 0, blinkT: 1 + Math.random() * 3, skin: P.pawMat, noseM, feet: [] };
  if (!lite) setLevel(ud.story, 1);   // start far; the first tick picks
  group.scale.setScalar(scale);
  return group;
}
function setLevel(st, level) {
  if (st.level === level || lite) return; st.level = level;
  const far = level === 1, g = bodyGeometry(far);
  st.mesh.geometry = g; st.ink.geometry = g; st.mesh.material = far ? st.matCheap : st.matFull;
  for (const o of st.detail) o.visible = !far;   // (the feet's contact shadows come back on the next tick, if grounded)
  for (const o of st.casters) o.castShadow = !far;
}

// furify's handle for her: no shells (the look is the shader), but the same methods, and setColor recolours the coat.
export function storyFurHandle(group) {
  const st = group.userData.story;
  const h = {
    mesh: st.mesh, material: st.mesh.material, stats: { story: true }, triangles: st.mesh.geometry.index.count / 3,
    setVelocity() { return h; }, setTime() { return h; }, setLength() { return h; },
    setColor(c) { const hex = c?.isColor ? c.getHex() : typeof c === 'number' ? c : new THREE.Color(c).getHex(); st.fur = fursFrom(hex); setCoat(st.coat, st.fur); st.eyeMat.uniforms.uLidCol.value.set(st.fur.light); st.noseM.material = noseMat(st.fur.skin); return h; },
    dispose() { if (group.userData.fur === h) delete group.userData.fur; },
  };
  group.userData.fur = h; return h;
}

// A foot for addPaws: the lookbook's pad and toes, a third bigger, in a dustier pink; ink only on the near level; and
// (laptop) a small contact shadow under it that tickStory hides while the foot is off the ground (stand, groom, a hop).
export function storyFoot(group, front) {
  const P = sharedParts(), st = group.userData.story;
  const m = new THREE.Mesh(P.paw, P.pawMat); m.castShadow = false; if (front) m.scale.setScalar(.85);
  if (!lite) {
    const k = inkOn(m, { px: 1.5 }); st.detail.push(k); k.visible = st.level === 0;
    const b = lockMat(noCast(new THREE.Mesh(P.footBlob.geometry, P.footBlob.material))); b.scale.set(.056, 1, .072); b.position.set(0, .0012, .004);
    b.renderOrder = 1; b.userData.noFit = true; m.add(b); st.feet.push(b); st.detail.push(b); b.visible = st.level === 0;
  }
  return m;
}

// Per frame (from animateGerbil): blinks; and the level of detail by distance to the last camera that drew a gerbil.
const camPos = new THREE.Vector3(); let camSeen = false;
const _wp = new THREE.Vector3();
function noteCamera(renderer, scene, camera) { camPos.setFromMatrixPosition(camera.matrixWorld); camSeen = true; }
export function tickStory(group, dt) {
  const st = group.userData.story; if (!st) return;
  st.blinkT -= dt;
  if (st.blinkT <= 0) { st.blink = .15; st.blinkT = Math.random() < .2 ? .28 : 2 + Math.random() * 3; }
  const bk = st.blink > 0 ? Math.sin(Math.PI * (1 - st.blink / .15)) : 0; st.blink = Math.max(0, st.blink - dt);
  st.eyeMat.uniforms.uBlink.value = bk;
  if (!lite && camSeen) {
    group.getWorldPosition(_wp); const k = _wp.distanceTo(camPos) / (Math.abs(group.scale.x) || 1);
    if (st.level === 0 && k > 6.5) setLevel(st, 1); else if (st.level === 1 && k < 5.5) setLevel(st, 0);
  }
  // a foot's contact shadow shows only while that foot is on the ground (last frame's matrices: no allocation)
  if (st.level === 0 && st.feet.length) {
    const gy = group.matrixWorld.elements[13], lim = .008 * (Math.abs(group.scale.y) || 1);
    for (const b of st.feet) b.visible = b.matrixWorld.elements[13] - gy < lim;
  }
}
