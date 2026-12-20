import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { User } from '@supabase/supabase-js';
import { isSuperAdminUser } from '@/lib/superadmin';
import { STARTUP_TIMEOUT_MS } from '@/lib/withTimeout';


export const useAdmin = (user: User | null) => {
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user?.id) {
      setIsAdmin(false);
      setLoading(false);
      return;
    }

    if (isSuperAdminUser(user)) {
      setIsAdmin(true);
      setLoading(false);
      return;
    }

    let cancelled = false;
    const watchdog = window.setTimeout(() => {
      if (!cancelled) setLoading(false);
    }, STARTUP_TIMEOUT_MS);

    const checkAdminRole = async () => {
      try {
        const { data, error } = await supabase
          .from('user_roles')
          .select('role')
          .eq('user_id', user.id)
          .eq('role', 'admin')
          .maybeSingle();

        if (cancelled) return;
        if (error) {
          console.error('[Sovereign Load Error]:', 'Error checking admin role:', error);
          setIsAdmin(false);
        } else {
          setIsAdmin(!!data);
        }
      } catch (err) {
        console.error('[Sovereign Load Error]:', 'admin role check threw', err);
        if (!cancelled) setIsAdmin(false);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void checkAdminRole();
    return () => {
      cancelled = true;
      window.clearTimeout(watchdog);
    };
  }, [user]);

  return { isAdmin, loading };
};
