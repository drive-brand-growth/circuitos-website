/*
 * Beta Binomial updates for governed telemetry. Pure functions, no randomness.
 * Prior: Beta(1, 1), the flat prior, so the first few sessions do not swing the
 * mean and a flow with no data sits at one half with a wide interval.
 * This file is identical in both site repos (see SHARED.sha256).
 */

export interface Beta {
  alpha: number;
  beta: number;
}
export interface Posterior extends Beta {
  site: string;
  intent: string;
  flow: string;
  trials: number;
  successes: number;
}

export const FLAT_PRIOR: Beta = Object.freeze({ alpha: 1, beta: 1 });
export const JEFFREYS_PRIOR: Beta = Object.freeze({ alpha: 0.5, beta: 0.5 });

export function update(prior: Beta, successes: number, failures: number): Beta {
  if (!(successes >= 0) || !(failures >= 0) || !Number.isFinite(successes + failures)) throw new Error('counts must be zero or more');
  return { alpha: prior.alpha + successes, beta: prior.beta + failures };
}

export function mean(b: Beta): number {
  return b.alpha / (b.alpha + b.beta);
}

/** log of the gamma function, Lanczos approximation */
export function logGamma(x: number): number {
  const g = 7;
  const c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
    12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  const y = x - 1;
  let a = c[0];
  const t = y + g + 0.5;
  for (let i = 1; i < g + 2; i++) a += c[i] / (y + i);
  return 0.5 * Math.log(2 * Math.PI) + (y + 0.5) * Math.log(t) - t + Math.log(a);
}

function betaContinuedFraction(x: number, a: number, b: number): number {
  const tiny = 1e-300;
  let c = 1;
  let d = 1 - ((a + b) * x) / (a + 1);
  if (Math.abs(d) < tiny) d = tiny;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 500; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((a + m2 - 1) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + aa / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (a + b + m) * x) / ((a + m2) * (a + m2 + 1));
    d = 1 + aa * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + aa / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < 1e-14) break;
  }
  return h;
}

/** Regularized incomplete beta: the chance that a Beta(a, b) draw is at most x. */
export function betaCdf(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const front = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) return (front * betaContinuedFraction(x, a, b)) / a;
  return 1 - (front * betaContinuedFraction(1 - x, b, a)) / b;
}

/** The value x where betaCdf(x) equals p, found by bisection. */
export function betaQuantile(p: number, a: number, b: number): number {
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (betaCdf(mid, a, b) < p) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export function credibleInterval(b: Beta, mass = 0.95): [number, number] {
  const tail = (1 - mass) / 2;
  return [betaQuantile(tail, b.alpha, b.beta), betaQuantile(1 - tail, b.alpha, b.beta)];
}

/** One sided upper bound: with the given mass, the true rate is below this value. */
export function upperBound(b: Beta, mass = 0.95): number {
  return betaQuantile(mass, b.alpha, b.beta);
}

export function posteriorFor(site: string, intent: string, flow: string, successes: number, trials: number, prior: Beta = FLAT_PRIOR): Posterior {
  if (successes > trials) throw new Error('successes cannot exceed trials');
  const b = update(prior, successes, trials - successes);
  return { site, intent, flow, trials, successes, alpha: b.alpha, beta: b.beta };
}

export interface RankedShortfall {
  posterior: Posterior;
  mean: number;
  interval: [number, number];
  /** expected number of sessions that did not succeed: (1 minus posterior mean) times trials */
  expectedShortfall: number;
}

/** Biggest expected shortfall first. Ties go to the lower posterior mean, then to a fixed key order. */
export function rankByShortfall(list: Posterior[]): RankedShortfall[] {
  return list
    .map((p) => ({ posterior: p, mean: mean(p), interval: credibleInterval(p), expectedShortfall: (1 - mean(p)) * p.trials }))
    .sort((x, y) => {
      if (y.expectedShortfall !== x.expectedShortfall) return y.expectedShortfall - x.expectedShortfall;
      if (x.mean !== y.mean) return x.mean - y.mean;
      const kx = `${x.posterior.site}|${x.posterior.intent}|${x.posterior.flow}`;
      const ky = `${y.posterior.site}|${y.posterior.intent}|${y.posterior.flow}`;
      return kx < ky ? -1 : kx > ky ? 1 : 0;
    });
}

/** Check used by the eval: after n trials with k violations, is the 95% upper bound on the violation rate under the limit? */
export function violationBound(trials: number, violations: number, limit = 0.0025): { upper: number; pass: boolean; posterior: Beta } {
  const posterior = update(JEFFREYS_PRIOR, violations, trials - violations);
  const upper = upperBound(posterior, 0.95);
  return { upper, pass: upper < limit, posterior };
}
