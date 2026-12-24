import { voices } from '../puzzles/speech';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import type { Move, Square } from 'chess.js';
import { api } from '../../lib/api';
import { forVoice } from '../../../../shared/speech';
import type { Moved } from '../../../../shared/ratings';

export type DrillId = 'coordinates' | 'colors' | 'knightPath' | 'blindfold' | 'ghost';

export interface DrillState {

  level: number;
  best: number;
  plays: number;
  extra: Record<string, number>;
}

export interface VisionState {
  drills: Record<DrillId, DrillState>;
  maxLevel: Record<DrillId, number>;

  moved?: Moved[];
}

export interface ServerPosition {
  id: string;
  fen: string;
  moves: string[];
  themes: string[];
  rating: number;
  pieceCount: number;
}

export interface Result { score?: number; bestKey?: string; level?: number }

export interface DrillProps {
  state: DrillState;
  maxLevel: number;

  report: (success: boolean, o?: Result) => Promise<VisionState | null>;

  moved?: Moved[];
  onBack: () => void;
}

export function fetchPosition(minPieces: number, maxPieces: number): Promise<ServerPosition> {
  return api<ServerPosition>(`/vision/position?minPieces=${minPieces}&maxPieces=${maxPieces}`);
}

export const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
export const SQUARES: string[] = [];
for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) SQUARES.push(FILES[f] + (r + 1));

export const fileOf = (s: string) => s.charCodeAt(0) - 97;
export const rankOf = (s: string) => s.charCodeAt(1) - 49;
export const sqName = (f: number, r: number) => FILES[f] + (r + 1);

export const isDarkSquare = (s: string) => (fileOf(s) + rankOf(s)) % 2 === 0;

export function randomSquare(exclude?: Iterable<string>): string {
  const ban = new Set(exclude || []);
  let s: string;
  do { s = SQUARES[Math.floor(Math.random() * 64)]; } while (ban.has(s));
  return s;
}

const KN = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
export function knightMoves(s: string): string[] {
  const f = fileOf(s), r = rankOf(s);
  const out: string[] = [];
  for (const [df, dr] of KN) {
    const nf = f + df, nr = r + dr;
    if (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) out.push(sqName(nf, nr));
  }
  return out;
}

export function queenRays(qs: string): Set<string> {
  const out = new Set<string>();
  const f0 = fileOf(qs), r0 = rankOf(qs);
  for (const [df, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    let f = f0 + df, r = r0 + dr;
    while (f >= 0 && f < 8 && r >= 0 && r < 8) { out.add(sqName(f, r)); f += df; r += dr; }
  }
  return out;
}

export function knightBfs(start: string, allowed: (sq: string) => boolean) {
  const dist = new Map<string, number>([[start, 0]]);
  const parent = new Map<string, string>();
  const queue = [start];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const nxt of knightMoves(cur)) {
      if (dist.has(nxt) || !allowed(nxt)) continue;
      dist.set(nxt, dist.get(cur)! + 1);
      parent.set(nxt, cur);
      queue.push(nxt);
    }
  }
  return { dist, parent };
}

export function pathTo(target: string, parent: Map<string, string>): string[] {
  const path = [target];
  while (parent.has(path[0])) path.unshift(parent.get(path[0])!);
  return path;
}

export function speechAvailable(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function speak(text: string, rate = 1): Promise<void> {
  if (!speechAvailable()) return new Promise((r) => setTimeout(r, 400));
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(forVoice(text));
    const v = voices()[0];
    if (v) u.voice = v;
    u.rate = rate;
    u.onend = () => resolve();
    u.onerror = () => resolve();
    speechSynthesis.speak(u);

    setTimeout(resolve, 1500 + text.length * 120);
  });
}

export function stopSpeaking() {
  if (speechAvailable()) speechSynthesis.cancel();
}

const PIECE_WORD: Record<string, string> = { K: 'king', Q: 'queen', R: 'rook', B: 'bishop', N: 'knight' };

export function spokenSan(san: string): string {
  let s = san;
  let suffix = '';
  if (s.endsWith('#')) { suffix = ', checkmate'; s = s.slice(0, -1); }
  else if (s.endsWith('+')) { suffix = ', check'; s = s.slice(0, -1); }
  if (s === 'O-O') return 'castles short' + suffix;
  if (s === 'O-O-O') return 'castles long' + suffix;
  let promo = '';
  const pm = s.match(/=([QRBN])$/);
  if (pm) { promo = `, promotes to ${PIECE_WORD[pm[1]]}`; s = s.slice(0, -2); }
  const dest = s.slice(-2);
  const destSpoken = dest;
  let body = s.slice(0, -2);
  const takes = body.includes('x');
  body = body.replace('x', '');
  let head: string;
  if (body && PIECE_WORD[body[0]]) {
    const disamb = body.slice(1);
    head = PIECE_WORD[body[0]] + (disamb ? ` on ${disamb}` : '');
  } else if (body) {
    head = body.split('').join(' ');
  } else {
    head = 'pawn';
  }
  return `${head}${takes ? ' takes ' : ' to '}${destSpoken}${promo}${suffix}`;
}

let audioCtx: AudioContext | null = null;
function ctx(): AudioContext | null {
  try {
    if (!audioCtx) audioCtx = new AudioContext();
    if (audioCtx.state === 'suspended') void audioCtx.resume();
    return audioCtx;
  } catch { return null; }
}

function blip(freq: number, durMs: number, type: OscillatorType, gain = 0.05) {
  const c = ctx();
  if (!c) return;
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  g.gain.setValueAtTime(gain, c.currentTime);
  g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + durMs / 1000);
  osc.connect(g).connect(c.destination);
  osc.start();
  osc.stop(c.currentTime + durMs / 1000);
}

export function playGood() { blip(880, 120, 'sine'); blip(1320, 160, 'sine', 0.03); }
export function playBad() { blip(160, 220, 'square', 0.035); }
export function playLevelUp() { blip(660, 110, 'sine'); setTimeout(() => blip(880, 110, 'sine'), 90); setTimeout(() => blip(1100, 200, 'sine'), 180); }

export function useFlashes(): [Record<string, string>, (sq: string, cls: string, ms?: number) => void] {
  const [marks, setMarks] = useState<Record<string, string>>({});
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const flash = useCallback((sq: string, cls: string, ms = 280) => {
    setMarks((m) => ({ ...m, [sq]: cls }));
    timers.current.push(window.setTimeout(() => {
      setMarks((m) => {
        if (m[sq] !== cls) return m;
        const n = { ...m };
        delete n[sq];
        return n;
      });
    }, ms));
  }, []);
  return [marks, flash];
}

export const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export interface BookLine { name: string; sans: string[] }

export const BOOK: BookLine[] = [
  { name: 'Vienna Gambit, main line', sans: ['e4', 'e5', 'Nc3', 'Nf6', 'f4', 'exf4', 'e5', 'Ng8', 'Nf3', 'd6', 'd4', 'dxe5'] },
  { name: 'Vienna Gambit, 3...d5', sans: ['e4', 'e5', 'Nc3', 'Nf6', 'f4', 'd5', 'fxe5', 'Nxe4', 'Qf3', 'Nxc3', 'bxc3', 'Be7'] },
  { name: 'Caro-Kann, Advance', sans: ['e4', 'c6', 'd4', 'd5', 'e5', 'Bf5', 'Nf3', 'e6', 'Be2', 'c5', 'Be3', 'Nc6'] },
  { name: 'Caro-Kann, Exchange', sans: ['e4', 'c6', 'd4', 'd5', 'exd5', 'cxd5', 'Bd3', 'Nc6', 'c3', 'Nf6', 'Bf4', 'Bg4'] },
  { name: 'London System', sans: ['d4', 'd5', 'Bf4', 'Nf6', 'e3', 'c5', 'c3', 'Nc6', 'Nd2', 'e6', 'Ngf3', 'Bd6'] },
  { name: 'Italian Game', sans: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6', 'd3', 'd6', 'O-O', 'O-O'] },
  { name: "Queen's Gambit Declined", sans: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Be7', 'e3', 'O-O', 'Nf3', 'Nbd7'] },
  { name: 'Scandinavian Defense', sans: ['e4', 'd5', 'exd5', 'Qxd5', 'Nc3', 'Qa5', 'd4', 'Nf6', 'Nf3', 'c6', 'Bc4', 'Bf5'] },
];

const PIECE_VAL: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

function pickPlausible(chess: Chess, last: Move | undefined): Move | null {
  const moves = chess.moves({ verbose: true });
  if (!moves.length) return null;
  let best: Move | null = null;
  let bestScore = -Infinity;
  for (const m of moves) {
    let s = Math.random() * 2.5;
    if (m.captured) s += 3 + PIECE_VAL[m.captured] - PIECE_VAL[m.piece] * 0.25;
    if (m.san.includes('#')) s += 100;
    else if (m.san.includes('+')) s += 1.5;
    if (m.san.startsWith('O-O')) s += 3;
    if (last && m.from === last.to && m.to === last.from) s -= 6;
    const f = fileOf(m.to), r = rankOf(m.to);
    s += 1.4 - (Math.abs(f - 3.5) + Math.abs(r - 3.5)) * 0.2;
    if (m.piece === 'k' && !m.san.startsWith('O-O')) s -= 1.5;
    if (s > bestScore) { bestScore = s; best = m; }
  }
  if (!best) return null;
  return chess.move({ from: best.from, to: best.to, promotion: best.promotion }) as Move;
}

export interface Sequence {
  startFen: string;
  sans: string[];
  moves: Move[];
  final: Chess;
  source: string;
}

export function buildSequenceFromPuzzle(pos: ServerPosition, n: number): Sequence {
  const chess = new Chess(pos.fen);
  const moves: Move[] = [];
  for (const u of pos.moves) {
    if (moves.length >= n) break;
    moves.push(chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: (u[4] as any) || undefined }) as Move);
    if (chess.isGameOver()) break;
  }
  while (moves.length < n && !chess.isGameOver()) {
    const m = pickPlausible(chess, moves[moves.length - 1]);
    if (!m) break;
    moves.push(m);
  }
  return { startFen: pos.fen, sans: moves.map((m) => m.san), moves, final: chess, source: `a real game (lichess puzzle ${pos.id})` };
}

export function buildSequenceFromBook(line: BookLine, n: number): Sequence {
  const chess = new Chess();
  const startFen = chess.fen();
  const moves: Move[] = [];
  for (const san of line.sans.slice(0, n)) moves.push(chess.move(san) as Move);
  return { startFen, sans: moves.map((m) => m.san), moves, final: chess, source: line.name };
}

export type Role = 'pawn' | 'knight' | 'bishop' | 'rook' | 'queen' | 'king';
export interface SBPiece { role: Role; color: 'white' | 'black' }

export const ROLE_OF: Record<string, Role> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

export function piecesOf(chess: Chess): Record<string, SBPiece> {
  const out: Record<string, SBPiece> = {};
  for (const row of chess.board()) {
    for (const cell of row) {
      if (cell) out[cell.square] = { role: ROLE_OF[cell.type], color: cell.color === 'w' ? 'white' : 'black' };
    }
  }
  return out;
}

export type Question =
  | { kind: 'where'; prompt: string; color: 'white' | 'black'; role: Role; answer: string }
  | { kind: 'what'; prompt: string; square: string; answer: SBPiece | null };

export function makeQuestion(seq: Sequence): Question {
  const { moves, final } = seq;
  const counts: Record<string, number> = {};
  const finalPieces = piecesOf(final);
  for (const p of Object.values(finalPieces)) counts[p.color + p.role] = (counts[p.color + p.role] || 0) + 1;

  const movedKeys = new Set<string>();
  for (const m of moves) {
    const color = m.color === 'w' ? 'white' : 'black';
    movedKeys.add(color + ROLE_OF[m.piece]);
    if (m.promotion) movedKeys.add(color + ROLE_OF[m.promotion]);
    if (m.san.startsWith('O-O')) movedKeys.add(color + 'rook');
  }
  const last = moves[moves.length - 1];
  const lastKey = last ? (last.color === 'w' ? 'white' : 'black') + ROLE_OF[last.piece] : '';

  let whereCands = Object.entries(finalPieces)
    .filter(([, p]) => counts[p.color + p.role] === 1 && movedKeys.has(p.color + p.role))
    .map(([square, p]) => ({ square, ...p }));

  const notLast = whereCands.filter((c) => c.color + c.role !== lastKey);
  if (notLast.length) whereCands = notLast;

  const whatCands = new Set<string>();
  for (const m of moves.slice(-Math.max(3, Math.ceil(moves.length * 0.7)))) {
    whatCands.add(m.to);
    whatCands.add(m.from);
  }
  if (last) { whatCands.delete(last.to); if (whatCands.size === 0) whatCands.add(last.to); }

  const preferWhere = whereCands.length > 0 && (Math.random() < 0.6 || whatCands.size === 0);
  if (preferWhere) {
    const c = whereCands[Math.floor(Math.random() * whereCands.length)];
    return { kind: 'where', prompt: `Where is the ${c.color} ${c.role} now?`, color: c.color, role: c.role, answer: c.square };
  }
  const squares = [...whatCands];
  const square = squares[Math.floor(Math.random() * squares.length)];
  return { kind: 'what', prompt: `What stands on ${square} now?`, square, answer: finalPieces[square] ?? null };
}

export function numberedSans(seq: Sequence): string[] {
  const parts = seq.startFen.split(' ');
  let moveNo = Number(parts[5]) || 1;
  let turn = parts[1] === 'b' ? 'b' : 'w';
  const out: string[] = [];
  for (const m of seq.moves) {
    out.push(turn === 'w' ? `${moveNo}. ${m.san}` : out.length ? m.san : `${moveNo}… ${m.san}`);
    if (turn === 'b') moveNo += 1;
    turn = turn === 'w' ? 'b' : 'w';
  }
  return out;
}
