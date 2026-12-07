// town.js: the storybook town square, ported from the lookbook (web/lookbook/buildings.js and water.js, ours, CC0) for
// hub.js. CC0: every line written for this game.
//
// WHAT IS HERE
//   The building kit (Kit): parts placed through a matrix stack, then finish() bakes ray-cast vertex AO, a hand-built
//     wobble and normals, and hands back merged solid / glass / lit geometries plus shingle instances. buildings.js's
//     kit, unchanged in spirit; the buildings are written for the hub's footprints (the stalls' 3 m foundations, the
//     school's 5.2 x 4.2, the separate bell tower) in stallKit, houseKit, schoolKit and towerKit.
//   Lettering: signTexture / signCard (Fredoka, cream with a fat ink outline on a coloured board, an icon on the left so
//     a child who can't read yet knows the place by its picture: brick, book, car, house, eye, coin).
//   The fountain (buildFountain): water.js's analytic pools, flowing jet and spouts, GPU droplets, splash rings, mist
//     with a rainbow, sparkles; its stone in lathes. Everything sized to the hub's basin (centre at the hub's FOUNTAIN).
//   The square's cobbles (plazaMaterial): ground.js's Voronoi stones in a radially stretched grid on the hub's rounded
//     rectangle, mortar, a little ink on the big stones, a bevel that tilts the normal, stones gone toward a ragged edge.
//   Paths (pathMaterial) and their stepping stones; the life: a cat, birds, bunting.
//
// LITE (look.js's lite: touch, or ?lite=1): coarser walls, fewer AO rays, simpler shingles, no shingle ink, cheaper water
//   (W_CHEAP), fewer droplets, a 3x3 Voronoi pass with no bevel on the cobbles.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { U, GLSL_COMMON, patchMaterial, toonMat, toonRamp, inkOutline, PAL, lite } from './look.js';

export const LITE = lite;
const CHEAP = lite;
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
export const C = {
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
export const V = (x, y, z) => new THREE.Vector3(x, y, z);
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(1, 1, 1);
export function T(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, order = 'XYZ') {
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
  if (moreIcon(g, icon, cx, cy, s, css)) return;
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
export function signTexture(text, { fg = C.cream, bg = C.red, icon = null, w = 768, h = 220 } = {}) {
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
export function signCard(text, w, h, opts) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), toonMat(0xffffff, { map: signTexture(text, { h: Math.round(768 * h / w), ...opts }), grain: { amount: .03 } }));
  m.castShadow = false; m.receiveShadow = true; return m;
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
const AWN_RED = 0xc8432c;   // the lookbook's warmer red, a shade darker: the low sun lifts it toward #d8402a without clipping
function awningMesh(a, colors = [AWN_RED, C.cream], mat) {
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
  outgoingLight = mix(outgoingLight, mix(uWShallow, uWFoam, .5) * (.7 + .3 * uSunColor), rim * .6) + diffuseColor.rgb * (.1 + uBright * .15);
  outgoingLight = min(outgoingLight, vec3(.9)); }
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
  const own = { uG: { value: F.g }, uFloor: { value: floorY }, uAmb: { value: new THREE.Color(.62, .58, .54) } };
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
  vec3 c = mix(mix(uWShallow, uWFoam, .45), uWFoam, hi * .7) * (uAmb * (.95 - .6 * uStars) + uSunColor * .28) + uWShallow * .08;
  c = min(c, vec3(.86));                                         // never pure white: no hot flecks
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
  gl_FragColor = vec4(mix(vec3(1., .95, .8), uSunColor, .3) * min(s, 1.) * vTw * .55, 1.); }` });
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

// ===============================================================================================================
// THE HUB'S TOWN. Everything below is written for hub.js's layout (its comments hold the world frame).

// More icons for the signs (a child who can't read yet still knows the place by its picture).
function moreIcon(g, icon, cx, cy, s, css) {
  const rr = (x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); g.fill(); g.stroke(); };
  const disc = (x, y, r) => { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); g.stroke(); };
  g.lineJoin = 'round'; g.lineWidth = s * .07; g.strokeStyle = css(C.ink);
  if (icon === 'car') {                          // a little toy car, side on: body, cabin, two wheels
    g.fillStyle = css(C.yellow); rr(cx - s * .46, cy - s * .08, s * .92, s * .3, s * .1);
    g.fillStyle = css(C.yellow); g.beginPath(); g.moveTo(cx - s * .24, cy - s * .08); g.lineTo(cx - s * .14, cy - s * .32); g.lineTo(cx + s * .16, cy - s * .32); g.lineTo(cx + s * .28, cy - s * .08); g.closePath(); g.fill(); g.stroke();
    g.fillStyle = css(0xbfe6f7); rr(cx - s * .1, cy - s * .27, s * .2, s * .15, s * .03);
    g.fillStyle = css(0x3b3b40); disc(cx - s * .26, cy + s * .24, s * .12); disc(cx + s * .26, cy + s * .24, s * .12);
    g.fillStyle = css(0xd8d8d8); g.beginPath(); g.arc(cx - s * .26, cy + s * .24, s * .045, 0, 7); g.arc(cx + s * .26, cy + s * .24, s * .045, 0, 7); g.fill();
    return true;
  }
  if (icon === 'house') {                        // a house with a red roof and a green door
    g.fillStyle = css(C.cream); rr(cx - s * .3, cy - s * .08, s * .6, s * .44, s * .03);
    g.fillStyle = css(C.red); g.beginPath(); g.moveTo(cx - s * .42, cy - s * .06); g.lineTo(cx, cy - s * .42); g.lineTo(cx + s * .42, cy - s * .06); g.closePath(); g.fill(); g.stroke();
    g.fillStyle = css(C.doorGreen); rr(cx - s * .08, cy + s * .1, s * .16, s * .26, s * .03);
    return true;
  }
  if (icon === 'eye') {                          // an eye: look out over the valley
    g.fillStyle = css(0xffffff); g.beginPath(); g.moveTo(cx - s * .44, cy); g.quadraticCurveTo(cx, cy - s * .42, cx + s * .44, cy); g.quadraticCurveTo(cx, cy + s * .42, cx - s * .44, cy); g.closePath(); g.fill(); g.stroke();
    g.fillStyle = css(C.blue); disc(cx, cy, s * .15); g.fillStyle = css(C.ink); g.beginPath(); g.arc(cx, cy, s * .07, 0, 7); g.fill();
    return true;
  }
  if (icon === 'coin') {                         // a gold coin with a star
    g.fillStyle = css(C.yellow); disc(cx, cy, s * .38); g.fillStyle = css(0xfff2c4); g.beginPath();
    for (let k = 0; k < 10; k++) { const a = k / 10 * Math.PI * 2 - Math.PI / 2, r = k % 2 ? s * .09 : s * .22; g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); }
    g.closePath(); g.fill(); g.lineWidth = s * .04; g.stroke();
    return true;
  }
  if (icon === 'road') {                         // an arrow up a road
    g.fillStyle = css(C.sand); g.beginPath(); g.moveTo(cx - s * .38, cy + s * .4); g.lineTo(cx - s * .1, cy - s * .4); g.lineTo(cx + s * .1, cy - s * .4); g.lineTo(cx + s * .38, cy + s * .4); g.closePath(); g.fill(); g.stroke();
    g.fillStyle = css(C.yellow); g.beginPath(); g.moveTo(cx, cy - s * .3); g.lineTo(cx + s * .16, cy - s * .06); g.lineTo(cx + s * .06, cy - s * .06); g.lineTo(cx + s * .06, cy + s * .24); g.lineTo(cx - s * .06, cy + s * .24); g.lineTo(cx - s * .06, cy - s * .06); g.lineTo(cx - s * .16, cy - s * .06); g.closePath(); g.fill(); g.lineWidth = s * .035; g.stroke();
    return true;
  }
  return false;
}

// The town's materials: one warm toon ramp for everything built (buildings.js's), made once.
let _mats = null;
export function townMats() {
  if (_mats) return _mats;
  const ramp = toonRamp({ levels: [.42, .72, 1], edges: [.42, .6], soft: .03 });
  const wind = { amount: .09, from: 0, stiffness: 1.4 };
  _mats = {
    ramp, wind,
    solid: toonMat(0xffffff, { vertexColors: true, ramp, grain: { amount: .06, scale: 1.8 } }),
    glass: toonMat(0xffffff, { vertexColors: true, ramp, grain: false }),
    lit: toonMat(0xffffff, { vertexColors: true, ramp, grain: false, emissive: 0xff9a3c, emissiveIntensity: .5 }),
    tile: toonMat(0xffffff, { ramp, grain: { amount: .05, scale: 2.2, ramp: .05 } }),
    awning: toonMat(0xffffff, { vertexColors: true, ramp, wind, side: THREE.DoubleSide, grain: { amount: .05 } }),
    char: toonMat(0xffffff, { vertexColors: true, ramp, grain: false }),
  };
  return _mats;
}

// ---------------------------------------------------------------------------------------------------------------
// THE STALLS. 'lego' and 'cars': buildings.js's open stall (a plank deck on stone footings, plank walls, a counter, a
// shingled gable, a striped awning, a sign on the gable). Local space: front = +z, ground y 0; fits a 3 m foundation.
export function stallKit(kind = 'lego') {
  const cars = kind === 'cars';
  const k = new Kit({ seed: cars ? 17 : 11, wob: .018, lean: cars ? [-.005, .004] : [.006, -.004], name: kind });
  const W = 2.8, D = 1.8, Hf = 2.4, Hb = 2.4, F = .18;
  for (const [x, z] of [[-1.25, .75], [1.25, .75], [-1.25, -.75], [1.25, -.75], [0, .75], [0, -.75]]) k.chamferBox(.32, F, .32, .05, x, F / 2, z, C.stoneWarm, { occ: true });
  for (let i = 0; i < 9; i++) { const c = new THREE.Color(C.wood).offsetHSL(0, 0, k.jit(.04)).getHex(); k.box(W + .2, .05, (D + .3) / 9 - .012, k.jit(.02), F + .025, -D / 2 - .15 + (i + .5) * (D + .3) / 9, c, { occ: i === 4 }); }
  k.occ.push(obb(T(0, F / 2, 0), W / 2 + .1, F / 2, D / 2 + .15, 1.1));
  const wallC = cars ? 0x9fb7c9 : C.wood;
  k.onFace('back', W, D, () => { for (let i = 0; i < 12; i++) { const c = new THREE.Color(wallC).offsetHSL(0, 0, k.jit(.05)).multiplyScalar(.92).getHex(); k.box(W / 12 - .01, Hb - F, .05, -W / 2 + (i + .5) * W / 12, F + (Hb - F) / 2, -.025, c); } });
  k.occ.push(obb(T(0, (Hb + F) / 2, -D / 2 + .03), W / 2, (Hb - F) / 2, .05, 1.1));
  k.box(W - .06, Hb - F - .02, .03, 0, F + (Hb - F) / 2, -D / 2 + .065, C.timber);
  for (const sx of [-1, 1]) k.box(.03, .98, D - .06, sx * (W / 2 - .065), F + .5, 0, C.timber);
  for (const sx of [-1, 1]) k.onFace(sx > 0 ? 'right' : 'left', W, D, () => {
    for (let i = 0; i < 6; i++) { const c = new THREE.Color(wallC).offsetHSL(0, 0, k.jit(.05)).getHex(); k.box(D / 6 - .01, 1.0, .045, -D / 2 + (i + .5) * D / 6, F + .5, -.022, c); }
    k.box(D + .06, .08, .1, 0, F + 1.02, -.02, C.timber); });
  for (const [x, z, h] of [[-W / 2, D / 2, Hf], [W / 2, D / 2, Hf], [-W / 2, -D / 2, Hb], [W / 2, -D / 2, Hb]]) k.chamferBox(.15, h - F, .15, .035, x, F + (h - F) / 2, z, C.timber, { occ: true });
  // the counter
  k.box(W - .1, .95, .5, 0, F + .475, D / 2 - .3, C.wood, { occ: true });
  k.onFace('front', W, D, () => {
    k.box(W - .2, .7, .04, 0, F + .45, -.03, cars ? C.blue : C.yellow);
    for (const x of [-.9, 0, .9]) k.box(.08, .82, .06, x, F + .46, -.01, C.timber);
    k.box(W + .02, .07, .62, 0, F + .99, -.28, C.cream);
  });
  if (!cars) {
    // toy bricks on the counter, on the shelves, and a stack beside it
    const bricks = [[-.95, .3, 4, 2, C.red, .1], [-.55, .2, 2, 2, C.blue, -.3], [-.75, .25, 2, 2, C.yellow, .2, 1], [.35, .3, 4, 2, 0x4f9440, -.15], [.8, .22, 2, 2, C.red, .4], [.45, .32, 2, 2, C.yellow, .05, 1], [.05, .25, 1, 2, C.blue, .6]];
    for (const [x, z, a, b, c, ry, lvl = 0] of bricks) k.add(brickGeo(a, b, .1), c, T(x, F + 1.025 + lvl * .12, D / 2 - .55 + z, 0, ry, 0));
    for (let i = 0; i < 3; i++) k.add(brickGeo(4, 2, .14), [C.red, C.yellow, C.blue][i], T(1.62 + k.jit(.02), F + i * .17, 1.0 + k.jit(.02), 0, .3 + k.jit(.15), 0));
    for (const y of [1.45, 1.9]) { k.box(W - .3, .05, .3, 0, F + y, -D / 2 + .2, C.cream);
      for (let i = 0; i < 6; i++) k.add(brickGeo(2, 2, .08), [C.red, C.yellow, C.blue, 0x4f9440, C.red, C.blue][(i + y * 10) % 6 | 0], T(-1.05 + i * .42, F + y + .025, -D / 2 + .22, 0, k.jit(.3), 0)); }
  } else {
    // toy cars on the counter and the shelves, a stack of tyres beside it
    const car = (x, y, z, s, c, ry) => k.at(T(x, y, z, 0, ry, 0), () => {
      k.box(.34 * s, .1 * s, .17 * s, 0, .09 * s, 0, c); k.box(.18 * s, .08 * s, .15 * s, -.02 * s, .18 * s, 0, new THREE.Color(c).offsetHSL(0, 0, .08).getHex());
      for (const [wx, wz] of [[-.11, .09], [.11, .09], [-.11, -.09], [.11, -.09]]) k.cyl(.045 * s, .045 * s, .04 * s, wx * s, .045 * s, wz * s, 0x3b3b40, { rx: Math.PI / 2, seg: 8 }); });
    for (const [x, z, c, ry] of [[-.9, .3, C.red, .2], [-.35, .25, C.yellow, -.4], [.3, .3, 0x4f9440, .5], [.85, .22, C.blue, -.1]]) car(x, F + 1.025, D / 2 - .55 + z, 1, c, ry);
    for (const y of [1.45, 1.9]) { k.box(W - .3, .05, .3, 0, F + y, -D / 2 + .2, C.cream);
      for (let i = 0; i < 5; i++) car(-1.0 + i * .5, F + y + .025, -D / 2 + .22, .8, [C.red, C.yellow, C.blue, 0x4f9440, C.red][(i + (y > 1.6 ? 2 : 0)) % 5], k.jit(.3)); }
    for (let i = 0; i < 3; i++) k.add(new THREE.TorusGeometry(.17, .075, LITE ? 6 : 8, LITE ? 10 : 16), 0x3b3b40, T(1.62, F + .075 + i * .15, 1.02, Math.PI / 2, 0, 0));
    k.cyl(.07, .07, .2, 1.62, F + .48, 1.02, 0xd8d8d8, { seg: 8 });
  }
  k.gableRoof({ W, D: D + .1, eaveY: Hf + .1, rise: .75, overX: .25, overZ: .25, tile: cars ? C.red : C.blue, gable: cars ? C.cream : C.yellow, barge: C.cream, sag: .035 });
  k.onFace('front', W, D, () => { k.box(2.3, .66, .06, 0, Hf + .56, .17, C.timber); for (const s of [-1, 1]) k.box(.07, .5, .07, s * .85, Hf + .22, .12, C.timber); });
  const sign = signCard(cars ? 'Car store' : 'Lego store', 2.2, .56, cars ? { bg: C.blue, fg: C.cream, icon: 'car' } : { bg: C.yellow, fg: C.red, icon: 'brick' });
  sign.position.set(0, Hf + .56, D / 2 + .17 + .035);
  return { kit: k, extras: [sign], awning: { y: Hf - .02, z: D / 2 + .1, w: W + .14, L: .72, droop: .3, colors: cars ? [0x3f78c8, 0xf3e6c8] : [AWN_RED, 0xf3e6c8] } };
}

// THE HOUSE WITH STAIRS: buildings.js's cottage (a stone ground floor, a jettied timber-framed upper storey, a steep
// terracotta roof, a chimney), sized to the stall's 3 m foundation, with an outside stair up its right (+x) side to an
// upper door. Local space: front = +z.
export function houseKit() {
  const k = new Kit({ seed: 23, wob: .024, lean: [-.007, .004], name: 'house' });
  const W = 2.9, D = 2.5, H1 = 1.45, J = .12, H2 = 1.3, F = .2;
  const W2 = W + J * 2, D2 = D + J * 2, y2 = F + H1 + .12, wU = W2 - .06, dU = D2 - .06;
  k.chamferBox(W + .14, F, D + .14, .16, 0, F / 2, 0, C.stoneDark, { occ: true });
  k.chamferBox(W, H1, D, .18, 0, F + H1 / 2, 0, C.stoneHouse, { occ: true });
  for (const face of ['front', 'right', 'left']) k.onFace(face, W, D, () => {
    for (let i = 0; i < 10; i++) { const x = k.jit((face === 'front' ? W : D) / 2 - .35), y = F + .15 + k.r() * (H1 - .3);
      if (face === 'front' && (Math.abs(x + .7) < .5 || (Math.abs(x - .75) < .5 && y > .5))) continue;
      if (face !== 'front' && Math.abs(x) < .45 && y > .5) continue;
      k.box(.22 + k.r() * .16, .11 + k.r() * .05, .03, x, y, .012, new THREE.Color(C.stoneHouse).offsetHSL(k.jit(.02), 0, k.jit(.07)).getHex()); }
  });
  k.box(W2 + .04, .12, D2 + .04, 0, F + H1 + .06, 0, C.timber, { occ: true });
  for (let i = 0; i < 7; i++) k.box(.08, .08, J + .05, -W / 2 + .15 + i * (W - .3) / 6, F + H1 - .04, D / 2 + J / 2, C.timber);
  k.box(wU, H2, dU, 0, y2 + H2 / 2, 0, C.plaster, { occ: true });
  k.onFace('front', wU, dU, () => {
    const w = wU, t1 = y2 + H2;
    k.timber(w, y2, t1, [-w / 2 + .05, -.3, 0, .3, w / 2 - .05], [[-.26, y2 + .1, -.05, t1 - .1], [.26, y2 + .1, .05, t1 - .1], [-.05, y2 + .1, -.26, t1 - .1], [.05, y2 + .1, .26, t1 - .1]], C.timber, .085);
    for (const s of [-1, 1]) k.box(1.1, .07, .05, s * .95, y2 + .25, .025, C.timber);
    k.window(-.95, y2 + .38, .5, .62, { shutters: C.shutter, flowers: true });
    k.window(.95, y2 + .38, .5, .62, { shutters: C.shutter, flowers: true });
    k.anchors.peek = [V(.95, y2 + .38, .12 + J).applyMatrix4(k.M)];
  });
  // the stair side: a door on the upper storey at the back, timber framing round it
  k.onFace('right', wU, dU, () => {
    const w = dU; k.timber(w, y2, y2 + H2, [-w / 2 + .05, .25, w / 2 - .05], [[-w / 2 + .1, y2 + .1, -.2, y2 + H2 - .12]], C.timber, .085);
    k.window(-.45, y2 + .42, .45, .55, { muntins: [1, 1] });
    k.door(.78, .52, 1.05, { color: C.doorGreen, casing: C.timber, y: y2 - .02, step: null });
  });
  for (const f of ['left', 'back']) k.onFace(f, wU, dU, () => { const w = f === 'left' ? dU : wU; k.timber(w, y2, y2 + H2, [-w / 2 + .05, 0, w / 2 - .05], [[-w / 2 + .1, y2 + .1, -.1, y2 + H2 - .1]], C.timber, .085); k.window(w * .25, y2 + .45, .42, .52); });
  k.onFace('front', W, D, () => {
    k.door(-.7, .62, 1.3, { color: C.doorGreen, casing: C.timber, hood: C.terracotta, y: F, lantern: true, step: C.stoneDark });
    k.window(.75, F + .6, .6, .62, { frame: C.cream, muntins: [1, 1], flowers: true, lit: true });
    k.box(.58, .02, .25, -.7, F + .13, .17, C.cream); k.box(.48, .026, .18, -.7, F + .133, .17, C.red);
    const bw = W - .1, n = 9, sagB = .16;      // bunting under the jetty
    for (let i = 0; i < n; i++) { const u0 = i / n, u1 = (i + 1) / n, um = (u0 + u1) / 2, yy = u => F + H1 - .22 - sagB * 4 * u * (1 - u);
      const xa = -bw / 2 + u0 * bw + .02, xb = -bw / 2 + u1 * bw - .02, xm = -bw / 2 + um * bw;
      k.tri(V(xb, yy(u1), .17), V(xa, yy(u0), .17), V(xm, yy(um) - .22, .2), [C.red, C.yellow, 0x4f9be8][i % 3]); }
  });
  k.onFace('right', W, D, () => k.window(.1, F + .65, .5, .58, { frame: C.cream, shutters: C.shutter }));
  k.onFace('left', W, D, () => k.window(0, F + .65, .46, .55, { frame: C.cream }));
  const eave = y2 + H2;
  k.gableRoof({ W: wU, D: dU, eaveY: eave, rise: 1.3, overX: .26, overZ: .3, tile: C.terracotta, gable: C.plaster, barge: C.cream, sag: .05 });
  k.onFace('left', wU, dU, () => {
    k.add(new THREE.CircleGeometry(.19, LITE ? 10 : 18), 0x3a5a7a, T(0, eave + .48, .03), { glass: true });
    k.add(new THREE.TorusGeometry(.21, .04, 6, LITE ? 12 : 20), C.cream, T(0, eave + .48, .04));
    k.box(.4, .03, .03, 0, eave + .48, .05, C.cream); k.box(.03, .4, .03, 0, eave + .48, .05, C.cream);
  });
  const cx = -.8, cz = -.45, ch0 = eave + .25, ch1 = eave + 1.3 + .5;
  k.at(T(cx, 0, cz, 0, 0, .025), () => {
    k.chamferBox(.42, ch1 - ch0, .38, .06, 0, (ch0 + ch1) / 2, 0, C.stoneWarm, { occ: true });
    k.box(.52, .08, .48, 0, ch1 + .04, 0, C.stoneDark);
    k.cyl(.06, .07, .2, -.08, ch1 + .18, 0, C.terracotta); k.cyl(.055, .065, .15, .1, ch1 + .15, .02, C.terracotta);
    k.anchors.smoke = [V(-.08, ch1 + .3, 0).applyMatrix4(k.M)];
  });
  // the outside stair: a landing at the upper door, eight steps down toward the front, stringers, posts and a rail
  const sx0 = W2 / 2 + .02, sw = .48, sxc = sx0 + sw / 2, landZ0 = -1.2, landZ1 = -.55, N = 8, rise = (y2 - .02) / N, run = .235;
  k.box(sw, .08, landZ1 - landZ0, sxc, y2 - .06, (landZ0 + landZ1) / 2, C.wood, { occ: true });
  for (const z of [landZ0 + .05, landZ1 - .05]) k.box(.08, y2 - .1, .08, sxc + sw / 2 - .05, (y2 - .1) / 2, z, C.timber);
  for (let i = 1; i <= N; i++) { const y = y2 - .02 - i * rise, z = landZ1 + (i - .5) * run; if (y < .02) break;
    k.box(sw - .04, .06, run + .02, sxc, y - .03 + .03, z, new THREE.Color(C.wood).offsetHSL(0, 0, k.jit(.04)).getHex()); }
  { const L = Math.hypot(N * run, y2), a = Math.atan2(y2, N * run), zm = landZ1 + N * run / 2, ym = y2 / 2 - .08;
    for (const s of [-1, 1]) k.box(.05, .14, L, sxc + s * (sw / 2 - .02), ym, zm, C.timber, { rx: a });
    k.box(.045, .045, L + .1, sxc + sw / 2 - .02, ym + .78, zm, C.cream, { rx: a });
    for (let i = 0; i <= 4; i++) { const z = landZ1 + i * N * run / 4, y = y2 - (z - landZ1) / run * rise; k.box(.035, .78, .035, sxc + sw / 2 - .02, y + .39 - .04, z, C.cream); }
    k.box(.045, .045, landZ1 - landZ0, sxc + sw / 2 - .02, y2 + .74, (landZ0 + landZ1) / 2, C.cream);
    k.box(.035, .78, .035, sxc + sw / 2 - .02, y2 + .35, landZ0 + .03, C.cream); }
  k.bush(-W / 2 - .12, D / 2 + .1, .3, LITE ? 3 : 4);
  return { kit: k, extras: [] };
}

// THE SCHOOL: buildings.js's red clapboard school (frieze, water table and corner boards in white, tall windows with
// muntins, double doors under a gabled porch on two posts, a slate roof, round vents in the gables). The bell tower is
// the hub's own (towerKit). The window glass is the school's shared thing, so it comes back separately (litKey 'school').
// Local space: front = +z. W x D = the hub's SCHOOL_W x SCHOOL_D.
export function schoolKit({ W = 5.2, D = 4.2, H = 2.9 } = {}) {
  const k = new Kit({ seed: 37, wob: .02, lean: [.003, 0], name: 'school' });
  const F = .3;
  k.chamferBox(W + .3, F, D + .3, .12, 0, F / 2, 0, C.stone, { occ: true });
  k.box(W - .04, H, D - .04, 0, F + H / 2, 0, C.schoolRed, { occ: true });
  for (const [face, w] of [['front', W], ['back', W], ['right', D], ['left', D]]) k.onFace(face, W, D, () => {
    k.clapWall(w - .02, F + .02, F + H - .2, C.schoolRed);
    k.box(w + .06, .2, .06, 0, F + H - .1, .04, C.white);
    k.box(w + .08, .1, .06, 0, F + .07, .05, C.white);
    for (const s of [-1, 1]) k.box(.16, H, .08, s * (w / 2 - .02), F + H / 2, .02, C.white);
  });
  k.onFace('front', W, D, () => {
    k.at(T(0, 0, .045), () => k.door(0, 1.2, 2.0, { color: C.door, casing: C.white, y: F, step: null, double: true }));
    for (const x of [-1.75, 1.75]) k.at(T(0, 0, .045), () => k.window(x, F + .85, .8, 1.4, { frame: C.white, muntins: [1, 2], lit: true }));
    k.box(1.9, F, 1.05, 0, F / 2, .525, C.stone, { occ: true });
    k.box(1.6, .21, .3, 0, .105, 1.2, C.stone, { occ: true }); k.box(1.8, .1, .3, 0, .05, 1.5, C.stone, { occ: true });
  });
  // the west wall faces the camera (it looks up the road): two windows, and room under the eave for the big sign
  k.onFace('left', W, D, () => { for (const x of [-.95, .95]) k.at(T(0, 0, .045), () => k.window(x, F + .8, .75, 1.25, { frame: C.white, muntins: [1, 2], lit: true })); });
  k.onFace('right', W, D, () => { for (const x of [-.85, .85]) k.at(T(0, 0, .045), () => k.window(x, F + .85, .8, 1.4, { frame: C.white, muntins: [1, 2], lit: true })); });
  k.onFace('back', W, D, () => { for (const x of [-1.8, 0, 1.8]) k.at(T(0, 0, .045), () => k.window(x, F + .85, .8, 1.4, { frame: C.white, muntins: [1, 2], lit: true })); });
  const pz = D / 2 + .9, ph = F + 2.35;
  for (const s of [-1, 1]) { k.chamferBox(.14, ph - F, .14, .03, s * .82, F + (ph - F) / 2, pz, C.white, { occ: true }); k.box(.22, .06, .22, s * .82, ph, pz, C.white); }
  k.box(1.9, .14, .12, 0, ph + .05, pz, C.white);
  k.box(1.45, .36, .05, 0, ph - .17, pz + .05, C.timber);
  k.at(T(0, 0, D / 2 + .5, 0, Math.PI / 2, 0), () => k.gableRoof({ W: 1.0, D: 1.85, eaveY: ph + .1, rise: .6, overX: .22, overZ: .14, tile: C.slate, gable: C.white, barge: C.white, sag: 0 }));
  const eave = F + H;
  const r = k.gableRoof({ W, D, eaveY: eave, rise: 1.55, overX: .3, overZ: .38, tile: C.slate, gable: C.schoolRed, barge: C.white, sag: .05 });
  for (const f of ['right', 'left']) k.onFace(f, W, D, () => {
    k.add(new THREE.CircleGeometry(.22, LITE ? 10 : 18), 0x3a5a7a, T(0, eave + .6, .03), { glass: true });
    k.add(new THREE.TorusGeometry(.24, .045, 6, LITE ? 12 : 20), C.white, T(0, eave + .6, .045));
  });
  // the facts board: a notice board on two posts under a little shingled gable, right of the porch, turned toward the street
  const bx = 1.75, bz = D / 2 + 1.25, bry = -.4, by0 = .5, bh = .78, bwid = 1.2;
  k.at(T(bx, 0, bz, 0, bry, 0), () => {
    for (const s of [-1, 1]) k.chamferBox(.1, by0 + bh + .12, .1, .025, s * (bwid / 2 - .08), (by0 + bh + .12) / 2, 0, C.white, { occ: true });
    k.box(bwid + .1, bh + .1, .07, 0, by0 + bh / 2, .02, C.timber);
    k.gableRoof({ W: bwid + .1, D: .3, eaveY: by0 + bh + .1, rise: .16, overX: .08, overZ: .08, tile: C.slate, gable: C.white, barge: C.white, sag: 0 });
  });
  const board = signCard('Facts', bwid - .08, bh - .08, { bg: 0x2f6b46, fg: C.cream, icon: 'book' });
  board.position.set(bx + Math.sin(bry) * .065, by0 + bh / 2, bz + Math.cos(bry) * .065); board.rotation.y = bry;
  const sign = signCard('School', 1.36, .32, { bg: C.blue, fg: C.cream, icon: 'book' }); sign.position.set(0, ph - .17, pz + .05 + .03);
  // the big name sign on the west wall, under the eave, read face-on by the camera looking up the road
  const big = signCard('Gerbil Valley School', 3.4, .46, { bg: C.blue, fg: C.cream, icon: 'book' }); big.position.set(-W / 2 - .125, F + H - .42, 0); big.rotation.y = -Math.PI / 2;
  k.onFace('left', W, D, () => k.box(3.5, .54, .05, 0, F + H - .42, .07, C.timber));
  k.bush(-1.35, D / 2 + .5, .36, LITE ? 3 : 5); k.bush(-2.4, D / 2 + .3, .3, LITE ? 3 : 4);
  k.anchors.cat = [V(-1.6, r.top + .02, 0)];
  return { kit: k, extras: [board, sign, big], litKey: 'school', board: { x: bx, z: bz, ry: bry, hw: bwid / 2 + .1, hd: .15 } };
}

// THE BELL TOWER: a red clapboard tower with white corner boards, a clock on the two faces the camera sees, an open
// white belfry and a slate pyramid roof with a pennant. The bell hangs from the yoke at bellY (the hub swings its own
// bell mesh there). Local space: front = +z.
export function towerKit({ TW = 1.4, bellY = 6.05 } = {}) {
  const k = new Kit({ seed: 41, wob: .016, lean: [0, .002], name: 'tower' });
  const F = .25, by = bellY + .12, ty1 = by - 1.05;
  k.chamferBox(TW + .4, F, TW + .4, .1, 0, F / 2, 0, C.stone, { occ: true });
  k.box(TW - .04, ty1 - F, TW - .04, 0, (F + ty1) / 2, 0, C.schoolRed, { occ: true });
  for (const face of ['front', 'right', 'back', 'left']) k.onFace(face, TW, TW, () => {
    k.clapWall(TW - .04, F + .02, ty1 - .14, C.schoolRed, { bh: .17 });
    for (const s of [-1, 1]) k.box(.12, ty1 - F, .07, s * (TW / 2 - .01), (F + ty1) / 2, .02, C.white);
    k.box(TW + .1, .14, .08, 0, ty1 - .03, .04, C.white); k.box(TW + .08, .1, .06, 0, F + .06, .05, C.white);
  });
  k.onFace('front', TW, TW, () => { k.at(T(0, 0, .045), () => { k.door(0, .62, 1.45, { color: C.door, casing: C.white, y: F, step: C.stone }); k.window(0, F + 2.25, .42, .62, { frame: C.white, muntins: [1, 1] }); }); });
  k.onFace('left', TW, TW, () => k.at(T(0, 0, .045), () => k.window(0, F + 2.25, .42, .62, { frame: C.white, muntins: [1, 1] })));
  for (const face of ['front', 'left']) k.onFace(face, TW, TW, () => {   // the clock
    const cy = ty1 - .62;
    k.add(new THREE.CylinderGeometry(.4, .4, .05, LITE ? 16 : 28), C.cream, T(0, cy, .09, Math.PI / 2, 0, 0));
    k.add(new THREE.TorusGeometry(.41, .045, 6, LITE ? 16 : 28), C.timber, T(0, cy, .11));
    k.box(.04, .26, .02, 0, cy + .11, .125, C.ink); k.box(.2, .04, .02, .08, cy - .02, .125, C.ink, { rz: -.35 });
    for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; k.box(.028, i % 3 ? .035 : .07, .015, Math.sin(a) * .32, cy + Math.cos(a) * .32, .12, C.ink, { rz: -a }); }
  });
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) k.chamferBox(.14, by - ty1, .14, .03, sx * (TW / 2 - .1), (ty1 + by) / 2, sz * (TW / 2 - .1), C.white, { occ: true });
  k.box(TW + .04, .06, TW + .04, 0, ty1 + .02, 0, C.white);
  for (const face of ['front', 'right', 'back', 'left']) k.onFace(face, TW - .2, TW - .2, () => {
    k.box(TW - .2, .05, .05, 0, ty1 + .32, 0, C.white); k.box(TW - .2, .14, .07, 0, by - .07, 0, C.white);
    for (let i = 1; i < 4; i++) k.box(.035, .3, .035, -(TW - .2) / 2 + i * (TW - .2) / 4, ty1 + .17, 0, C.white);
  });
  k.box(TW - .1, .08, .08, 0, by - .08, 0, C.timber);
  k.cyl(.025, .025, .1, 0, by - .14, 0, C.ink, { seg: 6 });
  const apex = k.pyramidRoof({ b: TW, y0: by, rise: 1.05, over: .16, tile: C.slate, hip: C.white });
  k.cyl(.03, .03, .45, 0, apex.y + .2, 0, C.ink); k.ball(.07, 0, apex.y + .1, 0, C.brass, 1);
  k.anchors.flag = [V(0, apex.y + .42, 0)];
  return { kit: k, extras: [], top: apex.y + .45 };
}

// ---------------------------------------------------------------------------------------------------------------
// STREET FURNITURE, written into a kit in WORLD coordinates (the kit sits at the origin), so the whole square's lamps,
// benches, planters, poles, rails and frames are one AO bake and one merged mesh.
export const LAMP_IRON = 0x5f7a72;   // a soft sage iron: light enough that its ink still draws a post, not a slash
// a lamp post whose lantern's centre is at y = cy; the lantern glass is NOT in the kit (it is the hub's shared thing):
// lanternGeo() gives it
export function lampPost(k, x, z, cy = 3.03) {
  const L = LAMP_IRON;
  k.chamferBox(.32, .3, .32, .06, x, .15, z, C.stoneDark, { occ: true });
  k.cyl(.055, .075, cy - .5, x, .3 + (cy - .5) / 2, z, L); k.cyl(.1, .1, .1, x, .55, z, L); k.cyl(.085, .085, .08, x, cy - .32, z, L);
  k.box(.3, .04, .3, x, cy - .2, z, L);
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) k.box(.032, .34, .032, x + sx * .125, cy, z + sz * .125, L);
  k.add(new THREE.ConeGeometry(.25, .22, 4, 1), L, T(x, cy + .28, z, 0, Math.PI / 4, 0)); k.ball(.045, x, cy + .43, z, C.brass, 1);
}
export function lanternGeo(x, z, cy = 3.03) { return new THREE.BoxGeometry(.22, .3, .22).translate(x, cy, z); }
export function bench(k, x, z, ry, len = 1.4) {
  k.at(T(x, 0, z, 0, ry, 0), () => {
    for (const s of [-1, 1]) { k.box(.08, .45, .42, s * (len / 2 - .1), .225, 0, C.timber, { occ: true }); k.box(.08, .5, .08, s * (len / 2 - .1), .7, -.2, C.timber); }
    for (let i = 0; i < 3; i++) k.box(len, .05, .13, k.jit(.01), .47, -.15 + i * .14, new THREE.Color(C.wood).offsetHSL(0, 0, k.jit(.04)).getHex());
    for (let i = 0; i < 2; i++) k.box(len, .12, .04, 0, .66 + i * .17, -.22, new THREE.Color(C.wood).offsetHSL(0, 0, k.jit(.04)).getHex(), { rx: -.12 });
  });
}
export function planter(k, x, z, pal) {
  k.chamferBox(.7, .4, .7, .06, x, .2, z, 0xb0543a, { occ: true }); k.box(.74, .06, .74, x, .41, z, 0x9a4630);
  k.box(.6, .05, .6, x, .42, z, 0x5b7f34);
  for (let i = 0; i < 7; i++) { const rr = i ? .2 : 0; k.ball(.085, x + Math.sin(i * 2.4) * rr, .5 + (i % 2) * .05 + (i ? 0 : .08), z + Math.cos(i * 2.4) * rr, pal[i % 3], LITE ? 1 : 2); }
  for (let i = 0; i < 5; i++) { const a = i * 1.3; k.ball(.06, x + Math.cos(a) * .26, .46, z + Math.sin(a) * .26, C.leaf, 0); }
}

// ---------------------------------------------------------------------------------------------------------------
// BAKE: finish every kit, carry its pieces into world space and merge. placed = [{ b, x, z, ry }] where b is a factory's
// return ({ kit, extras, awning, litKey }); a kit written in world space has x = z = ry = 0.
// Returns { group (the merged meshes, the extras, the awnings, the shingles), anchors, lit: { key: Mesh }, disposables }.
export function bakeTown(placed, { ink = true } = {}) {
  const M = townMats(), group = new THREE.Group(), solids = [], glass = [], lit = {}, tiles = [], anchors = {}, disposables = [];
  const D = o => { disposables.push(o); return o; };
  let aoMs = 0;
  for (const { b, x = 0, z = 0, ry = 0 } of placed) {
    const k = b.kit, W = T(x, 0, z, 0, ry, 0), out = k.finish(); aoMs += k.aoMs;
    out.solid.applyMatrix4(W); solids.push(out.solid);
    if (out.glass) { out.glass.applyMatrix4(W); glass.push(out.glass); }
    if (out.lit) { out.lit.applyMatrix4(W); (lit[b.litKey || 'lit'] ||= []).push(out.lit); }
    for (const t of k.tiles) tiles.push({ m: W.clone().multiply(t.m), c: t.c });
    for (const key in k.anchors) anchors[key] = (anchors[key] || []).concat(k.anchors[key].map(p => p.clone().applyMatrix4(W)));
    if (b.extras?.length || b.awning) {
      const root = new THREE.Group(); root.position.set(x, 0, z); root.rotation.y = ry; group.add(root);
      for (const e of b.extras || []) { root.add(e); D(e.geometry); D(e.material); if (e.material.map) D(e.material.map); }
      if (b.awning) { const aw = awningMesh(b.awning, b.awning.colors, M.awning); root.add(aw); D(aw.geometry); if (ink) inkOutline(aw, { px: 1.8, maxWorld: .03, wind: M.wind }); }
    }
  }
  const mk = (geos, mat, o = {}) => { if (!geos.length) return null; const g = D(geos.length > 1 ? mergeGeometries(geos) : geos[0]); if (geos.length > 1) geos.forEach(x => x.dispose());
    const m = new THREE.Mesh(g, mat); m.castShadow = o.cast ?? true; m.receiveShadow = true; group.add(m); return m; };
  const solid = mk(solids, M.solid); if (ink && solid) inkOutline(solid, { px: 1.9, maxWorld: .035 });
  mk(glass, M.glass, { cast: false });
  const litMeshes = {}; for (const key in lit) litMeshes[key] = mk(lit[key], key === 'lit' ? M.lit : toonMat(0xffffff, { vertexColors: true, ramp: M.ramp, grain: false, emissive: 0xff9a3c, emissiveIntensity: .5 }), { cast: false });
  if (tiles.length) {
    const tg = D(shingleGeo()), tm = new THREE.InstancedMesh(tg, M.tile, tiles.length);
    tiles.forEach((t, i) => { tm.setMatrixAt(i, t.m); tm.setColorAt(i, t.c); });
    tm.castShadow = !LITE; tm.receiveShadow = true; tm.computeBoundingSphere(); group.add(tm);
    if (ink && !LITE) inkOutline(tm, { px: 1.1, maxWorld: .012 });
  }
  return { group, anchors, lit: litMeshes, solid, disposables, aoMs: Math.round(aoMs) };
}

// ---------------------------------------------------------------------------------------------------------------
// THE FOUNTAIN (water.js's, sized to the hub's basin). buildFountain(centre) ->
//   { stone: Group (the lathed stone, inked), water: Group at the centre (pools, jet, spouts: scale it to pop the water),
//     fx: [world-space shader meshes: droplets, splash rings, mist, sparkles] (show or hide them with the water),
//     update(dt, t) }
export const F = { basinR: 1.12, basinY: .43, bowlR: .53, bowlY: 1.22, spouts: 8, spoutA0: Math.PI / 8,
  lipR: .66, lipY: 1.255, spoutVh: .42, spoutVy: .25, g: 6, jetY0: 1.44, jetY1: 2.82 };
const tLand = (F.spoutVy + Math.sqrt(F.spoutVy ** 2 + 2 * F.g * (F.lipY - F.basinY))) / F.g;
F.landR = F.lipR + F.spoutVh * tLand;
const lathe = (pts, seg) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg);
function rand(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const SEG = CHEAP ? 40 : 64;
const BASIN = [[0, 0], [1.31, 0], [1.37, .05], [1.36, .30], [1.43, .36], [1.47, .43], [1.45, .50], [1.38, .54], [1.24, .545], [1.15, .52], [1.12, .47], [1.12, .12], [0, .12]];
const COLUMN = [[.001, 0], [.27, 0], [.27, .06], [.21, .1], [.17, .2], [.15, .45], [.16, .72], [.2, .86], [.21, .92], [.001, .92]];
const BOWL = [[.001, 1.0], [.17, 1.0], [.3, 1.05], [.5, 1.11], [.63, 1.18], [.69, 1.235], [.68, 1.265], [.62, 1.275], [.55, 1.26], [.53, 1.23], [.53, 1.17], [.001, 1.17]];
const NOZZLE = [[.001, 1.17], [.075, 1.17], [.06, 1.26], [.055, 1.33], [.09, 1.36], [.1, 1.4], [.07, 1.44], [.001, 1.44]];
export function buildFountain(centre) {
  const cx = centre.x, cz = centre.z;
  const stoneM = toonMat(0xb3b3ae, { grain: { amount: .09, scale: 3.2, ramp: .07 } }), stoneDark = toonMat(0xa49c8f, { grain: { amount: .09, scale: 3.2 } });
  const gold = toonMat(PAL.yellow, { emissive: 0x3a2a08, emissiveIntensity: .35, grain: false });
  const stone = new THREE.Group(); stone.position.set(cx, 0, cz);
  const add = (geo, mat, y = 0, ink = true) => { const m = new THREE.Mesh(geo, mat); m.position.y = y; m.castShadow = m.receiveShadow = true; stone.add(m); if (ink) inkOutline(m); return m; };
  add(lathe(BASIN, SEG), stoneM); add(lathe(COLUMN, CHEAP ? 20 : 28), stoneDark, .12); add(lathe(BOWL, SEG), stoneM); add(lathe(NOZZLE, 20), stoneDark);
  add(new THREE.TorusGeometry(.085, .022, 8, 20).rotateX(Math.PI / 2), gold, 1.38);
  { const parts = []; for (let i = 0; i < F.spouts; i++) { const a = F.spoutA0 + i * Math.PI * 2 / F.spouts; parts.push(new THREE.BoxGeometry(.09, .035, .1).rotateY(-a).translate(Math.cos(a) * .67, 1.268, Math.sin(a) * .67)); }
    add(mergeGeometries(parts), stoneM, 0, false); parts.forEach(p => p.dispose()); }
  const water = new THREE.Group(); water.position.set(cx, 0, cz);
  const lower = new THREE.Mesh(new THREE.CircleGeometry(F.basinR + .01, SEG).rotateX(-Math.PI / 2), poolMaterial({ R: F.basinR, r0: .165, spouts: F.spouts, landR: F.landR, a0: F.spoutA0, seed: 1.3 }));
  lower.position.y = F.basinY; lower.receiveShadow = true; water.add(lower);
  const upper = new THREE.Mesh(new THREE.CircleGeometry(F.bowlR + .01, SEG).rotateX(-Math.PI / 2), poolMaterial({ R: F.bowlR, r0: .07, ring: .36, seed: 4.7 }));
  upper.position.y = F.bowlY; upper.receiveShadow = true; water.add(upper);
  const jetG = new THREE.CylinderGeometry(.062, .088, F.jetY1 - F.jetY0, CHEAP ? 10 : 16, CHEAP ? 8 : 18, true);
  { const uv = jetG.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, 1 - uv.getY(i), uv.getX(i)); }
  const jet = new THREE.Mesh(jetG, flowMaterial({ speed: 2.8, crumble: .84, bright: .25 })); jet.position.y = (F.jetY0 + F.jetY1) / 2; water.add(jet);
  const coreG = new THREE.CylinderGeometry(.03, .05, F.jetY1 - F.jetY0 + .1, 8, 6, true);
  { const uv = coreG.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, 1 - uv.getY(i), uv.getX(i)); }
  const core = new THREE.Mesh(coreG, flowMaterial({ speed: 3.4, crumble: .9, bright: .4 })); core.position.y = (F.jetY0 + F.jetY1) / 2 + .05; water.add(core);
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
  const arcMesh = new THREE.Mesh(mergeGeometries(arcs), flowMaterial({ speed: 2.0, crumble: .88, bright: .2 })); arcs.forEach(g => g.dispose()); water.add(arcMesh);
  inkOutline(arcMesh, { px: 1.1, maxWorld: .014, color: WATER_INK });
  // the world-space effects: droplets (a crown into the bowl, splashes where the arcs land), rings, mist, sparkles
  const r = rand(17), crown = [], splash = [], nCrown = CHEAP ? 90 : 240, nSplash = CHEAP ? 40 : 128;
  for (let i = 0; i < nCrown; i++) { const a = r() * Math.PI * 2, vh = .18 + r() * .36;
    crown.push({ p: [cx + Math.cos(a) * .04, F.jetY1 - .05 - r() * .1, cz + Math.sin(a) * .04], v: [Math.cos(a) * vh, .15 + r() * 1.0, Math.sin(a) * vh], s: [r(), .05 + r() * .2, .012 + r() * .016, r()] }); }
  for (let i = 0; i < nSplash; i++) { const sp = i % F.spouts, la = F.spoutA0 + sp * Math.PI * 2 / F.spouts, a = la + (r() - .5) * 2.8, vh = .12 + r() * .4;
    splash.push({ p: [cx + Math.cos(la) * F.landR, F.basinY + .01, cz + Math.sin(la) * F.landR], v: [Math.cos(a) * vh, .8 + r() * .9, Math.sin(a) * vh], s: [r(), .02 + r() * .18, .008 + r() * .01, r()] }); }
  const crownM = dropMesh(crown, F.bowlY), splashM = dropMesh(splash, F.basinY);
  const lands = []; for (let i = 0; i < F.spouts; i++) { const a = F.spoutA0 + i * Math.PI * 2 / F.spouts; lands.push([cx + Math.cos(a) * F.landR, cz + Math.sin(a) * F.landR]); }
  const rings = splashRingMesh(lands, F.basinY + .004);
  const mist = mistMesh([cx - .45, F.jetY1 - .55, cz + .15], 2.4);
  const spk = [], rs = rand(41);
  for (let i = 0; i < (CHEAP ? 14 : 26); i++) { const a = rs() * Math.PI * 2; spk.push([cx + Math.cos(a) * 1.42, .55, cz + Math.sin(a) * 1.42, rs()]); }
  for (let i = 0; i < (CHEAP ? 6 : 12); i++) { const a = rs() * Math.PI * 2; spk.push([cx + Math.cos(a) * .66, 1.285, cz + Math.sin(a) * .66, rs()]); }
  for (let i = 0; i < 6; i++) { const a = rs() * Math.PI * 2; spk.push([cx + Math.cos(a) * .25, F.jetY1 - rs() * .3, cz + Math.sin(a) * .25, rs()]); }
  const sparkles = sparkleMesh(spk, 18);
  return { stone, water, fx: [crownM, splashM, rings, mist, sparkles], update() {} };
}

// ---------------------------------------------------------------------------------------------------------------
// THE SQUARE'S COBBLES: ground.js's stones on the hub's rounded rectangle. The mesh is the rectangle grown by APRON; the
// shader discards past a ragged dirt apron, so the square has no hard edge on the meadow.
export const APRON = 1.4;
const PLAZA_PARS = /* glsl */`
uniform vec4 uSqB; uniform float uSqR;
uniform vec3 uSt0, uSt1, uSt2, uSt3, uSt4, uMortar, uMoss, uDirt, uDirtDark, uPInk, uGrassEdge;
vec2 pzTilt = vec2(0.); float pzPaint = 0.;
vec2 pzC() { return (uSqB.xy + uSqB.zw) * .5; }
float pzSD(vec2 p) { vec2 h = (uSqB.zw - uSqB.xy) * .5, a = abs(p - pzC()) - h + uSqR; return length(max(a, 0.)) + min(max(a.x, a.y), 0.) - uSqR; }
float pzWob(vec2 p) { return .2 * sin(p.x * .9 + p.y * .4) + .12 * sin(p.y * 2.3 - p.x * .7); }
vec2 pzH2(vec2 c) { return vec2(lbHash(vec3(c, 1.7)), lbHash(vec3(c, 9.3))); }
const float PZ_S = .17, PZ_K = .03, PJ0 = .16, PJ1 = .68;   // small rounded cobbles, about half the gerbil's length (the celebration street's and the lookbook square's scale at gerbil size; .38 read as crazy paving)
vec2 pzWarp(vec2 p) { vec2 d = p - pzC(); return pzC() + d * (1. + PZ_K * length(d)); }
vec2 pzUnwarp(vec2 w) { vec2 d = w - pzC(); float r = length(d); return r < 1e-4 ? w : pzC() + d * ((sqrt(1. + 4. * PZ_K * r) - 1.) / (2. * PZ_K * r)); }
bool pzKeep(vec2 c) {
  vec2 w = pzUnwarp((c + PJ0 + PJ1 * pzH2(c)) * PZ_S);
  float sd = pzSD(w) - pzWob(w), h = lbHash(vec3(c, 2.2)), drop = smoothstep(-1.1, -.1, sd) * .6;
  return sd < -.1 ? h > drop : (sd < .12 && h > .965);   // a few strays, only just past the edge
}
vec3 pzColor(vec3 wp) {
  vec2 p = wp.xz; float fp = length(fwidth(p));
  float n2 = lbNoise(vec3(p * .38, 3.1));
  float fine = (lbNoise(vec3(p * 2.7, 1.)) - .5) * .22;
  float sd = pzSD(p) - pzWob(p) - fine;
  float apron = .75 + .3 * (lbNoise(vec3(p * .8, 4.)) - .5);
  if (sd > apron) discard;
  float m1 = lbNoise(vec3(p * .55, 6.)), m2 = lbNoise(vec3(p * 2.2, 8.));
  vec3 dirt = mix(uDirt, uDirtDark, smoothstep(.55, .85, m1) * .35);
  dirt = mix(dirt, uDirt * 1.07, smoothstep(.5, .8, m2) * .3);
  float aa = max(fwidth(sd), 1e-4);
  dirt *= 1. - .16 * smoothstep(apron - .25, apron, sd);                       // damp, darker toward the grass
  vec3 col = mix(dirt, mix(dirt, uGrassEdge, .55), 1. - smoothstep(0., .3, apron - sd));   // the dirt melts into the grass
  col = mix(col, uPInk, (1. - smoothstep(0., max(.02, aa * 1.2), apron - sd)) * .14);
  if (fp < .25) {
    float lsc = 1. + 2. * PZ_K * length(p - pzC());
    vec2 q = pzWarp(p) / PZ_S, ip = floor(q), fq = fract(q);
    vec2 mr = vec2(0.), mc = vec2(0.), nc = vec2(0.), mr2 = vec2(1.); float md = 8., md2 = 8.;
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j)), r = g + PJ0 + PJ1 * pzH2(ip + g) - fq; float d = dot(r, r);
      if (d < md) { md2 = md; mr2 = mr; nc = mc; md = d; mr = r; mc = g; } else if (d < md2) { md2 = d; mr2 = r; nc = g; }
    }
    vec2 bn = normalize(mr2 - mr + 1e-5); float bd = dot(.5 * (mr + mr2), bn);
#ifdef PZ_CHEAP
  #define PZ_RR 1
#else
  #define PZ_RR 2
#endif
    if (fp < .03) {   // up close (the lookbook square's pass): exact distance to each border, soft-minimised, so the corners come out rounded (the iPad: the 3x3 round the stone, not 5x5)
      float ws = 0., bx = 8.; vec2 wn = vec2(0.);
      for (int j = -PZ_RR; j <= PZ_RR; j++) for (int i = -PZ_RR; i <= PZ_RR; i++) {
        vec2 g = mc + vec2(float(i), float(j)), r = g + PJ0 + PJ1 * pzH2(ip + g) - fq;
        vec2 e = r - mr; if (dot(e, e) < 1e-5) continue;
        vec2 en = normalize(e); float d = dot(.5 * (mr + r), en);
        if (d < bx) { bx = d; nc = g; }
        float w = exp(-d * 9.); ws += w; wn += en * w;
      }
      bd = max(-log(max(ws, 1e-6)) / 9., 0.); bn = normalize(wn + 1e-6);   // softer than the lookbook's 18: these stones are a fifth its size
    }
    vec2 cid = ip + mc, cw = pzUnwarp((cid + PJ0 + PJ1 * pzH2(cid)) * PZ_S);
    bool keep = pzKeep(cid), nkeep = pzKeep(ip + nc);
    float b = bd * PZ_S / lsc, ab = max(fwidth(b), 1e-4) * .8;
    float h = lbHash(vec3(cid, 4.4)), h2 = lbHash(vec3(cid, 6.6)), h3 = lbHash(vec3(cid, 8.1));
    float wear = (1. - smoothstep(.8, 2.2, abs(cw.y))) * .85;                  // the road through the square polishes them
    float edge = smoothstep(-3.5, -.3, pzSD(cw) - pzWob(cw));
    float detail = 1. - smoothstep(.015, .05, fp);   // half the stone, half the distance before the lines blend away
    if (keep) {
      vec3 sc = h < .3 ? uSt0 : h < .5 ? uSt1 : h < .72 ? uSt2 : h < .88 ? uSt3 : uSt4;
      sc = mix((uSt0 + uSt1 + uSt2 + uSt3 + uSt4) * .2, sc, .5);              // half the hue spread: one pale ground, not a mosaic
      sc *= .91 + .13 * h2;                                                    // a slight per-stone tint
      sc = mix(sc, uSt0 * (.97 + .06 * h2), wear * .3);
      sc *= mix(1., .88, edge * (1. - wear));
      sc *= .95 + .1 * lbNoise(vec3(p * 5., h * 40.));
      // thin mortar: a world width, capped at about two pixels so it never fattens under the camera
      float mw = min(mix(.0075, .0055, wear) / lsc + .002 * h3, max(fp * 1.4, .0025)), bev = mix(.028, .045, wear) / lsc;
      float stone = smoothstep(mw - ab, mw + ab, b);
      vec3 mortar = nkeep ? mix(uMortar, uMoss, edge * smoothstep(.4, .7, n2) * .7) : dirt * .78;
      float inkK = max(1. - smoothstep(-6., -3., pzSD(cw)), step(.8, h3));
      float inkW = max(.003, fp * .7) * .4;
      float inkT = .3 + .7 * smoothstep(.0015, .006, fp);                         // the ink tapers off near the camera
      float ink = (1. - smoothstep(inkW - ab, inkW + ab, abs(b - mw - inkW * .6))) * detail * inkK * inkT;
#ifndef PZ_CHEAP
      float u = clamp((b - mw) / bev, 0., 1.), dh = 6. * u * (1. - u) / bev * mix(.02, .013, wear);
      vec2 tilt = bn * dh * stone + mr * PZ_S / lsc * mix(.9, .5, wear) * -1.6;   // a rounder dome on the smaller stone
      pzTilt += tilt * detail;
      pzPaint = max(dot(normalize(tilt + 1e-5), normalize(uSunDir.xz + 1e-5)), 0.) * min(length(tilt), 1.) * stone * detail;
#endif
      vec3 c = mix(mortar, sc, stone);
      c = mix(c, uPInk, ink * .35 * stone + ink * .22 * (1. - stone));          // thin, warm seams
      col = mix(mix(uMortar, sc, .8), c, detail);
    } else {
      float sh = nkeep ? (1. - smoothstep(0., .05, b)) : 0.;                     // a stone's contact shade on the dirt: set in, not laid on
      col = mix(col, dirt * (1. - .45 * sh), step(sd, apron - .06));
    }
  }
  return col;
}
`;
export function plazaMaterial({ x0, x1, z0, z1, r }) {
  const m = toonMat(0xffffff, { ramp: townMats().ramp, grain: { amount: .06, scale: 3, ramp: .05 }, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const own = { uSqB: { value: new THREE.Vector4(x0, z0, x1, z1) }, uSqR: { value: r } };
  // pale, a touch cool and low in saturation, so the peach gerbil stands off them in the golden light
  const cols = { uSt0: 0xe8e4dc, uSt1: 0xe3dad6, uSt2: 0xe1d9ca, uSt3: 0xd6dade, uSt4: 0xdadbca, uMortar: 0xa8937a, uMoss: 0x8a9e62, uDirt: 0xb9a68c, uDirtDark: 0x907b64, uPInk: PAL.ink, uGrassEdge: 0x8aa860 };
  for (const k in cols) own[k] = { value: new THREE.Color(cols[k]) };
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh, rr) => {
    prev.call(m, sh, rr); Object.assign(sh.uniforms, own);
    sh.fragmentShader = (CHEAP ? '#define PZ_CHEAP\n' : '') + sh.fragmentShader
      .replace('void main() {', PLAZA_PARS + '\nvoid main() {')
      .replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb = pzColor(vLbWorld);')
      .replace('#include <normal_fragment_maps>', /* glsl */`#include <normal_fragment_maps>
  { vec3 nW = (vec4(normal, 0.) * viewMatrix).xyz; nW = normalize(nW + vec3(pzTilt.x, 0., pzTilt.y));
    normal = normalize((viewMatrix * vec4(nW, 0.)).xyz); diffuseColor.rgb *= 1. + .16 * pzPaint; }`);
  };
  const pk = m.customProgramCacheKey; m.customProgramCacheKey = () => pk() + '|hub-plaza' + (CHEAP ? '-cheap' : '');
  return warmShade(m, .85);
}
// the rounded rectangle, grown by g: a flat shape geometry on the ground
export function roundedRectGeo({ x0, x1, z0, z1, r }, g = 0) {
  x0 -= g; x1 += g; z0 -= g; z1 += g; r += g;
  const sh = new THREE.Shape(); sh.moveTo(x0 + r, z0); sh.lineTo(x1 - r, z0); sh.quadraticCurveTo(x1, z0, x1, z0 + r); sh.lineTo(x1, z1 - r); sh.quadraticCurveTo(x1, z1, x1 - r, z1);
  sh.lineTo(x0 + r, z1); sh.quadraticCurveTo(x0, z1, x0, z1 - r); sh.lineTo(x0, z0 + r); sh.quadraticCurveTo(x0, z0, x0 + r, z0);
  const geo = new THREE.ShapeGeometry(sh, 8); geo.rotateX(Math.PI / 2); geo.scale(1, 1, -1); geo.computeVertexNormals();
  // ShapeGeometry's winding after the flip: make sure it faces up
  if (geo.attributes.normal.getY(0) < 0) { const idx = geo.index.array; for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; } geo.computeVertexNormals(); }
  return geo;
}

// A worn dirt path: a ribbon whose uv is (metres along, 0..1 across); the shader rags its edges, inks them, mottles the
// dirt and darkens it toward the verge.
export function pathMaterial() {
  const m = toonMat(0xffffff, { ramp: townMats().ramp, grain: { amount: .06, scale: 3 }, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const own = { uDirt: { value: new THREE.Color(0xc2ad8e) }, uDirtDark: { value: new THREE.Color(0x957f66) }, uPInk: { value: new THREE.Color(PAL.ink) } };
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh, rr) => {
    prev.call(m, sh, rr); Object.assign(sh.uniforms, own);
    sh.vertexShader = 'varying vec2 vPth;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvPth = uv;');
    sh.fragmentShader = sh.fragmentShader.replace('void main() {', 'uniform vec3 uDirt, uDirtDark, uPInk; varying vec2 vPth;\nvoid main() {')
      .replace('#include <color_fragment>', /* glsl */`#include <color_fragment>
{ vec2 p = vLbWorld.xz; float s = abs(vPth.y * 2. - 1.);
  float lim = .8 + .16 * sin(vPth.x * 1.7 + vPth.y * 3.) * .5 + (lbNoise(vec3(p * 2.4, 2.)) - .5) * .3;
  float d = lim - s; if (d < 0.) discard;
  float aa = max(fwidth(d), 1e-4);
  vec3 c = mix(uDirt, uDirtDark, smoothstep(.55, .85, lbNoise(vec3(p * .6, 6.))) * .4);
  c *= 1. - .18 * (1. - smoothstep(.0, .25, d));
  c = mix(c, uPInk, (1. - smoothstep(0., max(.035, aa * 1.6), d)) * .45);
  diffuseColor.rgb = c; }`);
  };
  const pk = m.customProgramCacheKey; m.customProgramCacheKey = () => pk() + '|hub-path';
  return warmShade(m, .6);
}
// a ribbon along points [x, z] (y from heightFn), width w; uv = (metres along, 0..1 across)
export function ribbonGeo(pts, w, heightFn = () => 0, lift = .015) {
  const pos = [], uv = [], idx = []; let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x, z] = pts[i], [ax, az] = pts[Math.max(0, i - 1)], [bx, bz] = pts[Math.min(pts.length - 1, i + 1)];
    if (i) s += Math.hypot(x - pts[i - 1][0], z - pts[i - 1][1]);
    const tx = bx - ax, tz = bz - az, L = Math.hypot(tx, tz) || 1, nx = -tz / L * w / 2, nz = tx / L * w / 2;
    for (const k of [0, 1]) { const sd = k ? 1 : -1, px = x + nx * sd, pz = z + nz * sd; pos.push(px, heightFn(px, pz) + lift, pz); uv.push(s, k); }
    if (i < pts.length - 1) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  if (g.attributes.normal.getY(0) < 0) { idx.reverse(); g.setIndex(idx); g.computeVertexNormals(); }
  return g;
}
// stepping stones: one InstancedMesh of chamfered slabs (buildings.js's), inked on the laptop
// They sit low (2 cm proud), pale and warm (the plaza's stone, never slate: dark slabs read as holes), each in a soft
// darker ring of trodden earth, so they look set into the ground rather than laid on it.
export function steppingStones(list /* [{ x, y, z, r, ry }] */) {
  const sg = outward(chamferGeo(1, .045, 1, .2, 2)), m = warmShade(toonMat(0xffffff, { ramp: townMats().ramp, grain: { amount: .07, scale: 3 } }), .7);
  const st = new THREE.InstancedMesh(sg, m, list.length), sr = rng(5), mx = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
  const proto = blobShadowLike(), ring = new THREE.InstancedMesh(proto.geometry, proto.material, list.length);
  list.forEach((s, i) => { const sx = s.r * 2 * (.9 + sr() * .25), sz = s.r * 2 * (.8 + sr() * .2), y = (s.y || 0);
    mx.compose(V(s.x, y + .012, s.z), q.setFromEuler(_e.set(0, s.ry || 0, 0)), V(sx, 1, sz)); st.setMatrixAt(i, mx);
    st.setColorAt(i, c.set(0xdccfb6).offsetHSL((sr() - .5) * .03, 0, (sr() - .5) * .08));
    mx.compose(V(s.x, y + .019, s.z), q, V(sx * 1.05, 1, sz * 1.05)); ring.setMatrixAt(i, mx); });
  st.receiveShadow = true; st.castShadow = false; if (!LITE) inkOutline(st, { px: 1.1, maxWorld: .012 });
  ring.renderOrder = 1; ring.frustumCulled = false; ring.raycast = () => {};
  const g = new THREE.Group(); g.add(ring, st); return g;
}
// a unit soft ring of darker earth (radius 1 at scale 1): a flat disc whose alpha peaks just outside the stone's edge
function blobShadowLike() {
  const m = patchMaterial(new THREE.MeshBasicMaterial({ color: 0x4a3420, transparent: true, depthWrite: false, opacity: 1,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), { fog: 'alpha' });
  const prev = m.onBeforeCompile, pk = m.customProgramCacheKey;
  m.onBeforeCompile = (sh, r) => { prev.call(m, sh, r);
    sh.vertexShader = 'varying vec2 vRq;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvRq = position.xz;');
    sh.fragmentShader = 'varying vec2 vRq;\n' + sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n{ float r = length(vRq) * 2.; diffuseColor.a *= smoothstep(1.35, .95, r) * .5; }'); };
  m.customProgramCacheKey = () => pk.call(m) + '|tw-ring';
  return { geometry: new THREE.PlaneGeometry(1.4, 1.4).rotateX(-Math.PI / 2), material: m };
}

// ---------------------------------------------------------------------------------------------------------------
// LIFE. A string of bunting that sways in the shared wind: the mesh is built upside down (local y = depth below the
// string's top), so look.js's wind, which bends by local height, moves the pennants' tips most.
export function buntingMesh(spans /* [[ax, ay, az, bx, by, bz, sag]] */, { n = 12 } = {}) {
  const pos = [], colr = [], cols = [C.red, C.yellow, 0x4f9be8, C.cream, 0x4f9440].map(h => new THREE.Color(h)), top = Math.max(...spans.map(s => Math.max(s[1], s[4])));
  let k = 0;
  const P = (x, y, z) => pos.push(x, top - y, -z);   // flipped: the mesh is turned over (rotation.x = PI) at y = top
  for (const [ax, ay, az, bx, by, bz, sag = .3] of spans) {
    const L = Math.hypot(bx - ax, bz - az), cnt = Math.max(3, Math.round(L / (5.2 / n * 1.0))), at = u => [ax + (bx - ax) * u, ay + (by - ay) * u - sag * 4 * u * (1 - u), az + (bz - az) * u];
    for (let i = 0; i < cnt; i++) { const u0 = (i + .1) / cnt, u1 = (i + .9) / cnt, um = (u0 + u1) / 2, [x0, y0, z0] = at(u0), [x1, y1, z1] = at(u1), [xm, ym, zm] = at(um), c = cols[k++ % cols.length];
      P(x0, y0, z0); P(x1, y1, z1); P(xm, ym - .32, zm); for (let j = 0; j < 3; j++) colr.push(c.r, c.g, c.b); }
    // the cord: thin quads between pennants
    const segN = 14; for (let i = 0; i < segN; i++) { const [x0, y0, z0] = at(i / segN), [x1, y1, z1] = at((i + 1) / segN), c = new THREE.Color(PAL.ink);
      P(x0, y0, z0); P(x1, y1, z1); P(x1, y1 - .025, z1); P(x0, y0, z0); P(x1, y1 - .025, z1); P(x0, y0 - .025, z0); for (let j = 0; j < 6; j++) colr.push(c.r, c.g, c.b); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3)); g.computeVertexNormals();
  const mat = toonMat(0xffffff, { vertexColors: true, ramp: townMats().ramp, side: THREE.DoubleSide, grain: false, wind: { amount: .32, from: .02, stiffness: 1.2 } });
  const m = new THREE.Mesh(g, mat); m.rotation.x = Math.PI; m.position.y = top; m.castShadow = !LITE; m.receiveShadow = false;
  return m;
}
export function makeCat() { return cat(townMats().char); }
export function makeBird(color) { return bird(townMats().char, color); }
export function makePeekGerbil() { return gerbil(townMats().char); }
// chimney smoke: a few puffs drifting downwind (buildings.js's), placed every frame by update
export function makeSmoke(at) {
  const NS = LITE ? 5 : 8, smoke = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, LITE ? 1 : 2), toonMat(0xf1e6da, { ramp: townMats().ramp, grain: false }), NS);
  smoke.frustumCulled = false; smoke.castShadow = false; if (!LITE) inkOutline(smoke, { px: 1.4, maxWorld: .03 });
  const w = { x: 0, z: 0, gust: 0, flutter: 0 }, mx = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), pp = new THREE.Vector3(), sc = new THREE.Vector3();
  smoke.userData.update = (t, windAt) => {
    for (let i = 0; i < NS; i++) { const p = ((t * .16 + i / NS) % 1); windAt(at, t - p * 3, w);
      pp.copy(at).add(sc.set((w.x * 1.6 + .5) * p * p * 2.2 + Math.sin(i * 3.1 + t * .7) * .12 * p, p * 2.0, (w.z * 1.6 - .2) * p * p * 2.2 + Math.cos(i * 2.3 + t * .6) * .1 * p));
      const s = (.06 + p * .3) * (.75 + .5 * ((i * .618) % 1)) * THREE.MathUtils.smoothstep(p, 0, .12) * (1 - THREE.MathUtils.smoothstep(p, .75, 1));
      mx.compose(pp, q.setFromEuler(e.set(i, i * 2, 0)), sc.set(s, s * .85, s)); smoke.setMatrixAt(i, mx); }
    smoke.instanceMatrix.needsUpdate = true;
  };
  return smoke;
}
// the tower's pennant
export function makePennant(color = C.red) {
  const pen = new THREE.Shape(); pen.moveTo(0, 0); pen.lineTo(.55, .1); pen.lineTo(0, .22); pen.closePath();
  const m = new THREE.Mesh(new THREE.ExtrudeGeometry(pen, { depth: .015, bevelEnabled: false }).translate(0, -.11, 0), toonMat(color, { ramp: townMats().ramp, grain: false }));
  m.castShadow = true; inkOutline(m, { px: 1.6 }); return m;
}


// ---------------------------------------------------------------------------------------------------------------
// SHADE AND CUTAWAY: two small chains onto any patched material (call after toonMat/patchMaterial; they run after its hook).
// warmShade(mat, k): the shaded side keeps its own colour. The sky light (a cool blue from the hemisphere) turned pale stones
// teal and olive in shade; this pulls the indirect light toward its own brightness in the mood's warm haze colour
// (uFogWarm: peach at golden, violet at night), lifted a little, so shade reads as the same stone in shadow.
const WARM_SHADE = /* glsl */`
{ vec3 lbAlb = max(diffuseColor.rgb, vec3(1e-3)), lbIrr = reflectedLight.indirectDiffuse / lbAlb;   // the light alone, the surface's own colour kept
  float lbIl = dot(lbIrr, vec3(.2126, .7152, .0722));
  vec3 lbWt = uFogWarm / max(max(uFogWarm.r, uFogWarm.g), max(uFogWarm.b, 1e-3));
  reflectedLight.indirectDiffuse = mix(lbIrr, lbIl * mix(vec3(1.), lbWt, .45) * 1.45, uTwWarm) * lbAlb; }
`;
export function warmShade(mat, k = .65) {
  const prev = mat.onBeforeCompile, pk = mat.customProgramCacheKey, own = { uTwWarm: { value: k } };
  mat.onBeforeCompile = (sh, r) => { prev?.call(mat, sh, r); Object.assign(sh.uniforms, own);
    sh.fragmentShader = sh.fragmentShader.replace('void main() {', 'uniform float uTwWarm;\nvoid main() {')
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n' + WARM_SHADE); };
  mat.customProgramCacheKey = () => (pk ? pk.call(mat) : '') + '|tw-warm';
  mat.needsUpdate = true; return mat;
}
// cutaway(mat): anything between the camera and the gerbil, or within a couple of metres of the lens, dissolves in a
// screen-door dither (no sorting, no transparency, shadows untouched). CUT.uTwPlayer is written once a frame by the hub
// (cutTo(x, y, z)); CUT.uTwCut = 0 turns it off (the cinematics frame the town from far away and never need it).
export const CUT = { uTwPlayer: { value: new THREE.Vector3(0, -100, 0) }, uTwCut: { value: 1 } };
export function cutTo(x, y, z, on = 1) { CUT.uTwPlayer.value.set(x, y, z); CUT.uTwCut.value = on; }
const CUT_GLSL = /* glsl */`
{ if (uTwCut > .5) {
  vec3 ca = vLbWorld - cameraPosition, cb = uTwPlayer - cameraPosition; float L2 = max(dot(cb, cb), 1e-4), L = sqrt(L2);
  float t = clamp(dot(ca, cb) / L2, 0., 1.), d = length(ca - cb * t), ahead = (1. - t) * L;
  float k = (1. - smoothstep(.3, .6, d)) * smoothstep(.35, .9, ahead) * step(dot(ca, cb), L2);   // the sight line to her
  k = max(k, 1. - smoothstep(1.4, 1.95, length(ca)));                                                   // right at the lens
  vec2 fa = floor(gl_FragCoord.xy), fh = floor(fa * .5);
  float th = fract(dot(fh, vec2(.5, fh.y * .75))) * .25 + fract(dot(fa, vec2(.5, fa.y * .75))) + .03;   // a 4x4 Bayer threshold
  if (k * .92 > th) discard; } }
`;
const cutCache = new WeakMap();
export function cutaway(mat) {
  if (mat.userData.twCut) return mat; mat.userData.twCut = true;
  const prev = mat.onBeforeCompile, pk = mat.customProgramCacheKey;
  mat.onBeforeCompile = (sh, r) => { prev?.call(mat, sh, r); Object.assign(sh.uniforms, CUT);
    sh.fragmentShader = sh.fragmentShader.replace('void main() {', 'uniform vec3 uTwPlayer; uniform float uTwCut;\nvoid main() {\n' + CUT_GLSL); };
  mat.customProgramCacheKey = () => (pk ? pk.call(mat) : '') + '|tw-cut';
  mat.needsUpdate = true; return mat;
}
// the same for an ink hull: inkOutline's materials are shared look-wide, so the hull gets its own cut copy (one per base)
export function cutInk(hull) {
  if (!hull?.material) return hull; const base = hull.material;
  let m = cutCache.get(base);
  if (!m) { m = base.clone(); const bh = base.onBeforeCompile, bk = base.customProgramCacheKey; m.onBeforeCompile = bh; m.customProgramCacheKey = bk; m.userData = base.userData; cutaway(m); cutCache.set(base, m); }
  hull.material = m; return hull;
}
// cut every mesh under root (and its ink); returns root
export function cutTree(root) {
  root.traverse(o => { if (!o.isMesh || o.isSprite) return; if (o.userData.ink) cutInk(o); else if (o.material?.isMaterial && o.material.userData?.lb) cutaway(o.material); });
  return root;
}

// ---------------------------------------------------------------------------------------------------------------
// GROUND CONTACT: a soft rounded-rectangle shade a building stands in (its base darkens the grass round it, as baked AO
// would), and the grass's darker tufts that grow against walls. Both fade with the fog.
let _patchTex = null;
function patchTexture() {
  if (_patchTex) return _patchTex;
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, 128, 128); g.filter = 'blur(14px)'; g.fillStyle = '#fff'; g.beginPath(); g.roundRect(30, 30, 68, 68, 14); g.fill();
  _patchTex = new THREE.CanvasTexture(c); return _patchTex;
}
// a w x d shade (metres, the soft edge included), opacity o, centred at (x, z), turned ry
export function contactPatch(x, z, w, d, { ry = 0, opacity = .32, color = 0x3d2a12 } = {}) {
  const m = patchMaterial(new THREE.MeshBasicMaterial({ color, alphaMap: patchTexture(), transparent: true, opacity, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }), { fog: 'alpha' });
  const p = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), m); p.position.set(x, .02, z); p.rotation.y = ry; p.renderOrder = 1;
  p.raycast = () => {}; p.userData.noFit = true; return p;
}
// tufts: n small three-blade clumps along the given [x, z, ...] spots, dark grass, swaying in the shared wind
export function tufts(spots, { color = 0x7fb45a, scale = .8 } = {}) {
  const blade = (a, lean, h) => { const g = new THREE.ConeGeometry(.05, h, 3, 1).translate(0, h / 2, 0); g.rotateZ(lean); g.rotateY(a); return g; };
  const parts = [blade(0, .35, .2), blade(2.1, .4, .16), blade(4.2, .3, .18), blade(1, .1, .22), blade(3.1, .45, .15)], g = mergeGeometries(parts.map(p => p.toNonIndexed())); parts.forEach(p => p.dispose());
  const mat = warmShade(toonMat(color, { ramp: toonRamp({ levels: [.62, .82, 1], edges: [.36, .6], soft: .05 }), grain: false, wind: { amount: .08, from: .02, stiffness: 1.4 } }), .6);   // a soft ramp: thin blades never go black
  const n = spots.length, im = new THREE.InstancedMesh(g, mat, n), mx = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color(), r = rng(31);
  spots.forEach(([x, z], i) => { const s = (.75 + r() * .6) * scale; mx.compose(V(x, 0, z), q.setFromEuler(_e.set(0, r() * 6.28, 0)), V(s, s * (.8 + r() * .5), s)); im.setMatrixAt(i, mx);
    im.setColorAt(i, c.set(color).offsetHSL((r() - .5) * .03, 0, (r() - .5) * .08)); });
  im.castShadow = false; im.receiveShadow = true; im.computeBoundingSphere(); return im;
}
// spots round a w x d footprint centred at (x, z): k tufts hugging the walls, a little jittered, the front door's span left clear
export function tuftRing(x, z, w, d, k, { gap = 1.2, out = .12, seed = 3 } = {}) {
  const r = rng(seed), pts = [], per = 2 * (w + d);
  for (let i = 0; i < k; i++) { let u = (i + r() * .7) / k * per, px, pz; const o = out + r() * .25;
    if (u < w) { px = x - w / 2 + u; pz = z + d / 2 + o; if (Math.abs(px - x) < gap / 2) continue; }
    else if ((u -= w) < d) { px = x + w / 2 + o; pz = z + d / 2 - u; }
    else if ((u -= d) < w) { px = x + w / 2 - u; pz = z - d / 2 - o; }
    else { u -= w; px = x - w / 2 - o; pz = z - d / 2 + u; }
    pts.push([px, pz]); }
  return pts;
}
