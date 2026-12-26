import fs from 'node:fs';
import path from 'node:path';

const [out, at] = [path.resolve(process.argv[2]), process.argv[3].replace(/\/+$/, '')];
const res = await fetch(`${at}/site/build.json`, { cache: 'no-store' }).catch(() => null);
if (!res?.ok) { console.log('nothing is online yet'); process.exit(0); }
const { id, files } = await res.json(), left = files.filter((f) => /^\/(assets|site)\/[\w./-]+$/.test(f) && !f.includes('..') && !fs.existsSync(path.join(out, f)));
let n = 0;
await Promise.all(Array.from({ length: 8 }, async () => {
  for (let f = left.pop(); f; f = left.pop()) {
    const r = await fetch(at + f);
    if (!r.ok) { console.warn(`${f}: ${r.status}`); continue; }
    fs.mkdirSync(path.dirname(path.join(out, f)), { recursive: true }); fs.writeFileSync(path.join(out, f), Buffer.from(await r.arrayBuffer())); n++;
  }
}));
console.log(`${n} files of build ${id} stay`);
