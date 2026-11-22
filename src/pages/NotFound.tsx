import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useSession } from '@/contexts/SessionContext';

/**
 * Catch-all route: never leave users on a hard dead-end.
 * Immediately replace-navigate to a safe in-app view.
 */
const NotFound = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useSession();
  const target = user ? '/dashboard' : '/';

  useEffect(() => {
    console.warn('[Sovereign] unmatched route →', location.pathname, '→', target);
    navigate(target, { replace: true });
  }, [location.pathname, navigate, target]);

  return (
    <div className="min-h-screen bg-background flex flex-col items-center justify-center gap-3 p-8 text-center">
      <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      <p className="text-sm text-muted-foreground">Taking you back…</p>
    </div>
  );
};

export default NotFound;
