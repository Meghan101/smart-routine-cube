import { useState } from 'react';
import { mappingConflicts } from '../../shared/orientation.ts';
import { FACE_IDS } from '../../shared/types.ts';
import type { Axis, AxisTrigger, Calibration, CubeState, FaceId, ScreenMode } from '../../shared/types.ts';
import { useAction, useClient } from '../lib/hooks.ts';
import { Button, ConfirmButton, Message, Panel, Segmented, Slider } from './ui.tsx';

const SCREEN: { value: ScreenMode; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 0, label: '0°' },
  { value: 90, label: '90°' },
  { value: 180, label: '180°' },
  { value: 270, label: '270°' },
];
const AXES: Axis[] = ['x', 'y', 'z'];
const sign = (t: AxisTrigger) => `${t.sign > 0 ? '+' : '−'}${t.axis.toUpperCase()}`;
const signed = (n: number) => `${n < 0 ? '−' : '+'}${Math.abs(n).toFixed(2)}`;

export function CalibrationTab({ cube }: { cube: CubeState }) {
  const { live, calibration: saved } = cube;
  // Only unsaved changes are kept here, so a tare or a change made elsewhere still shows up.
  const [edits, setEdits] = useState<Partial<Calibration>>({});
  const [face, setFace] = useState<FaceId>('TOP');
  const { busy, result, run } = useAction();
  const tare = useAction();
  const client = useClient();
  const draft: Calibration = { ...saved, ...edits };
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const conflict = mappingConflicts(draft.map)[0];
  const trigger = draft.map[face];
  const edit = (change: Partial<Calibration>) => setEdits((prev) => ({ ...prev, ...change }));
  const editTrigger = (change: Partial<AxisTrigger>) => edit({ map: { ...draft.map, [face]: { ...trigger, ...change } } });

  const save = async () => {
    if (await run(() => client.saveCalibration(draft), 'Saved. The cube picks this up within a second or two.')) setEdits({});
  };
  const reset = async () => {
    if (await run(client.resetCalibration, 'Back to the original settings.')) setEdits({});
  };

  return (
    <div className="space-y-5">
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel
          title="Motion sensor"
          hint="Gravity on each axis. A cube at rest reads about 1 g on one axis and 0 on the others."
        >
          <div className="space-y-4">
            {AXES.map((axis) => <AxisBar key={axis} axis={axis} raw={live.raw[axis]} filtered={live.filtered[axis]} />)}
          </div>
          <p className="mt-4 text-sm text-faint">Bar: filtered reading. Thin marker: raw reading before correction.</p>
        </Panel>

        <Panel title="Detected side">
          <p className="text-3xl font-semibold">{live.face}</p>
          <p className="mt-1 text-sm text-dim">{live.settling ? `Settling on ${live.settling}…` : live.online ? 'Steady' : 'Cube offline, last known side'}</p>
          <div className="mt-6 border-t border-line pt-5">
            <h3 className="text-sm font-medium">Zero the sensor</h3>
            <p className="mt-1 mb-3 text-sm text-dim">Put the cube on a level surface, leave it still, then press Tare. This cancels a slightly tilted or off-centre sensor.</p>
            <div className="flex flex-wrap items-center gap-4">
              <Button disabled={tare.busy || !live.online} onClick={() => tare.run(client.tare, 'Zeroed.')}>Tare now</Button>
              <span className="font-mono text-xs text-faint">{AXES.map((a) => `${a.toUpperCase()} ${signed(saved.offset[a])}`).join('  ')}</span>
              <Message result={tare.result} />
            </div>
          </div>
        </Panel>
      </div>

      <Panel title="Which reading means which side" hint="Change these if the sensor is mounted a different way round. Turn the cube to a side and watch which axis goes to 1 g.">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {FACE_IDS.map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={id === face}
              onClick={() => setFace(id)}
              className={`rounded-xl border px-3 py-2.5 text-left transition-colors ${id === face ? 'border-accent bg-accent/10' : 'border-line bg-well hover:border-faint'}`}
            >
              <span className="flex justify-between font-mono text-sm"><span>{id}</span><span className="text-accent">{sign(draft.map[id])}</span></span>
              <span className="mt-1 block text-xs text-dim">{id === 'FRONT' ? 'screen down' : id === 'BACK' ? 'screen up' : 'side up'}, {draft.map[id].threshold.toFixed(2)} g</span>
            </button>
          ))}
        </div>
        <div className="mt-5 grid gap-6 md:grid-cols-3">
          <div>
            <p className="mb-2 text-sm">Axis for {face}</p>
            <Segmented label={`Axis for ${face}`} value={trigger.axis} options={AXES.map((a) => ({ value: a, label: a.toUpperCase() }))} onChange={(axis) => editTrigger({ axis })} />
          </div>
          <div>
            <p className="mb-2 text-sm">Direction</p>
            <Segmented label="Direction" value={trigger.sign} options={[{ value: 1, label: 'Positive' }, { value: -1, label: 'Negative' }]} onChange={(s) => editTrigger({ sign: s as 1 | -1 })} />
          </div>
          <Slider label="Trigger level" hint="Higher needs the cube to sit flatter." value={trigger.threshold} display={`${trigger.threshold.toFixed(2)} g`} min={0.5} max={0.95} step={0.01} onChange={(threshold) => editTrigger({ threshold })} />
        </div>
        {conflict && <p className="mt-4 text-sm text-warn">{conflict[0]} and {conflict[1]} both use {sign(draft.map[conflict[0]])}. Give one of them a different axis or direction before saving.</p>}
      </Panel>

      <div className="grid gap-5 lg:grid-cols-3">
        <Panel title="Noise filter" className="lg:col-span-2">
          <div className="grid gap-6 sm:grid-cols-3">
            <Slider label="Smoothing (alpha)" hint="Lower is steadier, higher reacts faster." value={draft.alpha} display={draft.alpha.toFixed(2)} min={0.05} max={0.5} step={0.01} onChange={(alpha) => edit({ alpha })} />
            <Slider label="Hold time" hint="How long a side must stay up to count." value={draft.holdMs} display={`${draft.holdMs} ms`} min={200} max={2000} step={50} onChange={(holdMs) => edit({ holdMs })} />
            <Slider label="Deadzone" hint="Readings below this show as zero." value={draft.deadzone} display={`${draft.deadzone.toFixed(2)} g`} min={0} max={0.15} step={0.01} onChange={(deadzone) => edit({ deadzone })} />
          </div>
        </Panel>
        <Panel title="Screen direction" hint="Auto keeps the text upright as the cube turns. Use a fixed angle if the screen is mounted sideways.">
          <Segmented label="Screen direction" value={draft.screen} options={SCREEN} onChange={(screen) => edit({ screen })} />
        </Panel>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button kind="primary" disabled={busy || !dirty || Boolean(conflict)} onClick={save}>Save calibration</Button>
        {dirty && <Button disabled={busy} onClick={() => setEdits({})}>Discard changes</Button>}
        <ConfirmButton disabled={busy} label="Reset to defaults" confirm="Discard this calibration?" onConfirm={reset} />
        <Message result={result} />
      </div>
    </div>
  );
}

function AxisBar({ axis, raw, filtered }: { axis: Axis; raw: number; filtered: number }) {
  const place = (g: number) => 50 + Math.max(-1.2, Math.min(1.2, g)) * (50 / 1.2);
  const [from, to] = [50, place(filtered)].sort((a, b) => a - b);
  return (
    <div className="grid grid-cols-[1.25rem_1fr_4.5rem] items-center gap-3 font-mono text-sm">
      <span>{axis.toUpperCase()}</span>
      <div className="relative h-2.5 rounded-full bg-raised">
        <div className="absolute inset-y-0 rounded-full bg-accent" style={{ left: `${from}%`, width: `${to - from}%` }} />
        <div className="absolute -inset-y-1 left-1/2 w-px bg-faint" />
        <div className="absolute -inset-y-1 w-0.5 rounded bg-ink" style={{ left: `${place(raw)}%` }} />
      </div>
      <span className="text-right tabular-nums">{signed(filtered)} g</span>
    </div>
  );
}
