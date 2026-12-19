// Recipes → meal plan → grocery list → batch → portions → inventory → food log.
import {
  db, type Batch, type BatchIngredient, type FoodLog, type FoodVersion, type MealPlanEntry, type MealSlot, type Portion,
  type Recipe, type RecipeIngredient, type RecipeVersion,
} from '../db/schema';
import { stamp, uuidv7 } from '../db/ids';
import {
  batchTotals, equalFractions, fractionsFromWeights, scaleTotal, type NutrientTotal,
} from '../domain/nutrition';
import { costOfGrams } from './food';

// ---------- Recipes ----------

export interface RecipeInput {
  name: string;
  servings: number;
  tags: string[];
  ingredients: Array<Omit<RecipeIngredient, 'foodVersionId'> & { foodVersionId?: string }>;
  steps: string;
  notes: string;
}

async function resolveIngredients(ings: RecipeInput['ingredients']): Promise<RecipeIngredient[]> {
  const out: RecipeIngredient[] = [];
  for (const i of ings) {
    if (!(i.grams > 0)) throw new Error('Each ingredient needs a positive amount in grams');
    const f = await db().foods.get(i.foodId);
    if (!f) throw new Error('Ingredient food not found');
    // Recipes always reference the food's current version at save time.
    out.push({ foodId: i.foodId, foodVersionId: f.currentVersionId, grams: i.grams, note: i.note });
  }
  return out;
}

export async function createRecipe(r: RecipeInput): Promise<Recipe> {
  if (!r.name.trim()) throw new Error('Name is required');
  if (!(r.servings >= 1)) throw new Error('Servings must be ≥ 1');
  const ingredients = await resolveIngredients(r.ingredients);
  const recipeId = uuidv7();
  const v: RecipeVersion = { id: uuidv7(), recipeId, createdAt: Date.now(), name: r.name.trim(), servings: r.servings, ingredients, steps: r.steps, notes: r.notes };
  const recipe: Recipe = { id: recipeId, name: v.name, tags: r.tags, currentVersionId: v.id, archived: false, ...stamp() };
  await db().transaction('rw', db().recipes, db().recipeVersions, async () => {
    await db().recipeVersions.add(v);
    await db().recipes.add(recipe);
  });
  return recipe;
}

/** A new version; batches cooked earlier keep their version, and logs keep their snapshots. */
export async function updateRecipe(recipeId: string, r: RecipeInput): Promise<RecipeVersion> {
  if (!(r.servings >= 1)) throw new Error('Servings must be ≥ 1');
  const ingredients = await resolveIngredients(r.ingredients);
  const v: RecipeVersion = { id: uuidv7(), recipeId, createdAt: Date.now(), name: r.name.trim(), servings: r.servings, ingredients, steps: r.steps, notes: r.notes };
  await db().transaction('rw', db().recipes, db().recipeVersions, async () => {
    await db().recipeVersions.add(v);
    await db().recipes.update(recipeId, { name: v.name, tags: r.tags, currentVersionId: v.id, updatedAt: Date.now() });
  });
  return v;
}

export interface RecipeAnalysis {
  version: RecipeVersion;
  totals: NutrientTotal;
  perServing: NutrientTotal;
  rawGrams: number;
  costCents: number | null;
  costPerServingCents: number | null;
  /** ingredients without price data */
  unpriced: string[];
  proteinPerDollar: number | null;
}

/**
 * Estimate a recipe's nutrition. Ingredients are evaluated with the CURRENT version of each food,
 * so a corrected food label updates future estimates (cooked batches keep their own snapshot).
 */
export async function analyzeRecipe(versionId: string, scale = 1): Promise<RecipeAnalysis> {
  const v = await db().recipeVersions.get(versionId);
  if (!v) throw new Error('Recipe version not found');
  const lines: Array<{ grams: number; fv: FoodVersion }> = [];
  for (const i of v.ingredients) {
    const f = await db().foods.get(i.foodId);
    const fv = (await db().foodVersions.get(f?.currentVersionId ?? i.foodVersionId))!;
    lines.push({ grams: i.grams * scale, fv });
  }
  const totals = batchTotals(lines.map((l) => ({ grams: l.grams, per100: l.fv.per100 })));
  const servings = v.servings * scale;
  let cost = 0;
  const unpriced: string[] = [];
  for (const l of lines) {
    const c = costOfGrams(l.fv, l.grams);
    if (c === null) unpriced.push(l.fv.name);
    else cost += c;
  }
  const costCents = unpriced.length === lines.length ? null : cost;
  return {
    version: v,
    totals,
    perServing: scaleTotal(totals, 1 / servings),
    rawGrams: lines.reduce((s, l) => s + l.grams, 0),
    costCents,
    costPerServingCents: costCents === null ? null : costCents / servings,
    unpriced,
    proteinPerDollar: costCents && totals.values.protein !== null && unpriced.length === 0 ? totals.values.protein / (costCents / 100) : null,
  };
}

// ---------- Meal plan & grocery ----------

export async function setPlanned(weekStart: string, recipeId: string, portions: number): Promise<MealPlanEntry | null> {
  if (!(Number.isInteger(portions) && portions >= 0 && portions <= 100)) throw new Error('Portions must be 0–100');
  // one transaction so rapid +/− taps cannot create duplicate plan entries
  return db().transaction('rw', db().mealPlan, async () => {
  const existing = (await db().mealPlan.where('weekStart').equals(weekStart).toArray()).find((e) => e.recipeId === recipeId && e.batchId === null);
  if (portions === 0) {
    if (existing) await db().mealPlan.delete(existing.id);
    return null;
  }
  if (existing) {
    await db().mealPlan.update(existing.id, { portions, updatedAt: Date.now() });
    return { ...existing, portions };
  }
  const e: MealPlanEntry = { id: uuidv7(), weekStart, recipeId, portions, batchId: null, ...stamp() };
  await db().mealPlan.add(e);
  return e;
  });
}

/**
 * Change planned portions by a delta, reading the current value inside the transaction.
 * Used by +/− buttons: an absolute value computed from the last render would be stale
 * when taps arrive faster than the screen re-renders.
 */
export async function adjustPlanned(weekStart: string, recipeId: string, delta: number): Promise<number> {
  return db().transaction('rw', db().mealPlan, async () => {
    const existing = (await db().mealPlan.where('weekStart').equals(weekStart).toArray()).find((e) => e.recipeId === recipeId && e.batchId === null);
    const next = Math.min(100, Math.max(0, (existing?.portions ?? 0) + delta));
    await setPlanned(weekStart, recipeId, next);
    return next;
  });
}

export interface GroceryLine {
  foodId: string;
  name: string;
  grams: number;
  /** grams after user override */
  buyGrams: number;
  packages: number | null;
  packageGrams: number | null;
  costCents: number | null;
  checked: boolean;
  usedBy: string[];
}

/** Aggregate ingredients of all not-yet-cooked plan entries for the week, by food, in grams. */
export async function groceryList(weekStart: string): Promise<{ lines: GroceryLine[]; totalCents: number | null; unpricedCount: number }> {
  const entries = (await db().mealPlan.where('weekStart').equals(weekStart).toArray()).filter((e) => e.batchId === null);
  const by = new Map<string, GroceryLine>();
  for (const e of entries) {
    const r = await db().recipes.get(e.recipeId);
    if (!r) continue;
    const v = (await db().recipeVersions.get(r.currentVersionId))!;
    const scale = e.portions / v.servings;
    for (const i of v.ingredients) {
      const cur = by.get(i.foodId);
      const g = i.grams * scale;
      if (cur) {
        cur.grams += g;
        if (!cur.usedBy.includes(r.name)) cur.usedBy.push(r.name);
      } else {
        const f = await db().foods.get(i.foodId);
        by.set(i.foodId, { foodId: i.foodId, name: f?.name ?? '?', grams: g, buyGrams: g, packages: null, packageGrams: null, costCents: null, checked: false, usedBy: [r.name] });
      }
    }
  }
  const checks = await db().groceryChecks.where('weekStart').equals(weekStart).toArray();
  let total = 0;
  let unpriced = 0;
  for (const line of by.values()) {
    const c = checks.find((x) => x.foodId === line.foodId);
    line.checked = c?.checked ?? false;
    line.buyGrams = c?.overrideGrams ?? line.grams;
    const fv = await db().foodVersions.get((await db().foods.get(line.foodId))!.currentVersionId);
    if (fv?.price) {
      line.packageGrams = fv.price.packageGrams;
      line.packages = Math.ceil(line.buyGrams / fv.price.packageGrams - 1e-9);
      // cost of what the recipes use (not whole packages), the fair per-portion figure
      line.costCents = costOfGrams(fv, line.buyGrams);
      total += line.costCents!;
    } else unpriced++;
  }
  const lines = [...by.values()].sort((a, b) => a.name.localeCompare(b.name));
  return { lines, totalCents: lines.length && unpriced < lines.length ? total : null, unpricedCount: unpriced };
}

export async function setGroceryCheck(weekStart: string, foodId: string, patch: { checked?: boolean; overrideGrams?: number | null }) {
  const id = `${weekStart}|${foodId}`;
  await db().transaction('rw', db().groceryChecks, async () => {
  const cur = await db().groceryChecks.get(id);
  await db().groceryChecks.put({ id, weekStart, foodId, checked: patch.checked ?? cur?.checked ?? false, overrideGrams: patch.overrideGrams !== undefined ? patch.overrideGrams : (cur?.overrideGrams ?? null) });
  });
}

// ---------- Batches & portions ----------

export type PortionSpec = { mode: 'equal'; count: number } | { mode: 'weights'; grams: number[] };

export interface CookInput {
  recipeId: string;
  planEntryId?: string | null;
  /** actual ingredients used (may differ from the recipe: substitutions, adjusted amounts) */
  ingredients: Array<{ foodId: string; grams: number; substitutedFoodId?: string | null }>;
  cookedGrams: number | null;
  portions: PortionSpec;
  cookedAt: string;
  notes?: string;
}

export async function cookBatch(input: CookInput): Promise<{ batch: Batch; portions: Portion[] }> {
  const recipe = await db().recipes.get(input.recipeId);
  if (!recipe) throw new Error('Recipe not found');
  if (!input.ingredients.length) throw new Error('A batch needs at least one ingredient');
  if (input.cookedGrams !== null && !(input.cookedGrams > 0)) throw new Error('Cooked weight must be positive');
  if (input.portions.mode === 'weights' && input.cookedGrams === null) throw new Error('Portion weights need the cooked batch weight');

  const ings: BatchIngredient[] = [];
  const lines: Array<{ grams: number; fv: FoodVersion }> = [];
  for (const i of input.ingredients) {
    if (!(i.grams > 0)) throw new Error('Ingredient amounts must be positive');
    const f = await db().foods.get(i.foodId);
    if (!f) throw new Error('Food not found');
    const fv = (await db().foodVersions.get(f.currentVersionId))!;
    ings.push({ foodId: f.id, foodVersionId: fv.id, grams: i.grams, name: fv.name, substitutedFoodId: i.substitutedFoodId ?? null });
    lines.push({ grams: i.grams, fv });
  }
  const totals = batchTotals(lines.map((l) => ({ grams: l.grams, per100: l.fv.per100 })));
  const costs = lines.map((l) => costOfGrams(l.fv, l.grams));
  const costCents = costs.some((c) => c === null) ? null : costs.reduce<number>((s, c) => s + c!, 0);

  let fractions: number[];
  let grams: Array<number | null>;
  if (input.portions.mode === 'equal') {
    fractions = equalFractions(input.portions.count);
    grams = fractions.map((f) => (input.cookedGrams ? f * input.cookedGrams : null));
  } else {
    const r = fractionsFromWeights(input.portions.grams, input.cookedGrams!);
    fractions = r.fractions;
    grams = input.portions.grams;
  }

  const batch: Batch = {
    id: uuidv7(),
    recipeId: recipe.id,
    recipeVersionId: recipe.currentVersionId,
    name: recipe.name,
    cookedAt: input.cookedAt,
    ingredients: ings,
    totals: totals.values,
    incomplete: totals.incomplete,
    rawGrams: lines.reduce((s, l) => s + l.grams, 0),
    cookedGrams: input.cookedGrams,
    costCents,
    planEntryId: input.planEntryId ?? null,
    notes: input.notes ?? '',
    ...stamp(),
  };
  const portions: Portion[] = fractions.map((f, i) => ({
    id: uuidv7(),
    batchId: batch.id,
    label: `${recipe.name} #${i + 1}`,
    fraction: f,
    grams: grams[i] ?? null,
    remaining: 1,
    status: 'available',
    ...stamp(),
  }));
  await db().transaction('rw', db().batches, db().portions, db().mealPlan, async () => {
    await db().batches.add(batch);
    await db().portions.bulkAdd(portions);
    if (input.planEntryId) await db().mealPlan.update(input.planEntryId, { batchId: batch.id, updatedAt: Date.now() });
  });
  return { batch, portions };
}

export function portionNutrients(batch: Batch, portion: Portion, share = 1): NutrientTotal {
  return scaleTotal({ values: batch.totals, incomplete: batch.incomplete }, portion.fraction * share);
}

/**
 * Eat a share of a portion (1 = the whole remaining portion if it is untouched).
 * Creates the food log and decrements inventory in ONE transaction. Repeating the same
 * idempotency key returns the original log without eating again.
 */
export async function eatPortion(opts: { portionId: string; share?: number; date: string; meal: MealSlot; idempotencyKey: string }): Promise<FoodLog> {
  return db().transaction('rw', db().portions, db().batches, db().foodLogs, async () => {
    const dup = await db().foodLogs.where('idempotencyKey').equals(opts.idempotencyKey).first();
    if (dup) return dup;
    const p = await db().portions.get(opts.portionId);
    if (!p) throw new Error('Portion not found');
    if (p.status !== 'available' || p.remaining <= 1e-9) throw new Error('This portion has already been eaten or discarded');
    const share = opts.share ?? p.remaining;
    if (!(share > 0) || share > p.remaining + 1e-9) throw new Error(`Only ${Math.round(p.remaining * 100)} % of this portion is left`);
    const b = (await db().batches.get(p.batchId))!;
    const t = portionNutrients(b, p, share);
    const remaining = Math.max(0, p.remaining - share);
    const log: FoodLog = {
      id: uuidv7(),
      date: opts.date,
      meal: opts.meal,
      kind: 'portion',
      foodId: null,
      foodVersionId: null,
      portionId: p.id,
      batchId: b.id,
      portionShare: share,
      name: b.name,
      grams: p.grams !== null ? p.grams * share : null,
      quantityText: share === 1 ? '1 portion' : `${Math.round(share * 100)} % of a portion`,
      nutrients: t.values,
      incomplete: t.incomplete,
      idempotencyKey: opts.idempotencyKey,
      edited: false,
      ...stamp(),
    };
    await db().foodLogs.add(log);
    await db().portions.update(p.id, { remaining, status: remaining <= 1e-9 ? 'eaten' : 'available', updatedAt: Date.now() });
    return log;
  });
}

/** Deleting a log returns whatever it consumed to inventory. */
export async function deleteFoodLog(id: string): Promise<FoodLog | undefined> {
  return db().transaction('rw', db().portions, db().foodLogs, async () => {
    const log = await db().foodLogs.get(id);
    if (!log) return undefined;
    if (log.kind === 'portion' && log.portionId) {
      const p = await db().portions.get(log.portionId);
      if (p && p.status !== 'discarded') {
        const remaining = Math.min(1, p.remaining + (log.portionShare ?? 0));
        await db().portions.update(p.id, { remaining, status: 'available', updatedAt: Date.now() });
      }
    }
    await db().foodLogs.delete(id);
    return log;
  });
}

/** Undo a deletion: re-adds the log and re-consumes the portion. */
export async function restoreFoodLog(log: FoodLog) {
  await db().transaction('rw', db().portions, db().foodLogs, async () => {
    if (await db().foodLogs.get(log.id)) return;
    if (log.kind === 'portion' && log.portionId) {
      const p = await db().portions.get(log.portionId);
      if (!p || p.remaining + 1e-9 < (log.portionShare ?? 0)) throw new Error('Portion no longer has enough left to restore this log');
      const remaining = Math.max(0, p.remaining - (log.portionShare ?? 0));
      await db().portions.update(p.id, { remaining, status: remaining <= 1e-9 ? 'eaten' : 'available' });
    }
    await db().foodLogs.add(log);
  });
}

export async function discardPortion(portionId: string) {
  await db().portions.update(portionId, { status: 'discarded', updatedAt: Date.now() });
}

/** Record or correct the cooked weight. Only allowed before any portion of the batch is eaten. */
export async function setCookedWeight(batchId: string, cookedGrams: number) {
  if (!(cookedGrams > 0)) throw new Error('Cooked weight must be positive');
  await db().transaction('rw', db().batches, db().portions, db().foodLogs, async () => {
    const eaten = await db().foodLogs.where('batchId').equals(batchId).count();
    if (eaten > 0) throw new Error('Portions of this batch were already logged; its weights can no longer change');
    await db().batches.update(batchId, { cookedGrams, updatedAt: Date.now() });
    const ps = await db().portions.where('batchId').equals(batchId).toArray();
    for (const p of ps) await db().portions.update(p.id, { grams: p.fraction * cookedGrams });
  });
}

export interface InventoryItem {
  batch: Batch;
  available: Portion[];
  perPortion: NutrientTotal;
}

export async function inventory(): Promise<InventoryItem[]> {
  const avail = await db().portions.where('status').equals('available').toArray();
  const byBatch = new Map<string, Portion[]>();
  for (const p of avail) byBatch.set(p.batchId, [...(byBatch.get(p.batchId) ?? []), p]);
  const out: InventoryItem[] = [];
  for (const [bid, ps] of byBatch) {
    const b = await db().batches.get(bid);
    if (!b) continue;
    // partially eaten portions first, so they are finished before new ones are opened
    ps.sort((a, b2) => a.remaining - b2.remaining || a.label.localeCompare(b2.label, undefined, { numeric: true }));
    out.push({ batch: b, available: ps, perPortion: portionNutrients(b, ps[ps.length - 1]!) });
  }
  return out.sort((a, b) => a.batch.cookedAt.localeCompare(b.batch.cookedAt));
}
