import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  CalendarCheck,
  FolderOpen,
  Lock,
  Sparkles,
  X,
} from 'lucide-react';
import { usePos } from '../../context/PosContext';
import type { FiscalYearArchiveMeta } from '../../types/pos';
import { formatDateTimeEn } from '../../utils/formatters';

const PICKER_SESSION_KEY_PREFIX = 'mizan_fy_picker_shown_';

/**
 * Displays:
 * 1) A slim amber banner at the top whenever Super Admin works inside an independent closed fiscal year file.
 * 2) A one-time-per-session entry picker modal for Super Admin when closed fiscal year archives exist.
 */
export const FiscalYearSwitcherBar: React.FC = () => {
  const {
    isLoggedIn,
    isSuperAdmin,
    currentUser,
    currentTenant,
    activeFiscalArchiveId,
    activeFiscalArchiveMeta,
    switchFiscalArchive,
    formatMoney,
  } = usePos();

  const archives: FiscalYearArchiveMeta[] = currentTenant?.settings?.fiscalArchives || [];
  const [showEntryModal, setShowEntryModal] = useState(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);

  useEffect(() => {
    if (!isLoggedIn || !isSuperAdmin || archives.length === 0 || activeFiscalArchiveId) {
      setShowEntryModal(false);
      return;
    }
    const key = `${PICKER_SESSION_KEY_PREFIX}${currentTenant.id}_${currentUser.id}`;
    try {
      if (sessionStorage.getItem(key) !== '1') {
        setShowEntryModal(true);
      }
    } catch {
      // ignore storage access issues
    }
  }, [activeFiscalArchiveId, archives.length, currentTenant.id, currentUser.id, isLoggedIn, isSuperAdmin]);

  const dismissEntryModal = () => {
    const key = `${PICKER_SESSION_KEY_PREFIX}${currentTenant.id}_${currentUser.id}`;
    try {
      sessionStorage.setItem(key, '1');
    } catch {
      // ignore
    }
    setShowEntryModal(false);
  };

  const handleSelectYear = async (archiveId: string | null) => {
    setSwitchingId(archiveId ?? '__live__');
    try {
      await switchFiscalArchive(archiveId);
      dismissEntryModal();
    } finally {
      setSwitchingId(null);
    }
  };

  if (!isLoggedIn || !isSuperAdmin) return null;

  return (
    <>
      {activeFiscalArchiveMeta && (
        <div className="no-print bg-amber-500/95 dark:bg-amber-600 text-slate-950 border-b border-amber-600/40 px-3 sm:px-4 lg:px-6 py-2">
          <div className="max-w-[1600px] mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <div className="flex items-start sm:items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0" />
              <div className="leading-snug min-w-0">
                <span className="font-black">
                  أنت تعمل الآن داخل ملف السنة المالية المغلقة ({activeFiscalArchiveMeta.fiscalYearLabel})
                </span>
                <span className="hidden md:inline font-medium text-slate-900/90">
                  {' '}
                  — أي تعديل يُحفظ داخل هذا الملف فقط ولا يغيّر القيد الافتتاحي للسنة الحالية تلقائياً.
                </span>
                {activeFiscalArchiveMeta.lastEditedAt && (
                  <span className="inline-block mr-2 text-[10px] font-bold bg-slate-950/15 px-1.5 py-0.5 rounded tabular-nums">
                    آخر تعديل: {formatDateTimeEn(activeFiscalArchiveMeta.lastEditedAt)}
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              {archives.length > 0 && (
                <select
                  aria-label="تبديل ملف السنة المالية"
                  value={activeFiscalArchiveId || ''}
                  onChange={(e) => {
                    const v = e.target.value;
                    void handleSelectYear(v || null);
                  }}
                  disabled={switchingId !== null}
                  className="h-7 rounded-lg bg-white/95 text-slate-900 border border-amber-700/30 px-2 text-[11px] font-bold"
                >
                  <option value="">السنة المالية الحالية (المباشرة)</option>
                  {archives.map((arc) => (
                    <option key={arc.id} value={arc.id}>
                      ملف مغلق: {arc.fiscalYearLabel} (حتى {arc.closedUpToDate})
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                disabled={switchingId !== null}
                onClick={() => void handleSelectYear(null)}
                className="h-7 px-2.5 rounded-lg bg-slate-950 hover:bg-slate-800 text-white text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-60"
              >
                <ArrowRight className="w-3.5 h-3.5" />
                <span>العودة إلى السنة الحالية</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {showEntryModal && archives.length > 0 && (
        <div className="fixed inset-0 z-[120] bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4 no-print">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="اختيار ملف السنة المالية"
            className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden text-xs"
          >
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 flex items-center justify-center text-teal-700 dark:text-teal-400">
                  <Archive className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-black text-slate-900 dark:text-slate-100">
                    اختر ملف السنة المالية للعمل عليه
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    يظهر هذا الخيار للمدير العام فقط — كل سنة مالية محفوظة كملف مستقل تماماً.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={dismissEntryModal}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="إغلاق والمتابعة للسنة الحالية"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 max-h-[65vh] overflow-y-auto">
              {/* Live Current Year Card */}
              <button
                type="button"
                disabled={switchingId !== null}
                onClick={() => void handleSelectYear(null)}
                className="w-full text-right rounded-xl border-2 border-teal-600/70 bg-teal-50/40 dark:bg-teal-950/20 hover:bg-teal-50 dark:hover:bg-teal-950/35 p-4 transition-colors flex items-center justify-between gap-3"
              >
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-teal-700 text-white flex items-center justify-center shrink-0">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-sm font-black text-slate-900 dark:text-slate-100">
                      السنة المالية الحالية (الملف المباشر)
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                      العمل اليومي المباشر لجميع الفروع والمستخدمين — آخر إقفال حتى:{' '}
                      <span className="font-bold tabular-nums">
                        {currentTenant.settings.accountingPeriodLockDate || archives[0].closedUpToDate}
                      </span>
                    </div>
                  </div>
                </div>
                <span className="px-3 py-1.5 rounded-lg bg-teal-700 text-white font-bold shrink-0">
                  دخول الآن
                </span>
              </button>

              <div className="pt-2 flex items-center gap-2 text-[11px] font-bold text-slate-500">
                <Lock className="w-3.5 h-3.5" />
                <span>ملفات السنوات المالية المغلقة ({archives.length})</span>
              </div>

              <div className="space-y-2">
                {archives.map((arc) => (
                  <div
                    key={arc.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 font-black text-slate-900 dark:text-slate-100">
                        <CalendarCheck className="w-4 h-4 text-amber-600 shrink-0" />
                        <span>ملف السنة المالية {arc.fiscalYearLabel}</span>
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                          مغلق مستقل
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-0.5 tabular-nums">
                        <span>مقفول حتى: {arc.closedUpToDate}</span>
                        <span>الفواتير: {arc.counts.invoices}</span>
                        <span>صافي المبيعات: {formatMoney(arc.totals.netSales)}</span>
                        <span>صافي الربح: {formatMoney(arc.totals.netProfit)}</span>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={switchingId !== null}
                      onClick={() => void handleSelectYear(arc.id)}
                      className="px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 hover:bg-amber-50 dark:hover:bg-amber-950/40 text-amber-900 dark:text-amber-200 font-bold inline-flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-60"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>{switchingId === arc.id ? 'جارٍ الفتح...' : 'فتح الملف'}</span>
                    </button>
                  </div>
                ))}
              </div>

              <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/20 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                <strong>تنبيه محاسبي:</strong> التعديل متاح داخل أي سنة مالية مغلقة، ولكن أي تغيير يُحفظ في ملفها المستقل فقط ولا يحدّث القيد الافتتاحي للسنة التالية تلقائياً.
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
