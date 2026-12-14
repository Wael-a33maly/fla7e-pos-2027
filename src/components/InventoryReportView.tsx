import React, { useMemo, useState } from 'react';
import { AlertTriangle, Download, Printer, Search, Tag } from 'lucide-react';
import { exportCsv, usePos } from '../context/PosContext';
import { formatDateTimeEn } from '../utils/formatters';

export const InventoryReportView: React.FC = () => {
  const {
    currentTenant,
    branches,
    currentBranch,
    isSuperAdmin,
    can,
    categories,
    units,
    products,
    formatMoney,
    setActiveTab,
  } = usePos();

  const [search, setSearch] = useState('');
  const [branchFilter, setBranchFilter] = useState(!isSuperAdmin ? currentBranch.id : 'all');
  const effectiveBranchFilter = isSuperAdmin ? branchFilter : currentBranch.id;
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'negative' | 'low' | 'out' | 'healthy'>('all');
  const [sortBy, setSortBy] = useState<'qty_asc' | 'qty_desc' | 'cost_desc' | 'retail_desc' | 'name_asc'>('qty_asc');

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const childCatIds =
      categoryFilter === 'all'
        ? []
        : categories.filter((c) => c.parentId === categoryFilter).map((c) => c.id);

    const list = products.flatMap((p) => {
      if (effectiveBranchFilter !== 'all' && !p.branchIds.includes(effectiveBranchFilter)) return [];
      const catName = categories.find((c) => c.id === p.categoryId)?.name || 'أخرى';

      return p.variants.map((v) => {
        const qty =
          effectiveBranchFilter === 'all'
            ? Object.values(v.stockByBranch).reduce((a, b) => a + b, 0)
            : v.stockByBranch[effectiveBranchFilter] ?? 0;
        const status: 'negative' | 'out' | 'low' | 'healthy' =
          qty < 0 ? 'negative' : qty === 0 ? 'out' : qty <= v.lowStockThreshold ? 'low' : 'healthy';
        const costValue = qty * v.cost;
        const retailValue = qty * v.price;
        const expectedProfit = retailValue - costValue;
        const unitName = units.find((u) => u.id === v.unitId)?.shortName || 'حبة';

        return {
          variantId: v.id,
          productName: p.name,
          variantName: v.name,
          unitName,
          categoryId: p.categoryId,
          categoryName: catName,
          barcode: v.barcode,
          sku: v.sku,
          qty,
          threshold: v.lowStockThreshold,
          status,
          cost: v.cost,
          price: v.price,
          costValue,
          retailValue,
          expectedProfit,
        };
      });
    });

    const filtered = list.filter((r) => {
      if (categoryFilter !== 'all' && r.categoryId !== categoryFilter && !childCatIds.includes(r.categoryId)) {
        return false;
      }
      if (statusFilter === 'negative' && r.status !== 'negative') return false;
      if (statusFilter === 'low' && r.status !== 'low' && r.status !== 'out' && r.status !== 'negative') return false;
      if (statusFilter === 'out' && r.status !== 'out' && r.status !== 'negative') return false;
      if (statusFilter === 'healthy' && r.status !== 'healthy') return false;
      if (!q) return true;
      return (
        r.productName.toLowerCase().includes(q) ||
        r.variantName.toLowerCase().includes(q) ||
        r.barcode.toLowerCase().includes(q) ||
        r.sku.toLowerCase().includes(q)
      );
    });

    return [...filtered].sort((a, b) => {
      switch (sortBy) {
        case 'qty_desc':
          return b.qty - a.qty;
        case 'cost_desc':
          return b.costValue - a.costValue;
        case 'retail_desc':
          return b.retailValue - a.retailValue;
        case 'name_asc':
          return a.productName.localeCompare(b.productName, 'ar');
        case 'qty_asc':
        default:
          return a.qty - b.qty;
      }
    });
  }, [categories, categoryFilter, effectiveBranchFilter, products, search, sortBy, statusFilter, units]);

  const stats = useMemo(() => {
    const totalUnits = rows.reduce((s, r) => s + r.qty, 0);
    const totalCost = rows.reduce((s, r) => s + r.costValue, 0);
    const totalRetail = rows.reduce((s, r) => s + r.retailValue, 0);
    const lowCount = rows.filter((r) => r.status === 'low' || r.status === 'out' || r.status === 'negative').length;
    const outCount = rows.filter((r) => r.status === 'out' || r.status === 'negative').length;
    const negativeCount = rows.filter((r) => r.status === 'negative').length;
    return { count: rows.length, totalUnits, totalCost, totalRetail, lowCount, outCount, negativeCount };
  }, [rows]);

  return (
    <div className="space-y-5">
      {/* Print Header */}
      <div className="hidden print:block border-b border-slate-300 pb-3 mb-4 text-xs">
        <div className="text-lg font-bold">{currentTenant.name} — التقرير المخزني وتنبيهات النفاد</div>
        <div className="text-slate-600 mt-1">
          تاريخ الطباعة: {formatDateTimeEn(new Date())} · الفرع:{' '}
          {effectiveBranchFilter === 'all' ? 'جميع الفروع' : branches.find((b) => b.id === effectiveBranchFilter)?.name}
        </div>
      </div>

      {/* Header + Quick Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">التقرير المخزني وتنبيهات النفاد</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            جرد الكميات المتوفرة، تقييم المخزون بالتكلفة وسعر البيع، ورصد الأصناف النافدة والقريبة من النفاد
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg text-xs">
          <button
            onClick={() => setActiveTab('reports')}
            className="px-3 py-1.5 rounded-md font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900"
          >
            المالية والمخزنية
          </button>
          <button
            onClick={() => setActiveTab('sales_report')}
            className="px-3 py-1.5 rounded-md font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900"
          >
            مبيعات المنتجات والتباينات
          </button>
          <button className="px-3 py-1.5 rounded-md font-semibold bg-white dark:bg-slate-900 shadow-sm">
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
              placeholder="بحث باسم المنتج أو التباين أو الباركود / SKU..."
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
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
          >
            <option value="all">كل حالات المخزون</option>
            <option value="negative">رصيد سالب (عجز)</option>
            <option value="low">تنبيهات النفاد والمنخفض</option>
            <option value="out">نافد أو سالب (≤ 0)</option>
            <option value="healthy">متوفر بكمية آمنة</option>
          </select>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
          >
            <option value="qty_asc">فرز: الأقل مخزوناً أولاً</option>
            <option value="qty_desc">فرز: الأعلى مخزوناً</option>
            <option value="cost_desc">فرز: الأعلى قيمة بالتكلفة</option>
            <option value="retail_desc">فرز: الأعلى قيمة بالبيع</option>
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
                <option value="all">جميع الفروع (الإجمالي)</option>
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
                  `inventory-report-${currentTenant.slug}.csv`,
                  ['الفئة', 'المنتج', 'التباين', 'الباركود', 'SKU', 'الرصيد', 'حد التنبيه', 'الحالة', 'القيمة بالتكلفة', 'القيمة بسعر البيع'],
                  rows.map((r) => [
                    r.categoryName,
                    r.productName,
                    r.variantName,
                    r.barcode,
                    r.sku,
                    r.qty,
                    r.threshold,
                    r.status === 'negative' ? 'رصيد سالب' : r.status === 'out' ? 'نافد' : r.status === 'low' ? 'قارب على النفاد' : 'متوفر',
                    r.costValue,
                    r.retailValue,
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
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">الأصناف والتباينات</div>
          <div className="text-xl font-bold tabular-nums mt-1">{stats.count}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">إجمالي الوحدات</div>
          <div className="text-xl font-bold tabular-nums mt-1">{stats.totalUnits}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">القيمة بالتكلفة</div>
          <div className="text-xl font-bold tabular-nums mt-1">{formatMoney(stats.totalCost)}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">القيمة بسعر البيع</div>
          <div className="text-xl font-bold tabular-nums mt-1 text-teal-700 dark:text-teal-400">
            {formatMoney(stats.totalRetail)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 flex items-center gap-1">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
            <span>تنبيهات النفاد</span>
          </div>
          <div className="text-xl font-bold tabular-nums mt-1 text-amber-600">
            {stats.lowCount}{' '}
            <span className="text-xs font-normal text-slate-500">
              (نافد {stats.outCount}{stats.negativeCount > 0 ? ` · سالب ${stats.negativeCount}` : ''})
            </span>
          </div>
        </div>
      </div>

      {/* Inventory Valuation & Alerts Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-3 px-3">الفئة</th>
                <th className="py-3 px-3">المنتج والتباين</th>
                <th className="py-3 px-3">الباركود / SKU</th>
                <th className="py-3 px-3">الرصيد الحالي</th>
                <th className="py-3 px-3">حد التنبيه</th>
                <th className="py-3 px-3">الحالة</th>
                <th className="py-3 px-3">القيمة بالتكلفة</th>
                <th className="py-3 px-3">القيمة بسعر البيع</th>
                <th className="py-3 px-3 text-left no-print">ملصق</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-slate-400">
                    لا توجد أصناف مطابقة لمعايير التصفية.
                  </td>
                </tr>
              ) : (
                rows.map((row) => (
                  <tr key={row.variantId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    <td className="py-2.5 px-3 text-slate-500">{row.categoryName}</td>
                    <td className="py-2.5 px-3">
                      <div className="font-bold text-slate-900 dark:text-slate-100">{row.productName}</div>
                      <div className="text-[11px] text-slate-500">
                        {row.variantName} · {row.unitName}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono-tabular">
                      <div>{row.barcode}</div>
                      <div className="text-[11px] text-slate-400">{row.sku}</div>
                    </td>
                    <td className={`py-2.5 px-3 tabular-nums font-bold ${row.qty < 0 ? 'text-rose-600' : ''}`}>{row.qty}</td>
                    <td className="py-2.5 px-3 tabular-nums text-slate-500">{row.threshold}</td>
                    <td className="py-2.5 px-3">
                      {row.status === 'negative' ? (
                        <span className="px-2 py-0.5 rounded bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 font-bold">
                          رصيد سالب (عجز)
                        </span>
                      ) : row.status === 'out' ? (
                        <span className="text-rose-600 font-bold">نافد تماماً</span>
                      ) : row.status === 'low' ? (
                        <span className="text-amber-600 font-bold">قارب على النفاد</span>
                      ) : (
                        <span className="text-emerald-700 dark:text-emerald-400 font-semibold">متوفر</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums">{formatMoney(row.costValue)}</td>
                    <td className="py-2.5 px-3 tabular-nums font-semibold text-teal-700 dark:text-teal-400">
                      {formatMoney(row.retailValue)}
                    </td>
                    <td className="py-2.5 px-3 text-left no-print">
                      <button
                        onClick={() => setActiveTab('labels')}
                        className="text-teal-700 dark:text-teal-400 font-semibold hover:underline inline-flex items-center gap-1"
                      >
                        <Tag className="w-3.5 h-3.5" />
                        <span>ملصق</span>
                      </button>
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
