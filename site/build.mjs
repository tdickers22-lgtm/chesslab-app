import { build, transform } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? path.resolve(process.argv[i + 1]) : d; };
const HERE = import.meta.dirname, SRC = arg('src', path.resolve(HERE, '..')), OUT = path.resolve(process.argv[2]), SEED = arg('seed', null), PACK = arg('pack', null);
const S = path.join(HERE, 'shims');
const BUILTIN = { fs: 'fs', 'fs/promises': 'fs', path: 'path', events: 'events', child_process: 'child_process', crypto: 'hash', async_hooks: 'als', os: 'node', url: 'node', util: 'node', zlib: 'node', http: 'node', https: 'node', net: 'node', dns: 'node', readline: 'node', worker_threads: 'node', stream: 'node', express: 'express', 'better-sqlite3': 'sqlite', ws: 'node' };
const features = fs.readdirSync(path.join(SRC, 'server/features')).filter((f) => f.endsWith('.feature.ts')).sort();

const browser = {
  name: 'browser', setup(b) {
    b.onResolve({ filter: /^chesslab-server$/ }, () => ({ path: path.join(SRC, 'server/index.ts') }));
    b.onResolve({ filter: /^(node:)?[a-z0-9_-]+(\/promises)?$/ }, (a) => { const n = BUILTIN[a.path.replace(/^node:/, '')]; if (n) return { path: path.join(S, `${n}.ts`) }; if (a.path.startsWith('node:')) return { errors: [{ text: `no browser version of ${a.path}` }] }; return undefined; });
    b.onResolve({ filter: /^(buffer|@sqlite\.org\/sqlite-wasm)$/ }, (a) => (a.pluginData === 'own' ? undefined : b.resolve(a.path, { resolveDir: HERE, kind: 'import-statement', pluginData: 'own' })));

    b.onLoad({ filter: /\.tsx?$/ }, async (a) => {
      if (!a.path.startsWith(SRC) || a.path.includes('node_modules') || a.path.startsWith(HERE)) return undefined;
      let text = fs.readFileSync(a.path, 'utf8');
      const at = `/app/${path.relative(SRC, a.path)}`;
      if (at === '/app/server/features/loader.ts') {
        const list = features.map((f) => `${JSON.stringify(f)}: () => import('./${f.replace(/\.ts$/, '')}')`).join(', ');
        text = text.replace(/import\(pathToFileURL\(path\.join\(dir, file\)\)\.href\)/, '__features[file]()').replace(/^export function featureFiles\([^)]*\)[^{]*\{/m, (m) => `${m} return Object.keys(__features);`) + `\nconst __features: Record<string, () => Promise<any>> = { ${list} };\n`;
        if (!text.includes('__features[file]()')) throw new Error('the feature loader has changed');
      }
      text = text.replaceAll('import.meta.url', JSON.stringify(`file://${at}`)).replaceAll('import.meta.dirname', JSON.stringify(path.dirname(at)));

      if (at === '/app/server/index.ts') return { contents: text, loader: 'ts', resolveDir: path.dirname(a.path) };
      const { code } = await transform(text, { loader: a.path.endsWith('x') ? 'tsx' : 'ts', target: 'es2022', supported: { 'async-await': false, 'async-generator': false, 'for-await': false }, sourcefile: a.path });
      return { contents: code, loader: 'js', resolveDir: path.dirname(a.path) };
    });
  },
};
const createRequire = (await import('node:module')).createRequire;
const T = Date.now(), step = (s) => console.log(`${((Date.now() - T) / 1000).toFixed(1)} s ${s}`);
fs.rmSync(OUT, { recursive: true, force: true });

const { build: pages } = await import(createRequire(path.join(SRC, 'package.json')).resolve('vite'));
await pages({ root: path.join(SRC, 'web'), logLevel: 'warn', define: { __CHESSLAB_SITE__: 'true' }, build: { outDir: OUT, emptyOutDir: true } });
step('pages');
for (const f of ['voice-capture.js']) if (!fs.existsSync(path.join(OUT, f))) throw new Error(`${f} is missing`);
const DIR = path.join(OUT, 'site/new');
fs.mkdirSync(DIR, { recursive: true });
let puzzles = null;
if (PACK) {
  fs.mkdirSync(path.join(OUT, 'site/data'));
  const put = (f) => { const b = fs.readFileSync(path.join(PACK, f)), name = `/site/data/${f.replace(/\.db\.gz$/, '')}-${createHash('sha256').update(b).digest('hex').slice(0, 10)}.bin`; fs.writeFileSync(path.join(OUT, name), b); return name; };
  const db = put('puzzles.db.gz'), index = put('puzzle-index.db.gz');
  puzzles = { id: `${db} ${index}`, db, index, bytes: fs.statSync(path.join(OUT, db)).size };
}
const common = { bundle: true, minify: !process.argv.includes('--plain'), legalComments: 'none', logLevel: 'warning', nodePaths: [path.join(SRC, 'node_modules')] };
const r = await build({ ...common, entryPoints: { worker: path.join(HERE, 'worker.ts') }, outdir: DIR, format: 'esm', splitting: true, platform: 'browser', target: 'es2022', define: { 'process.env.NODE_ENV': '"production"', __CHESSLAB_SITE__: 'true', __PUZZLES__: JSON.stringify(puzzles) }, plugins: [browser], metafile: true });
await build({ ...common, entryPoints: [path.join(HERE, 'page.ts')], outfile: path.join(DIR, 'page.js'), format: 'iife', target: 'es2022' });
step(`worker, ${Math.round(Object.values(r.metafile.outputs).reduce((n, o) => n + o.bytes, 0) / 1024)} KB`);

const files = {};
const take = (dir, to, test = () => true) => { for (const e of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true, recursive: true }) : []) { const f = path.join(e.parentPath, e.name); if (!e.isFile() || !test(f)) continue; let b = fs.readFileSync(f); if (b[0] === 0x1f && b[1] === 0x8b) b = gunzipSync(b); const name = `${to}/${path.relative(dir, f)}`, text = b.toString('utf8'); if (Buffer.from(text).equals(b)) files[name] = text; else files[`${name}.b64`] = b.toString('base64'); } };
const plain = (f) => /\.(sql|json|txt|gz|md)$/.test(f) && !/__tests__|node_modules/.test(f);
take(path.join(SRC, 'server'), '/app/server', plain); take(path.join(SRC, 'shared'), '/app/shared', plain);

for (const d of ['banks', 'endgames']) take(path.join(SRC, 'data', d), `/app/data/${d}`);
if (SEED) for (const d of ['courses', 'course_sources', 'openings']) take(path.join(SEED, d), `/data/${d}`);
fs.writeFileSync(path.join(DIR, 'files.json'), JSON.stringify(files));
step(`${Object.keys(files).length} files, ${Math.round(fs.statSync(path.join(DIR, 'files.json')).size / 1024)} KB`);

const own = path.join(HERE, 'node_modules/@sqlite.org/sqlite-wasm/dist');
fs.copyFileSync(path.join(own, 'sqlite3.wasm'), path.join(DIR, 'sqlite3.wasm'));
const sf = path.join(SRC, 'web/pocket-assets');
fs.copyFileSync(path.join(sf, 'stockfish-19-lite-single.js'), path.join(DIR, 'stockfish.js'));
fs.copyFileSync(path.join(sf, 'stockfish-19-lite-single.wasm'), path.join(DIR, 'stockfish.wasm'));
for (const f of ['stockfish-license.txt', 'stockfish-source.txt']) fs.copyFileSync(path.join(sf, f), path.join(DIR, f));

fs.rmSync(path.join(OUT, 'books'), { recursive: true, force: true });
if (SEED && fs.existsSync(path.join(SEED, 'books'))) fs.cpSync(path.join(SEED, 'books'), path.join(OUT, 'books'), { recursive: true });
fs.cpSync(path.join(SRC, 'node_modules/pdfjs-dist/wasm'), path.join(OUT, 'pdfjs/wasm'), { recursive: true }); fs.cpSync(path.join(SRC, 'node_modules/pdfjs-dist/standard_fonts'), path.join(OUT, 'pdfjs/standard_fonts'), { recursive: true });

const id = createHash('sha256').update(fs.readdirSync(DIR).sort().map((f) => createHash('sha256').update(fs.readFileSync(path.join(DIR, f))).digest('hex')).join()).digest('hex').slice(0, 10);
fs.renameSync(DIR, path.join(OUT, 'site', id));
const index = path.join(OUT, 'index.html');
const at = process.argv.indexOf('--url') > 0 ? process.argv[process.argv.indexOf('--url') + 1].replace(/\/+$/, '') : '';
const head = fs.readFileSync(path.join(HERE, 'head.html'), 'utf8').trim().replaceAll('{ID}', id).replaceAll('{URL}', at);
fs.writeFileSync(index, fs.readFileSync(index, 'utf8').replace(/<title>[^<]*<\/title>/, '').replace(/<head>/i, `<head>\n    ${head}`));
for (const f of fs.readdirSync(path.join(HERE, 'public'))) fs.copyFileSync(path.join(HERE, 'public', f), path.join(OUT, f));

fs.copyFileSync(index, path.join(OUT, '404.html'));
const reg = await build({ entryPoints: [path.join(SRC, 'shared/routes.ts')], bundle: true, write: false, format: 'esm', platform: 'neutral', logLevel: 'warning', define: { __CHESSLAB_SITE__: 'true' } });
const { ROUTES } = await import(`data:text/javascript;base64,${Buffer.from(reg.outputFiles[0].contents).toString('base64')}`);
for (const { path: r } of ROUTES) { if (r === '/' || r.includes(':')) continue; const f = path.join(OUT, `${r.slice(1)}.html`); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.copyFileSync(index, f); }

const keep = fs.readdirSync(OUT, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => `/${path.relative(OUT, path.join(e.parentPath, e.name))}`).filter((f) => /^\/(assets|site|fonts|pieces)\//.test(f) || f === '/voice-capture.js').sort();
await build({ ...common, entryPoints: [path.join(HERE, 'sw.ts')], outfile: path.join(OUT, 'sw.js'), format: 'iife', target: 'es2022', define: { __KEEP__: JSON.stringify(keep), __BUILD__: JSON.stringify(id) } });
fs.writeFileSync(path.join(OUT, 'site/build.json'), JSON.stringify({ id, files: keep.filter((f) => /^\/(assets|site)\//.test(f)) }));
step(`${keep.length} files kept in the browser, ${Math.round(keep.reduce((n, f) => n + fs.statSync(path.join(OUT, f)).size, 0) / 1e6)} MB`);
const total = fs.readdirSync(OUT, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).reduce((n, e) => n + fs.statSync(path.join(e.parentPath, e.name)).size, 0);
step(`build ${id}, ${Math.round(total / 1e6)} MB`);
