// ground.js: the lookbook's ground. One ground shader for the whole floor: grass, a dirt road worn into it along a
// ragged edge, and the town square's cobbles drawn in the shader. Then a little clutter, kept sparse so the eye has one
// place to land: clumped grass tufts, a handful of real stones, big flat stepping stones down the middle of the road, a
// few rocks, a signpost, and the hero, a lantern gate with bunting at the square's mouth. CC0: every line written for
// this game.
//
//   buildGround(scene, { cheap })  -> { ground, groundMat, update(), focusBox }   the new look (needs common.js's stage)
//   buildCurrent(scene)            -> {}                                         today's paper look, for the left half
//   heightAt(x, z), roadZ(x), squareSD(x, z)                                     the layout, shared by both halves
//
// THE LAYOUT. The road runs along +x like the game's, wandering in z (roadZ). The square is a rounded box centred at
// SQ (x -11, z 1.5); the road meets its east side at x = -2.5 and widens into it. The ground is flat within ~20 m and
// rolls into fogged hills beyond, the road keeping to the valley.
//
// THE SHADER (a MeshToonMaterial joined through onBeforeCompile, so shadows, hemisphere light and fog are three's and
// common.js's): per pixel it works out
//   - grass: two scales of flat painted patches, flowers only inside a few patches, a light grassy verge on the edge;
//   - the road: signed distance from a wobbling centre line, the edge ragged by sines (which JS mirrors, so tufts sit
//     on the edge) plus noise; ruts, a grassy centre ridge out of town, dust toward the verge, grit dots;
//   - the edge: a raised grass lip whose tilted normal the toon ramp turns into a lit side and a shaded side, a light
//     verge band outside it, a thin ink line on it, darker damp dirt inside it, so the road's shape pops;
//   - the square: Voronoi stones (two passes: nearest point, then exact distance to the cell border) laid in a radially
//     stretched grid so they're big in the middle and shrink toward the edge, mortar of uneven width, an ink line on
//     the big middle stones and a few others, five hue families (cream, rose, tan, grey-blue, moss), a little paler in
//     the middle and along
//     the cart line from the road, moss in the mortar toward the edge, stones missing near the edge and where the road
//     comes in, dirt showing through. Each stone's bevel tilts the normal, so the toon ramp shades its far side and a
//     painted highlight catches its sun side;
//   - grain: two octaves of world-space mottle, each fading out when it gets smaller than a few pixels; it also
//     jitters the toon ramp so light/shade edges look hand-cut.
// Everything fine fades by pixel footprint (fwidth), so nothing shimmers in the distance.
//
// THE CHEAP PATH (touch devices, or ?cheap=1): GR_CHEAP. One 3x3 Voronoi pass (border distance from F2-F1, close
// enough at stone scale) instead of 3x3 + 5x5; one grain octave; no flowers, grit dots or rut normals; a third of the
// clutter; no ink on pebbles or small stepping stones; pebbles, tufts and stepping stones cast no shadow. Measured
// cost: see ground.html ?bench.

import { THREE, U, PAL, patchMaterial, toonMat, toonRamp, inkOutline, blobShadow, isTouch } from './common.js';

// ---------------------------------------------------------------------------------------------------------------
// The layout, in JS. The shader repeats these exact formulas (GLSL below); keep the two in step.
export const SQ = { x: -11, z: 1.5, hx: 8.5, hz: 7.5, r: 3.5 };
export const roadZ = x => -(7 * Math.sin(.042 * x) + 1.5 * Math.sin(.11 * x + 1) - 1.5 * Math.sin(1));
export const roadZd = x => -(.294 * Math.cos(.042 * x) + .165 * Math.cos(.11 * x + 1));
export const roadHalf = x => 1.85 + 1.6 * Math.exp(-Math.max(x + 3, 0) * .35);
const edgeWob = (x, side) => .16 * Math.sin(x * 1.37 + side * 2.1) + .09 * Math.sin(x * 3.3 + side * .7 + 1.3) + .05 * Math.sin(x * 7.9 + side * 4.1);
// signed distance to the road's dirt edge (negative on the dirt) and the lateral coordinate
export function roadAt(x, z) {
  const zd = roadZd(x), inv = 1 / Math.sqrt(1 + zd * zd), s = (z - roadZ(x)) * inv, side = s < 0 ? -1 : 1;
  return { s, side, inv, d: Math.abs(s) - roadHalf(x) - edgeWob(x, side) };
}
const sqWob = (x, z) => .2 * Math.sin(x * .9 + z * .4) + .12 * Math.sin(z * 2.3 - x * .7);
export function squareSD(x, z) {
  const ax = Math.abs(x - SQ.x) - SQ.hx + SQ.r, az = Math.abs(z - SQ.z) - SQ.hz + SQ.r;
  return Math.hypot(Math.max(ax, 0), Math.max(az, 0)) + Math.min(Math.max(ax, az), 0) - SQ.r - sqWob(x, z);
}

// Hills: value noise of our own (integer hash, smoothstep fade), zero in the flat play area and along the road.
function ihash(ix, iy) { let h = Math.imul(ix, 0x27d4eb2d) ^ Math.imul(iy, 0x165667b1); h = Math.imul(h ^ (h >>> 15), 0x85ebca6b); h ^= h >>> 13; return (h >>> 0) / 4294967296; }
function vnoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = ihash(ix, iy), b = ihash(ix + 1, iy), c = ihash(ix, iy + 1), d = ihash(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
const sstep = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };
export function heightAt(x, z) {
  const r = Math.hypot(x + 4, z - 1), far = sstep(24, 75, r), keep = sstep(5, 22, roadAt(x, z).d);
  if (far * keep <= 0) return 0;
  const n = vnoise(x * .018 + 3.1, z * .018 + 7.7) * .65 + vnoise(x * .05, z * .05 + 2.2) * .35;
  return far * keep * (n * n * 26 + 1.5 * vnoise(x * .15, z * .15));
}

// seeded randomness for the scatter (mulberry-style, our constants)
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x9E3779B9) | 0; let t = s ^ (s >>> 16); t = Math.imul(t, 0x21f0aaad); t ^= t >>> 15; t = Math.imul(t, 0x735a2d97); t ^= t >>> 15; return (t >>> 0) / 4294967296; }; }

// ---------------------------------------------------------------------------------------------------------------
// The ground shader. Colours are sRGB hexes here and linear in the uniforms.
const GC = {
  gGrass: 0x7dbd62, gGrassDeep: 0x58985a, gGrassDry: 0xa6c870, gTrample: 0xa9bf7c, gLip: 0xc9e08e, gFlower: 0xfff2c8,
  gDirt: 0xb9a68c, gDirtDark: 0x907b64, gDirtLight: 0xcfbfa2,
  gMortar: 0x8a7258, gMoss: 0x7e9a52, gInk: PAL.ink,
  // the plaza: pale and warm, in five families (cream, rose, warm tan, grey-blue, moss) so it never reads as a mosaic
  gStone0: 0xf3e9d2, gStone1: 0xebd6ca, gStone2: 0xe6d2b0, gStone3: 0xd6dadc, gStone4: 0xdadbbd,
};

const GROUND_PARS = /* glsl */`
uniform vec3 gGrass, gGrassDeep, gGrassDry, gTrample, gLip, gFlower, gDirt, gDirtDark, gDirtLight, gMortar, gMoss, gInk;
uniform vec3 gStone0, gStone1, gStone2, gStone3, gStone4;
uniform vec4 gSq; uniform float gSqR;
vec2 lbGTilt = vec2(0.);
float lbGPaint = 0.;

float grRoadZ(float x) { return -(7. * sin(.042 * x) + 1.5 * sin(.11 * x + 1.) - 1.26221); }
float grRoadZd(float x) { return -(.294 * cos(.042 * x) + .165 * cos(.11 * x + 1.)); }
float grRoadHalf(float x) { return 1.85 + 1.6 * exp(-max(x + 3., 0.) * .35); }
float grEdgeWob(float x, float side) { return .16 * sin(x * 1.37 + side * 2.1) + .09 * sin(x * 3.3 + side * .7 + 1.3) + .05 * sin(x * 7.9 + side * 4.1); }
float grSqWob(vec2 p) { return .2 * sin(p.x * .9 + p.y * .4) + .12 * sin(p.y * 2.3 - p.x * .7); }
// rounded box: x = distance, yz = outward gradient
vec3 grSquare(vec2 p) {
  vec2 q = p - gSq.xy, a = abs(q) - gSq.zw + gSqR, m = max(a, 0.);
  float l = length(m), d = l + min(max(a.x, a.y), 0.) - gSqR;
  vec2 g = l > 0. ? m / l : (a.x > a.y ? vec2(1., 0.) : vec2(0., 1.));
  return vec3(d, g * sign(q));
}
vec2 grH2(vec2 c) { return vec2(lbHash(vec3(c, 1.7)), lbHash(vec3(c, 9.3))); }
const float GR_S = .9;   // stone size at the square's middle, metres
const float JIT0 = .16, JIT1 = .68;   // how far each stone's centre wanders in its cell: uneven sizes, irregular gaps
// The stone grid is laid in a radially stretched space, so stones are biggest in the middle and shrink steadily toward
// the edge (scale 1 + 2 GR_K r: about 1.7x smaller at the rim). grWarp maps world to grid space, grUnwarp back.
const float GR_K = .04;
vec2 grWarp(vec2 p) { vec2 d = p - gSq.xy; return gSq.xy + d * (1. + GR_K * length(d)); }
vec2 grUnwarp(vec2 w) { vec2 d = w - gSq.xy; float r = length(d); return r < 1e-4 ? w : gSq.xy + d * ((sqrt(1. + 4. * GR_K * r) - 1.) / (2. * GR_K * r)); }
// Whether a stone is still there. Deep in the square: always. Toward the edge and where carts come in from the road,
// more and more are gone. A few strays survive just outside.
bool grKeep(vec2 c) {
  vec2 w = grUnwarp((c + JIT0 + JIT1 * grH2(c)) * GR_S);
  float sd = grSquare(w).x - grSqWob(w), h = lbHash(vec3(c, 2.2));
  vec2 j = w - vec2(gSq.x + gSq.z, grRoadZ(gSq.x + gSq.z));
  float drop = smoothstep(-1.5, -.1, sd) * .8 + .35 * exp(-dot(j, j) * .2) * smoothstep(-3., -.5, sd);
  return sd < -.12 ? h > drop : (sd < .55 && h > .94);
}
float grSD(vec2 p) { return grSquare(p).x - grSqWob(p); }
float grSeg(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a, ba = b - a; return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0., 1.)); }

vec3 lbGround(vec3 wp) {
  vec2 p = wp.xz;
  float fp = length(fwidth(p));                         // metres per pixel
  float near1 = 1. - smoothstep(.006, .022, fp), near2 = 1. - smoothstep(.02, .07, fp);

  // ---- grass: big soft fields of deep and dry, then flat painted patches on top
  float n1 = lbNoise(vec3(p * .07, .5)), n2 = lbNoise(vec3(p * .38, 3.1)), n3 = lbNoise(vec3(p * 1.6, 7.7));
  vec3 grass = mix(gGrassDeep, gGrass, smoothstep(.28, .62, n1));
  grass = mix(grass, gGrassDry, smoothstep(.5, .78, n1 * .55 + n2 * .45) * .55);
  float patchK = smoothstep(.56, .6 + fp * .5, n2 * .7 + n3 * .3);
  grass *= mix(1., 1.07, patchK);                       // lighter clumps, hard-edged like a cut-paper layer
  grass *= .96 + .08 * smoothstep(.62, .66, n3);
#ifndef GR_CHEAP
  { // flowers, only in a few patches (low-frequency noise), dense inside them, none between: plain grass rests the eye
    float patchF = smoothstep(.64, .7, lbNoise(vec3(p * .11, 12.)));
    vec2 c = floor(p / .32), f = fract(p / .32); vec2 o = grH2(c + 31.); float h = lbHash(vec3(c, 5.5)), hc = lbHash(vec3(c, 7.1));
    float d = length(f - (.2 + .6 * o)) * .32, r = .03 + .025 * h;
    float k = (1. - smoothstep(r - fp, r + fp, d)) * step(.6, h) * near2 * patchF;
    vec3 fc = hc < .35 ? vec3(1., .82, .25) : hc < .6 ? gFlower : hc < .8 ? vec3(.95, .38, .35) : vec3(.45, .6, 1.);
    grass = mix(grass, fc, k * .95);
  }
#endif

  // ---- road: lateral distance from the centre line, edge ragged by the JS-mirrored sines plus noise
  float x = p.x, zd = grRoadZd(x), inv = inversesqrt(1. + zd * zd), s = (p.y - grRoadZ(x)) * inv;
  float side = s < 0. ? -1. : 1., hw = grRoadHalf(x);
  float fine = (lbNoise(vec3(p * 2.7, 1.)) - .5) * .22 + (lbNoise(vec3(p * 9., 2.)) - .5) * .08 * near2;
  float rd = abs(s) - hw - grEdgeWob(x, side) - fine;
  vec2 rg = side * vec2(-zd, 1.) * inv;                 // which way rd grows, in xz

  // ---- the square's dirt apron and the stones' outline
  vec3 sq = grSquare(p); float sd = sq.x - grSqWob(p) - fine * .6;
  float ad = sd - .85 - .25 * (lbNoise(vec3(p * .8, 4.)) - .5);
  float t = min(rd, ad); vec2 tg = rd < ad ? rg : sq.yz;   // distance outside the dirt, and its gradient

  // ---- dirt
  float m1 = lbNoise(vec3(p * .55, 6.)), m2 = lbNoise(vec3(p * 2.2, 8.));
  vec3 dirt = mix(gDirt, gDirtDark, smoothstep(.55, .85, m1) * .35);
  dirt = mix(dirt, gDirtLight, smoothstep(.5, .8, m2) * .3 + smoothstep(-.9, -.05, t) * .28);   // dustier toward the verge
  float rutC = .78 + .1 * sin(x * .31) + .05 * sin(x * 1.1);
  float rutU = (abs(s) - rutC) / .2, rut = exp(-rutU * rutU) * smoothstep(-4., 0., x);
  dirt = mix(dirt, gDirtDark, rut * .38);
  float ridge = (1. - smoothstep(.12, .42, abs(s) + (n3 - .5) * .25)) * smoothstep(5., 16., x);
  dirt = mix(dirt, mix(gTrample, gGrass, .55), ridge * smoothstep(.45, .5 + fp, m2 * .6 + n3 * .4));
#ifndef GR_CHEAP
  lbGTilt -= rg * (2. * rutU / .2) * exp(-rutU * rutU) * .02 * smoothstep(-4., 0., x);   // the ruts dip a little
  { // grit: a few faint dark dots, only up close (kept quiet: the stones are the dirt's one detail)
    vec2 c = floor(p / .12), f = fract(p / .12); vec2 o = grH2(c); float h = lbHash(vec3(c, 3.3));
    float d = length(f - (.2 + .6 * o)) * .12, r = .008 + .008 * h;
    float k = (1. - smoothstep(r - fp * .7, r + fp * .7, d)) * step(.8, h) * near1;
    dirt = mix(dirt, gDirtDark * .9, k * .45);
  }
#endif

  // ---- the edge: grass lip raised a few cm, a dark line under it, damp dirt inside it
  float aa = max(fwidth(t), 1e-4) * .8;
  float onDirt = 1. - smoothstep(-aa, aa, t);
  float tr = (1. - smoothstep(.2, .7 + .35 * n3, t)) * (.45 + .55 * n2);
  grass = mix(grass, gTrample, tr * .3);
  // a light grassy border a hand wide, so the road's shape pops against the meadow
  float vergeW = .22 + .08 * n2;
  float verge = smoothstep(-aa, aa, t) * (1. - smoothstep(vergeW - aa * 2., vergeW + aa * 2., t));
  grass = mix(grass, gLip, verge * .75);
  // the ink line on the edge itself, thinning with distance like the props' outlines
  float inkE = (1. - smoothstep(.0, max(.022, aa * 1.6), abs(t - .01))) * near2;
  dirt *= 1. - .22 * (1. - smoothstep(-.35, -.02, t));
  float lipU = clamp(t / .1, 0., 1.);
  lbGTilt -= tg * 6. * lipU * (1. - lipU) * .45 * near2;  // the lip's slope faces the road
  vec3 col = mix(grass, dirt, onDirt);
  col = mix(col, gInk, inkE * .5);

  // ---- cobbles
  if (sd < .8 && fp < .25) {
    float lsc = 1. + 2. * GR_K * length(p - gSq.xy);     // grid units per metre, relative to the middle
    vec2 q = grWarp(p) / GR_S, ip = floor(q), fq = fract(q);
    vec2 mr, mc, nc; float bd = 8., md = 8.;
    vec2 bn = vec2(0., 1.);
#ifdef GR_CHEAP
    float md2 = 8.; vec2 mr2;
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j)), r = g + JIT0 + JIT1 * grH2(ip + g) - fq; float d = dot(r, r);
      if (d < md) { md2 = md; mr2 = mr; nc = mc; md = d; mr = r; mc = g; } else if (d < md2) { md2 = d; mr2 = r; nc = g; }
    }
    bn = normalize(mr2 - mr); bd = dot(.5 * (mr + mr2), bn);
#else
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j)), r = g + JIT0 + JIT1 * grH2(ip + g) - fq; float d = dot(r, r);
      if (d < md) { md = d; mr = r; mc = g; }
    }
    // exact distance to each border, then a soft minimum over them so the stones' corners come out rounded
    float ws = 0.; vec2 wn = vec2(0.);
    for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
      vec2 g = mc + vec2(float(i), float(j)), r = g + JIT0 + JIT1 * grH2(ip + g) - fq;
      vec2 e = r - mr; if (dot(e, e) < 1e-5) continue;
      vec2 en = normalize(e); float d = dot(.5 * (mr + r), en);
      if (d < bd) { bd = d; nc = g; }
      float w = exp(-d * 18.); ws += w; wn += en * w;
    }
    bd = -log(max(ws, 1e-6)) / 18.; bn = normalize(wn + 1e-6);
#endif
    vec2 cid = ip + mc, cw = grUnwarp((cid + JIT0 + JIT1 * grH2(cid)) * GR_S);
    bool keep = grKeep(cid), nkeep = grKeep(ip + nc);
    float b = bd * GR_S / lsc, ab = max(fwidth(b), 1e-4) * .8;
    float h = lbHash(vec3(cid, 4.4)), h2 = lbHash(vec3(cid, 6.6)), h3 = lbHash(vec3(cid, 8.1));
    // wear: the middle of the square and the cart line in from the road
    vec2 entry = vec2(gSq.x + gSq.z, grRoadZ(gSq.x + gSq.z));
    float wear = max(1. - smoothstep(1., 5.5, length(cw - gSq.xy)), (1. - smoothstep(.6, 2.6, grSeg(cw, entry, gSq.xy))) * .85);
    float edge = smoothstep(-3.5, -.3, grSD(cw));
    float detail = 1. - smoothstep(.03, .1, fp);
    if (keep) {
      vec3 sc = h < .3 ? gStone0 : h < .5 ? gStone1 : h < .72 ? gStone2 : h < .88 ? gStone3 : gStone4;
      sc *= .9 + .14 * h2;
      sc = mix(sc, gStone0 * (.97 + .06 * h2), wear * .3);              // a little paler where feet polish them
      sc *= mix(1., .88, edge * (1. - wear));                             // older, darker toward the edge
      sc *= .95 + .1 * lbNoise(vec3(p * 5., h * 40.));
      float mw = mix(.028, .018, wear) / lsc + .012 * h3, bev = mix(.06, .1, wear) / lsc;   // irregular gaps
      float stone = smoothstep(mw - ab, mw + ab, b);
      vec3 mortar = nkeep ? mix(gMortar, gMoss, edge * smoothstep(.4, .7, n2) * .7) : dirt * .78;
      // ink only round the big middle stones and a few others: the edge stays quiet, the hero stones read
      float inkK = max(1. - smoothstep(-5., -2., grSD(cw)), step(.8, h3));
      float inkW = max(.0075, fp * 1.05) * .55;
      float ink = (1. - smoothstep(inkW - ab, inkW + ab, abs(b - mw - inkW * .6))) * detail * inkK;
      // the bevel: height rises from the mortar over bev metres, tilting the normal toward the border
      float u = clamp((b - mw) / bev, 0., 1.), dh = 6. * u * (1. - u) / bev * mix(.035, .022, wear);
      vec2 tilt = bn * dh * stone + mr * GR_S / lsc * mix(.9, .5, wear) * -.9;  // plus a gentle dome
      lbGTilt += tilt * detail;
      lbGPaint = max(dot(normalize(tilt + 1e-5), normalize(uSunDir.xz + 1e-5)), 0.) * min(length(tilt), 1.) * stone * detail;
      vec3 c = mix(mortar, sc, stone);
      c = mix(c, gInk, ink * .85 * stone + ink * .6 * (1. - stone));
      // far away: one blended tone instead of crawling lines
      col = mix(mix(gMortar, sc, .8), c, detail);
    } else {
      // a gap: dirt, darker where a neighbouring stone's side shades it
      float sh = nkeep ? (1. - smoothstep(0., .07, b)) : 0.;
      col = mix(col, dirt * (1. - .3 * sh), onDirt);
    }
  }

  // ---- grain: two octaves of world-space mottle, each fading when it gets near pixel size
#ifdef GR_CHEAP
  float gr = (lbNoise(vec3(p * 5., 9.)) - .5) * near2;
#else
  float gr = (lbNoise(vec3(p * 5., 9.)) - .5) * near2 + (lbNoise(vec3(p * 21., 3.)) - .5) * .7 * near1;
#endif
  col *= 1. + gr * .14;
  lbRampJitter = gr * .1;
  return col;
}
`;

function makeGroundMaterial(cheap) {
  const m = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: toonRamp({ levels: [.42, .72, 1], edges: [.42, .6], soft: .03 }) });
  const uni = { gSq: { value: new THREE.Vector4(SQ.x, SQ.z, SQ.hx, SQ.hz) }, gSqR: { value: SQ.r } };
  for (const k in GC) uni[k] = { value: new THREE.Color(GC[k]) };
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, uni);
    sh.fragmentShader = (cheap ? '#define GR_CHEAP\n' : '') + sh.fragmentShader
      .replace('void main() {', GROUND_PARS + '\nvoid main() {')
      .replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb = lbGround(vLbWorld);')
      .replace('#include <normal_fragment_maps>', /* glsl */`#include <normal_fragment_maps>
  { vec3 nW = (vec4(normal, 0.) * viewMatrix).xyz; nW = normalize(nW + vec3(lbGTilt.x, 0., lbGTilt.y));
    normal = normalize((viewMatrix * vec4(nW, 0.)).xyz);
    diffuseColor.rgb *= 1. + .16 * lbGPaint; }`);
  };
  m.customProgramCacheKey = () => 'lb-ground' + (cheap ? '-cheap' : '');
  m.userData.groundUniforms = uni;
  return patchMaterial(m, { fog: true });   // patchMaterial chains our hook first, then adds GLSL_COMMON, vLbWorld, fog
}

// The ground mesh: flat near, hills far. A finer grid in the middle so the hill foot is smooth.
function groundGeometry(size = 360, seg = 150) {
  const g = new THREE.PlaneGeometry(size, size, seg, seg).rotateX(-Math.PI / 2); g.translate(20, 0, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, heightAt(p.getX(i), p.getZ(i)));
  g.computeVertexNormals(); return g;
}

// ---------------------------------------------------------------------------------------------------------------
// Clutter geometry.
function tuftGeometry(r, blades = 6) {
  const pos = [], col = [], nor = [];   // each blade in both windings, all normals up: no dark backs, lit like the ground
  for (let b = 0; b < blades; b++) {
    const a = r() * Math.PI * 2, ox = Math.cos(a) * r() * .045, oz = Math.sin(a) * r() * .045;
    const lean = .15 + r() * .45, H = .6 + r() * .4, w = .1 + r() * .06, dir = a + (r() - .5) * .6;
    const lx = Math.cos(dir) * lean, lz = Math.sin(dir) * lean, px = -Math.sin(dir) * w, pz = Math.cos(dir) * w;
    const mid = [ox + lx * H * .3, H * .55, oz + lz * H * .3], tip = [ox + lx * H * .85, H, oz + lz * H * .85];
    const v = [[ox - px, 0, oz - pz], [ox + px, 0, oz + pz], [mid[0] - px * .6, mid[1], mid[2] - pz * .6], [mid[0] + px * .6, mid[1], mid[2] + pz * .6], tip];
    const shade = [.68, .68, .9, .9, 1.12];
    for (const tri of [[0, 1, 3], [0, 3, 2], [2, 3, 4], [3, 1, 0], [2, 3, 0], [4, 3, 2]]) for (const k of tri) { pos.push(...v[k]); col.push(shade[k], shade[k], shade[k] * .9); nor.push(0, 1, 0); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));   // straight up: lit exactly like the ground under it
  return g;
}
function lumpGeometry(seed, detail = 1, rough = .22) {
  const r = rng(seed), g = new THREE.IcosahedronGeometry(1, detail), p = g.attributes.position, seen = new Map();
  for (let i = 0; i < p.count; i++) {   // displace shared corners identically so the lump stays closed
    const key = [p.getX(i), p.getY(i), p.getZ(i)].map(v => v.toFixed(4)).join();
    if (!seen.has(key)) seen.set(key, 1 + (r() - .5) * rough);
    const k = seen.get(key); p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k);
  }
  g.deleteAttribute('normal'); g.deleteAttribute('uv');
  const out = (detail ? g : g); out.computeVertexNormals(); return out;
}

// ---------------------------------------------------------------------------------------------------------------
export function buildGround(scene, { cheap = isTouch } = {}) {
  const root = new THREE.Group(); root.name = 'ground'; scene.add(root);
  const groundMat = makeGroundMaterial(cheap);
  const ground = new THREE.Mesh(groundGeometry(), groundMat); ground.receiveShadow = true; ground.userData.noFit = true; root.add(ground);

  const r = rng(20261123), K = cheap ? .33 : 1;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), s = new THREE.Vector3(), c = new THREE.Color();

  // ---- where things go. Fewer, clumped: the eye gets the road, the square's mouth and its lantern gate, and rests on
  // plain grass between.
  const tufts = [], pebbles = [];
  const onEdge = (x, side, off) => { const zd = roadZd(x), inv = 1 / Math.sqrt(1 + zd * zd); return roadZ(x) + side * (roadHalf(x) + edgeWob(x, side) + off) / inv; };
  const clump = (x, z, k) => vnoise(x * .45 + 5, z * .45 + 9) > k;
  // tufts along the road edge, in clumps, hugging it
  for (let i = 0; i < 900 * K; i++) {
    const x = -2 + Math.pow(r(), 1.25) * 60, side = r() < .5 ? -1 : 1, off = .06 + Math.pow(r(), 2.6) * 1.1, z = onEdge(x, side, off);
    if (squareSD(x, z) < 1.4 || !clump(x, z, .58)) continue; tufts.push([x, z, .16 + r() * .16 * (1.3 - off * .4)]);
  }
  // round the square's dirt apron
  for (let i = 0; i < 900 * K; i++) {
    const x = SQ.x + (r() - .5) * (SQ.hx * 2 + 6), z = SQ.z + (r() - .5) * (SQ.hz * 2 + 6), sd = squareSD(x, z);
    if (sd < 1.15 || sd > 1.15 + Math.pow(r(), 2) * 2.5 || roadAt(x, z).d < .3 || !clump(x, z, .55)) continue; tufts.push([x, z, .15 + r() * .15]);
  }
  // the meadow: a few tight clumps, sparser still near the camera's side of the road
  for (let i = 0; i < 2600 * K; i++) {
    const a = r() * Math.PI * 2, d = 3 + Math.pow(r(), .8) * 34, x = -4 + Math.cos(a) * d * 1.3, z = 1 + Math.sin(a) * d;
    if (roadAt(x, z).d < .5 || squareSD(x, z) < 1.8 || heightAt(x, z) > .02 || vnoise(x * .35, z * .35) < .72) continue;
    tufts.push([x, z, .2 + r() * .22]);
  }
  // the grassy ridge down the middle of the road, out of town (past the stepping stones)
  for (let i = 0; i < 180 * K; i++) { const x = 14 + r() * 36, z = roadZ(x) + (r() - .5) * .3; tufts.push([x, z, .08 + r() * .08]); }
  // a handful of real stones (no grit): along the verge and round the apron, every one big enough to read
  for (let i = 0; i < 70 * K; i++) {
    const x = -2 + Math.pow(r(), 1.3) * 40, side = r() < .5 ? -1 : 1, off = -.25 + r() * .35;
    const z = onEdge(x, side, off); if (squareSD(x, z) < .2 || !clump(x, z, .5)) continue; pebbles.push([x, z, .07 + Math.pow(r(), 2) * .08]);
  }
  for (let i = 0; i < 200 * K; i++) {
    const x = SQ.x + (r() - .5) * (SQ.hx * 2 + 3), z = SQ.z + (r() - .5) * (SQ.hz * 2 + 3), sd = squareSD(x, z);
    if (sd < -.1 || sd > .8 || !clump(x, z, .6)) continue; pebbles.push([x, z, .07 + Math.pow(r(), 2) * .07]);
  }

  // ---- tufts: three blade sets, one InstancedMesh each, instance colour from a grass family, wind-bent
  const tuftMat = toonMat(0xffffff, { vertexColors: true, grain: false, wind: { amount: .12, from: 0, stiffness: 1.5 } });
  const tuftCols = [0x86c463, 0x9acd6c, 0x72b05c, 0xa8cf78, 0x8cc468].map(h => new THREE.Color(h));
  const tuftGeos = [0, 1, 2].map(i => tuftGeometry(rng(77 + i), 4 + i * 2));
  tuftGeos.forEach((geo, gi) => {
    const list = tufts.filter((_, i) => i % 3 === gi); if (!list.length) return;
    const im = new THREE.InstancedMesh(geo, tuftMat, list.length);
    list.forEach(([x, z, sc], i) => {
      e.set(0, r() * 6.283, 0); q.setFromEuler(e); v.set(x, heightAt(x, z), z); s.set(sc * (1 + r() * .4), sc, sc * (1 + r() * .4));
      im.setMatrixAt(i, m4.compose(v, q, s)); c.copy(tuftCols[Math.floor(r() * tuftCols.length)]).multiplyScalar(.92 + r() * .16); im.setColorAt(i, c);
    });
    im.castShadow = false; im.receiveShadow = true; im.userData.noFit = true; im.computeBoundingSphere(); root.add(im);
  });

  // ---- pebbles: two lump shapes, warm stone colours, ink rims (laptop), a contact blob each
  const pebMat = toonMat(0xffffff, { grain: { amount: .12, scale: 9 } });
  const STONE_HUES = [0xd6c0a0, 0xd4b0a6, 0xaab6c0, 0xb2b68e, 0xe6d8bc];   // warm tan, rose, grey-blue, mossy, cream
  const pebCols = STONE_HUES.map(h => new THREE.Color(h));
  const blobProto = blobShadow({ radius: .5, opacity: .42 });
  const blobs = new THREE.InstancedMesh(blobProto.geometry, blobProto.material, pebbles.length); blobs.renderOrder = 1; blobs.userData.noFit = true;
  [0, 1].forEach(gi => {
    const list = pebbles.filter((_, i) => i % 2 === gi), im = new THREE.InstancedMesh(lumpGeometry(11 + gi, 1, .35), pebMat, list.length);
    list.forEach(([x, z, sc], i) => {
      e.set(r() * 6.3, r() * 6.3, r() * 6.3); q.setFromEuler(e); const sy = sc * (.45 + r() * .3);
      v.set(x, heightAt(x, z) + sy * .35, z); s.set(sc * (.8 + r() * .5), sy, sc * (.8 + r() * .5));
      im.setMatrixAt(i, m4.compose(v, q, s)); c.copy(pebCols[Math.floor(r() * pebCols.length)]).multiplyScalar(.85 + r() * .2); im.setColorAt(i, c);
    });
    im.castShadow = false; im.receiveShadow = true; im.userData.noFit = true; im.computeBoundingSphere(); root.add(im);
    if (!cheap) inkOutline(im, { px: 1.6, maxWorld: .02 });
  });
  pebbles.forEach(([x, z, sc], i) => { blobs.setMatrixAt(i, m4.compose(v.set(x, heightAt(x, z) + .012, z), q.identity(), s.set(sc * 2.6, 1, sc * 2.6))); });
  blobs.computeBoundingSphere(); root.add(blobs);

  // ---- stepping stones: big flat stones in a band down the middle of the road, from the square's mouth out of town.
  // Sizes vary about 2x, each yawed and tipped a little so one edge lifts, hues from five families, gaps irregular;
  // the big ones get the ink line, the small ones don't.
  { const big = [], small = [];
    for (let x = -1.6; x < 12.5;) {
      const R = .2 + Math.pow(r(), .8) * .26, zc = roadZ(x) + (r() - .5) * .8;
      if (r() > .12) (R > .33 ? big : small).push([x, zc, R]);
      if (r() < .3) { const R2 = .16 + r() * .14, z2 = zc + (r() < .5 ? -1 : 1) * (R + R2 + .08 + r() * .15); small.push([x + (r() - .5) * .3, z2, R2]); }
      x += R * 2 + .12 + Math.pow(r(), 2) * .55;
    }
    const stMat = toonMat(0xffffff, { grain: { amount: .14, scale: 5 } });
    [[big, 21], [small, 22]].forEach(([list, seed]) => {
      if (!list.length) return;
      const im = new THREE.InstancedMesh(lumpGeometry(seed, 1, .28), stMat, list.length);
      list.forEach(([x, z, R], i) => {
        const tip = .05 + r() * .09, ta = r() * 6.283;
        e.set(Math.cos(ta) * tip, r() * 6.283, Math.sin(ta) * tip); q.setFromEuler(e);
        const sy = R * (.16 + r() * .08);
        v.set(x, heightAt(x, z) + sy * .25 + .01, z); s.set(R * (1 + r() * .35), sy, R * (.8 + r() * .25));
        im.setMatrixAt(i, m4.compose(v, q, s)); c.copy(pebCols[Math.floor(r() * pebCols.length)]).multiplyScalar(.9 + r() * .18); im.setColorAt(i, c);
      });
      im.castShadow = !cheap; im.receiveShadow = true; im.userData.noFit = true; im.computeBoundingSphere(); root.add(im);
      if (list === big || !cheap) inkOutline(im, list === big ? {} : { px: 1.6, maxWorld: .025 });
    });
  }

  // ---- a few rocks at the verge, one of them the hero boulder with a little one at its foot
  const props = new THREE.Group(); root.add(props);
  const rockMat = toonMat(0xb3b4b0, { grain: { amount: .14, scale: 3.2 } });
  for (const [x, side, off, sc, seed, ry] of [[3.4, 1, .5, .46, 1, .4], [4.15, 1, .22, .17, 6, 2.2], [9.5, -1, .55, .3, 2, 1.1], [15, 1, .9, .45, 3, 5.1],
    [21, -1, .3, .22, 4, 3.3], [-4.2, -1, 1.6, .36, 5, .8]]) {
    const z = onEdge(x, side, off), m = new THREE.Mesh(lumpGeometry(100 + seed, 1, .3), rockMat);
    m.scale.set(sc * 1.3, sc * .78, sc); m.rotation.set(.12 * Math.sin(seed), ry, .1 * Math.cos(seed * 2)); m.position.set(x, sc * .3, z); m.castShadow = m.receiveShadow = true;
    props.add(m); inkOutline(m);
    const b = blobShadow({ radius: sc * 1.6, opacity: .5 }); b.position.set(x, .012, z); props.add(b);
  }

  // ---- the hero: a lantern gate at the square's mouth. Two tall wooden posts on stone feet, peaked caps, a lantern
  // hanging from an arm on each, and a line of bunting swagged between them across the road. A child reads it at once:
  // this is the way in.
  const woodMat = toonMat(0x9a6438, { grain: { amount: .2, scale: 6 } }), capMat = toonMat(0xc0473a, { grain: { amount: .12, scale: 5 } });
  const footMat = toonMat(0xd8c8aa, { grain: { amount: .12, scale: 4 } }), ironMat = toonMat(0x4a3a30, { grain: false });
  const glowMat = toonMat(0xffd27a, { grain: false, emissive: new THREE.Color(0xffb640), emissiveIntensity: 1.1 });
  const GX = -2.1, gateTop = [];
  for (const side of [-1, 1]) {
    const z = roadZ(GX) + side * 3.9, g = new THREE.Group(); g.position.set(GX, 0, z); props.add(g);
    const parts = [
      [new THREE.CylinderGeometry(.3, .36, .38, 8).translate(0, .19, 0), footMat],              // stone foot
      [new THREE.BoxGeometry(.2, 2.5, .2).translate(0, 1.55, 0), woodMat],                     // post
      [new THREE.ConeGeometry(.22, .34, 4).rotateY(Math.PI / 4).translate(0, 2.97, 0), capMat], // peaked cap
      [new THREE.SphereGeometry(.07, 10, 8).translate(0, 3.17, 0), toonMat(PAL.yellow)],        // finial
      [new THREE.BoxGeometry(.6, .07, .07).translate(.32, 2.45, 0), woodMat],                  // arm, out toward the road
    ];
    for (const [geo, mat] of parts) { const m = new THREE.Mesh(geo, mat); m.castShadow = m.receiveShadow = true; g.add(m); inkOutline(m); }
    // the lantern: an iron hood and base, a warm glowing body, hung from the arm's end
    const lan = new THREE.Group(); lan.position.set(.56, 2.08, 0); g.add(lan);
    for (const [geo, mat] of [[new THREE.CylinderGeometry(.11, .11, .24, 6).translate(0, .14, 0), glowMat],
      [new THREE.ConeGeometry(.16, .12, 6).translate(0, .32, 0), ironMat], [new THREE.CylinderGeometry(.13, .1, .04, 6).translate(0, .02, 0), ironMat],
      [new THREE.CylinderGeometry(.01, .01, .3, 4).translate(0, .45, 0), ironMat]]) {
      const m = new THREE.Mesh(geo, mat); m.castShadow = m.receiveShadow = mat !== glowMat; lan.add(m); if (geo.parameters.height !== .3) inkOutline(m);
    }
    gateTop.push(new THREE.Vector3(GX, 2.72, z));
    const b = blobShadow({ radius: .6, opacity: .55 }); b.position.set(GX, .012, z); props.add(b);
  }
  // the bunting: a sagging rope and pennants in the market's colours, one geometry, both sides lit
  { const [a, b] = gateTop, N = 10, sag = .5, pts = [];
    for (let i = 0; i <= 24; i++) { const k = i / 24; pts.push(new THREE.Vector3().lerpVectors(a, b, k).add(new THREE.Vector3(0, -sag * 4 * k * (1 - k), 0))); }
    const curve = new THREE.CatmullRomCurve3(pts), rope = new THREE.Mesh(new THREE.TubeGeometry(curve, 40, .018, 5), toonMat(PAL.ink, { grain: false }));
    rope.castShadow = true; props.add(rope);
    const pos = [], col = [], hues = [PAL.red, PAL.yellow, PAL.blue, PAL.cream].map(h => new THREE.Color(h));
    for (let i = 0; i < N; i++) {
      const k0 = (i + .1) / N, k1 = (i + .9) / N, p0 = curve.getPoint(k0), p1 = curve.getPoint(k1), tipP = curve.getPoint((k0 + k1) / 2).add(new THREE.Vector3(.05, -.5, 0));
      const h = hues[i % hues.length];
      for (const p of [p0, p1, tipP]) { pos.push(p.x, p.y, p.z); col.push(h.r, h.g, h.b); }
    }
    const fg = new THREE.BufferGeometry(); fg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); fg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); fg.computeVertexNormals();
    const flags = new THREE.Mesh(fg, toonMat(0xffffff, { vertexColors: true, side: THREE.DoubleSide, grain: { amount: .1, scale: 8 } }));
    flags.castShadow = true; props.add(flags); inkOutline(flags, { px: 1.8 });
  }

  // signpost: a post and two pointing boards, one red, one blue
  { const x = 1.2, z = roadZ(1.2) - 3.1, g = new THREE.Group(); g.position.set(x, 0, z); g.scale.setScalar(1.12); props.add(g);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(.055, .07, 1.9, 8).translate(0, .95, 0), toonMat(PAL.wood, { grain: { amount: .2, scale: 6 } }));
    post.castShadow = post.receiveShadow = true; g.add(post); inkOutline(post);
    const arrow = new THREE.Shape(); arrow.moveTo(-.05, -.11); arrow.lineTo(.62, -.11); arrow.lineTo(.78, 0); arrow.lineTo(.62, .11); arrow.lineTo(-.05, .11); arrow.closePath();
    const ag = new THREE.ExtrudeGeometry(arrow, { depth: .035, bevelEnabled: false }).translate(0, 0, -.0175);
    for (const [y, ry, colr] of [[1.62, -.25, PAL.red], [1.34, 2.6, PAL.blue]]) {
      const b = new THREE.Mesh(ag, toonMat(colr)); b.position.y = y; b.rotation.y = ry; b.castShadow = b.receiveShadow = true; g.add(b); inkOutline(b);
    }
    const bl = blobShadow({ radius: .35, opacity: .55 }); bl.position.set(x, .012, z); props.add(bl);
  }

  // a warm rim from low behind the scene, so edges facing away from the sun still catch gold. No shadow; it only adds.
  const rim = new THREE.DirectionalLight(0xffb36a, .55); rim.position.set(-30, 6, -12); rim.target.position.set(0, 0, 0); root.add(rim, rim.target);

  const focusBox = new THREE.Box3(new THREE.Vector3(-21, 0, -9), new THREE.Vector3(26, 2.2, 13));
  return { root, ground, groundMat, focusBox, counts: { tufts: tufts.length, pebbles: pebbles.length } };
}

// ---------------------------------------------------------------------------------------------------------------
// Today's paper look, rebuilt for the left half from js/env.js (paper branch: vertex-colour Lambert grass, the flat
// sand road strip with soft alpha edges) and js/art/paper-square.js (the painted cobble canvas, its darker rim, the
// 3-step toon with a fixed-thickness ink hull), on the same layout.
const smooth01 = (a, b, x) => sstep(a, b, x);
function paperRoadTexture(sand) {   // as env.js: sand, a darker line along each edge, alpha edges; v = across 4.4 m
  const cv = document.createElement('canvas'); cv.width = 64; cv.height = 256; const cx = cv.getContext('2d');
  const col = new THREE.Color(sand); const [R, G, B] = [col.r, col.g, col.b].map(v => Math.round(Math.pow(v, 1 / 2.2) * 255));
  const img = cx.createImageData(64, 256), d = img.data;
  for (let y = 0; y < 256; y++) { const az = Math.abs((y / 256 - .5) * 4.4), line = Math.exp(-Math.pow((az - 1.55) / .07, 2)) * .22, a = 1 - smooth01(1.62, 1.78, az);
    for (let x = 0; x < 64; x++) { const i = (y * 64 + x) * 4; d[i] = R * (1 - line); d[i + 1] = G * (1 - line); d[i + 2] = B * (1 - line * .8); d[i + 3] = Math.round(255 * a); } }
  cx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.anisotropy = 8; return t;
}
function cobbleTex() {   // as paper-square.js
  const cv = document.createElement('canvas'); cv.width = cv.height = 512; const g = cv.getContext('2d'); const r = rng(3);
  g.fillStyle = '#cdb994'; g.fillRect(0, 0, 512, 512); const rh = 64;
  for (let j = 0; j < 8; j++) { const off = (j % 2) * 32; for (let i = -1; i < 9; i++) { const x = i * 64 + off + 3, y = j * rh + 3, w = 58, h = rh - 6, v = r();
    g.fillStyle = v < .33 ? '#ead9b8' : v < .66 ? '#e2cfab' : '#efe0c3'; g.beginPath(); g.roundRect(x, y, w, h, 14); g.fill();
    g.fillStyle = 'rgba(255,255,255,.28)'; g.beginPath(); g.roundRect(x + 6, y + 5, w - 22, 9, 5); g.fill(); } }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t;
}
function skyTex() {
  const cv = document.createElement('canvas'); cv.width = 4; cv.height = 256; const g = cv.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, 256);
  gr.addColorStop(0, '#5aa8ec'); gr.addColorStop(.55, '#a9dbf6'); gr.addColorStop(1, '#f6ecd0'); g.fillStyle = gr; g.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
}
export function buildCurrent(L) {
  L.background = skyTex(); L.fog = new THREE.Fog(0xe8eedf, 60, 3400);
  L.add(new THREE.HemisphereLight(0xfff4e2, 0x8aa868, 1.25));
  const sun = new THREE.DirectionalLight(0xfff0d6, 2.4); sun.position.set(-.4, .86, -.46).multiplyScalar(40); sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -.0003; sun.shadow.normalBias = .03;
  Object.assign(sun.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, near: 1, far: 120 }); L.add(sun, sun.target);

  // grass: the env.js paper palette in vertex colours, verge-lightened beside the road
  const geo = groundGeometry(), p = geo.attributes.position, cols = new Float32Array(p.count * 3), c = new THREE.Color();
  const base = new THREE.Color(0x8cc067), dry = new THREE.Color(0xa9cc72), dark = new THREE.Color(0x78ad58), verge = new THREE.Color(0xb7c97c), meadow = new THREE.Color(0x9bcb6f);
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i), pa = vnoise(x / 45 + 3, z / 45), pb = vnoise(x / 9 + 7, z / 9 + 2), ma = vnoise(x / 230 + 11, z / 230 + 5);
    c.copy(base).lerp(meadow, sstep(.45, .9, ma) * .85).lerp(dry, sstep(.45, .9, pa) * .5).lerp(dark, sstep(.5, 1, pb) * .35).lerp(verge, 1 - sstep(2.2, 5.5, Math.abs(roadAt(x, z).s)));
    c.multiplyScalar(.97 + .06 * pb); cols.set([c.r, c.g, c.b], i * 3); }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  const g = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true })); g.receiveShadow = true; L.add(g);
  const far = new THREE.Mesh(new THREE.PlaneGeometry(40000, 40000).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x93c06c })); far.position.y = -.6; L.add(far);

  // road ribbon along the same centre line, 4.4 m wide, the texture repeating every 8 m
  { const pos = [], uv = [], idx = []; let n = 0;
    for (let x = -2.5; x <= 220; x += .5) { const zd = roadZd(x), inv = 1 / Math.sqrt(1 + zd * zd), nx = -zd * inv, nz = inv, zc = roadZ(x);
      for (const k of [-1, 1]) { pos.push(x + nx * 2.2 * k, .025, zc + nz * 2.2 * k); uv.push(x / 8, k < 0 ? 0 : 1); }
      if (n) idx.push(2 * n - 2, 2 * n - 1, 2 * n, 2 * n - 1, 2 * n + 1, 2 * n); n++; }
    const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); rg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); rg.setIndex(idx); rg.computeVertexNormals();
    const road = new THREE.Mesh(rg, new THREE.MeshLambertMaterial({ map: paperRoadTexture(0xe9d09c), transparent: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    road.receiveShadow = true; road.renderOrder = 1; L.add(road); }

  // the square: painted cobble canvas on a rounded rect, a darker rim under it
  const rr = (x0, z0, x1, z1, r) => { const s = new THREE.Shape(); s.moveTo(x0 + r, z0); s.lineTo(x1 - r, z0); s.quadraticCurveTo(x1, z0, x1, z0 + r); s.lineTo(x1, z1 - r); s.quadraticCurveTo(x1, z1, x1 - r, z1); s.lineTo(x0 + r, z1); s.quadraticCurveTo(x0, z1, x0, z1 - r); s.lineTo(x0, z0 + r); s.quadraticCurveTo(x0, z0, x0 + r, z0); return s; };
  const flat = (shape, mat, y) => { const sg = new THREE.ShapeGeometry(shape, 12); sg.rotateX(Math.PI / 2); const pp = sg.attributes.position, u = sg.attributes.uv; for (let i = 0; i < u.count; i++) u.setXY(i, pp.getX(i) / 2.4, pp.getZ(i) / 2.4); const m = new THREE.Mesh(sg, mat); m.position.y = y; m.receiveShadow = true; return m; };
  L.add(flat(rr(SQ.x - SQ.hx - .25, SQ.z - SQ.hz - .25, SQ.x + SQ.hx + .25, SQ.z + SQ.hz + .25, SQ.r + .2), new THREE.MeshLambertMaterial({ color: 0xa9906a, side: THREE.DoubleSide }), .03));
  L.add(flat(rr(SQ.x - SQ.hx, SQ.z - SQ.hz, SQ.x + SQ.hx, SQ.z + SQ.hz, SQ.r), new THREE.MeshLambertMaterial({ map: cobbleTex(), side: THREE.DoubleSide }), .035));

  // the same props in today's 3-step toon with the fixed 3.5 cm ink hull
  const grad = (() => { const cv = document.createElement('canvas'); cv.width = 3; cv.height = 1; const g2 = cv.getContext('2d'); ['#8c8c96', '#d2d2d6', '#ffffff'].forEach((h, i) => { g2.fillStyle = h; g2.fillRect(i, 0, 1, 1); }); const t = new THREE.CanvasTexture(cv); t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; return t; })();
  const toon = color => new THREE.MeshToonMaterial({ color, gradientMap: grad });
  const inkM = new THREE.MeshBasicMaterial({ color: PAL.ink, side: THREE.BackSide });
  inkM.onBeforeCompile = sh => { sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', 'vec3 transformed = position + normal * .035;'); };
  const add = (geo, color, x, y, z, ry = 0, sc) => { const m = new THREE.Mesh(geo, toon(color)); m.position.set(x, y, z); m.rotation.y = ry; if (sc) m.scale.copy(sc); m.castShadow = m.receiveShadow = true; L.add(m);
    const h = new THREE.Mesh((() => { const hg = new THREE.BufferGeometry(); hg.setAttribute('position', geo.attributes.position); if (geo.index) hg.setIndex(geo.index); hg.computeVertexNormals(); return hg; })(), inkM); m.add(h); return m; };
  for (const [x, side, off, sc, seed] of [[3.2, 1, .35, .38, 1], [9.5, -1, .55, .3, 2], [15, 1, .9, .5, 3], [21, -1, .3, .26, 4], [-4.2, -1, 1.6, .34, 5]]) {
    const zd = roadZd(x), z = roadZ(x) + side * (roadHalf(x) + edgeWob(x, side) + off) * Math.sqrt(1 + zd * zd);
    add(lumpGeometry(100 + seed, 1, .3), 0xb9b2a6, x, sc * .3, z, seed * 1.7, new THREE.Vector3(sc * 1.3, sc * .75, sc));
  }
  for (const side of [-1, 1]) { const z = roadZ(-2.1) + side * 3.9; add(new THREE.CylinderGeometry(.17, .2, .62, 14).translate(0, .31, 0), 0xb9b2a6, -2.1, 0, z); }
  { const x = 1.2, z = roadZ(1.2) - 3.1; add(new THREE.CylinderGeometry(.055, .07, 1.9, 8).translate(0, .95, 0), PAL.wood, x, 0, z);
    const arrow = new THREE.Shape(); arrow.moveTo(-.05, -.11); arrow.lineTo(.62, -.11); arrow.lineTo(.78, 0); arrow.lineTo(.62, .11); arrow.lineTo(-.05, .11); arrow.closePath();
    const ag = new THREE.ExtrudeGeometry(arrow, { depth: .035, bevelEnabled: false }).translate(0, 0, -.0175);
    add(ag, PAL.red, x, 1.62, z, -.25); add(ag, PAL.blue, x, 1.34, z, 2.6); }
  return { sun };
}
