import { BatteryMedium, Sun, Vibrate, Wifi } from 'lucide-react';
import { formatDuration, formatTimer } from '../../shared/analytics.ts';
import { facePosition } from '../../shared/orientation.ts';
import { CATEGORIES, FACE_IDS, TASK_FACES, isTaskFace } from '../../shared/types.ts';
import type { CubeState, FaceId, TaskFace } from '../../shared/types.ts';
import { useAction, useClient } from '../lib/hooks.ts';
import { CubeView } from './CubeView.tsx';
import { OledScreen } from './OledScreen.tsx';
import { Button, Dot, Message, Panel } from './ui.tsx';

export function LiveTab({ cube, todaySeconds, now }: { cube: CubeState; todaySeconds: Record<TaskFace, number>; now: number }) {
  const { live, faces, openSince } = cube;
  const { busy, result, run } = useAction();
  const client = useClient();
  const simulated = live.mode === 'simulator';
  const tracking = isTaskFace(live.face) ? faces[live.face] : null;
  const title = tracking?.name ?? (live.face === 'FRONT' ? 'Asleep' : "Showing today's totals");
  const buzzing = now - live.buzzedAt < 900;
  const minutes = Object.fromEntries(TASK_FACES.map((f) => [f, Math.floor(todaySeconds[f] / 60)])) as Record<TaskFace, number>;
  const label = (id: FaceId) => (isTaskFace(id) ? faces[id].name : id === 'FRONT' ? 'Sleep' : 'Dashboard');
  const tall = live.screenRotation % 180 !== 0;

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <Panel className="flex flex-col">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-sm text-dim">{facePosition(live.face)}</p>
            <h2 className="mt-0.5 text-xl font-semibold">{title}</h2>
          </div>
          {openSince !== null && (
            <p className="font-mono text-2xl font-medium tabular-nums" aria-label="Current session">
              {formatTimer((now - openSince) / 1000)}
            </p>
          )}
        </div>

        <CubeView cube={cube} screen={<OledScreen cube={cube} todayMinutes={minutes} now={now} />} />

        <p className="mb-3 min-h-5 text-sm text-dim">
          {live.settling
            ? `Turning to ${label(live.settling)}. It counts once the cube has been still for ${cube.calibration.holdMs} ms.`
            : simulated
              ? 'Pick a side to turn the simulated cube. Drag the cube to look around it.'
              : live.online
                ? 'Turn the real cube to switch tasks.'
                : 'The cube is offline. Time is not being recorded.'}
        </p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
          {FACE_IDS.map((id) => {
            const active = id === live.face;
            return (
              <button
                key={id}
                type="button"
                disabled={!simulated}
                aria-pressed={active}
                onClick={() => run(() => client.turnTo(id))}
                className={`min-w-0 rounded-xl border px-3 py-2.5 text-left transition-colors disabled:cursor-default ${active ? 'border-accent bg-accent/10' : 'border-line bg-well enabled:hover:border-faint'}`}
              >
                <span className={`font-mono text-xs ${active ? 'text-accent' : 'text-dim'}`}>{id}</span>
                <span className="mt-0.5 block text-sm leading-snug">{label(id)}</span>
              </button>
            );
          })}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3 empty:hidden">
          {!simulated && !live.online && (
            <Button disabled={busy} onClick={() => run(client.useSimulator)}>Use the simulator</Button>
          )}
          {result && <Message result={result} />}
        </div>
      </Panel>

      <div className="grid content-start gap-5 sm:grid-cols-2 lg:grid-cols-1">
        <Panel title="Cube screen" hint={live.face === 'FRONT' ? 'Off while the cube is asleep' : live.screenRotation === 0 ? 'Text at its normal angle' : cube.calibration.screen === 'auto' ? `Text turned ${live.screenRotation}° to stay upright` : `Text fixed at ${live.screenRotation}°`}>
          <div className="grid h-52 place-items-center rounded-xl border border-line bg-black">
            <div className={tall ? 'h-48 w-24' : 'h-[120px] w-60'}>
              <OledScreen cube={cube} todayMinutes={minutes} now={now} upright />
            </div>
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
            <Reading icon={<Sun size={16} />} name="Light" value={`${Math.round(live.lux)} lx`} />
            <Reading icon={<Sun size={16} />} name="Brightness" value={`${live.brightness}%`} />
            <Reading icon={<Wifi size={16} />} name="Wi-Fi" value={live.rssi === null ? '–' : `${live.rssi} dBm`} />
            <Reading icon={<BatteryMedium size={16} />} name="Power" value={live.battery === null ? 'USB' : `${live.battery}%`} />
            <Reading icon={<Vibrate size={16} />} name="Vibration" value={buzzing ? 'Buzzing' : 'Idle'} />
          </dl>
        </Panel>

        <Panel title="Today">
          <ul className="space-y-4">
            {TASK_FACES.map((id) => {
              const { name, category, goalMinutes } = faces[id];
              const share = goalMinutes ? Math.min(1, todaySeconds[id] / (goalMinutes * 60)) : 0;
              return (
                <li key={id}>
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="flex min-w-0 items-center gap-2"><Dot color={CATEGORIES[category].color} /><span className="truncate">{name}</span></span>
                    <span className="shrink-0 text-dim tabular-nums">{formatDuration(todaySeconds[id])}{goalMinutes > 0 && ` / ${formatDuration(goalMinutes * 60)}`}</span>
                  </div>
                  {goalMinutes > 0 && (
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-raised">
                      <div className="h-full rounded-full" style={{ width: `${share * 100}%`, background: CATEGORIES[category].color }} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </Panel>
      </div>
    </div>
  );
}

const Reading = ({ icon, name, value }: { icon: React.ReactNode; name: string; value: string }) => (
  <div>
    <dt className="flex items-center gap-1.5 text-faint">{icon}{name}</dt>
    <dd className="mt-0.5 font-mono tabular-nums">{value}</dd>
  </div>
);
