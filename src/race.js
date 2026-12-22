import { clamp } from './noise.js';

export const LAPS = 3;
const VMAX = 235, BOOST_VMAX = 300, ACCEL = 105, BRAKE = 130;
const TURN = 0.95;
const FRONTAL = 92; // vitesse perpendiculaire à la paroi (m/s) au-delà de laquelle tout explose
const GRAVITY = 45, HOVER = 2.4, SIDE = 6;
export const IDLE = { throttle: 0, brake: 0, steer: 0, boost: false, drift: false, repair: false };

export function createCraft(pilot, slot, isPlayer) {
  return {
    pilot, isPlayer,
    dist: -25 - slot * 13, x: slot % 2 ? 12 : -12, y: 0, vy: 0, v: 0,
    psi: 0, phi: 0, steer: 0, // cap et direction de déplacement, relatifs à la piste
    hp: [100, 100], heat: 0, overheated: false, boosting: false, throttle: 0,
    repairing: false, drifting: false, airborne: false, scrape: 0, wreck: 0,
    assist: isPlayer ? 0.48 : 0.35, // part du virage prise en charge automatiquement
    toughness: isPlayer ? 1.8 : 1,
    finish: null, lapStart: 0, laps: [], skill: 1, lane: 0, h: HOVER,
  };
}

const frame = {}, ahead = {};

export function stepCraft(c, input, dt, track, emit) {
  track.at(c.dist, frame);
  if (c.wreck > 0) {
    c.wreck -= dt;
    c.scrape = 0;
    if (c.wreck <= 0) {
      Object.assign(c, { v: 70, x: 0, psi: 0, phi: 0, heat: 0, overheated: false, hp: [65, 65], y: frame.y + HOVER, vy: 0 });
      emit('respawn', c);
    }
    return;
  }

  const p = c.pilot;
  c.steer += (input.steer - c.steer) * Math.min(1, dt * 9);
  c.throttle += (input.throttle - c.throttle) * Math.min(1, dt * 5);
  c.drifting = input.drift && c.v > 60;
  c.repairing = input.repair && Math.min(...c.hp) < 100;

  // Surpoussée et chaleur
  const boosting = input.boost && !c.overheated && !c.repairing && input.throttle > 0;
  if (boosting !== c.boosting) emit(boosting ? 'boostOn' : 'boostOff', c);
  c.boosting = boosting;
  c.heat = clamp(c.heat + (boosting ? 27 : -15) * dt, 0, 100);
  if (c.heat >= 100 && !c.overheated) {
    c.overheated = true;
    c.boosting = false;
    damage(c, 12, 0, emit);
    emit('overheat', c);
  }
  if (c.overheated && c.heat < 35) c.overheated = false;

  // Vitesse
  const health = 0.82 + 0.18 * (Math.min(...c.hp) / 100);
  let vmax = (boosting ? BOOST_VMAX * p.boost : VMAX) * p.speed * health * c.skill;
  if (c.overheated) vmax *= 0.6;
  if (c.repairing) vmax *= 0.72;
  c.v += input.throttle * ACCEL * (boosting ? 1.5 : 1) * Math.max(-0.6, 1 - c.v / vmax) * dt;
  c.v -= c.v * ((1 - input.throttle) * 0.25 + (c.drifting ? 0.13 * Math.abs(c.steer) : 0)) * dt;
  c.v = Math.max(0, c.v - input.brake * BRAKE * dt);

  // Direction : le cap tourne, la trajectoire suit avec l'adhérence.
  const ds = (c.v * Math.cos(c.phi)) / Math.max(0.4, 1 - c.x * frame.k);
  const pull = c.pilot.build.gauges ? 0 : ((c.hp[0] - c.hp[1]) / 100) * 0.07; // la turbine blessée tire de son côté
  const rate = (c.steer * p.turn * (c.drifting ? 1.45 : 1) + pull) * TURN * Math.min(1, c.v / 50) * (c.airborne ? 0.6 : 1);
  c.psi += (rate - frame.k * ds * (1 - c.assist)) * dt;
  c.phi -= frame.k * ds * (1 - c.assist) * dt;
  c.psi -= c.psi * (1 - Math.abs(c.steer)) * 0.9 * dt;
  c.psi = clamp(c.psi, -0.95, 0.95);
  c.phi += (c.psi - c.phi) * Math.min(1, dt * (c.airborne ? 1 : c.drifting ? 2.4 : 5.5));
  c.dist += ds * dt;
  c.x += c.v * Math.sin(c.phi) * dt;

  // Parois
  const limit = frame.w - SIDE;
  c.scrape = Math.max(0, c.scrape - dt * 6);
  if (Math.abs(c.x) > limit) {
    const side = Math.sign(c.x);
    const vn = Math.max(0, c.v * Math.sin(c.phi) * side);
    c.x = side * limit;
    if (vn > FRONTAL * c.pilot.armor ** 0.3) {
      explode(c, emit);
      return;
    }
    if (vn > 14) {
      damage(c, Math.min(45, vn * 0.42), side, emit);
      c.v *= 1 - Math.min(0.45, vn / 180);
      c.phi *= -0.35;
      c.psi *= -0.1;
      emit('hit', c, { side, force: Math.min(1, vn / 90) });
    } else {
      damage(c, 7 * dt, side, emit);
      c.v -= c.v * 0.22 * dt;
      c.phi = Math.min(0, c.phi * side) * side;
      c.scrape = 1;
      c.scrapeSide = side;
    }
  }

  // Aiguilles rocheuses
  const s = track.wrap(c.dist);
  for (const o of track.pillars) {
    const dx = c.x - o.x, reach = o.r + 5;
    if (Math.abs(s - o.s) < o.r + 4 && Math.abs(dx) < reach) {
      const side = dx >= 0 ? 1 : -1;
      if (Math.abs(dx) < o.r + 1.5 && c.v > 110) { // de plein fouet
        explode(c, emit);
        return;
      }
      damage(c, 32, -side, emit);
      c.v *= 0.5;
      c.x = o.x + side * (reach + 0.5);
      c.phi = side * 0.15;
      emit('hit', c, { side: -side, force: 0.9 });
    }
  }

  // Vertical : coussin répulsif près du sol, gravité au-delà.
  track.at(c.dist, frame);
  const climb = frame.slope * ds;
  c.h = c.y - frame.y;
  const rel = c.vy - climb;
  let ay = -GRAVITY;
  if (c.h < HOVER * 1.7) ay = Math.max(-GRAVITY, (HOVER - c.h) * 90 - rel * 13);
  c.vy += ay * dt;
  c.y += c.vy * dt;
  if (c.airborne && c.h < HOVER * 1.2) {
    c.airborne = false;
    if (rel < -9) emit('land', c, { force: clamp(-rel / 45, 0.2, 1) });
  } else if (c.h > HOVER * 2.2) c.airborne = true;
  if (c.y < frame.y + 0.8) {
    c.y = frame.y + 0.8;
    c.vy = Math.max(c.vy, climb);
  }

  if (c.repairing) c.hp = c.hp.map((hp) => Math.min(100, hp + 15 * dt));
}

function damage(c, amount, side, emit) {
  amount /= c.pilot.armor * c.toughness;
  const { gauges } = c.pilot.build;
  if (gauges?.length === 1) c.hp = c.hp.map((h) => h - amount * 0.7); // réacteur unique : une seule intégrité
  else if (gauges) { // empilés : celui du bas prend le plus gros
    c.hp[0] -= amount * 0.35;
    c.hp[1] -= amount * 0.75;
  } else {
    if (side <= 0) c.hp[0] -= amount * (side ? 1 : 0.5);
    if (side >= 0) c.hp[1] -= amount * (side ? 1 : 0.5);
  }
  if (Math.min(...c.hp) <= 0) explode(c, emit);
}

function explode(c, emit) {
  if (c.wreck > 0) return;
  c.hp = [0, 0];
  c.wreck = 3;
  emit('wreck', c, { speed: c.v });
  Object.assign(c, { v: 0, vy: 0, boosting: false, scrape: 0 });
}

// L'IA passe par la même physique que le joueur : elle ne fournit que des commandes.
export function aiInput(c, race) {
  const { track } = race;
  track.at(c.dist, frame);
  const yaw = TURN * c.pilot.turn;
  let width = frame.w; // largeur du passage le plus étroit à venir
  let limit = 999, straight = true, bend = 0;
  for (let d = 0; d < 460; d += 30) {
    const k = track.at(c.dist + d, ahead).k;
    if (d < 280) width = Math.min(width, ahead.w);
    const corner = (yaw * 0.86) / (Math.abs(k) * (1 - c.assist) + 1e-6);
    limit = Math.min(limit, Math.sqrt(corner * corner + 2 * BRAKE * 0.7 * d));
    if (Math.abs(k) > 0.0022) straight = false;
    if (d < 200) bend += k;
  }

  let target = clamp(bend * 900, -1, 1) * Math.min(26, width - 10) * 0.6 + c.lane;
  for (const o of race.crafts) {
    const d = o.dist - c.dist;
    if (o !== c && d > 0 && d < 45 && Math.abs(o.x - target) < 11) target = o.x + (c.x > o.x ? 13 : -13);
  }
  const s = track.wrap(c.dist);
  const row = track.pillars.find((o) => o.s - s > -8 && o.s - s < 400)?.s;
  for (const o of track.pillars) {
    const room = o.r + 9;
    if (o.s === row && Math.abs(target - o.x) < room) target = o.x + (target > o.x ? room : -room);
  }
  target = clamp(target, -width + 10, width - 10);

  const want = clamp((target - c.x) / 75, -0.32, 0.32);
  const feed = (frame.k * c.v * (1 - c.assist)) / yaw;
  return {
    throttle: c.v < limit ? 1 : 0,
    brake: c.v > limit + 8 ? 1 : 0,
    steer: clamp((want - c.psi) * 4 + feed, -1, 1),
    boost: straight && c.v < limit && c.heat < (c.boosting ? 82 : 25),
    drift: false,
    repair: straight && Math.min(...c.hp) < 45,
  };
}

export function createRace(track, pilots, playerIndex) {
  const order = pilots.map((_, i) => i).filter((i) => i !== playerIndex);
  order.push(playerIndex); // le joueur part dernier
  const crafts = order.map((i, slot) => {
    const c = createCraft(pilots[i], slot, i === playerIndex);
    c.y = track.at(c.dist).y + HOVER;
    c.lane = c.isPlayer ? 0 : ((slot % 5) - 2) * 4;
    return c;
  });
  const race = { track, crafts, player: crafts[crafts.length - 1], time: 0, started: false, autopilot: false, events: [] };
  race.emit = (type, craft, data) => race.events.push({ type, craft, ...data });
  return race;
}

export function stepRace(race, input, dt) {
  const { crafts, track, player, emit } = race;
  if (!race.started) {
    for (const c of crafts) c.throttle += ((c.isPlayer ? input.throttle : 0.35) - c.throttle) * Math.min(1, dt * 5);
    return;
  }
  race.time += dt;

  for (const c of crafts) {
    const before = Math.floor(c.dist / track.length);
    if (!c.isPlayer) {
      const gap = player.dist - c.dist;
      const base = 0.94 + 0.008 * crafts.indexOf(c);
      c.skill = base + clamp(gap / 7000, -0.11, 0.05);
    }
    const auto = !c.isPlayer || race.autopilot || c.finish !== null;
    stepCraft(c, auto ? aiInput(c, race) : input, dt, track, emit);
    const lap = Math.floor(c.dist / track.length);
    if (lap > before && lap > 0 && c.finish === null) {
      c.laps.push(race.time - c.lapStart);
      c.lapStart = race.time;
      if (lap >= LAPS) {
        c.finish = race.time;
        emit('finish', c);
      } else emit('lap', c, { lap: lap + 1, time: c.laps.at(-1) });
    }
  }

  for (let i = 0; i < crafts.length; i++) {
    for (let j = i + 1; j < crafts.length; j++) {
      const a = crafts[i], b = crafts[j];
      const dx = b.x - a.x, dd = b.dist - a.dist;
      if (a.wreck > 0 || b.wreck > 0 || Math.abs(dd) > 11 || Math.abs(dx) > 10.5 || Math.abs(a.y - b.y) > 5) continue;
      const side = dx >= 0 ? 1 : -1;
      const push = (10.5 - Math.abs(dx)) * 0.5;
      a.x -= side * push;
      b.x += side * push;
      a.phi -= side * 0.05;
      b.phi += side * 0.05;
      if (race.time - (a.bump ?? -1) > 0.35) {
        a.bump = race.time;
        damage(a, 5, side, emit);
        damage(b, 5, -side, emit);
        emit('bump', a, { side, other: b });
      }
    }
  }
}

export function ranking(race) {
  return [...race.crafts].sort((a, b) =>
    (a.finish ?? Infinity) - (b.finish ?? Infinity) || b.dist - a.dist);
}
