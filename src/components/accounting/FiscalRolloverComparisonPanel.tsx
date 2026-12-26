import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowLeftRight,
  CalendarCheck,
  CheckCircle2,
  Download,
  FolderOpen,
  Lock,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type {
  AccountingVoucher,
  AccountingVoucherLine,
  Branch,
  Customer,
  Expense,
  FiscalYearArchiveMeta,
  Invoice,
  PaymentMethod,
  Product,
  PurchaseInvoice,
  SalesRep,
  Shift,
  Supplier,
  Tenant,
  Warehouse,
  WarehouseInvoice,
} from '../../types/pos';
import {
  computeAccountingSnapshot,
  type AccountingSnapshot,
} from '../../utils/accountingEngine';

interface FiscalRolloverPanelProps {
  mode: 'fiscal_rollover' | 'period_compare';
  tenant: Tenant;
  snapshot: AccountingSnapshot;
  branches: Branch[];
  warehouses: Warehouse[];
  products: Product[];
  customers: Customer[];
  suppliers: Supplier[];
  salesReps: SalesRep[];
  paymentMethods: PaymentMethod[];
  invoices: Invoice[];
  purchases: PurchaseInvoice[];
  warehouseInvoices: WarehouseInvoice[];
  expenses: Expense[];
  shifts: Shift[];
  vouchers: AccountingVoucher[];
  storeDeliveryZones: Tenant['settings'] extends never ? never : Array<any>;
  branchFilter: string;
  isSuperAdmin: boolean;
  activeFiscalArchiveId?: string | null;
  onOpenArchive?: (archiveId: string | null) => void;
  formatMoney: (value: number) => string;
  getAuthHeaders: () => Record<string, string>;
  notifyToast: (type: 'success' | 'error' | 'info', msg: string) => void;
  onRolloverCompleted: () => void;
}

const getYearDefaults = () => {
  const now = new Date();
  const y = now.getFullYear();
  return {
    label: String(y),
    closeDate: `${y}-12-31`,
    nextStart: `${y + 1}-01-01`,
  };
};

export const FiscalRolloverComparisonPanel: React.FC<FiscalRolloverPanelProps> = ({
  mode,
  tenant,
  snapshot,
  branches,
  warehouses,
  products,
  customers,
  suppliers,
  salesReps,
  paymentMethods,
  invoices,
  purchases,
  warehouseInvoices,
  expenses,
  shifts,
  vouchers,
  branchFilter,
  isSuperAdmin,
  activeFiscalArchiveId,
  onOpenArchive,
  formatMoney,
  getAuthHeaders,
  notifyToast,
  onRolloverCompleted,
}) => {
  const dec = tenant.settings.decimals ?? 3;
  const round = (n: number) => Number(n.toFixed(dec));
  const defaults = useMemo(getYearDefaults, []);

  // Rollover state
  const [fyLabel, setFyLabel] = useState(defaults.label);
  const [closeDate, setCloseDate] = useState(defaults.closeDate);
  const [nextStartDate, setNextStartDate] = useState(defaults.nextStart);
  const [confirmText, setConfirmText] = useState('');
  const [isRolling, setIsRolling] = useState(false);

  // Period Comparison state
  const todayStr = new Date().toISOString().slice(0, 10);
  const startOfYear = `${new Date().getFullYear()}-01-01`;
  const [periodAFrom, setPeriodAFrom] = useState(startOfYear);
  const [periodATo, setPeriodATo] = useState(todayStr);
  const [periodBFrom, setPeriodBFrom] = useState('');
  const [periodBTo, setPeriodBTo] = useState('');
  const [compareArchiveId, setCompareArchiveId] = useState('');

  const archives: FiscalYearArchiveMeta[] = tenant.settings.fiscalArchives || [];

  // Build balanced Opening Balance Voucher preview from current ending Balance Sheet accounts
  const openingPreview = useMemo(() => {
    const lines: AccountingVoucherLine[] = [];
    const retainedAcc = snapshot.accountList.find((a) => a.systemKey === 'retained_earnings');
    const bsTypes = new Set(['asset', 'liability', 'equity']);

    for (const acc of snapshot.accountList) {
      if (acc.isGroup || acc.accountKind === 'aggregate') continue;
      if (!bsTypes.has(acc.type)) continue;
      if (acc.systemKey === 'retained_earnings') continue; // folded below with net profit
      const rawNet = round(acc.debitTotal - acc.creditTotal);
      if (Math.abs(rawNet) < 0.001) continue;
      lines.push({
        accountId: acc.id,
        accountCode: acc.code,
        accountName: acc.name,
        debit: rawNet > 0 ? rawNet : 0,
        credit: rawNet < 0 ? round(-rawNet) : 0,
        memo: `رصيد مرحّل من إغلاق ${fyLabel}`,
      });
    }

    // Retained Earnings + Net Profit of closing year
    const oldRetainedRaw = retainedAcc ? round(retainedAcc.debitTotal - retainedAcc.creditTotal) : 0;
    const netProfit = round(snapshot.closingStatements.profitAndLoss.netProfit);
    // Profit is credit (-raw), Loss is debit (+raw)
    const combinedRetainedRaw = round(oldRetainedRaw - netProfit);
    if (retainedAcc && Math.abs(combinedRetainedRaw) >= 0.001) {
      lines.push({
        accountId: retainedAcc.id,
        accountCode: retainedAcc.code,
        accountName: retainedAcc.name,
        debit: combinedRetainedRaw > 0 ? combinedRetainedRaw : 0,
        credit: combinedRetainedRaw < 0 ? round(-combinedRetainedRaw) : 0,
        memo: `أرباح/خسائر مرحّلة + صافي نتيجة ${fyLabel}`,
      });
    }

    const totalDebit = round(lines.reduce((s, l) => s + l.debit, 0));
    const totalCredit = round(lines.reduce((s, l) => s + l.credit, 0));
    const diff = round(totalDebit - totalCredit);
    return { lines, totalDebit, totalCredit, diff, isBalanced: Math.abs(diff) <= 0.05 };
  }, [dec, fyLabel, snapshot]);

  const handleDownloadArchive = async (archive: FiscalYearArchiveMeta) => {
    try {
      const res = await fetch(`/api/v1/admin/fiscal-archives/${encodeURIComponent(archive.id)}/download`, {
        headers: getAuthHeaders(),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        notifyToast('error', err.message || 'تعذّر تنزيل ملف الأرشيف.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = archive.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      notifyToast('error', 'فشل الاتصال بالخادم لتنزيل ملف الأرشيف.');
    }
  };

  const handleExecuteRollover = async () => {
    if (activeFiscalArchiveId) {
      notifyToast('error', 'لا يمكن تنفيذ التدوير وأنت داخل ملف سنة مغلقة. عُد للسنة الحالية أولاً.');
      return;
    }
    if (!isSuperAdmin && tenant.id) {
      notifyToast('error', 'تنفيذ إقفال وتدوير السنة المالية متاح للمدير العام فقط.');
      return;
    }
    if (!openingPreview.isBalanced) {
      notifyToast('error', 'لا يمكن التدوير لأن قيد الافتتاح المرحّل غير متزن.');
      return;
    }
    if (confirmText.trim() !== 'تدوير') {
      notifyToast('error', 'اكتب كلمة «تدوير» للتأكيد قبل تنفيذ الإقفال السنوي.');
      return;
    }
    if (nextStartDate <= closeDate) {
      notifyToast('error', 'تاريخ بداية السنة الجديدة يجب أن يكون بعد تاريخ الإغلاق.');
      return;
    }

    setIsRolling(true);
    try {
      const customerEndingBalances = snapshot.analytical.customers.map((c) => ({
        customerId: c.customerId,
        balance: c.netReceivable,
      }));
      const supplierEndingBalances = snapshot.analytical.suppliers.map((s) => ({
        supplierId: s.supplierId,
        balance: s.netPayable,
      }));
      const openingVoucherNumber = `OPN-${nextStartDate.slice(2, 4)}${nextStartDate.slice(5, 7)}-0001`;
      const totals = {
        netSales: snapshot.closingStatements.trading.netSales,
        cogs: snapshot.closingStatements.trading.cogs,
        grossProfit: snapshot.closingStatements.trading.grossProfit,
        expenses: snapshot.closingStatements.profitAndLoss.totalDebits,
        netProfit: snapshot.closingStatements.profitAndLoss.netProfit,
        totalAssets: snapshot.closingStatements.balanceSheet.assets.totalAssets,
        totalLiabilities: snapshot.closingStatements.balanceSheet.liabilities.totalLiabilities,
        totalEquity: snapshot.closingStatements.balanceSheet.liabilities.equity.totalEquity,
      };

      const res = await fetch('/api/v1/admin/fiscal-rollover', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders(),
        },
        body: JSON.stringify({
          fiscalYearLabel: fyLabel.trim() || defaults.label,
          closedUpToDate: closeDate,
          newYearStartDate: nextStartDate,
          openingVoucherNumber,
          openingLines: openingPreview.lines,
          customerEndingBalances,
          supplierEndingBalances,
          totals,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        notifyToast('error', json.message || 'تعذّر تنفيذ إقفال وتدوير السنة المالية.');
        return;
      }

      // Immediately offer downloadable copy of pre-rollover JSON file
      if (json.snapshot && json.archive?.fileName) {
        const blob = new Blob([JSON.stringify(json.snapshot, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = json.archive.fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      }

      notifyToast('success', json.message || 'تم إقفال السنة المالية وإنشاء القيد الافتتاحي بنجاح.');
      setConfirmText('');
      onRolloverCompleted();
    } catch {
      notifyToast('error', 'فشل الاتصال بالخادم أثناء تدوير السنة المالية.');
    } finally {
      setIsRolling(false);
    }
  };

  // Period Comparison Snapshots
  const snapA = useMemo(() => {
    if (mode !== 'period_compare') return null;
    return computeAccountingSnapshot({
      decimals: dec,
      branches,
      warehouses,
      products,
      customers,
      suppliers,
      salesReps,
      paymentMethods,
      invoices,
      purchases,
      warehouseInvoices,
      expenses,
      shifts,
      accountingVouchers: vouchers,
      chartOfAccounts: tenant.settings.chartOfAccounts,
      branchFilter,
      dateFrom: periodAFrom || undefined,
      dateTo: periodATo || undefined,
      shiftClosingMode: 'closed_only',
      salesRepCommissionSchemes: tenant.settings.salesRepCommissionSchemes,
    });
  }, [
    branchFilter,
    branches,
    customers,
    dec,
    expenses,
    invoices,
    mode,
    paymentMethods,
    periodAFrom,
    periodATo,
    products,
    purchases,
    salesReps,
    shifts,
    suppliers,
    tenant.settings.chartOfAccounts,
    tenant.settings.salesRepCommissionSchemes,
    vouchers,
    warehouseInvoices,
    warehouses,
  ]);

  const snapB = useMemo(() => {
    if (mode !== 'period_compare' || compareArchiveId) return null;
    if (!periodBFrom && !periodBTo) return null;
    return computeAccountingSnapshot({
      decimals: dec,
      branches,
      warehouses,
      products,
      customers,
      suppliers,
      salesReps,
      paymentMethods,
      invoices,
      purchases,
      warehouseInvoices,
      expenses,
      shifts,
      accountingVouchers: vouchers,
      chartOfAccounts: tenant.settings.chartOfAccounts,
      branchFilter,
      dateFrom: periodBFrom || undefined,
      dateTo: periodBTo || undefined,
      shiftClosingMode: 'closed_only',
      salesRepCommissionSchemes: tenant.settings.salesRepCommissionSchemes,
    });
  }, [
    branchFilter,
    branches,
    compareArchiveId,
    customers,
    dec,
    expenses,
    invoices,
    mode,
    paymentMethods,
    periodBFrom,
    periodBTo,
    products,
    purchases,
    salesReps,
    shifts,
    suppliers,
    tenant.settings.chartOfAccounts,
    tenant.settings.salesRepCommissionSchemes,
    vouchers,
    warehouseInvoices,
    warehouses,
  ]);

  const selectedArchive = archives.find((a) => a.id === compareArchiveId) || null;

  if (mode === 'period_compare') {
    const metricsA = snapA
      ? {
          netSales: snapA.closingStatements.trading.netSales,
          cogs: snapA.closingStatements.trading.cogs,
          grossProfit: snapA.closingStatements.trading.grossProfit,
          expenses: snapA.closingStatements.profitAndLoss.totalDebits,
          netProfit: snapA.closingStatements.profitAndLoss.netProfit,
          totalAssets: snapA.closingStatements.balanceSheet.assets.totalAssets,
          totalLiabilities: snapA.closingStatements.balanceSheet.liabilities.totalLiabilities,
          totalEquity: snapA.closingStatements.balanceSheet.liabilities.equity.totalEquity,
        }
      : null;

    const metricsB = selectedArchive
      ? selectedArchive.totals
      : snapB
      ? {
          netSales: snapB.closingStatements.trading.netSales,
          cogs: snapB.closingStatements.trading.cogs,
          grossProfit: snapB.closingStatements.trading.grossProfit,
          expenses: snapB.closingStatements.profitAndLoss.totalDebits,
          netProfit: snapB.closingStatements.profitAndLoss.netProfit,
          totalAssets: snapB.closingStatements.balanceSheet.assets.totalAssets,
          totalLiabilities: snapB.closingStatements.balanceSheet.liabilities.totalLiabilities,
          totalEquity: snapB.closingStatements.balanceSheet.liabilities.equity.totalEquity,
        }
      : null;

    const rows: Array<{ key: keyof NonNullable<typeof metricsA>; label: string; highlight?: boolean }> = [
      { key: 'netSales', label: 'صافي المبيعات' },
      { key: 'cogs', label: 'تكلفة البضاعة المباعة' },
      { key: 'grossProfit', label: 'مجمل الربح التجاري', highlight: true },
      { key: 'expenses', label: 'إجمالي المصروفات التشغيلية' },
      { key: 'netProfit', label: 'صافي الربح / الخسارة', highlight: true },
      { key: 'totalAssets', label: 'إجمالي الأصول' },
      { key: 'totalLiabilities', label: 'إجمالي الخصوم' },
      { key: 'totalEquity', label: 'إجمالي حقوق الملكية' },
    ];

    return (
      <div className="space-y-4 text-xs">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-2">
            <div className="font-bold text-slate-900 dark:text-slate-100">الفترة الحالية (أ)</div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">من تاريخ</label>
                <input
                  type="date"
                  value={periodAFrom}
                  onChange={(e) => setPeriodAFrom(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">إلى تاريخ</label>
                <input
                  type="date"
                  value={periodATo}
                  onChange={(e) => setPeriodATo(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 tabular-nums"
                />
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-slate-900 dark:text-slate-100">فترة المقارنة (ب)</span>
              {archives.length > 0 && (
                <select
                  value={compareArchiveId}
                  onChange={(e) => setCompareArchiveId(e.target.value)}
                  className="rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50/50 dark:bg-indigo-950/30 px-2 py-1 text-[11px] font-semibold"
                >
                  <option value="">مقارنة بتاريخ مخصص</option>
                  {archives.map((a) => (
                    <option key={a.id} value={a.id}>
                      أرشيف السنة: {a.fiscalYearLabel}
                    </option>
                  ))}
                </select>
              )}
            </div>
            {selectedArchive ? (
              <div className="rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50/40 dark:bg-indigo-950/20 px-3 py-2 text-[11px] text-indigo-800 dark:text-indigo-200">
                يتم مقارنة الفترة (أ) مع الأرشيف المقفول للسنة المالية <strong>{selectedArchive.fiscalYearLabel}</strong> (حتى {selectedArchive.closedUpToDate}).
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">من تاريخ</label>
                  <input
                    type="date"
                    value={periodBFrom}
                    onChange={(e) => setPeriodBFrom(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">إلى تاريخ</label>
                  <input
                    type="date"
                    value={periodBTo}
                    onChange={(e) => setPeriodBTo(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 tabular-nums"
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="py-2.5 px-3">البند المالي</th>
                  <th className="py-2.5 px-3">الفترة (أ)</th>
                  <th className="py-2.5 px-3">
                    {selectedArchive ? `أرشيف ${selectedArchive.fiscalYearLabel}` : 'الفترة (ب)'}
                  </th>
                  <th className="py-2.5 px-3">الفرق</th>
                  <th className="py-2.5 px-3">نسبة التغيّر</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((r) => {
                  const a = metricsA ? metricsA[r.key] : 0;
                  const b = metricsB ? metricsB[r.key] : null;
                  const diff = b !== null ? round(a - b) : null;
                  const pct = b !== null && Math.abs(b) > 0.001 ? ((a - b) / Math.abs(b)) * 100 : null;
                  return (
                    <tr
                      key={r.key}
                      className={r.highlight ? 'bg-slate-50/70 dark:bg-slate-800/30 font-bold' : ''}
                    >
                      <td className="py-2.5 px-3 text-slate-900 dark:text-slate-100">{r.label}</td>
                      <td className="py-2.5 px-3 tabular-nums font-semibold">{formatMoney(a)}</td>
                      <td className="py-2.5 px-3 tabular-nums text-slate-600 dark:text-slate-300">
                        {b !== null ? formatMoney(b) : '—'}
                      </td>
                      <td
                        className={`py-2.5 px-3 tabular-nums font-semibold ${
                          diff === null
                            ? 'text-slate-400'
                            : diff > 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : diff < 0
                            ? 'text-rose-600'
                            : 'text-slate-500'
                        }`}
                      >
                        {diff !== null ? (
                          <span className="inline-flex items-center gap-1">
                            {diff > 0 && <TrendingUp className="w-3.5 h-3.5" />}
                            {diff < 0 && <TrendingDown className="w-3.5 h-3.5" />}
                            <span>{formatMoney(diff)}</span>
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-2.5 px-3 tabular-nums text-slate-500">
                        {pct !== null ? `${pct > 0 ? '+' : ''}${pct.toFixed(1)}%` : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!metricsB && (
            <div className="px-4 py-3 text-center text-[11px] text-slate-400 border-t border-slate-100 dark:border-slate-800">
              <ArrowLeftRight className="w-3.5 h-3.5 inline ml-1" />
              اختر نطاق تاريخ الفترة (ب) أو أرشيف سنة مالية سابقة لإظهار المقارنة والفروقات.
            </div>
          )}
        </div>
      </div>
    );
  }

  // =============================================
  // FISCAL YEAR-END CLOSING & ROLLOVER MODE
  // =============================================
  return (
    <div className="space-y-4 text-xs">
      <div className="bg-amber-50/70 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 rounded-xl p-4 flex items-start gap-3">
        <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
        <div className="space-y-1.5 text-amber-900 dark:text-amber-200">
          <div className="font-bold">تنبيه مهم قبل تدوير السنة المالية (تدوير شامل)</div>
          <p className="text-[11px] leading-relaxed">
            سيحفظ النظام <strong>ملف أرشيف مستقل كامل للنظام قبل التدوير</strong> على الخادم (قابل للفتح والتعديل لاحقاً للمدير العام فقط) وينزّل نسخة منه تلقائياً.
            تُحفظ البيانات الأساسية و<strong>أرصدة المخازن والأصناف والمتغيرات</strong> كما هي، وتُرحَّل <strong>أرصدة العملاء والموردين</strong> كأرصدة افتتاحية، وتبقى <strong>خطط التقسيط النشطة وأوامر الشراء المفتوحة وطلبات المتجر قيد التنفيذ والتشغيلات ذات الرصيد والأرقام التسلسلية المتوفرة</strong> مفتوحة، مع أرشفة وتصفير حركات السنة المنتهية وإنشاء <strong>سند قيد افتتاحي متزن آلياً</strong>.
          </p>
          {activeFiscalArchiveId && (
            <div className="mt-1 inline-flex items-center gap-1.5 rounded-lg bg-rose-100 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 px-2.5 py-1 text-[11px] font-bold text-rose-800 dark:text-rose-200">
              أنت داخل ملف سنة مالية مغلقة — عُد للسنة الحالية لتنفيذ تدوير جديد.
            </div>
          )}
        </div>
      </div>

      {/* Parameters Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">اسم السنة المالية المغلقة</label>
            <input
              type="text"
              value={fyLabel}
              onChange={(e) => setFyLabel(e.target.value)}
              placeholder="مثال: 2026"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">إغلاق الفترة حتى تاريخ</label>
            <input
              type="date"
              value={closeDate}
              onChange={(e) => setCloseDate(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">بداية السنة الجديدة</label>
            <input
              type="date"
              value={nextStartDate}
              onChange={(e) => setNextStartDate(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
            />
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 p-3">
            <div className="text-slate-500">إجمالي الأصول المرحلة</div>
            <div className="font-bold text-base tabular-nums mt-0.5">
              {formatMoney(snapshot.closingStatements.balanceSheet.assets.totalAssets)}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 p-3">
            <div className="text-slate-500">إجمالي الخصوم وحقوق الملكية</div>
            <div className="font-bold text-base tabular-nums mt-0.5">
              {formatMoney(snapshot.closingStatements.balanceSheet.liabilities.totalLiabilitiesAndEquity)}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 p-3">
            <div className="text-slate-500">صافي الربح/الخسارة (يُرحّل للأرباح المحتجزة)</div>
            <div
              className={`font-bold text-base tabular-nums mt-0.5 ${
                snapshot.closingStatements.profitAndLoss.netProfit < 0
                  ? 'text-rose-600'
                  : 'text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {formatMoney(snapshot.closingStatements.profitAndLoss.netProfit)}
            </div>
          </div>
          <div
            className={`rounded-lg border p-3 ${
              openingPreview.isBalanced
                ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/30'
                : 'border-rose-300 dark:border-rose-800 bg-rose-50/60 dark:bg-rose-950/30'
            }`}
          >
            <div className="text-slate-600 dark:text-slate-300">حالة القيد الافتتاحي</div>
            <div className="font-bold text-sm mt-0.5 inline-flex items-center gap-1.5">
              {openingPreview.isBalanced ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span className="text-emerald-800 dark:text-emerald-300">متزن 100%</span>
                </>
              ) : (
                <span className="text-rose-700">فرق: {formatMoney(openingPreview.diff)}</span>
              )}
            </div>
          </div>
        </div>

        {/* Preview of Auto-Generated Opening Voucher Lines */}
        <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-3 py-2 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <span className="font-bold text-slate-800 dark:text-slate-100">
              معاينة سند القيد الافتتاحي للسنة الجديدة ({openingPreview.lines.length} حسابات)
            </span>
            <span className="font-mono-tabular text-[11px] text-slate-500">
              OPN-{nextStartDate.slice(2, 4)}{nextStartDate.slice(5, 7)}-0001
            </span>
          </div>
          <div className="overflow-x-auto max-h-64">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50/60 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800 sticky top-0">
                <tr>
                  <th className="py-2 px-3">مدين</th>
                  <th className="py-2 px-3">دائن</th>
                  <th className="py-2 px-3">الحساب</th>
                  <th className="py-2 px-3">البيان</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {openingPreview.lines.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-slate-400">
                      لا توجد أرصدة ميزانية غير صفرية للترحيل حالياً.
                    </td>
                  </tr>
                ) : (
                  openingPreview.lines.map((ln, idx) => (
                    <tr key={`${ln.accountId}_${idx}`}>
                      <td className="py-2 px-3 tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                        {ln.debit > 0 ? formatMoney(ln.debit) : '—'}
                      </td>
                      <td className="py-2 px-3 tabular-nums font-semibold text-rose-700 dark:text-rose-400">
                        {ln.credit > 0 ? formatMoney(ln.credit) : '—'}
                      </td>
                      <td className="py-2 px-3">
                        <span className="font-mono-tabular text-slate-500 ml-1">{ln.accountCode}</span>
                        <span className="font-semibold">{ln.accountName}</span>
                      </td>
                      <td className="py-2 px-3 text-slate-500">{ln.memo}</td>
                    </tr>
                  ))
                )}
              </tbody>
              {openingPreview.lines.length > 0 && (
                <tfoot className="bg-slate-50 dark:bg-slate-950/70 border-t border-slate-200 dark:border-slate-700 font-bold">
                  <tr>
                    <td className="py-2 px-3 tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatMoney(openingPreview.totalDebit)}
                    </td>
                    <td className="py-2 px-3 tabular-nums text-rose-700 dark:text-rose-400">
                      {formatMoney(openingPreview.totalCredit)}
                    </td>
                    <td colSpan={2} className="py-2 px-3 text-slate-600 dark:text-slate-300">
                      إجمالي القيد الافتتاحي المرحّل
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>

        {/* Confirm & Execute */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex-1 max-w-xs">
            <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
              للتأكيد اكتب كلمة: <span className="text-rose-600">تدوير</span>
            </label>
            <input
              type="text"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder="تدوير"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
            />
          </div>
          <button
            type="button"
            disabled={!isSuperAdmin || Boolean(activeFiscalArchiveId) || isRolling || !openingPreview.isBalanced || confirmText.trim() !== 'تدوير'}
            onClick={handleExecuteRollover}
            className="px-4 py-2.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-bold inline-flex items-center justify-center gap-2 disabled:opacity-40"
          >
            <Lock className="w-4 h-4" />
            <span>{isRolling ? 'جارٍ الأرشفة والتدوير...' : 'تنفيذ إقفال وتدوير السنة المالية'}</span>
          </button>
        </div>
      </div>

      {/* Saved Fiscal Year Archives */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 font-bold">
          <Archive className="w-4 h-4 text-teal-700 dark:text-teal-400" />
          <span>أرشيف السنوات المالية المقفولة ({archives.length})</span>
        </div>
        {archives.length === 0 ? (
          <div className="p-6 text-center text-slate-400">
            لا توجد سنوات مالية مؤرشفة بعد.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-3">السنة</th>
                  <th className="py-2.5 px-3">مقفولة حتى</th>
                  <th className="py-2.5 px-3">القيد الافتتاحي</th>
                  <th className="py-2.5 px-3">صافي المبيعات</th>
                  <th className="py-2.5 px-3">صافي الربح</th>
                  <th className="py-2.5 px-3">إجمالي الأصول</th>
                  <th className="py-2.5 px-3">الملف</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {archives.map((arc) => (
                  <tr key={arc.id} className={activeFiscalArchiveId === arc.id ? 'bg-amber-50/60 dark:bg-amber-950/20' : ''}>
                    <td className="py-2.5 px-3 font-bold">
                      <div className="inline-flex items-center gap-1.5">
                        <CalendarCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span>{arc.fiscalYearLabel}</span>
                        {activeFiscalArchiveId === arc.id && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-200 dark:bg-amber-900/70 text-amber-900 dark:text-amber-200 font-bold">
                            مفتوح الآن
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 tabular-nums text-slate-500">{arc.closedUpToDate}</td>
                    <td className="py-2.5 px-3 font-mono-tabular">{arc.openingVoucherNumber}</td>
                    <td className="py-2.5 px-3 tabular-nums">{formatMoney(arc.totals.netSales)}</td>
                    <td className="py-2.5 px-3 tabular-nums font-semibold text-teal-700 dark:text-teal-400">
                      {formatMoney(arc.totals.netProfit)}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums">{formatMoney(arc.totals.totalAssets)}</td>
                    <td className="py-2.5 px-3">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {isSuperAdmin && onOpenArchive && (
                          <button
                            type="button"
                            onClick={() => onOpenArchive(activeFiscalArchiveId === arc.id ? null : arc.id)}
                            className={`px-2.5 py-1 rounded-lg font-semibold inline-flex items-center gap-1 border ${
                              activeFiscalArchiveId === arc.id
                                ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900'
                                : 'bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 dark:hover:bg-amber-950/70 text-amber-900 dark:text-amber-200 border-amber-300 dark:border-amber-700'
                            }`}
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                            <span>{activeFiscalArchiveId === arc.id ? 'العودة للحالية' : 'فتح الملف والعمل عليه'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDownloadArchive(arc)}
                          className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold inline-flex items-center gap-1"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>تحميل الأرشيف</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
