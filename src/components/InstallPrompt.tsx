import React, { useEffect, useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

const SESSION_DISMISS_KEY = 'a33maly_pwa_install_prompt_dismissed';

interface InstallPromptProps {
  enabled?: boolean;
}

export const InstallPrompt: React.FC<InstallPromptProps> = ({ enabled = true }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [dismissedThisSession, setDismissedThisSession] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(SESSION_DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  useEffect(() => {
    if (isInstalled) setDismissedThisSession(true);
  }, [isInstalled]);

  if (!enabled || isInstalled || dismissedThisSession) return null;
  if (!isInstallable && !isIOS) return null;

  const dismiss = () => {
    setDismissedThisSession(true);
    try {
      sessionStorage.setItem(SESSION_DISMISS_KEY, '1');
    } catch {
      // ignore storage failure
    }
  };

  return (
    <>
      <div
        role="region"
        aria-label="تثبيت التطبيق"
        data-testid="pwa-install-prompt"
        className="fixed bottom-20 lg:bottom-5 right-3 left-3 sm:left-auto sm:right-5 sm:w-80 z-40 rounded-2xl border border-teal-200 dark:border-teal-800 bg-white dark:bg-slate-900 shadow-2xl p-3.5 text-xs no-print"
      >
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0">
              <Smartphone className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="font-extrabold text-slate-900 dark:text-slate-100">
                تثبيت تطبيق A33maly
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                ثبّت النظام على جهازك لفتح سريع وعمل مستقر دون اتصال بالإنترنت.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={dismiss}
            aria-label="إغلاق اقتراح التثبيت"
            className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="mt-3 flex items-center gap-2">
          {isInstallable ? (
            <button
              type="button"
              onClick={async () => {
                const ok = await install();
                if (ok) dismiss();
              }}
              className="flex-1 py-2 px-3 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold flex items-center justify-center gap-1.5 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>تثبيت الآن</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowIOSGuide(true)}
              className="flex-1 py-2 px-3 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold flex items-center justify-center gap-1.5 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>طريقة التثبيت على iOS</span>
            </button>
          )}
          <button
            type="button"
            onClick={dismiss}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            لاحقاً
          </button>
        </div>
      </div>

      {showIOSGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 no-print">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3 text-xs shadow-2xl">
            <h3 className="font-extrabold text-sm text-slate-900 dark:text-slate-100">
              تثبيت A33maly على iPhone / iPad
            </h3>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              1. اضغط على زر <strong>مشاركة (Share)</strong> في شريط Safari.<br />
              2. اختر <strong>إضافة إلى الشاشة الرئيسية (Add to Home Screen)</strong>.<br />
              3. اضغط <strong>إضافة</strong> لتشغيل النظام كتطبيق مستقل.
            </p>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="w-full py-2 rounded-xl bg-slate-900 dark:bg-slate-700 text-white font-bold"
            >
              إغلاق
            </button>
          </div>
        </div>
      )}
    </>
  );
};
