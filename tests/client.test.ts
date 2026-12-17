import { createClient } from '@supabase/supabase-js';
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { DEFAULT_FACES } from '../shared/defaults.ts';
import { CubeClient } from '../src/lib/cube-client.ts';
import { TestCloud } from './test-cloud.ts';

// The dashboard's own client code and the real Supabase library, talking to the test cloud.
const PORT = 54398;
const cloud = new TestCloud();
const PASSWORD = 'correct horse battery';
let n = 0;
let email: string;
const running: { client: CubeClient; supabase: ReturnType<typeof visitor> }[] = [];

const visitor = () => createClient(`http://127.0.0.1:${PORT}`, 'test', { auth: { persistSession: false, autoRefreshToken: false } });

async function until(what: string, check: () => unknown, ms = 6000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.fail(`Timed out waiting: ${what}`);
}

/** Opens a dashboard, as if in a new browser window signed in to this account. */
async function dashboard(address = email) {
  const supabase = visitor();
  const { data, error } = await supabase.auth.signInWithPassword({ email: address, password: PASSWORD });
  assert.equal(error, null);
  const client = new CubeClient(supabase);
  running.push({ client, supabase });
  void client.start(data.user!.id);
  await until('connected', () => client.view.connected && client.view.cube);
  return { client, userId: data.user!.id, live: () => client.view.cube!.live, cube: () => client.view.cube! };
}
const stopAll = async () => {
  for (const { client, supabase } of running.splice(0)) {
    client.stop();
    await supabase.removeAllChannels();
  }
};
const report = async (key: string, face: string) => {
  const raw = face === 'RIGHT' ? [1, 0, 0] : face === 'LEFT' ? [-1, 0, 0] : [0, 0, 1];
  return visitor().rpc('device_report', { p_key: key, p_report: { face, raw, filtered: raw, lux: 300, rssi: -50 } });
};

before(() => cloud.start(PORT));
after(async () => { await stopAll(); await cloud.stop(); });
beforeEach(async () => {
  await stopAll();
  email = `person${++n}@example.com`;
  const { error } = await visitor().auth.signUp({ email, password: PASSWORD });
  assert.equal(error, null);
});

test('wrong passwords are refused, and signed-out visitors get nothing', async () => {
  const { data, error } = await visitor().auth.signInWithPassword({ email, password: 'wrong' });
  assert.equal(error?.code, 'invalid_credentials');
  assert.equal(data.session, null);
  const reply = await visitor().rpc('open_cube');
  assert.match(reply.error!.message, /permission denied/);
});

test('the simulated cube settles before a new side counts, and the cloud hears about it', async () => {
  const { client, live, cube, userId } = await dashboard();
  await until('first session', () => cube().openSince);
  await client.turnTo('LEFT');
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(live().face, 'TOP');
  await until('settled', () => live().face === 'LEFT');
  assert.equal(live().screenRotation, 270);
  await until('saved', async () => (await cloud.as<{ face: string }>(userId, 'select face from public.cubes'))[0].face === 'LEFT');
  assert.ok(Date.now() - cube().openSince! < 5000);
});

test('two open dashboards stay in step without fighting each other', async () => {
  const a = await dashboard();
  const b = await dashboard();
  await a.client.turnTo('RIGHT');
  await until('b follows', () => b.live().face === 'RIGHT');
  const seen = new Set<string>();
  for (let i = 0; i < 30; i++) {
    seen.add(a.live().face).add(b.live().face);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.deepEqual([...seen], ['RIGHT']);
  await b.client.saveFace('TOP', { name: 'Thesis', category: 'reading', goalMinutes: 30, description: '' });
  await until('a sees the new task', () => a.cube().faces.TOP.name === 'Thesis');
});

test("one person's dashboard never shows another person's cube", async () => {
  const mine = await dashboard();
  const other = `other${n}@example.com`;
  await visitor().auth.signUp({ email: other, password: PASSWORD });
  const theirs = await dashboard(other);
  await theirs.client.saveFace('TOP', { name: 'Private', category: 'reading', goalMinutes: 30, description: '' });
  await theirs.client.turnTo('LEFT');
  await until('their cube turned', () => theirs.live().face === 'LEFT');
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.deepEqual([mine.live().face, mine.cube().faces.TOP.name], ['TOP', DEFAULT_FACES.TOP.name]);
});

test('a real cube takes over live, goes offline, and hands back to the simulator', async () => {
  const { client, live, cube, userId } = await dashboard();
  const key = await client.newDeviceKey();
  assert.equal(client.view.deviceKey!.hint, key.slice(-4));
  await report(key, 'RIGHT');
  await until('taken over', () => live().mode === 'device' && live().face === 'RIGHT');
  assert.deepEqual([live().online, live().rssi, Math.round(live().roll)], [true, -50, 90]);
  await assert.rejects(client.useSimulator(), /still connected/);
  await cloud.pass(userId, 120);
  await report(key, 'RIGHT');
  await cloud.pass(userId, 60);
  await client.saveCalibration({ ...cube().calibration, alpha: 0.2 });   // any reload picks up the silence
  await until('offline', () => !live().online);
  assert.equal(cube().openSince, null);
  await client.useSimulator();
  await until('simulator', () => live().mode === 'simulator' && live().online);
  assert.equal(live().face, 'RIGHT');
});

test('taring cancels the off-centre sensor', async () => {
  const { client, cube } = await dashboard();
  await new Promise((resolve) => setTimeout(resolve, 1200));
  await client.tare();
  const { x, y } = cube().calibration.offset;
  assert.ok(Math.abs(x - 0.06) < 0.03 && Math.abs(y + 0.05) < 0.03, `${x} ${y}`);
});

test('bad settings are refused with a reason before they reach the cloud', async () => {
  const { client, cube } = await dashboard();
  const { map } = cube().calibration;
  assert.throws(() => client.saveCalibration({ ...cube().calibration, map: { ...map, RIGHT: map.TOP } }), /TOP and RIGHT/);
  await assert.rejects(client.saveFace('TOP', { ...cube().faces.TOP, name: ' ' }), /Task name/);
});

test('sample history can be added and cleared', async () => {
  const { client, cube } = await dashboard();
  await client.addSampleHistory();
  assert.ok(cube().sessions.length > 100);
  assert.equal(typeof cube().sessions[0].start, 'number');
  await client.clearPractice('sample');
  assert.equal(cube().sessions.filter((s) => s.source === 'sample').length, 0);
});

test('deleting the account signs out a dashboard left open on another device', async () => {
  const other = await dashboard();
  const { supabase } = running.at(-1)!;
  const events: string[] = [];
  supabase.auth.onAuthStateChange((event) => void events.push(event));
  const owner = visitor();
  await owner.auth.signInWithPassword({ email, password: PASSWORD });
  assert.equal((await owner.rpc('delete_account')).error, null);
  await other.client.turnTo('LEFT');   // makes it talk to the cloud now instead of at the next check-in
  await until('signed out', () => events.includes('SIGNED_OUT'));
  assert.equal((await visitor().auth.signInWithPassword({ email, password: PASSWORD })).error?.code, 'invalid_credentials');
});

test('a lost connection is explained in plain words', async () => {
  const supabase = createClient('http://127.0.0.1:9', 'test', { auth: { persistSession: false } });
  const client = new CubeClient(supabase);
  running.push({ client, supabase });
  void client.start('nobody');
  await until('problem shown', () => client.view.problem);
  assert.match(client.view.problem!, /Can't reach the cloud/);
  assert.equal(client.view.connected, false);
});
