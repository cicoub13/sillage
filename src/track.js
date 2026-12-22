import { CatmullRomCurve3, Vector3 } from 'three';
import { smooth, lerp } from './noise.js';

// Tracé vu de dessus (x, z), en mètres. Boucle fermée.
const POINTS = [
  [-900, 900], [-300, 920], [350, 890], [900, 960], [1400, 780], [1560, 330],
  [1290, -20], [1390, -450], [1230, -900], [750, -1060], [350, -800], [380, -350],
  [120, -20], [-300, -120], [-480, -520], [-850, -850], [-1330, -720], [-1500, -240],
  [-1270, 190], [-1480, 580], [-1290, 860],
];

// Profil le long du tour : [fraction, altitude, demi-largeur, hauteur des parois]
const PROFILE = [
  [0, 0, 34, 10], [0.035, 0, 36, 9], [0.075, 0, 64, 4], [0.112, 2, 58, 7], [0.15, 6, 24, 72],
  [0.175, -4, 14.5, 104], [0.255, -26, 15, 112], [0.285, -34, 28, 88], [0.33, -42, 26, 80],
  [0.37, -45, 18, 95], [0.46, -34, 19, 95], [0.495, -14, 44, 14], [0.54, -8, 68, 5], [0.615, 6, 62, 5],
  [0.66, 26, 40, 24], [0.695, 32, 25, 62], [0.725, 28, 14.5, 92], [0.825, 14, 15, 98], [0.85, 24, 26, 60],
  [0.885, 34, 34, 22], [0.925, 22, 58, 5], [0.965, 5, 46, 7], [1, 0, 34, 10],
];

export const ZONES = [
  { to: 0.05, name: 'Tribunes de Verrane', acoustics: 'open' },
  { to: 0.13, name: 'Plaine de Sel', acoustics: 'open' },
  { to: 0.27, name: 'Gorge des Orgues', acoustics: 'canyon' },
  { to: 0.37, name: 'Le Coude', acoustics: 'canyon' },
  { to: 0.46, name: 'Le Siphon', acoustics: 'tunnel' },
  { to: 0.66, name: 'Champ des Aiguilles', acoustics: 'open' },
  { to: 0.86, name: 'Les Mâchoires', acoustics: 'canyon' },
  { to: 0.965, name: 'Le Haut Plateau', acoustics: 'open' },
  { to: 1.01, name: 'Tribunes de Verrane', acoustics: 'open' },
];

const STEP = 8;
const RAMPS = [0.04, 0.115, 0.67]; // tremplins : montée douce puis vide


// Aiguilles rocheuses en slalom : [fraction, décalage latéral, rayon]
const PILLARS = [
  [0.53, 15, 4.5], [0.53, -27, 4], [0.53, 48, 6], [0.546, -13, 5], [0.546, 26, 3.8], [0.546, -46, 6.5],
  [0.582, 38, 5], [0.582, -36, 5.5], [0.612, -19, 5.5], [0.612, 34, 4.5], [0.612, -45, 5],
  [0.628, -25, 4.5], [0.628, 20, 4.5], [0.628, 44, 5],
];

export function createTrack() {
  const curve = new CatmullRomCurve3(POINTS.map(([x, z]) => new Vector3(x, 0, z)), true, 'centripetal');
  curve.arcLengthDivisions = 4000;
  const length = curve.getLength();
  const count = Math.round(length / STEP);
  const step = length / count;
  const samples = [];

  for (let i = 0; i < count; i++) {
    const u = i / count;
    const p = curve.getPointAt(u);
    const t = curve.getTangentAt(u);
    let j = 0;
    while (PROFILE[j + 1][0] <= u) j++;
    const a = PROFILE[j], b = PROFILE[j + 1];
    const f = smooth((u - a[0]) / (b[0] - a[0]));
    let y = lerp(a[1], b[1], f);
    for (const r of RAMPS) {
      const d = i * step - r * length;
      if (d > -130 && d <= 0) y += 9 * smooth((d + 130) / 130) ** 1.3;
      else if (d > 0 && d < 16) y += 9 * (1 - d / 16);
    }
    samples.push({ x: p.x, z: p.z, y, tx: t.x, tz: t.z, w: lerp(a[2], b[2], f), h: lerp(a[3], b[3], f), k: 0 });
  }

  // Courbure signée (> 0 : virage à droite), lissée.
  const raw = samples.map((s, i) => {
    const a = samples[(i - 1 + count) % count], b = samples[(i + 1) % count];
    return ((b.tx - a.tx) * -s.tz + (b.tz - a.tz) * s.tx) / (2 * step);
  });
  samples.forEach((s, i) => {
    let sum = 0;
    for (let d = -3; d <= 3; d++) sum += raw[(i + d + count) % count];
    s.k = sum / 7;
  });

  const wrap = (s) => ((s % length) + length) % length;

  function at(s, out = {}) {
    const f = wrap(s) / step;
    const i = Math.floor(f) % count;
    const t = f - Math.floor(f);
    const a = samples[i], b = samples[(i + 1) % count];
    for (const key of ['x', 'z', 'y', 'tx', 'tz', 'w', 'h', 'k']) out[key] = lerp(a[key], b[key], t);
    out.slope = (b.y - a.y) / step;
    return out;
  }

  const zoneAt = (s) => ZONES.find((z) => wrap(s) / length < z.to);

  const pillars = PILLARS.map(([u, x, r]) => ({ s: u * length, x, r }));

  const arches = [0.165, 0.235, 0.29, 0.715, 0.775, 0.835].map((u) => u * length);
  const tunnel = { from: 0.37 * length, to: 0.46 * length };
  const rings = [];
  for (let s = tunnel.from; s <= tunnel.to; s += 45) rings.push(s);

  return { length, count, step, samples, at, wrap, zoneAt, pillars, arches, tunnel, rings };
}
