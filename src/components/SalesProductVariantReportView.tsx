import React, { useMemo, useState } from 'react';
import { Calendar, Download, Printer, RotateCcw, Search, User } from 'lucide-react';
import { exportCsv, usePos } from '../context/PosContext';
import { formatDateTimeEn } from '../utils/formatters';
import { printDocument } from '../utils/print';
import { resolveInvoiceCategory, getInvoiceCategoryLabel } from '../services/printTemplates';
import { SearchablePicker, type SearchableOption } from './ui/SearchablePicker';
import type { Category, InvoiceCategory } from '../types/pos';

export const SalesProductVariantReportView: React.FC = () => {
  const {
    currentTenant,
    branches,
    currentBranch,
    warehouses,
    customers,
    salesReps,
    users,
    isSuperAdmin,
    canAccessRecord,
    categories,
    products,
    invoices,
    formatMoney,
  } = usePos();

  const [search, setSearch] = useState('');
  const [branchFilter, setBranchFilter] = useState(!isSuperAdmin ? currentBranch.id : 'all');
  const effectiveBranchFilter = isSuperAdmin ? branchFilter : currentBranch.id;
  const [warehouseFilter, setWarehouseFilter] = useState('all');
  const [mainCategoryFilter, setMainCategoryFilter] = useState('all');
  const [subCategoryFilter, setSubCategoryFilter] = useState('all');
  const [userFilter, setUserFilter] = useState('all');
  const [customerFilter, setCustomerFilter] = useState('all');
  const [salesRepFilter, setSalesRepFilter] = useState('all');
  const [invoiceTypeFilter, setInvoiceTypeFilter] = useState<'all' | 'sale' | 'return'>('all');
  const [paymentCategoryFilter, setPaymentCategoryFilter] = useState<'all' | InvoiceCategory>('all');
  const [profitFilter, setProfitFilter] = useState<'all' | 'profitable' | 'loss' | 'has_returns'>('all');
  const [dateRange, setDateRange] = useState<'all' | 'today' | '7d' | '30d' | 'custom'>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortBy, setSortBy] = useState<'revenue_desc' | 'qty_desc' | 'profit_desc' | 'margin_desc' | 'name_asc'>('revenue_desc');

  // Merge user directory with any historical invoice userNames
  const userOptions = useMemo(() => {
    const map = new Map<string, string>();
    users.forEach((u) => map.set(u.id, u.name));
    invoices.forEach((inv) => {
      if (inv.userId && !map.has(inv.userId)) {
        map.set(inv.userId, inv.userName || inv.userId);
      }
    });
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [invoices, users]);

  const scopedWarehouses = useMemo(
    () =>
      warehouses.filter(
        (w) => effectiveBranchFilter === 'all' || w.branchId === effectiveBranchFilter
      ),
    [effectiveBranchFilter, warehouses]
  );

  const categoryById = useMemo(() => {
    const map = new Map<string, Category>();
    for (const c of categories) map.set(c.id, c);
    return map;
  }, [categories]);

  const getRootCategoryId = (categoryId: string): string => {
    let curr = categoryById.get(categoryId);
    const visited = new Set<string>();
    while (curr?.parentId && !visited.has(curr.id)) {
      visited.add(curr.id);
      const parent = categoryById.get(curr.parentId);
      if (!parent) break;
      curr = parent;
    }
    return curr?.id || '';
  };

  const getDescendantCategoryIds = (rootId: string): Set<string> => {
    const result = new Set<string>([rootId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const c of categories) {
        if (c.parentId && result.has(c.parentId) && !result.has(c.id)) {
          result.add(c.id);
          changed = true;
        }
      }
    }
    return result;
  };

  const mainCategoryOptions = useMemo<SearchableOption[]>(() => {
    const mains = categories.filter((c) => !c.parentId);
    return [
      { value: 'all', label: 'كل الفئات الرئيسية' },
      ...mains.map((c) => ({
        value: c.id,
        label: c.name,
      })),
    ];
  }, [categories]);

  const subCategoryOptions = useMemo<SearchableOption[]>(() => {
    const allowedIds =
      mainCategoryFilter === 'all' ? null : getDescendantCategoryIds(mainCategoryFilter);
    const subs = categories.filter((c) => {
      if (!c.parentId) return false;
      if (allowedIds) return allowedIds.has(c.id) && c.id !== mainCategoryFilter;
      return true;
    });
    return [
      { value: 'all', label: 'كل الفئات الفرعية' },
      ...subs.map((c) => ({
        value: c.id,
        label: c.name,
        sublabel:
          mainCategoryFilter === 'all' && c.parentId
            ? categoryById.get(c.parentId)?.name
            : undefined,
      })),
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categories, categoryById, mainCategoryFilter]);

  const handleMainCategoryChange = (nextVal: string) => {
    const normalized = nextVal || 'all';
    setMainCategoryFilter(normalized);
    if (normalized === 'all') {
      return;
    }
    if (subCategoryFilter !== 'all') {
      const descendants = getDescendantCategoryIds(normalized);
      if (!descendants.has(subCategoryFilter) || subCategoryFilter === normalized) {
        setSubCategoryFilter('all');
      }
    }
  };

  const hasActiveFilters =
    Boolean(search.trim()) ||
    warehouseFilter !== 'all' ||
    mainCategoryFilter !== 'all' ||
    subCategoryFilter !== 'all' ||
    userFilter !== 'all' ||
    customerFilter !== 'all' ||
    salesRepFilter !== 'all' ||
    invoiceTypeFilter !== 'all' ||
    paymentCategoryFilter !== 'all' ||
    profitFilter !== 'all' ||
    dateRange !== 'all' ||
    Boolean(dateFrom) ||
    Boolean(dateTo) ||
    (isSuperAdmin && branchFilter !== 'all');

  const resetFilters = () => {
    setSearch('');
    if (isSuperAdmin) setBranchFilter('all');
    setWarehouseFilter('all');
    setMainCategoryFilter('all');
    setSubCategoryFilter('all');
    setUserFilter('all');
    setCustomerFilter('all');
    setSalesRepFilter('all');
    setInvoiceTypeFilter('all');
    setPaymentCategoryFilter('all');
    setProfitFilter('all');
    setDateRange('all');
    setDateFrom('');
    setDateTo('');
  };

  const isInRange = (isoDate: string, invDate?: string) => {
    const dateKey = (invDate || isoDate).slice(0, 10);
    if (dateRange === 'custom' || dateFrom || dateTo) {
      if (dateFrom && dateKey < dateFrom) return false;
      if (dateTo && dateKey > dateTo) return false;
      return true;
    }
    if (dateRange === 'all') return true;
    const ts = new Date(isoDate).getTime();
    if (dateRange === 'today') return new Date(isoDate).toDateString() === new Date().toDateString();
    const days = dateRange === '7d' ? 7 : 30;
    return Date.now() - ts <= days * 86400000;
  };

  const matchedInvoicesCount = useMemo(() => {
    return invoices.filter((i) => {
      if (i.status !== 'completed') return false;
      if (!canAccessRecord(i)) return false;
      if (effectiveBranchFilter !== 'all' && i.branchId !== effectiveBranchFilter) return false;
      if (warehouseFilter !== 'all' && i.warehouseId !== warehouseFilter) return false;
      if (userFilter !== 'all' && i.userId !== userFilter) return false;
      if (customerFilter !== 'all' && (i.customerId || '__cash__') !== customerFilter) return false;
      if (salesRepFilter !== 'all' && (i.salesRepId || '__none__') !== salesRepFilter) return false;
      if (invoiceTypeFilter !== 'all' && i.type !== invoiceTypeFilter) return false;
      if (paymentCategoryFilter !== 'all' && resolveInvoiceCategory(i) !== paymentCategoryFilter) return false;
      if (!isInRange(i.createdAt, i.invoiceDate)) return false;
      return true;
    }).length;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    canAccessRecord,
    customerFilter,
    dateFrom,
    dateRange,
    dateTo,
    effectiveBranchFilter,
    invoiceTypeFilter,
    invoices,
    paymentCategoryFilter,
    salesRepFilter,
    userFilter,
    warehouseFilter,
  ]);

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

    const completed = invoices.filter((i) => {
      if (i.status !== 'completed') return false;
      if (!canAccessRecord(i)) return false;
      if (effectiveBranchFilter !== 'all' && i.branchId !== effectiveBranchFilter) return false;
      if (warehouseFilter !== 'all' && i.warehouseId !== warehouseFilter) return false;
      if (userFilter !== 'all' && i.userId !== userFilter) return false;
      if (customerFilter !== 'all' && (i.customerId || '__cash__') !== customerFilter) return false;
      if (salesRepFilter !== 'all' && (i.salesRepId || '__none__') !== salesRepFilter) return false;
      if (invoiceTypeFilter !== 'all' && i.type !== invoiceTypeFilter) return false;
      if (paymentCategoryFilter !== 'all' && resolveInvoiceCategory(i) !== paymentCategoryFilter) return false;
      if (!isInRange(i.createdAt, i.invoiceDate)) return false;
      return true;
    });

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
    const allowedByMain =
      mainCategoryFilter === 'all' ? null : getDescendantCategoryIds(mainCategoryFilter);
    const allowedBySub =
      subCategoryFilter === 'all' ? null : getDescendantCategoryIds(subCategoryFilter);

    const list = Array.from(map.values())
      .map((r) => {
        const profit = r.revenue - r.cost;
        const margin = r.revenue !== 0 ? (profit / r.revenue) * 100 : 0;
        const avgPrice = r.netQty !== 0 ? r.revenue / r.netQty : 0;
        const mainCategoryId = r.categoryId ? getRootCategoryId(r.categoryId) : '';
        return { ...r, mainCategoryId, profit, margin, avgPrice };
      })
      .filter((r) => {
        if (allowedByMain && !allowedByMain.has(r.categoryId)) {
          return false;
        }
        if (allowedBySub && !allowedBySub.has(r.categoryId)) {
          return false;
        }
        if (profitFilter === 'profitable' && r.profit <= 0) return false;
        if (profitFilter === 'loss' && r.profit >= 0) return false;
        if (profitFilter === 'has_returns' && r.returnedQty <= 0) return false;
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    canAccessRecord,
    categories,
    categoryById,
    customerFilter,
    dateFrom,
    dateRange,
    dateTo,
    effectiveBranchFilter,
    invoiceTypeFilter,
    invoices,
    mainCategoryFilter,
    paymentCategoryFilter,
    products,
    profitFilter,
    salesRepFilter,
    search,
    sortBy,
    subCategoryFilter,
    userFilter,
    warehouseFilter,
  ]);

  const totals = useMemo(() => {
    const soldQty = rows.reduce((s, r) => s + r.soldQty, 0);
    const returnedQty = rows.reduce((s, r) => s + r.returnedQty, 0);
    const netQty = rows.reduce((s, r) => s + r.netQty, 0);
    const revenue = rows.reduce((s, r) => s + r.revenue, 0);
    const cost = rows.reduce((s, r) => s + r.cost, 0);
    const profit = revenue - cost;
    const margin = revenue !== 0 ? (profit / revenue) * 100 : 0;
    return { soldQty, returnedQty, netQty, revenue, cost, profit, margin };
  }, [rows]);

  const activeUserLabel =
    userFilter === 'all' ? 'جميع المستخدمين' : userOptions.find((u) => u.id === userFilter)?.name || userFilter;

  return (
    <div className="space-y-5">
      {/* Print Header */}
      <div className="hidden print:block border-b border-slate-300 pb-3 mb-4 text-xs">
        <div className="text-lg font-bold">{currentTenant.name} — تقرير مبيعات الكميات والقيم على مستوى المنتج والتباين</div>
        <div className="text-slate-600 mt-1 space-x-2 space-x-reverse">
          <span>تاريخ الطباعة: {formatDateTimeEn(new Date())}</span>
          <span>· المستخدم: {activeUserLabel}</span>
          <span>· الفواتير المطابقة: {matchedInvoicesCount}</span>
          <span>· التباينات: {rows.length}</span>
          {dateFrom && <span>· من: {dateFrom}</span>}
          {dateTo && <span>· إلى: {dateTo}</span>}
          {mainCategoryFilter !== 'all' && (
            <span>· الفئة الرئيسية: {categoryById.get(mainCategoryFilter)?.name || mainCategoryFilter}</span>
          )}
          {subCategoryFilter !== 'all' && (
            <span>· الفئة الفرعية: {categoryById.get(subCategoryFilter)?.name || subCategoryFilter}</span>
          )}
          {paymentCategoryFilter !== 'all' && <span>· السداد: {getInvoiceCategoryLabel(paymentCategoryFilter)}</span>}
        </div>
      </div>

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            تقرير مبيعات الكميات والقيم على مستوى المنتج والتباين
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            تحليل مفصل للكميات المباعة والمرتجعات والإيرادات الصافية بعد الخصم وهوامش الربح حسب المستخدم والفرع والمخزن والعميل
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => printDocument()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>طباعة التقرير</span>
          </button>
          <button
            type="button"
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
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>تصدير CSV</span>
          </button>
        </div>
      </div>

      {/* Comprehensive Filters Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs no-print">
        {/* Row 1: Search, User (highlighted), Branch, Warehouse, Category */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
          <div className="relative lg:col-span-3">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث بالمنتج أو التباين أو الباركود..."
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-8 pl-3 py-2"
            />
          </div>

          <div className="relative lg:col-span-3">
            <User className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <select
              value={userFilter}
              onChange={(e) => setUserFilter(e.target.value)}
              aria-label="تصفية حسب المستخدم"
              className="w-full rounded-lg border border-teal-300 dark:border-teal-800 bg-teal-50/60 dark:bg-teal-950/30 pr-8 pl-2.5 py-2 font-semibold text-teal-900 dark:text-teal-200"
            >
              <option value="all">كل المستخدمين / الكاشيرات</option>
              {userOptions.map((u) => (
                <option key={u.id} value={u.id}>
                  المستخدم: {u.name}
                </option>
              ))}
            </select>
          </div>

          {isSuperAdmin && (
            <select
              value={branchFilter}
              onChange={(e) => {
                setBranchFilter(e.target.value);
                setWarehouseFilter('all');
              }}
              className="lg:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2"
            >
              <option value="all">جميع الفروع</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
          )}

          <select
            value={warehouseFilter}
            onChange={(e) => setWarehouseFilter(e.target.value)}
            className="lg:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2"
          >
            <option value="all">كل المخازن</option>
            {scopedWarehouses.map((w) => (
              <option key={w.id} value={w.id}>{w.name}</option>
            ))}
          </select>

          <SearchablePicker
            options={mainCategoryOptions}
            value={mainCategoryFilter}
            onChange={handleMainCategoryChange}
            placeholder="كل الفئات الرئيسية"
            searchPlaceholder="ابحث في الفئات الرئيسية..."
            clearable={mainCategoryFilter !== 'all'}
            className="lg:col-span-2"
          />
        </div>

        {/* Row 1.5: Cascading Sub Category filter */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
          <SearchablePicker
            label="الفئة الفرعية"
            options={subCategoryOptions}
            value={subCategoryFilter}
            onChange={(val) => setSubCategoryFilter(val || 'all')}
            placeholder="كل الفئات الفرعية"
            searchPlaceholder="ابحث في الفئات الفرعية..."
            clearable={subCategoryFilter !== 'all'}
            className="lg:col-span-2"
          />
          <div className="lg:col-span-4 flex items-end">
            {mainCategoryFilter !== 'all' && subCategoryOptions.length <= 1 && (
              <span className="text-[11px] text-slate-400 pb-2">
                لا توجد فئات فرعية تحت الفئة الرئيسية المختارة.
              </span>
            )}
          </div>
        </div>

        {/* Row 2: Invoice Type, Payment Category, Customer, Sales Rep, Profit Status, Sort */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
          <select
            value={invoiceTypeFilter}
            onChange={(e) => setInvoiceTypeFilter(e.target.value as typeof invoiceTypeFilter)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2"
          >
            <option value="all">المبيعات والمرتجعات معاً</option>
            <option value="sale">المبيعات فقط</option>
            <option value="return">المرتجعات فقط</option>
          </select>

          <select
            value={paymentCategoryFilter}
            onChange={(e) => setPaymentCategoryFilter(e.target.value as typeof paymentCategoryFilter)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2"
          >
            <option value="all">كل طرق السداد</option>
            <option value="cash">فواتير نقدية</option>
            <option value="credit">فواتير آجلة</option>
            <option value="cash_under_collection">نقدي تحت التحصيل</option>
          </select>

          <select
            value={customerFilter}
            onChange={(e) => setCustomerFilter(e.target.value)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2"
          >
            <option value="all">كل العملاء</option>
            <option value="__cash__">عميل نقدي (عام)</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>

          <select
            value={salesRepFilter}
            onChange={(e) => setSalesRepFilter(e.target.value)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2"
          >
            <option value="all">كل المناديب</option>
            <option value="__none__">بدون مندوب</option>
            {salesReps.map((r) => (
              <option key={r.id} value={r.id}>{r.name}</option>
            ))}
          </select>

          <select
            value={profitFilter}
            onChange={(e) => setProfitFilter(e.target.value as typeof profitFilter)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2"
          >
            <option value="all">كل الأصناف (ربحية)</option>
            <option value="profitable">مربحة فقط</option>
            <option value="loss">خاسرة فقط</option>
            <option value="has_returns">بها مرتجعات فقط</option>
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2"
          >
            <option value="revenue_desc">فرز: الأعلى قيمة</option>
            <option value="qty_desc">فرز: الأعلى كمية</option>
            <option value="profit_desc">فرز: الأعلى ربحاً</option>
            <option value="margin_desc">فرز: الأعلى هامش ربح %</option>
            <option value="name_asc">فرز: الاسم (أ - ي)</option>
          </select>
        </div>

        {/* Row 3: Quick Date Presets + Custom From/To + Reset */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2.5 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden bg-slate-50 dark:bg-slate-950">
              {(
                [
                  { id: 'all', label: 'الكل' },
                  { id: 'today', label: 'اليوم' },
                  { id: '7d', label: '7 أيام' },
                  { id: '30d', label: '30 يوماً' },
                ] as const
              ).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    setDateRange(preset.id);
                    setDateFrom('');
                    setDateTo('');
                  }}
                  className={`px-2.5 py-1.5 font-semibold whitespace-nowrap ${
                    dateRange === preset.id && !dateFrom && !dateTo
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="text-slate-500">من:</span>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setDateRange('custom');
                }}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 tabular-nums"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-slate-500">إلى:</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setDateRange('custom');
                }}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 tabular-nums"
              />
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="text-[11px] text-slate-500 tabular-nums">
              {matchedInvoicesCount} فاتورة · {rows.length} تباين
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>إعادة ضبط</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">صافي الوحدات المباعة</div>
          <div className="text-xl font-bold tabular-nums mt-1">{totals.netQty}</div>
          <div className="text-[11px] text-slate-400 tabular-nums mt-0.5">
            مباع: {totals.soldQty} · مرتجع: {totals.returnedQty}
          </div>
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
          <div
            className={`text-xl font-bold tabular-nums mt-1 ${
              totals.profit < 0 ? 'text-rose-600' : 'text-teal-700 dark:text-teal-400'
            }`}
          >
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
                    <td
                      className={`py-2.5 px-3 tabular-nums font-bold ${
                        r.profit < 0 ? 'text-rose-600' : 'text-teal-700 dark:text-teal-400'
                      }`}
                    >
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
