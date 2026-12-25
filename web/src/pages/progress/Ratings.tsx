import { Fragment, useEffect, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { SECTION_GROUPS, ratingText, sectionById, sectionsWith, sure as isSure, withParents, type Section, type SectionRating } from '../../../../shared/ratings';
import { THEME_GROUPS } from '../../../../shared/puzzleThemes';
import { loadRatings, useRatings, useRatingsFailed } from '../../lib/ratings';
import RatingChart, { useHistory } from '../../ratings/RatingChart';
import '../../ratings/ratings.css';
import { Button, ButtonLink } from '../../ui/Button';
import EmptyState from '../../ui/EmptyState';
import { Page } from '../../ui/Page';
import Spinner from '../../ui/Spinner';
import { Segmented } from '../../ui/Tabs';

type Order = 'tree' | 'weak' | 'strong';
type All = ReadonlyMap<string, SectionRating>;
const ORDERS: ReadonlyArray<{ value: Order; label: string }> = [{ value: 'tree', label: 'By kind' }, { value: 'weak', label: 'Weakest first' }, { value: 'strong', label: 'Strongest first' }];
const THEMES = new Map(THEME_GROUPS.map((g) => [g.id as string, g.label]));

const depth = (s: Section) => (s.group === 'themes' ? 0 : withParents(s.under && sectionById(s.under) ? s.under : s.id).length - (s.under && sectionById(s.under) ? 0 : 1));

function sorted(list: Section[], all: All, order: Order): Section[] {
  if (order === 'tree') return list;
  const sign = order === 'weak' ? 1 : -1, r = (s: Section) => all.get(s.id)!;
  return list.filter((s) => all.has(s.id)).sort((a, b) => Number(!isSure(r(a))) - Number(!isSure(r(b))) || sign * (r(a).rating - r(b).rating));
}

function Line({ s, all, open, onOpen, deep }: { s: Section; all: All; open: boolean; onOpen: () => void; deep: number }) {
  const r = all.get(s.id), ref = useRef<HTMLButtonElement>(null), first = useRef(open);
  useEffect(() => { if (first.current) ref.current?.scrollIntoView({ block: 'center' }); }, []);
  const c = r?.change, sure = !!r && isSure(r);
  return (
    <>
      <button ref={ref} type="button" className="rt-row" aria-expanded={open} onClick={onOpen}>
        <span style={deep ? { paddingLeft: `${deep}em` } : undefined}>{s.label}</span>
        <span className={r ? '' : 'none'}>{ratingText(r)}</span>
        <span className={c && sure ? (c > 0 ? 'up' : 'down') : 'n'}>{r ? (c === null || c === undefined ? 'new' : c > 0 ? `+${c}` : c) : ''}</span>
        <span className="n">{r ? r.n.toLocaleString('en-US') : ''}</span>
      </button>
      {open && <Opened s={s} r={r} />}
    </>
  );
}

function Opened({ s, r }: { s: Section; r?: SectionRating }) {
  const points = useHistory(s.id, r?.n);
  return (
    <div className="rt-open">
      {!r ? <p className="ui-muted">Your first answer gives it a number.</p> : points === null ? <Spinner /> : <RatingChart points={points} label={s.label} />}
      {r && !isSure(r) && <p className="ui-muted">The question mark goes after some more answers.</p>}
      <p><ButtonLink variant="plain" size="sm" to={s.to}>Train this</ButtonLink></p>
    </div>
  );
}

export default function Ratings() {
  const all = useRatings(), failed = useRatingsFailed(), [q, setQ] = useSearchParams();
  const open = q.get('section'), order: Order = ORDERS.find((o) => o.value === q.get('order'))?.value ?? 'tree';
  const put = (k: string, v: string | null) => setQ((x) => { const p = new URLSearchParams(x); if (v) p.set(k, v); else p.delete(k); return p; }, { replace: true });
  const groups = useMemo(() => { const list = sectionsWith(all?.keys() ?? []); return SECTION_GROUPS.map((g) => ({ ...g, list: list.filter((s) => s.group === g.id) })); }, [all]);
  if (!all && failed) return <Page wide><EmptyState title="Your ratings could not be loaded" body="They are asked for again by themselves." action={<Button onClick={() => void loadRatings(true)}>Try again</Button>} /></Page>;
  if (!all) return <Page wide><Spinner label="Loading your ratings" /></Page>;
  return (
    <Page wide className="rt-page">
      <Segmented label="Order" value={order} options={ORDERS} onChange={(v) => put('order', v === 'tree' ? null : v)} />
      <p className="ui-muted">A question mark means that a few more answers can still change it a lot. The first look at a position counts, a repeat does not.</p>
      <div className="rt-cols">
        {groups.map((g) => {
          const list = tree(sorted(g.list, all, order), order);
          if (!list.length) return null;
          let sub = '';
          return (
            <section key={g.id} aria-labelledby={`rt-${g.id}`} className={g.id === 'themes' ? 'long' : ''}>
              <h2 id={`rt-${g.id}`}>{g.label}</h2>
              <p className="rt-head"><span /><span>Rating</span><span>30 days</span><span>Answers</span></p>
              {list.map((s) => {
                const head = order === 'tree' && g.id === 'themes' && s.under && s.under !== sub ? THEMES.get(sub = s.under) : null;
                return (
                  <Fragment key={s.id}>
                    {head && <h3 className="rt-sub">{head}</h3>}
                    <Line s={s} all={all} open={open === s.id} onOpen={() => put('section', open === s.id ? null : s.id)} deep={order === 'tree' ? depth(s) : 0} />
                  </Fragment>
                );
              })}
            </section>
          );
        })}
      </div>
    </Page>
  );
}

function tree(list: Section[], order: Order): Section[] {
  if (order !== 'tree') return list;
  const up = (s: Section) => (s.group !== 'themes' && s.under && list.some((x) => x.id === s.under) ? s.under : s.parent);
  const out: Section[] = [], put = (parent: string | null) => { for (const s of list) if (up(s) === parent || (parent === null && !list.some((x) => x.id === up(s)))) if (!out.includes(s)) { out.push(s); put(s.id); } };
  put(null);
  return out;
}
