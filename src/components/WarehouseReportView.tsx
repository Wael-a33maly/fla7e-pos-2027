import React, { useMemo, useState } from 'react';
import { Download, Printer, Search, Warehouse } from 'lucide-react';
import { exportCsv, usePos } from '../context/PosContext';
import { formatDateTimeEn } from '../utils/formatters';

export const WarehouseReportView: React.FC = () => {
  const {
    currentTenant,
    branches,
    currentBranch,
    isSuperAdmin,
    can,
    canAccessRecord,
    categories,
    units,
    products,
    invoices,
    purchases,
    warehouseInvoices,
    formatMoney,
    setActiveTab,
  } = usePos();

  const [branchFilter, setBranchFilter] = useState(!isSuperAdmin ? currentBranch.id : 'all');
  const effectiveBranchFilter = isSuperAdmin ? branchFilter : currentBranch.id;
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');

  const scopedBranches = useMemo(
    () => (isSuperAdmin ? branches : branches.filter((b) => b.id === currentBranch.id)),
    [branches, currentBranch.id, isSuperAdmin]
  );

  // Per-Branch Independent Warehouse Summary
  const branchSummaries = useMemo(() => {
    return scopedBranches
      .filter((b) => effectiveBranchFilter === 'all' || b.id === effectiveBranchFilter)
      .map((branch) => {
        let totalUnits = 0;
        let currentCostValue = 0;
        let currentRetailValue = 0;
        let lowStockCount = 0;

        products.forEach((p) => {
          if (!p.branchIds.includes(branch.id)) return;
          p.variants.forEach((v) => {
            const qty = v.stockByBranch[branch.id] ?? 0;
            totalUnits += qty;
            currentCostValue += qty * v.cost;
            currentRetailValue += qty * v.price;
            if (qty <= v.lowStockThreshold) lowStockCount += 1;
          });
        });

        const wh = warehouseInvoices.filter(
          (w) => w.branchId === branch.id && canAccessRecord({ userId: w.userId, branchId: w.branchId })
        );
        const openingCost = wh
          .filter((w) => w.type === 'opening_balance')
          .reduce((s, w) => s + w.totalCostImpact, 0);
        const adjustmentCost = wh
          .filter((w) => w.type === 'stock_adjustment')
          .reduce((s, w) => s + w.totalCostImpact, 0);
        const wasteCost = wh
          .filter((w) => w.type === 'waste')
          .reduce((s, w) => s + Math.abs(w.totalCostImpact), 0);

        const netPurchases = purchases
          .filter((p) => p.branchId === branch.id && canAccessRecord({ userId: p.userId, branchId: p.branchId }))
          .reduce((s, p) => s + (p.type === 'purchase' ? p.totalAmount : -p.totalAmount), 0);

        const salesCogs = invoices
          .filter((i) => i.status === 'completed' && i.branchId === branch.id && canAccessRecord(i))
          .reduce(
            (s, i) => s + (i.type === 'sale' ? 1 : -1) * i.items.reduce((is, it) => is + it.cost * it.qty, 0),
            0
          );

        return {
          branch,
          totalUnits,
          currentCostValue,
          currentRetailValue,
          lowStockCount,
          openingCost,
          netPurchases,
          salesCogs,
          adjustmentCost,
          wasteCost,
          voucherCount: wh.length,
        };
      });
  }, [canAccessRecord, effectiveBranchFilter, invoices, products, purchases, scopedBranches, warehouseInvoices]);

  // Detailed Product-Level Warehouse Movement & Balance Breakdown
  const itemRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const targetBranchIds =
      effectiveBranchFilter === 'all' ? scopedBranches.map((b) => b.id) : [effectiveBranchFilter];

    const list: {
      key: string;
      branchName: string;
      categoryId: string;
      categoryName: string;
      productName: string;
      variantName: string;
      unitName: string;
      barcode: string;
      openingQty: number;
      purchasedQty: number;
      soldQty: number;
      adjustedQty: number;
      wasteQty: number;
      endingQty: number;
      endingCostValue: number;
      wasteCostValue: number;
    }[] = [];

    targetBranchIds.forEach((bId) => {
      const branchName = branches.find((b) => b.id === bId)?.name || bId;

      const branchWh = warehouseInvoices.filter(
        (w) => w.branchId === bId && canAccessRecord({ userId: w.userId, branchId: w.branchId })
      );
      const branchPur = purchases.filter(
        (p) => p.branchId === bId && canAccessRecord({ userId: p.userId, branchId: p.branchId })
      );
      const branchInv = invoices.filter(
        (i) => i.status === 'completed' && i.branchId === bId && canAccessRecord(i)
      );

      products.forEach((p) => {
        if (!p.branchIds.includes(bId)) return;
        const categoryName = categories.find((c) => c.id === p.categoryId)?.name || 'أخرى';

        p.variants.forEach((v) => {
          const unitName = units.find((u) => u.id === v.unitId)?.shortName || 'حبة';
          let openingQty = 0;
          let adjustedQty = 0;
          let wasteQty = 0;
          let wasteCostValue = 0;

          branchWh.forEach((w) => {
            w.items.forEach((it) => {
              if (it.variantId !== v.id) return;
              if (w.type === 'opening_balance') openingQty += it.qty;
              else if (w.type === 'stock_adjustment') adjustedQty += it.qty;
              else {
                wasteQty += it.qty;
                wasteCostValue += Math.abs(it.lineTotal);
              }
            });
          });

          let purchasedQty = 0;
          branchPur.forEach((pur) => {
            const sign = pur.type === 'purchase' ? 1 : -1;
            pur.items.forEach((it) => {
              if (it.variantId === v.id) purchasedQty += sign * it.qty;
            });
          });

          let soldQty = 0;
          branchInv.forEach((inv) => {
            const sign = inv.type === 'sale' ? 1 : -1;
            inv.items.forEach((it) => {
              if (it.variantId === v.id) soldQty += sign * it.qty;
            });
          });

          const endingQty = v.stockByBranch[bId] ?? 0;
          list.push({
            key: `${bId}_${v.id}`,
            branchName,
            categoryId: p.categoryId,
            categoryName,
            productName: p.name,
            variantName: v.name,
            unitName,
            barcode: v.barcode,
            openingQty: Number(openingQty.toFixed(3)),
            purchasedQty: Number(purchasedQty.toFixed(3)),
            soldQty: Number(soldQty.toFixed(3)),
            adjustedQty: Number(adjustedQty.toFixed(3)),
            wasteQty: Number(wasteQty.toFixed(3)),
            endingQty: Number(endingQty.toFixed(3)),
            endingCostValue: endingQty * v.cost,
            wasteCostValue,
          });
        });
      });
    });

    return list.filter((r) => {
      if (categoryFilter !== 'all' && r.categoryId !== categoryFilter) return false;
      if (!q) return true;
      return (
        r.productName.toLowerCase().includes(q) ||
        r.variantName.toLowerCase().includes(q) ||
        r.barcode.toLowerCase().includes(q) ||
        r.branchName.toLowerCase().includes(q)
      );
    });
  }, [
    branches,
    canAccessRecord,
    categories,
    categoryFilter,
    effectiveBranchFilter,
    invoices,
    products,
    purchases,
    scopedBranches,
    search,
    units,
    warehouseInvoices,
  ]);

  const totals = useMemo(() => {
    return {
      currentCostValue: branchSummaries.reduce((s, b) => s + b.currentCostValue, 0),
      openingCost: branchSummaries.reduce((s, b) => s + b.openingCost, 0),
      adjustmentCost: branchSummaries.reduce((s, b) => s + b.adjustmentCost, 0),
      wasteCost: branchSummaries.reduce((s, b) => s + b.wasteCost, 0),
      netPurchases: branchSummaries.reduce((s, b) => s + b.netPurchases, 0),
    };
  }, [branchSummaries]);

  return (
    <div className="space-y-5">
      <div className="hidden print:block border-b border-slate-300 pb-3 mb-4 text-xs">
        <div className="text-lg font-bold">{currentTenant.name} — تقرير المخازن وحركات الفروع المستقلة</div>
        <div className="text-slate-600 mt-1">
          تاريخ الطباعة: {formatDateTimeEn(new Date())} · النطاق:{' '}
          {effectiveBranchFilter === 'all'
            ? 'جميع الفروع'
            : branches.find((b) => b.id === effectiveBranchFilter)?.name}
        </div>
      </div>

      {/* Header & Report Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Warehouse className="w-6 h-6 text-teal-700 dark:text-teal-400" />
            <span>تقارير المخازن وحركات الفروع</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            تحليل الأرصدة الافتتاحية والمشتريات والمبيعات والتسويات والتوالف والتقييم المالي لمخزن كل فرع باستقلالية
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
          <button type="button" className="px-3 py-1.5 rounded-md font-semibold bg-white dark:bg-slate-900 shadow-sm">
            تقارير المخازن
          </button>
          {can('accounting.view') && (
            <button
              type="button"
              onClick={() => setActiveTab('accounting_report')}
              className="px-3 py-1.5 rounded-md font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900"
            >
              المحاسبي الموحد
            </button>
          )}
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">القيمة الحالية للمخزون</div>
          <div className="text-lg font-bold tabular-nums mt-1">{formatMoney(totals.currentCostValue)}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">فواتير أول المدة</div>
          <div className="text-lg font-bold tabular-nums mt-1 text-teal-700 dark:text-teal-400">
            {formatMoney(totals.openingCost)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">صافي المشتريات</div>
          <div className="text-lg font-bold tabular-nums mt-1">{formatMoney(totals.netPurchases)}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">صافي التسويات الجردية</div>
          <div
            className={`text-lg font-bold tabular-nums mt-1 ${
              totals.adjustmentCost < 0 ? 'text-rose-600' : 'text-sky-700 dark:text-sky-400'
            }`}
          >
            {formatMoney(totals.adjustmentCost)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">إجمالي خسائر التوالف</div>
          <div className="text-lg font-bold tabular-nums mt-1 text-rose-600">
            {formatMoney(totals.wasteCost)}
          </div>
        </div>
      </div>

      {/* Per-Branch Warehouse Comparison */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <span className="font-bold text-sm">ملخص مخزن كل فرع باستقلالية</span>
          <button
            type="button"
            onClick={() => setActiveTab('warehouse')}
            className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline no-print"
          >
            فتح إدارة المخازن ←
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500">
              <tr>
                <th className="py-2.5 px-3">الفرع</th>
                <th className="py-2.5 px-3">إجمالي الوحدات</th>
                <th className="py-2.5 px-3">أول المدة</th>
                <th className="py-2.5 px-3">صافي المشتريات</th>
                <th className="py-2.5 px-3">تكلفة المبيعات</th>
                <th className="py-2.5 px-3">التسويات (+/-)</th>
                <th className="py-2.5 px-3">التوالف (-)</th>
                <th className="py-2.5 px-3">الرصيد الحالي (تكلفة)</th>
                <th className="py-2.5 px-3">الرصيد الحالي (بيع)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {branchSummaries.map((b) => (
                <tr key={b.branch.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                  <td className="py-2.5 px-3 font-bold">
                    {b.branch.name} <span className="text-slate-400 font-normal">({b.branch.code})</span>
                  </td>
                  <td className="py-2.5 px-3 tabular-nums font-semibold">{Number(b.totalUnits.toFixed(3))}</td>
                  <td className="py-2.5 px-3 tabular-nums text-teal-700 dark:text-teal-400">{formatMoney(b.openingCost)}</td>
                  <td className="py-2.5 px-3 tabular-nums">{formatMoney(b.netPurchases)}</td>
                  <td className="py-2.5 px-3 tabular-nums">{formatMoney(b.salesCogs)}</td>
                  <td
                    className={`py-2.5 px-3 tabular-nums font-semibold ${
                      b.adjustmentCost < 0 ? 'text-rose-600' : 'text-sky-700 dark:text-sky-400'
                    }`}
                  >
                    {formatMoney(b.adjustmentCost)}
                  </td>
                  <td className="py-2.5 px-3 tabular-nums text-rose-600">{formatMoney(b.wasteCost)}</td>
                  <td className="py-2.5 px-3 tabular-nums font-bold">{formatMoney(b.currentCostValue)}</td>
                  <td className="py-2.5 px-3 tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                    {formatMoney(b.currentRetailValue)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Filters & Detailed Product Warehouse Movement Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs no-print">
          <div className="flex flex-wrap items-center gap-2 flex-1">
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
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
            >
              <option value="all">كل الفئات</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <div className="relative min-w-[200px] flex-1 max-w-sm">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="بحث بالصنف أو الباركود..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-8 pl-3 py-1.5"
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold inline-flex items-center gap-1"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>طباعة التقرير</span>
            </button>
            <button
              type="button"
              onClick={() =>
                exportCsv(
                  `warehouse-report-${currentTenant.slug}.csv`,
                  ['الفرع', 'الفئة', 'المنتج', 'التباين', 'الباركود', 'أول المدة', 'المشتريات', 'المبيعات', 'التسويات', 'التوالف', 'الرصيد الحالي', 'قيمة الرصيد بالتكلفة', 'خسارة التوالف'],
                  itemRows.map((r) => [
                    r.branchName,
                    r.categoryName,
                    r.productName,
                    r.variantName,
                    r.barcode,
                    r.openingQty,
                    r.purchasedQty,
                    r.soldQty,
                    r.adjustedQty,
                    r.wasteQty,
                    r.endingQty,
                    r.endingCostValue,
                    r.wasteCostValue,
                  ])
                )
              }
              className="px-3 py-1.5 rounded-lg bg-teal-700 text-white font-semibold inline-flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" />
              <span>تصدير CSV</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2.5 px-3">الفرع</th>
                <th className="py-2.5 px-3">المنتج والتباين</th>
                <th className="py-2.5 px-3">أول المدة</th>
                <th className="py-2.5 px-3">مشتريات (+)</th>
                <th className="py-2.5 px-3">مبيعات (-)</th>
                <th className="py-2.5 px-3">تسويات (+/-)</th>
                <th className="py-2.5 px-3">توالف (-)</th>
                <th className="py-2.5 px-3">الرصيد الحالي</th>
                <th className="py-2.5 px-3">القيمة بالتكلفة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {itemRows.map((r) => (
                <tr key={r.key} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                  <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap">{r.branchName}</td>
                  <td className="py-2.5 px-3">
                    <div className="font-bold text-slate-900 dark:text-slate-100">{r.productName}</div>
                    <div className="text-[11px] text-slate-500">
                      {r.variantName} · {r.unitName} · <span className="font-mono-tabular">{r.barcode}</span>
                    </div>
                  </td>
                  <td className="py-2.5 px-3 tabular-nums text-teal-700 dark:text-teal-400">{r.openingQty}</td>
                  <td className="py-2.5 px-3 tabular-nums">{r.purchasedQty}</td>
                  <td className="py-2.5 px-3 tabular-nums">{r.soldQty}</td>
                  <td
                    className={`py-2.5 px-3 tabular-nums font-semibold ${
                      r.adjustedQty < 0 ? 'text-rose-600' : r.adjustedQty > 0 ? 'text-sky-700 dark:text-sky-400' : 'text-slate-400'
                    }`}
                  >
                    {r.adjustedQty > 0 ? `+${r.adjustedQty}` : r.adjustedQty}
                  </td>
                  <td className="py-2.5 px-3 tabular-nums text-rose-600 font-semibold">{r.wasteQty}</td>
                  <td className="py-2.5 px-3 tabular-nums font-bold">{r.endingQty}</td>
                  <td className="py-2.5 px-3 tabular-nums font-bold">{formatMoney(r.endingCostValue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
