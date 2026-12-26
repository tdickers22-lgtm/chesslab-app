export interface Brought { games: number; answers: number; restarts: boolean }

export async function bringFile(file: Blob): Promise<Brought> {
  const res = await fetch('/api/backup/bring', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
  const j = await res.json().catch(() => null);
  if (!res.ok || !j) throw new Error(j?.error ?? 'That file could not be opened. Nothing has changed.');
  return j;
}

export async function openAnew(ms = 120_000): Promise<void> {
  const end = Date.now() + ms;
  do {
    await new Promise((r) => setTimeout(r, 1200));
    const up = await fetch('/api/health', { signal: AbortSignal.timeout(5000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null) as { uptimeSec: number } | null;
    if (up && up.uptimeSec * 1000 < Date.now() - (end - ms) + 1000) break;
  } while (Date.now() < end);
  location.assign('/');
}
