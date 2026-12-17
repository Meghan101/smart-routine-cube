import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_CALIBRATION as CAL } from '../shared/defaults.ts';
import { angles, applyDeadzone, idealVector, mappingConflicts, matchFace, screenRotation, step, tareOffset } from '../shared/orientation.ts';
import type { Pipeline } from '../shared/orientation.ts';
import { FACE_IDS } from '../shared/types.ts';

test('every side is recognised from its own resting position', () => {
  for (const face of FACE_IDS) assert.equal(matchFace(idealVector(face, CAL.map), CAL.map), face);
});

test('a cube balanced on an edge matches nothing', () => {
  assert.equal(matchFace({ x: 0.707, y: 0, z: 0.707 }, CAL.map), null);
});

test('roll follows the side facing up, including upside down', () => {
  const roll = (face: (typeof FACE_IDS)[number]) => Math.round(angles(idealVector(face, CAL.map), CAL.map).roll);
  assert.deepEqual([roll('TOP'), roll('RIGHT'), roll('BOTTOM'), roll('LEFT')], [0, 90, 180, 270]);
  assert.equal(screenRotation('BOTTOM', 'auto'), 180);
  assert.equal(screenRotation('BOTTOM', 90), 90);
});

const start: Pipeline = { filtered: { x: 0, y: 0, z: 1 }, face: 'TOP', candidate: null, candidateSince: 0 };

test('a new side only counts after being held still', () => {
  let p = start;
  let switchedAt = 0;
  let settledAt = 0;
  for (let t = 0; t <= 3000 && !switchedAt; t += 50) {
    p = step(p, { x: 1, y: 0, z: 0 }, CAL, t);
    if (p.candidate && !settledAt) settledAt = t;
    if (p.face === 'RIGHT') switchedAt = t;
  }
  assert.ok(settledAt > 0);
  assert.equal(switchedAt - settledAt, CAL.holdMs);
});

test('a quick knock does not switch sides', () => {
  let p = start;
  for (let t = 0; t < 400; t += 50) p = step(p, { x: 1, y: 0, z: 0 }, CAL, t);
  for (let t = 400; t < 3000; t += 50) p = step(p, { x: 0, y: 0, z: 1 }, CAL, t);
  assert.equal(p.face, 'TOP');
});

test('the filter still reaches its target with the slowest setting and a large deadzone', () => {
  let p: Pipeline = { ...start, filtered: { x: 0, y: 0, z: 0 } };
  const cal = { ...CAL, alpha: 0.05, deadzone: 0.15 };
  for (let t = 0; t < 10_000; t += 50) p = step(p, { x: 0.2, y: 0, z: 0 }, cal, t);
  assert.ok(Math.abs(p.filtered.x - 0.2) < 0.001);
  assert.equal(applyDeadzone({ x: 0.1, y: -0.1, z: 0.5 }, 0.15).z, 0.5);
  assert.equal(applyDeadzone({ x: 0.1, y: -0.1, z: 0.5 }, 0.15).x, 0);
});

test('tare removes a small bias and refuses a tilted cube', () => {
  assert.deepEqual(tareOffset({ x: 0.06, y: -0.05, z: 0.97 }, CAL), { x: 0.06, y: -0.05, z: -0.03 });
  assert.throws(() => tareOffset({ x: 0.6, y: 0, z: 0.8 }, CAL), /not resting flat/);
});

test('two sides on the same axis and direction are reported', () => {
  assert.deepEqual(mappingConflicts(CAL.map), []);
  assert.deepEqual(mappingConflicts({ ...CAL.map, RIGHT: CAL.map.TOP }), [['TOP', 'RIGHT']]);
});
