import {
  chatSentences, claimsFor, checkClaim, newSentenceState, CHAT,
  type ClaimContext, type ClaimRow, type Fact, type SentenceReport, type ToolLine,
} from '../../shared/claims';
import { Chess, type Square } from 'chess.js';
import { materialBalance, materialAfterLine } from '../../shared/chess/material';
import { hanging } from '../../shared/chess/see';
import { checkMeaning, checkTopics, citeGroups, clauseSpan, definitionCovers, quotedMisread, type Citation } from '../model/evidenceMeaning';
import type { Claim } from '../../shared/claims';
import type { GateResult, GatedSentence, MetricCite, RenderedSentence, ReviewContext, Trace } from './types';

export interface GateOptions {

  defaultAbout?: { ply?: number; call?: string; fen?: string } | null;

  positionFen?: string | null;
  userColor?: 'w' | 'b';

  earlier?: string[];
}

function linesOf(trace: Trace): ToolLine[] {
  return trace.results.flatMap((r) => r.lines);
}

function factsOf(trace: Trace, ctx: ReviewContext | null): Fact[] {
  const out: Fact[] = trace.results.flatMap((r) => r.facts);
  if (ctx) {
    for (const c of ctx.clocks) out.push({ id: `clk${c.ply}`, type: 'clock', ply: c.ply, side: c.side, seconds: c.seconds, rendered: c.rendered });
    if (ctx.openingName) out.push({ id: 'header', type: 'opening', name: ctx.openingName, eco: ctx.eco ?? undefined, source: 'header' });
  }
  return out;
}

export function buildClaimContext(
  ctx: ReviewContext | null,
  about: { ply?: number; call?: string; fen?: string } | null | undefined,
  trace: Trace,
  opts: GateOptions = {},
): ClaimContext {
  const lines = linesOf(trace);
  const facts = factsOf(trace, ctx);
  let aboutOut: ClaimContext['about'] = null;
  const n = ctx?.plies.length ?? 0;
  if (about?.ply && ctx && about.ply >= 1 && about.ply <= n + 1) {
    const ply = about.ply;
    aboutOut = ply <= n
      ? { fen: ctx.plies[ply - 1].fenBefore, ply, fens: [ctx.plies[ply - 1].fenAfter] }
      : { fen: ctx.plies[n - 1].fenAfter, ply };
  } else if (about?.call) {
    const l = lines.find((x) => x.id === about.call);
    const r = trace.results.find((x) => x.id === about.call);
    const fen = l?.fromFen ?? r?.fen ?? null;
    if (fen) aboutOut = { fen, call: about.call };
  } else if (about?.fen) {
    aboutOut = { fen: about.fen };
  }
  if (!aboutOut && opts.positionFen) aboutOut = { fen: opts.positionFen };
  return {
    userColor: ctx?.userColor ?? opts.userColor ?? 'w',
    ratings: ctx?.ratings ? [ctx.ratings.w, ctx.ratings.b] : undefined,
    gameLine: ctx ? { id: ctx.gameId, san: ctx.plies.map((p) => p.san), startFen: ctx.startFen, white: ctx.white, black: ctx.black } : null,
    about: aboutOut,
    lines,
    facts,
  };
}

const PIECE_WORD = '(queen|rook|bishop|knight|minor piece|piece|pawn)s?';
const QTY_WORD = '(a|an|one|two|three|four|\\d)';
const OWNER_WORD = "(your|his|their|white's|black's|white|black|the opponent's)";
const IMBALANCE_RE = new RegExp(`\\b(?:${OWNER_WORD}\\s+)?(?:${QTY_WORD}\\s+)?${PIECE_WORD}\\s+(?:against|versus|vs\\.?)\\s+(?:${OWNER_WORD}\\s+)?(?:${QTY_WORD}\\s+)?${PIECE_WORD}`, 'gi');
const UNIT_WORD = '(pawn|piece|minor piece|knight|bishop|rook|queen|exchange)';
const STATE_PRE_RE = new RegExp(`\\b(up|down)\\s+(?:a|an|one)\\s+(?:whole|full|clear|extra|healthy|solid)\\s+${UNIT_WORD}\\b`, 'gi');
const STATE_POST_RE = new RegExp(`\\b(?:a|an|one)\\s+(?:whole|full|clear|extra|healthy|solid)\\s+${UNIT_WORD}\\s+(up|down|ahead|behind)\\b`, 'gi');
const EXTRA_RE = new RegExp(`\\b(?:${OWNER_WORD}\\s+)?(?:an?\\s+|the\\s+)?extra\\s+(queen|rook|bishop|knight|minor piece|piece|pawn)\\b`, 'gi');
const OWNER_SQ_RE = new RegExp(`\\b${OWNER_WORD}\\s+([a-h][1-8])\\s+(king|queen|rook|bishop|knight|pawn)\\b`, 'gi');
const DEF_WORD = '(?:without\\s+(?:a\\s+|any\\s+)?(?:defenders?|defence|defense|protection)|undefended|unprotected|unguarded)';
const UNDEF_LEAVES_RE = new RegExp(`\\b(?:leaves?|left|leaving)\\s+(?:the\\s+|your\\s+|his\\s+)?(?:(?:king|queen|rook|bishop|knight|pawn)\\s+on\\s+)?([a-h][1-8])(?:\\s+(?:pawn|knight|bishop|rook|queen))?\\s+${DEF_WORD}`, 'gi');
const UNDEF_STATE_RE = new RegExp(`\\b([a-h][1-8])(?:\\s+(?:pawn|knight|bishop|rook|queen))?\\s+(?:is|was|stays|remains)\\s+(?:left\\s+)?(?:now\\s+)?${DEF_WORD}`, 'gi');
const UNDEF_HAS_RE = new RegExp(`\\b([a-h][1-8])(?:\\s+(?:pawn|knight|bishop|rook|queen))?\\s+(?:now\\s+|then\\s+)?(?:has|had|is\\s+left\\s+with|was\\s+left\\s+with)\\s+no\\s+(?:defenders?|defence|defense|protection|protectors?|guards?)\\b`, 'gi');
const FALLS_RE = new RegExp(`\\b(?:${OWNER_WORD}|[Tt]he)\\s+(?:(queen|rook|bishop|knight|pawn)\\s+on\\s+([a-h][1-8])|([a-h][1-8])\\s+(queen|rook|bishop|knight|pawn))\\s+(?:then\\s+|simply\\s+|just\\s+|soon\\s+)?(?:falls|drops|is\\s+lost|is\\s+won|is\\s+gone|will\\s+fall|would\\s+fall|would\\s+drop|will\\s+drop)\\b`, 'gi');

const FALL_MIN: Record<string, number> = { q: 7, r: 3, b: 2, n: 2, p: 1 };
const NOTHING_RE = /\b(?:nothing|no piece|none)\s+(?:of\s+(yours|his|theirs)\s+)?(?:now\s+|still\s+)?(defends|protects|guards|hits|attacks|covers)\s+([a-h][1-8])\b/gi;

const SAME_LINE_RE = new RegExp(`\\bsame\\s+(diagonal|file|rank|line)\\s+as\\s+(?:${OWNER_WORD}\\s+|the\\s+)?(?:(?:king|queen|rook|bishop|knight|pawn)\\s+(?:on\\s+)?)?([a-h][1-8])(?![A-Za-z0-9])`, 'gi');

const SQUARE_OR_SAN_RE = /(?<![A-Za-z0-9])(?:[KQRBN]?[a-h]?[1-8]?x?)([a-h][1-8])(?:=[QRBN])?[+#]?(?![A-Za-z0-9])/g;
const PIECE_LETTER: Record<string, 'k' | 'q' | 'r' | 'b' | 'n' | 'p'> = { king: 'k', queen: 'q', rook: 'r', bishop: 'b', knight: 'n', pawn: 'p' };
const UNIT_VALUE: Record<string, number> = { pawn: 1, piece: 3, 'minor piece': 3, knight: 3, bishop: 3, rook: 5, queen: 9, exchange: 2 };
const QTY: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4 };

type Side = 'w' | 'b';
const other = (s: Side): Side => (s === 'w' ? 'b' : 'w');

function countPieces(fen: string): Record<Side, Record<string, number>> {
  const out: Record<Side, Record<string, number>> = { w: {}, b: {} };
  for (const ch of fen.split(' ')[0]) {
    if (!/[pnbrqkPNBRQK]/.test(ch)) continue;
    const side: Side = ch === ch.toUpperCase() ? 'w' : 'b';
    const t = ch.toLowerCase();
    out[side][t] = (out[side][t] ?? 0) + 1;
  }
  return out;
}

function countOf(c: Record<string, number>, word: string): number {
  const w = word.toLowerCase().replace(/s$/, '');
  if (w === 'piece' || w === 'minor piece') return (c.n ?? 0) + (c.b ?? 0);
  const t = { queen: 'q', rook: 'r', bishop: 'b', knight: 'n', pawn: 'p' }[w];
  return t ? c[t] ?? 0 : 0;
}

function sideOf(word: string | undefined, text: string, at: number, user: Side): Side | null {
  const w = (word ?? '').toLowerCase();
  if (w === 'your') return user;
  if (w === 'his' || w === 'their' || w === "the opponent's") return other(user);
  if (w.startsWith('white')) return 'w';
  if (w.startsWith('black')) return 'b';
  const before = text.slice(0, at).toLowerCase();
  const m = [...before.matchAll(/\b(you|your|white|black|he|his|they|their|opponent)\b/g)].pop();
  if (!m) return null;
  return m[1] === 'you' || m[1] === 'your' ? user : m[1] === 'white' ? 'w' : m[1] === 'black' ? 'b' : other(user);
}

export function settledBalance(fen: string): number {
  const raw = materialBalance(fen);
  const turn = fen.split(' ')[1] === 'b' ? 'b' : 'w';
  let gain = 0;
  try { for (const h of hanging(fen)) if (h.color !== turn && h.see > gain) gain = h.see; } catch {  }
  return raw + (turn === 'w' ? gain : -gain);
}

const SAN_TOKEN = '(O-O(?:-O)?|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?)[+#]?';
const BEFORE_MOVE_RE = new RegExp(`\\b[Bb]efore\\s+(?:(\\d+)\\s*\\.(\\.\\.)?\\s*)?${SAN_TOKEN}(?![A-Za-z0-9])`, 'g');

function beforeGameMove(text: string, cctx: ClaimContext): string | null {
  const game = cctx.gameLine;
  const m = [...text.matchAll(BEFORE_MOVE_RE)].pop();
  if (!m || !game?.san?.length) return null;
  const want = m[3];
  const strip = (x: string) => x.replace(/[+#!?]+$/, '');
  const startFen = game.startFen || new Chess().fen();
  const startBlack = startFen.split(' ')[1] === 'b';
  const startNo = Number(startFen.split(' ')[5]) || 1;
  const candidates: number[] = [];
  game.san.forEach((san, i) => {
    if (strip(san) !== want) return;
    if (m[1]) {
      const idx = i + (startBlack ? 1 : 0);
      const moveNo = startNo + Math.floor(idx / 2);
      const black = idx % 2 === 1;
      if (moveNo !== Number(m[1]) || (m[2] ? !black : black)) return;
    }
    candidates.push(i);
  });
  if (candidates.length !== 1) return null;
  const about = cctx.about;
  if (about?.ply === candidates[0] + 1) return about.fen;
  try {
    const c = new Chess(startFen);
    for (let i = 0; i < candidates[0]; i++) c.move(game.san[i]);
    return c.fen();
  } catch { return null; }
}

function materialBoards(text: string, at: number, cctx: ClaimContext, st: ReturnType<typeof newSentenceState>): string[] {
  const about = cctx.about;
  if (/\bbefore\s+(?:the|this|that|your|his)\s+move\b/i.test(text.slice(0, at)) && about) return [about.fen];
  const before = beforeGameMove(text.slice(0, at), cctx);
  if (before) return [before];
  const boards: string[] = [];
  if (about) boards.push(about.fen, ...(about.fens ?? []));
  for (const r of st.runs) {
    try {
      const c = new Chess(r.startFen);
      boards.push(c.fen());
      for (const san of r.sans) { c.move(san); boards.push(c.fen()); }
    } catch { boards.push(r.startFen, r.endFen); }
  }
  return boards;
}

export function materialRows(text: string, cctx: ClaimContext, st: ReturnType<typeof newSentenceState>, trusted: Array<[number, number]> = []): ClaimRow[] {
  const rows: ClaimRow[] = [];
  const user = cctx.userColor;
  const inTrusted = (a: number, b: number) => trusted.some(([x, y]) => a >= x && b <= y);
  const push = (raw: string, ok: boolean, reason: string) => rows.push({
    kind: 'material', raw, scope: 'actual', verdict: ok ? 'pass' : 'fail', counted: ok ? 'pass' : 'fail', reason, oracle: 'piece count',
  });

  for (const m of text.matchAll(IMBALANCE_RE)) {
    const at = m.index ?? 0;
    const end = at + m[0].length;
    if (inTrusted(at, end)) continue;

    if (/(?:\band|,)\s*$/i.test(text.slice(Math.max(0, at - 6), at)) || /^\s*(?:and\b|,)/i.test(text.slice(end))) continue;
    const [, ownL, qL, pL, ownR, qR, pR] = m;
    const nL = qL ? QTY[qL.toLowerCase()] ?? Number(qL) : 1;
    const nR = qR ? QTY[qR.toLowerCase()] ?? Number(qR) : 1;
    const named = sideOf(ownL, text, at, user) ?? (ownR ? other(sideOf(ownR, text, at, user) ?? user) : null);
    const sides: Side[] = named ? [named] : ['w', 'b'];
    const boards = materialBoards(text, at, cctx, st);
    if (!boards.length) { push(m[0], false, 'no position to count'); continue; }
    const strict = nL >= 2 || nR >= 2;
    let ok = false;
    for (const b of boards) {
      const c = countPieces(b);
      for (const s of sides) {
        const mine = c[s], theirs = c[other(s)];
        const exists = countOf(mine, pL) >= nL && countOf(theirs, pR) >= nR;
        const imbalance = countOf(mine, pL) - countOf(theirs, pL) >= nL && countOf(theirs, pR) - countOf(mine, pR) >= nR;
        if (strict ? imbalance : exists) ok = true;
      }
    }
    push(m[0], ok, ok ? 'the piece count agrees' : `no position the sentence can mean has ${m[0].toLowerCase()}`);
  }

  const state = (m: RegExpMatchArray, dir: string, unit: string) => {
    const at = m.index ?? 0;
    if (inTrusted(at, at + m[0].length)) return;
    const value = (/^(down|behind)$/i.test(dir) ? -1 : 1) * UNIT_VALUE[unit.toLowerCase()];
    const side = sideOf(undefined, text, at, user);
    const boards = materialBoards(text, at, cctx, st);
    if (!boards.length) { push(m[0], false, 'no position to count'); return; }
    const ok = boards.some((b) => { const bal = settledBalance(b); return side ? (side === 'w' ? bal : -bal) === value : Math.abs(bal) === Math.abs(value); });
    const bal = settledBalance(boards[0]);
    push(m[0], ok, ok ? 'the material count agrees' : `material is ${bal > 0 ? '+' : ''}${bal} for White, not ${Math.abs(value)} points ${value > 0 ? 'up' : 'down'}`);
  };
  for (const m of text.matchAll(STATE_PRE_RE)) state(m, m[1], m[2]);
  for (const m of text.matchAll(STATE_POST_RE)) state(m, m[2], m[1]);

  for (const m of text.matchAll(EXTRA_RE)) {
    const at = m.index ?? 0;
    if (inTrusted(at, at + m[0].length)) continue;
    const side = sideOf(m[1], text, at, user);
    const sides: Side[] = side ? [side] : ['w', 'b'];
    const boards = materialBoards(text, at, cctx, st);
    if (!boards.length) { push(m[0], false, 'no position to count'); continue; }
    const ok = boards.some((b) => { const c = countPieces(b); return sides.some((s) => countOf(c[s], m[2]) > countOf(c[other(s)], m[2])); });
    push(m[0], ok, ok ? 'the piece count agrees' : `no position the sentence can mean has ${m[0].toLowerCase()}`);
  }
  for (const m of text.matchAll(OWNER_SQ_RE)) {
    const at = m.index ?? 0;
    if (inTrusted(at, at + m[0].length)) continue;
    const side = sideOf(m[1], text, at, user);
    const type = PIECE_LETTER[m[3].toLowerCase()];
    const boards = materialBoards(text, at, cctx, st);
    if (!boards.length || !side) continue;
    const ok = boards.some((b) => { try { const p = new Chess(b).get(m[2] as Square); return !!p && p.type === type && p.color === side; } catch { return false; } });
    push(m[0], ok, ok ? 'the piece is there' : `no position the sentence can mean has ${side === 'w' ? "White's" : "Black's"} ${m[3].toLowerCase()} on ${m[2]}`);
  }

  const undefended = (raw: string, at: number, sq: string, of: Side | 'occupant' | 'enemy') => {
    if (inTrusted(at, at + raw.length)) return;
    const boards = materialBoards(text, at, cctx, st);
    if (!boards.length) { push(raw, false, 'no position to look at'); return; }
    let seen = false;
    const ok = boards.some((b) => {
      try {
        const c = new Chess(b);
        const p = c.get(sq as Square);
        const side = of === 'occupant' ? p?.color ?? null : of === 'enemy' ? (p ? other(p.color) : null) : of;
        if (!side) return false;
        seen = true;
        return c.attackers(sq as Square, side).length === 0;
      } catch { return false; }
    });
    push(raw, ok, ok ? `nothing guards ${sq} there` : seen ? `${sq} is guarded in every position the sentence can mean` : `no piece on ${sq} in any position the sentence can mean`);
  };
  for (const m of text.matchAll(UNDEF_LEAVES_RE)) undefended(m[0], m.index ?? 0, m[1], 'occupant');
  for (const m of text.matchAll(UNDEF_STATE_RE)) undefended(m[0], m.index ?? 0, m[1], 'occupant');
  for (const m of text.matchAll(UNDEF_HAS_RE)) undefended(m[0], m.index ?? 0, m[1], 'occupant');
  for (const m of text.matchAll(NOTHING_RE)) {
    const who = m[1]?.toLowerCase();
    const named: Side | null = who === 'yours' ? user : who === 'his' || who === 'theirs' ? other(user) : null;

    undefended(m[0], m.index ?? 0, m[3], named ?? (/defends|protects|guards/i.test(m[2]) ? 'occupant' : 'enemy'));
  }

  for (const m of text.matchAll(FALLS_RE)) {
    const at = m.index ?? 0;
    if (inTrusted(at, at + m[0].length)) continue;
    const type = PIECE_LETTER[(m[2] ?? m[5]).toLowerCase()];
    const sq = (m[3] ?? m[4]) as Square;

    let side: Side | null = m[1] ? sideOf(m[1], text, at, user) : null;
    if (!m[1] && cctx.about) { try { side = new Chess(cctx.about.fen).get(sq)?.color ?? null; } catch { side = null; } }
    if (!side || !type) continue;
    const key = (f: string) => f.split(' ').slice(0, 4).join(' ');
    const starts = new Set([cctx.about?.fen, ...(cctx.about?.fens ?? [])].filter(Boolean).map((f) => key(f as string)));
    const cands: Array<{ fen: string; sans: string[] }> = [
      ...st.runs.map((r) => ({ fen: r.startFen, sans: r.sans })),
      ...cctx.lines.filter((l) => starts.has(key(l.fromFen))).map((l) => ({ fen: l.fromFen, sans: l.sans })),
    ];
    let taken = false;
    const ok = cands.some(({ fen, sans }) => {
      try {
        const c = new Chess(fen);
        let hit = false;
        for (const san of sans) {
          const victim = c.get(sq);
          const mv = c.move(san);
          if (mv.to === sq && mv.captured && victim && victim.type === type && victim.color === side) hit = true;
        }
        if (!hit) return false;
        taken = true;
        const ml = materialAfterLine(fen, sans);
        const lost = (ml.end - ml.base) * (ml.side === side ? -1 : 1);
        return lost >= FALL_MIN[type];
      } catch { return false; }
    });
    push(m[0], ok, ok ? `the ${m[2] ?? m[5]} on ${sq} is lost in a line` : taken ? `the ${(m[2] ?? m[5]).toLowerCase()} on ${sq} is taken but won back: no line leaves that side down by it` : `no line the sentence can mean takes the ${(m[2] ?? m[5]).toLowerCase()} on ${sq}`);
  }

  for (const m of text.matchAll(SAME_LINE_RE)) {
    const at = m.index ?? 0;
    if (inTrusted(at, at + m[0].length)) continue;
    const prior = [...text.slice(0, at).matchAll(SQUARE_OR_SAN_RE)].pop()?.[1];
    const sq = m[3].toLowerCase();
    if (!prior || prior === sq) continue;
    const kind = m[1].toLowerCase();
    const df = Math.abs(prior.charCodeAt(0) - sq.charCodeAt(0));
    const dr = Math.abs(Number(prior[1]) - Number(sq[1]));
    const on = { diagonal: df === dr, file: df === 0, rank: dr === 0 } as Record<string, boolean>;
    const ok = kind === 'line' ? on.diagonal || on.file || on.rank : on[kind];
    const shared = on.diagonal ? 'a diagonal' : on.file ? 'a file' : on.rank ? 'a rank' : 'no line';
    rows.push({
      kind: 'geometry', raw: m[0], scope: 'actual', verdict: ok ? 'pass' : 'fail', counted: ok ? 'pass' : 'fail',
      reason: ok ? `${prior} and ${sq} share ${shared}` : `${prior} and ${sq} share ${shared}, not a ${kind}`, oracle: 'board geometry',
    });
  }
  return rows;
}

type HistoryFact = Extract<Fact, { type: 'history' }>;

export function typedCites(claims: Claim[], inTrusted: (span: [number, number]) => boolean, facts: HistoryFact[]): Citation[] {
  const out: Citation[] = [];
  for (const c of claims) {
    if (c.kind !== 'number' || inTrusted(c.span) || c.detail?.signed) continue;
    const v = Math.abs(Number(c.value));
    if (!Number.isFinite(v)) continue;
    const keys = new Set<string>();
    for (const f of facts) {
      if (!f.key || !f.values) continue;
      const x = f.values.value;
      if (x !== undefined && Number.isInteger(x) && x === v) keys.add(f.key);
    }
    if (keys.size === 1) { out.push({ key: [...keys][0], field: 'value', span: c.span }); continue; }
    const isCount = facts.some((f) => f.values && Object.entries(f.values).some(([k, x]) => (k === 'n' || k === 'games' || k === 'analysed') && x === v));
    if (isCount && Number.isInteger(v)) out.push({ key: null, field: 'games', span: c.span });
  }
  return out;
}

const GAME_REF = /\bhere\b|\bthis\s+(?:game|position|move|ending|endgame|middlegame|opening)\b|\bin\s+this\b|\bthat\s+(?:game|position|move)\b|\b(?:at|on)\s+move\s+\d+|\bright\s+now\b/i;

const EARLIER_FRAME = /\bI\s+(?:\w+\s+)?(?:quoted|said|gave|cited|mentioned|called|wrote|used|showed|reported|claimed|told\s+you)\b|\b(?:my|the)\s+(?:earlier|previous|old|first|original)\b|\bearlier\b|\blast\s+time\b/i;
const VALUE_FIELDS = new Set(['value', 'lo', 'hi']);

export function quotedEarlier(text: string, claim: Claim, earlier: string[]): boolean {
  if (!earlier.length || claim.kind !== 'number') return false;
  const near = text.slice(Math.max(0, claim.span[0] - 30), Math.min(text.length, claim.span[1] + 30));
  if (!EARLIER_FRAME.test(near)) return false;
  const v = Math.abs(Number(claim.value));
  if (!Number.isFinite(v)) return false;
  const pct = /%/.test(String(claim.detail?.unit ?? '')) || /%\s*$/.test(claim.raw);
  const num = String(v).replace('.', '\\.');
  const re = new RegExp(`(?<![\\d.])${num}(?:\\.0+)?(?![\\d]|\\.\\d)${pct ? '\\s*%' : '(?!\\s*%)'}`);
  return earlier.some((a) => re.test(a));
}

export function gateText(text: string, trusted: Array<[number, number]>, cctx: ClaimContext, cites: MetricCite[] = [], opts: { earlier?: string[] } = {}): SentenceReport[] {
  const out: SentenceReport[] = [];
  const hist = cctx.facts.filter((f): f is HistoryFact => f.type === 'history');

  const boardless = !cctx.gameLine && !cctx.about;
  const earlier = opts.earlier ?? [];
  const valueOf = (key: string): number | null => {
    const f = hist.find((x) => x.key === key && x.values && x.values.value !== undefined);
    return f ? f.values!.value : null;
  };
  for (const s of chatSentences(text)) {
    const st = newSentenceState(s.text);
    const local = trusted.map(([a, b]) => [a - s.start, b - s.start] as [number, number]);
    const inTrusted = (span: [number, number]) => local.some(([a, b]) => span[0] >= a && span[1] <= b);
    const rows: ClaimRow[] = [];
    let failed = false;
    let checked = false;
    const claims = claimsFor(s.text, cctx, CHAT);
    const sentCites: Citation[] = [
      ...cites.filter((c) => c.span[0] >= s.start && c.span[1] <= s.end)
        .map((c) => ({ key: c.key, field: c.field, span: [c.span[0] - s.start, c.span[1] - s.start] as [number, number] })),
      ...typedCites(claims, inTrusted, hist),
    ];
    const groups = citeGroups(s.text, sentCites);
    const cover = { text: s.text, userColor: cctx.userColor, boardless, gameRef: st.hasBoardRef || GAME_REF.test(s.text) };
    const citesValue = sentCites.some((x) => x.key && VALUE_FIELDS.has(x.field));

    const quoted: Array<[number, number]> = [];
    for (const c of claims) {
      const base = { kind: c.kind, raw: c.raw, scope: c.scope };
      if (inTrusted(c.span)) {

        if (c.kind === 'move') checkClaim(c, cctx, st);
        rows.push({ ...base, verdict: 'pass', counted: 'pass', reason: 'rendered from a tool result', oracle: 'server' });
        checked = true;
        continue;
      }
      if (CHAT.skip(c, s.text, st.hasBoardRef)) {
        rows.push({ ...base, verdict: 'unknown', counted: 'skipped', reason: `vetoed (${c.scope})`, oracle: 'none' });
        continue;
      }

      if (groups.length && definitionCovers(groups, { kind: c.kind, span: c.span, value: typeof c.value === 'string' ? c.value : Number(c.value), side: c.side ?? null }, cover)) {
        rows.push({ ...base, verdict: 'pass', counted: 'pass', reason: 'part of a cited metric\'s definition', oracle: 'my_history' });
        checked = true;
        continue;
      }

      if (c.kind === 'tendency' && !citesValue) {
        rows.push({ ...base, verdict: 'unknown', counted: 'fail', reason: 'a claim about his habits needs a my_history value cited in the same sentence (a {n:histK.mJ.value} token)', oracle: 'my_history' });
        checked = true;
        failed = true;
        continue;
      }

      if (quotedEarlier(s.text, c, earlier)) {
        const clause = clauseSpan(s.text, c.span);
        const why = quotedMisread(s.text.slice(clause[0], clause[1]));
        rows.push({ ...base, verdict: why ? 'fail' : 'pass', counted: why ? 'fail' : 'pass', reason: why ?? 'a figure quoted from an earlier answer in this conversation', oracle: 'conversation' });
        checked = true;
        if (why) failed = true;
        else quoted.push(clause);
        continue;
      }
      const runsBefore = st.runs.length;
      let r = checkClaim(c, cctx, st);

      if (c.kind === 'move' && r.verdict === 'pass' && st.runs.length > runsBefore) {
        const placed = st.runs[st.runs.length - 1];
        if (!placed.gameMatch && !placed.lineId) r = { verdict: 'fail', reason: `${c.raw} is neither a game move nor part of a tool line`, oracle: 'game record and tool lines' };
      }
      const counted = CHAT.settle(c, r);
      rows.push({ ...base, verdict: r.verdict, counted, reason: r.reason, oracle: r.oracle });
      checked = true;
      if (counted === 'fail') failed = true;
    }
    for (const row of materialRows(s.text, cctx, st, local)) {
      rows.push(row);
      checked = true;
      if (row.counted === 'fail') failed = true;
    }

    if (sentCites.length) {
      for (const v of checkMeaning(s.text, sentCites, valueOf)) {
        rows.push({ kind: 'metric', raw: v.raw, scope: 'actual', verdict: v.ok ? 'pass' : 'fail', counted: v.ok ? 'pass' : 'fail', reason: v.reason, oracle: 'metric definition' });
        checked = true;
        if (!v.ok) failed = true;
      }
    }

    if (hist.length && !cover.gameRef) {

      const rest = quoted.reduce((t, [a, b]) => t.slice(0, a) + ' '.repeat(b - a) + t.slice(b), s.text);
      for (const v of checkTopics(rest, sentCites)) {
        rows.push({ kind: 'metric', raw: v.raw, scope: 'actual', verdict: 'fail', counted: 'fail', reason: v.reason, oracle: 'metric definition' });
        checked = true;
        failed = true;
      }
    }
    out.push({
      text: s.text, start: s.start, end: s.end,
      label: failed ? 'dropped' : checked ? 'checked' : 'general',
      claims: rows,
      reasons: rows.filter((r) => r.counted === 'fail').map((r) => `${r.kind} "${r.raw}": ${r.verdict === 'unknown' ? 'unbacked, ' : ''}${r.reason}`),
    });
  }
  return out;
}

export function gateAnswer(rendered: RenderedSentence[], ctx: ReviewContext | null, trace: Trace, opts: GateOptions = {}): GateResult {
  const sentences: GatedSentence[] = [];
  const reports: SentenceReport[] = [];
  let claimsChecked = 0;
  for (const r of rendered) {
    const about = r.about ?? opts.defaultAbout ?? null;
    if (r.unresolved.length) {
      sentences.push({ text: r.text, about: r.about, label: 'dropped', reasons: r.unresolved.map((t) => `token ${t} does not name a tool result or field from this turn`), claims: 0, lineIds: r.lineIds });
      continue;
    }
    if (/\{(?:eval|n|line):/.test(r.text)) {
      sentences.push({ text: r.text, about: r.about, label: 'dropped', reasons: ['a token was left unfilled'], claims: 0, lineIds: r.lineIds });
      continue;
    }
    const cctx = buildClaimContext(ctx, about, trace, opts);
    const reps = gateText(r.text, r.trusted, cctx, r.cites ?? [], { earlier: opts.earlier });
    reports.push(...reps);
    const counted = reps.reduce((a, s) => a + s.claims.filter((c) => c.counted !== 'skipped').length, 0);
    claimsChecked += counted;
    const dropped = reps.some((s) => s.label === 'dropped');
    const isChecked = reps.some((s) => s.label === 'checked');
    sentences.push({
      text: r.text, about: r.about,
      label: dropped ? 'dropped' : isChecked ? 'checked' : 'general',
      reasons: reps.flatMap((s) => s.reasons),
      claims: counted,
      lineIds: r.lineIds,
    });
  }
  return {
    sentences,
    kept: sentences.filter((s) => s.label !== 'dropped'),
    dropped: sentences.filter((s) => s.label === 'dropped'),
    claimsChecked,
    reports,
  };
}

export function gateSummary(g: GateResult): Record<string, unknown> {
  return {
    passed: g.dropped.length === 0,
    sentences: g.sentences.map((s, i) => ({ index: i, label: s.label, text: s.text, ...(s.reasons.length ? { reasons: s.reasons } : {}) })),
    note: g.dropped.length ? 'Fix each dropped sentence with tool results and tokens, or remove it.' : 'Every sentence passed.',
  };
}
