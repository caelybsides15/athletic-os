import { liveQuery } from 'dexie';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { NUTRIENT_KEYS, NUTRIENT_LABEL, NUTRIENT_UNIT, type NutrientKey, type NutrientTotal } from '../domain/nutrition';
import { getSettings, type Settings } from '../services/settings';

/** Re-renders whenever the queried IndexedDB data changes. */
export function useLive<T>(fn: () => Promise<T>, deps: unknown[] = []): T | undefined {
  const [v, setV] = useState<T>();
  useEffect(() => {
    const sub = liveQuery(fn).subscribe({ next: setV, error: (e) => console.error(e) });
    return () => sub.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return v;
}

export function useSettings(): Settings | undefined {
  return useLive(getSettings);
}

// ---------- Toast with undo ----------

interface ToastMsg {
  id: number;
  text: string;
  undo?: () => void | Promise<void>;
  error?: boolean;
}
const ToastCtx = createContext<(t: Omit<ToastMsg, 'id'>) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastHost({ children }: { children: ReactNode }) {
  const [t, setT] = useState<ToastMsg | null>(null);
  const timer = useRef<number>(0);
  const show = (m: Omit<ToastMsg, 'id'>) => {
    window.clearTimeout(timer.current);
    setT({ ...m, id: Date.now() });
    timer.current = window.setTimeout(() => setT(null), m.undo ? 6000 : m.error ? 6000 : 2500);
  };
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {t && (
        <div className={`toast ${t.error ? 'err' : ''}`} role="status">
          <span>{t.text}</span>
          {t.undo && (
            <button className="small" onClick={async () => { const u = t.undo!; setT(null); await u(); }}>Undo</button>
          )}
          <button className="small ghost" aria-label="Dismiss" onClick={() => setT(null)}>✕</button>
        </div>
      )}
    </ToastCtx.Provider>
  );
}

/** Run an action and show its error as a toast instead of failing silently. */
export function useAction() {
  const toast = useToast();
  return async <T,>(fn: () => Promise<T>, ok?: string): Promise<T | undefined> => {
    try {
      const r = await fn();
      if (ok) toast({ text: ok });
      return r;
    } catch (e) {
      toast({ text: (e as Error).message, error: true });
      return undefined;
    }
  };
}

// ---------- Sheet ----------

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);
  return (
    <div className="sheet-back" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-label={title}>
        <div className="head">
          <h3 style={{ margin: 0 }}>{title}</h3>
          <button className="small" onClick={onClose}>Close</button>
        </div>
        {children}
      </div>
    </div>
  );
}

// ---------- Number input that keeps partial text while typing ----------

export function NumInput({
  value, onChange, placeholder, step, className, inputMode = 'decimal', ariaLabel, autoFocus, onCommit,
}: {
  /** called on blur with the final value */
  onCommit?: (v: number | null) => void;
  value: number | null;
  onChange: (v: number | null) => void;
  placeholder?: string;
  step?: number;
  className?: string;
  inputMode?: 'decimal' | 'numeric';
  ariaLabel?: string;
  autoFocus?: boolean;
}) {
  const [text, setText] = useState(value === null ? '' : String(value));
  const last = useRef(value);
  useEffect(() => {
    if (value !== last.current) {
      setText(value === null ? '' : String(value));
      last.current = value;
    }
  }, [value]);
  return (
    <input
      className={`num ${className ?? ''}`}
      inputMode={inputMode}
      type="text"
      enterKeyHint="done"
      value={text}
      placeholder={placeholder}
      step={step}
      aria-label={ariaLabel}
      autoFocus={autoFocus}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={() => onCommit?.(last.current)}
      onChange={(e) => {
        const t = e.target.value.replace(',', '.');
        setText(t);
        if (t.trim() === '') { last.current = null; onChange(null); return; }
        const n = Number(t);
        if (Number.isFinite(n)) { last.current = n; onChange(n); }
      }}
    />
  );
}

// ---------- Nutrition display ----------

export function fmtN(v: number | null, digits = 0): string {
  if (v === null) return '?';
  const f = 10 ** digits;
  return String(Math.round(v * f) / f);
}

/** Value with an "incomplete" marker: "≥42" when some contributors were unknown. */
export function NVal({ t, k, digits = 0, unit = true }: { t: NutrientTotal; k: NutrientKey; digits?: number; unit?: boolean }) {
  const v = t.values[k];
  const inc = t.incomplete.includes(k);
  return (
    <span title={inc ? 'Some ingredients have unknown values — this is a lower bound' : undefined} className={inc ? 'warn' : undefined}>
      {inc && v !== null ? '≥' : ''}{fmtN(v, digits)}{unit ? ` ${NUTRIENT_UNIT[k]}` : ''}
    </span>
  );
}

export function MacroLine({ t }: { t: NutrientTotal }) {
  return (
    <span className="small muted">
      <NVal t={t} k="kcal" /> · P <NVal t={t} k="protein" unit={false} /> · C <NVal t={t} k="carbs" unit={false} /> · F <NVal t={t} k="fat" unit={false} />
    </span>
  );
}

export function NutrientTable({ t }: { t: NutrientTotal }) {
  return (
    <table className="settable small">
      <tbody>
        {NUTRIENT_KEYS.map((k) => (
          <tr key={k}>
            <td style={{ textAlign: 'left' }}>{NUTRIENT_LABEL[k]}</td>
            <td style={{ textAlign: 'right' }}><NVal t={t} k={k} digits={k === 'kcal' || k === 'sodium' ? 0 : 1} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function TargetBar({ label, value, target, color, unit, incomplete }: { label: string; value: number | null; target: number; color: string; unit: string; incomplete?: boolean }) {
  const v = value ?? 0;
  const pct = Math.min(100, (v / target) * 100);
  const left = target - v;
  return (
    <div style={{ marginBottom: 8 }}>
      <div className="row between small">
        <span>{label}</span>
        <span className="muted">
          {incomplete ? '≥' : ''}{Math.round(v)} / {target} {unit} · <b style={{ color: left < 0 ? 'var(--warn)' : 'var(--text)' }}>{left >= 0 ? `${Math.round(left)} left` : `${Math.round(-left)} over`}</b>
        </span>
      </div>
      <div className="bar"><div style={{ width: `${pct}%`, background: color }} /></div>
    </div>
  );
}

export function Kind({ k }: { k: 'measured' | 'reported' | 'calculated' | 'estimate' | 'suggestion' | 'imported' }) {
  return <span className={`tag ${k}`}>{k[0]!.toUpperCase() + k.slice(1)}</span>;
}

// ---------- Minimal line chart (SVG) ----------

export function LineChart({ points, height = 140, fmt = (v) => String(Math.round(v * 10) / 10), overlay }: {
  points: Array<{ x: number; y: number }>;
  height?: number;
  fmt?: (v: number) => string;
  overlay?: Array<{ x: number; y: number }>;
}) {
  if (points.length < 2) return <div className="empty small">Not enough data to chart yet</div>;
  const W = 340;
  const H = height;
  const all = [...points, ...(overlay ?? [])];
  const xs = all.map((p) => p.x);
  const ys = all.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  let y0 = Math.min(...ys), y1 = Math.max(...ys);
  if (y1 - y0 < 1e-9) { y0 -= 1; y1 += 1; }
  const pad = (y1 - y0) * 0.1;
  y0 -= pad; y1 += pad;
  const sx = (x: number) => 30 + ((x - x0) / (x1 - x0 || 1)) * (W - 36);
  const sy = (y: number) => 8 + (1 - (y - y0) / (y1 - y0)) * (H - 24);
  const path = (ps: Array<{ x: number; y: number }>) => ps.map((p, i) => `${i ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join('');
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="trend chart">
      <text x="0" y={sy(y1 - pad) + 4} fill="var(--muted)" fontSize="10">{fmt(y1 - pad)}</text>
      <text x="0" y={sy(y0 + pad) + 4} fill="var(--muted)" fontSize="10">{fmt(y0 + pad)}</text>
      <line x1="30" x2={W} y1={sy(y0 + pad)} y2={sy(y0 + pad)} stroke="var(--line)" />
      {points.map((p, i) => <circle key={i} cx={sx(p.x)} cy={sy(p.y)} r="2.5" fill="var(--muted)" />)}
      {overlay && overlay.length > 1 && <path d={path(overlay)} fill="none" stroke="var(--accent)" strokeWidth="2" />}
      {!overlay && <path d={path(points)} fill="none" stroke="var(--accent)" strokeWidth="2" />}
    </svg>
  );
}

export function newKey(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
