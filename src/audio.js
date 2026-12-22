import { clamp, lerp } from './noise.js';

// Tout est synthétisé : aucun fichier audio.
// engine, world, sfx ─ réverbération de zone ─ compresseur ─ limiteur ─ sortie
// crash ─────────────────────────────────────────────────────┘

const TAU = 0.05;
const ENGINE = 0.5, WORLD = 0.5; // niveaux des bus
const to = (param, value, ctx, tau = TAU) => param.setTargetAtTime(value, ctx.currentTime, tau);

function noiseBuffer(ctx, seconds, color = 0) {
  const b = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
  const d = b.getChannelData(0);
  let last = 0;
  for (let i = 0; i < d.length; i++) {
    const w = Math.random() * 2 - 1;
    last += (w - last) * (1 - color);
    d[i] = last * (1 + color * 2.5);
  }
  return b;
}

function impulse(ctx, { seconds, decay, dark, echoes = [], pre = 0 }) {
  const rate = ctx.sampleRate;
  const b = ctx.createBuffer(2, rate * seconds, rate);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    let lp = 0;
    for (let i = pre * rate | 0; i < d.length; i++) {
      const t = i / d.length;
      lp += (Math.random() * 2 - 1 - lp) * lerp(1 - dark, 0.05, t); // l'aigu s'éteint d'abord
      d[i] = lp * (1 - t) ** decay;
    }
    for (const [time, gain] of echoes) {
      const at = (time * (ch ? 1.13 : 1) * rate) | 0;
      for (let i = 0; i < rate * 0.02; i++) if (at + i < d.length) d[at + i] += (Math.random() * 2 - 1) * gain * (1 - i / (rate * 0.02));
    }
  }
  return b;
}

// Choc de tôle : attaque sèche, corps grave, modes métalliques inharmoniques
// amortis, froissement, débris. Calculé une fois puis normalisé :
// le niveau perçu ne dépend donc pas du hasard.
function crashBuffer(ctx, { seconds, root, ring, crumple, debris, thump }) {
  const rate = ctx.sampleRate, n = (seconds * rate) | 0;
  const buffer = ctx.createBuffer(2, n, rate);
  const modes = Array.from({ length: 22 }, (_, i) => ({
    f: root * (1 + i * 0.83 + Math.random() * 0.7), a: Math.random() / (1 + i * 0.12), d: (4 + i * 1.3) / ring,
  }));
  const bits = Array.from({ length: debris }, () => ({
    t: 0.09 + Math.random() ** 1.6 * (seconds - 0.25), f: 900 + Math.random() * 4200, a: 0.15 + Math.random() * 0.4, p: Math.random(),
  }));
  for (let ch = 0; ch < 2; ch++) {
    const d = buffer.getChannelData(ch);
    const phases = modes.map(() => Math.random() * 6.28);
    let lp = 0, tear = 0, grip = 0, peak = 0;
    for (let i = 0; i < n; i++) {
      const t = i / rate, w = Math.random() * 2 - 1;
      if (i % 1100 === 0) grip = 0.25 + Math.random() * 0.75; // la tôle cède par à-coups
      tear += (grip - tear) * 0.006;
      lp += (w - lp) * (0.12 + 0.5 * Math.exp(-t * 9));
      let x = w * Math.exp(-t * 260) * 1.6;
      x += Math.sin(2 * Math.PI * (46 * t + 5.5 * (1 - Math.exp(-t * 22)))) * Math.exp(-t * 7) * thump;
      x += lp * tear * Math.exp(-t * 5.5) * crumple;
      if (t < ring * 1.6) for (let m = 0; m < modes.length; m++) {
        const o = modes[m];
        x += Math.sin(2 * Math.PI * o.f * t + phases[m]) * o.a * 0.3 * Math.exp(-t * o.d);
      }
      d[i] = Math.tanh(x * 0.5); // simple arrondi des crêtes
    }
    for (const b of bits) {
      const from = (b.t * rate) | 0, side = ch ? b.p : 1 - b.p;
      for (let i = 0; i < rate * 0.09 && from + i < n; i++) {
        const t = i / rate;
        d[from + i] += (Math.sin(2 * Math.PI * b.f * t) * 0.7 + (Math.random() - 0.5)) * Math.exp(-t * 55) * b.a * side;
      }
    }
    for (let i = 0; i < n; i++) {
      d[i] *= Math.min(1, (n - i) / (rate * 0.05));
      peak = Math.max(peak, Math.abs(d[i]));
    }
    for (let i = 0; i < n; i++) d[i] /= peak;
  }
  return buffer;
}

// Raclement : frottements brefs et doux excitant des modes de tôle.
function scrapeBuffer(ctx) {
  const rate = ctx.sampleRate, n = rate * 3;
  const b = ctx.createBuffer(1, n, rate), d = b.getChannelData(0);
  for (let k = 0; k < 520; k++) {
    const at = (Math.random() * n) | 0, f = [240, 410, 660, 980, 1450, 2100][(Math.random() * 6) | 0] * (0.94 + Math.random() * 0.12);
    const a = 0.3 + Math.random() * 0.7, len = rate * (0.05 + Math.random() * 0.09);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const hann = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / len);
      lp += (Math.random() * 2 - 1 - lp) * 0.22;
      d[(at + i) % n] += (Math.sin((2 * Math.PI * f * i) / rate) * 0.35 + lp * 1.1) * hann * a;
    }
  }
  const peak = d.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
  for (let i = 0; i < n; i++) d[i] /= peak;
  return b;
}

// Grand gong : frappe feutrée, fondamentale qui plie, partiels aigus qui
// n'éclosent qu'après le coup (c'est ce qui le distingue d'une cloche).
function gongBuffer(ctx) {
  const rate = ctx.sampleRate, n = rate * 6;
  const b = ctx.createBuffer(2, n, rate);
  const modes = [[1, 1, 0], [1.52, 0.7, 0.01], [2.03, 0.55, 0.03], [2.74, 0.5, 0.06], [3.41, 0.42, 0.1], [4.18, 0.36, 0.16], [5.27, 0.3, 0.22],
    [6.35, 0.24, 0.28], [7.9, 0.2, 0.34], [9.6, 0.15, 0.4], [11.7, 0.11, 0.46], [14.3, 0.08, 0.5]];
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    let peak = 0, lp = 0;
    for (const [ratio, amp, bloom] of modes) {
      const f = 82 * ratio, decay = 0.55 + ratio * 0.16, beat = 1 + 0.004 * (ch ? 1 : -1), start = Math.random() * 6.28;
      for (let i = 0; i < n; i++) {
        const t = i / rate, bend = 82 * ratio * 0.035 * (1 - Math.exp(-t * 5)) / 5;
        const rise = 1 - Math.exp(-t / (0.004 + bloom));
        const x = Math.sin(2 * Math.PI * (f * t + bend) + start) + 0.6 * Math.sin(2 * Math.PI * (f * 1.006 * beat * t + bend));
        d[i] += x * amp * rise * Math.exp(-t * decay);
      }
    }
    for (let i = 0; i < n; i++) {
      const t = i / rate;
      lp += (Math.random() * 2 - 1 - lp) * 0.08;
      d[i] = (d[i] + lp * 7 * Math.exp(-t * 28)) * Math.min(1, i / (rate * 0.002)) * Math.min(1, (n - i) / rate);
      peak = Math.max(peak, Math.abs(d[i]));
    }
    for (let i = 0; i < n; i++) d[i] /= peak;
  }
  return b;
}

// Bruit rose modulé par une turbulence lente : la matière d'un jet, sans saturation.
function jetBuffer(ctx) {
  const rate = ctx.sampleRate, n = rate * 5, fade = rate >> 1;
  const raw = new Float32Array(n + fade);
  let a = 0, b = 0, c = 0, slow = 0, mid = 0;
  for (let i = 0; i < raw.length; i++) {
    const w = Math.random() * 2 - 1;
    a = 0.99765 * a + w * 0.099;
    b = 0.963 * b + w * 0.2965;
    c = 0.57 * c + w * 1.0527;
    slow += (Math.random() * 2 - 1 - slow) * 0.0006;
    mid += (Math.random() * 2 - 1 - mid) * 0.004;
    raw[i] = (a + b + c + w * 0.18) * 0.1 * (1 + clamp(slow * 14 + mid * 3, -0.45, 0.45));
  }
  const out = ctx.createBuffer(1, n, rate), d = out.getChannelData(0);
  for (let i = 0; i < n; i++) {
    const t = Math.min(1, i / fade); // raccord de boucle inaudible
    d[i] = raw[i] * Math.sqrt(t) + (i < fade ? raw[n + i] * Math.sqrt(1 - t) : 0);
  }
  return out;
}

// Réacteur : grondement, souffle, déchirement de l'air, sifflement du compresseur
// et hurlement d'entrée d'air. Uniquement du bruit filtré et des sinus : rien ne sature.
class EngineVoice {
  constructor(ctx, jet, sig, detune = 1) {
    Object.assign(this, { ctx, sig, detune, phase: Math.random() * 6 });
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.src = ctx.createBufferSource();
    this.src.buffer = jet;
    this.src.loop = true;
    this.src.start(0, Math.random() * 4);
    const band = (type, q) => {
      const f = ctx.createBiquadFilter(), g = ctx.createGain();
      f.type = type;
      f.Q.value = q;
      g.gain.value = 0;
      this.src.connect(f).connect(g).connect(this.out);
      return { f: f.frequency, g: g.gain };
    };
    this.rumble = band('lowpass', 0.5);
    this.chest = band('bandpass', 1.1); // 70-130 Hz : le grave que même de petites enceintes restituent
    this.body = band('bandpass', 0.45);
    this.tear = band('bandpass', 0.6);
    this.howl = band('bandpass', 14);
    this.fans = [1, 1.334].map(() => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      g.gain.value = 0;
      o.connect(g).connect(this.out);
      o.start();
      return { o, f: o.frequency, g: g.gain };
    });
  }

  set({ rpm, load, boost = 0, hurt = 0, doppler = 1, gain = 1 }) {
    const { ctx, sig } = this;
    const k = doppler * this.detune;
    // Turbine blessée : pompage régulier du compresseur, sans coupure sèche.
    const surge = 1 - hurt * 0.4 * (0.5 + 0.5 * Math.sin(ctx.currentTime * 31 + this.phase));
    const fan = sig.whine * (0.4 + 0.6 * rpm) * k;
    const thrust = 0.25 + load * 0.75;
    to(this.src.playbackRate, sig.pitch * clamp(k, 0.6, 1.6), ctx);
    to(this.rumble.f, (110 + rpm * 90 + boost * 90) * k, ctx);
    to(this.rumble.g, sig.rumble * (0.65 + rpm * 1.05 + boost * 0.35) * thrust, ctx);
    to(this.chest.f, (72 + rpm * 38 + boost * 14) * sig.pitch ** 0.4 * k, ctx);
    to(this.chest.g, (0.5 + sig.rumble * 0.5) * (0.9 + rpm * 1.5 + boost * 0.4) * thrust, ctx);
    to(this.body.f, (300 + rpm * 480 + boost * 160) * sig.pitch * k, ctx);
    to(this.body.g, (0.12 + rpm * 0.6 + boost * 0.45) * thrust, ctx);
    to(this.tear.f, (1300 + rpm * 1500 + boost * 500) * k, ctx);
    to(this.tear.g, sig.hiss * (rpm * rpm * 0.55 * thrust + boost * 0.65), ctx);
    to(this.howl.f, fan * 0.5, ctx);
    to(this.howl.g, sig.howl * (0.2 + rpm), ctx);
    this.fans.forEach(({ f, g }, i) => {
      to(f, Math.min(9000, fan * (i ? 1.334 : 1)), ctx, 0.08);
      to(g, sig.whineGain * (0.012 + rpm * 0.022) * (i ? 0.45 : 1) * (1 - boost * 0.35), ctx, 0.08);
    });
    to(this.out.gain, gain * surge, ctx, 0.04);
  }

  stop() {
    to(this.out.gain, 0, this.ctx, 0.08);
    const end = this.ctx.currentTime + 0.6;
    for (const { o } of this.fans) o.stop(end);
    this.src.stop(end);
    this.src.onended = () => this.out.disconnect();
  }
}

export class GameAudio {
  constructor(ctx = new AudioContext({ latencyHint: 'interactive' })) {
    this.ctx = ctx;
    this.white = noiseBuffer(ctx, 3);
    this.brown = noiseBuffer(ctx, 4, 0.93);
    this.jet = jetBuffer(ctx);
    this.gongBuffer = gongBuffer(ctx);

    this.master = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    Object.assign(comp.threshold, { value: -16 });
    comp.ratio.value = 3;
    comp.attack.value = 0.004;
    comp.release.value = 0.18;
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -9;
    limit.knee.value = 9;
    limit.ratio.value = 12;
    limit.attack.value = 0.003;
    limit.release.value = 0.2;
    const low = ctx.createBiquadFilter(); // sous 38 Hz, les enceintes talonnent sans rien restituer
    low.type = 'highpass';
    low.frequency.value = 38;
    comp.connect(limit).connect(low).connect(this.master).connect(ctx.destination);
    this.master.gain.value = 0.8;

    const bus = (gain) => {
      const g = ctx.createGain();
      g.gain.value = gain;
      g.connect(comp);
      return g;
    };
    this.engineBus = bus(ENGINE);
    this.worldBus = bus(WORLD);
    this.sfxBus = bus(1);
    // Les chocs évitent le compresseur : le moteur ne peut pas les écraser.
    const direct = (gain) => {
      const g = ctx.createGain();
      g.gain.value = gain;
      g.connect(limit);
      return g;
    };
    this.crashBus = direct(0.62);
    const crashes = (count, o) => Array.from({ length: count }, () => crashBuffer(ctx, { ...o, root: o.root * (0.88 + Math.random() * 0.24) }));
    this.crashes = {
      heavy: crashes(3, { seconds: 1.5, root: 118, ring: 0.9, crumple: 2.4, debris: 16, thump: 1.5 }),
      light: crashes(4, { seconds: 0.7, root: 205, ring: 0.5, crumple: 1.5, debris: 4, thump: 0.9 }),
      wreck: crashes(2, { seconds: 2.6, root: 74, ring: 1.5, crumple: 3.4, debris: 46, thump: 2 }),
    };

    // Trois acoustiques, fondues selon la zone traversée.
    this.rooms = {
      open: { ir: { seconds: 1.1, decay: 5, dark: 0.6, echoes: [[0.31, 0.25]] }, wet: 0.16 },
      canyon: { ir: { seconds: 3.2, decay: 2.8, dark: 0.45, pre: 0.03, echoes: [[0.09, 0.8], [0.17, 0.6], [0.34, 0.45], [0.61, 0.3]] }, wet: 0.42 },
      tunnel: { ir: { seconds: 2.1, decay: 2, dark: 0.15, echoes: [[0.013, 1], [0.027, 0.9], [0.041, 0.7], [0.058, 0.6]] }, wet: 0.75 },
    };
    for (const room of Object.values(this.rooms)) {
      const conv = ctx.createConvolver();
      conv.buffer = impulse(ctx, room.ir);
      room.send = ctx.createGain();
      room.send.gain.value = 0;
      room.send.connect(conv).connect(comp);
      for (const b of [this.engineBus, this.worldBus, this.sfxBus, this.crashBus]) b.connect(room.send);
    }

    this.buildAir();
    this.buildWalls();
    this.buildScrape();
    this.buildCrowd();
    this.rivals = new Map();
    this.nextAlarm = 0;
    this.nextRatchet = 0;
  }

  loop(buffer, out, type, freq, q = 0.7) {
    const { ctx } = this;
    const src = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
    src.buffer = buffer;
    src.loop = true;
    filter.type = type;
    filter.frequency.value = freq;
    filter.Q.value = q;
    gain.gain.value = 0;
    src.connect(filter).connect(gain).connect(out);
    src.start(0, Math.random() * 2);
    return { filter, gain: gain.gain, node: gain, src };
  }

  pan(value, out) {
    const p = this.ctx.createStereoPanner();
    p.pan.value = value;
    p.connect(out);
    return p;
  }

  buildAir() {
    this.wind = [-0.9, 0.9].map((p) => this.loop(this.white, this.pan(p, this.worldBus), 'bandpass', 400, 0.6));
    this.rumble = this.loop(this.brown, this.worldBus, 'lowpass', 120);
    this.ambience = this.loop(this.brown, this.worldBus, 'bandpass', 320, 0.8);
  }

  // Le moteur rebondit sur la roche : écho court + souffle haché par le relief.
  buildWalls() {
    const { ctx } = this;
    this.walls = [-1, 1].map((side) => {
      const out = this.pan(side * 0.95, this.worldBus);
      const delay = ctx.createDelay(0.5), echo = ctx.createGain(), hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 350;
      echo.gain.value = 0;
      this.engineBus.connect(delay).connect(hp).connect(echo).connect(out);
      const rush = this.loop(this.white, out, 'bandpass', 900, 0.9);
      return { delay: delay.delayTime, echo: echo.gain, rush };
    });
  }

  buildScrape() {
    this.scrapePan = this.pan(0, this.crashBus);
    this.scrape = this.loop(scrapeBuffer(this.ctx), this.scrapePan, 'highpass', 220);
  }

  buildCrowd() {
    this.crowdPan = this.pan(0, this.worldBus);
    this.crowd = [[480, 3, 1], [1050, 4, 0.7], [2300, 5, 0.35]].map(([f, q, k]) => ({ ...this.loop(this.white, this.crowdPan, 'bandpass', f, q), k }));
    this.cheer = 0;
  }

  startRace(race) {
    this.stopRace();
    this.own = [-1, 1].map((side) => {
      const voice = new EngineVoice(this.ctx, this.jet, race.player.pilot.voice, side < 0 ? 1 : 1.013);
      const spread = { 1: 0.2, 2: 0.3 }[race.player.pilot.build.gauges?.length] ?? 0.6;
      const pan = this.pan(side * spread, this.engineBus);
      voice.out.connect(pan);
      return { voice, pan, side, spread };
    });
    for (const c of race.crafts) {
      if (c.isPlayer) continue;
      const voice = new EngineVoice(this.ctx, this.jet, c.pilot.voice);
      const panner = this.ctx.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      panner.refDistance = 13;
      panner.rolloffFactor = 1.25;
      const air = this.ctx.createBiquadFilter(); // l'air absorbe l'aigu avec la distance
      voice.out.connect(air).connect(panner).connect(this.worldBus);
      this.rivals.set(c, { voice, panner, air, distance: null });
    }
    this.player = race.player;
    this.rpm = 0;
    this.passS = race.player.dist;
  }

  stopRace() {
    this.own?.forEach((o) => o.voice.stop());
    this.own = null;
    for (const r of this.rivals.values()) r.voice.stop();
    this.rivals.clear();
    for (const p of [this.rumble.gain, ...this.wind.map((w) => w.gain), this.scrape.gain,
      ...this.walls.flatMap((w) => [w.echo, w.rush.gain]), ...this.crowd.map((c) => c.gain)]) to(p, 0, this.ctx, 0.1);
  }

  // listener : { rel(craft) -> {x,y,z} dans le repère caméra }
  update(race, listener, dt) {
    const { ctx } = this;
    if (!this.own || dt <= 0) return;
    const c = race.player, { track } = race;
    const alive = c.wreck > 0 ? 0 : 1;
    const speed = c.v / 235;
    const load = c.throttle * (c.overheated ? 0.2 : 1);
    const boost = c.boosting ? 1 : 0;

    // Le régime a de l'inertie et s'emballe quand l'engin décolle.
    const target = alive * clamp(0.08 + speed * 0.72 + load * 0.22 + (c.airborne ? 0.18 : 0), 0, 1.25);
    this.rpm += (target - this.rpm) * Math.min(1, dt * (target > this.rpm ? 3.2 : 2));
    this.own.forEach(({ voice, pan, side, spread }, i) => {
      // En virage, la turbine extérieure force, l'intérieure relâche.
      const lean = -side * c.steer;
      voice.set({
        rpm: Math.max(0, this.rpm + lean * 0.07), load: clamp(load + lean * 0.25, 0, 1), boost,
        hurt: 1 - c.hp[i] / 100, gain: alive * (0.9 + lean * 0.2),
      });
      to(pan.pan, clamp(side * spread + c.steer * 0.15, -1, 1), ctx);
    });
    // Vent
    const f = track.at(c.dist);
    this.wind.forEach((w, i) => {
      to(w.gain, 0.2 * speed * speed * (1 + (i ? 1 : -1) * c.steer * 0.35) + (c.drifting ? 0.1 * Math.abs(c.steer) : 0), ctx, 0.1);
      to(w.filter.frequency, 260 + speed * 1500 + (c.drifting ? 500 : 0), ctx, 0.1);
    });
    to(this.rumble.gain, c.airborne ? 0.03 : 0.1 + speed * 0.22, ctx, 0.08);
    to(this.ambience.gain, 0.12 * (1 - Math.min(1, speed)), ctx, 0.3);

    // Parois
    const zone = track.zoneAt(c.dist);
    const closed = zone.acoustics === 'open' ? 0.3 : 1;
    this.walls.forEach((w, i) => {
      const gap = Math.max(2, f.w - (i ? c.x : -c.x));
      const near = clamp(1 - (gap - 4) / 24, 0, 1) ** 1.6 * closed * Math.min(1, speed * 1.3);
      to(w.delay, Math.min(0.49, (gap * 2) / 340), ctx, 0.1);
      // Le relief module le souffle lentement : pas de battement audible.
      const relief = 0.75 + 0.25 * Math.sin(c.dist / 38 + i * 2);
      to(w.echo, near * 0.4, ctx, 0.1);
      to(w.rush.gain, near * 0.3 * relief, ctx, 0.08);
      to(w.rush.filter.frequency, 450 + near * 1100 * speed, ctx, 0.08);
    });
    for (const [name, room] of Object.entries(this.rooms)) to(room.send.gain, name === zone.acoustics ? room.wet : 0, ctx, 0.12);

    // Frottement métal contre roche
    to(this.scrapePan.pan, (c.scrapeSide ?? 0) * 0.8, ctx, 0.02);
    to(this.scrape.gain, c.scrape * alive * (0.35 + Math.min(1, speed) * 0.35), ctx, 0.02);
    to(this.scrape.src.playbackRate, 0.65 + speed * 0.7, ctx, 0.04);

    // Foule
    this.cheer = Math.max(0, this.cheer - dt * 0.35);
    const s = track.wrap(c.dist);
    const toStands = Math.min(Math.abs(s), Math.abs(s - track.length));
    const crowd = clamp(1 - toStands / 520, 0, 1) ** 1.5;
    const swell = 0.75 + 0.25 * Math.sin(ctx.currentTime * 1.7) * Math.sin(ctx.currentTime * 0.6 + 1);
    this.crowd.forEach((n) => to(n.gain, crowd * n.k * swell * (0.16 + this.cheer * 0.3), ctx, 0.15));
    to(this.crowdPan.pan, Math.sin(ctx.currentTime * 0.4) * 0.3, ctx, 0.3);

    this.updateRivals(listener, dt, race);
    this.updatePassBys(race);
    this.updateAlarms(c);
  }

  updateRivals(listener, dt, race) {
    const { ctx } = this;
    for (const [c, r] of this.rivals) {
      const p = listener.rel(c);
      const d = Math.hypot(p.x, p.y, p.z);
      const vr = r.distance === null ? 0 : (d - r.distance) / dt;
      r.distance = d;
      // Doppler accentué : c'est lui qui vend la vitesse des dépassements.
      const doppler = Math.abs(vr) > 600 ? 1 : clamp(340 / (340 + vr * 1.8), 0.62, 1.55);
      to(r.panner.positionX, p.x, ctx, 0.03);
      to(r.panner.positionY, p.y, ctx, 0.03);
      to(r.panner.positionZ, p.z, ctx, 0.03);
      to(r.air.frequency, clamp(16000 / (1 + d / 45), 500, 16000), ctx);
      r.voice.set({
        rpm: race.started ? clamp(0.1 + c.v / 260, 0, 1.1) : 0.12, load: c.throttle, boost: c.boosting ? 1 : 0,
        hurt: 1 - Math.min(...c.hp) / 100, doppler, gain: c.wreck > 0 || d > 700 ? 0 : 1.5,
      });
      const ahead = c.dist - race.player.dist;
      if (r.ahead !== undefined && ahead * r.ahead < 0 && Math.abs(ahead - r.ahead) / dt > 12 && Math.abs(ahead) < 20) {
        this.whoosh(clamp((c.x - race.player.x) / 18, -1, 1), 0.9, 0.5);
      }
      r.ahead = ahead;
    }
  }

  // Souffle bref à chaque arche, anneau, portique ou aiguille frôlée.
  updatePassBys(race) {
    const { track, player: c } = race;
    const from = this.passS, d = c.dist - from;
    this.passS = c.dist;
    if (d <= 0 || d > 60 || c.v < 50) return;
    const crossed = (s) => { const k = track.wrap(s - from); return k > 0 && k <= d; };
    const force = clamp(c.v / 260, 0.2, 1.2);
    if (track.arches.some(crossed) || crossed(0)) this.whoosh(0, force * 1.1, 0.42);
    if (track.rings.some(crossed)) this.whoosh(-c.x / 40, force * 0.65, 0.16);
    for (const o of track.pillars) {
      const gap = Math.abs(o.x - c.x);
      if (gap < 30 && crossed(o.s)) this.whoosh(Math.sign(o.x - c.x) * 0.9, force * (1.3 - gap / 30), 0.3);
    }
  }

  updateAlarms(c) {
    const now = this.ctx.currentTime;
    if (c.wreck > 0) return;
    if ((c.heat > 68 || c.overheated) && now > this.nextAlarm) {
      this.tone({ from: c.overheated ? 587 : 1175, to: c.overheated ? 440 : 1175, time: c.overheated ? 0.28 : 0.09, attack: 0.012, gain: 0.13 });
      this.nextAlarm = now + (c.overheated ? 0.36 : lerp(0.3, 0.07, clamp((c.heat - 68) / 32, 0, 1)));
    }
    if (c.repairing && now > this.nextRatchet) {
      this.burst({ freq: 2200 + Math.random() * 1800, q: 9, time: 0.035, gain: 0.7, pan: Math.random() - 0.5 });
      this.tone({ type: 'triangle', from: 240 + Math.random() * 60, to: 140, time: 0.05, gain: 0.16 });
      this.nextRatchet = now + 0.075 + Math.random() * 0.05;
    }
  }

  // --- briques ponctuelles ---

  tone({ type = 'sine', from, to: end = from, time, gain, delay = 0, attack = 0.004, pan = 0, bus = this.sfxBus }) {
    const { ctx } = this;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(from, t);
    o.frequency.exponentialRampToValueAtTime(end, t + time);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain * 0.75, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0005, t + Math.max(time, attack + 0.01));
    o.connect(g).connect(this.pan(pan, bus));
    o.start(t);
    o.stop(t + time + 0.05);
  }

  burst({ buffer = this.white, type = 'bandpass', freq, end = freq, q = 0.8, time, gain, delay = 0, attack = 0.003, pan = 0, bus = this.sfxBus }) {
    const { ctx } = this;
    const t = ctx.currentTime + delay;
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = buffer;
    s.loop = true;
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(freq, t);
    f.frequency.exponentialRampToValueAtTime(end, t + time);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0005, t + Math.max(time, attack + 0.01));
    s.connect(f).connect(g).connect(this.pan(pan, bus));
    s.start(t, Math.random() * 2);
    s.stop(t + time + 0.05);
  }

  // Les gros évènements creusent brièvement le moteur et le vent pour percer.
  duck(depth, hold) {
    const t = this.ctx.currentTime;
    for (const [b, level] of [[this.engineBus, ENGINE], [this.worldBus, WORLD]]) {
      b.gain.cancelScheduledValues(t);
      b.gain.setTargetAtTime(level * (1 - depth), t, 0.012);
      b.gain.setTargetAtTime(level, t + hold, 0.22);
    }
  }

  whoosh(pan, gain, time) {
    this.burst({ freq: 1900, end: 260, q: 0.9, time, attack: time * 0.22, gain: gain * 1.9, pan, bus: this.worldBus });
    this.burst({ buffer: this.brown, type: 'lowpass', freq: 320, end: 70, time: time * 1.4, attack: time * 0.2, gain: gain * 2, pan: pan * 0.6, bus: this.worldBus });
  }

  crash(kind, gain, pan, rate = 0.92 + Math.random() * 0.16) {
    const { ctx } = this;
    const set = this.crashes[kind];
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = set[(Math.random() * set.length) | 0];
    src.playbackRate.value = rate;
    g.gain.value = gain;
    src.connect(g).connect(this.pan(clamp(pan, -1, 1), this.crashBus));
    src.start();
  }

  // --- évènements de course ---

  event(e) {
    const mine = e.craft.isPlayer || e.other?.isPlayer;
    if (!mine) {
      // Accrochages des rivaux, audibles alentour.
      const me = this.player, gap = Math.abs(e.craft.dist - me.dist);
      const kind = { hit: 'heavy', bump: 'light', wreck: 'wreck' }[e.type];
      const reach = e.type === 'wreck' ? 600 : 220, pan = (e.craft.x - me.x) / 20;
      if (kind && gap < reach) {
        const near = (1 - gap / reach) ** 1.5;
        this.crash(kind, (e.type === 'wreck' ? 0.75 : 0.5) * near, pan);
        if (e.type === 'wreck') this.burst({ buffer: this.jet, type: 'lowpass', freq: 700, end: 70, time: 2.4, attack: 0.03, gain: 1.6 * near, pan: clamp(pan, -1, 1) });
      }
      return;
    }
    const h = {
      // Allumage de la postcombustion : coup sourd puis souffle qui s'ouvre.
      boostOn: () => {
        this.tone({ from: 95, to: 44, time: 0.45, attack: 0.012, gain: 0.6 });
        this.burst({ buffer: this.jet, type: 'lowpass', freq: 350, end: 2600, time: 0.9, attack: 0.09, gain: 1.1 });
      },
      boostOff: () => {
        this.burst({ freq: 5200, end: 500, q: 2.2, time: 0.55, gain: 1.1 });
        this.tone({ type: 'triangle', from: 760, to: 210, time: 0.4, gain: 0.08 });
      },
      overheat: () => {
        this.burst({ buffer: this.brown, type: 'lowpass', freq: 1500, end: 90, time: 0.9, gain: 1.3 });
        for (let i = 0; i < 5; i++) this.burst({ freq: 900 + Math.random() * 1800, q: 3, time: 0.07, gain: 0.7, delay: 0.08 + i * 0.09 + Math.random() * 0.05 });
        this.tone({ from: 1500, to: 180, time: 1.6, attack: 0.03, gain: 0.12 });
      },
      hit: () => this.crash(e.force > 0.4 ? 'heavy' : 'light', 0.6 + e.force * 0.4, e.side * 0.55),
      bump: () => this.crash('light', 0.75, (e.craft.isPlayer ? e.side : -e.side) * 0.65),
      land: () => {
        this.tone({ from: 85, to: 28, time: 0.45, gain: 0.9 * e.force });
        this.burst({ buffer: this.brown, type: 'lowpass', freq: 700, end: 80, time: 0.6, gain: 1.2 * e.force });
        this.tone({ type: 'triangle', from: 210, to: 330, time: 0.22, gain: 0.1, delay: 0.06 });
      },
      wreck: () => {
        this.crash('wreck', 1, 0, 0.9);
        this.burst({ buffer: this.jet, type: 'lowpass', freq: 900, end: 70, time: 3, attack: 0.03, gain: 2.2 });
        this.tone({ from: 110, to: 22, time: 1.5, gain: 0.8 });
        this.burst({ buffer: this.brown, type: 'lowpass', freq: 4500, end: 60, time: 2.2, gain: 1.6 });
      },
      respawn: () => {
        this.tone({ from: 300, to: 1900, time: 1.1, attack: 0.4, gain: 0.08 });
        this.burst({ freq: 300, end: 2600, time: 0.8, attack: 0.4, gain: 0.35 });
      },
      lap: () => {
        this.cheer = 1;
        this.bell(e.lap === 3 ? 3 : 1);
      },
      finish: () => {
        this.cheer = 2;
        this.bell(3);
        this.horn(1.8);
      },
    }[e.type];
    h?.();
    const [depth, hold] = { hit: [0.45 + 0.4 * (e.force ?? 0), 0.28], wreck: [0.9, 0.9], land: [0.45, 0.1], overheat: [0.6, 0.3], boostOn: [0.4, 0.06], bump: [0.5, 0.16] }[e.type] ?? [0, 0];
    if (depth) this.duck(depth, hold);
  }

  bell(n) {
    for (let i = 0; i < n; i++) {
      for (const [r, g, t] of [[1, 0.2, 1.8], [2.4, 0.13, 1.2], [3.9, 0.08, 0.7], [5.3, 0.05, 0.4]]) {
        this.tone({ from: 392 * r, time: t, gain: g, delay: i * 0.28 });
      }
    }
  }

  horn(time) {
    for (const [f, p] of [[98, -0.4], [146.8, 0.4], [174.6, 0]]) {
      this.tone({ type: 'triangle', from: f * 2, to: f * 1.97, time, attack: 0.07, gain: 0.3, pan: p });
    }
  }

  gong() {
    const { ctx } = this;
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = this.gongBuffer;
    g.gain.value = 0.85;
    src.connect(g).connect(this.crashBus);
    src.start();
  }

  countdown(n) {
    if (n > 0) {
      this.tone({ from: 70, to: 40, time: 0.5, gain: 0.9 });
      this.tone({ type: 'triangle', from: 294, time: 0.45, gain: 0.25 });
      this.burst({ freq: 1200, time: 0.08, gain: 0.4 });
    } else {
      this.duck(0.55, 1.1);
      this.gong();
      this.tone({ from: 120, to: 30, time: 0.8, gain: 1 });
      this.cheer = 1.5;
    }
  }

  ui(kind) {
    if (kind === 'move') this.tone({ type: 'triangle', from: 520, to: 660, time: 0.07, gain: 0.12 });
    else {
      this.tone({ type: 'triangle', from: 330, to: 660, time: 0.16, gain: 0.18 });
      this.burst({ freq: 900, end: 3000, time: 0.18, gain: 0.2 });
    }
  }

  // Aperçu du moteur dans le menu : une montée en régime.
  preview(pilot) {
    this.previewing?.stop();
    const v = (this.previewing = new EngineVoice(this.ctx, this.jet, pilot.voice));
    v.out.connect(this.engineBus);
    [[0, 0.1, 0.3], [120, 0.6, 1], [600, 1, 1], [1150, 0.35, 0], [1650, 0.12, 0]].forEach(([ms, rpm, load]) =>
      setTimeout(() => this.previewing === v && v.set({ rpm, load, gain: 0.8 }), ms));
    setTimeout(() => {
      if (this.previewing === v) { v.stop(); this.previewing = null; }
    }, 2200);
  }

  setVolume(value) {
    to(this.master.gain, value, this.ctx);
  }
}
