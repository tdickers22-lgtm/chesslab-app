export interface Person { name: string; role: string;  died: number | null; source?: string; why?: string }
export interface Licence {
  slug: string;

  source: string | null; file: string;

  line: string | null; where: string;
  licence: { label: string; url: string | null };

  year: number; people: Person[];
  sha256: string; bytes: number;

  fetched: string | null;

  changed: string | null;

  share: boolean; why: string;
}

export const FREE_AFTER = 1971;

const LONG_AGO = 1865;
const OPEN = /creativecommons\.org\/(licenses\/by|publicdomain\/zero)/;

export function licenceFaults(l: Licence | null, slug: string, file?: { sha256: string; bytes: number }): string[] {
  if (!l) return [`${slug}: no licence file`];
  const out: string[] = [], own = l.source === null, open = OPEN.test(l.licence?.url ?? '');
  if (l.slug !== slug) out.push(`the file is about ${l.slug}`);
  if (!own && !/^https:\/\//.test(l.source ?? '')) out.push('no source');
  if (!own && !/^\d{4}-\d\d-\d\d$/.test(l.fetched ?? '')) out.push('no date of the download');
  if (!l.line && !(l.where && l.year <= LONG_AGO)) out.push('no licence line');
  if (!l.licence?.label) out.push('no licence');
  if (!l.why) out.push('it does not say whether it may be passed on');
  if (!l.people?.length) out.push('nobody named');
  for (const p of l.people ?? []) {
    if (p.died !== null ? p.died <= FREE_AFTER && !!p.source : l.year <= LONG_AGO) continue;

    if (p.died === null && p.why && (own || (open && /licence/.test(p.why)))) continue;

    if (p.died === null && /^Open question/.test(p.why ?? '') && !l.share) continue;
    out.push(p.died === null ? `${p.name}: no year of death` : p.died > FREE_AFTER ? `${p.name} died in ${p.died}` : `${p.name}: no source for the year`);
  }
  if (file && (l.sha256 !== file.sha256 || l.bytes !== file.bytes)) out.push('the PDF on disk is not the one that was downloaded');
  return out.map((x) => `${slug}: ${x}`);
}
