// Full backup = every table as JSON, with schema version. Restore validates before replacing anything.
import { db, SCHEMA_VERSION, TABLE_NAMES, type TableName } from '../db/schema';

export const APP_ID = 'athletic-os';

export interface BackupFile {
  app: typeof APP_ID;
  schemaVersion: number;
  exportedAt: string;
  counts: Record<string, number>;
  tables: Record<TableName, unknown[]>;
}

export async function exportAll(): Promise<BackupFile> {
  const tables = {} as Record<TableName, unknown[]>;
  const counts: Record<string, number> = {};
  await db().transaction('r', TABLE_NAMES.map((t) => db().table(t)), async () => {
    for (const t of TABLE_NAMES) {
      tables[t] = await db().table(t).toArray();
      counts[t] = tables[t].length;
    }
  });
  return { app: APP_ID, schemaVersion: SCHEMA_VERSION, exportedAt: new Date().toISOString(), counts, tables };
}

export function validateBackup(x: unknown): BackupFile {
  if (!x || typeof x !== 'object') throw new Error('Not a backup file');
  const b = x as Partial<BackupFile>;
  if (b.app !== APP_ID) throw new Error('This file is not an Athletic OS backup');
  if (typeof b.schemaVersion !== 'number') throw new Error('Backup has no schema version');
  if (b.schemaVersion > SCHEMA_VERSION) throw new Error(`Backup is from a newer app version (schema ${b.schemaVersion}); update the app first`);
  if (!b.tables || typeof b.tables !== 'object') throw new Error('Backup has no tables');
  for (const t of TABLE_NAMES) {
    const rows = (b.tables as Record<string, unknown>)[t];
    if (rows === undefined) continue; // older backups may lack newer tables
    if (!Array.isArray(rows)) throw new Error(`Table ${t} is malformed`);
    const key = t === 'settings' ? 'key' : t === 'checkins' ? 'date' : 'id';
    for (const r of rows) if (!r || typeof r !== 'object' || typeof (r as Record<string, unknown>)[key] !== 'string') throw new Error(`A row in ${t} has no ${key}`);
    if (b.counts && b.counts[t] !== undefined && b.counts[t] !== rows.length) throw new Error(`Table ${t} is incomplete (file may be truncated)`);
  }
  for (const t of Object.keys(b.tables)) if (!(TABLE_NAMES as readonly string[]).includes(t)) throw new Error(`Unknown table ${t}`);
  return b as BackupFile;
}

/** Replace ALL data with the backup, atomically. On any error nothing is changed. */
export async function restoreAll(raw: unknown) {
  const b = validateBackup(raw);
  await db().transaction('rw', TABLE_NAMES.map((t) => db().table(t)), async () => {
    for (const t of TABLE_NAMES) {
      await db().table(t).clear();
      const rows = b.tables[t];
      if (rows?.length) await db().table(t).bulkAdd(rows);
    }
  });
}

// ---------- CSV exports ----------

function csv(rows: Array<Record<string, unknown>>, cols: string[]): string {
  const esc = (v: unknown) => {
    if (v === null || v === undefined) return '';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
}

export async function exportCsv(kind: 'food_log' | 'sets' | 'body' | 'checkins' | 'activities' | 'recipes'): Promise<string> {
  const d = db();
  switch (kind) {
    case 'food_log': {
      const logs = await d.foodLogs.orderBy('date').toArray();
      return csv(logs.map((l) => ({ ...l, ...Object.fromEntries(Object.entries(l.nutrients).map(([k, v]) => [`n_${k}`, v])), incomplete: l.incomplete.join('|') })),
        ['date', 'meal', 'kind', 'name', 'quantityText', 'grams', 'n_kcal', 'n_protein', 'n_carbs', 'n_fat', 'n_fiber', 'n_sugar', 'n_satFat', 'n_sodium', 'incomplete', 'edited']);
    }
    case 'sets': {
      const ses = new Map((await d.sessionExercises.toArray()).map((s) => [s.id, s]));
      const rows = (await d.sets.orderBy('date').toArray()).filter((s) => s.done).map((s) => ({ ...s, exercise: ses.get(s.sessionExerciseId)?.exerciseName, loadType: ses.get(s.sessionExerciseId)?.loadType }));
      return csv(rows, ['date', 'exercise', 'loadType', 'kind', 'loadValue', 'loadUnit', 'reps', 'rir', 'side', 'bodyweightKg']);
    }
    case 'body':
      return csv(await d.measurements.orderBy('date').toArray() as unknown as Array<Record<string, unknown>>, ['date', 'kind', 'value', 'enteredValue', 'enteredUnit', 'source', 'notes']);
    case 'checkins':
      return csv(await d.checkins.toArray() as unknown as Array<Record<string, unknown>>, ['date', 'sleepHours', 'sleepQuality', 'energy', 'soreness', 'stress', 'motivation', 'fatigue', 'restingHr', 'hrvMs', 'notes']);
    case 'activities':
      return csv(await d.activities.orderBy('date').toArray() as unknown as Array<Record<string, unknown>>, ['date', 'type', 'label', 'durationMin', 'rpe', 'distanceM', 'rounds', 'notes']);
    case 'recipes': {
      const out: Array<Record<string, unknown>> = [];
      for (const r of await d.recipes.toArray()) {
        const v = await d.recipeVersions.get(r.currentVersionId);
        for (const i of v?.ingredients ?? []) out.push({ recipe: r.name, servings: v!.servings, food: (await d.foods.get(i.foodId))?.name, grams: i.grams, note: i.note });
      }
      return csv(out, ['recipe', 'servings', 'food', 'grams', 'note']);
    }
  }
}
