import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { SUN } from './gbuffer.js';

// Ossa, la géante annelée : position et orientation de l'anneau.
const PLANET = new THREE.Vector3(3300, 1650, -2500);
const RING = new THREE.Vector3(0, 0, 1).applyEuler(new THREE.Euler(1.35, 0.35, 0));
const vec3 = (v) => `vec3(${v.toArray().map((x) => x.toFixed(5)).join(',')})`;

// Radiance du ciel dans une direction, sans le disque solaire (porté par la lumière directionnelle).
export const SKY_GLSL = /* glsl */`
  float sh3(vec3 p){ return fract(sin(dot(p, vec3(12.9, 78.2, 37.7))) * 43758.5); }
  float sh2(vec2 p){ return fract(sin(dot(p, vec2(12.9, 78.2))) * 43758.5); }
  float svn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
    return mix(mix(sh2(i), sh2(i + vec2(1,0)), f.x), mix(sh2(i + vec2(0,1)), sh2(i + 1.), f.x), f.y); }
  float clouds(vec2 q){ float c = 0., a = .5; for (int i = 0; i < 5; i++) { c += a * svn(q); q = q * 2.1 + 7.; a *= .5; } return c; }
  vec3 planet(vec3 n, vec3 c){
    const vec3 P = ${vec3(PLANET)}, R = ${vec3(RING)}, L = normalize(vec3(-.8, .2, .5));
    float b = dot(n, P), miss = sqrt(max(dot(P, P) - b * b, 0.)), front = 1e9;
    if (b > 0. && miss < 562.) {
      float t = b - sqrt(max(560. * 560. - miss * miss, 0.)); vec3 s = n * t - P; front = t;
      vec3 N = s / 560.; float l = smoothstep(-.15, .8, dot(N, L));
      float bands = sin(s.y * .035 + svn(s.xy * .02) * .8) * .5 + sin(s.y * .09 + sin(s.x * .01)) * .3;
      vec3 tone = mix(vec3(.20,.50,.52), vec3(.75,.72,.62), bands * .5 + .5);
      tone += vec3(.35,.5,.55) * pow(1. - abs(dot(N, n)), 4.);
      c = mix(c, tone, l * .75 * smoothstep(562., 556., miss));
    }
    float d = dot(n, R);
    if (abs(d) > 1e-4) {
      float t = dot(P, R) / d; float r = length(n * t - P);
      if (t > 0. && t < front) {
        float a = (.35 + .3 * sin(r * .06) * sin(r * .017)) * smoothstep(760., 790., r) * smoothstep(1180., 1140., r);
        c = mix(c, vec3(.95, .78, .66), a * .8);
      }
    }
    return c;
  }
  vec3 skyRadiance(vec3 n){
    float y = max(n.y, 0.);
    vec3 c = mix(vec3(.56,.33,.23), vec3(.25,.23,.31), smoothstep(0., .24, y));
    c = mix(c, vec3(.03,.085,.17), smoothstep(.12, .75, y));
    c += step(.9985, sh3(floor(n * 260.))) * smoothstep(.3, .8, y) * .7;
    c = planet(n, c);
    vec2 q = n.xz / (y + .12) * vec2(1.1, 3.);
    float cl = clouds(q), sun = max(dot(n, SUN), 0.);
    float cover = smoothstep(.5, .85, cl) * smoothstep(.02, .15, y) * (1. - smoothstep(.4, .8, y));
    // Les nuages s'éclairent du côté du soleil et s'ourlent à contre-jour.
    float lit = clamp((cl - clouds(q + SUN.xz * .35)) * 2.5 + .5, 0., 1.);
    vec3 cloud = mix(vec3(.38,.25,.24), vec3(1.0,.66,.46), lit) * (1. + 1.8 * pow(sun, 24.));
    c = mix(c, cloud, cover * .62);
    return c + vec3(1.,.55,.3) * (pow(sun, 6.) * .32 + pow(sun, 90.) * 1.1);
  }`;

// Panorama HDR (équirectangulaire, demi-flottant) puis préfiltrage GGX : éclaire et se reflète partout.
export function bakeEnvironment(renderer) {
  const panorama = new THREE.WebGLRenderTarget(2048, 1024, { type: THREE.HalfFloatType, depthBuffer: false });
  panorama.texture.mapping = THREE.EquirectangularReflectionMapping;
  const quad = new FullScreenQuad(new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: `varying vec2 vUv; const vec3 SUN = ${vec3(SUN)}; ${SKY_GLSL}
      void main(){
        float a = (vUv.x - .5) * 6.2831853, e = (vUv.y - .5) * 3.14159265;
        vec3 n = vec3(cos(a) * cos(e), sin(e), sin(a) * cos(e));
        vec3 c = skyRadiance(n);
        vec3 ground = vec3(.27,.185,.125) * (.8 + .5 * max(dot(normalize(n.xz + 1e-4), normalize(-SUN.xz)), 0.));
        gl_FragColor = vec4(mix(c, ground, smoothstep(.0, -.06, n.y)), 1.);
      }`,
  }));
  renderer.setRenderTarget(panorama);
  quad.render(renderer);
  renderer.setRenderTarget(null);
  const generator = new THREE.PMREMGenerator(renderer);
  const env = generator.fromEquirectangular(panorama.texture).texture;
  generator.dispose();
  panorama.dispose();
  quad.material.dispose();
  quad.dispose();
  return env;
}
