// art/paper-props.js — the paper look for the game's props (docs/ART-DIRECTION.md, direction C, phase 2).
//
// props.js re-exports the public half of this module (the C1 contract) and calls the paper* makers from its own factories
// when artMode() is 'paper'; parts.js and trail.js call it directly. Nothing here imports props.js or parts.js.
//
// The pipeline: an SVG in web/art/sprites/ → hex recolour → rasterised once at 1x (512 px drawing size) → edge colour bled
// into the transparent pixels (mipmaps never grow dark fringes) → one DataTexture per sprite name, recolour key and variant,
// shared by every instance. Text (signs, the jar's label) is composited onto a copy of the raster at load, in Fredoka.
// Materials are made at once and filled in when their raster arrives, so every maker here is synchronous; preloadArt() makes
// the rasters arrive before the world is built. A raster that fails to load leaves its material hidden and the old factory
// in charge (props.js asks ready(name) before taking the paper path).
//
// A billboard is root (position, blob shadow) → pivot (turned by updateArt to face the camera's yaw, in world space, whatever
// its parents' rotation) → card group (leans back by a share of the camera pitch; scale.x flips facing) → layer meshes. Card
// normals point straight up, so Lambert lights a sprite like the ground under it. Edges are alpha-to-coverage, alphaTest .5:
// crisp, depth-written, no sorting. root.userData.sprite = { card, pivot, lean, facing, w, h, squashX, spin } (as sprites.js).
//
// THE STORYBOOK PASS (11/23, the lookbook: web/lookbook/billionaire.js and buildings.js are the reference). The props that
// used to be drawings on cards are solid again, built the lookbook's way: lathed and boxed shapes on the look's toon ramp
// with world grain, a warm cel rim on gold and sacking, a constant-pixel ink hull, a soft blob under anything that moves.
// The stall is built from a small kit of real parts (planks, frames, a shingled gable, a scalloped awning in the wind)
// with baked vertex AO and a hand-cut wobble. Colour lives on the material and the vertex colour is only a multiplier
// (plank jitter x AO), so hub.js's Baker, which keeps material colours and drops vertex colours, still gets every colour
// right. Text is never in a drawing: signs and box art are painted on canvases at load in Fredoka.
// What stays a drawing: trees, bushes, the jar, the road arrows and the shared things (they are other briefs' or need
// their art); they join the mood's fog and grain through patchMaterial.
import * as THREE from 'three';
import { mergeVertices, mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { setRenderer, SPRITE_DIR, FONT, fitText } from './sprites.js';
import { toonMat as lbToon, toonRamp, inkOutline, blobShadow, patchMaterial, lite as LITE } from '../look/look.js';

// ---------- the palette (ART-DIRECTION.md rule 1) ----------
export const PAL = { ink: 0x3b2516, cream: 0xfbf0d4, red: 0xd7262c, yellow: 0xf2c230, blue: 0x3a7bd5, grass: 0x8cc067, sand: 0xe9d09c, stone: 0xb9b2a6, wood: 0xa8743f };
const css = n => '#' + n.toString(16).padStart(6, '0');
export const PAL_CSS = Object.fromEntries(Object.entries(PAL).map(([k, v]) => [k, css(v)]));

// ---------- the mode ----------
let mode = 'old';
export function setArtMode(m) { mode = m === 'paper' ? 'paper' : 'old'; return mode; }
export function artMode() { return mode; }

// ---------- toon and ink ----------
// The lookbook's buildings ramp: three warm steps with soft edges. toonMat stays an UNPATCHED MeshToonMaterial on purpose:
// hub, city and env clone it (Material.clone drops onBeforeCompile and JSON-copies userData, so a patched original would
// hand them a half-patched clone); they patch their own copies. Everything this file builds uses the look's toonMat.
const RAMP = toonRamp({ levels: [.42, .72, 1], edges: [.42, .6], soft: .03 });
const RAMP_SOFT = toonRamp({ levels: [.62, .86, 1], edges: [.3, .55], soft: .05 });   // printed faces: signs, box art, coin faces
export function toonMat(color = 0xffffff, opts = {}) { return new THREE.MeshToonMaterial({ color, gradientMap: RAMP, ...opts }); }

// Inverted hull: a copy of the mesh pushed out along smoothed normals (baked into the geometry, so hub.js's Baker can merge
// it like any other mesh), drawn back faces only in ink. One hull geometry per source geometry and width.
let inkMaterial = null;
const inkMat = () => inkMaterial || (inkMaterial = new THREE.MeshBasicMaterial({ color: PAL.ink, side: THREE.BackSide }));
const hulls = new WeakMap();
function hullGeometry(src, width) {
  let per = hulls.get(src); if (!per) { per = new Map(); hulls.set(src, per); } if (per.has(width)) return per.get(width);
  let out = null;
  if (src.attributes.position) {
    if (!src.boundingBox) src.computeBoundingBox(); const s = src.boundingBox.getSize(_v1);
    if (Math.min(s.x, s.y, s.z) > 1e-3) {   // flat things (planes, decals, cards) get no hull
      let g = new THREE.BufferGeometry(); g.setAttribute('position', src.attributes.position.clone()); if (src.index) g.setIndex(src.index.clone());
      g = mergeVertices(g, 1e-3); g.computeVertexNormals(); const p = g.attributes.position, n = g.attributes.normal;
      for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) + n.getX(i) * width, p.getY(i) + n.getY(i) * width, p.getZ(i) + n.getZ(i) * width);
      g.computeBoundingSphere(); out = g;
    }
  }
  per.set(width, out); return out;
}
const noRay = () => {};
export function addInk(obj, { width = .035 } = {}) {
  const list = [];
  obj.traverse(o => {
    if (!o.isMesh || o.isSkinnedMesh || o.isInstancedMesh || o.userData.ink || o.userData.noInk || o.userData.spriteLayer) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material]; if (mats.some(m => m && (m.transparent || m.alphaTest > 0))) return;
    if (o.children.some(c => c.userData.ink)) return; list.push(o);
  });
  for (const m of list) { const g = hullGeometry(m.geometry, width); if (!g) continue; const h = new THREE.Mesh(g, inkMat()); h.userData.ink = true; h.castShadow = h.receiveShadow = false; h.raycast = noRay; m.add(h); }
  return obj;
}

// ---------- rasters ----------
// name → { aspect (w/h of the viewBox), anchor (ground line up from the bottom, share of the height) }
const SPRITES = {
  moneybag: { aspect: 1, anchor: 16 / 512 }, coin: { aspect: 1, anchor: 12 / 256 }, legobox: { aspect: 1, anchor: 20 / 512 },
  jar: { aspect: .8, anchor: 20 / 640 }, 'jar-back': { aspect: .8, anchor: 20 / 640 }, 'jar-front': { aspect: .8, anchor: 20 / 640 },
  tree: { aspect: .8, anchor: 16 / 640 }, bush: { aspect: 4 / 3, anchor: 8 / 192 }, board: { aspect: 768 / 224, anchor: 0 }, arrow: { aspect: 1, anchor: 0 },
  car: { aspect: 1.6, anchor: 16 / 320 }, gerbil: { aspect: 1, anchor: 16 / 512 }, billionaire: { aspect: 512 / 768, anchor: 16 / 768 }, splash: { aspect: 1, anchor: 0 }, cloud: { aspect: 2, anchor: 0 },
  school: { aspect: 1, anchor: 16 / 512 }, lamp: { aspect: .5, anchor: 16 / 512 }, fountain: { aspect: 1, anchor: 16 / 512 }, road: { aspect: 1, anchor: 16 / 512 }, bell: { aspect: 1, anchor: 16 / 512 },
};
const PRELOAD = ['moneybag', 'coin', 'legobox', 'jar-back', 'jar-front', 'tree', 'bush', 'board', 'arrow', 'car', 'school', 'lamp', 'fountain', 'road', 'bell'];
const SHARED = ['school', 'lamp', 'fountain', 'road', 'bell'];
const info = name => SPRITES[name] || { aspect: 1, anchor: 0 };

let aniso = 8, theRenderer = null;
const rasters = new Map(), pending = new Map(), failed = new Set();
const rkey = (name, recolor) => recolor ? name + '|' + JSON.stringify(recolor) : name;
export function ready(name, recolor = null) { return rasters.has(rkey(name, recolor)); }

function loadRaster(name, recolor = null, scale = 1) {
  const k = rkey(name, recolor); if (pending.has(k)) return pending.get(k);
  const p = (async () => {
    const res = await fetch(SPRITE_DIR + name + '.svg'); if (!res.ok) throw new Error(`${name}.svg: ${res.status}`);
    let svg = await res.text(); if (recolor) for (const [a, b] of Object.entries(recolor)) svg = svg.split(a).join(b);
    const vb = svg.match(/viewBox="([^"]+)"/)[1].trim().split(/[\s,]+/).map(Number);
    const w = Math.round(vb[2] * scale), h = Math.round(vb[3] * scale);
    const img = new Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); await img.decode();
    const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, w, h);
    const data = g.getImageData(0, 0, w, h).data; bleed(data, w, h, 8);
    const r = { name, w, h, data, aspect: w / h, anchor: info(name).anchor }; rasters.set(k, r); fill(k); return r;
  })();
  p.catch(e => { failed.add(k); console.warn('[art] sprite missing; the old prop stays', name, e?.message || e); });
  pending.set(k, p); return p;
}

// Copy colour outward into fully transparent pixels (alpha stays 0), one ring per pass, touching only the frontier.
function bleed(d, w, h, passes) {
  const n = w * h, filled = new Uint8Array(n), mark = new Uint8Array(n); for (let i = 0; i < n; i++) filled[i] = d[i * 4 + 3] > 0 ? 1 : 0;
  const near = i => { const x = i % w; return (x > 0 && filled[i - 1]) || (x < w - 1 && filled[i + 1]) || (i >= w && filled[i - w]) || (i < n - w && filled[i + w]); };
  let front = []; for (let i = 0; i < n; i++) if (!filled[i] && near(i)) { front.push(i); mark[i] = 1; }
  for (let p = 0; p < passes && front.length; p++) {
    const col = new Float32Array(front.length * 3);
    for (let k = 0; k < front.length; k++) {
      const i = front[k], x = i % w; let r = 0, g = 0, b = 0, c = 0;
      const take = j => { r += d[j * 4]; g += d[j * 4 + 1]; b += d[j * 4 + 2]; c++; };
      if (x > 0 && filled[i - 1]) take(i - 1); if (x < w - 1 && filled[i + 1]) take(i + 1); if (i >= w && filled[i - w]) take(i - w); if (i < n - w && filled[i + w]) take(i + w);
      if (c) { col[k * 3] = r / c; col[k * 3 + 1] = g / c; col[k * 3 + 2] = b / c; }
    }
    const next = [];
    for (let k = 0; k < front.length; k++) { const i = front[k]; d[i * 4] = col[k * 3]; d[i * 4 + 1] = col[k * 3 + 1]; d[i * 4 + 2] = col[k * 3 + 2]; filled[i] = 1; }
    for (let k = 0; k < front.length; k++) { const i = front[k], x = i % w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < n && !filled[j] && !mark[j]) { mark[j] = 1; next.push(j); } }
    front = next;
  }
}

// canvas-order RGBA → a DataTexture (rows flipped: canvas row 0 is the top, UV v=0 the bottom)
function dataTexture(w, h, src, { mips = true } = {}) {
  const out = new Uint8Array(w * h * 4), row = w * 4; for (let y = 0; y < h; y++) out.set(src.subarray(y * row, (y + 1) * row), (h - 1 - y) * row);
  const t = new THREE.DataTexture(out, w, h, THREE.RGBAFormat); t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = mips; t.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = aniso;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true; t.userData.aspect = w / h; return t;
}

// the "off" look of a shared thing: every colour mapped onto a dark grey-blue ramp by its brightness (ink stays ink)
function offData(r) {
  const d = new Uint8ClampedArray(r.data), lo = [40, 46, 60], hi = [124, 136, 156];
  for (let i = 0; i < d.length; i += 4) { const l = (d[i] * .3 + d[i + 1] * .59 + d[i + 2] * .11) / 255, k = l * l; d[i] = lo[0] + (hi[0] - lo[0]) * k; d[i + 1] = lo[1] + (hi[1] - lo[1]) * k; d[i + 2] = lo[2] + (hi[2] - lo[2]) * k; }
  return d;
}

const textures = new Map();
function texture(name, recolor = null, variant = '') {
  const k = rkey(name, recolor), tk = k + '#' + variant; if (textures.has(tk)) return textures.get(tk);
  const r = rasters.get(k); if (!r) return null;
  const t = dataTexture(r.w, r.h, variant === 'off' ? offData(r) : r.data); t.userData.name = name; textures.set(tk, t); return t;
}

// Materials, one per (sprite, recolour, variant, kind), made at once and filled when the raster lands.
const SWAY = { tree: { amount: .035, from: .9, stiffness: 1.6 }, bush: { amount: .06, from: .1, stiffness: 1.4 } };
const mats = new Map(); const waiting = new Map();   // raster key → [fill callbacks]
function fill(k) { const list = waiting.get(k); if (!list) return; waiting.delete(k); for (const f of list) f(); }
function whenReady(name, recolor, fn) {
  const k = rkey(name, recolor); if (rasters.has(k)) { fn(); return; }
  if (!waiting.has(k)) waiting.set(k, []); waiting.get(k).push(fn); if (!pending.has(k)) loadRaster(name, recolor);
}
function spriteMat(name, { recolor = null, variant = '', unlit = false, glow = false, flat = false } = {}) {
  const key = [rkey(name, recolor), variant, unlit ? 'u' : '', glow ? 'g' : '', flat ? 'f' : ''].join('|'); if (mats.has(key)) return mats.get(key);
  const o = { alphaTest: .5, alphaToCoverage: true, side: THREE.DoubleSide };
  if (flat) Object.assign(o, { side: THREE.FrontSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const m = unlit ? new THREE.MeshBasicMaterial(o) : new THREE.MeshLambertMaterial(o);
  // the mood's fog on every drawing; trees and bushes sway in the shared wind field (flat decals: fog only)
  patchMaterial(m, { fog: true, wind: flat ? false : (SWAY[name] || false) });
  m.visible = false;
  whenReady(name, recolor, () => { const t = texture(name, recolor, variant); m.map = t; if (glow) { m.emissive = new THREE.Color(0xffffff); m.emissiveMap = t; m.emissiveIntensity = .3; } m.visible = true; m.needsUpdate = true; });
  mats.set(key, m); return m;
}

// ---------- geometry ----------
const _v1 = new THREE.Vector3();
const geos = new Map();
// a card w × h with its ground line at y=0 (anchor = share of h below the line), facing +z, normals straight up
function cardGeo(w, h, anchor = 0) {
  const k = `${w.toFixed(4)}|${h.toFixed(4)}|${anchor.toFixed(4)}`; if (geos.has(k)) return geos.get(k);
  const g = new THREE.PlaneGeometry(w, h); g.translate(0, h / 2 - anchor * h, 0); const n = g.attributes.normal; for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  g.userData.shared = true; geos.set(k, g); return g;   // (verify) shared: callers must not dispose it (prologue disposeOwnGeo skips it)
}
function flatGeo(size) {
  const k = 'flat|' + size; if (geos.has(k)) return geos.get(k);
  const g = new THREE.PlaneGeometry(size, size); g.rotateX(-Math.PI / 2); g.userData.shared = true; geos.set(k, g); return g;   // image right = +x, image top = -z
}

// ---------- blob shadows ----------
let blobMat = null;
function blob(w, d) {
  if (!blobMat) {
    const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
    const gr = g.createRadialGradient(64, 64, 4, 64, 64, 62); gr.addColorStop(0, 'rgba(30,24,40,.5)'); gr.addColorStop(.55, 'rgba(30,24,40,.28)'); gr.addColorStop(1, 'rgba(30,24,40,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    blobMat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  }
  const m = new THREE.Mesh(flatGeo(1), blobMat); m.scale.set(w, 1, d); m.position.y = .015; m.renderOrder = 1; m.raycast = noRay; m.userData.noInk = true;
  Object.defineProperty(m, 'castShadow', { get: () => false, set: () => {} });   // a soft disc never casts, whoever traverses
  return m;
}

// ---------- billboards ----------
const live = [];   // WeakRefs to billboard roots; updateArt prunes the collected ones
function spriteRoot({ w, h, lean = .5, blobW = .7, blobDepth = .35 }) {
  const root = new THREE.Group(), pivot = new THREE.Group(), card = new THREE.Group(); pivot.add(card); root.add(pivot);
  if (blobW) { const b = blob(w * blobW, w * blobW * blobDepth * 1.4); root.add(b); root.userData.blob = b; }
  root.userData.sprite = { card, pivot, lean, facing: 1, w, h, squashX: 1, spin: false, phase: 0 };
  live.push(new WeakRef(root)); return root;
}
function layer(root, geo, mat, { z = 0, cast = false, unlit = false } = {}) {
  const m = new THREE.Mesh(geo, mat); m.position.z = z; m.castShadow = cast; m.receiveShadow = !cast && !unlit; m.userData.spriteLayer = true;
  root.userData.sprite.card.add(m); return m;
}

// A billboard of one sprite. height in metres; anchor overrides the sprite's own ground line; recolor = { '#hex': '#hex' }
// as written in the SVG (it gets its own texture, shared by every sprite with the same recolour); cast = a real shadow.
export function spriteGroup(name, { height = 1, anchor, recolor = null, cast = false, lean = .5, blob: blobW = .7, unlit = false } = {}) {
  const I = info(name), w = height * I.aspect, a = anchor ?? I.anchor;
  const root = spriteRoot({ w, h: height, lean, blobW });
  const mesh = layer(root, cardGeo(w, height, a), spriteMat(name, { recolor, unlit }), { cast, unlit });
  if (!SPRITES[name]) whenReady(name, recolor, () => { const r = rasters.get(rkey(name, recolor)); if (!r) return; const w2 = height * r.aspect; mesh.geometry = cardGeo(w2, height, anchor ?? 0); root.userData.sprite.w = w2; });   // a drawing this file doesn't know: fit its shape when it lands
  root.userData.spriteName = name; root.userData.card = mesh; return root;
}

// {geometry, material} for an InstancedMesh: feet at y=0, the card faces -x (cross: plus a second card facing +z).
const cardSets = new Map();
export function spriteCard(name, { height = 1, cross = false, far = false } = {}) {   // far: the moneybag's Long Road detail
  const k = `${name}|${height}|${cross ? 1 : 0}|${far ? 1 : 0}`; if (cardSets.has(k)) return cardSets.get(k);
  if (name === 'moneybag') {   // the storybook bag, one merged vertex-coloured mesh per instance (feet at y=0)
    const geometry = shareGeo(bagCrowdGeometry(true, far).clone().scale(height / BAG_H, height / BAG_H, height / BAG_H)); const set = { geometry, material: bagCrowdMat() }; cardSets.set(k, set); return set;
  }
  const I = info(name), w = height * I.aspect;
  const a = cardGeo(w, height, I.anchor).clone(); a.rotateY(-Math.PI / 2);
  let geometry = a; if (cross) { const b = cardGeo(w, height, I.anchor).clone(); geometry = mergeGeometries([a, b]); a.dispose(); b.dispose(); }
  const n = geometry.attributes.normal; for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  const set = { geometry, material: spriteMat(name) }; cardSets.set(k, set); return set;
}
export function spriteInstanced(name, count, { height = 1, cross = false, far = false } = {}) {
  const { geometry, material } = spriteCard(name, { height, cross, far });
  const m = new THREE.InstancedMesh(geometry, material, Math.max(1, count | 0)); m.receiveShadow = true; m.userData.spriteName = name;
  if (name === 'moneybag') m.castShadow = !LITE;
  return m;
}

// ---------- per frame ----------
const _fwd = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _qYaw = new THREE.Quaternion(), _qp = new THREE.Quaternion(), _pos = new THREE.Vector3(), _scl = new THREE.Vector3();
function attached(o) { while (o.parent) o = o.parent; return o.isScene === true; }
export function updateArt(camera) {
  if (!camera) return;
  camera.getWorldDirection(_fwd); const yaw = Math.atan2(-_fwd.x, -_fwd.z), pitch = Math.asin(Math.max(-1, Math.min(1, -_fwd.y)));
  _qYaw.setFromAxisAngle(_up, yaw); const t = performance.now() / 1000;
  let j = 0;
  for (let i = 0; i < live.length; i++) {
    const ref = live[i], r = ref.deref(); if (!r) continue; live[j++] = ref;
    const s = r.userData.sprite; if (!s || !r.parent || !attached(r)) continue;
    r.parent.matrixWorld.decompose(_pos, _qp, _scl); _qp.multiply(r.quaternion).invert(); s.pivot.quaternion.multiplyQuaternions(_qp, _qYaw);
    s.card.rotation.x = -pitch * s.lean;
    if (s.spin) s.squashX = Math.max(.12, Math.abs(Math.cos(t * 2.6 + s.phase)));
    s.card.scale.x = s.facing * (s.squashX || 1);
  }
  live.length = j;
  let c = 0;   // the solid coins: a quarter turn a second-ish, each on its own phase
  for (let i = 0; i < spinners.length; i++) { const ref = spinners[i], r = ref.deref(); if (!r) continue; spinners[c++] = ref; const s = r.userData.coin; if (s?.spin && r.parent) s.mesh.rotation.y = t * 2.6 + s.phase; }
  spinners.length = c;
}

// ---------- preload ----------
export async function preloadArt(renderer) {
  try { if (renderer) { theRenderer = renderer; setRenderer(renderer); aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy()); } } catch (e) { /* keep 8 */ }
  try { await Promise.race([document.fonts.load(`700 40px ${FONT}`), new Promise(r => setTimeout(r, 1500))]); } catch (e) { /* the fallback font */ }
  const res = await Promise.allSettled(PRELOAD.map(n => loadRaster(n)));
  const ok = PRELOAD.filter((n, i) => res[i].status === 'fulfilled');
  try {
    for (const n of ok) { const t = texture(n); if (SHARED.includes(n)) texture(n, null, 'off'); if (theRenderer?.initTexture && t) theRenderer.initTexture(t); }
    coinsTexture();
  } catch (e) { console.warn('[art] warm-up', e); }
  return { ok, failed: PRELOAD.filter(n => !ok.includes(n)) };
}

// ---------- text onto a raster (signs, the jar's label) ----------
// draw(g, w, h) writes on a transparent canvas the size of the raster; the result is composited over the raster's pixels
function textTexture(r, draw) {
  const c = document.createElement('canvas'); c.width = r.w; c.height = r.h; const g = c.getContext('2d', { willReadFrequently: true }); draw(g, r.w, r.h);
  const t = g.getImageData(0, 0, r.w, r.h).data, d = new Uint8ClampedArray(r.data);
  for (let i = 0; i < d.length; i += 4) { const a = t[i + 3]; if (!a) continue; const k = a / 255, ik = 1 - k; d[i] = t[i] * k + d[i] * ik; d[i + 1] = t[i + 1] * k + d[i + 1] * ik; d[i + 2] = t[i + 2] * k + d[i + 2] * ik; d[i + 3] = Math.max(d[i + 3], a); }
  return dataTexture(r.w, r.h, d);
}
// the board's cream face is x 52-716, y 40-184 of 768 × 224; at most two short lines read at a glance
function boardTexture(lines) {
  const r = rasters.get('board'); if (!r) return null; const ls = (lines || []).map(String).filter(Boolean); const n = Math.max(1, ls.length);
  return textTexture(r, (g, w, h) => { const sx = w / 768, sy = h / 224, top = 46 * sy, inner = 132 * sy, lh = inner / n;
    ls.forEach((l, i) => fitText(g, l, w / 2, top + lh * (i + .5), 640 * sx, Math.min(lh * .84, 96 * sy), { color: PAL_CSS.ink, weight: i === 0 ? 700 : 600 })); });
}

// ---------- the new props ----------
export function makeTree(s = 1) { return spriteGroup('tree', { height: 3 * s, cast: true, lean: .25, blob: .45 }); }
export function makeBush(s = 1) { return spriteGroup('bush', { height: .75 * s, lean: .35, blob: .7 }); }
// a painted arrow lying on the ground, pointing +x, 1.5 m long
export function makeArrow({ size = 1.5 } = {}) {
  const g = new THREE.Group(); const m = new THREE.Mesh(flatGeo(size), spriteMat('arrow', { flat: true })); m.position.y = .03; m.receiveShadow = true; m.userData.spriteLayer = true; m.renderOrder = 2;
  g.add(m); g.userData.mesh = m; return g;
}
// trail.js: the same arrow as an InstancedMesh's parts (unlit, so instance colours read as painted); null until it loads
let trailParts = null;
export function arrowTrailParts() {
  if (!ready('arrow')) return null; if (trailParts) return trailParts;
  const material = new THREE.MeshBasicMaterial({ map: texture('arrow'), alphaTest: .5, alphaToCoverage: true, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  trailParts = { geometry: flatGeo(1.1), material, shared: true }; return trailParts;
}

// The jar: glass, then coins that rise with setFill(f), then the outline, shine, lid and label. The coins layer stores, in its
// alpha, the fill at which each pixel appears; the material's alphaTest = 1 - f shows exactly the coins below the line.
let coinsTex = null;
const JAR_INSIDE = 'M150 214 C 128 236 120 270 120 330 L 120 556 C 120 590 148 612 190 612 L 322 612 C 364 612 392 590 392 556 L 392 330 C 392 270 384 236 362 214 Z';
function coinsTexture() {
  if (coinsTex) return coinsTex; const w = 512, h = 640, c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d', { willReadFrequently: true });
  g.save(); g.clip(new Path2D(JAR_INSIDE)); g.fillStyle = '#e9a823'; g.fillRect(0, 0, w, h);
  g.lineWidth = 4; g.strokeStyle = PAL_CSS.ink; let row = 0;
  for (let y = 606; y > 200; y -= 22, row++) for (let x = 120 + (row % 2) * 30; x < 400; x += 60) { g.fillStyle = (row + x) % 3 ? '#f8cf45' : '#f2c230'; g.beginPath(); g.ellipse(x + Math.sin(row * 7 + x) * 6, y, 32, 11, 0, 0, 7); g.fill(); g.stroke(); }
  g.restore();
  const d = g.getImageData(0, 0, w, h).data; bleed(d, w, h, 6);
  const top = 214, bot = 612;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; if (!d[i + 3]) continue;
    const level = Math.max(0, Math.min(1, (bot - y) / (bot - top) + Math.sin(x * .045) * .018)); d[i + 3] = Math.max(1, Math.round((1 - level) * 254)); }
  coinsTex = dataTexture(w, h, d, { mips: false }); return coinsTex;
}
const labelTex = new Map();
function jarFrontTexture(label) {
  if (!label) return texture('jar-front'); if (labelTex.has(label)) return labelTex.get(label); const r = rasters.get('jar-front'); if (!r) return null;
  const t = textTexture(r, (g, w, h) => { const s = w / 512; fitText(g, label, 256 * s, 340 * s, 144 * s, 40 * s, { color: PAL_CSS.ink }); }); labelTex.set(label, t); return t;
}
export function makeJarSprite({ height = 1.45, label = 'THE JAR' } = {}) {
  const I = info('jar-back'), w = height * I.aspect, geo = cardGeo(w, height, I.anchor);
  const root = spriteRoot({ w, h: height, lean: .3, blobW: .55 });
  layer(root, geo, spriteMat('jar-back'));
  const coinsM = new THREE.MeshLambertMaterial({ map: coinsTexture(), alphaTest: .996, side: THREE.DoubleSide });
  const coins = layer(root, geo, coinsM, { z: .004 }); coins.visible = false;
  let frontM = null;
  const front = layer(root, geo, spriteMat('jar-front'), { z: .008 });
  whenReady('jar-front', null, () => { const t = jarFrontTexture(label); if (!t) return; frontM = new THREE.MeshLambertMaterial({ map: t, alphaTest: .5, alphaToCoverage: true, side: THREE.DoubleSide }); front.material = frontM; });
  let f = 0;
  root.userData.setFill = v => { f = Math.max(0, Math.min(1, +v || 0)); coins.visible = f > .002; coinsM.alphaTest = Math.max(.004, Math.min(.996, 1 - f)); };
  root.userData.fill = () => f;
  root.userData.coins = coins;
  root.userData.dispose = () => { root.parent?.remove(root); coinsM.dispose(); if (frontM) frontM.dispose(); };
  return root;
}

// The shared things the bags pay for. Off: dark grey-blue. Lit: the drawing's colours, a little self-glow and a halo.
const SHARED_H = { school: 1.6, lamp: 1.5, fountain: 1.3, road: 1.25, bell: 1.45 };
let haloMat = null;
function halo() {
  if (!haloMat) {
    const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'); const gr = g.createRadialGradient(64, 64, 6, 64, 64, 63);
    gr.addColorStop(0, 'rgba(255,236,150,.7)'); gr.addColorStop(.4, 'rgba(255,222,120,.32)'); gr.addColorStop(1, 'rgba(255,214,90,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; haloMat = new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, fog: false, toneMapped: false });
  }
  const m = new THREE.Mesh(cardGeo(1, 1, 0), haloMat); m.userData.spriteLayer = true; m.raycast = noRay; m.renderOrder = 3; return m;
}
export function makeSharedThing(kind = 'school') {
  const k = kind === 'lamps' ? 'lamp' : (SHARED.includes(kind) ? kind : 'school'); const H = SHARED_H[k], I = info(k), w = H * I.aspect, geo = cardGeo(w, H, I.anchor);
  const root = spriteRoot({ w, h: H, lean: .35, blobW: k === 'lamp' ? 1.2 : .7 });
  const offM = spriteMat(k, { variant: 'off' }), onM = spriteMat(k, { glow: true });
  const mesh = layer(root, geo, offM);
  const hl = halo(); const hs = Math.max(w, H) * 1.15; hl.scale.set(hs, hs, 1); hl.position.set(0, H * .5 - hs * .5, -.03); hl.visible = false; root.userData.sprite.card.add(hl);
  root.userData.kind = k; root.userData.lit = false; root.userData.card = mesh; root.userData.halo = hl;
  root.userData.setLit = on => { on = !!on; root.userData.lit = on; mesh.material = on ? onM : offM; hl.visible = on; return root; };
  return root;
}

// ---------- made-up app icons (C9): never a real logo ----------
export const APP_ICONS = ['seed', 'paw', 'wheel', 'cloud', 'star'];
const ICON_TILE = { seed: PAL_CSS.yellow, paw: PAL_CSS.grass, wheel: PAL_CSS.red, cloud: PAL_CSS.blue, star: PAL_CSS.wood };
function rr(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
export function appIconCanvas(kind = 'seed', px = 256) {
  const k = APP_ICONS.includes(kind) ? kind : 'seed'; const c = document.createElement('canvas'); c.width = c.height = px; const g = c.getContext('2d'); g.scale(px / 256, px / 256);
  const ink = PAL_CSS.ink, cream = PAL_CSS.cream; g.lineJoin = 'round'; g.lineCap = 'round';
  // the tile: palette colour, a light-to-dark wash from the upper left, ink outline
  rr(g, 10, 10, 236, 236, 54); const base = new THREE.Color(ICON_TILE[k]); const gr = g.createLinearGradient(10, 10, 246, 246);
  gr.addColorStop(0, '#' + base.clone().lerp(new THREE.Color(0xffffff), .22).getHexString()); gr.addColorStop(1, '#' + base.clone().multiplyScalar(.82).getHexString());
  g.fillStyle = gr; g.fill(); g.lineWidth = 9; g.strokeStyle = ink; g.stroke();
  g.lineWidth = 8;
  const inked = (path, fillStyle) => { g.fillStyle = fillStyle; g.fill(path); g.stroke(path); };
  if (k === 'seed') {   // a sunflower seed, striped
    g.save(); g.translate(128, 132); g.rotate(-.5);
    const p = new Path2D('M0 -84 C 48 -50 50 40 0 84 C -50 40 -48 -50 0 -84 Z'); inked(p, ink);
    g.strokeStyle = cream; g.lineWidth = 7; for (const x of [-20, 0, 20]) { g.beginPath(); g.moveTo(x * .7, -60 + Math.abs(x)); g.quadraticCurveTo(x * 1.25, 0, x * .7, 62 - Math.abs(x)); g.stroke(); }
    g.restore();
  } else if (k === 'paw') {   // a gerbil paw: one pad, four toes
    const pad = new Path2D(); pad.ellipse(128, 160, 50, 40, 0, 0, 7); inked(pad, cream);
    for (const [x, y, r] of [[70, 102, 20], [104, 70, 21], [152, 70, 21], [186, 102, 20]]) { const t = new Path2D(); t.arc(x, y, r, 0, 7); inked(t, cream); }
  } else if (k === 'wheel') {   // an exercise wheel on its stand
    g.beginPath(); g.moveTo(86, 214); g.lineTo(128, 120); g.lineTo(170, 214); g.lineWidth = 18; g.strokeStyle = ink; g.stroke(); g.lineWidth = 8; g.strokeStyle = cream; g.stroke();
    g.beginPath(); g.arc(128, 116, 74, 0, 7); g.lineWidth = 30; g.strokeStyle = ink; g.stroke(); g.lineWidth = 16; g.strokeStyle = cream; g.stroke();
    g.lineWidth = 7; g.strokeStyle = ink; for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; g.beginPath(); g.moveTo(128, 116); g.lineTo(128 + Math.cos(a) * 62, 116 + Math.sin(a) * 62); g.stroke(); }
    const hub = new Path2D(); hub.arc(128, 116, 15, 0, 7); g.lineWidth = 7; inked(hub, PAL_CSS.yellow);
  } else if (k === 'cloud') {   // a puffy cloud (the ink pass first, wider)
    const p = new Path2D(); for (const [x, y, r] of [[92, 140, 38], [134, 112, 50], [178, 140, 36]]) { p.moveTo(x + r, y); p.arc(x, y, r, 0, 7); } p.moveTo(70, 150); p.rect(62, 136, 132, 42);
    g.lineWidth = 18; g.strokeStyle = ink; g.stroke(p); g.fillStyle = ink; g.fill(p); g.fillStyle = cream; g.fill(p);
    g.fillStyle = 'rgba(255,255,255,.6)'; g.beginPath(); g.ellipse(118, 96, 18, 9, -.5, 0, 7); g.fill();
  } else {   // a five-point star
    const p = new Path2D(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 40 : 92; const x = 128 + Math.cos(a) * r, y = 134 + Math.sin(a) * r; i ? p.lineTo(x, y) : p.moveTo(x, y); } p.closePath();
    inked(p, PAL_CSS.yellow);
  }
  g.fillStyle = 'rgba(255,255,255,.3)'; g.beginPath(); g.ellipse(64, 50, 30, 13, -.6, 0, 7); g.fill();   // the highlight, upper left
  return c;
}

// ---------- the storybook props (props.js and parts.js call these in paper mode) ----------
// Materials are made once per colour and shared; geometries are cached and marked userData.shared (prologue's disposer
// skips them). Movers carry a blob and cast no real shadow on the lite path.
const MATS = new Map();
const sharedMat = (key, make) => { let m = MATS.get(key); if (!m) { m = make(); m.userData.shared = true; MATS.set(key, m); } return m; };
const shareGeo = g => { g.userData.shared = true; return g; };
// A warm cel rim on the sun side (billionaire.js's rim, ours): gold and sacking catch the low sun like the lookbook's bags.
function rim(mat, k = .5) {
  const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey, uRimK = { value: k };
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r); sh.uniforms.uRimK = uRimK;
    sh.fragmentShader = 'uniform float uRimK;\n' + sh.fragmentShader.replace('#include <opaque_fragment>', /* glsl */`
{ vec3 rV = normalize(vViewPosition), rN = normalize(normal), rS = normalize((viewMatrix * vec4(uSunDir, 0.)).xyz);
  float rF = smoothstep(.5, .62, 1. - clamp(dot(rN, rV), 0., 1.)) * smoothstep(-.1, .45, dot(rN, rS));
  outgoingLight += uSunColor * diffuseColor.rgb * rF * uRimK; }
#include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => (prevKey ? prevKey.call(mat) : '') + '|rim'; mat.needsUpdate = true; return mat;
}
// ink on a mesh unless the lite path says it is too small to matter
function ink(mesh, o = {}) { if (LITE && !o.always) { mesh.geometry.computeBoundingSphere(); if (mesh.geometry.boundingSphere.radius * (o.scale || 1) < .25) return null; } return inkOutline(mesh, o); }
function blobAt(parent, radius, opacity = .45, squash = 1) { const b = blobShadow({ radius, opacity, squash }); b.position.y = .012; b.raycast = noRay; b.userData.noInk = true; parent.add(b); return b; }
function cvs(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; }
function cTex(c) { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso; return t; }

// ---- the coin face: gold, lit from the upper left, an ink ring and a bold ink "$" (no text in drawings; a symbol is art).
// The "$" is ink-dark on bright gold so a 5-year-old reads "money" from across the square, on a coin or on a bag's belly.
let coinFaceT = null;
function drawCoinFace(g, x0, y0, S) {   // a coin face in the S x S square at (x0, y0); corners left clear
  const k = S / 256, cx = x0 + 128 * k, cy = y0 + 128 * k;
  const gr = g.createRadialGradient(x0 + 92 * k, y0 + 84 * k, 12 * k, cx, cy, 128 * k); gr.addColorStop(0, '#fff09a'); gr.addColorStop(.55, '#f6c62a'); gr.addColorStop(1, '#e0961a');
  g.fillStyle = PAL_CSS.ink; g.beginPath(); g.arc(cx, cy, 127 * k, 0, 7); g.fill();
  g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, 114 * k, 0, 7); g.fill();
  g.lineWidth = 6 * k; g.strokeStyle = 'rgba(150,92,14,.75)'; g.beginPath(); g.arc(cx, cy, 92 * k, 0, 7); g.stroke();
  g.font = `700 ${Math.round(176 * k)}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
  g.fillStyle = 'rgba(255,246,190,.9)'; g.fillText('$', cx + 5 * k, cy + 12 * k);   // a light bevel under the stamp
  g.fillStyle = PAL_CSS.ink; g.fillText('$', cx, cy + 8 * k);
  g.fillStyle = 'rgba(255,255,255,.4)'; g.beginPath(); g.ellipse(x0 + 78 * k, y0 + 66 * k, 30 * k, 12 * k, -.7, 0, 7); g.fill();
}
function coinFaceTex() {
  if (coinFaceT) return coinFaceT; const [c, g] = cvs(256, 256); drawCoinFace(g, 0, 0, 256);
  return (coinFaceT = cTex(c));
}
// the bag crowd's atlas: left half plain white (sack and tie take their colour from the vertices), right half the coin face
let bagAtlasT = null;
function bagAtlasTex() {
  if (bagAtlasT) return bagAtlasT; const [c, g] = cvs(512, 256); g.fillStyle = '#ffffff'; g.fillRect(0, 0, 256, 256);
  g.fillStyle = '#' + new THREE.Color(BAG_C).getHexString(); g.fillRect(256, 0, 256, 256); drawCoinFace(g, 256, 0, 256);   // sacking behind the corners, so the patch reads as a round coin
  return (bagAtlasT = cTex(c));
}

// ---- the money bag: a lathed sack (billionaire.js's profile) with lumps, a rope tie, a knot and three gold "$" coins
// stamped on the belly, a third of the way round each, so a bag reads as money from any side (the pile turns them every way)
const BAG_H = .76;   // the profile's own height; a scale-1 bag stands BAG_S * BAG_H = .64 m
const BAG_S = .84;
const BAG_C = 0xdcae62, ROPE_C = 0x7e431c;   // sacking a step warmer and more saturated than the lookbook's, so the pile stands off the cobbles
const BAG_PROF = [[0, 0], [.2, .01], [.34, .1], [.38, .26], [.32, .44], [.16, .56], [.1, .6], [.16, .68], [.2, .74], [.12, .76], [0, .76]];
const bagLump = (a, y) => 1 + (.045 * Math.sin(3 * a + y * 9) + .03 * Math.sin(5 * a - y * 6 + 1)) * Math.min(1, y * 8);
const bagGeos = new Map();
function bagGeometry(lo = LITE) {   // lo: true (the crowd), false (close), or 'far' (the Long Road's thousands)
  const k = lo === 'far' ? 'far' : lo ? 'lo' : 'hi'; if (bagGeos.has(k)) return bagGeos.get(k);
  let g = new THREE.LatheGeometry(new THREE.SplineCurve(BAG_PROF.map(([r, y]) => new THREE.Vector2(r, y))).getPoints(lo === 'far' ? 7 : lo ? 12 : 26), lo === 'far' ? 8 : lo ? 12 : 24);
  g.deleteAttribute('uv'); g.deleteAttribute('normal'); g = mergeVertices(g, 1e-4);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), r = Math.hypot(x, z); if (r < .02 || y > .58) continue;
    const k2 = bagLump(Math.atan2(x, z), y); p.setXYZ(i, x * k2, y, z * k2); }
  g.computeVertexNormals(); shareGeo(g); bagGeos.set(k, g); return g;
}
// the coin stamps: three patches of the same lathe, lumped like the sack and lifted 1.4 cm off it, so they hug the belly.
// u runs left to right seen from outside, v bottom to top: the coin face maps on upright. uv0/uw squeeze u into an atlas.
const badgeGeos = new Map();
function badgeGeometry(lo = LITE, u0 = 0, uw = 1) {
  const key = (lo ? 'lo' : 'hi') + u0 + '|' + uw; if (badgeGeos.has(key)) return badgeGeos.get(key);
  const Y0 = .13, Y1 = .45, pts = new THREE.SplineCurve(BAG_PROF.map(([r, y]) => new THREE.Vector2(r, y))).getPoints(120).filter(v => v.y >= Y0 && v.y <= Y1);
  const n = lo ? 5 : 9, prof = []; for (let i = 0; i < n; i++) { const y = Y0 + (Y1 - Y0) * i / (n - 1); let best = pts[0]; for (const q of pts) if (Math.abs(q.y - y) < Math.abs(best.y - y)) best = q; prof.push(new THREE.Vector2(best.x, y)); }
  const arc = .36 / .38, parts = [];
  for (let j = 0; j < 3; j++) {
    const g = new THREE.LatheGeometry(prof, lo ? 5 : 9, j * Math.PI * 2 / 3 - arc / 2, arc), p = g.attributes.position, uv = g.attributes.uv;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), r = Math.hypot(x, z), k2 = bagLump(Math.atan2(x, z), y) + .014 / r; p.setXYZ(i, x * k2, y, z * k2); uv.setX(i, u0 + uv.getX(i) * uw); }
    g.computeVertexNormals(); parts.push(g);
  }
  const m = shareGeo(mergeGeometries(parts)); parts.forEach(g => g.dispose()); badgeGeos.set(key, m); return m;
}
const bagMat = () => sharedMat('bag', () => rim(lbToon(BAG_C, { ramp: RAMP, grain: { amount: .14, scale: 10 } }), .4));
const ropeMat = () => sharedMat('rope', () => lbToon(ROPE_C, { ramp: RAMP, grain: { amount: .1, scale: 14 } }));
const badgeMat = () => sharedMat('badge', () => rim(lbToon(0xffffff, { map: coinFaceTex(), ramp: RAMP_SOFT, grain: false, emissive: 0x3a2200, alphaTest: .5 }), .7));
const BAG_PARTS = {};
function bagPartGeos() {
  if (BAG_PARTS.rope) return BAG_PARTS;
  BAG_PARTS.rope = shareGeo(new THREE.TorusGeometry(.112, .028, 6, LITE ? 12 : 18).rotateX(Math.PI / 2).translate(0, .6, 0));
  const strip = g => { g.deleteAttribute('uv'); return g; };   // the rope's tie: the ring, a knot and two loose ends, one mesh
  BAG_PARTS.tie = shareGeo(mergeGeometries([BAG_PARTS.rope.clone(), new THREE.SphereGeometry(.045, 8, 6).translate(.02, .6, .11),
    new THREE.CylinderGeometry(.018, .022, .13, 6).rotateZ(.5).translate(.07, .55, .12), new THREE.CylinderGeometry(.018, .022, .11, 6).rotateZ(-.35).translate(-.02, .54, .125)].map(strip)));
  BAG_PARTS.badge = badgeGeometry();
  return BAG_PARTS;
}
// Laptop: the lumpy sack with its rim light, the tie, the three "$" coins (one draw), ink, a blob (5 draws). Lite: sack, tie
// and coins as one atlas-mapped mesh, ink, a blob (3 draws), no real shadow.
export function paperBag(scale = 1) {
  const g = new THREE.Group(), body = new THREE.Group(); body.scale.setScalar(BAG_S); g.add(body);
  const P = bagPartGeos();
  const sack = LITE ? new THREE.Mesh(bagCrowdGeometry(true), bagCrowdMat()) : new THREE.Mesh(bagGeometry(), bagMat()); sack.castShadow = !LITE; sack.receiveShadow = true; body.add(sack);
  inkOutline(sack, { px: 2.4, maxWorld: .045 });
  if (!LITE) { const tie = new THREE.Mesh(P.tie, ropeMat()); tie.castShadow = true; body.add(tie); body.add(new THREE.Mesh(P.badge, badgeMat())); }
  blobAt(g, .4, LITE ? .85 : .7);
  g.scale.setScalar(scale); g.userData.paper = true; g.userData.sack = sack; return g;
}
// one merged, vertex-coloured bag for InstancedMesh crowds (unroll's Long Road) and the lite bag: sack, rope and the three
// coins in one draw. The coins take the atlas's right half; sack and tie sample its white left half under their colours.
const bagCrowdGeos = {};
function bagCrowdGeometry(disc = true, far = false) {   // far: the Long Road's rows (thousands of bags): ~a third of the triangles
  const key = (disc ? 'disc' : 'plain') + (far ? 'Far' : ''); if (bagCrowdGeos[key]) return bagCrowdGeos[key]; const P = bagPartGeos(), c = new THREE.Color();
  const tint = (geo, hex, keepUv = false) => { const g = geo.index ? geo.toNonIndexed() : geo.clone(); for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && !(keepUv && k === 'uv')) g.deleteAttribute(k);
    if (!g.attributes.normal) g.computeVertexNormals(); c.set(hex); const n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < a.length; i += 3) { a[i] = c.r; a[i + 1] = c.g; a[i + 2] = c.b; } g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    if (!keepUv) { const uv = new Float32Array(n * 2); for (let i = 0; i < uv.length; i += 2) { uv[i] = .25; uv[i + 1] = .5; } g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); } return g; };
  const sack = bagGeometry(far ? 'far' : true);
  const tie = far ? new THREE.TorusGeometry(.112, .03, 4, 8).rotateX(Math.PI / 2).translate(0, .6, 0) : P.tie;
  const parts = [tint(sack, BAG_C), tint(tie, ROPE_C)]; if (disc) parts.push(tint(badgeGeometry(true, .5, .5), 0xffffff, true));
  if (far) tie.dispose();
  return (bagCrowdGeos[key] = shareGeo(mergeGeometries(parts)));
}
const bagCrowdMat = () => sharedMat('bagCrowd', () => rim(lbToon(0xffffff, { vertexColors: true, map: bagAtlasTex(), ramp: RAMP, grain: { amount: .1, scale: 10 } }), .35));

// ---- the coin: a gold disc on its edge, a "$" both sides, spinning (updateArt turns every live coin)
const coinGeos = new Map(), spinners = [];
export function makeCoin({ height = .32, spin = true } = {}) {
  const r = height * .44, th = r * .2, k = height.toFixed(3);
  let geo = coinGeos.get(k); if (!geo) { geo = shareGeo(new THREE.CylinderGeometry(r, r, th, LITE ? 18 : 28).rotateX(Math.PI / 2)); coinGeos.set(k, geo); }
  const edge = sharedMat('coinEdge', () => rim(lbToon(0xd99a1c, { ramp: RAMP, grain: false, emissive: 0x3a2200 }), .8));
  const face = sharedMat('coinFace', () => rim(lbToon(0xffffff, { map: coinFaceTex(), ramp: RAMP_SOFT, grain: false, emissive: 0x2a1800 }), .8));
  const back = sharedMat('coinBack', () => { const t = coinFaceTex().clone(); t.wrapS = THREE.RepeatWrapping; t.repeat.x = -1; t.needsUpdate = true; return rim(lbToon(0xffffff, { map: t, ramp: RAMP_SOFT, grain: false, emissive: 0x2a1800 }), .8); });
  const root = new THREE.Group(), coin = new THREE.Mesh(geo, [edge, face, back]); coin.position.y = r + height * .06; coin.castShadow = !LITE; root.add(coin); ink(coin, { px: 1.6, maxWorld: .02 });
  blobAt(root, r * 1.1, LITE ? .8 : .6);
  root.userData.coin = { mesh: coin, spin, phase: Math.random() * 6.28 }; root.userData.paper = true; spinners.push(new WeakRef(root)); return root;
}

// ---- the toy-brick box (makeCrate): a real box, printed faces, never a real logo (ART-DIRECTION rule 7)
function drawBrick(g, x, y, w, h, color, studs) {   // a toy brick side-on: body, a lit top band, studs; ink round everything
  const ink = PAL_CSS.ink, lighter = '#' + new THREE.Color(color).lerp(new THREE.Color(0xffffff), .28).getHexString();
  g.lineJoin = 'round'; g.lineWidth = 5; g.strokeStyle = ink; const sw = w / studs;
  for (let i = 0; i < studs; i++) { g.fillStyle = lighter; g.beginPath(); g.roundRect(x + sw * (i + .2), y - h * .22, sw * .6, h * .26, 5); g.fill(); g.stroke(); }
  g.fillStyle = css(color); g.beginPath(); g.roundRect(x, y, w, h, 7); g.fill(); g.stroke();
  g.fillStyle = 'rgba(255,255,255,.28)'; g.fillRect(x + 6, y + 5, w - 12, h * .18);
}
function boxFront(w, h) {
  const [c, g] = cvs(w, h), ink = PAL_CSS.ink;
  const gr = g.createLinearGradient(0, 0, w * .5, h); gr.addColorStop(0, '#6fa6ec'); gr.addColorStop(1, '#2f66c2'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgba(255,255,255,.16)'; for (const [x, y, r] of [[.2, .32, .2], [.82, .5, .26], [.5, .9, .3]]) { g.beginPath(); g.arc(x * w, y * h, r * h, 0, 7); g.fill(); }
  g.fillStyle = PAL_CSS.red; g.fillRect(0, 0, w, h * .2); g.lineWidth = 6; g.strokeStyle = ink; g.beginPath(); g.moveTo(0, h * .2); g.lineTo(w, h * .2); g.stroke();
  g.fillStyle = PAL_CSS.yellow; for (let i = 0; i < 5; i++) { g.beginPath(); g.arc(w * (.62 + i * .08), h * .1, h * .035, 0, 7); g.fill(); g.lineWidth = 3; g.stroke(); }
  // the badge: a cream roundel with a brick in it (the shop's icon, as on the lookbook's sign)
  g.fillStyle = PAL_CSS.cream; g.beginPath(); g.arc(h * .17, h * .17, h * .13, 0, 7); g.fill(); g.lineWidth = 5; g.stroke();
  drawBrick(g, h * .09, h * .17, h * .16, h * .07, PAL.red, 2);
  // the product: a little house built of bricks
  const u = w / 9, base = h * .86;
  drawBrick(g, u * 1.6, base - u * .9, u * 5.8, u * .9, PAL.red, 6);
  drawBrick(g, u * 2.1, base - u * 1.8, u * 2.3, u * .9, PAL.yellow, 2); drawBrick(g, u * 4.6, base - u * 1.8, u * 2.3, u * .9, PAL.yellow, 2);
  g.fillStyle = '#bfe6f7'; g.lineWidth = 5; g.strokeStyle = ink; g.beginPath(); g.roundRect(u * 4.6 + 12, base - u * 1.8 + 12, u * 1.1, u * .55, 4); g.fill(); g.stroke();
  drawBrick(g, u * 2.4, base - u * 2.7, u * 4.2, u * .9, 0x4f9440, 4);
  g.fillStyle = PAL_CSS.red; g.beginPath(); g.moveTo(u * 2, base - u * 2.7); g.lineTo(u * 4.5, base - u * 4.1); g.lineTo(u * 7, base - u * 2.7); g.closePath(); g.fill(); g.lineWidth = 6; g.stroke();
  g.fillStyle = PAL_CSS.yellow; g.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? h * .035 : h * .085; g.lineTo(w * .86 + Math.cos(a) * r, h * .36 + Math.sin(a) * r); } g.closePath(); g.fill(); g.lineWidth = 4; g.stroke();
  g.lineWidth = 12; g.strokeStyle = ink; g.strokeRect(0, 0, w, h);
  return c;
}
function boxSide(w, h) {
  const [c, g] = cvs(w, h); const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#5b93e0'); gr.addColorStop(1, '#2f66c2'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
  g.fillStyle = PAL_CSS.red; g.fillRect(0, 0, w, h * .2); g.lineWidth = 6; g.strokeStyle = PAL_CSS.ink; g.beginPath(); g.moveTo(0, h * .2); g.lineTo(w, h * .2); g.stroke();
  drawBrick(g, w * .22, h * .55, w * .56, h * .18, PAL.yellow, 2);
  g.lineWidth = 12; g.strokeRect(0, 0, w, h); return c;
}
function boxTop(w, h) {
  const [c, g] = cvs(w, h); g.fillStyle = PAL_CSS.red; g.fillRect(0, 0, w, h); g.fillStyle = '#e8493f'; g.fillRect(0, 0, w, h * .45);
  g.fillStyle = PAL_CSS.cream; g.fillRect(w * .44, 0, w * .12, h); g.lineWidth = 10; g.strokeStyle = PAL_CSS.ink; g.strokeRect(0, 0, w, h); return c;
}
let boxMats = null;
function crateMats() {
  if (boxMats) return boxMats; const m = c => lbToon(0xffffff, { map: cTex(c), ramp: RAMP_SOFT, grain: { amount: .035, scale: 12 } });
  const front = m(boxFront(512, 400)), side = m(boxSide(200, 400)), top = m(boxTop(512, 200));
  boxMats = [side, side, top, top, front, front]; boxMats.forEach(x => { x.userData.shared = true; }); return boxMats;
}
const boxGeos = new Map();
export function paperCrate(size = .5) {
  const w = size * 1.24, h = size, d = size * .48, k = size.toFixed(3);
  let geo = boxGeos.get(k); if (!geo) { geo = shareGeo(new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0)); boxGeos.set(k, geo); }
  const g = new THREE.Group(), box = new THREE.Mesh(geo, crateMats()); box.castShadow = !LITE || size > .4; box.receiveShadow = true; g.add(box);
  ink(box, { px: 1.9, maxWorld: .03, always: size > .2 });
  blobAt(g, w * .66, LITE ? .8 : .65, d / w * 1.7);
  g.userData.paper = true; g.userData.box = box; return g;
}

// ---- signs: the lookbook's board. A coloured board with a cream inner line, chunky Fredoka in cream with a fat ink
// outline, an icon roundel on the left so a child who can't read yet knows the shop by its picture.
function drawIcon(g, icon, cx, cy, s) {
  const ink = PAL_CSS.ink; g.lineJoin = 'round'; g.lineWidth = s * .07; g.strokeStyle = ink;
  const rr = (x, y, w, h, r, fill) => { g.fillStyle = fill; g.beginPath(); g.roundRect(x, y, w, h, r); g.fill(); g.stroke(); };
  if (icon === 'brick') {
    rr(cx - s * .42, cy - s * .12, s * .84, s * .46, s * .06, PAL_CSS.red); rr(cx - s * .42, cy - s * .28, s * .84, s * .18, s * .05, '#f0524a');
    for (const dx of [-.22, .22]) rr(cx + dx * s - s * .13, cy - s * .44, s * .26, s * .18, s * .07, '#f36a5c');
  } else if (icon === 'car') {
    rr(cx - s * .24, cy - s * .36, s * .46, s * .26, s * .08, '#bfe6f7');
    rr(cx - s * .46, cy - s * .14, s * .92, s * .3, s * .1, PAL_CSS.blue);
    for (const dx of [-.26, .26]) { g.fillStyle = '#2b2b30'; g.beginPath(); g.arc(cx + dx * s, cy + s * .18, s * .13, 0, 7); g.fill(); g.stroke(); g.fillStyle = PAL_CSS.cream; g.beginPath(); g.arc(cx + dx * s, cy + s * .18, s * .05, 0, 7); g.fill(); }
  } else if (icon === 'house') {
    rr(cx - s * .32, cy - s * .1, s * .64, s * .48, s * .03, PAL_CSS.cream);
    g.fillStyle = PAL_CSS.red; g.beginPath(); g.moveTo(cx - s * .44, cy - s * .06); g.lineTo(cx, cy - s * .44); g.lineTo(cx + s * .44, cy - s * .06); g.closePath(); g.fill(); g.stroke();
    rr(cx - s * .09, cy + s * .1, s * .18, s * .28, s * .03, '#8a5a30');
  } else if (icon === 'coin') {
    g.fillStyle = PAL_CSS.yellow; g.beginPath(); g.arc(cx, cy, s * .38, 0, 7); g.fill(); g.stroke();
    g.font = `700 ${s * .5}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#9a6412'; g.fillText('$', cx, cy + s * .03);
  }
}
const SIGN_W = 768;
function signCanvas(lines, { bg = PAL.blue, fg = PAL.cream, icon = null } = {}) {
  const ls = (lines || []).map(String).filter(Boolean); if (!ls.length) ls.push(' ');
  const two = ls.length > 1, h = two ? 300 : 220, w = SIGN_W, [c, g] = cvs(w, h);
  g.fillStyle = PAL_CSS.ink; g.beginPath(); g.roundRect(0, 0, w, h, h * .2); g.fill();
  g.fillStyle = css(bg); g.beginPath(); g.roundRect(10, 10, w - 20, h - 20, h * .16); g.fill();
  g.fillStyle = 'rgba(255,255,255,.13)'; g.beginPath(); g.roundRect(18, 16, w - 36, h * .34, h * .12); g.fill();   // the light from the upper left
  g.strokeStyle = css(fg); g.globalAlpha = .55; g.lineWidth = 6; g.beginPath(); g.roundRect(24, 24, w - 48, h - 48, h * .11); g.stroke(); g.globalAlpha = 1;
  let x0 = 34;
  if (icon) { const s = Math.min(h, 220) * .74, ix = 34 + s * .56; g.fillStyle = PAL_CSS.cream; g.beginPath(); g.arc(ix, h / 2, s * .56, 0, 7); g.fill();
    g.lineWidth = 7; g.strokeStyle = PAL_CSS.ink; g.stroke(); drawIcon(g, icon, ix, h / 2 + s * .02, s * .82); x0 = ix + s * .56 + 10; }
  const font = (n, wt) => `${wt} ${n}px ${FONT}`, room = (w - 34 - x0) * .94;
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
  const sizes = two ? [h * .36, h * .25] : [h * .6], lh = two ? [h * .46, h * .32] : [h];
  let y = two ? (h - lh[0] - lh[1]) / 2 : 0;
  ls.slice(0, 2).forEach((l, i) => {
    let size = sizes[i], wt = i ? 600 : 700; g.font = font(size, wt); while (g.measureText(l).width > room && size > 16) { size -= 3; g.font = font(size, wt); }
    const tx = x0 + (w - 34 - x0) / 2, ty = y + lh[i] / 2 + size * .06;
    g.lineWidth = size * .24; g.strokeStyle = PAL_CSS.ink; g.strokeText(l, tx, ty); g.fillStyle = css(fg); g.fillText(l, tx, ty); y += lh[i];
  });
  return c;
}
const timberMat = () => sharedMat('timber', () => lbToon(KC.timber, { ramp: RAMP, grain: { amount: .1, scale: 6 } }));
const SIGN_FACE_GRAIN = { amount: .03, scale: 10 };
// A sign: a painted board in a timber frame. Standalone signs swivel on their post to face the camera (yaw only, so they
// read from the road); fixed:true keeps it on its building (the stall's). setLines(lines) repaints it.
export function paperSign(lines, { width = 1.6, postHeight = 1.7, post = true, bg, fg, icon = null, fixed = false } = {}) {
  const g = new THREE.Group(); const look = { bg, fg, icon };
  const face = lbToon(0xffffff, { ramp: RAMP_SOFT, grain: SIGN_FACE_GRAIN });
  let frame = null, faceMesh = null, bh = 0;
  const root = fixed ? new THREE.Group() : spriteRoot({ w: width, h: width / 3.5, lean: 0, blobW: 0 });
  const holder = fixed ? root : root.userData.sprite.card; g.add(root);
  const draw = ls => {
    const c = signCanvas(ls, look), h = width * c.height / c.width; const old = face.map; face.map = cTex(c); face.needsUpdate = true; if (old) old.dispose();
    if (Math.abs(h - bh) > 1e-4) {
      bh = h; frame?.geometry.dispose(); faceMesh?.geometry.dispose();
      const fg2 = new THREE.BoxGeometry(width + .1, bh + .1, .07).translate(0, bh / 2, 0), pg = new THREE.PlaneGeometry(width, bh).translate(0, bh / 2, .0365);
      if (!frame) { frame = new THREE.Mesh(fg2, timberMat()); frame.castShadow = !LITE; frame.receiveShadow = true; holder.add(frame); inkOutline(frame, { px: 2, maxWorld: .035 });
        faceMesh = new THREE.Mesh(pg, face); faceMesh.receiveShadow = false; holder.add(faceMesh); }   // painted, evenly lit: the frame's own shadow would grey the letters
      else { frame.geometry = fg2; const hull = frame.children.find(o => o.userData.ink); if (hull) { frame.remove(hull); } inkOutline(frame, { px: 2, maxWorld: .035 }); faceMesh.geometry = pg; }
      frame.userData.h = bh; root.position.y = postHeight - bh;
      if (!fixed) { root.userData.sprite.h = bh; }
    }
    g.userData.lines = ls;
  };
  draw(lines);
  if (post) {   // a timber post up to the board, a collar the board swivels on
    const ph = postHeight - bh, p = new THREE.Mesh(new THREE.CylinderGeometry(.05, .065, ph, LITE ? 8 : 12).translate(0, ph / 2, 0), timberMat()); p.castShadow = true; p.receiveShadow = true; g.add(p); inkOutline(p, { px: 2, maxWorld: .03 });
    const collar = new THREE.Mesh(new THREE.BoxGeometry(.26, .08, .12).translate(0, ph - .04, 0), timberMat()); g.add(collar);
    blobAt(g, .24, .6);
  }
  g.userData.setLines = draw; g.userData.board = frame; g.userData.paper = true;
  g.userData.dispose = () => { face.map?.dispose(); face.dispose(); };
  return g;
}

// ---------- the storybook kit (after web/lookbook/buildings.js's Kit, ours, CC0) ----------
// Parts go through a matrix stack, are subdivided to STEP so the wobble and the AO have vertices to work with, carry their
// part index (the stall's six reveal groups) and their base colour. finish() bakes AO against the big boxes and the
// ground, wobbles every vertex, then merges by (part, base colour): the vertex colour is (jittered colour x AO) / base.
const STEP = LITE ? .5 : .28, AO_RAYS = LITE ? 6 : 12;
const AO_TINT = new THREE.Color(0x5c3a28);   // a fully occluded corner falls toward warm brown, never grey
const KC = { timber: 0x6e4528, plaster: 0xfbedcc, stoneWarm: 0xc7b49a, stoneDark: 0x9e8f7c, stoneHouse: 0xe2c79c, white: 0xfaf1dc, door: 0x8a5a30, brass: 0xe0b040, leaf: 0x5f9e47, leafDark: 0x4b8540, glass: 0x5a82a6, tyre: 0x3b3b40 };
const GLASS_C = new THREE.Color(KC.glass);
const segs = (len, step = STEP) => Math.max(1, Math.min(24, Math.ceil(len / step - 1e-6)));
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const _ke = new THREE.Euler(), _kq = new THREE.Quaternion(), _k1 = new THREE.Vector3(1, 1, 1), _kv = new THREE.Vector3(), _kc = new THREE.Color(), _kb = new THREE.Color();
const TM = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => new THREE.Matrix4().compose(V3(x, y, z), _kq.setFromEuler(_ke.set(rx, ry, rz)), _k1);
function krng(seed) { let s = (Math.imul(seed | 0, 2654435761) >>> 0) || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
function ihash(x, y, z, seed) { let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1440670441) + Math.imul(seed, 2246822519); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
const fade = t => t * t * (3 - 2 * t);
function vnoise(x, y, z, seed = 0) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z), fx = fade(x - ix), fy = fade(y - iy), fz = fade(z - iz);
  const L = (a, b, t) => a + (b - a) * t, h = (a, b, c) => ihash(ix + a, iy + b, iz + c, seed);
  return L(L(L(h(0, 0, 0), h(1, 0, 0), fx), L(h(0, 1, 0), h(1, 1, 0), fx), fy), L(L(h(0, 0, 1), h(1, 0, 1), fx), L(h(0, 1, 1), h(1, 1, 1), fx), fy), fz);
}
// ray-cast AO against oriented boxes and the ground; directions on a cosine-weighted golden-angle spiral
function aoDirs(k) { const out = []; for (let i = 0; i < k; i++) { const r = Math.sqrt((i + .5) / k), a = i * 2.399963; out.push([r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - r * r)]); } return out; }
function obb(m, hx, hy, hz, pad) { const e = m.clone().invert().elements, box = new THREE.Box3(V3(-hx, -hy, -hz), V3(hx, hy, hz)).applyMatrix4(m).expandByScalar(pad); return { e: Float64Array.from(e), h: [hx, hy, hz], box }; }
function rayOBB(o, ox, oy, oz, dx, dy, dz) {
  const e = o.e, L = [e[0] * ox + e[4] * oy + e[8] * oz + e[12], e[1] * ox + e[5] * oy + e[9] * oz + e[13], e[2] * ox + e[6] * oy + e[10] * oz + e[14]];
  const D = [e[0] * dx + e[4] * dy + e[8] * dz, e[1] * dx + e[5] * dy + e[9] * dz, e[2] * dx + e[6] * dy + e[10] * dz], H = o.h; let t0 = -Infinity, t1 = Infinity;
  for (let i = 0; i < 3; i++) { if (Math.abs(D[i]) < 1e-9) { if (L[i] < -H[i] || L[i] > H[i]) return Infinity; continue; }
    let a = (-H[i] - L[i]) / D[i], b = (H[i] - L[i]) / D[i]; if (a > b) { const t = a; a = b; b = t; } if (a > t0) t0 = a; if (b < t1) t1 = b; if (t0 > t1) return Infinity; }
  return t0 > 1e-3 ? t0 : Infinity;
}
function bakeAO(pos, nrm, occ, { rays = 12, maxD = 1, ground = true, offset = .025 } = {}) {
  const dirs = aoDirs(rays), n = pos.count, ao = new Float32Array(n), N = new THREE.Vector3(), Tg = new THREE.Vector3(), B = new THREE.Vector3(), P = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    N.fromBufferAttribute(nrm, i).normalize(); P.fromBufferAttribute(pos, i).addScaledVector(N, offset);
    Tg.set(Math.abs(N.y) < .9 ? 0 : 1, Math.abs(N.y) < .9 ? 1 : 0, 0).cross(N).normalize(); B.crossVectors(N, Tg);
    const near = occ.filter(o => o.box.containsPoint(P)); let occl = 0;
    for (const [a, b, c] of dirs) { const dx = Tg.x * a + B.x * b + N.x * c, dy = Tg.y * a + B.y * b + N.y * c, dz = Tg.z * a + B.z * b + N.z * c; let t = Infinity;
      if (ground && dy < -1e-4 && P.y > 0) t = P.y / -dy; for (const o of near) { const h = rayOBB(o, P.x, P.y, P.z, dx, dy, dz); if (h < t) t = h; } if (t < maxD) occl += 1 - t / maxD; }
    ao[i] = 1 - occl / rays;
  }
  return ao;
}
function gridGeo(p0, U, Vv, nu, nv, colorFn) {
  const n = new THREE.Vector3().crossVectors(U, Vv).normalize(), pos = [], nrm = [], idx = [], col = [], tmp = new THREE.Color();
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const p = p0.clone().addScaledVector(U, i / nu).addScaledVector(Vv, j / nv); pos.push(p.x, p.y, p.z); nrm.push(n.x, n.y, n.z); if (colorFn) { colorFn(i / nu, j / nv, tmp); col.push(tmp.r, tmp.g, tmp.b); } }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1; idx.push(a, b, d, a, d, c); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); g.setIndex(idx);
  if (colorFn) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); return g;
}
function triGeo(a, b, c, n) {
  const U = b.clone().sub(a), Vv = c.clone().sub(a), nn = new THREE.Vector3().crossVectors(U, Vv).normalize(), pos = [], nrm = [], idx = [], row = []; let k = 0;
  for (let i = 0; i <= n; i++) { row[i] = k; for (let j = 0; j <= n - i; j++) { const p = a.clone().addScaledVector(U, i / n).addScaledVector(Vv, j / n); pos.push(p.x, p.y, p.z); nrm.push(nn.x, nn.y, nn.z); k++; } }
  for (let i = 0; i < n; i++) for (let j = 0; j < n - i; j++) { const p = row[i] + j, q = row[i + 1] + j; idx.push(p, q, p + 1); if (j < n - i - 1) idx.push(p + 1, q, q + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); g.setIndex(idx); return g;
}
function outward(g) {   // a convex part centred on the origin: flip any triangle facing the centre, then reset normals
  const P = g.attributes.position, I = g.index.array, a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < I.length; i += 3) { a.fromBufferAttribute(P, I[i]); b.fromBufferAttribute(P, I[i + 1]); c.fromBufferAttribute(P, I[i + 2]); n.subVectors(b, a).cross(c.clone().sub(a)); if (n.dot(a.add(b).add(c)) < 0) { const t = I[i + 1]; I[i + 1] = I[i + 2]; I[i + 2] = t; } }
  g.computeVertexNormals(); return g;
}
function chamferGeo(w, h, d, c, step = STEP) {   // a box with its four vertical edges cut at 45 degrees, capped
  const x = w / 2, z = d / 2; c = Math.min(c, x * .45, z * .45);
  const P = [V3(x - c, 0, z), V3(x, 0, z - c), V3(x, 0, -z + c), V3(x - c, 0, -z), V3(-x + c, 0, -z), V3(-x, 0, -z + c), V3(-x, 0, z - c), V3(-x + c, 0, z)], parts = [], up = V3(0, h, 0), nv = segs(h, step);
  for (let i = 0; i < 8; i++) { const a = P[i], b = P[(i + 1) % 8], U = a.clone().sub(b); parts.push(gridGeo(b.clone().setY(-h / 2), U, up, segs(U.length(), step), nv)); }
  for (const top of [1, -1]) { const pos = [0, top * h / 2, 0], nrm = [0, top, 0], idx = []; for (const p of P) { pos.push(p.x, top * h / 2, p.z); nrm.push(0, top, 0); }
    for (let i = 0; i < 8; i++) top > 0 ? idx.push(0, 1 + i, 1 + (i + 1) % 8) : idx.push(0, 1 + (i + 1) % 8, 1 + i);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); g.setIndex(idx); parts.push(g); }
  return outward(mergeGeometries(parts));
}
function clean(g) {
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(k)) g.deleteAttribute(k);
  if (!g.index) { const n = g.attributes.position.count, a = new Uint32Array(n); for (let i = 0; i < n; i++) a[i] = i; g.setIndex(new THREE.BufferAttribute(a, 1)); }
  if (!g.attributes.normal) g.computeVertexNormals(); return g;
}
function paint(g, color) {
  if (g.attributes.color) return g; const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; } g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g;
}
function brickGeo(cols, rows, u) {   // a toy brick: body + studs (no lettering, rule 7)
  const h = u * 1.2, parts = [new THREE.BoxGeometry(cols * u, h, rows * u).translate(0, h / 2, 0)];
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) parts.push(new THREE.CylinderGeometry(u * .3, u * .3, u * .22, LITE ? 6 : 10).translate((i - (cols - 1) / 2) * u, h + u * .11, (j - (rows - 1) / 2) * u));
  return mergeGeometries(parts.map(p => { p.deleteAttribute('uv'); return p; }));
}
function shingleGeo(tw = .26, tl = .24) {   // a scalloped tab, 2.4 cm thick; x along the ridge, z down-slope, y out of the roof
  const s = new THREE.Shape(); s.moveTo(-tw / 2, 0); s.lineTo(tw / 2, 0); s.lineTo(tw / 2, -tl * .5); s.quadraticCurveTo(tw / 2, -tl, 0, -tl); s.quadraticCurveTo(-tw / 2, -tl, -tw / 2, -tl * .5); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: .024, bevelEnabled: false, curveSegments: LITE ? 2 : 5 }); g.rotateX(-Math.PI / 2); g.deleteAttribute('uv'); return g;
}

class Kit {
  constructor({ seed = 1, wob = .02, lean = [0, 0] } = {}) { this.seed = seed; this.r = krng(seed); this.wob = wob; this.lean = lean; this.M = new THREE.Matrix4(); this.stack = []; this.pieces = []; this.occ = []; this.tiles = []; this.part = 0; this.sags = []; }
  push(m) { this.stack.push(this.M.clone()); this.M = this.M.clone().multiply(m); return this; }
  pop() { this.M = this.stack.pop(); return this; }
  at(m, fn) { this.push(m); fn(); this.pop(); return this; }
  jit(a) { return (this.r() - .5) * 2 * a; }
  faceM(face, W, D) { return { front: TM(0, 0, D / 2), right: TM(W / 2, 0, 0, 0, Math.PI / 2), back: TM(0, 0, -D / 2, 0, Math.PI), left: TM(-W / 2, 0, 0, 0, -Math.PI / 2) }[face]; }
  onFace(face, W, D, fn) { return this.at(this.faceM(face, W, D), fn); }
  // color = the jittered colour this piece is painted; base = the material colour it is merged under
  add(g, color, m, { base = color, occ, hx, hy, hz, glass = false } = {}) {
    const M = this.M.clone(); if (m) M.multiply(m); g = clean(g); paint(g, color); g.applyMatrix4(M);
    this.pieces.push({ g, base: glass ? 'glass' : base, part: this.part }); if (occ) this.occ.push(obb(M, hx, hy, hz, 1.1)); return g;
  }
  box(w, h, d, x, y, z, color, o = {}) { return this.add(new THREE.BoxGeometry(w, h, d, segs(w), segs(h), segs(d)), color, TM(x, y, z, o.rx || 0, o.ry || 0, o.rz || 0), { base: o.base, occ: o.occ, hx: w / 2, hy: h / 2, hz: d / 2 }); }
  chamferBox(w, h, d, c, x, y, z, color, o = {}) { return this.add(chamferGeo(w, h, d, c), color, TM(x, y, z, o.rx || 0, o.ry || 0, o.rz || 0), { base: o.base, occ: o.occ, hx: w / 2, hy: h / 2, hz: d / 2 }); }
  cyl(r0, r1, h, x, y, z, color, o = {}) { return this.add(new THREE.CylinderGeometry(r0, r1, h, o.seg || (LITE ? 8 : 12), segs(h)), color, TM(x, y, z, o.rx || 0, o.ry || 0, o.rz || 0), { base: o.base }); }
  ball(r, x, y, z, color) { return this.add(new THREE.IcosahedronGeometry(r, LITE ? 0 : 1), color, TM(x, y, z, this.r() * 3, this.r() * 3, 0)); }
  tri(a, b, c, color) { return this.add(triGeo(a, b, c, segs(Math.max(a.distanceTo(b), a.distanceTo(c)))), color); }
  // planks: n boards side by side along x, each a little lighter or darker (jitter on the vertex, base on the material)
  planks(n, w, h, d, x, y, z, color, o = {}) { for (let i = 0; i < n; i++) { const c = _kc.set(color).offsetHSL(0, 0, this.jit(o.j ?? .04)).getHex(); this.box(w / n - (o.gap ?? .012), h, d, x - w / 2 + (i + .5) * w / n, y, z + this.jit(.004), c, { base: color, rx: o.rx, occ: o.occ && i === (n >> 1) }); } }
  // shingle rows on one slope: R = top-centre, e = unit down-slope, a = unit along the ridge, L = slope length, len = row width
  slopeTiles(R, e, a, L, len, color, { tw = .26, tl = .24, overlap = .52 } = {}) {
    const n = new THREE.Vector3().crossVectors(e, a); if (n.y < 0) { a = a.clone().negate(); n.negate(); }
    const basis = new THREE.Matrix4().makeBasis(a, n, e), step = tl * overlap, rows = Math.ceil((L - tl * .3) / step), tilt = new THREE.Matrix4().makeRotationX(-Math.atan2(.024 * 1.3, step)), base = new THREE.Color(color);
    for (let k = 0; k < rows; k++) {
      const s = Math.max(0, L - tl - k * step), cnt = Math.max(1, Math.round(len / tw)), w = len / cnt, off = (k % 2) * .5;
      for (let i = 0; i < cnt + (off ? 1 : 0); i++) {
        let u0 = -len / 2 + (i - off) * w, u1 = u0 + w; u0 = Math.max(u0, -len / 2); u1 = Math.min(u1, len / 2); const tw2 = u1 - u0; if (tw2 < w * .2) continue; const u = (u0 + u1) / 2;
        const p = R.clone().addScaledVector(e, s).addScaledVector(a, u + this.jit(.012)).addScaledVector(n, .004 + k * .0004);
        const m = basis.clone().multiply(tilt).multiply(new THREE.Matrix4().makeRotationY(this.jit(.05))); m.scale(V3(tw2 / tw * (1 + this.jit(.03)), 1, 1 + this.jit(.06))); m.setPosition(p);
        const c = base.clone().offsetHSL(this.jit(.012), this.jit(.05), this.jit(.06)); if (this.r() < .07) c.offsetHSL(0, 0, -.06);
        this.tiles.push({ m: this.M.clone().multiply(m), c, n: n.clone().transformDirection(this.M) });
      }
    }
  }
  // a door with depth: casing, plank leaf, battens, a brass knob, a step stone (face coordinates: x along, z out)
  door(x, w, h, { color = KC.door, casing = KC.white, y = 0, step = KC.stoneWarm } = {}) {
    const cd = .14, cw = .1;
    for (const s of [-1, 1]) this.box(cw, h + .05, cd, x + s * (w / 2 + cw / 2), y + h / 2, cd / 2, casing, { occ: true });
    this.box(w + cw * 2 + .1, .14, cd + .03, x, y + h + .07, (cd + .03) / 2, casing, { occ: true });
    this.planks(4, w, h - .01, .035, x, y + h / 2, .018, color, { j: .03 });
    const dark = _kb.set(color).multiplyScalar(.78).getHex(); for (const yy of [.2, .78]) this.box(w * .9, .07, .025, x, y + h * yy, .045, dark);
    this.ball(.035, x + w * .32, y + h * .48, .07, KC.brass);
    if (step) this.box(w + .4, .1, .34, x, y - .05, .17, step, { occ: true });
  }
  // a window: vertex-painted glass (sky gradient, dark edges, a glint), frame, lintel, sill, muntins, optional flower box
  window(x, y, w, h, { frame = KC.white, flowers = null } = {}) {
    const glint = .35 + this.r() * .3, gl = new THREE.Color(KC.glass);
    this.add(gridGeo(V3(x - w / 2, y, .015), V3(w, 0, 0), V3(0, h, 0), 4, 5, (u, v, out) => { const edge = Math.min(u, 1 - u, v, 1 - v), d = Math.abs((u - v * .7) - glint + .2);
      out.set(0x31506e).lerp(_kb.set(0x7fa6c6), v * .8).multiplyScalar(.55 + .45 * Math.min(1, edge * 6)); if (d < .09 && edge > .05) out.lerp(_kb.set(0xd7e6ee), .55); }), gl.getHex(), null, { glass: true });
    const fw = .07, fd = .08;
    for (const s of [-1, 1]) this.box(fw, h + fw, fd, x + s * (w / 2 + fw / 2), y + h / 2, fd / 2, frame);
    this.box(w + fw * 2.6, fw * 1.4, fd * 1.1, x, y + h + fw * .7, fd * .55, frame);
    this.box(w + fw * 3, .055, .16, x, y - .03, .08, frame, { rx: .08 });
    this.box(.03, h, .035, x, y + h / 2, .03, frame); this.box(w, .03, .035, x, y + h / 2, .03, frame);
    if (flowers) { this.box(w + .1, .15, .17, x, y - .16, .1, PAL.wood); flowers.push({ M: this.M.clone(), x, y: y - .08, z: .12, w }); }
  }
  // a gable roof, ridge along x over a W x D footprint centred on the origin
  gableRoof({ W, D, eaveY, rise, overX = .25, overZ = .32, tile, deck = KC.timber, barge = PAL.cream, gable, tiles = true }) {
    const half = D / 2, ang = Math.atan2(rise, half), Ls = Math.hypot(rise, half), L = Ls + overZ / Math.cos(ang), top = eaveY + rise, len = W + 2 * overX;
    for (const s of [1, -1]) {
      const e = V3(0, -Math.sin(ang), s * Math.cos(ang)), n = V3(0, Math.cos(ang), s * Math.sin(ang)), R = V3(0, top, 0), mid = R.clone().addScaledVector(e, L / 2).addScaledVector(n, -.035);
      this.add(new THREE.BoxGeometry(len, .07, L, segs(len), 1, segs(L)), tiles ? deck : tile, TM(mid.x, mid.y, mid.z, s * ang, 0, 0), { occ: true, hx: len / 2, hy: .035, hz: L / 2 });
      const ee = R.clone().addScaledVector(e, L).addScaledVector(n, -.07); this.box(len + .04, .14, .05, ee.x, ee.y, ee.z, barge, { rx: s * ang * .3 });
      if (tiles) this.slopeTiles(R.clone(), e, V3(1, 0, 0), L, len - .04, tile, LITE ? { tw: .4, tl: .36 } : {});
      for (const sx of [-1, 1]) { const b = R.clone().addScaledVector(e, L / 2).addScaledVector(n, -.04); this.box(.05, .17, L + .05, sx * (len / 2 + .025), b.y, b.z, barge, { rx: s * ang }); }
    }
    for (const sx of [-1, 1]) { const x = sx * W / 2; this.tri(V3(x, eaveY, half * sx), V3(x, eaveY, -half * sx), V3(x, top - .02, 0), gable); }
    this.add(new THREE.CylinderGeometry(.075, .075, len + .08, LITE ? 6 : 10, segs(len)), _kb.set(tile).multiplyScalar(.72).getHex(), TM(0, top + .035, 0, 0, 0, Math.PI / 2));
    this.sags.push({ len, y0: eaveY, y1: top + .2, amt: .035 });
    return { top, L, ang };
  }
  wobble(p) {
    const f = .55, A = this.wob, s = this.seed * 7;
    const nx = vnoise(p.x * f, p.y * f, p.z * f, s) - .5, ny = vnoise(p.x * f + 31.7, p.y * f, p.z * f, s) - .5, nz = vnoise(p.x * f, p.y * f + 57.1, p.z * f, s) - .5, hx = vnoise(p.x * 2.3, p.y * 2.3, p.z * 2.3, s + 3) - .5;
    let dy = ny * 1.2 * A; for (const g of this.sags) { const u = p.x / (g.len / 2); if (Math.abs(u) < 1.05 && p.y > g.y0) dy -= g.amt * Math.max(0, 1 - u * u) * THREE.MathUtils.smoothstep(p.y, g.y0, g.y1); }
    p.x += nx * 2 * A + hx * A * .5 + this.lean[0] * p.y; p.y += dy; p.z += nz * 2 * A + hx * A * .5 + this.lean[1] * p.y;
  }
  // -> { pieces: [{ part, base, geo }], tiles: [{ part, m, c }] } with AO and wobble baked; vertex colour = colour x AO / base
  finish() {
    const all = this.pieces.map(p => p.g), merged = mergeGeometries(all), ao = bakeAO(merged.attributes.position, merged.attributes.normal, this.occ, { rays: AO_RAYS, maxD: .9 });
    let o = 0; for (const p of this.pieces) { const n = p.g.attributes.position.count, C = p.g.attributes.color, P = p.g.attributes.position; const base = p.base === 'glass' ? null : _kb.set(p.base);
      for (let i = 0; i < n; i++) { _kc.fromBufferAttribute(C, i).lerp(AO_TINT, (1 - Math.pow(ao[o + i], 1.25)) * .78);
        if (base) _kc.setRGB(_kc.r / Math.max(base.r, .03), _kc.g / Math.max(base.g, .03), _kc.b / Math.max(base.b, .03));
        else _kc.setRGB(_kc.r / GLASS_C.r, _kc.g / GLASS_C.g, _kc.b / GLASS_C.b);
        C.setXYZ(i, Math.min(_kc.r, 2.5), Math.min(_kc.g, 2.5), Math.min(_kc.b, 2.5)); _kv.fromBufferAttribute(P, i); this.wobble(_kv); P.setXYZ(i, _kv.x, _kv.y, _kv.z); }
      p.g.computeVertexNormals(); o += n; }
    merged.dispose();
    if (this.tiles.length) {
      const p = new Float32Array(this.tiles.length * 3), nn = new Float32Array(this.tiles.length * 3);
      this.tiles.forEach((t, i) => { _kv.setFromMatrixPosition(t.m); p.set([_kv.x, _kv.y, _kv.z], i * 3); nn.set([t.n.x, t.n.y, t.n.z], i * 3); });
      const tao = bakeAO(new THREE.BufferAttribute(p, 3), new THREE.BufferAttribute(nn, 3), this.occ, { rays: AO_RAYS, maxD: .9, offset: .05 });
      this.tiles.forEach((t, i) => { t.c.lerp(AO_TINT, (1 - Math.pow(tao[i], 1.2)) * .8); _kv.setFromMatrixPosition(t.m); this.wobble(_kv); t.m.setPosition(_kv); });
    }
    const groups = new Map(); for (const p of this.pieces) { const k = p.part + '|' + p.base; if (!groups.has(k)) groups.set(k, { part: p.part, base: p.base, list: [] }); groups.get(k).list.push(p.g); }
    const pieces = []; for (const gr of groups.values()) { const geo = mergeGeometries(gr.list); gr.list.forEach(g => g.dispose()); geo.computeBoundingSphere(); pieces.push({ part: gr.part, base: gr.base, geo: shareGeo(geo) }); }
    return { pieces, tiles: this.tiles.map(t => ({ part: t.part ?? 2, m: t.m, c: t.c })) };
  }
}
const kitMat = base => base === 'glass' ? sharedMat('kit:glass', () => lbToon(KC.glass, { vertexColors: true, ramp: RAMP, grain: false }))
  : sharedMat('kit:' + base, () => lbToon(base, { vertexColors: true, ramp: RAMP, grain: { amount: .06, scale: 1.8 } }));
let shingle = null; const tileMat = () => sharedMat('kit:tiles', () => lbToon(0xffffff, { ramp: RAMP, grain: { amount: .05, scale: 2.2, ramp: .05 } }));
const bitsMat = () => sharedMat('kit:bits', () => lbToon(0xffffff, { ramp: RAMP, grain: false }));
// The awning (buildings.js's): striped boards with a scalloped valance, local y = distance from the hanging edge, so the
// wind bends the free edge most. One mesh per stripe colour (the hub's Baker keeps material colours, not vertex colours).
const AWN_WIND = { amount: .09, from: 0, stiffness: 1.4 };
function awningGeos(a, n = 9) {
  const sw = a.w / n, rot = Math.PI / 2 + a.droop, down = new THREE.Matrix4().makeRotationX(-rot), by = [[], []];
  for (let i = 0; i < n; i++) {
    const x = -a.w / 2 + (i + .5) * sw; by[i % 2].push(new THREE.BoxGeometry(sw, a.L, .018, 1, LITE ? 3 : 6, 1).translate(x, a.L / 2, 0));
    const sh = new THREE.Shape(); sh.moveTo(-sw / 2, 0); sh.absarc(0, 0, sw / 2, Math.PI, 2 * Math.PI, false); sh.closePath();
    const sc = new THREE.ExtrudeGeometry(sh, { depth: .018, bevelEnabled: false, curveSegments: LITE ? 3 : 6 }).translate(0, 0, -.009); sc.applyMatrix4(down); sc.translate(x, a.L, 0); by[i % 2].push(sc);
  }
  return by.map(list => shareGeo(mergeGeometries(list.map(g => { g.deleteAttribute('uv'); return g.index ? g.toNonIndexed() : g; }))));
}
const awnMat = hex => sharedMat('awn:' + hex, () => lbToon(hex, { ramp: RAMP, wind: AWN_WIND, side: THREE.DoubleSide, grain: { amount: .05 } }));

// ---------- the stalls (fight's and the hub's buildings) ----------
// Same massing, footprint and six reveal parts as before (foundation, walls, roof, sign, flag, extras), so colliders, the
// reveal and every camera framing hold. Built once per kind and wall height; each stall gets its own meshes on the shared
// geometry and materials.
const STALL_LOOK = {
  lego: { wall: 0xeec46c, panel: 0xdc8f3a, trim: PAL.red, frame: PAL.cream, door: 0x8a5a30, tile: 0xc8413a, awning: [PAL.red, PAL.cream], sign: { bg: PAL.yellow, fg: PAL.red, icon: 'brick' }, walls: 'timber' },
  cars: { wall: 0xcfe4f0, trim: PAL.blue, frame: KC.white, door: 0x6b4423, tile: 0x3a6fc0, awning: [PAL.blue, PAL.cream], sign: { bg: PAL.blue, fg: PAL.cream, icon: 'car' }, walls: 'clap' },
  house: { wall: 0xfbedcc, trim: 0x4f9440, frame: KC.white, door: 0x8a5a30, tile: 0x4f9440, awning: [0x4f9440, PAL.cream], sign: { bg: 0x4f9440, fg: PAL.cream, icon: 'house' }, walls: 'stone' },
};
const stallBuilds = new Map();
function buildStallKit(kind, H) {
  const key = kind + '|' + H.toFixed(2); if (stallBuilds.has(key)) return stallBuilds.get(key);
  const look = STALL_LOOK[kind] || STALL_LOOK.lego, k = new Kit({ seed: { lego: 11, cars: 17, house: 23 }[kind] || 5, wob: .018, lean: [.004, -.003] }), W = 2.6, F = .3, flowers = [];
  // 1 foundation: a chamfered stone plinth, a plank deck on top, a step stone at the door
  k.part = 0; k.chamferBox(3, F, 3, .16, 0, F / 2, 0, KC.stoneWarm, { occ: true });
  k.planks(10, 2.9, .04, 2.9, 0, F + .02, 0, PAL.wood, { j: .05, gap: .014 });
  k.chamferBox(1, .1, .5, .08, 0, .05, 1.7, KC.stoneWarm, { occ: true });
  // 2 walls: a core, timber posts, plates, the door between two windows, a window on each side, the awning over the door
  k.part = 1; k.box(W - .02, H, W - .02, 0, F + H / 2, 0, look.wall, { occ: true });
  if (look.walls === 'clap') for (const f of ['front', 'right', 'back', 'left']) k.onFace(f, W - .02, W - .02, () => { const n = Math.round(H / .2), bh = H / n; for (let i = 0; i < n; i++) k.box(W - .1, bh * 1.18, .035, 0, F + (i + .5) * bh, .02, _kc.set(look.wall).offsetHSL(0, 0, k.jit(.02)).getHex(), { base: look.wall, rx: -.11 }); });
  if (look.walls === 'stone') for (const f of ['front', 'right', 'back', 'left']) k.onFace(f, W - .02, W - .02, () => { k.box(W - .12, .55, .05, 0, F + .275, .02, KC.stoneHouse);
    for (let i = 0; i < 9; i++) k.box(.24 + k.r() * .16, .12 + k.r() * .05, .03, k.jit(W / 2 - .35), F + .1 + k.r() * .35, .05, _kc.set(KC.stoneHouse).offsetHSL(0, 0, k.jit(.07)).getHex(), { base: KC.stoneHouse }); });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.chamferBox(.16, H + .04, .16, .035, sx * W / 2, F + H / 2, sz * W / 2, KC.timber, { occ: true });
  for (const f of ['front', 'right', 'back', 'left']) k.onFace(f, W - .02, W - .02, () => {
    k.box(W, .1, .07, 0, F + .05, .035, KC.timber); k.box(W, .12, .07, 0, F + H - .06, .035, KC.timber);
    if (look.walls === 'timber' && f !== 'front') { for (const x of [-.65, .65]) k.box(.09, H - .2, .06, x, F + H / 2, .03, KC.timber); k.box(1.0, .08, .055, 0, F + H * .45, .028, KC.timber, { rz: .55 }); }
    // the lookbook stall's panelled front: a timber rail at sill height and raised boards in a deeper amber below it, one
    // pair to each bay between the posts (the front's door bay stays open), so the lower wall is never one flat slab
    if (look.panel) { const railY = F + .5, bays = f === 'front' ? [[-1.15, -.47], [.47, 1.15]] : [[-1.22, -.69], [-.61, .61], [.69, 1.22]];
      for (const [a, b] of bays) { k.box(b - a + .04, .07, .07, (a + b) / 2, railY, .04, KC.timber);
        const n = b - a > .9 ? 3 : 2, w = (b - a) / n;
        for (let i = 0; i < n; i++) { const x = a + (i + .5) * w; k.box(w - .07, .3, .035, x, F + .28, .022, _kc.set(look.panel).offsetHSL(0, 0, k.jit(.025)).getHex(), { base: look.panel });
          k.box(w - .17, .2, .02, x, F + .28, .045, _kc.set(look.panel).offsetHSL(0, -.05, .06).getHex(), { base: look.panel }); }
        for (let i = 0; i <= n; i++) k.box(.045, .36, .05, a + i * w, F + .28, .03, KC.timber); } }
  });
  const proud = look.walls === 'clap' ? .045 : 0;   // on clapboards the door and windows stand proud of the boards
  k.onFace('front', W - .02, W - .02, () => k.at(TM(0, 0, proud), () => {
    k.door(0, .66, 1.3, { color: look.door, casing: look.trim, y: F, step: null });
    for (const x of [-.85, .85]) k.window(x, F + .72, .46, .56, { frame: look.frame, flowers });
    if (look.walls === 'timber') for (const x of [-1.2, 1.2]) k.box(.09, H - .2, .06, x, F + H / 2, .03, KC.timber);
  }));
  for (const f of ['right', 'left']) k.onFace(f, W - .02, W - .02, () => k.at(TM(0, 0, proud), () => k.window(0, F + .75, .56, .6, { frame: look.frame, flowers: kind === 'house' && f === 'right' ? null : flowers })));
  // 3 roof: a shingled gable, ridge along x, cream barge boards, gables in the wall colour (and a chimney on the house)
  k.part = 2; const eaveY = F + H, roof = k.gableRoof({ W, D: W, eaveY, rise: 1.0, overX: .25, overZ: .32, tile: look.tile, gable: look.wall, tiles: true });
  if (kind === 'house') { k.chamferBox(.36, .8, .36, .06, -.7, eaveY + .95, -.5, KC.stoneDark, { occ: true }); k.box(.46, .08, .46, -.7, eaveY + 1.39, -.5, 0x8f877c); }
  // 4 the sign's two posts (the board itself is its own mesh, so setLines can repaint it)
  k.part = 3; for (const s of [-1, 1]) k.box(.08, .5, .08, s * .62, eaveY + .1, W / 2 + .44, KC.timber);
  // 5 the flag pole on the ridge
  k.part = 4; k.cyl(.025, .032, 1.1, .9, roof.top + .6, 0, PAL.cream); k.ball(.065, .9, roof.top + 1.17, 0, PAL.yellow);
  // 6 extras: the house's outside stairs to a landing on its right side
  k.part = 5;
  if (kind === 'house') { const x0 = W / 2, sw = .62, landY = F + 1.2;
    k.box(sw, .1, .7, x0 + sw / 2, landY - .05, -1.0, PAL.wood, { occ: true });
    for (let i = 0; i < 7; i++) k.box(sw, .08, .32, x0 + sw / 2, landY - .15 * (i + 1) - .04, -.5 + i * .3, _kc.set(PAL.wood).offsetHSL(0, 0, k.jit(.04)).getHex(), { base: PAL.wood });
    // chunky like the roof: square timber legs under the landing and the flight, and a deep stringer board along the outer edge
    for (const z of [-1.3, -.7]) k.chamferBox(.14, landY - .1, .14, .03, x0 + sw - .08, (landY - .1) / 2, z, KC.timber, { occ: true });
    for (let i = 1; i < 6; i += 2) k.chamferBox(.13, Math.max(.05, landY - .15 * (i + 1)), .13, .03, x0 + sw - .08, (landY - .15 * (i + 1)) / 2, -.5 + i * .3, KC.timber);
    { const run = 7 * .3, rise = 7 * .15, len = Math.hypot(run, rise), ang = Math.atan2(rise, run); k.box(.07, .24, len, x0 + sw + .005, landY - .1 - rise / 2 - .06, -.5 + run / 2 - .15, KC.timber, { rx: ang }); }
    for (const z of [-1.33, -.67, -.2, .4, .95]) { const y0 = z < -.6 ? landY : landY - .15 * ((z + .5) / .3 + 1); k.chamferBox(.065, .8, .065, .015, x0 + sw - .03, y0 + .4, z, PAL.cream); }
    k.box(.07, .06, 2.4, x0 + sw - .03, landY + .55, -.25, PAL.cream, { rx: -.43 }); }
  if (kind === 'cars') { k.cyl(.27, .3, .36, 1.12, .18, 1.63, KC.stoneWarm, { seg: LITE ? 12 : 20 }); k.cyl(.29, .29, .04, 1.12, .37, 1.63, PAL.cream, { seg: LITE ? 12 : 20 }); }   // the toy car's plinth, on the ground by the step
  const out = k.finish();
  // the tiles came in with part 0 (slopeTiles doesn't know parts): they are all the roof's
  out.tiles.forEach(t => { t.part = 2; });
  out.flowers = flowers.map(f => ({ ...f })); out.roofTop = roof.top; out.eaveY = eaveY;
  stallBuilds.set(key, out); return out;
}
// kind 'lego' | 'cars' | 'house'; d = { name, color, trim, wallH } as props.js's STALL merged with opts. Six parts, built in order
// (foundation, walls, roof, sign, flag, extras), all hidden until reveal(n), exactly like the old stall.
// f = { makeSign, smallCar } from props.js (makeSignFn may be the old signature's function).
export function paperStall(kind, d, f = {}) {
  const fx = typeof f === 'function' ? { makeSign: f } : (f || {});
  const look = STALL_LOOK[kind] || STALL_LOOK.lego, W = 2.6, H = d.wallH || 1.8, F = .3, B = buildStallKit(kind, H);
  const g = new THREE.Group(), parts = [0, 1, 2, 3, 4, 5].map(() => new THREE.Group());
  for (const p of B.pieces) {
    const m = new THREE.Mesh(p.geo, kitMat(p.base)); m.castShadow = p.base !== 'glass' && (!LITE || p.geo.boundingSphere.radius > .6); m.receiveShadow = true; parts[p.part].add(m);
    if (p.base !== 'glass' && p.geo.boundingSphere.radius > (LITE ? .5 : .08)) inkOutline(m, { px: 1.9, maxWorld: .035 });
  }
  // every shingle: one InstancedMesh (its colours carry the AO), inked on laptops
  if (B.tiles.length) { shingle ||= shareGeo(LITE ? shingleGeo(.4, .36) : shingleGeo()); const tm = new THREE.InstancedMesh(shingle, tileMat(), B.tiles.length);
    B.tiles.forEach((t, i) => { tm.setMatrixAt(i, t.m); tm.setColorAt(i, t.c); }); tm.castShadow = !LITE; tm.receiveShadow = true; tm.computeBoundingSphere(); parts[2].add(tm); if (!LITE) inkOutline(tm, { px: 1.1, maxWorld: .012 }); }
  // the awning, two meshes in the wind
  { const a = { w: W * .94, L: .62, droop: .5 }, [ga, gb] = awningGeos(a);
    for (const [geo, hex] of [[ga, look.awning[0]], [gb, look.awning[1]]]) { const m = new THREE.Mesh(geo, awnMat(hex)); m.rotation.x = Math.PI / 2 + a.droop; m.position.set(0, F + H - .1, W / 2 + .005); m.castShadow = true; m.receiveShadow = true; parts[1].add(m); inkOutline(m, { px: 1.8, maxWorld: .03, wind: AWN_WIND }); } }
  // flowers in the window boxes: one instanced ball per bloom and leaf
  if (B.flowers.length) { const per = LITE ? 4 : 7, n = B.flowers.length * per * 2, fm = new THREE.InstancedMesh(shareGeo(new THREE.IcosahedronGeometry(1, LITE ? 0 : 1)), bitsMat(), n), r = krng(5), m4 = new THREE.Matrix4(), c = new THREE.Color(); let i = 0;
    const pal = [PAL.red, PAL.yellow, 0xf09aa8, PAL.cream, 0xe86a3a];
    B.flowers.forEach((f, j) => { const M = f.M;   // each window box's face frame, kept by the kit
      for (let q = 0; q < per; q++) { const fxp = f.x - f.w / 2 + .05 + (q + .5) / per * (f.w - .1);
        for (const [dy, s, col] of [[0, .055 + r() * .02, q % 2 ? KC.leaf : KC.leafDark], [.05 + r() * .04, .038 + r() * .012, pal[(q + j) % pal.length]]]) {
          m4.makeScale(s, s, s).setPosition(fxp + (r() - .5) * .05, f.y + dy, f.z + (r() - .5) * .05).premultiply(M); fm.setMatrixAt(i, m4); fm.setColorAt(i, c.set(col)); i++; } } });
    fm.count = i; fm.castShadow = false; fm.receiveShadow = true; fm.computeBoundingSphere(); parts[1].add(fm); }
  // 4 the sign board above the awning
  const signFn = fx.makeSign; const sign = signFn ? signFn([d.name], { width: 1.7, post: false, postHeight: B.eaveY + .68, fixed: true, ...look.sign }) : paperSign([d.name], { width: 1.7, post: false, postHeight: B.eaveY + .68, fixed: true, ...look.sign });
  sign.position.set(0, 0, W / 2 + .5); parts[3].add(sign); g.userData.sign = sign;
  // 5 the pennant, in the wind
  { const pen = new THREE.Shape(); pen.moveTo(0, 0); pen.lineTo(.34, 0); pen.lineTo(.17, .75); pen.closePath(); const wind = { amount: .3, from: 0, stiffness: 1.2 };   // local y = out from the pole, so the wind bends the tip
    const pm = new THREE.Mesh(new THREE.ShapeGeometry(pen), sharedMat('pennant:' + look.tile, () => lbToon(look.tile, { ramp: RAMP, side: THREE.DoubleSide, wind, grain: { amount: .06 } })));
    pm.rotation.z = -Math.PI / 2; pm.position.set(.93, B.roofTop + 1.13, 0); pm.castShadow = true; parts[4].add(pm); parts[4].userData.pennant = pm; }
  // 6 extras
  const extras = parts[5];
  if (kind === 'lego') {   // boxes of bricks by the door, and stacks of big toy bricks at the corners
    for (const [x, z, s, ry] of [[-1.06, 1.41, .36, .12], [1.08, 1.42, .32, -.15], [-.68, 1.68, .26, .3]]) { const b = paperCrate(s); b.position.set(x, F, z); b.rotation.y = ry; extras.add(b); }
    const big = shareGeo(brickGeo(2, 2, .16)), long = shareGeo(brickGeo(4, 2, .16)), m4 = new THREE.Matrix4(), c = new THREE.Color(), cols = [PAL.red, PAL.yellow, PAL.blue, 0x4f9440];
    const st = [[1.3, 1.64, 0, .3], [1.27, 1.62, 1, .45], [1.3, 1.64, 2, .2], [-1.24, 1.62, 0, -.4], [-1.22, 1.6, 1, -.15]];   // inside the old stall's bounds (hub's collider is its Box3)
    for (const [geo, list] of [[big, st.filter((_, i) => i % 2 === 0)], [long, st.filter((_, i) => i % 2 === 1)]]) {
      const im = new THREE.InstancedMesh(geo, bitsMat(), list.length); list.forEach(([x, z, lvl, ry], i) => { m4.makeRotationY(ry).setPosition(x, lvl * .192, z); im.setMatrixAt(i, m4); im.setColorAt(i, c.set(cols[(i * 3 + lvl) % 4])); });
      im.castShadow = !LITE; im.receiveShadow = true; im.computeBoundingSphere(); extras.add(im); inkOutline(im, { px: 1.6, maxWorld: .02 }); }
  }
  if (kind === 'cars') {
    let car = null; try { car = fx.smallCar?.({ kind: 'plain', len: .55, color: PAL.yellow }) || null; } catch (e) { car = null; }
    if (!car) car = spriteGroup('car', { height: .5, lean: .35, blob: .6, recolor: { '#e0352f': '#f2c230', '#b0221d': '#d6a51f' } });
    car.position.set(1.12, .39, 1.63); car.rotation.y = -.6; extras.add(car); car.userData.spin = true; extras.userData.car = car;
    const tyre = shareGeo(new THREE.TorusGeometry(.16, .07, LITE ? 6 : 8, LITE ? 12 : 18).rotateX(Math.PI / 2)), tm = new THREE.InstancedMesh(tyre, sharedMat('tyre', () => lbToon(KC.tyre, { ramp: RAMP, grain: { amount: .08, scale: 9 } })), 3), m4 = new THREE.Matrix4();
    for (let i = 0; i < 3; i++) { m4.makeRotationY(i * .7).setPosition(-1.1, .07 + i * .14, 1.66); tm.setMatrixAt(i, m4); } tm.castShadow = !LITE; tm.computeBoundingSphere(); extras.add(tm); inkOutline(tm, { px: 1.6, maxWorld: .02 });
  }
  g.add(...parts);
  parts.forEach(p => { p.visible = false; }); g.userData.parts = parts; g.userData.kind = kind; g.userData.name = d.name; g.userData.paper = true;
  g.userData.reveal = n => parts.forEach((p, i) => { p.visible = i < n; });
  return g;
}

// ---------- parts.js in paper mode ----------
function canvasTex(c, rep = [1, 1]) { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...rep); t.anisotropy = aniso; return t; }
let brickSrc = null;
export function paperLegoBoxTexture(repeat = 1) {
  if (!brickSrc) {
    const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'); const ink = PAL_CSS.ink; g.lineJoin = 'round';
    const gr = g.createLinearGradient(0, 0, 256, 256); gr.addColorStop(0, '#f8d968'); gr.addColorStop(1, '#e0ad22'); g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
    g.fillStyle = PAL_CSS.red; g.fillRect(0, 0, 256, 54); g.strokeStyle = ink; g.lineWidth = 6; g.beginPath(); g.moveTo(0, 54); g.lineTo(256, 54); g.stroke();
    g.fillStyle = PAL_CSS.cream; for (const x of [30, 62, 94]) { g.beginPath(); g.arc(x, 27, 10, 0, 7); g.fill(); }
    rr(g, 30, 78, 196, 150, 18); g.fillStyle = PAL_CSS.blue; g.fill(); g.lineWidth = 6; g.stroke();
    g.fillStyle = PAL_CSS.red; g.fillRect(64, 160, 128, 46); g.strokeRect(64, 160, 128, 46);
    for (const x of [86, 128, 170]) { g.beginPath(); g.ellipse(x, 160, 16, 6, 0, Math.PI, 0); g.lineTo(x + 16, 146); g.ellipse(x, 146, 16, 6, 0, 0, Math.PI, true); g.closePath(); g.fill(); g.lineWidth = 5; g.stroke(); g.beginPath(); g.ellipse(x, 146, 16, 6, 0, 0, 7); g.fill(); g.stroke(); }
    g.fillStyle = PAL_CSS.yellow; g.fillRect(96, 108, 64, 30); g.lineWidth = 5; g.strokeRect(96, 108, 64, 30);
    g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 8; g.beginPath(); g.moveTo(14, 66); g.lineTo(14, 242); g.stroke();
    g.strokeStyle = ink; g.lineWidth = 8; g.strokeRect(4, 4, 248, 248);
    brickSrc = canvasTex(c);
  }
  // (verify) one texture per repeat, cached: in three.js every cloned Texture is its own GPU upload, and these were never freed
  if (brickByRepeat.has(repeat)) return brickByRepeat.get(repeat);
  const t = brickSrc.clone(); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat); t.needsUpdate = true; t.userData.shared = true; brickByRepeat.set(repeat, t); return t;
}
const brickByRepeat = new Map();

// A floating label: Fredoka in ink on cream (or opts.bg), an ink frame and an inner line in opts.stroke; same scale rule as the old one.
export function paperTextSprite(lines, opts = {}) {
  const size = opts.size || 48, w = 1024, frame = 14, pad = 26, inner = w - (frame + pad) * 2; const ls = (lines || []).map(String);
  const probe = document.createElement('canvas').getContext('2d');
  const fonts = ls.map((l, i) => { let s = i === 0 ? size : size * .8; const wt = i === 0 ? 700 : 600; probe.font = `${wt} ${s}px ${FONT}`; const mw = probe.measureText(l).width; if (mw > inner) s *= inner / mw; return { s, wt }; });
  const lh = fonts.map(f => f.s * 1.25); const h = Math.round((frame + pad) * 2 + lh.reduce((a, b) => a + b, 0));
  const c = document.createElement('canvas'); c.width = w; c.height = Math.max(h, 60); const g = c.getContext('2d');
  g.fillStyle = PAL_CSS.ink; rr(g, 0, 0, w, c.height, 30); g.fill(); g.fillStyle = opts.bg || PAL_CSS.cream; rr(g, frame, frame, w - frame * 2, c.height - frame * 2, 20); g.fill();
  if (opts.stroke) { g.strokeStyle = opts.stroke; g.lineWidth = 6; rr(g, frame + 8, frame + 8, w - frame * 2 - 16, c.height - frame * 2 - 16, 14); g.stroke(); }
  g.fillStyle = PAL_CSS.ink; g.textAlign = 'center'; g.textBaseline = 'middle'; let y = frame + pad;
  ls.forEach((l, i) => { g.font = `${fonts[i].wt} ${fonts[i].s}px ${FONT}`; g.fillText(l, w / 2, y + lh[i] * .45); y += lh[i]; });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.premultiplyAlpha = true;
  const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: opts.depthTest !== false, premultipliedAlpha: true, transparent: true }));
  const scale = opts.scale || 1; m.scale.set(scale * 2.2, scale * 2.2 * c.height / w, 1); return m;
}
