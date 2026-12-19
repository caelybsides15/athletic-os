// Canonical units: mass in grams, load in kilograms, energy in kcal, volume in ml.
// Conversion factors are the exact international definitions.

export const KG_PER_LB = 0.45359237;
export const G_PER_OZ = 28.349523125;
export const G_PER_LB = KG_PER_LB * 1000;

export type LoadUnit = 'kg' | 'lb';
export type MassUnit = 'g' | 'kg' | 'oz' | 'lb';
export type VolumeUnit = 'ml' | 'l' | 'tsp' | 'tbsp' | 'cup' | 'floz';

// US customary volumes (cup = 236.5882365 ml exactly by definition of the US gallon).
const ML_PER: Record<VolumeUnit, number> = {
  ml: 1,
  l: 1000,
  tsp: 4.92892159375,
  tbsp: 14.78676478125,
  cup: 236.5882365,
  floz: 29.5735295625,
};

const G_PER: Record<MassUnit, number> = { g: 1, kg: 1000, oz: G_PER_OZ, lb: G_PER_LB };

export function isMassUnit(u: string): u is MassUnit {
  return u in G_PER;
}
export function isVolumeUnit(u: string): u is VolumeUnit {
  return u in ML_PER;
}

export function massToGrams(value: number, unit: MassUnit): number {
  return value * G_PER[unit];
}
export function gramsTo(grams: number, unit: MassUnit): number {
  return grams / G_PER[unit];
}
export function volumeToMl(value: number, unit: VolumeUnit): number {
  return value * ML_PER[unit];
}

export function loadToKg(value: number, unit: LoadUnit): number {
  return unit === 'kg' ? value : value * KG_PER_LB;
}
export function kgTo(kg: number, unit: LoadUnit): number {
  return unit === 'kg' ? kg : kg / KG_PER_LB;
}

/** Round for display only. Never store rounded values. */
export function round(n: number, digits = 1): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

export function fmtLoad(kg: number | null, unit: LoadUnit, digits = 1): string {
  if (kg === null || !Number.isFinite(kg)) return '?';
  return `${round(kgTo(kg, unit), digits)} ${unit}`;
}

/** Parse "1 1/2", "1.5", "½", "3/4" into a number. Returns null if unparseable. */
export function parseQuantity(s: string): number | null {
  const vulgar: Record<string, number> = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 0.125 };
  let t = s.trim();
  let extra = 0;
  for (const [k, v] of Object.entries(vulgar)) {
    if (t.endsWith(k)) {
      extra = v;
      t = t.slice(0, -k.length).trim();
      break;
    }
  }
  if (t === '') return extra > 0 ? extra : null;
  const mixed = t.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]) + extra;
  const frac = t.match(/^(\d+)\/(\d+)$/);
  if (frac) return Number(frac[1]) / Number(frac[2]) + extra;
  const range = t.match(/^(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)$/);
  if (range) return (Number(range[1]) + Number(range[2])) / 2 + extra; // midpoint of "2-3"
  const n = Number(t.replace(',', '.'));
  return Number.isFinite(n) ? n + extra : null;
}

export function todayISO(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const dt = new Date(y, m - 1, d + n);
  return todayISO(dt);
}

export function daysBetween(a: string, b: string): number {
  const [y1, m1, d1] = a.split('-').map(Number) as [number, number, number];
  const [y2, m2, d2] = b.split('-').map(Number) as [number, number, number];
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
}

/** Monday of the ISO week containing the date. */
export function weekStart(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const dt = new Date(y, m - 1, d);
  const dow = (dt.getDay() + 6) % 7; // Mon=0
  return addDays(iso, -dow);
}
