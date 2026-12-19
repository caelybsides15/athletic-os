import { useRef } from 'react';
import { db } from '../../db/schema';
import { linearTrend, rollingMean } from '../../domain/analytics';
import { kgTo, round, todayISO } from '../../domain/units';
import { logsForDate, totalsOf } from '../../services/food';
import { eatPortion, deleteFoodLog, inventory } from '../../services/prep';
import { activeProgram, openSession, startSession } from '../../services/training';
import { series } from '../../services/body';
import { go } from '../App';
import { Kind, MacroLine, newKey, TargetBar, useAction, useLive, useSettings, useToast } from '../kit';
import { defaultMeal } from './Eat';

export function TodayScreen() {
  const act = useAction();
  const toast = useToast();
  const lastTap = useRef(new Map<string, number>());
  const settings = useSettings();
  const today = todayISO();
  const logs = useLive(() => logsForDate(today), [today]) ?? [];
  const totals = totalsOf(logs);
  const program = useLive(activeProgram);
  const open = useLive(openSession);
  const inv = useLive(inventory) ?? [];
  const checkin = useLive(() => db().checkins.get(today), [today]);
  const trainedToday = useLive(async () => (await db().sessions.where('date').equals(today).count()) + (await db().activities.where('date').equals(today).count()), [today]);
  const weights = useLive(() => series('weight')) ?? [];
  const r7 = rollingMean(weights, today);
  const tr = linearTrend(weights, today);
  const unit = settings?.bodyUnit ?? 'lb';
  const next = program?.days[program.nextDayIndex];
  const backupDue = settings && (!settings.lastBackupAt || Date.now() - settings.lastBackupAt > 7 * 86_400_000);
  const hasData = logs.length > 0 || weights.length > 0;
  const t = settings?.targets;
  const d = new Date();

  return (
    <>
      <h1>{d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}</h1>

      {open ? (
        <div className="card row between"><span><b>{open.dayName}</b><div className="small muted">Workout in progress</div></span><button className="primary" onClick={() => go('train', `session/${open.id}`)}>Resume</button></div>
      ) : next && !trainedToday ? (
        <div className="card row between"><span><b>{next.name}</b><div className="small muted">{program!.name} · {next.exercises.length} exercises</div></span>
          <button className="primary" onClick={async () => { const s = await act(() => startSession({ programId: program!.id, dayId: next.id })); if (s) go('train', `session/${s.id}`); }}>Start</button>
        </div>
      ) : !program ? (
        <div className="card row between"><span className="small muted">No training program set up</span><button className="small" onClick={() => go('train', 'programs')}>Set up</button></div>
      ) : null}

      <div className="card" role="button" onClick={() => go('eat')}>
        {t && <>
          <TargetBar label="Energy" value={totals.values.kcal} target={t.kcal} unit="kcal" color="var(--accent)" incomplete={totals.incomplete.includes('kcal')} />
          <TargetBar label="Protein" value={totals.values.protein} target={t.protein} unit="g" color="var(--p)" incomplete={totals.incomplete.includes('protein')} />
          <div className="small muted">Carbs {Math.round(totals.values.carbs ?? 0)}/{t.carbs} g · Fat {Math.round(totals.values.fat ?? 0)}/{t.fat} g</div>
        </>}
      </div>

      {inv.length > 0 && (
        <>
          <h2>Ready to eat</h2>
          <div className="card list">
            {inv.map((i) => (
              <div key={i.batch.id} className="item">
                <span className="grow"><b>{i.batch.name}</b> <span className="muted small">×{i.available.length}</span><div><MacroLine t={i.perPortion} /></div></span>
                <button className="primary" onClick={async () => {
                  // A double tap means one portion: ignore taps on the same batch within 800 ms
                  // (an error toast here would also hide the Undo toast of the first tap).
                  const now = Date.now();
                  if (now - (lastTap.current.get(i.batch.id) ?? 0) < 800) return;
                  lastTap.current.set(i.batch.id, now);
                  const p = i.available[0]!;
                  const log = await act(() => eatPortion({ portionId: p.id, date: today, meal: defaultMeal(), idempotencyKey: newKey() }));
                  if (log) toast({ text: `Logged ${i.batch.name}`, undo: async () => { await deleteFoodLog(log.id); } });
                }}>Eat</button>
              </div>
            ))}
          </div>
        </>
      )}

      <div className="grid2">
        <button onClick={() => go('eat')}>+ Food</button>
        <button onClick={() => go('body', 'checkin')}>{checkin ? 'Check-in ✓' : 'Check-in (10 s)'}</button>
      </div>

      {(r7.ok || tr.ok) && (
        <div className="card small" style={{ marginTop: 10 }} role="button" onClick={() => go('body', 'trends')}>
          <div className="row between"><span>Weight, 7-day avg <Kind k="calculated" /></span><b>{r7.ok ? `${round(kgTo(r7.value, unit), 1)} ${unit}` : '—'}</b></div>
          {tr.ok && <div className="row between"><span>28-day trend</span><b>{tr.value.slopePerWeek >= 0 ? '+' : ''}{round(kgTo(tr.value.slopePerWeek, unit), 2)} {unit}/wk</b></div>}
        </div>
      )}

      {backupDue && hasData && (
        <div className="card row between" style={{ marginTop: 10, borderColor: '#5a4a12' }}>
          <span className="small">{settings?.lastBackupAt ? 'Last backup over a week ago.' : 'No backup yet.'} Data exists only on this phone.</span>
          <button className="small" onClick={() => go('body', 'data')}>Back up</button>
        </div>
      )}

      {!hasData && !program && (
        <div className="card small">
          <b>Getting started</b>
          <ol style={{ paddingLeft: 18, margin: '6px 0' }}>
            <li>Body → Data: check targets and units.</li>
            <li>Train → Create a program (or start an empty workout).</li>
            <li>Eat → search or scan foods; save your staples.</li>
            <li>Prep → Recipes → add your batch meals, then plan the week.</li>
          </ol>
        </div>
      )}
    </>
  );
}
