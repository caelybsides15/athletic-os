// Nutrition arithmetic. Invariant: null means UNKNOWN, 0 means a KNOWN zero.
// Aggregates carry the list of nutrients that are incomplete (at least one contributor unknown);
// the value shown for an incomplete nutrient is the sum of the known parts, i.e. a lower bound.

import { isMassUnit, isVolumeUnit, massToGrams, volumeToMl, type MassUnit, type VolumeUnit } from './units';

export const NUTRIENT_KEYS = ['kcal', 'protein', 'carbs', 'fat', 'fiber', 'sugar', 'satFat', 'sodium'] as const;
export type NutrientKey = (typeof NUTRIENT_KEYS)[number];
export const MACROS: NutrientKey[] = ['kcal', 'protein', 'carbs', 'fat'];

export const NUTRIENT_LABEL: Record<NutrientKey, string> = {
  kcal: 'Energy',
  protein: 'Protein',
  carbs: 'Carbs',
  fat: 'Fat',
  fiber: 'Fiber',
  sugar: 'Sugar',
  satFat: 'Sat. fat',
  sodium: 'Sodium',
};
export const NUTRIENT_UNIT: Record<NutrientKey, string> = {
  kcal: 'kcal',
  protein: 'g',
  carbs: 'g',
  fat: 'g',
  fiber: 'g',
  sugar: 'g',
  satFat: 'g',
  sodium: 'mg',
};

export type Nutrients = Record<NutrientKey, number | null>;

/** A sum of nutrients where some contributors may be unknown. */
export interface NutrientTotal {
  /** Sum of known contributions; null only if no contributor knew the value. */
  values: Nutrients;
  /** Nutrients where at least one contributor was unknown (values[k] is then a lower bound). */
  incomplete: NutrientKey[];
}

export function emptyNutrients(fill: number | null = null): Nutrients {
  return Object.fromEntries(NUTRIENT_KEYS.map((k) => [k, fill])) as Nutrients;
}

export function zeroTotal(): NutrientTotal {
  return { values: emptyNutrients(0), incomplete: [] };
}

/** Nutrients contained in `grams` of a food whose values are per 100 g. */
export function scalePer100(per100: Nutrients, grams: number): Nutrients {
  const out = emptyNutrients();
  for (const k of NUTRIENT_KEYS) {
    const v = per100[k];
    out[k] = v === null ? null : (v * grams) / 100;
  }
  return out;
}

export function scaleTotal(t: NutrientTotal, factor: number): NutrientTotal {
  const values = emptyNutrients();
  for (const k of NUTRIENT_KEYS) {
    const v = t.values[k];
    values[k] = v === null ? null : v * factor;
  }
  return { values, incomplete: [...t.incomplete] };
}

/** Sum nutrient sets. An unknown in any part marks that nutrient incomplete. */
export function sumNutrients(parts: Array<Nutrients | NutrientTotal>): NutrientTotal {
  const values = emptyNutrients(null);
  const incomplete = new Set<NutrientKey>();
  for (const p of parts) {
    const isTotal = 'values' in p;
    const vals = isTotal ? (p as NutrientTotal).values : (p as Nutrients);
    if (isTotal) for (const k of (p as NutrientTotal).incomplete) incomplete.add(k);
    for (const k of NUTRIENT_KEYS) {
      const v = vals[k];
      if (v === null) incomplete.add(k);
      else values[k] = (values[k] ?? 0) + v;
    }
  }
  if (parts.length === 0) for (const k of NUTRIENT_KEYS) values[k] = 0;
  return { values, incomplete: NUTRIENT_KEYS.filter((k) => incomplete.has(k)) };
}

export function toTotal(n: Nutrients): NutrientTotal {
  return sumNutrients([n]);
}

/** Energy implied by macros (Atwater 4/4/9). Used only as a plausibility check, never as data. */
export function atwaterKcal(n: Nutrients): number | null {
  if (n.protein === null || n.carbs === null || n.fat === null) return null;
  return n.protein * 4 + n.carbs * 4 + n.fat * 9;
}

/** Flags label/crowdsourced data whose kcal disagrees with macros by >20 % (and >30 kcal/100 g). */
export function plausibilityWarning(per100: Nutrients): string | null {
  const a = atwaterKcal(per100);
  if (a === null || per100.kcal === null) return null;
  const diff = Math.abs(a - per100.kcal);
  if (diff > 30 && diff > 0.2 * Math.max(a, per100.kcal)) {
    return `Energy (${Math.round(per100.kcal)} kcal) does not match macros (~${Math.round(a)} kcal) per 100 g`;
  }
  const massSum = (per100.protein ?? 0) + (per100.carbs ?? 0) + (per100.fat ?? 0);
  if (massSum > 105) return 'Protein + carbs + fat exceed 100 g per 100 g';
  return null;
}

// ---------- Food quantity resolution ----------

export interface FoodUnit {
  /** e.g. "large egg", "slice", "cup", "package" */
  name: string;
  grams: number;
}

export interface QuantityInput {
  amount: number;
  /** mass unit, volume unit, or the name of a FoodUnit */
  unit: string;
}

export type GramsResult = { ok: true; grams: number } | { ok: false; reason: string };

/**
 * Convert a quantity into grams for a specific food.
 * Mass units convert exactly. Volume units need either a food unit of that name or a density.
 * Named units ("slice") need a matching food unit. Nothing is guessed.
 */
export function quantityToGrams(q: QuantityInput, units: FoodUnit[], densityGPerMl?: number | null): GramsResult {
  if (!(q.amount >= 0) || !Number.isFinite(q.amount)) return { ok: false, reason: 'Invalid amount' };
  const u = q.unit.trim();
  if (isMassUnit(u)) return { ok: true, grams: massToGrams(q.amount, u as MassUnit) };
  const named = units.find((x) => x.name.toLowerCase() === u.toLowerCase());
  if (named) return { ok: true, grams: q.amount * named.grams };
  if (isVolumeUnit(u)) {
    if (densityGPerMl && densityGPerMl > 0) return { ok: true, grams: volumeToMl(q.amount, u as VolumeUnit) * densityGPerMl };
    return { ok: false, reason: `No gram weight known for "${u}" of this food` };
  }
  return { ok: false, reason: `Unknown unit "${u}" for this food` };
}

// ---------- Batch cooking ----------

export interface BatchIngredientLine {
  grams: number;
  per100: Nutrients;
  /** price for this line in cents, if known */
  costCents?: number | null;
}

export function batchTotals(lines: BatchIngredientLine[]): NutrientTotal {
  return sumNutrients(lines.map((l) => scalePer100(l.per100, l.grams)));
}

export function rawMass(lines: BatchIngredientLine[]): number {
  return lines.reduce((s, l) => s + l.grams, 0);
}

/**
 * Fraction of a batch represented by a portion.
 * - With a cooked weight: portionGrams / cookedGrams. Water lost in cooking changes density only;
 *   total energy is still the sum of raw ingredients.
 * - Without a cooked weight: the portion must be expressed as a fraction directly.
 */
export function portionFraction(opts: { portionGrams?: number | null; cookedGrams?: number | null; fraction?: number | null }): number {
  if (opts.fraction != null) {
    if (!(opts.fraction > 0 && opts.fraction <= 1)) throw new Error('Portion fraction must be in (0, 1]');
    return opts.fraction;
  }
  if (opts.portionGrams != null && opts.cookedGrams != null) {
    if (!(opts.cookedGrams > 0)) throw new Error('Cooked weight must be positive');
    if (!(opts.portionGrams > 0)) throw new Error('Portion weight must be positive');
    if (opts.portionGrams > opts.cookedGrams + 1e-9) throw new Error('Portion is heavier than the whole batch');
    return opts.portionGrams / opts.cookedGrams;
  }
  throw new Error('A portion needs either a fraction, or a weight together with the cooked batch weight');
}

/** Split a batch into n equal fractions that sum exactly to 1. */
export function equalFractions(n: number): number[] {
  if (!Number.isInteger(n) || n < 1 || n > 100) throw new Error('Portion count must be an integer 1–100');
  const out = Array.from({ length: n }, () => 1 / n);
  out[n - 1] = 1 - (1 / n) * (n - 1); // absorb float drift
  return out;
}

/** Fractions from unequal portion weights; any un-portioned remainder is returned separately. */
export function fractionsFromWeights(weights: number[], cookedGrams: number): { fractions: number[]; remainderFraction: number } {
  if (!(cookedGrams > 0)) throw new Error('Cooked weight must be positive');
  const total = weights.reduce((s, w) => s + w, 0);
  if (weights.some((w) => !(w > 0))) throw new Error('Each portion weight must be positive');
  if (total > cookedGrams * 1.0001) throw new Error(`Portions (${Math.round(total)} g) exceed cooked weight (${Math.round(cookedGrams)} g)`);
  const fractions = weights.map((w) => w / cookedGrams);
  return { fractions, remainderFraction: Math.max(0, 1 - total / cookedGrams) };
}

// ---------- Ingredient text parsing (paste import) ----------

export interface ParsedIngredient {
  raw: string;
  amount: number | null;
  unit: string | null;
  name: string;
}

const UNIT_ALIASES: Record<string, string> = {
  g: 'g', gram: 'g', grams: 'g', gr: 'g',
  kg: 'kg', kilogram: 'kg', kilograms: 'kg',
  oz: 'oz', ounce: 'oz', ounces: 'oz',
  lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb',
  ml: 'ml', milliliter: 'ml', milliliters: 'ml', l: 'l', liter: 'l', liters: 'l',
  tsp: 'tsp', teaspoon: 'tsp', teaspoons: 'tsp',
  tbsp: 'tbsp', tablespoon: 'tbsp', tablespoons: 'tbsp', tbs: 'tbsp',
  cup: 'cup', cups: 'cup', c: 'cup',
  'fl oz': 'floz', floz: 'floz',
};

export function parseIngredientLine(line: string, parseQty: (s: string) => number | null): ParsedIngredient {
  const raw = line.trim().replace(/^[-*•]\s*/, '');
  const m = raw.match(/^((?:\d+\s+)?\d+(?:[./]\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?\s*[½¼¾⅓⅔⅛]?|[½¼¾⅓⅔⅛])\s*(.*)$/);
  if (!m) return { raw, amount: null, unit: null, name: raw };
  const amount = parseQty(m[1]!);
  let rest = m[2]!.trim();
  let unit: string | null = null;
  const fl = rest.match(/^fl\.?\s*oz\.?\b\s*/i);
  if (fl) {
    unit = 'floz';
    rest = rest.slice(fl[0].length);
  } else {
    const w = rest.match(/^([a-zA-Z]+)\.?\b\s*/);
    if (w && UNIT_ALIASES[w[1]!.toLowerCase()]) {
      unit = UNIT_ALIASES[w[1]!.toLowerCase()]!;
      rest = rest.slice(w[0].length);
    }
  }
  rest = rest.replace(/^of\s+/i, '').trim();
  return { raw, amount, unit, name: rest || raw };
}
