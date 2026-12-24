import type { Puzzle } from '../../../../shared/types';
import { played } from '../../trainer/say';
import type { Answer, Task, Trainer } from '../../trainer/trainer';

export type RushMode = '3min' | '5min' | 'survival';
export const RUSH_MS: Record<RushMode, number> = { '3min': 180_000, '5min': 300_000, survival: 0 };
export const STRIKES = 3, AHEAD = 3;
const GOOD_MS = 220, BAD_MS = 600;

export interface RushEnd { score: number; best: number; isNewHigh: boolean; rushRating: number }

export interface Miss { puzzle: Puzzle; played: string | null; at: number }
export interface RushState {
  phase: 'menu' | 'playing' | 'over';
  mode: RushMode;

  strikes: boolean;
  score: number;
  misses: Miss[];

  top: number | null;
  puzzle: Puzzle | null;
  flash: 'good' | 'bad' | null;

  used: number;

  end: RushEnd | null;
}
export interface RushDeps {
  trainer: Pick<Trainer, 'load' | 'stop' | 'clear' | 'get'>;
  fetch(solved: number, n: number, not: readonly string[]): Promise<Puzzle[]>;
  send(path: string, body: Record<string, unknown>, ok?: (r: any) => void): void;
  later(fn: () => void, ms: number): () => void;
  now(): number;
  newKey(): string;
}
const MENU: RushState = { phase: 'menu', mode: '3min', strikes: true, score: 0, misses: [], top: null, puzzle: null, flash: null, used: 0, end: null };

export class RushRun {
  private s: RushState = MENU;
  private subs = new Set<() => void>();
  private run = 0;
  private key = '';
  private startedTs = 0;
  private queue: Puzzle[] = [];
  private seen: string[] = [];
  private fetching = false;
  private cancel: (() => void) | null = null;
  constructor(private d: RushDeps) {}

  get = (): RushState => this.s;
  subscribe = (fn: () => void): (() => void) => { this.subs.add(fn); return () => { this.subs.delete(fn); }; };
  private set(p: Partial<RushState>): void { this.s = { ...this.s, ...p }; this.subs.forEach((f) => f()); }

  used(): number {
    const t = this.d.trainer.get();
    return this.s.used + (this.s.puzzle ? t.thought + (t.since === null ? 0 : this.d.now() - t.since) : 0);
  }
  left(): number { return Math.max(0, RUSH_MS[this.s.mode] - this.used()); }

  start(mode: RushMode, strikes: boolean): void {
    this.leave();
    this.key = this.d.newKey(); this.startedTs = this.d.now();
    this.queue = []; this.seen = [];
    this.set({ ...MENU, phase: 'playing', mode, strikes: strikes || mode === 'survival' });
    this.next();
  }

  leave(): void { this.run++; this.fetching = false; this.cancel?.(); this.cancel = null; this.d.trainer.clear(); }

  tick(): void { if (this.s.phase === 'playing' && RUSH_MS[this.s.mode] > 0 && this.used() >= RUSH_MS[this.s.mode]) this.end(); }

  private next(): void {
    const puzzle = this.queue.shift() ?? null;
    this.set({ puzzle, flash: null });
    if (puzzle) this.d.trainer.load(rushTask(puzzle));
    void this.fill();
  }
  private async fill(): Promise<void> {
    if (this.fetching || this.queue.length >= AHEAD) return;
    const run = this.run;
    this.fetching = true;
    for (let wait = 400; ; wait = Math.min(4_000, wait * 2)) {
      try {
        const got = await this.d.fetch(this.s.score + this.queue.length + (this.s.puzzle ? 1 : 0), AHEAD - this.queue.length, this.seen);
        if (run !== this.run) return;
        this.queue.push(...got); this.seen.push(...got.map((p) => p.id));
        break;
      } catch {
        if (run !== this.run) return;
        await new Promise<void>((go) => { this.d.later(go, wait); });
        if (run !== this.run) return;
      }
    }
    this.fetching = false;
    if (!this.s.puzzle && this.s.phase === 'playing') this.next();
  }

  answered(task: Task, a: Answer): void {
    const p = this.s.puzzle;
    if (this.s.phase !== 'playing' || !p || task.key !== p.id) return;
    this.d.send('/rush/attempt', { key: this.key, mode: this.s.mode, puzzleId: p.id, success: a.ok, moves: a.moves, timeMs: a.timeMs, ts: this.d.now() });
    const used = this.s.used + a.timeMs;
    const misses = a.ok ? this.s.misses : [...this.s.misses, { puzzle: p, played: a.moves[a.moves.length - 1] ?? null, at: Math.max(0, a.moves.length - 1) }];
    this.set({ used, misses, puzzle: null, flash: a.ok ? 'good' : 'bad', score: this.s.score + (a.ok ? 1 : 0), top: a.ok ? Math.max(this.s.top ?? 0, p.rating) : this.s.top });
    const over = this.s.strikes && misses.length >= STRIKES, run = this.run;
    this.cancel = this.d.later(() => { if (run !== this.run) return; if (over) this.end(); else this.next(); }, a.ok ? GOOD_MS : BAD_MS);
  }

  end(): void {
    if (this.s.phase !== 'playing') return;
    const durationMs = Math.round(RUSH_MS[this.s.mode] ? Math.min(this.used(), RUSH_MS[this.s.mode]) : this.used());
    const run = ++this.run;
    this.fetching = false; this.cancel?.(); this.cancel = null;
    this.d.trainer.stop();
    this.set({ phase: 'over', puzzle: null, flash: null, used: durationMs });
    this.d.send('/rush/run', { key: this.key, mode: this.s.mode, durationMs, startedTs: this.startedTs }, (r: RushEnd) => { if (run === this.run) this.set({ end: r }); });
  }
}

export function answerOf(m: Miss): { his: string | null; right: string | null } {
  let fen: string | undefined = m.puzzle.fen;
  for (const u of m.puzzle.moves.slice(0, 1 + 2 * m.at)) fen = fen && played(fen, u)?.fen;
  const right = m.puzzle.moves[1 + 2 * m.at];
  return { his: fen && m.played ? played(fen, m.played)?.san ?? null : null, right: fen && right ? played(fen, right)?.san ?? null : null };
}

export const rushTask = (p: Puzzle): Task => ({ key: p.id, puzzleId: p.id, fen: p.fen, setup: p.moves[0], line: p.moves.slice(1), lineIsAll: true, lineOnly: true });
