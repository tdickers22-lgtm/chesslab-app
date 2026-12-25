import { useParams, useSearchParams } from 'react-router-dom';
import { endgamePage } from '../../../../shared/endgames';
import { ButtonLink } from '../../ui/Button';
import EmptyState from '../../ui/EmptyState';
import { Page } from '../../ui/Page';
import Drill from './Drill';
import Hub from './Hub';

const refs = (raw: string | null): string[] => (raw ?? '').split(',').filter((r) => /^.+:[1-9]\d*$/.test(r));

export default function Endgames() {
  const { family } = useParams(), [params] = useSearchParams();
  const plan = params.get('mode') === 'convert' ? 'convert' : params.get('type') === 'own' ? 'own' : null;
  if (plan) {
    const list = refs(params.get('targets'));
    return <Drill key={`${plan}?${params}`} page={list.length || plan === 'convert' ? plan : 'wins'} refs={list.length ? list : undefined} />;
  }
  if (!family) return <Hub />;

  if (endgamePage(family)) return <Drill key={`${family}?${params}`} page={family} refs={params.get('ref') ? [params.get('ref')!] : undefined} />;
  return <Page><EmptyState title="There is no such ending" action={<ButtonLink to="/endgames">Endgames</ButtonLink>} /></Page>;
}
