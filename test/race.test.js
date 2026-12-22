import test from 'node:test';
import assert from 'node:assert/strict';
import { createTrack } from '../src/track.js';
import { createRace, stepRace, stepCraft, createCraft, ranking, IDLE, LAPS } from '../src/race.js';
import { PILOTS } from '../src/pilots.js';

const track = createTrack();

test('le tracé est roulable et ne se recoupe pas', () => {
  const radius = 1 / Math.max(...track.samples.map((s) => Math.abs(s.k)));
  assert.ok(radius > 110, `rayon mini ${radius}`);
  let min = Infinity;
  const { samples, count } = track;
  for (let i = 0; i < count; i += 3) {
    for (let j = i + 60; j < count; j += 3) {
      if (count - j + i < 60) continue;
      min = Math.min(min, Math.hypot(samples[i].x - samples[j].x, samples[i].z - samples[j].z));
    }
  }
  assert.ok(min > 200, `écart mini ${min}`);
  console.log(`longueur ${track.length | 0} m, rayon mini ${radius | 0} m, écart mini ${min | 0} m`);
});

test('course complète en pilotage automatique', () => {
  const race = createRace(track, PILOTS, 0);
  race.started = true;
  race.autopilot = true;
  const seen = {};
  while (race.crafts.some((c) => c.finish === null) && race.time < 400) {
    stepRace(race, IDLE, 1 / 120);
    for (const e of race.events.splice(0)) seen[e.type] = (seen[e.type] ?? 0) + 1;
    for (const c of race.crafts) assert.ok(Number.isFinite(c.dist + c.x + c.y + c.v), 'NaN');
  }
  for (const c of ranking(race)) console.log(c.pilot.craft, c.finish?.toFixed(1), c.laps.map((l) => l.toFixed(1)).join(' / '));
  console.log(seen);
  assert.ok(race.crafts.every((c) => c.finish !== null && c.laps.length === LAPS));
  assert.ok(seen.land > 0, 'les tremplins font décoller');
  assert.ok((seen.wreck ?? 0) < 6, "l'IA ne passe pas son temps à exploser");
});

test('surchauffe puis refroidissement', () => {
  const c = createCraft(PILOTS[0], 0, true);
  c.y = track.at(c.dist).y + 2;
  const types = [];
  const emit = (t) => types.push(t);
  for (let i = 0; i < 480; i++) stepCraft(c, { ...IDLE, throttle: 1, boost: true }, 1 / 120, track, emit);
  assert.ok(types.includes('overheat'));
  for (let i = 0; i < 720; i++) stepCraft(c, IDLE, 1 / 120, track, emit);
  assert.equal(c.overheated, false);
});

test('foncer dans la paroi abîme la turbine du bon côté', () => {
  const c = createCraft(PILOTS[0], 0, true);
  Object.assign(c, { dist: 100, x: 0, v: 200, psi: 0.35, phi: 0.35, y: track.at(100).y + 2 });
  for (let i = 0; i < 60; i++) stepCraft(c, { ...IDLE, throttle: 1 }, 1 / 120, track, () => {});
  assert.ok(c.hp[1] < 100 && c.hp[0] === 100);
});

test('un choc frontal fait exploser, un choc rasant non', () => {
  const crash = (phi) => {
    const c = createCraft(PILOTS[0], 0, true);
    const types = [];
    Object.assign(c, { dist: 100, x: 20, v: 220, psi: phi, phi, y: track.at(100).y + 2 });
    for (let i = 0; i < 60; i++) stepCraft(c, { ...IDLE, throttle: 1 }, 1 / 120, track, (t) => types.push(t));
    return types;
  };
  assert.ok(crash(0.8).includes('wreck'));
  assert.ok(!crash(0.2).includes('wreck'));
});

test("un réacteur unique n'a qu'une intégrité", () => {
  const c = createCraft(PILOTS.find((p) => p.craft === 'Enclume'), 0, true);
  Object.assign(c, { dist: 100, x: 20, v: 200, psi: 0.3, phi: 0.3, y: track.at(100).y + 2 });
  for (let i = 0; i < 60; i++) stepCraft(c, { ...IDLE, throttle: 1 }, 1 / 120, track, () => {});
  assert.ok(c.hp[0] < 100);
  assert.equal(c.hp[0], c.hp[1]);
});
