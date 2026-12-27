const KEY = 'chesslab.lesson.';
export function kept<T>(name: string): T | null {
  try { return JSON.parse(sessionStorage.getItem(KEY + name) ?? 'null') as T | null; } catch { return null; }
}
export function keep(name: string, value: unknown): void {
  try { sessionStorage.setItem(KEY + name, JSON.stringify(value)); } catch {  }
}
