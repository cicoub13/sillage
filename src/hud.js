import { LAPS, ranking } from './race.js';
import { hash, clamp } from './noise.js';

export const $ = (id) => document.getElementById(id);
export const formatTime = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;

const GOLD = '#e8be6e', AQUA = '#7df3e1', EMBER = '#ff6a3c', ROSE = '#e58bff';
const TAU = Math.PI * 2;
const gaugesOf = (c) => c.pilot.build.gauges ?? ['Gauche', 'Droite'];

// Chiffres gravés, tracés au trait sur une grille 4 × 6.
const DIGITS = {
  0: [[1, 0, 3, 0, 4, 1, 4, 5, 3, 6, 1, 6, 0, 5, 0, 1, 1, 0]],
  1: [[1, 1, 2.2, 0, 2.2, 6]],
  2: [[0, 1, 1, 0, 3, 0, 4, 1, 4, 2, 0, 6, 4, 6]],
  3: [[0, 0, 4, 0, 2, 2.5, 3, 2.5, 4, 3.5, 4, 5, 3, 6, 1, 6, 0, 5]],
  4: [[3, 6, 3, 0, 0, 4, 4, 4]],
  5: [[4, 0, 0, 0, 0, 2.5, 3, 2.5, 4, 3.5, 4, 5, 3, 6, 0, 6]],
  6: [[3.4, 0, 1, 0, 0, 1, 0, 5, 1, 6, 3, 6, 4, 5, 4, 3.5, 3, 2.6, 0, 2.6]],
  7: [[0, 0, 4, 0, 1.5, 6]],
  8: [[1, 0, 3, 0, 4, 1, 4, 2, 3, 3, 4, 4, 4, 5, 3, 6, 1, 6, 0, 5, 0, 4, 1, 3, 0, 2, 0, 1, 1, 0], [1, 3, 3, 3]],
  9: [[4, 3.4, 1, 3.4, 0, 2.5, 0, 1, 1, 0, 3, 0, 4, 1, 4, 5, 3, 6, 0.6, 6]],
  ':': [[1, 1.8, 1, 2], [1, 4.3, 1, 4.5]],
  '.': [[1, 5.8, 1, 6]],
  '/': [[0, 6.4, 2.4, -0.4]],
};
const widthOf = (ch) => (ch === ':' || ch === '.' ? 2 : ch === '/' ? 3 : 4) + 1.5;

function surface(id, w, h) {
  const cv = $(id), ratio = Math.min(2, devicePixelRatio || 1);
  cv.width = w * ratio;
  cv.height = h * ratio;
  cv.style.width = `${w}px`;
  cv.style.height = `${h}px`;
  const g = cv.getContext('2d');
  g.scale(ratio, ratio);
  g.lineCap = g.lineJoin = 'round';
  return g;
}

// Halo peu coûteux : un trait large translucide sous le trait net.
function neon(g, color, width, draw) {
  g.strokeStyle = color;
  for (const [k, a] of [[4, 0.13], [2.2, 0.22], [1, 1]]) {
    g.globalAlpha = a;
    g.lineWidth = width * k;
    g.beginPath();
    draw();
    g.stroke();
  }
  g.globalAlpha = 1;
}
const arc = (g, x, y, r, a, b, color, width) => b > a && neon(g, color, width, () => g.arc(x, y, r, a, b));

function digits(g, text, x, y, h, color, align = 0) {
  const u = h / 6, total = ([...text].reduce((n, c) => n + widthOf(c), 0) - 1.5) * u;
  neon(g, color, h * 0.085, () => {
    let at = x - total * align;
    for (const ch of text) {
      for (const line of DIGITS[ch]) for (let i = 0; i < line.length; i += 2) {
        g[i ? 'lineTo' : 'moveTo'](at + line[i] * u, y + line[i + 1] * u);
      }
      at += widthOf(ch) * u;
    }
  });
}

// Écriture ornementale inventée : tiges, arcs et points tirés d'une graine.
function glyph(g, seed, s) {
  g.moveTo(0, -s);
  g.lineTo(0, s * (hash(seed, 1) > 0.5 ? 1 : 0.2));
  const side = hash(seed, 2) > 0.5 ? 1 : -1, top = hash(seed, 3) * s - s * 0.6;
  g.moveTo(0, top);
  g.arc(0, top, s * (0.45 + hash(seed, 4) * 0.3), side > 0 ? -1.2 : 1.9, side > 0 ? 1.2 : 4.3);
  if (hash(seed, 5) > 0.5) {
    g.moveTo(-side * s * 0.5, s * 0.6);
    g.arc(-side * s * 0.5, s * 0.6, s * 0.1, 0, TAU);
  }
}

function glass(g, path) {
  g.beginPath();
  path();
  g.fillStyle = 'rgba(12,10,26,.62)';
  g.fill();
}

export function createHud(track) {
  const dash = surface('dashView', 620, 196);
  const map = surface('mapView', 290, 214);
  const rank = surface('rankView', 190, 128);
  const watch = surface('clockView', 250, 104);
  const label = (g, text, x, y, size, color, align = 'center') => {
    g.font = `600 ${size}px "Avenir Next", sans-serif`;
    g.textAlign = align;
    g.fillStyle = color;
    g.fillText(text, x, y);
  };

  // Relief holographique : la piste est projetée en oblique, altitude comprise.
  const xs = track.samples.map((s) => s.x), zs = track.samples.map((s) => s.z);
  const midX = (Math.min(...xs) + Math.max(...xs)) / 2, midZ = (Math.min(...zs) + Math.max(...zs)) / 2;
  const project = (p) => [145 + (p.x - midX) * 0.078, 104 + (p.z - midZ) * 0.052 - p.y * 0.34];
  const path = new Path2D(), curtain = new Path2D();
  track.samples.forEach((s, i) => {
    const [x, y] = project(s);
    path.lineTo(x, y);
    if (i % 12 === 0) {
      curtain.moveTo(x, y);
      curtain.lineTo(x, 122 + (s.z - midZ) * 0.052);
    }
  });
  path.closePath();

  let messageUntil = 0, boardAt = 0, place = 0, field = 0, spin = [0, 0], last = 0;

  function drawTurbine(x, y, i, c, now) {
    const hp = c.hp[i] / 100, side = i ? 1 : -1;
    const color = hp > 0.6 ? AQUA : hp > 0.3 ? GOLD : EMBER;
    glass(dash, () => dash.arc(x, y, 43, 0, TAU));
    neon(dash, 'rgba(232,190,110,.8)', 1, () => dash.arc(x, y, 43, 0, TAU));
    arc(dash, x, y, 37, -Math.PI / 2, -Math.PI / 2 + TAU * hp, color, 4);
    neon(dash, color, 1.4, () => {
      for (let b = 0; b < 7; b++) {
        const a = spin[i] * side + (b / 7) * TAU;
        dash.moveTo(x + Math.cos(a) * 9, y + Math.sin(a) * 9);
        dash.quadraticCurveTo(x + Math.cos(a + 0.35) * 20, y + Math.sin(a + 0.35) * 20, x + Math.cos(a + 0.9) * 28, y + Math.sin(a + 0.9) * 28);
      }
    });
    if (hp < 0.35 && Math.sin(now / 70) > 0) arc(dash, x, y, 48, 0, TAU, EMBER, 1.5);
    label(dash, `${gaugesOf(c)[i]} ${Math.ceil(c.hp[i])}`, x, y + 62, 12, '#fff3d6');
  }

  function drawDash(c, now) {
    const g = dash, x = 310, y = 172;
    g.clearRect(0, 0, 620, 196);
    const speed = clamp((c.v * 3.6) / 1150, 0, 1), heat = c.heat / 100;
    glass(g, () => g.arc(x, y, 146, Math.PI, 0));
    // Filigrane reliant l'astrolabe aux deux turbines
    for (const s of gaugesOf(c).length > 1 ? [-1, 1] : [-1]) {
      neon(g, 'rgba(232,190,110,.75)', 1.2, () => {
        g.moveTo(x + s * 146, y);
        g.bezierCurveTo(x + s * 176, y - 6, x + s * 168, y - 66, x + s * 196, y - 62);
        g.moveTo(x + s * 137, y - 50);
        g.bezierCurveTo(x + s * 160, y - 84, x + s * 172, y - 96, x + s * 200, y - 82);
      });
    }
    // Couronne d'inscriptions, entraînée par la vitesse
    const turn = c.dist / 900;
    neon(g, 'rgba(232,190,110,.85)', 1, () => {
      for (let i = 0; i < 40; i++) {
        const a = (((i / 40) * TAU + turn) % TAU + TAU) % TAU;
        if (a < Math.PI + 0.06 || a > TAU - 0.06) continue;
        g.save();
        g.translate(x + Math.cos(a) * 134, y + Math.sin(a) * 134);
        g.rotate(a + Math.PI / 2);
        glyph(g, i, 6);
        g.restore();
      }
    });
    arc(g, x, y, 146, Math.PI, TAU, GOLD, 1.4);
    arc(g, x, y, 122, Math.PI, TAU, 'rgba(232,190,110,.55)', 0.8);
    // Vitesse : lamelles
    for (let i = 0; i < 46; i++) {
      const t = i / 45, a = Math.PI + 0.05 + t * (Math.PI - 0.1), on = t <= speed;
      g.strokeStyle = on ? (t > 0.8 ? ROSE : AQUA) : 'rgba(125,243,225,.2)';
      g.lineWidth = on ? 3.6 : 2;
      g.beginPath();
      g.moveTo(x + Math.cos(a) * 104, y + Math.sin(a) * 104);
      g.lineTo(x + Math.cos(a) * 117, y + Math.sin(a) * 117);
      g.stroke();
    }
    // Chaleur : arc intérieur
    arc(g, x, y, 95, Math.PI, TAU, 'rgba(255,106,60,.25)', 1.5);
    const pulse = c.overheated ? 0.5 + 0.5 * Math.sin(now / 60) : 1;
    arc(g, x, y, 95, Math.PI, Math.PI * (1 + heat), heat > 0.7 || c.overheated ? EMBER : GOLD, 3 + 2 * pulse * heat);
    digits(g, String(Math.round(c.v * 3.6)), x, y - 66, 40, '#fff3d6', 0.5);
    label(g, 'km/h', x, y - 8, 12, 'rgba(255,243,214,.8)');
    label(g, c.overheated ? 'Surchauffe' : c.repairing ? 'Réparation' : c.boosting ? 'Surpoussée' : '', x, y + 13, 14, c.overheated ? EMBER : AQUA);
    drawTurbine(68, 96, 0, c, now);
    if (gaugesOf(c).length > 1) drawTurbine(552, 96, 1, c, now);
  }

  function drawMap(race, now) {
    const g = map, c = race.player;
    g.clearRect(0, 0, 290, 214);
    const beam = g.createLinearGradient(0, 40, 0, 206);
    beam.addColorStop(0, 'rgba(125,243,225,0)');
    beam.addColorStop(1, 'rgba(125,243,225,.24)');
    g.fillStyle = beam;
    g.beginPath();
    g.moveTo(8, 60);
    g.lineTo(282, 60);
    g.lineTo(178, 198);
    g.lineTo(112, 198);
    g.fill();
    glass(g, () => g.ellipse(145, 110, 136, 70, 0, 0, TAU));
    for (const [r, k] of [[136, 1], [98, 0.4], [54, 0.4]]) {
      g.strokeStyle = `rgba(232,190,110,${0.75 * k})`;
      g.lineWidth = 1;
      g.beginPath();
      g.ellipse(145, 110, r, r * 0.515, 0, 0, TAU);
      g.stroke();
    }
    neon(g, GOLD, 1.2, () => g.ellipse(145, 199, 34, 9, 0, 0, TAU));
    const sweep = now / 1700;
    g.strokeStyle = 'rgba(125,243,225,.4)';
    g.beginPath();
    g.moveTo(145, 110);
    g.lineTo(145 + Math.cos(sweep) * 136, 110 + Math.sin(sweep) * 70);
    g.stroke();
    g.strokeStyle = 'rgba(125,243,225,.2)';
    g.stroke(curtain);
    g.strokeStyle = 'rgba(125,243,225,.28)';
    g.lineWidth = 6;
    g.stroke(path);
    g.strokeStyle = '#d6fff7';
    g.lineWidth = 1.8;
    g.stroke(path);
    for (const o of race.crafts) {
      const [x, y] = project(track.at(o.dist));
      const r = o === c ? 6.5 : 4;
      g.fillStyle = o === c ? '#fff3d6' : `#${o.pilot.color.toString(16).padStart(6, '0')}`;
      g.beginPath();
      g.moveTo(x, y - r * 1.5);
      g.lineTo(x + r, y);
      g.lineTo(x, y + r * 0.7);
      g.lineTo(x - r, y);
      g.fill();
      if (o === c) neon(g, GOLD, 1, () => g.ellipse(x, y, 11, 6, 0, 0, TAU));
    }
  }

  function drawRank(now) {
    const g = rank;
    g.clearRect(0, 0, 190, 128);
    glass(g, () => g.arc(62, 64, 54, 0, TAU));
    neon(g, GOLD, 1.3, () => g.arc(62, 64, 54, 0, TAU));
    // Un cristal par concurrent ; allumés, ceux qui sont derrière vous.
    for (let i = 0; i < field; i++) {
      const a = -Math.PI / 2 + (i / field) * TAU, on = i >= place - 1;
      g.fillStyle = on ? AQUA : 'rgba(125,243,225,.22)';
      g.beginPath();
      g.arc(62 + Math.cos(a) * 45, 64 + Math.sin(a) * 45, on ? 3.6 : 2.4, 0, TAU);
      g.fill();
    }
    arc(g, 62, 64, 37, now / 2600, now / 2600 + 1.7, GOLD, 1);
    arc(g, 62, 64, 37, now / 2600 + Math.PI, now / 2600 + Math.PI + 1.7, GOLD, 1);
    digits(g, String(place), 62, 45, 38, '#fff3d6', 0.5);
    digits(g, `/${field}`, 126, 56, 18, GOLD);
  }

  function drawClock(c, time) {
    const g = watch, lap = clamp(Math.floor(c.dist / track.length), 0, LAPS);
    g.clearRect(0, 0, 250, 104);
    glass(g, () => g.roundRect(4, 4, 242, 94, [47, 8, 8, 47]));
    neon(g, GOLD, 1.2, () => g.roundRect(4, 4, 242, 94, [47, 8, 8, 47]));
    digits(g, formatTime(time), 232, 18, 28, '#fff3d6', 1);
    // Trois lunes : chacune se remplit au fil de son tour.
    for (let i = 0; i < LAPS; i++) {
      const x = 58 + i * 30, y = 74, full = clamp(c.dist / track.length - i, 0, 1);
      g.fillStyle = 'rgba(232,190,110,.2)';
      g.beginPath();
      g.arc(x, y, 10, 0, TAU);
      g.fill();
      g.fillStyle = GOLD;
      g.beginPath();
      g.arc(x, y, 10, Math.PI / 2, -Math.PI / 2);
      g.ellipse(x, y, Math.abs(1 - full * 2) * 10, 10, 0, -Math.PI / 2, Math.PI / 2, full < 0.5);
      if (full > 0) g.fill();
      if (i === lap) neon(g, AQUA, 1, () => g.arc(x, y, 13, 0, TAU));
    }
    label(g, c.laps.length ? `Record ${formatTime(Math.min(...c.laps))}` : `Tour ${Math.min(LAPS, lap + 1)}/${LAPS}`, 234, 79, 13, '#fff3d6', 'right');
  }

  return {
    message(text, seconds = 1.6) {
      $('message').textContent = text;
      $('message').classList.add('on');
      messageUntil = performance.now() + seconds * 1000;
    },
    reset() {
      messageUntil = boardAt = 0;
    },
    update(race) {
      const c = race.player, now = performance.now();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (now > messageUntil) $('message').classList.remove('on');
      spin = spin.map((a, i) => a + dt * (1 + c.throttle * 3 + c.v * 0.035) * (0.3 + 0.7 * (c.hp[i] / 100)));
      if (now - boardAt > 200) {
        boardAt = now;
        const order = ranking(race);
        place = order.indexOf(c) + 1;
        field = order.length;
        $('board').replaceChildren(...order.map((o) => {
          const li = document.createElement('li');
          li.textContent = o.pilot.craft;
          li.className = o === c ? 'me' : '';
          return li;
        }));
      }
      drawDash(c, now);
      drawMap(race, now);
      drawRank(now);
      drawClock(c, c.finish ?? race.time);
    },
  };
}
