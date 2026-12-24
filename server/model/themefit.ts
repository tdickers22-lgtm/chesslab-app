export const LOGISTIC_K = Math.LN10 / 400;

export function glickoG(rd: number): number {
  const k = LOGISTIC_K;
  return 1 / Math.sqrt(1 + (3 * k * k * rd * rd) / (Math.PI * Math.PI));
}

function sigmoid(z: number): number {
  return z >= 0 ? 1 / (1 + Math.exp(-z)) : Math.exp(z) / (1 + Math.exp(z));
}

export function predictSolve(gap: number, sd: number): number {
  return sigmoid(LOGISTIC_K * glickoG(sd) * gap);
}

export function offsetForTarget(P: number, sd: number): number {
  const p = Math.min(1 - 1e-9, Math.max(1e-9, P));
  return Math.log(p / (1 - p)) / (LOGISTIC_K * glickoG(sd));
}

export function normalCdf(x: number): number {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erf = 1 - poly * Math.exp(-z * z);
  return x >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

export interface ThemeObs {
  themes: readonly number[];
  gap: number;
  rd: number;
  solved: boolean;
  weight: number;
}

export interface OffsetFit {
  mean: Float64Array;
  sd: Float64Array;
  logEvidence: number;
  iterations: number;
}

function cholesky(a: Float64Array, n: number): boolean {
  for (let j = 0; j < n; j++) {
    let d = a[j * n + j];
    for (let k = 0; k < j; k++) d -= a[j * n + k] ** 2;
    if (!(d > 0)) return false;
    const ljj = Math.sqrt(d);
    a[j * n + j] = ljj;
    for (let i = j + 1; i < n; i++) {
      let s = a[i * n + j];
      for (let k = 0; k < j; k++) s -= a[i * n + k] * a[j * n + k];
      a[i * n + j] = s / ljj;
    }
  }
  return true;
}

function cholSolve(l: Float64Array, n: number, b: Float64Array): Float64Array {
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= l[i * n + k] * y[k];
    y[i] = s / l[i * n + i];
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i];
    for (let k = i + 1; k < n; k++) s -= l[k * n + i] * x[k];
    x[i] = s / l[i * n + i];
  }
  return x;
}

export function fitThemeOffsets(obs: readonly ThemeObs[], nThemes: number, tau: number): OffsetFit {
  const n = nThemes;
  const prec = 1 / (tau * tau);
  const delta = new Float64Array(n);
  const A = new Float64Array(n * n);
  let iterations = 0;
  let loglik = 0;

  const assemble = (): Float64Array => {
    A.fill(0);
    const grad = new Float64Array(n);
    loglik = 0;
    for (let t = 0; t < n; t++) {
      A[t * n + t] = prec;
      grad[t] = -prec * delta[t];
    }
    for (const o of obs) {
      const m = o.themes.length;
      if (!m) continue;
      const slope = LOGISTIC_K * glickoG(o.rd);
      let mean = 0;
      for (const t of o.themes) mean += delta[t];
      const z = slope * (o.gap + mean / m);
      const p = sigmoid(z);
      loglik += o.weight * (o.solved ? Math.log(Math.max(p, 1e-300)) : Math.log(Math.max(1 - p, 1e-300)));
      const dz = slope / m;
      const r = o.weight * ((o.solved ? 1 : 0) - p) * dz;
      const c = o.weight * p * (1 - p) * dz * dz;
      for (const t of o.themes) {
        grad[t] += r;
        for (const s of o.themes) A[t * n + s] += c;
      }
    }
    return grad;
  };

  let grad = assemble();
  for (; iterations < 100; iterations++) {
    const L = A.slice();
    if (!cholesky(L, n)) break;
    const step = cholSolve(L, n, grad);
    let biggest = 0;
    for (let t = 0; t < n; t++) {
      delta[t] += step[t];
      biggest = Math.max(biggest, Math.abs(step[t]));
    }
    grad = assemble();
    if (biggest < 1e-6) { iterations++; break; }
  }

  const L = A.slice();
  const sd = new Float64Array(n);
  let logDetA = 0;
  if (cholesky(L, n)) {
    for (let t = 0; t < n; t++) logDetA += 2 * Math.log(L[t * n + t]);
    const e = new Float64Array(n);
    for (let t = 0; t < n; t++) {
      e.fill(0);
      e[t] = 1;
      sd[t] = Math.sqrt(cholSolve(L, n, e)[t]);
    }
  } else {
    sd.fill(tau);
  }
  let prior = 0;
  for (let t = 0; t < n; t++) prior += delta[t] * delta[t];
  const logEvidence = loglik - 0.5 * prec * prior - n * Math.log(tau) - 0.5 * logDetA;
  return { mean: delta, sd, logEvidence, iterations };
}

export function chooseTau(obs: readonly ThemeObs[], nThemes: number, grid: readonly number[]): number {
  let best = grid[0];
  let bestEv = -Infinity;
  for (const tau of grid) {
    const ev = fitThemeOffsets(obs, nThemes, tau).logEvidence;
    if (ev > bestEv) { bestEv = ev; best = tau; }
  }
  return best;
}
