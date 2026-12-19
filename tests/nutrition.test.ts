// Reference values below were calculated by hand (shown in comments), independently of the code.
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
  batchTotals, emptyNutrients, equalFractions, fractionsFromWeights, NUTRIENT_KEYS, parseIngredientLine,
  plausibilityWarning, portionFraction, quantityToGrams, rawMass, scalePer100, scaleTotal, sumNutrients, type Nutrients,
} from '../src/domain/nutrition';
import { massToGrams, parseQuantity } from '../src/domain/units';

const n = (o: Partial<Nutrients>): Nutrients => ({ ...emptyNutrients(null), ...o });
const chicken = n({ kcal: 120, protein: 22.5, carbs: 0, fat: 2.62, fiber: 0, sugar: 0, satFat: 0.56, sodium: 45 });
const rice = n({ kcal: 365, protein: 7.13, carbs: 79.95, fat: 0.66, fiber: 1.3, sugar: null, satFat: 0.18, sodium: 5 });
const oil = n({ kcal: 884, protein: 0, carbs: 0, fat: 100, fiber: 0, sugar: 0, satFat: 14, sodium: 0 });

describe('per-100 g conversion', () => {
  it('1.5 lb of chicken', () => {
    const g = massToGrams(1.5, 'lb'); // 1.5 × 453.59237 = 680.388555 g
    expect(g).toBeCloseTo(680.388555, 6);
    const r = scalePer100(chicken, g);
    expect(r.kcal).toBeCloseTo(816.466266, 4); // 120 × 6.80388555
    expect(r.protein).toBeCloseTo(153.087425, 4); // 22.5 × 6.80388555
  });
  it('8 oz = 226.796 g', () => expect(massToGrams(8, 'oz')).toBeCloseTo(226.796185, 5));
  it('unknown stays unknown, known zero stays zero', () => {
    const r = scalePer100(rice, 200);
    expect(r.sugar).toBeNull();
    expect(scalePer100(chicken, 200).carbs).toBe(0);
  });
});

describe('serving conversions', () => {
  const units = [{ name: 'large egg', grams: 50 }, { name: 'cup', grams: 158 }];
  it('named unit', () => expect(quantityToGrams({ amount: 3, unit: 'large egg' }, units)).toEqual({ ok: true, grams: 150 }));
  it('food-specific cup wins over density', () => expect(quantityToGrams({ amount: 0.5, unit: 'cup' }, units, 1)).toEqual({ ok: true, grams: 79 }));
  it('volume with density: 240 ml milk at 1.03 g/ml = 247.2 g', () => {
    const r = quantityToGrams({ amount: 240, unit: 'ml' }, [], 1.03);
    expect(r.ok && r.grams).toBeCloseTo(247.2, 6);
  });
  it('volume without any gram weight is refused, not guessed', () => expect(quantityToGrams({ amount: 1, unit: 'tbsp' }, []).ok).toBe(false));
});

describe('mixed-ingredient batch (teriyaki-style chicken & rice)', () => {
  // chicken 1000 g: 1200 kcal, 225 P, 0 C, 26.2 F, sugar 0
  // rice 500 g:     1825 kcal, 35.65 P, 399.75 C, 3.3 F, sugar UNKNOWN
  // oil 30 g:       265.2 kcal, 0 P, 0 C, 30 F, sugar 0
  const lines = [{ grams: 1000, per100: chicken }, { grams: 500, per100: rice }, { grams: 30, per100: oil }];
  const t = batchTotals(lines);
  it('totals', () => {
    expect(t.values.kcal).toBeCloseTo(3290.2, 6);
    expect(t.values.protein).toBeCloseTo(260.65, 6);
    expect(t.values.carbs).toBeCloseTo(399.75, 6);
    expect(t.values.fat).toBeCloseTo(59.5, 6);
    expect(rawMass(lines)).toBe(1530);
  });
  it('unknown sugar marks the total incomplete (lower bound shown)', () => {
    expect(t.incomplete).toEqual(['sugar']);
    expect(t.values.sugar).toBe(0);
  });
  it('cooked weight (2400 g, rice absorbed water): 480 g portion = 1/5 of batch', () => {
    const f = portionFraction({ portionGrams: 480, cookedGrams: 2400 });
    expect(f).toBeCloseTo(0.2, 12);
    const p = scaleTotal(t, f);
    expect(p.values.kcal).toBeCloseTo(658.04, 6);
    expect(p.values.protein).toBeCloseTo(52.13, 6);
    expect(p.values.fat).toBeCloseTo(11.9, 6);
  });
  it('partial portion: half of that portion = 329.02 kcal', () => {
    expect(scaleTotal(t, 0.2 * 0.5).values.kcal).toBeCloseTo(329.02, 6);
  });
});

describe('raw vs cooked: water loss is not calorie loss', () => {
  it('1000 g raw chicken cooks to 750 g; a 150 g cooked portion holds 240 kcal, not 180', () => {
    const t = batchTotals([{ grams: 1000, per100: chicken }]);
    const f = portionFraction({ portionGrams: 150, cookedGrams: 750 }); // 0.2
    expect(scaleTotal(t, f).values.kcal).toBeCloseTo(240, 9);
  });
  it('rejects a portion heavier than the batch', () => {
    expect(() => portionFraction({ portionGrams: 800, cookedGrams: 750 })).toThrow();
  });
});

describe('unequal portions', () => {
  it('weights 500/450/600 of 2400 g leave 850 g unportioned', () => {
    const r = fractionsFromWeights([500, 450, 600], 2400);
    expect(r.fractions[0]).toBeCloseTo(0.2083333333, 9);
    expect(r.fractions[1]).toBeCloseTo(0.1875, 12);
    expect(r.fractions[2]).toBeCloseTo(0.25, 12);
    expect(r.remainderFraction).toBeCloseTo(850 / 2400, 12);
  });
  it('rejects portions summing above the cooked weight', () => expect(() => fractionsFromWeights([1500, 1000], 2400)).toThrow());
});

describe('recipe scaling', () => {
  it('doubling a 5-serving recipe to 10 portions doubles every ingredient and total', () => {
    const lines = [{ grams: 1000, per100: chicken }, { grams: 500, per100: rice }];
    const base = batchTotals(lines);
    const doubled = batchTotals(lines.map((l) => ({ ...l, grams: l.grams * 2 })));
    expect(doubled.values.kcal).toBeCloseTo(base.values.kcal! * 2, 9);
    // per portion is unchanged: 5 → 10 portions
    expect(doubled.values.kcal! / 10).toBeCloseTo(base.values.kcal! / 5, 9);
  });
});

describe('property-based invariants', () => {
  const nutr = fc.record(Object.fromEntries(NUTRIENT_KEYS.map((k) => [k, fc.option(fc.double({ min: 0, max: 900, noNaN: true }), { nil: null })])) as Record<keyof Nutrients, fc.Arbitrary<number | null>>);
  it('scaling is linear in grams', () => {
    fc.assert(fc.property(nutr, fc.double({ min: 0, max: 5000, noNaN: true }), fc.double({ min: 0, max: 5000, noNaN: true }), (p, a, b) => {
      const s = sumNutrients([scalePer100(p, a), scalePer100(p, b)]);
      const d = scalePer100(p, a + b);
      for (const k of NUTRIENT_KEYS) {
        if (d[k] === null) expect(s.incomplete).toContain(k);
        else expect(s.values[k]).toBeCloseTo(d[k]!, 6);
      }
    }));
  });
  it('null never silently becomes a complete zero', () => {
    fc.assert(fc.property(fc.array(nutr, { minLength: 1, maxLength: 8 }), (parts) => {
      const t = sumNutrients(parts);
      for (const k of NUTRIENT_KEYS) if (parts.some((p) => p[k] === null)) expect(t.incomplete).toContain(k);
    }));
  });
  it('equal fractions always sum to exactly 1 and portions conserve the batch', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 100 }), (k) => {
      const f = equalFractions(k);
      expect(f.reduce((s, x) => s + x, 0)).toBeCloseTo(1, 12);
    }));
  });
  it('weighted portions + remainder = 1', () => {
    fc.assert(fc.property(fc.array(fc.double({ min: 1, max: 400, noNaN: true }), { minLength: 1, maxLength: 10 }), (ws) => {
      const cooked = ws.reduce((s, w) => s + w, 0) * 1.25;
      const r = fractionsFromWeights(ws, cooked);
      expect(r.fractions.reduce((s, x) => s + x, 0) + r.remainderFraction).toBeCloseTo(1, 9);
    }));
  });
});

describe('plausibility and parsing', () => {
  it('flags kcal inconsistent with macros', () => expect(plausibilityWarning(n({ kcal: 50, protein: 20, carbs: 20, fat: 10 }))).not.toBeNull());
  it('accepts consistent data', () => expect(plausibilityWarning(chicken)).toBeNull());
  it('parses ingredient lines', () => {
    expect(parseIngredientLine('2 lb chicken thighs', parseQuantity)).toMatchObject({ amount: 2, unit: 'lb', name: 'chicken thighs' });
    expect(parseIngredientLine('1 1/2 cups of white rice', parseQuantity)).toMatchObject({ amount: 1.5, unit: 'cup', name: 'white rice' });
    expect(parseIngredientLine('3 large eggs', parseQuantity)).toMatchObject({ amount: 3, unit: null, name: 'large eggs' });
    expect(parseIngredientLine('½ tsp salt', parseQuantity)).toMatchObject({ amount: 0.5, unit: 'tsp', name: 'salt' });
    expect(parseIngredientLine('Salt to taste', parseQuantity)).toMatchObject({ amount: null, name: 'Salt to taste' });
  });
});
