import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { e1rmKg, effectiveLoadKg, hardSetsByMuscle, repMaxTable, setE1rm, suggestProgression, volumeLoadKg, type SetInput } from '../src/domain/training';
import { kgTo, loadToKg } from '../src/domain/units';

const s = (o: Partial<SetInput>): SetInput => ({ loadValue: 100, loadUnit: 'kg', reps: 5, rir: null, kind: 'working', ...o });
const bb = { loadType: 'barbell' as const, laterality: 'bilateral' as const };

describe('units', () => {
  it('135 lb = 61.23497 kg', () => expect(loadToKg(135, 'lb')).toBeCloseTo(61.23496995, 7));
  it('100 kg = 220.4623 lb', () => expect(kgTo(100, 'lb')).toBeCloseTo(220.4622622, 6));
  it('lb↔kg round-trips', () => fc.assert(fc.property(fc.double({ min: 0, max: 1000, noNaN: true }), (x) => {
    expect(kgTo(loadToKg(x, 'lb'), 'lb')).toBeCloseTo(x, 9);
  })));
});

describe('e1RM (Epley, RIR-adjusted, ≤10 reps to failure)', () => {
  it('100 kg × 5 @ 2 RIR → 100 × (1 + 7/30) = 123.33', () => expect(e1rmKg(100, 5, 2)).toBeCloseTo(123.3333, 4));
  it('single = load', () => expect(e1rmKg(140, 1, 0)).toBe(140));
  it('12 reps → no estimate', () => expect(e1rmKg(100, 12, null)).toBeNull());
  it('8 reps @ 3 RIR (11 to failure) → no estimate', () => expect(e1rmKg(100, 8, 3)).toBeNull());
  it('warm-ups and machines produce no estimate', () => {
    expect(setE1rm(s({ kind: 'warmup' }), bb)).toBeNull();
    expect(setE1rm(s({}), { loadType: 'machine', laterality: 'bilateral' })).toBeNull();
  });
});

describe('load types', () => {
  it('dumbbell 60 lb per hand × 10, bilateral: per-hand load 27.2155 kg; volume counts both hands', () => {
    const set = s({ loadValue: 60, loadUnit: 'lb', reps: 10 });
    const ctx = { loadType: 'dumbbell' as const, laterality: 'bilateral' as const };
    expect(effectiveLoadKg(set, ctx)).toBeCloseTo(27.2155422, 6);
    expect(volumeLoadKg(set, ctx)).toBeCloseTo(544.310844, 5);
  });
  it('unilateral dumbbell volume counts one hand', () => {
    expect(volumeLoadKg(s({ loadValue: 20, reps: 10 }), { loadType: 'dumbbell', laterality: 'unilateral' })).toBe(200);
  });
  it('assisted pull-up: 63 kg bodyweight − 20 kg assistance = 43 kg', () => {
    expect(effectiveLoadKg(s({ loadValue: 20, bodyweightKg: 63 }), { loadType: 'assisted_bodyweight', laterality: 'bilateral' })).toBe(43);
  });
  it('weighted dip: 63 + 10 = 73 kg', () => {
    expect(effectiveLoadKg(s({ loadValue: 10, bodyweightKg: 63 }), { loadType: 'weighted_bodyweight', laterality: 'bilateral' })).toBe(73);
  });
  it('bodyweight with unknown bodyweight → unknown, not zero', () => {
    expect(effectiveLoadKg(s({ loadValue: null, bodyweightKg: null }), { loadType: 'bodyweight', laterality: 'bilateral' })).toBeNull();
  });
});

describe('progression suggestions', () => {
  const rx = { repMin: 8, repMax: 12, targetRir: 1, incrementKg: 2.5 };
  const ex = (date: string, reps: number[], rir: number[], load = 60) => ({ date, sets: reps.map((r, i) => s({ loadValue: load, reps: r, rir: rir[i]! })) });
  it('top of range in 2 sessions at planned effort → +2.5 kg', () => {
    const r = suggestProgression([ex('2026-12-01', [12, 12, 12], [2, 1, 1]), ex('2026-12-04', [12, 12, 12], [2, 2, 1])], rx, bb);
    expect(r).toMatchObject({ kind: 'increase', fromKg: 60, toKg: 62.5 });
  });
  it('one good session is not enough', () => {
    expect(suggestProgression([ex('2026-12-04', [12, 12, 12], [2, 2, 1])], rx, bb).kind).toBe('insufficient_data');
  });
  it('top of range but harder than planned (0 RIR) → add reps, not load', () => {
    expect(suggestProgression([ex('2026-12-01', [12, 12, 12], [0, 0, 0]), ex('2026-12-04', [12, 12, 12], [0, 0, 0])], rx, bb).kind).toBe('add_reps');
  });
  it('below range near failure twice → hold or reduce', () => {
    expect(suggestProgression([ex('2026-12-01', [7, 6, 5], [0, 0, 1]), ex('2026-12-04', [7, 6, 6], [1, 0, 0])], rx, bb).kind).toBe('hold_or_reduce');
  });
  it('assisted exercise progresses by REDUCING assistance', () => {
    const r = suggestProgression([ex('a', [12, 12], [1, 1], 20), ex('b', [12, 12], [1, 1], 20)], rx, { loadType: 'assisted_bodyweight', laterality: 'bilateral' });
    expect(r).toMatchObject({ kind: 'increase', toKg: 17.5 });
  });
  it('assisted: less assistance last time still counts as same-or-harder (found in doc review)', () => {
    const asst = { loadType: 'assisted_bodyweight' as const, laterality: 'bilateral' as const };
    const r = suggestProgression([ex('a', [12, 12], [1, 1], 22.5), ex('b', [12, 12], [1, 1], 20)], rx, asst);
    expect(r).toMatchObject({ kind: 'increase', fromKg: 20, toKg: 17.5 });
    // more assistance last time is easier: do not suggest reducing further yet
    expect(suggestProgression([ex('a', [12, 12], [1, 1], 20), ex('b', [12, 12], [1, 1], 25)], rx, asst).kind).toBe('add_reps');
  });
});

describe('records and volume', () => {
  it('rep-max table takes the heaviest load for ≥N reps', () => {
    const t = repMaxTable([{ date: 'a', set: s({ loadValue: 100, reps: 5 }) }, { date: 'b', set: s({ loadValue: 110, reps: 3 }) }], bb);
    expect(t.get(3)!.valueKg).toBe(110);
    expect(t.get(5)!.valueKg).toBe(100);
    expect(t.get(6)).toBeUndefined();
  });
  it('hard sets: primary 1, secondary 0.5, warm-ups and RIR>4 excluded', () => {
    const m = hardSetsByMuscle([
      { set: s({ rir: 2 }), primary: ['Chest'], secondary: ['Triceps'] },
      { set: s({ rir: 6 }), primary: ['Chest'], secondary: [] },
      { set: s({ kind: 'warmup' }), primary: ['Chest'], secondary: [] },
    ]);
    expect(m.get('Chest')).toBe(1);
    expect(m.get('Triceps')).toBe(0.5);
  });
});
