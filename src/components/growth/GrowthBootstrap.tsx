import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { attributeRememberedInvite, trackGrowthEvent } from '@/lib/growth/client';
import { clearRememberedInviteCode, normalizeInviteCode, rememberInviteCode } from '@/lib/growth/invite';

export function GrowthBootstrap() {
  const location = useLocation();

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const invite = normalizeInviteCode(params.get('invite'));
    if (!invite) return;
    void fetch(`/api/growth/invite/preview?code=${encodeURIComponent(invite)}`)
      .then((res) => {
        if (res.ok) rememberInviteCode(invite);
        else clearRememberedInviteCode();
      })
      .catch(() => {
        /* keep any previously verified invite if the preview request fails */
      });
  }, [location.search]);

  useEffect(() => {
    if (location.pathname === '/') void trackGrowthEvent('landing_viewed');
    if (location.pathname === '/pricing') {
      void trackGrowthEvent('pricing_viewed');
      void trackGrowthEvent('upgrade_viewed');
    }
    if (location.pathname === '/dashboard') {
      try {
        const seenKey = 'sovereign_seen_dashboard';
        if (localStorage.getItem(seenKey) === '1') {
          void trackGrowthEvent('user_returned');
        } else {
          localStorage.setItem(seenKey, '1');
          void trackGrowthEvent('dashboard_first_visit');
        }
      } catch {
        void trackGrowthEvent('dashboard_first_visit');
      }
      void attributeRememberedInvite();
    }
    if (location.pathname === '/auth') {
      const mode = new URLSearchParams(location.search).get('mode');
      if (mode === 'signup') void trackGrowthEvent('registration_started');
    }
  }, [location.pathname, location.search]);

  return null;
}
