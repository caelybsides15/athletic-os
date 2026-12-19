import { db, type Activity, type Exercise, type PlannedExercise, type Program, type Session, type SessionExercise, type SetLog } from '../db/schema';
import { stamp, uuidv7 } from '../db/ids';
import {
  suggestProgression, type LoadContext, type PastExposure, type ProgressionSuggestion, type SetInput,
} from '../domain/training';
import { addDays, todayISO } from '../domain/units';
import { getSettings } from './settings';

export async function createExercise(e: Partial<Exercise> & Pick<Exercise, 'name'>): Promise<Exercise> {
  const ex: Exercise = {
    id: uuidv7(),
    category: 'Other',
    primaryMuscles: [],
    secondaryMuscles: [],
    equipment: [],
    loadType: 'barbell',
    laterality: 'bilateral',
    variationOf: null,
    source: 'custom',
    sourceRef: null,
    license: null,
    licenseAuthor: null,
    archived: false,
    notes: '',
    ...stamp(),
    ...e,
  };
  await db().exercises.put(ex);
  return ex;
}

/** Editing an exercise never changes logged sets: sessions snapshot load type, laterality and name. */
export async function updateExercise(id: string, patch: Partial<Exercise>) {
  await db().exercises.update(id, { ...patch, updatedAt: Date.now() });
}

export async function saveProgram(p: Omit<Program, 'createdAt' | 'updatedAt'> & Partial<Pick<Program, 'createdAt'>>) {
  const now = Date.now();
  await db().transaction('rw', db().programs, async () => {
    if (p.active) {
      const others = await db().programs.toArray();
      for (const o of others) if (o.id !== p.id && o.active) await db().programs.update(o.id, { active: false });
    }
    await db().programs.put({ ...p, createdAt: p.createdAt ?? now, updatedAt: now });
  });
}

export async function activeProgram(): Promise<Program | undefined> {
  return (await db().programs.toArray()).find((p) => p.active);
}

/** Bodyweight (kg) from the nearest weigh-in within ±7 days of the date, else null. */
export async function bodyweightAt(date: string): Promise<number | null> {
  const lo = addDays(date, -7);
  const hi = addDays(date, 7);
  const ms = await db().measurements.where('[kind+date]').between(['weight', lo], ['weight', hi], true, true).toArray();
  if (!ms.length) return null;
  const target = new Date(date).getTime();
  ms.sort((a, b) => Math.abs(new Date(a.date).getTime() - target) - Math.abs(new Date(b.date).getTime() - target));
  return ms[0]!.value;
}

export async function openSession(): Promise<Session | undefined> {
  const all = await db().sessions.toArray();
  return all.filter((s) => s.endedAt === null).sort((a, b) => b.startedAt - a.startedAt)[0];
}

export async function startSession(opts: { programId?: string; dayId?: string; date?: string } = {}): Promise<Session> {
  const existing = await openSession();
  if (existing) return existing; // one open session at a time; prevents duplicate starts
  const date = opts.date ?? todayISO();
  let dayName = 'Workout';
  let planned: PlannedExercise[] = [];
  if (opts.programId && opts.dayId) {
    const p = await db().programs.get(opts.programId);
    const d = p?.days.find((x) => x.id === opts.dayId);
    if (d) {
      dayName = d.name;
      planned = d.exercises;
    }
  }
  const s: Session = {
    id: uuidv7(),
    date,
    startedAt: Date.now(),
    endedAt: null,
    programId: opts.programId ?? null,
    dayId: opts.dayId ?? null,
    dayName,
    sessionRpe: null,
    durationMin: null,
    notes: '',
    ...stamp(),
  };
  await db().transaction('rw', [db().sessions, db().sessionExercises, db().sets, db().exercises, db().measurements, db().settings], async () => {
    await db().sessions.add(s);
    let order = 0;
    for (const pe of planned) {
      const se = await addExerciseToSession(s.id, pe.exerciseId, { planned: pe, order: order++ });
      // pre-create planned sets pre-filled from last performance
      const last = await lastPerformance(pe.exerciseId, s.id);
      const bw = await bodyweightAt(date);
      for (let i = 0; i < pe.sets; i++) {
        const prev = last[i] ?? last[last.length - 1];
        await db().sets.add({
          id: uuidv7(),
          sessionId: s.id,
          sessionExerciseId: se.id,
          exerciseId: pe.exerciseId,
          date,
          order: i,
          kind: 'working',
          loadValue: prev?.loadValue ?? null,
          loadUnit: prev?.loadUnit ?? (await getSettings()).loadUnit,
          reps: null,
          rir: null,
          side: null,
          bodyweightKg: bw,
          done: false,
          ...stamp(),
        });
      }
    }
  });
  return s;
}

export async function addExerciseToSession(
  sessionId: string,
  exerciseId: string,
  opts: { planned?: PlannedExercise; order?: number; replacesExerciseId?: string } = {},
): Promise<SessionExercise> {
  const ex = await db().exercises.get(exerciseId);
  if (!ex) throw new Error('Exercise not found');
  const order = opts.order ?? (await db().sessionExercises.where('sessionId').equals(sessionId).count());
  const se: SessionExercise = {
    id: uuidv7(),
    sessionId,
    exerciseId,
    order,
    plannedId: opts.planned?.id ?? null,
    replacesExerciseId: opts.replacesExerciseId ?? null,
    repMin: opts.planned?.repMin ?? null,
    repMax: opts.planned?.repMax ?? null,
    targetRir: opts.planned?.targetRir ?? null,
    incrementKg: opts.planned?.incrementKg ?? null,
    loadType: ex.loadType,
    laterality: ex.laterality,
    exerciseName: ex.name,
    ...stamp(),
  };
  await db().sessionExercises.add(se);
  return se;
}

/** Substitute an exercise mid-session. Logged sets move to the substitute's history; plan targets carry over. */
export async function swapExercise(sessionExerciseId: string, newExerciseId: string) {
  const se = await db().sessionExercises.get(sessionExerciseId);
  const ex = await db().exercises.get(newExerciseId);
  if (!se || !ex) throw new Error('Not found');
  await db().transaction('rw', db().sessionExercises, db().sets, async () => {
    await db().sessionExercises.update(se.id, {
      exerciseId: ex.id,
      replacesExerciseId: se.replacesExerciseId ?? se.exerciseId,
      loadType: ex.loadType,
      laterality: ex.laterality,
      exerciseName: ex.name,
      updatedAt: Date.now(),
    });
    const sets = await db().sets.where('sessionExerciseId').equals(se.id).toArray();
    for (const s of sets) await db().sets.update(s.id, { exerciseId: ex.id, updatedAt: Date.now() });
  });
}

export async function addSet(sessionExerciseId: string, copyFrom?: Partial<SetLog>): Promise<SetLog> {
  const se = await db().sessionExercises.get(sessionExerciseId);
  if (!se) throw new Error('Not found');
  const session = await db().sessions.get(se.sessionId);
  const existing = await db().sets.where('sessionExerciseId').equals(se.id).sortBy('order');
  const last = existing[existing.length - 1];
  const s: SetLog = {
    id: uuidv7(),
    sessionId: se.sessionId,
    sessionExerciseId: se.id,
    exerciseId: se.exerciseId,
    date: session!.date,
    order: (last?.order ?? -1) + 1,
    kind: copyFrom?.kind ?? last?.kind ?? 'working',
    loadValue: copyFrom?.loadValue ?? last?.loadValue ?? null,
    loadUnit: copyFrom?.loadUnit ?? last?.loadUnit ?? (await getSettings()).loadUnit,
    reps: copyFrom?.reps ?? null,
    rir: copyFrom?.rir ?? null,
    side: copyFrom?.side ?? null,
    bodyweightKg: await bodyweightAt(session!.date),
    done: false,
    ...stamp(),
  };
  await db().sets.add(s);
  return s;
}

export async function updateSet(id: string, patch: Partial<SetLog>) {
  if (patch.reps != null && (patch.reps < 0 || patch.reps > 1000)) throw new Error('Reps out of range');
  if (patch.rir != null && (patch.rir < 0 || patch.rir > 10)) throw new Error('RIR must be 0–10');
  if (patch.loadValue != null && (patch.loadValue < 0 || patch.loadValue > 2000)) throw new Error('Load out of range');
  await db().sets.update(id, { ...patch, updatedAt: Date.now() });
}

/**
 * Toggle a set's done state, reading the row inside a transaction so a value typed a moment
 * earlier (whose write is queued first) is seen. If reps are empty, repeat last time's reps;
 * never invent a number. Returns false when there are no reps to record.
 */
export async function toggleSetDone(id: string, fallbackReps: number | null): Promise<boolean> {
  return db().transaction('rw', db().sets, async () => {
    const s = await db().sets.get(id);
    if (!s) return false;
    if (s.done) {
      await db().sets.update(id, { done: false, updatedAt: Date.now() });
      return true;
    }
    const reps = s.reps ?? fallbackReps;
    if (reps === null) return false;
    await db().sets.update(id, { done: true, reps, updatedAt: Date.now() });
    return true;
  });
}

export async function deleteSet(id: string): Promise<SetLog | undefined> {
  const s = await db().sets.get(id);
  await db().sets.delete(id);
  return s;
}
export async function restoreSet(s: SetLog) {
  await db().sets.put(s);
}

export async function removeSessionExercise(id: string) {
  await db().transaction('rw', db().sessionExercises, db().sets, async () => {
    await db().sets.where('sessionExerciseId').equals(id).delete();
    await db().sessionExercises.delete(id);
  });
}

export interface FinishResult {
  session: Session;
  changes: Array<{ exerciseId: string; name: string; suggestion: ProgressionSuggestion }>;
}

export async function finishSession(id: string, opts: { sessionRpe?: number | null; notes?: string } = {}): Promise<FinishResult> {
  const s = await db().sessions.get(id);
  if (!s) throw new Error('Session not found');
  const endedAt = s.endedAt ?? Date.now();
  const durationMin = Math.max(1, Math.round((endedAt - s.startedAt) / 60000));
  await db().transaction('rw', db().sessions, db().sets, db().programs, async () => {
    // Unfinished, empty sets are removed; partially entered ones are kept.
    const sets = await db().sets.where('sessionId').equals(id).toArray();
    for (const st of sets) if (!st.done && st.reps === null) await db().sets.delete(st.id);
    await db().sessions.update(id, {
      endedAt,
      durationMin: s.durationMin ?? durationMin,
      sessionRpe: opts.sessionRpe ?? s.sessionRpe,
      notes: opts.notes ?? s.notes,
      updatedAt: Date.now(),
    });
    if (s.endedAt === null && s.programId) {
      const p = await db().programs.get(s.programId);
      if (p) {
        const idx = p.days.findIndex((d) => d.id === s.dayId);
        if (idx >= 0) await db().programs.update(p.id, { nextDayIndex: (idx + 1) % p.days.length });
      }
    }
  });
  const ses = await db().sessionExercises.where('sessionId').equals(id).sortBy('order');
  const changes: FinishResult['changes'] = [];
  for (const se of ses) {
    if (se.repMin == null || se.repMax == null) continue;
    const history = await exposures(se.exerciseId);
    changes.push({
      exerciseId: se.exerciseId,
      name: se.exerciseName,
      suggestion: suggestProgression(history, {
        repMin: se.repMin, repMax: se.repMax, targetRir: se.targetRir, incrementKg: se.incrementKg ?? 2.5,
      }, { loadType: se.loadType, laterality: se.laterality }),
    });
  }
  return { session: (await db().sessions.get(id))!, changes };
}

export async function deleteSession(id: string) {
  await db().transaction('rw', db().sessions, db().sessionExercises, db().sets, async () => {
    await db().sets.where('sessionId').equals(id).delete();
    await db().sessionExercises.where('sessionId').equals(id).delete();
    await db().sessions.delete(id);
  });
}

export function toSetInput(s: SetLog): SetInput {
  return { loadValue: s.loadValue, loadUnit: s.loadUnit, reps: s.reps, rir: s.rir, kind: s.kind, side: s.side, bodyweightKg: s.bodyweightKg };
}

/** Completed sessions containing the exercise, oldest first, with their completed sets. */
export async function exposures(exerciseId: string): Promise<PastExposure[]> {
  const sets = (await db().sets.where('exerciseId').equals(exerciseId).toArray()).filter((s) => s.done);
  const by = new Map<string, SetLog[]>();
  for (const s of sets) by.set(s.sessionId, [...(by.get(s.sessionId) ?? []), s]);
  const sessions = await db().sessions.bulkGet([...by.keys()]);
  return sessions
    .filter((x): x is Session => !!x)
    .sort((a, b) => a.startedAt - b.startedAt)
    .map((x) => ({ date: x.date, sets: by.get(x.id)!.sort((a, b) => a.order - b.order).map(toSetInput) }));
}

/** Sets from the most recent other session with this exercise. */
export async function lastPerformance(exerciseId: string, excludeSessionId?: string): Promise<SetLog[]> {
  const sets = (await db().sets.where('exerciseId').equals(exerciseId).toArray()).filter((s) => s.done && s.sessionId !== excludeSessionId);
  if (!sets.length) return [];
  const sessions = await db().sessions.bulkGet([...new Set(sets.map((s) => s.sessionId))]);
  const latest = sessions.filter((x): x is Session => !!x).sort((a, b) => b.startedAt - a.startedAt)[0];
  if (!latest) return [];
  return sets.filter((s) => s.sessionId === latest.id && s.kind !== 'warmup').sort((a, b) => a.order - b.order);
}

export async function exerciseContext(exerciseId: string): Promise<LoadContext> {
  const e = await db().exercises.get(exerciseId);
  return { loadType: e?.loadType ?? 'barbell', laterality: e?.laterality ?? 'bilateral' };
}

// ---------- Activities ----------

export async function saveActivity(a: Omit<Activity, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }) {
  if (!(a.durationMin > 0 && a.durationMin < 1000)) throw new Error('Duration must be 1–999 minutes');
  if (a.rpe != null && (a.rpe < 0 || a.rpe > 10)) throw new Error('RPE must be 0–10');
  const now = Date.now();
  const existing = a.id ? await db().activities.get(a.id) : undefined;
  const row: Activity = { ...a, id: a.id ?? uuidv7(), createdAt: existing?.createdAt ?? now, updatedAt: now };
  await db().activities.put(row);
  return row;
}
