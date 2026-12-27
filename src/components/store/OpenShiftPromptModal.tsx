import React, { useState } from 'react';
import { AlertTriangle, Clock, Lock, X } from 'lucide-react';
import { usePos } from '../../context/PosContext';

interface OpenShiftPromptModalProps {
  branchId: string;
  branchName?: string;
  actionLabel?: string;
  onClose: () => void;
  onOpened?: () => void;
}

export const OpenShiftPromptModal: React.FC<OpenShiftPromptModalProps> = ({
  branchId,
  branchName,
  actionLabel,
  onClose,
  onOpened,
}) => {
  const { branches, can, currentTenant, openShift, notifyToast } = usePos();
  const [openingCash, setOpeningCash] = useState<string>('0');
  const [submitting, setSubmitting] = useState(false);

  const canOpenShift = can('shift.open');
  const resolvedBranchName =
    branchName || branches.find((b) => b.id === branchId)?.name || 'الفرع';
  const currency = currentTenant.settings.currency || 'د.ك';

  const handleOpen = async (e: React.FormEvent) => {
    e.preventDefault();
    const cashVal = Number(openingCash);
    if (Number.isNaN(cashVal) || cashVal < 0) {
      notifyToast('error', 'يرجى إدخال رصيد افتتاحي صحيح (صفر أو أكبر).');
      return;
    }
    setSubmitting(true);
    try {
      const opened = await openShift(cashVal, branchId);
      if (opened) {
        onClose();
        onOpened?.();
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300 flex items-center justify-center">
              <Clock className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-slate-50">
                لا توجد وردية مفتوحة في {resolvedBranchName}
              </h3>
              <p className="text-[11px] text-slate-500">
                يلزم وجود وردية مفتوحة قبل قبول أي طلب جديد
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          <div className="flex items-start gap-2 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 px-3 py-2.5 text-amber-900 dark:text-amber-200 font-semibold">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              {actionLabel
                ? `لا يمكن تنفيذ «${actionLabel}» لعدم وجود وردية مفتوحة حالياً في فرع ${resolvedBranchName}.`
                : `لا يمكن قبول الطلبات الجديدة حالياً لعدم وجود وردية مفتوحة في فرع ${resolvedBranchName}.`}
            </span>
          </div>

          {canOpenShift ? (
            <form onSubmit={handleOpen} className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  رصيد الصندوق الافتتاحي ({currency})
                </label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={openingCash}
                  onChange={(e) => setOpeningCash(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-500"
                  autoFocus
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-bold hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white font-bold"
                >
                  {submitting ? 'جاري الفتح...' : 'فتح وردية جديدة الآن'}
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center gap-2 rounded-xl bg-slate-100 dark:bg-slate-800 p-3 text-slate-700 dark:text-slate-300 font-semibold">
                <Lock className="w-4 h-4 text-slate-500 shrink-0" />
                <span>
                  حسابك لا يملك صلاحية فتح وردية. يرجى التواصل مع كاشير أو مدير فرع {resolvedBranchName} لفتح وردية جديدة.
                </span>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-slate-700 text-white font-bold"
                >
                  حسناً
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
