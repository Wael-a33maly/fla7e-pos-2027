import React, { useMemo, useState } from 'react';
import {
  ArcElement,
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Legend,
  LinearScale,
  Tooltip,
} from 'chart.js';
import { Bar, Doughnut } from 'react-chartjs-2';
import { Download, Printer } from 'lucide-react';
import { exportCsv, usePos } from '../context/PosContext';
import { formatDateTimeEn } from '../utils/formatters';

ChartJS.register(CategoryScale, LinearScale, BarElement, ArcElement, Tooltip, Legend);

export const ReportsView: React.FC = () => {
  const {
    currentTenant,
    branches,
    currentBranch,
    isSuperAdmin,
    can,
    canAccessRecord,
    categories,
    products,
    invoices,
    expenses,
    warehouseInvoices,
    paymentMethods,
    formatMoney,
    setActiveTab,
  } = usePos();

  const [branchFilter, setBranchFilter] = useState(!isSuperAdmin ? currentBranch.id : 'all');
  const effectiveBranchFilter = isSuperAdmin ? branchFilter : currentBranch.id;
  const [dateRange, setDateRange] = useState<'all' | 'today' | '7d' | '30d'>('all');
  const [branchSort, setBranchSort] = useState<'sales_desc' | 'profit_desc' | 'inv_desc'>('sales_desc');

  const isInRange = (isoDate: string) => {
    if (dateRange === 'all') return true;
    const ts = new Date(isoDate).getTime();
    const now = new Date();
    if (dateRange === 'today') {
      return new Date(isoDate).toDateString() === now.toDateString();
    }
    const days = dateRange === '7d' ? 7 : 30;
    return Date.now() - ts <= days * 86400000;
  };

  const completedInvoices = useMemo(
    () =>
      invoices.filter(
        (i) =>
          i.status === 'completed' &&
          canAccessRecord(i) &&
          (effectiveBranchFilter === 'all' || i.branchId === effectiveBranchFilter) &&
          isInRange(i.createdAt)
      ),
    [canAccessRecord, dateRange, effectiveBranchFilter, invoices]
  );

  // P&L Summary
  const pnl = useMemo(() => {
    let grossSales = 0;
    let discounts = 0;
    let tax = 0;
    let returns = 0;
    let cogs = 0;
    for (const inv of completedInvoices) {
      if (inv.type === 'sale') {
        grossSales += inv.netTotal;
        discounts += inv.discount;
        tax += inv.tax;
        for (const it of inv.items) cogs += it.cost * it.qty;
      } else {
        returns += inv.netTotal;
        for (const it of inv.items) cogs -= it.cost * it.qty;
      }
    }
    const totalExpenses = expenses
      .filter(
        (e) =>
          canAccessRecord(e) &&
          (effectiveBranchFilter === 'all' || e.branchId === effectiveBranchFilter) &&
          isInRange(e.createdAt)
      )
      .reduce((s, e) => s + e.amount, 0);

    const scopedWh = warehouseInvoices.filter(
      (w) =>
        canAccessRecord({ userId: w.userId, branchId: w.branchId }) &&
        (effectiveBranchFilter === 'all' || w.branchId === effectiveBranchFilter) &&
        isInRange(w.createdAt)
    );
    const openingBalanceCost = scopedWh
      .filter((w) => w.type === 'opening_balance')
      .reduce((s, w) => s + w.totalCostImpact, 0);
    const adjustmentNet = scopedWh
      .filter((w) => w.type === 'stock_adjustment')
      .reduce((s, w) => s + w.totalCostImpact, 0);
    const wasteLoss = scopedWh
      .filter((w) => w.type === 'waste')
      .reduce((s, w) => s + Math.abs(w.totalCostImpact), 0);

    const netSales = grossSales - returns;
    const grossProfit = netSales - cogs;
    const netProfit = grossProfit - totalExpenses - wasteLoss + adjustmentNet;
    const profitMargin = netSales > 0 ? (netProfit / netSales) * 100 : 0;

    // Inventory totals
    let invCost = 0;
    let invRetail = 0;
    for (const p of products) {
      for (const v of p.variants) {
        const qty =
          effectiveBranchFilter === 'all'
            ? Object.values(v.stockByBranch).reduce((a, b) => a + b, 0)
            : v.stockByBranch[effectiveBranchFilter] ?? 0;
        invCost += qty * v.cost;
        invRetail += qty * v.price;
      }
    }

    return {
      grossSales,
      discounts,
      tax,
      returns,
      netSales,
      cogs,
      grossProfit,
      totalExpenses,
      openingBalanceCost,
      adjustmentNet,
      wasteLoss,
      netProfit,
      profitMargin,
      invCost,
      invRetail,
    };
  }, [canAccessRecord, completedInvoices, dateRange, effectiveBranchFilter, expenses, products, warehouseInvoices]);

  // Payment methods summary
  const paymentSummary = useMemo(() => {
    const map = new Map<string, { name: string; sales: number; returns: number; count: number }>();
    for (const pm of paymentMethods) {
      map.set(pm.id, { name: pm.name, sales: 0, returns: 0, count: 0 });
    }
    for (const inv of completedInvoices) {
      for (const p of inv.payments) {
        const entry = map.get(p.paymentMethodId) || { name: p.methodName, sales: 0, returns: 0, count: 0 };
        if (inv.type === 'sale') entry.sales += p.amount;
        else entry.returns += p.amount;
        entry.count += 1;
        map.set(p.paymentMethodId, entry);
      }
    }
    return Array.from(map.values()).filter((x) => x.count > 0 || x.sales > 0);
  }, [completedInvoices, paymentMethods]);

  // Branch comparison
  const branchComparison = useMemo(() => {
    const scopedBranches = !isSuperAdmin ? branches.filter((b) => b.id === currentBranch.id) : branches;

    const list = scopedBranches.map((b) => {
      const bInvs = invoices.filter(
        (i) => i.status === 'completed' && i.branchId === b.id && canAccessRecord(i) && isInRange(i.createdAt)
      );
      const sales = bInvs.filter((i) => i.type === 'sale').reduce((s, i) => s + i.netTotal, 0);
      const ret = bInvs.filter((i) => i.type === 'return').reduce((s, i) => s + i.netTotal, 0);
      const cogs = bInvs.reduce(
        (s, i) => s + (i.type === 'sale' ? 1 : -1) * i.items.reduce((is, it) => is + it.cost * it.qty, 0),
        0
      );
      const exp = expenses
        .filter((e) => e.branchId === b.id && canAccessRecord(e) && isInRange(e.createdAt))
        .reduce((s, e) => s + e.amount, 0);
      const discounts = bInvs.filter((i) => i.type === 'sale').reduce((s, i) => s + i.discount, 0);
      const bWh = warehouseInvoices.filter(
        (w) => w.branchId === b.id && canAccessRecord({ userId: w.userId, branchId: w.branchId }) && isInRange(w.createdAt)
      );
      const adjustmentNet = bWh.filter((w) => w.type === 'stock_adjustment').reduce((s, w) => s + w.totalCostImpact, 0);
      const wasteLoss = bWh.filter((w) => w.type === 'waste').reduce((s, w) => s + Math.abs(w.totalCostImpact), 0);
      const invCost = products.reduce(
        (s, p) => s + p.variants.reduce((vs, v) => vs + (v.stockByBranch[b.id] ?? 0) * v.cost, 0),
        0
      );
      const netSales = sales - ret;
      const netProfit = netSales - cogs - exp - wasteLoss + adjustmentNet;
      return {
        branch: b,
        invoiceCount: bInvs.length,
        sales,
        ret,
        discounts,
        netSales,
        exp,
        wasteLoss,
        adjustmentNet,
        netProfit,
        invCost,
      };
    });

    return [...list].sort((a, b) => {
      if (branchSort === 'profit_desc') return b.netProfit - a.netProfit;
      if (branchSort === 'inv_desc') return b.invCost - a.invCost;
      return b.netSales - a.netSales;
    });
  }, [branchSort, branches, canAccessRecord, currentBranch.id, dateRange, expenses, invoices, isSuperAdmin, products, warehouseInvoices]);

  // Sales by Category for Chart.js (net of proportional invoice discount)
  const categoryChartData = useMemo(() => {
    const byCat = new Map<string, number>();
    for (const inv of completedInvoices) {
      const sign = inv.type === 'sale' ? 1 : -1;
      for (const it of inv.items) {
        const prod = products.find((p) => p.id === it.productId);
        const catName = categories.find((c) => c.id === prod?.categoryId)?.name || 'أخرى';
        const discShare = inv.subtotal > 0 ? (it.lineTotal / inv.subtotal) * inv.discount : 0;
        byCat.set(catName, (byCat.get(catName) || 0) + sign * (it.lineTotal - discShare));
      }
    }
    const labels = Array.from(byCat.keys());
    const values = Array.from(byCat.values());
    return {
      labels: labels.length ? labels : ['لا توجد مبيعات'],
      datasets: [
        {
          label: `المبيعات (${currentTenant.settings.currency})`,
          data: values.length ? values : [0],
          backgroundColor: '#0F766E',
          borderRadius: 6,
        },
      ],
    };
  }, [categories, completedInvoices, currentTenant.settings.currency, products]);

  const pnlDoughnutData = {
    labels: ['التكلفة (COGS)', 'المصروفات', 'التوالف المخزنية', 'صافي الربح'],
    datasets: [
      {
        data: [Math.max(0, pnl.cogs), Math.max(0, pnl.totalExpenses), Math.max(0, pnl.wasteLoss), Math.max(0, pnl.netProfit)],
        backgroundColor: ['#334155', '#E11D48', '#F59E0B', '#0F766E'],
        borderWidth: 0,
      },
    ],
  };

  return (
    <div className="space-y-5">
      {/* Print Header */}
      <div className="hidden print:block border-b border-slate-300 pb-3 mb-4 text-xs">
        <div className="text-lg font-bold">{currentTenant.name} — التقارير المالية والمخزنية</div>
        <div className="text-slate-600 mt-1">
          تاريخ الطباعة: {formatDateTimeEn(new Date())} · الفرع:{' '}
          {effectiveBranchFilter === 'all' ? 'جميع الفروع' : branches.find((b) => b.id === effectiveBranchFilter)?.name}
        </div>
      </div>

      {/* Header & Quick Report Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">التقارير المالية والمخزنية</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            قائمة الدخل والأرباح والخسائر (شاملة الخصومات والتوالف والتسويات)، ملخص طرق الدفع، ومقارنة أداء الفروع
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg text-xs">
            <button className="px-3 py-1.5 rounded-md font-semibold bg-white dark:bg-slate-900 shadow-sm">
              المالية والمخزنية
            </button>
            <button
              onClick={() => setActiveTab('sales_report')}
              className="px-3 py-1.5 rounded-md font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900"
            >
              مبيعات المنتجات والتباينات
            </button>
            <button
              onClick={() => setActiveTab('inventory_report')}
              className="px-3 py-1.5 rounded-md font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900"
            >
              المخزني وتنبيهات النفاد
            </button>
            <button
              onClick={() => setActiveTab('warehouse_report')}
              className="px-3 py-1.5 rounded-md font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900"
            >
              تقارير المخازن
            </button>
            {can('accounting.view') && (
              <button
                onClick={() => setActiveTab('accounting_report')}
                className="px-3 py-1.5 rounded-md font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900"
              >
                المحاسبي الموحد
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Filters & Export Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 text-xs no-print">
        <div className="flex flex-wrap items-center gap-2">
          {isSuperAdmin && (
            <select
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5"
            >
              <option value="all">جميع الفروع</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
          )}
          <select
            value={dateRange}
            onChange={(e) => setDateRange(e.target.value as typeof dateRange)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5"
          >
            <option value="all">كل الفترات</option>
            <option value="today">اليوم فقط</option>
            <option value="7d">آخر 7 أيام</option>
            <option value="30d">آخر 30 يوماً</option>
          </select>
          <select
            value={branchSort}
            onChange={(e) => setBranchSort(e.target.value as typeof branchSort)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5"
          >
            <option value="sales_desc">فرز الفروع: الأعلى مبيعاً</option>
            <option value="profit_desc">فرز الفروع: الأعلى ربحاً</option>
            <option value="inv_desc">فرز الفروع: الأعلى مخزوناً</option>
          </select>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => window.print()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>طباعة التقرير</span>
          </button>
          <button
            onClick={() =>
              exportCsv(
                `financial-report-${currentTenant.slug}.csv`,
                ['الفرع', 'عدد الفواتير', 'المبيعات', 'المرتجعات', 'الخصومات', 'صافي المبيعات', 'المصروفات', 'التوالف', 'تسويات المخزون', 'صافي الربح', 'قيمة المخزون بالتكلفة'],
                branchComparison.map((r) => [
                  r.branch.name,
                  r.invoiceCount,
                  r.sales,
                  r.ret,
                  r.discounts,
                  r.netSales,
                  r.exp,
                  r.wasteLoss,
                  r.adjustmentNet,
                  r.netProfit,
                  r.invCost,
                ])
              )
            }
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800"
          >
            <Download className="w-3.5 h-3.5" />
            <span>تصدير CSV</span>
          </button>
        </div>
      </div>

      {/* P&L & Inventory Valuation KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">صافي المبيعات</div>
          <div className="text-lg font-bold tabular-nums mt-1">{formatMoney(pnl.netSales)}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">الخصومات الممنوحة</div>
          <div className="text-lg font-bold text-amber-600 tabular-nums mt-1">{formatMoney(pnl.discounts)}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">تكلفة البضاعة COGS</div>
          <div className="text-lg font-bold tabular-nums mt-1">{formatMoney(pnl.cogs)}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">المصروفات</div>
          <div className="text-lg font-bold text-rose-600 tabular-nums mt-1">{formatMoney(pnl.totalExpenses)}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">خسائر التوالف</div>
          <div className="text-lg font-bold text-rose-600 tabular-nums mt-1">{formatMoney(pnl.wasteLoss)}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">تسويات المخزون</div>
          <div className={`text-lg font-bold tabular-nums mt-1 ${pnl.adjustmentNet < 0 ? 'text-rose-600' : 'text-sky-700 dark:text-sky-400'}`}>
            {formatMoney(pnl.adjustmentNet)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">صافي الربح ({pnl.profitMargin.toFixed(1)}%)</div>
          <div className="text-lg font-bold text-teal-700 dark:text-teal-400 tabular-nums mt-1">
            {formatMoney(pnl.netProfit)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">قيمة المخزون (تكلفة)</div>
          <div className="text-lg font-bold tabular-nums mt-1">{formatMoney(pnl.invCost)}</div>
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <h3 className="text-sm font-bold mb-4">المبيعات حسب الفئة</h3>
          <div className="h-64">
            <Bar
              data={categoryChartData}
              options={{ responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } } }}
            />
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <h3 className="text-sm font-bold mb-4">توزيع الأرباح والتكاليف</h3>
          <div className="h-64 flex items-center justify-center">
            <Doughnut data={pnlDoughnutData} options={{ responsive: true, maintainAspectRatio: false }} />
          </div>
        </div>
      </div>

      {/* Payment Methods & Branch Comparison Tables */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 font-bold text-sm">
            التحصيل المالي حسب طرق الدفع
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500">
                <tr>
                  <th className="py-2.5 px-4">الطريقة</th>
                  <th className="py-2.5 px-4">العمليات</th>
                  <th className="py-2.5 px-4">المبيعات</th>
                  <th className="py-2.5 px-4">المرتجعات</th>
                  <th className="py-2.5 px-4">الصافي</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {paymentSummary.map((pm) => (
                  <tr key={pm.name}>
                    <td className="py-2.5 px-4 font-bold">{pm.name}</td>
                    <td className="py-2.5 px-4 tabular-nums">{pm.count}</td>
                    <td className="py-2.5 px-4 tabular-nums">{formatMoney(pm.sales)}</td>
                    <td className="py-2.5 px-4 tabular-nums text-rose-600">{formatMoney(pm.returns)}</td>
                    <td className="py-2.5 px-4 tabular-nums font-bold text-teal-700 dark:text-teal-400">
                      {formatMoney(pm.sales - pm.returns)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 font-bold text-sm">
            مقارنة الأداء المالي والمخزني للفروع
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500">
                <tr>
                  <th className="py-2.5 px-3">الفرع</th>
                  <th className="py-2.5 px-3">الفواتير</th>
                  <th className="py-2.5 px-3">صافي المبيعات</th>
                  <th className="py-2.5 px-3">الخصومات</th>
                  <th className="py-2.5 px-3">المصروفات</th>
                  <th className="py-2.5 px-3">التوالف</th>
                  <th className="py-2.5 px-3">صافي الربح</th>
                  <th className="py-2.5 px-3">المخزون (تكلفة)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {branchComparison.map((r) => (
                  <tr key={r.branch.id}>
                    <td className="py-2.5 px-3 font-bold">{r.branch.name}</td>
                    <td className="py-2.5 px-3 tabular-nums">{r.invoiceCount}</td>
                    <td className="py-2.5 px-3 tabular-nums">{formatMoney(r.netSales)}</td>
                    <td className="py-2.5 px-3 tabular-nums text-amber-600">{formatMoney(r.discounts)}</td>
                    <td className="py-2.5 px-3 tabular-nums text-rose-600">{formatMoney(r.exp)}</td>
                    <td className="py-2.5 px-3 tabular-nums text-rose-600">{formatMoney(r.wasteLoss)}</td>
                    <td className="py-2.5 px-3 tabular-nums font-bold text-teal-700 dark:text-teal-400">
                      {formatMoney(r.netProfit)}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums">{formatMoney(r.invCost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
