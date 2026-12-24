export const DEFAULT_HOST = '127.0.0.1';

export function listenHost(env: NodeJS.ProcessEnv = process.env): string {
  const h = (env.CHESSLAB_HOST ?? '').trim();
  return h || DEFAULT_HOST;
}

export function listenPort(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.PORT || 4777);
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : 4777;
}
