import { Chess } from 'chess.js';
import { build, idxOf, type Color, type Pin, type PieceType } from '../../../shared/chess/attackgraph';
import { hanging as seeHanging } from '../../../shared/chess/see';

export interface HangingMark { square: string; color: Color; see: number; by: string; mine: boolean }
export interface PinMark { pinner: string; pinned: string; target: string; kind: Pin['kind']; color: Color; mine: boolean; pinnedType: PieceType; targetType: PieceType }
export interface CheckMark { from: string; to: string; san: string; mate: boolean }
export interface ControlMark { square: string; net: number; side: Color }
export interface ThreatMark { from: string; to: string; san: string }

export interface OverlayFacts {
  fen: string;

  perspective: Color;
  hanging: HangingMark[];
  pins: PinMark[];
  checks: CheckMark[];
  control: ControlMark[];
}

export interface OverlayToggles {

  threats: boolean;
  checks: boolean;
  control: boolean;
}

export const DEFAULT_TOGGLES: OverlayToggles = { threats: true, checks: false, control: false };

export interface OverlayShape {
  orig: string;
  dest?: string;
  brush?: string;
  customSvg?: { html: string; center?: 'orig' | 'dest' | 'label' };
  below?: boolean;
  modifiers?: { lineWidth?: number };
}

export type OverlayBrush = 'threat' | 'pin' | 'best' | 'line' | 'lineFaint' | 'played';

const SQUARES: string[] = [];
for (let r = 1; r <= 8; r++) for (const f of 'abcdefgh') SQUARES.push(`${f}${r}`);

export function overlayFacts(fen: string, perspective: Color): OverlayFacts {
  const g = build(fen);
  const hanging = seeHanging(fen).map((h) => ({ square: h.square, color: h.color, see: h.see, by: h.by, mine: h.color === perspective }));
  const pins = g.pins.map((p) => ({
    pinner: p.pinner, pinned: p.pinned, target: p.target, kind: p.kind, color: p.color, mine: p.color === perspective,
    pinnedType: g.cells[idxOf(p.pinned)]!.type, targetType: g.cells[idxOf(p.target)]!.type,
  }));
  const checks = g.checks.map((c) => ({ from: c.from, to: c.to, san: c.san, mate: c.mate }));
  const opp: Color = perspective === 'w' ? 'b' : 'w';
  const control: ControlMark[] = [];
  for (const sq of SQUARES) {
    const net = g.attackers(sq, perspective).length - g.attackers(sq, opp).length;
    if (net >= 1) control.push({ square: sq, net, side: perspective });
    else if (net <= -1) control.push({ square: sq, net: -net, side: opp });
  }
  return { fen, perspective, hanging, pins, checks, control };
}

export function threatMoves(lines: Array<{ fromFen: string; sans: string[] }> | null | undefined): ThreatMark[] {
  const out: ThreatMark[] = [];
  for (const l of lines ?? []) {
    const san = l.sans?.[0];
    if (!san) continue;
    try {
      const m = new Chess(l.fromFen).move(san);
      out.push({ from: m.from, to: m.to, san: m.san });
    } catch {  }
  }
  return out;
}

export function pinWorthShowing(p: PinMark): boolean {
  return p.kind === 'absolute' || p.targetType === 'q' || (p.targetType === 'r' && p.pinnedType !== 'p');
}

const RING = (cls: string) => `<circle class="ov-ring ${cls}" cx="50" cy="50" r="45" />`;
const PLUS = (cls: string) => `<g class="ov-check ${cls}"><circle cx="84" cy="16" r="13" /><path d="M84 8v16M76 16h16" /></g>`;
const TINT = (cls: string) => `<rect class="ov-tint ${cls}" x="0" y="0" width="100" height="100" />`;

export function overlayShapes(facts: OverlayFacts | null, toggles: OverlayToggles, threats: ThreatMark[] = []): OverlayShape[] {
  if (!facts) return [];
  const shapes: OverlayShape[] = [];
  if (toggles.control) {
    for (const c of facts.control) {
      const cls = c.side === facts.perspective ? 'mine' : 'theirs';
      shapes.push({ orig: c.square, below: true, customSvg: { html: TINT(`${cls} n${Math.min(3, c.net)}`) } });
    }
  }
  if (toggles.threats) {
    for (const h of facts.hanging) shapes.push({ orig: h.square, customSvg: { html: RING(h.mine ? 'mine' : 'theirs') } });
    for (const p of facts.pins) if (pinWorthShowing(p)) shapes.push({ orig: p.pinner, dest: p.target, brush: 'pin' });
    for (const t of threats) shapes.push({ orig: t.from, dest: t.to, brush: 'threat' });
  }
  if (toggles.checks) {
    const seen = new Set<string>();
    for (const c of facts.checks) {
      if (seen.has(c.to)) continue;
      seen.add(c.to);
      shapes.push({ orig: c.to, customSvg: { html: PLUS(c.mate ? 'mate' : '') } });
    }
  }
  return shapes;
}

export function lineArrows(uci: string[], max = 4): OverlayShape[] {
  return uci.slice(0, max).map((u, i) => ({ orig: u.slice(0, 2), dest: u.slice(2, 4), brush: i === 0 ? 'line' : 'lineFaint' }));
}
