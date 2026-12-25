// trail.js — the arrows on the ground. A row of flat chevrons that pulse in a wave toward the far end so a five-year-old can
// see which way to go. One InstancedMesh.
// Simple pass (docs/SIMPLE.md, 11/24): the arrows are out of play. The one beacon (look/guide.js) points the way instead;
// approach.js and fight.js no longer call createTrail. The file stays for the storybook pass below (and the lookbook).
//   set(x0, x1, z = 0)         lays the row along the road (z fixed), pointing from x0 toward x1
//   setPath(ax, az, bx, bz)    lays it along any segment, each chevron pointing from a toward b
//   show(v), update(now), dispose()
//
// It also holds the levels' storybook pass (approach, fight, takedowns, shatter, unroll all import trail.js already), the
// lookbook's look (web/lookbook/billionaire.js) for the things those files build from stock materials:
//   storyOn()                   true when the storybook look is live (paper art, not ?storybook=0, not ?art=old)
//   storyMat(mat)               a stock Standard / Physical / Lambert / Phong material -> the look's toon (warm three-step ramp,
//                               world grain, the mood's fog), one per source material, so shared stays shared and a material
//                               an animation writes (emissiveIntensity, opacity, color) is still that object's own. Metal and
//                               gloss get the lookbook's warm cel rim; printed art (a map) a lighter ramp so it never goes muddy.
//                               Unchanged when the look is off.
//   storyDress(root, o)         every mesh under root to storyMat, ink on the solid ones big enough to carry a line (lite: only
//                               the big ones, and those alone cast shadows). o.ink=false skips the ink, o.skip = objects left alone.
//   storyBlob(parent, x, z, r, o)   a soft ink-brown contact shadow (look.blobShadow) at (x, z); null when the look is off
import * as THREE from 'three';
import { artMode, arrowTrailParts } from './art/paper-props.js';
import { patchMaterial, toonRamp, inkOutline, blobShadow, lite } from './look/look.js';
const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _c = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);
function chevronGeometry() {
  const sh = new THREE.Shape(); sh.moveTo(-.45, -.5); sh.lineTo(.15, 0); sh.lineTo(-.45, .5); sh.lineTo(-.2, .5); sh.lineTo(.45, 0); sh.lineTo(-.2, -.5); sh.closePath();
  // the shape's tip is at +x; rotateX(-90°) lays it flat in the xz plane and keeps the tip at +x (a yaw of 0 points up the road)
  const g = new THREE.ShapeGeometry(sh); g.rotateX(-Math.PI / 2); return g;
}
export function createTrail(scene, { max = 40, color = 0xf2c230, pitch = 2.2, size = 1 } = {}) {
  // paper mode: the painted arrow (art/sprites/arrow.svg, shared geometry and material); old mode: the flat chevron
  const pp = artMode() === 'paper' ? arrowTrailParts() : null;
  const mesh = pp ? new THREE.InstancedMesh(pp.geometry, pp.material, max)
    : new THREE.InstancedMesh(chevronGeometry(), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: .9, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), max);
  mesh.frustumCulled = false; mesh.renderOrder = 2; mesh.visible = false; scene.add(mesh);
  // storybook: a soft ink shadow under each arrow (one more instanced draw sharing the arrows' matrices), so the painted
  // arrows sit on the road like the lookbook's cut-outs instead of floating over it
  let under = null;
  if (pp && storyOn()) {
    const b = blobShadow({ radius: .5, opacity: .32, squash: .62 });
    under = new THREE.InstancedMesh(b.geometry, b.material, max); under.instanceMatrix = mesh.instanceMatrix; under.frustumCulled = false; under.renderOrder = 1;
    under.position.set(.04, -.025, -.05); mesh.add(under);   // nudged down-right of each arrow (the sun is upper left), just above the road
  }
  let n = 0, x0 = 0, z0 = 0, ux = 1, uz = 0, yaw = 0; const base = new THREE.Color(color), dim = base.clone().multiplyScalar(.45);
  const api = {
    mesh,
    set(xa, xb, z = 0) { return api.setPath(xa, z, xb, z); },
    setPath(ax, az, bx, bz) {
      const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
      x0 = ax; z0 = az; if (len > 1e-6) { ux = dx / len; uz = dz / len; } yaw = Math.atan2(-uz, ux);   // a yaw θ about +y turns +x into (cos θ, 0, -sin θ)
      n = Math.min(max, Math.max(1, Math.floor(len / pitch)));
      for (let i = n; i < max; i++) { _m.makeScale(0, 0, 0); mesh.setMatrixAt(i, _m); } api.update(0); mesh.count = max; if (under) under.count = max; return api;
    },
    show(v) { mesh.visible = !!v; return api; },
    update(now) {
      if (!mesh.visible) return; const T = now / 1000; _q.setFromAxisAngle(UP, yaw);
      for (let i = 0; i < n; i++) { const w = Math.sin(T * 4 - i * .9) * .5 + .5; const k = size * (.8 + .3 * w); _p.set(x0 + ux * (i + .5) * pitch, .04, z0 + uz * (i + .5) * pitch); _s.set(k, 1, k); _m.compose(_p, _q, _s); mesh.setMatrixAt(i, _m); mesh.setColorAt(i, _c.copy(dim).lerp(base, w)); }
      mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    },
    dispose() { scene.remove(mesh); if (under) under.material.dispose(); if (!pp) { mesh.geometry.dispose(); mesh.material.dispose(); } },
  };
  return api;
}

// ---------------------------------------------------------------------------------------------------------------
// The storybook pass for the levels (see the header).
const Q = new URLSearchParams(location.search);
export const storyOn = () => artMode() === 'paper' && Q.get('storybook') !== '0';
let RAMP = null, PRINT = null;
const ramps = () => { if (!RAMP) { RAMP = toonRamp({ levels: [.42, .72, 1], edges: [.42, .6], soft: .03 }); PRINT = toonRamp({ levels: [.72, .9, 1], edges: [.32, .52], soft: .04 }); } };
const WHITE = new THREE.Color(1, 1, 1);
// the lookbook's warm cel rim on the sun side (billionaire.js rim): gold, chrome and gloss catch the low sun
function rimLit(mat, k) {
  const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey;
  mat.onBeforeCompile = (sh, r) => { prev?.call(mat, sh, r); sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `
{ vec3 rV = normalize(vViewPosition), rN = normalize(normal), rS = normalize((viewMatrix * vec4(uSunDir, 0.)).xyz);
  float rF = smoothstep(.5, .62, 1. - clamp(dot(rN, rV), 0., 1.)) * smoothstep(-.1, .45, dot(rN, rS));
  outgoingLight += uSunColor * diffuseColor.rgb * rF * ${k.toFixed(2)}; }
#include <opaque_fragment>`); };
  mat.customProgramCacheKey = () => (prevKey ? prevKey.call(mat) : '') + '|lvrim' + k; mat.needsUpdate = true; return mat;
}
const storyCache = new WeakMap();
export function storyMat(m) {
  if (!m || !storyOn()) return m;
  const hit = storyCache.get(m); if (hit) return hit;
  if (!(m.isMeshStandardMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial)) return m;
  ramps();
  const flat = m.map?.userData?.flat, color = new THREE.Color().copy(m.color ?? WHITE); if (flat) color.multiply(_c.set(flat));
  const metal = (m.metalness ?? 0) > .4, gloss = metal || (m.clearcoat ?? 0) > .5, glass = gloss && m.transparent;
  if (metal) color.lerp(WHITE, .14);   // metal reads lighter on a toon ramp with nothing to reflect
  const map = flat ? null : m.map;
  const t = new THREE.MeshToonMaterial({ color, map, gradientMap: map ? PRINT : RAMP, emissive: m.emissive ?? 0x000000, emissiveMap: m.emissiveMap || null,
    emissiveIntensity: m.emissiveIntensity ?? 1, transparent: m.transparent, opacity: m.opacity ?? 1, alphaTest: m.alphaTest || 0, side: m.side,
    depthWrite: m.depthWrite, vertexColors: m.vertexColors, wireframe: m.wireframe, alphaMap: m.alphaMap || null });
  t.name = m.name; t.userData = { ...m.userData, story: true };
  patchMaterial(t, { grain: map || glass ? (map ? { amount: .03, scale: 10 } : false) : { amount: flat ? .1 : .075, scale: 5 }, fog: true });
  if (gloss) rimLit(t, glass ? .35 : .6);
  storyCache.set(m, t); return t;
}
const FLAT = new Set(['PlaneGeometry', 'CircleGeometry', 'RingGeometry', 'ShapeGeometry']);
const _b = new THREE.Box3(), _sz = new THREE.Vector3(), _ws = new THREE.Vector3();
export function storyDress(root, { ink = true, skip = null, inkPx = 1 } = {}) {
  if (!root || !storyOn()) return root;
  const list = []; root.updateMatrixWorld(true);
  root.traverse(o => { if (o.isMesh && !o.userData.ink && !o.userData.storied) list.push(o); });
  for (const o of list) {
    if (skip) { let p = o, no = false; while (p) { if (skip.includes(p)) { no = true; break; } p = p.parent; } if (no) continue; }
    o.userData.storied = true;
    o.material = Array.isArray(o.material) ? o.material.map(storyMat) : storyMat(o.material);
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    if (!ink || o.isSkinnedMesh || o.children.some(c => c.userData.ink) || FLAT.has(o.geometry?.type) || o.geometry?.parameters?.openEnded) continue;   // a hull needs a closed shape
    if (mats.some(mt => !mt?.isMeshToonMaterial || mt.transparent || mt.alphaTest > 0 || mt.wireframe)) continue;
    const g = o.geometry; if (!g.boundingBox) g.computeBoundingBox(); _b.copy(g.boundingBox).getSize(_sz); _sz.multiply(o.getWorldScale(_ws));
    const big = Math.max(_sz.x, _sz.y, _sz.z), thin = Math.min(_sz.x, _sz.y, _sz.z);
    if (lite && big < .5) o.castShadow = false;
    if (big < (lite ? .35 : .07) || thin < .004) continue;
    inkOutline(o, { px: (big > .6 ? 2.1 : 1.5) * inkPx, maxWorld: big > .6 ? .04 : .016 });
  }
  return root;
}
export function storyBlob(parent, x, z, r, { opacity = .42, squash = 1, y = .012 } = {}) {
  if (!parent || !storyOn()) return null;
  const b = blobShadow({ radius: r, opacity, squash }); b.position.set(x, y, z); parent.add(b); return b;
}
