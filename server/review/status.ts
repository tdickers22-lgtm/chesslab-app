import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { getConfig, type ReviewConfig, type ReviewFallback } from '../config';
import { CLAUDE_BIN, probeCliAuth } from './runners/cli';
import { CODEX_BIN, CODEX_MODEL, codexInstalled, resolveCodexBin } from './runners/codex';
import { backendLabel } from './labels';
import { aiAccount } from './account';
import { activeWalls, clearWall, isWallBackend, loadWalls, recordWall, standDownText, wallText, type Wall, type Walls } from './walls';
import type { BackendName } from './types';

export const REVIEW_MODEL = 'claude-opus-5-5';
export const PROBE_TTL_MS = 10 * 60 * 1000;

export const MODEL_BACKENDS: BackendName[] = ['cli', 'api', 'codex', 'key', 'ollama'];

export function apiCredentials(env: NodeJS.ProcessEnv = process.env): boolean {
  if ((env.ANTHROPIC_API_KEY ?? '').trim() || (env.ANTHROPIC_AUTH_TOKEN ?? '').trim()) return true;
  const home = env.HOME || os.homedir();
  for (const f of [path.join(home, '.config', 'anthropic', 'credentials.json'), path.join(home, '.anthropic', 'credentials.json')]) {
    try { if (fs.statSync(f).size > 2) return true; } catch {  }
  }
  return false;
}

export function codexBinFor(env: NodeJS.ProcessEnv = process.env): string | null {
  return env === process.env ? CODEX_BIN : resolveCodexBin(env);
}

export interface ProbeResult { at: number; authed: boolean; reason: string; ms: number }
let probe: ProbeResult | null = null;
export function lastProbe(): ProbeResult | null { return probe; }
export function setProbe(p: ProbeResult | null): void { probe = p; }

export interface BackendChoice { backend: BackendName; reason: string }

export function chooseBackend(cfg: ReviewConfig = getConfig().review, env: NodeJS.ProcessEnv = process.env): BackendChoice {
  const forced = (env.CHESSLAB_REVIEW_BACKEND ?? '').trim().toLowerCase();
  const cliThere = fs.existsSync(env.CHESSLAB_CLAUDE_BIN || CLAUDE_BIN);
  const signedOut = probe && !probe.authed && Date.now() - probe.at < PROBE_TTL_MS;
  const pick = (want: string): BackendChoice => {
    switch (want) {
      case 'fake': return { backend: 'fake', reason: 'test backend' };
      case 'card': return { backend: 'card', reason: 'Settings: Stockfish card only' };
      case 'cli': case 'claude-cli':
        return cliThere ? { backend: 'cli', reason: 'claude CLI' } : { backend: 'card', reason: 'the claude CLI is not installed' };
      case 'api':
        return apiCredentials(env) ? { backend: 'api', reason: 'Anthropic API' } : { backend: 'card', reason: 'no Anthropic API credentials' };
      case 'codex':
        return codexInstalled(codexBinFor(env)) ? { backend: 'codex', reason: 'codex CLI' } : { backend: 'card', reason: 'the codex CLI is not installed' };
      case 'key':
        return aiAccount() ? { backend: 'key', reason: 'your AI account' } : { backend: 'card', reason: 'no AI account is connected' };
      case 'ollama':
        return cfg.ollama ? { backend: 'ollama', reason: 'local model (opted in)' } : { backend: 'card', reason: 'Ollama is off in Settings' };
      default:
        if (aiAccount()) return { backend: 'key', reason: 'your AI account' };
        if (cliThere && !signedOut) return { backend: 'cli', reason: 'claude CLI' };
        if (apiCredentials(env)) return { backend: 'api', reason: 'Anthropic API' };
        if (cfg.ollama) return { backend: 'ollama', reason: 'local model (opted in)' };
        return { backend: 'card', reason: signedOut ? `the claude CLI is signed out: ${probe!.reason}` : 'no model backend available' };
    }
  };
  return pick(forced || cfg.backend);
}

export function modelOf(backend: BackendName): string | null {
  switch (backend) {
    case 'cli': case 'api': return REVIEW_MODEL;
    case 'codex': return CODEX_MODEL;
    case 'key': return aiAccount()?.model ?? null;
    case 'ollama': return process.env.CHESSLAB_EXPLAIN_MODEL || 'llama3.1:8b';
    case 'fake': return 'fake';
    default: return null;
  }
}

export interface ChainLink { backend: BackendName; label: string; model: string | null; reason: string }
export interface ChainSkip { backend: BackendName; label: string; wall: Wall }

export interface CoachChain {

  links: ChainLink[];

  skipped: ChainSkip[];

  primary: BackendChoice;

  wanted: BackendName;
  fallback: ReviewFallback;

  fallbackMissing: boolean;

  reason: string;
}

export function coachChain(cfg: ReviewConfig = getConfig().review, env: NodeJS.ProcessEnv = process.env, walls: Walls = {}, now: number = Date.now()): CoachChain {
  const forced = (env.CHESSLAB_REVIEW_BACKEND ?? '').trim().toLowerCase();
  const asked = forced || cfg.backend;
  const primary = chooseBackend(cfg, env);
  const wanted: BackendName = primary.backend !== 'card' ? primary.backend
    : asked === 'api' || asked === 'codex' || asked === 'key' || asked === 'ollama' ? asked : asked === 'card' ? 'card' : 'cli';
  const link = (backend: BackendName, reason: string): ChainLink => ({ backend, label: backendLabel(backend, modelOf(backend)), model: modelOf(backend), reason });
  const want: ChainLink[] = [];
  if (primary.backend !== 'card') want.push(link(primary.backend, primary.reason));

  const fallbackApplies = cfg.fallback === 'codex' && asked !== 'card' && primary.backend !== 'fake' && primary.backend !== 'codex';
  const codexThere = codexInstalled(codexBinFor(env));
  if (fallbackApplies && codexThere) want.push(link('codex', `fallback: ${primary.backend === 'card' ? primary.reason : 'when Claude cannot answer'}`));
  const standing = activeWalls(walls, now);
  const walled = (b: BackendName): Wall | null => (isWallBackend(b) ? standing[b] ?? null : null);
  const links = want.filter((l) => !walled(l.backend));
  const skipped = want.filter((l) => walled(l.backend)).map((l) => ({ backend: l.backend, label: l.label, wall: walled(l.backend)! }));
  let reason = '';
  if (!links.length) {
    const parts = skipped.map((s) => standDownText(s.label, 'walled', s.wall, now));
    if (primary.backend === 'card') parts.unshift(capitalise(primary.reason));
    reason = parts.length ? `${parts.join(', and ')}.` : 'No Coach backend is available.';
  }
  return { links, skipped, primary, wanted, fallback: cfg.fallback, fallbackMissing: fallbackApplies && !codexThere, reason };
}

const capitalise = (t: string) => (t ? t[0].toUpperCase() + t.slice(1) : t);

export function startOfLocalDay(now: number = Date.now()): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function usedToday(db: Database.Database | null, now: number = Date.now()): number {
  if (!db) return 0;
  try {
    const r = db.prepare(`SELECT COUNT(*) AS n FROM review_turns WHERE created_ts >= ? AND backend IN (${MODEL_BACKENDS.map(() => '?').join(',')})`)
      .get(startOfLocalDay(now), ...MODEL_BACKENDS) as { n: number };
    return r.n;
  } catch { return 0; }
}

export interface ChainView {
  backend: BackendName;
  label: string;
  model: string | null;

  state: 'ready' | 'walled' | 'unavailable';

  note: string;

  until: number | null;
}

export interface WallView {
  backend: BackendName;
  label: string;
  kind: 'quota' | 'auth';

  until: number;

  stated: number | null;
  exact: boolean;

  text: string;

  evidence: string;
}

export interface StatusView {

  backend: BackendName;
  model: string | null;

  authed: boolean | null;
  reason: string;
  usedToday: number;
  cap: number;
  probedAt: number | null;
  probeMs: number | null;

  primary: BackendName;
  fallback: ReviewFallback;

  chain: ChainView[];
  walls: WallView[];
}

export async function reviewStatus(opts: { db: Database.Database | null; dataDir: string; probe?: boolean; env?: NodeJS.ProcessEnv; now?: number }): Promise<StatusView> {
  const cfg = getConfig().review;
  if (opts.probe && (!probe || Date.now() - probe.at >= PROBE_TTL_MS)) {
    const r = await probeCliAuth({ dataDir: opts.dataDir });
    probe = { at: Date.now(), authed: r.authed, reason: r.reason, ms: r.ms };

    if (r.authed) clearWall(opts.db, 'cli');
    else if (r.error) recordWall(opts.db, 'cli', r.error);
  }
  const now = opts.now ?? Date.now();
  const env = opts.env ?? process.env;
  const walls = loadWalls(opts.db, now);
  const chain = coachChain(cfg, env, walls, now);
  const next = chain.links[0] ?? null;
  const backend: BackendName = next?.backend ?? 'card';
  const fresh = probe && Date.now() - probe.at < PROBE_TTL_MS ? probe : null;

  const views: ChainView[] = [];
  if (chain.primary.backend === 'card' && chain.wanted !== 'card') {
    views.push({ backend: chain.wanted, label: backendLabel(chain.wanted, modelOf(chain.wanted)), model: modelOf(chain.wanted), state: 'unavailable', note: chain.primary.reason, until: null });
  }
  const order = [...chain.links, ...chain.skipped.map((s) => ({ backend: s.backend, label: s.label, model: modelOf(s.backend), reason: '' }))];
  const rank = (b: BackendName) => (b === chain.primary.backend ? 0 : 1);
  for (const l of order.sort((a, b) => rank(a.backend) - rank(b.backend))) {
    const w = chain.skipped.find((s) => s.backend === l.backend)?.wall ?? null;
    views.push({ backend: l.backend, label: l.label, model: l.model, state: w ? 'walled' : 'ready', note: w ? wallText(w, now) : l.reason, until: w ? w.until : null });
  }
  if (chain.fallbackMissing) views.push({ backend: 'codex', label: backendLabel('codex', CODEX_MODEL), model: CODEX_MODEL, state: 'unavailable', note: 'the codex CLI is not installed', until: null });

  let reason: string;
  if (!next) reason = chain.reason;
  else if (backend === 'cli' && fresh && !fresh.authed) reason = fresh.reason;
  else if (chain.skipped.length && next.backend !== chain.primary.backend) {
    const s = chain.skipped[0];
    reason = `${standDownText(s.label, 'walled', s.wall, now)}, so ${next.label} answers`;
  } else reason = next.reason;

  return {
    backend,
    model: next?.model ?? null,
    authed: backend === 'cli' ? (fresh ? fresh.authed : null) : backend === 'card' || backend === 'codex' ? null : true,
    reason,
    usedToday: usedToday(opts.db, now),
    cap: cfg.dailyCap,
    probedAt: fresh?.at ?? null,
    probeMs: fresh?.ms ?? null,
    primary: chain.primary.backend === 'card' ? chain.wanted : chain.primary.backend,
    fallback: cfg.fallback,
    chain: views,
    walls: Object.entries(walls).map(([b, w]) => ({
      backend: b as BackendName, label: backendLabel(b as BackendName, modelOf(b as BackendName)), kind: w!.kind, until: w!.until,
      stated: w!.stated, exact: w!.exact, text: wallText(w!, now), evidence: w!.evidence,
    })),
  };
}
