import { useRef, useState } from 'react';
import { db, type CheckIn, type MeasurementKind } from '../../db/schema';
import { adherence, linearTrend, relationship, rollingMean, wellnessDeviation, type DatedValue } from '../../domain/analytics';
import { addDays, daysBetween, kgTo, round, todayISO } from '../../domain/units';
import { exportAll, exportCsv, restoreAll } from '../../services/backup';
import { addMeasurement, checkinSeries, saveCheckIn, series, type CheckInKey } from '../../services/body';
import { totalsOf } from '../../services/food';
import { updateSettings, type Settings } from '../../services/settings';
import { go } from '../App';
import { Kind, LineChart, NumInput, Sheet, useAction, useLive, useSettings, useToast } from '../kit';

type Sub = 'checkin' | 'trends' | 'insights' | 'data';
const SUBS: Array<[Sub, string]> = [['checkin', 'Check-in'], ['trends', 'Trends'], ['insights', 'Insights'], ['data', 'Data']];

export function BodyScreen({ sub }: { sub: string }) {
  const s = (SUBS.some((x) => x[0] === sub) ? sub : 'checkin') as Sub;
  return (
    <>
      <h1>Body & recovery</h1>
      <div className="seg">{SUBS.map(([k, l]) => <button key={k} className={s === k ? 'on' : ''} onClick={() => go('body', k)}>{l}</button>)}</div>
      {s === 'checkin' && <CheckInView />}
      {s === 'trends' && <Trends />}
      {s === 'insights' && <Insights />}
      {s === 'data' && <DataView />}
    </>
  );
}

// ---------- Check-in ----------

const ITEMS: Array<{ k: keyof CheckIn; label: string; lo: string; hi: string; essential: boolean }> = [
  { k: 'sleepQuality', label: 'Sleep quality', lo: 'awful', hi: 'great', essential: true },
  { k: 'energy', label: 'Energy', lo: 'drained', hi: 'high', essential: true },
  { k: 'soreness', label: 'Soreness', lo: 'none', hi: 'very', essential: true },
  { k: 'stress', label: 'Stress', lo: 'calm', hi: 'very', essential: true },
  { k: 'motivation', label: 'Motivation', lo: 'none', hi: 'eager', essential: false },
  { k: 'fatigue', label: 'Fatigue', lo: 'fresh', hi: 'wrecked', essential: false },
];

export function CheckInView() {
  const act = useAction();
  const settings = useSettings();
  const [date, setDate] = useState(todayISO());
  const c = useLive(() => db().checkins.get(date), [date]);
  const lastWeight = useLive(async () => (await db().measurements.where('kind').equals('weight').toArray()).sort((a, b) => b.at - a.at)[0]);
  const todays = useLive(() => db().measurements.where('[kind+date]').equals(['weight', date]).toArray(), [date]) ?? [];
  const [wt, setWt] = useState<number | null>(null);
  const [more, setMore] = useState(false);
  const [meas, setMeas] = useState(false);
  const bodyUnit = settings?.bodyUnit ?? 'lb';
  const set = (patch: Partial<CheckIn>) => act(() => saveCheckIn({ date, ...patch }));

  return (
    <>
      <div className="row between"><button className="small" onClick={() => setDate(addDays(date, -1))}>‹</button><b>{date === todayISO() ? 'Today' : date}</b><button className="small" disabled={date >= todayISO()} onClick={() => setDate(addDays(date, 1))}>›</button></div>
      <div className="card" style={{ marginTop: 8 }}>
        <div className="slider-row"><span className="small">Sleep (h)</span>
          <div className="row"><NumInput value={c?.sleepHours ?? null} onChange={(v) => v !== null && set({ sleepHours: v })} placeholder="7.5" />
            {[6, 7, 8].map((h) => <button key={h} className={`small ${c?.sleepHours === h ? 'primary' : ''}`} onClick={() => set({ sleepHours: h })}>{h}</button>)}
          </div>
        </div>
        {ITEMS.filter((i) => i.essential || more).map((i) => (
          <div key={i.k} className="slider-row">
            <span className="small">{i.label}<div className="tiny muted">1 {i.lo} · 5 {i.hi}</div></span>
            <div className="dots">{[1, 2, 3, 4, 5].map((v) => <button key={v} className={c?.[i.k] === v ? 'on' : ''} onClick={() => set({ [i.k]: c?.[i.k] === v ? null : v })}>{v}</button>)}</div>
          </div>
        ))}
        <button className="small ghost" onClick={() => setMore(!more)}>{more ? 'Fewer' : 'More (motivation, fatigue, HR, HRV, notes)'}</button>
        {more && (
          <>
            <div className="grid2" style={{ marginTop: 6 }}>
              <div><label>Resting HR (bpm) <Kind k="measured" /></label><NumInput value={c?.restingHr ?? null} inputMode="numeric" onChange={(v) => set({ restingHr: v })} placeholder="optional" /></div>
              <div><label>HRV rMSSD (ms) <Kind k="measured" /></label><NumInput value={c?.hrvMs ?? null} inputMode="numeric" onChange={(v) => set({ hrvMs: v })} placeholder="optional" /></div>
            </div>
            <p className="tiny muted">Only enter HR/HRV from a consistent morning measurement with the same device; otherwise leave blank.</p>
            <div className="field"><label>Notes</label><textarea defaultValue={c?.notes ?? ''} onBlur={(e) => set({ notes: e.target.value })} /></div>
          </>
        )}
        <p className="tiny muted">All check-in ratings are self-reported. Skip anything you don't want to rate.</p>
      </div>
      <h2>Weight <Kind k="measured" /></h2>
      <div className="card">
        <div className="row">
          <NumInput value={wt} onChange={setWt} placeholder={lastWeight ? String(round(kgTo(lastWeight.value, bodyUnit), 1)) : bodyUnit} />
          <span className="muted">{bodyUnit}</span>
          <button className="primary" disabled={!wt} onClick={async () => { if (await act(() => addMeasurement({ date, kind: 'weight', enteredValue: wt!, enteredUnit: bodyUnit }), 'Weight saved')) setWt(null); }}>Save</button>
        </div>
        {todays.length > 0 && <p className="small muted">Logged: {todays.map((m) => `${m.enteredValue} ${m.enteredUnit}`).join(', ')}</p>}
        <p className="tiny muted">For a useful trend: weigh in the morning, after the bathroom, before eating.</p>
      </div>
      <button className="block" onClick={() => setMeas(true)}>+ Body measurement (waist, arm…)</button>
      {meas && <MeasurementSheet date={date} onClose={() => setMeas(false)} />}
    </>
  );
}

function MeasurementSheet({ date, onClose }: { date: string; onClose: () => void }) {
  const act = useAction();
  const [kind, setKind] = useState<MeasurementKind>('waist');
  const [v, setV] = useState<number | null>(null);
  const [unit, setUnit] = useState<'in' | 'cm'>('in');
  return (
    <Sheet title="Body measurement" onClose={onClose}>
      <div className="field"><label>Site</label><select value={kind} onChange={(e) => setKind(e.target.value as MeasurementKind)}>{(['waist', 'chest', 'arm', 'thigh', 'hips', 'neck'] as const).map((k) => <option key={k} value={k}>{k}</option>)}</select></div>
      <div className="row"><NumInput value={v} onChange={setV} /><select style={{ width: 80 }} value={unit} onChange={(e) => setUnit(e.target.value as 'in' | 'cm')}><option value="in">in</option><option value="cm">cm</option></select></div>
      <p className="tiny muted">Measure the same spot, same time of day, relaxed. Waist: at the navel.</p>
      <button className="primary block" disabled={!v} onClick={async () => { if (await act(() => addMeasurement({ date, kind, enteredValue: v!, enteredUnit: unit }), 'Saved')) onClose(); }}>Save</button>
    </Sheet>
  );
}

// ---------- Trends ----------

function Trends() {
  const settings = useSettings();
  const unit = settings?.bodyUnit ?? 'lb';
  const today = todayISO();
  const weights = useLive(() => series('weight')) ?? [];
  const waist = useLive(() => series('waist')) ?? [];
  const intake = useLive(async () => {
    const logs = await db().foodLogs.where('date').between(addDays(today, -27), today, true, true).toArray();
    const days = [];
    for (let i = 27; i >= 0; i--) {
      const d = addDays(today, -i);
      const dl = logs.filter((l) => l.date === d);
      const t = totalsOf(dl);
      days.push({ date: d, kcal: dl.length ? t.values.kcal : null, protein: dl.length ? t.values.protein : null, logged: dl.length > 0 });
    }
    return days;
  }, [today]) ?? [];
  const conv = (v: number) => kgTo(v, unit);
  const daily = new Map<string, number[]>();
  for (const w of weights) daily.set(w.date, [...(daily.get(w.date) ?? []), w.value]);
  const dates = [...daily.keys()].sort().filter((d) => d >= addDays(today, -89));
  const first = dates[0] ?? today;
  const pts = dates.map((d) => ({ x: daysBetween(first, d), y: conv(daily.get(d)!.reduce((s, x) => s + x, 0) / daily.get(d)!.length) }));
  const avg = dates.map((d) => { const r = rollingMean(weights, d, 7, 3); return r.ok ? { x: daysBetween(first, d), y: conv(r.value) } : null; }).filter((p): p is { x: number; y: number } => !!p);
  const r7 = rollingMean(weights, today);
  const tr = linearTrend(weights, today);
  const adh = settings ? adherence(intake, settings.targets) : null;
  const bw = r7.ok ? r7.value : null;

  return (
    <>
      <h2>Body weight</h2>
      <div className="card">
        <div className="row between">
          <span><div className="small muted">7-day average <Kind k="calculated" /></div><div className="kpi">{r7.ok ? `${round(conv(r7.value), 1)} ${unit}` : '—'}</div></span>
          <span style={{ textAlign: 'right' }}><div className="small muted">28-day trend <Kind k="estimate" /></div>
            <div className="kpi">{tr.ok ? `${tr.value.slopePerWeek >= 0 ? '+' : ''}${round(conv(tr.value.slopePerWeek), 2)}` : '—'}<span className="small"> {tr.ok ? `${unit}/wk` : ''}</span></div>
          </span>
        </div>
        {!r7.ok && <p className="small muted">{r7.reason}</p>}
        {tr.ok ? (
          <p className="small muted">{round(tr.value.pctPerWeek, 2)} %/week of body weight · 95 % range {round(conv(tr.value.ci95PerWeek[0]), 2)} to {round(conv(tr.value.ci95PerWeek[1]), 2)} {unit}/wk{tr.value.ci95PerWeek[0] < 0 && tr.value.ci95PerWeek[1] > 0 ? ' — not distinguishable from stable yet' : ''} · {tr.n} weigh-in days</p>
        ) : <p className="small muted">Trend: {tr.reason}</p>}
        <LineChart points={pts} overlay={avg} />
        <p className="tiny muted">Dots: daily weigh-ins. Line: 7-day average. Day-to-day swings of 1–2 lb are mostly water, salt and gut content. For a lean gain, ~0.25–0.5 % of body weight per week is a commonly used range for trained lifters (context, not a prescription).</p>
      </div>
      <h2>Nutrition, last 28 days <Kind k="calculated" /></h2>
      {adh && (
        <div className="card small">
          <div className="row between"><span>Days logged</span><b>{adh.daysLogged} / {adh.daysInWindow}</b></div>
          {adh.daysLogged > 0 ? <>
            <div className="row between"><span>Energy within ±10 % of {settings!.targets.kcal}</span><b>{adh.kcalWithin10pct} days</b></div>
            <div className="row between"><span>Protein ≥ 90 % of {settings!.targets.protein} g</span><b>{adh.proteinAtLeast90pct} days</b></div>
            <div className="row between"><span>Average on logged days</span><b>{adh.avgKcal !== null ? Math.round(adh.avgKcal) : '?'} kcal · {adh.avgProtein !== null ? Math.round(adh.avgProtein) : '?'} g P</b></div>
            {bw && adh.avgProtein !== null && <div className="row between"><span>Protein per kg body weight</span><b>{round(adh.avgProtein / bw, 2)} g/kg</b></div>}
            <p className="tiny muted">Unlogged days are excluded, not counted as zero. Protein benefits for muscle gain plateau around 1.6 g/kg/day on average (Morton et al., 2018; upper CI ≈ 2.2).</p>
          </> : <p className="muted">No food logged in this window.</p>}
        </div>
      )}
      {waist.length > 0 && (<>
        <h2>Waist <Kind k="measured" /></h2>
        <div className="card"><LineChart points={waist.sort((a, b) => a.date.localeCompare(b.date)).map((w) => ({ x: daysBetween(waist[0]!.date, w.date), y: w.value / 2.54 }))} fmt={(v) => `${round(v, 1)}″`} /></div>
      </>)}
    </>
  );
}

// ---------- Insights ----------

const SERIES: Array<{ id: string; label: string; kind: 'reported' | 'measured' | 'calculated'; load: () => Promise<DatedValue[]> }> = [
  { id: 'sleepHours', label: 'Sleep hours', kind: 'reported', load: () => checkinSeries('sleepHours') },
  ...(['sleepQuality', 'energy', 'soreness', 'stress', 'motivation', 'fatigue'] as CheckInKey[]).map((k) => ({ id: k, label: ITEMS.find((i) => i.k === k)!.label, kind: 'reported' as const, load: () => checkinSeries(k) })),
  { id: 'restingHr', label: 'Resting HR', kind: 'measured', load: () => checkinSeries('restingHr') },
  { id: 'weight', label: 'Body weight', kind: 'measured', load: () => series('weight') },
  { id: 'kcal', label: 'Energy intake', kind: 'calculated', load: () => intakeSeries('kcal') },
  { id: 'protein', label: 'Protein intake', kind: 'calculated', load: () => intakeSeries('protein') },
  { id: 'load', label: 'Training load (sRPE)', kind: 'calculated', load: loadSeries },
];

async function intakeSeries(k: 'kcal' | 'protein'): Promise<DatedValue[]> {
  const by = new Map<string, number>();
  for (const l of await db().foodLogs.toArray()) if (l.nutrients[k] !== null) by.set(l.date, (by.get(l.date) ?? 0) + l.nutrients[k]!);
  return [...by.entries()].map(([date, value]) => ({ date, value }));
}
async function loadSeries(): Promise<DatedValue[]> {
  const by = new Map<string, number>();
  for (const a of await db().activities.toArray()) if (a.rpe != null) by.set(a.date, (by.get(a.date) ?? 0) + a.rpe * a.durationMin);
  for (const s of await db().sessions.toArray()) if (s.sessionRpe != null && s.durationMin) by.set(s.date, (by.get(s.date) ?? 0) + s.sessionRpe * s.durationMin);
  return [...by.entries()].map(([date, value]) => ({ date, value }));
}

function Insights() {
  const today = todayISO();
  const flags = useLive(async () => {
    const out: Array<{ label: string; text: string }> = [];
    let gated = 0;
    for (const s of SERIES.filter((x) => x.kind === 'reported' || x.id === 'restingHr')) {
      const r = wellnessDeviation(await s.load(), today);
      if (!r.ok) { gated++; continue; }
      if (r.value) out.push({ label: s.label, text: `${r.value.direction} than your usual for 2+ days (recent ${round(r.value.recentMean, 1)} vs baseline ${round(r.value.baselineMean, 1)} ± ${round(r.value.baselineSd, 1)}, ${r.n} baseline days)` });
    }
    return { out, gated };
  }, [today]);
  const [x, setX] = useState('sleepHours');
  const [y, setY] = useState('energy');
  const [lag, setLag] = useState(0);
  const rel = useLive(async () => relationship(await SERIES.find((s) => s.id === x)!.load(), await SERIES.find((s) => s.id === y)!.load(), lag), [x, y, lag]);
  return (
    <>
      <h2>Notable changes <Kind k="calculated" /></h2>
      <div className="card small">
        {flags?.out.length ? flags.out.map((f) => <p key={f.label}><b>{f.label}</b> is {f.text}.</p>) : <p className="muted">Nothing stands out from your own baseline.</p>}
        {flags && flags.gated > 0 && <p className="tiny muted">{flags.gated} item(s) need ≥14 days of check-ins before they can be compared to your baseline.</p>}
        <p className="tiny muted">Flagged only when the last 2 days are each ≥1.5 SD from your previous 28-day baseline. This describes a change; it is not a diagnosis or a readiness score. If something persists and worries you, talk to a doctor or athletic trainer.</p>
      </div>
      <h2>Explore a relationship</h2>
      <div className="card">
        <div className="grid2">
          <div><label>When</label><select value={x} onChange={(e) => setX(e.target.value)}>{SERIES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select></div>
          <div><label>…compare with</label><select value={y} onChange={(e) => setY(e.target.value)}>{SERIES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select></div>
        </div>
        <div className="seg" style={{ marginTop: 8 }}><button className={lag === 0 ? 'on' : ''} onClick={() => setLag(0)}>Same day</button><button className={lag === 1 ? 'on' : ''} onClick={() => setLag(1)}>Next day</button></div>
        {rel && (rel.ok ? (
          <>
            <p><b>Spearman ρ = {round(rel.value.rho, 2)}</b> ({rel.value.strength}, {rel.n} paired days)</p>
            <svg className="chart" viewBox="0 0 340 140">
              {(() => {
                const xs = rel.value.pairs.map((p) => p.x), ys = rel.value.pairs.map((p) => p.y);
                const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
                return rel.value.pairs.map((p, i) => <circle key={i} cx={10 + ((p.x - x0) / (x1 - x0 || 1)) * 320} cy={130 - ((p.y - y0) / (y1 - y0 || 1)) * 120} r="3" fill="var(--accent)" opacity=".7" />);
              })()}
            </svg>
          </>
        ) : <p className="small muted">{rel.reason}</p>)}
        <p className="tiny muted">An association, not a cause: both can be driven by something else (exams, illness, schedule). Treat it as a question to test, not an answer.</p>
      </div>
    </>
  );
}

// ---------- Data & settings ----------

async function saveFile(name: string, text: string, type: string) {
  const file = new File([text], name, { type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return true; } catch (e) { if ((e as Error).name === 'AbortError') return false; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return true;
}

function DataView() {
  const act = useAction();
  const toast = useToast();
  const settings = useSettings();
  const fileRef = useRef<HTMLInputElement>(null);
  const [targets, setTargets] = useState<Settings['targets'] | null>(null);
  const [confirmRestore, setConfirmRestore] = useState<{ data: unknown; counts: Record<string, number>; exportedAt: string } | null>(null);
  const counts = useLive(async () => ({ foods: await db().foods.count(), logs: await db().foodLogs.count(), sets: await db().sets.count(), recipes: await db().recipes.count() }));
  if (!settings) return null;
  const t = targets ?? settings.targets;

  const backup = async () => {
    const b = await exportAll();
    const ok = await saveFile(`athletic-os-backup-${todayISO()}.json`, JSON.stringify(b), 'application/json');
    if (ok) { await updateSettings({ lastBackupAt: Date.now() }); toast({ text: 'Backup created. Keep it in iCloud Drive or Files.' }); }
  };

  return (
    <>
      <h2>Backup</h2>
      <div className="card small">
        <p>Your data lives only on this device{counts ? ` (${counts.logs} food logs, ${counts.sets} sets, ${counts.recipes} recipes, ${counts.foods} foods)` : ''}. Back up weekly; a lost or reset phone loses everything not backed up.</p>
        <p className="muted">Last backup: {settings.lastBackupAt ? new Date(settings.lastBackupAt).toLocaleString() : 'never'}</p>
        <div className="grid2"><button className="primary" onClick={backup}>Back up now</button><button onClick={() => fileRef.current?.click()}>Restore…</button></div>
        <input ref={fileRef} type="file" accept="application/json,.json" style={{ display: 'none' }} onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          try {
            const data = JSON.parse(await f.text());
            setConfirmRestore({ data, counts: data.counts ?? {}, exportedAt: data.exportedAt ?? '?' });
          } catch { toast({ text: 'That file is not valid JSON', error: true }); }
        }} />
      </div>
      <h2>Export (CSV)</h2>
      <div className="card grid2">
        {([['food_log', 'Food log'], ['sets', 'Workout sets'], ['activities', 'Activities'], ['body', 'Body measurements'], ['checkins', 'Check-ins'], ['recipes', 'Recipes']] as const).map(([k, l]) => (
          <button key={k} className="small" onClick={async () => saveFile(`athletic-os-${k}-${todayISO()}.csv`, await exportCsv(k), 'text/csv')}>{l}</button>
        ))}
      </div>
      <h2>Targets</h2>
      <div className="card">
        <div className="grid4">
          {(['kcal', 'protein', 'carbs', 'fat'] as const).map((k) => <div key={k}><label>{k === 'kcal' ? 'kcal' : `${k} g`}</label><NumInput value={t[k]} inputMode="numeric" onChange={(v) => setTargets({ ...t, [k]: v ?? 0 })} /></div>)}
        </div>
        <p className="tiny muted">Macro energy: {Math.round(t.protein * 4 + t.carbs * 4 + t.fat * 9)} kcal (4/4/9). Targets are yours to set; the app does not prescribe them.</p>
        <button className="small" disabled={!targets} onClick={async () => { if (await act(() => updateSettings({ targets: t }), 'Targets saved')) setTargets(null); }}>Save targets</button>
      </div>
      <h2>Preferences</h2>
      <div className="card">
        <div className="grid2">
          <div className="field"><label>Lifting unit</label><select value={settings.loadUnit} onChange={(e) => act(() => updateSettings({ loadUnit: e.target.value as 'kg' | 'lb' }))}><option value="lb">lb</option><option value="kg">kg</option></select></div>
          <div className="field"><label>Body weight unit</label><select value={settings.bodyUnit} onChange={(e) => act(() => updateSettings({ bodyUnit: e.target.value as 'kg' | 'lb' }))}><option value="lb">lb</option><option value="kg">kg</option></select></div>
        </div>
        <div className="field"><label>Daily food budget ($)</label><NumInput value={settings.dailyBudgetCents !== null ? settings.dailyBudgetCents / 100 : null} onChange={(v) => act(() => updateSettings({ dailyBudgetCents: v === null ? null : Math.round(v * 100) }))} /></div>
        <div className="field"><label>USDA FoodData Central API key</label><input value={settings.fdcApiKey} onChange={(e) => act(() => updateSettings({ fdcApiKey: e.target.value.trim() }))} /></div>
        <p className="tiny muted">DEMO_KEY allows only a few searches per hour. A free personal key (1,000/hour) is at fdc.nal.usda.gov/api-key-signup — sign up yourself and paste it here. It is stored only on this device.</p>
      </div>
      <h2>About</h2>
      <div className="card tiny muted">
        <p>Athletic OS — personal, local-first. License AGPL-3.0-or-later.</p>
        <p>Exercise library: wger project (CC-BY-SA 3.0/4.0, CC0), authors per exercise. Food data: USDA FoodData Central (public domain); Open Food Facts (ODbL; crowdsourced, verify). Barcode decoding: zxing-wasm (MIT) / ZXing-C++ (Apache-2.0). Storage: Dexie (Apache-2.0). UI: React (MIT).</p>
        <p>Nothing here is medical advice. Analytics are descriptive and labeled by type: measured, reported, calculated, estimate, suggestion.</p>
      </div>
      {confirmRestore && (
        <Sheet title="Replace all data?" onClose={() => setConfirmRestore(null)}>
          <p>This replaces <b>everything</b> on this device with the backup from {confirmRestore.exportedAt}.</p>
          <p className="small muted">{Object.entries(confirmRestore.counts).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join(' · ')}</p>
          <p className="small warn">Current data not in the backup will be lost. Make a backup first if unsure.</p>
          <div className="row"><button onClick={backup}>Back up current first</button>
            <button className="primary grow" onClick={async () => { const ok = await act(() => restoreAll(confirmRestore.data), 'Restored'); if (ok !== undefined) { setConfirmRestore(null); location.reload(); } }}>Replace</button></div>
        </Sheet>
      )}
    </>
  );
}
