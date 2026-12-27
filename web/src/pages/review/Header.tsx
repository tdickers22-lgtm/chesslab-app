import type { GameReport, PlayerReport } from '../../lib/reviewApi';
import { gameRatingText, reportEmptyText } from '../../lib/reviewRules';
import { Button } from '../../ui/Button';
import './review.css';

export interface HeaderStatus { text: string; share?: number; onRetry?: () => void }

export default function Header({ report, oppName, userColor, analyzed, analysing, status, updating }: {
  report: GameReport | null | undefined;
  oppName: string;
  userColor: 'white' | 'black';
  analyzed: boolean;
  analysing: boolean;
  status: HeaderStatus | null;

  updating: boolean;
}) {
  const you = report?.players.user;
  const opp = report?.players.opp;
  const none = !you || !opp || (you.accuracy === null && opp.accuracy === null);
  const line = (p: PlayerReport | undefined, who: 'user' | 'opp') => {
    const color = (who === 'user') === (userColor === 'white') ? 'white' : 'black';
    return (
      <div className="rh-line">
        <span className="rh-who" title={who === 'opp' ? oppName : undefined}><span className={`side-dot ${color}`} />{who === 'user' ? 'You' : 'Them'}</span>
        <span className="rh-acc"><b data-acc={who}>{p?.accuracy == null ? '?' : `${p.accuracy.toFixed(1)}%`}</b> accuracy</span>
        {!status && (p?.gameRating
          ? <span className="rh-rating" title={p.gameRating.basis}>played like <b data-testid={`game-rating-${who}`}>{gameRatingText(p.gameRating)}</b></span>
          : <span className="rh-rating" title={p?.gameRatingNote?.text}>no rating</span>)}
      </div>
    );
  };
  return (
    <section className={`rv-head${none ? ' empty' : ''}`} aria-label="How both sides played" data-testid="report">
      {none ? (!status && <p className="ui-muted">{reportEmptyText({ analyzed, analysing })}</p>) : <div className="rh-lines">{line(you, 'user')}{line(opp, 'opp')}</div>}
      {status ? (
        <div className="rh-status" role="status" data-testid={none ? 'analysis-progress' : 'review-preview'}>
          <span className="rv-an-text">{status.text}</span>
          {status.onRetry ? <Button variant="plain" size="sm" onClick={status.onRetry}>Try again</Button>
            : <span className="rv-pbar" aria-hidden="true"><span style={{ ['--p' as string]: status.share ?? 0 }} /></span>}
        </div>
      ) : updating && <span className="rh-status rp-refining" role="status">Finishing the analysis</span>}
    </section>
  );
}
