import { formatTimer } from '../../shared/analytics.ts';
import { TASK_FACES, isTaskFace } from '../../shared/types.ts';
import type { CubeState, TaskFace } from '../../shared/types.ts';

const clip = (text: string, columns: number) => (text.length > columns ? text.slice(0, columns) : text);

/** Splits a name over two short lines, at a space where possible. */
function twoLines(text: string, columns: number): [string, string] {
  if (text.length <= columns) return [text, ''];
  const space = text.lastIndexOf(' ', columns);
  const at = space > 0 ? space : columns;
  return [text.slice(0, at), clip(text.slice(at).trim(), columns)];
}

/** Same layout the sketch draws: 128x64, or 64x128 when the cube lies on its left or right side. */
export function OledScreen({ cube, todayMinutes, now, upright = false }: {
  cube: CubeState; todayMinutes: Record<TaskFace, number>; now: number; upright?: boolean;
}) {
  const { live, faces, openSince } = cube;
  const tall = live.screenRotation % 180 !== 0;
  const [w, h] = tall ? [64, 128] : [128, 64];
  const opacity = 0.45 + (live.brightness / 100) * 0.55;

  let content = null;
  if (isTaskFace(live.face)) {
    const face = faces[live.face];
    const done = todayMinutes[live.face];
    const bar = h - 18;
    content = (
      <g textAnchor="middle">
        {tall ? (
          twoLines(face.name, 10).map((line, i) => <text key={i} x={w / 2} y={17 + i * 11} fontSize="9">{line}</text>)
        ) : (
          <text x={w / 2} y={12} fontSize="9">{clip(face.name, 21)}</text>
        )}
        <text x={w / 2} y={tall ? 60 : 37} fontSize={tall ? 12 : 18} fontWeight="600">
          {formatTimer(openSince === null ? 0 : (now - openSince) / 1000)}
        </text>
        {face.goalMinutes > 0 && (
          <>
            <rect x="4.5" y={bar + 0.5} width={w - 9} height="4" fill="none" stroke="currentColor" />
            <rect x="4" y={bar} width={(w - 8) * Math.min(1, done / face.goalMinutes)} height="5" />
            <text x={w / 2} y={h - 3} fontSize="8">{tall ? `${done}/${face.goalMinutes}m` : `${done} of ${face.goalMinutes} min`}</text>
          </>
        )}
      </g>
    );
  } else if (live.face === 'BACK') {
    content = TASK_FACES.map((id, i) => (
      <g key={id} fontSize="8">
        <text x="1" y={12 + i * 16}>{clip(faces[id].name, 13)}</text>
        <text x="127" y={12 + i * 16} textAnchor="end">{todayMinutes[id]}/{faces[id].goalMinutes}m</text>
      </g>
    ));
  }

  const drawing = (
    <g fill="currentColor" opacity={opacity} fontFamily="var(--font-mono)">{content}</g>
  );
  const label = live.face === 'FRONT' ? 'Cube screen, off' : 'Cube screen preview';
  return upright ? (
    <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label} className="h-full w-full text-sky-100">{drawing}</svg>
  ) : (
    <svg viewBox="0 0 128 64" aria-hidden className="h-full w-full text-sky-100">
      <g transform={`translate(64 32) rotate(${live.screenRotation}) translate(${-w / 2} ${-h / 2})`}>{drawing}</g>
    </svg>
  );
}
