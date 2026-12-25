import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { MasterCollection, MasterFound, MasterOrder, MasterRow, MasterStatus, Understood } from '../../../shared/masters';
import { hasPage } from '../../../shared/routes';
import Board from '../components/Board';
import { api, errText } from '../lib/api';
import { bottomSide, moveName } from '../lib/settings';
import { usePhone } from '../lib/usePhone';
import { useOver } from '../trainer/useOver';
import { Button } from '../ui/Button';
import { Select } from '../ui/Controls';
import EmptyState from '../ui/EmptyState';
import { Moves, useStepKeys } from '../ui/Moves';
import { usePageBar } from '../ui/Page';
import Spinner from '../ui/Spinner';
import StepBar from '../ui/StepBar';
import { TrainerLayout } from '../ui/TrainerLayout';
import Analysis from './Analysis';
import { framesOf, pathText, START_FEN, ucisOf } from './openings/common';
import './classics.css';

const LIMIT = 40;
interface GameFull {
  id: string; white: string; black: string; result: string; event: string; site: string;
  date: string; year: number | null; round: string | null; eco: string | null;
  whiteElo: number | null; blackElo: number | null;
  san: string[]; legal: boolean; tags: string[];
}

const KEYS = ['side', 'result', 'minElo', 'maxMoves', 'order', 'tag'] as const;
type Key = typeof KEYS[number];
type Filters = Record<Key, string>;
const CHOICES: Record<Exclude<Key, 'tag'>, ReadonlyArray<{ value: string; label: string }>> = {
  side: [{ value: '', label: 'Either colour' }, { value: 'white', label: 'With White' }, { value: 'black', label: 'With Black' }],
  result: [{ value: '', label: 'Any result' }, { value: '1-0', label: 'White won' }, { value: '0-1', label: 'Black won' }, { value: '1/2-1/2', label: 'Drawn' }],
  minElo: [{ value: '', label: 'Any rating' }, ...[2200, 2400, 2500, 2600, 2700].map((n) => ({ value: String(n), label: `Both ${n} or more` }))],
  maxMoves: [{ value: '', label: 'Any length' }, ...[20, 25, 30, 40].map((n) => ({ value: String(n), label: `Up to ${n} moves` }))],
  order: [{ value: '', label: 'Strongest first' }, { value: 'newest', label: 'Newest first' }, { value: 'oldest', label: 'Oldest first' }, { value: 'shortest', label: 'Shortest first' }, { value: 'longest', label: 'Longest first' }] satisfies ReadonlyArray<{ value: MasterOrder | ''; label: string }>,
};

const wordsOf = (p: URLSearchParams): string => p.get('q') ?? [p.get('player'), p.get('vs')?.replace(',', ' vs '), p.get('eco'), p.get('startsWith'), p.get('yearMin') || p.get('yearMax') ? `${p.get('yearMin') || '1500'}-${p.get('yearMax') || '2100'}` : ''].filter(Boolean).join(' ');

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

const known = (s: string | null | undefined): string => (s && s !== '?' ? s : '');

const short = (name: string): string => { const [last, first] = name.split(',').map((x) => x.trim()); return first ? `${first[0]}. ${last}` : last || 'Unknown'; };
const RESULT: Record<string, string> = { '1-0': 'White won', '0-1': 'Black won', '1/2-1/2': 'Drawn' };
const title = (s: string): string => s.replace(/(^|[\s-])(\p{L})/gu, (_, a: string, l: string) => a + l.toUpperCase());

function readAs(u: Understood): string {
  const [a, b] = u.players.map(title);
  return [
    a && b ? `${a} against ${b}` : a ?? '',
    u.opening ? (u.opening.name ? `${a ? 'in the ' : ''}${u.opening.name}` : '') + (u.opening.moves.length ? `${u.opening.name ? ', ' : a ? 'after ' : 'After '}${pathText(u.opening.moves)}` : '') : '',
    u.eco ? `opening code ${u.eco}` : '',
    u.years ? (u.years[0] === u.years[1] ? `in ${u.years[0]}` : `from ${u.years[0]} to ${Math.min(u.years[1], new Date().getFullYear())}`) : '',
  ].filter(Boolean).join(', ');
}

export default function Classics() {
  const [params, setParams] = useSearchParams(), words = wordsOf(params), gameId = params.get('game');
  const by = useMemo(() => Object.fromEntries(KEYS.map((k) => [k, params.get(k) ?? ''])) as Filters, [params]);
  const key = [words, ...KEYS.map((k) => by[k])].join('|');
  const [status, setStatus] = useState<MasterStatus | null>(null), [down, setDown] = useState<string | null>(null), [collections, setCollections] = useState<MasterCollection[]>([]);
  const [box, setBox] = useState(words), [found, setFound] = useState<MasterFound | null>(null), [rows, setRows] = useState<MasterRow[]>([]), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null), [nonce, again] = useState(0);
  const [game, setGame] = useState<GameFull | null>(null), [gameErr, setGameErr] = useState(false), [at, setAt] = useState(0), [flip, setFlip] = useState(false), [copied, setCopied] = useState(false);
  const whole = useOver(), run = useRef(0);

  useEffect(() => {
    let timer = 0;
    const ask = () => { api<MasterStatus>('/masters/status').then((s) => { setStatus(s); setDown(null); if (s.building) timer = window.setTimeout(ask, 10_000); }).catch((e) => setDown(errText(e))); };
    ask();
    api<MasterCollection[]>('/masters/collections').then(setCollections).catch(() => {  });
    return () => window.clearTimeout(timer);
  }, []);
  const ready = status?.ready;

  const change = useCallback((patch: Record<string, string | null>, replace = false) => setParams((old) => {
    const q = new URLSearchParams(old);
    for (const [k, v] of Object.entries(patch)) { if (v) q.set(k, v); else q.delete(k); }
    if ('q' in patch) for (const k of ['player', 'vs', 'eco', 'startsWith', 'yearMin', 'yearMax']) q.delete(k);
    return q;
  }, { replace }), [setParams]);

  const wrote = useRef(words);
  useEffect(() => { if (words !== wrote.current) { wrote.current = words; setBox(words); } }, [words]);
  useEffect(() => {
    if (box === wrote.current) return;
    const timer = window.setTimeout(() => { wrote.current = box.trim(); change({ q: box.trim(), game: null }, true); }, 300);
    return () => window.clearTimeout(timer);
  }, [box, change]);

  const search = useCallback((offset: number) => {
    const me = ++run.current, q = new URLSearchParams({ q: words, limit: String(LIMIT), offset: String(offset) });
    for (const k of KEYS) if (by[k]) q.set(k, by[k]);
    setBusy(true);
    api<MasterFound>(`/masters/search?${q}`, { signal: AbortSignal.timeout(40_000) })
      .then((r) => { if (me === run.current) { setFound(r); setRows((old) => (offset ? [...old, ...r.games] : r.games)); setErr(null); } })
      .catch((e) => { if (me === run.current) { setErr(errText(e)); if (!offset) { setRows([]); setFound(null); } } })
      .finally(() => { if (me === run.current) setBusy(false); });
  }, [key]);
  useEffect(() => { search(0); }, [search, ready, nonce]);

  useEffect(() => {
    setGame(null); setGameErr(false); setAt(0); setCopied(false);
    if (!gameId) return;
    let off = false;
    api<GameFull>(`/masters/game/${encodeURIComponent(gameId)}`).then((g) => { if (!off) setGame(g); }).catch(() => { if (!off) setGameErr(true); });
    return () => { off = true; };
  }, [gameId]);
  const frames = useMemo(() => framesOf(game?.san ?? []), [game]), end = frames.length - 1, cur = frames[Math.min(at, end)];
  useStepKeys(at, end, setAt, !!game && !whole.over);
  usePageBar(game ? `${short(game.white)} against ${short(game.black)}` : null, game ? known(String(game.year ?? '')) : status?.available && status.games ? `${status.games.toLocaleString('en-US')} games, ${status.from} to ${status.to}` : null);

  const start = found?.understood.opening?.moves.length ?? 0;
  useEffect(() => { if (game && start && start < game.san.length) setAt(start); }, [game]);

  const u = found?.understood, asked = u ? readAs(u) : '', side = bottomSide('white'), orientation = flip ? (side === 'white' ? 'black' as const : 'white' as const) : side;
  const analyse = () => { if (game && !whole.over) whole.open({ fen: START_FEN, line: ucisOf(game.san), side: null, at, orientation }); };
  const any = KEYS.some((k) => by[k]) || !!words, phone = usePhone(), solo = phone && !!gameId,
    one = game && (solo || !rows.some((g) => g.id === game.id));

  const last = useRef<string | null>(null);
  useLayoutEffect(() => { if (gameId) { last.current = gameId; if (phone) window.scrollTo(0, 0); } else if (phone && last.current) document.getElementById(`mg-${last.current}`)?.scrollIntoView({ block: 'center' }); }, [gameId, phone]);

  const open = (g: GameFull): ReactNode => (
    <div className="mg-open">
      <p className="ui-muted">{[RESULT[g.result], known(g.event), known(g.site) !== known(g.event) ? known(g.site) : '', known(g.round) && `round ${g.round}`, g.year, g.eco].filter(Boolean).join(', ')}</p>
      {!g.legal && <p>Some moves of this game could not be read. It stops at the last good one.</p>}
      <Moves sans={frames.slice(1).map((f) => f.san!)} at={at} onGo={setAt} />
      <div className="ui-row">
        <Button variant="plain" size="sm" onClick={analyse}>Open on the analysis board</Button>
        {hasPage('GuessMove') && g.result !== '1/2-1/2' && g.legal && g.san.length > 24 && <Link className="ui-btn plain sm" to={`/puzzles/guess?game=${encodeURIComponent(g.id)}`}>Guess the moves</Link>}
        <Button variant="quiet" size="sm" onClick={() => { void copyText(toPgn(g)).then(setCopied); }}>{copied ? 'Copied' : 'Copy the PGN'}</Button>
      </div>
    </div>
  );
  return (
    <>
      {whole.over && <Analysis over={{ ...whole.over, onBack: whole.close, onNext: whole.close, nextLabel: 'Back to the games', backLabel: 'Back to the game' }} />}
      <div className="tr-keep" hidden={!!whole.over}>
        <TrainerLayout className={`mg${gameId ? '' : ' mg-list'}`}
          board={<Board fen={cur?.fen ?? START_FEN} orientation={orientation} lastMove={cur?.last} movableColor="none" />}
          actions={solo && <Button variant="plain" onClick={() => change({ game: null }, true)}>Back to the games</Button>}
          strip={<><StepBar at={at} end={end} onGo={game ? setAt : undefined} onFlip={() => setFlip((f) => !f)} /><span className="fill" />{game && at > 0 && cur.san && <span className="ui-muted mono">{moveName(cur.san)}</span>}</>}
        >
          {!solo && <div className="mg-find">
            <input type="search" value={box} onChange={(e) => setBox(e.target.value)} placeholder="A player, two players, an opening, moves or years" aria-label="Search the master games" autoComplete="off" spellCheck={false} />
            <div className="mg-by">
              {(Object.keys(CHOICES) as Array<Exclude<Key, 'tag'>>).filter((k) => k !== 'side' || by.side || u?.players.length).map((k) => (
                <Select key={k} label={CHOICES[k][0].label} value={by[k]} options={CHOICES[k]} onChange={(v) => change({ [k]: v, game: null }, true)} />
              ))}
              {collections.length > 0 && <Select label="Collections" value={by.tag} options={[{ value: '', label: 'All collections' }, ...collections.map((c) => ({ value: c.tag, label: `${c.label} (${c.n.toLocaleString('en-US')})` }))]} onChange={(v) => change({ tag: v, game: null }, true)} />}
            </div>
          </div>}
          {down && <EmptyState title="The master games could not be loaded" body={down} />}
          {status && !status.available && <EmptyState title="The master games are not here" body="The file with the games is missing from the data folder." />}
          {gameId && !game && !gameErr && (solo || !rows.some((g) => g.id === gameId)) && <Spinner label="Loading the game" />}
          {gameErr && <EmptyState title="This game could not be loaded" body="Pick it again from the list." action={<Button variant="plain" onClick={() => change({ game: null })}>Back to the list</Button>} />}
          {one && <><p className="ui-prompt">{short(game.white)} against {short(game.black)}</p>{open(game)}</>}
          {status?.available && !solo && (
            <>
              <p className="ui-muted" role="status">
                {found && !found.notReady ? (
                  <>{asked && `${asked.charAt(0).toUpperCase()}${asked.slice(1)}. `}{found.total !== null && `${found.total.toLocaleString('en-US')} ${found.total === 1 ? 'game' : 'games'}`}{u!.left.length > 0 && `${found.total !== null ? '. ' : ''}Nobody and no opening here is called ${u!.left.join(' ')}`}{(found.total !== null || u!.left.length > 0) && '.'}</>
                ) : '\u00a0'}
              </p>
              {!!found?.other.length && <p className="ui-row">{found.other.slice(0, 3).map((o) => <Button key={o.q} variant="plain" size="sm" onClick={() => { setBox(o.q); wrote.current = o.q; change({ q: o.q, game: null }); }}>{o.label}</Button>)}</p>}
              {found?.notReady && <EmptyState title="The search for openings is not ready yet" body={status.building ? 'It is being made now and takes about a minute. Players, years and collections work already.' : 'It is made once, some minutes after ChessLab starts. Players, years and collections work already.'} />}
              {err && <EmptyState title="The games could not be searched" body={err} action={<Button variant="plain" onClick={() => again((n) => n + 1)}>Try again</Button>} />}
              {!found && !err && <Spinner label="Loading the games" />}
              {found && !found.notReady && !rows.length && !busy && <EmptyState title="No games like that" body="Try only the last name of a player, or fewer choices." action={any ? <Button variant="plain" onClick={() => { setBox(''); wrote.current = ''; setParams({}); }}>Clear all</Button> : undefined} />}
              <div className={`ui-rows${busy ? ' busy' : ''}`}>
                {rows.map((g) => (
                  <div key={g.id} id={`mg-${g.id}`}>
                    <button type="button" className={`ui-rowlink${g.id === gameId ? ' sel' : ''}`} aria-expanded={g.id === gameId} onClick={() => change({ game: g.id === gameId ? null : g.id }, !!gameId)}>
                      <span className="name">{short(g.white)}{g.whiteElo ? ` (${g.whiteElo})` : ''} against {short(g.black)}{g.blackElo ? ` (${g.blackElo})` : ''}</span>
                      <span className="count">{g.result === '1/2-1/2' ? 'draw' : g.result}</span>
                      <span className="note">{[known(g.event), g.year, `${Math.ceil(g.ply / 2)} moves`].filter(Boolean).join(', ')}</span>
                    </button>
                    {g.id === gameId && (game ? open(game) : !gameErr && <Spinner label="Loading the game" />)}
                  </div>
                ))}
              </div>
              {rows.length > 0 && (found?.total === null ? found.games.length === LIMIT : rows.length < (found?.total ?? 0)) && <p><Button variant="plain" disabled={busy} onClick={() => search(rows.length)}>More games</Button></p>}
            </>
          )}
        </TrainerLayout>
      </div>
    </>
  );
}
