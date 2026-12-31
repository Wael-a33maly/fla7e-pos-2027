import React, { useEffect, useState } from 'react';
import {
  Bell,
  CheckCheck,
  Download,
  LogOut,
  Menu,
  Moon,
  MoreHorizontal,
  RefreshCw,
  Search,
  Sun,
  UserCircle,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { usePos } from '../context/PosContext';
import { ROLE_LABELS } from '../services/permissions';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { formatTimeEn } from '../utils/formatters';
import { isOrderAlertAudioReady, unlockOrderAlertAudio } from '../utils/storeHelpers';
import { Modal } from './ui/SharedUi';

interface TopStatusBarProps {
  onToggleMobileMenu: () => void;
  onOpenCommandPalette?: () => void;
}

export const TopStatusBar: React.FC<TopStatusBarProps> = ({
  onToggleMobileMenu,
  onOpenCommandPalette,
}) => {
  const {
    currentTenant,
    currentBranch,
    currentUser,
    isSuperAdmin,
    isOnline,
    simulatedOffline,
    setSimulatedOffline,
    syncQueueItems,
    isSyncing,
    triggerManualSync,
    notifications,
    markNotificationRead,
    markAllNotificationsRead,
    activeTab,
    setActiveTab,
    darkMode,
    toggleDarkMode,
    logout,
    swUpdateAvailable,
    applySwUpdate,
    storeSettings,
    notifyToast,
  } = usePos();

  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showNotifs, setShowNotifs] = useState(false);
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [mobileActionsOpen, setMobileActionsOpen] = useState(false);
  const [audioReady, setAudioReady] = useState(() => isOrderAlertAudioReady());

  useEffect(() => {
    if (!showNotifs) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowNotifs(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showNotifs]);

  const scopedNotifications = notifications.filter(
    (n) => isSuperAdmin || !n.branchId || n.branchId === 'all' || n.branchId === currentBranch.id
  );
  const unreadCount = scopedNotifications.filter((n) => !n.read).length;

  return (
    <>
      {swUpdateAvailable && (
        <div className="bg-teal-700 text-white px-4 py-2 text-xs flex items-center justify-between gap-4 no-print">
          <span>تتوفر نسخة جديدة من تطبيق نقاط البيع (Service Worker).</span>
          <button
            onClick={applySwUpdate}
            className="px-3 py-1 bg-white text-teal-800 rounded font-semibold hover:bg-teal-50 transition-colors whitespace-nowrap shrink-0"
          >
            تحديث الآن
          </button>
        </div>
      )}

      <header className="ui-glass-topbar sticky top-0 z-40 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-3 sm:px-4 lg:px-6 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-4 no-print">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          {activeTab !== 'pos' && (
            <button
              onClick={onToggleMobileMenu}
              aria-label="فتح القائمة"
              className="lg:hidden p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
          )}

          {currentTenant.settings.logoDataUrl && (
            <div className="w-9 h-9 rounded-lg bg-white border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0 overflow-hidden p-0.5">
              <img
                src={currentTenant.settings.logoDataUrl}
                alt={currentTenant.name}
                className="w-full h-full object-contain"
              />
            </div>
          )}

          <div className="min-w-0">
            <div className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 truncate">
              {currentTenant.name}
            </div>
            <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 truncate">
              <span className="truncate">
                {isSuperAdmin && activeTab === 'dashboard' ? 'جميع الفروع (سوبر أدمن)' : currentBranch.name}
              </span>
              <span aria-hidden="true">·</span>
              <span className="truncate">{currentUser.name}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {onOpenCommandPalette && (
            <button
              type="button"
              onClick={onOpenCommandPalette}
              title="بحث سريع في التطبيق (Ctrl+K)"
              className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:bg-teal-50 hover:border-teal-300 hover:text-teal-800 dark:hover:bg-teal-950/40 dark:hover:text-teal-300 transition-colors whitespace-nowrap shrink-0"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden md:inline">بحث سريع</span>
              <kbd className="hidden lg:inline-block px-1 py-0.5 text-[10px] font-mono rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-500">
                Ctrl+K
              </kbd>
            </button>
          )}

          {/* Connectivity & Offline Simulation Toggle */}
          <button
            onClick={() => setSimulatedOffline(!simulatedOffline)}
            title={isOnline ? 'انقر لمحاكاة انقطاع الإنترنت واختبار وضع Offline' : 'انقر لإعادة الاتصال والمزامنة'}
            className={`hidden sm:flex items-center gap-1.5 px-2 sm:px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
              isOnline
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                : 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300'
            }`}
          >
            {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{isOnline ? 'متصل' : simulatedOffline ? 'أوفلاين (محاكاة)' : 'غير متصل'}</span>
          </button>

          {/* Store Order Sound Readiness Toggle */}
          {storeSettings.soundAlertEnabled && (
            <button
              type="button"
              onClick={async () => {
                const ok = await unlockOrderAlertAudio(storeSettings.customAlertSoundDataUrl);
                setAudioReady(ok || isOrderAlertAudioReady());
                if (ok) notifyToast('success', 'تم تفعيل واختبار صوت تنبيهات طلبات المتجر بنجاح.');
              }}
              title={audioReady ? 'صوت تنبيهات طلبات المتجر مفعّل وجاهز' : 'اضغط لتفعيل واختبار صوت تنبيهات طلبات المتجر'}
              className={`hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                audioReady
                  ? 'border-teal-200 bg-teal-50 text-teal-800 dark:border-teal-800/60 dark:bg-teal-950/40 dark:text-teal-300'
                  : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 hover:bg-amber-50 hover:border-amber-300'
              }`}
            >
              {audioReady ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              <span>{audioReady ? 'الصوت جاهز' : 'تفعيل الصوت'}</span>
            </button>
          )}

          {/* Pending Sync Queue */}
          {syncQueueItems.length > 0 && (
            <button
              onClick={() => {
                void triggerManualSync();
              }}
              disabled={isSyncing}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 tabular-nums"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>معلّق: {syncQueueItems.length}</span>
            </button>
          )}

          {/* PWA Install Button */}
          {!isInstalled && isInstallable && (
            <button
              onClick={install}
              className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-teal-700 text-white hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>تثبيت التطبيق</span>
            </button>
          )}
          {!isInstalled && !isInstallable && isIOS && (
            <button
              onClick={() => setShowIOSGuide(true)}
              className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>تثبيت iOS</span>
            </button>
          )}

          {/* In-App Notification Center */}
          <div className="relative">
            <button
              onClick={() => setShowNotifs((s) => !s)}
              aria-label="مركز الإشعارات"
              className="relative p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -left-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[11px] font-bold flex items-center justify-center tabular-nums">
                  {unreadCount}
                </span>
              )}
            </button>

            {showNotifs && (
              <div
                role="dialog"
                aria-label="مركز الإشعارات"
                className="ui-glass-popover fixed inset-x-3 top-16 sm:absolute sm:inset-x-auto sm:left-0 sm:top-auto sm:mt-2 w-auto sm:w-96 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-lg z-50 overflow-hidden"
              >
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <span className="text-sm font-bold text-slate-900 dark:text-slate-100">مركز الإشعارات</span>
                  <div className="flex items-center gap-2">
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={markAllNotificationsRead}
                        className="text-xs text-teal-700 dark:text-teal-400 hover:underline flex items-center gap-1"
                      >
                        <CheckCheck className="w-3.5 h-3.5" />
                        تحديد كمقروء
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowNotifs(false)}
                      aria-label="إغلاق مركز الإشعارات"
                      className="text-slate-400 hover:text-slate-600"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                  {scopedNotifications.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">لا توجد إشعارات حالياً.</div>
                  ) : (
                    scopedNotifications.slice(0, 12).map((n) => (
                      <button
                        key={n.id}
                        onClick={() => {
                          markNotificationRead(n.id);
                          setActiveTab((n.deepLinkView as typeof setActiveTab extends (a: infer T) => void ? T : never) || 'dashboard');
                          setShowNotifs(false);
                        }}
                        className={`w-full text-right px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors ${
                          !n.read ? 'bg-teal-50/40 dark:bg-teal-950/20' : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-900 dark:text-slate-100">{n.title}</span>
                          <span className="text-[11px] text-slate-400 tabular-nums">
                            {formatTimeEn(n.createdAt)}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 line-clamp-2">{n.body}</p>
                      </button>
                    ))
                  )}
                </div>
                <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 text-center">
                  <button
                    onClick={() => {
                      setActiveTab('notifications');
                      setShowNotifs(false);
                    }}
                    className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline"
                  >
                    إدارة الإشعارات واشتراكات Push
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* User Profile & Logout (desktop) */}
          <div className="hidden sm:flex items-center gap-1.5 pl-1 border-l border-slate-200 dark:border-slate-800">
            <button
              onClick={logout}
              title="تسجيل الخروج أو تبديل الحساب"
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-rose-50 hover:text-rose-600 hover:border-rose-200 dark:hover:bg-rose-950/40 dark:hover:text-rose-400 transition-colors text-xs font-semibold whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">تبديل / خروج</span>
            </button>
          </div>

          {/* Dark/Light Theme Toggle (desktop) */}
          <button
            onClick={toggleDarkMode}
            aria-label="تبديل المظهر الداكن"
            className="hidden sm:inline-flex p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          {/* Mobile Collapsible Header Icons Toggle */}
          <button
            type="button"
            onClick={() => setMobileActionsOpen((v) => !v)}
            aria-label={mobileActionsOpen ? 'إخفاء أيقونات الشريط' : 'إظهار أيقونات الشريط'}
            aria-expanded={mobileActionsOpen}
            className={`sm:hidden relative p-2 rounded-lg border transition-colors ${
              mobileActionsOpen
                ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {mobileActionsOpen ? <X className="w-4 h-4" /> : <MoreHorizontal className="w-4 h-4" />}
            {!isOnline && !mobileActionsOpen && (
              <span className="absolute -top-0.5 -left-0.5 w-2.5 h-2.5 rounded-full bg-amber-500 ring-2 ring-white dark:ring-slate-900" />
            )}
          </button>
        </div>
      </header>

      {/* Mobile Collapsible Quick Actions Drawer under Top Header */}
      {mobileActionsOpen && (
        <div className="sm:hidden bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-3 py-2 flex flex-wrap items-center gap-1.5 no-print">
          {onOpenCommandPalette && (
            <button
              type="button"
              onClick={() => {
                setMobileActionsOpen(false);
                onOpenCommandPalette();
              }}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
            >
              <Search className="w-3.5 h-3.5" />
              <span>بحث</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setSimulatedOffline(!simulatedOffline)}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border ${
              isOnline
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                : 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300'
            }`}
          >
            {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            <span>{isOnline ? 'متصل' : 'أوفلاين'}</span>
          </button>
          {storeSettings.soundAlertEnabled && (
            <button
              type="button"
              onClick={async () => {
                const ok = await unlockOrderAlertAudio(storeSettings.customAlertSoundDataUrl);
                setAudioReady(ok || isOrderAlertAudioReady());
                if (ok) notifyToast('success', 'تم تفعيل واختبار صوت تنبيهات طلبات المتجر بنجاح.');
              }}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border ${
                audioReady
                  ? 'border-teal-200 bg-teal-50 text-teal-800 dark:border-teal-800/60 dark:bg-teal-950/40 dark:text-teal-300'
                  : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              {audioReady ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              <span>{audioReady ? 'الصوت جاهز' : 'الصوت'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={toggleDarkMode}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
          >
            {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            <span>{darkMode ? 'نهاري' : 'داكن'}</span>
          </button>
          {!isInstalled && isInstallable && (
            <button
              type="button"
              onClick={install}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-teal-700 text-white"
            >
              <Download className="w-3.5 h-3.5" />
              <span>تثبيت</span>
            </button>
          )}
          <button
            type="button"
            onClick={logout}
            className="mr-auto flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800/60 text-rose-700 dark:text-rose-300 text-xs font-semibold"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>خروج</span>
          </button>
        </div>
      )}

      <Modal
        open={showIOSGuide}
        onClose={() => setShowIOSGuide(false)}
        title="تثبيت التطبيق على iPhone / iPad"
        maxWidthClass="max-w-sm"
        footer={
          <button
            type="button"
            onClick={() => setShowIOSGuide(false)}
            className="w-full rounded-lg bg-teal-700 text-white py-2 text-sm font-semibold hover:bg-teal-800"
          >
            إغلاق
          </button>
        }
      >
        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          1. اضغط على زر <strong>مشاركة (Share)</strong> في شريط Safari.<br />
          2. اختر <strong>إضافة إلى الشاشة الرئيسية (Add to Home Screen)</strong>.
        </p>
      </Modal>
    </>
  );
};
