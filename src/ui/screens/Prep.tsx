import { useEffect, useState } from 'react';
import { db, type Food, type Recipe } from '../../db/schema';
import { parseIngredientLine, quantityToGrams } from '../../domain/nutrition';
import { addDays, gramsTo, parseQuantity, round, todayISO, weekStart } from '../../domain/units';
import { searchLocalFoods, type NewFood } from '../../services/food';
import {
  analyzeRecipe, cookBatch, createRecipe, discardPortion, groceryList, inventory, portionNutrients, setCookedWeight,
  setGroceryCheck, setPlanned, updateRecipe, type PortionSpec, type RecipeAnalysis, type RecipeInput,
} from '../../services/prep';
import { go } from '../App';
import { FoodEditor, FoodSearch, QuantityPicker } from '../components/FoodForms';
import { Kind, MacroLine, NumInput, NutrientTable, Sheet, useAction, useLive, useSettings, useToast } from '../kit';

type Sub = 'plan' | 'shop' | 'cook' | 'inventory' | 'recipes';
const SUBS: Array<[Sub, string]> = [['plan', 'Plan'], ['shop', 'Shop'], ['cook', 'Cook'], ['inventory', 'Stock'], ['recipes', 'Recipes']];

const money = (c: number | null) => (c === null ? '?' : `$${(c / 100).toFixed(2)}`);
const lbOz = (g: number) => (g >= 453.6 ? `${round(gramsTo(g, 'lb'), 2)} lb` : `${round(gramsTo(g, 'oz'), 1)} oz`);

export function PrepScreen({ sub }: { sub: string }) {
  const s = (SUBS.some((x) => x[0] === sub) ? sub : 'plan') as Sub;
  const [week, setWeek] = useState(weekStart(addDays(todayISO(), 2))); // from Saturday on, plan next week
  return (
    <>
      <h1>Meal prep</h1>
      <div className="seg">{SUBS.map(([k, l]) => <button key={k} className={s === k ? 'on' : ''} onClick={() => go('prep', k)}>{l}</button>)}</div>
      {(s === 'plan' || s === 'shop' || s === 'cook') && (
        <div className="row between small" style={{ marginBottom: 8 }}>
          <button className="small" onClick={() => setWeek(addDays(week, -7))}>‹</button>
          <span>Week of {week}</span>
          <button className="small" onClick={() => setWeek(addDays(week, 7))}>›</button>
        </div>
      )}
      {s === 'plan' && <Plan week={week} />}
      {s === 'shop' && <Shop week={week} />}
      {s === 'cook' && <Cook week={week} />}
      {s === 'inventory' && <Stock />}
      {s === 'recipes' && <Recipes />}
    </>
  );
}

// ---------- Plan ----------

function Plan({ week }: { week: string }) {
  const act = useAction();
  const settings = useSettings();
  const recipes = useLive(() => db().recipes.filter((r) => !r.archived).toArray()) ?? [];
  const entries = useLive(() => db().mealPlan.where('weekStart').equals(week).toArray(), [week]) ?? [];
  const analyses = useLive(async () => {
    const m = new Map<string, RecipeAnalysis>();
    for (const r of await db().recipes.toArray()) m.set(r.id, await analyzeRecipe(r.currentVersionId));
    return m;
  }, [recipes.length]) ?? new Map<string, RecipeAnalysis>();
  const planned = entries.filter((e) => e.batchId === null);
  const cooked = entries.filter((e) => e.batchId !== null);
  const totalPortions = planned.reduce((s, e) => s + e.portions, 0);
  let cost = 0, costKnown = true, protein = 0, kcal = 0;
  for (const e of planned) {
    const a = analyses.get(e.recipeId);
    if (!a) continue;
    if (a.costPerServingCents === null || a.unpriced.length) costKnown = false;
    cost += (a.costPerServingCents ?? 0) * e.portions;
    protein += (a.perServing.values.protein ?? 0) * e.portions;
    kcal += (a.perServing.values.kcal ?? 0) * e.portions;
  }
  if (recipes.length === 0) return <div className="card"><p>No recipes yet.</p><button className="primary" onClick={() => go('prep', 'recipes')}>Add a recipe</button></div>;
  return (
    <>
      <div className="card small">
        <div className="row between"><span>Planned portions</span><b>{totalPortions}</b></div>
        {totalPortions > 0 && <>
          <div className="row between"><span>Avg per portion</span><span>{Math.round(kcal / totalPortions)} kcal · {Math.round(protein / totalPortions)} g protein</span></div>
          <div className="row between"><span>Est. ingredient cost <Kind k="estimate" /></span><span>{costKnown ? '' : '≥'}{money(cost)} · {money(cost / totalPortions)}/portion</span></div>
          {settings?.dailyBudgetCents && <p className="tiny muted">Budget ${(settings.dailyBudgetCents / 100).toFixed(2)}/day for all food. Prices you entered; foods without a price are not counted{costKnown ? '' : ' (some are missing)'}.</p>}
        </>}
      </div>
      <div className="card list">
        {recipes.map((r) => {
          const e = planned.find((x) => x.recipeId === r.id);
          const a = analyses.get(r.id);
          return (
            <div key={r.id} className="item">
              <span className="grow"><b>{r.name}</b>{a && <div className="tiny muted"><MacroLine t={a.perServing} /> · {money(a.costPerServingCents)}{a.unpriced.length ? '+' : ''}</div>}</span>
              <button className="small" onClick={() => act(() => setPlanned(week, r.id, Math.max(0, (e?.portions ?? 0) - 1)))}>−</button>
              <b style={{ width: 24, textAlign: 'center' }}>{e?.portions ?? 0}</b>
              <button className="small" onClick={() => act(() => setPlanned(week, r.id, (e?.portions ?? 0) + 1))}>+</button>
            </div>
          );
        })}
      </div>
      {cooked.length > 0 && <p className="small muted">Already cooked this week: {cooked.map((c) => recipes.find((r) => r.id === c.recipeId)?.name).join(', ')}</p>}
      {totalPortions > 0 && <button className="primary block" onClick={() => go('prep', 'shop')}>Grocery list ›</button>}
    </>
  );
}

// ---------- Shop ----------

function Shop({ week }: { week: string }) {
  const g = useLive(() => groceryList(week), [week]);
  const [override, setOverride] = useState<string | null>(null);
  if (!g) return null;
  if (g.lines.length === 0) return <div className="empty">Nothing planned for this week (cooked meals drop off the list).</div>;
  const share = async () => {
    const text = g.lines.filter((l) => !l.checked).map((l) => `• ${l.name} — ${lbOz(l.buyGrams)}${l.packages ? ` (${l.packages} pkg)` : ''}`).join('\n');
    if (navigator.share) await navigator.share({ title: `Groceries — week of ${week}`, text }).catch(() => {});
    else await navigator.clipboard?.writeText(text);
  };
  return (
    <>
      <div className="card list">
        {g.lines.map((l) => (
          <div key={l.foodId} className="item">
            <button className={`check ${l.checked ? 'on' : ''}`} onClick={() => setGroceryCheck(week, l.foodId, { checked: !l.checked })} aria-label={`Bought ${l.name}`}>✓</button>
            <span className="grow" style={{ opacity: l.checked ? 0.5 : 1 }}>
              <b>{l.name}</b>
              <div className="small muted">{lbOz(l.buyGrams)} ({Math.round(l.buyGrams)} g){l.packages ? ` · ${l.packages} × ${lbOz(l.packageGrams!)}` : ''}{l.costCents !== null ? ` · ${money(l.costCents)}` : ''}</div>
              <div className="tiny muted">{l.usedBy.join(', ')}{l.buyGrams !== l.grams ? ` · recipes need ${Math.round(l.grams)} g` : ''}</div>
            </span>
            <button className="small" onClick={() => setOverride(l.foodId)}>Adjust</button>
          </div>
        ))}
      </div>
      <div className="card small row between"><span>Est. cost of what recipes use</span><b>{g.unpricedCount ? '≥' : ''}{money(g.totalCents)}</b></div>
      {g.unpricedCount > 0 && <p className="tiny muted">{g.unpricedCount} item(s) have no price. Add one in the food (optional).</p>}
      <button className="block" onClick={share}>Share / copy list</button>
      {override && (() => {
        const l = g.lines.find((x) => x.foodId === override)!;
        return <AdjustSheet line={l} onClose={() => setOverride(null)} onSave={async (grams) => { await setGroceryCheck(week, l.foodId, { overrideGrams: grams }); setOverride(null); }} />;
      })()}
    </>
  );
}

function AdjustSheet({ line, onClose, onSave }: { line: { name: string; grams: number; buyGrams: number }; onClose: () => void; onSave: (g: number | null) => void }) {
  const [lb, setLb] = useState<number | null>(round(gramsTo(line.buyGrams, 'lb'), 2));
  return (
    <Sheet title={`Buy ${line.name}`} onClose={onClose}>
      <p className="small muted">Recipes need {lbOz(line.grams)}.</p>
      <div className="field"><label>Amount to buy (lb)</label><NumInput value={lb} onChange={setLb} /></div>
      <div className="row"><button onClick={() => onSave(null)}>Reset</button><button className="primary grow" disabled={!lb} onClick={() => onSave(lb! * 453.59237)}>Save</button></div>
    </Sheet>
  );
}

// ---------- Cook ----------

function Cook({ week }: { week: string }) {
  const entries = useLive(() => db().mealPlan.where('weekStart').equals(week).toArray(), [week]) ?? [];
  const recipes = useLive(() => db().recipes.toArray()) ?? [];
  const [cooking, setCooking] = useState<{ recipe: Recipe; portions: number; planEntryId: string | null } | null>(null);
  const [any, setAny] = useState(false);
  const planned = entries.filter((e) => e.batchId === null);
  return (
    <>
      {planned.length === 0 && <div className="empty">Nothing left to cook this week.</div>}
      <div className="card list">
        {planned.map((e) => {
          const r = recipes.find((x) => x.id === e.recipeId);
          if (!r) return null;
          return (
            <div key={e.id} className="item">
              <span className="grow"><b>{r.name}</b><div className="small muted">{e.portions} portions planned</div></span>
              <button className="primary" onClick={() => setCooking({ recipe: r, portions: e.portions, planEntryId: e.id })}>Cook</button>
            </div>
          );
        })}
      </div>
      <button className="block" onClick={() => setAny(true)}>Cook something not planned</button>
      {any && (
        <Sheet title="Choose recipe" onClose={() => setAny(false)}>
          <div className="list">{recipes.filter((r) => !r.archived).map((r) => <div key={r.id} className="item" role="button" onClick={async () => { setAny(false); const v = await db().recipeVersions.get(r.currentVersionId); setCooking({ recipe: r, portions: v?.servings ?? 4, planEntryId: null }); }}><b>{r.name}</b></div>)}</div>
        </Sheet>
      )}
      {cooking && <CookSheet {...cooking} onClose={() => setCooking(null)} />}
    </>
  );
}

function CookSheet({ recipe, portions: plannedPortions, planEntryId, onClose }: { recipe: Recipe; portions: number; planEntryId: string | null; onClose: () => void }) {
  const act = useAction();
  const toast = useToast();
  const [lines, setLines] = useState<Array<{ foodId: string; name: string; grams: number | null; substitutedFoodId: string | null }>>([]);
  const [cooked, setCooked] = useState<number | null>(null);
  const [mode, setMode] = useState<'equal' | 'weights'>('equal');
  const [count, setCount] = useState<number | null>(plannedPortions);
  const [weights, setWeights] = useState<string>('');
  const [subFor, setSubFor] = useState<number | null>(null);
  const [addIng, setAddIng] = useState(false);
  useEffect(() => {
    (async () => {
      const v = (await db().recipeVersions.get(recipe.currentVersionId))!;
      const scale = plannedPortions / v.servings;
      const foods = await db().foods.bulkGet(v.ingredients.map((i) => i.foodId));
      setLines(v.ingredients.map((i, k) => ({ foodId: i.foodId, name: foods[k]?.name ?? '?', grams: round(i.grams * scale, 0), substitutedFoodId: null })));
    })();
  }, [recipe.currentVersionId, plannedPortions]);
  const raw = lines.reduce((s, l) => s + (l.grams ?? 0), 0);
  const ws = weights.split(/[\s,]+/).map(Number).filter((x) => x > 0);

  const save = async () => {
    const spec: PortionSpec = mode === 'equal' ? { mode: 'equal', count: count ?? 0 } : { mode: 'weights', grams: ws };
    const r = await act(() => cookBatch({
      recipeId: recipe.id, planEntryId, cookedAt: todayISO(), cookedGrams: cooked, portions: spec,
      ingredients: lines.filter((l) => l.grams && l.grams > 0).map((l) => ({ foodId: l.foodId, grams: l.grams!, substitutedFoodId: l.substitutedFoodId })),
    }));
    if (r) { toast({ text: `${r.portions.length} portions of ${recipe.name} added to stock` }); onClose(); go('prep', 'inventory'); }
  };
  return (
    <Sheet title={`Cook ${recipe.name}`} onClose={onClose}>
      <p className="small muted">Enter what you actually used (raw weights). Nutrition comes from these raw ingredients.</p>
      <div className="list">
        {lines.map((l, i) => (
          <div key={i} className="item">
            <span className="grow small"><b>{l.name}</b>{l.substitutedFoodId && <span className="tag" style={{ marginLeft: 4 }}>substitute</span>}<div className="tiny muted">{l.grams ? lbOz(l.grams) : ''}</div></span>
            <div style={{ width: 90 }}><NumInput value={l.grams} onChange={(v) => setLines(lines.map((x, j) => (j === i ? { ...x, grams: v } : x)))} ariaLabel={`${l.name} grams`} /></div>
            <span className="small muted">g</span>
            <button className="small" onClick={() => setSubFor(i)} aria-label="Substitute">⇄</button>
          </div>
        ))}
      </div>
      <button className="small block" onClick={() => setAddIng(true)}>+ Ingredient</button>
      <p className="small muted">Raw total {Math.round(raw)} g ({lbOz(raw)})</p>
      <div className="field"><label>Cooked batch weight, g (optional, weigh the whole pot minus the pot)</label><NumInput value={cooked} onChange={setCooked} placeholder="skip if not weighed" /></div>
      <div className="seg"><button className={mode === 'equal' ? 'on' : ''} onClick={() => setMode('equal')}>Equal portions</button><button className={mode === 'weights' ? 'on' : ''} onClick={() => setMode('weights')} disabled={!cooked}>By weight</button></div>
      {mode === 'equal' && <div className="field"><label>Number of portions</label><NumInput value={count} onChange={setCount} inputMode="numeric" />{cooked && count ? <p className="tiny muted">≈ {Math.round(cooked / count)} g each</p> : null}</div>}
      {mode === 'weights' && <div className="field"><label>Portion weights in g, separated by spaces</label><input inputMode="decimal" value={weights} onChange={(e) => setWeights(e.target.value)} placeholder="420 400 455 …" /><p className="tiny muted">{ws.length} portions · {Math.round(ws.reduce((s, x) => s + x, 0))} of {cooked} g{cooked && ws.reduce((s, x) => s + x, 0) < cooked ? ' (remainder stays unportioned)' : ''}</p></div>}
      <button className="primary block" onClick={save}>Save batch & portions</button>
      {subFor !== null && (
        <Sheet title={`Substitute ${lines[subFor]!.name}`} onClose={() => setSubFor(null)}>
          <FoodSearch onPickLocal={(f) => { setLines(lines.map((x, j) => (j === subFor ? { ...x, foodId: f.id, name: f.name, substitutedFoodId: x.substitutedFoodId ?? x.foodId } : x))); setSubFor(null); }} onPickRemote={() => toast({ text: 'Save the food first (Eat → search), then substitute', error: true })} onCreate={() => toast({ text: 'Create the food in Eat first', error: true })} />
        </Sheet>
      )}
      {addIng && (
        <Sheet title="Add ingredient" onClose={() => setAddIng(false)}>
          <FoodSearch onPickLocal={(f) => { setLines([...lines, { foodId: f.id, name: f.name, grams: null, substitutedFoodId: null }]); setAddIng(false); }} onPickRemote={() => toast({ text: 'Save the food first', error: true })} onCreate={() => toast({ text: 'Create the food in Eat first', error: true })} />
        </Sheet>
      )}
    </Sheet>
  );
}

// ---------- Stock (inventory) ----------

function Stock() {
  const act = useAction();
  const toast = useToast();
  const inv = useLive(inventory) ?? [];
  const [weigh, setWeigh] = useState<string | null>(null);
  const [w, setW] = useState<number | null>(null);
  if (inv.length === 0) return <div className="empty">No prepared portions. Cook a batch from the plan.</div>;
  return (
    <>
      {inv.map((i) => (
        <div key={i.batch.id} className="card">
          <div className="row between"><b>{i.batch.name}</b><span className="small muted">cooked {i.batch.cookedAt}</span></div>
          <p className="small muted">{i.available.length} portion{i.available.length === 1 ? '' : 's'} left · per full portion <MacroLine t={i.perPortion} /></p>
          {i.batch.incomplete.some((k) => ['kcal', 'protein', 'carbs', 'fat'].includes(k)) && <p className="tiny warn">Some ingredients have unknown {i.batch.incomplete.filter((k) => ['kcal', 'protein', 'carbs', 'fat'].includes(k)).join(', ')} — values are lower bounds.</p>}
          <div className="list">
            {i.available.map((p) => (
              <div key={p.id} className="item small">
                <span className="grow">{p.label}{p.grams ? ` · ${Math.round(p.grams * p.remaining)} g` : ''}{p.remaining < 1 ? ` · ${Math.round(p.remaining * 100)} % left` : ''}<div className="tiny muted"><MacroLine t={portionNutrients(i.batch, p, p.remaining)} /></div></span>
                <button className="small danger" onClick={async () => { await act(() => discardPortion(p.id)); toast({ text: 'Portion discarded', undo: async () => { await db().portions.update(p.id, { status: 'available' }); } }); }}>Discard</button>
              </div>
            ))}
          </div>
          {i.batch.cookedGrams === null && <button className="small" onClick={() => { setWeigh(i.batch.id); setW(null); }}>Add cooked weight</button>}
          <details><summary className="tiny muted">Whole batch nutrition (from raw ingredients)</summary><NutrientTable t={{ values: i.batch.totals, incomplete: i.batch.incomplete }} /><p className="tiny muted">Raw {Math.round(i.batch.rawGrams)} g{i.batch.cookedGrams ? ` → cooked ${Math.round(i.batch.cookedGrams)} g` : ''}{i.batch.costCents !== null ? ` · ${money(i.batch.costCents)}` : ''}</p></details>
        </div>
      ))}
      {weigh && (
        <Sheet title="Cooked weight" onClose={() => setWeigh(null)}>
          <div className="field"><label>Whole batch, g</label><NumInput value={w} onChange={setW} /></div>
          <button className="primary block" disabled={!w} onClick={async () => { await act(() => setCookedWeight(weigh, w!), 'Saved'); setWeigh(null); }}>Save</button>
        </Sheet>
      )}
    </>
  );
}

// ---------- Recipes ----------

function Recipes() {
  const recipes = useLive(() => db().recipes.filter((r) => !r.archived).toArray()) ?? [];
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<'name' | 'protein' | 'cost' | 'ppd'>('name');
  const [edit, setEdit] = useState<Recipe | 'new' | null>(null);
  const analyses = useLive(async () => {
    const m = new Map<string, RecipeAnalysis>();
    for (const r of recipes) m.set(r.id, await analyzeRecipe(r.currentVersionId));
    return m;
  }, [recipes.map((r) => r.currentVersionId).join()]) ?? new Map<string, RecipeAnalysis>();
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  const list = recipes
    .filter((r) => terms.every((t) => `${r.name} ${r.tags.join(' ')}`.toLowerCase().includes(t)))
    .sort((a, b) => {
      const A = analyses.get(a.id), B = analyses.get(b.id);
      if (sort === 'protein') return (B?.perServing.values.protein ?? -1) - (A?.perServing.values.protein ?? -1);
      if (sort === 'cost') return (A?.costPerServingCents ?? 1e9) - (B?.costPerServingCents ?? 1e9);
      if (sort === 'ppd') return (B?.proteinPerDollar ?? -1) - (A?.proteinPerDollar ?? -1);
      return a.name.localeCompare(b.name);
    });
  if (edit) return <RecipeEditor recipe={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />;
  return (
    <>
      <div className="row"><input placeholder="Search recipes or tags" value={q} onChange={(e) => setQ(e.target.value)} />
        <select style={{ width: 130 }} value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}><option value="name">A–Z</option><option value="protein">Protein</option><option value="cost">Cheapest</option><option value="ppd">Protein/$</option></select>
      </div>
      <div className="card list" style={{ marginTop: 8 }}>
        {list.map((r) => {
          const a = analyses.get(r.id);
          return (
            <div key={r.id} className="item" role="button" onClick={() => setEdit(r)}>
              <span className="grow"><b>{r.name}</b>{r.tags.map((t) => <span key={t} className="tag" style={{ marginLeft: 4 }}>{t}</span>)}
                {a && <div className="tiny muted">{a.version.servings} servings · per serving <MacroLine t={a.perServing} /> · {money(a.costPerServingCents)}{a.unpriced.length ? '+' : ''}{a.proteinPerDollar ? ` · ${Math.round(a.proteinPerDollar)} g P/$` : ''}</div>}
              </span>
            </div>
          );
        })}
        {list.length === 0 && <div className="empty">No recipes</div>}
      </div>
      <button className="primary block" onClick={() => setEdit('new')}>+ New recipe</button>
    </>
  );
}

interface Line { foodId: string | null; name: string; grams: number | null; note: string }

function RecipeEditor({ recipe, onClose }: { recipe: Recipe | null; onClose: () => void }) {
  const act = useAction();
  const [name, setName] = useState(recipe?.name ?? '');
  const [servings, setServings] = useState<number | null>(4);
  const [tags, setTags] = useState((recipe?.tags ?? []).join(', '));
  const [lines, setLines] = useState<Line[]>([]);
  const [steps, setSteps] = useState('');
  const [notes, setNotes] = useState('');
  const [pick, setPick] = useState<number | 'new' | null>(null);
  const [qty, setQty] = useState<{ idx: number; food: Food } | null>(null);
  const [paste, setPaste] = useState(false);
  const [creating, setCreating] = useState<{ idx: number; name: string; draft?: NewFood } | null>(null);
  const [analysis, setAnalysis] = useState<RecipeAnalysis | null>(null);
  useEffect(() => {
    if (!recipe) return;
    (async () => {
      const v = (await db().recipeVersions.get(recipe.currentVersionId))!;
      const foods = await db().foods.bulkGet(v.ingredients.map((i) => i.foodId));
      setServings(v.servings); setSteps(v.steps); setNotes(v.notes);
      setLines(v.ingredients.map((i, k) => ({ foodId: i.foodId, name: foods[k]?.name ?? '?', grams: i.grams, note: i.note })));
      setAnalysis(await analyzeRecipe(v.id));
    })();
  }, [recipe]);
  const unresolved = lines.filter((l) => !l.foodId || !l.grams).length;

  const save = async () => {
    const input: RecipeInput = {
      name, servings: servings ?? 1, tags: tags.split(',').map((t) => t.trim()).filter(Boolean), steps, notes,
      ingredients: lines.filter((l) => l.foodId && l.grams).map((l) => ({ foodId: l.foodId!, grams: l.grams!, note: l.note })),
    };
    const ok = recipe ? await act(() => updateRecipe(recipe.id, input), 'Saved as a new version — cooked batches keep the old one') : await act(() => createRecipe(input), 'Recipe saved');
    if (ok) onClose();
  };

  const importText = async (text: string) => {
    const parsed = text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => parseIngredientLine(l, parseQuantity));
    const out: Line[] = [];
    for (const p of parsed) {
      const name = p.name.replace(/,.*$/, '').replace(/\(.*?\)/g, '').trim();
      const match = (await searchLocalFoods(name, 1))[0];
      let grams: number | null = null;
      if (match && p.amount !== null) {
        const v = (await db().foodVersions.get(match.currentVersionId))!;
        const r = quantityToGrams({ amount: p.amount, unit: p.unit ?? (v.units[0]?.name ?? 'g') }, v.units, v.densityGPerMl);
        grams = r.ok ? round(r.grams, 0) : null;
      } else if (p.amount !== null && p.unit && ['g', 'kg', 'oz', 'lb'].includes(p.unit)) {
        const r = quantityToGrams({ amount: p.amount, unit: p.unit }, []);
        grams = r.ok ? round(r.grams, 0) : null;
      }
      out.push({ foodId: match?.id ?? null, name: match?.name ?? name, grams, note: p.raw });
    }
    setLines([...lines, ...out]);
    setPaste(false);
  };

  return (
    <>
      <button className="small" onClick={onClose}>‹ Recipes</button>
      <h1>{recipe ? 'Edit recipe' : 'New recipe'}</h1>
      <div className="field"><label>Name</label><input value={name} onChange={(e) => setName(e.target.value)} /></div>
      <div className="grid2">
        <div className="field"><label>Servings</label><NumInput value={servings} onChange={setServings} inputMode="numeric" /></div>
        <div className="field"><label>Tags</label><input value={tags} placeholder="chicken, rice, cheap" onChange={(e) => setTags(e.target.value)} /></div>
      </div>
      <h2>Ingredients (raw weights)</h2>
      <div className="card list">
        {lines.map((l, i) => (
          <div key={i} className="item">
            <span className="grow small" role="button" onClick={() => (l.foodId ? setQty({ idx: i, food: { id: l.foodId } as Food }) : setPick(i))}>
              <b className={l.foodId ? '' : 'warn'}>{l.name}</b>
              <div className="tiny muted">{l.grams ? `${Math.round(l.grams)} g · ${lbOz(l.grams)}` : 'tap to set amount'}{l.foodId ? '' : ' · not matched to a food — tap to choose'}{l.note && l.note !== l.name ? ` · “${l.note}”` : ''}</div>
            </span>
            {!l.foodId && <button className="small" onClick={() => setCreating({ idx: i, name: l.name })}>Create</button>}
            <button className="small danger" onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label="Remove">✕</button>
          </div>
        ))}
        {lines.length === 0 && <div className="empty small">No ingredients</div>}
      </div>
      <div className="grid2"><button onClick={() => setPick('new')}>+ Ingredient</button><button onClick={() => setPaste(true)}>Paste list</button></div>
      {unresolved > 0 && <p className="small warn">{unresolved} ingredient(s) need a food and an amount before they count.</p>}
      <div className="field" style={{ marginTop: 10 }}><label>Steps</label><textarea value={steps} onChange={(e) => setSteps(e.target.value)} /></div>
      <div className="field"><label>Notes</label><textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
      {analysis && (
        <div className="card small">
          <b>Per serving (current food data) <Kind k="calculated" /></b>
          <NutrientTable t={analysis.perServing} />
          <p className="tiny muted">Cost {money(analysis.costPerServingCents)}/serving{analysis.unpriced.length ? ` (no price: ${analysis.unpriced.join(', ')})` : ''}. Saved values update after saving.</p>
        </div>
      )}
      <button className="primary block" disabled={!name.trim()} onClick={save}>Save recipe</button>
      {recipe && <button className="block danger" style={{ marginTop: 8 }} onClick={async () => { if (confirm('Archive this recipe? Past batches and logs stay.')) { await db().recipes.update(recipe.id, { archived: true }); onClose(); } }}>Archive</button>}

      {pick !== null && (
        <Sheet title="Choose food" onClose={() => setPick(null)}>
          <FoodSearch
            onPickLocal={(f) => { const idx = pick === 'new' ? lines.length : pick; if (pick === 'new') setLines([...lines, { foodId: f.id, name: f.name, grams: null, note: '' }]); else setLines(lines.map((x, j) => (j === pick ? { ...x, foodId: f.id, name: f.name } : x))); setPick(null); setQty({ idx, food: f }); }}
            onPickRemote={(c) => { const idx = pick === 'new' ? lines.length : pick; if (pick === 'new') setLines([...lines, { foodId: null, name: c.food.name, grams: null, note: '' }]); setPick(null); setCreating({ idx, name: c.food.name, draft: c.food }); }}
            onCreate={(n) => { const idx = pick === 'new' ? lines.length : pick; if (pick === 'new') setLines([...lines, { foodId: null, name: n, grams: null, note: '' }]); setPick(null); setCreating({ idx, name: n }); }}
          />
        </Sheet>
      )}
      {creating && (
        <FoodEditor
          initial={creating.draft ?? { name: creating.name, brand: '', per100: { kcal: null, protein: null, carbs: null, fat: null, fiber: null, sugar: null, satFat: null, sodium: null }, units: [], densityGPerMl: null, source: 'custom', sourceRef: null, verified: true, price: null, defaultGrams: 100 }}
          onClose={() => setCreating(null)}
          onSaved={(f) => { setLines((ls) => ls.map((x, j) => (j === creating.idx ? { ...x, foodId: f.id, name: f.name } : x))); setCreating(null); setQty({ idx: creating.idx, food: f }); }}
        />
      )}
      {qty && <IngredientQty foodId={qty.food.id} grams={lines[qty.idx]?.grams ?? null} onClose={() => setQty(null)} onSave={(g, t) => { setLines(lines.map((x, j) => (j === qty.idx ? { ...x, grams: g, note: x.note || t } : x))); setQty(null); }} />}
      {paste && <PasteSheet onClose={() => setPaste(false)} onImport={importText} />}
    </>
  );
}

function IngredientQty({ foodId, grams, onClose, onSave }: { foodId: string; grams: number | null; onClose: () => void; onSave: (g: number, text: string) => void }) {
  const food = useLive(() => db().foods.get(foodId), [foodId]);
  const version = useLive(async () => (food ? db().foodVersions.get(food.currentVersionId) : undefined), [food?.currentVersionId]);
  const [g, setG] = useState<number | null>(grams);
  const [t, setT] = useState('');
  if (!version) return null;
  return (
    <Sheet title={version.name} onClose={onClose}>
      <QuantityPicker version={version} initialGrams={grams ?? undefined} onChange={(x, txt) => { setG(x); setT(txt); }} />
      <button className="primary block" style={{ marginTop: 10 }} disabled={!g} onClick={() => onSave(g!, t)}>Set amount</button>
    </Sheet>
  );
}

function PasteSheet({ onClose, onImport }: { onClose: () => void; onImport: (t: string) => void }) {
  const [text, setText] = useState('');
  return (
    <Sheet title="Paste ingredient list" onClose={onClose}>
      <p className="small muted">One ingredient per line, e.g. “2 lb chicken thighs”. Lines are matched to your saved foods; unmatched ones are flagged for you to choose or create. Copy the list from any recipe site.</p>
      <textarea style={{ minHeight: 180 }} value={text} onChange={(e) => setText(e.target.value)} placeholder={'2 lb chicken breast\n3 cups white rice\n1/2 cup teriyaki sauce'} />
      <button className="primary block" disabled={!text.trim()} onClick={() => onImport(text)}>Import lines</button>
    </Sheet>
  );
}
