import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { DECKS, ENDGAME_GROUPS, pagesOf, type EndgameGroup, type FamilyNumbers } from '../../../../shared/endgames';
import { api } from '../../lib/api';
import { moveName } from '../../lib/settings';
import { BarRating, RatingNumber } from '../../ratings/SectionRating';
import { played } from '../../trainer/say';
import { Button, ButtonLink } from '../../ui/Button';
import { Page } from '../../ui/Page';
import { Row, Rows } from '../../ui/Row';
import Spinner from '../../ui/Spinner';
import './endgames.css';

interface Numbers { families: Record<string, FamilyNumbers>; decks: Record<string, number>; tables: boolean }
interface Own { ref: string; goal: 'W' | 'H'; opponent: string | null; men: number; rook: boolean; fen: string; played: string; ts: number }
const PUZZLES: ReadonlyArray<[to: string, name: string, section: string]> = [
  ['/puzzles?theme=endgame', 'All of them', 'endgame'], ['/puzzles?theme=rookEndgame', 'With rooks', 'endgame.rook'], ['/puzzles?theme=pawnEndgame', 'With pawns only', 'endgame.pawn'],
  ['/puzzles?theme=bishopEndgame,knightEndgame', 'With bishops or knights', 'endgame.minor'], ['/puzzles?theme=queenEndgame,queenRookEndgame', 'With queens', 'endgame.queen'],
  ['/puzzles?theme=endgame~mate', 'Mates', 'endgame.mates'], ['/puzzles?theme=endgame~masterVsMaster', 'From games between titled players', 'endgame.master'],
];

function Last({ of }: { of: FamilyNumbers | undefined }) {
  if (!of || (!of.last.length && !of.due)) return null;
  const right = of.last.filter(Boolean).length;
  return (
    <span className="eg-last">
      {of.last.length > 0 && <span className="dots" role="img" aria-label={`${right} of the last ${of.last.length} right`}>{of.last.map((ok, i) => <i key={i} className={ok ? undefined : 'no'} />)}</span>}
      {of.due > 0 && <span>{of.due} {of.due === 1 ? 'is' : 'are'} back</span>}
    </span>
  );
}

export default function Hub() {
  const [n, setN] = useState<Numbers | null>(null);
  useEffect(() => { let live = true; api<Numbers>('/tablebase/families').then((r) => { if (live) setN(r); }).catch(() => {  }); return () => { live = false; }; }, []);
  const back = Object.values(n?.families ?? {}).reduce((a, f) => a + f.due, 0);
  const group = (id: EndgameGroup) => {
    const g = ENDGAME_GROUPS.find((x) => x.id === id)!;
    return (
      <section key={id} aria-labelledby={`eg-${id}`}>
        <h2 id={`eg-${id}`}>{g.label}</h2>
        <Rows>
          <Row to={`/endgames/${id}`} name="All of these, shuffled" count={<RatingNumber id={`endgame.${id}`} />} />
          {pagesOf(id).map((f) => <Row key={f.id} to={`/endgames/${f.id}`} name={f.label} note={<>{f.hint}<Last of={n?.families[f.id]} /></>} count={<RatingNumber id={f.section} />} />)}
        </Rows>
      </section>
    );
  };
  return (
    <Page wide>
      <BarRating id="endgame" />
      <p>Play each one to its end. Any move that keeps the win or the draw is right.</p>
      {n && !n.tables && <p role="status">The endgame tables are not installed, so Stockfish checks the moves.</p>}
      <p className="ui-row page-start"><ButtonLink to="/endgames/mixed">Mixed endings</ButtonLink><span className="ui-muted">{back > 0 ? `${back} you missed ${back === 1 ? 'is' : 'are'} back today` : 'At your level, and it does not say which kind'}</span></p>
      <div className="hub-cols">
        <div>{group('rook')}</div>
        <div>{group('pawn')}{group('mates')}</div>
        <div>{group('minor')}{group('queen')}</div>
      </div>
      <div className="hub-cols eg-more">
        <section aria-labelledby="eg-d"><h2 id="eg-d">Practical endings</h2>
          <Rows>{DECKS.map((d) => <Row key={d.id} to={`/endgames/${d.id}`} name={d.label} note={n?.decks[d.id] ? `${d.hint}. ${n.decks[d.id].toLocaleString('en-US')} positions` : d.hint} count={<RatingNumber id={`endgame.${d.id}`} />} />)}</Rows></section>
        <section aria-labelledby="eg-p"><h2 id="eg-p">Endgame puzzles</h2>
          <Rows>{PUZZLES.map(([to, name, id]) => <Row key={to} to={to} name={name} count={<RatingNumber id={id} />} />)}</Rows></section>
        <section aria-labelledby="eg-o"><h2 id="eg-o">Your endings, one by one</h2><OwnList /></section>
      </div>
      <p className="ui-muted">Lessons on endings are in <Link to="/learn">Learn</Link>.</p>
    </Page>
  );
}

function OwnList() {
  const [open, setOpen] = useState(false), [list, setList] = useState<Own[] | null>(null), [all, setAll] = useState(false), [failed, setFailed] = useState(false);
  useEffect(() => { if (open && !list) api<{ endings: Own[] }>('/tablebase/own').then((r) => setList(r.endings)).catch(() => setFailed(true)); }, [open, list]);
  if (!open) return <p><Button variant="plain" onClick={() => setOpen(true)}>Show them</Button></p>;
  if (failed) return <p>They could not be loaded.</p>;
  if (!list) return <Spinner label="Loading" />;
  if (!list.length) return <p className="ui-muted">None yet. They come from your analysed games.</p>;
  return (
    <>
      <Rows>{(all ? list : list.slice(0, 10)).map((m) => (
        <Row key={m.ref} to={`/endgames?type=own&targets=${encodeURIComponent(m.ref)}`} name={`${m.goal === 'W' ? 'A win' : 'A draw'} you let slip${m.opponent ? ` against ${m.opponent}` : ''}`}
          note={`${m.rook ? 'Rook ending, ' : ''}${m.men} pieces. You played ${moveName(played(m.fen, m.played)?.san ?? m.played)}`} count={new Date(m.ts * 1000).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })} />
      ))}</Rows>
      {!all && list.length > 10 && <p><Button variant="plain" onClick={() => setAll(true)}>Show all {list.length}</Button></p>}
    </>
  );
}
