import type { ReactNode } from 'react';
import { moveName } from '../../lib/settings';
import type { EngineCard as Card, KeyMoment, MoveClass } from '../../lib/reviewApi';
import type { ChipContext } from '../../lib/lineChips';
import { ChipText, type LineHandlers } from '../../ui/LineChip';
import { MODEL } from '../../../../shared/parity/model';
import Spinner from '../../ui/Spinner';
import { Button } from '../../ui/Button';
import { LabelMark } from '../../ui/Verdict';
import EngineCard from './EngineCard';
import './review.css';

import { momentWhy, recheckText, refusedText, type MomentState } from '../../lib/reviewRules';

export { answered, freshMoment, type MomentState } from '../../lib/reviewRules';

export interface TryView {
  status: 'ready' | 'checking' | 'result';

  ply: number;
  san?: string;
  verdict?: 'found' | 'miss' | 'unavailable';

  esBest?: number | null;
  esTry?: number | null;

  grade?: 'best' | 'equal' | 'good';

  reply?: { fen: string; sans: string[]; line: string; idea: string | null } | null;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const numbered = (m: KeyMoment, san: string) => `${m.moveNo}${m.fenBefore.split(' ')[1] === 'b' ? '...' : '.'}${san}`;

export function MomentButtons({ state: st, tryView, onTry, onRetry, onShow, onAsk }: {
  state: MomentState | undefined;
  tryView: TryView | null;
  onTry: () => void;
  onRetry: () => void;
  onShow: () => void;
  onAsk: () => void;
}) {
  const done = !!(st?.found || st?.shown);
  return (
    <>
      {(!tryView || tryView.status === 'result') && !st?.found && (
        <Button variant={done ? 'plain' : 'main'} data-act="try" onClick={tryView ? onRetry : onTry}>{tryView ? 'Try again' : 'Try it'}</Button>
      )}
      {!st?.shown && <Button variant="plain" data-act="show" onClick={onShow}>Show me</Button>}
      <Button variant="plain" data-act="ask" onClick={onAsk}>Ask</Button>
    </>
  );
}

export default function KeyMoments({
  moments, verified, waiting = null, current, states, tryView: anyTry, card, cardLoading, cardError, reviewed, drills = true, chip, labelOf, buttons,
  onSelect, onPlay, onPreview, onMarkReviewed,
}: {
  moments: KeyMoment[];
  verified: boolean;

  waiting?: string | null;
  current: number;
  states: Record<number, MomentState>;
  tryView: TryView | null;
  card: Card | null;
  cardLoading: boolean;
  cardError: string | null;
  reviewed: boolean;

  drills?: boolean;
  chip: ChipContext;

  labelOf: (ply: number) => MoveClass | null;

  buttons: ReactNode;
  onSelect: (i: number) => void;
  onMarkReviewed: () => void;
} & LineHandlers) {
  if (!moments.length) {
    return (
      <div className="km-empty">
        <p>No move of yours lost {Math.round(100 * MODEL.lines.mistake)} points of expected score or more.</p>
        {!reviewed && <Button variant="plain" onClick={onMarkReviewed}>Mark reviewed</Button>}
      </div>
    );
  }
  const m = moments[Math.max(0, Math.min(current, moments.length - 1))];

  const tryView = anyTry && anyTry.ply === m.ply ? anyTry : null;
  const st = states[m.ply];
  const visitedAll = moments.every((x) => states[x.ply]?.visited);
  const foundN = moments.filter((x) => states[x.ply]?.found).length;
  const label = labelOf(m.ply);
  const san = moveName(tryView?.san ?? '');
  const reply = tryView?.reply ?? null;

  return (
    <div className="key-moments">
      <div className="km-dots" role="tablist" aria-label="Moments">
        {moments.map((x, i) => {
          const s = states[x.ply];
          const mark = s?.found ? 'found' : s && (s.shown || s.tries > 0) ? 'missed' : s?.visited ? 'seen' : '';
          return (
            <button
              key={x.ply}
              type="button"
              role="tab"
              aria-selected={i === current}
              className={`km-dot ${mark}${i === current ? ' on' : ''}`}
              onClick={() => onSelect(i)}
              title={`Move ${x.moveNo}`}
            >
              {x.moveNo}
            </button>
          );
        })}
        <span className="km-count" title={!verified && waiting ? waiting : undefined}>{current + 1} of {moments.length}{recheckText(verified, waiting)}</span>
      </div>

      <div className="km-card" data-ply={m.ply}>
        <h2 className="km-move"><span>{moveName(numbered(m, m.san))}</span>{label && <LabelMark label={label} />}</h2>
        <p className="km-prompt">
          {moveName(momentWhy(m))} Expected score {pct(m.esBefore)} to {pct(m.esAfter)}.
          {!st?.found && !tryView && <> Find a better move.</>}
        </p>

        {tryView && tryView.status === 'ready' && <p className="km-hint">Your move: play it on the board.</p>}
        {tryView && tryView.status === 'checking' && <Spinner label={`Checking ${tryView.san ? san : 'your move'}`} />}
        {tryView && tryView.status === 'result' && (
          <div className={`km-verdict ${tryView.verdict}`} role="status">
            {tryView.verdict === 'found' && <p>{san} is {tryView.grade === 'best' ? 'the best move' : tryView.grade === 'good' ? 'good too, a little short of the best move' : 'as good as the best move'}. Well found.</p>}
            {tryView.verdict === 'miss' && (
              <>
                <p>
                  {moveName(refusedText(tryView.san ?? '', reply?.fen ?? '', reply?.sans[0] ?? null, reply?.idea))}
                  {tryView.esBest != null && tryView.esTry != null && <> Expected score {pct(tryView.esBest)} with the best move, {pct(tryView.esTry)} after this one.</>}
                </p>
                {reply && reply.sans.length > 1 && (
                  <p className="km-line"><ChipText text={reply.line} ctx={{ ...chip, lines: [{ id: 'reply', fromFen: reply.fen, sans: reply.sans }] }} onPlay={onPlay} onPreview={onPreview} /></p>
                )}
              </>
            )}
            {tryView.verdict === 'unavailable' && <p>The engine is not available right now. Try again in a moment.</p>}
          </div>
        )}

        {buttons && <div className="km-actions">{buttons}</div>}

        {st?.shown && (
          <EngineCard
            card={card}
            loading={cardLoading}
            error={cardError}
            chip={chip}
            onPlay={onPlay}
            onPreview={onPreview}
            title={`Engine on ${numbered(m, m.san)}`}
            brief
            quick={card ? null : {
              label: numbered(m, m.san), cls: null, mine: true, esBefore: m.esBefore, esAfter: m.esAfter,
              best: m.bestSan ? numbered(m, m.bestSan) : null,
            }}
          />
        )}
      </div>

      {visitedAll && (
        <div className="km-finish">
          <p className="km-done">
            {reviewed ? 'Reviewed. ' : ''}You found {foundN} of {moments.length}.
            {foundN < moments.length && drills ? ' The ones you missed come back as drills tomorrow.' : ''}
          </p>
        </div>
      )}
    </div>
  );
}
