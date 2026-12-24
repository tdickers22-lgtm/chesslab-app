import { moveName } from '../lib/settings';
import { Fragment, useEffect, useMemo, useRef } from 'react';
import { moveListLayout, type MoveTree } from '../lib/moveTree';
import { MoveMark } from '../ui/MoveMark';
import type { MoveClass } from '../lib/reviewApi';
import '../pages/review/review.css';
import './analysisboard.css';

export interface MoveGlyph { cls: MoveClass; label: string; open?: boolean }

export default function MoveList({ tree, current, onGo, glyphOf, onDelete, active = true, empty = 'No moves yet.' }: {
  tree: MoveTree;
  current: string;
  onGo: (id: string) => void;
  glyphOf?: (id: string) => MoveGlyph | null;
  onDelete?: (variationStart: string) => void;

  active?: boolean;
  empty?: string;
}) {
  const items = useMemo(() => moveListLayout(tree), [tree]);
  const boxRef = useRef<HTMLDivElement>(null);

  const keepInView = useRef<() => void>(() => {});
  keepInView.current = () => {
    const box = boxRef.current;
    if (!active || !box) return;
    const cell = box.querySelector(`[data-node="${current}"]`) as HTMLElement | null;
    if (!cell) { if (current === tree.root) box.scrollTop = 0; return; }
    const b = box.getBoundingClientRect();
    const c = cell.getBoundingClientRect();
    if (c.top < b.top || c.bottom > b.bottom) box.scrollTop += (c.top - b.top) - (box.clientHeight - c.height) / 2;
  };
  useEffect(() => { keepInView.current(); }, [current, active, items, tree.root]);

  const hasItems = items.length > 0;
  useEffect(() => {
    const box = boxRef.current;
    if (!box || !hasItems || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => keepInView.current());
    ro.observe(box);
    return () => ro.disconnect();
  }, [hasItems]);

  const move = (id: string | null, inline = false, prefix = '') => {
    if (!id) return inline ? null : <span className="ml-cell empty">{prefix ? '...' : ''}</span>;
    const n = tree.nodes[id];
    if (!n) return null;
    const g = glyphOf?.(id) ?? null;
    return (
      <button
        type="button"
        data-node={id}
        className={`${inline ? 'ml-vmove' : 'ml-cell'} mono${id === current ? ' current' : ''}${n.game ? '' : ' var'}`}
        onClick={() => onGo(id)}
      >
        {prefix && <span className="ml-prefix">{prefix}</span>}

        {g ? <MoveMark name={g.cls} open={g.open} title={g.open ? `${g.label}, not final yet` : g.label} /> : glyphOf && !inline && <span className="ml-gap" />}
        {moveName(n.san ?? '')}
      </button>
    );
  };

  if (!items.length) return <div className="movelist empty-list"><p className="muted">{empty}</p></div>;

  return (
    <div className="movelist" ref={boxRef} data-testid="move-list">
      {items.map((it, i) => (it.kind === 'row' ? (
        <Fragment key={`r${i}`}>
          <span className="ml-num mono">{it.moveNo}.</span>
          {it.white ? move(it.white) : <span className="ml-cell empty">...</span>}
          {it.black ? move(it.black) : <span className="ml-cell empty" />}
        </Fragment>
      ) : (
        <div key={`v${i}`} className="ml-vars">
          {it.lines.map((line) => (
            <div key={line.start} className="ml-var">
              {line.tokens.map((t, k) => (t.kind === 'move'
                ? <Fragment key={k}>{move(t.id, true, t.prefix)} </Fragment>
                : <span key={k} className="ml-paren">{t.kind === 'open' ? '(' : ')'}</span>))}
              {onDelete && (
                <button type="button" className="ml-del" aria-label="Delete this variation" title="Delete this variation" onClick={() => onDelete(line.start)}>×</button>
              )}
            </div>
          ))}
        </div>
      )))}
    </div>
  );
}
