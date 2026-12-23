import * as THREE from 'three';
import { applySurface } from './surfaces.js';
import { trackMotion, shared, WORLD_GLSL } from './gbuffer.js';

const FIRE = 170, SMOKE = 90, SCRAPS = 46;

// Boule de feu, fumée, onde de choc et morceaux de carrosserie. Un petit stock réutilisé.
function createBlast(scene, scrapMaterial) {
  const N = FIRE + SMOKE;
  const pos = new Float32Array(N * 3), vel = new Float32Array(N * 3), info = new Float32Array(N * 3); // durée, taille, fumée ?
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('info', new THREE.BufferAttribute(info, 3));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: { age: { value: 9 }, ...shared },
    vertexShader: `attribute vec3 info; uniform float age; varying float t; varying float smoke; varying float id; varying vec3 light; varying float z; ${WORLD_GLSL}
      void main(){ vec3 e = enclosure(position); light = BOUNCE * (1. - e.y) + vec3(.3,.3,.38) * e.x + SUN_COLOR * .12 * farShadow(position) + lampLight(position, e);
        t = age / info.x; smoke = info.z; id = info.y; vec4 m = modelViewMatrix * vec4(position, 1.);
        gl_Position = projectionMatrix * m; z = -m.z;
        gl_PointSize = t > 1. ? 0. : min(420., info.y * (.35 + sqrt(t) * 1.3) * 620. / max(1., -m.z)); }`,
    fragmentShader: `varying float t; varying float smoke; varying float id; varying vec3 light; varying float z; uniform sampler2D sceneDepth; uniform vec2 resolution;
      float h(vec2 p){ return fract(sin(dot(p, vec2(12.9, 78.2))) * 43758.5); }
      float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
        return mix(mix(h(i), h(i + vec2(1,0)), f.x), mix(h(i + vec2(0,1)), h(i + 1.), f.x), f.y); }
      void main(){
        if (t > 1.) discard;
        vec2 p = gl_PointCoord - .5;
        float n = vn(p * 7. + id * 31.) * .6 + vn(p * 15. + id * 17.) * .4;
        float a = smoothstep(.5, .1, length(p) + (n - .5) * .35);
        a *= clamp((texture2D(sceneDepth, gl_FragCoord.xy / resolution).a - z) / 2.5 + .3, 0., 1.);
        float fade = 1. - t;
        if (smoke > .5) { a *= fade * .32 * smoothstep(.08, .4, t); gl_FragColor = vec4(mix(vec3(.08), vec3(.3,.27,.25), n) * light * a, a); }
        else { vec3 c = mix(vec3(.9,.1,.015), vec3(9.,3.6,.9), clamp(fade * 1.5 - .5 + (n - .5), 0., 1.));
          a *= fade; gl_FragColor = vec4(c * a * .8, a * .6); }
      }`,
  });
  const points = new THREE.Points(g, mat);
  const scraps = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.16, 0.7), scrapMaterial, SCRAPS);
  scraps.castShadow = scraps.receiveShadow = true;
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 48).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xffd9a8, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
  const light = new THREE.PointLight(0xff9a50, 0, 260, 1.4);
  points.frustumCulled = scraps.frustumCulled = false;
  points.visible = scraps.visible = ring.visible = false;
  scene.add(points, scraps, ring, light);
  const parts = Array.from({ length: SCRAPS }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), spin: new THREE.Vector3(), s: 1, matrix: new THREE.Matrix4() }));
  scraps.geometry.setAttribute('part', new THREE.InstancedBufferAttribute(Float32Array.from(parts, (q) => trackMotion(q.matrix)), 1));
  const o = new THREE.Object3D(), tone = new THREE.Color();
  const r = (s) => (Math.random() - 0.5) * s;
  let age = 99, floor = 0;

  return {
    get age() { return age; },
    // drift : élan conservé par les débris
    fire(at, drift, ground, colors) {
      age = 0;
      floor = ground;
      for (let i = 0; i < N; i++) {
        const smoke = i < SMOKE, k = smoke ? 0.45 : 1;
        v.set(r(1), Math.random() * 0.75 - 0.12, r(1)).normalize().multiplyScalar((6 + Math.random() ** 2 * 60) * k);
        pos.set([at.x + r(5), at.y + r(2), at.z + r(5)], i * 3);
        vel.set([v.x + drift.x * 0.3 * k, v.y, v.z + drift.z * 0.3 * k], i * 3);
        info.set([smoke ? 1.6 + Math.random() * 1.8 : 0.5 + Math.random() * 1.1, smoke ? 6 + Math.random() * 7 : 2 + Math.random() * 6, smoke ? 1 : 0], i * 3);
      }
      g.attributes.info.needsUpdate = true;
      parts.forEach((q, i) => {
        q.p.copy(at).add(v.set(r(7), r(2), r(9)));
        q.v.copy(drift).multiplyScalar(0.25 + Math.random() * 0.5).add(v.set(r(56), 8 + Math.random() * 34, r(56)));
        q.spin.set(r(22), r(22), r(22));
        q.s = 0.7 + Math.random() ** 2 * 3;
        scraps.setColorAt(i, tone.setHex(i % 3 ? colors[i % 2] : 0x25232a));
      });
      scraps.instanceColor.needsUpdate = true;
      ring.position.copy(at);
      light.position.copy(at).y += 5;
      points.visible = scraps.visible = ring.visible = true;
    },
    update(dt) {
      if (age > 6) return;
      age += dt;
      mat.uniforms.age.value = age;
      const drag = Math.exp(-dt * 2.6);
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < 3; j++) pos[i * 3 + j] += (vel[i * 3 + j] *= drag) * dt;
        if (i < SMOKE) pos[i * 3 + 1] += 5 * dt;
      }
      g.attributes.position.needsUpdate = true;
      parts.forEach((q, i) => {
        q.v.y -= 42 * dt;
        q.p.addScaledVector(q.v, dt);
        if (q.p.y < floor + 0.2) {
          q.p.y = floor + 0.2;
          q.v.set(q.v.x * 0.55, Math.abs(q.v.y) * 0.35, q.v.z * 0.55);
          q.spin.multiplyScalar(0.55);
        }
        o.position.copy(q.p);
        o.rotation.set(q.spin.x * age, q.spin.y * age, q.spin.z * age);
        o.scale.setScalar(q.s * Math.min(1, Math.max(0.001, (6 - age) / 1.2)));
        o.updateMatrix();
        scraps.setMatrixAt(i, q.matrix.copy(o.matrix));
      });
      scraps.instanceMatrix.needsUpdate = true;
      ring.scale.setScalar(4 + age * 95);
      ring.material.opacity = Math.max(0, 0.6 - age * 1.3);
      ring.visible = ring.material.opacity > 0;
      light.intensity = 700 * Math.exp(-age * 4);
      if (age > 6) points.visible = scraps.visible = false;
    },
  };
}
const v = new THREE.Vector3();

export function createExplosions(scene, surfaces) {
  const scrap = applySurface(new THREE.MeshStandardMaterial({ metalness: 0, roughness: 0.85 }), surfaces.hull, { painted: true });
  const pool = [0, 1, 2].map(() => createBlast(scene, scrap));
  return {
    fire: (...args) => pool.reduce((a, b) => (b.age > a.age ? b : a)).fire(...args),
    update: (dt) => pool.forEach((b) => b.update(dt)),
  };
}
