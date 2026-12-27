import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  BookOpen,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderTree,
  Landmark,
  Lock,
  Paperclip,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { exportCsv, usePos } from '../context/PosContext';
import {
  AccountCategoryType,
  AccountingChannel,
  AccountingPartyType,
  AccountingVoucher,
  AccountingVoucherType,
  ChartAccountNode,
  SystemAccountKey,
} from '../types/pos';
import {
  AccountComputedNode,
  computeAccountingSnapshot,
} from '../utils/accountingEngine';
import { canUserAccessAccountSecurity, getNextSequentialVoucherNumber } from '../utils/accountingCore';
import { formatDateEn, formatDateTimeEn } from '../utils/formatters';
import { AccountSearchPicker } from './AccountSearchPicker';
import { BarcodeSvg } from './BarcodeSvg';
import { CompanyDocumentHeader } from './CompanyDocumentHeader';
import { PdfShareMenu } from './ui/PdfShareMenu';
import { CompoundJournalForm } from './accounting/CompoundJournalForm';
import { AdvancedAccountingReports } from './accounting/AdvancedAccountingReports';
import { FiscalRolloverComparisonPanel } from './accounting/FiscalRolloverComparisonPanel';
import { CustomerStatementPanel } from './accounting/CustomerStatementPanel';
import { ChartOfAccountsSplitView } from './accounting/ChartOfAccountsSplitView';
import { printDocument } from '../utils/print';

type AccountingSubTab =
  | 'overview'
  | 'coa'
  | 'closing'
  | 'closing_trading'
  | 'closing_pnl'
  | 'closing_balance_sheet'
  | 'closing_trial_balance'
  | 'analytical'
  | 'analytical_customers'
  | 'analytical_suppliers'
  | 'analytical_branches'
  | 'analytical_shifts'
  | 'analytical_categories'
  | 'ledger'
  | 'receipt'
  | 'payment'
  | 'journal'
  | 'journal_compound'
  | 'opening'
  | 'vouchers'
  | 'aging'
  | 'cashflow'
  | 'vat'
  | 'bank_recon'
  | 'period_compare'
  | 'fiscal_rollover';

const VIEW_PAGE_HEADERS: Record<AccountingSubTab, { title: string; subtitle: string }> = {
  overview: {
    title: 'لوحة الخزينة والربط المالي',
    subtitle: 'رصيد الصندوق النقدي والبنك وحركة الأموال المعتمدة بإجماليات الورديات المغلقة من جميع أقسام النظام',
  },
  coa: {
    title: 'شجرة الحسابات الهرمية',
    subtitle: 'هيكل هرمي من 4 مستويات مع إمكانية تعديل أسماء الحسابات وإضافة حسابات فرعية مخصصة',
  },
  closing: {
    title: 'حساب المتاجرة',
    subtitle: 'صافي المبيعات وتكلفة البضاعة المباعة (صافي المشتريات) ومجمل الربح التجاري مع الطباعة والتصدير المستقل',
  },
  closing_trading: {
    title: 'حساب المتاجرة',
    subtitle: 'صافي المبيعات وتكلفة البضاعة المباعة (صافي المشتريات) ومجمل الربح التجاري مع الطباعة والتصدير المستقل',
  },
  closing_pnl: {
    title: 'حساب الأرباح والخسائر',
    subtitle: 'مجمل الربح المرحّل والإيرادات الأخرى مقابل المصروفات التشغيلية والخسائر وصافي الربح النهائي',
  },
  closing_balance_sheet: {
    title: 'الميزانية العمومية (قائمة المركز المالي)',
    subtitle: 'الأصول الثابتة والمتداولة مقابل الخصوم الثابتة والمتداولة وحقوق الملكية بنسبة اتزان 100%',
  },
  closing_trial_balance: {
    title: 'ميزان المراجعة بالمجاميع والأرصدة',
    subtitle: 'كشف أرصدة ومجاميع جميع الحسابات الفرعية في شجرة الحسابات والتحقق من التوازن المحاسبي',
  },
  analytical: {
    title: 'تحليلي العملاء (الذمم المدينة)',
    subtitle: 'دفتر الأستاذ التحليلي لحسابات العملاء والمبيعات الآجلة وسندات القبض والتحصيل',
  },
  analytical_customers: {
    title: 'تحليلي العملاء (الذمم المدينة)',
    subtitle: 'دفتر الأستاذ التحليلي لحسابات العملاء والمبيعات الآجلة وسندات القبض والتحصيل',
  },
  analytical_suppliers: {
    title: 'تحليلي الموردين (الذمم الدائنة)',
    subtitle: 'دفتر الأستاذ التحليلي للموردين والأرصدة الافتتاحية وفواتير المشتريات وسندات السداد',
  },
  analytical_branches: {
    title: 'مراكز التكلفة والفروع',
    subtitle: 'مقارنة المبيعات وتكلفة المبيعات ومجمل وصافي الربح وتقييم المخزون لكل فرع',
  },
  analytical_shifts: {
    title: 'تحليلي الصناديق والورديات',
    subtitle: 'متابعة العهد الافتتاحية وصافي مبيعات ومصاريف كل وردية وحالة ترحيلها لدفتر الأستاذ',
  },
  analytical_categories: {
    title: 'تحليل بنود المصروفات والإيرادات',
    subtitle: 'التوزيع التفصيلي لبنود المصروفات والإيرادات التشغيلية المعتمدة خلال الفترة',
  },
  ledger: {
    title: 'دفتر الأستاذ العام',
    subtitle: 'القيود المحاسبية المزدوجة المربوطة بشجرة الحسابات مع تقييد إقفال نقاط البيع بإجماليات الورديات المغلقة فقط',
  },
  receipt: {
    title: 'إصدار سند قبض مالي',
    subtitle: 'سند ديناميكي مربوط بشجرة الحسابات مع تخصيص التاريخ والبحث المباشر وإضافة الحسابات',
  },
  payment: {
    title: 'إصدار سند صرف مالي',
    subtitle: 'سند ديناميكي مربوط بشجرة الحسابات وكشوف الموردين مع تخصيص التاريخ والبحث المباشر وإضافة الحسابات',
  },
  journal: {
    title: 'إصدار قيد يومية مركّب (متعدد الأسطر)',
    subtitle: 'قيد مزدوج متعدد الحسابات والأسطر مع التحقق التلقائي من التوازن والمرفقات',
  },
  journal_compound: {
    title: 'إصدار قيد يومية مركّب (متعدد الأسطر)',
    subtitle: 'قيد مزدوج متعدد الحسابات والأسطر مع التحقق التلقائي من التوازن والمرفقات',
  },
  opening: {
    title: 'سند قيد افتتاحي (أرصدة بداية المدة)',
    subtitle: 'إدخال الأرصدة الافتتاحية المتزنة لجميع الحسابات وتحديث الميزانية والأستاذ العام تلقائياً',
  },
  vouchers: {
    title: 'سجل السندات المحاسبية',
    subtitle: 'الأرشيف الكامل لسندات القبض والصرف واليومية والقيود الافتتاحية المعتمدة مع المعاينة والطباعة والعكس المحاسبي',
  },
  aging: {
    title: 'تقرير أعمار الديون (Aging Report)',
    subtitle: 'تصنيف ذمم العملاء والموردين غير المسددة حسب الفترات الزمنية (0-30، 31-60، 61-90، +90 يوماً)',
  },
  cashflow: {
    title: 'قائمة التدفقات النقدية',
    subtitle: 'تحليل الداخل والخارج النقدي والبنكي بين الأنشطة التشغيلية والاستثمارية والتمويلية',
  },
  vat: {
    title: 'تقرير الإقرار الضريبي (VAT)',
    subtitle: 'ملخص ضريبة المخرجات والمدخلات وصافي الضريبة المستحقة — قابل للتفعيل أو التعطيل من الإعدادات',
  },
  bank_recon: {
    title: 'مطابقة وتسوية كشف البنك',
    subtitle: 'تطابق الحركات الدفترية للبنك مع كشف الحساب البنكي الفعلي وتتبع الفروقات والمعلّقات',
  },
  period_compare: {
    title: 'مقارنة كشوف فترتين ماليتين',
    subtitle: 'مقارنة مؤشرات الأداء والمركز المالي بين فترتين زمنيتين أو مع أرشيف سنة مالية مقفولة',
  },
  fiscal_rollover: {
    title: 'إقفال وتدوير السنة المالية',
    subtitle: 'حفظ أرشيف كامل للنظام قبل التدوير وتصفير الحركات مع ترحيل الأرصدة بقيد افتتاحي آلي متزن',
  },
};

const JOURNAL_PRESETS = [
  {
    id: 'cash_to_bank',
    label: 'إيداع من الصندوق النقدي إلى البنك',
    fromId: 'coa_110101',
    toId: 'coa_110201',
    from: 'الصندوق النقدي الرئيسي (120101)',
    to: 'الحساب البنكي والشبكة (120201)',
    channel: 'bank' as AccountingChannel,
  },
  {
    id: 'bank_to_cash',
    label: 'سحب من البنك لتغذية الصندوق النقدي',
    fromId: 'coa_110201',
    toId: 'coa_110101',
    from: 'الحساب البنكي والشبكة (120201)',
    to: 'الصندوق النقدي الرئيسي (120101)',
    channel: 'cash' as AccountingChannel,
  },
  {
    id: 'petty_advance',
    label: 'صرف عهدة موظف من الصندوق',
    fromId: 'coa_110101',
    toId: 'coa_110102',
    from: 'الصندوق النقدي الرئيسي (120101)',
    to: 'عهد الموظفين والسلف (120102)',
    channel: 'cash' as AccountingChannel,
  },
  {
    id: 'petty_settle',
    label: 'تصفية ورد عهدة موظف إلى الصندوق',
    fromId: 'coa_110102',
    toId: 'coa_110101',
    from: 'عهد الموظفين والسلف (120102)',
    to: 'الصندوق النقدي الرئيسي (120101)',
    channel: 'cash' as AccountingChannel,
  },
  {
    id: 'earned_discount',
    label: 'إثبات خصم مكتسب من مورد (تسوية ذمة)',
    fromId: 'coa_410104_disc',
    toId: 'coa_210101',
    from: 'الخصم المكتسب (410104)',
    to: 'حسابات الموردين الدائنة (220101)',
    channel: 'cash' as AccountingChannel,
  },
  {
    id: 'custom',
    label: 'قيد تسوية مالي حر (اختيار الحسابات يدوياً)',
    fromId: '',
    toId: '',
    from: '',
    to: '',
    channel: 'cash' as AccountingChannel,
  },
] as const;

const ACCOUNT_TYPE_META: Record<AccountCategoryType, { label: string; badgeClass: string }> = {
  asset: {
    label: 'الأصول',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800',
  },
  liability: {
    label: 'الخصوم',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800',
  },
  equity: {
    label: 'حقوق الملكية (ضمن الخصوم)',
    badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800',
  },
  revenue: {
    label: 'الإيرادات',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800',
  },
  cost: {
    label: 'التكاليف (صافي المشتريات)',
    badgeClass: 'bg-orange-50 text-orange-800 border-orange-200 dark:bg-orange-950/40 dark:text-orange-300 dark:border-orange-800',
  },
  expense: {
    label: 'المصروفات',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800',
  },
};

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

function generateVoucherRef(
  type: AccountingVoucherType,
  existingNumbers: string[] = [],
  dateStr?: string
): string {
  return getNextSequentialVoucherNumber(type, existingNumbers, dateStr);
}

function getTodayDateInput(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function buildVoucherIsoTimestamp(dateStr: string): string {
  const clean = dateStr.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return new Date().toISOString();
  const now = new Date();
  if (clean === getTodayDateInput()) {
    return now.toISOString();
  }
  const [y, m, d] = clean.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0, 0).toISOString();
}

export const AccountingView: React.FC = () => {
  const {
    currentTenant,
    currentUser,
    branches,
    warehouses,
    currentBranch,
    isSuperAdmin,
    activeFiscalArchiveId,
    logout,
    isBranchManager,
    can,
    canAccessRecord,
    getAuthHeaders,
    invoices,
    purchases,
    expenses,
    warehouseInvoices,
    accountingVouchers,
    paymentMethods,
    suppliers,
    customers,
    salesReps,
    products,
    shifts,
    storeDeliveryZones,
    addAccountingVoucher,
    reverseAccountingVoucher,
    deleteAccountingVoucher,
    updateTenantSettings,
    formatMoney,
    activeSubTab,
    setActiveSubTab,
    setActiveTab,
    notifyToast,
  } = usePos();

  const canView = can('accounting.view');
  const canCoaManage = can('accounting.coa_manage');
  const canClosingReports = can('accounting.closing_reports');
  const canAnalytical = can('accounting.analytical');
  const canReceipt = can('accounting.receipt');
  const canPayment = can('accounting.payment');
  const canJournal = can('accounting.journal');
  const canDelete = can('accounting.delete');

  const [viewTab, setViewTab] = useState<AccountingSubTab>('overview');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [reversingVoucher, setReversingVoucher] = useState<AccountingVoucher | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [selectedStatementCustomerId, setSelectedStatementCustomerId] = useState<string>(
    () => customers[0]?.id || ''
  );
  const voucherPrintRef = useRef<HTMLDivElement>(null);

  const existingVoucherNumbers = useMemo(
    () => accountingVouchers.map((v) => v.voucherNumber),
    [accountingVouchers]
  );

  const nextVoucherRef = (type: AccountingVoucherType, dateStr?: string) =>
    generateVoucherRef(type, existingVoucherNumbers, dateStr || getTodayDateInput());

  useEffect(() => {
    if (activeSubTab === 'analytical') {
      setViewTab('analytical_customers');
      return;
    }
    if (activeSubTab === 'closing') {
      setViewTab('closing_trading');
      return;
    }
    if (activeSubTab === 'journal' || activeSubTab === 'journal_compound') {
      setViewTab('journal_compound');
      return;
    }
    if (
      activeSubTab === 'overview' ||
      activeSubTab === 'coa' ||
      activeSubTab === 'closing_trading' ||
      activeSubTab === 'closing_pnl' ||
      activeSubTab === 'closing_balance_sheet' ||
      activeSubTab === 'closing_trial_balance' ||
      activeSubTab === 'analytical_customers' ||
      activeSubTab === 'analytical_suppliers' ||
      activeSubTab === 'analytical_branches' ||
      activeSubTab === 'analytical_shifts' ||
      activeSubTab === 'analytical_categories' ||
      activeSubTab === 'ledger' ||
      activeSubTab === 'receipt' ||
      activeSubTab === 'payment' ||
      activeSubTab === 'opening' ||
      activeSubTab === 'vouchers' ||
      activeSubTab === 'aging' ||
      activeSubTab === 'cashflow' ||
      activeSubTab === 'vat' ||
      activeSubTab === 'bank_recon' ||
      activeSubTab === 'period_compare' ||
      activeSubTab === 'fiscal_rollover'
    ) {
      setViewTab(activeSubTab);
    }
  }, [activeSubTab]);

  const switchViewTab = (next: AccountingSubTab) => {
    const resolved: AccountingSubTab = next === 'journal' ? 'journal_compound' : next;
    setViewTab(resolved);
    setActiveSubTab(resolved);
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
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        shiftClosingMode: 'closed_only',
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
        salesReps,
        salesRepCommissionSchemes: currentTenant.settings.salesRepCommissionSchemes,
        storeDeliveryZones,
        decimals: currentTenant.settings.decimals,
      }),
    [
      branches,
      currentTenant.settings.chartOfAccounts,
      currentTenant.settings.decimals,
      currentTenant.settings.salesRepCommissionSchemes,
      customers,
      dateFrom,
      dateTo,
      effectiveBranchFilter,
      paymentMethods,
      products,
      salesReps,
      scopedExpenses,
      scopedInvoices,
      scopedPurchases,
      scopedShifts,
      scopedVouchers,
      scopedWarehouse,
      storeDeliveryZones,
      suppliers,
      warehouses,
    ]
  );

  const accountSecurityCtx = useMemo(
    () => ({ role: currentUser.role, isSuperAdmin, isBranchManager }),
    [currentUser.role, isBranchManager, isSuperAdmin]
  );

  const visibleLedgerAccounts = useMemo(
    () =>
      snapshot.accountList.filter((a) =>
        canUserAccessAccountSecurity(a.securityLevel, accountSecurityCtx)
      ),
    [accountSecurityCtx, snapshot.accountList]
  );

  const postingAccounts = useMemo(
    () =>
      snapshot.accountList.filter(
        (a) =>
          !a.isGroup &&
          a.accountKind !== 'aggregate' &&
          a.active &&
          canUserAccessAccountSecurity(a.securityLevel, accountSecurityCtx)
      ),
    [accountSecurityCtx, snapshot.accountList]
  );

  const sysLabel = (key: SystemAccountKey, fallback: string): string => {
    const found = snapshot.accountList.find((a) => a.systemKey === key);
    return found ? `${found.name} (${found.code})` : fallback;
  };

  // =========================================================
  // COA Tree & New Account State
  // =========================================================
  const [coaSearch, setCoaSearch] = useState('');
  const [expandedNodes, setExpandedNodes] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    snapshot.chartAccounts.filter((a) => a.isGroup).forEach((a) => {
      initial[a.id] = true;
    });
    return initial;
  });
  const [showAddAccount, setShowAddAccount] = useState(false);
  const [newAccParentId, setNewAccParentId] = useState('coa_5101');
  const [newAccCode, setNewAccCode] = useState('');
  const [newAccName, setNewAccName] = useState('');
  const [newAccIsGroup, setNewAccIsGroup] = useState(false);

  const groupAccounts = useMemo(
    () => snapshot.accountList.filter((a) => a.isGroup && a.accountKind !== 'aggregate' && a.level < 4 && a.active),
    [snapshot.accountList]
  );

  const suggestNextChildCode = (parentId: string) => {
    const parent = snapshot.chartAccounts.find((a) => a.id === parentId);
    if (!parent) return '';
    const siblings = snapshot.chartAccounts.filter((a) => a.parentId === parentId);
    const nextIdx = siblings.length + 1;
    return `${parent.code}${String(nextIdx).padStart(2, '0')}`;
  };

  const handleOpenAddAccount = (parentId?: string) => {
    const target = parentId || 'coa_5101';
    setNewAccParentId(target);
    setNewAccCode(suggestNextChildCode(target));
    setNewAccName('');
    setNewAccIsGroup(false);
    setShowAddAccount(true);
  };

  const createLeafAccountInCoa = (payload: {
    parentId: string;
    code: string;
    name: string;
    isGroup?: boolean;
  }): ChartAccountNode | null => {
    if (!canCoaManage) {
      notifyToast('error', 'ليس لديك صلاحية إضافة أو تعديل حسابات شجرة الحسابات.');
      return null;
    }
    const parent = snapshot.chartAccounts.find((a) => a.id === payload.parentId);
    if (!parent) {
      notifyToast('error', 'يرجى اختيار الحساب الأب في الشجرة.');
      return null;
    }
    const code = payload.code.trim();
    const name = payload.name.trim();
    if (!code || !name) {
      notifyToast('error', 'يرجى إدخال رمز الحساب واسمه.');
      return null;
    }
    if (snapshot.chartAccounts.some((a) => a.code === code)) {
      notifyToast('error', `رمز الحساب (${code}) مستخدم بالفعل.`);
      return null;
    }
    const nextLevel = Math.min(4, parent.level + 1) as 1 | 2 | 3 | 4;
    const isGroup = nextLevel < 4 ? Boolean(payload.isGroup) : false;
    const closingSection: ChartAccountNode['closingSection'] = isGroup
      ? undefined
      : parent.type === 'cost' || (parent.type === 'revenue' && parent.code.startsWith('31'))
      ? 'trading'
      : parent.type === 'expense' || parent.type === 'revenue'
      ? 'profit_loss'
      : 'balance_sheet';

    const newNode: ChartAccountNode = {
      id: `coa_custom_${Date.now().toString(36)}`,
      code,
      name,
      parentId: parent.id,
      level: nextLevel,
      type: parent.type,
      normalBalance: parent.normalBalance,
      subGroup: parent.subGroup,
      isGroup,
      closingSection,
      isSystem: false,
      active: true,
    };

    const existingCustom = currentTenant.settings.chartOfAccounts || [];
    updateTenantSettings({
      ...currentTenant,
      settings: {
        ...currentTenant.settings,
        chartOfAccounts: [...existingCustom, newNode],
      },
    });
    setExpandedNodes((prev) => ({ ...prev, [parent.id]: true }));
    notifyToast('success', `تم إضافة الحساب (${code} · ${name}) إلى شجرة الحسابات.`);
    return newNode;
  };

  const handleSaveCustomAccount = (e: React.FormEvent) => {
    e.preventDefault();
    const created = createLeafAccountInCoa({
      parentId: newAccParentId,
      code: newAccCode,
      name: newAccName,
      isGroup: newAccIsGroup,
    });
    if (created) {
      setShowAddAccount(false);
    }
  };

  const [editingAccountId, setEditingAccountId] = useState<string | null>(null);
  const [editingAccountName, setEditingAccountName] = useState('');

  const handleStartEditAccountName = (node: AccountComputedNode) => {
    if (!canCoaManage) {
      notifyToast('error', 'ليس لديك صلاحية تعديل أسماء الحسابات في الشجرة.');
      return;
    }
    setEditingAccountId(node.id);
    setEditingAccountName(node.name);
  };

  const handleSaveAccountName = (node: AccountComputedNode) => {
    if (!canCoaManage) {
      notifyToast('error', 'ليس لديك صلاحية تعديل أسماء الحسابات في الشجرة.');
      return;
    }
    const trimmed = editingAccountName.trim();
    if (!trimmed) {
      notifyToast('error', 'يرجى إدخال اسم الحساب.');
      return;
    }
    const existingList = currentTenant.settings.chartOfAccounts || [];
    const baseNode: ChartAccountNode = {
      id: node.id,
      code: node.code,
      name: trimmed,
      parentId: node.parentId,
      level: node.level,
      type: node.type,
      normalBalance: node.normalBalance,
      subGroup: node.subGroup,
      isGroup: node.isGroup,
      systemKey: node.systemKey,
      closingSection: node.closingSection,
      isSystem: node.isSystem,
      active: node.isSystem ? true : node.active,
    };

    const nextList = existingList.some((a) => a.id === node.id)
      ? existingList.map((a) =>
          a.id === node.id
            ? { ...a, name: trimmed, active: node.isSystem ? true : a.active }
            : a
        )
      : [...existingList, baseNode];

    updateTenantSettings({
      ...currentTenant,
      settings: {
        ...currentTenant.settings,
        chartOfAccounts: nextList,
      },
    });
    setEditingAccountId(null);
    setEditingAccountName('');
    notifyToast('success', `تم تعديل اسم الحساب (${node.code}) إلى "${trimmed}".`);
  };

  const handleDeleteCustomAccount = (acc: ChartAccountNode) => {
    if (!canCoaManage) {
      notifyToast('error', 'ليس لديك صلاحية حذف حسابات من الشجرة.');
      return;
    }
    if (acc.isSystem) return;
    const hasChildren = snapshot.chartAccounts.some((a) => a.parentId === acc.id);
    if (hasChildren) {
      notifyToast('error', 'لا يمكن حذف حساب أب يحتوي على حسابات فرعية.');
      return;
    }
    const hasMovements = snapshot.generalLedgerLines.some((l) => l.accountId === acc.id);
    if (hasMovements) {
      notifyToast('error', 'لا يمكن حذف حساب عليه قيود وحركات في دفتر الأستاذ.');
      return;
    }
    const existingCustom = currentTenant.settings.chartOfAccounts || [];
    updateTenantSettings({
      ...currentTenant,
      settings: {
        ...currentTenant.settings,
        chartOfAccounts: existingCustom.filter((a) => a.id !== acc.id),
      },
    });
    notifyToast('success', `تم حذف الحساب (${acc.code} · ${acc.name}).`);
  };

  const handleSaveSplitCoaAccount = (
    saveMode: 'create' | 'edit',
    payload: Partial<ChartAccountNode> & {
      id?: string;
      parentId: string | null;
      code: string;
      name: string;
      isGroup: boolean;
    }
  ): ChartAccountNode | null => {
    if (!canCoaManage) {
      notifyToast('error', 'ليس لديك صلاحية إضافة أو تعديل حسابات شجرة الحسابات.');
      return null;
    }
    const code = payload.code.trim();
    const name = payload.name.trim();
    if (!code || !name) {
      notifyToast('error', 'يرجى إدخال رمز الحساب واسمه.');
      return null;
    }

    const existingList = currentTenant.settings.chartOfAccounts || [];

    if (saveMode === 'create') {
      if (snapshot.chartAccounts.some((a) => a.code === code)) {
        notifyToast('error', `رمز الحساب (${code}) مستخدم بالفعل.`);
        return null;
      }
      const parent = payload.parentId
        ? snapshot.chartAccounts.find((a) => a.id === payload.parentId)
        : undefined;
      const nextLevel = (parent ? Math.min(4, parent.level + 1) : 1) as 1 | 2 | 3 | 4;
      const isAggregate = payload.accountKind === 'aggregate';
      const isGroup = isAggregate ? false : nextLevel < 4 ? Boolean(payload.isGroup) : false;
      const inferredType = parent?.type || 'asset';
      const inferredNormal =
        payload.accountSide === 'debit'
          ? 'debit'
          : payload.accountSide === 'credit'
          ? 'credit'
          : parent?.normalBalance || 'debit';
      const cleanedAggIds = isAggregate
        ? Array.from(new Set(payload.aggregateAccountIds || [])).filter(Boolean)
        : undefined;

      const newNode: ChartAccountNode = {
        id: `coa_custom_${Date.now().toString(36)}`,
        code,
        name,
        parentId: parent ? parent.id : null,
        level: nextLevel,
        type: inferredType,
        normalBalance: inferredNormal,
        subGroup: parent?.subGroup,
        isGroup,
        closingSection: payload.closingSection || 'balance_sheet',
        isSystem: false,
        active: payload.active ?? true,
        nameEn: payload.nameEn,
        notes: payload.notes,
        branchId: payload.branchId,
        accountKind: payload.accountKind,
        ...(isAggregate ? { aggregateAccountIds: cleanedAggIds } : {}),
        securityLevel: payload.securityLevel,
        defaultCurrency: payload.defaultCurrency,
        maxLimit: payload.maxLimit,
        maxLimitSide: payload.maxLimitSide,
        accountSide: payload.accountSide,
      };

      updateTenantSettings({
        ...currentTenant,
        settings: {
          ...currentTenant.settings,
          chartOfAccounts: [...existingList, newNode],
        },
      });
      notifyToast('success', `تم إضافة الحساب (${code} · ${name}) إلى شجرة الحسابات.`);
      return newNode;
    }

    // Edit mode
    const existingNode = snapshot.chartAccounts.find((a) => a.id === payload.id);
    if (!existingNode) {
      notifyToast('error', 'لم يتم العثور على الحساب المطلوب تعديله.');
      return null;
    }

    const nextKind = existingNode.isSystem
      ? existingNode.accountKind
      : (payload.accountKind ?? existingNode.accountKind);
    const isAggregateEdit = nextKind === 'aggregate';
    const hasChildren = snapshot.chartAccounts.some((a) => a.parentId === existingNode.id);
    if (isAggregateEdit && hasChildren) {
      notifyToast('error', 'لا يمكن تحويل حساب أب يحتوي على حسابات فرعية إلى حساب تجميعي.');
      return null;
    }
    const nextIsGroup = existingNode.isSystem
      ? existingNode.isGroup
      : isAggregateEdit
      ? false
      : nextKind === 'group'
      ? true
      : hasChildren
      ? true
      : false;
    const nextNormalBalance = existingNode.isSystem
      ? existingNode.normalBalance
      : payload.accountSide === 'debit'
      ? 'debit'
      : payload.accountSide === 'credit'
      ? 'credit'
      : existingNode.normalBalance;
    const cleanedEditAggIds = isAggregateEdit
      ? Array.from(new Set(payload.aggregateAccountIds || [])).filter((id) => id && id !== existingNode.id)
      : undefined;

    const updatedNode: ChartAccountNode = {
      ...existingNode,
      name,
      parentId: existingNode.isSystem ? existingNode.parentId : (payload.parentId ?? existingNode.parentId),
      isGroup: nextIsGroup,
      normalBalance: nextNormalBalance,
      closingSection: existingNode.isSystem
        ? existingNode.closingSection
        : (payload.closingSection || existingNode.closingSection),
      active: existingNode.isSystem ? true : (payload.active ?? existingNode.active),
      nameEn: payload.nameEn,
      notes: payload.notes,
      branchId: payload.branchId,
      accountKind: nextKind,
      aggregateAccountIds: cleanedEditAggIds,
      securityLevel: payload.securityLevel ?? existingNode.securityLevel,
      defaultCurrency: payload.defaultCurrency ?? existingNode.defaultCurrency,
      maxLimit: payload.maxLimit ?? existingNode.maxLimit,
      maxLimitSide: payload.maxLimitSide ?? existingNode.maxLimitSide,
      accountSide: payload.accountSide ?? existingNode.accountSide,
    };

    const nextList = existingList.some((a) => a.id === existingNode.id)
      ? existingList.map((a) => (a.id === existingNode.id ? { ...a, ...updatedNode } : a))
      : [...existingList, updatedNode];

    updateTenantSettings({
      ...currentTenant,
      settings: {
        ...currentTenant.settings,
        chartOfAccounts: nextList,
      },
    });
    notifyToast('success', `تم حفظ تعديلات الحساب (${updatedNode.code} · ${updatedNode.name}).`);
    return updatedNode;
  };

  const handleDeleteSplitCoaAccount = (acc: ChartAccountNode): boolean => {
    if (!canCoaManage) {
      notifyToast('error', 'ليس لديك صلاحية حذف حسابات من الشجرة.');
      return false;
    }
    if (acc.isSystem) {
      notifyToast('error', 'لا يمكن حذف حساب نظامي أساسي.');
      return false;
    }
    if (snapshot.chartAccounts.some((a) => a.parentId === acc.id)) {
      notifyToast('error', 'لا يمكن حذف حساب أب يحتوي على حسابات فرعية.');
      return false;
    }
    if (snapshot.generalLedgerLines.some((l) => l.accountId === acc.id)) {
      notifyToast('error', 'لا يمكن حذف حساب عليه قيود وحركات في دفتر الأستاذ.');
      return false;
    }
    const existingCustom = currentTenant.settings.chartOfAccounts || [];
    updateTenantSettings({
      ...currentTenant,
      settings: {
        ...currentTenant.settings,
        chartOfAccounts: existingCustom.filter((a) => a.id !== acc.id),
      },
    });
    notifyToast('success', `تم حذف الحساب (${acc.code} · ${acc.name}).`);
    return true;
  };

  // =========================================================
  // General Ledger Filter State
  // =========================================================
  const [ledgerAccountFilter, setLedgerAccountFilter] = useState<string>('all');
  const [ledgerModuleFilter, setLedgerModuleFilter] = useState<string>('all');
  const [ledgerSortDir, setLedgerSortDir] = useState<'desc' | 'asc'>('desc');
  const [ledgerSearch, setLedgerSearch] = useState('');

  const selectedLedgerAccount = useMemo(
    () => (ledgerAccountFilter === 'all' ? null : snapshot.accountList.find((a) => a.id === ledgerAccountFilter) || null),
    [ledgerAccountFilter, snapshot.accountList]
  );

  const isAggregateLedger = selectedLedgerAccount?.accountKind === 'aggregate';

  const aggregateLedgerSections = useMemo(() => {
    if (!selectedLedgerAccount || selectedLedgerAccount.accountKind !== 'aggregate') return [];
    const dec = currentTenant.settings.decimals;
    const q = ledgerSearch.trim().toLowerCase();
    const accountMap = new Map(snapshot.accountList.map((a) => [a.id, a]));
    const sections: Array<{
      account: AccountComputedNode;
      lines: Array<(typeof snapshot.generalLedgerLines)[number] & { runningBalance: number }>;
      totalDebit: number;
      totalCredit: number;
      netBalance: number;
    }> = [];

    for (const targetId of selectedLedgerAccount.aggregateAccountIds || []) {
      const target = accountMap.get(targetId);
      if (!target || target.accountKind === 'aggregate') continue;
      const leafIds = new Set<string>();
      const collect = (node: AccountComputedNode) => {
        if (node.accountKind === 'aggregate') return;
        if (!node.isGroup && node.children.length === 0) {
          leafIds.add(node.id);
          return;
        }
        node.children.forEach(collect);
      };
      collect(target);

      const matching = snapshot.generalLedgerLines.filter((line) => {
        if (!leafIds.has(line.accountId)) return false;
        if (ledgerModuleFilter !== 'all' && line.sourceModule !== ledgerModuleFilter) return false;
        if (!line.isClosedPosted) return false;
        if (!q) return true;
        return (
          line.accountCode.toLowerCase().includes(q) ||
          line.accountName.toLowerCase().includes(q) ||
          line.referenceNo.toLowerCase().includes(q) ||
          line.description.toLowerCase().includes(q) ||
          line.sourceLabel.toLowerCase().includes(q) ||
          line.userName.toLowerCase().includes(q)
        );
      });

      const asc = [...matching].sort(
        (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      );
      let running = 0;
      let totalDebit = 0;
      let totalCredit = 0;
      const withBal = asc.map((line) => {
        totalDebit += line.debit;
        totalCredit += line.credit;
        const delta =
          target.normalBalance === 'debit' ? line.debit - line.credit : line.credit - line.debit;
        running = Number((running + delta).toFixed(dec));
        return { ...line, runningBalance: running };
      });
      totalDebit = Number(totalDebit.toFixed(dec));
      totalCredit = Number(totalCredit.toFixed(dec));
      const netBalance = Number(
        (target.normalBalance === 'debit' ? totalDebit - totalCredit : totalCredit - totalDebit).toFixed(dec)
      );

      sections.push({
        account: target,
        lines: ledgerSortDir === 'desc' ? withBal.reverse() : withBal,
        totalDebit,
        totalCredit,
        netBalance,
      });
    }
    return sections;
  }, [
    currentTenant.settings.decimals,
    ledgerModuleFilter,
    ledgerSearch,
    ledgerSortDir,
    selectedLedgerAccount,
    snapshot.accountList,
    snapshot.generalLedgerLines,
  ]);

  const selectedLedgerAccountIds = useMemo(() => {
    if (!selectedLedgerAccount) return null;
    if (selectedLedgerAccount.accountKind === 'aggregate') return new Set<string>();
    if (!selectedLedgerAccount.isGroup) return new Set<string>([selectedLedgerAccount.id]);
    const collected = new Set<string>();
    const walk = (node: AccountComputedNode) => {
      if (node.accountKind === 'aggregate') return;
      if (!node.isGroup) collected.add(node.id);
      node.children.forEach(walk);
    };
    walk(selectedLedgerAccount);
    return collected;
  }, [selectedLedgerAccount]);

  const filteredGeneralLedger = useMemo(() => {
    if (isAggregateLedger) return [];
    const q = ledgerSearch.trim().toLowerCase();
    const matching = snapshot.generalLedgerLines.filter((line) => {
      if (selectedLedgerAccountIds && !selectedLedgerAccountIds.has(line.accountId)) return false;
      if (ledgerModuleFilter !== 'all' && line.sourceModule !== ledgerModuleFilter) return false;
      if (!line.isClosedPosted) return false;
      if (!q) return true;
      return (
        line.accountCode.toLowerCase().includes(q) ||
        line.accountName.toLowerCase().includes(q) ||
        line.referenceNo.toLowerCase().includes(q) ||
        line.description.toLowerCase().includes(q) ||
        line.sourceLabel.toLowerCase().includes(q) ||
        line.userName.toLowerCase().includes(q)
      );
    });

    const asc = [...matching].sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    );

    if (selectedLedgerAccount) {
      let running = 0;
      const withBal = asc.map((line) => {
        const delta =
          selectedLedgerAccount.normalBalance === 'debit'
            ? line.debit - line.credit
            : line.credit - line.debit;
        running = Number((running + delta).toFixed(currentTenant.settings.decimals));
        return { ...line, runningBalance: running };
      });
      return ledgerSortDir === 'desc' ? withBal.reverse() : withBal;
    }

    const ordered = ledgerSortDir === 'desc' ? asc.reverse() : asc;
    return ordered.map((line) => ({ ...line, runningBalance: null as number | null }));
  }, [
    currentTenant.settings.decimals,
    isAggregateLedger,
    ledgerModuleFilter,
    ledgerSearch,
    ledgerSortDir,
    selectedLedgerAccount,
    selectedLedgerAccountIds,
    snapshot.generalLedgerLines,
  ]);

  const ledgerSummary = useMemo(() => {
    const dec = currentTenant.settings.decimals;
    if (isAggregateLedger && selectedLedgerAccount) {
      let count = 0;
      let totalDebit = 0;
      let totalCredit = 0;
      for (const sec of aggregateLedgerSections) {
        count += sec.lines.length;
        totalDebit += sec.totalDebit;
        totalCredit += sec.totalCredit;
      }
      totalDebit = Number(totalDebit.toFixed(dec));
      totalCredit = Number(totalCredit.toFixed(dec));
      const netBalance = Number(
        (selectedLedgerAccount.normalBalance === 'debit'
          ? totalDebit - totalCredit
          : totalCredit - totalDebit
        ).toFixed(dec)
      );
      return { count, postedCount: count, totalDebit, totalCredit, netBalance };
    }
    let totalDebit = 0;
    let totalCredit = 0;
    for (const l of filteredGeneralLedger) {
      totalDebit += l.debit;
      totalCredit += l.credit;
    }
    totalDebit = Number(totalDebit.toFixed(dec));
    totalCredit = Number(totalCredit.toFixed(dec));
    const netBalance = selectedLedgerAccount
      ? Number(
          (selectedLedgerAccount.normalBalance === 'debit'
            ? totalDebit - totalCredit
            : totalCredit - totalDebit
          ).toFixed(dec)
        )
      : Number((totalDebit - totalCredit).toFixed(dec));
    return {
      count: filteredGeneralLedger.length,
      postedCount: filteredGeneralLedger.length,
      totalDebit,
      totalCredit,
      netBalance,
    };
  }, [
    aggregateLedgerSections,
    currentTenant.settings.decimals,
    filteredGeneralLedger,
    isAggregateLedger,
    selectedLedgerAccount,
  ]);

  // =========================================================
  // Dynamic COA-driven Receipt Voucher Form State
  // =========================================================
  const [rcpNumber, setRcpNumber] = useState(() =>
    generateVoucherRef(
      'receipt',
      accountingVouchers.map((v) => v.voucherNumber)
    )
  );
  const [rcpDate, setRcpDate] = useState(() => getTodayDateInput());
  const [rcpChannel, setRcpChannel] = useState<AccountingChannel>('cash');
  const [rcpFromAccountId, setRcpFromAccountId] = useState('coa_110301');
  const [rcpToAccountId, setRcpToAccountId] = useState('coa_110101');
  const [rcpCategory, setRcpCategory] = useState<string>('حسابات العملاء (مبيعات آجلة)');
  const [rcpCustomerId, setRcpCustomerId] = useState('');
  const [rcpSalesRepId, setRcpSalesRepId] = useState('');
  const [rcpSupplierId, setRcpSupplierId] = useState('');
  const [rcpPartyCustom, setRcpPartyCustom] = useState('');
  const [rcpAmountInput, setRcpAmountInput] = useState('');
  const [rcpRef, setRcpRef] = useState('');
  const [rcpNotes, setRcpNotes] = useState('');

  const rcpSelectedFromAcc = useMemo(
    () => postingAccounts.find((a) => a.id === rcpFromAccountId) || null,
    [postingAccounts, rcpFromAccountId]
  );
  const rcpSelectedToAcc = useMemo(
    () => postingAccounts.find((a) => a.id === rcpToAccountId) || null,
    [postingAccounts, rcpToAccountId]
  );

  const inferChannelFromAccount = (acc?: AccountComputedNode | null): AccountingChannel => {
    if (!acc) return 'cash';
    if (acc.systemKey === 'bank_main' || acc.parentId === 'coa_1202' || acc.code.startsWith('1202')) {
      return 'bank';
    }
    return 'cash';
  };

  const handleSelectRcpFromAccount = (accId: string, acc?: AccountComputedNode) => {
    setRcpFromAccountId(accId);
    const resolved = acc || postingAccounts.find((a) => a.id === accId);
    if (resolved) {
      setRcpCategory(resolved.name);
    }
  };

  const handleSelectRcpToAccount = (accId: string, acc?: AccountComputedNode) => {
    setRcpToAccountId(accId);
    const resolved = acc || postingAccounts.find((a) => a.id === accId);
    setRcpChannel(inferChannelFromAccount(resolved));
  };

  // =========================================================
  // Dynamic COA-driven Payment Voucher Form State
  // =========================================================
  const [payNumber, setPayNumber] = useState(() =>
    generateVoucherRef(
      'payment',
      accountingVouchers.map((v) => v.voucherNumber)
    )
  );
  const [payDate, setPayDate] = useState(() => getTodayDateInput());
  const [payChannel, setPayChannel] = useState<AccountingChannel>('cash');
  const [payFromAccountId, setPayFromAccountId] = useState('coa_110101');
  const [payToAccountId, setPayToAccountId] = useState('coa_210101');
  const [payCategory, setPayCategory] = useState<string>('حسابات الموردين الدائنة');
  const [paySupplierId, setPaySupplierId] = useState(suppliers[0]?.id || '');
  const [paySalesRepId, setPaySalesRepId] = useState('');
  const [payPartyCustom, setPayPartyCustom] = useState('');
  const [payAmountInput, setPayAmountInput] = useState('');
  const [payRef, setPayRef] = useState('');
  const [payNotes, setPayNotes] = useState('');

  const paySelectedFromAcc = useMemo(
    () => postingAccounts.find((a) => a.id === payFromAccountId) || null,
    [postingAccounts, payFromAccountId]
  );
  const paySelectedToAcc = useMemo(
    () => postingAccounts.find((a) => a.id === payToAccountId) || null,
    [postingAccounts, payToAccountId]
  );

  const handleSelectPayFromAccount = (accId: string, acc?: AccountComputedNode) => {
    setPayFromAccountId(accId);
    const resolved = acc || postingAccounts.find((a) => a.id === accId);
    setPayChannel(inferChannelFromAccount(resolved));
  };

  const handleSelectPayToAccount = (accId: string, acc?: AccountComputedNode) => {
    setPayToAccountId(accId);
    const resolved = acc || postingAccounts.find((a) => a.id === accId);
    if (resolved) {
      setPayCategory(resolved.name);
    }
  };

  // =========================================================
  // Dynamic COA-driven Journal Voucher Form State
  // =========================================================
  const [jrnNumber, setJrnNumber] = useState(() =>
    generateVoucherRef(
      'journal',
      accountingVouchers.map((v) => v.voucherNumber)
    )
  );
  const [jrnDate, setJrnDate] = useState(() => getTodayDateInput());
  const [jrnPresetId, setJrnPresetId] = useState<string>(JOURNAL_PRESETS[0].id);
  const [jrnFromAccountId, setJrnFromAccountId] = useState<string>(JOURNAL_PRESETS[0].fromId);
  const [jrnToAccountId, setJrnToAccountId] = useState<string>(JOURNAL_PRESETS[0].toId);
  const [jrnChannel, setJrnChannel] = useState<AccountingChannel>(JOURNAL_PRESETS[0].channel);
  const [jrnPartyCustomerId, setJrnPartyCustomerId] = useState('');
  const [jrnSalesRepId, setJrnSalesRepId] = useState('');
  const [jrnPartySupplierId, setJrnPartySupplierId] = useState('');
  const [jrnPartyCustom, setJrnPartyCustom] = useState('');
  const [jrnAmountInput, setJrnAmountInput] = useState('');
  const [jrnRef, setJrnRef] = useState('');
  const [jrnNotes, setJrnNotes] = useState('');

  const jrnSelectedFromAcc = useMemo(
    () => postingAccounts.find((a) => a.id === jrnFromAccountId) || null,
    [jrnFromAccountId, postingAccounts]
  );
  const jrnSelectedToAcc = useMemo(
    () => postingAccounts.find((a) => a.id === jrnToAccountId) || null,
    [jrnToAccountId, postingAccounts]
  );

  const handleSelectJournalPreset = (presetId: string) => {
    setJrnPresetId(presetId);
    const found = JOURNAL_PRESETS.find((p) => p.id === presetId);
    if (found && found.id !== 'custom') {
      setJrnFromAccountId(found.fromId);
      setJrnToAccountId(found.toId);
      setJrnChannel(found.channel);
    }
  };

  // =========================================================
  // Vouchers Archive Filters & Preview
  // =========================================================
  const [vSearch, setVSearch] = useState('');
  const [vTypeFilter, setVTypeFilter] = useState<'all' | AccountingVoucherType>('all');
  const [vChannelFilter, setVChannelFilter] = useState<'all' | AccountingChannel>('all');
  const [vStatusFilter, setVStatusFilter] = useState<'all' | 'posted' | 'draft' | 'voided' | 'reversal'>('all');
  const [vUserFilter, setVUserFilter] = useState<string>('all');
  const [vDatePreset, setVDatePreset] = useState<'all' | 'today' | '7d' | '30d' | 'custom'>('all');
  const [vDateFrom, setVDateFrom] = useState('');
  const [vDateTo, setVDateTo] = useState('');
  const [previewVoucher, setPreviewVoucher] = useState<AccountingVoucher | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [expandedVoucherId, setExpandedVoucherId] = useState<string | null>(null);

  const voucherUsers = useMemo(() => {
    const names = new Set<string>();
    scopedVouchers.forEach((v) => {
      if (v.userName?.trim()) names.add(v.userName.trim());
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'ar'));
  }, [scopedVouchers]);

  const applyVoucherDatePreset = (preset: 'all' | 'today' | '7d' | '30d') => {
    setVDatePreset(preset);
    if (preset === 'all') {
      setVDateFrom('');
      setVDateTo('');
      return;
    }
    const now = new Date();
    const toStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const start = new Date(now);
    if (preset === '7d') start.setDate(now.getDate() - 6);
    if (preset === '30d') start.setDate(now.getDate() - 29);
    const fromStr = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`;
    setVDateFrom(fromStr);
    setVDateTo(toStr);
  };

  const resetVoucherFilters = () => {
    setVSearch('');
    setVTypeFilter('all');
    setVChannelFilter('all');
    setVStatusFilter('all');
    setVUserFilter('all');
    setVDatePreset('all');
    setVDateFrom('');
    setVDateTo('');
  };

  useEffect(() => {
    if (!previewVoucher && !reversingVoucher) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (reversingVoucher) setReversingVoucher(null);
        else if (previewVoucher) setPreviewVoucher(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewVoucher, reversingVoucher]);

  const filteredVouchers = useMemo(() => {
    const q = vSearch.trim().toLowerCase();
    const fromTs = vDateFrom ? new Date(`${vDateFrom}T00:00:00`).getTime() : null;
    const toTs = vDateTo ? new Date(`${vDateTo}T23:59:59.999`).getTime() : null;

    return scopedVouchers
      .filter((v) => {
        if (effectiveBranchFilter !== 'all' && v.branchId !== effectiveBranchFilter) return false;
        if (vTypeFilter !== 'all' && v.type !== vTypeFilter) return false;
        if (vChannelFilter !== 'all' && v.channel !== vChannelFilter) return false;
        if (vUserFilter !== 'all' && v.userName !== vUserFilter) return false;
        if (vStatusFilter === 'posted' && (v.status === 'voided' || v.status === 'draft')) return false;
        if (vStatusFilter === 'draft' && v.status !== 'draft') return false;
        if (vStatusFilter === 'voided' && v.status !== 'voided') return false;
        if (vStatusFilter === 'reversal' && !v.reversedVoucherId) return false;
        const ts = new Date(v.createdAt).getTime();
        if (fromTs !== null && ts < fromTs) return false;
        if (toTs !== null && ts > toTs) return false;
        if (!q) return true;
        return (
          v.voucherNumber.toLowerCase().includes(q) ||
          v.category.toLowerCase().includes(q) ||
          (v.referenceNo || '').toLowerCase().includes(q) ||
          (v.partyName || '').toLowerCase().includes(q) ||
          (v.salesRepName || '').toLowerCase().includes(q) ||
          v.fromAccount.toLowerCase().includes(q) ||
          v.toAccount.toLowerCase().includes(q) ||
          v.notes.toLowerCase().includes(q) ||
          v.userName.toLowerCase().includes(q) ||
          Boolean(v.lines?.some((l) => l.accountName.toLowerCase().includes(q) || (l.memo || '').toLowerCase().includes(q)))
        );
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [
    effectiveBranchFilter,
    scopedVouchers,
    vChannelFilter,
    vDateFrom,
    vDateTo,
    vSearch,
    vStatusFilter,
    vTypeFilter,
    vUserFilter,
  ]);

  const voucherSummary = useMemo(() => {
    let totalReceipts = 0;
    let totalPayments = 0;
    let totalJournals = 0;
    let postedCount = 0;
    let voidedCount = 0;
    for (const v of filteredVouchers) {
      if (v.status === 'voided') {
        voidedCount += 1;
        continue;
      }
      postedCount += 1;
      if (v.type === 'receipt') totalReceipts += v.amount;
      else if (v.type === 'payment') totalPayments += v.amount;
      else totalJournals += v.amount;
    }
    return {
      totalCount: filteredVouchers.length,
      postedCount,
      voidedCount,
      totalReceipts,
      totalPayments,
      totalJournals,
    };
  }, [filteredVouchers]);

  const handleSubmitReceipt = (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number((parseFloat(rcpAmountInput) || 0).toFixed(currentTenant.settings.decimals));
    if (amount <= 0) {
      notifyToast('error', 'أدخل مبلغ القبض بصيغة صحيحة أكبر من الصفر.');
      return;
    }

    const fromNode = postingAccounts.find((a) => a.id === rcpFromAccountId);
    const toNode = postingAccounts.find((a) => a.id === rcpToAccountId);
    if (!fromNode || !toNode) {
      notifyToast('error', 'يرجى تحديد حساب مصدر القبض وحساب الإيداع من شجرة الحسابات.');
      return;
    }
    if (fromNode.id === toNode.id) {
      notifyToast('error', 'لا يمكن أن يكون الحساب الدائن والمدين نفس الحساب.');
      return;
    }

    const isCustomerAcc = fromNode.systemKey === 'customers_ar' || fromNode.parentId === 'coa_1203' || fromNode.code.startsWith('1203');
    const isSupplierAcc = fromNode.systemKey === 'suppliers_ap' || fromNode.parentId === 'coa_2201' || fromNode.code.startsWith('2201');
    const isEquityAcc = fromNode.type === 'equity';

    let partyType: AccountingPartyType = 'other';
    let partyId: string | undefined;
    let partyName: string | undefined;

    if (isCustomerAcc) {
      partyType = 'customer';
      const cust = customers.find((c) => c.id === rcpCustomerId);
      partyId = cust?.id;
      partyName = cust?.name || rcpPartyCustom.trim() || 'عميل';
    } else if (isSupplierAcc) {
      partyType = 'supplier';
      const sup = suppliers.find((s) => s.id === rcpSupplierId);
      partyId = sup?.id;
      partyName = sup?.name || rcpPartyCustom.trim() || 'مورد';
    } else if (isEquityAcc) {
      partyType = 'owner';
      partyName = rcpPartyCustom.trim() || 'المالك / الشركاء';
    } else {
      partyName = rcpPartyCustom.trim() || undefined;
    }

    const channel = inferChannelFromAccount(toNode);
    const resolvedCategory = rcpCategory.trim() || fromNode.name;
    const fromAccount = `${fromNode.code} · ${fromNode.name}${partyName ? ` (${partyName})` : ''}`;
    const toAccount = `${toNode.code} · ${toNode.name}`;

    const rcpRep = rcpSalesRepId
      ? salesReps.find((r) => r.id === rcpSalesRepId)
      : partyType === 'customer' && partyId
      ? salesReps.find((r) => r.id === customers.find((c) => c.id === partyId)?.salesRepId)
      : undefined;

    const created = addAccountingVoucher({
      branchId: targetBranchId,
      voucherNumber: rcpNumber.trim() || nextVoucherRef('receipt', rcpDate),
      type: 'receipt',
      channel,
      fromAccountId: fromNode.id,
      toAccountId: toNode.id,
      fromAccount,
      toAccount,
      category: resolvedCategory,
      partyType,
      partyId,
      partyName,
      salesRepId: rcpRep?.id || undefined,
      salesRepName: rcpRep?.name || undefined,
      amount,
      referenceNo: rcpRef.trim() || undefined,
      notes: rcpNotes.trim(),
      createdAt: buildVoucherIsoTimestamp(rcpDate),
    });

    if (created) {
      setRcpNumber(
        generateVoucherRef('receipt', [...existingVoucherNumbers, created.voucherNumber], rcpDate)
      );
      setRcpAmountInput('');
      setRcpPartyCustom('');
      setRcpSalesRepId('');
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

    const fromNode = postingAccounts.find((a) => a.id === payFromAccountId);
    const toNode = postingAccounts.find((a) => a.id === payToAccountId);
    if (!fromNode || !toNode) {
      notifyToast('error', 'يرجى تحديد حساب مصدر الصرف وحساب الوجهة من شجرة الحسابات.');
      return;
    }
    if (fromNode.id === toNode.id) {
      notifyToast('error', 'لا يمكن أن يكون حساب المصدر والوجهة نفس الحساب.');
      return;
    }

    const payRep = paySalesRepId ? salesReps.find((r) => r.id === paySalesRepId) : undefined;

    const isSupplierAcc = toNode.systemKey === 'suppliers_ap' || toNode.parentId === 'coa_2201' || toNode.code.startsWith('2201');
    const isEmployeeAcc =
      toNode.systemKey === 'payroll_expenses' ||
      toNode.systemKey === 'petty_cash' ||
      toNode.systemKey === 'sales_rep_commissions' ||
      toNode.systemKey === 'sales_rep_commissions_payable' ||
      Boolean(payRep);
    const isOwnerAcc = toNode.systemKey === 'owner_drawings' || toNode.type === 'equity';

    let partyType: AccountingPartyType = 'other';
    let partyId: string | undefined;
    let partyName: string | undefined;

    if (isSupplierAcc) {
      const sup = suppliers.find((s) => s.id === paySupplierId);
      if (!sup) {
        notifyToast('error', 'يرجى اختيار المورد المراد السداد له لربطه بكشف حسابه.');
        return;
      }
      partyType = 'supplier';
      partyId = sup.id;
      partyName = sup.name;
    } else if (isEmployeeAcc) {
      partyType = 'employee';
      partyId = payRep?.id;
      partyName = payRep?.name || payPartyCustom.trim() || 'الموظفين';
    } else if (isOwnerAcc) {
      partyType = 'owner';
      partyName = payPartyCustom.trim() || 'المالك';
    } else {
      partyName = payPartyCustom.trim() || undefined;
    }

    const channel = inferChannelFromAccount(fromNode);
    const resolvedCategory = payCategory.trim() || toNode.name;
    const fromAccount = `${fromNode.code} · ${fromNode.name}`;
    const toAccount = `${toNode.code} · ${toNode.name}${partyName ? ` (${partyName})` : ''}`;

    const created = addAccountingVoucher({
      branchId: targetBranchId,
      voucherNumber: payNumber.trim() || nextVoucherRef('payment', payDate),
      type: 'payment',
      channel,
      fromAccountId: fromNode.id,
      toAccountId: toNode.id,
      fromAccount,
      toAccount,
      category: resolvedCategory,
      partyType,
      partyId,
      partyName,
      salesRepId: payRep?.id || undefined,
      salesRepName: payRep?.name || undefined,
      amount,
      referenceNo: payRef.trim() || undefined,
      notes: payNotes.trim(),
      createdAt: buildVoucherIsoTimestamp(payDate),
    });

    if (created) {
      setPayNumber(
        generateVoucherRef('payment', [...existingVoucherNumbers, created.voucherNumber], payDate)
      );
      setPayAmountInput('');
      setPayPartyCustom('');
      setPaySalesRepId('');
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

    const fromNode = postingAccounts.find((a) => a.id === jrnFromAccountId);
    const toNode = postingAccounts.find((a) => a.id === jrnToAccountId);

    if (!fromNode || !toNode) {
      notifyToast('error', 'يرجى البحث واختيار حساب الدائن وحساب المدين من شجرة الحسابات.');
      return;
    }
    if (fromNode.id === toNode.id) {
      notifyToast('error', 'لا يمكن أن يكون حساب المصدر والوجهة نفس الحساب.');
      return;
    }

    const involvesCustomer =
      fromNode.systemKey === 'customers_ar' || toNode.systemKey === 'customers_ar';
    const involvesSupplier =
      fromNode.systemKey === 'suppliers_ap' || toNode.systemKey === 'suppliers_ap';

    let partyType: AccountingPartyType = 'other';
    let partyId: string | undefined;
    let partyName: string | undefined;

    if (involvesCustomer && jrnPartyCustomerId) {
      const cust = customers.find((c) => c.id === jrnPartyCustomerId);
      if (cust) {
        partyType = 'customer';
        partyId = cust.id;
        partyName = cust.name;
      }
    } else if (involvesSupplier && jrnPartySupplierId) {
      const sup = suppliers.find((s) => s.id === jrnPartySupplierId);
      if (sup) {
        partyType = 'supplier';
        partyId = sup.id;
        partyName = sup.name;
      }
    } else if (jrnPartyCustom.trim()) {
      partyName = jrnPartyCustom.trim();
    }

    const presetLabel =
      jrnPresetId !== 'custom'
        ? JOURNAL_PRESETS.find((p) => p.id === jrnPresetId)?.label
        : undefined;
    const category = presetLabel || `قيد: ${toNode.name} ← ${fromNode.name}`;
    const channel: AccountingChannel =
      inferChannelFromAccount(toNode) === 'bank' || inferChannelFromAccount(fromNode) === 'bank'
        ? 'bank'
        : jrnChannel;

    const jrnRep = jrnSalesRepId
      ? salesReps.find((r) => r.id === jrnSalesRepId)
      : partyType === 'customer' && partyId
      ? salesReps.find((r) => r.id === customers.find((c) => c.id === partyId)?.salesRepId)
      : undefined;

    const created = addAccountingVoucher({
      branchId: targetBranchId,
      voucherNumber: jrnNumber.trim() || nextVoucherRef('journal', jrnDate),
      type: 'journal',
      channel,
      fromAccountId: fromNode.id,
      toAccountId: toNode.id,
      fromAccount: `${fromNode.code} · ${fromNode.name}`,
      toAccount: `${toNode.code} · ${toNode.name}`,
      category,
      partyType,
      partyId,
      partyName,
      salesRepId: jrnRep?.id || undefined,
      salesRepName: jrnRep?.name || undefined,
      amount,
      referenceNo: jrnRef.trim() || undefined,
      notes: jrnNotes.trim(),
      createdAt: buildVoucherIsoTimestamp(jrnDate),
    });

    if (created) {
      setJrnNumber(
        generateVoucherRef('journal', [...existingVoucherNumbers, created.voucherNumber], jrnDate)
      );
      setJrnAmountInput('');
      setJrnRef('');
      setJrnNotes('');
      setJrnPartyCustom('');
      setJrnSalesRepId('');
      setPreviewVoucher(created);
    }
  };

  // Recursive helper for rendering COA Tree Rows
  const renderTreeRows = (nodes: AccountComputedNode[]): React.ReactNode[] => {
    const q = coaSearch.trim().toLowerCase();
    const matchesSearch = (node: AccountComputedNode): boolean => {
      if (!q) return true;
      if (node.code.toLowerCase().includes(q) || node.name.toLowerCase().includes(q)) return true;
      return node.children.some(matchesSearch);
    };

    const rows: React.ReactNode[] = [];
    for (const node of nodes) {
      if (!matchesSearch(node)) continue;
      const hasChildren = node.children.length > 0;
      const isExpanded = q ? true : Boolean(expandedNodes[node.id]);
      const typeMeta = ACCOUNT_TYPE_META[node.type];
      const indentPx = (node.level - 1) * 20;

      rows.push(
        <tr
          key={node.id}
          className={`${
            node.isGroup
              ? 'bg-slate-50/75 dark:bg-slate-950/50 font-bold'
              : 'hover:bg-teal-50/40 dark:hover:bg-slate-800/30'
          }`}
        >
          <td className="py-2.5 px-3 font-mono-tabular whitespace-nowrap text-slate-700 dark:text-slate-200">
            {node.code}
          </td>
          <td className="py-2.5 px-3">
            <div className="flex items-center gap-1.5" style={{ paddingRight: `${indentPx}px` }}>
              {hasChildren || node.isGroup ? (
                <button
                  type="button"
                  onClick={() =>
                    setExpandedNodes((prev) => ({ ...prev, [node.id]: !prev[node.id] }))
                  }
                  className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500"
                >
                  {isExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronLeft className="w-3.5 h-3.5" />
                  )}
                </button>
              ) : (
                <span className="w-4 inline-block text-center text-slate-300">•</span>
              )}
              {editingAccountId === node.id ? (
                <div className="flex items-center gap-1.5 flex-1 min-w-[200px]">
                  <input
                    type="text"
                    value={editingAccountName}
                    onChange={(e) => setEditingAccountName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleSaveAccountName(node);
                      } else if (e.key === 'Escape') {
                        setEditingAccountId(null);
                      }
                    }}
                    autoFocus
                    className="w-full max-w-xs rounded-md border border-teal-500 bg-white dark:bg-slate-950 px-2 py-1 text-xs font-semibold"
                  />
                  <button
                    type="button"
                    onClick={() => handleSaveAccountName(node)}
                    title="حفظ الاسم"
                    className="p-1 rounded bg-teal-700 text-white hover:bg-teal-800"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingAccountId(null)}
                    title="إلغاء"
                    className="p-1 rounded border border-slate-300 dark:border-slate-700 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <>
                  <span className={node.level === 1 ? 'text-sm text-teal-800 dark:text-teal-300' : ''}>
                    {node.name}
                  </span>
                  {node.systemKey === 'delivery_revenue' ? (
                    <span className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300 font-semibold">
                      <Lock className="w-3 h-3" />
                      <span>حساب محمي · مربوط آلياً بالتوصيل</span>
                    </span>
                  ) : !node.isSystem ? (
                    <span className="text-[11px] px-1.5 py-0.5 rounded bg-teal-50 text-teal-700 dark:bg-teal-950/40 dark:text-teal-300">
                      مخصص
                    </span>
                  ) : null}
                </>
              )}
            </div>
          </td>
          <td className="py-2.5 px-3 whitespace-nowrap">
            <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${typeMeta.badgeClass}`}>
              {typeMeta.label}
            </span>
          </td>
          <td className="py-2.5 px-3 whitespace-nowrap text-[11px] text-slate-500">
            {node.isGroup ? 'حساب رئيسي تجميعي' : node.normalBalance === 'debit' ? 'مدين' : 'دائن'}
          </td>
          <td className="py-2.5 px-3 tabular-nums whitespace-nowrap text-slate-600 dark:text-slate-300">
            {node.debitTotal > 0 ? formatMoney(node.debitTotal) : '—'}
          </td>
          <td className="py-2.5 px-3 tabular-nums whitespace-nowrap text-slate-600 dark:text-slate-300">
            {node.creditTotal > 0 ? formatMoney(node.creditTotal) : '—'}
          </td>
          <td
            className={`py-2.5 px-3 tabular-nums font-bold whitespace-nowrap ${
              node.balance > 0
                ? 'text-teal-700 dark:text-teal-400'
                : node.balance < 0
                ? 'text-rose-600'
                : 'text-slate-400'
            }`}
          >
            {node.balance !== 0 ? formatMoney(node.balance) : formatMoney(0)}
          </td>
          <td className="py-2.5 px-3 text-left whitespace-nowrap no-print">
            <div className="inline-flex items-center gap-2">
              {canCoaManage && (
                <button
                  type="button"
                  onClick={() => handleStartEditAccountName(node)}
                  className="text-slate-600 dark:text-slate-300 hover:text-teal-700 dark:hover:text-teal-400 text-[11px] font-semibold inline-flex items-center gap-0.5"
                  title="تعديل اسم الحساب"
                >
                  <Pencil className="w-3 h-3" />
                  <span>تعديل</span>
                </button>
              )}
              {canCoaManage && node.isGroup && node.level < 4 && (
                <button
                  type="button"
                  onClick={() => handleOpenAddAccount(node.id)}
                  className="text-teal-700 dark:text-teal-400 hover:underline text-[11px] font-semibold inline-flex items-center gap-0.5"
                >
                  <Plus className="w-3 h-3" />
                  <span>فرعي</span>
                </button>
              )}
              {!node.isGroup && (
                <button
                  type="button"
                  onClick={() => {
                    setLedgerAccountFilter(node.id);
                    switchViewTab('ledger');
                  }}
                  className="text-indigo-700 dark:text-indigo-400 hover:underline text-[11px] font-semibold"
                >
                  كشف الأستاذ
                </button>
              )}
              {canCoaManage && !node.isSystem && (
                <button
                  type="button"
                  onClick={() => handleDeleteCustomAccount(node)}
                  className="text-rose-600 hover:underline text-[11px]"
                  title="حذف الحساب المخصص"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </td>
        </tr>
      );

      if (hasChildren && isExpanded) {
        rows.push(...renderTreeRows(node.children));
      }
    }
    return rows;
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
      {/* Print Header (hidden on customer statement tab since FormalAccountStatement has its own official A4 letterhead) */}
      {viewTab !== 'analytical_customers' && viewTab !== 'analytical' && (
      <div className="hidden print:block border-b border-slate-300 pb-3 mb-4 text-xs">
        <CompanyDocumentHeader
          tenant={currentTenant}
          compact
          branchLine={
            effectiveBranchFilter === 'all'
              ? 'جميع الفروع'
              : branches.find((b) => b.id === effectiveBranchFilter)?.name
          }
          subtitle={`النظام المحاسبي المتكامل — ${VIEW_PAGE_HEADERS[viewTab].title}`}
        />
      </div>
      )}

      {/* Header — Standalone per page */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Landmark className="w-6 h-6 text-teal-700 dark:text-teal-400" />
            <span>{VIEW_PAGE_HEADERS[viewTab].title}</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {VIEW_PAGE_HEADERS[viewTab].subtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {isSuperAdmin && viewTab !== 'coa' && (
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
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          )}
          {currentTenant.settings.accountingPeriodLockDate && (
            <span
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 font-semibold tabular-nums"
              title="لا يمكن إضافة أو عكس أو حذف قيود في أو قبل هذا التاريخ"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>فترة مقفلة حتى: {currentTenant.settings.accountingPeriodLockDate}</span>
            </span>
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

      {/* Date Filter Bar — Hidden on Chart of Accounts, Period Comparison & Fiscal Rollover */}
      {viewTab !== 'coa' && viewTab !== 'fiscal_rollover' && viewTab !== 'period_compare' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 text-xs no-print">
          <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200 font-semibold">
            <Lock className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
            <span>يعرض العمليات المالية المعتمدة والورديات المغلقة فقط</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <span className="text-slate-500">من:</span>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 tabular-nums"
            />
            <span className="text-slate-500">إلى:</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 tabular-nums"
            />
            {(dateFrom || dateTo) && (
              <button
                type="button"
                onClick={() => {
                  setDateFrom('');
                  setDateTo('');
                }}
                className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                الكل
              </button>
            )}
          </div>
        </div>
      )}

      {/* =========================================================
          TAB 1: OVERVIEW (Liquidity + Shift-Grouped Latest Movements)
         ========================================================= */}
      {viewTab === 'overview' && (
        <div className="space-y-5">
          {/* Liquidity & Balances Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
            <div className="bg-gradient-to-br from-emerald-50 to-white dark:from-emerald-950/30 dark:to-slate-900 border border-emerald-200 dark:border-emerald-800/50 rounded-xl p-4">
              <div className="text-xs text-emerald-800 dark:text-emerald-300 font-semibold flex items-center gap-1.5">
                <Banknote className="w-4 h-4" />
                <span>الصندوق النقدي (120101)</span>
              </div>
              <div className="text-lg font-bold tabular-nums mt-1.5 text-slate-900 dark:text-slate-100">
                {formatMoney(snapshot.cashBalance)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">السيولة الكاش المقفولة</div>
            </div>

            <div className="bg-gradient-to-br from-sky-50 to-white dark:from-sky-950/30 dark:to-slate-900 border border-sky-200 dark:border-sky-800/50 rounded-xl p-4">
              <div className="text-xs text-sky-800 dark:text-sky-300 font-semibold flex items-center gap-1.5">
                <Landmark className="w-4 h-4" />
                <span>البنك والشبكة (120201)</span>
              </div>
              <div className="text-lg font-bold tabular-nums mt-1.5 text-slate-900 dark:text-slate-100">
                {formatMoney(snapshot.bankBalance)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">كي نت/بطاقة + تحويلات</div>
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
              <div className="text-xs text-slate-500 font-semibold">ذمم العملاء (120301)</div>
              <div className="text-lg font-bold tabular-nums mt-1.5 text-amber-600">
                {formatMoney(snapshot.customerReceivables)}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">مبيعات آجلة - تحصيلات</div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 font-semibold">ذمم الموردين (220101)</div>
              <div className="text-lg font-bold tabular-nums mt-1.5 text-rose-600">
                {formatMoney(snapshot.supplierPayables)}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">مشتريات آجلة - سداد</div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 font-semibold">صافي الربح (الأرباح والخسائر)</div>
              <div
                className={`text-lg font-bold tabular-nums mt-1.5 ${
                  snapshot.netProfit >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600'
                }`}
              >
                {formatMoney(snapshot.netProfit)}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                {snapshot.closingStatements.balanceSheet.isBalanced ? 'المركز المالي متزن 100%' : 'تحقق من الميزان'}
              </div>
            </div>
          </div>

          {/* Flows + Financial Position Summary */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs">
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">
                حركة الأموال المعتمدة (حسب إجماليات الورديات والعمليات)
              </h3>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                <div className="py-2 flex justify-between">
                  <span className="text-slate-600 dark:text-slate-300">+ صافي مبيعات الورديات النقدية</span>
                  <strong className="tabular-nums text-emerald-700 dark:text-emerald-400">{formatMoney(snapshot.posCashIn)}</strong>
                </div>
                <div className="py-2 flex justify-between">
                  <span className="text-slate-600 dark:text-slate-300">+ صافي مبيعات الورديات البنكية (شبكة)</span>
                  <strong className="tabular-nums text-sky-700 dark:text-sky-400">{formatMoney(snapshot.posBankIn)}</strong>
                </div>
                <div className="py-2 flex justify-between">
                  <span className="text-slate-600 dark:text-slate-300">+ مقبوضات سندات القبض</span>
                  <strong className="tabular-nums text-emerald-700 dark:text-emerald-400">{formatMoney(snapshot.receiptTotal)}</strong>
                </div>
                <div className="py-2 flex justify-between">
                  <span className="text-slate-600 dark:text-slate-300">- المدفوع على فواتير المشتريات</span>
                  <strong className="tabular-nums text-rose-600">-{formatMoney(snapshot.purchaseCashOut)}</strong>
                </div>
                <div className="py-2 flex justify-between">
                  <span className="text-slate-600 dark:text-slate-300">- إجمالي مصروفات الورديات المعتمدة</span>
                  <strong className="tabular-nums text-rose-600">-{formatMoney(snapshot.shiftExpensesOut)}</strong>
                </div>
                <div className="py-2 flex justify-between">
                  <span className="text-slate-600 dark:text-slate-300">- مدفوعات سندات الصرف</span>
                  <strong className="tabular-nums text-rose-600">-{formatMoney(snapshot.paymentTotal)}</strong>
                </div>
                <div className="py-2 flex justify-between font-bold bg-slate-50 dark:bg-slate-950/60 px-2 rounded">
                  <span>التحويلات الداخلية (سندات اليومية)</span>
                  <span className="tabular-nums text-indigo-700 dark:text-indigo-400">
                    {formatMoney(snapshot.journalTotal)} ({snapshot.journalCount} قيد)
                  </span>
                </div>
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">
                  ملخص المركز المالي الختامي والمخزون
                </h3>
                <button
                  type="button"
                  onClick={() => switchViewTab('closing_balance_sheet')}
                  className="text-teal-700 dark:text-teal-400 font-semibold hover:underline"
                >
                  عرض الميزانية العمومية ←
                </button>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                <div className="py-2 flex justify-between">
                  <span className="text-slate-600 dark:text-slate-300">الأصول الثابتة (11)</span>
                  <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.balanceSheet.assets.fixedAssets.totalFixedAssets)}</strong>
                </div>
                <div className="py-2 flex justify-between">
                  <span className="text-slate-600 dark:text-slate-300">الأصول المتداولة (12) — تشمل المخزون ({formatMoney(snapshot.inventoryCostValue)})</span>
                  <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.balanceSheet.assets.currentAssets.totalCurrentAssets)}</strong>
                </div>
                <div className="py-2 flex justify-between">
                  <span className="text-slate-600 dark:text-slate-300">صافي المشتريات (41)</span>
                  <strong className="tabular-nums text-orange-700 dark:text-orange-400">{formatMoney(snapshot.closingStatements.trading.netPurchases)}</strong>
                </div>
                <div className="py-2 flex justify-between">
                  <span className="text-slate-600 dark:text-slate-300">الخصوم الثابتة (21) + المتداولة (22)</span>
                  <strong className="tabular-nums text-rose-600">
                    {formatMoney(snapshot.closingStatements.balanceSheet.liabilities.totalLiabilities)}
                  </strong>
                </div>
                <div className="py-2 flex justify-between font-bold">
                  <span>إجمالي الأصول في الميزانية العمومية</span>
                  <span className="tabular-nums text-teal-700 dark:text-teal-400">{formatMoney(snapshot.totalAssetsEstimate)}</span>
                </div>
                <div className="py-2 flex justify-between font-bold bg-teal-50 dark:bg-teal-950/30 px-2 rounded text-teal-800 dark:text-teal-300">
                  <span>حقوق الملكية ضمن الخصوم (23)</span>
                  <span className="tabular-nums">{formatMoney(snapshot.netEquityEstimate)}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Latest Unified Ledger Preview (POS STRICTLY GROUPED BY SHIFT TOTALS) */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-bold text-sm">أحدث الحركات المالية المربوطة من جميع أقسام النظام</span>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  تظهر عمليات نقاط البيع مجمّعة كـ <strong>إجماليات الورديات المغلقة والمعتمدة</strong> فقط
                </p>
              </div>
              <div className="flex items-center gap-3 text-xs">
                <button
                  type="button"
                  onClick={() => switchViewTab('ledger')}
                  className="text-indigo-700 dark:text-indigo-400 font-semibold hover:underline"
                >
                  فتح دفتر الأستاذ العام ←
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('accounting_report')}
                  className="text-teal-700 dark:text-teal-400 font-semibold hover:underline"
                >
                  التقرير الموحد الكامل ←
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">التاريخ</th>
                    <th className="py-2.5 px-3">المصدر والحالة</th>
                    <th className="py-2.5 px-3">المرجع</th>
                    <th className="py-2.5 px-3">البيان</th>
                    <th className="py-2.5 px-3">من حساب</th>
                    <th className="py-2.5 px-3">إلى حساب</th>
                    <th className="py-2.5 px-3">وارد (+)</th>
                    <th className="py-2.5 px-3">صادر (-)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {snapshot.ledger.slice(0, 12).map((entry) => (
                    <tr
                      key={entry.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30"
                    >
                      <td className="py-2 px-3 tabular-nums text-slate-500 whitespace-nowrap">
                        {formatDateTimeEn(entry.createdAt)}
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap">
                        <div className="font-semibold">{entry.sourceLabel}</div>
                        {entry.isShiftTotal ? (
                          <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded text-[11px] font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                            وردية مقفولة ومعتمدة
                          </span>
                        ) : (
                          <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded text-[11px] font-semibold bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            قيد مرحّل
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 font-mono-tabular whitespace-nowrap">{entry.referenceNo}</td>
                      <td className="py-2 px-3">{entry.description}</td>
                      <td className="py-2 px-3 text-slate-600 dark:text-slate-300">{entry.fromAccount}</td>
                      <td className="py-2 px-3 text-slate-600 dark:text-slate-300">{entry.toAccount}</td>
                      <td className="py-2 px-3 tabular-nums font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                        {entry.inflow > 0 ? formatMoney(entry.inflow) : '—'}
                      </td>
                      <td className="py-2 px-3 tabular-nums font-bold text-rose-600 whitespace-nowrap">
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
          TAB 2: HIERARCHICAL CHART OF ACCOUNTS (شجرة الحسابات — عرض الشجرتين)
         ========================================================= */}
      {viewTab === 'coa' && (
        <ChartOfAccountsSplitView
          chartAccounts={snapshot.chartAccounts}
          accountList={snapshot.accountList}
          chartTree={snapshot.chartTree}
          groupAccounts={groupAccounts}
          branches={branches}
          defaultBranchId={targetBranchId}
          currency={currentTenant.settings.currency}
          canManage={canCoaManage}
          formatMoney={formatMoney}
          suggestNextChildCode={suggestNextChildCode}
          onSaveAccount={handleSaveSplitCoaAccount}
          onDeleteAccount={handleDeleteSplitCoaAccount}
          onOpenLedgerForAccount={(accountId) => {
            setLedgerAccountFilter(accountId);
            switchViewTab('ledger');
          }}
          onExportCsv={() =>
            exportCsv(
              `chart-of-accounts-${currentTenant.slug}.csv`,
              ['رمز الحساب', 'اسم الحساب', 'الاسم اللاتيني', 'المستوى', 'النوع', 'طبيعة الحساب', 'إجمالي مدين', 'إجمالي دائن', 'الرصيد'],
              snapshot.accountList.map((a) => [
                a.code,
                a.name,
                a.nameEn || '',
                a.level,
                ACCOUNT_TYPE_META[a.type].label,
                a.isGroup ? 'تجميعي' : a.normalBalance === 'debit' ? 'مدين' : 'دائن',
                a.debitTotal,
                a.creditTotal,
                a.balance,
              ])
            )
          }
          onClose={() => switchViewTab('overview')}
        />
      )}

      {(viewTab === 'closing_trading' ||
        viewTab === 'closing' ||
        viewTab === 'closing_pnl' ||
        viewTab === 'closing_balance_sheet' ||
        viewTab === 'closing_trial_balance') &&
        !canClosingReports && (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs text-slate-500">
            ليس لديك صلاحية استعراض الحسابات الختامية وميزان المراجعة.
          </div>
        )}

      {/* =========================================================
          TAB 3A: TRADING ACCOUNT (حساب المتاجرة — مستقل بطباعته وتصديره)
         ========================================================= */}
      {(viewTab === 'closing_trading' || viewTab === 'closing') && canClosingReports && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 font-semibold">
                صافي المبيعات: <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.trading.netSales)}</strong>
              </span>
              <span className="px-3 py-1.5 rounded-lg bg-orange-50 dark:bg-orange-950/30 text-orange-800 dark:text-orange-300 font-semibold">
                صافي المشتريات: <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.trading.netPurchases)}</strong>
              </span>
              <span className="px-3 py-1.5 rounded-lg bg-teal-50 dark:bg-teal-950/30 text-teal-800 dark:text-teal-300 font-bold">
                مجمل الربح التجاري: <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.trading.grossProfit)}</strong>
              </span>
            </div>
            <div className="flex items-center gap-2 no-print">
              <button
                type="button"
                onClick={() => printDocument()}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>طباعة حساب المتاجرة</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const t = snapshot.closingStatements.trading;
                  const rows: (string | number)[][] = [
                    ['الإيرادات التجارية', sysLabel('sales_revenue', 'إجمالي مبيعات نقاط البيع (310101)'), t.salesRevenue],
                    ['خصومات ومردودات', sysLabel('sales_returns', 'مرتجعات المبيعات (310102)'), -t.salesReturns],
                    ['خصومات ومردودات', sysLabel('sales_discounts', 'الخصومات المسموحة للعملاء (310103)'), -t.salesDiscounts],
                    ['ملخص', 'صافي المبيعات التجارية', t.netSales],
                    ['صافي المشتريات', sysLabel('gross_purchases', 'إجمالي المشتريات (410101)'), t.grossPurchases],
                    ['صافي المشتريات', sysLabel('purchase_expenses', 'إجمالي المصروفات الشرائية والنقل (410102)'), t.purchaseExpenses],
                    ['صافي المشتريات', sysLabel('purchase_returns', 'مردودات المشتريات (410103)'), -t.purchaseReturns],
                    ['صافي المشتريات', sysLabel('earned_discount', 'الخصم المكتسب (410104)'), -t.earnedDiscount],
                    ['ملخص', 'صافي المشتريات (41)', t.netPurchases],
                    ['التكاليف', sysLabel('cogs', 'تغير المخزون وتكلفة المبيعات المحققة (420101)'), t.inventoryCostChange],
                    ...t.customCosts.map((cc) => ['تكاليف إضافية', `${cc.name} (${cc.code})`, cc.amount]),
                    ['ملخص', 'إجمالي تكلفة البضاعة المباعة (التكاليف)', t.cogs],
                    ['النتيجة', 'مجمل الربح التجاري (يُرحّل لحساب الأرباح والخسائر)', t.grossProfit],
                  ];
                  exportCsv(
                    `trading-account-${currentTenant.slug}.csv`,
                    ['القسم', 'البند / الحساب', 'المبلغ'],
                    rows
                  );
                }}
                className="px-3 py-1.5 rounded-lg bg-teal-700 text-white font-semibold inline-flex items-center gap-1.5 hover:bg-teal-800"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تصدير حساب المتاجرة CSV</span>
              </button>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs max-w-4xl">
            <h3 className="font-bold text-sm text-teal-800 dark:text-teal-300 border-b border-slate-200 dark:border-slate-800 pb-2">
              حساب المتاجرة (المبيعات والتكاليف — صافي المشتريات)
            </h3>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              <div className="py-2 flex justify-between">
                <span>{sysLabel('sales_revenue', 'إجمالي مبيعات نقاط البيع (310101)')}</span>
                <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.trading.salesRevenue)}</strong>
              </div>
              <div className="py-2 flex justify-between text-rose-600">
                <span>(-) {sysLabel('sales_returns', 'مرتجعات المبيعات (310102)')}</span>
                <strong className="tabular-nums">-{formatMoney(snapshot.closingStatements.trading.salesReturns)}</strong>
              </div>
              <div className="py-2 flex justify-between text-amber-600">
                <span>(-) {sysLabel('sales_discounts', 'الخصومات المسموحة للعملاء (310103)')}</span>
                <strong className="tabular-nums">-{formatMoney(snapshot.closingStatements.trading.salesDiscounts)}</strong>
              </div>
              <div className="py-2 flex justify-between font-bold bg-slate-50 dark:bg-slate-950/60 px-2 rounded">
                <span>= صافي المبيعات التجارية</span>
                <span className="tabular-nums">{formatMoney(snapshot.closingStatements.trading.netSales)}</span>
              </div>

              <div className="pt-3 pb-1 font-bold text-orange-800 dark:text-orange-300">
                تكلفة البضاعة المباعة — صافي المشتريات (41 / 42):
              </div>
              <div className="py-1.5 pr-3 flex justify-between text-slate-700 dark:text-slate-300">
                <span>{sysLabel('gross_purchases', 'إجمالي المشتريات (410101)')}</span>
                <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.trading.grossPurchases)}</strong>
              </div>
              <div className="py-1.5 pr-3 flex justify-between text-slate-700 dark:text-slate-300">
                <span>(+) {sysLabel('purchase_expenses', 'إجمالي المصروفات الشرائية والنقل (410102)')}</span>
                <strong className="tabular-nums">+{formatMoney(snapshot.closingStatements.trading.purchaseExpenses)}</strong>
              </div>
              <div className="py-1.5 pr-3 flex justify-between text-emerald-700 dark:text-emerald-400">
                <span>(-) {sysLabel('purchase_returns', 'مردودات المشتريات (410103)')}</span>
                <strong className="tabular-nums">-{formatMoney(snapshot.closingStatements.trading.purchaseReturns)}</strong>
              </div>
              <div className="py-1.5 pr-3 flex justify-between text-emerald-700 dark:text-emerald-400">
                <span>(-) {sysLabel('earned_discount', 'الخصم المكتسب (410104)')}</span>
                <strong className="tabular-nums">-{formatMoney(snapshot.closingStatements.trading.earnedDiscount)}</strong>
              </div>
              <div className="py-2 flex justify-between font-bold bg-orange-50/70 dark:bg-orange-950/30 px-2 rounded text-orange-900 dark:text-orange-200">
                <span>= صافي المشتريات (41)</span>
                <span className="tabular-nums">{formatMoney(snapshot.closingStatements.trading.netPurchases)}</span>
              </div>
              <div className="py-2 flex justify-between text-slate-700 dark:text-slate-300">
                <span>(+/-) {sysLabel('cogs', 'تغير المخزون وتكلفة المبيعات المحققة (420101)')}</span>
                <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.trading.inventoryCostChange)}</strong>
              </div>
              {snapshot.closingStatements.trading.customCosts.map((cc) => (
                <div key={cc.accountId} className="py-2 flex justify-between text-orange-700 dark:text-orange-300">
                  <span>
                    (+) {cc.name} ({cc.code})
                  </span>
                  <strong className="tabular-nums">{formatMoney(cc.amount)}</strong>
                </div>
              ))}
              <div className="py-2 flex justify-between font-semibold bg-slate-50 dark:bg-slate-950/60 px-2 rounded text-slate-800 dark:text-slate-200">
                <span>(-) إجمالي تكلفة البضاعة المباعة (التكاليف)</span>
                <strong className="tabular-nums">-{formatMoney(snapshot.closingStatements.trading.cogs)}</strong>
              </div>
              <div className="py-2.5 flex justify-between font-bold bg-teal-50 dark:bg-teal-950/30 px-2.5 rounded text-teal-800 dark:text-teal-300 text-sm">
                <span>= مجمل الربح التجاري (يُرحّل لحساب الأرباح والخسائر)</span>
                <span className="tabular-nums">{formatMoney(snapshot.closingStatements.trading.grossProfit)}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================
          TAB 3B: PROFIT & LOSS (حساب الأرباح والخسائر — مستقل بطباعته وتصديره)
         ========================================================= */}
      {viewTab === 'closing_pnl' && canClosingReports && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-3 py-1.5 rounded-lg bg-teal-50 dark:bg-teal-950/30 text-teal-800 dark:text-teal-300 font-semibold">
                مجمل الربح المرحّل: <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.profitAndLoss.grossProfit)}</strong>
              </span>
              <span className="px-3 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 font-semibold">
                إجمالي المصروفات: <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.profitAndLoss.totalDebits)}</strong>
              </span>
              <span
                className={`px-3 py-1.5 rounded-lg font-bold ${
                  snapshot.closingStatements.profitAndLoss.netProfit >= 0
                    ? 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                    : 'bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-300'
                }`}
              >
                صافي الربح: <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.profitAndLoss.netProfit)}</strong>
              </span>
            </div>
            <div className="flex items-center gap-2 no-print">
              <button
                type="button"
                onClick={() => printDocument()}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>طباعة الأرباح والخسائر</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const p = snapshot.closingStatements.profitAndLoss;
                  const rows: (string | number)[][] = [
                    ['الإيرادات والأرباح', 'مجمل الربح المرحّل من حساب المتاجرة', p.grossProfit],
                    ['الإيرادات والأرباح', sysLabel('other_revenue', 'إيرادات إضافية ومتنوعة (320101)'), p.otherRevenue],
                    ['الإيرادات والأرباح', sysLabel('delivery_revenue', 'إيرادات التوصيل والشحن (المتجر الإلكتروني) (320104)'), p.deliveryRevenue],
                    ['الإيرادات والأرباح', sysLabel('inventory_surplus', 'فائض تسويات الجرد المخزني (320102)'), p.inventorySurplus],
                    ...(p.cashVarianceGain > 0
                      ? [['الإيرادات والأرباح', sysLabel('cash_variance_gain', 'زيادة الصندوق النقدي في الورديات (320103)'), p.cashVarianceGain] as [string, string, number]]
                      : []),
                    ['ملخص', 'إجمالي جانب الإيرادات والأرباح', p.totalCredits],
                    ['المصروفات والخسائر', sysLabel('shift_expenses', 'مصروفات الورديات المباشرة (510101)'), p.shiftExpenses],
                    ['المصروفات والخسائر', sysLabel('payroll_expenses', 'رواتب وأجور الموظفين (510102)'), p.payrollExpenses],
                    ...(p.salesRepCommissions > 0
                      ? [['المصروفات والخسائر', sysLabel('sales_rep_commissions', 'عمولات مناديب المبيعات والتحصيل (510105)'), p.salesRepCommissions] as [string, string, number]]
                      : []),
                    ['المصروفات والخسائر', sysLabel('rent_utilities', 'إيجار ومرافق وكهرباء (510103)'), p.rentUtilities],
                    ['المصروفات والخسائر', sysLabel('operating_expenses', 'مصروفات تشغيلية وعمومية أخرى (510104)'), p.operatingExpenses],
                    ['المصروفات والخسائر', sysLabel('waste_loss', 'خسائر التوالف المخزنية المعتمدة (520101)'), p.wasteLoss],
                    ['المصروفات والخسائر', sysLabel('inventory_deficit', 'عجز تسويات الجرد المخزني (520102)'), p.inventoryDeficit],
                    ...(p.cashVarianceLoss > 0
                      ? [['المصروفات والخسائر', sysLabel('cash_variance_loss', 'عجز الصندوق النقدي في الورديات (520103)'), p.cashVarianceLoss] as [string, string, number]]
                      : []),
                    ...p.customExpenses.map((ce) => ['مصروفات مخصصة', `${ce.name} (${ce.code})`, ce.amount]),
                    ['ملخص', 'إجمالي المصروفات التشغيلية والخسائر', p.totalDebits],
                    ['النتيجة النهائية', 'صافي الربح / (الخسارة) النهائي', p.netProfit],
                  ];
                  exportCsv(
                    `profit-and-loss-${currentTenant.slug}.csv`,
                    ['القسم', 'البند / الحساب', 'المبلغ'],
                    rows
                  );
                }}
                className="px-3 py-1.5 rounded-lg bg-teal-700 text-white font-semibold inline-flex items-center gap-1.5 hover:bg-teal-800"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تصدير الأرباح والخسائر CSV</span>
              </button>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs max-w-4xl">
            <h3 className="font-bold text-sm text-indigo-800 dark:text-indigo-300 border-b border-slate-200 dark:border-slate-800 pb-2">
              حساب الأرباح والخسائر (الإيرادات الأخرى والمصروفات التشغيلية)
            </h3>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              <div className="py-2 flex justify-between font-semibold">
                <span>مجمل الربح المرحّل من حساب المتاجرة</span>
                <strong className="tabular-nums text-teal-700 dark:text-teal-400">
                  {formatMoney(snapshot.closingStatements.profitAndLoss.grossProfit)}
                </strong>
              </div>
              <div className="py-2 flex justify-between">
                <span>(+) {sysLabel('other_revenue', 'إيرادات إضافية ومتنوعة (320101)')}</span>
                <strong className="tabular-nums text-emerald-700 dark:text-emerald-400">
                  +{formatMoney(snapshot.closingStatements.profitAndLoss.otherRevenue)}
                </strong>
              </div>
              <div className="py-2 flex justify-between">
                <span>(+) {sysLabel('delivery_revenue', 'إيرادات التوصيل والشحن (المتجر الإلكتروني) (320104)')}</span>
                <strong className="tabular-nums text-emerald-700 dark:text-emerald-400">
                  +{formatMoney(snapshot.closingStatements.profitAndLoss.deliveryRevenue)}
                </strong>
              </div>
              <div className="py-2 flex justify-between">
                <span>(+) {sysLabel('inventory_surplus', 'فائض تسويات الجرد المخزني (320102)')}</span>
                <strong className="tabular-nums text-emerald-700 dark:text-emerald-400">
                  +{formatMoney(snapshot.closingStatements.profitAndLoss.inventorySurplus)}
                </strong>
              </div>
              {snapshot.closingStatements.profitAndLoss.cashVarianceGain > 0 && (
                <div className="py-2 flex justify-between">
                  <span>(+) {sysLabel('cash_variance_gain', 'زيادة الصندوق النقدي في الورديات (320103)')}</span>
                  <strong className="tabular-nums text-emerald-700 dark:text-emerald-400">
                    +{formatMoney(snapshot.closingStatements.profitAndLoss.cashVarianceGain)}
                  </strong>
                </div>
              )}
              <div className="pt-3 pb-1 font-bold text-rose-700 dark:text-rose-300">
                المصروفات (5 — منفصلة عن تكاليف المشتريات):
              </div>
              <div className="py-2 flex justify-between text-rose-600">
                <span>(-) {sysLabel('shift_expenses', 'مصروفات الورديات المباشرة (510101)')}</span>
                <strong className="tabular-nums">-{formatMoney(snapshot.closingStatements.profitAndLoss.shiftExpenses)}</strong>
              </div>
              <div className="py-2 flex justify-between text-rose-600">
                <span>(-) {sysLabel('payroll_expenses', 'رواتب وأجور الموظفين (510102)')}</span>
                <strong className="tabular-nums">-{formatMoney(snapshot.closingStatements.profitAndLoss.payrollExpenses)}</strong>
              </div>
              {snapshot.closingStatements.profitAndLoss.salesRepCommissions > 0 && (
                <div className="py-2 flex justify-between text-rose-600">
                  <span>(-) {sysLabel('sales_rep_commissions', 'عمولات مناديب المبيعات والتحصيل (510105)')}</span>
                  <strong className="tabular-nums">-{formatMoney(snapshot.closingStatements.profitAndLoss.salesRepCommissions)}</strong>
                </div>
              )}
              <div className="py-2 flex justify-between text-rose-600">
                <span>(-) {sysLabel('rent_utilities', 'إيجار ومرافق وكهرباء (510103)')}</span>
                <strong className="tabular-nums">-{formatMoney(snapshot.closingStatements.profitAndLoss.rentUtilities)}</strong>
              </div>
              <div className="py-2 flex justify-between text-rose-600">
                <span>(-) {sysLabel('operating_expenses', 'مصروفات تشغيلية وعمومية أخرى (510104)')}</span>
                <strong className="tabular-nums">-{formatMoney(snapshot.closingStatements.profitAndLoss.operatingExpenses)}</strong>
              </div>
              <div className="py-2 flex justify-between text-rose-600">
                <span>(-) {sysLabel('waste_loss', 'خسائر التوالف (520101)')} + {sysLabel('inventory_deficit', 'عجز الجرد (520102)')}</span>
                <strong className="tabular-nums">
                  -{formatMoney(
                    snapshot.closingStatements.profitAndLoss.wasteLoss +
                      snapshot.closingStatements.profitAndLoss.inventoryDeficit
                  )}
                </strong>
              </div>
              {snapshot.closingStatements.profitAndLoss.cashVarianceLoss > 0 && (
                <div className="py-2 flex justify-between text-rose-600">
                  <span>(-) {sysLabel('cash_variance_loss', 'عجز الصندوق النقدي في الورديات (520103)')}</span>
                  <strong className="tabular-nums">
                    -{formatMoney(snapshot.closingStatements.profitAndLoss.cashVarianceLoss)}
                  </strong>
                </div>
              )}
              {snapshot.closingStatements.profitAndLoss.customExpenses.map((ce) => (
                <div key={ce.accountId} className="py-2 flex justify-between text-rose-600">
                  <span>
                    (-) {ce.name} ({ce.code})
                  </span>
                  <strong className="tabular-nums">-{formatMoney(ce.amount)}</strong>
                </div>
              ))}
              <div className="py-2 flex justify-between font-semibold bg-rose-50/50 dark:bg-rose-950/20 px-2 rounded text-rose-700 dark:text-rose-300">
                <span>إجمالي المصروفات التشغيلية والخسائر</span>
                <strong className="tabular-nums">-{formatMoney(snapshot.closingStatements.profitAndLoss.totalDebits)}</strong>
              </div>
              <div
                className={`py-2.5 flex justify-between font-bold px-2.5 rounded text-sm ${
                  snapshot.closingStatements.profitAndLoss.netProfit >= 0
                    ? 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                    : 'bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-300'
                }`}
              >
                <span>= صافي الربح / (الخسارة) النهائي (يُرحّل لحقوق الملكية)</span>
                <span className="tabular-nums">{formatMoney(snapshot.closingStatements.profitAndLoss.netProfit)}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================
          TAB 3C: BALANCE SHEET (الميزانية العمومية — مستقلة بطباعتها وتصديرها)
         ========================================================= */}
      {viewTab === 'closing_balance_sheet' && canClosingReports && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold ${
                  snapshot.closingStatements.balanceSheet.isBalanced
                    ? 'bg-teal-50 text-teal-800 border border-teal-200 dark:bg-teal-950/40 dark:text-teal-300 dark:border-teal-800'
                    : 'bg-rose-50 text-rose-800 border border-rose-200'
                }`}
              >
                {snapshot.closingStatements.balanceSheet.isBalanced ? (
                  <CheckCircle2 className="w-4 h-4 text-teal-600" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-600" />
                )}
                <span>
                  الميزانية العمومية:{' '}
                  {snapshot.closingStatements.balanceSheet.isBalanced
                    ? 'متزنة 100% (الأصول = الخصوم وحقوق الملكية)'
                    : `فارق ${formatMoney(snapshot.closingStatements.balanceSheet.difference)}`}
                </span>
              </span>
              <span className="px-3 py-1.5 rounded-lg bg-sky-50 dark:bg-sky-950/30 text-sky-800 dark:text-sky-300 font-semibold">
                إجمالي الأصول: <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.balanceSheet.assets.totalAssets)}</strong>
              </span>
              <span className="px-3 py-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/30 text-indigo-800 dark:text-indigo-300 font-semibold">
                الخصوم وحقوق الملكية: <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.balanceSheet.liabilities.totalLiabilitiesAndEquity)}</strong>
              </span>
            </div>

            <div className="flex items-center gap-2 no-print">
              <button
                type="button"
                onClick={() => printDocument()}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>طباعة الميزانية العمومية</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const bs = snapshot.closingStatements.balanceSheet;
                  const rows: (string | number)[][] = [
                    ['الأصول الثابتة (11)', sysLabel('fixed_equipment', 'أجهزة نقاط البيع والمعدات (110101)'), bs.assets.fixedAssets.fixedEquipment],
                    ['الأصول الثابتة (11)', sysLabel('fixed_furniture', 'الأثاث والتجهيزات والمركبات (110102)'), bs.assets.fixedAssets.fixedFurniture],
                    ...bs.assets.fixedAssets.customFixedAssets.map((fa) => ['الأصول الثابتة (11)', `${fa.name} (${fa.code})`, fa.amount]),
                    ['ملخص الأصول', 'مجموع الأصول الثابتة', bs.assets.fixedAssets.totalFixedAssets],
                    ['الأصول المتداولة (12)', sysLabel('cash_main', 'الصندوق النقدي الرئيسي (120101)'), bs.assets.currentAssets.cashMain],
                    ['الأصول المتداولة (12)', sysLabel('petty_cash', 'عهد الموظفين والسلف (120102)'), bs.assets.currentAssets.pettyCash],
                    ['الأصول المتداولة (12)', sysLabel('cash_under_collection', 'نقدية تحت التحصيل (120103)'), bs.assets.currentAssets.cashUnderCollection],
                    ['الأصول المتداولة (12)', sysLabel('bank_main', 'الحساب البنكي والشبكة (120201)'), bs.assets.currentAssets.bankMain],
                    ['الأصول المتداولة (12)', sysLabel('customers_ar', 'حسابات العملاء المدينة (120301)'), bs.assets.currentAssets.customersReceivable],
                    ['الأصول المتداولة (12)', sysLabel('inventory', 'مخزون البضاعة بالتكلفة (120401)'), bs.assets.currentAssets.inventory],
                    ...(Math.abs(bs.assets.currentAssets.vatInput) > 0.0001
                      ? [['الأصول المتداولة (12)', sysLabel('vat_input', 'ضريبة المدخلات القابلة للاسترداد (120402)'), bs.assets.currentAssets.vatInput]]
                      : []),
                    ...(bs.assets.currentAssets.supplierAdvances > 0
                      ? [['الأصول المتداولة (12)', 'دفعات مقدمة للموردين', bs.assets.currentAssets.supplierAdvances]]
                      : []),
                    ...bs.assets.currentAssets.customCurrentAssets.map((ca) => ['الأصول المتداولة (12)', `${ca.name} (${ca.code})`, ca.amount]),
                    ['ملخص الأصول', 'مجموع الأصول المتداولة', bs.assets.currentAssets.totalCurrentAssets],
                    ['إجمالي الأصول', 'إجمالي الأصول (الثابتة + المتداولة)', bs.assets.totalAssets],
                    ['الخصوم الثابتة (21)', sysLabel('long_term_loans', 'قروض وتسهيلات تمويلية طويلة الأجل (210101)'), bs.liabilities.fixedLiabilities.longTermLoans],
                    ['الخصوم الثابتة (21)', sysLabel('long_term_provisions', 'مخصصات والتزامات ثابتة أخرى (210102)'), bs.liabilities.fixedLiabilities.longTermProvisions],
                    ...bs.liabilities.fixedLiabilities.customFixedLiabilities.map((fl) => ['الخصوم الثابتة (21)', `${fl.name} (${fl.code})`, fl.amount]),
                    ['ملخص الخصوم', 'مجموع الخصوم الثابتة', bs.liabilities.fixedLiabilities.totalFixedLiabilities],
                    ['الخصوم المتداولة (22)', sysLabel('suppliers_ap', 'حسابات الموردين الدائنة (220101)'), bs.liabilities.currentLiabilities.suppliersPayable],
                    ['الخصوم المتداولة (22)', sysLabel('vat_payable', 'ضريبة القيمة المضافة المحصلة (220201)'), bs.liabilities.currentLiabilities.vatPayable],
                    ...(bs.liabilities.currentLiabilities.salesRepCommissionsPayable > 0
                      ? [['الخصوم المتداولة (22)', sysLabel('sales_rep_commissions_payable', 'عمولات المناديب المستحقة للدفع (220202)'), bs.liabilities.currentLiabilities.salesRepCommissionsPayable]]
                      : []),
                    ...(bs.liabilities.currentLiabilities.customerAdvances > 0
                      ? [['الخصوم المتداولة (22)', 'دفعات مقدمة من عملاء', bs.liabilities.currentLiabilities.customerAdvances]]
                      : []),
                    ...bs.liabilities.currentLiabilities.customCurrentLiabilities.map((cl) => ['الخصوم المتداولة (22)', `${cl.name} (${cl.code})`, cl.amount]),
                    ['ملخص الخصوم', 'مجموع الخصوم المتداولة', bs.liabilities.currentLiabilities.totalCurrentLiabilities],
                    ['حقوق الملكية (23)', sysLabel('capital', 'رأس المال والأرصدة الافتتاحية (230101)'), bs.liabilities.equity.capitalAndOpening],
                    ['حقوق الملكية (23)', sysLabel('shift_float', 'عهد أوائل الورديات الافتتاحية (230102)'), bs.liabilities.equity.shiftOpeningFloats],
                    ['حقوق الملكية (23)', 'صافي ربح / (خسارة) الفترة', bs.liabilities.equity.netProfit],
                    ['حقوق الملكية (23)', sysLabel('owner_drawings', 'مسحوبات المالك (230103)'), -bs.liabilities.equity.ownerDrawings],
                    ...bs.liabilities.equity.customEquity.map((ce) => ['حقوق الملكية (23)', `${ce.name} (${ce.code})`, ce.amount]),
                    ['ملخص حقوق الملكية', 'مجموع حقوق الملكية', bs.liabilities.equity.totalEquity],
                    ['إجمالي الخصوم والملكية', 'إجمالي الخصوم وحقوق الملكية', bs.liabilities.totalLiabilitiesAndEquity],
                  ];
                  exportCsv(
                    `balance-sheet-${currentTenant.slug}.csv`,
                    ['القسم', 'البند / الحساب', 'المبلغ'],
                    rows
                  );
                }}
                className="px-3 py-1.5 rounded-lg bg-teal-700 text-white font-semibold inline-flex items-center gap-1.5 hover:bg-teal-800"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تصدير الميزانية العمومية CSV</span>
              </button>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs">
            <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100 border-b border-slate-200 dark:border-slate-800 pb-2">
              قائمة المركز المالي — الميزانية العمومية (Balance Sheet)
            </h3>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Assets: Fixed + Current */}
              <div className="space-y-2">
                <div className="font-bold text-sky-800 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/30 px-3 py-1.5 rounded-lg">
                  جانب الأصول (أصول ثابتة + أصول متداولة)
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  <div className="py-1.5 font-bold text-sky-700 dark:text-sky-400">
                    أ. الأصول الثابتة (11)
                  </div>
                  <div className="py-2 pr-3 flex justify-between">
                    <span>{sysLabel('fixed_equipment', 'أجهزة نقاط البيع والمعدات (110101)')}</span>
                    <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.balanceSheet.assets.fixedAssets.fixedEquipment)}</strong>
                  </div>
                  <div className="py-2 pr-3 flex justify-between">
                    <span>{sysLabel('fixed_furniture', 'الأثاث والتجهيزات والمركبات (110102)')}</span>
                    <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.balanceSheet.assets.fixedAssets.fixedFurniture)}</strong>
                  </div>
                  {snapshot.closingStatements.balanceSheet.assets.fixedAssets.customFixedAssets.map((fa) => (
                    <div key={fa.accountId} className="py-2 pr-3 flex justify-between">
                      <span>
                        {fa.name} ({fa.code})
                      </span>
                      <strong className="tabular-nums">{formatMoney(fa.amount)}</strong>
                    </div>
                  ))}
                  <div className="py-2 flex justify-between font-semibold bg-slate-50 dark:bg-slate-950/50 px-2 rounded">
                    <span>مجموع الأصول الثابتة</span>
                    <span className="tabular-nums">{formatMoney(snapshot.closingStatements.balanceSheet.assets.fixedAssets.totalFixedAssets)}</span>
                  </div>

                  <div className="pt-3 pb-1.5 font-bold text-sky-700 dark:text-sky-400">
                    ب. الأصول المتداولة (12)
                  </div>
                  <div className="py-2 pr-3 flex justify-between">
                    <span>{sysLabel('cash_main', 'الصندوق النقدي الرئيسي (120101)')}</span>
                    <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.balanceSheet.assets.currentAssets.cashMain)}</strong>
                  </div>
                  <div className="py-2 pr-3 flex justify-between">
                    <span>{sysLabel('petty_cash', 'عهد الموظفين والسلف (120102)')}</span>
                    <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.balanceSheet.assets.currentAssets.pettyCash)}</strong>
                  </div>
                  <div className="py-2 pr-3 flex justify-between">
                    <span>{sysLabel('cash_under_collection', 'نقدية تحت التحصيل (120103)')}</span>
                    <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.balanceSheet.assets.currentAssets.cashUnderCollection)}</strong>
                  </div>
                  <div className="py-2 pr-3 flex justify-between">
                    <span>{sysLabel('bank_main', 'الحساب البنكي والشبكة (120201)')}</span>
                    <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.balanceSheet.assets.currentAssets.bankMain)}</strong>
                  </div>
                  <div className="py-2 pr-3 flex justify-between">
                    <span>{sysLabel('customers_ar', 'حسابات العملاء المدينة (120301)')}</span>
                    <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.balanceSheet.assets.currentAssets.customersReceivable)}</strong>
                  </div>
                  <div className="py-2 pr-3 flex justify-between">
                    <span>{sysLabel('inventory', 'مخزون البضاعة بالتكلفة (120401)')}</span>
                    <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.balanceSheet.assets.currentAssets.inventory)}</strong>
                  </div>
                  {Math.abs(snapshot.closingStatements.balanceSheet.assets.currentAssets.vatInput) > 0.0001 && (
                    <div className="py-2 pr-3 flex justify-between">
                      <span>{sysLabel('vat_input', 'ضريبة المدخلات القابلة للاسترداد (120402)')}</span>
                      <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.balanceSheet.assets.currentAssets.vatInput)}</strong>
                    </div>
                  )}
                  {snapshot.closingStatements.balanceSheet.assets.currentAssets.supplierAdvances > 0 && (
                    <div className="py-2 pr-3 flex justify-between">
                      <span>دفعات مقدمة للموردين</span>
                      <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.balanceSheet.assets.currentAssets.supplierAdvances)}</strong>
                    </div>
                  )}
                  {snapshot.closingStatements.balanceSheet.assets.currentAssets.customCurrentAssets.map((ca) => (
                    <div key={ca.accountId} className="py-2 pr-3 flex justify-between">
                      <span>
                        {ca.name} ({ca.code})
                      </span>
                      <strong className="tabular-nums">{formatMoney(ca.amount)}</strong>
                    </div>
                  ))}
                  <div className="py-2 flex justify-between font-semibold bg-slate-50 dark:bg-slate-950/50 px-2 rounded">
                    <span>مجموع الأصول المتداولة</span>
                    <span className="tabular-nums">{formatMoney(snapshot.closingStatements.balanceSheet.assets.currentAssets.totalCurrentAssets)}</span>
                  </div>

                  <div className="py-2.5 flex justify-between font-bold bg-sky-50 dark:bg-sky-950/40 px-2.5 rounded text-sm text-sky-900 dark:text-sky-200">
                    <span>إجمالي الأصول (الثابتة + المتداولة)</span>
                    <span className="tabular-nums">{formatMoney(snapshot.closingStatements.balanceSheet.assets.totalAssets)}</span>
                  </div>
                </div>
              </div>

              {/* Liabilities: Fixed Liabilities + Current Liabilities + Equity */}
              <div className="space-y-2">
                <div className="font-bold text-indigo-800 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/30 px-3 py-1.5 rounded-lg">
                  جانب الخصوم (ثابتة + متداولة + حقوق الملكية ضمن الخصوم)
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  <div className="py-1.5 font-bold text-rose-700 dark:text-rose-400">
                    أ. الخصوم الثابتة — طويلة الأجل (21)
                  </div>
                  <div className="py-2 pr-3 flex justify-between">
                    <span>{sysLabel('long_term_loans', 'قروض وتسهيلات تمويلية طويلة الأجل (210101)')}</span>
                    <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.balanceSheet.liabilities.fixedLiabilities.longTermLoans)}</strong>
                  </div>
                  <div className="py-2 pr-3 flex justify-between">
                    <span>{sysLabel('long_term_provisions', 'مخصصات والتزامات ثابتة أخرى (210102)')}</span>
                    <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.balanceSheet.liabilities.fixedLiabilities.longTermProvisions)}</strong>
                  </div>
                  {snapshot.closingStatements.balanceSheet.liabilities.fixedLiabilities.customFixedLiabilities.map((fl) => (
                    <div key={fl.accountId} className="py-2 pr-3 flex justify-between">
                      <span>
                        {fl.name} ({fl.code})
                      </span>
                      <strong className="tabular-nums">{formatMoney(fl.amount)}</strong>
                    </div>
                  ))}
                  <div className="py-2 flex justify-between font-semibold bg-slate-50 dark:bg-slate-950/50 px-2 rounded">
                    <span>مجموع الخصوم الثابتة</span>
                    <span className="tabular-nums">{formatMoney(snapshot.closingStatements.balanceSheet.liabilities.fixedLiabilities.totalFixedLiabilities)}</span>
                  </div>

                  <div className="pt-3 pb-1.5 font-bold text-rose-700 dark:text-rose-400">
                    ب. الخصوم المتداولة — قصيرة الأجل (22)
                  </div>
                  <div className="py-2 pr-3 flex justify-between">
                    <span>{sysLabel('suppliers_ap', 'حسابات الموردين الدائنة (220101)')}</span>
                    <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.balanceSheet.liabilities.currentLiabilities.suppliersPayable)}</strong>
                  </div>
                  <div className="py-2 pr-3 flex justify-between">
                    <span>{sysLabel('vat_payable', 'ضريبة القيمة المضافة المحصلة (220201)')}</span>
                    <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.balanceSheet.liabilities.currentLiabilities.vatPayable)}</strong>
                  </div>
                  {snapshot.closingStatements.balanceSheet.liabilities.currentLiabilities.salesRepCommissionsPayable > 0 && (
                    <div className="py-2 pr-3 flex justify-between">
                      <span>{sysLabel('sales_rep_commissions_payable', 'عمولات المناديب المستحقة للدفع (220202)')}</span>
                      <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.balanceSheet.liabilities.currentLiabilities.salesRepCommissionsPayable)}</strong>
                    </div>
                  )}
                  {snapshot.closingStatements.balanceSheet.liabilities.currentLiabilities.customerAdvances > 0 && (
                    <div className="py-2 pr-3 flex justify-between">
                      <span>أرصدة دائنة / دفعات مقدمة من عملاء</span>
                      <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.balanceSheet.liabilities.currentLiabilities.customerAdvances)}</strong>
                    </div>
                  )}
                  {snapshot.closingStatements.balanceSheet.liabilities.currentLiabilities.customCurrentLiabilities.map((cl) => (
                    <div key={cl.accountId} className="py-2 pr-3 flex justify-between">
                      <span>
                        {cl.name} ({cl.code})
                      </span>
                      <strong className="tabular-nums">{formatMoney(cl.amount)}</strong>
                    </div>
                  ))}
                  <div className="py-2 flex justify-between font-semibold bg-slate-50 dark:bg-slate-950/50 px-2 rounded">
                    <span>مجموع الخصوم المتداولة</span>
                    <span className="tabular-nums">{formatMoney(snapshot.closingStatements.balanceSheet.liabilities.currentLiabilities.totalCurrentLiabilities)}</span>
                  </div>

                  <div className="pt-3 pb-1.5 font-bold text-indigo-700 dark:text-indigo-400">
                    ج. حقوق الملكية (ضمن الخصوم — 23)
                  </div>
                  <div className="py-2 pr-3 flex justify-between">
                    <span>{sysLabel('capital', 'رأس المال والأرصدة الافتتاحية (230101)')}</span>
                    <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.balanceSheet.liabilities.equity.capitalAndOpening)}</strong>
                  </div>
                  <div className="py-2 pr-3 flex justify-between">
                    <span>{sysLabel('shift_float', 'عهد أوائل الورديات الافتتاحية (230102)')}</span>
                    <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.balanceSheet.liabilities.equity.shiftOpeningFloats)}</strong>
                  </div>
                  {snapshot.closingStatements.balanceSheet.liabilities.equity.retainedEarnings !== 0 && (
                    <div className="py-2 pr-3 flex justify-between">
                      <span>{sysLabel('retained_earnings', 'أرباح وخسائر الفترة المرحلة (230104)')}</span>
                      <strong className="tabular-nums">{formatMoney(snapshot.closingStatements.balanceSheet.liabilities.equity.retainedEarnings)}</strong>
                    </div>
                  )}
                  <div className="py-2 pr-3 flex justify-between">
                    <span>صافي ربح / (خسارة) الفترة</span>
                    <strong
                      className={`tabular-nums ${
                        snapshot.closingStatements.balanceSheet.liabilities.equity.netProfit >= 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-600'
                      }`}
                    >
                      {formatMoney(snapshot.closingStatements.balanceSheet.liabilities.equity.netProfit)}
                    </strong>
                  </div>
                  {snapshot.closingStatements.balanceSheet.liabilities.equity.ownerDrawings !== 0 && (
                    <div className="py-2 pr-3 flex justify-between text-rose-600">
                      <span>(-) {sysLabel('owner_drawings', 'مسحوبات المالك (230103)')}</span>
                      <strong className="tabular-nums">-{formatMoney(snapshot.closingStatements.balanceSheet.liabilities.equity.ownerDrawings)}</strong>
                    </div>
                  )}
                  {snapshot.closingStatements.balanceSheet.liabilities.equity.customEquity.map((ce) => (
                    <div key={ce.accountId} className="py-2 pr-3 flex justify-between">
                      <span>
                        {ce.name} ({ce.code})
                      </span>
                      <strong className="tabular-nums">{formatMoney(ce.amount)}</strong>
                    </div>
                  ))}
                  <div className="py-2 flex justify-between font-semibold bg-indigo-50/60 dark:bg-indigo-950/30 px-2 rounded text-indigo-800 dark:text-indigo-200">
                    <span>مجموع حقوق الملكية</span>
                    <span className="tabular-nums">{formatMoney(snapshot.closingStatements.balanceSheet.liabilities.equity.totalEquity)}</span>
                  </div>

                  <div className="py-2.5 flex justify-between font-bold bg-indigo-50 dark:bg-indigo-950/40 px-2.5 rounded text-sm text-indigo-900 dark:text-indigo-200">
                    <span>إجمالي الخصوم وحقوق الملكية</span>
                    <span className="tabular-nums">{formatMoney(snapshot.closingStatements.balanceSheet.liabilities.totalLiabilitiesAndEquity)}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================
          TAB 3D: TRIAL BALANCE (ميزان المراجعة — مستقل بطباعته وتصديره)
         ========================================================= */}
      {viewTab === 'closing_trial_balance' && canClosingReports && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold ${
                  snapshot.trialBalance.isBalanced
                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                    : 'bg-rose-50 text-rose-800 border border-rose-200'
                }`}
              >
                {snapshot.trialBalance.isBalanced ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-600" />
                )}
                <span>
                  ميزان المراجعة: {snapshot.trialBalance.isBalanced ? 'متزن 100% (المدين = الدائن)' : 'يوجد فارق'}
                </span>
              </span>
              <span className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 font-semibold">
                عدد الحسابات الفرعية: <strong className="tabular-nums">{snapshot.trialBalance.rows.length}</strong>
              </span>
            </div>

            <div className="flex items-center gap-2 no-print">
              <button
                type="button"
                onClick={() => printDocument()}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>طباعة ميزان المراجعة</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  exportCsv(
                    `trial-balance-${currentTenant.slug}.csv`,
                    ['رمز الحساب', 'اسم الحساب', 'التصنيف', 'مجموع مدين', 'مجموع دائن', 'رصيد مدين', 'رصيد دائن'],
                    [
                      ...snapshot.trialBalance.rows.map((r) => [
                        r.code,
                        r.name,
                        ACCOUNT_TYPE_META[r.type].label,
                        r.debitTotal,
                        r.creditTotal,
                        r.debitBalance,
                        r.creditBalance,
                      ]),
                      [
                        '',
                        'الإجمالي العام لميزان المراجعة',
                        '',
                        snapshot.trialBalance.totalDebit,
                        snapshot.trialBalance.totalCredit,
                        snapshot.trialBalance.totalDebitBalance,
                        snapshot.trialBalance.totalCreditBalance,
                      ],
                    ]
                  )
                }
                className="px-3 py-1.5 rounded-lg bg-teal-700 text-white font-semibold inline-flex items-center gap-1.5 hover:bg-teal-800"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تصدير ميزان المراجعة CSV</span>
              </button>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="font-bold text-sm">ميزان المراجعة بالمجاميع والأرصدة (Trial Balance)</span>
              <span className="text-xs text-slate-500 tabular-nums">{snapshot.trialBalance.rows.length} حساب فرعي</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">الرمز</th>
                    <th className="py-2.5 px-3">اسم الحساب</th>
                    <th className="py-2.5 px-3">التصنيف</th>
                    <th className="py-2.5 px-3">مجموع مدين</th>
                    <th className="py-2.5 px-3">مجموع دائن</th>
                    <th className="py-2.5 px-3">رصيد مدين</th>
                    <th className="py-2.5 px-3">رصيد دائن</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {snapshot.trialBalance.rows.map((row) => (
                    <tr key={row.accountId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-2 px-3 font-mono-tabular">{row.code}</td>
                      <td className="py-2 px-3 font-semibold">{row.name}</td>
                      <td className="py-2 px-3">{ACCOUNT_TYPE_META[row.type].label}</td>
                      <td className="py-2 px-3 tabular-nums">{row.debitTotal > 0 ? formatMoney(row.debitTotal) : '—'}</td>
                      <td className="py-2 px-3 tabular-nums">{row.creditTotal > 0 ? formatMoney(row.creditTotal) : '—'}</td>
                      <td className="py-2 px-3 tabular-nums font-bold text-sky-700 dark:text-sky-400">
                        {row.debitBalance > 0 ? formatMoney(row.debitBalance) : '—'}
                      </td>
                      <td className="py-2 px-3 tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                        {row.creditBalance > 0 ? formatMoney(row.creditBalance) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-slate-100 dark:bg-slate-950 font-bold border-t-2 border-slate-300 dark:border-slate-700">
                  <tr>
                    <td colSpan={3} className="py-3 px-3 text-sm">
                      الإجمالي العام لميزان المراجعة
                    </td>
                    <td className="py-3 px-3 tabular-nums">{formatMoney(snapshot.trialBalance.totalDebit)}</td>
                    <td className="py-3 px-3 tabular-nums">{formatMoney(snapshot.trialBalance.totalCredit)}</td>
                    <td className="py-3 px-3 tabular-nums text-sky-700 dark:text-sky-400">
                      {formatMoney(snapshot.trialBalance.totalDebitBalance)}
                    </td>
                    <td className="py-3 px-3 tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatMoney(snapshot.trialBalance.totalCreditBalance)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </div>
      )}

      {(viewTab === 'analytical_customers' ||
        viewTab === 'analytical' ||
        viewTab === 'analytical_suppliers' ||
        viewTab === 'analytical_branches' ||
        viewTab === 'analytical_shifts' ||
        viewTab === 'analytical_categories') &&
        !canAnalytical && (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs text-slate-500">
            ليس لديك صلاحية استعراض الحسابات التحليلية ومراكز التكلفة.
          </div>
        )}

      {/* =========================================================
          TAB 4A: ANALYTICAL CUSTOMERS (تحليلي العملاء — صفحة مستقلة)
         ========================================================= */}
      {(viewTab === 'analytical_customers' || viewTab === 'analytical') && canAnalytical && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden no-print">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="font-bold text-sm">دفتر الأستاذ التحليلي للعملاء (الذمم المدينة)</span>
              <span className="text-xs text-slate-500 tabular-nums">
                {snapshot.analytical.customers.length} عميل — اضغط على أي عميل لفتح كشف حسابه ومراجعة المستندات
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">العميل</th>
                    <th className="py-2.5 px-3">الهاتف</th>
                    <th className="py-2.5 px-3">مبيعات آجلة (مدين)</th>
                    <th className="py-2.5 px-3">سندات قبض وتحصيل (دائن)</th>
                    <th className="py-2.5 px-3">صافي الذمة المستحقة لنا</th>
                    <th className="py-2.5 px-3 text-left no-print">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {snapshot.analytical.customers.map((c) => {
                    const fullCust = customers.find((item) => item.id === c.customerId);
                    const repName =
                      fullCust?.salesRepName ||
                      salesReps.find((r) => r.id === fullCust?.salesRepId)?.name;
                    const isSelected = selectedStatementCustomerId === c.customerId;
                    return (
                      <tr
                        key={c.customerId}
                        onClick={() => setSelectedStatementCustomerId(c.customerId)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-teal-50/80 dark:bg-teal-950/40'
                            : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                        }`}
                      >
                        <td className="py-2.5 px-3 font-bold">
                          <div>{c.customerName}</div>
                          {(fullCust?.accountNumber || repName) && (
                            <div className="text-[11px] font-normal text-slate-500">
                              {fullCust?.accountNumber ? `حساب: ${fullCust.accountNumber}` : ''}
                              {fullCust?.accountNumber && repName ? ' · ' : ''}
                              {repName ? `المندوب: ${repName}` : ''}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono-tabular text-slate-500">{c.phone}</td>
                        <td className="py-2.5 px-3 tabular-nums">{formatMoney(c.creditSales)}</td>
                        <td className="py-2.5 px-3 tabular-nums text-emerald-700 dark:text-emerald-400">
                          {formatMoney(c.receipts)}
                        </td>
                        <td
                          className={`py-2.5 px-3 tabular-nums font-bold ${
                            c.netReceivable > 0 ? 'text-amber-600' : c.netReceivable < 0 ? 'text-sky-700' : 'text-slate-400'
                          }`}
                        >
                          {formatMoney(c.netReceivable)}
                        </td>
                        <td className="py-2.5 px-3 text-left no-print whitespace-nowrap space-x-3 space-x-reverse">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedStatementCustomerId(c.customerId);
                            }}
                            className="text-teal-700 dark:text-teal-400 font-semibold hover:underline"
                          >
                            كشف الحساب
                          </button>
                          {canReceipt && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSelectRcpFromAccount('coa_110301');
                                setRcpCustomerId(c.customerId);
                                if (fullCust?.salesRepId) setRcpSalesRepId(fullCust.salesRepId);
                                if (c.netReceivable > 0) setRcpAmountInput(String(c.netReceivable));
                                switchViewTab('receipt');
                              }}
                              className="text-emerald-700 dark:text-emerald-400 font-semibold hover:underline"
                            >
                              سند قبض ←
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <CustomerStatementPanel
            customerId={selectedStatementCustomerId}
            onSelectCustomerId={setSelectedStatementCustomerId}
            scopedInvoices={scopedInvoices}
            scopedVouchers={scopedVouchers}
            onCreateReceipt={
              canReceipt
                ? (custId, balance) => {
                    const fullCust = customers.find((item) => item.id === custId);
                    handleSelectRcpFromAccount('coa_110301');
                    setRcpCustomerId(custId);
                    if (fullCust?.salesRepId) setRcpSalesRepId(fullCust.salesRepId);
                    if (balance > 0) setRcpAmountInput(String(balance));
                    switchViewTab('receipt');
                  }
                : undefined
            }
            onCreateSalesReturn={() => {
              setActiveTab('sales_returns');
              setActiveSubTab('create');
            }}
          />
        </div>
      )}

      {/* =========================================================
          TAB 4B: ANALYTICAL SUPPLIERS (تحليلي الموردين — صفحة مستقلة)
         ========================================================= */}
      {viewTab === 'analytical_suppliers' && canAnalytical && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <span className="font-bold text-sm">دفتر الأستاذ التحليلي للموردين (الذمم الدائنة)</span>
            <span className="text-xs text-slate-500 tabular-nums">{snapshot.analytical.suppliers.length} مورد</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-3">المورد</th>
                  <th className="py-2.5 px-3">رصيد افتتاحي</th>
                  <th className="py-2.5 px-3">صافي المشتريات</th>
                  <th className="py-2.5 px-3">مدفوع بالفواتير</th>
                  <th className="py-2.5 px-3">سندات صرف</th>
                  <th className="py-2.5 px-3">صافي المستحق للمورد</th>
                  <th className="py-2.5 px-3 text-left no-print">سداد</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {snapshot.analytical.suppliers.map((sup) => (
                  <tr key={sup.supplierId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    <td className="py-2.5 px-3 font-bold">
                      <div>{sup.supplierName}</div>
                      <div className="text-[11px] font-mono-tabular text-slate-400">{sup.phone}</div>
                    </td>
                    <td className="py-2.5 px-3 tabular-nums">{formatMoney(sup.openingBalance)}</td>
                    <td className="py-2.5 px-3 tabular-nums">{formatMoney(sup.netPurchases)}</td>
                    <td className="py-2.5 px-3 tabular-nums">{formatMoney(sup.paidOnPurchases)}</td>
                    <td className="py-2.5 px-3 tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatMoney(sup.voucherPayments)}
                    </td>
                    <td
                      className={`py-2.5 px-3 tabular-nums font-bold ${
                        sup.netPayable > 0 ? 'text-rose-600' : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {formatMoney(sup.netPayable)}
                    </td>
                    <td className="py-2.5 px-3 text-left no-print whitespace-nowrap space-x-3 space-x-reverse">
                      <button
                        type="button"
                        onClick={() => {
                          try {
                            window.sessionStorage.setItem('mizan_selected_supplier_id', sup.supplierId);
                          } catch {
                            // ignore storage errors
                          }
                          setActiveTab('suppliers');
                          setActiveSubTab('statement');
                        }}
                        className="text-teal-700 dark:text-teal-400 font-semibold hover:underline"
                      >
                        كشف الحساب
                      </button>
                      {canPayment && (
                        <button
                          type="button"
                          onClick={() => {
                            handleSelectPayToAccount('coa_210101');
                            setPaySupplierId(sup.supplierId);
                            if (sup.netPayable > 0) setPayAmountInput(String(sup.netPayable));
                            switchViewTab('payment');
                          }}
                          className="text-rose-700 dark:text-rose-400 font-semibold hover:underline"
                        >
                          سند صرف ←
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =========================================================
          TAB 4C: BRANCH COST CENTERS (مراكز التكلفة والفروع — صفحة مستقلة)
         ========================================================= */}
      {viewTab === 'analytical_branches' && canAnalytical && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <span className="font-bold text-sm">مراكز التكلفة والربحية حسب الفرع</span>
            <span className="text-xs text-slate-500 tabular-nums">{snapshot.analytical.branches.length} فرع</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-3">الفرع (مركز التكلفة)</th>
                  <th className="py-2.5 px-3">الورديات المغلقة</th>
                  <th className="py-2.5 px-3">صافي المبيعات</th>
                  <th className="py-2.5 px-3">تكلفة المبيعات</th>
                  <th className="py-2.5 px-3">مجمل الربح</th>
                  <th className="py-2.5 px-3">المصاريف</th>
                  <th className="py-2.5 px-3">تسويات وتوالف</th>
                  <th className="py-2.5 px-3">صافي الربح</th>
                  <th className="py-2.5 px-3">تقييم المخزون</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {snapshot.analytical.branches.map((br) => (
                  <tr key={br.branchId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    <td className="py-2.5 px-3 font-bold">
                      <span className="inline-flex items-center gap-1.5">
                        <Building2 className="w-3.5 h-3.5 text-teal-700" />
                        <span>{br.branchName}</span>
                      </span>
                      <span className="text-[11px] font-mono-tabular text-slate-400 mr-1.5">({br.branchCode})</span>
                    </td>
                    <td className="py-2.5 px-3 tabular-nums">
                      {br.closedShiftCount} مغلقة
                    </td>
                    <td className="py-2.5 px-3 tabular-nums font-semibold">{formatMoney(br.netSales)}</td>
                    <td className="py-2.5 px-3 tabular-nums">{formatMoney(br.cogs)}</td>
                    <td className="py-2.5 px-3 tabular-nums text-teal-700 dark:text-teal-400 font-semibold">
                      {formatMoney(br.grossProfit)}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums text-rose-600">{formatMoney(br.expenses)}</td>
                    <td className="py-2.5 px-3 tabular-nums">{formatMoney(br.wasteAndAdj)}</td>
                    <td
                      className={`py-2.5 px-3 tabular-nums font-bold ${
                        br.netProfit >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600'
                      }`}
                    >
                      {formatMoney(br.netProfit)}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums">{formatMoney(br.inventoryCostValue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =========================================================
          TAB 4D: ANALYTICAL SHIFTS & REGISTERS (تحليلي الصناديق والورديات — صفحة مستقلة)
         ========================================================= */}
      {viewTab === 'analytical_shifts' && canAnalytical && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <span className="font-bold text-sm">الحساب التحليلي للورديات وإقفال الصناديق</span>
            <span className="text-xs text-slate-500 tabular-nums">{snapshot.analytical.shifts.length} وردية</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-3">الوردية / الفرع</th>
                  <th className="py-2.5 px-3">الكاشير</th>
                  <th className="py-2.5 px-3">الحالة بالأستاذ</th>
                  <th className="py-2.5 px-3">عهدة افتتاحية</th>
                  <th className="py-2.5 px-3">صافي المبيعات</th>
                  <th className="py-2.5 px-3">كاش / شبكة / آجل</th>
                  <th className="py-2.5 px-3">المصاريف</th>
                  <th className="py-2.5 px-3">المتوقع بالصندوق</th>
                  <th className="py-2.5 px-3">العجز / الزيادة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {snapshot.analytical.shifts.map((sh) => (
                  <tr key={sh.shiftId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    <td className="py-2.5 px-3">
                      <div className="font-bold">{sh.branchName}</div>
                      <div className="text-[11px] tabular-nums text-slate-400">
                        {formatDateTimeEn(sh.closedAt || sh.openedAt)}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-semibold">{sh.userName}</td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 font-semibold">
                        مغلقة ومعتمدة بالأستاذ
                      </span>
                    </td>
                    <td className="py-2.5 px-3 tabular-nums">{formatMoney(sh.openingCash)}</td>
                    <td className="py-2.5 px-3 tabular-nums font-bold">{formatMoney(sh.salesNet)}</td>
                    <td className="py-2.5 px-3 tabular-nums text-[11px]">
                      <div>نقدي: {formatMoney(sh.cashSales)}</div>
                      <div>شبكة: {formatMoney(sh.bankSales)}</div>
                      {sh.underCollectionSales !== 0 && <div>تحت التحصيل: {formatMoney(sh.underCollectionSales)}</div>}
                      {sh.creditSales !== 0 && <div>آجل: {formatMoney(sh.creditSales)}</div>}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums text-rose-600">{formatMoney(sh.expensesTotal)}</td>
                    <td className="py-2.5 px-3 tabular-nums font-semibold">{formatMoney(sh.expectedCash)}</td>
                    <td
                      className={`py-2.5 px-3 tabular-nums font-bold ${
                        sh.variance < 0
                          ? 'text-rose-600'
                          : sh.variance > 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-slate-400'
                      }`}
                    >
                      {sh.closingCash === null ? '—' : formatMoney(sh.variance)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =========================================================
          TAB 4E: ANALYTICAL CATEGORIES (تحليل بنود المصروفات والإيرادات — صفحة مستقلة)
         ========================================================= */}
      {viewTab === 'analytical_categories' && canAnalytical && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <span className="font-bold text-sm">التحليل التفصيلي لبنود المصروفات والإيرادات التشغيلية</span>
            <span className="text-xs text-slate-500 tabular-nums">{snapshot.analytical.categoriesBreakdown.length} بند</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-3">البند</th>
                  <th className="py-2.5 px-3">التصنيف</th>
                  <th className="py-2.5 px-3">عدد الحركات</th>
                  <th className="py-2.5 px-3">الإجمالي</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {snapshot.analytical.categoriesBreakdown.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-slate-400">
                      لا توجد بنود مصروفات أو إيرادات مسجلة ضمن الفترة المحددة.
                    </td>
                  </tr>
                ) : (
                  snapshot.analytical.categoriesBreakdown.map((cat, idx) => (
                    <tr key={idx}>
                      <td className="py-2.5 px-3 font-bold">{cat.category}</td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`px-2 py-0.5 rounded font-semibold ${
                            cat.kind === 'revenue'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                          }`}
                        >
                          {cat.kind === 'revenue' ? 'إيراد' : 'مصروف'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 tabular-nums">{cat.count}</td>
                      <td className="py-2.5 px-3 tabular-nums font-bold">{formatMoney(cat.amount)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =========================================================
          TAB 5: GENERAL LEDGER (دفتر الأستاذ العام)
         ========================================================= */}
      {viewTab === 'ledger' && (
        <div className="space-y-3">
          {/* Compact Searchable Account Picker & Filter Bar */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-2.5 text-xs no-print">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-end">
              <div className="sm:col-span-2 lg:col-span-5 min-w-0">
                <AccountSearchPicker
                  label="الحساب (فرعي / رئيسي / تجميعي)"
                  accounts={visibleLedgerAccounts}
                  groupAccounts={groupAccounts}
                  value={ledgerAccountFilter}
                  onChange={(id) => setLedgerAccountFilter(id)}
                  allowAllOption
                  allOptionLabel={`جميع الحسابات (${snapshot.generalLedgerLines.length} قيد)`}
                  placeholder="ابحث بالرمز أو اسم الحساب..."
                  formatMoney={formatMoney}
                  hideBalanceLabel
                />
              </div>

              <div className="lg:col-span-4 min-w-0">
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  بحث في المراجع والبيان
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={ledgerSearch}
                    onChange={(e) => setLedgerSearch(e.target.value)}
                    placeholder="رقم مرجع، بيان، مستخدم..."
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pr-8 pl-2.5 py-2"
                  />
                </div>
              </div>

              <div className="lg:col-span-3 min-w-0">
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">المصدر</label>
                <select
                  value={ledgerModuleFilter}
                  onChange={(e) => setLedgerModuleFilter(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2"
                >
                  <option value="all">الكل</option>
                  <option value="pos_shift">ورديات POS المغلقة</option>
                  <option value="purchases">المشتريات والمرتجعات</option>
                  <option value="warehouse">المخازن</option>
                  <option value="accounting">السندات المالية</option>
                  <option value="opening">القيد الافتتاحي</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-slate-500">ترتيب القيود:</span>
                <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5">
                  <button
                    type="button"
                    onClick={() => setLedgerSortDir('desc')}
                    className={`px-2.5 py-1 rounded-md font-semibold ${
                      ledgerSortDir === 'desc'
                        ? 'bg-white dark:bg-slate-900 text-teal-700 dark:text-teal-400 shadow-xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    الأحدث أولاً
                  </button>
                  <button
                    type="button"
                    onClick={() => setLedgerSortDir('asc')}
                    className={`px-2.5 py-1 rounded-md font-semibold ${
                      ledgerSortDir === 'asc'
                        ? 'bg-white dark:bg-slate-900 text-teal-700 dark:text-teal-400 shadow-xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    الأقدم أولاً (تسلسل تراكمي)
                  </button>
                </div>

                {(ledgerAccountFilter !== 'all' ||
                  ledgerModuleFilter !== 'all' ||
                  ledgerSearch.trim()) && (
                  <button
                    type="button"
                    onClick={() => {
                      setLedgerAccountFilter('all');
                      setLedgerModuleFilter('all');
                      setLedgerSearch('');
                    }}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-rose-600 font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30"
                  >
                    إعادة تعيين التصفية
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => printDocument()}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>طباعة الأستاذ</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const headers = ['التاريخ', 'الرمز', 'الحساب', 'القسم', 'المرجع', 'البيان', 'المستخدم', 'مدين', 'دائن', 'الحالة', 'الرصيد التراكمي'];
                    const rows = isAggregateLedger
                      ? [
                          ...aggregateLedgerSections.flatMap((sec, sIdx) => [
                            [
                              `حساب (${sIdx + 1})`,
                              sec.account.code,
                              sec.account.name,
                              sec.account.normalBalance === 'debit' ? 'طبيعة: مدين' : 'طبيعة: دائن',
                              '',
                              `عدد الحركات: ${sec.lines.length}`,
                              '',
                              '',
                              '',
                              '',
                              '',
                            ],
                            ...sec.lines.map((l) => [
                              formatDateTimeEn(l.createdAt),
                              l.accountCode,
                              l.accountName,
                              l.sourceLabel,
                              l.referenceNo,
                              l.description,
                              l.userName,
                              l.debit,
                              l.credit,
                              'مقيد ومعتمد',
                              l.runningBalance,
                            ]),
                            [
                              'إجمالي الحساب',
                              sec.account.code,
                              sec.account.name,
                              '',
                              '',
                              `مجموع (${sec.lines.length}) حركة`,
                              '',
                              sec.totalDebit,
                              sec.totalCredit,
                              '',
                              sec.netBalance,
                            ],
                          ]),
                          [
                            'الإجمالي الموحد',
                            selectedLedgerAccount?.code || '',
                            selectedLedgerAccount?.name || '',
                            '',
                            '',
                            `${aggregateLedgerSections.length} حسابات · ${ledgerSummary.count} حركة`,
                            '',
                            ledgerSummary.totalDebit,
                            ledgerSummary.totalCredit,
                            '',
                            ledgerSummary.netBalance,
                          ],
                        ]
                      : [
                          ...filteredGeneralLedger.map((l) => [
                            formatDateTimeEn(l.createdAt),
                            l.accountCode,
                            l.accountName,
                            l.sourceLabel,
                            l.referenceNo,
                            l.description,
                            l.userName,
                            l.debit,
                            l.credit,
                            'مقيد ومعتمد',
                            l.runningBalance ?? '',
                          ]),
                          [
                            'الإجماليات',
                            selectedLedgerAccount?.code || '',
                            selectedLedgerAccount?.name || 'جميع الحسابات',
                            '',
                            '',
                            `عدد السطور: ${ledgerSummary.count}`,
                            '',
                            ledgerSummary.totalDebit,
                            ledgerSummary.totalCredit,
                            '',
                            selectedLedgerAccount ? ledgerSummary.netBalance : '',
                          ],
                        ];
                    exportCsv(
                      `general-ledger-${selectedLedgerAccount ? selectedLedgerAccount.code : 'all'}-${currentTenant.slug}.csv`,
                      headers,
                      rows
                    );
                  }}
                  className="px-3 py-1.5 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>تصدير CSV</span>
                </button>
              </div>
            </div>
          </div>

          {/* Account / Ledger KPI Summary Strip */}
          {selectedLedgerAccount ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono-tabular font-bold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100">
                    {selectedLedgerAccount.code}
                  </span>
                  <span className="font-bold text-sm text-slate-900 dark:text-slate-100">
                    {selectedLedgerAccount.name}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${
                      ACCOUNT_TYPE_META[selectedLedgerAccount.type].badgeClass
                    }`}
                  >
                    {ACCOUNT_TYPE_META[selectedLedgerAccount.type].label}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                      isAggregateLedger
                        ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {isAggregateLedger
                      ? `حساب تجميعي موحّد (${aggregateLedgerSections.length} حسابات بالتسلسل)`
                      : selectedLedgerAccount.isGroup
                      ? 'حساب رئيسي (يشمل كل الحسابات الفرعية تحته)'
                      : selectedLedgerAccount.accountSide === 'debit'
                      ? 'طبيعة الحساب: مدين فقط'
                      : selectedLedgerAccount.accountSide === 'credit'
                      ? 'طبيعة الحساب: دائن فقط'
                      : `طبيعة الحساب: كلاهما (${selectedLedgerAccount.normalBalance === 'debit' ? 'الأصل مدين' : 'الأصل دائن'})`}
                  </span>
                </div>
                <span className="text-[11px] text-slate-500 tabular-nums">
                  {ledgerSummary.postedCount} قيد مقيد
                </span>
              </div>

              {isAggregateLedger && aggregateLedgerSections.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="text-slate-500 font-semibold">الحسابات المدمجة بالترتيب:</span>
                  {aggregateLedgerSections.map((sec, i) => (
                    <button
                      key={sec.account.id}
                      type="button"
                      onClick={() => setLedgerAccountFilter(sec.account.id)}
                      className="px-2 py-0.5 rounded border border-indigo-200 dark:border-indigo-800 bg-indigo-50/50 dark:bg-indigo-950/30 text-indigo-800 dark:text-indigo-200 hover:border-indigo-500 font-semibold inline-flex items-center gap-1"
                    >
                      <span className="tabular-nums opacity-70">{i + 1})</span>
                      <span className="font-mono-tabular">{sec.account.code}</span>
                      <span>{sec.account.name}</span>
                    </button>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 p-3">
                  <div className="text-slate-500">عدد الحركات المطابقة</div>
                  <div className="font-bold text-base tabular-nums mt-0.5">{ledgerSummary.count}</div>
                </div>
                <div className="rounded-lg bg-sky-50/70 dark:bg-sky-950/20 p-3">
                  <div className="text-slate-500">إجمالي الحركات المدينة (+)</div>
                  <div className="font-bold text-base tabular-nums text-sky-700 dark:text-sky-400 mt-0.5">
                    {formatMoney(ledgerSummary.totalDebit)}
                  </div>
                </div>
                <div className="rounded-lg bg-emerald-50/70 dark:bg-emerald-950/20 p-3">
                  <div className="text-slate-500">إجمالي الحركات الدائنة (-)</div>
                  <div className="font-bold text-base tabular-nums text-emerald-700 dark:text-emerald-400 mt-0.5">
                    {formatMoney(ledgerSummary.totalCredit)}
                  </div>
                </div>
                <div className="rounded-lg bg-teal-50/80 dark:bg-teal-950/30 p-3">
                  <div className="text-slate-500">صافي الرصيد النهائي (حسب التصفية)</div>
                  <div
                    className={`font-bold text-base tabular-nums mt-0.5 ${
                      ledgerSummary.netBalance < 0
                        ? 'text-rose-600'
                        : 'text-teal-700 dark:text-teal-300'
                    }`}
                  >
                    {formatMoney(ledgerSummary.netBalance)}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    الرصيد الفعلي للحساب: <strong className="tabular-nums">{formatMoney(selectedLedgerAccount.balance)}</strong>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
                <div className="text-slate-500">عدد سطور دفتر الأستاذ</div>
                <div className="font-bold text-lg tabular-nums mt-1">{ledgerSummary.count}</div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  {ledgerSummary.postedCount} قيد مقيد ومعتمد
                </div>
              </div>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
                <div className="text-slate-500">إجمالي المدين (المعروض)</div>
                <div className="font-bold text-lg tabular-nums text-sky-700 dark:text-sky-400 mt-1">
                  {formatMoney(ledgerSummary.totalDebit)}
                </div>
              </div>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
                <div className="text-slate-500">إجمالي الدائن (المعروض)</div>
                <div className="font-bold text-lg tabular-nums text-emerald-700 dark:text-emerald-400 mt-1">
                  {formatMoney(ledgerSummary.totalCredit)}
                </div>
              </div>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
                <div className="text-slate-500">توازن القيود (مدين - دائن)</div>
                <div
                  className={`font-bold text-lg tabular-nums mt-1 ${
                    Math.abs(ledgerSummary.totalDebit - ledgerSummary.totalCredit) < 0.005
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-amber-600'
                  }`}
                >
                  {Math.abs(ledgerSummary.totalDebit - ledgerSummary.totalCredit) < 0.005
                    ? 'متزن 100%'
                    : formatMoney(ledgerSummary.totalDebit - ledgerSummary.totalCredit)}
                </div>
              </div>
            </div>
          )}

          {/* General Ledger Table */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">#</th>
                    <th className="py-2.5 px-3">التاريخ والوقت</th>
                    <th className="py-2.5 px-3">الحساب (اضغط للتصفية)</th>
                    <th className="py-2.5 px-3">القسم والحالة</th>
                    <th className="py-2.5 px-3">المرجع</th>
                    <th className="py-2.5 px-3">البيان</th>
                    <th className="py-2.5 px-3">المستخدم</th>
                    <th className="py-2.5 px-3">مدين (+)</th>
                    <th className="py-2.5 px-3">دائن (-)</th>
                    {selectedLedgerAccount && <th className="py-2.5 px-3">الرصيد التراكمي</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {isAggregateLedger ? (
                    aggregateLedgerSections.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="py-8 text-center text-slate-400">
                          لم يتم تحديد حسابات مدمجة داخل هذا الحساب التجميعي بعد. افتح بطاقة الحساب في شجرة الحسابات لاختيار الحسابات.
                        </td>
                      </tr>
                    ) : (
                      aggregateLedgerSections.map((sec, sIdx) => (
                        <React.Fragment key={sec.account.id}>
                          {/* Account Section Header */}
                          <tr className="bg-indigo-50/80 dark:bg-indigo-950/40 border-y border-indigo-200 dark:border-indigo-900">
                            <td colSpan={10} className="py-2 px-3">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="w-5 h-5 rounded bg-indigo-700 text-white text-[11px] font-bold inline-flex items-center justify-center tabular-nums">
                                    {sIdx + 1}
                                  </span>
                                  <span className="font-mono-tabular font-bold text-indigo-900 dark:text-indigo-200">
                                    {sec.account.code}
                                  </span>
                                  <span className="font-bold text-slate-900 dark:text-slate-100">
                                    {sec.account.name}
                                  </span>
                                  <span className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 text-[10.5px] font-semibold text-slate-600 dark:text-slate-300">
                                    طبيعة الحساب: {sec.account.normalBalance === 'debit' ? 'مدين' : 'دائن'}
                                  </span>
                                </div>
                                <span className="text-[11px] text-indigo-800 dark:text-indigo-300 font-semibold tabular-nums">
                                  {sec.lines.length} حركة
                                </span>
                              </div>
                            </td>
                          </tr>

                          {/* Account Section Lines */}
                          {sec.lines.length === 0 ? (
                            <tr>
                              <td colSpan={10} className="py-4 px-3 text-center text-slate-400 text-[11px]">
                                لا توجد حركات مطابقة لهذا الحساب ضمن التصفية المحددة.
                              </td>
                            </tr>
                          ) : (
                            sec.lines.map((line, idx) => (
                              <tr
                                key={`${sec.account.id}_${line.id}`}
                                className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30"
                              >
                                <td className="py-2 px-3 tabular-nums text-slate-400">{idx + 1}</td>
                                <td className="py-2 px-3 tabular-nums text-slate-500 whitespace-nowrap">
                                  {formatDateTimeEn(line.createdAt)}
                                </td>
                                <td className="py-2 px-3 whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={() => setLedgerAccountFilter(line.accountId)}
                                    className="text-right hover:text-teal-700 dark:hover:text-teal-400 transition-colors"
                                  >
                                    <span className="font-mono-tabular text-slate-500 ml-1">{line.accountCode}</span>
                                    <span className="font-semibold underline decoration-dotted decoration-slate-300 underline-offset-4">
                                      {line.accountName}
                                    </span>
                                  </button>
                                </td>
                                <td className="py-2 px-3 whitespace-nowrap">
                                  <div className="font-semibold">{line.sourceLabel}</div>
                                  <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 text-[11px] font-semibold">
                                    مقيد ومعتمد
                                  </span>
                                </td>
                                <td className="py-2 px-3 font-mono-tabular whitespace-nowrap">{line.referenceNo}</td>
                                <td className="py-2 px-3">{line.description}</td>
                                <td className="py-2 px-3 whitespace-nowrap text-slate-500">{line.userName}</td>
                                <td className="py-2 px-3 tabular-nums font-bold text-sky-700 dark:text-sky-400 whitespace-nowrap">
                                  {line.debit > 0 ? formatMoney(line.debit) : '—'}
                                </td>
                                <td className="py-2 px-3 tabular-nums font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                                  {line.credit > 0 ? formatMoney(line.credit) : '—'}
                                </td>
                                <td
                                  className={`py-2 px-3 tabular-nums font-bold whitespace-nowrap ${
                                    line.runningBalance < 0 ? 'text-rose-600' : 'text-slate-900 dark:text-slate-100'
                                  }`}
                                >
                                  {formatMoney(line.runningBalance)}
                                </td>
                              </tr>
                            ))
                          )}

                          {/* Account Section Subtotal */}
                          <tr className="bg-slate-100/80 dark:bg-slate-800/50 border-b-2 border-slate-300 dark:border-slate-700 font-bold">
                            <td colSpan={7} className="py-2 px-3 text-slate-700 dark:text-slate-200">
                              إجمالي الحساب ({sIdx + 1}): {sec.account.code} - {sec.account.name}{' '}
                              <span className="text-[11px] font-normal text-slate-500">
                                ({sec.lines.length} حركة)
                              </span>
                            </td>
                            <td className="py-2 px-3 tabular-nums text-sky-700 dark:text-sky-400 whitespace-nowrap">
                              {formatMoney(sec.totalDebit)}
                            </td>
                            <td className="py-2 px-3 tabular-nums text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                              {formatMoney(sec.totalCredit)}
                            </td>
                            <td
                              className={`py-2 px-3 tabular-nums whitespace-nowrap ${
                                sec.netBalance < 0 ? 'text-rose-600' : 'text-teal-700 dark:text-teal-300'
                              }`}
                            >
                              {formatMoney(sec.netBalance)}
                            </td>
                          </tr>
                        </React.Fragment>
                      ))
                    )
                  ) : filteredGeneralLedger.length === 0 ? (
                    <tr>
                      <td colSpan={selectedLedgerAccount ? 10 : 9} className="py-8 text-center text-slate-400">
                        لا توجد قيود في دفتر الأستاذ تطابق التصفية المحددة.
                      </td>
                    </tr>
                  ) : (
                    filteredGeneralLedger.map((line, idx) => (
                      <tr
                        key={line.id}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30"
                      >
                        <td className="py-2 px-3 tabular-nums text-slate-400">{idx + 1}</td>
                        <td className="py-2 px-3 tabular-nums text-slate-500 whitespace-nowrap">
                          {formatDateTimeEn(line.createdAt)}
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setLedgerAccountFilter(line.accountId)}
                            className="text-right hover:text-teal-700 dark:hover:text-teal-400 transition-colors"
                            title="عرض كشف أستاذ هذا الحساب فقط"
                          >
                            <span className="font-mono-tabular text-slate-500 ml-1">{line.accountCode}</span>
                            <span className="font-semibold underline decoration-dotted decoration-slate-300 underline-offset-4">
                              {line.accountName}
                            </span>
                          </button>
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          <div className="font-semibold">{line.sourceLabel}</div>
                          <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 text-[11px] font-semibold">
                            مقيد ومعتمد
                          </span>
                        </td>
                        <td className="py-2 px-3 font-mono-tabular whitespace-nowrap">{line.referenceNo}</td>
                        <td className="py-2 px-3">{line.description}</td>
                        <td className="py-2 px-3 whitespace-nowrap text-slate-500">{line.userName}</td>
                        <td className="py-2 px-3 tabular-nums font-bold text-sky-700 dark:text-sky-400 whitespace-nowrap">
                          {line.debit > 0 ? formatMoney(line.debit) : '—'}
                        </td>
                        <td className="py-2 px-3 tabular-nums font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                          {line.credit > 0 ? formatMoney(line.credit) : '—'}
                        </td>
                        {selectedLedgerAccount && (
                          <td
                            className={`py-2 px-3 tabular-nums font-bold whitespace-nowrap ${
                              (line.runningBalance ?? 0) < 0 ? 'text-rose-600' : 'text-slate-900 dark:text-slate-100'
                            }`}
                          >
                            {line.runningBalance !== null ? formatMoney(line.runningBalance) : '—'}
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
                {((isAggregateLedger && aggregateLedgerSections.length > 0) ||
                  (!isAggregateLedger && filteredGeneralLedger.length > 0)) && (
                  <tfoot
                    className={`border-t-2 font-bold ${
                      isAggregateLedger
                        ? 'bg-indigo-50/80 dark:bg-indigo-950/40 border-indigo-300 dark:border-indigo-700'
                        : 'bg-slate-50 dark:bg-slate-950/80 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <tr>
                      <td colSpan={7} className="py-2.5 px-3 text-slate-800 dark:text-slate-100">
                        {isAggregateLedger
                          ? `الإجمالي الموحد للحساب التجميعي (${aggregateLedgerSections.length} حسابات · ${ledgerSummary.count} حركة)`
                          : `الإجماليات المعتمدة (${ledgerSummary.count} سطر)`}
                      </td>
                      <td className="py-2.5 px-3 tabular-nums text-sky-700 dark:text-sky-400 whitespace-nowrap">
                        {formatMoney(ledgerSummary.totalDebit)}
                      </td>
                      <td className="py-2.5 px-3 tabular-nums text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                        {formatMoney(ledgerSummary.totalCredit)}
                      </td>
                      {selectedLedgerAccount && (
                        <td
                          className={`py-2.5 px-3 tabular-nums whitespace-nowrap ${
                            ledgerSummary.netBalance < 0
                              ? 'text-rose-600'
                              : isAggregateLedger
                              ? 'text-indigo-800 dark:text-indigo-300'
                              : 'text-teal-700 dark:text-teal-300'
                          }`}
                        >
                          {formatMoney(ledgerSummary.netBalance)}
                        </td>
                      )}
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================
          TAB 6: RECEIPT VOUCHER (سند قبض ديناميكي من شجرة الحسابات)
         ========================================================= */}
      {viewTab === 'receipt' && canReceipt && (
        <form
          onSubmit={handleSubmitReceipt}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs max-w-4xl"
        >
          <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 flex items-center justify-between">
            <div>
              <div className="font-bold text-sm text-emerald-800 dark:text-emerald-300">
                إصدار سند قبض (استلام أموال — ديناميكي من شجرة الحسابات)
              </div>
              <div className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-0.5">
                ابحث عن أي حساب بالشجرة أو أضف حساباً جديداً وحدد تاريخ السند ليُرحّل مباشرة للأستاذ العام وكشف العميل
              </div>
            </div>
            <ArrowDownLeft className="w-6 h-6 text-emerald-600 shrink-0" />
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
              <div className="flex items-center justify-between mb-1">
                <label className="font-semibold text-slate-600 dark:text-slate-400">تاريخ السند *</label>
                {rcpDate !== getTodayDateInput() && (
                  <button
                    type="button"
                    onClick={() => setRcpDate(getTodayDateInput())}
                    className="text-[11px] text-teal-700 dark:text-teal-400 font-semibold hover:underline"
                  >
                    اليوم
                  </button>
                )}
              </div>
              <input
                type="date"
                required
                value={rcpDate}
                onChange={(e) => setRcpDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums font-semibold"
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
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Searchable COA Account Pickers */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 dark:bg-slate-950/60 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800">
            <AccountSearchPicker
              label="الحساب الدائن بالشجرة (مصدر القبض) *"
              accounts={postingAccounts}
              groupAccounts={groupAccounts}
              value={rcpFromAccountId}
              onChange={(id, acc) => handleSelectRcpFromAccount(id, acc)}
              onCreateAccount={canCoaManage ? (payload) => createLeafAccountInCoa(payload) : undefined}
              defaultNewParentId="coa_3201"
              placeholder="ابحث بالرمز أو الاسم أو أضف حساباً..."
              formatMoney={formatMoney}
            />
            <AccountSearchPicker
              label="الحساب المدين بالشجرة (جهة الإيداع / الصندوق / البنك) *"
              accounts={postingAccounts}
              groupAccounts={groupAccounts}
              value={rcpToAccountId}
              onChange={(id, acc) => handleSelectRcpToAccount(id, acc)}
              onCreateAccount={canCoaManage ? (payload) => createLeafAccountInCoa(payload) : undefined}
              defaultNewParentId="coa_1201"
              placeholder="ابحث عن الصندوق أو البنك أو أضف حساباً..."
              formatMoney={formatMoney}
            />
          </div>

          {/* Dynamic Party Linkage Based on Selected COA Account */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">
                وصف البند (يُملأ تلقائياً من الشجرة ويمكن تعديله)
              </label>
              <input
                type="text"
                value={rcpCategory}
                onChange={(e) => setRcpCategory(e.target.value)}
                placeholder={rcpSelectedFromAcc?.name || 'بند القبض'}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
              />
            </div>

            {rcpSelectedFromAcc?.systemKey === 'customers_ar' ||
            rcpSelectedFromAcc?.parentId === 'coa_1203' ||
            rcpSelectedFromAcc?.code.startsWith('1203') ? (
              <div>
                <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">
                  اختر العميل (مرتبط بالذمم المدينة)
                </label>
                <select
                  value={rcpCustomerId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setRcpCustomerId(nextId);
                    const c = customers.find((item) => item.id === nextId);
                    if (c?.salesRepId) setRcpSalesRepId(c.salesRepId);
                  }}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
                >
                  <option value="">-- عميل عام --</option>
                  {customers.map((c) => {
                    const ana = snapshot.analytical.customers.find((ac) => ac.customerId === c.id);
                    return (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.phone}){ana && ana.netReceivable !== 0 ? ` — الرصيد: ${formatMoney(ana.netReceivable)}` : ''}
                      </option>
                    );
                  })}
                </select>
              </div>
            ) : rcpSelectedFromAcc?.systemKey === 'suppliers_ap' ||
              rcpSelectedFromAcc?.parentId === 'coa_2201' ||
              rcpSelectedFromAcc?.code.startsWith('2201') ? (
              <div>
                <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">
                  اختر المورد (استرداد من مورد)
                </label>
                <select
                  value={rcpSupplierId}
                  onChange={(e) => setRcpSupplierId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
                >
                  <option value="">-- اختر المورد --</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">
                  اسم الدافع / الجهة (اختياري)
                </label>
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

          <div>
            <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">
              ربط بمندوب مبيعات (اختياري — يُحدّث تقرير حركة قبض المناديب)
            </label>
            <select
              value={rcpSalesRepId}
              onChange={(e) => setRcpSalesRepId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
            >
              <option value="">-- بدون تحديد مندوب --</option>
              {salesReps.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.code} · {r.name}
                </option>
              ))}
            </select>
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
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">
                مرجع الإيصال / رقم الحوالة (اختياري)
              </label>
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

          {(parseFloat(rcpAmountInput) || 0) > 0 && rcpSelectedFromAcc && rcpSelectedToAcc && (
            <div className="p-3 rounded-lg bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800 text-slate-700 dark:text-slate-200">
              معاينة القيد الآلي ({rcpDate}): مدين <strong>{rcpSelectedToAcc.code} · {rcpSelectedToAcc.name}</strong> / دائن{' '}
              <strong>{rcpSelectedFromAcc.code} · {rcpSelectedFromAcc.name}</strong> بمبلغ{' '}
              <strong className="text-emerald-700 dark:text-emerald-400 tabular-nums">
                {formatMoney(parseFloat(rcpAmountInput) || 0)}
              </strong>{' '}
              ({rcpChannel === 'bank' ? 'قناة بنكية' : 'قناة نقدية'}).
            </div>
          )}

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
          TAB 7: PAYMENT VOUCHER (سند صرف ديناميكي من شجرة الحسابات)
         ========================================================= */}
      {viewTab === 'payment' && canPayment && (
        <form
          onSubmit={handleSubmitPayment}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs max-w-4xl"
        >
          <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 flex items-center justify-between">
            <div>
              <div className="font-bold text-sm text-rose-800 dark:text-rose-300">
                إصدار سند صرف (دفع أموال — ديناميكي من شجرة الحسابات)
              </div>
              <div className="text-[11px] text-rose-700 dark:text-rose-400 mt-0.5">
                ابحث عن أي حساب مصروف أو مورد أو أصل ثابت أو أضف حساباً جديداً وحدد تاريخ السند ليُقيد مباشرة بالأستاذ
              </div>
            </div>
            <ArrowUpRight className="w-6 h-6 text-rose-600 shrink-0" />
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
              <div className="flex items-center justify-between mb-1">
                <label className="font-semibold text-slate-600 dark:text-slate-400">تاريخ السند *</label>
                {payDate !== getTodayDateInput() && (
                  <button
                    type="button"
                    onClick={() => setPayDate(getTodayDateInput())}
                    className="text-[11px] text-teal-700 dark:text-teal-400 font-semibold hover:underline"
                  >
                    اليوم
                  </button>
                )}
              </div>
              <input
                type="date"
                required
                value={payDate}
                onChange={(e) => setPayDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums font-semibold"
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
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Searchable COA Account Pickers */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 dark:bg-slate-950/60 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800">
            <AccountSearchPicker
              label="الحساب الدائن بالشجرة (مصدر الصرف / الصندوق / البنك) *"
              accounts={postingAccounts}
              groupAccounts={groupAccounts}
              value={payFromAccountId}
              onChange={(id, acc) => handleSelectPayFromAccount(id, acc)}
              onCreateAccount={canCoaManage ? (payload) => createLeafAccountInCoa(payload) : undefined}
              defaultNewParentId="coa_1201"
              placeholder="ابحث عن الصندوق أو البنك أو أضف حساباً..."
              formatMoney={formatMoney}
            />
            <AccountSearchPicker
              label="الحساب المدين بالشجرة (حساب المصروف / المورد / الأصل) *"
              accounts={postingAccounts}
              groupAccounts={groupAccounts}
              value={payToAccountId}
              onChange={(id, acc) => handleSelectPayToAccount(id, acc)}
              onCreateAccount={canCoaManage ? (payload) => createLeafAccountInCoa(payload) : undefined}
              defaultNewParentId="coa_5101"
              placeholder="ابحث بالرمز أو الاسم أو أضف مصروفاً جديداً..."
              formatMoney={formatMoney}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">
                وصف البند (يُملأ تلقائياً من الشجرة ويمكن تعديله)
              </label>
              <input
                type="text"
                value={payCategory}
                onChange={(e) => setPayCategory(e.target.value)}
                placeholder={paySelectedToAcc?.name || 'بند الصرف'}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
              />
            </div>

            {paySelectedToAcc?.systemKey === 'suppliers_ap' ||
            paySelectedToAcc?.parentId === 'coa_2201' ||
            paySelectedToAcc?.code.startsWith('2201') ? (
              <div>
                <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">
                  اختر المورد (مرتبط بكشف حساب المورد) *
                </label>
                <select
                  value={paySupplierId}
                  onChange={(e) => setPaySupplierId(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
                >
                  {suppliers.map((s) => {
                    const ana = snapshot.analytical.suppliers.find((as) => as.supplierId === s.id);
                    return (
                      <option key={s.id} value={s.id}>
                        {s.name}{ana && ana.netPayable !== 0 ? ` — المستحق: ${formatMoney(ana.netPayable)}` : ''}
                      </option>
                    );
                  })}
                </select>
              </div>
            ) : (
              <div>
                <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">
                  اسم المستفيد / الموظف / الجهة (اختياري)
                </label>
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
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">
                رقم المرجع / الحوالة (اختياري)
              </label>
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

          {(parseFloat(payAmountInput) || 0) > 0 && paySelectedFromAcc && paySelectedToAcc && (
            <div className="p-3 rounded-lg bg-rose-50/60 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-800 text-slate-700 dark:text-slate-200">
              معاينة القيد الآلي ({payDate}): مدين <strong>{paySelectedToAcc.code} · {paySelectedToAcc.name}</strong> / دائن{' '}
              <strong>{paySelectedFromAcc.code} · {paySelectedFromAcc.name}</strong> بمبلغ{' '}
              <strong className="text-rose-600 tabular-nums">
                {formatMoney(parseFloat(payAmountInput) || 0)}
              </strong>{' '}
              ({payChannel === 'bank' ? 'قناة بنكية' : 'قناة نقدية'}).
            </div>
          )}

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
          TAB 8: COMPOUND JOURNAL VOUCHER (قيد يومية مركّب متعدد السطور)
         ========================================================= */}
      {(viewTab === 'journal' || viewTab === 'journal_compound') && canJournal && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs max-w-5xl">
          <CompoundJournalForm
            branchId={targetBranchId}
            decimals={currentTenant.settings.decimals}
            existingVoucherNumbers={existingVoucherNumbers}
            postingAccounts={postingAccounts}
            groupAccounts={groupAccounts}
            formatMoney={formatMoney}
            onSubmit={(payload) => {
              const totalDebit = payload.lines.reduce((s, l) => s + Number(l.debit || 0), 0);
              const firstDebit = payload.lines.find((l) => l.debit > 0);
              const firstCredit = payload.lines.find((l) => l.credit > 0);
              const created = addAccountingVoucher({
                branchId: targetBranchId,
                voucherNumber: payload.voucherNumber,
                type: 'journal',
                channel: 'bank',
                fromAccountId: firstCredit?.accountId,
                toAccountId: firstDebit?.accountId,
                fromAccount: firstCredit ? `${firstCredit.accountCode || ''} · ${firstCredit.accountName}` : 'عدة حسابات دائنة',
                toAccount: firstDebit ? `${firstDebit.accountCode || ''} · ${firstDebit.accountName}` : 'عدة حسابات مدينة',
                category: payload.category,
                partyType: 'other',
                amount: Number(totalDebit.toFixed(currentTenant.settings.decimals)),
                referenceNo: payload.referenceNo,
                notes: payload.notes,
                createdAt: buildVoucherIsoTimestamp(payload.dateStr),
                status: 'posted',
                lines: payload.lines,
                attachmentName: payload.attachmentName,
                attachmentDataUrl: payload.attachmentDataUrl,
              });
              if (created) {
                setPreviewVoucher(created);
                return true;
              }
              return false;
            }}
          />
        </div>
      )}

      {/* =========================================================
          TAB 8B: OPENING BALANCE VOUCHER (سند قيد افتتاحي)
         ========================================================= */}
      {viewTab === 'opening' && canJournal && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs max-w-5xl">
          <div className="rounded-lg border border-violet-200 dark:border-violet-800/70 bg-violet-50/70 dark:bg-violet-950/30 px-3.5 py-2.5 text-[11.5px] text-violet-900 dark:text-violet-200">
            يُستخدم <strong>سند القيد الافتتاحي</strong> لإدخال أرصدة بداية المدة لحسابات الأصول والخصوم وحقوق الملكية (بما فيها ذمم العملاء والموردين). عند اعتماد قيد افتتاحي يشمل حسابات العملاء أو الموردين، يتجنب النظام احتساب الأرصدة الافتتاحية اليدوية مرتين تلقائياً.
          </div>
          <CompoundJournalForm
            branchId={targetBranchId}
            decimals={currentTenant.settings.decimals}
            existingVoucherNumbers={existingVoucherNumbers}
            postingAccounts={postingAccounts}
            groupAccounts={groupAccounts}
            formatMoney={formatMoney}
            voucherType="opening"
            defaultCategory="سند قيد افتتاحي"
            onSubmit={(payload) => {
              const totalDebit = payload.lines.reduce((s, l) => s + Number(l.debit || 0), 0);
              const firstDebit = payload.lines.find((l) => l.debit > 0);
              const firstCredit = payload.lines.find((l) => l.credit > 0);
              const created = addAccountingVoucher({
                branchId: targetBranchId,
                voucherNumber: payload.voucherNumber,
                type: 'opening',
                channel: 'bank',
                fromAccountId: firstCredit?.accountId,
                toAccountId: firstDebit?.accountId,
                fromAccount: firstCredit ? `${firstCredit.accountCode || ''} · ${firstCredit.accountName}` : 'عدة حسابات دائنة',
                toAccount: firstDebit ? `${firstDebit.accountCode || ''} · ${firstDebit.accountName}` : 'عدة حسابات مدينة',
                category: payload.category,
                partyType: 'other',
                amount: Number(totalDebit.toFixed(currentTenant.settings.decimals)),
                referenceNo: payload.referenceNo,
                notes: payload.notes,
                createdAt: buildVoucherIsoTimestamp(payload.dateStr),
                status: 'posted',
                lines: payload.lines,
                attachmentName: payload.attachmentName,
                attachmentDataUrl: payload.attachmentDataUrl,
              });
              if (created) {
                setPreviewVoucher(created);
                return true;
              }
              return false;
            }}
          />
        </div>
      )}

      {/* =========================================================
          ADVANCED ACCOUNTING REPORTS (Aging, Cash Flow, VAT, Bank Recon)
         ========================================================= */}
      {(viewTab === 'aging' || viewTab === 'cashflow' || viewTab === 'vat' || viewTab === 'bank_recon') && (
        <AdvancedAccountingReports
          mode={viewTab}
          tenant={currentTenant}
          invoices={scopedInvoices}
          purchases={scopedPurchases}
          paymentMethods={paymentMethods}
          snapshot={snapshot}
          formatMoney={formatMoney}
          onOpenSettings={() => setActiveTab('settings')}
          onSaveBankReconciliation={(balance, reconciledIds) => {
            updateTenantSettings({
              ...currentTenant,
              settings: {
                ...currentTenant.settings,
                bankStatementClosingBalance: balance,
                bankReconciledLineIds: reconciledIds,
              },
            });
            notifyToast('success', 'تم حفظ مطابقة كشف البنك بنجاح.');
          }}
        />
      )}

      {/* =========================================================
          FISCAL YEAR-END ROLLOVER & TWO-PERIOD COMPARISON
         ========================================================= */}
      {(viewTab === 'fiscal_rollover' || viewTab === 'period_compare') && (
        <FiscalRolloverComparisonPanel
          mode={viewTab}
          tenant={currentTenant}
          snapshot={snapshot}
          branches={branches}
          warehouses={warehouses}
          products={products}
          customers={customers}
          suppliers={suppliers}
          salesReps={salesReps}
          paymentMethods={paymentMethods}
          invoices={scopedInvoices}
          purchases={scopedPurchases}
          warehouseInvoices={scopedWarehouse}
          expenses={scopedExpenses}
          shifts={scopedShifts}
          vouchers={scopedVouchers}
          storeDeliveryZones={storeDeliveryZones}
          branchFilter={effectiveBranchFilter}
          isSuperAdmin={isSuperAdmin}
          activeFiscalArchiveId={activeFiscalArchiveId}
          onOpenArchive={(_archiveId) => {
            notifyToast(
              'info',
              'سيتم تسجيل الخروج الآن. اختر تبويب السنة المالية المغلقة من شاشة الدخول وأعد إدخال كلمة المرور أو رمز PIN.'
            );
            window.setTimeout(() => {
              logout();
            }, 350);
          }}
          formatMoney={formatMoney}
          getAuthHeaders={getAuthHeaders}
          notifyToast={notifyToast}
          onRolloverCompleted={() => {
            notifyToast(
              'success',
              'تم تدوير السنة المالية بنجاح. يرجى إعادة تسجيل الدخول لاختيار السنة الحالية أو السنة المغلقة.'
            );
            window.setTimeout(() => {
              logout();
            }, 900);
          }}
        />
      )}

      {/* =========================================================
          TAB 9: VOUCHERS ARCHIVE (سجل السندات المحاسبية)
         ========================================================= */}
      {viewTab === 'vouchers' && (
        <div className="space-y-4">
          {/* Quick Summary KPI Strip (flat hairline) */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-x-reverse divide-slate-200 dark:divide-slate-800 overflow-hidden">
            <div className="p-4">
              <div className="text-[11px] font-semibold text-slate-500">عدد السندات المعروضة</div>
              <div className="mt-1 text-xl font-black tabular-nums text-slate-900 dark:text-slate-100">
                {voucherSummary.totalCount}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                معتمد: {voucherSummary.postedCount}
                {voucherSummary.voidedCount > 0 ? ` · ملغى: ${voucherSummary.voidedCount}` : ''}
              </div>
            </div>
            <div className="p-4">
              <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                إجمالي سندات القبض
              </div>
              <div className="mt-1 text-xl font-black tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatMoney(voucherSummary.totalReceipts)}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">مقبوضات نشطة</div>
            </div>
            <div className="p-4">
              <div className="text-[11px] font-semibold text-rose-700 dark:text-rose-400">
                إجمالي سندات الصرف
              </div>
              <div className="mt-1 text-xl font-black tabular-nums text-rose-700 dark:text-rose-400">
                {formatMoney(voucherSummary.totalPayments)}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">مدفوعات نشطة</div>
            </div>
            <div className="p-4">
              <div className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-400">
                إجمالي قيود اليومية
              </div>
              <div className="mt-1 text-xl font-black tabular-nums text-indigo-700 dark:text-indigo-400">
                {formatMoney(voucherSummary.totalJournals)}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">قيود مركّبة ويومية نشطة</div>
            </div>
          </div>

          {/* Action Toolbar & Filters */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs no-print">
            {/* Top Bar: Quick Actions + Date Presets */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex flex-wrap items-center gap-1.5">
                {canReceipt && (
                  <button
                    type="button"
                    onClick={() => switchViewTab('receipt')}
                    className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold inline-flex items-center gap-1.5"
                  >
                    <ArrowDownLeft className="w-3.5 h-3.5" />
                    <span>سند قبض جديد</span>
                  </button>
                )}
                {canPayment && (
                  <button
                    type="button"
                    onClick={() => switchViewTab('payment')}
                    className="px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold inline-flex items-center gap-1.5"
                  >
                    <ArrowUpRight className="w-3.5 h-3.5" />
                    <span>سند صرف جديد</span>
                  </button>
                )}
                {canJournal && (
                  <>
                    <button
                      type="button"
                      onClick={() => switchViewTab('journal_compound')}
                      className="px-3 py-1.5 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white font-semibold inline-flex items-center gap-1.5"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>قيد يومية مركّب</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => switchViewTab('opening')}
                      className="px-3 py-1.5 rounded-lg bg-violet-700 hover:bg-violet-800 text-white font-semibold inline-flex items-center gap-1.5"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>قيد افتتاحي</span>
                    </button>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-0.5">
                  {(
                    [
                      { key: 'all', label: 'الكل' },
                      { key: 'today', label: 'اليوم' },
                      { key: '7d', label: '7 أيام' },
                      { key: '30d', label: '30 يوماً' },
                    ] as const
                  ).map((p) => (
                    <button
                      key={p.key}
                      type="button"
                      onClick={() => applyVoucherDatePreset(p.key)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                        vDatePreset === p.key
                          ? 'bg-slate-900 dark:bg-teal-700 text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    exportCsv(
                      `accounting-vouchers-${currentTenant.slug}.csv`,
                      ['رقم السند', 'النوع', 'الحالة', 'القناة', 'التاريخ', 'الفرع', 'البند', 'الطرف', 'المرجع', 'من حساب', 'إلى حساب', 'المبلغ', 'الموظف', 'ملاحظات'],
                      filteredVouchers.map((v) => [
                        v.voucherNumber,
                        v.type === 'receipt' ? 'سند قبض' : v.type === 'payment' ? 'سند صرف' : v.type === 'opening' ? 'سند قيد افتتاحي' : v.lines && v.lines.length >= 2 ? 'قيد يومية مركّب' : 'سند يومية',
                        v.status === 'voided' ? 'ملغى بقيد عكسي' : v.status === 'draft' ? 'مسودة' : v.reversedVoucherId ? 'قيد عكسي' : 'معتمد',
                        v.channel === 'cash' ? 'نقدي' : 'بنكي',
                        formatDateTimeEn(v.createdAt),
                        branches.find((b) => b.id === v.branchId)?.name || '',
                        v.category,
                        v.partyName || '',
                        v.referenceNo || '',
                        v.fromAccount,
                        v.toAccount,
                        v.amount,
                        v.userName,
                        v.notes,
                      ])
                    )
                  }
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
                  <span>تصدير CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => printDocument('سجل السندات المحاسبية')}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-700 text-white font-semibold inline-flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>طباعة</span>
                </button>
              </div>
            </div>

            {/* Filter Controls Row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-center">
              <div className="relative lg:col-span-4">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={vSearch}
                  onChange={(e) => setVSearch(e.target.value)}
                  placeholder="بحث برقم السند، المرجع، الجهة، الحساب أو البيان..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-8 pl-3 py-2"
                />
              </div>
              <select
                value={vTypeFilter}
                onChange={(e) => setVTypeFilter(e.target.value as typeof vTypeFilter)}
                className="lg:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2"
              >
                <option value="all">كل أنواع السندات</option>
                <option value="receipt">سندات القبض</option>
                <option value="payment">سندات الصرف</option>
                <option value="journal">قيود اليومية</option>
                <option value="opening">سندات القيد الافتتاحي</option>
              </select>
              <select
                value={vChannelFilter}
                onChange={(e) => setVChannelFilter(e.target.value as typeof vChannelFilter)}
                className="lg:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2"
              >
                <option value="all">كل القنوات</option>
                <option value="cash">نقدي (الصندوق)</option>
                <option value="bank">بنكي / تحويل</option>
              </select>
              <select
                value={vStatusFilter}
                onChange={(e) => setVStatusFilter(e.target.value as typeof vStatusFilter)}
                className="lg:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2"
              >
                <option value="all">كل الحالات</option>
                <option value="posted">معتمد فقط</option>
                <option value="draft">مسودة</option>
                <option value="voided">ملغى بقيد عكسي</option>
                <option value="reversal">قيود عكسية</option>
              </select>
              <select
                value={vUserFilter}
                onChange={(e) => setVUserFilter(e.target.value)}
                className="lg:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2"
              >
                <option value="all">كل المستخدمين</option>
                {voucherUsers.map((u) => (
                  <option key={u} value={u}>{u}</option>
                ))}
              </select>
            </div>

            {/* Custom Date Range + Reset */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 text-slate-500 font-semibold">
                  <Calendar className="w-3.5 h-3.5" />
                  <span>فترة مخصصة:</span>
                </span>
                <input
                  type="date"
                  value={vDateFrom}
                  onChange={(e) => {
                    setVDateFrom(e.target.value);
                    setVDatePreset('custom');
                  }}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 tabular-nums"
                />
                <span className="text-slate-400">إلى</span>
                <input
                  type="date"
                  value={vDateTo}
                  onChange={(e) => {
                    setVDateTo(e.target.value);
                    setVDatePreset('custom');
                  }}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 tabular-nums"
                />
              </div>

              {(vSearch || vTypeFilter !== 'all' || vChannelFilter !== 'all' || vStatusFilter !== 'all' || vUserFilter !== 'all' || vDateFrom || vDateTo) && (
                <button
                  type="button"
                  onClick={resetVoucherFilters}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>إعادة ضبط الفلاتر</span>
                </button>
              )}
            </div>
          </div>

          {/* Desktop Table View */}
          <div className="hidden md:block bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-3 px-3.5 font-semibold">رقم السند / الحالة</th>
                    <th className="py-3 px-3 font-semibold">النوع والقناة</th>
                    <th className="py-3 px-3 font-semibold">التاريخ</th>
                    <th className="py-3 px-3 font-semibold">البند / الجهة / البيان</th>
                    <th className="py-3 px-3 font-semibold">أطراف القيد</th>
                    <th className="py-3 px-3 font-semibold">المبلغ</th>
                    <th className="py-3 px-3 font-semibold">المستخدم / الفرع</th>
                    <th className="py-3 px-3.5 text-left font-semibold no-print">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredVouchers.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-slate-400">
                        لا توجد سندات محاسبية مطابقة للفلاتر الحالية.
                      </td>
                    </tr>
                  ) : (
                    filteredVouchers.map((v) => {
                      const isCompound = Boolean(v.lines && v.lines.length >= 2);
                      const isExpanded = expandedVoucherId === v.id;
                      const branchName = branches.find((b) => b.id === v.branchId)?.name || v.branchId;
                      return (
                        <React.Fragment key={v.id}>
                          <tr
                            onClick={() => setPreviewVoucher(v)}
                            className={`cursor-pointer hover:bg-slate-50/90 dark:hover:bg-slate-800/35 transition-colors ${
                              v.status === 'voided' ? 'opacity-65' : ''
                            }`}
                          >
                            <td className="py-3 px-3.5 whitespace-nowrap align-top">
                              <div className="font-mono-tabular font-bold text-slate-900 dark:text-slate-100">
                                {v.voucherNumber}
                              </div>
                              {v.referenceNo && (
                                <div className="text-[10.5px] text-slate-400 font-mono-tabular mt-0.5">
                                  مرجع: {v.referenceNo}
                                </div>
                              )}
                              {v.status === 'voided' && (
                                <span className="inline-block mt-1 text-[10px] px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 font-bold">
                                  ملغى بقيد عكسي
                                </span>
                              )}
                              {v.status === 'draft' && (
                                <span className="inline-block mt-1 text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 font-bold">
                                  مسودة
                                </span>
                              )}
                              {v.reversedVoucherId && (
                                <span className="inline-block mt-1 text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 font-semibold">
                                  قيد عكسي
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap align-top">
                              <span
                                className={`inline-block px-2 py-0.5 rounded-md font-bold text-[11px] ${
                                  v.type === 'receipt'
                                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                    : v.type === 'payment'
                                    ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                                    : v.type === 'opening'
                                    ? 'bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300'
                                    : 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300'
                                }`}
                              >
                                {v.type === 'receipt'
                                  ? 'سند قبض'
                                  : v.type === 'payment'
                                  ? 'سند صرف'
                                  : v.type === 'opening'
                                  ? 'سند قيد افتتاحي'
                                  : isCompound
                                  ? 'قيد يومية مركّب'
                                  : 'سند يومية'}
                              </span>
                              <div className="text-[10.5px] text-slate-500 mt-1">
                                {(v.type === 'journal' || v.type === 'opening') && isCompound
                                  ? `${v.lines?.length || 0} سطور`
                                  : v.channel === 'cash'
                                  ? 'نقدي (الصندوق)'
                                  : 'بنكي / تحويل'}
                              </div>
                            </td>
                            <td className="py-3 px-3 tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap align-top">
                              <div>{formatDateEn(v.createdAt)}</div>
                              <div className="text-[10.5px] text-slate-400 mt-0.5">
                                {formatDateTimeEn(v.createdAt).split(' ')[1] || ''}
                              </div>
                            </td>
                            <td className="py-3 px-3 align-top max-w-[260px]">
                              <div className="font-semibold text-slate-900 dark:text-slate-100">{v.category}</div>
                              {v.partyName && (
                                <div className="text-[11px] font-medium text-teal-700 dark:text-teal-400 mt-0.5">
                                  {v.partyName}
                                </div>
                              )}
                              {v.salesRepName && (
                                <div className="text-[11px] text-indigo-700 dark:text-indigo-400">
                                  المندوب: {v.salesRepName}
                                </div>
                              )}
                              {v.voidReason && (
                                <div className="text-[11px] text-rose-600 mt-0.5">
                                  سبب الإلغاء: {v.voidReason}
                                </div>
                              )}
                              {v.notes && (
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                                  {v.notes}
                                </div>
                              )}
                              {v.attachmentDataUrl && (
                                <a
                                  href={v.attachmentDataUrl}
                                  download={v.attachmentName || `voucher-${v.voucherNumber}`}
                                  onClick={(e) => e.stopPropagation()}
                                  className="inline-flex items-center gap-1 text-[11px] text-teal-700 dark:text-teal-400 hover:underline mt-1"
                                >
                                  <Paperclip className="w-3 h-3" />
                                  <span>{v.attachmentName || 'مرفق'}</span>
                                </a>
                              )}
                            </td>
                            <td className="py-3 px-3 text-[11px] text-slate-600 dark:text-slate-300 align-top">
                              {isCompound ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setExpandedVoucherId(isExpanded ? null : v.id);
                                  }}
                                  className="inline-flex items-center gap-1 font-semibold text-indigo-700 dark:text-indigo-400 hover:underline"
                                >
                                  <ChevronDown
                                    className={`w-3.5 h-3.5 transition-transform ${isExpanded ? 'rotate-180' : ''}`}
                                  />
                                  <span>{isExpanded ? 'إخفاء السطور' : `عرض ${v.lines!.length} سطور`}</span>
                                </button>
                              ) : (
                                <div className="space-y-0.5">
                                  <div>
                                    <span className="text-slate-400">من:</span> {v.fromAccount}
                                  </div>
                                  <div>
                                    <span className="text-slate-400">إلى:</span> {v.toAccount}
                                  </div>
                                </div>
                              )}
                            </td>
                            <td
                              className={`py-3 px-3 tabular-nums font-bold text-sm whitespace-nowrap align-top ${
                                v.status === 'voided'
                                  ? 'line-through text-slate-400'
                                  : v.type === 'receipt'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : v.type === 'payment'
                                  ? 'text-rose-700 dark:text-rose-400'
                                  : 'text-slate-900 dark:text-slate-100'
                              }`}
                            >
                              {formatMoney(v.amount)}
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap align-top">
                              <div className="font-medium text-slate-800 dark:text-slate-200">{v.userName}</div>
                              <div className="text-[10.5px] text-slate-500 mt-0.5">{branchName}</div>
                            </td>
                            <td
                              className="py-3 px-3.5 text-left no-print whitespace-nowrap align-top"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setPreviewVoucher(v)}
                                  className="px-2 py-1 rounded-md border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/30 text-teal-700 dark:text-teal-300 hover:bg-teal-100 inline-flex items-center gap-1 font-semibold text-[11px]"
                                  title="معاينة وطباعة ومشاركة PDF"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>معاينة</span>
                                </button>
                                {(canJournal || canDelete) && v.status !== 'voided' && !v.reversedVoucherId && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setReversingVoucher(v);
                                      setReverseReason('');
                                    }}
                                    className="px-2 py-1 rounded-md border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100 inline-flex items-center gap-1 font-semibold text-[11px]"
                                    title="إلغاء بقيد عكسي مع حفظ سجل التدقيق"
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                    <span>عكس</span>
                                  </button>
                                )}
                                {canDelete &&
                                  (confirmDeleteId === v.id ? (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        deleteAccountingVoucher(v.id);
                                        setConfirmDeleteId(null);
                                      }}
                                      className="px-2 py-1 rounded-md bg-rose-600 text-white font-bold text-[11px] hover:bg-rose-700"
                                    >
                                      تأكيد
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(v.id)}
                                      className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                                      title="حذف السند"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  ))}
                              </div>
                            </td>
                          </tr>
                          {isCompound && isExpanded && v.lines && (
                            <tr className="bg-slate-50/80 dark:bg-slate-950/50">
                              <td colSpan={8} className="px-6 py-3">
                                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                                  <table className="w-full text-[11px] text-right">
                                    <thead className="bg-slate-100/70 dark:bg-slate-800/60 text-slate-500">
                                      <tr>
                                        <th className="py-1.5 px-3 font-semibold w-28">مدين</th>
                                        <th className="py-1.5 px-3 font-semibold w-28">دائن</th>
                                        <th className="py-1.5 px-3 font-semibold">الحساب</th>
                                        <th className="py-1.5 px-3 font-semibold">البيان</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                      {v.lines.map((l, idx) => (
                                        <tr key={`${v.id}_l_${idx}`}>
                                          <td className="py-1.5 px-3 tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                                            {l.debit > 0 ? formatMoney(l.debit) : '—'}
                                          </td>
                                          <td className="py-1.5 px-3 tabular-nums font-semibold text-rose-700 dark:text-rose-400">
                                            {l.credit > 0 ? formatMoney(l.credit) : '—'}
                                          </td>
                                          <td className="py-1.5 px-3 font-medium">
                                            {l.accountCode ? `${l.accountCode} · ` : ''}
                                            {l.accountName}
                                          </td>
                                          <td className="py-1.5 px-3 text-slate-500">{l.memo || '—'}</td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Card List View */}
          <div className="md:hidden space-y-2.5">
            {filteredVouchers.length === 0 ? (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs text-slate-400">
                لا توجد سندات محاسبية مطابقة للفلاتر الحالية.
              </div>
            ) : (
              filteredVouchers.map((v) => {
                const isCompound = Boolean(v.lines && v.lines.length >= 2);
                return (
                  <div
                    key={v.id}
                    onClick={() => setPreviewVoucher(v)}
                    className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-2 text-xs ${
                      v.status === 'voided' ? 'opacity-65' : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-mono-tabular font-bold text-slate-900 dark:text-slate-100">
                          {v.voucherNumber}
                        </div>
                        <div className="text-[11px] text-slate-500 tabular-nums">
                          {formatDateTimeEn(v.createdAt)} · {v.userName}
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-md font-bold text-[10.5px] shrink-0 ${
                          v.type === 'receipt'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : v.type === 'payment'
                            ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                            : v.type === 'opening'
                            ? 'bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300'
                            : 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300'
                        }`}
                      >
                        {v.type === 'receipt'
                          ? 'سند قبض'
                          : v.type === 'payment'
                          ? 'سند صرف'
                          : v.type === 'opening'
                          ? 'سند قيد افتتاحي'
                          : isCompound
                          ? 'قيد يومية مركّب'
                          : 'سند يومية'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                      <div className="min-w-0">
                        <div className="font-semibold truncate">{v.category}</div>
                        {v.partyName && (
                          <div className="text-[11px] text-teal-700 dark:text-teal-400 truncate">
                            {v.partyName}
                          </div>
                        )}
                      </div>
                      <div
                        className={`font-black tabular-nums text-sm shrink-0 ${
                          v.status === 'voided'
                            ? 'line-through text-slate-400'
                            : v.type === 'receipt'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : v.type === 'payment'
                            ? 'text-rose-700 dark:text-rose-400'
                            : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {formatMoney(v.amount)}
                      </div>
                    </div>
                    <div
                      className="flex items-center justify-end gap-2 pt-1 no-print"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => setPreviewVoucher(v)}
                        className="px-2.5 py-1 rounded-md border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/30 text-teal-700 dark:text-teal-300 font-semibold text-[11px] inline-flex items-center gap-1"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>معاينة</span>
                      </button>
                      {(canJournal || canDelete) && v.status !== 'voided' && !v.reversedVoucherId && (
                        <button
                          type="button"
                          onClick={() => {
                            setReversingVoucher(v);
                            setReverseReason('');
                          }}
                          className="px-2.5 py-1 rounded-md border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 font-semibold text-[11px] inline-flex items-center gap-1"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>عكس</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* =========================================================
          PRINTABLE VOUCHER PREVIEW MODAL
         ========================================================= */}
      {previewVoucher && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="معاينة وطباعة السند المحاسبي"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPreviewVoucher(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3"
        >
          <div
            className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full overflow-hidden shadow-2xl ${
              previewVoucher.lines && previewVoucher.lines.length >= 2 ? 'max-w-2xl' : 'max-w-md'
            }`}
          >
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between no-print">
              <span className="font-bold text-sm">معاينة وطباعة السند المحاسبي</span>
              <button
                type="button"
                aria-label="إغلاق المعاينة"
                onClick={() => setPreviewVoucher(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div ref={voucherPrintRef} className="p-5 space-y-3 text-xs bg-white text-slate-900">
              <div className="bg-white text-slate-900 rounded-lg p-3">
                <CompanyDocumentHeader
                  tenant={currentTenant}
                  compact
                  branchLine={branches.find((b) => b.id === previewVoucher.branchId)?.name}
                  subtitle={
                    previewVoucher.type === 'receipt'
                      ? 'سند قبض مالي'
                      : previewVoucher.type === 'payment'
                      ? 'سند صرف مالي'
                      : previewVoucher.type === 'opening'
                      ? 'سند قيد افتتاحي'
                      : 'سند قيد يومية'
                  }
                />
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
                {previewVoucher.salesRepName && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">المندوب:</span>
                    <strong>{previewVoucher.salesRepName}</strong>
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

              {previewVoucher.lines && previewVoucher.lines.length >= 2 && (
                <div className="rounded-lg border border-slate-200 overflow-hidden">
                  <table className="w-full text-[11px] text-right">
                    <thead className="bg-slate-50 text-slate-600">
                      <tr>
                        <th className="py-1.5 px-2 tabular-nums">مدين</th>
                        <th className="py-1.5 px-2 tabular-nums">دائن</th>
                        <th className="py-1.5 px-2">الحساب</th>
                        <th className="py-1.5 px-2">البيان</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {previewVoucher.lines.map((l, idx) => (
                        <tr key={`${l.accountId}_${idx}`}>
                          <td className="py-1.5 px-2 tabular-nums font-semibold text-emerald-700">
                            {l.debit > 0 ? formatMoney(l.debit) : '—'}
                          </td>
                          <td className="py-1.5 px-2 tabular-nums font-semibold text-rose-600">
                            {l.credit > 0 ? formatMoney(l.credit) : '—'}
                          </td>
                          <td className="py-1.5 px-2 font-medium">
                            {l.accountCode ? `${l.accountCode} · ` : ''}{l.accountName}
                          </td>
                          <td className="py-1.5 px-2 text-slate-500">{l.memo || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {previewVoucher.status === 'voided' && (
                <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-semibold">
                  هذا السند ملغى بقيد عكسي{previewVoucher.voidReason ? ` — السبب: ${previewVoucher.voidReason}` : ''}
                </div>
              )}

              {previewVoucher.attachmentDataUrl && (
                <a
                  href={previewVoucher.attachmentDataUrl}
                  download={previewVoucher.attachmentName || `voucher-${previewVoucher.voucherNumber}`}
                  className="inline-flex items-center gap-1.5 text-teal-700 dark:text-teal-400 font-semibold hover:underline no-print"
                >
                  <Paperclip className="w-3.5 h-3.5" />
                  <span>تحميل المرفق: {previewVoucher.attachmentName || 'مستند'}</span>
                </a>
              )}

              {previewVoucher.notes && (
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300">
                  البيان: {previewVoucher.notes}
                </div>
              )}

              <div className="flex flex-col items-center pt-2 border-t border-dashed border-slate-300 dark:border-slate-700">
                <BarcodeSvg value={previewVoucher.voucherNumber} height={36} width={1.4} displayValue />
                <div className="text-[11px] text-slate-400 mt-1">أعده: {previewVoucher.userName}</div>
              </div>
            </div>

            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap justify-end gap-2 no-print">
              <PdfShareMenu
                targetRef={voucherPrintRef}
                filename={`voucher-${previewVoucher.voucherNumber}`}
                title={`سند محاسبي ${previewVoucher.voucherNumber}`}
                shareText={[
                  `${currentTenant.name}`,
                  `${
                    previewVoucher.type === 'receipt'
                      ? 'سند قبض مالي'
                      : previewVoucher.type === 'payment'
                      ? 'سند صرف مالي'
                      : previewVoucher.type === 'opening'
                      ? 'سند قيد افتتاحي'
                      : 'سند قيد يومية'
                  }: ${previewVoucher.voucherNumber}`,
                  `التاريخ: ${formatDateEn(previewVoucher.createdAt)}`,
                  previewVoucher.partyName ? `الطرف: ${previewVoucher.partyName}` : '',
                  `البند: ${previewVoucher.category}`,
                  `المبلغ: ${formatMoney(previewVoucher.amount)}`,
                  previewVoucher.notes ? `البيان: ${previewVoucher.notes}` : '',
                ]
                  .filter(Boolean)
                  .join('\n')}
                format="a4"
                compact
                notify={notifyToast}
              />
              <button
                type="button"
                onClick={() => printDocument()}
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

      {/* =========================================================
          ACCESSIBLE REVERSAL ENTRY MODAL
         ========================================================= */}
      {reversingVoucher && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="إنشاء قيد عكسي لإلغاء السند"
          onClick={(e) => {
            if (e.target === e.currentTarget) setReversingVoucher(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-md overflow-hidden shadow-2xl text-xs">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="font-bold text-sm flex items-center gap-1.5 text-amber-700 dark:text-amber-400">
                <RotateCcw className="w-4 h-4" />
                <span>إلغاء السند بقيد عكسي</span>
              </span>
              <button
                type="button"
                aria-label="إغلاق"
                onClick={() => setReversingVoucher(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const rev = reverseAccountingVoucher(reversingVoucher.id, reverseReason);
                if (rev) {
                  setReversingVoucher(null);
                  setReverseReason('');
                  setPreviewVoucher(rev);
                }
              }}
              className="p-4 space-y-3"
            >
              <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                سيتم إنشاء قيد عكسي تسلسلي (REV) يعكس أثر السند{' '}
                <strong className="font-mono-tabular">{reversingVoucher.voucherNumber}</strong>{' '}
                بمبلغ <strong className="tabular-nums">{formatMoney(reversingVoucher.amount)}</strong>{' '}
                مع وسم السند الأصلي بـ «ملغى» للحفاظ على سلامة سجل التدقيق.
              </p>
              <div>
                <label className="block mb-1 font-semibold text-slate-700 dark:text-slate-300">
                  سبب الإلغاء / العكس *
                </label>
                <input
                  type="text"
                  required
                  value={reverseReason}
                  onChange={(e) => setReverseReason(e.target.value)}
                  placeholder="مثال: خطأ في المبلغ أو اختيار حساب خاطئ"
                  autoFocus
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setReversingVoucher(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  تراجع
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold inline-flex items-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>اعتماد القيد العكسي</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
