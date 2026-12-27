import React from 'react';
import { AlertTriangle, LogOut } from 'lucide-react';
import { usePos } from '../../context/PosContext';
import { formatDateTimeEn } from '../../utils/formatters';

/**
 * Displays a clear amber banner whenever Super Admin is inside an independent
 * closed fiscal year file. Switching to another year (live or closed) is ONLY
 * permitted by logging out and re-entering through the Login screen.
 */
export const FiscalYearSwitcherBar: React.FC = () => {
  const {
    isLoggedIn,
    isSuperAdmin,
    activeFiscalArchiveMeta,
    logout,
  } = usePos();

  if (!isLoggedIn || !isSuperAdmin || !activeFiscalArchiveMeta) return null;

  return (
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
              — لتغيير السنة المالية أو العودة للسنة الحالية، يجب تسجيل الخروج وإعادة الدخول من شاشة الدخول بكلمة المرور.
            </span>
            {activeFiscalArchiveMeta.lastEditedAt && (
              <span className="inline-block mr-2 text-[10px] font-bold bg-slate-950/15 px-1.5 py-0.5 rounded tabular-nums">
                آخر تعديل: {formatDateTimeEn(activeFiscalArchiveMeta.lastEditedAt)}
              </span>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={logout}
          className="h-7 px-3 rounded-lg bg-slate-950 hover:bg-slate-800 text-white text-[11px] font-bold inline-flex items-center justify-center gap-1.5 shrink-0"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>تسجيل الخروج لتغيير السنة</span>
        </button>
      </div>
    </div>
  );
};
