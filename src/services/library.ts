import { db, type Exercise } from '../db/schema';
import type { Laterality, LoadType } from '../domain/training';
import { getSettings, updateSettings } from './settings';

interface LibRow {
  ref: string; name: string; category: string; primary: string[]; secondary: string[]; equipment: string[];
  loadType: LoadType; laterality: Laterality; license: string; author: string;
}

/** One-time import of the wger exercise library (idempotent: matched by wger uuid). */
export async function ensureExerciseLibrary(): Promise<number> {
  const s = await getSettings();
  if (s.exerciseLibraryImported) return 0;
  const rows = (await import('../data/exercises.json')).default as LibRow[];
  const now = Date.now();
  let added = 0;
  await db().transaction('rw', db().exercises, async () => {
    const existing = new Set((await db().exercises.toArray()).map((e) => e.sourceRef).filter(Boolean));
    const toAdd: Exercise[] = [];
    for (const r of rows) {
      if (existing.has(r.ref)) continue;
      toAdd.push({
        id: `wger-${r.ref}`, name: r.name, category: r.category, primaryMuscles: r.primary, secondaryMuscles: r.secondary,
        equipment: r.equipment, loadType: r.loadType, laterality: r.laterality, variationOf: null, source: 'wger', sourceRef: r.ref,
        license: r.license, licenseAuthor: r.author, archived: false, notes: '', createdAt: now, updatedAt: now,
      });
    }
    await db().exercises.bulkAdd(toAdd);
    added = toAdd.length;
  });
  await updateSettings({ exerciseLibraryImported: true });
  return added;
}
