import React, { useMemo, useState } from 'react';
import { Boxes, Layers, PackageX } from 'lucide-react';
import type { Invoice, Product, TenantSettings, Unit } from '../../types/pos';
import {
  convertQtyToBase,
  formatStockByVariantUnits,
  isMultiUnitEnabled,
  isProductStockable,
  roundStockQty,
} from '../../utils/variantUnits';

interface MultiUnitStockReportsProps {
  products: Product[];
  units: Unit[];
  invoices: Invoice[];
  settings?: Partial<TenantSettings> | null;
  branchFilter: string;
  formatMoney: (value: number) => string;
}

type ReportSectionTab = 'stock_by_units' | 'sales_by_units' | 'non_stockable_sales';

export const MultiUnitStockReports: React.FC<MultiUnitStockReportsProps> = ({
  products,
  units,
  invoices,
  settings,
  branchFilter,
  formatMoney,
}) => {
  const [activeReport, setActiveReport] = useState<ReportSectionTab>('stock_by_units');
  const [searchQuery, setSearchQuery] = useState('');
  const multiEnabled = isMultiUnitEnabled(settings);

  const unitNameMap = useMemo(
    () => new Map(units.map((u) => [u.id, u.name || u.shortName])),
    [units]
  );

  // 1) الرصيد بوحدات المنتج (stockable products only)
  const stockByUnitsRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const rows: Array<{
      key: string;
      productName: string;
      variantName: string;
      sku: string;
      baseQty: number;
      baseUnitLabel: string;
      formattedUnits: string;
    }> = [];

    for (const p of products) {
      if (!isProductStockable(p)) continue;
      for (const v of p.variants || []) {
        const baseQty = roundStockQty(
          branchFilter === 'all'
            ? Object.values(v.stockByBranch || {}).reduce((s, n) => s + Number(n || 0), 0)
            : Number(v.stockByBranch?.[branchFilter] || 0)
        );
        const baseUnitLabel = unitNameMap.get(v.unitId) || 'وحدة';
        const formattedUnits = formatStockByVariantUnits(baseQty, v, units, settings);
        if (
          q &&
          !p.name.toLowerCase().includes(q) &&
          !v.name.toLowerCase().includes(q) &&
          !(v.sku || '').toLowerCase().includes(q) &&
          !(v.barcode || '').toLowerCase().includes(q)
        ) {
          continue;
        }
        rows.push({
          key: `${p.id}::${v.id}`,
          productName: p.name,
          variantName: v.name,
          sku: v.sku || v.barcode || '',
          baseQty,
          baseUnitLabel,
          formattedUnits,
        });
      }
    }
    return rows;
  }, [branchFilter, products, searchQuery, settings, unitNameMap, units]);

  // 2) المبيعات بالوحدات (all completed invoices, grouped by variant + unit breakdown)
  const salesByUnitsRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const prodMap = new Map(products.map((p) => [p.id, p]));
    const bucket = new Map<
      string,
      {
        key: string;
        productName: string;
        variantName: string;
        baseUnitLabel: string;
        totalQtyBase: number;
        netSales: number;
        unitBreakdown: Map<string, number>;
      }
    >();

    for (const inv of invoices) {
      if (inv.status !== 'completed') continue;
      const sign = inv.type === 'return' ? -1 : 1;
      for (const it of inv.items || []) {
        const prod = prodMap.get(it.productId);
        const variant = prod?.variants.find((vr) => vr.id === it.variantId);
        const baseUnitLabel = variant ? unitNameMap.get(variant.unitId) || it.unitName || 'وحدة' : it.unitName || 'وحدة';
        const itemUnitLabel = multiEnabled
          ? (it.unitId && unitNameMap.get(it.unitId)) || it.unitName || baseUnitLabel
          : baseUnitLabel;
        const qtyBase = it.qtyBase ?? convertQtyToBase(it.qty, it.conversionFactor);
        const key = `${it.productId}::${it.variantId}`;
        const existing = bucket.get(key) || {
          key,
          productName: prod?.name || it.productName,
          variantName: variant?.name || it.variantName,
          baseUnitLabel,
          totalQtyBase: 0,
          netSales: 0,
          unitBreakdown: new Map<string, number>(),
        };
        existing.totalQtyBase = roundStockQty(existing.totalQtyBase + sign * qtyBase);
        existing.netSales += sign * Number(it.lineTotal || 0);
        const prevUnitQty = existing.unitBreakdown.get(itemUnitLabel) || 0;
        const addedUnitQty = multiEnabled ? it.qty : qtyBase;
        existing.unitBreakdown.set(itemUnitLabel, roundStockQty(prevUnitQty + sign * addedUnitQty));
        bucket.set(key, existing);
      }
    }

    return Array.from(bucket.values())
      .filter((r) => {
        if (!q) return true;
        return r.productName.toLowerCase().includes(q) || r.variantName.toLowerCase().includes(q);
      })
      .map((r) => ({
        ...r,
        breakdownText: Array.from(r.unitBreakdown.entries())
          .filter(([, qty]) => Math.abs(qty) > 0.00001)
          .map(([label, qty]) => `${Number.isInteger(qty) ? qty : Number(qty.toFixed(4))} ${label}`)
          .join(' · '),
      }))
      .sort((a, b) => b.netSales - a.netSales);
  }, [invoices, multiEnabled, products, searchQuery, unitNameMap]);

  // 3) الوحدات المُباعة للمنتجات غير المخزنية (ALWAYS visible regardless of enableMultiUnit)
  const nonStockableSalesRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const map = new Map<
      string,
      {
        key: string;
        productName: string;
        variantName: string;
        unitLabel: string;
        soldQty: number;
        invoiceIds: Set<string>;
        netSales: number;
      }
    >();

    // Seed all non-stockable product variants so even zero-sale items are transparently visible
    for (const p of products) {
      if (isProductStockable(p)) continue;
      for (const v of p.variants || []) {
        const key = `${p.id}::${v.id}`;
        map.set(key, {
          key,
          productName: p.name,
          variantName: v.name,
          unitLabel: unitNameMap.get(v.unitId) || 'وحدة',
          soldQty: 0,
          invoiceIds: new Set<string>(),
          netSales: 0,
        });
      }
    }

    for (const inv of invoices) {
      if (inv.status !== 'completed') continue;
      const sign = inv.type === 'return' ? -1 : 1;
      for (const it of inv.items || []) {
        const key = `${it.productId}::${it.variantId}`;
        const row = map.get(key);
        if (!row) continue;
        const qtyBase = it.qtyBase ?? convertQtyToBase(it.qty, it.conversionFactor);
        row.soldQty = roundStockQty(row.soldQty + sign * qtyBase);
        row.netSales += sign * Number(it.lineTotal || 0);
        if (inv.type === 'sale') {
          row.invoiceIds.add(inv.id);
        }
      }
    }

    return Array.from(map.values())
      .filter((r) => {
        if (!q) return true;
        return r.productName.toLowerCase().includes(q) || r.variantName.toLowerCase().includes(q);
      })
      .map((r) => ({
        key: r.key,
        productName: r.productName,
        variantName: r.variantName,
        unitLabel: r.unitLabel,
        soldQty: r.soldQty,
        invoiceCount: r.invoiceIds.size,
        netSales: r.netSales,
      }))
      .sort((a, b) => b.soldQty - a.soldQty);
  }, [invoices, products, searchQuery, unitNameMap]);

  return (
    <div
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
      data-testid="multi-unit-stock-reports"
    >
      <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="tab-stock-by-units"
            onClick={() => setActiveReport('stock_by_units')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
              activeReport === 'stock_by_units'
                ? 'bg-teal-700 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            <Boxes className="w-3.5 h-3.5" />
            الرصيد بوحدات المنتج
          </button>
          <button
            type="button"
            data-testid="tab-sales-by-units"
            onClick={() => setActiveReport('sales_by_units')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
              activeReport === 'sales_by_units'
                ? 'bg-teal-700 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            المبيعات بالوحدات
          </button>
          <button
            type="button"
            data-testid="tab-non-stockable-sales"
            onClick={() => setActiveReport('non_stockable_sales')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
              activeReport === 'non_stockable_sales'
                ? 'bg-violet-700 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            <PackageX className="w-3.5 h-3.5" />
            الوحدات المُباعة للمنتجات غير المخزنية
            <span className="px-1.5 py-0.5 rounded bg-black/10 dark:bg-white/10 text-[10px] tabular-nums">
              {nonStockableSalesRows.length}
            </span>
          </button>
        </div>

        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="بحث باسم المنتج أو التباين..."
          className="w-full sm:w-64 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs"
        />
      </div>

      <div className="overflow-x-auto">
        {activeReport === 'stock_by_units' && (
          <table className="w-full text-xs text-right" data-testid="report-stock-by-units">
            <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500">
              <tr>
                <th className="py-2.5 px-4">المنتج</th>
                <th className="py-2.5 px-4">التباين</th>
                <th className="py-2.5 px-4">الرصيد (الوحدة الأساسية)</th>
                <th className="py-2.5 px-4">الرصيد بجميع الوحدات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {stockByUnitsRows.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-slate-400">
                    لا توجد منتجات مخزنية مطابقة للبحث.
                  </td>
                </tr>
              ) : (
                stockByUnitsRows.map((row) => (
                  <tr key={row.key}>
                    <td className="py-2.5 px-4 font-bold">{row.productName}</td>
                    <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">
                      {row.variantName}
                      {row.sku ? (
                        <span className="text-[10px] text-slate-400 mr-1.5 font-mono-tabular">
                          ({row.sku})
                        </span>
                      ) : null}
                    </td>
                    <td className="py-2.5 px-4 tabular-nums font-semibold">
                      {Number.isInteger(row.baseQty) ? row.baseQty : Number(row.baseQty.toFixed(4))} {row.baseUnitLabel}
                    </td>
                    <td className="py-2.5 px-4 font-bold text-teal-700 dark:text-teal-400">
                      {row.formattedUnits}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}

        {activeReport === 'sales_by_units' && (
          <table className="w-full text-xs text-right" data-testid="report-sales-by-units">
            <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500">
              <tr>
                <th className="py-2.5 px-4">المنتج</th>
                <th className="py-2.5 px-4">التباين</th>
                <th className="py-2.5 px-4">إجمالي المُباع (أساسي)</th>
                <th className="py-2.5 px-4">تفصيل الوحدات المُباعة</th>
                <th className="py-2.5 px-4">صافي المبيعات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {salesByUnitsRows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-400">
                    لا توجد مبيعات مسجلة ضمن النطاق المحدد.
                  </td>
                </tr>
              ) : (
                salesByUnitsRows.map((row) => (
                  <tr key={row.key}>
                    <td className="py-2.5 px-4 font-bold">{row.productName}</td>
                    <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">{row.variantName}</td>
                    <td className="py-2.5 px-4 tabular-nums font-semibold">
                      {Number.isInteger(row.totalQtyBase) ? row.totalQtyBase : Number(row.totalQtyBase.toFixed(4))}{' '}
                      {row.baseUnitLabel}
                    </td>
                    <td className="py-2.5 px-4 font-semibold text-teal-700 dark:text-teal-400">
                      {row.breakdownText || '—'}
                    </td>
                    <td className="py-2.5 px-4 tabular-nums font-bold">{formatMoney(row.netSales)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}

        {activeReport === 'non_stockable_sales' && (
          <table className="w-full text-xs text-right" data-testid="report-non-stockable-sales">
            <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500">
              <tr>
                <th className="py-2.5 px-4">المنتج غير المخزني</th>
                <th className="py-2.5 px-4">التباين</th>
                <th className="py-2.5 px-4">إجمالي الوحدات المُباعة</th>
                <th className="py-2.5 px-4">عدد الفواتير</th>
                <th className="py-2.5 px-4">صافي المبيعات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {nonStockableSalesRows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-400">
                    لا توجد منتجات غير مخزنية مسجلة حالياً.
                  </td>
                </tr>
              ) : (
                nonStockableSalesRows.map((row) => (
                  <tr key={row.key}>
                    <td className="py-2.5 px-4 font-bold">{row.productName}</td>
                    <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">{row.variantName}</td>
                    <td className="py-2.5 px-4 tabular-nums font-bold text-violet-700 dark:text-violet-400">
                      {Number.isInteger(row.soldQty) ? row.soldQty : Number(row.soldQty.toFixed(4))} {row.unitLabel}
                    </td>
                    <td className="py-2.5 px-4 tabular-nums">{row.invoiceCount}</td>
                    <td className="py-2.5 px-4 tabular-nums font-bold">{formatMoney(row.netSales)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
