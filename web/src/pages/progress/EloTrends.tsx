import { useState } from 'react';
import { useRatings } from '../../lib/ratings';
import RatingChart, { useHistory } from '../../ratings/RatingChart';
import { RATINGS_PATH } from '../../ratings/SectionRating';
import { ButtonLink } from '../../ui/Button';
import Spinner from '../../ui/Spinner';
import { Segmented } from '../../ui/Tabs';

type Range = 'week' | 'month' | 'all';
const DAYS: Record<Range, number | undefined> = { week: 7, month: 30, all: undefined };
const RANGES: ReadonlyArray<{ value: Range; label: string }> = [{ value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }, { value: 'all', label: 'All' }];

export default function EloTrends() {
  const [range, setRange] = useState<Range>('all'), points = useHistory('standard', useRatings()?.get('standard')?.n);
  return (
    <div className="pg-block">
      <div className="pg-block-head">
        <h3 className="pg-block-title">Puzzle rating</h3>
        <Segmented value={range} options={RANGES} onChange={setRange} label="Range" />
      </div>
      {points ? <RatingChart points={points} label="Puzzles" days={DAYS[range]} /> : <Spinner />}
      <p><ButtonLink variant="plain" size="sm" to={RATINGS_PATH}>All your ratings</ButtonLink></p>
    </div>
  );
}
