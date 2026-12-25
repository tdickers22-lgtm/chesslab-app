export interface Follow { san: string; share: number }

export function followUps(rest: ReadonlyArray<readonly string[]>): Follow[] {
  const n = new Map<string, number>();

  for (const g of rest) for (const san of new Set([1, 3, 5, 7].map((i) => g[i]?.replace(/[+#]/g, '')).filter(Boolean))) n.set(san, (n.get(san) ?? 0) + 1);
  return [...n].map(([san, k]) => ({ san, share: k / rest.length })).filter((f) => f.share >= 0.3).sort((a, b) => b.share - a.share).slice(0, 3);
}
