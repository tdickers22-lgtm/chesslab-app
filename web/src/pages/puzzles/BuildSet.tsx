import { useSearchParams } from 'react-router-dom';
import { Page } from '../../ui/Page';
import SetBuilder from './SetBuilder';
import { setFor } from './sets';

export default function BuildSet() {
  const [q] = useSearchParams();
  return <Page className="build-set"><SetBuilder start={setFor(q)} /></Page>;
}
