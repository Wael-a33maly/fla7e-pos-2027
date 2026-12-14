import React, { useMemo, useState } from 'react';
import { Download, Printer, Search } from 'lucide-react';
import { exportCsv, usePos } from '../context/PosContext';
import { formatDateTimeEn } from '../utils/formatters';

export const SalesProductVariantReportView: React.FC = () => {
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
    formatMoney,
    setActiveTab,
  } = usePos();

  const [search, setSearch] = useState('');
  const [branchFilter, setBranchFilter] = useState(!isSuperAdmin ? currentBranch.id : 'all');
  const effectiveBranchFilter = isSuperAdmin ? branchFilter : currentBranch.id;
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [dateRange, setDateRange] = useState<'all' | 'today' | '7d' | '30d'>('all');
  const [sortBy, setSortBy] = useState<'revenue_desc' | 'qty_desc' | 'profit_desc' | 'margin_desc' | 'name_asc'>('revenue_desc');

  const isInRange = (isoDate: string) => {
    if (dateRange === 'all') return true;
    const ts = new Date(isoDate).getTime();
    if (dateRange === 'today') return new Date(isoDate).toDateString() === new Date().toDateString();
    const days = dateRange === '7d' ? 7 : 30;
    return Date.now() - ts <= days * 86400000;
  };

  const rows = useMemo(() => {
    const map = new Map<
      string,
      {
        variantId: string;
        productName: string;
        variantName: string;
        categoryId: string;
        categoryName: string;
        barcode: string;
        soldQty: number;
        returnedQty: number;
        netQty: number;
        revenue: number;
        cost: number;
      }
    >();

    const completed = invoices.filter(
      (i) =>
        i.status === 'completed' &&
        canAccessRecord(i) &&
        (effectiveBranchFilter === 'all' || i.branchId === effectiveBranchFilter) &&
        isInRange(i.createdAt)
    );

    for (const inv of completed) {
      const sign = inv.type === 'sale' ? 1 : -1;
      for (const it of inv.items) {
        const prod = products.find((p) => p.id === it.productId);
        const catId = prod?.categoryId || '';
        const catName = categories.find((c) => c.id === catId)?.name || 'أخرى';
        const existing = map.get(it.variantId) || {
          variantId: it.variantId,
          productName: it.productName,
          variantName: it.variantName,
          categoryId: catId,
          categoryName: catName,
          barcode: it.barcode,
          soldQty: 0,
          returnedQty: 0,
          netQty: 0,
          revenue: 0,
          cost: 0,
        };
        const discountShare = inv.subtotal > 0 ? (it.lineTotal / inv.subtotal) * inv.discount : 0;
        const netItemLine = it.lineTotal - discountShare;
        if (inv.type === 'sale') existing.soldQty += it.qty;
        else existing.returnedQty += it.qty;
        existing.netQty += sign * it.qty;
        existing.revenue += sign * netItemLine;
        existing.cost += sign * (it.cost * it.qty);
        map.set(it.variantId, existing);
      }
    }

    const q = search.trim().toLowerCase();
    const childCatIds =
      categoryFilter === 'all'
        ? []
        : categories.filter((c) => c.parentId === categoryFilter).map((c) => c.id);

    const list = Array.from(map.values())
      .map((r) => {
        const profit = r.revenue - r.cost;
        const margin = r.revenue > 0 ? (profit / r.revenue) * 100 : 0;
        const avgPrice = r.netQty > 0 ? r.revenue / r.netQty : 0;
        return { ...r, profit, margin, avgPrice };
      })
      .filter((r) => {
        if (categoryFilter !== 'all' && r.categoryId !== categoryFilter && !childCatIds.includes(r.categoryId)) {
          return false;
        }
        if (!q) return true;
        return (
          r.productName.toLowerCase().includes(q) ||
          r.variantName.toLowerCase().includes(q) ||
          r.barcode.toLowerCase().includes(q) ||
          r.categoryName.toLowerCase().includes(q)
        );
      });

    return [...list].sort((a, b) => {
      switch (sortBy) {
        case 'qty_desc':
          return b.netQty - a.netQty;
        case 'profit_desc':
          return b.profit - a.profit;
        case 'margin_desc':
          return b.margin - a.margin;
        case 'name_asc':
          return a.productName.localeCompare(b.productName, 'ar');
        case 'revenue_desc':
        default:
          return b.revenue - a.revenue;
      }
    });
  }, [categories, categoryFilter, canAccessRecord, dateRange, effectiveBranchFilter, invoices, products, search, sortBy]);

  const totals = useMemo(() => {
    const netQty = rows.reduce((s, r) => s + r.netQty, 0);
    const revenue = rows.reduce((s, r) => s + r.revenue, 0);
    const cost = rows.reduce((s, r) => s + r.cost, 0);
    const profit = revenue - cost;
    const margin = revenue > 0 ? (profit / revenue) * 100 : 0;
    return { netQty, revenue, cost, profit, margin };
  }, [rows]);

  return (
    <div className="space-y-5">
      {/* Print Header */}
      <div className="hidden print:block border-b border-slate-300 pb-3 mb-4 text-xs">
        <div className="text-lg font-bold">{currentTenant.name} — تقرير مبيعات الكميات والقيم على مستوى المنتج والتباين</div>
        <div className="text-slate-600 mt-1">
          تاريخ الطباعة: {formatDateTimeEn(new Date())} · عدد التباينات المباعة: {rows.length}
        </div>
      </div>

      {/* Header + Quick Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            تقرير مبيعات الكميات والقيم على مستوى المنتج والتباين
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            تحليل مفصل للكميات المباعة والمرتجعات والإيرادات الصافية بعد الخصم وهوامش الربح لكل تباين وباركود
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg text-xs">
          <button
            onClick={() => setActiveTab('reports')}
            className="px-3 py-1.5 rounded-md font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900"
          >
            المالية والمخزنية
          </button>
          <button className="px-3 py-1.5 rounded-md font-semibold bg-white dark:bg-slate-900 shadow-sm">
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

      {/* Filters, Sorting, Print & Export */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-3 text-xs no-print">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
          <div className="relative lg:col-span-2">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث باسم المنتج أو التباين أو الباركود..."
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-8 pl-3 py-1.5"
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
          >
            <option value="all">كل الفئات</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
          <select
            value={dateRange}
            onChange={(e) => setDateRange(e.target.value as typeof dateRange)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
          >
            <option value="all">كل الفترات</option>
            <option value="today">اليوم فقط</option>
            <option value="7d">آخر 7 أيام</option>
            <option value="30d">آخر 30 يوماً</option>
          </select>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
          >
            <option value="revenue_desc">فرز: الأعلى مبيعاً (قيمة)</option>
            <option value="qty_desc">فرز: الأعلى كمية</option>
            <option value="profit_desc">فرز: الأعلى ربحاً</option>
            <option value="margin_desc">فرز: الأعلى هامش ربح %</option>
            <option value="name_asc">فرز: الاسم (أ - ي)</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div>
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
                  `product-variant-sales-${currentTenant.slug}.csv`,
                  ['الفئة', 'المنتج', 'التباين', 'الباركود', 'المباع', 'المرتجع', 'الصافي كمية', 'متوسط السعر', 'المبيعات', 'التكلفة', 'الربح', 'الهامش %'],
                  rows.map((r) => [
                    r.categoryName,
                    r.productName,
                    r.variantName,
                    r.barcode,
                    r.soldQty,
                    r.returnedQty,
                    r.netQty,
                    r.avgPrice.toFixed(currentTenant.settings.decimals),
                    r.revenue,
                    r.cost,
                    r.profit,
                    r.margin.toFixed(1),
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
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">صافي الوحدات المباعة</div>
          <div className="text-xl font-bold tabular-nums mt-1">{totals.netQty}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">إجمالي قيمة المبيعات</div>
          <div className="text-xl font-bold tabular-nums mt-1">{formatMoney(totals.revenue)}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">إجمالي التكلفة</div>
          <div className="text-xl font-bold tabular-nums mt-1">{formatMoney(totals.cost)}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">صافي الربح ({totals.margin.toFixed(1)}%)</div>
          <div className="text-xl font-bold tabular-nums mt-1 text-teal-700 dark:text-teal-400">
            {formatMoney(totals.profit)}
          </div>
        </div>
      </div>

      {/* Detailed Sales Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-3 px-3">الفئة</th>
                <th className="py-3 px-3">المنتج والتباين</th>
                <th className="py-3 px-3">الباركود</th>
                <th className="py-3 px-3">المباع</th>
                <th className="py-3 px-3">المرتجع</th>
                <th className="py-3 px-3">صافي الكمية</th>
                <th className="py-3 px-3">متوسط السعر</th>
                <th className="py-3 px-3">إجمالي المبيعات</th>
                <th className="py-3 px-3">التكلفة</th>
                <th className="py-3 px-3">الربح (الهامش)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-slate-400">
                    لا توجد مبيعات مطابقة لمعايير التصفية المختارة.
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.variantId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    <td className="py-2.5 px-3 text-slate-500">{r.categoryName}</td>
                    <td className="py-2.5 px-3">
                      <div className="font-bold text-slate-900 dark:text-slate-100">{r.productName}</div>
                      <div className="text-[11px] text-slate-500">{r.variantName}</div>
                    </td>
                    <td className="py-2.5 px-3 font-mono-tabular text-slate-500">{r.barcode}</td>
                    <td className="py-2.5 px-3 tabular-nums">{r.soldQty}</td>
                    <td className="py-2.5 px-3 tabular-nums text-rose-600">{r.returnedQty}</td>
                    <td className="py-2.5 px-3 tabular-nums font-bold">{r.netQty}</td>
                    <td className="py-2.5 px-3 tabular-nums">{formatMoney(r.avgPrice)}</td>
                    <td className="py-2.5 px-3 tabular-nums font-semibold">{formatMoney(r.revenue)}</td>
                    <td className="py-2.5 px-3 tabular-nums text-slate-500">{formatMoney(r.cost)}</td>
                    <td className="py-2.5 px-3 tabular-nums font-bold text-teal-700 dark:text-teal-400">
                      {formatMoney(r.profit)}{' '}
                      <span className="text-[11px] font-normal text-slate-500">({r.margin.toFixed(1)}%)</span>
                    </td>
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
