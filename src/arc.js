import * as THREE from 'three';
import { tagPart } from './gbuffer.js';
import { FLAMES } from './pipeline.js';

const UP = new THREE.Vector3(0, 1, 0);
const STEPS = 14, STRANDS = 3, FORKS = 4;
const COUNT = STRANDS * STEPS + FORKS * 3;

// Arc électrique ramifié entre deux réacteurs : cœur blanc, halo à la teinte de l'engin.
export function createArc(hex, part) {
  const group = new THREE.Group();
  const geo = tagPart(new THREE.CylinderGeometry(1, 1, 1, 5, 1, true), part);
  const layer = (color, power, opacity) => {
    const m = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({
      color: new THREE.Color(color).multiplyScalar(power), transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false,
    }), COUNT);
    m.frustumCulled = false;
    m.layers.enable(FLAMES);
    group.add(m);
    return m;
  };
  const tone = new THREE.Color(hex).lerp(new THREE.Color(0xfff2c0), 0.45);
  const core = layer(0xffffff, 9, 0.95), halo = layer(tone, 2.6, 0.35);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), mid = new THREE.Vector3(), d = new THREE.Vector3(), size = new THREE.Vector3();
  const from = new THREE.Vector3(), prev = new THREE.Vector3(), next = new THREE.Vector3(), span = new THREE.Vector3();
  const rand = (s) => (Math.random() - 0.5) * s;
  let n = 0, wait = 0;

  function segment(a, b, r) {
    d.subVectors(b, a);
    const len = d.length();
    q.setFromUnitVectors(UP, d.divideScalar(len || 1));
    mid.addVectors(a, b).multiplyScalar(0.5);
    core.setMatrixAt(n, m4.compose(mid, q, size.set(r, len, r)));
    halo.setMatrixAt(n++, m4.compose(mid, q, size.set(r * 4.5, len * 1.05, r * 4.5)));
  }

  return {
    group,
    // health 0..1 : un réacteur abîmé fait vaciller puis rompre l'arc.
    update(a, b, dt, power, health) {
      wait -= dt;
      if (wait > 0) return;
      wait = 0.03 + Math.random() * 0.03;
      group.visible = Math.random() < 0.25 + health * 0.95;
      n = 0;
      span.subVectors(b, a);
      for (let s = 0; s < STRANDS; s++) {
        const spread = (0.35 + s * 0.35) * (0.8 + power * 0.5), r = (s ? 0.022 : 0.045) * (0.8 + power * 0.5);
        const bow = rand(1.2);
        prev.copy(a);
        for (let i = 1; i <= STEPS; i++) {
          const t = i / STEPS, env = Math.sin(t * Math.PI);
          next.copy(a).addScaledVector(span, t);
          next.x += rand(spread) * env;
          next.y += (rand(spread) + bow) * env;
          next.z += rand(spread) * env;
          segment(prev, next, r);
          if (s === 0 && i % 4 === 2 && n < COUNT) { // ramifications avortées
            from.copy(next);
            const y = rand(1.4), z = rand(1.4);
            for (let f = 0; f < 3; f++) {
              d.set(0, 0, 0);
              const end = mid.clone().copy(from).add(size.set(rand(0.5), y * 0.4 + rand(0.3), z * 0.4 + rand(0.3)));
              segment(from, end, r * 0.45);
              from.copy(end);
            }
          }
          prev.copy(next);
        }
      }
      core.count = halo.count = n;
      core.instanceMatrix.needsUpdate = halo.instanceMatrix.needsUpdate = true;
    },
  };
}
