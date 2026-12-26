import { Buffer } from 'buffer';

type Pool = { OpfsSAHPoolDb: new (name: string) => any; getFileNames(): string[]; unlink(n: string): boolean; exportFile(n: string): Uint8Array; importDb(n: string, b: Uint8Array): Promise<number> | number };
let sqlite3: any = null, pool: Pool | null = null;

export function useSqlite(s: any, p: Pool | null): void { sqlite3 = s; pool = p; }

const memory = new Map<string, any>(), loose = new Map<string, Uint8Array>();
const isMagic = (b: Uint8Array) => b.length >= 512 && String.fromCharCode(...b.subarray(0, 15)) === 'SQLite format 3';

export const nameOf = (file: string): string => {
  const m = /^file:([^?]*)/.exec(file);
  return m ? decodeURIComponent(m[1]) : file;
};
export const dbFiles = {

  mine: (p: string) => /\.db(\.|$)/.test(p) && !/-(wal|shm|journal)$/.test(p),
  has: (p: string) => (pool ? pool.getFileNames().includes(p) : memory.has(p) || loose.has(p)),
  names: () => (pool ? pool.getFileNames() : [...new Set([...memory.keys(), ...loose.keys()])]),
  remove: (p: string) => { if (pool) return pool.unlink(p); const was = memory.has(p) || loose.has(p); memory.delete(p); loose.delete(p); return was; },
  read: (p: string): Uint8Array => (pool ? pool.exportFile(p) : loose.get(p) ?? sqlite3.capi.sqlite3_js_db_export(memory.get(p).pointer)),
  write: (p: string, b: Uint8Array): void => {
    if (!isMagic(b)) throw new SqliteError('file is not a database', 'SQLITE_NOTADB');
    if (pool) { void pool.importDb(p, b); return; }
    const own = new Uint8Array(b); own[18] = own[19] = 1;
    memory.delete(p); loose.set(p, own);
  },
};

export class SqliteError extends Error {
  code: string;
  constructor(message: string, code: string) { super(message); this.name = 'SqliteError'; this.code = code; }
}
const wrap = (e: any): never => {
  const code = e?.resultCode ? sqlite3.capi.sqlite3_js_rc_str(e.resultCode) ?? 'SQLITE_ERROR' : 'SQLITE_ERROR';
  if (e instanceof TypeError || e instanceof RangeError || e instanceof SqliteError) throw e;
  throw new SqliteError(String(e?.message ?? e).replace(/^SQLITE_\w+: (sqlite3 result code \d+: )?/, ''), code);
};

export class Statement {
  private names: string[] | null = null;
  private mode: 'row' | 'pluck' | 'raw' = 'row';
  private params: Array<string | null>;
  readonly reader: boolean;
  private busy = false;
  constructor(readonly database: Database, readonly source: string, private st: any) {
    const { capi } = sqlite3;
    this.reader = capi.sqlite3_column_count(st.pointer) > 0;
    this.params = Array.from({ length: capi.sqlite3_bind_parameter_count(st.pointer) }, (_, i) => capi.sqlite3_bind_parameter_name(st.pointer, i + 1) || null);
  }
  pluck(on = true): this { this.mode = on ? 'pluck' : 'row'; return this; }
  raw(on = true): this { this.mode = on ? 'raw' : 'row'; return this; }
  columns(): Array<{ name: string }> { return this.cols().map((name) => ({ name })); }
  private cols(): string[] { return (this.names ??= this.st.getColumnNames([])); }

  private put(i: number, v: unknown): void {
    const { capi } = sqlite3, p = this.st.pointer;
    let rc: number;
    if (v === null || v === undefined) rc = capi.sqlite3_bind_null(p, i);
    else if (typeof v === 'number') rc = capi.sqlite3_bind_double(p, i, v);
    else if (typeof v === 'string') { this.st.bind(i, v); return; }
    else if (typeof v === 'bigint') rc = capi.sqlite3_bind_int64(p, i, v);
    else if (v instanceof Uint8Array || v instanceof ArrayBuffer) { this.st.bind(i, v instanceof Uint8Array ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength) : new Uint8Array(v)); return; }
    else throw new TypeError('SQLite3 can only bind numbers, strings, bigints, buffers, and null');
    if (rc) throw new SqliteError(`bind failed (${rc})`, 'SQLITE_ERROR');
  }
  private bindAll(args: unknown[]): void {
    this.st.reset(); this.st.clearBindings();
    const flat: unknown[] = []; let named: Record<string, unknown> | null = null;
    for (const a of args) {
      if (Array.isArray(a)) flat.push(...a);
      else if (a && typeof a === 'object' && !(a instanceof Uint8Array) && !(a instanceof ArrayBuffer)) named = a as Record<string, unknown>;
      else flat.push(a);
    }
    let at = 0;
    for (let i = 0; i < this.params.length; i++) {
      const n = this.params[i];
      if (n && n[0] !== '?') {
        const k = n.slice(1);
        if (!named || !(k in named)) throw new RangeError(`Missing named parameter "${k}"`);
        this.put(i + 1, named[k]);
      } else {
        if (at >= flat.length) throw new RangeError('Too few parameter values were provided');
        this.put(i + 1, flat[at++]);
      }
    }
    if (at < flat.length) throw new RangeError('Too many parameter values were provided');
  }
  private cell(i: number): unknown {
    const { capi } = sqlite3, p = this.st.pointer;
    switch (capi.sqlite3_column_type(p, i)) {
      case 1: { const n = capi.sqlite3_column_double(p, i); return n; }
      case 2: return capi.sqlite3_column_double(p, i);
      case 3: return capi.sqlite3_column_text(p, i);
      case 4: { const b = this.st.getBlob(i) as Uint8Array | null; return b ? Buffer.from(b.buffer, b.byteOffset, b.byteLength) : Buffer.alloc(0); }
      default: return null;
    }
  }
  private row(): unknown {
    if (this.mode === 'pluck') return this.cell(0);
    const cols = this.cols();
    if (this.mode === 'raw') return cols.map((_, i) => this.cell(i));
    const o: Record<string, unknown> = {};
    for (let i = 0; i < cols.length; i++) o[cols[i]] = this.cell(i);
    return o;
  }

  private own(): Statement {
    if (!this.busy) return this;
    const s = this.database.prepare(this.source); s.mode = this.mode; return s;
  }
  run(...args: unknown[]): { changes: number; lastInsertRowid: number } {
    const s = this.own();
    try {
      s.bindAll(args);
      const { capi } = sqlite3, db = this.database.h.pointer, before = capi.sqlite3_total_changes(db);
      while (s.st.step()) {  }
      s.st.reset();
      return { changes: capi.sqlite3_total_changes(db) === before ? 0 : capi.sqlite3_changes(db), lastInsertRowid: Number(capi.sqlite3_last_insert_rowid(db)) };
    } catch (e) { try { s.st.reset(); } catch {  } return wrap(e); }
  }
  get(...args: unknown[]): any {
    const s = this.own();
    try { s.bindAll(args); const r = s.st.step() ? s.row() : undefined; s.st.reset(); return r; }
    catch (e) { try { s.st.reset(); } catch {  } return wrap(e); }
  }
  all(...args: unknown[]): any[] {
    const s = this.own(), out: unknown[] = [];
    try { s.bindAll(args); while (s.st.step()) out.push(s.row()); s.st.reset(); return out; }
    catch (e) { try { s.st.reset(); } catch {  } return wrap(e); }
  }
  *iterate(...args: unknown[]): IterableIterator<any> {
    const s = this.own();
    s.busy = true;
    try { s.bindAll(args); while (s.st.step()) yield s.row(); }
    catch (e) { wrap(e); }
    finally { s.busy = false; try { s.st.reset(); } catch {  } }
  }
  bind(...args: unknown[]): this { const all = this.all.bind(this), get = this.get.bind(this), run = this.run.bind(this); this.all = () => all(...args); this.get = () => get(...args); this.run = () => run(...args) as any; return this; }
}

export const opened = new Map<string, Database>();

export default class Database {
  h: any;
  open = true;
  readonly name: string;
  readonly readonly: boolean;
  private depth = 0;
  static SqliteError = SqliteError;
  constructor(file = ':memory:', opts: { readonly?: boolean; fileMustExist?: boolean } = {}) {
    this.name = nameOf(file); this.readonly = !!opts.readonly;
    if ((opts.fileMustExist || opts.readonly) && this.name !== ':memory:' && !dbFiles.has(this.name)) throw new SqliteError('unable to open database file', 'SQLITE_CANTOPEN');
    try { this.h = this.name === ':memory:' || !pool ? new sqlite3.oo1.DB(':memory:') : new pool.OpfsSAHPoolDb(this.name); } catch (e) { wrap(e); }
    if (!pool && this.name !== ':memory:') { const b = loose.get(this.name); if (b) this.fill('main', b); loose.delete(this.name); memory.set(this.name, this.h); }
    if (!opened.has(this.name)) opened.set(this.name, this);
  }

  private fill(schema: string, b: Uint8Array): void {
    const { capi, wasm } = sqlite3, p = wasm.allocFromTypedArray(b);
    this.h.checkRc(capi.sqlite3_deserialize(this.h.pointer, schema, p, b.length, b.length, capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_RESIZEABLE));
  }
  private attached = new Map<string, string>();

  attach(file: string, as: string): void {
    if (pool) { this.h.exec({ sql: `ATTACH ? AS ${as}`, bind: [file] }); return; }
    this.h.exec(`ATTACH ':memory:' AS ${as}`); this.fill(as, dbFiles.read(file)); this.attached.set(as, file);
  }
  detach(as: string): void {
    const file = this.attached.get(as);
    if (file) { dbFiles.write(file, sqlite3.capi.sqlite3_js_db_export(this.h.pointer, as)); this.attached.delete(as); }
    this.h.exec(`DETACH ${as}`);
  }
  get inTransaction(): boolean { return !sqlite3.capi.sqlite3_get_autocommit(this.h.pointer); }
  prepare(sql: string): Statement {
    const at = /^\s*ATTACH\s+(\?|'[^']*')\s+AS\s+(\w+)\s*;?\s*$/i.exec(sql);
    if (at) return { run: (f?: string) => { this.attach(f ?? at[1].slice(1, -1), at[2]); return { changes: 0, lastInsertRowid: 0 }; } } as unknown as Statement;
    try { return new Statement(this, sql, this.h.prepare(sql)); } catch (e) { return wrap(e); }
  }
  exec(sql: string): this {
    const off = /^\s*DETACH\s+(\w+)\s*;?\s*$/i.exec(sql);
    if (off) { this.detach(off[1]); return this; }
    try { this.h.exec(sql); } catch (e) { wrap(e); }
    return this;
  }
  pragma(text: string, o: { simple?: boolean } = {}): any {
    if (/^(journal_mode\s*=|wal_checkpoint|busy_timeout)/i.test(text)) return o.simple ? null : [];
    const s = this.prepare(`PRAGMA ${text}`);
    if (!s.reader) { s.run(); return o.simple ? undefined : []; }
    return o.simple ? s.pluck().get() : s.all();
  }
  transaction(fn: (...a: any[]) => any): any {
    const db = this;
    const kind = (begin: string) => function (this: unknown, ...a: any[]) {
      const inside = db.inTransaction, sp = `t${++db.depth}`;
      db.exec(inside ? `SAVEPOINT ${sp}` : begin);
      try { const r = fn.apply(this, a); db.exec(inside ? `RELEASE ${sp}` : 'COMMIT'); return r; }
      catch (e) { if (db.inTransaction) db.exec(inside ? `ROLLBACK TO ${sp}; RELEASE ${sp}` : 'ROLLBACK'); throw e; }
      finally { db.depth--; }
    };
    const t: any = kind('BEGIN');
    t.default = t; t.deferred = kind('BEGIN DEFERRED'); t.immediate = kind('BEGIN IMMEDIATE'); t.exclusive = kind('BEGIN EXCLUSIVE'); t.database = this;
    return t;
  }
  function(name: string, a: any, b?: any): this {
    const fn = b ?? a, o = b ? a : {};
    this.h.createFunction(name, (_ctx: number, ...args: unknown[]) => fn(...args) ?? null, { arity: o.varargs ? -1 : fn.length, deterministic: !!o.deterministic });
    return this;
  }
  aggregate(): never { throw new Error('aggregate is not covered'); }

  async backup(dest: string): Promise<{ totalPages: number; remainingPages: number }> {
    const bytes: Uint8Array = sqlite3.capi.sqlite3_js_db_export(this.h.pointer);
    const fs = (await import('./fs')).default;
    fs.writeFileSync(dest, bytes);
    return { totalPages: Math.ceil(bytes.length / 4096), remainingPages: 0 };
  }
  close(): this {
    if (!this.open) return this;
    this.open = false;
    if (opened.get(this.name) === this) opened.delete(this.name);
    if (!pool && this.name !== ':memory:' && memory.get(this.name) === this.h) { loose.set(this.name, sqlite3.capi.sqlite3_js_db_export(this.h.pointer)); memory.delete(this.name); }
    this.h.close();
    return this;
  }
}
