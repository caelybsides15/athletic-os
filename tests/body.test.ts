import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/schema';
import { addMeasurement, saveCheckIn } from '../src/services/body';
import { freshDb } from './helpers';

beforeEach(() => { freshDb(); });

describe('check-in', () => {
  it('concurrent saves of different items all persist (rapid taps)', async () => {
    await Promise.all([
      saveCheckIn({ date: '2026-12-19', sleepHours: 7 }),
      saveCheckIn({ date: '2026-12-19', sleepQuality: 4 }),
      saveCheckIn({ date: '2026-12-19', energy: 4 }),
      saveCheckIn({ date: '2026-12-19', soreness: 2 }),
      saveCheckIn({ date: '2026-12-19', stress: 2 }),
    ]);
    expect(await db().checkins.get('2026-12-19')).toMatchObject({ sleepHours: 7, sleepQuality: 4, energy: 4, soreness: 2, stress: 2 });
  });
  it('labels sources: ratings reported, HR measured; missing stays null', async () => {
    const c = await saveCheckIn({ date: '2026-12-19', energy: 3, restingHr: 52 });
    expect(c.sources).toMatchObject({ energy: 'reported', restingHr: 'measured' });
    expect(c.hrvMs).toBeNull();
    expect(c.sleepHours).toBeNull();
  });
  it('rejects out-of-range values', async () => {
    await expect(saveCheckIn({ date: '2026-12-19', energy: 7 })).rejects.toThrow();
    await expect(saveCheckIn({ date: '2026-12-19', sleepHours: 30 })).rejects.toThrow();
  });
  it('stores weight in kg exactly, keeps entered value', async () => {
    const m = await addMeasurement({ date: '2026-12-19', kind: 'weight', enteredValue: 139.2, enteredUnit: 'lb' });
    expect(m.value).toBeCloseTo(63.1400579, 6);
    expect(m).toMatchObject({ enteredValue: 139.2, enteredUnit: 'lb', source: 'measured' });
    await expect(addMeasurement({ date: '2026-12-19', kind: 'weight', enteredValue: 1392, enteredUnit: 'lb' })).rejects.toThrow();
  });
});
