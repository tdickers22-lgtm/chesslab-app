import { Chess } from 'chess.js';
import type { WebSocket } from 'ws';
import { db, getMeta, setMeta } from '../db/index';
import { Engine } from '../engine/uci';
import { analyzeGame } from '../analysis/analyzer';
import { runAnalysis } from '../analysis/inflight';
import { dueThemes, sampleTargetTheme, absorbNewMistakes, addCard } from '../model/index';
import { uciToMove } from '../analysis/motifs';
import { endgameTheme } from '../analysis/phase';
import { bookMove, clearForcedOpening, consumeSparOpening, forcedBookMove, forcedLines, setForcedOpening } from './book';
import { BOT, openingOf } from './names';
import { dropSpar, replay, savedSpar, saveSpar } from './open';
import { steerCandidates, type Candidate } from './steering';
import { moveCost, type MoveCost } from '../../shared/score';
import type { Color, GameResult } from '../../shared/types';
import { playerName } from '../../shared/identity';
import type { SparFrom, SparStart } from '../../shared/spar';
import { sparEnding } from '../endgames/decks';

const ELO_MIN = 800, ELO_MAX = 3000;
const BOOK_PLIES = 8;
const MULTIPV = 8;
const MAX_DEBRIEF = 6;

export const TIME_CONTROLS: Record<string, { base: number; inc: number; label: string }> = {
  '5+3': { base: 300_000, inc: 3_000, label: '5 + 3 blitz' },
  '10+0': { base: 600_000, inc: 0, label: '10 min' },
  '15+10': { base: 900_000, inc: 10_000, label: '15 + 10' },
};
export const DEFAULT_TC = '10+0';

const STEERABLE = new Set([
  'fork', 'pin', 'skewer', 'discoveredAttack', 'hangingPiece', 'sacrifice',
  'promotion', 'mate', 'mateIn1', 'mateIn2', 'mateIn3', 'backRankMate',
  'endgame', 'rookEndgame', 'queenEndgame', 'queenRookEndgame', 'pawnEndgame', 'bishopEndgame', 'knightEndgame',
]);

const clampElo = (x: number) => Math.min(ELO_MAX, Math.max(ELO_MIN, x));

let current: CoachSession | null = null;

const LIVE_SPARS = new Set<CoachSession>();

export function isSparLive(): boolean {
  for (const s of LIVE_SPARS) if (s.hasLiveEngine()) return true;
  return false;
}

function eloKey(tc: string): string { return tc === DEFAULT_TC ? 'coach_elo' : `coach_elo_${tc}`; }

export function currentCoachElo(tc: string = DEFAULT_TC): number {
  const v = getMeta(eloKey(tc));
  if (v !== null && Number.isFinite(Number(v))) return clampElo(Number(v));

  const g = getMeta('coach_elo');
  if (g !== null && Number.isFinite(Number(g))) return clampElo(Number(g));
  const rapid = db.prepare("SELECT user_rating FROM rated_games WHERE time_class='rapid' ORDER BY end_time DESC LIMIT 1").get() as { user_rating: number } | undefined;
  const elo = clampElo(rapid?.user_rating ?? 1500);
  setMeta('coach_elo', String(elo));
  return elo;
}

export function coachElos(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const tc of Object.keys(TIME_CONTROLS)) out[tc] = Math.round(currentCoachElo(tc));
  return out;
}

export function coachRecord() {
  const row = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(result='win'),0) w, COALESCE(SUM(result='draw'),0) d, COALESCE(SUM(result='loss'),0) l
    FROM coach_games WHERE result IN ('win','draw','loss')`).get() as { n: number; w: number; d: number; l: number };
  return row;
}

function pickUserColor(): Color {
  const row = db.prepare(`SELECT COALESCE(SUM(color='white'),0) w, COALESCE(SUM(color='black'),0) b
    FROM coach_games WHERE result IN ('win','draw','loss')`).get() as { w: number; b: number };
  if (row.w < row.b) return 'white';
  if (row.b < row.w) return 'black';
  return Math.random() < 0.5 ? 'white' : 'black';
}

function pickTargetThemes(): string[] {
  const targets: string[] = [];
  const seen = new Set<string>();
  for (const raw of dueThemes()) {
    const t = raw.replace(/^allowed:/, '');
    if (STEERABLE.has(t) && !seen.has(t)) { targets.push(t); seen.add(t); }
    if (targets.length >= 2) break;
  }
  let guard = 0;
  while (targets.length < 3 && guard++ < 15) {
    const raw = sampleTargetTheme([...seen]);
    if (!raw) break;
    const t = raw.replace(/^allowed:/, '');
    seen.add(raw); seen.add(t);
    if (STEERABLE.has(t) && !targets.includes(t)) targets.push(t);
  }
  if (targets.length === 0) targets.push('hangingPiece', 'fork');
  return targets.slice(0, 3);
}

function evalToCp(ev: { cp: number | null; mate: number | null }): number {
  if (ev.mate !== null) return ev.mate > 0 ? 10000 - Math.abs(ev.mate) : -10000 + Math.abs(ev.mate);
  return ev.cp ?? 0;
}

function candidateCp(ev: { cp: number | null; mate: number | null }, mateBlind: boolean): number {
  if (mateBlind && ev.mate !== null && ev.mate > 0) return 900;
  return evalToCp(ev);
}

const MOTIF_NOUN: Record<string, string> = {
  fork: 'a fork', pin: 'a pin', skewer: 'a skewer', discoveredAttack: 'a discovered attack',
  hangingPiece: 'a hanging piece', trappedPiece: 'a trapped piece', sacrifice: 'a winning sacrifice',
  promotion: 'a promotion', mate: 'a forced mate', mateIn1: 'a mate in one',
  mateIn2: 'a forced mate', mateIn3: 'a forced mate', backRankMate: 'a back-rank mate',
};
const EG_NAME: Record<string, string> = {
  rookEndgame: 'rook endgame', queenEndgame: 'queen endgame', queenRookEndgame: 'queen-and-rook endgame',
  pawnEndgame: 'pawn endgame', bishopEndgame: 'bishop endgame', knightEndgame: 'knight endgame', endgame: 'endgame',
};

function uciToSan(fen: string, uci: string): string {
  try { const c = new Chess(fen); return c.move(uciToMove(uci)).san; } catch { return uci; }
}

export function costPhrase(c: MoveCost): string {
  switch (c.kind) {
    case 'allowedMate': return 'allowed a forced mate';
    case 'missedMate': return 'let a forced mate slip';
    case 'lostTbWin': return 'gave away a won ending';
    case 'pawns': return `cost about ${c.pawns.toFixed(1)} pawns`;
  }
}

export function debriefLine(your: string, best: string, severity: string, motif: string, cost: MoveCost): string {
  const allowed = motif.startsWith('allowed:');
  const key = motif.replace(/^allowed:/, '');
  const what = costPhrase(cost);
  if (EG_NAME[key]) return `In this ${EG_NAME[key]}, ${your} let the edge slip. ${best} was the way to hold it (it ${what}).`;
  const noun = MOTIF_NOUN[key];
  if (noun && allowed) {
    if (cost.kind === 'allowedMate' && /mate/i.test(key)) return `${your} allowed ${noun}. ${best} kept it safe.`;
    return `${your} allowed ${noun}. ${best} kept it safe (it ${what}).`;
  }
  if (noun) return `You missed ${noun}: ${best} was winning, while ${your} ${what}.`;
  const sev = severity === 'blunder' ? 'a blunder' : severity === 'mistake' ? 'a mistake' : 'an inaccuracy';
  return `${your} was ${sev}; ${best} was clearly stronger (it ${what}).`;
}

interface DebriefEntry {
  ply: number; fen: string; yourMove: string; bestMove: string;
  severity: string; motifs: string[]; oneLine: string;

  cpLoss: number;

  esLoss: number;
  allowedMate: boolean;
  phase: string; onTarget: boolean;
  cardThemes: string[]; bestLine: string[];
}

type SideChar = 'w' | 'b';

export function playable(fen: unknown): Chess | null {
  if (typeof fen !== 'string' || fen.length > 100) return null;
  try { const c = new Chess(fen.trim()); return c.isGameOver() ? null : c; } catch { return null; }
}
const nameText = (x: unknown): string | null => (typeof x === 'string' && x.trim() ? x.trim().replace(/\s+/g, ' ').slice(0, 80) : null);

export class CoachSession {
  private ws: WebSocket;
  private engine: Engine | null = null;
  private chess = new Chess();
  private uciMoves: string[] = [];
  userColor: Color = 'white';
  engineElo = 1500;
  private targetThemes: string[] = [];

  private near = true;
  private from: SparFrom = 'normal';
  private name: string | null = null;
  private startFen: string | null = null;
  private ts = 0;
  gameId = 0;
  private exercised = new Map<string, number>();
  private busy = false;
  finished = false;
  private destroyed = false;

  private tcId = DEFAULT_TC;
  private tc = TIME_CONTROLS[DEFAULT_TC];
  private clock: Record<SideChar, number> = { w: TIME_CONTROLS[DEFAULT_TC].base, b: TIME_CONTROLS[DEFAULT_TC].base };
  private runningSide: SideChar | null = null;
  private turnStartedAt = 0;
  private flagTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(ws: WebSocket) { this.ws = ws; }

  private send(msg: object) {
    if (this.ws.readyState === this.ws.OPEN) this.ws.send(JSON.stringify(msg));
  }
  private sendError(message: string) { this.send({ type: 'error', message }); }

  private get userTurn(): boolean {
    return (this.chess.turn() === 'w') === (this.userColor === 'white');
  }
  private userSide(): SideChar { return this.userColor === 'white' ? 'w' : 'b'; }
  private engineSide(): SideChar { return this.userColor === 'white' ? 'b' : 'w'; }
  private clockMsg() { return { white: Math.max(0, Math.round(this.clock.w)), black: Math.max(0, Math.round(this.clock.b)) }; }

  private startUserClock() {
    this.clearFlag();
    const side = this.userSide();
    this.runningSide = side;
    this.turnStartedAt = Date.now();
    this.flagTimer = setTimeout(() => this.onFlag(side), Math.max(0, this.clock[side]));
  }

  private chargeUserClock(): boolean {
    const side = this.userSide();
    this.clearFlag();
    if (this.runningSide !== side) return false;
    const elapsed = Date.now() - this.turnStartedAt;
    this.runningSide = null;
    this.clock[side] -= elapsed;
    if (this.clock[side] <= 0) { this.clock[side] = 0; return true; }
    this.clock[side] += this.tc.inc;
    return false;
  }

  private clearFlag() { if (this.flagTimer) { clearTimeout(this.flagTimer); this.flagTimer = null; } }

  private onFlag(side: SideChar) {
    this.flagTimer = null;
    if (this.finished || this.destroyed) return;
    this.clock[side] = 0;
    this.runningSide = null;
    this.finishOnFlag(side);
  }

  private hasMatingMaterial(color: SideChar): boolean {
    let minors = 0;
    for (const row of this.chess.board()) {
      for (const sq of row) {
        if (!sq || sq.color !== color || sq.type === 'k') continue;
        if (sq.type === 'p' || sq.type === 'r' || sq.type === 'q') return true;
        if (++minors >= 2) return true;
      }
    }
    return false;
  }

  private finishOnFlag(flagged: SideChar, oppHasMaterial?: boolean) {
    const opp: SideChar = flagged === 'w' ? 'b' : 'w';
    const canMate = oppHasMaterial ?? this.hasMatingMaterial(opp);
    if (!canMate) this.finish('draw', 'timeout vs insufficient material');
    else this.finish(flagged === this.userSide() ? 'loss' : 'win', 'timeout');
  }

  private engineBudget(): number {
    const side = this.engineSide();
    const rem = this.clock[side];
    const hardCap = Math.min(6000, Math.max(500, Math.round(this.tc.base / 150)));
    let b = rem / 45 + this.tc.inc * 0.7;
    b = Math.min(b, hardCap, rem * 0.25);
    b = Math.max(120, Math.round(b));
    if (b > rem - 120) b = Math.max(60, Math.round(rem * 0.5));
    return b;
  }

  private advanceTurn() {
    if (this.finished || this.destroyed) return;
    if (this.userTurn) this.startUserClock();
    else void this.engineTurn();
  }

  async start(how: SparStart = {}) {
    const ending = how.from === 'endgame' ? sparEnding(String(how.family ?? 'mixed')) : null, board = how.from === 'board' ? playable(how.fen) : null;
    if ((how.from === 'endgame' && !ending) || (how.from === 'board' && !board)) {
      this.finished = true;
      return this.sendError(how.from === 'board' ? 'That position cannot be played.' : 'There is no position of that kind here.');
    }
    this.takeOver();
    this.tcId = how.tc && Object.hasOwn(TIME_CONTROLS, how.tc) ? how.tc : DEFAULT_TC;
    this.tc = TIME_CONTROLS[this.tcId];
    this.clock = { w: this.tc.base, b: this.tc.base };
    const asked = how.color === 'white' || how.color === 'black' ? how.color : null;
    this.from = 'normal';
    clearForcedOpening();

    if (ending) {
      this.from = 'endgame'; this.startFen = ending.fen; this.userColor = ending.side; this.name = ending.label;
    } else if (board) {
      this.from = 'board'; this.startFen = board.fen(); this.userColor = asked ?? (board.turn() === 'w' ? 'white' : 'black');
      this.name = nameText(how.name);
    } else if (how.from === 'opening' && Array.isArray(how.path) && how.path.length <= 40 && how.path.every((m) => typeof m === 'string' && m.length < 12)) {
      this.from = 'opening'; this.userColor = asked ?? pickUserColor(); this.name = nameText(how.name);
      setForcedOpening(this.userColor === 'white' ? 'black' : 'white', [how.path], 'opening');
    } else {
      const spar = consumeSparOpening();
      this.userColor = spar ? spar.userColor : asked ?? pickUserColor();
    }
    this.chess = this.startFen ? new Chess(this.startFen) : new Chess();

    this.near = typeof how.level !== 'number' || !Number.isFinite(how.level);
    this.engineElo = this.near ? currentCoachElo(this.tcId) : clampElo(how.level as number);

    this.targetThemes = this.startFen ? [] : pickTargetThemes();
    this.ts = Date.now();
    const info = db.prepare(`INSERT INTO coach_games (ts, color, result, pgn, moves, target_themes, engine_elo, analyzed)
      VALUES (?, ?, 'abandoned', '', '', ?, ?, 0)`)
      .run(this.ts, this.userColor, JSON.stringify(this.targetThemes), Math.round(this.engineElo));
    this.gameId = Number(info.lastInsertRowid);
    this.save();

    await this.ensureEngine();
    if (this.destroyed) return;
    this.sendStarted();
    this.advanceTurn();
  }

  async resume(): Promise<boolean> {
    this.takeOver();
    const s = savedSpar();
    if (!s) { this.send({ type: 'noGame' }); return false; }
    try { this.chess = replay(s); } catch { dropSpar(); this.send({ type: 'noGame' }); return false; }
    this.tcId = Object.hasOwn(TIME_CONTROLS, s.tc) ? s.tc : DEFAULT_TC;
    this.tc = TIME_CONTROLS[this.tcId];

    this.clock = { w: Math.max(1000, s.clock.w), b: Math.max(1000, s.clock.b) };
    this.gameId = s.gameId; this.ts = s.ts; this.userColor = s.color; this.engineElo = clampElo(s.engineElo);
    this.near = s.near; this.from = s.from; this.name = s.name; this.startFen = s.start;
    this.uciMoves = [...s.moves]; this.targetThemes = s.themes ?? []; this.exercised = new Map(Object.entries(s.exercised ?? {}));
    clearForcedOpening();
    if (s.lines?.length) setForcedOpening(this.userColor === 'white' ? 'black' : 'white', s.lines, 'opening');
    await this.ensureEngine();
    if (this.destroyed) return true;
    this.sendStarted();
    if (!this.checkNaturalEnd()) this.advanceTurn();
    return true;
  }

  private takeOver() {
    if (current && current !== this && !current.finished) { current.send({ type: 'elsewhere' }); current.destroy(); }
    current = this;
  }

  private sendStarted() {
    this.send({
      type: 'started', color: this.userColor, engineElo: Math.round(this.engineElo), gameId: this.gameId,
      tc: this.tcId, timeControl: { base: this.tc.base, inc: this.tc.inc, label: this.tc.label }, near: this.near, name: this.name,
      start: this.startFen, fen: this.chess.fen(), moves: this.chess.history(), last: this.uciMoves.at(-1) ?? null,
      clock: this.clockMsg(),
    });
  }

  private save() {
    if (this.finished || !this.gameId) return;
    saveSpar({
      gameId: this.gameId, ts: this.ts, tc: this.tcId, color: this.userColor, engineElo: this.engineElo, near: this.near, from: this.from, name: this.name,
      start: this.startFen, moves: this.uciMoves, clock: { ...this.clock }, themes: this.targetThemes, exercised: Object.fromEntries(this.exercised), lines: forcedLines(),
    });
  }

  async userMove(uci: string) {
    if (this.finished) return this.sendError('game is over, start a new one');
    if (this.busy) return this.sendError('the coach is still thinking');
    if (!this.userTurn) return this.sendError('not your turn');

    const coachHadMaterial = this.hasMatingMaterial(this.engineSide());

    try { this.chess.move(uciToMove(uci)); }
    catch { return this.sendError(`illegal move: ${uci}`); }

    const flagged = this.chargeUserClock();
    this.uciMoves.push(uci);
    if (flagged) { this.finishOnFlag(this.userSide(), coachHadMaterial); return; }

    this.send({ type: 'state', fen: this.chess.fen(), moves: this.chess.history(), clock: this.clockMsg() });
    if (this.checkNaturalEnd()) return;
    this.save();
    this.advanceTurn();
  }

  resign() {
    if (this.finished) return;
    this.finish('loss', 'resignation');
  }

  async offerDraw() {
    if (this.finished) return;
    if (this.busy || !this.userTurn) return this.sendError('offer a draw on your turn');

    if (!this.startFen && this.uciMoves.length < 20) {
      return this.send({ type: 'state', fen: this.chess.fen(), moves: this.chess.history(), clock: this.clockMsg(), note: 'Stockfish plays on.' });
    }
    this.busy = true;
    try {
      const engine = await this.ensureEngine();
      const [ev] = await engine.evaluate(this.chess.fen(), { depth: 12 });
      if (this.destroyed || this.finished) return;
      const cp = evalToCp(ev);
      if (Math.abs(cp) <= 40) this.finish('draw', 'draw agreed');
      else this.send({ type: 'state', fen: this.chess.fen(), moves: this.chess.history(), clock: this.clockMsg(), note: 'Stockfish plays on.' });
    } catch (err) {

      if (!this.destroyed && !this.finished) {
        console.error('[coach] draw probe failed:', err);
        this.sendError('draw offer failed, please try again');
      }
    } finally { this.busy = false; }
  }

  private async ensureEngine(): Promise<Engine> {
    if (this.destroyed) throw new Error('coach session closed');
    if (!this.engine || this.engine.dead) {
      this.engine?.quit();

      this.engine = new Engine({ Threads: 1, Hash: 128 }, { priority: 'interactive' });
      LIVE_SPARS.add(this);
      await this.engine.ready;
    }
    return this.engine;
  }

  hasLiveEngine(): boolean {

    return !this.destroyed && !!this.engine && !this.engine.dead;
  }

  private releaseEngine() {
    this.engine?.quit();
    this.engine = null;
    LIVE_SPARS.delete(this);
  }

  private async engineTurn() {
    if (this.finished || this.destroyed) return;
    this.busy = true;
    const side = this.engineSide();
    const budget = this.engineBudget();
    try {
      await this.ensureEngine();
      let chosen: { uci: string; san: string; hits: string[]; fromBook?: boolean } | null;
      try {
        chosen = await this.chooseMove(budget);
      } catch (err) {

        if (this.destroyed || this.finished) return;
        console.error('[coach] move search failed, retrying on a fresh engine:', err);
        await this.ensureEngine();
        chosen = await this.chooseMove(budget);
      }
      if (this.destroyed || this.finished || !chosen) return;
      const egBefore = endgameTheme(this.chess.fen());
      for (const theme of chosen.hits) {

        if (theme === egBefore) continue;
        this.exercised.set(theme, (this.exercised.get(theme) ?? 0) + 1);
      }

      const spend = chosen.fromBook ? Math.min(budget, 400) : budget;
      this.clock[side] -= spend;
      const flagged = this.clock[side] <= 0;
      if (flagged) this.clock[side] = 0; else this.clock[side] += this.tc.inc;

      const userHadMaterial = flagged ? this.hasMatingMaterial(this.userSide()) : true;

      this.chess.move(uciToMove(chosen.uci));
      this.uciMoves.push(chosen.uci);
      this.send({ type: 'engineMove', uci: chosen.uci, san: chosen.san, fen: this.chess.fen(), clock: this.clockMsg() });

      if (flagged) { this.finishOnFlag(this.engineSide(), userHadMaterial); return; }
      if (this.checkNaturalEnd()) return;
      this.save();
      this.advanceTurn();
    } catch (err) {
      if (!this.destroyed && !this.finished) {
        console.error('[coach] engine turn failed:', err);

        this.sendError('coach engine failure, ending the game as an unrated draw');
        this.finish('draw', 'coach engine failure', { unrated: true });
      }
    } finally { this.busy = false; }
  }

  private async chooseMove(budget: number): Promise<{ uci: string; san: string; hits: string[]; fromBook?: boolean } | null> {
    const fen = this.chess.fen();
    const history = this.chess.history();

    const forcedSan = forcedBookMove(this.userColor, fen);
    if (forcedSan) {
      try {
        const scratch = new Chess(fen);
        const m = scratch.move(forcedSan);
        return { uci: m.from + m.to + (m.promotion ?? ''), san: m.san, hits: [], fromBook: true };
      } catch {  }
    }

    if (!this.startFen && history.length < BOOK_PLIES && Math.random() < 0.7) {
      const san = bookMove(this.userColor, fen, history.length);
      if (san) {
        try {
          const scratch = new Chess(fen);
          const m = scratch.move(san);
          return { uci: m.from + m.to + (m.promotion ?? ''), san: m.san, hits: [], fromBook: true };
        } catch {  }
      }
    }

    const evals = await this.engine!.evaluate(fen, { movetime: budget, multipv: MULTIPV });
    if (this.destroyed) return null;

    const elo = this.engineElo;
    const TOL = Math.min(650, Math.max(15, (2900 - elo) / 3.5));
    const lambda = Math.max(8, 20 + (2600 - elo) / 8);
    const T = Math.min(1.0, Math.max(0.15, 0.15 + (2200 - elo) / 1500));
    const mateBlind = Math.random() < Math.min(0.85, Math.max(0, (2200 - elo) / 1600));

    const scored = evals
      .filter((e) => e.bestMove)
      .map((e) => ({ uci: e.bestMove, cp: candidateCp(e, mateBlind) }));
    if (!scored.length) return null;
    const bestCp = Math.max(...scored.map((s) => s.cp));

    const inWindow = scored.filter((s) => bestCp - s.cp <= TOL);
    const picked: { uci: string; loss: number; injected?: boolean }[] =
      inWindow.map((s) => ({ uci: s.uci, loss: bestCp - s.cp }));
    if (elo < 1800 && Math.random() < (1800 - elo) / 2500) {
      const injMax = TOL * (1.5 + 1.5 * Math.min(1, (1800 - elo) / 1000));
      const errs = scored.filter((s) => { const loss = bestCp - s.cp; return loss > TOL && loss <= injMax; });
      if (errs.length) {
        const e = errs[Math.floor(Math.random() * errs.length)];
        picked.push({ uci: e.uci, loss: bestCp - e.cp, injected: true });
      }
    }

    const candidates: Candidate[] = [];
    for (const p of picked) {
      try {
        const scratch = new Chess(fen);
        const m = scratch.move(uciToMove(p.uci));
        candidates.push({ uci: p.uci, san: m.san, fenAfter: scratch.fen(), loss: p.loss, injected: p.injected });
      } catch {  }
    }
    if (!candidates.length) return null;

    const steered = budget >= 250
      ? await steerCandidates(this.engine!, fen, candidates, this.targetThemes)
      : candidates.map((c) => ({ ...c, steering: 0, hits: [] as string[] }));
    if (this.destroyed) return null;
    let best = steered[0];
    let bestScore = -Infinity;
    for (const c of steered) {
      const gumbel = -Math.log(-Math.log(Math.max(1e-12, Math.random())));
      const total = c.steering - c.loss / lambda + T * gumbel;
      if (total > bestScore) { bestScore = total; best = c; }
    }
    return { uci: best.uci, san: best.san, hits: best.hits };
  }

  private checkNaturalEnd(): boolean {
    const c = this.chess;
    if (c.isCheckmate()) {
      const winnerIsUser = (c.turn() === 'w') !== (this.userColor === 'white');
      this.finish(winnerIsUser ? 'win' : 'loss', 'checkmate');
      return true;
    }
    if (c.isStalemate()) { this.finish('draw', 'stalemate'); return true; }
    if (c.isThreefoldRepetition()) { this.finish('draw', 'threefold repetition'); return true; }
    if (c.isInsufficientMaterial()) { this.finish('draw', 'insufficient material'); return true; }
    if (c.isDrawByFiftyMoves()) { this.finish('draw', 'fifty-move rule'); return true; }
    return false;
  }

  private finish(result: GameResult, reason: string, opts: { unrated?: boolean } = {}) {
    if (this.finished) return;
    this.finished = true;
    if (current === this) current = null;
    dropSpar();
    this.clearFlag();
    this.runningSide = null;

    const eloBefore = this.engineElo;
    const score = result === 'win' ? 1 : result === 'draw' ? 0.5 : 0;
    const rated = this.near && !this.startFen && !opts.unrated && this.uciMoves.length >= 4;
    const step = 48 * Math.min(1, this.uciMoves.length / 30);
    const eloAfter = rated ? clampElo(eloBefore + step * (score - 0.55)) : eloBefore;
    if (rated) setMeta(eloKey(this.tcId), String(Math.round(eloAfter * 10) / 10));

    const pgn = this.buildPgn(result, reason);
    db.prepare('UPDATE coach_games SET result = ?, pgn = ?, moves = ? WHERE id = ?')
      .run(result, pgn, this.uciMoves.join(' '), this.gameId);

    const debriefPending = this.uciMoves.length >= 2;
    this.send({
      type: 'gameOver',
      result, reason,
      targetThemes: this.targetThemes,
      near: this.near && !this.startFen,
      clock: this.clockMsg(),
      debriefPending,
      summary: {
        exercised: Object.fromEntries(this.exercised),
        plies: this.uciMoves.length,
        engineEloBefore: Math.round(eloBefore),
        engineEloAfter: Math.round(eloAfter),
        eloDelta: Math.round(eloAfter - eloBefore),
        gameRef: `coach-${this.gameId}`,
        tc: this.tcId,
      },
    });

    this.postGame(pgn, result, reason).catch((err) => {
      console.error('[coach] post-game analysis failed:', err);
      this.send({
        type: 'debrief', gameRef: `coach-${this.gameId}`, targetThemes: this.targetThemes,
        themeStats: this.targetThemes.map((t) => ({ theme: t, created: this.exercised.get(t) ?? 0, slipped: 0 })),
        queued: 0, positions: [], note: 'Analysis unavailable for this game.',
      });
    });

    this.releaseEngine();
  }

  private buildPgn(result: GameResult, reason: string): string {
    const resultStr = result === 'draw' ? '1/2-1/2'
      : (result === 'win') === (this.userColor === 'white') ? '1-0' : '0-1';
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const coachName = `${BOT} (${Math.round(this.engineElo)})`;
    const c = this.startFen ? new Chess(this.startFen) : new Chess();
    c.setHeader('Event', 'ChessLab Spar');
    c.setHeader('Site', 'ChessLab');
    c.setHeader('Date', `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`);
    c.setHeader('Round', '-');
    c.setHeader('White', this.userColor === 'white' ? playerName() || 'You' : coachName);
    c.setHeader('Black', this.userColor === 'black' ? playerName() || 'You' : coachName);
    c.setHeader('Result', resultStr);
    c.setHeader('TimeControl', `${this.tc.base / 1000}+${this.tc.inc / 1000}`);
    c.setHeader('Termination', reason);
    for (const san of this.chess.history()) c.move(san);
    return c.pgn();
  }

  private async postGame(pgn: string, result: GameResult, reason: string) {
    if (this.uciMoves.length < 2) return;
    const gid = `coach-${this.gameId}`;
    const rapid = db.prepare("SELECT user_rating FROM rated_games WHERE time_class='rapid' ORDER BY end_time DESC LIMIT 1").get() as { user_rating: number } | undefined;
    const opening = this.startFen ? this.name ?? 'From a position' : await openingOf(this.chess.history()).catch(() => null);

    db.prepare(`INSERT INTO games
      (id, url, end_time, time_class, time_control, color, result, result_detail, user_rating, opp_rating, opp_name, eco, opening_name, ply_count, pgn, analyzed, rated, kind)
      VALUES (?, ?, ?, 'coach', ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 0, 0, 'bot')
      ON CONFLICT(id) DO UPDATE SET end_time=excluded.end_time, result=excluded.result, result_detail=excluded.result_detail,
        opp_rating=excluded.opp_rating, ply_count=excluded.ply_count, pgn=excluded.pgn, analyzed=0`)
      .run(gid, `/games/${gid}`, Math.floor(Date.now() / 1000), `${this.tc.base / 1000}+${this.tc.inc / 1000}`,
        this.userColor, result, reason, rapid?.user_rating ?? 1500, Math.round(this.engineElo), BOT, opening, this.uciMoves.length, pgn);

    await runAnalysis(gid, (ctl) => analyzeGame({ id: gid, pgn, color: this.userColor }, { priority: 'interactive', onProgress: ctl.onProgress, onStage: ctl.onStage }), { urgent: true }).job;
    absorbNewMistakes();
    db.prepare('UPDATE coach_games SET analyzed = 1 WHERE id = ?').run(this.gameId);
    this.sendDebrief(gid);
  }

  private sendDebrief(gid: string) {
    const targetSet = new Set(this.targetThemes);
    const rows = db.prepare(
      `SELECT ply, fen, move_played, best_move, severity, motifs, best_line, eval_before, eval_after, phase
       FROM counted_mistakes WHERE game_id = ? ORDER BY ply`,
    ).all(gid) as any[];
    const { user_rating: rating } = db.prepare('SELECT user_rating FROM games WHERE id = ?').get(gid) as { user_rating: number | null };

    const onTarget: DebriefEntry[] = [];
    const others: DebriefEntry[] = [];
    const slips: Record<string, number> = {};

    for (const r of rows) {
      const motifs = JSON.parse(r.motifs || '[]') as string[];
      const stripped = motifs.map((m) => m.replace(/^allowed:/, ''));
      const hitThemes = [...new Set(stripped.filter((t) => targetSet.has(t)))];
      const entry = this.makeDebriefEntry(r, motifs, hitThemes, rating);
      if (hitThemes.length) {
        for (const t of hitThemes) slips[t] = (slips[t] ?? 0) + 1;
        onTarget.push(entry);
      } else if (r.severity === 'blunder') {
        others.push(entry);
      }
    }

    const positions = [...onTarget, ...others].slice(0, MAX_DEBRIEF);

    for (const p of positions) {
      addCard('mistake', `${gid}:${p.ply}`, p.fen, {
        themes: p.cardThemes, bestLine: p.bestLine, gameId: gid, ply: p.ply, source: 'coach-debrief',
      });
    }

    const themeStats = this.targetThemes.map((t) => ({
      theme: t, created: this.exercised.get(t) ?? 0, slipped: slips[t] ?? 0,
    }));

    this.send({
      type: 'debrief',
      gameRef: gid,
      targetThemes: this.targetThemes,
      themeStats,
      queued: positions.length,
      positions: positions.map((p) => ({
        ply: p.ply, fen: p.fen, yourMove: p.yourMove, bestMove: p.bestMove,
        severity: p.severity, motifs: p.motifs, oneLine: p.oneLine, cpLoss: p.cpLoss,
        esLoss: p.esLoss, allowedMate: p.allowedMate, phase: p.phase, onTarget: p.onTarget,
      })),
    });
  }

  private makeDebriefEntry(r: any, motifs: string[], hitThemes: string[], rating: number | null): DebriefEntry {
    const yourMove = uciToSan(r.fen, r.move_played);
    const bestMove = uciToSan(r.fen, r.best_move);

    const cost = moveCost(r.eval_before ?? 0, r.eval_after ?? 0, rating);

    const primary = motifs.find((m) => hitThemes.includes(m.replace(/^allowed:/, ''))) ?? motifs[0] ?? '';
    const oneLine = debriefLine(yourMove, bestMove, r.severity, primary, cost);
    const clean = [...new Set([...hitThemes, ...motifs.map((m) => m.replace(/^allowed:/, ''))])].slice(0, 3);
    return {
      ply: r.ply, fen: r.fen, yourMove, bestMove, severity: r.severity,
      motifs: clean, oneLine, phase: r.phase,
      cpLoss: Math.round(cost.cp),
      esLoss: Math.round(cost.es * 1000) / 1000,
      allowedMate: cost.kind === 'allowedMate',
      onTarget: hitThemes.length > 0, cardThemes: clean, bestLine: JSON.parse(r.best_line || '[]'),
    };
  }

  destroy() {
    if (this.destroyed) return;
    if (!this.finished && this.gameId) {

      if (this.runningSide) { this.clock[this.runningSide] = Math.max(0, this.clock[this.runningSide] - (Date.now() - this.turnStartedAt)); this.runningSide = null; }
      if (current === this) try { this.save(); } catch {  }
    }
    this.destroyed = true;
    if (current === this) current = null;
    this.clearFlag();
    if (!this.finished && this.gameId) {
      try {
        db.prepare('UPDATE coach_games SET moves = ? WHERE id = ?').run(this.uciMoves.join(' '), this.gameId);
      } catch {  }
    }
    this.releaseEngine();
  }
}
