import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  DEFAULT_POPULARITY, MEN, MOVE_COUNTS, NO_SET, POPULARITIES, RATING_MAX, RATING_MIN, isMix, openingName, setName, setQuery, themeTags, wantsAll, withThemes, type PuzzlePool, type PuzzleSet,
} from '../../../../shared/puzzleSet';
import { PREFS } from '../../../../shared/prefs';
import { THEME_GROUPS } from '../../../../shared/puzzleThemes';
import { levelOfSet, ratingText, sectionById, sectionOfTheme } from '../../../../shared/ratings';
import { api, errText } from '../../lib/api';
import { useRatings } from '../../lib/ratings';
import { usePrefs } from '../../lib/settings';
import { Button, ButtonLink } from '../../ui/Button';
import { Chip } from '../../ui/Chip';
import { Field, Select } from '../../ui/Controls';
import { Segmented } from '../../ui/Tabs';
import { toast } from '../../ui/Toast';
import { dropSet, rememberSet, saveSet, savedSets, type SavedSet } from './sets';
import './puzzles.css';

type Count = { n: number | null; range: { min: number; max: number } };
type Opening = { tag: string; n: number; mine: number };

const FIRST = ['tactic', 'idea', 'ending'];
const GROUPS = [...FIRST.flatMap((id) => THEME_GROUPS.filter((g) => g.id === id)), ...THEME_GROUPS.filter((g) => ![...FIRST, 'part', 'length'].includes(g.id))];
const OWN_RANGE = 'own';
const nr = (n: number) => n.toLocaleString('en-US');
const toggle = <T,>(list: readonly T[], v: T): T[] => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

export default function SetBuilder({ start, onStart }: { start: PuzzleSet; onStart?: () => void }) {
  const [s, setS] = useState<PuzzleSet>(start);
  const [all, setAll] = useState(wantsAll(start));
  const [count, setCount] = useState<Count | null>(null);
  const [find, setFind] = useState('');
  const [found, setFound] = useState<{ ready: boolean; openings: Opening[] } | null>(null);
  const [name, setName_] = useState('');
  const [sets, setSets] = useState<SavedSet[]>([]);
  const [said, setSaid] = useState<string | null>(null);
  const his = usePrefs(), nav = useNavigate(), ratings = useRatings();
  const tags = themeTags(s), query = setQuery(s);

  const own = (tag: string) => { const r = ratings?.get(sectionOfTheme(tag) ?? ''); return r?.n ? ratingText(r) : ''; };
  const level = levelOfSet(s), here = ratings?.get(level);
  const put = (p: Partial<PuzzleSet>) => setS((x) => ({ ...x, ...p }));

  useEffect(() => { savedSets().then(setSets).catch(() => {  }); }, []);

  useEffect(() => {
    const stop = new AbortController();
    const t = window.setTimeout(() => {
      api<Count>(`/puzzles/count?${query}`, { signal: stop.signal }).then((c) => { if (!stop.signal.aborted) setCount(c); }).catch(() => { if (!stop.signal.aborted) setCount(null); });
    }, 60);
    return () => { window.clearTimeout(t); stop.abort(); };
  }, [query]);
  useEffect(() => {
    const stop = new AbortController();
    const t = window.setTimeout(() => {
      api<{ ready: boolean; openings: Opening[] }>(`/puzzles/openings?q=${encodeURIComponent(find)}`, { signal: stop.signal }).then((r) => { if (!stop.signal.aborted) setFound(r); }).catch(() => {  });
    }, find ? 120 : 0);
    return () => { window.clearTimeout(t); stop.abort(); };
  }, [find]);

  const begin = (set: PuzzleSet | string, id?: number) => {
    const q = typeof set === 'string' ? set : setQuery(set);
    if (id) void api(`/puzzles/sets/${id}/used`, { method: 'POST' }).catch(() => {  });
    if (typeof set !== 'string') rememberSet(set);
    nav(`/puzzles${q ? `?${q}` : ''}`);
    onStart?.();
  };
  const save = async () => {
    try { setSets(await saveSet(name.trim() || setName(s), s)); setName_(''); setSaid(null); toast('Set saved. It is on Train and in the search.'); } catch (e) { setSaid(errText(e)); }
  };
  const drop = async (x: SavedSet) => {
    try { setSets(await dropSet(x.id)); toast(`${x.name} is gone`, () => { api<{ sets: SavedSet[] }>('/puzzles/sets', { json: { name: x.name, spec: x.spec } }).then((r) => setSets(r.sets)).catch(() => toast('It could not be put back.')); }); } catch (e) { setSaid(errText(e)); }
  };

  const hard: Array<{ value: number | string; label: string }> = useMemo(() => [...PREFS['puzzles.offset'].options, { value: OWN_RANGE, label: 'A rating range' }], []);
  const list = (found?.openings ?? []).filter((o) => !s.openings.includes(o.tag)).slice(0, find ? 14 : 10);
  const none = count?.n === 0;

  return (
    <div className="set-builder">
      {sets.length > 0 && (
        <section aria-label="Your sets">
          <h2>Your sets</h2>
          <ul className="pz-sets">
            {sets.map((x) => (
              <li key={x.id}>
                <button type="button" className="ui-rowlink" onClick={() => begin(x.spec, x.id)}><span className="name">{x.name}</span></button>
                <Button variant="quiet" size="sm" onClick={() => void drop(x)} aria-label={`Remove ${x.name}`}>Remove</Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <div className="ui-card-head">
          <h2>Themes</h2>
          <Segmented label="Themes" value={all ? 'all' : 'any'} disabled={tags.length < 2} options={[{ value: 'any', label: 'Any of them' }, { value: 'all', label: 'All of them' }]}
            onChange={(v) => { setAll(v === 'all'); setS((x) => withThemes(x, themeTags(x), v === 'all')); }} />
        </div>
        <p className="ui-muted">The number is your rating in that theme. A theme without one is not started.</p>
        {GROUPS.map((g) => (
          <div key={g.id} className="pz-group">
            <h3>{g.label}</h3>
            <div className="ui-chips">{g.themes.map((t) => <Chip key={t.id} selected={tags.includes(t.id)} onClick={() => setS((x) => withThemes(x, toggle(themeTags(x), t.id), all))}>{t.label}{own(t.id) && <> <span className="ui-muted rt-num">{own(t.id)}</span></>}</Chip>)}</div>
          </div>
        ))}
      </section>

      <section>
        <h2>Opening</h2>
        <input className="settings-find" type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find an opening" aria-label="Find an opening" />
        <div className="ui-chips pz-openings">
          {s.openings.map((o) => <Chip key={o} selected onClick={() => put({ openings: s.openings.filter((x) => x !== o) })}>{openingName(o)}</Chip>)}
          {list.map((o) => <Chip key={o.tag} onClick={() => put({ openings: [...s.openings, o.tag] })}>{openingName(o.tag)} <span className="ui-muted">{nr(o.n)}</span></Chip>)}
          {found && !found.ready && <p className="ui-muted">The openings are being prepared. This takes a minute, once.</p>}
          {found?.ready && !list.length && !!find && <p className="ui-muted">No opening with that name.</p>}
        </div>
        {!find && list.some((o) => o.mine > 0) && <p className="ui-muted">The ones you play come first. The number is how many puzzles there are.</p>}
      </section>

      <section>
        <h2>The position</h2>
        <Field label="How hard" desc={`Against your ${sectionById(level)?.label ?? 'Puzzles'} rating${here?.n ? `, ${ratingText(here)},` : ''} or a range of your own.`} wide>
          <Select label="How hard" value={s.min !== undefined ? OWN_RANGE : s.offset ?? his['puzzles.offset']} options={hard}
            onChange={(v) => (v === OWN_RANGE ? put({ offset: undefined, min: count?.range.min ?? 1500, max: count?.range.max ?? 1900 }) : put({ offset: v === his['puzzles.offset'] ? undefined : Number(v), min: undefined, max: undefined }))} />
          {s.min !== undefined && s.max !== undefined && (
            <span className="ui-row">
              <RatingBox label="From" value={s.min} onChange={(v) => put({ min: v })} /> to <RatingBox label="To" value={s.max} onChange={(v) => put({ max: v })} />
            </span>
          )}
        </Field>
        <Field label="You play"><Segmented label="You play" value={s.color ?? 'both'} options={[{ value: 'both', label: 'Both' }, { value: 'white', label: 'White' }, { value: 'black', label: 'Black' }]} onChange={(v) => put({ color: v === 'both' ? undefined : v })} /></Field>
        <Field label="Moves to find" wide><div className="ui-chips">{MOVE_COUNTS.map((m) => <Chip key={m.id} selected={s.moves.includes(m.id)} onClick={() => put({ moves: toggle(s.moves, m.id).sort() })}>{m.label}</Chip>)}</div></Field>
        <Field label="Part of the game" wide>
          <Select label="Part of the game" value={s.phase ?? 'any'} options={[{ value: 'any', label: 'Any' }, { value: 'opening', label: 'Opening' }, { value: 'middlegame', label: 'Middlegame' }, { value: 'endgame', label: 'Endgame' }]}
            onChange={(v) => put({ phase: v === 'any' ? undefined : v as PuzzleSet['phase'] })} />
        </Field>
        <Field label="Pieces on the board" desc="Pawns and kings count too." wide><div className="ui-chips">{MEN.map((m) => <Chip key={m.id} selected={s.men.includes(m.id)} onClick={() => put({ men: toggle(s.men, m.id).sort() })}>{m.label}</Chip>)}</div></Field>
        <Field label="Liked by" desc="Votes of the players on Lichess.">
          <Select label="Liked by" value={s.popularity ?? DEFAULT_POPULARITY} options={POPULARITIES.map((p) => ({ value: p as number, label: `${p}% or more` }))} onChange={(v) => put({ popularity: v === 90 || v === 95 ? v : undefined })} />
        </Field>
        <Field label="Which puzzles">
          <Select label="Which puzzles" value={s.pool ?? his['puzzles.pool'] as PuzzlePool} options={PREFS['puzzles.pool'].options as ReadonlyArray<{ value: PuzzlePool; label: string }>}
            onChange={(v) => put({ pool: v === his['puzzles.pool'] ? undefined : v })} />
        </Field>
        <Field label="Only from my games" desc="The positions you got wrong yourself."><ButtonLink variant="plain" to={`/puzzles/mistakes${tags.length ? `?theme=${tags.join(',')}` : ''}`}>My mistakes</ButtonLink></Field>
      </section>

      <section>
        <h2>Keep this set</h2>
        <form className="ui-row" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <input value={name} onChange={(e) => setName_(e.target.value)} maxLength={60} placeholder={isMix(s) ? 'Choose something first' : setName(s)} aria-label="Name of the set" />
          <Button type="submit" variant="plain" disabled={!query}>Save</Button>
        </form>
        {said && <p className="ui-error" role="alert">{said}</p>}
      </section>

      <div className="sticky-actions pz-start">
        <Button onClick={() => begin(s)} disabled={none}>Start</Button>
        {query && <Button variant="quiet" onClick={() => { setS(NO_SET); setAll(false); }}>Clear</Button>}
        <span className="ui-muted" role="status">
          {!count ? '' : count.n === null ? 'The count is being prepared' : none ? 'No puzzle fits. Take something out' : `${nr(count.n)} ${count.n === 1 ? 'puzzle' : 'puzzles'}, ${count.range.min <= RATING_MIN && count.range.max >= RATING_MAX ? 'of every level' : `rated ${count.range.min} to ${count.range.max}`}`}
        </span>
      </div>
    </div>
  );
}

function RatingBox({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => { setText(String(value)); }, [value]);
  const take = () => { const v = Math.round(Number(text)); if (Number.isFinite(v) && v > 0) onChange(Math.max(RATING_MIN, Math.min(RATING_MAX, v))); else setText(String(value)); };
  return <input type="number" inputMode="numeric" aria-label={`${label} rating`} min={RATING_MIN} max={RATING_MAX} step={50} value={text} onChange={(e) => setText(e.target.value)} onBlur={take} onKeyDown={(e) => { if (e.key === 'Enter') take(); }} />;
}
