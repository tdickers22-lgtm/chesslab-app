import './uri-env';
import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';

export function immutableUri(file: string): string {

  const abs = path.resolve(file).replace(/\\/g, path.sep === '\\' ? '/' : '\\').replace(/^([A-Za-z]:)/, '/$1');

  const escaped = abs.replace(/%/g, '%25').replace(/\?/g, '%3f').replace(/#/g, '%23');
  return `file:${escaped}?mode=ro&immutable=1`;
}

function explain(file: string, err: unknown): Error {
  const code = (err as { code?: string }).code;
  if (code === 'SQLITE_CANTOPEN') {
    return new Error(
      `could not open ${file} as an immutable URI. better-sqlite3 was loaded before SQLite URIs were switched on: ` +
      'import server/db/immutable (or server/db/uri-env) before any other database import, or run with SQLITE_USE_URI=1.',
    );
  }
  return err instanceof Error ? err : new Error(String(err));
}

export function openImmutable(file: string): Database.Database {

  const abs = path.resolve(file).replace(/\\/g, path.sep === '\\' ? '/' : '\\').replace(/^([A-Za-z]:)/, '/$1');
  if (!fs.existsSync(abs)) throw new Error(`no database at ${abs}`);
  try {
    return new Database(immutableUri(abs), { readonly: true, fileMustExist: true });
  } catch (err) {
    throw explain(abs, err);
  }
}

export function attachImmutable(db: Database.Database, file: string, alias: string): void {
  if (!/^[a-z_][a-z0-9_]*$/i.test(alias)) throw new Error(`bad schema alias ${alias}`);

  const abs = path.resolve(file).replace(/\\/g, path.sep === '\\' ? '/' : '\\').replace(/^([A-Za-z]:)/, '/$1');
  if (!fs.existsSync(abs)) throw new Error(`no database at ${abs}`);
  try {
    db.prepare(`ATTACH DATABASE ? AS ${alias}`).run(immutableUri(abs));
  } catch (err) {
    throw explain(abs, err);
  }
}
