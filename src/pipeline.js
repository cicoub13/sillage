import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { shared, WORLD_GLSL, OCT_GLSL, SUN, motionTexture, updateMotion } from './gbuffer.js';
import { SKY_GLSL } from './sky.js';

// Une image : G-buffer → vélocité → occlusion, ombres de contact, rayons → reflets → composition et brume
//             → transparents → anticrénelage temporel → flou de mouvement → halo → exposition → rendu final.
export const FLAMES = 2; // calque des jets : transparents, mais ils portent la vélocité de leur engin
const TRANSPARENT = 1;
const HALTON = Array.from({ length: 16 }, (_, i) => [2, 3].map((b) => {
  let f = 1, r = 0;
  for (let n = i + 1; n > 0; n = Math.floor(n / b)) { f /= b; r += f * (n % b); }
  return r - 0.5;
}));

const VERTEX = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';

// Reconstruction de position à partir de la profondeur
const VIEW_GLSL = /* glsl */`
  varying vec2 vUv;
  uniform highp sampler2D tDepth;
  uniform mat4 P, invV, V, VP, prevVP; uniform vec3 eye; uniform vec2 res, outRes, jitter; uniform float frame;
  float viewZ(float d){ return -P[3][2] / (d * 2. - 1. + P[2][2]); }
  vec3 viewPos(vec2 uv, float d){ float z = viewZ(d); return vec3(-z * ((uv * 2. - 1.) + vec2(P[2][0], P[2][1])) / vec2(P[0][0], P[1][1]), z); }
  vec2 toUv(vec3 v){ return (vec2(P[0][0], P[1][1]) * v.xy / -v.z - vec2(P[2][0], P[2][1])) * .5 + .5; }
  float ign(vec2 p){ return fract(52.9829189 * fract(dot(p + 5.588238 * mod(frame, 64.), vec2(.06711056, .00583715)))); }`;

const MOTION_GLSL = /* glsl */`
  uniform highp sampler2D motion;
  vec2 velocityOf(vec3 world, float part){
    int i = int(part + .5);
    vec3 before = world;
    if (i > 0) before = (mat4(texelFetch(motion, ivec2(0, i), 0), texelFetch(motion, ivec2(1, i), 0), texelFetch(motion, ivec2(2, i), 0), texelFetch(motion, ivec2(3, i), 0)) * vec4(world, 1.)).xyz;
    vec4 a = VP * vec4(world, 1.), b = prevVP * vec4(before, 1.);
    return b.w <= 0. ? vec2(0.) : (a.xy / a.w - b.xy / b.w) * .5;
  }`;

// RG : déplacement à l'écran depuis l'image précédente, B : distance
const VELOCITY = `${VIEW_GLSL} ${MOTION_GLSL} uniform sampler2D tNormal;
  void main(){
    float d = texture2D(tDepth, vUv).r;
    vec3 world = (invV * vec4(viewPos(vUv, d), 1.)).xyz;
    gl_FragColor = vec4(velocityOf(world, d < 1. ? texture2D(tNormal, vUv).a : 0.), -viewZ(d), 1.);
  }`;

// Demi-résolution. R : occlusion (GTAO), G : ombre de contact, B : soleil dans la brume, A : distance
const OCCLUSION = `${VIEW_GLSL} ${WORLD_GLSL} ${OCT_GLSL} uniform sampler2D tNormal; uniform vec3 sunV;
  const float RADIUS = 3.2;
  float occlusion(vec3 p, vec3 n, float n1, float n2){
    vec3 v = normalize(-p); float reach = min(RADIUS * P[1][1] * .5 / -p.z, .22); vec2 aspect = vec2(res.y / res.x, 1.);
    if (reach * res.y < 2.) return 1.;
    float sum = 0.;
    for (int s = 0; s < 2; s++) {
      float phi = (float(s) + n1) * 1.5707963; vec2 o = vec2(cos(phi), sin(phi));
      vec3 dir = vec3(o, 0.), ortho = dir - dot(dir, v) * v, axis = normalize(cross(dir, v));
      vec3 pn = n - axis * dot(n, axis); float len = max(length(pn), 1e-4);
      float g = sign(dot(ortho, pn)) * acos(clamp(dot(pn, v) / len, 0., 1.));
      float low0 = cos(g + 1.5707963), low1 = cos(g - 1.5707963), h0 = low0, h1 = low1;
      for (int i = 0; i < 4; i++) {
        float t = (float(i) + n2) / 4.; vec2 off = o * aspect * reach * (t * t + 2. / (reach * res.y) * .5);
        vec2 ua = vUv + off, ub = vUv - off;
        vec3 da = viewPos(ua, texture2D(tDepth, ua).r) - p, db = viewPos(ub, texture2D(tDepth, ub).r) - p;
        float la = length(da), lb = length(db);
        h0 = max(h0, mix(low0, dot(da, v) / la, clamp(2. - 2. * la / RADIUS, 0., 1.)));
        h1 = max(h1, mix(low1, dot(db, v) / lb, clamp(2. - 2. * lb / RADIUS, 0., 1.)));
      }
      float a0 = -acos(clamp(h1, -1., 1.)), a1 = acos(clamp(h0, -1., 1.)), cn = cos(g), sn = sin(g);
      sum += len * ((cn + 2. * a0 * sn - cos(2. * a0 - g)) + (cn + 2. * a1 * sn - cos(2. * a1 - g))) * .25;
    }
    return clamp(sum * .5, .03, 1.);
  }
  float contact(vec3 p, vec3 n, float j){
    if (dot(n, sunV) <= 0. || p.z < -160.) return 1.;
    float reach = 1.4 + .012 * -p.z; vec3 a = p + n * (.02 + .0016 * -p.z);
    for (int i = 0; i < 10; i++) {
      float t = (float(i) + j) / 10.; vec3 q = a + sunV * reach * t * t; vec2 uv = toUv(q);
      if (any(lessThan(uv, vec2(0.))) || any(greaterThan(uv, vec2(1.)))) break;
      float behind = viewZ(texture2D(tDepth, uv).r) - q.z;
      if (behind > .015 + .0012 * -p.z && behind < .7) return mix(0., 1., smoothstep(100., 160., -p.z));
    }
    return 1.;
  }
  void main(){
    float d = texture2D(tDepth, vUv).r; vec3 p = viewPos(vUv, d);
    float n1 = ign(gl_FragCoord.xy), n2 = ign(gl_FragCoord.yx + 37.);
    vec3 far = (invV * vec4(p, 1.)).xyz - eye; float len = min(length(far), 700.); vec3 dir = normalize(far);
    float shafts = 0.;
    for (int i = 0; i < 8; i++) { float t = (float(i) + n1) / 8.; shafts += farShadow(eye + dir * len * t * t) * t; }
    shafts /= 4.;
    if (d >= 1.) { gl_FragColor = vec4(1., 1., shafts, 7000.); return; }
    vec4 g = texture2D(tNormal, vUv);
    vec3 n = octDecode(g.xy);
    bool lit = g.x != 0. || g.y != 0.; // les surfaces lumineuses n'ont pas de normale
    gl_FragColor = vec4(lit ? occlusion(p, n, n1, n2) : 1., lit ? contact(p, n, n2) : 1., shafts, -p.z);
  }`;

// Demi-résolution : le rayon réfléchi parcourt l'image, la couleur vient de l'image précédente.
const REFLECTION = `${VIEW_GLSL} ${OCT_GLSL} uniform sampler2D tNormal, tSpecular, tVelocity, tHistory; uniform float fresh;
  void main(){
    gl_FragColor = vec4(0.);
    float d = texture2D(tDepth, vUv).r; if (d >= 1. || fresh > .5) return;
    vec4 g = texture2D(tNormal, vUv); vec3 w = texture2D(tSpecular, vUv).rgb;
    if (g.z > .55 || max(w.r, max(w.g, w.b)) < .17) return;
    vec3 p = viewPos(vUv, d), n = octDecode(g.xy), v = normalize(p);
    float n1 = ign(gl_FragCoord.xy), n2 = ign(gl_FragCoord.yx + 71.);
    vec3 r = reflect(v, n); float a = g.z * g.z;
    vec3 t = normalize(cross(r, abs(r.y) < .9 ? vec3(0., 1., 0.) : vec3(1., 0., 0.))), b = cross(r, t);
    r = normalize(r + (t * cos(n1 * 6.283) + b * sin(n1 * 6.283)) * sqrt(n2) * a * .7);
    if (dot(r, n) <= 0.) return;
    vec3 from = p + n * (.03 + .002 * -p.z);
    float reach = min(90., 12. + -p.z * 1.5); if (r.z > 0.) reach = min(reach, (-from.z - .6) / r.z);
    vec3 to = from + r * reach;
    // Pas réguliers à l'écran : interpolation de position / z
    vec2 ua = toUv(from), ub = toUv(to); float ka = 1. / from.z, kb = 1. / to.z;
    float before = 0., hit = -1.;
    for (int i = 1; i <= 22; i++) {
      float s = (float(i) - 1. + n2) / 22.; s *= s;
      vec2 uv = mix(ua, ub, s); if (any(lessThan(uv, vec2(0.))) || any(greaterThan(uv, vec2(1.)))) break;
      float z = 1. / mix(ka, kb, s), behind = viewZ(texture2D(tDepth, uv).r) - z;
      if (behind > 0.) { if (behind < 1. + abs(z - 1. / mix(ka, kb, before)) * 1.5) hit = s; break; }
      before = s;
    }
    if (hit < 0.) return;
    float lo = before, hi = hit;
    for (int i = 0; i < 5; i++) { float m = (lo + hi) * .5; if (viewZ(texture2D(tDepth, mix(ua, ub, m)).r) > 1. / mix(ka, kb, m)) hi = m; else lo = m; }
    vec2 uv = mix(ua, ub, hi); if (texture2D(tDepth, uv).r >= 1.) return;
    vec2 e = smoothstep(vec2(0.), vec2(.1), uv) * smoothstep(vec2(0.), vec2(.1), 1. - uv);
    vec3 c = texture2D(tHistory, uv - texture2D(tVelocity, uv).xy).rgb;
    c /= max(1., max(c.r, max(c.g, c.b)) / 12.);
    gl_FragColor = vec4(c, 1.) * e.x * e.y * smoothstep(.55, .38, g.z);
  }`;

const COMPOSE = `${VIEW_GLSL} ${WORLD_GLSL} ${OCT_GLSL} ${SKY_GLSL}
  uniform sampler2D tColor, tNormal, tSpecular, tOcclusion, tReflection; uniform samplerCube env; uniform float envLod;
  float lodOf(float r){ return envLod * r * (2. - r); }
  void main(){
    float d = texture2D(tDepth, vUv).r;
    vec3 p = viewPos(vUv, d), world = (invV * vec4(p, 1.)).xyz, dir = normalize(world - eye);
    // Remontée en pleine résolution, pondérée par la distance
    vec2 half_ = vec2(textureSize(tOcclusion, 0)), q = vUv * half_ - .5, f = fract(q); ivec2 base = ivec2(floor(q)), top = ivec2(half_) - 1;
    vec4 occ = vec4(0.), ref = vec4(0.); float total = 0.;
    for (int y = 0; y < 2; y++) for (int x = 0; x < 2; x++) {
      ivec2 k = clamp(base + ivec2(x, y), ivec2(0), top); vec4 o = texelFetch(tOcclusion, k, 0);
      float w = (x == 0 ? 1. - f.x : f.x) * (y == 0 ? 1. - f.y : f.y) + .02;
      w /= .02 + abs(o.a + p.z) / max(-p.z, 1.); occ += o * w; ref += texelFetch(tReflection, k, 0) * w; total += w;
    }
    occ /= total; ref /= total;
    float phase = .1 + 1.15 * pow(max(dot(dir, SUN), 0.) * .5 + .5, 9.);
    if (d >= 1.) {
      float s = dot(dir, SUN);
      vec3 sky = skyRadiance(dir) + vec3(60., 42., 26.) * smoothstep(.99955, .99975, s);
      gl_FragColor = vec4(sky, 1.); return;
    }
    vec4 g = texture2D(tNormal, vUv), sp = texture2D(tSpecular, vUv), c = texture2D(tColor, vUv);
    vec3 e = enclosure(world), color = c.rgb;
    color *= 1. - c.a * (1. - occ.r);
    color *= 1. - sp.a * (1. - occ.g);
    if (sp.r + sp.g + sp.b > 0.) {
      vec3 n = octDecode(g.xy), v = normalize(p), r = normalize(mix(reflect(v, n), n, pow(g.z, 4.)));
      vec3 rw = normalize((invV * vec4(r, 0.)).xyz);
      vec3 far = textureLod(env, rw, lodOf(g.z)).rgb;
      vec3 around = BOUNCE * (1. - e.y * .9) + lampLight(world, e);
      // Dans une gorge, seul un reflet tourné vers le haut atteint le ciel.
      far = mix(around, far, smoothstep(0., 1., clamp(e.x * 1.6 + (rw.y - .5) * (1. - e.x) * (1. - e.y), 0., 1.)));
      float nv = max(dot(n, -v), 0.);
      far *= clamp(pow(nv + occ.r, exp2(-16. * g.z - 1.)) - 1. + occ.r, 0., 1.);
      color += sp.rgb * sp.rgb * (far * (1. - ref.a) + ref.rgb);
    }
    float through = exp(-haze(eye, world));
    vec3 he = enclosure(eye);
    vec3 air = textureLod(env, normalize(vec3(dir.x, max(dir.y, 0.) + .06, dir.z)), envLod * .55).rgb;
    air = air * mix(.12, 1., (he.x + e.x) * .5) + SUN_COLOR * phase * occ.b * .07;
    color = mix(air, color, through);
    gl_FragColor = vec4(max(color, 0.), 1.);
  }`;

const YCOCG = `
  vec3 fold(vec3 c){ c = c / (1. + max(c.r, max(c.g, c.b))); return vec3(dot(c, vec3(.25,.5,.25)), dot(c, vec3(.5,0.,-.5)), dot(c, vec3(-.25,.5,-.25))); }
  vec3 unfold(vec3 c){ c = max(vec3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z), 0.); return c / max(1. - max(c.r, max(c.g, c.b)), 1e-3); }`;

const TEMPORAL = `${VIEW_GLSL} ${YCOCG} uniform sampler2D tColor, tVelocity, tHistory; uniform float fresh;
  // Catmull-Rom en cinq lectures : l'historique reste net.
  vec3 history(vec2 uv){
    vec2 s = uv * outRes, c = floor(s - .5) + .5, f = s - c;
    vec2 w0 = f * (-.5 + f * (1. - .5 * f)), w1 = 1. + f * f * (-2.5 + 1.5 * f), w2 = f * (.5 + f * (2. - 1.5 * f)), w3 = f * f * (-.5 + .5 * f), w12 = w1 + w2;
    vec2 t0 = (c - 1.) / outRes, t3 = (c + 2.) / outRes, t12 = (c + w2 / w12) / outRes;
    vec4 r = vec4(texture2D(tHistory, vec2(t12.x, t0.y)).rgb, 1.) * w12.x * w0.y + vec4(texture2D(tHistory, vec2(t0.x, t12.y)).rgb, 1.) * w0.x * w12.y
      + vec4(texture2D(tHistory, t12).rgb, 1.) * w12.x * w12.y + vec4(texture2D(tHistory, vec2(t3.x, t12.y)).rgb, 1.) * w3.x * w12.y
      + vec4(texture2D(tHistory, vec2(t12.x, t3.y)).rgb, 1.) * w12.x * w3.y;
    return max(r.rgb / r.a, 0.);
  }
  // L'image interne est plus petite que l'écran : décalée d'une fraction de pixel à chaque image,
  // elle est accumulée en pleine définition.
  void main(){
    vec2 q = vUv * res - jitter; ivec2 at = ivec2(floor(q)), top = ivec2(res) - 1; vec2 vel = vec2(0.); float closest = 1e9;
    vec3 m1 = vec3(0.), m2 = vec3(0.), now = vec3(0.); float sum = 0., best = 0.;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      ivec2 k = clamp(at + ivec2(x, y), ivec2(0), top); vec3 c = fold(texelFetch(tColor, k, 0).rgb); m1 += c; m2 += c * c;
      vec2 o = vec2(at + ivec2(x, y)) + .5 - q; float w = exp(-2.6 * dot(o, o)); now += c * w; sum += w; best = max(best, w);
      if ((x + y & 1) == 0) { vec3 v = texelFetch(tVelocity, k, 0).xyz; if (v.z < closest) { closest = v.z; vel = v.xy; } }
    }
    now /= sum;
    vec2 uv = vUv - vel;
    if (fresh > .5 || any(lessThan(uv, vec2(0.))) || any(greaterThan(uv, vec2(1.)))) { gl_FragColor = vec4(unfold(now), 1.); return; }
    m1 /= 9.; vec3 dev = sqrt(max(m2 / 9. - m1 * m1, 0.)) * 1.2;
    vec3 old = fold(history(uv)), delta = old - m1, k = abs(delta) / max(dev, 1e-5); float over = max(k.x, max(k.y, k.z));
    if (over > 1.) old = m1 + delta / over;
    float speed = length(vel * outRes);
    gl_FragColor = vec4(unfold(mix(old, now, mix(.11, .22, clamp(speed / 30., 0., 1.)) * mix(.35, 1., best))), 1.);
  }`;

// Flou de mouvement par tuiles (McGuire) : vélocité dominante par tuile, puis par voisinage.
const TILE = 40; // tuiles sur la hauteur ; borne aussi la longueur du flou
const TILE_MAX = `varying vec2 vUv; uniform sampler2D tVelocity; uniform vec2 outRes, tiles; uniform float shutter;
  void main(){ vec2 best = vec2(0.); float l = -1.;
    for (int y = 0; y < 6; y++) for (int x = 0; x < 6; x++) {
      vec2 v = texture2D(tVelocity, vUv + (vec2(x, y) - 2.5) / 6. / tiles).xy * outRes * shutter; float d = dot(v, v); if (d > l) { l = d; best = v; } }
    float cap = outRes.y / ${TILE}.; float len = sqrt(l); gl_FragColor = vec4(best * min(1., cap / max(len, 1e-3)), 0., 1.); }`;
const NEIGHBOR_MAX = `varying vec2 vUv; uniform sampler2D tTiles;
  void main(){ ivec2 at = ivec2(gl_FragCoord.xy), top = textureSize(tTiles, 0) - 1; vec2 best = vec2(0.); float l = -1.;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 v = texelFetch(tTiles, clamp(at + ivec2(x, y), ivec2(0), top), 0).xy; float d = dot(v, v); if (d > l) { l = d; best = v; } }
    gl_FragColor = vec4(best, 0., 1.); }`;
const MOTION_BLUR = `${VIEW_GLSL} uniform sampler2D tColor, tVelocity, tTiles; uniform vec2 tiles; uniform float shutter;
  // Longueur du déplacement (bornée) et distance
  vec2 own(vec2 uv){ vec3 v = texture2D(tVelocity, uv).xyz; return vec2(clamp(length(v.xy * outRes) * shutter, .5, outRes.y / ${TILE}.), v.z); }
  void main(){
    vec3 c = texture2D(tColor, vUv).rgb; float j = ign(gl_FragCoord.xy) - .5;
    vec2 v = texture2D(tTiles, vUv + (vec2(j, ign(gl_FragCoord.yx + 13.) - .5)) * .5 / tiles).xy;
    float len = length(v); if (len < 1.) { gl_FragColor = vec4(c, 1.); return; }
    vec2 here = own(vUv); float z0 = here.y, l0 = here.x, sum = 1. / l0; vec3 acc = c * sum;
    for (int i = 0; i < 8; i++) {
      float t = (float(i) + .5 + j) / 8. * 2. - 1.; vec2 uv = vUv + v * t / outRes; float dist = abs(t) * len;
      vec2 there = own(uv); float z = there.y, l = there.x, soft = .04 * min(z, z0) + .1;
      float front = clamp(1. - (z - z0) / soft, 0., 1.), back = clamp(1. - (z0 - z) / soft, 0., 1.);
      float w = front * clamp(1. - dist / l, 0., 1.) + back * clamp(1. - dist / l0, 0., 1.)
        + (1. - smoothstep(.95 * l, 1.05 * l, dist)) * (1. - smoothstep(.95 * l0, 1.05 * l0, dist)) * 2.;
      acc += texture2D(tColor, uv).rgb * w; sum += w;
    }
    gl_FragColor = vec4(acc / sum, 1.);
  }`;

const DOWN = `varying vec2 vUv; uniform sampler2D tColor; uniform float first;
  void main(){ vec2 t = 1. / vec2(textureSize(tColor, 0));
    #define S(x, y) texture2D(tColor, vUv + vec2(x, y) * t).rgb
    vec3 a = S(-2,-2), b = S(0,-2), c = S(2,-2), d = S(-2,0), e = S(0,0), f = S(2,0), g = S(-2,2), h = S(0,2), i = S(2,2), j = S(-1,-1), k = S(1,-1), l = S(-1,1), m = S(1,1);
    vec3 q[5]; q[0] = (j + k + l + m) * .25; q[1] = (a + b + d + e) * .25; q[2] = (b + c + e + f) * .25; q[3] = (d + e + g + h) * .25; q[4] = (e + f + h + i) * .25;
    vec3 s = vec3(0.); float w = 0.;
    // Moyenne de Karis au premier niveau : un pixel isolé très vif ne scintille pas.
    for (int n = 0; n < 5; n++) { float k = (n == 0 ? .5 : .125) * (first > .5 ? 1. / (1. + dot(q[n], vec3(.2126, .7152, .0722))) : 1.); s += q[n] * k; w += k; }
    gl_FragColor = vec4(s / w, 1.); }`;
const UP = `varying vec2 vUv; uniform sampler2D tColor; uniform float gain;
  void main(){ vec2 t = 1. / vec2(textureSize(tColor, 0)); vec3 s = vec3(0.);
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) s += texture2D(tColor, vUv + vec2(x, y) * t).rgb * float((2 - abs(x)) * (2 - abs(y)));
    gl_FragColor = vec4(s / 16. * gain, 1.); }`;

const EXPOSURE = `varying vec2 vUv; uniform sampler2D tColor, tBefore; uniform float rate;
  void main(){ float s = 0., w = 0.;
    for (int y = 0; y < 6; y++) for (int x = 0; x < 8; x++) { vec2 uv = (vec2(x, y) + .5) / vec2(8., 6.); float k = 1. - .7 * length(uv - .5);
      s += log(max(dot(texture2D(tColor, uv).rgb, vec3(.2126, .7152, .0722)), 1e-3)) * k; w += k; }
    float want = clamp(.15 / exp(s / w), .6, 2.4), now = texture2D(tBefore, vec2(.5)).r;
    gl_FragColor = vec4(now > 0. ? mix(now, want, rate) : want, 0., 0., 1.); }`;

const FINAL = `varying vec2 vUv; uniform sampler2D tColor, tBloom, tExposure; uniform vec2 outRes; uniform float frame;
  #include <common>
  #include <tonemapping_pars_fragment>
  float grain(vec2 p){ return fract(52.9829189 * fract(dot(p + 7.13 * mod(frame, 61.), vec2(.06711056, .00583715)))); }
  void main(){
    vec2 d = vUv - .5, t = 1. / outRes; float r = dot(d, d);
    // Netteté adaptative au contraste local
    vec3 e = texture2D(tColor, vUv).rgb, n = texture2D(tColor, vUv + vec2(0., t.y)).rgb, s = texture2D(tColor, vUv - vec2(0., t.y)).rgb,
      a = texture2D(tColor, vUv + vec2(t.x, 0.)).rgb, b = texture2D(tColor, vUv - vec2(t.x, 0.)).rgb;
    vec3 lo = min(e, min(min(n, s), min(a, b))), hi = max(e, max(max(n, s), max(a, b)));
    vec3 k = sqrt(clamp(lo / max(hi, 1e-4), 0., 1.)) * -.13;
    vec3 c = max((e + (n + s + a + b) * k) / (1. + 4. * k), 0.);
    // Aberration chromatique, seulement dans les coins
    vec2 ca = d * r * .006; c.r += texture2D(tColor, vUv + ca).r - e.r; c.b += texture2D(tColor, vUv - ca).b - e.b;
    c = mix(max(c, 0.), texture2D(tBloom, vUv).rgb * .42, .11);
    c *= texture2D(tExposure, vec2(.5)).r * (1. - smoothstep(.1, .8, r) * .55);
    c = AgXToneMapping(c * 1.5);
    // Étalonnage : contraste, ombres froides, lumières chaudes
    float l = dot(c, vec3(.2126, .7152, .0722));
    c = mix(vec3(l), c, 1.18); c *= mix(vec3(.92, .98, 1.12), vec3(1.01, 1., .985), smoothstep(0., .45, l));
    c = pow(max(c, 0.), vec3(1.5)) * 1.18;
    gl_FragColor = sRGBTransferOETF(vec4(c, 1.));
    gl_FragColor.rgb += (grain(gl_FragCoord.xy) - .5) * (.022 * (1. - l) + 1. / 255.);
  }`;

const HALF = { type: THREE.HalfFloatType, depthBuffer: false };

export function createPipeline(renderer, scene, camera, env) {
  renderer.autoClear = false;
  renderer.shadowMap.autoUpdate = false;
  const target = (o) => new THREE.WebGLRenderTarget(1, 1, { ...HALF, ...o });
  const compact = { format: THREE.RGBFormat, type: THREE.UnsignedInt101111Type }; // 32 bits par pixel, sans alpha
  const nearest = { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
  const depth = new THREE.DepthTexture(1, 1, THREE.FloatType);
  const geometry = target({ ...nearest, count: 3, depthBuffer: true, depthTexture: depth });
  geometry.textures[2].type = THREE.UnsignedByteType;
  const velocity = target(nearest);
  const occlusion = target(nearest), reflection = target(nearest);
  const composed = target(compact);
  // Même image, avec la profondeur en plus : les transparents s'y testent, la composition peut encore la lire.
  const overlay = target({ ...compact, depthBuffer: true, depthTexture: depth });
  overlay.texture = composed.texture;
  let past = target(), present = target();
  const tileMax = target({ ...nearest, format: THREE.RGFormat }), neighborMax = target({ format: THREE.RGFormat }), blurred = target(compact);
  const mips = Array.from({ length: 5 }, () => target(compact)); // le halo part du quart de définition : il est flou par nature
  let meterA = target({ ...nearest, format: THREE.RedFormat }), meterB = target({ ...nearest, format: THREE.RedFormat });

  const u = {
    tDepth: { value: depth }, P: { value: new THREE.Matrix4() }, V: { value: new THREE.Matrix4() }, invV: { value: camera.matrixWorld },
    VP: { value: new THREE.Matrix4() }, prevVP: { value: new THREE.Matrix4() }, eye: { value: new THREE.Vector3() }, res: { value: new THREE.Vector2() }, outRes: { value: new THREE.Vector2() }, jitter: { value: new THREE.Vector2() },
    frame: { value: 0 }, fresh: { value: 1 }, shutter: { value: 0.5 }, tiles: { value: new THREE.Vector2() }, sunV: { value: new THREE.Vector3() },
    motion: { value: motionTexture }, env: { value: env }, envLod: { value: env.mipmaps.length - 1 }, toneMappingExposure: { value: 1 },
    tNormal: { value: geometry.textures[1] }, tSpecular: { value: geometry.textures[2] }, tVelocity: { value: velocity.texture },
    tOcclusion: { value: occlusion.texture }, tReflection: { value: reflection.texture }, tHistory: { value: null }, ...shared,
  };
  const pass = (fragmentShader, own = {}) => new THREE.ShaderMaterial({
    vertexShader: VERTEX, fragmentShader, uniforms: { ...u, ...own }, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
  });
  const color = (t) => ({ tColor: { value: t?.texture ?? null } });
  const m = {
    velocity: pass(VELOCITY), occlusion: pass(OCCLUSION), reflection: pass(REFLECTION),
    compose: pass(COMPOSE, { tColor: { value: geometry.textures[0] } }),
    temporal: pass(TEMPORAL, color(composed)),
    tileMax: pass(TILE_MAX), neighborMax: pass(NEIGHBOR_MAX, { tTiles: { value: tileMax.texture } }),
    motionBlur: pass(MOTION_BLUR, { ...color(), tTiles: { value: neighborMax.texture } }),
    down: pass(DOWN, { ...color(), first: { value: 0 } }), up: pass(UP, { ...color(), gain: { value: 1 } }),
    exposure: pass(EXPOSURE, { ...color(mips.at(-1)), tBefore: { value: null }, rate: { value: 1 } }),
    final: pass(FINAL, { ...color(blurred), tBloom: { value: mips[0].texture }, tExposure: { value: null } }),
  };
  for (const name in m) m[name].name = name;
  m.up.blending = THREE.AdditiveBlending;
  m.up.transparent = true;
  // Les jets recouvrent la vélocité du décor situé derrière eux.
  const flameVelocity = new THREE.ShaderMaterial({
    uniforms: u, side: THREE.DoubleSide, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    vertexShader: `attribute float part; varying float vPart; varying vec3 vWorld; void main(){ vPart = part; vec4 w = vec4(position, 1.);
      #ifdef USE_INSTANCING
        w = instanceMatrix * w;
      #endif
      w = modelMatrix * w; vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `${VIEW_GLSL.replace('varying vec2 vUv;', '')} ${MOTION_GLSL} varying float vPart; varying vec3 vWorld;
      void main(){ if (gl_FragCoord.z > texelFetch(tDepth, ivec2(gl_FragCoord.xy), 0).r) discard; gl_FragColor = vec4(velocityOf(vWorld, vPart), -viewZ(gl_FragCoord.z), 1.); }`,
  });
  shared.sceneDepth.value = occlusion.texture;

  const quad = new FullScreenQuad();
  const draw = (material, to) => {
    quad.material = material;
    renderer.setRenderTarget(to);
    quad.render(renderer);
  };
  const jittered = new THREE.Matrix4(), steady = new THREE.Matrix4(), lastEye = new THREE.Vector3(1e9, 0, 0);

  return {
    reflections: true,
    scale: 0.72, // définition interne, rapportée à celle de l'écran
    setSize(outW, outH) {
      const w = Math.round(outW * this.scale), h = Math.round(outH * this.scale);
      for (const t of [geometry, velocity, composed, overlay]) t.setSize(w, h);
      for (const t of [past, present, blurred]) t.setSize(outW, outH);
      for (const t of [occlusion, reflection]) t.setSize(Math.ceil(w / 2), Math.ceil(h / 2));
      const tiles = u.tiles.value.set(Math.ceil((TILE * w) / h), TILE);
      for (const t of [tileMax, neighborMax]) t.setSize(tiles.x, tiles.y);
      mips.forEach((t, i) => t.setSize(Math.max(1, outW >> (i + 2)), Math.max(1, outH >> (i + 2))));
      u.outRes.value.set(outW, outH);
      u.res.value.set(w, h);
      shared.resolution.value.set(w, h);
      lastEye.x = 1e9;
    },
    render(dt) {
      const { x: w, y: h } = u.res.value;
      scene.updateMatrixWorld();
      camera.updateMatrixWorld();
      updateMotion();
      steady.copy(camera.projectionMatrix);
      u.V.value.copy(camera.matrixWorldInverse);
      u.VP.value.multiplyMatrices(steady, camera.matrixWorldInverse);
      u.eye.value.setFromMatrixPosition(camera.matrixWorld);
      u.sunV.value.copy(SUN).transformDirection(camera.matrixWorldInverse);
      u.fresh.value = u.eye.value.distanceToSquared(lastEye) > 45 * 45 ? 1 : 0; // changement de plan
      if (u.fresh.value) u.prevVP.value.copy(u.VP.value);
      lastEye.copy(u.eye.value);
      u.frame.value = (u.frame.value + 1) % 4096;
      u.shutter.value = Math.min(1, (0.32 / 60) / Math.max(dt, 1e-3)); // obturateur à 115° à 60 images/s, quelle que soit la cadence
      u.tHistory.value = past.texture;
      const [jx, jy] = HALTON[u.frame.value % HALTON.length];
      u.jitter.value.set(jx, jy);
      jittered.copy(steady);
      jittered.elements[8] += (jx * 2) / w;
      jittered.elements[9] += (jy * 2) / h;
      camera.projectionMatrix.copy(jittered);
      camera.projectionMatrixInverse.copy(jittered).invert();
      u.P.value.copy(jittered);

      const auto = scene.matrixWorldAutoUpdate;
      scene.matrixWorldAutoUpdate = false;
      renderer.shadowMap.needsUpdate = true;
      camera.layers.set(0);
      renderer.setRenderTarget(geometry);
      renderer.clear();
      renderer.render(scene, camera);

      draw(m.velocity, velocity);
      camera.layers.set(FLAMES);
      scene.overrideMaterial = flameVelocity;
      renderer.render(scene, camera);
      scene.overrideMaterial = null;

      draw(m.occlusion, occlusion);
      if (this.reflections) draw(m.reflection, reflection);
      draw(m.compose, composed);
      renderer.setRenderTarget(overlay);
      camera.layers.set(TRANSPARENT);
      renderer.render(scene, camera);
      camera.layers.set(0);
      scene.matrixWorldAutoUpdate = auto;
      camera.projectionMatrix.copy(steady);
      camera.projectionMatrixInverse.copy(steady).invert();

      draw(m.temporal, present);
      draw(m.tileMax, tileMax);
      draw(m.neighborMax, neighborMax);
      m.motionBlur.uniforms.tColor.value = present.texture;
      draw(m.motionBlur, blurred);

      mips.forEach((t, i) => {
        m.down.uniforms.tColor.value = (i ? mips[i - 1] : blurred).texture;
        m.down.uniforms.first.value = i ? 0 : 1;
        draw(m.down, t);
      });
      m.exposure.uniforms.tBefore.value = meterA.texture;
      m.exposure.uniforms.rate.value = u.fresh.value ? 1 : 1 - Math.exp(-dt * 2.2);
      draw(m.exposure, meterB);
      [meterA, meterB] = [meterB, meterA];
      for (let i = mips.length - 1; i > 0; i--) {
        m.up.uniforms.tColor.value = mips[i].texture;
        draw(m.up, mips[i - 1]);
      }
      m.final.uniforms.tExposure.value = meterA.texture;
      draw(m.final, null);

      [past, present] = [present, past];
      u.prevVP.value.copy(u.VP.value);
    },
    // À appeler une fois la scène complète : les transparents passent après la composition.
    sortLayers() {
      scene.traverse((o) => {
        if (o.isLight) o.layers.enableAll();
        else if (o.material?.transparent) {
          o.layers.disable(0);
          o.layers.enable(TRANSPARENT);
        }
      });
    },
  };
}
