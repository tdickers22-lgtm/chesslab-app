import { Chess } from 'chess.js';
import { pawnsOf } from '../../shared/chess/pawnWalk';
import type { PawnLesson } from '../../shared/lessonShape';
import { match, type Side } from '../../shared/structures';
import type { Course } from '../../shared/types';
import { posKey } from '../repertoire/tree';
import { placesOf as openingOf } from './openingLessons';
import { standsIn } from './structures';

const lessonsWithShape = (courses: readonly Course[]) => courses.filter((c) => !c.library).flatMap((c) => c.lessons.flatMap((l) => (l.shape ? [{ courseId: c.id, lesson: l, shape: l.shape }] : [])));
type Known = ReturnType<typeof lessonsWithShape>[number];

const forOwner = (k: Known) => k.shape.side === k.shape.plans.holder;

function openings(known: readonly Known[], sans: readonly string[], color: Side): PawnLesson[] {
  const about = known.filter((k) => k.shape.opening && k.shape.side === color), c = new Chess(), at = new Map<Known, number>();
  if (!about.length) return [];
  try { sans.slice(0, 30).forEach((san, i) => { c.move(san); const key = posKey(c.fen()); for (const k of about) if (openingOf(k.shape).has(key)) at.set(k, i + 1); }); } catch {  }
  return [...at].sort((a, b) => b[1] - a[1]).map(([k, opening]) => say(k, { opening }));
}
const say = (k: Known, more: Partial<PawnLesson>): PawnLesson => ({ courseId: k.courseId, lessonId: k.lesson.id, title: k.lesson.title, about: k.shape.about, ...more });

export function lessonsOfGame(courses: readonly Course[], sans: readonly string[], color: Side, max = 2): PawnLesson[] {
  const known = lessonsWithShape(courses), out: Array<PawnLesson & { from: number; to: number }> = [];
  for (const [id, w] of standsIn(sans)) {
    const about = known.filter((k) => k.shape.structure === id), k = about.find((x) => forOwner(x) === (w.h === color)) ?? about[0];
    if (k) out.push({ ...say(k, {}), from: w.a, to: w.e });
  }
  return [...openings(known, sans, color).slice(0, 1), ...out.sort((a, b) => (b.to - b.from) - (a.to - a.from) || a.from - b.from).slice(0, max)];
}

const placeOf = (fen: string) => fen.split(' ').slice(0, 3).join(' ');

function placesOf(sans: readonly string[]): Array<{ key: string; fen: string }> | null {
  try { const c = new Chess(); return sans.map((san) => { c.move(san); return { key: placeOf(c.fen()), fen: c.fen() }; }); } catch { return null; }
}

const ways = new WeakMap<object, Array<Map<string, number>>>();
function waysInto(k: Known): Array<Map<string, number>> {
  let w = ways.get(k.shape);
  if (!w) ways.set(k.shape, (w = (k.shape.picture.from ?? []).flatMap((f) => { const p = placesOf(f.line); return p ? [new Map(p.map((x, i) => [x.key, p.length - 1 - i]))] : []; })));
  return w;
}

export function lessonsOfLine(courses: readonly Course[], sans: readonly string[], color: Side, max = 3): PawnLesson[] {
  const places = sans.length >= 2 ? placesOf(sans) : null;
  if (!places) return [];
  const here = places[places.length - 1], pawns = pawnsOf(here.fen), found: Array<{ k: Known; left: number }> = [];
  for (const k of lessonsWithShape(courses)) {
    if (k.shape.side !== color || !k.shape.structure) continue;
    const stands = match(k.shape.structure, pawns), into = waysInto(k);
    const now = !!stands && (stands === color) === forOwner(k);
    const past = into.some((w) => places.some((p) => w.get(p.key) === 0));
    const left = now || past ? 0 : Math.min(...into.map((w) => w.get(here.key) ?? Infinity));
    if (left < Infinity) found.push({ k, left });
  }
  const own = openings(lessonsWithShape(courses), sans, color).slice(0, 1);
  return [...own, ...found.sort((a, b) => a.left - b.left).slice(0, max - own.length).map(({ k, left }) => say(k, { left }))];
}
