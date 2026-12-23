import * as THREE from 'three';

// Uniformes communs à tous les matériaux ; remplis par world.js et pipeline.js.
export const shared = {
  farShadowMap: { value: null }, farShadowMatrix: { value: new THREE.Matrix4() }, // ombres du décor entier, calculées une fois
  skyMap: { value: null }, // altitude du sol, sommet des parois, ciel visible au sol, tunnel
  lampMap: { value: null }, // éclairement des balises et anneaux
  sceneDepth: { value: null }, resolution: { value: new THREE.Vector2(1, 1) }, // distance de la scène, pour adoucir les particules
};
export const EXTENT = 3700; // côté du carré couvert par skyMap et lampMap, en mètres
export const SUN = new THREE.Vector3(-0.72, 0.34, 0.6).normalize();
export const SUN_COLOR = new THREE.Color(0xffd0a0).multiplyScalar(5.2);
const vec3 = (v) => `vec3(${v.toArray().map((x) => x.toFixed(5)).join(',')})`;

export const WORLD_GLSL = /* glsl */`
  uniform highp sampler2DShadow farShadowMap; uniform mat4 farShadowMatrix;
  uniform sampler2D skyMap, lampMap;
  const vec3 SUN = ${vec3(SUN)}; const vec3 SUN_COLOR = ${vec3(SUN_COLOR)};
  // Lumière renvoyée par la roche là où le ciel est masqué.
  const vec3 BOUNCE = vec3(.12, .094, .082);
  // x : part de ciel visible, y : enfoncement dans le tunnel, z : hauteur au-dessus du sol
  vec3 enclosure(vec3 p){
    vec4 m = texture2D(skyMap, p.xz / ${EXTENT}. + .5);
    float up = p.y - m.r;
    float t = clamp(up / max(m.g - m.r, 4.), 0., 1.);
    float inside = m.a * (1. - smoothstep(27., 34., up));
    return vec3(mix(m.b, 1., pow(t, 1.4)) * (1. - inside), inside, max(up, 0.));
  }
  vec3 lampLight(vec3 p, vec3 e){ return texture2D(lampMap, p.xz / ${EXTENT}. + .5).rgb * exp(-e.z / mix(7., 60., e.y)); }
  float farShadow(vec3 p){
    vec3 c = (farShadowMatrix * vec4(p, 1.)).xyz;
    if (any(lessThan(c, vec3(0.))) || any(greaterThan(c, vec3(1.)))) return 1.;
    vec2 t = .6 / vec2(textureSize(farShadowMap, 0));
    return (texture(farShadowMap, c + vec3(t.x, t.y * .4, 0.)) + texture(farShadowMap, c + vec3(-t.x * .4, t.y, 0.))
      + texture(farShadowMap, c + vec3(-t.x, -t.y * .4, 0.)) + texture(farShadowMap, c + vec3(t.x * .4, -t.y, 0.))) * .25;
  }
  // Épaisseur optique d'une brume qui s'éclaircit avec l'altitude.
  float haze(vec3 from, vec3 to){
    float d = distance(from, to), dy = (to.y - from.y) / 190.;
    float k = abs(dy) < 1e-3 ? 1. : (1. - exp(-dy)) / dy;
    float edge = d / 3000.; edge *= edge;
    return d * .00055 * exp(-(from.y + 40.) / 190.) * k + edge * edge * 2.5;
  }`;

export const OCT_GLSL = /* glsl */`
  vec2 octEncode(vec3 n){ n /= abs(n.x) + abs(n.y) + abs(n.z);
    return n.z >= 0. ? n.xy : (1. - abs(n.yx)) * vec2(n.x >= 0. ? 1. : -1., n.y >= 0. ? 1. : -1.); }
  vec3 octDecode(vec2 e){ vec3 n = vec3(e, 1. - abs(e.x) - abs(e.y)); float t = max(-n.z, 0.);
    n.x += n.x >= 0. ? -t : t; n.y += n.y >= 0. ? -t : t; return normalize(n); }`;

// Les matériaux intégrés de Three.js écrivent tous dans le même G-buffer :
//   0  lumière hors reflets,  a : part ambiante
//   1  normale (vue), rugosité, numéro de pièce mobile
//   2  √poids des reflets,    a : part du soleil
const C = THREE.ShaderChunk;
C.fog_pars_vertex = 'attribute float part; varying float vPart; varying vec3 vWorld;';
C.fog_vertex = `vPart = part;
  { vec4 w = vec4(transformed, 1.);
    #ifdef USE_INSTANCING
      w = instanceMatrix * w;
    #endif
    vWorld = (modelMatrix * w).xyz; }`;
C.fog_pars_fragment = `varying float vPart; varying vec3 vWorld;
  #ifdef OPAQUE
    layout(location = 1) out highp vec4 gNormal; layout(location = 2) out highp vec4 gSpecular;
  #endif
  ${WORLD_GLSL} ${OCT_GLSL}`;
C.fog_fragment = `
  #ifdef OPAQUE
    #ifdef STANDARD
      float lum = max(dot(gl_FragColor.rgb, vec3(.3333)), 1e-4);
      gl_FragColor.a = clamp(dot(reflectedLight.indirectDiffuse, vec3(.3333)) / lum, 0., 1.);
      gNormal = vec4(octEncode(normal), material.roughness, vPart);
      gSpecular = vec4(sqrt(clamp(material.specularColorBlended * material.dfg.x + material.specularF90 * material.dfg.y, 0., 1.)),
        clamp(dot(reflectedLight.directDiffuse + reflectedLight.directSpecular, vec3(.3333)) / lum, 0., 1.));
    #else
      gl_FragColor.a = 0.; gNormal = vec4(0., 0., 1., vPart); gSpecular = vec4(0.);
    #endif
  #else
    gl_FragColor.rgb *= exp(-haze(cameraPosition, vWorld));
  #endif`;
// Au-delà de la carte d'ombre rapprochée, celle du décor prend le relais.
C.lights_fragment_begin = C.lights_fragment_begin.replace(/(directLight\.color \*= [^;]*vDirectionalShadowCoord\[ i \] \) : 1\.0;)/, `
  { vec3 nc = abs(vDirectionalShadowCoord[ i ].xyz * 2. - 1.);
    float cover = 1. - smoothstep(.85, 1., max(nc.x, nc.y));
    if (cover > 0.) { $1 }
    if (cover < 1.) directLight.color *= mix(farShadow(vWorld), 1., cover); }`);
// Les reflets sont ajoutés plus tard, en espace écran ; l'ambiance tient compte du relief alentour.
C.lights_fragment_maps += `
  #ifdef STANDARD
    { vec3 e = enclosure(vWorld);
      irradiance = irradiance * e.x + BOUNCE * PI * (1. - e.x) * (1. - e.y * .75) + lampLight(vWorld, e) * PI;
      #ifdef OPAQUE
        radiance = vec3(0.);
      #else
        radiance *= max(e.x, .15);
      #endif
    }
  #endif`;
export const shareUniforms = (shader) => Object.assign(shader.uniforms, shared);
THREE.Material.prototype.onBeforeCompile = shareUniforms;

// Pièces mobiles : la vélocité d'un pixel vient du déplacement de sa pièce depuis l'image précédente.
const ROWS = 512;
const moving = [null]; // 0 : décor immobile
const table = new Float32Array(ROWS * 16);
for (let i = 0; i < ROWS; i++) new THREE.Matrix4().toArray(table, i * 16);
export const motionTexture = new THREE.DataTexture(table, 4, ROWS, THREE.RGBAFormat, THREE.FloatType);
motionTexture.needsUpdate = true;

export function trackMotion(matrix) {
  if (moving.length >= ROWS) throw new Error('Table de mouvement pleine');
  moving.push({ matrix, before: new THREE.Matrix4(), seen: false });
  return moving.length - 1;
}
export function tagPart(geometry, id) {
  geometry.setAttribute('part', new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count).fill(id), 1));
  return geometry;
}
const delta = new THREE.Matrix4();
export function updateMotion() {
  for (let i = 1; i < moving.length; i++) {
    const m = moving[i], a = m.before.elements, b = m.matrix.elements;
    const jump = Math.abs(a[12] - b[12]) + Math.abs(a[13] - b[13]) + Math.abs(a[14] - b[14]);
    if (!m.seen || jump > 45 || Math.abs(m.matrix.determinant()) < 1e-7) delta.identity(); // réapparition
    else delta.copy(m.matrix).invert().premultiply(m.before);
    delta.toArray(table, i * 16);
    m.before.copy(m.matrix);
    m.seen = true;
  }
  motionTexture.needsUpdate = true;
}
