export interface MoveToken {

  raw: string;

  san: string;

  suffix: string;

  nag: string;
  moveNo: number | null;

  color: 'w' | 'b' | null;
  start: number;
  end: number;

  bare: boolean;
}

export interface MoveRun {
  tokens: MoveToken[];

  moves: string[];
  raw: string;
  start: number;
  end: number;
}

export function normalizeSan(tok: string): string {
  let s = tok.trim().replace(/[!?]+$/, '').replace(/[+#]+$/, '').replace(/\s+e\.?p\.?$/i, '');
  if (/^0-0-0$/.test(s)) s = 'O-O-O';
  else if (/^0-0$/.test(s)) s = 'O-O';
  return s;
}

const MOVE_RE = new RegExp([
  '(?<num>\\d{1,3}\\s*(?:\\.{1,3}|\\u2026|\\.\\u2026)\\s*)?',
  '(?<san>',
  '(?:O-O-O|O-O|0-0-0|0-0)',
  '|(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8])',
  '|(?:[a-h]x[a-h][1-8](?:=[QRBN])?)',
  '|(?:[a-h][1-8]=[QRBN])',
  '|(?:[a-h][1-8])',
  ')(?<suf>[+#]?)(?<nag>[!?]{1,2})?',
].join(''), 'g');

function isMoveReference(t: { san: string; num?: string; suf?: string; nag?: string }): boolean {
  if (!/^[a-h][1-8]$/.test(t.san)) return true;
  return Boolean(t.num || t.suf || t.nag);
}

function hyphenated(text: string, start: number, end: number): boolean {
  return text[start - 1] === '-' || text[end] === '-';
}

function freeStanding(text: string, start: number, end: number): boolean {
  return !/[A-Za-z0-9]/.test(text[start - 1] ?? ' ') && !/[A-Za-z0-9]/.test(text[end] ?? ' ');
}

export interface ExtractOptions {

  linkBareReplies?: boolean;
}

export function extractMoveTokens(text: string, opts: ExtractOptions = {}): MoveToken[] {
  const link = opts.linkBareReplies !== false;
  const out: MoveToken[] = [];
  let lastEnd = -1;
  let runNumbered = false;
  for (const m of text.matchAll(MOVE_RE)) {
    const g = (m.groups ?? {}) as Record<string, string | undefined>;
    const rawSan = g.san ?? '';
    const start = m.index ?? 0;
    const end = start + m[0].length;
    const san = normalizeSan(rawSan);
    const real = isMoveReference({ san: rawSan, num: g.num, suf: g.suf, nag: g.nag });
    const gapText = lastEnd >= 0 ? text.slice(lastEnd, start) : '';
    const glued = lastEnd >= 0 && /^ {1,2}$/.test(gapText);
    const continuesNumbered = link && runNumbered && glued;
    if (!freeStanding(text, start, end) || hyphenated(text, start, end) || (!real && !continuesNumbered)) {
      lastEnd = -1; runNumbered = false; continue;
    }
    const color = g.num ? (/(?:\.\.|…)/.test(g.num) ? 'b' : 'w') : null;
    out.push({
      raw: m[0].trim(), san, suffix: g.suf ?? '', nag: g.nag ?? '',
      moveNo: g.num ? parseInt(g.num, 10) : null, color,
      start, end, bare: /^[a-h][1-8]$/.test(rawSan),
    });
    runNumbered = Boolean(g.num) || (runNumbered && glued);
    lastEnd = end;
  }
  return out;
}

function nextPly(prev: MoveToken, t: MoveToken): boolean {
  if (prev.moveNo == null || t.moveNo == null || !prev.color || !t.color) return false;
  return prev.color === 'w' ? t.color === 'b' && t.moveNo === prev.moveNo : t.color === 'w' && t.moveNo === prev.moveNo + 1;
}

export function extractMoveRuns(text: string, opts: ExtractOptions = {}): MoveRun[] {
  const toks = extractMoveTokens(text, opts);
  const runs: MoveRun[] = [];
  let cur: MoveToken[] = [];
  const flush = () => {
    if (!cur.length) return;
    runs.push({
      tokens: cur, moves: cur.map((t) => t.san),
      raw: cur.map((t) => t.raw).join(' '),
      start: cur[0].start, end: cur[cur.length - 1].end,
    });
    cur = [];
  };
  for (const t of toks) {
    if (cur.length) {
      const prev = cur[cur.length - 1];
      const glue = text.slice(prev.end, t.start);
      const continues = t.start - prev.end <= 12
        && !/[.!?;:]\s/.test(glue)
        && !/,/.test(glue)
        && !/\b(but|however|while|or|versus|rather than|instead of|and not|nor|whereas|though)\b/i.test(glue)
        && !(/\band\b/i.test(glue) && !nextPly(prev, t));
      if (!continues) flush();
    }
    cur.push(t);
  }
  flush();
  return runs;
}

const ANNOTATION_MOVE_RE = new RegExp([
  '(?<num>\\d{1,3}\\s*\\.{1,3}\\s*)?',
  '(?<san>',
  '(?:O-O-O|O-O|0-0-0|0-0)',
  '|(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8])',
  '|(?:[a-h]x[a-h][1-8](?:=[QRBN])?)',
  '|(?:[a-h][1-8]=[QRBN])',
  '|(?:[a-h][1-8])',
  ')(?<suf>[+#]?)',
].join(''), 'g');

const AMBIGUOUS = new Set(['be', 'be4', 'a', 'ad', 'be2', 'e', 'de', 'g', 'f', 'c', 'd', 'b', 'h']);

export interface AnnotationRun { moves: string[]; raw: string }

export function extractAnnotationRuns(text: string): AnnotationRun[] {
  const runs: AnnotationRun[] = [];
  let cur: string[] = [];
  let curRaw = '';
  let lastEnd = -1;
  for (const m of text.matchAll(ANNOTATION_MOVE_RE)) {
    const g = m.groups ?? {};
    const san = (g.san ?? '') + (g.suf ?? '');
    const start = m.index ?? 0;
    const end = start + m[0].length;
    const bare = /^[a-h][1-8]$/.test(g.san ?? '');
    const isMove = !bare || Boolean(g.num) || Boolean(g.suf);
    const skip = AMBIGUOUS.has(san.toLowerCase()) || !isMove || hyphenated(text, start, end);
    if (skip) { if (cur.length) { runs.push({ moves: cur, raw: curRaw }); cur = []; curRaw = ''; } lastEnd = -1; continue; }
    const gap = lastEnd < 0 ? 0 : start - lastEnd;
    const glue = lastEnd < 0 ? '' : text.slice(lastEnd, start);

    const continues = gap <= 12
      && !/[.!?;:]\s/.test(glue)
      && !/\b(but|however|while|or|versus|rather than|instead of|and not|nor)\b/i.test(glue)
      && !/,/.test(glue);
    if (cur.length && !continues) { runs.push({ moves: cur, raw: curRaw }); cur = []; curRaw = ''; }
    cur.push(san);
    curRaw = curRaw ? `${curRaw} ${m[0].trim()}` : m[0].trim();
    lastEnd = start + m[0].length;
  }
  if (cur.length) runs.push({ moves: cur, raw: curRaw });
  return runs;
}

export function sentences(text: string): Array<{ text: string; start: number; end: number }> {
  const out: Array<{ text: string; start: number; end: number }> = [];
  const re = /[.!?](?:["'”]?)(?=\s|$)/g;
  let from = 0;
  for (const m of text.matchAll(re)) {
    const at = m.index ?? 0;
    if (/\d$/.test(text.slice(0, at))) continue;
    if (/\b(e\.g|i\.e|vs|Mr|St|No)$/i.test(text.slice(0, at))) continue;
    const end = at + m[0].length;
    const s = text.slice(from, end).trim();
    if (s) out.push({ text: s, start: from, end });
    from = end;
  }
  const tail = text.slice(from).trim();
  if (tail) out.push({ text: tail, start: from, end: text.length });
  return out;
}

export function chatSentences(text: string): Array<{ text: string; start: number; end: number }> {
  const out: Array<{ text: string; start: number; end: number }> = [];
  const re = /[.!?](?:["'”*_)]*)(?=\s|$)/g;
  let from = 0;
  for (const m of text.matchAll(re)) {
    const at = m.index ?? 0;
    const before = text.slice(0, at);
    if (/(?:^|[\s(*])\d+$/.test(before)) continue;
    if (/\b(e\.g|i\.e|vs|Mr|St|No|cf)$/i.test(before)) continue;
    const end = at + m[0].length;
    const raw = text.slice(from, end);
    const s = raw.trim();

    if (s) out.push({ text: s, start: from + (raw.length - raw.trimStart().length), end });
    from = end;
  }
  const rawTail = text.slice(from);
  const tail = rawTail.trim();
  if (tail) out.push({ text: tail, start: from + (rawTail.length - rawTail.trimStart().length), end: text.length });
  return out;
}

export function sentenceAt(text: string, index: number): string {
  for (const s of sentences(text)) if (index >= s.start && index < s.end) return s.text;
  return text;
}

const GENERIC_SUBJECT = /\b(a|an|any|each|every|some|another|no)\s+(?:\w+\s+){0,2}?(bishop|knight|rook|queen|king|pawn|piece|man)\b/i;
const COUNTERFACTUAL = /\b(if|were|would|imagine|suppose|say that|hypothetic\w*|in general|generally|typically|usually|always|never|any time|whenever|picture|think of|for example|e\.g\.)\b/i;
const PLANNING = /\b(put|place|drop|lift|swing|reroute|bring|manoeuvre|maneuver|belongs?|wants? to|should go|heading|on its way)\b/i;

export function isGenericClaim(sentence: string): boolean {
  return GENERIC_SUBJECT.test(sentence) || COUNTERFACTUAL.test(sentence) || PLANNING.test(sentence);
}
