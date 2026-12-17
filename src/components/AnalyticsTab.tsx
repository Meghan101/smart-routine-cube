import { TriangleAlert } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatDuration, summarize } from '../../shared/analytics.ts';
import type { Bucket, Range } from '../../shared/analytics.ts';
import { CATEGORIES, CATEGORY_IDS, TASK_FACES, isTaskFace } from '../../shared/types.ts';
import type { Category, CubeState } from '../../shared/types.ts';
import { Dot, Panel, Segmented } from './ui.tsx';

const RANGES: { value: Range; label: string }[] = [
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
];
type View = 'chart' | 'split' | 'table';
const VIEWS: { value: View; label: string }[] = [
  { value: 'chart', label: 'Over time' },
  { value: 'split', label: 'By task' },
  { value: 'table', label: 'Table' },
];

export function AnalyticsTab({ cube, now }: { cube: CubeState; now: number }) {
  const [range, setRange] = useState<Range>('daily');
  const [view, setView] = useState<View>('chart');
  const { sessions, faces, live, openSince } = cube;
  const minute = Math.floor(now / 60_000) * 60_000;

  const summary = useMemo(() => {
    const open = openSince !== null && openSince < minute && isTaskFace(live.face)
      ? [{ category: faces[live.face].category, start: openSince, end: minute }]
      : [];
    return summarize([...sessions, ...open], faces, range, minute);
  }, [sessions, faces, live.face, openSince, range, minute]);

  const names = Object.fromEntries(
    CATEGORY_IDS.map((c) => {
      const using = TASK_FACES.filter((f) => faces[f].category === c);
      return [c, using.length === 1 ? faces[using[0]].name : CATEGORIES[c].label];
    }),
  ) as Record<Category, string>;
  const shown = CATEGORY_IDS.filter((c) => summary.totals[c] > 0);
  const { consistency, consistencyDelta: delta, drift, startDriftMinutes, balance } = summary;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-3">
        <Segmented label="Period" value={range} options={RANGES} onChange={setRange} />
        <Segmented label="View" value={view} options={VIEWS} onChange={setView} />
      </div>

      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-line bg-line lg:grid-cols-4">
        <Stat name="Total time" value={formatDuration(summary.total)} note={`Across ${summary.days} ${summary.days === 1 ? 'day' : 'days'}`} />
        <Stat name="Daily average" value={formatDuration(summary.pace)} note="Including today so far" />
        <Stat
          name="Goals met"
          value={consistency === null ? '–' : `${Math.round(consistency)}%`}
          note={consistency === null ? 'Needs one full day' : delta === null ? 'Nothing earlier to compare' : Math.round(delta) === 0 ? 'Same as the period before' : `${delta > 0 ? 'Up' : 'Down'} ${Math.abs(Math.round(delta))} ${Math.abs(Math.round(delta)) === 1 ? 'point' : 'points'} on the period before`}
        />
        <Stat
          name="Routine drift"
          value={drift === null ? '–' : `±${Math.round(drift)}%`}
          note={startDriftMinutes === null ? 'Needs two full days' : `Start times vary by ${Math.round(startDriftMinutes)} min`}
        />
      </dl>

      {balance.flagged && (
        <p className="flex items-start gap-3 rounded-xl border border-warn/40 bg-warn/10 p-4 text-sm">
          <TriangleAlert size={18} className="mt-0.5 shrink-0 text-warn" />
          <span>
            <strong className="font-semibold">Not much rest. </strong>
            {balance.ratio === null ? 'You logged focus time but no rest.' : `You logged ${balance.ratio.toFixed(1)} hours of focus for each hour of rest.`}
            {' '}Your goals work out at {balance.planned!.toFixed(1)}.
          </span>
        </p>
      )}

      <Panel title={view === 'split' ? 'Time by task' : 'Time logged'} hint={`Last ${range === 'daily' ? '7 days' : range === 'weekly' ? '4 weeks' : `${summary.buckets.length} months`}`}>
        {shown.length === 0 ? (
          <p className="grid h-64 place-items-center text-sm text-dim">Nothing recorded in this period yet.</p>
        ) : view === 'chart' ? (
          <Columns buckets={summary.buckets} shown={shown} names={names} />
        ) : view === 'split' ? (
          <Split totals={summary.totals} total={summary.total} shown={shown} names={names} />
        ) : (
          <Table buckets={summary.buckets} shown={shown} names={names} />
        )}
      </Panel>

      <Panel title="How these are worked out">
        <dl className="grid gap-6 text-sm sm:grid-cols-3">
          <Explain name="Goals met">For each full day, how much of every daily goal you reached, averaged. Going over on one task doesn't make up for missing another.</Explain>
          <Explain name="Routine drift">How far a typical day strays from your own average time per task. Start times compare when you first begin each task.</Explain>
          <Explain name="Rest warning">Appears when your focus-to-rest ratio is more than 1.5 times what your goals plan for. The cube buzzes at most once an hour.</Explain>
        </dl>
      </Panel>
    </div>
  );
}

const Stat = ({ name, value, note }: { name: string; value: string; note: string }) => (
  <div className="bg-panel p-5">
    <dt className="text-sm text-dim">{name}</dt>
    <dd className="mt-1 text-2xl font-semibold tabular-nums">{value}</dd>
    <dd className="mt-1 text-sm text-faint">{note}</dd>
  </div>
);

const Explain = ({ name, children }: { name: string; children: React.ReactNode }) => (
  <div>
    <dt className="font-medium">{name}</dt>
    <dd className="mt-1 text-dim">{children}</dd>
  </div>
);

interface ChartProps {
  shown: Category[];
  names: Record<Category, string>;
}

/** Round hour steps that give three to five gridlines. */
function axisStep(maxHours: number): number {
  return [0.25, 0.5, 1, 2, 4, 5, 10, 20, 25, 50, 100, 200].find((s) => maxHours / s <= 5) ?? 500;
}

function Columns({ buckets, shown, names }: ChartProps & { buckets: Bucket[] }) {
  const [active, setActive] = useState<number | null>(null);
  const peak = Math.max(...buckets.map((b) => b.total)) / 3600;
  const stepSize = axisStep(peak);
  const top = Math.max(stepSize, Math.ceil(peak / stepSize) * stepSize);
  const ticks = Array.from({ length: Math.round(top / stepSize) + 1 }, (_, i) => i * stepSize);
  const tip = active === null ? null : buckets[active];

  return (
    <>
      <div className="flex gap-3">
        <div aria-hidden className="relative h-64 w-9 shrink-0 text-right text-xs text-faint tabular-nums">
          {ticks.map((t) => (
            <span key={t} className="absolute right-0 translate-y-1/2" style={{ bottom: `${(t / top) * 100}%` }}>{t}h</span>
          ))}
        </div>
        <div className="min-w-0 flex-1">
          <div className="relative h-64">
            {ticks.map((t) => (
              <div key={t} aria-hidden className="absolute inset-x-0 h-px bg-line" style={{ bottom: `${(t / top) * 100}%` }} />
            ))}
            <div className="absolute inset-0 flex">
              {buckets.map((b, i) => (
                <button
                  key={b.start}
                  type="button"
                  aria-label={`${b.detail}: ${formatDuration(b.total)}. ${shown.filter((c) => b.totals[c] > 0).map((c) => `${names[c]} ${formatDuration(b.totals[c])}`).join(', ')}`}
                  onPointerEnter={() => setActive(i)}
                  onPointerLeave={() => setActive(null)}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                  className={`relative flex h-full min-w-0 flex-1 cursor-default flex-col items-center justify-end rounded-md transition-colors ${active === i ? 'bg-white/5' : ''}`}
                >
                  <span className="flex w-6 flex-col-reverse gap-0.5 overflow-hidden rounded-t" style={{ height: `${(b.total / 3600 / top) * 100}%` }}>
                    {shown.filter((c) => b.totals[c] > 0).map((c) => (
                      <span key={c} style={{ flex: `${b.totals[c]} 0 0`, background: CATEGORIES[c].color }} />
                    ))}
                  </span>
                </button>
              ))}
            </div>
            {tip && tip.total > 0 && (
              <div
                className="pointer-events-none absolute top-0 z-10 w-60 rounded-lg max-sm:inset-x-0! max-sm:w-auto border border-line bg-raised p-3 text-sm shadow-xl"
                style={active! < buckets.length / 2 ? { left: `calc(${((active! + 0.5) / buckets.length) * 100}% + 24px)` } : { right: `calc(${(1 - (active! + 0.5) / buckets.length) * 100}% + 24px)` }}
              >
                <p className="text-dim">{tip.detail}</p>
                <p className="mt-0.5 mb-2 text-base font-semibold tabular-nums">{formatDuration(tip.total)}</p>
                {shown.filter((c) => tip.totals[c] > 0).map((c) => (
                  <p key={c} className="mt-1 flex items-center gap-2">
                    <span className="h-0.5 w-3 shrink-0" style={{ background: CATEGORIES[c].color }} />
                    <span className="shrink-0 font-medium tabular-nums">{formatDuration(tip.totals[c])}</span>
                    <span className="truncate text-dim">{names[c]}</span>
                  </p>
                ))}
              </div>
            )}
          </div>
          <div aria-hidden className="mt-2 flex text-xs text-dim">
            {buckets.map((b) => <span key={b.start} className="min-w-0 flex-1 text-center">{b.label}</span>)}
          </div>
        </div>
      </div>
      <ul className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-sm text-dim">
        {shown.map((c) => <li key={c} className="flex items-center gap-2"><Dot color={CATEGORIES[c].color} />{names[c]}</li>)}
      </ul>
    </>
  );
}

function Split({ totals, total, shown, names }: ChartProps & { totals: Record<Category, number>; total: number }) {
  const largest = Math.max(...shown.map((c) => totals[c]));
  return (
    <ul className="space-y-5">
      {[...shown].sort((a, b) => totals[b] - totals[a]).map((c) => (
        <li key={c}>
          <div className="flex justify-between gap-4 text-sm">
            <span>{names[c]}</span>
            <span className="text-dim tabular-nums">{formatDuration(totals[c])} <span className="ml-3 inline-block w-9 text-right font-medium text-ink">{Math.round((totals[c] / total) * 100)}%</span></span>
          </div>
          <div className="mt-2 h-3 rounded-r" style={{ width: `${(totals[c] / largest) * 100}%`, background: CATEGORIES[c].color }} />
        </li>
      ))}
    </ul>
  );
}

function Table({ buckets, shown, names }: ChartProps & { buckets: Bucket[] }) {
  return (
    <div className="overflow-x-auto" tabIndex={0} aria-label="Time logged, as a table">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-line text-left text-dim">
            <th className="py-2 pr-4 font-medium">Period</th>
            {shown.map((c) => <th key={c} className="px-4 py-2 text-right font-medium">{names[c]}</th>)}
            <th className="py-2 pl-4 text-right font-medium">Total</th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {buckets.map((b) => (
            <tr key={b.start} className="border-b border-line last:border-0">
              <th scope="row" className="py-2.5 pr-4 text-left font-normal whitespace-nowrap">{b.detail}</th>
              {shown.map((c) => <td key={c} className="px-4 py-2.5 text-right text-dim">{b.totals[c] ? formatDuration(b.totals[c]) : '–'}</td>)}
              <td className="py-2.5 pl-4 text-right font-medium">{b.total ? formatDuration(b.total) : '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
