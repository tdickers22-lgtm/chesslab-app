/** Puts everything the app carries into ./stage for one system:
 *    node scripts/stage.mjs --platform darwin|win32 --arch arm64|x64
 *  The server with its libraries, the official Node and Stockfish builds (their
 *  checksums are in versions.json) and the content package of this repo. */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const platform = arg('platform', process.platform), arch = arg('arch', process.arch), key = `${platform}-${arch}`;
const V = JSON.parse(fs.readFileSync('versions.json', 'utf8'));
const WIN = process.platform === 'win32';
const sh = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { stdio: 'inherit', shell: WIN && /^(npm|npx)$/.test(cmd), ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')}: ${r.status ?? r.error}`);
};
const TAR = WIN ? `${process.env.SystemRoot}\\System32\\tar.exe` : 'tar';

async function download({ url, sha256 }) {
  fs.mkdirSync('downloads', { recursive: true });
  const file = path.join('downloads', `${sha256.slice(0, 12)}-${url.split('/').pop()}`);
  const good = () => fs.existsSync(file) && createHash('sha256').update(fs.readFileSync(file)).digest('hex') === sha256;
  if (!good()) {
    console.log(`downloading ${url}`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    if (!good()) throw new Error(`${url}: not the file we expect`);
  }
  return file;
}
function unpack(file, to) { fs.rmSync(to, { recursive: true, force: true }); fs.mkdirSync(to, { recursive: true }); sh(TAR, ['-xf', path.resolve(file), '-C', path.resolve(to)]); }
const find = (dir, test) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) if (e.isFile() && test(e.name)) return path.join(e.parentPath, e.name);
  throw new Error(`nothing fits in ${dir}`);
};

fs.rmSync('stage', { recursive: true, force: true });
fs.mkdirSync('stage/chesslab', { recursive: true });

// the server and its libraries
if (!fs.existsSync('web/dist/index.html')) throw new Error('npm run web first');
for (const d of ['server', 'shared', 'data', 'web/dist', 'scripts', 'tsconfig.json']) fs.cpSync(d, path.join('stage/chesslab', d), { recursive: true });
fs.writeFileSync('stage/chesslab/package.json', JSON.stringify({ name: 'chesslab-server', version: '1.0.0', private: true, type: 'module', dependencies: V.server }, null, 2));
sh('npm', ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', `--os=${platform}`, `--cpu=${arch}`], { cwd: 'stage/chesslab' });
const sql = 'stage/chesslab/node_modules/better-sqlite3';
unpack(await download(V.sqlite[key]), 'downloads/sqlite');
fs.mkdirSync(`${sql}/build/Release`, { recursive: true });
fs.copyFileSync(find('downloads/sqlite', (n) => n === 'better_sqlite3.node'), `${sql}/build/Release/better_sqlite3.node`);
for (const d of [`${sql}/deps`, `${sql}/src`]) fs.rmSync(d, { recursive: true, force: true });
for (const d of fs.readdirSync('stage/chesslab/node_modules/pdfjs-dist')) if (!['wasm', 'standard_fonts', 'package.json', 'LICENSE'].includes(d)) fs.rmSync(`stage/chesslab/node_modules/pdfjs-dist/${d}`, { recursive: true, force: true });
fs.rmSync('stage/chesslab/node_modules/@napi-rs', { recursive: true, force: true });
fs.rmSync('stage/chesslab/node_modules/.bin', { recursive: true, force: true });

// Node and Stockfish, as their makers publish them
fs.mkdirSync('stage/node');
unpack(await download(V.node[key]), 'downloads/node');
fs.copyFileSync(find('downloads/node', (n) => n === (platform === 'win32' ? 'node.exe' : 'node')), `stage/node/${platform === 'win32' ? 'node.exe' : 'node'}`);
fs.copyFileSync(find('downloads/node', (n) => n === 'LICENSE'), 'stage/node/LICENSE');
fs.mkdirSync('stage/engine');
unpack(await download(V.stockfish[key]), 'downloads/engine');
const engine = `stage/engine/stockfish${platform === 'win32' ? '.exe' : ''}`;
fs.copyFileSync(find('downloads/engine', (n) => /^stockfish-(macos|windows)/.test(n)), engine);
fs.copyFileSync(find('downloads/engine', (n) => n === 'Copying.txt'), 'stage/engine/Copying.txt');
if (!WIN) { fs.chmodSync(engine, 0o755); fs.chmodSync('stage/node/node' + (platform === 'win32' ? '.exe' : ''), 0o755); }

// puzzles, courses and books
if (process.env.CHESSLAB_SEED) fs.cpSync(process.env.CHESSLAB_SEED, 'stage/seed', { recursive: true });
else unpack(await download(V.content), 'stage/seed');
if (fs.existsSync('stage/seed/books')) { fs.cpSync('stage/seed/books', 'stage/chesslab/web/dist/books', { recursive: true }); fs.rmSync('stage/seed/books', { recursive: true }); }
// a book of the shelf without its files would be a dead link, and none may go out without its licence
const missing = JSON.parse(fs.readFileSync('web/src/pages/books/shelf.json', 'utf8')).flatMap((slug) => ['pdf', 'jpg', 'licence.json'].map((x) => `${slug}.${x}`)).filter((f) => !fs.existsSync(`stage/chesslab/web/dist/books/${f}`));
if (missing.length) throw new Error(`the content package is older than the shelf, these are missing: ${missing.join(', ')}`);
console.log(`stage is ready for ${key}`);
