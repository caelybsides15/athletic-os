// Descriptive statistics with explicit sample-size gates.
// Nothing here produces a physiological score. Every result says how many observations it used,
// and returns a "not enough data" status instead of a number when gates are not met.

import { addDays, daysBetween } from './units';

export interface DatedValue {
  date: string; // YYYY-MM-DD
  value: number;
}

export type Gated<T> = { ok: true; n: number; value: T } | { ok: false; n: number; reason: string };

export function mean(xs: number[]): number {
  return xs.reduce((s, x) => s + x, 0) / xs.length;
}
export function sd(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
}

/** Average multiple readings on the same day (e.g. two weigh-ins). */
export function dailyMeans(points: DatedValue[]): DatedValue[] {
  const by = new Map<string, number[]>();
  for (const p of points) by.set(p.date, [...(by.get(p.date) ?? []), p.value]);
  return [...by.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, v]) => ({ date, value: mean(v) }));
}

/** Mean of the daily values within the window [end-days+1, end]. Requires minN days with data. */
export function rollingMean(points: DatedValue[], end: string, days = 7, minN = 4): Gated<number> {
  const start = addDays(end, -(days - 1));
  const w = dailyMeans(points).filter((p) => p.date >= start && p.date <= end);
  if (w.length < minN) return { ok: false, n: w.length, reason: `Needs ≥${minN} days with data in the last ${days}` };
  return { ok: true, n: w.length, value: mean(w.map((p) => p.value)) };
}

export interface Trend {
  slopePerWeek: number;
  /** slope as % of the window mean, per week */
  pctPerWeek: number;
  /** approximate 95 % interval of the slope per week */
  ci95PerWeek: [number, number];
  spanDays: number;
}

/**
 * Ordinary least-squares slope of daily means over the last `days` days.
 * Gate: ≥ minN days with data spanning ≥ minSpan days. Daily body-weight swings of 1–2 lb
 * are mostly water and gut content, so short windows are not reported.
 */
export function linearTrend(points: DatedValue[], end: string, days = 28, minN = 8, minSpan = 14): Gated<Trend> {
  const start = addDays(end, -(days - 1));
  const w = dailyMeans(points).filter((p) => p.date >= start && p.date <= end);
  if (w.length < minN) return { ok: false, n: w.length, reason: `Needs ≥${minN} weigh-in days in the last ${days} (have ${w.length})` };
  const xs = w.map((p) => daysBetween(start, p.date));
  const span = xs[xs.length - 1]! - xs[0]!;
  if (span < minSpan) return { ok: false, n: w.length, reason: `Data must span ≥${minSpan} days (spans ${span})` };
  const ys = w.map((p) => p.value);
  const mx = mean(xs);
  const my = mean(ys);
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < xs.length; i++) {
    sxx += (xs[i]! - mx) ** 2;
    sxy += (xs[i]! - mx) * (ys[i]! - my);
  }
  const slope = sxy / sxx;
  const resid = ys.map((y, i) => y - (my + slope * (xs[i]! - mx)));
  const se = Math.sqrt(resid.reduce((s, r) => s + r * r, 0) / (xs.length - 2) / sxx);
  const t = tCrit95(xs.length - 2);
  const perWeek = slope * 7;
  return {
    ok: true,
    n: w.length,
    value: {
      slopePerWeek: perWeek,
      pctPerWeek: (perWeek / my) * 100,
      ci95PerWeek: [(slope - t * se) * 7, (slope + t * se) * 7],
      spanDays: span,
    },
  };
}

function tCrit95(df: number): number {
  const table: Record<number, number> = { 1: 12.71, 2: 4.3, 3: 3.18, 4: 2.78, 5: 2.57, 6: 2.45, 7: 2.36, 8: 2.31, 9: 2.26, 10: 2.23, 12: 2.18, 15: 2.13, 20: 2.09, 25: 2.06, 30: 2.04 };
  if (df >= 30) return 1.96 + 2.4 / df; // close approximation for large df
  const keys = Object.keys(table).map(Number).sort((a, b) => a - b);
  for (const k of keys) if (df <= k) return table[k]!;
  return 2.04;
}

// ---------- Session RPE load ----------

export interface LoadEntry {
  date: string;
  /** CR-10 session RPE */
  rpe: number;
  minutes: number;
}

/** Foster session-RPE load in arbitrary units (RPE × minutes). */
export function srpeLoad(e: LoadEntry): number {
  return e.rpe * e.minutes;
}

export interface LoadSummary {
  last7: number;
  /** average weekly load over the 4 weeks ending today (descriptive; NOT an injury-risk ratio) */
  avgWeekly28: number;
  sessions7: number;
  daysWithData28: number;
}

export function loadSummary(entries: LoadEntry[], end: string): LoadSummary {
  const s7 = addDays(end, -6);
  const s28 = addDays(end, -27);
  const in7 = entries.filter((e) => e.date >= s7 && e.date <= end);
  const in28 = entries.filter((e) => e.date >= s28 && e.date <= end);
  return {
    last7: in7.reduce((s, e) => s + srpeLoad(e), 0),
    avgWeekly28: in28.reduce((s, e) => s + srpeLoad(e), 0) / 4,
    sessions7: in7.length,
    daysWithData28: new Set(in28.map((e) => e.date)).size,
  };
}

// ---------- Subjective wellness deviation ----------

export interface Deviation {
  baselineMean: number;
  baselineSd: number;
  recentMean: number;
  z: number;
  direction: 'higher' | 'lower';
}

/**
 * Flags a wellness item only when the last `recentDays` each deviate ≥ zThreshold SDs from the
 * personal baseline of the preceding `baselineDays` days, with ≥ minBaseline observations.
 * A single bad night is not flagged. A baseline with zero variance is not flagged.
 */
export function wellnessDeviation(
  points: DatedValue[],
  end: string,
  opts: { baselineDays?: number; minBaseline?: number; recentDays?: number; zThreshold?: number } = {},
): Gated<Deviation | null> {
  const baselineDays = opts.baselineDays ?? 28;
  const minBaseline = opts.minBaseline ?? 14;
  const recentDays = opts.recentDays ?? 2;
  const zT = opts.zThreshold ?? 1.5;
  const daily = dailyMeans(points);
  const recentStart = addDays(end, -(recentDays - 1));
  const recent = daily.filter((p) => p.date >= recentStart && p.date <= end);
  const bStart = addDays(recentStart, -baselineDays);
  const base = daily.filter((p) => p.date >= bStart && p.date < recentStart);
  if (base.length < minBaseline) return { ok: false, n: base.length, reason: `Needs ≥${minBaseline} baseline days (have ${base.length})` };
  if (recent.length < recentDays) return { ok: false, n: base.length, reason: `Needs entries on each of the last ${recentDays} days` };
  const m = mean(base.map((p) => p.value));
  const s = sd(base.map((p) => p.value));
  if (s === 0) return { ok: true, n: base.length, value: null };
  const zs = recent.map((p) => (p.value - m) / s);
  const allHigh = zs.every((z) => z >= zT);
  const allLow = zs.every((z) => z <= -zT);
  if (!allHigh && !allLow) return { ok: true, n: base.length, value: null };
  const rm = mean(recent.map((p) => p.value));
  return { ok: true, n: base.length, value: { baselineMean: m, baselineSd: s, recentMean: rm, z: (rm - m) / s, direction: allHigh ? 'higher' : 'lower' } };
}

// ---------- Relationships (correlational only) ----------

function ranks(xs: number[]): number[] {
  const idx = xs.map((x, i) => [x, i] as const).sort((a, b) => a[0] - b[0]);
  const r = new Array<number>(xs.length);
  let i = 0;
  while (i < idx.length) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1]![0] === idx[i]![0]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) r[idx[k]![1]] = avg;
    i = j + 1;
  }
  return r;
}

function pearson(a: number[], b: number[]): number {
  const ma = mean(a);
  const mb = mean(b);
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < a.length; i++) {
    num += (a[i]! - ma) * (b[i]! - mb);
    da += (a[i]! - ma) ** 2;
    db += (b[i]! - mb) ** 2;
  }
  return da === 0 || db === 0 ? NaN : num / Math.sqrt(da * db);
}

export interface Relationship {
  rho: number;
  pairs: Array<{ x: number; y: number; date: string }>;
  strength: 'negligible' | 'weak' | 'moderate' | 'strong';
}

/**
 * Spearman rank correlation between x on day d and y on day d+lag.
 * Gate: ≥ minN paired days. Always reported as association, never cause.
 */
export function relationship(x: DatedValue[], y: DatedValue[], lagDays = 0, minN = 20): Gated<Relationship> {
  const ym = new Map(dailyMeans(y).map((p) => [p.date, p.value]));
  const pairs: Array<{ x: number; y: number; date: string }> = [];
  for (const p of dailyMeans(x)) {
    const yv = ym.get(addDays(p.date, lagDays));
    if (yv !== undefined) pairs.push({ x: p.value, y: yv, date: p.date });
  }
  if (pairs.length < minN) return { ok: false, n: pairs.length, reason: `Needs ≥${minN} paired days (have ${pairs.length})` };
  const rho = pearson(ranks(pairs.map((p) => p.x)), ranks(pairs.map((p) => p.y)));
  if (!Number.isFinite(rho)) return { ok: false, n: pairs.length, reason: 'One of the series does not vary' };
  const a = Math.abs(rho);
  const strength = a < 0.1 ? 'negligible' : a < 0.3 ? 'weak' : a < 0.5 ? 'moderate' : 'strong';
  return { ok: true, n: pairs.length, value: { rho, pairs, strength } };
}

// ---------- Nutrition adherence ----------

export interface DayIntake {
  date: string;
  kcal: number | null;
  protein: number | null;
  /** false when the day has no logs at all */
  logged: boolean;
}

export interface Adherence {
  daysLogged: number;
  daysInWindow: number;
  kcalWithin10pct: number;
  proteinAtLeast90pct: number;
  avgKcal: number | null;
  avgProtein: number | null;
}

export function adherence(days: DayIntake[], targets: { kcal: number; protein: number }): Adherence {
  const logged = days.filter((d) => d.logged);
  const kc = logged.filter((d) => d.kcal !== null).map((d) => d.kcal!);
  const pr = logged.filter((d) => d.protein !== null).map((d) => d.protein!);
  return {
    daysLogged: logged.length,
    daysInWindow: days.length,
    kcalWithin10pct: logged.filter((d) => d.kcal !== null && Math.abs(d.kcal - targets.kcal) <= 0.1 * targets.kcal).length,
    proteinAtLeast90pct: logged.filter((d) => d.protein !== null && d.protein >= 0.9 * targets.protein).length,
    avgKcal: kc.length ? mean(kc) : null,
    avgProtein: pr.length ? mean(pr) : null,
  };
}
