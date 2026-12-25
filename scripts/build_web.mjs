import { mkdir, mkdtemp, readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = fileURLToPath(new URL('../web/', import.meta.url));
const dist = path.join(root, 'dist');
await mkdir(dist, { recursive: true });
const staging = await mkdtemp(path.join(dist, '.build-'));

async function publishFiles(from, to, skipIndex = false) {
  await mkdir(to, { recursive: true });
  for (const entry of await readdir(from, { withFileTypes: true })) {
    if (skipIndex && entry.name === 'index.html') continue;
    const source = path.join(from, entry.name);
    const destination = path.join(to, entry.name);
    if (entry.isDirectory()) await publishFiles(source, destination);
    else await rename(source, destination);
  }
}

try {
  await build({ root, build: { outDir: staging } });

  await publishFiles(staging, dist, true);
  await rename(path.join(staging, 'index.html'), path.join(dist, 'index.html'));

  const names = (dir) => readdir(dir).catch(() => []), shelf = new Set(await names(path.join(root, 'public/books')));
  if (shelf.size) for (const name of await names(path.join(dist, 'books'))) if (!shelf.has(name)) await rm(path.join(dist, 'books', name), { force: true });
} finally {
  await rm(staging, { recursive: true, force: true });
}
