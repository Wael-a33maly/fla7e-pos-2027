import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  BookOpen,
  Calendar,
  CheckCircle2,
  Download,
  Landmark,
  Lock,
  Printer,
  Search,
  TrendingUp,
  Unlock,
  Wallet,
} from 'lucide-react';
import { exportCsv, usePos } from '../context/PosContext';
import { computeAccountingSnapshot, ShiftClosingMode, UnifiedLedgerEntry } from '../utils/accountingEngine';
import { formatDateTimeEn } from '../utils/formatters';
import { CompanyDocumentHeader } from './CompanyDocumentHeader';
import { printDocument } from '../utils/print';

function toLocalDateStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const CHANNEL_BADGE_CLASS: Record<UnifiedLedgerEntry['channel'], string> = {
  cash: 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800',
  bank: 'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800',
  credit: 'bg-indigo-50 text-indigo-800 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800',
  inventory: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800',
};

const SOURCE_MODULES: { id: UnifiedLedgerEntry['sourceModule']; label: string }[] = [
  { id: 'pos', label: 'نقاط البيع POS' },
  { id: 'purchases', label: 'المشتريات والمرتجعات' },
  { id: 'expenses', label: 'مصروفات الورديات' },
  { id: 'warehouse', label: 'حركات المخازن' },
  { id: 'accounting', label: 'السندات المحاسبية' },
];

export const AccountingReportView: React.FC = () => {
  const {
    currentTenant,
    branches,
    warehouses,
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
    customers,
    products,
    shifts,
    formatMoney,
    navigateTo,
  } = usePos();

  const [branchFilter, setBranchFilter] = useState(!isSuperAdmin ? currentBranch.id : 'all');
  const effectiveBranchFilter = isSuperAdmin ? branchFilter : currentBranch.id;
  const [shiftClosingMode, setShiftClosingMode] = useState<ShiftClosingMode>('closed_only');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | UnifiedLedgerEntry['sourceModule']>('all');
  const [channelFilter, setChannelFilter] = useState<'all' | UnifiedLedgerEntry['channel']>('all');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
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
        shiftClosingMode,
        chartOfAccounts: currentTenant.settings.chartOfAccounts,
        branches,
        warehouses,
        customers,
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
      branches,
      currentTenant.settings.chartOfAccounts,
      currentTenant.settings.decimals,
      customers,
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
      shiftClosingMode,
      suppliers,
      warehouses,
    ]
  );

  const filteredLedger = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = snapshot.ledger.filter((entry) => {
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
    return [...list].sort((a, b) => {
      const diff = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      return sortDir === 'asc' ? diff : -diff;
    });
  }, [channelFilter, search, snapshot.ledger, sortDir, sourceFilter]);

  const dailySummary = useMemo(() => {
    const dec = currentTenant.settings.decimals;
    let totalInflow = 0;
    let totalOutflow = 0;
    let cashInflow = 0;
    let bankInflow = 0;
    let cashOutflow = 0;
    let bankOutflow = 0;
    let totalPnlImpact = 0;
    let postedCount = 0;
    let pendingCount = 0;
    let pendingTotal = 0;

    const byModule: Record<
      UnifiedLedgerEntry['sourceModule'],
      { count: number; inflow: number; outflow: number; pnlImpact: number }
    > = {
      pos: { count: 0, inflow: 0, outflow: 0, pnlImpact: 0 },
      purchases: { count: 0, inflow: 0, outflow: 0, pnlImpact: 0 },
      expenses: { count: 0, inflow: 0, outflow: 0, pnlImpact: 0 },
      warehouse: { count: 0, inflow: 0, outflow: 0, pnlImpact: 0 },
      accounting: { count: 0, inflow: 0, outflow: 0, pnlImpact: 0 },
    };

    for (const r of filteredLedger) {
      const modStats = byModule[r.sourceModule];
      modStats.count += 1;

      if (!r.isPostedInLedger) {
        pendingCount += 1;
        pendingTotal += r.pendingAmount || 0;
        continue;
      }

      postedCount += 1;
      totalInflow += r.inflow;
      totalOutflow += r.outflow;
      totalPnlImpact += r.pnlImpact;

      if (r.channel === 'cash') {
        cashInflow += r.inflow;
        cashOutflow += r.outflow;
      } else if (r.channel === 'bank') {
        bankInflow += r.inflow;
        bankOutflow += r.outflow;
      }

      modStats.inflow += r.inflow;
      modStats.outflow += r.outflow;
      modStats.pnlImpact += r.pnlImpact;
    }

    const round = (n: number) => Number(n.toFixed(dec));
    return {
      totalCount: filteredLedger.length,
      postedCount,
      pendingCount,
      pendingTotal: round(pendingTotal),
      totalInflow: round(totalInflow),
      totalOutflow: round(totalOutflow),
      netFlow: round(totalInflow - totalOutflow),
      cashInflow: round(cashInflow),
      bankInflow: round(bankInflow),
      cashOutflow: round(cashOutflow),
      bankOutflow: round(bankOutflow),
      totalPnlImpact: round(totalPnlImpact),
      byModule,
    };
  }, [currentTenant.settings.decimals, filteredLedger]);

  const applyQuickDate = (preset: 'today' | 'yesterday' | 'week' | 'month' | 'all') => {
    const now = new Date();
    if (preset === 'all') {
      setDateFrom('');
      setDateTo('');
      return;
    }
    if (preset === 'today') {
      const s = toLocalDateStr(now);
      setDateFrom(s);
      setDateTo(s);
      return;
    }
    if (preset === 'yesterday') {
      const y = new Date(now);
      y.setDate(y.getDate() - 1);
      const s = toLocalDateStr(y);
      setDateFrom(s);
      setDateTo(s);
      return;
    }
    if (preset === 'week') {
      const w = new Date(now);
      w.setDate(w.getDate() - 6);
      setDateFrom(toLocalDateStr(w));
      setDateTo(toLocalDateStr(now));
      return;
    }
    const mStart = new Date(now.getFullYear(), now.getMonth(), 1);
    setDateFrom(toLocalDateStr(mStart));
    setDateTo(toLocalDateStr(now));
  };

  if (!can('accounting.view')) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs text-slate-500">
        ليس لديك صلاحية عرض التقرير المحاسبي ودفتر اليومية الموحد.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Print Header */}
      <div className="hidden print:block border-b border-slate-300 pb-3 mb-4 text-xs">
        <CompanyDocumentHeader
          tenant={currentTenant}
          compact
          branchLine={
            effectiveBranchFilter === 'all'
              ? 'جميع الفروع'
              : branches.find((b) => b.id === effectiveBranchFilter)?.name
          }
          subtitle={`التقرير المحاسبي الموحد ودفتر اليومية — ${(dateFrom || dateTo) ? `الفترة: ${dateFrom || 'البداية'} إلى ${dateTo || 'الآن'}` : 'كل الفترات'}`}
        />
      </div>

      {/* Header (Standalone Accounting Sub-Page) */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Landmark className="w-6 h-6 text-teal-700 dark:text-teal-400" />
            <span>التقرير المحاسبي الموحد ودفتر اليومية</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            متابعة عملية وواضحة لكل التدفقات المالية اليومية (الوارد والصادر والأثر الفعلي) من كافة أقسام التطبيق لغير المحاسبين
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => navigateTo('accounting', 'ledger')}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
          >
            <BookOpen className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
            <span>دفتر الأستاذ العام</span>
          </button>
          <button
            type="button"
            onClick={() => navigateTo('accounting', 'overview')}
            className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-700 text-white font-semibold hover:bg-slate-800 inline-flex items-center gap-1.5"
          >
            <Landmark className="w-3.5 h-3.5" />
            <span>لوحة الخزينة والربط</span>
          </button>
        </div>
      </div>

      {/* Daily Filters, Quick Periods & Export */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-3 text-xs no-print">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2">
          <div className="relative lg:col-span-2">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث برقم المرجع أو البيان أو الحساب أو الموظف..."
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-8 pl-3 py-1.5"
            />
          </div>
          {isSuperAdmin && (
            <select
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 font-semibold"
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
            {SOURCE_MODULES.map((m) => (
              <option key={m.id} value={m.id}>{m.label}</option>
            ))}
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
              onClick={() => printDocument()}
              className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>طباعة</span>
            </button>
            <button
              type="button"
              onClick={() =>
                exportCsv(
                  `unified-daily-journal-${currentTenant.slug}.csv`,
                  ['التاريخ', 'القسم', 'المرجع', 'الفرع', 'البيان', 'من حساب', 'إلى حساب', 'القناة', 'الحالة', 'وارد', 'صادر', 'الأثر على الربح', 'المستخدم'],
                  [
                    ...filteredLedger.map((r) => [
                      formatDateTimeEn(r.createdAt),
                      r.sourceLabel,
                      r.referenceNo,
                      branches.find((b) => b.id === r.branchId)?.name || r.branchId,
                      r.description,
                      r.fromAccount,
                      r.toAccount,
                      r.channelLabel,
                      r.isPostedInLedger ? 'مقيد ومعتمد' : `معلق (${r.pendingAmount || 0})`,
                      r.isPostedInLedger ? r.inflow : 0,
                      r.isPostedInLedger ? r.outflow : 0,
                      r.pnlImpact,
                      r.userName,
                    ]),
                    [
                      'الإجماليات المعتمدة',
                      '',
                      '',
                      '',
                      `عدد الحركات: ${dailySummary.totalCount} (${dailySummary.postedCount} معتمد / ${dailySummary.pendingCount} معلق)`,
                      '',
                      '',
                      '',
                      '',
                      dailySummary.totalInflow,
                      dailySummary.totalOutflow,
                      dailySummary.totalPnlImpact,
                      '',
                    ],
                  ]
                )
              }
              className="flex-1 px-2.5 py-1.5 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 inline-flex items-center justify-center gap-1"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>
          </div>
        </div>

        {/* Date Range, Quick Presets & Shift Closing Policy Row */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <div className="inline-flex flex-wrap rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 gap-0.5">
              {[
                { id: 'today', label: 'اليوم' },
                { id: 'yesterday', label: 'أمس' },
                { id: 'week', label: 'آخر 7 أيام' },
                { id: 'month', label: 'هذا الشهر' },
                { id: 'all', label: 'الكل' },
              ].map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyQuickDate(p.id as 'today' | 'yesterday' | 'week' | 'month' | 'all')}
                  className="px-2 py-1 rounded-md text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-900"
                >
                  {p.label}
                </button>
              ))}
            </div>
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
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5">
              <button
                type="button"
                onClick={() => setShiftClosingMode('closed_only')}
                className={`px-2.5 py-1 rounded-md font-semibold inline-flex items-center gap-1 ${
                  shiftClosingMode === 'closed_only' ? 'bg-teal-700 text-white' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Lock className="w-3 h-3" />
                <span>الورديات المغلقة فقط</span>
              </button>
              <button
                type="button"
                onClick={() => setShiftClosingMode('include_open')}
                className={`px-2.5 py-1 rounded-md font-semibold inline-flex items-center gap-1 ${
                  shiftClosingMode === 'include_open' ? 'bg-amber-600 text-white' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Unlock className="w-3 h-3" />
                <span>معاينة المفتوحة</span>
              </button>
            </div>

            <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5">
              <button
                type="button"
                onClick={() => setSortDir('desc')}
                className={`px-2 py-1 rounded-md font-semibold ${
                  sortDir === 'desc' ? 'bg-white dark:bg-slate-900 shadow-xs text-teal-700 dark:text-teal-400' : 'text-slate-500'
                }`}
              >
                الأحدث
              </button>
              <button
                type="button"
                onClick={() => setSortDir('asc')}
                className={`px-2 py-1 rounded-md font-semibold ${
                  sortDir === 'asc' ? 'bg-white dark:bg-slate-900 shadow-xs text-teal-700 dark:text-teal-400' : 'text-slate-500'
                }`}
              >
                الأقدم
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Operational KPI Cards for Unified Daily Journal */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-slate-500">
            <span>إجمالي الوارد المعتمد (+)</span>
            <ArrowDownLeft className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-400 mt-1">
            {formatMoney(dailySummary.totalInflow)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 flex flex-wrap gap-x-2">
            <span>نقدي: <strong className="tabular-nums">{formatMoney(dailySummary.cashInflow)}</strong></span>
            <span>بنكي: <strong className="tabular-nums">{formatMoney(dailySummary.bankInflow)}</strong></span>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-slate-500">
            <span>إجمالي الصادر المعتمد (-)</span>
            <ArrowUpRight className="w-4 h-4 text-rose-600" />
          </div>
          <div className="text-lg font-bold tabular-nums text-rose-600 mt-1">
            {formatMoney(dailySummary.totalOutflow)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 flex flex-wrap gap-x-2">
            <span>نقدي: <strong className="tabular-nums">{formatMoney(dailySummary.cashOutflow)}</strong></span>
            <span>بنكي: <strong className="tabular-nums">{formatMoney(dailySummary.bankOutflow)}</strong></span>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-slate-500">
            <span>صافي التدفق النقدي للفترة</span>
            <Wallet className="w-4 h-4 text-teal-700 dark:text-teal-400" />
          </div>
          <div
            className={`text-lg font-bold tabular-nums mt-1 ${
              dailySummary.netFlow >= 0 ? 'text-teal-700 dark:text-teal-300' : 'text-rose-600'
            }`}
          >
            {formatMoney(dailySummary.netFlow)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
            {dailySummary.postedCount} حركة معتمدة من أصل {dailySummary.totalCount}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-slate-500">
            <span>صافي الأثر على الربح التشغيلي</span>
            <TrendingUp className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
          </div>
          <div
            className={`text-lg font-bold tabular-nums mt-1 ${
              dailySummary.totalPnlImpact >= 0 ? 'text-indigo-700 dark:text-indigo-400' : 'text-rose-600'
            }`}
          >
            {formatMoney(dailySummary.totalPnlImpact)}
          </div>
          <div className="text-[11px] mt-1">
            {snapshot.pendingOpenShifts.count > 0 && shiftClosingMode === 'closed_only' ? (
              <span className="text-amber-700 dark:text-amber-400 font-semibold tabular-nums">
                {snapshot.pendingOpenShifts.count} وردية مفتوحة ({formatMoney(snapshot.pendingOpenShifts.totalSalesNet)}) معلقة
              </span>
            ) : (
              <span className="text-emerald-700 dark:text-emerald-400 font-semibold inline-flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" />
                <span>اتزان الميزان: {snapshot.trialBalance.isBalanced ? 'متزن 100%' : 'تحقق'}</span>
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Interactive Breakdown by Source Module */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 text-xs no-print">
        {SOURCE_MODULES.map((mod) => {
          const stats = dailySummary.byModule[mod.id];
          const isActive = sourceFilter === mod.id;
          return (
            <button
              key={mod.id}
              type="button"
              onClick={() => setSourceFilter(isActive ? 'all' : mod.id)}
              className={`text-right rounded-xl border p-3 transition-colors ${
                isActive
                  ? 'border-teal-600 bg-teal-50/70 dark:bg-teal-950/30 ring-1 ring-teal-500/30'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="font-bold text-slate-800 dark:text-slate-100 truncate">{mod.label}</span>
                <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[11px] font-bold tabular-nums text-slate-600 dark:text-slate-300">
                  {stats.count}
                </span>
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[11px] tabular-nums">
                <span className="text-emerald-700 dark:text-emerald-400">+{formatMoney(stats.inflow)}</span>
                <span className="text-rose-600">-{formatMoney(stats.outflow)}</span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Pending Shifts Notice Banner (when applicable) */}
      {snapshot.pendingOpenShifts.count > 0 && shiftClosingMode === 'closed_only' && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs px-3.5 py-2.5 rounded-xl bg-amber-50 text-amber-900 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800">
          <div className="flex items-center gap-2 font-semibold">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>
              توجد {snapshot.pendingOpenShifts.count} وردية مفتوحة حالياً بإجمالي مبيعات ({formatMoney(snapshot.pendingOpenShifts.totalSalesNet)}) لم تُغلق بعد — لا تدخل ضمن الوارد المعتمد حتى إغلاق الوردية.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShiftClosingMode('include_open')}
            className="px-2.5 py-1 rounded-lg bg-amber-600 text-white font-semibold hover:bg-amber-700 no-print"
          >
            معاينة أثرها مؤقتاً
          </button>
        </div>
      )}

      {/* Unified Chronological Daily Journal Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="font-bold text-sm">دفتر اليومية الموحد (الحركات المالية اليومية الفعلية)</span>
            <p className="text-[11px] text-slate-500 mt-0.5">
              يعرض كل معاملة بوضوح: من أين خرجت الأموال وإلى أين دخلت، مع فصل النقدي والبنكي والآجل والمخزني
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            {(sourceFilter !== 'all' || channelFilter !== 'all' || search.trim() || dateFrom || dateTo) && (
              <button
                type="button"
                onClick={() => {
                  setSourceFilter('all');
                  setChannelFilter('all');
                  setSearch('');
                  setDateFrom('');
                  setDateTo('');
                }}
                className="text-rose-600 font-semibold hover:underline no-print"
              >
                مسح كل الفلاتر
              </button>
            )}
            <span className="text-slate-500 tabular-nums">{filteredLedger.length} قيد وحركة</span>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2.5 px-3">#</th>
                <th className="py-2.5 px-3">التاريخ والوقت</th>
                <th className="py-2.5 px-3">القسم / العملية</th>
                <th className="py-2.5 px-3">المرجع</th>
                <th className="py-2.5 px-3">الفرع</th>
                <th className="py-2.5 px-3">البيان التفصيلي</th>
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
                  <td colSpan={13} className="py-8 text-center text-slate-400">
                    لا توجد حركات مالية مطابقة لمعايير التصفية.
                  </td>
                </tr>
              ) : (
                filteredLedger.map((r, idx) => (
                  <tr
                    key={r.id}
                    className={`hover:bg-slate-50/70 dark:hover:bg-slate-800/30 ${
                      !r.isPostedInLedger ? 'bg-amber-50/40 dark:bg-amber-950/10' : ''
                    }`}
                  >
                    <td className="py-2 px-3 tabular-nums text-slate-400">{idx + 1}</td>
                    <td className="py-2 px-3 tabular-nums text-slate-500 whitespace-nowrap">
                      {formatDateTimeEn(r.createdAt)}
                    </td>
                    <td className="py-2 px-3 font-semibold whitespace-nowrap">
                      <div>{r.sourceLabel}</div>
                      {r.isShiftTotal && !r.isPostedInLedger ? (
                        <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 text-[11px]">
                          معلق ({formatMoney(r.pendingAmount || 0)})
                        </span>
                      ) : r.isShiftTotal ? (
                        <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 text-[11px]">
                          وردية مقفولة
                        </span>
                      ) : null}
                    </td>
                    <td className="py-2 px-3 font-mono-tabular whitespace-nowrap">{r.referenceNo}</td>
                    <td className="py-2 px-3 whitespace-nowrap">
                      {branches.find((b) => b.id === r.branchId)?.name || r.branchId}
                    </td>
                    <td className="py-2 px-3">{r.description}</td>
                    <td className="py-2 px-3 text-slate-600 dark:text-slate-300">{r.fromAccount}</td>
                    <td className="py-2 px-3 text-slate-600 dark:text-slate-300">{r.toAccount}</td>
                    <td className="py-2 px-3 whitespace-nowrap">
                      <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${CHANNEL_BADGE_CLASS[r.channel]}`}>
                        {r.channelLabel}
                      </span>
                    </td>
                    <td className="py-2 px-3 tabular-nums font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                      {!r.isPostedInLedger ? '0 (معلق)' : r.inflow > 0 ? formatMoney(r.inflow) : '—'}
                    </td>
                    <td className="py-2 px-3 tabular-nums font-bold text-rose-600 whitespace-nowrap">
                      {!r.isPostedInLedger ? '—' : r.outflow > 0 ? formatMoney(r.outflow) : '—'}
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
                    <td className="py-2 px-3 whitespace-nowrap text-slate-500">{r.userName}</td>
                  </tr>
                ))
              )}
            </tbody>
            {filteredLedger.length > 0 && (
              <tfoot className="bg-slate-50 dark:bg-slate-950/80 border-t-2 border-slate-200 dark:border-slate-700 font-bold">
                <tr>
                  <td colSpan={9} className="py-2.5 px-3 text-slate-700 dark:text-slate-200">
                    الإجماليات المعتمدة للفترة ({dailySummary.postedCount} حركة معتمدة
                    {dailySummary.pendingCount > 0 ? ` + ${dailySummary.pendingCount} معلقة` : ''})
                  </td>
                  <td className="py-2.5 px-3 tabular-nums text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                    {formatMoney(dailySummary.totalInflow)}
                  </td>
                  <td className="py-2.5 px-3 tabular-nums text-rose-600 whitespace-nowrap">
                    {formatMoney(dailySummary.totalOutflow)}
                  </td>
                  <td
                    className={`py-2.5 px-3 tabular-nums whitespace-nowrap ${
                      dailySummary.totalPnlImpact >= 0 ? 'text-teal-700 dark:text-teal-300' : 'text-rose-600'
                    }`}
                  >
                    {formatMoney(dailySummary.totalPnlImpact)}
                  </td>
                  <td className="py-2.5 px-3 tabular-nums text-slate-500 whitespace-nowrap">
                    صافي: {formatMoney(dailySummary.netFlow)}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
};
