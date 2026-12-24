import fs from 'node:fs';
import path from 'node:path';
import { playerName, playerNames, setPlayer } from '../shared/identity';
import { resolveDataDir } from './db/paths';

export const playerPath = (dir: string = resolveDataDir()): string => path.join(dir, 'player.json');

export const NAME_RE = /^[A-Za-z0-9_-]{3,25}$/;

export function readPlayer(file: string = playerPath()): string[] {
  try {
    const doc = JSON.parse(fs.readFileSync(file, 'utf8')) as { names?: unknown };
    return Array.isArray(doc.names) ? doc.names.filter((n): n is string => typeof n === 'string' && NAME_RE.test(n)) : [];
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') console.error(`[player] ${file} cannot be read:`, (err as Error).message);
    return [];
  }
}

export function loadPlayer(env: NodeJS.ProcessEnv = process.env): void {
  const forced = (env.CHESSLAB_PLAYER ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  setPlayer(forced.length ? forced : readPlayer());
}

export function savePlayer(name: string): void {
  if (!NAME_RE.test(name)) throw new Error('not a chess.com name');
  const list = [name, ...playerNames().filter((n) => n.toLowerCase() !== name.toLowerCase())];
  const file = playerPath(), tmp = `${file}.tmp-${process.pid}`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(tmp, `${JSON.stringify({ names: list }, null, 2)}\n`);
  fs.renameSync(tmp, file);
  setPlayer(list);
}

export { playerName, playerNames };

loadPlayer();
