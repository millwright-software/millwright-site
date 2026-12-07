// Lookbook: grass and clutter. A lawn beside a dry-stone wall, a sand path with stepping stones running through a gate,
// crates and barrels by the wall, flowers, pebbles. CC0: every line written for this game.
//
// WHAT MAKES IT WORK (docs/RENDERING-STUDY.md techniques 3, 7, 9, 11):
//  - Blades are real geometry: a tuft is 4-7 tapered, curved strips merged into one geometry, drawn as ONE InstancedMesh.
//    Normals point (mostly) up, like the game's sprite cards, so a blade is lit like the ground it stands on and never
//    shows a dark back face. Root-to-tip vertex colour (cool and dark at the root, warm at the tip) does the depth.
//  - One hashed grid places everything (scatter()): deterministic, no Math.random. Density rises at the wall foot and the
//    path edges and drops to nothing on the path, where a few strays grow from the cracks.
//  - Density fades with distance on the GPU: each tuft has a hash rank; beyond uFadeNear the low ranks shrink to nothing,
//    by uFadeFar all are gone. The ground under the lawn darkens by the same factor where blades stand, so the hand-off
//    from blades to painted ground has no line.
//  - The lawn's colour patches come from one function (lawnTone) used for the ground texture AND each tuft's instance
//    colour, so blades and ground agree.
//  - Wind is the stage's shared field. Gust crests also brighten the tips a little, so waves visibly roll across the lawn.
//  - Contact: the ground texture darkens at the wall foot and under every crate and barrel (a baked contact map), plus a
//    blob shadow under each, plus the sun's real shadow.
//
//  - Value structure, so the eye has somewhere to go: lightAt() paints a sunlit pool centre-left, cool shade along the
//    wall's foot and long crown shadows from off-stage trees, into the ground bake and the tufts' and flowers' colours.
//  - The path is mown short for a couple of metres either side (mown()), long grass kept at the wall foot and the wings.
//    Behind the wall it narrows and gives out within two metres (pathFade), so through the gate it is a worn patch.
//  - The hero patches: a sunflower stand at the path's bend and a poppy drift in the sun pool. The wall is old stone
//    (greyed blocks, darker and mossy ones, moss cushions and ivy). The trees beyond are trees.js's fluffy broadleaves.
//
// CHEAP PATH (touch, or ?cheap; the page takes trees.js's CHEAP as its one flag): 5 blades of 2 segments a tuft instead
// of 7 of 3, a coarser grid (20 cm, not 15), a smaller scatter area and a shorter fade (8-15 m, not 10-19), a 1024 ground
// texture instead of 2048, fewer flowers, poppies and moss; trees with about half the leaf cards at a larger size and no
// ink. The numbers are in window.__grassStats.
//
// buildGrass(stage, { cheap })  -> { stats }        the new look, into stage.scene
// buildCurrent(scene)                                the "current game" look (env.js's paper lawn: Lambert ground, crossed
//                                                    alpha-card tufts, flat flower discs), for the left half of the split

import { THREE, toonMat, toonRamp, patchMaterial, inkOutline, blobShadow, PAL } from './common.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { broadleaf, plant } from './trees.js';

// ---------------------------------------------------------------------------------------------------------------
// Deterministic hash and value noise (ours). h2 is an integer avalanche hash on a grid cell, 0..1.
function h2(i, j, s = 0) {
  let h = (Math.imul(i | 0, 374761393) + Math.imul(j | 0, 668265263) + Math.imul(s | 0, 982451653)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; h = Math.imul(h, 2246822519); h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}
function vnoise(x, z, s) {
  const i = Math.floor(x), j = Math.floor(z), fx = x - i, fz = z - j, u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = h2(i, j, s), b = h2(i + 1, j, s), c = h2(i, j + 1, s), d = h2(i + 1, j + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, z, s, oct = 3) { let t = 0, a = .5, f = 1, n = 0; for (let k = 0; k < oct; k++) { t += vnoise(x * f, z * f, s + k * 17) * a; n += a; a *= .5; f *= 2.03; } return t / n; }
const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;
const sstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

// ---------------------------------------------------------------------------------------------------------------
// The layout. The wall runs along x with its face at z = WALL_Z; the path comes from the front-left, bends, and passes
// through a gate in the wall at x = GATE_X. Everything below is a function of (x, z) so the texture, the scatter and the
// props all read the same map.
const WALL_Z = -3.0, WALL_T = .42, WALL_H = 1.2, GATE_X = 2.1, GATE_HALF = .95;
// How far behind the wall's back face (> 0 behind it). The path fades back into the lawn over BEHIND_FADE metres there,
// so through the gate it is a short worn patch that sits on the ground, never a sand ribbon running off to the horizon.
const behindWall = z => WALL_Z - WALL_T - z, BEHIND_FADE = [.3, 1.9];
const pathFade = z => 1 - sstep(BEHIND_FADE[0], BEHIND_FADE[1], behindWall(z));   // 1 = full path, 0 = lawn
function pathX(z) { const u = z - WALL_Z; return u > 0 ? GATE_X - .22 * u - .016 * u * u : GATE_X + .1 * u; }
function pathSlope(z) { const u = z - WALL_Z; return u > 0 ? -.22 - .032 * u : .1; }
// signed-ish distance from the path's edge: < 0 on the path, > 0 on the lawn. Behind the wall the path narrows and
// gives out within a couple of metres (pathFade, below): through the gate it is a worn patch, not a road to the horizon.
function pathEdge(x, z) {
  const d = Math.abs(x - pathX(z)) / Math.hypot(1, pathSlope(z));
  const half = .74 + .1 * (vnoise(z * .9, 3.1, 41) - .5);
  return d - half * pathFade(z) + (1 - pathFade(z)) * .25;
}
// distance in front of the wall's face (negative inside or behind it); the gate is open
const wallDist = (x, z) => (Math.abs(x - GATE_X) < GATE_HALF - .2 ? 99 : z - WALL_Z);

// The props' footprints, for the contact map and to keep grass out of them. [x, z, radius, kind]
const PROPS = [
  [-0.35, -2.55, .42, 'crate'], [.42, -2.62, .38, 'crate'], [-1.25, -2.58, .36, 'barrel'], [-1.95, -2.5, .34, 'barrel'],
  [3.55, -2.55, .36, 'barrel'], [4.3, -2.45, .4, 'crate'], [-3.4, 1.6, .34, 'crate'],
];
function propShade(x, z) { // 0..1 contact darkness from all props
  let s = 0; for (const [px, pz, r] of PROPS) { const d = Math.hypot(x - px, z - pz) / (r * 1.7); s = Math.max(s, 1 - sstep(.45, 1, d)); } return s;
}
const inProp = (x, z, pad = 0) => PROPS.some(([px, pz, r]) => Math.hypot(x - px, z - pz) < r + pad);

// The lawn's colour field, sRGB 0..1. Big soft patches (lush / deep / sun-dried), a finer mottle. Shared by the ground
// texture and the tufts' instance colours, so they agree.
const C_LUSH = [.50, .74, .34], C_DEEP = [.33, .58, .29], C_DRY = [.68, .75, .36], C_CLOVER = [.40, .68, .36];
function lawnTone(x, z, out = [0, 0, 0]) {
  const big = fbm(x * .11 + 3, z * .11, 5), mid = fbm(x * .45, z * .45 + 9, 9, 2), dry = fbm(x * .07 - 7, z * .07, 13, 2);
  for (let k = 0; k < 3; k++) {
    let c = mix(C_LUSH[k], C_DEEP[k], sstep(.55, .25, big));
    c = mix(c, C_CLOVER[k], sstep(.55, .75, mid) * .6);
    c = mix(c, C_DRY[k], sstep(.52, .72, dry) * .75);
    out[k] = c;
  }
  // near the path the lawn is a little trodden and sun-dried
  const e = pathEdge(x, z); const tr = sstep(.9, 0, e) * .35;
  out[0] = mix(out[0], C_DRY[0], tr); out[1] = mix(out[1], C_DRY[1], tr); out[2] = mix(out[2], C_DRY[2], tr);
  return out;
}
// The "cut lawn" around the path: how mown it is here, 0..1. Calm short grass for a couple of metres either side of the
// stepping stones (so the path's silhouette is clean and flower stems show), long grass kept at the wall foot.
function mown(x, z) {
  const e = pathEdge(x, z), w = wallDist(x, z);
  return sstep(3.6, .8, e) * sstep(.6, 1.8, w);
}
// How much grass grows here, 0..1: the scatter's density rule.
function grassDensity(x, z) {
  const e = pathEdge(x, z), w = wallDist(x, z);
  if (w < .04 && w > -WALL_T - .04) return 0;           // inside the wall
  if (inProp(x, z, -.02) || inHero(x, z)) return 0;
  let d = .78 + .22 * (fbm(x * .3, z * .3, 21, 2) - .5) * 2;
  d = Math.min(1, d + .55 * sstep(.9, .05, Math.abs(w - .15)) + .15 * sstep(.4, 0, Math.abs(e - .2)));  // thick at wall foot, a firm verge
  d *= 1 - .22 * mown(x, z);                              // the mown band is a little thinner: ground shows between
  if (e < 0) d *= e > -.06 ? .3 : .03 * sstep(-.75, -.2, e) + (h2(Math.floor(x * 3), Math.floor(z * 3), 77) > .96 ? .4 : 0); // strays in cracks
  if (inProp(x, z, .18)) d = Math.min(1, d + .3);        // tufts lean against crates and barrels
  return clamp01(d);
}
// Taller grass where it is left alone: the wall foot, round props, the far edges. Short where the path is mown.
function grassHeight(x, z) {
  const w = wallDist(x, z), e = pathEdge(x, z);
  let h = .8 + .45 * fbm(x * .5, z * .5, 31, 2);
  h += .9 * sstep(.7, .05, Math.abs(w - .1));
  h += .35 * sstep(5, 9, Math.abs(x - 1)) + .25 * sstep(5, 9, z);   // the stage's wings: long grass frames the edges
  if (inProp(x, z, .3)) h += .5;
  h *= 1 - .45 * mown(x, z);
  if (e < .15) h *= .6;
  return h;
}

// ---------------------------------------------------------------------------------------------------------------
// Light and shade painted on the lawn (the value structure): a sunlit pool centre-left, cool shade along the wall's
// foot, and long crown shadows from trees off-stage to the left and in front (golden-hour sun from the front-left, so
// shadows run back-right). One function, used by the ground bake AND the tufts and flowers, so they agree.
const SHD = [.34, -.94];   // the ground direction shadows run in at golden hour
const DAPPLE = [[-6.4, 1.6, 1.5], [5.6, 4.0, 1.8], [7.2, -.3, 1.3], [-8.4, 5.8, 2.0], [1.2, 7.6, 1.5]];
function lightAt(x, z, out = { k: 1, warm: 0, shade: 0 }) {
  const sun = 1 - sstep(.15, 1.05, Math.hypot((x + 1.3) / 3.6, (z - .9) / 2.6) + (fbm(x * .6, z * .6, 121, 2) - .5) * .4);
  const w = z - WALL_Z, wallShade = w > -.1 ? 1 - sstep(.1, 2.4, w) : 0;
  let near = 9;
  for (const [cx, cz, r] of DAPPLE) {
    const dx = x - cx, dz = z - cz, a = dx * SHD[0] + dz * SHD[1], b = -dx * SHD[1] + dz * SHD[0];
    near = Math.min(near, Math.hypot(a / (r * 1.7), b / r));
  }
  let tree = 0;
  if (near < 1.4) {
    tree = 1 - sstep(.72, 1, near + (fbm(x * 1.1, z * 1.1, 131, 3) - .5) * .55);                 // leafy, ragged edge
    tree *= .8 + .2 * sstep(.35, .6, fbm(x * 2.4, z * 2.4, 141, 2));                              // sun flecks through it
  }
  const shade = Math.max(tree, wallShade * .75);
  out.k = (1 + .3 * sun * (1 - shade)) * (1 - .42 * tree) * (1 - .2 * wallShade);
  out.warm = sun * (1 - shade); out.shade = shade;
  return out;
}
// apply it to an sRGB triple in place: value, plus a warm lift in the sun and a cool lean in the shade
function lightRGB(c, L, amt = 1) {
  const k = 1 + (L.k - 1) * amt;
  c[0] = c[0] * k + .05 * L.warm * amt; c[1] = c[1] * k + .03 * L.warm * amt; c[2] = c[2] * k - .03 * L.warm * amt + .03 * L.shade * amt;
  return c;
}

// ---------------------------------------------------------------------------------------------------------------
// The hero patches: a sunflower stand on the right of the path's bend and a poppy drift in the sunlit pool on its left,
// the things a five-year-old points at. [x, z, radius]
const SUNFLOWERS = [[2.75, .55, 1.25], [3.25, .95, 1.05], [3.05, .1, .95], [3.65, .4, 1.15], [2.6, 1.15, .85]];
const POPPY = [-1.75, 2.35, .85];
const inHero = (x, z) => SUNFLOWERS.some(([sx, sz]) => Math.hypot(x - sx, z - sz) < .09);
function heroShade(x, z) { let s = 0; for (const [sx, sz] of SUNFLOWERS) s = Math.max(s, 1 - sstep(.05, .32, Math.hypot(x - sx, z - sz))); return s; }

// ---------------------------------------------------------------------------------------------------------------
// The hashed-grid scatter: one candidate per cell, jittered inside it, kept if its hash is under the density there.
// Returns the kept points in a shuffled order (by a second hash) so a prefix of the list is an even thinning.
function scatter({ x0, x1, z0, z1, cell, salt, density }) {
  const out = [];
  for (let j = Math.floor(z0 / cell); j < z1 / cell; j++) for (let i = Math.floor(x0 / cell); i < x1 / cell; i++) {
    const x = (i + h2(i, j, salt)) * cell, z = (j + h2(i, j, salt + 1)) * cell;
    const d = density(x, z); if (d <= 0 || h2(i, j, salt + 2) >= d) continue;
    out.push({ x, z, r: h2(i, j, salt + 3), r2: h2(i, j, salt + 4), r3: h2(i, j, salt + 5), order: h2(i, j, salt + 6) });
  }
  return out.sort((a, b) => a.order - b.order);
}

// ---------------------------------------------------------------------------------------------------------------
// Blade geometry. One tuft = `blades` tapered strips fanned out from the centre, each `segs` segments plus a tip,
// curving out under its own weight. Normals are 80% straight up (lit like the ground) and 20% the blade's face, so
// blades turned toward the sun pick up a touch more light. Vertex colour = root-to-tip ramp (the contact darkening).
function tuftGeometry({ blades, segs, salt = 1 }) {
  const pos = [], nrm = [], colr = [], idx = [];
  for (let b = 0; b < blades; b++) {
    const r = k => h2(b, k, salt);
    const th = (b + r(1) * .8) / blades * Math.PI * 2, off = .015 + r(2) * .045;
    const bx = Math.cos(th) * off, bz = Math.sin(th) * off;
    const h = .15 + r(3) * .15, lean = (.25 + r(4) * .55) * h, w = .02 + r(5) * .012;
    const lx = Math.cos(th + (r(6) - .5) * .8), lz = Math.sin(th + (r(6) - .5) * .8);       // lean direction
    const sx = -lz, sz = lx;                                                                   // blade width direction
    const fnx = lx * .2, fnz = lz * .2, l = Math.hypot(fnx, .8, fnz);
    const base = pos.length / 3;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs, y = h * t - lean * .35 * t * t * t; // a slight droop at the tip
      const o = lean * t * t, ww = w * (1 - t * .92) * (s === segs ? 0 : 1);
      const cx = bx + lx * o, cz = bz + lz * o;
      // root: cool and dark; mid: the lawn; tip: warm and light
      const c = t < .5 ? [mix(.30, .82, t * 2), mix(.40, .86, t * 2), mix(.40, .78, t * 2)] : [mix(.82, 1.08, t * 2 - 1), mix(.86, 1.1, t * 2 - 1), mix(.78, .8, t * 2 - 1)];
      if (s === segs) { pos.push(cx, y, cz); nrm.push(fnx / l, .8 / l, fnz / l); colr.push(...c); }
      else { pos.push(cx - sx * ww, y, cz - sz * ww, cx + sx * ww, y, cz + sz * ww); nrm.push(fnx / l, .8 / l, fnz / l, fnx / l, .8 / l, fnz / l); colr.push(...c, ...c); }
    }
    for (let s = 0; s < segs; s++) {
      const a = base + s * 2;
      if (s < segs - 1) idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); else idx.push(a, a + 1, a + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3)); g.setIndex(idx);
  return g;
}

// A flower: a thin stem (fixed green), five round petals (tinted by the instance colour), a yellow eye. aKind tells the
// shader which: 0 stem, 1 petal, 2 eye. The head faces up and leans toward +z (the camera side) per instance.
function flowerGeometry({ petals = 5, ring = 6 } = {}) {
  const pos = [], colr = [], kind = [], idx = [], nrm = [];
  const v = (x, y, z, c, k, n = [0, 1, 0]) => { pos.push(x, y, z); colr.push(...c); kind.push(k); nrm.push(...n); return pos.length / 3 - 1; };
  const H = .26, sw = .008, green = [.27, .56, .2];
  // stem: a strip facing ±x and one facing ±z (crossed) so it reads from any side
  for (const [ax, az] of [[1, 0], [0, 1]]) { const a = v(-ax * sw, 0, -az * sw, green, 0), b = v(ax * sw, 0, az * sw, green, 0), c = v(-ax * sw * .7, H, -az * sw * .7, green, 0), d = v(ax * sw * .7, H, az * sw * .7, green, 0); idx.push(a, b, c, b, d, c); }
  // a leaf at the stem's foot
  { const a = v(0, .05, 0, green, 0), b = v(.07, .1, .02, green, 0), c = v(.02, .08, .03, green, 0), d = v(.05, .13, -.01, green, 0); idx.push(a, c, b, a, b, d); }
  // head: tilted later by the instance; built flat at y = H
  const R = .055, eye = v(0, H + .006, 0, [1, .78, .22], 2);
  const eyeRing = []; for (let i = 0; i < ring; i++) { const a = i / ring * Math.PI * 2; eyeRing.push(v(Math.cos(a) * .016, H + .004, Math.sin(a) * .016, [.95, .62, .15], 2)); }
  for (let i = 0; i < ring; i++) idx.push(eye, eyeRing[(i + 1) % ring], eyeRing[i]);
  for (let p = 0; p < petals; p++) {
    const a0 = p / petals * Math.PI * 2, steps = 5, c0 = v(Math.cos(a0) * .012, H, Math.sin(a0) * .012, [.82, .82, .82], 1);
    const rim = [];
    for (let s = 0; s <= steps; s++) { // a round-ended petal: an arc of the petal's own circle
      const a = a0 + (s / steps - .5) * 1.1, rr = R * (.8 + .2 * Math.sin(s / steps * Math.PI));
      rim.push(v(Math.cos(a) * rr, H + .012 * Math.sin(s / steps * Math.PI), Math.sin(a) * rr, [1.06, 1.06, 1.06], 1));
    }
    for (let s = 0; s < steps; s++) idx.push(c0, rim[s + 1], rim[s]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3)); g.setAttribute('aKind', new THREE.Float32BufferAttribute(kind, 1));
  g.setIndex(idx); return g;
}

// ---------------------------------------------------------------------------------------------------------------
// The foliage material: a stock MeshToonMaterial joined to the stage (grain, wind, fog) plus our own hook for the
// distance fade, the up-facing normals on both faces, the gust-lit tips and the flower colours.
const FOLIAGE_VERT = /* glsl */`
{ vec3 fgB = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.)).xyz;
  float fgD = distance(fgB, cameraPosition);
  float fgKeep = smoothstep(uFadeFar, uFadeNear, fgD);
  float fgRank = lbHash(fgB * 13.1 + 4.7);
  float fgS = clamp((fgKeep * 1.08 - fgRank) * 7., 0., 1.);
  transformed *= fgS;                                   // ranks past the fade shrink into the ground, then vanish
  vFgH = clamp(position.y / uFgRefH, 0., 1.);
  vFgGust = lbWindAt(fgB, uTime).z * uWind.z;
}
`;
function foliageMaterial({ fadeNear, fadeFar, refH = .4, gustTint = .22, wind, flower = false, ramp }) {
  const m = new THREE.MeshToonMaterial({ color: 0xffffff, vertexColors: true, side: THREE.DoubleSide, gradientMap: ramp });
  const own = { uFadeNear: { value: fadeNear }, uFadeFar: { value: fadeFar }, uFgRefH: { value: refH }, uGustTint: { value: gustTint } };
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, own);
    const head = 'uniform float uFadeNear, uFadeFar, uFgRefH, uGustTint;\nvarying float vFgH; varying float vFgGust;\n';
    let v = head + (flower ? 'attribute float aKind;\n' : '') + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + FOLIAGE_VERT);
    if (flower) v = v.replace('#include <color_vertex>', `#include <color_vertex>
#ifdef USE_INSTANCING_COLOR
  vColor.rgb = aKind > .5 && aKind < 1.5 ? color.rgb * instanceColor.rgb : color.rgb;  // only petals take the tint
#endif`);
    sh.vertexShader = v;
    sh.fragmentShader = head + sh.fragmentShader
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n  normal = normalize(vNormal);  // both faces lit as the front: grass has no dark back')
      .replace('#include <color_fragment>', '#include <color_fragment>\n  diffuseColor.rgb *= 1. + (vFgGust - .45) * uGustTint * vFgH;');
  };
  m.customProgramCacheKey = () => 'foliage' + (flower ? 'F' : '');
  return patchMaterial(m, { grain: { amount: .06, scale: 3, ramp: .05 }, wind, fog: true });
}

// ---------------------------------------------------------------------------------------------------------------
// The ground: one baked texture (lawn tones, the path, contact shade) on a plane, with a wider plain plane under it.
// Its alpha holds "blades grow here", which the shader uses to darken the ground under near grass (gaps between blades
// read as depth, and the far ground, with no blades, stays the lawn's own colour).
const GROUND = 44, GROUND_C = [0, 0, -1];
// The far ground's one colour; the bake fades into it toward its own edge so the plain ring beyond has no seam.
const EDGE = [.40, .62, .30];
function groundTexture(size) {
  const data = new Uint8Array(size * size * 4), lt = [0, 0, 0], lc = [0, 0, 0], L = {};
  const sand = [.93, .83, .63], sandDark = [.80, .67, .47], sandLight = [.97, .90, .74];
  for (let py = 0; py < size; py++) for (let px = 0; px < size; px++) {
    const x = GROUND_C[0] + ((px + .5) / size - .5) * GROUND, z = GROUND_C[2] + ((py + .5) / size - .5) * GROUND;
    lawnTone(x, z, lt);
    const sp = fbm(x * 3.1, z * 3.1, 61, 2);   // a fine speckle: clover and earth showing
    let r = lt[0] * (.78 + .22 * sp), g = lt[1] * (.78 + .22 * sp), b = lt[2] * (.8 + .2 * sp);
    // the path: sand, worn darker at its edges, a ragged grass margin
    const e = pathEdge(x, z) + (vnoise(x * 6, z * 6, 71) - .5) * .12;
    const pn = fbm(x * 1.7, z * 1.7, 81, 3);
    const pr = mix(sand[0], sandLight[0], pn), pg = mix(sand[1], sandLight[1], pn), pb = mix(sand[2], sandLight[2], pn);
    const edgeDark = sstep(-.2, -.03, e) * .55 + (1 - pn) * .12;
    const sr = mix(pr, sandDark[0], edgeDark), sg = mix(pg, sandDark[1], edgeDark), sb = mix(pb, sandDark[2], edgeDark);
    const onPath = sstep(.03, -.05, e);
    r = mix(r, sr, onPath); g = mix(g, sg, onPath); b = mix(b, sb, onPath);
    // contact: the wall's foot (both sides) and every prop
    const w = z - WALL_Z, gateOpen = Math.abs(x - GATE_X) < GATE_HALF - .2;
    const behind = -WALL_T - w, wallC = gateOpen ? 0 : (w >= 0 ? 1 - sstep(0, .6, w) : behind >= 0 ? 1 - sstep(0, .5, behind) : 1) * .42;
    // the gate's own shade: a soft pool in the opening and just through it, so the worn ground there sits down
    const gate = gateOpen ? (1 - sstep(.3, 1.0, Math.abs(x - GATE_X) / GATE_HALF)) * (1 - sstep(0, 1.4, Math.abs(w + WALL_T * .5))) * .3 : 0;
    const c = 1 - Math.max(wallC, gate, propShade(x, z) * .5, heroShade(x, z) * .35);
    r *= c; g *= c; b *= c * .97 + .03;
    // light and shade: the sun pool, the wall's shade, the off-stage trees' long shadows
    lc[0] = r; lc[1] = g; lc[2] = b; lightRGB(lc, lightAt(x, z, L)); r = lc[0]; g = lc[1]; b = lc[2];
    const ef = sstep(GROUND * .36, GROUND * .49, Math.max(Math.abs(x - GROUND_C[0]), Math.abs(z - GROUND_C[2])));
    r = mix(r, EDGE[0], ef); g = mix(g, EDGE[1], ef); b = mix(b, EDGE[2], ef);
    const di = (py * size + px) * 4;
    data[di] = Math.round(clamp01(r) * 255); data[di + 1] = Math.round(clamp01(g) * 255); data[di + 2] = Math.round(clamp01(b) * 255);
    data[di + 3] = Math.round(clamp01(grassDensity(x, z) * (1 - onPath * .8)) * 255);
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 8; t.flipY = false; t.needsUpdate = true;
  return t;
}
function groundMaterial(map, fadeNear, fadeFar) {
  const m = toonMat(0xffffff, { map, grain: { amount: .08, scale: 2.2, ramp: .05 } });
  const own = { uFadeNear: { value: fadeNear }, uFadeFar: { value: fadeFar } };
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    prev.call(m, sh, r); Object.assign(sh.uniforms, own);
    sh.fragmentShader = 'uniform float uFadeNear, uFadeFar;\n' + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
  { float gk = smoothstep(uFadeFar, uFadeNear, distance(vLbWorld, cameraPosition));
    diffuseColor.rgb *= 1. - .34 * sampledDiffuseColor.a * gk;  // shade between the blades
    diffuseColor.a = 1.; }`);
  };
  m.customProgramCacheKey = () => 'lbground';
  return m;
}

// ---------------------------------------------------------------------------------------------------------------
// Props, all toon + ink. Vertex-coloured merged geometry so one prop is one mesh and one ink hull.
function colorGeo(g, hex, k = 1) {
  const c = new THREE.Color(hex).multiplyScalar(k), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3)); if (g.index) g = g.toNonIndexed(); g.deleteAttribute('uv'); return g;
}
function crateGeometry(s) {
  const parts = [], plank = 0xc0904f, frame = 0x8a5a2e, t = .07 * s, h = s / 2;
  parts.push(colorGeo(new THREE.BoxGeometry(s * .96, s * .96, s * .96), plank));
  // the frame: twelve edge bars, standing proud of the planks
  for (const [ax, ay, az] of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) for (const a of [-1, 1]) for (const b of [-1, 1]) {
    const g = new THREE.BoxGeometry(ax ? s : t, ay ? s : t, az ? s : t);
    const p = ax ? [0, a * (h - t / 2), b * (h - t / 2)] : ay ? [a * (h - t / 2), 0, b * (h - t / 2)] : [a * (h - t / 2), b * (h - t / 2), 0];
    g.translate(...p); parts.push(colorGeo(g, frame));
  }
  // a diagonal brace on the front and back
  for (const zf of [1, -1]) { const g = new THREE.BoxGeometry(s * 1.25, t * .9, t * .5); g.rotateZ(Math.PI / 4 * zf); g.translate(0, 0, zf * (h - t * .1)); parts.push(colorGeo(g, frame, .95)); }
  // plank seams, painted on as thin dark strips
  for (const yy of [-s / 6, s / 6]) for (const zf of [1, -1]) { const g = new THREE.BoxGeometry(s * .9, .012, .01); g.translate(0, yy, zf * s * .483); parts.push(colorGeo(g, 0x6b4426)); }
  const m = mergeGeometries(parts); m.translate(0, h, 0); m.computeVertexNormals(); return m;
}
function barrelGeometry(r, H) {
  const prof = []; const n = 10;
  for (let i = 0; i <= n; i++) { const y = i / n * H; prof.push(new THREE.Vector2(r * (.86 + .14 * Math.sin(i / n * Math.PI)), y)); }
  prof.unshift(new THREE.Vector2(0, 0)); prof.push(new THREE.Vector2(0, H));
  const body = colorGeo(new THREE.LatheGeometry(prof, 18), 0xb5793d);
  const parts = [body];
  for (const [yy, k] of [[.12, .89], [.36, .99], [.64, .99], [.88, .89]]) {
    const g = new THREE.TorusGeometry(r * k + .012, .022, 5, 18); g.rotateX(Math.PI / 2); g.translate(0, yy * H, 0); parts.push(colorGeo(g, 0x5b4634));
  }
  const lid = new THREE.CircleGeometry(r * .82, 18); lid.rotateX(-Math.PI / 2); lid.translate(0, H + .004, 0); parts.push(colorGeo(lid, 0x8c5a2b));
  const m = mergeGeometries(parts); m.computeVertexNormals(); return m;
}

// A sunflower, storybook-sized (taller than a gerbil by far, a bit under the wall): a stem, three leaves, a brown disc
// ringed by two rows of petals. Built facing +z; the plant turns it toward the sun.
function sunflowerGeometry(H, seed) {
  const parts = [], r = k => h2(seed, k, 606), green = 0x4f8a2e, leafC = 0x5f9c36;
  const bend = .06 + .05 * r(1);
  const stem = new THREE.CylinderGeometry(.022, .034, H, 6, 4).translate(0, H / 2, 0);
  { const p = stem.attributes.position; for (let i = 0; i < p.count; i++) { const t = p.getY(i) / H; p.setZ(i, p.getZ(i) + bend * t * t); } }
  parts.push(colorGeo(stem, green));
  for (const [y, side, L] of [[.32, 1, .2], [.52, -1, .18], [.7, 1, .15]]) {
    const g = new THREE.SphereGeometry(1, 8, 4).scale(L, .018, L * .45).translate(L * .85, 0, 0).rotateZ(side * .35).rotateY(side > 0 ? .3 : Math.PI - .3);
    g.translate(0, y * H, bend * y * y); parts.push(colorGeo(g, leafC));
  }
  const head = [], R = .1 + .02 * r(2);
  head.push(colorGeo(new THREE.CylinderGeometry(R, R * .9, .05, 16).rotateX(Math.PI / 2).translate(0, 0, .01), 0x6b3a1a));
  head.push(colorGeo(new THREE.SphereGeometry(R * .7, 12, 4, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2).scale(1, 1, .35).translate(0, 0, .035), 0x4e2a12));
  for (const [n, len, rot, col, z] of [[13, .11, 0, 0xf2a516, -.008], [13, .1, Math.PI / 13, 0xffc52e, .006]]) for (let i = 0; i < n; i++) {
    const a = i / n * Math.PI * 2 + rot;
    const g = new THREE.SphereGeometry(1, 6, 3).scale(.032, len * .55, .012).translate(0, R + len * .45, z).rotateZ(a);
    head.push(colorGeo(g, col, .96 + .08 * h2(i, seed, 616)));
  }
  const hg = mergeGeometries(head); hg.rotateX(-.35 - .2 * r(3)); hg.translate(0, H, bend + .02);
  parts.push(hg);
  const m = mergeGeometries(parts); m.computeVertexNormals(); return m;
}

// ---------------------------------------------------------------------------------------------------------------
export function buildGrass(stage, { cheap = stage.isTouch } = {}) {
  const { scene } = stage, t0 = performance.now();
  const Q = {
    cell: cheap ? .2 : .15, blades: cheap ? 5 : 7, segs: cheap ? 2 : 3, fadeNear: cheap ? 8 : 10, fadeFar: cheap ? 15 : 19,
    tex: cheap ? 1024 : 2048, extent: cheap ? [-9, 9, -7, 10] : [-13, 13, -10, 12],
  };
  const stats = { cheap, tufts: 0, flowers: 0, pebbles: 0, stones: 0, wallBlocks: 0, vertsPerTuft: 0 };
  const foliageRamp = toonRamp({ levels: [.5, .78, 1], edges: [.36, .55], soft: .05 });

  // ground
  const map = groundTexture(Q.tex);
  const gm = groundMaterial(map, Q.fadeNear, Q.fadeFar);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(GROUND, GROUND).rotateX(-Math.PI / 2), gm);
  ground.geometry.attributes.uv.array.forEach((v, i, a) => { if (i % 2 === 1) a[i] = 1 - v; }); // uv.v runs with +z, matching the bake
  ground.position.set(...GROUND_C); ground.receiveShadow = true; scene.add(ground);
  const far = new THREE.Mesh(new THREE.RingGeometry(GROUND * .5 - .02, 300, 64, 1).rotateX(-Math.PI / 2),
    toonMat(new THREE.Color().setRGB(...EDGE, THREE.SRGBColorSpace), { grain: { amount: .08, scale: 2.2 } }));
  // the ring's inner edge is round; the square's corners poke past it, so drop the ring a hair below
  far.position.set(GROUND_C[0], -.004, GROUND_C[2]); far.receiveShadow = true; scene.add(far);

  // grass
  const tuftGeo = tuftGeometry({ blades: Q.blades, segs: Q.segs });
  stats.vertsPerTuft = tuftGeo.attributes.position.count;
  const grassMat = foliageMaterial({ fadeNear: Q.fadeNear, fadeFar: Q.fadeFar, wind: { amount: .7, from: 0, stiffness: 1.4 }, ramp: foliageRamp });
  const [x0, x1, z0, z1] = Q.extent;
  const pts = scatter({ x0, x1, z0, z1, cell: Q.cell, salt: 101, density: grassDensity });
  const grass = new THREE.InstancedMesh(tuftGeo, grassMat, pts.length);
  const M = new THREE.Matrix4(), q = new THREE.Quaternion(), S = new THREE.Vector3(), P = new THREE.Vector3(), E = new THREE.Euler(), C = new THREE.Color(), lt = [0, 0, 0], L = {};
  pts.forEach((p, i) => {
    const h = grassHeight(p.x, p.z) * (.75 + .5 * p.r), wdt = .85 + .4 * p.r2;
    E.set((p.r3 - .5) * .25, p.order * Math.PI * 2, (p.r - .5) * .25); q.setFromEuler(E);
    M.compose(P.set(p.x, 0, p.z), q, S.set(wdt, h, wdt)); grass.setMatrixAt(i, M);
    lawnTone(p.x, p.z, lt); lightRGB(lt, lightAt(p.x, p.z, L)); const k = .98 + .22 * p.r2 - .1 * p.r3;
    C.setRGB(lt[0] * k, lt[1] * k, lt[2] * k * .95, THREE.SRGBColorSpace); grass.setColorAt(i, C);
  });
  grass.receiveShadow = true; grass.castShadow = false; grass.userData.noFit = true; scene.add(grass);
  stats.tufts = pts.length;

  // flowers: drifts in the lawn, a band at the wall foot, a few at the verge
  // the pale one is a buttery cream with real colour in it (the old near-white was lost against the sunlit blade tips),
  // and the second pale slot is a lilac
  const flowerCols = [PAL.red, PAL.yellow, 0xffe08a, PAL.blue, 0xf08aa0, 0xb68ae6];
  const fpts = scatter({ x0, x1, z0, z1, cell: cheap ? .44 : .36, salt: 303, density: (x, z) => {
    const g = grassDensity(x, z); if (g < .3 || pathEdge(x, z) < .1) return 0;
    const drift = sstep(.58, .74, fbm(x * .28 + 5, z * .28, 91, 2)), wall = sstep(.9, .1, Math.abs(wallDist(x, z) - .25));
    return .04 + .7 * drift + .5 * wall;
  } });
  // the poppy drift: big red heads packed in the sunlit pool, a few orange among them
  const [px0, pz0, pr0] = POPPY, poppies = [];
  for (let k = 0; poppies.length < (cheap ? 16 : 26) && k < 400; k++) {
    const a = h2(k, 1, 404) * Math.PI * 2, d = Math.sqrt(h2(k, 2, 404)) * pr0, x = px0 + Math.cos(a) * d * 1.3, z = pz0 + Math.sin(a) * d;
    if (pathEdge(x, z) < .25 || poppies.some(p => Math.hypot(p.x - x, p.z - z) < .17)) continue;
    poppies.push({ x, z, r: h2(k, 3, 404), r2: h2(k, 4, 404), r3: h2(k, 5, 404), poppy: true });
  }
  fpts.push(...poppies);
  const fGeo = flowerGeometry();
  const fMat = foliageMaterial({ fadeNear: Q.fadeNear * .9, fadeFar: Q.fadeFar * .85, refH: .3, gustTint: 0, wind: { amount: .9, from: 0, stiffness: 1.3 }, flower: true, ramp: foliageRamp });
  const flowers = new THREE.InstancedMesh(fGeo, fMat, fpts.length);
  fpts.forEach((p, i) => {
    // the drift picks one colour per patch of ground, so flowers grow in families, not confetti
    const fam = Math.floor(vnoise(p.x * .35, p.z * .35, 97) * 5.999);
    const col = p.poppy ? (p.r3 < .82 ? 0xe32a22 : 0xf26a1b) : p.r3 < .8 ? flowerCols[fam] : flowerCols[Math.floor(p.r * 6)];
    const s = p.poppy ? 1.9 + .7 * p.r : (1.1 + .6 * p.r) * (wallDist(p.x, p.z) < 1 ? 1.25 : 1);
    E.set(.25 + .35 * p.r2, (p.r3 - .5) * .9, (p.r - .5) * .3); q.setFromEuler(E);   // lean toward the viewer's side (+z)
    M.compose(P.set(p.x, 0, p.z), q, S.set(s, s * (.9 + .4 * p.r3), s)); flowers.setMatrixAt(i, M);
    C.setHex(col); const lk = lightAt(p.x, p.z, L).k; C.multiplyScalar(.35 + .65 * lk); flowers.setColorAt(i, C);
  });
  flowers.userData.noFit = true; flowers.receiveShadow = true; scene.add(flowers);
  stats.flowers = fpts.length;

  // pebbles: along the path's edges and at the wall foot; a few in the lawn
  const pebGeo = new THREE.IcosahedronGeometry(1, 0);
  const pebMat = toonMat(0xffffff, { grain: { amount: .1, scale: 6 } });
  const ppts = scatter({ x0, x1, z0, z1, cell: .2, salt: 505, density: (x, z) => {
    const e = pathEdge(x, z), w = wallDist(x, z); if (inProp(x, z) || (w < .05 && w > -WALL_T)) return 0;
    return .55 * sstep(.25, 0, Math.abs(e - .02)) + .3 * sstep(.3, .05, Math.abs(w - .12)) + (e < 0 ? .06 : .012);
  } }).filter(p => Math.hypot(p.x - 1, p.z - 2) < (cheap ? 11 : 15));
  const pebbles = new THREE.InstancedMesh(pebGeo, pebMat, ppts.length);
  const stoneCols = [0xb9b2a6, 0xcfc6b4, 0xa49b8e, 0xd9cdb5, 0x9a8f80];
  ppts.forEach((p, i) => {
    const s = .03 + .06 * p.r * p.r + (pathEdge(p.x, p.z) < .1 ? .02 : 0);
    E.set(p.r2 * 3, p.r3 * 6, p.r * 2); q.setFromEuler(E);
    M.compose(P.set(p.x, s * .25, p.z), q, S.set(s * (1 + p.r2 * .6), s * .55, s)); pebbles.setMatrixAt(i, M);
    C.setHex(stoneCols[Math.floor(p.order * 5)]); pebbles.setColorAt(i, C);
  });
  pebbles.castShadow = false; pebbles.receiveShadow = true; scene.add(pebbles); inkOutline(pebbles, { px: 1.3, maxWorld: .012 });
  stats.pebbles = ppts.length;

  // stepping stones down the path
  const stoneGeo = new THREE.CylinderGeometry(1, 1.06, 1, 9, 1); stoneGeo.translate(0, .5, 0);
  const stoneList = [];
  for (let z = 11, k = 0; z > WALL_Z - WALL_T - 1.1; k++) {   // they stop where the path gives out behind the wall
    const r = h2(k, 0, 707), r2 = h2(k, 1, 707), r3 = h2(k, 2, 707);
    const side = (k % 2 ? 1 : -1) * (.12 + .14 * r);
    stoneList.push({ x: pathX(z) + side, z, s: .21 + .08 * r2, ry: r3 * 3 });
    z -= .6 + .16 * r3;
  }
  const stones = new THREE.InstancedMesh(stoneGeo, toonMat(0xffffff, { grain: { amount: .12, scale: 4 } }), stoneList.length);
  stoneList.forEach((p, i) => {
    q.setFromEuler(E.set(0, p.ry, 0)); M.compose(P.set(p.x, -.02, p.z), q, S.set(p.s * 1.15, .055, p.s)); stones.setMatrixAt(i, M);
    stones.setColorAt(i, C.setHex([0xe4dccb, 0xd6ccb8, 0xeee5d2, 0xcfc3ac, 0xddd2bd][i % 5]));
  });
  stones.receiveShadow = true; scene.add(stones); inkOutline(stones, { px: 1.6, maxWorld: .02 });
  stats.stones = stoneList.length;

  // the wall: dry-stone blocks in courses, a capping course, two gate pillars. Old stone: greyed, cool-leaning blocks
  // (the golden light warms them enough), a few darker weathered ones, and mossy ones, most of them low down.
  const blocks = [];
  const wallCols = [0xaeaca6, 0xbcb8ae, 0x9c9a94, 0xc4beb0, 0x918e88], capCols = [0xc2bcae, 0xb4ae9f, 0xcbc4b4];
  const wallColor = (r, r2, y) => r2 < .08 + .12 * (1 - y / WALL_H) ? [0x8f9568, 0x7f8a5c, 0x9aa070][Math.floor(r * 3)]   // moss
    : r2 > .9 ? [0x857d70, 0x7a7266][Math.floor(r * 2)] : wallCols[Math.floor(r * 5)];
  const course = (y, hgt, depth, zc, salt, cap) => {
    for (const [a, b] of [[-15, GATE_X - GATE_HALF], [GATE_X + GATE_HALF, 15]]) {
      let x = a - h2(salt, 9, 1) * .4;
      for (let k = 0; x < b; k++) {
        const L = (cap ? .55 : .45) + h2(k, salt, 2) * .5, x2 = Math.min(b, x + L);
        if (x2 - x > .12) blocks.push({ x: (x + x2) / 2, y: y + hgt / 2, z: zc + (h2(k, salt, 3) - .5) * .03, sx: x2 - x - .025, sy: hgt - .02 - h2(k, salt, 6) * .025,
          sz: depth, ry: (h2(k, salt, 4) - .5) * .04, c: cap ? capCols[k % 3] : wallColor(h2(k, salt, 5), h2(k, salt, 7), y) });
        x = x2;
      }
    }
  };
  const rows = 4, rh = WALL_H / rows, zc = WALL_Z - WALL_T / 2;
  for (let r = 0; r < rows; r++) course(r * rh, rh, WALL_T, zc, 11 + r, false);
  course(WALL_H, .14, WALL_T + .1, zc, 31, true);
  for (const sx of [-1, 1]) { // gate pillars
    const px = GATE_X + sx * (GATE_HALF + .02);
    for (let r = 0; r < 5; r++) blocks.push({ x: px, y: r * .3 + .15, z: zc, sx: .5, sy: .28, sz: .56, ry: (h2(r, sx, 8) - .5) * .06, c: r === 0 && sx < 0 ? 0x8f9568 : wallCols[(r + (sx > 0 ? 2 : 0)) % 5] });
    blocks.push({ x: px, y: 1.58, z: zc, sx: .62, sy: .16, sz: .68, ry: 0, c: capCols[0] });
  }
  const wall = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), toonMat(0xffffff, { grain: { amount: .12, scale: 3.5, ramp: .08 } }), blocks.length);
  blocks.forEach((b, i) => { q.setFromEuler(E.set(0, b.ry, 0)); M.compose(P.set(b.x, b.y, b.z), q, S.set(b.sx, b.sy, b.sz)); wall.setMatrixAt(i, M); wall.setColorAt(i, C.setHex(b.c)); });
  wall.castShadow = wall.receiveShadow = true; scene.add(wall); inkOutline(wall, { px: 1.8, maxWorld: .025 });
  stats.wallBlocks = blocks.length;

  // moss and ivy: soft green cushions along the wall's foot and on the cap, and three ivy runs climbing the face.
  // One instanced mesh of squashed balls, inked, so it reads as growing on the stone, not painted on it.
  const moss = [];
  for (let k = 0; k < (cheap ? 60 : 110); k++) {   // foot cushions, in clumps
    const x = -10 + h2(k, 0, 909) * 20; if (Math.abs(x - GATE_X) < GATE_HALF + .3) continue;
    if (fbm(x * .6, 1, 919, 2) < .45) continue;
    moss.push({ x, y: .03 + h2(k, 1, 909) * .12, z: WALL_Z + .02 + h2(k, 2, 909) * .06, s: .07 + .07 * h2(k, 3, 909), sq: .55, c: 0 });
  }
  for (let k = 0; k < (cheap ? 14 : 26); k++) {     // on the cap
    const x = -9 + h2(k, 4, 909) * 18; if (Math.abs(x - GATE_X) < GATE_HALF + .35) continue;
    moss.push({ x, y: WALL_H + .14, z: WALL_Z - WALL_T / 2 + (h2(k, 5, 909) - .5) * .3, s: .06 + .06 * h2(k, 6, 909), sq: .45, c: 1 });
  }
  for (const [vx, top] of [[-7.4, 1.0], [-4.1, 1.15], [5.35, 1.2]]) {   // ivy runs: leaves up a wandering stem
    for (let y = 0; y < top; y += cheap ? .085 : .06) {
      const k = Math.round(y * 100);
      moss.push({ x: vx + Math.sin(y * 5.5 + vx) * .12 + (h2(k, 7, 909) - .5) * .08, y, z: WALL_Z + .03, s: .05 + .035 * h2(k, 8, 909) * (1 - y / top * .5), sq: .5, c: 2 });
    }
  }
  const mossCols = [[0x6d8f3c, 0x7c9c44, 0x5f8236], [0x86a04c, 0x93a958], [0x4f8a32, 0x5f9a3a, 0x6aa63e]];
  const mossI = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), toonMat(0xffffff, { grain: { amount: .12, scale: 6 } }), moss.length);
  moss.forEach((m, i) => {
    q.setFromEuler(E.set(h2(i, 1, 929) * .6, h2(i, 2, 929) * 6, 0));
    mossI.setMatrixAt(i, M.compose(P.set(m.x, m.y, m.z), q, S.set(m.s * 1.3, m.s * (m.c === 2 ? 1 : m.sq), m.c === 2 ? m.s * .45 : m.s)));
    const cs = mossCols[m.c]; mossI.setColorAt(i, C.setHex(cs[Math.floor(h2(i, 3, 929) * cs.length)]));
  });
  mossI.castShadow = false; mossI.receiveShadow = true; scene.add(mossI); inkOutline(mossI, { px: 1.3, maxWorld: .012 });

  // crates and barrels
  const propMat = toonMat(0xffffff, { vertexColors: true, grain: { amount: .1, scale: 4, ramp: .07 } });
  const crate = crateGeometry(.72), crateS = crateGeometry(.58), barrel = barrelGeometry(.32, .82);
  const place = (geo, x, z, ry, y = 0) => { const m = new THREE.Mesh(geo, propMat); m.position.set(x, y, z); m.rotation.y = ry; m.castShadow = m.receiveShadow = true; scene.add(m); inkOutline(m, { px: 2, maxWorld: .03 }); return m; };
  place(crate, -0.35, -2.55, .12); place(crateS, -0.3, -2.5, -.25, .72); place(crateS, .42, -2.62, .5);
  place(barrel, -1.25, -2.58, .3); place(barrel, -1.95, -2.5, 1.1); place(barrel, 3.55, -2.55, 2);
  place(crate, 4.3, -2.45, -.35); place(crateS, -3.4, 1.6, .7);
  for (const [x, z, r] of PROPS) { const b = blobShadow({ radius: r * 1.35, opacity: .42 }); b.position.set(x, .012, z); scene.add(b); }

  // a few bushes at the wall foot, for depth
  const bushMat = toonMat(0x6f9f4e, { wind: { amount: .05, from: 0, stiffness: 2 }, grain: { amount: .12, scale: 3 } });
  for (const [x, z, s] of [[-5.2, -2.6, .62], [-6.1, -2.75, .46], [6.4, -2.6, .55], [-9, -2.6, .7]]) {
    const b = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 2), bushMat); b.scale.set(s * 1.15, s * .85, s); b.position.set(x, s * .55, z);
    b.castShadow = b.receiveShadow = true; scene.add(b); inkOutline(b, { wind: { amount: .05, from: 0, stiffness: 2 } });
    const bl = blobShadow({ radius: s * 1.3, opacity: .38 }); bl.position.set(x, .012, z); scene.add(bl);
  }
  // the sunflower stand at the path's bend: the scene's hero, warm orange-yellow against the green
  const sfMat = toonMat(0xffffff, { vertexColors: true, wind: { amount: .035, from: .2, stiffness: 2 }, grain: { amount: .08, scale: 4, ramp: .06 } });
  SUNFLOWERS.forEach(([x, z, H], i) => {
    const m = new THREE.Mesh(sunflowerGeometry(H, i + 1), sfMat);
    m.position.set(x, 0, z); m.rotation.y = -.25 + .45 * h2(i, 9, 626);   // all turned toward the low sun (front-left)
    m.castShadow = m.receiveShadow = true; scene.add(m); inkOutline(m, { px: 1.8, maxWorld: .02, wind: { amount: .035, from: .2, stiffness: 2 } });
  });
  { const b = blobShadow({ radius: .75, opacity: .3, squash: .7 }); b.position.set(3.1, .012, .55); scene.add(b); }

  // the trees beyond the wall: trees.js's fluffy card broadleaves (bark, a dark core, leaf cards, ink) in three
  // species. The near row is full trees that throw real shadows; the far row is one cheaper, inkless species the fog
  // turns into soft flats, like the back cloths of a stage. Crowns are tinted toward the golden lawn (yellower, warmer).
  // Touch: about half the cards at a larger size and no ink (trees.js's CHEAP numbers), and `cheap` here is the same flag.
  const trees = [[-4.5, -10, 1.05], [0.4, -13, 1.3], [6.2, -10.5, 1.0], [-9.5, -13, 1.35], [10, -14, 1.2], [3.6, -17, 1.5], [-2.2, -18, 1.4],
    [-14, -20, 1.6], [-7, -24, 1.8], [8, -23, 1.7], [15, -19, 1.5], [1, -28, 2.0], [-18, -28, 2.1], [18, -30, 2.0]];
  const TS = .52;   // trees.js grows a 7 m oak at scale 1; the lollipops were ~3.5 m at s = 1
  const xf = ([x, z, s], i) => ({ x, z, s, ry: h2(i, 0, 808) * 6.28 });
  const near = trees.filter(t => t[1] > -15).map(xf), farRow = trees.filter(t => t[1] <= -15).map(xf);
  const warm = (i, c) => c.setRGB(1.18 + .05 * (i % 2), 1.1, .8);   // instance tint: multiplies the leaf paint
  const nearSp = [
    broadleaf({ seed: 41, scale: TS, hue: 86, season: .04, cards: cheap ? 400 : 1200, cardSize: cheap ? .98 : .7 }),
    broadleaf({ seed: 57, scale: TS, hue: 78, season: .08, cards: cheap ? 360 : 1000, cardSize: cheap ? 1.0 : .72 }),
  ];
  nearSp.forEach((sp, k) => {
    const list = near.filter((_, i) => i % 2 === k);
    const g = plant(sp, list, { ink: !cheap, cast: true, tint: warm });
    g.traverse(o => { o.userData.noFit = true; }); scene.add(g);
  });
  const farSp = broadleaf({ seed: 63, scale: TS, hue: 82, season: .03, cards: cheap ? 140 : 280, cardSize: 1.15 });
  const fg = plant(farSp, farRow, { ink: false, cast: false, tint: (i, c) => c.setRGB(1.04, .98, .8).multiplyScalar(.95 + (i % 3) * .05) });
  fg.traverse(o => { o.userData.noFit = true; }); scene.add(fg);
  for (const [x, z, s] of trees.filter(t => t[1] > -15)) { const b = blobShadow({ radius: 1.1 * s, opacity: .32 }); b.position.set(x, .012, z); scene.add(b); }
  stats.trees = trees.length;

  stats.instances = stats.tufts + stats.flowers + stats.pebbles + stats.stones + stats.wallBlocks;
  stats.grassVerts = stats.tufts * stats.vertsPerTuft;
  stats.flowerVerts = stats.flowers * fGeo.attributes.position.count;
  stats.groundTex = Q.tex; stats.buildMs = Math.round(performance.now() - t0);
  window.__grassStats = stats;
  // the shadow covers the near stage and the near tree row, so the wall's long golden-hour shadow and the trees' own
  // land on the lawn behind the wall instead of stopping at a hard line
  stage.fitShadow(new THREE.Box3(new THREE.Vector3(-11, 0, -15.5), new THREE.Vector3(11, 4.2, 3)));
  return { stats, grass, flowers };
}

// ---------------------------------------------------------------------------------------------------------------
// The "current game" look, for the left half: what env.js's paper lawn does today. A Lambert ground painted with
// blotches, crossed alpha-card tufts at random, flat unlit flower discs, plain Lambert boxes, linear fog, no grade.
function blotchTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  let s = 7; const r = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  g.fillStyle = '#8cc067'; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 70; i++) { const x = r() * 256, y = r() * 256, rr = 10 + r() * 26; g.fillStyle = r() < .5 ? 'rgba(120,170,84,.35)' : 'rgba(160,206,116,.35)';
    for (const dx of [-256, 0, 256]) for (const dy of [-256, 0, 256]) { g.beginPath(); g.arc(x + dx, y + dy, rr, 0, 7); g.fill(); } }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(12, 12); t.anisotropy = 8; return t;
}
function cardTuftTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'); g.lineCap = 'round';
  let s = 11; const r = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < 60; i++) { const x0 = 64 + (r() - .5) * 16, a = (r() - .5) * 1.5, len = 50 + r() * 70;
    g.strokeStyle = `rgb(${200 + r() * 55 | 0},${200 + r() * 55 | 0},${200 + r() * 55 | 0})`; g.lineWidth = 1 + r() * 1.2;
    g.beginPath(); g.moveTo(x0, 128); g.quadraticCurveTo(x0 + Math.sin(a) * len * .5, 128 - Math.cos(a) * len * .6, x0 + Math.sin(a) * len * 1.15, 128 - Math.cos(a) * len); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
export function buildCurrent(L) {
  L.background = new THREE.Color(0xcfe6f2); L.fog = new THREE.Fog(0xe8eedf, 25, 70);
  L.add(new THREE.HemisphereLight(0xfff4e2, 0x8aa868, 1.25));
  const sun = new THREE.DirectionalLight(0xfff0d6, 2.4); sun.position.set(-10, 18, -12); L.add(sun);
  const lam = c => new THREE.MeshLambertMaterial({ color: c });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(120, 120).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ map: blotchTexture() }));
  ground.material.map.repeat.set(30, 30); L.add(ground);
  // the path: a flat sand strip following the same curve
  const pts = []; for (let z = 12; z >= -12; z -= .5) pts.push(new THREE.Vector3(pathX(z), .02, z));
  const pg = new THREE.BufferGeometry(), pp = [], pi = [];
  pts.forEach((p, i) => { pp.push(p.x - .75, .02, p.z, p.x + .75, .02, p.z); if (i) { const a = (i - 1) * 2; pi.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } });
  pg.setAttribute('position', new THREE.Float32BufferAttribute(pp, 3)); pg.setIndex(pi); pg.computeVertexNormals();
  L.add(new THREE.Mesh(pg, new THREE.MeshLambertMaterial({ color: PAL.sand, side: THREE.DoubleSide })));
  // wall: two plain slabs either side of the gate
  for (const [a, b] of [[-15, GATE_X - GATE_HALF], [GATE_X + GATE_HALF, 15]]) {
    const w = new THREE.Mesh(new THREE.BoxGeometry(b - a, WALL_H + .14, WALL_T), lam(PAL.stone)); w.position.set((a + b) / 2, (WALL_H + .14) / 2, WALL_Z - WALL_T / 2); L.add(w);
  }
  for (const [x, z, r, kind] of PROPS) {
    const m = kind === 'crate' ? new THREE.Mesh(new THREE.BoxGeometry(r * 1.7, r * 1.7, r * 1.7), lam(PAL.wood)) : new THREE.Mesh(new THREE.CylinderGeometry(.32, .32, .82, 14), lam(0xa8743f));
    m.position.set(x, kind === 'crate' ? r * .85 : .41, z); L.add(m);
  }
  // crossed alpha cards, scattered at random (seeded so the shot is stable), no density rules
  const cross = mergeGeometries([new THREE.PlaneGeometry(.44, .32).translate(0, .16, 0), new THREE.PlaneGeometry(.44, .32).translate(0, .16, 0).rotateY(Math.PI / 2)]);
  const tuftMat = new THREE.MeshLambertMaterial({ map: cardTuftTexture(), alphaTest: .4, side: THREE.DoubleSide });
  const N = 2400, tufts = new THREE.InstancedMesh(cross, tuftMat, N), M = new THREE.Matrix4(), C = new THREE.Color();
  let s = 3; const r = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  let n = 0;
  for (let i = 0; i < N * 2 && n < N; i++) { const x = (r() - .5) * 26, z = (r() - .5) * 22 + 1; if (pathEdge(x, z) < .2 || (z < WALL_Z + .1 && z > WALL_Z - WALL_T - .1)) continue;
    const k = .6 + r() * .7; M.makeRotationY(r() * 6.28).scale(new THREE.Vector3(k, k * (.75 + r() * .45), k)).setPosition(x, 0, z); tufts.setMatrixAt(n, M);
    tufts.setColorAt(n, C.setHSL((78 + r() * 30) / 360, .48 + r() * .17, .42 + r() * .18)); n++; }
  tufts.count = n; L.add(tufts);
  const fl = new THREE.InstancedMesh(new THREE.CircleGeometry(.05, 6), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), 300);
  for (let i = 0; i < 300; i++) { const x = (r() - .5) * 24, z = (r() - .5) * 20 + 1; M.makeRotationX(-Math.PI / 2).setPosition(x, .02, z); fl.setMatrixAt(i, M); fl.setColorAt(i, C.setHSL(r(), .8, .65)); }
  L.add(fl);
}
