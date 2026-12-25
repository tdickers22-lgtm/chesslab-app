import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { usePhone } from '../lib/usePhone';
import { BarActions } from '../ui/Page';
import { Segmented, Tabs } from '../ui/Tabs';
import { useStatus, type Color } from './openings/common';
import Drill from './openings/Drill';
import LeftLines from './openings/LeftLines';
import MyLines from './openings/MyLines';
import ProblemLines from './openings/ProblemLines';
import './openings/openings.css';

const VIEWS = [
  { key: 'drill', label: 'Drill' }, { key: 'lines', label: 'My lines' },
  { key: 'problems', label: 'Problem lines' }, { key: 'left', label: 'Where you left' },
] as const;
type View = typeof VIEWS[number]['key'];
const BOTH = [{ value: 'both', label: 'Both' }, { value: 'white', label: 'White' }, { value: 'black', label: 'Black' }] as const;

export default function Repertoire() {
  const [params, setParams] = useSearchParams(), { s: status, again } = useStatus(), phone = usePhone();
  const view: View = VIEWS.find((v) => v.key === params.get('s'))?.key ?? 'drill', given = params.get('color'), m = params.get('m') ?? '', line = params.get('line') ?? undefined;
  const color: Color | undefined = given === 'black' || given === 'white' ? given : undefined, from = useMemo(() => m.split(/[,\s]+/).filter(Boolean), [m]);
  const linkTo = (v: View) => `/openings${[v !== 'drill' && `s=${v}`, color && `color=${color}`].filter(Boolean).join('&').replace(/^(?=.)/, '?')}`;
  const setColor = (c: 'both' | Color) => setParams(() => { const q = new URLSearchParams(); if (view !== 'drill') q.set('s', view); if (c !== 'both') q.set('color', c); return q; }, { replace: true });
  const pick = view === 'lines' ? <Segmented value={color ?? 'white'} options={BOTH.slice(1) as ReadonlyArray<{ value: Color; label: string }>} onChange={setColor} label="Your colour" />
    : <Segmented value={color ?? 'both'} options={BOTH} onChange={setColor} label="Your colour" />;

  const only = <Tabs label="Openings" items={VIEWS.map((v) => ({ key: v.key, label: v.label, to: linkTo(v.key), active: v.key === view }))} />, side = phone && <div className="op-side">{pick}</div>, tabs = <>{only}{side}</>;
  return (
    <>
      {!phone && <BarActions>{pick}</BarActions>}
      {view === 'drill' && <Drill key={`${given}|${line}|${m}`} color={color} line={line} from={from} tabs={only} side={side} status={status} />}
      {view === 'lines' && <MyLines key={color ?? 'white'} color={color ?? 'white'} tabs={tabs} status={status} again={again} />}
      {view === 'problems' && <ProblemLines color={color} tabs={tabs} status={status} />}
      {view === 'left' && <LeftLines color={color} tabs={tabs} status={status} />}
    </>
  );
}
