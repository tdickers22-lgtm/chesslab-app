import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { OTHER_ROWS, PREF_SECTIONS, isPrefKey, settingRows } from '../../../shared/prefs';
import { plain } from '../../../shared/search';
import BringFile from '../components/BringFile';
import { KEEP_TEXT, useKeepNote } from '../lib/site';
import { openAnew } from '../lib/bring';
import AiAccount from './settings/AiAccount';
import PlayerName from './settings/PlayerName';
import { api } from '../lib/api';
import { prefs } from '../lib/settings';
import {
  backendChoices, EFFORT_CHOICES, FALLBACK_CHOICES, ago, chainLines, checkNumber, coachLine, fetchConfig, fetchReviewStatus, fetchSyncStatus,
  saveConfig, syncLine, syncNow, testCoach, usageLine,
  type ConfigPatch, type ConfigView, type FieldSpec, type ReviewStatus, type SyncStatus,
} from '../lib/configApi';
import { Button, ButtonLink } from '../ui/Button';
import { Field, Select, Switch } from '../ui/Controls';
import { Page } from '../ui/Page';
import { PrefRow } from '../ui/PrefRow';
import { Sheet } from '../ui/Sheet';
import { toast } from '../ui/Toast';

interface Backup { file: string; size: number; ts: number }
interface BackupList { backups: Backup[]; pending: unknown; restarts?: boolean }
interface PhoneStatus { lastSync?: number | null }

const when = (ts: number) => new Date(ts).toLocaleString('en-US', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function NumberField({ value, spec, onCommit, label }: { value: number; spec: FieldSpec | undefined; onCommit: (v: number) => void; label: string }) {
  const [draft, setDraft] = useState(String(value));
  const [err, setErr] = useState('');
  useEffect(() => { setDraft(String(value)); setErr(''); }, [value]);
  const commit = () => {
    const r = checkNumber(draft, spec);
    if ('error' in r) { setErr(r.error); return; }
    setErr('');
    if (r.value !== value) onCommit(r.value);
  };
  return (
    <>
      {err && <span className="ui-error" role="alert">{err}</span>}
      <input type="number" inputMode="numeric" aria-label={label} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
        onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
    </>
  );
}

export default function Settings() {
  const { hash, key } = useLocation(), keep = useKeepNote();
  const target = decodeURIComponent(hash.slice(1));
  const [find, setFind] = useState('');
  const [view, setView] = useState<ConfigView | null>(null);
  const [coach, setCoach] = useState<ReviewStatus | null>(null);
  const [testing, setTesting] = useState(false);
  const [sync, setSync] = useState<SyncStatus | null>(null);
  const [backups, setBackups] = useState<BackupList | null>(null);
  const [backing, setBacking] = useState(false);
  const [restore, setRestore] = useState<{ open: boolean; pick: Backup | null }>({ open: false, pick: null });
  const [phone, setPhone] = useState<PhoneStatus | null>(null);

  const loadBackups = useCallback(() => { api<BackupList>('/backup/list').then(setBackups).catch(() => setBackups(null)); }, []);
  const loadSync = useCallback(() => { fetchSyncStatus().then(setSync).catch(() => setSync(null)); }, []);

  const loadCoach = useCallback(() => { fetchReviewStatus().then(setCoach).catch(() => setCoach(null)); }, []);
  useEffect(() => {
    fetchConfig().then(setView).catch(() => setView(null));
    loadCoach(); loadSync(); loadBackups();
    api<PhoneStatus>('/pocket/status').then(setPhone).catch(() => setPhone(null));
  }, [loadBackups, loadCoach, loadSync]);

  const ready = !!view;
  const wanted = useRef('');

  useLayoutEffect(() => { wanted.current = target; if (target) setFind(''); }, [target, key]);
  useEffect(() => {
    if (!wanted.current || find) return;
    document.getElementById(wanted.current)?.scrollIntoView({ block: 'center' });
    if (ready) wanted.current = '';
  }, [target, ready, key, find]);

  const save = async (patch: ConfigPatch) => {
    const r = await saveConfig(patch);
    if (!r.ok) { toast(`Not saved. ${r.problems.join(' ')}`); return; }
    setView(r.view);
    if (patch.review) loadCoach();
    if (patch.sync) loadSync();
  };

  const cfg = view?.config, limits = view?.limits;
  const waiting = <span className="ui-muted">Not available</span>;

  const control = (id: string): { control: ReactNode; note?: string } => {
    switch (id) {
      case 'sync.mode': return { control: cfg ? <Switch label="Get new games by itself" on={cfg.sync.mode !== 'off'} onChange={(on) => save({ sync: { mode: on ? 'light' : 'off' } })} /> : waiting,
        note: view?.effective.syncForcedOff ? 'This server was started with sync switched off, so this has no effect here.' : undefined };
      case 'sync.analyse': return { control: cfg ? <Switch label="Analyse them by itself" on={cfg.sync.analyse} onChange={(analyse) => save({ sync: { analyse } })} /> : waiting };
      case 'sync.batteryPause': return { control: cfg ? <Switch label="Pause under 10% battery" on={cfg.sync.batteryPause} onChange={(batteryPause) => save({ sync: { batteryPause } })} /> : waiting };
      case 'sync.maxPerCycle': return { control: cfg ? <NumberField label="Older games per round" value={cfg.sync.maxPerCycle} spec={limits?.sync.maxPerCycle} onCommit={(maxPerCycle) => save({ sync: { maxPerCycle } })} /> : waiting };
      case 'sync.name': return { control: <PlayerName /> };
      case 'sync.now': return {
        control: <Button variant="plain" disabled={!sync || sync.forcedOff} onClick={async () => {
          try { const r = await syncNow(); toast(r.started ? 'Looking for new games.' : r.alreadyRunning ? 'It is already looking.' : r.reason ?? 'Sync did not start.'); } catch { toast('Sync did not start.'); }
          setTimeout(loadSync, 1500);
        }}>Sync now</Button>, note: sync ? syncLine(sync) : undefined };
      case 'coach.account': return { control: <AiAccount onChange={() => { fetchConfig().then(setView).catch(() => {  }); loadCoach(); }} /> };
      case 'coach.backend': return { control: cfg ? <Select label="Who answers" value={cfg.review.backend} options={backendChoices()} onChange={(backend) => save({ review: { backend } })} /> : waiting, note: coach ? coachLine(coach) : undefined };
      case 'coach.fallback': return { control: cfg ? <Select label="If that one cannot answer" value={cfg.review.fallback} options={FALLBACK_CHOICES} onChange={(fallback) => save({ review: { fallback } })} /> : waiting };
      case 'coach.effort': return { control: cfg ? <Select label="Effort" value={cfg.review.effort} options={EFFORT_CHOICES} onChange={(effort) => save({ review: { effort } })} /> : waiting };
      case 'coach.dailyCap': return { control: cfg ? <NumberField label="Answers per day" value={cfg.review.dailyCap} spec={limits?.review.dailyCap} onCommit={(dailyCap) => save({ review: { dailyCap } })} /> : waiting, note: coach ? usageLine(coach) : undefined };
      case 'coach.ollama': return { control: cfg ? <Switch label="Allow a model on this computer" on={cfg.review.ollama} onChange={(ollama) => save({ review: { ollama } })} /> : waiting };
      case 'coach.test': return { control: <Button variant="plain" disabled={testing} onClick={async () => { setTesting(true); try { setCoach(await testCoach()); } catch { toast('The test got no answer.'); } setTesting(false); }}>{testing ? 'Asking' : 'Test'}</Button> };
      case 'phone.lastSync': return { control: <span>{phone?.lastSync ? ago(Date.now() - phone.lastSync) : 'none yet'}</span> };
      case 'phone.install': return { control: null, note: 'Open ChessLab in Safari over Tailscale, press Share, then Add to Home Screen. The offline app is ChessLab Pocket.' };
      case 'data.parked': return { control: <ButtonLink variant="plain" to="/puzzles/mistakes?parked=1">Look at them</ButtonLink> };
      case 'data.backup': return {
        control: <Button variant="plain" disabled={backing} onClick={async () => { setBacking(true); try { await api('/backup/now', { json: {} }); toast('Backed up.'); } catch { toast('The backup failed.'); } setBacking(false); loadBackups(); }}>{backing ? 'Backing up' : 'Back up now'}</Button>,
        note: backups?.backups.length ? `${backups.backups.length} kept, the newest from ${when(backups.backups[0].ts)}.` : 'No backup yet.' };
      case 'data.restore': return { control: <Button variant="plain" disabled={!backups?.backups.length} onClick={() => setRestore({ open: true, pick: null })}>Choose a backup</Button>,
        note: backups?.pending ? 'One is chosen and comes back when ChessLab starts again.' : undefined };
      case 'data.export': return { control: <a className="ui-btn plain" href="/api/backup/export">Export</a>, note: keep ? `${KEEP_TEXT[keep]} This file keeps everything too.` : undefined };
      case 'data.bring': return { control: <BringFile label="Choose a file" /> };
      case 'data.exportPrefs': return { control: <Button variant="plain" onClick={() => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([`${JSON.stringify({ settings: prefs(), server: cfg }, null, 2)}\n`], { type: 'application/json' }));
        a.download = 'chesslab-settings.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      }}>Export</Button> };
      case 'users.open': return { control: <ButtonLink variant="plain" to="/settings/users">Open</ButtonLink> };
      default: return { control: null };
    }
  };

  const rows = useMemo(() => {
    const words = plain(find).split(' ').filter(Boolean);
    return settingRows().filter((r) => {
      const hay = ` ${plain(`${r.label} ${r.note ?? ''} ${r.words ?? ''} ${PREF_SECTIONS.find((s) => s.id === r.section)!.label}`)}`;
      return words.every((w) => hay.includes(` ${w}`));
    });
  }, [find]);

  return (
    <Page className="settings-page">
      <input type="search" className="settings-find" aria-label="Find a setting" placeholder="Find a setting" value={find} onChange={(e) => setFind(e.target.value)} />
      {PREF_SECTIONS.map((s) => {
        const mine = rows.filter((r) => r.section === s.id);
        if (!mine.length) return null;
        return (
          <section key={s.id} id={s.id} className="ui-card" aria-labelledby={`${s.id}-h`}>
            <h2 className="ui-card-title" id={`${s.id}-h`}>{s.label}</h2>
            {mine.map((r) => {
              if (isPrefKey(r.id)) return <PrefRow key={r.id} k={r.id} hit={r.id === target} />;
              const c = control(r.id);
              return <Field key={r.id} id={r.id} label={r.label} desc={c.note ?? OTHER_ROWS.find((o) => o.id === r.id)?.note} hit={r.id === target}>{c.control}</Field>;
            })}
            {s.id === 'coach' && coach?.chain && mine.length > 1 && (
              <div className="ui-muted">{chainLines(coach).map((l) => <p key={l.key} className={l.state === 'walled' || l.state === 'unavailable' ? 'ui-error' : ''}>{l.text}</p>)}</div>
            )}
          </section>
        );
      })}
      {!rows.length && <p>No setting with that name.</p>}

      <Sheet open={restore.open} onClose={() => setRestore({ open: false, pick: null })} title={restore.pick ? 'Go back to this backup?' : 'Go back to a backup'}>
        {restore.pick ? (
          <>
            <p>Everything ChessLab stored after {when(restore.pick.ts)} will be gone: games, answers, course progress. {backups?.restarts ? 'ChessLab starts again for it.' : 'It happens the next time ChessLab starts.'} The database of today is kept as a copy.</p>
            <p className="ui-row">
              <Button variant="danger" onClick={async () => { try { const r = await api<{ restarts?: boolean }>('/backup/restore', { json: { file: restore.pick!.file } }); if (r.restarts) { toast('ChessLab starts again.'); await openAnew(); return; } toast('Chosen. It comes back when ChessLab starts again.'); } catch { toast('That backup could not be used.'); } setRestore({ open: false, pick: null }); loadBackups(); }}>Go back to it</Button>
              <Button variant="plain" onClick={() => setRestore({ open: true, pick: null })}>No</Button>
            </p>
          </>
        ) : (backups?.backups ?? []).map((b) => (
          <Field key={b.file} label={when(b.ts)} desc={`${Math.round(b.size / 1e6).toLocaleString('en-US')} MB`}><Button variant="plain" size="sm" onClick={() => setRestore({ open: true, pick: b })}>Choose</Button></Field>
        ))}
      </Sheet>
    </Page>
  );
}
