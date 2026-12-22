import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { createTrack } from './track.js';
import { createWorld } from './world.js';
import { createCraftModel } from './craft.js';
import { createRace, stepRace, ranking, IDLE } from './race.js';
import { GameAudio } from './audio.js';
import { createExplosions } from './explosion.js';
import { createHud, formatTime, $ } from './hud.js';
import { PILOTS } from './pilots.js';
import { clamp } from './noise.js';

const renderer = new THREE.WebGLRenderer({ canvas: $('view'), powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.shadowMap.enabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.95;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(68, 1, 0.5, 6000);
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false }));

// Seule la scène est anticrénelée ; les passes plein écran travaillent sur l'image résolue.
class ScenePass extends Pass {
  target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 2 }); // 4 coûte 2 ms de plus, sans gain visible en haute densité
  copy = new FullScreenQuad(new THREE.ShaderMaterial({
    uniforms: { map: { value: this.target.texture } }, depthTest: false, depthWrite: false,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: 'varying vec2 vUv; uniform sampler2D map; void main(){ gl_FragColor = texture2D(map, vUv); }',
  }));
  needsSwap = false;
  setSize(w, h) { this.target.setSize(w, h); }
  render(renderer, writeBuffer, readBuffer) {
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(readBuffer);
    this.copy.render(renderer);
  }
}
composer.addPass(new ScenePass());

// Halo calculé en quart de résolution : il est flou par nature.
const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.45, 0.35, 1);
const bloomSize = bloom.setSize.bind(bloom);
bloom.setSize = (w, h) => bloomSize(w / 2, h / 2);
composer.addPass(bloom);

// Objectif : flou de vitesse radial, vignettage, grain, puis rendu final des couleurs.
const lens = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, blur: { value: 0 }, seed: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
  fragmentShader: `varying vec2 vUv; uniform sampler2D tDiffuse; uniform float blur, seed;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9, 78.2)) + seed) * 43758.5); }
    void main(){
      vec2 d = vUv - .5; float r = dot(d, d);
      vec2 dir = d * blur * smoothstep(.02, .3, r); float j = h(vUv * 900.);
      vec3 c = vec3(0.);
      if (dot(dir, dir) < 1e-6) c = texture2D(tDiffuse, vUv).rgb; // centre net : une seule lecture
      else { for (int i = 0; i < 8; i++) c += texture2D(tDiffuse, vUv - dir * (float(i) + j) / 8.).rgb; c *= .125; }
      c *= (1. - smoothstep(.12, .75, r) * .6);
      gl_FragColor = vec4(c * (.965 + .07 * h(vUv * 700. + 3.)), 1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});
composer.addPass(lens);
function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

const track = createTrack();
const world = createWorld(scene, track, renderer);
const hud = createHud(track);
const models = new Map(PILOTS.map((p) => [p, createCraftModel(p)]));
for (const m of models.values()) scene.add(m.root);
const dust = createDust();
const explosions = createExplosions(scene);
const motes = createMotes();

let audio = null; // créé au premier geste (politique autoplay)
let state = 'menu', selected = 0, race, count = 0, clock = 0, shake = 0, zone = null, endAt = 0;
const camDir = new THREE.Vector3(0, 0, -1);
const pos = new THREE.Vector3(), dir = new THREE.Vector3(), look = new THREE.Vector3(), tmp = new THREE.Vector3();
const f = {};

// --- commandes ---
const keys = new Set();
const down = (...codes) => codes.some((c) => keys.has(c));
const readInput = () => ({
  throttle: down('KeyW', 'ArrowUp') ? 1 : 0,
  brake: down('KeyS', 'ArrowDown') ? 1 : 0,
  steer: (down('KeyD', 'ArrowRight') ? 1 : 0) - (down('KeyA', 'ArrowLeft') ? 1 : 0),
  boost: down('Space'),
  drift: down('ShiftLeft', 'ShiftRight'),
  repair: down('KeyR'),
});
addEventListener('keydown', (e) => {
  if (e.target.type === 'range') return;
  if (state === 'menu') {
    if (e.code === 'ArrowLeft' || e.code === 'KeyA') select(-1);
    else if (e.code === 'ArrowRight' || e.code === 'KeyD') select(1);
    else if (e.code === 'Enter' && e.target.tagName !== 'BUTTON') start();
    return;
  }
  if (e.code === 'Escape' && !e.repeat) togglePause();
  if (state === 'race') {
    keys.add(e.code);
    if (/^(Arrow|Space)/.test(e.code)) e.preventDefault();
  }
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => { keys.clear(); if (state === 'race') togglePause(); });

// --- écrans ---
function ensureAudio() {
  if (!audio) {
    audio = new GameAudio();
    audio.setVolume(+$('volMaster').value);
  }
  audio.ctx.resume();
}

function prepare() {
  race = createRace(track, PILOTS, selected);
  hud.reset();
  zone = null;
}

function showPilot() {
  const p = PILOTS[selected];
  $('craftName').textContent = p.craft;
  $('pilotName').textContent = p.pilot;
  $('bio').textContent = p.bio;
  $('stats').innerHTML = [['Vitesse', (p.speed - 0.9) / 0.15], ['Maniabilité', (p.turn - 0.8) / 0.4], ['Surpoussée', (p.boost - 0.85) / 0.3], ['Blindage', (p.armor - 0.5) / 1]]
    .map(([n, v]) => `<div><dt>${n}</dt><dd><i style="width:${clamp(v, 0.08, 1) * 100}%"></i></dd></div>`).join('');
  prepare();
}

function select(d) {
  selected = (selected + d + PILOTS.length) % PILOTS.length;
  showPilot();
  ensureAudio();
  audio.ui('move');
  audio.preview(PILOTS[selected]);
}

function show(screen) {
  for (const id of ['menu', 'pause', 'results']) $(id).hidden = id !== screen;
  $('hud').hidden = screen === 'menu' || screen === 'results';
  $('volumes').hidden = !screen;
}

function start() {
  ensureAudio();
  document.activeElement?.blur();
  audio.ui('go');
  prepare();
  audio.startRace(race);
  keys.clear();
  count = 4.2;
  state = 'race';
  show(null);
}

function toMenu() {
  audio?.stopRace();
  audio?.ctx.resume();
  state = 'menu';
  showPilot();
  show('menu');
}

function togglePause() {
  if (state === 'race') {
    state = 'pause';
    audio.ctx.suspend();
    show('pause');
  } else if (state === 'pause') {
    state = 'race';
    keys.clear();
    audio.ctx.resume();
    document.activeElement?.blur();
    show(null);
  }
}

function showResults() {
  state = 'results';
  const order = ranking(race);
  const place = order.indexOf(race.player) + 1;
  $('verdict').textContent = place === 1 ? 'Victoire !' : `${place}e place`;
  $('table').innerHTML = '<tr><th></th><th>Attelage</th><th>Pilote</th><th>Temps</th><th>Meilleur tour</th></tr>' + order.map((c, i) =>
    `<tr class="${c.isPlayer ? 'me' : ''}"><td>${i + 1}</td><td>${c.pilot.craft}</td><td>${c.pilot.pilot}</td><td>${c.finish ? formatTime(c.finish) : 'en piste'}</td><td>${c.laps.length ? formatTime(Math.min(...c.laps)) : '–'}</td></tr>`).join('');
  show('results');
}

$('prev').onclick = () => select(-1);
$('next').onclick = () => select(1);
$('start').onclick = $('again').onclick = start;
$('resume').onclick = togglePause;
$('quit').onclick = $('back').onclick = toMenu;
$('volMaster').oninput = (e) => { ensureAudio(); audio.setVolume(+e.target.value); };

// --- effets ---
function createDust() {
  const N = 700;
  const g = new THREE.BufferGeometry();
  const p = new Float32Array(N * 3).fill(-9999), a = new Float32Array(N), vel = new Float32Array(N * 3);
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  g.setAttribute('life', new THREE.BufferAttribute(a, 1));
  const points = new THREE.Points(g, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    vertexShader: 'attribute float life; varying float l; void main(){ l = life; vec4 m = modelViewMatrix * vec4(position,1.); gl_Position = projectionMatrix * m; gl_PointSize = min(160., (3. + (1. - life) * 9.) * 520. / -m.z); }',
    fragmentShader: `varying float l; void main(){ float r = length(gl_PointCoord - .5) * 2.; if (l <= 0. || r > 1.) discard;
      gl_FragColor = vec4(.62, .5, .4, (1. - r) * l * .22);
      #include <colorspace_fragment>
    }`,
  }));
  points.frustumCulled = false;
  scene.add(points);
  let head = 0;
  return {
    emit(x, y, z, spread) {
      const i = head++ % N;
      p.set([x + (Math.random() - 0.5) * 3, y, z + (Math.random() - 0.5) * 3], i * 3);
      vel.set([(Math.random() - 0.5) * spread, 2 + Math.random() * 5, (Math.random() - 0.5) * spread], i * 3);
      a[i] = 1;
    },
    update(dt) {
      for (let i = 0; i < N; i++) {
        if (a[i] <= 0) continue;
        a[i] -= dt * 1.3;
        for (let j = 0; j < 3; j++) p[i * 3 + j] += vel[i * 3 + j] * dt;
      }
      g.attributes.position.needsUpdate = g.attributes.life.needsUpdate = true;
    },
  };
}

// Grains de sel en suspension, étirés par la vitesse.
function createMotes() {
  const N = 220, BOX = 90;
  const seed = Float32Array.from({ length: N * 3 }, () => Math.random() * BOX);
  const p = new Float32Array(N * 6);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  const lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xffe6cc, transparent: true, opacity: 0.16 }));
  lines.frustumCulled = false;
  scene.add(lines);
  return (velocity) => {
    const c = camera.position.toArray(), v = velocity.toArray();
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < 3; j++) {
        const q = seed[i * 3 + j] - c[j];
        const w = c[j] + (((q % BOX) + BOX) % BOX) - BOX / 2;
        p[i * 6 + j] = w;
        p[i * 6 + 3 + j] = w + v[j] * 0.022;
      }
    }
    g.attributes.position.needsUpdate = true;
  };
}

// --- boucle ---
function poseCraft(c, dt) {
  track.at(c.dist, f);
  const m = models.get(c.pilot);
  const cos = Math.cos(c.psi), sin = Math.sin(c.psi);
  dir.set(f.tx * cos - f.tz * sin, 0, f.tz * cos + f.tx * sin);
  m.root.position.set(f.x - f.tz * c.x, c.y, f.z + f.tx * c.x);
  const pitch = Math.atan2(c.vy, Math.max(40, c.v)) * 0.8;
  c.pitch = (c.pitch ?? 0) + (pitch - (c.pitch ?? 0)) * Math.min(1, dt * 7);
  m.root.rotation.set(c.pitch, Math.atan2(-dir.x, -dir.z), -c.steer * 0.12, 'YXZ');
  m.update(c, dt, clock);
  if (state !== 'pause' && c.v > 40 && c.h < 5 && c.wreck <= 0 && Math.random() < dt * 60 && m.root.position.distanceToSquared(camera.position) < 160000) {
    tmp.copy(m.root.position).addScaledVector(dir, -3);
    dust.emit(tmp.x, f.y + 0.6, tmp.z, 9);
  }
}

function moveCamera(dt) {
  const c = race.player;
  const model = models.get(c.pilot).root;
  if (state === 'menu') {
    const a = clock * 0.25 + 2.4;
    look.set(0, 0, -4.5).applyQuaternion(model.quaternion).add(model.position); // milieu de l'attelage
    camera.position.copy(look).add(tmp.set(Math.sin(a) * 22, 6.5, Math.cos(a) * 22));
    look.y -= 2;
    camera.lookAt(look);
    camera.fov = 50;
    camera.updateProjectionMatrix();
    motes(tmp.set(3, 0, 0));
    return;
  }
  track.at(c.dist, f);
  const angle = c.psi * 0.45 + c.phi * 0.35;
  dir.set(f.tx * Math.cos(angle) - f.tz * Math.sin(angle), 0, f.tz * Math.cos(angle) + f.tx * Math.sin(angle));
  camDir.lerp(dir, Math.min(1, dt * 7)).normalize();
  pos.copy(model.position);
  const back = 17 + c.v * 0.012 + (c.boosting ? 2 : 0);
  camera.position.copy(pos).addScaledVector(camDir, -back);
  camera.position.y += 5.6;
  camera.position.y = Math.max(camera.position.y, track.at(c.dist - back, f).y + 3.5);
  shake = Math.max(0, shake - dt * 2.2);
  const s = shake * 0.9 + (c.boosting ? 0.1 : 0) + c.scrape * 0.22 + (c.v / 300) ** 3 * 0.05;
  camera.position.x += (Math.random() - 0.5) * s;
  camera.position.y += (Math.random() - 0.5) * s;
  look.copy(pos).addScaledVector(camDir, 26);
  look.y += 1.6 + c.vy * 0.05;
  camera.lookAt(look);
  camera.rotateZ(-c.steer * 0.035);
  const fov = 66 + Math.min(1.3, c.v / 235) * 17 + (c.boosting ? 9 : 0);
  camera.fov += (fov - camera.fov) * Math.min(1, dt * 4);
  camera.updateProjectionMatrix();
  motes(tmp.copy(camDir).multiplyScalar(c.v));
}

const listener = {
  rel(c) {
    return camera.worldToLocal(tmp.copy(models.get(c.pilot).root.position));
  },
};

function handleEvents() {
  for (const e of race.events.splice(0)) {
    if (state === 'results' && e.type === 'finish') showResults();
    if (state !== 'race') continue;
    audio.event(e);
    if (e.type === 'wreck') {
      const { root } = models.get(e.craft.pilot);
      tmp.set(0, 0, -1).applyQuaternion(root.quaternion).multiplyScalar(e.speed);
      explosions.fire(pos.copy(root.position), tmp, track.at(e.craft.dist, f).y, [e.craft.pilot.color, e.craft.pilot.trim]);
      const gap = Math.abs(e.craft.dist - race.player.dist);
      if (!e.craft.isPlayer && gap < 120) shake = Math.max(shake, 1.2 * (1 - gap / 120));
    }
    if (!e.craft.isPlayer) continue;
    if (e.type === 'hit' || e.type === 'land') shake = Math.max(shake, e.force * (e.type === 'hit' ? 2 : 0.9));
    if (e.type === 'bump') shake = Math.max(shake, 0.7);
    if (e.type === 'overheat') hud.message('Surchauffe !');
    if (e.type === 'wreck') {
      hud.message('Attelage détruit', 2.6);
      shake = 3;
    }
    if (e.type === 'lap') hud.message(e.lap === 3 ? 'Dernier tour' : `Tour ${e.lap}`, 2);
    if (e.type === 'finish') {
      hud.message('Arrivée', 3);
      endAt = clock + 4.5;
    }
  }
}

function tick(dt) {
  clock += dt;
  if (state === 'race' || state === 'results') {
    if (!race.started) {
      const before = Math.ceil(count);
      count -= dt;
      const n = Math.ceil(count);
      if (n !== before && n <= 3) {
        audio.countdown(n);
        hud.message(n > 0 ? n : 'Partez !', 0.8);
      }
      if (count <= 0) race.started = true;
    }
    const input = state === 'race' ? readInput() : IDLE;
    const n = Math.max(1, Math.ceil(dt * 120));
    for (let i = 0; i < n; i++) stepRace(race, input, dt / n);
    handleEvents();
    const z = track.zoneAt(race.player.dist);
    if (z.name !== zone && race.started && race.time > 3 && state === 'race' && race.player.finish === null) {
      if (zone) hud.message(z.name, 1.3);
      zone = z.name;
    }
    if (state === 'race' && race.player.finish !== null && clock > endAt) showResults();
  }
  for (const c of race.crafts) poseCraft(c, dt);
  dust.update(dt);
  explosions.update(dt);
  moveCamera(dt);
  camera.updateMatrixWorld();
  // Un rival collé derrière nous ne doit pas traverser l'objectif.
  for (const c of race.crafts) {
    if (c.isPlayer || c.wreck > 0) continue;
    const p = listener.rel(c);
    if (p.z > -4 && p.z < 22 && Math.abs(p.x) < 8) models.get(c.pilot).root.visible = false;
  }
  lens.uniforms.blur.value = state === 'menu' ? 0 : clamp((race.player.v - 90) / 210, 0, 1) * 0.12;
  lens.uniforms.seed.value = clock % 10;
  world.update(models.get(race.player.pilot).root.position, camera);
  if (state === 'race' || state === 'results') {
    audio.update(race, listener, dt);
    if (state === 'race') hud.update(race);
  }
}

// Résolution adaptative : si la machine ne suit pas, on réduit les pixels plutôt que la fluidité.
let slow = 0, frames = 0;
function adapt(ms) {
  if (state !== 'race' || document.hidden || ms > 200) return;
  frames++;
  if (ms > 20) slow++;
  if (frames < 90) return;
  if (slow > 45 && renderer.getPixelRatio() > 0.8) {
    renderer.setPixelRatio(Math.max(0.8, renderer.getPixelRatio() * 0.85));
    resize();
  }
  frames = slow = 0;
}

let last = performance.now();
renderer.setAnimationLoop((now) => {
  const dt = Math.min(0.05, (now - last) / 1000);
  adapt(now - last);
  last = now;
  if (state !== 'pause') tick(dt);
  composer.render(dt);
});

showPilot();
show('menu');

if (import.meta.env.DEV) {
  window.game = {
    get race() { return race; }, get audio() { return audio; }, get state() { return state; }, start, renderer, composer, scene, track, GameAudio, PILOTS,
    advance(seconds) { for (let t = 0; t < seconds; t += 1 / 60) tick(1 / 60); composer.render(); },
  };
}
