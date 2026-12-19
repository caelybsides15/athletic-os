import { db, type CheckIn, type Measurement, type MeasurementKind, type ValueSource } from '../db/schema';
import { stamp, uuidv7 } from '../db/ids';
import type { DatedValue } from '../domain/analytics';
import { KG_PER_LB } from '../domain/units';

const SCALE_ITEMS = ['sleepQuality', 'energy', 'soreness', 'stress', 'motivation', 'fatigue'] as const;

export async function saveCheckIn(c: Partial<CheckIn> & { date: string }): Promise<CheckIn> {
  for (const k of SCALE_ITEMS) {
    const v = c[k];
    if (v != null && !(Number.isInteger(v) && v >= 1 && v <= 5)) throw new Error(`${k} must be 1–5`);
  }
  if (c.sleepHours != null && !(c.sleepHours >= 0 && c.sleepHours <= 24)) throw new Error('Sleep must be 0–24 h');
  if (c.restingHr != null && !(c.restingHr >= 25 && c.restingHr <= 150)) throw new Error('Resting HR must be 25–150 bpm');
  if (c.hrvMs != null && !(c.hrvMs > 0 && c.hrvMs < 400)) throw new Error('HRV must be 1–399 ms');
  // Read-modify-write inside one transaction: rapid taps on several items must not overwrite each other.
  return db().transaction('rw', db().checkins, async () => {
  const cur = await db().checkins.get(c.date);
  const base: CheckIn = cur ?? {
    date: c.date, sleepHours: null, sleepQuality: null, energy: null, soreness: null, stress: null, motivation: null,
    fatigue: null, restingHr: null, hrvMs: null, notes: '', sources: {}, ...stamp(),
  };
  const sources = { ...base.sources };
  for (const k of [...SCALE_ITEMS, 'sleepHours'] as const) if (c[k] !== undefined) sources[k] = 'reported';
  for (const k of ['restingHr', 'hrvMs'] as const) if (c[k] !== undefined) sources[k] = c.sources?.[k] ?? 'measured';
  const next: CheckIn = { ...base, ...c, sources, updatedAt: Date.now() };
  await db().checkins.put(next);
  return next;
  });
}

export async function addMeasurement(m: { date: string; kind: MeasurementKind; enteredValue: number; enteredUnit: string; source?: ValueSource; notes?: string }): Promise<Measurement> {
  let value: number;
  if (m.kind === 'weight') {
    if (m.enteredUnit === 'kg') value = m.enteredValue;
    else if (m.enteredUnit === 'lb') value = m.enteredValue * KG_PER_LB;
    else throw new Error('Weight unit must be kg or lb');
    if (!(value > 25 && value < 300)) throw new Error('Body weight out of plausible range');
  } else {
    if (m.enteredUnit === 'cm') value = m.enteredValue;
    else if (m.enteredUnit === 'in') value = m.enteredValue * 2.54;
    else throw new Error('Circumference unit must be cm or in');
    if (!(value > 5 && value < 250)) throw new Error('Measurement out of plausible range');
  }
  const row: Measurement = {
    id: uuidv7(), date: m.date, at: Date.now(), kind: m.kind, value, enteredValue: m.enteredValue, enteredUnit: m.enteredUnit,
    source: m.source ?? 'measured', notes: m.notes ?? '', ...stamp(),
  };
  await db().measurements.add(row);
  return row;
}

export async function series(kind: MeasurementKind): Promise<DatedValue[]> {
  return (await db().measurements.where('kind').equals(kind).toArray()).map((m) => ({ date: m.date, value: m.value }));
}

export type CheckInKey = 'sleepHours' | (typeof SCALE_ITEMS)[number] | 'restingHr' | 'hrvMs';
export async function checkinSeries(key: CheckInKey): Promise<DatedValue[]> {
  return (await db().checkins.toArray()).filter((c) => c[key] != null).map((c) => ({ date: c.date, value: c[key] as number }));
}
