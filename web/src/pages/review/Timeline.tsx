import { moveName } from '../../lib/settings';
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { buildTimeline, hoverText, indexAt, type TimelineInput } from '../../lib/timeline';
import './review.css';

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const set = () => setW(Math.round(el.getBoundingClientRect().width));
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

export default function Timeline({ input, index, onSeek, compact }: {
  input: TimelineInput;

  index: number;
  onSeek: (index: number) => void;

  compact?: boolean;
}) {
  const [wrapRef, width] = useWidth<HTMLDivElement>();
  const svgRef = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const dims = compact ? { width, esHeight: 40, clockHeight: 16, gap: 4 } : { width, esHeight: 48, clockHeight: 20, gap: 4 };
  const model = useMemo(() => (width > 0 ? buildTimeline(input, dims) : null),

    [input, width, compact]);

  const xToIndex = (e: PointerEvent<SVGSVGElement>) => {
    if (!model || !svgRef.current) return 0;
    const r = svgRef.current.getBoundingClientRect();
    return indexAt(model, ((e.clientX - r.left) / Math.max(1, r.width)) * model.width);
  };

  const hovered = model && hover !== null && hover >= 1 ? model.points[hover - 1] : null;
  const cursorX = model ? (index <= 0 ? model.start.x : model.points[Math.min(index, model.n) - 1]?.x ?? model.start.x) : 0;
  const laneMid = model ? model.clockTop + model.clockHeight / 2 : 0;

  return (
    <div className={`timeline${compact ? ' compact' : ''}`} ref={wrapRef}>
      {model && (
        <svg
          ref={svgRef}
          className="tl-svg"
          width={model.width}
          height={model.height}
          viewBox={`0 0 ${model.width} ${model.height}`}
          role="slider"
          aria-label="Your chances and the clocks through the game"
          aria-valuemin={0}
          aria-valuemax={model.n}
          aria-valuenow={index}
          onPointerDown={(e) => { svgRef.current?.setPointerCapture(e.pointerId); onSeek(xToIndex(e)); }}
          onPointerMove={(e) => { const i = xToIndex(e); setHover(i); if (e.buttons & 1) onSeek(i); }}
          onPointerLeave={() => setHover(null)}
        >
          <rect className="tl-top" x={0} y={0} width={model.width} height={model.midY} />
          <line className="tl-mid" x1={0} x2={model.width} y1={model.midY} y2={model.midY} />
          {model.area && <path className="tl-area" d={model.area} />}
          {model.path && <path className="tl-line" d={model.path} />}
          {model.clockHeight > 0 && (
            <g className="tl-clock">
              <line className="tl-lane" x1={0} x2={model.width} y1={laneMid} y2={laneMid} />
              {model.clockBars.map((b) => (
                <rect
                  key={b.ply}
                  className={`tl-bar ${b.mine ? 'mine' : 'theirs'}${b.flag ? ` ${b.flag}` : ''}`}
                  x={b.x - 1}
                  y={b.y}
                  width={2}
                  height={b.h}
                />
              ))}
            </g>
          )}
          <line className="tl-cursor" x1={cursorX} x2={cursorX} y1={0} y2={model.height} />
          {model.markers.map((m) => (m.kind === 'moment'
            ? <rect key={`k${m.ply}`} className={`tl-moment ${m.momentKind}`} x={m.x - 4} y={m.y - 4} width={8} height={8} transform={`rotate(45 ${m.x} ${m.y})`} data-ply={m.ply} />
            : <circle key={`m${m.ply}`} className={`tl-mk mc-fill-${m.kind}${m.open ? ' open' : ''}`} cx={m.x} cy={m.y} r={m.kind === 'blunder' ? 4 : m.kind === 'mistake' ? 3.5 : 2.5} data-ply={m.ply} />))}
          {model.points.map((p) => (
            <circle key={p.ply} className={`tl-pt${hover === p.ply ? ' on' : ''}`} data-ply={p.ply} cx={p.x} cy={p.y ?? model.midY} r={3} />
          ))}
        </svg>
      )}
      <div className="tl-tip" aria-hidden={!hovered}>{hovered ? moveName(hoverText(hovered)) : ' '}</div>
    </div>
  );
}
