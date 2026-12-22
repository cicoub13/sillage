import * as THREE from 'three';
import { createRockMaterial } from './rock.js';
import { fbm, hash, lerp, clamp } from './noise.js';

const SUN = new THREE.Vector3(-0.72, 0.34, 0.6).normalize();
const HAZE = 0xb98f7c;
const C = {
  salt: new THREE.Color(0xd8c4aa), dust: new THREE.Color(0x9c8068),
  rock: new THREE.Color(0x5a4d4c), rockLight: new THREE.Color(0x96796a),
  vein: new THREE.Color(0x4f918a), top: new THREE.Color(0xa88a74),
};

export function createWorld(scene, track, renderer) {
  const { samples, count, step } = track;
  scene.fog = new THREE.Fog(HAZE, 250, 3300);

  // Relief hors piste : moyenne pondérée des hauteurs de parois + bruit.
  const coarse = samples.filter((_, i) => i % 4 === 0);
  let nearest = 0;
  function plateau(x, z) {
    let sum = 0, total = 0;
    nearest = Infinity;
    for (const s of coarse) {
      const d2 = (s.x - x) ** 2 + (s.z - z) ** 2;
      const w = 1 / (d2 + 400) ** 2;
      sum += w * s.y; total += w;
      plateau.h = d2 < nearest ? s.h : plateau.h;
      if (d2 < nearest) { nearest = d2; plateau.w = s.w; }
    }
    let hs = 0;
    for (const s of coarse) hs += s.h / ((s.x - x) ** 2 + (s.z - z) ** 2 + 400) ** 2;
    nearest = Math.sqrt(nearest);
    const h = hs / total;
    const mesa = clamp((nearest - 180) / 260, 0, 1) * clamp((fbm(x / 420 + 9, z / 420) - 0.5) * 5, 0, 1) * 150;
    return sum / total + h * (0.72 + 0.56 * fbm(x / 60, z / 60)) + fbm(x / 130 + 50, z / 130) * 8 + mesa;
  }

  const rockMat = createRockMaterial();
  const color = new THREE.Color();
  function paintRock(x, y, z, f) {
    const band = y / 13 + fbm(x / 70, z / 70) * 1.8;
    const b = band - Math.floor(band);
    color.lerpColors(C.rock, C.rockLight, hash(Math.floor(band), 3) * 0.7 + fbm(x / 20, z / 20) * 0.3);
    if (b > 0.9) color.lerp(C.vein, 0.4);
    if (f >= 1) color.lerp(C.top, 0.65);
  }

  // Ruban : sol et parois, découpé en tronçons pour le culling.
  const floorT = [-1, -0.85, -0.7, -0.5, -0.3, -0.1, 0.1, 0.3, 0.5, 0.7, 0.85, 1];
  const wall = [[1.5, 0.05], [3, 0.15], [4.2, 0.31], [5.4, 0.42], [8.2, 0.48], [9.4, 0.64], [12.5, 0.7], [13.8, 0.87], [18, 0.95], [24, 1], [42, 1], [62, 1]]; // corniches
  const cross = [
    ...wall.map(([d, f]) => ({ side: -1, d, f })).reverse(),
    ...floorT.map((t) => ({ t })),
    ...wall.map(([d, f]) => ({ side: 1, d, f })),
  ];
  const CHUNK = 32;
  for (let start = 0; start < count; start += CHUNK) {
    const rows = Math.min(CHUNK, count - start) + 1;
    const pos = [], col = [], idx = [];
    for (let r = 0; r < rows; r++) {
      const i = (start + r) % count;
      const s = samples[i];
      cross.forEach((c, j) => {
        const off = c.side ? c.side * (s.w + c.d + (c.d < 22 ? fbm(i * 0.42 + c.side * 40, c.f * 4) * 7 * Math.min(1, c.d / 5) + hash(i, j) * 0.8 : 0)) : c.t * s.w;
        const x = s.x - s.tz * off, z = s.z + s.tx * off;
        let y = s.y;
        if (c.side) {
          y = lerp(s.y, plateau(x, z), c.f);
          paintRock(x, y, z, c.f);
        } else {
          y += (Math.abs(c.t) === 1 ? 0.8 : 0) * hash(i, j);
          color.lerpColors(C.salt, C.dust, clamp(fbm(x / 35, z / 35) * 1.1 - 0.2 + Math.abs(c.t) ** 4 * 0.6 + (Math.abs(c.t) < 0.35 ? 0.22 : 0) - clamp((s.w - 40) / 24, 0, 1) * 0.35, 0, 1));
        }
        pos.push(x, y, z);
        col.push(color.r, color.g, color.b);
        if (r < rows - 1 && j < cross.length - 1) {
          const a = r * cross.length + j, b = a + cross.length;
          idx.push(a, a + 1, b, b, a + 1, b + 1);
        }
      });
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, rockMat);
    m.castShadow = m.receiveShadow = true;
    scene.add(m);
  }

  // Terrain lointain, creusé sous le ruban.
  {
    const SIZE = 6400, N = 400;
    const g = new THREE.PlaneGeometry(SIZE, SIZE, N, N).rotateX(-Math.PI / 2);
    const p = g.attributes.position, col = [];
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i);
      let y = plateau(x, z);
      paintRock(x, y, z, 1);
      if (nearest < plateau.w + 36) y -= plateau.h + 130;
      p.setY(i, y);
      col.push(color.r, color.g, color.b);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, rockMat);
    m.receiveShadow = true;
    scene.add(m);
  }

  const place = (obj, s, x = 0, y = 0) => {
    const f = track.at(s);
    obj.position.set(f.x - f.tz * x, f.y + y, f.z + f.tx * x);
    obj.rotation.y = Math.atan2(-f.tx, -f.tz);
    scene.add(obj);
    return f;
  };
  const glow = (hex, k = 2) => new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(k), fog: true });
  // Teinte unie posée en couleur de sommet : la roche partage un seul matériau.
  const tint = (g, hex) => {
    color.setHex(hex);
    const a = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < a.length; i += 3) a.set([color.r, color.g, color.b], i);
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    return g;
  };
  const metal = new THREE.MeshStandardMaterial({ color: 0x2c2f3a, metalness: 0.5, roughness: 0.5 });

  function roughen(g, amount) {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const k = 1 + (fbm(x * 0.3 + 7, y * 0.3 + z * 0.3) - 0.5) * amount;
      p.setXYZ(i, x * k, y, z * k);
    }
    g.computeVertexNormals();
    return g;
  }

  for (const o of track.pillars) {
    const height = 38 + o.r * 5;
    const m = new THREE.Mesh(tint(roughen(new THREE.CylinderGeometry(o.r * 0.45, o.r, height, 22, 26), 0.9), 0x8a7468), rockMat);
    m.castShadow = true;
    place(m, o.s, o.x, height / 2 - 1);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(o.r + 0.4, 0.22, 6, 20), glow(0xffb03a, 2.5));
    ring.rotation.x = Math.PI / 2;
    const pivot = new THREE.Group();
    pivot.add(ring);
    place(pivot, o.s, o.x, 5);
  }

  for (const s of track.arches) {
    const w = track.at(s).w + 10;
    const m = new THREE.Mesh(tint(roughen(new THREE.TorusGeometry(w, 6, 16, 60, Math.PI), 0.3), 0x8a7468), rockMat);
    m.castShadow = true;
    place(m, s, 0, 6);
  }

  // Tunnel : voûte, anneaux lumineux, portails.
  {
    const from = Math.floor(track.tunnel.from / step), to = Math.ceil(track.tunnel.to / step);
    const SEG = 16, pos = [], idx = [];
    for (let i = from; i <= to; i++) {
      const s = samples[i];
      for (let j = 0; j <= SEG; j++) {
        const a = (j / SEG) * Math.PI;
        const r = 1 + (hash(i, j) - 0.5) * 0.06;
        const off = Math.cos(a) * (s.w + 5) * r;
        pos.push(s.x - s.tz * off, s.y - 1 + Math.sin(a) * 27 * r, s.z + s.tx * off);
        if (i < to && j < SEG) {
          const k = (i - from) * (SEG + 1) + j;
          idx.push(k, k + 1, k + SEG + 1, k + 1, k + SEG + 2, k + SEG + 1);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const vaultMat = createRockMaterial();
    vaultMat.side = THREE.DoubleSide;
    const vault = new THREE.Mesh(tint(g, 0x6b5a55), vaultMat);
    vault.castShadow = true;
    scene.add(vault);

    track.rings.forEach((s, i) => {
      const f = track.at(s);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.012, 5, 40, Math.PI), glow(i % 4 ? 0x2fd6c4 : 0xff7a4a, 2.2));
      ring.scale.set(f.w + 3.5, 25.5, 18);
      place(ring, s);
    });

    for (const s of [track.tunnel.from, track.tunnel.to]) {
      const w = track.at(s).w + 4;
      const shape = new THREE.Shape([[-w - 26, -5], [w + 26, -5], [w + 16, 78], [-w - 16, 78]].map(([x, y]) => new THREE.Vector2(x, y)));
      const hole = new THREE.Path();
      hole.absellipse(0, 0, w, 26, 0, Math.PI, false);
      shape.holes.push(hole);
      const portal = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 10, bevelEnabled: false }).translate(0, 0, -5), metal);
      place(portal, s);
      const edge = new THREE.Mesh(new THREE.TorusGeometry(1, 0.02, 5, 40, Math.PI), glow(0xff7a4a, 3));
      edge.scale.set(w, 26, 330);
      place(edge, s);
    }
  }

  // Ligne d'arrivée et tribunes
  {
    const gate = new THREE.Group();
    const w = track.at(0).w + 6;
    for (const side of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(5, 46, 7), metal);
      leg.position.set(side * w, 18, 0);
      leg.rotation.z = side * 0.14;
      gate.add(leg);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(w * 2 + 2, 5, 6), metal);
    beam.position.y = 38;
    const strip = new THREE.Mesh(new THREE.BoxGeometry(w * 2 - 4, 1, 6.4), glow(0x2fd6c4, 2.6));
    strip.position.y = 35;
    gate.add(beam, strip);
    place(gate, 0);
    const line = new THREE.Mesh(new THREE.PlaneGeometry(68, 5).rotateX(-Math.PI / 2), glow(0xffffff, 0.9));
    place(line, 0, 0, 0.25);

    const people = [];
    for (let i = 0; i < 9; i++) {
      for (const side of [-1, 1]) {
        const s = -300 + i * 75;
        const f = track.at(s);
        const stand = new THREE.Group();
        for (let r = 0; r < 5; r++) {
          const tier = new THREE.Mesh(new THREE.BoxGeometry(6, 5, 62), metal);
          tier.position.set(side * (r * 6), 5 + r * 4.5, 0);
          stand.add(tier);
          for (let n = 0; n < 34; n++) {
            const along = (n / 33 - 0.5) * 58;
            const off = side * (f.w + 14 + r * 6);
            people.push([f.x - f.tz * off + f.tx * along, f.y + 8.4 + r * 4.5, f.z + f.tx * off + f.tz * along]);
          }
        }
        const roof = new THREE.Mesh(new THREE.BoxGeometry(36, 0.8, 66), new THREE.MeshStandardMaterial({ color: i % 2 ? 0x9a4a38 : 0x2b6664, roughness: 0.9 }));
        roof.position.set(side * 14, 36, 0);
        roof.rotation.z = side * 0.16;
        roof.castShadow = true;
        stand.add(roof);
        place(stand, s, side * (f.w + 14));
      }
    }
    const crowd = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.32, 1, 2, 6), new THREE.MeshStandardMaterial({ roughness: 1 }), people.length);
    const m4 = new THREE.Matrix4();
    const tones = [0xb09a78, 0x8a4a38, 0x3f7d76, 0xa8a2a6, 0x54404e, 0x94743a];
    people.forEach(([x, y, z], i) => {
      crowd.setMatrixAt(i, m4.makeTranslation(x, y + hash(i) * 0.6, z));
      crowd.setColorAt(i, color.setHex(tones[Math.floor(hash(i, 2) * tones.length)]));
    });
    crowd.frustumCulled = false;
    scene.add(crowd);
  }

  // Balises de bord ; orange à l'extérieur des virages serrés.
  {
    const list = [];
    for (let s = 0; s < track.length; s += 40) {
      const k = track.at(s + 60).k;
      for (const side of [-1, 1]) list.push([s, side, Math.abs(k) > 0.0026 && Math.sign(k) !== side]);
    }
    const posts = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.12, 0.2, 3.4, 6), metal, list.length);
    const lamps = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.45), new THREE.MeshBasicMaterial(), list.length);
    const m4 = new THREE.Matrix4();
    list.forEach(([s, side, warn], i) => {
      const f = track.at(s);
      const off = side * (f.w - 0.5), x = f.x - f.tz * off, z = f.z + f.tx * off;
      posts.setMatrixAt(i, m4.makeTranslation(x, f.y + 1.7, z));
      const k = warn ? 1.9 : 1;
      lamps.setMatrixAt(i, m4.makeScale(k, k * 1.6, k).setPosition(x, f.y + 3.9, z));
      lamps.setColorAt(i, color.setHex(warn ? 0xff6a2a : 0x7df3e1).multiplyScalar(warn ? 4 : 1.8));
    });
    posts.frustumCulled = lamps.frustumCulled = false;
    scene.add(posts, lamps);
  }

  // Éboulis au pied des parois, hors de la zone roulable.
  {
    const N = 2600;
    const g = new THREE.IcosahedronGeometry(1, 1);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
      const k = 0.7 + 0.55 * fbm(x * 1.6 + 5, y * 1.6 + z * 2.3 + 9);
      p.setXYZ(i, x * k, y * k * 0.75, z * k);
    }
    g.computeVertexNormals();
    const rocks = new THREE.InstancedMesh(tint(g, 0x8d7a6c), rockMat, N);
    const o = new THREE.Object3D();
    for (let i = 0; i < N; i++) {
      const f = track.at(hash(i, 1) * track.length), side = i % 2 ? 1 : -1;
      const size = 0.35 + hash(i, 2) ** 4 * 3.2;
      const off = side * (f.w + 0.6 + size + hash(i, 3) * 2.5);
      o.position.set(f.x - f.tz * off, f.y + size * 0.15, f.z + f.tx * off);
      o.rotation.set(hash(i, 4) * 6, hash(i, 5) * 6, hash(i, 6) * 6);
      o.scale.setScalar(size);
      o.updateMatrix();
      rocks.setMatrixAt(i, o.matrix);
    }
    rocks.frustumCulled = false;
    rocks.receiveShadow = true;
    scene.add(rocks);
  }

  const sky = createSky(scene);

  // Le ciel éclaire et se reflète dans les tôles.
  const studio = new THREE.Scene();
  studio.add(sky.children[0].clone());
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(studio, 0, 1, 6000).texture;
  scene.environmentIntensity = 0.75;

  scene.add(new THREE.HemisphereLight(0xa9bbd6, 0x6a5344, 1.15));
  const sun = new THREE.DirectionalLight(0xffd0a0, 4.4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -170, right: 170, top: 170, bottom: -170, near: 10, far: 900 });
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.8;
  scene.add(sun, sun.target);

  return {
    update(focus, camera) {
      sun.target.position.copy(focus);
      sun.position.copy(focus).addScaledVector(SUN, 450);
      sky.position.copy(camera.position);
    },
  };
}

function createSky(scene) {
  const group = new THREE.Group();
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(5000, 32, 24),
    new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { sun: { value: SUN } },
      vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: `varying vec3 d; uniform vec3 sun;
        float h(vec3 p){ return fract(sin(dot(p, vec3(12.9, 78.2, 37.7))) * 43758.5); }
        float h2(vec2 p){ return fract(sin(dot(p, vec2(12.9, 78.2))) * 43758.5); }
        float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
          return mix(mix(h2(i), h2(i + vec2(1,0)), f.x), mix(h2(i + vec2(0,1)), h2(i + 1.), f.x), f.y); }
        void main(){
          vec3 n = normalize(d); float y = max(n.y, 0.);
          vec3 c = mix(vec3(.50,.29,.21), vec3(.24,.21,.27), smoothstep(0., .24, y));
          c = mix(c, vec3(.025,.07,.13), smoothstep(.12, .75, y));
          float cl = 0., am = .5; vec2 q = n.xz / (y + .12) * vec2(1.1, 3.);
          for (int i = 0; i < 5; i++) { cl += am * vn(q); q = q * 2.1 + 7.; am *= .5; }
          c = mix(c, vec3(.72,.46,.34), smoothstep(.5, .85, cl) * .5 * smoothstep(.02, .15, y) * (1. - smoothstep(.4, .8, y)));
          float s = max(dot(n, sun), 0.);
          c += vec3(1.,.55,.3) * (pow(s, 6.) * .28 + pow(s, 90.) * .7) + vec3(4.,3.,2.) * smoothstep(.9993, .9996, s);
          c += step(.9985, h(floor(n * 260.))) * smoothstep(.3, .8, y) * .7;
          gl_FragColor = vec4(c, 1.);
          #include <colorspace_fragment>
        }`,
    }),
  );
  dome.renderOrder = -3;

  // Ossa, la géante annelée
  const planet = new THREE.Group();
  const light = 'float l = smoothstep(-.15, .8, dot(normalize(n), normalize(vec3(-.8,.2,.5))));';
  const ball = new THREE.Mesh(new THREE.SphereGeometry(560, 48, 32), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    vertexShader: 'varying vec3 n; varying vec3 p; void main(){ n = mat3(modelMatrix) * normal; p = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
    fragmentShader: `varying vec3 n; varying vec3 p; void main(){ ${light}
      float b = sin(p.y * .035) * .5 + sin(p.y * .09 + sin(p.x * .01)) * .3;
      vec3 c = mix(vec3(.20,.50,.52), vec3(.75,.72,.62), b * .5 + .5);
      gl_FragColor = vec4(c, l * .75);
      #include <colorspace_fragment>
    }`,
  }));
  const ring = new THREE.Mesh(new THREE.RingGeometry(760, 1180, 96, 1), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: 'varying vec2 p; void main(){ p = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
    fragmentShader: `varying vec2 p; void main(){ float r = length(p);
      float a = (.35 + .3 * sin(r * .06) * sin(r * .017)) * smoothstep(760., 790., r) * smoothstep(1180., 1140., r);
      gl_FragColor = vec4(.95, .78, .66, a * .8);
      #include <colorspace_fragment>
    }`,
  }));
  ring.rotation.set(1.35, 0.35, 0);
  ball.renderOrder = -2;
  ring.renderOrder = -1;
  planet.add(ball, ring);
  planet.position.set(3300, 1650, -2500);
  group.add(dome, planet);
  scene.add(group);
  return group;
}
