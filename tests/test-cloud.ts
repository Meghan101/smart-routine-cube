// A small stand-in for Supabase, for tests and for trying the app before the real cloud exists.
// The database part is real Postgres (PGlite) running the same migration as the cloud.
// Sign-in is simplified and not secure, so it only ever listens on this computer.
import { PGlite } from '@electric-sql/pglite';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';

const MIGRATIONS = join(import.meta.dirname, '..', 'supabase', 'migrations');

/** What a new Supabase project already contains, including its open default grants. */
const PROJECT = `
  create role anon nologin; create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text unique not null, password text, meta jsonb not null default '{}', confirmed boolean not null default true);
  create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'sub')::uuid $$;
  grant usage on schema auth, public to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant all on functions to anon, authenticated;
  create publication supabase_realtime;`;

interface User { id: string; email: string; password: string | null; meta: Record<string, unknown>; confirmed: boolean }
interface Viewer { socket: WebSocket; topic: string; joinRef: string; userId: string; sent: string }

class HttpError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export class TestCloud {
  db!: PGlite;
  /** Links that would have been emailed, newest last. */
  outbox: { to: string; kind: 'confirm' | 'reset'; link: string }[] = [];
  confirmEmail: boolean;
  #server!: Server;
  #sockets!: WebSocketServer;
  #viewers = new Set<Viewer>();
  #codes = new Map<string, string>();
  #refresh = new Map<string, string>();

  constructor({ confirmEmail = false } = {}) {
    this.confirmEmail = confirmEmail;
  }

  async start(port: number): Promise<void> {
    this.db = await PGlite.create();
    await this.db.exec(PROJECT);
    for (const file of readdirSync(MIGRATIONS).sort()) await this.db.exec(readFileSync(join(MIGRATIONS, file), 'utf8'));
    this.#server = createServer((req, res) => void this.#handle(req, res));
    this.#sockets = new WebSocketServer({ server: this.#server });
    this.#sockets.on('connection', (socket) => this.#connect(socket));
    await new Promise<void>((resolve) => this.#server.listen(port, '127.0.0.1', resolve));
  }

  async stop(): Promise<void> {
    for (const client of this.#sockets.clients) client.terminate();
    this.#server.closeAllConnections();
    await new Promise((resolve) => this.#server.close(resolve));
    await this.db.close();
  }

  /** Runs SQL the way the cloud does for a visitor: as a limited role carrying that person's identity. */
  async as<T>(userId: string | null, sql: string, params: unknown[] = []): Promise<T[]> {
    return this.db.transaction(async (tx) => {
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [userId ? JSON.stringify({ sub: userId, role: 'authenticated' }) : '']);
      await tx.exec(`set local role ${userId ? 'authenticated' : 'anon'}`);
      return (await tx.query<T>(sql, params)).rows;
    });
  }

  async addUser(email: string, meta: Record<string, unknown> = {}, password: string | null = null, confirmed = true): Promise<User> {
    const { rows } = await this.db.query<User>('insert into auth.users (email, password, meta, confirmed) values ($1, $2, $3, $4) returning *', [email, password, meta, confirmed]);
    return rows[0];
  }

  /** Pretends time has passed, by moving everything on record into the past. */
  async pass(userId: string, seconds: number): Promise<void> {
    const back = `- interval '${Number(seconds)} seconds'`;
    await this.db.exec(`
      update public.sessions set started_at = started_at ${back}, ended_at = ended_at ${back} where user_id = '${userId}';
      update public.cubes set face_since = face_since ${back}, open_since = open_since ${back}, last_seen = last_seen ${back}, watched_at = watched_at ${back}, nudged_at = nudged_at ${back} where user_id = '${userId}';`);
  }

  async #find(where: 'id' | 'email', value: string): Promise<User | undefined> {
    return (await this.db.query<User>(`select * from auth.users where ${where} = $1`, [value])).rows[0];
  }

  #userId(req: { headers: IncomingMessage['headers'] }): string | null {
    return readToken(String(req.headers.authorization ?? '').replace(/^Bearer /, ''));
  }

  #session(user: User) {
    const refresh = randomUUID();
    this.#refresh.set(refresh, user.id);
    const exp = Math.floor(Date.now() / 1000) + 3600;
    return { access_token: makeToken(user, exp), token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: refresh, user: publicUser(user) };
  }

  #mail(user: User, kind: 'confirm' | 'reset', back: string): void {
    const code = randomUUID();
    this.#codes.set(code, user.id);
    this.outbox.push({ to: user.email, kind, link: withQuery(back, { code }) });
  }

  async #handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-headers', String(req.headers['access-control-request-headers'] ?? '*'));
    res.setHeader('access-control-allow-methods', '*');
    const send = (status: number, data: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(data === undefined ? undefined : JSON.stringify(data));
    };
    if (req.method === 'OPTIONS') return void res.writeHead(204).end();
    try {
      let text = '';
      for await (const chunk of req) text += chunk;
      const body = text ? JSON.parse(text) : {};
      const fn = url.pathname.match(/^\/rest\/v1\/rpc\/([a-z_]+)$/)?.[1];
      if (fn) {
        const names = Object.keys(body).filter((k) => /^[a-z_]+$/.test(k));
        const args = names.map((name, i) => `${name} => $${i + 1}`).join(', ');
        const [row] = await this.as<{ out: unknown }>(this.#userId(req), `select public.${fn}(${args}) as out`, names.map((n) => body[n]));
        send(200, row.out === '' ? null : row.out);
        return void this.#push();
      }
      if (url.pathname === '/_outbox') return send(200, this.outbox);
      if (url.pathname === '/auth/v1/authorize') return void (await this.#provider(url, res));
      if (url.pathname.startsWith('/auth/v1/')) return send(200, await this.#auth(req, url, body));
      throw new HttpError(404, 'not_found', 'Not found');
    } catch (error) {
      const { status, code, message } = error as Partial<HttpError>;
      if (status) return send(status, { code, error_code: code, msg: message, message });
      const http = /^PT(\d{3})$/.exec(code ?? '')?.[1];
      send(http ? Number(http) : code === '42501' ? 403 : 400, { code, message, details: null, hint: null });
    }
  }

  /** Stands in for the Google or GitHub page: signs in a made-up person and returns at once. */
  async #provider(url: URL, res: ServerResponse): Promise<void> {
    const provider = url.searchParams.get('provider') === 'github' ? 'GitHub' : 'Google';
    const email = `${provider.toLowerCase()}.tester@example.com`;
    const user = (await this.#find('email', email)) ?? (await this.addUser(email, { full_name: `${provider} Tester` }));
    const code = randomUUID();
    this.#codes.set(code, user.id);
    res.writeHead(302, { location: withQuery(url.searchParams.get('redirect_to') ?? '/', { code }) }).end();
  }

  async #auth(req: IncomingMessage, url: URL, body: Record<string, any>): Promise<unknown> {
    const path = url.pathname.slice('/auth/v1/'.length);
    const back = url.searchParams.get('redirect_to') ?? 'http://localhost:5199/';
    if (path === 'settings') return { external: { google: true, github: true, email: true }, disable_signup: false, mailer_autoconfirm: !this.confirmEmail };
    if (path === 'signup') {
      const existing = await this.#find('email', body.email);
      if (existing) {
        if (!this.confirmEmail) throw new HttpError(422, 'user_already_exists', 'User already registered');
        return { ...publicUser(existing), id: randomUUID(), identities: [] };   // gives nothing away, like the real one
      }
      const user = await this.addUser(body.email, body.data ?? {}, hash(body.password), !this.confirmEmail);
      if (!this.confirmEmail) return this.#session(user);
      this.#mail(user, 'confirm', back);
      return publicUser(user);
    }
    if (path === 'token') {
      const grant = url.searchParams.get('grant_type');
      if (grant === 'password') {
        const user = await this.#find('email', body.email);
        if (!user || user.password !== hash(body.password)) throw new HttpError(400, 'invalid_credentials', 'Invalid login credentials');
        if (!user.confirmed) throw new HttpError(400, 'email_not_confirmed', 'Email not confirmed');
        return this.#session(user);
      }
      const [store, given] = grant === 'pkce' ? [this.#codes, body.auth_code] : [this.#refresh, body.refresh_token];
      const id = store.get(given);
      store.delete(given);
      const user = id && (await this.#find('id', id));
      if (!user) throw new HttpError(400, 'bad_code', 'This link has expired or was already used');
      await this.db.query('update auth.users set confirmed = true where id = $1', [user.id]);
      return this.#session(user);
    }
    if (path === 'recover') {
      const user = await this.#find('email', body.email);
      if (user) this.#mail(user, 'reset', back);
      return {};
    }
    if (path === 'logout') return undefined;
    if (path === 'user') {
      const id = this.#userId(req);
      const user = id && (await this.#find('id', id));
      if (!user) throw new HttpError(401, 'no_authorization', 'Not signed in');
      if (req.method === 'PUT' && body.password) await this.db.query('update auth.users set password = $1 where id = $2', [hash(body.password), id]);
      return publicUser(user);
    }
    throw new HttpError(404, 'not_found', 'Not found');
  }

  /** Just enough of the live-updates protocol: [join_ref, ref, topic, event, payload]. */
  #connect(socket: WebSocket): void {
    socket.on('message', (data) => {
      const [joinRef, ref, topic, event, payload] = JSON.parse(String(data));
      const reply = (response: unknown) => socket.send(JSON.stringify([joinRef, ref, topic, 'phx_reply', { status: 'ok', response }]));
      if (event === 'phx_join') {
        const userId = readToken(payload.access_token ?? '');
        const wanted = payload.config?.postgres_changes ?? [];
        reply({ postgres_changes: wanted.map((w: object, i: number) => ({ id: i + 1, ...w })) });
        if (userId) this.#viewers.add({ socket, topic, joinRef, userId, sent: '' });
      } else reply({});
      if (event === 'phx_leave') for (const v of this.#viewers) if (v.socket === socket && v.topic === topic) this.#viewers.delete(v);
    });
    socket.on('close', () => {
      for (const v of this.#viewers) if (v.socket === socket) this.#viewers.delete(v);
    });
  }

  async #push(): Promise<void> {
    for (const v of this.#viewers) {
      const [row] = await this.as<{ row: Record<string, unknown> }>(v.userId, 'select to_jsonb(c) as row from public.cubes c');
      if (!row || row.row.updated_at === v.sent) continue;
      v.sent = String(row.row.updated_at);
      const data = { schema: 'public', table: 'cubes', type: 'UPDATE', commit_timestamp: v.sent, columns: [], record: row.row, old_record: {}, errors: null };
      v.socket.send(JSON.stringify([v.joinRef, null, v.topic, 'postgres_changes', { ids: [1], data }]));
    }
  }
}

const hash = (text: unknown) => createHash('sha256').update(String(text)).digest('hex');
const part = (data: unknown) => Buffer.from(JSON.stringify(data)).toString('base64url');

function withQuery(address: string, query: Record<string, string>): string {
  const url = new URL(address);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  return url.href;
}

function makeToken(user: User, exp: number): string {
  return `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: user.id, email: user.email, role: 'authenticated', aud: 'authenticated', exp })}.${part('test only')}`;
}

function readToken(token: string): string | null {
  try {
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).sub ?? null;
  } catch {
    return null;
  }
}

function publicUser(user: User) {
  const at = new Date().toISOString();
  return {
    id: user.id, aud: 'authenticated', role: 'authenticated', email: user.email, user_metadata: user.meta, app_metadata: {},
    identities: [{ id: user.id }], created_at: at, updated_at: at, ...(user.confirmed && { email_confirmed_at: at }),
  };
}

if (process.argv[1] === import.meta.filename) {
  const port = Number(process.env.TEST_CLOUD_PORT ?? 54321);
  await new TestCloud({ confirmEmail: process.env.CONFIRM_EMAIL === '1' }).start(port);
  console.log(`Test cloud: http://127.0.0.1:${port} (nothing is saved; emails appear at /_outbox)`);
}
