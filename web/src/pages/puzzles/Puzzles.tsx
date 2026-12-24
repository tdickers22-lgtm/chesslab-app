import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import type { Puzzle } from '../../../../shared/types';
import { parseSet, setChips, setQuery, type PuzzleSet, type SetChip } from '../../../../shared/puzzleSet';
import { themeName } from '../../../../shared/puzzleThemes';
import { levelOfSet, pageOfSet } from '../../../../shared/ratings';
import { api, errText } from '../../lib/api';
import { usePrefs } from '../../lib/settings';
import { BarRating, RatedLine, useRated } from '../../ratings/SectionRating';
import { outbox, useTrainer } from '../../trainer/browser';
import TrainerView from '../../trainer/TrainerView';
import { Button } from '../../ui/Button';
import EmptyState from '../../ui/EmptyState';
import { BarActions, Page } from '../../ui/Page';
import { Sheet } from '../../ui/Sheet';
import SetBuilder from './SetBuilder';
import { rememberSet, setFor } from './sets';
import './puzzles.css';

interface NextResp { puzzle: Puzzle; probe?: boolean }
interface Form { today: { solved: number; failed: number }; last: boolean[]; total: number }

const NO_BLOCK = ':blockId';

export default function Puzzles({ fixed, prompt }: { fixed?: string; prompt?: string } = {}) {
  const [params] = useSearchParams(), { key: visit } = useLocation(), nav = useNavigate();
  const his = usePrefs();
  const query = useMemo(() => setQuery(fixed ? parseSet(new URLSearchParams({ theme: fixed })) : setFor(params)), [fixed, params, visit]);
  const set = useMemo(() => parseSet(new URLSearchParams(query)), [query]);
  const raw = params.get('block'), blockId = raw && raw !== NO_BLOCK ? raw : undefined;

  const [data, setData] = useState<NextResp | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [got, take] = useRated();
  const [building, setBuilding] = useState(false);
  const seq = useRef(0), now = useRef({ data, query, blockId });
  now.current = { data, query, blockId };

  const loadForm = useCallback(() => { api<Form>('/puzzles/session-stats').then(setForm).catch(() => {  }); }, []);
  useEffect(loadForm, [loadForm]);

  const [t, s] = useTrainer((task, a) => {
    const d = now.current.data;
    outbox.send('/model/attempt', {
      track: 'standard', puzzleId: task.puzzleId, success: a.ok, moves: a.moves, timeMs: a.timeMs, ts: Date.now(),
      probe: d?.probe, set: now.current.query, blockId: now.current.blockId,
    }, {
      ok: (r) => { take(task.key)(r); loadForm(); },
    });
  });

  const load = useCallback(async () => {
    const run = ++seq.current;
    t.stop();
    setBusy(true); setError(null);
    try {
      const d = await api<NextResp>(`/model/next?track=standard${query ? `&${query}` : ''}`, { signal: AbortSignal.timeout(20_000) });
      if (run !== seq.current) return;
      setData(d);
      t.load({ key: `${d.puzzle.id}.${run}`, puzzleId: d.puzzle.id, fen: d.puzzle.fen, setup: d.puzzle.moves[0], line: d.puzzle.moves.slice(1), lineIsAll: true });
    } catch (e) {
      if (run !== seq.current) return;
      setError(errText(e)); t.clear();
    } finally { if (run === seq.current) setBusy(false); }
  }, [query, t]);
  useEffect(() => { void load(); return () => { seq.current++; }; }, [load]);

  const choose = (next: PuzzleSet) => { rememberSet(next); const q = setQuery(next); nav(`/puzzles${q ? `?${q}` : ''}`, { replace: true }); };
  const chips = fixed ? [] : setChips(set);
  const chip = (c: SetChip) => <button key={c.key} type="button" className="ui-chip" onClick={() => choose(c.without)} aria-label={`Remove ${c.label}`}>{c.label} {'\u00d7'}</button>;

  const section = levelOfSet(set);
  const bar = <><BarRating id={section} named={section !== 'standard' && !fixed} />{!fixed && (
    <BarActions>
      <span className="ui-chips hide-phone">
        {chips.slice(0, 4).map(chip)}
        {chips.length > 4 && <span className="ui-muted">and {chips.length - 4} more</span>}
      </span>
      <Button variant="quiet" size="sm" onClick={() => setBuilding(true)}>{chips.length ? 'Change the set' : 'Build a set'}</Button>
    </BarActions>
  )}</>;
  const sheet = building && <Sheet open onClose={() => setBuilding(false)} title="Build a set"><SetBuilder start={set} onStart={() => setBuilding(false)} /></Sheet>;

  if (error) return (
    <Page>
      {bar}{sheet}
      <EmptyState title="No puzzle came back" body={error}
        action={<div className="ui-row"><Button onClick={() => void load()}>Try again</Button>{!fixed && <Button variant="plain" onClick={() => setBuilding(true)}>Change the set</Button>}</div>} />
    </Page>
  );

  const puzzle = data?.puzzle, r = got[s.task?.key ?? ''];
  return (
    <TrainerView t={t} s={s} loading={busy ? 'Finding a puzzle' : null} onNext={() => void load()} autoNext={his['puzzles.next']}
      prompt={prompt ?? 'Find the best move.'}
      head={puzzle && s.result === null && (
        <>
          {his['puzzles.showRating'] && <span className="ui-muted">Rated {puzzle.rating}</span>}
          {his['puzzles.showTheme'] && puzzle.themes.length > 0 && <span className="ui-muted">{puzzle.themes.map(themeName).join(', ')}</span>}
        </>
      )}
      outcome={puzzle && <RatedLine puzzle={puzzle.rating} section={section} got={r} note={r && !r.repeat && pageOfSet(set) === null ? 'One theme, so your Puzzles rating stays' : undefined} />}
      source={puzzle?.gameUrl && <p><a href={puzzle.gameUrl} target="_blank" rel="noreferrer">The game it comes from, on Lichess</a></p>}
      foot={(
        <>
          <p className="kv">
            {form && <span>Today <b>{form.today.solved}</b> solved, <b>{form.today.failed}</b> not</span>}
          </p>
          {form && form.total > 0 && <p className="dots" title="Your last 10">{form.last.map((ok, i) => <i key={i} className={ok ? '' : 'no'} />)}<span className="sr-only">Your last {form.last.length}: {form.last.filter(Boolean).length} solved</span></p>}
          {chips.length > 0 && <div className="ui-chips pz-phone-chips">{chips.map(chip)}</div>}
        </>
      )}
    >
      {bar}{sheet}
    </TrainerView>
  );
}
