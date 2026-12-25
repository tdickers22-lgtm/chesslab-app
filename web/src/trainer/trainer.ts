import { Chess } from 'chess.js';
import type { EndgameGoal, EndgameState, PlayAnswer } from '../../../shared/endgames';
import type { Judgement } from '../../../shared/types';
import { equalSaid, played, playableSaid, wrongSaid, type Said } from './say';

export interface Task {

  key: string;

  fen: string;

  setup?: string;

  line: string[];

  lineIsAll?: boolean;

  lineOnly?: boolean;

  atEnd?: boolean;

  quiet?: string[];

  goodIsRight?: boolean;

  fixed?: boolean;

  own?: { also: string[] };

  puzzleId?: string;

  play?: { goal: EndgameGoal; rule?: string | null; named?: boolean; mate?: boolean; spar?: boolean };
}
export interface Answer {
  ok: boolean;

  moves: string[];

  timeMs: number;
  how: 'line' | 'mate' | 'judge' | 'wrong' | 'hint' | 'shown' | 'page' | 'end';
}

export interface ReplyJudged { ok: boolean;  loss?: number | null; unavailable?: boolean }
export interface TrainerDeps {
  judge(q: { fen: string; uci: string; puzzleId?: string }): Promise<Judgement>;
  report(task: Task, a: Answer): void;
  later(fn: () => void, ms: number): () => void;
  now(): number;

  acceptGood(): boolean;
  showWhy(): boolean;

  guess?(): boolean;
  reply?(q: { fen: string; uci: string }): Promise<ReplyJudged>;

  play?(q: EndgameState & { uci?: string }): Promise<PlayAnswer>;

  line?(q: EndgameState & { cap: number }): Promise<string[]>;

  matesToo?(): boolean;

  pace?: { setup: number; reply: number };
}

export interface Frame { fen: string; san?: string; last?: [string, string] }
export type Phase = 'empty' | 'setup' | 'solving' | 'guess' | 'checking' | 'reply' | 'replied' | 'done';
export interface TrainerState {
  phase: Phase;
  task: Task | null;

  result: null | 'solved' | 'failed' | 'other';

  retry: boolean;

  again: boolean;

  showing: boolean;

  frames: Frame[];

  side: { at: number; frames: Frame[] } | null;
  view: number;
  said: Said | null;
  hint: 0 | 1 | 2;

  hintUci: string | null;
  mark: { square: string; ok: boolean } | null;

  color: 'white' | 'black';

  since: number | null;

  thought: number;

  more: null | 'mate' | 'setup';
}

export const SETUP_MS = 600, REPLY_MS = 500, BACK_MS = 900, PUNISH_MS = 650;

export const JUDGE_AGAIN_MS = [800, 2_500];

const EMPTY: TrainerState = {
  phase: 'empty', task: null, result: null, retry: false, again: false, showing: false, frames: [], side: null, view: 0, said: null, hint: 0, hintUci: null,
  mark: null, color: 'white', since: null, thought: 0, more: null,
};

export const shown = (s: TrainerState): Frame[] => (s.side ? [...s.frames.slice(0, s.side.at + 1), ...s.side.frames] : s.frames);
const same = (played: string, want: string): boolean => played === want || (want.length === 5 && played === want.slice(0, 4)) || (want.length === 4 && played.length === 5 && played.startsWith(want) && played[4] === 'q');

export class Trainer {
  private s: TrainerState = EMPTY;
  private subs = new Set<() => void>();
  private run = 0;
  private timers = new Set<() => void>();
  private moves: string[] = [];

  private idx = 0;

  private fault: { frames: Frame[]; side: Frame[]; said: Said; extra?: string; more: number } | null = null;

  private best: string | null = null;

  private mate = false;
  private ruled = false;
  constructor(private d: TrainerDeps) {}

  get = (): TrainerState => this.s;
  subscribe = (fn: () => void): (() => void) => { this.subs.add(fn); return () => { this.subs.delete(fn); }; };
  private set(p: Partial<TrainerState>): void { this.s = { ...this.s, ...p }; this.subs.forEach((f) => f()); }
  private newRun(): number { this.timers.forEach((c) => c()); this.timers.clear(); return ++this.run; }
  private later(fn: () => void, ms: number): void {
    const run = this.run;
    const cancel = this.d.later(() => { this.timers.delete(cancel); if (run === this.run) fn(); }, ms);
    this.timers.add(cancel);
  }

  private clock(on: boolean): Pick<TrainerState, 'since' | 'thought'> {
    const { since, thought } = this.s, now = this.d.now();
    return on ? { since: since ?? now, thought } : { since: null, thought: thought + (since === null ? 0 : now - since) };
  }

  stop(): void { this.newRun(); }
  clear(): void { this.newRun(); this.set(EMPTY); }

  load(task: Task): void {
    this.newRun();
    this.moves = []; this.idx = 0; this.best = null; this.fault = null; this.mate = !!task.play?.mate; this.ruled = false;
    const turn = (fen: string) => (fen.split(' ')[1] === 'b' ? 'black' : 'white') as 'white' | 'black';
    const setup = task.setup ? played(task.fen, task.setup) : null;
    this.set({ ...EMPTY, task, frames: [{ fen: task.fen }], color: turn(setup?.fen ?? task.fen), phase: setup ? 'setup' : 'solving' });
    if (!setup) { this.set(this.clock(true)); return; }
    this.later(() => {
      this.set({ frames: [...this.s.frames, { fen: setup.fen, san: setup.san, last: setup.last }], view: 1, phase: 'solving', ...this.clock(true) });
    }, this.d.pace?.setup ?? SETUP_MS);
  }

  private base(): number { return this.s.task?.setup && this.s.frames.length > 1 ? 1 : 0; }
  private tip(): Frame { return this.s.frames[this.s.frames.length - 1]; }

  movable(): 'white' | 'black' | 'none' {
    const s = this.s, all = shown(s);
    if (s.phase === 'solving') return !s.task?.fixed && !s.side && s.view === all.length - 1 ? s.color : 'none';
    if (s.phase === 'guess') return s.view === all.length - 1 ? (s.color === 'white' ? 'black' : 'white') : 'none';
    if (s.phase === 'done' || s.phase === 'replied') return all[s.view].fen.split(' ')[1] === 'b' ? 'black' : 'white';
    return 'none';
  }

  move(from: string, to: string, promotion?: string): void {
    const s = this.s;
    if (!s.task || this.movable() === 'none') return;
    const all = shown(s), at = all[s.view], m = played(at.fen, from + to + (promotion ?? ''));
    if (!m) return;
    const uci = from + to + (promotion ?? '');
    if (s.phase === 'guess') { void this.guessed(uci, at.fen, { fen: m.fen, san: m.san, last: m.last }); return; }
    if (s.phase !== 'solving') { this.analyse(all, at, { fen: m.fen, san: m.san, last: m.last }); return; }
    const want = s.task.line[this.idx];
    const frame: Frame = { fen: m.fen, san: m.san, last: m.last };
    if (s.task.play) { void this.playOut(uci, frame); return; }
    if (s.task.quiet) {
      const good = s.task.quiet.some((q) => same(uci, q));
      this.settle(false, { tone: 'wrong', title: 'Nothing was forced here', body: good ? `${m.san} is one of several good moves that are about equal.` : `Stockfish puts ${s.task.quiet.length} other moves before ${m.san}.` }, { side: [uci] });
      return;
    }
    if (this.fault) { void this.keepGoing(uci, at.fen, frame); return; }
    if (m.mate) { this.accept(uci, frame, 'mate', { tone: 'right', title: 'Checkmate' }); return; }
    if (want && (same(uci, want) || s.task.own?.also.some((a) => same(uci, a)))) { this.onLine(uci, frame); return; }
    void this.offLine(uci, at.fen, frame, want ?? null);
  }

  private analyse(all: Frame[], at: Frame, f: Frame): void {
    const s = this.s, next = all[s.view + 1];
    if (next && next.fen === f.fen) { this.set({ view: s.view + 1 }); return; }
    const keep = s.side && s.view > s.side.at ? { at: s.side.at, frames: s.side.frames.slice(0, s.view - s.side.at) } : { at: s.view, frames: [] };
    void at;
    this.set({ side: { at: keep.at, frames: [...keep.frames, f] }, view: s.view + 1, mark: null });
  }

  playLine(ucis: readonly string[]): void {
    if (this.s.phase !== 'done' && this.s.phase !== 'replied') return;
    for (const u of ucis) {
      const all = shown(this.s), at = all[this.s.view], m = played(at.fen, u);
      if (!m) return;
      this.analyse(all, at, { fen: m.fen, san: m.san, last: m.last });
    }
  }

  back(): void { if (this.s.side && this.s.phase === 'done') this.set({ side: null, view: Math.min(this.s.side.at, this.s.frames.length - 1) }); }
  go(i: number): void {
    const n = shown(this.s).length;
    if (n && this.s.phase !== 'setup') this.set({ view: Math.max(0, Math.min(n - 1, i)) });
  }

  private onLine(uci: string, frame: Frame): void {
    const line = this.s.task!.line, reply = line[this.idx + 1], more = reply ? played(frame.fen, reply) : null;
    if (!more || this.idx + 2 >= line.length) { this.accept(uci, frame, 'line', { tone: 'right', title: `${frame.san} is right` }); return; }
    this.moves.push(uci);
    if (this.s.task!.atEnd) {
      if (this.d.guess?.() && choices(frame.fen) > 1) { this.push(frame, { phase: 'guess', said: { title: `${frame.san}. What is the reply?` }, hint: 0, hintUci: null, ...this.clock(true) }); return; }
      this.push(frame, { phase: 'reply', said: { title: `${frame.san}` }, hint: 0, hintUci: null, ...this.clock(false) });
      this.later(() => { this.idx += 2; this.replied({ fen: more.fen, san: more.san, last: more.last }); }, REPLY_MS);
      return;
    }
    this.push(frame, { phase: 'reply', hint: 0, hintUci: null, mark: { square: frame.last![1], ok: true }, said: { tone: 'right', title: `${frame.san} is right` }, ...this.clock(false) });
    this.later(() => {
      this.idx += 2;
      this.push({ fen: more.fen, san: more.san, last: more.last }, { phase: 'solving', mark: null, said: { title: `${more.san} is the reply. Your move` }, ...this.clock(true) });
    }, this.d.pace?.reply ?? REPLY_MS);
  }

  private replied(f: Frame): void { this.push(f, { phase: 'solving', said: { title: `${f.san} is the reply. Go on` }, ...this.clock(true) }); }

  private async guessed(uci: string, fen: string, frame: Frame): Promise<void> {
    const run = this.run, want = this.s.task!.line[this.idx + 1], real = played(fen, want)!;
    const next: Frame = { fen: real.fen, san: real.san, last: real.last };
    const on = () => { this.idx += 2; this.replied(next); };
    if (same(uci, want)) { on(); return; }
    this.set({ phase: 'reply', said: { title: `${frame.san}` }, ...this.clock(false) });
    let j: ReplyJudged | null = null;
    try { j = await (this.d.reply?.({ fen, uci }) ?? null); } catch {  }
    if (run !== this.run) return;
    if (!j || j.ok || j.unavailable) { on(); return; }
    this.fault = {
      frames: this.s.frames, side: [frame], more: Math.ceil(this.s.task!.line.length / 2) - this.idx / 2 - 1,
      said: { tone: 'wrong', title: `${frame.san} was not the reply to expect`, body: `Only ${real.san} holds for the other side.` },
    };
    this.replied(next);
  }

  private async keepGoing(uci: string, fen: string, frame: Frame, known: Judgement | null = null): Promise<void> {
    const run = this.run, f = this.fault!;
    if (--f.more <= 0) { this.finish(); return; }
    this.push(frame, { phase: 'reply', said: { title: `${frame.san}` }, hint: 0, hintUci: null, ...this.clock(false) });
    const j = known ?? await this.d.judge({ fen, uci }).catch(() => null);
    if (run !== this.run) return;
    const reply = j?.reply?.[0], m = reply ? played(frame.fen, reply) : null;
    if (!m || m.over) { this.finish(); return; }
    this.later(() => this.replied({ fen: m.fen, san: m.san, last: m.last }), REPLY_MS);
  }

  private finish(): void {
    const f = this.fault!;
    this.newRun();
    this.decide(false, 'wrong', f.extra);
    this.fault = null;
    this.set({ phase: 'replied', frames: f.frames, side: { at: f.frames.length - 1, frames: f.side }, view: f.frames.length - 1 + f.side.length, said: f.said, mark: null, hint: 0, hintUci: null, ...this.clock(false) });
  }

  settle(ok: boolean, said: Said, o: { line?: readonly string[]; side?: readonly string[]; play?: number } = {}): void {
    if (this.s.phase !== 'solving') return;
    this.decide(ok, 'page', o.side?.[0]);
    this.newRun();
    const at = this.s.frames.length - 1;
    const run = (ucis: readonly string[] = []): Frame[] => {
      const out: Frame[] = [];
      for (const u of ucis) { const m = played((out[out.length - 1] ?? this.s.frames[at]).fen, u); if (!m) break; out.push({ fen: m.fen, san: m.san, last: m.last }); }
      return out;
    };
    const side = run(o.side), rest = run(o.line);
    this.set({ frames: [...this.s.frames, ...rest], side: side.length ? { at, frames: side } : null, view: side.length ? at + 1 : at, phase: 'done', said, mark: null, hint: 0, hintUci: null, again: ok && (this.s.retry || this.s.result === 'failed'), ...this.clock(false) });
    for (let i = 1; i <= Math.min(o.play ?? 0, rest.length); i++) this.later(() => { if (this.s.view === at + i - 1) this.go(at + i); }, i * PUNISH_MS);
  }

  private push(f: Frame, p: Partial<TrainerState> = {}): void {
    const frames = [...this.s.frames, f];
    this.set({ frames, side: null, view: frames.length - 1, ...p });
  }

  private accept(uci: string, frame: Frame, how: Answer['how'], said: Said): void {
    this.moves.push(uci);
    const clock = this.clock(false);
    this.push(frame, { ...clock });
    if (!this.s.result) this.decide(true, how);
    this.set({ phase: 'done', said, mark: { square: frame.last![1], ok: true }, hint: 0, hintUci: null, again: this.s.retry || this.s.result === 'failed' });
  }

  private decide(ok: boolean, how: Answer['how'], extra?: string): void {
    if (this.s.result || !this.s.task) return;
    const clock = this.clock(false);
    this.set({ result: ok ? 'solved' : 'failed' });
    this.d.report(this.s.task, { ok, how, moves: extra ? [...this.moves, extra] : [...this.moves], timeMs: Math.round(clock.thought) });
  }

  private async offLine(uci: string, fen: string, frame: Frame, want: string | null): Promise<void> {
    const run = this.run, task = this.s.task!, at = this.s.frames.length - 1;

    const blind = !!task.atEnd;
    this.set(blind ? { phase: 'reply', hint: 0, hintUci: null, said: { title: `${frame.san}` }, ...this.clock(false) }
      : { phase: 'checking', side: { at, frames: [frame] }, view: at + 1, hint: 0, hintUci: null, mark: null, said: { title: `Checking ${frame.san}` }, ...this.clock(false) });
    if (task.lineOnly) { this.wrong(uci, fen, frame, null); return; }
    const strict = !!want && !task.own && !this.d.acceptGood();
    if (strict && !task.atEnd) this.decide(false, 'wrong', uci);
    let j: Judgement | null = null;
    for (let k = 0; ; k++) {
      try { j = await this.d.judge({ fen, uci, puzzleId: task.puzzleId }); break; } catch {
        if (run !== this.run) return;
        if (k >= JUDGE_AGAIN_MS.length) break;
        await new Promise<void>((go) => { this.later(go, JUDGE_AGAIN_MS[k]); });
      }
      if (run !== this.run) return;
    }
    if (run !== this.run) return;
    if (j?.bestUci) this.best = j.bestUci;
    if (blind && j && (strict || (!j.unavailable && !j.equivalent && j.verdict !== 'playable'))) {
      const m = j.verdict === 'wrong' && j.reply?.[0] ? played(frame.fen, j.reply[0]) : null;
      this.fault = { frames: this.s.frames, side: [frame, ...(m ? [{ fen: m.fen, san: m.san, last: m.last }] : [])], said: wrongSaid(fen, frame.san!, j), extra: uci, more: Math.ceil(task.line.length / 2) - this.idx / 2 };
      void this.keepGoing(uci, fen, frame, j);
      return;
    }
    if (strict) { this.wrong(uci, fen, frame, j); return; }
    if (j && !j.unavailable) {
      if (task.own && want && (j.equivalent || j.verdict === 'playable')) { this.other(fen, frame, j, [want, ...task.own.also]); return; }
      if (j.equivalent) { this.accept(uci, frame, 'judge', equalSaid(fen, frame.san!, j, want)); return; }
      if (j.verdict === 'playable' && task.goodIsRight) { this.accept(uci, frame, 'judge', { tone: 'right', title: `${frame.san} is good too`, body: this.better(fen, j.bestUci) }); return; }
      if (j.verdict === 'playable') { this.giveBack(playableSaid(frame.san!, j)); return; }
      this.wrong(uci, fen, frame, j);
      return;
    }

    if (j?.unavailable && task.lineIsAll && want) { this.wrong(uci, fen, frame, null); return; }
    this.giveBack({ title: `${frame.san} could not be checked`, body: 'Nothing is marked. Play it again or try another move.' });
  }

  private other(fen: string, frame: Frame, j: Judgement, line: string[]): void {
    const at = this.s.frames.length - 1, mine = line.map((u) => played(fen, u)).filter((m) => !!m), first = mine[0], names = mine.map((m) => m.san).join(' or ');
    this.set({
      phase: 'done', result: this.s.result ?? 'other', frames: first ? [...this.s.frames, { fen: first.fen, san: first.san, last: first.last }] : this.s.frames, side: { at, frames: [frame] }, view: at + 1, mark: null,
      said: { title: `${frame.san} is ${j.equivalent ? 'good' : 'playable'}, but your line is ${names}`, body: this.s.retry ? undefined : 'It costs nothing. This position comes back.' },
    });
  }

  private ending(): EndgameState { const p = this.s.task!.play!; return { start: this.s.task!.fen, moves: [...this.moves], goal: p.goal, mate: this.mate, spar: p.spar }; }

  private async playOut(uci: string | null, frame: Frame | null): Promise<void> {
    const run = this.run, at = this.s.frames.length - 1, q = { ...this.ending(), ...(uci && { uci }) };
    this.set({ phase: 'checking', side: frame ? { at, frames: [frame] } : null, view: frame ? at + 1 : at, hint: 0, hintUci: null, mark: null, said: null, more: null, ...this.clock(false) });
    this.later(() => { if (this.s.phase === 'checking') this.set({ said: { title: frame ? `Checking ${frame.san}` : 'Your opponent thinks' } }); }, 700);
    let a: PlayAnswer | null = null;
    for (let k = 0; !a; k++) {
      try { a = await this.d.play!(q); } catch {
        if (run !== this.run) return;
        if (k >= JUDGE_AGAIN_MS.length) break;
        await new Promise<void>((go) => { this.later(go, JUDGE_AGAIN_MS[k]); });
      }
      if (run !== this.run) return;
    }
    if (!a) {
      if (frame) this.giveBack({ title: `${frame.san} could not be checked`, body: 'Nothing is marked. Play it again or try another move.' });
      else this.set({ phase: 'done', more: 'mate', said: { title: 'The other side could not move', body: 'The Mac does not answer. Try again in a moment.' } });
      return;
    }
    const from = frame ?? this.tip(), r = a.ok && a.reply ? played(from.fen, a.reply) : null;
    if (!a.ok && a.slip) { this.slipped(uci, from, a.slip); return; }
    if (uci) this.moves.push(uci);
    if (frame) this.push(frame, { phase: 'reply' });
    if (!r) { this.over(a); return; }
    this.later(() => {
      this.moves.push(a.reply!);
      this.idx = this.moves.length;
      const next: Frame = { fen: r.fen, san: r.san, last: r.last };
      if (a.end) { this.push(next); this.over(a); return; }
      this.push(next, { phase: 'solving', said: a.note ? { tone: 'right', title: a.note } : { title: `${r.san}. Your move` }, ...this.clock(true) });
    }, this.d.pace?.reply ?? REPLY_MS);
  }
  private slipped(uci: string | null, from: Frame, slip: NonNullable<PlayAnswer['slip']>): void {
    this.decide(false, 'wrong', uci ?? undefined);
    const said: Said = { tone: 'wrong', title: slip.title, body: slip.body }, m = slip.reply ? played(from.fen, slip.reply) : null;
    this.set({ mark: from.last ? { square: from.last[1], ok: false } : null, said: { tone: 'wrong', title: slip.title }, phase: m ? 'checking' : 'replied' });
    if (!m) { this.set({ said }); return; }
    this.later(() => {
      const side = this.s.side;
      if (side) this.set({ phase: 'replied', side: { at: side.at, frames: [...side.frames, { fen: m.fen, san: m.san, last: m.last }] }, view: side.at + side.frames.length + 1, mark: null, said });
    }, PUNISH_MS);
  }
  private over(a: PlayAnswer): void {
    const e = a.end!, clock = this.clock(false);

    if (e.goOn && !this.mate && this.d.matesToo?.()) { this.set({ ...clock }); this.goOn(); return; }
    this.set({ ...clock });
    if (!this.s.result) this.decide(true, 'end');
    const at = this.tip().last?.[1];
    this.set({ phase: 'done', said: { tone: 'right', title: e.title, body: e.body }, mark: at && this.s.color === (this.tip().fen.split(' ')[1] === 'b' ? 'white' : 'black') ? { square: at, ok: true } : null, hint: 0, hintUci: null, again: this.s.retry || this.s.result === 'failed', more: e.how === 'setup' ? 'setup' : e.goOn && !this.mate ? 'mate' : null });
  }

  goOn(next?: { goal: EndgameGoal; rule?: string | null }): void {
    const task = this.s.task, tip = this.tip();
    if (!task?.play || (this.s.phase === 'done' && !this.s.more)) return;
    this.newRun();
    if (next) { this.ruled = false; this.set({ task: { ...task, play: { ...task.play, ...next, named: true } } }); } else this.mate = true;
    this.idx = this.moves.length;
    this.set({ side: null, view: this.s.frames.length - 1, more: null });
    if (this.s.color === (tip.fen.split(' ')[1] === 'b' ? 'black' : 'white')) { this.set({ phase: 'solving', said: { title: 'Your move' }, mark: null, ...this.clock(true) }); return; }
    void this.playOut(null, null);
  }

  helped(): void { if (this.s.phase === 'solving' && !this.s.result) this.decide(false, 'hint'); }

  private better(fen: string, uci: string | null | undefined): string | undefined { const m = uci ? played(fen, uci) : null; return m ? `The engine likes ${m.san} a little more.` : undefined; }

  private giveBack(said: Said): void {
    this.set({ said });
    this.later(() => { this.set({ phase: 'solving', side: null, view: this.s.frames.length - 1, ...this.clock(true) }); }, BACK_MS);
  }
  private wrong(uci: string, fen: string, frame: Frame, j: Judgement | null): void {
    this.decide(false, 'wrong', uci);
    if (!this.s.side) this.set({ side: { at: this.s.frames.length - 1, frames: [frame] }, view: this.s.frames.length });
    const mark = { square: frame.last![1], ok: false };
    if (!this.d.showWhy()) {
      const said: Said = { tone: 'wrong', title: `Not ${frame.san}` };
      this.set({ mark, said });
      this.later(() => { this.tryAgain(); this.set({ said }); }, BACK_MS);
      return;
    }
    const said = wrongSaid(fen, frame.san!, j), reply = j?.verdict === 'wrong' ? j.reply?.[0] : undefined, m = reply ? played(frame.fen, reply) : null;
    this.set({ mark, said: { tone: 'wrong', title: said.title }, phase: m ? 'checking' : 'replied' });
    if (!m) { this.set({ said }); return; }
    this.later(() => {
      const side = this.s.side!;
      this.set({ phase: 'replied', side: { at: side.at, frames: [...side.frames, { fen: m.fen, san: m.san, last: m.last }] }, view: side.at + 2, mark: null, said });
    }, PUNISH_MS);
  }

  tryAgain(start = false): void {
    const s = this.s;
    if (!s.task || s.phase === 'empty' || s.phase === 'setup' || (!s.result && s.phase !== 'done')) return;
    this.newRun();
    this.fault = null;
    if (s.phase === 'done' || start) { this.idx = 0; this.mate = !!s.task.play?.mate; }

    const frames = s.frames.slice(0, this.base() + this.idx + 1);
    this.moves = this.moves.slice(0, s.task.play ? this.idx : this.idx / 2);
    this.set({ phase: 'solving', retry: true, again: false, showing: false, frames, side: null, view: frames.length - 1, said: null, mark: null, hint: 0, hintUci: null, more: null, since: this.d.now(), thought: 0 });
  }

  async hint(): Promise<void> {
    const s = this.s;
    if (s.phase !== 'solving' || s.hint >= 2) return;
    if (this.fault) { this.finish(); return; }
    const p = s.task!.play;
    if (p?.rule && !this.ruled) {
      this.ruled = true;
      if (!p.named) this.decide(false, 'hint');
      this.set({ view: s.frames.length - 1, side: null, said: { title: 'How it is done', body: p.rule } });
      return;
    }
    this.decide(false, 'hint');
    this.set({ hint: (s.hint + 1) as 1 | 2, view: s.frames.length - 1 });
    const uci = await this.answer();
    if (uci && this.s.phase === 'solving' && this.s.hint > 0) this.set({ hintUci: uci });
  }

  private async answer(): Promise<string | null> {
    const run = this.run, want = this.s.task!.line[this.idx];
    if (want) return want;
    if (this.s.task!.play) {
      const [m] = await (this.d.line?.({ ...this.ending(), cap: 1 }) ?? Promise.resolve([])).catch(() => []);
      return run === this.run ? m ?? null : null;
    }
    if (this.best && this.idx === 0) return this.best;
    const fen = this.tip().fen;
    const any = legal(fen);
    if (!any) return null;
    const j = await this.d.judge({ fen, uci: any }).catch(() => null);
    if (run !== this.run) return null;
    this.best = j?.bestUci ?? null;
    return this.best;
  }

  async show(): Promise<void> {
    const s = this.s;
    if (!s.task || (s.phase !== 'solving' && s.phase !== 'replied' && s.phase !== 'guess')) return;
    this.decide(false, 'shown');
    this.newRun();
    if (this.fault) { this.set({ frames: this.fault.frames }); this.fault = null; }
    const run = this.run;
    this.set({ phase: 'reply', showing: true, side: null, view: this.s.frames.length - 1, mark: null, hint: 0, hintUci: null, said: { title: 'This is how it goes' }, ...this.clock(false) });
    if (s.task.play) { await this.showEnding(run); return; }
    const rest = s.task.line.slice(this.idx + (s.phase === 'guess' ? 1 : 0));
    if (!rest.length) {
      const best = await this.answer();
      if (run !== this.run) return;
      if (best) rest.push(best);
    }
    const names: string[] = [];
    const step = () => {
      const u = rest.shift(), m = u ? played(this.tip().fen, u) : null;
      if (!m) {
        this.set({ phase: 'done', said: names.length ? { title: `The answer is ${names[0]}` } : { title: 'The answer could not be loaded', body: 'The engine does not answer. Try again in a moment.' } });
        return;
      }
      names.push(m.san);
      this.push({ fen: m.fen, san: m.san, last: m.last });
      this.later(step, REPLY_MS);
    };
    this.later(step, 200);
  }

  private async showEnding(run: number): Promise<void> {
    const at = this.s.frames.length - 1, hold = this.s.task!.play!.goal === 'H';
    let line: string[] = [];
    for (let k = 0; !line.length; k++) {
      try { line = await (this.d.line?.({ ...this.ending(), cap: hold ? HOLD_SHOWN : 80 }) ?? Promise.resolve([])); } catch {  }
      if (run !== this.run) return;
      if (k >= JUDGE_AGAIN_MS.length) break;
      if (!line.length) { await new Promise<void>((go) => { this.later(go, JUDGE_AGAIN_MS[k]); }); if (run !== this.run) return; }
    }
    const frames: Frame[] = [];
    for (const u of line) { const m = played((frames[frames.length - 1] ?? this.tip()).fen, u); if (!m) break; frames.push({ fen: m.fen, san: m.san, last: m.last }); }
    if (!frames.length) { this.set({ phase: 'done', said: { title: 'The answer could not be loaded', body: 'The Mac does not answer. Try again in a moment.' } }); return; }
    this.set({ phase: 'done', frames: [...this.s.frames, ...frames], said: { title: `The move is ${frames[0].san}`, body: frames.length > 1 ? 'The arrows step through the rest.' : undefined } });
    for (let i = 1; i <= Math.min(6, frames.length); i++) this.later(() => { if (this.s.view === at + i - 1) this.go(at + i); }, 200 + (i - 1) * PUNISH_MS);
  }
}

const HOLD_SHOWN = 6;

const legal = (fen: string): string | null => { try { return new Chess(fen).moves({ verbose: true })[0]?.lan ?? null; } catch { return null; } };
const choices = (fen: string): number => { try { return new Chess(fen).moves().length; } catch { return 0; } };
