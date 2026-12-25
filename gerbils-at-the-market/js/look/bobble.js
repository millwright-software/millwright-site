// bobble.js: the billionaires as storybook bobbleheads, all eight. CC0: every line written for this game.
//
// WHAT: the lookbook's billionaires (web/lookbook/billionaire.js: "Swoop" and "Dome") grown to the whole cast. Each is a
// huge 3D head with a hand-drawn SVG face on a small egg body in his outfit, on tiny legs. Caricatures, never likenesses
// (ART-DIRECTION rule 7): every face is drawn from simple strokes, and each man is told apart by his look notes
// (billionaires.json story.look) and his props, not by his features.
//
// HOW THE FACE WORKS (as in the lookbook). The head is a sphere turned so one pole points straight ahead; its UVs are an
// azimuthal projection about that pole (radius = .5·sin(θ/2), θ = angle from straight ahead), so the front of the face
// gets most of the pixels and the back of the head is one skin-coloured ring with no seam across the face. The sphere is
// pushed into each head's shape; the SVG is placed with the same direction→texture function (svgAt), so the glasses
// and nose land on the drawn eyes and mouth. Hair is the same sphere again, inflated inside a hairline mask.
//
// API
//   makeBobble(id, { scale = 1, mountProps })  -> THREE.Group, origin at the feet, facing +z, ~2.2 m tall at scale 1.
//     Synchronous: each face is a canvas texture filled when its SVG decodes (a frame or two; warmBobbles() starts them).
//     .userData.boss is the controller, the same API as bosses.js / bosses2.js:
//       play(idle|walk|run|dizzy|cheer|laugh|fall, { fade }), setSpeed(m/s), update(dt), current(), done(),
//       head (the head group, at the centre of the head), root, height, name, names, props (from mountProps).
//     Walk and run retime their cycle to setSpeed (divided by the root's scale), so the feet keep pace with the ground.
//     Dizzy has stars; fall topples him onto his back and holds. Trump's tie hangs from a group at (0, .5, .215) in its
//     parent, the spot takedowns.js looks for to flap it.
//   warmBobbles(ids?)  start decoding every face and suit; resolves when all are drawn.
//   bobbleWanted()     false on ?art=old, ?storybook=0 or ?bobble=0: the old rigs stay there.
//   On lite (touch, ?lite=1): half-size textures, fewer segments and curls, ink only on the big shapes, no cast shadows
//   (the blob shadow grounds him).
import * as THREE from 'three';
import { toonMat, toonRamp, inkOutline, blobShadow, windAt, U, PAL, lite } from './look.js';

const Q = new URLSearchParams(location.search);
export const bobbleWanted = () => Q.get('art') !== 'old' && Q.get('storybook') !== '0' && Q.get('bobble') !== '0';
const V3 = THREE.Vector3, PI = Math.PI, ss = THREE.MathUtils.smoothstep, clamp = THREE.MathUtils.clamp, lerp = THREE.MathUtils.lerp;
const INK = '#3b2516';
const hexS = c => typeof c === 'string' ? c : '#' + new THREE.Color(c).getHexString();

// ---------------------------------------------------------------------------------------------------------------
// The looks. Each outfit is four hexes plus accents (ART-DIRECTION rule 1). trump and bezos are the lookbook's Swoop and
// Dome exactly. head: the skull's shape; face: the drawing; hair: the hair style; outfit: what the body texture paints;
// idle: the resting pose (and what his hands hold); laugh: 'belly' (hands on the belly) or 'brag' (fists on hips).
const LOOKS = {
  trump: { name: 'Trump', head: 'swoop', face: 'swoop', hair: 'swoop', hairC: 0xffd84a, outfit: 'suit', idle: 'pump', laugh: 'belly',
    skin: '#f28a3a', cheek: '#d8352e', suit: '#2b3b68', suitHi: '#3b5088', suitLo: '#1b2546', shirt: '#fbf7ee', tie: PAL.red, tieLong: true,
    pocket: '#fbf7ee', button: '#1b2546', iris: '#3f78c9', brow: '#ffc23a', browW: 24, browInk: true, nose: [.075, .066, .07, 0, .025],
    R: .47, y0: .36, y1: 1.15, rMax: .47, belly: .10 },
  bezos: { name: 'Bezos', head: 'dome', face: 'dome', hair: 'fringe', hairC: 0xb9ab98, outfit: 'suit', idle: 'brag', laugh: 'brag',
    skin: '#f4cfb2', cheek: '#e0606a', suit: '#2f6066', suitHi: '#3f7a80', suitLo: '#1d3e43', shirt: '#e3eef6', bow: PAL.yellow,
    pocket: '#f2c230', button: '#e0b43a', iris: '#6b4a2e', brow: '#5b3b25', browW: 15, glasses: 'round', nose: [.058, .07, .085, .25, .035],
    R: .46, y0: .38, y1: 1.18, rMax: .41, belly: .03, fringe: [.24, 1.055] },
  musk: { name: 'Musk', head: 'long', face: 'smirk', hair: 'short', hairC: 0x3a281c, outfit: 'suit', inner: 'tee', pin: true, idle: 'chin', laugh: 'belly',
    skin: '#efc3a0', cheek: '#e07a6a', suit: '#34353e', suitHi: '#474956', suitLo: '#1f2026', shirt: '#18181c', button: '#15151a',
    iris: '#5f7f8c', brow: '#2b1d14', browW: 15, nose: [.055, .072, .08, .2, .03], pants: '#1f2026',
    R: .45, y0: .38, y1: 1.2, rMax: .42, belly: .03, puff: [1.06, .1] },
  ellison: { name: 'Ellison', head: 'older', face: 'older', hair: 'captain', hairC: 0xcbc4b8, outfit: 'suit', inner: 'open', idle: 'back', laugh: 'brag',
    skin: '#e0a078', cheek: '#d8604a', suit: '#1f2330', suitHi: '#30364a', suitLo: '#14161e', shirt: '#f6f4ee', pocket: '#f6f4ee', button: '#c9a040',
    iris: '#5b7fa6', brow: '#dcd6cb', browW: 16, browInk: true, lines: true, whiteStubble: true, nose: [.062, .078, .09, .2, .035],
    R: .44, y0: .37, y1: 1.16, rMax: .41, belly: .05, fringe: [.2, 1.06] },
  bloomberg: { name: 'Bloomberg', head: 'round', face: 'pleased', hair: 'fringe', hairC: 0xb3aca1, outfit: 'suit', idle: 'props', laugh: 'belly',
    skin: '#efbfa2', cheek: '#e07070', suit: '#23325a', suitHi: '#33467a', suitLo: '#172241', shirt: '#fbf7ee', tie: 0x8a2333, pocket: '#fbf7ee', button: '#172241',
    iris: '#6b5a4a', brow: '#a9a59d', browW: 14, browInk: true, lines: true, nose: [.06, .062, .072, .1, .03], size: .9,
    R: .46, y0: .34, y1: 1.1, rMax: .4, belly: .04, fringe: [.3, 1.06], props: ['megaphone', 'votesign'] },
  walton: { name: 'Walton', head: 'round', face: 'smile', hair: 'short', hairC: 0xc9c1b4, outfit: 'suit', inner: 'vest', idle: 'cart', laugh: 'belly',
    skin: '#efbb9c', cheek: '#e07a70', suit: '#1f2a4c', suitHi: '#2f3d6a', suitLo: '#141c35', shirt: '#fbf7ee', waistcoat: '#2f6cc0', button: '#e8e8ee',
    iris: '#5b7fa6', brow: '#d8d1c5', browW: 16, browInk: true, lines: true, glasses: 'specs', nose: [.066, .066, .078, .1, .03], pants: '#5a5e66',
    R: .45, y0: .37, y1: 1.15, rMax: .43, belly: .07, puff: [1.09, .06], props: ['cart'] },
  zuckerberg: { name: 'Zuckerberg', head: 'wide', face: 'grin', hair: 'curls', hairC: 0x4a3122, outfit: 'tee', chain: true, idle: 'phone', laugh: 'belly',
    skin: '#f3cdb0', cheek: '#ec8a86', suit: '#9a9ea6', suitHi: '#b0b4bc', suitLo: '#7a7e86', shirt: '#9a9ea6', shortSleeve: true,
    iris: '#5c7186', brow: '#4a3122', browW: 14, nose: [.05, .056, .066, .1, .03], pants: '#3a4866', shoe: 0x2a2c33,
    R: .45, y0: .36, y1: 1.1, rMax: .4, belly: 0, puff: [1.05, .04], props: ['phone'] },
  page: { name: 'Page', head: 'oval', face: 'quiet', hair: 'short', hairC: 0x3a302a, greyC: 0xa09a90, outfit: 'sweater', idle: 'glass', laugh: 'belly',
    skin: '#eab996', cheek: '#d8806a', suit: '#3d4b5e', suitHi: '#4f5f75', suitLo: '#2b3646', shirt: '#3d4b5e', stubble: true,
    iris: '#4f6a52', brow: '#3a302a', browW: 14, nose: [.056, .076, .082, .2, .03], pants: '#2e3036',
    R: .45, y0: .37, y1: 1.15, rMax: .41, belly: .04, puff: [1.06, .05], props: ['magnifier'] },
  default: { name: 'Billionaire', head: 'round', face: 'smirk', hair: 'short', hairC: 0x5a3a22, outfit: 'suit', idle: 'pump', laugh: 'belly',
    skin: '#eab890', cheek: '#e07a6a', suit: '#4a4e57', suitHi: '#5c606a', suitLo: '#33363d', shirt: '#fbf7ee', tie: 0x2d6fd3, button: '#33363d',
    iris: '#6b5a4a', brow: '#5a3a22', browW: 14, nose: [.058, .066, .076, .1, .03],
    R: .45, y0: .37, y1: 1.15, rMax: .42, belly: .05, puff: [1.06, .05] },
};
const lookOf = id => LOOKS[id] || LOOKS.default;
// arms that hold a prop keep their hold pose while he walks: [his right, his left]
const HOLD = { props: [1, 1], cart: [1, 1], phone: [1, 0], glass: [1, 0] };

// ---------------------------------------------------------------------------------------------------------------
// Head shape. Direction (unit, +z = straight ahead) -> point on the head of radius 1.
const HEAD_SHAPE = {
  // a jowly pear: wide low cheeks, a slightly flattened chin (lookbook)
  swoop: d => { const low = ss(-d.y, -.1, .85), chin = ss(-d.y, .45, .95) * ss(d.z, .1, .9);
    return new V3(d.x * (1.0 + .26 * low) * (1 - .25 * chin), d.y * (d.y < 0 ? .9 : 1.0) - .1 * chin, d.z * (.95 + .1 * low) + .2 * chin); },
  // a tall dome: high crown, a narrower jaw (lookbook)
  dome: d => { const up = Math.max(d.y, 0), low = ss(-d.y, .05, .9); return new V3(d.x * (.97 - .1 * low), d.y * (1 + .18 * up), d.z * (.98 - .05 * low)); },
  // a long face with a square jaw
  long: d => { const low = ss(-d.y, .05, .9), chin = ss(-d.y, .5, .95) * ss(d.z, .2, .9); return new V3(d.x * (.94 + .07 * low), d.y * (d.y < 0 ? 1.13 : 1.03), d.z * .97 + .06 * chin); },
  // narrow and a little long, a lean jaw
  older: d => { const low = ss(-d.y, .05, .9); return new V3(d.x * (.94 - .05 * low), d.y * (d.y < 0 ? 1.08 : 1.0), d.z * .97); },
  // round, a soft crown
  round: d => { const up = Math.max(d.y, 0), low = ss(-d.y, .1, .9); return new V3(d.x * (1 + .05 * low), d.y * (1 + .07 * up), d.z * (.97 + .03 * low)); },
  // wide and short
  wide: d => { const low = ss(-d.y, -.1, .85); return new V3(d.x * (1.05 + .04 * low), d.y * .95, d.z * .97); },
  // a long oval
  oval: d => new V3(d.x * .95, d.y * 1.05, d.z * .97),
};
const nrm = (x, y, z) => new V3(x, y, z).normalize();
const EYE = s => nrm(s * .34, .13, .93), MOUTH = nrm(0, -.4, .92), NOSE = nrm(0, -.07, 1);
function svgAt(d) { const th = Math.acos(clamp(d.z, -1, 1)), ph = Math.atan2(d.y, d.x), r = .5 * Math.sin(th / 2);
  return [1000 * (.5 + r * Math.cos(ph)), 1000 * (.5 - r * Math.sin(ph))]; }

function poleSphere(ws, hs) {
  const g = new THREE.SphereGeometry(1, ws, hs); const p = g.attributes.position, uv = g.attributes.uv, n = p.count;
  const dir = [], tuv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i); dir.push(new V3(x, z, -y));
    const po = uv.getX(i) * 2 * PI, th = uv.getY(i) * PI;
    const cph = -Math.cos(po), sph = Math.sin(po), r = .5 * Math.sin(th / 2);
    tuv[i * 2] = .5 + r * cph; tuv[i * 2 + 1] = .5 + r * sph;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(tuv, 2)); g.userData.dir = dir; return g;
}
function shapeSphere(base, fn) {
  const g = base.clone(); const p = g.attributes.position, dir = base.userData.dir;
  for (let i = 0; i < p.count; i++) { const v = fn(dir[i]); p.setXYZ(i, v.x, v.y, v.z); }
  g.deleteAttribute('normal'); g.computeVertexNormals(); weldNormals(g); g.computeBoundingSphere(); return g;
}
function weldNormals(g) {
  const p = g.attributes.position, nA = g.attributes.normal, acc = new Map(), key = i => `${p.getX(i).toFixed(4)},${p.getY(i).toFixed(4)},${p.getZ(i).toFixed(4)}`;
  for (let i = 0; i < p.count; i++) { const k = key(i), a = acc.get(k) || acc.set(k, new V3()).get(k); a.x += nA.getX(i); a.y += nA.getY(i); a.z += nA.getZ(i); }
  for (let i = 0; i < p.count; i++) { const a = acc.get(key(i)).clone().normalize(); nA.setXYZ(i, a.x, a.y, a.z); }
}

// ---------------------------------------------------------------------------------------------------------------
// The faces: hand-written SVG. Ink #3b2516 everywhere, round joins, light from the upper left (rule 3).
const inkA = `stroke="${INK}" stroke-linecap="round" stroke-linejoin="round"`;
function brow(x, y, s, L, how) {
  // s: which eye (+1 = his left, drawn on the viewer's right). inner end = toward the middle of the face.
  const ix = x - s * 44, ox = x + s * 46;
  let d;
  if (how === 'scowl') d = `M${ox} ${y - 10} Q ${x} ${y - 18} ${ix} ${y + 14}`;
  else if (how === 'up') d = `M${ox} ${y + 8} Q ${x} ${y - 26} ${ix} ${y + 2}`;
  else if (how === 'flat') d = `M${ox} ${y + 2} Q ${x} ${y - 4} ${ix} ${y + 2}`;
  else if (how === 'soft') d = `M${ox} ${y + 6} Q ${x} ${y - 12} ${ix} ${y - 2}`;
  else if (how === 'raised') d = `M${ox} ${y + 4} Q ${x} ${y - 30} ${ix} ${y - 6}`;
  else d = s < 0 ? `M${ox} ${y + 2} Q ${x} ${y - 34} ${ix} ${y}` : `M${ox} ${y + 8} Q ${x} ${y - 18} ${ix} ${y + 6}`; // arch: one higher
  const w = L.browW || 15;
  return (L.browInk ? `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${w + (w > 20 ? 10 : 7)}" stroke-linecap="round"/>` : '')
    + `<path d="${d}" fill="none" stroke="${L.brow}" stroke-width="${w}" stroke-linecap="round"/>`;
}
// an almond eye with a lid in skin colour drawn down over it by `lid` px; iris shifted by dx
function almond(x, y, L, { w = 40, h = 30, lid = 14, dx = 0, low = 0 } = {}) {
  let f = `<path d="M${x - w} ${y + 2} Q ${x} ${y - h - 2} ${x + w} ${y + 2} Q ${x} ${y + h} ${x - w} ${y + 2} Z" fill="#fff" ${inkA} stroke-width="7"/>`;
  f += `<circle cx="${x + dx}" cy="${y + 5}" r="15" fill="${L.iris}"/><circle cx="${x + dx}" cy="${y + 5}" r="7.5" fill="#1b120c"/><circle cx="${x + dx - 5}" cy="${y}" r="4" fill="#fff"/>`;
  const ly = y + 1 - (h - lid);
  f += `<path d="M${x - w - 6} ${ly} Q ${x} ${ly - 14} ${x + w + 6} ${ly} L ${x + w + 10} ${y - h - 12} L ${x - w - 10} ${y - h - 12} Z" fill="${L.skin}"/>`;
  f += `<path d="M${x - w + 2} ${ly} Q ${x} ${ly - 13} ${x + w - 2} ${ly}" fill="none" ${inkA} stroke-width="8"/>`;
  if (low) f += `<path d="M${x - w - 6} ${y + h - low} Q ${x} ${y + h - low + 12} ${x + w + 6} ${y + h - low} L ${x + w + 8} ${y + h + 12} L ${x - w - 8} ${y + h + 12} Z" fill="${L.skin}"/>`
    + `<path d="M${x - w + 6} ${y + h - low} Q ${x} ${y + h - low + 9} ${x + w - 6} ${y + h - low}" fill="none" ${inkA} stroke-width="4" opacity=".6"/>`;
  return f;
}
function roundEye(x, y, L, { rx = 30, ry = 32, dx = 0, lid = true } = {}) {
  let f = `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="#fff" ${inkA} stroke-width="7"/>`;
  f += `<circle cx="${x + dx}" cy="${y + 4}" r="15" fill="${L.iris}"/><circle cx="${x + dx}" cy="${y + 4}" r="7.5" fill="#1b120c"/><circle cx="${x + dx - 5}" cy="${y - 2}" r="4.5" fill="#fff"/>`;
  if (lid) { f += `<path d="M${x - rx - 3} ${y - 8} Q ${x} ${y - 22} ${x + rx + 3} ${y - 8} L ${x + rx + 6} ${y - 40} L ${x - rx - 6} ${y - 40} Z" fill="${L.skin}"/>`;
    f += `<path d="M${x - rx - 1} ${y - 9} Q ${x} ${y - 21} ${x + rx + 1} ${y - 9}" fill="none" ${inkA} stroke-width="6"/>`; }
  return f;
}
// a spray of short dots over the jaw and upper lip (stubble), deterministic
function stubble(mx, my, col, op, n) {
  let f = `<g fill="${col}" opacity="${op}">`;
  for (let i = 0; i < n; i++) {
    const a = ((i * 0.618034) % 1) * 2 * PI, r = Math.sqrt(((i * 0.414214) % 1)) ;
    const x = mx + Math.cos(a) * r * 250, y = my + 30 + Math.sin(a) * r * 160;
    if (y < my - 46) continue;                                                   // not above the upper lip
    if (Math.abs(x - mx) < 90 && Math.abs(y - my) < 30) continue;                // not on the lips
    if (y < my + 10 && Math.abs(x - mx) > 120) continue;                         // not up the cheeks
    f += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(2.4 + (i % 3) * .6).toFixed(1)}"/>`;
  }
  return f + '</g>';
}
function lines(ey) { // forehead lines and crow's feet
  let f = `<g fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round" opacity=".3">`;
  f += `<path d="M420 ${ey - 128} Q 500 ${ey - 142} 580 ${ey - 128}"/><path d="M436 ${ey - 156} Q 500 ${ey - 168} 564 ${ey - 156}"/><path d="M452 ${ey - 182} Q 500 ${ey - 192} 548 ${ey - 182}"/></g>`;
  return f;
}
function crowsFeet(eyes) {
  let f = `<g fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round" opacity=".35">`;
  for (const [x, y, s] of eyes) for (const k of [-1, 0, 1]) f += `<path d="M${x + s * 52} ${y + k * 8} L ${x + s * 74} ${y + k * 18}"/>`;
  return f + '</g>';
}

function faceSVG(L, mood) {
  const kind = L.face;
  const [ex0, ey0] = svgAt(EYE(-1)), [ex1, ey1] = svgAt(EYE(1)), [mx, my] = svgAt(MOUTH);
  const eyes = [[ex0, ey0, -1], [ex1, ey1, 1]];
  let f = '';
  for (const [x, y, s] of eyes) f += `<ellipse cx="${x + s * 34}" cy="${y + 92}" rx="${kind === 'swoop' ? 62 : 50}" ry="34" fill="url(#bl)"/>`;
  f += `<ellipse cx="500" cy="860" rx="400" ry="140" fill="url(#jaw)"/>`;
  if (kind === 'swoop') f += `<g fill="none" stroke="${INK}" stroke-width="5" stroke-linecap="round" opacity=".45">
    <path d="M${mx - 118} ${my - 30} Q ${mx - 138} ${my + 30} ${mx - 96} ${my + 78}"/><path d="M${mx + 118} ${my - 30} Q ${mx + 138} ${my + 30} ${mx + 96} ${my + 78}"/></g>`;
  if (kind === 'dome') {
    const [sx, sy] = svgAt(nrm(-.32, .82, .48));
    f += `<ellipse cx="${sx}" cy="${sy}" rx="95" ry="46" transform="rotate(-24 ${sx} ${sy})" fill="url(#shine)"/>`;
    f += `<g fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round" opacity=".28"><path d="M430 ${ey0 - 118} Q 500 ${ey0 - 132} 570 ${ey0 - 118}"/><path d="M446 ${ey0 - 146} Q 500 ${ey0 - 158} 554 ${ey0 - 146}"/></g>`;
  }
  if (kind === 'pleased') { const [sx, sy] = svgAt(nrm(-.3, .85, .45)); f += `<ellipse cx="${sx}" cy="${sy}" rx="80" ry="40" transform="rotate(-24 ${sx} ${sy})" fill="url(#shine)"/>`; }
  if (L.lines) { f += lines(ey0); if (mood !== 'laugh') f += crowsFeet(eyes); }
  if (L.stubble) f += stubble(mx, my, '#4a3e36', .55, 900);
  if (L.whiteStubble) f += stubble(mx, my, '#f4f2ec', .55, 380);

  if (mood === 'laugh') {
    for (const [x, y, s] of eyes) {
      f += `<path d="M${x - 34} ${y + 10} Q ${x} ${y - 30} ${x + 34} ${y + 10}" fill="none" ${inkA} stroke-width="11"/>`;
      f += brow(x, y - 70, s, L, 'up');
    }
  } else if (mood === 'blink') {
    for (const [x, y, s] of eyes) {
      f += `<path d="M${x - 36} ${y + 2} Q ${x} ${y + 16} ${x + 36} ${y + 2}" fill="none" ${inkA} stroke-width="9"/>`;
      f += brow(x, y - 52, s, L, kind === 'swoop' ? 'scowl' : kind === 'quiet' || kind === 'older' ? 'flat' : 'arch');
    }
  } else if (mood === 'dizzy') {
    for (const [x, y, s] of eyes) {
      f += `<circle cx="${x}" cy="${y}" r="34" fill="#fff" ${inkA} stroke-width="7"/>`;
      let d = ''; for (let a = 0; a < PI * 5.2; a += .3) { const r = 2 + a * 1.75; d += (d ? ' L ' : 'M') + (x + s * Math.cos(a) * r).toFixed(1) + ' ' + (y + Math.sin(a) * r).toFixed(1); }
      f += `<path d="${d}" fill="none" ${inkA} stroke-width="5"/>`;
      f += brow(x, y - 62 + s * 8, s, L, 'up');
    }
  } else for (const [x, y, s] of eyes) {
    const inner = -s;
    if (kind === 'swoop') { // the smug squint (lookbook)
      f += `<path d="M${x - 40} ${y + 2} Q ${x} ${y - 32} ${x + 40} ${y + 2} Q ${x} ${y + 30} ${x - 40} ${y + 2} Z" fill="#fff" ${inkA} stroke-width="7"/>`;
      f += `<circle cx="${x + inner * 4}" cy="${y + 5}" r="15" fill="${L.iris}"/><circle cx="${x + inner * 4}" cy="${y + 5}" r="7.5" fill="#1b120c"/><circle cx="${x + inner * 4 - 5}" cy="${y}" r="4" fill="#fff"/>`;
      f += `<path d="M${x - 46} ${y + 1} Q ${x} ${y - 14} ${x + 46} ${y + 1} L ${x + 50} ${y - 40} L ${x - 50} ${y - 40} Z" fill="${L.skin}"/>`;
      f += `<path d="M${x - 42} ${y + 1} Q ${x} ${y - 13} ${x + 42} ${y + 1}" fill="none" ${inkA} stroke-width="8"/>`;
      f += brow(x, y - 52, s, L, 'scowl');
    } else if (kind === 'dome') { // round, bright, pleased eyes behind the glasses (lookbook)
      f += roundEye(x, y, L, { dx: inner * 3 });
      f += brow(x, y - 62, s, L, 'arch');
    } else if (kind === 'smirk') { // half-lidded, one brow up
      f += almond(x, y, L, { w: 38, h: 28, lid: 16, dx: inner * 3 });
      f += brow(x, y - 54 - (s < 0 ? 12 : 0), s, L, s < 0 ? 'raised' : 'flat');
    } else if (kind === 'older') { // narrow, pleased-with-himself eyes, straight white brows
      f += almond(x, y, L, { w: 38, h: 26, lid: 14, dx: inner * 2, low: 10 });
      f += brow(x, y - 50, s, L, 'flat');
    } else if (kind === 'pleased') { // small round eyes, high brows
      f += roundEye(x, y, L, { rx: 26, ry: 26, dx: inner * 2 });
      f += brow(x, y - 64, s, L, 'raised');
    } else if (kind === 'smile') { // soft, kind eyes, the cheeks lifting them
      f += almond(x, y, L, { w: 36, h: 26, lid: 14, low: 9 });
      f += `<path d="M${x - 34} ${y + 40} Q ${x} ${y + 52} ${x + 34} ${y + 40}" fill="none" ${inkA} stroke-width="4" opacity=".45"/>`;
      f += brow(x, y - 52, s, L, 'soft');
    } else if (kind === 'grin') { // wide round eyes, short straight brows
      f += roundEye(x, y, L, { rx: 32, ry: 34, dx: inner * 2, lid: false });
      f += brow(x, y - 66, s, L, 'flat');
    } else if (kind === 'quiet') { // eyes off to one side, level brows: watching
      f += almond(x, y, L, { w: 38, h: 28, lid: 15, dx: 14 });
      f += brow(x, y - 52, s, L, 'flat');
    }
  }

  // the mouth
  if (mood === 'laugh') {
    const w = kind === 'swoop' ? 92 : kind === 'grin' ? 108 : 96, top = my - 30, bot = my + 92;
    const D = `M${mx - w} ${top} Q ${mx} ${top + 22} ${mx + w} ${top} Q ${mx + w * .86} ${bot - 6} ${mx} ${bot} Q ${mx - w * .86} ${bot - 6} ${mx - w} ${top} Z`;
    f += `<clipPath id="m"><path d="${D}"/></clipPath><path d="${D}" fill="#5a1717"/>`;
    f += `<g clip-path="url(#m)"><rect x="${mx - w}" y="${top - 10}" width="${2 * w}" height="44" fill="#fffaf0"/><ellipse cx="${mx}" cy="${bot + 4}" rx="${w * .55}" ry="44" fill="#e0607a"/></g>`;
    f += `<path d="${D}" fill="none" ${inkA} stroke-width="8"/>`;
    for (const s of [-1, 1]) f += `<path d="M${mx + s * (w + 4)} ${top - 22} Q ${mx + s * (w + 22)} ${top + 6} ${mx + s * (w + 8)} ${top + 34}" fill="none" ${inkA} stroke-width="5" opacity=".55"/>`;
  } else if (mood === 'dizzy') {
    let d = ''; for (let x = -64; x <= 64; x += 4) d += (d ? ' L ' : 'M') + (mx + x) + ' ' + (my + 14 + Math.sin(x / 10) * 10).toFixed(1);
    f += `<path d="${d}" fill="none" ${inkA} stroke-width="8"/>`;
  } else if (kind === 'swoop') { // the pout (lookbook)
    f += `<ellipse cx="${mx}" cy="${my + 50}" rx="66" ry="14" fill="${INK}" opacity=".18"/>`;
    f += `<path d="M${mx - 64} ${my + 6} Q ${mx - 40} ${my - 40} ${mx} ${my - 24} Q ${mx + 40} ${my - 40} ${mx + 64} ${my + 6} Q ${mx + 40} ${my + 56} ${mx} ${my + 52} Q ${mx - 40} ${my + 56} ${mx - 64} ${my + 6} Z" fill="#cf4a3e" ${inkA} stroke-width="8"/>`;
    f += `<path d="M${mx - 40} ${my + 4} Q ${mx - 18} ${my - 6} ${mx} ${my + 2} Q ${mx + 18} ${my - 6} ${mx + 40} ${my + 4}" fill="none" ${inkA} stroke-width="7"/>`;
    f += `<ellipse cx="${mx - 18}" cy="${my + 26}" rx="18" ry="8" fill="#fff" opacity=".35"/>`;
    for (const s of [-1, 1]) f += `<path d="M${mx + s * 74} ${my + 6} Q ${mx + s * 90} ${my + 26} ${mx + s * 86} ${my + 50}" fill="none" ${inkA} stroke-width="6" opacity=".65"/>`;
    f += `<path d="M${mx - 38} ${my + 118} Q ${mx} ${my + 134} ${mx + 38} ${my + 118}" fill="none" ${inkA} stroke-width="5" opacity=".4"/>`;
  } else if (kind === 'dome' || kind === 'grin') { // a wide, closed, very pleased grin with teeth
    const w = kind === 'grin' ? 104 : 96, D = `M${mx - w} ${my - 22} Q ${mx} ${my + 6} ${mx + w} ${my - 22} Q ${mx + w * .7} ${my + 46} ${mx} ${my + 50} Q ${mx - w * .7} ${my + 46} ${mx - w} ${my - 22} Z`;
    f += `<clipPath id="m"><path d="${D}"/></clipPath><path d="${D}" fill="#4a1414"/>`;
    f += `<g clip-path="url(#m)"><rect x="${mx - w}" y="${my - 30}" width="${2 * w}" height="62" fill="#fffaf0"/>`;
    for (let i = -4; i <= 4; i++) f += `<path d="M${mx + i * 21} ${my - 30} L ${mx + i * 21} ${my + 32}" stroke="#d9cbb5" stroke-width="3"/>`;
    f += `</g><path d="${D}" fill="none" ${inkA} stroke-width="7"/>`;
    for (const s of [-1, 1]) f += `<path d="M${mx + s * (w + 6)} ${my - 36} Q ${mx + s * (w + 20)} ${my - 16} ${mx + s * (w + 8)} ${my + 6}" fill="none" ${inkA} stroke-width="5" opacity=".6"/>`;
  } else if (kind === 'smirk') { // thin, lifted on his left, a dimple at the lifted end
    f += `<path d="M${mx - 58} ${my + 12} Q ${mx} ${my + 30} ${mx + 62} ${my - 10}" fill="none" ${inkA} stroke-width="8"/>`;
    f += `<path d="M${mx + 64} ${my - 16} Q ${mx + 80} ${my - 4} ${mx + 72} ${my + 14}" fill="none" ${inkA} stroke-width="5" opacity=".55"/>`;
    f += `<path d="M${mx - 30} ${my + 58} Q ${mx} ${my + 68} ${mx + 30} ${my + 58}" fill="none" ${inkA} stroke-width="4" opacity=".35"/>`;
  } else if (kind === 'older') { // a tight closed smile, one corner higher
    f += `<path d="M${mx - 60} ${my + 4} Q ${mx} ${my + 22} ${mx + 64} ${my - 14}" fill="none" ${inkA} stroke-width="8"/>`;
    for (const s of [-1, 1]) f += `<path d="M${mx + s * 86} ${my - 52} Q ${mx + s * 104} ${my - 14} ${mx + s * 90} ${my + 26}" fill="none" ${inkA} stroke-width="4" opacity=".4"/>`;
  } else if (kind === 'pleased') { // a small tight smile, corners tucked in
    f += `<path d="M${mx - 56} ${my - 4} Q ${mx} ${my + 30} ${mx + 56} ${my - 4}" fill="none" ${inkA} stroke-width="8"/>`;
    for (const s of [-1, 1]) f += `<path d="M${mx + s * 52} ${my - 14} Q ${mx + s * 66} ${my - 4} ${mx + s * 58} ${my + 8}" fill="none" ${inkA} stroke-width="5" opacity=".6"/>`;
  } else if (kind === 'smile') { // a kind, wide closed smile
    f += `<path d="M${mx - 74} ${my - 10} Q ${mx} ${my + 40} ${mx + 74} ${my - 10}" fill="none" ${inkA} stroke-width="8"/>`;
    for (const s of [-1, 1]) f += `<path d="M${mx + s * 84} ${my - 30} Q ${mx + s * 96} ${my - 8} ${mx + s * 84} ${my + 14}" fill="none" ${inkA} stroke-width="5" opacity=".5"/>`;
  } else { // quiet: a small flat mouth
    f += `<path d="M${mx - 40} ${my + 4} Q ${mx} ${my + 8} ${mx + 40} ${my + 2}" fill="none" ${inkA} stroke-width="8"/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000" viewBox="0 0 1000 1000">
<defs>
  <radialGradient id="bl"><stop offset="0" stop-color="${L.cheek}" stop-opacity=".42"/><stop offset="1" stop-color="${L.cheek}" stop-opacity="0"/></radialGradient>
  <radialGradient id="jaw"><stop offset="0" stop-color="#7a3416" stop-opacity=".2"/><stop offset=".45" stop-color="#7a3416" stop-opacity=".12"/><stop offset="1" stop-color="#7a3416" stop-opacity="0"/></radialGradient>
  <radialGradient id="shine"><stop offset="0" stop-color="#fff" stop-opacity=".75"/><stop offset=".6" stop-color="#fff" stop-opacity=".25"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
</defs>
<rect width="1000" height="1000" fill="${L.skin}"/>${f}</svg>`;
}

// The body texture, painted on the body's lathe UVs: u goes round (front at u=.5), v goes up (canvas top = the collar).
function suitSVG(L) {
  const cx = 512, bow = !!L.bow, vBot = bow ? 190 : 215;
  let s = `<rect width="1024" height="512" fill="url(#cloth)"/>`;
  s += `<rect x="0" y="0" width="190" height="512" fill="${L.suitLo}" opacity=".35"/><rect x="834" y="0" width="190" height="512" fill="${L.suitLo}" opacity=".35"/>`;
  if (L.outfit === 'tee' || L.outfit === 'sweater') { // no jacket: a round neck, a hem; the sweater ribbed
    s += `<ellipse cx="${cx}" cy="0" rx="150" ry="70" fill="${L.suitLo}" stroke="${INK}" stroke-width="5"/><ellipse cx="${cx}" cy="0" rx="118" ry="48" fill="${L.skin}"/>`;
    s += `<path d="M${cx - 118} 2 Q ${cx} 92 ${cx + 118} 2" fill="none" stroke="${INK}" stroke-width="4" opacity=".6"/>`;
    if (L.outfit === 'sweater') { for (let x = 6; x < 1024; x += 14) s += `<path d="M${x} 430 L ${x} 512" stroke="${INK}" stroke-width="3" opacity=".22"/>`;
      s += `<path d="M0 430 L 1024 430" stroke="${INK}" stroke-width="4" opacity=".45"/>`;
      for (let x = cx - 108; x <= cx + 108; x += 14) s += `<path d="M${x} 0 L ${x + (x - cx) * .12} ${46 - Math.abs(x - cx) * .2}" stroke="${INK}" stroke-width="2.5" opacity=".25"/>`; }
    else s += `<path d="M${cx - 300} 470 Q ${cx} 482 ${cx + 300} 470" stroke="${INK}" stroke-width="4" fill="none" opacity=".3"/>`;
    s += `<rect x="0" y="474" width="1024" height="38" fill="${L.suitLo}" opacity=".55"/>`;
  } else {
    const hw = bow ? 70 : 58;
    if (L.inner === 'vest') { // a blue waistcoat between the lapels, a white shirt open at the neck, gold-white buttons
      s += `<path d="M${cx - 128} 0 L ${cx + 128} 0 L ${cx + 70} 470 L ${cx - 70} 470 Z" fill="${L.waistcoat}" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>`;
      s += `<path d="M${cx - 50} 0 L ${cx + 50} 0 L ${cx} 120 Z" fill="${L.shirt}"/>`;
      for (const k of [-1, 1]) s += `<path d="M${cx + k * 14} 0 L ${cx + k * 58} 0 L ${cx + k * 34} 48 Z" fill="#fff" ${inkA} stroke-width="3"/>`;
      for (let i = 0; i < 4; i++) s += `<circle cx="${cx}" cy="${170 + i * 66}" r="8" fill="${L.button}" stroke="${INK}" stroke-width="3"/>`;
    } else {
      s += `<path d="M${cx - hw} 0 L ${cx + hw} 0 L ${cx} ${vBot} Z" fill="${L.shirt}"/>`;
      if (L.inner === 'tee') s += `<path d="M${cx - 44} 0 Q ${cx} 34 ${cx + 44} 0" fill="none" stroke="#3a3b44" stroke-width="7"/>`;
      if (L.inner === 'open') { s += `<path d="M${cx - 30} 0 L ${cx + 30} 0 L ${cx} 70 Z" fill="${L.skin}"/>`;
        for (const k of [-1, 1]) s += `<path d="M${cx + k * 18} 0 L ${cx + k * 62} 0 L ${cx + k * 30} 62 Z" fill="#fff" ${inkA} stroke-width="3"/>`; }
    }
    const lap = L.inner === 'vest' ? 128 : hw;
    for (const k of [-1, 1]) s += `<path d="M${cx + k * lap} 0 L ${cx + k * (lap + 70)} 0 L ${cx + k * (lap + 46)} 70 L ${cx + k * (lap + 70)} 92 L ${cx + k * (L.inner === 'vest' ? 78 : 14)} ${L.inner === 'vest' ? 470 : vBot + 18} L ${cx + k * (L.inner === 'vest' ? 70 : 0)} ${L.inner === 'vest' ? 470 : vBot} Z" fill="${L.suitLo}" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>`;
    // a light edge down each lapel's outer fold (light from the upper left: brighter on his right, the viewer's left)
    const hi = '#' + new THREE.Color(L.suitHi).lerp(new THREE.Color(0xffffff), .28).getHexString();
    for (const k of [-1, 1]) { const x0 = L.inner === 'vest' ? 78 : 14, yB = L.inner === 'vest' ? 470 : vBot + 18;
      s += `<path d="M${cx + k * (lap + 64)} 4 L ${cx + k * (lap + 42)} 68 L ${cx + k * (lap + 62)} 92 L ${cx + k * (x0 + 8)} ${yB - 6}" fill="none" stroke="${hi}" stroke-width="${k < 0 ? 7 : 4}" stroke-linecap="round" stroke-linejoin="round" opacity="${k < 0 ? .85 : .5}"/>`; }
    // two soft folds at the sides of the jacket
    for (const k of [-1, 1]) s += `<path d="M${cx + k * 250} 150 Q ${cx + k * 236} 300 ${cx + k * 262} 450" fill="none" stroke="${hi}" stroke-width="5" stroke-linecap="round" opacity=".35"/>`;
    if (L.inner !== 'vest') { for (const y of [vBot + 58, vBot + 118]) s += `<circle cx="${cx + 4}" cy="${y}" r="8" fill="${L.button}" stroke="${INK}" stroke-width="3"/>`;
      s += `<path d="M${cx} ${vBot} L ${cx + 4} 512" stroke="${INK}" stroke-width="4" opacity=".55"/>`; }
    s += `<path d="M${cx + 62} 132 L ${cx + 112} 132" stroke="${INK}" stroke-width="5" stroke-linecap="round"/>`;
    if (L.pocket) s += `<path d="M${cx + 66} 132 L ${cx + 76} 112 L ${cx + 88} 124 L ${cx + 98} 110 L ${cx + 106} 132 Z" fill="${L.pocket}" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>`;
    for (const k of [-1, 1]) s += `<path d="M${cx + k * 70} 352 L ${cx + k * 136} 352" stroke="${INK}" stroke-width="5" stroke-linecap="round" opacity=".7"/>`;
    s += `<rect x="0" y="474" width="1024" height="38" fill="${L.suitLo}" opacity=".55"/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="512" viewBox="0 0 1024 512">
<defs><linearGradient id="cloth" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${L.suitHi}"/><stop offset=".55" stop-color="${L.suit}"/><stop offset="1" stop-color="${L.suitLo}"/></linearGradient></defs>${s}</svg>`;
}

// SVG -> canvas texture, synchronously: the canvas starts as the base colour and is drawn when the SVG decodes.
const texCache = new Map(), pending = [];
function svgTexture(key, svg, w, h, base) {
  if (texCache.has(key)) return texCache.get(key);
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = base; g.fillRect(0, 0, w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = lite ? 2 : 8; t.wrapS = THREE.RepeatWrapping;
  const img = new Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  const p = img.decode().then(() => { g.drawImage(img, 0, 0, w, h); t.needsUpdate = true; }).catch(e => console.warn('bobble: face', key, e?.message || e));
  pending.push(p); texCache.set(key, t); return t;
}
const FACE_RES = lite ? 512 : 1024;
const MOODS = ['smug', 'blink', 'laugh', 'dizzy'];
function facesFor(id) { const L = lookOf(id); const o = {}; for (const m of MOODS) o[m] = svgTexture(`face-${id}-${m}`, faceSVG(L, m), FACE_RES, FACE_RES, L.skin); return o; }
const suitFor = id => { const L = lookOf(id); return svgTexture(`suit-${id}`, suitSVG(L), FACE_RES, FACE_RES / 2, L.suit); };
export function warmBobbles(ids = Object.keys(LOOKS).filter(k => k !== 'default')) {
  for (const id of ids) { facesFor(id); suitFor(id); }
  return Promise.all(pending.splice(0));
}

// ---------------------------------------------------------------------------------------------------------------
// Materials. Skin gets a softer, lighter ramp (faces never go muddy) and a warm cel rim on the sun side (lookbook).
const SKIN_RAMP = toonRamp({ levels: [.64, .86, 1], edges: [.3, .5], soft: .13 });   // wide soft steps: the face shades in a smooth falloff, never a hard band
const CLOTH_RAMP = toonRamp({ levels: [.42, .72, 1], edges: [.38, .6], soft: .03 });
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
const GR = lite ? false : undefined;   // lite: no grain on the small cloth parts
const skinMat = (c, o = {}) => rim(toonMat(c, { ramp: SKIN_RAMP, grain: lite ? false : { amount: .035, scale: 9, ramp: .03 }, ...o }), .55);
// Dark cloth keeps its form in shadow: a fill of its own colour (lift, from how dark it is) so a black or navy suit is never a
// flat hole, and a stronger rim. tone: the colour the lift is judged by (the suit colour, for the white-tinted mapped body).
const liftOf = c => { const k = new THREE.Color(c); return clamp(.3 - 1.1 * (.2126 * k.r + .7152 * k.g + .0722 * k.b), .1, .3); };
const clothMat = (c, o = {}, tone = c) => { const lift = liftOf(tone);
  const m = toonMat(c, { ramp: CLOTH_RAMP, grain: GR ?? { amount: .08, scale: 14, ramp: .05 }, emissive: new THREE.Color(c).multiplyScalar(lift), emissiveMap: o.map || null, ...o });
  return rim(m, .35 + lift); };
const hairMat = (c, o = {}) => rim(toonMat(c, { ramp: CLOTH_RAMP, grain: lite ? false : { amount: .07, scale: 30, ramp: .03 }, ...o }), .6);
const flatMat = c => toonMat(c, { ramp: CLOTH_RAMP, grain: false });

// ---------------------------------------------------------------------------------------------------------------
// Geometry helpers (lookbook)
function bodyProfile(L) {
  const S = [0, .05, .15, .32, .5, .68, .84, .94, 1], R = [0, .2, .33, .43, .45, .42, .34, .22, 0].map(r => r * L.rMax / .45);
  const pts = S.map((s, i) => new THREE.Vector2(R[i], L.y0 + s * (L.y1 - L.y0)));
  return new THREE.SplineCurve(pts).getPoints(40).map(p => new THREE.Vector2(Math.max(p.x, 0), p.y));
}
function rAt(prof, y) { for (let i = 1; i < prof.length; i++) if (prof[i].y >= y) { const a = prof[i - 1], b = prof[i]; return lerp(a.x, b.x, (y - a.y) / Math.max(b.y - a.y, 1e-6)); } return 0; }
const bellyAt = (L, y) => L.belly * Math.sin(PI * clamp((y - L.y0) / (L.y1 - L.y0) * 1.15, 0, 1));
function bodyGeometry(L, prof, segs) {
  const g = new THREE.LatheGeometry(prof, segs, -PI, 2 * PI); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), r = Math.hypot(x, z);
    if (z > 0 && r > 1e-4) p.setZ(i, z + bellyAt(L, y) * Math.pow(z / r, 2)); }
  g.deleteAttribute('normal'); g.computeVertexNormals(); weldNormals(g); return g;
}
function bodyPoint(L, prof, x, y, out) {
  const r = rAt(prof, y), z0 = Math.sqrt(Math.max(r * r - x * x, 0)), z = z0 + bellyAt(L, y) * (r > 0 ? (z0 / r) ** 2 : 0);
  const n = new V3(x, 0, z0 || 1e-3).normalize(); return new V3(x, y, z).addScaledVector(n, out);
}
function tieGeometry(L, prof, yA, yB, w, th, nY = 24, nX = 4) {
  const pos = [], idx = [], rows = nY + 1, cols = nX + 1;
  for (const layer of [0, 1]) for (let j = 0; j < rows; j++) { const t = j / nY, y = lerp(yA, yB, t), hw = w(t);
    for (let i = 0; i < cols; i++) { const x = lerp(-hw, hw, i / nX); const p = bodyPoint(L, prof, x, y, layer ? .006 : .006 + th); pos.push(p.x, p.y, p.z); } }
  const at = (l, j, i) => l * rows * cols + j * cols + i;
  for (let j = 0; j < nY; j++) for (let i = 0; i < nX; i++) {
    const a = at(0, j, i), b = at(0, j, i + 1), c = at(0, j + 1, i), d = at(0, j + 1, i + 1); idx.push(a, c, b, b, c, d);
    const A = at(1, j, i), B = at(1, j, i + 1), C = at(1, j + 1, i), D = at(1, j + 1, i + 1); idx.push(A, B, C, B, D, C); }
  for (let j = 0; j < nY; j++) for (const i of [0, nX]) { const f = i === 0; const a = at(0, j, i), b = at(0, j + 1, i), c = at(1, j, i), d = at(1, j + 1, i);
    if (f) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c); }
  for (const j of [0, nY]) for (let i = 0; i < nX; i++) { const a = at(0, j, i), b = at(0, j, i + 1), c = at(1, j, i), d = at(1, j, i + 1);
    if (j === 0) idx.push(a, b, c, b, d, c); else idx.push(a, c, b, b, c, d); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
function sweep(points, prof, { segs = 48, radial = 12, centre = new V3() } = {}) {
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal'); const pos = [], idx = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, P = curve.getPointAt(t), T = curve.getTangentAt(t), up0 = P.clone().sub(centre).normalize();
    const side = new V3().crossVectors(T, up0).normalize(), up = new V3().crossVectors(side, T).normalize(); const [w, h, lift] = prof(t);
    for (let k = 0; k < radial; k++) { const a = k / radial * 2 * PI, c = Math.cos(a), s = Math.sin(a);
      const q = P.clone().addScaledVector(side, c * w).addScaledVector(up, s * h * (s > 0 ? 1 : .35) + (lift || 0)); pos.push(q.x, q.y, q.z); }
  }
  for (let i = 0; i < segs; i++) for (let k = 0; k < radial; k++) { const a = i * radial + k, b = i * radial + (k + 1) % radial, c = a + radial, d = b + radial; idx.push(a, c, b, b, c, d); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
const geoCache = new Map(); const gmemo = (k, fn) => { if (!geoCache.has(k)) geoCache.set(k, fn()); return geoCache.get(k); };
const sphereGeo = (ws, hs) => gmemo(`sph${ws}x${hs}`, () => new THREE.SphereGeometry(1, ws, hs));
function starGeometry() { return gmemo('star', () => { const s = new THREE.Shape(); for (let i = 0; i < 10; i++) { const a = PI / 2 + i * PI / 5, r = i % 2 ? .42 : 1; const x = Math.cos(a) * r, y = Math.sin(a) * r; i ? s.lineTo(x, y) : s.moveTo(x, y); }
  s.closePath(); const g = new THREE.ExtrudeGeometry(s, { depth: .3, bevelEnabled: false }); g.translate(0, 0, -.15); return g; }); }
function lensGlint() { return gmemo('glint', () => {
  const n = 128, c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d');
  g.fillStyle = 'rgba(235,245,255,.16)'; g.beginPath(); g.arc(n / 2, n / 2, n / 2, 0, 2 * PI); g.fill();
  g.strokeStyle = 'rgba(255,255,255,.85)'; g.lineCap = 'round'; g.lineWidth = 9; g.beginPath(); g.moveTo(n * .28, n * .52); g.lineTo(n * .52, n * .26); g.stroke();
  g.lineWidth = 5; g.beginPath(); g.moveTo(n * .38, n * .66); g.lineTo(n * .66, n * .37); g.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; }); }

// Hair strands, painted in the head's pole UVs: every stroke runs along a meridian from the face pole, so on the crown and
// round the back they read as hair combed back. Light grey on near-white: the hair colour comes from the vertex colours.
function strandTex() { return gmemo('strands', () => {
  const n = lite ? 256 : 512, c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d');
  g.fillStyle = 'rgb(246,246,246)'; g.fillRect(0, 0, n, n); g.lineCap = 'round';
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < (lite ? 700 : 1800); i++) {
    const ph = rnd() * 2 * PI, r0 = .05 + .44 * Math.sqrt(rnd()), len = .025 + .06 * rnd(), bend = (rnd() - .5) * .25, dark = rnd() < .78;
    g.strokeStyle = dark ? `rgba(70,55,45,${(.12 + .12 * rnd()).toFixed(2)})` : `rgba(255,255,255,${(.5 + .4 * rnd()).toFixed(2)})`;
    g.lineWidth = (dark ? 1.3 + 1.6 * rnd() : 1 + rnd()) * n / 512; g.beginPath();
    for (let k = 0; k <= 6; k++) { const t = k / 6, r = Math.min(.5, r0 + len * t), a = ph + bend * t * t;
      const x = n * (.5 + r * Math.cos(a)), y = n * (.5 + r * Math.sin(a)); k ? g.lineTo(x, y) : g.moveTo(x, y); }
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = lite ? 2 : 8; return t; }); }
// A hair cap: the pole sphere pushed out inside its hairline mask, with its colour baked into the vertices. The hairline
// gets a darker edge (a drawn line where the hair meets the skin) and tint(d) may grey the temples.
function hairCap(hairBase, shape, R, mask, outFn, colour, tint, { rise = [-.05, .04], edge = .62 } = {}) {
  const geo = shapeSphere(hairBase, d => { const t = ss(mask(d), rise[0], rise[1]); return shape(d).multiplyScalar(R * lerp(.97, outFn(d), t)); });
  const dir = hairBase.userData.dir, base = new THREE.Color(colour), c = new THREE.Color(), col = new Float32Array(dir.length * 3);
  dir.forEach((d, i) => { c.copy(base); if (tint) tint(d, c); c.multiplyScalar(lerp(edge, 1, ss(mask(d), -.01, .12)));
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; });
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); return { geo, c: 0xffffff, vc: true };
}

// The per-id geometry (built once, shared by every copy of him).
function geometryFor(id) {
  return gmemo(`geo-${id}`, () => {
    const L = lookOf(id), R = L.R, q = lite ? .6 : 1, seg = n => Math.max(6, Math.round(n * q)), shape = HEAD_SHAPE[L.head] || HEAD_SHAPE.round;
    const prof = bodyProfile(L), base = poleSphere(seg(64), seg(48)), hairBase = poleSphere(seg(96), seg(72));
    const G = { prof, body: bodyGeometry(L, prof, seg(40)), head: shapeSphere(base, d => shape(d).multiplyScalar(R)), hair: [] };
    const knotY = L.y1 - .07;
    if (L.tie) { const yA = knotY - .045, yB = L.tieLong ? L.y0 + .1 : L.y0 + .34;
      G.tie = tieGeometry(L, prof, yA, yB, t => t < .06 ? lerp(.03, .04, t / .06) : t < .9 ? lerp(.04, .072, (t - .06) / .84) : .072 * (1 - (t - .9) / .1) + .0001, .018); }
    // hair
    if (L.hair === 'swoop') {
      const mask = d => d.y - (.08 + .42 * d.z - .1 * Math.max(-d.z, 0));
      G.hair.push(hairCap(hairBase, shape, R, mask, d => 1.07 + .14 * ss(d.y, .25, .9) * ss(d.z, -.3, .7) + .06 * ss(d.x, -.3, .9) * ss(d.y, .1, .7), L.hairC));
      const c = new V3(), P = (x, y, z) => new V3(x, y, z).multiplyScalar(R);
      G.hair.push({ geo: sweep([P(-.66, .52, -.5), P(-.6, 1.02, .05), P(-.12, 1.3, .46), P(.42, 1.2, .7), P(.84, .94, .6), P(1.0, .66, .36)],
        t => [R * (.14 + .46 * Math.sin(PI * Math.min(1, t * 1.05)) ** .7), R * (.08 + .2 * Math.sin(PI * t)), 0], { segs: seg(56), radial: seg(14), centre: c }), c: 0xffe877 });
      const cc = P(.5, .86, .86), curl = [];
      for (let i = 0; i <= 14; i++) { const u = i / 14, a = .4 - u * 2.1 * PI, r = R * lerp(.34, .07, u); curl.push(new V3(cc.x + r * Math.cos(a), cc.y + r * Math.sin(a), cc.z + R * .06 * u)); }
      G.hair.push({ geo: sweep(curl, t => [R * lerp(.14, .06, t), R * lerp(.09, .04, t), 0], { segs: seg(48), radial: seg(10), centre: cc.clone().add(new V3(0, 0, -R * .6)) }), c: 0xffe877 });
    } else if (L.hair === 'fringe' || L.hair === 'captain') { // a band round the back from temple to temple, at ear height
      const [top, out] = L.fringe || [.24, 1.055];
      // Behind the ears and round the back only (the ears sit on skin in front of it), the three edges soft-minimised so the
      // corners round off, the bottom edge wavy, and the band rising over a wide rim instead of a cliff: at .3 in front of the
      // ear, with hard edges and the strand map, it read in the heist as a plank or a card stuck over the ear (playtest 11/24).
      const smin = (a, b, c, k = .05) => -k * Math.log(Math.exp(-a / k) + Math.exp(-b / k) + Math.exp(-c / k));
      const mask = d => { const az = Math.atan2(d.x, -d.z);
        return smin(d.y + .24 + .035 * Math.sin(az * 7 + 1.3), top - d.y + .08 * Math.min(d.z, 0), -.24 - d.z + .22 * (d.y - top)); };
      // a little lift and ruffle at the top of the band so it reads as hair, not a hat brim
      G.hair.push({ ...hairCap(hairBase, shape, R, mask, d => out + .025 * ss(d.y, top - .2, top) * (.6 + .4 * Math.sin(Math.atan2(d.x, -d.z) * 9)), L.hairC, null,
        { rise: [-.03, .1], edge: .84 }), plain: true });
    } else { // short: a cap high on the forehead, low at the nape; a lift at the front
      const [puff, lift] = L.puff || [1.06, .05];
      // the hairline: high on the forehead, recessed at the temples, down over the ears' tops, low at the nape
      const mask = d => d.y - (.12 + .36 * d.z - .14 * Math.max(-d.z, 0) + .12 * ss(Math.abs(d.x), .25, .55) * ss(d.z, .1, .7));
      const grey = L.greyC ? new THREE.Color(L.greyC) : null;   // grey at the temples and over the ears
      G.hair.push(hairCap(hairBase, shape, R, mask, d => puff + lift * ss(d.y, .3, .9) * ss(d.z, -.2, .8), L.hairC,
        grey && ((d, c) => c.lerp(grey, ss(Math.abs(d.x), .5, .8) * (1 - ss(d.y, .3, .62))))));
      if (L.hair === 'curls') { // little curls over the cap and along the hairline, one instanced mesh
        const pts = [], n = lite ? 60 : 130;
        for (let i = 0; i < n; i++) { const y = 1 - (i + .5) / n * 1.3, r = Math.sqrt(Math.max(0, 1 - y * y)), a = i * 2.39996;
          const d = new V3(Math.cos(a) * r, y, Math.sin(a) * r); if (mask(d) < .03) continue; pts.push(d); }
        for (let i = -4; i <= 4; i++) { const d = nrm(i * .17, .5 + .14 * (1 - Math.abs(i) / 4), .86); pts.push(d); }
        G.curls = pts.map(d => shape(d).multiplyScalar(R * (puff + .01)));
      }
    }
    return G;
  });
}

// ---------------------------------------------------------------------------------------------------------------
// One billionaire.
export function makeBobble(id = 'trump', { scale = 1, mountProps } = {}) {
  const L = lookOf(id), R = L.R, size = L.size || 1, G = geometryFor(id), prof = G.prof, q = lite ? .6 : 1, seg = n => Math.max(6, Math.round(n * q));
  const ink = (m, o = {}) => { if (!lite || o.always) inkOutline(m, { px: 2.4, maxWorld: .028, ...o }); return m; };
  // Only the legs and shoes take shadows: the big head's own shadow on the egg body (and an arm's on the face) read as
  // blotches and seams, never as form; the ramp and rim shade him, the blob and the cast shadow ground him.
  const add = (parent, geo, mat, o = {}) => { const m = new THREE.Mesh(geo, mat); m.castShadow = !lite && o.cast !== false; m.receiveShadow = !!o.recv; parent.add(m); if (o.ink !== false) ink(m, o); return m; };
  const sph = (parent, mat, sx, sy, sz, x, y, z, o) => { const m = add(parent, sphereGeo(seg(16), seg(10)), mat, o); m.scale.set(sx, sy, sz); m.position.set(x, y, z); return m; };

  const root = new THREE.Group(); root.name = 'boss-bobble-' + id;
  const shadow = blobShadow({ radius: .62 * size, opacity: .5, squash: .8 }); shadow.position.y = .012; root.add(shadow);
  const rig = new THREE.Group(); rig.scale.setScalar(size); root.add(rig);                    // fall and hop pivot, at the feet
  const HY = L.y0 + .06, hips = new THREE.Group(); hips.position.y = HY; rig.add(hips);      // roll and lean pivot
  const body = new THREE.Group(); body.position.y = -HY; hips.add(body);
  const skinC = new THREE.Color(L.skin).getHex(), suitC = new THREE.Color(L.suit).getHex();

  add(body, G.body, clothMat(0xffffff, { map: suitFor(id) }, L.suit), { always: true });
  // the tie, from a pivot at the knot. The pivot sits at (0, .5, .215) in its holder: takedowns.js finds it there.
  const knot = bodyPoint(L, prof, 0, L.y1 - .07, 0), tieHolder = new THREE.Group(); tieHolder.position.set(knot.x, knot.y - .5, knot.z - .215); body.add(tieHolder);
  const tie = new THREE.Group(); tie.position.set(0, .5, .215); tieHolder.add(tie);
  if (L.tie) {
    const tieM = clothMat(L.tie), g = add(tie, G.tie, tieM, { always: true }); g.position.set(-knot.x, -knot.y, -knot.z);
    sph(tie, tieM, .052, .042, .03, 0, 0, .03, { always: true });
  } else if (L.bow) {
    const bowM = clothMat(L.bow);
    for (const s of [-1, 1]) { const w = add(tie, gmemo('bowcone' + seg(12), () => new THREE.ConeGeometry(.055, .1, seg(12))), bowM); w.rotation.z = s * PI / 2; w.position.set(-s * .055, 0, .035); w.scale.set(1, 1, .55); }
    sph(tie, bowM, .028, .03, .022, 0, 0, .045);
  }
  if (L.pin) { // a little red-and-white rocket on his lapel
    const p = bodyPoint(L, prof, .17, L.y1 - .22, .012), g = new THREE.Group(); g.position.copy(p); g.lookAt(p.clone().add(new V3(.4, 0, 1))); g.rotateZ(-.35); body.add(g);
    const white = flatMat(0xf4f1ea), red = flatMat(PAL.red);
    const b = add(g, gmemo('pinb', () => new THREE.CylinderGeometry(.016, .016, .06, 10)), white, { ink: false }); b.rotation.x = 0;
    add(g, gmemo('pinc', () => new THREE.ConeGeometry(.017, .03, 10)), red, { ink: false }).position.set(0, .045, 0);
    for (const s of [-1, 1]) { const fin = add(g, gmemo('pinf', () => new THREE.ConeGeometry(.012, .026, 6)), red, { ink: false }); fin.position.set(s * .018, -.024, 0); }
  }
  if (L.chain) { const ch = add(body, gmemo('chain', () => new THREE.TorusGeometry(.13, .011, 6, 32)), toonMat(0xe0b040, { ramp: CLOTH_RAMP, grain: false, emissive: 0x3a2200 }), { ink: false });
    ch.position.set(0, L.y1 - .085, .035); ch.rotation.x = PI / 2 - .55; }
  // legs and shoes: tiny, on pivots at the hip so they can step
  const trouserM = clothMat(new THREE.Color(L.pants || L.suitLo).getHex()), shoeM = toonMat(L.shoe ?? 0x2a1d16, { ramp: CLOTH_RAMP, grain: false });
  const legs = [], LY = L.y0 + .1;
  for (const s of [-1, 1]) {
    const leg = new THREE.Group(); leg.position.set(s * .15, LY, 0); rig.add(leg);
    const shin = add(leg, gmemo(`shin${L.y0}${seg(14)}`, () => new THREE.CylinderGeometry(.068, .062, L.y0 + .04, seg(14))), trouserM, { recv: true }); shin.position.y = -(L.y0 + .04) / 2;
    sph(leg, shoeM, .1, .065, .17, s * .01, -L.y0 - .03, .05, { always: true, recv: true });
    if (L.shoe) sph(leg, flatMat(0xf2f0ea), .102, .03, .172, s * .01, -L.y0 - .075, .05, { ink: false, cast: false }); // a white sneaker sole
    legs.push(leg);
  }
  // arms: upper sleeve, an elbow, forearm (sleeve, or skin under a T-shirt), cuff, a round hand on its own pivot
  const sleeveM = clothMat(suitC), cuffC = L.outfit === 'sweater' ? new THREE.Color(L.suitLo).getHex() : new THREE.Color(L.shirt).getHex();
  const cuffM = clothMat(cuffC), handM = skinMat(skinC);
  const arms = [];
  for (const s of [-1, 1]) {
    const yS = L.y1 - .19, sh = new THREE.Group(); sh.position.set(s * (rAt(prof, yS) - .03), yS, -.02); body.add(sh);
    const up = add(sh, gmemo('cap1' + seg(12), () => new THREE.CapsuleGeometry(.075, .12, seg(4), seg(12))), sleeveM); up.position.y = -.1;
    const el = new THREE.Group(); el.position.y = -.2; sh.add(el);
    const lo = add(el, gmemo('cap2' + seg(12), () => new THREE.CapsuleGeometry(.072, .08, seg(4), seg(12))), L.shortSleeve ? handM : sleeveM); lo.position.y = -.06;
    if (L.shortSleeve) { up.scale.set(1.08, .62, 1.08); up.position.y = -.065; const arm2 = add(sh, gmemo('cap3' + seg(12), () => new THREE.CapsuleGeometry(.06, .1, seg(4), seg(12))), handM, { ink: false }); arm2.position.y = -.13; }
    else { const cf = add(el, gmemo('cuff' + seg(14), () => new THREE.CylinderGeometry(.078, .078, .04, seg(14))), cuffM, { ink: false }); cf.position.y = -.15; }
    const hand = new THREE.Group(); hand.position.y = -.22; el.add(hand);
    sph(hand, handM, .085, .09, .08, 0, 0, 0);
    arms.push({ sh, el, hand });
  }
  // neck and head on a pivot at the collar: the bobble
  const neckPivot = new THREE.Group(); neckPivot.position.set(0, L.y1 - .04, 0); body.add(neckPivot);
  add(neckPivot, gmemo('neck' + seg(14), () => new THREE.CylinderGeometry(.1, .12, .16, seg(14))), skinMat(skinC), { ink: false }).position.y = .04;
  const head = new THREE.Group(); head.position.y = R * .86; neckPivot.add(head);
  const shape = HEAD_SHAPE[L.head] || HEAD_SHAPE.round, onHead = (d, out = 0) => shape(d).multiplyScalar(R).addScaledVector(d, out);
  const faces = facesFor(id), faceM = skinMat(0xffffff, { map: faces.smug });
  // the head takes no shadows: an arm's or a prop's shadow across the face cut a hard seam through the soft skin ramp
  const headMesh = add(head, G.head, faceM, { always: true });
  const featM = skinMat(skinC), [nx, ny, nz, nr, nout] = L.nose;
  const nose = sph(head, featM, nx, ny, nz, 0, 0, 0, { always: true, cast: false }); nose.position.copy(onHead(NOSE, nout)); nose.rotation.x = nr;
  for (const s of [-1, 1]) { const e = sph(head, featM, .05, .1, .075, 0, 0, 0, { always: true, cast: false }); e.position.copy(onHead(nrm(s, .04, -.08), -.02)); e.rotation.y = s * .3; }
  // hair
  for (const h of G.hair) add(head, h.geo, h.vc ? hairMat(0xffffff, h.plain ? { vertexColors: true } : { vertexColors: true, map: strandTex() }) : hairMat(h.c), { always: true, cast: false });
  if (G.curls) {
    const cm = hairMat(L.hairC), im = new THREE.InstancedMesh(sphereGeo(seg(10), seg(8)), cm, G.curls.length), m4 = new THREE.Matrix4(), qq = new THREE.Quaternion(), sc = new V3();
    G.curls.forEach((p, i) => { const r = R * (.1 + .03 * ((i * .618) % 1)); m4.compose(p, qq, sc.set(r, r * .85, r)); im.setMatrixAt(i, m4); });
    im.castShadow = false; im.receiveShadow = false; head.add(im); ink(im, { always: true, px: 1.8 });
  }
  if (L.hair === 'captain') { // a white captain's cap: navy band, white crown, black brim, a gold badge
    const cap = new THREE.Group(); cap.position.set(0, 0, -R * .04); cap.rotation.x = -.14; head.add(cap);
    const white = clothMat(0xf6f5f0), navy = clothMat(0x1d2b4a), black = flatMat(0x1c1a1c), gold = toonMat(0xe0b040, { ramp: CLOTH_RAMP, grain: false, emissive: 0x3a2200 });
    add(cap, gmemo('capband' + R, () => new THREE.CylinderGeometry(R * .9, R * .93, R * .22, seg(32))), navy, { always: true }).position.y = R * .6;
    add(cap, gmemo('capcrown' + R, () => new THREE.CylinderGeometry(R * 1.12, R * .9, R * .3, seg(32))), white, { always: true }).position.y = R * .85;
    add(cap, gmemo('captop' + R, () => new THREE.CylinderGeometry(R * 1.12, R * 1.12, R * .05, seg(32))), white, { always: true }).position.y = R * 1.02;
    const brim = add(cap, gmemo('capbrim' + R, () => new THREE.SphereGeometry(R * .62, seg(24), seg(8), 0, 2 * PI, 0, PI / 2)), black, { always: true });
    brim.position.set(0, R * .5, R * .5); brim.scale.set(1.15, .22, 1.0); brim.rotation.x = .18;
    sph(cap, gold, R * .1, R * .08, R * .04, 0, R * .66, R * .92, { ink: false });
    for (const s of [-1, 1]) { const lf = sph(cap, gold, R * .08, R * .03, R * .03, s * R * .15, R * .63, R * .9, { ink: false }); lf.rotation.z = s * .4; }
  }
  // glasses: rims sit on the drawn eyes (same direction function as the SVG), arms run back to the ears
  if (L.glasses) {
    const specs = L.glasses === 'specs', rimM = toonMat(specs ? 0xc9a040 : 0x3b2516, { ramp: CLOTH_RAMP, grain: false, emissive: specs ? 0x2a1800 : 0 });
    const lensM = new THREE.MeshBasicMaterial({ map: lensGlint(), transparent: true, depthWrite: false, opacity: specs ? .7 : .9 });
    const rr = specs ? .072 : .082, tr = specs ? .008 : .013, ctr = [-1, 1].map(s => onHead(EYE(s), .05));
    for (const [i, s] of [-1, 1].entries()) {
      const g = new THREE.Group(); g.position.copy(ctr[i]); g.lookAt(ctr[i].clone().add(EYE(s).lerp(new V3(0, 0, 1), .5))); head.add(g);
      add(g, gmemo(`ring${rr}${tr}${seg(32)}`, () => new THREE.TorusGeometry(rr, tr, seg(8), seg(32))), rimM, { ink: false, cast: false });
      const lens = new THREE.Mesh(gmemo(`lens${rr}`, () => new THREE.CircleGeometry(rr - .002, seg(24))), lensM); lens.renderOrder = 2; g.add(lens);
      const ear = onHead(nrm(s, .1, -.05), .02), from = ctr[i].clone().add(new V3(s * rr, 0, -.02));
      const arm = add(head, new THREE.CylinderGeometry(tr * .7, tr * .7, from.distanceTo(ear), 6), rimM, { ink: false, cast: false });
      arm.position.copy(from).lerp(ear, .5); arm.quaternion.setFromUnitVectors(new V3(0, 1, 0), ear.clone().sub(from).normalize());
    }
    const br = add(head, new THREE.TorusGeometry(specs ? .03 : .04, tr * .85, seg(6), seg(12), PI), rimM, { ink: false, cast: false }); br.position.copy(ctr[0]).lerp(ctr[1], .5); br.position.z += .005;
  }
  // dizzy stars: a ring of little ink-edged stars orbiting the head
  const stars = new THREE.Group(); stars.position.y = R * 1.42; head.add(stars); const starM = toonMat(PAL.yellow, { grain: false, emissive: 0x6a4a00, fog: true });
  for (let i = 0; i < 5; i++) { const st = new THREE.Mesh(starGeometry(), starM); const a = i / 5 * PI * 2; st.position.set(Math.cos(a) * R * .95, Math.sin(a * 2) * .04, Math.sin(a) * R * .95);
    st.scale.setScalar(.075); st.rotation.y = -a; st.castShadow = false; stars.add(st); if (!lite) inkOutline(st, { px: 1.8, maxWorld: .02 }); }
  stars.visible = false;

  root.scale.setScalar(scale);
  // where the camera that draws his face is (written as the head is drawn): the controller turns his face to it
  const eye = { pos: new V3(), seen: false };
  headMesh.onBeforeRender = (r, sc, cam) => { eye.pos.setFromMatrixPosition(cam.matrixWorld); eye.seen = true; };
  const ctl = makeController(L, { root, rig, hips, HY, body, legs, LY, arms, neckPivot, tie, faceM, faces, stars, shadow, size, head, eye });
  root.userData.boss = ctl;
  // props (bosses.js builds them and mounts them in the idle pose); restyle them into the look
  if (mountProps && L.props?.length) {
    const out = mountProps(L, root, { r: arms[0].hand, l: arms[1].hand, off: new V3(0, -.06, 0) }, (c, o = {}) => toonMat(c, { ramp: CLOTH_RAMP, grain: false, side: o.side ?? THREE.FrontSide })) || [];
    for (const p of out) { toonify(p); if (p.name === 'prop-cart') { p.position.set(0, 0, .5); p.scale.setScalar(.95); } }
    ctl.props = out;
  } else ctl.props = [];
  return root;
}
// Stock PBR materials (the props' own) -> toon materials of the same colour and maps, with ink on the bigger parts.
function toonify(obj) {
  const conv = m => (m && m.isMeshStandardMaterial) ? toonMat(m.color.getHex(), { ramp: CLOTH_RAMP, grain: false, map: m.map, alphaMap: m.alphaMap,
    transparent: m.transparent, opacity: m.opacity, alphaTest: m.alphaTest, side: m.side, depthWrite: m.depthWrite }) : m;
  const meshes = []; obj.traverse(o => { if (o.isMesh && !o.userData.ink) meshes.push(o); });
  for (const o of meshes) {
    o.material = Array.isArray(o.material) ? o.material.map(conv) : conv(o.material); o.castShadow = !lite;
    if (lite) continue; const mat = Array.isArray(o.material) ? o.material[0] : o.material; if (mat.transparent || mat.alphaTest) continue;
    o.geometry.computeBoundingSphere(); if (o.geometry.boundingSphere.radius > .06) inkOutline(o, { px: 2, maxWorld: .025 });
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The controller: clips write a pose, poses crossfade, the pose drives the pivots. Same API as bosses.js.
const POSE0 = { rootY: 0, rootRX: 0, rootRZ: 0, hipsY: 0, hipsRX: 0, hipsRY: 0, hipsRZ: 0, sq: 0,
  leg0: 0, leg1: 0, lift0: 0, lift1: 0, legOut0: 0, legOut1: 0,
  shX0: 0, shX1: 0, shZ0: .12, shZ1: .12, elX0: -.1, elX1: -.1, elZ0: 0, elZ1: 0,
  nX: 0, nY: 0, nZ: 0, tieX: 0, tieZ: 0, stars: 0, fallK: 0 };
const KEYS = Object.keys(POSE0);
const sin = Math.sin, cos = Math.cos, pos = x => Math.max(0, x);
const SHX = ['shX0', 'shX1'], SHZ = ['shZ0', 'shZ1'], ELX = ['elX0', 'elX1'], ELZ = ['elZ0', 'elZ1'];   // no string building per frame
const CLIPS = { idle: { loop: true, mood: 'smug' }, walk: { loop: true, mood: 'smug' }, run: { loop: true, mood: 'smug' }, dizzy: { loop: true, mood: 'dizzy' },
  cheer: { loop: true, mood: 'laugh' }, laugh: { loop: true, mood: 'laugh' }, fall: { loop: false, dur: 1.5, mood: 'dizzy' } };
// an arm's hold pose for his idle style (i: 0 = his right, 1 = his left)
function holdArm(p, i, style, t) {
  const b = sin(t * 2 * PI * .3);
  if (style === 'cart') { p[SHX[i]] = -1.3 + .02 * b; p[SHZ[i]] = .02; p[ELX[i]] = -.2; p[ELZ[i]] = .1; }
  else if (style === 'props') { if (i === 0) { p.shX0 = -.75; p.shZ0 = .3; p.elX0 = -.75; } else { p.shX1 = -.35; p.shZ1 = .25; p.elX1 = -.55; } }
  else if (style === 'phone') { if (i === 0) { p.shX0 = -.55; p.shZ0 = .3; p.elX0 = -.85; p.elZ0 = .2; } }
  else if (style === 'glass') { if (i === 0) { p.shX0 = -1.05 + .04 * b; p.shZ0 = .2; p.elX0 = -.75; } }
}
function idlePose(p, L, t) {
  const st = L.idle, br = sin(t * 2 * PI * .3);
  p.hipsRZ = .015 * br; p.sq = .01 * br;
  p.nZ = .03 * sin(t * 1.1); p.nX = .03 * br; p.nY = .1 * sin(t * .4);
  p.shX0 = p.shX1 = -.08; p.shZ0 = p.shZ1 = .16;
  if (st === 'brag') { for (let i = 0; i < 2; i++) { p[SHX[i]] = .12; p[SHZ[i]] = 1.15; p[ELX[i]] = -.15; p[ELZ[i]] = 1.5; }
    p.hipsRX = -.07 + .05 * sin(t * 2 * PI * .7); }
  else if (st === 'chin') { p.shX0 = -1.55; p.shZ0 = .5; p.elX0 = -1.75; p.elZ0 = .55; p.nZ = .1 + .03 * sin(t * .9); p.nY = .15 * sin(t * .5); }
  else if (st === 'back') { for (let i = 0; i < 2; i++) { p[SHX[i]] = .45; p[SHZ[i]] = .32; p[ELX[i]] = -.5; p[ELZ[i]] = .9; } p.hipsRX = -.06; p.nX = -.06 + .03 * br; }
  else if (st === 'pump') { const pump = sin(t * 3.1); p.shX0 = -.08 + .04 * pump; p.shX1 = -.08 - .04 * pump; }
  else if (HOLD[st]) { holdArm(p, 0, st, t); holdArm(p, 1, st, t); if (st === 'phone') { p.nX = .14 + .02 * br; p.nY = .05 * sin(t * .4); } if (st === 'glass') { p.nY = .3 + .1 * sin(t * .35); p.nZ = .05; } }
}
function evalPose(L, name, t, ph, A, p) {
  Object.assign(p, POSE0);
  if (name === 'idle') idlePose(p, L, t);
  else if (name === 'walk' || name === 'run') {
    const run = name === 'run', sp = sin(ph), cp = cos(ph), k = A / .5;
    p.hipsRZ = (run ? .08 : .14) * sp * k; p.hipsRX = run ? .28 : .06; p.hipsRY = .1 * sp;
    p.hipsY = (run ? .07 : .05) * (1 - Math.abs(sp)); p.rootY = run ? .07 * Math.abs(sp) : 0;
    p.leg0 = -A * sp; p.leg1 = A * sp; p.lift0 = (run ? .1 : .05) * pos(cp); p.lift1 = (run ? .1 : .05) * pos(-cp);
    // arms swing against the legs; run pumps with bent elbows
    p.shX0 = (run ? .9 : .55) * sp; p.shX1 = -(run ? .9 : .55) * sp; p.shZ0 = p.shZ1 = run ? .3 : .22; p.elX0 = p.elX1 = run ? -1.3 : -.25;
    p.nZ = -.17 * sin(ph - 1.0) * k; p.nX = .07 * sin(2 * ph - .6) + (run ? -.2 : 0); p.nY = -.08 * sp;
    p.tieZ = .1 * sin(ph - .7); p.tieX = run ? -.35 - .15 * pos(cos(2 * ph)) : 0;
    const h = HOLD[L.idle]; if (h) for (let i = 0; i < 2; i++) if (h[i]) holdArm(p, i, L.idle, t);
  } else if (name === 'dizzy') {
    p.hipsRZ = .2 * sin(2.1 * t); p.hipsRX = .1 * sin(1.7 * t); p.hipsRY = .3 * sin(1.3 * t); p.hipsY = -.03 + .02 * sin(4 * t);
    p.nZ = .35 * cos(3.2 * t); p.nX = .2 * sin(3.2 * t); p.nY = .3 * sin(1.9 * t);
    p.shZ0 = 1.2 + .25 * sin(2.7 * t); p.shZ1 = 1.2 - .25 * sin(2.7 * t + .7); p.shX0 = .25 * sin(2 * t); p.shX1 = -.25 * sin(2 * t + 1);
    p.elX0 = -.4 - .3 * sin(3 * t); p.elX1 = -.4 - .3 * cos(3.4 * t);
    p.legOut0 = p.legOut1 = .15; p.leg0 = .2 * sin(1.3 * t); p.leg1 = -.2 * sin(1.3 * t); p.lift0 = .03 * pos(sin(2.6 * t)); p.lift1 = .03 * pos(-sin(2.6 * t));
    p.tieZ = .2 * sin(3 * t); p.tieX = -.1 - .1 * sin(3.4 * t); p.stars = 1;
  } else if (name === 'cheer') {
    const hop = sin(t * 5.5), up = pos(hop);
    p.rootY = .14 * up; p.sq = -.05 * pos(-hop); p.lift0 = p.lift1 = .04 * up; p.legOut0 = p.legOut1 = .08;
    p.shX0 = -2.7 + .25 * hop; p.shX1 = -2.7 - .25 * hop; p.shZ0 = p.shZ1 = .45; p.elX0 = p.elX1 = -.3;
    p.nX = -.25 + .05 * hop; p.nZ = .06 * sin(t * 2.7); p.tieX = -.3 * up;
  } else if (name === 'laugh') {
    const lq = t * 2 * PI * 2.4, sl = sin(lq), brag = L.laugh === 'brag';
    p.hipsRX = -.17 + .03 * sl; p.hipsY = .025 * Math.abs(sl); p.sq = .04 * sin(2 * lq);
    for (let i = 0; i < 2; i++) {
      if (brag) { p[SHX[i]] = .12 + .03 * sl; p[SHZ[i]] = 1.15 + .04 * sl; p[ELX[i]] = -.15; p[ELZ[i]] = 1.5; }
      else { p[SHX[i]] = -.8 + .05 * sl; p[SHZ[i]] = -.55; p[ELX[i]] = -.35; }
    }
    if (brag) p.hipsRX += -.07 + .05 * sin(t * 2 * PI * .7);
    const h = HOLD[L.idle]; if (h) for (let i = 0; i < 2; i++) if (h[i]) holdArm(p, i, L.idle, t);
    p.nZ = .07 * sin(lq * .5); p.nX = -.32 + .07 * sin(2 * lq - .4); p.tieX = -.08 * Math.abs(sl); p.lift1 = .03 * pos(sin(lq * .5));
  } else if (name === 'fall') { // backwards onto his back, legs kicking up, then still
    const k = ss(t, 0, .62), k2 = Math.pow(k, 1.7), land = ss(t, .6, .78), bounce = sin(PI * clamp((t - .62) / .3, 0, 1));
    p.rootRX = -1.5 * k2 + .06 * bounce; p.rootY = .46 * k2 + .1 * bounce; p.fallK = k2;
    const kick = sin(PI * clamp((t - .6) / .55, 0, 1));
    p.leg0 = -(.25 * k + 1.0 * kick + .5 * land); p.leg1 = -(.25 * k + .7 * kick + .35 * land); p.legOut0 = p.legOut1 = .1 + .25 * land;
    p.shX0 = -1.0 * k + .3 * land; p.shX1 = -.9 * k + .3 * land; p.shZ0 = .5 + 1.1 * land; p.shZ1 = .5 + 1.3 * land; p.elX0 = p.elX1 = -.3;
    p.nX = .5 * k * (1 - land) - .1 * land; p.nZ = .15 * land * sin(t * 9) * Math.exp(-Math.max(0, t - .78) * 3);
    p.tieX = -.15 * k - 2.2 * land; p.stars = land;
  }
}

// How much each clip turns his face round to the camera when the camera is behind or beside him (the heist's chase camera
// sees his back): standing, laughing, cheering and dizzy he looks round at the child; walking, over his shoulder; the fall
// is choreographed and never turns. Inside a 57° cone in front nothing changes, so the framed shots keep their poses.
const LOOK_W = { idle: 1, laugh: 1, cheer: 1, dizzy: .9, walk: .85, run: .7, fall: 0 }, LOOK_DEAD = 1.0;
function makeController(L, R) {
  const { root, rig, hips, HY, body, legs, LY, arms, neckPivot, tie, faceM, faces, stars, shadow, size, head, eye } = R;
  const inv = new THREE.Matrix4(), camL = new V3(); let turn = 0;
  const LEG = L.y0 + .1, blinkOff = (L.name.length * .137) % 1, shadowOp = shadow.material.opacity, tmpW = { x: 0, z: 0, gust: 0, flutter: 0 };
  const cur = { name: 'idle', t: 0, ph: 0, A: .45 }; let prev = null, fadeT = 0, fadeDur = .2, speed = 1.9, mood = '', T = 0;
  const pa = { ...POSE0 }, pb = { ...POSE0 }, out = { ...POSE0 };
  function advance(s, dt, v) {
    s.t += dt;
    if (s.name === 'walk' || s.name === 'run') {
      const run = s.name === 'run'; s.A = run ? clamp(.45 + .1 * v, .6, .85) : clamp(.3 + .1 * v, .35, .62);
      const f = v / (4 * LEG * Math.sin(s.A)); s.ph += dt * 2 * PI * clamp(f, run ? 2.2 : .6, run ? 4.5 : 3.2);
    }
  }
  function evalClip(s, p) { const c = CLIPS[s.name]; evalPose(L, s.name, c.loop ? s.t : Math.min(s.t, c.dur), s.ph, s.A, p); }
  function apply(p) {
    rig.position.y = p.rootY; rig.rotation.set(p.rootRX, 0, p.rootRZ);
    hips.position.y = HY + p.hipsY; hips.rotation.set(p.hipsRX, p.hipsRY, p.hipsRZ);
    body.scale.set(1 - p.sq * .5, 1 + p.sq, 1 - p.sq * .5);
    for (let i = 0; i < 2; i++) { const s = i ? 1 : -1, lg = legs[i], a = arms[i];
      lg.rotation.set(i ? p.leg1 : p.leg0, 0, s * (i ? p.legOut1 : p.legOut0)); lg.position.y = LY + (i ? p.lift1 : p.lift0);
      a.sh.rotation.set(i ? p.shX1 : p.shX0, 0, s * (i ? p.shZ1 : p.shZ0)); a.el.rotation.set(i ? p.elX1 : p.elX0, 0, -s * (i ? p.elZ1 : p.elZ0)); }
    const nTurn = clamp(turn * .68, -1.4, 1.4), hTurn = clamp(turn - nTurn, -.8, .8);
    hips.rotation.y += hTurn; neckPivot.rotation.set(p.nX, p.nY + nTurn, p.nZ);
    windAt(root.position, U.uTime.value, tmpW);
    tie.rotation.set(p.tieX - .03 * Math.abs(tmpW.x), 0, p.tieZ + .02 * tmpW.flutter);
    stars.visible = p.stars > .02; if (stars.visible) stars.scale.setScalar(Math.max(.01, p.stars));
    // the blob shadow stays on the ground under him, stretches along him when he lies down, fades as he rises
    const sy = Math.max(1e-3, root.scale.y), y = root.position.y;
    shadow.position.set(0, (.012 - y) / sy, -.85 * p.fallK); shadow.scale.z = .62 * 2 * .8 * size * (1 + 1.3 * p.fallK);
    shadow.material.opacity = shadowOp * clamp(1 - y / (3 * sy), 0, 1); shadow.visible = shadow.material.opacity > .01;
  }
  const api = {
    names: Object.keys(CLIPS), current: () => cur.name, name: L.name, height: (L.y1 + L.R * 2 + .1) * size, head, root, props: [],
    play(name, { fade = .2 } = {}) {
      if (!CLIPS[name]) { console.warn('bobble: no clip', name); return api; }
      if (name === cur.name && CLIPS[name].loop) return api;
      prev = { name: cur.name, t: cur.t, ph: cur.ph, A: cur.A }; cur.name = name; cur.t = 0; fadeT = 0; fadeDur = Math.max(.001, fade); return api;
    },
    setSpeed(mps) { speed = Math.max(0, mps || 0); return api; },
    update(dt = 1 / 60) {
      dt = clamp(dt || 0, 0, .1); T += dt; const v = speed / (Math.max(1e-3, root.scale.x) * size);
      advance(cur, dt, v); evalClip(cur, pb);
      if (prev) { advance(prev, dt, v); fadeT += dt; const w = ss(fadeT / fadeDur, 0, 1); evalClip(prev, pa); for (const k of KEYS) out[k] = lerp(pa[k], pb[k], w); if (w >= 1) prev = null; }
      else for (const k of KEYS) out[k] = pb[k];
      let want = (prev && fadeT < fadeDur * .5) ? CLIPS[prev.name].mood : CLIPS[cur.name].mood;
      if (want === 'smug' && ((T * .37 + blinkOff) % 1) < .045) want = 'blink';
      if (want !== mood) { mood = want; faceM.map = faces[want]; }
      let tw = 0;
      if (eye?.seen) { inv.copy(root.matrixWorld).invert(); camL.copy(eye.pos).applyMatrix4(inv);
        // straight behind him, keep turning the way he already turns (no flip-flop across the seam at ±180°)
        let a = Math.atan2(camL.x, camL.z); if (Math.abs(a) > 2.6 && turn * a < 0) a = a > 0 ? a - 2 * PI : a + 2 * PI;
        const e = Math.abs(a) - LOOK_DEAD, w = prev ? lerp(LOOK_W[prev.name], LOOK_W[cur.name], ss(fadeT / fadeDur, 0, 1)) : LOOK_W[cur.name];
        if (e > 0) tw = Math.sign(a) * e * w; }
      turn += (tw - turn) * Math.min(1, dt * 5);
      apply(out);
      if (stars.visible) stars.rotation.y += dt * 4.2;
    },
    done: () => !CLIPS[cur.name].loop && cur.t >= CLIPS[cur.name].dur,
  };
  api.update(0); return api;
}
