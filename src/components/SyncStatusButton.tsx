import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudUpload,
  ExternalLink,
  RefreshCw,
  WifiOff,
  X,
} from 'lucide-react';
import { usePos } from '../context/PosContext';
import { formatDateTimeEn } from '../utils/formatters';
import { deriveSyncIndicatorState, SYNC_MANUAL_DEBOUNCE_MS, SyncIndicatorVisualState } from '../utils/syncUiHelpers';

interface SyncStatusButtonProps {
  compact?: boolean;
}

const STATE_STYLES: Record<
  SyncIndicatorVisualState,
  {
    button: string;
    dot: string;
    badge: string;
  }
> = {
  synced: {
    button:
      'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100/80 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300',
    dot: 'bg-emerald-500',
    badge: 'bg-emerald-600 text-white',
  },
  pending: {
    button:
      'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100/80 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-300',
    dot: 'bg-amber-500',
    badge: 'bg-amber-600 text-white',
  },
  syncing: {
    button:
      'border-sky-300 bg-sky-50 text-sky-800 hover:bg-sky-100/80 dark:border-sky-700 dark:bg-sky-950/40 dark:text-sky-300',
    dot: 'bg-sky-500',
    badge: 'bg-sky-600 text-white',
  },
  offline: {
    button:
      'border-slate-300 bg-slate-100 text-slate-600 hover:bg-slate-200/70 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
    dot: 'bg-slate-400',
    badge: 'bg-slate-600 text-white',
  },
  error: {
    button:
      'border-rose-300 bg-rose-50 text-rose-800 hover:bg-rose-100/80 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300',
    dot: 'bg-rose-500',
    badge: 'bg-rose-600 text-white',
  },
};

export const SyncStatusButton: React.FC<SyncStatusButtonProps> = ({ compact = false }) => {
  const {
    isOnline,
    isSyncing,
    syncQueueItems,
    conflicts,
    lastSyncAt,
    lastSyncError,
    triggerManualSync,
    setActiveTab,
    refreshSyncQueueState,
  } = usePos();

  const [open, setOpen] = useState(false);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [nowTs, setNowTs] = useState(() => Date.now());
  const rootRef = useRef<HTMLDivElement>(null);

  const inCooldown = cooldownUntil > nowTs;

  useEffect(() => {
    if (cooldownUntil <= Date.now()) return;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNowTs(current);
      if (current >= cooldownUntil) {
        window.clearInterval(timer);
      }
    }, 250);
    return () => window.clearInterval(timer);
  }, [cooldownUntil]);

  const handleManualSync = async () => {
    if (isSyncing || !isOnline || Date.now() < cooldownUntil) return;
    const targetUntil = Date.now() + SYNC_MANUAL_DEBOUNCE_MS;
    setNowTs(Date.now());
    setCooldownUntil(targetUntil);
    await triggerManualSync();
  };

  const unresolvedConflicts = useMemo(
    () => conflicts.filter((c) => !c.resolved).length,
    [conflicts]
  );

  const derived = useMemo(
    () =>
      deriveSyncIndicatorState({
        isOnline,
        isSyncing,
        syncQueueItems,
        lastSyncError,
      }),
    [isOnline, isSyncing, lastSyncError, syncQueueItems]
  );

  useEffect(() => {
    if (!open) return;
    void refreshSyncQueueState();
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, refreshSyncQueueState]);

  const style = STATE_STYLES[derived.state];

  const renderIcon = (sizeClass: string) => {
    if (derived.state === 'syncing') {
      return <RefreshCw className={`${sizeClass} animate-spin shrink-0`} />;
    }
    if (derived.state === 'offline') {
      return <WifiOff className={`${sizeClass} shrink-0`} />;
    }
    if (derived.state === 'error') {
      return <AlertTriangle className={`${sizeClass} shrink-0`} />;
    }
    if (derived.state === 'pending') {
      return <CloudUpload className={`${sizeClass} shrink-0`} />;
    }
    return <CheckCircle2 className={`${sizeClass} shrink-0`} />;
  };

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        data-testid="sync-status-button"
        data-sync-state={derived.state}
        data-pending-count={derived.pendingCount}
        title={derived.description}
        aria-label={`حالة المزامنة: ${derived.label}`}
        aria-expanded={open}
        className={`relative inline-flex items-center gap-1.5 rounded-lg border font-bold transition-colors whitespace-nowrap tabular-nums ${
          compact ? 'h-9 px-2 text-[11px]' : 'h-9 px-2.5 text-xs'
        } ${style.button}`}
      >
        <span className={`w-2 h-2 rounded-full shrink-0 ${style.dot}`} />
        {renderIcon(compact ? 'w-3.5 h-3.5' : 'w-3.5 h-3.5')}
        <span>{compact ? derived.shortLabel : derived.label}</span>
        {derived.state === 'error' && derived.pendingCount > 0 && (
          <span
            className={`min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-extrabold flex items-center justify-center ${style.badge}`}
          >
            {derived.pendingCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="تفاصيل حالة المزامنة"
          data-testid="sync-status-popover"
          className="fixed inset-x-3 top-16 sm:absolute sm:inset-x-auto sm:left-0 sm:top-full sm:mt-2 w-auto sm:w-80 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl z-50 overflow-hidden text-xs"
        >
          <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50 dark:bg-slate-950/60">
            <div className="flex items-center gap-2 min-w-0">
              {renderIcon('w-4 h-4')}
              <span className="font-extrabold text-slate-900 dark:text-slate-100 truncate">
                {derived.label}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="إغلاق تفاصيل المزامنة"
              className="p-1 rounded-md text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="p-3.5 space-y-3">
            <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
              {derived.description}
            </p>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 p-2.5 space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">حالة الاتصال</span>
                <strong className={isOnline ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-600 dark:text-slate-300'}>
                  {isOnline ? 'متصل بالخادم' : 'غير متصل (أوفلاين)'}
                </strong>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">آخر مزامنة ناجحة</span>
                <strong className="tabular-nums text-slate-800 dark:text-slate-200">
                  {lastSyncAt ? formatDateTimeEn(lastSyncAt) : '—'}
                </strong>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">العمليات المعلّقة</span>
                <strong className="tabular-nums text-amber-700 dark:text-amber-400">
                  {derived.pendingCount}
                </strong>
              </div>
              {unresolvedConflicts > 0 && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">تعارضات مفتوحة</span>
                  <strong className="tabular-nums text-rose-600 dark:text-rose-400">
                    {unresolvedConflicts}
                  </strong>
                </div>
              )}
            </div>

            {lastSyncError && (
              <div
                data-testid="sync-error-banner"
                className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-2.5 py-2 text-[11px] text-rose-800 dark:text-rose-200"
              >
                <strong>آخر خطأ مزامنة:</strong> {lastSyncError}
              </div>
            )}

            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => {
                  void handleManualSync();
                }}
                disabled={isSyncing || !isOnline || inCooldown}
                data-testid="sync-manual-btn"
                className="w-full py-2 px-3 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-bold flex items-center justify-center gap-1.5 disabled:opacity-50 transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                <span>
                  {isSyncing
                    ? 'جاري المزامنة...'
                    : inCooldown
                      ? 'تمت المحاولة للتو...'
                      : 'مزامنة الآن'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setActiveTab('dashboard');
                }}
                data-testid="sync-open-log-btn"
                className="w-full py-1.5 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold flex items-center justify-center gap-1.5 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>سجل المزامنة والتعارضات</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
