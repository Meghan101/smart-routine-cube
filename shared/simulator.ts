import { idealVector, step } from './orientation.ts';
import type { Pipeline } from './orientation.ts';
import type { Calibration, FaceId, Vec3 } from './types.ts';

/** The simulated sensor is slightly off-centre, like a real one, so "Tare" has something to fix. */
const BIAS: Vec3 = { x: 0.06, y: -0.05, z: -0.03 };

/** A pretend cube. Its readings go through the same filtering as the real one. */
export class Simulator {
  face: FaceId;
  faceSince: number;
  settling: FaceId | null = null;
  raw: Vec3;
  filtered: Vec3;
  lux = 245;
  #target: FaceId;
  #position: Vec3;
  #pipe: Pipeline;

  constructor(face: FaceId, map: Calibration['map'], now: number) {
    const rest = idealVector(face, map);
    this.face = this.#target = face;
    this.faceSince = now;
    this.raw = this.filtered = this.#position = rest;
    this.#pipe = { filtered: rest, face, candidate: null, candidateSince: 0 };
  }

  turnTo(face: FaceId): void {
    this.#target = face;
  }

  /** Starts again from the current side, so a new mapping isn't mistaken for a turn. */
  remap(map: Calibration['map']): void {
    this.#position = idealVector(this.#target, map);
    this.#pipe = { ...this.#pipe, filtered: this.#position, candidate: null, candidateSince: 0 };
  }

  /** Call about 20 times a second. Returns true when the cube has settled on a new side. */
  tick(now: number, calibration: Calibration): boolean {
    const target = idealVector(this.#target, calibration.map);
    const noise = () => (Math.random() + Math.random() + Math.random() - 1.5) * 0.05;
    const each = (fn: (axis: keyof Vec3) => number): Vec3 => ({ x: fn('x'), y: fn('y'), z: fn('z') });
    this.#position = each((a) => this.#position[a] + (target[a] - this.#position[a]) * 0.25);
    this.raw = each((a) => this.#position[a] + BIAS[a] + noise());
    this.#pipe = step(this.#pipe, this.raw, calibration, now);
    this.filtered = this.#pipe.filtered;
    this.settling = this.#pipe.candidate;
    const goal = this.face === 'FRONT' ? 4 : 245;
    this.lux = Math.max(0, this.lux + (goal - this.lux) * 0.1 + noise() * (goal > 50 ? 20 : 2));
    if (this.#pipe.face === this.face) return false;
    this.face = this.#pipe.face;
    this.faceSince = now;
    return true;
  }
}
