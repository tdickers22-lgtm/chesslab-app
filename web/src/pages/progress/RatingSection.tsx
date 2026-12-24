import { errText } from '../../lib/api';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ratingText } from '../../../../shared/ratings';
import { useRatings } from '../../lib/ratings';
import { RATINGS_PATH } from '../../ratings/SectionRating';
import { cachedGet, type ModelReport } from '../../lib/progressApi';
import Stat from '../../ui/Stat';
import MoveQuality from './MoveQuality';
import EloTrends from './EloTrends';
import ActivityCalendar from './ActivityCalendar';

interface RapidGame { userRating: number; endTime: number }

const shortDate = (sec: number) => new Date(sec * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

export default function RatingSection() {
  const [report, setReport] = useState<ModelReport | null>(null);
  const [rapid, setRapid] = useState<RapidGame | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const all = useRatings();

  useEffect(() => {
    let dead = false;
    cachedGet<ModelReport>('/model/report').then((r) => { if (!dead) setReport(r); }).catch((e) => { if (!dead) setErr(errText(e)); });
    cachedGet<{ games: RapidGame[] }>('/games?timeClass=rapid&kind=rated').then((r) => { if (!dead) setRapid(r.games[0] ?? null); }).catch(() => {});
    return () => { dead = true; };
  }, []);

  return (
    <>
      {err && <p className="pg-err">Could not load your ratings: {err}</p>}
      <div className="pg-stats">
        <Stat
          label="Rapid rating"
          value={rapid ? rapid.userRating : '...'}
          sub={rapid ? `chess.com, after your game on ${shortDate(rapid.endTime)}` : 'chess.com'}
        />
        {(['standard', 'endgame'] as const).map((id) => {
          const r = all?.get(id);
          return <Stat key={id} label={<Link to={`${RATINGS_PATH}?section=${id}`}>{id === 'standard' ? 'Puzzle rating' : 'Endgame rating'}</Link>} value={all ? ratingText(r) : '...'} sub={r ? `${r.n.toLocaleString('en-US')} ${r.n === 1 ? 'answer' : 'answers'}` : undefined} />;
        })}
        <Stat
          label="Games analysed"
          value={report ? <>{report.overall.analyzed.toLocaleString()}<span className="pg-rd"> of {report.overall.games.toLocaleString()}</span></> : '...'}
          sub="by Stockfish"
        />
      </div>
      <MoveQuality />
      <div className="pg-grid2">
        <EloTrends />
        <ActivityCalendar />
      </div>
    </>
  );
}
