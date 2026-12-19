import { db } from '../db/schema';
import type { LoadUnit } from '../domain/units';

export interface Settings {
  targets: { kcal: number; protein: number; carbs: number; fat: number };
  loadUnit: LoadUnit;
  bodyUnit: 'kg' | 'lb';
  /** smallest increments by load type, kg */
  increments: { barbell: number; dumbbell: number; machine: number; weighted: number };
  fdcApiKey: string;
  dailyBudgetCents: number | null;
  lastBackupAt: number | null;
  exerciseLibraryImported: boolean;
  /** absolute floor for energy targets; changing it below requires a note */
  minKcalTarget: number;
}

export const DEFAULT_SETTINGS: Settings = {
  targets: { kcal: 2450, protein: 150, carbs: 305, fat: 70 },
  loadUnit: 'lb',
  bodyUnit: 'lb',
  // 5 lb barbell jumps (2.5 lb plates), 5 lb dumbbell jumps per hand, as kg
  increments: { barbell: 2.26796185, dumbbell: 2.26796185, machine: 2.26796185, weighted: 1.13398093 },
  fdcApiKey: 'DEMO_KEY',
  dailyBudgetCents: 1000,
  lastBackupAt: null,
  exerciseLibraryImported: false,
  minKcalTarget: 1800,
};

export async function getSettings(): Promise<Settings> {
  const row = await db().settings.get('settings');
  return { ...DEFAULT_SETTINGS, ...((row?.value as Partial<Settings>) ?? {}) };
}

export async function updateSettings(patch: Partial<Settings>): Promise<Settings> {
  return db().transaction('rw', db().settings, async () => {
  const cur = await getSettings();
  const next = { ...cur, ...patch };
  if (next.targets.kcal < next.minKcalTarget) {
    throw new Error(`Energy target below ${next.minKcalTarget} kcal. Rapid weight cuts are not supported here; change the floor in Settings deliberately if a clinician or coach has advised it.`);
  }
  await db().settings.put({ key: 'settings', value: next });
  return next;
  });
}
