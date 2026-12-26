import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  Download,
  Edit3,
  Eye,
  FileText,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { exportCsv, usePos } from '../context/PosContext';
import { formatDateEn, formatDateTimeEn } from '../utils/formatters';
import { printDocument } from '../utils/print';
import { computeVoucherSupplierApDelta } from '../utils/partyLedgerHelpers';
import { CompanyDocumentHeader } from './CompanyDocumentHeader';
import { PdfShareMenu } from './ui/PdfShareMenu';
import { PreviewableStatementDoc, StatementDocPreviewModal } from './StatementDocPreviewModal';
import { OpeningBalanceEditor, getOpeningBalanceTotal } from './ui/OpeningBalanceEditor';
import type { OpeningBalanceInstallmentRow, OpeningBalanceMode } from '../types/pos';
import { getTodayIsoDate } from '../utils/installmentsEngine';

type SuppliersSubTab = 'directory' | 'create' | 'statement';

export const SuppliersView: React.FC = () => {
  const {
    currentTenant,
    branches,
    currentBranch,
    isSuperAdmin,
    can,
    canAccessRecord,
    suppliers,
    purchases,
    accountingVouchers,
    formatMoney,
    upsertSupplier,
    deleteSupplier,
    activeSubTab,
    setActiveSubTab,
    navigateTo,
    notifyToast,
  } = usePos();

  const canManageSuppliers = can('suppliers.manage') || can('purchases.manage');
  const canViewSuppliers = can('suppliers.view') || canManageSuppliers;
  const canEditSupplierOpening = can('suppliers.opening_balance') || canManageSuppliers;

  const [activeViewTab, setActiveViewTab] = useState<SuppliersSubTab>('directory');

  useEffect(() => {
    if (activeSubTab === 'directory' || activeSubTab === 'create' || activeSubTab === 'statement') {
      setActiveViewTab(activeSubTab);
    }
  }, [activeSubTab]);

  const switchViewTab = (next: SuppliersSubTab) => {
    setActiveViewTab(next);
    setActiveSubTab(next);
  };

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [previewDoc, setPreviewDoc] = useState<PreviewableStatementDoc | null>(null);
  const supStmtPrintRef = useRef<HTMLDivElement>(null);

  // Directory filters & sort
  const [supSearch, setSupSearch] = useState('');
  const [balanceFilter, setBalanceFilter] = useState<'all' | 'due' | 'settled'>('all');
  const [supSort, setSupSort] = useState<'balance_desc' | 'balance_asc' | 'purchases_desc' | 'tx_desc' | 'name_asc'>('balance_desc');

  // Create / Edit supplier form
  const [editingSupplierId, setEditingSupplierId] = useState<string | null>(null);
  const [supName, setSupName] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supTaxNo, setSupTaxNo] = useState('');
  const [supBalance, setSupBalance] = useState('0');
  const [supOpenMode, setSupOpenMode] = useState<OpeningBalanceMode>('fixed');
  const [supOpenDate, setSupOpenDate] = useState(() => getTodayIsoDate());
  const [supOpenInstallments, setSupOpenInstallments] = useState<OpeningBalanceInstallmentRow[]>([]);

  // Statement filters
  const [selectedSupplierId, setSelectedSupplierId] = useState(suppliers[0]?.id || '');
  const [stmtTypeFilter, setStmtTypeFilter] = useState<'all' | 'purchase' | 'purchase_return' | 'voucher_payment' | 'voucher_receipt'>('all');
  const [stmtSearch, setStmtSearch] = useState('');
  const [stmtDateFrom, setStmtDateFrom] = useState('');
  const [stmtDateTo, setStmtDateTo] = useState('');

  // Keep selectedSupplierId valid & honor handoff from AccountingView analytical_suppliers
  useEffect(() => {
    try {
      const pendingId = window.sessionStorage.getItem('mizan_selected_supplier_id');
      if (pendingId && suppliers.some((s) => s.id === pendingId)) {
        setSelectedSupplierId(pendingId);
        window.sessionStorage.removeItem('mizan_selected_supplier_id');
        return;
      }
    } catch {
      // ignore storage errors
    }
    if (suppliers.length > 0 && !suppliers.some((s) => s.id === selectedSupplierId)) {
      setSelectedSupplierId(suppliers[0].id);
    }
  }, [activeSubTab, selectedSupplierId, suppliers]);

  const scopedPurchases = useMemo(
    () => purchases.filter((p) => canAccessRecord({ userId: p.userId, branchId: p.branchId })),
    [canAccessRecord, purchases]
  );

  const scopedSupplierVouchers = useMemo(
    () =>
      accountingVouchers.filter(
        (v) =>
          v.status !== 'draft' &&
          Boolean(v.partyId) &&
          (v.partyType === 'supplier' || computeVoucherSupplierApDelta(v) !== 0) &&
          canAccessRecord({ userId: v.userId, branchId: v.branchId })
      ),
    [accountingVouchers, canAccessRecord]
  );

  // Computed balances per supplier (strictly aligned with accountingEngine AP control account 220101)
  const supplierSummaries = useMemo(() => {
    return suppliers.map((s) => {
      const tx = scopedPurchases.filter((p) => p.supplierId === s.id);
      const vList = scopedSupplierVouchers.filter((v) => v.partyId === s.id);
      const totalPurchases = tx.filter((p) => p.type === 'purchase').reduce((sum, p) => sum + p.totalAmount, 0);
      const totalReturns = tx.filter((p) => p.type === 'purchase_return').reduce((sum, p) => sum + p.totalAmount, 0);
      const purchasePaid =
        tx.filter((p) => p.type === 'purchase').reduce((sum, p) => sum + p.paidAmount, 0) -
        tx.filter((p) => p.type === 'purchase_return').reduce((sum, p) => sum + p.paidAmount, 0);
      const netVoucherDelta = vList.reduce((sum, v) => sum + computeVoucherSupplierApDelta(v), 0);
      const voucherPaidNet = -netVoucherDelta;
      const totalPaid = purchasePaid + voucherPaidNet;
      const currentBalance = s.openingBalance + totalPurchases - totalReturns - purchasePaid + netVoucherDelta;

      const allDates = [...tx.map((p) => p.createdAt), ...vList.map((v) => v.createdAt)];
      const lastTxDate =
        allDates.length > 0
          ? allDates.reduce((latest, d) => (new Date(d) > new Date(latest) ? d : latest), allDates[0])
          : null;
      return {
        ...s,
        txCount: tx.length + vList.length,
        totalPurchases,
        totalReturns,
        totalPaid,
        currentBalance,
        lastTxDate,
      };
    });
  }, [scopedPurchases, scopedSupplierVouchers, suppliers]);

  const filteredSuppliers = useMemo(() => {
    const q = supSearch.trim().toLowerCase();
    const list = supplierSummaries.filter((s) => {
      if (balanceFilter === 'due' && s.currentBalance <= 0.001) return false;
      if (balanceFilter === 'settled' && s.currentBalance > 0.001) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.phone.toLowerCase().includes(q) ||
        s.taxNumber.toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      switch (supSort) {
        case 'name_asc':
          return a.name.localeCompare(b.name, 'ar');
        case 'balance_asc':
          return a.currentBalance - b.currentBalance;
        case 'purchases_desc':
          return b.totalPurchases - a.totalPurchases;
        case 'tx_desc':
          return b.txCount - a.txCount;
        case 'balance_desc':
        default:
          return b.currentBalance - a.currentBalance;
      }
    });
  }, [balanceFilter, supSearch, supSort, supplierSummaries]);

  const totals = useMemo(() => {
    return {
      count: supplierSummaries.length,
      dueCount: supplierSummaries.filter((s) => s.currentBalance > 0.001).length,
      totalPurchases: supplierSummaries.reduce((s, x) => s + x.totalPurchases, 0),
      totalReturns: supplierSummaries.reduce((s, x) => s + x.totalReturns, 0),
      totalPaid: supplierSummaries.reduce((s, x) => s + x.totalPaid, 0),
      totalDue: supplierSummaries.reduce((s, x) => s + x.currentBalance, 0),
    };
  }, [supplierSummaries]);

  const supplierStatement = useMemo(() => {
    const sup = supplierSummaries.find((s) => s.id === selectedSupplierId) || supplierSummaries[0];
    if (!sup) return null;

    type StmtItem = {
      id: string;
      createdAt: string;
      displayDate: string;
      referenceNo: string;
      rowType: 'purchase' | 'purchase_return' | 'voucher_payment' | 'voucher_receipt';
      typeLabel: string;
      branchId: string;
      details: string;
      totalAmount: number;
      paidAmount: number;
      impact: number;
      runningBalance: number;
      sourceDoc: PreviewableStatementDoc;
    };

    const rawEntries: Omit<StmtItem, 'runningBalance'>[] = [
      ...scopedPurchases
        .filter((p) => p.supplierId === sup.id)
        .map((p) => ({
          id: p.id,
          createdAt: p.createdAt,
          displayDate: p.invoiceDate || p.createdAt.slice(0, 10),
          referenceNo: p.referenceNo,
          rowType: p.type as 'purchase' | 'purchase_return',
          typeLabel: p.type === 'purchase' ? 'فاتورة شراء' : 'مرتجع مشتريات',
          branchId: p.branchId,
          details: `${p.items.map((it) => `${it.productName} (${it.variantName}) × ${it.qty}`).join('، ')}${p.notes ? ` — ${p.notes}` : ''}`,
          totalAmount: p.totalAmount,
          paidAmount: p.paidAmount,
          impact: p.type === 'purchase' ? p.totalAmount - p.paidAmount : -(p.totalAmount - p.paidAmount),
          sourceDoc: { kind: 'purchase' as const, doc: p },
        })),
      ...scopedSupplierVouchers
        .filter((v) => v.partyId === sup.id)
        .map((v) => {
          const apDelta = computeVoucherSupplierApDelta(v);
          const isReversal = Boolean(v.reversedVoucherId);
          return {
            id: v.id,
            createdAt: v.createdAt,
            displayDate: v.createdAt.slice(0, 10),
            referenceNo: v.voucherNumber,
            rowType: (apDelta <= 0 ? 'voucher_payment' : 'voucher_receipt') as 'voucher_payment' | 'voucher_receipt',
            typeLabel: isReversal
              ? 'قيد عكسي لمورد'
              : v.type === 'payment'
              ? 'سند صرف لمورد'
              : v.type === 'receipt'
              ? 'سند قبض (استرداد من مورد)'
              : 'قيد تسوية مورد',
            branchId: v.branchId,
            details: `${v.category}${v.status === 'voided' ? ' [ملغى بقيد عكسي]' : ''}${v.notes ? ` — ${v.notes}` : ''}`,
            totalAmount: 0,
            paidAmount: -apDelta,
            impact: apDelta,
            sourceDoc: { kind: 'voucher' as const, doc: v },
          };
        }),
    ].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

    let balance = sup.openingBalance;
    const allRows: StmtItem[] = rawEntries.map((r) => {
      balance += r.impact;
      return { ...r, runningBalance: balance };
    });

    const q = stmtSearch.trim().toLowerCase();
    const fromTime = stmtDateFrom ? new Date(`${stmtDateFrom}T00:00:00`).getTime() : null;
    const toTime = stmtDateTo ? new Date(`${stmtDateTo}T23:59:59.999`).getTime() : null;

    const visibleRows = allRows.filter((r) => {
      if (stmtTypeFilter !== 'all' && r.rowType !== stmtTypeFilter) return false;
      const t = new Date(r.createdAt).getTime();
      if (fromTime !== null && t < fromTime) return false;
      if (toTime !== null && t > toTime) return false;
      if (!q) return true;
      return r.referenceNo.toLowerCase().includes(q) || r.details.toLowerCase().includes(q);
    });

    return { sup, rows: visibleRows, finalBalance: balance };
  }, [scopedPurchases, scopedSupplierVouchers, selectedSupplierId, stmtDateFrom, stmtDateTo, stmtSearch, stmtTypeFilter, supplierSummaries]);

  const resetSupplierForm = () => {
    setEditingSupplierId(null);
    setSupName('');
    setSupPhone('');
    setSupTaxNo('');
    setSupBalance('0');
    setSupOpenMode('fixed');
    setSupOpenDate(getTodayIsoDate());
    setSupOpenInstallments([]);
  };

  const handleEditSupplier = (s: typeof supplierSummaries[number]) => {
    setEditingSupplierId(s.id);
    setSupName(s.name);
    setSupPhone(s.phone);
    setSupTaxNo(s.taxNumber);
    setSupBalance(String(s.openingBalance));
    setSupOpenMode(s.openingBalanceMode || 'fixed');
    setSupOpenDate(s.openingBalanceDate || getTodayIsoDate());
    setSupOpenInstallments(s.openingBalanceInstallments || []);
    switchViewTab('create');
  };

  if (!canViewSuppliers) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs text-slate-500">
        ليس لديك صلاحية استعراض دليل الموردين.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Print Header */}
      <div className="hidden print:block border-b border-slate-300 pb-3 mb-4 text-xs">
        <div className="text-lg font-bold">
          {currentTenant.name} —{' '}
          {activeViewTab === 'statement' && supplierStatement
            ? `كشف حساب المورد: ${supplierStatement.sup.name}`
            : 'دليل الموردين والأرصدة'}
        </div>
        <div className="text-slate-600 mt-1 flex flex-wrap gap-4">
          <span>تاريخ الطباعة: {formatDateTimeEn(new Date())}</span>
          {activeViewTab === 'statement' && supplierStatement && (
            <>
              <span>الهاتف: {supplierStatement.sup.phone || '—'}</span>
              <span>الرقم الضريبي: {supplierStatement.sup.taxNumber}</span>
              {(stmtDateFrom || stmtDateTo) && (
                <span>
                  الفترة: {stmtDateFrom || 'البداية'} إلى {stmtDateTo || 'الآن'}
                </span>
              )}
            </>
          )}
        </div>
      </div>

      {/* Main Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            {activeViewTab === 'directory'
              ? 'دليل الموردين والأرصدة'
              : activeViewTab === 'create'
              ? (editingSupplierId ? 'تعديل بيانات مورد' : 'تعريف مورد جديد')
              : 'كشف حساب المورد'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {activeViewTab === 'directory'
              ? 'دليل الموردين المعتمدين وأرصدتهم السابقة ومتابعة المديونيات والمدفوعات'
              : activeViewTab === 'create'
              ? 'إدخال البيانات الرسمية للمورد والرقم الضريبي والرصيد الافتتاحي'
              : 'كشف حساب تفصيلي بحركات فواتير الشراء والمرتجعات والرصيد التراكمي'}
          </p>
        </div>
      </div>

      {/* =========================================================
          TAB 1: دليل الموردين والأرصدة
         ========================================================= */}
      {activeViewTab === 'directory' && (
        <div className="space-y-5">
          {/* KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">الموردون المسجلون</div>
              <div className="text-xl font-bold tabular-nums mt-1">{totals.count}</div>
              <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                ذوو أرصدة مستحقة: {totals.dueCount}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">إجمالي فواتير التوريد</div>
              <div className="text-xl font-bold tabular-nums mt-1 text-teal-700 dark:text-teal-400">
                {formatMoney(totals.totalPurchases)}
              </div>
              <div className="text-[11px] text-rose-600 mt-0.5 tabular-nums">
                المرتجعات: {formatMoney(totals.totalReturns)}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">صافي المبالغ المسددة</div>
              <div className="text-xl font-bold tabular-nums mt-1 text-emerald-700 dark:text-emerald-400">
                {formatMoney(totals.totalPaid)}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">صافي الرصيد المستحق للموردين</div>
              <div className="text-xl font-bold tabular-nums mt-1 text-amber-600">{formatMoney(totals.totalDue)}</div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            {/* Toolbar */}
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3 no-print">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-sm">دليل الموردين والأرصدة ({filteredSuppliers.length})</span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      resetSupplierForm();
                      switchViewTab('create');
                    }}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-700 text-white text-xs font-semibold hover:bg-slate-800"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>تعريف مورد جديد</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => printDocument()}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>طباعة الدليل</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      exportCsv(
                        `suppliers-${currentTenant.slug}.csv`,
                        [
                          'المورد',
                          'الهاتف',
                          'الرقم الضريبي',
                          'عدد الحركات',
                          'الرصيد الافتتاحي',
                          'المشتريات',
                          'المرتجعات',
                          'المسدد',
                          'الرصيد الحالي',
                        ],
                        filteredSuppliers.map((s) => [
                          s.name,
                          s.phone,
                          s.taxNumber,
                          s.txCount,
                          s.openingBalance,
                          s.totalPurchases,
                          s.totalReturns,
                          s.totalPaid,
                          s.currentBalance,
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

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={supSearch}
                    onChange={(e) => setSupSearch(e.target.value)}
                    placeholder="بحث باسم المورد أو الهاتف أو الرقم الضريبي..."
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-8 pl-3 py-2"
                  />
                </div>
                <select
                  value={balanceFilter}
                  onChange={(e) => setBalanceFilter(e.target.value as typeof balanceFilter)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2"
                >
                  <option value="all">جميع الموردين</option>
                  <option value="due">موردون لهم رصيد مستحق</option>
                  <option value="settled">أرصدة مصفرة / مسددة</option>
                </select>
                <select
                  value={supSort}
                  onChange={(e) => setSupSort(e.target.value as typeof supSort)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2"
                >
                  <option value="balance_desc">الأعلى رصيداً مستحقاً</option>
                  <option value="balance_asc">الأقل رصيداً مستحقاً</option>
                  <option value="purchases_desc">الأعلى توريداً</option>
                  <option value="tx_desc">الأكثر فواتير</option>
                  <option value="name_asc">الاسم (أ - ي)</option>
                </select>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">المورد</th>
                    <th className="py-2.5 px-3">الهاتف</th>
                    <th className="py-2.5 px-3">الرقم الضريبي</th>
                    <th className="py-2.5 px-3">الفواتير</th>
                    <th className="py-2.5 px-3">الافتتاحي</th>
                    <th className="py-2.5 px-3">المشتريات</th>
                    <th className="py-2.5 px-3">المرتجعات</th>
                    <th className="py-2.5 px-3">المسدد</th>
                    <th className="py-2.5 px-3">الرصيد الحالي</th>
                    <th className="py-2.5 px-3 text-left no-print">الإجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredSuppliers.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-10 text-center text-slate-400">
                        لا يوجد موردون مطابقون لمعايير التصفية.
                      </td>
                    </tr>
                  ) : (
                    filteredSuppliers.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="py-2.5 px-3">
                          <div className="font-bold text-slate-900 dark:text-slate-100">{s.name}</div>
                          {s.lastTxDate && (
                            <div className="text-[11px] text-slate-400 tabular-nums">
                              آخر حركة: {formatDateEn(s.lastTxDate)}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono-tabular">{s.phone || '—'}</td>
                        <td className="py-2.5 px-3 font-mono-tabular text-slate-500">{s.taxNumber}</td>
                        <td className="py-2.5 px-3 tabular-nums">{s.txCount}</td>
                        <td className="py-2.5 px-3 tabular-nums">{formatMoney(s.openingBalance)}</td>
                        <td className="py-2.5 px-3 tabular-nums">{formatMoney(s.totalPurchases)}</td>
                        <td className="py-2.5 px-3 tabular-nums text-rose-600">{formatMoney(s.totalReturns)}</td>
                        <td className="py-2.5 px-3 tabular-nums text-emerald-700 dark:text-emerald-400">
                          {formatMoney(s.totalPaid)}
                        </td>
                        <td
                          className={`py-2.5 px-3 tabular-nums font-bold ${
                            s.currentBalance > 0 ? 'text-amber-600' : 'text-teal-700 dark:text-teal-400'
                          }`}
                        >
                          {formatMoney(s.currentBalance)}
                        </td>
                        <td className="py-2.5 px-3 text-left whitespace-nowrap no-print">
                          <div className="inline-flex items-center gap-2.5">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedSupplierId(s.id);
                                switchViewTab('statement');
                              }}
                              className="text-sky-700 dark:text-sky-400 font-semibold hover:underline inline-flex items-center gap-1"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              <span>كشف الحساب</span>
                            </button>
                            {canManageSuppliers && (
                              <button
                                type="button"
                                onClick={() => handleEditSupplier(s)}
                                className="text-teal-700 dark:text-teal-400 font-semibold hover:underline inline-flex items-center gap-1"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                <span>تعديل</span>
                              </button>
                            )}
                            {canManageSuppliers && (confirmDeleteId === s.id ? (
                              <span className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    deleteSupplier(s.id);
                                    setConfirmDeleteId(null);
                                  }}
                                  className="px-2 py-0.5 rounded bg-rose-600 text-white text-[11px]"
                                >
                                  تأكيد
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-[11px]"
                                >
                                  إلغاء
                                </button>
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(s.id)}
                                className="text-rose-600 font-semibold hover:underline inline-flex items-center gap-1"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>حذف</span>
                              </button>
                            ))}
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
          TAB 2: تعريف مورد جديد / تعديل مورد
         ========================================================= */}
      {activeViewTab === 'create' && canManageSuppliers && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start no-print">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!supName.trim()) return;
              const newId = editingSupplierId || `sup_${Date.now().toString(36)}`;
              const cleanedInsts =
                supOpenMode === 'installments'
                  ? supOpenInstallments
                      .filter((r) => Number(r.amount) > 0 && r.dueDate)
                      .map((r, idx) => ({ ...r, number: idx + 1 }))
                  : undefined;
              const openTotal = getOpeningBalanceTotal(
                supOpenMode,
                supBalance,
                cleanedInsts || [],
                currentTenant.settings.decimals
              );
              upsertSupplier({
                id: newId,
                tenantId: currentTenant.id,
                name: supName.trim(),
                phone: supPhone.trim(),
                taxNumber: supTaxNo.trim() || 'KW-TRD-NEW',
                openingBalance: openTotal,
                openingBalanceMode: supOpenMode,
                openingBalanceDate: supOpenDate || undefined,
                openingBalanceInstallments: cleanedInsts,
              });
              setSelectedSupplierId(newId);
              resetSupplierForm();
              switchViewTab('directory');
            }}
            className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">
                  {editingSupplierId ? 'تعديل بيانات المورد' : 'تعريف مورد جديد'}
                </h3>
                <p className="text-slate-500 mt-0.5">
                  أدخل البيانات الأساسية والضريبية والرصيد الافتتاحي للمورد
                </p>
              </div>
              {editingSupplierId && (
                <button
                  type="button"
                  onClick={resetSupplierForm}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  مورد جديد بدلاً من التعديل
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="sm:col-span-2">
                <label className="block mb-1.5 font-semibold text-slate-600 dark:text-slate-300">
                  اسم المورد / الشركة الموردة *
                </label>
                <input
                  type="text"
                  placeholder="مثال: شركة الأغذية المتحدة للتوريد"
                  value={supName}
                  onChange={(e) => setSupName(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5"
                />
              </div>

              <div>
                <label className="block mb-1.5 font-semibold text-slate-600 dark:text-slate-300">رقم الهاتف</label>
                <input
                  type="text"
                  placeholder="مثال: 96550123456"
                  value={supPhone}
                  onChange={(e) => setSupPhone(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 tabular-nums"
                />
              </div>

              <div>
                <label className="block mb-1.5 font-semibold text-slate-600 dark:text-slate-300">الرقم الضريبي</label>
                <input
                  type="text"
                  placeholder="مثال: KW-TRD-90812"
                  value={supTaxNo}
                  onChange={(e) => setSupTaxNo(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 font-mono-tabular"
                />
              </div>

              <div className="sm:col-span-2">
                {canEditSupplierOpening ? (
                  <OpeningBalanceEditor
                    partyLabel="المورد"
                    mode={supOpenMode}
                    onModeChange={setSupOpenMode}
                    fixedAmount={supBalance}
                    onFixedAmountChange={setSupBalance}
                    date={supOpenDate}
                    onDateChange={setSupOpenDate}
                    installments={supOpenInstallments}
                    onInstallmentsChange={setSupOpenInstallments}
                    decimals={currentTenant.settings.decimals}
                    formatMoney={formatMoney}
                  />
                ) : (
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 text-xs text-slate-500">
                    لا تملك صلاحية تعديل رصيد أول المدة للموردين.
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={resetSupplierForm}
                className="px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>إعادة تعيين</span>
              </button>
              <button
                type="submit"
                className="px-6 py-2.5 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 inline-flex items-center gap-1.5"
              >
                <Check className="w-4 h-4" />
                <span>{editingSupplierId ? 'تحديث بيانات المورد' : 'حفظ المورد وإضافته للدليل'}</span>
              </button>
            </div>
          </form>

          {/* Side Live Preview & Quick Suppliers Access */}
          <div className="lg:col-span-5 space-y-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs">
              <h4 className="font-bold text-sm">معاينة بطاقة المورد</h4>
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex justify-between">
                  <span className="text-slate-500">الاسم:</span>
                  <strong className="text-slate-900 dark:text-slate-100">{supName.trim() || '—'}</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">الهاتف:</span>
                  <span className="font-mono-tabular">{supPhone.trim() || '—'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">الرقم الضريبي:</span>
                  <span className="font-mono-tabular">{supTaxNo.trim() || 'KW-TRD-NEW'}</span>
                </div>
                <div className="flex justify-between border-t border-slate-200 dark:border-slate-800 pt-2">
                  <span className="text-slate-500">الرصيد الافتتاحي:</span>
                  <strong className="tabular-nums text-teal-700 dark:text-teal-400">
                    {formatMoney(parseFloat(supBalance) || 0)}
                  </strong>
                </div>
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h4 className="font-bold text-sm">أحدث الموردين المسجلين</h4>
                <button
                  type="button"
                  onClick={() => switchViewTab('directory')}
                  className="text-teal-700 dark:text-teal-400 font-semibold hover:underline"
                >
                  عرض الدليل الكامل
                </button>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {supplierSummaries.slice(0, 5).map((s) => (
                  <div key={s.id} className="py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold truncate">{s.name}</div>
                      <div className="text-[11px] text-slate-400 tabular-nums">
                        الرصيد: {formatMoney(s.currentBalance)}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleEditSupplier(s)}
                        className="text-teal-700 dark:text-teal-400 font-semibold hover:underline"
                      >
                        تعديل
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedSupplierId(s.id);
                          switchViewTab('statement');
                        }}
                        className="text-sky-700 dark:text-sky-400 font-semibold hover:underline"
                      >
                        كشف
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================
          TAB 3: كشف حساب المورد
         ========================================================= */}
      {activeViewTab === 'statement' && (
        <div className="space-y-4">
          {!supplierStatement ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs text-slate-400">
              لا يوجد موردون مسجلون لعرض كشف الحساب.
            </div>
          ) : (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4">
              {/* Top Supplier Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 no-print">
                <div className="flex items-center gap-2">
                  <FileText className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                  <span className="font-bold text-sm">كشف حساب المورد التفصيلي: {supplierStatement.sup.name}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <select
                    value={selectedSupplierId}
                    onChange={(e) => setSelectedSupplierId(e.target.value)}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 font-semibold"
                  >
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => navigateTo('purchases', 'create')}
                    className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>فاتورة مشتريات</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => navigateTo('purchases', 'return')}
                    className="px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold inline-flex items-center gap-1"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>مرتجع مشتريات</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      exportCsv(
                        `statement-${supplierStatement.sup.name}.csv`,
                        ['التاريخ', 'المرجع', 'العملية', 'الفرع', 'البيان', 'الإجمالي', 'المدفوع', 'صافي الأثر', 'الرصيد التراكمي'],
                        supplierStatement.rows.map((r) => [
                          r.displayDate,
                          r.referenceNo,
                          r.typeLabel,
                          branches.find((b) => b.id === r.branchId)?.name || '',
                          r.details,
                          r.totalAmount,
                          r.paidAmount,
                          r.impact,
                          r.runningBalance,
                        ])
                      )
                    }
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold inline-flex items-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>تصدير CSV</span>
                  </button>
                  <PdfShareMenu
                    targetRef={supStmtPrintRef}
                    filename={`supplier-statement-${supplierStatement.sup.name}`}
                    title={`كشف حساب المورد ${supplierStatement.sup.name}`}
                    shareText={[
                      `${currentTenant.name} — كشف حساب المورد`,
                      `المورد: ${supplierStatement.sup.name}`,
                      `الرصيد الافتتاحي: ${formatMoney(supplierStatement.sup.openingBalance)}`,
                      `إجمالي المشتريات: ${formatMoney(supplierStatement.sup.totalPurchases)}`,
                      `مرتجعات المشتريات: ${formatMoney(supplierStatement.sup.totalReturns)}`,
                      `إجمالي المسدد: ${formatMoney(supplierStatement.sup.totalPaid)}`,
                      `الرصيد المستحق الحالي: ${formatMoney(supplierStatement.finalBalance)}`,
                    ].join('\n')}
                    phone={supplierStatement.sup.phone}
                    format="a4"
                    compact
                    notify={notifyToast}
                  />
                  <button
                    type="button"
                    onClick={() => printDocument()}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-700 text-white font-semibold inline-flex items-center gap-1"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>طباعة الكشف</span>
                  </button>
                </div>
              </div>

              {/* Printable Supplier Statement Body */}
              <div ref={supStmtPrintRef} className="space-y-4">
                <div className="bg-white text-slate-900 border border-slate-200 rounded-xl p-4 space-y-2">
                  <CompanyDocumentHeader
                    tenant={currentTenant}
                    compact
                    subtitle={`كشف حساب المورد التفصيلي — ${supplierStatement.sup.name}`}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 border-t border-slate-100 pt-2">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                      <span>المورد: <strong className="text-slate-900">{supplierStatement.sup.name}</strong></span>
                      {supplierStatement.sup.phone && (
                        <span>الهاتف: <strong className="tabular-nums text-slate-900" dir="ltr">{supplierStatement.sup.phone}</strong></span>
                      )}
                      {supplierStatement.sup.taxNumber && (
                        <span>الرقم الضريبي: <strong className="tabular-nums text-slate-900">{supplierStatement.sup.taxNumber}</strong></span>
                      )}
                    </div>
                    {(stmtDateFrom || stmtDateTo) && (
                      <span className="tabular-nums">
                        الفترة: {stmtDateFrom || 'البداية'} إلى {stmtDateTo || 'اليوم'}
                      </span>
                    )}
                  </div>
                </div>

              {/* Financial Summary Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 text-xs">
                <div>
                  <span className="text-slate-500 block">الرصيد الافتتاحي</span>
                  <strong className="tabular-nums text-sm">{formatMoney(supplierStatement.sup.openingBalance)}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">إجمالي المشتريات</span>
                  <strong className="tabular-nums text-sm">{formatMoney(supplierStatement.sup.totalPurchases)}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">مرتجعات المشتريات</span>
                  <strong className="tabular-nums text-sm text-rose-600">
                    {formatMoney(supplierStatement.sup.totalReturns)}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 block">إجمالي المسدد</span>
                  <strong className="tabular-nums text-sm text-emerald-700 dark:text-emerald-400">
                    {formatMoney(supplierStatement.sup.totalPaid)}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 block">الرصيد المستحق الحالي</span>
                  <strong className="tabular-nums text-sm text-teal-700 dark:text-teal-400">
                    {formatMoney(supplierStatement.finalBalance)}
                  </strong>
                </div>
              </div>

              {/* Statement Filters (with Date Range) */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-2 text-xs no-print">
                <div className="relative md:col-span-4">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={stmtSearch}
                    onChange={(e) => setStmtSearch(e.target.value)}
                    placeholder="بحث برقم المرجع أو اسم الصنف..."
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-8 pl-3 py-2"
                  />
                </div>

                <div className="md:col-span-5 flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5 flex-1 min-w-[140px]">
                    <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="text-slate-500 shrink-0">من:</span>
                    <input
                      type="date"
                      value={stmtDateFrom}
                      onChange={(e) => setStmtDateFrom(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1.5 tabular-nums"
                    />
                  </div>
                  <div className="flex items-center gap-1.5 flex-1 min-w-[140px]">
                    <span className="text-slate-500 shrink-0">إلى:</span>
                    <input
                      type="date"
                      value={stmtDateTo}
                      onChange={(e) => setStmtDateTo(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1.5 tabular-nums"
                    />
                  </div>
                  {(stmtDateFrom || stmtDateTo) && (
                    <button
                      type="button"
                      onClick={() => {
                        setStmtDateFrom('');
                        setStmtDateTo('');
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      مسح
                    </button>
                  )}
                </div>

                <select
                  value={stmtTypeFilter}
                  onChange={(e) => setStmtTypeFilter(e.target.value as typeof stmtTypeFilter)}
                  className="md:col-span-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                >
                  <option value="all">جميع الحركات</option>
                  <option value="purchase">فواتير الشراء فقط</option>
                  <option value="purchase_return">مرتجعات المشتريات فقط</option>
                  <option value="voucher_payment">سندات صرف للمورد</option>
                  <option value="voucher_receipt">سندات قبض من المورد</option>
                </select>
              </div>

              {/* Statement Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right">
                  <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-2.5 px-3">التاريخ</th>
                      <th className="py-2.5 px-3">المرجع</th>
                      <th className="py-2.5 px-3">العملية</th>
                      <th className="py-2.5 px-3">الفرع</th>
                      <th className="py-2.5 px-3">الأصناف</th>
                      <th className="py-2.5 px-3">الإجمالي</th>
                      <th className="py-2.5 px-3">المدفوع</th>
                      <th className="py-2.5 px-3">صافي الأثر</th>
                      <th className="py-2.5 px-3">الرصيد التراكمي</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {/* Opening Balance Row */}
                    <tr className="bg-slate-50/50 dark:bg-slate-950/30 font-semibold">
                      <td className="py-2.5 px-3 text-slate-500 tabular-nums whitespace-nowrap">
                        {supplierStatement.sup.openingBalanceDate || '—'}
                      </td>
                      <td className="py-2.5 px-3 font-mono-tabular">OPENING</td>
                      <td className="py-2.5 px-3">
                        الرصيد الافتتاحي
                        {supplierStatement.sup.openingBalanceMode === 'installments' &&
                          supplierStatement.sup.openingBalanceInstallments?.length ? (
                            <span className="mr-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300">
                              أقساط ({supplierStatement.sup.openingBalanceInstallments.length})
                            </span>
                          ) : null}
                      </td>
                      <td className="py-2.5 px-3">—</td>
                      <td className="py-2.5 px-3 text-slate-500">
                        {supplierStatement.sup.openingBalanceMode === 'installments' &&
                        supplierStatement.sup.openingBalanceInstallments?.length
                          ? supplierStatement.sup.openingBalanceInstallments
                              .map(
                                (it) =>
                                  `#${it.number}: ${formatMoney(it.amount)} (${it.dueDate})${it.notes ? ` - ${it.notes}` : ''}`
                              )
                              .join(' | ')
                          : 'رصيد مرحّل بداية الفترة'}
                      </td>
                      <td className="py-2.5 px-3 tabular-nums">—</td>
                      <td className="py-2.5 px-3 tabular-nums">—</td>
                      <td className="py-2.5 px-3 tabular-nums">{formatMoney(supplierStatement.sup.openingBalance)}</td>
                      <td className="py-2.5 px-3 tabular-nums font-bold">
                        {formatMoney(supplierStatement.sup.openingBalance)}
                      </td>
                    </tr>

                    {supplierStatement.rows.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="py-8 text-center text-slate-400">
                          لا توجد حركات مطابقة للفترة أو الفلتر المحدد.
                        </td>
                      </tr>
                    ) : (
                      supplierStatement.rows.map((r) => (
                        <tr
                          key={r.id}
                          onClick={() => setPreviewDoc(r.sourceDoc)}
                          className="cursor-pointer hover:bg-teal-50/60 dark:hover:bg-teal-950/30 transition-colors group"
                          title="اضغط لمراجعة المستند بالكامل"
                        >
                          <td className="py-2.5 px-3 tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            {r.displayDate || formatDateEn(r.createdAt)}
                          </td>
                          <td className="py-2.5 px-3 font-mono-tabular font-semibold whitespace-nowrap">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setPreviewDoc(r.sourceDoc);
                              }}
                              className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-400 hover:underline font-bold"
                            >
                              <span>{r.referenceNo}</span>
                              <Eye className="w-3 h-3 opacity-70 group-hover:opacity-100 no-print" />
                            </button>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span
                              className={
                                r.rowType === 'purchase_return'
                                  ? 'text-rose-600 font-semibold'
                                  : r.rowType === 'voucher_payment'
                                  ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                  : r.rowType === 'voucher_receipt'
                                  ? 'text-amber-700 dark:text-amber-400 font-semibold'
                                  : 'text-teal-700 dark:text-teal-400 font-semibold'
                              }
                            >
                              {r.typeLabel}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            {branches.find((b) => b.id === r.branchId)?.name || '—'}
                          </td>
                          <td className="py-2.5 px-3 text-[11px] text-slate-600 dark:text-slate-300 max-w-[200px]">
                            {r.details}
                          </td>
                          <td className="py-2.5 px-3 tabular-nums">{r.totalAmount > 0 ? formatMoney(r.totalAmount) : '—'}</td>
                          <td className="py-2.5 px-3 tabular-nums text-emerald-700 dark:text-emerald-400">
                            {r.paidAmount !== 0 ? formatMoney(r.paidAmount) : '—'}
                          </td>
                          <td className={`py-2.5 px-3 tabular-nums ${r.impact < 0 ? 'text-rose-600' : ''}`}>
                            {formatMoney(r.impact)}
                          </td>
                          <td className="py-2.5 px-3 tabular-nums font-bold">{formatMoney(r.runningBalance)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              </div>
            </div>
          )}
        </div>
      )}

      <StatementDocPreviewModal target={previewDoc} onClose={() => setPreviewDoc(null)} />
    </div>
  );
};
