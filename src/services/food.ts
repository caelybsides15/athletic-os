import { db, type Food, type FoodLog, type FoodVersion, type MealSlot } from '../db/schema';
import { stamp, uuidv7 } from '../db/ids';
import { scalePer100, sumNutrients, toTotal, type NutrientTotal } from '../domain/nutrition';

export type NewFood = Omit<FoodVersion, 'id' | 'foodId' | 'createdAt'> & { barcode?: string | null };

function validateVersion(v: NewFood) {
  if (!v.name.trim()) throw new Error('Name is required');
  for (const [k, val] of Object.entries(v.per100)) {
    if (val !== null && !(val >= 0)) throw new Error(`${k} must be ≥ 0 or unknown`);
  }
  for (const k of ['protein', 'carbs', 'fat', 'fiber', 'sugar', 'satFat'] as const) {
    const val = v.per100[k];
    if (val !== null && val > 100) throw new Error(`${k} cannot exceed 100 g per 100 g`);
  }
  if (v.per100.kcal !== null && v.per100.kcal > 950) throw new Error('Energy cannot exceed ~900 kcal per 100 g');
  for (const u of v.units) if (!(u.grams > 0)) throw new Error(`Unit "${u.name}" needs a positive gram weight`);
  if (v.price && !(v.price.packageGrams > 0 && v.price.priceCents >= 0)) throw new Error('Price needs a package weight and a price');
}

export async function createFood(v: NewFood): Promise<{ food: Food; version: FoodVersion }> {
  validateVersion(v);
  const foodId = uuidv7();
  const version: FoodVersion = {
    id: uuidv7(),
    foodId,
    createdAt: Date.now(),
    name: v.name.trim(),
    brand: v.brand?.trim() ?? '',
    per100: v.per100,
    units: v.units,
    densityGPerMl: v.densityGPerMl,
    source: v.source,
    sourceRef: v.sourceRef,
    verified: v.verified,
    price: v.price,
    defaultGrams: v.defaultGrams || 100,
  };
  const food: Food = {
    id: foodId,
    currentVersionId: version.id,
    name: version.name,
    brand: version.brand,
    barcode: v.barcode ?? null,
    archived: false,
    uses: 0,
    lastUsedAt: null,
    ...stamp(),
  };
  await db().transaction('rw', db().foods, db().foodVersions, async () => {
    if (food.barcode) {
      const dup = await db().foods.where('barcode').equals(food.barcode).first();
      if (dup) throw new Error(`A food with barcode ${food.barcode} already exists: ${dup.name}`);
    }
    await db().foodVersions.add(version);
    await db().foods.add(food);
  });
  return { food, version };
}

/** Edits create a new immutable version. Past logs, recipes and batches keep pointing at the old one. */
export async function updateFood(foodId: string, v: NewFood): Promise<FoodVersion> {
  validateVersion(v);
  const food = await db().foods.get(foodId);
  if (!food) throw new Error('Food not found');
  const version: FoodVersion = {
    id: uuidv7(),
    foodId,
    createdAt: Date.now(),
    name: v.name.trim(),
    brand: v.brand?.trim() ?? '',
    per100: v.per100,
    units: v.units,
    densityGPerMl: v.densityGPerMl,
    source: v.source,
    sourceRef: v.sourceRef,
    verified: v.verified,
    price: v.price,
    defaultGrams: v.defaultGrams || 100,
  };
  await db().transaction('rw', db().foods, db().foodVersions, async () => {
    await db().foodVersions.add(version);
    await db().foods.update(foodId, { currentVersionId: version.id, name: version.name, brand: version.brand, barcode: v.barcode ?? food.barcode, updatedAt: Date.now() });
  });
  return version;
}

export async function currentVersion(foodId: string): Promise<FoodVersion> {
  const f = await db().foods.get(foodId);
  if (!f) throw new Error('Food not found');
  return (await db().foodVersions.get(f.currentVersionId))!;
}

export async function findByBarcode(code: string): Promise<Food | undefined> {
  return db().foods.where('barcode').equals(code).first();
}

export async function searchLocalFoods(q: string, limit = 30): Promise<Food[]> {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  const all = await db().foods.filter((f) => !f.archived).toArray();
  return all
    .filter((f) => terms.every((t) => `${f.name} ${f.brand}`.toLowerCase().includes(t)))
    .sort((a, b) => b.uses - a.uses || (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0))
    .slice(0, limit);
}

export async function recentFoods(limit = 15): Promise<Food[]> {
  return (await db().foods.orderBy('lastUsedAt').reverse().filter((f) => !f.archived && f.lastUsedAt !== null).limit(limit).toArray());
}

export class DuplicateSubmission extends Error {}

/** Log grams of a food. The nutrient snapshot comes from the food's CURRENT version at log time. */
export async function logFood(opts: {
  date: string;
  meal: MealSlot;
  foodId: string;
  grams: number;
  quantityText?: string;
  idempotencyKey: string;
}): Promise<FoodLog> {
  if (!(opts.grams > 0 && opts.grams < 10000)) throw new Error('Amount must be between 0 and 10 kg');
  return db().transaction('rw', db().foods, db().foodVersions, db().foodLogs, async () => {
    const dup = await db().foodLogs.where('idempotencyKey').equals(opts.idempotencyKey).first();
    if (dup) return dup;
    const food = await db().foods.get(opts.foodId);
    if (!food) throw new Error('Food not found');
    const v = (await db().foodVersions.get(food.currentVersionId))!;
    const t = toTotal(scalePer100(v.per100, opts.grams));
    const log: FoodLog = {
      id: uuidv7(),
      date: opts.date,
      meal: opts.meal,
      kind: 'food',
      foodId: food.id,
      foodVersionId: v.id,
      portionId: null,
      batchId: null,
      portionShare: null,
      name: v.brand ? `${v.name} (${v.brand})` : v.name,
      grams: opts.grams,
      quantityText: opts.quantityText ?? `${Math.round(opts.grams)} g`,
      nutrients: t.values,
      incomplete: t.incomplete,
      idempotencyKey: opts.idempotencyKey,
      edited: false,
      ...stamp(),
    };
    await db().foodLogs.add(log);
    await db().foods.update(food.id, { uses: food.uses + 1, lastUsedAt: Date.now() });
    return log;
  });
}

/**
 * Correct a past food log. The amount is recomputed against the SAME food version it was logged with.
 * Pass useCurrentVersion to re-base it on corrected nutrition data.
 */
export async function editFoodLog(id: string, patch: { grams?: number; meal?: MealSlot; date?: string; quantityText?: string; useCurrentVersion?: boolean }) {
  await db().transaction('rw', db().foods, db().foodVersions, db().foodLogs, async () => {
    const log = await db().foodLogs.get(id);
    if (!log) throw new Error('Log not found');
    if (log.kind !== 'food') throw new Error('Portion logs are edited by changing the share eaten');
    let versionId = log.foodVersionId!;
    if (patch.useCurrentVersion) versionId = (await db().foods.get(log.foodId!))!.currentVersionId;
    const v = (await db().foodVersions.get(versionId))!;
    const grams = patch.grams ?? log.grams!;
    if (!(grams > 0 && grams < 10000)) throw new Error('Amount must be between 0 and 10 kg');
    const t = toTotal(scalePer100(v.per100, grams));
    await db().foodLogs.update(id, {
      grams,
      meal: patch.meal ?? log.meal,
      date: patch.date ?? log.date,
      quantityText: patch.quantityText ?? (patch.grams ? `${Math.round(grams)} g` : log.quantityText),
      foodVersionId: versionId,
      nutrients: t.values,
      incomplete: t.incomplete,
      edited: true,
      updatedAt: Date.now(),
    });
  });
}

export async function logsForDate(date: string): Promise<FoodLog[]> {
  return (await db().foodLogs.where('date').equals(date).toArray()).sort((a, b) => a.createdAt - b.createdAt);
}

export function totalsOf(logs: FoodLog[]): NutrientTotal {
  return sumNutrients(logs.map((l) => ({ values: l.nutrients, incomplete: l.incomplete })));
}

export async function dayTotals(date: string): Promise<NutrientTotal> {
  return totalsOf(await logsForDate(date));
}

export function costOfGrams(v: FoodVersion, grams: number): number | null {
  if (!v.price) return null;
  return (v.price.priceCents * grams) / v.price.packageGrams;
}
