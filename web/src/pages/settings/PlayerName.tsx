import { useState } from 'react';
import { errText } from '../../lib/api';
import { choosePlayer, usePlayer } from '../../lib/player';
import { Button } from '../../ui/Button';
import { toast } from '../../ui/Toast';

export default function PlayerName() {
  const player = usePlayer();
  const [next, setNext] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!player) return <span className="ui-muted">Not available</span>;
  if (next === null) return <><b>{player.name}</b> <Button variant="plain" size="sm" onClick={() => setNext(player.name)}>Change</Button></>;
  const save = async () => {
    setBusy(true);
    try { const p = await choosePlayer(next.trim()); setNext(null); toast(`Games of ${p.name} from now on.`); } catch (e) { toast(errText(e)); }
    setBusy(false);
  };
  return (
    <form className="ui-field-control" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <input className="wel-input" style={{ height: 36, width: 180, fontSize: 15 }} aria-label="chess.com name" value={next} onChange={(e) => setNext(e.target.value)} autoFocus spellCheck={false} />
      <Button type="submit" size="sm" disabled={busy || !next.trim()}>Save</Button>
      <Button variant="quiet" size="sm" onClick={() => setNext(null)}>Cancel</Button>
    </form>
  );
}
