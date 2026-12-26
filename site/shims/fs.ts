import { Buffer } from 'buffer';
import { dbFiles } from './sqlite';

const files = new Map<string, Uint8Array>();
const dirs = new Set<string>(['/', '/tmp', '/data', '/home']);
const enc = new TextEncoder(), dec = new TextDecoder();
let keep: { put(p: string, b: Uint8Array | null): void } | null = null;
export function mount(list: Record<string, Uint8Array>): void { for (const [p, b] of Object.entries(list)) { files.set(p, b); up(p); } }
export function persistWith(k: typeof keep): void { keep = k; }

const P = (p: unknown): string => {
  let s = p instanceof URL ? decodeURIComponent(p.pathname) : String(p);
  if (s.startsWith('file://')) s = decodeURIComponent(new URL(s).pathname);
  const out: string[] = [];
  for (const x of s.split('/')) { if (!x || x === '.') continue; if (x === '..') out.pop(); else out.push(x); }
  return `/${out.join('/')}`;
};
function up(p: string): void { for (let d = p.slice(0, p.lastIndexOf('/')); d && !dirs.has(d); d = d.slice(0, d.lastIndexOf('/'))) dirs.add(d); }
const fail = (code: string, call: string, p: string): never => { throw Object.assign(new Error(`${code}: ${call} '${p}'`), { code, path: p, syscall: call }); };
const saved = (p: string, b: Uint8Array | null) => { if (p.startsWith('/data/')) keep?.put(p, b); };
const enco = (o: any): string | null => (typeof o === 'string' ? o : o?.encoding ?? null);
const times = new Map<string, number>();

let sizes: { get(p: string): { size: number; at: number } | undefined; set(p: string, size: number | null): void } | null = null;
export function sizesFrom(s: typeof sizes): void { sizes = s; }

const existsSync = (p: unknown): boolean => { const f = P(p); return files.has(f) || dirs.has(f) || dbFiles.has(f); };
const readFileSync = (p: unknown, o?: any): any => { const f = P(p), b = files.get(f) ?? (dbFiles.has(f) ? dbFiles.read(f) : fail('ENOENT', 'open', f)); return enco(o) ? dec.decode(b) : Buffer.from(b); };
const writeFileSync = (p: unknown, d: any, o?: any): void => {
  const f = P(p), b: Uint8Array = typeof d === 'string' ? enc.encode(d) : new Uint8Array(d);
  if (o?.flag === 'wx' && files.has(f)) fail('EEXIST', 'open', f);
  if (dbFiles.mine(f) && b.length) { dbFiles.write(f, b); up(f); sizes?.set(f, b.length); return; }
  files.set(f, b); up(f); times.set(f, Date.now()); saved(f, b);
};
const statSync = (p: unknown, o?: any): any => {
  const f = P(p), isDb = dbFiles.has(f), b = files.get(f);
  if (!b && !isDb && !dirs.has(f)) { if (o?.throwIfNoEntry === false) return undefined; fail('ENOENT', 'stat', f); }
  const known = isDb ? sizes?.get(f) : undefined, t = known?.at ?? times.get(f)  ?? 1;
  return { size: b?.length ?? known?.size ?? 0, mtimeMs: t, ctimeMs: t, birthtimeMs: t, mtime: new Date(t), ino: 0, dev: f, isFile: () => !!b || isDb, isDirectory: () => !b && !isDb, isSymbolicLink: () => false };
};
const readdirSync = (p: unknown, o?: any): any[] => {
  const d = P(p), at = d === '/' ? '/' : `${d}/`, names = new Map<string, boolean>();
  if (!dirs.has(d)) fail('ENOENT', 'scandir', d);
  for (const f of [...files.keys(), ...dbFiles.names()]) if (f.startsWith(at)) { const r = f.slice(at.length), i = r.indexOf('/'); names.set(i < 0 ? r : r.slice(0, i), i >= 0 || !!names.get(r)); }
  for (const f of dirs) if (f.startsWith(at) && f !== d) names.set(f.slice(at.length).split('/')[0], true);
  return [...names].sort().map(([name, dir]) => (o?.withFileTypes ? { name, parentPath: d, isFile: () => !dir, isDirectory: () => dir } : name));
};
const rmSync = (p: unknown, o?: any): void => {
  const f = P(p); let any = false;
  if (files.delete(f)) { any = true; saved(f, null); }
  if (dbFiles.has(f)) { dbFiles.remove(f); sizes?.set(f, null); any = true; }
  if (dirs.has(f)) { any = true; if (o?.recursive) { for (const x of [...files.keys()]) if (x.startsWith(`${f}/`)) { files.delete(x); saved(x, null); } for (const x of [...dirs]) if (x === f || x.startsWith(`${f}/`)) dirs.delete(x); } }
  if (!any && !o?.force) fail('ENOENT', 'rm', f);
};
const renameSync = (a: unknown, b: unknown): void => { const x = P(a), y = P(b), d = readFileSync(x); if (x === y) return; writeFileSync(y, d); rmSync(x); };
const mkdirSync = (p: unknown): void => { const f = P(p); dirs.add(f); up(f); };
let n = 0;
const mkdtempSync = (p: string): string => { const d = P(`${p}${++n}`); mkdirSync(d); return d; };
const accessSync = (p: unknown): void => { if (!existsSync(p)) fail('ENOENT', 'access', P(p)); };
const realpathSync: any = (p: unknown) => { const f = P(p); if (!existsSync(f)) fail('ENOENT', 'realpath', f); return f; };
realpathSync.native = realpathSync;
const copyFileSync = (a: unknown, b: unknown): void => writeFileSync(b, readFileSync(a));
const nothing = (): any => undefined;
const createReadStream = (p: unknown): any => { const b = readFileSync(p); return { on() { return this; }, pipe(res: any) { res.end(b); return res; } }; };

export { existsSync, readFileSync, writeFileSync, statSync, readdirSync, rmSync, renameSync, mkdirSync, mkdtempSync, accessSync, realpathSync, copyFileSync, createReadStream, nothing as fsyncSync, nothing as closeSync, nothing as chmodSync, nothing as watchFile, nothing as unwatchFile };
export const openSync = (): number => 1;
export const unlinkSync = (p: unknown): void => rmSync(p);
export const lstatSync = statSync;
export const constants = { X_OK: 1, R_OK: 4, W_OK: 2, F_OK: 0 };
export const promises = { readFile: async (p: unknown, o?: any) => readFileSync(p, o), writeFile: async (p: unknown, d: any) => writeFileSync(p, d), stat: async (p: unknown) => statSync(p), rm: async (p: unknown, o?: any) => rmSync(p, o), mkdir: async (p: unknown) => mkdirSync(p), readdir: async (p: unknown) => readdirSync(p), access: async (p: unknown) => accessSync(p), mkdtemp: async (p: string) => mkdtempSync(p) };
export const readFile = promises.readFile, writeFile = promises.writeFile, stat = promises.stat, rm = promises.rm, mkdir = promises.mkdir, readdir = promises.readdir, access = promises.access, mkdtemp = promises.mkdtemp;
export default { existsSync, readFileSync, writeFileSync, statSync, lstatSync, readdirSync, rmSync, unlinkSync, renameSync, mkdirSync, mkdtempSync, accessSync, realpathSync, copyFileSync, createReadStream, openSync, fsyncSync: nothing, closeSync: nothing, chmodSync: nothing, watchFile: nothing, unwatchFile: nothing, constants, promises };
