import type { ToolLine } from '../../shared/claims';
import { numberLine, renderClock } from './context';
import { evalText } from './tools/evaluate';
import type { Answer, MetricCite, ReviewContext, RenderedSentence, ToolResult, Trace } from './types';

export const TOKEN_RE = /\{(eval|n|line):([A-Za-z0-9_.]+)\}/g;
export const LINE_SHOW_PLIES = 8;

export function dedash(text: string): string {
  return text
    .replace(/(\d)\s*[\u2013\u2014]\s*(\d)/g, '$1 to $2')
    .replace(/\s*[\u2013\u2014]\s*/g, ', ')
    .replace(/,\s*,/g, ',')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/^,\s*/, '');
}

export interface RenderSource {
  results: ToolResult[];
  ctx: ReviewContext | null;
}

export function sourceOf(trace: Trace, ctx: ReviewContext | null): RenderSource {
  return { results: trace.results, ctx };
}

export function findLine(src: RenderSource, id: string): ToolLine | null {
  for (const r of src.results) for (const l of r.lines) if (l.id === id) return l;
  return null;
}

const PCT = /^(esBefore|esAfter|esLoss|drop|whiteWinChance|m\dWinChance|gap)$/;

export function formatField(field: string, v: number): string {
  const leaf = field.split('.').pop() ?? field;
  if (PCT.test(leaf)) return `${Math.round(v)}%`;
  if (leaf === 'think') return `${Math.round(v)} second${Math.round(v) === 1 ? '' : 's'}`;
  if (leaf === 'clock') return renderClock(v);
  if (leaf === 'materialSwing' || leaf === 'materialDelta') {
    const n = Math.abs(Math.round(v));
    if (!n) return 'no change in material';
    return `a ${v < 0 ? 'loss' : 'gain'} of ${n} point${n === 1 ? '' : 's'} of material`;
  }
  if (leaf === 'material') {
    const n = Math.abs(Math.round(v));
    return n ? `${v > 0 ? 'White' : 'Black'} ahead by ${n} point${n === 1 ? '' : 's'}` : 'level material';
  }
  if (Number.isInteger(v)) return String(v);
  return String(Math.round(v * 100) / 100);
}

function historyPercent(r: ToolResult, field: string): string | null {
  if (r.tool !== 'my_history') return null;
  const m = /^m(\d+)\.(value|lo|hi)$/.exec(field);
  if (!m) return null;
  const metrics = (r.output as { metrics?: Array<{ unit?: string }> }).metrics;
  if (metrics?.[Number(m[1]) - 1]?.unit !== '%') return null;
  const v = r.fields[field];
  return `${Math.abs(v) >= 10 ? Math.round(v) : Math.round(v * 10) / 10}%`;
}

function resolveEval(src: RenderSource, id: string): string | null {
  const line = findLine(src, id);
  if (line) return evalText(line.score, line.fromFen, (line.budget.depth ?? 0) >= 99 ? null : line.budget.depth ?? null);
  const r = src.results.find((x) => x.id === id);
  if (r?.evalOf) return evalText(r.evalOf.score, r.evalOf.fen, r.evalOf.depth >= 99 ? null : r.evalOf.depth);
  return null;
}

function historyCite(r: ToolResult, field: string): Omit<MetricCite, 'span'> | null {
  if (r.tool !== 'my_history') return null;
  const m = /^m(\d+)\.(\w+)$/.exec(field);
  if (m) {
    const metrics = (r.output as { metrics?: Array<{ key?: string }> }).metrics;
    const key = metrics?.[Number(m[1]) - 1]?.key;
    return key ? { call: r.id, key, field: m[2] } : null;
  }
  return { call: r.id, key: null, field };
}

function resolveNumber(src: RenderSource, ref: string): { text: string; cite: Omit<MetricCite, 'span'> | null } | null {
  const parts = ref.split('.');
  for (let k = parts.length - 1; k >= 1; k--) {
    const id = parts.slice(0, k).join('.');
    const field = parts.slice(k).join('.');
    const r = src.results.find((x) => x.id === id);
    if (r && field in r.fields) return { text: historyPercent(r, field) ?? formatField(field, r.fields[field]), cite: historyCite(r, field) };
    const f = src.ctx?.focus.find((x) => x.id === id);
    if (f && field in f.fields) return { text: formatField(field, f.fields[field]), cite: null };
  }
  return null;
}

function resolveLine(src: RenderSource, id: string): string | null {
  const l = findLine(src, id);
  if (!l || !l.sans.length) return null;
  return numberLine(l.fromFen, l.sans.slice(0, LINE_SHOW_PLIES));
}

export function renderSentence(text: string, about: RenderedSentence['about'], src: RenderSource): RenderedSentence {
  const clean = dedash(text);
  let out = '';
  let last = 0;
  const trusted: Array<[number, number]> = [];
  const unresolved: string[] = [];
  const lineIds: string[] = [];
  const cites: MetricCite[] = [];
  for (const m of clean.matchAll(TOKEN_RE)) {
    const at = m.index ?? 0;
    out += clean.slice(last, at);
    last = at + m[0].length;
    const kind = m[1];
    const id = m[2];
    const num = kind === 'n' ? resolveNumber(src, id) : null;
    const val = kind === 'eval' ? resolveEval(src, id) : kind === 'n' ? num?.text ?? null : resolveLine(src, id);
    if (val === null) { unresolved.push(m[0]); out += m[0]; continue; }

    if (val.endsWith('%')) { const pc = /^\s*(?:per\s?cent|%)(?![A-Za-z])/i.exec(clean.slice(last)); if (pc) last += pc[0].length; }
    if (kind === 'line') lineIds.push(id);
    if (num?.cite) cites.push({ ...num.cite, span: [out.length, out.length + val.length] });
    trusted.push([out.length, out.length + val.length]);
    out += val;
  }
  out += clean.slice(last);
  const lead = out.length - out.trimStart().length;
  return {
    text: out.trim(), about, trusted: shiftTrim(out, trusted), unresolved, lineIds,
    cites: cites.map((c) => ({ ...c, span: [c.span[0] - lead, c.span[1] - lead] as [number, number] })),
  };
}

function shiftTrim(s: string, spans: Array<[number, number]>): Array<[number, number]> {
  const lead = s.length - s.trimStart().length;
  return lead ? spans.map(([a, b]) => [a - lead, b - lead] as [number, number]) : spans;
}

export function renderAnswer(answer: Answer, src: RenderSource): RenderedSentence[] {
  return answer.sentences.map((s) => renderSentence(s.text, s.about ?? null, src));
}
