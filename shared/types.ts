export const FACE_IDS = ['TOP', 'RIGHT', 'BOTTOM', 'LEFT', 'FRONT', 'BACK'] as const;
export type FaceId = (typeof FACE_IDS)[number];

/**
 * The four sides that track a routine. The active one is the side facing UP.
 * FRONT and BACK are named for the side resting on the desk instead:
 * FRONT = screen down (sleep), BACK = screen up (dashboard).
 */
export const TASK_FACES = ['TOP', 'RIGHT', 'BOTTOM', 'LEFT'] as const;
export type TaskFace = (typeof TASK_FACES)[number];

export const CATEGORY_IDS = ['coding', 'study', 'rest', 'planning', 'reading', 'workout'] as const;
export type Category = (typeof CATEGORY_IDS)[number];

/** Chart order and colours are fixed per category, and checked for colour-blind separation on the dark surface. */
export const CATEGORIES: Record<Category, { label: string; color: string; kind: 'focus' | 'rest' | 'other' }> = {
  coding: { label: 'Coding / Dev', color: '#1f96dc', kind: 'focus' },
  study: { label: 'Study & Research', color: '#a855f7', kind: 'focus' },
  rest: { label: 'Rest & Recharge', color: '#0fa87a', kind: 'rest' },
  planning: { label: 'Focus & Planning', color: '#d28e05', kind: 'focus' },
  reading: { label: 'Reading', color: '#e24d8b', kind: 'focus' },
  workout: { label: 'Workout', color: '#b4552d', kind: 'other' },
};

export interface FaceConfig {
  name: string;
  category: Category;
  goalMinutes: number;
  description: string;
}
export type FaceConfigs = Record<TaskFace, FaceConfig>;

export type Axis = 'x' | 'y' | 'z';
export type Vec3 = Record<Axis, number>;

export interface AxisTrigger {
  axis: Axis;
  sign: 1 | -1;
  threshold: number;
}
export type ScreenMode = 'auto' | 0 | 90 | 180 | 270;

export interface Calibration {
  offset: Vec3;
  alpha: number;
  holdMs: number;
  deadzone: number;
  map: Record<FaceId, AxisTrigger>;
  screen: ScreenMode;
}

export type Source = 'sample' | 'simulator' | 'device';

export interface Session {
  face: TaskFace;
  taskName: string;
  category: Category;
  start: number;
  end: number;
  source: Source;
}

export interface Live {
  mode: 'simulator' | 'device';
  online: boolean;
  face: FaceId;
  faceSince: number;
  /** A side the cube has turned to but not yet rested on long enough to count. */
  settling: FaceId | null;
  raw: Vec3;
  filtered: Vec3;
  roll: number;
  pitch: number;
  lux: number;
  brightness: number;
  screenRotation: number;
  rssi: number | null;
  battery: number | null;
  buzzedAt: number;
  lastSeen: number;
}

export interface CubeState {
  live: Live;
  faces: FaceConfigs;
  calibration: Calibration;
  sessions: Session[];
  /** Start of the session being recorded right now, if any. */
  openSince: number | null;
}

export const isTaskFace = (face: string): face is TaskFace => (TASK_FACES as readonly string[]).includes(face);
