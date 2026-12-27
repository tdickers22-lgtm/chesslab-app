import { useEffect, useRef } from 'react';
import type { GameReport, MoveClass, PlayerReport, PlyClass } from '../../lib/reviewApi';
import { nextOfLabel, reportEmptyText } from '../../lib/reviewRules';
import { moveName } from '../../lib/settings';
import { Button, ButtonLink } from '../../ui/Button';
import { CLASS_META, CLASS_ORDER } from './classMeta';
import { MoveMark } from '../../ui/MoveMark';
import PawnLessons from '../courses/PawnLessons';
import './review.css';

const PHASE_LABEL = { opening: 'Opening', middlegame: 'Middlegame', endgame: 'Endgame' } as const;

export type Labelled = PlyClass & { mine: boolean; label: string };

function Grade({ cls }: { cls: MoveClass | null }) {
  if (!cls) return <span className="ui-muted" title="Too few moves for a grade">none</span>;
  return <span className={`rp-cls mc-${cls}`}><MoveMark name={cls} />{CLASS_META[cls].label}</span>;
}

export default function Summary({ report, moves, activePly, onJump, analyzed, analysing, provisional = false, oppName, reviewed, onMarkReviewed, gameUrl, boardUrl, gameId }: {
  report: GameReport | null | undefined;
  moves: Labelled[];
  activePly: number | null;
  onJump: (ply: number) => void;
  analyzed: boolean;
  analysing: boolean;

  provisional?: boolean;
  oppName: string;
  reviewed: boolean;
  onMarkReviewed: () => void;
  gameUrl: string | null;

  boardUrl: string;
  gameId: string;
}) {

  const asked = useRef<number | null>(null);
  const reason = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const here = asked.current !== null && asked.current === activePly;
    asked.current = null;
    if (here) reason.current?.scrollIntoView({ block: 'nearest' });
  }, [activePly]);
  const foot = (
    <div className="rp-foot">
      {analyzed && !provisional && (reviewed ? <span className="ui-muted">Reviewed</span> : <Button variant="plain" size="sm" onClick={onMarkReviewed}>Mark reviewed</Button>)}
      <ButtonLink variant="quiet" size="sm" to={boardUrl}>On the analysis board</ButtonLink>
      {gameUrl && <a className="ui-btn quiet sm" href={gameUrl} target="_blank" rel="noreferrer">On chess.com</a>}
    </div>
  );
  const you = report?.players.user;
  const opp = report?.players.opp;
  if (!you || !opp || (you.accuracy === null && opp.accuracy === null)) {
    return <div className="rp"><p className="ui-muted">{reportEmptyText({ analyzed, analysing })}</p>{foot}</div>;
  }

  const active = moves.find((m) => m.ply === activePly);
  const count = (cls: MoveClass, mine: boolean) => {
    const n = (mine ? you : opp).counts[cls];
    const next = nextOfLabel(moves, cls, mine, activePly);
    const label = CLASS_META[cls].label;
    return (
      <button type="button" className={`rp-n${mine ? ' you' : ''}`} data-highlight={`${mine ? 'user' : 'opp'}-${cls}`} data-count={n} disabled={!next}
        title={next ? `Go to ${moveName(next.label)}` : undefined}
        aria-label={`${mine ? 'You' : 'Them'}, ${label}: ${n}${next ? `, go to ${next.label}` : ''}`}
        onClick={() => { if (!next) return; if (next.ply === activePly) reason.current?.scrollIntoView({ block: 'nearest' }); else asked.current = next.ply; onJump(next.ply); }}>
        {n}
      </button>
    );
  };
  const rank = you.accuracyRank;
  const rated = !!(you.gameRating || opp.gameRating);
  const basis = (p: PlayerReport) => p.gameRating?.basis ?? p.gameRatingNote?.text ?? '';
  const chesscom = [you, opp].map((p, i) => (p.theirAccuracy === null ? '' : `${i ? 'them' : 'you'} ${p.theirAccuracy.toFixed(1)}`)).filter(Boolean);

  return (
    <div className="rp" data-testid="summary">
      <p className="rp-highlight-why" role="status" ref={reason}>
        {active ? <><b className={`mc-${active.cls}`}>{moveName(active.label)}, {CLASS_META[active.cls].label}.</b>{active.reason ? ` ${active.reason}` : ''}</> : 'A number takes you to those moves.'}
      </p>
      <div className="rp-counts" role="group" aria-label="Labels of both sides">
        <span className="ui-muted">Moves</span><span className="rp-col">You</span><span className="rp-col">Them</span>
        {CLASS_ORDER.map((k) => (
          <div className="rp-row" key={k}>
            <span className={`rp-cls mc-${k}`}><MoveMark name={k} />{CLASS_META[k].label}</span>
            {count(k, true)}
            {count(k, false)}
          </div>
        ))}
      </div>
      {report!.phases.length > 0 && (
        <div className="rp-counts rp-phases" role="group" aria-label="Grade of each phase">
          <span className="ui-muted">Phase</span><span className="rp-col">You</span><span className="rp-col">Them</span>
          {report!.phases.map((s) => (
            <div className="rp-row" key={s.phase}>
              <span>{PHASE_LABEL[s.phase]}</span>
              <span className="rp-col"><Grade cls={you.phases[s.phase]?.grade ?? null} /></span>
              <span className="rp-col"><Grade cls={opp.phases[s.phase]?.grade ?? null} /></span>
            </div>
          ))}
        </div>
      )}
      <PawnLessons url={`/courses/of-game/${encodeURIComponent(gameId)}`} title="The pawns of this game" back={{ to: `/games/${encodeURIComponent(gameId)}${activePly ? `?ply=${activePly}` : ''}`, label: 'Back to your game' }} />
      <div className="rp-notes">
        {rank && <p>Your accuracy is better than in {rank.percentile}% of your {rank.games.toLocaleString('en-US')} other {rank.timeClass} games.</p>}
        {chesscom.length > 0 && <p>Accuracy on chess.com: {chesscom.join(', ')}.</p>}
        {provisional ? <p>Ratings of this game come when the analysis is done.</p>
          : rated ? <p>"Played like" is an estimate of the game rating chess.com would show. Your account rating stays the same.{basis(you) && ` ${basis(you)}`}</p>
            : <p>{basis(you) || 'No rating for this game.'}</p>}
        {!provisional && rated && basis(opp) && basis(opp) !== basis(you) && <p>{oppName}: {basis(opp)}</p>}
      </div>
      {foot}
    </div>
  );
}
