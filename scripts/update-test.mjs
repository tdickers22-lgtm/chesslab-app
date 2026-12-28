/** Lets an installed ChessLab update itself, without a window, and checks that
 *  the new version is in place after it was closed:
 *    node scripts/update-test.mjs <program> <folder with latest.yml and the installer>
 *  The app thinks it is an old version and finds the update on this computer. */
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

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'chesslab-update-'));
const app = await _electron.launch({ executablePath: program, args: [], env: { ...process.env, CHESSLAB_USER_DATA: data, CHESSLAB_HIDDEN: '1' }, timeout: 90_000 });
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
let fresh = false;
for (let i = 0; i < 240 && !fresh; i++) { await new Promise((r) => setTimeout(r, 1000)); const s = stamp(); fresh = s !== '' && s !== old; }
await new Promise((r) => setTimeout(r, 15_000)); // the installer writes the last files
say(down ? 'ok   the update came down' : 'FAIL no update came down');
say(gone ? 'ok   it closed' : 'FAIL it did not close');
say(fresh ? 'ok   a new copy is in place' : 'FAIL the old copy is still there');
server.close();
process.exit(down && gone && fresh ? 0 : 1);
