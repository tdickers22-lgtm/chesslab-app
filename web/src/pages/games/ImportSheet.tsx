import { useEffect, useRef, useState } from 'react';
import { playerName } from '../../../../shared/identity';
import { useOffline } from '../../components/NetStatus';
import { api, errText } from '../../lib/api';
import { Button } from '../../ui/Button';
import { Segmented } from '../../ui/Tabs';
import Sheet from '../../ui/Sheet';
import Spinner from '../../ui/Spinner';

interface ImportResult {
  inserted: number;
  analyzing: number;
  parsed?: number;
  duplicates?: number;
  skipped?: number;
  colorUnknown?: number;
}
interface ImportStatus {
  bySource: Record<string, number>;
  imported: number;
  pendingAnalysis: number;
  analysis: { analyzing: boolean; remaining: number; analyzed: number; absorbed: number; lastError: string | null };
}

type Source = 'pgn' | 'lichess';
const SOURCES: ReadonlyArray<{ value: Source; label: string }> = [
  { value: 'pgn', label: 'PGN' },
  { value: 'lichess', label: 'From lichess' },
];
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function resultLine(r: ImportResult): string {
  const parts = [r.inserted > 0 ? `${plural(r.inserted, 'new game')} imported` : 'No new game'];
  if (r.duplicates) parts.push(`${r.duplicates} already here`);
  if (r.skipped) parts.push(`${r.skipped} skipped (could not be read or too short)`);
  if (r.colorUnknown) parts.push(`${r.colorUnknown} left out because neither player is you (choose your side to add ${r.colorUnknown === 1 ? 'it' : 'them'})`);
  if (r.analyzing > 0) parts.push(`${r.analyzing} being analysed now`);
  return `${parts.join(', ')}.`;
}

export default function ImportSheet({ open, onClose, onImported }: { open: boolean; onClose: () => void; onImported: () => void }) {
  const [source, setSource] = useState<Source>('pgn');
  const [pgn, setPgn] = useState('');
  const [color, setColor] = useState('');
  const [bots, setBots] = useState(false);
  const [username, setUsername] = useState('');
  const [max, setMax] = useState('100');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [err, setErr] = useState('');
  const [status, setStatus] = useState<ImportStatus | null>(null);
  const pollRef = useRef<number | undefined>(undefined);
  const offline = useOffline();
  const answer = useRef<HTMLDivElement>(null);

  useEffect(() => { if (result || err) answer.current?.scrollIntoView({ block: 'nearest' }); }, [result, err]);

  useEffect(() => {
    if (!open) return;
    let dead = false;
    const tick = async () => {
      try {
        const s = await api<ImportStatus>('/import/status');
        if (dead) return;
        setStatus(s);
        const active = s.analysis.analyzing || s.pendingAnalysis > 0;
        pollRef.current = window.setTimeout(tick, active ? 2500 : 15000);
      } catch {
        if (!dead) pollRef.current = window.setTimeout(tick, 15000);
      }
    };
    tick();
    return () => { dead = true; window.clearTimeout(pollRef.current); };
  }, [open]);

  const run = async (path: string, body: Record<string, unknown>, clear?: () => void) => {
    setBusy(true); setErr(''); setResult(null);
    try {
      const r = await api<ImportResult>(path, { json: body });
      setResult(r);
      if (r.inserted > 0) { clear?.(); onImported(); }
    } catch (e) {
      setErr(errText(e));
    } finally { setBusy(false); }
  };

  const readFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setErr(''); setResult(null);
    try { setPgn((await Promise.all([...files].map((f) => f.text()))).join('\n\n')); }
    catch { setErr('That file could not be read.'); }
  };

  const a = status?.analysis;

  return (
    <Sheet open={open} onClose={onClose} title="Import games">
      <div className="gi-body">
        <p className="gi-help">Imported games are analysed by Stockfish like your chess.com games, so you can review them. Your statistics count rated chess.com games only.</p>
        <Segmented value={source} options={SOURCES} onChange={(v) => { setSource(v); setResult(null); setErr(''); }} label="Where from" />

        {source === 'pgn' ? (
          <form className="gi-form" onSubmit={(e) => { e.preventDefault(); if (pgn.trim() && !busy) run('/import/pgn', { pgn, color: color || undefined, kind: bots ? 'bot' : undefined }, () => setPgn('')); }}>
            <label className="gi-field">
              <span className="gi-label">Which side did you play?</span>
              <select value={color} onChange={(e) => setColor(e.target.value)}>
                <option value="">Work it out from the tags</option>
                <option value="white">I played White</option>
                <option value="black">I played Black</option>
              </select>
            </label>
            <label className="gi-field">
              <span className="gi-label">PGN, one game or many</span>
              <textarea
                className="gi-pgn mono"
                rows={8}
                value={pgn}
                onChange={(e) => setPgn(e.target.value)}
                placeholder={`[White "${playerName()}"]\n[Black "Opponent"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 ...`}
              />
            </label>
            <label className="gi-field">
              <span className="gi-label">Or open PGN files</span>
              <input type="file" accept=".pgn,.txt" multiple onChange={(e) => { void readFiles(e.target.files); e.target.value = ''; }} />
            </label>
            <label className="gi-check">
              <input type="checkbox" checked={bots} onChange={(e) => setBots(e.target.checked)} />
              <span>These are games against bots</span>
            </label>
            <div className="gi-actions">
              <Button type="submit" disabled={busy || !pgn.trim()}>{busy ? 'Importing' : 'Import PGN'}</Button>
              <span className="gi-dim">Pasting the same game twice is safe.</span>
            </div>
          </form>
        ) : (
          <form className="gi-form" onSubmit={(e) => { e.preventDefault(); if (username.trim() && !busy && !offline) run('/import/lichess', { username: username.trim(), max: Number(max) || 100 }); }}>
            <label className="gi-field">
              <span className="gi-label">Lichess username</span>
              <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="e.g. DrNykterstein" autoComplete="off" />
            </label>
            <label className="gi-field">
              <span className="gi-label">How many recent games</span>
              <select value={max} onChange={(e) => setMax(e.target.value)}>
                {['30', '100', '200', '300'].map((n) => <option key={n} value={n}>Last {n}</option>)}
              </select>
            </label>
            <div className="gi-actions">
              <Button type="submit" disabled={busy || !username.trim() || offline}>{busy ? 'Importing' : 'Import from lichess'}</Button>
            </div>
            {offline && <p className="gi-note">This needs the internet. A pasted PGN still imports and analyses offline.</p>}
          </form>
        )}

        {busy && <Spinner label="Importing" />}
        <div ref={answer}>
          {err && <p className="gi-err" role="alert">{err}</p>}
          {result && <p className="gi-result" role="status">{resultLine(result)}</p>}
        </div>

        {status && (
          <div className="gi-status">
            <span>In ChessLab: {(status.bySource.chesscom ?? 0).toLocaleString()} chess.com, {(status.bySource.lichess ?? 0).toLocaleString()} lichess, {(status.bySource.pgn ?? 0).toLocaleString()} from PGN.</span>
            {a?.analyzing && <span> Analysing imported games: {a.remaining} waiting, {a.analyzed} done.</span>}
            {!a?.analyzing && status.pendingAnalysis > 0 && <span> {plural(status.pendingAnalysis, 'imported game')} still waiting for analysis.</span>}
            {a?.lastError && <span className="gi-err"> Last analysis error: {a.lastError}</span>}
          </div>
        )}
      </div>
    </Sheet>
  );
}
