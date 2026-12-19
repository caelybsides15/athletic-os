import { describe, expect, it } from 'vitest';
import { adherence, linearTrend, loadSummary, relationship, rollingMean, wellnessDeviation, type DatedValue } from '../src/domain/analytics';
import { addDays } from '../src/domain/units';

const end = '2026-12-28';
const series = (days: number, f: (i: number) => number | null): DatedValue[] => {
  const out: DatedValue[] = [];
  for (let i = 0; i < days; i++) {
    const v = f(i);
    if (v !== null) out.push({ date: addDays(end, -(days - 1) + i), value: v });
  }
  return out;
};

describe('body-weight trend', () => {
  it('exact linear gain of 0.05 kg/day → 0.35 kg/week', () => {
    const r = linearTrend(series(28, (i) => 63 + 0.05 * i), end);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.slopePerWeek).toBeCloseTo(0.35, 9);
      expect(r.value.ci95PerWeek[0]).toBeCloseTo(0.35, 6);
    }
  });
  it('fewer than 8 weigh-ins → no trend', () => expect(linearTrend(series(28, (i) => (i % 4 === 0 ? 63 : null)), end).ok).toBe(false));
  it('8 weigh-ins in 10 days → span too short', () => expect(linearTrend(series(10, (i) => (i < 8 ? 63 : null)), end).ok).toBe(false));
  it('pure day-to-day noise around a flat mean yields a CI that includes 0', () => {
    const r = linearTrend(series(28, (i) => 63 + (i % 2 ? 0.8 : -0.8)), end);
    expect(r.ok && r.value.ci95PerWeek[0] < 0 && r.value.ci95PerWeek[1] > 0).toBe(true);
  });
  it('7-day mean averages same-day duplicates first', () => {
    const r = rollingMean([{ date: end, value: 64 }, { date: end, value: 62 }, ...series(6, () => 63).map((p) => ({ ...p, date: addDays(p.date, -1) }))], end);
    expect(r.ok && r.value).toBeCloseTo(63, 9);
  });
});

describe('wellness deviation', () => {
  const base = (i: number) => (i % 2 ? 3 : 4);
  it('two consecutive very low days after a stable baseline are flagged', () => {
    const r = wellnessDeviation(series(30, (i) => (i >= 28 ? 1 : base(i))), end);
    expect(r.ok && r.value?.direction).toBe('lower');
  });
  it('a single bad day is NOT flagged', () => {
    const r = wellnessDeviation(series(30, (i) => (i === 29 ? 1 : base(i))), end);
    expect(r.ok && r.value).toBeNull();
  });
  it('insufficient baseline → no conclusion at all', () => {
    const r = wellnessDeviation(series(12, (i) => (i >= 10 ? 1 : base(i))), end);
    expect(r.ok).toBe(false);
  });
  it('missing recent day → no conclusion', () => {
    const r = wellnessDeviation(series(30, (i) => (i === 29 ? null : i === 28 ? 1 : base(i))), end);
    expect(r.ok).toBe(false);
  });
});

describe('relationships', () => {
  it('requires ≥20 paired days', () => expect(relationship(series(10, (i) => i), series(10, (i) => i)).ok).toBe(false));
  it('monotone association → rho 1', () => {
    const r = relationship(series(25, (i) => i), series(25, (i) => i * i));
    expect(r.ok && r.value.rho).toBeCloseTo(1, 9);
  });
  it('lag pairs day d with d+1', () => {
    const x = series(25, (i) => i);
    const y = series(25, (i) => i).map((p) => ({ ...p, date: addDays(p.date, 1) }));
    const r = relationship(x, y, 1);
    expect(r.ok && r.n).toBe(25);
  });
});

describe('session-RPE load and adherence', () => {
  it('sums RPE × minutes over 7 days and averages 28', () => {
    const r = loadSummary([{ date: end, rpe: 7, minutes: 90 }, { date: addDays(end, -3), rpe: 5, minutes: 60 }, { date: addDays(end, -20), rpe: 8, minutes: 60 }], end);
    expect(r.last7).toBe(930); // 630 + 300
    expect(r.avgWeekly28).toBe((630 + 300 + 480) / 4);
  });
  it('adherence counts only logged days', () => {
    const a = adherence([
      { date: '1', kcal: 2400, protein: 150, logged: true },
      { date: '2', kcal: 1800, protein: 120, logged: true },
      { date: '3', kcal: null, protein: null, logged: false },
    ], { kcal: 2450, protein: 150 });
    expect(a).toMatchObject({ daysLogged: 2, kcalWithin10pct: 1, proteinAtLeast90pct: 1, avgKcal: 2100 });
  });
});
