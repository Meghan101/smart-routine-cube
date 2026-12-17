import type { Session } from '@supabase/supabase-js';
import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { arrival, cloud } from './cloud.ts';
import { CubeClient } from './cube-client.ts';

/** Who is signed in. `undefined` while that is still being worked out. */
export function useSession() {
  const [session, setSession] = useState<Session | null | undefined>(cloud ? undefined : null);
  /** True after opening a "reset your password" link, until a new password is saved. */
  const [resetting, setResetting] = useState(false);
  useEffect(() => {
    if (!cloud) return;
    const { data } = cloud.auth.onAuthStateChange((event, next) => {
      setSession(next);
      if (next) arrival.problem = arrival.notice = '';
      if (event === 'PASSWORD_RECOVERY') setResetting(true);
      if (event === 'SIGNED_OUT') setResetting(false);
    });
    return () => data.subscription.unsubscribe();
  }, []);
  return { session, resetting, doneResetting: () => setResetting(false) };
}

const ClientContext = createContext<CubeClient | null>(null);
export const ClientProvider = ClientContext.Provider;

/** The actions available on your cube, such as `saveFace` and `tare`. */
export function useClient(): CubeClient {
  const client = useContext(ClientContext);
  if (!client) throw new Error('useClient needs a ClientProvider');
  return client;
}

/** Connects to this person's cube for as long as they are signed in. */
export function useCube(userId: string) {
  const [client, setClient] = useState(() => new CubeClient(cloud!));
  useEffect(() => {
    const mine = new CubeClient(cloud!);
    setClient(mine);
    void mine.start(userId);
    return () => mine.stop();
  }, [userId]);
  return { client, ...useSyncExternalStore(client.subscribe, client.getView) };
}

export function useNow(intervalMs: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/** Runs a request while tracking whether it is busy and how it ended. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!result?.ok) return;
    const timer = setTimeout(() => setResult(null), 4000);
    return () => clearTimeout(timer);
  }, [result]);

  const run = async (work: () => Promise<unknown>, done = '') => {
    setBusy(true);
    setResult(null);
    try {
      await work();
      if (done) setResult({ ok: true, text: done });
      return true;
    } catch (error) {
      setResult({ ok: false, text: (error as Error).message });
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, result, run };
}
