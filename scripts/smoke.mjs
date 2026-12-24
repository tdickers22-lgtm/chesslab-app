/** Starts the packaged app without a window, in a data folder of its own, and
 *  checks what a new player needs:
 *    node scripts/smoke.mjs <path of the program> [chess.com name] */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [program, name] = process.argv.slice(2);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chesslab-smoke-'));
const app = spawn(program, [], { env: { ...process.env, CHESSLAB_USER_DATA: dir, CHESSLAB_HIDDEN: '1' }, stdio: 'inherit' });
let gone = false;
app.once('exit', () => { gone = true; });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const log = () => { try { return fs.readFileSync(path.join(dir, 'chesslab.log'), 'utf8').slice(-3000); } catch { return '(no log)'; } };

let base = '';
async function find() {
  for (let i = 0; i < 180 && !gone; i++) {
    for (let p = 4787; p < 4827; p++) {
      if (!log().includes(String(p))) continue;
      try { if ((await fetch(`http://127.0.0.1:${p}/api/health`)).ok) { base = `http://127.0.0.1:${p}`; return; } } catch { /* not yet */ }
    }
    await wait(500);
  }
  throw new Error('the server did not come up');
}
const get = async (p) => { const r = await fetch(base + p); return { status: r.status, body: (r.headers.get('content-type') ?? '').includes('json') ? await r.json() : await r.text() }; };
const post = async (p, body) => { const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
let bad = 0;
const check = (what, ok, more = '') => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${more ? ` (${more})` : ''}`); };

try {
  const t0 = Date.now();
  await find();
  check('server is up', true, `${((Date.now() - t0) / 1000).toFixed(1)} s, ${base}`);
  const page = await get('/');
  check('page', page.status === 200 && /<div id="root"/.test(page.body));
  const first = await get('/api/player');
  check('asks for a name', first.status === 200 && first.body.app === true && !first.body.name);
  if (name) {
    const saved = await post('/api/player', { name });
    check('name is saved', saved.status === 200, JSON.stringify(saved.body).slice(0, 160));
    let p = null;
    for (let i = 0; i < 120; i++) { p = (await get('/api/player')).body; if (p.analysed >= 2) break; await wait(1000); }
    check('games come in', p.import.games > 0, `${p.import.games} games`);
    check('Stockfish analyses them', p.analysed >= 2, `${p.analysed} after ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
} catch (e) { check(e.message, false); }
if (bad) console.log(log());
app.kill();
for (let i = 0; i < 40 && !gone; i++) await wait(250);
check('closes', gone);
await wait(1000);
try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch { /* a temp folder */ }
process.exit(bad ? 1 : 0);
