import { APP_PAGE, SITE } from '../../../shared/where';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { errText } from '../lib/api';
import { choosePlayer, lookPlayer, type FoundPlayer } from '../lib/player';
import { KEEP_TEXT, keepData, useKeepNote } from '../lib/site';
import BringFile from '../components/BringFile';
import { Button } from '../ui/Button';
import './welcome.css';

const ratingLine = ({ ratings: r }: FoundPlayer): string => {
  const has = ([['Rapid', r.rapid], ['Blitz', r.blitz], ['Bullet', r.bullet]] as const).filter(([, v]) => v !== null);
  return has.length ? has.map(([k, v]) => `${k} ${v}`).join(', ') : 'No rated games on chess.com yet';
};

export default function Welcome() {
  const go = useNavigate(), keep = useKeepNote();
  const [name, setName] = useState('');
  const [found, setFound] = useState<FoundPlayer | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const look = async (e: FormEvent) => {
    e.preventDefault();
    const n = name.trim().replace(/^.*\/(member|stats)\//, '').replace(/^@/, '');
    if (!n || busy) return;
    setBusy(true); setError('');
    try { setFound(await lookPlayer(n)); } catch (err) { setError(errText(err)); }
    setBusy(false);
  };
  const start = async () => {
    if (!found || busy) return;
    setBusy(true); setError('');
    keepData();
    try { await choosePlayer(found.name); go('/', { replace: true }); } catch (err) { setError(errText(err)); setBusy(false); }
  };

  return (
    <main className="wel">
      <div className="wel-box">
        <h1>ChessLab</h1>
        {!found ? (
          <form onSubmit={look}>
            <p className="wel-lead">It reads your chess.com games, finds what costs you points, and builds your training from it.</p>
            <label className="wel-label" htmlFor="wel-name">Your chess.com name</label>
            <input id="wel-name" className="wel-input" value={name} onChange={(e) => setName(e.target.value)} autoFocus autoComplete="off" autoCapitalize="none" spellCheck={false} />
            <p className="ui-muted">No password. chess.com shows every player's games to anyone.</p>
            {error && <p className="ui-error" role="alert">{error}</p>}
            <Button type="submit" disabled={busy || !name.trim()}>{busy ? 'Looking' : 'Continue'}</Button>
            <div className="wel-more">
              <BringFile fresh label="I have a ChessLab file" />
              {SITE && <p className="ui-muted">ChessLab runs in this browser, with nothing to install. There is also an <a href={APP_PAGE} target="_blank" rel="noreferrer">app for Mac and Windows</a>: more puzzles, a faster engine, and your files on your own disk.</p>}
            </div>
          </form>
        ) : (
          <div className="wel-found">
            <p className="wel-name">{found.name}</p>
            <p className="ui-muted">{ratingLine(found)}</p>
            <p>ChessLab now gets your games and looks at the newest 60 first. You can solve puzzles and play right away. Your own mistakes show up after the first few games, usually within minutes.</p>
            <p className="ui-muted">{SITE ? 'Your games and answers stay in this browser.' : 'Your games and answers stay on this computer.'} ChessLab counts how many people use it, without names. You can switch that off in Settings, Your data.</p>
            {keep && <p className="wel-keep">{KEEP_TEXT[keep]}</p>}
            {error && <p className="ui-error" role="alert">{error}</p>}
            <div className="wel-actions">
              <Button onClick={start} disabled={busy}>{busy ? 'Starting' : 'This is me, start'}</Button>
              <Button variant="quiet" onClick={() => { setFound(null); setError(''); }} disabled={busy}>Not me</Button>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
