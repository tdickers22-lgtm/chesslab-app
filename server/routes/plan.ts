import { Router } from 'express';
import { db, getMeta, setMeta } from '../db/index';
import {
  activityOn, addDays, carriedFrom, localDate, ratioFor,
  type AskItem, type DayActivity, type PlanKind,
} from '../model/plandebt';
import { withBlockId } from '../model/session/context';
import { activeSession, finishBlock } from '../model/session/store';
import { LEGACY_KIND, composePlan } from './session';
import type { ActivityId, Block, BlockRow } from '../model/session/types';
import { playerName } from '../../shared/identity';

const router = Router();

const envNum = (name: string, dflt: number): number => {
  const n = process.env[name] == null ? NaN : Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : dflt;
};

const SESSION_MINUTES = envNum('CHESSLAB_SESSION_MINUTES', 120);

function humanTheme(t: string): string {
  return t
    .replace(/^allowed:/, '')
    .replace(/[_-]/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .trim();
}

function greeting(): string {
  const h = new Date().getHours();
  const part = h < 5 ? 'Late night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  return playerName() ? `${part}, ${playerName()}` : part;
}

function planKey(date = localDate()): string { return `plan_${date}`; }
function getCompletions(date = localDate()): Record<string, boolean> {
  try { return JSON.parse(getMeta(planKey(date)) || '{}'); } catch { return {}; }
}
function markComplete(kind: PlanKind, date = localDate()): void {
  const cur = getCompletions(date);
  cur[kind] = true;
  setMeta(planKey(date), JSON.stringify(cur));
}

export function activeDays(): Set<string> {
  const set = new Set<string>();
  const add = (rows: any[]) => { for (const r of rows) if (r.d) set.add(r.d as string); };
  add(db.prepare(`SELECT DISTINCT date(ts/1000,'unixepoch','localtime') d FROM attempts`).all() as any[]);
  add(db.prepare(`SELECT DISTINCT date(ts/1000,'unixepoch','localtime') d FROM coach_games WHERE result != 'abandoned'`).all() as any[]);
  add(db.prepare(`SELECT DISTINCT date(last_review/1000,'unixepoch','localtime') d FROM srs_cards WHERE last_review IS NOT NULL`).all() as any[]);

  add(db.prepare(`SELECT DISTINCT date(end_time,'unixepoch','localtime') d FROM rated_games
                   WHERE time_class IN ('rapid','blitz')`).all() as any[]);
  for (const row of db.prepare(`SELECT key, value FROM meta WHERE key LIKE 'plan\\_%' ESCAPE '\\'`).all() as any[]) {
    try {
      const done = JSON.parse(row.value || '{}');
      if (done && Object.keys(done).some((k) => done[k])) set.add(String(row.key).slice(5));
    } catch {  }
  }
  return set;
}

function computeStreak(active: Set<string>): number {
  const today = localDate();
  let cursor = active.has(today) ? today : addDays(today, -1);
  let n = 0;
  while (active.has(cursor)) { n++; cursor = addDays(cursor, -1); }
  return n;
}

export function activeInLast(active: Set<string>, days: number): number {
  const today = localDate();
  let n = 0;
  for (let i = 0; i < days; i++) if (active.has(addDays(today, -i))) n++;
  return n;
}

interface PlanItem {
  kind: PlanKind;
  title: string;
  subtitle: string;
  minutes: number;
  cta: { label: string; to: string; external?: boolean };
  count?: number;
  done: boolean;
  carriedFrom?: string;
  ref?: string;
}

const CTA_LABEL: Readonly<Record<ActivityId, string>> = Object.freeze({
  review: 'Review',
  safecheck: 'Start',
  srs: 'Review',
  convert: 'Play it out',
  rookeg: 'Play it out',
  recall: 'Review',
  coach: 'Play',
  deepcalc: 'Calculate',
  study: 'Open lesson',
  tactics: 'Solve',
  repertoire: 'Study',
  warmup: 'Solve',
  play: 'Play on chess.com',
});

const LEGACY_DETECTABLE: ReadonlySet<ActivityId> = new Set<ActivityId>([
  'review', 'srs', 'recall', 'tactics', 'warmup', 'study', 'coach', 'play',
]);

function refFor(block: Pick<Block, 'target'>): string | undefined {
  if (block.target.gameId) return block.target.gameId;
  if (block.target.courseId) return `${block.target.courseId}:${block.target.lessonId ?? ''}`;
  if (block.target.themes?.length) return block.target.themes.join(',');
  return undefined;
}

function subtitleFor(block: Block): string {
  const units = block.units ? `${block.units.n} ${block.units.unit}` : null;
  const themes = block.target.themes?.length
    ? block.target.themes.map(humanTheme).join(' · ')
    : null;
  return [units, themes, block.reason].filter(Boolean).join(', ');
}

function itemFrom(block: Block, blockId?: string): PlanItem {
  const external = block.deepLink.startsWith('http');

  const to = withBlockId(block.deepLink, blockId ?? block.id);
  return {
    kind: LEGACY_KIND[block.kind],
    title: block.title,
    subtitle: subtitleFor(block),
    minutes: block.minutes,
    cta: { label: CTA_LABEL[block.kind], to, ...(external ? { external: true } : {}) },
    count: block.units?.n,
    done: false,
    ref: refFor(block),
  };
}

function legacyDone(item: PlanItem, kind: ActivityId, act: DayActivity, comp: Record<string, boolean>): boolean {
  if (comp[item.kind]) return true;
  if (!LEGACY_DETECTABLE.has(kind)) return false;
  const ask: AskItem = { kind: item.kind, minutes: item.minutes, count: item.count, ref: item.ref };
  return ratioFor(ask, act, comp) >= 1;
}

function frozenBlocks(planJson: string): Map<number, Block> {
  try {
    return new Map((JSON.parse(planJson) as Block[]).map((b) => [b.pos, b]));
  } catch {
    return new Map();
  }
}

interface BuiltPlan {
  items: PlanItem[];
  targetMinutes: number;
  plannedMinutes: number;
  doneMinutes: number;
  sessionId: string | null;
}

function fromSession(
  rows: BlockRow[],
  planJson: string,
  askedMinutes: number,
  comp: Record<string, boolean>,
  act: DayActivity,
): Omit<BuiltPlan, 'sessionId'> {
  const frozen = frozenBlocks(planJson);
  const items: PlanItem[] = [];
  let planned = 0;
  let done = 0;
  for (const row of rows) {
    const block = frozen.get(row.pos);
    if (!block) continue;
    const item = itemFrom(block, row.id);

    item.done = row.status === 'done' || row.status === 'dropped' || legacyDone(item, row.kind, act, comp);
    items.push(item);
    planned += row.planned_minutes;
    done += Math.min(row.planned_minutes, row.realized_minutes ?? 0);
  }
  return { items, targetMinutes: askedMinutes, plannedMinutes: planned, doneMinutes: Math.round(done) };
}

function buildPlan() {
  const today = localDate();
  const act = activityOn(today);
  const comp = getCompletions(today);

  const running = activeSession();
  let built: BuiltPlan;
  if (running) {
    built = {
      ...fromSession(running.blocks, running.session.plan_json, running.session.asked_minutes, comp, act),
      sessionId: running.session.id,
    };
  } else {

    const plan = composePlan(SESSION_MINUTES, { withCounterfactual: false });
    const items = plan.blocks.map((block) => {
      const item = itemFrom(block);
      item.done = legacyDone(item, block.kind, act, comp);
      return item;
    });
    const planned = items.reduce((sum, it) => sum + it.minutes, 0);
    const doneMinutes = items.reduce((sum, it) => sum + (it.done ? it.minutes : 0), 0);
    built = { items, targetMinutes: plan.minutes, plannedMinutes: planned, doneMinutes, sessionId: null };
  }

  for (const it of built.items) {
    const from = carriedFrom(it.kind, it.ref, today);
    if (from && !it.done) it.carriedFrom = from;
  }

  const active = activeDays();
  const streak = computeStreak(active);
  const best = Math.max(streak, Number(getMeta('streak_best') ?? 0));
  if (best > Number(getMeta('streak_best') ?? 0)) setMeta('streak_best', String(best));

  return {
    greeting: greeting(),
    date: today,
    streak,
    best,
    active30: activeInLast(active, 30),
    active7: activeInLast(active, 7),
    activeToday: active.has(today),
    allDone: built.items.every((it) => it.done),
    items: built.items,
    targetMinutes: built.targetMinutes,
    plannedMinutes: built.plannedMinutes,
    doneMinutes: built.doneMinutes,
    remainingMinutes: Math.max(0, built.plannedMinutes - built.doneMinutes),

    carriedMinutes: 0,
    carriedFrom: [] as Array<{ date: string; minutes: number }>,
    carryNote: null as string | null,
    totalMinutes: built.plannedMinutes,
    sessionId: built.sessionId,
    done: act,
  };
}

const KINDS: PlanKind[] = ['drill', 'puzzles', 'coach', 'repertoire', 'review', 'study', 'play'];

router.get('/', (_req, res) => {
  try {
    res.json(buildPlan());
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

router.post('/complete', (req, res) => {
  const kind = req.body?.kind as PlanKind;
  if (!KINDS.includes(kind)) {
    res.status(400).json({ error: `kind must be one of ${KINDS.join('|')}` });
    return;
  }
  try {
    const running = activeSession();
    const row = running?.blocks.find((b) => LEGACY_KIND[b.kind] === kind && b.status == null) ?? null;
    if (running && row) finishBlock(running.session.id, row.id, { status: 'done' });
    else markComplete(kind);
    res.json(buildPlan());
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

export default router;
