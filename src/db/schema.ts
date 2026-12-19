// Single source of truth: one IndexedDB database on the device.
// Every table has a string UUIDv7 primary key "id" (except settings/checkins keyed by natural key).
// Definitions that history depends on (foods, recipes) are versioned: edits add a new version row.
// Log rows store resolved values (grams, nutrients, load type) so later edits cannot rewrite history.

import Dexie, { type Table } from 'dexie';
import type { FoodUnit, NutrientKey, Nutrients } from '../domain/nutrition';
import type { Laterality, LoadType, SetKind } from '../domain/training';
import type { LoadUnit } from '../domain/units';

export const SCHEMA_VERSION = 1;

interface Stamp {
  createdAt: number;
  updatedAt: number;
}

export interface Setting {
  key: string;
  value: unknown;
}

// ---------- Training ----------

export interface Exercise extends Stamp {
  id: string;
  name: string;
  category: string; // e.g. Chest, Back, Legs
  primaryMuscles: string[];
  secondaryMuscles: string[];
  equipment: string[];
  loadType: LoadType;
  laterality: Laterality;
  /** parent exercise for variations (e.g. Paused Bench → Bench Press) */
  variationOf: string | null;
  source: 'wger' | 'custom';
  sourceRef: string | null; // wger uuid
  license: string | null;
  licenseAuthor: string | null;
  archived: boolean;
  notes: string;
}

export interface PlannedExercise {
  id: string;
  exerciseId: string;
  sets: number;
  repMin: number;
  repMax: number;
  targetRir: number | null;
  /** smallest increment in kg (per hand for dumbbells) */
  incrementKg: number;
}

export interface ProgramDay {
  id: string;
  name: string;
  exercises: PlannedExercise[];
}

export interface Program extends Stamp {
  id: string;
  name: string;
  days: ProgramDay[];
  active: boolean;
  /** index of the next day to train (rotates on session finish) */
  nextDayIndex: number;
}

export interface Session extends Stamp {
  id: string;
  date: string;
  startedAt: number;
  endedAt: number | null;
  programId: string | null;
  dayId: string | null;
  dayName: string;
  sessionRpe: number | null;
  durationMin: number | null;
  notes: string;
}

export interface SessionExercise extends Stamp {
  id: string;
  sessionId: string;
  exerciseId: string;
  order: number;
  plannedId: string | null;
  /** set when this exercise was substituted for a planned one */
  replacesExerciseId: string | null;
  repMin: number | null;
  repMax: number | null;
  targetRir: number | null;
  incrementKg: number | null;
  /** snapshot at log time so later edits to the exercise definition don't change history */
  loadType: LoadType;
  laterality: Laterality;
  exerciseName: string;
}

export interface SetLog extends Stamp {
  id: string;
  sessionId: string;
  sessionExerciseId: string;
  exerciseId: string;
  date: string;
  order: number;
  kind: SetKind;
  loadValue: number | null;
  loadUnit: LoadUnit;
  reps: number | null;
  rir: number | null;
  side: 'L' | 'R' | null;
  /** bodyweight snapshot (kg) at log time, from nearest weigh-in ≤ 7 days; null if none */
  bodyweightKg: number | null;
  done: boolean;
}

export type ActivityType = 'wrestling' | 'bjj' | 'run' | 'conditioning' | 'sport' | 'other';

export interface Activity extends Stamp {
  id: string;
  date: string;
  type: ActivityType;
  label: string;
  durationMin: number;
  rpe: number | null; // CR-10
  distanceM: number | null;
  rounds: number | null;
  notes: string;
}

// ---------- Food ----------

export type FoodSource = 'usda' | 'off' | 'custom' | 'label';

export interface Food extends Stamp {
  id: string;
  currentVersionId: string;
  name: string;
  brand: string;
  barcode: string | null;
  archived: boolean;
  /** use count for "frequent" ordering */
  uses: number;
  lastUsedAt: number | null;
}

export interface FoodVersion {
  id: string;
  foodId: string;
  createdAt: number;
  name: string;
  brand: string;
  /** nutrients per 100 g (null = unknown) */
  per100: Nutrients;
  units: FoodUnit[];
  densityGPerMl: number | null;
  source: FoodSource;
  sourceRef: string | null; // fdcId or barcode
  /** user has checked these numbers against a label or trusted source */
  verified: boolean;
  /** optional price: priceCents for packageGrams */
  price: { priceCents: number; packageGrams: number } | null;
  /** default amount shown when logging, grams */
  defaultGrams: number;
}

export interface RecipeIngredient {
  foodId: string;
  foodVersionId: string;
  grams: number;
  /** original text, e.g. "2 lb chicken thighs" */
  note: string;
}

export interface Recipe extends Stamp {
  id: string;
  name: string;
  tags: string[];
  currentVersionId: string;
  archived: boolean;
}

export interface RecipeVersion {
  id: string;
  recipeId: string;
  createdAt: number;
  name: string;
  servings: number;
  ingredients: RecipeIngredient[];
  steps: string;
  notes: string;
}

export interface MealPlanEntry extends Stamp {
  id: string;
  weekStart: string;
  recipeId: string;
  portions: number;
  batchId: string | null;
}

export interface GroceryCheck {
  id: string; // `${weekStart}|${foodId}`
  weekStart: string;
  foodId: string;
  checked: boolean;
  /** user override of the quantity to buy, grams */
  overrideGrams: number | null;
}

export interface BatchIngredient {
  foodId: string;
  foodVersionId: string;
  grams: number;
  name: string;
  /** recipe ingredient this replaced, if substituted */
  substitutedFoodId: string | null;
}

export interface Batch extends Stamp {
  id: string;
  recipeId: string;
  recipeVersionId: string;
  name: string;
  cookedAt: string;
  ingredients: BatchIngredient[];
  /** nutrient totals of the whole batch from raw ingredients; incomplete lists unknown nutrients */
  totals: Nutrients;
  incomplete: NutrientKey[];
  rawGrams: number;
  cookedGrams: number | null;
  costCents: number | null;
  planEntryId: string | null;
  notes: string;
}

export type PortionStatus = 'available' | 'eaten' | 'discarded';

export interface Portion extends Stamp {
  id: string;
  batchId: string;
  label: string;
  /** share of the whole batch */
  fraction: number;
  /** grams of cooked food, if the batch was weighed */
  grams: number | null;
  /** share of this portion not yet eaten or discarded (1 = untouched) */
  remaining: number;
  status: PortionStatus;
}

export type MealSlot = 'breakfast' | 'lunch' | 'dinner' | 'snack';

export interface FoodLog extends Stamp {
  id: string;
  date: string;
  meal: MealSlot;
  kind: 'food' | 'portion';
  foodId: string | null;
  foodVersionId: string | null;
  portionId: string | null;
  batchId: string | null;
  /** fraction of the portion eaten, for portion logs */
  portionShare: number | null;
  name: string;
  /** grams eaten (food logs; portion logs when the batch was weighed) */
  grams: number | null;
  /** how the user entered it, for display ("2 large egg") */
  quantityText: string;
  /** snapshot of nutrients consumed */
  nutrients: Nutrients;
  incomplete: NutrientKey[];
  /** prevents duplicate submissions */
  idempotencyKey: string;
  edited: boolean;
}

// ---------- Body & recovery ----------

export type ValueSource = 'reported' | 'measured' | 'imported';

export interface CheckIn extends Stamp {
  date: string;
  sleepHours: number | null;
  sleepQuality: number | null; // 1–5
  energy: number | null;
  soreness: number | null;
  stress: number | null;
  motivation: number | null;
  fatigue: number | null;
  restingHr: number | null;
  hrvMs: number | null;
  notes: string;
  /** source per field; subjective items are always 'reported' */
  sources: Record<string, ValueSource>;
}

export type MeasurementKind = 'weight' | 'waist' | 'chest' | 'arm' | 'thigh' | 'hips' | 'neck';

export interface Measurement extends Stamp {
  id: string;
  date: string;
  at: number;
  kind: MeasurementKind;
  /** SI: kg for weight, cm for circumferences */
  value: number;
  enteredValue: number;
  enteredUnit: string;
  source: ValueSource;
  notes: string;
}

export class AthleticDB extends Dexie {
  settings!: Table<Setting, string>;
  exercises!: Table<Exercise, string>;
  programs!: Table<Program, string>;
  sessions!: Table<Session, string>;
  sessionExercises!: Table<SessionExercise, string>;
  sets!: Table<SetLog, string>;
  activities!: Table<Activity, string>;
  foods!: Table<Food, string>;
  foodVersions!: Table<FoodVersion, string>;
  recipes!: Table<Recipe, string>;
  recipeVersions!: Table<RecipeVersion, string>;
  mealPlan!: Table<MealPlanEntry, string>;
  groceryChecks!: Table<GroceryCheck, string>;
  batches!: Table<Batch, string>;
  portions!: Table<Portion, string>;
  foodLogs!: Table<FoodLog, string>;
  checkins!: Table<CheckIn, string>;
  measurements!: Table<Measurement, string>;

  constructor(name = 'athletic-os') {
    super(name);
    this.version(SCHEMA_VERSION).stores({
      settings: 'key',
      exercises: 'id, name, category, sourceRef, variationOf',
      programs: 'id, active',
      sessions: 'id, date, startedAt, endedAt',
      sessionExercises: 'id, sessionId, exerciseId',
      sets: 'id, sessionId, sessionExerciseId, exerciseId, date',
      activities: 'id, date, type',
      foods: 'id, name, &barcode, lastUsedAt, uses',
      foodVersions: 'id, foodId',
      recipes: 'id, name',
      recipeVersions: 'id, recipeId',
      mealPlan: 'id, weekStart, recipeId, batchId',
      groceryChecks: 'id, weekStart',
      batches: 'id, recipeId, cookedAt',
      portions: 'id, batchId, status',
      foodLogs: 'id, date, portionId, batchId, foodId, &idempotencyKey',
      checkins: 'date',
      measurements: 'id, date, kind, [kind+date]',
    });
  }
}

export const TABLE_NAMES = [
  'settings', 'exercises', 'programs', 'sessions', 'sessionExercises', 'sets', 'activities', 'foods', 'foodVersions',
  'recipes', 'recipeVersions', 'mealPlan', 'groceryChecks', 'batches', 'portions', 'foodLogs', 'checkins', 'measurements',
] as const;
export type TableName = (typeof TABLE_NAMES)[number];

let _db: AthleticDB | null = null;
export function db(): AthleticDB {
  if (!_db) _db = new AthleticDB();
  return _db;
}
/** For tests: use an isolated database. */
export function setDb(d: AthleticDB) {
  _db = d;
}
