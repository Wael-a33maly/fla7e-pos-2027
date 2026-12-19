import React, { useEffect, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';
import { AccountingReportView } from './components/AccountingReportView';
import { AccountingView } from './components/AccountingView';
import { ApiWebhooksView } from './components/ApiWebhooksView';
import { CatalogAdminView } from './components/CatalogAdminView';
import { DashboardView } from './components/DashboardView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ExpensesView } from './components/ExpensesView';
import { InventoryReportView } from './components/InventoryReportView';
import { InvoicesShiftsView } from './components/InvoicesShiftsView';
import { LabelDesignerView } from './components/LabelDesignerView';
import { LaravelBlueprintView } from './components/LaravelBlueprintView';
import { LoginModal } from './components/LoginModal';
import { NotificationsPushView } from './components/NotificationsPushView';
import { PosTerminalView } from './components/PosTerminalView';
import { PrintTemplatesView } from './components/PrintTemplatesView';
import { PurchasesView } from './components/PurchasesView';
import { ReportsView } from './components/ReportsView';
import { SalesProductVariantReportView } from './components/SalesProductVariantReportView';
import { SalesRepsView } from './components/SalesRepsView';
import { SettingsView } from './components/SettingsView';
import { SetupWizardView } from './components/SetupWizardView';
import { SidebarNav } from './components/SidebarNav';
import { SuppliersView } from './components/SuppliersView';
import { TopStatusBar } from './components/TopStatusBar';
import { UsersPermissionsView } from './components/UsersPermissionsView';
import { WarehouseReportView } from './components/WarehouseReportView';
import { WarehouseView } from './components/WarehouseView';
import { PosProvider, usePos } from './context/PosContext';

// Register PWA Service Worker with autoUpdate
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  registerSW({ immediate: true });
}

const WorkspaceShell: React.FC = () => {
  const { activeTab, toasts, dismissToast, isLoggedIn, currentTenant } = usePos();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [serverInstalled, setServerInstalled] = useState<boolean | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(
    () => localStorage.getItem('mizan_sidebar_collapsed') === '1'
  );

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
    manifestLink.href = `/api/v1/manifest.webmanifest?tenantId=${encodeURIComponent(currentTenant.id)}&v=${encodeURIComponent(logoVersion)}`;
  }, [currentTenant.id, currentTenant.name, currentTenant.settings.logoDataUrl]);

  // Dynamic @page rule syncing user-selected paper size (A4 / Letter) and print margins in mm
  useEffect(() => {
    const paperSize = currentTenant.settings.paperSize === 'letter' ? 'letter' : 'A4';
    const m = currentTenant.settings.printMargins;
    const clampMargin = (val: number | undefined, fallback: number) => {
      const n = Number(val);
      if (!Number.isFinite(n)) return fallback;
      return Math.min(40, Math.max(0, Math.round(n)));
    };
    const top = clampMargin(m?.top, 10);
    const right = clampMargin(m?.right, 10);
    const bottom = clampMargin(m?.bottom, 10);
    const left = clampMargin(m?.left, 10);

    let styleEl = document.getElementById('a33maly-dynamic-page-style') as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = 'a33maly-dynamic-page-style';
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = `@media print { @page { size: ${paperSize} portrait; margin: ${top}mm ${right}mm ${bottom}mm ${left}mm; } }`;
  }, [currentTenant.settings.paperSize, currentTenant.settings.printMargins]);

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem('mizan_sidebar_collapsed', next ? '1' : '0');
      return next;
    });
  };

  const renderTab = () => {
    switch (activeTab) {
      case 'dashboard':
        return <DashboardView />;
      case 'pos':
        return <PosTerminalView />;
      case 'catalog':
        return <CatalogAdminView />;
      case 'invoices':
        return <InvoicesShiftsView />;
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
      case 'sales_reps':
        return <SalesRepsView />;
      case 'inventory_report':
        return <InventoryReportView />;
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
        return <PrintTemplatesView />;
      case 'blueprint':
        return <LaravelBlueprintView />;
      default:
        return <DashboardView />;
    }
  };

  const isPosScreen = activeTab === 'pos';

  if (serverInstalled === false) {
    return (
      <SetupWizardView
        isInitialBoot
        onCompleted={() => {
          setServerInstalled(true);
          window.location.reload();
        }}
      />
    );
  }

  return (
    <div className="h-screen h-dvh w-screen flex overflow-hidden bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Elegant Login Screen if user is not logged in */}
      {!isLoggedIn && <LoginModal onSuccess={() => {}} />}

      {!isPosScreen && (
        <SidebarNav
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
          collapsed={sidebarCollapsed}
          onToggleCollapse={toggleSidebarCollapsed}
        />
      )}

      {/* Main Workspace Area with independent scroll */}
      <div className="flex-1 flex flex-col h-full min-w-0 overflow-y-auto">
        <TopStatusBar onToggleMobileMenu={() => setMobileMenuOpen(true)} />
        <main className={`flex-1 w-full mx-auto ${isPosScreen ? 'p-2.5 sm:p-3 lg:p-4 max-w-[1800px]' : 'p-3 sm:p-4 lg:p-6 max-w-[1600px]'}`}>
          {renderTab()}
        </main>
      </div>

      {/* Toast Stack */}
      <div className="fixed bottom-4 left-3 right-3 sm:left-4 sm:right-auto z-50 space-y-2 sm:max-w-sm no-print">
        {toasts.map((t) => (
          <div
            key={t.id}
            onClick={() => dismissToast(t.id)}
            className={`cursor-pointer rounded-xl px-4 py-3 text-xs font-semibold shadow-lg border transition-all ${
              t.type === 'success'
                ? 'bg-emerald-900 text-white border-emerald-700'
                : t.type === 'error'
                ? 'bg-rose-900 text-white border-rose-700'
                : t.type === 'warning'
                ? 'bg-amber-800 text-white border-amber-600'
                : 'bg-slate-900 text-white border-slate-700'
            }`}
          >
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <PosProvider>
        <ErrorBoundary>
          <WorkspaceShell />
        </ErrorBoundary>
      </PosProvider>
    </ErrorBoundary>
  );
}
