import { COUNT_EVENTS, PLACES_COUNTED, countFile, dayOf, weekOf, type CountEvent, type CountPlace } from './counts';

const DAY = 86_400_000;

export interface Look { t: number; c: Record<string, number>; d?: Record<string, { at: number; mac: number; win: number }> }

export interface Visits { days: Record<string, { views: number; people: number }>; from: Array<{ name: string; people: number }> }

export interface GrowthView {
  since: number | null; checked: number | null;
  users: { total: number; week: number };
  active: { today: number; yesterday: number; week: number; lastWeek: number; month: number };
  line: Array<{ ts: number; rating: number }>;
  days: Array<{ day: string; active: number; fresh: number }>;
  places: Array<{ place: CountPlace; opened: number; users: number; week: number }>;
  steps: { opened: number; users: number; oldEnough: number; back: number };
  downloads: Array<{ version: string; at: number; mac: number; win: number }>;
  visits: { days: Array<{ day: string; people: number }>; from: Array<{ name: string; people: number }> };
}

export const TEST_DOWNLOADS = 2;

export function mergeLooks(...lists: ReadonlyArray<readonly Look[]>): Look[] {
  const all = [...new Map(lists.flat().filter((x) => x && Number.isFinite(x.t) && x.c && typeof x.c === 'object').map((x) => [Math.round(x.t / 60_000), x])).values()].sort((a, b) => a.t - b.t);
  const out: Look[] = [];
  for (const x of all) { const last = out[out.length - 1]; if (!last || Object.entries(last.c).every(([k, n]) => (x.c[k] ?? 0) >= n)) out.push(x); }
  return out;
}

const sum = (x: Look | undefined, e: CountEvent, places: readonly CountPlace[] = PLACES_COUNTED) => (x ? places.reduce((a, p) => a + (x.c[countFile(p, e)] ?? 0), 0) : 0);

export function between(looks: readonly Look[], e: CountEvent, from: number, to: number, places?: readonly CountPlace[]): number {
  const at = (t: number) => sum(looks.find((x) => x.t >= t) ?? looks[looks.length - 1], e, places);
  const first = looks[0];
  if (!first || to <= from) return 0;

  return Math.max(0, at(to) - (from <= first.t ? 0 : at(from)));
}

export function growth(looks: readonly Look[], visits: Visits | null, now: number): GrowthView {
  const last = looks[looks.length - 1], today = Date.parse(dayOf(now)), week = Date.parse(weekOf(now)), month = Date.parse(`${dayOf(now).slice(0, 7)}-01`);
  const first = looks.length ? Date.parse(dayOf(looks[0].t)) : today, days: GrowthView['days'] = [];
  for (let d = Math.max(first, today - 89 * DAY); d <= today; d += DAY) days.push({ day: dayOf(d), active: between(looks, 'day', d, d + DAY), fresh: between(looks, 'start', d, d + DAY) });

  const seen = Object.keys(visits?.days ?? {}).length ? Array.from({ length: 14 }, (_, i) => { const day = dayOf(now - (13 - i) * DAY); return { day, people: visits!.days[day]?.people ?? 0 }; }) : [];

  const from = new Map<string, number>();
  for (const f of visits?.from ?? []) { const name = f.name.replace(/^(m|www)\./, ''); from.set(name, (from.get(name) ?? 0) + f.people); }
  return {
    since: looks[0]?.t ?? null, checked: last?.t ?? null,
    users: { total: sum(last, 'start'), week: between(looks, 'start', today - 6 * DAY, now + DAY) },
    active: { today: between(looks, 'day', today, now + DAY), yesterday: between(looks, 'day', today - DAY, today), week: between(looks, 'week', week, now + DAY), lastWeek: between(looks, 'week', week - 7 * DAY, week), month: between(looks, 'month', month, now + DAY) },
    line: looks.map((x) => ({ ts: x.t, rating: sum(x, 'start') })), days,
    places: PLACES_COUNTED.map((p) => ({ place: p, opened: sum(last, 'open', [p]), users: sum(last, 'start', [p]), week: between(looks, 'week', week, now + DAY, [p]) })),
    steps: { opened: sum(last, 'open'), users: sum(last, 'start'), oldEnough: between(looks, 'start', 0, today - 6 * DAY), back: sum(last, 'back') },
    downloads: Object.entries(last?.d ?? {}).map(([version, x]) => ({ version, at: x.at, mac: Math.max(0, x.mac - 2 * TEST_DOWNLOADS), win: Math.max(0, x.win - TEST_DOWNLOADS) })).sort((a, b) => b.at - a.at),
    visits: { days: seen, from: [...from].map(([name, people]) => ({ name, people })).sort((a, b) => b.people - a.people) },
  };
}

export const topOf = (max: number): number => { if (max <= 4) return 4; const p = 10 ** Math.floor(Math.log10(max)); return [1, 2, 4, 5, 10].map((k) => k * p).find((k) => k >= max)!; };

interface GitHubRelease { tag_name: string; published_at: string | null; assets: Array<{ name: string; download_count: number }> }

export function lookOf(t: number, site: readonly GitHubRelease[], app: readonly GitHubRelease[], tag: string): Look {
  const files = new Set(PLACES_COUNTED.flatMap((p) => COUNT_EVENTS.map((e) => countFile(p, e))));
  const c = Object.fromEntries((site.find((r) => r.tag_name === tag)?.assets ?? []).filter((a) => files.has(a.name)).map((a) => [a.name, a.download_count]));
  const of = (r: GitHubRelease, end: RegExp) => r.assets.filter((a) => end.test(a.name)).reduce((a, x) => a + x.download_count, 0);
  const d = Object.fromEntries(app.filter((r) => /^v\d/.test(r.tag_name) && r.published_at).map((r) => [r.tag_name.slice(1), { at: Date.parse(r.published_at!), mac: of(r, /\.dmg$/), win: of(r, /\.exe$/) }]));
  return { t, c, d };
}
