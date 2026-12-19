// End-to-end workflows through the service + persistence layers (IndexedDB via fake-indexeddb).
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/schema';
import { dayTotals, editFoodLog, logFood, updateFood } from '../src/services/food';
import {
  analyzeRecipe, cookBatch, createRecipe, deleteFoodLog, eatPortion, groceryList, inventory, restoreFoodLog, setCookedWeight,
  setPlanned, updateRecipe,
} from '../src/services/prep';
import { exportAll, restoreAll, validateBackup } from '../src/services/backup';
import { food, freshDb } from './helpers';

beforeEach(() => { freshDb(); });

async function setupRecipe() {
  const chicken = await food('Chicken breast, raw', { kcal: 120, protein: 22.5, carbs: 0, fat: 2.62, sugar: 0 }, { price: { priceCents: 999, packageGrams: 1360.77711 } }); // $9.99 / 3 lb
  const rice = await food('White rice, dry', { kcal: 365, protein: 7.13, carbs: 79.95, fat: 0.66, sugar: null }, { price: { priceCents: 450, packageGrams: 2267.96185 } }); // $4.50 / 5 lb
  const sauce = await food('Teriyaki sauce', { kcal: 89, protein: 5.9, carbs: 15.6, fat: 0.02, sugar: 14.2 }, { price: { priceCents: 350, packageGrams: 500 } });
  const recipe = await createRecipe({
    name: 'Teriyaki chicken & rice', servings: 5, tags: ['high-protein'], steps: '', notes: '',
    ingredients: [
      { foodId: chicken.id, grams: 1000, note: '' },
      { foodId: rice.id, grams: 500, note: '' },
      { foodId: sauce.id, grams: 150, note: '' },
    ],
  });
  return { chicken, rice, sauce, recipe };
}

describe('recipe → plan → grocery → batch → portion → log', () => {
  it('runs the full meal-prep workflow without double counting', async () => {
    const { chicken, rice, sauce, recipe } = await setupRecipe();

    // Recipe estimate. Totals by hand:
    // chicken 1000 g: 1200 kcal, 225 P | rice 500 g: 1825 kcal, 35.65 P | sauce 150 g: 133.5 kcal, 8.85 P
    // total 3158.5 kcal, 269.5 P → per serving (5): 631.7 kcal, 53.9 P
    const a = await analyzeRecipe(recipe.currentVersionId);
    expect(a.totals.values.kcal).toBeCloseTo(3158.5, 6);
    expect(a.perServing.values.protein).toBeCloseTo(53.9, 6);
    expect(a.totals.incomplete).toContain('sugar'); // rice sugar unknown
    expect(a.totals.incomplete).not.toContain('protein');
    // cost: 999×1000/1360.777 = 734.13 ; 450×500/2267.96 = 99.21 ; 350×150/500 = 105 → 938.34 ¢
    expect(a.costCents).toBeCloseTo(938.34, 1);

    // Plan 10 portions for the week → grocery list doubles the recipe.
    const week = '2026-12-21';
    const entry = await setPlanned(week, recipe.id, 10);
    const g = await groceryList(week);
    expect(g.lines.find((l) => l.foodId === chicken.id)!.grams).toBeCloseTo(2000, 9);
    expect(g.lines.find((l) => l.foodId === rice.id)!.grams).toBeCloseTo(1000, 9);
    expect(g.lines.find((l) => l.foodId === chicken.id)!.packages).toBe(2); // 2000 g of 1360 g packs

    // Cook: actuals differ (used 1950 g chicken), cooked weight 4200 g, 10 equal portions.
    const { batch, portions } = await cookBatch({
      recipeId: recipe.id, planEntryId: entry!.id, cookedAt: week, cookedGrams: 4200, portions: { mode: 'equal', count: 10 },
      ingredients: [{ foodId: chicken.id, grams: 1950 }, { foodId: rice.id, grams: 1000 }, { foodId: sauce.id, grams: 300 }],
    });
    // batch kcal = 1950×1.2 + 1000×3.65 + 300×0.89 = 2340 + 3650 + 267 = 6257
    expect(batch.totals.kcal).toBeCloseTo(6257, 6);
    expect(portions).toHaveLength(10);
    expect(portions[0]!.grams).toBeCloseTo(420, 9);
    // cooked plan entry no longer shows on the grocery list
    expect((await groceryList(week)).lines).toHaveLength(0);

    // Eat one portion: 625.7 kcal logged, inventory 9.
    const log = await eatPortion({ portionId: portions[0]!.id, date: '2026-12-22', meal: 'lunch', idempotencyKey: 'k1' });
    expect(log.nutrients.kcal).toBeCloseTo(625.7, 6);
    expect(log.grams).toBeCloseTo(420, 9);
    expect((await inventory())[0]!.available).toHaveLength(9);

    // Duplicate tap with the same key → no second log, no second decrement.
    await eatPortion({ portionId: portions[0]!.id, date: '2026-12-22', meal: 'lunch', idempotencyKey: 'k1' });
    expect(await db().foodLogs.count()).toBe(1);
    expect((await inventory())[0]!.available).toHaveLength(9);

    // Eating an already-eaten portion with a new key is refused.
    await expect(eatPortion({ portionId: portions[0]!.id, date: '2026-12-22', meal: 'dinner', idempotencyKey: 'k2' })).rejects.toThrow();

    // Half a portion: 312.85 kcal; the remainder stays in inventory as 50 %.
    await eatPortion({ portionId: portions[1]!.id, share: 0.5, date: '2026-12-22', meal: 'dinner', idempotencyKey: 'k3' });
    const day = await dayTotals('2026-12-22');
    expect(day.values.kcal).toBeCloseTo(625.7 + 312.85, 6);
    const inv = (await inventory())[0]!;
    expect(inv.available).toHaveLength(9);
    expect(inv.available[0]!.remaining).toBeCloseTo(0.5, 9); // partial portion offered first

    // Deleting the first log returns the portion; undo takes it again.
    const removed = await deleteFoodLog(log.id);
    expect((await inventory())[0]!.available).toHaveLength(10);
    await restoreFoodLog(removed!);
    expect((await inventory())[0]!.available).toHaveLength(9);
    expect((await dayTotals('2026-12-22')).values.kcal).toBeCloseTo(938.55, 6);

    // Cooked weight is frozen once portions have been logged.
    await expect(setCookedWeight(batch.id, 4000)).rejects.toThrow();
  });

  it('editing a recipe or a food afterwards preserves history', async () => {
    const { chicken, recipe } = await setupRecipe();
    const { portions } = await cookBatch({
      recipeId: recipe.id, cookedAt: '2026-12-21', cookedGrams: null, portions: { mode: 'equal', count: 5 },
      ingredients: [{ foodId: chicken.id, grams: 1000 }],
    });
    const before = await eatPortion({ portionId: portions[0]!.id, date: '2026-12-21', meal: 'lunch', idempotencyKey: 'a' });
    expect(before.nutrients.kcal).toBeCloseTo(240, 9); // 1200 / 5
    const plain = await logFood({ date: '2026-12-21', meal: 'snack', foodId: chicken.id, grams: 100, idempotencyKey: 'b' });

    // Change the recipe and correct the chicken's label.
    await updateRecipe(recipe.id, { name: 'Teriyaki v2', servings: 4, tags: [], steps: '', notes: '', ingredients: [{ foodId: chicken.id, grams: 500, note: '' }] });
    await updateFood(chicken.id, { name: 'Chicken breast, raw', brand: '', per100: { kcal: 165, protein: 31, carbs: 0, fat: 3.6, fiber: null, sugar: 0, satFat: null, sodium: null }, units: [], densityGPerMl: null, source: 'custom', sourceRef: null, verified: true, price: null, defaultGrams: 100 });

    const total = await dayTotals('2026-12-21');
    expect(total.values.kcal).toBeCloseTo(240 + 120, 9); // unchanged history
    // The remaining portions of the old batch still carry the original numbers.
    const inv = await inventory();
    expect(inv[0]!.perPortion.values.kcal).toBeCloseTo(240, 9);
    // Editing the old log's amount uses its original version...
    await editFoodLog(plain.id, { grams: 200 });
    expect((await db().foodLogs.get(plain.id))!.nutrients.kcal).toBeCloseTo(240, 9);
    // ...unless explicitly re-based on the corrected data.
    await editFoodLog(plain.id, { useCurrentVersion: true });
    expect((await db().foodLogs.get(plain.id))!.nutrients.kcal).toBeCloseTo(330, 9);
    expect((await db().foodLogs.get(plain.id))!.edited).toBe(true);
  });

  it('unequal portions by weight, with unknown nutrients carried through', async () => {
    const mystery = await food('Queso dip', { kcal: 270, protein: 6, carbs: 8, fat: null });
    const r = await createRecipe({ name: 'Queso bowl', servings: 2, tags: [], steps: '', notes: '', ingredients: [{ foodId: mystery.id, grams: 400, note: '' }] });
    const { portions } = await cookBatch({ recipeId: r.id, cookedAt: '2026-12-21', cookedGrams: 380, portions: { mode: 'weights', grams: [250, 100] }, ingredients: [{ foodId: mystery.id, grams: 400 }] });
    const log = await eatPortion({ portionId: portions[0]!.id, date: '2026-12-21', meal: 'dinner', idempotencyKey: 'q' });
    // 400 g → 1080 kcal; portion 250/380 of batch → 710.526 kcal
    expect(log.nutrients.kcal).toBeCloseTo(1080 * 250 / 380, 6);
    expect(log.incomplete).toContain('fat');
  });
});

describe('backup and restore', () => {
  it('round-trips all data and refuses corrupt files', async () => {
    await setupRecipe();
    await logFood({ date: '2026-12-21', meal: 'snack', foodId: (await db().foods.toArray())[0]!.id, grams: 50, idempotencyKey: 'x' });
    const b = await exportAll();
    const json = JSON.stringify(b);
    await db().foodLogs.clear();
    await db().foods.clear();
    await restoreAll(JSON.parse(json));
    const again = await exportAll();
    expect(JSON.stringify(again.tables)).toBe(JSON.stringify(b.tables));

    const truncated = JSON.parse(json);
    truncated.tables.foods.pop();
    expect(() => validateBackup(truncated)).toThrow(/incomplete/);
    expect(() => validateBackup({ app: 'other' })).toThrow();
    const future = { ...JSON.parse(json), schemaVersion: 99 };
    await expect(restoreAll(future)).rejects.toThrow(/newer/);
    // failed restore left data intact
    expect(await db().foods.count()).toBe(3);
  });
});

describe('rapid taps', () => {
  it('concurrent plan changes never duplicate a plan entry', async () => {
    const f = await food('Rice', { kcal: 365 });
    const r = await createRecipe({ name: 'R', servings: 2, tags: [], steps: '', notes: '', ingredients: [{ foodId: f.id, grams: 100, note: '' }] });
    await Promise.all([1, 2, 3, 4, 5].map((n) => setPlanned('2026-12-21', r.id, n)));
    const entries = await db().mealPlan.where('weekStart').equals('2026-12-21').toArray();
    expect(entries).toHaveLength(1);
  });
  it('five quick + taps plan five portions (found in browser testing: stale value gave 1)', async () => {
    const { adjustPlanned } = await import('../src/services/prep');
    const f = await food('Rice', { kcal: 365 });
    const r = await createRecipe({ name: 'R', servings: 2, tags: [], steps: '', notes: '', ingredients: [{ foodId: f.id, grams: 100, note: '' }] });
    await Promise.all([1, 2, 3, 4, 5].map(() => adjustPlanned('2026-12-21', r.id, 1)));
    const entries = await db().mealPlan.where('weekStart').equals('2026-12-21').toArray();
    expect(entries.map((e) => e.portions)).toEqual([5]);
    await adjustPlanned('2026-12-21', r.id, -9);
    expect(await db().mealPlan.where('weekStart').equals('2026-12-21').count()).toBe(0);
  });
});
