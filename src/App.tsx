import React, { Suspense, lazy, useEffect, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SidebarNav } from './components/SidebarNav';
import { TopStatusBar } from './components/TopStatusBar';
import { AlertTriangle, BellRing, LayoutDashboard, Menu, Package, Receipt, ShoppingCart } from 'lucide-react';
import { ViewSkeleton } from './components/ui/SharedUi';
import { PosProvider, usePos } from './context/PosContext';
import { readStorageString, writeStorageString } from './utils/storage';
import { startContinuousOrderAlert } from './utils/storeHelpers';
import { GlobalSearchableSelect } from './components/ui/GlobalSearchableSelect';
import { FiscalYearSwitcherBar } from './components/accounting/FiscalYearSwitcherBar';
import { InstallPrompt } from './components/InstallPrompt';
import { resolveEffectivePrintPreferences } from './utils/invoicePrintA4';
import { LoginModal } from './components/LoginModal';

// Route-level code splitting: keeps /store, /login, and initial workspace load fast
const PosTerminalView = lazy(() =>
  import('./components/PosTerminalView').then((m) => ({ default: m.PosTerminalView }))
);
const GlobalCommandPalette = lazy(() =>
  import('./components/GlobalCommandPalette').then((m) => ({ default: m.GlobalCommandPalette }))
);
const DashboardView = lazy(() =>
  import('./components/DashboardView').then((m) => ({ default: m.DashboardView }))
);
const StorefrontView = lazy(() =>
  import('./components/StorefrontView').then((m) => ({ default: m.StorefrontView }))
);
const AccountingReportView = lazy(() =>
  import('./components/AccountingReportView').then((m) => ({ default: m.AccountingReportView }))
);
const AccountingView = lazy(() =>
  import('./components/AccountingView').then((m) => ({ default: m.AccountingView }))
);
const ApiWebhooksView = lazy(() =>
  import('./components/ApiWebhooksView').then((m) => ({ default: m.ApiWebhooksView }))
);
const CatalogAdminView = lazy(() =>
  import('./components/CatalogAdminView').then((m) => ({ default: m.CatalogAdminView }))
);
const ExpensesView = lazy(() =>
  import('./components/ExpensesView').then((m) => ({ default: m.ExpensesView }))
);
const InvoicesShiftsView = lazy(() =>
  import('./components/InvoicesShiftsView').then((m) => ({ default: m.InvoicesShiftsView }))
);
const LabelDesignerView = lazy(() =>
  import('./components/LabelDesignerView').then((m) => ({ default: m.LabelDesignerView }))
);
const LaravelBlueprintView = lazy(() =>
  import('./components/LaravelBlueprintView').then((m) => ({ default: m.LaravelBlueprintView }))
);
const NotificationsPushView = lazy(() =>
  import('./components/NotificationsPushView').then((m) => ({ default: m.NotificationsPushView }))
);
const PurchasesView = lazy(() =>
  import('./components/PurchasesView').then((m) => ({ default: m.PurchasesView }))
);
const ReportsView = lazy(() =>
  import('./components/ReportsView').then((m) => ({ default: m.ReportsView }))
);
const SalesProductVariantReportView = lazy(() =>
  import('./components/SalesProductVariantReportView').then((m) => ({ default: m.SalesProductVariantReportView }))
);
const DriverOrdersReportView = lazy(() =>
  import('./components/DriverOrdersReportView').then((m) => ({ default: m.DriverOrdersReportView }))
);
const SalesInvoiceView = lazy(() =>
  import('./components/SalesInvoiceView').then((m) => ({ default: m.SalesInvoiceView }))
);
const SalesReturnView = lazy(() =>
  import('./components/SalesReturnView').then((m) => ({ default: m.SalesReturnView }))
);
const SalesRepsView = lazy(() =>
  import('./components/SalesRepsView').then((m) => ({ default: m.SalesRepsView }))
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const SetupWizardView = lazy(() =>
  import('./components/SetupWizardView').then((m) => ({ default: m.SetupWizardView }))
);
const StoreAdminView = lazy(() =>
  import('./components/StoreAdminView').then((m) => ({ default: m.StoreAdminView }))
);
const SuppliersView = lazy(() =>
  import('./components/SuppliersView').then((m) => ({ default: m.SuppliersView }))
);
const UsersPermissionsView = lazy(() =>
  import('./components/UsersPermissionsView').then((m) => ({ default: m.UsersPermissionsView }))
);
const WarehouseReportView = lazy(() =>
  import('./components/WarehouseReportView').then((m) => ({ default: m.WarehouseReportView }))
);
const WarehouseView = lazy(() =>
  import('./components/WarehouseView').then((m) => ({ default: m.WarehouseView }))
);
const QuotationsView = lazy(() =>
  import('./components/QuotationsView').then((m) => ({ default: m.QuotationsView }))
);
const LoyaltyCrmView = lazy(() =>
  import('./components/LoyaltyCrmView').then((m) => ({ default: m.LoyaltyCrmView }))
);
const InstallmentsView = lazy(() =>
  import('./components/InstallmentsView').then((m) => ({ default: m.InstallmentsView }))
);
const SmartAnalyticsView = lazy(() =>
  import('./components/SmartAnalyticsView').then((m) => ({ default: m.SmartAnalyticsView }))
);
const AuditLogView = lazy(() =>
  import('./components/AuditLogView').then((m) => ({ default: m.AuditLogView }))
);
const CustomerDisplayView = lazy(() =>
  import('./components/CustomerDisplayView').then((m) => ({ default: m.CustomerDisplayView }))
);
const DriversSystemView = lazy(() =>
  import('./components/drivers/DriversSystemView').then((m) => ({ default: m.DriversSystemView }))
);
const DriverPortalView = lazy(() =>
  import('./components/drivers/DriverPortalView').then((m) => ({ default: m.DriverPortalView }))
);

const ViewLoadingFallback: React.FC = () => <ViewSkeleton />;

// Register PWA Service Worker with autoUpdate
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  registerSW({ immediate: true });
}

const WorkspaceShell: React.FC = () => {
  const {
    activeTab,
    setActiveTab,
    setActiveSubTab,
    toasts,
    dismissToast,
    isLoggedIn,
    sessionBootChecking,
    sessionBootState,
    sessionBootError,
    forceManualLogin,
    currentUser,
    currentTenant,
    storeSettings,
    unacceptedNewStoreOrdersCount,
    can,
    navigateTo,
  } = usePos();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [commandEverOpened, setCommandEverOpened] = useState(false);
  const [serverInstalled, setServerInstalled] = useState<boolean | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(
    () => readStorageString('mizan_sidebar_collapsed') === '1'
  );

  useEffect(() => {
    if (commandOpen) {
      setCommandEverOpened(true);
    }
  }, [commandOpen]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandEverOpened(true);
        setCommandOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen]);

  useEffect(() => {
    let active = true;
    fetch('/api/v1/install/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (active && json && typeof json.installed === 'boolean') {
          setServerInstalled(json.installed);
        }
      })
      .catch(() => {
        // Offline or unreachable — keep normal workspace access
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const companyTitle = currentTenant.name?.trim() || 'A33maly';
    const fullTitle = `${companyTitle} | A33maly`;
    document.title = fullTitle;

    const ogTitle = document.querySelector('meta[property="og:title"]');
    if (ogTitle) ogTitle.setAttribute('content', fullTitle);

    const appleTitle = document.querySelector('meta[name="apple-mobile-web-app-title"]');
    if (appleTitle) appleTitle.setAttribute('content', companyTitle);

    const logoDataUrl = currentTenant.settings.logoDataUrl || '';

    let favicon = document.querySelector('link[rel="icon"]') as HTMLLinkElement | null;
    if (!favicon) {
      favicon = document.createElement('link');
      favicon.rel = 'icon';
      document.head.appendChild(favicon);
    }
    if (logoDataUrl) {
      favicon.type = 'image/png';
      favicon.href = logoDataUrl;
    } else {
      favicon.type = 'image/svg+xml';
      favicon.href = '/icon.svg';
    }

    let appleIcon = document.querySelector('link[rel="apple-touch-icon"]') as HTMLLinkElement | null;
    if (!appleIcon) {
      appleIcon = document.createElement('link');
      appleIcon.rel = 'apple-touch-icon';
      document.head.appendChild(appleIcon);
    }
    appleIcon.href = logoDataUrl || '/apple-touch-icon.png';

    const logoVersion = logoDataUrl
      ? `${logoDataUrl.length}_${logoDataUrl.slice(-16).replace(/[^a-zA-Z0-9]/g, '')}`
      : 'default';
    let manifestLink = document.querySelector('link[rel="manifest"]') as HTMLLinkElement | null;
    if (!manifestLink) {
      manifestLink = document.createElement('link');
      manifestLink.rel = 'manifest';
      document.head.appendChild(manifestLink);
    }
    if (currentTenant.id && serverInstalled !== false) {
      manifestLink.href = `/api/v1/manifest.webmanifest?tenantId=${encodeURIComponent(currentTenant.id)}&v=${encodeURIComponent(logoVersion)}`;
    }
  }, [currentTenant.id, currentTenant.name, currentTenant.settings.logoDataUrl, serverInstalled]);

  // Dynamic @page rule syncing user-selected paper size (A4 / Letter) and printPreferences margins in mm
  useEffect(() => {
    const prefs = resolveEffectivePrintPreferences(currentTenant.settings);
    const paperSize =
      currentTenant.settings.paperSize === 'letter' ||
      prefs.credit === 'letter' ||
      prefs.credit === 'dot_matrix'
        ? 'letter'
        : 'A4';
    const m = prefs.marginsMm;
    const clampMargin = (val: number | undefined, fallback: number) => {
      const n = Number(val);
      if (!Number.isFinite(n)) return fallback;
      return Math.min(45, Math.max(0, Math.round(n)));
    };
    const top = clampMargin(m?.top, 10);
    const right = clampMargin(m?.right, 10);
    const bottom = clampMargin(m?.bottom, 10);
    const left = clampMargin(m?.left, 10);

    document.documentElement.dataset.paperSize = paperSize === 'letter' ? 'letter' : 'a4';
    document.documentElement.dataset.receiptWidth = currentTenant.settings.receiptWidth === '58mm' ? '58' : '80';
    document.documentElement.dataset.marginTop = String(top);
    document.documentElement.dataset.marginRight = String(right);
    document.documentElement.dataset.marginBottom = String(bottom);
    document.documentElement.dataset.marginLeft = String(left);

    let styleEl = document.getElementById('a33maly-dynamic-page-style') as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = 'a33maly-dynamic-page-style';
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = `@media print { @page { size: ${paperSize} portrait; margin: ${top}mm ${right}mm ${bottom}mm ${left}mm; } }`;
  }, [
    currentTenant.settings,
    currentTenant.settings.paperSize,
    currentTenant.settings.printMargins,
    currentTenant.settings.printPreferences,
    currentTenant.settings.receiptWidth,
  ]);

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      writeStorageString('mizan_sidebar_collapsed', next ? '1' : '0');
      return next;
    });
  };

  const renderTab = () => {
    switch (activeTab) {
      case 'dashboard':
        return <DashboardView />;
      case 'pos':
        return <PosTerminalView />;
      case 'sales':
        return <SalesInvoiceView />;
      case 'catalog':
        return <CatalogAdminView />;
      case 'invoices':
        return <InvoicesShiftsView />;
      case 'sales_returns':
        return <SalesReturnView />;
      case 'purchases':
        return <PurchasesView />;
      case 'suppliers':
        return <SuppliersView />;
      case 'expenses':
        return <ExpensesView />;
      case 'reports':
        return <ReportsView />;
      case 'sales_report':
        return <SalesProductVariantReportView />;
      case 'driver_orders_report':
        return <DriverOrdersReportView />;
      case 'sales_reps':
        return <SalesRepsView />;
      case 'inventory_report':
        return <WarehouseReportView />;
      case 'warehouse':
        return <WarehouseView />;
      case 'warehouse_report':
        return <WarehouseReportView />;
      case 'accounting':
        return <AccountingView />;
      case 'accounting_report':
        return <AccountingReportView />;
      case 'labels':
        return <LabelDesignerView />;
      case 'notifications':
        return <NotificationsPushView />;
      case 'api':
        return <ApiWebhooksView />;
      case 'users':
        return <UsersPermissionsView />;
      case 'settings':
        return <SettingsView />;
      case 'print_templates':
        return <SettingsView forcedTab="printing" />;
      case 'store_admin':
        return <StoreAdminView />;
      case 'drivers':
        return <DriversSystemView />;
      case 'driver_portal':
        return currentUser.role === 'driver' ? <DriverPortalView /> : <DashboardView />;
      case 'quotations':
        return <QuotationsView />;
      case 'loyalty':
        return <LoyaltyCrmView />;
      case 'installments':
        return <InstallmentsView />;
      case 'smart_analytics':
        return <SmartAnalyticsView />;
      case 'audit_log':
        return <AuditLogView />;
      case 'blueprint':
        return <LaravelBlueprintView />;
      default:
        return <DashboardView />;
    }
  };

  const isDriverOnly = isLoggedIn && currentUser.role === 'driver';
  const isPosScreen = activeTab === 'pos';

  if (sessionBootState === 'error') {
    return (
      <div className="min-h-screen w-full flex items-center justify-center bg-slate-950 text-slate-100 p-4" dir="rtl">
        <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center mx-auto text-rose-400">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-base font-extrabold text-slate-100">تعذر بدء الجلسة الإدارية</h3>
            <p className="text-xs text-slate-400 mt-1">{sessionBootError || 'تعذر الاتصال بالخادم — تحقق من الشبكة أو صلاحية الجلسة.'}</p>
          </div>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold transition-colors"
            >
              إعادة المحاولة
            </button>
            <button
              type="button"
              onClick={() => {
                forceManualLogin();
              }}
              className="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition-colors"
            >
              تسجيل الدخول يدوياً
            </button>
          </div>
        </div>
      </div>
    );
  }

  if ((import.meta.env?.PROD && serverInstalled === null) || sessionBootChecking) {
    return (
      <div className="min-h-screen w-full flex items-center justify-center bg-slate-950 text-slate-100" dir="rtl">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-teal-600/20 border border-teal-500/40 flex items-center justify-center">
            <div className="w-5 h-5 rounded-full border-2 border-teal-400 border-t-transparent animate-spin" />
          </div>
          <p className="text-xs font-bold text-slate-300">جاري تجهيز بوابة الدخول...</p>
        </div>
      </div>
    );
  }

  if (serverInstalled === false) {
    return (
      <Suspense fallback={<ViewLoadingFallback />}>
        <SetupWizardView
          isInitialBoot
          onCompleted={() => {
            setServerInstalled(true);
            window.location.reload();
          }}
        />
      </Suspense>
    );
  }

  if (!isLoggedIn) {
    return (
      <div className="ui-app-canvas h-screen h-dvh w-full overflow-hidden bg-slate-950 text-slate-100">
        <LoginModal onSuccess={() => {}} />
        <InstallPrompt enabled={currentTenant.settings.pwaInstallPromptEnabled !== false} />
      </div>
    );
  }

  const mobileNavItems = [
    { id: 'dashboard', label: 'الرئيسية', tab: 'dashboard' as const, icon: LayoutDashboard, show: true },
    { id: 'pos', label: 'البيع POS', tab: 'pos' as const, icon: ShoppingCart, show: can('pos.sell') },
    { id: 'catalog', label: 'المنتجات', tab: 'catalog' as const, icon: Package, show: can('catalog.manage') },
    { id: 'invoices', label: 'الفواتير', tab: 'invoices' as const, icon: Receipt, show: can('invoice.view') },
  ].filter((item) => item.show);
  const showMobileBottomNav = !isPosScreen && !isDriverOnly;

  return (
    <div className="ui-app-canvas h-screen h-dvh w-full flex overflow-hidden bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">

      {!isPosScreen && !isDriverOnly && (
        <SidebarNav
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
          collapsed={sidebarCollapsed}
          onToggleCollapse={toggleSidebarCollapsed}
        />
      )}

      {/* Main Workspace Area with independent scroll (full-viewport dual-pane on desktop POS) */}
      <div className={`flex-1 flex flex-col h-full min-w-0 print:h-auto print:overflow-visible ${isPosScreen ? 'overflow-y-auto lg:overflow-hidden' : 'overflow-y-auto'}`}>
        {!isPosScreen && (
          <TopStatusBar
            onToggleMobileMenu={() => setMobileMenuOpen(true)}
            onOpenCommandPalette={() => setCommandOpen(true)}
          />
        )}
        <FiscalYearSwitcherBar />
        {unacceptedNewStoreOrdersCount > 0 && (
          <div className={`no-print ${isPosScreen ? 'px-2 sm:px-2.5 lg:px-3 pt-2' : 'px-3 sm:px-4 lg:px-6 pt-2.5'}`}>
            <div className={`${isPosScreen ? 'max-w-none' : 'max-w-[1600px]'} mx-auto flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-500 text-slate-950 px-4 py-2.5 shadow-md`}>
              <div className="flex items-center gap-2 text-xs sm:text-sm font-extrabold">
                <BellRing className="w-4 h-4 animate-bounce shrink-0" />
                <span>
                  يوجد {unacceptedNewStoreOrdersCount} طلب جديد من المتجر الإلكتروني بانتظار القبول!
                </span>
              </div>
              <div className="flex items-center gap-2">
                {storeSettings.soundAlertEnabled && (
                  <button
                    type="button"
                    onClick={() => startContinuousOrderAlert(storeSettings.customAlertSoundDataUrl)}
                    className="px-3 py-1 rounded-lg bg-slate-950/15 hover:bg-slate-950/25 text-xs font-bold"
                  >
                    تشغيل الجرس
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (isDriverOnly) {
                      window.dispatchEvent(new CustomEvent('mizan_driver_show_available'));
                    } else {
                      setActiveTab('store_admin');
                      setActiveSubTab('orders');
                    }
                  }}
                  className="px-3 py-1 rounded-lg bg-slate-950 text-white hover:bg-slate-800 text-xs font-bold"
                >
                  عرض الطلبات
                </button>
              </div>
            </div>
          </div>
        )}
        <main className={`flex-1 w-full mx-auto ${isPosScreen ? 'p-2 sm:p-2.5 lg:p-3 max-w-none flex flex-col lg:h-full lg:min-h-0' : `p-3 sm:p-4 lg:p-6 max-w-[1600px] ${showMobileBottomNav ? 'pb-20 lg:pb-6' : ''}`}`}>
          <Suspense fallback={<ViewLoadingFallback />}>{isDriverOnly ? <DriverPortalView /> : renderTab()}</Suspense>
        </main>
      </div>

      {/* Mobile & Tablet Thumb-Zone Bottom Navigation Bar (like Storefront) */}
      {showMobileBottomNav && (
        <nav
          aria-label="التنقل السريع"
          className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 shadow-[0_-4px_16px_rgba(15,23,42,0.06)] pb-[env(safe-area-inset-bottom)] no-print"
        >
          <div
            className="grid h-14 px-1"
            style={{ gridTemplateColumns: `repeat(${mobileNavItems.length + 1}, minmax(0, 1fr))` }}
          >
            {mobileNavItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.tab;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTo(item.tab, null)}
                  className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition-colors ${
                    isActive
                      ? 'text-teal-700 dark:text-teal-400'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-5 h-5" />
                  <span className="truncate max-w-full px-0.5">{item.label}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
            >
              <Menu className="w-5 h-5" />
              <span>القائمة</span>
            </button>
          </div>
        </nav>
      )}

      {/* Toast Stack */}
      <div
        role="status"
        aria-live="polite"
        className={`fixed ${showMobileBottomNav ? 'bottom-16 lg:bottom-4' : 'bottom-4'} left-3 right-3 sm:left-4 sm:right-auto z-50 space-y-2 sm:max-w-sm no-print`}
      >
        {toasts.map((t) => (
          <button
            type="button"
            key={t.id}
            onClick={() => dismissToast(t.id)}
            aria-label={`إغلاق التنبيه: ${t.text}`}
            className={`ui-glass-toast w-full text-right cursor-pointer rounded-xl px-4 py-3 text-xs font-semibold shadow-lg border transition-all ${
              t.type === 'success'
                ? 'bg-emerald-900/90 text-white border-emerald-700/80'
                : t.type === 'error'
                ? 'bg-rose-900/90 text-white border-rose-700/80'
                : t.type === 'warning'
                ? 'bg-amber-800/90 text-white border-amber-600/80'
                : 'bg-slate-900/90 text-white border-slate-700/80'
            }`}
          >
            {t.text}
          </button>
        ))}
      </div>

      {/* Global Command Palette (Ctrl+K) */}
      {commandEverOpened && (
        <Suspense fallback={null}>
          <GlobalCommandPalette open={commandOpen} onClose={() => setCommandOpen(false)} />
        </Suspense>
      )}
      <InstallPrompt enabled={currentTenant.settings.pwaInstallPromptEnabled !== false} />
    </div>
  );
};

function detectCustomerDisplayRoute(): boolean {
  if (typeof window === 'undefined') return false;
  const p = window.location.pathname;
  const params = new URLSearchParams(window.location.search);
  return params.get('customerDisplay') === '1' || p === '/customer-display' || p.startsWith('/customer-display/');
}

export default function App() {
  const [isStoreRoute, setIsStoreRoute] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const p = window.location.pathname;
    return p === '/store' || p.startsWith('/store/');
  });
  const [isCustomerDisplayRoute, setIsCustomerDisplayRoute] = useState<boolean>(detectCustomerDisplayRoute);

  useEffect(() => {
    const syncRoute = () => {
      const p = window.location.pathname;
      setIsStoreRoute(p === '/store' || p.startsWith('/store/'));
      setIsCustomerDisplayRoute(detectCustomerDisplayRoute());
    };
    window.addEventListener('popstate', syncRoute);
    return () => window.removeEventListener('popstate', syncRoute);
  }, []);

  if (isCustomerDisplayRoute) {
    return (
      <ErrorBoundary>
        <Suspense fallback={<ViewLoadingFallback />}>
          <CustomerDisplayView />
        </Suspense>
        <GlobalSearchableSelect />
      </ErrorBoundary>
    );
  }

  if (isStoreRoute) {
    return (
      <ErrorBoundary>
        <Suspense fallback={<ViewLoadingFallback />}>
          <StorefrontView />
        </Suspense>
        <GlobalSearchableSelect />
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <PosProvider>
        <ErrorBoundary>
          <WorkspaceShell />
        </ErrorBoundary>
      </PosProvider>
      <GlobalSearchableSelect />
    </ErrorBoundary>
  );
}
