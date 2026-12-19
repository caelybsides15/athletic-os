import { useEffect, useMemo, useState } from 'react';
import { db, type Food, type FoodVersion } from '../../db/schema';
import {
  emptyNutrients, NUTRIENT_KEYS, NUTRIENT_LABEL, NUTRIENT_UNIT, plausibilityWarning, quantityToGrams, scalePer100, toTotal,
  type FoodUnit, type Nutrients,
} from '../../domain/nutrition';
import { gramsTo, isMassUnit, massToGrams, round, type MassUnit } from '../../domain/units';
import { createFood, currentVersion, recentFoods, searchLocalFoods, updateFood, type NewFood } from '../../services/food';
import { fdcSearch, offSearch, type Candidate } from '../../services/sources';
import { MacroLine, NumInput, Sheet, useAction, useLive, useSettings } from '../kit';

// ---------- Food editor (create / correct) ----------

export function FoodEditor({ initial, foodId, onClose, onSaved, title }: {
  initial?: NewFood;
  foodId?: string;
  onClose: () => void;
  onSaved: (food: Food) => void;
  title?: string;
}) {
  const act = useAction();
  const [f, setF] = useState<NewFood>(initial ?? {
    name: '', brand: '', per100: emptyNutrients(null), units: [], densityGPerMl: null, source: 'custom', sourceRef: null,
    verified: true, price: null, defaultGrams: 100, barcode: null,
  });
  const [basis, setBasis] = useState<'100g' | 'serving'>('100g');
  const [servingG, setServingG] = useState<number | null>(initial?.units.find((u) => u.name === 'serving')?.grams ?? null);
  const [entered, setEntered] = useState<Nutrients>(f.per100);
  const [priceDollars, setPriceDollars] = useState<number | null>(f.price ? f.price.priceCents / 100 : null);
  const [pkgAmt, setPkgAmt] = useState<number | null>(f.price ? round(gramsTo(f.price.packageGrams, 'oz'), 2) : null);
  const [pkgUnit, setPkgUnit] = useState<MassUnit>('oz');
  const [newUnit, setNewUnit] = useState<{ name: string; grams: number | null }>({ name: '', grams: null });

  const per100 = useMemo<Nutrients>(() => {
    if (basis === '100g') return entered;
    if (!servingG) return emptyNutrients(null);
    const o = emptyNutrients(null);
    for (const k of NUTRIENT_KEYS) o[k] = entered[k] === null ? null : (entered[k]! / servingG) * 100;
    return o;
  }, [basis, entered, servingG]);
  const warn = plausibilityWarning(per100);

  const save = async () => {
    let units = f.units;
    if (servingG && !units.some((u) => u.name === 'serving')) units = [...units, { name: 'serving', grams: servingG }];
    const price = priceDollars !== null && pkgAmt ? { priceCents: Math.round(priceDollars * 100), packageGrams: massToGrams(pkgAmt, pkgUnit) } : null;
    const data: NewFood = { ...f, per100, units, price, defaultGrams: f.defaultGrams || servingG || 100 };
    if (foodId) {
      const ok = await act(() => updateFood(foodId, data), 'Saved as a new version — past logs are unchanged');
      if (ok) onSaved((await db().foods.get(foodId))!);
    } else {
      const r = await act(() => createFood(data));
      if (r) onSaved(r.food);
    }
  };

  return (
    <Sheet title={title ?? (foodId ? 'Correct food' : 'New food')} onClose={onClose}>
      {f.source === 'off' && <p className="small warn">From Open Food Facts (crowdsourced). Check the numbers against the package label before relying on them.</p>}
      {f.source === 'usda' && <p className="small muted">From USDA FoodData Central (reference values per 100 g).</p>}
      <div className="field"><label>Name</label><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
      <div className="grid2">
        <div className="field"><label>Brand</label><input value={f.brand} onChange={(e) => setF({ ...f, brand: e.target.value })} /></div>
        <div className="field"><label>Barcode</label><input inputMode="numeric" value={f.barcode ?? ''} onChange={(e) => setF({ ...f, barcode: e.target.value.replace(/\D/g, '') || null })} /></div>
      </div>
      <div className="seg">
        <button className={basis === '100g' ? 'on' : ''} onClick={() => setBasis('100g')}>Per 100 g</button>
        <button className={basis === 'serving' ? 'on' : ''} onClick={() => { setBasis('serving'); if (servingG) { const o = emptyNutrients(null); for (const k of NUTRIENT_KEYS) o[k] = per100[k] === null ? null : round((per100[k]! * servingG) / 100, 2); setEntered(o); } }}>Per serving (label)</button>
      </div>
      {basis === 'serving' && <div className="field"><label>Serving size (g) — from the label</label><NumInput value={servingG} onChange={setServingG} /></div>}
      <p className="tiny muted">Leave a field blank if the value is unknown. Blank is never treated as zero.</p>
      <div className="grid2">
        {NUTRIENT_KEYS.map((k) => (
          <div key={k} className="field"><label>{NUTRIENT_LABEL[k]} ({NUTRIENT_UNIT[k]})</label>
            <NumInput value={entered[k] === null ? null : round(entered[k]!, 2)} placeholder="unknown" onChange={(v) => setEntered({ ...entered, [k]: v })} />
          </div>
        ))}
      </div>
      {warn && <p className="small warn">⚠ {warn}</p>}
      <h3 className="small">Household units</h3>
      {f.units.map((u, i) => (
        <div key={i} className="row small" style={{ marginBottom: 4 }}>
          <span className="grow">1 {u.name} = {round(u.grams, 1)} g</span>
          <button className="small danger" onClick={() => setF({ ...f, units: f.units.filter((_, j) => j !== i) })}>✕</button>
        </div>
      ))}
      <div className="row">
        <input placeholder="e.g. large egg, cup, tortilla" value={newUnit.name} onChange={(e) => setNewUnit({ ...newUnit, name: e.target.value })} />
        <NumInput value={newUnit.grams} placeholder="g" onChange={(v) => setNewUnit({ ...newUnit, grams: v })} className="" />
        <button className="small" disabled={!newUnit.name || !newUnit.grams} onClick={() => { setF({ ...f, units: [...f.units, { name: newUnit.name.trim(), grams: newUnit.grams! }] }); setNewUnit({ name: '', grams: null }); }}>Add</button>
      </div>
      <h3 className="small" style={{ marginTop: 12 }}>Price (optional, for meal cost)</h3>
      <div className="grid3">
        <div><label>$</label><NumInput value={priceDollars} onChange={setPriceDollars} /></div>
        <div><label>for</label><NumInput value={pkgAmt} onChange={setPkgAmt} /></div>
        <div><label>unit</label><select value={pkgUnit} onChange={(e) => setPkgUnit(e.target.value as MassUnit)}><option value="oz">oz</option><option value="lb">lb</option><option value="g">g</option><option value="kg">kg</option></select></div>
      </div>
      <label className="row" style={{ color: 'var(--text)', marginTop: 10 }}>
        <input type="checkbox" style={{ width: 22, minHeight: 22 }} checked={f.verified} onChange={(e) => setF({ ...f, verified: e.target.checked })} /> I checked these numbers against the label
      </label>
      <button className="primary block" style={{ marginTop: 10 }} onClick={save} disabled={!f.name.trim()}>Save food</button>
    </Sheet>
  );
}

// ---------- Quantity entry ----------

export function quantityUnits(v: FoodVersion): string[] {
  const named = v.units.map((u) => u.name);
  const vol = v.densityGPerMl ? ['ml', 'cup', 'tbsp', 'tsp'] : [];
  return [...new Set([...named, 'g', 'oz', 'lb', ...vol])];
}

export function QuantityPicker({ version, onChange, initialGrams }: { version: FoodVersion; onChange: (grams: number | null, text: string) => void; initialGrams?: number }) {
  const units = quantityUnits(version);
  const defUnit = initialGrams ? 'g' : version.units.find((u) => u.name === 'serving') ? 'serving' : 'g';
  const [unit, setUnit] = useState(defUnit);
  const defUnitGrams = version.units.find((u) => u.name === defUnit)?.grams;
  const [amount, setAmount] = useState<number | null>(initialGrams ? round(initialGrams, 1) : defUnit === 'serving' || defUnitGrams ? 1 : round(version.defaultGrams, 0));
  const res = amount === null ? null : quantityToGrams({ amount, unit }, version.units as FoodUnit[], version.densityGPerMl);
  const grams = res && res.ok ? res.grams : null;
  useEffect(() => { onChange(grams, amount === null ? '' : `${amount} ${unit}`); }, [grams, amount, unit]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div>
      <div className="row">
        <NumInput value={amount} onChange={setAmount} ariaLabel="Amount" autoFocus />
        <select value={unit} onChange={(e) => {
          const nu = e.target.value;
          if (grams !== null) {
            const nx = isMassUnit(nu) ? gramsTo(grams, nu) : (version.units.find((u) => u.name === nu)?.grams ? grams / version.units.find((u) => u.name === nu)!.grams : null);
            if (nx !== null) setAmount(round(nx, 2));
          }
          setUnit(nu);
        }} aria-label="Unit">{units.map((u) => <option key={u} value={u}>{u}</option>)}</select>
      </div>
      {res && !res.ok && <p className="small warn">{res.reason}</p>}
      {grams !== null && <p className="small muted">{round(grams, 1)} g · <MacroLine t={toTotal(scalePer100(version.per100, grams))} /></p>}
    </div>
  );
}

// ---------- Food search (local + USDA + OFF) ----------

export function FoodSearch({ onPickLocal, onPickRemote, onCreate, placeholder = 'Search foods' }: {
  onPickLocal: (f: Food) => void;
  onPickRemote: (c: Candidate) => void;
  onCreate: (name: string) => void;
  placeholder?: string;
}) {
  const settings = useSettings();
  const [q, setQ] = useState('');
  const local = useLive(() => (q.trim() ? searchLocalFoods(q) : recentFoods(20)), [q]) ?? [];
  const [remote, setRemote] = useState<{ src: 'usda' | 'off'; items: Candidate[]; loading: boolean; error?: string } | null>(null);
  const versions = useLive(async () => new Map((await db().foodVersions.bulkGet(local.map((f) => f.currentVersionId))).filter(Boolean).map((v) => [v!.foodId, v!])), [local.map((l) => l.id).join()]) ?? new Map<string, FoodVersion>();
  const run = async (src: 'usda' | 'off') => {
    if (!q.trim()) return;
    if (!navigator.onLine) { setRemote({ src, items: [], loading: false, error: 'Offline — online search unavailable. Your saved foods still work.' }); return; }
    setRemote({ src, items: [], loading: true });
    try {
      const items = src === 'usda' ? await fdcSearch(q, settings?.fdcApiKey ?? 'DEMO_KEY') : await offSearch(q);
      setRemote({ src, items, loading: false });
    } catch (e) {
      setRemote({ src, items: [], loading: false, error: (e as Error).message });
    }
  };
  return (
    <div>
      <input autoFocus placeholder={placeholder} value={q} onChange={(e) => { setQ(e.target.value); setRemote(null); }} enterKeyHint="search" />
      <div className="small muted" style={{ marginTop: 8 }}>{q.trim() ? 'Your foods' : 'Recent'}</div>
      <div className="list">
        {local.map((f) => {
          const v = versions.get(f.id);
          return (
            <div key={f.id} className="item" role="button" onClick={() => onPickLocal(f)}>
              <span className="grow"><b>{f.name}</b>{f.brand && <span className="small muted"> · {f.brand}</span>}
                {v && <div className="tiny muted">per 100 g: {v.per100.kcal ?? '?'} kcal · P {v.per100.protein ?? '?'} · {v.source === 'off' && !v.verified ? 'unverified' : v.source}</div>}
              </span>
            </div>
          );
        })}
        {local.length === 0 && <div className="empty small">{q.trim() ? 'No saved food matches' : 'No recent foods yet'}</div>}
      </div>
      {q.trim() && (
        <div className="grid3" style={{ marginTop: 8 }}>
          <button className="small" onClick={() => run('usda')}>USDA</button>
          <button className="small" onClick={() => run('off')}>Open Food Facts</button>
          <button className="small" onClick={() => onCreate(q)}>+ Custom</button>
        </div>
      )}
      {remote && (
        <div style={{ marginTop: 8 }}>
          {remote.loading && <p className="small muted">Searching {remote.src === 'usda' ? 'USDA' : 'Open Food Facts'}…</p>}
          {remote.error && <p className="small warn">{remote.error}</p>}
          <div className="list">
            {remote.items.map((c) => (
              <div key={c.key} className="item" role="button" onClick={() => onPickRemote(c)}>
                <span className="grow"><b>{c.food.name}</b>{c.food.brand && <span className="small muted"> · {c.food.brand}</span>}
                  <div className="tiny muted">per 100 g: {c.food.per100.kcal === null ? '?' : Math.round(c.food.per100.kcal)} kcal · P {c.food.per100.protein ?? '?'} · C {c.food.per100.carbs ?? '?'} · F {c.food.per100.fat ?? '?'}</div>
                </span>
              </div>
            ))}
            {!remote.loading && !remote.error && remote.items.length === 0 && <div className="empty small">No results</div>}
          </div>
          {remote.src === 'usda' && <p className="tiny muted">USDA FoodData Central (Foundation & SR Legacy), public-domain data.</p>}
          {remote.src === 'off' && <p className="tiny muted">Open Food Facts, ODbL. Crowdsourced: verify before trusting.</p>}
        </div>
      )}
    </div>
  );
}

export async function versionOf(foodId: string) {
  return currentVersion(foodId);
}
