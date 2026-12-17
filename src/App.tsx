import type { User } from '@supabase/supabase-js';
import { Activity, Box, ChartColumn, Compass, Cpu, SlidersHorizontal, Smartphone } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { dayStart } from '../shared/analytics.ts';
import { isTaskFace } from '../shared/types.ts';
import type { CubeState, Source, TaskFace } from '../shared/types.ts';
import { AccountMenu } from './components/AccountMenu.tsx';
import { AnalyticsTab } from './components/AnalyticsTab.tsx';
import { AuthScreen, NewPasswordScreen } from './components/AuthScreen.tsx';
import { CalibrationTab } from './components/CalibrationTab.tsx';
import { FacesTab } from './components/FacesTab.tsx';
import { FirmwareTab } from './components/FirmwareTab.tsx';
import { LiveTab } from './components/LiveTab.tsx';
import { MobileTab } from './components/MobileTab.tsx';
import { Button, ConfirmButton, Message } from './components/ui.tsx';
import { ClientProvider, useAction, useClient, useCube, useNow, useSession } from './lib/hooks.ts';

const TABS = [
  { id: 'live', label: 'Live cube', icon: Activity },
  { id: 'calibration', label: 'Calibration', icon: Compass },
  { id: 'trends', label: 'Trends', icon: ChartColumn },
  { id: 'tasks', label: 'Tasks', icon: SlidersHorizontal },
  { id: 'firmware', label: 'Firmware', icon: Cpu },
  { id: 'phone', label: 'Phone app', icon: Smartphone },
] as const;

const tabFromHash = () => TABS.find((t) => `#${t.id}` === location.hash)?.id ?? 'live';

/** Nothing behind the sign-in wall loads until someone is signed in. */
export function App() {
  const { session, resetting, doneResetting } = useSession();
  if (session === undefined) return <p className="grid min-h-dvh place-items-center text-sm text-dim">Loading…</p>;
  if (!session) return <AuthScreen />;
  if (resetting) return <NewPasswordScreen onDone={doneResetting} />;
  return <Dashboard key={session.user.id} user={session.user} />;
}

function Dashboard({ user }: { user: User }) {
  const { client, cube, connected, deviceKey, problem } = useCube(user.id);
  const now = useNow(1000);
  const [tab, setTab] = useState(tabFromHash);
  /** A cube key is only ever shown once, so it lives here until the page is closed. */
  const [newKey, setNewKey] = useState<string | null>(null);
  useEffect(() => {
    const update = () => {
      setTab(tabFromHash());
      scrollTo(0, 0);
    };
    addEventListener('hashchange', update);
    return () => removeEventListener('hashchange', update);
  }, []);

  const todaySeconds = useToday(cube, now);
  const status = !cube || !connected ? ['Connecting…', 'bg-warn'] : cube.live.mode === 'simulator' ? ['Simulated cube', 'bg-accent'] : cube.live.online ? ['Cube connected', 'bg-good'] : ['Cube offline', 'bg-warn'];

  return (
    <ClientProvider value={client}>
      <div className="flex min-h-dvh flex-col">
        <header className="sticky top-0 z-20 border-b border-line bg-page">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="flex items-center justify-between gap-4 py-3">
              <h1 className="flex items-center gap-2.5 font-semibold"><Box size={22} className="shrink-0 text-accent" /><span className="max-sm:sr-only">Smart Routine Cube</span></h1>
              <div className="flex items-center gap-4">
                <p role="status" className="flex items-center gap-2 text-sm text-dim"><span className={`size-2 rounded-full ${status[1]}`} />{status[0]}</p>
                <AccountMenu user={user} />
              </div>
            </div>
            <nav aria-label="Sections" className="-mb-px flex gap-1 overflow-x-auto [scrollbar-width:none]">
              {TABS.map(({ id, label, icon: Icon }) => (
                <a
                  key={id}
                  href={`#${id}`}
                  aria-current={id === tab ? 'page' : undefined}
                  className={`flex items-center gap-2 border-b-2 px-3 py-2.5 text-sm whitespace-nowrap outline-offset-[-2px] transition-colors ${id === tab ? 'border-accent text-ink' : 'border-transparent text-dim hover:text-ink'}`}
                >
                  <Icon size={16} />{label}
                </a>
              ))}
            </nav>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">
          {!cube ? (
            <p role="status" className="grid h-80 place-content-center gap-1 text-center text-sm text-dim">{problem ? <>{problem}<br />Trying again…</> : 'Loading your cube…'}</p>
          ) : (
            <>
              <PracticeNotice cube={cube} onTrends={tab === 'trends'} />
              {tab === 'live' && <LiveTab cube={cube} todaySeconds={todaySeconds} now={now} />}
              {tab === 'calibration' && <CalibrationTab cube={cube} />}
              {tab === 'trends' && <AnalyticsTab cube={cube} now={now} />}
              {tab === 'tasks' && <FacesTab cube={cube} />}
              {tab === 'firmware' && <FirmwareTab deviceKey={deviceKey} newKey={newKey} onNewKey={setNewKey} />}
              {tab === 'phone' && <MobileTab cube={cube} todaySeconds={todaySeconds} now={now} />}
            </>
          )}
        </main>

        <footer className="border-t border-line py-5 text-center text-xs text-faint">ESP32 · MPU6050 · SSD1306 · LDR</footer>
      </div>
    </ClientProvider>
  );
}

/** Says when the history isn't real, and offers made-up history to someone who has little of their own. */
function PracticeNotice({ cube, onTrends }: { cube: CubeState; onTrends: boolean }) {
  const { busy, result, run } = useAction();
  const client = useClient();
  const has = (source: Source) => cube.sessions.some((s) => s.source === source);
  const [sample, simulated] = [has('sample'), has('simulator')];
  const offerSample = onTrends && !sample && !has('device');
  if (!sample && !simulated && !offerSample) return null;
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-panel px-4 py-3 text-sm text-dim">
      <p>{offerSample ? "You don't have much history yet. Sample data shows what the charts look like, and you can clear it again." : sample ? 'The history includes made-up sample data.' : 'The history includes time from the simulated cube.'}</p>
      <div className="flex items-center gap-3">
        {result && <Message result={result} />}
        {offerSample && <Button disabled={busy} onClick={() => run(client.addSampleHistory)}>Add sample data</Button>}
        {(sample || simulated) && (
          <ConfirmButton disabled={busy} label={sample ? 'Clear sample data' : 'Clear simulated time'} confirm="Clear it for good?" onConfirm={() => run(() => client.clearPractice(sample ? 'sample' : 'simulator'))} />
        )}
      </div>
    </div>
  );
}

/** Seconds per side since midnight, including the session in progress. */
function useToday(cube: CubeState | null, now: number): Record<TaskFace, number> {
  const from = dayStart(now);
  const sessions = cube?.sessions;
  const finished = useMemo(() => {
    const totals: Record<TaskFace, number> = { TOP: 0, RIGHT: 0, BOTTOM: 0, LEFT: 0 };
    for (const s of sessions ?? []) if (s.end > from) totals[s.face] += (s.end - Math.max(s.start, from)) / 1000;
    return totals;
  }, [sessions, from]);
  if (!cube || cube.openSince === null || !isTaskFace(cube.live.face)) return finished;
  return { ...finished, [cube.live.face]: finished[cube.live.face] + Math.max(0, now - Math.max(cube.openSince, from)) / 1000 };
}
