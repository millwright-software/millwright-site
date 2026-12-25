// Lookbook: trees. The animated-film fluffy tree, in the paper-theatre look. CC0: every line written for this game.
//
// WHAT IT IS. A tree is three parts that share one wind:
//   bark    a procedurally branched, tapered tube trunk (trunk -> limbs aimed into the canopy -> twigs, plus root flare),
//           toon + grain + ink hull.
//   core    the canopy's blobs as a dark solid, so the gaps between leaf cards show deep shade, never sky.
//   leaves  a few hundred camera-facing leaf-clump cards scattered over a smooth union of blobs. Each card's normal is the
//           canopy's normal at that spot (the blended blobs' gradient, bent toward the canopy centre's radial), not the
//           card's own facing, so the toon ramp shades the whole crown as one soft round mass. Cards deep inside are
//           darkened (contact darkening); sunny-side cards drift a touch yellow; a share of cards turns by season.
//   ink     (laptop) the same cards again, drawn a little bigger in ink and pushed back from the camera: only the crown's
//           silhouette and its deepest folds show it. That is ART-DIRECTION rule 2 ("draw the silhouette's ink pass
//           first and wider") done in 3D. Touch skips it.
//
// The idea list is the usual one for stylised trees (camera-facing foliage cards with normals transferred from a
// simple proxy shape); the code is ours.
//
// Every species is a set of geometries plus materials, planted with plant(species, transforms): one transform makes plain
// meshes, more make InstancedMeshes, so a whole grove is four draw calls (five with ink). The leaf shader handles
// instancing, so this lifts into env.js unchanged.
//
// CHEAP PATH (touch, or ?cheap): about half the cards at ~1.35x the size, no ink pass, fewer tube sides, no twigs, a
// smaller far grove. Numbers are in the report and on ?hud.

import { THREE, toonMat, toonRamp, patchMaterial, inkOutline, blobShadow, PAL, isTouch } from './common.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const Q = new URLSearchParams(location.search);
export const CHEAP = isTouch || Q.has('cheap');

// ---------------------------------------------------------------------------------------------------------------
// small helpers
function rng(seed) { let s = (seed * 2654435761) >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = THREE.MathUtils.clamp, lerp = THREE.MathUtils.lerp, sstep = THREE.MathUtils.smoothstep;
const hsl = (h, s, l) => new THREE.Color().setHSL(((h % 360) + 360) % 360 / 360, clamp(s, 0, 1), clamp(l, 0, 1), THREE.SRGBColorSpace);
function randUnit(r, out = V()) { const z = r() * 2 - 1, a = r() * Math.PI * 2, s = Math.sqrt(1 - z * z); return out.set(Math.cos(a) * s, z, Math.sin(a) * s); }

// ---------------------------------------------------------------------------------------------------------------
// Bark: tapered tubes along curved paths, framed by parallel transport so the rings never twist.
// path = [{ p: Vector3, r }]. Vertex colour darkens toward the ground (contact darkening on the trunk foot).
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
      const st = .9 + .1 * Math.sin(ang * 5 + p.y * .9) * Math.sin(ang * 2 - p.y * .4); col.push(c.r * st, c.g * st, c.b * st);   // bark ridges
    }
  }
  for (let i = 0; i < n - 1; i++) for (let k = 0; k < sides; k++) {
    const a = i * (sides + 1) + k, b = a + sides + 1; idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); return g;
}
// A limb: a quadratic curve from a toward b, bowed upward and wandering a little, radius r0 -> r1.
function limbPath(r, a, b, r0, r1, { bow = .35, wander = .08, step = .28, flare = 0 } = {}) {
  const len = a.distanceTo(b), n = Math.max(3, Math.ceil(len / step));
  const ctl = a.clone().lerp(b, .45).add(V(0, len * bow, 0)).add(randUnit(r).multiplyScalar(len * wander));
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    const p = V().addScaledVector(a, u * u).addScaledVector(ctl, 2 * u * t).addScaledVector(b, t * t);
    let rad = lerp(r0, r1, Math.pow(t, .8)); if (flare) rad *= 1 + flare * Math.pow(1 - t, 6);
    out.push({ p, r: rad });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Canopy field: a smooth union of spheres (polynomial smooth-min), its gradient, and the leaf-card normal.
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

// ---------------------------------------------------------------------------------------------------------------
// Leaf cards. Four vertices per card all sit at the card's centre; aCard = (corner x, corner y, size, angle) and the
// vertex shader spreads them toward the camera's right and up. normal = the canopy normal; color = the card's paint.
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

// The leaf atlas: one 512x512 canvas of four 256 cells. 0 broadleaf clump, 1 pine tuft, 2 a second broadleaf clump,
// 3 a clump of small round leaves (bushes). Drawn near-white so vertex colour paints the hue. Each clump is drawn twice
// over the same shapes: first all in the edge colour and a little fatter, then all filled, so a line rings only the
// clump's silhouette and the inside reads as one soft shape with a few veins.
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
  broad(128, 128, 8, 70, 30);   // cell 0
  broad(128, 384, 7, 62, 34);   // cell 2: rounder, stubbier leaves
  { const L = []; for (let i = 0; i < 18; i++) { const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 62; L.push({ a: r() * 6.28, len: 34 + r() * 10, wid: 17 + r() * 4, d: 0, shade: .88 + r() * .12, tip: .6, ox: Math.cos(a) * d, oy: Math.sin(a) * d }); }
    L.sort((p, q) => p.oy - q.oy);
    // small leaves scattered over a disc (cell 3): drawn as individual clumps of one so each keeps the shared outline pass
    g.fillStyle = edge; for (const l of L) { g.save(); g.translate(384 + l.ox, 384 + l.oy); oval(l, 9); g.fill(); g.restore(); }
    for (const l of L) { g.save(); g.translate(384 + l.ox, 384 + l.oy); oval(l, 0); const v = Math.round(255 * l.shade); g.fillStyle = `rgb(${v},${v},${Math.round(v * .97)})`; g.fill(); g.restore(); }
    function oval(l, grow) { const len = l.len + grow, wid = l.wid + grow * .6; g.rotate(l.a); g.beginPath(); g.moveTo(-len * .5, 0);
      g.bezierCurveTo(-len * .3, -wid, len * .3, -wid, len * .5, 0); g.bezierCurveTo(len * .3, wid, -len * .3, wid, -len * .5, 0); g.closePath(); } }
  // pine tuft (cell 1): needles fanning down and out from a top-centre twig, like a little umbrella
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
  // bleed: transparent texels take the leaf grey so mipmaps never darken the cut edge
  const im = g.getImageData(0, 0, W, H), d = im.data;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] < 8) { d[i] = d[i + 1] = 200; d[i + 2] = 194; d[i + 3] = 0; }
  g.putImageData(im, 0, 0);
  atlasTex = new THREE.CanvasTexture(cv); atlasTex.colorSpace = THREE.SRGBColorSpace; atlasTex.anisotropy = 4;
  atlasTex.minFilter = THREE.LinearMipmapLinearFilter; atlasTex.generateMipmaps = true;
  return atlasTex;
}

// ---------------------------------------------------------------------------------------------------------------
// Leaf materials. One vertex hook turns the four centre-points into a camera-facing card (in object space, so it works
// for meshes, instances and the shadow pass, where the "camera" is the sun and the cards face the light), with a little
// per-card flutter from the shared wind field. `position` is redefined only around three's begin_vertex chunk, so the
// shared wind bend (patchMaterial) still runs on the result.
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
{ // the ink card grows by a fixed share of the screen height (LB_INKPX px at 900 px tall), capped in metres, so the rim
  // stays a line near and far instead of turning into brown leaves up close
  float lbZ = max(-(viewMatrix * vec4(lbCW, 1.)).z, .1);
  float lbW = min(LB_INKPX / 900. * 2. * lbZ / projectionMatrix[1][1], LB_INKMAX);
  lbCo *= 1. + 2. * lbW / max(aCard.z, .01);
}
#endif
vec3 lbRay = normalize((viewMatrix * vec4(lbCW, 1.)).xyz);   // push along the view ray, so the rim stays centred
vec3 lbLeafP = position + lbBR * lbCo.x + lbBU * lbCo.y + (lbBR * lbRay.x + lbBU * lbRay.y + lbBF * lbRay.z) * LB_PUSH;
#define position lbLeafP
`;
function hookCards(mat, { grow = 1, push = 0, flutter = .14, rim = 0, inkPx = 0, inkMax = .06 } = {}) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    sh.vertexShader = (inkPx ? `#define LB_INKPX ${inkPx.toFixed(3)}\n#define LB_INKMAX ${inkMax.toFixed(3)}\n` : '') + `#define LB_GROW ${grow.toFixed(3)}\n#define LB_PUSH ${push.toFixed(3)}\n#define LB_FLUTTER ${flutter.toFixed(3)}\nattribute vec4 aCard;\n` +
      sh.vertexShader.replace('#include <begin_vertex>', BILLBOARD + '#include <begin_vertex>\n#undef position');
    if (rim > 0) sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', /* glsl */`
{ // a hand-cut warm rim on the sun side of the crown: the golden-hour edge light, banded like the toon ramp
  vec3 lbV = normalize(vViewPosition), lbL = normalize((viewMatrix * vec4(uSunDir, 0.)).xyz);
  float lbR = pow(1. - clamp(dot(normal, lbV), 0., 1.), 2.2) * smoothstep(.0, .55, dot(normal, lbL));
  outgoingLight += diffuseColor.rgb * uSunColor * smoothstep(.30, .42, lbR + lbRampJitter) * ${rim.toFixed(3)};
}
#include <opaque_fragment>`);
  };
  const key = `cards:${grow}:${push}:${flutter}:${rim}:${inkPx}:${inkMax}`, prevKey = mat.customProgramCacheKey;
  mat.customProgramCacheKey = () => key + (prevKey ? prevKey.call(mat) : '');
  return mat;
}
let leafRamp, coreRampTex;
// the hollow under the cards: a soft, narrow ramp, so it reads as shade and never shows a hard terminator through a gap
const coreRamp = () => coreRampTex ||= toonRamp({ levels: [.62, .76, .88], edges: [.4, .62], soft: .2 });
function leafMaterials(wind, { inkPush = .4, inkPx = 3.2, inkMax = .07 } = {}) {
  const map = leafAtlas();
  leafRamp ||= toonRamp({ levels: [.54, .8, 1], edges: [.42, .62], soft: .045 });
  const leaves = hookCards(new THREE.MeshToonMaterial({ color: 0xffffff, map, vertexColors: true, gradientMap: leafRamp, alphaTest: .5, alphaToCoverage: true }), { rim: .9 });
  patchMaterial(leaves, { grain: { amount: .05, scale: 2.4, ramp: .07 }, wind, fog: true });
  const ink = hookCards(new THREE.MeshBasicMaterial({ color: PAL.ink, map, alphaTest: .5, alphaToCoverage: true }), { push: inkPush, inkPx, inkMax });
  patchMaterial(ink, { wind, fog: true });
  const depth = hookCards(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: .5 }), { flutter: 0 });
  patchMaterial(depth, {});
  return { leaves, ink, depth };
}

// ---------------------------------------------------------------------------------------------------------------
// Card paint: hue by species and season, value by depth (contact darkening) and height (sunny tops a touch yellow).
// season 0 = high summer, 1 = full autumn. `turn` is the share of cards that have turned at that season.
function paintCard(r, { hue, sat, lit, season = 0 }, depth01, ny) {
  const turn = season <= 0 ? 0 : .02 + Math.pow(season, 1.4) * .9;
  let h = hue + (r() - .5) * 9 + ny * 6, s = sat + (r() - .5) * .06, l = lit + (r() - .5) * .04 + ny * .025;
  if (r() < turn) { const k = r() * (season > .5 ? 1 : .8); h = k < .5 ? lerp(48, 62, r()) : k < .8 ? lerp(30, 42, r()) : lerp(8, 18, r()); s = .62 + r() * .2; l = .46 + r() * .08; }
  l *= lerp(1, .74, depth01) * lerp(.8, 1, sstep(ny, -.6, .45));   // shade side lifted: cheerful, not near-black
  return hsl(h, s, l);
}

// Scatter cards over a field's surface: pick a blob by area, push the point onto the blended surface (a few Newton
// steps), sink it a random depth, and give it the canopy normal: field gradient bent toward the crown's radial.
function crownCards(r, blobs, { count, size, k = .55, thick = .5, bend = .7, paint, centre, cells = [0, 2] }) {
  const f = field(blobs, k), cards = [], g = V(), rad = V(), tot = blobs.reduce((s, b) => s + b.r * b.r, 0);
  const ctr = centre || blobs.reduce((s, b) => s.addScaledVector(b.c, b.r * b.r / tot), V());
  for (let i = 0; i < count; i++) {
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
// The dark solid under the cards: each blob as a low icosphere, shrunk a little, normals from the same canopy field.
function crownCore(blobs, { shrink = .74, k = .55, color, detail = 2 }) {
  const f = field(blobs, k), parts = blobs.map(b => new THREE.IcosahedronGeometry(b.r * shrink, detail).translate(b.c.x, b.c.y, b.c.z));
  const g = mergeGeometries(parts), p = g.attributes.position, n = g.attributes.normal, v = V(), gr = V(), cols = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); f.grad(v, gr); n.setXYZ(i, gr.x, gr.y, gr.z); cols.set([color.r, color.g, color.b], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return g;
}

// Fruit and blossom: small inked balls sitting just proud of the crown, where a child looks first (the sides and the
// underside, where apples hang). keep(p, n) filters by spot and canopy normal. One merged geometry, vertex-coloured.
function crownPoints(r, blobs, n, { k = .55, out = .08, gap = .4, keep = () => true } = {}) {
  const f = field(blobs, k), g = V(), pts = [], tot = blobs.reduce((s, b) => s + b.r * b.r, 0);
  for (let tries = 0; pts.length < n && tries < n * 80; tries++) {
    let pick = r() * tot, b = blobs[0]; for (const bb of blobs) { pick -= bb.r * bb.r; if (pick <= 0) { b = bb; break; } }
    const p = b.c.clone().addScaledVector(randUnit(r), b.r);
    for (let it = 0; it < 4; it++) { const d = f(p); f.grad(p, g); p.addScaledVector(g, -d); }
    if (Math.abs(f(p)) > .12) continue;
    f.grad(p, g); if (!keep(p, g)) continue;
    if (pts.some(q => q.p.distanceToSquared(p) < gap * gap)) continue;   // no two touching: each one reads alone
    pts.push({ p: p.addScaledVector(g, out), n: g.clone() });
  }
  return pts;
}
function decoPart(r, pts, { radius, colors, wind, ink = { px: 1.6, maxWorld: .03 }, squash = 1 }) {
  const parts = pts.map(({ p }) => {
    const g = new THREE.IcosahedronGeometry(radius * (.85 + r() * .3), 2).scale(1, squash, 1).translate(p.x, p.y, p.z);
    const c = new THREE.Color(colors[Math.floor(r() * colors.length)]), n = g.attributes.position.count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3); g.setAttribute('color', new THREE.BufferAttribute(a, 3)); g.deleteAttribute('uv');
    return g;
  });
  return { kind: 'deco', geo: mergeGeometries(parts), mat: toonMat(0xffffff, { vertexColors: true, wind, grain: false, ramp: decoRamp() }), ink: { ...ink, wind } };
}
let decoRampTex; const decoRamp = () => decoRampTex ||= toonRamp({ levels: [.62, .86, 1.08], edges: [.38, .7], soft: .03 });

// ---------------------------------------------------------------------------------------------------------------
// Species. Each returns { parts: [{ geo, mat, kind, depth? }], height, shadowR }.
const barkColor = (base, footDark = .58) => (p, c) => c.set(base).multiplyScalar(lerp(footDark, 1, sstep(p.y, -.05, 1.3)) * lerp(1, 1.12, sstep(p.y, 2, 5)));

// Broadleaf (oak-ish lollipop): trunk to ~2.3 m, limbs aimed into each blob, twigs, root flare.
export function broadleaf({ seed = 1, scale = 1, season = .12, cards = CHEAP ? 420 : 1400, cardSize = CHEAP ? .98 : .7, wind, fruit, hue = 98 } = {}) {
  const r = rng(seed), s = scale;
  wind ||= { amount: .006 / s, from: 1.2 * s, stiffness: 2 };
  const blobs = [[0, 4.7, 0, 2.0], [1.55, 4.0, .45, 1.45], [-1.45, 4.25, -.3, 1.5], [.15, 5.75, -.45, 1.35], [-.45, 3.75, 1.25, 1.25], [.65, 4.1, -1.35, 1.3]]
    .map(([x, y, z, rr]) => ({ c: V(x + (r() - .5) * .3, y + (r() - .5) * .2, z + (r() - .5) * .3).multiplyScalar(s), r: rr * s * (.92 + r() * .16) }));
  const sides = CHEAP ? 6 : 9, bark = [], col = barkColor(new THREE.Color(0x7d5633));
  const top = V((r() - .5) * .25, 2.35, (r() - .5) * .25).multiplyScalar(s);
  bark.push(tube(limbPath(r, V(0, -.1, 0), top, .3 * s, .2 * s, { bow: .02, wander: .05, flare: .55 }), sides + 2, col));
  for (let i = 0; i < 4; i++) { const a = i / 4 * Math.PI * 2 + r() * .8; bark.push(tube(limbPath(r, V(0, .5 * s, 0), V(Math.cos(a) * .55 * s, -.22, Math.sin(a) * .55 * s), .16 * s, .07 * s, { bow: .12, wander: .05 }), sides, col)); }
  blobs.forEach((b, i) => {
    const from = top.clone().add(V(0, -r() * .5 * s, 0)), to = b.c.clone().lerp(top, .25);
    const path = limbPath(r, from, to, .15 * s, .05 * s, { bow: .18, wander: .1 }); bark.push(tube(path, Math.max(5, sides - 2), col));
    if (!CHEAP) for (let j = 0; j < 2; j++) {
      const at = path[Math.floor(path.length * (.45 + r() * .3))], tip = b.c.clone().addScaledVector(randUnit(r), b.r * .7);
      bark.push(tube(limbPath(r, at.p, tip, at.r * .6, .015 * s, { bow: .1, wander: .15 }), 4, col));
    }
  });
  const pal = { hue, sat: .52, lit: .47, season };
  const cardList = crownCards(r, blobs, { count: cards, size: cardSize * s, paint: (rr, d, ny) => paintCard(rr, pal, d, ny) });
  const coreCol = paintCard(rng(seed + 9), { ...pal, season: 0 }, .5, 0);
  return { parts: [
    { kind: 'bark', geo: mergeGeometries(bark), mat: toonMat(0xffffff, { vertexColors: true, wind, grain: { amount: .12, scale: 3.2, ramp: .08 } }), ink: { px: 2, maxWorld: .04, wind } },
    { kind: 'core', geo: crownCore(blobs, { color: coreCol }), mat: toonMat(0xffffff, { vertexColors: true, wind, ramp: coreRamp(), grain: { amount: .14, scale: 2.6 } }) },
    { kind: 'leaves', geo: cardGeometry(cardList), mats: leafMaterials(wind) },
    ...(fruit ? [decoPart(r, crownPoints(r, blobs, fruit.n, { out: fruit.out ?? .1, keep: fruit.keep || ((p, n) => n.y < .5 && n.y > -.75) }), { ...fruit, wind })] : []),
  ], height: 7 * s, shadowR: 2.6 * s };
}

// Pine: a straight trunk, whorls of drooping branches, five skirt tiers of needle tufts that hang (cards barely rotate).
export function pine({ seed = 3, scale = 1, cards = CHEAP ? 420 : 900, cardSize = CHEAP ? .92 : .7, wind, lift: LIFT = 0, cones = 0 } = {}) {
  const r = rng(seed), s = scale;
  wind ||= { amount: .0035 / s, from: 1 * s, stiffness: 2 };
  const tiers = [[1.35, 2.1, 2.0], [2.45, 2.0, 1.65], [3.45, 1.9, 1.32], [4.4, 1.8, 1.0], [5.3, 1.7, .68], [6.1, 1.4, .4]].map(([y, h, R]) => ({ y: (y + LIFT) * s, h: h * s, R: R * s }));
  const sides = CHEAP ? 6 : 8, col = barkColor(new THREE.Color(0x6e4528)), bark = [];
  bark.push(tube(limbPath(r, V(0, -.1, 0), V(0, (7.4 + LIFT) * s, 0), .24 * s, .02 * s, { bow: 0, wander: .01, flare: .5 }), sides + 1, col));
  tiers.forEach(t => { if (CHEAP) return; for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2 + r(); bark.push(tube(limbPath(r, V(0, t.y + t.h * .25, 0), V(Math.cos(a) * t.R * .85, t.y + .05 * s, Math.sin(a) * t.R * .85), .06 * s, .015 * s, { bow: -.05, wander: .05 }), 4, col)); } });
  const area = tiers.reduce((a, t) => a + t.R * Math.hypot(t.R, t.h), 0), list = [], pal = { hue: 134, sat: .42, lit: .43, season: 0 };
  const cores = [];
  tiers.forEach(t => {
    const n = Math.round(cards * t.R * Math.hypot(t.R, t.h) / area);
    for (let i = 0; i < n; i++) {
      const h01 = Math.pow(r(), 1.25), y = t.y + h01 * t.h, maxR = t.R * (1 - h01), ring = .55 + .45 * Math.sqrt(r()), a = r() * Math.PI * 2;
      const p = V(Math.cos(a) * maxR * ring, y - (1 - ring) * .25 * s, Math.sin(a) * maxR * ring);
      const nrm = V(Math.cos(a) * t.h, t.R * 1.1, Math.sin(a) * t.h).normalize().add(randUnit(r).multiplyScalar(.12)).normalize();
      const depth = clamp((1 - ring) * 1.6 + (1 - h01) * .25 * (1 - ring), 0, 1);
      list.push({ p, n: nrm, size: cardSize * s * (.75 + r() * .45) * lerp(.8, 1.1, maxR / (2 * s)), ang: (r() - .5) * .5, c: paintCard(r, pal, depth, nrm.y - .5), atlas: 1 });
    }
    const cone = new THREE.ConeGeometry(t.R * .82, t.h * .95, CHEAP ? 8 : 12, 1, true).translate(0, t.y + t.h * .5 - .1 * s, 0);
    cores.push(cone);
  });
  const coreGeo = mergeGeometries(cores), cc = paintCard(rng(seed + 9), pal, .75, 0), cols = new Float32Array(coreGeo.attributes.position.count * 3);
  for (let i = 0; i < cols.length; i += 3) cols.set([cc.r, cc.g, cc.b], i);
  coreGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return { parts: [
    { kind: 'bark', geo: mergeGeometries(bark), mat: toonMat(0xffffff, { vertexColors: true, wind, grain: { amount: .12, scale: 3.2, ramp: .08 } }), ink: { px: 2, maxWorld: .04, wind } },
    { kind: 'core', geo: coreGeo, mat: toonMat(0xffffff, { vertexColors: true, wind, side: THREE.DoubleSide, ramp: coreRamp() }) },
    { kind: 'leaves', geo: cardGeometry(list), mats: leafMaterials(wind, { inkPush: .25, inkPx: 2.8 }) },
    ...(cones ? [decoPart(r, tiers.flatMap(t => Array.from({ length: Math.ceil(cones / tiers.length) }, () => {   // cones hang at the skirt tips
      const a = r() * Math.PI * 2, R = t.R * (.78 + r() * .12); return { p: V(Math.cos(a) * R, t.y - .12 * s, Math.sin(a) * R) }; })).slice(0, cones),
      { radius: .1 * s, squash: 1.5, colors: [0x8a5028, 0x9a5a2c, 0x7a4624], wind })] : []),
  ], height: (7.5 + LIFT) * s, shadowR: 2.2 * s };
}

// Bush: three blended blobs, no trunk, small cards. Variants differ by seed and season.
export function bush({ seed = 5, scale = 1, season = 0, hue = 100, cards = CHEAP ? 110 : 230, cardSize = CHEAP ? .44 : .33, wind, flowers } = {}) {
  const r = rng(seed), s = scale;
  wind ||= { amount: .05 / s, from: .1 * s, stiffness: 2 };
  const blobs = [[0, .52, 0, .62], [.48, .36, .18, .44], [-.46, .38, -.15, .46], [.05, .4, .45, .4]].map(([x, y, z, rr]) => ({ c: V(x, y, z).multiplyScalar(s), r: rr * s * (.9 + r() * .2) }));
  const pal = { hue, sat: .52, lit: .52, season };
  const list = crownCards(r, blobs, { count: cards, size: cardSize * s, k: .3, thick: .25 * s, bend: .55, paint: (rr, d, ny) => paintCard(rr, pal, d, ny), centre: V(0, .25 * s, 0), cells: [3, 2] });
  return { parts: [
    { kind: 'core', geo: crownCore(blobs, { color: paintCard(rng(seed + 9), { ...pal, season: 0 }, .9, -.4), k: .3, shrink: .78, detail: 1 }), mat: toonMat(0xffffff, { vertexColors: true, wind, ramp: coreRamp() }) },
    { kind: 'leaves', geo: cardGeometry(list), mats: leafMaterials(wind, { inkPush: .12, inkPx: 2.4, inkMax: .03 }) },
    ...(flowers ? [decoPart(r, crownPoints(r, blobs, flowers.n, { k: .3, out: .05 * s, gap: .17 * s, keep: (p, n) => n.y > -.25 }), { radius: .075 * s, ...flowers, wind, ink: { px: 1.3, maxWorld: .018 } })] : []),
  ], height: 1.1 * s, shadowR: .8 * s };
}

// ---------------------------------------------------------------------------------------------------------------
// plant(species, transforms, { ink, shadows, tint }) -> Group. One transform: plain meshes. More: InstancedMeshes.
// transforms: [{ x, y, z, ry, s }]. tint(i, color) optionally sets an instance colour (multiplies the paint).
export function plant(sp, transforms, { ink = !CHEAP, cast = true, tint = null } = {}) {
  const group = new THREE.Group(), many = transforms.length > 1, m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = V(0, 1, 0);
  const mk = (geo, mat) => {
    let m;
    if (many) {
      m = new THREE.InstancedMesh(geo, mat, transforms.length);
      transforms.forEach((t, i) => { m.setMatrixAt(i, m4.compose(V(t.x, t.y || 0, t.z), q.setFromAxisAngle(up, t.ry || 0), V(t.s || 1, t.s || 1, t.s || 1))); });
      m.computeBoundingSphere(); m.computeBoundingBox?.();
    } else {
      m = new THREE.Mesh(geo, mat); const t = transforms[0];
      m.position.set(t.x, t.y || 0, t.z); m.rotation.y = t.ry || 0; m.scale.setScalar(t.s || 1);
    }
    return m;
  };
  for (const p of sp.parts) {
    if (p.kind === 'leaves') {
      const leaves = mk(p.geo, p.mats.leaves); leaves.castShadow = cast; leaves.receiveShadow = false; leaves.customDepthMaterial = p.mats.depth;
      if (many && tint) { const c = new THREE.Color(); transforms.forEach((t, i) => leaves.setColorAt(i, tint(i, c.set(1, 1, 1)))); }
      group.add(leaves);
      if (ink) { const inkM = mk(p.geo, p.mats.ink); if (many) inkM.instanceMatrix = leaves.instanceMatrix; inkM.castShadow = false; inkM.userData.ink = true; inkM.renderOrder = -1; group.add(inkM); }
    } else {
      const m = mk(p.geo, p.mat); m.castShadow = cast; m.receiveShadow = true; group.add(m);
      if (p.ink && ink !== 'leaves-only') inkOutline(m, p.ink);
    }
  }
  return group;
}

// ---------------------------------------------------------------------------------------------------------------
// The scene: a storybook clearing. An apple tree with a swing, a lifted-skirt pine with a birdhouse and cones, an autumn
// tree standing clear on the right with its leaves on the grass, a small blossom tree in a shrub cluster on the left, a
// winding dirt path from under the camera back into the trees, staggered shrubs (some in bloom, some in berry), tufts,
// flowers and stones, a far grove in a light warm haze, a few paper clouds. Laid out in the default camera's frame
// (yaw 28 deg): u runs across the screen, v toward the camera. Shared with the left half.
const YAW = 28 * Math.PI / 180, RIGHT = V(Math.cos(YAW), 0, -Math.sin(YAW)), TOCAM = V(Math.sin(YAW), 0, Math.cos(YAW));
const at = (u, v) => V().addScaledVector(RIGHT, u).addScaledVector(TOCAM, v);
export const LAYOUT = (() => {
  const L = [];
  const put = (kind, u, v, s = 1, extra = {}) => { const p = at(u, v); L.push({ kind, u, v, x: p.x, z: p.z, s, ry: extra.ry ?? (u * 1.7 + v), ...extra }); };
  put('broadleaf', -3.4, 0, 1, { ry: 2.2 });
  put('pine', 2.9, -3.8, 1);
  put('autumn', 7.9, -.6, .8, { ry: 1.1 });
  put('young', -9.0, -1.8, .6, { ry: .4 });
  // shrubs: staggered in depth, mixed sizes, two leaning onto the path's edges, clusters at the trunks
  [[-7.7, 1.7, .95, 0], [-10.3, 2.6, .7, 2], [-6.0, 3.4, .7, 1], [-5.7, 1.2, 1.1, 2], [-1.9, 4.5, .85, 0], [2.0, 5.5, 1.0, 1],
   [3.5, 2.2, .7, 0], [5.3, 1.4, 1.15, 2], [9.9, 2.4, .9, 1], [6.9, 4.3, .6, 0], [-12.6, .6, 1.0, 1]]
    .forEach(([u, v, s, k]) => put('bush', u, v, s, { variant: k }));
  const r = rng(11);
  for (let i = 0; i < (CHEAP ? 7 : 16); i++) { const u = -34 + i * (68 / (CHEAP ? 6 : 15)) + (r() - .5) * 3, v = -26 - r() * 12; put(r() < .35 ? 'farpine' : 'far', u, v, .8 + r() * .5); }
  return L;
})();

// The path's centre line, in (u, v): from under the camera, between the apple tree and the pine, back into the haze.
const PATH_UV = [[3.4, 20], [1.6, 11], [-.4, 6], [-.1, 2.4], [1.4, -1.6], [.6, -6.5], [-2.6, -12], [-7, -19], [-12, -27]];
const pathCurve = new THREE.CatmullRomCurve3(PATH_UV.map(([u, v]) => at(u, v)), false, 'centripetal');
const PATH_N = 160, pathPts = pathCurve.getSpacedPoints(PATH_N);
// half-width at sample i on side sgn: wider near the camera, wobbling on each side separately so no edge is a ruler line
const pathHalf = (i, sgn) => { const t = i / PATH_N, a = i * .21 + (sgn > 0 ? 0 : 2.3);
  return lerp(1.75, 1.05, sstep(t, 0, .7)) * (1 + .1 * Math.sin(a) + .06 * Math.sin(a * 2.7 + 1.3) + .035 * Math.sin(a * 6.1)); };
function pathDist(x, z) { let d = 1e9, w = 1; for (let i = 0; i <= PATH_N; i += 2) { const p = pathPts[i], q = (p.x - x) ** 2 + (p.z - z) ** 2; if (q < d) { d = q; w = pathHalf(i, 1); } } return Math.sqrt(d) - w; }

// Painted paper grass: a tiling canvas of flat patches, clover and specks. Tiles every TILE metres; a big slow colour
// field on the vertices keeps the tile from showing.
const TILE = 5.5;
function grassTexture() {
  const W = 512, cv = document.createElement('canvas'); cv.width = cv.height = W; const g = cv.getContext('2d'), r = rng(41);
  g.fillStyle = '#9fcd5e'; g.fillRect(0, 0, W, W);
  const wrap = (fn) => { for (const ox of [-W, 0, W]) for (const oy of [-W, 0, W]) { g.save(); g.translate(ox, oy); fn(); g.restore(); } };
  const blob = (x, y, rx, ry, a, col) => wrap(() => { g.fillStyle = col; g.beginPath();
    for (let k = 0; k <= 18; k++) { const t = k / 18 * Math.PI * 2, w = 1 + .16 * Math.sin(t * 3 + a * 5) + .08 * Math.sin(t * 5 + a); const px = x + Math.cos(t) * rx * w, py = y + Math.sin(t) * ry * w;
      const c = Math.cos(a), s = Math.sin(a); k ? g.lineTo(x + (px - x) * c - (py - y) * s, y + (px - x) * s + (py - y) * c) : g.moveTo(x + (px - x) * c - (py - y) * s, y + (px - x) * s + (py - y) * c); }
    g.fill(); });
  for (let i = 0; i < 26; i++) blob(r() * W, r() * W, 40 + r() * 70, 22 + r() * 40, r() * 6, ['#b0d76c', '#93c458', '#a9d263', '#c0d873'][i % 4] + '99');
  for (let i = 0; i < 40; i++) blob(r() * W, r() * W, 10 + r() * 18, 6 + r() * 10, r() * 6, ['#87ba52', '#b9dd74'][i % 2] + 'aa');
  for (let i = 0; i < 70; i++) { const x = r() * W, y = r() * W; for (let k = 0; k < 3; k++) { const a = k * 2.1 + r(); blob(x + Math.cos(a) * 4, y + Math.sin(a) * 4, 4.5, 4.5, 0, '#7fb24e'); } }
  for (let i = 0; i < 26; i++) { const x = r() * W, y = r() * W; blob(x, y, 3.2, 3.2, 0, ['#fff4d8', '#ffe27a', '#ffd2dc'][i % 3]); }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  return t;
}
let groundRampTex; const groundRamp = () => groundRampTex ||= toonRamp({ levels: [.6, .82, 1], edges: [.4, .62], soft: .05 });

// A grass tuft: a fan of tapered blades, dark at the root, normals up so it shades like the lawn it stands in.
function tuftGeometry(r, blades) {
  const pos = [], col = [], nor = [];
  for (let i = 0; i < blades; i++) {
    const a = i / blades * Math.PI * 2 + r() * .8, lean = .25 + r() * .35, h = .65 + r() * .45, w = .07 + r() * .03;
    const bx = Math.cos(a) * .05, bz = Math.sin(a) * .05, px = -Math.sin(a) * w, pz = Math.cos(a) * w, tx = bx + Math.cos(a) * lean, tz = bz + Math.sin(a) * lean;
    pos.push(bx - px, 0, bz - pz, bx + px, 0, bz + pz, tx, h, tz); col.push(.62, .62, .62, .62, .62, .62, 1.08, 1.08, 1.08);
    for (let k = 0; k < 3; k++) nor.push(0, 1, 0);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); return g;
}
function scatter(root, geo, mat, list, colors, r, { cast = false } = {}) {
  if (!list.length) return null;
  const im = new THREE.InstancedMesh(geo, mat, list.length), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color(), up = V(0, 1, 0);
  list.forEach(([x, z, s, y = 0, sy = s, ry = r() * 6.28], i) => { im.setMatrixAt(i, m4.compose(V(x, y, z), q.setFromAxisAngle(up, ry), V(s, sy, s)));
    im.setColorAt(i, c.set(colors[Math.floor(r() * colors.length)]).multiplyScalar(.93 + r() * .14)); });
  im.castShadow = cast; im.receiveShadow = true; im.computeBoundingSphere(); root.add(im); return im;
}

// A flower head: five round petals round a darker eye, in the xy plane (faces +z), tipped back a little toward the sky.
function flowerGeometry() {
  const parts = [];
  for (let k = 0; k < 5; k++) { const a = k / 5 * Math.PI * 2; parts.push(new THREE.CircleGeometry(.5, 8).translate(Math.cos(a) * .55, Math.sin(a) * .55, 0)); }
  parts.push(new THREE.CircleGeometry(.36, 10).translate(0, 0, .02));
  const g = mergeGeometries(parts.map(p => { p.deleteAttribute('uv'); return p; })), n = g.attributes.position.count, c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const eye = i >= n - parts[5].attributes.position.count; c.set(eye ? [.95, .62, .2] : [1, 1, 1], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g.rotateX(-.55);
}

function ground(root) {
  // the lawn
  const geo = new THREE.PlaneGeometry(360, 360, 90, 90).rotateX(-Math.PI / 2), p = geo.attributes.position, uv = geo.attributes.uv, cols = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), n = .5 + .25 * Math.sin(x * .13 + z * .07) + .25 * Math.sin(z * .19 - x * .05 + 1.7);
    const c = new THREE.Color().setRGB(lerp(.94, 1.06, n), lerp(.97, 1.04, n), lerp(1.02, .92, n)); cols.set([c.r, c.g, c.b], i * 3);
    uv.setXY(i, x / TILE, z / TILE);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  const grass = new THREE.Mesh(geo, toonMat(0xffffff, { map: grassTexture(), vertexColors: true, ramp: groundRamp(), grain: { amount: .07, scale: .7 } }));
  grass.receiveShadow = true; grass.userData.noFit = true; root.add(grass);

  // the path: a ribbon along the curve, worn pale down the middle, damp toward the edges, feathered into the grass
  const across = [-1.3, -1, -.82, -.45, 0, .45, .82, 1, 1.3], P = [], C = [], I = [], tmp = V(), side = V();
  const mid = new THREE.Color(0xe8cf9e), edge = new THREE.Color(0xc9a173), lawn = new THREE.Color(0x9fcd5e), c = new THREE.Color();
  for (let i = 0; i <= PATH_N; i++) {
    const p0 = pathPts[i]; pathCurve.getTangentAt(i / PATH_N, tmp); side.set(-tmp.z, 0, tmp.x).normalize();
    across.forEach((a, k) => {
      const w = pathHalf(i, Math.sign(a) || 1) * Math.abs(a) * (Math.abs(a) > 1 ? 1 : 1) + (Math.abs(a) > 1 ? .12 * Math.sin(i * .9 + k) : 0);
      const q = p0.clone().addScaledVector(side, Math.sign(a) * w); P.push(q.x, .018, q.z);
      const e = Math.min(Math.abs(a), 1), speck = .96 + .08 * Math.sin(i * 1.7 + k * 2.3) * Math.sin(i * .37 + k);
      c.copy(mid).lerp(edge, sstep(e, .25, 1)).multiplyScalar(speck); if (Math.abs(a) > 1) c.copy(edge).lerp(lawn, .5);
      C.push(c.r, c.g, c.b, Math.abs(a) > 1 ? 0 : Math.abs(a) > .9 ? .85 : 1);
    });
  }
  const M = across.length;
  for (let i = 0; i < PATH_N; i++) for (let k = 0; k < M - 1; k++) { const a = i * M + k, b = a + M; I.push(a, a + 1, b, a + 1, b + 1, b); }
  const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  pg.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(P.length).map((_, j) => j % 3 === 1 ? 1 : 0), 3));
  pg.setAttribute('color', new THREE.Float32BufferAttribute(C, 4)); pg.setIndex(I);
  const path = new THREE.Mesh(pg, toonMat(0xffffff, { vertexColors: true, transparent: true, depthWrite: false, ramp: groundRamp(), grain: { amount: .16, scale: 1.8 } }));
  path.receiveShadow = true; path.userData.noFit = true; root.add(path);

  // tufts along both path edges, round the trunks and over the near lawn; flowers in the lawn; stones by the path
  const r = rng(73), tufts = [], flowers = [], stones = [], K = CHEAP ? .5 : 1;
  for (let i = 0; i <= PATH_N * .8; i++) for (const sgn of [-1, 1]) {
    if (r() > .75 * K + .1) continue;
    const p0 = pathPts[i]; pathCurve.getTangentAt(i / PATH_N, tmp); side.set(-tmp.z, 0, tmp.x).normalize();
    const q = p0.clone().addScaledVector(side, sgn * (pathHalf(i, sgn) + (r() - .35) * .35)); tufts.push([q.x, q.z, .2 + r() * .2]);
  }
  for (const l of LAYOUT) if (!l.kind.startsWith('far')) {
    const n = (l.kind === 'bush' ? 3 : 9) * K; for (let i = 0; i < n; i++) { const a = r() * 6.28, d = (l.kind === 'bush' ? .7 : .45) * l.s + r() * .6; tufts.push([l.x + Math.cos(a) * d, l.z + Math.sin(a) * d, .22 + r() * .2]); }
  }
  for (let i = 0; i < 520 * K; i++) {
    const u = (r() - .5) * 34, v = -8 + r() * 21, p0 = at(u, v), pd = pathDist(p0.x, p0.z);
    if (pd < .1) continue;
    if (r() < .62) tufts.push([p0.x, p0.z, .16 + r() * .18]);
    else if (pd > .4 && flowers.length < 110 * K) flowers.push([p0.x, p0.z, .11 + r() * .04, .2 + r() * .1]);
  }
  for (const f of flowers) tufts.push([f[0], f[1], .17]);   // each flower on its own tuft
  for (let i = 0; i < 8; i++) { const k = Math.floor(8 + r() * 80), sgn = r() < .5 ? -1 : 1, p0 = pathPts[k]; pathCurve.getTangentAt(k / PATH_N, tmp); side.set(-tmp.z, 0, tmp.x).normalize();
    const q = p0.clone().addScaledVector(side, sgn * (pathHalf(k, sgn) + .1 + r() * .5)); stones.push([q.x, q.z, .2 + r() * .16]); }
  for (let i = 0; i < 6; i++) { const k = Math.floor(4 + r() * 90), p0 = pathPts[k]; pathCurve.getTangentAt(k / PATH_N, tmp); side.set(-tmp.z, 0, tmp.x).normalize();
    const q = p0.clone().addScaledVector(side, (r() - .5) * 1.6); stones.push([q.x, q.z, .07 + r() * .05]); }   // pebbles on the path

  const tuftMat = toonMat(0xffffff, { vertexColors: true, grain: false, ramp: groundRamp(), wind: { amount: .1, from: 0, stiffness: 1.5 } });
  const tuftCols = [0x8fc865, 0xa3d16e, 0x7cb558, 0xb5d47a, 0x98c866];
  [0, 1, 2].forEach(gi => scatter(root, tuftGeometry(rng(77 + gi), 5 + gi * 2), tuftMat, tufts.filter((_, i) => i % 3 === gi), tuftCols, r));
  // flower heads: a five-petal paper star on a short stem height, white, butter, pink, sky blue; inked
  const petal = flowerGeometry();
  const fl = scatter(root, petal, toonMat(0xffffff, { vertexColors: true, grain: false, ramp: decoRamp(), side: THREE.DoubleSide }),
    flowers.map(([x, z, s, y]) => [x, z, s * .75, y, s * .75, YAW + (r() - .5) * .9]), [0xfff6e2, 0xffe066, 0xff9fb8, 0xfff6e2, 0xffc94a], r);
  if (fl && !CHEAP) inkOutline(fl, { px: 1.2, maxWorld: .015 });
  const stoneGeo = new THREE.IcosahedronGeometry(1, 1); { const sp = stoneGeo.attributes.position, sr = rng(5); for (let i = 0; i < sp.count; i++) { const k = .85 + sr() * .25; sp.setXYZ(i, sp.getX(i) * k, Math.max(sp.getY(i) * k * .7, -.15), sp.getZ(i) * k); } stoneGeo.computeVertexNormals(); }
  const st = scatter(root, stoneGeo, toonMat(0xffffff, { ramp: decoRamp(), grain: { amount: .12, scale: 6 } }), stones.map(([x, z, s]) => [x, z, s, 0, s]), [0xc9bca6, 0xb8ac98, 0xd8c8ae], r);
  if (st && !CHEAP) inkOutline(st, { px: 1.6, maxWorld: .03 });
}

// The props that give each tree a story: a swing on the apple tree, a birdhouse on the pine, leaves under the maple.
function props(root) {
  const by = k => LAYOUT.find(l => l.kind === k), ink = m => { if (!CHEAP) inkOutline(m, { px: 1.8, maxWorld: .035 }); return m; };
  const wood = toonMat(0xb98048, { grain: { amount: .12, scale: 5 } }), rope = toonMat(0xe2c99a, { grain: false });
  // swing: a low limb out of the apple tree's trunk toward the path, two ropes, a plank
  const h = by('broadleaf'), base = at(h.u, h.v), hang = at(h.u + 1.55, h.v + .5).setY(2.55);
  const limb = new THREE.Mesh(tube(limbPath(rng(3), base.clone().setY(1.75), hang.clone().addScaledVector(RIGHT, .55).setY(2.75), .13, .06, { bow: .12, wander: .02 }), 8, barkColor(new THREE.Color(0x7d5633))),
    toonMat(0xffffff, { vertexColors: true, grain: { amount: .12, scale: 3.2 } }));
  limb.castShadow = true; root.add(ink(limb));
  const swing = new THREE.Group(); swing.position.copy(hang); swing.rotation.order = 'YXZ'; swing.rotation.y = YAW; root.add(swing);
  const L = 2.05;
  for (const sx of [-.34, .34]) { const m = new THREE.Mesh(new THREE.CylinderGeometry(.022, .022, L, 5).translate(sx, -L / 2, 0), rope); m.castShadow = false; swing.add(ink(m)); }
  const seat = new THREE.Mesh(new THREE.BoxGeometry(.9, .12, .38).translate(0, -L, 0), toonMat(PAL.red, { grain: { amount: .08, scale: 5 } })); seat.castShadow = true; swing.add(ink(seat));
  root.userData.swing = swing;
  // birdhouse on the pine's trunk, facing the camera: butter-yellow box, red gable roof, a dark round door, a perch
  const pn = by('pine'), bh = new THREE.Group(); bh.position.copy(at(pn.u, pn.v).addScaledVector(TOCAM, .3)).setY(1.35); bh.rotation.y = YAW; bh.scale.setScalar(1.45); root.add(bh);
  const box = new THREE.Mesh(new THREE.BoxGeometry(.36, .42, .3), toonMat(PAL.yellow, { grain: { amount: .08, scale: 6 } })); box.castShadow = true; bh.add(ink(box));
  for (const sgn of [-1, 1]) { const rf = new THREE.Mesh(new THREE.BoxGeometry(.3, .045, .38), toonMat(PAL.red, { grain: false })); rf.position.set(sgn * .12, .29, 0); rf.rotation.z = -sgn * .72; rf.castShadow = true; bh.add(ink(rf)); }
  const door = new THREE.Mesh(new THREE.CircleGeometry(.075, 16), new THREE.MeshBasicMaterial({ color: PAL.ink })); door.position.set(0, .05, .152); bh.add(door);
  const perch = new THREE.Mesh(new THREE.CylinderGeometry(.015, .015, .12, 5).rotateX(Math.PI / 2), wood); perch.position.set(0, -.07, .2); bh.add(perch);
  // fallen leaves under the autumn tree: flat paper flecks, thinning outward
  const au = by('autumn'), r = rng(19), fallen = [];
  for (let i = 0; i < (CHEAP ? 40 : 90); i++) { const a = r() * 6.28, d = Math.sqrt(r()) * 3.1 * au.s + .3, p = at(au.u, au.v); fallen.push([p.x + Math.cos(a) * d, p.z + Math.sin(a) * d, .1 + r() * .06, .02, .2]); }
  scatter(root, new THREE.CircleGeometry(1, 5).rotateX(-Math.PI / 2).scale(1, 1, .6), toonMat(0xffffff, { grain: false, ramp: decoRamp(), side: THREE.DoubleSide }), fallen,
    [0xe8742c, 0xd8452a, 0xf2a93a, 0xf2c230], r);
}

// Paper clouds: cut-out cumulus cards with a soft brown edge and a peach underside, low in the sky, facing the camera.
function cloudTexture(seed) {
  const W = 512, H = 256, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d'), r = rng(seed);
  const n = 4 + Math.floor(r() * 3), peak = .3 + r() * .4, puffs = [];
  for (let i = 0; i < n; i++) { const t = i / (n - 1), x = 90 + t * 330 + (r() - .5) * 30, rad = 30 + Math.max(0, 1 - Math.abs(t - peak) * 1.8) * 62 + r() * 18; puffs.push([x, 200 - rad * .8, rad]); }
  const shape = grow => { g.beginPath(); for (const [x, y, rad] of puffs) { g.moveTo(x + rad + grow, y); g.arc(x, y, rad + grow, 0, Math.PI * 2); } g.rect(70 - grow, 170 - grow, 370 + grow * 2, 30 + grow * 2); };
  g.fillStyle = 'rgba(160,112,92,.6)'; shape(4); g.fill();
  g.fillStyle = '#fff7ea'; shape(0); g.fill();
  g.globalCompositeOperation = 'source-atop';
  const gr = g.createLinearGradient(0, 120, 0, 205); gr.addColorStop(0, 'rgba(255,214,186,0)'); gr.addColorStop(1, 'rgba(250,196,168,.95)'); g.fillStyle = gr; g.fillRect(0, 0, W, H);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function clouds(root) {
  // the painted backdrop: a sky cloth hung round the stage, clear at the horizon (the shared sky and haze show there) and
  // a saturated storybook blue a few degrees up, where the shared sky, seen this low, mixes its warm horizon with its
  // zenith into grey
  { const cv = document.createElement('canvas'); cv.width = 4; cv.height = 256; const g = cv.getContext('2d'), gr = g.createLinearGradient(0, 256, 0, 0);
    [[0, 'rgba(251,230,184,0)'], [.06, 'rgba(251,230,184,0)'], [.12, 'rgba(236,226,200,.35)'], [.2, 'rgba(160,194,234,.72)'], [.34, 'rgba(104,152,224,.9)'], [1, 'rgba(72,122,214,.95)']]
      .forEach(([k, c]) => gr.addColorStop(k, c));
    g.fillStyle = gr; g.fillRect(0, 0, 4, 256); const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.Mesh(new THREE.CylinderGeometry(190, 190, 120, 64, 1, true).translate(0, 60, 0),
      new THREE.MeshBasicMaterial({ map: t, transparent: true, side: THREE.BackSide, depthWrite: false, fog: false }));
    m.renderOrder = -950; m.userData.noFit = true; root.add(m); skyCloth.push(m); }
  [[-78, 25, 34, 1], [-6, 29, 26, 2], [62, 22, 38, 3]].forEach(([u, y, w, seed]) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, w / 2), new THREE.MeshBasicMaterial({ map: cloudTexture(seed + 50), transparent: true, opacity: .93, depthWrite: false, fog: false, color: 0xfff4ea }));
    m.position.copy(at(u, -175)).setY(y); m.userData.noFit = true; m.renderOrder = -900;
    m.onBeforeRender = (rr, sc, cam) => { m.quaternion.copy(cam.quaternion); m.updateMatrixWorld(); };
    m.userData.cloud = true; root.add(m); skyCloth.push(m);
  });
}
const skyCloth = [];   // backdrop + clouds: tuneMood fades them by mood

// The haze for this page: lighter, and warmed toward peach on the side away from the sun, so the far grove stays a row of
// readable shapes and the horizon is golden, not grey-lavender. Call after every setMood (trees.html wraps it).
export function tuneMood(stage) {
  const U = stage.uniforms, warm = stage.mood === 'golden' || stage.mood === 'dawn';
  U.uFogDensity.value *= .62; U.uMistDensity.value *= .45;
  if (warm) { U.uFogCool.value.lerp(new THREE.Color(0xf4dcb2), .6); U.uFogWarm.value.lerp(new THREE.Color(0xffd49a), .3); U.uSkyZenith.value.lerp(new THREE.Color(0x2a6ad8), .92); }
  for (const m of skyCloth) {   // the cloth fades out at night; the clouds stay, tinted to moonlit paper
    const cloud = !!m.userData.cloud, night = stage.mood === 'night';
    m.visible = cloud || !night; if (!cloud) m.material.opacity = stage.mood === 'dawn' ? .75 : 1;
    else m.material.color.set(night ? 0x5a6488 : stage.mood === 'noon' ? 0xffffff : 0xfff4ea); }
  if (stage.scene.fog) { stage.scene.fog.density *= .62; stage.scene.fog.color.copy(U.uFogWarm.value).lerp(U.uFogCool.value, .6); }
}

export function buildTrees(scene) {
  const root = new THREE.Group(); scene.add(root); ground(root); props(root); clouds(root);
  const by = k => LAYOUT.filter(l => l.kind === k);
  root.add(plant(broadleaf({ seed: 4, season: .06, hue: 100, fruit: { n: CHEAP ? 22 : 34, radius: .16, colors: [0xe0302a, 0xd7262c, 0xee4a2a, 0xc8202a] } }), by('broadleaf')));
  root.add(plant(pine({ seed: 8, lift: .9 }), by('pine')));
  root.add(plant(broadleaf({ seed: 21, season: .95, cards: CHEAP ? 360 : 900 }), by('autumn')));
  root.add(plant(broadleaf({ seed: 12, season: 0, hue: 108, cards: CHEAP ? 260 : 700, fruit: { n: CHEAP ? 30 : 46, radius: .17, out: .14, colors: [0xffe3ec, 0xffc2d4, 0xfff6f4], keep: (p, n) => n.y > -.4, ink: { px: 1.3, maxWorld: .02 } } }), by('young')));
  const bushes = by('bush'), variants = [
    bush({ seed: 5, hue: 104, flowers: { n: CHEAP ? 7 : 11, colors: [0xff9fb8, 0xffc2d4, 0xfff0f4] } }),
    bush({ seed: 6, hue: 92, season: .15, flowers: { n: CHEAP ? 6 : 9, radius: .06, colors: [0xd7262c, 0xe8402e] } }),
    bush({ seed: 7, hue: 118, flowers: { n: CHEAP ? 7 : 11, colors: [0xfff6e2, 0xffe066] } })];
  variants.forEach((v, k) => root.add(plant(v, bushes.filter(b => b.variant === k))));
  // the far grove: one cheaper broadleaf and one pine geometry, instanced; no shadow casting, no ink (the haze eats it)
  const far = by('far'), farP = by('farpine');
  if (far.length) root.add(plant(broadleaf({ seed: 31, season: .08, cards: CHEAP ? 160 : 300, cardSize: 1.1 }), far, { ink: false, cast: false, tint: (i, c) => c.setScalar(.95 + (i % 3) * .05) }));
  if (farP.length) root.add(plant(pine({ seed: 33, cards: CHEAP ? 160 : 300, cardSize: 1.05 }), farP, { ink: false, cast: false }));
  for (const l of [...by('broadleaf'), ...by('pine'), ...by('autumn'), ...by('young'), ...bushes]) {
    const R = l.kind === 'bush' ? .85 : l.kind === 'pine' ? 2.2 : 2.7;
    const b = blobShadow({ radius: R * l.s, opacity: l.kind === 'bush' ? .45 : .32 }); b.position.set(l.x, .02, l.z); root.add(b);
  }
  root.userData.tick = (dt, t) => { const s = root.userData.swing; if (s) s.rotation.x = Math.sin(t * 1.5) * .09; };
  return root;
}

// ---------------------------------------------------------------------------------------------------------------
// The left half: today's game. env.js in the paper look draws every tree (broadleaf, pine and birch alike) as one crossed
// sprite card of art/sprites/tree.svg at height 5.2 x scale, and every bush as a crossed bush.svg card at 1.1 x scale,
// lit by env.js's paper hemisphere and sun, under linear fog. Same layout as the right.
export async function buildCurrent(L, renderer) {
  const P = await import('../js/art/paper-props.js');
  P.setArtMode?.('paper'); await P.preloadArt(renderer);
  L.background = new THREE.Color(0xbcd7ea); L.fog = new THREE.Fog(0xe8eedf, 60, 3400);
  L.add(new THREE.HemisphereLight(0xfff4e2, 0x8aa868, 1.25));
  const sun = new THREE.DirectionalLight(0xfff0d6, 2.4); sun.position.set(-0.4, 0.86, -0.46).multiplyScalar(40); L.add(sun);
  const g = new THREE.Mesh(new THREE.CircleGeometry(160, 64).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: PAL.grass })); L.add(g);
  const walk = new THREE.Mesh(new THREE.PlaneGeometry(40, 2.4).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: PAL.sand }));
  walk.position.copy(at(0, 6.6)); walk.position.y = .01; walk.rotation.y = YAW; L.add(walk);
  const tree = P.spriteCard('tree', { height: 5.2, cross: true }), bsh = P.spriteCard('bush', { height: 1.1, cross: true });
  for (const l of LAYOUT) {
    const c = l.kind === 'bush' ? bsh : tree, m = new THREE.Mesh(c.geometry, c.material);
    const s = l.kind === 'bush' ? l.s : l.kind.startsWith('far') ? l.s * 1.3 * 1.4 : l.s * 1.4;   // env.js: trees 0.75-1.4, far x1.3
    m.position.set(l.x, .04, l.z); m.rotation.y = l.ry; m.scale.setScalar(s); L.add(m);
  }
}
