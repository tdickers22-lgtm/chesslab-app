import { Fragment, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ENDGAME_GROUPS } from '../../../shared/endgames';
import { evenShare, type Share } from '../../../shared/modes';
import { parseSet } from '../../../shared/puzzleSet';
import { levelOfSet, ratingText, rowSection } from '../../../shared/ratings';
import { PLACES, hubPages, type Place, type RouteEntry } from '../../../shared/routes';
import type { TrainNumbers } from '../../../shared/types';
import { api } from '../lib/api';
import { useRatings } from '../lib/ratings';
import { RATINGS_PATH, RatingNumber } from '../ratings/SectionRating';
import { ButtonLink } from '../ui/Button';
import { BarActions, Page } from '../ui/Page';
import { Row, Rows } from '../ui/Row';

const n = (v: number | null | undefined, word: string) => (v ? `${v.toLocaleString('en-US')} ${word}` : undefined);

const even = (a: Share, b: Share) => { const v = evenShare(a, b); return v === null ? undefined : `${Math.round(100 * v)}% right`; };

function numbers(t: TrainNumbers | null): Record<string, string | undefined> {
  if (!t) return {};
  return {
    '/puzzles/mistakes': n(t.mistakesDue, 'today'), '/puzzles/rush': t.rushBest ? `Best ${t.rushBest}` : undefined, '/puzzles/chances': n(t.chances, 'of yours'),
    '/puzzles/tactic-or-not': even(t.modes.tactic.there, t.modes.tactic.quiet), '/puzzles/two-moves': even(t.modes.two.loses, t.modes.two.fine),
    '/puzzles/repeat': t.modes.repeat && t.modes.repeat.round > 0 ? `Round ${t.modes.repeat.round}` : undefined, '/puzzles/guess': n(t.modes.guess.moves, 'moves'), '/openings': n(t.openingsDue, 'due'),
    '/endgames/wins': n(t.decks.wins, 'positions'), '/endgames/draws': n(t.decks.draws, 'positions'), '/endgames/convert': n(t.decks.convert, 'positions'),
  };
}

export default function Train() {
  const [t, setT] = useState<TrainNumbers | null>(null), [asked, setAsked] = useState(false);
  useEffect(() => { let live = true; api<TrainNumbers>('/train').then((r) => { if (live) setT(r); }).catch(() => {  }).finally(() => { if (live) setAsked(true); }); return () => { live = false; }; }, []);
  const waiting = numbers(t), all = useRatings();
  const pages = hubPages('train');
  const one = (to: string, name: string, note: string) => {
    const s = rowSection(to);
    return <Row key={to} to={to} name={name} note={waiting[to] ? `${note}. ${waiting[to]}` : note} count={s && all && (Array.isArray(s) ? (s.some((x) => all.get(x.id)?.n) ? s : []).map((x) => `${x.label} ${ratingText(all.get(x.id))}`).join(', ') || ratingText(undefined) : <RatingNumber id={s as string} />)} />;
  };
  const row = (r: RouteEntry) => one(r.path, r.label, r.description), place = (p: Place) => one(p.to, p.label, p.hint);
  const places = (g: Place['group']) => PLACES.filter((p) => p.group === g && !p.one).map(place);

  const kinds = (g: string) => <p key={`k${g}`} className="tr-kinds">{PLACES.filter((p) => p.one === g).map((p, i) => <Fragment key={p.to}>{i > 0 && ', '}<Link to={p.to}>{p.label}</Link></Fragment>)}</p>;
  const endings = PLACES.filter((p) => p.group === 'endgames' && !p.one).flatMap((p) => { const g = ENDGAME_GROUPS.find((x) => p.to === `/endgames/${x.id}`); return g ? [place(p), kinds(g.id)] : [place(p)]; });
  return (
    <Page wide>
      <BarActions><ButtonLink variant="quiet" size="sm" to={RATINGS_PATH}>Ratings</ButtonLink></BarActions>

      <p className="page-start">{asked && (t?.mistakesDue
        ? <ButtonLink to="/puzzles/mistakes">Start: {t.mistakesDue} of your mistakes today</ButtonLink>
        : <ButtonLink to="/puzzles?pool=new">Start: puzzles at your level</ButtonLink>)}</p>
      <div className="hub-cols">
        <section aria-labelledby="tr-p"><h2 id="tr-p">Puzzles</h2><Rows>{pages.filter((r) => r.group === 'puzzles').map(row)}</Rows>
          {!!t?.sets?.length && <><h2>Your sets</h2><Rows>{t.sets.map((s) => <Row key={s.id} to={`/puzzles?${s.spec}`} name={s.name} count={<RatingNumber id={levelOfSet(parseSet(new URLSearchParams(s.spec)))} />} />)}</Rows></>}</section>
        <section aria-labelledby="tr-e">
          <h2 id="tr-e">Endgames</h2><Rows>{pages.filter((r) => r.group === 'endgames').map(row)}{endings}</Rows>
        </section>
        <section aria-labelledby="tr-o">
          <h2 id="tr-o">Openings</h2><Rows>{pages.filter((r) => r.group === 'openings').map(row)}{places('openings')}</Rows>
          <h2>Practical endings</h2><Rows>{places('practical')}</Rows>
        </section>
      </div>
    </Page>
  );
}
