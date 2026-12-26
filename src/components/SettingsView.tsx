import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  CreditCard,
  DatabaseBackup,
  Download,
  FileText,
  History,
  ImagePlus,
  KeyRound,
  Loader2,
  Lock,
  PackageCheck,
  Palette,
  Plus,
  Printer,
  RefreshCw,
  Rocket,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { usePos } from '../context/PosContext';
import { InvoicePaperSize, PrintPageMargins } from '../types/pos';
import { formatDateTimeEn } from '../utils/formatters';
import { SetupWizardView } from './SetupWizardView';
import { AutoBackupPanel } from './settings/AutoBackupPanel';
import { AppearanceSettingsPanel } from './settings/AppearanceSettingsPanel';

type SettingsTabKey = 'company' | 'appearance' | 'printing' | 'pos_sales' | 'hosting' | 'security';

function resizeLogoToSquarePng(file: File, size = 512): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة ملف الصورة.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('ملف الصورة غير صالح أو غير مدعوم.'));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('تعذر تجهيز مساحة معالجة الصورة.'));
          return;
        }
        ctx.clearRect(0, 0, size, size);
        const padding = Math.round(size * 0.06);
        const maxDim = size - padding * 2;
        const scale = Math.min(maxDim / (img.width || size), maxDim / (img.height || size));
        const drawW = Math.max(1, Math.round((img.width || size) * scale));
        const drawH = Math.max(1, Math.round((img.height || size) * scale));
        const offsetX = Math.round((size - drawW) / 2);
        const offsetY = Math.round((size - drawH) / 2);
        ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
        resolve(canvas.toDataURL('image/png'));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

const DEFAULT_MARGINS: PrintPageMargins = { top: 10, right: 10, bottom: 10, left: 10 };

const MARGIN_PRESETS: { id: string; label: string; margins: PrintPageMargins }[] = [
  { id: 'tight', label: 'ضيّقة (5 مم)', margins: { top: 5, right: 5, bottom: 5, left: 5 } },
  { id: 'normal', label: 'قياسية (10 مم)', margins: { top: 10, right: 10, bottom: 10, left: 10 } },
  { id: 'medium', label: 'مريحة (15 مم)', margins: { top: 15, right: 12, bottom: 15, left: 12 } },
  { id: 'wide', label: 'واسعة (20 مم)', margins: { top: 20, right: 18, bottom: 20, left: 18 } },
];

export const SettingsView: React.FC = () => {
  const {
    currentTenant,
    paymentMethods,
    updateTenantSettings,
    updatePaymentMethods,
    notifyToast,
    can,
    isSuperAdmin,
    navigateTo,
    activeSubTab,
    getAuthHeaders,
    restoreTenantBackup,
  } = usePos();

  const canCompany = isSuperAdmin || can('settings.company') || can('settings.manage');
  const canInvoicing = isSuperAdmin || can('settings.invoicing') || can('settings.manage');
  const canPayments = isSuperAdmin || can('settings.payments') || can('settings.manage');
  const canHosting = isSuperAdmin || can('settings.hosting') || can('tenant.super_admin');
  const canSecurity = isSuperAdmin || can('settings.security') || can('settings.manage');

  const availableTabs: { key: SettingsTabKey; label: string; icon: React.ComponentType<{ className?: string }>; allowed: boolean }[] = [
    { key: 'company', label: 'بيانات الشركة والشعار', icon: Building2, allowed: canCompany },
    { key: 'appearance', label: 'المظهر والثيم', icon: Palette, allowed: canCompany || canInvoicing || canPayments || isSuperAdmin },
    { key: 'printing', label: 'الفواتير والورق والهوامش', icon: Printer, allowed: canInvoicing },
    { key: 'pos_sales', label: 'المبيعات وطرق الدفع', icon: CreditCard, allowed: canPayments },
    { key: 'hosting', label: 'حزمة الاستضافة وقاعدة البيانات', icon: PackageCheck, allowed: canHosting },
    { key: 'security', label: 'الأمان والجلسات', icon: ShieldCheck, allowed: canSecurity },
  ];

  const visibleTabs = availableTabs.filter((t) => t.allowed);

  const [activeTab, setActiveTab] = useState<SettingsTabKey>(() => {
    if (activeSubTab && ['company', 'appearance', 'printing', 'pos_sales', 'hosting', 'security'].includes(activeSubTab)) {
      return activeSubTab as SettingsTabKey;
    }
    return visibleTabs[0]?.key || 'company';
  });

  useEffect(() => {
    if (activeSubTab && ['company', 'appearance', 'printing', 'pos_sales', 'hosting', 'security'].includes(activeSubTab)) {
      setActiveTab(activeSubTab as SettingsTabKey);
    }
  }, [activeSubTab]);

  const [companyName, setCompanyName] = useState(currentTenant.name);
  const [form, setForm] = useState(currentTenant.settings);
  const [newPmName, setNewPmName] = useState('');
  const [newPmType, setNewPmType] = useState<'cash' | 'knet' | 'card' | 'credit'>('card');
  const [logoUploading, setLogoUploading] = useState(false);
  const [showSetupWizard, setShowSetupWizard] = useState(false);
  const [downloadingPkg, setDownloadingPkg] = useState(false);
  const [pkgInfo, setPkgInfo] = useState<{
    version: string;
    lastUpdatedAt: string;
    distReady: boolean;
    dbDriver?: string;
    nodeVersion?: string;
  } | null>(null);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const backupVerifyInputRef = useRef<HTMLInputElement | null>(null);
  const [backupLoading, setBackupLoading] = useState(false);
  const [verifyingBackup, setVerifyingBackup] = useState(false);
  const [backupVerifyResult, setBackupVerifyResult] = useState<{
    valid: boolean;
    checksumMatch: boolean;
    message: string;
    createdAt?: string | null;
    counts?: Record<string, number>;
    rawPayload?: unknown;
  } | null>(null);
  const [confirmServerRestore, setConfirmServerRestore] = useState(false);
  const [restoringServerBackup, setRestoringServerBackup] = useState(false);
  const [dbHealth, setDbHealth] = useState<{
    driver: string;
    tableCount: number;
    storeFileExists: boolean;
    storeFileSizeBytes: number;
    mysqlSync?: {
      status: string;
      lastSyncedAt: string | null;
      lastError: string | null;
      retryCount: number;
    };
  } | null>(null);
  const [serverAuditLogs, setServerAuditLogs] = useState<
    Array<{
      id: string;
      action: string;
      entity: string;
      userName: string;
      details?: string;
      createdAt: string;
    }>
  >([]);
  const [auditQuery, setAuditQuery] = useState('');
  const [auditLoading, setAuditLoading] = useState(false);

  const currentMargins: PrintPageMargins = {
    top: form.printMargins?.top ?? DEFAULT_MARGINS.top,
    right: form.printMargins?.right ?? DEFAULT_MARGINS.right,
    bottom: form.printMargins?.bottom ?? DEFAULT_MARGINS.bottom,
    left: form.printMargins?.left ?? DEFAULT_MARGINS.left,
  };

  const currentPaperSize: InvoicePaperSize = form.paperSize === 'letter' ? 'letter' : 'a4';

  const updateMargin = (side: keyof PrintPageMargins, raw: string) => {
    const n = Number(raw);
    const clamped = Number.isFinite(n) ? Math.min(40, Math.max(0, Math.round(n))) : 0;
    setForm({
      ...form,
      printMargins: {
        ...currentMargins,
        [side]: clamped,
      },
    });
  };

  useEffect(() => {
    Promise.all([
      fetch('/api/v1/hosting/package-info').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch('/api/v1/install/status').then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([pkgRes, instRes]) => {
      if (pkgRes?.success || instRes?.success) {
        setPkgInfo({
          version: pkgRes?.version || '1.0.0',
          lastUpdatedAt: pkgRes?.lastUpdatedAt || new Date().toISOString(),
          distReady: Boolean(pkgRes?.distReady),
          dbDriver: instRes?.dbConfig?.driver || 'file',
          nodeVersion: instRes?.nodeVersion || '',
        });
      }
    });
  }, []);

  const loadAuditLogs = async (queryText = auditQuery) => {
    setAuditLoading(true);
    try {
      const params = new URLSearchParams({ limit: '40' });
      if (queryText.trim()) params.set('q', queryText.trim());
      const res = await fetch(`/api/v1/audit-logs?${params.toString()}`, {
        headers: getAuthHeaders(),
      });
      if (res.ok) {
        const json = await res.json();
        setServerAuditLogs(Array.isArray(json?.data) ? json.data : []);
      }
    } catch {
      notifyToast('error', 'تعذر تحميل سجل التدقيق من الخادم.');
    } finally {
      setAuditLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'security') {
      void loadAuditLogs('');
    } else if (activeTab === 'hosting') {
      fetch('/api/v1/db/health')
        .then((r) => (r.ok ? r.json() : null))
        .then((json) => {
          if (json?.success) setDbHealth(json);
        })
        .catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, currentTenant.id]);

  const handleDownloadBackup = async () => {
    setBackupLoading(true);
    try {
      const res = await fetch('/api/v1/admin/backup', {
        headers: getAuthHeaders(),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.message || 'تعذر تصدير النسخة الاحتياطية.');
      }
      const json = await res.json();
      const blob = new Blob([JSON.stringify(json, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `a33maly-backup-${currentTenant.id}-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notifyToast('success', 'تم تحميل النسخة الاحتياطية بصمة SHA-256 بنجاح.');
    } catch (e) {
      notifyToast('error', e instanceof Error ? e.message : 'تعذر تحميل النسخة الاحتياطية.');
    } finally {
      setBackupLoading(false);
    }
  };

  const handleVerifyBackupFile = async (file: File) => {
    setVerifyingBackup(true);
    setBackupVerifyResult(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await fetch('/api/v1/admin/backup/verify', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(parsed),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBackupVerifyResult({
          valid: false,
          checksumMatch: false,
          message: json?.message || 'ملف النسخة الاحتياطية غير صالح.',
        });
        return;
      }
      setConfirmServerRestore(false);
      setBackupVerifyResult({
        valid: Boolean(json.valid),
        checksumMatch: Boolean(json.checksumMatch),
        message: String(json.message || ''),
        createdAt: json.createdAt || null,
        counts: json.counts || undefined,
        rawPayload: parsed,
      });
    } catch {
      setBackupVerifyResult({
        valid: false,
        checksumMatch: false,
        message: 'تعذر قراءة الملف كملف JSON صالح.',
      });
    } finally {
      setVerifyingBackup(false);
      if (backupVerifyInputRef.current) backupVerifyInputRef.current.value = '';
    }
  };

  const handleDownloadHostingPackage = async () => {
    try {
      setDownloadingPkg(true);
      notifyToast('info', 'جاري بناء وتحديث حزمة التطبيق وقاعدة البيانات للاستضافة...');
      const res = await fetch('/api/v1/hosting/package.zip', {
        headers: getAuthHeaders(),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.message || 'تعذر تنزيل حزمة الاستضافة.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const dateTag = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `a33maly-hostinger-${dateTag}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notifyToast('success', 'تم تنزيل حزمة الاستضافة المحدّثة بنجاح شاملة قاعدة البيانات المحدثة.');
    } catch (err) {
      notifyToast('error', err instanceof Error ? err.message : 'فشل تنزيل حزمة الاستضافة.');
    } finally {
      setDownloadingPkg(false);
    }
  };

  useEffect(() => {
    setCompanyName(currentTenant.name);
    setForm(currentTenant.settings);
  }, [currentTenant.name, currentTenant.settings]);

  const handleSaveCompanyAndSettings = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleanName = companyName.trim();
    if (!cleanName) {
      notifyToast('warning', 'يرجى إدخال اسم الشركة.');
      return;
    }
    updateTenantSettings({
      ...currentTenant,
      name: cleanName,
      settings: {
        ...form,
        paperSize: currentPaperSize,
        printMargins: currentMargins,
      },
    });
  };

  const handleLogoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      notifyToast('error', 'يرجى اختيار ملف صورة صالح (PNG, JPG, WebP, SVG).');
      e.target.value = '';
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      notifyToast('error', 'الحد الأقصى لحجم ملف الشعار هو 5 ميجابايت.');
      e.target.value = '';
      return;
    }
    try {
      setLogoUploading(true);
      const pngDataUrl = await resizeLogoToSquarePng(file, 512);
      const nextSettings = { ...form, logoDataUrl: pngDataUrl };
      setForm(nextSettings);
      updateTenantSettings({
        ...currentTenant,
        name: companyName.trim() || currentTenant.name,
        settings: nextSettings,
      });
    } catch (err) {
      notifyToast('error', err instanceof Error ? err.message : 'حدث خطأ أثناء معالجة الشعار.');
    } finally {
      setLogoUploading(false);
      e.target.value = '';
    }
  };

  const handleRemoveLogo = () => {
    const nextSettings = { ...form, logoDataUrl: '' };
    setForm(nextSettings);
    updateTenantSettings({
      ...currentTenant,
      name: companyName.trim() || currentTenant.name,
      settings: nextSettings,
    });
  };

  if (!can('settings.manage') && visibleTabs.length === 0) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-2">
        <p className="text-base font-bold text-rose-600 dark:text-rose-400">ليست لديك صلاحية الوصول إلى الإعدادات العامة</p>
        <p className="text-xs text-slate-500">تتطلب هذه الشاشة صلاحية إدارة إعدادات النظام والشركة.</p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            {availableTabs.find((t) => t.key === activeTab)?.label || 'إعدادات التطبيق'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            تحكم منظم في بيانات الشركة، حجم الورق وهوامش الطباعة، نقطة البيع، حزمة الاستضافة، والأمان
          </p>
        </div>

        {(activeTab === 'company' || activeTab === 'printing' || activeTab === 'pos_sales') && (
          <button
            type="button"
            onClick={() => handleSaveCompanyAndSettings()}
            className="px-4 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold flex items-center gap-2 shadow-sm"
          >
            <Save className="w-4 h-4" />
            <span>حفظ الإعدادات</span>
          </button>
        )}
      </div>

      {/* In-page Segmented Tab Bar */}
      {visibleTabs.length > 1 && (
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 no-print">
          {visibleTabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => {
                  setActiveTab(tab.key);
                  navigateTo('settings', tab.key);
                }}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 border transition-all ${
                  active
                    ? 'bg-teal-700 text-white border-teal-700 shadow-sm'
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* TAB: Appearance & Theme */}
      {activeTab === 'appearance' && <AppearanceSettingsPanel />}

      {/* TAB 1: Company & Branding */}
      {activeTab === 'company' && (
        <form
          onSubmit={handleSaveCompanyAndSettings}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <Building2 className="w-4 h-4 text-teal-700 dark:text-teal-400" />
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">
                بيانات الشركة والهوية البصرية (الفواتير، تبويب المتصفح، وأيقونة التطبيق)
              </h3>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="lg:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block mb-1 text-slate-500 font-semibold">اسم الشركة / النشاط التجاري (عربي) *</label>
                <input
                  type="text"
                  required
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="مثال: أسواق النخيل هايبرماركت"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
                />
              </div>

              <div>
                <label className="block mb-1 text-slate-500 font-semibold">اسم الشركة بالإنجليزية (Company Name EN)</label>
                <input
                  type="text"
                  dir="ltr"
                  value={form.companyNameEn || ''}
                  onChange={(e) => setForm({ ...form, companyNameEn: e.target.value })}
                  placeholder="Al-Nakheel Hypermarket Co."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
                />
              </div>

              <div>
                <label className="block mb-1 text-slate-500">رقم الهاتف الرسمي</label>
                <input
                  type="text"
                  dir="ltr"
                  value={form.companyPhone || ''}
                  onChange={(e) => setForm({ ...form, companyPhone: e.target.value })}
                  placeholder="+965 2200 1100"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
                />
              </div>

              <div>
                <label className="block mb-1 text-slate-500">البريد الإلكتروني للشركة</label>
                <input
                  type="email"
                  dir="ltr"
                  value={form.companyEmail || ''}
                  onChange={(e) => setForm({ ...form, companyEmail: e.target.value })}
                  placeholder="info@company.com"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>

              <div>
                <label className="block mb-1 text-slate-500">الرقم الضريبي (VAT / Tax ID)</label>
                <input
                  type="text"
                  dir="ltr"
                  value={form.companyTaxNumber || ''}
                  onChange={(e) => setForm({ ...form, companyTaxNumber: e.target.value })}
                  placeholder="300012345600003"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
                />
              </div>

              <div>
                <label className="block mb-1 text-slate-500">رقم السجل التجاري</label>
                <input
                  type="text"
                  dir="ltr"
                  value={form.companyCommercialReg || ''}
                  onChange={(e) => setForm({ ...form, companyCommercialReg: e.target.value })}
                  placeholder="CR-10293847"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
                />
              </div>

              <div>
                <label className="block mb-1 text-slate-500">العنوان الرئيسي (عربي)</label>
                <input
                  type="text"
                  value={form.companyAddress || ''}
                  onChange={(e) => setForm({ ...form, companyAddress: e.target.value })}
                  placeholder="المدينة - المنطقة - الشارع"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>

              <div>
                <label className="block mb-1 text-slate-500">العنوان الرئيسي بالإنجليزية (Address EN)</label>
                <input
                  type="text"
                  dir="ltr"
                  value={form.companyAddressEn || ''}
                  onChange={(e) => setForm({ ...form, companyAddressEn: e.target.value })}
                  placeholder="Kuwait City - Salmiya - Salem Al-Mubarak St."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>

              <div>
                <label className="block mb-1 text-slate-500">بيانات ترويسة إضافية (عربي)</label>
                <input
                  type="text"
                  value={form.companyExtraAr || ''}
                  onChange={(e) => setForm({ ...form, companyExtraAr: e.target.value })}
                  placeholder="رقم الترخيص / النشاط التجاري / بيانات إضافية"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>

              <div>
                <label className="block mb-1 text-slate-500">بيانات ترويسة إضافية (إنجليزي)</label>
                <input
                  type="text"
                  dir="ltr"
                  value={form.companyExtraEn || ''}
                  onChange={(e) => setForm({ ...form, companyExtraEn: e.target.value })}
                  placeholder="License No / Commercial Activity / Extra Info"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 flex flex-col justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-20 h-20 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center overflow-hidden shrink-0 shadow-sm">
                  {form.logoDataUrl ? (
                    <img
                      src={form.logoDataUrl}
                      alt={companyName || 'شعار الشركة'}
                      className="w-full h-full object-contain p-1.5"
                    />
                  ) : (
                    <img src="/icon.svg" alt="الشعار الافتراضي" className="w-12 h-12 object-contain opacity-80" />
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="font-bold text-slate-900 dark:text-slate-100">شعار الشركة (Logo)</div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    يُستخدم تلقائياً في شاشة الدخول وترويسة الفواتير والسندات وأيقونة المتصفح والتطبيق.
                  </p>
                </div>
              </div>

              <input
                ref={logoInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                onChange={handleLogoFileChange}
                className="hidden"
              />

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={logoUploading}
                  onClick={() => logoInputRef.current?.click()}
                  className="flex-1 py-2 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 text-white font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span>{logoUploading ? 'جاري المعالجة...' : form.logoDataUrl ? 'تغيير الشعار' : 'رفع شعار الشركة'}</span>
                </button>
                {form.logoDataUrl && (
                  <button
                    type="button"
                    onClick={handleRemoveLogo}
                    className="py-2 px-2.5 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center gap-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>حذف</span>
                  </button>
                )}
              </div>

              <div className="text-[11px] text-slate-400 border-t border-slate-200 dark:border-slate-800 pt-2 flex items-center justify-between">
                <span>الصيغ: PNG, JPG, SVG, WebP</span>
                <span className="tabular-nums">512×512 PNG</span>
              </div>
            </div>
          </div>
        </form>
      )}

      {/* TAB 2: Invoicing, Paper Size (A4 / Letter) & Print Margins */}
      {activeTab === 'printing' && (
        <form onSubmit={handleSaveCompanyAndSettings} className="grid grid-cols-1 lg:grid-cols-12 gap-5 text-xs">
          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2 font-bold text-sm">
                <Printer className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                <span>إعدادات الورق وهوامش الطباعة والفواتير</span>
              </div>
              <button
                type="button"
                onClick={() => navigateTo('print_templates')}
                className="px-3 py-1.5 rounded-lg border border-teal-200 dark:border-teal-800 bg-teal-50/60 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300 font-semibold hover:bg-teal-100 dark:hover:bg-teal-950 inline-flex items-center gap-1.5"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>تصميم قوالب الطباعة</span>
              </button>
            </div>

            {/* Paper Size Selector (A4 / Letter) */}
            <div className="space-y-2">
              <label className="block font-bold text-slate-800 dark:text-slate-200">
                مقاس ورق طباعة الفواتير
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setForm({ ...form, paperSize: 'a4' })}
                  className={`p-4 rounded-xl border-2 text-right transition ${
                    currentPaperSize === 'a4'
                      ? 'border-teal-600 bg-teal-50/60 dark:bg-teal-950/30'
                      : 'border-slate-200 dark:border-slate-700 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-black text-sm text-slate-900 dark:text-slate-100">ورق A4 (قياسي)</span>
                    <span className="text-[11px] font-mono-tabular text-teal-700 dark:text-teal-400">210 × 297 mm</span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">المقاس المعتمد لمعظم الطابعات المكتبية في الشرق الأوسط وأوروبا.</p>
                </button>
                <button
                  type="button"
                  onClick={() => setForm({ ...form, paperSize: 'letter' })}
                  className={`p-4 rounded-xl border-2 text-right transition ${
                    currentPaperSize === 'letter'
                      ? 'border-teal-600 bg-teal-50/60 dark:bg-teal-950/30'
                      : 'border-slate-200 dark:border-slate-700 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-black text-sm text-slate-900 dark:text-slate-100">ورق Letter (أمريكي)</span>
                    <span className="text-[11px] font-mono-tabular text-teal-700 dark:text-teal-400">215.9 × 279.4 mm</span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">مناسب لطابعات ورق US Letter (8.5 × 11 إنش).</p>
                </button>
              </div>
            </div>

            {/* Print Margins Control (mm) */}
            <div className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="font-bold text-slate-800 dark:text-slate-200">
                  التحكم في هوامش الطباعة ({currentPaperSize === 'letter' ? 'Letter' : 'A4'}) بالمليمتر (mm)
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {MARGIN_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setForm({ ...form, printMargins: { ...preset.margins } })}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-teal-500 text-[11px] font-semibold transition"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block mb-1 text-slate-500 font-semibold">الهامش العلوي (mm)</label>
                  <input
                    type="number"
                    min={0}
                    max={40}
                    value={currentMargins.top}
                    onChange={(e) => updateMargin('top', e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-bold tabular-nums"
                  />
                </div>
                <div>
                  <label className="block mb-1 text-slate-500 font-semibold">الهامش السفلي (mm)</label>
                  <input
                    type="number"
                    min={0}
                    max={40}
                    value={currentMargins.bottom}
                    onChange={(e) => updateMargin('bottom', e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-bold tabular-nums"
                  />
                </div>
                <div>
                  <label className="block mb-1 text-slate-500 font-semibold">الهامش الأيمن (mm)</label>
                  <input
                    type="number"
                    min={0}
                    max={40}
                    value={currentMargins.right}
                    onChange={(e) => updateMargin('right', e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-bold tabular-nums"
                  />
                </div>
                <div>
                  <label className="block mb-1 text-slate-500 font-semibold">الهامش الأيسر (mm)</label>
                  <input
                    type="number"
                    min={0}
                    max={40}
                    value={currentMargins.left}
                    onChange={(e) => updateMargin('left', e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-bold tabular-nums"
                  />
                </div>
              </div>
              <p className="text-[11px] text-slate-500">
                تُطبَّق الهوامش ومقاس الورق تلقائياً عند طباعة الفواتير النقدية والآجلة ونقدية تحت التحصيل.
              </p>
            </div>

            {/* Invoice Mode & Printer Connection */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block mb-1 text-slate-500 font-semibold">وضع نظام الفواتير في نقطة البيع</label>
                <select
                  value={form.invoiceSystemMode || 'thermal_only'}
                  onChange={(e) =>
                    setForm({ ...form, invoiceSystemMode: e.target.value as 'thermal_only' | 'multi_invoice' })
                  }
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
                >
                  <option value="thermal_only">طباعة حرارية فقط للفواتير</option>
                  <option value="multi_invoice">نظام فواتير متعدد (نقدية · آجلة · تحت التحصيل)</option>
                </select>
              </div>
              <div>
                <label className="block mb-1 text-slate-500 font-semibold">صيغة الطباعة الافتراضية</label>
                <select
                  value={form.defaultPrintFormat || 'thermal'}
                  onChange={(e) => setForm({ ...form, defaultPrintFormat: e.target.value as 'thermal' | 'a4' })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
                >
                  <option value="thermal">فاتورة حرارية (Thermal)</option>
                  <option value="a4">فاتورة ورقية ({currentPaperSize === 'letter' ? 'Letter' : 'A4'})</option>
                </select>
              </div>
              <div>
                <label className="block mb-1 text-slate-500 font-semibold">عرض الفاتورة الحرارية</label>
                <select
                  value={form.receiptWidth}
                  onChange={(e) => setForm({ ...form, receiptWidth: e.target.value as '80mm' | '58mm' })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="80mm">80mm (قياسي)</option>
                  <option value="58mm">58mm (مصغر)</option>
                </select>
              </div>
              <div>
                <label className="block mb-1 text-slate-500 font-semibold">منفذ الطباعة الافتراضي</label>
                <select
                  value={form.printerConnection}
                  onChange={(e) => setForm({ ...form, printerConnection: e.target.value as typeof form.printerConnection })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="browser">طباعة المتصفح</option>
                  <option value="qz_tray">QZ Tray</option>
                  <option value="webusb">WebUSB API</option>
                  <option value="ip_9100">IP:9100 Raw TCP</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block mb-1 text-slate-500">ترويسة الفاتورة الحرارية</label>
                <input
                  type="text"
                  value={form.receiptHeader}
                  onChange={(e) => setForm({ ...form, receiptHeader: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="block mb-1 text-slate-500">تذييل الفاتورة الحرارية</label>
                <input
                  type="text"
                  value={form.receiptFooter}
                  onChange={(e) => setForm({ ...form, receiptFooter: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
            </div>
          </div>

          {/* Live Paper & Margins Preview */}
          <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col items-center justify-center gap-4">
            <div className="w-full flex items-center justify-between">
              <span className="font-bold text-sm">معاينة الورقة والهوامش</span>
              <span className="text-[11px] font-mono-tabular px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 font-bold">
                {currentPaperSize === 'letter' ? 'LETTER 215.9×279.4mm' : 'A4 210×297mm'}
              </span>
            </div>

            <div
              className={`relative bg-white border-2 border-slate-300 shadow-inner rounded-sm transition-all flex items-stretch justify-stretch ${
                currentPaperSize === 'letter' ? 'w-60 aspect-[8.5/11]' : 'w-56 aspect-[210/297]'
              }`}
              style={{
                paddingTop: `${Math.max(4, currentMargins.top * 1.4)}px`,
                paddingRight: `${Math.max(4, currentMargins.right * 1.4)}px`,
                paddingBottom: `${Math.max(4, currentMargins.bottom * 1.4)}px`,
                paddingLeft: `${Math.max(4, currentMargins.left * 1.4)}px`,
              }}
            >
              <div className="flex-1 border border-dashed border-teal-500 bg-teal-50/40 rounded-sm p-2.5 flex flex-col justify-between text-[11px] text-slate-600">
                <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
                  <div className="w-10 h-2 bg-slate-300 rounded" />
                  <div className="w-5 h-5 rounded-full bg-teal-600/30 border border-teal-600/40" />
                  <div className="w-10 h-2 bg-slate-300 rounded" />
                </div>
                <div className="space-y-1.5 my-2">
                  <div className="h-3 bg-teal-600/15 rounded w-2/3 mx-auto" />
                  <div className="h-1.5 bg-slate-200 rounded w-full" />
                  <div className="h-1.5 bg-slate-200 rounded w-5/6" />
                  <div className="h-1.5 bg-slate-200 rounded w-full" />
                  <div className="h-1.5 bg-slate-200 rounded w-4/5" />
                </div>
                <div className="border-t border-slate-200 pt-1.5 flex justify-between">
                  <div className="w-8 h-1.5 bg-slate-300 rounded" />
                  <div className="w-8 h-1.5 bg-slate-300 rounded" />
                  <div className="w-8 h-1.5 bg-slate-300 rounded" />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2 w-full text-center text-[11px] tabular-nums">
              <div className="rounded-lg bg-slate-50 dark:bg-slate-800/70 py-1.5">
                <div className="text-slate-400 text-[11px]">أعلى</div>
                <div className="font-bold">{currentMargins.top} مم</div>
              </div>
              <div className="rounded-lg bg-slate-50 dark:bg-slate-800/70 py-1.5">
                <div className="text-slate-400 text-[11px]">أسفل</div>
                <div className="font-bold">{currentMargins.bottom} مم</div>
              </div>
              <div className="rounded-lg bg-slate-50 dark:bg-slate-800/70 py-1.5">
                <div className="text-slate-400 text-[11px]">يمين</div>
                <div className="font-bold">{currentMargins.right} مم</div>
              </div>
              <div className="rounded-lg bg-slate-50 dark:bg-slate-800/70 py-1.5">
                <div className="text-slate-400 text-[11px]">يسار</div>
                <div className="font-bold">{currentMargins.left} مم</div>
              </div>
            </div>
          </div>
        </form>
      )}

      {/* TAB 3: POS, Sales & Payment Methods */}
      {activeTab === 'pos_sales' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
          <form
            onSubmit={handleSaveCompanyAndSettings}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4"
          >
            <h3 className="font-bold text-sm pb-2 border-b border-slate-100 dark:border-slate-800">
              العملة والضريبة وقواعد البيع
            </h3>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block mb-1 text-slate-500">رمز العملة</label>
                <input
                  type="text"
                  value={form.currency}
                  onChange={(e) => setForm({ ...form, currency: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="block mb-1 text-slate-500">الأرقام العشرية</label>
                <select
                  value={form.decimals}
                  onChange={(e) => setForm({ ...form, decimals: Number(e.target.value) as 2 | 3 })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value={2}>2 (0.00)</option>
                  <option value={3}>3 (0.000)</option>
                </select>
              </div>
              <div>
                <label className="flex items-center justify-between gap-2 mb-1 text-slate-600 dark:text-slate-300 font-semibold">
                  <span>تفعيل الضريبة (VAT)</span>
                  <input
                    type="checkbox"
                    checked={form.taxEnabled ?? Number(form.taxRate || 0) > 0}
                    onChange={(e) => {
                      const enabled = e.target.checked;
                      setForm({
                        ...form,
                        taxEnabled: enabled,
                        taxRate: enabled ? (form.taxRate > 0 ? form.taxRate : 15) : 0,
                      });
                    }}
                    className="accent-teal-700 w-4 h-4"
                  />
                </label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  max="100"
                  disabled={!(form.taxEnabled ?? Number(form.taxRate || 0) > 0)}
                  value={form.taxRate}
                  onChange={(e) => setForm({ ...form, taxRate: Number(e.target.value) })}
                  placeholder="0"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums disabled:opacity-50"
                />
                <div className="text-[11px] text-slate-500 mt-1">
                  {(form.taxEnabled ?? Number(form.taxRate || 0) > 0)
                    ? 'مفعّلة في نقاط البيع والمتجر وتقرير الإقرار الضريبي.'
                    : 'معطّلة — لا تُحتسب أي ضريبة في الفواتير أو المتجر أو التقارير.'}
                </div>
              </div>
            </div>

            {/* Accounting Controls: Period Lock & Fiscal Year */}
            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-3">
              <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                الضوابط المحاسبية وإقفال الفترات المالية
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1 text-slate-500">تاريخ إقفال الفترة المالية (اختياري)</label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="date"
                      value={form.accountingPeriodLockDate || ''}
                      onChange={(e) =>
                        setForm({ ...form, accountingPeriodLockDate: e.target.value || undefined })
                      }
                      className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
                    />
                    {form.accountingPeriodLockDate && (
                      <button
                        type="button"
                        onClick={() => setForm({ ...form, accountingPeriodLockDate: undefined })}
                        className="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        فتح
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-2 mt-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const now = new Date();
                        const prevMonthEnd = new Date(now.getFullYear(), now.getMonth(), 0);
                        const iso = `${prevMonthEnd.getFullYear()}-${String(prevMonthEnd.getMonth() + 1).padStart(2, '0')}-${String(prevMonthEnd.getDate()).padStart(2, '0')}`;
                        setForm({ ...form, accountingPeriodLockDate: iso });
                      }}
                      className="text-[11px] font-semibold text-teal-700 dark:text-teal-400 hover:underline"
                    >
                      إقفال حتى نهاية الشهر الماضي
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block mb-1 text-slate-500">شهر بداية السنة المالية</label>
                  <select
                    value={form.fiscalYearStartMonth || 1}
                    onChange={(e) =>
                      setForm({ ...form, fiscalYearStartMonth: Number(e.target.value) })
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  >
                    {[
                      'يناير (1)',
                      'فبراير (2)',
                      'مارس (3)',
                      'أبريل (4)',
                      'مايو (5)',
                      'يونيو (6)',
                      'يوليو (7)',
                      'أغسطس (8)',
                      'سبتمبر (9)',
                      'أكتوبر (10)',
                      'نوفمبر (11)',
                      'ديسمبر (12)',
                    ].map((label, idx) => (
                      <option key={label} value={idx + 1}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <p className="text-[11px] text-slate-500">
                يمنع الإقفال تسجيل أو عكس أو حذف أي سند محاسبي بتاريخ يقع في أو قبل تاريخ الإقفال المحدد لحماية القوائم المالية المعتمدة.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block mb-1 text-slate-500">حد تنبيه المصروف</label>
                <input
                  type="number"
                  value={form.expenseAlertThreshold}
                  onChange={(e) => setForm({ ...form, expenseAlertThreshold: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
                />
              </div>
              <div>
                <label className="block mb-1 text-slate-500">حد تنبيه انخفاض المخزون</label>
                <input
                  type="number"
                  value={form.lowStockDefaultThreshold}
                  onChange={(e) => setForm({ ...form, lowStockDefaultThreshold: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="block mb-1 text-slate-500">بادئات باركود الميزان الإلكتروني EAN-13 (مفصولة بفاصلة)</label>
              <input
                type="text"
                dir="ltr"
                value={(form.scaleBarcodePrefixes || ['20', '21', '22', '27', '28', '29']).join(', ')}
                onChange={(e) =>
                  setForm({
                    ...form,
                    scaleBarcodePrefixes: e.target.value
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean),
                  })
                }
                placeholder="20, 21, 22, 27, 28, 29"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
              />
            </div>

            <label className="flex items-start gap-3 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(form.allowNegativeStock)}
                onChange={(e) => setForm({ ...form, allowNegativeStock: e.target.checked })}
                className="mt-0.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
              <div>
                <div className="font-bold text-slate-900 dark:text-slate-100">
                  تمكين البيع بالسالب مع التسوية التلقائية للمخزون
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  يُسمح بالبيع عند نفاد الرصيد وتُسوَّى الكميات السالبة تلقائياً عند التوريد.
                </div>
              </div>
            </label>

            <label className="flex items-start gap-3 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(form.offlineSingleInvoiceNumber)}
                onChange={(e) => setForm({ ...form, offlineSingleInvoiceNumber: e.target.checked })}
                className="mt-0.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
              <div>
                <div className="font-bold text-slate-900 dark:text-slate-100">
                  اعتماد رقم فاتورة واحد موحّد للفواتير المنشأة دون اتصال
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  عند التفعيل يحتفظ رقم الفاتورة الأصلي بنفس التسلسل بعد المزامنة.
                </div>
              </div>
            </label>

            <label className="flex items-start gap-3 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 cursor-pointer">
              <input
                type="checkbox"
                checked={form.posShowQuickShortcuts !== false}
                onChange={(e) => setForm({ ...form, posShowQuickShortcuts: e.target.checked })}
                className="mt-0.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
              <div>
                <div className="font-bold text-slate-900 dark:text-slate-100">
                  إظهار شريط «اختصارات سريعة» في شاشة البيع
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  يعرض شريط وصول سريع أعلى الأصناف للأصناف المثبّتة بنجمة والأكثر مبيعاً، ويمكنك إلغاء تفعيله لتوفير مساحة عرض إضافية.
                </div>
              </div>
            </label>

            <label className="flex items-start gap-3 p-3.5 rounded-xl border border-teal-200 dark:border-teal-900/60 bg-teal-50/40 dark:bg-teal-950/20 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(form.installmentsEnabled)}
                onChange={(e) => setForm({ ...form, installmentsEnabled: e.target.checked })}
                className="mt-0.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
              <div>
                <div className="font-bold text-teal-900 dark:text-teal-200">
                  تفعيل موديول التقسيط وإدارة الأقساط
                </div>
                <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                  عند التنشيط يُفعَّل خيار البيع بالتقسيط في شاشة البيع (POS) مع إنشاء جداول الأقساط وتحصيلها وطباعة الإيصالات المتسلسلة وإظهار قسم «التقسيط والأقساط» وتقاريره في القائمة الجانبية.
                </div>
              </div>
            </label>
          </form>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
            <h3 className="font-bold text-sm pb-2 border-b border-slate-100 dark:border-slate-800">
              طرق الدفع المفعّلة في نقطة البيع
            </h3>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newPmName.trim()) return;
                updatePaymentMethods([
                  ...paymentMethods,
                  {
                    id: `pm_${Date.now().toString(36)}`,
                    tenantId: currentTenant.id,
                    name: newPmName.trim(),
                    type: newPmType,
                    active: true,
                    sortOrder: paymentMethods.length + 1,
                  },
                ]);
                setNewPmName('');
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                placeholder="اسم طريقة الدفع (مثال: Apple Pay)"
                value={newPmName}
                onChange={(e) => setNewPmName(e.target.value)}
                className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
              <select
                value={newPmType}
                onChange={(e) => setNewPmType(e.target.value as typeof newPmType)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-2"
              >
                <option value="card">بطاقة</option>
                <option value="knet">كي نت / مدى</option>
                <option value="cash">نقدي</option>
                <option value="credit">آجل</option>
              </select>
              <button type="submit" className="px-3 py-2 rounded-lg bg-slate-900 dark:bg-slate-700 text-white font-semibold">
                <Plus className="w-4 h-4" />
              </button>
            </form>

            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {paymentMethods.map((pm) => (
                <div key={pm.id} className="py-2.5 flex items-center justify-between">
                  <span className="font-semibold">{pm.name}</span>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <span>{pm.active ? 'مفعّل' : 'معطّل'}</span>
                    <input
                      type="checkbox"
                      checked={pm.active}
                      onChange={() =>
                        updatePaymentMethods(
                          paymentMethods.map((m) => (m.id === pm.id ? { ...m, active: !m.active } : m))
                        )
                      }
                      className="accent-teal-700"
                    />
                  </label>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: Hosting Package & Database */}
      {activeTab === 'hosting' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-400 flex items-center justify-center shrink-0">
                <PackageCheck className="w-6 h-6" />
              </div>
              <div>
                <h3 className="font-black text-base text-slate-900 dark:text-slate-100">
                  حزمة التطبيق وقاعدة البيانات المحدّثة للاستضافة
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                  يتم بناء آخر نسخة من الواجهة والخادم (`server.js` / `app.js`) وملف قاعدة البيانات (`database/a33maly_mysql_schema.sql`) تلقائياً داخل ملف ZIP واحد جاهز للرفع.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => navigateTo('blueprint')}
                className="px-4 py-3 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-bold flex items-center gap-2"
              >
                <FileText className="w-4 h-4 text-slate-500" />
                <span>معمارية النظام (للمطورين)</span>
              </button>
              <button
                type="button"
                onClick={() => setShowSetupWizard(true)}
                className="px-4 py-3 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-bold flex items-center gap-2"
              >
                <Rocket className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                <span>معالج التنصيب</span>
              </button>
              <button
                type="button"
                disabled={downloadingPkg}
                onClick={handleDownloadHostingPackage}
                className="px-5 py-3 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-black flex items-center gap-2 disabled:opacity-60 shadow-lg shadow-teal-900/15"
              >
                {downloadingPkg ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                <span>{downloadingPkg ? 'جارٍ تحديث وتجهيز الحزمة...' : 'تحميل الحزمة المحدثة (.ZIP)'}</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500 text-[11px]">حالة الحزمة وقاعدة البيانات</div>
              <div className="font-bold text-emerald-700 dark:text-emerald-400 mt-1 text-sm">
                محدّثة وجاهزة للرفع
              </div>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500 text-[11px]">آخر تحديث للحزمة</div>
              <div className="font-bold tabular-nums mt-1 text-sm">
                {pkgInfo?.lastUpdatedAt ? formatDateTimeEn(pkgInfo.lastUpdatedAt) : 'الآن'}
              </div>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500 text-[11px]">محرك قاعدة البيانات والمزامنة</div>
              <div className="font-bold font-mono-tabular mt-1 text-sm flex items-center justify-between gap-2">
                <span>{(dbHealth?.driver || pkgInfo?.dbDriver || 'file').toUpperCase()} · {dbHealth?.tableCount || 38} جدول</span>
                {dbHealth?.driver === 'mysql' ? (
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-sans ${
                      dbHealth.mysqlSync?.status === 'error'
                        ? 'bg-rose-100 text-rose-700'
                        : 'bg-emerald-100 text-emerald-700'
                    }`}
                  >
                    {dbHealth.mysqlSync?.status === 'error'
                      ? `تعذر المزامنة (${dbHealth.mysqlSync?.retryCount || 0})`
                      : 'MySQL متزامن'}
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded text-[10px] font-sans bg-emerald-100 text-emerald-700">
                    {dbHealth?.storeFileExists
                      ? `ملف محلي (${Math.max(1, Math.round((dbHealth.storeFileSizeBytes || 0) / 1024))} KB)`
                      : 'نشط'}
                  </span>
                )}
              </div>
              {dbHealth?.mysqlSync?.lastError && (
                <div className="text-[10px] text-rose-600 mt-1 truncate" title={dbHealth.mysqlSync.lastError}>
                  {dbHealth.mysqlSync.lastError}
                </div>
              )}
            </div>
          </div>

          <div className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-400 flex items-center justify-center shrink-0">
                  <DatabaseBackup className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="font-black text-sm text-slate-900 dark:text-slate-100">
                    النسخ الاحتياطي والتحقق والاستعادة الكاملة
                  </h4>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    صدّر بيانات الشركة بصيغة JSON موقّعة ببصمة SHA-256، أو تحقّق من ملف النسخة الاحتياطية ثم نفّذ الاستعادة على الخادم.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={backupVerifyInputRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleVerifyBackupFile(f);
                  }}
                />
                <button
                  type="button"
                  disabled={verifyingBackup}
                  onClick={() => backupVerifyInputRef.current?.click()}
                  className="px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-bold flex items-center gap-2 disabled:opacity-60"
                >
                  {verifyingBackup ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                  <span>فحص / استعادة نسخة (.JSON)</span>
                </button>
                <button
                  type="button"
                  disabled={backupLoading}
                  onClick={handleDownloadBackup}
                  className="px-4 py-2.5 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white font-bold flex items-center gap-2 disabled:opacity-60"
                >
                  {backupLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                  <span>تحميل نسخة احتياطية (.JSON)</span>
                </button>
              </div>
            </div>

            {backupVerifyResult && (
              <div
                className={`p-4 rounded-xl border text-xs space-y-2.5 ${
                  backupVerifyResult.valid
                    ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300'
                    : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-bold">
                    {backupVerifyResult.valid ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                    )}
                    <span>{backupVerifyResult.message}</span>
                  </div>
                  {backupVerifyResult.valid && backupVerifyResult.rawPayload != null && (
                    <button
                      type="button"
                      disabled={restoringServerBackup}
                      onClick={async () => {
                        if (!confirmServerRestore) {
                          setConfirmServerRestore(true);
                          return;
                        }
                        setRestoringServerBackup(true);
                        const res = await restoreTenantBackup(backupVerifyResult.rawPayload);
                        setRestoringServerBackup(false);
                        if (!res.ok) {
                          notifyToast('error', res.message);
                        } else {
                          setBackupVerifyResult(null);
                          setConfirmServerRestore(false);
                        }
                      }}
                      className={`px-3.5 py-1.5 rounded-lg text-white font-bold transition-colors disabled:opacity-60 ${
                        confirmServerRestore ? 'bg-rose-600 hover:bg-rose-700' : 'bg-emerald-700 hover:bg-emerald-800'
                      }`}
                    >
                      {restoringServerBackup
                        ? 'جارٍ الاستعادة...'
                        : confirmServerRestore
                        ? 'تأكيد استبدال البيانات الحالية الآن'
                        : 'استعادة هذه النسخة على الخادم'}
                    </button>
                  )}
                </div>
                {backupVerifyResult.counts && (
                  <div className="flex flex-wrap gap-3 text-[11px] tabular-nums">
                    <span>الفروع: {backupVerifyResult.counts.branches ?? 0}</span>
                    <span>المنتجات: {backupVerifyResult.counts.products ?? 0}</span>
                    <span>العملاء: {backupVerifyResult.counts.customers ?? 0}</span>
                    <span>الفواتير: {backupVerifyResult.counts.invoices ?? 0}</span>
                    <span>الورديات: {backupVerifyResult.counts.shifts ?? 0}</span>
                    <span>أوامر الشراء: {backupVerifyResult.counts.purchaseOrders ?? 0}</span>
                    <span>طلبات المتجر: {backupVerifyResult.counts.storeOrders ?? 0}</span>
                  </div>
                )}
              </div>
            )}
          </div>

          <AutoBackupPanel />
        </div>
      )}

      {/* TAB 5: Security & Access */}
      {activeTab === 'security' && (
        <div className="space-y-5 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
              <div className="flex items-center gap-2 font-bold text-sm">
                <KeyRound className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                <span>سياسة الدخول بالرمز السريع (PIN)</span>
              </div>
              <ul className="space-y-2 text-slate-600 dark:text-slate-300 leading-relaxed list-disc pr-4">
                <li>الدخول إلى النظام يتم حصراً عبر الرمز السريع الذي اختاره المستخدم (بدون إظهار الرموز على شاشة الدخول).</li>
                <li>قفل مؤقت تلقائي لمدة دقيقتين بعد 5 محاولات خاطئة متتالية لحماية الحسابات.</li>
                <li>إرسال تنبيه فوري لقسم الإشعارات عند تكرار محاولات الدخول الخاطئة.</li>
                <li>جلسة نشطة واحدة فقط لكل مستخدم لمنع استخدام الحساب على جهازين في الوقت نفسه.</li>
              </ul>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="flex items-center gap-2 font-bold text-sm">
                  <Lock className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                  <span>الفصل بين المستخدمين والصلاحيات</span>
                </div>
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                  يتم عزل معاملات وفواتير وورديات ومصروفات كل مستخدم عن غيره تلقائياً، كما يمكن التحكم الدقيق في أكثر من 50 صلاحية فردية لكل مستخدم وقالب دور.
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigateTo('users')}
                className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-teal-700 dark:hover:bg-teal-800 text-white font-bold flex items-center justify-center gap-2"
              >
                <Users className="w-4 h-4" />
                <span>إدارة المستخدمين وتفاصيل الصلاحيات</span>
              </button>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 font-bold text-sm">
                <History className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                <span>سجل التدقيق والعمليات (Audit Log)</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    aria-label="البحث في سجل التدقيق"
                    value={auditQuery}
                    onChange={(e) => setAuditQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void loadAuditLogs(auditQuery);
                    }}
                    placeholder="ابحث بالعملية أو المستخدم..."
                    className="pl-3 pr-8 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs w-52 focus:outline-none focus:ring-2 focus:ring-teal-500/30"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void loadAuditLogs(auditQuery)}
                  disabled={auditLoading}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-bold flex items-center gap-1.5 disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${auditLoading ? 'animate-spin' : ''}`} />
                  <span>تحديث</span>
                </button>
              </div>
            </div>

            {serverAuditLogs.length === 0 ? (
              <div className="py-8 text-center text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
                {auditLoading ? 'جارٍ تحميل السجل...' : 'لا توجد سجلات تدقيق مطابقة حالياً.'}
              </div>
            ) : (
              <div className="overflow-auto max-h-[420px] border border-slate-200 dark:border-slate-800 rounded-xl">
                <table className="w-full text-right text-xs">
                  <thead className="sticky-thead bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="py-2.5 px-3 font-semibold">الوقت</th>
                      <th className="py-2.5 px-3 font-semibold">المستخدم</th>
                      <th className="py-2.5 px-3 font-semibold">العملية</th>
                      <th className="py-2.5 px-3 font-semibold">التفاصيل</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {serverAuditLogs.map((entry) => (
                      <tr key={entry.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="py-2 px-3 whitespace-nowrap tabular-nums text-slate-500">
                          {formatDateTimeEn(entry.createdAt)}
                        </td>
                        <td className="py-2 px-3 font-semibold whitespace-nowrap">{entry.userName}</td>
                        <td className="py-2 px-3 font-mono-tabular whitespace-nowrap text-teal-700 dark:text-teal-400">
                          {entry.action}
                        </td>
                        <td className="py-2 px-3 text-slate-600 dark:text-slate-300">
                          {entry.details || entry.entity}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {showSetupWizard && (
        <SetupWizardView
          onClose={() => setShowSetupWizard(false)}
          onCompleted={() => {
            setShowSetupWizard(false);
            window.location.reload();
          }}
        />
      )}
    </div>
  );
};
