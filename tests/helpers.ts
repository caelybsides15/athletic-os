import { AthleticDB, setDb } from '../src/db/schema';
import { emptyNutrients, type Nutrients } from '../src/domain/nutrition';
import { createFood } from '../src/services/food';

let i = 0;
export function freshDb() {
  const d = new AthleticDB(`test-${Date.now()}-${i++}`);
  setDb(d);
  return d;
}
export const n = (o: Partial<Nutrients>): Nutrients => ({ ...emptyNutrients(null), ...o });

export async function food(name: string, per100: Partial<Nutrients>, extra: Partial<Parameters<typeof createFood>[0]> = {}) {
  return (await createFood({ name, brand: '', per100: n(per100), units: [], densityGPerMl: null, source: 'custom', sourceRef: null, verified: true, price: null, defaultGrams: 100, ...extra })).food;
}
