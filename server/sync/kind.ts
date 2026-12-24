export const GAME_KINDS = ['rated', 'friend', 'bot', 'other'] as const;
export type GameKind = (typeof GAME_KINDS)[number];

export const isGameKind = (x: unknown): x is GameKind => GAME_KINDS.includes(x as GameKind);

export function archiveKind(g: { rated?: unknown; rules?: unknown }): { rated: 0 | 1 | null; kind: GameKind | null } {
  if (typeof g.rated !== 'boolean') return { rated: null, kind: null };
  if (g.rules !== 'chess') return { rated: g.rated ? 1 : 0, kind: 'other' };
  return g.rated ? { rated: 1, kind: 'rated' } : { rated: 0, kind: 'friend' };
}

export function isBotName(name: string | null | undefined): boolean {
  if (!name) return false;
  return /(^|[^a-z])(bot|computer|stockfish|komodo|maia\d*|leela|lc0)([^a-z]|$)/i.test(name) || /^computer\d/i.test(name);
}

export function pgnKind(h: (tag: string) => string | undefined, opponent: string | null | undefined): GameKind {
  const against = /(vs\.?|versus|against|play)\s+(the\s+)?(computer|bot|coach|engine|stockfish)\b/i;
  if (against.test(h('Event') ?? '') || isBotName(opponent)) return 'bot';
  if ([h('WhiteTitle'), h('BlackTitle')].some((t) => t?.toUpperCase() === 'BOT')) return 'bot';
  if ([h('WhiteType'), h('BlackType')].some((t) => t === 'program')) return 'bot';
  return /\bcasual\b/i.test(h('Event') ?? '') ? 'friend' : 'other';
}
