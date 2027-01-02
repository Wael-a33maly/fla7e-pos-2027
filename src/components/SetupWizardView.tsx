import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  Database,
  ImagePlus,
  Loader2,
  RefreshCw,
  Rocket,
  Server,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import { formatDateTimeEn } from '../utils/formatters';
import { readStorageString } from '../utils/storage';

export interface InstallStatusPayload {
  installed: boolean;
  installedAt: string | null;
  appName: string;
  nodeVersion: string;
  dataWritable: boolean;
  envWritable: boolean;
  distBuilt: boolean;
  serverJsExists?: boolean;
  port: number;
  httpsActive?: boolean;
  trustProxy?: number | boolean;
  hasForwardedFor?: boolean;
  cspEnforced?: boolean;
  runtimeBuildDisabled?: boolean;
  securityFlags?: {
    hardening: boolean;
    legacy: boolean;
    strictAuth: boolean;
    ttl: boolean;
    csp: boolean;
    runtimeBuild: boolean;
  };
  isSubfolder?: boolean;
  hostingEnvironment?: 'hostinger_shared' | 'standard';
  recommendedDriver?: 'mysql' | 'file';
  dbConfig: {
    driver: 'file' | 'mysql' | 'postgres' | 'sqlite';
    host: string;
    port: number;
    database: string;
    username: string;
    prefix?: string;
    socketPath?: string;
  };
}

interface SetupWizardViewProps {
  isInitialBoot?: boolean;
  onClose?: () => void;
  onCompleted: () => void;
}

function resizeWizardLogo(file: File, size = 512): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة ملف الشعار.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('ملف الصورة غير صالح.'));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('تعذر تجهيز الشعار.'));
          return;
        }
        ctx.clearRect(0, 0, size, size);
        const pad = Math.round(size * 0.06);
        const maxDim = size - pad * 2;
        const scale = Math.min(maxDim / (img.width || size), maxDim / (img.height || size));
        const w = Math.max(1, Math.round((img.width || size) * scale));
        const h = Math.max(1, Math.round((img.height || size) * scale));
        ctx.drawImage(img, Math.round((size - w) / 2), Math.round((size - h) / 2), w, h);
        resolve(canvas.toDataURL('image/png'));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export const SetupWizardView: React.FC<SetupWizardViewProps> = ({
  isInitialBoot = false,
  onClose,
  onCompleted,
}) => {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusInfo, setStatusInfo] = useState<InstallStatusPayload | null>(null);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [existingDataDetected, setExistingDataDetected] = useState(false);

  // Step 2: Database configuration (Hostinger Shared Hosting MySQL-ready)
  const [dbDriver, setDbDriver] = useState<'file' | 'mysql' | 'postgres' | 'sqlite'>('mysql');
  const [dbHost, setDbHost] = useState('localhost');
  const [dbPort, setDbPort] = useState(3306);
  const [dbName, setDbName] = useState('');
  const [dbUser, setDbUser] = useState('');
  const [dbPassword, setDbPassword] = useState('');
  const [dbPrefix, setDbPrefix] = useState('a33_');
  const [dbSocketPath, setDbSocketPath] = useState('');
  const [dbTesting, setDbTesting] = useState(false);
  const [dbTestResult, setDbTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  // Step 3: Company & Branch profile
  const [companyName, setCompanyName] = useState('');
  const [currency, setCurrency] = useState('د.ك');
  const [decimals, setDecimals] = useState<2 | 3>(3);
  const [taxRate, setTaxRate] = useState(0);
  const [companyPhone, setCompanyPhone] = useState('');
  const [companyEmail, setCompanyEmail] = useState('');
  const [companyAddress, setCompanyAddress] = useState('');
  const [companyTaxNumber, setCompanyTaxNumber] = useState('');
  const [companyCommercialReg, setCompanyCommercialReg] = useState('');
  const [logoDataUrl, setLogoDataUrl] = useState('');
  const [branchName, setBranchName] = useState('الفرع الرئيسي');
  const [branchCode, setBranchCode] = useState('MAIN-01');
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  // Step 4: Super Admin account
  const [adminName, setAdminName] = useState('المدير العام');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPin, setAdminPin] = useState('1000');
  const [adminPassword, setAdminPassword] = useState('');
  const [installing, setInstalling] = useState(false);
  const [installedSuccess, setInstalledSuccess] = useState(false);

  const loadInstallStatus = async () => {
    setStatusLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/v1/install/status');
      const json = await res.json();
      if (res.ok && json.success) {
        setStatusInfo(json as InstallStatusPayload);
        if (json.dbConfig) {
          const initialDriver =
            !json.installed && json.recommendedDriver === 'mysql'
              ? 'mysql'
              : json.dbConfig.driver || (isInitialBoot ? 'mysql' : 'file');
          setDbDriver(initialDriver);
          setDbHost(json.dbConfig.host || 'localhost');
          setDbPort(json.dbConfig.port || 3306);
          setDbName(json.dbConfig.database || '');
          setDbUser(json.dbConfig.username || '');
          setDbPrefix(json.dbConfig.prefix || 'a33_');
          setDbSocketPath(json.dbConfig.socketPath || '');
        }
      } else {
        setErrorMsg('تعذر قراءة حالة السيرفر.');
      }
    } catch {
      setErrorMsg('تعذر الاتصال بخادم A33maly.');
    } finally {
      setStatusLoading(false);
    }
  };

  useEffect(() => {
    loadInstallStatus();
  }, []);

  const handleTestDb = async () => {
    setDbTesting(true);
    setDbTestResult(null);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const uid = readStorageString('mizan_current_user_id');
      const sid = readStorageString('mizan_session_id');
      if (uid && sid) {
        headers['X-User-ID'] = uid;
        headers['X-Session-ID'] = sid;
      }
      const runProbe = async (hostToTest: string) => {
        const res = await fetch('/api/v1/install/test-db', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            driver: dbDriver,
            host: hostToTest,
            port: dbPort,
            database: dbName,
            username: dbUser,
            password: dbPassword,
            prefix: dbPrefix,
            socketPath: dbSocketPath,
          }),
        });
        const json = await res.json();
        return { res, json };
      };

      const initialHost = dbHost.trim() || 'localhost';
      let { res, json } = await runProbe(initialHost);

      if (
        (!res.ok || !json.reachable) &&
        dbDriver === 'mysql' &&
        initialHost.toLowerCase() === 'localhost'
      ) {
        const fallback = await runProbe('127.0.0.1');
        if (fallback.res.ok && fallback.json.reachable) {
          setDbHost('127.0.0.1');
          setDbTestResult({
            ok: true,
            message: 'تعذّر الاتصال عبر localhost وتم التحويل تلقائياً إلى 127.0.0.1 بنجاح ✓',
          });
          return;
        }
        res = fallback.res;
        json = fallback.json;
      }

      if (json.reachable && json.fallbackUsed && json.resolvedHost === '127.0.0.1') {
        setDbHost('127.0.0.1');
      }

      setDbTestResult({
        ok: Boolean(json.reachable),
        message: json.message || (res.ok ? 'الاتصال ناجح.' : 'فشل الاتصال.'),
      });
    } catch {
      setDbTestResult({ ok: false, message: 'تعذر إجراء فحص الاتصال بالسيرفر.' });
    } finally {
      setDbTesting(false);
    }
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const png = await resizeWizardLogo(file, 512);
      setLogoDataUrl(png);
      setErrorMsg('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل رفع الشعار.');
    } finally {
      e.target.value = '';
    }
  };

  const handleCompleteInstall = async (reconnectExisting = false) => {
    setErrorMsg('');
    if (!reconnectExisting) {
      setExistingDataDetected(false);
      if (!companyName.trim()) {
        setErrorMsg('يرجى إدخال اسم الشركة في الخطوة السابقة.');
        setStep(3);
        return;
      }
      if (!adminName.trim() || !adminEmail.trim() || !/^\d{4,6}$/.test(adminPin.trim())) {
        setErrorMsg('يرجى إدخال اسم السوبر أدمن وبريده الإلكتروني ورمز PIN مكوّن من 4 إلى 6 أرقام.');
        return;
      }
    }

    setInstalling(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const uid = readStorageString('mizan_current_user_id');
      const sid = readStorageString('mizan_session_id');
      if (uid && sid) {
        headers['X-User-ID'] = uid;
        headers['X-Session-ID'] = sid;
      }
      const res = await fetch('/api/v1/install/complete', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          reconnectExisting,
          db: {
            driver: dbDriver,
            host: dbHost,
            port: dbPort,
            database: dbName,
            username: dbUser,
            password: dbPassword,
            prefix: dbPrefix,
            socketPath: dbSocketPath,
          },
          company: {
            name: companyName.trim(),
            currency: currency.trim() || 'د.ك',
            decimals,
            taxRate,
            phone: companyPhone.trim(),
            email: companyEmail.trim(),
            address: companyAddress.trim(),
            taxNumber: companyTaxNumber.trim(),
            commercialReg: companyCommercialReg.trim(),
            logoDataUrl,
          },
          branch: {
            name: branchName.trim() || 'الفرع الرئيسي',
            code: branchCode.trim() || 'MAIN-01',
            phone: companyPhone.trim(),
            address: companyAddress.trim(),
          },
          admin: {
            name: adminName.trim(),
            email: adminEmail.trim(),
            pin: adminPin.trim(),
            password: adminPassword,
          },
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        if (res.status === 409 && json.code === 'EXISTING_DATA_DETECTED') {
          setExistingDataDetected(true);
        }
        setErrorMsg(json.message || 'تعذر إكمال التنصيب.');
        return;
      }
      setExistingDataDetected(false);
      setInstalledSuccess(true);
      setTimeout(() => {
        onCompleted();
      }, 900);
    } catch {
      setErrorMsg('حدث خطأ أثناء الاتصال بالخادم لإكمال التنصيب.');
    } finally {
      setInstalling(false);
    }
  };

  const stepTabs = [
    { id: 1 as const, label: 'فحص السيرفر', icon: Server },
    { id: 2 as const, label: 'قاعدة البيانات', icon: Database },
    { id: 3 as const, label: 'الشركة والشعار', icon: Building2 },
    { id: 4 as const, label: 'السوبر أدمن والتثبيت', icon: UserCheck },
  ];

  return (
    <div
      className={`${
        isInitialBoot ? 'min-h-screen' : 'fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6'
      } bg-slate-100 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex items-center justify-center p-3 sm:p-6`}
    >
      <div className="w-full max-w-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[94dvh]">
        {/* Header */}
        <div className="bg-gradient-to-r from-teal-800 to-slate-900 text-white px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center">
              <Rocket className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold">معالج تنصيب نظام A33maly على السيرفر</h2>
              <p className="text-[11px] text-teal-100">
                إعداد قاعدة البيانات، بيانات الشركة والشعار، وحساب السوبر أدمن لبدء التشغيل الفوري
              </p>
            </div>
          </div>
          {!isInitialBoot && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Stepper */}
        <div className="grid grid-cols-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px]">
          {stepTabs.map((t) => {
            const Icon = t.icon;
            const active = step === t.id;
            const completed = step > t.id || installedSuccess;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => !installedSuccess && setStep(t.id)}
                className={`py-3 px-2 flex items-center justify-center gap-1.5 font-semibold border-b-2 transition-colors ${
                  active
                    ? 'border-teal-700 text-teal-700 dark:text-teal-400 bg-white dark:bg-slate-900'
                    : completed
                    ? 'border-emerald-500 text-emerald-700 dark:text-emerald-400'
                    : 'border-transparent text-slate-400'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t.id}. {t.label}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs flex-1">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 space-y-2.5 font-semibold">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
              {existingDataDetected && (
                <button
                  type="button"
                  disabled={installing}
                  onClick={() => handleCompleteInstall(true)}
                  className="px-3.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs transition disabled:opacity-60"
                >
                  {installing
                    ? 'جارٍ إعادة الربط الآمن...'
                    : 'إعادة الربط الآمن مع الاحتفاظ بجميع البيانات'}
                </button>
              )}
            </div>
          )}

          {installedSuccess ? (
            <div className="py-10 text-center space-y-3">
              <CheckCircle2 className="w-14 h-14 text-emerald-600 mx-auto" />
              <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                تم تنصيب نظام A33maly بنجاح!
              </h3>
              <p className="text-slate-500">
                تم حفظ ملفات البيئة (.env) وقاعدة البيانات وبيانات الشركة وحساب السوبر أدمن. جاري فتح النظام...
              </p>
            </div>
          ) : (
            <>
              {/* STEP 1: Server Requirements */}
              {step === 1 && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-bold text-sm">فحص متطلبات التشغيل على السيرفر</h3>
                    <button
                      type="button"
                      onClick={loadInstallStatus}
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${statusLoading ? 'animate-spin' : ''}`} />
                      <span>إعادة الفحص</span>
                    </button>
                  </div>

                  {statusLoading ? (
                    <div className="py-8 flex items-center justify-center gap-2 text-slate-500">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>جاري فحص السيرفر...</span>
                    </div>
                  ) : statusInfo ? (
                    (() => {
                      const sec = statusInfo.securityFlags;
                      const secPassedCount = sec
                        ? [
                            sec.hardening,
                            !sec.legacy,
                            sec.strictAuth,
                            sec.ttl,
                            sec.csp,
                            sec.runtimeBuild,
                          ].filter(Boolean).length
                        : 0;
                      const browserPath =
                        typeof window !== 'undefined' ? window.location.pathname : '/';
                      const browserSubfolder =
                        browserPath !== '/' &&
                        !browserPath.startsWith('/store') &&
                        !browserPath.startsWith('/customer-display');
                      const isSubfolder = Boolean(statusInfo.isSubfolder || browserSubfolder);
                      const isLocalHttp =
                        typeof window !== 'undefined' &&
                        ['localhost', '127.0.0.1'].includes(window.location.hostname);
                      const httpsOk = Boolean(statusInfo.httpsActive);
                      const nodeMajor = Number(
                        String(statusInfo.nodeVersion || '').replace(/^v/, '').split('.')[0] || 0
                      );
                      const nodeOk = nodeMajor >= 20;
                      const dbHostVal = (statusInfo.dbConfig?.host || dbHost || 'localhost').trim();
                      const dbHostOk = dbHostVal === 'localhost' || dbHostVal === '127.0.0.1';

                      const hPanelLink = (
                        <a
                          href="https://hpanel.hostinger.com"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-600 hover:bg-amber-700 text-white text-[10px] font-bold shrink-0"
                        >
                          فتح hPanel
                        </a>
                      );

                      const rows: Array<{
                        label: string;
                        ok: boolean;
                        statusText: string;
                        warning?: string;
                        showHpanel?: boolean;
                      }> = [
                        {
                          label: 'إصدار Node.js',
                          ok: nodeOk,
                          statusText: `${statusInfo.nodeVersion} ${nodeOk ? '✓' : '✗'}`,
                          warning: nodeOk ? undefined : 'يُفضّل Node.js 22+ من hPanel ← Node.js',
                          showHpanel: !nodeOk,
                        },
                        {
                          label: 'واجهة الإنتاج المبنية (dist/)',
                          ok: statusInfo.distBuilt,
                          statusText: statusInfo.distBuilt ? 'موجود وجاهز ✓' : 'مفقود ✗',
                          warning: statusInfo.distBuilt
                            ? undefined
                            : 'شغّل npm run build:hostinger محلياً وارفع dist/',
                          showHpanel: !statusInfo.distBuilt,
                        },
                        {
                          label: 'ملف الخادم المجمّع (server.js)',
                          ok: statusInfo.serverJsExists !== false,
                          statusText: statusInfo.serverJsExists !== false ? 'موجود ✓' : 'غير موجود ✗',
                          warning:
                            statusInfo.serverJsExists !== false
                              ? undefined
                              : 'شغّل npm run build:server محلياً أو ارفع حزمة build:hostinger',
                          showHpanel: statusInfo.serverJsExists === false,
                        },
                        {
                          label: 'شهادة HTTPS (SSL)',
                          ok: httpsOk,
                          statusText: httpsOk ? 'مفعّل ✓' : isLocalHttp ? 'HTTP محلي' : 'غير مفعّل ✗',
                          warning: httpsOk
                            ? undefined
                            : isLocalHttp
                              ? 'في الإنتاج يجب تفعيل SSL لضمان حفظ كوكي الجلسة (Secure Cookie)'
                              : 'فعّل SSL من hPanel → SSL قبل تسجيل الدخول الإنتاجي',
                          showHpanel: !httpsOk,
                        },
                        {
                          label: 'مضيف قاعدة البيانات (DB_HOST)',
                          ok: dbHostOk,
                          statusText: `${dbHostVal} ${dbHostOk ? '✓' : ''}`,
                        },
                        {
                          label: 'تشديد الأمان (Security Flags)',
                          ok: secPassedCount === 6,
                          statusText: `${secPassedCount}/6 ${secPassedCount === 6 ? '✓' : '⚠'}`,
                          warning:
                            secPassedCount === 6
                              ? undefined
                              : 'سيتم حفظ وضبط متغيرات الأمان الستة تلقائياً في .env عند إكمال المعالج',
                        },
                        {
                          label: 'صلاحيات الكتابة (data/ و .env)',
                          ok: statusInfo.dataWritable && statusInfo.envWritable,
                          statusText:
                            statusInfo.dataWritable && statusInfo.envWritable ? 'متاحة ✓' : 'مقيدة ✗',
                          warning:
                            statusInfo.dataWritable && statusInfo.envWritable
                              ? undefined
                              : 'تحقق من صلاحيات مجلد التطبيق في File Manager (755 / 644)',
                          showHpanel: !(statusInfo.dataWritable && statusInfo.envWritable),
                        },
                      ];

                      return (
                        <div className="space-y-3">
                          {isSubfolder && (
                            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 flex items-center justify-between gap-3">
                              <div>
                                <div className="font-bold">تنبيه مسار النشر (Subfolder)</div>
                                <div className="text-[11px] mt-0.5">
                                  التطبيق يجب أن يكون على جذر Subdomain مستقل وليس داخل مجلد فرعي.
                                </div>
                              </div>
                              {hPanelLink}
                            </div>
                          )}

                          <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden divide-y divide-slate-200 dark:divide-slate-800">
                            {rows.map((row) => (
                              <div
                                key={row.label}
                                className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-slate-900"
                              >
                                <div className="min-w-0">
                                  <div className="font-semibold text-slate-800 dark:text-slate-200">
                                    {row.label}
                                  </div>
                                  {row.warning && (
                                    <div className="text-[11px] text-amber-700 dark:text-amber-300 mt-0.5">
                                      {row.warning}
                                    </div>
                                  )}
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span
                                    className={`font-mono-tabular font-bold ${
                                      row.ok
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : 'text-amber-700 dark:text-amber-400'
                                    }`}
                                  >
                                    {row.statusText}
                                  </span>
                                  {row.showHpanel && hPanelLink}
                                </div>
                              </div>
                            ))}
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px]">
                            <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between">
                              <span>منفذ التشغيل والوكيل (Port / Trust Proxy)</span>
                              <span className="font-mono-tabular font-bold">
                                {statusInfo.port} · proxy={String(statusInfo.trustProxy ?? 1)} ✓
                              </span>
                            </div>
                            <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between">
                              <span>حالة التنصيب الحالية</span>
                              <span className="font-semibold">
                                {statusInfo.installed
                                  ? `منصّب ${statusInfo.installedAt ? `(${formatDateTimeEn(statusInfo.installedAt)})` : ''}`
                                  : 'بانتظار إكمال معالج التنصيب'}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })()
                  ) : null}
                </div>
              )}

              {/* STEP 2: Database Configuration */}
              {step === 2 && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-bold text-sm">إعدادات قاعدة البيانات (مهيأة لاستضافة هوستنجر المشتركة)</h3>
                    {statusInfo?.hostingEnvironment === 'hostinger_shared' && (
                      <span className="px-2.5 py-0.5 rounded-md bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 font-semibold text-[11px] border border-teal-200 dark:border-teal-800">
                        تم اكتشاف استضافة هوستنجر المشتركة تلقائياً
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {[
                      { id: 'mysql' as const, label: 'MySQL / MariaDB (هوستنجر)', sub: 'استضافة هوستنجر المشتركة hPanel', active: true },
                      { id: 'file' as const, label: 'تخزين محلي مدمج (JSON)', sub: 'بدون خادم خارجي — مفعّل', active: true },
                      { id: 'sqlite' as const, label: 'SQLite (قريباً)', sub: 'قريباً — يُرجى استخدام الملف المحلي أو MySQL', active: false },
                      { id: 'postgres' as const, label: 'PostgreSQL (قريباً)', sub: 'قريباً — يُرجى استخدام MySQL', active: false },
                    ].map((drv) => (
                      <button
                        key={drv.id}
                        type="button"
                        disabled={!drv.active}
                        onClick={() => {
                          if (!drv.active) return;
                          setDbDriver(drv.id);
                          setDbTestResult(null);
                          if (drv.id === 'mysql') {
                            setDbHost((prev) => (prev === '127.0.0.1' || !prev ? 'localhost' : prev));
                            setDbPort(3306);
                          }
                        }}
                        className={`p-3 rounded-xl border text-right transition-colors ${
                          !drv.active
                            ? 'opacity-50 cursor-not-allowed border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40'
                            : dbDriver === drv.id
                            ? 'border-teal-700 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300'
                            : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <div className="font-bold">{drv.label}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">{drv.sub}</div>
                      </button>
                    ))}
                  </div>

                  {dbDriver === 'mysql' && (
                    <div className="p-3 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                      <strong>إعداد هوستنجر السريع:</strong> من لوحة <strong>hPanel ← Databases ← MySQL Databases</strong> أنشئ القاعدة ثم أدخل اسم القاعدة واسم المستخدم (مثال: <span className="font-mono-tabular" dir="ltr">u123456789_a33maly</span>). على Hostinger: جرّب <strong className="font-mono-tabular">localhost</strong> أولاً، ثم <strong className="font-mono-tabular">127.0.0.1</strong> إن فشل (ويتم التحويل تلقائياً عند الاختبار).
                    </div>
                  )}

                  {(dbDriver === 'mysql' || dbDriver === 'postgres') && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      <div>
                        <label className="block mb-1 text-slate-500">عنوان الخادم (DB Host — localhost أو 127.0.0.1)</label>
                        <input
                          type="text"
                          dir="ltr"
                          value={dbHost}
                          onChange={(e) => setDbHost(e.target.value)}
                          placeholder="localhost"
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="block mb-1 text-slate-500">المنفذ (Port)</label>
                        <input
                          type="number"
                          dir="ltr"
                          value={dbPort}
                          onChange={(e) => setDbPort(Number(e.target.value))}
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="block mb-1 text-slate-500">اسم قاعدة البيانات (Database)</label>
                        <input
                          type="text"
                          dir="ltr"
                          value={dbName}
                          onChange={(e) => setDbName(e.target.value)}
                          placeholder="u123456789_a33maly"
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="block mb-1 text-slate-500">اسم المستخدم (Username)</label>
                        <input
                          type="text"
                          dir="ltr"
                          value={dbUser}
                          onChange={(e) => setDbUser(e.target.value)}
                          placeholder="u123456789_admin"
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="block mb-1 text-slate-500">كلمة المرور (Password)</label>
                        <input
                          type="password"
                          dir="ltr"
                          value={dbPassword}
                          onChange={(e) => setDbPassword(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="block mb-1 text-slate-500">بادئة الجداول (Prefix)</label>
                        <input
                          type="text"
                          dir="ltr"
                          value={dbPrefix}
                          onChange={(e) => setDbPrefix(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
                        />
                      </div>
                      {dbDriver === 'mysql' && (
                        <div className="sm:col-span-2">
                          <label className="block mb-1 text-slate-500">مسار Socket (اختياري — يُكتشف تلقائياً عند تركه فارغاً)</label>
                          <input
                            type="text"
                            dir="ltr"
                            value={dbSocketPath}
                            onChange={(e) => setDbSocketPath(e.target.value)}
                            placeholder="/var/run/mysqld/mysqld.sock"
                            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
                          />
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <button
                      type="button"
                      disabled={dbTesting}
                      onClick={handleTestDb}
                      className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-700 text-white font-semibold flex items-center gap-1.5 disabled:opacity-50"
                    >
                      {dbTesting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Database className="w-3.5 h-3.5" />}
                      <span>اختبار الاتصال بقاعدة البيانات</span>
                    </button>
                    {dbTestResult && (
                      <span
                        className={`text-xs font-semibold ${
                          dbTestResult.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {dbTestResult.message}
                      </span>
                    )}
                  </div>
                </div>
              )}

              {/* STEP 3: Company Info & Logo */}
              {step === 3 && (
                <div className="space-y-4">
                  <h3 className="font-bold text-sm">بيانات الشركة والشعار والفرع الرئيسي</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block mb-1 text-slate-500 font-semibold">اسم الشركة *</label>
                      <input
                        type="text"
                        required
                        value={companyName}
                        onChange={(e) => setCompanyName(e.target.value)}
                        placeholder="مثال: شركة النخيل التجارية"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
                      />
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block mb-1 text-slate-500">العملة</label>
                        <input
                          type="text"
                          value={currency}
                          onChange={(e) => setCurrency(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2"
                        />
                      </div>
                      <div>
                        <label className="block mb-1 text-slate-500">الكسور</label>
                        <select
                          value={decimals}
                          onChange={(e) => setDecimals(Number(e.target.value) as 2 | 3)}
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-2"
                        >
                          <option value={2}>2</option>
                          <option value={3}>3</option>
                        </select>
                      </div>
                      <div>
                        <label className="block mb-1 text-slate-500">الضريبة %</label>
                        <input
                          type="number"
                          step="any"
                          value={taxRate}
                          onChange={(e) => setTaxRate(Number(e.target.value))}
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 tabular-nums"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block mb-1 text-slate-500">هاتف الشركة</label>
                      <input
                        type="text"
                        dir="ltr"
                        value={companyPhone}
                        onChange={(e) => setCompanyPhone(e.target.value)}
                        placeholder="+965 2200 1100"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="block mb-1 text-slate-500">البريد الإلكتروني للشركة</label>
                      <input
                        type="email"
                        dir="ltr"
                        value={companyEmail}
                        onChange={(e) => setCompanyEmail(e.target.value)}
                        placeholder="info@company.com"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      />
                    </div>
                    <div>
                      <label className="block mb-1 text-slate-500">الرقم الضريبي</label>
                      <input
                        type="text"
                        dir="ltr"
                        value={companyTaxNumber}
                        onChange={(e) => setCompanyTaxNumber(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="block mb-1 text-slate-500">السجل التجاري</label>
                      <input
                        type="text"
                        dir="ltr"
                        value={companyCommercialReg}
                        onChange={(e) => setCompanyCommercialReg(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block mb-1 text-slate-500">عنوان الشركة</label>
                      <input
                        type="text"
                        value={companyAddress}
                        onChange={(e) => setCompanyAddress(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      />
                    </div>
                    <div>
                      <label className="block mb-1 text-slate-500">اسم الفرع الرئيسي</label>
                      <input
                        type="text"
                        value={branchName}
                        onChange={(e) => setBranchName(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      />
                    </div>
                    <div>
                      <label className="block mb-1 text-slate-500">كود الفرع</label>
                      <input
                        type="text"
                        dir="ltr"
                        value={branchCode}
                        onChange={(e) => setBranchCode(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
                      />
                    </div>
                  </div>

                  {/* Logo Picker */}
                  <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-14 h-14 rounded-xl bg-white border border-slate-200 flex items-center justify-center overflow-hidden p-1 shrink-0">
                        <img
                          src={logoDataUrl || '/icon.svg'}
                          alt="Logo"
                          className="w-full h-full object-contain"
                        />
                      </div>
                      <div>
                        <div className="font-bold">شعار الشركة (اختياري)</div>
                        <div className="text-[11px] text-slate-500">
                          يُستخدم في الفواتير، تبويب المتصفح، وأيقونة PWA
                        </div>
                      </div>
                    </div>
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml"
                      onChange={handleLogoUpload}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => logoInputRef.current?.click()}
                      className="px-3 py-2 rounded-lg bg-slate-900 text-white font-semibold flex items-center gap-1.5"
                    >
                      <ImagePlus className="w-3.5 h-3.5" />
                      <span>{logoDataUrl ? 'تغيير الشعار' : 'رفع الشعار'}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* STEP 4: Super Admin Account */}
              {step === 4 && (
                <div className="space-y-4">
                  <h3 className="font-bold text-sm flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-teal-700" />
                    <span>إنشاء حساب السوبر أدمن (Super Admin)</span>
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block mb-1 text-slate-500 font-semibold">اسم السوبر أدمن *</label>
                      <input
                        type="text"
                        required
                        value={adminName}
                        onChange={(e) => setAdminName(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
                      />
                    </div>
                    <div>
                      <label className="block mb-1 text-slate-500 font-semibold">البريد الإلكتروني للدخول *</label>
                      <input
                        type="email"
                        dir="ltr"
                        required
                        value={adminEmail}
                        onChange={(e) => setAdminEmail(e.target.value)}
                        placeholder="admin@company.com"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      />
                    </div>
                    <div>
                      <label className="block mb-1 text-slate-500 font-semibold">رمز الدخول السريع PIN (4-6 أرقام) *</label>
                      <input
                        type="text"
                        dir="ltr"
                        maxLength={6}
                        value={adminPin}
                        onChange={(e) => setAdminPin(e.target.value.replace(/\D/g, ''))}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="block mb-1 text-slate-500">كلمة المرور الإدارية (اختياري)</label>
                      <input
                        type="password"
                        dir="ltr"
                        value={adminPassword}
                        onChange={(e) => setAdminPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      />
                    </div>
                  </div>

                  {/* Summary */}
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-1.5 text-[11px]">
                    <div className="font-bold text-slate-800 dark:text-slate-200 mb-1">ملخص بيانات التنصيب:</div>
                    <div>• قاعدة البيانات: <strong className="font-mono-tabular">{dbDriver.toUpperCase()}</strong> ({dbDriver === 'file' || dbDriver === 'sqlite' ? 'محلي' : `${dbHost}:${dbPort}/${dbName}`})</div>
                    <div>• الشركة: <strong>{companyName || 'غير محدد'}</strong> · الفرع الرئيسي: <strong>{branchName}</strong></div>
                    <div>• حساب السوبر أدمن: <strong>{adminName}</strong> ({adminEmail || '—'}) · PIN: <strong className="font-mono-tabular">{adminPin}</strong></div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer Actions */}
        {!installedSuccess && (
          <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-between text-xs">
            <button
              type="button"
              disabled={step === 1}
              onClick={() => setStep((s) => Math.max(1, s - 1) as 1 | 2 | 3 | 4)}
              className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold flex items-center gap-1.5 disabled:opacity-40"
            >
              <ArrowRight className="w-3.5 h-3.5" />
              <span>السابق</span>
            </button>

            {step < 4 ? (
              <button
                type="button"
                onClick={() => {
                  setErrorMsg('');
                  if (step === 3 && !companyName.trim()) {
                    setErrorMsg('يرجى إدخال اسم الشركة قبل المتابعة.');
                    return;
                  }
                  setStep((s) => Math.min(4, s + 1) as 1 | 2 | 3 | 4);
                }}
                className="px-5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold flex items-center gap-1.5"
              >
                <span>التالي</span>
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="button"
                disabled={installing}
                onClick={() => handleCompleteInstall(false)}
                className="px-5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold flex items-center gap-1.5 disabled:opacity-50"
              >
                {installing ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                <span>{installing ? 'جاري إكمال التنصيب...' : 'إكمال التنصيب وتشغيل A33maly'}</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
