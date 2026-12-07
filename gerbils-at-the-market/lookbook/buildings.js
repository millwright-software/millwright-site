// Lookbook: buildings and stalls. A procedural kit of parts, then three buildings made from it: the Lego store stall,
// a house and the school with its bell tower. CC0: every line written for this game.
//
// WHY: the current stalls are a plaster box with a painted canvas front and a prism roof. They read as cardboard
// standees because every edge is ruler-straight, nothing is deeper than its texture, and nothing darkens where two
// surfaces meet. This kit builds the same things out of real pieces (timber boards, clapboards, frames, sills, door
// casings, shingles) and then does three cheap things to all of them at once:
//   1. Baked vertex AO. Every vertex fires a few rays at the building's big boxes (walls, roof decks, chimney) and at
//      the ground; the hit share darkens its colour toward a warm brown. Corners, eaves and wall feet go soft and dark.
//      Done once at load, so it costs nothing per frame.
//   2. Hand-built wobble. After the AO, every vertex is pushed by a low-frequency seeded noise plus a tiny lean and a
//      ridge sag. Coincident vertices move together, so pieces stay joined while every long edge bows a little.
//   3. One material. All solid parts of a building merge into ONE mesh with vertex colours (base colour x AO), one
//      warm toon ramp with grain, one ink hull. Roof shingles are ONE InstancedMesh for the whole town.
//
// API
//   buildTown(stage, { lite }) -> { group, update(dt, t), focus: { town, house, school, stall }, stats, pick(raycaster), select(name) }
//          The town stands on a street, not a turntable: a cobbled lane with kerbs across the front (the stepping stones run
//          into it), a lamp post, a bench, crates and barrels, four round trees, a hedge and a dry-stone wall, grass tufts and
//          flower patches, and the far country in the haze (rooftops, groves, hills). Life: a gerbil peeking from the cottage
//          window, a shopkeeper gerbil, a cat on the school roof, two birds circling the tower, drifting chimney smoke.
//          pick(raycaster) -> 'house' | 'school' | 'stall' | null, against generous invisible boxes (props never take a tap);
//          select(name) shows the tapped look (a gold ring on the ground, a bobbing star, a warm glow, a hop), null clears.
//   LITE   true on touch devices or ?lite=1: the cheap path (fewer AO rays, coarser walls, simpler shingles, no shingle
//          ink, no lantern point lights). Same look, fewer vertices; see the report in buildings.html.
//   Kit    the kit itself, for anyone who wants to build another building: box, chamferBox, panel, tri, window, door,
//          gableRoof, pyramidRoof, clapWall, timber, then kit.finish() -> { solid, glass } geometries.

import { THREE, toonMat, inkOutline, toonRamp, PAL, windAt, isTouch, patchMaterial } from './common.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const Q = new URLSearchParams(location.search);
export const LITE = Q.has('lite') ? Q.get('lite') !== '0' : isTouch;

// ---------------------------------------------------------------------------------------------------------------
// Seeded randomness: xorshift32 (Marsaglia's textbook generator) and an integer-hash value noise. Ours.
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
// Colours. The art-direction palette plus the few in-betweens a building needs (dark timber, terracotta, slate).
const C = {
  ink: PAL.ink, cream: PAL.cream, red: PAL.red, yellow: PAL.yellow, blue: PAL.blue, grass: PAL.grass, sand: PAL.sand,
  stone: PAL.stone, wood: PAL.wood,
  timber: 0x6e4528, plaster: 0xfbedcc, stoneWarm: 0xc7b49a, stoneHouse: 0xe2c79c, stoneDark: 0x9e8f7c, terracotta: 0xc8613d, slate: 0x5f6f8c,
  schoolRed: 0xdb5640, white: 0xfaf1dc, door: 0x8a5a30, doorGreen: 0x4f8a4a, shutter: 0x3f7fbf, brass: 0xe0b040,
  leaf: 0x5f9e47, leafDark: 0x4b8540, path: 0xd9bd86,
};
const col = h => new THREE.Color(h);
const AO_TINT = col(0x5c3a28); // the colour a fully occluded corner falls toward: warm brown, never grey

// ---------------------------------------------------------------------------------------------------------------
// Geometry helpers. Every part becomes an indexed geometry with position, normal and colour, so they all merge.
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(1, 1, 1);
function T(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, order = 'XYZ') {
  return new THREE.Matrix4().compose(V(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz, order)), _s);
}
const segs = (len, step) => Math.max(1, Math.min(28, Math.ceil(len / step - 1e-6)));

// A subdivided quad: p0 + i/nu*U + j/nv*V. Normal = U x V.
function gridGeo(p0, U, Vv, nu, nv, colorFn) {
  const n = new THREE.Vector3().crossVectors(U, Vv).normalize(), pos = [], nrm = [], idx = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const p = p0.clone().addScaledVector(U, i / nu).addScaledVector(Vv, j / nv); pos.push(p.x, p.y, p.z); nrm.push(n.x, n.y, n.z);
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1; idx.push(a, b, d, a, d, c); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); g.setIndex(idx);
  if (colorFn) { const c = []; const tmp = new THREE.Color(); for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { colorFn(i / nu, j / nv, tmp); c.push(tmp.r, tmp.g, tmp.b); } g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); }
  return g;
}
// A subdivided triangle a, b, c (barycentric rows), normal = (b-a) x (c-a).
function triGeo(a, b, c, n) {
  const U = b.clone().sub(a), Vv = c.clone().sub(a), nn = new THREE.Vector3().crossVectors(U, Vv).normalize(), pos = [], nrm = [], idx = [], row = [];
  let k = 0;
  for (let i = 0; i <= n; i++) { row[i] = k; for (let j = 0; j <= n - i; j++) { const p = a.clone().addScaledVector(U, i / n).addScaledVector(Vv, j / n); pos.push(p.x, p.y, p.z); nrm.push(nn.x, nn.y, nn.z); k++; } }
  for (let i = 0; i < n; i++) for (let j = 0; j < n - i; j++) {
    const p = row[i] + j, q = row[i + 1] + j; idx.push(p, q, p + 1); if (j < n - i - 1) idx.push(p + 1, q, q + 1);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); g.setIndex(idx); return g;
}
// A box whose four vertical edges are cut at 45 degrees (c = the cut), subdivided for the wobble, capped top and bottom.
function chamferGeo(w, h, d, c, step) {
  const x = w / 2, z = d / 2; c = Math.min(c, x * .45, z * .45);
  const P = [V(x - c, 0, z), V(x, 0, z - c), V(x, 0, -z + c), V(x - c, 0, -z), V(-x + c, 0, -z), V(-x, 0, -z + c), V(-x, 0, z - c), V(-x + c, 0, z)];
  const parts = [], up = V(0, h, 0), nv = segs(h, step);
  for (let i = 0; i < 8; i++) { const a = P[i], b = P[(i + 1) % 8], U = a.clone().sub(b);   // winding is fixed up by outward()
    parts.push(gridGeo(b.clone().setY(-h / 2), U, up, segs(U.length(), step), nv)); }
  for (const top of [1, -1]) {                                                                  // octagon caps as fans
    const pos = [0, top * h / 2, 0], nrm = [0, top, 0], idx = [];
    for (const p of P) { pos.push(p.x, top * h / 2, p.z); nrm.push(0, top, 0); }
    for (let i = 0; i < 8; i++) top > 0 ? idx.push(0, 1 + i, 1 + (i + 1) % 8) : idx.push(0, 1 + (i + 1) % 8, 1 + i);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); g.setIndex(idx); parts.push(g);
  }
  return outward(mergeGeometries(parts));
}
// For a convex part centred on the origin: flip any triangle whose face normal points at the centre, then reset the
// normals from the winding. (Cheaper to fix once than to get every hand-written winding right.)
function outward(g) {
  const P = g.attributes.position, I = g.index.array, a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < I.length; i += 3) {
    a.fromBufferAttribute(P, I[i]); b.fromBufferAttribute(P, I[i + 1]); c.fromBufferAttribute(P, I[i + 2]);
    n.subVectors(b, a).cross(c.clone().sub(a)); if (n.dot(a.add(b).add(c)) < 0) { const t = I[i + 1]; I[i + 1] = I[i + 2]; I[i + 2] = t; }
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
// A toy brick: body + studs. The brick box rule (ART-DIRECTION rule 7) says generic, never LEGO-marked; so no lettering.
function brickGeo(cols, rows, u) {
  const h = u * 1.2, parts = [new THREE.BoxGeometry(cols * u, h, rows * u).translate(0, h / 2, 0)];
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++)
    parts.push(new THREE.CylinderGeometry(u * .3, u * .3, u * .22, LITE ? 6 : 10).translate((i - (cols - 1) / 2) * u, h + u * .11, (j - (rows - 1) / 2) * u));
  return mergeGeometries(parts.map(clean));
}

// ---------------------------------------------------------------------------------------------------------------
// Ray-cast AO against oriented boxes and the ground. Directions: a fixed cosine-weighted golden-angle spiral.
function aoDirs(k) { const out = []; for (let i = 0; i < k; i++) { const r = Math.sqrt((i + .5) / k), a = i * 2.399963; out.push([r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - r * r)]); } return out; }
function obb(m, hx, hy, hz, pad) {
  const inv = m.clone().invert(), e = inv.elements, box = new THREE.Box3(V(-hx, -hy, -hz), V(hx, hy, hz)).applyMatrix4(m).expandByScalar(pad);
  return { e: Float64Array.from(e), h: [hx, hy, hz], box, m: m.clone() };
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
  return t0 > 1e-3 ? t0 : Infinity;   // starting inside a box counts as no hit (those faces are hidden anyway)
}
export function bakeAO(pos, nrm, occ, { rays = 12, maxD = 1.0, ground = true, groundY = 0, offset = .025 } = {}) {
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

// ---------------------------------------------------------------------------------------------------------------
// The kit. Parts are placed through a matrix stack (kit.M), so a window is written once in "face" coordinates
// (x along the wall, y up, z out of the wall) and used on any wall.
const STEP = LITE ? .42 : .26;            // wall subdivision: the wobble's and the AO's resolution
const AO_RAYS = LITE ? 7 : 14;
export class Kit {
  constructor({ seed = 1, wob = .022, lean = [0, 0], name = 'building' } = {}) {
    this.seed = seed; this.r = rng(seed); this.wob = wob; this.lean = lean; this.name = name;
    this.M = new THREE.Matrix4(); this.stack = []; this.solid = []; this.glass = []; this.lit = []; this.occ = []; this.tiles = []; this.sags = [];
    this.anchors = {};
  }
  push(m) { this.stack.push(this.M.clone()); this.M = this.M.clone().multiply(m); return this; }
  pop() { this.M = this.stack.pop(); return this; }
  at(m, fn) { this.push(m); fn(); this.pop(); return this; }
  jit(a) { return (this.r() - .5) * 2 * a; }
  // face frame on a W x D footprint centred at the origin: x along the wall (left to right seen from outside), z outward
  faceM(face, W, D, cx = 0, cz = 0) {
    const f = { front: [0, D / 2, 0], right: [W / 2, 0, Math.PI / 2], back: [0, -D / 2, Math.PI], left: [-W / 2, 0, -Math.PI / 2] }[face];
    return face === 'front' || face === 'back' ? T(cx, 0, cz + f[1], 0, f[2], 0) : T(cx + f[0], 0, cz, 0, f[2], 0);
  }
  onFace(face, W, D, fn, cx, cz) { return this.at(this.faceM(face, W, D, cx, cz), fn); }
  add(g, color, m, { occ, glass, lit, hx, hy, hz } = {}) {
    const M = this.M.clone(); if (m) M.multiply(m);
    g = clean(g); paint(g, color); g.applyMatrix4(M);
    (lit ? this.lit : glass ? this.glass : this.solid).push(g);
    if (occ) this.occ.push(obb(M, hx, hy, hz, 1.1));
    return g;
  }
  box(w, h, d, x, y, z, color, o = {}) {
    const g = new THREE.BoxGeometry(w, h, d, segs(w, STEP), segs(h, STEP), segs(d, STEP));
    return this.add(g, color, T(x, y, z, o.rx || 0, o.ry || 0, o.rz || 0), { occ: o.occ, hx: w / 2, hy: h / 2, hz: d / 2 });
  }
  chamferBox(w, h, d, c, x, y, z, color, o = {}) {
    return this.add(chamferGeo(w, h, d, c, STEP), color, T(x, y, z, o.rx || 0, o.ry || 0, o.rz || 0), { occ: o.occ, hx: w / 2, hy: h / 2, hz: d / 2 });
  }
  cyl(r0, r1, h, x, y, z, color, o = {}) {
    const g = new THREE.CylinderGeometry(r0, r1, h, o.seg || (LITE ? 8 : 12), segs(h, STEP));
    return this.add(g, color, T(x, y, z, o.rx || 0, o.ry || 0, o.rz || 0));
  }
  // a smooth (indexed, shared-normal) sphere, squashed by s = [sx, sy, sz]: tree crowns, hedges, barrels' bellies
  blob(r, x, y, z, color, s = [1, 1, 1], o = {}) {
    const g = new THREE.SphereGeometry(r, LITE ? 10 : 16, LITE ? 7 : 11).scale(...s);
    return this.add(g, color, T(x, y, z, 0, this.r() * 6, 0), { occ: o.occ, hx: r * s[0] * .8, hy: r * s[1] * .8, hz: r * s[2] * .8 });
  }
  ball(r, x, y, z, color, detail = LITE ? 0 : 1) { return this.add(new THREE.IcosahedronGeometry(r, detail), color, T(x, y, z, this.r() * 3, this.r() * 3, 0)); }
  panel(p0, U, Vv, color) { return this.add(gridGeo(p0, U, Vv, segs(U.length(), STEP), segs(Vv.length(), STEP)), color); }
  tri(a, b, c, color) { return this.add(triGeo(a, b, c, segs(Math.max(a.distanceTo(b), a.distanceTo(c)), STEP)), color); }

  // ---- shingles: one instance per tile, in kit space; the town turns them into one InstancedMesh.
  // A slope: R = top-centre point (on the deck), e = unit down-slope, a = unit along the ridge, L = slope length,
  // widthAt(s) = usable width at distance s from the top. Rows go from the eave up, each half a tile across.
  slopeTiles(R, e, a, L, widthAt, color, { tw = .26, tl = .24, overlap = .52, jitterC = .08 } = {}) {
    const n = new THREE.Vector3().crossVectors(e, a); if (n.y < 0) { a = a.clone().negate(); n.negate(); }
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
        const M = this.M.clone().multiply(m);
        c.copy(base).offsetHSL(this.jit(.012), this.jit(.05), this.jit(.06));
        if (this.r() < .07) c.offsetHSL(0, 0, -.06);   // the odd darker tile, as on any real roof
        this.tiles.push({ m: M, c: c.clone(), n: n.clone().transformDirection(this.M) });
      }
    }
  }

  // ---- a gable roof. Ridge along x, centred at (cx, cz); W x D is the wall footprint it covers.
  gableRoof({ cx = 0, cz = 0, W, D, eaveY, rise, overX = .28, overZ = .32, tile, deck = C.timber, barge = C.cream, gable = C.plaster, gables = true, cap = null, sag = .05 }) {
    const half = D / 2, ang = Math.atan2(rise, half), Ls = Math.hypot(rise, half), L = Ls + overZ / Math.cos(ang), top = eaveY + rise, len = W + 2 * overX;
    for (const s of [1, -1]) {
      const e = V(0, -Math.sin(ang), s * Math.cos(ang)), n = V(0, Math.cos(ang), s * Math.sin(ang)), R = V(cx, top, cz);
      const mid = R.clone().addScaledVector(e, L / 2).addScaledVector(n, -.035);
      this.add(new THREE.BoxGeometry(len, .07, L, segs(len, STEP), 1, segs(L, STEP)), deck, T(mid.x, mid.y, mid.z, s * ang, 0, 0), { occ: true, hx: len / 2, hy: .035, hz: L / 2 });
      // fascia board along the eave
      const ee = R.clone().addScaledVector(e, L).addScaledVector(n, -.07);
      this.box(len + .04, .14, .05, ee.x, ee.y, ee.z, barge, { rx: s * ang * .3 });
      this.slopeTiles(R.clone().addScaledVector(n, .0), e, V(1, 0, 0), L, () => len - .04, tile);
      if (gables) for (const sx of [-1, 1]) {   // bargeboards on the rakes: the roof's inked silhouette
        const b = R.clone().addScaledVector(e, L / 2).addScaledVector(n, -.04); b.x = cx + sx * (len / 2 + .025);
        this.box(.05, .17, L + .05, b.x, b.y, b.z, barge, { rx: s * ang });
      }
    }
    if (gables) for (const sx of [-1, 1]) {
      const x = cx + sx * W / 2, a = V(x, eaveY, cz + half * sx), b = V(x, eaveY, cz - half * sx), c = V(x, top - .02, cz);
      this.tri(a, b, c, gable);
    }
    // ridge roll
    this.add(new THREE.CylinderGeometry(.075, .075, len + .08, LITE ? 6 : 10, segs(len, STEP)), cap ?? new THREE.Color(tile).multiplyScalar(.72).getHex(), T(cx, top + .035, cz, 0, 0, Math.PI / 2));
    this.sags.push({ cx, cz, len, y0: eaveY, y1: top + .2, amt: sag, axis: 'x' });
    return { top, L, ang };
  }
  // ---- a pyramid roof over a b x b square, centred at (cx, y0, cz), for the bell tower.
  pyramidRoof({ cx = 0, cz = 0, b, y0, rise, over = .18, tile, deck = C.timber, hip = C.cream }) {
    const hb = b / 2 + over, ang = Math.atan2(rise, b / 2), y = y0 - over * Math.tan(ang), apex = V(cx, y0 + rise, cz), L = Math.hypot(hb, apex.y - y);
    const dirs = [[0, 1], [1, 0], [0, -1], [-1, 0]];
    for (const [dx, dz] of dirs) {
      const a = V(cx + dx * hb - dz * hb, y, cz + dz * hb + dx * hb), c = V(cx + dx * hb + dz * hb, y, cz + dz * hb - dx * hb);
      this.tri(apex, a, c, deck);
      const foot = V(cx + dx * hb, y, cz + dz * hb), e = foot.clone().sub(apex).normalize(), along = V(-dz, 0, dx);
      this.slopeTiles(apex.clone(), e, along, L, s => 2 * hb * (s / L) * .96, tile, { tw: .2, tl: .2 });
    }
    for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {   // hip boards hide the tile seams on the corners
      const f = V(cx + sx * hb, y, cz + sz * hb), m = apex.clone().lerp(f, .5), d = f.clone().sub(apex), l = d.length();
      const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d.normalize());
      this.add(new THREE.BoxGeometry(.07, l + .04, .07, 1, segs(l, STEP), 1), hip, new THREE.Matrix4().compose(m.add(V(0, .03, 0)), q, _s));
    }
    this.occ.push(obb(this.M.clone().multiply(T(cx, (y + apex.y) / 2, cz)), hb * .7, (apex.y - y) / 2, hb * .7, 1.1));
    return apex;
  }

  // ---- walls (face coordinates: x along, y up, z out; the wall's own face is z = 0)
  // Clapboards: overlapping horizontal boards, each tilted so its lower edge kicks out and catches a toon band.
  clapWall(w, y0, y1, color, { bh = .18 } = {}) {
    const n = Math.round((y1 - y0) / bh), h = (y1 - y0) / n, c = new THREE.Color();
    for (let i = 0; i < n; i++) { c.set(color).offsetHSL(0, 0, this.jit(.018));
      this.box(w, h * 1.18, .035, 0, y0 + (i + .5) * h, .03, c.getHex(), { rx: -.11 }); }
  }
  // Timber framing: a sill, a top plate, posts at the given x positions, braces as [x0, y0, x1, y1] pairs.
  timber(w, y0, y1, posts, braces = [], color = C.timber, t = .1) {
    this.box(w + .02, t * 1.2, .07, 0, y0 + t * .6, .035, color);
    this.box(w + .02, t * 1.1, .07, 0, y1 - t * .55, .035, color);
    for (const x of posts) this.box(t, y1 - y0 - t * 2.2, .06, x + this.jit(.01), (y0 + y1) / 2, .03, color);
    for (const [xa, ya, xb, yb] of braces) {
      const l = Math.hypot(xb - xa, yb - ya), r = Math.atan2(yb - ya, xb - xa);
      this.box(l, t * .9, .055, (xa + xb) / 2, (ya + yb) / 2, .028, color, { rz: r });
    }
  }
  // A window: glass (vertex-painted: a sky gradient, dark edges, one diagonal glint), frame, sill, muntins, and
  // optionally shutters and a flower box. (x, y) = bottom-centre of the glass.
  window(x, y, w, h, { frame = C.white, muntins = [1, 1], shutters = null, flowers = false, arch = false, lit = false } = {}) {
    const glint = .35 + this.r() * .3;
    const g = gridGeo(V(x - w / 2, y, .015), V(w, 0, 0), V(0, h, 0), 4, 5, (u, v, out) => {
      const edge = Math.min(u, 1 - u, v, 1 - v), d = Math.abs((u - v * .7) - glint + .2);
      if (lit) { out.set(0xffb347).lerp(col(0xffe6a8), (1 - v) * .7).multiplyScalar(.7 + .3 * Math.min(1, edge * 6)); return; }   // a lamp on inside
      out.set(0x31506e).lerp(col(0x7fa6c6), v * .8).multiplyScalar(.55 + .45 * Math.min(1, edge * 6));
      if (d < .09 && edge > .05) out.lerp(col(0xd7e6ee), .55);
    });
    this.add(g, 0, null, { glass: !lit, lit });
    const fw = .075, fd = .085;
    this.box(fw, h + fw, fd, x - w / 2 - fw / 2, y + h / 2, fd / 2, frame);
    this.box(fw, h + fw, fd, x + w / 2 + fw / 2, y + h / 2, fd / 2, frame);
    this.box(w + fw * 2.6, fw * 1.4, fd * 1.1, x, y + h + fw * .7, fd * .55, frame);          // lintel
    this.box(w + fw * 3.2, .06, .17, x, y - .03, .085, frame, { rx: .08 });                  // sill, tipped to shed rain
    this.box(w * .6, .05, .03, x, y - .09, .015, frame);                                     // apron under the sill
    const [mx, my] = muntins;
    for (let i = 1; i <= mx; i++) this.box(.03, h, .035, x - w / 2 + w * i / (mx + 1), y + h / 2, .03, frame);
    for (let j = 1; j <= my; j++) this.box(w, .03, .035, x, y + h * j / (my + 1), .03, frame);
    if (shutters) for (const s of [-1, 1]) {
      const sw = w * .5, sx = x + s * (w / 2 + fw + sw / 2 + .02);
      this.box(sw, h + .04, .04, sx, y + h / 2, .02, shutters, { ry: s * .12 });
      for (const yy of [.22, .78]) this.box(sw * .9, .05, .02, sx, y + h * yy, .045, new THREE.Color(shutters).multiplyScalar(.75).getHex(), { ry: s * .12 });
    }
    if (flowers) {
      this.box(w + .12, .16, .18, x, y - .17, .1, C.wood, { occ: false });
      const pal = [C.red, C.yellow, 0xf09aa8, C.cream, 0xe86a3a];
      for (let i = 0; i < (LITE ? 5 : 9); i++) {
        const fx = x - w / 2 + .05 + (i + .5) / (LITE ? 5 : 9) * (w - .1);
        this.ball(.05 + this.r() * .02, fx, y - .08 + this.r() * .05, .13 + this.jit(.03), C.leaf, 0);
        this.ball(.035 + this.r() * .015, fx + this.jit(.03), y - .03 + this.r() * .06, .15 + this.jit(.03), pal[i % pal.length], 0);
      }
    }
    if (arch) this.box(w + fw * 2.6, .12, .05, x, y + h + .17, .025, frame);
  }
  // A door with depth: a deep casing (the leaf sits 13 cm behind its face), plank leaf, battens, knob, step stone,
  // optional hood (two brackets and a tiny shingled shed roof) and a lantern.
  door(x, w, h, { color = C.door, casing = C.white, hood = null, step = C.stoneWarm, y = 0, lantern = false, double = false } = {}) {
    const cd = .15, cw = .11;
    this.box(cw, h + .05, cd, x - w / 2 - cw / 2, y + h / 2, cd / 2, casing, { occ: true });
    this.box(cw, h + .05, cd, x + w / 2 + cw / 2, y + h / 2, cd / 2, casing, { occ: true });
    this.box(w + cw * 2 + .1, .15, cd + .03, x, y + h + .07, (cd + .03) / 2, casing, { occ: true });
    const planks = double ? 6 : 4, pw = w / planks, c = new THREE.Color();
    for (let i = 0; i < planks; i++) { c.set(color).offsetHSL(0, 0, this.jit(.03));
      this.box(pw - .012, h - .01, .035, x - w / 2 + pw * (i + .5), y + h / 2, .018, c.getHex()); }
    const dark = new THREE.Color(color).multiplyScalar(.78).getHex();
    for (const yy of [.2, .78]) this.box(w * (double ? .46 : .9), .07, .025, x - (double ? w / 4 : 0), y + h * yy, .045, dark), double && this.box(w * .46, .07, .025, x + w / 4, y + h * yy, .045, dark);
    if (double) this.box(.02, h, .05, x, y + h / 2, .03, dark);
    for (const kx of double ? [x - .08, x + .08] : [x + w * .32]) this.ball(.035, kx, y + h * .48, .07, C.brass, 1);
    if (step) this.box(w + .45, .12, .38, x, y + .06, .19, step, { occ: true });
    if (hood) {
      const hw = w + .55, hz = .55, hy = y + h + .32;
      for (const s of [-1, 1]) this.box(.06, .3, .32, x + s * (hw / 2 - .08), hy - .14, .16, casing, { rz: 0 });
      this.box(hw, .05, hz + .05, x, hy + .02, hz / 2, C.timber, { rx: .38, occ: true });
      this.slopeTiles(V(x, hy + .02 + Math.sin(.38) * hz / 2 + .03, .0), V(0, -Math.sin(.38), Math.cos(.38)), V(1, 0, 0), hz + .02, () => hw - .04, hood, { tw: .2, tl: .19 });
    }
    if (lantern) { const lx = x + w / 2 + .3, ly = y + h * .9;
      this.box(.04, .04, .18, lx, ly + .14, .09, C.ink); this.box(.15, .2, .15, lx, ly, .2, C.ink);
      this.add(new THREE.BoxGeometry(.11, .16, .155), 0xffd27a, T(lx, ly, .2), { lit: true });
      this.anchors.lantern = this.anchors.lantern || []; this.anchors.lantern.push(new THREE.Vector3(lx, ly, .32).applyMatrix4(this.M)); }
  }
  bush(x, z, r = .45, n = 5) {
    for (let i = 0; i < n; i++) { const a = i / n * 6.28 + this.r(), rr = r * (.55 + this.r() * .4);
      this.ball(rr, x + Math.cos(a) * r * .45, rr * .8 + this.r() * r * .3, z + Math.sin(a) * r * .45, i % 2 ? C.leaf : C.leafDark); }
  }
  fence(x0, z0, x1, z1, color = C.white) {
    const d = V(x1 - x0, 0, z1 - z0), l = d.length(), ry = Math.atan2(-d.z, d.x), n = Math.round(l / .16);
    this.at(T(x0, 0, z0, 0, ry, 0), () => {
      for (const y of [.22, .5]) this.box(l, .05, .03, l / 2, y, -.03, color);
      for (let i = 0; i <= n; i++) { const hh = .62 + this.jit(.03);
        this.box(.075, hh, .025, i * l / n, hh / 2, 0, color, { rz: this.jit(.04) });
        this.add(new THREE.ConeGeometry(.053, .08, 4, 1), color, T(i * l / n, hh + .04, 0, 0, Math.PI / 4, 0)); }
    });
  }

  // ---- finish: bake AO, wobble, normals. Returns the merged solid and glass geometries (kit space).
  finish() {
    const solid = mergeGeometries(this.solid), glass = this.glass.length ? mergeGeometries(this.glass) : null, lit = this.lit.length ? mergeGeometries(this.lit) : null;
    const t0 = performance.now();
    const ao = bakeAO(solid.attributes.position, solid.attributes.normal, this.occ, { rays: AO_RAYS, maxD: .9 });
    const cA = solid.attributes.color, tmp = new THREE.Color();
    for (let i = 0; i < ao.length; i++) { const k = Math.pow(ao[i], 1.25); tmp.fromBufferAttribute(cA, i); tmp.lerp(AO_TINT, (1 - k) * .78); cA.setXYZ(i, tmp.r, tmp.g, tmp.b); }
    // tiles: AO at the tile's centre, rays around the roof normal
    if (this.tiles.length) {
      const p = new Float32Array(this.tiles.length * 3), nn = new Float32Array(this.tiles.length * 3), v = new THREE.Vector3();
      this.tiles.forEach((t, i) => { v.setFromMatrixPosition(t.m); p.set([v.x, v.y, v.z], i * 3); nn.set([t.n.x, t.n.y, t.n.z], i * 3); });
      const tao = bakeAO(new THREE.BufferAttribute(p, 3), new THREE.BufferAttribute(nn, 3), this.occ, { rays: AO_RAYS, maxD: .9, offset: .05 });
      this.tiles.forEach((t, i) => t.c.lerp(AO_TINT, (1 - Math.pow(tao[i], 1.2)) * .8));
    }
    this.aoMs = performance.now() - t0;
    for (const g of [solid, glass, lit]) if (g) { const P = g.attributes.position; for (let i = 0; i < P.count; i++) { v3.fromBufferAttribute(P, i); this.wobble(v3); P.setXYZ(i, v3.x, v3.y, v3.z); } g.computeVertexNormals(); }
    for (const t of this.tiles) { v3.setFromMatrixPosition(t.m); this.wobble(v3); t.m.setPosition(v3); }
    for (const k in this.anchors) for (const a of this.anchors[k]) this.wobble(a);
    return { solid, glass, lit };
  }
  wobble(p) {
    const f = .55, A = this.wob, s = this.seed * 7;
    const nx = vnoise(p.x * f, p.y * f, p.z * f, s) - .5, ny = vnoise(p.x * f + 31.7, p.y * f, p.z * f, s) - .5, nz = vnoise(p.x * f, p.y * f + 57.1, p.z * f, s) - .5;
    const hx = vnoise(p.x * 2.3, p.y * 2.3, p.z * 2.3, s + 3) - .5;   // a finer, smaller wobble: the hand-cut edge
    let dy = ny * 1.2 * A;
    for (const g of this.sags) { const u = (g.axis === 'x' ? p.x - g.cx : p.z - g.cz) / (g.len / 2);
      if (Math.abs(u) < 1.05 && p.y > g.y0) dy -= g.amt * Math.max(0, 1 - u * u) * THREE.MathUtils.smoothstep(p.y, g.y0, g.y1); }
    p.x += nx * 2 * A + hx * A * .5 + this.lean[0] * p.y; p.y += dy; p.z += nz * 2 * A + hx * A * .5 + this.lean[1] * p.y;
  }
}
const v3 = new THREE.Vector3();

// ---------------------------------------------------------------------------------------------------------------
// Signs: a painted board (part of the solid mesh) and its lettering on a separate card, written in Fredoka at load
// (ART-DIRECTION rule 5: text never lives in a drawing).
// The lettering is chunky rounded Fredoka in cream with a fat ink outline on a coloured board, and every sign carries
// an icon on its left (a toy brick, an open book) so a child who can't read yet still knows the shop by its picture.
function drawIcon(g, icon, cx, cy, s, css) {
  g.lineJoin = 'round'; g.lineWidth = s * .07; g.strokeStyle = css(C.ink);
  const rr = (x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); g.fill(); g.stroke(); };
  if (icon === 'brick') {                       // a 2x2 toy brick, three-quarter view: body, top, four studs
    g.fillStyle = css(C.red); rr(cx - s * .42, cy - s * .12, s * .84, s * .46, s * .06);
    g.fillStyle = css(0xf0524a); rr(cx - s * .42, cy - s * .28, s * .84, s * .18, s * .05);
    for (const dx of [-.22, .22]) { g.fillStyle = css(0xf36a5c); rr(cx + dx * s - s * .13, cy - s * .44, s * .26, s * .18, s * .07); }
  } else if (icon === 'book') {                  // an open book: two cream pages on a blue cover, a few lines of text
    g.fillStyle = css(C.blue); rr(cx - s * .48, cy - s * .3, s * .96, s * .66, s * .06);
    g.fillStyle = css(0xfffaf0);
    for (const sx of [-1, 1]) { g.beginPath(); g.moveTo(cx, cy - s * .2); g.quadraticCurveTo(cx + sx * s * .2, cy - s * .32, cx + sx * s * .42, cy - s * .24);
      g.lineTo(cx + sx * s * .42, cy + s * .26); g.quadraticCurveTo(cx + sx * s * .2, cy + s * .18, cx, cy + s * .28); g.closePath(); g.fill(); g.stroke(); }
    g.lineWidth = s * .04;
    for (const sx of [-1, 1]) for (let i = 0; i < 3; i++) { const y = cy - s * .1 + i * s * .12; g.beginPath(); g.moveTo(cx + sx * s * .08, y); g.lineTo(cx + sx * s * .33, y + s * .01); g.stroke(); }
  }
}
function signTexture(text, { fg = C.cream, bg = C.red, icon = null, w = 768, h = 220 } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
  const css = n => '#' + new THREE.Color(n).getHexString();
  g.fillStyle = css(C.ink); g.fillRect(0, 0, w, h);
  g.fillStyle = css(bg); g.beginPath(); g.roundRect(10, 10, w - 20, h - 20, h * .16); g.fill();
  g.strokeStyle = css(fg); g.globalAlpha = .55; g.lineWidth = 6; g.beginPath(); g.roundRect(24, 24, w - 48, h - 48, h * .11); g.stroke(); g.globalAlpha = 1;
  let x0 = 0;
  if (icon) { const s = h * .74; g.fillStyle = css(C.cream); g.beginPath(); g.arc(h * .56, h / 2, s * .56, 0, 7); g.fill();
    g.lineWidth = 7; g.strokeStyle = css(C.ink); g.stroke(); drawIcon(g, icon, h * .56, h / 2 + s * .02, s * .82, css); x0 = h * 1.05; }
  const font = n => `700 ${n}px Fredoka, "Arial Rounded MT Bold", "Nunito", sans-serif`;
  let size = h * .62; g.font = font(size);
  while (g.measureText(text).width > (w - x0) * .86 && size > 20) { size -= 4; g.font = font(size); }
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
  const tx = x0 + (w - x0) / 2, ty = h / 2 + size * .06;
  g.lineWidth = size * .24; g.strokeStyle = css(C.ink); g.strokeText(text, tx, ty);
  g.fillStyle = css(fg); g.fillText(text, tx, ty);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
function signCard(text, w, h, opts) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), toonMat(0xffffff, { map: signTexture(text, { h: Math.round(768 * h / w), ...opts }), grain: { amount: .03 } }));
  m.castShadow = false; m.receiveShadow = true; return m;
}

// ---------------------------------------------------------------------------------------------------------------
// THE THREE BUILDINGS. Each is written in its own local space (front = +z, ground = y 0).

function legoStall() {
  const k = new Kit({ seed: 11, wob: .018, lean: [.006, -.004], name: 'stall' });
  const W = 2.8, D = 1.8, Hf = 2.4, Hb = 2.4, F = .18;
  // a plank deck on low stone footings
  for (const [x, z] of [[-1.25, .75], [1.25, .75], [-1.25, -.75], [1.25, -.75], [0, .75], [0, -.75]]) k.chamferBox(.32, F, .32, .05, x, F / 2, z, C.stoneWarm, { occ: true });
  for (let i = 0; i < 9; i++) { const c = new THREE.Color(C.wood).offsetHSL(0, 0, k.jit(.04)).getHex(); k.box(W + .2, .05, (D + .3) / 9 - .012, k.jit(.02), F + .025, -D / 2 - .15 + (i + .5) * (D + .3) / 9, c, { occ: i === 4, }); }
  k.occ.push(obb(T(0, F / 2, 0), W / 2 + .1, F / 2, D / 2 + .15, 1.1));
  // back wall: vertical planks; side half-walls
  k.onFace('back', W, D, () => { for (let i = 0; i < 12; i++) { const c = new THREE.Color(C.wood).offsetHSL(0, 0, k.jit(.05)).multiplyScalar(.92).getHex(); k.box(W / 12 - .01, Hb - F, .05, -W / 2 + (i + .5) * W / 12, F + (Hb - F) / 2, -.025, c); } });
  k.occ.push(obb(T(0, (Hb + F) / 2, -D / 2 + .03), W / 2, (Hb - F) / 2, .05, 1.1));
  // solid backers behind the planks: the low sun shone through the 1 cm gaps and striped the shadow on the grass
  k.box(W - .06, Hb - F - .02, .03, 0, F + (Hb - F) / 2, -D / 2 + .065, C.timber);
  for (const sx of [-1, 1]) k.box(.03, .98, D - .06, sx * (W / 2 - .065), F + .5, 0, C.timber);
  for (const sx of [-1, 1]) k.onFace(sx > 0 ? 'right' : 'left', W, D, () => {
    for (let i = 0; i < 6; i++) { const c = new THREE.Color(C.wood).offsetHSL(0, 0, k.jit(.05)).getHex(); k.box(D / 6 - .01, 1.0, .045, -D / 2 + (i + .5) * D / 6, F + .5, -.022, c); }
    k.box(D + .06, .08, .1, 0, F + 1.02, -.02, C.timber); });
  // chamfered corner posts, taller at the back so the roof tips forward
  for (const [x, z, h] of [[-W / 2, D / 2, Hf], [W / 2, D / 2, Hf], [-W / 2, -D / 2, Hb], [W / 2, -D / 2, Hb]]) k.chamferBox(.15, h - F, .15, .035, x, F + (h - F) / 2, z, C.timber, { occ: true });
  // the counter: a box with a yellow front panel and a cream top
  k.box(W - .1, .95, .5, 0, F + .475, D / 2 - .3, C.wood, { occ: true });
  k.onFace('front', W, D, () => {
    k.box(W - .2, .7, .04, 0, F + .45, -.03, C.yellow);
    for (const x of [-.9, 0, .9]) k.box(.08, .82, .06, x, F + .46, -.01, C.timber);
    k.box(W + .02, .07, .62, 0, F + .99, -.28, C.cream);
  });
  // toy bricks on the counter and a stack beside it
  const bricks = [[-.95, .3, 4, 2, C.red, .1], [-.55, .2, 2, 2, C.blue, -.3], [-.75, .25, 2, 2, C.yellow, .2, 1], [.35, .3, 4, 2, 0x4f9440, -.15], [.8, .22, 2, 2, C.red, .4], [.45, .32, 2, 2, C.yellow, .05, 1], [.05, .25, 1, 2, C.blue, .6]];
  for (const [x, z, a, b, c, ry, lvl = 0] of bricks) k.add(brickGeo(a, b, .1), c, T(x, F + 1.025 + lvl * .12, D / 2 - .55 + z, 0, ry, 0));
  for (let i = 0; i < 4; i++) k.add(brickGeo(4, 2, .16), [C.red, C.yellow, C.blue, 0x4f9440][i], T(1.85 + k.jit(.03), i * .19, 1.0 + k.jit(.03), 0, .3 + k.jit(.15), 0));
  k.add(brickGeo(2, 2, .16), C.red, T(-1.9, 0, 1.05, 0, -.4, 0)); k.add(brickGeo(2, 2, .16), C.blue, T(-1.95, .19, 1.02, 0, -.2, 0));
  // shelves on the back wall with more bricks
  for (const y of [1.45, 1.9]) { k.box(W - .3, .05, .3, 0, F + y, -D / 2 + .2, C.cream);
    for (let i = 0; i < 6; i++) k.add(brickGeo(2, 2, .08), [C.red, C.yellow, C.blue, 0x4f9440, C.red, C.blue][(i + y * 10) % 6 | 0], T(-1.05 + i * .42, F + y + .025, -D / 2 + .22, 0, k.jit(.3), 0)); }
  // the roof: gable, ridge along x, blue shingles, cream bargeboards
  const r = k.gableRoof({ W, D: D + .1, eaveY: Hf + .1, rise: .75, overX: .25, overZ: .25, tile: C.blue, gable: C.yellow, barge: C.cream, sag: .035 });
  // sign board on the front gable
  k.onFace('front', W, D, () => { k.box(2.3, .66, .06, 0, Hf + .56, .17, C.timber); for (const s of [-1, 1]) k.box(.07, .5, .07, s * .85, Hf + .22, .12, C.timber); });
  const sign = signCard('Lego store', 2.2, .56, { bg: C.yellow, fg: C.red, icon: 'brick' }); sign.position.set(0, Hf + .56, D / 2 + .17 + .035);
  k.anchors.keeper = [V(.25, F + .2, D / 2 - .78)];   // the shopkeeper gerbil stands behind the counter
  return { kit: k, extras: [sign], awning: { y: Hf - .02, z: D / 2 + .1, w: W + .14, L: .72, droop: .3 }, size: [W, D] };
}

function house() {
  const k = new Kit({ seed: 23, wob: .028, lean: [-.008, .004], name: 'house' });
  const W = 3.8, D = 3.2, H1 = 1.95, J = .2, H2 = 1.75, F = .2;
  const W2 = W + J * 2, D2 = D + J * 2, y2 = F + H1 + .16;
  // stone plinth and a chamfered stone ground floor
  k.chamferBox(W + .14, F, D + .14, .2, 0, F / 2, 0, C.stoneDark, { occ: true });
  k.chamferBox(W, H1, D, .22, 0, F + H1 / 2, 0, C.stoneHouse, { occ: true });
  // stones pecked into the wall: a few raised blocks per face (quoins on the chamfers would be the next step)
  for (const face of ['front', 'right', 'left']) k.onFace(face, W, D, () => {
    for (let i = 0; i < 14; i++) { const x = k.jit(W / 2 - .45), y = F + .2 + k.r() * (H1 - .4);
      if (face === 'front' && (Math.abs(x + .9) < .65 || (Math.abs(x - .9) < .65 && y > .7))) continue;
      if (face === 'right' && Math.abs(x) < .6 && y > .6) continue;
      k.box(.26 + k.r() * .2, .13 + k.r() * .06, .03, x, y, .012, new THREE.Color(C.stoneHouse).offsetHSL(k.jit(.02), 0, k.jit(.07)).getHex()); }
  });
  // the jetty: a floor beam all round, joist ends under the overhang
  k.box(W2 + .04, .16, D2 + .04, 0, F + H1 + .08, 0, C.timber, { occ: true });
  for (let i = 0; i < 9; i++) k.box(.1, .1, J + .05, -W / 2 + .15 + i * (W - .3) / 8, F + H1 - .05, D / 2 + J / 2, C.timber);
  // upper storey: plaster box, timber framing on every face
  k.box(W2 - .06, H2, D2 - .06, 0, y2 + H2 / 2, 0, C.plaster, { occ: true });
  k.onFace('front', W2 - .06, D2 - .06, () => {
    const w = W2 - .06, t1 = y2 + H2;
    k.timber(w, y2, t1, [-w / 2 + .05, -.38, 0, .38, w / 2 - .05], [[-.33, y2 + .12, -.05, t1 - .12], [.33, y2 + .12, .05, t1 - .12], [-.05, y2 + .12, -.33, t1 - .12], [.05, y2 + .12, .33, t1 - .12]]);
    for (const s of [-1, 1]) k.box(1.5, .08, .055, s * 1.2, y2 + .32, .028, C.timber);   // rails under the windows
    k.window(-1.2, y2 + .5, .62, .82, { shutters: C.shutter, flowers: true });
    k.window(1.2, y2 + .5, .62, .82, { shutters: C.shutter, flowers: true });
  });
  k.onFace('right', W2 - .06, D2 - .06, () => {
    const w = D2 - .06; k.timber(w, y2, y2 + H2, [-w / 2 + .05, -.45, .45, w / 2 - .05], [[-w / 2 + .1, y2 + .12, -.55, y2 + H2 - .15], [w / 2 - .1, y2 + .12, .55, y2 + H2 - .15]]);
    k.window(0, y2 + .55, .55, .7, { muntins: [1, 1] });
  });
  for (const f of ['left', 'back']) k.onFace(f, W2 - .06, D2 - .06, () => { const w = f === 'left' ? D2 - .06 : W2 - .06; k.timber(w, y2, y2 + H2, [-w / 2 + .05, 0, w / 2 - .05], [[-w / 2 + .1, y2 + .12, -.1, y2 + H2 - .12]]); k.window(w * .25, y2 + .55, .5, .65); });
  // ground floor: door with a hood and a lantern, a window with a flower box; a side window
  k.onFace('front', W, D, () => {
    k.door(-.85, .78, 1.6, { color: C.doorGreen, casing: C.timber, hood: C.terracotta, y: F, lantern: true, step: C.stoneDark });
    k.window(.95, F + .75, .75, .78, { frame: C.cream, muntins: [1, 1], flowers: true, lit: true });
    // a welcome mat on the step: red with a cream border
    k.box(.72, .02, .3, -.85, F + .13, .2, C.cream); k.box(.6, .026, .22, -.85, F + .133, .2, C.red);
    // bunting under the jetty: a string of red, yellow and blue pennants, sagging between the corners
    const bw = W - .1, n = 11, sagB = .2;
    for (let i = 0; i < n; i++) { const u0 = i / n, u1 = (i + 1) / n, um = (u0 + u1) / 2, yy = u => F + H1 - .3 - sagB * 4 * u * (1 - u);
      const xa = -bw / 2 + u0 * bw + .02, xb = -bw / 2 + u1 * bw - .02, xm = -bw / 2 + um * bw;
      k.tri(V(xb, yy(u1), .2), V(xa, yy(u0), .2), V(xm, yy(um) - .28, .24), [C.red, C.yellow, 0x4f9be8][i % 3]); }
    k.anchors.peek = [V(1.2, y2 + .5, .14 + J).applyMatrix4(k.M)];   // a gerbil leaning out over the flower box, upper right window
  });
  k.onFace('right', W, D, () => k.window(.1, F + .8, .6, .7, { frame: C.cream, shutters: C.shutter }));
  k.onFace('left', W, D, () => k.window(0, F + .8, .55, .65, { frame: C.cream }));
  // roof: steep terracotta gable, ridge along x; a round window in the right gable
  const eave = y2 + H2;
  const r = k.gableRoof({ W: W2 - .06, D: D2 - .06, eaveY: eave, rise: 1.75, overX: .3, overZ: .36, tile: C.terracotta, gable: C.plaster, barge: C.cream, sag: .07 });
  k.onFace('right', W2 - .06, D2 - .06, () => {
    k.add(new THREE.CircleGeometry(.24, LITE ? 10 : 18), 0x3a5a7a, T(0, eave + .62, .03), { glass: true });
    k.add(new THREE.TorusGeometry(.26, .045, 6, LITE ? 12 : 20), C.cream, T(0, eave + .62, .04));
    k.box(.5, .03, .03, 0, eave + .62, .05, C.cream); k.box(.03, .5, .03, 0, eave + .62, .05, C.cream);
  });
  // chimney: chamfered stone, a cap, two pots; leans a touch on its own
  const cx = 1.05, cz = -.55, ch0 = eave + .3, ch1 = eave + r.ang * 0 + 1.75 + .75;
  k.at(T(cx, 0, cz, 0, 0, .025), () => {
    k.chamferBox(.5, ch1 - ch0, .44, .07, 0, (ch0 + ch1) / 2, 0, C.stoneWarm, { occ: true });
    k.box(.62, .09, .56, 0, ch1 + .04, 0, C.stoneDark);
    k.cyl(.07, .08, .22, -.1, ch1 + .19, 0, C.terracotta); k.cyl(.065, .075, .17, .12, ch1 + .17, .02, C.terracotta);
    k.anchors.smoke = [V(-.1, ch1 + .32, 0).applyMatrix4(k.M)];
  });
  // a picket fence and two bushes along the front
  k.fence(-W / 2 - .3, D / 2 + 1.1, -1.45, D / 2 + 1.1); k.fence(-.25, D / 2 + 1.1, W / 2 + .3, D / 2 + 1.1);
  k.anchors.stones = [[-.85, 2.2, .27], [-.7, 2.75, .25], [-.9, 3.3, .28], [-.72, 3.9, .25], [-.95, 4.5, .27]].map(([x, z, r]) => V(x + k.jit(.06), r, z));
  k.bush(W / 2 + .45, D / 2 + .25, .42, LITE ? 3 : 5); k.bush(-W / 2 - .35, D / 2 - .2, .38, LITE ? 3 : 5); k.bush(W / 2 + .5, -.4, .34, LITE ? 3 : 4);
  return { kit: k, extras: [], size: [W2, D2] };
}

function school() {
  const k = new Kit({ seed: 37, wob: .02, lean: [.003, 0], name: 'school' });
  const W = 5.6, D = 4.0, H = 2.9, F = .32;
  k.chamferBox(W + .3, F, D + .3, .12, 0, F / 2, 0, C.stone, { occ: true });
  k.box(W - .04, H, D - .04, 0, F + H / 2, 0, C.schoolRed, { occ: true });   // the core under the clapboards
  for (const [face, w] of [['front', W], ['back', W], ['right', D], ['left', D]]) k.onFace(face, W, D, () => {
    k.clapWall(w - .02, F + .02, F + H - .2, C.schoolRed);
    k.box(w + .06, .2, .06, 0, F + H - .1, .04, C.white);                    // frieze board
    k.box(w + .08, .1, .06, 0, F + .07, .05, C.white);                       // water table
    for (const s of [-1, 1]) k.box(.16, H, .08, s * (w / 2 - .02), F + H / 2, .02, C.white); // corner boards
  });
  // front: double doors under a gabled porch on two posts; two tall windows each side
  k.onFace('front', W, D, () => {
    k.door(0, 1.2, 2.0, { color: C.door, casing: C.white, y: F, step: null, double: true });
    for (const x of [-1.75, 1.75]) k.window(x, F + .85, .85, 1.45, { frame: C.white, muntins: [1, 2] });
    k.box(1.9, F, 1.05, 0, F / 2, .525, C.stone, { occ: true });                         // landing
    k.box(1.6, .21, .3, 0, .105, 1.2, C.stone, { occ: true }); k.box(1.8, .1, .3, 0, .05, 1.5, C.stone, { occ: true });
  });
  for (const face of ['right', 'left']) k.onFace(face, W, D, () => { for (const x of [-.85, .85]) k.window(x, F + .85, .8, 1.4, { frame: C.white, muntins: [1, 2] }); });
  k.onFace('back', W, D, () => { for (const x of [-1.8, 0, 1.8]) k.window(x, F + .85, .8, 1.4, { frame: C.white, muntins: [1, 2] }); });
  // porch: posts, a beam, a small gable roof with its own shingles, sign in the pediment
  const pz = D / 2 + .9, ph = F + 2.35;
  for (const s of [-1, 1]) { k.chamferBox(.14, ph - F, .14, .03, s * .82, F + (ph - F) / 2, pz, C.white, { occ: true }); k.box(.22, .06, .22, s * .82, ph, pz, C.white); }
  k.box(1.9, .14, .12, 0, ph + .05, pz, C.white);
  k.box(1.45, .36, .05, 0, ph - .17, pz + .05, C.timber);                  // the sign board on the porch beam
  k.at(T(0, 0, D / 2 + .5, 0, Math.PI / 2, 0), () => k.gableRoof({ W: 1.0, D: 1.85, eaveY: ph + .1, rise: .6, overX: .22, overZ: .14, tile: C.slate, gable: C.white, barge: C.white, sag: 0 }));
  // main roof
  const eave = F + H;
  const r = k.gableRoof({ W, D, eaveY: eave, rise: 1.55, overX: .3, overZ: .38, tile: C.slate, gable: C.schoolRed, barge: C.white, sag: .05 });
  // gable trim + a round vent in each gable
  for (const f of ['right', 'left']) k.onFace(f, W, D, () => {
    k.add(new THREE.CircleGeometry(.22, LITE ? 10 : 18), 0x3a5a7a, T(0, eave + .6, .03), { glass: true });
    k.add(new THREE.TorusGeometry(.24, .045, 6, LITE ? 12 : 20), C.white, T(0, eave + .6, .045));
  });
  // ---- the bell tower, astride the ridge
  const tb = 1.25, ty0 = eave + .55, ty1 = r.top + .75, by = ty1 + 1.05;
  k.box(tb, ty1 - ty0, tb, 0, (ty0 + ty1) / 2, 0, C.white, { occ: true });
  for (const face of ['front', 'right', 'back', 'left']) k.onFace(face, tb, tb, () => {
    k.clapWall(tb - .04, ty0, ty1 - .08, C.white, { bh: .16 });
    for (const s of [-1, 1]) k.box(.1, ty1 - ty0, .06, s * (tb / 2 - .01), (ty0 + ty1) / 2, .02, C.cream);
    k.box(tb + .1, .12, .08, 0, ty1 - .02, .04, C.timber);
  });
  // a clock on the front of the tower
  k.onFace('front', tb, tb, () => {
    k.add(new THREE.CylinderGeometry(.34, .34, .05, LITE ? 16 : 28), C.cream, T(0, ty1 - .5, .09, Math.PI / 2, 0, 0));
    k.add(new THREE.TorusGeometry(.35, .04, 6, LITE ? 16 : 28), C.timber, T(0, ty1 - .5, .11));
    k.box(.035, .22, .02, 0, ty1 - .5 + .1, .125, C.ink); k.box(.17, .035, .02, .07, ty1 - .5 - .02, .125, C.ink, { rz: -.35 });
    for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; k.box(.025, i % 3 ? .03 : .06, .015, Math.sin(a) * .27, ty1 - .5 + Math.cos(a) * .27, .12, C.ink, { rz: -a }); }
  });
  // belfry: four chamfered posts, a rail, a header; the bell hangs in the open
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) k.chamferBox(.14, by - ty1, .14, .03, sx * (tb / 2 - .1), (ty1 + by) / 2, sz * (tb / 2 - .1), C.white, { occ: true });
  k.box(tb + .04, .06, tb + .04, 0, ty1 + .02, 0, C.white);
  for (const face of ['front', 'right', 'back', 'left']) k.onFace(face, tb - .2, tb - .2, () => {
    k.box(tb - .2, .05, .05, 0, ty1 + .32, 0, C.white); k.box(tb - .2, .14, .07, 0, by - .07, 0, C.white);
    for (let i = 1; i < 4; i++) k.box(.035, .3, .035, -(tb - .2) / 2 + i * (tb - .2) / 4, ty1 + .17, 0, C.white);
  });
  k.box(tb - .1, .08, .08, 0, by - .08, 0, C.timber);                       // the bell's yoke beam
  const apex = k.pyramidRoof({ b: tb, y0: by, rise: 1.05, over: .16, tile: C.slate, hip: C.white });
  k.cyl(.03, .03, .45, 0, apex.y + .2, 0, C.ink); k.ball(.07, 0, apex.y + .1, 0, C.brass, 1);
  k.anchors.bell = [V(0, by - .12, 0)]; k.anchors.flag = [V(0, apex.y + .42, 0)];
  // a bush or two either side of the steps
  k.anchors.stones = []; for (let i = 0; i < 6; i++) for (const sx of [-1, 1]) k.anchors.stones.push(V(sx * (.3 + k.jit(.04)) + k.jit(.05), .25 + k.jit(.03), D / 2 + 1.9 + i * .5 + (sx > 0 ? .22 : 0)));
  k.bush(-1.35, D / 2 + .5, .38, LITE ? 3 : 5); k.bush(1.35, D / 2 + .5, .38, LITE ? 3 : 5);
  const sign = signCard('School', 1.36, .32, { bg: C.blue, fg: C.cream, icon: 'book' }); sign.position.set(0, ph - .17, pz + .05 + .03);
  // a big notice board on two posts beside the path, turned toward the street: the school's name at a child's eye level
  const bx = -1.55, bz = D / 2 + 2.2, bry = .35, by0 = .55, bh = .78, bwid = 1.75;
  k.at(T(bx, 0, bz, 0, bry, 0), () => {
    for (const s of [-1, 1]) k.chamferBox(.11, by0 + bh + .12, .11, .025, s * (bwid / 2 - .1), (by0 + bh + .12) / 2, 0, C.white, { occ: true });
    k.box(bwid + .1, bh + .1, .07, 0, by0 + bh / 2, .02, C.timber);
    k.gableRoof({ W: bwid + .1, D: .3, eaveY: by0 + bh + .1, rise: .16, overX: .08, overZ: .08, tile: C.slate, gable: C.white, barge: C.white, sag: 0 });
  });
  const board = signCard('School', bwid - .06, bh - .06, { bg: C.blue, fg: C.cream, icon: 'book' });
  board.position.set(bx + Math.sin(bry) * .06, by0 + bh / 2, bz + Math.cos(bry) * .06); board.rotation.y = bry;
  k.anchors.board = [V(bx, 0, bz)];
  return { kit: k, extras: [sign, board], size: [W, D] };
}

// ---------------------------------------------------------------------------------------------------------------
// The shingle: a scalloped tab (straight top, round bottom), 2.4 cm thick. Local x = along the ridge, z = down-slope,
// y = out of the roof. One geometry for every tile in town.
function shingleGeo(tw = .26, tl = .24) {
  const s = new THREE.Shape(); s.moveTo(-tw / 2, 0); s.lineTo(tw / 2, 0); s.lineTo(tw / 2, -tl * .5);
  s.quadraticCurveTo(tw / 2, -tl, 0, -tl); s.quadraticCurveTo(-tw / 2, -tl, -tw / 2, -tl * .5); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: .024, bevelEnabled: false, curveSegments: LITE ? 2 : 5 });
  g.rotateX(-Math.PI / 2); g.deleteAttribute('uv'); return g;
}

// The awning: striped boards, a scalloped valance, built with local y = distance from the hanging edge so the stage's
// wind (which bends by local height) bends the free edge most.
function awningMesh(a, colors = [C.red, C.cream], mat) {
  const n = 9, sw = a.w / n, parts = [], rot = Math.PI / 2 + a.droop, down = new THREE.Matrix4().makeRotationX(-rot);
  for (let i = 0; i < n; i++) {
    const x = -a.w / 2 + (i + .5) * sw, c = colors[i % 2];
    parts.push(paint(clean(new THREE.BoxGeometry(sw, a.L, .018, 1, LITE ? 3 : 6, 1).translate(x, a.L / 2, 0)), c));
    const sh = new THREE.Shape(); sh.moveTo(-sw / 2, 0); sh.absarc(0, 0, sw / 2, Math.PI, 2 * Math.PI, false); sh.closePath();
    const sc = new THREE.ExtrudeGeometry(sh, { depth: .018, bevelEnabled: false, curveSegments: LITE ? 3 : 6 }).translate(0, 0, -.009);
    sc.applyMatrix4(down); sc.translate(x, a.L, 0); parts.push(paint(clean(sc), c));
  }
  const m = new THREE.Mesh(mergeGeometries(parts), mat); m.rotation.x = rot; m.position.set(0, a.y, a.z);
  m.castShadow = true; m.receiveShadow = true; return m;
}
function bellGeo() {
  const p = [[0, 0], [.06, 0], [.075, -.04], [.085, -.14], [.11, -.24], [.16, -.31], [.17, -.34], [.0, -.34]].map(([x, y]) => new THREE.Vector2(x, y));
  return new THREE.LatheGeometry(p, LITE ? 10 : 18);
}

// ---------------------------------------------------------------------------------------------------------------
// THE STREET. A cobbled lane runs across the front of the town in a gentle crescent; the stepping stones join it.
const LANE_HALF = 1.05;
const laneZ = x => 5.0 + .015 * x * x - .06 * x, laneDz = x => .03 * x - .06;
function cobbleTexture() {
  const c = document.createElement('canvas'), N = 512; c.width = c.height = N; const g = c.getContext('2d'), r = rng(41);
  g.fillStyle = '#9c7b55'; g.fillRect(0, 0, N, N);
  const stones = ['#e6cc9e', '#dcbf8e', '#cfb089', '#ead6ae', '#d4ae7c', '#c9a77a'], rows = 8, rh = N / rows;
  for (let j = 0; j < rows; j++) {
    let x = -r() * 40 - 10;
    while (x < N) { const w = 44 + r() * 30, y = j * rh;
      g.fillStyle = stones[(r() * stones.length) | 0]; g.beginPath(); g.roundRect(x + 4, y + 4, w - 8, rh - 8, 15); g.fill();
      g.strokeStyle = '#fff3d8'; g.globalAlpha = .45; g.lineWidth = 3; g.beginPath(); g.moveTo(x + 14, y + 10); g.lineTo(x + w - 16, y + 10); g.stroke(); g.globalAlpha = 1;
      g.strokeStyle = '#5e4028'; g.lineWidth = 3.5; g.beginPath(); g.roundRect(x + 4, y + 4, w - 8, rh - 8, 15); g.stroke();
      x += w; }
  }
  // a darker gutter along both edges, painted with a hard edge
  g.fillStyle = 'rgba(94,64,40,.28)'; g.fillRect(0, 0, 22, N); g.fillRect(N - 22, 0, 22, N);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.ClampToEdgeWrapping; t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t;
}
function laneGeo() {
  const X0 = -27, X1 = 27, n = 108, m = 4, pos = [], uv = [], nrm = [], idx = []; let s = 0, px = X0, pz = laneZ(X0);
  for (let i = 0; i <= n; i++) { const x = X0 + (X1 - X0) * i / n, z = laneZ(x), d = laneDz(x), l = Math.hypot(1, d), ax = -d / l, az = 1 / l;
    s += Math.hypot(x - px, z - pz); px = x; pz = z;
    for (let j = 0; j <= m; j++) { const o = (-1 + 2 * j / m) * LANE_HALF; pos.push(x + ax * o, 0, z + az * o); nrm.push(0, 1, 0); uv.push(j / m, s / (2 * LANE_HALF)); } }
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) { const a = i * (m + 1) + j, b = a + 1, c = a + m + 1, d = c + 1; idx.push(a, b, d, a, d, c); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  return g;
}
// The street furniture and the garden, built with the same kit (so it gets the same AO, wobble and ink).
function street() {
  const k = new Kit({ seed: 53, wob: .02, name: 'street' }), props = [];
  const edge = (x, off) => { const d = laneDz(x), l = Math.hypot(1, d); return [x - d / l * off, laneZ(x) + off / l]; };
  // a lamp post on the lane's far side, between the school path and the shop; a lantern that is lit
  { const [x, z] = edge(7.7, -LANE_HALF - .4), lamp = 0x34505a; props.push([x, z, .5]);
    k.chamferBox(.32, .3, .32, .06, x, .15, z, C.stoneDark, { occ: true });
    k.cyl(.06, .08, 2.9, x, 1.75, z, lamp); k.cyl(.11, .11, .1, x, .55, z, lamp); k.cyl(.09, .09, .08, x, 3.2, z, lamp);
    k.box(.3, .05, .05, x, 3.25, z, lamp);
    k.box(.34, .04, .34, x, 3.3, z, lamp); k.add(new THREE.BoxGeometry(.24, .34, .24), 0xffd27a, T(x, 3.5, z), { lit: true });
    for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) k.box(.035, .36, .035, x + sx * .13, 3.5, z + sz * .13, lamp);
    k.add(new THREE.ConeGeometry(.26, .24, 4, 1), lamp, T(x, 3.8, z, 0, Math.PI / 4, 0)); k.ball(.05, x, 3.95, z, C.brass, 1);
    k.anchors.lamp = [V(x, 3.5, z)]; }
  // a bench facing the lane, left of the school path
  { const x0 = -2.25, [x, z] = edge(x0, -LANE_HALF - .55), ry = -Math.atan(laneDz(x0)); props.push([x, z, .9]);
    k.at(T(x, 0, z, 0, ry, 0), () => {
      for (const s of [-1, 1]) { k.box(.08, .45, .42, s * .68, .225, 0, C.timber, { occ: true }); k.box(.08, .5, .08, s * .68, .7, -.2, C.timber); }
      for (let i = 0; i < 3; i++) k.box(1.6, .05, .13, k.jit(.01), .47, -.15 + i * .14, new THREE.Color(C.wood).offsetHSL(0, 0, k.jit(.04)).getHex());
      for (let i = 0; i < 2; i++) k.box(1.6, .12, .04, 0, .66 + i * .17, -.22, new THREE.Color(C.wood).offsetHSL(0, 0, k.jit(.04)).getHex(), { rx: -.12 });
    }); }
  // crates and barrels: by the shop's side, and a barrel pair by the cottage
  const crate = (x, y, z, s, ry) => k.at(T(x, y, z, 0, ry, 0), () => { k.box(s, s, s, 0, s / 2, 0, C.wood, { occ: true });
    for (const f of ['front', 'right', 'back', 'left']) k.onFace(f, s, s, () => { for (const yy of [.12, .88]) k.box(s + .02, s * .12, .03, 0, s * yy, .015, C.timber); k.box(s * 1.2, s * .1, .025, 0, s / 2, .03, C.timber, { rz: .78 }); }); });
  const barrel = (x, z) => { props.push([x, z, .5]); k.at(T(x, 0, z, 0, k.r() * 6, 0), () => {
      const p = [[0, 0], [.27, 0], [.32, .2], [.34, .4], [.32, .6], [.27, .8], [0, .8]].map(([a, b]) => new THREE.Vector2(a, b));
      k.add(new THREE.LatheGeometry(p, LITE ? 10 : 16), 0xa86a38, T(0, 0, 0), { occ: true, hx: .3, hy: .4, hz: .3 });
      for (const y of [.14, .66]) k.add(new THREE.TorusGeometry(.325, .025, 4, LITE ? 10 : 16), 0x4a4a52, T(0, y, 0, Math.PI / 2, 0, 0));
      k.cyl(.27, .27, .03, 0, .8, 0, 0x8a5428); }); };
  crate(6.55, 0, 2.2, .62, .3); crate(6.5, .62, 2.25, .5, .1); crate(7.05, 0, 3.0, .5, -.4); props.push([6.7, 2.5, 1.0]);
  barrel(6.05, 3.55); barrel(-7.55, 1.6); barrel(-7.85, 2.3);
  // round storybook trees: a tapered trunk, a crown of a few overlapping balls, lighter on top
  const tree = (x, z, s) => { props.push([x, z, 1.1 * s]);
    k.cyl(.16 * s, .26 * s, 2.2 * s, x, 1.1 * s, z, 0x7a4e2c);
    for (const [dx, dy, dz, r, c] of [[0, 2.9, 0, 1.25, C.leafDark], [-.75, 2.55, .3, .9, C.leaf], [.8, 2.6, .2, .95, C.leafDark], [.1, 3.55, .15, .95, 0x74b04e], [-.3, 2.4, -.6, .9, C.leafDark], [.4, 3.2, .7, .7, 0x82bb55]])
      k.blob(r * s, x + dx * s, dy * s, z + dz * s, c, [1, .92, 1]); };
  tree(-8.7, -2.6, 1.15); tree(4.4, -6.4, 1.25); tree(9.2, -1.4, 1.0); tree(-3.6, -7.2, 1.1);
  // a hedge along the back of the gardens, and a low dry-stone wall running back from the cottage's left
  for (let x = -10.5; x < 10; x += .72) { const z = -8.6 + Math.sin(x * .4) * .25; k.blob(.5 + k.r() * .1, x, .38, z, k.r() < .5 ? C.leaf : C.leafDark, [1.25, .9, 1]); }
  for (let i = 0; i < 14; i++) for (let row = 0; row < 2; row++) { const z = -6.5 + i * .62 + row * .3, x = -10.2 + i * .05;
    k.chamferBox(.42, .26, .56 + k.r() * .1, .08, x + k.jit(.03), .13 + row * .25, z, new THREE.Color(C.stone).offsetHSL(.02, .04, k.jit(.07)).getHex(), { occ: row === 0, ry: k.jit(.15) }); }
  return { kit: k, props };
}

// Little characters: drawn as merged, vertex-coloured blobs with one ink hull each, so they read as part of the picture.
function partsMesh(parts, mat) {
  const g = mergeGeometries(parts.map(([geo, color, m]) => paint(clean(geo.applyMatrix4(m)), color)));
  const mesh = new THREE.Mesh(g, mat); mesh.castShadow = true; inkOutline(mesh, { px: 1.6, maxWorld: .02 }); return mesh;
}
const S = (r, sx = 1, sy = 1, sz = 1, seg = 14) => new THREE.SphereGeometry(r, seg, Math.round(seg * .7)).scale(sx, sy, sz);
const FUR = 0xdc9c56, CREAMF = 0xfbe8c8, PINK = 0xee8f98;
function gerbil(mat, { body = false } = {}) {
  const P = [[S(.15, 1, .92, 1.05), FUR, T(0, 0, 0)], [S(.085, 1.1, .85, 1), CREAMF, T(0, -.045, .1)], [S(.026), PINK, T(0, -.02, .185)]];
  for (const s of [-1, 1]) {
    P.push([S(.03), C.ink, T(s * .068, .03, .118)], [S(.011, 1, 1, .5), 0xffffff, T(s * .06, .045, .145)]);
    P.push([S(.075, 1, 1.15, .35), FUR, T(s * .1, .13, -.02, 0, 0, -s * .45)], [S(.05, 1, 1.1, .3), PINK, T(s * .1, .13, .0, 0, 0, -s * .45)]);
    P.push([S(.03, 1.3, .8, .6), 0xf3a4a4, T(s * .1, -.04, .1)]);
  }
  if (body) { P.push([S(.19, 1, 1.25, .9), FUR, T(0, -.3, -.03)], [S(.13, 1, 1.25, .6), CREAMF, T(0, -.3, .07)]);
    for (const s of [-1, 1]) P.push([S(.045, 1, .8, 1), FUR, T(s * .13, -.22, .12)]); }
  return partsMesh(P, mat);
}
function cat(mat) {
  const G = 0xe8914a, W = 0xfbe8c8, P = [[S(.2, 1, 1.3, .9), G, T(0, .24, 0)], [S(.12, 1, 1.4, .6), W, T(0, .22, .1)], [S(.15, 1.1, .95, 1), G, T(0, .58, .03)],
    [S(.07, 1.2, .8, 1), W, T(0, .54, .14)], [S(.02), PINK, T(0, .56, .19)]];
  for (const s of [-1, 1]) { P.push([new THREE.ConeGeometry(.07, .14, 4), G, T(s * .09, .72, .01, 0, 0, -s * .3)], [S(.026, 1, 1.2, .6), 0x2f6b3a, T(s * .06, .61, .15)],
    [S(.055, 1, .7, 1.4), W, T(s * .08, .04, .14)]); }
  const body = partsMesh(P, mat);
  const tail = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([V(0, 0, 0), V(.18, .02, -.05), V(.3, .18, -.08), V(.28, .36, -.05)]), 10, .035, 6), mat);
  paint(tail.geometry, G); tail.position.set(.12, .08, -.12); tail.castShadow = true; inkOutline(tail, { px: 1.5, maxWorld: .02 });
  const g = new THREE.Group(); g.add(body, tail); g.userData.tail = tail; return g;
}
function bird(mat, color) {
  const g = new THREE.Group();
  g.add(partsMesh([[S(.09, 1, .9, 1.5, 10), color, T(0, 0, 0)], [S(.065, 1, 1, 1, 10), color, T(0, .05, .11)], [new THREE.ConeGeometry(.025, .07, 5).rotateX(Math.PI / 2), 0xf2a530, T(0, .04, .2)],
    [S(.014), C.ink, T(.04, .07, .15)], [S(.014), C.ink, T(-.04, .07, .15)], [S(.05, 1, .3, 1.3), CREAMF, T(0, -.04, .02)]], mat));
  for (const s of [-1, 1]) { const w = new THREE.Mesh(paint(clean(new THREE.BoxGeometry(.24, .02, .12).translate(s * .12, 0, 0)), color), mat);
    w.position.set(s * .05, .02, 0); inkOutline(w, { px: 1.3, maxWorld: .015 }); g.add(w); (g.userData.wings ||= []).push(w); }
  return g;
}

// The far country: rows of tiny rooftops, round trees and long low hills, standing in the haze all the way round.
function horizonGeo(lite) {
  const r = rng(77), parts = [], add = (g, c, m) => parts.push(paint(clean(g.applyMatrix4(m)), c));
  const walls = [C.cream, C.plaster, 0xe9c9a0, 0xf0d6b0], roofs = [C.terracotta, C.slate, 0x4f78b8, 0xb0503a, C.terracotta];
  for (let v = 0; v < 7; v++) { const a0 = v / 7 * Math.PI * 2 + r() * .4, R = 46 + r() * 14, n = (lite ? 4 : 6) + (r() * 3 | 0);
    for (let i = 0; i < n; i++) { const a = a0 + (i - n / 2) * (3.2 / R), rr = R + (r() - .5) * 6, x = Math.sin(a) * rr, z = Math.cos(a) * rr - 2;
      const w = 1.8 + r() * 1.6, h = 1.4 + r() * 1.4, d = 1.8, ry = -a + (r() - .5) * .5, rh = .9 + r() * .6;
      add(new THREE.BoxGeometry(w, h, d), walls[i % 4], T(x, h / 2, z, 0, ry, 0));
      const rs = new THREE.Shape(); rs.moveTo(-d / 2 - .2, 0); rs.lineTo(d / 2 + .2, 0); rs.lineTo(0, rh); rs.closePath();
      add(new THREE.ExtrudeGeometry(rs, { depth: w + .3, bevelEnabled: false }).translate(0, 0, -(w + .3) / 2), roofs[(i + v) % 5], T(x, h - .02, z, 0, ry + Math.PI / 2, 0));
      if (r() < .2) add(new THREE.ConeGeometry(.9, 3.2, 4), roofs[1], T(x, h + 1.6, z, 0, ry, 0)); } }
  for (let i = 0; i < (lite ? 45 : 80); i++) { const g0 = (i / 5 | 0) * 2.4, a = g0 + (r() - .5) * .22, R = 52 + (i % 5) * 2.5 + r() * 14 + (g0 % 3) * 6, x = Math.sin(a) * R, z = Math.cos(a) * R - 2, s = 1 + r() * .9;   // groves of five
    add(new THREE.CylinderGeometry(.18 * s, .25 * s, 1.6 * s, 5), 0x6f4a2c, T(x, .8 * s, z));
    add(S(1.4 * s, 1, 1.05, 1, lite ? 8 : 10), [C.leafDark, C.leaf, 0x6aa84a][i % 3], T(x, 2.3 * s, z)); }
  for (let i = 0; i < 11; i++) { const a = i / 11 * Math.PI * 2 + r() * .3, R = 115 + r() * 35;
    add(S(34 + r() * 18, 1, .16 + r() * .1, 1, 18), [0x8db866, 0x7ea860, 0x96bd6c][i % 3], T(Math.sin(a) * R, -1, Math.cos(a) * R)); }
  return mergeGeometries(parts);
}

// the "you picked this one" star that bobs over a tapped building
function starGeo() {
  const s = new THREE.Shape(); for (let i = 0; i < 10; i++) { const a = i / 10 * Math.PI * 2 + Math.PI / 2, r = i % 2 ? .22 : .5; s[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); }
  s.closePath(); return new THREE.ExtrudeGeometry(s, { depth: .14, bevelEnabled: true, bevelSize: .04, bevelThickness: .04, bevelSegments: 1 }).translate(0, 0, -.07);
}

// ---------------------------------------------------------------------------------------------------------------
export function buildTown(stage, { lite = LITE } = {}) {
  const t0 = performance.now(), group = new THREE.Group(); stage.scene.add(group);
  const ramp = toonRamp({ levels: [.42, .72, 1], edges: [.42, .6], soft: .03 });
  const solidMat = toonMat(0xffffff, { vertexColors: true, ramp, grain: { amount: .06, scale: 1.8 } });
  const glassMat = toonMat(0xffffff, { vertexColors: true, ramp, grain: false, emissive: 0x000000 });
  const litMat = toonMat(0xffffff, { vertexColors: true, ramp, grain: false, emissive: 0xff9a3c, emissiveIntensity: .5 });
  const tileMat = toonMat(0xffffff, { ramp, grain: { amount: .05, scale: 2.2, ramp: .05 } });
  const wind = { amount: .09, from: 0, stiffness: 1.4 };
  const awnMat = toonMat(0xffffff, { vertexColors: true, ramp, wind, side: THREE.DoubleSide, grain: { amount: .05 } });
  const charMat = toonMat(0xffffff, { vertexColors: true, ramp, grain: false });
  // warm fill: shade on paper is a warm brown-grey, never the sky's blue-grey
  group.add(new THREE.AmbientLight(0xffd6ae, .3));

  const placed = [
    { b: house(), at: [-4.9, 0, .5], ry: .3 },
    { b: school(), at: [.4, 0, -2.8], ry: .03 },
    { b: legoStall(), at: [4.6, 0, 1.9], ry: -.36 },
    { b: street(), at: [0, 0, 0], ry: 0, prop: true },
  ];
  const tiles = [], worldOcc = [], lanterns = [], focus = {}, anchors = {}, buildings = []; let smokeAt = null, bellAt = null, flagAt = null, aoMs = 0; const stones = [];
  let props = [];
  for (const { b, at, ry, prop } of placed) {
    const k = b.kit, W = T(at[0], at[1], at[2], 0, ry, 0), { solid, glass, lit } = k.finish(); aoMs += k.aoMs;
    const root = new THREE.Group(); root.position.set(...at); root.rotation.y = ry; root.name = k.name; group.add(root);
    const sm = new THREE.Mesh(solid, prop ? solidMat : solidMat.clone()); sm.castShadow = sm.receiveShadow = true; root.add(sm); inkOutline(sm, { px: 1.9, maxWorld: .035 });
    if (glass) { const gm = new THREE.Mesh(glass, glassMat); gm.receiveShadow = true; root.add(gm); }
    if (lit) root.add(new THREE.Mesh(lit, litMat));
    for (const e of b.extras || []) root.add(e);
    if (b.awning) { const aw = awningMesh(b.awning, [C.red, C.cream], awnMat); root.add(aw); inkOutline(aw, { px: 1.8, maxWorld: .03, wind }); }
    for (const t of k.tiles) tiles.push({ m: W.clone().multiply(t.m), c: t.c });
    for (const o of k.occ) worldOcc.push(obb(W.clone().multiply(o.m), ...o.h, 1.5));
    const v = p => p.clone().applyMatrix4(W);
    for (const key in k.anchors) if (key !== 'stones') anchors[key] = (anchors[key] || []).concat(k.anchors[key].map(p => ({ p: v(p), ry, root })));
    if (k.anchors.lantern) lanterns.push(...k.anchors.lantern.map(v));
    if (k.anchors.lamp) lanterns.push(...k.anchors.lamp.map(v));
    if (k.anchors.smoke) smokeAt = v(k.anchors.smoke[0]);
    if (k.anchors.bell) bellAt = v(k.anchors.bell[0]);
    if (k.anchors.flag) flagAt = v(k.anchors.flag[0]);
    if (k.anchors.stones) for (const p of k.anchors.stones) stones.push({ p: v(V(p.x, 0, p.z)), r: p.y, ry: ry + k.jit(.5), path: k.name + (p.x > 0 ? '+' : '-') });
    if (prop) { props = b.props; continue; }
    focus[k.name] = { target: [at[0], 1.7, at[2]], ry };
    // the tap target: a generous invisible box round the building (props never take the tap), and a gold rim to show it
    sm.geometry.computeBoundingBox(); const bb = sm.geometry.boundingBox.clone().expandByScalar(.35), sz = bb.getSize(V(0, 0, 0)), ct = bb.getCenter(V(0, 0, 0));
    const hit = new THREE.Mesh(new THREE.BoxGeometry(sz.x, sz.y, sz.z), new THREE.MeshBasicMaterial()); hit.position.copy(ct); hit.visible = false; hit.userData.building = k.name; root.add(hit);
    // the tapped look: the building glows warm and a gold ring is drawn on the ground round its feet
    const rr = Math.max(sz.x, sz.z) * .62, rim = new THREE.Mesh(new THREE.RingGeometry(rr * .92, rr * .92 + .4, 48).rotateX(-Math.PI / 2),
      patchMaterial(new THREE.MeshBasicMaterial({ color: 0xffd23a, transparent: true, opacity: .9, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), { fog: true }));
    rim.position.set(ct.x, .03, ct.z); rim.visible = false; rim.userData.noFit = true; rim.renderOrder = 2; root.add(rim);
    const star = new THREE.Mesh(starGeo(), toonMat(0xffd23a, { ramp, grain: false, emissive: 0x9a6a00, emissiveIntensity: .6 }));
    star.position.set(ct.x, bb.max.y + .9, ct.z); star.visible = false; star.userData.noFit = true; inkOutline(star, { px: 2.2 }); root.add(star);
    buildings.push({ name: k.name, root, hit, rim, star, starY: star.position.y, mat: sm.material, hop: -1 });
  }

  // ---- every shingle in town: one InstancedMesh (+ its ink, laptop only)
  const tg = shingleGeo(), tm = new THREE.InstancedMesh(tg, tileMat, tiles.length);
  tiles.forEach((t, i) => { tm.setMatrixAt(i, t.m); tm.setColorAt(i, t.c); });
  tm.castShadow = !lite; tm.receiveShadow = true; tm.computeBoundingSphere(); group.add(tm);
  if (!lite) inkOutline(tm, { px: 1.1, maxWorld: .012 });

  // ---- the meadow: one vertex-coloured grid, warm yellow-green, AO-baked against every building and prop (the contact
  // shadow), fading at its rim into one big disc of the same green that runs out to the haze. No hole anywhere.
  const GX = 44, GZ0 = 19, GZ1 = -17, gs = lite ? .5 : .3, gnx = Math.round(GX / gs), gnz = Math.round((GZ0 - GZ1) / gs);
  const gA = col(0x9fd45a), gB = col(0x88c650), gC = col(0xbfdd68), gEdge = col(0x99cf57);
  const gg = gridGeo(V(-GX / 2, 0, GZ0), V(GX, 0, 0), V(0, 0, GZ1 - GZ0), gnx, gnz);
  { const P = gg.attributes.position, N = new Float32Array(P.count * 3), cc = new Float32Array(P.count * 3), c = new THREE.Color();
    for (let i = 0; i < P.count; i++) N[i * 3 + 1] = 1;
    const ao = bakeAO(P, new THREE.BufferAttribute(N, 3), worldOcc, { rays: lite ? 8 : 14, maxD: 1.6, ground: false, offset: .02 });
    for (let i = 0; i < P.count; i++) {
      const x = P.getX(i), z = P.getZ(i), n = vnoise(x * .3, 0, z * .3, 5), n2 = vnoise(x * 1.5, 0, z * 1.5, 9);
      c.copy(gA).lerp(gB, n2 * .8).lerp(gC, THREE.MathUtils.smoothstep(n, .55, .8) * .55);
      const dB = Math.min(x + GX / 2, GX / 2 - x, GZ0 - z, z - GZ1); c.lerp(gEdge, 1 - THREE.MathUtils.smoothstep(dB, 0, 5));
      c.lerp(AO_TINT, (1 - Math.pow(ao[i], 1.3)) * .8);
      cc.set([c.r, c.g, c.b], i * 3);
    }
    gg.setAttribute('color', new THREE.BufferAttribute(cc, 3)); }
  const groundMat = toonMat(0xffffff, { vertexColors: true, ramp, grain: { amount: .08, scale: 2.4, ramp: .04 } });
  const ground = new THREE.Mesh(gg, groundMat); ground.receiveShadow = true; group.add(ground);
  const outer = new THREE.Mesh(new THREE.CircleGeometry(320, 64).rotateX(-Math.PI / 2), toonMat(0x99cf57, { ramp, grain: { amount: .08, scale: 2.4 } }));
  outer.position.y = -.015; outer.receiveShadow = true; outer.userData.noFit = true; group.add(outer);
  const far = new THREE.Mesh(horizonGeo(lite), toonMat(0xffffff, { vertexColors: true, ramp, grain: false })); far.userData.noFit = true; group.add(far);

  // ---- the lane, its kerbs, and the stepping stones that run into it
  const lane = new THREE.Mesh(laneGeo(), toonMat(0xffffff, { map: cobbleTexture(), ramp, grain: { amount: .05, scale: 2 }, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  lane.position.y = .012; lane.receiveShadow = true; lane.userData.noFit = true; group.add(lane);
  const inLane = (x, z, pad = 0) => Math.abs(z - laneZ(x)) < LANE_HALF + pad;
  const paths = {}; for (const s of stones) (paths[s.path] ||= []).push(s);
  const kept = stones.filter(s => !inLane(s.p.x, s.p.z, .12));
  for (const key in paths) { const ps = paths[key].filter(s => !inLane(s.p.x, s.p.z, .12)); if (ps.length < 2) continue;
    const a = ps[0], b = ps[ps.length - 1], dir = b.p.clone().sub(a.p).setY(0).normalize(); let p = b.p.clone(), guard = 0;
    while (guard++ < 8) { p = p.clone().addScaledVector(dir, .55); if (laneZ(p.x) - LANE_HALF - p.z < .3) break; kept.push({ p, r: b.r, ry: b.ry + .4 * guard }); } }
  const mx = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pp = new THREE.Vector3(), night = new THREE.Color(0xffa64a);
  const sg = outward(chamferGeo(1, .07, 1, .22, 2)), stMat = toonMat(0xffffff, { ramp, grain: { amount: .07, scale: 3 } });
  const kerb = []; for (const side of [-1, 1]) for (let x = -27; x < 27;) { const d = laneDz(x), l = Math.hypot(1, d), o = side * (LANE_HALF + .1);
    kerb.push({ x: x - d / l * o, z: laneZ(x) + o / l, ry: -Math.atan(d) }); x += .5 / l; }
  const st = new THREE.InstancedMesh(sg, stMat, kept.length + kerb.length), sr = rng(5), stc = new THREE.Color();
  kept.forEach((s, i) => { mx.compose(V(s.p.x, .03, s.p.z), q.setFromEuler(_e.set(0, s.ry, 0)), V(s.r * 2 * (.9 + sr() * .25), 1, s.r * 2 * (.8 + sr() * .2)));
    st.setMatrixAt(i, mx); st.setColorAt(i, stc.set(C.stone).offsetHSL(.02, .05, (sr() - .5) * .1)); });
  kerb.forEach((s, i) => { mx.compose(V(s.x, .05, s.z), q.setFromEuler(_e.set(0, s.ry + (sr() - .5) * .06, 0)), V(.46, 1.7, .22));
    st.setMatrixAt(kept.length + i, mx); st.setColorAt(kept.length + i, stc.set(0xcbbd9f).offsetHSL(.01, .03, (sr() - .5) * .12)); });
  st.receiveShadow = true; st.userData.noFit = true; group.add(st); inkOutline(st, { px: 1.4, maxWorld: .02 });

  // ---- grass tufts and flowers, only where nothing else stands
  const homes = [[-4.9, .5, 3.1], [.4, -2.8, 3.9], [.4, .3, 1.4], [4.6, 1.9, 2.1], [-1.15, 1.4, 1.1]];
  const free = (x, z, pad = .2) => !inLane(x, z, .35) && homes.every(([hx, hz, r]) => Math.hypot(x - hx, z - hz) > r + pad)
    && props.every(([px, pz, r]) => Math.hypot(x - px, z - pz) > r + pad) && kept.every(s => Math.hypot(x - s.p.x, z - s.p.z) > .45);
  const fr = rng(19), tuftPts = [];
  for (let i = 0; tuftPts.length < (lite ? 320 : 800) && i < 6000; i++) {
    const x = (fr() - .5) * 30, z = -9 + fr() * 21, near = Math.abs(Math.abs(z - laneZ(x)) - LANE_HALF - .4) < .5;
    if ((near || fr() < .55) && free(x, z, .05)) tuftPts.push([x, z]); }
  const tuftGeo = (() => { const pos = [], colr = [], nrm = [], dark = col(0x4f8a34), tip = col(0xc8dd72), c = new THREE.Color();
    for (let b = 0; b < 7; b++) { const a = b / 7 * Math.PI * 2 + b, lean = .35 + (b % 3) * .15, h = .16 + (b % 4) * .04, w = .025;
      const bx = Math.cos(a) * .02, bz = Math.sin(a) * .02, tx = Math.cos(a) * lean * h, tz = Math.sin(a) * lean * h, px = -Math.sin(a) * w, pz = Math.cos(a) * w;
      for (const [x, y, z, k] of [[bx - px, 0, bz - pz, 0], [bx + px, 0, bz + pz, 0], [tx, h, tz, 1]]) { pos.push(x, y, z); c.copy(dark).lerp(tip, k); colr.push(c.r, c.g, c.b); nrm.push(0, 1, 0); } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3)); return g; })();
  const tufts = new THREE.InstancedMesh(tuftGeo, toonMat(0xffffff, { vertexColors: true, ramp, side: THREE.DoubleSide, grain: false, wind: { amount: .5, from: 0, stiffness: 1.5 } }), tuftPts.length);
  tuftPts.forEach(([x, z], i) => { const s = .8 + fr() * .8; mx.compose(V(x, 0, z), q.setFromEuler(_e.set(0, fr() * 6, 0)), V(s, s * (.8 + fr() * .5), s)); tufts.setMatrixAt(i, mx); });
  tufts.receiveShadow = true; tufts.userData.noFit = true; group.add(tufts);
  // flowers grow in families: a patch picks one colour. Laid by hand by the fence, the bench, the kerb and the tree feet.
  const fcols = [C.red, C.yellow, 0xfff4e0, 0xf08aa0, 0x8f7fe0, 0xf2843a], fpts = [];
  const patches = [[-6.6, 3.3], [-3.2, 3.0], [-2.9, 4.2], [1.6, 3.2], [3.3, 3.8], [6.6, 4.4], [-8.6, 4.4], [-1.0, 7.0], [2.8, 7.1], [6.0, 7.9], [-5.6, 7.9], [-8.2, -.6],
    [8.6, .9], [9.6, 3.0], [-2.6, -5.4], [3.3, -5.1], [6.8, -3.6], [-6.6, -4.5], [-11, 2], [11.5, 5.5], [-9.8, 7.4], [.6, 9.4], [-3.5, 10.2], [4.6, 10.6]];
  patches.forEach(([cx, cz], pi) => { const fam = fcols[pi % fcols.length], n = lite ? 6 : 12;
    for (let i = 0; i < n * 2 && fpts.filter(f => f.pi === pi).length < n; i++) { const a = fr() * 6.28, r = Math.sqrt(fr()) * .75, x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r * .8;
      if (free(x, z, 0)) fpts.push({ x, z, pi, c: fr() < .85 ? fam : fcols[(fr() * fcols.length) | 0] }); } });
  const head = (() => { const parts = []; for (let p = 0; p < 5; p++) { const a = p / 5 * Math.PI * 2; parts.push(clean(new THREE.CircleGeometry(.042, 7).rotateX(-Math.PI / 2).translate(Math.cos(a) * .045, 0, Math.sin(a) * .045))); }
    return mergeGeometries(parts).translate(0, .26, 0); })();
  const eyeStem = mergeGeometries([paint(clean(new THREE.CircleGeometry(.03, 8).rotateX(-Math.PI / 2).translate(0, .265, 0)), 0xf6b52a),
    paint(clean(new THREE.CylinderGeometry(.008, .011, .26, 4).translate(0, .13, 0)), 0x4f8a34), paint(clean(new THREE.ConeGeometry(.03, .1, 3).rotateZ(.9).translate(.04, .08, 0)), 0x5f9e47)]);
  const fMat = toonMat(0xffffff, { ramp, side: THREE.DoubleSide, grain: false, wind: { amount: .4, from: 0, stiffness: 1.3 } });
  const fHeads = new THREE.InstancedMesh(head, fMat, fpts.length), fRest = new THREE.InstancedMesh(eyeStem, toonMat(0xffffff, { vertexColors: true, ramp, side: THREE.DoubleSide, grain: false, wind: { amount: .4, from: 0, stiffness: 1.3 } }), fpts.length);
  fpts.forEach((f, i) => { const s = 1 + fr() * .5; mx.compose(V(f.x, 0, f.z), q.setFromEuler(_e.set(.35 + fr() * .2, fr() * 6, 0, 'YXZ')), V(s, s * (.8 + fr() * .4), s));
    fHeads.setMatrixAt(i, mx); fRest.setMatrixAt(i, mx); fHeads.setColorAt(i, stc.set(f.c)); });
  for (const m of [fHeads, fRest]) { m.userData.noFit = true; m.receiveShadow = true; group.add(m); }

  // ---- characters: a gerbil leaning out of the cottage window, the shopkeeper gerbil, a cat on the school roof, birds
  const peek = gerbil(charMat), keeper = gerbil(charMat, { body: true }), kitty = cat(charMat);
  const at = (o, a) => { o.position.copy(a.p); o.rotation.y = a.ry; group.add(o); return a.p.clone(); };
  const peekY = at(peek, anchors.peek[0]).y, keeperY = at(keeper, { p: anchors.keeper[0].p.clone().setY(1.38), ry: anchors.keeper[0].ry }).y;
  at(kitty, { p: V(.4 - 1.95, 4.86, -2.8 + .05), ry: .03 + .25 });
  const birds = [bird(charMat, C.blue), bird(charMat, 0xe8564a)]; birds.forEach(b => group.add(b));

  // ---- the bell, swinging a little in the wind; a pennant on the tower; chimney smoke; night lanterns
  const w = {};
  const bell = new THREE.Group(); bell.position.copy(bellAt); group.add(bell);
  const bm = new THREE.Mesh(bellGeo(), toonMat(C.brass, { ramp, grain: false })); bm.castShadow = true; bell.add(bm); inkOutline(bm, { px: 1.6 });
  const clapper = new THREE.Mesh(new THREE.SphereGeometry(.035, 8, 6), toonMat(C.ink)); clapper.position.y = -.3; bell.add(clapper);
  const pen = new THREE.Shape(); pen.moveTo(0, 0); pen.lineTo(.55, .1); pen.lineTo(0, .22); pen.closePath();
  const flag = new THREE.Mesh(new THREE.ExtrudeGeometry(pen, { depth: .015, bevelEnabled: false }).translate(0, -.11, 0), toonMat(C.red, { ramp, grain: false }));
  flag.position.copy(flagAt); flag.castShadow = true; group.add(flag); inkOutline(flag, { px: 1.6 });
  const NS = lite ? 5 : 8, smoke = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, lite ? 1 : 2), toonMat(0xf1e6da, { ramp, grain: false }), NS);
  smoke.frustumCulled = false; smoke.userData.noFit = true; group.add(smoke); inkOutline(smoke, { px: 1.4, maxWorld: .03 });
  const lights = lite ? [] : lanterns.map(p => { const l = new THREE.PointLight(0xffb060, 0, 7, 1.6); l.position.copy(p); group.add(l); return l; });

  let bellKick = 0;
  function update(dt, t) {
    windAt(bellAt, t, w); bellKick = Math.max(0, bellKick - dt * .5);
    bell.rotation.z = Math.sin(t * 1.7) * (.05 + bellKick * .5) + w.x * .06; bell.rotation.x = w.z * .06;
    windAt(flagAt, t, w); flag.rotation.y = Math.atan2(-w.z, w.x) + w.flutter * .12; flag.rotation.x = w.flutter * .08;
    for (let i = 0; i < NS; i++) {   // the smoke drifts downwind as it rises and leans further the higher it gets
      const p = ((t * .16 + i / NS) % 1); windAt(smokeAt, t - p * 3, w);
      pp.copy(smokeAt).add(sc.set((w.x * 1.6 + .5) * p * p * 2.2 + Math.sin(i * 3.1 + t * .7) * .12 * p, p * 2.0, (w.z * 1.6 - .2) * p * p * 2.2 + Math.cos(i * 2.3 + t * .6) * .1 * p));
      const s = (.06 + p * .3) * (.75 + .5 * ((i * .618) % 1)) * THREE.MathUtils.smoothstep(p, 0, .12) * (1 - THREE.MathUtils.smoothstep(p, .75, 1));
      mx.compose(pp, q.setFromEuler(_e.set(i, i * 2, 0)), sc.set(s, s * .85, s)); smoke.setMatrixAt(i, mx);
    }
    smoke.instanceMatrix.needsUpdate = true;
    // the window gerbil ducks down and pops back up; the shopkeeper sways; the cat's tail swishes; the birds circle
    const ph = (t % 6) / 6, up = THREE.MathUtils.smoothstep(ph, .05, .15) * (1 - THREE.MathUtils.smoothstep(ph, .78, .9));
    peek.position.y = peekY - .2 + up * .2; peek.rotation.z = Math.sin(t * 2.2) * .08 * up;
    keeper.rotation.z = Math.sin(t * 1.6) * .06; keeper.position.y = keeperY + Math.abs(Math.sin(t * 3.2)) * .025;
    kitty.userData.tail.rotation.z = Math.sin(t * 1.3) * .35; kitty.userData.tail.rotation.y = Math.sin(t * .9) * .2;
    birds.forEach((b, i) => { const a = t * (.45 + i * .12) + i * 2.6, R = 3.4 + i * 1.3;
      b.position.set(.4 + Math.cos(a) * R, 7.2 + i * .8 + Math.sin(t * 1.1 + i) * .3, -2.8 + Math.sin(a) * R); b.rotation.set(0, -a, Math.sin(t + i) * .15);
      b.userData.wings.forEach((wg, j) => { wg.rotation.z = (j ? -1 : 1) * Math.sin(t * 11 + i * 2) * .7; }); });
    for (const bd of buildings) { if (bd.rim.visible) { const g = .5 + .5 * Math.sin(t * 4); bd.mat.emissive.setRGB(.1 + .08 * g, .065 + .05 * g, .01); bd.rim.scale.setScalar(1 + .03 * g);
        bd.star.rotation.y = t * 1.6; bd.star.position.y = bd.starY + Math.sin(t * 3) * .15; }
      if (bd.hop < 0) { bd.root.scale.set(1, 1, 1); continue; } bd.hop += dt;
      const k = Math.exp(-bd.hop * 4) * Math.sin(bd.hop * 18); bd.root.scale.set(1 - k * .05, 1 + k * .08, 1 - k * .05); if (bd.hop > 1.6) bd.hop = -1; }
    const isNight = stage.mood === 'night';
    glassMat.emissive.copy(isNight ? night : _black).multiplyScalar(isNight ? .9 : 0);
    litMat.emissiveIntensity = isNight ? 1.3 : .5;
    for (const l of lights) l.intensity = isNight ? 4 : 0;
  }
  update(0, 0);

  // ---- taps: pick(raycaster) -> the building under the ray or null; select(name) shows the gold rim and hops it
  const hits = buildings.map(b => b.hit);
  function pick(ray) { group.updateMatrixWorld(true); const h = ray.intersectObjects(hits, false)[0]; return h ? h.object.userData.building : null; }
  function select(name) {
    for (const b of buildings) { b.rim.visible = b.star.visible = b.name === name; if (b.name === name) b.hop = 0; else b.mat.emissive.setRGB(0, 0, 0); }
    if (name === 'school') bellKick = 1;
  }

  let tris = 0; group.traverse(o => { if (o.isMesh && o.visible) tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3 * (o.isInstancedMesh ? o.count : 1); });
  const stats = { buildMs: Math.round(performance.now() - t0), aoMs: Math.round(aoMs), tiles: tiles.length, tris: Math.round(tris), tufts: tuftPts.length, flowers: fpts.length, lite };
  focus.town = { target: [0, 1.6, 0] };
  return { group, update, focus, stats, ground, pick, select };
}
const _black = new THREE.Color(0);
