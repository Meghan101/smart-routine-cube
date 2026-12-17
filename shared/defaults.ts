import type { Calibration, FaceConfigs, Session, TaskFace } from './types.ts';

export const DEFAULT_FACES: FaceConfigs = {
  TOP: { name: 'Deep Work & Coding', category: 'coding', goalMinutes: 180, description: 'Programming, firmware and problem solving' },
  RIGHT: { name: 'Study & Research', category: 'study', goalMinutes: 120, description: 'Papers, datasheets and lecture notes' },
  BOTTOM: { name: 'Rest & Meditation', category: 'rest', goalMinutes: 60, description: 'Tea, a walk, time away from screens' },
  LEFT: { name: 'Project Planning & Review', category: 'planning', goalMinutes: 45, description: 'Planning, reviews and note taking' },
};

/**
 * Assumes the MPU6050 lies flat with its printed X arrow pointing to the cube's right
 * side, Y to the back and Z up. An axis reads +1g when it points at the ceiling.
 */
export const DEFAULT_CALIBRATION: Calibration = {
  offset: { x: 0, y: 0, z: 0 },
  alpha: 0.15,
  holdMs: 600,
  deadzone: 0.04,
  map: {
    TOP: { axis: 'z', sign: 1, threshold: 0.75 },
    RIGHT: { axis: 'x', sign: 1, threshold: 0.75 },
    BOTTOM: { axis: 'z', sign: -1, threshold: 0.75 },
    LEFT: { axis: 'x', sign: -1, threshold: 0.75 },
    FRONT: { axis: 'y', sign: 1, threshold: 0.75 },
    BACK: { axis: 'y', sign: -1, threshold: 0.75 },
  },
  screen: 'auto',
};

/** Small seeded generator so the sample history looks the same for everyone. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Made-up history so the charts have something to show. Marked as `sample` and removable in one click. */
export function sampleSessions(now: number, days = 56): Session[] {
  const rand = random(7);
  const plan: [face: TaskFace, startMinute: number, minutes: number][] = [
    ['TOP', 9 * 60, 95],
    ['RIGHT', 11 * 60, 65],
    ['BOTTOM', 12 * 60 + 40, 35],
    ['TOP', 14 * 60, 75],
    ['BOTTOM', 15 * 60 + 45, 20],
    ['RIGHT', 16 * 60 + 30, 50],
    ['LEFT', 18 * 60, 40],
  ];
  const sessions: Session[] = [];
  for (let back = days - 1; back >= 0; back--) {
    const day = new Date(now);
    day.setHours(0, 0, 0, 0);
    day.setDate(day.getDate() - back);
    const weekend = day.getDay() === 0 || day.getDay() === 6;
    plan.forEach(([face, at, minutes]) => {
      const startJitter = (rand() - 0.5) * 36;
      const length = minutes * (weekend ? 0.6 : 1) * (0.78 + rand() * 0.4);
      const start = new Date(day);
      start.setMinutes(Math.round(at + startJitter));
      const end = start.getTime() + Math.round(length) * 60_000;
      if (end > now) return;
      const { name, category } = DEFAULT_FACES[face];
      sessions.push({ face, taskName: name, category, start: start.getTime(), end, source: 'sample' });
    });
  }
  return sessions;
}
