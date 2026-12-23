import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileSpreadsheet,
  Lock,
  Printer,
  Receipt,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { exportCsv, usePos } from '../context/PosContext';
import {
  getInvoiceCategoryLabel,
  isMandatoryA4Category,
  resolveEffectivePrintFormat,
  resolveInvoiceCategory,
} from '../services/printTemplates';
import { Invoice, InvoiceCategory, InvoicePrintFormat, Shift } from '../types/pos';
import { InvoicePrintDocument } from './InvoicePrintDocument';
import { ZReportModal } from './ZReportModal';
import { formatDateEn, formatDateTimeEn, formatTimeEn } from '../utils/formatters';
import { classifyPaymentMethodType } from '../utils/accountingEngine';
import { isOnlineInvoicePaid } from '../utils/storeHelpers';
import { printDocument } from '../utils/print';

type InvoicesShiftsTab = 'invoices' | 'shifts' | 'zreports';

export const InvoicesShiftsView: React.FC = () => {
  const {
    currentTenant,
    branches,
    currentBranch,
    invoices,
    shifts,
    expenses,
    paymentMethods,
    customers,
    salesReps,
    currentUser,
    isSuperAdmin,
    isBranchManager,
    isSalesRep,
    linkedSalesRepId,
    canAccessShift,
    canAccessRecord,
    can,
    formatMoney,
    deleteOrVoidInvoice,
    collectInvoice,
    closeShift,
    activeSubTab,
    setActiveSubTab,
    navigateTo,
  } = usePos();

  const [tab, setTab] = useState<InvoicesShiftsTab>('invoices');

  useEffect(() => {
    if (activeSubTab === 'invoices' || activeSubTab === 'shifts' || activeSubTab === 'zreports') {
      setTab(activeSubTab);
    }
  }, [activeSubTab]);

  const switchTab = (next: InvoicesShiftsTab) => {
    setTab(next);
    setActiveSubTab(next);
  };

  // Shared & Tab-specific filters
  const [search, setSearch] = useState('');
  const [branchFilter, setBranchFilter] = useState(
    !isSuperAdmin ? currentBranch.id : 'all'
  );
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [invoiceTypeFilter, setInvoiceTypeFilter] = useState<'all' | 'sale' | 'return'>('all');
  const [invoiceCategoryFilter, setInvoiceCategoryFilter] = useState<'all' | InvoiceCategory>('all');
  const [collectionFilter, setCollectionFilter] = useState<'all' | 'collected' | 'uncollected'>('all');
  const [salesRepFilter, setSalesRepFilter] = useState<string>('all');
  const [invoiceStatusFilter, setInvoiceStatusFilter] = useState<'all' | 'completed' | 'held' | 'voided'>('all');
  const [invoiceSort, setInvoiceSort] = useState<'newest' | 'oldest' | 'amount_desc' | 'amount_asc'>('newest');
  const [shiftStatusFilter, setShiftStatusFilter] = useState<'all' | 'open' | 'closed'>('all');

  // Modals & confirmations
  const [confirmVoidId, setConfirmVoidId] = useState<string | null>(null);
  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);
  const [previewPrintFormat, setPreviewPrintFormat] = useState<InvoicePrintFormat>('thermal');
  const [inspectShift, setInspectShift] = useState<{ shift: Shift; mode: 'view' | 'close' } | null>(null);
  const [collectingInvoice, setCollectingInvoice] = useState<Invoice | null>(null);
  const [collectChannel, setCollectChannel] = useState<'cash' | 'bank'>('cash');
  const [collectAmount, setCollectAmount] = useState('');
  const [collectNotes, setCollectNotes] = useState('');
  const [collectDate, setCollectDate] = useState(() => new Date().toISOString().slice(0, 10));

  // Selected shift for Z-Reports Tab
  const [selectedZShiftId, setSelectedZShiftId] = useState<string>('');
  const [zClosingCashInput, setZClosingCashInput] = useState('');
  const [zClosingBusy, setZClosingBusy] = useState(false);

  useEffect(() => {
    if (previewInvoice) {
      const cat = resolveInvoiceCategory(previewInvoice);
      setPreviewPrintFormat(
        resolveEffectivePrintFormat(currentTenant.settings, cat, previewInvoice.printFormat)
      );
    }
  }, [currentTenant.settings, previewInvoice]);

  const effectiveBranchFilter = isSuperAdmin ? branchFilter : currentBranch.id;

  const effectiveSalesRepFilter = isSalesRep ? linkedSalesRepId || '__none__' : salesRepFilter;

  const scopedInvoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    const fromTime = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
    const toTime = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() : null;

    const list = invoices.filter((inv) => {
      const cust = inv.customerId ? customers.find((c) => c.id === inv.customerId) : undefined;
      if (
        !canAccessRecord({
          userId: inv.userId,
          branchId: inv.branchId,
          salesRepId: inv.salesRepId || cust?.salesRepId,
          customerId: inv.customerId || undefined,
        })
      ) {
        return false;
      }
      if (effectiveBranchFilter !== 'all' && inv.branchId !== effectiveBranchFilter) return false;
      if (invoiceTypeFilter !== 'all' && inv.type !== invoiceTypeFilter) return false;
      if (invoiceStatusFilter !== 'all' && inv.status !== invoiceStatusFilter) return false;

      const cat = resolveInvoiceCategory(inv);
      if (invoiceCategoryFilter !== 'all' && cat !== invoiceCategoryFilter) return false;

      if (effectiveSalesRepFilter !== 'all') {
        const repId = inv.salesRepId || cust?.salesRepId || 'unassigned';
        if (repId !== effectiveSalesRepFilter) return false;
      }

      const collectedAmt = Number(inv.collectedAmount ?? (cat === 'cash' ? inv.netTotal : 0));
      const isCollected = cat === 'cash' || inv.collectionStatus === 'collected' || collectedAmt >= inv.netTotal - 0.001;
      if (collectionFilter === 'collected' && !isCollected) return false;
      if (collectionFilter === 'uncollected' && isCollected) return false;

      const t = new Date(inv.createdAt).getTime();
      if (fromTime !== null && t < fromTime) return false;
      if (toTime !== null && t > toTime) return false;

      if (!q) return true;
      return (
        inv.invoiceNumber.toLowerCase().includes(q) ||
        (inv.offlineInvoiceNumber || '').toLowerCase().includes(q) ||
        (inv.customerName || '').toLowerCase().includes(q) ||
        (inv.salesRepName || '').toLowerCase().includes(q) ||
        inv.userName.toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      switch (invoiceSort) {
        case 'oldest':
          return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        case 'amount_desc':
          return b.netTotal - a.netTotal;
        case 'amount_asc':
          return a.netTotal - b.netTotal;
        case 'newest':
        default:
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
    });
  }, [
    canAccessRecord,
    collectionFilter,
    customers,
    dateFrom,
    dateTo,
    effectiveBranchFilter,
    effectiveSalesRepFilter,
    invoiceCategoryFilter,
    invoiceSort,
    invoiceStatusFilter,
    invoiceTypeFilter,
    invoices,
    search,
  ]);

  const invoiceStats = useMemo(() => {
    const valid = scopedInvoices.filter((i) => i.status === 'completed');
    const sales = valid.filter((i) => i.type === 'sale').reduce((s, i) => s + i.netTotal, 0);
    const totalDiscounts = valid.filter((i) => i.type === 'sale').reduce((s, i) => s + i.discount, 0);
    const returns = valid.filter((i) => i.type === 'return').reduce((s, i) => s + i.netTotal, 0);
    return {
      count: scopedInvoices.length,
      sales,
      totalDiscounts,
      returns,
      net: sales - returns,
    };
  }, [scopedInvoices]);

  const scopedShifts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const fromTime = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
    const toTime = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() : null;

    return [...shifts]
      .filter((s) => {
        if (!canAccessShift(s)) return false;
        if (effectiveBranchFilter !== 'all' && s.branchId !== effectiveBranchFilter) return false;
        if (shiftStatusFilter !== 'all' && s.status !== shiftStatusFilter) return false;

        const t = new Date(s.openedAt).getTime();
        if (fromTime !== null && t < fromTime) return false;
        if (toTime !== null && t > toTime) return false;

        if (!q) return true;
        const bName = branches.find((b) => b.id === s.branchId)?.name || '';
        return (
          s.id.toLowerCase().includes(q) ||
          s.userName.toLowerCase().includes(q) ||
          bName.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => new Date(b.openedAt).getTime() - new Date(a.openedAt).getTime());
  }, [branches, canAccessShift, dateFrom, dateTo, effectiveBranchFilter, search, shiftStatusFilter, shifts]);

  const shiftStats = useMemo(() => {
    const openCount = scopedShifts.filter((s) => s.status === 'open').length;
    const totalSales = scopedShifts.reduce((sum, s) => sum + s.totalSales, 0);
    const totalVariance = scopedShifts
      .filter((s) => s.closingCash !== null)
      .reduce((sum, s) => sum + ((s.closingCash ?? 0) - s.expectedCash), 0);
    return {
      count: scopedShifts.length,
      openCount,
      totalSales,
      totalVariance,
    };
  }, [scopedShifts]);

  // Keep selectedZShiftId valid
  useEffect(() => {
    if (scopedShifts.length > 0 && !scopedShifts.some((s) => s.id === selectedZShiftId)) {
      setSelectedZShiftId(scopedShifts[0].id);
    }
  }, [scopedShifts, selectedZShiftId]);

  const selectedZShift = useMemo(
    () => scopedShifts.find((s) => s.id === selectedZShiftId) || scopedShifts[0] || null,
    [scopedShifts, selectedZShiftId]
  );

  useEffect(() => {
    if (selectedZShift) {
      setZClosingCashInput(selectedZShift.expectedCash.toFixed(currentTenant.settings.decimals));
    }
  }, [currentTenant.settings.decimals, selectedZShift]);

  const zReportData = useMemo(() => {
    if (!selectedZShift) return null;
    const shiftInvoices = invoices.filter(
      (i) => i.shiftId === selectedZShift.id && i.branchId === selectedZShift.branchId && i.status === 'completed'
    );
    const saleInvoices = shiftInvoices.filter((i) => i.type === 'sale');
    const financialSaleInvoices = saleInvoices.filter(isOnlineInvoicePaid);
    const returnInvoices = shiftInvoices.filter((i) => i.type === 'return');
    const financialInvoices = [...financialSaleInvoices, ...returnInvoices];

    const grossSales = financialSaleInvoices.reduce((s, i) => s + i.subtotal, 0);
    const totalDiscounts = financialSaleInvoices.reduce((s, i) => s + i.discount, 0);
    const totalTax = financialSaleInvoices.reduce((s, i) => s + i.tax, 0);
    const netSales = financialSaleInvoices.reduce((s, i) => s + i.netTotal, 0);
    const totalReturns = returnInvoices.reduce((s, i) => s + i.netTotal, 0);
    const netAfterReturns = netSales - totalReturns;
    const avgTicket = financialSaleInvoices.length > 0 ? netSales / financialSaleInvoices.length : 0;

    const pmMap = new Map<string, { name: string; sales: number; returns: number; count: number }>();
    for (const pm of paymentMethods) {
      pmMap.set(pm.id, { name: pm.name, sales: 0, returns: 0, count: 0 });
    }
    for (const inv of financialInvoices) {
      for (const p of inv.payments) {
        const entry = pmMap.get(p.paymentMethodId) || { name: p.methodName, sales: 0, returns: 0, count: 0 };
        if (inv.type === 'sale') entry.sales += p.amount;
        else entry.returns += p.amount;
        entry.count += 1;
        pmMap.set(p.paymentMethodId, entry);
      }
    }

    const shiftExpenses = expenses.filter((e) => e.shiftId === selectedZShift.id && e.branchId === selectedZShift.branchId);
    const cashSales = Array.from(pmMap.entries())
      .filter(([pmId, v]) => classifyPaymentMethodType(pmId, v.name, paymentMethods) === 'cash')
      .reduce((s, [, v]) => s + v.sales - v.returns, 0);
    const creditSales = Array.from(pmMap.entries())
      .filter(([pmId, v]) => classifyPaymentMethodType(pmId, v.name, paymentMethods) === 'credit')
      .reduce((s, [, v]) => s + v.sales - v.returns, 0);
    const underCollectionSales = Array.from(pmMap.entries())
      .filter(([pmId, v]) => classifyPaymentMethodType(pmId, v.name, paymentMethods) === 'under_collection')
      .reduce((s, [, v]) => s + v.sales - v.returns, 0);

    const onlineInvoices = saleInvoices.filter((i) => i.isOnlineOrder);
    const onlineTotal = onlineInvoices.reduce((s, i) => s + i.netTotal, 0);
    const onlinePaidTotal = onlineInvoices
      .filter((i) => i.onlinePaymentStatus === 'paid')
      .reduce((s, i) => s + i.netTotal, 0);
    const onlineUnpaidTotal = onlineTotal - onlinePaidTotal;
    const onlineByStatus: Record<'paid' | 'pending' | 'cod', { count: number; total: number }> = {
      paid: { count: 0, total: 0 },
      pending: { count: 0, total: 0 },
      cod: { count: 0, total: 0 },
    };
    const onlineByMethod = new Map<string, { name: string; count: number; total: number }>();
    for (const inv of onlineInvoices) {
      const st = inv.onlinePaymentStatus || 'cod';
      onlineByStatus[st].count += 1;
      onlineByStatus[st].total += inv.netTotal;
      const mKey = inv.onlinePaymentMethod || inv.payments[0]?.methodName || 'أونلاين';
      const entry = onlineByMethod.get(mKey) || { name: mKey, count: 0, total: 0 };
      entry.count += 1;
      entry.total += inv.netTotal;
      onlineByMethod.set(mKey, entry);
    }

    return {
      saleCount: financialSaleInvoices.length,
      returnCount: returnInvoices.length,
      grossSales,
      totalDiscounts,
      totalTax,
      netSales,
      totalReturns,
      netAfterReturns,
      avgTicket,
      cashSales,
      creditSales,
      underCollectionSales,
      shiftExpenses,
      paymentBreakdown: Array.from(pmMap.values()).filter((v) => v.count > 0 || v.sales > 0),
      onlineCount: onlineInvoices.length,
      onlineTotal,
      onlinePaidTotal,
      onlineUnpaidTotal,
      onlineInvoices,
      onlineByStatus,
      onlineByMethod: Array.from(onlineByMethod.values()),
    };
  }, [expenses, invoices, paymentMethods, selectedZShift]);

  const isAnyModalOpen = Boolean(previewInvoice || inspectShift || collectingInvoice);

  return (
    <div className="space-y-5">
      {/* Print Header when printing main view */}
      {!isAnyModalOpen && (
        <div className="hidden print:block border-b border-slate-300 pb-3 mb-4 text-xs">
          <div className="flex items-center gap-3">
            {currentTenant.settings.logoDataUrl && (
              <img
                src={currentTenant.settings.logoDataUrl}
                alt={currentTenant.name}
                className="w-12 h-12 object-contain shrink-0"
              />
            )}
            <div>
              <div className="text-lg font-bold">
                {currentTenant.name} —{' '}
                {tab === 'invoices'
                  ? 'سجل الفواتير والمرتجعات'
                  : tab === 'shifts'
                    ? 'سجل الورديات وجرد الصناديق'
                    : `تقرير Z-Report التفصيلي (${selectedZShift?.id || ''})`}
              </div>
              {(currentTenant.settings.companyTaxNumber || currentTenant.settings.companyPhone || currentTenant.settings.companyAddress) && (
                <div className="text-[11px] text-slate-500 flex flex-wrap gap-3 mt-0.5">
                  {currentTenant.settings.companyAddress && <span>{currentTenant.settings.companyAddress}</span>}
                  {currentTenant.settings.companyPhone && <span>هاتف: {currentTenant.settings.companyPhone}</span>}
                  {currentTenant.settings.companyTaxNumber && <span>الرقم الضريبي: {currentTenant.settings.companyTaxNumber}</span>}
                </div>
              )}
              <div className="text-slate-600 mt-1 flex flex-wrap gap-4">
                <span>تاريخ الطباعة: {formatDateTimeEn(new Date())}</span>
                {(dateFrom || dateTo) && (
                  <span>
                    الفترة: {dateFrom || 'البداية'} إلى {dateTo || 'الآن'}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Main Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            {tab === 'invoices' ? 'متابعة الفواتير' : tab === 'shifts' ? 'إدارة الورديات' : 'تقارير Z-Report'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {tab === 'invoices'
              ? 'متابعة وتدقيق فواتير البيع والمرتجعات وطباعة وتصدير الإيصالات'
              : tab === 'shifts'
              ? 'إدارة ومراقبة الورديات المفتوحة والمغلقة وأرصدة الصناديق النقدية'
              : 'استخراج وطباعة تقارير Z-Report الإحصائية لإغلاق الورديات اليومية'}
          </p>
        </div>
        {tab === 'invoices' && can('pos.return') && (
          <button
            type="button"
            onClick={() => navigateTo('sales_returns', 'create')}
            className="px-3.5 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>فاتورة مرتجع مبيعات</span>
          </button>
        )}
      </div>

      {/* =========================================================
          TAB 1: متابعة الفواتير
         ========================================================= */}
      {tab === 'invoices' && (
        <div className={isAnyModalOpen ? 'space-y-5 no-print' : 'space-y-5'}>
          {/* KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">عدد الفواتير</div>
              <div className="text-xl font-bold tabular-nums mt-1">{invoiceStats.count}</div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">إجمالي المبيعات المكتملة</div>
              <div className="text-xl font-bold tabular-nums mt-1 text-teal-700 dark:text-teal-400">
                {formatMoney(invoiceStats.sales)}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">إجمالي الخصومات</div>
              <div className="text-xl font-bold tabular-nums mt-1 text-amber-600">
                -{formatMoney(invoiceStats.totalDiscounts)}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">المرتجعات</div>
              <div className="text-xl font-bold tabular-nums mt-1 text-rose-600">
                {formatMoney(invoiceStats.returns)}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">صافي المبيعات</div>
              <div className="text-xl font-bold tabular-nums mt-1">{formatMoney(invoiceStats.net)}</div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            {/* Filters */}
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3 no-print">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-sm">سجل فواتير المبيعات والمرتجعات ({scopedInvoices.length})</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => printDocument()}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>طباعة السجل</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      exportCsv(
                        `invoices-${currentTenant.slug}.csv`,
                        ['رقم الفاتورة', 'رقم الأوفلاين', 'النوع', 'تصنيف السداد', 'حالة التحصيل', 'المحصّل', 'الحالة', 'الفرع', 'الكاشير', 'العميل', 'المندوب', 'الإجمالي قبل الخصم', 'قيمة الخصم', 'الصافي', 'المزامنة', 'التاريخ'],
                        scopedInvoices.map((i) => {
                          const cat = resolveInvoiceCategory(i);
                          const colAmt = Number(i.collectedAmount ?? (cat === 'cash' ? i.netTotal : 0));
                          const cust = i.customerId ? customers.find((c) => c.id === i.customerId) : undefined;
                          const repName =
                            i.salesRepName ||
                            salesReps.find((r) => r.id === (i.salesRepId || cust?.salesRepId))?.name ||
                            cust?.salesRepName ||
                            '';
                          return [
                            i.invoiceNumber,
                            i.offlineInvoiceNumber || '',
                            i.type === 'sale' ? 'بيع' : 'مرتجع',
                            getInvoiceCategoryLabel(cat),
                            cat === 'cash' || i.collectionStatus === 'collected'
                              ? 'محصّلة'
                              : i.collectionStatus === 'partial'
                              ? 'تحصيل جزئي'
                              : 'غير محصّلة',
                            colAmt,
                            i.status,
                            branches.find((b) => b.id === i.branchId)?.name || '',
                            i.userName,
                            i.customerName || 'نقدي',
                            repName,
                            i.subtotal,
                            i.discount,
                            i.netTotal,
                            i.syncStatus,
                            formatDateTimeEn(i.createdAt),
                          ];
                        })
                      )
                    }
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>تصدير CSV</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-2 text-xs">
                <div className="relative md:col-span-5">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="بحث برقم الفاتورة أو العميل أو الكاشير..."
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-8 pl-3 py-2"
                  />
                </div>
                <div className="md:col-span-7 flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5 flex-1 min-w-[145px]">
                    <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="text-slate-500 shrink-0">من:</span>
                    <input
                      type="date"
                      value={dateFrom}
                      onChange={(e) => setDateFrom(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1.5 tabular-nums"
                    />
                  </div>
                  <div className="flex items-center gap-1.5 flex-1 min-w-[145px]">
                    <span className="text-slate-500 shrink-0">إلى:</span>
                    <input
                      type="date"
                      value={dateTo}
                      onChange={(e) => setDateTo(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1.5 tabular-nums"
                    />
                  </div>
                  {(dateFrom || dateTo) && (
                    <button
                      type="button"
                      onClick={() => {
                        setDateFrom('');
                        setDateTo('');
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      مسح
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
                <select
                  value={invoiceTypeFilter}
                  onChange={(e) => setInvoiceTypeFilter(e.target.value as typeof invoiceTypeFilter)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                >
                  <option value="all">بيع ومرتجع</option>
                  <option value="sale">مبيعات فقط</option>
                  <option value="return">مرتجعات فقط</option>
                </select>
                <select
                  value={invoiceCategoryFilter}
                  onChange={(e) => setInvoiceCategoryFilter(e.target.value as typeof invoiceCategoryFilter)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                >
                  <option value="all">كل أنظمة الفواتير</option>
                  <option value="cash">فواتير نقدية</option>
                  <option value="credit">فواتير آجلة</option>
                  <option value="cash_under_collection">نقدية تحت التحصيل</option>
                </select>
                <select
                  value={collectionFilter}
                  onChange={(e) => setCollectionFilter(e.target.value as typeof collectionFilter)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                >
                  <option value="all">كل حالات التحصيل</option>
                  <option value="collected">محصّلة بالكامل</option>
                  <option value="uncollected">قيد التحصيل / غير محصلة</option>
                </select>
                <select
                  value={invoiceStatusFilter}
                  onChange={(e) => setInvoiceStatusFilter(e.target.value as typeof invoiceStatusFilter)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                >
                  <option value="all">كل الحالات</option>
                  <option value="completed">مكتملة</option>
                  <option value="held">معلقة</option>
                  <option value="voided">ملغاة</option>
                </select>
                {isSuperAdmin && (
                  <select
                    value={branchFilter}
                    onChange={(e) => setBranchFilter(e.target.value)}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                  >
                    <option value="all">كل الفروع</option>
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                )}
                <select
                  value={effectiveSalesRepFilter}
                  disabled={isSalesRep}
                  onChange={(e) => setSalesRepFilter(e.target.value)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 disabled:opacity-75"
                >
                  {!isSalesRep && <option value="all">كل المناديب</option>}
                  {(isSalesRep
                    ? salesReps.filter((r) => linkedSalesRepId && r.id === linkedSalesRepId)
                    : salesReps
                  ).map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                  {!isSalesRep && <option value="unassigned">بدون مندوب</option>}
                  {isSalesRep && !linkedSalesRepId && (
                    <option value="__none__">غير مرتبط ببطاقة مندوب</option>
                  )}
                </select>
                <select
                  value={invoiceSort}
                  onChange={(e) => setInvoiceSort(e.target.value as typeof invoiceSort)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                >
                  <option value="newest">الأحدث أولاً</option>
                  <option value="oldest">الأقدم أولاً</option>
                  <option value="amount_desc">الأعلى قيمة</option>
                  <option value="amount_asc">الأقل قيمة</option>
                </select>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-3 px-4">رقم الفاتورة</th>
                    <th className="py-3 px-4">التاريخ</th>
                    <th className="py-3 px-4">الفرع / الكاشير</th>
                    <th className="py-3 px-4">العميل</th>
                    <th className="py-3 px-4">النوع والتحصيل</th>
                    <th className="py-3 px-4">الحالة والمزامنة</th>
                    <th className="py-3 px-4">قيمة الخصم</th>
                    <th className="py-3 px-4">الصافي</th>
                    <th className="py-3 px-4 text-left no-print">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {scopedInvoices.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-slate-400">
                        لا توجد فواتير مطابقة لمعايير التصفية.
                      </td>
                    </tr>
                  ) : (
                    scopedInvoices.map((inv) => {
                      const cat = resolveInvoiceCategory(inv);
                      const collectedAmt = Number(inv.collectedAmount ?? (cat === 'cash' ? inv.netTotal : 0));
                      const remainingAmt = Math.max(0, Number((inv.netTotal - collectedAmt).toFixed(currentTenant.settings.decimals)));
                      const canCollect =
                        inv.status === 'completed' &&
                        inv.type === 'sale' &&
                        cat !== 'cash' &&
                        remainingAmt > 0.001 &&
                        can('accounting.receipt');

                      return (
                        <tr key={inv.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="py-3 px-4 font-mono-tabular font-bold whitespace-nowrap">
                            <div>
                              {inv.invoiceNumber}
                              {inv.type === 'return' && <span className="text-rose-600 mr-1.5">(مرتجع)</span>}
                            </div>
                            {inv.offlineInvoiceNumber && inv.offlineInvoiceNumber !== inv.invoiceNumber && (
                              <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-400 mt-0.5">
                                أوفلاين: {inv.offlineInvoiceNumber}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 tabular-nums text-slate-500 whitespace-nowrap">
                            {formatDateTimeEn(inv.createdAt)}
                          </td>
                          <td className="py-3 px-4">
                            <div>{branches.find((b) => b.id === inv.branchId)?.name}</div>
                            <div className="text-[11px] text-slate-500">{inv.userName}</div>
                          </td>
                          <td className="py-3 px-4">
                            <div>{inv.customerName || 'عميل نقدي'}</div>
                            {(() => {
                              const cust = inv.customerId ? customers.find((c) => c.id === inv.customerId) : undefined;
                              const repName =
                                inv.salesRepName ||
                                salesReps.find((r) => r.id === (inv.salesRepId || cust?.salesRepId))?.name ||
                                cust?.salesRepName;
                              return repName ? (
                                <div className="text-[11px] text-teal-700 dark:text-teal-400 font-semibold">
                                  المندوب: {repName}
                                </div>
                              ) : null;
                            })()}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div
                              className={`font-bold ${
                                cat === 'credit'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : cat === 'cash_under_collection'
                                  ? 'text-sky-700 dark:text-sky-400'
                                  : 'text-slate-700 dark:text-slate-200'
                              }`}
                            >
                              {getInvoiceCategoryLabel(cat)}
                            </div>
                            {cat !== 'cash' && inv.type === 'sale' && (
                              <div className="text-[11px] tabular-nums text-slate-500 mt-0.5">
                                {remainingAmt <= 0.001
                                  ? 'محصّلة بالكامل'
                                  : `متبقي للتحصيل: ${formatMoney(remainingAmt)}`}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <span
                              className={
                                inv.status === 'voided'
                                  ? 'text-rose-600 font-semibold'
                                  : 'text-emerald-700 dark:text-emerald-400 font-semibold'
                              }
                            >
                              {inv.status === 'voided' ? 'ملغاة' : inv.status === 'held' ? 'معلّقة' : 'مكتملة'}
                            </span>
                            <span className="text-slate-400 mx-1">·</span>
                            <span className={inv.syncStatus === 'pending' ? 'text-amber-600 font-semibold' : 'text-slate-500'}>
                              {inv.syncStatus === 'pending'
                                ? 'بانتظار المزامنة'
                                : inv.syncStatus === 'conflict'
                                  ? 'تعارض'
                                  : 'متزامنة'}
                            </span>
                          </td>
                          <td className="py-3 px-4 tabular-nums">
                            {inv.discount > 0 ? (
                              <span className="font-semibold text-amber-700 dark:text-amber-400">
                                -{formatMoney(inv.discount)}
                              </span>
                            ) : (
                              <span className="text-slate-400">{formatMoney(0)}</span>
                            )}
                          </td>
                          <td className="py-3 px-4 tabular-nums font-bold">{formatMoney(inv.netTotal)}</td>
                          <td className="py-3 px-4 text-left whitespace-nowrap no-print">
                            <div className="inline-flex items-center gap-2.5">
                              {canCollect && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCollectingInvoice(inv);
                                    setCollectChannel('cash');
                                    setCollectAmount(remainingAmt.toFixed(currentTenant.settings.decimals));
                                    setCollectNotes('');
                                    setCollectDate(new Date().toISOString().slice(0, 10));
                                  }}
                                  className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-bold hover:underline"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>تحصيل (سند قبض)</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setPreviewInvoice(inv)}
                                className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-400 font-semibold hover:underline"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>معاينة / طباعة</span>
                              </button>
                              {can('invoice.delete') && inv.status === 'completed' && (
                                confirmVoidId === inv.id ? (
                                  <span className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        deleteOrVoidInvoice(inv.id);
                                        setConfirmVoidId(null);
                                      }}
                                      className="px-2 py-0.5 rounded bg-rose-600 text-white text-[11px]"
                                    >
                                      تأكيد الإلغاء
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmVoidId(null)}
                                      className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-[11px]"
                                    >
                                      تراجع
                                    </button>
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmVoidId(inv.id)}
                                    className="inline-flex items-center gap-1 text-rose-600 font-semibold hover:underline"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    <span>إلغاء</span>
                                  </button>
                                )
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================
          TAB 2: إدارة الورديات
         ========================================================= */}
      {tab === 'shifts' && (
        <div className={isAnyModalOpen ? 'space-y-5 no-print' : 'space-y-5'}>
          {/* KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">إجمالي الورديات</div>
              <div className="text-xl font-bold tabular-nums mt-1">{shiftStats.count}</div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">ورديات مفتوحة حالياً</div>
              <div className="text-xl font-bold tabular-nums mt-1 text-emerald-700 dark:text-emerald-400">
                {shiftStats.openCount}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">إجمالي مبيعات الورديات</div>
              <div className="text-xl font-bold tabular-nums mt-1 text-teal-700 dark:text-teal-400">
                {formatMoney(shiftStats.totalSales)}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">صافي فارق الصناديق</div>
              <div
                className={`text-xl font-bold tabular-nums mt-1 ${
                  Math.abs(shiftStats.totalVariance) < 0.001
                    ? 'text-emerald-600'
                    : shiftStats.totalVariance < 0
                      ? 'text-rose-600'
                      : 'text-amber-600'
                }`}
              >
                {shiftStats.totalVariance > 0 ? '+' : ''}
                {formatMoney(shiftStats.totalVariance)}
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            {/* Filters */}
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3 no-print">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-sm">سجل الورديات ({scopedShifts.length})</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => printDocument()}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>طباعة السجل</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      exportCsv(
                        `shifts-${currentTenant.slug}.csv`,
                        ['المرجع', 'الفرع', 'الكاشير', 'الحالة', 'وقت الفتح', 'وقت الإغلاق', 'الافتتاحي', 'المبيعات', 'المرتجعات', 'المصروفات', 'المتوقع', 'الفعلي'],
                        scopedShifts.map((s) => [
                          s.id,
                          branches.find((b) => b.id === s.branchId)?.name || '',
                          s.userName,
                          s.status === 'open' ? 'مفتوحة' : 'مغلقة',
                          formatDateTimeEn(s.openedAt),
                          s.closedAt ? formatDateTimeEn(s.closedAt) : '—',
                          s.openingCash,
                          s.totalSales,
                          s.totalReturns,
                          s.totalExpenses,
                          s.expectedCash,
                          s.closingCash ?? '',
                        ])
                      )
                    }
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>تصدير CSV</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-2 text-xs">
                <div className="relative md:col-span-4">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="بحث بمرجع الوردية أو الكاشير..."
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-8 pl-3 py-2"
                  />
                </div>
                <div className="md:col-span-5 flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5 flex-1 min-w-[135px]">
                    <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <input
                      type="date"
                      value={dateFrom}
                      onChange={(e) => setDateFrom(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1.5 tabular-nums"
                    />
                  </div>
                  <div className="flex items-center gap-1.5 flex-1 min-w-[135px]">
                    <input
                      type="date"
                      value={dateTo}
                      onChange={(e) => setDateTo(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1.5 tabular-nums"
                    />
                  </div>
                </div>
                <div className="md:col-span-3 flex gap-2">
                  <select
                    value={shiftStatusFilter}
                    onChange={(e) => setShiftStatusFilter(e.target.value as typeof shiftStatusFilter)}
                    className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                  >
                    <option value="all">كل الحالات</option>
                    <option value="open">مفتوحة</option>
                    <option value="closed">مغلقة</option>
                  </select>
                  {isSuperAdmin && (
                    <select
                      value={branchFilter}
                      onChange={(e) => setBranchFilter(e.target.value)}
                      className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                    >
                      <option value="all">كل الفروع</option>
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-3 px-4">الوردية / الفرع</th>
                    <th className="py-3 px-4">وقت الفتح والإغلاق</th>
                    <th className="py-3 px-4">الحالة</th>
                    <th className="py-3 px-4">الافتتاحي</th>
                    <th className="py-3 px-4">المبيعات</th>
                    <th className="py-3 px-4">المرتجعات</th>
                    <th className="py-3 px-4">المصروفات</th>
                    <th className="py-3 px-4">المتوقع / الفعلي</th>
                    <th className="py-3 px-4 text-left no-print">الإجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {scopedShifts.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-slate-400">
                        لا توجد ورديات مطابقة لمعايير التصفية.
                      </td>
                    </tr>
                  ) : (
                    scopedShifts.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="py-3 px-4">
                          <div className="font-bold">{branches.find((b) => b.id === s.branchId)?.name}</div>
                          <div className="text-[11px] text-slate-500">
                            {s.userName} · <span className="font-mono-tabular">{s.id}</span>
                          </div>
                        </td>
                        <td className="py-3 px-4 tabular-nums text-[11px]">
                          <div>فتح: {formatDateTimeEn(s.openedAt)}</div>
                          <div className="text-slate-400">
                            إغلاق: {s.closedAt ? formatDateTimeEn(s.closedAt) : 'جارية'}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          {s.status === 'closed' ? (
                            <span className="inline-flex items-center gap-1 text-slate-500 font-semibold">
                              <Lock className="w-3 h-3" /> مغلقة
                            </span>
                          ) : (
                            <span className="text-emerald-700 dark:text-emerald-400 font-semibold">مفتوحة</span>
                          )}
                        </td>
                        <td className="py-3 px-4 tabular-nums">{formatMoney(s.openingCash)}</td>
                        <td className="py-3 px-4 tabular-nums font-bold text-teal-700 dark:text-teal-400">
                          {formatMoney(s.totalSales)}
                        </td>
                        <td className="py-3 px-4 tabular-nums text-amber-700">{formatMoney(s.totalReturns)}</td>
                        <td className="py-3 px-4 tabular-nums text-rose-600">{formatMoney(s.totalExpenses)}</td>
                        <td className="py-3 px-4 tabular-nums">
                          <div>المتوقع: {formatMoney(s.expectedCash)}</div>
                          {s.closingCash !== null && (
                            <div className="text-slate-500">الفعلي: {formatMoney(s.closingCash)}</div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-left whitespace-nowrap no-print">
                          <div className="inline-flex items-center gap-2.5">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedZShiftId(s.id);
                                switchTab('zreports');
                              }}
                              className="text-teal-700 dark:text-teal-400 font-semibold hover:underline inline-flex items-center gap-1"
                            >
                              <FileSpreadsheet className="w-3.5 h-3.5" />
                              <span>عرض Z-Report</span>
                            </button>
                            {s.status === 'open' &&
                              can('shift.close') &&
                              (s.userId === currentUser.id || isSuperAdmin || (isBranchManager && s.branchId === currentBranch.id)) && (
                                <button
                                  type="button"
                                  onClick={() => setInspectShift({ shift: s, mode: 'close' })}
                                  className="text-rose-600 font-semibold hover:underline"
                                >
                                  إغلاق الوردية
                                </button>
                              )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================
          TAB 3: تقارير Z-Report التفصيلية
         ========================================================= */}
      {tab === 'zreports' && (
        <div className={isAnyModalOpen ? 'space-y-5 no-print' : 'space-y-5'}>
          {/* Z-Report Toolbar & Shift Selector */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 no-print">
            <div className="flex flex-wrap items-center gap-2.5 text-xs flex-1 min-w-0">
              <span className="font-bold text-sm text-slate-900 dark:text-slate-100">اختيار الوردية:</span>
              <select
                value={selectedZShift?.id || ''}
                onChange={(e) => setSelectedZShiftId(e.target.value)}
                className="w-full sm:w-auto sm:flex-1 sm:max-w-md rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-semibold"
              >
                {scopedShifts.length === 0 && <option value="">لا توجد ورديات متاحة</option>}
                {scopedShifts.map((s) => {
                  const bName = branches.find((b) => b.id === s.branchId)?.name || '';
                  return (
                    <option key={s.id} value={s.id}>
                      {bName} — {s.userName} ({s.status === 'open' ? 'مفتوحة' : 'مغلقة'}) —{' '}
                      {formatDateEn(s.openedAt)} — {formatMoney(s.totalSales)}
                    </option>
                  );
                })}
              </select>

              <select
                value={shiftStatusFilter}
                onChange={(e) => setShiftStatusFilter(e.target.value as typeof shiftStatusFilter)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2"
              >
                <option value="all">كل الورديات</option>
                <option value="closed">المغلقة فقط</option>
                <option value="open">المفتوحة فقط</option>
              </select>
            </div>

            {selectedZShift && zReportData && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => printDocument()}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>طباعة Z-Report</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportCsv(
                      `z-report-${selectedZShift.id}.csv`,
                      ['البند', 'القيمة'],
                      [
                        ['الفرع', branches.find((b) => b.id === selectedZShift.branchId)?.name || ''],
                        ['الكاشير', selectedZShift.userName],
                        ['الحالة', selectedZShift.status === 'open' ? 'مفتوحة' : 'مغلقة'],
                        ['وقت الفتح', formatDateTimeEn(selectedZShift.openedAt)],
                        ['وقت الإغلاق', selectedZShift.closedAt ? formatDateTimeEn(selectedZShift.closedAt) : 'جارية'],
                        ['الرصيد الافتتاحي', selectedZShift.openingCash],
                        ['إجمالي المبيعات', zReportData.grossSales],
                        ['الخصومات', zReportData.totalDiscounts],
                        ['الضريبة المحصلة', zReportData.totalTax],
                        ['المرتجعات', zReportData.totalReturns],
                        ['صافي المبيعات الفعلي', zReportData.netAfterReturns],
                        ['مصروفات الوردية', selectedZShift.totalExpenses],
                        ['النقدية المتوقعة بالدرج', selectedZShift.expectedCash],
                        ['النقدية الفعلية', selectedZShift.closingCash ?? ''],
                      ]
                    )
                  }
                  className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>تصدير Z-Report CSV</span>
                </button>
              </div>
            )}
          </div>

          {!selectedZShift || !zReportData ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-xs text-slate-400">
              لا توجد ورديات لعرض تقرير Z-Report.
            </div>
          ) : (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5 text-xs">
              {/* Header Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-2.5">
                  {currentTenant.settings.logoDataUrl && (
                    <img
                      src={currentTenant.settings.logoDataUrl}
                      alt={currentTenant.name}
                      className="w-10 h-10 rounded-lg bg-white p-0.5 object-contain border border-slate-200 shrink-0"
                    />
                  )}
                  <div className="min-w-0">
                    <div className="text-slate-500">الشركة / الفرع</div>
                    <div className="font-bold mt-0.5 truncate">{currentTenant.name}</div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {branches.find((b) => b.id === selectedZShift.branchId)?.name}
                    </div>
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">الكاشير والحالة</div>
                  <div className="font-bold mt-0.5">{selectedZShift.userName}</div>
                  <div
                    className={`text-[11px] font-semibold ${
                      selectedZShift.status === 'open' ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500'
                    }`}
                  >
                    {selectedZShift.status === 'open' ? 'مفتوحة' : 'مغلقة نهائياً'} · {selectedZShift.id}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">وقت الفتح</div>
                  <div className="font-bold tabular-nums mt-0.5">
                    {formatDateTimeEn(selectedZShift.openedAt)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">وقت الإغلاق</div>
                  <div className="font-bold tabular-nums mt-0.5">
                    {selectedZShift.closedAt
                      ? formatDateTimeEn(selectedZShift.closedAt)
                      : 'جارية حتى الآن'}
                  </div>
                </div>
              </div>

              {/* Sales & Cash Drawer Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2.5">
                  <h4 className="font-bold text-sm pb-2 border-b border-slate-100 dark:border-slate-800">
                    ملخص المبيعات والضرائب
                  </h4>
                  <div className="flex justify-between">
                    <span className="text-slate-500">إجمالي المبيعات ({zReportData.saleCount} فاتورة)</span>
                    <span className="tabular-nums font-semibold">{formatMoney(zReportData.grossSales)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">الخصومات الممنوحة</span>
                    <span className="tabular-nums text-amber-700 dark:text-amber-400">
                      -{formatMoney(zReportData.totalDiscounts)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">الضريبة المحصلة</span>
                    <span className="tabular-nums">{formatMoney(zReportData.totalTax)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">المرتجعات ({zReportData.returnCount} فاتورة)</span>
                    <span className="tabular-nums text-rose-600">-{formatMoney(zReportData.totalReturns)}</span>
                  </div>
                  <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-800 font-bold text-sm">
                    <span>صافي المبيعات الفعلي</span>
                    <span className="tabular-nums text-teal-700 dark:text-teal-400">
                      {formatMoney(zReportData.netAfterReturns)}
                    </span>
                  </div>
                  <div className="flex justify-between text-[11px] text-slate-500">
                    <span>متوسط قيمة الفاتورة</span>
                    <span className="tabular-nums">{formatMoney(zReportData.avgTicket)}</span>
                  </div>
                </div>

                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2.5">
                  <h4 className="font-bold text-sm pb-2 border-b border-slate-100 dark:border-slate-800">
                    جرد الصندوق النقدي (Cash Drawer)
                  </h4>
                  <div className="flex justify-between">
                    <span className="text-slate-500">الرصيد الافتتاحي</span>
                    <span className="tabular-nums font-semibold">{formatMoney(selectedZShift.openingCash)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">صافي المبيعات النقدية (بالدرج)</span>
                    <span className="tabular-nums text-emerald-700 dark:text-emerald-400">
                      +{formatMoney(zReportData.cashSales)}
                    </span>
                  </div>
                  {zReportData.underCollectionSales !== 0 && (
                    <div className="flex justify-between">
                      <span className="text-slate-500">نقدية تحت التحصيل (خارج الدرج)</span>
                      <span className="tabular-nums text-sky-700 dark:text-sky-400">
                        {formatMoney(zReportData.underCollectionSales)}
                      </span>
                    </div>
                  )}
                  {zReportData.creditSales !== 0 && (
                    <div className="flex justify-between">
                      <span className="text-slate-500">مبيعات آجلة — ذمم (خارج الدرج)</span>
                      <span className="tabular-nums text-amber-700 dark:text-amber-400">
                        {formatMoney(zReportData.creditSales)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-slate-500">مصروفات الوردية ({zReportData.shiftExpenses.length})</span>
                    <span className="tabular-nums text-rose-600">
                      -{formatMoney(selectedZShift.totalExpenses)}
                    </span>
                  </div>
                  <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-800 font-bold text-sm">
                    <span>النقدية المتوقعة بالدرج</span>
                    <span className="tabular-nums">{formatMoney(selectedZShift.expectedCash)}</span>
                  </div>
                  <div className="text-[11px] text-slate-400">
                    المعادلة: الافتتاحي + صافي المبيعات النقدية − المصروفات
                  </div>
                  {selectedZShift.closingCash !== null && (
                    <>
                      <div className="flex justify-between">
                        <span className="text-slate-500">النقدية الفعلية المعدودة</span>
                        <span className="tabular-nums font-bold">{formatMoney(selectedZShift.closingCash)}</span>
                      </div>
                      <div className="flex justify-between font-bold">
                        <span>الفارق (العجز / الزيادة)</span>
                        {(() => {
                          const v = selectedZShift.closingCash - selectedZShift.expectedCash;
                          return (
                            <span
                              className={`tabular-nums ${
                                Math.abs(v) < 0.001
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : v < 0
                                    ? 'text-rose-600'
                                    : 'text-amber-600'
                              }`}
                            >
                              {v > 0 ? '+' : ''}
                              {formatMoney(v)}
                            </span>
                          );
                        })()}
                      </div>
                    </>
                  )}
                </div>
              </div>

              {/* Payment Methods Breakdown */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 font-bold">
                  تفاصيل التحصيل حسب طريقة الدفع
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-right">
                    <thead className="text-slate-500 border-b border-slate-100 dark:border-slate-800">
                      <tr>
                        <th className="py-2 px-4">طريقة الدفع</th>
                        <th className="py-2 px-4">عدد العمليات</th>
                        <th className="py-2 px-4">المتحصلات</th>
                        <th className="py-2 px-4">المرتجعات</th>
                        <th className="py-2 px-4">الصافي</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {zReportData.paymentBreakdown.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-6 text-center text-slate-400">
                            لا توجد مدفوعات مسجلة في هذه الوردية بعد.
                          </td>
                        </tr>
                      ) : (
                        zReportData.paymentBreakdown.map((pm) => (
                          <tr key={pm.name}>
                            <td className="py-2 px-4 font-semibold">{pm.name}</td>
                            <td className="py-2 px-4 tabular-nums">{pm.count}</td>
                            <td className="py-2 px-4 tabular-nums">{formatMoney(pm.sales)}</td>
                            <td className="py-2 px-4 tabular-nums text-rose-600">{formatMoney(pm.returns)}</td>
                            <td className="py-2 px-4 tabular-nums font-bold">{formatMoney(pm.sales - pm.returns)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Online Store Orders Breakdown */}
              <div className="border border-teal-200 dark:border-teal-900 rounded-xl overflow-hidden">
                <div className="px-4 py-2.5 bg-teal-50/70 dark:bg-teal-950/40 border-b border-teal-200 dark:border-teal-900 font-bold flex flex-wrap items-center justify-between gap-2">
                  <span>طلبات أونلاين (المتجر الإلكتروني) — {zReportData.onlineCount} طلب</span>
                  <div className="flex items-center gap-3 text-[11px]">
                    <span className="text-emerald-700 dark:text-emerald-400 tabular-nums">محتسب مالياً: {formatMoney(zReportData.onlinePaidTotal)}</span>
                    {zReportData.onlineUnpaidTotal > 0 && (
                      <span className="text-amber-700 dark:text-amber-400 tabular-nums">غير محتسب (بانتظار الدفع): {formatMoney(zReportData.onlineUnpaidTotal)}</span>
                    )}
                  </div>
                </div>
                <div className="p-4 space-y-3 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <div className="font-bold text-slate-700 dark:text-slate-300">حسب حالة الدفع</div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">مدفوع — محتسب مالياً ({zReportData.onlineByStatus.paid.count})</span>
                        <span className="tabular-nums font-bold text-emerald-700">{formatMoney(zReportData.onlineByStatus.paid.total)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">عند الاستلام — غير محتسب بعد ({zReportData.onlineByStatus.cod.count})</span>
                        <span className="tabular-nums font-bold text-amber-700">{formatMoney(zReportData.onlineByStatus.cod.total)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">بانتظار الدفع — غير محتسب بعد ({zReportData.onlineByStatus.pending.count})</span>
                        <span className="tabular-nums font-bold text-slate-700 dark:text-slate-200">{formatMoney(zReportData.onlineByStatus.pending.total)}</span>
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <div className="font-bold text-slate-700 dark:text-slate-300">حسب طريقة الدفع</div>
                      {zReportData.onlineByMethod.length === 0 ? (
                        <div className="text-slate-400">لا توجد طلبات أونلاين مرتبطة بهذه الوردية.</div>
                      ) : (
                        zReportData.onlineByMethod.map((m) => (
                          <div key={m.name} className="flex justify-between">
                            <span className="text-slate-500">{m.name} ({m.count})</span>
                            <span className="tabular-nums font-bold">{formatMoney(m.total)}</span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                  {zReportData.onlineInvoices.length > 0 && (
                    <div className="border-t border-teal-100 dark:border-teal-900/60 pt-2.5 divide-y divide-slate-100 dark:divide-slate-800 max-h-40 overflow-y-auto">
                      {zReportData.onlineInvoices.map((inv) => {
                        const paid = inv.onlinePaymentStatus === 'paid';
                        return (
                          <div key={inv.id} className="py-1.5 flex items-center justify-between gap-2 text-[11px]">
                            <div className="min-w-0 truncate">
                              <strong className="font-mono text-teal-700 dark:text-teal-400">{inv.onlineOrderNumber || inv.invoiceNumber}</strong>
                              <span className="text-slate-500"> · {inv.onlinePaymentMethod || 'أونلاين'}</span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className={`px-2 py-0.5 rounded font-bold ${paid ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                                {paid ? 'محتسب مالياً' : 'غير محتسب حتى الدفع'}
                              </span>
                              <span className="tabular-nums font-bold">{formatMoney(inv.netTotal)}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Expenses & Timeline */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2">
                  <div className="flex items-center justify-between font-bold">
                    <span>مصروفات الوردية ({zReportData.shiftExpenses.length})</span>
                    <span className="tabular-nums text-rose-600">{formatMoney(selectedZShift.totalExpenses)}</span>
                  </div>
                  {zReportData.shiftExpenses.length === 0 ? (
                    <div className="text-slate-400">لا توجد مصروفات مسجلة.</div>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-44 overflow-y-auto">
                      {zReportData.shiftExpenses.map((ex) => (
                        <div key={ex.id} className="py-1.5 flex justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-semibold truncate">
                              {ex.category} — {ex.description}
                            </div>
                            <div className="text-[11px] text-slate-400 tabular-nums">
                              {formatTimeEn(ex.createdAt)} · {ex.userName}
                            </div>
                          </div>
                          <span className="tabular-nums font-semibold text-rose-600 shrink-0">
                            {formatMoney(ex.amount)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2">
                  <div className="font-bold">سجل أحداث الوردية ({selectedZShift.events.length})</div>
                  <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {selectedZShift.events.map((ev) => (
                      <div key={ev.id} className="py-1.5 flex justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate">{ev.description}</div>
                          <div className="text-[11px] text-slate-400 tabular-nums">
                            {formatTimeEn(ev.createdAt)}
                          </div>
                        </div>
                        <span className="tabular-nums font-semibold shrink-0">{formatMoney(ev.amount)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Close Open Shift Inline Form */}
              {selectedZShift.status === 'open' &&
                can('shift.close') &&
                (selectedZShift.userId === currentUser.id || isSuperAdmin || (isBranchManager && selectedZShift.branchId === currentBranch.id)) && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setZClosingBusy(true);
                    await closeShift(selectedZShift.id, parseFloat(zClosingCashInput) || 0);
                    setZClosingBusy(false);
                  }}
                  className="p-4 rounded-xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 space-y-3 no-print"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-bold text-rose-800 dark:text-rose-300">
                      إغلاق الوردية نهائياً واعتماد تقرير Z-Report
                    </div>
                    {(() => {
                      const liveDiff = (parseFloat(zClosingCashInput) || 0) - selectedZShift.expectedCash;
                      return (
                        <div className="text-xs font-bold tabular-nums">
                          الفارق المتوقع:{' '}
                          <span
                            className={
                              Math.abs(liveDiff) < 0.001
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : liveDiff < 0
                                  ? 'text-rose-600'
                                  : 'text-amber-600'
                            }
                          >
                            {liveDiff > 0 ? '+' : ''}
                            {formatMoney(liveDiff)}
                          </span>
                        </div>
                      );
                    })()}
                  </div>
                  <div className="flex flex-wrap items-end gap-3">
                    <div className="flex-1 min-w-[160px] w-full sm:w-auto">
                      <label className="block mb-1 font-semibold text-slate-700 dark:text-slate-300">
                        النقدية الفعلية المعدودة بالدرج ({currentTenant.settings.currency})
                      </label>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        value={zClosingCashInput}
                        onChange={(e) => setZClosingCashInput(e.target.value)}
                        required
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-bold tabular-nums"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={zClosingBusy}
                      className="px-5 py-2.5 rounded-lg bg-rose-600 text-white font-bold hover:bg-rose-700 flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Lock className="w-4 h-4" />
                      <span>إغلاق الوردية نهائياً</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      )}

      {/* Invoice Preview Modal */}
      {previewInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 sm:p-4 print-modal-backdrop">
          <div
            className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full flex flex-col max-h-[92dvh] overflow-hidden print-modal-card ${
              previewPrintFormat === 'a4' ? 'max-w-4xl' : 'max-w-md'
            }`}
          >
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 no-print">
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-sm">معاينة الفاتورة {previewInvoice.invoiceNumber}</h3>
                {isMandatoryA4Category(resolveInvoiceCategory(previewInvoice)) ? (
                  <span className="text-[11px] font-bold text-amber-700 dark:text-amber-400">
                    · A4 إجباري ({getInvoiceCategoryLabel(resolveInvoiceCategory(previewInvoice))})
                  </span>
                ) : (
                  <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden text-[11px]">
                    <button
                      type="button"
                      onClick={() => setPreviewPrintFormat('thermal')}
                      className={`px-2.5 py-1 font-bold ${
                        previewPrintFormat === 'thermal'
                          ? 'bg-teal-700 text-white'
                          : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      حرارية
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewPrintFormat('a4')}
                      className={`px-2.5 py-1 font-bold ${
                        previewPrintFormat === 'a4'
                          ? 'bg-teal-700 text-white'
                          : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      A4
                    </button>
                  </div>
                )}
              </div>
              <button type="button" onClick={() => setPreviewInvoice(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 sm:p-5 bg-slate-100 dark:bg-slate-950 overflow-y-auto print-scroll-area print:bg-white print:p-0">
              <InvoicePrintDocument
                invoice={previewInvoice}
                tenant={currentTenant}
                branch={branches.find((b) => b.id === previewInvoice.branchId)}
                customers={customers}
                salesReps={salesReps}
                overrideFormat={previewPrintFormat}
              />
            </div>
            <div className="p-3 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 no-print">
              <button
                type="button"
                onClick={() => printDocument()}
                className="flex-1 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-teal-800"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>{previewPrintFormat === 'a4' ? 'طباعة الفاتورة (A4)' : 'إعادة طباعة الإيصال'}</span>
              </button>
              <button
                type="button"
                onClick={() => setPreviewInvoice(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Collect Credit / Under-Collection Invoice Modal (Receipt Voucher) */}
      {collectingInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 no-print">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md overflow-hidden shadow-xl">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">
                  تحصيل فاتورة وإصدار سند قبض
                </h3>
                <div className="text-[11px] text-slate-500 mt-0.5 font-mono-tabular">
                  {collectingInvoice.invoiceNumber} · {getInvoiceCategoryLabel(resolveInvoiceCategory(collectingInvoice))}
                </div>
              </div>
              <button type="button" onClick={() => setCollectingInvoice(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const ok = collectInvoice(collectingInvoice.id, {
                  channel: collectChannel,
                  amount: parseFloat(collectAmount) || 0,
                  notes: collectNotes,
                  createdAt: collectDate ? `${collectDate}T12:00:00` : undefined,
                });
                if (ok) {
                  setCollectingInvoice(null);
                }
              }}
              className="p-5 space-y-3.5 text-xs"
            >
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-500">العميل:</span>
                  <span className="font-bold">{collectingInvoice.customerName || 'عميل نقدي'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">إجمالي الفاتورة:</span>
                  <span className="font-bold tabular-nums">{formatMoney(collectingInvoice.netTotal)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">المحصّل سابقاً:</span>
                  <span className="font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                    {formatMoney(collectingInvoice.collectedAmount || 0)}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1 text-slate-500 font-semibold">جهة الإيداع</label>
                  <select
                    value={collectChannel}
                    onChange={(e) => setCollectChannel(e.target.value as 'cash' | 'bank')}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
                  >
                    <option value="cash">الصندوق النقدي (120101)</option>
                    <option value="bank">الحساب البنكي (120201)</option>
                  </select>
                </div>
                <div>
                  <label className="block mb-1 text-slate-500 font-semibold">تاريخ السند</label>
                  <input
                    type="date"
                    value={collectDate}
                    onChange={(e) => setCollectDate(e.target.value)}
                    required
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block mb-1 text-slate-500 font-semibold">
                  المبلغ المحصّل ({currentTenant.settings.currency})
                </label>
                <input
                  type="number"
                  step="any"
                  min="0.001"
                  max={Math.max(0.001, collectingInvoice.netTotal - (collectingInvoice.collectedAmount || 0))}
                  value={collectAmount}
                  onChange={(e) => setCollectAmount(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-bold tabular-nums text-sm"
                />
              </div>

              <div>
                <label className="block mb-1 text-slate-500 font-semibold">بيان / ملاحظة سند القبض</label>
                <input
                  type="text"
                  value={collectNotes}
                  onChange={(e) => setCollectNotes(e.target.value)}
                  placeholder="مثال: استلام قيمة الفاتورة من المندوب أو تحويل بنكي"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>

              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCollectingInvoice(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-bold flex items-center justify-center gap-1.5"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>اعتماد التحصيل وإصدار سند قبض</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Full Z-Report Modal (used when closing shift from Tab 2) */}
      {inspectShift && (
        <ZReportModal
          shift={inspectShift.shift}
          mode={inspectShift.mode}
          onClose={() => setInspectShift(null)}
        />
      )}
    </div>
  );
};
