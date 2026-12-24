let chain: Promise<unknown> = Promise.resolve();

export function serialTurn<T>(job: () => Promise<T>): Promise<T> {
  const p = chain.then(job, job);
  chain = p.catch(() => {});
  return p;
}
