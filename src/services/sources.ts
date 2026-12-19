// External food data. Both APIs send CORS "*" (verified 2026-12-19), so the phone calls them directly.
// Only search terms and barcodes are sent; no personal data.
import { emptyNutrients, type FoodUnit, type Nutrients } from '../domain/nutrition';
import type { NewFood } from './food';

const OFF = 'https://world.openfoodfacts.org';
const OFF_UA = 'AthleticOS/0.1 (personal, non-commercial)';
const FDC = 'https://api.nal.usda.gov/fdc/v1';

export interface Candidate {
  key: string;
  food: NewFood;
  /** human description of the data quality */
  quality: string;
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Map an Open Food Facts product to per-100 g nutrients. Missing fields stay null. */
export function mapOffProduct(p: Record<string, unknown>): NewFood | null {
  const nm = (p.nutriments ?? {}) as Record<string, unknown>;
  const servingG = num(p.serving_quantity);
  const per = (key: string): number | null => {
    const v100 = num(nm[`${key}_100g`]);
    if (v100 !== null) return v100;
    const vs = num(nm[`${key}_serving`]);
    if (vs !== null && servingG) return (vs / servingG) * 100;
    return null;
  };
  const kcal = per('energy-kcal') ?? (per('energy-kj') !== null ? per('energy-kj')! / 4.184 : null) ?? (per('energy') !== null ? per('energy')! / 4.184 : null);
  const sodiumG = per('sodium') ?? (per('salt') !== null ? per('salt')! / 2.5 : null);
  const n: Nutrients = {
    ...emptyNutrients(null),
    kcal,
    protein: per('proteins'),
    carbs: per('carbohydrates'),
    fat: per('fat'),
    fiber: per('fiber'),
    sugar: per('sugars'),
    satFat: per('saturated-fat'),
    sodium: sodiumG === null ? null : sodiumG * 1000,
  };
  const name = String(p.product_name || p.generic_name || '').trim();
  if (!name) return null;
  const units: FoodUnit[] = [];
  if (servingG) units.push({ name: 'serving', grams: servingG });
  const pkg = num(p.product_quantity);
  if (pkg && String(p.product_quantity_unit ?? 'g') === 'g') units.push({ name: 'package', grams: pkg });
  return {
    name,
    brand: String(p.brands ?? '').split(',')[0]!.trim(),
    per100: n,
    units,
    densityGPerMl: null,
    source: 'off',
    sourceRef: String(p.code ?? ''),
    verified: false,
    price: null,
    defaultGrams: servingG ?? 100,
    barcode: p.code ? String(p.code) : null,
  };
}

const OFF_FIELDS = 'code,product_name,generic_name,brands,nutriments,serving_quantity,product_quantity,product_quantity_unit';

export async function offByBarcode(code: string, signal?: AbortSignal): Promise<NewFood | null> {
  if (!/^\d{6,14}$/.test(code)) throw new Error('Barcode must be 6–14 digits');
  const r = await fetch(`${OFF}/api/v2/product/${code}.json?fields=${OFF_FIELDS}`, { headers: { 'X-User-Agent': OFF_UA }, signal });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Open Food Facts returned ${r.status}`);
  const j = (await r.json()) as { status?: number; product?: Record<string, unknown> };
  if (j.status !== 1 || !j.product) return null;
  return mapOffProduct(j.product);
}

export async function offSearch(q: string, signal?: AbortSignal): Promise<Candidate[]> {
  const u = `${OFF}/cgi/search.pl?search_terms=${encodeURIComponent(q)}&search_simple=1&json=1&page_size=20&fields=${OFF_FIELDS}`;
  const r = await fetch(u, { headers: { 'X-User-Agent': OFF_UA }, signal });
  if (!r.ok) throw new Error(`Open Food Facts search returned ${r.status}`);
  const j = (await r.json()) as { products?: Array<Record<string, unknown>> };
  return (j.products ?? [])
    .map(mapOffProduct)
    .filter((f): f is NewFood => !!f)
    .map((f) => ({ key: `off:${f.sourceRef}`, food: f, quality: 'Crowdsourced label data — verify against the package' }));
}

// USDA nutrient numbers (SR Legacy / Foundation)
const FDC_NUM: Record<string, keyof Nutrients> = {
  '203': 'protein', '205': 'carbs', '204': 'fat', '291': 'fiber', '269': 'sugar', '606': 'satFat', '307': 'sodium',
};

export function mapFdcFood(f: Record<string, unknown>): NewFood {
  const n = emptyNutrients(null);
  let e208: number | null = null, e958: number | null = null, e957: number | null = null;
  for (const fnRaw of (f.foodNutrients ?? []) as Array<Record<string, unknown>>) {
    const numStr = String(fnRaw.nutrientNumber ?? (fnRaw.nutrient as Record<string, unknown> | undefined)?.number ?? '');
    const val = num(fnRaw.value ?? fnRaw.amount);
    const unit = String(fnRaw.unitName ?? (fnRaw.nutrient as Record<string, unknown> | undefined)?.unitName ?? '').toLowerCase();
    if (val === null) continue;
    if (numStr === '208' && unit === 'kcal') e208 = val;
    else if (numStr === '958') e958 = val;
    else if (numStr === '957') e957 = val;
    else if (FDC_NUM[numStr]) n[FDC_NUM[numStr]!] = val;
  }
  // Foundation foods often report Atwater energy (957/958) instead of 208.
  n.kcal = e208 ?? e958 ?? e957;
  const portions = ((f.foodPortions ?? f.foodMeasures ?? []) as Array<Record<string, unknown>>)
    .map((p) => ({ name: String(p.disseminationText ?? p.modifier ?? p.portionDescription ?? '').trim(), grams: num(p.gramWeight) ?? 0 }))
    .filter((p) => p.name && p.grams > 0 && p.name.toLowerCase() !== 'quantity not specified');
  return {
    name: String(f.description ?? 'USDA food'),
    brand: '',
    per100: n,
    units: portions.slice(0, 8),
    densityGPerMl: null,
    source: 'usda',
    sourceRef: String(f.fdcId ?? ''),
    verified: false,
    price: null,
    defaultGrams: 100,
  };
}

export async function fdcSearch(q: string, apiKey: string, signal?: AbortSignal): Promise<Candidate[]> {
  const u = `${FDC}/foods/search?query=${encodeURIComponent(q)}&dataType=${encodeURIComponent('Foundation,SR Legacy')}&pageSize=25&api_key=${encodeURIComponent(apiKey || 'DEMO_KEY')}`;
  const r = await fetch(u, { signal });
  if (r.status === 429 || r.status === 403) throw new Error('USDA rate limit reached. Add your free API key in Body → Data & settings.');
  if (!r.ok) throw new Error(`USDA search returned ${r.status}`);
  const j = (await r.json()) as { foods?: Array<Record<string, unknown>> };
  return (j.foods ?? []).map((f) => {
    const food = mapFdcFood(f);
    return { key: `usda:${food.sourceRef}`, food, quality: `USDA ${String(f.dataType ?? '')} — laboratory reference values` };
  });
}
