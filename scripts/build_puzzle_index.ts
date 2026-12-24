import path from 'node:path';
import { assertDbAllowed, DATA_DIR, DB_PATH } from '../server/db/paths';
import { buildPuzzleIndex } from '../server/model/puzzleIndexBuild';

assertDbAllowed();
const r = buildPuzzleIndex(DB_PATH, path.join(DATA_DIR, 'puzzle-index.db'), (s) => console.log(s));
console.log(`puzzle-index.db: ${r.puzzles.toLocaleString('en-US')} puzzles, ${r.themes} themes, ${r.openings} openings, ${(r.bytes / 1e6).toFixed(0)} MB in ${(r.ms / 1000).toFixed(1)} s`);
