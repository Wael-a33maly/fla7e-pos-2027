import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  Building2,
  Check,
  Download,
  Eye,
  FileText,
  Landmark,
  Printer,
  Search,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { exportCsv, usePos } from '../context/PosContext';
import { AccountingChannel, AccountingPartyType, AccountingVoucher, AccountingVoucherType } from '../types/pos';
import { computeAccountingSnapshot } from '../utils/accountingEngine';
import { formatDateEn, formatDateTimeEn } from '../utils/formatters';
import { BarcodeSvg } from './BarcodeSvg';

type AccountingSubTab = 'overview' | 'receipt' | 'payment' | 'journal' | 'vouchers';

const RECEIPT_CATEGORIES = [
  'تحصيل دفعة عميل',
  'إيراد إضافي',
  'إيداع رأس مال',
  'استرداد من مورد',
  'أخرى',
] as const;

const PAYMENT_CATEGORIES = [
  'سداد دفعة لمورد',
  'رواتب وأجور',
  'إيجار ومرافق',
  'مصروفات تشغيلية وعمومية',
  'مسحوبات المالك',
  'أخرى',
] as const;

const JOURNAL_PRESETS = [
  {
    id: 'cash_to_bank',
    label: 'إيداع من الصندوق النقدي إلى البنك',
    from: 'الصندوق النقدي (الخزينة)',
    to: 'الحساب البنكي',
    channel: 'bank' as AccountingChannel,
  },
  {
    id: 'bank_to_cash',
    label: 'سحب من البنك لتغذية الصندوق النقدي',
    from: 'الحساب البنكي',
    to: 'الصندوق النقدي (الخزينة)',
    channel: 'cash' as AccountingChannel,
  },
  {
    id: 'petty_advance',
    label: 'صرف عهدة موظف من الصندوق',
    from: 'الصندوق النقدي (الخزينة)',
    to: 'عهدة موظف',
    channel: 'cash' as AccountingChannel,
  },
  {
    id: 'petty_settle',
    label: 'تصفية ورد عهدة موظف إلى الصندوق',
    from: 'عهدة موظف',
    to: 'الصندوق النقدي (الخزينة)',
    channel: 'cash' as AccountingChannel,
  },
  {
    id: 'custom',
    label: 'قيد تسوية مالي حر (تحديد الأطراف يدوياً)',
    from: '',
    to: '',
    channel: 'cash' as AccountingChannel,
  },
] as const;

function sanitizeDecimalText(raw: string, maxDecimals: number): string {
  const normalized = raw
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٫,]/g, '.')
    .replace(/[^\d.]/g, '');
  if (!normalized) return '';
  const dotIdx = normalized.indexOf('.');
  let cleaned =
    dotIdx === -1
      ? normalized
      : `${normalized.slice(0, dotIdx)}.${normalized.slice(dotIdx + 1).replace(/\./g, '')}`;
  if (cleaned.startsWith('.')) cleaned = `0${cleaned}`;
  if (cleaned.includes('.')) {
    const [intPart, decPart] = cleaned.split('.');
    cleaned = `${intPart}.${decPart.slice(0, Math.max(2, maxDecimals))}`;
  } else if (cleaned.length > 1 && cleaned.startsWith('0')) {
    cleaned = cleaned.replace(/^0+(?=\d)/, '');
  }
  return cleaned;
}

function generateVoucherRef(type: AccountingVoucherType): string {
  const prefix = type === 'receipt' ? 'RCP' : type === 'payment' ? 'PAY' : 'JRN';
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `${prefix}-${new Date().getFullYear().toString().slice(-2)}${String(new Date().getMonth() + 1).padStart(2, '0')}-${rand}`;
}

export const AccountingView: React.FC = () => {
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
    customers,
    products,
    shifts,
    addAccountingVoucher,
    deleteAccountingVoucher,
    formatMoney,
    activeSubTab,
    setActiveSubTab,
    setActiveTab,
    notifyToast,
  } = usePos();

  const canView = can('accounting.view');
  const canReceipt = can('accounting.receipt');
  const canPayment = can('accounting.payment');
  const canJournal = can('accounting.journal');
  const canDelete = can('accounting.delete');

  const [viewTab, setViewTab] = useState<AccountingSubTab>('overview');

  useEffect(() => {
    if (
      activeSubTab === 'overview' ||
      activeSubTab === 'receipt' ||
      activeSubTab === 'payment' ||
      activeSubTab === 'journal' ||
      activeSubTab === 'vouchers'
    ) {
      setViewTab(activeSubTab);
    }
  }, [activeSubTab]);

  const switchViewTab = (next: AccountingSubTab) => {
    setViewTab(next);
    setActiveSubTab(next);
  };

  // Branch scoping: only Super Admin can switch or view 'all'
  const [branchFilter, setBranchFilter] = useState(!isSuperAdmin ? currentBranch.id : 'all');
  const effectiveBranchFilter = isSuperAdmin ? branchFilter : currentBranch.id;
  const [targetBranchId, setTargetBranchId] = useState(currentBranch.id);

  useEffect(() => {
    if (!isSuperAdmin) {
      setTargetBranchId(currentBranch.id);
    }
  }, [currentBranch.id, isSuperAdmin]);

  // Scoped records based on user isolation rules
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

  // =========================================================
  // Receipt Voucher Form State
  // =========================================================
  const [rcpNumber, setRcpNumber] = useState(() => generateVoucherRef('receipt'));
  const [rcpChannel, setRcpChannel] = useState<AccountingChannel>('cash');
  const [rcpCategory, setRcpCategory] = useState<string>(RECEIPT_CATEGORIES[0]);
  const [rcpCustomerId, setRcpCustomerId] = useState('');
  const [rcpSupplierId, setRcpSupplierId] = useState('');
  const [rcpPartyCustom, setRcpPartyCustom] = useState('');
  const [rcpAmountInput, setRcpAmountInput] = useState('');
  const [rcpRef, setRcpRef] = useState('');
  const [rcpNotes, setRcpNotes] = useState('');

  // =========================================================
  // Payment Voucher Form State
  // =========================================================
  const [payNumber, setPayNumber] = useState(() => generateVoucherRef('payment'));
  const [payChannel, setPayChannel] = useState<AccountingChannel>('cash');
  const [payCategory, setPayCategory] = useState<string>(PAYMENT_CATEGORIES[0]);
  const [paySupplierId, setPaySupplierId] = useState(suppliers[0]?.id || '');
  const [payPartyCustom, setPayPartyCustom] = useState('');
  const [payAmountInput, setPayAmountInput] = useState('');
  const [payRef, setPayRef] = useState('');
  const [payNotes, setPayNotes] = useState('');

  // =========================================================
  // Simplified Journal Voucher Form State
  // =========================================================
  const [jrnNumber, setJrnNumber] = useState(() => generateVoucherRef('journal'));
  const [jrnPresetId, setJrnPresetId] = useState<string>(JOURNAL_PRESETS[0].id);
  const [jrnFromAccount, setJrnFromAccount] = useState<string>(JOURNAL_PRESETS[0].from);
  const [jrnToAccount, setJrnToAccount] = useState<string>(JOURNAL_PRESETS[0].to);
  const [jrnChannel, setJrnChannel] = useState<AccountingChannel>(JOURNAL_PRESETS[0].channel);
  const [jrnAmountInput, setJrnAmountInput] = useState('');
  const [jrnRef, setJrnRef] = useState('');
  const [jrnNotes, setJrnNotes] = useState('');

  const handleSelectJournalPreset = (presetId: string) => {
    setJrnPresetId(presetId);
    const found = JOURNAL_PRESETS.find((p) => p.id === presetId);
    if (found && found.id !== 'custom') {
      setJrnFromAccount(found.from);
      setJrnToAccount(found.to);
      setJrnChannel(found.channel);
    }
  };

  // =========================================================
  // Vouchers Archive Filters & Preview
  // =========================================================
  const [vSearch, setVSearch] = useState('');
  const [vTypeFilter, setVTypeFilter] = useState<'all' | AccountingVoucherType>('all');
  const [vChannelFilter, setVChannelFilter] = useState<'all' | AccountingChannel>('all');
  const [vDateFrom, setVDateFrom] = useState('');
  const [vDateTo, setVDateTo] = useState('');
  const [previewVoucher, setPreviewVoucher] = useState<AccountingVoucher | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const filteredVouchers = useMemo(() => {
    const q = vSearch.trim().toLowerCase();
    const fromTs = vDateFrom ? new Date(`${vDateFrom}T00:00:00`).getTime() : null;
    const toTs = vDateTo ? new Date(`${vDateTo}T23:59:59.999`).getTime() : null;

    return scopedVouchers.filter((v) => {
      if (effectiveBranchFilter !== 'all' && v.branchId !== effectiveBranchFilter) return false;
      if (vTypeFilter !== 'all' && v.type !== vTypeFilter) return false;
      if (vChannelFilter !== 'all' && v.channel !== vChannelFilter) return false;
      const ts = new Date(v.createdAt).getTime();
      if (fromTs !== null && ts < fromTs) return false;
      if (toTs !== null && ts > toTs) return false;
      if (!q) return true;
      return (
        v.voucherNumber.toLowerCase().includes(q) ||
        v.category.toLowerCase().includes(q) ||
        (v.partyName || '').toLowerCase().includes(q) ||
        v.fromAccount.toLowerCase().includes(q) ||
        v.toAccount.toLowerCase().includes(q) ||
        v.notes.toLowerCase().includes(q)
      );
    });
  }, [effectiveBranchFilter, scopedVouchers, vChannelFilter, vDateFrom, vDateTo, vSearch, vTypeFilter]);

  const handleSubmitReceipt = (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number((parseFloat(rcpAmountInput) || 0).toFixed(currentTenant.settings.decimals));
    if (amount <= 0) {
      notifyToast('error', 'أدخل مبلغ القبض بصيغة صحيحة أكبر من الصفر.');
      return;
    }

    let partyType: AccountingPartyType = 'other';
    let partyId: string | undefined;
    let partyName: string | undefined;

    if (rcpCategory === 'تحصيل دفعة عميل') {
      partyType = 'customer';
      const cust = customers.find((c) => c.id === rcpCustomerId);
      partyId = cust?.id;
      partyName = cust?.name || rcpPartyCustom.trim() || 'عميل';
    } else if (rcpCategory === 'استرداد من مورد') {
      partyType = 'supplier';
      const sup = suppliers.find((s) => s.id === rcpSupplierId);
      partyId = sup?.id;
      partyName = sup?.name || rcpPartyCustom.trim() || 'مورد';
    } else if (rcpCategory === 'إيداع رأس مال') {
      partyType = 'owner';
      partyName = rcpPartyCustom.trim() || 'المالك / الشركاء';
    } else {
      partyName = rcpPartyCustom.trim() || undefined;
    }

    const fromAccount = partyName ? `${rcpCategory} (${partyName})` : rcpCategory;
    const toAccount = rcpChannel === 'cash' ? 'الصندوق النقدي (الخزينة)' : 'الحساب البنكي';

    const created = addAccountingVoucher({
      branchId: targetBranchId,
      voucherNumber: rcpNumber.trim() || generateVoucherRef('receipt'),
      type: 'receipt',
      channel: rcpChannel,
      fromAccount,
      toAccount,
      category: rcpCategory,
      partyType,
      partyId,
      partyName,
      amount,
      referenceNo: rcpRef.trim() || undefined,
      notes: rcpNotes.trim(),
    });

    if (created) {
      setRcpNumber(generateVoucherRef('receipt'));
      setRcpAmountInput('');
      setRcpPartyCustom('');
      setRcpRef('');
      setRcpNotes('');
      setPreviewVoucher(created);
    }
  };

  const handleSubmitPayment = (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number((parseFloat(payAmountInput) || 0).toFixed(currentTenant.settings.decimals));
    if (amount <= 0) {
      notifyToast('error', 'أدخل مبلغ الصرف بصيغة صحيحة أكبر من الصفر.');
      return;
    }

    let partyType: AccountingPartyType = 'other';
    let partyId: string | undefined;
    let partyName: string | undefined;

    if (payCategory === 'سداد دفعة لمورد') {
      const sup = suppliers.find((s) => s.id === paySupplierId);
      if (!sup) {
        notifyToast('error', 'يرجى اختيار المورد المراد السداد له لربطه بكشف حسابه.');
        return;
      }
      partyType = 'supplier';
      partyId = sup.id;
      partyName = sup.name;
    } else if (payCategory === 'رواتب وأجور') {
      partyType = 'employee';
      partyName = payPartyCustom.trim() || 'الموظفين';
    } else if (payCategory === 'مسحوبات المالك') {
      partyType = 'owner';
      partyName = payPartyCustom.trim() || 'المالك';
    } else {
      partyName = payPartyCustom.trim() || undefined;
    }

    const fromAccount = payChannel === 'cash' ? 'الصندوق النقدي (الخزينة)' : 'الحساب البنكي';
    const toAccount = partyName ? `${payCategory} (${partyName})` : payCategory;

    const created = addAccountingVoucher({
      branchId: targetBranchId,
      voucherNumber: payNumber.trim() || generateVoucherRef('payment'),
      type: 'payment',
      channel: payChannel,
      fromAccount,
      toAccount,
      category: payCategory,
      partyType,
      partyId,
      partyName,
      amount,
      referenceNo: payRef.trim() || undefined,
      notes: payNotes.trim(),
    });

    if (created) {
      setPayNumber(generateVoucherRef('payment'));
      setPayAmountInput('');
      setPayPartyCustom('');
      setPayRef('');
      setPayNotes('');
      setPreviewVoucher(created);
    }
  };

  const handleSubmitJournal = (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number((parseFloat(jrnAmountInput) || 0).toFixed(currentTenant.settings.decimals));
    if (amount <= 0) {
      notifyToast('error', 'أدخل قيمة القيد بصيغة صحيحة أكبر من الصفر.');
      return;
    }
    if (!jrnFromAccount.trim() || !jrnToAccount.trim()) {
      notifyToast('error', 'يرجى تحديد حساب المصدر وحساب الوجهة.');
      return;
    }
    const presetLabel = JOURNAL_PRESETS.find((p) => p.id === jrnPresetId)?.label || 'قيد يومية مالي';

    const created = addAccountingVoucher({
      branchId: targetBranchId,
      voucherNumber: jrnNumber.trim() || generateVoucherRef('journal'),
      type: 'journal',
      channel: jrnChannel,
      fromAccount: jrnFromAccount.trim(),
      toAccount: jrnToAccount.trim(),
      category: presetLabel,
      partyType: 'other',
      amount,
      referenceNo: jrnRef.trim() || undefined,
      notes: jrnNotes.trim(),
    });

    if (created) {
      setJrnNumber(generateVoucherRef('journal'));
      setJrnAmountInput('');
      setJrnRef('');
      setJrnNotes('');
      setPreviewVoucher(created);
    }
  };

  if (!canView) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs text-slate-500">
        ليس لديك صلاحية الاطلاع على النظام المحاسبي والسندات المالية.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Landmark className="w-6 h-6 text-teal-700 dark:text-teal-400" />
            <span>المحاسبة المبسّطة والسندات المالية</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            إدارة الصندوق والبنك وسندات القبض والصرف واليومية بلغة واضحة لغير المحاسبين — مربوطة تلقائياً بالمبيعات والمشتريات والمخازن والموردين
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {isSuperAdmin && (
            <select
              value={branchFilter}
              onChange={(e) => {
                setBranchFilter(e.target.value);
                if (e.target.value !== 'all') setTargetBranchId(e.target.value);
              }}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 font-semibold"
            >
              <option value="all">جميع الفروع (المركز المالي الموحد)</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => setActiveTab('accounting_report')}
            className="px-3.5 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-700 text-white font-semibold hover:bg-slate-800 inline-flex items-center gap-1.5"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>التقرير المحاسبي الموحد</span>
          </button>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-xl text-xs no-print">
        <button
          type="button"
          onClick={() => switchViewTab('overview')}
          className={`px-3.5 py-2 rounded-lg font-semibold transition-colors ${
            viewTab === 'overview'
              ? 'bg-white dark:bg-slate-900 text-teal-700 dark:text-teal-400 shadow-xs'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
          }`}
        >
          لوحة الخزينة والربط المالي
        </button>
        {canReceipt && (
          <button
            type="button"
            onClick={() => switchViewTab('receipt')}
            className={`px-3.5 py-2 rounded-lg font-semibold transition-colors inline-flex items-center gap-1 ${
              viewTab === 'receipt'
                ? 'bg-emerald-700 text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
            }`}
          >
            <ArrowDownLeft className="w-3.5 h-3.5" />
            <span>سند قبض</span>
          </button>
        )}
        {canPayment && (
          <button
            type="button"
            onClick={() => switchViewTab('payment')}
            className={`px-3.5 py-2 rounded-lg font-semibold transition-colors inline-flex items-center gap-1 ${
              viewTab === 'payment'
                ? 'bg-rose-700 text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
            }`}
          >
            <ArrowUpRight className="w-3.5 h-3.5" />
            <span>سند صرف</span>
          </button>
        )}
        {canJournal && (
          <button
            type="button"
            onClick={() => switchViewTab('journal')}
            className={`px-3.5 py-2 rounded-lg font-semibold transition-colors inline-flex items-center gap-1 ${
              viewTab === 'journal'
                ? 'bg-indigo-700 text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
            }`}
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            <span>سند يومية</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => switchViewTab('vouchers')}
          className={`px-3.5 py-2 rounded-lg font-semibold transition-colors ${
            viewTab === 'vouchers'
              ? 'bg-white dark:bg-slate-900 text-teal-700 dark:text-teal-400 shadow-xs'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
          }`}
        >
          سجل السندات ({filteredVouchers.length})
        </button>
      </div>

      {/* =========================================================
          TAB 1: OVERVIEW (Plain-Arabic Financial Position)
         ========================================================= */}
      {viewTab === 'overview' && (
        <div className="space-y-5">
          {/* Liquidity & Balances Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
            <div className="bg-gradient-to-br from-emerald-50 to-white dark:from-emerald-950/30 dark:to-slate-900 border border-emerald-200 dark:border-emerald-800/50 rounded-xl p-4">
              <div className="text-xs text-emerald-800 dark:text-emerald-300 font-semibold flex items-center gap-1.5">
                <Banknote className="w-4 h-4" />
                <span>الصندوق النقدي</span>
              </div>
              <div className="text-lg font-bold tabular-nums mt-1.5 text-slate-900 dark:text-slate-100">
                {formatMoney(snapshot.cashBalance)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">السيولة الكاش المتوفرة</div>
            </div>

            <div className="bg-gradient-to-br from-sky-50 to-white dark:from-sky-950/30 dark:to-slate-900 border border-sky-200 dark:border-sky-800/50 rounded-xl p-4">
              <div className="text-xs text-sky-800 dark:text-sky-300 font-semibold flex items-center gap-1.5">
                <Landmark className="w-4 h-4" />
                <span>البنك والشبكة</span>
              </div>
              <div className="text-lg font-bold tabular-nums mt-1.5 text-slate-900 dark:text-slate-100">
                {formatMoney(snapshot.bankBalance)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">مبيعات كي نت/بطاقة + تحويلات</div>
            </div>

            <div className="bg-gradient-to-br from-teal-50 to-white dark:from-teal-950/30 dark:to-slate-900 border border-teal-200 dark:border-teal-800/50 rounded-xl p-4">
              <div className="text-xs text-teal-800 dark:text-teal-300 font-semibold flex items-center gap-1.5">
                <Wallet className="w-4 h-4" />
                <span>إجمالي السيولة</span>
              </div>
              <div className="text-lg font-bold tabular-nums mt-1.5 text-teal-700 dark:text-teal-400">
                {formatMoney(snapshot.totalLiquidity)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">النقدية + البنك معاً</div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 font-semibold">مستحقاتنا عند العملاء</div>
              <div className="text-lg font-bold tabular-nums mt-1.5 text-amber-600">
                {formatMoney(snapshot.customerReceivables)}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">مبيعات آجلة ناقص سندات القبض</div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 font-semibold">مستحقات الموردين</div>
              <div className="text-lg font-bold tabular-nums mt-1.5 text-rose-600">
                {formatMoney(snapshot.supplierPayables)}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">مشتريات آجلة ناقص سندات الصرف</div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 font-semibold">صافي الربح الفعلي</div>
              <div className={`text-lg font-bold tabular-nums mt-1.5 ${snapshot.netProfit >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600'}`}>
                {formatMoney(snapshot.netProfit)}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">بعد المصاريف والتوالف والتسويات</div>
            </div>
          </div>

          {/* Non-Accountant Cash & Operations Linkage Explanation */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs">
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">
                كيف تحرّكت أموالك؟ (التدفق الداخل والخارج تلقائياً)
              </h3>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                <div className="py-2 flex justify-between">
                  <span className="text-slate-600 dark:text-slate-300">+ مبيعات نقاط البيع النقدية (كاش)</span>
                  <strong className="tabular-nums text-emerald-700 dark:text-emerald-400">{formatMoney(snapshot.posCashIn)}</strong>
                </div>
                <div className="py-2 flex justify-between">
                  <span className="text-slate-600 dark:text-slate-300">+ مبيعات نقاط البيع البنكية (كي نت / بطاقة)</span>
                  <strong className="tabular-nums text-sky-700 dark:text-sky-400">{formatMoney(snapshot.posBankIn)}</strong>
                </div>
                <div className="py-2 flex justify-between">
                  <span className="text-slate-600 dark:text-slate-300">+ مقبوضات سندات القبض (نقدي وبنكي)</span>
                  <strong className="tabular-nums text-emerald-700 dark:text-emerald-400">{formatMoney(snapshot.receiptTotal)}</strong>
                </div>
                <div className="py-2 flex justify-between">
                  <span className="text-slate-600 dark:text-slate-300">- المدفوع من فواتير المشتريات</span>
                  <strong className="tabular-nums text-rose-600">-{formatMoney(snapshot.purchaseCashOut)}</strong>
                </div>
                <div className="py-2 flex justify-between">
                  <span className="text-slate-600 dark:text-slate-300">- مصروفات الورديات المباشرة</span>
                  <strong className="tabular-nums text-rose-600">-{formatMoney(snapshot.shiftExpensesOut)}</strong>
                </div>
                <div className="py-2 flex justify-between">
                  <span className="text-slate-600 dark:text-slate-300">- مدفوعات سندات الصرف (موردين / تشغيل / مسحوبات)</span>
                  <strong className="tabular-nums text-rose-600">-{formatMoney(snapshot.paymentTotal)}</strong>
                </div>
                <div className="py-2 flex justify-between font-bold bg-slate-50 dark:bg-slate-950/60 px-2 rounded">
                  <span>إجمالي التحويلات الداخلية (سندات اليومية)</span>
                  <span className="tabular-nums text-indigo-700 dark:text-indigo-400">
                    {formatMoney(snapshot.journalTotal)} ({snapshot.journalCount} قيد)
                  </span>
                </div>
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs">
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">
                المركز المالي المبسط والمخزون
              </h3>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                <div className="py-2 flex justify-between">
                  <span className="text-slate-600 dark:text-slate-300">قيمة البضاعة الموجودة بالمخزن (بالتكلفة)</span>
                  <strong className="tabular-nums">{formatMoney(snapshot.inventoryCostValue)}</strong>
                </div>
                <div className="py-2 flex justify-between">
                  <span className="text-slate-600 dark:text-slate-300">أرصدة فواتير أول المدة المسجلة</span>
                  <strong className="tabular-nums text-teal-700 dark:text-teal-400">{formatMoney(snapshot.openingInventoryCost)}</strong>
                </div>
                <div className="py-2 flex justify-between">
                  <span className="text-slate-600 dark:text-slate-300">صافي تسويات الجرد المخزني</span>
                  <strong className={`tabular-nums ${snapshot.warehouseAdjustmentNet < 0 ? 'text-rose-600' : 'text-sky-700'}`}>
                    {formatMoney(snapshot.warehouseAdjustmentNet)}
                  </strong>
                </div>
                <div className="py-2 flex justify-between">
                  <span className="text-slate-600 dark:text-slate-300">خسائر التوالف المعتمدة بالمخزن</span>
                  <strong className="tabular-nums text-rose-600">-{formatMoney(snapshot.warehouseWasteLoss)}</strong>
                </div>
                <div className="py-2 flex justify-between font-bold">
                  <span>إجمالي ما لك (سيولة + عملاء + بضاعة)</span>
                  <span className="tabular-nums text-teal-700 dark:text-teal-400">{formatMoney(snapshot.totalAssetsEstimate)}</span>
                </div>
                <div className="py-2 flex justify-between font-bold bg-teal-50 dark:bg-teal-950/30 px-2 rounded text-teal-800 dark:text-teal-300">
                  <span>صافي حقوق المشروع (بعد خصم مستحقات الموردين)</span>
                  <span className="tabular-nums">{formatMoney(snapshot.netEquityEstimate)}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Latest Unified Ledger Preview */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="font-bold text-sm">أحدث الحركات المالية المربوطة من جميع أقسام النظام</span>
              <button
                type="button"
                onClick={() => setActiveTab('accounting_report')}
                className="text-xs text-teal-700 dark:text-teal-400 font-semibold hover:underline"
              >
                فتح دفتر اليومية الموحد الكامل ←
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">التاريخ</th>
                    <th className="py-2.5 px-3">المصدر</th>
                    <th className="py-2.5 px-3">المرجع</th>
                    <th className="py-2.5 px-3">البيان المبسط</th>
                    <th className="py-2.5 px-3">من حساب</th>
                    <th className="py-2.5 px-3">إلى حساب</th>
                    <th className="py-2.5 px-3">وارد (+)</th>
                    <th className="py-2.5 px-3">صادر (-)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {snapshot.ledger.slice(0, 10).map((entry) => (
                    <tr key={entry.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-2 px-3 tabular-nums text-slate-500 whitespace-nowrap">
                        {formatDateTimeEn(entry.createdAt)}
                      </td>
                      <td className="py-2 px-3 font-semibold whitespace-nowrap">{entry.sourceLabel}</td>
                      <td className="py-2 px-3 font-mono-tabular whitespace-nowrap">{entry.referenceNo}</td>
                      <td className="py-2 px-3">{entry.description}</td>
                      <td className="py-2 px-3 text-slate-600 dark:text-slate-300">{entry.fromAccount}</td>
                      <td className="py-2 px-3 text-slate-600 dark:text-slate-300">{entry.toAccount}</td>
                      <td className="py-2 px-3 tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                        {entry.inflow > 0 ? formatMoney(entry.inflow) : '—'}
                      </td>
                      <td className="py-2 px-3 tabular-nums font-bold text-rose-600">
                        {entry.outflow > 0 ? formatMoney(entry.outflow) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================
          TAB 2: RECEIPT VOUCHER (سند قبض)
         ========================================================= */}
      {viewTab === 'receipt' && canReceipt && (
        <form onSubmit={handleSubmitReceipt} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs max-w-3xl">
          <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 flex items-center justify-between">
            <div>
              <div className="font-bold text-sm text-emerald-800 dark:text-emerald-300">إصدار سند قبض (استلام أموال)</div>
              <div className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-0.5">
                استخدم هذا السند عند استلام دفعة من عميل أو تحصيل أي مبلغ نقداً أو بتحويل بنكي
              </div>
            </div>
            <ArrowDownLeft className="w-6 h-6 text-emerald-600" />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">رقم السند</label>
              <input
                type="text"
                value={rcpNumber}
                onChange={(e) => setRcpNumber(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
              />
            </div>
            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">الفرع</label>
              <select
                value={targetBranchId}
                disabled={!isSuperAdmin}
                onChange={(e) => setTargetBranchId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 disabled:opacity-70"
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">طريقة الاستلام (أين سيدخل المبلغ؟)</label>
              <select
                value={rcpChannel}
                onChange={(e) => setRcpChannel(e.target.value as AccountingChannel)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
              >
                <option value="cash">نقدي — يدخل الصندوق النقدي</option>
                <option value="bank">تحويل بنكي — يدخل الحساب البنكي</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">مصدر المبلغ (ممن استلمت؟)</label>
              <select
                value={rcpCategory}
                onChange={(e) => setRcpCategory(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              >
                {RECEIPT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
            </div>

            {rcpCategory === 'تحصيل دفعة عميل' ? (
              <div>
                <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">اختر العميل</label>
                <select
                  value={rcpCustomerId}
                  onChange={(e) => setRcpCustomerId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="">-- عميل عام --</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>{c.name} ({c.phone})</option>
                  ))}
                </select>
              </div>
            ) : rcpCategory === 'استرداد من مورد' ? (
              <div>
                <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">اختر المورد</label>
                <select
                  value={rcpSupplierId}
                  onChange={(e) => setRcpSupplierId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  <option value="">-- اختر المورد --</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">اسم الدافع / الجهة (اختياري)</label>
                <input
                  type="text"
                  value={rcpPartyCustom}
                  onChange={(e) => setRcpPartyCustom(e.target.value)}
                  placeholder="مثال: شركة التوصيل / المالك..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">
                المبلغ المستلم ({currentTenant.settings.currency}) *
              </label>
              <input
                type="text"
                inputMode="decimal"
                dir="ltr"
                required
                value={rcpAmountInput}
                onChange={(e) => setRcpAmountInput(sanitizeDecimalText(e.target.value, currentTenant.settings.decimals))}
                placeholder={`0.${'0'.repeat(currentTenant.settings.decimals)}`}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular tabular-nums text-left font-bold text-emerald-700 dark:text-emerald-400"
              />
            </div>
            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">مرجع الإيصال / رقم الحوالة (اختياري)</label>
              <input
                type="text"
                value={rcpRef}
                onChange={(e) => setRcpRef(e.target.value)}
                placeholder="مثال: رقم شيك أو حوالة بنكية"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
              />
            </div>
          </div>

          <div>
            <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">البيان / ملاحظات السند</label>
            <input
              type="text"
              value={rcpNotes}
              onChange={(e) => setRcpNotes(e.target.value)}
              placeholder="اكتب شرحاً مبسطاً لعملية القبض..."
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
            />
          </div>

          <div className="pt-2 flex justify-end">
            <button
              type="submit"
              className="px-5 py-2.5 rounded-lg bg-emerald-700 text-white font-semibold hover:bg-emerald-800 inline-flex items-center gap-1.5"
            >
              <Check className="w-4 h-4" />
              <span>اعتماد وحفظ سند القبض</span>
            </button>
          </div>
        </form>
      )}

      {/* =========================================================
          TAB 3: PAYMENT VOUCHER (سند صرف)
         ========================================================= */}
      {viewTab === 'payment' && canPayment && (
        <form onSubmit={handleSubmitPayment} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs max-w-3xl">
          <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 flex items-center justify-between">
            <div>
              <div className="font-bold text-sm text-rose-800 dark:text-rose-300">إصدار سند صرف (دفع أموال)</div>
              <div className="text-[11px] text-rose-700 dark:text-rose-400 mt-0.5">
                عند اختيار "سداد دفعة لمورد" يُخصم المبلغ تلقائياً من رصيد المورد ويظهر في كشف حسابه فوراً
              </div>
            </div>
            <ArrowUpRight className="w-6 h-6 text-rose-600" />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">رقم السند</label>
              <input
                type="text"
                value={payNumber}
                onChange={(e) => setPayNumber(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
              />
            </div>
            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">الفرع</label>
              <select
                value={targetBranchId}
                disabled={!isSuperAdmin}
                onChange={(e) => setTargetBranchId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 disabled:opacity-70"
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">مصدر الدفع (من أين سيُخصم المبلغ؟)</label>
              <select
                value={payChannel}
                onChange={(e) => setPayChannel(e.target.value as AccountingChannel)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
              >
                <option value="cash">نقدي — يخصم من الصندوق النقدي</option>
                <option value="bank">تحويل بنكي — يخصم من الحساب البنكي</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">بند الصرف (لمن تدفع؟)</label>
              <select
                value={payCategory}
                onChange={(e) => setPayCategory(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              >
                {PAYMENT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
            </div>

            {payCategory === 'سداد دفعة لمورد' ? (
              <div>
                <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">اختر المورد *</label>
                <select
                  value={paySupplierId}
                  onChange={(e) => setPaySupplierId(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
                >
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">اسم المستفيد (اختياري)</label>
                <input
                  type="text"
                  value={payPartyCustom}
                  onChange={(e) => setPayPartyCustom(e.target.value)}
                  placeholder="اسم الموظف / مالك العقار / الجهة..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">
                المبلغ المصروف ({currentTenant.settings.currency}) *
              </label>
              <input
                type="text"
                inputMode="decimal"
                dir="ltr"
                required
                value={payAmountInput}
                onChange={(e) => setPayAmountInput(sanitizeDecimalText(e.target.value, currentTenant.settings.decimals))}
                placeholder={`0.${'0'.repeat(currentTenant.settings.decimals)}`}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular tabular-nums text-left font-bold text-rose-600"
              />
            </div>
            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">رقم المرجع / الحوالة (اختياري)</label>
              <input
                type="text"
                value={payRef}
                onChange={(e) => setPayRef(e.target.value)}
                placeholder="مثال: رقم الحوالة البنكية أو الفاتورة"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
              />
            </div>
          </div>

          <div>
            <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">البيان / سبب الصرف</label>
            <input
              type="text"
              value={payNotes}
              onChange={(e) => setPayNotes(e.target.value)}
              placeholder="مثال: سداد دفعة من مستحقات شهر ديسمبر..."
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
            />
          </div>

          <div className="pt-2 flex justify-end">
            <button
              type="submit"
              className="px-5 py-2.5 rounded-lg bg-rose-700 text-white font-semibold hover:bg-rose-800 inline-flex items-center gap-1.5"
            >
              <Check className="w-4 h-4" />
              <span>اعتماد وحفظ سند الصرف</span>
            </button>
          </div>
        </form>
      )}

      {/* =========================================================
          TAB 4: SIMPLIFIED JOURNAL VOUCHER (سند يومية لغير المحاسبين)
         ========================================================= */}
      {viewTab === 'journal' && canJournal && (
        <form onSubmit={handleSubmitJournal} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs max-w-3xl">
          <div className="p-3.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/60 flex items-center justify-between">
            <div>
              <div className="font-bold text-sm text-indigo-800 dark:text-indigo-300">سند يومية مبسّط (تحويل أو تسوية بدون تعقيد مدين ودائن)</div>
              <div className="text-[11px] text-indigo-700 dark:text-indigo-400 mt-0.5">
                اختر نوع الحركة الجاهز (مثل ترحيل كاش للبنك أو صرف عهدة) وسيُنشئ النظام القيد تلقائياً
              </div>
            </div>
            <ArrowLeftRight className="w-6 h-6 text-indigo-600" />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">رقم القيد</label>
              <input
                type="text"
                value={jrnNumber}
                onChange={(e) => setJrnNumber(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
              />
            </div>
            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">الفرع</label>
              <select
                value={targetBranchId}
                disabled={!isSuperAdmin}
                onChange={(e) => setTargetBranchId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 disabled:opacity-70"
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">نوع القيد المبسّط</label>
              <select
                value={jrnPresetId}
                onChange={(e) => handleSelectJournalPreset(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
              >
                {JOURNAL_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>{p.label}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">من حساب (المصدر الذي سيُخصم منه)</label>
              <input
                type="text"
                required
                value={jrnFromAccount}
                onChange={(e) => setJrnFromAccount(e.target.value)}
                placeholder="مثال: الصندوق النقدي (الخزينة)"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">إلى حساب (الوجهة التي ستزيد)</label>
              <input
                type="text"
                required
                value={jrnToAccount}
                onChange={(e) => setJrnToAccount(e.target.value)}
                placeholder="مثال: الحساب البنكي"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">
                المبلغ ({currentTenant.settings.currency}) *
              </label>
              <input
                type="text"
                inputMode="decimal"
                dir="ltr"
                required
                value={jrnAmountInput}
                onChange={(e) => setJrnAmountInput(sanitizeDecimalText(e.target.value, currentTenant.settings.decimals))}
                placeholder={`0.${'0'.repeat(currentTenant.settings.decimals)}`}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular tabular-nums text-left font-bold text-indigo-700 dark:text-indigo-400"
              />
            </div>
            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">رقم المرجع / الإيداع (اختياري)</label>
              <input
                type="text"
                value={jrnRef}
                onChange={(e) => setJrnRef(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
              />
            </div>
          </div>

          <div>
            <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">شرح القيد / الملاحظات</label>
            <input
              type="text"
              value={jrnNotes}
              onChange={(e) => setJrnNotes(e.target.value)}
              placeholder="مثال: إيداع حصيلة مبيعات نهاية اليوم بالبنك..."
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
            />
          </div>

          {/* Live Plain-Language Preview */}
          {(parseFloat(jrnAmountInput) || 0) > 0 && (
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300">
              ملخص القيد: سيتم خصم{' '}
              <strong className="text-rose-600 tabular-nums">{formatMoney(parseFloat(jrnAmountInput) || 0)}</strong>{' '}
              من <strong>{jrnFromAccount || '—'}</strong> وإضافتها إلى <strong>{jrnToAccount || '—'}</strong>.
            </div>
          )}

          <div className="pt-2 flex justify-end">
            <button
              type="submit"
              className="px-5 py-2.5 rounded-lg bg-indigo-700 text-white font-semibold hover:bg-indigo-800 inline-flex items-center gap-1.5"
            >
              <Check className="w-4 h-4" />
              <span>اعتماد قيد اليومية</span>
            </button>
          </div>
        </form>
      )}

      {/* =========================================================
          TAB 5: VOUCHERS ARCHIVE (سجل السندات المحاسبية)
         ========================================================= */}
      {viewTab === 'vouchers' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2 text-xs no-print">
            <div className="relative lg:col-span-2">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={vSearch}
                onChange={(e) => setVSearch(e.target.value)}
                placeholder="بحث برقم السند أو الجهة أو البيان..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-8 pl-3 py-1.5"
              />
            </div>
            <select
              value={vTypeFilter}
              onChange={(e) => setVTypeFilter(e.target.value as typeof vTypeFilter)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
            >
              <option value="all">كل أنواع السندات</option>
              <option value="receipt">سندات القبض</option>
              <option value="payment">سندات الصرف</option>
              <option value="journal">سندات اليومية</option>
            </select>
            <select
              value={vChannelFilter}
              onChange={(e) => setVChannelFilter(e.target.value as typeof vChannelFilter)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
            >
              <option value="all">كل القنوات</option>
              <option value="cash">نقدي (الصندوق)</option>
              <option value="bank">بنكي / تحويل</option>
            </select>
            <input
              type="date"
              value={vDateFrom}
              onChange={(e) => setVDateFrom(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1.5 tabular-nums"
            />
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={vDateTo}
                onChange={(e) => setVDateTo(e.target.value)}
                className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1.5 tabular-nums"
              />
              <button
                type="button"
                onClick={() =>
                  exportCsv(
                    `accounting-vouchers-${currentTenant.slug}.csv`,
                    ['رقم السند', 'النوع', 'القناة', 'التاريخ', 'الفرع', 'البند', 'من حساب', 'إلى حساب', 'المبلغ', 'الموظف', 'ملاحظات'],
                    filteredVouchers.map((v) => [
                      v.voucherNumber,
                      v.type === 'receipt' ? 'سند قبض' : v.type === 'payment' ? 'سند صرف' : 'سند يومية',
                      v.channel === 'cash' ? 'نقدي' : 'بنكي',
                      formatDateTimeEn(v.createdAt),
                      branches.find((b) => b.id === v.branchId)?.name || '',
                      v.category,
                      v.fromAccount,
                      v.toAccount,
                      v.amount,
                      v.userName,
                      v.notes,
                    ])
                  )
                }
                className="px-2.5 py-1.5 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 inline-flex items-center gap-1 shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">رقم السند</th>
                    <th className="py-2.5 px-3">النوع</th>
                    <th className="py-2.5 px-3">التاريخ</th>
                    <th className="py-2.5 px-3">الفرع</th>
                    <th className="py-2.5 px-3">البند / الجهة</th>
                    <th className="py-2.5 px-3">من حساب ← إلى حساب</th>
                    <th className="py-2.5 px-3">المبلغ</th>
                    <th className="py-2.5 px-3">المستخدم</th>
                    <th className="py-2.5 px-3 text-left no-print">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredVouchers.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-slate-400">
                        لا توجد سندات محاسبية مطابقة.
                      </td>
                    </tr>
                  ) : (
                    filteredVouchers.map((v) => (
                      <tr key={v.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="py-2.5 px-3 font-mono-tabular font-bold whitespace-nowrap">{v.voucherNumber}</td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 rounded font-semibold ${
                              v.type === 'receipt'
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                : v.type === 'payment'
                                ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                                : 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300'
                            }`}
                          >
                            {v.type === 'receipt' ? 'سند قبض' : v.type === 'payment' ? 'سند صرف' : 'سند يومية'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 tabular-nums text-slate-500 whitespace-nowrap">
                          {formatDateTimeEn(v.createdAt)}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {branches.find((b) => b.id === v.branchId)?.name || v.branchId}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold">{v.category}</div>
                          {v.partyName && <div className="text-[11px] text-teal-700 dark:text-teal-400">{v.partyName}</div>}
                          {v.notes && <div className="text-[11px] text-slate-400">{v.notes}</div>}
                        </td>
                        <td className="py-2.5 px-3 text-[11px] text-slate-600 dark:text-slate-300">
                          <div>من: {v.fromAccount}</div>
                          <div>إلى: {v.toAccount}</div>
                        </td>
                        <td className="py-2.5 px-3 tabular-nums font-bold whitespace-nowrap">
                          {formatMoney(v.amount)}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">{v.userName}</td>
                        <td className="py-2.5 px-3 text-left no-print whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setPreviewVoucher(v)}
                              className="text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-1 font-semibold"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>معاينة</span>
                            </button>
                            {canDelete && (
                              confirmDeleteId === v.id ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    deleteAccountingVoucher(v.id);
                                    setConfirmDeleteId(null);
                                  }}
                                  className="text-rose-600 font-bold hover:underline"
                                >
                                  تأكيد الحذف
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(v.id)}
                                  className="text-slate-400 hover:text-rose-600 p-1"
                                  title="حذف السند"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )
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
          PRINTABLE VOUCHER PREVIEW MODAL
         ========================================================= */}
      {previewVoucher && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-md overflow-hidden shadow-2xl">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between no-print">
              <span className="font-bold text-sm">معاينة وطباعة السند المحاسبي</span>
              <button
                type="button"
                onClick={() => setPreviewVoucher(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs">
              <div className="text-center border-b border-dashed border-slate-300 dark:border-slate-700 pb-3">
                <div className="font-bold text-base">{currentTenant.name}</div>
                <div className="text-slate-500 mt-0.5">
                  {branches.find((b) => b.id === previewVoucher.branchId)?.name}
                </div>
                <div className="mt-2 inline-block px-3 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 font-bold text-sm">
                  {previewVoucher.type === 'receipt'
                    ? 'سند قبض مالي'
                    : previewVoucher.type === 'payment'
                    ? 'سند صرف مالي'
                    : 'سند قيد يومية'}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-500">رقم السند:</span>
                  <strong className="font-mono-tabular">{previewVoucher.voucherNumber}</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">التاريخ والوقت:</span>
                  <span className="tabular-nums">{formatDateTimeEn(previewVoucher.createdAt)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">التاريخ:</span>
                  <span className="tabular-nums">{formatDateEn(previewVoucher.createdAt)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">القناة:</span>
                  <strong>{previewVoucher.channel === 'cash' ? 'نقدي (الصندوق)' : 'تحويل بنكي'}</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">البند:</span>
                  <strong>{previewVoucher.category}</strong>
                </div>
                {previewVoucher.partyName && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">الطرف / المستفيد:</span>
                    <strong>{previewVoucher.partyName}</strong>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-slate-500">من حساب:</span>
                  <span>{previewVoucher.fromAccount}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">إلى حساب:</span>
                  <span>{previewVoucher.toAccount}</span>
                </div>
                {previewVoucher.referenceNo && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">مرجع خارجي:</span>
                    <span className="font-mono-tabular">{previewVoucher.referenceNo}</span>
                  </div>
                )}
              </div>

              <div className="p-3 rounded-xl bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 flex items-center justify-between">
                <span className="font-bold text-teal-800 dark:text-teal-300">المبلغ المعتمد</span>
                <strong className="text-lg font-bold tabular-nums text-teal-700 dark:text-teal-300">
                  {formatMoney(previewVoucher.amount)}
                </strong>
              </div>

              {previewVoucher.notes && (
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300">
                  البيان: {previewVoucher.notes}
                </div>
              )}

              <div className="flex flex-col items-center pt-2 border-t border-dashed border-slate-300 dark:border-slate-700">
                <BarcodeSvg value={previewVoucher.voucherNumber} height={36} width={1.4} displayValue />
                <div className="text-[10px] text-slate-400 mt-1">أعده: {previewVoucher.userName}</div>
              </div>
            </div>

            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2 no-print">
              <button
                type="button"
                onClick={() => window.print()}
                className="px-4 py-2 rounded-lg bg-teal-700 text-white font-semibold inline-flex items-center gap-1.5"
              >
                <Printer className="w-4 h-4" />
                <span>طباعة السند</span>
              </button>
              <button
                type="button"
                onClick={() => setPreviewVoucher(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
