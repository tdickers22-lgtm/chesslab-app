import type { PieceType, Color } from '../chess/attackgraph';
import { staticAttacks } from './geometry';

export type ClaimKind =

  | 'piece-existence' | 'static-geometry' | 'line-membership' | 'geometry' | 'move-attack' | 'check' | 'eval'

  | 'attack' | 'move' | 'material' | 'number' | 'mate' | 'pin' | 'fork' | 'hang' | 'motif'
  | 'threat' | 'clock' | 'opening' | 'tendency' | 'result'

  | 'metric';

export type ClaimScope = 'actual' | 'hypothetical' | 'generic' | 'negated';

export interface PieceRef {
  type?: PieceType;
  square?: string;
  color?: Color | null;

  san?: string;
  moveNo?: number | null;
  moveColor?: Color | null;
}

export interface Claim {
  kind: ClaimKind;

  span: [number, number];

  raw: string;
  subject?: PieceRef;
  target?: string[];

  value?: number | string;

  side?: Color | null;
  scope: ClaimScope;

  detail?: Record<string, unknown>;
}

const PIECES = 'king|queen|rook|bishop|knight|pawn';
const LETTER: Record<string, PieceType> = { king: 'k', queen: 'q', rook: 'r', bishop: 'b', knight: 'n', pawn: 'p' };

export const HITS = [
  'attack', 'defend', 'cover', 'guard', 'protect', 'hit', 'watch', 'control',
  'pin', 'skewer', 'eye',
].map((v) => `${v}(?:s|es|ing)?`).join('|')
  + '|bears? down on|bearing down on|x-?ray(?:s|ing)?|touch(?:es|ing)?';

const NEGATION = /\b(not|n't|never|cannot|can't|no longer|nothing|fails? to|does nothing|unable|isn't|aren't|doesn't|won't|couldn't|declines?|refuses?|avoids?)\b/i;

const HYPOTHETICAL = /\b(if|imagine|suppose|would|might|could|may|unless|instead|what about|in the line|variation|hypothetical|needs?\s+\w+\s+moves?|heading for|wants? to)\b/i;

const GENERIC = /\b(usually|generally|typically|often|always|any\s+\w+|every|in general|as a rule|the rule is)\b/i;

function vetoClause(sentence: string, at: number, len: number): string {
  const before = sentence.slice(0, at);
  const clauseStart = Math.max(
    before.lastIndexOf(','), before.lastIndexOf(';'), before.lastIndexOf(':'),
    before.lastIndexOf('—'), before.lastIndexOf(' and '), before.lastIndexOf(' but '),
    before.lastIndexOf(' while '), before.lastIndexOf(' so '),
  );
  return sentence.slice(clauseStart + 1, at + len);
}

export function vetoed(sentence: string, at: number, len: number): boolean {
  const clause = vetoClause(sentence, at, len);
  return NEGATION.test(clause) || HYPOTHETICAL.test(clause) || GENERIC.test(clause);
}

export function vetoScope(sentence: string, at: number, len: number): ClaimScope {
  const clause = vetoClause(sentence, at, len);
  if (NEGATION.test(clause)) return 'negated';
  if (HYPOTHETICAL.test(clause)) return 'hypothetical';
  if (GENERIC.test(clause)) return 'generic';
  return 'actual';
}

export function ambiguousSubject(sentence: string, at: number): boolean {
  const before = sentence.slice(0, at);

  const clauseStart = Math.max(
    before.lastIndexOf(';'), before.lastIndexOf(':'),
    before.lastIndexOf('—'), before.lastIndexOf(' but '), before.lastIndexOf(' because '),
  );
  const clause = before.slice(clauseStart + 1);

  if (new RegExp(String.raw`\b(?:${PIECES})\b`, 'i').test(clause)) return true;
  return /(?:^|[\s.(])(?:\d+\s*\.{1,3}\s*)?[KQRBN][a-h]?[1-8]?x?[a-h][1-8]/.test(clause);
}

const claimAt = (kind: ClaimKind, raw: string, at: number, rest: Partial<Claim>): Claim =>
  ({ kind, raw, span: [at, at + raw.length], scope: 'actual', ...rest });

export function existenceClaims(sentence: string): Claim[] {
  const out: Claim[] = [];
  const re = new RegExp(String.raw`\b(?:the|his|her|their|its|your|my|a|an|white(?:'s)?|black(?:'s)?)\s+(${PIECES})\s+(?:on|at)\s+([a-h][1-8])\b`, 'gi');
  for (const m of sentence.matchAll(re)) {
    out.push(claimAt('piece-existence', m[0].trim(), m.index ?? 0, {
      subject: { type: LETTER[m[1].toLowerCase()], square: m[2].toLowerCase() },
    }));
  }
  return out;
}

export function staticGeometryClaims(sentence: string): Claim[] {
  const out: Claim[] = [];

  const re = new RegExp(
    String.raw`\b(${PIECES})\s+(?:on\s+|at\s+)?([a-h][1-8])\b(?:\s+(?:still|also|now|already|even))?\s*,?\s*(?:${HITS})\s+(?:the\s+(?:\w+\s+){0,2}?(?:on|at)\s+)?([a-h][1-8])\b`,
    'gi',
  );
  for (const m of sentence.matchAll(re)) {
    const word = m[1].toLowerCase();
    const from = m[2].toLowerCase();
    const target = m[3].toLowerCase();
    if (from === target) continue;

    if (ambiguousSubject(sentence, m.index ?? 0)) continue;

    if (word === 'pawn') continue;
    if (staticAttacks(LETTER[word], from).has(target)) continue;
    out.push(claimAt('static-geometry', m[0].trim(), m.index ?? 0, {
      subject: { type: LETTER[word], square: from }, target: [target],
    }));
  }

  const sanRe = new RegExp(
    String.raw`\b(?:\d+\s*\.{1,3}\s*)?([KQRBN])[a-h]?[1-8]?x?([a-h][1-8])[+#]?[!?]{0,2}\s*,?\s*(?:${HITS})\s+(?:the\s+(?:\w+\s+){0,2}?(?:on|at)\s+)?([a-h][1-8])\b`,
    'g',
  );
  for (const m of sentence.matchAll(sanRe)) {
    const type = m[1].toLowerCase();
    const lands = m[2].toLowerCase();
    const target = m[3].toLowerCase();
    if (lands === target) continue;

    if (ambiguousSubject(sentence, m.index ?? 0)) continue;
    if (staticAttacks(type, lands).has(target)) continue;
    out.push(claimAt('static-geometry', m[0].trim(), m.index ?? 0, {
      subject: { type: type as PieceType, square: lands }, target: [target],
    }));
  }
  return out;
}

export function lineMembershipClaims(sentence: string): Claim[] {
  const out: Claim[] = [];
  const ENUM = new RegExp(String.raw`\b(?:${PIECES})\s+([a-h][1-8])\b`, 'gi');
  for (const m of sentence.matchAll(/\b(?:up|down|along|on)\s+the\s+([a-h])-file\b([^.;!?]{0,80})/gi)) {
    const file = m[1].toLowerCase();
    for (const sm of m[2].matchAll(ENUM)) {
      const sq = sm[1].toLowerCase();
      if (sq[0] === file) continue;
      out.push(claimAt('line-membership', `${file}-file … ${sq}`, m.index ?? 0, { target: [sq], value: `${file}-file` }));
    }
  }
  for (const m of sentence.matchAll(/\b(?:up|down|along|on)\s+the\s+([1-8])(?:st|nd|rd|th)\s+rank\b([^.;!?]{0,80})/gi)) {
    const rank = m[1];
    for (const sm of m[2].matchAll(ENUM)) {
      const sq = sm[1].toLowerCase();
      if (sq[1] === rank) continue;
      out.push(claimAt('line-membership', `rank ${rank} … ${sq}`, m.index ?? 0, { target: [sq], value: `rank ${rank}` }));
    }
  }
  return out;
}

export function geometryClaims(sentence: string): Claim[] {
  const out: Claim[] = [];
  const re = new RegExp(
    String.raw`\b(${PIECES})\s+(?:on|at)\s+([a-h][1-8])\s+(?:still\s+|also\s+|now\s+|already\s+|even\s+)?(?:${HITS})\s+(?:the\s+(?:\w+\s+){0,2}?(?:on|at)\s+)?([a-h][1-8])\b`,
    'gi',
  );
  for (const m of sentence.matchAll(re)) {
    const from = m[2].toLowerCase();
    const target = m[3].toLowerCase();
    if (from === target) continue;
    out.push(claimAt('geometry', m[0].trim(), m.index ?? 0, {
      subject: { type: LETTER[m[1].toLowerCase()], square: from }, target: [target],
    }));
  }
  return out;
}

export function moveAttackClaims(sentence: string): Claim[] {
  const out: Claim[] = [];
  const re = new RegExp(
    String.raw`\b(\d+)\s*\.{1,3}\s*([KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?)[+#]?[!?]{0,2}\s*[,—–-]?\s*(?:which\s+|and\s+it\s+|and\s+)?(?:${HITS})\s+(?:the\s+(?:\w+\s+){0,2}?(?:on|at)\s+)?([a-h][1-8])\b`,
    'gi',
  );
  for (const m of sentence.matchAll(re)) {
    out.push(claimAt('move-attack', m[0].trim(), m.index ?? 0, {
      subject: { san: m[2], moveNo: Number(m[1]) }, target: [m[3].toLowerCase()],
    }));
  }
  return out;
}

export function checkMarkClaims(sentence: string): Claim[] {
  const out: Claim[] = [];
  const re = /\b(\d+)\s*\.{1,3}\s*([KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?)\+(?!\+)/g;
  for (const m of sentence.matchAll(re)) {
    out.push(claimAt('check', m[0].trim(), m.index ?? 0, { subject: { san: m[2], moveNo: Number(m[1]) } }));
  }
  return out;
}

export function clauseAround(t: string, at: number, len: number): string {
  const before = t.slice(0, at);
  const start = Math.max(
    before.lastIndexOf(';'), before.lastIndexOf(':'), before.lastIndexOf('—'),
    before.lastIndexOf(' but '), before.lastIndexOf(' and '), before.lastIndexOf(' while '),
  );
  return t.slice(start + 1, at + len);
}

export const MATERIAL_OBJECT =
  /\b(?:winning|losing)\s+(?:by\s+)?(?:a|an|one|two|three|four|five|six|\d+)?\s*(?:whole\s+|clear\s+|full\s+)?(?:pawns?|pieces?|points?|exchanges?|rooks?|knights?|bishops?|queens?|tempi|tempo|material)\b/i;

export const OTHER_FRAME =
  /\b(?:on|by|in|from|counting|count)\s+(?:the\s+)?(?:material|table|count|scoresheet|points?|numbers?|material\s+terms|paper)\b|\bby\s+the\s+table\b|\bon\s+paper\b|\bmaterially\b|\bbefore\s+(?:it|that|this|the\s+move)\b/i;

const EVAL_HEDGED = /\b(should|might|may|could|almost|nearly|practically|chances|probably|risks?|looks?|seems?|if |after |before |once |unless |would)\b/i;

export type LegacyEvalKind = 'winning' | 'equal' | 'drawn' | 'better';

export function extractEvalClaims(text: string): Claim[] {
  const out: Claim[] = [];
  const t = text.replace(/\s+/g, ' ');
  const patterns: Array<[RegExp, LegacyEvalKind]> = [
    [/\b(white|black) is (?:completely |totally |simply |now )?(winning|lost|losing)\b/i, 'winning'],
    [/\bthe (?:position|ending|endgame) is (?:dead )?(drawn|equal|level)\b/i, 'equal'],
    [/\bthis (?:is|ending is) (?:a )?(?:dead )?(draw|drawn)\b/i, 'drawn'],
    [/\b(white|black) is (?:clearly |much |slightly )?better\b/i, 'better'],
  ];
  for (const [re, kind] of patterns) {
    for (const m of t.matchAll(new RegExp(re.source, 'gi'))) {
      const at = m.index ?? 0;
      const clause = clauseAround(t, at, m[0].length);
      if (EVAL_HEDGED.test(clause)) continue;
      if (OTHER_FRAME.test(clause)) continue;

      if (MATERIAL_OBJECT.test(t.slice(at, at + m[0].length + 40))) continue;
      const sideWord = /white/i.test(m[0]) ? 'w' : /black/i.test(m[0]) ? 'b' : null;
      let side: Color | null = sideWord;
      if (/\b(lost|losing)\b/i.test(m[0]) && side) { side = side === 'w' ? 'b' : 'w'; }
      out.push({ kind: 'eval', raw: m[0], span: [at, at + m[0].length], scope: 'actual', side, value: kind, detail: { legacy: kind } });
    }
  }
  return out;
}

const WORD_NUM: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  a: 1, an: 1, the: 1,
};
const UNIT_VAL: Record<string, number> = {
  pawn: 1, pawns: 1, exchange: 2, piece: 3, pieces: 3, minor: 3,
  knight: 3, bishop: 3, rook: 5, queen: 9,
};
export const MATERIAL_UNITS = 'pawns?|exchange|pieces?|minor piece|knight|bishop|rook|queen';

const MAT_PRE = new RegExp(`\\b(up|down)\\s+(?:(\\w+)\\s+)?(${MATERIAL_UNITS})\\b`, 'gi');

const MAT_POST = new RegExp(`\\b(?:(\\w+)\\s+)?(${MATERIAL_UNITS})\\s+(up|down|ahead|behind|to the good)\\b`, 'gi');

export interface MatTerm { value: number; at: number }

export function materialTerms(s: string): MatTerm[] | null {
  const terms: MatTerm[] = [];
  const seen = new Set<number>();
  const take = (qty: string | undefined, unit: string, dir: string, at: number): boolean => {
    const u = unit.toLowerCase().replace(/^minor piece$/, 'minor');
    const base = UNIT_VAL[u];
    if (base === undefined) return true;
    const isPawn = u.startsWith('pawn');
    const n = qty ? WORD_NUM[qty.toLowerCase()] ?? Number(qty) : 1;

    if (!Number.isFinite(n) || n < 1 || n > 8) return isPawn ? false : true;
    const sign = /^(down|behind)$/i.test(dir) ? -1 : 1;
    terms.push({ value: sign * base * (isPawn ? n : 1), at });
    seen.add(at);
    return true;
  };
  for (const m of s.matchAll(MAT_PRE)) if (!take(m[2], m[3], m[1], m.index ?? 0)) return null;
  for (const m of s.matchAll(MAT_POST)) {
    const at = m.index ?? 0;
    if ([...seen].some((p) => Math.abs(p - at) <= 3)) continue;
    if (!take(m[1], m[2], m[3], at)) return null;
  }
  return terms;
}

const P = '(king|queen|rook|bishop|knight|pawn)';
const SQ = '([a-h][1-8])';
const COL = "(?:(white|black)(?:'s)?\\s+|(your|my)\\s+|(?:his|her|their|its)\\s+)";

const SAN_SUBJ = '(?:(\\d{1,3})\\s*(\\.{1,3}|…)\\s*)?((?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8])(?:=[QRBN])?|O-O(?:-O)?|(?<=\\d\\s*\\.{1,3}\\s*)[a-h][1-8](?:=[QRBN])?)([+#]?)[!?]{0,2}';
const ATTACK_VERBS = '(attack(?:s|ing|ed)?|defend(?:s|ing|ed)?|protect(?:s|ing|ed)?|guard(?:s|ing|ed)?|cover(?:s|ing|ed)?|hit(?:s|ting)?|watch(?:es|ing)?|control(?:s|ling)?|eye(?:s|ing)?|bears? down on|bearing down on|touch(?:es|ing)?|x-?ray(?:s|ing)?|sees?)';
const TARGET = `(?:the\\s+|a\\s+)?${COL}?(?:${P}\\s+(?:on|at)\\s+)?${SQ}`;
const TARGET_LIST = `(${TARGET.replace(/\((?!\?)/g, '(?:')}(?:\\s*(?:,\\s*(?:and\\s+)?|\\s+and\\s+|\\s+as well as\\s+)${TARGET.replace(/\((?!\?)/g, '(?:')})*)`;
const LETTER_OF: Record<string, PieceType> = LETTER;

export interface ChatExtractOptions {
  userColor?: Color;

  results?: boolean;
}

function colorOf(word: string | undefined, poss: string | undefined, user: Color | undefined): Color | null {
  if (word) return word.toLowerCase().startsWith('w') ? 'w' : 'b';
  if (poss && user) return user;
  return null;
}

function parseTargets(list: string, user: Color | undefined): Array<{ square: string; type?: PieceType; color: Color | null; at: number; raw: string }> {
  const out: Array<{ square: string; type?: PieceType; color: Color | null; at: number; raw: string }> = [];
  const re = new RegExp(TARGET, 'gi');
  for (const m of list.matchAll(re)) {
    out.push({ square: m[4].toLowerCase(), type: m[3] ? LETTER_OF[m[3].toLowerCase()] : undefined, color: colorOf(m[1], m[2], user), at: m.index ?? 0, raw: m[0] });
  }
  return out;
}

function sanSubject(m: RegExpMatchArray, base: number): PieceRef {
  const moveNo = m[base] ? Number(m[base]) : null;
  const dots = m[base + 1];
  return { san: m[base + 2], moveNo, moveColor: moveNo == null ? null : (dots && (dots.length > 1 || dots === '…') ? 'b' : 'w') };
}

export const ENDGAME_TALK = /\b(rook ending|rook endgame|endgame|ending|third rank|sixth rank|queening square|lucena|vancura|tablebase|rook and pawn|rook against)\b/i;

const RESULT_VERB = '(draws|draw|holds|hold|loses|lose|wins|win|keeps the draw|keep the draw)';

const BOARD_SUBJECT = '\\b(?:it|this|that|which|the\\s+(?:[a-z]+\\s+){0,2}(?:position|ending|endgame|diagram|board))';

const RESULT_END = '(?=\\s*(?:[.,;:)!?]|$|\\s(?:and|but|too|as well|here|there|outright|at once|for (?:white|black|you)|against)\\b))';
export function resultClaims(sentence: string): Array<Omit<Claim, 'scope'> & { scope?: ClaimScope }> {
  const out: Array<Omit<Claim, 'scope'> & { scope?: ClaimScope }> = [];
  const word = (w: string): 'draw' | 'win' | 'loss' => (/^(draw|hold|keep)/i.test(w) ? 'draw' : /^win/i.test(w) ? 'win' : 'loss');

  const core = (phrase: string, at: number): [number, number] => {
    const m = /\b(draws?|drawn|drawing|holds?|wins?|won|winning|loses?|lost|losing|loss)\b/i.exec(phrase);
    return m ? [at + m.index, at + m.index + m[0].length] : [at, at + phrase.length];
  };

  const asked = (at: number): ClaimScope | undefined => {
    const clause = sentence.slice(0, at).split(/[.;:!?]/).pop() ?? '';
    return /\b(whether|if|unless|until|ask|decide|check)\b/i.test(clause) ? 'hypothetical' : undefined;
  };

  for (const m of sentence.matchAll(new RegExp(`${SAN_SUBJ}(?:\\s+(?:or|and)\\s+${SAN_SUBJ})*\\s+(?:also\\s+|still\\s+|only\\s+)?${RESULT_VERB}${RESULT_END}`, 'gi'))) {
    const verb = m[m.length - 1];
    const vAt = m.index! + m[0].length - verb.length;
    for (const sm of m[0].slice(0, m[0].length - verb.length).matchAll(new RegExp(SAN_SUBJ, 'g'))) {
      out.push({ kind: 'result', raw: verb, span: core(verb, vAt), subject: sanSubject(sm, 1), value: word(verb), detail: { form: 'move', moveAt: m.index! + sm.index! }, scope: asked(m.index!) });
    }
  }

  for (const m of sentence.matchAll(new RegExp(`\\b(winning|drawing|losing)\\s+(?:reply|move|answer|try|first move)\\s+(?:is|was)\\s+${SAN_SUBJ}`, 'gi'))) {
    const at = m.index!;
    const sub = new RegExp(`${SAN_SUBJ}$`).exec(m[0]);
    out.push({ kind: 'result', raw: m[1], span: [at, at + m[1].length], subject: sanSubject(m, 2), value: /^win/i.test(m[1]) ? 'win' : /^draw/i.test(m[1]) ? 'draw' : 'loss', detail: { form: 'move', moveAt: at + (sub?.index ?? 0) }, scope: asked(at) });
  }

  for (const m of sentence.matchAll(new RegExp(`(?:${BOARD_SUBJECT}\\s+(?:is|was|stays|remains|becomes)|\\b(?:scores?|scored|rates?|counts?)\\s+${BOARD_SUBJECT}\\s+as)\\s+(?:still\\s+|now\\s+|already\\s+)?((a\\s+(?:dead\\s+)?(?:draw|win|loss)(?:\\s+for\\s+(white|black|you|the opponent))?)|drawn|won(?:\\s+for\\s+(white|black|you))?|lost(?:\\s+for\\s+(white|black|you))?)\\b(?!\\s+for\\b)${RESULT_END}`, 'gi'))) {
    const phrase = m[1];
    const at = m.index! + m[0].length - phrase.length;
    const side = (m[3] ?? m[4] ?? m[5] ?? '').toLowerCase();
    const v = /draw/i.test(phrase) ? 'draw' : /win|won/i.test(phrase) ? 'win' : 'loss';
    out.push({ kind: 'result', raw: phrase, span: core(phrase, at), value: v, detail: { form: 'position', side: side || null }, scope: asked(at) });
  }

  for (const m of sentence.matchAll(new RegExp(`\\b(both|all(?:\\s+\\d+)?|each|every one|none|neither)\\s+(?:of\\s+them\\s+)?${RESULT_VERB}${RESULT_END}`, 'gi'))) {
    const verb = m[2];
    const vAt = m.index! + m[0].length - verb.length;
    if (out.some((c) => c.span[0] === vAt)) continue;
    out.push({ kind: 'result', raw: m[0], span: [m.index!, m.index! + m[0].length], value: word(verb), detail: { form: 'group' }, scope: asked(m.index!) });
  }
  return out;
}

const BAND_OF: Array<[RegExp, 'winning' | 'clearlyBetter' | 'better' | 'losing' | 'worse']> = [
  [/^(?:completely |totally |simply |now |objectively |already |still )?(?:winning|won|decisively better)$/i, 'winning'],
  [/^(?:clearly|much|significantly|far|considerably) better$/i, 'clearlyBetter'],
  [/^(?:slightly |a bit |a little |somewhat |now |objectively |still )?better$/i, 'better'],
  [/^(?:completely |totally |simply |now |objectively |already |still )?(?:lost|losing)$/i, 'losing'],
  [/^(?:slightly |a bit |a little |somewhat |clearly |much |now |still )?worse$/i, 'worse'],
];

const MOTIF_LEXICON: Array<[RegExp, string]> = [
  [/\bdouble checks?\b/i, 'doubleCheck'],
  [/\bdiscovered (?:attacks?|checks?)\b|\bdiscover(?:y|ies)\b/i, 'discoveredAttack'],
  [/\bsmothered mates?\b/i, 'smotheredMate'],

  [/\bback[- ]rank (?:mates?|weakness|threats?|tricks?|combinations?)\b/i, 'backRankMate'],
  [/\bforks?\b(?!\s+(?:the|a|an|his|her|their|both|its|white|black)\b)/i, 'fork'],
  [/\bpins?\b(?!\s+(?:the|a|an|his|her|their|its|white|black)\b)/i, 'pin'],
  [/\bskewers?\b(?!\s+(?:the|a|an|his|her|their|its|white|black)\b)/i, 'skewer'],
  [/\bdeflections?\b|\bdeflects?\b/i, 'deflection'],
  [/\bdecoys?\b|\battraction\b/i, 'attraction'],
  [/\boverload(?:ed|ing|s)?\b|\bremov(?:al|ing|es?) (?:of )?the (?:defender|guard)\b/i, 'capturingDefender'],
  [/\binterference\b/i, 'interference'],
  [/\bzwischenzug\b|\bintermezzo\b|\bin-between move\b/i, 'intermezzo'],
  [/\bx-?ray (?:attacks?|defen[cs]es?)\b/i, 'xRayAttack'],
  [/\btrapped (?:piece|queen|rook|bishop|knight)\b/i, 'trappedPiece'],
  [/\bsacrifices?\b|\bsacrificial\b/i, 'sacrifice'],
  [/\bhanging pieces?\b/i, 'hangingPiece'],
  [/\bclearance\b/i, 'clearance'],
  [/\bquiet moves?\b/i, 'quietMove'],
  [/\bmating (?:attack|net|pattern)s?\b/i, 'mate'],
  [/\bpromotions?\b/i, 'promotion'],
];

export const OPENING_SYNONYMS: Array<[RegExp, string]> = [
  [/\bruy lopez\b|\bspanish (?:game|opening)\b/i, 'ruy lopez'],
  [/\bpetroff?(?:'s)? defen[cs]e\b|\bpetrov\b|\bpetroff\b|\brussian game\b/i, 'petrov'],
  [/\bgr(?:u|ue|ü)nfeld\b/i, 'grunfeld'],
  [/\bcaro[- ]kann\b/i, 'caro kann'],
  [/\bnimzo[- ]indian\b/i, 'nimzo indian'],
  [/\bsemi[- ]slav\b/i, 'semi slav'],
  [/\bsmith[- ]morra\b/i, 'smith morra'],
  [/\bqueen'?s gambit(?: declined| accepted)?\b/i, 'queens gambit'],
  [/\bqueen'?s indian\b/i, 'queens indian'],
  [/\bking'?s indian(?: defen[cs]e| attack)?\b/i, 'kings indian'],
  [/\bking'?s gambit\b/i, 'kings gambit'],
  [/\bbishop'?s opening\b/i, 'bishops opening'],
  [/\bqueen'?s pawn (?:opening|game)\b/i, 'queens pawn'],
  [/\bking'?s pawn (?:opening|game)\b/i, 'kings pawn'],
  [/\bfried liver\b/i, 'fried liver'],
  [/\bgiuoco piano\b/i, 'giuoco piano'],
  [/\bevans gambit\b/i, 'evans gambit'],
  [/\b(?:two|four|three) knights\b/i, '$knights'],
  [/\bsicilian\b/i, 'sicilian'], [/\bnajdorf\b/i, 'najdorf'], [/\bdragon\b(?= variation| sicilian|\b)/i, 'dragon'],
  [/\bscheveningen\b/i, 'scheveningen'], [/\bsveshnikov\b/i, 'sveshnikov'], [/\btaimanov\b/i, 'taimanov'],
  [/\balapin\b/i, 'alapin'], [/\bfrench defen[cs]e\b|\bthe french\b/i, 'french'], [/\bwinawer\b/i, 'winawer'],
  [/\bvienna\b/i, 'vienna'], [/\bitalian\b/i, 'italian'], [/\bscotch\b/i, 'scotch'],

  [/\bphilidor\b(?!(?:'s)?\s+(?:position|method|draw))/i, 'philidor'],
  [/\bslav defen[cs]e\b|\bthe slav\b/i, 'slav'], [/\bcatalan\b/i, 'catalan'], [/\bbenoni\b/i, 'benoni'], [/\bbenko\b(?!(?:'s)?\s+(?:position|method|lucena))/i, 'benko'],
  [/\bdutch\b/i, 'dutch'], [/\bstonewall\b/i, 'stonewall'], [/\blondon system\b|\bthe london\b/i, 'london'],
  [/\bcolle\b/i, 'colle'], [/\btrompowsky\b/i, 'trompowsky'], [/\bjobava\b/i, 'jobava'],
  [/\benglish opening\b|\bthe english\b/i, 'english'], [/\br[ée]ti\b/i, 'reti'], [/\bbird'?s? opening\b/i, 'bird'],
  [/\bpirc\b/i, 'pirc'], [/\bmodern defen[cs]e\b/i, 'modern'], [/\balekhine'?s? defen[cs]e\b/i, 'alekhine'],
  [/\bscandinavian\b/i, 'scandinavian'], [/\bcent(?:er|re) game\b/i, 'center game'], [/\bdanish gambit\b/i, 'danish'],
  [/\bponziani\b/i, 'ponziani'], [/\bbudapest\b/i, 'budapest'], [/\benglund\b/i, 'englund'],
  [/\bnimzowitsch defen[cs]e\b/i, 'nimzowitsch'], [/\bberlin (?:defen[cs]e|wall)\b/i, 'berlin'], [/\bmarshall attack\b/i, 'marshall'],
];

export function canonOpening(s: string): string {
  let t = ` ${s.toLowerCase().replace(/['’]/g, '').replace(/-/g, ' ')} `;
  t = t.replace(/\bpetroff?\b|\brussian game\b/g, 'petrov').replace(/\bspanish (game|opening)\b/g, 'ruy lopez')
    .replace(/\bgr(ue|ü)nfeld\b/g, 'grunfeld').replace(/\bdefence\b/g, 'defense');
  return t.replace(/\s+/g, ' ').trim();
}

const NUM_WORD: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, a: 1, an: 1, the: 1 };
const MAT_UNIT: Record<string, number> = { pawn: 1, pawns: 1, piece: 3, pieces: 3, exchange: 2, 'minor piece': 3, knight: 3, bishop: 3, rook: 5, queen: 9 };

export function extractChatClaims(sentence: string, opts: ChatExtractOptions = {}): Claim[] {
  const user = opts.userColor;
  const out: Claim[] = [];
  const push = (c: Omit<Claim, 'scope'> & { scope?: ClaimScope }) => {
    out.push({ ...c, scope: c.scope ?? vetoScope(sentence, c.span[0], c.span[1] - c.span[0]) });
  };
  const re = (src: string, flags = 'gi') => new RegExp(src, flags);

  for (const run of extractMoveRunsLocal(sentence)) {
    push({ kind: 'move', raw: run.raw, span: [run.start, run.end], detail: { run } });
  }

  for (const m of sentence.matchAll(re(`\\b(?:the\\s+|${COL})${P}\\s+(?:on|at)\\s+${SQ}\\b`))) {
    const color = colorOf(m[1], m[2], user);
    push({ kind: 'piece-existence', raw: m[0], span: [m.index!, m.index! + m[0].length], subject: { type: LETTER_OF[m[3].toLowerCase()], square: m[4].toLowerCase(), color } });
  }
  for (const m of sentence.matchAll(re(`\\bthe\\s+${SQ}[- ]${P}\\b`))) {
    push({ kind: 'piece-existence', raw: m[0], span: [m.index!, m.index! + m[0].length], subject: { type: LETTER_OF[m[2].toLowerCase()], square: m[1].toLowerCase(), color: null } });
  }

  for (const m of sentence.matchAll(re(`\\b(?:the\\s+|${COL})?${P}\\s+(?:on|at)\\s+${SQ}\\s*,?\\s+(?:still\\s+|also\\s+|now\\s+|already\\s+|even\\s+|then\\s+)?${ATTACK_VERBS}\\s+${TARGET_LIST}`))) {
    const at = m.index!;
    for (const t of parseTargets(m[6], user)) {
      push({
        kind: 'attack', raw: m[0], span: [at, at + m[0].length],
        subject: { type: LETTER_OF[m[3].toLowerCase()], square: m[4].toLowerCase(), color: colorOf(m[1], m[2], user) },
        target: [t.square], detail: { verb: m[5].toLowerCase(), targetType: t.type, targetColor: t.color, ambiguous: ambiguousSubject(sentence, at) },
      });
    }
  }
  for (const m of sentence.matchAll(re(`${SAN_SUBJ}\\s*,?\\s*(?:which\\s+|and\\s+(?:it\\s+)?)?${ATTACK_VERBS}\\s+${TARGET_LIST}`, 'g'))) {
    const at = m.index!;
    for (const t of parseTargets(m[6], user)) {
      push({
        kind: 'attack', raw: m[0], span: [at, at + m[0].length], subject: sanSubject(m, 1),
        target: [t.square], detail: { verb: m[5].toLowerCase(), targetType: t.type, targetColor: t.color, ambiguous: ambiguousSubject(sentence, at), byMove: true },
      });
    }
  }
  for (const m of sentence.matchAll(re(`\\b(?:the\\s+|${COL})?${P}\\s+(?:on|at)\\s+${SQ}\\s+is\\s+(?:now\\s+|still\\s+|also\\s+|only\\s+)?(attacked|defended|protected|guarded|covered|hit|watched)\\s+(?:twice\\s+|once\\s+)?by\\s+(?:the\\s+|${COL})?${P}\\s+(?:on|at)\\s+${SQ}`))) {
    push({
      kind: 'attack', raw: m[0], span: [m.index!, m.index! + m[0].length],
      subject: { type: LETTER_OF[m[8].toLowerCase()], square: m[9].toLowerCase(), color: colorOf(m[6], m[7], user) },
      target: [m[4].toLowerCase()], detail: { verb: m[5].toLowerCase(), targetType: LETTER_OF[m[3].toLowerCase()], passive: true },
    });
  }

  const pinTarget = `(?:\\s+(?:to|against)\\s+(?:the\\s+|${COL})?(king|queen|rook)(?:\\s+(?:on|at)\\s+${SQ})?)?`;
  for (const m of sentence.matchAll(re(`\\b(?:the\\s+|${COL})?${P}\\s+(?:on|at)\\s+${SQ}\\s+(?:still\\s+|now\\s+|also\\s+)?(pins?|pinning|skewers?|skewering)\\s+(?:the\\s+|${COL})?${P}\\s+(?:on|at)\\s+${SQ}${pinTarget}`))) {
    const skewer = /skewer/i.test(m[5]);
    push({
      kind: 'pin', raw: m[0], span: [m.index!, m.index! + m[0].length],
      subject: { type: LETTER_OF[m[3].toLowerCase()], square: m[4].toLowerCase(), color: colorOf(m[1], m[2], user) },
      target: [m[9].toLowerCase()], value: skewer ? 'skewer' : 'pin',
      detail: { pinnedType: LETTER_OF[m[8].toLowerCase()], behind: m[12]?.toLowerCase(), behindSq: m[13]?.toLowerCase() },
    });
  }
  for (const m of sentence.matchAll(re(`${SAN_SUBJ}\\s*,?\\s*(?:which\\s+|and\\s+)?(pins?|pinning|skewers?|skewering)\\s+(?:the\\s+|${COL})?${P}\\s+(?:on|at)\\s+${SQ}${pinTarget}`, 'g'))) {
    const skewer = /skewer/i.test(m[5]);
    push({
      kind: 'pin', raw: m[0], span: [m.index!, m.index! + m[0].length], subject: sanSubject(m, 1),
      target: [m[9].toLowerCase()], value: skewer ? 'skewer' : 'pin', detail: { pinnedType: LETTER_OF[m[8].toLowerCase()], behind: m[12]?.toLowerCase(), byMove: true },
    });
  }
  for (const m of sentence.matchAll(re(`\\b(?:the\\s+|${COL})?${P}\\s+(?:on|at)\\s+${SQ}\\s+is\\s+(?:now\\s+|still\\s+|also\\s+|absolutely\\s+|completely\\s+)?(pinned|skewered)${pinTarget}`))) {
    push({
      kind: 'pin', raw: m[0], span: [m.index!, m.index! + m[0].length],
      target: [m[4].toLowerCase()], value: /skewer/i.test(m[5]) ? 'skewer' : 'pin',
      detail: { pinnedType: LETTER_OF[m[3].toLowerCase()], pinnedColor: colorOf(m[1], m[2], user), behind: m[8]?.toLowerCase(), passive: true },
    });
  }
  for (const m of sentence.matchAll(re(`\\bthe\\s+pinned\\s+${P}\\s+(?:on|at)\\s+${SQ}`))) {
    push({ kind: 'pin', raw: m[0], span: [m.index!, m.index! + m[0].length], target: [m[2].toLowerCase()], value: 'pin', detail: { pinnedType: LETTER_OF[m[1].toLowerCase()], passive: true } });
  }

  for (const m of sentence.matchAll(re(`${SAN_SUBJ}\\s*,?\\s*(?:which\\s+|and\\s+)?(forks?|forking)\\s+${TARGET_LIST}`, 'g'))) {
    const ts = parseTargets(m[6], user);
    push({ kind: 'fork', raw: m[0], span: [m.index!, m.index! + m[0].length], subject: sanSubject(m, 1), target: ts.map((t) => t.square), detail: { targets: ts, byMove: true } });
  }
  for (const m of sentence.matchAll(re(`\\b(?:the\\s+|${COL})?${P}\\s+(?:on|at)\\s+${SQ}\\s+(?:now\\s+|also\\s+)?(forks?|forking)\\s+${TARGET_LIST}`))) {
    const ts = parseTargets(m[6], user);
    push({ kind: 'fork', raw: m[0], span: [m.index!, m.index! + m[0].length], subject: { type: LETTER_OF[m[3].toLowerCase()], square: m[4].toLowerCase(), color: colorOf(m[1], m[2], user) }, target: ts.map((t) => t.square), detail: { targets: ts } });
  }

  for (const m of sentence.matchAll(re(`\\b(?:the\\s+|${COL})?${P}\\s+(?:on|at)\\s+${SQ}\\s+(?:is|was|stands|remains|becomes|looks)\\s+(?:now\\s+|still\\s+|simply\\s+|left\\s+|completely\\s+)?(hanging|en prise|loose|undefended|unprotected|unguarded)`))) {
    push({ kind: 'hang', raw: m[0], span: [m.index!, m.index! + m[0].length], target: [m[4].toLowerCase()], value: m[5].toLowerCase(), detail: { type: LETTER_OF[m[3].toLowerCase()], color: colorOf(m[1], m[2], user) } });
  }
  for (const m of sentence.matchAll(re(`\\b(?:hangs|hung|drops|leaves)\\s+the\\s+${P}\\s+(?:on|at)\\s+${SQ}`))) {
    push({ kind: 'hang', raw: m[0], span: [m.index!, m.index! + m[0].length], target: [m[2].toLowerCase()], value: 'hanging', detail: { type: LETTER_OF[m[1].toLowerCase()] } });
  }

  for (const m of sentence.matchAll(re(`${SAN_SUBJ}\\s*,?\\s*(?:is|gives|giving|delivers)\\s+(?:a\\s+)?(?:discovered\\s+|double\\s+)?check\\b`, 'g'))) {
    push({ kind: 'check', raw: m[0], span: [m.index!, m.index! + m[0].length], subject: sanSubject(m, 1) });
  }

  const sideWord = `(white|black|you|your opponent|he|she)`;
  for (const m of sentence.matchAll(re(`\\b${sideWord}\\s+(?:is|are|was|stands?|remains?)\\s+((?:completely |totally |simply |now |objectively |already |still |clearly |much |significantly |far |considerably |slightly |a bit |a little |somewhat |decisively )?(?:winning|won|lost|losing|better|worse))\\b`))) {
    const band = BAND_OF.find(([r]) => r.test(m[2]))?.[1];
    if (!band) continue;

    const fwd = sentence.slice(m.index!, m.index! + m[0].length + 40);
    if (/winning|losing/i.test(m[2]) && MATERIAL_OBJECT.test(fwd)) {
      const mm = new RegExp(`(winning|losing)\\s+(?:by\\s+)?(a|an|one|two|three|four|five|six|seven|eight|\\d+)?\\s*(?:whole\\s+|clear\\s+|full\\s+)?(pawns?|points?|pieces?|exchanges?|rooks?|knights?|bishops?|queens?)\\b`, 'i').exec(fwd);
      if (mm) {
        const n = mm[2] ? NUM_WORD[mm[2].toLowerCase()] ?? Number(mm[2]) : 1;
        const unit = mm[3].toLowerCase().replace(/s$/, '');
        const per = unit === 'pawn' || unit === 'point' ? 1 : MAT_UNIT[unit] ?? 0;
        const amount = unit === 'pawn' || unit === 'point' || unit === 'piece' ? per * n : per;
        if (amount) push({ kind: 'material', raw: m[0] + fwd.slice(m[0].length, mm.index + mm[0].length), span: [m.index!, m.index! + mm.index + mm[0].length], value: (/losing/i.test(mm[1]) ? -1 : 1) * amount, side: evalSideOf(m[1], user), detail: { form: 'state' } });
      }
      continue;
    }
    let side = evalSideOf(m[1], user);
    let b: string = band;
    if (band === 'worse') { b = /clearly|much/i.test(m[2]) ? 'clearlyBetter' : 'better'; side = side ? (side === 'w' ? 'b' : 'w') : null; }
    push({ kind: 'eval', raw: m[0], span: [m.index!, m.index! + m[0].length], side, value: b, detail: { phrase: m[2] } });
  }
  for (const m of sentence.matchAll(re(`\\b${sideWord}\\s+(?:has|have|had|holds?|keeps?)\\s+(?:a|an|the)\\s+((?:decisive|winning|overwhelming|crushing)|(?:clear|big|large|serious|significant|substantial)|(?:slight|small|tiny|modest|lasting|pleasant)?)\\s*(advantage|edge|plus)\\b`))) {
    const q = (m[2] || '').toLowerCase();
    const b = /decisive|winning|overwhelming|crushing/.test(q) ? 'winning' : /clear|big|large|serious|significant|substantial/.test(q) ? 'clearlyBetter' : 'better';
    push({ kind: 'eval', raw: m[0], span: [m.index!, m.index! + m[0].length], side: evalSideOf(m[1], user), value: b, detail: { phrase: m[0] } });
  }
  for (const m of sentence.matchAll(re(`\\b(?:the\\s+(?:position|ending|endgame|game|final position)|this(?:\\s+(?:position|ending|endgame))?|it)\\s+is\\s+(?:now\\s+|still\\s+|objectively\\s+|completely\\s+|dead\\s+|roughly\\s+|about\\s+)?(equal|level|balanced|drawn|a\\s+(?:dead\\s+)?draw|winning for (white|black)|lost for (white|black)|won for (white|black))\\b`))) {
    const w = m[1].toLowerCase();
    let band: string, side: Color | null = null;
    if (/^(equal|level|balanced)$/.test(w)) band = 'equal';
    else if (/draw/.test(w)) band = 'drawn';
    else if (m[2] || m[4]) { band = 'winning'; side = (m[2] ?? m[4]).toLowerCase() === 'white' ? 'w' : 'b'; }
    else { band = 'losing'; side = m[3].toLowerCase() === 'white' ? 'w' : 'b'; }
    push({ kind: 'eval', raw: m[0], span: [m.index!, m.index! + m[0].length], side, value: band, detail: { phrase: w } });
  }

  const terms = materialTerms(sentence);
  if (terms && terms.length) {
    const at = terms[0].at;
    push({ kind: 'material', raw: sentence.slice(at, at + 24), span: [at, at + 1], value: terms.reduce((a, x) => a + x.value, 0), side: nearestSide(sentence, at, user), detail: { form: 'state' } });
  }
  for (const m of sentence.matchAll(re(`\\b(?:(white|black|you|your opponent)\\s+)?(?:has\\s+|have\\s+|had\\s+|will\\s+|to\\s+)?(won|wins?|winning|nets?|netted|picks? up|picked up|grabs?|grabbed|collects?|lost|loses|lose|losing|drops?|dropped|gives? up|gave up|sacrifices?|sacrificed)\\s+(a|an|the|one|two|three|four|five|six|\\d)?\\s*(?:whole\\s+|clean\\s+|full\\s+|clear\\s+)?(pawns?|pieces?|exchange|minor piece|knight|bishop|rook|queen)\\b`))) {
    const unit = m[4].toLowerCase();
    if (MATERIAL_OBJECT.test(sentence.slice(m.index!, m.index! + m[0].length + 4)) && /winning|losing/i.test(m[2]) && /\bis\s+$/i.test(sentence.slice(0, m.index!))) continue;

    if (/\bthreat\w*\s+(?:\w+\s+)?$/i.test(sentence.slice(0, m.index!))) continue;
    if (out.some((c) => c.kind === 'material' && m.index! >= c.span[0] && m.index! < c.span[1])) continue;
    const n = m[3] ? NUM_WORD[m[3].toLowerCase()] ?? Number(m[3]) : 1;
    const base = MAT_UNIT[unit] ?? 0;
    const value = (unit.startsWith('pawn') ? base * n : base) * (/^(won|wins?|winning|nets?|netted|picks?|picked|grabs?|grabbed|collects?)/i.test(m[2]) ? 1 : -1);
    const side = m[1] ? evalSideOf(m[1], user) : nearestSide(sentence, m.index!, user);
    push({ kind: 'material', raw: m[0], span: [m.index!, m.index! + m[0].length], value, side, detail: { form: 'change', verb: m[2].toLowerCase() } });
  }

  for (const m of sentence.matchAll(re(`\\b(?:(white|black|you|your opponent)\\s+(?:has|have|had|is threatening|threatens)\\s+(?:a\\s+)?)?(forced\\s+)?mate\\s+in\\s+(\\d+|one|two|three|four|five|six|seven|eight|nine|ten)\\b`))) {
    const n = NUM_WORD[m[3].toLowerCase()] ?? Number(m[3]);
    push({ kind: 'mate', raw: m[0], span: [m.index!, m.index! + m[0].length], value: n, side: m[1] ? evalSideOf(m[1], user) : null, detail: { form: 'mateIn' } });
  }
  for (const m of sentence.matchAll(re(`\\b(white|black|you|your opponent)\\s+(?:has|have|had)\\s+(?:a\\s+)?forced\\s+mate\\b(?!\\s+in)`))) {
    push({ kind: 'mate', raw: m[0], span: [m.index!, m.index! + m[0].length], side: evalSideOf(m[1], user), detail: { form: 'forced' } });
  }
  for (const m of sentence.matchAll(re(`\\b(?:this|that|it)\\s+is\\s+(?:check)?mate\\b|\\bmate on the board\\b`))) {
    push({ kind: 'mate', raw: m[0], span: [m.index!, m.index! + m[0].length], detail: { form: 'onBoard' } });
  }

  for (const m of sentence.matchAll(re(`\\b(?:(white|black|you|your opponent)\\s+)?(?:is\\s+)?(?:threatens|threatening|threatened|threaten)\\s+(?:(?:check)?mate(?:\\s+(?:with|on|by)\\s+(?:${SAN_SUBJ}))?|to\\s+(?:win|take|capture|grab|pick up|trap)\\s+the\\s+${P}\\s+(?:on|at)\\s+${SQ}|${SAN_SUBJ})`))) {
    const side = m[1] ? evalSideOf(m[1], user) : null;
    if (m[6]) push({ kind: 'threat', raw: m[0], span: [m.index!, m.index! + m[0].length], side, value: 'capture', target: [m[7].toLowerCase()], detail: { type: LETTER_OF[m[6].toLowerCase()] } });
    else if (m[10]) push({ kind: 'threat', raw: m[0], span: [m.index!, m.index! + m[0].length], side, value: 'move', subject: sanSubject(m, 8) });
    else push({ kind: 'threat', raw: m[0], span: [m.index!, m.index! + m[0].length], side, value: 'mate', subject: m[4] ? sanSubject(m, 2) : undefined });
  }
  for (const m of sentence.matchAll(re(`\\b(?:mate threats?|threats? of (?:check)?mate|mating threats?)\\b`))) {
    if (out.some((c) => c.kind === 'threat' && c.span[0] <= m.index! && c.span[1] >= m.index!)) continue;
    push({ kind: 'threat', raw: m[0], span: [m.index!, m.index! + m[0].length], side: nearestSide(sentence, m.index!, user), value: 'mate' });
  }

  for (const m of sentence.matchAll(re(`\\b(\\d{1,2}):(\\d{2})(?::(\\d{2}))?\\b`))) {
    const secs = m[3] !== undefined ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : Number(m[1]) * 60 + Number(m[2]);
    push({ kind: 'clock', raw: m[0], span: [m.index!, m.index! + m[0].length], value: secs, side: clockSide(sentence, m.index!, user), detail: { form: 'time' } });
  }
  for (const m of sentence.matchAll(re(`\\b(\\d+)\\s*(seconds?|secs?|minutes?|mins?)\\b`))) {
    const secs = Number(m[1]) * (/^m/i.test(m[2]) ? 60 : 1);
    push({ kind: 'clock', raw: m[0], span: [m.index!, m.index! + m[0].length], value: secs, side: clockSide(sentence, m.index!, user), detail: { form: /spent|used|took|thought|burn/i.test(sentence.slice(Math.max(0, m.index! - 25), m.index!)) ? 'spent' : 'left' } });
  }
  for (const m of sentence.matchAll(re(`\\b(time trouble|time pressure|time scramble|low on time|short of time|flagged|on (?:the )?increment|long think|played instantly|in a hurry)\\b`))) {
    push({ kind: 'clock', raw: m[0], span: [m.index!, m.index! + m[0].length], value: m[1].toLowerCase(), side: clockSide(sentence, m.index!, user), detail: { form: 'qualitative' } });
  }

  for (const m of sentence.matchAll(/(?<![\w.:+\-−])([+\-−]?\d+(?:\.\d+)?)(?![\w:]|\.\d|\s*\.{1,3}\s*[KQRBNOa-h0])(\s*%|\s*(?:pawns?|centipawns?|cp)\b)?/g)) {
    const at = m.index!;
    if (out.some((c) => (c.kind === 'move' || c.kind === 'clock' || c.kind === 'mate' || c.kind === 'material') && at >= c.span[0] && at < c.span[1])) continue;
    if (/\b(?:move|moves|ply|plies|depth)\s*$/i.test(sentence.slice(0, at))) continue;

    if (/\b(?:lesson|chapter|step|question|part|exercise|section|page|round|figure|diagram|example|puzzle|option|level|tier|stage|phase|unit|no\.?|number|#)\s*$/i.test(sentence.slice(0, at))) continue;
    const after = sentence.slice(at + m[0].length);

    if ((/^\)/.test(after) && /\($/.test(sentence.slice(0, at))) || (/^\.\s/.test(after) && /^[\s*_#>(\-]*$/.test(sentence.slice(0, at)))) continue;
    if (/^\s*(?:st|nd|rd|th)\b/.test(sentence.slice(at + m[0].length))) continue;
    const txt = m[1].replace('−', '-');
    push({ kind: 'number', raw: m[0], span: [at, at + m[0].length], value: Number(txt), detail: { signed: /^[+-]/.test(txt), unit: (m[2] ?? '').trim() } });
  }

  for (const [mre, tag] of MOTIF_LEXICON) {
    for (const m of sentence.matchAll(new RegExp(mre.source, 'gi'))) {
      const at = m.index!;
      if (out.some((c) => (c.kind === 'pin' || c.kind === 'fork' || c.kind === 'hang' || c.kind === 'motif') && at >= c.span[0] && at < c.span[1])) continue;
      push({ kind: 'motif', raw: m[0], span: [at, at + m[0].length], value: tag });
    }
  }

  const seen = new Set<string>();
  const endgameTalk = ENDGAME_TALK.test(sentence);
  for (const [ore, name] of OPENING_SYNONYMS) {
    if (endgameTalk && (name === 'philidor' || name === 'benko')) continue;
    for (const m of sentence.matchAll(new RegExp(ore.source, 'gi'))) {
      const canon = name === '$knights' ? `${m[0].toLowerCase().split(/\s+/)[0]} knights` : name;
      if (seen.has(`${canon}@${m.index}`) || out.some((c) => c.kind === 'opening' && m.index! >= c.span[0] && m.index! < c.span[1])) continue;
      seen.add(`${canon}@${m.index}`);
      push({ kind: 'opening', raw: m[0], span: [m.index!, m.index! + m[0].length], value: canon });
    }
  }

  if (opts.results) for (const c of resultClaims(sentence)) push(c);

  for (const m of sentence.matchAll(re(`\\byou\\s+(?:often|tend to|usually|always|frequently|regularly|rarely|seldom|never|keep|habitually|typically|consistently)\\b|\\byour\\s+(?:habit|tendency|pattern|usual|recurring|typical)\\b|\\b(?:in|across)\\s+(?:many|most|several|a lot)\\s+of\\s+your\\s+games\\b|\\byou(?:'ve| have)\\s+(?:a habit|a tendency)\\b`))) {
    push({ kind: 'tendency', raw: m[0], span: [m.index!, m.index! + m[0].length], scope: 'actual' });
  }

  const threats = out.filter((c) => c.kind === 'threat');
  return out
    .filter((c) => c.kind !== 'move' || !threats.some((t) => c.span[0] >= t.span[0] && c.span[1] <= t.span[1]))
    .sort((a, b) => a.span[0] - b.span[0]);
}

function evalSideOf(word: string, user: Color | undefined): Color | null {
  const w = word.toLowerCase();
  if (w === 'white') return 'w';
  if (w === 'black') return 'b';
  if (w === 'you') return user ?? null;
  if (w === 'your opponent') return user ? (user === 'w' ? 'b' : 'w') : null;
  return null;
}

function nearestSide(sentence: string, at: number, user: Color | undefined): Color | null {
  const before = sentence.slice(0, at);
  let best: { at: number; side: Color | null } | null = null;
  for (const m of before.matchAll(/\b(white|black|your opponent|you)\b/gi)) {
    if (!best || m.index! >= best.at) best = { at: m.index!, side: evalSideOf(m[1], user) };
  }
  return best && at - best.at <= 60 ? best.side : null;
}

function clockSide(sentence: string, at: number, user: Color | undefined): Color | null {
  return nearestSide(sentence, at, user);
}

import { extractMoveRuns as extractMoveRunsLocal } from './tokens';
