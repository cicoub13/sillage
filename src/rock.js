import * as THREE from 'three';
import { hash, smooth, lerp } from './noise.js';

// Texture de détail raccordable : R relief rocheux, V taches, B grain fin.
function detailTexture() {
  const N = 512, data = new Uint8Array(N * N * 4);
  const cell = (x, y, p, s) => hash(((x % p) + p) % p + s * 57, ((y % p) + p) % p + s * 13);
  const noise = (u, v, p, s) => {
    const x = u * p, y = v * p, ix = Math.floor(x), iy = Math.floor(y), fx = smooth(x - ix), fy = smooth(y - iy);
    return lerp(lerp(cell(ix, iy, p, s), cell(ix + 1, iy, p, s), fx), lerp(cell(ix, iy + 1, p, s), cell(ix + 1, iy + 1, p, s), fx), fy);
  };
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / N, v = y / N;
    let ridge = 0, amp = 0.5;
    for (let o = 0; o < 5; o++) {
      ridge += (1 - Math.abs(noise(u, v, 5 << o, o) * 2 - 1)) * amp;
      amp *= 0.52;
    }
    const stain = noise(u, v, 4, 8) * 0.55 + noise(u, v, 11, 9) * 0.3 + noise(u, v, 37, 10) * 0.15;
    const grain = noise(u, v, 128, 11) * 0.5 + hash(x, y) * 0.5;
    data.set([ridge * 255, stain * 255, grain * 255, 255], (y * N + x) * 4);
  }
  const t = new THREE.DataTexture(data, N, N);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

// Projection triplanaire en coordonnées monde : aucun étirement sur les falaises.
export function createRockMaterial() {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.94 });
  const detail = { value: detailTexture() };
  mat.onBeforeCompile = (s) => {
    s.uniforms.detail = detail;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWp; varying vec3 vWn;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        mat4 toWorld = modelMatrix;
        #ifdef USE_INSTANCING
          toWorld = modelMatrix * instanceMatrix;
        #endif
        vWp = (toWorld * vec4(transformed, 1.)).xyz;
        vWn = mat3(toWorld) * objectNormal;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWp; varying vec3 vWn; uniform sampler2D detail;
        vec3 tri(vec3 p, vec3 w){ return texture2D(detail, p.zy).rgb * w.x + texture2D(detail, p.xz).rgb * w.y + texture2D(detail, p.xy).rgb * w.z; }`)
      .replace('#include <map_fragment>', `
        vec3 tw = pow(abs(normalize(vWn)), vec3(4.)); tw /= tw.x + tw.y + tw.z;
        vec3 near = tri(vWp / vec3(17., 11., 17.), tw), wide = tri(vWp / vec3(83., 47., 83.), tw);
        float relief = near.r * .6 + wide.r * 1.5 + near.b * .07;
        diffuseColor.rgb *= (.5 + near.r * .75) * (.6 + wide.g * .85) * (.86 + near.b * .28);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          float fade = 1. - smoothstep(120., 900., length(vViewPosition));
          vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition);
          vec3 r1 = cross(py, normal), r2 = cross(normal, px);
          float det = dot(px, r1);
          vec3 grad = sign(det) * (dFdx(relief) * r1 + dFdy(relief) * r2) * 1.7 * fade;
          normal = normalize(abs(det) * normal - grad);
        }`);
  };
  return mat;
}
