import type { ReactNode } from 'react';
import './ui.css';

export function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className="ui-switch" onClick={() => onChange(!on)} />;
}

export function Select<V extends string | number>({ value, options, onChange, label, disabled }: {
  value: V; options: ReadonlyArray<{ value: V; label: string }>; onChange: (v: V) => void; label: string; disabled?: boolean;
}) {
  return (
    <select className="ui-select" aria-label={label} value={String(value)} disabled={disabled}
      onChange={(e) => { const o = options.find((x) => String(x.value) === e.target.value); if (o) onChange(o.value); }}>
      {options.map((o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}
    </select>
  );
}

export function Range({ value, min, max, step, unit, onChange, label }: { value: number; min: number; max: number; step: number; unit?: string; onChange: (v: number) => void; label: string }) {
  return (
    <div className="ui-range">
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <output>{value}{unit}</output>
    </div>
  );
}

export function Field({ id, label, desc, wide, hit, children }: { id?: string; label: ReactNode; desc?: ReactNode; wide?: boolean; hit?: boolean; children?: ReactNode }) {
  return (
    <div className={`ui-field${wide ? ' wide' : ''}${hit ? ' hit' : ''}`} id={id}>
      <div className="ui-field-text">
        <div className="ui-field-label">{label}</div>
        {desc && <div className="ui-field-desc">{desc}</div>}
      </div>
      {children && <div className="ui-field-control">{children}</div>}
    </div>
  );
}
