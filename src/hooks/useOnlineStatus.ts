import { useCallback, useEffect, useState } from 'react';

export function useOnlineStatus(simulatedOffline: boolean) {
  const [browserOnline, setBrowserOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [serverReachable, setServerReachable] = useState(true);

  const checkHealth = useCallback(async () => {
    if (simulatedOffline || !navigator.onLine) {
      setServerReachable(false);
      return false;
    }
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 2500);
      const res = await fetch('/api/v1/health', { cache: 'no-store', signal: ctrl.signal });
      clearTimeout(timer);
      const ok = res.ok;
      setServerReachable(ok);
      return ok;
    } catch {
      setServerReachable(false);
      return false;
    }
  }, [simulatedOffline]);

  useEffect(() => {
    const onOnline = () => {
      setBrowserOnline(true);
      checkHealth();
    };
    const onOffline = () => {
      setBrowserOnline(false);
      setServerReachable(false);
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    checkHealth();
    const interval = setInterval(checkHealth, 25000);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      clearInterval(interval);
    };
  }, [checkHealth]);

  const isOnline = !simulatedOffline && browserOnline && serverReachable;
  return { isOnline, browserOnline, serverReachable, checkHealth };
}
