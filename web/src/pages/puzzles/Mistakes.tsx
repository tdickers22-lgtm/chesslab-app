import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { DeckStatus } from '../../../../shared/types';
import { themeName } from '../../../../shared/puzzleThemes';
import { api, errText } from '../../lib/api';
import { usePrefs } from '../../lib/settings';
import { LEAK_LABEL } from '../session/SessionChooser';
import { BarRating, RatedLine, useRated } from '../../ratings/SectionRating';
import { outbox, useTrainer } from '../../trainer/browser';
import TrainerView from '../../trainer/TrainerView';
import { Button, ButtonLink } from '../../ui/Button';
import EmptyState from '../../ui/EmptyState';
import { Page, usePageBar } from '../../ui/Page';
import Spinner from '../../ui/Spinner';
import { cardTask, type Card } from './cardTask';
import DeckSheet from './DeckSheet';
import { currentPlayer } from '../../lib/player';
import './puzzles.css';

interface Dose { cap: number; done: number; remainingToday: number; backlog: number; newCap: number; newToday: number }
interface Queue { cards: Card[]; dose?: Dose; deck?: DeckStatus; pool?: { total: number; leak: string | null } }
const nr = (n: number) => n.toLocaleString('en-US');

export default function Mistakes() {
  const [params, setParams] = useSearchParams();
  const theme = params.get('theme') ?? '';
  const kind = theme ? 'theme' : params.get('pool') === 'filtered' || params.has('block') ? 'filtered' : 'due';
  const leak = kind === 'filtered' ? params.get('leak') : null;
  const his = usePrefs();
  const [q, setQ] = useState<Queue | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [idx, setIdx] = useState(0);
  const [tally, setTally] = useState({ right: 0, not: 0 });
  const [sheet, setSheet] = useState(params.has('parked'));
  const run = useRef(0);

  const had = useRef(new Set<number>());

  const url = useMemo(() => (kind === 'filtered' ? `/model/srs/filtered?${new URLSearchParams({ limit: '30', ...(leak ? { leak } : {}) })}`
    : kind === 'theme' ? `/model/srs/due?${new URLSearchParams({ theme })}` : '/model/srs/due'), [kind, leak, theme]);

  const [got, take] = useRated();
  const [t, s] = useTrainer((task, a) => {
    const id = Number(task.key.split(':')[0]);
    had.current.add(id);
    setTally((x) => (a.ok ? { ...x, right: x.right + 1 } : { ...x, not: x.not + 1 }));
    outbox.send('/model/srs/review', { cardId: id, pass: a.ok, timeMs: a.timeMs, ts: Date.now() }, { ok: take(task.key) });
  });

  const load = useCallback(() => {
    const mine = ++run.current;
    t.clear();
    setQ(null); setError(null); setIdx(0); setTally({ right: 0, not: 0 });

    api<Queue>(url, { signal: AbortSignal.timeout(20_000) })
      .then((r) => { if (mine === run.current) { setQ({ ...r, cards: r.cards.filter((c) => !had.current.has(c.id)) }); if (r.deck && !currentPlayer()?.app && !r.deck.told && r.deck.parked > 0 && !r.deck.undone) setSheet(true); } })
      .catch((e) => { if (mine === run.current) setError(errText(e)); });
  }, [url, t]);
  useEffect(() => { load(); return () => { run.current++; }; }, [load]);

  const card = q?.cards[idx] ?? null;
  const now = useMemo(() => (card ? cardTask(card, `${run.current}.${idx}`) : null), [card, idx]);
  useEffect(() => { if (now) t.load(now.task); }, [now, t]);

  usePageBar(null, q?.cards.length && card ? `${idx + 1} of ${q.cards.length}` : null);
  const setDeck = (deck: DeckStatus) => setQ((x) => (x ? { ...x, deck } : x));
  const closed = () => { setSheet(false); if (params.has('parked')) { const p = new URLSearchParams(params); p.delete('parked'); setParams(p, { replace: true }); } if (!q?.cards.length) load(); };
  const deck = q?.deck, dialog = sheet && deck && <DeckSheet deck={deck} onClose={closed} onChange={setDeck} />;
  const deckLine = deck && kind === 'due' && (deck.parked > 0 || deck.undone) && (
    <p><button type="button" className="ui-link" onClick={() => setSheet(true)}>{deck.undone ? 'Park the old ones again' : `${nr(deck.live)} in your deck, ${nr(deck.parked)} parked`}</button></p>
  );

  if (error) return <Page><EmptyState title="These positions could not be loaded" body={error} action={<Button onClick={load}>Try again</Button>} /></Page>;
  if (!q) return <Page><Spinner label="Loading your positions" /></Page>;
  if (!card || !now) {
    const { dose } = q, n = tally.right + tally.not, skipped = q.cards.length - n, spent = kind === 'due' && !!dose && dose.backlog > 0;
    return (
      <Page>
        <BarRating id="mistakes" />
        {dialog}
        <EmptyState
          title={n ? 'Done' : skipped ? 'You skipped them all' : spent ? 'That is all for today' : kind === 'due' ? 'Nothing is due' : 'Nothing here right now'}
          body={n ? `${tally.right} of ${n} right.${tally.not ? ` ${tally.not === 1 ? 'The other one comes' : 'The others come'} back sooner.` : ''}${skipped ? ` You skipped ${skipped}.` : ''}`
              : skipped ? 'Nothing is marked. They are still here.'
            : spent ? `Up to ${dose.newCap} new ones come tomorrow. You can change that number in Settings.`
            : 'New ones come from your games and from puzzles you fail.'}
          action={<span className="ui-row">{(n > 0 || skipped > 0) && <Button onClick={load}>{skipped ? 'Go through the skipped ones' : 'Look for more'}</Button>}<ButtonLink variant={n || skipped ? 'plain' : 'main'} to="/puzzles">Solve puzzles</ButtonLink>{kind === 'due' && <ButtonLink variant="plain" to="/puzzles/chances">Chances missed</ButtonLink>}</span>} />
        {deckLine}
      </Page>
    );
  }

  const about = kind === 'filtered' && leak ? `${now.about} From: ${LEAK_LABEL[leak] ?? leak.toLowerCase()}.` : now.about;
  const themes = now.themes.map(themeName).join(', ');

  const doneNow = q.dose ? q.dose.done + tally.right + tally.not : 0;
  return (
    <TrainerView t={t} s={s} onNext={() => setIdx((i) => i + 1)} autoNext={his['puzzles.next']} prompt={now.prompt} about={about}
      head={s.result === null && (
        <>
          {his['puzzles.showRating'] && now.rating && <span className="ui-muted">Rated {now.rating}</span>}
          {his['puzzles.showTheme'] && themes && <span className="ui-muted">{themes}</span>}
        </>
      )}
      outcome={<RatedLine section="mistakes" got={got[now.task.key]} puzzle={now.rating} themes={now.themes} />}
      source={now.game && <p><Link to={now.game}>Open the game</Link></p>}
      foot={(
        <>
          <p className="kv">
            <span><b>{tally.right}</b> right, <b>{tally.not}</b> not</span>
            {q.dose && kind === 'due' && <span>Today <b>{doneNow}</b> of {q.dose.done + q.dose.remainingToday}</span>}
            {q.pool && q.pool.total > 0 && <span>{nr(q.pool.total)} in all</span>}
          </p>
          {card.lapses > 0 && !card.sister && <p>Missed {card.lapses} {card.lapses === 1 ? 'time' : 'times'} before.</p>}
          {kind === 'theme' && <p>From your games: {theme.split(',').map(themeName).join(', ')}. <Link to="/puzzles/mistakes">Today&rsquo;s mistakes</Link></p>}
          {deckLine}
        </>
      )}
    >
      <BarRating id="mistakes" />
      {dialog}
    </TrainerView>
  );
}
