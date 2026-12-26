import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigationType, useSearchParams } from 'react-router-dom';
import { api, errText } from '../lib/api';
import { REFRESH_PAGES, keepList, keptList, listQuery as listQueryOf, nextPage, refreshed, withPage } from '../lib/gamesList';
import type { MoveClass } from '../lib/reviewApi';
import { useArrivals } from '../components/NetStatus';
import { fetchSyncStatus, syncLine, syncNow, type SyncStatus } from '../lib/configApi';
import { Button, ButtonLink } from '../ui/Button';
import Chip from '../ui/Chip';
import EmptyState from '../ui/EmptyState';
import { BarActions, Page } from '../ui/Page';
import Spinner from '../ui/Spinner';
import { Tabs } from '../ui/Tabs';
import ImportSheet from './games/ImportSheet';
import { CLASS_META } from './review/classMeta';
import { MoveMark } from '../ui/MoveMark';
import './review/review.css';
import './games/gamesList.css';

interface GameItem {
  id: string; url: string | null; endTime: number; timeClass: string; timeControl: string | null;
  color: 'white' | 'black'; result: 'win' | 'loss' | 'draw' | 'abandoned'; resultDetail: string;
  userRating: number; oppRating: number; oppName: string | null;
  eco: string | null; openingName: string | null; plyCount: number;
  analyzed: 0 | 1; accuracy: number | null;

  kind?: 'rated' | 'friend' | 'bot' | 'other' | null;
  analysed?: boolean; reviewed?: boolean; sparkline?: number[] | null;

  labels?: Partial<Record<MoveClass, number>> | null;
}
interface ListResp {
  games: GameItem[]; total: number; page: number; pageSize: number;

  kind: string; kinds: Record<string, number>;
  stats: { wins: number; draws: number; losses: number; analyzed: number; avgAccuracy: number | null };
}

const KINDS = [{ key: 'rated', label: 'Rated' }, { key: 'friends', label: 'Friends' }, { key: 'bots', label: 'Bots' }, { key: 'other', label: 'Other' }];
const ROW_MARKS: MoveClass[] = ['brilliant', 'great', 'miss', 'mistake', 'blunder'];
interface Opponent { name: string; games: number; wins: number; draws: number; losses: number; last: number }

const CHIPS: ReadonlyArray<{ key: string; label: string; param: string; value: string }> = [
  { key: 'losses', label: 'Lost', param: 'result', value: 'loss' },
  { key: 'unreviewed', label: 'Not reviewed', param: 'reviewed', value: '0' },
  { key: 'rapid', label: 'Rapid', param: 'timeClass', value: 'rapid' },
  { key: 'blitz', label: 'Blitz', param: 'timeClass', value: 'blitz' },
];

const EXTRA: Record<string, Record<string, string>> = {
  kind: { all: 'Every opponent' },
  result: { win: 'Wins', draw: 'Draws' },
  timeClass: { bullet: 'Bullet', daily: 'Daily', coach: 'Spar games' },
  color: { white: 'As White', black: 'As Black' },
  analyzed: { '1': 'Analysed', '0': 'Not analysed' },
  reviewed: { '1': 'Reviewed' },
  sort: { oldest: 'Oldest first', 'acc-low': 'Lowest accuracy first', 'acc-high': 'Highest accuracy first', 'opp-high': 'Strongest opponents first' },
};
const FILTERS = [
  ['sort', 'Order', 'Newest first'], ['color', 'Side', 'Either side'], ['result', 'Result', 'Any result'],
  ['kind', 'Played against', 'By tab'], ['timeClass', 'Time control', 'All games'], ['analyzed', 'Analysis', 'Any status'], ['reviewed', 'Review', 'Any status'],
] as const;
const FILTER_PARAMS = ['kind', 'result', 'reviewed', 'timeClass', 'color', 'analyzed', 'sort', 'opening'];

const n = (v: number) => v.toLocaleString('en-US');
function fmtDate(epochSec: number): string {
  return new Date(epochSec * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}
function accTone(acc: number | null): string {
  if (acc == null) return 'none';
  if (acc >= 85) return 'good';
  if (acc >= 70) return '';
  return 'bad';
}

function Sparkline({ points, label }: { points: number[]; label: string }) {
  const W = 96, H = 26, P = 2;
  const x = (i: number) => P + (i * (W - 2 * P)) / Math.max(1, points.length - 1);
  const y = (v: number) => P + (H - 2 * P) * (1 - v / 100);
  const d = points.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const area = `M${x(0).toFixed(1)},${y(50).toFixed(1)} ${points.map((v, i) => `L${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')} L${x(points.length - 1).toFixed(1)},${y(50).toFixed(1)} Z`;
  return (
    <svg className="gl-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={label}>
      <line x1={P} x2={W - P} y1={y(50)} y2={y(50)} className="gl-spark-mid" />
      <path d={area} className="gl-spark-area" />
      <path d={d} className="gl-spark-line" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Opponents({ kind, named, onPick }: { kind: string; named: string; onPick: (name: string) => void }) {
  const [rows, setRows] = useState<Opponent[] | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    let dead = false;
    setRows(null); setAll(false);
    api<{ opponents: Opponent[] }>(`/games/opponents?kind=${kind}`).then((r) => { if (!dead) setRows(r.opponents); }).catch(() => {  });
    return () => { dead = true; };
  }, [kind]);
  if (!rows || rows.length < 2) return null;
  const few = matchMedia('(max-width: 760px)').matches ? 3 : 6;
  const shown = all ? rows : rows.slice(0, few);
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  return (
    <section className="gl-heads" aria-label="Score against each opponent">
      <ul>
        {shown.map((o) => (
          <li key={o.name}>
            <button type="button" className="gl-head" aria-pressed={same(named, o.name)} onClick={() => onPick(same(named, o.name) ? '' : o.name)}>
              <span className="gl-opp-name">{o.name}</span>
              <span className="gl-dim">{o.games} {o.games === 1 ? 'game' : 'games'}: {o.wins} won, {o.draws ? `${o.draws} drawn, ` : ''}{o.losses} lost</span>
            </button>
          </li>
        ))}
      </ul>
      {rows.length > few && <Button variant="quiet" size="sm" onClick={() => setAll((v) => !v)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</Button>}
    </section>
  );
}

function SyncBar({ onNewGames, onSynced }: { onNewGames: (ids: string[]) => void; onSynced: () => void }) {
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pollRef = useRef<number | undefined>(undefined);
  const seenPosted = useRef(false);

  const read = useCallback(async () => {
    const s = await fetchSyncStatus();
    setStatus(s);
    const ids = (s as SyncStatus & { newGameIds?: string[] }).newGameIds ?? [];
    if (ids.length) onNewGames(ids);

    if (!seenPosted.current && s.newSinceVisit > 0) {
      seenPosted.current = true;
      api('/sync/seen', { json: {} }).catch(() => {});
    }
    return s;
  }, [onNewGames]);

  useArrivals(() => { read().catch(() => {}); onSynced(); });
  useEffect(() => {
    read().catch(() => {});
    return () => window.clearTimeout(pollRef.current);
  }, [read]);

  const now = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await syncNow();
      if (r.reason) setMsg(r.reason);
      else if (r.alreadyRunning) setMsg('A sync is already running.');
      seenPosted.current = false;

      let polls = 0;
      const tick = async () => {
        polls++;
        const s = await read().catch(() => null);
        if (s && s.fetching && polls < 20) { pollRef.current = window.setTimeout(tick, 3000); return; }
        setBusy(false);
        onSynced();
      };
      pollRef.current = window.setTimeout(tick, 1500);
    } catch (e) {
      setMsg(errText(e));
      setBusy(false);
    }
  };

  return (
    <div className="gl-sync" aria-live="polite">
      <span className="gl-sync-text">{status ? syncLine(status) : 'Checking sync'}</span>
      {msg && <span className="gl-sync-msg">{msg}</span>}
      <Button variant="quiet" size="sm" onClick={now} disabled={busy || !status || status.forcedOff}>
        {busy ? 'Syncing' : 'Sync now'}
      </Button>
    </div>
  );
}

export default function Games() {
  const [params, setParams] = useSearchParams();
  const back = useNavigationType() === 'POP';
  const listQuery = useMemo(() => listQueryOf(params), [params]);
  const [data, setData] = useState<ListResp | null>(() => keptList<ListResp>(listQuery, back));
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState<'idle' | 'loading' | 'failed'>('idle');
  const [error, setError] = useState('');
  const [search, setSearch] = useState(params.get('opening') ?? '');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [newIds, setNewIds] = useState<Set<string>>(() => new Set());
  const [reload, setReload] = useState(0);
  const dataRef = useRef(data);
  dataRef.current = data;
  const debounceRef = useRef<number | undefined>(undefined);

  const importOpen = params.get('import') === '1';

  const kindLink = (kind: string) => {
    const p = new URLSearchParams(params);
    for (const k of ['page', 'import']) p.delete(k);
    p.set('kind', kind);
    return `/games${p.size ? `?${p}` : ''}`;
  };

  const patch = useCallback((next: Record<string, string>) => {
    window.clearTimeout(debounceRef.current);
    setParams((cur) => {
      const p = new URLSearchParams(cur);
      if (search.trim()) p.set('opening', search.trim()); else p.delete('opening');
      for (const [k, v] of Object.entries(next)) { if (v) p.set(k, v); else p.delete(k); }
      p.delete('page');
      return p;
    }, { replace: true });
  }, [setParams, search]);

  useLayoutEffect(() => {
    setSearch(params.get('opening') ?? '');
    return () => window.clearTimeout(debounceRef.current);
  }, [params]);
  const typeSearch = (value: string) => {
    setSearch(value);
    window.clearTimeout(debounceRef.current);
    if (value.trim() !== (params.get('opening') ?? '')) {
      debounceRef.current = window.setTimeout(() => patch({ opening: value.trim() }), 300);
    }
  };

  const shownQuery = useRef<string | null>(null);
  useEffect(() => {
    let dead = false;

    const kept = shownQuery.current === listQuery ? null : keptList<ListResp>(listQuery, back);
    if (kept) { setData(kept); shownQuery.current = listQuery; }
    const have = shownQuery.current === listQuery ? (kept ?? dataRef.current)?.games.length ?? 0 : 0;
    const pages = Math.min(REFRESH_PAGES, Math.max(1, Math.ceil(have / 50)));
    setLoading(true);
    setMore('idle');
    api<ListResp>(`/games?${listQuery}${pages > 1 ? `&pages=${pages}` : ''}`)
      .then((d) => { if (!dead) { setData((old) => refreshed(shownQuery.current === listQuery ? old : null, { ...d, page: pages })); shownQuery.current = listQuery; setError(''); } })
      .catch((e) => { if (!dead) { if (shownQuery.current !== listQuery) setData(null); setError(errText(e)); } })
      .finally(() => { if (!dead) setLoading(false); });
    return () => { dead = true; };

  }, [listQuery, reload]);
  useEffect(() => { if (data && shownQuery.current === listQuery) keepList(listQuery, data); }, [data, listQuery]);

  const next = data && !loading ? nextPage(data) : null;
  const loadMore = useCallback(() => {
    if (!next || more === 'loading') return;
    setMore('loading');
    const q = listQuery;
    api<ListResp>(`/games?${q}&page=${next}`)
      .then((d) => {
        if (shownQuery.current !== q) return;
        setData((old) => old && withPage(old, d));
        setMore('idle');
      })
      .catch(() => { if (shownQuery.current === q) setMore('failed'); });
  }, [next, more, listQuery]);
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = endRef.current;
    if (!el || !next || more !== 'idle' || typeof IntersectionObserver === 'undefined') return;
    const seen = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) loadMore(); }, { root: document.querySelector('main'), rootMargin: '800px' });
    seen.observe(el);
    return () => seen.disconnect();
  }, [next, more, loadMore]);

  const addNew = useCallback((ids: string[]) => {
    setNewIds((cur) => {
      if (ids.every((id) => cur.has(id))) return cur;
      const next = new Set(cur);
      ids.forEach((id) => next.add(id));
      return next;
    });
  }, []);
  const synced = useCallback(() => setReload((n) => n + 1), []);

  const anyFilter = FILTER_PARAMS.some((k) => params.get(k));
  const chipOn = (c: typeof CHIPS[number]) => params.get(c.param) === c.value;
  const toggle = (c: typeof CHIPS[number]) => patch({ [c.param]: chipOn(c) ? '' : c.value });
  const extras = Object.entries(EXTRA).flatMap(([param, labels]) => {
    const v = params.get(param);
    return v && labels[v] ? [{ param, label: labels[v] }] : [];
  });
  const clearAll = () => { setSearch(''); patch(Object.fromEntries(FILTER_PARAMS.map((k) => [k, '']))); };

  const s = data?.stats;
  const shown = s ? s.wins + s.draws + s.losses : 0;
  const score = s && shown > 0 ? (100 * (s.wins + s.draws / 2)) / shown : null;
  const kind = params.get('kind') || data?.kind || 'rated';
  const tabs = KINDS.filter((k) => k.key !== 'other' || kind === 'other' || (data?.kinds.other ?? 0) > 0);
  const elsewhere = data && data.total === 0 ? KINDS.filter((k) => k.key !== kind && data.kinds[k.key] > 0) : [];

  const setImport = useCallback((open: boolean) => setParams((cur) => {
    const p = new URLSearchParams(cur);
    if (search.trim() !== (cur.get('opening') ?? '')) {
      if (search.trim()) p.set('opening', search.trim()); else p.delete('opening');
      p.delete('page');
    }
    if (open) p.set('import', '1'); else p.delete('import');
    return p;
  }, { replace: !open }), [setParams, search]);

  const closeImport = useCallback(() => setImport(false), [setImport]);

  return (
    <Page wide className="gl-page">
      <BarActions>
        <ButtonLink variant="plain" to="/games/board">Analysis board</ButtonLink>
        <Button variant="plain" onClick={() => setImport(true)}>Import</Button>
      </BarActions>
      <Tabs label="Who you played" items={tabs.map((k) => ({
        key: k.key, to: kindLink(k.key), active: kind === k.key,
        label: <>{k.label}{data && <span className="gl-count"> {n(data.kinds[k.key] ?? 0)}</span>}</>,
      }))} />

      <div className="gl-filters">
        <input
          className="gl-search"
          type="search"
          aria-label="Search by opponent or opening"
          placeholder="Opponent or opening"
          value={search}
          onChange={(e) => typeSearch(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') patch({ opening: search.trim() }); }}
        />
        <div className="gl-chips" role="group" aria-label="Filter games">
          {CHIPS.map((c) => <Chip key={c.key} selected={chipOn(c)} onClick={() => toggle(c)}>{c.label}</Chip>)}
          {extras.map((x) => (
            <Chip key={x.param} selected onClick={() => patch({ [x.param]: '' })} title="Remove this filter">{x.label} ×</Chip>
          ))}
        </div>
        <Button variant="quiet" className="gl-more" aria-expanded={filtersOpen} aria-controls="gl-options" onClick={() => setFiltersOpen((v) => !v)}>
          {filtersOpen ? 'Hide filters' : 'Filter and sort'}
        </Button>
      </div>
      <div className="gl-options" id="gl-options" hidden={!filtersOpen}>
        {FILTERS.map(([key, label, empty]) => (
          <label key={key}>{label}
            <select value={params.get(key) ?? ''} onChange={(e) => patch({ [key]: e.target.value })}>
              <option value="">{empty}</option>
              {key === 'kind' && KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
              {CHIPS.filter((c) => c.param === key).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              {Object.entries(EXTRA[key]).map(([v, title]) => <option value={v} key={v}>{title}</option>)}
            </select>
          </label>
        ))}
      </div>

      {(kind === 'friends' || kind === 'bots') && <Opponents kind={kind} named={params.get('opening') ?? ''} onPick={(name) => { setSearch(name); patch({ opening: name }); }} />}
      {kind === 'bots' && (
        <p>chess.com does not share games against its bots. To add one, copy its PGN there and use Import. Your games in Spar and Voice chess come by themselves.</p>
      )}

      {error && <p className="ui-error">Your games could not be loaded: {error}</p>}

      {s && (
        <p className="gl-summary">
          {data!.total.toLocaleString()} {data!.total === 1 ? 'game' : 'games'}
          {shown > 0 && <>, {n(s.wins)} won, {n(s.draws)} drawn, {n(s.losses)} lost{score != null && <span title="A win counts as one point and a draw as half a point">, score {score.toFixed(1)}%</span>}</>}
          {s.avgAccuracy != null && <>, accuracy {s.avgAccuracy.toFixed(1)}%</>}
          {shown > 0 && <>, {s.analyzed.toLocaleString('en-US')} analysed</>}
        </p>
      )}

      <SyncBar onNewGames={addNew} onSynced={synced} />

      {!data && loading ? <Spinner label="Loading your games" /> : (
        <ul className={`gl-list${loading ? ' busy' : ''}`}>
          {!!data?.games.length && (
            <li className="gl-row gl-columns" aria-hidden="true">
              <span /><span>Result</span><span>Opponent</span><span>Opening</span>
              <span>Your moves</span><span>The game</span><span className="gl-acc">Accuracy</span><span className="gl-when">Played</span>
            </li>
          )}
          {(data?.games ?? []).map((g) => {
            const isNew = newIds.has(g.id);
            const result = g.result === 'win' ? 'Won' : g.result === 'loss' ? 'Lost' : g.result === 'abandoned' ? 'Unfinished' : 'Drawn';
            return (
              <li key={g.id}>
                <Link to={`/games/${g.id}`} className="gl-row" aria-label={`${result} against ${g.oppName ?? 'unknown'}, ${fmtDate(g.endTime)}${isNew ? ', new' : ''}`}>
                  <span className={`gl-new${isNew ? ' on' : ''}`} title={isNew ? 'New since your last visit' : undefined} aria-hidden="true" />
                  <span className="gl-result">
                    <span className={`gl-word ${g.result}`} title={g.resultDetail}>{result}</span>
                  </span>
                  <span className="gl-opp">
                    <span className={`side-dot ${g.color}`} title={`You played ${g.color}`} />
                    <span className="gl-opp-name">{g.oppName ?? 'Unknown'}</span>
                    <span className="gl-dim"> {g.oppRating}</span>
                  </span>
                  <span className="gl-opening" title={g.openingName ?? undefined}>
                    {g.eco && <span className="gl-eco mono">{g.eco}</span>}
                    {g.openingName ?? 'Unknown opening'}
                  </span>
                  <span className="gl-marks">
                    {ROW_MARKS.map((c) => (g.labels?.[c]
                      ? <span key={c} className={`gl-mark mc-${c}`} title={`${CLASS_META[c].label}: ${g.labels[c]}`}><MoveMark name={c} />{g.labels[c]}<span className="sr-only"> {CLASS_META[c].label}</span></span>
                      : null))}
                  </span>
                  <span className="gl-curve">
                    {g.sparkline && g.sparkline.length > 1
                      ? <Sparkline points={g.sparkline} label={`Your expected score through the game, ${g.sparkline[0]}% to ${g.sparkline[g.sparkline.length - 1]}%`} />
                      : <span className="gl-dim gl-pending">{g.analyzed ? '' : 'not analysed'}</span>}
                  </span>
                  <span className={`gl-acc ${accTone(g.accuracy)}`} title={g.accuracy != null ? 'Accuracy from ChessLab\'s Stockfish analysis' : 'No accuracy yet'}>
                    {g.accuracy != null ? g.accuracy.toFixed(1) + '%' : 'none yet'}
                  </span>
                  <span className="gl-when">
                    <span>{fmtDate(g.endTime)}</span>
                    <span className="gl-dim">{g.timeClass === 'coach' ? 'spar' : g.timeClass}{kind !== 'all' ? '' : g.kind === 'friend' ? ', friend' : g.kind === 'bot' && g.timeClass !== 'coach' ? ', bot' : ''}{g.reviewed ? ', reviewed' : ''}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {data && data.games.length === 0 && !loading && (
        <EmptyState
          title={elsewhere.length || anyFilter ? 'No games here match these filters' : 'No games yet'}
          body={elsewhere.length ? `There ${elsewhere.length === 1 && data.kinds[elsewhere[0].key] === 1 ? 'is' : 'are'} ${elsewhere.map((k) => `${n(data.kinds[k.key])} under ${k.label}`).join(' and ')}.`
            : anyFilter ? 'Clear the filters to see every game.' : 'Your chess.com games arrive by themselves. You can also import a PGN.'}
          action={elsewhere.length ? <ButtonLink variant="plain" to={kindLink(elsewhere[0].key)}>Open {elsewhere[0].label}</ButtonLink>
            : anyFilter ? <Button variant="plain" onClick={clearAll}>Show all games</Button> : undefined}
        />
      )}

      {next && (
        <div className="gl-end" ref={endRef}>
          {more === 'loading' ? <Spinner label="Loading more games" />
            : <Button variant="plain" size="sm" onClick={loadMore}>{more === 'failed' ? 'More games could not be loaded. Try again' : 'Show more games'}</Button>}
        </div>
      )}

      <ImportSheet open={importOpen} onClose={closeImport} onImported={synced} />
    </Page>
  );
}
