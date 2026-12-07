// guide.js: the one beacon. The world points the way, not the interface (docs/SIMPLE.md, section 2). CC0: every line
// written for this game.
//
// WHY: a four-year-old can't read and doesn't follow arrow trails. One soft warm glow on the ground under the one place
// to go, with a few slow sparkles rising out of it, is the whole of the game's wayfinding. A confident child never sees
// it; a still child sees it after `delay` s; a moving but lost child sees it after 10 s without getting closer.
//
// IMPORT (from web/js/): import { createGuide } from './look/guide.js';
//
// createGuide(scene) -> guide
//   guide.point(target, { delay = 3, radius = 1.2, height = 3 } = {})
//       target: THREE.Vector3 (copied: a fixed spot) | THREE.Object3D (followed every frame) | null (fade out, 0.4 s).
//       The ring sits at the target's world y (+3 cm), so give a ground point or an object rooted on the ground.
//       The same target again is a no-op (an Object3D by identity, a Vector3 within 5 cm), so callers may call it
//       every frame; its options are kept from the first call. A new target resets both appear clocks.
//   guide.nudge()      a brighter, slightly larger pulse for 3 s; also shows the beacon now if it was waiting.
//   guide.update(dt, now, { player, idle } = {})
//       every frame. player: a Vector3 (or Object3D) for the child's position; idle: true while there is no move input.
//       With no player the beacon behaves as if she were idle. `now` is unused: the guide keeps its own clock from dt.
//   guide.visible      (read-only) true while any of it is drawn
//   guide.target       (read-only) the current target, or null
//   guide.dispose()
//
// WHEN IT SHOWS: after `delay` s of continuous idle, or after 10 s in which she has not got at least 1 m closer
// (horizontal distance), whichever comes first. Once shown for a target it stays shown; it fades out while she is
// within radius + 1 m of the target and back in when she walks away.
//
// THE LOOK: an additive warm-yellow (PAL.yellow, #f2c230) ring on the ground at about 0.5 opacity, breathing ±8% over
// 2 s, and a thin column of slow sparkles rising `height` m. No arrows, no bounce, no text, no flashing. The sparkles
// ignore depth and fog so the beacon reads at distance; the ring is depth-tested so it lies on the ground.
// Farther than 12 m from her, ring, column and sparkles grow with the distance (up to 3x at 36 m), eased.
// Farther than 13 m a soft column of light rises over it too (full by 24 m), so it reads across the town.
// LITE PATH (touch, or ?lite=1): 6 sparkles instead of 12, a 64 px ring texture instead of 128. Two draw calls when
// shown (three at a distance), none when hidden. No per-frame allocations: every vector is a scratch, the sparkles move in the shader.

import * as THREE from 'three';
import { PAL, lite } from './look.js';

const FADE_IN = .7, FADE_OUT = .4, LOST_AFTER = 10, CLOSER = 1, NUDGE_FOR = 3, BREATHE = 2;
const SPARKS = lite ? 6 : 12;

function ringTexture(px) {
  const c = document.createElement('canvas'); c.width = c.height = px;
  const g = c.getContext('2d'), h = px / 2;
  const gr = g.createRadialGradient(h, h, 0, h, h, h);
  // a faint warm fill, a soft bright band at about 3/4 out, gone at the rim: a glow, not a drawn line
  gr.addColorStop(0, 'rgba(255,255,255,.16)'); gr.addColorStop(.4, 'rgba(255,255,255,.24)');
  gr.addColorStop(.62, 'rgba(255,255,255,.75)'); gr.addColorStop(.74, 'rgba(255,255,255,1)'); gr.addColorStop(.88, 'rgba(255,255,255,.3)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, px, px);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.NoColorSpace; return t;
}

const SPARK_VS = /* glsl */`
uniform float uTime, uHeight, uSpread, uSize, uHalfH;
attribute vec4 aSeed;            // phase 0..1, angle, radius 0..1, speed factor
varying float vA;
void main() {
  float sp = .18 + .10 * aSeed.w;                         // cycles per... height-normalised rise, ~4-6 s a trip
  float f = fract(aSeed.x + uTime * sp * 3. / max(uHeight, .5));
  float ang = aSeed.y + uTime * .35 + f * 2.2;            // a slow lazy curl as it rises
  float r = uSpread * (.35 + .65 * aSeed.z) * (1. - .45 * f);
  vec3 p = vec3(cos(ang) * r, .15 + f * uHeight, sin(ang) * r);
  vA = sin(3.14159 * f) * (.55 + .45 * sin(uTime * 1.3 + aSeed.y * 3.));  // in, out, a soft twinkle (no blink)
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(uSize * (.7 + .5 * aSeed.z) * projectionMatrix[1][1] * uHalfH / max(-mv.z, .1), 4., 28.);
}`;
const SPARK_FS = /* glsl */`
uniform vec3 uColor; uniform float uAlpha;
varying float vA;
void main() {
  vec2 d = gl_PointCoord - .5; float r = length(d);
  float core = smoothstep(.5, .0, r);
  float star = max(smoothstep(.07, .0, abs(d.x)) , smoothstep(.07, .0, abs(d.y))) * smoothstep(.5, .1, r) * .5;
  float a = (core * core + star) * vA * uAlpha;
  if (a < .004) discard;
  gl_FragColor = vec4(mix(uColor, vec3(1.), core * .55) * a, a);
}`;

export function createGuide(scene) {
  const yellow = new THREE.Color(PAL.yellow);
  const root = new THREE.Group(); root.name = 'guide'; root.visible = false; scene.add(root);

  const tex = ringTexture(lite ? 64 : 128);
  const ringGeo = new THREE.PlaneGeometry(2, 2); ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({ map: tex, color: yellow, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -2,
    polygonOffsetUnits: -2 });
  const ring = new THREE.Mesh(ringGeo, ringMat); ring.position.y = .03; ring.renderOrder = 5; ring.frustumCulled = false;
  root.add(ring);

  const sparkGeo = new THREE.BufferGeometry();
  const seeds = new Float32Array(SPARKS * 4);
  for (let i = 0; i < SPARKS; i++) {
    seeds[i * 4] = i / SPARKS + Math.random() * .5 / SPARKS; seeds[i * 4 + 1] = Math.random() * Math.PI * 2;
    seeds[i * 4 + 2] = Math.random(); seeds[i * 4 + 3] = Math.random();
  }
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPARKS * 3), 3));
  sparkGeo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
  const su = { uTime: { value: 0 }, uHeight: { value: 3 }, uSpread: { value: .3 }, uSize: { value: .26 },
    uHalfH: { value: 360 }, uColor: { value: yellow }, uAlpha: { value: 0 } };
  const sparkMat = new THREE.ShaderMaterial({ uniforms: su, vertexShader: SPARK_VS, fragmentShader: SPARK_FS,
    transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  const sparks = new THREE.Points(sparkGeo, sparkMat); sparks.frustumCulled = false; sparks.renderOrder = 999;
  root.add(sparks);

  // (simple pass, playtest 11/24) at a distance, a soft column of light over the ring: from the town's spawn the ring and
  // the sparkles were a few pixels under the arch. It fades in from 13 m (far 1.1) to full by 24 m (far 2), and is gone up
  // close, where the ring reads on its own. Soft at its edges (it fades where the surface turns away) and toward its top.
  const shaftGeo = new THREE.CylinderGeometry(1, 1, 1, 20, 1, true); shaftGeo.translate(0, .5, 0);
  const shU = { uColor: { value: yellow }, uAlpha: { value: 0 } };
  const shaftMat = new THREE.ShaderMaterial({ uniforms: shU, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending, fog: false,
    vertexShader: `varying vec3 vN; varying vec3 vV; varying float vY;
      void main() { vY = position.y; vec4 mv = modelViewMatrix * vec4(position, 1.); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform vec3 uColor; uniform float uAlpha; varying vec3 vN; varying vec3 vV; varying float vY;
      void main() { float f = abs(dot(normalize(vN), normalize(vV))); float a = uAlpha * f * f * pow(1. - vY, 1.6) * smoothstep(0., .06, vY);
        if (a < .003) discard; gl_FragColor = vec4(mix(uColor, vec3(1.), .25) * a, a); }` });
  const shaft = new THREE.Mesh(shaftGeo, shaftMat); shaft.frustumCulled = false; shaft.renderOrder = 6; shaft.visible = false; root.add(shaft);

  // state
  let target = null, isObj = false;               // the current target (Object3D, or the copied fixed point below)
  const fixed = new THREE.Vector3(), tpos = new THREE.Vector3(), ppos = new THREE.Vector3();
  let delay = 3, radius = 1.2, height = 3;
  let shown = false, idleT = 0, lostT = 0, best = Infinity, alpha = 0, nudgeT = 0, clock = 0, near = false, far = 1;

  function point(t, { delay: d = 3, radius: r = 1.2, height: h = 3 } = {}) {
    if (t == null) { target = null; return; }       // update() fades it out; the last spot stays put while it does
    if (t.isObject3D) { if (isObj && target === t) return; target = t; isObj = true; }
    else {
      if (target && !isObj && fixed.distanceToSquared(t) < .0025) return;
      fixed.copy(t); target = fixed; isObj = false;
    }
    delay = d; radius = r; height = h;
    shown = d <= 0; far = 1; idleT = 0; lostT = 0; best = Infinity; near = false;
    if (!root.visible) alpha = 0;
  }

  function nudge() { nudgeT = NUDGE_FOR; if (target) shown = true; }

  function update(dt, now, { player, idle } = {}) {
    dt = Math.min(dt || 0, .1); clock += dt;
    let want = 0;
    if (target) {
      if (isObj) target.getWorldPosition(tpos); else tpos.copy(fixed);
      root.position.copy(tpos);
      const stillish = player ? !!idle : true;
      if (player) {
        if (player.isObject3D) player.getWorldPosition(ppos); else ppos.copy(player);
        const dx = ppos.x - tpos.x, dz = ppos.z - tpos.z, dist = Math.sqrt(dx * dx + dz * dz);
        near = dist < radius + 1;
        // farther than 12 m it grows (up to 3x at 36 m: the road-sign arch from the town's spawn), so it still reads as a place to go
        const fk = Math.min(3, Math.max(1, dist / 12)); far += (fk - far) * Math.min(1, dt * 2);
        if (dist < best - CLOSER || best === Infinity) { best = dist; lostT = 0; } else lostT += dt;
      } else near = false;
      idleT = stillish ? idleT + dt : 0;
      if (!shown && (idleT >= delay || lostT >= LOST_AFTER)) shown = true;
      want = shown && !near ? 1 : 0;
    }
    alpha = want > alpha ? Math.min(want, alpha + dt / FADE_IN) : Math.max(want, alpha - dt / FADE_OUT);
    nudgeT = Math.max(0, nudgeT - dt);
    root.visible = alpha > .001;
    if (!root.visible) return;

    // the breathe (±8%, 2 s) and the nudge (eases in to +25% size, +60% light, then out over its 3 s)
    const nk = nudgeT > 0 ? Math.sin(Math.PI * (1 - nudgeT / NUDGE_FOR)) : 0;
    const ease = alpha * alpha * (3 - 2 * alpha);
    const breathe = 1 + .08 * Math.sin(clock * Math.PI * 2 / BREATHE);
    const s = radius * far * breathe * (1 + .25 * nk) * (.85 + .15 * ease);
    ring.scale.set(s, 1, s);
    ringMat.opacity = .5 * Math.min(1.5, Math.sqrt(far)) * ease * (1 + .6 * nk) * (.94 + .06 * breathe);
    su.uTime.value = clock; su.uHeight.value = height * Math.min(2, far); su.uSpread.value = radius * .28 * far; su.uSize.value = .26 * far;
    su.uAlpha.value = ease * (1 + .5 * nk);
    { const k = Math.min(1, Math.max(0, (far - 1.1) / .9)), sk = k * k * (3 - 2 * k); shaft.visible = sk > .01;
      if (shaft.visible) { const r = radius * .7 * far; shaft.scale.set(r, height * far * 1.7, r); shU.uAlpha.value = .75 * sk * ease * (1 + .4 * nk); } }
    su.uHalfH.value = (typeof innerHeight === 'number' ? innerHeight : 720) * .5 * Math.min(devicePixelRatio || 1, 2);
  }

  function dispose() {
    scene.remove(root); ringGeo.dispose(); ringMat.dispose(); tex.dispose(); sparkGeo.dispose(); sparkMat.dispose(); shaftGeo.dispose(); shaftMat.dispose();
  }

  return { point, nudge, update, dispose,
    get visible() { return root.visible; }, get target() { return target === fixed ? fixed : target; }, object: root };
}
