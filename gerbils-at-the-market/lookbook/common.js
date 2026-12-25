// The lookbook's shared stage. Every web/lookbook/ scene builds on this file. CC0: every line written for this game.
//
// WHY: docs/RENDERING-STUDY.md says the paper theatre looks cheap because nothing ties light, fog and sky to one mood,
// nothing grounds objects, flat toon has no grain, nothing moves. This file is that missing layer, small enough to
// lift into the game later (js/look/patch.js in the study's Phase 1).
//
// PAGE SETUP (no build step). Each page needs the import map, then one module:
//   <script type="importmap">{ "imports": { "three": "../vendor/three.module.js", "three/addons/": "../vendor/" } }</script>
//   <script type="module">
//     import { createStage, toonMat, inkOutline, blobShadow } from './common.js';
//     const stage = createStage({ title: 'Stalls', compare: false });
//     const m = new THREE.Mesh(geo, toonMat(0xd7262c)); stage.scene.add(m); inkOutline(m);
//     stage.onFrame((dt, t) => { ... });
//     stage.start();            // fits the shadow to the scene, renders, then sets window.__ready = true
//   </script>
//
// createStage({ title, compare = false, mood, camera: { target:[x,y,z], distance, yaw, pitch, maxPitch, minDist, maxDist },
//               shadowSize, background })  ->  stage
//   stage.THREE, .renderer, .scene, .camera (PerspectiveCamera), .sun (DirectionalLight), .hemi (HemisphereLight),
//   .sky (the dome mesh), .composer, .gradePass (ShaderPass; .uniforms: uExposure, uContrast, uLift, uVignette, uSat,
//   uDither), .orbit, .uniforms (the shared U below), .isTouch.
//   .onFrame(fn(dt, t))        per-frame callback, before rendering; any number.
//   .start()                   begin the loop. First rendered frame sets window.__ready = true.
//   .setMood(name) / .mixMood(a, b, k)   apply a MOOD row, or a blend of two (k 0..1); both refresh the shadow.
//   .fitShadow(objectOrBox3)   fit the sun's shadow camera tightly round it (texel-snapped) and redraw the shadow.
//   .updateShadows()           redraw the shadow map once (it never redraws by itself; shadowMap.autoUpdate = false).
//   .liveShadows = true        redraw every frame (laptop-only use; costs a scene pass).
//   .orbit.set({ target, distance, yaw, pitch })  (angles in degrees). Drag = orbit, wheel/pinch = zoom, shift-drag = pan.
//   compare:true  -> .left = { scene, camera, toneMapping, render }. Fill left.scene with the "current game" look
//                    (its own lights, fog, background); left.camera follows the orbit camera. Or set
//                    left.render = (renderer, camera, w, h) => {...} to draw it yourself (viewport and scissor are set).
//                    Left draws straight to the screen with left.toneMapping (default Neutral) and no grade.
//                    T toggles split / full new. .setSplit(bool).
//   Keys: T split/full, M next mood. URL: ?mood=dawn|noon|golden|night  ?t=<seconds> (freeze time, for shots)
//        ?split=0  ?ui=0 (hide labels)  ?hud (fps, pixel ratio, draw calls)  ?pr=<fixed pixel ratio>
//        ?cam=yaw,pitch,distance
//
// Module exports, usable before or without a stage:
//   U                       the one shared uniforms object (uTime, uWind, uSunDir, uSunColor, uFogWarm, uFogCool,
//                           uFogDensity, uFogExp, uMistDensity, uMistHeight, uSkyZenith, uSkyHorizonLift, uStars, uRes)
//   MOOD                    { dawn, noon, golden, night }: every light, fog, sky and grade number in one table
//   patchMaterial(mat, { grain, wind, fog })   join a stock material to U via onBeforeCompile. Composable, cached.
//       grain: true | { amount=.07, scale=1.6, ramp=.06 }   world-space mottle, fades by pixel footprint; on
//              MeshToonMaterial it also jitters the ramp lookup so light/shade edges are hand-cut, not ruler-straight.
//       wind:  true | { amount=.04, from=0, stiffness=2 }   bend above local y=`from`, height^stiffness weighted,
//              phase from the object's (or instance's) world position. Shadows don't sway (they're static).
//       fog:   true | 'alpha'   the mood fog: exp(-(k d)^e), warm toward the sun, cool away, low ground mist; same
//              colour function as the sky so the horizon has no seam. 'alpha' fades alpha instead (for decals).
//   toonRamp({ levels=[.38,.70,1], edges=[.40,.62], soft=.025, size=128 })  -> DataTexture for gradientMap
//   toonMat(color, { grain=true, wind, fog=true, ramp, ...materialParams })  -> patched MeshToonMaterial
//   inkOutline(mesh, { px=2.2, maxWorld=.045, color=PAL.ink, wind })  -> inverted-hull child mesh, constant screen
//       width in CSS px (capped at maxWorld metres so distant things don't turn to blobs). Smoothed normals, so
//       box corners don't split.
//   blobShadow({ radius=.5, opacity=.45, squash=1 })  -> flat soft mesh; drop at the object's feet (y ~ .01).
//   windAt(pos, t, out?)    -> { x, z, gust, flutter }: the same field as GLSL lbWindAt(vec3, float) (vec4 x,z,gust,flutter)
//   GLSL_COMMON             the shared GLSL (uniform decls, hash/noise, lbWindAt, lbFogColor) for custom ShaderMaterials:
//                           prepend it and spread U into the material's uniforms.
//   PAL, isTouch

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

export { THREE };

// The palette from docs/ART-DIRECTION.md, "The look's rules".
export const PAL = { ink: 0x3b2516, cream: 0xfbf0d4, red: 0xd7262c, yellow: 0xf2c230, blue: 0x3a7bd5, grass: 0x8cc067,
  sand: 0xe9d09c, stone: 0xb9b2a6, wood: 0xa8743f };

export const isTouch = typeof matchMedia !== 'undefined' && (matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 1);
const Q = new URLSearchParams(location.search);
const col = h => new THREE.Color(h); // hex is sRGB; THREE.Color stores linear working space, which is what shaders want

// ---------------------------------------------------------------------------------------------------------------
// MOOD: one row per time of day. Every light, the fog, the sky and the grade read from here and nowhere else.
// sunEl/sunAz in degrees. Azimuth 0 = the sun behind the default camera; the default sits left and in front, so faces
// are lit from the upper left like every drawing (ART-DIRECTION rule 3) and shadows fall back-right.
// fogWarm is the haze looking toward the sun, fogCool away from it; the sky's horizon is the same colour.
export const MOOD = {
  golden: { sun: 0xffbb76, sunI: 2.6, sunEl: 17, sunAz: -48, sky: 0x9fb6d6, ground: 0xc8904a, hemiI: 1.15,
    fogWarm: 0xf6c99a, fogCool: 0xb4bccb, fogDensity: .0105, fogExp: 1.8, mist: .06, mistH: 1.2,
    zenith: 0x7a9dcb, stars: 0, exposure: 1.0, contrast: .16, lift: 0x5a3416, liftK: .07, vignette: .26, sat: 1.05,
    wind: [.86, .5, 1.0, .7] },
  dawn: { sun: 0xffb8a4, sunI: 2.0, sunEl: 9, sunAz: 62, sky: 0xb7b4d8, ground: 0xc58a6a, hemiI: 1.1,
    fogWarm: 0xf8c2b4, fogCool: 0xb9b3cf, fogDensity: .013, fogExp: 1.7, mist: .16, mistH: 1.6,
    zenith: 0x8a90c6, stars: 0, exposure: 1.02, contrast: .12, lift: 0x4a2a3a, liftK: .08, vignette: .24, sat: 1.0,
    wind: [.5, .86, .45, .4] },
  noon: { sun: 0xfff3df, sunI: 2.9, sunEl: 58, sunAz: -30, sky: 0xa9c9ef, ground: 0xc9a466, hemiI: 1.0,
    fogWarm: 0xe6eaee, fogCool: 0xc3d4e8, fogDensity: .0075, fogExp: 2.0, mist: .02, mistH: 1.0,
    zenith: 0x5f97d8, stars: 0, exposure: .96, contrast: .14, lift: 0x3e2c18, liftK: .05, vignette: .20, sat: 1.04,
    wind: [.94, .34, .8, .6] },
  night: { sun: 0x9fb0ff, sunI: .75, sunEl: 38, sunAz: -60, sky: 0x34467a, ground: 0x6a4524, hemiI: .9,
    fogWarm: 0x46405e, fogCool: 0x1f2a48, fogDensity: .015, fogExp: 1.6, mist: .10, mistH: 1.2,
    zenith: 0x0d1530, stars: 1, exposure: 1.35, contrast: .10, lift: 0x2a1a30, liftK: .06, vignette: .34, sat: .95,
    wind: [.7, .7, .5, .3] },
};
const MOOD_ORDER = ['dawn', 'noon', 'golden', 'night'];

// ---------------------------------------------------------------------------------------------------------------
// U: the one shared uniforms object. Patched materials hold references to these very {value} objects, so writing
// U.uTime.value once a frame moves every material at once.
export const U = {
  uTime: { value: 0 },
  uWind: { value: new THREE.Vector4(.86, .5, 1, .7) },   // dirX, dirZ (unit), strength, gustiness
  uSunDir: { value: new THREE.Vector3(0, 1, 0) },         // toward the sun, world space
  uSunColor: { value: new THREE.Color() },
  uFogWarm: { value: new THREE.Color() }, uFogCool: { value: new THREE.Color() },
  uFogDensity: { value: .016 }, uFogExp: { value: 1.8 },
  uMistDensity: { value: .1 }, uMistHeight: { value: 1.4 },
  uSkyZenith: { value: new THREE.Color() }, uStars: { value: 0 },
  uRes: { value: new THREE.Vector2(1, 1) },               // drawing-buffer pixels of the view being drawn
};

// Shared GLSL. Hash and noise are ours: a fract-multiply hash (the usual sine-free idea, our constants) and trilinear
// value noise with a smoothstep fade.
export const GLSL_COMMON = /* glsl */`
uniform float uTime; uniform vec4 uWind; uniform vec3 uSunDir; uniform vec3 uSunColor;
uniform vec3 uFogWarm; uniform vec3 uFogCool; uniform float uFogDensity; uniform float uFogExp;
uniform float uMistDensity; uniform float uMistHeight; uniform vec3 uSkyZenith; uniform float uStars; uniform vec2 uRes;
float lbHash(vec3 p) {
  p = fract(p * vec3(.1239, .1571, .1093) + vec3(.37, .71, .13));
  p += dot(p, p.zxy + 23.17);
  return fract(p.x * p.y * 1.7 + p.z * (p.x + .31));
}
float lbNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  float a = mix(lbHash(i), lbHash(i + vec3(1,0,0)), f.x), b = mix(lbHash(i + vec3(0,1,0)), lbHash(i + vec3(1,1,0)), f.x);
  float c = mix(lbHash(i + vec3(0,0,1)), lbHash(i + vec3(1,0,1)), f.x), d = mix(lbHash(i + vec3(0,1,1)), lbHash(i + vec3(1,1,1)), f.x);
  return mix(mix(a, b, f.y), mix(c, d, f.y), f.z);
}
// The wind field. Band 1: a slow gust whose crests travel downwind (~2.7 m/s), its fronts bent by a cross-wind wobble
// so they don't march in ruler lines. Band 2: flutter, fast and position-phased. Mirrored exactly by windAt() in JS.
vec4 lbWindAt(vec3 p, float t) {
  vec2 d = uWind.xy; float along = dot(p.xz, d), across = dot(p.xz, vec2(-d.y, d.x));
  float g = .5 + .5 * sin(along * .35 - t * .95 + 1.7 * sin(across * .21 + t * .23));
  g = mix(.5, g * g, uWind.w);
  float fl = sin(t * 6.1 + along * 1.7 + across * 2.3) * .6 + sin(t * 9.7 + across * 3.1 - along * .9) * .4;
  float k = uWind.z * (.3 + .7 * g);
  vec2 o = d * k + vec2(-d.y, d.x) * fl * .18 * uWind.z;
  return vec4(o.x, o.y, g, fl);
}
// Haze colour seen along a view direction: warm toward the sun, cool away. The sky uses it at the horizon.
vec3 lbFogColor(vec3 dir) {
  float s = max(dot(normalize(vec3(dir.x, max(dir.y, 0.) * .5, dir.z)), normalize(vec3(uSunDir.x, 0., uSunDir.z))), 0.);
  return mix(uFogCool, uFogWarm, .12 + .88 * s * s * s);
}
`;

export function windAt(p, t, out = { x: 0, z: 0, gust: 0, flutter: 0 }) {
  const w = U.uWind.value, dx = w.x, dz = w.y;
  const along = p.x * dx + p.z * dz, across = -p.x * dz + p.z * dx;
  let g = .5 + .5 * Math.sin(along * .35 - t * .95 + 1.7 * Math.sin(across * .21 + t * .23));
  g = .5 + (g * g - .5) * w.w;
  const fl = Math.sin(t * 6.1 + along * 1.7 + across * 2.3) * .6 + Math.sin(t * 9.7 + across * 3.1 - along * .9) * .4;
  const k = w.z * (.3 + .7 * g);
  out.x = dx * k - dz * fl * .18 * w.z; out.z = dz * k + dx * fl * .18 * w.z; out.gust = g; out.flutter = fl;
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// patchMaterial: hooks stock three materials. Each feature is a define, so programs are shared per feature set.
const VERT_WORLD = /* glsl */`
{ vec4 lbP = vec4(transformed, 1.);
#ifdef USE_BATCHING
  lbP = batchingMatrix * lbP;
#endif
#ifdef USE_INSTANCING
  lbP = instanceMatrix * lbP;
#endif
  vLbWorld = (modelMatrix * lbP).xyz; }
`;
const VERT_WIND = /* glsl */`
#ifdef LB_WIND
{ mat3 lbM = mat3(modelMatrix); vec3 lbBase = vec3(0.);
#ifdef USE_INSTANCING
  lbM = lbM * mat3(instanceMatrix); lbBase = instanceMatrix[3].xyz;
#endif
  vec3 lbWB = (modelMatrix * vec4(lbBase, 1.)).xyz;
  float lbH = max(transformed.y - uLbWindFrom, 0.);
  float lbWt = pow(lbH, uLbWindStiff) * uLbWindAmt;
  vec4 lbW = lbWindAt(lbWB + (lbM * transformed) * .25, uTime);
  vec3 lbOff = vec3(lbW.x, -.25 * length(lbW.xy) * lbWt, lbW.y) * vec3(lbWt, 1., lbWt);
  transformed += inverse(lbM) * lbOff; }
#endif
`;
const FRAG_GRAIN = /* glsl */`
#ifdef LB_GRAIN
{ vec3 lbQ = vLbWorld * uLbGrainScale; float lbFp = length(fwidth(lbQ));
  float lbA = (lbNoise(lbQ) - .5) * (1. - smoothstep(.25, .9, lbFp));
  float lbB = (lbNoise(lbQ * 3.7 + 11.3) - .5) * .55 * (1. - smoothstep(.25, .9, lbFp * 3.7));
  float lbG = lbA + lbB;
  diffuseColor.rgb *= 1. + lbG * uLbGrain;
  lbRampJitter = lbG * uLbGrainRamp; }
#endif
`;
// Our own toon lookup: same contract as three's getGradientIrradiance, plus the grain's jitter on the ramp coordinate.
const FRAG_TOON = /* glsl */`
#ifdef USE_GRADIENTMAP
uniform sampler2D gradientMap;
#endif
float lbRampJitter = 0.;
vec3 getGradientIrradiance(vec3 normal, vec3 lightDirection) {
  float x = clamp(dot(normal, lightDirection) * .5 + .5 + lbRampJitter, 0., 1.);
#ifdef USE_GRADIENTMAP
  return vec3(texture2D(gradientMap, vec2(x, .5)).r);
#else
  float w = fwidth(x) * .5; return mix(vec3(.7), vec3(1.), smoothstep(.7 - w, .7 + w, x));
#endif
}
`;
const FRAG_FOG = /* glsl */`
#ifdef LB_FOG
{ vec3 lbV = vLbWorld - cameraPosition; float lbD = max(length(lbV), 1e-4);
  float lbF = 1. - exp(-pow(uFogDensity * lbD, uFogExp));
  float lbM = uMistDensity * exp(-max(vLbWorld.y, 0.) / uMistHeight) * (1. - exp(-lbD * .035));
  lbF = clamp(lbF + lbM * (1. - lbF), 0., 1.);
#ifdef LB_FOG_ALPHA
  gl_FragColor.a *= 1. - lbF;
#else
  gl_FragColor.rgb = mix(gl_FragColor.rgb, lbFogColor(lbV / lbD), lbF);
#endif
}
#endif
`;

export function patchMaterial(mat, { grain = false, wind = false, fog = false } = {}) {
  const lb = mat.userData.lb || (mat.userData.lb = { defines: new Set(), uniforms: {} });
  const u = lb.uniforms;
  if (grain) { const g = grain === true ? {} : grain; lb.defines.add('LB_GRAIN');
    u.uLbGrain = { value: g.amount ?? .07 }; u.uLbGrainScale = { value: g.scale ?? 1.6 }; u.uLbGrainRamp = { value: g.ramp ?? .06 }; }
  if (wind) { const w = wind === true ? {} : wind; lb.defines.add('LB_WIND');
    u.uLbWindAmt = { value: w.amount ?? .04 }; u.uLbWindFrom = { value: w.from ?? 0 }; u.uLbWindStiff = { value: w.stiffness ?? 2 }; }
  if (fog) { lb.defines.add('LB_FOG'); if (fog === 'alpha') lb.defines.add('LB_FOG_ALPHA'); }
  if (!lb.hooked) {
    lb.hooked = true; const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey;
    mat.onBeforeCompile = (sh, r) => {
      prev?.call(mat, sh, r);
      Object.assign(sh.uniforms, U, lb.uniforms);
      const defs = [...lb.defines].map(d => `#define ${d}`).join('\n');
      const uni = Object.keys(lb.uniforms).map(k => `uniform float ${k};`).join('\n');
      sh.vertexShader = `${defs}\n${GLSL_COMMON}\n${uni}\nvarying vec3 vLbWorld;\n` + sh.vertexShader
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + VERT_WIND)
        .replace('#include <project_vertex>', '#include <project_vertex>\n' + VERT_WORLD);
      let f = `${defs}\n${GLSL_COMMON}\n${uni}\nvarying vec3 vLbWorld;\n` + sh.fragmentShader;
      f = f.includes('#include <gradientmap_pars_fragment>') ? f.replace('#include <gradientmap_pars_fragment>', FRAG_TOON)
        : f.replace('void main() {', 'float lbRampJitter = 0.;\nvoid main() {');
      f = f.replace('#include <color_fragment>', '#include <color_fragment>\n' + FRAG_GRAIN);
      if (lb.defines.has('LB_FOG')) f = f.replace('#include <fog_fragment>', FRAG_FOG);
      sh.fragmentShader = f;
      lb.shader = sh;
    };
    mat.customProgramCacheKey = () => (prevKey ? prevKey.call(mat) : '') + '|lb:' + [...lb.defines].sort().join(',');
  }
  mat.needsUpdate = true;
  return mat;
}

// ---------------------------------------------------------------------------------------------------------------
// toonRamp: a 1-D light ramp for MeshToonMaterial.gradientMap. levels = brightness of each band, edges = where (in
// N·L*.5+.5) one band turns into the next, soft = the edge half-width (a little softness stops edge crawl).
export function toonRamp({ levels = [.38, .70, 1], edges = [.40, .62], soft = .025, size = 128 } = {}) {
  const data = new Uint8Array(size * 4);
  for (let i = 0; i < size; i++) {
    const x = (i + .5) / size; let v = levels[0];
    for (let e = 0; e < edges.length; e++) {
      const t = soft > 0 ? THREE.MathUtils.smoothstep(x, edges[e] - soft, edges[e] + soft) : (x >= edges[e] ? 1 : 0);
      v += (levels[e + 1] - levels[e]) * t;
    }
    const b = Math.round(THREE.MathUtils.clamp(v, 0, 1) * 255); data.set([b, b, b, 255], i * 4);
  }
  const tex = new THREE.DataTexture(data, size, 1, THREE.RGBAFormat);
  tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false; tex.needsUpdate = true;
  return tex;
}
let defaultRamp;
export function toonMat(color, { grain = true, wind = false, fog = true, ramp, ...params } = {}) {
  const m = new THREE.MeshToonMaterial({ color, gradientMap: ramp || (defaultRamp ||= toonRamp()), ...params });
  return patchMaterial(m, { grain, wind, fog });
}

// ---------------------------------------------------------------------------------------------------------------
// inkOutline: inverted hull. The hull's vertices are pushed out in clip space along the screen-projected normal by a
// fixed number of pixels, so the line is the same width near and far, then capped to maxWorld metres of thickness.
const inkCache = new Map(), hullGeoCache = new WeakMap();
function inkMaterial(color, px, maxWorld, wind) {
  const key = [color, px, maxWorld, wind ? JSON.stringify(wind) : 0].join('/');
  if (inkCache.has(key)) return inkCache.get(key);
  const m = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide });
  patchMaterial(m, { fog: true, wind });
  const own = { uInkPx: { value: px }, uInkMax: { value: maxWorld } };
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    prev(sh, r); Object.assign(sh.uniforms, own);
    sh.vertexShader = 'uniform float uInkPx; uniform float uInkMax; uniform float uLbDpr;\n' + sh.vertexShader.replace('#include <project_vertex>', /* glsl */`
#include <project_vertex>
{ mat3 lbNM = normalMatrix; vec3 lbObjN = normal;
#ifdef USE_INSTANCING
  lbObjN = mat3(instanceMatrix) * lbObjN;
#endif
  vec3 lbN = normalize(lbNM * lbObjN);
  vec2 lbS = (projectionMatrix * vec4(lbN, 0.)).xy * uRes;
  vec2 lbDir = length(lbS) > 1e-5 ? normalize(lbS) : vec2(0.);
  float lbPxPerM = uRes.y * projectionMatrix[1][1] * .5 / max(gl_Position.w, 1e-4);
  float lbPx = min(uInkPx * uLbDpr, uInkMax * lbPxPerM);
  gl_Position.xy += lbDir * lbPx * 2. / uRes * gl_Position.w; }`);
  };
  own.uLbDpr = dprUniform; m.userData.ink = own;
  inkCache.set(key, m); return m;
}
const dprUniform = { value: 1 };
function hullGeometry(g) {
  if (hullGeoCache.has(g)) return hullGeoCache.get(g);
  // Weld by position only, then recompute normals: a box's corners share one averaged normal, so the hull stays closed.
  const p = new THREE.BufferGeometry(); p.setAttribute('position', g.attributes.position); if (g.index) p.setIndex(g.index);
  const h = mergeVertices(p, 1e-4); h.computeVertexNormals(); hullGeoCache.set(g, h); return h;
}
export function inkOutline(mesh, { px = 2.2, maxWorld = .045, color = PAL.ink, wind = false } = {}) {
  const g = hullGeometry(mesh.geometry), m = inkMaterial(color, px, maxWorld, wind);
  let hull;
  if (mesh.isInstancedMesh) { hull = new THREE.InstancedMesh(g, m, mesh.count); hull.instanceMatrix = mesh.instanceMatrix; hull.frustumCulled = mesh.frustumCulled; }
  else hull = new THREE.Mesh(g, m);
  hull.castShadow = false; hull.receiveShadow = false; hull.userData.ink = true; hull.renderOrder = mesh.renderOrder;
  mesh.add(hull); return hull;
}

// ---------------------------------------------------------------------------------------------------------------
// blobShadow: a soft warm-dark disc. Ink-brown, not black, so it reads as shade on paper. Fades with the fog.
let blobTex;
function blobTexture() {
  if (blobTex) return blobTex;
  const n = 64, d = new Uint8Array(n * n * 4), ink = [PAL.ink >> 16, (PAL.ink >> 8) & 255, PAL.ink & 255];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const r = Math.hypot(x + .5 - n / 2, y + .5 - n / 2) / (n / 2);
    const a = Math.pow(THREE.MathUtils.clamp(1 - r, 0, 1), 1.6) * (1 - THREE.MathUtils.smoothstep(r, .85, 1));
    d.set([...ink, a * 255], (y * n + x) * 4);
  }
  blobTex = new THREE.DataTexture(d, n, n, THREE.RGBAFormat); blobTex.colorSpace = THREE.SRGBColorSpace;
  blobTex.magFilter = THREE.LinearFilter; blobTex.minFilter = THREE.LinearMipmapLinearFilter; blobTex.generateMipmaps = true; blobTex.needsUpdate = true;
  return blobTex;
}
const blobGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
export function blobShadow({ radius = .5, opacity = .45, squash = 1 } = {}) {
  const m = patchMaterial(new THREE.MeshBasicMaterial({ map: blobTexture(), transparent: true, opacity, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), { fog: 'alpha' });
  const b = new THREE.Mesh(blobGeo, m); b.scale.set(radius * 2, 1, radius * 2 * squash); b.position.y = .01;
  b.renderOrder = 1; b.userData.noFit = true; return b;
}

// ---------------------------------------------------------------------------------------------------------------
// Sky dome: a painted gradient. Horizon = the fog's colour along that direction, so far ground melts into it; zenith
// from the mood; a soft sun glow; two drifting bands of brush-streak cloud; stars at night.
function makeSky() {
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U }, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
    vertexShader: /* glsl */`varying vec3 vDir; void main() { vDir = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.); gl_Position = p.xyww; }`,
    fragmentShader: GLSL_COMMON + /* glsl */`
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir); float e = d.y;
  vec3 hz = lbFogColor(d);
  vec3 c = mix(hz, uSkyZenith, pow(smoothstep(-.02, .62, e), .75));
  float s = max(dot(d, normalize(uSunDir)), 0.);
  c += uSunColor * (pow(s, 6.) * .22 + pow(s, 60.) * .5) * (1. - uStars * .6);
  // painted cloud streaks: stretched value noise, two layers, drifting with the wind
  vec2 q = d.xz / max(e + .12, .05);
  float n = lbNoise(vec3(q.x * .55 + uTime * .006 * uWind.x, q.y * 1.9, 1.3)) * .65 + lbNoise(vec3(q * vec2(1.3, 4.2) + 7.1, uTime * .01)) * .35;
  float cl = smoothstep(.58, .78, n) * smoothstep(.02, .14, e) * (1. - smoothstep(.45, .8, e));
  vec3 cloudLit = mix(hz, uSunColor, .35 + .4 * s) + .12;
  c = mix(c, cloudLit * mix(1., .35, uStars), cl * .55);
  // stars: one hashed point per cell, only above the haze
  vec3 g = d * 180.; vec3 cell = floor(g); float h = lbHash(cell);
  float star = step(.985, h) * smoothstep(.45, .0, length(fract(g) - .5)) * smoothstep(.08, .3, e);
  c += uStars * star * vec3(.9, .9, 1.) * (.6 + .4 * sin(uTime * 2. + h * 40.));
  if (e < 0.) c = hz;
  gl_FragColor = vec4(c, 1.);
}` });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), mat);
  sky.frustumCulled = false; sky.renderOrder = -1000; sky.userData.noFit = true;
  sky.onBeforeRender = (r, s, cam) => { sky.position.copy(cam.position); sky.scale.setScalar(cam.far * .9); sky.updateMatrixWorld(); };
  return sky;
}

// ---------------------------------------------------------------------------------------------------------------
// The grade: one pass, linear HDR in, display out. Neutral tone map (written from the Khronos PBR Neutral spec), sRGB
// encode, a gentle S-curve, warm lift in the shadows, saturation trim, a soft warm vignette, triangular dither.
const GradeShader = {
  uniforms: { tDiffuse: { value: null }, uExposure: { value: 1 }, uContrast: { value: .16 }, uLift: { value: new THREE.Color() },
    uSat: { value: 1 }, uVignette: { value: .26 }, uDither: { value: 1 }, uFrame: { value: 0 }, uAspect: { value: 1 } },
  vertexShader: /* glsl */`varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
  fragmentShader: /* glsl */`
uniform sampler2D tDiffuse; uniform float uExposure, uContrast, uSat, uVignette, uDither, uFrame, uAspect; uniform vec3 uLift;
varying vec2 vUv;
vec3 neutral(vec3 c) {
  float lo = min(c.r, min(c.g, c.b));
  c -= lo < .08 ? lo - 6.25 * lo * lo : .04;
  float pk = max(c.r, max(c.g, c.b));
  if (pk < .76) return c;
  float np = 1. - .0576 / (pk - .52);
  c *= np / pk;
  return mix(c, vec3(np), 1. - 1. / (.15 * (pk - np) + 1.));
}
vec3 toSRGB(vec3 c) { c = max(c, 0.); return mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c)); }
float rnd(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main() {
  vec3 c = toSRGB(neutral(texture2D(tDiffuse, vUv).rgb * uExposure));
  c = mix(c, c * c * (3. - 2. * c), uContrast);                       // S-curve
  float l = dot(c, vec3(.2126, .7152, .0722));
  c += uLift * (1. - l) * (1. - l);                                    // warm shadow lift
  c = mix(vec3(l), c, uSat);
  vec2 v = (vUv - .5) * vec2(uAspect, 1.); float r = length(v) / length(vec2(uAspect, 1.) * .5);
  c *= mix(vec3(1.), vec3(.86, .76, .66), uVignette * smoothstep(.35, 1.05, r));
  vec2 p = gl_FragCoord.xy + uFrame * vec2(17., 31.);
  c += (rnd(p) + rnd(p + 71.3) - 1.) * uDither / 255.;                 // triangular dither, +-1 LSB
  gl_FragColor = vec4(c, 1.);
}` };

// ---------------------------------------------------------------------------------------------------------------
// Orbit camera, ours: spherical around a target, damped.
function makeOrbit(camera, dom, opt) {
  const D = THREE.MathUtils.DEG2RAD;
  const o = { target: new THREE.Vector3(...(opt.target || [0, 1, 0])), distance: opt.distance ?? 14,
    yaw: (opt.yaw ?? 28) * D, pitch: (opt.pitch ?? 24) * D, minPitch: (opt.minPitch ?? 3) * D, maxPitch: (opt.maxPitch ?? 34) * D,
    minDist: opt.minDist ?? 2, maxDist: opt.maxDist ?? 80 };
  const cam = Q.get('cam'); if (cam) { const [y, p, d] = cam.split(',').map(Number); if (!isNaN(y)) o.yaw = y * D; if (!isNaN(p)) o.pitch = p * D; if (!isNaN(d)) o.distance = d; }
  const goal = { yaw: o.yaw, pitch: o.pitch, distance: o.distance, target: o.target.clone() };
  const pts = new Map(); let pinch0 = 0, dist0 = 0;
  dom.style.touchAction = 'none';
  dom.addEventListener('pointerdown', e => { dom.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY, shift: e.shiftKey || e.button === 2 });
    if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch0 = Math.hypot(a.x - b.x, a.y - b.y); dist0 = goal.distance; } });
  dom.addEventListener('pointermove', e => {
    const p = pts.get(e.pointerId); if (!p) return; const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
    if (pts.size === 2) { const [a, b] = [...pts.values()]; const s = Math.hypot(a.x - b.x, a.y - b.y); if (pinch0 > 0) goal.distance = THREE.MathUtils.clamp(dist0 * pinch0 / s, o.minDist, o.maxDist); return; }
    if (p.shift) { const k = goal.distance * .0016, right = new THREE.Vector3(Math.cos(goal.yaw), 0, -Math.sin(goal.yaw)), fwd = new THREE.Vector3(Math.sin(goal.yaw), 0, Math.cos(goal.yaw));
      goal.target.addScaledVector(right, -dx * k).addScaledVector(fwd, -dy * k); return; }
    goal.yaw -= dx * .006; goal.pitch = THREE.MathUtils.clamp(goal.pitch + dy * .004, o.minPitch, o.maxPitch);
  });
  const up = e => { pts.delete(e.pointerId); pinch0 = 0; };
  dom.addEventListener('pointerup', up); dom.addEventListener('pointercancel', up); dom.addEventListener('contextmenu', e => e.preventDefault());
  dom.addEventListener('wheel', e => { e.preventDefault(); goal.distance = THREE.MathUtils.clamp(goal.distance * Math.exp(e.deltaY * .0012), o.minDist, o.maxDist); }, { passive: false });
  o.set = ({ target, distance, yaw, pitch } = {}) => {
    if (target) { goal.target.set(...target); o.target.copy(goal.target); }
    if (distance != null) o.distance = goal.distance = distance;
    if (yaw != null) o.yaw = goal.yaw = yaw * D;
    if (pitch != null) o.pitch = goal.pitch = THREE.MathUtils.clamp(pitch * D, o.minPitch, o.maxPitch);
    o.update(1e3);
  };
  o.update = dt => {
    const k = 1 - Math.exp(-dt * 10);
    o.yaw += (goal.yaw - o.yaw) * k; o.pitch += (goal.pitch - o.pitch) * k; o.distance += (goal.distance - o.distance) * k; o.target.lerp(goal.target, k);
    const c = Math.cos(o.pitch);
    camera.position.set(o.target.x + Math.sin(o.yaw) * c * o.distance, o.target.y + Math.sin(o.pitch) * o.distance, o.target.z + Math.cos(o.yaw) * c * o.distance);
    camera.lookAt(o.target);
  };
  o.update(1e3);
  return o;
}

// ---------------------------------------------------------------------------------------------------------------
const CSS = `
@font-face { font-family: 'Fredoka'; src: url('../fonts/Fredoka-latin.woff2') format('woff2'); font-weight: 300 700; }
html, body { margin: 0; height: 100%; overflow: hidden; background: #2a1d12; }
canvas.lb { display: block; position: fixed; inset: 0; width: 100vw; height: 100vh; }
.lb-ui { position: fixed; font: 600 15px/1.2 Fredoka, system-ui, sans-serif; color: #fbf0d4; text-shadow: 0 1px 2px #3b2516, 0 0 6px #3b2516a0;
  pointer-events: none; user-select: none; }
.lb-tag { bottom: 14px; padding: 5px 12px; border-radius: 14px; background: #3b2516c0; text-shadow: none; }
.lb-div { top: 0; bottom: 0; width: 3px; background: #3b2516; box-shadow: 0 0 0 1px #fbf0d455; }
.lb-hint { font-weight: 400; font-size: 12px; opacity: .8; }
`;

export function createStage({ title = 'Lookbook', compare = false, mood, camera: camOpt = {}, shadowSize, background } = {}) {
  document.title = 'Lookbook: ' + title;
  const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
  const showUI = Q.get('ui') !== '0';

  // No logarithmic depth: on Apple's tile GPUs it makes every fragment write depth and defeats hidden-surface removal
  // (RENDERING-STUDY section 3). Antialiasing comes from the MSAA render target, so the canvas itself needs none.
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false });
  renderer.domElement.className = 'lb'; document.body.appendChild(renderer.domElement);
  renderer.toneMapping = THREE.NoToneMapping; // the grade pass tone-maps; the left half sets its own
  renderer.info.autoReset = false; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.shadowMap.autoUpdate = false;

  // Pixel ratio. Laptop: min(dpr, 2), fixed. Touch: starts at the remembered tier (or 1.5), steps by .25 between 1
  // and min(dpr, 2) from rAF frame time, with hysteresis (Safari has no GPU timer, so frame time is all we get).
  const dpr = window.devicePixelRatio || 1, prCap = Math.min(dpr, 2), prFixed = parseFloat(Q.get('pr'));
  let pr = !isNaN(prFixed) ? prFixed : isTouch ? Math.min(prCap, parseFloat(localStorage.getItem('lb.pr')) || 1.5) : prCap;

  const scene = new THREE.Scene();
  scene.background = background != null ? col(background) : null;
  const camera = new THREE.PerspectiveCamera(camOpt.fov ?? 38, 1, .1, 400);
  const orbit = makeOrbit(camera, renderer.domElement, camOpt);

  const hemi = new THREE.HemisphereLight(0xffffff, 0xffffff, 1); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 2.5); sun.castShadow = true; scene.add(sun, sun.target);
  const ss = shadowSize || (isTouch ? 1024 : 2048);
  sun.shadow.mapSize.set(ss, ss); sun.shadow.bias = -.0004; sun.shadow.normalBias = .02; sun.shadow.radius = 3;
  const sky = makeSky(); scene.add(sky);

  const W = () => window.innerWidth, H = () => window.innerHeight;
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  const renderPass = new RenderPass(scene, camera); composer.addPass(renderPass);
  const gradePass = new ShaderPass(GradeShader); gradePass.material.toneMapped = false; composer.addPass(gradePass);

  const stage = { THREE, renderer, scene, camera, sun, hemi, sky, composer, gradePass, orbit, uniforms: U, isTouch,
    moods: MOOD, mood: null, liveShadows: false, left: null, split: false, time: 0 };

  // ---- compare
  let ui = {};
  if (compare) {
    const ls = new THREE.Scene(); ls.background = new THREE.Color(0x87a8c8);
    stage.left = { scene: ls, camera: camera.clone(), toneMapping: THREE.NeutralToneMapping, render: null };
    stage.split = Q.get('split') !== '0';
  }
  if (showUI) {
    const mk = (cls, txt) => { const d = document.createElement('div'); d.className = 'lb-ui ' + cls; d.textContent = txt; document.body.appendChild(d); return d; };
    ui.title = mk('', ''); ui.title.style.cssText = 'top:12px;left:14px;font-size:18px';
    ui.title.innerHTML = `${title} <span class="lb-hint">&nbsp;drag orbit · wheel zoom · M mood${compare ? ' · T split' : ''}</span>`;
    ui.mood = mk('', ''); ui.mood.style.cssText = 'top:12px;right:14px';
    if (compare) { ui.l = mk('lb-tag', 'current game'); ui.r = mk('lb-tag', 'new'); ui.div = mk('lb-div', ''); }
    if (Q.has('hud')) { ui.hud = mk('lb-hint', ''); ui.hud.style.cssText = 'bottom:14px;right:14px;font:12px ui-monospace,monospace'; }
  }
  const layoutUI = () => {
    if (!ui.l) return; const hw = Math.floor(W() / 2);
    ui.l.style.display = ui.div.style.display = stage.split ? '' : 'none';
    ui.l.style.left = '14px'; ui.r.style.left = stage.split ? (hw + 14) + 'px' : '14px';
    ui.div.style.left = (hw - 1) + 'px';
  };
  stage.setSplit = on => { if (!stage.left) return; stage.split = !!on; resize(); };

  function resize() {
    const w = W(), h = H(), nw = stage.split ? w - Math.floor(w / 2) : w;
    renderer.setPixelRatio(pr); renderer.setSize(w, h, false);
    composer.setPixelRatio(pr); composer.setSize(nw, h);
    camera.aspect = nw / h; camera.updateProjectionMatrix();
    U.uRes.value.set(nw * pr, h * pr); dprUniform.value = pr;
    gradePass.uniforms.uAspect.value = nw / h;
    layoutUI();
  }
  addEventListener('resize', resize);

  // ---- mood
  const tmpC = new THREE.Color();
  function applyRow(m) {
    const D = THREE.MathUtils.DEG2RAD, el = m.sunEl * D, az = m.sunAz * D + orbitYaw0;
    U.uSunDir.value.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).normalize();
    sun.color.copy(m.sunC); sun.intensity = m.sunI; U.uSunColor.value.copy(m.sunC).multiplyScalar(m.sunI / 2.6);
    hemi.color.copy(m.skyC); hemi.groundColor.copy(m.groundC); hemi.intensity = m.hemiI;
    U.uFogWarm.value.copy(m.fogWarmC); U.uFogCool.value.copy(m.fogCoolC); U.uFogDensity.value = m.fogDensity; U.uFogExp.value = m.fogExp;
    U.uMistDensity.value = m.mist; U.uMistHeight.value = m.mistH; U.uSkyZenith.value.copy(m.zenithC); U.uStars.value = m.stars;
    U.uWind.value.set(...m.wind); const l = Math.hypot(m.wind[0], m.wind[1]) || 1; U.uWind.value.x /= l; U.uWind.value.y /= l;
    // three's own fog, for any material that isn't patched: exp-squared, the average haze colour.
    tmpC.copy(m.fogWarmC).lerp(m.fogCoolC, .6);
    scene.fog = scene.fog || new THREE.FogExp2(0, 0); scene.fog.color.copy(tmpC); scene.fog.density = m.fogDensity * .8;
    const g = gradePass.uniforms; g.uExposure.value = m.exposure; g.uContrast.value = m.contrast; g.uLift.value.setRGB(...m.liftRGB.map(v => v * m.liftK)); // display-space, not linear
    g.uVignette.value = m.vignette; g.uSat.value = m.sat;
    fitShadow(lastFit);
  }
  const orbitYaw0 = (camOpt.yaw ?? 28) * THREE.MathUtils.DEG2RAD; // mood azimuths are relative to the default view
  const rowColors = r => ({ ...r, sunC: col(r.sun), skyC: col(r.sky), groundC: col(r.ground), fogWarmC: col(r.fogWarm),
    fogCoolC: col(r.fogCool), zenithC: col(r.zenith),
    liftRGB: ((h, k = Math.max(h >> 16, (h >> 8) & 255, h & 255) || 1) => [(h >> 16) / k, ((h >> 8) & 255) / k, (h & 255) / k])(r.lift) });
  stage.setMood = name => { if (!MOOD[name]) name = 'golden'; stage.mood = name; applyRow(rowColors(MOOD[name])); if (ui.mood) ui.mood.textContent = name; };
  stage.mixMood = (a, b, k) => {
    const A = rowColors(MOOD[a]), B = rowColors(MOOD[b]), m = {};
    for (const key in A) { const x = A[key], y = B[key];
      m[key] = x?.isColor ? x.clone().lerp(y, k) : Array.isArray(x) ? x.map((v, i) => v + (y[i] - v) * k) : typeof x === 'number' ? x + (y - x) * k : x; }
    stage.mood = k < .5 ? a : b; applyRow(m); if (ui.mood) ui.mood.textContent = `${a} → ${b} ${k.toFixed(2)}`;
  };

  // ---- shadow: fitted tightly round what matters, texel-snapped, drawn only when asked.
  let lastFit = null;
  function sceneBox() {
    const box = new THREE.Box3(), b = new THREE.Box3();
    scene.traverse(o => { if (o.userData.noFit || o.userData.ink) return; if (o.isMesh && o.castShadow && o.geometry) {
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); b.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld); box.union(b); } });
    return box;
  }
  function fitShadow(what) {
    lastFit = what || null;
    scene.updateMatrixWorld(true);
    const box = what?.isBox3 ? what : what ? new THREE.Box3().setFromObject(what) : sceneBox();
    if (box.isEmpty()) box.set(new THREE.Vector3(-10, 0, -10), new THREE.Vector3(10, 4, 10));
    const sph = box.getBoundingSphere(new THREE.Sphere()), r = Math.max(sph.radius, .5), dir = U.uSunDir.value;
    const basis = new THREE.Matrix4().lookAt(new THREE.Vector3(), dir.clone().negate(), Math.abs(dir.y) > .99 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0));
    const inv = basis.clone().transpose(); // rotation only
    const c = sph.center.clone().applyMatrix4(inv), texel = 2 * r / sun.shadow.mapSize.x;
    c.x = Math.round(c.x / texel) * texel; c.y = Math.round(c.y / texel) * texel; c.applyMatrix4(basis);
    sun.target.position.copy(c); sun.position.copy(c).addScaledVector(dir, r + 5);
    const sc = sun.shadow.camera; sc.left = -r; sc.right = r; sc.top = r; sc.bottom = -r; sc.near = .5; sc.far = 2 * r + 10; sc.updateProjectionMatrix();
    sun.target.updateMatrixWorld(); sun.updateMatrixWorld();
    renderer.shadowMap.needsUpdate = true;
  }
  stage.fitShadow = fitShadow;
  stage.updateShadows = () => { renderer.shadowMap.needsUpdate = true; };

  // ---- loop
  const cbs = []; stage.onFrame = fn => { cbs.push(fn); return stage; };
  const frozen = parseFloat(Q.get('t'));
  let last = 0, frames = 0, acc = 0, accN = 0, goodWins = 0, hudAcc = 0, hudN = 0, started = false;
  function adapt(dt) {
    if (!isTouch || !isNaN(prFixed) || frames < 40) return;
    acc += dt; accN++; if (acc < 1) return;
    const ms = acc / accN * 1000; acc = 0; accN = 0;
    if (ms > 18.5 && pr > 1) { pr = Math.max(1, pr - .25); goodWins = 0; localStorage.setItem('lb.pr', pr); resize(); }
    else if (ms < 12.5 && pr < prCap) { if (++goodWins >= 3) { pr = Math.min(prCap, pr + .25); goodWins = 0; localStorage.setItem('lb.pr', pr); resize(); } }
    else goodWins = 0;
  }
  function frame(now) {
    requestAnimationFrame(frame);
    const t = now / 1000, dt = last ? Math.min(t - last, .1) : 1 / 60; last = t;
    renderer.info.reset();
    stage.time = isNaN(frozen) ? stage.time + dt : frozen; U.uTime.value = stage.time;
    orbit.update(dt);
    for (const f of cbs) f(dt, stage.time);
    if (stage.liveShadows) renderer.shadowMap.needsUpdate = true;
    gradePass.uniforms.uFrame.value = isNaN(frozen) ? frames % 64 : 0;
    const w = W(), h = H();
    if (stage.split && stage.left) {
      const hw = Math.floor(w / 2), L = stage.left;
      renderer.setScissorTest(true);
      renderer.setViewport(0, 0, hw, h); renderer.setScissor(0, 0, hw, h);
      L.camera.copy(camera); L.camera.aspect = hw / h; L.camera.updateProjectionMatrix();
      renderer.toneMapping = L.toneMapping;
      if (L.render) L.render(renderer, L.camera, hw, h); else renderer.render(L.scene, L.camera);
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.setViewport(hw, 0, w - hw, h); renderer.setScissor(hw, 0, w - hw, h);
      composer.render(dt);
      renderer.setScissorTest(false); renderer.setViewport(0, 0, w, h);
    } else composer.render(dt);
    frames++; adapt(dt);
    if (ui.hud) { hudAcc += dt; hudN++; if (hudAcc > .5) { const i = renderer.info.render;
      ui.hud.textContent = `${(hudN / hudAcc).toFixed(0)} fps  ${(hudAcc / hudN * 1000).toFixed(1)} ms  pr ${pr}  calls ${i.calls}  tris ${(i.triangles / 1000).toFixed(0)}k`; hudAcc = 0; hudN = 0; } }
    if (frames === 2) window.__ready = true; // frame 1 compiles; frame 2 is a real picture
  }
  stage.start = () => { if (started) return stage; started = true; resize(); fitShadow(lastFit); requestAnimationFrame(frame); return stage; };

  addEventListener('keydown', e => {
    if (e.key === 't' || e.key === 'T') stage.setSplit(!stage.split);
    if (e.key === 'm' || e.key === 'M') stage.setMood(MOOD_ORDER[(MOOD_ORDER.indexOf(stage.mood) + 1) % MOOD_ORDER.length]);
  });

  resize();
  stage.setMood(Q.get('mood') || mood || 'golden');
  return stage;
}
