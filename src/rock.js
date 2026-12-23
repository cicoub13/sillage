import * as THREE from 'three';
import { shareUniforms } from './gbuffer.js';

// Roche et sel : projection triplanaire en coordonnées monde, aucun étirement sur les falaises.
// L'attribut « ground » vaut (sol, saumure) ; absent, il vaut zéro et la surface est rocheuse.
export function createRockMaterial(surfaces) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true });
  mat.onBeforeCompile = (s) => {
    shareUniforms(s);
    s.uniforms.rockMap = { value: surfaces.rock.map };
    s.uniforms.saltMap = { value: surfaces.salt.map };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 ground; varying vec2 vGround;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = ground;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <normal_pars_fragment>', `#include <normal_pars_fragment>
        varying vec2 vGround; uniform sampler2D rockMap, saltMap;
        // Ajoute la pente à « slope » (repère monde) et rend relief et tache.
        vec2 tri(vec3 p, vec3 w, float k, inout vec3 slope){
          vec4 a = texture2D(rockMap, p.zy, -.7), b = texture2D(rockMap, p.xz, -.7), c = texture2D(rockMap, p.xy, -.7);
          vec3 n = vec3(0., a.y * 2. - 1., a.x * 2. - 1.) * w.x + vec3(b.x * 2. - 1., 0., b.y * 2. - 1.) * w.y + vec3(c.xy * 2. - 1., 0.) * w.z;
          slope += n * k; return a.ba * w.x + b.ba * w.y + c.ba * w.z; }`)
      .replace('#include <map_fragment>', `
        vec3 slope = vec3(0.); float rough = .9; vec3 rockTone = vec3(1.), saltTone = vec3(1.); float saltRough = .8;
        float ground = smoothstep(.6, 1., vGround.x);
        if (vGround.x < .999) {
          vec3 gn = normalize((vec4(vNormal, 0.) * viewMatrix).xyz), tw = pow(abs(gn), vec3(4.)); tw /= tw.x + tw.y + tw.z;
          vec2 near = tri(vWorld / vec3(17., 11., 17.), tw, .75 * (1. - ground), slope), wide = tri(vWorld / vec3(83., 47., 83.), tw, .7 * (1. - ground), slope);
          rockTone = vec3((.42 + near.x * .8) * (.6 + wide.y * .85) * (.8 + near.y * .4));
          rough = 1. - near.x * .16 - wide.y * .18;
        }
        if (vGround.x > .6) {
          vec4 a = texture2D(saltMap, vWorld.xz / 12., -.7), b = texture2D(saltMap, vWorld.zx / 47., -.7);
          float mask = texture2D(rockMap, vWorld.xz / 210., -.7).a * .7 + texture2D(rockMap, vWorld.xz / 61., -.7).a * .3;
          // Pellicule de saumure : lisse, sombre, presque un miroir en lumière rasante.
          float wet = smoothstep(.5, .6, mask + vGround.y * .12) * vGround.y * (1. - a.a * .5);
          slope += vec3(a.x * 2. - 1., 0., a.y * 2. - 1.) * .9 * ground * (1. - wet * .93);
          slope += vec3(b.y * 2. - 1., 0., b.x * 2. - 1.) * .5 * ground * (1. - wet * .95);
          saltTone = vec3(.78 + a.a * .34) * (.86 + b.a * .24) * (1. - wet * .42);
          saltRough = mix(a.b, .13, wet);
        }
        diffuseColor.rgb *= mix(rockTone, saltTone, ground);
        rough = mix(rough, saltRough, ground);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = rough;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize(normal + (viewMatrix * vec4(slope, 0.)).xyz);');
  };
  mat.customProgramCacheKey = () => 'rock';
  return mat;
}
