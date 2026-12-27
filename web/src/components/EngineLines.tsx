import { moveName } from '../lib/settings';
import { Fragment, useLayoutEffect, useState, type ReactNode } from 'react';
import { liveKey, liveSourceText, type LiveSnapshot } from '../lib/liveEngine';
import type { LiveStatus } from '../lib/useLiveEngine';
import { signedScore } from '../lib/verdict';
import './analysisboard.css';

const TERMINAL_TEXT: Record<string, string> = {
  stalemate: 'Stalemate, a draw.',
  insufficient: 'A draw: neither side can mate.',
  '50-move': 'A draw by the fifty move rule.',
  draw: 'A draw.',
};

export default function EngineLines({ snap: stream, fen, status, error, hidden, count = 3, onPlay, onPreview, onResume, extra }: {
  snap: LiveSnapshot | null;
  fen: string;
  status: LiveStatus;
  error?: string | null;
  hidden?: string | null;
  count?: number;
  onPlay?: (uci: string[]) => void;
  onPreview?: (uci: string[] | null) => void;
  onResume?: () => void;

  extra?: ReactNode;
}) {

  const [pin, setPin] = useState<{ fen: string; snap: LiveSnapshot } | null>(null);
  const blocked = !!hidden || !stream || status === 'off' || status === 'error' || status === 'paused';
  const snap = !blocked && pin?.fen === fen ? pin.snap : stream;
  useLayoutEffect(() => { setPin(null); }, [fen, blocked]);
  const fresh = !!snap && liveKey(snap.fen) === liveKey(fen);
  const lines = fresh && snap && !hidden ? snap.lines.slice(0, count) : [];
  const busy = status === 'waiting' || status === 'searching';
  let head = hidden ? 'Engine' : liveSourceText(fresh && status !== 'preempted' ? snap : null, status);
  if (!hidden && busy && fresh && snap && snap.depth > 0) head += ', searching';
  return (
    <div className={`elines${hidden ? ' hidden' : ''}`} data-testid="engine-lines" data-depth={fresh && snap ? snap.depth : 0}>
      <div className="elines-head">
        <span className="elines-src">{head}</span>
        {!hidden && busy && <span className="elines-pulse" aria-hidden="true" />}
        {!hidden && status === 'preempted' && (
          <button type="button" className="ghost elines-resume" onClick={onResume} title="Another board took the engine">Use it here</button>
        )}
        {!hidden && status === 'paused' && <span className="elines-note">paused while the page is hidden</span>}
        {extra && <span className="elines-extra">{extra}</span>}
      </div>
      {hidden ? (
        <p className="elines-empty">{hidden}</p>
      ) : status === 'error' ? (
        <p className="elines-empty">{error ?? 'The engine failed.'} <button type="button" className="ghost elines-resume" onClick={onResume}>Try again</button></p>
      ) : fresh && snap?.terminal ? (
        <p className="elines-empty">{snap.terminal === 'checkmate' ? `Checkmate, ${(snap.cpWhite ?? 0) > 0 ? 'White' : 'Black'} wins.` : TERMINAL_TEXT[snap.terminal] ?? 'Game over.'}</p>
      ) : lines.length === 0 ? status !== 'preempted' && (
        <p className="elines-empty">{status === 'off' ? 'The engine is off.' : 'Stockfish is looking at this position.'}</p>
      ) : (
        <ol className="elines-list">
          {lines.map((l, i) => (
            <li key={l.multipv ?? i} className="eline">
              <span className={`eline-score${l.cpWhite < 0 ? ' neg' : ''}`}>{signedScore(l.cpWhite, l.mate)}</span>
              <span className="eline-pv mono">
                <PvMoves fen={fen} sans={l.pv}
                  onPick={(k) => { setPin(null); onPlay?.(l.pvUci.slice(0, k + 1)); }}
                  onHover={(k) => {
                    setPin(k === null || !snap ? null : { fen, snap });
                    onPreview?.(k === null ? null : l.pvUci.slice(0, k + 1));
                  }} />
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function PvMoves({ fen, sans, onPick, onHover }: { fen: string; sans: string[]; onPick: (i: number) => void; onHover: (i: number | null) => void }) {
  const parts = fen.split(' ');
  let moveNo = Number(parts[5]) || 1;
  let white = parts[1] !== 'b';
  return (
    <>
      {sans.slice(0, 16).map((san, i) => {
        const num = white ? `${moveNo}.` : i === 0 ? `${moveNo}...` : '';
        if (!white) moveNo++;
        white = !white;
        return (
          <Fragment key={i}>
            {num && <span className="eline-num">{num}</span>}
            <button
              type="button"
              className="eline-mv"
              onClick={(e) => { onHover(null); e.currentTarget.blur(); onPick(i); }}
              onPointerEnter={() => onHover(i)}
              onPointerDown={() => onHover(i)}
              onPointerLeave={(e) => { if (e.pointerType !== 'touch') onHover(null); }}
              onPointerCancel={() => onHover(null)}
              onFocus={() => onHover(i)}
              onBlur={() => onHover(null)}
            >
              {moveName(san)}
            </button>{' '}
          </Fragment>
        );
      })}
    </>
  );
}
