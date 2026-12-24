import type { ComponentType } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { redirectTarget } from '../../../shared/routes';
import { useVisionState } from './vision/state';
import type { DrillId, DrillState, Result } from './vision/common';
import Coordinates from './vision/Coordinates';
import Colors from './vision/Colors';
import KnightPath from './vision/KnightPath';
import Blindfold from './vision/Blindfold';
import Ghost from './vision/Ghost';
import EmptyState from '../ui/EmptyState';
import { BarRating, RatingNumber } from '../ratings/SectionRating';
import { Page } from '../ui/Page';
import { Row, Rows } from '../ui/Row';
import Spinner from '../ui/Spinner';
import './vision.css';

const DRILLS: Array<{ id: DrillId; title: string; note: string; best: (s: DrillState) => string }> = [
  { id: 'coordinates', title: 'Coordinates', note: 'Click the square that is named. 30 seconds, from both sides', best: (s) => `${s.extra.white || 0} as White, ${s.extra.black || 0} as Black` },
  { id: 'colors', title: 'Square colours', note: 'Light or dark, faster and faster', best: (s) => `${s.best} in a row` },
  { id: 'knightPath', title: 'Knight path', note: 'The shortest way for the knight', best: (s) => `level ${Math.max(s.best, s.level)}` },
  { id: 'blindfold', title: 'Follow in your head', note: 'Moves are read out and never shown', best: (s) => `${s.best} half moves` },
  { id: 'ghost', title: 'Rebuild the position', note: 'See it for a few seconds, then set it up', best: (s) => `${s.best} pieces` },
];
const COMPONENTS: Record<DrillId, ComponentType<any>> = {
  coordinates: Coordinates, colors: Colors, knightPath: KnightPath, blindfold: Blindfold, ghost: Ghost,
};
const TRACK_MOVED: Record<string, string> = { blind: '/puzzles/blindfold', voice: '/play/voice' };

export default function Vision() {
  const { state, report, error } = useVisionState();
  const [params, setParams] = useSearchParams();
  const track = params.get('track');
  if (track && TRACK_MOVED[track]) {
    const rest = new URLSearchParams(params);
    rest.delete('track');
    return <Navigate to={redirectTarget(TRACK_MOVED[track], rest.toString())} replace />;
  }
  if (error) return <Page><EmptyState title="The drills could not be loaded" body={error} /></Page>;
  if (!state) return <Page><Spinner label="Loading the drills" /></Page>;

  const active = DRILLS.find((d) => d.id === params.get('drill'))?.id;
  if (active) {
    const C = COMPONENTS[active];
    return (
      <C
        state={state.drills[active]}
        maxLevel={state.maxLevel[active]}
        report={(success: boolean, o?: Result) => report(active, success, { level: state.drills[active].level, ...o })}
        moved={state.moved}
        onBack={() => setParams({})}
      />
    );
  }
  return (
    <Page>
      <BarRating id="vision" />
      <p>Short drills for seeing the whole board. Five minutes is enough.</p>
      <Rows>
        {DRILLS.map((d) => <Row key={d.id} to={`?drill=${d.id}`} name={d.title} note={state.drills[d.id].plays ? `${d.note}. Best ${d.best(state.drills[d.id])}` : d.note} count={<RatingNumber id={`vision.${d.id}`} />} />)}
      </Rows>
    </Page>
  );
}
