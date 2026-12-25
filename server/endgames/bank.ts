import fs from 'node:fs';
import path from 'node:path';
import { REPO_DATA_DIR } from '../db/paths';
import { ENDGAME_GROUPS, FAMILIES, familyById, type EndgameFamily, type EndgameGoal } from '../../shared/endgames';
import { ITEM_RD } from '../model/itemScale';
import type { Named } from '../model/itemEstimates';

type Row = [id: string, board: string, answer: 0 | 1, naive: number, share: number, only: number, len: number, dist: number, est: number, way?: string];
export interface BankItem { id: string; family: string; goal: EndgameGoal; board: string; black: boolean; answer: 0 | 1; len: number; dist: number; est: number; way?: string[] }

export interface MasterItem { id: string; fen: string; goal: 'W' | 'H'; est: number; players: string; event: string | null; year: string | null; played: string }

const DIR = process.env.CHESSLAB_ENDGAMES || path.join(REPO_DATA_DIR, 'endgames');
const read = <T>(name: string): T | null => { try { return JSON.parse(fs.readFileSync(path.join(DIR, `${name}.json`), 'utf8')) as T; } catch (e) { console.error(`[endgames] ${name}.json: ${(e as Error).message}`); return null; } };

let items: Map<string, BankItem> | null = null, families: Map<string, BankItem[]>;

function all(): Map<string, BankItem> {
  if (items) return items;
  items = new Map(); families = new Map(FAMILIES.map((f) => [f.id, []]));
  for (const g of ENDGAME_GROUPS) {
    for (const [family, goals] of Object.entries(read<{ families: Record<string, Record<string, Row[]>> }>(g.id)?.families ?? {})) {
      for (const [goal, rows] of Object.entries(goals)) for (const [id, b, answer, , , , len, dist, est, way] of rows) {
        const x: BankItem = { id, family, goal: goal as EndgameGoal, board: b.split(' ')[0], black: b.endsWith(' b'), answer, len, dist, est, ...(way && { way: way.split(' ') }) };
        items.set(id, x); families.get(family)?.push(x);
      }
    }
  }
  return items;
}
export const familyItems = (family: string): readonly BankItem[] => { all(); return families.get(family) ?? []; };
export const bankItem = (id: string): BankItem | undefined => all().get(id);
let masters: Map<string, MasterItem> | null = null;
export const masterItems = (): Map<string, MasterItem> => (masters ??= new Map((read<{ items: MasterItem[] }>('master')?.items ?? []).map((x) => [x.id, x])));

const flip = (p: string) => p.replace(/[a-z]/gi, (c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase()));

export function dealt(x: Pick<BankItem, 'board' | 'black'>, way: number): { fen: string;  side: 'white' | 'black' } {
  let rows = x.board.split('/');
  if (way & 1) rows = rows.map((r) => [...r].reverse().join(''));
  if (way & 2) rows = rows.reverse().map(flip);
  return { fen: `${rows.join('/')} ${x.black !== !!(way & 2) ? 'b' : 'w'} - - 0 1`, side: way & 2 ? 'black' : 'white' };
}
const FILES = 'abcdefgh';

const dealtMove = (uci: string, way: number) => uci.replace(/([a-h])([1-8])/g, (_, f: string, r: string) => `${way & 1 ? FILES[7 - FILES.indexOf(f)] : f}${way & 2 ? 9 - Number(r) : r}`);
let ways: Map<string, string[]> | null = null;

export function restOfWay(drill: string, moves: readonly string[]): string[] | null {
  if (!ways) {
    ways = new Map();
    for (const x of all().values()) if (x.way) for (let way = 0; way < 4; way++) ways.set(`${x.goal} ${dealt(x, way).fen}`, x.way.map((m) => dealtMove(m, way)));
  }
  const line = ways.get(drill);
  return line && moves.length < line.length && moves.every((m, i) => m === line[i]) ? line.slice(moves.length) : null;
}

export function parseBankRef(ref: string): { item: BankItem; way: number } | null {
  const m = /^([0-9a-f]{10})\.([0-3])$/.exec(ref), item = m && bankItem(m[1]);
  return item ? { item, way: Number(m![2]) } : null;
}

export const bankNamed = (x: { id: string; est: number }): Named => ({ name: `e:${x.id}`, item: { rating: x.est, rd: ITEM_RD } });
export const familyOf = (x: BankItem): EndgameFamily => familyById(x.family)!;
