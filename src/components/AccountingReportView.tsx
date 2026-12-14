import React, { useMemo, useState } from 'react';
import { Calendar, Download, FileSpreadsheet, Landmark, Printer, Search } from 'lucide-react';
import { exportCsv, usePos } from '../context/PosContext';
import { computeAccountingSnapshot, UnifiedLedgerEntry } from '../utils/accountingEngine';
import { formatDateTimeEn } from '../utils/formatters';

export const AccountingReportView: React.FC = () => {
  const {
    currentTenant,
    branches,
    currentBranch,
    isSuperAdmin,
    can,
    canAccessRecord,
    invoices,
    purchases,
    expenses,
    warehouseInvoices,
    accountingVouchers,
    paymentMethods,
    suppliers,
    products,
    shifts,
    formatMoney,
    setActiveTab,
  } = usePos();

  const [branchFilter, setBranchFilter] = useState(!isSuperAdmin ? currentBranch.id : 'all');
  const effectiveBranchFilter = isSuperAdmin ? branchFilter : currentBranch.id;
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | UnifiedLedgerEntry['sourceModule']>('all');
  const [channelFilter, setChannelFilter] = useState<'all' | UnifiedLedgerEntry['channel']>('all');
  const [search, setSearch] = useState('');

  const scopedInvoices = useMemo(
    () => invoices.filter((i) => canAccessRecord(i)),
    [canAccessRecord, invoices]
  );
  const scopedPurchases = useMemo(
    () => purchases.filter((p) => canAccessRecord({ userId: p.userId, branchId: p.branchId })),
    [canAccessRecord, purchases]
  );
  const scopedExpenses = useMemo(
    () => expenses.filter((e) => canAccessRecord(e)),
    [canAccessRecord, expenses]
  );
  const scopedWarehouse = useMemo(
    () => warehouseInvoices.filter((w) => canAccessRecord({ userId: w.userId, branchId: w.branchId })),
    [canAccessRecord, warehouseInvoices]
  );
  const scopedVouchers = useMemo(
    () => accountingVouchers.filter((v) => canAccessRecord({ userId: v.userId, branchId: v.branchId })),
    [accountingVouchers, canAccessRecord]
  );
  const scopedShifts = useMemo(
    () => shifts.filter((s) => canAccessRecord({ userId: s.userId, branchId: s.branchId })),
    [canAccessRecord, shifts]
  );

  const snapshot = useMemo(
    () =>
      computeAccountingSnapshot({
        branchFilter: effectiveBranchFilter,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        invoices: scopedInvoices,
        purchases: scopedPurchases,
        expenses: scopedExpenses,
        warehouseInvoices: scopedWarehouse,
        accountingVouchers: scopedVouchers,
        paymentMethods,
        suppliers,
        products,
        shifts: scopedShifts,
        decimals: currentTenant.settings.decimals,
      }),
    [
      currentTenant.settings.decimals,
      dateFrom,
      dateTo,
      effectiveBranchFilter,
      paymentMethods,
      products,
      scopedExpenses,
      scopedInvoices,
      scopedPurchases,
      scopedShifts,
      scopedVouchers,
      scopedWarehouse,
      suppliers,
    ]
  );

  const filteredLedger = useMemo(() => {
    const q = search.trim().toLowerCase();
    return snapshot.ledger.filter((entry) => {
      if (sourceFilter !== 'all' && entry.sourceModule !== sourceFilter) return false;
      if (channelFilter !== 'all' && entry.channel !== channelFilter) return false;
      if (!q) return true;
      return (
        entry.referenceNo.toLowerCase().includes(q) ||
        entry.sourceLabel.toLowerCase().includes(q) ||
        entry.description.toLowerCase().includes(q) ||
        entry.fromAccount.toLowerCase().includes(q) ||
        entry.toAccount.toLowerCase().includes(q) ||
        entry.userName.toLowerCase().includes(q)
      );
    });
  }, [channelFilter, search, snapshot.ledger, sourceFilter]);

  if (!can('accounting.view')) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs text-slate-500">
        ليس لديك صلاحية عرض التقارير المحاسبية.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Print Header */}
      <div className="hidden print:block border-b border-slate-300 pb-3 mb-4 text-xs">
        <div className="text-lg font-bold">{currentTenant.name} — التقرير المحاسبي الموحد ودفتر اليومية</div>
        <div className="text-slate-600 mt-1">
          تاريخ الطباعة: {formatDateTimeEn(new Date())} · الفرع:{' '}
          {effectiveBranchFilter === 'all' ? 'جميع الفروع' : branches.find((b) => b.id === effectiveBranchFilter)?.name}
          {(dateFrom || dateTo) && ` · الفترة: ${dateFrom || 'البداية'} إلى ${dateTo || 'الآن'}`}
        </div>
      </div>

      {/* Header & Quick Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Landmark className="w-6 h-6 text-teal-700 dark:text-teal-400" />
            <span>التقرير المحاسبي الموحد لغير المحاسبين</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            ملخص الأرصدة النقدية والبنكية، قائمة الأرباح والخسائر المبسطة، ودفتر اليومية الموحد لكل حركات النظام
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg text-xs">
          <button
            type="button"
            onClick={() => setActiveTab('reports')}
            className="px-3 py-1.5 rounded-md font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900"
          >
            المالية والمخزنية
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('sales_report')}
            className="px-3 py-1.5 rounded-md font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900"
          >
            مبيعات المنتجات
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('inventory_report')}
            className="px-3 py-1.5 rounded-md font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900"
          >
            تنبيهات النفاد
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('warehouse_report')}
            className="px-3 py-1.5 rounded-md font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900"
          >
            تقارير المخازن
          </button>
          <button type="button" className="px-3 py-1.5 rounded-md font-semibold bg-white dark:bg-slate-900 shadow-sm">
            المحاسبي الموحد
          </button>
        </div>
      </div>

      {/* Filters & Export */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2 text-xs no-print">
        <div className="relative lg:col-span-2">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث برقم المرجع أو البيان أو الحساب..."
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-8 pl-3 py-1.5"
          />
        </div>
        {isSuperAdmin && (
          <select
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
          >
            <option value="all">جميع الفروع</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
        )}
        <select
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value as typeof sourceFilter)}
          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
        >
          <option value="all">كل أقسام النظام</option>
          <option value="pos">نقاط البيع POS</option>
          <option value="purchases">المشتريات والمرتجعات</option>
          <option value="expenses">مصروفات الورديات</option>
          <option value="warehouse">حركات المخازن</option>
          <option value="accounting">السندات المحاسبية</option>
        </select>
        <select
          value={channelFilter}
          onChange={(e) => setChannelFilter(e.target.value as typeof channelFilter)}
          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
        >
          <option value="all">كل القنوات</option>
          <option value="cash">نقدي (الصندوق)</option>
          <option value="bank">بنكي / شبكة</option>
          <option value="credit">آجل / ذمم</option>
          <option value="inventory">أثر مخزني / تكلفة</option>
        </select>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => window.print()}
            className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>طباعة</span>
          </button>
          <button
            type="button"
            onClick={() =>
              exportCsv(
                `accounting-ledger-${currentTenant.slug}.csv`,
                ['التاريخ', 'القسم', 'المرجع', 'البيان', 'من حساب', 'إلى حساب', 'القناة', 'وارد', 'صادر', 'الأثر على الربح', 'المستخدم'],
                filteredLedger.map((r) => [
                  formatDateTimeEn(r.createdAt),
                  r.sourceLabel,
                  r.referenceNo,
                  r.description,
                  r.fromAccount,
                  r.toAccount,
                  r.channelLabel,
                  r.inflow,
                  r.outflow,
                  r.pnlImpact,
                  r.userName,
                ])
              )
            }
            className="flex-1 px-2.5 py-1.5 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 inline-flex items-center justify-center gap-1"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
        </div>

        {/* Date Range Row */}
        <div className="sm:col-span-2 lg:col-span-6 flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <Calendar className="w-3.5 h-3.5 text-slate-400" />
          <span className="text-slate-500">من:</span>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1 tabular-nums"
          />
          <span className="text-slate-500">إلى:</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1 tabular-nums"
          />
          {(dateFrom || dateTo) && (
            <button
              type="button"
              onClick={() => {
                setDateFrom('');
                setDateTo('');
              }}
              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              مسح الفترة
            </button>
          )}
          <span className="mr-auto text-slate-500">
            إجمالي الحركات المعروضة: <strong className="tabular-nums text-slate-900 dark:text-slate-100">{filteredLedger.length}</strong>
          </span>
        </div>
      </div>

      {/* Balance Sheet & Income Statement Simplified Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Financial Position (أموالك وممتلكاتك والتزاماتك) */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs">
          <h3 className="font-bold text-sm flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-teal-700 dark:text-teal-400" />
            <span>المركز المالي المبسط (ما لك وما عليك)</span>
          </h3>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            <div className="py-2 flex justify-between">
              <span>رصيد الصندوق النقدي الحالي</span>
              <strong className="tabular-nums text-emerald-700 dark:text-emerald-400">{formatMoney(snapshot.cashBalance)}</strong>
            </div>
            <div className="py-2 flex justify-between">
              <span>رصيد الحساب البنكي والشبكة</span>
              <strong className="tabular-nums text-sky-700 dark:text-sky-400">{formatMoney(snapshot.bankBalance)}</strong>
            </div>
            <div className="py-2 flex justify-between">
              <span>مستحقاتنا عند العملاء (مبيعات آجلة - سندات قبض)</span>
              <strong className="tabular-nums text-amber-600">{formatMoney(snapshot.customerReceivables)}</strong>
            </div>
            <div className="py-2 flex justify-between">
              <span>تقييم المخزون الحالي بسعر التكلفة</span>
              <strong className="tabular-nums">{formatMoney(snapshot.inventoryCostValue)}</strong>
            </div>
            <div className="py-2 flex justify-between font-bold bg-slate-50 dark:bg-slate-950/60 px-2 rounded">
              <span>إجمالي الأصول المتاحة</span>
              <span className="tabular-nums">{formatMoney(snapshot.totalAssetsEstimate)}</span>
            </div>
            <div className="py-2 flex justify-between">
              <span>(-) مستحقات الموردين المتبقية (بعد سندات الصرف)</span>
              <strong className="tabular-nums text-rose-600">-{formatMoney(snapshot.supplierPayables)}</strong>
            </div>
            <div className="py-2 flex justify-between font-bold bg-teal-50 dark:bg-teal-950/30 px-2 rounded text-teal-800 dark:text-teal-300">
              <span>صافي رأس المال والحقوق الحالية</span>
              <span className="tabular-nums">{formatMoney(snapshot.netEquityEstimate)}</span>
            </div>
          </div>
        </div>

        {/* Income Statement (ملخص الأرباح والخسائر) */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs">
          <h3 className="font-bold text-sm">قائمة الدخل والأرباح والخسائر المبسطة</h3>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            <div className="py-2 flex justify-between">
              <span>إجمالي فواتير المبيعات (صافي بعد الخصم)</span>
              <strong className="tabular-nums">{formatMoney(snapshot.grossSales)}</strong>
            </div>
            <div className="py-2 flex justify-between text-slate-500">
              <span>(إجمالي الخصومات الممنوحة للعملاء)</span>
              <span className="tabular-nums text-amber-600">-{formatMoney(snapshot.salesDiscounts)}</span>
            </div>
            <div className="py-2 flex justify-between">
              <span>(-) مرتجعات المبيعات</span>
              <strong className="tabular-nums text-rose-600">-{formatMoney(snapshot.salesReturns)}</strong>
            </div>
            <div className="py-2 flex justify-between font-semibold">
              <span>صافي المبيعات</span>
              <span className="tabular-nums">{formatMoney(snapshot.netSales)}</span>
            </div>
            <div className="py-2 flex justify-between">
              <span>(-) تكلفة البضاعة المباعة</span>
              <strong className="tabular-nums text-slate-700 dark:text-slate-300">-{formatMoney(snapshot.cogs)}</strong>
            </div>
            <div className="py-2 flex justify-between font-semibold">
              <span>مجمل الربح التجاري</span>
              <span className="tabular-nums text-teal-700 dark:text-teal-400">{formatMoney(snapshot.grossProfit)}</span>
            </div>
            <div className="py-2 flex justify-between">
              <span>(+) إيرادات إضافية (سندات قبض)</span>
              <strong className="tabular-nums text-emerald-700 dark:text-emerald-400">+{formatMoney(snapshot.otherRevenueReceipts)}</strong>
            </div>
            <div className="py-2 flex justify-between">
              <span>(-) مصروفات الورديات + سندات الصرف التشغيلية</span>
              <strong className="tabular-nums text-rose-600">
                -{formatMoney(snapshot.shiftExpensesOut + snapshot.paymentOperatingExpenses)}
              </strong>
            </div>
            <div className="py-2 flex justify-between">
              <span>(-) خسائر التوالف المخزنية (+/- تسويات الجرد)</span>
              <strong className="tabular-nums text-rose-600">
                {formatMoney(snapshot.warehouseAdjustmentNet - snapshot.warehouseWasteLoss)}
              </strong>
            </div>
            <div className="py-2 flex justify-between font-bold bg-emerald-50 dark:bg-emerald-950/30 px-2 rounded text-emerald-800 dark:text-emerald-300">
              <span>صافي الربح النهائي الفعلي</span>
              <span className="tabular-nums">{formatMoney(snapshot.netProfit)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Unified Chronological Ledger Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <span className="font-bold text-sm">دفتر اليومية الموحد (ربط فعلي شامل لجميع عمليات التطبيق)</span>
          <span className="text-xs text-slate-500 tabular-nums">{filteredLedger.length} قيد وحركة</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2.5 px-3">التاريخ</th>
                <th className="py-2.5 px-3">القسم / العملية</th>
                <th className="py-2.5 px-3">المرجع</th>
                <th className="py-2.5 px-3">الفرع</th>
                <th className="py-2.5 px-3">البيان</th>
                <th className="py-2.5 px-3">من حساب</th>
                <th className="py-2.5 px-3">إلى حساب</th>
                <th className="py-2.5 px-3">القناة</th>
                <th className="py-2.5 px-3">وارد (+)</th>
                <th className="py-2.5 px-3">صادر (-)</th>
                <th className="py-2.5 px-3">الأثر على الربح</th>
                <th className="py-2.5 px-3">المستخدم</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredLedger.length === 0 ? (
                <tr>
                  <td colSpan={12} className="py-8 text-center text-slate-400">
                    لا توجد حركات محاسبية مطابقة لمعايير التصفية.
                  </td>
                </tr>
              ) : (
                filteredLedger.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    <td className="py-2 px-3 tabular-nums text-slate-500 whitespace-nowrap">
                      {formatDateTimeEn(r.createdAt)}
                    </td>
                    <td className="py-2 px-3 font-semibold whitespace-nowrap">{r.sourceLabel}</td>
                    <td className="py-2 px-3 font-mono-tabular whitespace-nowrap">{r.referenceNo}</td>
                    <td className="py-2 px-3 whitespace-nowrap">
                      {branches.find((b) => b.id === r.branchId)?.name || r.branchId}
                    </td>
                    <td className="py-2 px-3">{r.description}</td>
                    <td className="py-2 px-3 text-slate-600 dark:text-slate-300">{r.fromAccount}</td>
                    <td className="py-2 px-3 text-slate-600 dark:text-slate-300">{r.toAccount}</td>
                    <td className="py-2 px-3 whitespace-nowrap">{r.channelLabel}</td>
                    <td className="py-2 px-3 tabular-nums font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                      {r.inflow > 0 ? formatMoney(r.inflow) : '—'}
                    </td>
                    <td className="py-2 px-3 tabular-nums font-bold text-rose-600 whitespace-nowrap">
                      {r.outflow > 0 ? formatMoney(r.outflow) : '—'}
                    </td>
                    <td
                      className={`py-2 px-3 tabular-nums font-semibold whitespace-nowrap ${
                        r.pnlImpact > 0
                          ? 'text-teal-700 dark:text-teal-400'
                          : r.pnlImpact < 0
                          ? 'text-rose-600'
                          : 'text-slate-400'
                      }`}
                    >
                      {r.pnlImpact !== 0 ? formatMoney(r.pnlImpact) : '—'}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap">{r.userName}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
