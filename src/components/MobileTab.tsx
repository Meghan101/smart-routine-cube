import { useState } from 'react';
import dart from '../../mobile/lib/main.dart?raw';
import { formatTimer } from '../../shared/analytics.ts';
import { CATEGORIES, TASK_FACES, isTaskFace } from '../../shared/types.ts';
import type { CubeState, TaskFace } from '../../shared/types.ts';
import { Code, CopyButton, Panel, Segmented } from './ui.tsx';

export function MobileTab({ cube, todaySeconds, now }: { cube: CubeState; todaySeconds: Record<TaskFace, number>; now: number }) {
  const [view, setView] = useState<'preview' | 'code'>('preview');
  const { live, faces, openSince } = cube;
  const title = isTaskFace(live.face) ? faces[live.face].name : live.face === 'FRONT' ? 'Sleeping' : 'Showing today';

  return (
    <Panel
      title="Phone app"
      hint="A small Flutter app for Android and iPhone that shows the running task and today's goals. This preview uses the same live data."
      actions={
        <>
          <Segmented label="View" value={view} options={[{ value: 'preview', label: 'Preview' }, { value: 'code', label: 'Dart code' }]} onChange={setView} />
          {view === 'code' && <CopyButton text={dart} label="Copy code" />}
        </>
      }
    >
      {view === 'code' ? (
        <Code text={dart} label="Flutter source code" />
      ) : (
        <div className="grid items-center gap-10 md:grid-cols-[18rem_1fr]">
          <div className="mx-auto w-72 rounded-[2.5rem] border-4 border-raised bg-page p-5 pt-8 pb-10">
            <div className="flex items-center justify-between">
              <p className="font-medium">Cube Companion</p>
              <p className="text-xs text-dim">Connected</p>
            </div>
            <div className="mt-5 rounded-xl bg-raised px-4 py-6 text-center">
              <p className="font-medium">{title}</p>
              <p className="mt-2 text-2xl tabular-nums">{openSince === null ? 'Not tracking' : formatTimer((now - openSince) / 1000)}</p>
            </div>
            <p className="mt-5 text-sm font-medium">Today</p>
            {TASK_FACES.map((id) => {
              const { name, goalMinutes, category } = faces[id];
              return (
                <div key={id} className="mt-4 text-xs">
                  <p className="flex justify-between gap-2"><span className="truncate">{name}</span><span className="shrink-0 text-dim tabular-nums">{Math.floor(todaySeconds[id] / 60)} of {goalMinutes} min</span></p>
                  <div className="mt-1.5 h-1 bg-raised">
                    <div className="h-full" style={{ width: `${goalMinutes ? Math.min(100, (todaySeconds[id] / 60 / goalMinutes) * 100) : 0}%`, background: CATEGORIES[category].color }} />
                  </div>
                </div>
              );
            })}
          </div>
          <div className="max-w-md text-sm text-dim">
            <h3 className="text-base font-medium text-ink">Run it on your phone</h3>
            <ol className="mt-3 list-decimal space-y-3 pl-5 marker:text-faint [&_code]:font-mono [&_code]:text-ink">
              <li>Install <a className="text-accent hover:underline" href="https://docs.flutter.dev/get-started" target="_blank" rel="noreferrer">Flutter</a> on your computer and connect the phone.</li>
              <li>In the <code>mobile</code> folder, run <code>flutter run --dart-define-from-file=../.env</code>.</li>
              <li>Sign in with the same account you use here.</li>
            </ol>
            <p className="mt-4">It works from anywhere with internet. The app only reads; change your settings here.</p>
            <p className="mt-4">This website also works in your phone's browser, with nothing to install.</p>
          </div>
        </div>
      )}
    </Panel>
  );
}
