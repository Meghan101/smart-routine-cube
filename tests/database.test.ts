import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { DEFAULT_CALIBRATION, DEFAULT_FACES, sampleSessions } from '../shared/defaults.ts';
import { TestCloud } from './test-cloud.ts';

// Runs the real migration on real Postgres, as the same limited roles the cloud uses.
const cloud = new TestCloud();
let ana: string;
let ben: string;
let n = 0;

before(() => cloud.start(54399));
after(() => cloud.stop());
beforeEach(async () => {
  n++;
  ana = (await cloud.addUser(`ana${n}@example.com`)).id;
  ben = (await cloud.addUser(`ben${n}@example.com`)).id;
  await cloud.as(ana, 'select public.open_cube()');
  await cloud.as(ben, 'select public.open_cube()');
});

const call = async <T = any>(who: string | null, sql: string, params: unknown[] = []): Promise<T> => (await cloud.as<{ out: T }>(who, `select ${sql} as out`, params))[0].out;
const open = (who: string) => call(who, `public.open_cube('UTC')`);
const key = (who: string) => call<string>(who, 'public.new_device_key()');
const report = (k: string, face: string, extra = {}) =>
  call(null, 'public.device_report($1, $2)', [k, { face, raw: [0, 0, 1], filtered: [0, 0, 1], lux: 300, rssi: -50, ...extra }]);

/** A fixed zone this many hours behind UTC. */
const zone = (hours: number) => `Etc/GMT${hours > 0 ? `+${hours}` : hours}`;

test('a new account gets its own cube with the same defaults as the app', async () => {
  const { cube, faces, sessions, deviceKey } = await open(ana);
  assert.deepEqual(faces, DEFAULT_FACES);
  assert.deepEqual(cube.calibration, DEFAULT_CALIBRATION);
  assert.deepEqual([cube.mode, cube.face, sessions.length, deviceKey], ['simulator', 'TOP', 0, null]);
});

test('people only ever see their own rows', async () => {
  await call(ana, 'public.add_sample_history($1)', [sampleSessions(Date.now())]);
  for (const table of ['cubes', 'faces', 'sessions']) {
    const mine = await cloud.as<{ user_id: string }>(ana, `select user_id from public.${table}`);
    assert.ok(mine.length > 0 && mine.every((r) => r.user_id === ana), table);
    const theirs = await cloud.as(ben, `select * from public.${table} where user_id = $1`, [ana]);
    assert.equal(theirs.length, 0, table);
    await assert.rejects(cloud.as(null, `select * from public.${table}`), /permission denied/, `${table} signed out`);
  }
  assert.equal((await open(ben)).sessions.length, 0);
});

test('nobody can write to the tables directly or read key fingerprints', async () => {
  await key(ana);
  for (const sql of [
    `update public.cubes set face = 'LEFT'`,
    `delete from public.sessions`,
    `update public.faces set name = 'x'`,
    `insert into public.sessions (user_id, face, task_name, category, started_at, ended_at, source) values ('${ana}', 'TOP', 'x', 'rest', now() - interval '1 hour', now(), 'device')`,
    `select * from public.device_keys`,
    `select private.close_session('${ana}', now())`,
  ]) await assert.rejects(cloud.as(ben, sql), /permission denied/, sql);
});

test('signed-out visitors cannot use any dashboard function', async () => {
  for (const fn of ['open_cube()', 'dashboard_open()', 'use_simulator()', 'reset_faces()', `clear_practice('sample')`, 'new_device_key()', `save_calibration('{}')`, `add_sample_history('[]')`, `save_face('TOP', 'x', 'rest', 1, '')`, 'delete_account()']) {
    await assert.rejects(call(null, `public.${fn}`), /permission denied/, fn);
  }
});

test('changing your tasks leaves everyone else alone, and bad values are refused', async () => {
  const save = (who: string, face: string, name: string, goal = 90) => call(who, `public.save_face($1, $2, 'reading', $3, '')`, [face, name, goal]);
  await save(ana, 'TOP', '  Thesis ');
  assert.equal((await open(ana)).faces.TOP.name, 'Thesis');
  assert.equal((await open(ben)).faces.TOP.name, DEFAULT_FACES.TOP.name);
  await assert.rejects(save(ana, 'TOP', '   '), /check constraint/);
  await assert.rejects(save(ana, 'TOP', 'x', 5000), /check constraint/);
  await assert.rejects(save(ana, 'FRONT', 'x'), /Only TOP/);
  await call(ana, 'public.reset_faces()');
  assert.deepEqual((await open(ana)).faces, DEFAULT_FACES);
});

test('a real cube needs a valid key, and a new key replaces the old one', async () => {
  await assert.rejects(report('cube_guess', 'TOP'), /Unknown cube key/);
  const first = await key(ana);
  const reply = await report(first, 'RIGHT', { version: -1 });
  assert.equal(reply.config.tasks.RIGHT.name, DEFAULT_FACES.RIGHT.name);
  assert.equal((await report(first, 'RIGHT', { version: reply.version })).config, undefined);
  assert.equal((await open(ana)).cube.mode, 'device');
  assert.equal((await open(ben)).cube.mode, 'simulator');
  const second = await key(ana);
  await assert.rejects(report(first, 'TOP'), /Unknown cube key/);
  await report(second, 'TOP');
  const stored = await cloud.db.query('select * from public.device_keys');
  assert.ok(!JSON.stringify(stored.rows).includes(second));
});

test('bad readings are refused', async () => {
  const k = await key(ana);
  await assert.rejects(report(k, 'UP'), /Unknown side/);
  await assert.rejects(report(k, 'TOP', { raw: [0, 0, 99] }), /out of range/);
  await assert.rejects(report(k, 'TOP', { raw: ['1', 0, 0] }), /not a number/);
  await assert.rejects(report(k, 'TOP', { lux: null }), /not a number/);
});

test('turning the cube logs the time on the old side, and short turns are dropped', async () => {
  const k = await key(ana);
  await report(k, 'TOP');
  for (let i = 0; i < 6; i++) { await cloud.pass(ana, 10); await report(k, 'TOP'); }
  await report(k, 'LEFT');
  await cloud.pass(ana, 5);
  await report(k, 'FRONT');
  const { sessions, cube } = await open(ana);
  assert.deepEqual(sessions.map((s: any) => [s.face, s.source, Math.round((s.end - s.start) / 1000)]), [['TOP', 'device', 60]]);
  assert.equal(cube.open_since, null);
});

test('time stops at the last reading when the cube goes quiet', async () => {
  const k = await key(ana);
  await report(k, 'RIGHT');
  for (let i = 0; i < 3; i++) { await cloud.pass(ana, 10); await report(k, 'RIGHT'); }
  await cloud.pass(ana, 3600);
  const { sessions, cube } = await open(ana);
  assert.deepEqual(sessions.map((s: any) => Math.round((s.end - s.start) / 1000)), [30]);
  assert.equal(cube.open_since, null);
  await report(k, 'RIGHT');
  assert.equal((await open(ana)).sessions.length, 1);
});

test('the simulator steps aside for a connected cube and can take over again later', async () => {
  const k = await key(ana);
  await report(k, 'BOTTOM');
  assert.equal((await call(ana, `public.dashboard_open('LEFT')`)).face, 'BOTTOM');
  await assert.rejects(call(ana, 'public.use_simulator()'), /still connected/);
  await cloud.pass(ana, 30);
  const row = await call(ana, 'public.use_simulator()');
  assert.deepEqual([row.mode, row.face], ['simulator', 'BOTTOM']);
});

test('the cube reports every second while watched, and slows down when nobody is looking', async () => {
  const k = await key(ana);
  assert.equal((await report(k, 'TOP')).every, 10000);
  await call(ana, 'public.dashboard_open()');
  assert.equal((await report(k, 'TOP')).every, 1000);
  await cloud.pass(ana, 60);
  assert.equal((await report(k, 'TOP')).every, 10000);
});

test('a low-rest day buzzes once an hour, and never during rest', async () => {
  const k = await key(ana);
  const now = Date.now();
  // Pick a zone where it is past noon, so two hours of focus can't reach back into yesterday.
  await call(ana, 'public.open_cube($1)', [zone(new Date(now).getUTCHours() - 12)]);
  await call(ana, 'public.add_sample_history($1)', [[{ face: 'TOP', taskName: 'x', category: 'coding', start: now - 7200_000, end: now - 60_000 }]]);
  assert.equal((await report(k, 'TOP')).buzz, true);
  assert.equal((await report(k, 'TOP')).buzz, false);
  await cloud.db.query(`update public.cubes set nudged_at = now() - interval '61 minutes' where user_id = $1`, [ana]);
  assert.equal((await report(k, 'BOTTOM')).buzz, false);
  assert.equal((await report(k, 'TOP')).buzz, true);
});

test("today's totals use the person's own time zone", async () => {
  const k = await key(ana);
  const now = Date.now();
  const hour = new Date(now).getUTCHours();
  await call(ana, 'public.add_sample_history($1)', [[{ face: 'LEFT', taskName: 'x', category: 'planning', start: now - 3 * 3600_000, end: now - 2 * 3600_000 }]]);
  await call(ana, 'public.open_cube($1)', [zone(hour - 12)]);   // past noon there, so it was this morning
  assert.equal((await report(k, 'FRONT')).today.LEFT, 60);
  await call(ana, 'public.open_cube($1)', [zone(hour > 13 ? hour - 25 : hour - 1)]);   // past 1 am there, so it was yesterday
  assert.equal((await report(k, 'FRONT')).today.LEFT, 0);
  await call(ana, `public.open_cube('Not/AZone')`);   // ignored, not an error
});

test('clearing sample history keeps time from a real cube', async () => {
  const k = await key(ana);
  await report(k, 'TOP');
  for (let i = 0; i < 2; i++) { await cloud.pass(ana, 10); await report(k, 'TOP'); }
  await report(k, 'FRONT');
  await call(ana, 'public.add_sample_history($1)', [sampleSessions(Date.now())]);
  assert.ok((await open(ana)).sessions.length > 100);
  await call(ana, `public.clear_practice('device')`);
  await call(ana, `public.clear_practice('sample')`);
  assert.deepEqual((await open(ana)).sessions.map((s: any) => s.source), ['device']);
});

test('deleting your account removes everything of yours and nothing of anyone else', async () => {
  const keys = { ana: await key(ana), ben: await key(ben) };
  for (const who of [ana, ben]) await call(who, 'public.add_sample_history($1)', [sampleSessions(Date.now())]);
  const rows = async (who: string) => {
    const tables = ['public.cubes', 'public.faces', 'public.sessions', 'public.device_keys'].map((t) => `(select count(*)::int from ${t} where user_id = $1)`);
    return Object.values((await cloud.db.query<Record<string, number>>(`select (select count(*)::int from auth.users where id = $1) as u, ${tables.map((t, i) => `${t} as t${i}`)}`, [who])).rows[0]);
  };
  const bens = await rows(ben);
  assert.ok(bens.every((n) => n > 0));
  await call(ana, 'public.delete_account()');
  assert.deepEqual(await rows(ana), [0, 0, 0, 0, 0]);
  assert.deepEqual(await rows(ben), bens);
  await assert.rejects(report(keys.ana, 'TOP'), /Unknown cube key/);
  await report(keys.ben, 'TOP');
  await assert.rejects(open(ana), /foreign key/, 'a leftover sign-in must not bring the cube back');
  assert.deepEqual(await rows(ana), [0, 0, 0, 0, 0]);
});
