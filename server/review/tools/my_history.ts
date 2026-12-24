import type { Fact } from '../../../shared/claims';
import type { EvidenceReport, Metric } from '../../model/evidence';
import { EVIDENCE_KEYS } from '../../model/evidenceKeys';
import { meaningOf, type MetricMeaning } from '../../model/evidenceMeaning';
import type { ToolDef } from './index';

export const MAX_METRICS = 12;

export const DEFAULT_KEYS = [
  'loss.per100.opening', 'loss.per100.middlegame', 'loss.per100.endgame',
  'plus3.won', 'plus3.drawn', 'plus3.lost', 'plus3.lostOnTime',
  'accuracy.overall', 'snap.rr', 'tactics.allowedPerGame', 'tactics.punished',
];

export const LEGACY_KEYS: ReadonlySet<string> = new Set(['convert.plus3']);

const LEGACY_WITH: Record<string, string> = { 'convert.plus3': 'plus3' };

const fmt = (x: number | null, unit: string) => {
  if (x === null) return 'none';
  const r = Math.abs(x) >= 100 ? Math.round(x) : Math.round(x * 100) / 100;
  return unit === '%' ? `${r}%` : String(r);
};
const r2 = (x: number | null) => (x === null ? null : Math.round(x * 100) / 100);

export function populationText(report: EvidenceReport): string {
  const o = report.opts;
  const tc = o.timeClasses.join(' and ');
  const from = new Date(o.fromTs * 1000).toISOString().slice(0, 10);
  const to = new Date(o.toTs * 1000).toISOString().slice(0, 10);
  return `his ${tc} games that ended from ${from} to ${to} (the last ${o.windowDays} days) with his rating before the game at ${o.ratingFloor} or more: ${report.games.window} games, ${report.games.analysed} of them with engine analysis. This is not "his last ${report.games.window} games": only games of that time class and rating count, and each metric rests on its own part of them (its n and games).`;
}

export function metricText(key: string, m: Metric, meaning: MetricMeaning | null = meaningOf(key), population = ''): string {
  const iv = m.lo !== null && m.hi !== null ? ` (95% interval ${fmt(m.lo, m.unit)} to ${fmt(m.hi, m.unit)})` : '';
  const head = `${key}${meaning ? ` (${meaning.label})` : ''}: ${fmt(m.value, m.unit)} ${m.unit}${iv}`;
  if (!meaning) return `${head}, n ${m.n}, ${m.nGames} games${m.thin ? ', thin sample' : ''}`;
  return [
    head,
    `means: ${meaning.definition}`,
    `unit: ${meaning.unit}; ${meaning.direction}`,
    `sample: ${sampleText(m, meaning)}${population ? `, out of ${population}` : ''}`,
    ...(meaning.caveat ? [`caveat: ${meaning.caveat}`] : []),
  ].join('. ');
}

function sampleText(m: Metric, meaning: MetricMeaning | null): string {
  const nOf = meaning?.nOf ?? 'units';
  const head = /games$/.test(nOf) && m.n === m.nGames ? `${m.n} ${nOf}` : `n ${m.n} ${nOf} from ${m.nGames} games`;
  return `${head}${m.thin ? ' (thin: too few to quote)' : ''}`;
}

const ORDER = new Map<string, number>(EVIDENCE_KEYS.map((k, i) => [k, i]));

function familyOf(key: string): string { return meaningOf(key)?.family ?? key; }

function familyMembers(family: string, metrics: Record<string, Metric>): string[] {
  return EVIDENCE_KEYS.filter((k) => k in metrics && familyOf(k) === family && !LEGACY_KEYS.has(k));
}

function topicMatches(key: string, t: string): boolean {
  if (LEGACY_KEYS.has(key)) return false;
  if (key.toLowerCase().includes(t)) return true;
  const m = meaningOf(key);
  return !!m && m.topics.some((w) => { const x = w.toLowerCase(); return x === t || (t.length >= 4 && (x.startsWith(t) || t.startsWith(x) && x.length >= 4)); });
}

interface Picked { keys: string[]; more: string[]; notMeasured: string[]; noData: string[] }

export function pickKeys(metrics: Record<string, Metric>, input: { keys?: string[]; topic?: string }): Picked {
  const groups: string[][] = [];
  const seen = new Set<string>();
  const addGroup = (keys: string[]) => { const g = keys.filter((k) => !seen.has(k)); g.forEach((k) => seen.add(k)); if (g.length) groups.push(g); };
  const expand = (key: string): string[] => {
    const fam = familyMembers(familyOf(key), metrics);
    return fam.length && fam.length <= MAX_METRICS ? fam : [key];
  };
  if (Array.isArray(input.keys) && input.keys.length) {
    for (const k of input.keys.map(String)) {
      if (!(k in metrics)) continue;
      if (LEGACY_KEYS.has(k)) { addGroup([k]); const w = LEGACY_WITH[k]; if (w) addGroup(familyMembers(w, metrics)); continue; }
      addGroup(expand(k));
    }
  } else if (typeof input.topic === 'string' && input.topic.trim()) {
    const t = input.topic.trim().toLowerCase();
    const hits = Object.keys(metrics).filter((k) => topicMatches(k, t)).sort((a, b) => (ORDER.get(a) ?? 0) - (ORDER.get(b) ?? 0));
    const byFamily = new Map<string, string[]>();
    for (const k of hits) { const f = familyOf(k); byFamily.set(f, [...(byFamily.get(f) ?? []), k]); }
    for (const [fam, ks] of byFamily) {
      const all = familyMembers(fam, metrics);
      if (all.length <= MAX_METRICS) addGroup(all);
      else addGroup([...ks].sort((a, b) => (metrics[b].n - metrics[a].n) || ((ORDER.get(a) ?? 0) - (ORDER.get(b) ?? 0))));
    }
  } else {
    addGroup(DEFAULT_KEYS.filter((k) => k in metrics));
  }

  const keys: string[] = [];
  const more: string[] = [];
  const notMeasured: string[] = [];
  const noData: string[] = [];
  for (const g of groups) {
    const usable = g.filter((k) => {
      const m = metrics[k];
      if (m && m.value !== null) return true;
      if (/^motif\./.test(k) && meaningOf(k)?.caveat?.startsWith('Not measured')) notMeasured.push(k);
      else noData.push(k);
      return false;
    });
    const room = MAX_METRICS - keys.length;
    if (usable.length <= room) keys.push(...usable);
    else if (familyMembers(familyOf(usable[0]), metrics).length > MAX_METRICS) { keys.push(...usable.slice(0, room)); more.push(...usable.slice(room)); }
    else more.push(...usable);
  }
  return { keys, more, notMeasured, noData };
}

export const myHistoryTool: ToolDef = {
  name: 'my_history',
  prefix: 'hist',
  description: 'His own statistics from his analysed games. Every metric comes with what it means (definition), its unit, which direction is good, the sample and window it rests on, a 95% interval and, where a natural reading would be wrong, a caveat: quote it by its definition. Give "keys" (exact metric names) or a "topic" word (for example phase, endgame, think, time, convert, tactics, motif, opening, accuracy). Families come back whole (all think buckets; won, drawn and lost from +3). Without either it returns a short overview. Any claim about his habits needs this tool.',
  inputSchema: {
    type: 'object',
    properties: {
      keys: { type: 'array', items: { type: 'string' }, maxItems: MAX_METRICS },
      topic: { type: 'string' },
    },
    additionalProperties: false,
  },
  async run(input, env, id) {
    const report = await env.evidence?.();
    if (!report) return env.fail(id, 'my_history', null, 'his statistics are not available');
    const metrics = report.metrics as Record<string, Metric>;
    const inp = input as { keys?: string[]; topic?: string };
    const picked = pickKeys(metrics, inp);
    if (!picked.keys.length) {
      const why = picked.notMeasured.length ? ` (not measured, detector off: ${picked.notMeasured.join(', ')})` : '';
      return env.fail(id, 'my_history', null, `no metric with data matches${why}; topics: phase, loss, endgame, think, time, trouble, convert, tactics, motif, opening, accuracy; keys look like plus3.won, loss.per100.middlegame, snap.table.60+`);
    }
    const population = populationText(report);
    const o = report.opts;
    const facts: Fact[] = [];
    const fields: Record<string, number> = {
      games: report.games.window, analysed: report.games.analysed, days: o.windowDays, floor: o.ratingFloor,
      ...(o.currentRapid !== null ? { rating: o.currentRapid } : {}),
    };
    facts.push({ id, type: 'history', key: '', text: `population: ${population}`, values: { ...fields } });
    const caveatAt = new Map<string, string>();
    const out = picked.keys.map((k, i) => {
      const m = metrics[k];
      const meaning = meaningOf(k);
      const ref = `m${i + 1}`;
      const values: Record<string, number> = { n: m.n, games: m.nGames };
      if (m.value !== null) { fields[`${ref}.value`] = Math.round(m.value * 100) / 100; values.value = m.value; }
      if (m.lo !== null) { fields[`${ref}.lo`] = Math.round(m.lo * 100) / 100; values.lo = m.lo; }
      if (m.hi !== null) { fields[`${ref}.hi`] = Math.round(m.hi * 100) / 100; values.hi = m.hi; }
      fields[`${ref}.n`] = m.n;
      fields[`${ref}.games`] = m.nGames;
      facts.push({ id: `${id}.${ref}`, type: 'history', key: k, text: metricText(k, m, meaning, population), values, unit: m.unit });
      return {
        ref, key: k, label: meaning?.label ?? k,
        value: r2(m.value), lo: r2(m.lo), hi: r2(m.hi), unit: m.unit,
        means: meaning?.definition ?? '',
        unitWords: meaning?.unit ?? m.unit,
        direction: meaning?.direction ?? '',
        sample: sampleText(m, meaning),

        ...(meaning?.caveat ? { caveat: caveatAt.get(meaning.caveat) ?? (caveatAt.set(meaning.caveat, `as for ${ref}`), meaning.caveat) } : {}),
      };
    });
    return {
      id, tool: 'my_history', ok: true, fen: null,
      output: {
        id, asOf: report.asOf,
        population,
        metrics: out,
        ...(picked.more.length ? { more: `${picked.more.length} more key${picked.more.length === 1 ? '' : 's'} match, not shown: ${picked.more.join(', ')} (ask for them by name)` } : {}),
        ...(picked.notMeasured.length ? { notMeasured: `detector switched off, so no number (never say he never does these): ${picked.notMeasured.join(', ')}` } : {}),
        ...(picked.noData.length ? { noData: picked.noData.join(', ') } : {}),
        howToQuote: 'Say what a metric counts in the words of its "means", in its unit, for its population. A share of games he lost is never a conversion or win rate. Think-time numbers are associations, not causes. Cite values as {n:histK.mJ.value} (also .lo, .hi, .n, .games) and the window as {n:histK.games}, {n:histK.analysed}, {n:histK.days}, {n:histK.floor}.',
      },
      facts, lines: [], fields, evalOf: null, ms: 0,
    };
  },
};
