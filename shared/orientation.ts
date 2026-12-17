import { FACE_IDS, isTaskFace } from './types.ts';
import type { Axis, Calibration, FaceId, Vec3 } from './types.ts';

// The same steps run in the ESP32 sketch. Keep the two in sync.

export interface Pipeline {
  filtered: Vec3;
  face: FaceId;
  candidate: FaceId | null;
  candidateSince: number;
}

const AXES: Axis[] = ['x', 'y', 'z'];
const eachAxis = (fn: (axis: Axis) => number): Vec3 => ({ x: fn('x'), y: fn('y'), z: fn('z') });

/** Gravity reading the sensor should give when the cube rests perfectly on this side. */
export function idealVector(face: FaceId, map: Calibration['map']): Vec3 {
  return eachAxis((axis) => (map[face].axis === axis ? map[face].sign : 0));
}

/** The best matching side, or null while the cube is tilted between sides. */
export function matchFace(v: Vec3, map: Calibration['map']): FaceId | null {
  let best: FaceId | null = null;
  let bestG = 0;
  for (const face of FACE_IDS) {
    const { axis, sign, threshold } = map[face];
    const g = v[axis] * sign;
    if (g >= threshold && g > bestG) {
      best = face;
      bestG = g;
    }
  }
  return best;
}

/** Offset, low-pass filter, then require a steady match for `holdMs` before switching sides. */
export function step(prev: Pipeline, raw: Vec3, cal: Calibration, now: number): Pipeline {
  const filtered = eachAxis((a) => prev.filtered[a] + cal.alpha * (raw[a] - cal.offset[a] - prev.filtered[a]));
  const match = matchFace(filtered, cal.map);
  if (match === null || match === prev.face) return { filtered, face: prev.face, candidate: null, candidateSince: 0 };
  if (match !== prev.candidate) return { filtered, face: prev.face, candidate: match, candidateSince: now };
  if (now - prev.candidateSince < cal.holdMs) return { ...prev, filtered };
  return { filtered, face: match, candidate: null, candidateSince: 0 };
}

/** Deadzone is for display only: feeding it back into the filter would make small readings stick at zero. */
export const applyDeadzone = (v: Vec3, deadzone: number): Vec3 => eachAxis((a) => (Math.abs(v[a]) < deadzone ? 0 : v[a]));

/** Roll is the turn around the front-to-back line (TOP 0°, RIGHT 90°, BOTTOM 180°, LEFT 270°). */
export function angles(v: Vec3, map: Calibration['map']): { roll: number; pitch: number } {
  const g = (face: FaceId) => v[map[face].axis] * map[face].sign;
  const up = g('TOP');
  const right = g('RIGHT');
  const roll = (Math.atan2(right, up) * 180) / Math.PI;
  const pitch = (Math.atan2(g('FRONT'), Math.hypot(up, right)) * 180) / Math.PI;
  return { roll: (roll + 360) % 360, pitch };
}

const FACE_ROTATION: Record<FaceId, number> = { TOP: 0, RIGHT: 90, BOTTOM: 180, LEFT: 270, FRONT: 0, BACK: 0 };

/** Clockwise turn that keeps the text on the cube's screen upright. The dashboard needs the full width, so it stays landscape. */
export function screenRotation(face: FaceId, mode: Calibration['screen']): number {
  const turn = mode === 'auto' ? FACE_ROTATION[face] : mode;
  return face === 'BACK' && turn % 180 !== 0 ? 0 : turn;
}

export const brightnessFor = (lux: number, face: FaceId): number =>
  face === 'FRONT' ? 0 : Math.round(Math.min(100, Math.max(20, (lux / 500) * 100)));

/** Zero offset from readings taken while the cube rests flat. Throws if it clearly isn't flat. */
export function tareOffset(raw: Vec3, cal: Calibration): Vec3 {
  let face: FaceId = 'TOP';
  for (const f of FACE_IDS) if (raw[cal.map[f].axis] * cal.map[f].sign > raw[cal.map[face].axis] * cal.map[face].sign) face = f;
  const ideal = idealVector(face, cal.map);
  const offset = eachAxis((a) => Math.round((raw[a] - ideal[a]) * 1000) / 1000);
  if (AXES.some((a) => Math.abs(offset[a]) > 0.25)) {
    throw new Error('The cube is not resting flat. Put it on a level surface, leave it still and try again.');
  }
  return offset;
}

/** Sides that share the same axis and direction can't be told apart. Returns those pairs. */
export function mappingConflicts(map: Calibration['map']): [FaceId, FaceId][] {
  const seen = new Map<string, FaceId>();
  const conflicts: [FaceId, FaceId][] = [];
  for (const face of FACE_IDS) {
    const key = `${map[face].axis}${map[face].sign}`;
    const other = seen.get(key);
    if (other) conflicts.push([other, face]);
    else seen.set(key, face);
  }
  return conflicts;
}

export const facePosition = (face: FaceId): string =>
  isTaskFace(face) ? `${face} side up` : face === 'FRONT' ? 'Screen down' : 'Screen up';
