const { app, BrowserWindow, Menu, dialog, shell } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const WIN = process.platform === 'win32';

if (process.env.CHESSLAB_USER_DATA) app.setPath('userData', path.resolve(process.env.CHESSLAB_USER_DATA));
const RES = app.isPackaged ? process.resourcesPath : path.resolve(__dirname, '../stage');
const CODE = path.join(RES, 'chesslab');
const SEED = path.join(RES, 'seed');
const NODE = path.join(RES, 'node', WIN ? 'node.exe' : 'node');
const ENGINE = path.join(RES, 'engine', WIN ? 'stockfish.exe' : 'stockfish');
const DATA = path.join(app.getPath('userData'), 'data');
const LOG = path.join(app.getPath('userData'), 'chesslab.log');
const FIRST_PORT = 4787;
const BACK = '#151716';

let win = null, server = null, port = 0, quitting = false, crashes = [];

function prepareData() {
  fs.mkdirSync(DATA, { recursive: true });
  const db = path.join(DATA, 'chesslab.db');
  if (!fs.existsSync(db)) {
    const tmp = `${db}.new`;
    fs.copyFileSync(path.join(SEED, 'chesslab.db'), tmp);
    fs.renameSync(tmp, db);
  }
  const stamp = path.join(DATA, 'content-version');
  let have = '';
  try { have = fs.readFileSync(stamp, 'utf8'); } catch {  }
  if (have !== app.getVersion()) {
    for (const d of ['courses', 'course_sources', 'openings']) {
      if (fs.existsSync(path.join(SEED, d))) fs.cpSync(path.join(SEED, d), path.join(DATA, d), { recursive: true, force: true });
    }
    fs.writeFileSync(stamp, app.getVersion());
  }
}

const free = (p) => new Promise((resolve) => {
  const s = net.createServer();
  s.once('error', () => resolve(false));
  s.listen(p, '127.0.0.1', () => s.close(() => resolve(true)));
});
async function pickPort() {
  for (let p = FIRST_PORT; p < FIRST_PORT + 40; p++) if (await free(p)) return p;
  throw new Error('no free port');
}

function startServer() {
  try { if (fs.statSync(LOG).size > 5e6) fs.renameSync(LOG, `${LOG}.old`); } catch {  }
  const log = fs.openSync(LOG, 'a');
  const env = { ...process.env, CHESSLAB_EDITION: 'app', CHESSLAB_DATA_DIR: DATA, STOCKFISH_PATH: ENGINE, PORT: String(port), CHESSLAB_HOST: '127.0.0.1', NODE_ENV: 'production', TSX_DISABLE_CACHE: '' };
  delete env.ELECTRON_RUN_AS_NODE; delete env.NODE_OPTIONS;
  server = spawn(NODE, ['--import', 'tsx', path.join(CODE, 'server', 'index.ts')], { cwd: CODE, env, stdio: ['ignore', log, log, 'ipc'], windowsHide: true });
  fs.closeSync(log);
  server.once('error', (e) => failed(e.message));
  server.once('exit', (code) => {
    server = null;
    if (quitting) return;
    crashes = [...crashes.filter((t) => Date.now() - t < 60_000), Date.now()];
    if (crashes.length > 3) failed(`The server stopped (${code}).`); else setTimeout(startServer, 800);
  });
}

async function serverUp(ms = 240_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { if ((await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) })).ok) return true; } catch {  }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

let told = false;
function failed(why) {
  if (told || quitting) return;
  told = true;
  if (process.env.CHESSLAB_HIDDEN) { fs.appendFileSync(LOG, `[app] ${why}\n`); app.exit(1); return; }
  dialog.showErrorBox('ChessLab could not start', `${why}\n\nStart it again. If that does not help, send the file\n${LOG}\nto the person you got ChessLab from.`);
  app.quit();
}

const here = (url) => url.startsWith(`http://127.0.0.1:${port}/`);
function openWindow() {
  win = new BrowserWindow({
    width: 1280, height: 860, minWidth: 380, minHeight: 560, backgroundColor: BACK, title: 'ChessLab',
    show: !process.env.CHESSLAB_HIDDEN, autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
  });
  win.on('closed', () => { win = null; });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (here(url)) return { action: 'allow', overrideBrowserWindowOptions: { backgroundColor: BACK, autoHideMenuBar: true } };
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => { if (!here(url)) { e.preventDefault(); if (/^https?:\/\//.test(url)) void shell.openExternal(url); } });
  void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(`<title>ChessLab</title><body style="margin:0;height:100vh;display:grid;place-items:center;background:${BACK};color:#cfd3d0;font:16px system-ui">Starting ChessLab. The first time takes a little longer.</body>`)}`);
}

function menu() {
  const update = { label: 'Check for Updates', click: () => checkUpdates(true) };
  const data = { label: 'Show Data Folder', click: () => shell.openPath(DATA) };
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ label: 'ChessLab', submenu: [{ role: 'about' }, update, data, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] }] : [{ label: 'ChessLab', submenu: [update, data, { type: 'separator' }, { role: 'quit' }] }]),
    { role: 'editMenu' },
    { label: 'View', submenu: [{ label: 'Back', accelerator: WIN ? 'Alt+Left' : 'Cmd+[', click: () => win?.webContents.navigationHistory.goBack() }, { role: 'reload' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    { role: 'windowMenu' },
  ]));
}

let later = null, checking = false;
async function checkUpdates(asked) {
  if (!app.isPackaged || checking) return;
  checking = true;
  let wanted = asked;
  const { autoUpdater } = require('electron-updater');
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.logger = null;
  try {
    const r = await autoUpdater.checkForUpdates();
    const next = r?.updateInfo?.version;
    if (!next || !r.isUpdateAvailable) { if (asked) void dialog.showMessageBox({ message: 'This is the newest ChessLab.', detail: `Version ${app.getVersion()}` }); return; }
    if (!asked && next === later) return;
    const a = await dialog.showMessageBox({ message: `ChessLab ${next} is out.`, detail: `You have ${app.getVersion()}. Your games, ratings and progress stay.`, buttons: ['Update', 'Later'], defaultId: 0, cancelId: 1 });
    if (a.response !== 0) { later = next; return; }
    wanted = true;
    autoUpdater.removeAllListeners('download-progress');
    autoUpdater.on('download-progress', (p) => win?.setProgressBar(p.percent / 100));
    await autoUpdater.downloadUpdate();
    win?.setProgressBar(-1);
    await stopServer();
    autoUpdater.quitAndInstall(false, true);
  } catch (e) {
    win?.setProgressBar(-1);
    if (wanted) void dialog.showMessageBox({ type: 'warning', message: 'The update did not work.', detail: 'Check the internet connection and try again.' });
    fs.appendFileSync(LOG, `[update] ${e?.message ?? e}\n`);
  } finally {
    checking = false;
  }
}

function stopServer() {
  quitting = true;
  const s = server;
  if (!s || s.exitCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const hard = setTimeout(() => { try { s.kill('SIGKILL'); } catch {  } resolve(); }, 6000);
    s.once('exit', () => { clearTimeout(hard); resolve(); });
    try { s.send('shutdown'); } catch { s.kill(); }
  });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.on('window-all-closed', () => app.quit());
  let stopped = false;
  app.on('before-quit', (e) => {
    if (stopped) return;
    e.preventDefault();
    void stopServer().then(() => { stopped = true; app.quit(); });
  });
  app.whenReady().then(async () => {
    menu();
    openWindow();
    try {
      prepareData();
      port = await pickPort();
      startServer();
    } catch (e) { failed(e.message); return; }
    if (!(await serverUp())) { failed('The server did not answer.'); return; }
    if (win) await win.loadURL(`http://127.0.0.1:${port}/${process.env.CHESSLAB_USER_DATA ? '?test=1' : ''}`);
    setTimeout(() => checkUpdates(false), 20_000);
    setInterval(() => checkUpdates(false), 6 * 3600_000);
  });
}
