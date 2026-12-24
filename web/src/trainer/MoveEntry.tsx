import { useState } from 'react';
import { Button } from '../ui/Button';
import { typedMove } from './say';

export default function MoveEntry({ fen, on, onMove, no, setNo }: {
  fen: string; on: boolean; onMove: (from: string, to: string, promotion?: string) => void;

  no: string | null; setNo: (v: string | null) => void;
}) {
  const [text, setText] = useState('');
  return (
    <form className="tr-entry" onSubmit={(e) => {
      e.preventDefault();
      if (!on || !text.trim()) return;
      const m = typedMove(fen, text);
      if (m) { setNo(null); setText(''); onMove(m.from, m.to, m.promotion); } else setNo(text.trim());
    }}>
      <div className="ui-row">
        <input value={text} onChange={(e) => { setText(e.target.value); setNo(null); }} placeholder="Type a move, like Qh4" aria-label="Your move" spellCheck={false} autoComplete="off" autoCapitalize="off" autoFocus={matchMedia('(pointer: fine)').matches} />
        <Button type="submit" variant="plain" disabled={!on}>Play</Button>
      </div>
      <p className="ui-muted" role="status">{no ? `${no} is not possible in the position you have reached. Nothing is marked.` : 'Or click the two squares on the board.'}</p>
    </form>
  );
}
