import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import type { IncomingMessage } from 'http';
import type { Express } from 'express';
import type { WebSocket } from 'ws';

export type WsHandler = (ws: WebSocket, req: IncomingMessage) => void;

export interface Feature {

  name: string;

  mount?(app: Express): void;

  boot?(): void | Promise<void>;

  stop?(): void | Promise<void>;

  ws?: Record<string, WsHandler>;
}

export interface FeatureStatus {
  name: string;
  file: string;
  mounted: boolean;
  booted: boolean;
  error: string | null;
}

interface Loaded {
  feature: Feature | null;
  status: FeatureStatus;
}

const FEATURES_DIR = path.dirname(fileURLToPath(import.meta.url));
const FEATURE_FILE = /\.feature\.ts$/;

let loaded: Loaded[] = [];

const strict = () => process.env.CHESSLAB_FEATURES_STRICT === '1';

function fail(entry: Loaded, stage: string, err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  entry.status.error = `${stage}: ${message}`;
  console.error(`[features] ${entry.status.name} failed to ${stage}:`, err);
  if (strict()) throw err instanceof Error ? err : new Error(message);
}

export function featureFiles(dir: string = FEATURES_DIR): string[] {
  let names: string[];
  try { names = fs.readdirSync(dir); } catch { return []; }
  return names.filter((n) => FEATURE_FILE.test(n)).sort();
}

export function featureFromModule(mod: Record<string, unknown>): Feature | null {
  for (const candidate of [mod.default, mod.feature, mod]) {
    if (candidate && typeof candidate === 'object' && typeof (candidate as Feature).name === 'string') {
      return candidate as Feature;
    }
  }
  return null;
}

export async function loadFeatures(dir: string = FEATURES_DIR): Promise<FeatureStatus[]> {
  loaded = [];
  const seen = new Set<string>();
  for (const file of featureFiles(dir)) {
    const fallbackName = file.replace(FEATURE_FILE, '');
    const entry: Loaded = { feature: null, status: { name: fallbackName, file, mounted: false, booted: false, error: null } };
    loaded.push(entry);
    try {
      const mod = (await import(pathToFileURL(path.join(dir, file)).href)) as Record<string, unknown>;
      const feature = featureFromModule(mod);
      if (!feature) throw new Error('no Feature export (need a default export with a name)');
      if (seen.has(feature.name)) throw new Error(`duplicate feature name "${feature.name}"`);
      seen.add(feature.name);
      entry.feature = feature;
      entry.status.name = feature.name;
    } catch (err) {
      fail(entry, 'load', err);
    }
  }
  return featureStatus();
}

export function mountFeatures(app: Express): void {
  for (const entry of loaded) {
    if (!entry.feature || entry.status.error) continue;
    try {
      entry.feature.mount?.(app);
      entry.status.mounted = true;
    } catch (err) {
      fail(entry, 'mount', err);
    }
  }
  app.get('/api/features', (_req, res) => { res.json({ features: featureStatus() }); });
}

export function featureWsHandlers(): Record<string, WsHandler> {
  const out: Record<string, WsHandler> = {};
  for (const entry of loaded) {
    if (!entry.feature || entry.status.error) continue;
    Object.assign(out, entry.feature.ws ?? {});
  }
  return out;
}

export async function bootFeatures(): Promise<void> {
  for (const entry of loaded) {
    if (!entry.feature || entry.status.error) continue;
    try {
      await entry.feature.boot?.();
      entry.status.booted = true;
    } catch (err) {
      fail(entry, 'boot', err);
    }
  }
}

export async function stopFeatures(): Promise<void> {
  for (const entry of [...loaded].reverse()) {
    if (!entry.feature) continue;
    try {
      await entry.feature.stop?.();
    } catch (err) {
      console.error(`[features] ${entry.status.name} failed to stop:`, err);
    }
  }
}

export function featureStatus(): FeatureStatus[] {
  return loaded.map((e) => ({ ...e.status }));
}
