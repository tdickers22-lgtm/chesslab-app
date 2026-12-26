import { createElement, useCallback, useEffect, useRef, useState } from 'react';
import { Chessground } from '@lichess-org/chessground';
import type { Api } from '@lichess-org/chessground/api';
import type { Config } from '@lichess-org/chessground/config';
import type { Key } from '@lichess-org/chessground/types';
import type { DrawBrush, DrawShape } from '@lichess-org/chessground/draw';
import { Chess } from 'chess.js';
import { sfx } from '../lib/sound';
import { SPEED_MS, pref, usePrefs } from '../lib/settings';
import { useStudyBoard } from '../lib/studyTracker';
import { bendKnightArrows } from '../lib/knightArrow';
import { MoveMark, type MarkName } from '../ui/MoveMark';
import '@lichess-org/chessground/assets/chessground.base.css';
import '@lichess-org/chessground/assets/chessground.brown.css';
import '@lichess-org/chessground/assets/chessground.cburnett.css';
import './board.css';

export interface BoardProps {
  fen: string;
  orientation?: 'white' | 'black';
  lastMove?: [string, string];

  movableColor?: 'white' | 'black' | 'none';

  onMove?: (from: string, to: string, promotion?: string) => void;

  blindfold?: boolean;

  onNoMove?: (from: string, to: string) => void;

  shapes?: { orig: string; dest?: string; brush: string }[];

  coordinates?: boolean;

  badge?: { square: string; mark: MarkName; open?: boolean } | null;

  overlays?: OverlayShapeLike[];
}

export interface OverlayShapeLike {
  orig: string;
  dest?: string;
  brush?: string;
  customSvg?: { html: string; center?: 'orig' | 'dest' | 'label' };
  below?: boolean;
  modifiers?: { lineWidth?: number };
}

const BRUSHES: Record<string, { token: string; fallback: string; opacity: number; lineWidth: number }> = {
  threat: { token: '--danger', fallback: 'firebrick', opacity: 0.8, lineWidth: 10 },
  pin: { token: '--warn', fallback: 'darkorange', opacity: 0.7, lineWidth: 7 },
  best: { token: '--good', fallback: 'seagreen', opacity: 0.85, lineWidth: 10 },
  line: { token: '--blue', fallback: 'steelblue', opacity: 0.85, lineWidth: 9 },
  lineFaint: { token: '--blue', fallback: 'steelblue', opacity: 0.4, lineWidth: 7 },
  played: { token: '--danger', fallback: 'firebrick', opacity: 0.55, lineWidth: 8 },
};

function tokenBrushes(el: Element | null): Record<string, DrawBrush> {
  const css = el ? getComputedStyle(el) : null;
  const out: Record<string, DrawBrush> = {};
  for (const [name, b] of Object.entries(BRUSHES)) {
    const color = css?.getPropertyValue(b.token).trim() || b.fallback;
    out[name] = { key: `ov${name}`, color, opacity: b.opacity, lineWidth: b.lineWidth };
  }
  return out;
}

export function legalDests(fen: string): Map<Key, Key[]> {
  const chess = new Chess(fen);
  const dests = new Map<Key, Key[]>();
  for (const m of chess.moves({ verbose: true })) {
    const arr = dests.get(m.from as Key) || [];
    if (!arr.includes(m.to as Key)) arr.push(m.to as Key);
    dests.set(m.from as Key, arr);
  }
  return dests;
}

function isPromotion(fen: string, from: string, to: string): boolean {
  const chess = new Chess(fen);
  const piece = chess.get(from as any);
  if (!piece || piece.type !== 'p') return false;
  return (piece.color === 'w' && to[1] === '8') || (piece.color === 'b' && to[1] === '1');
}

function castleDest(fen: string, from: string, to: string): string {
  try {
    const c = new Chess(fen);
    const p = c.get(from as any), t = c.get(to as any);
    if (p?.type === 'k' && t?.type === 'r' && t.color === p.color) return (to[0] < from[0] ? 'c' : 'g') + from[1];
  } catch {  }
  return to;
}

const BADGE_R = 2.9;

function badgeCorner(square: string, orientation: 'white' | 'black') {
  const file = square.charCodeAt(0) - 97;
  const rank = parseInt(square[1], 10) - 1;
  const col = orientation === 'white' ? file : 7 - file;
  const rowTop = orientation === 'white' ? 7 - rank : rank;
  return { left: Math.min(100 - BADGE_R, (col + 1) * 12.5 - 0.6), top: Math.max(BADGE_R, rowTop * 12.5 + 0.6) };
}

const tapPlace = (sq: string, orientation: 'white' | 'black') => {
  const file = sq.charCodeAt(0) - 97, rank = Number(sq[1]) - 1;
  return { left: `${12.5 * (orientation === 'white' ? file : 7 - file)}%`, top: `${12.5 * (orientation === 'white' ? 7 - rank : rank)}%` };
};

type PromoPiece = 'q' | 'n' | 'r' | 'b';
const PROMO_ORDER: PromoPiece[] = ['q', 'n', 'r', 'b'];
const PROMO_NAME: Record<PromoPiece, string> = { q: 'queen', n: 'knight', r: 'rook', b: 'bishop' };

function promoChoices(to: string, orientation: 'white' | 'black') {
  const file = to.charCodeAt(0) - 97;
  const rank = parseInt(to[1], 10) - 1;
  const col = orientation === 'white' ? file : 7 - file;
  const rowTop = orientation === 'white' ? 7 - rank : rank;
  const dir = rowTop === 0 ? 1 : -1;
  return PROMO_ORDER.map((piece, i) => ({ piece, left: col * 12.5, top: (rowTop + dir * i) * 12.5 }));
}

export default function Board({
  fen, orientation = 'white', lastMove, movableColor = 'none', onMove, blindfold = false, onNoMove, shapes, coordinates, badge, overlays,
}: BoardProps) {
  const ref = useRef<HTMLDivElement>(null);
  const apiRef = useRef<Api | null>(null);
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;
  const onNoMoveRef = useRef(onNoMove);
  onNoMoveRef.current = onNoMove;
  const fenRef = useRef(fen);
  fenRef.current = fen;

  const [tap, setTap] = useState<string | null>(null), tapRef = useRef<string | null>(null);
  const putTap = useCallback((k: string | null) => { tapRef.current = k; setTap(k); }, []);

  useStudyBoard(true);

  const his = usePrefs();
  const coords = coordinates ?? his['board.coords'];
  const input = his['board.input'], dots = his['board.dots'], speed = SPEED_MS[his['board.speed']];

  const [promo, setPromo] = useState<{ from: string; to: string; color: 'white' | 'black' } | null>(null);

  const propsRef = useRef({ fen, orientation, lastMove, movableColor, blindfold });
  propsRef.current = { fen, orientation, lastMove, movableColor, blindfold };

  const playMoveSfx = useCallback((from: string, to: string, promotion?: string) => {
    let captured = false;
    try {
      const mv = new Chess(fenRef.current).move({ from, to, promotion });
      captured = mv.captured !== undefined;
    } catch {
      try { captured = new Chess(fenRef.current).get(to as any) != null; } catch {  }
    }
    (captured ? sfx.capture : sfx.move)();
  }, []);

  const drawnOnRef = useRef<string | null>(null), appShapesRef = useRef(false);

  const syncBoard = useCallback(() => {
    const api = apiRef.current;
    if (!api) return;
    const { fen, orientation, lastMove, movableColor, blindfold } = propsRef.current;
    const drawn = drawnOnRef.current === fen && !appShapesRef.current ? api.state.drawable.shapes : [];
    drawnOnRef.current = fen;
    const turnColor = fen.split(' ')[1] === 'w' ? 'white' : 'black';
    let check = false;
    try { check = new Chess(fen).inCheck(); } catch {  }
    api.set({
      fen,
      drawable: { shapes: drawn },
      orientation,
      lastMove: lastMove as [Key, Key] | undefined,
      turnColor,

      check: !blindfold && check ? turnColor : undefined,
      movable: {
        color: movableColor === 'none' ? undefined : movableColor,
        dests: movableColor === 'none' ? new Map() : legalDests(fen),
        showDests: !blindfold && pref('board.dots'),
      },
      animation: { enabled: SPEED_MS[pref('board.speed')] > 0, duration: SPEED_MS[pref('board.speed')] || 1 },
      draggable: { enabled: movableColor !== 'none' && pref('board.input') !== 'click' },
      selectable: { enabled: movableColor !== 'none' && pref('board.input') !== 'drag' },
    });
  }, []);

  useEffect(() => {
    if (!ref.current) return;
    const config: Config = {
      fen,
      orientation,
      coordinates: coords,
      animation: { enabled: speed > 0, duration: speed || 1 },

      premovable: { enabled: false },
      movable: { free: false, color: movableColor === 'none' ? undefined : movableColor, dests: movableColor === 'none' ? new Map() : legalDests(fen), showDests: !blindfold && dots },
      draggable: { enabled: movableColor !== 'none' && input !== 'click' },
      selectable: { enabled: movableColor !== 'none' && input !== 'drag' },
      events: {

        select: (key) => {
          const api = apiRef.current, a = tapRef.current, now = propsRef.current;
          if (!api || !now.blindfold || now.movableColor === 'none') return;
          if (!a || a === key) { putTap(a ? null : key); return; }
          putTap(null);
          if (legalDests(fenRef.current).get(a as Key)?.includes(key)) { if (api.state.pieces.has(a as Key)) api.move(a as Key, key); return; }
          api.selectSquare(null);
          onNoMoveRef.current?.(a, key);
        },
        move: (from, rawTo) => {
          putTap(null);
          const to = castleDest(fenRef.current, from, rawTo);
          if (isPromotion(fenRef.current, from, to)) {
            if (pref('board.autoQueen')) {
              playMoveSfx(from, to, 'q');
              onMoveRef.current?.(from, to, 'q');
              return;
            }

            const color: 'white' | 'black' = fenRef.current.split(' ')[1] === 'w' ? 'white' : 'black';
            setPromo({ from, to, color });
            return;
          }
          playMoveSfx(from, to);
          onMoveRef.current?.(from, to, undefined);
        },
      },
    };
    const stopBending = bendKnightArrows(ref.current);
    apiRef.current = Chessground(ref.current, config);
    return () => { stopBending(); apiRef.current?.destroy(); apiRef.current = null; };

  }, []);

  useEffect(() => {
    syncBoard();
    const api = apiRef.current;
    appShapesRef.current = !!shapes?.length;
    if (api && shapes?.length) api.setShapes(shapes.map((s) => ({ orig: s.orig as Key, dest: s.dest as Key | undefined, brush: s.brush })));
    if (api && (overlays?.length || api.state.drawable.autoShapes.length)) {
      if (overlays?.length) api.set({ drawable: { brushes: { ...api.state.drawable.brushes, ...tokenBrushes(ref.current) } } });
      api.setAutoShapes((overlays ?? []).map((o) => ({ ...o, orig: o.orig as Key, dest: o.dest as Key | undefined }) as DrawShape));
    }
  }, [fen, orientation, lastMove?.[0], lastMove?.[1], movableColor, blindfold, shapes, overlays, syncBoard, input, dots, speed]);

  const coordsAppliedRef = useRef(coords);
  useEffect(() => {
    if (coordsAppliedRef.current === coords) return;
    coordsAppliedRef.current = coords;
    const api = apiRef.current;
    if (api) { api.set({ coordinates: coords }); api.redrawAll(); }
  }, [coords]);

  useEffect(() => { setPromo(null); putTap(null); }, [fen, blindfold, putTap]);

  const cancelPromo = useCallback(() => {
    setPromo(null);
    syncBoard();
  }, [syncBoard]);

  const choosePromo = (piece: PromoPiece) => {
    if (!promo) return;
    setPromo(null);
    playMoveSfx(promo.from, promo.to, piece);
    onMoveRef.current?.(promo.from, promo.to, piece);
  };

  useEffect(() => {
    if (!promo) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); cancelPromo(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [promo, cancelPromo]);

  const badgePos = badge ? badgeCorner(badge.square, orientation) : null;

  return (
    <div className={`board-wrap ${blindfold ? 'blindfold' : ''}`} data-fen={fen} data-marked={badge && !badge.open && lastMove?.[1] === badge.square ? badge.mark : undefined}>
      <div ref={ref} style={{ width: '100%', height: '100%' }} />
      {tap && <div className="sq-tap" style={tapPlace(tap, orientation)} />}
      {badge && badgePos && (
        <div className={`sq-badge${badge.open ? ' open' : ''}`} style={{ left: `${badgePos.left}%`, top: `${badgePos.top}%` }}>
          <MoveMark name={badge.mark} open={badge.open} />
        </div>
      )}
      {promo && (

        <div className="promo-overlay cg-wrap" onClick={cancelPromo}>
          {promoChoices(promo.to, orientation).map(({ piece, left, top }) => (
            <button
              key={piece}
              type="button"
              className="promo-choice"
              style={{ left: `${left}%`, top: `${top}%` }}
              aria-label={`Promote to ${PROMO_NAME[piece]}`}
              onClick={(e) => { e.stopPropagation(); choosePromo(piece); }}
            >
              {createElement('piece', { className: `${PROMO_NAME[piece]} ${promo.color}` })}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
