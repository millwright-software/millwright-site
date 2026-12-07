// look/grass.js: real grass blades and flowers along the whole road, ported from the lookbook (web/lookbook/grass.js).
// CC0: every line written for this game.
//
// The lookbook's grass is a diorama: 40 000 tufts placed once on a 26 m lawn. The game's road is 4 km, so here the
// tufts live on the GPU: one InstancedMesh of tufts on a jittered lattice over a square tile round the camera. The
// vertex shader wraps each instance to the copy of its lattice point nearest the camera, so the field travels with the
// view and costs no CPU at all. Each tuft then reads, from its world position:
//   - how much grass grows there (gsGrass, the same GLSL the ground uses: a thick verge on the road edge, clumps in
//     the meadow, none on the dirt or in town); a tuft above its hash rank stays, the rest shrink into the ground;
//   - the distance fade (gFade near..far): ranks drop out with distance, and the ground darkens under the blades by the
//     same factor, so the hand-off from blades to painted ground has no line;
//   - its colour: the ground's own grass tone (gsTone) times the blade's root-to-tip ramp, so blades match the ground;
//   - its height on the terrain: a height texture sampled with four texel fetches (no float filtering needed).
// Wind is the shared field (patchMaterial wind); gust crests brighten the tips, so waves roll across the meadow.
//
//   buildGrass({ uniforms, heightAt, x0, x1, zMax, cheap }) -> { tufts, flowers }   (add both to the scene)
//   uniforms: look/ground.js's groundUniforms() object, shared with the ground material.
//
// CHEAP (touch / lite): 5 blades of 2 segments instead of 7 of 3, a smaller tile and fewer instances, fewer flowers.

import * as THREE from 'three';
import { patchMaterial, toonRamp, PAL } from './look.js';
import { GROUND_GLSL } from './ground.js';

function h2(i, j, s = 0) {
  let h = (Math.imul(i | 0, 374761393) + Math.imul(j | 0, 668265263) + Math.imul(s | 0, 982451653)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; h = Math.imul(h, 2246822519); h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}
const mix = (a, b, t) => a + (b - a) * t;

// One tuft: `blades` tapered strips fanned from the centre, each curving out under its own weight. Normals 80% up (lit
// like the ground), 20% the blade's face. Vertex colour = the root-to-tip ramp (cool and dark at the root, warm at the tip).
function tuftGeometry({ blades, segs, salt = 1 }) {
  const pos = [], nrm = [], colr = [], idx = [];
  for (let b = 0; b < blades; b++) {
    const r = k => h2(b, k, salt);
    const th = (b + r(1) * .8) / blades * Math.PI * 2, off = .015 + r(2) * .045;
    const bx = Math.cos(th) * off, bz = Math.sin(th) * off;
    const h = .15 + r(3) * .15, lean = (.25 + r(4) * .55) * h, w = .02 + r(5) * .012;
    const lx = Math.cos(th + (r(6) - .5) * .8), lz = Math.sin(th + (r(6) - .5) * .8), sx = -lz, sz = lx;
    const fnx = lx * .2, fnz = lz * .2, l = Math.hypot(fnx, .8, fnz), base = pos.length / 3;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs, y = h * t - lean * .35 * t * t * t, o = lean * t * t, ww = w * (1 - t * .92) * (s === segs ? 0 : 1);
      const cx = bx + lx * o, cz = bz + lz * o;
      const c = t < .5 ? [mix(.30, .82, t * 2), mix(.40, .86, t * 2), mix(.40, .78, t * 2)] : [mix(.82, 1.08, t * 2 - 1), mix(.86, 1.1, t * 2 - 1), mix(.78, .8, t * 2 - 1)];
      if (s === segs) { pos.push(cx, y, cz); nrm.push(fnx / l, .8 / l, fnz / l); colr.push(...c); }
      else { pos.push(cx - sx * ww, y, cz - sz * ww, cx + sx * ww, y, cz + sz * ww); nrm.push(fnx / l, .8 / l, fnz / l, fnx / l, .8 / l, fnz / l); colr.push(...c, ...c); }
    }
    for (let s = 0; s < segs; s++) { const a = base + s * 2; if (s < segs - 1) idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); else idx.push(a, a + 1, a + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3)); g.setIndex(idx);
  return g;
}

// A flower: a crossed stem, a leaf, five round petals (aKind 1: tinted per instance), a yellow eye (aKind 2).
function flowerGeometry({ petals = 5, ring = 6 } = {}) {
  const pos = [], colr = [], kind = [], idx = [], nrm = [];
  const v = (x, y, z, c, k) => { pos.push(x, y, z); colr.push(...c); kind.push(k); nrm.push(0, 1, 0); return pos.length / 3 - 1; };
  const H = .26, sw = .008, green = [.27, .56, .2];
  for (const [ax, az] of [[1, 0], [0, 1]]) { const a = v(-ax * sw, 0, -az * sw, green, 0), b = v(ax * sw, 0, az * sw, green, 0), c = v(-ax * sw * .7, H, -az * sw * .7, green, 0), d = v(ax * sw * .7, H, az * sw * .7, green, 0); idx.push(a, b, c, b, d, c); }
  { const a = v(0, .05, 0, green, 0), b = v(.07, .1, .02, green, 0), c = v(.02, .08, .03, green, 0), d = v(.05, .13, -.01, green, 0); idx.push(a, c, b, a, b, d); }
  const R = .055, eye = v(0, H + .006, 0, [1, .78, .22], 2), eyeRing = [];
  for (let i = 0; i < ring; i++) { const a = i / ring * Math.PI * 2; eyeRing.push(v(Math.cos(a) * .016, H + .004, Math.sin(a) * .016, [.95, .62, .15], 2)); }
  for (let i = 0; i < ring; i++) idx.push(eye, eyeRing[(i + 1) % ring], eyeRing[i]);
  for (let p = 0; p < petals; p++) {
    const a0 = p / petals * Math.PI * 2, steps = 5, c0 = v(Math.cos(a0) * .012, H, Math.sin(a0) * .012, [.82, .82, .82], 1), rim = [];
    for (let s = 0; s <= steps; s++) { const a = a0 + (s / steps - .5) * 1.1, rr = R * (.8 + .2 * Math.sin(s / steps * Math.PI)); rim.push(v(Math.cos(a) * rr, H + .012 * Math.sin(s / steps * Math.PI), Math.sin(a) * rr, [1.06, 1.06, 1.06], 1)); }
    for (let s = 0; s < steps; s++) idx.push(c0, rim[s + 1], rim[s]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3)); g.setAttribute('aKind', new THREE.Float32BufferAttribute(kind, 1));
  g.setIndex(idx); return g;
}

// The height texture: heightAt sampled on a regular grid (R32F), read with texelFetch and blended by hand.
function heightTexture(heightAt, x0, x1, zMax, dx = 2, dz = .5) {
  const nx = Math.ceil((x1 - x0) / dx) + 1, nz = Math.ceil(2 * zMax / dz) + 1, d = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) { const z = -zMax + j * dz; for (let i = 0; i < nx; i++) d[j * nx + i] = heightAt(x0 + i * dx, z); }
  const t = new THREE.DataTexture(d, nx, nz, THREE.RedFormat, THREE.FloatType); t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; t.needsUpdate = true;
  return { tex: t, map: new THREE.Vector4(x0, dx, -zMax, dz) };
}

const WRAP_VERT = /* glsl */`
attribute vec4 aG;
uniform float uGT; uniform float uGAhead; uniform sampler2D uGH; uniform vec4 uGHMap; uniform vec4 uGShape;   // shape: width, height, lean, flower
varying float vFgH; varying float vFgGust;
float gsHeight(vec2 p) {
  ivec2 sz = textureSize(uGH, 0); vec2 f = vec2((p.x - uGHMap.x) / uGHMap.y, (p.y - uGHMap.z) / uGHMap.w);
  vec2 i = floor(f); f -= i; ivec2 a = clamp(ivec2(i), ivec2(0), sz - 1), b = clamp(ivec2(i) + 1, ivec2(0), sz - 1);
  float h00 = texelFetch(uGH, a, 0).r, h10 = texelFetch(uGH, ivec2(b.x, a.y), 0).r, h01 = texelFetch(uGH, ivec2(a.x, b.y), 0).r, h11 = texelFetch(uGH, b, 0).r;
  return mix(mix(h00, h10, f.x), mix(h01, h11, f.x), f.y);
}
`;
// At the top of main(): where this instance stands this frame, whether it grows, and its matrix (which then stands in
// for three's instanceMatrix everywhere below, wind and normals included).
const WRAP_MAIN = /* glsl */`
// the tile's centre sits uGAhead metres in front of the camera, so few instances are spent behind it
vec2 gsFwd = -vec2(viewMatrix[0][2], viewMatrix[2][2]); gsFwd /= max(length(gsFwd), 1e-3);
vec2 gsCen = cameraPosition.xz + gsFwd * uGAhead;
vec2 gsB = aG.xy + uGT * floor((gsCen - aG.xy) / uGT + .5);
float gsR1 = lbHash(vec3(gsB * 3.17, 1.3)), gsR2 = lbHash(vec3(gsB * 2.71, 7.9)), gsR3 = lbHash(vec3(gsB * 1.93, 4.1));
float gsDist = distance(vec3(gsB.x, cameraPosition.y, gsB.y), cameraPosition) * .4 + distance(gsB, cameraPosition.xz) * .6;
float gsFade = smoothstep(gFade.y, gFade.x, gsDist);
#ifdef GS_FLOWER
  float gsD = gsGrass(gsB) > .3 && gsRoadD(gsB) > .25 ? .05 + .75 * smoothstep(.58, .74, lbNoise(vec3(gsB * .28, 91.))) + .3 * (1. - smoothstep(.3, 1.4, gsRoadD(gsB))) : 0.;
#else
  float gsD = gsGrass(gsB);
#endif
float gsKeep = clamp((min(gsD, 1.) * gsFade * 1.08 - gsR1) * 7., 0., 1.);
float gsY = gsHeight(gsB) - .02;
float gsA = gsR2 * 6.2832, gsC = cos(gsA), gsS = sin(gsA);
#ifdef GS_FLOWER
  float gsSc = (1.1 + .6 * gsR3) * uGShape.x * max(gsKeep, 1e-4);
  float gsSy = gsSc * (.9 + .4 * gsR2);
#else
  float gsTall = .8 + .45 * lbNoise(vec3(gsB * .5, 31.)) + .5 * (1. - smoothstep(.2, 1.2, gsRoadD(gsB))) * smoothstep(-.1, .3, gsRoadD(gsB));
  float gsSc = uGShape.x * (.85 + .4 * gsR3) * max(gsKeep, 1e-4);
  float gsSy = uGShape.y * gsTall * (.75 + .5 * gsR1) * max(gsKeep, 1e-4);
#endif
mat4 lbInst = mat4(gsC * gsSc, 0., -gsS * gsSc, 0., 0., gsSy, 0., 0., gsS * gsSc, 0., gsC * gsSc, 0., gsB.x, gsY, gsB.y, 1.);
#define instanceMatrix lbInst
vec3 gsToneV = gsTone(gsB, .05) * (.94 + .16 * gsR3);
vFgH = clamp(position.y / uGShape.w, 0., 1.);
vFgGust = lbWindAt(vec3(gsB.x, gsY, gsB.y), uTime).z * uWind.z;
`;

function wrapMaterial(uni, own, { flower = false, ramp, wind, gustTint = .22 }) {
  const m = new THREE.MeshToonMaterial({ color: 0xffffff, vertexColors: true, side: THREE.DoubleSide, gradientMap: ramp });
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, uni, own);
    let v = (flower ? '#define GS_FLOWER\nattribute float aKind;\nuniform vec3 uGPetal[6];\n' : '') + sh.vertexShader
      .replace('void main() {', GROUND_GLSL + WRAP_VERT + '\nvoid main() {\n' + WRAP_MAIN);
    v = v.replace('#include <color_vertex>', flower ? `#include <color_vertex>
  { float fam = floor(lbNoise(vec3(gsB * .35, 97.)) * 5.999); int k = gsR3 < .8 ? int(fam) : int(floor(gsR1 * 5.999));
    vec3 pc = uGPetal[k]; if (aKind > .5 && aKind < 1.5) vColor.rgb *= pc; }` : '#include <color_vertex>\n  vColor.rgb *= gsToneV;');
    sh.vertexShader = v;
    sh.fragmentShader = 'uniform float uGustTint;\nvarying float vFgH; varying float vFgGust;\n' + sh.fragmentShader
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n  normal = normalize(vNormal);  // both faces lit as the front: grass has no dark back')
      .replace('#include <color_fragment>', '#include <color_fragment>\n  diffuseColor.rgb *= 1. + (vFgGust - .45) * uGustTint * vFgH;');
  };
  m.customProgramCacheKey = () => 'gs-wrap' + (flower ? 'F' : '');
  own.uGustTint = { value: gustTint };
  return patchMaterial(m, { grain: { amount: .06, scale: 3, ramp: .05 }, wind, fog: true });
}

// a jittered lattice over [0, T)^2: n x n points
function lattice(n, T, salt) {
  const a = new Float32Array(n * n * 4), c = T / n;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const k = (j * n + i) * 4; a[k] = (i + h2(i, j, salt)) * c; a[k + 1] = (j + h2(i, j, salt + 1)) * c; a[k + 2] = h2(i, j, salt + 2); a[k + 3] = h2(i, j, salt + 3); }
  return a;
}
function wrapped(geo, mat, n, T, salt) {
  const ig = geo.clone(); ig.setAttribute('aG', new THREE.InstancedBufferAttribute(lattice(n, T, salt), 4));
  const im = new THREE.InstancedMesh(ig, mat, n * n);   // instanceMatrix unused: the shader builds each tuft's matrix
  im.frustumCulled = false; im.castShadow = false; im.receiveShadow = true; im.userData.noFit = true; im.renderOrder = 0;
  return im;
}

export function buildGrass({ uniforms, heightAt, x0, x1, zMax = 46, cheap = false }) {
  const Q = { blades: cheap ? 5 : 7, segs: cheap ? 2 : 3, n: cheap ? 72 : 136, nf: cheap ? 24 : 40 };
  const fade = uniforms.gFade.value, T = 2 * fade.y - 4, ahead = fade.y * .35;
  const H = heightTexture(heightAt, x0, x1, zMax);
  const own = { uGT: { value: T }, uGAhead: { value: ahead }, uGH: { value: H.tex }, uGHMap: { value: H.map } };
  const ramp = toonRamp({ levels: [.5, .78, 1], edges: [.36, .55], soft: .05 });
  const tuftMat = wrapMaterial(uniforms, { ...own, uGShape: { value: new THREE.Vector4(1.05, .95, 0, .4) } }, { ramp, wind: { amount: .7, from: 0, stiffness: 1.4 } });
  const tufts = wrapped(tuftGeometry({ blades: Q.blades, segs: Q.segs }), tuftMat, Q.n, T, 101);
  const petals = [PAL.red, PAL.yellow, 0xffe08a, PAL.blue, 0xf08aa0, 0xb68ae6].map(h => new THREE.Color(h));
  const flowerMat = wrapMaterial(uniforms, { ...own, uGShape: { value: new THREE.Vector4(1, 1, 0, .3) }, uGPetal: { value: petals } }, { ramp, flower: true, gustTint: 0, wind: { amount: .9, from: 0, stiffness: 1.3 } });
  const flowers = wrapped(flowerGeometry(), flowerMat, Q.nf, T, 303);
  tufts.name = 'grass'; flowers.name = 'flowers';
  return { tufts, flowers, tile: T, counts: { tufts: Q.n * Q.n, flowers: Q.nf * Q.nf } };
}
