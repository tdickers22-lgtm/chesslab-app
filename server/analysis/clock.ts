export type ThinkClass = 'snap' | 'normal' | 'long';

export const SNAP_MAX_S = 4;
export const LONG_MIN_S = 60;

export function classifyThink(thinkSeconds: number): ThinkClass {
  if (thinkSeconds < SNAP_MAX_S) return 'snap';
  if (thinkSeconds >= LONG_MIN_S) return 'long';
  return 'normal';
}

export function timeTroubleThreshold(tcBase: number): number {
  return Math.max(30, 0.08 * tcBase);
}

export function parseTimeControl(tc: string): { base: number; inc: number } | null {
  const m = /^(\d+)(?:\+(\d+))?$/.exec(tc.trim());
  if (!m) return null;
  const base = Number(m[1]);
  if (!base) return null;
  return { base, inc: m[2] ? Number(m[2]) : 0 };
}

const SAN_RE = /^(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h](?:x[a-h])?[1-8](?:=[QRBN])?|O-O(?:-O)?|0-0(?:-0)?)[+#]?$/;
const CLK_RE = /\[%clk\s+([\d:.]+)\]/;

export function clockToSeconds(text: string): number | null {
  if (!/^\d+(?::\d{1,2}){0,2}(?:\.\d+)?$/.test(text)) return null;
  const parts = text.split(':');
  if (parts.length < 1 || parts.length > 3) return null;
  let s = 0;
  for (const [i, p] of parts.entries()) {
    const v = Number(p);
    if (!Number.isFinite(v) || (i > 0 && v >= 60)) return null;
    s = s * 60 + v;
  }
  return s;
}

export function parseClocks(pgn: string): (number | null)[] {

  const lines = pgn.split('\n');
  let start = 0;
  while (start < lines.length && (/^\s*\[\w+\s+"/.test(lines[start]) || lines[start].trim() === '')) start++;
  const movetext = lines.slice(start).join('\n');

  const clocks: (number | null)[] = [];
  let i = 0;
  const n = movetext.length;
  let depth = 0;
  while (i < n) {
    const ch = movetext[i];
    if (ch === '{') {
      const end = movetext.indexOf('}', i + 1);
      const body = movetext.slice(i + 1, end === -1 ? n : end);
      if (depth === 0 && clocks.length > 0) {
        const m = CLK_RE.exec(body);
        if (m) {
          const secs = clockToSeconds(m[1]);
          if (secs !== null) clocks[clocks.length - 1] = secs;
        }
      }
      i = end === -1 ? n : end + 1;
    } else if (ch === '(') { depth++; i++; }
    else if (ch === ')') { depth = Math.max(0, depth - 1); i++; }
    else if (ch === ';') { const nl = movetext.indexOf('\n', i); i = nl === -1 ? n : nl + 1; }
    else if (/\s/.test(ch)) i++;
    else {
      let j = i;
      while (j < n && !/[\s{}();]/.test(movetext[j])) j++;

      if (j === i) { i++; continue; }
      const token = movetext.slice(i, j).replace(/^\d+\.(?:\.\.)?/, '').replace(/\$\d+$/, '').replace(/[!?]+$/, '');
      if (depth === 0 && SAN_RE.test(token)) clocks.push(null);
      i = j;
    }
  }
  return clocks;
}

export interface ThinkMove {
  ply: number;
  color: 'white' | 'black';
  before: number | null;
  remaining: number | null;
  think: number | null;
}

export function thinkTimes(clocks: (number | null)[], tcBase: number, tcInc: number): ThinkMove[] {
  const out: ThinkMove[] = [];
  for (let i = 0; i < clocks.length; i++) {
    const remaining = clocks[i];

    const before = i >= 2 ? clocks[i - 2] : tcBase;
    const think = before !== null && remaining !== null
      ? Math.max(0, before - remaining + tcInc)
      : null;
    out.push({ ply: i + 1, color: i % 2 === 0 ? 'white' : 'black', before, remaining, think });
  }
  return out;
}

export interface UserMoveClock {
  ply: number;
  think: number | null;
  before: number | null;
  remain: number | null;
  cls: ThinkClass | null;
  tt: boolean;
}

export interface GameClockSummary {
  hasClocks: boolean;
  tcBase: number;
  tcInc: number;
  ttThreshold: number;
  moves: UserMoveClock[];
  remainAt20: number | null;
  remainAt30: number | null;
}

export function summarizeGameClocks(pgn: string, color: 'white' | 'black', timeControl: string): GameClockSummary | null {
  const tc = parseTimeControl(timeControl);
  if (!tc) return null;
  const thinks = thinkTimes(parseClocks(pgn), tc.base, tc.inc);
  const threshold = timeTroubleThreshold(tc.base);

  const moves: UserMoveClock[] = [];
  for (const t of thinks) {
    if (t.color !== color) continue;
    moves.push({
      ply: t.ply,
      think: t.think === null ? null : Math.round(t.think * 10) / 10,
      before: t.before === null ? null : Math.round(t.before * 10) / 10,
      remain: t.remaining === null ? null : Math.round(t.remaining * 10) / 10,
      cls: t.think === null ? null : classifyThink(t.think),
      tt: t.before !== null && t.before < threshold,
    });
  }
  const usable = moves.filter((m) => m.think !== null).length;
  return {
    hasClocks: usable >= 5,
    tcBase: tc.base,
    tcInc: tc.inc,
    ttThreshold: threshold,
    moves,
    remainAt20: moves.length >= 20 ? moves[19].remain : null,
    remainAt30: moves.length >= 30 ? moves[29].remain : null,
  };
}
