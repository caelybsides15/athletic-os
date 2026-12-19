// Resistance-training calculations. All functions are pure and unit-safe (loads in kg).

import { loadToKg, type LoadUnit } from './units';

export type LoadType =
  | 'barbell' // load = total bar load
  | 'dumbbell' // load recorded PER HAND
  | 'machine' // machine / cable stack value (not comparable across machines)
  | 'bodyweight' // no external load
  | 'weighted_bodyweight' // bodyweight + added load (belt, vest)
  | 'assisted_bodyweight'; // bodyweight − assistance (band/machine counterweight)

export type Laterality = 'bilateral' | 'unilateral';
export type SetKind = 'warmup' | 'working' | 'drop' | 'failure';

export interface SetInput {
  loadValue: number | null; // as entered
  loadUnit: LoadUnit;
  reps: number | null;
  rir: number | null;
  kind: SetKind;
  /** for unilateral exercises: which side, if logged per side */
  side?: 'L' | 'R' | null;
  /** bodyweight snapshot (kg) at log time; required for bodyweight load types */
  bodyweightKg?: number | null;
}

export interface LoadContext {
  loadType: LoadType;
  laterality: Laterality;
}

/**
 * The resistance the working limb(s) moved, in kg.
 * - dumbbell: the per-hand load (what one arm/side moved); comparable set to set.
 * - bodyweight variants: need a bodyweight; returns null if unknown rather than guessing.
 */
export function effectiveLoadKg(set: SetInput, ctx: LoadContext): number | null {
  const ext = set.loadValue === null ? null : loadToKg(set.loadValue, set.loadUnit);
  switch (ctx.loadType) {
    case 'barbell':
    case 'machine':
    case 'dumbbell':
      return ext;
    case 'bodyweight':
      return set.bodyweightKg ?? null;
    case 'weighted_bodyweight':
      if (set.bodyweightKg == null) return null;
      return set.bodyweightKg + (ext ?? 0);
    case 'assisted_bodyweight':
      if (set.bodyweightKg == null) return null;
      return Math.max(0, set.bodyweightKg - (ext ?? 0));
  }
}

/**
 * Volume load (kg × reps) counted for the whole body: dumbbells and bilateral
 * dumbbell lifts count both hands. Bodyweight-based volume uses effective load.
 * Only meaningful when compared within the same exercise.
 */
export function volumeLoadKg(set: SetInput, ctx: LoadContext, dumbbellBothHands = true): number | null {
  const l = effectiveLoadKg(set, ctx);
  if (l === null || set.reps === null) return null;
  const hands = ctx.loadType === 'dumbbell' && ctx.laterality === 'bilateral' && dumbbellBothHands ? 2 : 1;
  return l * set.reps * hands;
}

export const E1RM_MAX_REPS = 10;

/**
 * Estimated 1RM (Epley), counting reps in reserve as repetitions the set could have done.
 * Returns null when reps-to-failure exceed 10 (estimates degrade badly), or inputs are missing.
 * This is an ESTIMATE (typical error ±5–10 %), meaningful only within one exercise.
 */
export function e1rmKg(loadKg: number | null, reps: number | null, rir: number | null): number | null {
  if (loadKg === null || reps === null || !(loadKg > 0) || !(reps >= 1)) return null;
  const toFailure = reps + (rir !== null && rir > 0 ? rir : 0);
  if (toFailure > E1RM_MAX_REPS) return null;
  if (toFailure === 1) return loadKg;
  return loadKg * (1 + toFailure / 30);
}

export function setE1rm(set: SetInput, ctx: LoadContext): number | null {
  if (set.kind === 'warmup') return null;
  if (ctx.loadType === 'machine') return null; // stack numbers are not true loads
  return e1rmKg(effectiveLoadKg(set, ctx), set.reps, set.rir);
}

/** A "hard set" for weekly volume: a non-warm-up set taken within 4 reps of failure (or RIR unrecorded). */
export function isHardSet(set: SetInput): boolean {
  if (set.kind === 'warmup') return false;
  if (set.reps === null || set.reps < 1) return false;
  return set.rir === null || set.rir <= 4;
}

// ---------- Progression (double progression; suggestions only) ----------

export interface Prescription {
  repMin: number;
  repMax: number;
  targetRir: number | null;
  /** smallest practical increment, kg (per hand for dumbbells) */
  incrementKg: number;
}

export interface PastExposure {
  date: string;
  sets: SetInput[]; // working sets only are considered
}

export type ProgressionSuggestion =
  | { kind: 'increase'; fromKg: number; toKg: number; reason: string }
  | { kind: 'add_reps'; atKg: number | null; reason: string }
  | { kind: 'hold_or_reduce'; atKg: number | null; reason: string }
  | { kind: 'insufficient_data'; reason: string };

function working(sets: SetInput[]): SetInput[] {
  return sets.filter((s) => s.kind === 'working' && s.reps !== null && s.loadValue !== null);
}

/**
 * Double progression:
 * - If in each of the last 2 exposures every working set reached the top of the rep range
 *   at the same (or higher) load without exceeding the planned effort, suggest the smallest increment.
 * - If in each of the last 2 exposures working sets fell below the rep range at RIR ≤ 1, suggest holding/reducing.
 * - Otherwise: keep the load, add reps.
 * Never auto-applied. Requires 2 exposures to avoid reacting to one good or bad day.
 */
export function suggestProgression(history: PastExposure[], rx: Prescription, ctx: LoadContext): ProgressionSuggestion {
  const recent = history.filter((h) => working(h.sets).length > 0).slice(-2);
  if (recent.length < 2) return { kind: 'insufficient_data', reason: 'Needs 2 sessions with working sets of this exercise' };
  if (ctx.loadType === 'bodyweight') {
    return { kind: 'add_reps', atKg: null, reason: 'Bodyweight exercise: progress reps, then move to a harder variation or add load' };
  }
  const loadOf = (s: SetInput) => loadToKg(s.loadValue!, s.loadUnit);
  // For assisted exercises more assistance = easier, so the easiest set is the one with the MOST
  // assistance and "same or harder" means assistance did not go up.
  const assisted = ctx.loadType === 'assisted_bodyweight';
  const easiest = recent.map((h) => {
    const loads = working(h.sets).map(loadOf);
    return assisted ? Math.max(...loads) : Math.min(...loads);
  });
  const latestLoad = easiest[1]!;
  const topReached = recent.every((h) =>
    working(h.sets).every(
      (s) => s.reps! >= rx.repMax && (rx.targetRir === null || s.rir === null || s.rir >= rx.targetRir),
    ),
  );
  const sameOrHarder = assisted ? easiest[1]! <= easiest[0]! + 1e-9 : easiest[1]! >= easiest[0]! - 1e-9;
  if (topReached && sameOrHarder) {
    const to = assisted ? Math.max(0, latestLoad - rx.incrementKg) : latestLoad + rx.incrementKg;
    return {
      kind: 'increase',
      fromKg: latestLoad,
      toKg: to,
      reason: `All working sets reached ${rx.repMax} reps${rx.targetRir !== null ? ` at ≥${rx.targetRir} RIR` : ''} in the last 2 sessions (${recent.map((r) => r.date).join(', ')})`,
    };
  }
  const struggled = recent.every((h) => {
    const w = working(h.sets);
    return w.some((s) => s.reps! < rx.repMin) && w.every((s) => s.rir === null || s.rir <= 1);
  });
  if (struggled) {
    return {
      kind: 'hold_or_reduce',
      atKg: latestLoad,
      reason: `Sets fell below ${rx.repMin} reps near failure in each of the last 2 sessions — consider holding or reducing the load ~5–10 %, and check sleep/food/recovery`,
    };
  }
  return { kind: 'add_reps', atKg: latestLoad, reason: `Keep the load and add reps until every set reaches ${rx.repMax}` };
}

// ---------- Personal records ----------

export interface PR {
  kind: 'e1rm' | 'load_at_reps';
  reps?: number;
  valueKg: number;
  date: string;
}

export function bestE1rm(points: Array<{ date: string; set: SetInput }>, ctx: LoadContext): PR | null {
  let best: PR | null = null;
  for (const p of points) {
    const v = setE1rm(p.set, ctx);
    if (v !== null && (best === null || v > best.valueKg)) best = { kind: 'e1rm', valueKg: v, date: p.date };
  }
  return best;
}

/** Heaviest load lifted for at least N reps, for N in 1..12. */
export function repMaxTable(points: Array<{ date: string; set: SetInput }>, ctx: LoadContext): Map<number, PR> {
  const out = new Map<number, PR>();
  for (const p of points) {
    if (p.set.kind === 'warmup' || p.set.reps === null) continue;
    const l = effectiveLoadKg(p.set, ctx);
    if (l === null) continue;
    for (let n = 1; n <= Math.min(12, p.set.reps); n++) {
      const cur = out.get(n);
      if (!cur || l > cur.valueKg) out.set(n, { kind: 'load_at_reps', reps: n, valueKg: l, date: p.date });
    }
  }
  return out;
}

// ---------- Weekly hard sets per muscle ----------

export function hardSetsByMuscle(
  sets: Array<{ set: SetInput; primary: string[]; secondary: string[] }>,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const { set, primary, secondary } of sets) {
    if (!isHardSet(set)) continue;
    for (const m of primary) out.set(m, (out.get(m) ?? 0) + 1);
    for (const m of secondary) if (!primary.includes(m)) out.set(m, (out.get(m) ?? 0) + 0.5);
  }
  return out;
}
