import { header } from './ingest';

export interface Copy<T> {

  body: T | null;

  asOf: number;
  etag: string | null;
}
export interface LateIo {

  stats: () => Promise<Copy<unknown>>;

  monthPgn: (year: number, month: number, etag: string | null) => Promise<Copy<string>>;

  ofControl: (control: string, etag: string | null) => Promise<Copy<{ games?: any[] }>>;

  newestStored: () => number;

  controls: (timeClass: string | null) => string[];
}

export type LookFor = 'timer' | 'open' | 'asked';

export interface Found { games: any[]; early: boolean }

export const YOUNG_MS = 60_000;
const YOUNG_ASKED_MS = 5_000;

const LIFE_MS = 30 * 60_000;

const LIST_IDLE_MS = 2 * 60 * 60_000;

const OPEN_AGAIN_MS = 2 * 60_000;

const SETTLE_MS = 2 * 60_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/;
const LOST: Record<string, string> = {
  'by checkmate': 'checkmated', 'by resignation': 'resigned', 'on time': 'timeout', '- game abandoned': 'abandoned',
};
const DRAWN: Array<[RegExp, string]> = [
  [/agreement/, 'agreed'], [/repetition/, 'repetition'], [/timeout vs/, 'timevsinsufficient'],
  [/insufficient material/, 'insufficient'], [/stalemate/, 'stalemate'], [/50.move/, '50move'],
];

export function timeClassOf(control: string): string | null {
  if (control.includes('/')) return 'daily';
  const m = /^(\d+)(?:\+(\d+))?$/.exec(control);
  if (!m) return null;
  const s = Number(m[1]) + 40 * Number(m[2] ?? 0);
  return s < 180 ? 'bullet' : s < 600 ? 'blitz' : 'rapid';
}

export function recordsFromPgn(text: string, after = 0): any[] {
  const out: any[] = [];
  for (const raw of text.split(/\n\n(?=\[Event )/)) {
    const h = (t: string) => header(raw, t);
    if (h('Variant') || h('SetUp') || h('FEN')) continue;
    const link = h('Link'), white = h('White'), black = h('Black'), control = h('TimeControl');
    const end = Date.parse(`${(h('EndDate') ?? '').replace(/\./g, '-')}T${h('EndTime') ?? ''}Z`) / 1000;
    if (!link || !white || !black || !control || !Number.isFinite(end) || end <= after) continue;
    const time_class = timeClassOf(control), how = h('Termination') ?? '', score = h('Result');
    let w: string | undefined, b: string | undefined;
    if (score === '1/2-1/2') w = b = DRAWN.find(([re]) => re.test(how))?.[1];
    else {
      const lost = Object.entries(LOST).find(([k]) => how.endsWith(k))?.[1];
      if (score === '1-0') { w = 'win'; b = lost; } else if (score === '0-1') { w = lost; b = 'win'; }
    }
    if (!time_class || !w || !b) continue;
    const id = link.split('/').pop()!;
    out.push({
      url: link, uuid: UUID.test(id) ? id : undefined, pgn: `${raw.trim()}\n`,
      time_control: control, time_class, end_time: end, rules: 'chess',
      white: { username: white, rating: Number(h('WhiteElo')), result: w },
      black: { username: black, rating: Number(h('BlackElo')), result: b },
    });
  }
  return out.sort((a, b) => a.end_time - b.end_time);
}

export function lastCounted(stats: unknown): { end: number; timeClass: string | null } {
  const s = (stats ?? {}) as Record<string, { last?: { date?: number } } | undefined>;
  let end = 0, timeClass: string | null = null;
  for (const c of ['rapid', 'blitz', 'bullet']) {
    const at = Number(s[`chess_${c}`]?.last?.date) || 0;
    if (at > end) { end = at; timeClass = c; }
  }
  return { end, timeClass };
}

const withId = (g: any) => {
  const id = (header(String(g.pgn ?? ''), 'Link') ?? '').split('/').pop()!;
  return g.uuid || !UUID.test(id) ? g : { ...g, uuid: id };
};

export class LateGames {

  private seen = new Map<string, { etag: string | null; asOf: number }>();
  private counted = lastCounted(null);
  private countedAsOf = 0;
  private openedAt = 0;

  private awaited: { until: number; newest: number } | null = null;

  listAsOf: number | null = null;

  reset(): void { this.seen.clear(); this.counted = lastCounted(null); this.countedAsOf = this.openedAt = 0; this.awaited = null; this.listAsOf = null; }

  listed(asOf: number): void { this.listAsOf = Math.max(this.listAsOf ?? 0, asOf); }

  awaits(io: Pick<LateIo, 'newestStored'>, now: number): boolean {
    if (this.awaited && (now > this.awaited.until || io.newestStored() > this.awaited.newest)) this.awaited = null;
    return this.awaited !== null;
  }

  async listCanWait(io: Pick<LateIo, 'stats' | 'newestStored'>, now: number, why: LookFor): Promise<boolean> {
    if (this.listAsOf === null || why === 'asked') return false;
    const same = now - this.listAsOf < LIFE_MS;
    if (why === 'timer' && same) return true;
    if (this.awaits(io, now) || now - this.listAsOf > LIST_IDLE_MS || this.missing(io.newestStored()) !== null) return false;
    const countedAt = await this.count(io, now);
    return this.missing(io.newestStored()) === null && (why === 'timer' || now - countedAt < YOUNG_ASKED_MS);
  }

  private async count(io: Pick<LateIo, 'stats'>, now: number): Promise<number> {
    if (now - this.countedAsOf < LIFE_MS) return this.countedAsOf;
    const stats = await io.stats(), last = lastCounted(stats.body);
    if (last.end > this.counted.end) this.counted = last;
    return (this.countedAsOf = stats.asOf);
  }

  async *look(io: LateIo, now: number, why: LookFor): AsyncGenerator<Found> {
    if (this.awaits(io, now)) why = 'asked';
    const old = now - (this.listAsOf ?? 0);
    if (old < (why === 'asked' ? YOUNG_ASKED_MS : YOUNG_MS)) { this.await_(io, now, why); return; }
    const countedAt = await this.count(io, now);
    const missing = this.missing(io.newestStored());
    if (missing === null) {
      if (why === 'timer') return;
      if (why === 'open' && (now - countedAt < YOUNG_MS || now - this.openedAt < OPEN_AGAIN_MS)) return;
    }
    this.openedAt = now;

    const d = new Date(missing ?? now), year = d.getUTCFullYear(), month = d.getUTCMonth() + 1;
    const newest = io.newestStored(), after = newest - 86_400;

    const all = [`${year}-${month}`, ...io.controls(missing === null ? null : this.counted.timeClass)].filter((w) => now - (this.seen.get(w)?.asOf ?? 0) >= LIFE_MS);
    for (const what of all) {
      const etag = this.seen.get(what)?.etag ?? null, whole = what.includes('-');
      const copy = whole ? await io.monthPgn(year, month, etag) : await io.ofControl(what, etag);
      this.seen.set(what, { etag: copy.etag ?? etag, asOf: copy.asOf });
      if (whole) this.listed(copy.asOf);
      const games = typeof copy.body === 'string' ? recordsFromPgn(copy.body, after)
        : (copy.body?.games ?? []).filter((g) => g.end_time > after).map(withId);
      if (games.length) yield { games, early: whole };

      if (missing === null ? now - copy.asOf < YOUNG_MS && (whole || games.some((g) => g.end_time > newest)) : this.missing(io.newestStored()) === null) break;
    }
    this.await_(io, now, why, newest);
  }
  private await_(io: LateIo, now: number, why: LookFor, newest = io.newestStored()): void {
    if (why === 'asked' && !this.awaited && io.newestStored() === newest) this.awaited = { until: now + LIFE_MS + SETTLE_MS, newest };
  }

  nextCopy(io: Pick<LateIo, 'controls'>, now: number): number | null {
    const d = new Date(now), all = [this.listAsOf ?? 0, ...[`${d.getUTCFullYear()}-${d.getUTCMonth() + 1}`, ...io.controls(null).slice(0, 1)].map((w) => this.seen.get(w)?.asOf ?? 0)];
    return Math.min(...all) + LIFE_MS;
  }

  missing(newestStored: number): number | null {
    const end = this.counted.end * 1000;
    return this.counted.end > newestStored && (this.listAsOf ?? 0) < end + SETTLE_MS ? end : null;
  }
}
