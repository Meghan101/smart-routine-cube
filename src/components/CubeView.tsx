import { useRef, useState } from 'react';
import type { PointerEvent, ReactNode } from 'react';
import { CATEGORIES } from '../../shared/types.ts';
import type { CubeState, FaceId, TaskFace } from '../../shared/types.ts';

const SIZE = 220;
const HOME = { yaw: -24, pitch: -34 };

/** Where each side sits, and the turn that makes its text readable once that side is on top. */
const SIDES: Record<FaceId, { place: string; text: number }> = {
  TOP: { place: 'rotateX(90deg)', text: 0 },
  RIGHT: { place: 'rotateY(90deg)', text: 90 },
  BOTTOM: { place: 'rotateX(-90deg)', text: 180 },
  LEFT: { place: 'rotateY(-90deg)', text: -90 },
  FRONT: { place: '', text: 0 },
  BACK: { place: 'rotateY(180deg)', text: 180 },
};
const TILT: Partial<Record<FaceId, number>> = { FRONT: -90, BACK: 90 };
const ROLL: Record<FaceId, number> = { TOP: 0, RIGHT: -90, BOTTOM: -180, LEFT: -270, FRONT: 0, BACK: 0 };

export function CubeView({ cube, screen }: { cube: CubeState; screen: ReactNode }) {
  const { live, faces } = cube;
  const [view, setView] = useState(HOME);
  const drag = useRef<{ x: number; y: number; view: typeof HOME } | null>(null);

  // Take the short way round instead of spinning back through every side.
  const roll = useRef(ROLL[live.face]);
  roll.current += ((((ROLL[live.face] - roll.current) % 360) + 540) % 360) - 180;

  const down = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, view };
  };
  const move = (e: PointerEvent) => {
    if (!drag.current) return;
    const { x, y, view: from } = drag.current;
    setView({ yaw: from.yaw + (e.clientX - x) * 0.5, pitch: Math.max(-85, Math.min(85, from.pitch - (e.clientY - y) * 0.5)) });
  };
  const up = () => {
    drag.current = null;
  };

  const side = (id: FaceId, content: ReactNode, color: string) => {
    const active = id === live.face && id !== 'FRONT' && id !== 'BACK';
    return (
      <div
        key={id}
        className="cube-side border"
        style={{
          transform: `${SIDES[id].place} translateZ(${SIZE / 2}px)`,
          borderColor: active ? color : '#34373f',
          background: active ? `color-mix(in oklab, ${color} 26%, #14161b)` : '#16181d',
        }}
      >
        <div className="grid w-full place-items-center px-4 text-center" style={{ transform: `rotate(${SIDES[id].text}deg)` }}>
          {content}
        </div>
      </div>
    );
  };
  const task = (id: TaskFace) =>
    side(
      id,
      <>
        <span className="text-lg leading-snug font-semibold text-balance">{faces[id].name}</span>
        <span className="mt-1.5 text-sm text-dim">{faces[id].goalMinutes ? `${faces[id].goalMinutes} min a day` : 'No daily goal'}</span>
      </>,
      CATEGORIES[faces[id].category].color,
    );

  return (
    <div
      className="cube-scene grid min-h-96 flex-1 cursor-grab place-items-center select-none active:cursor-grabbing"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onDoubleClick={() => setView(HOME)}
      role="img"
      aria-label={`3D view of the cube, ${live.face} position`}
    >
      <div style={{ transform: `rotateX(${view.pitch}deg) rotateY(${view.yaw}deg)` }}>
        <div className="cube-turn relative" style={{ width: SIZE, height: SIZE, transform: `rotateX(${TILT[live.face] ?? 0}deg) rotateZ(${roll.current}deg)` }}>
          {task('TOP')}
          {task('RIGHT')}
          {task('BOTTOM')}
          {task('LEFT')}
          {side('FRONT', <div className="h-[86px] w-[164px] rounded-md border border-line bg-black p-1">{screen}</div>, '')}
          {side('BACK', <span className="text-xs text-faint">USB</span>, '')}
        </div>
      </div>
    </div>
  );
}
