import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/schema';
import { addMeasurement } from '../src/services/body';
import {
  addSet, createExercise, exposures, finishSession, lastPerformance, saveProgram, startSession, swapExercise, updateSet,
} from '../src/services/training';
import { freshDb } from './helpers';

beforeEach(() => { freshDb(); });

describe('workout persistence', () => {
  it('logs a programmed session, carries loads forward, rotates days and suggests progression', async () => {
    const bench = await createExercise({ name: 'Bench Press', loadType: 'barbell', primaryMuscles: ['Chest'] });
    const pull = await createExercise({ name: 'Assisted Pull-up', loadType: 'assisted_bodyweight', primaryMuscles: ['Lats'] });
    await addMeasurement({ date: '2026-12-01', kind: 'weight', enteredValue: 139, enteredUnit: 'lb' });
    await saveProgram({
      id: 'p1', name: 'UL', active: true, nextDayIndex: 0,
      days: [
        { id: 'd1', name: 'Upper A', exercises: [
          { id: 'pe1', exerciseId: bench.id, sets: 3, repMin: 6, repMax: 8, targetRir: 1, incrementKg: 2.5 },
          { id: 'pe2', exerciseId: pull.id, sets: 2, repMin: 8, repMax: 10, targetRir: 1, incrementKg: 5 },
        ] },
        { id: 'd2', name: 'Lower A', exercises: [] },
      ],
    });
    for (const [i, date] of ['2026-12-01', '2026-12-04'].entries()) {
      const s = await startSession({ programId: 'p1', dayId: 'd1', date });
      const sets = await db().sets.where('sessionId').equals(s.id).sortBy('order');
      expect(sets).toHaveLength(5);
      for (const st of sets) {
        const isBench = st.exerciseId === bench.id;
        await updateSet(st.id, { loadValue: isBench ? 80 : 20, loadUnit: 'kg', reps: isBench ? 8 : 10, rir: 1, done: true });
      }
      const res = await finishSession(s.id, { sessionRpe: 8 });
      if (i === 0) {
        expect(res.changes[0]!.suggestion.kind).toBe('insufficient_data');
        expect((await db().programs.get('p1'))!.nextDayIndex).toBe(1);
      } else {
        expect(res.changes[0]!.suggestion).toMatchObject({ kind: 'increase', toKg: 82.5 });
        expect(res.changes[1]!.suggestion).toMatchObject({ kind: 'increase', toKg: 15 }); // less assistance
      }
    }
    // pre-fill: a third session starts with last loads
    const s3 = await startSession({ programId: 'p1', dayId: 'd1', date: '2026-12-08' });
    const pre = await db().sets.where('sessionId').equals(s3.id).toArray();
    expect(pre.find((x) => x.exerciseId === bench.id)!.loadValue).toBe(80);
    // bodyweight snapshot taken for assisted work
    expect(pre.find((x) => x.exerciseId === pull.id)!.bodyweightKg).toBeCloseTo(63.0493, 3);
    // starting again while one is open returns the same session (no duplicates)
    expect((await startSession({ programId: 'p1', dayId: 'd1' })).id).toBe(s3.id);
  });

  it('substitution moves history to the performed exercise; editing a past set updates history', async () => {
    const a = await createExercise({ name: 'Barbell Row' });
    const b = await createExercise({ name: 'Chest-supported Row', loadType: 'machine' });
    const s = await startSession({ date: '2026-12-10' });
    const { addExerciseToSession } = await import('../src/services/training');
    const se = await addExerciseToSession(s.id, a.id);
    const st = await addSet(se.id, { loadValue: 60, loadUnit: 'kg' });
    await updateSet(st.id, { reps: 10, done: true });
    await swapExercise(se.id, b.id);
    await finishSession(s.id);
    expect(await exposures(a.id)).toHaveLength(0);
    expect(await exposures(b.id)).toHaveLength(1);
    const swapped = await db().sessionExercises.get(se.id);
    expect(swapped).toMatchObject({ replacesExerciseId: a.id, loadType: 'machine', exerciseName: 'Chest-supported Row' });
    await updateSet(st.id, { reps: 12 });
    expect((await lastPerformance(b.id))[0]!.reps).toBe(12);
  });

  it('rejects invalid input', async () => {
    const a = await createExercise({ name: 'Squat' });
    const s = await startSession({ date: '2026-12-10' });
    const { addExerciseToSession } = await import('../src/services/training');
    const se = await addExerciseToSession(s.id, a.id);
    const st = await addSet(se.id);
    await expect(updateSet(st.id, { reps: -1 })).rejects.toThrow();
    await expect(updateSet(st.id, { rir: 11 })).rejects.toThrow();
  });
});

describe('set completion', () => {
  it('sees a value written just before (no stale read) and never invents reps', async () => {
    const { toggleSetDone, addExerciseToSession } = await import('../src/services/training');
    const a = await createExercise({ name: 'Curl' });
    const s = await startSession({ date: '2026-12-11' });
    const se = await addExerciseToSession(s.id, a.id);
    const st = await addSet(se.id, { loadValue: 30, loadUnit: 'lb' });
    expect(await toggleSetDone(st.id, null)).toBe(false); // no reps, no history → refused
    // typing then tapping immediately: both issued without awaiting the first
    const p1 = updateSet(st.id, { reps: 8 });
    const p2 = toggleSetDone(st.id, null);
    await p1;
    expect(await p2).toBe(true);
    expect(await db().sets.get(st.id)).toMatchObject({ reps: 8, done: true });
    expect(await toggleSetDone(st.id, null)).toBe(true);
    expect((await db().sets.get(st.id))!.done).toBe(false);
  });
});
