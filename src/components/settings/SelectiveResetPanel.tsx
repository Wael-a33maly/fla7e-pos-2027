import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Link2,
  Loader2,
  Lock,
  RotateCcw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { usePos } from '../../context/PosContext';
import { offlineDb } from '../../db/dexieDb';
import { buildScopedStorageKey, readStorageJson } from '../../utils/storage';
import {
  SELECTIVE_RESET_GROUPS,
  SELECTIVE_RESET_MODULES,
  SelectiveResetModuleKey,
  resolveSelectiveResetClosure,
} from '../../utils/selectiveResetConfig';

const CONFIRM_PHRASE = 'حذف محدد';
const normalizePhrase = (val: string) => val.trim().replace(/\s+/g, ' ');

export const SelectiveResetPanel: React.FC = () => {
  const {
    currentTenant,
    isSuperAdmin,
    activeFiscalArchiveId,
    products,
    categories,
    units,
    customers,
    suppliers,
    invoices,
    shifts,
    purchases,
    purchaseOrders,
    warehouseInvoices,
    productBatches,
    serialRecords,
    expenses,
    accountingVouchers,
    installmentPlans,
    storeOrders,
    storeCustomers,
    driverSettlements,
    storeOffers,
    storeCoupons,
    storeSlides,
    notifications,
    auditLogs,
    getAuthHeaders,
    notifyToast,
  } = usePos();

  const [selectedDirect, setSelectedDirect] = useState<SelectiveResetModuleKey[]>([]);
  const [zeroProductStock, setZeroProductStock] = useState(false);
  const [zeroPartyOpeningBalances, setZeroPartyOpeningBalances] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [adminSecret, setAdminSecret] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<{
    backupFileName: string;
    clearedModules: string[];
  } | null>(null);

  const quotationsCount = useMemo(
    () => readStorageJson<unknown[]>(buildScopedStorageKey('quotations_v1', currentTenant.id), []).length,
    [currentTenant.id]
  );
  const loyaltyTxsCount = useMemo(
    () => readStorageJson<unknown[]>(buildScopedStorageKey('loyalty_txs_v1', currentTenant.id), []).length,
    [currentTenant.id]
  );

  const counts = useMemo<Record<SelectiveResetModuleKey, number>>(
    () => ({
      invoices_shifts: invoices.length + shifts.length,
      installments: installmentPlans.length,
      quotations: quotationsCount,
      purchases: purchases.length,
      purchase_orders: purchaseOrders.length,
      warehouse_movements: warehouseInvoices.length,
      batches_serials: productBatches.length + serialRecords.length,
      expenses: expenses.length,
      accounting_vouchers: accountingVouchers.length,
      loyalty_txs: loyaltyTxsCount,
      storefront_orders: storeOrders.length + storeCustomers.length + driverSettlements.length,
      storefront_catalog: storeOffers.length + storeCoupons.length + storeSlides.length,
      products_catalog: products.length + categories.length + units.length,
      customers: customers.length,
      suppliers: suppliers.length,
      notifications_audit: notifications.length + auditLogs.length,
      fiscal_archives: (currentTenant?.settings?.fiscalArchives || []).length,
    }),
    [
      accountingVouchers.length,
      auditLogs.length,
      categories.length,
      currentTenant?.settings?.fiscalArchives,
      customers.length,
      driverSettlements.length,
      expenses.length,
      installmentPlans.length,
      invoices.length,
      loyaltyTxsCount,
      notifications.length,
      productBatches.length,
      products.length,
      purchaseOrders.length,
      purchases.length,
      quotationsCount,
      serialRecords.length,
      shifts.length,
      storeCoupons.length,
      storeCustomers.length,
      storeOffers.length,
      storeOrders.length,
      storeSlides.length,
      suppliers.length,
      units.length,
      warehouseInvoices.length,
    ]
  );

  const closure = useMemo(
    () => resolveSelectiveResetClosure(selectedDirect),
    [selectedDirect]
  );

  const toggleModule = (key: SelectiveResetModuleKey) => {
    setLastResult(null);
    setErrorMsg(null);
    setSelectedDirect((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const totalSelectedRecords = useMemo(
    () => closure.all.reduce((s, k) => s + (counts[k] || 0), 0),
    [closure.all, counts]
  );

  const hasAnyAction =
    closure.all.length > 0 || zeroProductStock || zeroPartyOpeningBalances;

  const isProductsRemoved = closure.all.includes('products_catalog');
  const isBothPartiesRemoved =
    closure.all.includes('customers') && closure.all.includes('suppliers');

  const isPhraseValid = normalizePhrase(confirmText) === CONFIRM_PHRASE;
  const isSecretValid = adminSecret.trim().length > 0;
  const isReadyToExecute =
    isSuperAdmin &&
    !activeFiscalArchiveId &&
    hasAnyAction &&
    isPhraseValid &&
    isSecretValid &&
    !submitting;

  const clearClientCachesForReset = async (cleared: string[]) => {
    const tenantId = currentTenant.id;
    try {
      if (cleared.includes('quotations')) {
        localStorage.removeItem(buildScopedStorageKey('quotations_v1', tenantId));
      }
      if (cleared.includes('loyalty_txs')) {
        localStorage.removeItem(buildScopedStorageKey('loyalty_txs_v1', tenantId));
      }
      if (cleared.includes('installments')) {
        localStorage.removeItem(buildScopedStorageKey('installment_plans_v1', tenantId));
      }
      if (cleared.includes('purchase_orders')) {
        localStorage.removeItem(buildScopedStorageKey('purchase_orders_v1', tenantId));
      }
      if (cleared.includes('batches_serials')) {
        localStorage.removeItem(buildScopedStorageKey('product_batches_v1', tenantId));
        localStorage.removeItem(buildScopedStorageKey('serial_records_v1', tenantId));
      }
    } catch {
      // ignore storage errors
    }

    try {
      const clearTasks: Promise<unknown>[] = [];
      const clearTable = (table: { where: (idx: string) => { equals: (val: string) => { delete: () => Promise<unknown> } } }) => {
        clearTasks.push(table.where('tenantId').equals(tenantId).delete());
      };

      if (cleared.includes('invoices_shifts')) {
        clearTable(offlineDb.invoices);
        clearTable(offlineDb.shifts);
      }
      if (cleared.includes('installments')) clearTable(offlineDb.installmentPlans);
      if (cleared.includes('purchases')) clearTable(offlineDb.purchases);
      if (cleared.includes('purchase_orders')) clearTable(offlineDb.purchaseOrders);
      if (cleared.includes('warehouse_movements')) clearTable(offlineDb.warehouseInvoices);
      if (cleared.includes('batches_serials')) {
        clearTable(offlineDb.productBatches);
        clearTable(offlineDb.serialRecords);
      }
      if (cleared.includes('expenses')) clearTable(offlineDb.expenses);
      if (cleared.includes('accounting_vouchers')) clearTable(offlineDb.accountingVouchers);
      if (cleared.includes('storefront_orders')) {
        clearTable(offlineDb.storeOrders);
        clearTable(offlineDb.driverSettlements);
      }
      if (cleared.includes('products_catalog')) {
        clearTable(offlineDb.products);
        clearTable(offlineDb.categories);
        clearTable(offlineDb.units);
      }
      if (cleared.includes('customers')) clearTable(offlineDb.customers);
      if (cleared.includes('suppliers')) clearTable(offlineDb.suppliers);
      if (cleared.includes('notifications_audit')) clearTable(offlineDb.notifications);

      // Clear any queued offline sync mutations so deleted records are not re-applied after reload
      clearTasks.push(offlineDb.syncQueue.where('tenantId').equals(tenantId).delete());
      await Promise.all(clearTasks);
    } catch {
      // ignore IndexedDB cache clear errors
    }
  };

  const handleExecuteReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg(null);

    if (activeFiscalArchiveId) {
      const msg = 'لا يمكن تشغيل الحذف المحدد من داخل ملف سنة مالية مغلقة.';
      setErrorMsg(msg);
      notifyToast('error', msg);
      return;
    }
    if (!hasAnyAction) {
      const msg = 'يرجى تحديد قسم واحد على الأقل من الأقسام أعلاه (أو أحد خيارات تصفير الأرصدة) قبل تنفيذ الحذف.';
      setErrorMsg(msg);
      notifyToast('warning', msg);
      return;
    }
    if (!isPhraseValid) {
      const msg = `يرجى كتابة عبارة التأكيد (${CONFIRM_PHRASE}) بشكل صحيح قبل المتابعة.`;
      setErrorMsg(msg);
      notifyToast('error', msg);
      return;
    }
    if (!isSecretValid) {
      const msg = 'يرجى إدخال كلمة المرور أو رمز PIN للسوبر أدمن للتأكيد.';
      setErrorMsg(msg);
      notifyToast('error', msg);
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/v1/admin/selective-reset', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          modules: selectedDirect,
          zeroProductStock: !isProductsRemoved && zeroProductStock,
          zeroPartyOpeningBalances: !isBothPartiesRemoved && zeroPartyOpeningBalances,
          confirmPhrase: normalizePhrase(confirmText),
          credential: adminSecret,
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        code?: string;
        message?: string;
        backupFileName?: string;
        clearedModules?: string[];
      } | null;

      if (!res.ok || !json?.success) {
        const sessionCodes = new Set(['AUTH_REQUIRED', 'SESSION_REPLACED', 'SESSION_EXPIRED']);
        const baseMsg = json?.message || 'تعذر تنفيذ التعيين المحدد.';
        const fullMsg =
          res.status === 401 && json?.code && sessionCodes.has(json.code)
            ? `${baseMsg} يرجى تسجيل الخروج وإعادة الدخول بحساب السوبر أدمن ثم المحاولة مجدداً.`
            : baseMsg;
        setErrorMsg(fullMsg);
        notifyToast('error', fullMsg);
        return;
      }

      const cleared = json.clearedModules || closure.all;
      await clearClientCachesForReset(cleared);
      setLastResult({
        backupFileName: json.backupFileName || '',
        clearedModules: cleared,
      });
      setSelectedDirect([]);
      setZeroProductStock(false);
      setZeroPartyOpeningBalances(false);
      setConfirmText('');
      setAdminSecret('');
      notifyToast('success', 'تم تنفيذ الحذف المحدد بنجاح مع حفظ نسخة احتياطية آمنة. سيتم تحديث التطبيق الآن.');
      window.setTimeout(() => {
        window.location.reload();
      }, 1200);
    } catch {
      const msg = 'فشل الاتصال بالخادم أثناء تنفيذ الحذف المحدد.';
      setErrorMsg(msg);
      notifyToast('error', msg);
    } finally {
      setSubmitting(false);
    }
  };

  if (!isSuperAdmin) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-2">
        <Lock className="w-8 h-8 mx-auto text-rose-500" />
        <p className="text-sm font-bold text-rose-600">
          هذا القسم متاح لحساب السوبر أدمن فقط
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={handleExecuteReset} className="space-y-5 text-xs">
      {/* Intro Safety Card */}
      <div className="bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-900/60 rounded-2xl p-5 space-y-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 flex items-center justify-center text-rose-600 shrink-0">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-sm font-black text-slate-900 dark:text-slate-100">
              تعيين التطبيق وحذف المحتويات بالتفصيل (تحكم كامل مع ربط التبعيات)
            </h2>
            <p className="text-[11.5px] text-slate-600 dark:text-slate-400 leading-relaxed">
              اختر الأقسام التي ترغب بحذفها فقط دون مسح شامل تلقائي. عند اختيار أي دليل أساسي مرتبط بعمليات أخرى، يقوم النظام تلقائياً بتحديد البيانات المرتبطة به لمنع حدوث مراجع معطلة، كما يحتفظ بنسخة احتياطية كاملة على الخادم قبل أي حذف.
            </p>
          </div>
        </div>

        {activeFiscalArchiveId && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800 px-3.5 py-2.5 text-amber-900 dark:text-amber-200 font-bold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              أنت داخل ملف سنة مالية مغلقة. لا يُسمح بتشغيل الحذف المحدد إلا من ملف السنة المالية الحالية.
            </span>
          </div>
        )}

        <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/60 px-3.5 py-2.5 text-emerald-900 dark:text-emerald-200 text-[11px] leading-relaxed">
          <strong>العناصر المحمية دائماً (لن تُحذف):</strong> بيانات الشركة والشعار والثيم، الفروع والمخازن، المستخدمون والصلاحيات وقوالب الأدوار، شجرة الحسابات، طرق الدفع، قوالب الطباعة والملصقات.
        </div>
      </div>

      {/* Selective Module Checkboxes by Group */}
      <div className="space-y-4">
        {SELECTIVE_RESET_GROUPS.map((group) => {
          const items = SELECTIVE_RESET_MODULES.filter((m) => m.group === group.key);
          return (
            <div
              key={group.key}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3"
            >
              <div className="font-black text-sm text-slate-900 dark:text-slate-100 border-b border-slate-100 dark:border-slate-800 pb-2">
                {group.label}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {items.map((mod) => {
                  const isDirect = closure.direct.includes(mod.key);
                  const isCascaded = closure.cascaded.includes(mod.key);
                  const checked = isDirect || isCascaded;
                  const count = counts[mod.key] || 0;

                  const riskBadge =
                    mod.risk === 'critical'
                      ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300'
                      : mod.risk === 'high'
                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                      : mod.risk === 'medium'
                      ? 'bg-sky-100 text-sky-800 dark:bg-sky-950/70 dark:text-sky-300'
                      : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300';

                  const riskLabel =
                    mod.risk === 'critical'
                      ? 'مرتبط / حرج'
                      : mod.risk === 'high'
                      ? 'تأثير عالٍ'
                      : mod.risk === 'medium'
                      ? 'متوسط'
                      : 'منخفض';

                  return (
                    <label
                      key={mod.key}
                      className={`rounded-xl border p-3 flex items-start gap-2.5 transition cursor-pointer ${
                        isCascaded
                          ? 'border-amber-400 bg-amber-50/70 dark:bg-amber-950/25 cursor-not-allowed'
                          : isDirect
                          ? 'border-rose-500 bg-rose-50/60 dark:bg-rose-950/25'
                          : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={isCascaded || Boolean(activeFiscalArchiveId)}
                        onChange={() => {
                          if (!isCascaded) toggleModule(mod.key);
                        }}
                        className="mt-1 w-4 h-4 rounded accent-rose-600 shrink-0"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="font-bold text-slate-900 dark:text-slate-100">
                            {mod.label}
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 tabular-nums text-slate-700 dark:text-slate-200">
                              {count} سجل
                            </span>
                            <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${riskBadge}`}>
                              {riskLabel}
                            </span>
                          </div>
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug">
                          {mod.description}
                        </p>
                        <p className="text-[10.5px] text-slate-500 dark:text-slate-400 leading-snug">
                          الأثر: {mod.impact}
                        </p>
                        {isCascaded && (
                          <div className="inline-flex items-center gap-1 text-[10.5px] font-bold text-amber-800 dark:text-amber-300 pt-0.5">
                            <Link2 className="w-3 h-3" />
                            <span>مُحدد تلقائياً لارتباطه بعنصر أساسي اخترته أعلاه</span>
                          </div>
                        )}
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {/* Optional Balance / Stock Zeroing (when keeping master directories) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2.5">
        <div className="font-black text-sm text-slate-900 dark:text-slate-100">
          خيارات تصفير الأرصدة مع الاحتفاظ بالأدلة
        </div>
        <label className={`flex items-start gap-2.5 p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 ${isProductsRemoved ? 'opacity-50' : 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40'}`}>
          <input
            type="checkbox"
            disabled={isProductsRemoved || Boolean(activeFiscalArchiveId)}
            checked={!isProductsRemoved && zeroProductStock}
            onChange={(e) => {
              setErrorMsg(null);
              setZeroProductStock(e.target.checked);
            }}
            className="mt-0.5 w-4 h-4 accent-teal-600"
          />
          <div>
            <div className="font-bold">تصفير كميات المخزون لجميع الأصناف المتبقية</div>
            <div className="text-[11px] text-slate-500">
              يجعل رصيد كل صنف وتباين ومخزن = 0 مع بقاء أسماء الأصناف والباركودات والأسعار.
            </div>
          </div>
        </label>
        <label className={`flex items-start gap-2.5 p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 ${isBothPartiesRemoved ? 'opacity-50' : 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40'}`}>
          <input
            type="checkbox"
            disabled={isBothPartiesRemoved || Boolean(activeFiscalArchiveId)}
            checked={!isBothPartiesRemoved && zeroPartyOpeningBalances}
            onChange={(e) => {
              setErrorMsg(null);
              setZeroPartyOpeningBalances(e.target.checked);
            }}
            className="mt-0.5 w-4 h-4 accent-teal-600"
          />
          <div>
            <div className="font-bold">تصفير الأرصدة الافتتاحية للعملاء والموردين المتبقين</div>
            <div className="text-[11px] text-slate-500">
              يبقي أسماء العملاء والموردين وأرقامهم كما هي ويصفر أرصدة أول المدة وأقساطها.
            </div>
          </div>
        </label>
      </div>

      {/* Live Impact Summary & Security Confirmation */}
      <div className="bg-white dark:bg-slate-900 border-2 border-slate-300 dark:border-slate-700 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-black text-sm text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <RotateCcw className="w-4 h-4 text-rose-600" />
            <span>ملخص التنفيذ والتحقق الأمني</span>
          </div>
          {hasAnyAction && (
            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                setSelectedDirect([]);
                setZeroProductStock(false);
                setZeroPartyOpeningBalances(false);
              }}
              className="text-[11px] font-bold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 underline"
            >
              إلغاء جميع الاختيارات
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-center">
          <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 p-3">
            <div className="text-[11px] text-slate-500">أقسام مختارة مباشرة</div>
            <div className="text-lg font-black tabular-nums">{closure.direct.length}</div>
          </div>
          <div className="rounded-xl bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800 p-3">
            <div className="text-[11px] text-amber-800 dark:text-amber-300">أقسام مضافة تلقائياً للترابط</div>
            <div className="text-lg font-black tabular-nums text-amber-800 dark:text-amber-200">{closure.cascaded.length}</div>
          </div>
          <div className="rounded-xl bg-rose-50/70 dark:bg-rose-950/25 border border-rose-200 dark:border-rose-800 p-3">
            <div className="text-[11px] text-rose-800 dark:text-rose-300">إجمالي السجلات التي ستُحذف</div>
            <div className="text-lg font-black tabular-nums text-rose-700 dark:text-rose-300">{totalSelectedRecords}</div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <div>
            <label className="block mb-1 font-bold text-slate-700 dark:text-slate-300">
              اكتب عبارة التأكيد: <span className="text-rose-600">{CONFIRM_PHRASE}</span>
            </label>
            <input
              type="text"
              value={confirmText}
              onChange={(e) => {
                setErrorMsg(null);
                setConfirmText(e.target.value);
              }}
              disabled={Boolean(activeFiscalArchiveId)}
              placeholder={CONFIRM_PHRASE}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-bold"
            />
          </div>
          <div>
            <label className="block mb-1 font-bold text-slate-700 dark:text-slate-300">
              كلمة المرور أو رمز PIN للسوبر أدمن
            </label>
            <input
              type="password"
              value={adminSecret}
              onChange={(e) => {
                setErrorMsg(null);
                setAdminSecret(e.target.value);
              }}
              disabled={Boolean(activeFiscalArchiveId)}
              placeholder="أدخل رمز PIN أو كلمة المرور للتأكيد"
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-bold"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2">
          <span className={hasAnyAction ? 'text-emerald-700 dark:text-emerald-400 font-bold' : ''}>
            {hasAnyAction ? '✓' : '○'} اختيار قسم أو تصفير
          </span>
          <span className={isPhraseValid ? 'text-emerald-700 dark:text-emerald-400 font-bold' : ''}>
            {isPhraseValid ? '✓' : '○'} عبارة «{CONFIRM_PHRASE}»
          </span>
          <span className={isSecretValid ? 'text-emerald-700 dark:text-emerald-400 font-bold' : ''}>
            {isSecretValid ? '✓' : '○'} رمز PIN / كلمة المرور
          </span>
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="rounded-xl border border-rose-300 bg-rose-50 dark:bg-rose-950/40 dark:border-rose-800 px-4 py-3 text-rose-900 dark:text-rose-200 flex items-center gap-2 font-bold"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <span>{errorMsg}</span>
          </div>
        )}

        {lastResult && (
          <div className="rounded-xl border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-3 text-emerald-900 dark:text-emerald-200 flex items-center gap-2 font-semibold">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              تم تنفيذ الحذف المحدد بنجاح. تم حفظ نسخة احتياطية باسم: <strong className="font-mono-tabular">{lastResult.backupFileName}</strong>
            </span>
          </div>
        )}

        <div className="flex items-center justify-end">
          <button
            type="submit"
            disabled={submitting || Boolean(activeFiscalArchiveId)}
            className={`px-5 py-2.5 rounded-xl font-black inline-flex items-center gap-2 shadow-sm transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
              isReadyToExecute
                ? 'bg-rose-700 hover:bg-rose-800 text-white'
                : 'bg-rose-600/80 hover:bg-rose-700 text-white'
            }`}
          >
            {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
            <span>{submitting ? 'جارٍ الحفظ الاحتياطي والتنفيذ...' : 'تنفيذ الحذف المحدد الآن'}</span>
          </button>
        </div>
      </div>
    </form>
  );
};
