// look/trees.js: the storybook trees for the whole valley, ported from the lookbook (web/lookbook/trees.js).
// CC0: every line written for this game.
//
// A tree is three parts that share one wind (the shared field, look.js's lbWindAt):
//   bark    a procedurally branched, tapered tube trunk (trunk -> limbs aimed into the canopy -> twigs, root flare)
//   core    the canopy's blobs as a dark solid, so gaps between leaf cards show deep shade, never sky
//   leaves  camera-facing leaf-clump cards over a smooth union of blobs; each card's normal is the canopy's normal there
//           (bent normals), so the toon ramp shades the crown as one soft round mass. Laptop adds an ink pass: the same
//           cards a little bigger in ink, pushed back, so only the silhouette and the deepest folds show it.
//
// THE VALLEY. Thousands of trees along a 4 km road, so each species comes in three tiers:
//   near  the lookbook tree (cards, ink on laptop, fruit), within ~140 m of the player
//   mid   the same crown with a seventh of the cards, four times the size, bark and core merged; no ink, no shadow
//   far   one solid lump crown (the canopy field's normals) on a stub trunk, ~150 vertices: groves in the haze
// buildForest() chunks the plantings by x and by distance from the road; every chunk's species share ONE instance-matrix
// attribute across all tiers, so unroll.js's camera-strip clearing (which zeroes instance matrices of big instanced
// things) hides a tree in every tier at once.
//
//   buildForest({ items, heightAt, cheap, x0, x1 }) -> [{ cx, cz, r, levels: [[maxD, Group], ...] }]
//     items: { oak, apple, autumn, pine, shrub, berry }: arrays of { x, z, s, ry, tint: [r, g, b] }
//   The caller shows, per chunk, the first level whose maxD exceeds the chunk's distance from the player.
//
// CHEAP (touch / lite): about half the cards at ~1.35x the size, no ink, fewer tube sides, no twigs, no fruit ink.

import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { toonMat, toonRamp, patchMaterial, inkOutline, PAL } from './look.js';
import { blobInstances } from './ground.js';

function rng(seed) { let s = (seed * 2654435761) >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = THREE.MathUtils.clamp, lerp = THREE.MathUtils.lerp, sstep = THREE.MathUtils.smoothstep;
const hsl = (h, s, l) => new THREE.Color().setHSL(((h % 360) + 360) % 360 / 360, clamp(s, 0, 1), clamp(l, 0, 1), THREE.SRGBColorSpace);
function randUnit(r, out = V()) { const z = r() * 2 - 1, a = r() * Math.PI * 2, s = Math.sqrt(1 - z * z); return out.set(Math.cos(a) * s, z, Math.sin(a) * s); }

// ---------------------------------------------------------------------------------------------------------------
// Bark: tapered tubes along curved paths, framed by parallel transport so the rings never twist.
function tube(path, sides, colorAt) {
  const n = path.length, pos = [], nor = [], col = [], idx = [];
  let N = null; const T = V(), B = V(), tmp = V(), c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const a = path[Math.max(0, i - 1)].p, b = path[Math.min(n - 1, i + 1)].p; T.subVectors(b, a).normalize();
    if (!N) { N = Math.abs(T.y) < .9 ? V(0, 1, 0).cross(T).normalize() : V(1, 0, 0).cross(T).normalize(); }
    else { N.addScaledVector(T, -N.dot(T)).normalize(); }
    B.crossVectors(T, N);
    const { p, r } = path[i]; colorAt(p, c);
    for (let k = 0; k <= sides; k++) {
      const ang = k / sides * Math.PI * 2; tmp.copy(N).multiplyScalar(Math.cos(ang)).addScaledVector(B, Math.sin(ang));
      pos.push(p.x + tmp.x * r, p.y + tmp.y * r, p.z + tmp.z * r); nor.push(tmp.x, tmp.y, tmp.z);
      const st = .9 + .1 * Math.sin(ang * 5 + p.y * .9) * Math.sin(ang * 2 - p.y * .4); col.push(c.r * st, c.g * st, c.b * st);
    }
  }
  for (let i = 0; i < n - 1; i++) for (let k = 0; k < sides; k++) { const a = i * (sides + 1) + k, b = a + sides + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); return g;
}
function limbPath(r, a, b, r0, r1, { bow = .35, wander = .08, step = .28, flare = 0 } = {}) {
  const len = a.distanceTo(b), n = Math.max(3, Math.ceil(len / step));
  const ctl = a.clone().lerp(b, .45).add(V(0, len * bow, 0)).add(randUnit(r).multiplyScalar(len * wander));
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t, p = V().addScaledVector(a, u * u).addScaledVector(ctl, 2 * u * t).addScaledVector(b, t * t);
    let rad = lerp(r0, r1, Math.pow(t, .8)); if (flare) rad *= 1 + flare * Math.pow(1 - t, 6);
    out.push({ p, r: rad });
  }
  return out;
}

// Canopy field: a smooth union of spheres (polynomial smooth-min) and its gradient.
function smin(a, b, k) { const h = clamp(.5 + .5 * (b - a) / k, 0, 1); return lerp(b, a, h) - k * h * (1 - h); }
function field(blobs, k) {
  const f = p => { let d = 1e9; for (const b of blobs) d = smin(d, p.distanceTo(b.c) - b.r, k); return d; };
  const e = .03, t = V();
  f.grad = (p, out = V()) => out.set(
    f(t.copy(p).setX(p.x + e)) - f(t.copy(p).setX(p.x - e)),
    f(t.copy(p).setY(p.y + e)) - f(t.copy(p).setY(p.y - e)),
    f(t.copy(p).setZ(p.z + e)) - f(t.copy(p).setZ(p.z - e))).normalize();
  return f;
}

// Leaf cards: four vertices per card at its centre; aCard = (corner x, corner y, size, angle); the vertex shader
// spreads them toward the camera's right and up.
function cardGeometry(cards) {
  const n = cards.length, P = new Float32Array(n * 12), N = new Float32Array(n * 12), C = new Float32Array(n * 12), A = new Float32Array(n * 16), UV = new Float32Array(n * 8), I = [];
  const corner = [[-.5, -.5, 0, 0], [.5, -.5, 1, 0], [.5, .5, 1, 1], [-.5, .5, 0, 1]];
  let maxS = 0;
  cards.forEach((cd, i) => {
    maxS = Math.max(maxS, cd.size);
    for (let k = 0; k < 4; k++) {
      const v = i * 4 + k;
      P.set([cd.p.x, cd.p.y, cd.p.z], v * 3); N.set([cd.n.x, cd.n.y, cd.n.z], v * 3); C.set([cd.c.r, cd.c.g, cd.c.b], v * 3);
      A.set([corner[k][0], corner[k][1], cd.size, cd.ang], v * 4); const cell = cd.atlas || 0; UV.set([(corner[k][2] + (cell & 1)) * .5, (corner[k][3] + 1 - (cell >> 1)) * .5], v * 2);
    }
    const b = i * 4; I.push(b, b + 1, b + 2, b, b + 2, b + 3);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  g.setAttribute('color', new THREE.BufferAttribute(C, 3)); g.setAttribute('aCard', new THREE.BufferAttribute(A, 4));
  g.setAttribute('uv', new THREE.BufferAttribute(UV, 2)); g.setIndex(I);
  g.computeBoundingBox(); g.boundingBox.expandByScalar(maxS * .75); g.computeBoundingSphere(); g.boundingSphere.radius += maxS * .75;
  return g;
}

// The leaf atlas: four 256 cells. 0 broadleaf clump, 1 pine tuft, 2 a rounder broadleaf clump, 3 small round leaves.
// Drawn near-white so vertex colour paints the hue; each clump's silhouette ringed by a fatter edge pass.
let atlasTex = null;
function leafAtlas() {
  if (atlasTex) return atlasTex;
  const W = 512, H = 512, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d', { willReadFrequently: true });
  const r = rng(7), edge = 'rgb(104,108,86)';
  const clump = (cx, cy, leaves, veins) => {
    const shape = (l, grow) => { const len = l.len + grow, wid = l.wid + grow * .6; g.save(); g.translate(cx + Math.cos(l.a) * l.d, cy + Math.sin(l.a) * l.d); g.rotate(l.a);
      g.beginPath(); g.moveTo(-grow * .5, 0); g.bezierCurveTo(len * .25, -wid, len * l.tip, -wid * .75, len, 0); g.bezierCurveTo(len * l.tip, wid * .75, len * .25, wid, -grow * .5, 0); g.closePath(); g.restore(); };
    g.fillStyle = edge; for (const l of leaves) { shape(l, 9); g.fill(); }
    for (const l of leaves) { shape(l, 0); const v = Math.round(255 * l.shade); g.fillStyle = `rgb(${v},${v},${Math.round(v * .97)})`; g.fill(); }
    g.strokeStyle = 'rgba(120,124,104,.45)'; g.lineWidth = 2.5; g.lineCap = 'round';
    if (veins) for (const l of leaves) { if (!l.vein) continue; const ca = Math.cos(l.a), sa = Math.sin(l.a), x0 = cx + ca * (l.d + 14), y0 = cy + sa * (l.d + 14);
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0 + ca * l.len * .55, y0 + sa * l.len * .55); g.stroke(); }
  };
  const broad = (cx, cy, n, lenB, widB) => {
    const L = [];
    for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2 + r() * .5; L.push({ a, len: lenB + r() * 28, wid: widB + r() * 8, d: 6 + r() * 14, shade: .9 + r() * .1, tip: .78, vein: true }); }
    L.push({ a: r() * 6.28, len: lenB * .72, wid: widB * 1.1, d: 0, shade: 1, tip: .78 }, { a: r() * 6.28, len: lenB * .7, wid: widB * 1.05, d: 0, shade: .96, tip: .78 });
    clump(cx, cy, L, true);
  };
  broad(128, 128, 8, 70, 30);
  broad(128, 384, 7, 62, 34);
  { const L = []; for (let i = 0; i < 18; i++) { const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 62; L.push({ a: r() * 6.28, len: 34 + r() * 10, wid: 17 + r() * 4, d: 0, shade: .88 + r() * .12, tip: .6, ox: Math.cos(a) * d, oy: Math.sin(a) * d }); }
    L.sort((p, q) => p.oy - q.oy);
    const oval = (l, grow) => { const len = l.len + grow, wid = l.wid + grow * .6; g.rotate(l.a); g.beginPath(); g.moveTo(-len * .5, 0);
      g.bezierCurveTo(-len * .3, -wid, len * .3, -wid, len * .5, 0); g.bezierCurveTo(len * .3, wid, -len * .3, wid, -len * .5, 0); g.closePath(); };
    g.fillStyle = edge; for (const l of L) { g.save(); g.translate(384 + l.ox, 384 + l.oy); oval(l, 9); g.fill(); g.restore(); }
    for (const l of L) { g.save(); g.translate(384 + l.ox, 384 + l.oy); oval(l, 0); const v = Math.round(255 * l.shade); g.fillStyle = `rgb(${v},${v},${Math.round(v * .97)})`; g.fill(); g.restore(); } }
  const px = 384, py = 66;
  g.lineCap = 'round';
  for (let pass = 0; pass < 2; pass++) for (let i = 0; i < 56; i++) {
    const t = i / 55, a = lerp(.42, Math.PI - .42, t) + (r() - .5) * .1, len = 62 + Math.pow(Math.sin(t * Math.PI), 1.5) * 92 + r() * 14;
    const sx = px + (t - .5) * 40, sy = py + Math.abs(t - .5) * 10, ex = sx + Math.cos(a) * len * .86, ey = sy + Math.sin(a) * len * .9;
    g.beginPath(); g.moveTo(sx, sy); g.quadraticCurveTo((sx + ex) / 2, (sy + ey) / 2 - 18, ex, ey);
    if (pass === 0) { g.lineWidth = 9; g.strokeStyle = edge; } else { const v = Math.round(255 * (.84 + r() * .16)); g.lineWidth = 4; g.strokeStyle = `rgb(${v},${v},${v})`; }
    g.stroke();
  }
  g.beginPath(); g.moveTo(px - 30, py + 4); g.quadraticCurveTo(px, py - 8, px + 30, py + 4); g.lineWidth = 9; g.strokeStyle = edge; g.stroke();
  const im = g.getImageData(0, 0, W, H), d = im.data;   // bleed: transparent texels take the leaf grey so mips never darken the cut edge
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] < 8) { d[i] = d[i + 1] = 200; d[i + 2] = 194; d[i + 3] = 0; }
  g.putImageData(im, 0, 0);
  atlasTex = new THREE.CanvasTexture(cv); atlasTex.colorSpace = THREE.SRGBColorSpace; atlasTex.anisotropy = 4;
  atlasTex.minFilter = THREE.LinearMipmapLinearFilter; atlasTex.generateMipmaps = true;
  return atlasTex;
}

// Leaf materials. The vertex hook turns the four centre-points into a camera-facing card in object space (meshes,
// instances and the shadow pass alike), with a little per-card flutter from the shared wind.
const BILLBOARD = /* glsl */`
mat3 lbBV = mat3(modelViewMatrix);
#ifdef USE_INSTANCING
  lbBV = lbBV * mat3(instanceMatrix);
  vec3 lbCW = (modelMatrix * instanceMatrix * vec4(position, 1.)).xyz;
#else
  vec3 lbCW = (modelMatrix * vec4(position, 1.)).xyz;
#endif
vec3 lbBR = normalize(vec3(lbBV[0][0], lbBV[1][0], lbBV[2][0]));
vec3 lbBU = normalize(vec3(lbBV[0][1], lbBV[1][1], lbBV[2][1]));
vec3 lbBF = normalize(vec3(lbBV[0][2], lbBV[1][2], lbBV[2][2]));
vec4 lbFw = lbWindAt(lbCW, uTime);
float lbAng = aCard.w + lbFw.w * LB_FLUTTER * uWind.z + (lbFw.z - .5) * LB_FLUTTER * .6;
float lbCs = cos(lbAng), lbSn = sin(lbAng);
vec2 lbCo = mat2(lbCs, lbSn, -lbSn, lbCs) * aCard.xy * aCard.z * LB_GROW;
#ifdef LB_INKPX
{ float lbZ = max(-(viewMatrix * vec4(lbCW, 1.)).z, .1);
  float lbW = min(LB_INKPX / 900. * 2. * lbZ / projectionMatrix[1][1], LB_INKMAX);
  lbW *= mix(1., .3, smoothstep(14., 40., lbZ));   // thinner with distance: a far crown's rim of 3 px per card crawled
  // never more than a sixth of the card: where a card is only a few pixels on screen (a road tree 10-20 m off, the game's
  // trees being smaller than the lookbook's hero) a full rim round every card stair-stepped the crown's edge (playtest 11/24)
  lbW = min(lbW, aCard.z * .16);
  lbCo *= 1. + 2. * lbW / max(aCard.z, .01); }
#endif
vec3 lbRay = normalize((viewMatrix * vec4(lbCW, 1.)).xyz);
vec3 lbLeafP = position + lbBR * lbCo.x + lbBU * lbCo.y + (lbBR * lbRay.x + lbBU * lbRay.y + lbBF * lbRay.z) * LB_PUSH;
#define position lbLeafP
`;
function hookCards(mat, { grow = 1, push = 0, flutter = .14, rim = 0, inkPx = 0, inkMax = .06 } = {}) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    sh.vertexShader = (inkPx ? `#define LB_INKPX ${inkPx.toFixed(3)}\n#define LB_INKMAX ${inkMax.toFixed(3)}\n` : '') + `#define LB_GROW ${grow.toFixed(3)}\n#define LB_PUSH ${push.toFixed(3)}\n#define LB_FLUTTER ${flutter.toFixed(3)}\nattribute vec4 aCard;\n` +
      sh.vertexShader.replace('#include <begin_vertex>', BILLBOARD + '#include <begin_vertex>\n#undef position');
    // calm: as a leaf card shrinks on screen, its painted leaf edges and veins (the atlas's darker rings) flatten toward
    // the clump's mean, so a crown 40 m off reads as soft masses, not a speckle that crawls as the wind moves the cards
    if (rim > 0) sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', /* glsl */`#include <map_fragment>
{ float lbTx = length(fwidth(vMapUv)) * 512.;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.9, .9, .88), smoothstep(.9, 2.6, lbTx) * .8); }`);
    if (rim > 0) sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', /* glsl */`
{ vec3 lbV = normalize(vViewPosition), lbL = normalize((viewMatrix * vec4(uSunDir, 0.)).xyz);
  float lbR = pow(1. - clamp(dot(normal, lbV), 0., 1.), 2.2) * smoothstep(.0, .55, dot(normal, lbL));
  outgoingLight += diffuseColor.rgb * uSunColor * smoothstep(.30, .42, lbR + lbRampJitter) * ${rim.toFixed(3)}; }
#include <opaque_fragment>`);
  };
  const key = `cards:${grow}:${push}:${flutter}:${rim}:${inkPx}:${inkMax}`, prevKey = mat.customProgramCacheKey;
  mat.customProgramCacheKey = () => key + (prevKey ? prevKey.call(mat) : '');
  return mat;
}
let leafRamp, coreRampTex, decoRampTex;
const coreRamp = () => coreRampTex ||= toonRamp({ levels: [.62, .76, .88], edges: [.4, .62], soft: .2 });
const decoRamp = () => decoRampTex ||= toonRamp({ levels: [.62, .86, 1.08], edges: [.38, .7], soft: .03 });
function leafMaterials(wind, { inkPush = .4, inkPx = 3.2, inkMax = .07, ink = true } = {}) {
  const map = leafAtlas();
  leafRamp ||= toonRamp({ levels: [.54, .8, 1], edges: [.42, .62], soft: .045 });
  const leaves = hookCards(new THREE.MeshToonMaterial({ color: 0xffffff, map, vertexColors: true, gradientMap: leafRamp, alphaTest: .5, alphaToCoverage: true }), { rim: .9 });
  patchMaterial(leaves, { grain: { amount: .05, scale: 2.4, ramp: .07 }, wind, fog: true });
  let inkM = null;
  if (ink) { inkM = hookCards(new THREE.MeshBasicMaterial({ color: PAL.ink, map, alphaTest: .5, alphaToCoverage: true }), { push: inkPush, inkPx, inkMax }); patchMaterial(inkM, { wind, fog: true }); }
  const depth = hookCards(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: .5 }), { flutter: 0 });
  patchMaterial(depth, {});
  return { leaves, ink: inkM, depth };
}

// Card paint: hue by species and season, value by depth (contact darkening) and height (sunny tops a touch yellow).
function paintCard(r, { hue, sat, lit, season = 0 }, depth01, ny) {
  const turn = season <= 0 ? 0 : .02 + Math.pow(season, 1.4) * .9;
  let h = hue + (r() - .5) * 9 + ny * 6, s = sat + (r() - .5) * .06, l = lit + (r() - .5) * .04 + ny * .025;
  if (r() < turn) { const k = r() * (season > .5 ? 1 : .8); h = k < .5 ? lerp(48, 62, r()) : k < .8 ? lerp(30, 42, r()) : lerp(8, 18, r()); s = .62 + r() * .2; l = .46 + r() * .08; }
  l *= lerp(1, .74, depth01) * lerp(.8, 1, sstep(ny, -.6, .45));
  return hsl(h, s, l);
}
function crownCards(r, blobs, { count, size, k = .55, thick = .5, bend = .7, paint, centre, cells = [0, 2] }) {
  const f = field(blobs, k), cards = [], g = V(), rad = V(), tot = blobs.reduce((s, b) => s + b.r * b.r, 0);
  const ctr = centre || blobs.reduce((s, b) => s.addScaledVector(b.c, b.r * b.r / tot), V());
  for (let i = 0, guard = 0; i < count && guard < count * 20; i++, guard++) {
    let pick = r() * tot, b = blobs[0]; for (const bb of blobs) { pick -= bb.r * bb.r; if (pick <= 0) { b = bb; break; } }
    const p = b.c.clone().addScaledVector(randUnit(r), b.r);
    for (let it = 0; it < 4; it++) { const d = f(p); f.grad(p, g); p.addScaledVector(g, -d); }
    if (Math.abs(f(p)) > .15) { i--; continue; }
    f.grad(p, g);
    const dep = Math.pow(r(), 1.7) * thick; p.addScaledVector(g, -dep);
    rad.subVectors(p, ctr).normalize();
    const n = g.clone().lerp(rad, bend).add(randUnit(r).multiplyScalar(.06)).normalize();
    cards.push({ p, n, size: size * (.8 + r() * .4), ang: r() * Math.PI * 2, c: paint(r, dep / thick, n.y), atlas: cells[Math.floor(r() * cells.length)] });
  }
  return cards;
}
function crownCore(blobs, { shrink = .74, k = .55, color, detail = 2 }) {
  const f = field(blobs, k), parts = blobs.map(b => new THREE.IcosahedronGeometry(b.r * shrink, detail).translate(b.c.x, b.c.y, b.c.z));
  const g = mergeGeometries(parts), p = g.attributes.position, n = g.attributes.normal, v = V(), gr = V(), cols = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); f.grad(v, gr); n.setXYZ(i, gr.x, gr.y, gr.z); cols.set([color.r, color.g, color.b], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3)); g.deleteAttribute('uv');
  return g;
}
function crownPoints(r, blobs, n, { k = .55, out = .08, gap = .4, keep = () => true } = {}) {
  const f = field(blobs, k), g = V(), pts = [], tot = blobs.reduce((s, b) => s + b.r * b.r, 0);
  for (let tries = 0; pts.length < n && tries < n * 80; tries++) {
    let pick = r() * tot, b = blobs[0]; for (const bb of blobs) { pick -= bb.r * bb.r; if (pick <= 0) { b = bb; break; } }
    const p = b.c.clone().addScaledVector(randUnit(r), b.r);
    for (let it = 0; it < 4; it++) { const d = f(p); f.grad(p, g); p.addScaledVector(g, -d); }
    if (Math.abs(f(p)) > .12) continue;
    f.grad(p, g); if (!keep(p, g)) continue;
    if (pts.some(q => q.p.distanceToSquared(p) < gap * gap)) continue;
    pts.push({ p: p.addScaledVector(g, out), n: g.clone() });
  }
  return pts;
}
function decoPart(r, pts, { radius, colors, wind, ink = { px: 1.6, maxWorld: .03 }, squash = 1 }) {
  const parts = pts.map(({ p }) => {
    const g = new THREE.IcosahedronGeometry(radius * (.85 + r() * .3), 0).scale(1, squash, 1).translate(p.x, p.y, p.z);
    const c = new THREE.Color(colors[Math.floor(r() * colors.length)]), n = g.attributes.position.count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3); g.setAttribute('color', new THREE.BufferAttribute(a, 3)); g.deleteAttribute('uv');
    return g;
  });
  return { kind: 'deco', geo: mergeGeometries(parts), mat: toonMat(0xffffff, { vertexColors: true, wind, grain: false, ramp: decoRamp() }), ink: { ...ink, wind } };
}
const barkColor = (base, footDark = .58) => (p, c) => c.set(base).multiplyScalar(lerp(footDark, 1, sstep(p.y, -.05, 1.3)) * lerp(1, 1.12, sstep(p.y, 2, 5)));
const barkMat = wind => toonMat(0xffffff, { vertexColors: true, wind, grain: { amount: .12, scale: 3.2, ramp: .08 } });

// ---------------------------------------------------------------------------------------------------------------
// Species. tier 'near' | 'mid' | 'far'. Each returns { parts: [{ kind, geo, mat|mats, ink? }] }.
const OAK_BLOBS = [[0, 4.7, 0, 2.0], [1.55, 4.0, .45, 1.45], [-1.45, 4.25, -.3, 1.5], [.15, 5.75, -.45, 1.35], [-.45, 3.75, 1.25, 1.25], [.65, 4.1, -1.35, 1.3]];
export function broadleaf({ seed = 1, season = .12, hue = 98, tier = 'near', cheap = false, fruit } = {}) {
  const r = rng(seed), wind = { amount: .006, from: 1.2, stiffness: 2 };
  const blobs = OAK_BLOBS.map(([x, y, z, rr]) => ({ c: V(x + (r() - .5) * .3, y + (r() - .5) * .2, z + (r() - .5) * .3), r: rr * (.92 + r() * .16) }));
  const pal = { hue, sat: .52, lit: .47, season }, coreCol = paintCard(rng(seed + 9), { ...pal, season: 0 }, .5, 0);
  const col = barkColor(new THREE.Color(0x7d5633)), top = V((r() - .5) * .25, 2.35, (r() - .5) * .25);
  if (tier === 'far') {   // one lump crown (the four biggest blobs, 20 faces each), lit-leaf colour, on a stub trunk: ~110 vertices
    const big = [...blobs].sort((a, b) => b.r - a.r).slice(0, 4);
    const crown = mergeVertices(crownCore(big, { shrink: 1.04, detail: 0, color: paintCard(rng(seed + 3), { ...pal, season: season * .5 }, .15, .2) }), 1e-3);
    const trunk = tube(limbPath(r, V(0, -.2, 0), top, .3, .2, { bow: 0, wander: 0, step: 1.2 }), 4, col);
    return { parts: [{ kind: 'solid', geo: mergeGeometries([trunk, crown]), mat: toonMat(0xffffff, { vertexColors: true, grain: false }) }] };
  }
  const mid = tier === 'mid', lean = cheap || mid, sides = mid ? 4 : cheap ? 6 : 7, bark = [];
  bark.push(tube(limbPath(r, V(0, -.1, 0), top, .3, .2, { bow: .02, wander: .05, flare: .55, step: mid ? .8 : .28 }), sides + 1, col));
  if (!mid) for (let i = 0; i < 3; i++) { const a = i / 3 * Math.PI * 2 + r() * .8; bark.push(tube(limbPath(r, V(0, .5, 0), V(Math.cos(a) * .55, -.22, Math.sin(a) * .55), .16, .07, { bow: .12, wander: .05, step: .4 }), 5, col)); }
  blobs.forEach(b => {
    const from = top.clone().add(V(0, -r() * .5, 0)), to = b.c.clone().lerp(top, .25);
    const path = limbPath(r, from, to, .15, .05, { bow: .18, wander: .1, step: mid ? .9 : .4 }); bark.push(tube(path, mid ? 3 : 5, col));
    if (!lean) for (let j = 0; j < 1; j++) {
      const at = path[Math.floor(path.length * (.45 + r() * .3))], tip = b.c.clone().addScaledVector(randUnit(r), b.r * .7);
      bark.push(tube(limbPath(r, at.p, tip, at.r * .6, .015, { bow: .1, wander: .15, step: .4 }), 3, col));
    }
  });
  const cards = mid ? (cheap ? 110 : 160) : cheap ? 380 : 900, cardSize = mid ? (cheap ? 1.9 : 1.6) : cheap ? 1.05 : .8;
  const cardList = crownCards(r, blobs, { count: cards, size: cardSize, paint: (rr, d, ny) => paintCard(rr, pal, d, ny) });
  const core = crownCore(blobs, { color: coreCol, detail: mid ? 0 : 1 });
  if (mid) return { parts: [
    { kind: 'solid', geo: mergeGeometries([mergeGeometries(bark), mergeVertices(core, 1e-3)]), mat: toonMat(0xffffff, { vertexColors: true, wind, ramp: coreRamp(), grain: false }) },
    { kind: 'leaves', geo: cardGeometry(cardList), mats: leafMaterials(wind, { ink: false }) }] };
  return { parts: [
    { kind: 'bark', geo: mergeGeometries(bark), mat: barkMat(wind), ink: { px: 2, maxWorld: .04, wind } },
    { kind: 'core', geo: core, mat: toonMat(0xffffff, { vertexColors: true, wind, ramp: coreRamp(), grain: { amount: .14, scale: 2.6 } }) },
    { kind: 'leaves', geo: cardGeometry(cardList), mats: leafMaterials(wind, { ink: !cheap }) },
    ...(fruit ? [decoPart(r, crownPoints(r, blobs, fruit.n, { out: fruit.out ?? .1, keep: fruit.keep || ((p, n) => n.y < .5 && n.y > -.75) }), { ...fruit, wind })] : []),
  ] };
}

export function pine({ seed = 3, tier = 'near', cheap = false, lift: LIFT = .6 } = {}) {
  const r = rng(seed), wind = { amount: .0035, from: 1, stiffness: 2 };
  const tiers = [[1.35, 2.1, 2.0], [2.45, 2.0, 1.65], [3.45, 1.9, 1.32], [4.4, 1.8, 1.0], [5.3, 1.7, .68], [6.1, 1.4, .4]].map(([y, h, R]) => ({ y: y + LIFT, h, R }));
  const col = barkColor(new THREE.Color(0x6e4528)), pal = { hue: 134, sat: .42, lit: .43, season: 0 };
  if (tier === 'far') {
    const cones = tiers.filter((_, i) => i % 2 === 0).map(t => new THREE.ConeGeometry(t.R * 1.05, t.h * 1.6, 7, 1).translate(0, t.y + t.h * .7, 0));
    const c = paintCard(rng(seed + 4), pal, .2, .3), g = mergeGeometries(cones.map(cg => { cg.deleteAttribute('uv'); return cg; }));
    const cols = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < cols.length; i += 3) cols.set([c.r, c.g, c.b], i); g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    const trunk = tube(limbPath(r, V(0, -.2, 0), V(0, 2 + LIFT, 0), .22, .16, { bow: 0, wander: 0, step: 1.5 }), 5, col);
    return { parts: [{ kind: 'solid', geo: mergeGeometries([trunk, g]), mat: toonMat(0xffffff, { vertexColors: true, grain: false }) }] };
  }
  const mid = tier === 'mid', sides = mid ? 5 : cheap ? 6 : 8, bark = [];
  bark.push(tube(limbPath(r, V(0, -.1, 0), V(0, 7.4 + LIFT, 0), .24, .02, { bow: 0, wander: .01, flare: .5, step: mid ? .8 : .28 }), sides + 1, col));
  if (!cheap && !mid) tiers.forEach(t => { for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2 + r(); bark.push(tube(limbPath(r, V(0, t.y + t.h * .25, 0), V(Math.cos(a) * t.R * .85, t.y + .05, Math.sin(a) * t.R * .85), .06, .015, { bow: -.05, wander: .05 }), 4, col)); } });
  const cards = mid ? (cheap ? 110 : 150) : cheap ? 340 : 700, cardSize = mid ? (cheap ? 1.75 : 1.5) : cheap ? .95 : .78;
  const area = tiers.reduce((a, t) => a + t.R * Math.hypot(t.R, t.h), 0), list = [], cores = [];
  tiers.forEach(t => {
    const n = Math.round(cards * t.R * Math.hypot(t.R, t.h) / area);
    for (let i = 0; i < n; i++) {
      const h01 = Math.pow(r(), 1.25), y = t.y + h01 * t.h, maxR = t.R * (1 - h01), ring = .55 + .45 * Math.sqrt(r()), a = r() * Math.PI * 2;
      const p = V(Math.cos(a) * maxR * ring, y - (1 - ring) * .25, Math.sin(a) * maxR * ring);
      const nrm = V(Math.cos(a) * t.h, t.R * 1.1, Math.sin(a) * t.h).normalize().add(randUnit(r).multiplyScalar(.12)).normalize();
      const depth = clamp((1 - ring) * 1.6 + (1 - h01) * .25 * (1 - ring), 0, 1);
      list.push({ p, n: nrm, size: cardSize * (.75 + r() * .45) * lerp(.8, 1.1, maxR / 2), ang: (r() - .5) * .5, c: paintCard(r, pal, depth, nrm.y - .5), atlas: 1 });
    }
    const cg = new THREE.ConeGeometry(t.R * .82, t.h * .95, mid || cheap ? 8 : 12, 1, true).translate(0, t.y + t.h * .5 - .1, 0); cg.deleteAttribute('uv'); cores.push(cg);
  });
  const coreGeo = mergeGeometries(cores), cc = paintCard(rng(seed + 9), pal, .75, 0), cols = new Float32Array(coreGeo.attributes.position.count * 3);
  for (let i = 0; i < cols.length; i += 3) cols.set([cc.r, cc.g, cc.b], i);
  coreGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  const coreMat = toonMat(0xffffff, { vertexColors: true, wind, side: THREE.DoubleSide, ramp: coreRamp(), grain: false });
  if (mid) { const b = mergeGeometries(bark); b.deleteAttribute('uv');
    return { parts: [{ kind: 'solid', geo: mergeGeometries([b, coreGeo]), mat: coreMat }, { kind: 'leaves', geo: cardGeometry(list), mats: leafMaterials(wind, { ink: false }) }] }; }
  return { parts: [
    { kind: 'bark', geo: mergeGeometries(bark), mat: barkMat(wind), ink: { px: 2, maxWorld: .04, wind } },
    { kind: 'core', geo: coreGeo, mat: coreMat },
    { kind: 'leaves', geo: cardGeometry(list), mats: leafMaterials(wind, { inkPush: .25, inkPx: 2.8, ink: !cheap }) },
  ] };
}

export function bush({ seed = 5, season = 0, hue = 100, tier = 'near', cheap = false, flowers } = {}) {
  const r = rng(seed), wind = { amount: .05, from: .1, stiffness: 2 };
  const blobs = [[0, .52, 0, .62], [.48, .36, .18, .44], [-.46, .38, -.15, .46], [.05, .4, .45, .4]].map(([x, y, z, rr]) => ({ c: V(x, y, z), r: rr * (.9 + r() * .2) }));
  const pal = { hue, sat: .52, lit: .52, season }, mid = tier !== 'near';
  const cards = mid ? 46 : cheap ? 90 : 160, cardSize = mid ? .72 : cheap ? .48 : .4;
  const list = crownCards(r, blobs, { count: cards, size: cardSize, k: .3, thick: .25, bend: .55, paint: (rr, d, ny) => paintCard(rr, pal, d, ny), centre: V(0, .25, 0), cells: [3, 2] });
  return { parts: [
    { kind: 'core', geo: crownCore(blobs, { color: paintCard(rng(seed + 9), { ...pal, season: 0 }, .9, -.4), k: .3, shrink: .78, detail: 1 }), mat: toonMat(0xffffff, { vertexColors: true, wind, ramp: coreRamp(), grain: false }) },
    { kind: 'leaves', geo: cardGeometry(list), mats: leafMaterials(wind, { inkPush: .12, inkPx: 2.4, inkMax: .03, ink: !cheap && !mid }) },
    ...(flowers && !mid ? [decoPart(r, crownPoints(r, blobs, flowers.n, { k: .3, out: .05, gap: .17, keep: (p, n) => n.y > -.25 }), { radius: .075, ...flowers, wind, ink: { px: 1.3, maxWorld: .018 } })] : []),
  ] };
}

// ---------------------------------------------------------------------------------------------------------------
// plantShared(sp, matrices, colors, count, { ink, cast }) -> Group of InstancedMeshes that all share `matrices` (an
// InstancedBufferAttribute) and, on the leaves and solids, `colors` (instance tint).
function plantShared(sp, matrices, colors, count, { ink = true, cast = true } = {}) {
  const group = new THREE.Group();
  const mk = (geo, mat, tint) => {
    const m = new THREE.InstancedMesh(geo, mat, count); m.instanceMatrix = matrices; if (tint && colors) m.instanceColor = colors;
    m.computeBoundingSphere(); m.userData.noFit = true; return m;
  };
  for (const p of sp.parts) {
    if (p.kind === 'leaves') {
      const leaves = mk(p.geo, p.mats.leaves, true); leaves.castShadow = cast; leaves.receiveShadow = false; leaves.customDepthMaterial = p.mats.depth; group.add(leaves);
      if (ink && p.mats.ink) { const im = mk(p.geo, p.mats.ink, false); im.castShadow = false; im.userData.ink = true; im.renderOrder = -1; group.add(im); }
    } else {
      const m = mk(p.geo, p.mat, p.kind === 'solid'); m.castShadow = cast && p.kind !== 'deco'; m.receiveShadow = true; group.add(m);
      if (p.ink && ink) inkOutline(m, p.ink);
    }
  }
  return group;
}

// ---------------------------------------------------------------------------------------------------------------
// The valley's species. Built once each, lazily.
const SPECIES = {
  oak: { near: c => broadleaf({ seed: 4, season: .06, hue: 100, cheap: c }), mid: c => broadleaf({ seed: 4, season: .06, hue: 100, tier: 'mid', cheap: c }), far: () => broadleaf({ seed: 4, hue: 100, tier: 'far' }), shadowR: 2.7 },
  apple: { near: c => broadleaf({ seed: 6, season: .04, hue: 96, cheap: c, fruit: { n: c ? 18 : 28, radius: .16, colors: [0xe0302a, 0xd7262c, 0xee4a2a, 0xc8202a] } }), shadowR: 2.7 },
  autumn: { near: c => broadleaf({ seed: 21, season: .9, cheap: c }), mid: c => broadleaf({ seed: 21, season: .9, tier: 'mid', cheap: c }), far: () => broadleaf({ seed: 21, season: .9, tier: 'far' }), shadowR: 2.7 },
  pine: { near: c => pine({ seed: 8, cheap: c }), mid: c => pine({ seed: 8, tier: 'mid', cheap: c }), far: () => pine({ seed: 8, tier: 'far' }), shadowR: 2.2 },
  shrub: { near: c => bush({ seed: 5, hue: 108, cheap: c, flowers: { n: c ? 7 : 11, colors: [0xff9fb8, 0xffc2d4, 0xfff0f4, 0xfff6e2, 0xffe066] } }), mid: c => bush({ seed: 5, hue: 104, tier: 'mid', cheap: c }), shadowR: .85, low: true },
  berry: { near: c => bush({ seed: 6, hue: 92, season: .15, cheap: c, flowers: { n: c ? 6 : 9, radius: .06, colors: [0xd7262c, 0xe8402e] } }), shadowR: .85, low: true },
};
// which species stands for each planted kind in each tier: the mid and far tiers fold the kinds together (an apple tree
// is an oak from 100 m; a berry bush is a bush), so a chunk is a handful of draw calls
const TIER = {
  near: { oak: 'oak', apple: 'apple', autumn: 'autumn', pine: 'pine', shrub: 'shrub', berry: 'berry' },
  mid: { oak: 'oak', apple: 'oak', autumn: 'autumn', pine: 'pine', shrub: 'shrub', berry: 'shrub' },
  far: { oak: 'oak', apple: 'oak', autumn: 'autumn', pine: 'pine' },
};
const built = new Map();
function species(kind, tier, cheap) { const k = kind + ':' + tier; if (!built.has(k)) built.set(k, SPECIES[kind][tier]?.(cheap) || null); return built.get(k); }

// buildForest: chunk the plantings; each chunk gets its tiers (Groups, hidden until the caller picks one).
// Bands by distance from the road: 0 (|z| < 40, both sides, near trees cast shadows), 1 (40-140), 2 (140-420),
// 3 (420-900), 4 (900+), in chunks 120, 160, 240, 480, 480 m long. Near tier only in bands 0-1, mid in 0-2, far
// everywhere; bushes have no far tier. Each tier groups the chunk's trees by its own species (TIER).
export function buildForest({ items, heightAt, cheap = false, x0 = -200, dist }) {
  const D = dist || (cheap ? { near: 40, mid: 220, far: 1000 } : { near: 70, mid: 300, far: 1300 });   // from the chunk's edge
  const BANDS = [0, 40, 140, 420, 900, 2400], CHUNK = cheap ? [240, 320, 480, 960, 960] : [160, 240, 400, 800, 800], bandOf = az => { let b = 0; while (b < BANDS.length - 2 && az >= BANDS[b + 1]) b++; return b; };
  // chunks wide enough that the forest is ~100 draws on the laptop and fewer on lite (each chunk: one draw per species and part)
  const chunks = new Map();
  for (const kind in items) for (const t of items[kind]) {
    const az = Math.abs(t.z), b = bandOf(az), side = b === 0 ? 0 : t.z < 0 ? -1 : 1, ci = Math.floor((t.x - x0) / CHUNK[b]), key = ci + ':' + b + ':' + side;
    let c = chunks.get(key); if (!c) chunks.set(key, c = { ci, b, side, list: [] });
    c.list.push([kind, t]);
  }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
  // one tier's plantings in a chunk: group the chunk's trees by that tier's species, one shared matrix + tint attribute each
  function tier(c, name, opts) {
    const g = new THREE.Group(); g.visible = false; g.name = 'trees-' + name; const by = new Map();
    for (const [kind, t] of c.list) { const sp = TIER[name][kind]; if (sp) (by.get(sp) || by.set(sp, []).get(sp)).push(t); }
    for (const [sp, list] of by) {
      const n = list.length, mats = new THREE.InstancedBufferAttribute(new Float32Array(n * 16), 16), cols = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
      list.forEach((t, i) => {
        m4.compose(v.set(t.x, heightAt(t.x, t.z) - .05 * t.s, t.z), q.setFromAxisAngle(up, t.ry || 0), s.setScalar(t.s)); m4.toArray(mats.array, i * 16);
        col.setRGB(t.tint?.[0] ?? 1, t.tint?.[1] ?? 1, t.tint?.[2] ?? 1).toArray(cols.array, i * 3);
      });
      g.add(plantShared(species(sp, name, cheap), mats, cols, n, typeof opts === 'function' ? opts(sp) : opts));
    }
    return g;
  }
  const out = [];
  for (const c of chunks.values()) {
    const W = CHUNK[c.b], cx = x0 + (c.ci + .5) * W, z0 = BANDS[c.b], z1 = BANDS[c.b + 1], cz = c.side * (z0 + z1) / 2, r = Math.hypot(W / 2, c.b === 0 ? z1 : (z1 - z0) / 2) + 8;
    const levels = [];
    if (c.b <= 1) {
      const near = tier(c, 'near', sp => ({ ink: !cheap, cast: c.b === 0 || (!cheap && !SPECIES[sp].low) }));
      const mid = tier(c, 'mid', { ink: false, cast: false });
      const bl = blobInstances(c.list.map(([kind, t]) => [t.x, heightAt(t.x, t.z), t.z, SPECIES[kind].shadowR * t.s]), .3), b2 = new THREE.InstancedMesh(bl.geometry, bl.material, bl.count);
      b2.instanceMatrix = bl.instanceMatrix; b2.renderOrder = 1; b2.userData.noFit = true; b2.computeBoundingSphere(); near.add(bl); mid.add(b2);
      levels.push([D.near, near], [D.mid, mid]);
    } else if (c.b === 2) levels.push([D.mid, tier(c, 'mid', { ink: false, cast: false })]);
    const far = tier(c, 'far', { ink: false, cast: false }); if (far.children.length) levels.push([D.far, far]);
    out.push({ cx, cz, r, levels });
  }
  return out;
}
