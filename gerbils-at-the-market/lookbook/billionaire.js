// Lookbook: the billionaires as bobblehead caricatures. CC0: every line written for this game.
//
// WHAT: two caricatures, never photo likenesses (ART-DIRECTION rule 7). "Swoop" has tangerine skin, a two-tone golden
// swoop ending in a fat curl, huge pursed lips, a jutting chin, jowls and a long red tie; "Dome" is bald with big round
// glasses, a grey fringe and a yellow bow tie. Each is a huge 3D head on a small egg body in a suit, on tiny legs. Both
// waddle; Swoop laughs holding his belly, Dome brags, fists on hips and elbows out.
//
// HOW THE FACE WORKS. The face is a hand-written SVG (strings below), rasterised to a canvas at load. The head is a
// sphere turned so one pole points straight ahead; its UVs are an azimuthal projection about that pole
// (radius = .5·sin(θ/2), θ = angle from straight ahead). So the front of the face gets most of the texture's pixels, the
// drawing is undistorted where the eyes and mouth are, and the back of the head is one skin-coloured ring with no seam
// across the face. The sphere is then pushed into each head's shape (pear with jowls, tall dome); the SVG is placed
// with the same direction→texture function, so the glasses and nose land on the drawn eyes and mouth.
// Hair is the same sphere again, inflated inside a hairline mask and tucked inside the head outside it, so the hair
// hugs the skull exactly; Swoop's swoop is a swept tube laid over it.
//
// API
//   await makeBillionaire('swoop' | 'dome', { cheap })  -> THREE.Group, origin at the feet, facing +z, ~2.2 m tall.
//     .userData.bb.pose({ walk, laugh }, t)   pure function of time: blend weights (0..1) and seconds. Deterministic,
//                                             so ?t= screenshots repeat exactly.
//   await buildNew(stage, { cheap })   the new look in stage.scene: the two characters, a cobbled patch, a coin pile,
//                                      money bags, stalls, bunting, props, tree clumps, the town, hills, its own painted
//                                      sky and cut-out clouds, and a thinner warmer haze. Returns { update(t) }.
//   await buildCurrent(stage)          the current game's rig (bosses2.js) in stage.left.scene, same choreography.
//   CHEAP                              true on touch, or forced with ?cheap=1 (?cheap=0 forces full on touch).
import { THREE, toonMat, toonRamp, inkOutline, blobShadow, windAt, patchMaterial, U, GLSL_COMMON, PAL, isTouch } from './common.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const Q = new URLSearchParams(location.search);
export const CHEAP = Q.has('cheap') ? Q.get('cheap') !== '0' : isTouch;
const V3 = THREE.Vector3, PI = Math.PI, ss = THREE.MathUtils.smoothstep, clamp = THREE.MathUtils.clamp, lerp = THREE.MathUtils.lerp;
const INK = '#3b2516';
const hex = c => '#' + new THREE.Color().setHex(c).getHexString();

// ---------------------------------------------------------------------------------------------------------------
// The two looks. Each outfit is four hexes plus accents (ART-DIRECTION rule 1).
const LOOKS = {
  swoop: { skin: '#f28a3a', cheek: '#d8352e', hair: 0xffd84a, suit: '#2b3b68', suitHi: '#3b5088', suitLo: '#1b2546',
    shirt: '#fbf7ee', tie: PAL.red, pocket: '#fbf7ee', button: '#1b2546', iris: '#3f78c9', brow: '#ffc23a',
    R: .47, y0: .36, y1: 1.15, rMax: .47, belly: .10, fringe: false },
  dome: { skin: '#f4cfb2', cheek: '#e0606a', hair: 0xb9ab98, suit: '#2f6066', suitHi: '#3f7a80', suitLo: '#1d3e43',
    shirt: '#e3eef6', bow: PAL.yellow, pocket: '#f2c230', button: '#e0b43a', iris: '#6b4a2e', brow: '#5b3b25',
    R: .46, y0: .38, y1: 1.18, rMax: .41, belly: .03, fringe: true, glasses: true },
};

// ---------------------------------------------------------------------------------------------------------------
// Head shape. Direction (unit, +z = straight ahead) -> point on the head of radius 1.
const HEAD_SHAPE = {
  // a jowly pear: wide low cheeks, a slightly flattened chin
  swoop: d => { const low = ss(-d.y, -.1, .85), chin = ss(-d.y, .45, .95) * ss(d.z, .1, .9);
    return new V3(d.x * (1.0 + .26 * low) * (1 - .25 * chin), d.y * (d.y < 0 ? .9 : 1.0) - .1 * chin, d.z * (.95 + .1 * low) + .2 * chin); },
  // a tall dome: high crown, a narrower jaw
  dome: d => { const up = Math.max(d.y, 0), low = ss(-d.y, .05, .9); return new V3(d.x * (.97 - .1 * low), d.y * (1 + .18 * up), d.z * (.98 - .05 * low)); },
};
const nrm = (x, y, z) => new V3(x, y, z).normalize();
const EYE = s => nrm(s * .34, .13, .93), MOUTH = nrm(0, -.4, .92), NOSE = nrm(0, -.07, 1);
// direction -> SVG coordinates in the 1000x1000 face drawing (the inverse of nothing: this is the UV map itself)
function svgAt(d) { const th = Math.acos(clamp(d.z, -1, 1)), ph = Math.atan2(d.y, d.x), r = .5 * Math.sin(th / 2);
  return [1000 * (.5 + r * Math.cos(ph)), 1000 * (.5 - r * Math.sin(ph))]; }

// A unit sphere with one pole straight ahead (+z) and the azimuthal UVs described at the top.
function poleSphere(ws, hs) {
  const g = new THREE.SphereGeometry(1, ws, hs); const p = g.attributes.position, uv = g.attributes.uv, n = p.count;
  const dir = [], tuv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i); dir.push(new V3(x, z, -y)); // rotateX(-90°): north pole -> back
    const po = uv.getX(i) * 2 * PI, th = uv.getY(i) * PI;                        // th: angle from the front pole
    const cph = -Math.cos(po), sph = Math.sin(po), r = .5 * Math.sin(th / 2);    // phi from u, so the back pole fans
    tuv[i * 2] = .5 + r * cph; tuv[i * 2 + 1] = .5 + r * sph;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(tuv, 2)); g.userData.dir = dir; return g;
}
// Place every vertex with fn(dir) -> Vector3, then smooth normals across the sphere's duplicated seam vertices.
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
function faceSVG(kind, mood, L) {
  const [ex0, ey0] = svgAt(EYE(-1)), [ex1, ey1] = svgAt(EYE(1)), [mx, my] = svgAt(MOUTH);
  const eyes = [[ex0, ey0, -1], [ex1, ey1, 1]];
  let f = '';
  // blush on both cheeks, and a warm shade toward the jaw so the chin turns under
  for (const [x, y, s] of eyes) f += `<ellipse cx="${x + s * 34}" cy="${y + 92}" rx="${kind === 'swoop' ? 62 : 50}" ry="34" fill="url(#bl)"/>`;
  f += `<ellipse cx="500" cy="790" rx="330" ry="150" fill="url(#jaw)"/>`;
  if (kind === 'swoop') f += `<g fill="none" stroke="${INK}" stroke-width="5" stroke-linecap="round" opacity=".45">
    <path d="M${mx - 118} ${my - 30} Q ${mx - 138} ${my + 30} ${mx - 96} ${my + 78}"/><path d="M${mx + 118} ${my - 30} Q ${mx + 138} ${my + 30} ${mx + 96} ${my + 78}"/></g>`;
  if (kind === 'dome') { // the dome's painted shine and two easy forehead lines
    const [sx, sy] = svgAt(nrm(-.32, .82, .48));
    f += `<ellipse cx="${sx}" cy="${sy}" rx="95" ry="46" transform="rotate(-24 ${sx} ${sy})" fill="url(#shine)"/>`;
    f += `<g fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round" opacity=".28"><path d="M430 ${ey0 - 118} Q 500 ${ey0 - 132} 570 ${ey0 - 118}"/><path d="M446 ${ey0 - 146} Q 500 ${ey0 - 158} 554 ${ey0 - 146}"/></g>`;
  }
  const ink = `stroke="${INK}" stroke-linecap="round" stroke-linejoin="round"`;
  for (const [x, y, s] of eyes) {
    const inner = -s; // toward the nose
    if (mood === 'laugh') { // squeezed shut with glee: two upturned arcs, brows flung up
      f += `<path d="M${x - 34} ${y + 10} Q ${x} ${y - 30} ${x + 34} ${y + 10}" fill="none" ${ink} stroke-width="11"/>`;
      f += brow(x, y - 70, s, kind, L, 'up');
    } else if (mood === 'blink') {
      f += `<path d="M${x - 36} ${y + 2} Q ${x} ${y + 16} ${x + 36} ${y + 2}" fill="none" ${ink} stroke-width="9"/>`;
      f += brow(x, y - 52, s, kind, L, kind === 'swoop' ? 'scowl' : 'arch');
    } else if (kind === 'swoop') { // the smug squint: almond eye, heavy lid, scowling brows
      f += `<path d="M${x - 40} ${y + 2} Q ${x} ${y - 32} ${x + 40} ${y + 2} Q ${x} ${y + 30} ${x - 40} ${y + 2} Z" fill="#fff" ${ink} stroke-width="7"/>`;
      f += `<circle cx="${x + inner * 4}" cy="${y + 5}" r="15" fill="${L.iris}"/><circle cx="${x + inner * 4}" cy="${y + 5}" r="7.5" fill="#1b120c"/><circle cx="${x + inner * 4 - 5}" cy="${y}" r="4" fill="#fff"/>`;
      f += `<path d="M${x - 46} ${y + 1} Q ${x} ${y - 14} ${x + 46} ${y + 1} L ${x + 50} ${y - 40} L ${x - 50} ${y - 40} Z" fill="${L.skin}"/>`;
      f += `<path d="M${x - 42} ${y + 1} Q ${x} ${y - 13} ${x + 42} ${y + 1}" fill="none" ${ink} stroke-width="8"/>`;
      f += brow(x, y - 52, s, kind, L, 'scowl');
    } else { // dome: round, bright, pleased eyes behind the glasses
      f += `<ellipse cx="${x}" cy="${y}" rx="30" ry="32" fill="#fff" ${ink} stroke-width="7"/>`;
      f += `<circle cx="${x + inner * 3}" cy="${y + 4}" r="15" fill="${L.iris}"/><circle cx="${x + inner * 3}" cy="${y + 4}" r="7.5" fill="#1b120c"/><circle cx="${x + inner * 3 - 5}" cy="${y - 2}" r="4.5" fill="#fff"/>`;
      f += `<path d="M${x - 33} ${y - 8} Q ${x} ${y - 22} ${x + 33} ${y - 8} L ${x + 36} ${y - 40} L ${x - 36} ${y - 40} Z" fill="${L.skin}"/>`;
      f += `<path d="M${x - 31} ${y - 9} Q ${x} ${y - 21} ${x + 31} ${y - 9}" fill="none" ${ink} stroke-width="6"/>`;
      f += brow(x, y - 62, s, kind, L, 'arch');
    }
  }
  if (mood === 'laugh') { // a big open laugh: teeth on top, tongue below
    const w = kind === 'swoop' ? 92 : 100, top = my - 30, bot = my + 92;
    const D = `M${mx - w} ${top} Q ${mx} ${top + 22} ${mx + w} ${top} Q ${mx + w * .86} ${bot - 6} ${mx} ${bot} Q ${mx - w * .86} ${bot - 6} ${mx - w} ${top} Z`;
    f += `<clipPath id="m"><path d="${D}"/></clipPath><path d="${D}" fill="#5a1717"/>`;
    f += `<g clip-path="url(#m)"><rect x="${mx - w}" y="${top - 10}" width="${2 * w}" height="44" fill="#fffaf0"/><ellipse cx="${mx}" cy="${bot + 4}" rx="${w * .55}" ry="44" fill="#e0607a"/></g>`;
    f += `<path d="${D}" fill="none" ${ink} stroke-width="8"/>`;
    for (const s of [-1, 1]) f += `<path d="M${mx + s * (w + 4)} ${top - 22} Q ${mx + s * (w + 22)} ${top + 6} ${mx + s * (w + 8)} ${top + 34}" fill="none" ${ink} stroke-width="5" opacity=".55"/>`;
  } else if (kind === 'swoop') { // the pout: huge, pursed, pushed forward, corners down
    f += `<ellipse cx="${mx}" cy="${my + 50}" rx="66" ry="14" fill="${INK}" opacity=".18"/>`;
    f += `<path d="M${mx - 64} ${my + 6} Q ${mx - 40} ${my - 40} ${mx} ${my - 24} Q ${mx + 40} ${my - 40} ${mx + 64} ${my + 6} Q ${mx + 40} ${my + 56} ${mx} ${my + 52} Q ${mx - 40} ${my + 56} ${mx - 64} ${my + 6} Z" fill="#cf4a3e" ${ink} stroke-width="8"/>`;
    f += `<path d="M${mx - 40} ${my + 4} Q ${mx - 18} ${my - 6} ${mx} ${my + 2} Q ${mx + 18} ${my - 6} ${mx + 40} ${my + 4}" fill="none" ${ink} stroke-width="7"/>`;
    f += `<ellipse cx="${mx - 18}" cy="${my + 26}" rx="18" ry="8" fill="#fff" opacity=".35"/>`;
    for (const s of [-1, 1]) f += `<path d="M${mx + s * 74} ${my + 6} Q ${mx + s * 90} ${my + 26} ${mx + s * 86} ${my + 50}" fill="none" ${ink} stroke-width="6" opacity=".65"/>`;
    f += `<path d="M${mx - 38} ${my + 118} Q ${mx} ${my + 134} ${mx + 38} ${my + 118}" fill="none" ${ink} stroke-width="5" opacity=".4"/>`; // the chin's cleft line
  } else { // dome: a wide, closed, very pleased grin with teeth
    const w = 96, D = `M${mx - w} ${my - 22} Q ${mx} ${my + 6} ${mx + w} ${my - 22} Q ${mx + w * .7} ${my + 46} ${mx} ${my + 50} Q ${mx - w * .7} ${my + 46} ${mx - w} ${my - 22} Z`;
    f += `<clipPath id="m"><path d="${D}"/></clipPath><path d="${D}" fill="#4a1414"/>`;
    f += `<g clip-path="url(#m)"><rect x="${mx - w}" y="${my - 30}" width="${2 * w}" height="62" fill="#fffaf0"/>`;
    for (let i = -4; i <= 4; i++) f += `<path d="M${mx + i * 21} ${my - 30} L ${mx + i * 21} ${my + 32}" stroke="#d9cbb5" stroke-width="3"/>`;
    f += `</g><path d="${D}" fill="none" ${ink} stroke-width="7"/>`;
    for (const s of [-1, 1]) f += `<path d="M${mx + s * (w + 6)} ${my - 36} Q ${mx + s * (w + 20)} ${my - 16} ${mx + s * (w + 8)} ${my + 6}" fill="none" ${ink} stroke-width="5" opacity=".6"/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000" viewBox="0 0 1000 1000">
<defs>
  <radialGradient id="bl"><stop offset="0" stop-color="${L.cheek}" stop-opacity=".42"/><stop offset="1" stop-color="${L.cheek}" stop-opacity="0"/></radialGradient>
  <radialGradient id="jaw"><stop offset=".55" stop-color="#7a3416" stop-opacity="0"/><stop offset="1" stop-color="#7a3416" stop-opacity=".22"/></radialGradient>
  <radialGradient id="shine"><stop offset="0" stop-color="#fff" stop-opacity=".75"/><stop offset=".6" stop-color="#fff" stop-opacity=".25"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
</defs>
<rect width="1000" height="1000" fill="${L.skin}"/>${f}</svg>`;
}
function brow(x, y, s, kind, L, how) {
  // s: which eye (+1 = his left, drawn on the viewer's right). inner end = toward the middle of the face.
  const ix = x - s * 44, ox = x + s * 46;
  let d;
  if (how === 'scowl') d = `M${ox} ${y - 10} Q ${x} ${y - 18} ${ix} ${y + 14}`;       // outer high, inner pulled down
  else if (how === 'up') d = `M${ox} ${y + 8} Q ${x} ${y - 26} ${ix} ${y + 2}`;      // flung up, round
  else d = s < 0 ? `M${ox} ${y + 2} Q ${x} ${y - 34} ${ix} ${y}` : `M${ox} ${y + 8} Q ${x} ${y - 18} ${ix} ${y + 6}`; // one brow higher
  const w = kind === 'swoop' ? 24 : 15;
  return kind === 'swoop' ? `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${w + 10}" stroke-linecap="round"/><path d="${d}" fill="none" stroke="${L.brow}" stroke-width="${w}" stroke-linecap="round"/>`
    : `<path d="${d}" fill="none" stroke="${L.brow}" stroke-width="${w}" stroke-linecap="round"/>`;
}

// The suit, painted on the body's lathe UVs: u goes round (front at u=.5), v goes up (canvas top = the collar).
// Canvas pixels per metre: ~380 across at the chest, ~610 down, so shapes are drawn narrower than they look.
function suitSVG(kind, L) {
  const cx = 512, vTop = 0, vBot = kind === 'swoop' ? 215 : 190;
  let s = `<rect width="1024" height="512" fill="url(#cloth)"/>`;
  // a side seam either side, and a soft darker back
  s += `<rect x="0" y="0" width="190" height="512" fill="${L.suitLo}" opacity=".35"/><rect x="834" y="0" width="190" height="512" fill="${L.suitLo}" opacity=".35"/>`;
  if (kind === 'swoop') { // white shirt in a V, notched lapels
    s += `<path d="M${cx - 58} ${vTop} L ${cx + 58} ${vTop} L ${cx} ${vBot} Z" fill="${L.shirt}"/>`;
    for (const k of [-1, 1]) s += `<path d="M${cx + k * 58} 0 L ${cx + k * 128} 0 L ${cx + k * 104} 70 L ${cx + k * 128} 92 L ${cx + k * 14} ${vBot + 18} L ${cx} ${vBot} Z" fill="${L.suitLo}" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>`;
    for (const y of [vBot + 58, vBot + 118]) s += `<circle cx="${cx + 4}" cy="${y}" r="8" fill="${L.button}" stroke="${INK}" stroke-width="3"/>`;
  } else { // dome: open collar, a pale blue shirt, gold buttons
    s += `<path d="M${cx - 70} ${vTop} L ${cx + 70} ${vTop} L ${cx} ${vBot} Z" fill="${L.shirt}"/>`;
    for (const k of [-1, 1]) s += `<path d="M${cx + k * 70} 0 L ${cx + k * 136} 0 L ${cx + k * 112} 66 L ${cx + k * 134} 86 L ${cx + k * 12} ${vBot + 16} L ${cx} ${vBot} Z" fill="${L.suitLo}" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>`;
    for (const y of [vBot + 52, vBot + 108]) s += `<circle cx="${cx + 4}" cy="${y}" r="9" fill="${L.button}" stroke="${INK}" stroke-width="3"/>`;
  }
  s += `<path d="M${cx} ${vBot} L ${cx + 4} 512" stroke="${INK}" stroke-width="4" opacity=".55"/>`;               // the jacket's front edge
  s += `<path d="M${cx + 62} 132 L ${cx + 112} 132" stroke="${INK}" stroke-width="5" stroke-linecap="round"/>`;     // breast pocket
  s += `<path d="M${cx + 66} 132 L ${cx + 76} 112 L ${cx + 88} 124 L ${cx + 98} 110 L ${cx + 106} 132 Z" fill="${L.pocket}" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>`;
  for (const k of [-1, 1]) s += `<path d="M${cx + k * 70} 352 L ${cx + k * 136} 352" stroke="${INK}" stroke-width="5" stroke-linecap="round" opacity=".7"/>`; // hip pockets
  s += `<rect x="0" y="474" width="1024" height="38" fill="${L.suitLo}" opacity=".55"/>`;                         // hem in shade
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="512" viewBox="0 0 1024 512">
<defs><linearGradient id="cloth" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${L.suitHi}"/><stop offset=".55" stop-color="${L.suit}"/><stop offset="1" stop-color="${L.suitLo}"/></linearGradient></defs>${s}</svg>`;
}

const texCache = new Map();
async function svgTexture(svg, w, h) {
  const key = svg + w; if (texCache.has(key)) return texCache.get(key);
  const p = (async () => {
    const img = new Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); await img.decode();
    const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(img, 0, 0, w, h);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.wrapS = THREE.RepeatWrapping; return t;
  })();
  texCache.set(key, p); return p;
}

// ---------------------------------------------------------------------------------------------------------------
// Materials. Skin gets a softer, lighter ramp (faces never go muddy) and a warm cel rim on the sun side.
const SKIN_RAMP = toonRamp({ levels: [.6, .84, 1], edges: [.3, .5], soft: .06 });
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
const skinMat = (c, o = {}) => rim(toonMat(c, { ramp: SKIN_RAMP, grain: { amount: .035, scale: 9, ramp: .03 }, ...o }), .55);
const clothMat = (c, o = {}) => rim(toonMat(c, { ramp: CLOTH_RAMP, grain: { amount: .08, scale: 14, ramp: .05 }, ...o }), .35);

// ---------------------------------------------------------------------------------------------------------------
// Geometry helpers
function bodyProfile(L) { // (r, y) for the egg body, bottom to top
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
// A point on the body's front surface at (x, y), pushed out by `out` metres; the surface's outward direction as well.
function bodyPoint(L, prof, x, y, out) {
  const r = rAt(prof, y), z0 = Math.sqrt(Math.max(r * r - x * x, 0)), z = z0 + bellyAt(L, y) * (r > 0 ? (z0 / r) ** 2 : 0);
  const n = new V3(x, 0, z0 || 1e-3).normalize(); return new V3(x, y, z).addScaledVector(n, out);
}
// A thin slab lying on the body: half-width w(t) for t from 0 (top) to 1 (tip), spanning y from yA to yB.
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
// A swept tube with a flattened cross-section: wide along the head's surface, thin away from it.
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
const sphereGeo = (ws, hs) => new THREE.SphereGeometry(1, ws, hs);

// ---------------------------------------------------------------------------------------------------------------
// One billionaire.
export async function makeBillionaire(kind = 'swoop', { cheap = CHEAP } = {}) {
  const L = LOOKS[kind]; const R = L.R; const q = cheap ? .6 : 1; const seg = n => Math.max(6, Math.round(n * q));
  const faceRes = cheap ? 512 : 1024, suitW = cheap ? 512 : 1024;
  const [smug, blink, laugh, suit] = await Promise.all([
    svgTexture(faceSVG(kind, 'smug', L), faceRes, faceRes), svgTexture(faceSVG(kind, 'blink', L), faceRes, faceRes),
    svgTexture(faceSVG(kind, 'laugh', L), faceRes, faceRes), svgTexture(suitSVG(kind, L), suitW, suitW / 2)]);
  const ink = (m, o = {}) => { if (!cheap || o.always) inkOutline(m, { px: 2.4, maxWorld: .028, ...o }); return m; };
  const add = (parent, geo, mat, o = {}) => { const m = new THREE.Mesh(geo, mat); m.castShadow = !cheap; m.receiveShadow = true; parent.add(m); if (o.ink !== false) ink(m, o); return m; };

  const root = new THREE.Group(); root.name = 'billionaire-' + kind;
  const shadow = blobShadow({ radius: .62, opacity: .5, squash: .8 }); root.add(shadow);
  const hips = new THREE.Group(); hips.position.y = L.y0 + .06; root.add(hips);               // roll and lean pivot
  const body = new THREE.Group(); body.position.y = -hips.position.y; hips.add(body);          // body parts in root space
  const prof = bodyProfile(L);
  const skinC = new THREE.Color(L.skin).getHex(), suitC = new THREE.Color(L.suit).getHex();

  // the egg body in its suit
  add(body, bodyGeometry(L, prof, seg(40)), clothMat(0xffffff, { map: suit }), { always: true });
  // tie (Swoop: long, past the belly) or bow tie (Dome)
  const tie = new THREE.Group(); const knotY = L.y1 - .07; tie.position.copy(bodyPoint(L, prof, 0, knotY, 0)); body.add(tie);
  if (L.tie) {
    const tieM = clothMat(L.tie), yA = knotY - .045, yB = L.y0 + .1;
    const g = tieGeometry(L, prof, yA, yB, t => t < .06 ? lerp(.03, .04, t / .06) : t < .9 ? lerp(.04, .072, (t - .06) / .84) : .072 * (1 - (t - .9) / .1) + .0001, .018);
    g.translate(-tie.position.x, -tie.position.y, -tie.position.z); add(tie, g, tieM, { always: true });
    const knot = add(tie, sphereGeo(seg(14), seg(10)), tieM, { always: true }); knot.scale.set(.052, .042, .03); knot.position.set(0, 0, .03);
  } else {
    const bowM = clothMat(L.bow);
    for (const s of [-1, 1]) { const w = add(tie, new THREE.ConeGeometry(.055, .1, seg(12)), bowM); w.rotation.z = s * PI / 2; w.position.set(-s * .055, 0, .035); w.scale.set(1, 1, .55); }
    const k = add(tie, sphereGeo(seg(10), seg(8)), bowM); k.scale.set(.028, .03, .022); k.position.set(0, 0, .045);
  }
  // legs and shoes: tiny, on pivots at the hip so they can step
  const trouserM = clothMat(new THREE.Color(L.suitLo).getHex()), shoeM = toonMat(0x2a1d16, { ramp: CLOTH_RAMP, grain: false });
  const legs = [];
  for (const s of [-1, 1]) {
    const leg = new THREE.Group(); leg.position.set(s * .15, L.y0 + .1, 0); root.add(leg);
    const shin = add(leg, new THREE.CylinderGeometry(.068, .062, L.y0 + .04, seg(14)), trouserM); shin.position.y = -(L.y0 + .04) / 2;
    const shoe = add(leg, sphereGeo(seg(16), seg(10)), shoeM, { always: true }); shoe.scale.set(.1, .065, .17); shoe.position.set(s * .01, -L.y0 - .03, .05);
    legs.push(leg);
  }
  // arms: upper sleeve, an elbow, forearm sleeve, white cuff, round hand
  const sleeveM = clothMat(suitC), cuffM = clothMat(new THREE.Color(L.shirt).getHex()), handM = skinMat(skinC);
  const arms = [];
  for (const s of [-1, 1]) {
    const yS = L.y1 - .19, sh = new THREE.Group(); sh.position.set(s * (rAt(prof, yS) - .03), yS, -.02); body.add(sh);
    const up = add(sh, new THREE.CapsuleGeometry(.075, .12, seg(4), seg(12)), sleeveM); up.position.y = -.1;
    const el = new THREE.Group(); el.position.y = -.2; sh.add(el);
    const lo = add(el, new THREE.CapsuleGeometry(.072, .08, seg(4), seg(12)), sleeveM); lo.position.y = -.06;
    const cf = add(el, new THREE.CylinderGeometry(.078, .078, .04, seg(14)), cuffM, { ink: false }); cf.position.y = -.15;
    const hd = add(el, sphereGeo(seg(14), seg(10)), handM); hd.scale.set(.085, .09, .08); hd.position.y = -.22;
    arms.push({ sh, el });
  }
  // neck and head on a pivot at the collar: the bobble
  const neckPivot = new THREE.Group(); neckPivot.position.set(0, L.y1 - .04, 0); body.add(neckPivot);
  add(neckPivot, new THREE.CylinderGeometry(.1, .12, .16, seg(14)), skinMat(skinC), { ink: false }).position.y = .04;
  const head = new THREE.Group(); head.position.y = R * .86; neckPivot.add(head);
  const shape = HEAD_SHAPE[kind], base = poleSphere(seg(64), seg(48));
  const faceM = skinMat(0xffffff, { map: smug });
  const headMesh = add(head, shapeSphere(base, d => shape(d).multiplyScalar(R)), faceM, { always: true });
  const onHead = (d, out = 0) => shape(d).multiplyScalar(R).addScaledVector(d, out);
  const featM = skinMat(skinC);
  const nose = add(head, sphereGeo(seg(18), seg(12)), featM, { always: true }); nose.position.copy(onHead(NOSE, kind === 'swoop' ? .025 : .035)); nose.castShadow = false;
  if (kind === 'swoop') nose.scale.set(.075, .066, .07); else { nose.scale.set(.058, .07, .085); nose.rotation.x = .25; }
  for (const s of [-1, 1]) { const e = add(head, sphereGeo(seg(14), seg(10)), featM, { always: true }); e.position.copy(onHead(nrm(s, .04, -.08), -.02)); e.scale.set(.05, .1, .075); e.rotation.y = s * .3; e.castShadow = false; }
  // hair: the head again, inflated inside the hairline, tucked inside the skull outside it
  const hairM = rim(toonMat(L.hair, { ramp: CLOTH_RAMP, grain: { amount: .07, scale: 30, ramp: .03 } }), .6);
  const hairBase = poleSphere(seg(96), seg(72));
  if (kind === 'swoop') {
    const mask = d => d.y - (.08 + .42 * d.z - .1 * Math.max(-d.z, 0));   // high on the forehead, low at the nape
    add(head, shapeSphere(hairBase, d => { const t = ss(mask(d), -.05, .04);
      const puff = 1.07 + .14 * ss(d.y, .25, .9) * ss(d.z, -.3, .7) + .06 * ss(d.x, -.3, .9) * ss(d.y, .1, .7);
      return shape(d).multiplyScalar(R * lerp(.97, puff, t)); }), hairM, { always: true }).castShadow = false;
    const waveM = rim(toonMat(0xffe877, { ramp: CLOTH_RAMP, grain: { amount: .07, scale: 30, ramp: .03 } }), .6);
    // the swoop: a fat comb-over wave from the back-left, over the crown, curling out over the right brow
    const c = new V3(), P = (x, y, z) => new V3(x, y, z).multiplyScalar(R);
    const sw = sweep([P(-.66, .52, -.5), P(-.6, 1.02, .05), P(-.12, 1.3, .46), P(.42, 1.2, .7), P(.84, .94, .6), P(1.0, .66, .36)],
      t => [R * (.14 + .46 * Math.sin(PI * Math.min(1, t * 1.05)) ** .7), R * (.08 + .2 * Math.sin(PI * t)), 0], { segs: seg(56), radial: seg(14), centre: c });
    add(head, sw, waveM, { always: true }).castShadow = false;
    // the absurd curl: a fat spiral facing front, over the right brow, winding in on itself
    const cc = P(.5, .86, .86), curl = [];
    for (let i = 0; i <= 14; i++) { const u = i / 14, a = .4 - u * 2.1 * PI, r = R * lerp(.34, .07, u);
      curl.push(new V3(cc.x + r * Math.cos(a), cc.y + r * Math.sin(a), cc.z + R * .06 * u)); }
    const curlC = cc.clone().add(new V3(0, 0, -R * .6));
    add(head, sweep(curl, t => [R * lerp(.14, .06, t), R * lerp(.09, .04, t), 0], { segs: seg(48), radial: seg(10), centre: curlC }), waveM, { always: true }).castShadow = false;
  } else {
    // the fringe: a band round the back from temple to temple, at ear height
    const mask = d => Math.min(d.y + .22, .24 - d.y + .08 * Math.min(d.z, 0), .3 - d.z);
    add(head, shapeSphere(hairBase, d => { const t = ss(mask(d), -.05, .04); return shape(d).multiplyScalar(R * lerp(.97, 1.055, t)); }), hairM, { always: true });
  }
  // round glasses: rims sit on the drawn eyes (same direction function as the SVG), arms run back to the ears
  if (L.glasses) {
    const rimM = toonMat(0x3b2516, { ramp: CLOTH_RAMP, grain: false });
    const lensM = new THREE.MeshBasicMaterial({ map: lensGlint(), transparent: true, depthWrite: false, opacity: .9 });
    const ctr = [-1, 1].map(s => onHead(EYE(s), .05));
    for (const [i, s] of [-1, 1].entries()) {
      const g = new THREE.Group(); g.position.copy(ctr[i]); g.lookAt(ctr[i].clone().add(EYE(s).lerp(new V3(0, 0, 1), .5))); head.add(g);
      const ring = add(g, new THREE.TorusGeometry(.082, .013, seg(8), seg(32)), rimM, { ink: false }); ring.castShadow = false;
      const lens = new THREE.Mesh(new THREE.CircleGeometry(.08, seg(24)), lensM); lens.renderOrder = 2; g.add(lens);
      const ear = onHead(nrm(s, .1, -.05), .02), from = ctr[i].clone().add(new V3(s * .08, 0, -.02));
      const arm = add(head, new THREE.CylinderGeometry(.009, .009, from.distanceTo(ear), 6), rimM, { ink: false });
      arm.position.copy(from).lerp(ear, .5); arm.quaternion.setFromUnitVectors(new V3(0, 1, 0), ear.clone().sub(from).normalize()); arm.castShadow = false;
    }
    const br = add(head, new THREE.TorusGeometry(.04, .011, seg(6), seg(12), PI), rimM, { ink: false }); br.position.copy(ctr[0]).lerp(ctr[1], .5); br.position.y += .0; br.position.z += .005;
  }

  // ---- the motion: a pure function of time and two blend weights
  const tmpW = {};
  const pose = ({ walk = 0, laugh: lg = 0 } = {}, t = 0, worldPos) => {
    const idle = Math.max(0, 1 - walk - lg);
    const p = t * 2 * PI * 1.15;                 // waddle: 1.15 strides a second (2.3 steps)
    const sp = Math.sin(p), cp = Math.cos(p);
    const lq = t * 2 * PI * 2.4, sl = Math.sin(lq); // laugh: belly shakes at 2.4 Hz
    const br = Math.sin(t * 2 * PI * .3);        // idle breath
    // hips: the waddle rolls onto the standing leg and bobs at each passing step; the laugh leans back and shakes
    hips.rotation.z = walk * .14 * sp + idle * .015 * br;
    hips.rotation.x = walk * .06 + lg * (-.17 + .03 * sl);
    hips.rotation.y = walk * .1 * sp;
    hips.position.y = L.y0 + .06 + walk * .05 * (1 - Math.abs(sp)) + lg * .025 * Math.abs(sl);
    const sq = lg * .04 * Math.sin(2 * lq) + idle * .01 * br; body.scale.set(1 - sq * .5, 1 + sq, 1 - sq * .5);
    // legs step; the swinging foot lifts
    legs[0].rotation.x = walk * -.5 * sp; legs[1].rotation.x = walk * .5 * sp;
    legs[0].position.y = L.y0 + .1 + walk * .05 * Math.max(0, cp); legs[1].position.y = L.y0 + .1 + walk * .05 * Math.max(0, -cp) + lg * .03 * Math.max(0, Math.sin(lq * .5));
    // arms swing against the legs. Swoop's laugh: both hands to the belly. Dome brags instead: fists on his hips,
    // elbows out wide, rocking on his heels (standing and laughing alike), so the pair reads as a scene.
    const brag = kind === 'dome' ? idle + lg : 0, belly = kind === 'dome' ? 0 : lg;
    for (const [i, s] of [-1, 1].entries()) {
      const { sh, el } = arms[i];
      sh.rotation.x = walk * .55 * sp * s + belly * (-.8 + .05 * sl) + (kind === 'dome' ? 0 : idle * -.08) + brag * (.12 + .03 * sl);
      sh.rotation.z = s * (walk * .22 + (kind === 'dome' ? 0 : idle * .16)) + belly * -s * .55 + brag * s * (1.15 + .04 * sl);
      el.rotation.x = walk * -.25 + belly * -.35 + brag * -.15;
      el.rotation.z = brag * -s * 1.5;
    }
    if (brag) { hips.rotation.x += brag * (-.07 + .05 * Math.sin(t * 2 * PI * .7)); }
    // the bobblehead: the head lags the body and overshoots
    neckPivot.rotation.z = walk * -.17 * Math.sin(p - 1.0) + lg * .07 * Math.sin(lq * .5) + idle * .03 * Math.sin(t * 1.1);
    neckPivot.rotation.x = walk * .07 * Math.sin(2 * p - .6) + lg * (-.32 + .07 * Math.sin(2 * lq - .4)) + idle * .03 * br;
    neckPivot.rotation.y = walk * -.08 * sp + idle * .1 * Math.sin(t * .4);
    // the tie swings with the stride and the wind
    windAt(worldPos || root.position, t, tmpW);
    tie.rotation.z = walk * .1 * Math.sin(p - .7) + .02 * tmpW.flutter; tie.rotation.x = lg * -.08 * Math.abs(sl) - .03 * Math.abs(tmpW.x);
    // the face: laugh, or a blink every few seconds
    const blinking = ((t * .37 + (kind === 'dome' ? .5 : 0)) % 1) < .045;
    const want = lg > .5 ? laugh : blinking ? blink : smug; if (faceM.map !== want) { faceM.map = want; }
  };
  root.userData.bb = { pose, kind, height: L.y1 + R * 2 + .1, head };
  pose({}, 0);
  return root;
}
function lensGlint() { // a faint lens with two diagonal glints, upper left (rule 3)
  const n = 128, c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d');
  g.fillStyle = 'rgba(235,245,255,.16)'; g.beginPath(); g.arc(n / 2, n / 2, n / 2, 0, 2 * PI); g.fill();
  g.strokeStyle = 'rgba(255,255,255,.85)'; g.lineCap = 'round'; g.lineWidth = 9; g.beginPath(); g.moveTo(n * .28, n * .52); g.lineTo(n * .52, n * .26); g.stroke();
  g.lineWidth = 5; g.beginPath(); g.moveTo(n * .38, n * .66); g.lineTo(n * .66, n * .37); g.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// ---------------------------------------------------------------------------------------------------------------
// Choreography, shared by both halves. Positions are laid out relative to the default camera (yaw 28°).
const YAW0 = 28 * PI / 180, RIGHT = new V3(Math.cos(YAW0), 0, -Math.sin(YAW0)), AWAY = new V3(-Math.sin(YAW0), 0, -Math.cos(YAW0));
const camRel = (a, b) => RIGHT.clone().multiplyScalar(a).addScaledVector(AWAY, b);
const CAST = [
  { kind: 'swoop', left: 'trump', A: camRel(-2.5, .55), B: camRel(-.55, -.35), offset: 0 },
  { kind: 'dome', left: 'bezos', A: camRel(2.45, -.75), B: camRel(.85, .45), offset: 3.6 },
];
// A 15 s loop: walk A->B (4.5 s), laugh (3 s), walk back (4.5 s), laugh (3 s). Returns position, yaw and weights.
function stageDirections(c, time) {
  const P = 15, t = ((time + c.offset) % P + P) % P, ramp = .4;
  const seg = t < 4.5 ? 0 : t < 7.5 ? 1 : t < 12 ? 2 : 3;
  const st = [0, 4.5, 7.5, 12][seg], len = [4.5, 3, 4.5, 3][seg], u = (t - st) / len;
  const walking = seg === 0 || seg === 2;
  const edge = Math.min(t - st, st + len - t);
  const k = ss(edge, 0, ramp);                                           // 0 at each seam, 1 inside
  const walk = walking ? k : 0, laugh = walking ? 0 : k;
  const from = seg < 2 ? c.A : c.B, to = seg < 2 ? c.B : c.A;
  const pos = walking ? from.clone().lerp(to, ss(u, 0, 1) * .15 + u * .85) : (seg === 1 ? c.B : c.A).clone();
  const dir = to.clone().sub(from), walkYaw = Math.atan2(dir.x, dir.z), faceYaw = YAW0 + (c.kind === 'swoop' ? .25 : -.3);
  // turn: while walking face the path; while laughing face the audience; turn over the seams
  const turn = walking ? ss(t - st, 0, .7) : 1 - ss(t - st, 0, .7) * 0;
  let yaw;
  if (walking) { const prevYaw = faceYaw; yaw = angLerp(prevYaw, walkYaw, ss(t - st, 0, .6)); yaw = angLerp(yaw, faceYaw, ss(t - (st + len - .5), 0, .5)); }
  else yaw = faceYaw;
  void turn;
  return { pos, yaw, walk, laugh };
}
function angLerp(a, b, k) { let d = ((b - a + PI) % (2 * PI) + 2 * PI) % (2 * PI) - PI; return a + d * k; }

// ---------------------------------------------------------------------------------------------------------------
// The set around them (new look): cobbles, coin pile, money bags, two stalls, bunting, trees, houses.
function hash(i) { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
function buildSet(scene, cheap, ink) {
  const g = new THREE.Group(); scene.add(g);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(260, 260).rotateX(-PI / 2), toonMat(0x9cb04e, { grain: { amount: .16, scale: .45 } }));
  ground.receiveShadow = true; g.add(ground);
  const mortar = new THREE.Mesh(new THREE.CircleGeometry(7.6, 64).rotateX(-PI / 2), toonMat(0xa8977c, { grain: { amount: .12, scale: 2 } }));
  mortar.position.y = .004; mortar.receiveShadow = true; g.add(mortar);
  // cobbles: a hashed, jittered grid, thinning toward the edge
  const step = cheap ? .36 : .26, Rc = 7.3, cobbleGeo = new THREE.SphereGeometry(1, cheap ? 7 : 10, cheap ? 3 : 4, 0, 2 * PI, 0, PI / 2);
  const mats = [], cols = [0xcdbb9c, 0xc4b194, 0xd5c4a6, 0xbfae92, 0xcfbb98].map(h => new THREE.Color(h));
  const m4 = new THREE.Matrix4(), qq = new THREE.Quaternion(), sc = new V3(), ps = new V3();
  let n = 0; const N = Math.ceil((2 * Rc / step) ** 2); const cob = new THREE.InstancedMesh(cobbleGeo, toonMat(0xffffff, { grain: { amount: .12, scale: 4 } }), N);
  for (let ix = -Rc; ix <= Rc; ix += step) for (let iz = -Rc; iz <= Rc; iz += step) {
    const id = n * 7.13 + ix * 13.7 + iz * 3.1, x = ix + (hash(id) - .5) * step * .35 + ((Math.round(iz / step) & 1) * step * .5), z = iz + (hash(id + 1) - .5) * step * .3;
    const r = Math.hypot(x, z); if (r > Rc || hash(id + 2) > 1.05 - ss(r, Rc - 2.2, Rc)) continue; if (n >= N) break;
    ps.set(x, 0, z); qq.setFromAxisAngle(new V3(0, 1, 0), hash(id + 3) * PI); sc.set(step * (.42 + .06 * hash(id + 4)), .018 + .014 * hash(id + 5), step * (.38 + .06 * hash(id + 6)));
    m4.compose(ps, qq, sc); cob.setMatrixAt(n, m4); cob.setColorAt(n, cols[Math.floor(hash(id + 7) * cols.length)].clone().multiplyScalar(.95 + .1 * hash(id + 8))); n++;
  }
  cob.count = n; cob.receiveShadow = true; g.add(cob); void mats;
  // the coin pile: a mound of gold, with a few strays
  const pile = camRel(.35, 2.3), coinGeo = new THREE.CylinderGeometry(.09, .09, .024, cheap ? 12 : 20);
  const NC = cheap ? 70 : 200, coins = new THREE.InstancedMesh(coinGeo, rim(toonMat(PAL.yellow, { grain: false, emissive: 0x3a2200 }), .8), NC);
  for (let i = 0; i < NC; i++) {
    const a = hash(i * 3.3) * 2 * PI, stray = i > NC * .9, r = stray ? .9 + hash(i * 5.1) * 1.2 : Math.sqrt(hash(i * 7.7)) * .75;
    const y = stray ? .012 : .5 * Math.pow(1 - r / .75, 1.2) * (.75 + .25 * hash(i * 9.1)) + .012;
    ps.set(pile.x + Math.cos(a) * r, y, pile.z + Math.sin(a) * r);
    qq.setFromEuler(new THREE.Euler((hash(i * 2.2) - .5) * (stray ? .1 : 1.1), hash(i * 4.4) * PI, (hash(i * 6.6) - .5) * (stray ? .1 : 1.1))); sc.set(1, 1, 1);
    m4.compose(ps, qq, sc); coins.setMatrixAt(i, m4);
  }
  coins.castShadow = true; coins.receiveShadow = true; g.add(coins); if (!cheap) ink(coins, { px: 1.6 });
  const pb = blobShadow({ radius: 1.0, opacity: .45 }); pb.position.set(pile.x, .012, pile.z); g.add(pb);
  // money bags: a lathed sack, a cinched neck, a rope tie
  const bagProf = [[0, 0], [.2, .01], [.34, .1], [.38, .26], [.32, .44], [.16, .56], [.1, .6], [.16, .68], [.2, .74], [.12, .76], [0, .76]].map(([r, y]) => new THREE.Vector2(r, y));
  const bagGeo = new THREE.LatheGeometry(new THREE.SplineCurve(bagProf).getPoints(cheap ? 16 : 30), cheap ? 14 : 28);
  for (const [a, b, s, ry] of [[-.85, 1.85, 1, .4], [1.65, 2.0, .8, -.5]]) {
    const p = camRel(a, b), bag = new THREE.Mesh(bagGeo, rim(toonMat(0xe7cf9c, { grain: { amount: .14, scale: 10 } }), .4));
    bag.position.set(p.x, 0, p.z); bag.scale.setScalar(s); bag.rotation.set(0, ry, s < 1 ? .12 : -.05); bag.castShadow = bag.receiveShadow = true; g.add(bag); ink(bag);
    const rope = new THREE.Mesh(new THREE.TorusGeometry(.11, .022, 6, 16), toonMat(0x9a5a2a)); rope.rotation.x = PI / 2; rope.position.y = .6; bag.add(rope);
    const coin = new THREE.Mesh(new THREE.CircleGeometry(.12, 20), toonMat(PAL.yellow, { grain: false })); coin.position.set(0, .3, .375); coin.rotation.x = -.15; bag.add(coin); ink(coin, { px: 1.8 });
    const bs = blobShadow({ radius: .48 * s, opacity: .5 }); bs.position.set(p.x, .012, p.z); g.add(bs);
  }
  // two market stalls behind, striped awnings that move with the wind
  const stripe = (() => { const c = document.createElement('canvas'); c.width = 256; c.height = 8; const x = c.getContext('2d');
    for (let i = 0; i < 8; i++) { x.fillStyle = i % 2 ? '#fbf0d4' : '#d7262c'; x.fillRect(i * 32, 0, 32, 8); } const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
  const stripeB = stripe.clone(); stripeB.image = (() => { const c = document.createElement('canvas'); c.width = 256; c.height = 8; const x = c.getContext('2d');
    for (let i = 0; i < 8; i++) { x.fillStyle = i % 2 ? '#fbf0d4' : '#3a7bd5'; x.fillRect(i * 32, 0, 32, 8); } return c; })(); stripeB.needsUpdate = true;
  for (const [a, b, ry, tex] of [[-4.4, 5.6, .35, stripe], [4.1, 6.4, -.3, stripeB]]) {
    const p = camRel(a, b), s = new THREE.Group(); s.position.set(p.x, 0, p.z); s.rotation.y = YAW0 + ry; g.add(s);
    const part = (geo, mat, x, y, z, o = {}) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; s.add(m); if (o.ink !== false) ink(m, o); return m; };
    part(new THREE.BoxGeometry(2.8, 1.1, 1.3), toonMat(PAL.wood), 0, .55, 0);
    part(new THREE.BoxGeometry(3.0, .1, 1.6), toonMat(PAL.cream), 0, 1.15, .1);
    for (const x of [-1.35, 1.35]) part(new THREE.CylinderGeometry(.06, .07, 2.5, 8), toonMat(PAL.wood), x, 1.25, .75);
    for (const x of [-1.35, 1.35]) part(new THREE.CylinderGeometry(.06, .07, 2.5, 8), toonMat(PAL.wood), x, 1.25, -.6);
    const aw = new THREE.BoxGeometry(3.1, .05, 1.7, 14, 1, 6); aw.translate(0, 0, .2); aw.rotateX(.28);
    part(aw, toonMat(0xffffff, { map: tex, wind: { amount: .07, from: -.4, stiffness: 1.5 } }), 0, 2.45, .1, { wind: { amount: .07, from: -.4, stiffness: 1.5 } });
    // goods on the counter: little fruit pyramids
    const fruitGeo = new THREE.SphereGeometry(.09, 10, 8), fm = toonMat([0xd7262c, 0xf2a03a, 0x8cc067][Math.floor(hash(a) * 3)]);
    for (let i = 0; i < 9; i++) { const f = new THREE.Mesh(fruitGeo, fm); f.position.set(-.9 + (i % 5) * .2 + (i > 4 ? .1 : 0) + (i > 4 ? 1.0 : 0), 1.27 + (i > 4 ? 0 : 0), .25 + (i % 2) * .1); f.castShadow = true; s.add(f); }
    const sb = blobShadow({ radius: 1.9, squash: .6, opacity: .45 }); sb.position.y = .012; sb.rotation.y = 0; s.add(sb);
  }
  // bunting overhead: one instanced triangle, flipped to hang, wind-driven, one draw call
  const p0 = camRel(-5.2, 3.6), p1 = camRel(5.2, 3.9); p0.y = 3.4; p1.y = 3.3;
  for (const pp of [p0, p1]) { const pole = new THREE.Mesh(new THREE.CylinderGeometry(.06, .08, 3.5, 8), toonMat(PAL.wood)); pole.position.set(pp.x, 1.75, pp.z); pole.castShadow = true; g.add(pole); ink(pole); }
  const sag = u => p0.clone().lerp(p1, u).add(new V3(0, -.55 * Math.sin(PI * u), 0));
  const line = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(Array.from({ length: 17 }, (_, i) => sag(i / 16))), 48, .012, 5), toonMat(0x6a4a30, { grain: false })); g.add(line);
  const flagGeo = new THREE.BufferGeometry(); flagGeo.setAttribute('position', new THREE.Float32BufferAttribute([-.17, 0, 0, .17, 0, 0, 0, .38, 0, .17, 0, 0, -.17, 0, 0, 0, .38, 0], 3)); flagGeo.computeVertexNormals();
  const NF = 22, flags = new THREE.InstancedMesh(flagGeo, toonMat(0xffffff, { wind: { amount: .35, from: 0, stiffness: 1.2 }, side: THREE.DoubleSide, grain: { amount: .08, scale: 8 } }), NF);
  const fc = [PAL.red, PAL.yellow, PAL.blue, PAL.cream, PAL.grass].map(h => new THREE.Color(h)), dirL = p1.clone().sub(p0).setY(0).normalize();
  for (let i = 0; i < NF; i++) { const u = (i + .5) / NF, pp = sag(u); qq.setFromRotationMatrix(new THREE.Matrix4().makeBasis(dirL, new V3(0, -1, 0), new V3().crossVectors(dirL, new V3(0, -1, 0))));
    m4.compose(pp, qq, sc.set(1, 1, 1)); flags.setMatrixAt(i, m4); flags.setColorAt(i, fc[i % fc.length]); }
  flags.castShadow = true; g.add(flags);
  buildBackdrop(g, cheap, ink); buildProps(g, cheap, ink);
  return g;
}

// ---------------------------------------------------------------------------------------------------------------
// The backdrop, layered like a paper theatre: (1) the stalls and props on the square, (2) tree clumps just behind the
// stalls, (3) the town's houses and a clock tower, (4) a row of hills, then the painted sky with cut-out clouds. Each
// plane is a clear value step from the one in front. Everything is merged by material (vertex colours) or instanced,
// so the whole backdrop is a handful of draw calls and keeps its ink outlines on the touch path too.
const _o = new THREE.Object3D();
function M(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  _o.position.set(x, y, z); _o.rotation.set(rx, ry, rz); _o.scale.set(sx, sy, sz); _o.updateMatrix(); return _o.matrix.clone(); }
// A merge kit: add(geometry, colour, matrix, shade?) bakes the colour into vertex colours (shade(y01, normalY) -> k)
function kit() {
  const parts = [], c = new THREE.Color();
  const api = {
    add(geo, color, m, shade) {
      const g = geo.index ? geo.toNonIndexed() : geo.clone();
      for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
      if (!g.attributes.normal) g.computeVertexNormals();
      g.computeBoundingBox(); const bb = g.boundingBox, hgt = Math.max(bb.max.y - bb.min.y, 1e-4), P = g.attributes.position, N = g.attributes.normal;
      c.set(color); const col = new Float32Array(P.count * 3);
      for (let i = 0; i < P.count; i++) { const k = shade ? shade((P.getY(i) - bb.min.y) / hgt, N.getY(i)) : 1; col[i * 3] = c.r * k; col[i * 3 + 1] = c.g * k; col[i * 3 + 2] = c.b * k; }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3)); if (m) g.applyMatrix4(m); g.clearGroups(); parts.push(g); return api;
    },
    build(mat) { return parts.length ? new THREE.Mesh(mergeGeometries(parts, false), mat) : null; },
  };
  return api;
}
// darker underside, a lighter top: the shade function for leaves and clouds
const underShade = (lo = .55, top = 1.1) => (y, ny) => (ny < -.25 ? lo : 1) * lerp(.78, top, ss(y, .05, .9));

// One house, added to the kits in house space `base` (front = +z, toward the default camera).
function addHouse(K, lit, base, { w, h, d = 4, wall, roof, shutter, gable, seed }) {
  const P = (geo, col, m, sh) => K.add(geo, col, base.clone().multiply(m), sh);
  const roofDk = new THREE.Color(roof).multiplyScalar(.62).getHex(), cream = 0xfbf0d4, stone = 0xb7a083;
  P(new THREE.BoxGeometry(w + .24, .55, d + .24), stone, M(0, .27, 0));
  P(new THREE.BoxGeometry(w, h, d), wall, M(0, h / 2, 0), y => lerp(.86, 1, ss(y, 0, .5)));
  // the roof: a gable prism in wall colour, two thick tiled slabs with an overhang, rows of tiles, a ridge cap
  const span = gable ? w : d, len = gable ? d : w, rh = span * (.42 + .22 * hash(seed + 1)), ry = gable ? 0 : PI / 2;
  const R = M(0, h, 0, 0, ry, 0), PR = (geo, col, m) => P(geo, col, R.clone().multiply(m));
  const tri = new THREE.Shape([new THREE.Vector2(-span / 2, 0), new THREE.Vector2(span / 2, 0), new THREE.Vector2(0, rh)]);
  PR(new THREE.ExtrudeGeometry(tri, { depth: len, bevelEnabled: false }).translate(0, 0, -len / 2), wall, M());
  const ang = Math.atan2(rh, span / 2), sl = Math.hypot(rh, span / 2) + .5, th = .22;
  for (const s of [-1, 1]) {
    const cx = s * span / 4 + s * Math.cos(ang) * .25 + s * Math.sin(ang) * th / 2, cy = rh / 2 - Math.sin(ang) * .25 + Math.cos(ang) * th / 2;
    PR(new THREE.BoxGeometry(sl, th, len + .6), roof, M(cx, cy, 0, 0, 0, -s * ang));
    for (const f of [.2, .45, .7]) { // tile rows: raised darker ribs across the slab
      const fx = s * (span / 2 + .5 * Math.cos(ang)) * (1 - f), fy = rh * f - .5 * Math.sin(ang) * (1 - f);
      PR(new THREE.BoxGeometry(.12, .1, len + .62), roofDk, M(fx + s * Math.sin(ang) * th, fy + Math.cos(ang) * th, 0, 0, 0, -s * ang));
    }
    PR(new THREE.BoxGeometry(.16, th + .06, len + .64), roofDk, M(s * (span / 2 + .5 * Math.cos(ang)) + s * Math.sin(ang) * th / 2, -.5 * Math.sin(ang) + Math.cos(ang) * th / 2, 0, 0, 0, -s * ang));
  }
  PR(new THREE.CylinderGeometry(.16, .16, len + .7, 8).rotateX(PI / 2), roofDk, M(0, rh + th * .9, 0));
  // a chimney with a cap
  const chX = (hash(seed + 2) - .5) * (gable ? .2 : w * .5), chZ = gable ? -d * .2 : (hash(seed + 3) > .5 ? .5 : -.5) * d * .25;
  const chH = rh * .7 + 1.1; P(new THREE.BoxGeometry(.55, chH, .55), 0xa65a40, M(chX, h + chH / 2 + .2, chZ));
  P(new THREE.BoxGeometry(.78, .16, .78), 0x5a3a2a, M(chX, h + chH + .25, chZ));
  // a round attic window in the gable
  const fz = d / 2;
  if (gable) { P(new THREE.CylinderGeometry(.34, .34, .1, 16).rotateX(PI / 2), cream, M(0, h + rh * .4, fz + .02));
    (hash(seed + 4) > .5 ? lit : K).add(new THREE.CylinderGeometry(.24, .24, .1, 16).rotateX(PI / 2), hash(seed + 4) > .5 ? 0xffc451 : 0x3d3a58, base.clone().multiply(M(0, h + rh * .4, fz + .05))); }
  // the door: an arch with a stone frame, a step and a knob
  const cols = Math.max(1, Math.round(w / 1.7)), cw = w / cols, doorC = Math.floor(hash(seed + 5) * cols);
  const arch = (wd, ht) => { const r = wd / 2, s = new THREE.Shape(); s.moveTo(-r, 0); s.lineTo(r, 0); s.lineTo(r, ht - r); s.absarc(0, ht - r, r, 0, PI, false); s.lineTo(-r, 0); return s; };
  const dx = -w / 2 + cw * (doorC + .5);
  P(new THREE.ExtrudeGeometry(arch(1.3, 2.25), { depth: .08, bevelEnabled: false }), stone, M(dx, .45, fz));
  P(new THREE.ExtrudeGeometry(arch(.95, 1.95), { depth: .1, bevelEnabled: false }), [0x7a3e22, shutter, 0x5a3a26][Math.floor(hash(seed + 6) * 3)], M(dx, .45, fz + .02));
  P(new THREE.BoxGeometry(1.4, .14, .5), stone, M(dx, .5, fz + .22));
  P(new THREE.SphereGeometry(.07, 8, 6), PAL.yellow, M(dx + .3, 1.35, fz + .14));
  // windows: cream frame, glass (a few lit), a cross, shutters, a sill; flower boxes on some
  const floors = Math.max(1, Math.floor((h - .3) / 1.9));
  for (let f = 0; f < floors; f++) for (let ci = 0; ci < cols; ci++) {
    if (f === 0 && ci === doorC) continue; const id = seed * 17 + f * 5 + ci;
    const x = -w / 2 + cw * (ci + .5), y = 1.75 + f * 1.9; if (y + .6 > h) continue;
    P(new THREE.BoxGeometry(.78, 1.0, .1), cream, M(x, y, fz + .03));
    const on = hash(id + .3) > .72; (on ? lit : K).add(new THREE.BoxGeometry(.58, .8, .1), on ? 0xffc451 : 0x3d3a58, base.clone().multiply(M(x, y, fz + .06)));
    P(new THREE.BoxGeometry(.06, .8, .12), cream, M(x, y, fz + .08)); P(new THREE.BoxGeometry(.58, .06, .12), cream, M(x, y + .05, fz + .08));
    for (const s of [-1, 1]) P(new THREE.BoxGeometry(.3, .98, .06), shutter, M(x + s * .56, y, fz + .05), yy => lerp(.85, 1.05, yy));
    P(new THREE.BoxGeometry(.98, .09, .24), cream, M(x, y - .55, fz + .1));
    if (hash(id + .7) > .6) { P(new THREE.BoxGeometry(.8, .2, .22), 0x8a4a2a, M(x, y - .7, fz + .14));
      for (let k = 0; k < 4; k++) P(new THREE.SphereGeometry(.09, 6, 5), [PAL.red, 0xf08aa8, PAL.yellow][(k + f) % 3], M(x - .3 + k * .2, y - .56, fz + .18)); }
  }
}
function addTower(K, lit, base) { // the clock tower: the far-centre landmark the path leads to
  const P = (geo, col, m, sh) => K.add(geo, col, base.clone().multiply(m), sh), cream = 0xfbf0d4, wall = 0xe8c48c;
  P(new THREE.BoxGeometry(3.6, .7, 3.6), 0xb7a083, M(0, .35, 0));
  P(new THREE.BoxGeometry(3, 10.5, 3), wall, M(0, 5.25, 0), y => lerp(.84, 1, ss(y, 0, .4)));
  P(new THREE.BoxGeometry(3.4, .4, 3.4), cream, M(0, 10.6, 0));
  P(new THREE.ConeGeometry(2.55, 3.6, 4).rotateY(PI / 4), 0x3f7f86, M(0, 12.6, 0), y => lerp(.8, 1.1, y));
  P(new THREE.CylinderGeometry(.06, .06, 1.2, 6), 0x5a3a2a, M(0, 14.9, 0)); P(new THREE.SphereGeometry(.18, 10, 8), PAL.yellow, M(0, 15.5, 0));
  P(new THREE.CylinderGeometry(1.05, 1.05, .14, 28).rotateX(PI / 2), 0x5a3a2a, M(0, 8.8, 1.52));
  P(new THREE.CylinderGeometry(.92, .92, .14, 28).rotateX(PI / 2), cream, M(0, 8.8, 1.56));
  P(new THREE.BoxGeometry(.1, .62, .08), 0x3b2516, M(.16, 8.95, 1.66, 0, 0, -.5)); P(new THREE.BoxGeometry(.1, .45, .08), 0x3b2516, M(-.16, 8.72, 1.66, 0, 0, -2.2));
  for (const y of [3.0, 5.6]) { P(new THREE.ExtrudeGeometry((() => { const s = new THREE.Shape(); s.moveTo(-.4, 0); s.lineTo(.4, 0); s.lineTo(.4, .8); s.absarc(0, .8, .4, 0, PI, false); s.lineTo(-.4, 0); return s; })(), { depth: .1, bevelEnabled: false }), cream, M(0, y, 1.5));
    lit.add(new THREE.BoxGeometry(.56, .9, .1), 0xffc451, base.clone().multiply(M(0, y + .55, 1.55))); }
}

// Trees: three shapes (a tall tiered pine, a squat pine, a round puff tree), instanced, each tier with a darker
// underside, a lighter top and a warm rim. Their clumps sit behind and between the stalls at uneven heights.
function treeGeometry(type) {
  const K = kit(), bark = 0x6e4426;
  const tier = (r, hh) => new THREE.LatheGeometry([[0, 0], [.8, .02], [1, .1], [.93, .2], [.62, .52], [.3, .8], [0, 1]].map(([x, y]) => new THREE.Vector2(x * r, y * hh)), 12);
  if (type === 2) {
    K.add(new THREE.CylinderGeometry(.13, .2, 1.8, 7), bark, M(0, .9, 0));
    for (const [x, y, z, r] of [[0, 2.2, 0, 1.2], [-.75, 1.85, .25, .85], [.8, 1.95, -.1, .9], [.15, 3.0, .1, .82], [-.35, 2.7, -.45, .7]])
      K.add(new THREE.SphereGeometry(r, 12, 9), 0x5d9334, M(x, y, z), underShade(.6, 1.12));
  } else {
    const tiers = type === 0 ? [[1.45, 1.7, .9], [1.12, 1.5, 1.95], [.78, 1.4, 2.95]] : [[1.6, 1.6, .7], [1.08, 1.6, 1.75]];
    K.add(new THREE.CylinderGeometry(.15, .24, 1.4, 7), bark, M(0, .7, 0));
    for (const [r, hh, y] of tiers) K.add(tier(r, hh), 0x2f7040, M(0, y, 0), underShade(.55, 1.16));
  }
  return K;
}
function buildTrees(g, cheap, ink) {
  // [right, away, scale, type, depth plane]; the plane sets a darker, warmer tint toward the back
  const list = [[-6.6, 9.0, .85, 0, 0], [-4.7, 9.8, .6, 2, 0], [-3.2, 9.2, .5, 1, 0], [-8.4, 10.6, .7, 2, 0],
    [3.0, 10.2, .7, 0, 0], [5.6, 9.6, .62, 2, 0], [7.3, 10.6, .95, 1, 0],
    [-11.5, 14, 1.0, 0, 1], [-13.8, 15.5, .8, 1, 1], [-9.4, 16, .7, 2, 1], [10.6, 14.5, .9, 2, 1], [13.2, 16, 1.15, 0, 1], [8.8, 17, .75, 0, 1],
    [-4.2, 17.5, .8, 0, 1], [4.6, 18, .65, 1, 1],
    [-21, 34, 1.3, 0, 2], [-8.6, 33.5, 1.1, 2, 2], [8.8, 34, 1.2, 0, 2], [21.5, 33.5, 1.0, 2, 2], [-29, 32.5, 1.1, 1, 2], [29, 33, 1.2, 0, 2], [-15, 35, .9, 1, 2], [15.2, 35.4, .95, 1, 2]];
  for (let i = 0; i < (cheap ? 10 : 22); i++) { const a = PI * .6 + i / (cheap ? 10 : 22) * PI * .8 + hash(i + 70) * .1, r = 13 + hash(i + 80) * 9; // round the back, for the orbit
    list.push([Math.sin(a) * r, Math.cos(a) * r, .8 + hash(i + 90) * .6, i % 3, 1]); }
  const tint = [new THREE.Color(1, 1, 1), new THREE.Color(.86, .84, .74), new THREE.Color(.76, .7, .6)];
  const wind = { amount: .035, from: 1.2, stiffness: 2 };
  const mat = rim(toonMat(0xffffff, { vertexColors: true, wind, grain: { amount: .08, scale: 3 } }), .7);
  const blobs = blobShadow({ radius: 1, opacity: .4 }), M4 = new THREE.Matrix4();
  const shadowInst = new THREE.InstancedMesh(blobs.geometry, blobs.material, list.length); shadowInst.renderOrder = 1; shadowInst.userData.noFit = true;
  for (const type of [0, 1, 2]) {
    const mine = list.filter(t => t[3] === type); if (!mine.length) continue;
    const im = new THREE.InstancedMesh(treeGeometry(type).build(mat).geometry, mat, mine.length);
    mine.forEach(([a, b, s, , pl], i) => { const p = camRel(a, b); im.setMatrixAt(i, M(p.x, 0, p.z, 0, hash(a * 3 + b) * 6, 0, s, s * (.9 + .25 * hash(a + b)), s)); im.setColorAt(i, tint[pl]); });
    im.castShadow = true; im.receiveShadow = true; g.add(im); ink(im, { always: true, px: 2.4, maxWorld: .12, wind });
  }
  list.forEach(([a, b, s], i) => { const p = camRel(a, b); shadowInst.setMatrixAt(i, M4.compose(new V3(p.x, .013, p.z), new THREE.Quaternion(), new V3(2.6 * s, 1, 2.6 * s))); });
  g.add(shadowInst);
}

function buildBackdrop(g, cheap, ink) {
  // plane 3: the town. A row of houses round the back of the square, the clock tower at the end of the path.
  const K = kit(), lit = kit();
  const walls = [0xf6e1b6, 0xf2b98a, 0xeaa08a, 0xf3cf74, 0xc4d39a, 0xa9c8d8, 0xf0c8a0], roofs = [0xc4532f, 0xa63a2a, 0xd9792e, 0x3f7f86, 0x4d6a9a, 0xb8462e],
    shutters = [0x3a7bd5, 0x4f8a3e, PAL.red, 0x3f7f86, 0xd9792e];
  const row = [[-44.2, 41, 4.6, 4], [-36.9, 42.5, 5.4, 5.6], [-29.4, 40.6, 4.4, 3.9], [-22.4, 42, 5.2, 5.6], [-15.1, 41, 4.8, 4], [-8.3, 42.6, 4.4, 4.2],
    [8.8, 42.2, 4.8, 4], [15.6, 40.8, 5.2, 5.6], [22.6, 42, 4.4, 3.9], [29.1, 41, 5.4, 4.2], [36.1, 42.6, 4.6, 4], [42.9, 41.2, 5, 5.6]];
  row.forEach(([a, b, w, h], i) => { const p = camRel(a, b);
    addHouse(K, lit, M(p.x, 0, p.z, 0, YAW0 - a * .012 + (hash(i + 50) - .5) * .14, 0), { w, h, d: 4, wall: walls[i % walls.length], roof: roofs[(i * 5 + 2) % roofs.length],
      shutter: shutters[(i * 3 + 1) % shutters.length], gable: hash(i + 60) > .45, seed: i + 1 }); });
  const tp = camRel(.4, 46); addTower(K, lit, M(tp.x, 0, tp.z, 0, YAW0, 0));
  const town = K.build(toonMat(0xffffff, { vertexColors: true, grain: { amount: .07, scale: 2.5 } })); town.castShadow = false; town.receiveShadow = true; g.add(town);
  ink(town, { always: true, px: 2.4, maxWorld: .14 });
  const glow = lit.build(patchMaterial(new THREE.MeshBasicMaterial({ vertexColors: true }), { fog: true })); g.add(glow);
  buildTrees(g, cheap, ink);
  // plane 4: two rows of hill flats, ochre-olive in front of a warm brown ridge, all the way round
  const H = kit();
  for (const [R, n, hMin, hMax, colr] of [[66, cheap ? 12 : 16, 4, 8, 0x7f8f3c], [82, cheap ? 10 : 14, 9, 15, 0x9a6a44]]) {
    for (let i = 0; i < n; i++) {
      const a = i / n * 2 * PI + hash(R + i) * .2, W = 2 * PI * R / n * 1.35, s = new THREE.Shape(), bumps = 3 + Math.floor(hash(R * i + 3) * 3);
      s.moveTo(-W / 2, -1);
      for (let k = 0; k <= bumps; k++) { const x = -W / 2 + W * k / bumps, y = lerp(hMin, hMax, hash(R + i * 7 + k)) * (k === 0 || k === bumps ? .6 : 1);
        if (k === 0) s.lineTo(x, y); else s.quadraticCurveTo(x - W / bumps / 2, y + (hMax - hMin) * .5, x, y); }
      s.lineTo(W / 2, -1); s.lineTo(-W / 2, -1);
      const geo = new THREE.ExtrudeGeometry(s, { depth: 1.2, bevelEnabled: false, curveSegments: 8 }), p = new V3(Math.sin(a) * R, 0, Math.cos(a) * R);
      H.add(geo, colr, M(p.x, 0, p.z, 0, a + PI, 0), y => lerp(.8, 1.08, y));
    }
  }
  const hills = H.build(toonMat(0xffffff, { vertexColors: true, grain: { amount: .06, scale: .6 } })); g.add(hills); ink(hills, { always: true, px: 2.6, maxWorld: .5 });
  // the sky's cut-out clouds: flattened puffs, lit cream on top, peach underneath
  const C = kit();
  for (let i = 0; i < 7; i++) {
    const az = (i / 7 - .5) * 2.4 + (hash(i + 101) - .5) * .25, el = .07 + hash(i + 102) * .1, R = 150, dir = AWAY.clone().applyAxisAngle(new V3(0, 1, 0), az);
    const c = dir.multiplyScalar(R * Math.cos(el)).setY(R * Math.sin(el)), sz = 7 + hash(i + 103) * 6, face = Math.atan2(-c.x, -c.z);
    for (const [x, y, r] of [[0, .3, 1], [-1.1, 0, .72], [1.15, .05, .78], [-.5, .75, .7], [.55, .7, .62], [-1.9, -.2, .45], [1.95, -.15, .5]])
      C.add(new THREE.SphereGeometry(r, 14, 10), 0xfff1dc, M(c.x, c.y, c.z, 0, face, 0).multiply(M(x * sz, y * sz * .8, 0, 0, 0, 0, sz, sz * .8, sz * .3)), underShade(.82, 1.05));
  }
  const cm = toonMat(0xffffff, { vertexColors: true, grain: false, fog: false, ramp: toonRamp({ levels: [.8, .92, 1], edges: [.3, .55] }) }); cm.fog = false;
  const clouds = C.build(cm); clouds.renderOrder = -900; g.add(clouds); ink(clouds, { always: true, px: 1.8, maxWorld: .9, color: 0xa8664a });
}

// Props in the middle ground: a curb round the square, a dirt path to the tower, barrels, a cart of apples, crates,
// flower pots and a coin banner. One merged mesh, one outline.
function buildProps(g, cheap, ink) {
  const K = kit(), wood = 0xa0642e, woodDk = 0x5a3a22, terra = 0xc0603a, leaf = 0x4f8a3a;
  for (let i = 0, n = cheap ? 60 : 84; i < n; i++) { const a = i / n * 2 * PI, r = 7.45;
    K.add(new THREE.BoxGeometry(.5, .16, .3), [0xd4bf98, 0xc4ad86, 0xb9a27e][i % 3], M(Math.sin(a) * r, .08, Math.cos(a) * r, 0, a + PI / 2 + (hash(i) - .5) * .1, 0)); }
  const barrelG = new THREE.LatheGeometry([[0, 0], [.3, 0], [.36, .2], [.38, .4], [.36, .6], [.3, .8], [0, .8]].map(([x, y]) => new THREE.Vector2(x, y)), 14);
  const barrel = (a, b, s = 1, tilt = 0) => { const p = camRel(a, b), B = M(p.x, 0, p.z, tilt, hash(a + b) * 6, 0, s);
    K.add(barrelG, wood, B, y => lerp(.75, 1.05, y)); for (const y of [.16, .64]) K.add(new THREE.TorusGeometry(.37, .035, 5, 18).rotateX(PI / 2), woodDk, B.clone().multiply(M(0, y, 0)));
    K.add(new THREE.CylinderGeometry(.29, .29, .03, 14), 0xc48a4e, B.clone().multiply(M(0, .8, 0))); };
  barrel(-6.6, 4.5); barrel(-7.2, 5.2, .9); barrel(-6.9, 4.85, .85); barrel(6.2, 5.6); barrel(6.7, 6.3, .9);
  const crate = (a, b, y, s = 1, col = 0xc9935a) => { const p = camRel(a, b), B = M(p.x, y, p.z, 0, YAW0 + hash(a * b) * .6, 0, s);
    K.add(new THREE.BoxGeometry(.6, .5, .6), col, B.clone().multiply(M(0, .25, 0)), yy => lerp(.82, 1.04, yy));
    for (const yy of [.08, .42]) K.add(new THREE.BoxGeometry(.64, .07, .64), woodDk, B.clone().multiply(M(0, yy, 0)));
    for (let k = 0; k < 5; k++) K.add(new THREE.SphereGeometry(.09, 8, 6), [PAL.red, 0xf2a03a, PAL.grass][Math.floor(hash(a + k) * 3)], B.clone().multiply(M(-.18 + (k % 3) * .18, .52, -.1 + (k > 2 ? .2 : 0)))); };
  crate(2.6, 7.6, 0); crate(3.2, 7.9, 0, .9, 0xb98050); crate(2.85, 7.75, .5, .85);
  // the cart: a bed, two spoked wheels, shafts on the ground, a heap of apples
  { const p = camRel(-1.9, 8.2), B = M(p.x, 0, p.z, 0, YAW0 + 2.3, 0), C = m => B.clone().multiply(m);
    K.add(new THREE.BoxGeometry(2.0, .14, 1.2), wood, C(M(0, .78, 0)));
    for (const s of [-1, 1]) { K.add(new THREE.BoxGeometry(2.0, .34, .08), 0xb8763a, C(M(0, .98, s * .58))); K.add(new THREE.BoxGeometry(.08, .34, 1.2), 0xb8763a, C(M(s * .98, .98, 0)));
      K.add(new THREE.TorusGeometry(.42, .06, 6, 20), woodDk, C(M(-.2, .44, s * .7)));
      for (let k = 0; k < 4; k++) K.add(new THREE.BoxGeometry(.05, .8, .04), woodDk, C(M(-.2, .44, s * .7, 0, 0, k * PI / 4)));
      K.add(new THREE.BoxGeometry(1.6, .07, .07), woodDk, C(M(1.7, .4, s * .38, 0, 0, .28))); }
    K.add(new THREE.CylinderGeometry(.08, .08, 1.5, 8).rotateX(PI / 2), woodDk, C(M(-.2, .44, 0)));
    for (let k = 0; k < 16; k++) { const x = (hash(k * 2.1) - .5) * 1.6, z = (hash(k * 3.7) - .5) * .9; K.add(new THREE.SphereGeometry(.12, 9, 7), k % 4 ? PAL.red : 0x8cc067, C(M(x, .92 + .14 * (1 - Math.abs(x) / .9) + hash(k) * .1, z))); } }
  // flower pots: terracotta, a green bush, a few blooms
  const potG = new THREE.LatheGeometry([[0, 0], [.2, 0], [.26, .36], [.3, .38], [.3, .44], [0, .44]].map(([x, y]) => new THREE.Vector2(x, y)), 12);
  for (const [i, [a, b, s]] of [[-2.6, 5.2, 1], [-2.15, 5.5, .8], [2.3, 6.2, 1.05], [-7.6, 6.6, 1.1], [7.4, 7.4, .9], [1.7, 7.9, .85], [-.9, 8.9, .8]].entries()) {
    const p = camRel(a, b), B = M(p.x, 0, p.z, 0, 0, 0, s); K.add(potG, terra, B, y => lerp(.78, 1.05, y));
    K.add(new THREE.SphereGeometry(.3, 10, 8), leaf, B.clone().multiply(M(0, .6, 0, 0, 0, 0, 1, .85, 1)), underShade(.6, 1.1));
    for (let k = 0; k < 5; k++) { const a2 = k / 5 * 2 * PI + i; K.add(new THREE.SphereGeometry(.075, 7, 5), [PAL.red, PAL.yellow, 0xf08aa8, PAL.cream][(i + k) % 4], B.clone().multiply(M(Math.cos(a2) * .2, .72 + (k % 2) * .08, Math.sin(a2) * .2))); }
  }
  // the coin banner on a post by the path: a red cloth with a gold coin
  { const p = camRel(1.2, 8.8), B = M(p.x, 0, p.z, 0, YAW0 - .2, 0), C = m => B.clone().multiply(m);
    K.add(new THREE.CylinderGeometry(.06, .08, 3.2, 8), woodDk, C(M(0, 1.6, 0))); K.add(new THREE.BoxGeometry(1.1, .07, .07), woodDk, C(M(.5, 3.0, 0)));
    const ban = new THREE.Shape(); ban.moveTo(0, 0); ban.lineTo(.9, 0); ban.lineTo(.9, -1.3); ban.lineTo(.45, -1.0); ban.lineTo(0, -1.3); ban.lineTo(0, 0);
    K.add(new THREE.ExtrudeGeometry(ban, { depth: .04, bevelEnabled: false }), PAL.red, C(M(.07, 2.97, -.02)));
    K.add(new THREE.CylinderGeometry(.26, .26, .05, 20).rotateX(PI / 2), PAL.yellow, C(M(.52, 2.5, .04)));
    K.add(new THREE.CylinderGeometry(.17, .17, .05, 20).rotateX(PI / 2), 0xe0a020, C(M(.52, 2.5, .07))); }
  const props = K.build(toonMat(0xffffff, { vertexColors: true, grain: { amount: .08, scale: 6 } }));
  props.castShadow = true; props.receiveShadow = true; g.add(props); ink(props, { always: true, px: 2.2, maxWorld: .045 });
  // ground: grass beyond the square, a ring of trodden earth round the curb, a path back to the tower
  const earth = toonMat(0xc9a066, { grain: { amount: .14, scale: 1.2 } });
  const ring = new THREE.Mesh(new THREE.RingGeometry(7.3, 9.2, 64).rotateX(-PI / 2), earth); ring.position.y = .003; ring.receiveShadow = true; g.add(ring);
  const pathP = camRel(.5, 26), path = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 38).rotateX(-PI / 2), earth);
  path.position.set(pathP.x, .002, pathP.z); path.rotation.y = YAW0; path.receiveShadow = true; g.add(path);
}

// The painted sky: peach at the horizon, a warm middle, soft blue overhead, the sun's glow. Same haze colour at the
// horizon as the fog, so far hills sink into it without a seam. Replaces the stage's own dome on this page.
function storySky() {
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U }, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
    vertexShader: /* glsl */`varying vec3 vDir; void main() { vDir = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.); gl_Position = p.xyww; }`,
    fragmentShader: GLSL_COMMON + /* glsl */`
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir); float e = d.y;
  vec3 hz = lbFogColor(d);
  vec3 mid = mix(uFogWarm, uSkyZenith, .3) * vec3(1.04, .94, .98);
  vec3 c = mix(hz, mid, smoothstep(.0, .1, e));
  c = mix(c, uSkyZenith, smoothstep(.06, .38, e));
  float s = max(dot(d, normalize(uSunDir)), 0.);
  c += uSunColor * (pow(s, 8.) * .25 + smoothstep(.9985, .999, s) * .9) * (1. - uStars * .6);
  vec3 g = d * 180.; float h = lbHash(floor(g));
  c += uStars * step(.985, h) * smoothstep(.45, .0, length(fract(g) - .5)) * smoothstep(.08, .3, e) * vec3(.9, .9, 1.);
  if (e < 0.) c = hz;
  gl_FragColor = vec4(c, 1.);
}` });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), mat);
  sky.frustumCulled = false; sky.renderOrder = -1000; sky.userData.noFit = true;
  sky.onBeforeRender = (r, s, cam) => { sky.position.copy(cam.position); sky.scale.setScalar(cam.far * .9); sky.updateMatrixWorld(); };
  return sky;
}
// Thinner, warmer haze for this set: the far planes keep their hue instead of greying to beige. Re-applied whenever
// the stage changes mood.
function warmHaze(stage) {
  const u = stage.uniforms; u.uFogDensity.value *= .55; u.uMistDensity.value *= .4; u.uFogCool.value.lerp(u.uFogWarm.value, .6);
  if (stage.scene.fog) { stage.scene.fog.density *= .55; stage.scene.fog.color.copy(u.uFogCool.value).lerp(u.uFogWarm.value, .4); }
}

// ---------------------------------------------------------------------------------------------------------------
export async function buildNew(stage, { cheap = CHEAP } = {}) {
  const { scene } = stage; const inkFn = (m, o) => inkOutline(m, o);
  stage.sky.visible = false; scene.add(storySky());
  for (const k of ['setMood', 'mixMood']) { const f = stage[k]; stage[k] = (...a) => { f(...a); warmHaze(stage); }; }
  warmHaze(stage);
  buildSet(scene, cheap, cheap ? (m, o = {}) => (o.always ? inkFn(m, o) : null) : inkFn);
  const cast = await Promise.all(CAST.map(async c => { const b = await makeBillionaire(c.kind, { cheap }); scene.add(b); return { c, b }; }));
  // shadows: tight round the set; live on a laptop (they move), on touch the characters rely on their blob shadows
  stage.fitShadow(new THREE.Box3(new V3(-6, 0, -7), new V3(5, 3.5, 4)));
  stage.liveShadows = !cheap;
  const wp = new V3();
  const update = t => { for (const { c, b } of cast) { const d = stageDirections(c, t); b.position.copy(d.pos); b.rotation.y = d.yaw; b.userData.bb.pose(d, t + c.offset, wp.copy(d.pos)); } };
  update(stage.time); stage.onFrame((dt, t) => update(t));
  return { update, cast };
}

// The current game's rig on the left: bosses2.js (KayKit mannequin in a painted suit, PBR heads), same choreography,
// lit the way the game's paper look lights it (env.js: warm-white hemisphere over grass green, a warm sun, linear fog).
export async function buildCurrent(stage) {
  if (!stage.left) return null;
  const L = stage.left.scene; L.background = new THREE.Color(0xd8ecf4); L.fog = new THREE.Fog(0xe8eedf, 30, 110);
  L.add(new THREE.HemisphereLight(0xfff4e2, 0x8aa868, 1.25));
  const sun = new THREE.DirectionalLight(0xfff0d6, 2.4); sun.position.set(-8, 14, 9); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7, near: .5, far: 40 }); sun.shadow.bias = -.0004; L.add(sun);
  const std = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: .85, ...o });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(260, 260).rotateX(-PI / 2), std(0xcdb48c)); ground.receiveShadow = true; L.add(ground);
  const pile = camRel(.35, 2.3); const coins = new THREE.Mesh(new THREE.ConeGeometry(.75, .5, 24), std(0xf2c230, { metalness: .6, roughness: .35 })); coins.position.set(pile.x, .25, pile.z); coins.castShadow = true; L.add(coins);
  for (const [a, b, s] of [[-.85, 1.85, 1], [1.65, 2.0, .8]]) { const p = camRel(a, b); const bag = new THREE.Mesh(new THREE.SphereGeometry(.36, 20, 14), std(0xd8c49a)); bag.position.set(p.x, .34 * s, p.z); bag.scale.setScalar(s); bag.castShadow = true; L.add(bag); }
  let factory;
  try { const m = await import('../js/bosses2.js'); if (await m.loadBosses2()) factory = id => m.makeBoss2(id); } catch (e) { console.warn('billionaire: bosses2 unavailable', e); }
  if (!factory) { const m = await import('../js/bosses.js'); factory = id => m.makeBoss(id); }
  const cast = CAST.map(c => { const b = factory(c.left); L.add(b); return { c, b, cur: '' }; });
  // the shared shadow map's "needs update" flag is consumed by whichever half renders first; keep it for the right half
  stage.left.render = (r, cam) => { const keep = r.shadowMap.needsUpdate; r.shadowMap.needsUpdate = true; r.render(L, cam); r.shadowMap.needsUpdate = keep; };
  stage.onFrame((dt, t) => { for (const x of cast) { const d = stageDirections(x.c, t); x.b.position.copy(d.pos); x.b.rotation.y = d.yaw;
    const want = d.walk > .5 ? 'walk' : d.laugh > .5 ? 'laugh' : 'idle'; const ctl = x.b.userData.boss;
    if (want !== x.cur) { ctl.play(want); x.cur = want; } ctl.setSpeed(.5); ctl.update(dt); } });
  return cast;
}
