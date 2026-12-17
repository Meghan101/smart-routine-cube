import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dayStart, focusBalance, formatDuration, formatTimer, summarize, totalsBetween } from '../shared/analytics.ts';
import { DEFAULT_FACES, sampleSessions } from '../shared/defaults.ts';
import type { Category } from '../shared/types.ts';

const NOW = new Date(2026, 11, 17, 18, 0).getTime();
const at = (daysAgo: number, hour: number, minute = 0) => dayStart(NOW, -daysAgo) + (hour * 60 + minute) * 60_000;
const span = (category: Category, start: number, minutes: number) => ({ category, start, end: start + minutes * 60_000 });

test('a session crossing midnight is split between both days', () => {
  const s = [span('coding', at(1, 23, 30), 60)];
  assert.equal(totalsBetween(s, dayStart(NOW, -1), dayStart(NOW)).coding, 1800);
  assert.equal(totalsBetween(s, dayStart(NOW), NOW).coding, 1800);
});

test('days use local time, so early-morning work lands on the right day', () => {
  const { buckets } = summarize([span('coding', at(0, 1), 60)], DEFAULT_FACES, 'daily', NOW);
  assert.equal(buckets.at(-1)!.label, 'Today');
  assert.equal(buckets.at(-1)!.total, 3600);
});

test('periods run oldest to newest and add up to the total', () => {
  const sessions = sampleSessions(NOW);
  for (const range of ['daily', 'weekly', 'monthly'] as const) {
    const s = summarize(sessions, DEFAULT_FACES, range, NOW);
    assert.ok(s.buckets.every((b, i) => i === 0 || b.start === s.buckets[i - 1].end));
    assert.ok(s.buckets.at(-1)!.end > NOW);
    assert.ok(Math.abs(s.buckets.reduce((n, b) => n + b.total, 0) - s.total) < 1);
  }
});

test('meeting every goal at the same time each day is 100% consistent with no drift', () => {
  const sessions = [1, 2, 3, 4, 5, 6].flatMap((d) => [
    span('coding', at(d, 9), 180), span('study', at(d, 13), 120), span('rest', at(d, 15), 60), span('planning', at(d, 16), 45),
  ]);
  const s = summarize(sessions, DEFAULT_FACES, 'daily', NOW);
  assert.equal(s.consistency, 100);
  assert.equal(s.drift, 0);
  assert.equal(s.startDriftMinutes, 0);
  assert.equal(s.consistencyDelta, null);
});

test('half the goal is 50% consistent, and extra time does not hide a missed goal', () => {
  const faces = { ...DEFAULT_FACES, RIGHT: { ...DEFAULT_FACES.RIGHT, goalMinutes: 0 }, BOTTOM: { ...DEFAULT_FACES.BOTTOM, goalMinutes: 0 } };
  const s = summarize([span('coding', at(1, 9), 400)], faces, 'daily', NOW);
  assert.equal(s.consistency, 50);
});

test('drift measures day-to-day variation', () => {
  const s = summarize([span('coding', at(2, 9), 60), span('coding', at(1, 10), 120)], DEFAULT_FACES, 'daily', NOW);
  assert.ok(Math.abs(s.drift! - 100 / 3) < 0.01);
  assert.equal(s.startDriftMinutes, 30);
});

test('no history gives blanks rather than invented numbers', () => {
  const s = summarize([], DEFAULT_FACES, 'weekly', NOW);
  assert.deepEqual([s.total, s.consistency, s.drift, s.balance.flagged], [0, null, null, false]);
});

test('imbalance is flagged only when rest falls well behind plan', () => {
  const totals = { coding: 3 * 3600, study: 2 * 3600, rest: 3600, planning: 2700, reading: 0, workout: 0 };
  assert.equal(focusBalance(totals, DEFAULT_FACES).flagged, false);
  assert.equal(focusBalance({ ...totals, rest: 1200 }, DEFAULT_FACES).flagged, true);
  assert.equal(focusBalance({ ...totals, rest: 0 }, DEFAULT_FACES).flagged, true);
});

test('durations read naturally', () => {
  assert.equal(formatDuration(3900), '1h 05m');
  assert.equal(formatTimer(2435), '40m 35s');
});
