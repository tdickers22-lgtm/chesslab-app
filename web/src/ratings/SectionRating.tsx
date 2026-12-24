import { useCallback, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { changeText, ratingText, sectionById, sectionOfTheme, withParents, type Moved, type Rating } from '../../../shared/ratings';
import { themeName } from '../../../shared/puzzleThemes';
import { useRatings } from '../lib/ratings';
import { BarActions } from '../ui/Page';
import './ratings.css';

export const RATINGS_PATH = '/progress/ratings';

export function RatingNumber({ id }: { id: string }) {
  const all = useRatings();
  return all ? <span className="rt-num">{ratingText(all.get(id))}</span> : null;
}

export function BarRating({ id, named }: { id: string; named?: boolean }) {
  const all = useRatings(), s = sectionById(id), r = all?.get(id);
  if (!all || !s) return null;
  return (
    <BarActions>
      <Link className="rt-bar" to={`${RATINGS_PATH}?section=${encodeURIComponent(id)}`} title={`Your rating in ${s.label}${r && r.n ? `, ${r.n} ${r.n === 1 ? 'answer' : 'answers'}` : ''}`}>
        <span className="hide-phone">{named ? s.label : 'Rating'} </span><b>{ratingText(r)}</b>
      </Link>
    </BarActions>
  );
}

export interface Rated { moved?: Moved[]; rated?: boolean; repeat?: boolean; themes?: string[] }

export function useRated(): [Readonly<Record<string, Rated | undefined>>, (key: string) => (r: Rated) => void] {
  const [got, set] = useState<Record<string, Rated>>({});
  const take = useCallback((key: string) => (r: Rated) => set((g) => ({ ...g, [key]: r })), []);
  return [got, take];
}

const of = (m: Moved): Rating => ({ rating: m.after, rd: m.rd, n: m.n });

export function RatedLine({ puzzle, section, got, themes, note, children }: { puzzle?: number; section: string; got?: Rated; themes?: readonly string[]; note?: string; children?: ReactNode }) {
  const all = useRatings(), here = got?.moved?.find((m) => m.section === section), above = withParents(section);
  const tags = got?.themes ?? themes ?? [];
  const named = tags.map((t) => ({ key: t, label: themeName(t), m: got?.moved?.find((m) => m.section === sectionOfTheme(t) && m.section !== section) }));
  const rest = tags.length ? [] : (got?.moved ?? []).filter((m) => !above.includes(m.section)).map((m) => ({ key: m.section, label: sectionById(m.section)?.label ?? '', m }));
  const list = [...named, ...rest].filter((x) => x.label);
  return (
    <div className="pz-outcome">
      {children}
      <p className="kv">
        {puzzle !== undefined && <span>Puzzle <b>{puzzle}</b></span>}
        {(all || here) && <span>{sectionById(section)?.label} <b>{ratingText(here ? of(here) : all?.get(section))}</b>{here ? ` (${changeText(here)})` : ''}</span>}
        {got?.repeat && <span>Seen before, your ratings stay</span>}
        {note && <span>{note}</span>}
      </p>
      <p className="ui-muted rt-themes">
        {list.length ? list.map((x, i) => <span key={x.key}>{x.label}{x.m ? ` ${ratingText(of(x.m))} (${changeText(x.m)})` : ''}{i < list.length - 1 ? ', ' : ''}</span>) : '\u00a0'}
      </p>
    </div>
  );
}
