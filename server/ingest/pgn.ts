import { createHash } from 'crypto';
import { Chess } from 'chess.js';
import type { Statement } from 'better-sqlite3';
import { db } from '../db/index';
import { isMe } from '../../shared/identity';
import type { NewGame } from '../sync/ingest';
import { isBotName, pgnKind, type GameKind } from '../sync/kind';

export interface ParsePgnOptions {
  color?: 'white' | 'black';
  source?: string;
  username?: string;
  kind?: GameKind;
}

export function splitPgnGames(text: string): string[] {
  const norm = text.replace(/\r\n?/g, '\n').trim();
  if (!norm) return [];

  const parts = norm.split(/\n(?=\[Event[ \t])/);
  return parts.map((p) => p.trim()).filter(Boolean);
}

function resultFromTag(tag: string | undefined): string | null {
  switch (tag) {
    case '1-0': return 'white';
    case '0-1': return 'black';
    case '1/2-1/2': return 'draw';
    default: return null;
  }
}

function endTimeFrom(h: (t: string) => string | undefined): number {
  const date = (h('UTCDate') || h('Date') || '').replace(/\?/g, '');
  const time = (h('UTCTime') || h('Time') || '00:00:00').replace(/\?/g, '');
  const m = date.match(/(\d{4})\.(\d{1,2})\.(\d{1,2})/);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const tm = time.match(/(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?/);
    const [hh, mm, ss] = tm ? [Number(tm[1]), Number(tm[2]), Number(tm[3] || 0)] : [0, 0, 0];
    const ms = Date.UTC(y, mo - 1, d, hh, mm, ss);
    if (Number.isFinite(ms)) return Math.floor(ms / 1000);
  }
  return Math.floor(Date.now() / 1000);
}

function timeClassFrom(tc: string | undefined): string {
  if (!tc || tc === '-' || tc === '?') return 'classical';
  if (tc.startsWith('1/') || /day/i.test(tc)) return 'daily';
  const base = Number(tc.split('+')[0]);
  if (!Number.isFinite(base) || base <= 0) return 'classical';
  if (base < 180) return 'bullet';
  if (base < 480) return 'blitz';
  if (base < 1500) return 'rapid';
  return 'classical';
}

let insertStmt: Statement | null = null;

function numOrNull(v: string | undefined): number | null {
  const n = Number(v);
  return Number.isFinite(n) && v ? n : null;
}

export interface PgnParseReport {
  inserted: NewGame[];
  parsed: number;
  duplicates: number;
  skipped: number;
  colorUnknown: number;
}

const idExists = db.prepare('SELECT 1 FROM games WHERE id = ?');
const urlExists = db.prepare("SELECT 1 FROM games WHERE url = ? AND url != ''");

export function parsePgnGames(pgnText: string, opts: ParsePgnOptions = {}): PgnParseReport {
  const source = opts.source || 'pgn';
  const uname = opts.username?.toLowerCase();
  const mine = (name: string | undefined) => (uname ? name?.toLowerCase() === uname : isMe(name));
  const chunks = splitPgnGames(pgnText);
  const report: PgnParseReport = { inserted: [], parsed: 0, duplicates: 0, skipped: 0, colorUnknown: 0 };

  const rows: { ng: NewGame; row: any[] }[] = [];
  for (const chunk of chunks) {
    let chess: Chess;
    try {
      chess = new Chess();
      chess.loadPgn(chunk);
    } catch {
      report.skipped++;
      continue;
    }
    const moves = chess.history();
    if (moves.length < 2) { report.skipped++; continue; }
    report.parsed++;

    const h = (t: string): string | undefined => {
      const v = (chess.header() as Record<string, string | undefined>)[t];
      return v && v !== '?' ? v : undefined;
    };
    const white = h('White');
    const black = h('Black');

    let color: 'white' | 'black';
    if (opts.color) color = opts.color;
    else if (mine(white)) color = 'white';
    else if (mine(black)) color = 'black';

    else if (isBotName(white) !== isBotName(black)) color = isBotName(white) ? 'black' : 'white';
    else { report.colorUnknown++; continue; }

    const winner = resultFromTag(h('Result'));
    let result: string;
    if (winner === 'draw') result = 'draw';
    else if (winner === null) result = 'draw';
    else result = winner === color ? 'win' : 'loss';

    const opp = color === 'white' ? black : white;
    const meElo = color === 'white' ? numOrNull(h('WhiteElo')) : numOrNull(h('BlackElo'));
    const oppElo = color === 'white' ? numOrNull(h('BlackElo')) : numOrNull(h('WhiteElo'));

    const identity = [moves.join(' '), h('UTCDate') ?? h('Date') ?? '', h('UTCTime') ?? h('Time') ?? '', white ?? '', black ?? ''].join('|');
    const id = 'pgn_' + createHash('md5').update(identity).digest('hex').slice(0, 16);

    const legacyId = 'pgn_' + createHash('md5').update(chunk).digest('hex').slice(0, 16);
    if (id !== legacyId && idExists.get(legacyId)) { report.duplicates++; continue; }

    const plies = moves.length;
    const timeClass = timeClassFrom(h('TimeControl'));
    const eco = h('ECO') ?? null;
    const opening = h('Opening') ?? h('ECOUrl')?.split('/openings/')[1]?.replace(/-/g, ' ') ?? null;

    const url = [h('Link'), h('Site')].find((v) => v && /^https?:\/\//.test(v)) ?? null;

    if (url) {
      const lichessId = url.match(/^https?:\/\/lichess\.org\/([A-Za-z0-9]{8})/)?.[1];
      if ((lichessId && idExists.get('li_' + lichessId)) || urlExists.get(url)) {
        report.duplicates++;
        continue;
      }
    }

    const kind = opts.kind ?? pgnKind(h, opp);
    const row = [
      id, url, endTimeFrom(h), timeClass, h('TimeControl') ?? null,
      color, result, h('Termination') ?? result,
      meElo, oppElo, opp ?? null, eco, opening, plies, chunk, source, kind,
    ];
    rows.push({ ng: { id, url: url ?? '', time_class: timeClass, color, result, opening_name: opening, ply_count: plies, pgn: chunk, kind }, row });
  }

  insertStmt ??= db.prepare(`INSERT OR IGNORE INTO games
    (id, url, end_time, time_class, time_control, color, result, result_detail,
     user_rating, opp_rating, opp_name, eco, opening_name, ply_count, pgn, analyzed, source, kind)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`);
  const insert = insertStmt;
  const tx = db.transaction(() => {
    for (const { ng, row } of rows) {
      const info = insert.run(...row);
      if (info.changes > 0) report.inserted.push(ng);
      else report.duplicates++;
    }
  });
  tx();
  return report;
}
