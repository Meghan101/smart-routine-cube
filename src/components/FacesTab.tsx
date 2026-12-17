import { useState } from 'react';
import { CATEGORIES, CATEGORY_IDS, TASK_FACES } from '../../shared/types.ts';
import type { CubeState, FaceConfig, TaskFace } from '../../shared/types.ts';
import { useAction, useClient } from '../lib/hooks.ts';
import { Button, ConfirmButton, Dot, Message, Panel } from './ui.tsx';

const field = 'mt-1.5 w-full rounded-lg border border-line bg-well px-3 py-2 text-ink placeholder:text-faint';

export function FacesTab({ cube }: { cube: CubeState }) {
  const [face, setFace] = useState<TaskFace>('TOP');
  const { busy, result, run } = useAction();
  const client = useClient();
  const { faces } = cube;

  return (
    <Panel
      title="Tasks on each side"
      hint="Four sides track a task. The other two are fixed: screen down puts the cube to sleep, screen up shows today's totals."
      actions={<ConfirmButton disabled={busy} label="Reset all sides" confirm="Replace all four tasks?" onConfirm={() => run(client.resetFaces, 'All four sides are back to the original tasks.')} />}
    >
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {TASK_FACES.map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={id === face}
            onClick={() => setFace(id)}
            className={`rounded-xl border px-4 py-3 text-left transition-colors ${id === face ? 'border-accent bg-accent/10' : 'border-line bg-well hover:border-faint'}`}
          >
            <span className="flex items-center justify-between font-mono text-xs text-dim">{id}<Dot color={CATEGORIES[faces[id].category].color} /></span>
            <span className="mt-1 block text-sm font-medium">{faces[id].name}</span>
            <span className="text-sm text-dim">{faces[id].goalMinutes ? `${faces[id].goalMinutes} min a day` : 'No daily goal'}</span>
          </button>
        ))}
      </div>
      {/* Remounts when you switch sides or the saved values change, so the form never shows stale text. */}
      <FaceForm
        key={face + JSON.stringify(faces[face])}
        face={face}
        saved={faces[face]}
        busy={busy}
        onSave={(config) => run(() => client.saveFace(face, config), `${face} saved.`)}
      />
      <div className="mt-3"><Message result={result} /></div>
    </Panel>
  );
}

function FaceForm({ face, saved, busy, onSave }: { face: TaskFace; saved: FaceConfig; busy: boolean; onSave: (config: FaceConfig) => void }) {
  const [draft, setDraft] = useState(saved);
  const [goal, setGoal] = useState(String(saved.goalMinutes));
  const config = { ...draft, goalMinutes: Number(goal) };
  const edit = (change: Partial<FaceConfig>) => setDraft((prev) => ({ ...prev, ...change }));

  return (
    <form
      className="mt-6 space-y-5 border-t border-line pt-6 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(config);
      }}
    >
      <div className="grid gap-5 sm:grid-cols-[1fr_12rem]">
        <label>
          Task name for {face}
          <input className={field} value={draft.name} maxLength={40} required onChange={(e) => edit({ name: e.target.value })} />
        </label>
        <label>
          Daily goal (minutes)
          <input className={field} type="number" min={0} max={1440} step={1} required value={goal} onChange={(e) => setGoal(e.target.value)} />
        </label>
      </div>
      <fieldset>
        <legend>Category</legend>
        <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {CATEGORY_IDS.map((c) => (
            <label key={c} className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-line bg-well px-3 py-2.5 has-checked:border-accent has-checked:bg-accent/10 has-focus-visible:outline-2 has-focus-visible:outline-accent">
              <input type="radio" name="category" className="sr-only" checked={draft.category === c} onChange={() => edit({ category: c })} />
              <Dot color={CATEGORIES[c].color} />
              {CATEGORIES[c].label}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="block">
        Notes
        <input className={field} value={draft.description} maxLength={160} placeholder="What counts as this task?" onChange={(e) => edit({ description: e.target.value })} />
      </label>
      <Button type="submit" kind="primary" disabled={busy || JSON.stringify(config) === JSON.stringify(saved)}>Save {face}</Button>
    </form>
  );
}
