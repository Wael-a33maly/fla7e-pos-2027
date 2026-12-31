import React from 'react';
import { AlertTriangle, RefreshCw, ShieldAlert, WifiOff, X } from 'lucide-react';

interface ShiftCloseSyncGuardModalProps {
  open: boolean;
  pendingCount: number;
  isSyncing: boolean;
  isOnline: boolean;
  syncError: string | null;
  onSyncAndProceed: () => Promise<void> | void;
  onCancel: () => void;
}

export const ShiftCloseSyncGuardModal: React.FC<ShiftCloseSyncGuardModalProps> = ({
  open,
  pendingCount,
  isSyncing,
  isOnline,
  syncError,
  onSyncAndProceed,
  onCancel,
}) => {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="shift-close-sync-guard-title"
      data-testid="shift-close-sync-guard-modal"
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/65 p-4 no-print"
    >
      <div className="bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-800 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden text-xs">
        <div className="px-5 py-4 border-b border-amber-200 dark:border-amber-900/60 bg-amber-50/90 dark:bg-amber-950/40 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-100 dark:bg-amber-900/60 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h4
                id="shift-close-sync-guard-title"
                className="font-extrabold text-sm text-slate-900 dark:text-slate-100"
              >
                إيقاف إغلاق الوردية لحين المزامنة
              </h4>
              <p className="text-[11px] text-amber-800 dark:text-amber-300 mt-0.5 tabular-nums">
                عمليات بانتظار المزامنة: {pendingCount}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={isSyncing}
            aria-label="إغلاق التنبيه"
            className="p-1.5 rounded-lg text-slate-400 hover:bg-amber-100/70 dark:hover:bg-slate-800 disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3.5">
          <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50/60 dark:bg-amber-950/30 p-3.5 text-slate-800 dark:text-slate-200 leading-relaxed font-semibold flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <p data-testid="shift-guard-message">
              لا يمكن إغلاق الوردية لوجود <strong className="tabular-nums">{pendingCount}</strong> عملية غير مُزامنة.
              يرجى المزامنة أولاً لضمان تطابق التقارير.
            </p>
          </div>

          {!isOnline && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 p-3 text-[11px] text-slate-600 dark:text-slate-300 flex items-center gap-2">
              <WifiOff className="w-4 h-4 text-slate-500 shrink-0" />
              <span>الاتصال غير متاح حالياً — تأكد من الاتصال بالإنترنت قبل الضغط على «مزامنة الآن».</span>
            </div>
          )}

          {syncError && (
            <div
              data-testid="shift-guard-sync-error"
              className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3 text-[11px] text-rose-800 dark:text-rose-200 font-semibold"
            >
              {syncError}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            disabled={isSyncing}
            data-testid="shift-guard-cancel-btn"
            className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            إلغاء
          </button>
          <button
            type="button"
            onClick={() => {
              void onSyncAndProceed();
            }}
            disabled={isSyncing}
            data-testid="shift-guard-sync-now-btn"
            className="px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-bold flex items-center gap-1.5 disabled:opacity-60 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>{isSyncing ? 'جاري المزامنة...' : 'مزامنة الآن'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
