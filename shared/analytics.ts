import { CATEGORIES, CATEGORY_IDS, TASK_FACES } from './types.ts';
import type { Category, FaceConfigs, Session } from './types.ts';

export type Range = 'daily' | 'weekly' | 'monthly';
type Span = Pick<Session, 'category' | 'start' | 'end'>;
export type Totals = Record<Category, number>;

export interface Bucket {
  start: number;
  end: number;
  label: string;
  detail: string;
  totals: Totals;
  total: number;
}

export interface Balance {
  ratio: number | null;
  planned: number | null;
  flagged: boolean;
}

export interface Summary {
  buckets: Bucket[];
  totals: Totals;
  total: number;
  days: number;
  pace: number;
  consistency: number | null;
  consistencyDelta: number | null;
  drift: number | null;
  startDriftMinutes: number | null;
  balance: Balance;
}

/** How far the focus-to-rest ratio may exceed the one implied by your goals before it is flagged. */
export const IMBALANCE_FACTOR = 1.5;

const emptyTotals = (): Totals => Object.fromEntries(CATEGORY_IDS.map((c) => [c, 0])) as Totals;
const sum = (t: Totals) => CATEGORY_IDS.reduce((n, c) => n + t[c], 0);
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** Local midnight, shifted by whole days. Uses calendar days so clock changes don't skew it. */
export function dayStart(at: number, shift = 0): number {
  const d = new Date(at);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + shift);
  return d.getTime();
}

/** Seconds per category inside [start, end). Sessions crossing the edge are split. */
export function totalsBetween(sessions: Span[], start: number, end: number): Totals {
  const totals = emptyTotals();
  for (const s of sessions) {
    const overlap = Math.min(s.end, end) - Math.max(s.start, start);
    if (overlap > 0) totals[s.category] += overlap / 1000;
  }
  return totals;
}

const fmt = (at: number, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', options).format(at);

function bucketSpans(range: Range, now: number, first: number): { start: number; end: number; label: string; detail: string }[] {
  if (range === 'daily') {
    return Array.from({ length: 7 }, (_, i) => {
      const start = dayStart(now, i - 6);
      const label = i === 6 ? 'Today' : fmt(start, { weekday: 'short' });
      return { start, end: dayStart(now, i - 5), label, detail: fmt(start, { weekday: 'long', day: 'numeric', month: 'short' }) };
    });
  }
  if (range === 'weekly') {
    return Array.from({ length: 4 }, (_, i) => {
      const start = dayStart(now, (i - 4) * 7 + 1);
      const end = dayStart(now, (i - 3) * 7 + 1);
      const day: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' };
      const span = `${fmt(start, day)} – ${fmt(dayStart(end, -1), day)}`;
      return { start, end, label: i === 3 ? 'Last 7 days' : span, detail: span };
    });
  }
  const today = new Date(now);
  const firstDate = new Date(first);
  const tracked = (today.getFullYear() - firstDate.getFullYear()) * 12 + today.getMonth() - firstDate.getMonth() + 1;
  const count = Math.min(6, Math.max(3, tracked));
  return Array.from({ length: count }, (_, i) => {
    const start = new Date(today.getFullYear(), today.getMonth() - (count - 1 - i), 1).getTime();
    const end = new Date(today.getFullYear(), today.getMonth() - (count - 2 - i), 1).getTime();
    return { start, end, label: fmt(start, { month: 'short' }), detail: fmt(start, { month: 'long', year: 'numeric' }) };
  });
}

export function goalsByCategory(faces: FaceConfigs): Totals {
  const goals = emptyTotals();
  for (const face of TASK_FACES) goals[faces[face].category] += faces[face].goalMinutes * 60;
  return goals;
}

/** Average share of each daily goal that was met, over whole days only. */
function goalConsistency(sessions: Span[], faces: FaceConfigs, days: number[]): number | null {
  const goals = goalsByCategory(faces);
  const tracked = CATEGORY_IDS.filter((c) => goals[c] > 0);
  if (!days.length || !tracked.length) return null;
  const perDay = days.map((day) => {
    const totals = totalsBetween(sessions, day, dayStart(day, 1));
    return mean(tracked.map((c) => Math.min(1, totals[c] / goals[c])));
  });
  return mean(perDay) * 100;
}

/** Typical deviation from your own average: daily time per task (%), and first start of the day (minutes). */
function routineDrift(sessions: Span[], days: number[]): { drift: number | null; startDrift: number | null } {
  let deviation = 0;
  let volume = 0;
  const startDeviations: number[] = [];
  for (const category of CATEGORY_IDS) {
    const mine = sessions.filter((s) => s.category === category);
    const durations: number[] = [];
    const starts: number[] = [];
    for (const day of days) {
      const end = dayStart(day, 1);
      const seconds = totalsBetween(mine, day, end)[category];
      if (seconds > 0) durations.push(seconds);
      const first = Math.min(...mine.filter((s) => s.start >= day && s.start < end).map((s) => s.start));
      if (Number.isFinite(first)) starts.push((first - day) / 60_000);
    }
    if (durations.length >= 2) {
      const avg = mean(durations);
      deviation += durations.reduce((n, d) => n + Math.abs(d - avg), 0);
      volume += durations.reduce((n, d) => n + d, 0);
    }
    if (starts.length >= 2) {
      const avg = mean(starts);
      startDeviations.push(mean(starts.map((s) => Math.abs(s - avg))));
    }
  }
  return {
    drift: volume > 0 ? (deviation / volume) * 100 : null,
    startDrift: startDeviations.length ? mean(startDeviations) : null,
  };
}

export function focusBalance(totals: Totals, faces: FaceConfigs): Balance {
  const split = (t: Totals) => {
    const of = (kind: string) => CATEGORY_IDS.reduce((n, c) => n + (CATEGORIES[c].kind === kind ? t[c] : 0), 0);
    return { focus: of('focus'), rest: of('rest') };
  };
  const actual = split(totals);
  const goal = split(goalsByCategory(faces));
  const planned = goal.focus > 0 && goal.rest > 0 ? goal.focus / goal.rest : null;
  const ratio = actual.rest > 0 ? actual.focus / actual.rest : null;
  const enough = actual.focus >= 3600;
  const flagged = planned !== null && enough && (ratio === null || ratio > planned * IMBALANCE_FACTOR);
  return { ratio, planned, flagged };
}

export function summarize(sessions: Span[], faces: FaceConfigs, range: Range, now: number): Summary {
  const first = sessions.length ? Math.min(...sessions.map((s) => s.start)) : now;
  const buckets = bucketSpans(range, now, first).map((span) => {
    const totals = totalsBetween(sessions, span.start, span.end);
    return { ...span, totals, total: sum(totals) };
  });
  const from = Math.max(buckets[0].start, dayStart(first));
  const totals = totalsBetween(sessions, buckets[0].start, now);
  const total = sum(totals);

  const wholeDays: number[] = [];
  for (let day = from; day < dayStart(now); day = dayStart(day, 1)) wholeDays.push(day);
  const days = wholeDays.length + 1;

  const inRange = sessions.filter((s) => s.end > buckets[0].start);
  const consistency = goalConsistency(inRange, faces, wholeDays);
  const earlier = wholeDays.map((day) => dayStart(day, -wholeDays.length));
  const hasEarlier = earlier.length > 0 && earlier[0] >= dayStart(first);
  const before = hasEarlier ? goalConsistency(sessions, faces, earlier) : null;
  const { drift, startDrift } = routineDrift(inRange, wholeDays);

  return {
    buckets,
    totals,
    total,
    days,
    pace: total / days,
    consistency,
    consistencyDelta: consistency !== null && before !== null ? consistency - before : null,
    drift,
    startDriftMinutes: startDrift,
    balance: focusBalance(totals, faces),
  };
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
}

export function formatTimer(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m ${String(s % 60).padStart(2, '0')}s`;
}
