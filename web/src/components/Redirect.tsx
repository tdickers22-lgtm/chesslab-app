import { Navigate, useLocation } from 'react-router-dom';
import { redirectTarget } from '../../../shared/routes';

export default function Redirect({ to }: { to: string }) {
  const { search, hash } = useLocation();
  return <Navigate to={redirectTarget(to, search, hash)} replace />;
}
