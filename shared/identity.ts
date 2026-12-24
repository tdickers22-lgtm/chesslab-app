let names: readonly string[] = [];

export function setPlayer(list: readonly string[]): void {
  const seen = new Set<string>();
  names = list.map((n) => String(n).trim()).filter((n) => {
    const key = n.toLowerCase();
    return n !== '' && !seen.has(key) && seen.add(key);
  });
}

export const playerName = (): string => names[0] ?? '';
export const playerNames = (): readonly string[] => names;

export function isMe(name: string | null | undefined): boolean {
  if (typeof name !== 'string') return false;
  const key = name.trim().toLowerCase();
  return names.some((n) => n.toLowerCase() === key);
}
