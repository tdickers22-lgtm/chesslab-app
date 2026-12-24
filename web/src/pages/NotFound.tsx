import { Link, useLocation } from 'react-router-dom';
import { SearchBox } from '../components/SearchDialog';
import { Page } from '../ui/Page';

export default function NotFound() {
  const { pathname } = useLocation();
  return (
    <Page>
      <p className="ui-lead">There is no page at {pathname}. Search for it, or go to <Link to="/">Today</Link>.</p>
      <div className="ui-search inline"><SearchBox autoFocus /></div>
    </Page>
  );
}
