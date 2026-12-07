// houses.js: Gerbil Street in the storybook look. The lookbook's building kit (web/lookbook/buildings.js), adapted to
// city.js's lot house: three bodies, three roofs, a garden, a lamp, the ruin pieces, a tileable cobble, and the square's
// fountain (web/lookbook/water.js's, scaled to the street's basin). CC0: every line written for this game.
//
// WHY: the street's houses were vertex-coloured boxes under prism roofs: ruler-straight, nothing deeper than a plank,
// nothing darker where two surfaces meet. The kit builds them out of pieces (plaster, timber framing, clapboards, sills,
// shutters, flower boxes, door casings, shingles) and bakes three things in once at load, so they cost nothing per frame:
//   1. vertex AO (rays at the house's big boxes and the ground; corners, eaves and wall feet go a warm brown),
//   2. a hand-built wobble (one seeded noise field for every house piece, so a roof stays seated on its walls),
//   3. one vertex-coloured geometry per piece, drawn as one InstancedMesh per variant across the 15 lots.
//
// THE LOT HOUSE keeps city.js's frame exactly: walls W x D x H on a FOUND-high plinth, door toward +z at x = 0, the
// roof from the eave (FOUND + H) up. The celebration's upper storey and sinkRoof rely on it.
//
// API
//   streetKit({ W, D, H, F }) -> cached per size:
//     bodies[3]  { solid, glass }  solid: vertex-coloured walls, timber, doors, sills, window boxes (flowers baked in).
//                                  glass: window panes in a grey pattern; the instance colour makes them dark or lit.
//     roofs[3]   { tiles, trim, smoke }  tiles: shingles + ridge, near-white (the instance colour gives the roof its hue).
//                                  trim: decks, bargeboards, gables, chimney (own colours). smoke: the chimney pot (local).
//     garden     lawn, stepping stones, a picket fence with a gate, a mailbox, three bushes (one geometry)
//     lampPost, lampGlass (glass centred at LAMP_GLOW_Y), chamferUnit (a unit chamfered box), rock, tuft, flowerHead,
//     flowerRest (eye + stem + leaf), puff
//   cobbleTexture()   a tileable warm cobble (sRGB); scorchTexture() a soft ash decal; RAMP the street's toon ramp
//   buildFountain({ scale }) -> { group, run, update(t) }  the stone basin always; `run` (column, bowl, pools, jet, arcs,
//                                  droplets) is what city.js grows at 100%.
//   nearFade(mat, { near, far })  fades a patched material out within `far` m of the camera (gone by `near`); nearFadeInk(hull, o)
//                                  the same for an inkOutline hull (a twin of the shared ink material; returns it to dispose)
//   puffGeo(), puffMaterial(tint, opacity)  soft camera-facing smoke cards; instance colour .r = the puff's life
//   pennantGeo()      a hanging cloth pennant (local +y down from the string), folded, two-tone; the instance colour is its hue
//   LITE  the iPad path (look.js's lite): coarser walls, fewer AO rays, bigger simpler shingles, fewer droplets.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { U, GLSL_COMMON, patchMaterial, toonMat, toonRamp, PAL, lite } from './look.js';

export const LITE = lite;
export const LAMP_GLOW_Y = 2.82;

// ---------------------------------------------------------------------------------------------------------------
// Seeded randomness and value noise (as the lookbook's kit).
export function rng(seed) { let s = (Math.imul(seed | 0, 2654435761) >>> 0) || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
function ihash(x, y, z, seed) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1440670441) + Math.imul(seed, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const fade = t => t * t * (3 - 2 * t);
export function vnoise(x, y, z, seed = 0) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z), fx = fade(x - ix), fy = fade(y - iy), fz = fade(z - iz);
  const L = (a, b, t) => a + (b - a) * t, h = (a, b, c) => ihash(ix + a, iy + b, iz + c, seed);
  return L(L(L(h(0, 0, 0), h(1, 0, 0), fx), L(h(0, 1, 0), h(1, 1, 0), fx), fy), L(L(h(0, 0, 1), h(1, 0, 1), fx), L(h(0, 1, 1), h(1, 1, 1), fx), fy), fz);
}

// ---------------------------------------------------------------------------------------------------------------
// Colours: the palette plus a building's in-betweens (the lookbook's).
export const C = {
  ink: PAL.ink, cream: PAL.cream, red: PAL.red, yellow: PAL.yellow, blue: PAL.blue, grass: PAL.grass, sand: PAL.sand, stone: PAL.stone, wood: PAL.wood,
  timber: 0x6e4528, plaster: 0xfbedcc, stoneWarm: 0xc7b49a, stoneHouse: 0xe2c79c, stoneDark: 0x9e8f7c, terracotta: 0xc8613d, slate: 0x5f6f8c,
  white: 0xfaf1dc, door: 0x8a5a30, doorGreen: 0x4f8a4a, doorRed: 0xb8463a, doorBlue: 0x3f6fa8, shutter: 0x3f7fbf, shutterGreen: 0x4f8a4a, brass: 0xe0b040,
  leaf: 0x5f9e47, leafDark: 0x4b8540, clap: 0xa9c9de, lawn: 0x8fc95a, lawnDark: 0x78b44c, iron: 0x587673,   // iron: a weathered green-grey, light enough not to cut the frame
};
const col = h => new THREE.Color(h);
const AO_TINT = col(0x5c3a28); // a fully occluded corner falls toward a warm brown, never grey
export const RAMP = toonRamp({ levels: [.42, .72, 1], edges: [.42, .6], soft: .03 });

// ---------------------------------------------------------------------------------------------------------------
// Geometry helpers. Every part becomes an indexed geometry with position, normal and colour, so they all merge.
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s1 = new THREE.Vector3(1, 1, 1), v3 = new THREE.Vector3();
function T(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) { return new THREE.Matrix4().compose(V(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s1); }
const STEP = LITE ? .42 : .24;            // wall subdivision: the wobble's and the AO's resolution
const AO_RAYS = LITE ? 6 : 12;
const segs = (len, step = STEP) => Math.max(1, Math.min(24, Math.ceil(len / step - 1e-6)));

function gridGeo(p0, Uv, Vv, nu, nv, colorFn) {
  const n = new THREE.Vector3().crossVectors(Uv, Vv).normalize(), pos = [], nrm = [], idx = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const p = p0.clone().addScaledVector(Uv, i / nu).addScaledVector(Vv, j / nv); pos.push(p.x, p.y, p.z); nrm.push(n.x, n.y, n.z); }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1; idx.push(a, b, d, a, d, c); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); g.setIndex(idx);
  if (colorFn) { const c = [], tmp = new THREE.Color(); for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { colorFn(i / nu, j / nv, tmp); c.push(tmp.r, tmp.g, tmp.b); } g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); }
  return g;
}
function triGeo(a, b, c, n) {
  const Uv = b.clone().sub(a), Vv = c.clone().sub(a), nn = new THREE.Vector3().crossVectors(Uv, Vv).normalize(), pos = [], nrm = [], idx = [], row = [];
  let k = 0;
  for (let i = 0; i <= n; i++) { row[i] = k; for (let j = 0; j <= n - i; j++) { const p = a.clone().addScaledVector(Uv, i / n).addScaledVector(Vv, j / n); pos.push(p.x, p.y, p.z); nrm.push(nn.x, nn.y, nn.z); k++; } }
  for (let i = 0; i < n; i++) for (let j = 0; j < n - i; j++) { const p = row[i] + j, q = row[i + 1] + j; idx.push(p, q, p + 1); if (j < n - i - 1) idx.push(p + 1, q, q + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); g.setIndex(idx); return g;
}
// A box whose four vertical edges are cut at 45 degrees, subdivided for the wobble, capped top and bottom.
export function chamferGeo(w, h, d, c, step = STEP) {
  const x = w / 2, z = d / 2; c = Math.min(c, x * .45, z * .45);
  const P = [V(x - c, 0, z), V(x, 0, z - c), V(x, 0, -z + c), V(x - c, 0, -z), V(-x + c, 0, -z), V(-x, 0, -z + c), V(-x, 0, z - c), V(-x + c, 0, z)];
  const parts = [], up = V(0, h, 0), nv = segs(h, step);
  for (let i = 0; i < 8; i++) { const a = P[i], b = P[(i + 1) % 8], Uv = a.clone().sub(b); parts.push(gridGeo(b.clone().setY(-h / 2), Uv, up, segs(Uv.length(), step), nv)); }
  for (const top of [1, -1]) { const pos = [0, top * h / 2, 0], nrm = [0, top, 0], idx = [];
    for (const p of P) { pos.push(p.x, top * h / 2, p.z); nrm.push(0, top, 0); }
    for (let i = 0; i < 8; i++) top > 0 ? idx.push(0, 1 + i, 1 + (i + 1) % 8) : idx.push(0, 1 + (i + 1) % 8, 1 + i);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); g.setIndex(idx); parts.push(g); }
  return outward(mergeGeometries(parts));
}
// For a convex part centred on the origin: flip any triangle facing the centre, then reset normals from the winding.
function outward(g) {
  const P = g.attributes.position, I = g.index.array, a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), t = new THREE.Vector3();
  for (let i = 0; i < I.length; i += 3) {
    a.fromBufferAttribute(P, I[i]); b.fromBufferAttribute(P, I[i + 1]); c.fromBufferAttribute(P, I[i + 2]);
    n.subVectors(b, a).cross(t.subVectors(c, a)); if (n.dot(a.add(b).add(c)) < 0) { const s = I[i + 1]; I[i + 1] = I[i + 2]; I[i + 2] = s; }
  }
  g.computeVertexNormals(); return g;
}
function clean(g) {
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(k)) g.deleteAttribute(k);
  if (!g.index) { const n = g.attributes.position.count, a = new Uint32Array(n); for (let i = 0; i < n; i++) a[i] = i; g.setIndex(new THREE.BufferAttribute(a, 1)); }
  if (!g.attributes.normal) g.computeVertexNormals();
  return g;
}
function paint(g, color) {
  if (g.attributes.color) return g; const c = col(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; } g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g;
}
const mergeAll = gs => { const m = mergeGeometries(gs); gs.forEach(g => g.dispose()); return m; };

// ---------------------------------------------------------------------------------------------------------------
// Ray-cast AO against oriented boxes and the ground (the lookbook's).
function aoDirs(k) { const out = []; for (let i = 0; i < k; i++) { const r = Math.sqrt((i + .5) / k), a = i * 2.399963; out.push([r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - r * r)]); } return out; }
function obb(m, hx, hy, hz, pad) {
  const inv = m.clone().invert(), box = new THREE.Box3(V(-hx, -hy, -hz), V(hx, hy, hz)).applyMatrix4(m).expandByScalar(pad);
  return { e: Float64Array.from(inv.elements), h: [hx, hy, hz], box };
}
function rayOBB(o, ox, oy, oz, dx, dy, dz) {
  const e = o.e;
  const lx = e[0] * ox + e[4] * oy + e[8] * oz + e[12], ly = e[1] * ox + e[5] * oy + e[9] * oz + e[13], lz = e[2] * ox + e[6] * oy + e[10] * oz + e[14];
  const ux = e[0] * dx + e[4] * dy + e[8] * dz, uy = e[1] * dx + e[5] * dy + e[9] * dz, uz = e[2] * dx + e[6] * dy + e[10] * dz;
  let t0 = -Infinity, t1 = Infinity; const L = [lx, ly, lz], D = [ux, uy, uz], H = o.h;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(D[i]) < 1e-9) { if (L[i] < -H[i] || L[i] > H[i]) return Infinity; continue; }
    let a = (-H[i] - L[i]) / D[i], b = (H[i] - L[i]) / D[i]; if (a > b) { const t = a; a = b; b = t; }
    if (a > t0) t0 = a; if (b < t1) t1 = b; if (t0 > t1) return Infinity;
  }
  return t0 > 1e-3 ? t0 : Infinity;
}
function bakeAO(pos, nrm, occ, { rays = 12, maxD = 1.0, ground = true, groundY = 0, offset = .025 } = {}) {
  const dirs = aoDirs(rays), n = pos.count, ao = new Float32Array(n), N = new THREE.Vector3(), Tg = new THREE.Vector3(), B = new THREE.Vector3(), P = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    N.fromBufferAttribute(nrm, i).normalize(); P.fromBufferAttribute(pos, i).addScaledVector(N, offset);
    Tg.set(Math.abs(N.y) < .9 ? 0 : 1, Math.abs(N.y) < .9 ? 1 : 0, 0).cross(N).normalize(); B.crossVectors(N, Tg);
    const near = occ.filter(o => o.box.containsPoint(P));
    let occl = 0;
    for (const [a, b, c] of dirs) {
      const dx = Tg.x * a + B.x * b + N.x * c, dy = Tg.y * a + B.y * b + N.y * c, dz = Tg.z * a + B.z * b + N.z * c;
      let t = Infinity;
      if (ground && dy < -1e-4 && P.y > groundY) t = (P.y - groundY) / -dy;
      for (const o of near) { const h = rayOBB(o, P.x, P.y, P.z, dx, dy, dz); if (h < t) t = h; }
      if (t < maxD) occl += 1 - t / maxD;
    }
    ao[i] = 1 - occl / rays;
  }
  return ao;
}

// The shingle: a scalloped tab (straight top, round bottom): a top face and its edge, no hidden underside.
// Local x = along the ridge, z = down-slope (0 at the top edge), y = out of the roof.
function shingleGeo(tw, tl, seg, th = .024) {
  const pts = [[-tw / 2, 0], [-tw / 2, tl * .5]];
  const q = (a, c, b) => { for (let i = 1; i <= seg; i++) { const t = i / seg, u = 1 - t; pts.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]); } };
  q([-tw / 2, tl * .5], [-tw / 2, tl], [0, tl]); q([0, tl], [tw / 2, tl], [tw / 2, tl * .5]); pts.push([tw / 2, 0]);
  const pos = [0, th, tl * .5], nrm = [0, 1, 0], idx = [];
  for (const [x, z] of pts) { pos.push(x, th, z); nrm.push(0, 1, 0); }
  for (let i = 0; i < pts.length - 1; i++) idx.push(0, 1 + i, 2 + i);
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1], dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz) || 1, nx = -dz / l, nz = dx / l, b = pos.length / 3;
    pos.push(ax, 0, az, bx, 0, bz, bx, th, bz, ax, th, az); for (let k = 0; k < 4; k++) nrm.push(nx, 0, nz);
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); g.setIndex(idx);
  return g;
}

// ---------------------------------------------------------------------------------------------------------------
// The kit: parts placed through a matrix stack (kit.M), sorted into named buckets (kit.dest), finished together.
const WOB_SEED = 23, LEAN = [-.006, .003];   // one wobble field for every house piece: a roof stays seated on any body
class Kit {
  constructor({ seed = 1, wob = .022, coarse = false } = {}) {   // coarse: mid-distance roofs (the street's fifteen houses): bigger, simpler shingles on the laptop too
    this.r = rng(seed); this.wob = wob; this.M = new THREE.Matrix4(); this.stack = []; this.parts = {}; this.dest = 'solid'; this.occ = []; this.tiles = []; this.sags = []; this.anchors = {};
    this.TW = LITE ? .34 : coarse ? .30 : .26; this.TL = LITE ? .32 : coarse ? .28 : .24; this.tileGeo = shingleGeo(this.TW, this.TL, LITE ? 2 : coarse ? 3 : 4);
  }
  push(m) { this.stack.push(this.M.clone()); this.M = this.M.clone().multiply(m); return this; }
  pop() { this.M = this.stack.pop(); return this; }
  at(m, fn) { this.push(m); fn(); this.pop(); return this; }
  into(dest, fn) { const d = this.dest; this.dest = dest; fn(); this.dest = d; return this; }
  jit(a) { return (this.r() - .5) * 2 * a; }
  faceM(face, W, D) {
    if (face === 'front') return T(0, 0, D / 2); if (face === 'back') return T(0, 0, -D / 2, 0, Math.PI, 0);
    return face === 'right' ? T(W / 2, 0, 0, 0, Math.PI / 2, 0) : T(-W / 2, 0, 0, 0, -Math.PI / 2, 0);
  }
  onFace(face, W, D, fn) { return this.at(this.faceM(face, W, D), fn); }
  add(g, color, m, { occ, hx, hy, hz, to } = {}) {
    const M = this.M.clone(); if (m) M.multiply(m);
    g = clean(g); paint(g, color); g.applyMatrix4(M);
    (this.parts[to || this.dest] ||= []).push(g);
    if (occ) this.occ.push(obb(M, hx, hy, hz, 1.1));
    return g;
  }
  occluder(m, hx, hy, hz) { this.occ.push(obb(this.M.clone().multiply(m), hx, hy, hz, 1.1)); }
  box(w, h, d, x, y, z, color, o = {}) {
    return this.add(new THREE.BoxGeometry(w, h, d, segs(w), segs(h), segs(d)), color, T(x, y, z, o.rx || 0, o.ry || 0, o.rz || 0), { occ: o.occ, hx: w / 2, hy: h / 2, hz: d / 2, to: o.to });
  }
  chamferBox(w, h, d, c, x, y, z, color, o = {}) {
    return this.add(chamferGeo(w, h, d, c), color, T(x, y, z, o.rx || 0, o.ry || 0, o.rz || 0), { occ: o.occ, hx: w / 2, hy: h / 2, hz: d / 2, to: o.to });
  }
  cyl(r0, r1, h, x, y, z, color, o = {}) { return this.add(new THREE.CylinderGeometry(r0, r1, h, o.seg || (LITE ? 7 : 10), segs(h)), color, T(x, y, z, o.rx || 0, o.ry || 0, o.rz || 0), { to: o.to }); }
  ball(r, x, y, z, color, detail = LITE ? 0 : 1) { return this.add(new THREE.IcosahedronGeometry(r, detail), color, T(x, y, z, this.r() * 3, this.r() * 3, 0)); }
  tri(a, b, c, color, o = {}) { return this.add(triGeo(a, b, c, segs(Math.max(a.distanceTo(b), a.distanceTo(c)))), color, null, o); }
  panel(p0, Uv, Vv, color, o = {}) { return this.add(gridGeo(p0, Uv, Vv, segs(Uv.length()), segs(Vv.length())), color, null, o); }

  // Shingles on one slope: R = top-centre point, e = unit down-slope, a = unit along the ridge, L = slope length,
  // widthAt(s) = usable width at distance s from the top. Rows from the eave up, each offset half a tile.
  slopeTiles(R, e, a, L, widthAt, color, { overlap = .52, dest } = {}) {
    const tw = this.TW, tl = this.TL, n = new THREE.Vector3().crossVectors(e, a); if (n.y < 0) { a = a.clone().negate(); n.negate(); }
    const basis = new THREE.Matrix4().makeBasis(a, n, e), step = tl * overlap, rows = Math.ceil((L - tl * .3) / step);
    const tilt = new THREE.Matrix4().makeRotationX(-Math.atan2(.024 * 1.3, step)), base = col(color), c = new THREE.Color();
    for (let k = 0; k < rows; k++) {
      const s = Math.max(0, L - tl - k * step), wid = widthAt(s + tl * .5); if (wid < tw * .5) continue;
      const cnt = Math.max(1, Math.round(wid / tw)), w = wid / cnt, off = (k % 2) * .5;
      for (let i = 0; i < cnt + (off ? 1 : 0); i++) {
        let u0 = -wid / 2 + (i - off) * w, u1 = u0 + w; u0 = Math.max(u0, -wid / 2); u1 = Math.min(u1, wid / 2);
        const tw2 = u1 - u0; if (tw2 < w * .2) continue; const u = (u0 + u1) / 2;
        const p = R.clone().addScaledVector(e, s).addScaledVector(a, u + this.jit(.012)).addScaledVector(n, .004 + k * .0004);
        const m = basis.clone().multiply(tilt).multiply(new THREE.Matrix4().makeRotationY(this.jit(.05)));
        m.scale(V(tw2 / tw * (1 + this.jit(.03)), 1, 1 + this.jit(.06))); m.setPosition(p);
        c.copy(base).offsetHSL(this.jit(.012), this.jit(.04), this.jit(.06)); if (this.r() < .07) c.offsetHSL(0, 0, -.07);   // the odd darker tile
        this.tiles.push({ m: this.M.clone().multiply(m), c: c.clone(), n: n.clone().transformDirection(this.M), dest: dest || this.dest });
      }
    }
  }
  // A gable roof, ridge along x, centred at (cx, cz); W x D is the wall footprint it covers.
  gableRoof({ cx = 0, cz = 0, W, D, eaveY, rise, overX = .28, overZ = .32, tile, deck = C.timber, barge = C.cream, gable = C.plaster, sag = .05 }) {
    const half = D / 2, ang = Math.atan2(rise, half), L = Math.hypot(rise, half) + overZ / Math.cos(ang), top = eaveY + rise, len = W + 2 * overX;
    for (const s of [1, -1]) {
      const e = V(0, -Math.sin(ang), s * Math.cos(ang)), n = V(0, Math.cos(ang), s * Math.sin(ang)), R = V(cx, top, cz);
      const mid = R.clone().addScaledVector(e, L / 2).addScaledVector(n, -.035);
      this.add(new THREE.BoxGeometry(len, .07, L, segs(len), 1, segs(L)), deck, T(mid.x, mid.y, mid.z, s * ang, 0, 0), { occ: true, hx: len / 2, hy: .035, hz: L / 2 });
      const ee = R.clone().addScaledVector(e, L).addScaledVector(n, -.07);
      this.box(len + .04, .13, .05, ee.x, ee.y, ee.z, barge, { rx: s * ang * .3 });   // fascia along the eave
      this.slopeTiles(R.clone(), e, V(1, 0, 0), L, () => len - .04, tile, { dest: 'tiles' });
      for (const sx of [-1, 1]) {   // bargeboards on the rakes: the roof's inked silhouette
        const b = R.clone().addScaledVector(e, L / 2).addScaledVector(n, -.04); b.x = cx + sx * (len / 2 + .025);
        this.box(.05, .16, L + .05, b.x, b.y, b.z, barge, { rx: s * ang });
      }
    }
    for (const sx of [-1, 1]) { const x = cx + sx * W / 2; this.tri(V(x, eaveY - .05, cz + (half + .02) * sx), V(x, eaveY - .05, cz - (half + .02) * sx), V(x, top - .02, cz), gable); }
    this.add(new THREE.CylinderGeometry(.07, .07, len + .08, LITE ? 6 : 10, segs(len)), 0xb8b8b8, T(cx, top + .035, cz, 0, 0, Math.PI / 2), { to: 'tiles' });   // ridge roll (tinted with the tiles)
    this.sags.push({ cx, cz, len, y0: eaveY, y1: top + .2, amt: sag, axis: 'x' });
    return { top, L, ang };
  }
  // A hip roof over W x D (W >= D), ridge along x: two trapezoids, two triangles, hip boards on the four hips.
  hipRoof({ W, D, eaveY, rise, over = .3, tile, deck = C.timber, hip = C.cream }) {
    const ang = Math.atan2(rise, D / 2), y = eaveY - over * Math.tan(ang), top = eaveY + rise, hw = W / 2 + over, hd = D / 2 + over, rl = Math.max(0, (W - D) / 2);
    const dn = V(0, -.035, 0), deckTri = (a, b, c) => { this.tri(a, b, c, deck); this.tri(a.clone().add(dn), c.clone().add(dn), b.clone().add(dn), deck); };   // a top face and a timber underside
    const fl = V(-hw, y, hd), fr = V(hw, y, hd), bl = V(-hw, y, -hd), br = V(hw, y, -hd), rL = V(-rl, top, 0), rR = V(rl, top, 0);
    deckTri(fl, fr, rR); deckTri(br, bl, rL); deckTri(fr, br, rR); deckTri(bl, fl, rL);
    if (rl > 0) { deckTri(fl, rR, rL); deckTri(br, rL, rR); }
    this.occ.push(obb(this.M.clone().multiply(T(0, (y + top) / 2, 0)), hw * .8, (top - y) / 2, hd * .7, 1.1));
    // the four faces: tiles; the decks are drawn as quads/tris (front, back) and tris (sides)
    const Lf = Math.hypot(top - y, hd), Ls = Math.hypot(top - y, hw - rl);
    for (const s of [1, -1]) {
      const e = V(0, y - top, s * hd).normalize(); this.slopeTiles(V(0, top, 0), e, V(1, 0, 0), Lf, d => 2 * rl + (2 * hw - 2 * rl) * (d / Lf) * .97, tile, { dest: 'tiles' });
      const es = V(s * (hw - rl), y - top, 0).normalize(); this.slopeTiles(V(s * rl, top, 0), es, V(0, 0, 1), Ls, d => 2 * hd * (d / Ls) * .95, tile, { dest: 'tiles' });
      this.box(2 * hw + .04, .12, .05, 0, y - .04, s * (hd + .02), hip);   // fascia, front and back
      this.box(.05, .12, 2 * hd + .04, s * (hw + .02), y - .04, 0, hip);   // fascia, the sides
    }
    for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {   // hip boards hide the tile seams
      const a = V(sx * rl, top + .03, 0), f = V(sx * hw, y + .03, sz * hd), m = a.clone().lerp(f, .5), d = f.clone().sub(a), l = d.length();
      const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d.normalize());
      this.add(new THREE.BoxGeometry(.075, l + .04, .075, 1, segs(l), 1), hip, new THREE.Matrix4().compose(m, q, _s1));
    }
    if (rl > 0) this.add(new THREE.CylinderGeometry(.07, .07, 2 * rl + .12, LITE ? 6 : 10, 2), 0xb8b8b8, T(0, top + .04, 0, 0, 0, Math.PI / 2), { to: 'tiles' });
    return { top, y };
  }
  // Clapboards: overlapping horizontal boards, each tipped so its lower edge kicks out and catches a toon band.
  clapWall(w, y0, y1, color, { bh = .17 } = {}) {
    const n = Math.round((y1 - y0) / bh), h = (y1 - y0) / n, c = new THREE.Color();
    for (let i = 0; i < n; i++) { c.set(color).offsetHSL(0, 0, this.jit(.018)); this.box(w, h * 1.18, .035, 0, y0 + (i + .5) * h, .03, c.getHex(), { rx: -.11 }); }
  }
  // Timber framing: a sill, a top plate, posts at the given x, braces as [x0, y0, x1, y1].
  timber(w, y0, y1, posts, braces = [], color = C.timber, t = .09) {
    this.box(w + .02, t * 1.2, .07, 0, y0 + t * .6, .035, color);
    this.box(w + .02, t * 1.1, .07, 0, y1 - t * .55, .035, color);
    for (const x of posts) this.box(t, y1 - y0 - t * 2.2, .06, x + this.jit(.01), (y0 + y1) / 2, .03, color);
    for (const [xa, ya, xb, yb] of braces) { const l = Math.hypot(xb - xa, yb - ya), r = Math.atan2(yb - ya, xb - xa); this.box(l, t * .9, .055, (xa + xb) / 2, (ya + yb) / 2, .028, color, { rz: r }); }
  }
  // A window: glass (a grey pattern: dark edges, lighter top, one diagonal glint; the instance colour makes it night-dark
  // or lamp-lit), frame, lintel, sill, muntins, optional shutters and a flower box. (x, y) = bottom-centre of the glass.
  window(x, y, w, h, { frame = C.white, muntins = [1, 1], shutters = null, flowers = false } = {}) {
    const glint = .35 + this.r() * .3;
    this.add(gridGeo(V(x - w / 2, y, .015), V(w, 0, 0), V(0, h, 0), 3, 4, (u, v, out) => {
      const edge = Math.min(u, 1 - u, v, 1 - v), d = Math.abs((u - v * .7) - glint + .2), k = (.6 + .25 * v) * (.6 + .4 * Math.min(1, edge * 6)) + (d < .09 && edge > .05 ? .3 : 0);
      out.setRGB(k, k, k); }), 0, null, { to: 'glass' });
    const fw = .065, fd = .08;
    this.box(fw, h + fw, fd, x - w / 2 - fw / 2, y + h / 2, fd / 2, frame);
    this.box(fw, h + fw, fd, x + w / 2 + fw / 2, y + h / 2, fd / 2, frame);
    this.box(w + fw * 2.6, fw * 1.4, fd * 1.1, x, y + h + fw * .7, fd * .55, frame);   // lintel
    this.box(w + fw * 3.2, .055, .15, x, y - .03, .075, frame, { rx: .08 });           // sill, tipped to shed rain
    const [mx, my] = muntins;
    for (let i = 1; i <= mx; i++) this.box(.028, h, .032, x - w / 2 + w * i / (mx + 1), y + h / 2, .028, frame);
    for (let j = 1; j <= my; j++) this.box(w, .028, .032, x, y + h * j / (my + 1), .028, frame);
    if (shutters) for (const s of [-1, 1]) {
      const sw = w * .5, sx = x + s * (w / 2 + fw + sw / 2 + .02);
      this.box(sw, h + .04, .04, sx, y + h / 2, .02, shutters, { ry: s * .12 });
      for (const yy of [.22, .78]) this.box(sw * .9, .045, .02, sx, y + h * yy, .045, new THREE.Color(shutters).multiplyScalar(.75).getHex(), { ry: s * .12 });
    }
    if (flowers) {
      this.box(w + .12, .15, .17, x, y - .16, .1, C.wood);
      const pal = [C.red, C.yellow, 0xf09aa8, C.cream, 0xe86a3a], n = LITE ? 4 : 7, o = this.r() * 5 | 0;
      for (let i = 0; i < n; i++) { const fx = x - w / 2 + .05 + (i + .5) / n * (w - .1);
        this.ball(.048 + this.r() * .02, fx, y - .08 + this.r() * .04, .13 + this.jit(.03), i % 2 ? C.leaf : C.leafDark, 0);
        this.ball(.034 + this.r() * .014, fx + this.jit(.03), y - .03 + this.r() * .05, .15 + this.jit(.03), pal[(i + o) % pal.length], 0); }
    }
  }
  // A door with depth: casing, plank leaf, battens, knob, step stone, an optional hood (brackets and a shingled shed roof).
  door(x, w, h, { color = C.door, casing = C.white, hood = null, hoodW = w + .3, step = C.stoneWarm, y = 0 } = {}) {
    const cd = .14, cw = .1;
    this.box(cw, h + .05, cd, x - w / 2 - cw / 2, y + h / 2, cd / 2, casing, { occ: true });
    this.box(cw, h + .05, cd, x + w / 2 + cw / 2, y + h / 2, cd / 2, casing, { occ: true });
    this.box(w + cw * 2 + .08, .14, cd + .03, x, y + h + .07, (cd + .03) / 2, casing, { occ: true });
    const planks = 4, pw = w / planks, c = new THREE.Color();
    for (let i = 0; i < planks; i++) { c.set(color).offsetHSL(0, 0, this.jit(.03)); this.box(pw - .012, h - .01, .035, x - w / 2 + pw * (i + .5), y + h / 2, .018, c.getHex()); }
    const dark = new THREE.Color(color).multiplyScalar(.78).getHex();
    for (const yy of [.2, .78]) this.box(w * .9, .065, .025, x, y + h * yy, .045, dark);
    this.ball(.032, x + w * .3, y + h * .48, .07, C.brass, 1);
    if (step) this.box(w + .4, .11, .34, x, y + .055 - .02, .17, step, { occ: true });
    if (hood) {
      const hz = .46, hy = y + h + .3;
      for (const s of [-1, 1]) this.box(.055, .26, .28, x + s * (hoodW / 2 - .07), hy - .13, .14, casing);
      this.box(hoodW, .05, hz + .05, x, hy + .02, hz / 2, C.timber, { rx: .38, occ: true });
      this.slopeTiles(V(x, hy + .02 + Math.sin(.38) * hz / 2 + .03, 0), V(0, -Math.sin(.38), Math.cos(.38)), V(1, 0, 0), hz + .02, () => hoodW - .04, hood);
    }
  }
  bush(x, z, r = .4, n = 4) {
    for (let i = 0; i < n; i++) { const a = i / n * 6.28 + this.r(), rr = r * (.55 + this.r() * .4);
      this.ball(rr, x + Math.cos(a) * r * .45, rr * .8 + this.r() * r * .3, z + Math.sin(a) * r * .45, i % 2 ? C.leaf : C.leafDark); }
  }
  fence(x0, z0, x1, z1, color = C.white) {
    const d = V(x1 - x0, 0, z1 - z0), l = d.length(), ry = Math.atan2(-d.z, d.x), n = Math.max(1, Math.round(l / .17));
    this.at(T(x0, 0, z0, 0, ry, 0), () => {
      for (const y of [.18, .4]) this.box(l, .045, .03, l / 2, y, -.03, color);
      for (let i = 0; i <= n; i++) { const hh = .5 + this.jit(.03);
        this.box(.07, hh, .025, i * l / n, hh / 2, 0, color, { rz: this.jit(.04) });
        this.add(new THREE.ConeGeometry(.05, .075, 4, 1), color, T(i * l / n, hh + .035, 0, 0, Math.PI / 4, 0)); }
    });
  }

  // finish: bake AO, wobble, normals. Returns one geometry per bucket; tiles go into their own bucket (or `tilesInto`).
  finish({ aoBuckets = ['solid'], tilesInto = null, maxD = .9 } = {}) {
    const out = {};
    // tiles: AO at each tile's centre, then one merged geometry
    if (this.tiles.length) {
      const p = new Float32Array(this.tiles.length * 3), nn = new Float32Array(this.tiles.length * 3);
      this.tiles.forEach((t, i) => { v3.setFromMatrixPosition(t.m); p.set([v3.x, v3.y, v3.z], i * 3); nn.set([t.n.x, t.n.y, t.n.z], i * 3); });
      const tao = bakeAO(new THREE.BufferAttribute(p, 3), new THREE.BufferAttribute(nn, 3), this.occ, { rays: AO_RAYS, maxD, offset: .05 });
      this.tiles.forEach((t, i) => { t.c.lerp(AO_TINT, (1 - Math.pow(tao[i], 1.2)) * .8);
        const g = this.tileGeo.clone(); g.applyMatrix4(t.m); paint(g, t.c.getHex()); (this.parts[tilesInto ? '__tiles' : t.dest] ||= []).push(g); });
    }
    for (const key in this.parts) {
      if (key === '__tiles') continue;
      const g = mergeAll(this.parts[key]);
      if (aoBuckets.includes(key)) {
        const ao = bakeAO(g.attributes.position, g.attributes.normal, this.occ, { rays: AO_RAYS, maxD });
        const cA = g.attributes.color, tmp = new THREE.Color();
        for (let i = 0; i < ao.length; i++) { const k = Math.pow(ao[i], 1.25); tmp.fromBufferAttribute(cA, i); tmp.lerp(AO_TINT, (1 - k) * .78); cA.setXYZ(i, tmp.r, tmp.g, tmp.b); }
      }
      out[key] = g;
    }
    if (tilesInto && this.parts.__tiles) { const t = mergeAll(this.parts.__tiles); out[tilesInto] = out[tilesInto] ? mergeAll([out[tilesInto], t]) : t; }
    for (const key in out) { const g = out[key], P = g.attributes.position; for (let i = 0; i < P.count; i++) { v3.fromBufferAttribute(P, i); this.wobble(v3); P.setXYZ(i, v3.x, v3.y, v3.z); } g.computeVertexNormals(); g.computeBoundingSphere(); }
    for (const k in this.anchors) for (const a of this.anchors[k]) this.wobble(a);
    return out;
  }
  wobble(p) {
    const f = .55, A = this.wob, s = WOB_SEED * 7;
    const nx = vnoise(p.x * f, p.y * f, p.z * f, s) - .5, ny = vnoise(p.x * f + 31.7, p.y * f, p.z * f, s) - .5, nz = vnoise(p.x * f, p.y * f + 57.1, p.z * f, s) - .5;
    const hx = vnoise(p.x * 2.3, p.y * 2.3, p.z * 2.3, s + 3) - .5;   // a finer, smaller wobble: the hand-cut edge
    let dy = ny * 1.2 * A;
    for (const g of this.sags) { const u = (g.axis === 'x' ? p.x - g.cx : p.z - g.cz) / (g.len / 2);
      if (Math.abs(u) < 1.05 && p.y > g.y0) dy -= g.amt * Math.max(0, 1 - u * u) * THREE.MathUtils.smoothstep(p.y, g.y0, g.y1); }
    p.x += nx * 2 * A + hx * A * .5 + LEAN[0] * p.y; p.y += dy; p.z += nz * 2 * A + hx * A * .5 + LEAN[1] * p.y;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// THE LOT HOUSE. Local space: front (the door) toward +z, ground y = 0, walls W x D x H on an F-high plinth.
function body(v, { W, D, H, F }) {
  const k = new Kit({ seed: 101 + v * 17, wob: .02 }), E = F + H;
  k.occluder(T(0, E + .05, 0), W / 2 + .3, .06, D / 2 + .3);   // the roof's eaves (another mesh) still shade the wall tops
  k.chamferBox(W + .16, F, D + .16, .12, 0, F / 2, 0, C.stoneDark, { occ: true });
  const winY = F + .95, winW = .5, winH = .6, wx = .8;
  if (v === 0) {   // half-timbered cottage: plaster between dark timbers, green door under a shingled hood, blue shutters
    k.box(W, H, D, 0, F + H / 2, 0, C.plaster, { occ: true });
    k.onFace('front', W, D, () => {
      k.timber(W, F, E, [-W / 2 + .05, -.455, .455, W / 2 - .05], [[-.52, F + .1, -1.12, F + .6], [.52, F + .1, 1.12, F + .6]]);
      for (const s of [-1, 1]) k.box(.7, .07, .05, s * wx, E - .42, .028, C.timber);   // a rail above each window
      k.window(-wx, winY, winW, winH, { frame: C.cream, flowers: true }); k.window(wx, winY, winW, winH, { frame: C.cream, flowers: true });
      k.door(0, .64, 1.32, { color: C.doorGreen, casing: C.timber, hood: C.terracotta, hoodW: .92, y: F, step: C.stoneDark });
    });
    for (const f of ['right', 'left']) k.onFace(f, W, D, () => { k.timber(D, F, E, [-D / 2 + .05, -.5, .5, D / 2 - .05], [[-D / 2 + .1, F + .1, -.55, E - .12], [D / 2 - .1, F + .1, .55, E - .12]]); k.window(0, winY, .5, .62, { frame: C.cream, shutters: C.shutter }); });
    k.onFace('back', W, D, () => { k.timber(W, F, E, [-W / 2 + .05, 0, W / 2 - .05], [[-W / 2 + .1, F + .1, -.1, E - .12], [W / 2 - .1, F + .1, .1, E - .12]]); k.window(-.6, winY, .44, .55, { frame: C.cream }); });
  } else if (v === 1) {   // clapboard: soft blue boards, white trim, a red door under a little pediment
    k.box(W - .04, H, D - .04, 0, F + H / 2, 0, C.clap, { occ: true });
    for (const [face, w] of [['front', W], ['back', W], ['right', D], ['left', D]]) k.onFace(face, W, D, () => {
      k.clapWall(w - .02, F + .02, E - .14, C.clap);
      k.box(w + .06, .16, .06, 0, E - .08, .04, C.white);                               // frieze
      k.box(w + .08, .09, .06, 0, F + .06, .05, C.white);                               // water table
      for (const s of [-1, 1]) k.box(.13, H, .07, s * (w / 2 - .02), F + H / 2, .02, C.white);   // corner boards
    });
    k.onFace('front', W, D, () => {
      k.window(-wx, winY, winW, winH, { frame: C.white, flowers: true }); k.window(wx, winY, winW, winH, { frame: C.white, flowers: true });
      k.door(0, .64, 1.32, { color: C.doorRed, casing: C.white, y: F, step: C.stoneWarm });
      k.tri(V(-.5, F + 1.53, .16), V(.5, F + 1.53, .16), V(0, F + 1.8, .16), C.white); k.box(1.04, .05, .14, 0, F + 1.52, .09, C.white);
    });
    for (const f of ['right', 'left']) k.onFace(f, W, D, () => k.window(0, winY, .5, .62, { frame: C.white, shutters: C.yellow }));
    k.onFace('back', W, D, () => k.window(.55, winY, .44, .55, { frame: C.white }));
  } else {   // stone cottage: warm stone with pecked blocks, timber lintels, a blue door, green shutters on the sides
    k.chamferBox(W, H, D, .14, 0, F + H / 2, 0, C.stoneHouse, { occ: true });
    for (const face of ['front', 'right', 'left', 'back']) k.onFace(face, W, D, () => {
      const w = face === 'front' || face === 'back' ? W : D;
      for (let i = 0; i < 12; i++) { const x = k.jit(w / 2 - .3), y = F + .15 + k.r() * (H - .3);
        if (face === 'front' && (Math.abs(x) < .5 || (Math.abs(Math.abs(x) - wx) < .42 && y > winY - .3 && y < winY + winH + .2))) continue;
        if (face !== 'front' && Math.abs(x) < .45 && y > winY - .25 && y < winY + .8) continue;
        k.box(.22 + k.r() * .18, .11 + k.r() * .05, .03, x, y, .012, new THREE.Color(C.stoneHouse).offsetHSL(k.jit(.02), 0, k.jit(.07)).getHex()); }
    });
    k.onFace('front', W, D, () => {
      for (const s of [-1, 1]) k.box(winW + .3, .1, .08, s * wx, winY + winH + .14, .04, C.timber);
      k.window(-wx, winY, winW, winH, { frame: C.cream, flowers: true }); k.window(wx, winY, winW, winH, { frame: C.cream, flowers: true });
      k.door(0, .64, 1.32, { color: C.doorBlue, casing: C.stoneWarm, hood: C.slate, hoodW: .92, y: F, step: C.stoneDark });
    });
    for (const f of ['right', 'left']) k.onFace(f, W, D, () => { k.box(.75, .1, .08, 0, winY + .76, .04, C.timber); k.window(0, winY, .5, .62, { frame: C.cream, shutters: C.shutterGreen }); });
    k.onFace('back', W, D, () => k.window(-.5, winY, .44, .55, { frame: C.cream }));
  }
  const g = k.finish({ tilesInto: 'solid' });
  return { solid: g.solid, glass: g.glass };
}

// Roofs: 0 a front gable (ridge front-to-back, the gable on the street), 1 a steep side gable, 2 a hip. Each has its
// chimney (in the trim) and the smoke anchor at the pot.
function roof(kind, { W, D, H, F, coarse = false }) {
  const k = new Kit({ seed: 211 + kind * 13, wob: .02, coarse }), E = F + H;
  k.occluder(T(0, F + H / 2, 0), W / 2, H / 2, D / 2);   // the walls (another mesh) shade the eaves' undersides
  let chim, top;
  if (kind === 0) {
    k.at(T(0, 0, 0, 0, Math.PI / 2, 0), () => { top = k.gableRoof({ W: D, D: W, eaveY: E, rise: 1.0, overX: .3, overZ: .3, tile: 0xececec, sag: .04 }).top; });
    k.onFace('front', W, D, () => {   // a round window and a king post in the street gable
      k.add(new THREE.CircleGeometry(.17, LITE ? 10 : 16), 0x3a5a7a, T(0, E + .42, .03));
      k.add(new THREE.TorusGeometry(.19, .04, 5, LITE ? 12 : 18), C.cream, T(0, E + .42, .04));
      k.box(.36, .025, .025, 0, E + .42, .055, C.cream); k.box(.025, .36, .025, 0, E + .42, .055, C.cream);
      k.box(W - .1, .08, .05, 0, E + .05, .03, C.timber);
    });
    chim = [-.62, -.45, top - .1];
  } else if (kind === 1) {
    top = k.gableRoof({ W, D, eaveY: E, rise: 1.4, overX: .3, overZ: .32, tile: 0xececec, sag: .06 }).top;
    k.onFace('right', W, D, () => { k.add(new THREE.CircleGeometry(.17, LITE ? 10 : 16), 0x3a5a7a, T(0, E + .55, .03)); k.add(new THREE.TorusGeometry(.19, .04, 5, LITE ? 12 : 18), C.cream, T(0, E + .55, .04)); });
    k.onFace('left', W, D, () => k.box(.07, 1.2, .05, 0, E + .6, .03, C.timber));
    chim = [.74, -.28, top + .3];
  } else {
    top = k.hipRoof({ W, D, eaveY: E, rise: .95, over: .3, tile: 0xececec }).top;
    chim = [-.55, -.4, top + .1];
  }
  const [cx, cz, ch1] = chim, ch0 = E + .15;
  k.at(T(cx, 0, cz, 0, 0, .02), () => {
    k.chamferBox(.36, ch1 - ch0, .32, .05, 0, (ch0 + ch1) / 2, 0, C.stoneWarm, { occ: true });
    for (let i = 0; i < 3; i++) k.box(.37, .05, .33, 0, ch0 + (ch1 - ch0) * (.55 + i * .15), 0, new THREE.Color(C.stoneWarm).offsetHSL(0, 0, -.06).getHex());
    k.box(.46, .07, .42, 0, ch1 + .03, 0, C.stoneDark);
    k.cyl(.055, .065, .17, -.07, ch1 + .14, 0, C.terracotta); k.cyl(.05, .06, .13, .09, ch1 + .12, .02, C.terracotta);
    k.anchors.smoke = [V(-.07, ch1 + .24, 0).applyMatrix4(k.M)];
  });
  const g = k.finish({ aoBuckets: ['solid'] });
  return { tiles: g.tiles, trim: g.solid, smoke: k.anchors.smoke[0], top };
}

// The garden: a mottled lawn, stepping stones through a gate in a picket fence, a mailbox, three bushes.
function garden({ W, D, H, F }) {
  const k = new Kit({ seed: 307, wob: .015 });
  k.occluder(T(0, F + H / 2, 0), W / 2 + .08, (F + H) / 2, D / 2 + .08);
  const lw = W + .45, z0 = -D / 2 - .6, z1 = D / 2 + 1.95, a = col(C.lawn), b = col(C.lawnDark), cc = col(0xa9d468);
  k.add(gridGeo(V(-lw / 2, .012, z1), V(lw, 0, 0), V(0, 0, z0 - z1), segs(lw, .3), segs(z1 - z0, .3), (u, v, out) => {
    const x = (u - .5) * lw, z = z1 + (z0 - z1) * v, n = vnoise(x * 1.3, 0, z * 1.3, 5), n2 = vnoise(x * .5, 0, z * .5, 9);
    out.copy(a).lerp(b, n * .7).lerp(cc, THREE.MathUtils.smoothstep(n2, .55, .8) * .5);
    const edge = Math.min(u, 1 - u, v, 1 - v) * 8; out.lerp(b, (1 - Math.min(1, edge)) * .35); }), 0);
  for (let i = 0; i < 5; i++) { const z = D / 2 + .55 + i * .4; k.chamferBox(.4 - (i % 2) * .06, .05, .3, .08, (i % 2 ? .06 : -.06) + k.jit(.03), .025, z, new THREE.Color(C.stone).offsetHSL(.02, .05, k.jit(.06)).getHex(), { ry: k.jit(.2) }); }
  const fz = D / 2 + 1.75, fx = lw / 2 - .07;
  k.fence(-fx, fz, -.34, fz, C.white); k.fence(.34, fz, fx, fz, C.white);
  for (const s of [-1, 1]) k.chamferBox(.1, .62, .1, .02, s * .34, .31, fz, C.white);   // gate posts
  const MZ = D / 2 + 1.0;   // the mailbox sits back from the street
  k.box(.06, .82, .06, 1.05, .41, MZ, C.timber); k.chamferBox(.22, .18, .32, .04, 1.05, .9, MZ, C.red); k.box(.03, .13, .05, 1.18, 1.03, MZ + .07, C.yellow);
  for (const s of [-1, 1]) k.bush(s * (W / 2 + .05), -D / 2 - .3, .38, LITE ? 3 : 4);
  k.bush(-(W / 2 - .2), D / 2 + .45, .26, LITE ? 2 : 3);
  return k.finish({ maxD: .8 }).solid;
}

// The street lamp: a stone foot, an iron post, a lantern whose glass is a separate mesh (lit by instance colour).
function lamp() {
  const k = new Kit({ seed: 401, wob: .012 }), Y = LAMP_GLOW_Y;
  k.chamferBox(.3, .26, .3, .06, 0, .13, 0, C.stoneDark, { occ: true });
  k.cyl(.034, .05, 2.42, 0, 1.47, 0, C.iron); k.cyl(.07, .07, .08, 0, .5, 0, C.iron); k.cyl(.062, .062, .07, 0, Y - .24, 0, C.iron);   // a slim post: it stands at the camera's elbow
  k.box(.3, .04, .3, 0, Y - .19, 0, C.iron);
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) k.box(.03, .36, .03, sx * .115, Y, sz * .115, C.iron);
  k.box(.3, .04, .3, 0, Y + .19, 0, C.iron);
  k.add(new THREE.ConeGeometry(.24, .22, 4, 1), C.iron, T(0, Y + .31, 0, 0, Math.PI / 4, 0)); k.ball(.045, 0, Y + .45, 0, C.brass, 1);
  const post = k.finish({ maxD: .6 }).solid;
  const glass = new THREE.BoxGeometry(.2, .32, .2); glass.translate(0, Y, 0); glass.deleteAttribute('uv');
  return { post, glass };
}

// Little things for the ruins and the gardens.
function tuftGeo() {   // seven blades, dark at the root, light at the tip (vertex colours)
  const pos = [], colr = [], nrm = [], dark = col(0x4f8a34), tip = col(0xc8dd72), c = new THREE.Color();
  for (let b = 0; b < 7; b++) { const a = b / 7 * Math.PI * 2 + b, lean = .35 + (b % 3) * .15, h = .16 + (b % 4) * .04, w = .025;
    const bx = Math.cos(a) * .02, bz = Math.sin(a) * .02, tx = Math.cos(a) * lean * h, tz = Math.sin(a) * lean * h, px = -Math.sin(a) * w, pz = Math.cos(a) * w;
    for (const [x, y, z, kk] of [[bx - px, 0, bz - pz, 0], [bx + px, 0, bz + pz, 0], [tx, h, tz, 1]]) { pos.push(x, y, z); c.copy(dark).lerp(tip, kk); colr.push(c.r, c.g, c.b); nrm.push(0, 1, 0); } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3)); return g;
}
function flowerHeadGeo() {   // five round petals (coloured per instance), at the top of a .26 m stem
  const parts = []; for (let p = 0; p < 5; p++) { const a = p / 5 * Math.PI * 2; parts.push(clean(new THREE.CircleGeometry(.042, 7).rotateX(-Math.PI / 2).translate(Math.cos(a) * .045, 0, Math.sin(a) * .045))); }
  const g = mergeGeometries(parts).translate(0, .26, 0); g.deleteAttribute('color'); return g;
}
function flowerRestGeo() {   // the yellow eye, the stem and a leaf (vertex colours)
  return mergeGeometries([paint(clean(new THREE.CircleGeometry(.03, 8).rotateX(-Math.PI / 2).translate(0, .265, 0)), 0xf6b52a),
    paint(clean(new THREE.CylinderGeometry(.008, .011, .26, 4).translate(0, .13, 0)), 0x4f8a34), paint(clean(new THREE.ConeGeometry(.03, .1, 3).rotateZ(.9).translate(.04, .08, 0)), 0x5f9e47)]);
}
function rockGeo() {   // a lumpy stone (a pushed icosahedron)
  const g = new THREE.IcosahedronGeometry(1, LITE ? 0 : 1), p = g.attributes.position, r = rng(77);
  const seen = new Map();
  for (let i = 0; i < p.count; i++) { const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`; let s = seen.get(key); if (s === undefined) { s = .8 + r() * .35; seen.set(key, s); } p.setXYZ(i, p.getX(i) * s, p.getY(i) * s * .85, p.getZ(i) * s); }
  g.deleteAttribute('uv'); g.computeVertexNormals(); return g;
}

function charGeo() {   // the unit chamfered box, its colour darkening to char toward the broken top (and a jagged top edge)
  const g = chamferGeo(1, 1, 1, .12, .34), p = g.attributes.position, c = new Float32Array(p.count * 3), r = rng(5);
  for (let i = 0; i < p.count; i++) { const y = p.getY(i) + .5; if (y > .99) p.setY(i, .5 - (vnoise(p.getX(i) * 6, 0, p.getZ(i) * 6, 3) * .22));
    const k = 1 - .55 * THREE.MathUtils.smoothstep(y, .45, 1); c.set([k, k * .96, k * .93], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.computeVertexNormals(); return g;
}
const cache = new Map();
export function streetKit(dims) {
  const key = [dims.W, dims.D, dims.H, dims.F].join('/'); if (cache.has(key)) return cache.get(key);
  const t0 = performance.now();
  const kit = { bodies: [0, 1, 2].map(v => body(v, dims)), roofs: [0, 1, 2].map(r => roof(r, { ...dims, coarse: true })), garden: garden(dims), ...(() => { const l = lamp(); return { lampPost: l.post, lampGlass: l.glass }; })(),
    chamferUnit: chamferGeo(1, 1, 1, .12, 2), charUnit: charGeo(), rock: rockGeo(), tuft: tuftGeo(), flowerHead: flowerHeadGeo(), flowerRest: flowerRestGeo(), puff: new THREE.IcosahedronGeometry(1, LITE ? 1 : 2) };
  kit.puff.deleteAttribute('uv');
  kit.ms = Math.round(performance.now() - t0);
  cache.set(key, kit); return kit;
}

// ---------------------------------------------------------------------------------------------------------------
// NEAR FADE. Things the street camera can stand right beside (bunting, lamp posts) fade out as they come within `far`
// metres of the camera, gone by `near`: a slab that would fill the frame thins to nothing. Alpha, not a dither (a dither
// left a visible screen of dots on a post half-faded); the material goes to the transparent pass and keeps writing depth,
// so at full alpha it draws exactly as before. Works on any patched material (it reads look.js's vLbWorld).
export function nearFade(mat, { near = 1.2, far = 3 } = {}) {
  const own = { uNearA: { value: near }, uNearB: { value: far } }, prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r); Object.assign(sh.uniforms, own);
    sh.fragmentShader = sh.fragmentShader.replace('void main() {', 'uniform float uNearA, uNearB;\nvoid main() {').replace('#include <alphatest_fragment>', `{ float stK = smoothstep(uNearA, uNearB, distance(vLbWorld, cameraPosition));
  diffuseColor.a *= stK * stK; if (diffuseColor.a < .004) discard; }
#include <alphatest_fragment>`);
  };
  mat.customProgramCacheKey = () => (prevKey ? prevKey.call(mat) : '') + '|st-near';
  mat.transparent = true; mat.userData.near = own; mat.needsUpdate = true; return mat;
}
// The same for an ink hull (inkOutline's): its material is look.js's shared cache, so the hull gets a twin that runs the
// cached hooks and then fades. Returns the twin (the caller disposes it).
export function nearFadeInk(hull, o) {
  const base = hull.material, m = new THREE.MeshBasicMaterial({ color: base.color, side: base.side });
  m.onBeforeCompile = base.onBeforeCompile; m.customProgramCacheKey = base.customProgramCacheKey;
  hull.material = nearFade(m, o); return m;
}

// SMOKE. A soft puff: a camera-facing card (draw it on puffGeo, a unit quad), no ink, no rim. Its alpha falls off from the
// centre and is broken by drifting noise, so a column of overlapping puffs reads as smoke, not as a string of beige
// bubbles (the sphere puffs did). The instance matrix gives the centre and the radius (x) and height (y); the instance
// colour's red channel is the puff's life (0..1, fading in and out). Lit by the mood (ambient from the haze, the sun on
// its upper side), fogged like everything else.
export const puffGeo = () => new THREE.PlaneGeometry(1, 1);
export function puffMaterial(tint, opacity = .55) {
  return new THREE.ShaderMaterial({ uniforms: { ...U, uTint: { value: col(tint) }, uOpacity: { value: opacity } }, transparent: true, depthWrite: false,
    vertexShader: GLSL_COMMON + /* glsl */`
varying vec2 vQ; varying vec3 vW; varying float vA, vS;
void main() {
  mat4 m = modelMatrix; vA = 1.;
#ifdef USE_INSTANCING
  m = m * instanceMatrix;
#endif
#ifdef USE_INSTANCING_COLOR
  vA = instanceColor.r;
#endif
  vec4 c = m * vec4(0., 0., 0., 1.); vW = c.xyz; vS = fract(dot(c.xyz, vec3(1.37, 2.11, .73)));
  vec4 v = viewMatrix * c; v.xy += position.xy * 2. * vec2(length(m[0].xyz), length(m[1].xyz));
  vQ = position.xy * 2.; gl_Position = projectionMatrix * v;
}`,
    fragmentShader: GLSL_COMMON + /* glsl */`
uniform vec3 uTint; uniform float uOpacity; varying vec2 vQ; varying vec3 vW; varying float vA, vS;
void main() {
  float r = length(vQ), n = lbNoise(vec3(vQ * 1.7 + vS * 17., uTime * .35 + vS * 5.)), n2 = lbNoise(vec3(vQ * 4.1 - vS * 9., uTime * .5));
  float a = (1. - smoothstep(.05, .95, r + (n - .5) * .6 + (n2 - .5) * .2)) * uOpacity * vA;
  if (a < .01) discard;
  vec3 lbV = vW - cameraPosition; float lbD = max(length(lbV), 1e-4);
  vec3 c = uTint * (mix(uFogCool, uFogWarm, .55) * .72 + uSunColor * (.22 + .22 * clamp(vQ.y * .5 + .5 + (n - .5) * .4, 0., 1.)));
  float lbF = 1. - exp(-pow(uFogDensity * lbD, uFogExp));
  gl_FragColor = vec4(mix(c, lbFogColor(lbV / lbD), lbF), a);
}` });
}

// BUNTING. One pennant, hanging: local x along the string, local +y DOWN from the string to the tip (so look.js's wind,
// which bends by local height above `from`, swings the free tip and leaves the top edge tied), +z its face. A soft centre
// fold (two toon bands, cloth not card) and a baked two-tone (the hem light, the tip a shade deeper); the instance colour
// is the hue.
export function pennantGeo(hw = .15, len = .34, fold = .022) {
  const rows = 4, pos = [], cl = [], idx = [];
  for (let j = 0; j < rows; j++) { const v = j / rows, w = hw * (1 - v), k = 1.06 - .2 * v + (j === 0 ? .06 : 0);
    for (const [x, z] of [[-w, 0], [0, fold * (1 - v * .5)], [w, 0]]) { pos.push(x, v * len, z); cl.push(k, k, k); } }
  pos.push(0, len, fold * .4); cl.push(.84, .84, .84);
  for (let j = 0; j < rows - 1; j++) { const a = j * 3, b = a + 3; idx.push(a, b, a + 1, a + 1, b, b + 1, a + 1, b + 1, a + 2, a + 2, b + 1, b + 2); }
  const a = (rows - 1) * 3, t = rows * 3; idx.push(a, t, a + 1, a + 1, t, a + 2);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(cl, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------------------------------------------------------
// Textures.
export function cobbleTexture() {   // tileable both ways: rows of rounded warm stones, a mortar line, a soft top light
  const c = document.createElement('canvas'), N = 512; c.width = c.height = N; const g = c.getContext('2d'), r = rng(41);
  g.fillStyle = '#a88a66'; g.fillRect(0, 0, N, N);
  const stones = ['#efdcb6', '#e6d0a6', '#dcc39c', '#f3e4c4', '#e0c496', '#d6bb92'], rows = 8, rh = N / rows;
  for (let j = 0; j < rows; j++) {
    const ws = []; let tot = 0; while (tot < N - 60) { const w = 46 + r() * 28; ws.push(w); tot += w; } const k = N / tot;   // widths that sum to exactly N
    let x = r() * 40;
    for (const w0 of ws) { const w = w0 * k, y = j * rh, fill = stones[(r() * stones.length) | 0];
      for (const ox of [0, -N]) { const xx = x + ox;
        g.fillStyle = fill; g.beginPath(); g.roundRect(xx + 4, y + 4, w - 8, rh - 8, 14); g.fill();
        g.strokeStyle = '#fff3d8'; g.globalAlpha = .45; g.lineWidth = 3; g.beginPath(); g.moveTo(xx + 14, y + 10); g.lineTo(xx + w - 16, y + 10); g.stroke(); g.globalAlpha = 1;
        g.strokeStyle = '#6e5034'; g.lineWidth = 3; g.beginPath(); g.roundRect(xx + 4, y + 4, w - 8, rh - 8, 14); g.stroke(); }
      x += w; }
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t;
}
export function scorchTexture() {   // a soft ash patch: grey-brown blots, light, feathered to nothing at the rim (never a mud puddle)
  const c = document.createElement('canvas'), N = 128; c.width = c.height = N; const g = c.getContext('2d'), r = rng(9);
  for (let i = 0; i < 70; i++) { const a = r() * 6.28, d = Math.sqrt(r()) * N * .32, x = N / 2 + Math.cos(a) * d, y = N / 2 + Math.sin(a) * d, rad = 10 + r() * 22;
    const gr = g.createRadialGradient(x, y, 0, x, y, rad); gr.addColorStop(0, `rgba(84,72,64,${(.12 + r() * .1).toFixed(2)})`); gr.addColorStop(1, 'rgba(84,72,64,0)'); g.fillStyle = gr; g.fillRect(0, 0, N, N); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// ---------------------------------------------------------------------------------------------------------------
// THE FOUNTAIN (web/lookbook/water.js, its storybook half): lathe stone, analytic pools, toon jet and arcs, GPU droplets.
// Built at the lookbook's size and scaled by `scale` (the street's basin is 1.25 m to the rim's outside).
const F = { basinR: 1.12, basinY: .43, bowlR: .53, bowlY: 1.22, spouts: 8, spoutA0: Math.PI / 8, lipR: .66, lipY: 1.255, spoutVh: .42, spoutVy: .25, g: 6, jetY0: 1.44, jetY1: 2.82 };
const tLand = (F.spoutVy + Math.sqrt(F.spoutVy ** 2 + 2 * F.g * (F.lipY - F.basinY))) / F.g; F.landR = F.lipR + F.spoutVh * tLand;
const BASIN = [[0, 0], [1.31, 0], [1.37, .05], [1.36, .30], [1.43, .36], [1.47, .43], [1.45, .50], [1.38, .54], [1.24, .545], [1.15, .52], [1.12, .47], [1.12, .12], [0, .12]];
const COLUMN = [[.001, 0], [.27, 0], [.27, .06], [.21, .1], [.17, .2], [.15, .45], [.16, .72], [.2, .86], [.21, .92], [.001, .92]];
const BOWL = [[.001, 1.0], [.17, 1.0], [.3, 1.05], [.5, 1.11], [.63, 1.18], [.69, 1.235], [.68, 1.265], [.62, 1.275], [.55, 1.26], [.53, 1.23], [.53, 1.17], [.001, 1.17]];
const NOZZLE = [[.001, 1.17], [.075, 1.17], [.06, 1.26], [.055, 1.33], [.09, 1.36], [.1, 1.4], [.07, 1.44], [.001, 1.44]];
const lathe = (pts, seg) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg);
export const WATER_INK = 0x24557a;

const W_COMMON = /* glsl */`
uniform vec3 uWShallow, uWMid, uWDeep, uWFoam;
vec2 wGrad; float wFoam;
float wRing(float d, float k, float sp, float decay, out float dh) {
  float ph = d * k - uTime * sp, env = exp(-max(d, 0.) * decay), f = fract(ph), aa = fwidth(ph) * 1.2;
  dh = cos(ph * 6.2832) * env;
  return (smoothstep(0., aa + .03, f) - smoothstep(.09, .09 + aa + .05, f)) * env;
}
float wLine(float x, float w) { float aa = fwidth(x) * 1.2; return 1. - smoothstep(w - aa, w + aa, abs(x)); }
float wLinePx(float x, float px) { float g = max(length(vec2(dFdx(x), dFdy(x))), 1e-6); return 1. - smoothstep(px - .6, px + .6, abs(x) / g); }
`;
const W_FINISH = /* glsl */`
{ vec3 wV = normalize(cameraPosition - vLbWorld), wL = normalize(uSunDir);
  float wVis = 1.;
#if NUM_DIR_LIGHTS > 0
  { float nl = max(dot(normal, directionalLights[0].direction), 0.);
    vec3 ex = nl * directionalLights[0].color * diffuseColor.rgb * RECIPROCAL_PI;
    wVis = clamp(dot(reflectedLight.directDiffuse, vec3(1.)) / max(dot(ex, vec3(1.)), 1e-4), 0., 1.); }
#endif
  vec3 wN = normalize(vec3(-wGrad.x, 1., -wGrad.y));
  float face = dot(wN, wL) - wL.y;
  float hl = smoothstep(.035, .11, face);
  vec3 wR = reflect(-wV, wN);
  float rl = max(dot(wR, wL), 0.);
  float spark = smoothstep(.93, .97, rl) * .9 + pow(rl, 7.) * .22;
  vec3 sky = mix(lbFogColor(wR), uSkyZenith, smoothstep(.05, .7, wR.y));
  float fres = .12 + .55 * pow(1. - max(wV.y, 0.), 4.);
  outgoingLight = mix(outgoingLight, sky * (.75 + .25 * wVis), fres * (1. - wFoam * .8));
  outgoingLight += uSunColor * wVis * (hl * .42 + spark) * (1. - wFoam * .5);
  outgoingLight += diffuseColor.rgb * (.10 + .06 * uStars) + uWFoam * wFoam * (.06 + .15 * uStars);
}
`;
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
  if (uRingR > 0.) { float s = r - uRingR, d = abs(s) + (n1 - .5) * .03;
    crest = wRing(d, 11., .8, 11., dh); g += dh * sign(s) * rd * .55;
    foam = max(foam, wLine(s + (n1 - .5) * .05, .018) * .8); }
  if (uSpN > 0.) { float st = 6.2832 / uSpN, a = (ang - uSpA0) / st, i0 = floor(a);
    for (int j = 0; j < 2; j++) { float la = uSpA0 + (i0 + float(j)) * st; vec2 v = q - vec2(cos(la), sin(la)) * uSpR;
      float dl = max(length(v), 1e-4), d = dl - .055 + (n1 - .5) * .03;
      crest = max(crest, wRing(max(d, 0.), 15., .7, 10., dh)); g += dh * step(0., d) * v / dl * .45;
      foam = max(foam, 1. - smoothstep(-.01, .006 + fwidth(d), d)); } }
  float t = uTime;
  g += vec2(sin(p.x * 9. + t * 1.3 + p.z * 3.), cos(p.z * 8. - t * 1.1 + p.x * 2.)) * .05;
#ifndef W_CHEAP
  g += (vec2(lbNoise(vec3(p.xz * 7., t * .6)), lbNoise(vec3(p.zx * 7. + 3.1, t * .6))) - .5) * .32;
  float c = lbNoise(vec3(q * 4.2 + uSeed * 3., t * .22));
  col = mix(col, uWShallow * 1.2, wLinePx(c - .5, .9) * .22 * (1. - k * .6));
#endif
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
function waterColors(u) { u.uWShallow = { value: col(0xa2e6d4) }; u.uWMid = { value: col(0x5cc2d8) }; u.uWDeep = { value: col(0x3a8cc2) }; u.uWFoam = { value: col(0xfdf6e2) }; }
// A pool: radii in WORLD metres (the shader reads world positions), centred on the mesh's origin.
function poolMaterial({ R, r0, ring = 0, spouts = 0, landR = 0, a0 = 0, seed = 0 }) {
  const m = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const own = { uPR: { value: R }, uPR0: { value: r0 }, uRingR: { value: ring }, uSpN: { value: spouts }, uSpR: { value: landR }, uSpA0: { value: a0 }, uSeed: { value: seed } };
  waterColors(own);
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, own);
    sh.vertexShader = 'varying vec3 vWC;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvWC = (modelMatrix * vec4(0., 0., 0., 1.)).xyz;');
    sh.fragmentShader = (LITE ? '#define W_CHEAP\n' : '') + sh.fragmentShader
      .replace('void main() {', W_COMMON + POOL_GLSL + 'void main() {')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = poolColor(vLbWorld);')
      .replace('#include <opaque_fragment>', W_FINISH + '#include <opaque_fragment>');
  };
  m.customProgramCacheKey = () => 'st-pool' + (LITE ? '-cheap' : '');
  return patchMaterial(m, { fog: true });
}
// Moving water: an opaque toon tube with bright streaks flowing along uv.x; its far end crumbles away by noise.
function flowMaterial({ speed = 2.2, crumble = .82, bright = 0 } = {}) {
  const m = toonMat(0xffffff, { grain: false, ramp: toonRamp({ levels: [.62, .86, 1], edges: [.36, .6], soft: .04 }) });
  const own = { uFlowSp: { value: speed }, uCrumble: { value: crumble }, uBright: { value: bright } };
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
  const pk = m.customProgramCacheKey; m.customProgramCacheKey = () => pk() + '|st-flow';
  return m;
}
// Droplets: ballistic on the GPU, in the mesh's local space (so the fountain can sit anywhere, turned and scaled).
function dropMesh(drops, floorY) {
  const n = drops.length, quad = new THREE.InstancedBufferGeometry();
  quad.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-.5, -.5, 0, .5, -.5, 0, .5, .5, 0, -.5, .5, 0]), 3));
  quad.setIndex([0, 1, 2, 0, 2, 3]);
  const P0 = new Float32Array(n * 3), V0 = new Float32Array(n * 3), S = new Float32Array(n * 4);
  drops.forEach((d, i) => { P0.set(d.p, i * 3); V0.set(d.v, i * 3); S.set(d.s, i * 4); });
  quad.setAttribute('aP0', new THREE.InstancedBufferAttribute(P0, 3)); quad.setAttribute('aV', new THREE.InstancedBufferAttribute(V0, 3));
  quad.setAttribute('aS', new THREE.InstancedBufferAttribute(S, 4)); quad.instanceCount = n;
  const own = { uG: { value: F.g }, uFloor: { value: floorY } };
  waterColors(own);
  const mat = new THREE.ShaderMaterial({ uniforms: { ...U, ...own },
    vertexShader: GLSL_COMMON + /* glsl */`
attribute vec3 aP0, aV; attribute vec4 aS; uniform float uG, uFloor;
varying vec2 vQ; varying vec3 vW;
void main() {
  float vy0 = aV.y, T0 = (vy0 + sqrt(vy0 * vy0 + 2. * uG * max(aP0.y - uFloor, 0.))) / uG;
  float per = T0 + aS.y, c = uTime / per + aS.x, cyc = floor(c), lt = fract(c) * per;
  float j = lbHash(vec3(cyc, aS.w * 97.3, aS.x * 31.1)), j2 = lbHash(vec3(cyc + 7.1, aS.w * 13.7, 2.));
  float ra = (j - .5) * 1.1, ca = cos(ra), sa = sin(ra);
  vec3 v = vec3(ca * aV.x - sa * aV.z, aV.y * (.85 + .3 * j2), sa * aV.x + ca * aV.z) * vec3(.8 + .4 * j2, 1., .8 + .4 * j2);
  float T = (v.y + sqrt(v.y * v.y + 2. * uG * max(aP0.y - uFloor, 0.))) / uG;
  vec3 p = aP0 + v * lt + vec3(0., -.5 * uG * lt * lt, 0.), vel = v + vec3(0., -uG * lt, 0.);
  vec4 wp = modelMatrix * vec4(p, 1.), wv = modelMatrix * vec4(p + vel * .045, 1.);
  vW = wp.xyz; float life = lt / T;
  vec4 cp = projectionMatrix * viewMatrix * wp, cv = projectionMatrix * viewMatrix * wv;
  vec2 dir = (cv.xy / cv.w - cp.xy / cp.w) * uRes * .5; float len = length(dir);
  vec2 ax = len > 1e-3 ? dir / len : vec2(1., 0.), ay = vec2(-ax.y, ax.x);
  float sc = length(modelMatrix[0].xyz);
  float rad = max(aS.z * sc * uRes.y * projectionMatrix[1][1] * .5 / cp.w, 1.1) * (1. - .35 * smoothstep(.75, 1., life));
  vec2 off = ax * position.x * (rad * 2. + min(len, rad * 3.)) + ay * position.y * rad * 2.;
  cp.xy += off * 2. / uRes * cp.w;
  vQ = position.xy * 2.;
  gl_Position = lt < T ? cp : vec4(2., 2., 2., 1.);
}`,
    fragmentShader: GLSL_COMMON + /* glsl */`
uniform vec3 uWShallow, uWMid, uWDeep, uWFoam; varying vec2 vQ; varying vec3 vW;
void main() {
  float r = length(vQ); if (r > 1.) discard;
  float hi = smoothstep(.55, .2, length(vQ - vec2(-.25, .3)));
  vec3 amb = vec3(.55);
  vec3 c = mix(mix(uWShallow, uWFoam, .45), uWFoam, hi) * (amb * 1.15 + uSunColor * .5) + uWShallow * .12;
  c = mix(c, mix(uWMid, uWShallow, .5) * amb, smoothstep(.65, 1., r) * .5);
  vec3 lbV = vW - cameraPosition; float lbD = max(length(lbV), 1e-4);
  float lbF = 1. - exp(-pow(uFogDensity * lbD, uFogExp));
  gl_FragColor = vec4(mix(c, lbFogColor(lbV / lbD), lbF), 1.);
}` });
  const mesh = new THREE.Mesh(quad, mat); mesh.frustumCulled = false; mesh.userData.noFit = true; return mesh;
}

// The fountain. scale: the lookbook's basin is 1.47 m to the rim's outside; the street's is FOUNTAIN_R + .25.
// Returns { group, run, mats }: `run` holds everything that comes with the water (city.js scales it in at 100%).
export function buildFountain({ scale = .85 } = {}) {
  const SEG = LITE ? 36 : 56, group = new THREE.Group(), run = new THREE.Group(); group.add(run); group.scale.setScalar(scale);
  const stone = toonMat(0xb9b2a6, { ramp: RAMP, grain: { amount: .09, scale: 3.2, ramp: .07 } }), stoneDark = toonMat(0xa49c8f, { ramp: RAMP, grain: { amount: .09, scale: 3.2 } });
  const mk = (geo, mat, parent, cast = true) => { const m = new THREE.Mesh(geo, mat); m.castShadow = cast && !LITE; m.receiveShadow = true; parent.add(m); return m; };
  const basin = mk(lathe(BASIN, SEG), stone, group); basin.castShadow = true;
  const floor = mk(new THREE.CircleGeometry(F.basinR + .01, SEG).rotateX(-Math.PI / 2), toonMat(0x9a8f80, { ramp: RAMP, grain: { amount: .12, scale: 4 } }), group, false); floor.position.y = .125;
  mk(lathe(COLUMN, LITE ? 18 : 28), stoneDark, run).position.y = .12;
  mk(lathe(BOWL, SEG), stone, run);
  mk(lathe(NOZZLE, 18), stoneDark, run);
  const gold = toonMat(PAL.yellow, { emissive: 0x3a2a08, emissiveIntensity: .35, grain: false });
  mk(new THREE.TorusGeometry(.085, .022, 8, 20).rotateX(Math.PI / 2), gold, run, false).position.y = 1.38;
  const lower = new THREE.Mesh(new THREE.CircleGeometry(F.basinR + .01, SEG).rotateX(-Math.PI / 2), poolMaterial({ R: F.basinR * scale, r0: .165 * scale, spouts: F.spouts, landR: F.landR * scale, a0: F.spoutA0, seed: 1.3 }));
  lower.position.y = F.basinY; lower.receiveShadow = true; run.add(lower);
  const upper = new THREE.Mesh(new THREE.CircleGeometry(F.bowlR + .01, SEG).rotateX(-Math.PI / 2), poolMaterial({ R: F.bowlR * scale, r0: .07 * scale, ring: .36 * scale, seed: 4.7 }));
  upper.position.y = F.bowlY; upper.receiveShadow = true; run.add(upper);
  const tube = (r0, r1, len, rs, hs, mat, y) => { const g = new THREE.CylinderGeometry(r0, r1, len, rs, hs, true); const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, 1 - uv.getY(i), uv.getX(i)); const m = new THREE.Mesh(g, mat); m.position.y = y; run.add(m); return m; };
  tube(.062, .088, F.jetY1 - F.jetY0, LITE ? 10 : 16, LITE ? 8 : 16, flowMaterial({ speed: 2.8, crumble: .84, bright: .45 }), (F.jetY0 + F.jetY1) / 2);
  tube(.03, .05, F.jetY1 - F.jetY0 + .1, 8, 6, flowMaterial({ speed: 3.4, crumble: .9, bright: .8 }), (F.jetY0 + F.jetY1) / 2 + .05);
  const arcs = [];
  for (let i = 0; i < F.spouts; i++) {
    const a = F.spoutA0 + i * Math.PI * 2 / F.spouts, ca = Math.cos(a), sa = Math.sin(a), pts = [];
    for (let k = 0; k <= 12; k++) { const t = tLand * k / 12 * 1.02, r = F.lipR + F.spoutVh * t, y = F.lipY + F.spoutVy * t - .5 * F.g * t * t; pts.push(new THREE.Vector3(ca * r, y, sa * r)); }
    const curve = new THREE.CatmullRomCurve3(pts), side = new THREE.Vector3(-sa, 0, ca), g = new THREE.TubeGeometry(curve, LITE ? 12 : 22, .034, LITE ? 5 : 7, false), p = g.attributes.position, uv = g.attributes.uv, c = new THREE.Vector3(), v = new THREE.Vector3();
    for (let j = 0; j < p.count; j++) { const u = uv.getX(j); curve.getPointAt(Math.min(u, 1), c); v.fromBufferAttribute(p, j).sub(c);
      v.multiplyScalar(.8 + .6 * u); const sd = v.x * -sa + v.z * ca; v.addScaledVector(side, sd * 1.1); v.multiplyScalar(.85); p.setXYZ(j, c.x + v.x, c.y + v.y, c.z + v.z); }
    g.computeVertexNormals(); arcs.push(g);
  }
  const arcMesh = new THREE.Mesh(mergeGeometries(arcs), flowMaterial({ speed: 2.0, crumble: .88, bright: .2 })); run.add(arcMesh); arcs.forEach(g => g.dispose());
  const r = rng(17), crown = [], splash = [], nCrown = LITE ? 80 : 200, nSplash = LITE ? 40 : 110;
  for (let i = 0; i < nCrown; i++) { const a = r() * Math.PI * 2, vh = .18 + r() * .36; crown.push({ p: [Math.cos(a) * .04, F.jetY1 - .05 - r() * .1, Math.sin(a) * .04], v: [Math.cos(a) * vh, .15 + r() * 1.0, Math.sin(a) * vh], s: [r(), .05 + r() * .2, .012 + r() * .016, r()] }); }
  for (let i = 0; i < nSplash; i++) { const sp = i % F.spouts, la = F.spoutA0 + sp * Math.PI * 2 / F.spouts, a = la + (r() - .5) * 2.8, vh = .12 + r() * .4;
    splash.push({ p: [Math.cos(la) * F.landR, F.basinY + .01, Math.sin(la) * F.landR], v: [Math.cos(a) * vh, .8 + r() * .9, Math.sin(a) * vh], s: [r(), .02 + r() * .18, .008 + r() * .01, r()] }); }
  run.add(dropMesh(crown, F.bowlY), dropMesh(splash, F.basinY));
  return { group, run, basin, arcMesh, ink: [basin, arcMesh] };
}
