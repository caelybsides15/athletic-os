import { useCallback, useState } from 'react';
import { db, type Food, type FoodLog, type FoodVersion, type MealSlot } from '../../db/schema';
import { scalePer100, toTotal } from '../../domain/nutrition';
import { addDays, round, todayISO } from '../../domain/units';
import { editFoodLog, findByBarcode, logFood, logsForDate, totalsOf, type NewFood } from '../../services/food';
import { deleteFoodLog, eatPortion, inventory, restoreFoodLog } from '../../services/prep';
import { offByBarcode, type Candidate } from '../../services/sources';
import { FoodEditor, FoodSearch, QuantityPicker } from '../components/FoodForms';
import { Scanner } from '../components/Scanner';
import { MacroLine, newKey, NutrientTable, Sheet, TargetBar, useAction, useLive, useSettings, useToast } from '../kit';

export const MEALS: Array<[MealSlot, string]> = [['breakfast', 'Breakfast'], ['lunch', 'Lunch'], ['dinner', 'Dinner'], ['snack', 'Snacks']];
export function defaultMeal(d = new Date()): MealSlot {
  const h = d.getHours();
  return h < 10.5 ? 'breakfast' : h < 15 ? 'lunch' : h < 21 ? 'dinner' : 'snack';
}

export function EatScreen({ sub }: { sub: string }) {
  const [date, setDate] = useState(sub && /^\d{4}-\d{2}-\d{2}$/.test(sub) ? sub : todayISO());
  const settings = useSettings();
  const logs = useLive(() => logsForDate(date), [date]) ?? [];
  const totals = totalsOf(logs);
  const [adding, setAdding] = useState<MealSlot | null>(null);
  const [editing, setEditing] = useState<FoodLog | null>(null);
  const t = settings?.targets;
  const isToday = date === todayISO();

  return (
    <>
      <div className="row between">
        <button className="small" onClick={() => setDate(addDays(date, -1))} aria-label="Previous day">‹</button>
        <h1 style={{ margin: 0 }}>{isToday ? 'Today' : date}</h1>
        <button className="small" onClick={() => setDate(addDays(date, 1))} aria-label="Next day">›</button>
      </div>
      <div className="card" style={{ marginTop: 10 }}>
        {t && (
          <>
            <TargetBar label="Energy" value={totals.values.kcal} target={t.kcal} unit="kcal" color="var(--accent)" incomplete={totals.incomplete.includes('kcal')} />
            <TargetBar label="Protein" value={totals.values.protein} target={t.protein} unit="g" color="var(--p)" incomplete={totals.incomplete.includes('protein')} />
            <TargetBar label="Carbs" value={totals.values.carbs} target={t.carbs} unit="g" color="var(--c)" incomplete={totals.incomplete.includes('carbs')} />
            <TargetBar label="Fat" value={totals.values.fat} target={t.fat} unit="g" color="var(--f)" incomplete={totals.incomplete.includes('fat')} />
          </>
        )}
        {totals.incomplete.some((k) => ['kcal', 'protein', 'carbs', 'fat'].includes(k)) && <p className="tiny warn">≥ marks totals where at least one food has an unknown value.</p>}
      </div>
      <button className="primary block" onClick={() => setAdding(defaultMeal())}>+ Log food</button>
      {MEALS.map(([m, label]) => {
        const ml = logs.filter((l) => l.meal === m);
        return (
          <div key={m}>
            <h2 className="row between"><span>{label}</span><span className="small">{ml.length ? `${Math.round(totalsOf(ml).values.kcal ?? 0)} kcal` : ''}</span></h2>
            <div className="card list">
              {ml.map((l) => (
                <div key={l.id} className="item" role="button" onClick={() => setEditing(l)}>
                  <span className="grow"><b className="ellipsis">{l.name}</b><div className="small muted">{l.quantityText}{l.edited ? ' · edited' : ''} · <MacroLine t={{ values: l.nutrients, incomplete: l.incomplete }} /></div></span>
                </div>
              ))}
              <button className="small ghost" onClick={() => setAdding(m)}>+ Add to {label.toLowerCase()}</button>
            </div>
          </div>
        );
      })}
      {adding && <AddFoodSheet date={date} meal={adding} onClose={() => setAdding(null)} />}
      {editing && <EditLogSheet log={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

// ---------- Add food ----------

type Mode = 'search' | 'scan' | 'prep';

export function AddFoodSheet({ date, meal: initialMeal, onClose }: { date: string; meal: MealSlot; onClose: () => void }) {
  const act = useAction();
  const toast = useToast();
  const [meal, setMeal] = useState<MealSlot>(initialMeal);
  const [mode, setMode] = useState<Mode>('search');
  const [picked, setPicked] = useState<{ food: Food; version: FoodVersion } | null>(null);
  const [draft, setDraft] = useState<NewFood | null>(null);
  const [lookup, setLookup] = useState<string | null>(null);
  const inv = useLive(inventory) ?? [];

  const pickLocal = async (f: Food) => {
    const v = await db().foodVersions.get(f.currentVersionId);
    if (v) setPicked({ food: f, version: v });
  };
  const pickRemote = async (c: Candidate) => {
    // Re-use an already saved copy of this USDA/OFF food rather than creating a duplicate.
    const existing = await db().foodVersions.filter((v) => v.source === c.food.source && v.sourceRef === c.food.sourceRef).first();
    if (existing) { const f = await db().foods.get(existing.foodId); if (f) return pickLocal(f); }
    setDraft(c.food);
  };
  const onCode = useCallback(async (code: string) => {
    setLookup(code);
    const local = (await findByBarcode(code)) ?? (code.startsWith('0') ? await findByBarcode(code.slice(1)) : undefined) ?? (await findByBarcode(`0${code}`));
    if (local) { setLookup(null); return pickLocal(local); }
    try {
      const r = navigator.onLine ? await offByBarcode(code) : null;
      setLookup(null);
      if (r) setDraft(r);
      else {
        toast({ text: navigator.onLine ? 'Not in Open Food Facts — enter it from the label' : 'Offline — enter it from the label' });
        setDraft({ name: '', brand: '', per100: scalePer100({ kcal: null, protein: null, carbs: null, fat: null, fiber: null, sugar: null, satFat: null, sodium: null }, 100), units: [], densityGPerMl: null, source: 'label', sourceRef: code, verified: true, price: null, defaultGrams: 100, barcode: code });
      }
    } catch (e) {
      setLookup(null);
      toast({ text: (e as Error).message, error: true });
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (draft) return <FoodEditor initial={draft} title={draft.source === 'off' ? 'Check & save product' : draft.source === 'usda' ? 'Save USDA food' : 'New food'} onClose={() => setDraft(null)} onSaved={(f) => { setDraft(null); pickLocal(f); }} />;
  if (picked) return <LogQuantitySheet date={date} meal={meal} food={picked.food} version={picked.version} onBack={() => setPicked(null)} onDone={onClose} />;

  return (
    <Sheet title="Log food" onClose={onClose}>
      <div className="seg">{([['search', 'Search'], ['scan', 'Scan'], ['prep', `Meal prep${inv.length ? ` (${inv.reduce((s, i) => s + i.available.length, 0)})` : ''}`]] as Array<[Mode, string]>).map(([m, l]) => <button key={m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)}>{l}</button>)}</div>
      <div className="row" style={{ marginBottom: 8 }}>
        <span className="small muted">Meal</span>
        <select value={meal} onChange={(e) => setMeal(e.target.value as MealSlot)}>{MEALS.map(([m, l]) => <option key={m} value={m}>{l}</option>)}</select>
      </div>
      {mode === 'search' && <FoodSearch onPickLocal={pickLocal} onPickRemote={pickRemote} onCreate={(name) => setDraft({ name, brand: '', per100: { kcal: null, protein: null, carbs: null, fat: null, fiber: null, sugar: null, satFat: null, sodium: null }, units: [], densityGPerMl: null, source: 'custom', sourceRef: null, verified: true, price: null, defaultGrams: 100 })} />}
      {mode === 'scan' && (lookup ? <p className="muted">Looking up {lookup}…</p> : <Scanner onCode={onCode} />)}
      {mode === 'prep' && (
        <div className="list">
          {inv.length === 0 && <div className="empty">No prepared portions in inventory. Cook a batch in Prep.</div>}
          {inv.map((i) => {
            const p = i.available[0]!;
            return (
              <div key={i.batch.id} className="item">
                <span className="grow"><b>{i.batch.name}</b><div className="small muted">{i.available.length} left{p.remaining < 1 ? ` (one is ${Math.round(p.remaining * 100)} %)` : ''} · <MacroLine t={i.perPortion} /></div></span>
                <button className="primary" onClick={async () => {
                  const log = await act(() => eatPortion({ portionId: p.id, date, meal, idempotencyKey: newKey() }));
                  if (log) { toast({ text: `Logged ${i.batch.name}`, undo: async () => { await deleteFoodLog(log.id); } }); onClose(); }
                }}>Eat</button>
              </div>
            );
          })}
        </div>
      )}
    </Sheet>
  );
}

function LogQuantitySheet({ date, meal, food, version, onBack, onDone }: { date: string; meal: MealSlot; food: Food; version: FoodVersion; onBack: () => void; onDone: () => void }) {
  const act = useAction();
  const toast = useToast();
  const [grams, setGrams] = useState<number | null>(null);
  const [text, setText] = useState('');
  const [key] = useState(newKey); // stable per sheet → a double tap cannot log twice
  const [fix, setFix] = useState(false);
  if (fix) return <FoodEditor foodId={food.id} initial={{ ...version, barcode: food.barcode }} onClose={() => setFix(false)} onSaved={() => { setFix(false); onBack(); }} />;
  return (
    <Sheet title={food.name} onClose={onDone}>
      {version.source === 'off' && !version.verified && <p className="small warn">Unverified crowdsourced data. <button className="small" onClick={() => setFix(true)}>Check / fix</button></p>}
      <QuantityPicker version={version} onChange={(g, t) => { setGrams(g); setText(t); }} />
      <div className="row" style={{ marginTop: 10 }}>
        <button onClick={onBack}>Back</button>
        <button className="primary grow" disabled={grams === null || grams <= 0} onClick={async () => {
          const log = await act(() => logFood({ date, meal, foodId: food.id, grams: grams!, quantityText: text, idempotencyKey: key }));
          if (log) { toast({ text: `Logged ${food.name}`, undo: async () => { await deleteFoodLog(log.id); } }); onDone(); }
        }}>Log</button>
      </div>
      <details style={{ marginTop: 10 }}>
        <summary className="small muted">Nutrition per 100 g</summary>
        <NutrientTable t={toTotal(version.per100)} />
        <button className="small" onClick={() => setFix(true)}>Correct this food</button>
      </details>
    </Sheet>
  );
}

function EditLogSheet({ log, onClose }: { log: FoodLog; onClose: () => void }) {
  const act = useAction();
  const toast = useToast();
  const version = useLive(async () => (log.foodVersionId ? db().foodVersions.get(log.foodVersionId) : undefined), [log.id]);
  const current = useLive(async () => (log.foodId ? db().foods.get(log.foodId) : undefined), [log.id]);
  const [grams, setGrams] = useState<number | null>(log.grams);
  const [text, setText] = useState(log.quantityText);
  const [meal, setMeal] = useState<MealSlot>(log.meal);
  const newer = current && log.foodVersionId && current.currentVersionId !== log.foodVersionId;
  return (
    <Sheet title={log.name} onClose={onClose}>
      <NutrientTable t={{ values: log.nutrients, incomplete: log.incomplete }} />
      <div className="field" style={{ marginTop: 10 }}><label>Meal</label>
        <select value={meal} onChange={(e) => setMeal(e.target.value as MealSlot)}>{MEALS.map(([m, l]) => <option key={m} value={m}>{l}</option>)}</select>
      </div>
      {log.kind === 'food' && version && <QuantityPicker version={version} initialGrams={log.grams ?? undefined} onChange={(g, t) => { setGrams(g); setText(t); }} />}
      {log.kind === 'portion' && <p className="small muted">Prepared portion ({log.quantityText}). To change the amount, delete and log again with the right share.</p>}
      <div className="row" style={{ marginTop: 10 }}>
        <button className="danger" onClick={async () => {
          const removed = await act(() => deleteFoodLog(log.id));
          if (removed) toast({ text: log.kind === 'portion' ? 'Deleted — portion returned to inventory' : 'Deleted', undo: () => restoreFoodLog(removed) });
          onClose();
        }}>Delete</button>
        <button className="primary grow" onClick={async () => {
          if (log.kind === 'food') {
            const ok = await act(() => editFoodLog(log.id, { grams: grams ?? undefined, meal, quantityText: text }));
            if (ok !== undefined) onClose();
          } else {
            await db().foodLogs.update(log.id, { meal, edited: true, updatedAt: Date.now() });
            onClose();
          }
        }}>Save</button>
      </div>
      {newer && <button className="small block" style={{ marginTop: 8 }} onClick={async () => { await act(() => editFoodLog(log.id, { useCurrentVersion: true }), 'Recalculated with corrected food data'); onClose(); }}>This food was corrected since — recalculate this entry</button>}
      {log.grams !== null && <p className="tiny muted">{round(log.grams, 1)} g logged{log.edited ? ' · edited' : ''}</p>}
    </Sheet>
  );
}
