import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, REPO_DATA_DIR } from '../db/paths';
import { expectedPoints } from '../../shared/parity/expected';

export type BankKind = 'quiet' | 'two' | 'defend';

export type Scored = [uci: string, cp: number];
interface Base {
  id: string;

  i: number;

  men: number; no: number;

  game?: string; ply?: number;

  n?: number;
}
export interface QuietItem extends Base { kind: 'quiet';  fen: string; last: string; lines: Scored[] }
export interface TwoItem extends Base {
  kind: 'two'; fen: string; src: 'own' | 'puzzle' | 'master';

  a: Scored;

  b: Scored;
  bad: boolean;

  after: { a: string[]; b: string[] };

  like?: string;
}
export interface DefendItem extends Base { kind: 'defend'; fen: string; last: string; his: string; lines: Scored[] }
export type BankItem = QuietItem | TwoItem | DefendItem;

const RATINGS = [1000, 1500, 2000, 2400];
const worst = (f: (rating: number) => boolean): boolean => RATINGS.every(f);

export interface Limits {

  many: number; near: number;

  even: [number, number];

  loses: number; left: number;

  safe: number;

  down: number; holds: number;

  few: number; gap: number;
}
export const RULE: Limits = { many: 4, near: 0.04, even: [0.22, 0.82], loses: 0.15, left: 0.5, safe: 0.05, down: -150, holds: -150, few: 2, gap: 0.08 };
export const BUILD: Limits = { many: 5, near: 0.025, even: [0.28, 0.76], loses: 0.2, left: 0.45, safe: 0.025, down: -190, holds: -110, few: 2, gap: 0.12 };

const points = (cp: number, rating: number) => expectedPoints(cp, rating);

export function isQuiet(lines: readonly Scored[], swing: readonly number[], l: Limits = RULE): boolean {
  if (lines.length < l.many || swing.some((s) => s >= 1)) return false;
  return worst((r) => {
    const best = points(lines[0][1], r);
    return best >= l.even[0] && best <= l.even[1] && lines.filter(([, cp]) => best - points(cp, r) <= l.near).length >= l.many;
  });
}

export const goodMoves = (lines: readonly Scored[], l: Limits = RULE): string[] =>
  lines.filter(([, cp]) => worst((r) => points(lines[0][1], r) - points(cp, r) <= l.near)).map(([u]) => u);

export function twoClass(best: number, a: number, b: number, l: Limits = RULE): 'bad' | 'fine' | null {
  const loss = (cp: number, r: number) => points(best, r) - points(cp, r);
  if (a <= l.holds || !worst((r) => loss(a, r) <= l.safe)) return null;
  if (b > l.holds && worst((r) => loss(b, r) <= l.safe)) return 'fine';
  if (b <= l.down && worst((r) => loss(b, r) >= l.loses && points(b, r) <= l.left)) return 'bad';
  return null;
}

export function isDefence(lines: readonly Scored[], l: Limits = RULE): boolean {
  if (lines.length <= l.few) return false;
  return [1500, 2000].every((r) => {
    const best = points(lines[0][1], r), by = lines.map(([, cp]) => best - points(cp, r));
    const hold = by.filter((d) => d <= l.near).length;
    return best >= 0.22 && best <= 0.52 && hold <= l.few && by[hold] >= l.gap;
  });
}

export const GENERAL_DIR = path.join(REPO_DATA_DIR, 'banks');
export const OWN_DIR = path.join(DATA_DIR, 'banks');
export const bankFile = (kind: BankKind, own: boolean): string => path.join(own ? OWN_DIR : GENERAL_DIR, `${own ? 'own-' : ''}${kind}.jsonl`);

export function readBank<T extends BankItem>(file: string): T[] {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const out: T[] = [];

  for (const line of text.split('\n')) if (line) { try { out.push(JSON.parse(line) as T); } catch {  } }
  return out;
}

const kept = new Map<string, { mtime: number; items: BankItem[]; byId: Map<string, BankItem> }>();

function loaded(file: string) {
  let mtime = 0;
  try { mtime = fs.statSync(file).mtimeMs; } catch {  }
  let k = kept.get(file);
  if (!k || k.mtime !== mtime) {
    const items = mtime ? readBank(file) : [];
    k = { mtime, items, byId: new Map(items.map((x) => [x.id, x])) };
    kept.set(file, k);
  }
  return k;
}
type Of<K extends BankKind> = Extract<BankItem, { kind: K }>;
export const bank = <K extends BankKind>(kind: K, own: boolean): Of<K>[] => loaded(bankFile(kind, own)).items as Of<K>[];
export function bankItem<K extends BankKind>(kind: K, id: string): Of<K> | null {
  return (loaded(bankFile(kind, true)).byId.get(id) ?? loaded(bankFile(kind, false)).byId.get(id) ?? null) as Of<K> | null;
}
