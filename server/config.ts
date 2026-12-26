import fs from 'node:fs';
import path from 'node:path';
import { resolveDataDir } from './db/paths';

export const SYNC_MODES = ['light', 'off'] as const;
export type SyncMode = (typeof SYNC_MODES)[number];

export const REVIEW_BACKENDS = ['auto', 'cli', 'api', 'codex', 'key', 'ollama', 'card'] as const;
export type ReviewBackend = (typeof REVIEW_BACKENDS)[number];

export const REVIEW_FALLBACKS = ['codex', 'none'] as const;
export type ReviewFallback = (typeof REVIEW_FALLBACKS)[number];
export const REVIEW_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type ReviewEffort = (typeof REVIEW_EFFORTS)[number];

export interface SyncConfig {

  mode: SyncMode;

  cycleMin: number;

  idleCycleMin: number;

  maxPerCycle: number;

  maxLoad1: number;

  analyse: boolean;

  batteryPause: boolean;
}
export interface ReviewConfig {
  backend: ReviewBackend;
  effort: ReviewEffort;

  dailyCap: number;

  ollama: boolean;

  fallback: ReviewFallback;
}
export interface EngineConfig {

  slot: number;

  burst: number;

  liveThreads: number;
}
export interface ChesslabConfig {
  sync: SyncConfig;
  review: ReviewConfig;
  engine: EngineConfig;
}

export const DEFAULT_CONFIG: ChesslabConfig = Object.freeze({
  sync: Object.freeze({ mode: 'light', cycleMin: 30, idleCycleMin: 120, maxPerCycle: 6, maxLoad1: 4, analyse: true, batteryPause: true }),
  review: Object.freeze({ backend: 'auto', effort: 'medium', dailyCap: 60, ollama: false, fallback: 'codex' }),

  engine: Object.freeze({ slot: 1, burst: Math.min(4, Number(process.env.CHESSLAB_BURST) || 4), liveThreads: Math.min(4, Number(process.env.CHESSLAB_LIVE_THREADS) || 3) }),
}) as ChesslabConfig;

export type FieldSpec =
  | { kind: 'enum'; values: readonly string[] }
  | { kind: 'int'; min: number; max: number }
  | { kind: 'number'; min: number; max: number }
  | { kind: 'bool' };

export const CONFIG_SCHEMA: { [S in keyof ChesslabConfig]: { [K in keyof ChesslabConfig[S]]: FieldSpec } } = {
  sync: {
    mode: { kind: 'enum', values: SYNC_MODES },
    cycleMin: { kind: 'int', min: 5, max: 1440 },
    idleCycleMin: { kind: 'int', min: 15, max: 1440 },
    maxPerCycle: { kind: 'int', min: 0, max: 30 },
    maxLoad1: { kind: 'number', min: 0.5, max: 64 },
    analyse: { kind: 'bool' },
    batteryPause: { kind: 'bool' },
  },
  review: {
    backend: { kind: 'enum', values: REVIEW_BACKENDS },
    effort: { kind: 'enum', values: REVIEW_EFFORTS },
    dailyCap: { kind: 'int', min: 0, max: 1000 },
    ollama: { kind: 'bool' },
    fallback: { kind: 'enum', values: REVIEW_FALLBACKS },
  },
  engine: {
    slot: { kind: 'int', min: 1, max: 8 },
    burst: { kind: 'int', min: 1, max: 4 },
    liveThreads: { kind: 'int', min: 1, max: 4 },
  },
};

function cloneConfig(c: ChesslabConfig): ChesslabConfig {
  return { sync: { ...c.sync }, review: { ...c.review }, engine: { ...c.engine } };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function fieldProblem(spec: FieldSpec, value: unknown): string | null {
  switch (spec.kind) {
    case 'enum':
      return typeof value === 'string' && spec.values.includes(value) ? null : `must be one of ${spec.values.join(', ')}`;
    case 'bool':
      return typeof value === 'boolean' ? null : 'must be true or false';
    case 'int':
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return 'must be a number';
      if (spec.kind === 'int' && !Number.isInteger(value)) return 'must be a whole number';
      if (value < spec.min || value > spec.max) return `must be between ${spec.min} and ${spec.max}`;
      return null;
    }
  }
}

function show(value: unknown): string {
  const s = typeof value === 'string' ? JSON.stringify(value) : String(JSON.stringify(value) ?? value);
  return s.length > 40 ? `${s.slice(0, 37)}...` : s;
}

export interface Validation {

  config: ChesslabConfig;

  problems: string[];
}

export function validateConfig(input: unknown, base: ChesslabConfig = DEFAULT_CONFIG): Validation {
  const config = cloneConfig(base);
  const problems: string[] = [];
  if (!isRecord(input)) {
    problems.push('the config must be a JSON object');
    return { config, problems };
  }
  const schema = CONFIG_SCHEMA as Record<string, Record<string, FieldSpec>>;
  const out = config as unknown as Record<string, Record<string, unknown>>;
  for (const [section, body] of Object.entries(input)) {
    if (!Object.hasOwn(schema, section)) { problems.push(`${section}: unknown section, ignored`); continue; }
    if (!isRecord(body)) { problems.push(`${section}: must be an object`); continue; }
    for (const [key, value] of Object.entries(body)) {
      if (!Object.hasOwn(schema[section], key)) { problems.push(`${section}.${key}: unknown setting, ignored`); continue; }
      const why = fieldProblem(schema[section][key], value);
      if (why) problems.push(`${section}.${key}: ${why} (got ${show(value)})`);
      else out[section][key] = value;
    }
  }
  return { config, problems };
}

export function configPath(dataDir: string = resolveDataDir()): string {
  return path.join(dataDir, 'config.json');
}

export type ConfigSource = 'defaults' | 'file';

export interface ConfigRead extends Validation {

  source: ConfigSource;
}

export function readConfigFile(file: string): ConfigRead {
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return { config: cloneConfig(DEFAULT_CONFIG), problems: [], source: 'defaults' };
    return { config: cloneConfig(DEFAULT_CONFIG), problems: [`cannot read the file (${code ?? (err as Error).message})`], source: 'defaults' };
  }
  let doc: unknown;
  try {
    doc = JSON.parse(raw);
  } catch (err) {
    return { config: cloneConfig(DEFAULT_CONFIG), problems: [`not valid JSON (${(err as Error).message})`], source: 'defaults' };
  }
  const v = validateConfig(doc);
  return { ...v, source: isRecord(doc) ? 'file' : 'defaults' };
}

export interface ConfigState extends ConfigRead {
  path: string;

  loadedAt: number;
}

type ChangeListener = (next: ChesslabConfig, prev: ChesslabConfig) => void;

const RECHECK_MS = 1000;

let state: ConfigState | null = null;
let stamp = '';
let checkedAt = 0;
let loggedProblems = '';
const listeners = new Set<ChangeListener>();

function fileStamp(file: string): string {
  try {
    const st = fs.statSync(file);
    return `${st.ino}:${st.size}:${st.mtimeMs}`;
  } catch {
    return 'absent';
  }
}

const sameConfig = (a: ChesslabConfig, b: ChesslabConfig) => JSON.stringify(a) === JSON.stringify(b);

function load(file: string): ConfigState {
  const prev = state;

  const before = fileStamp(file);
  const read = readConfigFile(file);
  const next: ConfigState = { ...read, path: file, loadedAt: Date.now() };
  state = next;
  stamp = before;
  checkedAt = Date.now();

  const signature = `${file}\n${before}\n${read.problems.join('\n')}`;
  if (read.problems.length && signature !== loggedProblems) {
    console.warn(`[config] ${file}: ${read.problems.length} problem(s), the default is used for each:\n  ${read.problems.join('\n  ')}`);
  }
  loggedProblems = signature;
  if (prev && !sameConfig(prev.config, next.config)) notify(next.config, prev.config);
  return next;
}

function notify(next: ChesslabConfig, prev: ChesslabConfig): void {
  for (const cb of [...listeners]) {
    try { cb(cloneConfig(next), cloneConfig(prev)); } catch (err) { console.error('[config] a change listener failed:', err); }
  }
}

export function configState(): ConfigState {
  const file = configPath();
  try {
    if (!state || state.path !== file) return load(file);
    const now = Date.now();
    if (now - checkedAt >= RECHECK_MS || now < checkedAt) {
      checkedAt = now;
      if (fileStamp(file) !== stamp) return load(file);
    }
    return state;
  } catch (err) {

    console.error('[config] unexpected failure, using defaults:', err);
    return state ?? { config: cloneConfig(DEFAULT_CONFIG), problems: [String(err)], source: 'defaults', path: file, loadedAt: Date.now() };
  }
}

export function getConfig(): ChesslabConfig {
  return cloneConfig(configState().config);
}

export function reloadConfig(): ConfigState {
  const file = configPath();
  try { return load(file); } catch { return configState(); }
}

export function onConfigChange(cb: ChangeListener): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

export type UpdateResult = { ok: true; state: ConfigState } | { ok: false; problems: string[] };

export function updateConfig(patch: unknown): UpdateResult {
  const current = configState();
  const v = validateConfig(patch, current.config);
  if (v.problems.length) return { ok: false, problems: v.problems };
  const file = current.path;
  const tmp = `${file}.tmp-${process.pid}`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, `${JSON.stringify(v.config, null, 2)}\n`);
    fs.renameSync(tmp, file);
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch {  }
    return { ok: false, problems: [`could not write ${file}: ${(err as Error).message}`] };
  }
  return { ok: true, state: load(file) };
}

let watching: string | null = null;

export function watchConfig(intervalMs = 5000): void {
  const file = configPath();
  if (watching === file) return;
  unwatchConfig();
  watching = file;
  fs.watchFile(file, { interval: intervalMs, persistent: false }, () => {
    try { if (fileStamp(file) !== stamp) load(file); } catch (err) { console.error('[config] reload failed:', err); }
  });
}

export function unwatchConfig(): void {
  if (!watching) return;
  fs.unwatchFile(watching);
  watching = null;
}

export function lightSyncKilled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.CHESSLAB_LIGHTSYNC === '0';
}

export function effectiveSyncMode(config: ChesslabConfig = getConfig(), env: NodeJS.ProcessEnv = process.env): SyncMode {
  return lightSyncKilled(env) ? 'off' : config.sync.mode;
}

export interface ConfigView {
  config: ChesslabConfig;
  effective: { syncMode: SyncMode; syncForcedOff: boolean };
  source: ConfigSource;
  problems: string[];
  path: string;
  defaults: ChesslabConfig;
  limits: typeof CONFIG_SCHEMA;
}

export function configView(): ConfigView {
  const s = configState();
  return {
    config: cloneConfig(s.config),
    effective: { syncMode: effectiveSyncMode(s.config), syncForcedOff: lightSyncKilled() },
    source: s.source,
    problems: [...s.problems],
    path: s.path,
    defaults: cloneConfig(DEFAULT_CONFIG),
    limits: CONFIG_SCHEMA,
  };
}
