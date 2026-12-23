import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { shareUniforms } from './gbuffer.js';

// Matières calculées au démarrage sur la carte graphique, toutes raccordables.
// Chaque texture range : RG pente de la normale, B rugosité (ou relief), A teinte.
const NOISE = /* glsl */`
  float h(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  float vn(vec2 u, float p, float s){ u *= p; vec2 i = floor(u), f = fract(u); f = f * f * f * (f * (f * 6. - 15.) + 10.);
    #define H(o) h(mod(i + o, p) + s * 57.)
    return mix(mix(H(vec2(0)), H(vec2(1,0)), f.x), mix(H(vec2(0,1)), H(vec2(1)), f.x), f.y); }
  float vn2(vec2 u, vec2 p, float s){ u *= p; vec2 i = floor(u), f = fract(u); f = f * f * (3. - 2. * f);
    #define G(o) h(mod(i + o, p) + s * 57.)
    return mix(mix(G(vec2(0)), G(vec2(1,0)), f.x), mix(G(vec2(0,1)), G(vec2(1)), f.x), f.y); }`;

// Chaque fonction rend (hauteur en mètres, canal B, canal A).
const SURFACES = {
  rock: { size: 1024, metres: 17, glsl: `vec3 surface(vec2 u){
    float r = 0., a = .5; for (int o = 0; o < 7; o++) { r += (1. - abs(vn(u, 5. * exp2(float(o)), float(o)) * 2. - 1.)) * a; a *= .5; }
    float stain = vn(u, 4., 8.) * .55 + vn(u, 11., 9.) * .3 + vn(u, 37., 10.) * .15;
    return vec3(r * .95 + vn(u, 256., 11.) * .02, r, stain); }` },
  // Croûte de sel : plaques polygonales aux bords soulevés
  salt: { size: 1024, metres: 12, glsl: `vec3 surface(vec2 u){
    vec2 w = u + (vec2(vn(u, 16., 1.), vn(u, 16., 2.)) - .5) * .05; vec2 q = w * 9., i = floor(q); float a = 9., b = 9.;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 c = i + vec2(x, y); vec2 k = mod(c, 9.);
      float d = length(c + .5 + (vec2(h(k), h(k + 71.)) - .5) * .8 - q); if (d < a) { b = a; a = d; } else b = min(b, d); }
    float ridge = 1. - smoothstep(.0, .17, b - a);
    float g = vn(u, 60., 3.) * .5 + vn(u, 128., 4.) * .3 + vn(u, 300., 5.) * .2;
    return vec3(ridge * (.035 + .03 * g) + g * .02, .62 + .3 * g - ridge * .1, ridge * .5 + g * .5); }` },
  // Tôle peinte : joints, rivets, éclats. A < .5 crasse, A > .5 métal à nu
  hull: { size: 1024, metres: 4, glsl: `
    float seam(vec2 u, vec2 n){ vec2 f = abs(fract(u * n) - .5); vec2 d = (.5 - f) / n; return min(d.x, d.y); }
    vec3 surface(vec2 u){
      float s = min(seam(u, vec2(4.)), seam(u + vec2(.03, .11), vec2(2., 8.))); float groove = 1. - smoothstep(.0012, .004, s);
      float tone = h(floor(fract(u) * 4.) + 3.);
      vec2 r = fract(u * 32.) - .5; vec2 cell = floor(fract(u) * 32.); vec2 edge = min(mod(cell, 8.), 7. - mod(cell, 8.));
      float rivet = min(edge.x, edge.y) < .5 ? 1. - smoothstep(.14, .2, length(r)) : 0.;
      float n = vn(u, 24., 1.) * .5 + vn(u, 70., 2.) * .3 + vn(u, 190., 3.) * .2;
      float near = 1. - smoothstep(.0, .035, s);
      float wear = smoothstep(.8, .86, n + near * .2); wear = max(wear, smoothstep(.93, .97, vn2(u, vec2(170., 9.), 4.)) * .8 * step(.5, vn(u, 7., 9.)));
      float soot = smoothstep(.45, .9, vn2(u, vec2(60., 5.), 5.) * .6 + vn(u, 9., 6.) * .5);
      float dirt = clamp(groove * .9 + soot * .5 + near * .15 + tone * .12, 0., 1.);
      return vec3((-groove * .012 + rivet * .008 - wear * .002) + n * .0012, mix(.3 + n * .22 + dirt * .3, .42 + n * .2, wear),
        wear > .02 ? .5 + wear * .5 : .5 - dirt * .5); }` },
  // Métal brossé, patiné
  bare: { size: 512, metres: 2, glsl: `vec3 surface(vec2 u){
    float b = vn2(u, vec2(6., 240.), 1.) * .6 + vn2(u, vec2(14., 500.), 2.) * .4;
    float p = vn(u, 6., 3.) * .5 + vn(u, 17., 4.) * .3 + vn(u, 50., 5.) * .2;
    return vec3(b * .0016 + p * .004, .28 + b * .22 + p * .4, .5 - smoothstep(.4, .75, p) * .35); }` },
  // Toile tissée des auvents et des vêtements
  cloth: { size: 512, metres: 1, glsl: `vec3 surface(vec2 u){
    vec2 q = u * 48.; float over = mod(floor(q.x) + floor(q.y), 2.); vec2 f = abs(fract(q) - .5);
    float thread = over > .5 ? 1. - f.x * f.x * 3. : 1. - f.y * f.y * 3.;
    float fold = vn(u, 5., 1.) * .6 + vn(u, 13., 2.) * .4;
    return vec3(thread * .004 + fold * .03, .8 + fold * .18, .5 - fold * .22); }` },
};

export function bakeSurfaces(renderer) {
  const out = {};
  const quad = new FullScreenQuad();
  for (const [name, { size, metres, glsl }] of Object.entries(SURFACES)) {
    const target = new THREE.WebGLRenderTarget(size, size, {
      depthBuffer: false, generateMipmaps: true, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
      minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, anisotropy: 8,
    });
    quad.material = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
      fragmentShader: `varying vec2 vUv; ${NOISE} ${glsl}
        void main(){ const float e = 1. / ${size}.; vec3 s = surface(vUv);
          vec2 slope = vec2(surface(vUv + vec2(e, 0.)).x - s.x, surface(vUv + vec2(0., e)).x - s.x) / (e * ${metres}.);
          vec3 n = normalize(vec3(-slope, 1.)); gl_FragColor = vec4(n.xy * .5 + .5, s.yz); }`,
    });
    renderer.setRenderTarget(target);
    quad.render(renderer);
    quad.material.dispose();
    out[name] = { map: target.texture, metres };
  }
  quad.dispose();
  renderer.setRenderTarget(null);
  return out;
}

// Applique une matière à un MeshStandardMaterial.
//   uv      : suit le dépliage de l'objet (pièces mobiles)
//   monde   : projection triplanaire, échelle constante (décor)
// La peinture laisse voir le métal là où elle est écaillée.
export function applySurface(mat, surface, { world = false, scale = 1, relief = 1, painted = false } = {}) {
  mat.onBeforeCompile = (s) => {
    shareUniforms(s);
    s.uniforms.surf = { value: surface.map };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vSurf; attribute vec2 pbr; varying vec2 vPbr;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvSurf = uv; vPbr = pbr;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <normal_pars_fragment>', '#include <normal_pars_fragment>\nuniform sampler2D surf; varying vec2 vSurf; varying vec2 vPbr;')
      .replace('#include <map_fragment>', world ? `
        vec3 gn = normalize((vec4(vNormal, 0.) * viewMatrix).xyz), tw = pow(abs(gn), vec3(4.)); tw /= tw.x + tw.y + tw.z;
        vec3 sp = vWorld / ${(surface.metres * scale).toFixed(3)};
        vec4 sx = texture2D(surf, sp.zy, -.7), sy = texture2D(surf, sp.xz, -.7), sz = texture2D(surf, sp.xy, -.7);
        vec4 sf = sx * tw.x + sy * tw.y + sz * tw.z;` : 'vec4 sf = texture2D(surf, vSurf, -.7);')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float dirt = clamp(1. - sf.a * 2., 0., 1.), bareMetal = ${painted ? 'clamp(sf.a * 2. - 1., 0., 1.)' : '0.'};
        diffuseColor.rgb *= 1. - dirt * .8;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.5, .48, .46), bareMetal);`)
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = clamp(${mat.vertexColors ? 'vPbr.x' : 'roughness'} * sf.b * 2., .06, 1.);`)
      .replace('#include <metalnessmap_fragment>', `float metalnessFactor = max(${mat.vertexColors ? 'vPbr.y' : 'metalness'} * (1. - dirt * .6), bareMetal * .95);`)
      .replace('#include <normal_fragment_maps>', world ? `
        { vec3 N = (vec4(normal, 0.) * viewMatrix).xyz; vec2 a = sx.xy * 2. - 1., b = sy.xy * 2. - 1., c = sz.xy * 2. - 1.;
          N += (vec3(0., a.y, a.x) * tw.x + vec3(b.x, 0., b.y) * tw.y + vec3(c, 0.) * tw.z) * ${relief.toFixed(2)};
          normal = normalize((viewMatrix * vec4(N, 0.)).xyz); }` : `
        { vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition); vec2 ux = dFdx(vSurf), uy = dFdy(vSurf);
          vec3 cx = cross(py, normal), cy = cross(normal, px);
          vec3 T = cx * ux.x + cy * uy.x, B = cx * ux.y + cy * uy.y; float m = max(dot(T, T), dot(B, B));
          vec2 t = (sf.xy * 2. - 1.) * ${relief.toFixed(2)};
          if (m > 0.) normal = normalize(normal + (T * t.x + B * t.y) * inversesqrt(m)); }`);
  };
  mat.customProgramCacheKey = () => `surface-${world}-${scale}-${relief}-${painted}-${surface.metres}`;
  return mat;
}
