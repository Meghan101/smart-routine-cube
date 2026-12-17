import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { sampleSessions, DEFAULT_CALIBRATION } from '../../shared/defaults.ts';
import { angles, applyDeadzone, brightnessFor, idealVector, screenRotation, tareOffset } from '../../shared/orientation.ts';
import { Simulator } from '../../shared/simulator.ts';
import { isTaskFace } from '../../shared/types.ts';
import type { Calibration, CubeState, FaceConfig, FaceConfigs, FaceId, Session, TaskFace, Vec3 } from '../../shared/types.ts';
import { parseCalibration, parseFaceConfig } from '../../shared/validate.ts';

const TICK_MS = 50;
const SHOW_MS = 250;
const CHECK_IN_MS = 15_000;
const RETRY_MS = 3000;
const DEVICE_QUIET_MS = 25_000;
/** Postgres for "that points at something that doesn't exist": here, a cube for a deleted account. */
const NO_SUCH_ACCOUNT = '23503';

/** A row of the `cubes` table. */
interface CubeRow {
  user_id: string | null;
  mode: 'simulator' | 'device';
  face: FaceId;
  face_since: string;
  open_since: string | null;
  last_seen: string;
  live: { raw?: Vec3; filtered?: Vec3; lux?: number; rssi?: number | null; battery?: number | null };
  calibration: Calibration;
  config_version: number;
  history_version: number;
  nudged_at: string | null;
  updated_at: string;
}
interface Loaded {
  now: string;
  cube: CubeRow;
  faces: FaceConfigs;
  sessions: Session[];
  deviceKey: DeviceKey | null;
}
export interface DeviceKey { hint: string; createdAt: string }
export interface CubeView { cube: CubeState | null; connected: boolean; deviceKey: DeviceKey | null; problem: string | null }

export const explain = (message: string) =>
  /fetch|network|load failed/i.test(message) ? "Can't reach the cloud. Check your internet connection." : message;

/** Keeps one person's cube in step with the cloud, and runs the simulated cube while this page is open. */
export class CubeClient {
  view: CubeView = { cube: null, connected: false, deviceKey: null, problem: null };
  #cloud: SupabaseClient;
  #row: CubeRow | null = null;
  #faces!: FaceConfigs;
  #sessions: Session[] = [];
  #deviceKey: DeviceKey | null = null;
  #sim!: Simulator;
  /** How far this computer's clock is ahead of the cloud's. */
  #skew = 0;
  #recentRaw: Vec3[] = [];
  #reachable = false;
  #live = false;
  #problem: string | null = null;
  #loading: Promise<void> | null = null;
  #checkingIn = false;
  #checkInAgain = false;
  #lastShown = 0;
  #wasOnline = true;
  #stopped = false;
  #timers: ReturnType<typeof setInterval>[] = [];
  #retry: ReturnType<typeof setTimeout> | undefined;
  #channel: RealtimeChannel | null = null;
  #listeners = new Set<() => void>();

  constructor(cloud: SupabaseClient) {
    this.#cloud = cloud;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  getView = (): CubeView => this.view;

  async start(userId: string): Promise<void> {
    this.#channel = this.#cloud
      .channel(`cube-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'cubes', filter: `user_id=eq.${userId}` }, ({ new: row }) => this.#receive(row as CubeRow))
      .subscribe((status) => {
        const live = status === 'SUBSCRIBED';
        // Changes may have been missed while the connection was down.
        if (live && !this.#live && this.#row) void this.#load().catch(() => {});
        this.#live = live;
        this.#show();
      });
    await this.#loadUntilItWorks();
    if (this.#stopped) return;
    this.#timers = [setInterval(() => this.#tick(Date.now()), TICK_MS), setInterval(() => void this.#checkIn(), CHECK_IN_MS)];
    void this.#checkIn();
  }

  stop(): void {
    this.#stopped = true;
    this.#timers.forEach(clearInterval);
    clearTimeout(this.#retry);
    if (this.#channel) void this.#cloud.removeChannel(this.#channel);
    this.#listeners.clear();
  }

  // ---------- Talking to the cloud ----------

  async #call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    const { data, error, status } = await this.#cloud.rpc(fn, args);
    this.#reachable = !error || status >= 400;
    // Deleted from another device. This sign-in would otherwise linger for up to an hour.
    if (error?.code === NO_SUCH_ACCOUNT || (fn === 'dashboard_open' && !error && !(data as CubeRow | null)?.user_id)) {
      void this.#cloud.auth.signOut({ scope: 'local' });
      throw new Error('This account has been deleted.');
    }
    if (error) throw new Error(explain(error.message));
    return data as T;
  }

  async #loadUntilItWorks(): Promise<void> {
    while (!this.#stopped) {
      try {
        await this.#load();
        this.#problem = null;
        return;
      } catch (error) {
        this.#problem = (error as Error).message;
        this.#show();
        await new Promise((resolve) => (this.#retry = setTimeout(resolve, RETRY_MS)));
      }
    }
  }

  /** Fetches everything. Calls that overlap share one request. */
  #load(): Promise<void> {
    return (this.#loading ??= (async () => {
      try {
        const before = Date.now();
        const data = await this.#call<Loaded>('open_cube', { p_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
        this.#skew = (before + Date.now()) / 2 - Date.parse(data.now);
        this.#faces = data.faces;
        this.#sessions = data.sessions;
        this.#deviceKey = data.deviceKey;
        this.#sim ??= new Simulator(data.cube.face, data.cube.calibration.map, this.#local(data.cube.face_since));
        this.#accept(data.cube);
        this.#show();
      } finally {
        this.#loading = null;
      }
    })());
  }

  /** A row pushed by the cloud, or returned by a call. Reloads the rest if it says something else changed. */
  #receive(row: CubeRow): void {
    const old = this.#row;
    if (this.#stopped || !old || !this.#accept(row)) return;
    if (row.config_version !== old.config_version || row.history_version !== old.history_version) void this.#load().catch(() => {});
    this.#show();
  }

  #accept(row: CubeRow): boolean {
    const old = this.#row;
    if (old && Date.parse(row.updated_at) < Date.parse(old.updated_at)) return false;   // arrived late
    this.#row = row;
    if (!old) return true;
    if (JSON.stringify(row.calibration.map) !== JSON.stringify(old.calibration.map)) this.#sim.remap(row.calibration.map);
    const turnedElsewhere = row.face !== old.face && row.face !== this.#sim.face && !this.#checkingIn;
    if (turnedElsewhere || row.mode !== old.mode) this.#sim = new Simulator(row.face, row.calibration.map, this.#local(row.face_since));
    if (row.mode !== old.mode || row.face !== old.face) this.#recentRaw = [];
    if (row.mode === 'device' && row.live.raw && row.last_seen !== old.last_seen) this.#remember(row.live.raw);
    return true;
  }

  /** Says "still here" to the cloud, and which side the simulated cube is on if that changed. */
  async #checkIn(): Promise<void> {
    if (this.#stopped || !this.#row) return;
    if (this.#checkingIn) {
      this.#checkInAgain = true;
      return;
    }
    this.#checkingIn = true;
    let row: CubeRow | null = null;
    try {
      const turned = this.#row.mode === 'simulator' && this.#sim.face !== this.#row.face;
      row = await this.#call<CubeRow>('dashboard_open', { p_face: turned ? this.#sim.face : null });
    } catch {
      this.#show();   // shown as a lost connection; the next check-in tries again
    }
    if (row) this.#receive(row);
    this.#checkingIn = false;
    if (this.#checkInAgain) {
      this.#checkInAgain = false;
      void this.#checkIn();
    }
  }

  // ---------- Building what the screen shows ----------

  #local = (time: string) => Date.parse(time) + this.#skew;

  #remember(raw: Vec3): void {
    this.#recentRaw = [...this.#recentRaw.slice(-19), raw];
  }

  #tick(now: number): void {
    const row = this.#row!;
    if (row.mode === 'simulator') {
      if (this.#sim.tick(now, row.calibration)) {
        this.#recentRaw = [];
        this.#show();
        void this.#checkIn();
      }
      this.#remember(this.#sim.raw);
    } else {
      const online = now - this.#local(row.last_seen) < DEVICE_QUIET_MS;
      // Loading also files away the session the cube was in the middle of.
      if (!online && this.#wasOnline) void this.#load().catch(() => {});
      this.#wasOnline = online;
    }
    if (now - this.#lastShown >= SHOW_MS) this.#show();
  }

  #show(): void {
    this.#lastShown = Date.now();
    this.view = {
      cube: this.#row && this.#compose(this.#row, Date.now()),
      connected: this.#reachable && this.#live,
      deviceKey: this.#deviceKey,
      problem: this.#problem,
    };
    for (const listener of this.#listeners) listener();
  }

  #compose(row: CubeRow, now: number): CubeState {
    const { calibration, live, mode } = row;
    const sim = mode === 'simulator' ? this.#sim : null;
    const face = sim?.face ?? row.face;
    const rest = idealVector(face, calibration.map);
    const filtered = sim?.filtered ?? live.filtered ?? rest;
    const lux = sim?.lux ?? live.lux ?? 0;
    const online = sim !== null || now - this.#local(row.last_seen) < DEVICE_QUIET_MS;
    const faceSince = sim?.faceSince ?? this.#local(row.face_since);
    let openSince: number | null = null;
    if (isTaskFace(face) && online) {
      if (face === row.face && row.open_since) openSince = this.#local(row.open_since);
      else if (sim) openSince = now - faceSince < CHECK_IN_MS ? faceSince : null;   // not confirmed by the cloud yet
    }
    return {
      faces: this.#faces,
      calibration,
      sessions: this.#sessions,
      openSince,
      live: {
        mode, online, face, faceSince, lux,
        settling: sim?.settling ?? null,
        raw: sim?.raw ?? live.raw ?? rest,
        filtered: applyDeadzone(filtered, calibration.deadzone),
        ...angles(filtered, calibration.map),
        brightness: brightnessFor(lux, face),
        screenRotation: screenRotation(face, calibration.screen),
        rssi: live.rssi ?? null,
        battery: live.battery ?? null,
        buzzedAt: Math.max(faceSince, row.nudged_at ? this.#local(row.nudged_at) : 0),
        lastSeen: this.#local(row.last_seen),
      },
    };
  }

  // ---------- Things people can do ----------

  async #change(fn: string, args: Record<string, unknown> = {}): Promise<void> {
    await this.#call(fn, args);
    await this.#load();
  }

  turnTo = async (face: FaceId): Promise<void> => {
    this.#sim.turnTo(face);
  };
  useSimulator = async (): Promise<void> => {
    this.#receive(await this.#call<CubeRow>('use_simulator'));
  };
  saveFace = async (face: TaskFace, config: FaceConfig): Promise<void> => {
    const { name, category, goalMinutes, description } = parseFaceConfig(config);
    await this.#change('save_face', { p_face: face, p_name: name, p_category: category, p_goal_minutes: goalMinutes, p_description: description });
  };
  resetFaces = (): Promise<void> => this.#change('reset_faces');
  saveCalibration = (calibration: Calibration): Promise<void> => this.#change('save_calibration', { p_calibration: parseCalibration(calibration) });
  resetCalibration = (): Promise<void> => this.saveCalibration(DEFAULT_CALIBRATION);
  tare = async (): Promise<void> => {
    const { cube } = this.view;
    if (!cube?.live.online || this.#recentRaw.length < 3) throw new Error('No steady readings yet. Wait a few seconds and try again.');
    const average = (axis: keyof Vec3) => this.#recentRaw.reduce((n, v) => n + v[axis], 0) / this.#recentRaw.length;
    const offset = tareOffset({ x: average('x'), y: average('y'), z: average('z') }, cube.calibration);
    await this.saveCalibration({ ...cube.calibration, offset });
  };
  addSampleHistory = (): Promise<void> => this.#change('add_sample_history', { p_sessions: sampleSessions(Date.now()) });
  clearPractice = (source: 'sample' | 'simulator'): Promise<void> => this.#change('clear_practice', { p_source: source });
  newDeviceKey = async (): Promise<string> => {
    const key = await this.#call<string>('new_device_key');
    await this.#load();
    return key;
  };
}
