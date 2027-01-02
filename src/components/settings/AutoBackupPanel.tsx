import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Download,
  Eye,
  HardDrive,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { usePos } from '../../context/PosContext';
import {
  StoredAutoBackup,
  inspectBackupPayload,
} from '../../utils/backupHelpers';
import {
  buildScopedStorageKey,
  readStorageJson,
  writeStorageJson,
} from '../../utils/storage';

const MAX_STORED_BACKUPS = 5;

export const AutoBackupPanel: React.FC = () => {
  const {
    currentTenant,
    updateTenantSettings,
    products,
    customers,
    suppliers,
    invoices,
    purchases,
    purchaseOrders,
    productBatches,
    serialRecords,
    expenses,
    accountingVouchers,
    shifts,
    restoreTenantBackup,
    getAuthHeaders,
    notifyToast,
  } = usePos();

  const storageKey = useMemo(
    () => buildScopedStorageKey('auto_backups_v1', currentTenant.id),
    [currentTenant.id]
  );

  const [backups, setBackups] = useState<StoredAutoBackup[]>(() =>
    readStorageJson<StoredAutoBackup[]>(storageKey, [])
  );
  const [serverBackups, setServerBackups] = useState<
    Array<{
      name: string;
      mode: string;
      createdAt: string;
      sizeBytes: number;
      sha256: string;
      hasSha256File: boolean;
      integrityOk: boolean;
    }>
  >([]);
  const [serverBackupsLoading, setServerBackupsLoading] = useState(false);
  const [runningServerBackup, setRunningServerBackup] = useState(false);
  const [confirmServerRestoreFile, setConfirmServerRestoreFile] = useState<string | null>(null);
  const [previewRestore, setPreviewRestore] = useState<{
    sourceLabel: string;
    jsonPayload: string;
    summary: NonNullable<ReturnType<typeof inspectBackupPayload>['summary']>;
  } | null>(null);
  const [confirmRestoreStep, setConfirmRestoreStep] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const schedule = currentTenant.settings.autoBackupSchedule || 'off';

  const loadServerBackups = useCallback(async () => {
    setServerBackupsLoading(true);
    try {
      const res = await fetch('/api/v1/admin/backups', { headers: getAuthHeaders() });
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json.data)) setServerBackups(json.data);
      }
    } catch {
      // ignore offline
    } finally {
      setServerBackupsLoading(false);
    }
  }, [getAuthHeaders]);

  useEffect(() => {
    void loadServerBackups();
  }, [loadServerBackups, currentTenant.id]);

  const handleRunServerBackupNow = async () => {
    setRunningServerBackup(true);
    try {
      const mode = schedule === 'daily' || schedule === 'weekly' ? schedule : 'manual';
      const res = await fetch('/api/v1/admin/backup/run-now', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ mode }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notifyToast('error', json?.message || 'تعذر إنشاء نسخة الخادم الآن.');
        return;
      }
      notifyToast('success', `تم حفظ نسخة الخادم (${json.backup?.name || ''}) مع بصمة SHA-256.`);
      await loadServerBackups();
    } catch {
      notifyToast('error', 'فشل الاتصال بالخادم لحفظ النسخة الاحتياطية.');
    } finally {
      setRunningServerBackup(false);
    }
  };

  const handleDownloadServerBackup = async (name: string) => {
    try {
      const res = await fetch(`/api/v1/admin/backups/${encodeURIComponent(name)}/download`, {
        headers: getAuthHeaders(),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        notifyToast('error', err?.message || 'تعذر تنزيل نسخة الخادم.');
        return;
      }
      const text = await res.text();
      const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      notifyToast('error', 'تعذر تنزيل ملف النسخة الاحتياطية.');
    }
  };

  const handleRestoreServerBackup = async (name: string) => {
    if (confirmServerRestoreFile !== name) {
      setConfirmServerRestoreFile(name);
      return;
    }
    setRestoring(true);
    try {
      const res = await fetch(`/api/v1/admin/backups/${encodeURIComponent(name)}/restore`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notifyToast('error', json?.message || 'تعذر استعادة نسخة الخادم.');
        return;
      }
      setConfirmServerRestoreFile(null);
      notifyToast('success', `تمت استعادة نسخة الخادم (${name}) بنجاح — جارٍ تحديث البيانات.`);
      window.setTimeout(() => window.location.reload(), 600);
    } catch {
      notifyToast('error', 'تعذر تنفيذ الاستعادة من الخادم.');
    } finally {
      setRestoring(false);
    }
  };

  const buildCurrentPayload = () => {
    const nowIso = new Date().toISOString();
    const obj = {
      version: '2.0',
      tenantId: currentTenant.id,
      tenantName: currentTenant.name,
      createdAt: nowIso,
      data: {
        products,
        customers,
        suppliers,
        invoices,
        purchases,
        purchaseOrders,
        productBatches,
        serialRecords,
        expenses,
        accountingVouchers,
        shifts,
      },
    };
    return { nowIso, json: JSON.stringify(obj) };
  };

  const handleSaveSnapshot = (mode: 'daily' | 'weekly' | 'manual' = 'manual') => {
    try {
      const { nowIso, json } = buildCurrentPayload();
      const inspected = inspectBackupPayload(json);
      if (!inspected.valid || !inspected.summary) {
        notifyToast('error', inspected.error || 'تعذر إنشاء النسخة الاحتياطية.');
        return;
      }
      const entry: StoredAutoBackup = {
        id: `bk_${Date.now().toString(36)}`,
        createdAt: nowIso,
        schedule: mode,
        summary: inspected.summary,
        jsonPayload: json,
      };
      const next = [entry, ...backups].slice(0, MAX_STORED_BACKUPS);
      setBackups(next);
      writeStorageJson(storageKey, next);
      updateTenantSettings({
        ...currentTenant,
        settings: {
          ...currentTenant.settings,
          lastAutoBackupAt: nowIso,
        },
      });
      notifyToast('success', 'تم حفظ نسخة احتياطية كاملة بنجاح.');
    } catch {
      notifyToast('error', 'المساحة التخزينية بالمتصفح غير كافية — يرجى تنزيل النسخة كملف JSON.');
    }
  };

  const handleDownloadJson = (json: string, dateIso: string) => {
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `a33maly-backup-${dateIso.slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePickRestoreFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const raw = typeof reader.result === 'string' ? reader.result : '';
      const check = inspectBackupPayload(raw);
      if (!check.valid || !check.summary) {
        notifyToast('error', check.error || 'ملف غير صالح.');
        return;
      }
      setConfirmRestoreStep(false);
      setPreviewRestore({
        sourceLabel: file.name,
        jsonPayload: raw,
        summary: check.summary,
      });
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleConfirmLiveRestore = async () => {
    if (!previewRestore) return;
    if (!confirmRestoreStep) {
      setConfirmRestoreStep(true);
      return;
    }
    setRestoring(true);
    try {
      const parsed = JSON.parse(previewRestore.jsonPayload);
      const result = await restoreTenantBackup(parsed);
      if (!result.ok) {
        notifyToast('error', result.message);
        return;
      }
      setPreviewRestore(null);
      setConfirmRestoreStep(false);
    } catch {
      notifyToast('error', 'تعذر تحليل ملف النسخة الاحتياطية للاستعادة.');
    } finally {
      setRestoring(false);
    }
  };

  const handleDeleteBackup = (id: string) => {
    const next = backups.filter((b) => b.id !== id);
    setBackups(next);
    writeStorageJson(storageKey, next);
  };

  const formatSize = (bytes: number) =>
    bytes > 1024 * 1024
      ? `${(bytes / (1024 * 1024)).toFixed(2)} MB`
      : `${Math.max(1, Math.round(bytes / 1024))} KB`;

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Clock className="w-4 h-4 text-teal-700 dark:text-teal-400" />
            <span>النسخ الاحتياطي التلقائي والمعاينة قبل الاستعادة</span>
          </h3>
          <p className="text-[11px] text-slate-500 mt-0.5">
            جدول النسخ التلقائي للبيانات، مع حفظ آخر {MAX_STORED_BACKUPS} لقطات وفحص سلامة الملف قبل الاستعادة.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={schedule}
            onChange={(e) => {
              const next = e.target.value as 'off' | 'daily' | 'weekly';
              updateTenantSettings({
                ...currentTenant,
                settings: { ...currentTenant.settings, autoBackupSchedule: next },
              });
              notifyToast('success', 'تم تحديث جدول النسخ الاحتياطي التلقائي.');
            }}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-semibold"
          >
            <option value="off">متوقف (يدوي فقط)</option>
            <option value="daily">تلقائي يومياً</option>
            <option value="weekly">تلقائي أسبوعياً</option>
          </select>
          <button
            type="button"
            disabled={runningServerBackup}
            onClick={() => void handleRunServerBackupNow()}
            data-testid="run-server-backup-now"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 dark:bg-teal-900 dark:hover:bg-teal-800 text-white font-semibold disabled:opacity-60"
          >
            <HardDrive className="w-3.5 h-3.5" />
            <span>{runningServerBackup ? 'جارٍ الحفظ...' : 'نسخة الآن على الخادم'}</span>
          </button>
          <button
            type="button"
            onClick={() => handleSaveSnapshot('manual')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>لقطة محلية</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const { nowIso, json } = buildCurrentPayload();
              handleDownloadJson(json, nowIso);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold"
          >
            <Download className="w-3.5 h-3.5" />
            <span>تنزيل JSON</span>
          </button>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>فحص ملف استعادة</span>
          </button>
          <input ref={fileRef} type="file" accept="application/json" className="hidden" onChange={handlePickRestoreFile} />
        </div>
      </div>

      {/* Server-Side Scheduled & On-Demand Backups (DATA_DIR/backups) */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-3 py-2 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="font-bold text-slate-700 dark:text-slate-200 flex items-center gap-2">
            <HardDrive className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
            <span>النسخ الاحتياطية المحفوظة على الخادم (DATA_DIR/backups · SHA-256)</span>
          </div>
          <button
            type="button"
            onClick={() => void loadServerBackups()}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 dark:text-teal-400 hover:underline"
          >
            <RefreshCw className={`w-3 h-3 ${serverBackupsLoading ? 'animate-spin' : ''}`} />
            <span>تحديث</span>
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50/70 dark:bg-slate-950/40 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 px-3 text-right">اسم الملف</th>
                <th className="py-2 px-3 text-right">الجدولة</th>
                <th className="py-2 px-3 text-right">التاريخ</th>
                <th className="py-2 px-3 text-right">التكامل (SHA-256)</th>
                <th className="py-2 px-3 text-left">الحجم</th>
                <th className="py-2 px-3 text-left">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {serverBackups.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-4 text-center text-slate-400">
                    لا توجد نسخ محفوظة على الخادم بعد — اضغط «نسخة الآن على الخادم» أو فعّل الجدولة التلقائية.
                  </td>
                </tr>
              ) : (
                serverBackups.map((sb) => (
                  <tr key={sb.name} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    <td className="py-2 px-3 font-mono text-[11px] text-slate-800 dark:text-slate-200" dir="ltr">
                      {sb.name}
                    </td>
                    <td className="py-2 px-3">
                      <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-semibold">
                        {sb.mode === 'daily' ? 'يومي' : sb.mode === 'weekly' ? 'أسبوعي' : 'يدوي'}
                      </span>
                    </td>
                    <td className="py-2 px-3 tabular-nums whitespace-nowrap">
                      {new Date(sb.createdAt).toLocaleString('en-GB')}
                    </td>
                    <td className="py-2 px-3">
                      {sb.integrityOk ? (
                        <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                          ✓ موثق ({sb.sha256.slice(0, 8)}...)
                        </span>
                      ) : (
                        <span className="text-rose-600 font-semibold">✗ غير متطابق</span>
                      )}
                    </td>
                    <td className="py-2 px-3 text-left tabular-nums text-slate-500">
                      {formatSize(sb.sizeBytes)}
                    </td>
                    <td className="py-2 px-3 text-left whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleDownloadServerBackup(sb.name)}
                          className="text-slate-600 dark:text-slate-300 hover:text-teal-700 font-semibold inline-flex items-center gap-1"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>تنزيل</span>
                        </button>
                        <button
                          type="button"
                          disabled={restoring || !sb.integrityOk}
                          onClick={() => void handleRestoreServerBackup(sb.name)}
                          className={`font-semibold inline-flex items-center gap-1 disabled:opacity-50 ${
                            confirmServerRestoreFile === sb.name
                              ? 'text-rose-600 underline'
                              : 'text-teal-700 dark:text-teal-400 hover:underline'
                          }`}
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>{confirmServerRestoreFile === sb.name ? 'تأكيد الاستعادة؟' : 'استعادة'}</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Stored Snapshots Table */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 px-3 text-right">التاريخ</th>
                <th className="py-2 px-3 text-right">النوع</th>
                <th className="py-2 px-3 text-right">الملخص</th>
                <th className="py-2 px-3 text-left">الحجم</th>
                <th className="py-2 px-3 text-left">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {backups.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-400">
                    لا توجد لقطات محفوظة بعد — اضغط «لقطة الآن» لحفظ أول نسخة.
                  </td>
                </tr>
              ) : (
                backups.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    <td className="py-2 px-3 tabular-nums whitespace-nowrap">
                      {new Date(b.createdAt).toLocaleString('en-GB')}
                    </td>
                    <td className="py-2 px-3">
                      <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-semibold">
                        {b.schedule === 'daily' ? 'يومي' : b.schedule === 'weekly' ? 'أسبوعي' : 'يدوي'}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-slate-600 dark:text-slate-300 tabular-nums">
                      {b.summary.counts.invoices} فاتورة · {b.summary.counts.products} منتج ·{' '}
                      {b.summary.counts.accountingVouchers} سند
                    </td>
                    <td className="py-2 px-3 text-left tabular-nums text-slate-500">
                      {formatSize(b.summary.byteSize)}
                    </td>
                    <td className="py-2 px-3 text-left whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewRestore({
                              sourceLabel: `لقطة ${b.createdAt.slice(0, 10)}`,
                              jsonPayload: b.jsonPayload,
                              summary: b.summary,
                            })
                          }
                          className="text-teal-700 dark:text-teal-400 hover:underline font-semibold inline-flex items-center gap-1"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>معاينة</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadJson(b.jsonPayload, b.createdAt)}
                          className="text-slate-600 dark:text-slate-300 hover:text-teal-700"
                          title="تنزيل"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteBackup(b.id)}
                          className="text-slate-400 hover:text-rose-600"
                          title="حذف"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Restore Preview Modal */}
      {previewRestore && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="معاينة النسخة الاحتياطية قبل الاستعادة"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPreviewRestore(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="font-bold text-sm flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-600" />
                <span>فحص ومعاينة النسخة الاحتياطية</span>
              </span>
              <button
                type="button"
                aria-label="إغلاق"
                onClick={() => setPreviewRestore(null)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <div className="text-slate-600 dark:text-slate-300">
                المصدر: <strong>{previewRestore.sourceLabel}</strong> · تاريخ اللقطة:{' '}
                <span className="tabular-nums">{new Date(previewRestore.summary.createdAt).toLocaleString('en-GB')}</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                {[
                  ['المنتجات', previewRestore.summary.counts.products, products.length],
                  ['العملاء', previewRestore.summary.counts.customers, customers.length],
                  ['الموردون', previewRestore.summary.counts.suppliers, suppliers.length],
                  ['الفواتير', previewRestore.summary.counts.invoices, invoices.length],
                  ['المشتريات', previewRestore.summary.counts.purchases, purchases.length],
                  ['المصروفات', previewRestore.summary.counts.expenses, expenses.length],
                  ['السندات', previewRestore.summary.counts.accountingVouchers, accountingVouchers.length],
                  ['الورديات', previewRestore.summary.counts.shifts, shifts.length],
                ].map(([label, bkVal, curVal]) => (
                  <div
                    key={String(label)}
                    className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40"
                  >
                    <div className="text-[11px] text-slate-500">{label}</div>
                    <div className="text-base font-extrabold tabular-nums text-teal-700 dark:text-teal-400">
                      {bkVal}
                    </div>
                    <div className="text-[10px] text-slate-400 tabular-nums">الحالي: {curVal}</div>
                  </div>
                ))}
              </div>
              <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-[11px]">
                ✓ الملف سليم وقابل للقراءة — حجم البيانات {formatSize(previewRestore.summary.byteSize)}. يمكنك تنزيل النسخة أو تنفيذ الاستعادة المباشرة على الخادم.
              </div>
              {confirmRestoreStep && (
                <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 text-rose-800 dark:text-rose-300 text-[11px] font-semibold">
                  تأكيد نهائي: سيتم استبدال بيانات الشركة الحالية بمحتوى هذه اللقطة على الخادم وقاعدة البيانات. اضغط زر التأكيد للمتابعة.
                </div>
              )}
              <div className="flex flex-wrap justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={restoring}
                  onClick={() => void handleConfirmLiveRestore()}
                  className={`px-3.5 py-2 rounded-lg text-white font-semibold inline-flex items-center gap-1.5 disabled:opacity-60 ${
                    confirmRestoreStep
                      ? 'bg-rose-600 hover:bg-rose-700'
                      : 'bg-teal-700 hover:bg-teal-800'
                  }`}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>
                    {restoring
                      ? 'جارٍ الاستعادة...'
                      : confirmRestoreStep
                      ? 'تأكيد الاستعادة الآن'
                      : 'استعادة هذه النسخة على الخادم'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadJson(previewRestore.jsonPayload, previewRestore.summary.createdAt)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>تنزيل JSON</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmRestoreStep(false);
                    setPreviewRestore(null);
                  }}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  إغلاق
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
