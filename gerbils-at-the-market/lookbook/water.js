// Lookbook: water. The town fountain and a little stream, in the storybook look (right), beside the fountain as the game
// draws it today (left, rebuilt from hub.js's paper path). CC0: every line written for this game.
//
// WHAT THE NEW WATER IS (all of it analytic: no render targets, no depth texture, no reflection pass)
//   Pools: MeshLambert, patched. The colour comes from the pool's own shape (distance to the stone rim and to the column),
//     so "depth" is a painted shallow-to-deep ramp, not a depth read. On top: a cream edge line where water meets stone
//     (wobbling, with a dashed lapping line inside it), ripple trains where water lands (a ring round the jet's crown in the
//     top bowl; one small ring per pouring spout in the basin), slow painted caustic squiggles in the shallows, and a glint:
//     ripple slopes that face the sun catch a gold-cream highlight (it reads from any side), plus sparkles and a sheen
//     when you look toward the sun. Sky reflection is a fresnel mix toward the mood's own sky colour (lbFogColor/zenith).
//     The sun's shadow on the water is honoured: the glint is scaled by how much direct light the pixel actually got.
//   Stream: the same idea on a ribbon (uv = metres along, 0..1 across): bank lines, a deep middle, foam lines drifting
//     with a parabolic flow (fast in the middle, slow at the banks), and pillows + V-wakes behind the rocks.
//   Jet and spouts: opaque toon tubes with bright streaks flowing along them; their ends crumble by noise (discard), so
//     there is no transparency to sort.
//   Droplets: one InstancedMesh per emitter, ballistic on the GPU (no per-frame CPU work), each drop a screen-facing
//     ellipse stretched along its own motion; trajectories re-roll every cycle from a hash, so the spray never loops.
//
//   Around it (each piece is one draw call, or one plus its ink): a mist quad with a rainbow over the crown, twinkling
//     sparkles on the wet rims, splash rings where the arcs land, a stone rill from the basin's lip to the river.
//
// THE SET is laid out in the default camera's frame (at(right, toward)); one map of (x, z) functions (streamUV, the rill,
// the bridge path, grassDensity) feeds the ground bake, the scatter and the props, so they agree. The field is grass.js's
// tufts, flowers and lawn colour; the trees and hedge are trees.js's and the gerbils gerbil.js's, loaded with a dynamic
// import so a sibling page mid-edit costs only those pieces (a console warning, a plain fallback tree), never the page.
//
// CHEAP PATH (touch, or ?cheap=1): the shader loses the caustics, the noise in the glint and one foam octave
//   (#define W_CHEAP), droplets drop to ~35%, tube and lathe segments roughly halve, bank rocks and sparkles thin out,
//   grass on a 20 cm grid (not 15) with 5 blades of 2 segments, a 512 ground bake (not 1024), a shorter grass fade.
//   Measured on ?hud at 1280x720: laptop ~270 calls / 1.0 M tris; cheap ~190 calls / 385 k tris.
//
// export buildNew(stage) -> Promise<{ update(dt, t), focus: Box3 }>   fills stage.scene (await it before stage.start())
// export buildOld(scene)  -> { update(dt, t) }               fills a plain scene with today's look
import { THREE, U, GLSL_COMMON, patchMaterial, toonMat, toonRamp, inkOutline, blobShadow, PAL, isTouch } from './common.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

const Q = new URLSearchParams(location.search);
export const CHEAP = Q.get('cheap') === '1' || (isTouch && Q.get('cheap') !== '0');

// ---------------------------------------------------------------------------------------------------------------
// The fountain's measurements, shared by both looks (the hub's basin and bowl, moved to the origin).
export const F = { basinR: 1.12, basinY: .43, bowlR: .53, bowlY: 1.22, spouts: 8, spoutA0: Math.PI / 8,
  lipR: .66, lipY: 1.255, spoutVh: .42, spoutVy: .25, g: 6, jetY0: 1.44, jetY1: 2.82 };
// where a spout's arc lands: y = lipY + vy t - g/2 t^2 = basinY
const tLand = (F.spoutVy + Math.sqrt(F.spoutVy ** 2 + 2 * F.g * (F.lipY - F.basinY))) / F.g;
F.landR = F.lipR + F.spoutVh * tLand;

// The layout lives in the default camera's frame (yaw 28 deg): RIGHT is screen-right on the ground, TOCAM points at the
// camera. at(right, toward) -> world xz.
const YAW = 28 * Math.PI / 180, RIGHT = [Math.cos(YAW), -Math.sin(YAW)], TOCAM = [Math.sin(YAW), Math.cos(YAW)];
const at = (r, v) => [RIGHT[0] * r + TOCAM[0] * v, RIGHT[1] * r + TOCAM[1] * v];
const camR = (x, z) => x * RIGHT[0] + z * RIGHT[1], camV = (x, z) => x * TOCAM[0] + z * TOCAM[1];
// The stream: crosses the foreground between the camera and the fountain, flowing left to right on screen, and bends back
// round the plaza at both sides, so it reads as one river wrapping the square rather than a stripe in front of it.
// centreline(u) = C + D u + N m(u); D = RIGHT, N = TOCAM. m < 0 bends away from the camera.
const STREAM = { u0: -34, u1: 34, w: 1.7, C: at(0, 4.35), D: RIGHT,
  m: u => -.05 * u * u / (1 + u * u / 90) + .16 * Math.sin(u * .62 + 1.3) };
const streamAt = u => new THREE.Vector3(STREAM.C[0] + STREAM.D[0] * u - STREAM.D[1] * STREAM.m(u), 0, STREAM.C[1] + STREAM.D[1] * u + STREAM.D[0] * STREAM.m(u));

const lin = h => new THREE.Color(h);
const WATER_INK = 0x24557a;   // water's own outline: the palette's ink would read as a twig

// ---------------------------------------------------------------------------------------------------------------
// Shared GLSL for the water: colours, one ripple train, the glint/sky finish.
const W_COMMON = /* glsl */`
uniform vec3 uWShallow, uWMid, uWDeep, uWFoam;
vec2 wGrad; float wFoam;
// a train of ripples travelling away from d = 0. Returns the crest line (0..1); dh = slope (signed, along +d)
float wRing(float d, float k, float sp, float decay, out float dh) {
  float ph = d * k - uTime * sp, env = exp(-max(d, 0.) * decay), f = fract(ph), aa = fwidth(ph) * 1.2;
  dh = cos(ph * 6.2832) * env;
  return (smoothstep(0., aa + .03, f) - smoothstep(.09, .09 + aa + .05, f)) * env;
}
// line of width w centred on x = 0, antialiased by its own footprint
float wLine(float x, float w) { float aa = fwidth(x) * 1.2; return 1. - smoothstep(w - aa, w + aa, abs(x)); }
// a contour line of a field at a constant width in pixels (so it never fattens where the field is flat)
float wLinePx(float x, float px) { float g = max(length(vec2(dFdx(x), dFdy(x))), 1e-6); return 1. - smoothstep(px - .6, px + .6, abs(x) / g); }
`;
// The finish, injected just before opaque_fragment in a Lambert program. Needs wGrad, wFoam set; vLbWorld (patch).
const W_FINISH = /* glsl */`
{ vec3 wV = normalize(cameraPosition - vLbWorld), wL = normalize(uSunDir);
  float wVis = 1.;
#if NUM_DIR_LIGHTS > 0
  { float nl = max(dot(normal, directionalLights[0].direction), 0.);
    vec3 ex = nl * directionalLights[0].color * diffuseColor.rgb * RECIPROCAL_PI;
    wVis = clamp(dot(reflectedLight.directDiffuse, vec3(1.)) / max(dot(ex, vec3(1.)), 1e-4), 0., 1.); }
#endif
  vec3 wN = normalize(vec3(-wGrad.x, 1., -wGrad.y));
  float face = dot(wN, wL) - wL.y;                                   // > 0 on ripple slopes that face the sun
  float hl = smoothstep(.035, .11, face);
  vec3 wR = reflect(-wV, wN);
  float rl = max(dot(wR, wL), 0.);
  float spark = smoothstep(.93, .97, rl) * .9 + pow(rl, 7.) * .22;
  vec3 sky = mix(lbFogColor(wR), uSkyZenith, smoothstep(.05, .7, wR.y));
  float fres = .12 + .55 * pow(1. - max(wV.y, 0.), 4.);
  outgoingLight = mix(outgoingLight, sky * (.75 + .25 * wVis), fres * (1. - wFoam * .8));
  outgoingLight += uSunColor * wVis * (hl * .42 + spark) * (1. - wFoam * .5);
  outgoingLight += diffuseColor.rgb * (.10 + .06 * uStars) + uWFoam * wFoam * (.06 + .15 * uStars);   // water glows a little; lines hold in shade and at night
}
`;

function waterColors(u) {
  u.uWShallow = { value: lin(0xa2e6d4) }; u.uWMid = { value: lin(0x5cc2d8) }; u.uWDeep = { value: lin(0x3a8cc2) };
  u.uWFoam = { value: lin(0xfdf6e2) };
}

// A pool: a flat disc of water inside a ring of stone, with a column (or nozzle) of radius r0 in the middle.
//   ring:   radius where the jet's crown lands (ripples both ways), 0 = none
//   spouts: count of pouring arcs landing at landR (ripple per arc), 0 = none
function poolMaterial({ R, r0, ring = 0, spouts = 0, landR = 0, a0 = 0, seed = 0 }) {
  const m = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const own = { uPR: { value: R }, uPR0: { value: r0 }, uRingR: { value: ring }, uSpN: { value: spouts }, uSpR: { value: landR },
    uSpA0: { value: a0 }, uSeed: { value: seed } };
  waterColors(own);
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, own);
    sh.vertexShader = 'varying vec3 vWC;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvWC = (modelMatrix * vec4(0., 0., 0., 1.)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', W_COMMON + POOL_GLSL + 'void main() {')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = poolColor(vLbWorld);')
      .replace('#include <opaque_fragment>', W_FINISH + '#include <opaque_fragment>');
    sh.fragmentShader = (CHEAP ? '#define W_CHEAP\n' : '') + sh.fragmentShader;
  };
  m.customProgramCacheKey = () => 'w-pool' + (CHEAP ? '-cheap' : '');
  return patchMaterial(m, { fog: true });
}
const POOL_GLSL = /* glsl */`
uniform float uPR, uPR0, uRingR, uSpN, uSpR, uSpA0, uSeed;
varying vec3 vWC;
vec3 poolColor(vec3 p) {
  vec2 q = p.xz - vWC.xz; float r = max(length(q), 1e-4), ang = atan(q.y, q.x); vec2 rd = q / r;
  float n1 = lbNoise(vec3(q * 2.6 + uSeed, uTime * .32));
  float dE = uPR - r, dC = r - uPR0, dM = min(dE, dC), span = (uPR - uPR0) * .5;
  float k = smoothstep(0., span * .9, dM);
  vec3 col = mix(uWShallow, uWMid, smoothstep(0., .5, k)); col = mix(col, uWDeep, smoothstep(.5, 1., k) * .8);
  float crest = 0., foam = 0., dh; vec2 g = vec2(0.);
  // the jet's crown lands on a ring: ripples run both ways from it
  if (uRingR > 0.) { float s = r - uRingR, d = abs(s) + (n1 - .5) * .03;
    crest = wRing(d, 11., .8, 11., dh); g += dh * sign(s) * rd * .55;
    foam = max(foam, wLine(s + (n1 - .5) * .05, .018) * .8); }
  // each spout's arc lands at a point: a ripple train round each (the two nearest, so there is no seam)
  if (uSpN > 0.) { float st = 6.2832 / uSpN, a = (ang - uSpA0) / st, i0 = floor(a);
    for (int j = 0; j < 2; j++) { float la = uSpA0 + (i0 + float(j)) * st; vec2 v = q - vec2(cos(la), sin(la)) * uSpR;
      float dl = max(length(v), 1e-4), d = dl - .055 + (n1 - .5) * .03;
      crest = max(crest, wRing(max(d, 0.), 15., .7, 10., dh)); g += dh * step(0., d) * v / dl * .45;
      foam = max(foam, 1. - smoothstep(-.01, .006 + fwidth(d), d)); } }
  // slow ambient swell, so the glint has something to catch between ripples
  float t = uTime;
  g += vec2(sin(p.x * 9. + t * 1.3 + p.z * 3.), cos(p.z * 8. - t * 1.1 + p.x * 2.)) * .05;
#ifndef W_CHEAP
  g += (vec2(lbNoise(vec3(p.xz * 7., t * .6)), lbNoise(vec3(p.zx * 7. + 3.1, t * .6))) - .5) * .32;
  // painted caustic squiggles: one contour of drifting noise, strongest in the shallows
  float c = lbNoise(vec3(q * 4.2 + uSeed * 3., t * .22));
  col = mix(col, uWShallow * 1.2, wLinePx(c - .5, .9) * .22 * (1. - k * .6));
#endif
  // the edge where water meets stone: a bright wobbling line, a darker sliver inside it, a dashed lapping line
  float wE = .03 + .010 * sin(ang * 7. + t * 1.3) + (n1 - .5) * .018;
  float edge = 1. - smoothstep(wE - fwidth(dE), wE + fwidth(dE), dE);
  col *= 1. - .2 * (1. - smoothstep(wE, wE + .05, dE));
  float lapD = .07 + .022 * sin(t * 1.05 + ang * 3.);
  float lap = wLine(dE - lapD, .006) * smoothstep(.15, .55, .5 + .5 * sin(ang * 15. + t * .6 + n1 * 5.));
  if (uPR0 > 0.) { float wC = .018 + .008 * sin(ang * 5. - t * 1.7);
    edge = max(edge, 1. - smoothstep(wC - fwidth(dC), wC + fwidth(dC), dC)); col *= 1. - .15 * (1. - smoothstep(wC, wC + .04, dC)); }
  wFoam = clamp(max(max(edge, crest * .9), max(lap * .65, foam)), 0., 1.);
  wGrad = g;
  return mix(col, uWFoam, wFoam);
}
`;

// The stream's surface. Geometry carries uv (x = metres along, y = 0..1 across) and aTan (world xz of the flow).
function streamMaterial(rocks, { w = STREAM.w, flow = .85, key = 'w-stream' } = {}) {
  const m = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const own = { uSW: { value: w }, uFlow: { value: flow }, uRock: { value: rocks.map(r => new THREE.Vector4(r.a, r.s, r.r, 0)) } };
  waterColors(own);
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, own);
    sh.vertexShader = 'attribute vec2 aTan; varying vec2 vWF; varying vec2 vWT;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvWF = uv; vWT = aTan;');
    sh.fragmentShader = (CHEAP ? '#define W_CHEAP\n' : '') + sh.fragmentShader
      .replace('void main() {', W_COMMON + STREAM_GLSL.replaceAll('NROCK', String(rocks.length)) + 'void main() {')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = streamColor(vLbWorld);')
      .replace('#include <opaque_fragment>', W_FINISH + '#include <opaque_fragment>');
  };
  m.customProgramCacheKey = () => key + rocks.length + (CHEAP ? '-cheap' : '');
  return patchMaterial(m, { fog: true });
}
const STREAM_GLSL = /* glsl */`
uniform float uSW, uFlow; uniform vec4 uRock[NROCK];
varying vec2 vWF; varying vec2 vWT;
vec3 streamColor(vec3 p) {
  float a = vWF.x, s = vWF.y * 2. - 1., as = abs(s), t = uTime;
  float dB = (1. - as) * uSW * .5;                                     // metres from the nearer bank
  float nb = lbNoise(vec3(a * 1.7, s * 2., 4.2));
  float k = smoothstep(.0, uSW * .42, dB + (nb - .5) * .12);
  vec3 col = mix(uWShallow, uWMid, smoothstep(0., .55, k)); col = mix(col, uWDeep, smoothstep(.55, 1., k) * .75);
  col = mix(col, vec3(.80, .78, .52), (1. - smoothstep(.02, .22, dB + (nb - .5) * .08)) * .55);   // sand showing through the shallows
  float spd = uFlow * (1. - .6 * s * s), fa = a - t * spd;
  // foam lines: contours of noise stretched along the flow, carried by it
  float n = lbNoise(vec3(fa * .75, s * 6.5, 1.7));
  float near = 1. - smoothstep(6., 22., length(p - cameraPosition));
  float lines = wLinePx(n - .64, 1. + near) * smoothstep(.0, .25, dB) * smoothstep(.5, .6, lbNoise(vec3(fa * .3, s * 2., 8.)) + .25);
#ifndef W_CHEAP
  float n2 = lbNoise(vec3(fa * 1.6 + 5., s * 12., 3.1));
  lines = max(lines, wLinePx(n2 - .6, .7 + near * .8) * .6 * smoothstep(.05, .3, dB));
#endif
  // rocks: a foam pillow round each, a V of wake lines behind it, a little churn between
  float foam = 0.;
  for (int i = 0; i < NROCK; i++) { vec4 rk = uRock[i];
    float dx = a - rk.x, dy = (s - rk.y) * uSW * .5, d = length(vec2(dx, dy)) - rk.z;
    float wob = lbNoise(vec3(dx * 6. - t * 2., dy * 6., float(i)));
    foam = max(foam, 1. - smoothstep(.0, .035 + fwidth(d), d - .03 * wob));
    if (dx > 0.) { float spread = rk.z * .75 + dx * .2, fade = exp(-dx * .55);
      float streak = smoothstep(.35, .6, lbNoise(vec3((dx - t * spd) * 2.2, dy * 5., float(i) + 9.)));
      foam = max(foam, wLine(abs(dy) - spread, .016 + .01 * wob) * fade * (.55 + .45 * streak));
      foam = max(foam, step(abs(dy), spread * .7) * smoothstep(.62, .7, wob) * fade * .8); } }
  // the banks: a bright line, with a soft darker band just inside it
  float bw = .035 + .015 * sin(a * 2.3 + t * 1.1) + (nb - .5) * .03;
  float edge = 1. - smoothstep(bw - fwidth(dB), bw + fwidth(dB), dB);
  col *= 1. - .22 * (1. - smoothstep(bw, bw + .09, dB));
  float lap = wLine(dB - (.11 + .03 * sin(t * 1.3 + a * 1.7)), .007) * smoothstep(.3, .7, .5 + .5 * sin(a * 6. - t * spd * 3.));
  wFoam = clamp(max(max(edge, foam), max(lines * .85, lap * .6)), 0., 1.);
  // slope for the glint: small waves carried by the flow, rotated into world xz
  float ga = sin(fa * 9. + s * 4.) * .09 + sin(fa * 4.3 - s * 7.) * .06;
  float gs = cos(fa * 6. + s * 11. + t) * .07;
#ifndef W_CHEAP
  ga += (lbNoise(vec3(fa * 5., s * 6., t * .5)) - .5) * .3;
#endif
  vec2 tn = normalize(vWT), pp = vec2(tn.y, -tn.x);
  wGrad = tn * ga + pp * gs;
  return mix(col, uWFoam, wFoam);
}
`;

// Moving water: an opaque toon tube with bright streaks flowing along uv.x; its far end crumbles away by noise.
function flowMaterial({ speed = 2.2, crumble = .82, dir = 1, bright = 0 } = {}) {
  const m = toonMat(0xffffff, { grain: false, ramp: toonRamp({ levels: [.62, .86, 1], edges: [.36, .6], soft: .04 }) });
  const own = { uFlowSp: { value: speed * dir }, uCrumble: { value: crumble }, uBright: { value: bright } };
  waterColors(own);
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    prev(sh, r); Object.assign(sh.uniforms, own);
    sh.vertexShader = 'varying vec2 vWF;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvWF = uv;');
    sh.fragmentShader = sh.fragmentShader.replace('void main() {', `
uniform vec3 uWShallow, uWMid, uWDeep, uWFoam; uniform float uFlowSp, uCrumble, uBright; varying vec2 vWF;
void main() {`).replace('#include <color_fragment>', `#include <color_fragment>
{ float u = vWF.x, v = vWF.y * 6.2832; vec2 ring = vec2(cos(v), sin(v));
  float n = lbNoise(vec3(u * 3. - uTime * uFlowSp, ring * 2.4)), n2 = lbNoise(vec3(u * 9. - uTime * uFlowSp * 2.3, ring * 3.6 + 5.));
  if (u > uCrumble && n2 + (u - uCrumble) / (1. - uCrumble) * .9 > 1.05) discard;
  float st = smoothstep(.6, .66, n) * .85 + smoothstep(.66, .72, n2) * .55;
  diffuseColor.rgb = mix(mix(uWShallow, uWMid, .3), uWFoam, clamp(st * .8 + smoothstep(uCrumble - .2, 1., u) * .4 + uBright, 0., 1.)); }`)
      .replace('#include <opaque_fragment>', `{ vec3 V = normalize(vViewPosition); float rim = pow(1. - abs(dot(normalize(normal), V)), 2.);
  outgoingLight = mix(outgoingLight, mix(uWShallow, uWFoam, .5) * (.7 + .3 * uSunColor), rim * .6) + diffuseColor.rgb * (.14 + uBright * .25); }
#include <opaque_fragment>`);
  };
  const pk = m.customProgramCacheKey; m.customProgramCacheKey = () => pk() + '|w-flow';
  return m;
}

// Droplets: ballistic on the GPU. Per instance: start, velocity, (phase, pause, radius, seed). Lands at uFloor.
function dropMesh(drops, floorY) {
  const n = drops.length, quad = new THREE.InstancedBufferGeometry();
  quad.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-.5, -.5, 0, .5, -.5, 0, .5, .5, 0, -.5, .5, 0]), 3));
  quad.setIndex([0, 1, 2, 0, 2, 3]);
  const P0 = new Float32Array(n * 3), V0 = new Float32Array(n * 3), S = new Float32Array(n * 4);
  drops.forEach((d, i) => { P0.set(d.p, i * 3); V0.set(d.v, i * 3); S.set(d.s, i * 4); });
  quad.setAttribute('aP0', new THREE.InstancedBufferAttribute(P0, 3)); quad.setAttribute('aV', new THREE.InstancedBufferAttribute(V0, 3));
  quad.setAttribute('aS', new THREE.InstancedBufferAttribute(S, 4)); quad.instanceCount = n;
  const own = { uG: { value: F.g }, uFloor: { value: floorY }, uAmb: { value: new THREE.Color(.5, .5, .5) } };
  waterColors(own);
  const mat = new THREE.ShaderMaterial({ uniforms: { ...U, ...own },
    vertexShader: GLSL_COMMON + /* glsl */`
attribute vec3 aP0, aV; attribute vec4 aS; uniform float uG, uFloor;
varying vec2 vQ; varying vec3 vW; varying float vLife;
void main() {
  float vy0 = aV.y, T0 = (vy0 + sqrt(vy0 * vy0 + 2. * uG * max(aP0.y - uFloor, 0.))) / uG;
  float per = T0 + aS.y, c = uTime / per + aS.x, cyc = floor(c), lt = fract(c) * per;
  float j = lbHash(vec3(cyc, aS.w * 97.3, aS.x * 31.1)), j2 = lbHash(vec3(cyc + 7.1, aS.w * 13.7, 2.));
  float ra = (j - .5) * 1.1, ca = cos(ra), sa = sin(ra);
  vec3 v = vec3(ca * aV.x - sa * aV.z, aV.y * (.85 + .3 * j2), sa * aV.x + ca * aV.z) * vec3(.8 + .4 * j2, 1., .8 + .4 * j2);
  float T = (v.y + sqrt(v.y * v.y + 2. * uG * max(aP0.y - uFloor, 0.))) / uG;
  vec3 p = aP0 + v * lt + vec3(0., -.5 * uG * lt * lt, 0.), vel = v + vec3(0., -uG * lt, 0.);
  vW = p; vLife = lt / T;
  vec4 cp = projectionMatrix * viewMatrix * vec4(p, 1.), cv = projectionMatrix * viewMatrix * vec4(p + vel * .045, 1.);
  vec2 dir = (cv.xy / cv.w - cp.xy / cp.w) * uRes * .5; float len = length(dir);
  vec2 ax = len > 1e-3 ? dir / len : vec2(1., 0.), ay = vec2(-ax.y, ax.x);
  float rad = max(aS.z * uRes.y * projectionMatrix[1][1] * .5 / cp.w, 1.1) * (1. - .35 * smoothstep(.75, 1., vLife));
  vec2 off = ax * position.x * (rad * 2. + min(len, rad * 3.)) + ay * position.y * rad * 2.;
  cp.xy += off * 2. / uRes * cp.w;
  vQ = position.xy * 2.;
  gl_Position = lt < T ? cp : vec4(2., 2., 2., 1.);
}`,
    fragmentShader: GLSL_COMMON + /* glsl */`
uniform vec3 uWShallow, uWMid, uWDeep, uWFoam, uAmb; varying vec2 vQ; varying vec3 vW; varying float vLife;
void main() {
  float r = length(vQ); if (r > 1.) discard;
  float hi = smoothstep(.55, .2, length(vQ - vec2(-.25, .3)));
  vec3 c = mix(mix(uWShallow, uWFoam, .45), uWFoam, hi) * (uAmb * 1.15 + uSunColor * .5) + uWShallow * .12;
  c = mix(c, mix(uWMid, uWShallow, .5) * uAmb, smoothstep(.65, 1., r) * .5);
  vec3 lbV = vW - cameraPosition; float lbD = max(length(lbV), 1e-4);
  float lbF = 1. - exp(-pow(uFogDensity * lbD, uFogExp));
  gl_FragColor = vec4(mix(c, lbFogColor(lbV / lbD), lbF), 1.);
}` });
  const mesh = new THREE.Mesh(quad, mat); mesh.frustumCulled = false; mesh.userData.noFit = true;
  mesh.userData.amb = own.uAmb;
  return mesh;
}

// ---------------------------------------------------------------------------------------------------------------
// geometry helpers
const lathe = (pts, seg) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg);
function rand(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function rockGeo(seed, detail = 1, moss = 0) {
  const g = new THREE.IcosahedronGeometry(1, detail), p = g.attributes.position, r = rand(seed), v = new THREE.Vector3();
  const k = [r() * 6, r() * 6, r() * 6];
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const n = 1 + .16 * Math.sin(v.x * 3 + k[0]) * Math.sin(v.y * 3 + k[1]) + .1 * Math.sin(v.z * 4 + k[2]);
    v.multiplyScalar(n); v.y = v.y > 0 ? v.y * .62 : v.y * .35; p.setXYZ(i, v.x, v.y, v.z); }
  const m = mergeVertices(g); m.computeVertexNormals();
  // vertex colour: a lighter top, moss creeping over it when asked (the instance or material colour multiplies it)
  const n = m.attributes.normal, mp = m.attributes.position, col = new Float32Array(n.count * 3);
  for (let i = 0; i < n.count; i++) { const up = n.getY(i), w = Math.sin(mp.getX(i) * 7 + k[0]) * Math.sin(mp.getZ(i) * 6 + k[1]) * .25;
    const mk = moss * Math.min(1, Math.max(0, (up + w - .3) / .35)), lt = .92 + .12 * Math.max(up, 0);
    col.set([lt * (1 - mk) + .62 * mk, lt * (1 - mk) + .86 * mk, lt * (1 - mk) + .42 * mk], i * 3); }
  m.setAttribute('color', new THREE.BufferAttribute(col, 3)); return m;
}

// The stream ribbon (and the wider damp bank under it), sampled along z.
function streamGeometry(wide, segs) {
  const pos = [], uv = [], tan = [], idx = [], across = 6, P = [], L = [0];
  for (let i = 0; i <= segs; i++) { P.push(streamAt(STREAM.u0 + (STREAM.u1 - STREAM.u0) * i / segs)); if (i) L.push(L[i - 1] + P[i].distanceTo(P[i - 1])); }
  for (let i = 0; i <= segs; i++) {
    const a = P[Math.max(i - 1, 0)], b = P[Math.min(i + 1, segs)], t = b.clone().sub(a).normalize(), side = new THREE.Vector3(t.z, 0, -t.x);
    const w = STREAM.w + wide + (wide ? .18 * Math.sin(i * .37) + .1 * Math.sin(i * 1.3) : 0);
    for (let j = 0; j <= across; j++) { const s = j / across * 2 - 1; const q = P[i].clone().addScaledVector(side, s * w / 2);
      pos.push(q.x, 0, q.z); uv.push(L[i], j / across); tan.push(t.x, t.z); }
  }
  for (let i = 0; i < segs; i++) for (let j = 0; j < across; j++) { const a = i * (across + 1) + j, b = a + across + 1; idx.push(a, a + 1, b, b, a + 1, b + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aTan', new THREE.Float32BufferAttribute(tan, 2)); g.setIndex(idx); g.computeVertexNormals();
  // flow runs +z (toward the camera); winding gives normals down for this side order, so flip if needed
  if (g.attributes.normal.getY(0) < 0) { g.index.array.reverse(); g.computeVertexNormals(); }
  return { g, P, L };
}
// a point on the stream from (metres along, s across -1..1)
function streamPoint(P, L, a, s) {
  let i = 1; while (i < L.length - 1 && L[i] < a) i++;
  const k = (a - L[i - 1]) / (L[i] - L[i - 1]), p = P[i - 1].clone().lerp(P[i], k), t = P[i].clone().sub(P[i - 1]).normalize();
  return p.addScaledVector(new THREE.Vector3(t.z, 0, -t.x), s * STREAM.w / 2);
}
const alongAtU = (L, u) => { const f = (u - STREAM.u0) / (STREAM.u1 - STREAM.u0) * (L.length - 1), i = Math.min(Math.floor(f), L.length - 2); return L[i] + (f - i) * (L[i + 1] - L[i]); };

// The stone shapes (new look).
const SEG = CHEAP ? 40 : 64;
const BASIN = [[0, 0], [1.31, 0], [1.37, .05], [1.36, .30], [1.43, .36], [1.47, .43], [1.45, .50], [1.38, .54], [1.24, .545], [1.15, .52], [1.12, .47], [1.12, .12], [0, .12]];
const COLUMN = [[.001, 0], [.27, 0], [.27, .06], [.21, .1], [.17, .2], [.15, .45], [.16, .72], [.2, .86], [.21, .92], [.001, .92]];
const BOWL = [[.001, 1.0], [.17, 1.0], [.3, 1.05], [.5, 1.11], [.63, 1.18], [.69, 1.235], [.68, 1.265], [.62, 1.275], [.55, 1.26], [.53, 1.23], [.53, 1.17], [.001, 1.17]];
const NOZZLE = [[.001, 1.17], [.075, 1.17], [.06, 1.26], [.055, 1.33], [.09, 1.36], [.1, 1.4], [.07, 1.44], [.001, 1.44]];

// ---------------------------------------------------------------------------------------------------------------
// Deterministic hash and value noise, the same as grass.js's, so the field here scatters the way the lawn there does.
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
// The set's layout, as functions of world (x, z), so the ground bake, the scatter and the props all read one map.
const PR = 2.7;                                   // the plaza's radius (to the curb's inside)
const mSd = u => (STREAM.m(u + .01) - STREAM.m(u - .01)) / .02;
// u along the stream and the signed distance from its centreline (+ toward the camera). First-order; the bend is gentle.
function streamUV(x, z) {
  const dx = x - STREAM.C[0], dz = z - STREAM.C[1], u = camR(dx, dz), v = camV(dx, dz);
  return { u, d: (v - STREAM.m(u)) / Math.hypot(1, mSd(u)) };
}
const sandW = u => .32 + .22 * vnoise(u * .7, 1.3, 211);    // the sandy margin past the water's edge, varying along
const BRIDGE_U = -2.8, STEPS_U = 3.7;
// The rill: a stone channel from the basin's front-right lip straight down to the river.
const RILL = (() => {
  const dir = [.45, .893], wd = at(dir[0], dir[1]), len = Math.hypot(...wd); wd[0] /= len; wd[1] /= len;
  const p0 = [wd[0] * 1.5, wd[1] * 1.5]; let t = 1.5;
  while (t < 8 && streamUV(wd[0] * t, wd[1] * t).d < -STREAM.w / 2 + .12) t += .02;
  return { dir: wd, t0: 1.5, t1: t, p0, p1: [wd[0] * t, wd[1] * t], w: .36, ang: Math.atan2(wd[1], wd[0]) };
})();
function segDist(x, z, a, b) {
  const vx = b[0] - a[0], vz = b[1] - a[1], k = clamp01(((x - a[0]) * vx + (z - a[1]) * vz) / (vx * vx + vz * vz));
  return Math.hypot(x - a[0] - vx * k, z - a[1] - vz * k);
}
const rillDist = (x, z) => segDist(x, z, RILL.p0, RILL.p1);
// The footbridge sits across the stream at BRIDGE_U; its axis is the stream's normal there. The sand path runs from the
// plaza to its far end, and on from its near end toward the viewer.
const BRIDGE = (() => {
  const c = streamAt(BRIDGE_U), d = streamAt(BRIDGE_U + .05).sub(streamAt(BRIDGE_U - .05)).normalize();
  const ax = [-d.z, d.x];                                 // across the stream; flip so it points at the camera
  if (ax[0] * TOCAM[0] + ax[1] * TOCAM[1] < 0) { ax[0] *= -1; ax[1] *= -1; }
  const half = STREAM.w / 2 + .62;
  const far = [c.x - ax[0] * half, c.z - ax[1] * half], near = [c.x + ax[0] * half, c.z + ax[1] * half];
  const pl = Math.hypot(...far), edge = [far[0] / pl * (PR + .1), far[1] / pl * (PR + .1)];
  return { c: [c.x, c.z], ax, half, far, near, edge, ang: Math.atan2(ax[0], ax[1]),
    path: [[edge, far], [near, [near[0] + ax[0] * 4, near[1] + ax[1] * 4]]] };
})();
const pathDist = (x, z) => Math.min(...BRIDGE.path.map(([a, b]) => segDist(x, z, a, b)));
// Where the little props and a gerbil stand on the near bank by the stepping stones: kept clear of tall grass and flowers.
const SPOT = { bucket: at(STEPS_U - .5, 2.45), gerbil: at(STEPS_U - 1.05, 2.5) };
const nearSpot = (x, z, pad = .45) => Object.values(SPOT).some(([sx, sz]) => Math.hypot(x - sx, z - sz) < pad);
const PATH_W = .5;

// The lawn's colour field (grass.js's lawnTone, the same three greens and a sun-dried one), sRGB 0..1.
const C_LUSH = [.50, .74, .34], C_DEEP = [.33, .58, .29], C_DRY = [.68, .75, .36], C_CLOVER = [.40, .68, .36];
function lawnTone(x, z, out = [0, 0, 0]) {
  const big = fbm(x * .11 + 3, z * .11, 5), mid = fbm(x * .45, z * .45 + 9, 9, 2), dry = fbm(x * .07 - 7, z * .07, 13, 2);
  for (let k = 0; k < 3; k++) {
    let c = mix(C_LUSH[k], C_DEEP[k], sstep(.55, .25, big));
    c = mix(c, C_CLOVER[k], sstep(.55, .75, mid) * .6);
    out[k] = mix(c, C_DRY[k], sstep(.52, .72, dry) * .75);
  }
  return out;
}
// How much grass grows here, 0..1 (the scatter's rule, and the ground's "blades here" alpha).
function grassDensity(x, z) {
  const r = Math.hypot(x, z); if (r < PR + .24) return 0;
  const { u, d } = streamUV(x, z), ad = Math.abs(d), edge = ad - STREAM.w / 2 - sandW(u);
  if (edge < 0) return 0;
  const pd = pathDist(x, z) - PATH_W; if (pd < 0) return 0;
  if (rillDist(x, z) < RILL.w / 2 + .14 || nearSpot(x, z, .3)) return 0;
  let g = .72 + .28 * (fbm(x * .3, z * .3, 21, 2) - .5) * 2;
  g += .55 * sstep(.8, .0, edge) + .35 * sstep(.6, 0, r - PR - .24) + .3 * sstep(.3, 0, pd);
  return clamp01(g);
}
function grassHeight(x, z) {
  const { u, d } = streamUV(x, z), edge = Math.abs(d) - STREAM.w / 2 - sandW(u);
  return .85 + .45 * fbm(x * .5, z * .5, 31, 2) + .8 * sstep(.9, .05, edge) + .25 * sstep(.5, 0, Math.hypot(x, z) - PR - .24);
}

// The hashed-grid scatter (grass.js's): one candidate per cell, kept under the density; shuffled so a prefix thins evenly.
function scatter({ x0, x1, z0, z1, cell, salt, density, keep = () => true }) {
  const out = [];
  for (let j = Math.floor(z0 / cell); j < z1 / cell; j++) for (let i = Math.floor(x0 / cell); i < x1 / cell; i++) {
    const x = (i + h2(i, j, salt)) * cell, z = (j + h2(i, j, salt + 1)) * cell;
    if (!keep(x, z)) continue;
    const d = density(x, z); if (d <= 0 || h2(i, j, salt + 2) >= d) continue;
    out.push({ x, z, r: h2(i, j, salt + 3), r2: h2(i, j, salt + 4), r3: h2(i, j, salt + 5), order: h2(i, j, salt + 6) });
  }
  return out.sort((a, b) => a.order - b.order);
}
// The part of the world the default view sees (with margin), in the camera's frame.
const inView = (x, z) => { const r = camR(x, z), v = camV(x, z); return v < 10.5 && v > -16 && Math.abs(r) < 9 + Math.max(0, 6 - v) * .9 + (6 - v) * .35; };

// ---------------------------------------------------------------------------------------------------------------
// Grass, flowers and reeds: grass.js's tuft and flower geometry and its foliage material, so this field is the family's.
function tuftGeometry({ blades, segs, salt = 1, hMin = .15, hVar = .15, wMin = .02, wVar = .012, tipK = 1 }) {
  const pos = [], nrm = [], colr = [], idx = [];
  for (let b = 0; b < blades; b++) {
    const r = k => h2(b, k, salt);
    const th = (b + r(1) * .8) / blades * Math.PI * 2, off = .015 + r(2) * .045;
    const bx = Math.cos(th) * off, bz = Math.sin(th) * off;
    const h = hMin + r(3) * hVar, lean = (.25 + r(4) * .55) * h * tipK, w = wMin + r(5) * wVar;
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
// Reeds: a tall tuft plus cattail heads (brown capsules on bare stems). Vertex colour carries the head's brown.
function reedGeometry({ blades = 7, heads = 2, salt = 5 } = {}) {
  const blade = tuftGeometry({ blades, segs: 3, salt, hMin: .55, hVar: .45, wMin: .016, wVar: .01, tipK: .45 }), bc = blade.attributes.color;
  for (let i = 0; i < bc.count; i++) bc.setXYZ(i, bc.getX(i) * .5, bc.getY(i) * .72, bc.getZ(i) * .34);
  const parts = [blade];
  for (let k = 0; k < heads; k++) {
    const a = h2(k, 1, salt + 9) * 6.28, o = .03 + h2(k, 2, salt + 9) * .03, H = .78 + h2(k, 3, salt + 9) * .32, x = Math.cos(a) * o, z = Math.sin(a) * o;
    const stem = new THREE.CylinderGeometry(.006, .008, H + .1, 4, 1, true); stem.translate(x, (H + .1) / 2, z);
    const head = new THREE.CapsuleGeometry(.024, .12, 3, 6); head.translate(x, H - .02, z);
    for (const [g, c] of [[stem, [.55, .72, .40]], [head, [.52, .33, .19]]]) {
      g.deleteAttribute('uv'); const n = g.attributes.position.count, a3 = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) a3.set(c, i * 3); g.setAttribute('color', new THREE.BufferAttribute(a3, 3)); parts.push(g.index ? g.toNonIndexed() : g);
    }
  }
  return mergeGeometries(parts.map(g => g.index ? g.toNonIndexed() : g));
}
function flowerGeometry({ petals = 5, ring = 6 } = {}) {
  const pos = [], colr = [], kind = [], idx = [], nrm = [];
  const v = (x, y, z, c, k, n = [0, 1, 0]) => { pos.push(x, y, z); colr.push(...c); kind.push(k); nrm.push(...n); return pos.length / 3 - 1; };
  const H = .26, sw = .008, green = [.27, .56, .2];
  for (const [ax, az] of [[1, 0], [0, 1]]) { const a = v(-ax * sw, 0, -az * sw, green, 0), b = v(ax * sw, 0, az * sw, green, 0), c = v(-ax * sw * .7, H, -az * sw * .7, green, 0), d = v(ax * sw * .7, H, az * sw * .7, green, 0); idx.push(a, b, c, b, d, c); }
  { const a = v(0, .05, 0, green, 0), b = v(.07, .1, .02, green, 0), c = v(.02, .08, .03, green, 0), d = v(.05, .13, -.01, green, 0); idx.push(a, c, b, a, b, d); }
  const R = .055, eye = v(0, H + .006, 0, [1, .78, .22], 2), eyeRing = [];
  for (let i = 0; i < ring; i++) { const a = i / ring * Math.PI * 2; eyeRing.push(v(Math.cos(a) * .016, H + .004, Math.sin(a) * .016, [.95, .62, .15], 2)); }
  for (let i = 0; i < ring; i++) idx.push(eye, eyeRing[(i + 1) % ring], eyeRing[i]);
  for (let p = 0; p < petals; p++) {
    const a0 = p / petals * Math.PI * 2, steps = 5, c0 = v(Math.cos(a0) * .012, H, Math.sin(a0) * .012, [.82, .82, .82], 1), rim = [];
    for (let s = 0; s <= steps; s++) { const a = a0 + (s / steps - .5) * 1.1, rr = R * (.8 + .2 * Math.sin(s / steps * Math.PI));
      rim.push(v(Math.cos(a) * rr, H + .012 * Math.sin(s / steps * Math.PI), Math.sin(a) * rr, [1.06, 1.06, 1.06], 1)); }
    for (let s = 0; s < steps; s++) idx.push(c0, rim[s + 1], rim[s]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3)); g.setAttribute('aKind', new THREE.Float32BufferAttribute(kind, 1));
  g.setIndex(idx); return g;
}
const FOLIAGE_VERT = /* glsl */`
{ vec3 fgB = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.)).xyz;
  float fgD = distance(fgB, cameraPosition);
  float fgKeep = smoothstep(uFadeFar, uFadeNear, fgD);
  float fgRank = lbHash(fgB * 13.1 + 4.7);
  transformed *= clamp((fgKeep * 1.08 - fgRank) * 7., 0., 1.);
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
  vColor.rgb = aKind > .5 && aKind < 1.5 ? color.rgb * instanceColor.rgb : color.rgb;
#endif`);
    sh.vertexShader = v;
    sh.fragmentShader = head + sh.fragmentShader
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n  normal = normalize(vNormal);')
      .replace('#include <color_fragment>', '#include <color_fragment>\n  diffuseColor.rgb *= 1. + (vFgGust - .45) * uGustTint * vFgH;');
  };
  m.customProgramCacheKey = () => 'wfoliage' + (flower ? 'F' : '');
  return patchMaterial(m, { grain: { amount: .06, scale: 3, ramp: .05 }, wind, fog: true });
}

// ---------------------------------------------------------------------------------------------------------------
// The ground: one baked texture (lawn tones, the sandy banks, the path, contact shade) on a plane, the plain lawn
// colour beyond. Alpha holds "blades grow here": the shader darkens it under near grass, as in grass.js.
const GROUND = 56, GROUND_C = at(0, -1), EDGE = [.40, .62, .30];
function groundTexture(size) {
  const data = new Uint8Array(size * size * 4), lt = [0, 0, 0];
  const sand = [.93, .83, .63], sandDamp = [.72, .60, .42], sandLight = [.97, .90, .74];
  for (let py = 0; py < size; py++) for (let px = 0; px < size; px++) {
    const x = GROUND_C[0] + ((px + .5) / size - .5) * GROUND, z = GROUND_C[1] + ((py + .5) / size - .5) * GROUND;
    lawnTone(x, z, lt);
    const sp = fbm(x * 3.1, z * 3.1, 61, 2);
    let r = lt[0] * (.82 + .18 * sp), g = lt[1] * (.82 + .18 * sp), b = lt[2] * (.84 + .16 * sp);
    const pn = fbm(x * 1.7, z * 1.7, 81, 3), rag = (vnoise(x * 6, z * 6, 71) - .5) * .12;
    // the banks: damp sand at the water, dry sand, a ragged lusher grass fringe
    const { u, d } = streamUV(x, z), ad = Math.abs(d), half = STREAM.w / 2, sw = sandW(u), e = ad - half - sw + rag;
    const onSand = sstep(.03, -.05, e), damp = 1 - sstep(half - .05, half + .2, ad);
    const sr = mix(mix(sand[0], sandLight[0], pn), sandDamp[0], damp), sg = mix(mix(sand[1], sandLight[1], pn), sandDamp[1], damp), sb = mix(mix(sand[2], sandLight[2], pn), sandDamp[2], damp);
    const lush = sstep(.7, .0, e) * .5;
    r = mix(r, C_DEEP[0], lush); g = mix(g, C_DEEP[1], lush); b = mix(b, C_DEEP[2], lush);
    r = mix(r, sr, onSand); g = mix(g, sg, onSand); b = mix(b, sb, onSand);
    // the path: sand, darker at its edges
    const pe = pathDist(x, z) - PATH_W + rag, onPath = sstep(.03, -.05, pe), ed = sstep(-.18, -.02, pe) * .45;
    r = mix(r, mix(mix(sand[0], sandLight[0], pn), sandDamp[0], ed), onPath); g = mix(g, mix(mix(sand[1], sandLight[1], pn), sandDamp[1], ed), onPath); b = mix(b, mix(mix(sand[2], sandLight[2], pn), sandDamp[2], ed), onPath);
    // contact: a soft shade round the plaza's curb and the rill's stones
    const c = 1 - .3 * (1 - sstep(0, .5, Math.hypot(x, z) - PR - .2)) - .25 * (1 - sstep(.18, .45, rillDist(x, z)));
    r *= c; g *= c; b *= c;
    const ef = sstep(GROUND * .38, GROUND * .49, Math.max(Math.abs(x - GROUND_C[0]), Math.abs(z - GROUND_C[1])));
    r = mix(r, EDGE[0], ef); g = mix(g, EDGE[1], ef); b = mix(b, EDGE[2], ef);
    const di = (py * size + px) * 4;
    data[di] = Math.round(clamp01(r) * 255); data[di + 1] = Math.round(clamp01(g) * 255); data[di + 2] = Math.round(clamp01(b) * 255);
    data[di + 3] = Math.round(clamp01(grassDensity(x, z)) * 255);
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
    diffuseColor.rgb *= 1. - .34 * sampledDiffuseColor.a * gk;
    diffuseColor.a = 1.; }`);
  };
  m.customProgramCacheKey = () => 'wground';
  return m;
}

// The plaza: cobbles drawn in the shader (Voronoi stones, mortar, a thin ink line, per-stone colour), a darker ring of
// setts round the basin, paler worn stones on the walking line.
function plazaMaterial() {
  const m = toonMat(0xffffff, { grain: { amount: .08, scale: 3, ramp: .06 } });
  const own = { uPS0: { value: lin(0xefd9b0) }, uPS1: { value: lin(0xe2c49a) }, uPS2: { value: lin(0xf5e6c8) }, uPS3: { value: lin(0xd8b48c) },
    uMortar: { value: lin(0xb69a74) }, uPInk: { value: lin(0x7a5a3c) } };
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    prev.call(m, sh, r); Object.assign(sh.uniforms, own);
    sh.fragmentShader = 'uniform vec3 uPS0, uPS1, uPS2, uPS3, uMortar, uPInk;\n' + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
{ vec2 w = vLbWorld.xz; float rr = length(w), ang = atan(w.y, w.x);
  // round the basin, setts in rings; elsewhere random cobbles
  bool ringZone = rr < 1.95;
  vec2 pq = ringZone ? vec2(ang * rr / .26, (rr - 1.47) / .24) : w / .3;
  vec2 pi = floor(pq), pf = fract(pq); float d1 = 9., d2 = 9.; vec2 pid = vec2(0.);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { vec2 g = vec2(float(i), float(j));
    vec2 o = vec2(lbHash(vec3(pi + g, 1.3)), lbHash(vec3(pi + g, 7.1))) * (ringZone ? .3 : .7) + (ringZone ? .35 : .15);
    vec2 rv = g + o - pf; float d = dot(rv, rv);
    if (d < d1) { d2 = d1; d1 = d; pid = pi + g; } else if (d < d2) d2 = d; }
  float bd = sqrt(d2) - sqrt(d1), aa = fwidth(bd) + 1e-4;
  float h = lbHash(vec3(pid, ringZone ? 9.1 : 3.7)), h2 = lbHash(vec3(pid, 5.3));
  vec3 c = h < .3 ? uPS0 : h < .55 ? uPS1 : h < .85 ? uPS2 : uPS3;
  if (ringZone) c = mix(c, uPS3, .45);
  c *= .9 + .16 * h2;
  float worn = smoothstep(.9, .2, abs(dot(w, vec2(${(-BRIDGE.edge[1] / Math.hypot(...BRIDGE.edge)).toFixed(3)}, ${(BRIDGE.edge[0] / Math.hypot(...BRIDGE.edge)).toFixed(3)})))) * step(1.5, rr) * step(0., dot(w, vec2(${BRIDGE.edge[0].toFixed(3)}, ${BRIDGE.edge[1].toFixed(3)})));
  c = mix(c, uPS2 * 1.04, worn * .35);
  float mort = 1. - smoothstep(.07, .07 + aa, bd);
  c = mix(c, uMortar, mort);
  c = mix(c, uPInk, (1. - smoothstep(.025, .025 + aa, bd)) * .55);
  c *= 1. - .18 * (1. - smoothstep(1.47, 1.75, rr));            // the basin's contact shade
  diffuseColor.rgb = c; }`);
  };
  const pk = m.customProgramCacheKey; m.customProgramCacheKey = () => pk() + '|wplaza';
  return m;
}

// ---------------------------------------------------------------------------------------------------------------
// Props: vertex-coloured merged geometry, so one prop is one mesh and one ink hull (grass.js's colorGeo).
function colorGeo(g, hex, k = 1) {
  const c = new THREE.Color(hex).multiplyScalar(k);
  if (g.index) g = g.toNonIndexed();
  const n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3)); if (g.attributes.uv) g.deleteAttribute('uv'); return g;
}
const merged = parts => { const m = mergeGeometries(parts); m.computeVertexNormals(); return m; };
const vcMat = (o = {}) => toonMat(0xffffff, { vertexColors: true, grain: { amount: .08, scale: 5 }, ...o });

// The footbridge: an arched plank deck on two stringers, posts and a handrail. Local frame: +z across the stream.
function bridgeGeometry(len, wid, rise) {
  const parts = [], N = CHEAP ? 12 : 16, deckY = z => .1 + rise * (1 - (2 * z / len) ** 2), slope = z => -8 * rise * z / (len * len);
  for (let i = 0; i < N; i++) {
    const z = -len / 2 + (i + .5) * len / N, g = new THREE.BoxGeometry(wid * (1 + (i % 3 - 1) * .03), .055, len / N - .028);
    g.rotateX(-Math.atan(slope(z))); g.translate((i % 2 - .5) * .02, deckY(z), z); parts.push(colorGeo(g, [0xc99a5a, 0xb98a4c, 0xd2a666][i % 3]));
  }
  for (const sx of [-1, 1]) {
    const beam = [], rail = [];
    for (let k = 0; k <= 10; k++) { const z = -len / 2 + k * len / 10; beam.push(new THREE.Vector3(sx * (wid / 2 - .06), deckY(z) - .07, z)); rail.push(new THREE.Vector3(sx * (wid / 2 - .02), deckY(z) + .46, z)); }
    parts.push(colorGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(beam), 20, .06, 6, false), 0x8a5a2e));
    parts.push(colorGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rail), 20, .032, 6, false), 0xa8743f));
    for (const z of [-len / 2 + .08, -len / 4, 0, len / 4, len / 2 - .08]) {
      const g = new THREE.BoxGeometry(.07, .5, .07); g.translate(sx * (wid / 2 - .02), deckY(z) + .22, z); parts.push(colorGeo(g, 0x8a5a2e));
      const cap = new THREE.SphereGeometry(.05, 8, 6); cap.translate(sx * (wid / 2 - .02), deckY(z) + .5, z); parts.push(colorGeo(cap, PAL.red));
    }
  }
  return merged(parts);
}
function benchGeometry() {
  const parts = [], L = 1.15;
  for (const [y, z, rx] of [[.42, -.07, 0], [.42, .09, 0], [.66, -.19, -.25], [.84, -.235, -.25]]) {
    const g = new THREE.BoxGeometry(L, .045, .15); g.rotateX(rx); g.translate(0, y, z); parts.push(colorGeo(g, 0xc0904f));
  }
  for (const sx of [-1, 1]) {
    const leg = (w, h, d, x, y, z, rx = 0) => { const g = new THREE.BoxGeometry(w, h, d); g.rotateX(rx); g.translate(x, y, z); parts.push(colorGeo(g, 0x5b4634)); };
    leg(.07, .42, .07, sx * (L / 2 - .1), .21, .1); leg(.07, .86, .07, sx * (L / 2 - .1), .43, -.18, -.12); leg(.07, .06, .36, sx * (L / 2 - .1), .4, -.02);
  }
  return merged(parts);
}
function bucketGeometry() {
  const body = new THREE.LatheGeometry([[0, 0], [.13, 0], [.16, .26], [.15, .26], [.12, .02], [0, .02]].map(([r, y]) => new THREE.Vector2(r, y)), 16);
  const rim = new THREE.TorusGeometry(.16, .014, 6, 18).rotateX(Math.PI / 2).translate(0, .26, 0);
  const handle = new THREE.TorusGeometry(.16, .008, 4, 14, Math.PI).translate(0, .26, 0).rotateY(.4);
  const water = new THREE.CircleGeometry(.145, 16).rotateX(-Math.PI / 2).translate(0, .22, 0);
  return merged([colorGeo(body, PAL.blue), colorGeo(rim, 0x2a5aa0), colorGeo(handle, 0x5b4634), colorGeo(water, 0x8fd8e6)]);
}
function canGeometry() {
  const body = new THREE.CylinderGeometry(.1, .11, .2, 14).translate(0, .1, 0);
  const top = new THREE.SphereGeometry(.1, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, .35, 1).translate(0, .2, 0);
  const spout = new THREE.CylinderGeometry(.014, .022, .26, 6).rotateX(-.85).translate(0, .2, .17);
  const rose = new THREE.CylinderGeometry(.04, .016, .05, 8).rotateX(-.85).translate(0, .29, .27);
  const handle = new THREE.TorusGeometry(.08, .014, 5, 12, Math.PI).rotateY(Math.PI / 2).translate(0, .2, -.02);
  return merged([colorGeo(body, PAL.red), colorGeo(top, PAL.red, .9), colorGeo(spout, PAL.red), colorGeo(rose, PAL.yellow), colorGeo(handle, PAL.red, .85)]);
}
// A storybook duck, facing +z: a round body, a tail flick, a head, an orange bill, two dot eyes.
function duckGeometry(body, head, bill, wing) {
  const P = [];
  P.push(colorGeo(new THREE.SphereGeometry(1, 16, 10).scale(.13, .085, .19).translate(0, .05, 0), body));
  P.push(colorGeo(new THREE.ConeGeometry(.055, .12, 8).rotateX(-1.05).translate(0, .1, -.19), body));
  P.push(colorGeo(new THREE.SphereGeometry(.075, 14, 10).translate(0, .19, .12), head));
  P.push(colorGeo(new THREE.SphereGeometry(1, 10, 6).scale(.042, .017, .065).translate(0, .178, .2), bill));
  for (const s of [-1, 1]) {
    P.push(colorGeo(new THREE.SphereGeometry(.015, 8, 6).translate(s * .052, .205, .162), PAL.ink));
    P.push(colorGeo(new THREE.SphereGeometry(1, 10, 6).scale(.03, .055, .12).rotateZ(s * .3).translate(s * .115, .075, -.02), wing));
  }
  return merged(P);
}
function frogGeometry() {
  const P = [], g = 0x6ab04c, belly = 0xc9e07a;
  P.push(colorGeo(new THREE.SphereGeometry(1, 14, 10).scale(.09, .06, .1).translate(0, .055, 0), g));
  P.push(colorGeo(new THREE.SphereGeometry(1, 12, 8).scale(.07, .04, .06).translate(0, .04, .05), belly));
  for (const s of [-1, 1]) {
    P.push(colorGeo(new THREE.SphereGeometry(.034, 10, 8).translate(s * .045, .11, .045), g));
    P.push(colorGeo(new THREE.SphereGeometry(.024, 10, 8).translate(s * .05, .118, .06), PAL.cream));
    P.push(colorGeo(new THREE.SphereGeometry(.012, 8, 6).translate(s * .053, .12, .078), PAL.ink));
    P.push(colorGeo(new THREE.SphereGeometry(1, 8, 6).scale(.035, .025, .07).translate(s * .08, .025, -.04), g, .9));
  }
  return merged(P);
}

// ---------------------------------------------------------------------------------------------------------------
// Effects on the fountain (transparent, no depth write; few draw calls).
// Mist and a rainbow: one camera-facing quad over the crown. A soft cream haze; a rainbow band on its upper half.
function mistMesh(centre, size) {
  const mat = new THREE.ShaderMaterial({ uniforms: { ...U, uC: { value: new THREE.Vector3(...centre) }, uSize: { value: size } },
    transparent: true, depthWrite: false,
    vertexShader: /* glsl */`uniform vec3 uC; uniform float uSize; varying vec2 vQ;
void main() { vec4 c = viewMatrix * vec4(uC, 1.); c.xy += position.xy * uSize; vQ = position.xy * 2.; gl_Position = projectionMatrix * c; }`,
    fragmentShader: GLSL_COMMON + /* glsl */`varying vec2 vQ;
vec3 hue(float h) { return clamp(abs(fract(h + vec3(0., 2., 1.) / 3.) * 6. - 3.) - 1., 0., 1.); }
void main() {
  float r = length(vQ), n = lbNoise(vec3(vQ * 2.2, uTime * .35));
  float mist = exp(-r * r * 5.) * (.5 + .5 * n) * .42;
  float rb = (r - .5) / .22;                                     // 0 inside edge .. 1 outside edge
  float band = smoothstep(0., .18, rb) * smoothstep(1., .82, rb) * smoothstep(-.25, .35, vQ.y / max(r, 1e-3))
    * .34 * (.75 + .25 * n) * smoothstep(-.9, .2, vQ.x) * (1. - uStars);   // no rainbow by moonlight
  mist *= 1. - .6 * uStars;
  vec3 rc = hue(.78 - clamp(rb, 0., 1.) * .78);                  // violet inside, red outside
  float a = clamp(mist + band, 0., .8);
  vec3 col = mix(vec3(1., .97, .9) * (.8 + .4 * uSunColor), rc * 1.25 + .15, band / max(mist + band, 1e-3));
  gl_FragColor = vec4(col, a);
}` });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat); m.frustumCulled = false; m.renderOrder = 5; m.userData.noFit = true;
  return m;
}
// Sparkles: four-point stars that twinkle on the wet stone rims, a constant size in pixels.
function sparkleMesh(points, px) {
  const n = points.length, g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-.5, -.5, 0, .5, -.5, 0, .5, .5, 0, -.5, .5, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
  const P = new Float32Array(n * 4); points.forEach((p, i) => P.set(p, i * 4));
  g.setAttribute('aP', new THREE.InstancedBufferAttribute(P, 4)); g.instanceCount = n;
  const mat = new THREE.ShaderMaterial({ uniforms: { ...U, uPx: { value: px } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: GLSL_COMMON + /* glsl */`attribute vec4 aP; uniform float uPx; varying vec2 vQ; varying float vTw;
void main() { vec4 c = projectionMatrix * viewMatrix * vec4(aP.xyz, 1.);
  vTw = pow(max(sin(uTime * 1.7 + aP.w * 6.2832), 0.), 5.);
  c.xy += position.xy * uPx * (.5 + vTw) * 2. / uRes * c.w; vQ = position.xy * 2.; gl_Position = c; }`,
    fragmentShader: GLSL_COMMON + /* glsl */`varying vec2 vQ; varying float vTw;
void main() { vec2 q = abs(vQ); float s = exp(-q.x * 9.) * exp(-q.y * 1.6) + exp(-q.y * 9.) * exp(-q.x * 1.6) + exp(-dot(q, q) * 14.) * .8;
  gl_FragColor = vec4(mix(vec3(1., .95, .8), uSunColor, .3) * s * vTw * 1.4, 1.); }` });
  const m = new THREE.Mesh(g, mat); m.frustumCulled = false; m.renderOrder = 6; m.userData.noFit = true;
  return m;
}
// Splash rings: flat rings spreading where each arc lands, two per point, out of step.
function splashRingMesh(points, y) {
  const n = points.length * 2, g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-.5, 0, -.5, .5, 0, -.5, .5, 0, .5, -.5, 0, .5]), 3)); g.setIndex([0, 2, 1, 0, 3, 2]);
  const P = new Float32Array(n * 3); points.forEach((p, i) => { P.set([p[0], p[1], i * .37], i * 6); P.set([p[0], p[1], i * .37 + .5], i * 6 + 3); });
  g.setAttribute('aP', new THREE.InstancedBufferAttribute(P, 3)); g.instanceCount = n;
  const own = {}; waterColors(own);
  const mat = new THREE.ShaderMaterial({ uniforms: { ...U, ...own, uY: { value: y } }, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    vertexShader: GLSL_COMMON + /* glsl */`attribute vec3 aP; uniform float uY; varying vec2 vQ; varying float vC;
void main() { vC = fract(uTime * .85 + aP.z); vQ = position.xz * 2.;
  gl_Position = projectionMatrix * viewMatrix * vec4(aP.x + position.x * .5, uY, aP.y + position.z * .5, 1.); }`,
    fragmentShader: GLSL_COMMON + /* glsl */`uniform vec3 uWShallow, uWMid, uWDeep, uWFoam; varying vec2 vQ; varying float vC;
void main() { float r = length(vQ), R = mix(.12, .92, sqrt(vC)), w = .07 * (1. - vC * .5) + fwidth(r);
  float a = (1. - smoothstep(w * .4, w, abs(r - R))) * (1. - vC) * .95;
  a = max(a, (1. - smoothstep(.0, .18, r)) * .7);
  gl_FragColor = vec4(uWFoam * (.85 + .35 * uSunColor), a); }` });
  const m = new THREE.Mesh(g, mat); m.frustumCulled = false; m.renderOrder = 4; m.userData.noFit = true;
  return m;
}

// ---------------------------------------------------------------------------------------------------------------
// The set (all in the default camera's frame, at(right, toward)):
//   the fountain at the origin on a small cobbled plaza with a cream curb; a stone rill runs from the basin's front-right
//   lip down to the river; the river bends round the plaza's front; a footbridge crosses it at the left with a sand path
//   up to the plaza, stepping stones at the right; reeds, lily pads, a frog and a family of ducks on the water; tufted
//   grass and flower drifts everywhere else (grass.js's); round trees and a hedge behind (trees.js's); three gerbils
//   (gerbil.js's): one on the basin's rim, one on the bridge, one with a bucket by the stepping stones.
export async function buildNew(stage) {
  const { scene } = stage, add = (m, ink = true, cast = true) => { m.castShadow = cast; m.receiveShadow = true; scene.add(m); if (ink) inkOutline(m); return m; };
  const stone = toonMat(0xb3b3ae, { grain: { amount: .09, scale: 3.2, ramp: .07 } }), stoneDark = toonMat(0xa49c8f, { grain: { amount: .09, scale: 3.2 } });
  const gold = toonMat(PAL.yellow, { emissive: 0x3a2a08, emissiveIntensity: .35, grain: false });
  const M = new THREE.Matrix4(), q = new THREE.Quaternion(), S = new THREE.Vector3(), P3 = new THREE.Vector3(), E = new THREE.Euler(), C = new THREE.Color();
  const foliageRamp = toonRamp({ levels: [.5, .78, 1], edges: [.36, .55], soft: .05 });
  const fadeNear = CHEAP ? 9 : 12, fadeFar = CHEAP ? 16 : 22;

  // ---- ground: the baked lawn and banks, the plain lawn beyond
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(GROUND, GROUND).rotateX(-Math.PI / 2), groundMaterial(groundTexture(CHEAP ? 512 : 1024), fadeNear, fadeFar));
  ground.geometry.attributes.uv.array.forEach((v, i, a) => { if (i % 2 === 1) a[i] = 1 - v; });
  ground.position.set(GROUND_C[0], 0, GROUND_C[1]); ground.receiveShadow = true; ground.userData.noFit = true; scene.add(ground);
  const far = new THREE.Mesh(new THREE.RingGeometry(GROUND * .5 - .02, 300, 64, 1).rotateX(-Math.PI / 2),
    toonMat(new THREE.Color().setRGB(...EDGE, THREE.SRGBColorSpace), { grain: { amount: .08, scale: 2.2 } }));
  far.position.set(GROUND_C[0], -.004, GROUND_C[1]); far.receiveShadow = true; far.userData.noFit = true; scene.add(far);

  // ---- the plaza: cobbles, a cream curb broken where the rill and the path leave
  const plaza = new THREE.Mesh(new THREE.CircleGeometry(PR + .02, SEG).rotateX(-Math.PI / 2), plazaMaterial());
  plaza.position.y = .006; plaza.receiveShadow = true; plaza.userData.noFit = true; scene.add(plaza);
  const contact = blobShadow({ radius: 1.9, opacity: .35 }); contact.position.y = .012; scene.add(contact);
  {
    const curbs = [], nC = Math.round(PR * Math.PI * 2 / .36), pathAng = Math.atan2(BRIDGE.edge[1], BRIDGE.edge[0]);
    const gap = (a, b, w) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) < w;
    for (let i = 0; i < nC; i++) { const a = i / nC * Math.PI * 2; if (gap(a, RILL.ang, .1) || gap(a, pathAng, .16)) continue; curbs.push(a); }
    const cg = new THREE.BoxGeometry(.32, .11, .2, 1, 1, 1); cg.translate(0, .045, 0);
    const curb = new THREE.InstancedMesh(cg, toonMat(0xffffff, { grain: { amount: .1, scale: 5 } }), curbs.length);
    curbs.forEach((a, i) => { const r = h2(i, 3, 91);
      M.compose(P3.set(Math.cos(a) * (PR + .08), 0, Math.sin(a) * (PR + .08)), q.setFromEuler(E.set(0, -a + Math.PI / 2 + (r - .5) * .06, 0)), S.set(1 - r * .08, .9 + r * .25, 1));
      curb.setMatrixAt(i, M); curb.setColorAt(i, C.setHex([0xf6ead0, 0xeedcb8, 0xfbf3df, 0xe8d6b0][i % 4])); });
    curb.castShadow = true; curb.receiveShadow = true; scene.add(curb); inkOutline(curb, { px: 1.5, maxWorld: .02 });
  }

  // ---- the fountain
  add(new THREE.Mesh(lathe(BASIN, SEG), stone));
  add(new THREE.Mesh(lathe(COLUMN, CHEAP ? 20 : 28), stoneDark)).position.y = .12;
  add(new THREE.Mesh(lathe(BOWL, SEG), stone));
  add(new THREE.Mesh(lathe(NOZZLE, 20), stoneDark));
  const knob = add(new THREE.Mesh(new THREE.TorusGeometry(.085, .022, 8, 20).rotateX(Math.PI / 2), gold)); knob.position.y = 1.38;
  const notchG = new THREE.BoxGeometry(.09, .035, .1);
  for (let i = 0; i < F.spouts; i++) { const a = F.spoutA0 + i * Math.PI * 2 / F.spouts; const nm = add(new THREE.Mesh(notchG, stone), false);
    nm.position.set(Math.cos(a) * .67, 1.268, Math.sin(a) * .67); nm.rotation.y = -a; }
  const lower = new THREE.Mesh(new THREE.CircleGeometry(F.basinR + .01, SEG).rotateX(-Math.PI / 2),
    poolMaterial({ R: F.basinR, r0: .165, spouts: F.spouts, landR: F.landR, a0: F.spoutA0, seed: 1.3 }));
  lower.position.y = F.basinY; lower.receiveShadow = true; scene.add(lower);
  const upper = new THREE.Mesh(new THREE.CircleGeometry(F.bowlR + .01, SEG).rotateX(-Math.PI / 2), poolMaterial({ R: F.bowlR, r0: .07, ring: .36, seed: 4.7 }));
  upper.position.y = F.bowlY; upper.receiveShadow = true; scene.add(upper);

  // the jet: a fat bright plume, streaks running up, crumbling into its crown
  const jetG = new THREE.CylinderGeometry(.062, .088, F.jetY1 - F.jetY0, CHEAP ? 10 : 16, CHEAP ? 8 : 18, true);
  { const uv = jetG.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, 1 - uv.getY(i), uv.getX(i)); }
  const jet = new THREE.Mesh(jetG, flowMaterial({ speed: 2.8, crumble: .84, bright: .45 })); jet.position.y = (F.jetY0 + F.jetY1) / 2; scene.add(jet);
  // a thin inner core so the plume reads white through its crumble
  const coreG = new THREE.CylinderGeometry(.03, .05, F.jetY1 - F.jetY0 + .1, 8, 6, true);
  { const uv = coreG.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, 1 - uv.getY(i), uv.getX(i)); }
  const core = new THREE.Mesh(coreG, flowMaterial({ speed: 3.4, crumble: .9, bright: .8 })); core.position.y = (F.jetY0 + F.jetY1) / 2 + .05; scene.add(core);

  // the spouts: eight arcs from the bowl's lip to the basin
  const arcs = [];
  for (let i = 0; i < F.spouts; i++) {
    const a = F.spoutA0 + i * Math.PI * 2 / F.spouts, ca = Math.cos(a), sa = Math.sin(a), pts = [];
    for (let k = 0; k <= 12; k++) { const t = tLand * k / 12 * 1.02, r = F.lipR + F.spoutVh * t, y = F.lipY + F.spoutVy * t - .5 * F.g * t * t; pts.push(new THREE.Vector3(ca * r, y, sa * r)); }
    const curve = new THREE.CatmullRomCurve3(pts), segs = CHEAP ? 12 : 24, rad = CHEAP ? 5 : 8;
    const side = new THREE.Vector3(-sa, 0, ca), g = new THREE.TubeGeometry(curve, segs, .034, rad, false), p = g.attributes.position, uv = g.attributes.uv, c = new THREE.Vector3(), v = new THREE.Vector3();
    for (let j = 0; j < p.count; j++) { const u = uv.getX(j); curve.getPointAt(Math.min(u, 1), c); v.fromBufferAttribute(p, j).sub(c);
      v.multiplyScalar(.8 + .6 * u); const sd = v.x * -sa + v.z * ca; v.addScaledVector(side, sd * 1.1); v.multiplyScalar(.85); p.setXYZ(j, c.x + v.x, c.y + v.y, c.z + v.z); }
    g.computeVertexNormals(); arcs.push(g);
  }
  const arcMesh = new THREE.Mesh(mergeGeometries(arcs), flowMaterial({ speed: 2.0, crumble: .88, bright: .2 })); scene.add(arcMesh);
  inkOutline(arcMesh, { px: 1.1, maxWorld: .014, color: WATER_INK });

  // droplets: a big crown falling into the bowl, splashes where the arcs land
  const r = rand(17), crown = [], splash = [], nCrown = CHEAP ? 90 : 240, nSplash = CHEAP ? 40 : 128;
  for (let i = 0; i < nCrown; i++) { const a = r() * Math.PI * 2, vh = .18 + r() * .36;
    crown.push({ p: [Math.cos(a) * .04, F.jetY1 - .05 - r() * .1, Math.sin(a) * .04], v: [Math.cos(a) * vh, .15 + r() * 1.0, Math.sin(a) * vh], s: [r(), .05 + r() * .2, .012 + r() * .016, r()] }); }
  for (let i = 0; i < nSplash; i++) { const sp = i % F.spouts, la = F.spoutA0 + sp * Math.PI * 2 / F.spouts, a = la + (r() - .5) * 2.8, vh = .12 + r() * .4;
    splash.push({ p: [Math.cos(la) * F.landR, F.basinY + .01, Math.sin(la) * F.landR], v: [Math.cos(a) * vh, .8 + r() * .9, Math.sin(a) * vh], s: [r(), .02 + r() * .18, .008 + r() * .01, r()] }); }
  const crownM = dropMesh(crown, F.bowlY), splashM = dropMesh(splash, F.basinY); scene.add(crownM, splashM);
  // splash rings where the arcs land, mist with a rainbow over the crown, sparkles on the wet rims
  const lands = []; for (let i = 0; i < F.spouts; i++) { const a = F.spoutA0 + i * Math.PI * 2 / F.spouts; lands.push([Math.cos(a) * F.landR, Math.sin(a) * F.landR]); }
  scene.add(splashRingMesh(lands, F.basinY + .004));
  const mc = at(.55, .4); scene.add(mistMesh([mc[0], F.jetY1 - .55, mc[1]], 2.4));
  const spk = [], rs = rand(41);
  for (let i = 0; i < (CHEAP ? 14 : 26); i++) { const a = rs() * Math.PI * 2; spk.push([Math.cos(a) * 1.42, .55, Math.sin(a) * 1.42, rs()]); }
  for (let i = 0; i < (CHEAP ? 6 : 12); i++) { const a = rs() * Math.PI * 2; spk.push([Math.cos(a) * .66, 1.285, Math.sin(a) * .66, rs()]); }
  for (let i = 0; i < 6; i++) { const a = rs() * Math.PI * 2; spk.push([Math.cos(a) * .25, F.jetY1 - rs() * .3, Math.sin(a) * .25, rs()]); }
  scene.add(sparkleMesh(spk, 26));

  // ---- planters, flanking the fountain
  const terracotta = toonMat(0xb0543a, { grain: { amount: .1, scale: 3 } }), soil = toonMat(0x5b7f34), flowerG = new THREE.IcosahedronGeometry(.085, 2);
  const flowerCols = [[0xf05a8a, 0xffd23a, 0xfbf0d4], [0x3a7bd5, 0xfbf0d4, 0xf2c230], [0xd7262c, 0xf2c230, 0xfbf0d4], [0xf2c230, 0xf05a8a, 0xfbf0d4]];
  const planters = [at(-2.05, .75), at(2.1, .7), at(-1.5, -1.85), at(1.6, -1.8)];
  const blooms = new THREE.InstancedMesh(flowerG, toonMat(0xffffff, { grain: false }), planters.length * 7);
  planters.forEach(([x, z], k) => {
    const b = add(new THREE.Mesh(new THREE.BoxGeometry(.7, .4, .7, 2, 1, 2), terracotta)); b.position.set(x, .2, z); b.rotation.y = YAW;
    const s = add(new THREE.Mesh(new THREE.BoxGeometry(.6, .05, .6), soil), false); s.position.set(x, .41, z); s.rotation.y = YAW;
    for (let i = 0; i < 7; i++) { const rr = i ? .2 : 0, j = k * 7 + i;
      M.compose(P3.set(x + Math.sin(i * 2.4) * rr, .5 + (i % 2) * .05 + (i ? 0 : .08), z + Math.cos(i * 2.4) * rr), q.identity(), S.setScalar(i ? 1 : 1.15));
      blooms.setMatrixAt(j, M); blooms.setColorAt(j, C.setHex(flowerCols[k][i % 3])); }
    const bl = blobShadow({ radius: .55, opacity: .35 }); bl.position.set(x, .013, z); scene.add(bl);
  });
  add(blooms);

  // ---- the stream: water, boulders, stepping stones; mossy, grey-tan rocks of every size along the banks
  const segs = CHEAP ? 180 : 300;
  const water = streamGeometry(0, segs), { P, L } = water;
  const steps = [-.78, -.4, 0, .4, .78].map((s, i) => ({ u: STEPS_U + (i % 2 - .5) * .12, s, r: .19 + .02 * (i % 3) }));
  const boulders = [{ u: -6.2, s: .35, r: .3, moss: .8 }, { u: -1.3, s: -.5, r: .2, moss: .4 }, { u: .6, s: .55, r: .16, moss: 0 }, { u: 6.4, s: -.3, r: .34, moss: .7 }, { u: 8.6, s: .45, r: .2, moss: .2 }];
  const rocks = [...boulders, ...steps].map(k => ({ a: alongAtU(L, k.u), s: k.s, r: k.r }));
  const streamM = new THREE.Mesh(water.g, streamMaterial(rocks)); streamM.position.y = .02; streamM.receiveShadow = true; streamM.userData.noFit = true; scene.add(streamM);
  const rockMat = toonMat(0xffffff, { vertexColors: true, grain: { amount: .12, scale: 5 } });
  const boulderMat = toonMat(0xa9a294, { vertexColors: true, grain: { amount: .12, scale: 5 } });
  boulders.forEach((k, i) => { const p = streamPoint(P, L, alongAtU(L, k.u), k.s); const m = add(new THREE.Mesh(rockGeo(31 + i, 2, k.moss), boulderMat));
    m.scale.set(k.r * 1.15, k.r * 1.1, k.r); m.position.set(p.x, .03, p.z); m.rotation.y = i * 1.7; });
  const stepG = new THREE.CylinderGeometry(1, 1.08, 1, 10, 1); stepG.translate(0, .5, 0);
  const stepM = new THREE.InstancedMesh(stepG, toonMat(0xffffff, { grain: { amount: .12, scale: 4 } }), steps.length);
  steps.forEach((k, i) => { const p = streamPoint(P, L, alongAtU(L, k.u), k.s);
    M.compose(P3.set(p.x, -.02, p.z), q.setFromEuler(E.set(0, i * 1.3, 0)), S.set(k.r * 1.15, .1, k.r)); stepM.setMatrixAt(i, M);
    stepM.setColorAt(i, C.setHex([0xe4dccb, 0xd6ccb8, 0xeee5d2, 0xcfc3ac, 0xddd2bd][i])); });
  stepM.castShadow = stepM.receiveShadow = true; scene.add(stepM); inkOutline(stepM, { px: 1.6, maxWorld: .02 });
  // bank rocks: a few big, many small; grey, tan, warm, and mossy
  {
    const nR = CHEAP ? 70 : 170, rr = rand(9), list = [], aMax = L[L.length - 1];
    for (let i = 0; i < nR; i++) {
      const a = rr() * aMax, side = rr() < .5 ? -1 : 1, big = rr() < .12, s = side * (1.0 + rr() * (big ? .18 : .4) - (big ? .06 : 0));
      const p = streamPoint(P, L, a, s); if (inView(p.x, p.z) === false) continue;
      if (Math.hypot(p.x - BRIDGE.c[0], p.z - BRIDGE.c[1]) < 1.4 || segDist(p.x, p.z, RILL.p0, [RILL.p1[0] + RILL.dir[0] * .5, RILL.p1[1] + RILL.dir[1] * .5]) < .45) continue;
      list.push({ p, sz: big ? .16 + rr() * .14 : .04 + rr() * rr() * .12, ry: rr() * 6.3, c: rr() });
    }
    const pal = [0xc9c0b0, 0xb0a898, 0xd8cdb6, 0x9c9486, 0xbfae92, 0x9aa07a, 0x8f9a6a].map(h => new THREE.Color(h));
    for (const [moss, sel] of [[0, l => l.c < .7], [.85, l => l.c >= .7]]) {
      const sub = list.filter(sel), im = new THREE.InstancedMesh(rockGeo(5 + moss * 10, 1, moss), rockMat, sub.length);
      sub.forEach((l, i) => { M.compose(P3.set(l.p.x, .02, l.p.z), q.setFromEuler(E.set(0, l.ry, 0)), S.set(l.sz * (1.2 + l.c * .4), l.sz, l.sz * (1 + l.c * .3)));
        im.setMatrixAt(i, M); im.setColorAt(i, pal[Math.floor(l.c * 4.999) + (moss ? 2 : 0)]); });
      im.castShadow = true; im.receiveShadow = true; im.userData.noFit = true; scene.add(im); inkOutline(im, { px: 1.4, maxWorld: .015 });
    }
  }

  // ---- the rill: a stone channel from the basin to the river, and the basin spilling into it
  {
    const len = RILL.t1 - RILL.t0 + .35, n = 24, w = RILL.w, d = RILL.dir, side = [d[1], -d[0]], pos = [], uv = [], tan = [], idx = [];
    for (let i = 0; i <= n; i++) for (let j = 0; j <= 2; j++) { const t = RILL.t0 + len * i / n, s = j - 1;
      pos.push(d[0] * t + side[0] * s * w / 2, 0, d[1] * t + side[1] * s * w / 2); uv.push(len * i / n, j / 2); tan.push(d[0], d[1]); }
    for (let i = 0; i < n; i++) for (let j = 0; j < 2; j++) { const a = i * 3 + j, b = a + 3; idx.push(a, a + 1, b, b, a + 1, b + 1); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('aTan', new THREE.Float32BufferAttribute(tan, 2)); g.setIndex(idx); g.computeVertexNormals();
    if (g.attributes.normal.getY(0) < 0) { g.index.array.reverse(); g.computeVertexNormals(); }
    const rill = new THREE.Mesh(g, streamMaterial([{ a: -99, s: 0, r: .01 }], { w, flow: 1.5, key: 'w-rill' })); rill.position.y = .045; rill.receiveShadow = true; rill.userData.noFit = true; scene.add(rill);
    const blocks = []; for (const sd of [-1, 1]) for (let t = RILL.t0 + .02; t < RILL.t1 + .1; t += .3) blocks.push([t, sd]);
    const bg = new THREE.BoxGeometry(.13, .12, .27); bg.translate(0, .04, 0);
    const curbs = new THREE.InstancedMesh(bg, toonMat(0xffffff, { grain: { amount: .1, scale: 5 } }), blocks.length);
    blocks.forEach(([t, sd], i) => { const k = h2(i, 7, 93), x = d[0] * (t + .14) + side[0] * sd * (w / 2 + .065), z = d[1] * (t + .14) + side[1] * sd * (w / 2 + .065);
      M.compose(P3.set(x, 0, z), q.setFromEuler(E.set(0, Math.atan2(d[0], d[1]) + (k - .5) * .1, 0)), S.set(1, .85 + k * .3, .95)); curbs.setMatrixAt(i, M);
      curbs.setColorAt(i, C.setHex([0xc8c0b2, 0xb8b0a2, 0xd6cdbb][i % 3])); });
    curbs.castShadow = curbs.receiveShadow = true; scene.add(curbs); inkOutline(curbs, { px: 1.4, maxWorld: .016 });
    // the overflow: a lip notch in the basin and a short fall into the rill
    const lipA = Math.atan2(d[1], d[0]), notch = add(new THREE.Mesh(new THREE.BoxGeometry(.2, .05, .16), stoneDark), false);
    notch.position.set(d[0] * 1.42, .53, d[1] * 1.42); notch.rotation.y = -lipA;
    const fall = new THREE.CatmullRomCurve3([[1.3, .5], [1.45, .5], [1.53, .38], [1.57, .2], [1.6, .06], [1.66, .05]].map(([t, y]) => new THREE.Vector3(d[0] * t, y, d[1] * t)));
    const fg = new THREE.TubeGeometry(fall, 16, .07, 8, false); { const p = fg.attributes.position; for (let i = 0; i < p.count; i++) { const k = (p.getX(i) * side[0] + p.getZ(i) * side[1]); p.setX(i, p.getX(i) + side[0] * k * .6); p.setZ(i, p.getZ(i) + side[1] * k * .6); } fg.computeVertexNormals(); }
    const fm = new THREE.Mesh(fg, flowMaterial({ speed: 2.2, crumble: .97, bright: .3 })); scene.add(fm);
    // and where the rill meets the river, a little splash ring
    scene.add(splashRingMesh([[RILL.p1[0] - d[0] * .05, RILL.p1[1] - d[1] * .05]], .03));
  }

  // ---- the footbridge
  {
    const len = BRIDGE.half * 2 + .1, br = add(new THREE.Mesh(bridgeGeometry(len, .86, .42), vcMat()));
    br.position.set(BRIDGE.c[0], 0, BRIDGE.c[1]); br.rotation.y = BRIDGE.ang;
    for (const e of [BRIDGE.far, BRIDGE.near]) { const b = blobShadow({ radius: .7, opacity: .3 }); b.position.set(e[0], .013, e[1]); scene.add(b); }
  }

  // ---- the field: tufted grass, flower drifts, reeds and cattails at the water
  const ext = { x0: -16, x1: 16, z0: -16, z1: 16 };
  {
    const tuftGeo = tuftGeometry({ blades: CHEAP ? 5 : 7, segs: CHEAP ? 2 : 3 });
    const grassMat = foliageMaterial({ fadeNear, fadeFar, wind: { amount: .7, from: 0, stiffness: 1.4 }, ramp: foliageRamp });
    const pts = scatter({ ...ext, cell: CHEAP ? .2 : .15, salt: 101, density: grassDensity, keep: inView });
    const grass = new THREE.InstancedMesh(tuftGeo, grassMat, pts.length), lt = [0, 0, 0];
    pts.forEach((p, i) => {
      const h = grassHeight(p.x, p.z) * (.75 + .5 * p.r), wdt = .85 + .4 * p.r2;
      q.setFromEuler(E.set((p.r3 - .5) * .25, p.order * Math.PI * 2, (p.r - .5) * .25));
      M.compose(P3.set(p.x, 0, p.z), q, S.set(wdt, h, wdt)); grass.setMatrixAt(i, M);
      lawnTone(p.x, p.z, lt); const k = .98 + .22 * p.r2 - .1 * p.r3; C.setRGB(lt[0] * k, lt[1] * k, lt[2] * k * .95, THREE.SRGBColorSpace); grass.setColorAt(i, C);
    });
    grass.receiveShadow = true; grass.castShadow = false; grass.userData.noFit = true; scene.add(grass);

    // flowers: drifts in the lawn, a ring spilling round the plaza's curb, clumps along the banks
    const fCols = [PAL.red, PAL.yellow, PAL.cream, PAL.blue, 0xf08aa0, PAL.cream, 0xb98ae0];
    const fpts = scatter({ ...ext, cell: CHEAP ? .3 : .22, salt: 303, keep: inView, density: (x, z) => {
      const g = grassDensity(x, z); if (g < .3 || nearSpot(x, z, .7)) return 0;
      const drift = sstep(.56, .72, fbm(x * .32 + 5, z * .32, 91, 2)), rr = Math.hypot(x, z) - PR;
      const { u, d } = streamUV(x, z), bank = Math.abs(d) - STREAM.w / 2 - sandW(u);
      return .03 + .7 * drift + .75 * sstep(.9, .3, rr) * sstep(.3, .62, vnoise(Math.atan2(z, x) * 4, 1, 17)) + .45 * sstep(.6, .1, bank) * sstep(.45, .65, vnoise(u * .9, 3, 19));
    } });
    const fMat = foliageMaterial({ fadeNear: fadeNear * .9, fadeFar: fadeFar * .85, refH: .3, gustTint: 0, wind: { amount: .9, from: 0, stiffness: 1.3 }, flower: true, ramp: foliageRamp });
    const flowers = new THREE.InstancedMesh(flowerGeometry(), fMat, fpts.length);
    fpts.forEach((p, i) => {
      const fam = Math.floor(vnoise(p.x * .45, p.z * .45, 97) * 6.999), col = p.r3 < .8 ? fCols[fam] : fCols[Math.floor(p.r * 7)];
      const s = 1.25 + .7 * p.r;
      q.setFromEuler(E.set(.25 + .35 * p.r2, YAW + (p.r3 - .5) * .9, (p.r - .5) * .3));
      M.compose(P3.set(p.x, 0, p.z), q, S.set(s, s * (.9 + .4 * p.r3), s)); flowers.setMatrixAt(i, M); flowers.setColorAt(i, C.setHex(col));
    });
    flowers.userData.noFit = true; flowers.receiveShadow = true; scene.add(flowers);

    // reeds and cattails in clumps at the water's edge (not on the bridge, the stones or the rill's mouth)
    const rpts = scatter({ ...ext, cell: .26, salt: 404, keep: inView, density: (x, z) => {
      const { u, d } = streamUV(x, z), ad = Math.abs(d) - STREAM.w / 2;
      if (ad < -.18 || ad > .3) return 0;
      if (Math.abs(u - BRIDGE_U) < 1.0 || Math.abs(u - STEPS_U) < .8 || rillDist(x, z) < .7 || nearSpot(x, z, .8)) return 0;
      if (d < 0 && Math.abs(u) < 3.2) return 0;                       // keep the view of the plaza open
      if (d > 0 && Math.abs(u) < 1.6) return 0;
      return sstep(.5, .68, vnoise(u * .55, d > 0 ? 1 : 7, 23)) * 1.1;
    } });
    const reedGeo = reedGeometry();
    const reeds = new THREE.InstancedMesh(reedGeo, foliageMaterial({ fadeNear: fadeNear * 1.2, fadeFar: fadeFar * 1.1, refH: 1, gustTint: .15, wind: { amount: .5, from: 0, stiffness: 1.3 }, ramp: foliageRamp }), rpts.length);
    rpts.forEach((p, i) => { const s = .8 + .5 * p.r;
      M.compose(P3.set(p.x, 0, p.z), q.setFromEuler(E.set((p.r2 - .5) * .2, p.order * 6.28, (p.r3 - .5) * .2)), S.set(s, s * (.85 + .3 * p.r2), s)); reeds.setMatrixAt(i, M);
      reeds.setColorAt(i, C.setRGB(.92 + .12 * p.r3, 1, .92 + .1 * p.r2, THREE.SRGBColorSpace)); });
    reeds.userData.noFit = true; reeds.receiveShadow = true; scene.add(reeds);
  }

  // ---- lily pads, a frog, a family of ducks
  const padSpots = [[-1.5, .5, .2], [-1.05, .6, .15], [-1.9, .32, .17], [-5.2, .45, .16], [-4.8, .6, .12], [1.9, -.6, .18], [2.35, -.55, .14], [-1.9, .62, .16], [5.3, .6, .19], [5.0, .4, .13]];
  {
    const padG = new THREE.CircleGeometry(1, 20, .35, Math.PI * 2 - .5).rotateX(-Math.PI / 2);
    const pads = new THREE.InstancedMesh(padG, toonMat(0xffffff, { grain: { amount: .1, scale: 6 } }), padSpots.length);
    padSpots.forEach(([u, s, rr], i) => { const p = streamPoint(P, L, alongAtU(L, u), s);
      M.compose(P3.set(p.x, .028 + i * .0005, p.z), q.setFromEuler(E.set(0, i * 2.1, 0)), S.set(rr, 1, rr)); pads.setMatrixAt(i, M);
      pads.setColorAt(i, C.setHex([0x5f9e3c, 0x72b048, 0x538f36][i % 3])); });
    pads.receiveShadow = true; pads.userData.noFit = true; scene.add(pads); inkOutline(pads, { px: 1.2, maxWorld: .01, color: 0x2f5a22 });
    // two pink lilies
    const lilyG = merged([colorGeo(new THREE.ConeGeometry(.07, .07, 7, 1, true).rotateX(Math.PI).translate(0, .05, 0), 0xf4a0c0), colorGeo(new THREE.SphereGeometry(.025, 8, 6).translate(0, .05, 0), PAL.yellow)]);
    for (const k of [1, 8]) { const [u, s] = padSpots[k], p = streamPoint(P, L, alongAtU(L, u), s); const lily = add(new THREE.Mesh(lilyG, vcMat({ side: THREE.DoubleSide })), true, false); lily.position.set(p.x + .04, .03, p.z); }
    const fp = streamPoint(P, L, alongAtU(L, padSpots[0][0]), padSpots[0][1]);
    const frog = add(new THREE.Mesh(frogGeometry(), vcMat())); frog.position.set(fp.x, .03, fp.z); frog.rotation.y = YAW + .5; frog.scale.setScalar(1.4);
  }
  const ducks = [];
  {
    const mama = duckGeometry(0xfbf6ea, 0xfbf6ea, 0xf08a24, 0xece2cc), baby = duckGeometry(0xf6d040, 0xf8da58, 0xf08a24, 0xe8bf30);
    const mk = (g, s, lag) => { const m = add(new THREE.Mesh(g, vcMat()), true, false); m.scale.setScalar(s); ducks.push({ m, lag }); };
    mk(mama, 1.5, 0); mk(baby, .85, .55); mk(baby, .8, 1.0); mk(baby, .85, 1.45);
  }
  const duckAt = t => { const w = t * .09; return { u: -.4 + 2.4 * Math.cos(w), s: .05 + .34 * Math.sin(w), du: -2.4 * Math.sin(w), ds: .34 * Math.cos(w) }; };
  const placeDucks = t => ducks.forEach(({ m, lag }, i) => {
    const d = duckAt(t - lag * 9), p = streamPoint(P, L, alongAtU(L, d.u), d.s), p2 = streamPoint(P, L, alongAtU(L, d.u + d.du * .05), d.s + d.ds * .05);
    m.position.set(p.x, .015 + .01 * Math.sin(t * 2.2 + i * 1.7), p.z); m.rotation.y = Math.atan2(p2.x - p.x, p2.z - p.z);
  });
  placeDucks(0);

  // ---- a bench, a bucket, a watering can
  { const [bx, bz] = at(-2.25, -.5), b = add(new THREE.Mesh(benchGeometry(), vcMat())); b.position.set(bx, 0, bz); b.rotation.y = Math.atan2(-bx, -bz);
    const bl = blobShadow({ radius: .75, opacity: .3, squash: .5 }); bl.position.set(bx, .013, bz); bl.rotation.y = b.rotation.y; scene.add(bl); }
  const bucketAt = SPOT.bucket, bucket = add(new THREE.Mesh(bucketGeometry(), vcMat())); bucket.position.set(bucketAt[0], 0, bucketAt[1]); bucket.scale.setScalar(1.2);
  const canAt = at(-1.35, 1.55), can = add(new THREE.Mesh(canGeometry(), vcMat())); can.position.set(canAt[0], .006, canAt[1]); can.rotation.y = YAW + 2.2; can.scale.setScalar(1.25);
  for (const [x, z, rr] of [[bucketAt[0], bucketAt[1], .25], [canAt[0], canAt[1], .22]]) { const b = blobShadow({ radius: rr, opacity: .4 }); b.position.set(x, .014, z); scene.add(b); }

  // ---- round trees and a hedge behind (trees.js), with a plain fallback if that file is mid-edit
  try {
    const T = await import('./trees.js');
    const tree = (r, v, s, seed, season = .1) => { const [x, z] = at(r, v); scene.add(T.plant(T.broadleaf({ seed, season, scale: s }), [{ x, z, ry: seed }]));
      const b = blobShadow({ radius: 2.4 * s, opacity: .35 }); b.position.set(x, .012, z); scene.add(b); };
    tree(-6.4, -4.6, .85, 4); tree(6.6, -5.4, .95, 21, .55); tree(-10.5, -1.2, .8, 31); tree(11, -2.4, .85, 4, .2); tree(1.2, -10.5, 1.05, 21, .15);
    const hedge = []; for (let i = 0; i < 9; i++) { const a = Math.PI * (1.12 + i * .095), rr = 4.0 + (i % 2) * .25; const [x, z] = at(Math.cos(a) * rr, Math.sin(a) * rr + .3); hedge.push({ x, z, ry: i * 1.3, s: .9 + (i * 7 % 5) * .06 }); }
    scene.add(T.plant(T.bush({ seed: 5, hue: 104 }), hedge.filter((h, i) => i % 2 === 0)));
    scene.add(T.plant(T.bush({ seed: 6, hue: 96, season: .1 }), hedge.filter((h, i) => i % 2 === 1)));
    hedge.forEach(h => { const b = blobShadow({ radius: .8 * h.s, opacity: .45 }); b.position.set(h.x, .012, h.z); scene.add(b); });
  } catch (e) {
    console.warn('water: trees.js not available, plain trees', e);
    const leaf = toonMat(0x6aa84a), bark = toonMat(0x8a5a2e);
    for (const [rr, v, s] of [[-6.4, -4.6, 1], [6.6, -5.4, 1.1], [-10.5, -1.2, .9], [11, -2.4, 1], [1.2, -10.5, 1.2]]) {
      const [x, z] = at(rr, v); const t = add(new THREE.Mesh(new THREE.CylinderGeometry(.18 * s, .26 * s, 2 * s, 8), bark)); t.position.set(x, s, z);
      const c = add(new THREE.Mesh(new THREE.IcosahedronGeometry(1.6 * s, 2), leaf)); c.position.set(x, 2.8 * s, z);
    }
  }

  // ---- gerbils (gerbil.js): on the basin's rim, on the bridge, by the bucket
  const gerbils = [];
  try {
    const G = await import('./gerbil.js');
    const put = (x, y, z, ry, stand, s = 1.8, fur = G.FURS.golden) => { const g = G.makeStoryGerbil({ fur, cheap: CHEAP }); g.group.position.set(x, y, z); g.group.rotation.y = ry; g.group.scale.setScalar(s); scene.add(g.group); gerbils.push({ g, stand }); };
    const rimA = Math.atan2(...at(-.55, 1).reverse()), rx = Math.cos(rimA) * 1.4, rz = Math.sin(rimA) * 1.4;
    put(rx, .545, rz, Math.atan2(TOCAM[0], TOCAM[1]) - .5, t => (t % 6 < 3.8 ? 1 : 0));
    const bt = BRIDGE.c; put(bt[0], .56, bt[1], Math.atan2(TOCAM[0], TOCAM[1]) + .35, () => 0, 1.8, G.FURS.cream || G.FURS.golden);
    const gb = SPOT.gerbil; put(gb[0], 0, gb[1], Math.atan2(TOCAM[0], TOCAM[1]) + .7, () => 1);
  } catch (e) { console.warn('water: gerbil.js not available', e); }

  const focus = new THREE.Box3(new THREE.Vector3(-8, 0, -8), new THREE.Vector3(8, 3, 9));
  const amb = new THREE.Color();
  return { focus, parts: { jet, core, arcMesh, crownM, splashM, lower, upper, streamM }, update(dt, t) {
    amb.copy(stage.hemi.color).lerp(stage.hemi.groundColor, .35).multiplyScalar(stage.hemi.intensity * .55);
    crownM.userData.amb.value.copy(amb); splashM.userData.amb.value.copy(amb);
    placeDucks(t);
    for (const { g, stand } of gerbils) g.update(dt, { speed: 0, stand: stand(t) });
  } };
}

// ---------------------------------------------------------------------------------------------------------------
// Today's look, rebuilt from hub.js's paper path: lathe stone with a 3-step nearest toon ramp and 3.5 cm normal-pushed
// ink hulls, two flat toon water discs (0x7cc8ee, emissive) that bob and pulse, env.js's paper lights and sky, linear fog.
// The game has no stream; the left draws the same ribbon in the hub's water material, which is what it would get today.
export function buildOld(scene) {
  const c = document.createElement('canvas'); c.width = 3; c.height = 1; const g2 = c.getContext('2d');
  ['#8c8c96', '#d2d2d6', '#ffffff'].forEach((h, i) => { g2.fillStyle = h; g2.fillRect(i, 0, 1, 1); });
  const grad = new THREE.CanvasTexture(c); grad.minFilter = grad.magFilter = THREE.NearestFilter; grad.generateMipmaps = false;
  const toon = (color, x = {}) => new THREE.MeshToonMaterial({ color, gradientMap: grad, ...x });
  const ink = new THREE.MeshBasicMaterial({ color: PAL.ink, side: THREE.BackSide });
  const hull = m => { let g = m.geometry.clone(); for (const k of Object.keys(g.attributes)) if (k !== 'position') g.deleteAttribute(k);
    g = mergeVertices(g, 1e-3); g.computeVertexNormals(); const p = g.attributes.position, n = g.attributes.normal;
    for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) + n.getX(i) * .035, p.getY(i) + n.getY(i) * .035, p.getZ(i) + n.getZ(i) * .035);
    const o = new THREE.Mesh(g, ink); m.add(o); };
  const add = (geo, mat, x = 0, y = 0, z = 0, inked = true) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; scene.add(m); if (inked) hull(m); return m; };

  // env.js paper: hemisphere, sun from the upper left, linear fog, a painted gradient sky
  scene.add(new THREE.HemisphereLight(0xfff4e2, 0x8aa868, 1.25));
  const sun = new THREE.DirectionalLight(0xfff0d6, 2.4); sun.position.set(-4, 8.6, 4.6).multiplyScalar(2); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 1, far: 60 }); sun.shadow.bias = -.0003; sun.shadow.normalBias = .03; sun.shadow.radius = 3;
  scene.add(sun, sun.target);
  scene.fog = new THREE.Fog(0xe8eedf, 60, 3400); scene.background = null;
  const sky = new THREE.Mesh(new THREE.SphereGeometry(300, 32, 16), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false,
    vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `varying vec3 vD; void main(){ float y = normalize(vD).y; vec3 hz = vec3(.9, .83, .67), md = vec3(.4, .71, .92), ze = vec3(.1, .39, .83);
      vec3 c = mix(hz, md, pow(smoothstep(0., .45, y), .75)); c = mix(c, ze, smoothstep(.2, 1., y)); gl_FragColor = vec4(c, 1.); }` }));
  sky.frustumCulled = false; sky.renderOrder = -10; scene.add(sky);

  const grass = new THREE.Mesh(new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: PAL.grass })); grass.receiveShadow = true; scene.add(grass);
  const plaza = new THREE.Mesh(new THREE.CircleGeometry(3.3, 40).rotateX(-Math.PI / 2), toon(0xe6d6b6)); plaza.position.y = .006; plaza.receiveShadow = true; scene.add(plaza);

  const L = pts => new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(p[0], p[1])), 28);
  add(L([[0, 0], [1.35, 0], [1.4, .4], [1.25, .48], [1.12, .48], [1.12, .12], [0, .12]]), toon(0xb9b2a6));
  add(new THREE.CylinderGeometry(.14, .2, 1.0, 12), toon(0x8f877c), 0, .6, 0);
  add(L([[0, 0], [.55, 0], [.6, .14], [.5, .16], [0, .08]]), toon(0xb9b2a6), 0, 1.05, 0);
  add(new THREE.CylinderGeometry(.05, .07, .32, 8), toon(0x8f877c), 0, 1.3, 0);
  add(new THREE.SphereGeometry(.14, 12, 10), toon(0xf6cc4e, { emissive: 0x3a2a08, emissiveIntensity: .5 }), 0, 1.56, 0, false);
  const WATER = toon(0x7cc8ee, { emissive: 0x1a4a6a, emissiveIntensity: .25 });
  const water = [[1.1, .4], [.5, 1.19]].map(([r, y]) => { const w = new THREE.Mesh(new THREE.CircleGeometry(r, 28), WATER); w.rotation.x = -Math.PI / 2; w.position.y = y; scene.add(w); return w; });
  const planter = (x, z, hue) => { add(new THREE.BoxGeometry(.7, .4, .7), toon(0xb0543a), x, .2, z); add(new THREE.BoxGeometry(.6, .06, .6), toon(0x4e8f3a), x, .42, z, false);
    for (let i = 0; i < 5; i++) add(new THREE.SphereGeometry(.08, 8, 6), toon(new THREE.Color().setHSL((hue + i * .07) % 1, .8, .6, THREE.SRGBColorSpace).getHex()), x + Math.sin(i * 2.4) * .2, .52, z + Math.cos(i * 2.4) * .2, false); };
  planter(-1.9, -1.7, 0); planter(1.9, -1.7, .55); planter(-1.9, 1.8, .85); planter(1.9, 1.8, .15);
  const st = streamGeometry(0, 200).g, sm = new THREE.Mesh(st, WATER); sm.position.y = .02; sm.receiveShadow = true; scene.add(sm);
  return { update(dt, t) { const now = t * 1000; water[0].position.y = .4 + Math.sin(now / 420) * .015; water[1].scale.setScalar(1 + Math.sin(now / 300) * .03); } };
}
