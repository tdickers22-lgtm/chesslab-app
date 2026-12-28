export const COUNT_REPO = 'tdickers22-lgtm/tdickers22-lgtm.github.io', COUNT_TAG = 'counter';

export const PLACES_COUNTED = ['web', 'mac', 'win'] as const;
export type CountPlace = (typeof PLACES_COUNTED)[number];
export const COUNT_EVENTS = ['open', 'start', 'day', 'week', 'month', 'back'] as const;

export type CountEvent = (typeof COUNT_EVENTS)[number];

export const countFile = (place: CountPlace, e: CountEvent): string => `${place}-${e}.txt`;
export const countUrl = (place: CountPlace, e: CountEvent): string => `https://github.com/${COUNT_REPO}/releases/download/${COUNT_TAG}/${countFile(place, e)}`;

const DAY = 86_400_000;
const two = (n: number) => String(n).padStart(2, '0');

export const dayOf = (t: number): string => { const d = new Date(t); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
export const addDays = (day: string, n: number): string => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);

export const startOf = (day: string): number => new Date(`${day}T00:00:00`).getTime();
export const monthOf = (t: number): string => dayOf(t).slice(0, 7);

export const weekOf = (t: number): string => addDays(dayOf(t), -((new Date(t).getDay() + 6) % 7));

export type Counted = Partial<Record<CountEvent, string>>;

export function due(had: Counted, now: number, user: boolean): Array<[CountEvent, string]> {
  const today = dayOf(now), out: Array<[CountEvent, string]> = [];
  if (!had.open) out.push(['open', today]);
  if (!user) return out;
  if (!had.start) out.push(['start', today]);
  if (had.day !== today) out.push(['day', today]);
  if (had.week !== weekOf(now)) out.push(['week', weekOf(now)]);
  if (had.month !== monthOf(now)) out.push(['month', monthOf(now)]);
  if (!had.back && had.start && Date.parse(today) - Date.parse(had.start) >= 7 * DAY) out.push(['back', today]);
  return out;
}

export function readCounted(text: string | null): Counted {
  try {
    const v: unknown = JSON.parse(text ?? '{}');
    if (typeof v !== 'object' || v === null) return {};
    return Object.fromEntries(Object.entries(v).filter(([k, d]) => (COUNT_EVENTS as readonly string[]).includes(k) && typeof d === 'string' && /^\d{4}-\d\d(-\d\d)?$/.test(d)));
  } catch { return {}; }
}
