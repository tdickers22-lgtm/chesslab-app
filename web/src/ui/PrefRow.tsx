import { prefDef, type PrefKey } from '../../../shared/prefs';
import { setPref, usePrefs } from '../lib/settings';
import { sfx } from '../lib/sound';
import { Field, Range, Select, Switch } from './Controls';
import { Segmented } from './Tabs';

export function PrefRow({ k, hit }: { k: PrefKey; hit?: boolean }) {
  const all = usePrefs();
  const d = prefDef(k);
  const v = all[k];
  const set = (next: unknown) => { setPref(k, next as never); if (k === 'board.sound' || k === 'board.volume') sfx.move(); };
  if (k === 'board.pieces' && d.kind === 'choice') return (
    <Field id={k} label={d.label} wide hit={hit}>
      <div className="ui-swatches" role="radiogroup" aria-label={d.label}>
        {d.options.map((x) => (
          <button key={x.value} type="button" role="radio" aria-checked={x.value === v} className="ui-swatch" onClick={() => set(x.value)}>
            <span className="sq2" aria-hidden="true">
              <span className="l" style={{ backgroundImage: `url(/pieces/${x.value}/bN.svg)` }} /><span className="d" style={{ backgroundImage: `url(/pieces/${x.value}/wQ.svg)` }} />
            </span>{x.label}
          </button>
        ))}
      </div>
    </Field>
  );
  if (k === 'board.theme' && d.kind === 'choice') return (
    <Field id={k} label={d.label} wide hit={hit}>
      <div className="ui-swatches" role="radiogroup" aria-label={d.label}>
        {d.options.map((x) => (
          <button key={x.value} type="button" role="radio" aria-checked={x.value === v} className="ui-swatch" onClick={() => set(x.value)}>
            <span className="sq2" data-board={x.value} aria-hidden="true"><span className="l" /><span className="d" /></span>{x.label}
          </button>
        ))}
      </div>
    </Field>
  );
  const short = d.kind === 'choice' && d.options.length <= 3 && d.options.reduce((n, x) => n + x.label.length, 0) <= 30;
  return (
    <Field id={k} label={d.label} desc={d.note} hit={hit}>
      {d.kind === 'switch' ? <Switch on={v as boolean} onChange={set} label={d.label} />
        : d.kind === 'range' ? <Range value={v as number} min={d.min} max={d.max} step={d.step} unit={d.unit} onChange={set} label={d.label} />
          : short ? <Segmented value={String(v)} label={d.label} options={d.options.map((x) => ({ value: String(x.value), label: x.label }))} onChange={(s) => set(d.options.find((x) => String(x.value) === s)!.value)} />
            : <Select value={v as string | number} options={d.options} onChange={set} label={d.label} />}
    </Field>
  );
}

export default PrefRow;
