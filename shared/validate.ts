import { mappingConflicts } from './orientation.ts';
import { CATEGORY_IDS, FACE_IDS } from './types.ts';
import type { Axis, Calibration, Category, FaceConfig, FaceId, Vec3 } from './types.ts';

export class InputError extends Error {}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function object(v: unknown, name: string): Record<string, unknown> {
  if (!isObject(v)) throw new InputError(`${name} must be an object`);
  return v;
}

export function number(v: unknown, name: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
    throw new InputError(`${name} must be a number from ${min} to ${max}`);
  }
  return v;
}

function text(v: unknown, name: string, min: number, max: number): string {
  const s = typeof v === 'string' ? v.trim() : '';
  if (s.length < min || s.length > max) throw new InputError(`${name} must be ${min} to ${max} characters`);
  return s;
}

export function vector(v: unknown, name: string, limit: number): Vec3 {
  const o = object(v, name);
  return { x: number(o.x, `${name}.x`, -limit, limit), y: number(o.y, `${name}.y`, -limit, limit), z: number(o.z, `${name}.z`, -limit, limit) };
}

export function faceId(v: unknown): FaceId {
  if (!(FACE_IDS as readonly unknown[]).includes(v)) throw new InputError(`Face must be one of ${FACE_IDS.join(', ')}`);
  return v as FaceId;
}

export function parseFaceConfig(v: unknown): FaceConfig {
  const o = object(v, 'Face settings');
  if (!(CATEGORY_IDS as readonly unknown[]).includes(o.category)) throw new InputError('Pick an activity category');
  return {
    name: text(o.name, 'Task name', 1, 40),
    category: o.category as Category,
    goalMinutes: Math.round(number(o.goalMinutes, 'Daily goal', 0, 1440)),
    description: text(o.description, 'Description', 0, 160),
  };
}

export function parseCalibration(v: unknown): Calibration {
  const o = object(v, 'Calibration');
  const rawMap = object(o.map, 'map');
  const map = {} as Calibration['map'];
  for (const face of FACE_IDS) {
    const t = object(rawMap[face], `map.${face}`);
    if (t.axis !== 'x' && t.axis !== 'y' && t.axis !== 'z') throw new InputError(`map.${face}.axis must be x, y or z`);
    if (t.sign !== 1 && t.sign !== -1) throw new InputError(`map.${face}.sign must be 1 or -1`);
    map[face] = { axis: t.axis as Axis, sign: t.sign, threshold: number(t.threshold, `map.${face}.threshold`, 0.5, 0.95) };
  }
  const [clash] = mappingConflicts(map);
  if (clash) throw new InputError(`${clash[0]} and ${clash[1]} use the same axis and direction, so the cube can't tell them apart`);
  const screen = o.screen;
  if (screen !== 'auto' && screen !== 0 && screen !== 90 && screen !== 180 && screen !== 270) {
    throw new InputError('screen must be auto, 0, 90, 180 or 270');
  }
  return {
    offset: vector(o.offset, 'offset', 0.5),
    alpha: number(o.alpha, 'alpha', 0.05, 0.5),
    holdMs: Math.round(number(o.holdMs, 'holdMs', 200, 2000)),
    deadzone: number(o.deadzone, 'deadzone', 0, 0.15),
    map,
    screen,
  };
}
