import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Chess } from 'chess.js';
import Board from '../components/Board';
import { api, errText } from '../lib/api';
import { bottomSide } from '../lib/settings';
import { Button } from '../ui/Button';
import { Field, Select } from '../ui/Controls';
import EmptyState from '../ui/EmptyState';
import { Moves, useStepKeys } from '../ui/Moves';
import { usePageBar } from '../ui/Page';
import { Sheet } from '../ui/Sheet';
import Spinner from '../ui/Spinner';
import StepBar from '../ui/StepBar';
import { TrainerLayout } from '../ui/TrainerLayout';

const START_FEN = new Chess().fen();
const LIMIT = 40;

interface Status { available: boolean; games: number; collections?: number; from?: number; to?: number }
interface Collection { tag: string; n: number; kind: 'player' | 'opening'; label: string }
interface GameRow {
  id: string; white: string; black: string; result: string; event: string; site: string;
  date: string; year: number | null; eco: string | null; ply: number;
  whiteElo: number | null; blackElo: number | null;
}
interface GameFull {
  id: string; white: string; black: string; result: string; event: string; site: string;
  date: string; year: number | null; round: string | null; eco: string | null;
  whiteElo: number | null; blackElo: number | null;
  san: string[]; legal: boolean; tags: string[];
}

const KEYS = ['player', 'vs', 'eco', 'yearMin', 'yearMax', 'minElo', 'result', 'maxMoves', 'startsWith', 'tag', 'order'] as const;
type Filters = Record<typeof KEYS[number], string>;
const read = (p: URLSearchParams): Filters => Object.fromEntries(KEYS.map((k) => [k, p.get(k) ?? (k === 'order' ? 'elo' : '')])) as Filters;
const ORDERS = [
  { value: 'elo', label: 'Strongest players first' }, { value: 'newest', label: 'Newest first' }, { value: 'oldest', label: 'Oldest first' },
  { value: 'longest', label: 'Longest first' }, { value: 'shortest', label: 'Shortest first' },
];
const RESULTS = [{ value: '', label: 'Any' }, { value: '1-0', label: 'White won' }, { value: '0-1', label: 'Black won' }, { value: '1/2-1/2', label: 'Draw' }];

function movetext(san: string[]): string {
  const out: string[] = [];
  san.forEach((s, i) => {
    if (i % 2 === 0) out.push(`${i / 2 + 1}.`);
    out.push(s);
  });
  return out.join(' ');
}

function wrap(text: string, width: number): string {
  const lines: string[] = [];
  let cur = '';
  for (const word of text.split(' ')) {
    if (cur && cur.length + 1 + word.length > width) { lines.push(cur); cur = word; }
    else cur = cur ? `${cur} ${word}` : word;
  }
  if (cur) lines.push(cur);
  return lines.join('\n');
}

function toPgn(g: GameFull): string {
  const tags: [string, string][] = [
    ['Event', g.event || '?'], ['Site', g.site || '?'], ['Date', g.date || '????.??.??'],
    ['Round', g.round || '?'], ['White', g.white || '?'], ['Black', g.black || '?'],
    ['Result', g.result || '*'],
  ];
  if (g.eco) tags.push(['ECO', g.eco]);
  if (g.whiteElo) tags.push(['WhiteElo', String(g.whiteElo)]);
  if (g.blackElo) tags.push(['BlackElo', String(g.blackElo)]);
  const header = tags.map(([k, v]) => `[${k} "${v.replace(/"/g, "'")}"]`).join('\n');
  return `${header}\n\n${wrap(`${movetext(g.san)} ${g.result || '*'}`.trim(), 80)}\n`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch {  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch { return false; }
}

function framesFor(san: string[]): { fen: string; last?: [string, string]; san?: string }[] {
  const c = new Chess();
  const frames: { fen: string; last?: [string, string]; san?: string }[] = [{ fen: START_FEN }];
  for (const s of san) {
    try {
      const m = c.move(s);
      frames.push({ fen: c.fen(), last: [m.from, m.to], san: m.san });
    } catch { break; }
  }
  return frames;
}

const withElo = (name: string, elo: number | null) => `${name || 'Unknown'}${elo ? ` (${elo})` : ''}`;
const known = (s: string | null) => (s && s !== '?' ? s : '');

export default function Classics() {
  const [params, setParams] = useSearchParams();
  const query = useMemo(() => read(params), [params]);
  const page = Math.max(0, Number(params.get('page')) || 0);
  const gameId = params.get('game');
  const queryKey = KEYS.map((k) => query[k]).join('|');

  const [status, setStatus] = useState<Status | null>(null);
  const [down, setDown] = useState<string | null>(null);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [form, setForm] = useState<Filters>(query);
  const [filters, setFilters] = useState(false);
  const [rows, setRows] = useState<GameRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const [game, setGame] = useState<GameFull | null>(null);
  const [gameErr, setGameErr] = useState(false);
  const [at, setAt] = useState(0);
  const [flip, setFlip] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    api<Status>('/masters/status').then(setStatus).catch((e) => setDown(errText(e)));
    api<Collection[]>('/masters/collections').then((c) => setCollections(Array.isArray(c) ? c : [])).catch(() => setCollections([]));
  }, []);

  useEffect(() => {
    setForm(query);

    if (!status) return;
    if (!status.available) { setRows([]); return; }
    let cancelled = false;
    const qs = new URLSearchParams({ order: query.order, limit: String(LIMIT), offset: String(page * LIMIT) });
    for (const k of ['player', 'eco', 'yearMin', 'yearMax', 'minElo', 'result', 'tag'] as const) if (query[k]) qs.set(k, query[k]);

    const two = query.vs.split(',').map((n) => n.trim()).filter(Boolean);
    if (two.length === 1 && query.player) two.unshift(query.player);
    if (two.length === 2) qs.set('vs', two.join(','));
    else if (two.length === 1) qs.set('player', two[0]);
    if (Number(query.maxMoves) > 0) qs.set('plyMax', String(Number(query.maxMoves) * 2));

    const start = query.startsWith.replace(/\d+\.+/g, ' ').trim();
    if (start) qs.set('startsWith', start);
    setBusy(true);
    api<GameRow[]>(`/masters/search?${qs}`)
      .then((r) => { if (!cancelled) { setRows(Array.isArray(r) ? r : []); setErr(null); } })
      .catch(() => { if (!cancelled) { setRows([]); setErr('The games could not be searched. Try again.'); } })
      .finally(() => { if (!cancelled) setBusy(false); });
    return () => { cancelled = true; };
  }, [queryKey, page, status]);

  useEffect(() => {
    setGame(null); setGameErr(false);
    if (!gameId) return;
    let cancelled = false;
    api<GameFull>(`/masters/game/${encodeURIComponent(gameId)}`)
      .then((g) => { if (!cancelled) { setGame(g); setAt(0); setFlip(false); setCopied(false); } })
      .catch(() => { if (!cancelled) setGameErr(true); });
    return () => { cancelled = true; };
  }, [gameId]);

  const frames = useMemo(() => framesFor(game?.san ?? []), [game]);
  const end = frames.length - 1;
  const cur = frames[Math.min(at, end)];
  useStepKeys(at, end, setAt, !!game && !filters);
  const last = (n: string) => n.split(',')[0];
  usePageBar(game ? `${last(game.white)} against ${last(game.black)}` : null, game ? known(String(game.year ?? '')) : status?.available ? `${status.games.toLocaleString('en-US')} games, ${status.from} to ${status.to}` : null);

  const href = (patch: Record<string, string | null>) => {
    const q = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) { if (v) q.set(k, v); else q.delete(k); }
    return `?${q}`;
  };
  const search = (f: Filters) => {
    const q = new URLSearchParams();
    for (const k of KEYS) if (f[k].trim() && !(k === 'order' && f[k] === 'elo')) q.set(k, f[k].trim());
    setFilters(false);
    setParams(q);
  };
  const submit = (e: FormEvent) => { e.preventDefault(); search(form); };
  const set = (k: keyof Filters) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const extra = KEYS.filter((k) => k !== 'player' && query[k] && !(k === 'order' && query[k] === 'elo')).length;

  const copyPgn = async () => { if (game) setCopied(await copyText(toPgn(game))); };

  return (
    <TrainerLayout
      board={<Board fen={cur?.fen ?? START_FEN} orientation={flip ? (bottomSide('white') === 'white' ? 'black' : 'white') : bottomSide('white')} lastMove={cur?.last} movableColor="none" />}
      strip={<StepBar at={at} end={end} onGo={game ? setAt : undefined} onFlip={() => setFlip((f) => !f)} />}
      actions={gameId ? (
        <><Link className="ui-btn plain" to={href({ game: null })}>Back to the list</Link>
          {game && <Button variant="quiet" onClick={copyPgn}>{copied ? 'Copied' : 'Copy the PGN'}</Button>}</>
      ) : (
        <><Button variant="plain" disabled={page === 0 || busy} onClick={() => setParams(href({ page: page > 1 ? String(page - 1) : null }))}>Back</Button>
          <Button variant="plain" disabled={(rows?.length ?? 0) < LIMIT || busy} onClick={() => setParams(href({ page: String(page + 1) }))}>More games</Button></>
      )}
    >
      {gameId ? (
        <>
          {gameErr && <EmptyState title="This game could not be loaded" body="Go back to the list and pick it again." />}
          {!game && !gameErr && <Spinner label="Loading the game" />}
          {game && (
            <>
              <p className="ui-prompt">{withElo(game.white, game.whiteElo)} against {withElo(game.black, game.blackElo)}</p>
              <p className="ui-muted">{[RESULTS.find((r) => r.value === game.result)?.label, known(game.event), game.site !== game.event ? known(game.site) : '', known(game.round) && `round ${game.round}`, game.year, game.eco].filter(Boolean).join(', ')}</p>
              {!game.legal && <p>Some moves of this game could not be read. It stops at the last good one.</p>}
              <Moves sans={frames.slice(1).map((f) => f.san!)} at={at} onGo={setAt} />
            </>
          )}
        </>
      ) : (
        <>
          <form onSubmit={submit} className="ui-row find-row">
            <input type="search" className="grow" value={form.player} onChange={set('player')} placeholder="A player, like Capablanca" aria-label="Player" />
            <Button type="submit">Search</Button>
            <Button variant="plain" onClick={() => setFilters(true)}>{extra ? `Filters (${extra})` : 'Filters'}</Button>
          </form>
          {down && <EmptyState title="The master games could not be loaded" body={down} />}
          {status && !status.available && <EmptyState title="The master games are not here" body="The file with the games (masters.db) is missing from the data folder." />}
          {err && <p className="ui-error">{err}</p>}
          {!rows && <Spinner label="Loading the games" />}
          {rows && rows.length === 0 && status?.available && !err && <EmptyState title="No games like that" body="Try fewer filters, or only the last name of the player." />}
          <div className={`ui-rows${busy ? ' busy' : ''}`}>
            {rows?.map((g) => (
              <Link key={g.id} className="ui-rowlink" to={href({ game: g.id })}>
                <span className="name">{withElo(g.white, g.whiteElo)} against {withElo(g.black, g.blackElo)}</span>
                <span className="count">{g.result === '1/2-1/2' ? 'draw' : g.result}</span>
                <span className="note">{[known(g.event), g.year, `${Math.ceil(g.ply / 2)} moves`].filter(Boolean).join(', ')}</span>
              </Link>
            ))}
          </div>
        </>
      )}
      <Sheet open={filters} title="Filters" onClose={() => setFilters(false)}>
        <form onSubmit={submit} className="filter-form">
          <Field label="Player"><input aria-label="Player" value={form.player} onChange={set('player')} placeholder="Capablanca" /></Field>
          <Field label="Two players"><input aria-label="Two players" value={form.vs} onChange={set('vs')} placeholder="Fischer, Spassky" /></Field>
          <Field label="First moves"><input aria-label="First moves" value={form.startsWith} onChange={set('startsWith')} placeholder="e4 c6 d4 d5" /></Field>
          <Field label="Collection">
            <input aria-label="Collection" list="mg-collections" value={form.tag} onChange={set('tag')} placeholder="players_Capablanca" />
            <datalist id="mg-collections">{collections.map((c) => <option key={c.tag} value={c.tag}>{`${c.label}, ${c.n.toLocaleString('en-US')} games`}</option>)}</datalist>
          </Field>
          <Field label="Opening code" desc="The ECO code, like B12"><input aria-label="Opening code" value={form.eco} onChange={set('eco')} placeholder="B12" /></Field>
          <Field label="Years"><input aria-label="From year" type="number" value={form.yearMin} onChange={set('yearMin')} placeholder="from" /><input aria-label="To year" type="number" value={form.yearMax} onChange={set('yearMax')} placeholder="to" /></Field>
          <Field label="Rated at least"><input aria-label="Rated at least" type="number" value={form.minElo} onChange={set('minElo')} placeholder="2500" /></Field>
          <Field label="At most this many moves"><input aria-label="At most this many moves" type="number" value={form.maxMoves} onChange={set('maxMoves')} placeholder="30" /></Field>
          <Field label="Result"><Select label="Result" value={form.result} options={RESULTS} onChange={(v) => setForm((f) => ({ ...f, result: v }))} /></Field>
          <Field label="Order"><Select label="Order" value={form.order} options={ORDERS} onChange={(v) => setForm((f) => ({ ...f, order: v }))} /></Field>
          <div className="ui-row"><Button type="submit">Search</Button><Button variant="quiet" onClick={() => search(read(new URLSearchParams()))}>Clear all</Button></div>
        </form>
      </Sheet>
    </TrainerLayout>
  );
}
