// look.js: the storybook look for the whole game. Lifted from the lookbook's stage (web/lookbook/common.js, which keeps
// its own copy) and adapted to the game's 2 km valley. CC0: every line written for this game.
//
// WHY: docs/RENDERING-STUDY.md. The paper theatre looked cheap because nothing tied light, fog and sky to one mood,
// nothing grounded objects, flat toon had no grain and nothing moved. This file is that layer: one mood table, one
// shared uniforms object every patched material reads, a fog and sky that share one colour function, one grade pass.
//
// IMPORT (from any file under web/js/):
//   import { U, MOOD, setMood, mixMood, patchMaterial, toonMat, toonRamp, inkOutline, blobShadow, windAt, GLSL_COMMON,
//            PAL, isTouch, lite, createLook } from './look/look.js';      // from web/js/art/: '../look/look.js'
//
// MATERIALS (usable before or without createLook):
//   U                 the shared uniforms (uTime, uWind, uSunDir, uSunColor, uFogWarm, uFogCool, uFogDensity, uFogExp,
//                     uMistDensity, uMistHeight, uSkyZenith, uStars, uRes). createLook writes them every frame.
//   MOOD              { golden, dawn, noon, night }: every light, fog, sky and grade number in one table.
//   setMood(name)     apply a MOOD row (unknown name -> golden) to U and to the live look's lights and grade.
//   mixMood(a, b, k)  apply a blend of two rows, k 0..1 (a day cycle, a lantern-night ending).
//   patchMaterial(mat, { grain, wind, fog })  join a stock three material to U via onBeforeCompile; composable, cached.
//       grain: true | { amount=.07, scale=1.6, ramp=.06 }  world-space mottle fading by pixel footprint; on toon it also
//              jitters the ramp so light/shade edges look hand-cut.
//       wind:  true | { amount=.04, from=0, stiffness=2 }   bend above local y=from, phase from world position.
//       fog:   true | 'alpha'   the mood fog (exp(-(k d)^e), warm toward the sun, cool away, low mist). 'alpha' fades
//              alpha instead, for decals. Unpatched materials still get three's FogExp2 in the average haze colour.
//   toonRamp({ levels=[.38,.70,1], edges=[.40,.62], soft=.025 })  -> DataTexture for MeshToonMaterial.gradientMap
//   toonMat(color, { grain=true, wind, fog=true, ramp, ...params }) -> patched MeshToonMaterial
//   inkOutline(mesh, { px=2.2, maxWorld=.045, color=PAL.ink, wind }) -> inverted-hull child, constant px width
//   blobShadow({ radius=.5, opacity=.45, squash=1 })  -> soft ink-brown disc; add it at an object's feet (y ~ .01)
//   windAt(pos, t, out?) -> { x, z, gust, flutter }   the JS twin of GLSL lbWindAt(vec3, float)
//   GLSL_COMMON       uniform decls, lbHash, lbNoise, lbWindAt, lbFogColor for custom ShaderMaterials: prepend it and
//                     spread U into the material's uniforms ({ ...U, ...yours }).
//   PAL, isTouch, lite  palette; a touch-first screen; the light path (touch, or ?lite=1): fewer instances, cheaper
//                     shaders. ?lite=0 forces the full path on a touch screen.
//
// THE LOOK: createLook({ renderer, scene, camera, sun?, hemi?, oldSky?, viewYaw=-90, fogScale=.27, sunLift=30, mood }) -> look
//   Installs: renderer settings (no tone mapping on the canvas: the grade does it; PCF soft shadows, drawn on demand),
//   the mood lights (adapts the given sun/hemi, else makes its own), the painted sky dome (hides oldSky), exp fog and
//   mist, the composer (MSAA HalfFloat target -> grade pass), the adaptive pixel ratio on touch.
//   viewYaw: the game camera's usual yaw in degrees (camera at -x looking up the road = -90), so a mood's sun azimuth
//   lights faces from the upper left. sunLift (degrees): elevation becomes sunLift + el * (1 - sunLift/90), so golden
//   hour's 17 degrees is 41 in the game (a 5 m lamp post at 17 degrees threw a 16 m line across the street). fogScale: the lookbook's densities are for a 30 m diorama; the valley needs ~1/4.
//   Fog thins as the camera climbs (haze is a low layer), so the Long Road's high chart shot still sees its rows.
//   look.composer               the EffectComposer (RenderPass, gradePass)
//   look.gradePass              uniforms uExposure, uContrast, uLift, uSat, uVignette, uDither
//   look.render(dt)             advance U.uTime, follow the shadow, render. Sets window.__ready after the 2nd frame.
//   look.setMood(name)          as setMood
//   look.fitShadow(box)         fit the shadow round a Box3 or Object3D (fixed); fitShadow(null) -> follow again
//   look.updateShadows()        redraw the shadow map on the next render (call after placing or moving static things)
//   look.follow                 a Vector3 the shadow box follows (main sets the player's position); it re-centres in
//                               4 m steps, so a still scene never redraws its shadow.
//   look.liveShadows            true -> redraw every frame (default on laptops: movers cast real shadows).
//   look.shadowHz               on lite, how often the map redraws while not live (default 10; 0 = on change only,
//                               once every mover carries a blobShadow and casts none).
//   look.setSize(w, h), look.pixelRatio, look.sun, look.hemi, look.sky, look.time, look.mood
//   look.dispose()
//   URL: ?mood=golden|dawn|noon|night  ?lite=1  ?dpr=<fixed pixel ratio>  ?liveshadows=0|1  ?looktime=<s> (frozen)

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

// The palette from docs/ART-DIRECTION.md, "The look's rules".
export const PAL = { ink: 0x3b2516, cream: 0xfbf0d4, red: 0xd7262c, yellow: 0xf2c230, blue: 0x3a7bd5, grass: 0x8cc067,
  sand: 0xe9d09c, stone: 0xb9b2a6, wood: 0xa8743f };

export const isTouch = new URLSearchParams(location.search).has('touch') || typeof matchMedia !== 'undefined' && (matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 1);
const Q = new URLSearchParams(location.search);
// The light path: a touch-first screen (the iPad mini), or ?lite=1; ?lite=0 forces the full path.
export const lite = Q.get('lite') === '1' || (isTouch && Q.get('lite') !== '0');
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
// The wind field. Band 1: a slow gust whose crests travel downwind (~2 m/s), its fronts bent by a cross-wind wobble
// so they don't march in ruler lines. Band 2: flutter, position-phased, kept slow and small (about 0.5-0.85 Hz: calm
// motion for the four-year-old, docs/SIMPLE.md rule 5; it was about 1-1.5 Hz). Mirrored exactly by windAt() in JS.
vec4 lbWindAt(vec3 p, float t) {
  vec2 d = uWind.xy; float along = dot(p.xz, d), across = dot(p.xz, vec2(-d.y, d.x));
  float g = .5 + .5 * sin(along * .35 - t * .7 + 1.7 * sin(across * .21 + t * .23));
  g = mix(.5, g * g, uWind.w);
  float fl = sin(t * 3.4 + along * 1.7 + across * 2.3) * .6 + sin(t * 5.3 + across * 3.1 - along * .9) * .4;
  float k = uWind.z * (.3 + .7 * g);
  vec2 o = d * k + vec2(-d.y, d.x) * fl * .11 * uWind.z;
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
  let g = .5 + .5 * Math.sin(along * .35 - t * .7 + 1.7 * Math.sin(across * .21 + t * .23));
  g = .5 + (g * g - .5) * w.w;
  const fl = Math.sin(t * 3.4 + along * 1.7 + across * 2.3) * .6 + Math.sin(t * 5.3 + across * 3.1 - along * .9) * .4;
  const k = w.z * (.3 + .7 * g);
  out.x = dx * k - dz * fl * .11 * w.z; out.z = dz * k + dx * fl * .11 * w.z; out.gust = g; out.flutter = fl;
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
  const h = mergeVertices(p, 1e-4); h.computeVertexNormals(); hullGeoCache.set(g, h);
  // The hull's GPU buffers live as long as the source's: whoever disposes the source (a per-run pool) frees the hull too.
  g.addEventListener('dispose', function free() { g.removeEventListener('dispose', free); hullGeoCache.delete(g); h.dispose(); });
  return h;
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
  c += uStars * star * vec3(.9, .9, 1.) * (.75 + .25 * sin(uTime * 1.5 + h * 40.));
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
// Mood state. setMood/mixMood work before createLook (they set U); the live look also gets its lights and grade.
const tmpC = new THREE.Color();
const rowColors = r => ({ ...r, sunC: col(r.sun), skyC: col(r.sky), groundC: col(r.ground), fogWarmC: col(r.fogWarm),
  fogCoolC: col(r.fogCool), zenithC: col(r.zenith),
  liftRGB: ((h, k = Math.max(h >> 16, (h >> 8) & 255, h & 255) || 1) => [(h >> 16) / k, ((h >> 8) & 255) / k, (h & 255) / k])(r.lift) });
let active = null, moodRow = null, moodName = 'golden';

function applyRow(m) {
  moodRow = m;
  const lift = active ? active.sunLift : 0; // the game raises the sun (see createLook's sunLift); 0 = the lookbook's angles
  const D = THREE.MathUtils.DEG2RAD, el = (lift + m.sunEl * (1 - lift / 90)) * D, az = m.sunAz * D + (active ? active.viewYaw : 0);
  U.uSunDir.value.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).normalize();
  U.uSunColor.value.copy(m.sunC).multiplyScalar(m.sunI / 2.6);
  U.uFogWarm.value.copy(m.fogWarmC); U.uFogCool.value.copy(m.fogCoolC); U.uFogExp.value = m.fogExp;
  U.uMistDensity.value = m.mist; U.uMistHeight.value = m.mistH; U.uSkyZenith.value.copy(m.zenithC); U.uStars.value = m.stars;
  U.uWind.value.set(...m.wind); const l = Math.hypot(m.wind[0], m.wind[1]) || 1; U.uWind.value.x /= l; U.uWind.value.y /= l;
  U.uFogDensity.value = m.fogDensity * (active ? active.fogScale : 1);
  active?.applyMood(m);
}
export function setMood(name) {
  if (!MOOD[name]) name = 'golden'; moodName = name; applyRow(rowColors(MOOD[name]));
}
export function mixMood(a, b, k) {
  const A = rowColors(MOOD[a] || MOOD.golden), B = rowColors(MOOD[b] || MOOD.golden), m = {};
  for (const key in A) { const x = A[key], y = B[key];
    m[key] = x?.isColor ? x.clone().lerp(y, k) : Array.isArray(x) ? x.map((v, i) => v + (y[i] - v) * k) : typeof x === 'number' ? x + (y - x) * k : x; }
  moodName = k < .5 ? a : b; applyRow(m);
}

// ---------------------------------------------------------------------------------------------------------------
// createLook: the game's stage. One per renderer.
export function createLook({ renderer, scene, camera, sun, hemi, oldSky, viewYaw = -90, fogScale = .27, sunLift = 30, mood } = {}) {
  const D = THREE.MathUtils.DEG2RAD;
  // No logarithmic depth and no canvas antialias: the MSAA target antialiases (create the renderer with
  // antialias:false). The grade pass tone-maps, so the canvas has none.
  renderer.toneMapping = THREE.NoToneMapping; renderer.toneMappingExposure = 1; renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.shadowMap.autoUpdate = false;
  scene.environment = null;

  const ownLights = [];
  if (!hemi) { hemi = new THREE.HemisphereLight(0xffffff, 0xffffff, 1); scene.add(hemi); ownLights.push(hemi); }
  if (!sun) { sun = new THREE.DirectionalLight(0xffffff, 2.5); scene.add(sun, sun.target); ownLights.push(sun, sun.target); }
  sun.castShadow = true; sun.userData.look = true; // env.update leaves a look-owned sun where the look puts it
  const ss = lite ? 1024 : 2048;
  if (sun.shadow.mapSize.x !== ss) { sun.shadow.mapSize.set(ss, ss); sun.shadow.map?.dispose(); sun.shadow.map = null; }
  sun.shadow.bias = -.0004; sun.shadow.normalBias = .03; sun.shadow.radius = 3;
  // (integration) a touch lighter than the lookbook: the game's wide, low shots put whole buildings' shadows across the
  // cobbles, and at full strength they read near-black; .8 keeps the shape and lets the warm fill show through
  sun.shadow.intensity = .8;
  if (oldSky) oldSky.visible = false;
  const sky = makeSky(); scene.add(sky);

  // Pixel ratio. Laptop: min(dpr, 2), fixed. Touch: starts at the remembered tier (or 1.5) and steps by .25 between 1
  // and min(dpr, 2) from rAF frame time, with hysteresis (Safari has no GPU timer, so frame time is all we get).
  const dpr = window.devicePixelRatio || 1, prCap = Math.min(dpr, 2), prFixed = parseFloat(Q.get('dpr'));
  // (integration) the laptop adapts too, from min(dpr, 2) down to 1, not remembered: a retina screen at 2 is four
  // times the pixels, and the finished street or a big heist can push the frame past 16.7 ms there.
  const PR_KEY = isTouch ? 'gatm.pr' : 'gatm.prL';
  let pr = prFixed > 0 ? prFixed : isTouch ? Math.min(prCap, parseFloat(localStorage.getItem(PR_KEY)) || 1.5) : prCap;   // the laptop starts sharp every visit (a 60 Hz screen never reports the headroom to step back up)

  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  const gradePass = new ShaderPass(GradeShader); gradePass.material.toneMapped = false; composer.addPass(gradePass);

  const liveQ = Q.get('liveshadows'), frozen = parseFloat(Q.get('looktime'));
  const look = { composer, gradePass, sun, hemi, sky, viewYaw: viewYaw * D, fogScale, sunLift, follow: null,
    liveShadows: liveQ ? liveQ !== '0' : !lite, shadowHz: 10, time: 0, get mood() { return moodName; }, get pixelRatio() { return pr; } };
  let w = 0, h = 0;
  function resize(nw = window.innerWidth, nh = window.innerHeight) {
    w = nw; h = nh;
    renderer.setPixelRatio(pr); renderer.setSize(w, h, false);
    composer.setPixelRatio(pr); composer.setSize(w, h);
    U.uRes.value.set(w * pr, h * pr); dprUniform.value = pr;
    gradePass.uniforms.uAspect.value = w / h;
  }
  look.setSize = (nw, nh) => resize(nw, nh);

  // ---- mood: lights, three's fog for unpatched materials, the grade
  let fogBase = .01;
  look.applyMood = m => {
    sun.color.copy(m.sunC); sun.intensity = m.sunI;
    hemi.color.copy(m.skyC); hemi.groundColor.copy(m.groundC); hemi.intensity = m.hemiI;
    tmpC.copy(m.fogWarmC).lerp(m.fogCoolC, .6);
    if (!scene.fog?.isFogExp2) scene.fog = new THREE.FogExp2(0, 0);
    scene.fog.color.copy(tmpC); fogBase = m.fogDensity * fogScale;
    const g = gradePass.uniforms; g.uExposure.value = m.exposure; g.uContrast.value = m.contrast;
    g.uLift.value.setRGB(...m.liftRGB.map(v => v * m.liftK)); // display-space, not linear
    g.uVignette.value = m.vignette; g.uSat.value = m.sat;
    placeShadow(true);
  };
  look.setMood = name => setMood(name);

  // ---- shadow: one sun, fitted round a fixed box or round a box that follows `look.follow` in 4 m steps,
  // texel-snapped, drawn only when something asks (or every frame when liveShadows).
  const FOLLOW_R = lite ? 26 : 32, FOLLOW_STEP = 4;
  let fixedBox = null, dirty = true, sinceShadow = 0;
  const fc = new THREE.Vector3(Infinity, 0, 0), sph = new THREE.Sphere(), box = new THREE.Box3(), basis = new THREE.Matrix4(),
    inv = new THREE.Matrix4(), cv = new THREE.Vector3(), up = new THREE.Vector3(), negDir = new THREE.Vector3(), zero = new THREE.Vector3();
  function fitSphere(center, r) {
    const dir = U.uSunDir.value;
    up.set(0, Math.abs(dir.y) > .99 ? 0 : 1, Math.abs(dir.y) > .99 ? 1 : 0);
    basis.lookAt(zero, negDir.copy(dir).negate(), up); inv.copy(basis).transpose(); // rotation only
    const texel = 2 * r / sun.shadow.mapSize.x;
    cv.copy(center).applyMatrix4(inv); cv.x = Math.round(cv.x / texel) * texel; cv.y = Math.round(cv.y / texel) * texel; cv.applyMatrix4(basis);
    sun.target.position.copy(cv); sun.position.copy(cv).addScaledVector(dir, r + 20);
    const sc = sun.shadow.camera; sc.left = -r; sc.right = r; sc.top = r; sc.bottom = -r; sc.near = 1; sc.far = 2 * r + 40; sc.updateProjectionMatrix();
    sun.target.updateMatrixWorld(); sun.updateMatrixWorld();
    dirty = true;
  }
  function placeShadow(force) {
    if (fixedBox) { fixedBox.getBoundingSphere(sph); fitSphere(sph.center, Math.max(sph.radius, .5)); return; }
    const f = look.follow; if (!f) { if (force) { sph.center.set(0, 0, 0); fitSphere(sph.center, FOLLOW_R); } return; }
    if (!force && Math.abs(f.x - fc.x) < FOLLOW_STEP && Math.abs(f.z - fc.z) < FOLLOW_STEP && Math.abs(f.y - fc.y) < FOLLOW_STEP) return;
    fc.set(Math.round(f.x / FOLLOW_STEP) * FOLLOW_STEP, Math.round(f.y / FOLLOW_STEP) * FOLLOW_STEP, Math.round(f.z / FOLLOW_STEP) * FOLLOW_STEP);
    sph.center.set(fc.x, fc.y + 2, fc.z); fitSphere(sph.center, FOLLOW_R);
  }
  look.fitShadow = what => {
    if (!what) { fixedBox = null; fc.set(Infinity, 0, 0); placeShadow(true); return; }
    scene.updateMatrixWorld();
    fixedBox = what.isBox3 ? box.copy(what) : box.setFromObject(what);
    if (fixedBox.isEmpty()) fixedBox.set(new THREE.Vector3(-10, 0, -10), new THREE.Vector3(10, 4, 10));
    placeShadow(true);
  };
  look.updateShadows = () => { dirty = true; };

  // ---- frame
  let frames = 0, acc = 0, accN = 0, goodWins = 0, badWins = 0;
  function adapt(dt) {
    if (prFixed > 0 || frames < 40 || document.hidden) return;
    acc += dt; accN++; if (acc < 1) return;
    const ms = acc / accN * 1000; acc = 0; accN = 0;
    if (ms > 18.5 && pr > 1 && (isTouch || ++badWins >= 3)) { pr = Math.max(1, pr - .25); goodWins = badWins = 0; isTouch && localStorage.setItem(PR_KEY, pr); resize(w, h); }
    else if (ms < 12.5 && pr < prCap) { if (++goodWins >= 3) { pr = Math.min(prCap, pr + .25); goodWins = 0; isTouch && localStorage.setItem(PR_KEY, pr); resize(w, h); } }
    else { goodWins = 0; if (ms <= 18.5) badWins = 0; }   // the laptop steps down only after three slow seconds in a row (a level's shader compile is one)
  }
  look.render = (dt = 1 / 60) => {
    look.time = isNaN(frozen) ? look.time + dt : frozen; U.uTime.value = look.time;
    // Haze is a low layer: thinner as the camera climbs (x1 at 10 m, x1/5.5 at 100 m), so the chart shot sees its rows.
    const k = 1 / (1 + Math.max(0, camera.position.y - 10) / 20);
    U.uFogDensity.value = fogBase * k; if (scene.fog?.isFogExp2) scene.fog.density = fogBase * k * .8;
    placeShadow(false);
    sinceShadow += dt;
    if (look.liveShadows || (lite && look.shadowHz > 0 && sinceShadow >= 1 / look.shadowHz)) dirty = true;
    if (dirty) { renderer.shadowMap.needsUpdate = true; dirty = false; sinceShadow = 0; }
    gradePass.uniforms.uFrame.value = isNaN(frozen) ? frames % 64 : 0;
    composer.render(dt);
    frames++; adapt(dt);
    if (frames === 2) window.__ready = true; // frame 1 compiles; frame 2 is a real picture
  };
  look.dispose = () => {
    if (active === look) active = null;
    scene.remove(sky); sky.geometry.dispose(); sky.material.dispose();
    for (const o of ownLights) scene.remove(o);
    if (oldSky) oldSky.visible = true;
    sun.userData.look = false; renderer.shadowMap.autoUpdate = true;
    composer.dispose?.(); target.dispose(); gradePass.material.dispose();
  };

  active = look;
  resize();
  setMood(Q.get('mood') || mood || moodName);
  return look;
}
