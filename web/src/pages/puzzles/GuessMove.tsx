import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Chess } from 'chess.js';
import type { Guessed, GuessGame } from '../../../../shared/modes';
import { api, errText } from '../../lib/api';
import { judgeMove } from '../../lib/reviewApi';
import { moveName, usePrefs } from '../../lib/settings';
import { usePhone } from '../../lib/usePhone';
import { BarRating, RatedLine, useRated } from '../../ratings/SectionRating';
import { outbox, sent, useTrainer } from '../../trainer/browser';
import TrainerView from '../../trainer/TrainerView';
import { useOver } from '../../trainer/useOver';
import Analysis from '../Analysis';
import { Button } from '../../ui/Button';
import EmptyState from '../../ui/EmptyState';
import { Page, usePageBar } from '../../ui/Page';
import Spinner from '../../ui/Spinner';
import { useModeNumbers } from './useNext';
import './puzzles.css';

const FROM = 18;
interface Ply { before: string; uci: string; san: string }

const surname = (name: string): string => name.split(',')[0].trim() || name;
const points = (v: number) => `${(100 * v).toFixed(1)}%`;
const mean = (v: ReadonlyArray<number | null>) => { const x = v.filter((n): n is number => n !== null); return x.length ? x.reduce((a, b) => a + b, 0) / x.length : null; };

export default function GuessMove() {
  const [q, setQ] = useSearchParams(), asked = q.get('game');
  const his = usePrefs(), phone = usePhone(), { n, again } = useModeNumbers();
  const [game, setGame] = useState<GuessGame | null>(null), [failed, setFailed] = useState<string | null>(null);
  const [at, setAt] = useState(FROM), [over, setOver] = useState(false), [all, setAll] = useState<Guessed[]>([]);
  const [got, take] = useRated();
  const run = useRef(0), plies = useMemo<Ply[]>(() => { if (!game) return []; const c = new Chess(); return game.san.map((x) => { const m = c.move(x); return { before: m.before, uci: m.lan, san: m.san }; }); }, [game]);
  const now = useRef({ game, plies, at }); now.current = { game, plies, at };

  const [t, s] = useTrainer((task, a) => {
    const { game: g, plies: p, at: ply } = now.current, target = p[ply], me = run.current;
    if (!g || !target) return;
    const mine = a.how === 'shown' || a.how === 'hint' ? null : a.moves[a.moves.length - 1], same = mine === target.uci;

    void (async () => {
      const [m, h] = await Promise.all([judgeMove(target.before, target.uci), mine && !same ? judgeMove(target.before, mine) : null]).catch(() => [null, null] as const);
      const master = m && !m.unavailable ? m.loss : null, own = same ? master : h && !h.unavailable ? h.loss : null;
      outbox.send('/modes/answer', { mode: 'guess', item: `${g.id}:${ply}`, kind: same ? 'same' : a.ok ? 'other' : 'wrong', choice: mine ?? undefined, ok: a.ok, timeMs: a.timeMs, ts: Date.now(), ...(own !== null && master !== null ? { loss: own, ref: master } : {}) }, { ok: (r) => { take(task.key)(r); again(); } });
      if (me === run.current) setAll((x) => [...x.filter((o) => o.ply !== ply), { ply, his: own, master: own === null ? null : master, same }]);
    })();
  }, { acceptGood: () => true });

  const shown = useRef<string | null>(null);
  const load = useCallback((id?: string | null) => {
    const me = ++run.current;
    t.clear(); setGame(null); setFailed(null); setOver(false); setAll([]); shown.current = null;

    void sent().then(() => api<{ item: GuessGame }>(`/modes/next/guess${id ? `?game=${encodeURIComponent(id)}` : ''}`, { signal: AbortSignal.timeout(20_000) }))
      .then(({ item }) => {
        if (me !== run.current) return;
        const first = FROM + (item.result === '0-1' ? 1 : 0), last = item.done[item.done.length - 1]?.ply;
        shown.current = item.id; setAll(item.done); setAt(last === undefined ? first : last + 2); setGame(item);
        if (item.id !== id) setQ({ game: item.id }, { replace: true });
      })
      .catch((e) => { if (me === run.current) setFailed(errText(e)); });
  }, [t, setQ]);
  useEffect(() => { if (!asked || asked !== shown.current) load(asked); }, [load, asked]);
  useEffect(() => () => { run.current++; }, []);
  useEffect(() => {
    const p = plies[at], before = plies[at - 1];
    if (!game || over) return;
    if (!p) { setOver(true); return; }
    t.load({ key: `${game.id}.${at}`, fen: before.before, setup: before.uci, line: [p.uci], goodIsRight: true });
  }, [game, plies, at, over, t]);
  const whole = useOver(), look = () => { if (game && !whole.over) whole.open({ fen: plies[0].before, line: plies.map((x) => x.uci), side: null, at: Math.min(at, plies.length - 1), orientation: game.result === '1-0' ? 'white' : 'black' }); };
  const keyA = useRef(look); keyA.current = look;
  useEffect(() => {
    if (!over) return;
    const f = (e: KeyboardEvent) => { if (e.key === 'a' && !e.metaKey && !e.ctrlKey && !e.altKey && !document.querySelector('.tr-keep[hidden]')) { e.preventDefault(); keyA.current(); } };
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  }, [over]);
  usePageBar(null, game ? `${surname(game.white)} against ${surname(game.black)}${game.year ? `, ${game.year}` : ''}` : null);

  if (failed) return <Page><EmptyState title="No game came back" body={failed} action={<Button onClick={() => load()}>Try again</Button>} /></Page>;
  if (!game) return <Page><Spinner label="Choosing a game" /></Page>;
  const hisLoss = mean(all.map((x) => x.his)), ref = mean(all.map((x) => x.master)), winner = surname(game.result === '1-0' ? game.white : game.black);
  const about = `${game.white}${game.whiteElo ? ` (${game.whiteElo})` : ''} against ${game.black}${game.blackElo ? ` (${game.blackElo})` : ''}, ${game.result}, ${game.event || 'event unknown'}${game.year && !game.event?.includes(String(game.year)) ? `, ${game.year}` : ''}.`;
  if (over) return (
    <>
    {whole.over && <Analysis over={{ ...whole.over, onBack: whole.close, onNext: () => { whole.close(); load(); }, nextLabel: 'Next game', backLabel: 'Back to the result' }} />}
    <div className="tr-keep" hidden={!!whole.over}>
    <Page>
      <BarRating id="guess" />
      <p className="ui-prompt">{all.length ? `${all.filter((x) => x.same).length} of ${all.length} moves were the ones ${winner} played.` : 'You ended the game before your first move.'}</p>
      {hisLoss !== null && ref !== null && <p>On average your move lowered the chances by <b>{points(hisLoss)}</b>, the one of {winner} by <b>{points(ref)}</b>.</p>}
      <p className="ui-muted">{about}</p>
      <p className="ui-row"><Button onClick={() => load()}>Next game</Button><Button variant="plain" onClick={look}>Analysis</Button></p>
    </Page>
    </div>
    </>
  );
  const target = plies[at], one = all.find((x) => x.ply === at);
  return (
    <TrainerView t={t} s={s} onNext={() => setAt((v) => v + 2)} nextLabel={phone ? 'Next' : 'Next move'} autoNext={his['puzzles.next']} skip={false}
      prompt={`You are ${winner}. Your move ${Math.floor(at / 2) + 1}.`}
      more={s.phase !== 'replied' && <Button variant="quiet" onClick={() => setOver(true)}>Stop</Button>}
      outcome={(
        <RatedLine section="guess" got={got[s.task?.key ?? '']}>
          <p>{one?.same ? `${winner} played it too.` : `${winner} played ${moveName(target.san)}.`}</p>
          <p className="ui-muted">{one && one.his !== null && one.master !== null ? (one.same ? `It cost ${points(one.his)} against the best move.` : `Yours cost ${points(one.his)}, this one ${points(one.master)}.`) : '\u00a0'}</p>
        </RatedLine>
      )}
      foot={(
        <>
          <p className="kv"><span>This game <b>{all.length}</b> {all.length === 1 ? 'move' : 'moves'}</span>{hisLoss !== null && ref !== null && <span>Cost per move <b>{points(hisLoss)}</b>, {winner} <b>{points(ref)}</b></span>}</p>
          {n && n.guess.moves > 0 && n.guess.loss !== null && n.guess.master !== null && <p>All games: {n.guess.moves} moves, {points(n.guess.loss)} each, the masters {points(n.guess.master)}.</p>}
          <p>{about}</p>
        </>
      )}
    >
      <BarRating id="guess" />
    </TrainerView>
  );
}
