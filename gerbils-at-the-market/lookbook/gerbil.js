// The lookbook's gerbil: the storybook heroine, and the set she stands on. CC0: every line written for this game.
//
// WHY: the game's gerbil (parts.js gerbilFrom + props.js dressGerbil + fur.js shell fur) is a low-poly scanned hamster under
// realistic shell fur. From the play camera it reads as a brown smudge with dots for eyes (ART-DIRECTION, "the heroes
// can't be read"). This file draws her the way a picture book would: a round, clean silhouette, a face a 5-year-old reads
// from across the room (big glossy eyes with a highlight, a soft lower lid, pink nose, a small mouth, blush), soft fur
// light (wrap, a warm terminator, warm under-shading, a back-lit rim that glows at golden hour, ears that glow through),
// painted fur strokes in the light/shade edge, and a hand-weighted ink line.
//
//   makeStoryGerbil({ fur = FURS.golden, cheap = isTouch })  -> gerbil
//     gerbil.group                the Object3D to place (origin on the ground under her middle, nose toward +z)
//     gerbil.update(dt, { speed = 0 (m/s along her nose), stand = 0..1 (target) })   call every frame
//     gerbil.state                the animator's numbers (wStand, move, phase, blink...), for a HUD or a test
//   FURS                          four-hex fur sets (light, base, dark, belly) + blush, per ART-DIRECTION rule 1
//   buildGerbilScene(stage, { cheap })  -> { update(dt, t) }   the whole lookbook page: the set, three of her (idle,
//                                 walking, standing up) on the right, the game's own gerbil doing the same on the left
//
// How she's made (all in code, no model file):
//   Body: a signed distance field of blended ellipsoids (rump, belly, haunches, chest ruff, head, cheeks, muzzle), with a
//     fringe of tufts on the cheeks. It is turned into a mesh by lofting rings along a curved spine: each ring vertex
//     marches in from outside along its ring-plane ray to the outermost zero crossing. That gives clean ring topology for
//     skinning and exact normals (the field's gradient). Ambient occlusion and the fur colour regions (darker back,
//     cream belly and muzzle, pale eye rings, pink blush) are baked into vertex attributes from the same field.
//   Rig: three bones (hips at the hind feet, chest, head), linear skinning with smooth weights. The ears, eyes, nose,
//     mouth and whiskers hang from the head bone. Paws (one InstancedMesh) and the tail (a tube rebuilt each frame) are
//     placed in the ground's frame, so the feet stay planted and the tail rests on the floor whatever the body does.
//   Animator: ours, the same approach as fur.js (stride-driven phase, diagonal-pair walk, the stand-up as a rear about the
//     hind feet with the head kept level, eased weights, quick head turns, breathing), plus blinks and ear flicks.
//
// The cheap path (touch, or ?cheap=1): coarser body (44x30 rings vs 96x60), no painted fur strokes (no noise in the fur
//   fragment shader), tail 10x6 instead of 18x8, no whiskers. Same silhouette, face and light.

import { THREE, U, PAL, GLSL_COMMON, isTouch, patchMaterial, toonMat, toonRamp, inkOutline, blobShadow } from './common.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const lin = h => new THREE.Color(h);                  // sRGB hex -> linear working colour
const clamp01 = x => x < 0 ? 0 : x > 1 ? 1 : x;
const sstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const ease = (cur, to, rate, dt) => cur + (to - cur) * (1 - Math.exp(-rate * dt));
const TAU = Math.PI * 2;

// Fur sets: light, base, dark, belly (ART-DIRECTION rule 1), plus the cheek blush and the bare skin (ears, nose, paws).
export const FURS = {
  golden: { light: 0xf7e4c2, base: 0xe0b783, dark: 0xb5824f, belly: 0xfff6e6, blush: 0xf2a296, skin: 0xf2aaa8 },
  cream: { light: 0xfff3dc, base: 0xf1d6a8, dark: 0xd4ab72, belly: 0xfffaf0, blush: 0xf5a99a, skin: 0xf6b2ac },
  cocoa: { light: 0xd9a77a, base: 0xa86e45, dark: 0x6e4126, belly: 0xf4e2c6, blush: 0xe98f80, skin: 0xe89c98 },
  silver: { light: 0xeeeae2, base: 0xc9c2b6, dark: 0x8d8579, belly: 0xfbf8f2, blush: 0xf0a4a0, skin: 0xf1aeb0 },
};

// ---------------------------------------------------------------------------------------------------------------
// The shape: a signed distance field in metres (nose toward +z, ground at y = 0). The ellipsoid distance is the usual
// bound k0(k0-1)/k1; the blends are the polynomial smooth-min. Both are published ideas, written here from scratch.
function sdEll(x, y, z, c, r) {
  const ax = (x - c[0]) / r[0], ay = (y - c[1]) / r[1], az = (z - c[2]) / r[2];
  const k0 = Math.sqrt(ax * ax + ay * ay + az * az), bx = ax / r[0], by = ay / r[1], bz = az / r[2];
  const k1 = Math.sqrt(bx * bx + by * by + bz * bz);
  return k1 < 1e-9 ? -Math.min(r[0], r[1], r[2]) : k0 * (k0 - 1) / k1;
}
function smin(a, b, k) { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * .25; }
function smax(a, b, k) { return -smin(-a, -b, k); }

const S = { // [centre, radii]
  rump: [[0, .077, -.082], [.082, .077, .1]],
  belly: [[0, .074, .016], [.071, .067, .078]],
  haunch: [[.05, .06, -.098], [.042, .048, .058]],
  ruff: [[0, .083, .084], [.05, .048, .036]],
  head: [[0, .126, .114], [.066, .061, .062]],
  cheek: [[.035, .104, .136], [.035, .032, .033]],
  muzzle: [[0, .107, .168], [.032, .028, .031]],
};
// Tufts: a fringe of soft points round the back of each cheek and down the chest ruff (the painted "this is fur" cue).
function tuft(x, y, z) {
  const ax = Math.abs(x), c = S.cheek[0];
  // cheek fringe: points round the cheek's rim in the side plane, strongest at its back and underside
  const dy = y - c[1], dz = z - c[2], a = Math.atan2(dy, dz);
  const backness = sstep(.2, .9, -(dz * .8 + dy * .9) / .03) * sstep(.015, .045, ax);
  const tw = 1 - Math.abs(((a * 7 / TAU) % 1 + 1) % 1 * 2 - 1);
  let t = backness * Math.pow(tw, 2.2) * .0055;
  // chest ruff: a short fringe pointing down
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
  d = smax(d, .017 - y, .022);                       // a soft flat belly, so she sits on the floor
  if (withTufts) d -= tuft(x, y, z);
  return d;
}
function sdfNormal(x, y, z, out) {
  const e = .0012;
  out.set(bodySDF(x + e, y, z) - bodySDF(x - e, y, z), bodySDF(x, y + e, z) - bodySDF(x, y - e, z), bodySDF(x, y, z + e) - bodySDF(x, y, z - e));
  return out.normalize();
}
// march from p along dir to the surface (p inside), the outermost crossing within tMax
function toSurface(p, dir, tMax = .14) {
  let t = tMax, prev = t;
  while (t > 0 && bodySDF(p.x + dir.x * t, p.y + dir.y * t, p.z + dir.z * t) > 0) { prev = t; t -= .0018; }
  if (t <= 0) return bodySDF(p.x, p.y, p.z) > 0 ? 0 : 0;
  let lo = t, hi = prev;                              // lo inside, hi outside
  for (let i = 0; i < 14; i++) { const m = (lo + hi) / 2; if (bodySDF(p.x + dir.x * m, p.y + dir.y * m, p.z + dir.z * m) > 0) hi = m; else lo = m; }
  return (lo + hi) / 2;
}

// value noise for painted edges (JS side; ours)
function hash3(x, y, z) { let h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return h - Math.floor(h); }
function vnoise(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z); let fx = x - ix, fy = y - iy, fz = z - iz;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
  const L = (a, b, t) => a + (b - a) * t, h = (i, j, k) => hash3(ix + i, iy + j, iz + k);
  return L(L(L(h(0, 0, 0), h(1, 0, 0), fx), L(h(0, 1, 0), h(1, 1, 0), fx), fy), L(L(h(0, 0, 1), h(1, 0, 1), fx), L(h(0, 1, 1), h(1, 1, 1), fx), fy), fz);
}

// Features placed on the real surface: march from inside a part along a direction to the skin.
function surfacePoint(from, dir) { const d = dir.clone().normalize(), t = toSurface(from, d, .12); return from.clone().addScaledVector(d, t); }
const HEAD_C = new THREE.Vector3(...S.head[0]);
const EYE_R = .0215;
function featureSpots() {
  const eyeDir = new THREE.Vector3(.56, .34, .76);
  const eyeSurf = surfacePoint(HEAD_C, eyeDir), eN = sdfNormal(eyeSurf.x, eyeSurf.y, eyeSurf.z, new THREE.Vector3());
  const eye = eyeSurf.clone().addScaledVector(eN, -EYE_R * .42);
  const eyeAxis = eN.clone().lerp(new THREE.Vector3(0, 0, 1), .3).normalize();
  const nose = surfacePoint(new THREE.Vector3(0, .108, .16), new THREE.Vector3(0, .12, 1));
  const mouth = surfacePoint(new THREE.Vector3(0, .1, .15), new THREE.Vector3(0, -.55, 1));
  const ear = surfacePoint(HEAD_C, new THREE.Vector3(.62, .8, -.18));
  const blush = surfacePoint(new THREE.Vector3(.03, .1, .135), new THREE.Vector3(1, -.35, .35));
  return { eye, eyeAxis, nose, mouth, ear, blush };
}

// ---------------------------------------------------------------------------------------------------------------
// The body mesh: rings lofted along the spine.
const SPINE = [[0, .074, -.16], [0, .079, -.075], [0, .08, .015], [0, .11, .1], [0, .107, .172]].map(a => new THREE.Vector3(...a));
const BONE_AT = { hips: new THREE.Vector3(0, .042, -.1), chest: new THREE.Vector3(0, .08, -.018), head: new THREE.Vector3(0, .062, .088) };   // the head pivots low in the throat: nodding stretches the nape instead of folding the throat into the chest

function buildBody(fur, nu, nv) {
  const curve = new THREE.CatmullRomCurve3(SPINE, false, 'centripetal');
  // The rings are parallel slices (z = const), centred on the spine. Rings square to a curved spine cross each other on
  // its concave side (under the throat and chest) and turn those faces inside out: hidden while she's on all fours,
  // a dark hole (the ink hull showing through) the moment she stands up. Parallel slices can never cross.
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
  const C = { light: lin(fur.light), base: lin(fur.base), dark: lin(fur.dark), belly: lin(fur.belly), blush: lin(fur.blush) };
  const cols = nv + 1, count = (nu + 1) * cols;
  const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), col = new Float32Array(count * 3), aFur = new Float32Array(count * 3);
  const si = new Uint16Array(count * 4), sw = new Float32Array(count * 4);
  const P = new THREE.Vector3(), Sv = new THREE.Vector3(), T = new THREE.Vector3(), X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(), D = new THREE.Vector3(), N = new THREE.Vector3(), c = new THREE.Color();
  const eyeL = F.eye.clone(), eyeR = F.eye.clone(); eyeR.x = -eyeR.x;
  for (let i = 0; i <= nu; i++) {
    const s = .5 - .5 * Math.cos(Math.PI * i / nu);        // denser at the nose and the rump
    let cap = null; if (i === 0) cap = tip0; if (i === nu) cap = tip1;
    centreAt(tip0.z + (tip1.z - tip0.z) * s, P); T.copy(Zf); Y.crossVectors(T, X).normalize();
    for (let j = 0; j <= nv; j++) {
      const k = i * cols + j, a = (j % nv) / nv * TAU;
      let x, y, z;
      if (cap) { x = cap.x; y = cap.y; z = cap.z; }
      else { D.copy(X).multiplyScalar(Math.cos(a)).addScaledVector(Y, Math.sin(a)); const t = toSurface(P, D); x = P.x + D.x * t; y = P.y + D.y * t; z = P.z + D.z * t; }
      pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z;
      sdfNormal(x, y, z, N); nor[k * 3] = N.x; nor[k * 3 + 1] = N.y; nor[k * 3 + 2] = N.z;
      // ambient occlusion from the field (four steps out along the normal), then contact darkening near the floor
      let occ = 0; for (let m = 1; m <= 4; m++) { const h = .007 * m; occ += (h - Math.max(bodySDF(x + N.x * h, y + N.y * h, z + N.z * h, false), 0)) / h * Math.pow(.5, m); }
      let ao = clamp01(1 - 1.5 * occ) * (.5 + .5 * sstep(.004, .05, y));
      // colour regions, with painted (noisy) edges
      const wob = (vnoise(x * 70, y * 70, z * 70) - .5) * .22 + (vnoise(x * 190, y * 190, z * 190) - .5) * .08;
      const head = sstep(.05, .085, z + (y - .1) * .3);
      c.copy(C.base).lerp(C.light, head * .55);
      const back = sstep(.55, .9, N.y + wob * .6) * sstep(.045, .012, Math.abs(x) + wob * .01) * (1 - head * .8);
      c.lerp(C.dark, back * .8);
      const bellyS = -N.y * .95 + .45 * clamp01(N.z) * sstep(.12, .07, y) * sstep(-.02, .06, z) + .22 * sstep(.085, .045, y) - .05 + wob;
      const muz = sstep(.034, .016, Math.hypot(x * .8, (y - .098) * 1.1, z - .165)) + sstep(.05, .02, Math.hypot(x, (y - .085) * .8, z - .14)) * sstep(.0, .3, -N.y + .2);
      const belly = Math.max(sstep(-.02, .08, bellyS), clamp01(muz + wob * .5));
      c.lerp(C.belly, belly);
      Sv.set(x, y, z);   // never P: P is this ring's centre, and every later ray of the ring starts from it
      const ring = Math.max(sstep(.034, .022, eyeL.distanceTo(Sv) + wob * .02), sstep(.034, .022, eyeR.distanceTo(Sv) + wob * .02));
      c.lerp(C.light, ring * .85);
      const bl = sstep(.022, .006, Math.hypot(Math.abs(x) - F.blush.x, y - F.blush.y, z - F.blush.z));
      c.lerp(C.blush, bl * .75);
      col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b;
      // aFur: ao, see-through (0 on the body), fur-stroke strength (a cleaner face)
      aFur[k * 3] = ao; aFur[k * 3 + 1] = 0; aFur[k * 3 + 2] = (1 - head * .55) * (1 - bl);
      // skin weights: hips / chest / head
      const wh = sstep(.03, .1, z + (y - .1) * .35), wc = (1 - wh) * sstep(-.11, -.01, z), wp = 1 - wh - wc;
      si.set([0, 1, 2, 0], k * 4); sw.set([wp, wc, wh, 0], k * 4);
    }
  }
  const idx = [];
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const a = i * cols + j, b = a + 1, d = a + cols, e = d + 1;
    idx.push(a, d, b, b, d, e);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('aFur', new THREE.BufferAttribute(aFur, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  g.setIndex(idx);
  // ring winding depends on the frame's handedness: make the faces point out
  g.computeBoundingSphere(); fixWinding(g);
  return { geo: g, F };
}
function fixWinding(g) {
  const p = g.attributes.position, n = g.attributes.normal, ix = g.index.array; let out = 0, tot = 0;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), fn = new THREE.Vector3();
  for (let t = 0; t < ix.length; t += 3 * 17) {
    a.fromBufferAttribute(p, ix[t]); b.fromBufferAttribute(p, ix[t + 1]); c.fromBufferAttribute(p, ix[t + 2]);
    fn.subVectors(b, a).cross(c.sub(a)); if (fn.lengthSq() < 1e-14) continue;
    tot++; if (fn.dot(new THREE.Vector3().fromBufferAttribute(n, ix[t])) > 0) out++;
  }
  if (out < tot / 2) for (let t = 0; t < ix.length; t += 3) { const s = ix[t + 1]; ix[t + 1] = ix[t + 2]; ix[t + 2] = s; }
}

// ---------------------------------------------------------------------------------------------------------------
// The fur material: MeshToon (so three does the skinning, the shadows and the hemisphere light) with its light functions
// replaced by ours, joined to the stage's fog and uniforms through patchMaterial.
const FUR_LIGHT = /* glsl */`
varying vec3 vViewPosition;
varying vec3 vFur;
uniform vec3 uGbWarm; uniform vec3 uGbUnder; uniform float uGbRim;
struct ToonMaterial { vec3 diffuseColor; };
float gbStep(float x, float e, float s) { return smoothstep(e - s, e + s, x); }
void RE_Direct_Toon(const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in ToonMaterial material, inout ReflectedLight reflectedLight) {
  vec3 N = geometryNormal, L = directLight.direction, V = geometryViewDir;
  float nl = dot(N, L);
  float w = (nl + .5) / 1.5 + lbRampJitter;                         // wrap: fur lets light round the terminator
  float lit = .30 + .34 * gbStep(w, .34, .07) + .36 * gbStep(w, .62, .09); // two soft painted steps
  float term = gbStep(w, .2, .14) * (1. - gbStep(w, .56, .16));     // the band where light meets shade
  vec3 c = material.diffuseColor;
  // cream fur (belly, muzzle) stays cream: less of the orange edge bleed, and its shade lifted (a belly is never a hole)
  float cream = smoothstep(.6, .78, min(c.r, min(c.g, c.b)) / max(max(c.r, c.g), 1e-3));
  lit = mix(lit, max(lit, .62), cream * .7);
  vec3 direct = c * lit + uGbWarm * c * term * .7 * (1. - .8 * cream);   // warm bleed at the edge (the subsurface cheat)
  float ao = vFur.x;
  // back-lit rim: a fresnel edge, on the sun's side, much stronger when the sun is behind her
  float fr = pow(1. - clamp(dot(N, V), 0., 1.), 3.);
  float back = pow(clamp(dot(-V, L), 0., 1.), 1.4);
  float rim = fr * (gbStep(nl, -.1, .3) * .7 + back * 2.2 + .35) * uGbRim;
  vec3 rimC = (c * .55 + .5) * rim;
  // thin parts (the ears) glow when the sun shines through them
  float thru = vFur.y * pow(clamp(dot(-V, L), 0., 1.), 1.5) * 1.6 + vFur.y * .18 * gbStep(-nl, 0., .4);
  // the golden sun would dye a cream belly peach: on cream fur, take the light's brightness more than its colour
  vec3 lc = mix(directLight.color, vec3(dot(directLight.color, vec3(.2126, .7152, .0722))) * vec3(1., .94, .82), cream * .5);
  vec3 o = lc * (direct * mix(1., ao, .45) + rimC + uGbWarm * c * thru);
  reflectedLight.directDiffuse += o * RECIPROCAL_PI;
}
void RE_IndirectDiffuse_Toon(const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in ToonMaterial material, inout ReflectedLight reflectedLight) {
  vec3 upV = normalize((viewMatrix * vec4(0., 1., 0., 0.)).xyz);
  float up = dot(geometryNormal, upV);
  vec3 under = mix(uGbUnder, vec3(1.), smoothstep(-.75, .4, up));   // warm under-shading: the belly sits in warm shade
  reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert(material.diffuseColor) * under * mix(.35, 1., vFur.x) * 1.25;
}
#define RE_Direct RE_Direct_Toon
#define RE_IndirectDiffuse RE_IndirectDiffuse_Toon
`;
// painted fur strokes: noise stretched nose-to-tail in her rest pose (so strokes don't swim), fading by pixel footprint;
// it shifts the albedo a little and the light/shade edge a lot, so the terminator breaks into clumps of fur.
const FUR_STROKES = /* glsl */`
#ifndef GB_CHEAP
{ vec3 q = vGbObj * vec3(150., 120., 40.);
  float s = lbNoise(q) * .6 + lbNoise(q * 2.1 + 7.3) * .4;
  float fp = length(fwidth(q));
  float k = (s - .5) * (1. - smoothstep(.5, 1.4, fp)) * vFur.z;
  diffuseColor.rgb *= 1. + k * .2;
  lbRampJitter = k * .3; }
#endif
`;
const furUniforms = { uGbWarm: { value: lin(0xff6a2a) }, uGbUnder: { value: lin(0xc07a4e) }, uGbRim: { value: 1 } };
function furMaterial(cheap, extra = '') {
  const m = new THREE.MeshToonMaterial({ color: 0xffffff, vertexColors: true });
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, furUniforms);
    sh.vertexShader = 'attribute vec3 aFur;\nvarying vec3 vFur;\nvarying vec3 vGbObj;\n' + sh.vertexShader
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFur = aFur; vGbObj = position;');
    sh.fragmentShader = (cheap ? '#define GB_CHEAP\n' : '') + 'varying vec3 vGbObj;\n' + sh.fragmentShader
      .replace('#include <lights_toon_pars_fragment>', FUR_LIGHT)
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + FUR_STROKES);
  };
  patchMaterial(m, { fog: true });
  // patchMaterial keys programs by its own feature set; ours differ, so say so (else a plain fog toon could share it)
  const k = m.customProgramCacheKey; m.customProgramCacheKey = () => k.call(m) + '|gbfur' + (cheap ? 'c' : '') + extra;
  return m;
}

// The ink: an inverted hull that works on skinned and changing geometry (common.js's inkOutline welds a copy, which a
// skinned body or a rebuilt tail can't use). Constant CSS-pixel width, thicker on the side away from the sun (the way a
// pen line is weighted in a picture book), with a slow wobble so it looks drawn.
const inkPx = { value: 1 };
function inkMaterial(px, wobble = .35) {
  const m = new THREE.MeshBasicMaterial({ color: PAL.ink, side: THREE.BackSide });
  const own = { uInkPx: { value: px }, uInkDpr: inkPx, uInkWob: { value: wobble } };
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, own);
    sh.vertexShader = 'uniform float uInkPx; uniform float uInkDpr; uniform float uInkWob;\n' + sh.vertexShader.replace('#include <project_vertex>', /* glsl */`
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
  float gbWeight = .72 + .62 * (1. - max(dot(gbW, normalize(uSunDir)), 0.));
  gbWeight *= 1. + uInkWob * (lbNoise(position * 70.) - .5);
  gl_Position.xy += gbDir * uInkPx * uInkDpr * gbWeight * 2. / uRes * gl_Position.w;
}`);
  };
  patchMaterial(m, { fog: true });
  const k = m.customProgramCacheKey; m.customProgramCacheKey = () => k.call(m) + '|gbink';
  return m;
}

// The eye: one sphere, everything drawn in its fragment shader. Eye-local +z looks out of the face.
const EYE_VERT = /* glsl */`
varying vec3 vLocal; varying vec3 vNV; varying vec3 vWorldE; varying vec3 vWN;
void main() {
  vLocal = position; vNV = normalize(normalMatrix * normal); vWN = normalize(mat3(modelMatrix) * normal);
  vec4 w = modelMatrix * vec4(position, 1.); vWorldE = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const EYE_FRAG = /* glsl */`
uniform float uBlink; uniform vec3 uLidCol; uniform vec3 uAmb; uniform vec3 uSunLin; uniform vec3 uInk;
varying vec3 vLocal; varying vec3 vNV; varying vec3 vWorldE; varying vec3 vWN;
float aastep(float e, float x) { float w = fwidth(x) * .75; return smoothstep(e - w, e + w, x); }
void main() {
  vec3 p = normalize(vLocal);
  vec3 n = normalize(vNV);
  // the eyeball: near-black brown with a warm glow pooled at the bottom (light bouncing into the lens) and a soft
  // reflection of the sky across the top: the "wet" look, without any real reflection
  vec3 dark = vec3(.018, .010, .006), warm = vec3(.36, .14, .05);
  vec3 c = mix(dark, warm, smoothstep(-.05, -.75, p.y) * smoothstep(.2, .7, p.z) * .9);
  c += (uAmb * .05) * smoothstep(.2, .85, n.y);
  // two highlights in view space, so the eye always catches the light: a big one up-left, a small one low-right
  float h1 = aastep(.962, dot(n, normalize(vec3(-.45, .52, 1.))));
  float h2 = aastep(.992, dot(n, normalize(vec3(.32, -.34, 1.))));
  vec3 hl = vec3(1.25, 1.18, 1.05) * (.75 + .25 * length(uSunLin) / 2.6);
  c = mix(c, hl, max(h1, h2 * .85));
  // the lids: a soft lower lid arched up in the middle (the happy face), the upper lid drops in a blink
  float lower = -.5 + .2 * (1. - p.x * p.x * 1.6);
  float upper = mix(1.1, lower + .05, uBlink);
  float lid = 1. - aastep(lower, p.y) + aastep(upper, p.y);
  float wrap = clamp((dot(normalize(vWN), normalize(uSunDir)) + .5) / 1.5, 0., 1.);
  vec3 lidC = uLidCol * (uAmb + uSunLin * (.45 + .55 * wrap)) * RECIPROCAL_PI;
  c = mix(c, lidC, clamp(lid, 0., 1.));
  float edge = min(abs(p.y - lower), uBlink > .02 ? abs(p.y - upper) : 1.);
  float line = 1. - aastep(.035, edge);
  c = mix(c, uInk, line * .9 * step(-.95, p.z));
  // fog, the stage's way (the eye is close; this keeps far gerbils honest)
  vec3 v = vWorldE - cameraPosition; float d = length(v);
  float f = 1. - exp(-pow(uFogDensity * d, uFogExp));
  c = mix(c, lbFogColor(v / d), f);
  gl_FragColor = vec4(c, 1.);
}`;
function eyeMaterial(fur) {
  return new THREE.ShaderMaterial({
    uniforms: { ...U, uBlink: { value: 0 }, uLidCol: { value: lin(fur.light) }, uAmb: { value: new THREE.Color(1, 1, 1) },
      uSunLin: { value: new THREE.Color(1, 1, 1) }, uInk: { value: lin(PAL.ink) } },
    vertexShader: EYE_VERT, fragmentShader: '#include <common>\n' + GLSL_COMMON + EYE_FRAG,
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Small parts
function earGeometry(fur) {
  const g = new THREE.SphereGeometry(1, 22, 16); const p = g.attributes.position, n = p.count;
  const col = new Float32Array(n * 3), aFur = new Float32Array(n * 3), cIn = lin(fur.skin), cOut = lin(fur.base).lerp(lin(fur.light), .3), c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const r2 = x * x + y * y;
    // a rounded leaf, wider at the top; its front pressed in to a cup
    const wTop = .82 + .18 * y;
    x *= .025 * wTop; y = y * .029 + .026; z = z * .009 - (z > 0 ? (1 - r2) * .007 : -(1 - r2) * .002);
    p.setXYZ(i, x, y, z);
    const inner = z > -.001 ? sstep(.92, .6, Math.sqrt(r2)) : 0;
    c.copy(cOut).lerp(cIn, inner); col.set([c.r, c.g, c.b], i * 3);
    aFur.set([.85 + .15 * inner, 1, .3], i * 3);
  }
  g.computeVertexNormals();
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('aFur', new THREE.BufferAttribute(aFur, 3));
  return g;
}
function pawGeometry() {
  const parts = [];
  const pad = new THREE.SphereGeometry(1, 14, 10); pad.scale(.0125, .0075, .019); pad.translate(0, .006, .002); parts.push(pad);
  for (let t = -1; t <= 1; t++) { const toe = new THREE.SphereGeometry(.0052, 8, 6); toe.translate(t * .0072, .0045, .018 - Math.abs(t) * .003); parts.push(toe); }
  return mergeGeometries(parts.map(g => { g.deleteAttribute('uv'); return g; }));
}
function mouthGeometry() {
  // a small "w": two arcs under the nose, plus the philtrum line, as one thin tube set
  const parts = [];
  const tube = pts => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(a => new THREE.Vector3(...a))), 10, .0016, 5, false);
  parts.push(tube([[0, .006, 0], [0, -.002, .001]]));
  for (const s of [-1, 1]) parts.push(tube([[0, -.002, .001], [s * .006, -.007, .0005], [s * .012, -.004, -.002]]));
  return mergeGeometries(parts);
}

// ---------------------------------------------------------------------------------------------------------------
// makeStoryGerbil
let seedN = 1;
export function makeStoryGerbil({ fur = FURS.golden, cheap = isTouch, daisy = false } = {}) {
  const NU = cheap ? 44 : 96, NV = cheap ? 30 : 60;
  const group = new THREE.Group(); group.name = 'storyGerbil';
  const pose = new THREE.Group(); group.add(pose);
  const { geo, F } = buildBody(fur, NU, NV);
  const furMat = furMaterial(cheap);
  const body = new THREE.SkinnedMesh(geo, furMat); body.castShadow = true; body.receiveShadow = false; body.frustumCulled = false;   // no self-shadow: the painted bands give the form
  // the bones, in the pose frame, at rest
  const hips = new THREE.Bone(), chest = new THREE.Bone(), head = new THREE.Bone();
  hips.position.copy(BONE_AT.hips); chest.position.subVectors(BONE_AT.chest, BONE_AT.hips); head.position.subVectors(BONE_AT.head, BONE_AT.chest);
  hips.add(chest); chest.add(head); pose.add(hips); pose.add(body);
  group.updateMatrixWorld(true); body.bind(new THREE.Skeleton([hips, chest, head]));
  const ink = new THREE.SkinnedMesh(geo, inkMaterial(cheap ? 2.0 : 2.4)); ink.frustumCulled = false; ink.userData.ink = true;
  pose.add(ink); ink.bind(body.skeleton, body.bindMatrix);
  const inHead = (o, at) => { o.position.copy(at).sub(BONE_AT.head); head.add(o); return o; };

  // eyes
  const eyeGeo = new THREE.SphereGeometry(EYE_R, cheap ? 20 : 32, cheap ? 14 : 24);
  const eyes = [];
  for (const s of [1, -1]) {
    const m = new THREE.Mesh(eyeGeo, eyeMaterial(fur)); const at = F.eye.clone(); at.x *= s;
    const axis = F.eyeAxis.clone(); axis.x *= s;
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), axis);
    inHead(m, at); m.castShadow = false; inkOutline(m, { px: 1.7 }); eyes.push(m);
  }
  // nose: a soft rounded triangle, pink, a little gloss
  const noseGeo = new THREE.SphereGeometry(1, 16, 12); noseGeo.scale(.0125, .0095, .0085);
  { const p = noseGeo.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i); p.setX(i, p.getX(i) * (1 + y / .0095 * .35)); } noseGeo.computeVertexNormals(); }
  const nose = inHead(new THREE.Mesh(noseGeo, toonMat(fur.skin, { grain: false, ramp: toonRamp({ levels: [.62, .85, 1.15], edges: [.35, .7] }) })), F.nose);
  nose.position.z -= .003; nose.rotation.x = .25; inkOutline(nose, { px: 1.5 });
  const shine = new THREE.Mesh(new THREE.SphereGeometry(.0028, 8, 6), new THREE.MeshBasicMaterial({ color: 0xfff4ea })); shine.position.set(-.004, .0035, .0075); nose.add(shine);
  // mouth
  const mouth = inHead(new THREE.Mesh(mouthGeometry(), patchMaterial(new THREE.MeshBasicMaterial({ color: PAL.ink }), { fog: true })), F.mouth);
  mouth.position.y += .001; mouth.position.z -= .001;
  // ears
  const earGeo = earGeometry(fur), earMat = furMaterial(cheap, 'ear');
  const ears = [];
  for (const s of [1, -1]) {
    const piv = new THREE.Group(); const at = F.ear.clone(); at.x *= s; at.y -= .006; inHead(piv, at);
    piv.rotation.set(-.12, s * .55, -s * .42, 'YXZ'); piv.userData.base = piv.rotation.clone();
    const e = new THREE.Mesh(earGeo, earMat); e.castShadow = true; piv.add(e);
    const ei = new THREE.Mesh(earGeo, inkMaterial(1.7, .2)); ei.userData.ink = true; piv.add(ei);
    ears.push(piv);
  }
  // whiskers (laptop only): three a side, thin ink lines that tremble with the sniff
  const whiskers = [];
  if (!cheap) {
    const wm = new THREE.LineBasicMaterial({ color: PAL.ink, transparent: true, opacity: .5 });
    for (const s of [1, -1]) {
      const pts = []; for (let i = 0; i < 3; i++) { const a = (i - 1) * .28; pts.push(new THREE.Vector3(s * .016, 0, 0), new THREE.Vector3(s * .072, .004 + a * .05, -.018 - Math.abs(a) * .01)); }
      const w = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), wm);
      const at = F.nose.clone(); at.y -= .008; at.z -= .016; inHead(w, at); whiskers.push(w);
    }
  }
  // a daisy tucked behind one ear (the accessory that tells two gerbils apart at a glance)
  if (daisy) {
    const dz = new THREE.Group(), pm = toonMat(0xfffaf0, { grain: false }), cm = toonMat(0xf2c230, { grain: false });
    const pg = new THREE.SphereGeometry(1, 10, 6); pg.scale(.0075, .0026, .0042); pg.translate(.0085, 0, 0);
    for (let i = 0; i < 7; i++) { const pe = new THREE.Mesh(pg, pm); pe.rotation.y = i / 7 * TAU; dz.add(pe); }
    const ce = new THREE.Mesh(new THREE.SphereGeometry(.0052, 10, 8).scale(1, .6, 1), cm); ce.position.y = .001; dz.add(ce);
    const at = F.ear.clone(); at.x = -at.x; at.addScaledVector(new THREE.Vector3(-.55, .25, .8).normalize(), .014); inHead(dz, at);
    dz.scale.setScalar(2.1); dz.rotation.set(1.1, 0, .5); for (const o of [...dz.children]) inkOutline(o, { px: 1.1 });
  }
  // sockets: where the front paws go when she stands, and the tail root
  const handSock = new THREE.Object3D(); handSock.position.copy(new THREE.Vector3(0, .066, .13).sub(BONE_AT.chest));   // on the chest's skin, not inside it chest.add(handSock);
  const tailSock = new THREE.Object3D(); tailSock.position.copy(new THREE.Vector3(0, .05, -.15).sub(BONE_AT.hips)); hips.add(tailSock);

  // paws: one InstancedMesh, four instances, placed in the group's (ground) frame
  const paws = new THREE.InstancedMesh(pawGeometry(), toonMat(fur.skin, { grain: false }), 4); paws.castShadow = true; paws.frustumCulled = false;
  group.add(paws); inkOutline(paws, { px: 1.5 });
  // tail: a tube rebuilt each frame, base colour fading to a dark tuft
  const TS = cheap ? 10 : 18, TR = cheap ? 6 : 8, tcols = TR + 1;
  const tg = new THREE.BufferGeometry();
  const tpos = new Float32Array((TS + 1) * tcols * 3), tnor = new Float32Array((TS + 1) * tcols * 3), tcol = new Float32Array((TS + 1) * tcols * 3), tfur = new Float32Array((TS + 1) * tcols * 3);
  const cT0 = lin(fur.base).lerp(lin(fur.light), .35), cT1 = lin(fur.dark).multiplyScalar(.7), cc = new THREE.Color(); const tIdx = [];
  for (let i = 0; i <= TS; i++) { const s = i / TS; cc.copy(cT0).lerp(cT1, sstep(.7, .88, s)); for (let j = 0; j <= TR; j++) { const k = i * tcols + j; tcol.set([cc.r, cc.g, cc.b], k * 3); tfur.set([.9, .25, .6], k * 3); } }
  for (let i = 0; i < TS; i++) for (let j = 0; j < TR; j++) { const a = i * tcols + j, b = a + 1, d = a + tcols, e = d + 1; tIdx.push(a, b, d, b, e, d); }
  tg.setAttribute('position', new THREE.BufferAttribute(tpos, 3).setUsage(THREE.DynamicDrawUsage)); tg.setAttribute('normal', new THREE.BufferAttribute(tnor, 3).setUsage(THREE.DynamicDrawUsage));
  tg.setAttribute('color', new THREE.BufferAttribute(tcol, 3)); tg.setAttribute('aFur', new THREE.BufferAttribute(tfur, 3)); tg.setIndex(tIdx);
  const tail = new THREE.Mesh(tg, furMaterial(cheap, 'tail')); tail.castShadow = true; tail.frustumCulled = false; group.add(tail);
  const tailInk = new THREE.Mesh(tg, inkMaterial(1.8, .2)); tailInk.frustumCulled = false; tailInk.userData.ink = true; tail.add(tailInk);
  const blob = blobShadow({ radius: .11, opacity: .4, squash: 1.7 }); group.add(blob);

  // ---- the animator
  let seed = (seedN++ * 9301 + 49297) % 233280; const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
  const st = { t: rnd() * 10, phase: 0, move: 0, wStand: 0, speed: 0, blink: 0, blinkT: 1 + rnd() * 2, blinkLen: .15, look: { y: 0, x: 0, ty: 0, tx: 0, t: 0 },
    flick: -1, flickT: 2 + rnd() * 3, flickSide: 1, sniff: 0, sniffT: 1 };
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _h = new THREE.Vector3(), _gi = new THREE.Matrix4();
  const FEET = [[.046, -.072, false], [-.046, -.072, false], [.034, .072, true], [-.034, .072, true]];
  const OFF = [0, .5, .5, 0];  // diagonal pairs: back-left with front-right
  const STRIDE = .15;
  const tp = [], tq = []; for (let i = 0; i <= TS; i++) { tp.push(new THREE.Vector3()); tq.push(new THREE.Vector3()); }
  const _up = new THREE.Vector3(), _b = new THREE.Vector3(), _n2 = new THREE.Vector3();

  function update(dt, { speed = 0, stand = 0 } = {}) {
    dt = Math.max(0, Math.min(.1, dt)); st.t += dt; const t = st.t;
    st.speed = ease(st.speed, speed, 10, dt); const v = st.speed;
    st.move = ease(st.move, clamp01(v / .2), 8, dt); const M = st.move;
    st.phase = (st.phase + v * dt / STRIDE) % 1; const ph = st.phase;
    st.wStand = ease(st.wStand, stand, stand > st.wStand ? 4 : 6, dt); const wS = sstep(0, 1, st.wStand);
    // look: quick turns to a new spot, held (gerbils move their heads in jerks); calmer while walking
    const L = st.look; L.t -= dt;
    if (L.t <= 0) { L.t = .6 + rnd() * 1.6; L.ty = (rnd() * 2 - 1) * .55; L.tx = (rnd() * 2 - 1) * .16 - .05; }
    const lookOn = 1 - M * .8; L.y = ease(L.y, L.ty * lookOn, 14, dt); L.x = ease(L.x, L.tx * lookOn, 14, dt);
    // blink: now and then, sometimes twice
    st.blinkT -= dt; if (st.blinkT <= 0) { st.blink = st.blinkLen; st.blinkT = rnd() < .2 ? .28 : 2 + rnd() * 3; }
    const bk = st.blink > 0 ? Math.sin(Math.PI * (1 - st.blink / st.blinkLen)) : 0; st.blink = Math.max(0, st.blink - dt);
    // ear flick, sniff
    st.flickT -= dt; if (st.flickT <= 0) { st.flick = .3; st.flickSide = rnd() < .5 ? 1 : -1; st.flickT = 2.5 + rnd() * 4; }
    const fl = st.flick > 0 ? Math.sin((1 - st.flick / .3) * TAU) : 0; st.flick = Math.max(-1, st.flick - dt);
    st.sniffT -= dt; if (st.sniffT <= 0) { st.sniff = st.sniff > 0 ? 0 : .5 + rnd() * .5; st.sniffT = st.sniff > 0 ? st.sniff : 1 + rnd() * 2.5; }
    const sniffing = st.sniff > 0 ? 1 : 0;

    // body: breathing, the walk's bob (twice a stride), sway and nod
    const breathe = Math.sin(t * TAU * 1.35) * (1 - M * .6);
    const bob = M * .006 * (.5 - .5 * Math.cos(2 * TAU * ph));
    pose.position.set(0, bob + wS * .006, 0);
    pose.rotation.set(M * .022 * Math.sin(2 * TAU * ph + .7), 0, M * .045 * Math.sin(TAU * ph));
    pose.scale.set(1 - .007 * breathe, 1 + .016 * breathe, 1 - .004 * breathe);
    // the stand-up: rear about the hind feet, the chest straightens, the head stays level and looks about
    hips.rotation.set(-.98 * wS, 0, 0);
    chest.rotation.set(-.14 * wS + .02 * breathe, M * .06 * Math.sin(TAU * ph), 0);
    head.rotation.set(.86 * wS + L.x + M * .04 * Math.sin(2 * TAU * ph) + sniffing * .03 * Math.sin(t * 36), L.y * (1 - wS * .4) + wS * .5 * Math.sin(t * 1.3), wS * .14 * Math.sin(t * 1.3 + 1), 'YXZ');
    // face
    for (const e of eyes) e.material.uniforms.uBlink.value = bk;
    ears.forEach((e, i) => { const s = i ? -1 : 1, b = e.userData.base;
      e.rotation.set(b.x - .35 * M - (s === st.flickSide ? fl * .35 : 0), b.y, b.z + s * (wS * .1 - .1 * M)); });
    for (const w of whiskers) w.rotation.x = Math.sin(t * 7) * .03 + sniffing * Math.sin(t * 40) * .08;
    nose.scale.setScalar(1 + sniffing * .08 * Math.sin(t * 40));

    group.updateMatrixWorld(true);
    _gi.copy(group.matrixWorld).invert();
    // paws: in stance a foot slides back under her exactly as the ground goes by; in swing it arcs forward
    handSock.getWorldPosition(_h).applyMatrix4(_gi);
    for (let i = 0; i < 4; i++) {
      const [fx, fz, front] = FEET[i]; const p = (ph + OFF[i]) % 1; const D = STRIDE * .5;
      let x = fx, y = 0, z = fz, rx = 0;
      if (M > .01) { if (p < .5) z += D * (.5 - 2 * p) * M * .5; else { const u = (p - .5) * 2; z += D * (-.5 + u) * M * .5; y = Math.sin(Math.PI * u) * .014 * M; rx = -Math.sin(Math.PI * u) * .5 * M; } }
      if (front && wS > .001) {   // the hands: up at her chest, palms in
        const hx = _h.x + fx * .55, hy = _h.y, hz = _h.z;
        x += (hx - x) * wS; y += (hy - y) * wS; z += (hz - z) * wS; rx += (-1.25 - rx) * wS;
      }
      const sc = front ? .82 : 1;
      _e.set(rx, 0, 0); _q.setFromEuler(_e); _s.setScalar(sc); _p.set(x, y, z); _m.compose(_p, _q, _s); paws.setMatrixAt(i, _m);
    }
    paws.instanceMatrix.needsUpdate = true;
    // tail: out of the rump, up a little, then down to rest along the floor, swinging to balance
    tailSock.getWorldPosition(_p).applyMatrix4(_gi);
    const swing = .25 * Math.sin(t * .9) * (1 - M) + M * .18 * Math.sin(TAU * ph + 1.2) + wS * .15;
    let yaw = 0, pitch = .55 - wS * .25, x = _p.x, y = _p.y, z = _p.z; const seg = .2 / TS;
    for (let i = 0; i <= TS; i++) {
      tp[i].set(x, Math.max(y, .009), z);
      const s = i / TS; pitch -= (1.9 / TS) * (1 - s * .5); yaw = swing * s * 1.3 + .12 * Math.sin(t * 1.7 - s * 3) * s;
      const cp = Math.cos(Math.max(pitch, -.2));
      x += Math.sin(yaw) * cp * seg; y += Math.sin(Math.max(pitch, -.2)) * seg; z -= Math.cos(yaw) * cp * seg;
      if (y < .009) y = .009 + (y - .009) * .1;
    }
    for (let i = 0; i <= TS; i++) {
      const s = i / TS, a = tp[Math.max(0, i - 1)], b = tp[Math.min(TS, i + 1)];
      tq[i].subVectors(b, a).normalize();
      _up.set(0, 1, 0); _b.crossVectors(tq[i], _up).normalize(); _n2.crossVectors(_b, tq[i]).normalize();
      const r = (.012 * (1 - s * .5) + .004 * Math.sin(Math.PI * sstep(.62, 1, s))) * (i === TS ? 0 : 1);
      for (let j = 0; j <= TR; j++) {
        const a2 = j / TR * TAU, k = (i * tcols + j) * 3, cx = Math.cos(a2), sy = Math.sin(a2);
        const nx = _b.x * cx + _n2.x * sy, ny = _b.y * cx + _n2.y * sy, nz = _b.z * cx + _n2.z * sy;
        tpos[k] = tp[i].x + nx * r; tpos[k + 1] = tp[i].y + ny * r; tpos[k + 2] = tp[i].z + nz * r;
        tnor[k] = nx; tnor[k + 1] = ny; tnor[k + 2] = nz;
      }
    }
    tg.attributes.position.needsUpdate = true; tg.attributes.normal.needsUpdate = true;
    blob.scale.set(.22 * (1 + wS * .1), 1, .22 * 1.7 * (1 - wS * .25)); blob.position.set(0, .012, -.01 - wS * .04);
  }
  // per frame from the stage: the eye's light follows the mood
  function light(stage) {
    const h = stage.hemi, amb = _amb.copy(h.color).lerp(h.groundColor, .35).multiplyScalar(h.intensity), sun = _sun.copy(stage.sun.color).multiplyScalar(stage.sun.intensity);
    for (const e of eyes) { e.material.uniforms.uAmb.value.copy(amb); e.material.uniforms.uSunLin.value.copy(sun); }
  }
  const _amb = new THREE.Color(), _sun = new THREE.Color();
  const tris = geo.index.count / 3 * 2 + eyeGeo.index.count / 3 * 4 + noseGeo.index.count / 3 * 2 + earGeo.index.count / 3 * 4 + paws.geometry.index.count / 3 * 8 + tIdx.length / 3 * 2;
  update(0); fixWinding(tg);
  return { group, update, light, state: st, tris, parts: { body, eyes, ears, paws, tail, nose } };
}

// ---------------------------------------------------------------------------------------------------------------
// The set and the page: three of her on the right (idle, walking a loop, standing up), the game's gerbil doing the same
// on the left, on the same little patch of meadow.
// The default framing (gerbil.html passes it to createStage): low and close, the three filling the frame at laptop size.
export const VIEW = { target: [-.06, .13, -.22], distance: 1.3, yaw: 28, pitch: 11, minDist: .3, maxDist: 6, fov: 36 };
// idle sits apart, left and a body-width forward of the walker's far side, turned toward the default camera, so her head
// never grows out of the walker's back
// (spacing checked across the screen: the loop's two ends stay a body clear of the sitter and the stander)
const LAYOUT = { idle: [-.6, -.32, .75], stand: [.34, -.52, .3], loop: { c: [-.06, -.1], rx: .22, rz: .1, speed: .26, a0: .72 } };
const GRASS_WIND = { amount: 2.5, from: 0, stiffness: 1.6 };
function nearLoop(x, z) { const l = LAYOUT.loop; let d = 1e9; for (let i = 0; i < 48; i++) { const a = i / 48 * TAU; d = Math.min(d, Math.hypot(x - l.c[0] - Math.cos(a) * l.rx, z - l.c[1] - Math.sin(a) * l.rz)); } return d; }

function buildSet(root, mk, opts) {
  const { blades = 520, story = false } = opts;
  // the storybook set stands on meadow all the way to the hills; the game's comparison keeps its sand plain
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), mk.ground(story ? 0x90d070 : PAL.sand)); ground.receiveShadow = true; root.add(ground);
  // a meadow patch with a wavy, cut-paper edge
  const shape = new THREE.Shape(); const R = 1.5;
  for (let i = 0; i <= 64; i++) { const a = i / 64 * TAU, r = R * (1 + .06 * Math.sin(a * 5 + 1) + .04 * Math.sin(a * 11)); const x = Math.cos(a) * r, y = Math.sin(a) * r * .9; i ? shape.lineTo(x, y) : shape.moveTo(x, y); }
  const meadow = new THREE.Mesh(new THREE.ShapeGeometry(shape, 4).rotateX(-Math.PI / 2), mk.ground(story ? 0xa9e283 : PAL.grass)); meadow.position.set(0, .002, -.1); meadow.receiveShadow = true; root.add(meadow);
  // grass blades: one instanced draw, thin cones, clustered into tufts, kept out of the gerbils' paths
  const blade = new THREE.ConeGeometry(.0065, .075, 3, 1).translate(0, .0375, 0);
  const grass = new THREE.InstancedMesh(blade, mk.grass(0x6fae4c), blades); grass.castShadow = false; grass.receiveShadow = true;
  let s = 7; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3();
  let n = 0;
  while (n < blades) {
    const a = r() * TAU, d = .35 + Math.sqrt(r()) * 1.15, cx = Math.cos(a) * d, cz = Math.sin(a) * d * .9 - .1;
    if (nearLoop(cx, cz) < .13) continue;
    if (Math.hypot(cx - LAYOUT.idle[0], cz - LAYOUT.idle[1]) < .3 || Math.hypot(cx - LAYOUT.stand[0], cz - LAYOUT.stand[1]) < .3) continue;
    const k = 5 + Math.floor(r() * 7);
    for (let j = 0; j < k && n < blades; j++, n++) {
      p.set(cx + (r() - .5) * .06, 0, cz + (r() - .5) * .06); e.set((r() - .5) * .5, r() * TAU, (r() - .5) * .5); q.setFromEuler(e);
      const h = .6 + r() * .9; sc.set(1, h, 1); m.compose(p, q, sc); grass.setMatrixAt(n, m);
      grass.setColorAt(n, story ? new THREE.Color().setHSL(.23 + r() * .06, .5 + r() * .15, .42 + r() * .12) : new THREE.Color().setHSL(.25 + r() * .05, .45 + r() * .15, .36 + r() * .12));
    }
  }
  root.add(grass); if (mk.ink) mk.ink(grass, { px: 1.1, wind: mk.grassWind });
  // pebbles and a few sunflower seeds (gerbil food: something for the idle one to look at)
  for (let i = 0; i < 9; i++) {
    const g = new THREE.IcosahedronGeometry(.025 + r() * .03, 1); g.scale(1, .55, .9);
    const pb = new THREE.Mesh(g, mk.solid([PAL.stone, 0xcfc4b2, 0xa89f92][i % 3])); const a = r() * TAU, d = .45 + r() * 1.1;
    pb.position.set(Math.cos(a) * d, .008, Math.sin(a) * d * .9 - .1); pb.rotation.y = r() * 6; pb.castShadow = pb.receiveShadow = true; root.add(pb); if (mk.ink) mk.ink(pb, { px: 1.4 });
  }
  const seedG = new THREE.SphereGeometry(1, 10, 7); seedG.scale(.006, .0035, .013);
  for (let i = 0; i < 7; i++) {
    const sd = new THREE.Mesh(seedG, mk.solid(i % 2 ? 0x3b3027 : 0x4a3d30)); sd.position.set(LAYOUT.idle[0] + .1 + r() * .14, .0035, LAYOUT.idle[1] + .1 + r() * .12);
    sd.rotation.y = r() * 6; sd.castShadow = true; root.add(sd); if (mk.ink) mk.ink(sd, { px: 1 });
  }
  if (story) { buildMeadowDetail(root, mk, opts, r); return { grass }; }
  // far hills for depth: the fog paints them
  for (let i = 0; i < 9; i++) {
    const hg = new THREE.SphereGeometry(1, 24, 12, 0, TAU, 0, Math.PI / 2); const a = -1.9 + i * .5 + r() * .3, d = 22 + r() * 30;
    const hl = new THREE.Mesh(hg, mk.solid([0x86b35e, 0x9cbf6a, 0x76a456][i % 3])); hl.scale.set(8 + r() * 10, 2.5 + r() * 4, 8 + r() * 6);
    hl.position.set(Math.sin(a) * d, 0, -Math.cos(a) * d); hl.userData.noFit = true; root.add(hl);
  }
  return { grass };
}

// The storybook meadow's dressing: flowers and clover in the grass, big storybook grass clumps framing the foreground
// (placed for the default camera), and a burrow mound in the midground.
function buildMeadowDetail(root, mk, { cheap, view }, r) {
  const keepOff = (x, z, pad) => nearLoop(x, z) < pad || Math.hypot(x - LAYOUT.idle[0], z - LAYOUT.idle[1]) < pad + .08 || Math.hypot(x - LAYOUT.stand[0], z - LAYOUT.stand[1]) < pad + .08;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3(), c = new THREE.Color();
  // flowers: five petals round a yellow eye on a short stem; one instanced draw
  const parts = [];
  const tint = (g, hex) => { const n = g.attributes.position.count, a = new Float32Array(n * 3), k = lin(hex); for (let i = 0; i < n; i++) a.set([k.r, k.g, k.b], i * 3); g.setAttribute('color', new THREE.BufferAttribute(a, 3)); g.deleteAttribute('uv'); return g; };
  for (let i = 0; i < 5; i++) { const a = i / 5 * TAU; const g = new THREE.SphereGeometry(1, 8, 5); g.scale(.0068, .0022, .0045); g.translate(.0072, 0, 0); g.rotateY(a); g.translate(0, .03, 0); parts.push(tint(g, 0xffffff)); }
  { const g = new THREE.SphereGeometry(.0045, 8, 6); g.scale(1, .7, 1); g.translate(0, .031, 0); parts.push(tint(g, 0xf6b21c)); }
  { const g = new THREE.CylinderGeometry(.0012, .0016, .03, 4, 1); g.translate(0, .015, 0); parts.push(tint(g, 0x4f8a35)); }
  const fGeo = mergeGeometries(parts);
  const nF = cheap ? 70 : 140, flowers = new THREE.InstancedMesh(fGeo, mk.flower(), nF); flowers.receiveShadow = true;
  const fCols = [0xffffff, 0xffffff, 0xfff2a8, 0xffc4d6, 0xd9c6ff, 0xffffff];
  for (let i = 0; i < nF;) {
    // a few clumps of flowers, not a carpet
    const a = r() * TAU, d = .3 + Math.sqrt(r()) * 1.6, cx = Math.cos(a) * d, cz = Math.sin(a) * d * .9 - .1;
    if (keepOff(cx, cz, .12)) continue;
    const k = 3 + Math.floor(r() * 5), col = fCols[Math.floor(r() * fCols.length)];
    for (let j = 0; j < k && i < nF; j++, i++) {
      p.set(cx + (r() - .5) * .12, 0, cz + (r() - .5) * .12); e.set((r() - .5) * .3, r() * TAU, (r() - .5) * .3); q.setFromEuler(e);
      sc.setScalar(.8 + r() * .5); m.compose(p, q, sc); flowers.setMatrixAt(i, m); flowers.setColorAt(i, c.set(col));
    }
  }
  root.add(flowers);
  // clover: three round leaves, flat in the grass
  const cl = [];
  for (let i = 0; i < 3; i++) { const g = new THREE.SphereGeometry(1, 8, 5); g.scale(.0085, .0018, .0085); g.translate(.008, .004, 0); g.rotateY(i / 3 * TAU + .3); g.deleteAttribute('uv'); cl.push(g); }
  const nC = cheap ? 40 : 90, clover = new THREE.InstancedMesh(mergeGeometries(cl), mk.solid(0x5f9e3c), nC); clover.receiveShadow = true;
  for (let i = 0; i < nC;) {
    const a = r() * TAU, d = .25 + Math.sqrt(r()) * 1.4, x = Math.cos(a) * d, z = Math.sin(a) * d * .9 - .1;
    if (keepOff(x, z, .06)) continue;
    p.set(x, 0, z); e.set(0, r() * TAU, 0); q.setFromEuler(e); sc.setScalar(.8 + r() * .7); m.compose(p, q, sc); clover.setMatrixAt(i, m);
    clover.setColorAt(i, c.setHSL(.27 + r() * .04, .45, .36 + r() * .1)); i++;
  }
  root.add(clover);
  // foreground clumps: big, chunky storybook blades at the bottom corners of the default view, framing the shot
  const yaw = view.yaw * Math.PI / 180, fw = [-Math.sin(yaw), -Math.cos(yaw)], rt = [Math.cos(yaw), -Math.sin(yaw)];
  const cam = [view.target[0] + Math.sin(yaw) * view.distance, view.target[2] + Math.cos(yaw) * view.distance];
  const big = new THREE.ConeGeometry(.012, .15, 3, 1).translate(0, .075, 0);
  const spots = [[.62, -.4, 1.2], [.7, -.27, .8], [.6, .4, 1.1], [.75, .33, .8], [.95, -.05, .55], [1.05, -.5, .9]];
  const nB = spots.length * 9, clumps = new THREE.InstancedMesh(big, mk.grass(), nB); clumps.receiveShadow = true;
  let n = 0;
  for (const [d, sd, h0] of spots) {
    const cx = cam[0] + fw[0] * d + rt[0] * sd, cz = cam[1] + fw[1] * d + rt[1] * sd;
    for (let j = 0; j < 9; j++, n++) {
      p.set(cx + (r() - .5) * .07, 0, cz + (r() - .5) * .07); e.set((r() - .5) * .7, r() * TAU, (r() - .5) * .7); q.setFromEuler(e);
      sc.set(1, h0 * (.6 + r() * .6), 1); m.compose(p, q, sc); clumps.setMatrixAt(n, m); clumps.setColorAt(n, c.setHSL(.25 + r() * .05, .5, .34 + r() * .12));
    }
  }
  root.add(clumps); if (mk.ink) mk.ink(clumps, { px: 1.4, wind: mk.grassWind });
  // a burrow mound in the midground, its door toward us: someone lives here
  const mound = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12, 0, TAU, 0, Math.PI / 2), mk.solid(0xe3cd9a));
  const mx = view.target[0] + fw[0] * 3.2 - rt[0] * 1.1, mz = view.target[2] + fw[1] * 3.2 - rt[1] * 1.1;
  mound.scale.set(.34, .15, .3); mound.position.set(mx, 0, mz); mound.receiveShadow = true; mound.castShadow = false; mound.userData.noFit = true; root.add(mound); if (mk.ink) mk.ink(mound, { px: 1.6 });
  const door = new THREE.Mesh(new THREE.CircleGeometry(1, 20, 0, Math.PI), patchMaterial(new THREE.MeshBasicMaterial({ color: 0x4a2e1c }), { fog: true }));
  door.scale.set(.07, .11, 1); door.position.set(mx - fw[0] * .262, .004, mz - fw[1] * .262); door.renderOrder = 1; door.lookAt(door.position.x - fw[0], .004, door.position.z - fw[1]); root.add(door);
}

// The backdrop: paper-theatre flats. Concentric cut-out bands of round hills (each a ring, so any orbit sees them),
// stepped back and hazier with distance, a tree line, round trees and bushes and flower dots on the nearest hills, and a
// warm pale sky with an apricot sun glow low on the horizon. Unlit, unfogged colour: the haze is painted into each flat
// (paler toward its foot, so every horizon melts into mist, never a seam).
function buildBackdrop(root, { cheap }) {
  const g0 = new THREE.Group(); g0.name = 'backdrop'; g0.userData.noFit = true; root.add(g0);
  let sd = 31; const r = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
  const flatMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false });
  const sunAz = Math.atan2(U.uSunDir.value.x, -U.uSunDir.value.z);
  const cols = cheap ? 240 : 720;
  function band(R, colTop, colFoot, H0, humps, edgeLift = 0) {
    const pos = [], col = [], idx = [], A = lin(colTop), B = lin(colFoot), C = new THREE.Color(), T = lin(colTop).lerp(new THREE.Color(1, .95, .82), edgeLift);
    for (let i = 0; i <= cols; i++) {
      const ph = i / cols * TAU; let h = H0;
      for (const [c, w, a] of humps) { let d = Math.abs(ph - c); d = Math.min(d, TAU - d); if (d < w) h = Math.max(h, H0 + a * Math.sqrt(1 - (d / w) ** 2)); }
      const x = Math.sin(ph) * R, z = -Math.cos(ph) * R;
      // foot (in the mist), middle, the top's rim (a touch lighter: the cut edge catches the low sun)
      const ys = [-.4, h * .45, h * .93, h];
      ys.forEach((y, k) => { pos.push(x, y, z); C.copy(k === 0 ? B : k === 1 ? B.clone().lerp(A, .62) : k === 2 ? A : T); col.push(C.r, C.g, C.b); });
      if (i < cols) { const b = i * 4; for (let k = 0; k < 3; k++) idx.push(b + k, b + 4 + k, b + k + 1, b + k + 1, b + 4 + k, b + 5 + k); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
    const m = new THREE.Mesh(g, flatMat); m.frustumCulled = false; g0.add(m); return m;
  }
  const humps = (n, wMin, wMax, aMin, aMax) => { const out = []; for (let i = 0; i < n; i++) out.push([r() * TAU, wMin + r() * (wMax - wMin), aMin + r() * (aMax - aMin)]); return out; };
  // the sky: a tall ring, apricot glow at the horizon (strongest toward the sun), cream above, a pale warm blue at the top
  {
    const R = 80, rows = [-2, 2.5, 9, 22, 60], pos = [], col = [], idx = [], c = new THREE.Color();
    const glow = lin(0xffc58a), cream = lin(0xfde8c6), high = lin(0xe9e6d6), top = lin(0xc9d9e2);
    for (let i = 0; i <= cols; i++) {
      const ph = i / cols * TAU, x = Math.sin(ph) * R, z = -Math.cos(ph) * R;
      let toSun = Math.cos(ph - sunAz) * .5 + .5; toSun = toSun * toSun;
      rows.forEach((y, k) => { pos.push(x, y, z);
        c.copy([glow, glow, cream, high, top][k]); if (k <= 1) c.lerp(cream, (1 - toSun) * .45); if (k === 2) c.lerp(glow, toSun * .35);
        col.push(c.r, c.g, c.b); });
      if (i < cols) { const b = i * 5; for (let k = 0; k < 4; k++) idx.push(b + k, b + 5 + k, b + k + 1, b + k + 1, b + 5 + k, b + 6 + k); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
    const sky = new THREE.Mesh(g, flatMat); sky.frustumCulled = false; g0.add(sky);
  }
  // hills, far to near: each nearer band greener, more saturated, less hazy
  band(42, 0xd3d6b4, 0xf6e2bf, .6, humps(10, .45, .9, 2.2, 4.2), .15);
  band(30, 0xb9c995, 0xf1dfb8, .5, humps(12, .35, .7, 1.6, 3), .2);
  // the tree line: many small round crowns side by side on a low ridge
  { const h = humps(10, .3, .6, .4, .9); for (let i = 0; i < 70; i++) h.push([r() * TAU, .05 + r() * .04, 1.3 + r() * .8]); band(22, 0x8fa977, 0xe6dbb2, .4, h, .1); }
  band(14, 0x93c063, 0xe4dca8, .3, humps(18, .18, .4, .7, 1.7), .22);
  const near = band(8.5, 0x8cc25c, 0xcfdc96, .15, humps(20, .12, .3, .3, .9), .25);
  // round trees and bushes on the near hills, flower dots in their grass (all flat cut-outs facing the middle)
  const disc = new THREE.CircleGeometry(1, cheap ? 16 : 28), half = new THREE.CircleGeometry(1, cheap ? 12 : 20, 0, Math.PI);
  const basic = hex => new THREE.MeshBasicMaterial({ color: hex, side: THREE.DoubleSide, fog: false });
  const crownM = [basic(0x5f9a44), basic(0x6aa84a), basic(0x74ad4f)], lightM = basic(0x9acd6a), trunkM = basic(0x8a6440), bushM = basic(0x70ab4c);
  const face = (o, R, ph, y) => { o.position.set(Math.sin(ph) * R, y, -Math.cos(ph) * R); o.lookAt(0, y, 0); g0.add(o); return o; };
  const hAt = (m, ph) => { const p = m.geometry.attributes.position, i = Math.round(((ph % TAU) + TAU) % TAU / TAU * cols); return p.getY(i * 4 + 3); };
  for (let i = 0; i < 16; i++) {
    const ph = r() * TAU, R = 8.2, base = hAt(near, ph) * .55, s = .45 + r() * .35;
    const tr = face(new THREE.Mesh(new THREE.PlaneGeometry(.12 * s * 1.6, 1), trunkM), R, ph, base + .35 * s); tr.scale.y = .8 * s;
    face(new THREE.Mesh(disc, crownM[i % 3]), R - .02, ph, base + .95 * s).scale.setScalar(.48 * s);
    const hl = face(new THREE.Mesh(disc, lightM), R - .04, ph, base + 1.06 * s); hl.scale.setScalar(.2 * s); hl.translateX(-.13 * s);
  }
  for (let i = 0; i < 22; i++) { const ph = r() * TAU, s = .25 + r() * .3; face(new THREE.Mesh(half, bushM), 8.15, ph, hAt(near, ph) * (.25 + r() * .4)).scale.setScalar(s); }
  const dot = new THREE.CircleGeometry(1, 8), dotM = [basic(0xfffbef), basic(0xffe58a), basic(0xffd0dc)];
  for (let i = 0; i < (cheap ? 100 : 220); i++) { const ph = r() * TAU, top = hAt(near, ph), y = .12 + (top - .2) * r() * .85; face(new THREE.Mesh(dot, dotM[i % 3]), 8.1, ph, y).scale.setScalar(.022 + r() * .022); }
  return g0;
}

// A painted cast shadow: a soft, warm purple-green smear laid on the ground away from the sun, shorter than the real
// one would be (the low golden sun throws them long and black, and they tangle between the gerbils).
let shadeTex;
function castShade() {
  if (!shadeTex) {
    const n = 64, d = new Uint8Array(n * n * 4);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const u = (x + .5) / n * 2 - 1, v = (y + .5) / n;                       // v: 0 at her feet, 1 at the far end
      const w = 1 - v * .45, r = Math.abs(u) / w;
      const a = Math.pow(clamp01(1 - r), 1.4) * sstep(0, .14, v) * sstep(1, .55, v);
      d.set([255, 255, 255, a * 255], (y * n + x) * 4);
    }
    shadeTex = new THREE.DataTexture(d, n, n, THREE.RGBAFormat); shadeTex.magFilter = THREE.LinearFilter; shadeTex.minFilter = THREE.LinearMipmapLinearFilter; shadeTex.generateMipmaps = true; shadeTex.needsUpdate = true;
  }
  const g = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0, .5);
  const m = patchMaterial(new THREE.MeshBasicMaterial({ map: shadeTex, color: 0x5a4a70, transparent: true, opacity: .5, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), { fog: 'alpha' });
  const mesh = new THREE.Mesh(g, m); mesh.renderOrder = 1; mesh.userData.noFit = true;
  const dir = new THREE.Vector3();
  mesh.place = (obj, height) => {
    dir.copy(U.uSunDir.value); const hz = Math.hypot(dir.x, dir.z) || 1e-3, tanEl = Math.max(dir.y, .05) / hz;
    const len = Math.min(height / tanEl * .7, .7);
    mesh.position.set(obj.position.x, .006, obj.position.z); mesh.rotation.y = Math.atan2(-dir.x, -dir.z);
    mesh.scale.set(.24, 1, len);
  };
  return mesh;
}

export async function buildGerbilScene(stage, { cheap = isTouch } = {}) {
  const Q = new URLSearchParams(location.search);
  const only = Q.get('pose');                      // idle | walk | stand: one gerbil, framed close
  const { scene } = stage;
  stage.sun.shadow.normalBias = .003; stage.sun.shadow.bias = -.0003; stage.sun.shadow.radius = 4;
  stage.camera.near = .03; stage.camera.far = 300;

  // ---- right: the new look
  const grain = { scale: 7, amount: .09, ramp: .07 };
  buildSet(scene, {
    ground: c => toonMat(c, { grain }),
    grass: () => toonMat(0xffffff, { grain: false, wind: GRASS_WIND }),
    grassWind: GRASS_WIND,
    solid: c => toonMat(c, { grain: { scale: 30, amount: .08 } }),
    ink: (m, o) => inkOutline(m, o),
    flower: () => toonMat(0xffffff, { grain: false, vertexColors: true, wind: GRASS_WIND }),
  }, { blades: cheap ? 260 : 520, story: true, cheap, view: VIEW });
  buildBackdrop(scene, { cheap });
  // the peeking one is cocoa with a daisy behind her ear, so the three read as three
  const G = { idle: makeStoryGerbil({ fur: FURS.cocoa, cheap, daisy: true }), walk: makeStoryGerbil({ fur: FURS.golden, cheap }), stand: makeStoryGerbil({ fur: FURS.golden, cheap }) };
  // the sun's real shadows stay on the pebbles, softened; the gerbils get painted ones (see castShade)
  stage.sun.shadow.intensity = .55;
  const shades = {};
  for (const k in G) { G[k].group.traverse(o => { o.castShadow = false; }); shades[k] = castShade(); scene.add(shades[k]); }
  G.idle.group.position.set(LAYOUT.idle[0], 0, LAYOUT.idle[1]); G.idle.group.rotation.y = LAYOUT.idle[2];
  G.stand.group.position.set(LAYOUT.stand[0], 0, LAYOUT.stand[1]); G.stand.group.rotation.y = LAYOUT.stand[2];
  for (const k in G) scene.add(G[k].group);
  if (Q.get('dbg') === 'noink') for (const k in G) G[k].group.traverse(o => { if (o.userData.ink) o.visible = false; });

  // ---- left: the game's gerbil, made the way main.js makes the player, in the game's paper-mode light
  const L = stage.left; let left = null;
  if (L) {
    const { loadHamster, gerbilFrom } = await import('../js/parts.js');
    const { dressGerbil } = await import('../js/props.js');
    const { furify, addPaws, animateGerbil } = await import('../js/fur.js');
    // parts.js loads 'models/hamster.glb' relative to the page; the lookbook sits one folder down
    THREE.DefaultLoadingManager.setURLModifier(u => u === 'models/hamster.glb' ? '../models/hamster.glb' : u);
    await loadHamster();
    const ls = L.scene; ls.background = new THREE.Color(0x9cc4e4); ls.fog = new THREE.Fog(0xcfdcea, 20, 90);
    ls.add(new THREE.HemisphereLight(0xfff4e2, 0x8aa868, 1.25));
    const sun = new THREE.DirectionalLight(0xfff0d6, 2.4); sun.position.set(-3, 5, 2.5); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -1.2, right: 1.2, top: 1.2, bottom: -1.2, near: .5, far: 15 }); sun.shadow.bias = -.0005; ls.add(sun, sun.target);
    const std = c => new THREE.MeshStandardMaterial({ color: c, roughness: .95 });
    buildSet(ls, { ground: std, grass: () => new THREE.MeshLambertMaterial({ color: 0xffffff }), solid: std }, { blades: cheap ? 260 : 520 });
    const mkG = () => { const g = gerbilFrom({ color: 0xd9b07a }); dressGerbil(g, { color: 0xd9b07a }); furify(g, { color: 0xd9b07a }); addPaws(g); ls.add(g); return g; };
    left = { idle: mkG(), walk: mkG(), stand: mkG(), animateGerbil };
    left.idle.position.copy(G.idle.group.position); left.idle.rotation.y = LAYOUT.idle[2];
    left.stand.position.copy(G.stand.group.position); left.stand.rotation.y = LAYOUT.stand[2];
    // the left scene has a shadow-casting light: keep the shared shadowMap.needsUpdate for the right half too
    L.render = (r, cam) => { const nu = r.shadowMap.needsUpdate; r.render(ls, cam); r.shadowMap.needsUpdate = nu; };
  }

  // ---- framing
  const solo = only && G[only];
  if (only === 'walk') { /* follow in update */ }
  else if (solo) { for (const k in G) G[k].group.visible = k === only; if (left) for (const k of ['idle', 'walk', 'stand']) left[k].visible = k === only; }
  const fit = new THREE.Box3(new THREE.Vector3(-.85, 0, -.7), new THREE.Vector3(.85, .35, .45));
  stage.fitShadow(fit); stage.liveShadows = true;

  // ---- motion
  const loop = LAYOUT.loop; let ang = loop.a0;   // where the walker starts on her loop
  const standCycle = t => { const u = t % 7; return u < 4.6 ? 1 : 0; };   // up 4.6 s, down 2.4 s
  const tmp = new THREE.Vector3();
  function placeWalker(obj, a) {
    const x = loop.c[0] + Math.cos(a) * loop.rx, z = loop.c[1] + Math.sin(a) * loop.rz;
    const dx = -Math.sin(a) * loop.rx, dz = Math.cos(a) * loop.rz;   // d/da, she walks toward increasing a
    obj.position.set(x, 0, z); obj.rotation.y = Math.atan2(dx, dz);
  }
  function step(dt, t) {
    const dA = loop.speed * dt / Math.hypot(Math.sin(ang) * loop.rx, Math.cos(ang) * loop.rz);
    ang += dA;
    placeWalker(G.walk.group, ang);
    G.idle.update(dt, { speed: 0, stand: 0 });
    G.walk.update(dt, { speed: dt > 0 ? loop.speed : G.walk.state.speed, stand: 0 });
    G.stand.update(dt, { speed: 0, stand: standCycle(t) });
    if (left) {
      placeWalker(left.walk, ang);
      const A = left.animateGerbil;
      const keepIdle = g => { const rg = g.userData.rig; if (rg) { rg.g.nextAct = 1e9; } };
      keepIdle(left.idle); A(left.idle, { speed: 0, dt });
      A(left.walk, { speed: dt > 0 ? loop.speed : 0, dt });
      const rs = left.stand.userData.rig; if (rs) { if (standCycle(t)) { rs.g.still = 99; rs.g.act = 'stand'; rs.g.actT = .5; } else { rs.g.act = null; rs.g.nextAct = 1e9; } }
      A(left.stand, { speed: 0, dt });
    }
  }
  // ?t=<s> freezes time: simulate up to it once, so the still is a real moment of the motion
  const frozen = parseFloat(Q.get('t')); let simulated = false, simT = 0;
  stage.onFrame((dt, t) => {
    if (!isNaN(frozen)) {
      if (!simulated) { simulated = true; const h = 1 / 60; for (simT = 0; simT < frozen; simT += h) step(h, simT); }
      step(0, frozen);
    } else step(dt, t);
    for (const k in G) G[k].light(stage);
    shades.idle.place(G.idle.group, .15); shades.walk.place(G.walk.group, .14); shades.stand.place(G.stand.group, .14 + .1 * G.stand.state.wStand);
    for (const k in G) shades[k].visible = G[k].group.visible;
    inkPx.value = stage.renderer.getPixelRatio();
    if (only === 'walk') { G.walk.group.getWorldPosition(tmp); stage.orbit.set({ target: [tmp.x, .1, tmp.z] }); }
  });
  return { G, left, tris: G.idle.tris };
}
