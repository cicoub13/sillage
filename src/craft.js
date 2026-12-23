import * as THREE from 'three';
import { createArc } from './arc.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { applySurface } from './surfaces.js';
import { trackMotion, tagPart } from './gbuffer.js';
import { FLAMES } from './pipeline.js';

const UP = new THREE.Vector3(0, 1, 0);
const v = new THREE.Vector3();

// Révolution autour de l'axe de marche ; profil [rayon, z] de l'avant (-z) vers l'arrière.
// Jet de postcombustion : cœur vif, disques de Mach, bords fondus.
const flameMaterial = () => new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  uniforms: { tone: { value: new THREE.Color() }, burn: { value: 0 }, time: { value: 0 } },
  vertexShader: `varying float t0; varying float facing;
    void main(){ t0 = uv.y; vec4 m = modelViewMatrix * vec4(position, 1.);
      facing = abs(dot(normalize(normalMatrix * normal), normalize(m.xyz))); gl_Position = projectionMatrix * m; }`,
  fragmentShader: `uniform vec3 tone; uniform float burn, time; varying float t0; varying float facing;
    void main(){
      float t = clamp(1. - t0, 0., 1.);
      float disks = pow(.5 + .5 * cos(t * 38. - .6), 4.) * (1. - t) * burn;
      float body = pow(1. - t, 2.2) * (.85 + .15 * sin(time * 80. + t * 25.));
      vec3 c = mix(tone, vec3(1., .95, .9), clamp(disks + pow(1. - t, 9.), 0., 1.) * .7);
      gl_FragColor = vec4(c * (body + disks * 1.3) * pow(clamp(facing, 0., 1.), 1.4) * 1.5, 1.);
    }`,
});

const lathe = (profile, seg = 28) =>
  new THREE.LatheGeometry(profile.map(([r, z]) => new THREE.Vector2(r, z)), seg).rotateX(Math.PI / 2);
const box = (x, y, z) => new THREE.BoxGeometry(x, y, z);
const tube = (points, r) =>
  new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), 24, r, 10);

// Deux matériaux pour tous les engins ; teinte, rugosité et métal sont portés par les sommets.
let painted, bare;
function createMaterials(surfaces) {
  const std = () => new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, vertexColors: true });
  painted = applySurface(std(), surfaces.hull, { painted: true });
  bare = applySurface(std(), surfaces.bare);
}

export function createCraftModel(pilot, surfaces) {
  if (!painted) createMaterials(surfaces);
  const tone = (material, color, metal, rough) => ({ material, color: new THREE.Color(color), metal, rough });
  const paint = tone(painted, pilot.color, 0, 0.85), trim = tone(painted, pilot.trim, 0, 0.9);
  const steel = tone(bare, 0xb4b4bc, 1, 0.75), dark = tone(bare, 0x3a3940, 0.9, 1.05);
  const copper = tone(bare, 0xd98a55, 1, 0.62), glass = tone(bare, 0x0c1a20, 0, 0.12);

  const root = new THREE.Group();
  const add = (parent, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
    // Les formes extrudées ont des UV en mètres : on les ramène à l'échelle des panneaux.
    if (/^(Extrude|Shape)/.test(geo.type)) {
      const uv = geo.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.12, uv.getY(i) * 0.24);
    } else if (geo.type === 'BoxGeometry') {
      const uv = geo.attributes.uv, { width, height, depth } = geo.parameters, size = Math.max(width, height, depth) * 0.12;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * size + 0.02, uv.getY(i) * size + 0.02);
    }
    const o = new THREE.Mesh(geo, mat); // un « tone » est remplacé par un vrai matériau dans fuse()
    o.position.set(x, y, z);
    o.rotation.set(rx, ry, rz);
    parent.add(o);
    return o;
  };
  // Répète un élément en couronne autour du réacteur.
  const around = (g, n, build, phase = 0) => {
    for (let i = 0; i < n; i++) {
      const p = new THREE.Group();
      p.rotation.z = phase + (i / n) * Math.PI * 2;
      g.add(p);
      build(p, i);
    }
  };
  const rotor = (e, r, z, blades = 8) => {
    e.rotor = new THREE.Group();
    e.rotor.position.z = z;
    e.g.add(e.rotor);
    around(e.rotor, blades, (p) => add(p, box(r * 0.28, r * 0.9, 0.08), steel, 0, r * 0.5, 0, 0, 0.6));
    add(e.g, lathe([[0, -r * 0.7], [r * 0.24, 0], [r * 0.2, r * 0.6]], 12), dark, 0, 0, z);
  };

  // Chaque modèle pose ses tuyères : [x, y, z, rayon].
  const ENGINES = {
    // Anneau creux, tuyauterie de cuivre apparente
    ring(e, r, l) {
      add(e.g, lathe([[r * 0.76, -l * 0.5], [r, -l * 0.42], [r * 1.06, -l * 0.12], [r * 0.98, l * 0.1]]), paint);
      add(e.g, lathe([[r * 0.7, l * 0.02], [r * 0.7, l * 0.3]]), dark);
      add(e.g, lathe([[r * 0.95, l * 0.27], [r * 0.9, l * 0.42], [r * 0.7, l * 0.55]]), steel);
      add(e.g, new THREE.TorusGeometry(r * 1.05, 0.13, 8, 28), trim, 0, 0, -l * 0.12);
      around(e.g, 9, (p) => add(p, tube([[0, r * 0.95, 0], [0, r * 1.02, l * 0.14], [0, r * 0.86, l * 0.32]], 0.09), copper));
      around(e.g, 3, (p) => add(p, box(0.12, r * 0.8, l * 0.36), trim, 0, r * 1.3, l * 0.22, -0.45), 0.5);
      rotor(e, r * 0.74, -l * 0.32);
      return [[0, 0, l * 0.5, r * 0.66]];
    },
    // Cloche de bronze évasée vers l'arrière
    bell(e, r, l) {
      add(e.g, lathe([[0, -l * 0.62], [r * 0.3, -l * 0.55], [r * 0.5, -l * 0.42], [r * 0.56, -l * 0.05], [r * 0.72, l * 0.2], [r * 1.25, l * 0.42], [r * 1.32, l * 0.5], [r * 1.1, l * 0.44]], 32), paint);
      for (const z of [-0.36, -0.2, -0.04]) add(e.g, new THREE.TorusGeometry(r * 0.58, 0.16, 8, 28), trim, 0, 0, l * z);
      around(e.g, 4, (p) => {
        add(p, new THREE.CylinderGeometry(0.28, 0.28, l * 0.5, 10).rotateX(Math.PI / 2), steel, 0, r * 0.86, -l * 0.12);
        add(p, new THREE.SphereGeometry(0.36, 10, 8), copper, 0, r * 0.86, -l * 0.38);
      }, Math.PI / 4);
      return [[0, 0, l * 0.42, r * 0.9]];
    },
    // Aiguille fine sous une élytre translucide
    needle(e, r, l) {
      add(e.g, lathe([[0, -l * 0.6], [r * 0.4, -l * 0.35], [r, 0], [r * 0.85, l * 0.3], [r * 0.6, l * 0.45]], 16), paint);
      for (const z of [-0.2, -0.08, 0.04]) add(e.g, new THREE.TorusGeometry(r * (1.02 + z), 0.06, 6, 20), dark, 0, 0, l * z);
      const wing = new THREE.Shape();
      wing.moveTo(0, 0);
      wing.quadraticCurveTo(1.1, -0.9, 3.3, -0.35);
      wing.quadraticCurveTo(3.6, 0.35, 2.4, 0.8);
      wing.quadraticCurveTo(1, 0.9, 0, 0.4);
      const m = new THREE.MeshStandardMaterial({ color: 0xa8fff0, transparent: true, opacity: 0.5, metalness: 0.6, roughness: 0.15, side: THREE.DoubleSide });
      const w = add(e.g, new THREE.ShapeGeometry(wing).rotateX(Math.PI / 2), m, 0, r * 0.7, 0, 0, 0, e.side * 0.28);
      w.scale.x = e.side;
      return [[0, 0, l * 0.42, r * 0.55]];
    },
    // Bidon rafistolé : culasses, échappements, plaque de réparation
    drum(e, r, l) {
      add(e.g, lathe([[r * 0.7, -l * 0.42], [r, -l * 0.4], [r, -l * 0.1]], 12), paint);
      add(e.g, lathe([[r * 0.78, -l * 0.12], [r * 0.78, l * 0.2]], 12), dark);
      add(e.g, lathe([[r * 0.92, l * 0.18], [r * 0.92, l * 0.38], [r * 0.7, l * 0.5]], 12), trim);
      around(e.g, 7, (p, i) => {
        add(p, new THREE.CylinderGeometry(r * 0.2, r * 0.2, r * 0.42, 8), i % 3 ? steel : copper, 0, r * 0.95, l * 0.04);
        if (i % 2) add(p, tube([[0, r * 1.12, l * 0.04], [0.1, r * 1.35, l * 0.2], [0, r * 1.2, l * 0.52]], r * 0.1), copper);
      });
      add(e.g, box(r * 0.9, 0.1, l * 0.2), steel, r * 0.3, r * 0.98, -l * 0.25, 0, 0, -0.3);
      rotor(e, r * 0.75, -l * 0.36, 5);
      return [[0, 0, l * 0.45, r * 0.62]];
    },
    // Coque de catamaran, étrave dorée, trois petites tuyères en ligne
    duct(e, r, l) {
      const s = new THREE.Shape();
      s.moveTo(-l * 0.62, r * 0.5);
      s.quadraticCurveTo(-l * 0.4, -r * 0.75, l * 0.1, -r * 0.8);
      s.lineTo(l * 0.48, -r * 0.6);
      s.lineTo(l * 0.48, r * 0.55);
      s.quadraticCurveTo(0, r * 0.95, -l * 0.62, r * 0.5);
      const width = r * 1.1;
      add(e.g, new THREE.ExtrudeGeometry(s, { depth: width, bevelSize: 0.16, bevelThickness: 0.16, bevelSegments: 2 }).translate(0, 0, -width / 2).rotateY(-Math.PI / 2), paint);
      add(e.g, tube([[0, r * 0.3, -l * 0.55], [0, r * 0.75, -l * 0.68], [0, r * 1.5, -l * 0.62], [0, r * 1.45, -l * 0.52]], 0.13), copper);
      add(e.g, box(width + 0.42, 0.18, l * 0.8), copper, 0, -r * 0.1, l * 0.05);
      for (let i = 0; i < 6; i++) add(e.g, box(width * 0.7, 0.2, 0.12), dark, 0, r * 0.84, -l * 0.12 + i * 0.35);
      add(e.g, box(0.14, r * 1.1, l * 0.25), trim, 0, r * 1.1, l * 0.36, -0.4);
      return [-0.5, 0, 0.5].map((y) => [0, y * r, l * 0.46, r * 0.26]);
    },
    // Sphère, équateur mobile
    orb(e, r) {
      add(e.g, lathe(Array.from({ length: 15 }, (_, i) => {
        const a = 0.5 + (i / 14) * (Math.PI - 0.95);
        return [Math.sin(a) * r, -Math.cos(a) * r];
      })), paint);
      e.rotor = new THREE.Group();
      e.g.add(e.rotor);
      around(e.rotor, 12, (p) => add(p, box(r * 0.16, 0.24, r * 0.5), trim, 0, r * 1.05, 0));
      add(e.g, lathe([[r * 0.42, -r * 0.95], [r * 0.5, -r * 1.12], [r * 0.3, -r * 0.8]]), copper);
      return [[0, 0, r * 0.85, r * 0.42]];
    },
    // Virgule : corps rond, queue recourbée
    comma(e, r, l) {
      add(e.g, new THREE.SphereGeometry(r, 22, 16), paint);
      let last = null;
      for (let i = 0; i < 7; i++) {
        const t = i / 6;
        last = [0, -Math.sin(t * 1.7) * r * 0.75, r * 0.4 + t * l * 0.62];
        add(e.g, new THREE.SphereGeometry(r * (0.86 - t * 0.5), 16, 12), i % 2 ? trim : paint, ...last);
      }
      add(e.g, lathe([[r * 0.5, -r * 0.82], [r * 0.6, -r * 1.05], [r * 0.4, -r * 0.7]]), copper);
      return [[0, last[1], last[2] + r * 0.2, r * 0.3]];
    },
    // Aile-voile : trois micro-réacteurs sous un delta entoilé
    kite(e) {
      const s = new THREE.Shape();
      s.moveTo(0, 3.4);
      s.quadraticCurveTo(3, 1, 5.6, -2.2);
      s.quadraticCurveTo(3, -1.3, 1.6, -1.9);
      s.quadraticCurveTo(0, -0.7, -1.6, -1.9);
      s.quadraticCurveTo(-3, -1.3, -5.6, -2.2);
      s.quadraticCurveTo(-3, 1, 0, 3.4);
      const sail = new THREE.ShapeGeometry(s, 16).rotateX(-Math.PI / 2);
      const p = sail.attributes.position;
      for (let i = 0; i < p.count; i++) p.setY(i, 0.9 - (p.getX(i) / 5.6) ** 2 * 1.8);
      sail.computeVertexNormals();
      add(e.g, sail, paint);
      add(e.g, tube([[-5.6, -0.9, 2.2], [-2.9, 0.42, -0.6], [0, 0.9, -3.4], [2.9, 0.42, -0.6], [5.6, -0.9, 2.2]], 0.13), copper);
      add(e.g, tube([[0, 0.9, -3.4], [0, 0.75, 0.8]], 0.12), copper);
      return [[-2.6, -0.1], [0, 0.2], [2.6, -0.1]].map(([x, y]) => {
        add(e.g, lathe([[0.34, -1.1], [0.55, -0.9], [0.58, 0.3], [0.36, 1]], 16), trim, x, y, 0.2);
        add(e.g, lathe([[0, -1.5], [0.3, -0.9]], 10), steel, x, y, 0.2);
        return [x, y, 1.1, 0.33];
      });
    },
    // Bloc unique, massif, à cinq tuyères
    block(e, r, l) {
      add(e.g, lathe([[r * 0.55, -l * 0.5], [r * 0.95, -l * 0.38], [r, l * 0.12], [r * 0.86, l * 0.3]], 8), paint);
      add(e.g, lathe([[r * 0.9, l * 0.12], [r * 0.9, l * 0.42]], 8), dark);
      add(e.g, box(r * 2.5, r * 0.36, l * 0.5), trim, 0, 0, -l * 0.02);
      for (const x of [-1, 1]) add(e.g, box(0.3, r * 1.3, l * 0.4), paint, x * r * 1.3, 0.1, 0.1, 0.12);
      around(e.g, 8, (p) => add(p, box(r * 0.34, 0.16, l * 0.3), steel, 0, r * 0.98, -l * 0.1), Math.PI / 8);
      rotor(e, r * 0.62, -l * 0.42, 11);
      const out = [[0, 0], [0.5, 0.5], [-0.5, 0.5], [0.5, -0.5], [-0.5, -0.5]];
      return out.map(([x, y]) => {
        add(e.g, lathe([[r * 0.2, l * 0.35], [r * 0.29, l * 0.52]], 14), copper, x * r, y * r, 0);
        return [x * r, y * r, l * 0.48, r * 0.24];
      });
    },
  };

  const SLEDS = {
    manta(g) {
      const s = new THREE.Shape();
      s.moveTo(0, 3.4);
      s.quadraticCurveTo(1.1, 1.6, 2.5, -1.2);
      for (const [x, y] of [[1.5, -1], [0.9, -2.2], [-0.9, -2.2], [-1.5, -1], [-2.5, -1.2]]) s.lineTo(x, y);
      s.quadraticCurveTo(-1.1, 1.6, 0, 3.4);
      add(g, new THREE.ExtrudeGeometry(s, { depth: 0.5, bevelSize: 0.25, bevelThickness: 0.25, bevelSegments: 2 }).rotateX(-Math.PI / 2), paint);
      add(g, new THREE.SphereGeometry(0.85, 18, 12), glass, 0, 0.75, -0.1).scale.set(0.85, 0.75, 1.7);
      for (const x of [-1, 1]) add(g, box(0.12, 1.7, 1.3), trim, x * 1.25, 1.2, 1.5, -0.35, 0, -x * 0.4);
    },
    // Baquet de fonderie sur patins
    barge(g) {
      add(g, lathe([[1.1, -1.7], [1.5, -0.6], [1.5, 1.2], [1.1, 1.7]], 8), paint).scale.y = 0.6;
      add(g, box(1.8, 0.5, 1.7), dark, 0, 0.85, 0);
      add(g, new THREE.SphereGeometry(0.62, 14, 10), glass, 0, 1.15, 0.1);
      for (const x of [-1, 1]) add(g, tube([[x * 1.6, -0.4, -2.4], [x * 1.7, -0.9, -1], [x * 1.7, -0.9, 2]], 0.16), steel);
      add(g, new THREE.CylinderGeometry(0.2, 0.26, 1.5, 8), copper, 0.8, 1.2, 1.3, 0.3);
    },
    // Abdomen segmenté d'insecte
    dart(g) {
      for (let i = 0; i < 6; i++) add(g, new THREE.SphereGeometry(0.72 - i * 0.09, 14, 10), i % 2 ? trim : paint, 0, 0.2 + i * i * 0.025, -1 + i * 0.75);
      add(g, new THREE.SphereGeometry(0.62, 16, 12), glass, 0, 0.55, -1.3).scale.z = 1.4;
      for (const x of [-1, 1]) add(g, box(1.7, 0.07, 0.5), paint, x * 1.1, 0.2, 0.2, 0, x * 0.4, x * 0.2);
    },
    // Side-car dépareillé : siège déporté, gros réservoir
    sidecar(g) {
      add(g, new THREE.CylinderGeometry(0.62, 0.62, 3.6, 12).rotateX(Math.PI / 2), trim, -0.9, 0.2, 0.2);
      add(g, box(1.5, 0.7, 2.6), paint, 0.8, 0.1, 0);
      add(g, box(1.1, 1.1, 0.22), dark, 0.8, 0.9, 0.9, -0.25);
      add(g, new THREE.SphereGeometry(0.45, 12, 10), glass, 0.8, 0.95, 0.35);
      add(g, tube([[-0.4, 0.5, -1.5], [0.8, 1.3, -1.2], [1.6, 0.4, -1]], 0.08), copper);
      add(g, box(0.1, 1.3, 1), paint, -0.9, 1.2, 1.4, -0.4);
    },
    // Gondole à dais
    gondola(g) {
      const s = new THREE.Shape();
      s.moveTo(-3, 1.1);
      s.quadraticCurveTo(-1.6, -0.6, 0.6, -0.5);
      s.quadraticCurveTo(2.2, -0.4, 2.8, 1.5);
      s.quadraticCurveTo(0.8, 0.3, -3, 1.1);
      add(g, new THREE.ExtrudeGeometry(s, { depth: 1.5, bevelSize: 0.12, bevelThickness: 0.12, bevelSegments: 2 }).translate(0, 0, -0.75).rotateY(-Math.PI / 2), paint);
      for (const [x, z] of [[-0.6, -0.8], [0.6, -0.8], [-0.6, 1], [0.6, 1]]) add(g, new THREE.CylinderGeometry(0.05, 0.05, 1.5, 6), copper, x, 1.1, z);
      add(g, new THREE.ConeGeometry(1.35, 0.6, 4).rotateY(Math.PI / 4), trim, 0, 2.1, 0.1);
      add(g, new THREE.SphereGeometry(0.45, 12, 10), glass, 0, 0.9, 0.1);
    },
    // Capsule debout
    capsule(g) {
      add(g, new THREE.CapsuleGeometry(0.85, 1, 6, 16), paint, 0, 0.7, 0, 0.35);
      add(g, new THREE.SphereGeometry(0.62, 16, 12), glass, 0, 1.15, -0.4);
      add(g, new THREE.TorusGeometry(1.25, 0.12, 8, 28), trim, 0, 0.6, 0.2, Math.PI / 2);
      for (const x of [-1, 1]) add(g, box(0.4, 0.12, 1.6), steel, x * 1.25, 0.6, 0.5);
    },
    // Harnais : le pilote est couché, presque sans carrosserie
    harness(g) {
      for (const x of [-0.5, 0.5]) add(g, tube([[x, 0, -2], [x * 1.5, 0, 0], [x, 0.4, 2.2]], 0.09), copper);
      add(g, new THREE.CapsuleGeometry(0.4, 1.5, 6, 12).rotateX(Math.PI / 2), trim, 0, 0.35, 0.2);
      add(g, new THREE.SphereGeometry(0.4, 14, 10), glass, 0, 0.5, -1.05);
      add(g, box(2.6, 0.08, 0.6), paint, 0, 0.45, 2);
      add(g, box(0.08, 1.1, 0.7), paint, 0, 0.9, 2);
    },
    // Coin blindé
    wedge(g) {
      const s = new THREE.Shape([[-2.7, -0.3], [1.7, -0.5], [2.1, 0.6], [0.7, 1.4], [-0.5, 1]].map(([x, y]) => new THREE.Vector2(x, y)));
      add(g, new THREE.ExtrudeGeometry(s, { depth: 2.2, bevelEnabled: false }).translate(0, 0, -1.1).rotateY(-Math.PI / 2), paint);
      add(g, box(1.7, 0.2, 0.9), glass, 0, 1.12, -0.2, 0.5);
      for (const x of [-1, 1]) add(g, box(0.4, 0.8, 3), trim, x * 1.35, 0, 0.3);
    },
  };

  const engines = pilot.build.engines.map(([kind, x, y, z, r, l]) => {
    const e = { g: new THREE.Group(), side: Math.sign(x), home: new THREE.Vector3(x, y, z), r };
    root.add(e.g);
    e.flames = ENGINES[kind](e, r, l).map(([fx, fy, fz, fr]) => {
      const heat = new THREE.Mesh(new THREE.CircleGeometry(fr, 18), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      heat.position.set(fx, fy, fz - 0.05);
      const flame = new THREE.Mesh(
        new THREE.CylinderGeometry(fr * 0.95, fr * 0.12, 1, 14, 1, true).rotateX(-Math.PI / 2).translate(0, 0, 0.5),
        flameMaterial(),
      );
      flame.position.set(fx, fy, fz);
      flame.layers.enable(FLAMES);
      e.g.add(heat, flame);
      return { heat, flame, reach: 0.6 + fr * 0.75 };
    });
    return e;
  });

  const sled = new THREE.Group();
  root.add(sled);
  SLEDS[pilot.build.sled](sled);
  const sledZ = pilot.build.sledZ ?? 1.5;

  // Fond les dizaines de pièces d'un bloc rigide en un ou deux maillages, étiquetés pour la vélocité.
  const fuse = (node) => {
    node.updateMatrixWorld(true);
    const toNode = node.matrixWorld.clone().invert(), lots = new Map(), id = trackMotion(node.matrixWorld), old = [];
    (function visit(o) {
      if (o !== node && o.userData.rigid) return;
      if (o.material?.isMaterial) tagPart(o.geometry, id); // tuyères, jets, voile : gardés tels quels
      else if (o.material) {
        const g = o.geometry.clone().applyMatrix4(toNode.clone().multiply(o.matrixWorld)), n = g.attributes.position.count, t = o.material;
        if (!g.index) g.setIndex(Array.from({ length: n }, (_, i) => i));
        g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).map((_, i) => t.color.toArray()[i % 3]), 3));
        g.setAttribute('pbr', new THREE.BufferAttribute(new Float32Array(n * 2).map((_, i) => (i % 2 ? t.metal : t.rough)), 2));
        if (!lots.has(t.material)) lots.set(t.material, []);
        lots.get(t.material).push(g);
        old.push(o);
      }
      o.children.forEach(visit);
    })(node);
    for (const o of old) o.removeFromParent();
    for (const [material, list] of lots) {
      const m = new THREE.Mesh(tagPart(mergeGeometries(list), id), material);
      m.castShadow = m.receiveShadow = true;
      node.add(m);
    }
    return node;
  };
  for (const e of engines) {
    if (e.rotor) {
      e.rotor.userData.rigid = true;
      fuse(e.rotor);
    }
    fuse(e.g);
  }
  fuse(sled);

  const cables = engines.map(() => {
    const g = new THREE.Group();
    add(g, new THREE.CylinderGeometry(0.09, 0.09, 1, 6), dark);
    root.add(g);
    return fuse(g);
  });
  const body = trackMotion(root.matrixWorld);
  const arcs = (pilot.build.yokes ?? []).map(([a, b]) => {
    const arc = createArc(pilot.color, body);
    root.add(arc.group);
    return { a: engines[a], b: engines[b], arc };
  });

  const link = (o, a, b) => {
    v.subVectors(b, a);
    o.scale.y = v.length();
    o.quaternion.setFromUnitVectors(UP, v.normalize());
    o.position.addVectors(a, b).multiplyScalar(0.5);
  };
  const hot = new THREE.Color(), anchor = new THREE.Vector3(), rear = new THREE.Vector3();
  let sway = 0;

  return {
    root,
    update(c, dt, time) {
      root.visible = c.wreck <= 0;
      sway += (c.steer * 0.9 + (c.psi - c.phi) * 3 - sway) * Math.min(1, dt * 5);
      const power = c.throttle * (c.boosting ? 1.9 : 1) * (c.overheated ? 0.25 : 1);
      engines.forEach((e, i) => {
        const hurt = 1 - (e.side < 0 ? c.hp[0] : e.side > 0 ? c.hp[1] : c.hp[Math.min(i, 1)]) / 100;
        const t = time * (3.1 + i * 0.37) + i * 2;
        const buzz = 0.03 + hurt * 0.22;
        const lever = e.home.x / 4;
        e.g.position.copy(e.home);
        e.g.position.x += Math.sin(t * 1.3) * 0.12;
        e.g.position.y += Math.sin(t) * 0.18 - lever * c.steer * 0.75 + Math.sin(time * 71 + i) * buzz;
        e.g.position.z += lever * c.steer * 0.8 + Math.sin(t * 0.7) * 0.15;
        e.g.rotation.set(Math.sin(time * 53) * buzz * 0.2, -c.steer * 0.12, -c.steer * (e.side ? 0.35 : 0.5));
        if (e.rotor) e.rotor.rotation.z += (e.side || 1) * dt * (6 + c.v * 0.16 + c.throttle * 14);
        const flicker = 0.85 + 0.15 * Math.sin(time * 90 + i * 2) - hurt * 0.4 * (Math.sin(time * 23 + i) > 0.4 ? 1 : 0);
        hot.setHex(c.boosting ? 0x5aa8ff : hurt > 0.6 ? 0xff4a1a : 0xff9a4a);
        for (const { heat, flame, reach } of e.flames) {
          flame.scale.z = Math.max(0.1, (0.8 + power * 3.8) * reach * flicker);
          const u = flame.material.uniforms;
          u.tone.value.copy(hot).multiplyScalar(c.boosting ? 5 : 3);
          u.burn.value = c.boosting ? 1 : c.throttle * 0.35;
          u.time.value = time + i;
          heat.material.color.copy(hot).multiplyScalar(1.5 + power * 4.5);
        }
      });
      sled.position.set(-sway * 1.3, Math.sin(time * 2.2) * 0.12, sledZ);
      sled.rotation.set(0, sway * 0.12, -c.steer * 0.4);
      engines.forEach((e, i) => {
        anchor.set(e.side * 0.6, 0.3, -1.6).add(sled.position);
        rear.copy(e.g.position);
        rear.x -= e.side * e.r * 0.8;
        rear.z += 0.5;
        link(cables[i], anchor, rear);
      });
      for (const { a, b, arc } of arcs) {
        // L'arc part du flanc de chaque réacteur, pas de son axe.
        v.subVectors(b.g.position, a.g.position).normalize();
        anchor.copy(a.g.position).addScaledVector(v, a.r * 0.9);
        rear.copy(b.g.position).addScaledVector(v, -b.r * 0.9);
        arc.update(anchor, rear, dt, power, Math.min(...c.hp) / 100);
      }
    },
  };
}
