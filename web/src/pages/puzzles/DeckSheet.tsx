import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { DeckStatus, ParkedCard, ParkReason } from '../../../../shared/types';
import { api, errText } from '../../lib/api';
import { Button } from '../../ui/Button';
import { Sheet } from '../../ui/Sheet';
import { toast } from '../../ui/Toast';
import { played } from '../../trainer/say';
import { atMove } from './cardTask';
import { moveName } from '../../lib/settings';

const nr = (n: number) => n.toLocaleString('en-US');
const date = (ts: number) => new Date(ts).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
const LABEL: Record<string, string> = { mistake: 'Mistake', miss: 'Miss', blunder: 'Blunder', inaccuracy: 'Inaccuracy' };
const why = (d: DeckStatus): Array<[ParkReason, string]> => [
  ['old', `from games more than ${d.days} days old`], ['many', `more than two from one game, or over the ${d.max} newest`], ['unclear', 'no clear lesson: the best move was only a little better, or the review calls it less than a mistake'],
  ['game', 'not from a rated game'], ['line', 'only the position after move 4 of a lost game, with no answer to find'],
];

export default function DeckSheet({ deck, onClose, onChange }: { deck: DeckStatus; onClose: () => void; onChange: (d: DeckStatus) => void }) {
  const [cards, setCards] = useState<ParkedCard[] | null>(null);
  const [end, setEnd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const more = useCallback((from: number) => {
    api<{ cards: ParkedCard[] }>(`/model/srs/deck?from=${from}`).then((r) => { setCards((c) => (from ? [...(c ?? []), ...r.cards] : r.cards)); setEnd(r.cards.length < 30); }).catch((e) => setError(errText(e)));
  }, []);
  useEffect(() => { if (!deck.told) void api('/model/srs/deck/told', { method: 'POST' }).catch(() => {  }); }, [deck.told]);
  const act = async (path: string, said: string, body?: object) => {
    setBusy(true); setError(null);
    try { const r = await api<{ deck: DeckStatus }>(`/model/srs/deck/${path}`, { json: body ?? {} }); onChange(r.deck); toast(said); return true; } catch (e) { setError(errText(e)); return false; } finally { setBusy(false); }
  };
  const back = async (c: ParkedCard) => { if (await act('back', 'It is asked again.', { ids: [c.id] })) setCards((x) => x?.filter((y) => y.id !== c.id) ?? null); };
  return (
    <Sheet open onClose={onClose} title={deck.undone ? 'All your mistakes are asked' : `${nr(deck.live)} mistakes to work on`}>
      {deck.undone ? (
        <>
          <p>You put every old card back. That is {nr(deck.live)} positions, more than anyone can finish.</p>
          <p><Button disabled={busy} onClick={() => void act('park', 'The old ones are parked.')}>Park the old ones again</Button></p>
        </>
      ) : (
        <>
          <p>A card for every mistake of every game is more than anyone can finish. So you are asked the newest ones where there is something to find. The other {nr(deck.parked)} are parked. Nothing is deleted, and what you have answered before stays.</p>
          <h3>Why they are parked</h3>
          <ul className="pz-why">{why(deck).filter(([k]) => deck.why[k]).map(([k, text]) => <li key={k}><b>{nr(deck.why[k]!)}</b> {text}</li>)}</ul>
          <div className="ui-row">
            <Button onClick={onClose}>Good</Button>
            {deck.undoUntil && <Button variant="plain" disabled={busy} onClick={() => void act('undo', 'Every card is back as it was.')}>Undo</Button>}
            {deck.undoUntil && <span className="ui-muted">Undo works until {date(deck.undoUntil)}.</span>}
          </div>
          <h3>Bring one back</h3>
          {cards === null ? <Button variant="quiet" onClick={() => more(0)}>Show the parked ones</Button> : (
            <>
              <ul className="pz-sets">
                {cards.map((c) => (
                  <li key={c.id}>
                    <Link className="ui-rowlink" to={atMove(c.gameId, c.ply)}>
                      <span className="name">{LABEL[c.label ?? ''] ?? 'Mistake'}{c.played ? `, ${moveName(played(c.fen, c.played)?.san ?? '')}` : ''}</span>
                      <span className="note">{[c.opponent ? `Against ${c.opponent}` : '', date(c.ts), c.ply ? `move ${Math.ceil(c.ply / 2)}` : ''].filter(Boolean).join(', ')}</span>
                    </Link>
                    <Button variant="plain" size="sm" disabled={busy} onClick={() => void back(c)}>Bring back</Button>
                  </li>
                ))}
              </ul>
              {!end && <Button variant="quiet" onClick={() => more(cards.length)}>Show more</Button>}
            </>
          )}
        </>
      )}
      {error && <p className="ui-error" role="alert">{error}</p>}
    </Sheet>
  );
}
