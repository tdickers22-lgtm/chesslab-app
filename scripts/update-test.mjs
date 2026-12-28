/** Lets an installed ChessLab update itself, without a window, and checks that
 *  the new version is in place after it was closed:
 *    node scripts/update-test.mjs <program> <folder with latest.yml and the installer>
 *  The app thinks it is an old version and finds the update on this computer. */
import { spawn, spawnSync } from 'node:child_process';
import { _electron } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const [program, folder] = process.argv.slice(2);
const t0 = Date.now();
const say = (...a) => console.log(`${((Date.now() - t0) / 1000).toFixed(0)}s`, ...a);
const server = http.createServer((q, r) => {
  const f = path.join(folder, path.basename(new URL(q.url, 'http://x').pathname));
  if (!fs.existsSync(f)) { r.writeHead(404).end(); return; }
  r.writeHead(200, { 'Content-Length': fs.statSync(f).size });
  if (q.method === 'HEAD') r.end(); else fs.createReadStream(f).pipe(r);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const url = `http://127.0.0.1:${server.address().port}`;
const stamp = () => { try { const s = fs.statSync(program); return `${s.ino} ${s.birthtimeMs} ${s.ctimeMs}`; } catch { return ''; } };
const old = stamp();

// the usual data folder: the installer starts the new copy without this window's settings
const env = { ...process.env, CHESSLAB_HIDDEN: '1' };
const data = path.join(process.env.APPDATA ?? path.join(os.homedir(), 'Library/Application Support'), 'ChessLab');
if (fs.existsSync(path.join(data, 'data'))) { console.error('a ChessLab with data is here, this test is for a clean computer'); process.exit(1); }
const running = (name) => (spawnSync('tasklist', ['/FI', `IMAGENAME eq ${name}`, '/NH'], { encoding: 'utf8' }).stdout ?? '').includes(name);
const app = await _electron.launch({ executablePath: program, args: [], env, timeout: 90_000 });
let gone = false;
app.process().once('exit', (c) => { gone = true; say('closed', c); });
await app.evaluate(({ app, dialog }, url) => {
  const { autoUpdater } = process.getBuiltinModule('node:module').createRequire(`${app.getAppPath()}/desktop/main.cjs`)('electron-updater');
  globalThis.__log = [];
  dialog.showMessageBox = async (a, b) => { __log.push(`says: ${(b ?? a).message}`); return { response: 1 }; };
  autoUpdater.currentVersion = new autoUpdater.currentVersion.constructor('1.0.0');
  autoUpdater.setFeedURL({ provider: 'generic', url });
  for (const e of ['update-available', 'update-not-available', 'update-downloaded', 'error']) autoUpdater.on(e, (x) => __log.push(`${e} ${x?.version ?? x?.message ?? ''}`));
}, url);
let n = 0, log = [];
const read = async () => { try { log = await app.evaluate(() => __log); for (; n < log.length; n++) say(log[n]); } catch { /* closed */ } };
for (let i = 0; i < 360 && !gone && !log.some((l) => /^(update-downloaded|update-not-available|error)/.test(l)); i++) { await read(); await new Promise((r) => setTimeout(r, 500)); }
const down = log.some((l) => l.startsWith('update-downloaded'));
await new Promise((r) => setTimeout(r, 10_000));
await read();
say('closing it');
await app.evaluate(({ app }) => app.quit()).catch(() => {});
for (let i = 0; i < 60 && !gone; i++) await new Promise((r) => setTimeout(r, 500));
// somebody opens it again while the installer is at work: the moment the new program file is there
const at = () => running('ChessLab-win-x64.exe');
for (let i = 0; i < 60 && !at(); i++) await new Promise((r) => setTimeout(r, 250));
say('installer at work', at());
let early = '';
for (let i = 0; i < 600 && !early; i++) {
  const there = stamp();
  if (there && there !== old) {
    if (!at()) break;
    early = await new Promise((r) => { const p = spawn(program, [], { env }); p.once('error', (e) => r(e.message)); p.once('exit', (c) => r(`closed itself (${c})`)); setTimeout(() => { p.kill(); r('STAYED OPEN'); }, 20_000); });
  } else await new Promise((r) => setTimeout(r, 100));
}
say('opened too early:', early || 'no moment for it, the program came last');
for (let i = 0; i < 240 && running('ChessLab-win-x64.exe'); i++) await new Promise((r) => setTimeout(r, 1000));
say('installer done');
await new Promise((r) => setTimeout(r, 12_000));
const fresh = stamp() !== '' && stamp() !== old;
const stays = !running('ChessLab.exe');
let log2 = '';
try { log2 = fs.readFileSync(path.join(data, 'chesslab.log'), 'utf8').split('\n').filter((l) => l.startsWith('[update]') || l.startsWith('[app]')).join(' '); } catch { /* none */ }
say('log', log2);
say(down ? 'ok   the update came down' : 'FAIL no update came down');
say(gone ? 'ok   it closed' : 'FAIL it did not close');
say(fresh ? 'ok   a new copy is in place' : 'FAIL the old copy is still there');
say(stays ? 'ok   it stays closed' : 'FAIL it opened again by itself');
const told = !early || /wait/.test(log2);
say(told ? 'ok   nobody can open half a copy' : 'FAIL nothing was said about being too early');
server.close();
process.exit(down && gone && fresh && stays && told ? 0 : 1);
