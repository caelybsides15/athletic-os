import { useEffect, useMemo, useState } from 'react';
import { db, type Activity, type ActivityType, type Exercise, type PlannedExercise, type Program, type SessionExercise, type SetLog } from '../../db/schema';
import { uuidv7 } from '../../db/ids';
import { loadSummary } from '../../domain/analytics';
import {
  bestE1rm, repMaxTable, setE1rm, type Laterality, type LoadType, type ProgressionSuggestion,
} from '../../domain/training';
import { fmtLoad, kgTo, loadToKg, round, todayISO, type LoadUnit } from '../../domain/units';
import {
  activeProgram, addExerciseToSession, addSet, createExercise, deleteSession, deleteSet, finishSession, lastPerformance,
  openSession, removeSessionExercise, restoreSet, toggleSetDone, saveActivity, saveProgram, startSession, swapExercise, toSetInput,
  updateExercise, updateSet, type FinishResult,
} from '../../services/training';
import { go } from '../App';
import { Kind, LineChart, NumInput, Sheet, useAction, useLive, useSettings, useToast } from '../kit';

const LOAD_TYPES: Array<[LoadType, string]> = [
  ['barbell', 'Barbell (total load)'], ['dumbbell', 'Dumbbell / kettlebell (per hand)'], ['machine', 'Machine / cable (stack value)'],
  ['bodyweight', 'Bodyweight'], ['weighted_bodyweight', 'Bodyweight + added load'], ['assisted_bodyweight', 'Assisted (subtract assistance)'],
];
const ACT_TYPES: Array<[ActivityType, string]> = [['wrestling', 'Wrestling'], ['bjj', 'BJJ'], ['run', 'Run'], ['conditioning', 'Conditioning'], ['sport', 'Sport'], ['other', 'Other']];

export function TrainScreen({ sub }: { sub: string }) {
  const [kind, id] = sub.split('/');
  if (kind === 'session' && id) return <SessionView id={id} />;
  if (kind === 'exercise' && id) return <ExerciseDetail id={id} />;
  if (kind === 'programs') return <Programs />;
  return <TrainHome />;
}

// ---------- Home ----------

function TrainHome() {
  const act = useAction();
  const program = useLive(activeProgram);
  const open = useLive(openSession);
  const sessions = useLive(() => db().sessions.orderBy('startedAt').reverse().limit(30).toArray()) ?? [];
  const activities = useLive(() => db().activities.orderBy('date').reverse().limit(30).toArray()) ?? [];
  const today = todayISO();
  const load = useLive(async () => {
    const acts = await db().activities.toArray();
    const ses = (await db().sessions.toArray()).filter((s) => s.endedAt && s.sessionRpe != null && s.durationMin);
    return loadSummary([
      ...acts.filter((a) => a.rpe != null).map((a) => ({ date: a.date, rpe: a.rpe!, minutes: a.durationMin })),
      ...ses.map((s) => ({ date: s.date, rpe: s.sessionRpe!, minutes: s.durationMin! })),
    ], today);
  });
  const [activity, setActivity] = useState<Partial<Activity> | null>(null);
  const [picker, setPicker] = useState(false);

  const start = async (dayId?: string) => {
    const s = await act(() => startSession(program && dayId ? { programId: program.id, dayId } : {}));
    if (s) go('train', `session/${s.id}`);
  };
  const history = [
    ...sessions.filter((s) => s.endedAt).map((s) => ({ date: s.date, at: s.startedAt, key: s.id, label: s.dayName, sub: `${s.durationMin ?? '?'} min${s.sessionRpe != null ? ` · RPE ${s.sessionRpe}` : ''}`, onClick: () => go('train', `session/${s.id}`) })),
    ...activities.map((a) => ({ date: a.date, at: a.createdAt, key: a.id, label: a.label || ACT_TYPES.find((t) => t[0] === a.type)?.[1] || a.type, sub: `${a.durationMin} min${a.rpe != null ? ` · RPE ${a.rpe}` : ''}${a.distanceM ? ` · ${round(a.distanceM / 1609.344, 2)} mi` : ''}`, onClick: () => setActivity(a) })),
  ].sort((a, b) => b.date.localeCompare(a.date) || b.at - a.at);

  return (
    <>
      <h1>Train</h1>
      {open && (
        <div className="card row between">
          <div><b>{open.dayName}</b><div className="small muted">In progress</div></div>
          <button className="primary" onClick={() => go('train', `session/${open.id}`)}>Resume</button>
        </div>
      )}
      {!open && program && (
        <div className="card">
          <div className="row between"><b>{program.name}</b><button className="small" onClick={() => go('train', 'programs')}>Edit</button></div>
          <div className="stack" style={{ marginTop: 8 }}>
            {program.days.map((d, i) => (
              <div key={d.id} className="row between">
                <span>{d.name} {i === program.nextDayIndex && <span className="tag suggestion">Next</span>}</span>
                <button className={i === program.nextDayIndex ? 'primary' : ''} onClick={() => start(d.id)}>Start</button>
              </div>
            ))}
          </div>
        </div>
      )}
      {!open && !program && (
        <div className="card"><p>No program yet.</p><button className="primary" onClick={() => go('train', 'programs')}>Create a program</button></div>
      )}
      <div className="grid3">
        {!open && <button onClick={() => start()}>Empty workout</button>}
        <button onClick={() => setActivity({ date: today, type: 'bjj', durationMin: 60, rpe: null })}>Log activity</button>
        <button onClick={() => setPicker(true)}>Exercises</button>
      </div>
      {load && (
        <>
          <h2>Training load <Kind k="calculated" /></h2>
          <div className="card small">
            <div className="row between"><span>Last 7 days</span><b>{Math.round(load.last7)} AU · {load.sessions7} sessions</b></div>
            <div className="row between"><span>Weekly average (last 4 weeks)</span><b>{Math.round(load.avgWeekly28)} AU</b></div>
            <p className="tiny muted">Session RPE × minutes (Foster). Sessions without an RPE are not counted. Descriptive only — not a fatigue or injury-risk score.</p>
          </div>
        </>
      )}
      <h2>History</h2>
      <div className="card list">
        {history.length === 0 && <div className="empty">Nothing logged yet</div>}
        {history.slice(0, 40).map((h) => (
          <div key={h.key} className="item" onClick={h.onClick} role="button">
            <span className="small muted" style={{ width: 84 }}>{h.date}</span>
            <span className="grow"><b>{h.label}</b><div className="small muted">{h.sub}</div></span>
            <span className="muted">›</span>
          </div>
        ))}
      </div>
      {activity && <ActivitySheet initial={activity} onClose={() => setActivity(null)} />}
      {picker && <ExercisePicker title="Exercises" onPick={(e) => { setPicker(false); go('train', `exercise/${e.id}`); }} onClose={() => setPicker(false)} />}
    </>
  );
}

function ActivitySheet({ initial, onClose }: { initial: Partial<Activity>; onClose: () => void }) {
  const act = useAction();
  const toast = useToast();
  const [a, setA] = useState<Partial<Activity>>(initial);
  const [miles, setMiles] = useState<number | null>(initial.distanceM ? round(initial.distanceM / 1609.344, 2) : null);
  const save = async () => {
    const ok = await act(() => saveActivity({
      id: a.id, date: a.date ?? todayISO(), type: a.type ?? 'other', label: a.label ?? '', durationMin: a.durationMin ?? 0, rpe: a.rpe ?? null,
      distanceM: miles ? miles * 1609.344 : null, rounds: a.rounds ?? null, notes: a.notes ?? '',
    }), 'Activity saved');
    if (ok) onClose();
  };
  return (
    <Sheet title={a.id ? 'Edit activity' : 'Log activity'} onClose={onClose}>
      <div className="seg">{ACT_TYPES.map(([t, l]) => <button key={t} className={a.type === t ? 'on' : ''} onClick={() => setA({ ...a, type: t })}>{l}</button>)}</div>
      <div className="grid2">
        <div className="field"><label>Date</label><input type="date" value={a.date} onChange={(e) => setA({ ...a, date: e.target.value })} /></div>
        <div className="field"><label>Minutes</label><NumInput value={a.durationMin ?? null} onChange={(v) => setA({ ...a, durationMin: v ?? undefined })} inputMode="numeric" /></div>
      </div>
      <div className="field">
        <label>Session RPE (0 rest – 10 maximal), rated ~30 min after</label>
        <div className="dots ten">{[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((r) => <button key={r} className={a.rpe === r ? 'on' : ''} onClick={() => setA({ ...a, rpe: r })}>{r}</button>)}</div>
      </div>
      {a.type === 'run' && <div className="field"><label>Distance (mi)</label><NumInput value={miles} onChange={setMiles} /></div>}
      {(a.type === 'wrestling' || a.type === 'bjj') && <div className="field"><label>Live rounds (optional)</label><NumInput value={a.rounds ?? null} onChange={(v) => setA({ ...a, rounds: v })} inputMode="numeric" /></div>}
      <div className="field"><label>Label (optional)</label><input value={a.label ?? ''} placeholder="e.g. Club practice, open mat" onChange={(e) => setA({ ...a, label: e.target.value })} /></div>
      <div className="field"><label>Notes</label><textarea value={a.notes ?? ''} onChange={(e) => setA({ ...a, notes: e.target.value })} /></div>
      <div className="row">
        <button className="primary grow" onClick={save}>Save</button>
        {a.id && <button className="danger" onClick={async () => {
          const prev = await db().activities.get(a.id!);
          await db().activities.delete(a.id!);
          toast({ text: 'Activity deleted', undo: async () => { if (prev) await db().activities.put(prev); } });
          onClose();
        }}>Delete</button>}
      </div>
    </Sheet>
  );
}

// ---------- Exercise picker ----------

export function ExercisePicker({ title, onPick, onClose }: { title: string; onPick: (e: Exercise) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const all = useLive(() => db().exercises.filter((e) => !e.archived).toArray()) ?? [];
  const usage = useLive(async () => {
    const m = new Map<string, number>();
    for (const s of await db().sessionExercises.toArray()) m.set(s.exerciseId, (m.get(s.exerciseId) ?? 0) + 1);
    return m;
  }) ?? new Map<string, number>();
  const list = useMemo(() => {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    return all
      .filter((e) => terms.every((t) => `${e.name} ${e.category} ${e.primaryMuscles.join(' ')} ${e.equipment.join(' ')}`.toLowerCase().includes(t)))
      .sort((a, b) => (usage.get(b.id) ?? 0) - (usage.get(a.id) ?? 0) || (a.source === 'custom' ? -1 : 0) - (b.source === 'custom' ? -1 : 0) || a.name.localeCompare(b.name))
      .slice(0, 60);
  }, [all, q, usage]);
  if (creating) return <ExerciseEditor initialName={q} onClose={() => setCreating(false)} onSaved={onPick} />;
  return (
    <Sheet title={title} onClose={onClose}>
      <input autoFocus placeholder="Search exercises, muscles, equipment" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="list" style={{ marginTop: 8 }}>
        {list.map((e) => (
          <div key={e.id} className="item" role="button" onClick={() => onPick(e)}>
            <span className="grow">
              <b>{e.name}</b>
              <div className="tiny muted">{e.category} · {LOAD_TYPES.find((l) => l[0] === e.loadType)?.[1]}{e.laterality === 'unilateral' ? ' · unilateral' : ''}{usage.get(e.id) ? ` · used ${usage.get(e.id)}×` : ''}</div>
            </span>
          </div>
        ))}
        {list.length === 0 && <div className="empty">No match</div>}
      </div>
      <button className="block" style={{ marginTop: 8 }} onClick={() => setCreating(true)}>+ Create custom exercise{q ? ` “${q}”` : ''}</button>
      <p className="tiny muted">Exercise library from the wger project (CC-BY-SA / CC0; authors listed per exercise).</p>
    </Sheet>
  );
}

function ExerciseEditor({ initialName = '', existing, onClose, onSaved }: { initialName?: string; existing?: Exercise; onClose: () => void; onSaved?: (e: Exercise) => void }) {
  const act = useAction();
  const [e, setE] = useState<Partial<Exercise>>(existing ?? { name: initialName, category: 'Other', loadType: 'barbell', laterality: 'bilateral', primaryMuscles: [] });
  const [muscles, setMuscles] = useState((existing?.primaryMuscles ?? []).join(', '));
  const all = useLive(() => db().exercises.toArray()) ?? [];
  const save = async () => {
    if (!e.name?.trim()) return;
    const patch = { ...e, name: e.name.trim(), primaryMuscles: muscles.split(',').map((s) => s.trim()).filter(Boolean) };
    if (existing) {
      await act(() => updateExercise(existing.id, patch), 'Saved — past sessions keep their logged details');
      onClose();
    } else {
      const ex = await act(() => createExercise(patch as Exercise));
      if (ex) onSaved?.(ex);
    }
  };
  return (
    <Sheet title={existing ? 'Edit exercise' : 'New exercise'} onClose={onClose}>
      <div className="field"><label>Name</label><input value={e.name ?? ''} onChange={(x) => setE({ ...e, name: x.target.value })} /></div>
      <div className="field"><label>How load is recorded</label>
        <select value={e.loadType} onChange={(x) => setE({ ...e, loadType: x.target.value as LoadType })}>{LOAD_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      </div>
      <div className="grid2">
        <div className="field"><label>Sides</label>
          <select value={e.laterality} onChange={(x) => setE({ ...e, laterality: x.target.value as Laterality })}><option value="bilateral">Both together</option><option value="unilateral">One side at a time</option></select>
        </div>
        <div className="field"><label>Category</label><input value={e.category ?? ''} onChange={(x) => setE({ ...e, category: x.target.value })} /></div>
      </div>
      <div className="field"><label>Primary muscles (comma separated)</label><input value={muscles} placeholder="Chest, Triceps" onChange={(x) => setMuscles(x.target.value)} /></div>
      <div className="field"><label>Variation of (optional)</label>
        <select value={e.variationOf ?? ''} onChange={(x) => setE({ ...e, variationOf: x.target.value || null })}>
          <option value="">—</option>
          {all.filter((x) => x.id !== existing?.id && (x.source === 'custom' || x.id === e.variationOf)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          {e.variationOf && !all.some((x) => x.id === e.variationOf) && <option value={e.variationOf}>(missing)</option>}
        </select>
      </div>
      <button className="primary block" onClick={save}>Save</button>
    </Sheet>
  );
}

// ---------- Live session ----------

function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}
const mmss = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

function SessionView({ id }: { id: string }) {
  const act = useAction();
  const session = useLive(() => db().sessions.get(id), [id]);
  const ses = useLive(() => db().sessionExercises.where('sessionId').equals(id).sortBy('order'), [id]) ?? [];
  const sets = useLive(() => db().sets.where('sessionId').equals(id).toArray(), [id]) ?? [];
  const [adding, setAdding] = useState(false);
  const [swapFor, setSwapFor] = useState<SessionExercise | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [result, setResult] = useState<(FinishResult & { prs: string[] }) | null>(null);
  const now = useNow();
  if (session === undefined) return <p className="muted">Loading…</p>;
  if (session === null || !session) return <p>Session not found. <a href="#/train">Back</a></p>;
  const lastDone = Math.max(0, ...sets.filter((s) => s.done).map((s) => s.updatedAt));
  const open = session.endedAt === null;

  return (
    <>
      <div className="row between">
        <button className="small" onClick={() => go('train')}>‹ Train</button>
        <span className="small muted">{open ? `${mmss(now - session.startedAt)}${lastDone ? ` · rest ${mmss(now - lastDone)}` : ''}` : session.date}</span>
      </div>
      <h1>{session.dayName}</h1>
      {ses.map((se) => (
        <ExerciseBlock key={se.id} se={se} sets={sets.filter((s) => s.sessionExerciseId === se.id).sort((a, b) => a.order - b.order)} onSwap={() => setSwapFor(se)} />
      ))}
      {ses.length === 0 && <div className="empty">Add your first exercise</div>}
      <button className="block" onClick={() => setAdding(true)}>+ Add exercise</button>
      <div style={{ height: 12 }} />
      {open ? (
        <button className="primary block" onClick={() => setFinishing(true)}>Finish session</button>
      ) : (
        <div className="card small">
          <div>Finished · {session.durationMin} min{session.sessionRpe != null ? ` · RPE ${session.sessionRpe}` : ''}</div>
          {session.notes && <p>{session.notes}</p>}
          <div className="row" style={{ marginTop: 8 }}>
            <button className="small" onClick={() => setFinishing(true)}>Edit RPE / notes</button>
            <button className="small danger" onClick={async () => { if (confirm('Delete this whole session? This cannot be undone.')) { await deleteSession(id); go('train'); } }}>Delete session</button>
          </div>
        </div>
      )}
      {adding && <ExercisePicker title="Add exercise" onClose={() => setAdding(false)} onPick={async (e) => {
        setAdding(false);
        const se = await act(() => addExerciseToSession(id, e.id));
        if (se) {
          const last = await lastPerformance(e.id, id);
          const n = last.length ? Math.min(last.length, 6) : 3;
          for (let i = 0; i < n; i++) await addSet(se.id, { loadValue: last[i]?.loadValue ?? last[0]?.loadValue ?? null, loadUnit: last[i]?.loadUnit });
        }
      }} />}
      {swapFor && <ExercisePicker title={`Swap ${swapFor.exerciseName}`} onClose={() => setSwapFor(null)} onPick={async (e) => { setSwapFor(null); await act(() => swapExercise(swapFor.id, e.id), `Swapped to ${e.name}`); }} />}
      {finishing && <FinishSheet sessionId={id} initialRpe={session.sessionRpe} initialNotes={session.notes} onClose={() => setFinishing(false)} onDone={(r) => { setFinishing(false); if (open) setResult(r); }} />}
      {result && <ResultSheet result={result} onClose={() => { setResult(null); go('train'); }} />}
    </>
  );
}

function ExerciseBlock({ se, sets, onSwap }: { se: SessionExercise; sets: SetLog[]; onSwap: () => void }) {
  const act = useAction();
  const toast = useToast();
  const settings = useSettings();
  const last = useLive(() => lastPerformance(se.exerciseId, se.sessionId), [se.exerciseId, se.sessionId]) ?? [];
  const [menu, setMenu] = useState(false);
  const unit: LoadUnit = sets[0]?.loadUnit ?? settings?.loadUnit ?? 'lb';
  const lt = se.loadType;
  const loadLabel = lt === 'dumbbell' ? `${unit}/hand` : lt === 'assisted_bodyweight' ? `assist ${unit}` : lt === 'weighted_bodyweight' ? `+${unit}` : lt === 'bodyweight' ? '' : unit;
  const lastText = last.length
    ? last.map((s) => `${s.loadValue !== null && lt !== 'bodyweight' ? `${round(kgTo(loadToKg(s.loadValue, s.loadUnit), unit), 1)}×` : ''}${s.reps ?? '?'}${s.side ? s.side : ''}${s.rir !== null ? `@${s.rir}` : ''}`).join(', ')
    : 'First time';
  const target = se.repMin != null ? `${sets.length}×${se.repMin}–${se.repMax}${se.targetRir != null ? ` @ ${se.targetRir} RIR` : ''}` : null;
  const needsBw = (lt === 'bodyweight' || lt === 'weighted_bodyweight' || lt === 'assisted_bodyweight') && sets.some((s) => s.bodyweightKg === null);

  return (
    <div className="card">
      <div className="row between">
        <div className="grow" onClick={() => go('train', `exercise/${se.exerciseId}`)} role="button">
          <b>{se.exerciseName}</b>
          {se.replacesExerciseId && <span className="tag" style={{ marginLeft: 6 }}>swapped</span>}
          <div className="small muted ellipsis">Last: {lastText}</div>
          {target && <div className="small muted">Target {target}</div>}
        </div>
        <button className="small" onClick={() => setMenu(!menu)} aria-label="Exercise options">⋯</button>
      </div>
      {menu && (
        <div className="row wrap" style={{ margin: '8px 0' }}>
          <button className="small" onClick={() => { setMenu(false); onSwap(); }}>Swap</button>
          <button className="small" onClick={async () => {
            setMenu(false);
            const next: LoadUnit = unit === 'lb' ? 'kg' : 'lb';
            for (const s of sets) if (!s.done) await updateSet(s.id, { loadUnit: next, loadValue: s.loadValue === null ? null : round(kgTo(loadToKg(s.loadValue, s.loadUnit), next), 1) });
          }}>Use {unit === 'lb' ? 'kg' : 'lb'}</button>
          <button className="small danger" onClick={async () => { setMenu(false); if (confirm(`Remove ${se.exerciseName} and its sets from this session?`)) await removeSessionExercise(se.id); }}>Remove</button>
        </div>
      )}
      {needsBw && <p className="tiny warn">No weigh-in within 7 days — effective load and e1RM for this bodyweight exercise are unknown. Log your weight in Body.</p>}
      <table className="settable" style={{ marginTop: 6 }}>
        <thead><tr><th>Set</th>{lt !== 'bodyweight' && <th>{loadLabel}</th>}<th>Reps</th><th>RIR</th>{se.laterality === 'unilateral' && <th>Side</th>}<th /></tr></thead>
        <tbody>
          {sets.map((s, i) => (
            <tr key={s.id} className={s.done ? 'done' : ''}>
              <td className="idx" onClick={async () => {
                const order: SetLog['kind'][] = ['working', 'warmup', 'drop', 'failure'];
                await updateSet(s.id, { kind: order[(order.indexOf(s.kind) + 1) % order.length] });
              }} role="button" aria-label="Change set type">{s.kind === 'warmup' ? 'W' : s.kind === 'drop' ? 'D' : s.kind === 'failure' ? 'F' : i + 1 - sets.slice(0, i).filter((x) => x.kind === 'warmup').length}</td>
              {lt !== 'bodyweight' && <td><NumInput ariaLabel="Load" value={s.loadValue} onChange={(v) => act(() => updateSet(s.id, { loadValue: v }))} onCommit={(v) => act(async () => {
                // on leaving the field, carry the load down to later sets that are still empty (straight sets)
                for (const later of sets.slice(i + 1)) if (!later.done && later.loadValue === null && v !== null) await updateSet(later.id, { loadValue: v, loadUnit: s.loadUnit });
              })} /></td>}
              <td><NumInput ariaLabel="Reps" inputMode="numeric" value={s.reps} placeholder={last[i]?.reps != null ? String(last[i]!.reps) : se.repMin != null ? `${se.repMin}-${se.repMax}` : ''} onChange={(v) => act(() => updateSet(s.id, { reps: v }))} /></td>
              <td><NumInput ariaLabel="Reps in reserve" inputMode="numeric" value={s.rir} placeholder="–" onChange={(v) => act(() => updateSet(s.id, { rir: v }))} /></td>
              {se.laterality === 'unilateral' && <td><button className="small" style={{ minWidth: 40 }} onClick={() => updateSet(s.id, { side: s.side === null ? 'L' : s.side === 'L' ? 'R' : null })}>{s.side ?? '–'}</button></td>}
              <td>
                <button className={`check ${s.done ? 'on' : ''}`} aria-label={s.done ? 'Mark not done' : 'Mark done'} onClick={async () => {
                  const ok = await act(() => toggleSetDone(s.id, last[i]?.reps ?? null));
                  if (ok === false) toast({ text: 'Enter reps first', error: true });
                }}>✓</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row" style={{ marginTop: 6 }}>
        <button className="small grow" onClick={() => act(() => addSet(se.id))}>+ Set</button>
        {sets.length > 0 && <button className="small" onClick={async () => {
          const s = await deleteSet(sets[sets.length - 1]!.id);
          if (s) toast({ text: 'Set removed', undo: () => restoreSet(s) });
        }}>− Set</button>}
      </div>
      {se.order === 0 && <p className="tiny muted">Tap the set number for warm-up (W) / drop (D) / failure (F). RIR = reps you could still have done. ✓ with empty reps repeats last time's reps.</p>}
    </div>
  );
}

function FinishSheet({ sessionId, initialRpe, initialNotes, onClose, onDone }: { sessionId: string; initialRpe: number | null; initialNotes: string; onClose: () => void; onDone: (r: FinishResult & { prs: string[] }) => void }) {
  const act = useAction();
  const [rpe, setRpe] = useState<number | null>(initialRpe);
  const [notes, setNotes] = useState(initialNotes);
  return (
    <Sheet title="Finish session" onClose={onClose}>
      <div className="field">
        <label>How hard was the whole session? (RPE 1–10)</label>
        <div className="dots ten">{[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((r) => <button key={r} className={rpe === r ? 'on' : ''} onClick={() => setRpe(r)}>{r}</button>)}</div>
      </div>
      <div className="field"><label>Notes</label><textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
      <button className="primary block" onClick={async () => {
        // PRs: compare this session's best e1RM per exercise against all earlier sessions
        const before = await db().sets.where('sessionId').equals(sessionId).toArray();
        const r = await act(() => finishSession(sessionId, { sessionRpe: rpe, notes }));
        if (!r) return;
        const prs: string[] = [];
        const ses = await db().sessionExercises.where('sessionId').equals(sessionId).toArray();
        for (const se of ses) {
          const ctx = { loadType: se.loadType, laterality: se.laterality };
          const mine = before.filter((s) => s.sessionExerciseId === se.id && s.done).map((s) => ({ date: s.date, set: toSetInput(s) }));
          const older = (await db().sets.where('exerciseId').equals(se.exerciseId).toArray()).filter((s) => s.done && s.sessionId !== sessionId).map((s) => ({ date: s.date, set: toSetInput(s) }));
          const a = bestE1rm(mine, ctx);
          const b = bestE1rm(older, ctx);
          if (a && older.length && (!b || a.valueKg > b.valueKg + 0.01)) prs.push(`${se.exerciseName}: best estimated 1RM ${fmtLoad(a.valueKg, before[0]?.loadUnit ?? 'lb')}${b ? ` (was ${fmtLoad(b.valueKg, before[0]?.loadUnit ?? 'lb')})` : ''}`);
        }
        onDone({ ...r, prs });
      }}>Finish</button>
    </Sheet>
  );
}

function suggestionText(s: ProgressionSuggestion, unit: LoadUnit) {
  switch (s.kind) {
    case 'increase': return `Try ${fmtLoad(s.toKg, unit)} next time (from ${fmtLoad(s.fromKg, unit)}).`;
    case 'add_reps': return s.atKg !== null ? `Keep ${fmtLoad(s.atKg, unit)} and add reps.` : 'Add reps.';
    case 'hold_or_reduce': return s.atKg !== null ? `Hold ${fmtLoad(s.atKg, unit)} or reduce slightly.` : 'Hold or reduce.';
    case 'insufficient_data': return 'Not enough history yet.';
  }
}

function ResultSheet({ result, onClose }: { result: FinishResult & { prs: string[] }; onClose: () => void }) {
  const settings = useSettings();
  const unit = settings?.loadUnit ?? 'lb';
  return (
    <Sheet title="Session summary" onClose={onClose}>
      <p>{result.session.durationMin} min{result.session.sessionRpe != null ? ` · RPE ${result.session.sessionRpe}` : ''}</p>
      {result.prs.length > 0 && (<><h2>New bests <Kind k="estimate" /></h2>{result.prs.map((p) => <p key={p} className="good small">★ {p}</p>)}</>)}
      <h2>Next time <Kind k="suggestion" /></h2>
      {result.changes.length === 0 && <p className="small muted">No programmed rep ranges in this session, so no progression suggestions.</p>}
      {result.changes.map((c) => (
        <div key={c.exerciseId} className="card small">
          <b>{c.name}</b>
          <div>{suggestionText(c.suggestion, unit)}</div>
          <div className="tiny muted">{c.suggestion.reason}</div>
        </div>
      ))}
      <p className="tiny muted">Suggestions use double progression (2 sessions at the top of the rep range at planned effort). They are never applied automatically.</p>
      <button className="primary block" onClick={onClose}>Done</button>
    </Sheet>
  );
}

// ---------- Exercise detail ----------

function ExerciseDetail({ id }: { id: string }) {
  const settings = useSettings();
  const unit = settings?.loadUnit ?? 'lb';
  const ex = useLive(() => db().exercises.get(id), [id]);
  const data = useLive(async () => {
    const sets = (await db().sets.where('exerciseId').equals(id).toArray()).filter((s) => s.done);
    const ses = new Map((await db().sessionExercises.where('exerciseId').equals(id).toArray()).map((s) => [s.id, s]));
    return sets.map((s) => ({ s, se: ses.get(s.sessionExerciseId) }));
  }, [id]) ?? [];
  const [editing, setEditing] = useState(false);
  if (!ex) return <p className="muted">Loading…</p>;
  // History uses the load type that was in effect when each set was logged.
  const byDate = new Map<string, typeof data>();
  for (const d of data) byDate.set(d.s.date, [...(byDate.get(d.s.date) ?? []), d]);
  const dates = [...byDate.keys()].sort();
  const e1 = dates.map((date, i) => {
    const vals = byDate.get(date)!.map((d) => setE1rm(toSetInput(d.s), { loadType: d.se?.loadType ?? ex.loadType, laterality: d.se?.laterality ?? ex.laterality })).filter((v): v is number => v !== null);
    return vals.length ? { x: i, y: kgTo(Math.max(...vals), unit), date } : null;
  }).filter((p): p is { x: number; y: number; date: string } => !!p);
  const ctx = { loadType: ex.loadType, laterality: ex.laterality };
  const table = repMaxTable(data.filter((d) => (d.se?.loadType ?? ex.loadType) === ex.loadType).map((d) => ({ date: d.s.date, set: toSetInput(d.s) })), ctx);

  return (
    <>
      <button className="small" onClick={() => history.back()}>‹ Back</button>
      <h1>{ex.name}</h1>
      <p className="small muted">{ex.category} · {LOAD_TYPES.find((l) => l[0] === ex.loadType)?.[1]}{ex.laterality === 'unilateral' ? ' · unilateral' : ''}{ex.primaryMuscles.length ? ` · ${ex.primaryMuscles.join(', ')}` : ''}</p>
      <button className="small" onClick={() => setEditing(true)}>Edit exercise</button>
      <h2>Estimated 1RM per session <Kind k="estimate" /></h2>
      <div className="card">
        {ex.loadType === 'machine' ? <p className="small muted">Not estimated for machines and cables: stack numbers are not true loads.</p> : <LineChart points={e1} />}
        <p className="tiny muted">Epley formula with reps in reserve added; only sets with ≤10 reps to failure. Typical error ±5–10 %. Compare within this exercise only.</p>
      </div>
      <h2>Rep maxes <Kind k="measured" /></h2>
      <div className="card">
        {table.size === 0 ? <div className="empty small">No completed sets yet</div> : (
          <table className="settable small"><tbody>
            {[...table.values()].slice(0, 12).map((p) => <tr key={p.reps}><td style={{ textAlign: 'left' }}>{p.reps} rep{p.reps === 1 ? '' : 's'}</td><td>{fmtLoad(p.valueKg, unit)}{ex.loadType === 'dumbbell' ? ' /hand' : ''}</td><td className="muted">{p.date}</td></tr>)}
          </tbody></table>
        )}
      </div>
      <h2>Log</h2>
      <div className="card list">
        {dates.slice().reverse().slice(0, 30).map((d) => (
          <div key={d} className="item small">
            <span className="muted" style={{ width: 84 }}>{d}</span>
            <span className="grow">{byDate.get(d)!.sort((a, b) => a.s.order - b.s.order).map(({ s }) => `${s.loadValue !== null ? `${s.loadValue}${s.loadUnit}×` : ''}${s.reps}${s.side ?? ''}${s.rir !== null ? `@${s.rir}` : ''}${s.kind === 'warmup' ? 'w' : ''}`).join(', ')}</span>
          </div>
        ))}
        {dates.length === 0 && <div className="empty">No history</div>}
      </div>
      {ex.source === 'wger' && <p className="tiny muted">Exercise data: wger project, {ex.license}{ex.licenseAuthor ? `, by ${ex.licenseAuthor}` : ''}.</p>}
      {editing && <ExerciseEditor existing={ex} onClose={() => setEditing(false)} />}
    </>
  );
}

// ---------- Programs ----------

function Programs() {
  const act = useAction();
  const programs = useLive(() => db().programs.toArray()) ?? [];
  const exercises = useLive(async () => new Map((await db().exercises.toArray()).map((e) => [e.id, e]))) ?? new Map<string, Exercise>();
  const settings = useSettings();
  const [edit, setEdit] = useState<Program | null>(null);
  const [pickFor, setPickFor] = useState<string | null>(null);
  const unit = settings?.loadUnit ?? 'lb';

  const blank = (): Program => ({ id: uuidv7(), name: 'My program', active: programs.length === 0, nextDayIndex: 0, createdAt: Date.now(), updatedAt: Date.now(), days: [{ id: uuidv7(), name: 'Day A', exercises: [] }] });
  const incFor = (e: Exercise) => {
    const i = settings?.increments;
    if (!i) return 2.5;
    return e.loadType === 'dumbbell' ? i.dumbbell : e.loadType === 'machine' ? i.machine : e.loadType.endsWith('bodyweight') ? i.weighted : i.barbell;
  };
  const updDay = (dayId: string, f: (d: Program['days'][number]) => Program['days'][number]) => setEdit((p) => p && { ...p, days: p.days.map((d) => (d.id === dayId ? f(d) : d)) });
  const updPe = (dayId: string, peId: string, patch: Partial<PlannedExercise>) => updDay(dayId, (d) => ({ ...d, exercises: d.exercises.map((x) => (x.id === peId ? { ...x, ...patch } : x)) }));

  if (edit) {
    return (
      <>
        <button className="small" onClick={() => setEdit(null)}>‹ Programs</button>
        <h1>Edit program</h1>
        <div className="field"><label>Name</label><input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></div>
        <label className="row" style={{ color: 'var(--text)' }}><input type="checkbox" style={{ width: 22, minHeight: 22 }} checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Active program</label>
        {edit.days.map((d, di) => (
          <div key={d.id} className="card">
            <div className="row">
              <input value={d.name} onChange={(e) => updDay(d.id, (x) => ({ ...x, name: e.target.value }))} aria-label="Day name" />
              <button className="small danger" onClick={() => setEdit({ ...edit, days: edit.days.filter((x) => x.id !== d.id), nextDayIndex: 0 })}>Delete</button>
            </div>
            {d.exercises.map((pe, i) => (
              <div key={pe.id} style={{ borderTop: '1px solid var(--line)', marginTop: 8, paddingTop: 8 }}>
                <div className="row between"><b className="small">{i + 1}. {exercises.get(pe.exerciseId)?.name ?? '?'}</b>
                  <span className="row">
                    <button className="small" disabled={i === 0} onClick={() => updDay(d.id, (x) => { const ex = [...x.exercises]; [ex[i - 1], ex[i]] = [ex[i]!, ex[i - 1]!]; return { ...x, exercises: ex }; })}>↑</button>
                    <button className="small danger" onClick={() => updDay(d.id, (x) => ({ ...x, exercises: x.exercises.filter((y) => y.id !== pe.id) }))}>✕</button>
                  </span>
                </div>
                <div className="grid4 small" style={{ marginTop: 4 }}>
                  <div><label>Sets</label><NumInput value={pe.sets} inputMode="numeric" onChange={(v) => updPe(d.id, pe.id, { sets: v ?? 1 })} /></div>
                  <div><label>Reps min</label><NumInput value={pe.repMin} inputMode="numeric" onChange={(v) => updPe(d.id, pe.id, { repMin: v ?? 1 })} /></div>
                  <div><label>Reps max</label><NumInput value={pe.repMax} inputMode="numeric" onChange={(v) => updPe(d.id, pe.id, { repMax: v ?? 1 })} /></div>
                  <div><label>RIR</label><NumInput value={pe.targetRir} inputMode="numeric" onChange={(v) => updPe(d.id, pe.id, { targetRir: v })} /></div>
                </div>
                <div className="row small" style={{ marginTop: 4 }}><span className="muted">Increment ({unit}{exercises.get(pe.exerciseId)?.loadType === 'dumbbell' ? '/hand' : ''})</span>
                  <NumInput value={round(kgTo(pe.incrementKg, unit), 2)} onChange={(v) => updPe(d.id, pe.id, { incrementKg: v === null ? 0 : loadToKg(v, unit) })} className="grow" />
                </div>
              </div>
            ))}
            <button className="small block" style={{ marginTop: 8 }} onClick={() => setPickFor(d.id)}>+ Exercise</button>
            {di === edit.nextDayIndex && <p className="tiny muted">Next up</p>}
          </div>
        ))}
        <button className="block" onClick={() => setEdit({ ...edit, days: [...edit.days, { id: uuidv7(), name: `Day ${String.fromCharCode(65 + edit.days.length)}`, exercises: [] }] })}>+ Day</button>
        <div style={{ height: 10 }} />
        <button className="primary block" onClick={async () => {
          const bad = edit.days.flatMap((d) => d.exercises).find((pe) => pe.repMin > pe.repMax || pe.sets < 1);
          if (bad) { await act(async () => { throw new Error('Each exercise needs ≥1 set and reps min ≤ reps max'); }); return; }
          if (await act(() => saveProgram({ ...edit, nextDayIndex: Math.min(edit.nextDayIndex, Math.max(0, edit.days.length - 1)) }), 'Program saved') !== undefined) setEdit(null);
        }}>Save program</button>
        {pickFor && <ExercisePicker title="Add to day" onClose={() => setPickFor(null)} onPick={(e) => {
          updDay(pickFor, (d) => ({ ...d, exercises: [...d.exercises, { id: uuidv7(), exerciseId: e.id, sets: 3, repMin: 8, repMax: 12, targetRir: 2, incrementKg: incFor(e) }] }));
          setPickFor(null);
        }} />}
      </>
    );
  }
  return (
    <>
      <button className="small" onClick={() => go('train')}>‹ Train</button>
      <h1>Programs</h1>
      {programs.map((p) => (
        <div key={p.id} className="card row between">
          <span><b>{p.name}</b> {p.active && <span className="tag suggestion">Active</span>}<div className="small muted">{p.days.length} days</div></span>
          <button onClick={() => setEdit(structuredClone(p))}>Edit</button>
        </div>
      ))}
      <button className="primary block" onClick={() => setEdit(blank())}>+ New program</button>
    </>
  );
}
