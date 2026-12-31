import React, { useEffect, useRef, useState } from 'react';
import { Wifi, WifiOff } from 'lucide-react';
import { usePos } from '../context/PosContext';
import { registerBackgroundSyncTag } from '../services/pwaService';

interface ConnectionIndicatorProps {
  compact?: boolean;
}

const PING_INTERVAL_MS = 30_000;

export const ConnectionIndicator: React.FC<ConnectionIndicatorProps> = ({ compact = false }) => {
  const { isOnline, simulatedOffline, syncQueueItems, notifyToast, triggerManualSync } = usePos();
  const [pingReachable, setPingReachable] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const prevConnectedRef = useRef<boolean>(isOnline && pingReachable);

  const effectivelyOnline = !simulatedOffline && isOnline && pingReachable;

  useEffect(() => {
    let active = true;

    const runPing = async () => {
      if (simulatedOffline || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        if (active) setPingReachable(false);
        return;
      }
      try {
        const controller = new AbortController();
        const timeout = window.setTimeout(() => controller.abort(), 5000);
        const res = await fetch('/api/v1/ping', {
          method: 'HEAD',
          cache: 'no-store',
          signal: controller.signal,
        });
        window.clearTimeout(timeout);
        if (active) setPingReachable(res.ok || res.status === 204 || res.status === 200);
      } catch {
        if (active) setPingReachable(false);
      }
    };

    void runPing();
    const timer = window.setInterval(() => {
      void runPing();
    }, PING_INTERVAL_MS);

    const onOnline = () => {
      void runPing();
    };
    const onOffline = () => {
      if (active) setPingReachable(false);
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [simulatedOffline]);

  useEffect(() => {
    const wasOnline = prevConnectedRef.current;
    prevConnectedRef.current = effectivelyOnline;
    if (!wasOnline && effectivelyOnline) {
      notifyToast('success', 'تم استئناف الاتصال');
      if (syncQueueItems.length > 0) {
        void registerBackgroundSyncTag('sync-state-patch');
        void triggerManualSync({ bypassDebounce: true });
      }
    } else if (effectivelyOnline && syncQueueItems.length > 0) {
      void registerBackgroundSyncTag('sync-state-patch');
    }
  }, [effectivelyOnline, notifyToast, syncQueueItems.length, triggerManualSync]);

  const pendingCount = syncQueueItems.length;

  return (
    <div
      data-testid="connection-indicator"
      data-connection-state={effectivelyOnline ? 'online' : 'offline'}
      title={
        effectivelyOnline
          ? `متصل بالخادم${pendingCount > 0 ? ` · ${pendingCount} عملية معلّقة` : ''}`
          : `غير متصل بالخادم${pendingCount > 0 ? ` · ${pendingCount} عملية محفوظة محلياً` : ''}`
      }
      className={`inline-flex items-center gap-1.5 rounded-lg border font-bold whitespace-nowrap tabular-nums shrink-0 ${
        compact ? 'h-9 px-2 text-[11px]' : 'h-9 px-2.5 text-xs'
      } ${
        effectivelyOnline
          ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300'
          : 'border-slate-300 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
      }`}
    >
      {effectivelyOnline ? (
        <Wifi className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
      ) : (
        <WifiOff className="w-3.5 h-3.5 text-slate-500 shrink-0" />
      )}
      <span className={compact ? 'hidden sm:inline' : ''}>
        {effectivelyOnline ? 'متصل' : 'غير متصل'}
      </span>
      {pendingCount > 0 && (
        <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-amber-600 text-white text-[10px] font-extrabold flex items-center justify-center leading-none">
          {pendingCount}
        </span>
      )}
    </div>
  );
};
