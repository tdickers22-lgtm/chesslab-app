import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const out = path.resolve(process.argv[2] ?? 'site/stage'), V = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../versions.json'), 'utf8'));
for (const [name, { url, sha256 }] of [['content', V.content], ['puzzles', V.sitePuzzles]]) {
  const dir = path.join(out, name), file = path.join(out, `${name}.tar.gz`);
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const b = Buffer.from(await res.arrayBuffer());
  if (createHash('sha256').update(b).digest('hex') !== sha256) throw new Error(`${url}: not the file we expect`);
  fs.writeFileSync(file, b);
  if (spawnSync('tar', ['-xzf', file, '-C', dir], { stdio: 'inherit' }).status !== 0) throw new Error(`${file} does not open`);
  fs.rmSync(file);
  console.log(`${name}: ${fs.readdirSync(dir).join(', ')}`);
}
