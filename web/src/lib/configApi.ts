import { SITE } from '../../../shared/where';
import { api } from './api';
import type { ChesslabConfig, ConfigView, FieldSpec, ReviewBackend, ReviewEffort, ReviewFallback, SyncMode } from '../../../server/config';
import type { ChainView, WallView } from '../../../server/review/status';

export type { ChainView, ChesslabConfig, ConfigView, FieldSpec, ReviewBackend, ReviewEffort, ReviewFallback, SyncMode, WallView };

export type ConfigPatch = { [S in keyof ChesslabConfig]?: Partial<ChesslabConfig[S]> };

export type SaveResult = { ok: true; view: ConfigView } | { ok: false; problems: string[] };

export function fetchConfig(): Promise<ConfigView> {
  return api<ConfigView>('/config');
}

export async function saveConfig(patch: ConfigPatch): Promise<SaveResult> {
  let res: Response;
  try {
    res = await fetch('/api/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
  } catch {
    return { ok: false, problems: ['The server did not answer.'] };
  }
  let body: unknown = null;
  try { body = await res.json(); } catch {  }
  if (res.ok && body && typeof body === 'object' && 'config' in body) return { ok: true, view: body as ConfigView };
  const problems = body && typeof body === 'object' && Array.isArray((body as { problems?: unknown }).problems)
    ? ((body as { problems: unknown[] }).problems).map(String)
    : [`The settings were not saved (HTTP ${res.status}).`];
  return { ok: false, problems };
}

export function checkNumber(raw: string, spec: FieldSpec | undefined): { value: number } | { error: string } {
  const v = Number(raw.trim());
  if (!raw.trim() || !Number.isFinite(v)) return { error: 'Type a number.' };
  if (spec?.kind === 'int' && !Number.isInteger(v)) return { error: 'Type a whole number.' };
  if (spec && (spec.kind === 'int' || spec.kind === 'number') && (v < spec.min || v > spec.max)) return { error: `Between ${spec.min} and ${spec.max}.` };
  return { value: v };
}

export interface ReviewStatus {

  backend: 'cli' | 'api' | 'codex' | 'ollama' | 'card' | 'fake' | string;
  model: string | null;

  authed: boolean | null;
  reason: string;
  usedToday: number;
  cap: number;
  probedAt: number | null;
  probeMs: number | null;

  primary?: string;
  fallback?: ReviewFallback;

  chain?: ChainView[];

  walls?: WallView[];
}

export function fetchReviewStatus(): Promise<ReviewStatus> {
  return api<ReviewStatus>('/review/status');
}

export function testCoach(): Promise<ReviewStatus> {
  return api<ReviewStatus>('/review/status?probe=1');
}

export const BACKEND_CHOICES: ReadonlyArray<{ value: ReviewBackend; label: string }> = [
  { value: 'auto', label: 'Automatic: the best one that works' },
  { value: 'cli', label: 'Claude, through your claude subscription' },
  { value: 'api', label: 'Claude, through an Anthropic API key' },
  { value: 'codex', label: 'GPT-6.2 Astra, through your Codex plan' },
  { value: 'key', label: 'Your AI account' },
  { value: 'ollama', label: 'Local model through Ollama' },
  { value: 'card', label: 'Stockfish card only, no model' },
];

export const backendChoices = (site = SITE) => (site ? BACKEND_CHOICES.filter((c) => ['auto', 'key', 'card'].includes(c.value)) : BACKEND_CHOICES);

export const FALLBACK_CHOICES: ReadonlyArray<{ value: ReviewFallback; label: string }> = [
  { value: 'codex', label: 'GPT-6.2 Astra, through your Codex plan' },
  { value: 'none', label: 'Nobody: the Stockfish card' },
];

export const EFFORT_CHOICES: ReadonlyArray<{ value: ReviewEffort; label: string }> = [
  { value: 'low', label: 'Low, fastest' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'Extra high' },
  { value: 'max', label: 'Max, slowest' },
];

const BACKEND_NAME: Record<string, string> = {
  cli: 'Claude through your claude subscription',
  api: 'Claude through the Anthropic API',
  codex: 'GPT-6.2 Astra through your Codex plan',
  key: 'your AI account',
  ollama: 'a local model through Ollama',
  card: 'the Stockfish card only',
  fake: 'the test backend',
};

export function coachLine(s: ReviewStatus, now = Date.now()): string {
  const who = BACKEND_NAME[s.backend] ?? s.backend;
  const model = s.model ? ` (${s.model})` : '';
  if (s.backend === 'card') return s.walls?.length ? `Answers come from ${who}. ${s.reason.replace(/\.$/, '')}.` : `Answers come from ${who}: ${lowerFirst(s.reason)}.`;

  if (s.primary && s.backend !== s.primary && s.walls?.length) return `Answers come from ${who}${model} for now. ${s.reason.replace(/\.$/, '')}.`;
  if (s.backend === 'cli') {
    if (s.authed === false) return `Answers come from ${who}${model}, but the last test failed: ${lowerFirst(s.reason)}.`;
    if (s.authed === true && s.probedAt) return `Answers come from ${who}${model}. Tested ${ago(now - s.probedAt)}${s.probeMs ? `, ${Math.round(s.probeMs / 100) / 10} s` : ''}.`;
    return `Answers come from ${who}${model}. Not tested in the last 10 minutes.`;
  }
  return `Answers come from ${who}${model}.`;
}

export function chainLines(s: ReviewStatus, now = Date.now()): Array<{ key: string; text: string; state: 'ready' | 'walled' | 'unavailable' | 'card' }> {
  const out: Array<{ key: string; text: string; state: 'ready' | 'walled' | 'unavailable' | 'card' }> = [];
  (s.chain ?? []).forEach((c, i) => {
    const name = `${c.label}${c.model ? ` (${c.model})` : ''}`;
    const note = c.state === 'walled' ? c.note
      : c.state === 'unavailable' ? `not available: ${lowerFirst(c.note)}`
        : i === 0 ? 'asked first' : 'asked when the one above cannot answer';
    out.push({ key: `${c.backend}-${i}`, text: `${i + 1}. ${name}: ${note}${c.state === 'walled' && c.until ? `, tried again ${c.until - now < 60_000 ? 'in under a minute' : `in ${duration(c.until - now)}`}` : ''}.`, state: c.state });
  });
  out.push({ key: 'card', text: `${out.length + 1}. The Stockfish card: always, when no model can answer.`, state: 'card' });
  return out;
}

export function usageLine(s: ReviewStatus): string {
  return `${s.usedToday} of ${s.cap} model answers used today.`;
}

export interface SyncStatus {
  mode: 'light' | 'off' | 'legacy';
  forcedOff: boolean;
  fetching: boolean;
  analysing: boolean;
  offline?: boolean;
  lastCheck: string | null;
  lastFetchTs: number | null;
  lastFetchError: string | null;
  newestGameTs: number | null;
  newSinceVisit: number;
  queuedAnalysis: number;
  nextFetchInMs: number | null;
  totalGames: number;
  ratedOnlyNews?: boolean;

  listAsOf?: number | null;

  notListed?: number | null;

  awaited?: boolean;
  nextCopyAt?: number | null;
}

const at = (ms: number) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

export function fetchSyncStatus(): Promise<SyncStatus> {
  return api<SyncStatus>('/sync/status');
}

export function syncNow(): Promise<{ started: boolean; alreadyRunning: boolean; reason?: string }> {
  return api('/sync/now', { json: {} });
}

export function syncLine(s: SyncStatus, now = Date.now()): string {
  if (s.forcedOff) return 'Sync is switched off on this server, so nothing is fetched.';
  const parts: string[] = [];
  const parsed = s.lastCheck ? Date.parse(s.lastCheck) : NaN;
  const last = s.lastFetchTs ?? (Number.isNaN(parsed) ? null : parsed);
  if (s.fetching) parts.push('Fetching new games now');
  else if (last) parts.push(`Synced ${ago(now - last)}`);
  else parts.push('Not synced yet');
  if (s.mode === 'off') parts.push('automatic sync is off');
  if (!s.fetching && (s.offline || s.lastFetchError)) parts.push('chess.com did not answer last time');
  else if (s.notListed) parts.push(`chess.com has not published your game from ${at(s.notListed)} yet, it will show up here by itself${s.nextCopyAt && s.nextCopyAt > now ? ` at ${at(s.nextCopyAt)}` : ''}`);
  else if (s.awaited && s.listAsOf && s.nextCopyAt && s.nextCopyAt > now) parts.push(`chess.com's list is from ${at(s.listAsOf)}, a game you just finished shows up by itself at ${at(s.nextCopyAt)}`);
  if (s.analysing) parts.push('analysing a game');
  if (s.queuedAnalysis > 0) parts.push(`${s.queuedAnalysis} ${s.queuedAnalysis === 1 ? 'game' : 'games'} waiting for analysis`);
  if (s.mode !== 'off' && !s.fetching && s.nextFetchInMs != null) parts.push(`next check in ${duration(s.nextFetchInMs)}`);
  return `${parts.join(', ')}.`;
}

const lowerFirst = (t: string) => (t ? t[0].toLowerCase() + t.slice(1) : t).replace(/\.$/, '');

export function ago(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.floor(h / 24)} days ago`;
}

export function duration(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  if (min < 1) return 'under a minute';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}
