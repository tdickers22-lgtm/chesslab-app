import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ratingText, sure as isSure } from '../../../../shared/ratings';
import { changeIn } from '../../lib/progressApi';
import { useGameRatings, useRatings, useRatingsFailed } from '../../lib/ratings';
import RatingChart, { useHistory } from '../../ratings/RatingChart';
import { RATINGS_PATH } from '../../ratings/SectionRating';
import { ButtonLink } from '../../ui/Button';
import Spinner from '../../ui/Spinner';
import { Segmented } from '../../ui/Tabs';

type Range = 'month' | 'year' | 'all';
const DAYS: Record<Range, number | undefined> = { month: 30, year: 365, all: undefined };
const IN: Record<Range, string> = { month: 'in 30 days', year: 'in a year', all: 'since the first one' };
const RANGES: ReadonlyArray<{ value: Range; label: string }> = [{ value: 'month', label: 'Month' }, { value: 'year', label: 'Year' }, { value: 'all', label: 'All' }];

const LINES = [
  { id: 'rapid', label: 'Rapid', to: '/games?timeClass=rapid', none: 'No rated rapid game yet.' },
  { id: 'blitz', label: 'Blitz', to: '/games?timeClass=blitz', none: 'No rated blitz game yet.' },
  { id: 'standard', label: 'Puzzles', to: `${RATINGS_PATH}?section=standard`, none: 'Your first puzzle gives it a number.' },
  { id: 'endgame', label: 'Endgames', to: `${RATINGS_PATH}?section=endgame`, none: 'Your first ending gives it a number.' },
] as const;

function Line({ line, now, seen, sure, days, when }: { line: (typeof LINES)[number]; now: string; seen: number; sure: boolean; days: number | undefined; when: string }) {
  const points = useHistory(line.id, seen), change = sure && Array.isArray(points) ? changeIn(points, days) : null;
  return (
    <div className="pg-block">
      <div className="pg-block-head">
        <h3 className="pg-block-title"><Link to={line.to}>{line.label}</Link></h3>
        <div className="pg-cur">
          <span className="pg-cur-v">{now}</span>
          {!!change && <span className={`pg-delta ${change > 0 ? 'good' : 'bad'}`}>{change > 0 ? `+${change}` : change} {when}</span>}
        </div>
      </div>
      {points ? <RatingChart points={points} label={line.label} days={days} /> : <Spinner />}
    </div>
  );
}

export default function RatingSection() {
  const [range, setRange] = useState<Range>('month'), own = useRatings(), games = useGameRatings(), failed = useRatingsFailed();
  if (failed) return <p className="pg-err">Your ratings could not be loaded. They are asked for again by themselves.</p>;
  if (!own) return <Spinner label="Loading your ratings" />;
  return (
    <>
      <Segmented value={range} options={RANGES} onChange={setRange} label="Range" />
      <div className="pg-grid2">
        {LINES.map((l) => {
          const game = games.find((g) => g.timeClass === l.id), r = own.get(l.id);
          if (!game && !r) return <div key={l.id} className="pg-block"><h3 className="pg-block-title">{l.label}</h3><p className="ui-muted">{l.none}</p></div>;
          return <Line key={l.id} line={l} now={game ? String(game.rating) : ratingText(r)} seen={game ? game.games : r!.n} sure={!!game || isSure(r!)} days={DAYS[range]} when={IN[range]} />;
        })}
      </div>
      <p><ButtonLink variant="plain" size="sm" to={RATINGS_PATH}>All your ratings</ButtonLink></p>
    </>
  );
}
