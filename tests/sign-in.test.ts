import { createClient } from '@supabase/supabase-js';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { TestCloud } from './test-cloud.ts';

// Email sign-in as a new Supabase project has it: people must confirm their address first.
const PORT = 54397;
const cloud = new TestCloud({ confirmEmail: true });
before(() => cloud.start(PORT));
after(() => cloud.stop());

/** One browser: remembers its own secrets, like localStorage does. */
const browser = () => {
  const kept = new Map<string, string>();
  const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
  return createClient(`http://127.0.0.1:${PORT}`, 'test', { auth: { flowType: 'pkce', autoRefreshToken: false, storage } }).auth;
};
const code = () => new URL(cloud.outbox.at(-1)!.link).searchParams.get('code')!;

test('a new account works only after the emailed link is opened', async () => {
  const auth = browser();
  const account = { email: 'new@example.com', password: 'first password' };
  const { data, error } = await auth.signUp(account);
  assert.deepEqual([error, data.session], [null, null]);
  assert.equal((await auth.signInWithPassword(account)).error?.code, 'email_not_confirmed');
  assert.equal((await auth.exchangeCodeForSession(code())).data.user?.email, account.email);
  assert.equal((await browser().signInWithPassword(account)).error, null);
});

test('signing up again with a known address does not reveal that it exists', async () => {
  const sent = cloud.outbox.length;
  const { data, error } = await browser().signUp({ email: 'new@example.com', password: 'guessing' });
  assert.deepEqual([error, data.session, cloud.outbox.length], [null, null, sent]);
});

test('a reset link works once, only in the browser that asked, and changes the password', async () => {
  const auth = browser();
  const events: string[] = [];
  auth.onAuthStateChange((event) => void events.push(event));
  await auth.resetPasswordForEmail('new@example.com');
  const link = code();
  assert.ok((await browser().exchangeCodeForSession(link)).error);
  assert.equal((await auth.exchangeCodeForSession(link)).error, null);
  assert.ok(events.includes('PASSWORD_RECOVERY'));
  assert.equal((await auth.updateUser({ password: 'second password' })).error, null);
  assert.equal((await browser().signInWithPassword({ email: 'new@example.com', password: 'first password' })).error?.code, 'invalid_credentials');
  assert.equal((await browser().signInWithPassword({ email: 'new@example.com', password: 'second password' })).error, null);
  assert.ok((await auth.exchangeCodeForSession(link)).error);
});
