import React, { useMemo, useState } from 'react';
import {
  Award,
  BarChart3,
  Briefcase,
  Calculator,
  CheckCircle2,
  Download,
  Eye,
  FileSpreadsheet,
  Landmark,
  Layers,
  MapPin,
  Pencil,
  Plus,
  Printer,
  Receipt,
  RotateCcw,
  Search,
  Trash2,
  TrendingUp,
  UserCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { exportCsv, usePos } from '../context/PosContext';
import {
  getInvoiceCategoryLabel,
  isMandatoryA4Category,
  resolveEffectivePrintFormat,
  resolveInvoiceCategory,
} from '../services/printTemplates';
import {
  AccountingVoucher,
  CommissionCollectionItem,
  Invoice,
  InvoiceCategory,
  InvoicePrintFormat,
  SalesRep,
  SalesRepCommissionScheme,
  SalesRepCommissionTier,
} from '../types/pos';
import { computeAccountingSnapshot } from '../utils/accountingEngine';
import { formatDateEn, formatDateTimeEn } from '../utils/formatters';
import {
  ALL_COLLECTION_ITEMS,
  ALL_RECEIPT_VOUCHER_ITEMS,
  COLLECTION_ITEM_META,
  calculateSalesRepCommission,
  deriveCollectionBasis,
  formatCashInvoicePolicySummary,
  formatSchemeCollectionSummary,
  formatTierFormula,
  resolveSchemeCollectionItems,
  resolveSchemeIncludeCashInSales,
  sortCommissionTiers,
} from '../utils/salesRepCommissions';
import { BarcodeSvg } from './BarcodeSvg';
import { CompanyDocumentHeader } from './CompanyDocumentHeader';
import { InvoicePrintDocument } from './InvoicePrintDocument';
import { printDocument } from '../utils/print';
import { CascadingGeoPicker, CascadingGeoValue } from './ui/CascadingGeoPicker';
import { formatGeoPath, matchesGeoFilter, resolveEntityGeo } from '../utils/deliveryHelpers';

type SalesRepSubTab =
  | 'sales_reps_dashboard'
  | 'sales_reps_manage'
  | 'sales_reps_commissions'
  | 'sales_reps_invoices'
  | 'sales_reps_collections'
  | 'sales_reps_reports';

type DatePreset = 'all' | 'today' | '7d' | '30d' | 'this_month' | 'last_month' | 'custom';

function toLocalDateStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function toMonthStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function getMonthRange(ym: string): { from: string; to: string } {
  const [yStr, mStr] = ym.split('-');
  const y = parseInt(yStr, 10) || new Date().getFullYear();
  const m = parseInt(mStr, 10) || new Date().getMonth() + 1;
  const lastDay = new Date(y, m, 0).getDate();
  return {
    from: `${y}-${String(m).padStart(2, '0')}-01`,
    to: `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
  };
}

export const SalesRepsView: React.FC = () => {
  const {
    currentTenant,
    branches,
    currentBranch,
    isSuperAdmin,
    isSalesRep,
    linkedSalesRepId,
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
    salesReps,
    salesRepCommissionSchemes,
    installmentPlans,
    storeDeliveryZones,
    upsertSalesRep,
    deleteSalesRep,
    upsertCommissionScheme,
    deleteCommissionScheme,
    addAccountingVoucher,
    collectInvoice,
    formatMoney,
    activeSubTab,
    navigateTo,
    notifyToast,
  } = usePos();

  const canView = can('sales_reps.view') || can('sales_reps.view_own');
  const canViewCommissions =
    can('sales_reps.commissions') ||
    can('sales_reps.commissions_view') ||
    can('sales_reps.view') ||
    can('sales_reps.view_own');
  const canManage = can('sales_reps.manage');
  const canManageCommissions = can('sales_reps.commissions') || can('sales_reps.manage');
  const canCollect = !isSalesRep && can('accounting.receipt');
  const canJournal = !isSalesRep && can('accounting.journal');
  const canPay = !isSalesRep && can('accounting.payment');

  const viewTab: SalesRepSubTab =
    activeSubTab === 'sales_reps_dashboard' ||
    activeSubTab === 'sales_reps_manage' ||
    activeSubTab === 'sales_reps_commissions' ||
    activeSubTab === 'sales_reps_invoices' ||
    activeSubTab === 'sales_reps_collections' ||
    activeSubTab === 'sales_reps_reports'
      ? activeSubTab
      : !canView && canManage
        ? 'sales_reps_manage'
        : 'sales_reps_dashboard';

  // Filters
  const [branchFilter, setBranchFilter] = useState(!isSuperAdmin ? currentBranch.id : 'all');
  const effectiveBranchFilter = isSuperAdmin ? branchFilter : currentBranch.id;
  const [datePreset, setDatePreset] = useState<DatePreset>('all');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [repFilter, setRepFilter] = useState<string>('all');
  const effectiveRepFilter = isSalesRep ? linkedSalesRepId || '__none__' : repFilter;
  const [search, setSearch] = useState('');
  const [repGeoFilter, setRepGeoFilter] = useState<CascadingGeoValue>({
    governorate: '',
    district: '',
    village: '',
    deliveryZoneId: '',
  });

  // Cross-matrix & Invoice filters
  const [catFilter, setCatFilter] = useState<'all' | InvoiceCategory>('all');
  const [invTypeFilter, setInvTypeFilter] = useState<'all' | 'sale' | 'return'>('all');
  const [colStatusFilter, setColStatusFilter] = useState<'all' | 'collected' | 'uncollected'>('all');
  const [onlyOutstandingMatrix, setOnlyOutstandingMatrix] = useState(false);

  // Manage Rep Modal / Form
  const [showRepModal, setShowRepModal] = useState(false);
  const [editingRepId, setEditingRepId] = useState<string | null>(null);
  const [repCode, setRepCode] = useState('');
  const [repName, setRepName] = useState('');
  const [repNameEn, setRepNameEn] = useState('');
  const [repPhone, setRepPhone] = useState('');
  const [repBranchId, setRepBranchId] = useState(currentBranch.id);
  const [repSchemeId, setRepSchemeId] = useState('');
  const [repCommission, setRepCommission] = useState('0');
  const [repInstCollectionRate, setRepInstCollectionRate] = useState('0');
  const [repActive, setRepActive] = useState(true);
  const [repGeo, setRepGeo] = useState<CascadingGeoValue>({
    governorate: '',
    district: '',
    village: '',
    deliveryZoneId: '',
  });
  const [confirmDeleteRepId, setConfirmDeleteRepId] = useState<string | null>(null);

  // Commission Scheme Builder & Monthly Settlement State
  interface TierDraft {
    id: string;
    label: string;
    salesFromStr: string;
    salesToStr: string;
    openEnded: boolean;
    salesRateStr: string;
    collectionRateStr: string;
    fixedAmountStr: string;
  }

  const [commissionMonth, setCommissionMonth] = useState(() => toMonthStr(new Date()));
  const [showSchemeModal, setShowSchemeModal] = useState(false);
  const [editingSchemeId, setEditingSchemeId] = useState<string | null>(null);
  const [schemeName, setSchemeName] = useState('');
  const [schemeNameEn, setSchemeNameEn] = useState('');
  const [schemeDesc, setSchemeDesc] = useState('');
  const [schemeCollectionItems, setSchemeCollectionItems] = useState<CommissionCollectionItem[]>(ALL_COLLECTION_ITEMS);
  const [schemeIncludeCashInSales, setSchemeIncludeCashInSales] = useState(true);
  const [schemeActive, setSchemeActive] = useState(true);
  const [tierDrafts, setTierDrafts] = useState<TierDraft[]>([]);
  const [confirmDeleteSchemeId, setConfirmDeleteSchemeId] = useState<string | null>(null);

  // Simulator State
  const [simSchemeId, setSimSchemeId] = useState<string>(() => salesRepCommissionSchemes[0]?.id || '');
  const [simSales, setSimSales] = useState('1500');
  const [simCashSales, setSimCashSales] = useState('450');
  const [simCreditCollections, setSimCreditCollections] = useState('600');
  const [simUnderCollectionReceipts, setSimUnderCollectionReceipts] = useState('150');
  const [simOtherReceipts, setSimOtherReceipts] = useState('0');

  // Commission Payout Modal
  const [payingRepStat, setPayingRepStat] = useState<{
    salesRepId: string;
    code: string;
    name: string;
    amount: number;
    remainingAccruedLiability: number;
    unaccruedPortion: number;
  } | null>(null);
  const [payoutChannel, setPayoutChannel] = useState<'cash' | 'bank'>('cash');
  const [payoutDate, setPayoutDate] = useState(() => toLocalDateStr(new Date()));
  const [payoutNotes, setPayoutNotes] = useState('');

  // Invoice Preview Modal & Voucher Preview Modal
  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);
  const [previewFormat, setPreviewFormat] = useState<InvoicePrintFormat>('a4');
  const [previewPaperMode, setPreviewPaperMode] = useState<'thermal' | 'a4' | 'letter' | 'dot_matrix'>('a4');
  const [previewVoucher, setPreviewVoucher] = useState<AccountingVoucher | null>(null);
  const repInvoicePrintRef = React.useRef<HTMLDivElement>(null);
  const repVoucherPrintRef = React.useRef<HTMLDivElement>(null);

  // Collect Modal
  const [collectingInvoice, setCollectingInvoice] = useState<Invoice | null>(null);
  const [collectChannel, setCollectChannel] = useState<'cash' | 'bank'>('cash');
  const [collectAmount, setCollectAmount] = useState('');
  const [collectDate, setCollectDate] = useState(() => toLocalDateStr(new Date()));
  const [collectNotes, setCollectNotes] = useState('');

  const { dateFrom, dateTo } = useMemo(() => {
    const now = new Date();
    const todayStr = toLocalDateStr(now);
    if (datePreset === 'today') return { dateFrom: todayStr, dateTo: todayStr };
    if (datePreset === '7d') {
      const start = new Date(now);
      start.setDate(start.getDate() - 6);
      return { dateFrom: toLocalDateStr(start), dateTo: todayStr };
    }
    if (datePreset === '30d') {
      const start = new Date(now);
      start.setDate(start.getDate() - 29);
      return { dateFrom: toLocalDateStr(start), dateTo: todayStr };
    }
    if (datePreset === 'this_month') {
      const range = getMonthRange(toMonthStr(now));
      return { dateFrom: range.from, dateTo: range.to };
    }
    if (datePreset === 'last_month') {
      const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const range = getMonthRange(toMonthStr(prev));
      return { dateFrom: range.from, dateTo: range.to };
    }
    if (datePreset === 'custom') {
      return { dateFrom: customFrom || '', dateTo: customTo || '' };
    }
    return { dateFrom: '', dateTo: '' };
  }, [customFrom, customTo, datePreset]);

  const scopedInvoices = useMemo(
    () =>
      invoices.filter((i) =>
        canAccessRecord({
          userId: i.userId,
          branchId: i.branchId,
          salesRepId: i.salesRepId,
          customerId: i.customerId || undefined,
        })
      ),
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
    () =>
      accountingVouchers.filter((v) =>
        canAccessRecord({
          userId: v.userId,
          branchId: v.branchId,
          salesRepId: v.salesRepId,
          customerId: v.partyType === 'customer' ? v.partyId : undefined,
        })
      ),
    [accountingVouchers, canAccessRecord]
  );
  const scopedShifts = useMemo(
    () => shifts.filter((s) => canAccessRecord({ userId: s.userId, branchId: s.branchId })),
    [canAccessRecord, shifts]
  );
  const scopedInstallmentPlans = useMemo(
    () =>
      isSalesRep
        ? installmentPlans.filter((p) => linkedSalesRepId && p.salesRepId === linkedSalesRepId)
        : installmentPlans,
    [installmentPlans, isSalesRep, linkedSalesRepId]
  );
  const visibleSalesReps = useMemo(
    () =>
      isSalesRep
        ? salesReps.filter((r) => linkedSalesRepId && r.id === linkedSalesRepId)
        : salesReps,
    [isSalesRep, linkedSalesRepId, salesReps]
  );

  const customerById = useMemo(() => new Map(customers.map((c) => [c.id, c])), [customers]);
  const repById = useMemo(() => new Map(salesReps.map((r) => [r.id, r])), [salesReps]);

  const hasRepGeoFilter = Boolean(
    repGeoFilter.governorate ||
      repGeoFilter.district ||
      repGeoFilter.village ||
      repGeoFilter.deliveryZoneId
  );

  const matchesGeoEntity = (
    customerId?: string | null,
    zoneId?: string | null,
    zoneName?: string | null,
    salesRepId?: string | null
  ): boolean => {
    if (!hasRepGeoFilter) return true;
    const cust = customerId ? customerById.get(customerId) : undefined;
    if (cust && (cust.deliveryZoneId || cust.governorate || cust.district || cust.village)) {
      return matchesGeoFilter(cust, repGeoFilter, storeDeliveryZones);
    }
    if (zoneId || zoneName) {
      return matchesGeoFilter(
        { deliveryZoneId: zoneId || undefined, zoneName: zoneName || undefined },
        repGeoFilter,
        storeDeliveryZones
      );
    }
    if (salesRepId) {
      const rep = repById.get(salesRepId);
      if (rep && (rep.deliveryZoneId || rep.governorate || rep.district || rep.village)) {
        return matchesGeoFilter(rep, repGeoFilter, storeDeliveryZones);
      }
    }
    return false;
  };

  const geoFilteredCustomers = useMemo(() => {
    if (!hasRepGeoFilter) return customers;
    return customers.filter((c) => matchesGeoFilter(c, repGeoFilter, storeDeliveryZones));
  }, [customers, hasRepGeoFilter, repGeoFilter, storeDeliveryZones]);

  const geoFilteredInvoices = useMemo(() => {
    if (!hasRepGeoFilter) return scopedInvoices;
    return scopedInvoices.filter((inv) =>
      matchesGeoEntity(inv.customerId, inv.deliveryZoneId, inv.deliveryZoneName, inv.salesRepId)
    );
  }, [customerById, hasRepGeoFilter, repById, repGeoFilter, scopedInvoices, storeDeliveryZones]);

  const geoFilteredVouchers = useMemo(() => {
    if (!hasRepGeoFilter) return scopedVouchers;
    return scopedVouchers.filter((v) => {
      const linkedInv =
        (v.linkedInvoiceId ? scopedInvoices.find((i) => i.id === v.linkedInvoiceId) : undefined) ||
        (v.referenceNo ? scopedInvoices.find((i) => i.invoiceNumber === v.referenceNo) : undefined);
      return matchesGeoEntity(
        v.partyType === 'customer' ? v.partyId : linkedInv?.customerId,
        linkedInv?.deliveryZoneId,
        linkedInv?.deliveryZoneName,
        v.salesRepId || linkedInv?.salesRepId
      );
    });
  }, [customerById, hasRepGeoFilter, repById, repGeoFilter, scopedInvoices, scopedVouchers, storeDeliveryZones]);

  const geoFilteredPlans = useMemo(() => {
    if (!hasRepGeoFilter) return scopedInstallmentPlans;
    return scopedInstallmentPlans.filter((p) => {
      const cust = customerById.get(p.customerId);
      const hasPlanOrCustGeo = Boolean(
        p.customerDeliveryZoneId ||
          p.customerGovernorate ||
          p.customerDistrict ||
          p.customerVillage ||
          cust?.deliveryZoneId ||
          cust?.governorate ||
          cust?.district ||
          cust?.village
      );
      if (hasPlanOrCustGeo) {
        return matchesGeoFilter(
          {
            deliveryZoneId: p.customerDeliveryZoneId || cust?.deliveryZoneId,
            governorate: p.customerGovernorate || cust?.governorate,
            district: p.customerDistrict || cust?.district,
            village: p.customerVillage || cust?.village,
          },
          repGeoFilter,
          storeDeliveryZones
        );
      }
      const rep = p.salesRepId ? repById.get(p.salesRepId) : undefined;
      return rep ? matchesGeoFilter(rep, repGeoFilter, storeDeliveryZones) : false;
    });
  }, [customerById, hasRepGeoFilter, repById, repGeoFilter, scopedInstallmentPlans, storeDeliveryZones]);

  const geoFilteredReps = useMemo(() => {
    if (!hasRepGeoFilter) return visibleSalesReps;
    const activeRepIds = new Set<string>();
    geoFilteredCustomers.forEach((c) => {
      if (c.salesRepId) activeRepIds.add(c.salesRepId);
    });
    geoFilteredInvoices.forEach((inv) => {
      if (inv.salesRepId) activeRepIds.add(inv.salesRepId);
    });
    geoFilteredVouchers.forEach((v) => {
      if (v.salesRepId) activeRepIds.add(v.salesRepId);
    });
    return visibleSalesReps.filter(
      (r) => matchesGeoFilter(r, repGeoFilter, storeDeliveryZones) || activeRepIds.has(r.id)
    );
  }, [geoFilteredCustomers, geoFilteredInvoices, geoFilteredVouchers, hasRepGeoFilter, repGeoFilter, storeDeliveryZones, visibleSalesReps]);

  const snapshot = useMemo(
    () =>
      computeAccountingSnapshot({
        branchFilter: effectiveBranchFilter,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        shiftClosingMode: 'closed_only',
        chartOfAccounts: currentTenant.settings.chartOfAccounts,
        branches,
        customers: geoFilteredCustomers,
        invoices: geoFilteredInvoices,
        purchases: scopedPurchases,
        expenses: scopedExpenses,
        warehouseInvoices: scopedWarehouse,
        accountingVouchers: geoFilteredVouchers,
        paymentMethods,
        suppliers,
        products,
        shifts: scopedShifts,
        salesReps: geoFilteredReps,
        salesRepCommissionSchemes,
        installmentPlans: geoFilteredPlans,
        storeDeliveryZones,
        decimals: currentTenant.settings.decimals,
      }),
    [
      branches,
      currentTenant.settings.chartOfAccounts,
      currentTenant.settings.decimals,
      dateFrom,
      dateTo,
      effectiveBranchFilter,
      geoFilteredCustomers,
      geoFilteredInvoices,
      geoFilteredPlans,
      geoFilteredReps,
      geoFilteredVouchers,
      paymentMethods,
      products,
      salesRepCommissionSchemes,
      scopedExpenses,
      scopedPurchases,
      scopedShifts,
      scopedWarehouse,
      storeDeliveryZones,
      suppliers,
    ]
  );

  const monthlyCommissionSnap = useMemo(() => {
    const range = getMonthRange(commissionMonth);
    return computeAccountingSnapshot({
      branchFilter: effectiveBranchFilter,
      dateFrom: range.from,
      dateTo: range.to,
      shiftClosingMode: 'closed_only',
      chartOfAccounts: currentTenant.settings.chartOfAccounts,
      branches,
      customers: geoFilteredCustomers,
      invoices: geoFilteredInvoices,
      purchases: scopedPurchases,
      expenses: scopedExpenses,
      warehouseInvoices: scopedWarehouse,
      accountingVouchers: geoFilteredVouchers,
      paymentMethods,
      suppliers,
      products,
      shifts: scopedShifts,
      salesReps: geoFilteredReps,
      salesRepCommissionSchemes,
      installmentPlans: geoFilteredPlans,
      storeDeliveryZones,
      decimals: currentTenant.settings.decimals,
    });
  }, [
    branches,
    commissionMonth,
    currentTenant.settings.chartOfAccounts,
    currentTenant.settings.decimals,
    effectiveBranchFilter,
    geoFilteredCustomers,
    geoFilteredInvoices,
    geoFilteredPlans,
    geoFilteredReps,
    geoFilteredVouchers,
    paymentMethods,
    products,
    salesRepCommissionSchemes,
    scopedExpenses,
    scopedPurchases,
    scopedShifts,
    scopedWarehouse,
    storeDeliveryZones,
    suppliers,
  ]);

  const resolveRepIdForInvoice = (inv: Invoice): string => {
    if (inv.salesRepId) return inv.salesRepId;
    const c = inv.customerId ? customerById.get(inv.customerId) : undefined;
    return c?.salesRepId || 'unassigned';
  };

  const resolveRepNameForInvoice = (inv: Invoice): string => {
    if (inv.salesRepName) return inv.salesRepName;
    const id = resolveRepIdForInvoice(inv);
    if (id === 'unassigned') return 'بدون مندوب';
    return repById.get(id)?.name || customerById.get(inv.customerId || '')?.salesRepName || id;
  };

  const resolveRepIdForVoucher = (v: AccountingVoucher): string => {
    if (v.salesRepId) return v.salesRepId;
    const linkedInv =
      (v.linkedInvoiceId ? scopedInvoices.find((i) => i.id === v.linkedInvoiceId) : undefined) ||
      (v.referenceNo ? scopedInvoices.find((i) => i.invoiceNumber === v.referenceNo) : undefined);
    if (linkedInv) {
      const invRep = resolveRepIdForInvoice(linkedInv);
      if (invRep !== 'unassigned') return invRep;
    }
    if (v.partyType === 'customer' && v.partyId) {
      const c = customerById.get(v.partyId);
      if (c?.salesRepId) return c.salesRepId;
    }
    return 'unassigned';
  };

  const fromTs = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
  const toTs = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() : null;

  const filteredRepStats = useMemo(() => {
    return snapshot.analytical.salesReps.filter((r) => {
      if (effectiveRepFilter !== 'all' && r.salesRepId !== effectiveRepFilter) return false;
      if (!search.trim()) return true;
      const q = search.trim().toLowerCase();
      return (
        r.name.toLowerCase().includes(q) ||
        (r.nameEn || '').toLowerCase().includes(q) ||
        r.code.toLowerCase().includes(q) ||
        r.phone.toLowerCase().includes(q)
      );
    });
  }, [effectiveRepFilter, search, snapshot.analytical.salesReps]);

  const dashboardTotals = useMemo(() => {
    const dec = currentTenant.settings.decimals;
    const list = filteredRepStats;
    const sum = (fn: (r: (typeof list)[number]) => number) =>
      Number(list.reduce((acc, r) => acc + fn(r), 0).toFixed(dec));
    return {
      repCount: list.filter((r) => r.salesRepId !== 'unassigned').length,
      invoiceCount: list.reduce((s, r) => s + r.invoiceCount, 0),
      cashSales: sum((r) => r.cashSales),
      creditSales: sum((r) => r.creditSales),
      underCollectionSales: sum((r) => r.underCollectionSales),
      returnsTotal: sum((r) => r.returnsTotal),
      netSales: sum((r) => r.netSales),
      receiptsCollected: sum((r) => r.receiptsCollected),
      creditOutstanding: sum((r) => r.creditOutstanding),
      commissionEstimate: sum((r) => r.commissionEstimate),
    };
  }, [currentTenant.settings.decimals, filteredRepStats]);

  // Rep x Invoice Category Pivot Cross-Matrix (with exact counts AND values)
  const invoiceCrossMatrix = useMemo(() => {
    const dec = currentTenant.settings.decimals;
    const round = (v: number) => Number(v.toFixed(dec));

    interface RowAcc {
      salesRepId: string;
      code: string;
      name: string;
      cashCount: number;
      cashTotal: number;
      creditCount: number;
      creditTotal: number;
      underColCount: number;
      underColTotal: number;
      returnCount: number;
      returnTotal: number;
      saleCount: number;
      netSales: number;
      receiptsCollected: number;
    }
    const map = new Map<string, RowAcc>();
    const ensure = (rId: string): RowAcc => {
      const existing = map.get(rId);
      if (existing) return existing;
      const rep = repById.get(rId);
      const created: RowAcc = {
        salesRepId: rId,
        code: rep?.code || 'DIRECT',
        name: rep?.name || 'مبيعات مباشرة بدون مندوب',
        cashCount: 0,
        cashTotal: 0,
        creditCount: 0,
        creditTotal: 0,
        underColCount: 0,
        underColTotal: 0,
        returnCount: 0,
        returnTotal: 0,
        saleCount: 0,
        netSales: 0,
        receiptsCollected: 0,
      };
      map.set(rId, created);
      return created;
    };

    geoFilteredReps.forEach((r) => {
      if (effectiveBranchFilter === 'all' || r.branchId === effectiveBranchFilter) {
        ensure(r.id);
      }
    });

    geoFilteredInvoices
      .filter((inv) => {
        if (inv.status !== 'completed') return false;
        if (effectiveBranchFilter !== 'all' && inv.branchId !== effectiveBranchFilter) return false;
        const ts = new Date(inv.createdAt).getTime();
        if (fromTs !== null && ts < fromTs) return false;
        if (toTs !== null && ts > toTs) return false;
        return true;
      })
      .forEach((inv) => {
        const rId = resolveRepIdForInvoice(inv);
        const row = ensure(rId);
        const cat = resolveInvoiceCategory(inv);
        const sign = inv.type === 'sale' ? 1 : -1;
        if (inv.type === 'sale') {
          row.saleCount += 1;
          row.netSales += inv.netTotal;
          if (cat === 'credit') row.creditCount += 1;
          else if (cat === 'cash_under_collection') row.underColCount += 1;
          else row.cashCount += 1;
        } else {
          row.returnCount += 1;
          row.returnTotal += inv.netTotal;
          row.netSales -= inv.netTotal;
        }
        if (cat === 'credit') row.creditTotal += sign * inv.netTotal;
        else if (cat === 'cash_under_collection') row.underColTotal += sign * inv.netTotal;
        else row.cashTotal += sign * inv.netTotal;
      });

    geoFilteredVouchers
      .filter((v) => {
        if (v.type !== 'receipt') return false;
        if (effectiveBranchFilter !== 'all' && v.branchId !== effectiveBranchFilter) return false;
        const ts = new Date(v.createdAt).getTime();
        if (fromTs !== null && ts < fromTs) return false;
        if (toTs !== null && ts > toTs) return false;
        return true;
      })
      .forEach((v) => {
        const rId = resolveRepIdForVoucher(v);
        ensure(rId).receiptsCollected += v.amount;
      });

    return Array.from(map.values())
      .filter((r) => {
        if (effectiveRepFilter !== 'all' && r.salesRepId !== effectiveRepFilter) return false;
        if (r.salesRepId === 'unassigned' && r.saleCount === 0 && r.returnCount === 0 && r.receiptsCollected === 0) {
          return false;
        }
        return true;
      })
      .map((r) => ({
        ...r,
        cashTotal: round(r.cashTotal),
        creditTotal: round(r.creditTotal),
        underColTotal: round(r.underColTotal),
        returnTotal: round(r.returnTotal),
        netSales: round(r.netSales),
        receiptsCollected: round(r.receiptsCollected),
      }))
      .sort((a, b) => b.netSales - a.netSales);
  }, [
    currentTenant.settings.decimals,
    effectiveBranchFilter,
    effectiveRepFilter,
    fromTs,
    geoFilteredInvoices,
    geoFilteredReps,
    geoFilteredVouchers,
    repById,
    toTs,
  ]);

  const filteredInvoicesList = useMemo(() => {
    const q = search.trim().toLowerCase();
    return geoFilteredInvoices
      .filter((inv) => {
        if (inv.status !== 'completed') return false;
        if (effectiveBranchFilter !== 'all' && inv.branchId !== effectiveBranchFilter) return false;
        const ts = new Date(inv.createdAt).getTime();
        if (fromTs !== null && ts < fromTs) return false;
        if (toTs !== null && ts > toTs) return false;

        const rId = resolveRepIdForInvoice(inv);
        if (effectiveRepFilter !== 'all' && rId !== effectiveRepFilter) return false;
        if (invTypeFilter !== 'all' && inv.type !== invTypeFilter) return false;

        const cat = resolveInvoiceCategory(inv);
        if (catFilter !== 'all' && cat !== catFilter) return false;

        const collectedAmt = Number(inv.collectedAmount ?? (cat === 'cash' ? inv.netTotal : 0));
        const isCollected = cat === 'cash' || inv.collectionStatus === 'collected' || collectedAmt >= inv.netTotal - 0.001;
        if (colStatusFilter === 'collected' && !isCollected) return false;
        if (colStatusFilter === 'uncollected' && isCollected) return false;

        if (!q) return true;
        const rName = resolveRepNameForInvoice(inv).toLowerCase();
        return (
          inv.invoiceNumber.toLowerCase().includes(q) ||
          (inv.customerName || '').toLowerCase().includes(q) ||
          rName.includes(q)
        );
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [
    catFilter,
    colStatusFilter,
    effectiveBranchFilter,
    effectiveRepFilter,
    fromTs,
    geoFilteredInvoices,
    invTypeFilter,
    search,
    toTs,
  ]);

  const filteredReceipts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return geoFilteredVouchers
      .filter((v) => {
        if (v.type !== 'receipt') return false;
        if (effectiveBranchFilter !== 'all' && v.branchId !== effectiveBranchFilter) return false;
        const ts = new Date(v.createdAt).getTime();
        if (fromTs !== null && ts < fromTs) return false;
        if (toTs !== null && ts > toTs) return false;

        const rId = resolveRepIdForVoucher(v);
        if (effectiveRepFilter !== 'all' && rId !== effectiveRepFilter) return false;
        if (!q) return true;
        const rName = (v.salesRepName || repById.get(rId)?.name || '').toLowerCase();
        return (
          v.voucherNumber.toLowerCase().includes(q) ||
          (v.partyName || '').toLowerCase().includes(q) ||
          (v.referenceNo || '').toLowerCase().includes(q) ||
          rName.includes(q) ||
          v.notes.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [effectiveBranchFilter, effectiveRepFilter, fromTs, geoFilteredVouchers, repById, search, toTs]);

  const pendingReceivableInvoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return geoFilteredInvoices
      .filter((inv) => {
        if (inv.status !== 'completed' || inv.type !== 'sale') return false;
        const cat = resolveInvoiceCategory(inv);
        if (cat === 'cash') return false;
        const collectedAmt = Number(inv.collectedAmount ?? 0);
        const remaining = inv.netTotal - collectedAmt;
        if (remaining <= 0.001) return false;
        if (effectiveBranchFilter !== 'all' && inv.branchId !== effectiveBranchFilter) return false;
        const rId = resolveRepIdForInvoice(inv);
        if (effectiveRepFilter !== 'all' && rId !== effectiveRepFilter) return false;
        if (!q) return true;
        const rName = resolveRepNameForInvoice(inv).toLowerCase();
        return (
          inv.invoiceNumber.toLowerCase().includes(q) ||
          (inv.customerName || '').toLowerCase().includes(q) ||
          rName.includes(q)
        );
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [effectiveBranchFilter, effectiveRepFilter, geoFilteredInvoices, search]);

  const filteredMatrixRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return snapshot.analytical.repCustomerMatrix.filter((m) => {
      if (effectiveRepFilter !== 'all' && m.salesRepId !== effectiveRepFilter) return false;
      if (onlyOutstandingMatrix && m.outstandingBalance <= 0.001) return false;
      if (!q) return true;
      return (
        m.salesRepName.toLowerCase().includes(q) ||
        m.customerName.toLowerCase().includes(q) ||
        (m.customerAccountNumber || '').toLowerCase().includes(q) ||
        m.customerPhone.toLowerCase().includes(q)
      );
    });
  }, [effectiveRepFilter, onlyOutstandingMatrix, search, snapshot.analytical.repCustomerMatrix]);

  const openNewRepModal = () => {
    const nextNum = salesReps.length + 1;
    setEditingRepId(null);
    setRepCode(`REP-${String(nextNum).padStart(2, '0')}`);
    setRepName('');
    setRepNameEn('');
    setRepPhone('');
    setRepBranchId(effectiveBranchFilter !== 'all' ? effectiveBranchFilter : currentBranch.id);
    setRepSchemeId(salesRepCommissionSchemes.find((s) => s.active)?.id || '');
    setRepCommission('0');
    setRepInstCollectionRate('0');
    setRepActive(true);
    setRepGeo({ governorate: '', district: '', village: '', deliveryZoneId: '' });
    setShowRepModal(true);
  };

  const openEditRepModal = (rep: SalesRep) => {
    setEditingRepId(rep.id);
    setRepCode(rep.code);
    setRepName(rep.name);
    setRepNameEn(rep.nameEn || '');
    setRepPhone(rep.phone);
    setRepBranchId(rep.branchId);
    setRepSchemeId(rep.commissionSchemeId || '');
    setRepCommission(rep.commissionRate ? String(rep.commissionRate) : '0');
    setRepInstCollectionRate(
      rep.installmentCollectionCommissionRate ? String(rep.installmentCollectionCommissionRate) : '0'
    );
    setRepActive(rep.active);
    const resolved = resolveEntityGeo(rep, storeDeliveryZones);
    setRepGeo({
      governorate: resolved.governorate,
      district: resolved.district,
      village: resolved.village,
      deliveryZoneId: resolved.deliveryZoneId,
    });
    setShowRepModal(true);
  };

  const handleSaveRep = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) {
      notifyToast('error', 'ليس لديك صلاحية إدارة المناديب.');
      return;
    }
    if (!repName.trim() || !repCode.trim()) {
      notifyToast('error', 'يرجى إدخال رمز المندوب واسمه.');
      return;
    }
    const existingRep = editingRepId ? salesReps.find((r) => r.id === editingRepId) : undefined;
    upsertSalesRep({
      id: editingRepId || `rep_${Date.now().toString(36)}`,
      tenantId: existingRep?.tenantId || currentTenant.id,
      code: repCode.trim(),
      name: repName.trim(),
      nameEn: repNameEn.trim() || undefined,
      phone: repPhone.trim(),
      branchId: repBranchId || currentBranch.id,
      deliveryZoneId: repGeo.deliveryZoneId || undefined,
      governorate: repGeo.governorate || undefined,
      district: repGeo.district || undefined,
      village: repGeo.village || undefined,
      commissionSchemeId: repSchemeId || undefined,
      commissionRate: Math.max(0, parseFloat(repCommission) || 0),
      installmentCollectionCommissionRate: Math.max(0, parseFloat(repInstCollectionRate) || 0),
      active: repActive,
      createdAt: existingRep?.createdAt || new Date().toISOString(),
    });
    setShowRepModal(false);
  };

  const toDraftNumStr = (val?: number | null): string => {
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0) return '';
    return String(n);
  };

  const openNewSchemeModal = () => {
    setEditingSchemeId(null);
    setSchemeName('');
    setSchemeNameEn('');
    setSchemeDesc('');
    setSchemeCollectionItems([...ALL_COLLECTION_ITEMS]);
    setSchemeIncludeCashInSales(true);
    setSchemeActive(true);
    setTierDrafts([
      {
        id: `tier_${Date.now().toString(36)}_1`,
        label: 'الشريحة الأولى',
        salesFromStr: '0',
        salesToStr: '1000',
        openEnded: false,
        salesRateStr: '',
        collectionRateStr: '',
        fixedAmountStr: '',
      },
      {
        id: `tier_${Date.now().toString(36)}_2`,
        label: 'الشريحة الثانية (فأكثر)',
        salesFromStr: '1000.001',
        salesToStr: '',
        openEnded: true,
        salesRateStr: '',
        collectionRateStr: '',
        fixedAmountStr: '',
      },
    ]);
    setShowSchemeModal(true);
  };

  const openEditSchemeModal = (scheme: SalesRepCommissionScheme) => {
    setEditingSchemeId(scheme.id);
    setSchemeName(scheme.name);
    setSchemeNameEn(scheme.nameEn || '');
    setSchemeDesc(scheme.description || '');
    setSchemeCollectionItems(resolveSchemeCollectionItems(scheme));
    setSchemeIncludeCashInSales(resolveSchemeIncludeCashInSales(scheme));
    setSchemeActive(scheme.active);
    setTierDrafts(
      sortCommissionTiers(scheme.tiers).map((t, idx) => ({
        id: t.id,
        label: t.label || `الشريحة ${idx + 1}`,
        salesFromStr: String(t.salesFrom ?? 0),
        salesToStr: t.salesTo === null || t.salesTo === undefined ? '' : String(t.salesTo),
        openEnded: t.salesTo === null || t.salesTo === undefined,
        salesRateStr: toDraftNumStr(t.salesCommissionRate),
        collectionRateStr: toDraftNumStr(t.collectionCommissionRate),
        fixedAmountStr: toDraftNumStr(t.fixedAmount),
      }))
    );
    setShowSchemeModal(true);
  };

  const handleAddTierRow = () => {
    setTierDrafts((prev) => {
      const decStep = currentTenant.settings.decimals === 2 ? 0.01 : 0.001;
      const parsedLast = prev
        .map((d) => ({
          salesFrom: Math.max(0, parseFloat(d.salesFromStr) || 0),
          salesTo: d.openEnded || d.salesToStr.trim() === '' ? null : Math.max(0, parseFloat(d.salesToStr) || 0),
        }))
        .sort((a, b) => a.salesFrom - b.salesFrom)
        .slice(-1)[0];

      const nextFrom = parsedLast
        ? parsedLast.salesTo !== null
          ? Number((parsedLast.salesTo + decStep).toFixed(currentTenant.settings.decimals))
          : Number((parsedLast.salesFrom + 1000).toFixed(currentTenant.settings.decimals))
        : 0;
      return [
        ...prev,
        {
          id: `tier_${Date.now().toString(36)}_${prev.length + 1}`,
          label: `الشريحة ${prev.length + 1}`,
          salesFromStr: String(nextFrom),
          salesToStr: '',
          openEnded: true,
          salesRateStr: '',
          collectionRateStr: '',
          fixedAmountStr: '',
        },
      ];
    });
  };

  const toggleCollectionItem = (item: CommissionCollectionItem, checked: boolean) => {
    setSchemeCollectionItems((prev) => {
      if (checked) return prev.includes(item) ? prev : [...prev, item];
      return prev.filter((k) => k !== item);
    });
  };

  const toggleReceiptVouchersGroup = (checked: boolean) => {
    setSchemeCollectionItems((prev) => {
      const keepCash = prev.includes('cash_invoices') ? (['cash_invoices'] as CommissionCollectionItem[]) : [];
      return checked ? [...keepCash, ...ALL_RECEIPT_VOUCHER_ITEMS] : keepCash;
    });
  };

  const toggleAllCollectionItems = (checked: boolean) => {
    setSchemeCollectionItems(checked ? [...ALL_COLLECTION_ITEMS] : []);
  };

  const handleSaveScheme = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) {
      notifyToast('error', 'ليس لديك صلاحية إدارة شرائح العمولة.');
      return;
    }
    if (!schemeName.trim()) {
      notifyToast('error', 'يرجى إدخال اسم شريحة / خطة العمولة.');
      return;
    }
    if (tierDrafts.length === 0) {
      notifyToast('error', 'يجب إضافة نطاق مبيعات واحد على الأقل داخل الشريحة.');
      return;
    }

    const normalized: SalesRepCommissionTier[] = sortCommissionTiers(
      tierDrafts.map((t, idx) => ({
        id: t.id,
        label: t.label?.trim() || `الشريحة ${idx + 1}`,
        salesFrom: Math.max(0, parseFloat(t.salesFromStr) || 0),
        salesTo:
          t.openEnded || t.salesToStr.trim() === ''
            ? null
            : Math.max(0, parseFloat(t.salesToStr) || 0),
        salesCommissionRate: Math.max(0, parseFloat(t.salesRateStr) || 0),
        collectionCommissionRate: Math.max(0, parseFloat(t.collectionRateStr) || 0),
        fixedAmount: Math.max(0, parseFloat(t.fixedAmountStr) || 0),
      }))
    );

    const hasCollectionRate = normalized.some((t) => (t.collectionCommissionRate || 0) > 0);
    if (hasCollectionRate && schemeCollectionItems.length === 0) {
      notifyToast(
        'error',
        'اختر بنداً واحداً على الأقل لأساس احتساب التحصيل خلال الشهر أو اجعل نسبة عمولة التحصيل صفراً.'
      );
      return;
    }

    for (let i = 0; i < normalized.length; i++) {
      const cur = normalized[i];
      if (cur.salesTo !== null && cur.salesTo < cur.salesFrom) {
        notifyToast('error', `في "${cur.label}": الحد الأعلى للمبيعات يجب أن يكون أكبر من أو يساوي الحد الأدنى.`);
        return;
      }
      if (i < normalized.length - 1) {
        const next = normalized[i + 1];
        if (cur.salesTo === null) {
          notifyToast('error', `لا يمكن إضافة شريحة بعد شريحة مفتوحة ("فأكثر") — حدد حد أعلى للشريحة "${cur.label}".`);
          return;
        }
        if (cur.salesTo >= next.salesFrom) {
          notifyToast('error', `يوجد تداخل بين "${cur.label}" و"${next.label}". اجعل الحد الأدنى للشريحة التالية أكبر من ${cur.salesTo}.`);
          return;
        }
      }
    }

    const existing = editingSchemeId ? salesRepCommissionSchemes.find((s) => s.id === editingSchemeId) : undefined;
    const schemeId = editingSchemeId || `scheme_${Date.now().toString(36)}`;
    const cleanItems = Array.from(new Set(schemeCollectionItems));
    upsertCommissionScheme({
      id: schemeId,
      tenantId: existing?.tenantId || currentTenant.id,
      name: schemeName.trim(),
      nameEn: schemeNameEn.trim() || undefined,
      description: schemeDesc.trim() || undefined,
      collectionBasis: deriveCollectionBasis(cleanItems),
      collectionItems: cleanItems,
      includeCashInSalesCommission: schemeIncludeCashInSales,
      tiers: normalized,
      active: schemeActive,
      createdAt: existing?.createdAt || new Date().toISOString(),
    });
    if (!simSchemeId) setSimSchemeId(schemeId);
    setShowSchemeModal(false);
  };

  const handlePostCommissionAccrual = (
    repStat: {
      salesRepId: string;
      code: string;
      name: string;
      commissionEstimate: number;
      matchedTierLabel?: string;
      salesCommissionEstimate: number;
      collectionCommissionEstimate: number;
      fixedBonusAmount: number;
      installmentProductFixedCommission?: number;
      installmentCollectionCommissionEstimate?: number;
      installmentCollectionCommissionRate?: number;
    },
    deltaAmount?: number,
    alreadyAccrued = 0
  ) => {
    if (!canJournal) {
      notifyToast('error', 'ليس لديك صلاحية إنشاء قيد يومية للاستحقاق.');
      return;
    }
    const postAmount = Number(
      (deltaAmount !== undefined ? deltaAmount : repStat.commissionEstimate).toFixed(
        currentTenant.settings.decimals
      )
    );
    if (postAmount <= 0) {
      notifyToast('warning', 'مبلغ العمولة المستحقة يساوي صفر.');
      return;
    }
    const refNo = `COMM-${commissionMonth}-${repStat.code}`;
    const expAcc = snapshot.accountList.find((a) => a.systemKey === 'sales_rep_commissions');
    const payableAcc = snapshot.accountList.find((a) => a.systemKey === 'sales_rep_commissions_payable');
    const monthRange = getMonthRange(commissionMonth);
    const repObj = repById.get(repStat.salesRepId);

    const parts: string[] = [];
    if (repStat.salesCommissionEstimate > 0) parts.push(`مبيعات: ${formatMoney(repStat.salesCommissionEstimate)}`);
    if (repStat.collectionCommissionEstimate > 0) parts.push(`تحصيل: ${formatMoney(repStat.collectionCommissionEstimate)}`);
    if (repStat.fixedBonusAmount > 0) parts.push(`ثابت: ${formatMoney(repStat.fixedBonusAmount)}`);
    if ((repStat.installmentProductFixedCommission || 0) > 0) {
      parts.push(`عمولة منتجات أقساط ثابتة: ${formatMoney(repStat.installmentProductFixedCommission || 0)}`);
    }
    if ((repStat.installmentCollectionCommissionEstimate || 0) > 0) {
      parts.push(
        `عمولة تحصيل أقساط (${repStat.installmentCollectionCommissionRate || 0}%): ${formatMoney(
          repStat.installmentCollectionCommissionEstimate || 0
        )}`
      );
    }

    const prefixLabel =
      alreadyAccrued > 0
        ? `إثبات فرق استحقاق عمولة المندوب ${repStat.name} عن شهر ${commissionMonth} (تم إثبات ${formatMoney(alreadyAccrued)} مسبقاً)`
        : `إثبات استحقاق عمولة المندوب ${repStat.name} عن شهر ${commissionMonth}`;

    const created = addAccountingVoucher({
      branchId: repObj?.branchId || (effectiveBranchFilter !== 'all' ? effectiveBranchFilter : currentBranch.id),
      voucherNumber: `JV-COMM-${Date.now().toString().slice(-6)}`,
      type: 'journal',
      channel: 'cash',
      fromAccountId: payableAcc?.id,
      toAccountId: expAcc?.id,
      fromAccount: payableAcc?.name || 'عمولات المناديب المستحقة للدفع',
      toAccount: expAcc?.name || 'عمولات مناديب المبيعات والتحصيل',
      category: 'عمولات المناديب',
      partyType: 'employee',
      partyId: repStat.salesRepId,
      partyName: repStat.name,
      salesRepId: repStat.salesRepId,
      salesRepName: repStat.name,
      amount: postAmount,
      referenceNo: refNo,
      notes: `${prefixLabel} (${repStat.matchedTierLabel || ''})${parts.length > 0 ? ` — ${parts.join(' + ')}` : ''}`,
      createdAt: `${monthRange.to}T18:00:00`,
    });
    if (created) {
      setPreviewVoucher(created);
    }
  };

  const openPreviewInv = (inv: Invoice) => {
    const cat = resolveInvoiceCategory(inv);
    setPreviewFormat(resolveEffectivePrintFormat(currentTenant.settings, cat, inv.printFormat));
    setPreviewInvoice(inv);
  };

  if (
    !canView &&
    !(viewTab === 'sales_reps_manage' && canManage) &&
    !(viewTab === 'sales_reps_commissions' && (canManageCommissions || canViewCommissions))
  ) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs text-slate-500">
        ليس لديك صلاحية الوصول إلى نظام المناديب وتقاريرهم.
      </div>
    );
  }

  const PAGE_HEADERS: Record<SalesRepSubTab, { title: string; subtitle: string }> = {
    sales_reps_dashboard: {
      title: 'لوحة تحكم المناديب',
      subtitle: 'ملخصات المبيعات والتحصيلات والذمم والرسوم البيانية المقارنة لأداء جميع مناديب المبيعات',
    },
    sales_reps_manage: {
      title: 'تعريف المناديب وربط الفروع',
      subtitle: 'تعريف بطاقات مناديب المبيعات وتحديد شرائح العمولة وربطهم بالعملاء والفروع',
    },
    sales_reps_commissions: {
      title: 'شرائح عمولة المناديب واحتساب الاستحقاق',
      subtitle: 'إنشاء شرائح المبيعات من/إلى مع نسبة العمولة على التحصيل خلال الشهر والمبلغ الثابت واعتماد العمولات مالياً',
    },
    sales_reps_invoices: {
      title: 'تقاطع الفواتير مع المناديب',
      subtitle: 'مصفوفة تقاطع الفواتير (نقدي / آجل / نقدية تحت التحصيل) مع كل مندوب وسجل الفواتير التفصيلي',
    },
    sales_reps_collections: {
      title: 'حركة قبض وتحصيل المناديب',
      subtitle: 'سجل سندات القبض المحصّلة من العملاء عبر المناديب ومتابعة الفواتير المعلقة للتحصيل',
    },
    sales_reps_reports: {
      title: 'التقارير التحليلية للمناديب والعملاء',
      subtitle: 'تقرير التقاطع المالي الكامل لحركة كل مندوب مع كل عميل والمبيعات والسداد والأرصدة المتبقية',
    },
  };

  const headerMeta = PAGE_HEADERS[viewTab];
  const isAnyModalOpen = Boolean(
    previewInvoice || previewVoucher || showRepModal || showSchemeModal || payingRepStat || collectingInvoice
  );
  const maxChartVal = Math.max(
    1,
    ...filteredRepStats.map((r) => Math.max(r.netSales, r.receiptsCollected))
  );

  return (
    <div className="space-y-5">
      {/* Print Header for Main Table/Dashboard Views */}
      {!isAnyModalOpen && (
        <div className="hidden print:block border-b border-slate-300 pb-3 mb-4 text-xs">
          <CompanyDocumentHeader tenant={currentTenant} subtitle={headerMeta.title} compact />
        </div>
      )}

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">{headerMeta.title}</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{headerMeta.subtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {viewTab === 'sales_reps_manage' && canManage && (
            <>
              <button
                type="button"
                onClick={() => navigateTo('sales_reps', 'sales_reps_commissions')}
                className="px-3 py-2 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/30 text-indigo-800 dark:text-indigo-300 text-xs font-semibold hover:bg-indigo-100/80 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>شرائح العمولة ({salesRepCommissionSchemes.length})</span>
              </button>
              <button
                type="button"
                onClick={openNewRepModal}
                className="px-3.5 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة مندوب جديد</span>
              </button>
            </>
          )}
          {viewTab === 'sales_reps_commissions' && canManageCommissions && (
            <button
              type="button"
              onClick={openNewSchemeModal}
              className="px-3.5 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>إنشاء شريحة عمولة جديدة</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => printDocument()}
            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>طباعة التقرير</span>
          </button>
        </div>
      </div>

      {isSalesRep && !linkedSalesRepId && (
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 rounded-xl p-4 text-xs text-amber-800 dark:text-amber-300 font-semibold no-print">
          حسابك مضبوط بصلاحية مندوب مبيعات، لكنه غير مرتبط ببطاقة مندوب بعد. يرجى التواصل مع المدير لربط حسابك ببطاقة المندوب من شاشة المستخدمين والصلاحيات لتظهر لك مبيعاتك وفواتيرك وعمولاتك الخاصة.
        </div>
      )}

      {/* Shared Filter Bar (hidden on Commission Builder sub-tab which has its own Month Picker) */}
      {viewTab !== 'sales_reps_commissions' && (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-3 text-xs no-print">
        <div className="flex flex-wrap items-center gap-2 justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'كل الفترات' },
                { id: 'today', label: 'اليوم' },
                { id: '7d', label: 'آخر 7 أيام' },
                { id: '30d', label: 'آخر 30 يوماً' },
                { id: 'this_month', label: 'هذا الشهر' },
                { id: 'last_month', label: 'الشهر الماضي' },
                { id: 'custom', label: 'فترة مخصصة' },
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setDatePreset(p.id)}
                className={`px-2.5 py-1.5 rounded-lg font-semibold transition-colors whitespace-nowrap ${
                  datePreset === p.id
                    ? 'bg-teal-700 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {datePreset === 'custom' && (
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 tabular-nums"
              />
              <span className="text-slate-400">إلى</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 tabular-nums"
              />
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث باسم المندوب، العميل، رقم الفاتورة..."
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-8 pl-3 py-2"
            />
          </div>
          {isSuperAdmin && (
            <select
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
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
            value={effectiveRepFilter}
            disabled={isSalesRep}
            onChange={(e) => setRepFilter(e.target.value)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-semibold disabled:opacity-75"
          >
            {!isSalesRep && <option value="all">جميع المناديب ({visibleSalesReps.length})</option>}
            {visibleSalesReps.map((r) => (
              <option key={r.id} value={r.id}>
                {r.code} · {r.name}
              </option>
            ))}
            {!isSalesRep && <option value="unassigned">مبيعات بدون مندوب</option>}
            {isSalesRep && visibleSalesReps.length === 0 && (
              <option value="__none__">غير مرتبط ببطاقة مندوب</option>
            )}
          </select>
          {(search || repFilter !== 'all' || datePreset !== 'all' || hasRepGeoFilter) && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setRepFilter('all');
                setDatePreset('all');
                setCatFilter('all');
                setInvTypeFilter('all');
                setColStatusFilter('all');
                setRepGeoFilter({ governorate: '', district: '', village: '', deliveryZoneId: '' });
              }}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>إعادة ضبط التصفية</span>
            </button>
          )}
        </div>

        {/* 3-Level Delivery Area Filter Row */}
        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center gap-2.5">
          <div className="flex items-center gap-1.5 text-xs font-bold text-teal-700 dark:text-teal-300 shrink-0">
            <MapPin className="w-3.5 h-3.5 shrink-0" />
            <span>تصفية بالمنطقة:</span>
          </div>
          <CascadingGeoPicker
            zones={storeDeliveryZones}
            hierarchy={currentTenant.settings.deliveryHierarchy}
            branchId={effectiveBranchFilter !== 'all' ? effectiveBranchFilter : undefined}
            mode="filter"
            compact
            showLabels={false}
            value={repGeoFilter}
            onChange={setRepGeoFilter}
            className="flex-1"
          />
        </div>
      </div>
      )}

      {/* =====================================================================
          SUB-VIEW 1: SALES REPS DASHBOARD (لوحة تحكم المناديب والرسوم البيانية)
         ===================================================================== */}
      {viewTab === 'sales_reps_dashboard' && (
        <div className="space-y-5">
          {/* 5 KPI Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>صافي مبيعات المناديب</span>
                <TrendingUp className="w-4 h-4 text-teal-600" />
              </div>
              <div className="text-xl font-bold tabular-nums mt-1.5 text-teal-700 dark:text-teal-400">
                {formatMoney(dashboardTotals.netSales)}
              </div>
              <div className="text-[11px] text-slate-400 mt-1 tabular-nums">
                {dashboardTotals.invoiceCount} فاتورة بيع · {dashboardTotals.repCount} مندوب
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>آجل + تحت التحصيل</span>
                <FileSpreadsheet className="w-4 h-4 text-amber-600" />
              </div>
              <div className="text-xl font-bold tabular-nums mt-1.5 text-amber-700 dark:text-amber-400">
                {formatMoney(dashboardTotals.creditSales + dashboardTotals.underCollectionSales)}
              </div>
              <div className="text-[11px] text-slate-400 mt-1 tabular-nums">
                آجل: {formatMoney(dashboardTotals.creditSales)}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>تحصيل المناديب (سندات قبض)</span>
                <Wallet className="w-4 h-4 text-emerald-600" />
              </div>
              <div className="text-xl font-bold tabular-nums mt-1.5 text-emerald-700 dark:text-emerald-400">
                {formatMoney(dashboardTotals.receiptsCollected)}
              </div>
              <div className="text-[11px] text-slate-400 mt-1 tabular-nums">
                سندات القبض المعتمدة
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>أرصدة متبقية بالذمم</span>
                <Briefcase className="w-4 h-4 text-rose-600" />
              </div>
              <div className="text-xl font-bold tabular-nums mt-1.5 text-rose-600">
                {formatMoney(dashboardTotals.creditOutstanding)}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                بانتظار التحصيل من العملاء
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>العمولات التقديرية</span>
                <Award className="w-4 h-4 text-indigo-600" />
              </div>
              <div className="text-xl font-bold tabular-nums mt-1.5 text-indigo-700 dark:text-indigo-400">
                {formatMoney(dashboardTotals.commissionEstimate)}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                وفق شرائح العمولة ونسب المناديب
              </div>
            </div>
          </div>

          {/* Charts Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Grouped Horizontal/Vertical Performance Chart */}
            <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-bold text-sm text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <BarChart3 className="w-4 h-4 text-teal-700" />
                    <span>مقارنة صافي المبيعات مقابل التحصيلات لكل مندوب</span>
                  </h2>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    مقارنة مباشرة بين إجمالي مبيعات المندوب والمتحصل الفعلي عبر سندات القبض
                  </p>
                </div>
                <div className="flex items-center gap-3 text-[11px]">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-sm bg-teal-600 inline-block" />
                    <span>صافي المبيعات</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" />
                    <span>التحصيلات (قبض)</span>
                  </span>
                </div>
              </div>

              {filteredRepStats.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400">
                  لا توجد بيانات مناديب لعرض الرسم البياني.
                </div>
              ) : (
                <div className="space-y-3.5">
                  {filteredRepStats.map((rep) => {
                    const salesPct = Math.max(0, Math.min(100, (rep.netSales / maxChartVal) * 100));
                    const recPct = Math.max(0, Math.min(100, (rep.receiptsCollected / maxChartVal) * 100));
                    return (
                      <div key={rep.salesRepId} className="space-y-1.5 text-xs">
                        <div className="flex items-center justify-between">
                          <div className="font-bold text-slate-800 dark:text-slate-200 flex items-center gap-2">
                            <span className="font-mono-tabular text-[11px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                              {rep.code}
                            </span>
                            <span>{rep.name}</span>
                          </div>
                          <div className="tabular-nums text-[11px] text-slate-500">
                            مبيعات: <strong className="text-teal-700 dark:text-teal-400">{formatMoney(rep.netSales)}</strong>
                            {' · '}
                            قبض: <strong className="text-emerald-700 dark:text-emerald-400">{formatMoney(rep.receiptsCollected)}</strong>
                          </div>
                        </div>
                        <div className="space-y-1">
                          <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-teal-600 transition-all duration-300"
                              style={{ width: `${salesPct}%` }}
                            />
                          </div>
                          <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                              style={{ width: `${recPct}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Invoice Category Distribution Chart (SVG Donut + Breakdown) */}
            <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4">
              <div>
                <h2 className="font-bold text-sm text-slate-900 dark:text-slate-100">
                  توزيع مبيعات المناديب حسب نظام الفواتير
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  نسبة النقدي مقابل الآجل والنقدية تحت التحصيل
                </p>
              </div>

              {(() => {
                const cashV = Math.max(0, dashboardTotals.cashSales);
                const credV = Math.max(0, dashboardTotals.creditSales);
                const underV = Math.max(0, dashboardTotals.underCollectionSales);
                const total = Math.max(0.0001, cashV + credV + underV);
                const cashPct = (cashV / total) * 100;
                const credPct = (credV / total) * 100;
                const underPct = (underV / total) * 100;
                const hasData = cashV + credV + underV > 0;
                const r = 46;
                const circ = 2 * Math.PI * r;
                const dashCash = hasData ? (cashPct / 100) * circ : 0;
                const dashCred = hasData ? (credPct / 100) * circ : 0;
                const dashUnder = hasData ? (underPct / 100) * circ : 0;

                return (
                  <div className="space-y-4">
                    <div className="flex items-center justify-center py-2">
                      <svg viewBox="0 0 120 120" className="w-40 h-40 -rotate-90">
                        <circle
                          cx="60"
                          cy="60"
                          r={r}
                          fill="transparent"
                          stroke="currentColor"
                          strokeWidth="16"
                          className="text-slate-100 dark:text-slate-800"
                        />
                        {hasData && (
                          <>
                            <circle
                              cx="60"
                              cy="60"
                              r={r}
                              fill="transparent"
                              stroke="#0f766e"
                              strokeWidth="16"
                              strokeDasharray={`${dashCash} ${circ}`}
                              strokeDashoffset={0}
                            />
                            <circle
                              cx="60"
                              cy="60"
                              r={r}
                              fill="transparent"
                              stroke="#d97706"
                              strokeWidth="16"
                              strokeDasharray={`${dashCred} ${circ}`}
                              strokeDashoffset={-dashCash}
                            />
                            <circle
                              cx="60"
                              cy="60"
                              r={r}
                              fill="transparent"
                              stroke="#0284c7"
                              strokeWidth="16"
                              strokeDasharray={`${dashUnder} ${circ}`}
                              strokeDashoffset={-(dashCash + dashCred)}
                            />
                          </>
                        )}
                      </svg>
                    </div>

                    <div className="space-y-2 text-xs">
                      <div className="flex items-center justify-between p-2 rounded-lg bg-slate-50 dark:bg-slate-950/60">
                        <span className="inline-flex items-center gap-2 font-semibold">
                          <span className="w-3 h-3 rounded-sm bg-teal-700" />
                          <span>فواتير نقدية</span>
                        </span>
                        <span className="tabular-nums font-bold">
                          {formatMoney(cashV)} ({hasData ? cashPct.toFixed(1) : '0.0'}%)
                        </span>
                      </div>
                      <div className="flex items-center justify-between p-2 rounded-lg bg-slate-50 dark:bg-slate-950/60">
                        <span className="inline-flex items-center gap-2 font-semibold">
                          <span className="w-3 h-3 rounded-sm bg-amber-600" />
                          <span>فواتير آجلة</span>
                        </span>
                        <span className="tabular-nums font-bold text-amber-700 dark:text-amber-400">
                          {formatMoney(credV)} ({hasData ? credPct.toFixed(1) : '0.0'}%)
                        </span>
                      </div>
                      <div className="flex items-center justify-between p-2 rounded-lg bg-slate-50 dark:bg-slate-950/60">
                        <span className="inline-flex items-center gap-2 font-semibold">
                          <span className="w-3 h-3 rounded-sm bg-sky-600" />
                          <span>نقدية تحت التحصيل</span>
                        </span>
                        <span className="tabular-nums font-bold text-sky-700 dark:text-sky-400">
                          {formatMoney(underV)} ({hasData ? underPct.toFixed(1) : '0.0'}%)
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>

          {/* Reps Summary Ranking Table */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="font-bold text-sm">ملخص أداء وحركة المناديب</span>
              <button
                type="button"
                onClick={() =>
                  exportCsv(
                    `sales-reps-summary-${currentTenant.slug}.csv`,
                    [
                      'الرمز',
                      'المندوب',
                      'الفرع',
                      'شريحة العمولة',
                      'النطاق المحقق',
                      'العملاء',
                      'الفواتير',
                      'نقدي',
                      'آجل',
                      'تحت التحصيل',
                      'المرتجعات',
                      'صافي المبيعات',
                      'التحصيلات (قبض)',
                      'المتبقي',
                      'عمولة المبيعات',
                      'عمولة التحصيل',
                      'المبلغ الثابت',
                      'إجمالي العمولة التقديرية',
                    ],
                    filteredRepStats.map((r) => [
                      r.code,
                      r.name,
                      branches.find((b) => b.id === r.branchId)?.name || '',
                      r.commissionSchemeName || `نسبة ثابتة (${r.commissionRate}%)`,
                      r.matchedTierLabel || '—',
                      r.customerCount,
                      r.invoiceCount,
                      r.cashSales,
                      r.creditSales,
                      r.underCollectionSales,
                      r.returnsTotal,
                      r.netSales,
                      r.receiptsCollected,
                      r.creditOutstanding,
                      r.salesCommissionEstimate,
                      r.collectionCommissionEstimate,
                      r.fixedBonusAmount,
                      r.commissionEstimate,
                    ])
                  )
                }
                className="px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 inline-flex items-center gap-1.5 no-print"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تصدير CSV</span>
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">المندوب</th>
                    <th className="py-2.5 px-3">الفرع</th>
                    <th className="py-2.5 px-3">العملاء</th>
                    <th className="py-2.5 px-3">الفواتير</th>
                    <th className="py-2.5 px-3">نقدي</th>
                    <th className="py-2.5 px-3">آجل</th>
                    <th className="py-2.5 px-3">تحت التحصيل</th>
                    <th className="py-2.5 px-3">صافي المبيعات</th>
                    <th className="py-2.5 px-3">التحصيل (قبض)</th>
                    <th className="py-2.5 px-3">المتبقي بالذمم</th>
                    <th className="py-2.5 px-3">العمولة التقديرية</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredRepStats.map((r) => (
                    <tr key={r.salesRepId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-slate-900 dark:text-slate-100">{r.name}</div>
                        <div className="text-[11px] font-mono-tabular text-slate-400">{r.code}</div>
                      </td>
                      <td className="py-2.5 px-3">{branches.find((b) => b.id === r.branchId)?.name || '—'}</td>
                      <td className="py-2.5 px-3 tabular-nums">{r.customerCount}</td>
                      <td className="py-2.5 px-3 tabular-nums font-semibold">{r.invoiceCount}</td>
                      <td className="py-2.5 px-3 tabular-nums">{formatMoney(r.cashSales)}</td>
                      <td className="py-2.5 px-3 tabular-nums text-amber-700 dark:text-amber-400">{formatMoney(r.creditSales)}</td>
                      <td className="py-2.5 px-3 tabular-nums text-sky-700 dark:text-sky-400">{formatMoney(r.underCollectionSales)}</td>
                      <td className="py-2.5 px-3 tabular-nums font-bold text-teal-700 dark:text-teal-400">{formatMoney(r.netSales)}</td>
                      <td className="py-2.5 px-3 tabular-nums font-bold text-emerald-700 dark:text-emerald-400">{formatMoney(r.receiptsCollected)}</td>
                      <td className="py-2.5 px-3 tabular-nums font-bold text-rose-600">{formatMoney(r.creditOutstanding)}</td>
                      <td className="py-2.5 px-3 tabular-nums">
                        <div className="font-bold text-indigo-700 dark:text-indigo-400">
                          {formatMoney(r.commissionEstimate)}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {r.commissionSchemeName
                            ? `${r.matchedTierLabel || ''}${
                                r.salesCommissionRate > 0 || r.collectionCommissionRate > 0 || r.fixedBonusAmount > 0
                                  ? ` (${[
                                      r.salesCommissionRate > 0 ? `${r.salesCommissionRate}% مبيعات` : '',
                                      r.collectionCommissionRate > 0 ? `${r.collectionCommissionRate}% تحصيل` : '',
                                      r.fixedBonusAmount > 0 ? `+ ${formatMoney(r.fixedBonusAmount)}` : '',
                                    ]
                                      .filter(Boolean)
                                      .join(' · ')})`
                                  : ''
                              }`
                            : r.commissionRate > 0
                            ? `${r.commissionRate}% ثابت`
                            : 'بدون عمولة (0%)'}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          SUB-VIEW 2: MANAGE SALES REPS (تعريف وإدارة المناديب)
         ===================================================================== */}
      {viewTab === 'sales_reps_manage' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <span className="font-bold text-sm">دليل وبطاقات مناديب المبيعات ({salesReps.length})</span>
            <button
              type="button"
              onClick={() =>
                exportCsv(
                  `sales-reps-directory-${currentTenant.slug}.csv`,
                  ['الرمز', 'الاسم العربي', 'الاسم الإنجليزي', 'الهاتف', 'الفرع', 'شريحة العمولة المطبقة', 'نسبة احتياطية %', 'عدد العملاء', 'الحالة'],
                  salesReps.map((r) => {
                    const scheme = salesRepCommissionSchemes.find((s) => s.id === r.commissionSchemeId);
                    return [
                      r.code,
                      r.name,
                      r.nameEn || '',
                      r.phone || '',
                      branches.find((b) => b.id === r.branchId)?.name || '',
                      scheme ? scheme.name : 'نسبة مئوية ثابتة',
                      r.commissionRate ?? 0,
                      customers.filter((c) => c.salesRepId === r.id).length,
                      r.active ? 'نشط' : 'موقوف',
                    ];
                  })
                )
              }
              className="px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 inline-flex items-center gap-1.5 no-print"
            >
              <Download className="w-3.5 h-3.5" />
              <span>تصدير CSV</span>
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-3 px-4">الرمز</th>
                  <th className="py-3 px-4">اسم المندوب (عربي / إنجليزي)</th>
                  <th className="py-3 px-4">الهاتف</th>
                  <th className="py-3 px-4">الفرع</th>
                  <th className="py-3 px-4">العملاء المرتبطون</th>
                  <th className="py-3 px-4">شريحة العمولة المطبقة</th>
                  <th className="py-3 px-4">صافي المبيعات</th>
                  <th className="py-3 px-4">العمولة المقدرة</th>
                  <th className="py-3 px-4">الحالة</th>
                  {canManage && <th className="py-3 px-4 text-left no-print">إجراءات</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {geoFilteredReps
                  .filter((r) => {
                    if (effectiveBranchFilter !== 'all' && r.branchId !== effectiveBranchFilter) return false;
                    if (!search.trim()) return true;
                    const q = search.trim().toLowerCase();
                    const rGeo = formatGeoPath(resolveEntityGeo(r, storeDeliveryZones)).toLowerCase();
                    return (
                      r.name.toLowerCase().includes(q) ||
                      (r.nameEn || '').toLowerCase().includes(q) ||
                      r.code.toLowerCase().includes(q) ||
                      r.phone.toLowerCase().includes(q) ||
                      rGeo.includes(q)
                    );
                  })
                  .map((rep) => {
                    const stats = snapshot.analytical.salesReps.find((s) => s.salesRepId === rep.id);
                    const custCount = geoFilteredCustomers.filter((c) => c.salesRepId === rep.id).length;
                    const linkedScheme = rep.commissionSchemeId
                      ? salesRepCommissionSchemes.find((s) => s.id === rep.commissionSchemeId)
                      : undefined;
                    const repGeoStr = formatGeoPath(resolveEntityGeo(rep, storeDeliveryZones));
                    return (
                      <tr key={rep.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="py-3 px-4 font-mono-tabular font-bold">{rep.code}</td>
                        <td className="py-3 px-4">
                          <div className="font-bold">{rep.name}</div>
                          {rep.nameEn && <div className="text-[11px] text-slate-400" dir="ltr">{rep.nameEn}</div>}
                          {repGeoStr && (
                            <div className="text-[10.5px] text-teal-700 dark:text-teal-400 mt-0.5">
                              {repGeoStr}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono-tabular">{rep.phone || '—'}</td>
                        <td className="py-3 px-4">{branches.find((b) => b.id === rep.branchId)?.name || rep.branchId}</td>
                        <td className="py-3 px-4 tabular-nums font-semibold">{custCount} عميل</td>
                        <td className="py-3 px-4 min-w-[200px]">
                          {canManage ? (
                            <div className="space-y-1 no-print">
                              <select
                                value={rep.commissionSchemeId || ''}
                                onChange={(e) =>
                                  upsertSalesRep({
                                    ...rep,
                                    commissionSchemeId: e.target.value || undefined,
                                  })
                                }
                                title="اختيار اسم الشريحة المطبقة للمندوب"
                                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs font-semibold text-indigo-800 dark:text-indigo-300"
                              >
                                <option value="">
                                  بدون شريحة {rep.commissionRate ? `(${rep.commissionRate}% ثابت)` : '(0%)'}
                                </option>
                                {salesRepCommissionSchemes.map((s) => (
                                  <option key={s.id} value={s.id}>
                                    {s.name}
                                    {!s.active ? ' [موقوفة]' : ''}
                                  </option>
                                ))}
                              </select>
                              {linkedScheme ? (
                                <div className="text-[11px] text-slate-400">
                                  {linkedScheme.tiers.length} نطاقات · {stats?.matchedTierLabel || ''}
                                </div>
                              ) : rep.commissionSchemeId ? (
                                <div className="text-[11px] text-amber-700 dark:text-amber-400 font-semibold">
                                  الشريحة المربوطة غير موجودة — يُحتسب بنسبة ثابتة دون عمولة تحصيل
                                </div>
                              ) : null}
                            </div>
                          ) : linkedScheme ? (
                            <div>
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/50 text-indigo-800 dark:text-indigo-300 font-semibold">
                                <Layers className="w-3 h-3" />
                                <span>{linkedScheme.name}</span>
                              </span>
                              <div className="text-[11px] text-slate-400 mt-0.5">
                                {linkedScheme.tiers.length} نطاقات · {stats?.matchedTierLabel || ''}
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-500 tabular-nums">
                              {rep.commissionRate ? `نسبة ثابتة (${rep.commissionRate}%)` : 'بدون عمولة (0%)'}
                            </span>
                          )}
                          {(rep.installmentCollectionCommissionRate || 0) > 0 && (
                            <div className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300 border border-teal-200 dark:border-teal-800 text-[10px] font-bold tabular-nums">
                              عمولة تحصيل الأقساط: {rep.installmentCollectionCommissionRate}%
                            </div>
                          )}
                          {canManage && (
                            <span className="hidden print:inline font-semibold">
                              {linkedScheme ? linkedScheme.name : rep.commissionRate ? `${rep.commissionRate}%` : 'بدون عمولة'}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 tabular-nums font-bold text-teal-700 dark:text-teal-400">
                          {formatMoney(stats?.netSales || 0)}
                        </td>
                        <td className="py-3 px-4 tabular-nums font-bold text-indigo-700 dark:text-indigo-400">
                          {formatMoney(stats?.commissionEstimate || 0)}
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`px-2 py-0.5 rounded font-semibold ${
                              rep.active
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                            }`}
                          >
                            {rep.active ? 'نشط' : 'موقوف'}
                          </span>
                        </td>
                        {canManage && (
                          <td className="py-3 px-4 text-left whitespace-nowrap no-print">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => openEditRepModal(rep)}
                                className="text-teal-700 dark:text-teal-400 font-semibold hover:underline inline-flex items-center gap-1"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                                <span>بطاقة المندوب</span>
                              </button>
                              {confirmDeleteRepId === rep.id ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    deleteSalesRep(rep.id);
                                    setConfirmDeleteRepId(null);
                                  }}
                                  className="text-rose-600 font-bold hover:underline"
                                >
                                  تأكيد الحذف
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteRepId(rep.id)}
                                  className="text-slate-400 hover:text-rose-600 p-1"
                                  title="حذف المندوب"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =====================================================================
          SUB-VIEW 2B: COMMISSION TIERS & MONTHLY SETTLEMENT (شرائح عمولة المناديب)
         ===================================================================== */}
      {viewTab === 'sales_reps_commissions' && (() => {
        const activeSimScheme =
          salesRepCommissionSchemes.find((s) => s.id === simSchemeId) || salesRepCommissionSchemes[0] || null;
        const simItemsSet = new Set(resolveSchemeCollectionItems(activeSimScheme));
        const simResult = calculateSalesRepCommission({
          scheme: activeSimScheme,
          netSales: Math.max(0, parseFloat(simSales) || 0),
          cashSales: Math.max(0, parseFloat(simCashSales) || 0),
          creditCollections: Math.max(0, parseFloat(simCreditCollections) || 0),
          underCollectionReceipts: Math.max(0, parseFloat(simUnderCollectionReceipts) || 0),
          otherReceipts: Math.max(0, parseFloat(simOtherReceipts) || 0),
          decimals: currentTenant.settings.decimals,
        });

        const monthVouchers = scopedVouchers.filter(
          (v) => v.referenceNo && v.referenceNo.startsWith(`COMM-${commissionMonth}-`)
        );

        const monthlyRows = monthlyCommissionSnap.analytical.salesReps.filter((r) => {
          if (r.salesRepId === 'unassigned') return false;
          if (isSalesRep && r.salesRepId !== (linkedSalesRepId || '__none__')) return false;
          return true;
        });

        const monthlyTotals = monthlyRows.reduce(
          (acc, r) => ({
            netSales: acc.netSales + r.netSales,
            collectionBase: acc.collectionBase + r.collectionBase,
            salesComm: acc.salesComm + r.salesCommissionEstimate,
            colComm: acc.colComm + r.collectionCommissionEstimate,
            fixed: acc.fixed + r.fixedBonusAmount,
            totalComm: acc.totalComm + r.commissionEstimate,
          }),
          { netSales: 0, collectionBase: 0, salesComm: 0, colComm: 0, fixed: 0, totalComm: 0 }
        );

        return (
          <div className="space-y-5">
            {/* Schemes Cards */}
            <div className="space-y-4">
              {salesRepCommissionSchemes.length === 0 ? (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs text-slate-500">
                  لا توجد شرائح عمولة معرّفة حالياً. اضغط «إنشاء شريحة عمولة جديدة» لبناء الشرائح التصاعدية.
                </div>
              ) : (
                (isSalesRep
                  ? salesRepCommissionSchemes.filter((scheme) =>
                      visibleSalesReps.some((r) => r.commissionSchemeId === scheme.id)
                    )
                  : salesRepCommissionSchemes
                ).map((scheme) => {
                  const sortedTiers = sortCommissionTiers(scheme.tiers);
                  const repsUsing = visibleSalesReps.filter((r) => r.commissionSchemeId === scheme.id);
                  return (
                    <div
                      key={scheme.id}
                      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
                    >
                      <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <Layers className="w-4 h-4 text-indigo-600" />
                            <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">{scheme.name}</h3>
                            {scheme.nameEn && (
                              <span className="text-[11px] text-slate-400" dir="ltr">
                                ({scheme.nameEn})
                              </span>
                            )}
                            <span
                              className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                                scheme.active
                                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                  : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                              }`}
                            >
                              {scheme.active ? 'نشطة' : 'موقوفة'}
                            </span>
                            <span className="px-2 py-0.5 rounded bg-sky-50 dark:bg-sky-950/50 text-sky-800 dark:text-sky-300 text-[11px] font-semibold">
                              أساس التحصيل: {formatSchemeCollectionSummary(scheme)}
                            </span>
                            <span className="px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 text-[11px] font-semibold">
                              {formatCashInvoicePolicySummary(scheme)}
                            </span>
                          </div>
                          {scheme.description && (
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{scheme.description}</p>
                          )}
                          <div className="text-[11px] text-slate-500 mt-1">
                            المناديب المربوطون بهذه الشريحة ({repsUsing.length}):{' '}
                            {repsUsing.length > 0
                              ? repsUsing.map((r) => `${r.name} (${r.code})`).join('، ')
                              : 'لا يوجد — يمكنك اختيار اسم الشريحة من بطاقة المندوب'}
                          </div>
                        </div>

                        {canManageCommissions && (
                          <div className="flex items-center gap-2 no-print">
                            <button
                              type="button"
                              onClick={() => openEditSchemeModal(scheme)}
                              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                            >
                              <Pencil className="w-3.5 h-3.5 text-teal-700" />
                              <span>تعديل الشرائح</span>
                            </button>
                            {confirmDeleteSchemeId === scheme.id ? (
                              <button
                                type="button"
                                onClick={() => {
                                  deleteCommissionScheme(scheme.id);
                                  setConfirmDeleteSchemeId(null);
                                }}
                                className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold hover:bg-rose-700"
                              >
                                تأكيد الحذف
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteSchemeId(scheme.id)}
                                className="px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 text-xs font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30 inline-flex items-center gap-1"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>حذف</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="overflow-x-auto">
                        <table className="w-full text-xs text-right">
                          <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                            <tr>
                              <th className="py-2.5 px-4">النطاق / الشريحة</th>
                              <th className="py-2.5 px-4">من حجم مبيعات</th>
                              <th className="py-2.5 px-4">إلى حجم مبيعات</th>
                              <th className="py-2.5 px-4">نسبة عمولة المبيعات (%)</th>
                              <th className="py-2.5 px-4">نسبة عمولة التحصيل الشهري (%)</th>
                              <th className="py-2.5 px-4">مبلغ ثابت شهري</th>
                              <th className="py-2.5 px-4">صيغة الاحتساب</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {sortedTiers.map((tier, idx) => {
                              const sRate = Math.max(0, Number(tier.salesCommissionRate) || 0);
                              const cRate = Math.max(0, Number(tier.collectionCommissionRate) || 0);
                              const fixed = Math.max(0, Number(tier.fixedAmount) || 0);
                              return (
                                <tr key={tier.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                                  <td className="py-2.5 px-4 font-bold text-slate-900 dark:text-slate-100">
                                    {tier.label || `الشريحة ${idx + 1}`}
                                  </td>
                                  <td className="py-2.5 px-4 font-mono-tabular font-semibold">
                                    {formatMoney(tier.salesFrom)}
                                  </td>
                                  <td className="py-2.5 px-4 font-mono-tabular font-semibold">
                                    {tier.salesTo === null || tier.salesTo === undefined
                                      ? 'فأكثر (بلا حد أعلى)'
                                      : formatMoney(tier.salesTo)}
                                  </td>
                                  <td className="py-2.5 px-4 tabular-nums font-bold">
                                    {sRate > 0 ? (
                                      <span className="text-teal-700 dark:text-teal-400">{sRate}%</span>
                                    ) : (
                                      <span className="font-normal text-slate-400">غير محددة (0%)</span>
                                    )}
                                  </td>
                                  <td className="py-2.5 px-4 tabular-nums font-bold">
                                    {cRate > 0 ? (
                                      <span className="text-emerald-700 dark:text-emerald-400">{cRate}%</span>
                                    ) : (
                                      <span className="font-normal text-slate-400">غير محددة (0%)</span>
                                    )}
                                  </td>
                                  <td className="py-2.5 px-4 tabular-nums font-bold">
                                    {fixed > 0 ? (
                                      <span className="text-indigo-700 dark:text-indigo-400">{formatMoney(fixed)}</span>
                                    ) : (
                                      <span className="font-normal text-slate-400">لا يوجد (0)</span>
                                    )}
                                  </td>
                                  <td className="py-2.5 px-4 text-[11px] text-slate-500">
                                    {formatTierFormula(tier, formatMoney)}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Interactive Simulator */}
            {salesRepCommissionSchemes.length > 0 && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs no-print">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-bold text-sm text-slate-900 dark:text-slate-100">
                    <Calculator className="w-4 h-4 text-teal-700" />
                    <span>محاكي احتساب شرائح العمولة (تجربة فورية)</span>
                  </div>
                  {activeSimScheme && (
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                      <span>
                        البنود الفعالة للتحصيل: <strong>{formatSchemeCollectionSummary(activeSimScheme)}</strong>
                      </span>
                      <span className="px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 font-semibold">
                        {formatCashInvoicePolicySummary(activeSimScheme)}
                      </span>
                    </div>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
                  <div className="lg:col-span-2">
                    <label className="block mb-1 font-semibold text-slate-500">اسم الشريحة</label>
                    <select
                      value={activeSimScheme?.id || ''}
                      onChange={(e) => setSimSchemeId(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-semibold"
                    >
                      {salesRepCommissionSchemes.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="lg:col-span-1">
                    <label className="block mb-1 font-semibold text-slate-500">
                      حجم المبيعات ({currentTenant.settings.currency})
                    </label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={simSales}
                      onChange={(e) => setSimSales(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-bold tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 font-semibold text-slate-500 flex items-center justify-between gap-1">
                      <span>الفواتير النقدية</span>
                      {simResult.includeCashInSalesCommission && simItemsSet.has('cash_invoices') ? (
                        <span className="text-[11px] text-emerald-700 dark:text-emerald-400">(بيع+تحصيل)</span>
                      ) : simResult.includeCashInSalesCommission ? (
                        <span className="text-[11px] text-teal-700 dark:text-teal-400">(بيع فقط)</span>
                      ) : simItemsSet.has('cash_invoices') ? (
                        <span className="text-[11px] text-sky-700 dark:text-sky-400">(تحصيل فقط)</span>
                      ) : (
                        <span className="text-[11px] text-slate-400">(مستبعد)</span>
                      )}
                    </label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={simCashSales}
                      onChange={(e) => setSimCashSales(e.target.value)}
                      className={`w-full rounded-lg border px-2.5 py-2 font-bold tabular-nums ${
                        simItemsSet.has('cash_invoices') || !simResult.includeCashInSalesCommission
                          ? 'border-emerald-300 dark:border-emerald-800 bg-slate-50 dark:bg-slate-950'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900 text-slate-400'
                      }`}
                    />
                  </div>
                  <div>
                    <label className="block mb-1 font-semibold text-slate-500 flex items-center justify-between gap-1">
                      <span>متحصلات الآجل</span>
                      {!simItemsSet.has('credit_collections') && (
                        <span className="text-[11px] text-slate-400">(مستبعد)</span>
                      )}
                    </label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={simCreditCollections}
                      onChange={(e) => setSimCreditCollections(e.target.value)}
                      className={`w-full rounded-lg border px-2.5 py-2 font-bold tabular-nums ${
                        simItemsSet.has('credit_collections')
                          ? 'border-emerald-300 dark:border-emerald-800 bg-slate-50 dark:bg-slate-950'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900 text-slate-400'
                      }`}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block mb-1 font-semibold text-slate-500 text-[11px] flex items-center justify-between gap-1">
                        <span>تحت التحصيل</span>
                        {!simItemsSet.has('under_collection_receipts') && (
                          <span className="text-[11px] text-slate-400">مستبعد</span>
                        )}
                      </label>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        value={simUnderCollectionReceipts}
                        onChange={(e) => setSimUnderCollectionReceipts(e.target.value)}
                        className={`w-full rounded-lg border px-2 py-2 font-bold tabular-nums ${
                          simItemsSet.has('under_collection_receipts')
                            ? 'border-emerald-300 dark:border-emerald-800 bg-slate-50 dark:bg-slate-950'
                            : 'border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900 text-slate-400'
                        }`}
                      />
                    </div>
                    <div>
                      <label className="block mb-1 font-semibold text-slate-500 text-[11px] flex items-center justify-between gap-1">
                        <span>قبض أخرى</span>
                        {!simItemsSet.has('other_receipt_vouchers') && (
                          <span className="text-[11px] text-slate-400">مستبعد</span>
                        )}
                      </label>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        value={simOtherReceipts}
                        onChange={(e) => setSimOtherReceipts(e.target.value)}
                        className={`w-full rounded-lg border px-2 py-2 font-bold tabular-nums ${
                          simItemsSet.has('other_receipt_vouchers')
                            ? 'border-emerald-300 dark:border-emerald-800 bg-slate-50 dark:bg-slate-950'
                            : 'border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900 text-slate-400'
                        }`}
                      />
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-2 lg:grid-cols-6 gap-2.5 pt-1">
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500">النطاق المطابق</div>
                    <div className="font-bold text-slate-900 dark:text-slate-100 mt-0.5">{simResult.matchedTierLabel}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800">
                    <div className="text-[11px] text-sky-700 dark:text-sky-300">وعاء التحصيل المحتسب</div>
                    <div className="font-bold tabular-nums text-sky-800 dark:text-sky-200 mt-0.5">
                      {formatMoney(simResult.collectionBase)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800">
                    <div className="text-[11px] text-teal-700 dark:text-teal-300">
                      عمولة المبيعات ({simResult.salesRate > 0 ? `${simResult.salesRate}%` : 'غير محددة'})
                    </div>
                    <div className="font-bold tabular-nums text-teal-800 dark:text-teal-200 mt-0.5">
                      {formatMoney(simResult.salesCommission)}
                    </div>
                    {!simResult.includeCashInSalesCommission && (
                      <div className="text-[10px] text-teal-700/80 dark:text-teal-300/80 mt-0.5">
                        وعاء المبيعات (بدون النقدي): {formatMoney(simResult.salesCommissionBase)}
                      </div>
                    )}
                  </div>
                  <div className="p-2.5 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800">
                    <div className="text-[11px] text-emerald-700 dark:text-emerald-300">
                      عمولة التحصيل ({simResult.collectionRate > 0 ? `${simResult.collectionRate}%` : 'غير محددة'})
                    </div>
                    <div className="font-bold tabular-nums text-emerald-800 dark:text-emerald-200 mt-0.5">
                      {formatMoney(simResult.collectionCommission)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800">
                    <div className="text-[11px] text-indigo-700 dark:text-indigo-300">المبلغ الثابت الشهري</div>
                    <div className="font-bold tabular-nums text-indigo-800 dark:text-indigo-200 mt-0.5">
                      {simResult.fixedBonus > 0 ? formatMoney(simResult.fixedBonus) : 'لا يوجد (0)'}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-900 dark:bg-slate-800 text-white">
                    <div className="text-[11px] text-slate-300">إجمالي العمولة المستحقة</div>
                    <div className="font-bold tabular-nums text-sm mt-0.5">{formatMoney(simResult.totalCommission)}</div>
                  </div>
                </div>
              </div>
            )}

            {/* Monthly Commission Settlement & Financial Accounting Posting */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-bold text-sm flex items-center gap-2">
                    <Landmark className="w-4 h-4 text-teal-700" />
                    <span>كشف احتساب واعتماد عمولات المناديب خلال الشهر ({commissionMonth})</span>
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    يُحتسب صافي المبيعات والتحصيل الشهري لكل مندوب وفق الشريحة المربوطة ببطاقته مع إمكانية إثبات الاستحقاق (510105 ← 220202) أو الصرف المباشر
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 no-print">
                  <input
                    type="month"
                    value={commissionMonth}
                    onChange={(e) => setCommissionMonth(e.target.value || toMonthStr(new Date()))}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs font-bold tabular-nums"
                  />
                  {isSuperAdmin && (
                    <select
                      value={branchFilter}
                      onChange={(e) => setBranchFilter(e.target.value)}
                      className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs"
                    >
                      <option value="all">كل الفروع</option>
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      exportCsv(
                        `sales-rep-commissions-${commissionMonth}-${currentTenant.slug}.csv`,
                        [
                          'الشهر',
                          'الرمز',
                          'المندوب',
                          'الشريحة المطبقة',
                          'النطاق المحقق',
                          'مبيعات الشهر',
                          'التحصيل خلال الشهر',
                          'نسبة المبيعات %',
                          'عمولة المبيعات',
                          'نسبة التحصيل %',
                          'عمولة التحصيل',
                          'المبلغ الثابت',
                          'عمولة منتجات الأقساط',
                          'تحصيل الأقساط',
                          'نسبة تحصيل الأقساط %',
                          'عمولة تحصيل الأقساط',
                          'إجمالي العمولة المستحقة',
                        ],
                        monthlyRows.map((r) => [
                          commissionMonth,
                          r.code,
                          r.name,
                          r.commissionSchemeName || `ثابت ${r.commissionRate}%`,
                          r.matchedTierLabel || '',
                          r.netSales,
                          r.collectionBase,
                          r.salesCommissionRate,
                          r.salesCommissionEstimate,
                          r.collectionCommissionRate,
                          r.collectionCommissionEstimate,
                          r.fixedBonusAmount,
                          r.installmentProductFixedCommission,
                          r.installmentCollectionsAmount,
                          r.installmentCollectionCommissionRate,
                          r.installmentCollectionCommissionEstimate,
                          r.commissionEstimate,
                        ])
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>تصدير كشف العمولات CSV</span>
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right">
                  <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-2.5 px-3">المندوب</th>
                      <th className="py-2.5 px-3">الشريحة المعتمدة</th>
                      <th className="py-2.5 px-3">مبيعات الشهر</th>
                      <th className="py-2.5 px-3">التحصيل خلال الشهر</th>
                      <th className="py-2.5 px-3">النطاق المحقق</th>
                      <th className="py-2.5 px-3">عمولة المبيعات</th>
                      <th className="py-2.5 px-3">عمولة التحصيل</th>
                      <th className="py-2.5 px-3">المبلغ الثابت</th>
                      <th className="py-2.5 px-3">إجمالي العمولة</th>
                      <th className="py-2.5 px-3 no-print">الترحيل المحاسبي</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {monthlyRows.map((r) => {
                      const refNo = `COMM-${commissionMonth}-${r.code}`;
                      const roundMoney = (val: number) => Number(val.toFixed(currentTenant.settings.decimals));
                      const repAccruals = monthVouchers.filter(
                        (v) => v.referenceNo === refNo && v.type === 'journal'
                      );
                      const repPayments = monthVouchers.filter(
                        (v) => v.referenceNo === refNo && v.type === 'payment'
                      );
                      const accruedSum = roundMoney(repAccruals.reduce((sum, v) => sum + v.amount, 0));
                      const paidSum = roundMoney(repPayments.reduce((sum, v) => sum + v.amount, 0));
                      const unaccruedDelta = Math.max(0, roundMoney(r.commissionEstimate - accruedSum));
                      const remainingToPay = Math.max(0, roundMoney(r.commissionEstimate - paidSum));
                      const remainingAccruedLiability = Math.max(0, roundMoney(accruedSum - paidSum));
                      const accrualVoucher = repAccruals[0];
                      const paymentVoucher = repPayments[0];
                      return (
                        <tr key={r.salesRepId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                          <td className="py-2.5 px-3">
                            <div className="font-bold">{r.name}</div>
                            <div className="text-[11px] font-mono-tabular text-slate-400">{r.code}</div>
                          </td>
                          <td className="py-2.5 px-3">
                            {r.commissionSchemeName ? (
                              <span className="font-semibold text-indigo-700 dark:text-indigo-400">
                                {r.commissionSchemeName}
                              </span>
                            ) : (
                              <span className="text-slate-400">نسبة ثابتة ({r.commissionRate}%)</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 tabular-nums font-bold text-teal-700 dark:text-teal-400">
                            <div>{formatMoney(r.netSales)}</div>
                            {r.includeCashInSalesCommission === false && (
                              <div className="text-[10px] font-normal text-amber-700 dark:text-amber-400">
                                وعاء عمولة البيع: {formatMoney(r.salesCommissionBase ?? r.netSales)} (بدون النقدي)
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                            <div>{formatMoney(r.collectionBase)}</div>
                            <div className="text-[11px] font-normal text-slate-400">
                              نقدي {formatMoney(r.cashSales)}
                              {!r.collectionItems.includes('cash_invoices') ? ' (مستبعد)' : ''}
                              {' · '}آجل {formatMoney(r.creditCollections)}
                              {r.underCollectionReceipts > 0 ? ` · تحت التحصيل ${formatMoney(r.underCollectionReceipts)}` : ''}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-[11px] font-semibold">{r.matchedTierLabel || '—'}</td>
                          <td className="py-2.5 px-3 tabular-nums">
                            {r.salesCommissionRate > 0 ? (
                              <>
                                {formatMoney(r.salesCommissionEstimate)}
                                <span className="text-[11px] text-slate-400 mr-1">({r.salesCommissionRate}%)</span>
                              </>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 tabular-nums">
                            {r.collectionCommissionRate > 0 ? (
                              <>
                                {formatMoney(r.collectionCommissionEstimate)}
                                <span className="text-[11px] text-slate-400 mr-1">({r.collectionCommissionRate}%)</span>
                              </>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 tabular-nums font-semibold">
                            {r.fixedBonusAmount > 0 ? formatMoney(r.fixedBonusAmount) : <span className="text-slate-400 font-normal">—</span>}
                            {(r.installmentProductFixedCommission || 0) > 0 && (
                              <div className="text-[10px] font-bold text-indigo-700 dark:text-indigo-300 mt-0.5">
                                منتجات أقساط: {formatMoney(r.installmentProductFixedCommission)}
                              </div>
                            )}
                            {(r.installmentCollectionCommissionEstimate || 0) > 0 && (
                              <div className="text-[10px] font-bold text-teal-700 dark:text-teal-300 mt-0.5">
                                تحصيل أقساط ({r.installmentCollectionCommissionRate}%): {formatMoney(r.installmentCollectionCommissionEstimate)}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 tabular-nums font-bold text-indigo-700 dark:text-indigo-300">
                            {formatMoney(r.commissionEstimate)}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap no-print">
                            {remainingToPay <= 0 && paymentVoucher ? (
                              <button
                                type="button"
                                onClick={() => setPreviewVoucher(paymentVoucher)}
                                className="px-2.5 py-1 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 text-[11px] font-bold hover:underline"
                              >
                                تم الصرف ({repPayments.length > 1 ? formatMoney(paidSum) : paymentVoucher.voucherNumber})
                              </button>
                            ) : (
                              <div className="flex flex-wrap items-center gap-1.5">
                                {accrualVoucher && (
                                  <button
                                    type="button"
                                    onClick={() => setPreviewVoucher(accrualVoucher)}
                                    className="px-2 py-1 rounded bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300 text-[11px] font-bold hover:underline"
                                  >
                                    مُثبت ({formatMoney(accruedSum)})
                                  </button>
                                )}
                                {canJournal && unaccruedDelta > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => handlePostCommissionAccrual(r, unaccruedDelta, accruedSum)}
                                    className="px-2 py-1 rounded bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 text-indigo-800 dark:text-indigo-300 text-[11px] font-semibold hover:bg-indigo-100"
                                  >
                                    {accruedSum > 0 ? `إثبات فرق (${formatMoney(unaccruedDelta)})` : 'إثبات استحقاق'}
                                  </button>
                                )}
                                {paymentVoucher && paidSum > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => setPreviewVoucher(paymentVoucher)}
                                    className="px-2 py-1 rounded bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300 text-[11px] font-semibold hover:underline"
                                  >
                                    مصروف ({formatMoney(paidSum)})
                                  </button>
                                )}
                                {canPay && remainingToPay > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const payablePart = Math.min(remainingToPay, remainingAccruedLiability);
                                      const directPart = Math.max(0, roundMoney(remainingToPay - payablePart));
                                      setPayingRepStat({
                                        salesRepId: r.salesRepId,
                                        code: r.code,
                                        name: r.name,
                                        amount: remainingToPay,
                                        remainingAccruedLiability: payablePart,
                                        unaccruedPortion: directPart,
                                      });
                                      setPayoutChannel('cash');
                                      setPayoutDate(toLocalDateStr(new Date()));
                                      setPayoutNotes(
                                        `صرف عمولة المندوب ${r.name} عن شهر ${commissionMonth} (${r.matchedTierLabel || ''})`
                                      );
                                    }}
                                    className="px-2 py-1 rounded bg-teal-700 text-white text-[11px] font-semibold hover:bg-teal-800"
                                  >
                                    {paidSum > 0 ? `صرف المتبقي (${formatMoney(remainingToPay)})` : 'صرف بسند'}
                                  </button>
                                )}
                                {r.commissionEstimate <= 0 && paidSum <= 0 && (
                                  <span className="text-slate-400 text-[11px]">—</span>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {monthlyRows.length > 0 && (
                      <tr className="bg-slate-50 dark:bg-slate-950/60 font-bold border-t border-slate-200 dark:border-slate-700">
                        <td colSpan={2} className="py-2.5 px-3">
                          الإجمالي الشهري للمناديب ({monthlyRows.length})
                        </td>
                        <td className="py-2.5 px-3 tabular-nums text-teal-700 dark:text-teal-400">
                          {formatMoney(monthlyTotals.netSales)}
                        </td>
                        <td className="py-2.5 px-3 tabular-nums text-emerald-700 dark:text-emerald-400">
                          {formatMoney(monthlyTotals.collectionBase)}
                        </td>
                        <td className="py-2.5 px-3" />
                        <td className="py-2.5 px-3 tabular-nums">{formatMoney(monthlyTotals.salesComm)}</td>
                        <td className="py-2.5 px-3 tabular-nums">{formatMoney(monthlyTotals.colComm)}</td>
                        <td className="py-2.5 px-3 tabular-nums">{formatMoney(monthlyTotals.fixed)}</td>
                        <td className="py-2.5 px-3 tabular-nums text-indigo-700 dark:text-indigo-300">
                          {formatMoney(monthlyTotals.totalComm)}
                        </td>
                        <td className="py-2.5 px-3 no-print" />
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {/* =====================================================================
          SUB-VIEW 3: INVOICE × SALES REP CROSS-MATRIX (تقاطع الفواتير والمناديب)
         ===================================================================== */}
      {viewTab === 'sales_reps_invoices' && (
        <div className="space-y-5">
          {/* Pivot Cross-Matrix Table */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-bold text-sm">مصفوفة تقاطع أنواع الفواتير مع المناديب</span>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  عدد وقيمة الفواتير النقدية والآجلة وتحت التحصيل والمرتجعات لكل مندوب
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  exportCsv(
                    `rep-invoice-cross-matrix-${currentTenant.slug}.csv`,
                    ['الرمز', 'المندوب', 'عدد نقدي', 'قيمة نقدي', 'عدد آجل', 'قيمة آجل', 'عدد تحت التحصيل', 'قيمة تحت التحصيل', 'عدد المرتجعات', 'قيمة المرتجعات', 'صافي المبيعات', 'التحصيلات'],
                    invoiceCrossMatrix.map((r) => [
                      r.code,
                      r.name,
                      r.cashCount,
                      r.cashTotal,
                      r.creditCount,
                      r.creditTotal,
                      r.underColCount,
                      r.underColTotal,
                      r.returnCount,
                      r.returnTotal,
                      r.netSales,
                      r.receiptsCollected,
                    ])
                  )
                }
                className="px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 inline-flex items-center gap-1.5 no-print"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تصدير المصفوفة CSV</span>
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">المندوب</th>
                    <th className="py-2.5 px-3">فواتير نقدية (عدد / قيمة)</th>
                    <th className="py-2.5 px-3">فواتير آجلة (عدد / قيمة)</th>
                    <th className="py-2.5 px-3">تحت التحصيل (عدد / قيمة)</th>
                    <th className="py-2.5 px-3">مرتجعات (عدد / قيمة)</th>
                    <th className="py-2.5 px-3">إجمالي الفواتير</th>
                    <th className="py-2.5 px-3">صافي المبيعات</th>
                    <th className="py-2.5 px-3">التحصيل (قبض)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {invoiceCrossMatrix.map((row) => (
                    <tr key={row.salesRepId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-2.5 px-3">
                        <div className="font-bold">{row.name}</div>
                        <div className="text-[11px] font-mono-tabular text-slate-400">{row.code}</div>
                      </td>
                      <td className="py-2.5 px-3 tabular-nums">
                        <div className="font-bold">{formatMoney(row.cashTotal)}</div>
                        <div className="text-[11px] text-slate-400">{row.cashCount} فاتورة</div>
                      </td>
                      <td className="py-2.5 px-3 tabular-nums">
                        <div className="font-bold text-amber-700 dark:text-amber-400">{formatMoney(row.creditTotal)}</div>
                        <div className="text-[11px] text-slate-400">{row.creditCount} فاتورة</div>
                      </td>
                      <td className="py-2.5 px-3 tabular-nums">
                        <div className="font-bold text-sky-700 dark:text-sky-400">{formatMoney(row.underColTotal)}</div>
                        <div className="text-[11px] text-slate-400">{row.underColCount} فاتورة</div>
                      </td>
                      <td className="py-2.5 px-3 tabular-nums">
                        <div className="font-bold text-rose-600">{formatMoney(row.returnTotal)}</div>
                        <div className="text-[11px] text-slate-400">{row.returnCount} مرتجع</div>
                      </td>
                      <td className="py-2.5 px-3 tabular-nums font-bold">{row.saleCount}</td>
                      <td className="py-2.5 px-3 tabular-nums font-bold text-teal-700 dark:text-teal-400">
                        {formatMoney(row.netSales)}
                      </td>
                      <td className="py-2.5 px-3 tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                        {formatMoney(row.receiptsCollected)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Detailed Invoices Table by Rep */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-sm">سجل فواتير المناديب التفصيلي ({filteredInvoicesList.length})</span>
              <div className="flex flex-wrap items-center gap-2 text-xs no-print">
                <select
                  value={invTypeFilter}
                  onChange={(e) => setInvTypeFilter(e.target.value as typeof invTypeFilter)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                >
                  <option value="all">بيع ومرتجع</option>
                  <option value="sale">فواتير بيع</option>
                  <option value="return">مرتجعات</option>
                </select>
                <select
                  value={catFilter}
                  onChange={(e) => setCatFilter(e.target.value as typeof catFilter)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                >
                  <option value="all">كل التصنيفات</option>
                  <option value="cash">فواتير نقدية</option>
                  <option value="credit">فواتير آجلة</option>
                  <option value="cash_under_collection">نقدية تحت التحصيل</option>
                </select>
                <select
                  value={colStatusFilter}
                  onChange={(e) => setColStatusFilter(e.target.value as typeof colStatusFilter)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                >
                  <option value="all">كل حالات التحصيل</option>
                  <option value="collected">محصّلة</option>
                  <option value="uncollected">متبقي للتحصيل</option>
                </select>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">رقم الفاتورة</th>
                    <th className="py-2.5 px-3">التاريخ</th>
                    <th className="py-2.5 px-3">المندوب</th>
                    <th className="py-2.5 px-3">العميل</th>
                    <th className="py-2.5 px-3">نوع الفاتورة</th>
                    <th className="py-2.5 px-3">الإجمالي</th>
                    <th className="py-2.5 px-3">حالة التحصيل</th>
                    <th className="py-2.5 px-3 text-left no-print">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredInvoicesList.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-400">
                        لا توجد فواتير مطابقة.
                      </td>
                    </tr>
                  ) : (
                    filteredInvoicesList.map((inv) => {
                      const cat = resolveInvoiceCategory(inv);
                      const colAmt = Number(inv.collectedAmount ?? (cat === 'cash' ? inv.netTotal : 0));
                      const rem = Math.max(0, inv.netTotal - colAmt);
                      return (
                        <tr key={inv.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                          <td className="py-2.5 px-3 font-mono-tabular font-bold">
                            {inv.invoiceNumber}
                            {inv.type === 'return' && <span className="text-rose-600 mr-1">(مرتجع)</span>}
                          </td>
                          <td className="py-2.5 px-3 tabular-nums text-slate-500 whitespace-nowrap">
                            {formatDateTimeEn(inv.createdAt)}
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-teal-700 dark:text-teal-400">
                            {resolveRepNameForInvoice(inv)}
                          </td>
                          <td className="py-2.5 px-3">{inv.customerName || 'عميل نقدي عابر'}</td>
                          <td className="py-2.5 px-3 font-semibold">{getInvoiceCategoryLabel(cat)}</td>
                          <td className="py-2.5 px-3 tabular-nums font-bold">{formatMoney(inv.netTotal)}</td>
                          <td className="py-2.5 px-3 tabular-nums">
                            {cat === 'cash' || rem <= 0.001 ? (
                              <span className="text-emerald-700 dark:text-emerald-400 font-semibold">محصّلة</span>
                            ) : (
                              <span className="text-amber-600 font-semibold">متبقي: {formatMoney(rem)}</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-left whitespace-nowrap no-print">
                            <div className="inline-flex items-center gap-2.5">
                              {canCollect && inv.type === 'sale' && cat !== 'cash' && rem > 0.001 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCollectingInvoice(inv);
                                    setCollectChannel('cash');
                                    setCollectAmount(rem.toFixed(currentTenant.settings.decimals));
                                    setCollectDate(toLocalDateStr(new Date()));
                                    setCollectNotes('');
                                  }}
                                  className="text-emerald-700 dark:text-emerald-400 font-bold hover:underline"
                                >
                                  تحصيل
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openPreviewInv(inv)}
                                className="text-teal-700 dark:text-teal-400 font-semibold hover:underline inline-flex items-center gap-1"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>معاينة / طباعة</span>
                              </button>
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

      {/* =====================================================================
          SUB-VIEW 4: SALES REPS COLLECTIONS & RECEIPTS (حركة قبض المناديب)
         ===================================================================== */}
      {viewTab === 'sales_reps_collections' && (
        <div className="space-y-5">
          {/* Pending Invoices awaiting Collection */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="font-bold text-sm">
                فواتير آجلة وتحت التحصيل معلّقة بعهدة المناديب ({pendingReceivableInvoices.length})
              </span>
              <span className="text-xs font-bold tabular-nums text-rose-600">
                المتبقي: {formatMoney(pendingReceivableInvoices.reduce((s, i) => s + Math.max(0, i.netTotal - (i.collectedAmount || 0)), 0))}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">رقم الفاتورة</th>
                    <th className="py-2.5 px-3">التاريخ</th>
                    <th className="py-2.5 px-3">المندوب</th>
                    <th className="py-2.5 px-3">العميل</th>
                    <th className="py-2.5 px-3">النوع</th>
                    <th className="py-2.5 px-3">إجمالي الفاتورة</th>
                    <th className="py-2.5 px-3">المتبقي للتحصيل</th>
                    <th className="py-2.5 px-3 text-left no-print">إجراء</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {pendingReceivableInvoices.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-7 text-center text-slate-400">
                        جميع الفواتير الآجلة وتحت التحصيل محصّلة بالكامل.
                      </td>
                    </tr>
                  ) : (
                    pendingReceivableInvoices.map((inv) => {
                      const rem = Math.max(0, inv.netTotal - (inv.collectedAmount || 0));
                      return (
                        <tr key={inv.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                          <td className="py-2.5 px-3 font-mono-tabular font-bold">{inv.invoiceNumber}</td>
                          <td className="py-2.5 px-3 tabular-nums text-slate-500">{formatDateEn(inv.createdAt)}</td>
                          <td className="py-2.5 px-3 font-semibold text-teal-700 dark:text-teal-400">
                            {resolveRepNameForInvoice(inv)}
                          </td>
                          <td className="py-2.5 px-3 font-semibold">{inv.customerName || 'عميل نقدي عابر'}</td>
                          <td className="py-2.5 px-3">{getInvoiceCategoryLabel(resolveInvoiceCategory(inv))}</td>
                          <td className="py-2.5 px-3 tabular-nums">{formatMoney(inv.netTotal)}</td>
                          <td className="py-2.5 px-3 tabular-nums font-bold text-rose-600">{formatMoney(rem)}</td>
                          <td className="py-2.5 px-3 text-left no-print whitespace-nowrap">
                            {canCollect && (
                              <button
                                type="button"
                                onClick={() => {
                                  setCollectingInvoice(inv);
                                  setCollectChannel('cash');
                                  setCollectAmount(rem.toFixed(currentTenant.settings.decimals));
                                  setCollectDate(toLocalDateStr(new Date()));
                                  setCollectNotes('');
                                }}
                                className="px-2.5 py-1 rounded-lg bg-emerald-700 text-white font-semibold hover:bg-emerald-800 inline-flex items-center gap-1"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>تحصيل وإصدار سند قبض</span>
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Receipt Vouchers Movement */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="font-bold text-sm">سجل سندات القبض وحركة تحصيل المناديب ({filteredReceipts.length})</span>
              <button
                type="button"
                onClick={() =>
                  exportCsv(
                    `sales-reps-collections-${currentTenant.slug}.csv`,
                    ['رقم السند', 'التاريخ', 'المندوب', 'العميل / الجهة', 'المرجع', 'القناة', 'المبلغ', 'الملاحظات'],
                    filteredReceipts.map((v) => [
                      v.voucherNumber,
                      formatDateTimeEn(v.createdAt),
                      v.salesRepName || repById.get(resolveRepIdForVoucher(v))?.name || 'بدون مندوب',
                      v.partyName || '',
                      v.referenceNo || '',
                      v.channel === 'cash' ? 'نقدي' : 'بنكي',
                      v.amount,
                      v.notes,
                    ])
                  )
                }
                className="px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 inline-flex items-center gap-1.5 no-print"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تصدير CSV</span>
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">رقم السند</th>
                    <th className="py-2.5 px-3">التاريخ</th>
                    <th className="py-2.5 px-3">المندوب</th>
                    <th className="py-2.5 px-3">العميل / الدافع</th>
                    <th className="py-2.5 px-3">القناة / الإيداع</th>
                    <th className="py-2.5 px-3">المرجع / البيان</th>
                    <th className="py-2.5 px-3">المبلغ</th>
                    <th className="py-2.5 px-3 text-left no-print">معاينة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredReceipts.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-400">
                        لا توجد سندات قبض مطابقة.
                      </td>
                    </tr>
                  ) : (
                    filteredReceipts.map((v) => {
                      const rId = resolveRepIdForVoucher(v);
                      const rName = v.salesRepName || repById.get(rId)?.name || 'بدون مندوب';
                      return (
                        <tr key={v.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                          <td className="py-2.5 px-3 font-mono-tabular font-bold">{v.voucherNumber}</td>
                          <td className="py-2.5 px-3 tabular-nums text-slate-500">{formatDateTimeEn(v.createdAt)}</td>
                          <td className="py-2.5 px-3 font-semibold text-teal-700 dark:text-teal-400">{rName}</td>
                          <td className="py-2.5 px-3 font-semibold">{v.partyName || '—'}</td>
                          <td className="py-2.5 px-3">{v.toAccount}</td>
                          <td className="py-2.5 px-3 text-slate-500">
                            {v.referenceNo ? `${v.referenceNo} · ` : ''}
                            {v.notes || v.category}
                          </td>
                          <td className="py-2.5 px-3 tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                            {formatMoney(v.amount)}
                          </td>
                          <td className="py-2.5 px-3 text-left no-print">
                            <button
                              type="button"
                              onClick={() => setPreviewVoucher(v)}
                              className="text-teal-700 dark:text-teal-400 font-semibold hover:underline inline-flex items-center gap-1"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>سند</span>
                            </button>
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

      {/* =====================================================================
          SUB-VIEW 5: ANALYTICAL REP × CUSTOMER REPORT (التقارير التحليلية للمناديب)
         ===================================================================== */}
      {viewTab === 'sales_reps_reports' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-bold text-sm">التقرير التحليلي لتقاطع المناديب مع العملاء والفواتير ({filteredMatrixRows.length})</span>
              <p className="text-[11px] text-slate-500 mt-0.5">
                كشف تفصيلي لحركة كل مندوب مع كل عميل وحساب أرصدتهم ونسب التحصيل
              </p>
            </div>
            <div className="flex items-center gap-3 no-print">
              <label className="inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={onlyOutstandingMatrix}
                  onChange={(e) => setOnlyOutstandingMatrix(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>ذمم متبقية فقط</span>
              </label>
              <button
                type="button"
                onClick={() =>
                  exportCsv(
                    `sales-reps-customer-report-${currentTenant.slug}.csv`,
                    ['المندوب', 'العميل', 'رقم الحساب', 'الهاتف', 'الفواتير', 'نقدي', 'آجل', 'تحت التحصيل', 'المرتجعات', 'صافي المبيعات', 'التحصيلات', 'الرصيد المتبقي'],
                    filteredMatrixRows.map((m) => [
                      m.salesRepName,
                      m.customerName,
                      m.customerAccountNumber || '',
                      m.customerPhone,
                      m.invoiceCount,
                      m.cashSales,
                      m.creditSales,
                      m.underCollectionSales,
                      m.returnsTotal,
                      m.netSales,
                      m.receiptsCollected,
                      m.outstandingBalance,
                    ])
                  )
                }
                className="px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 inline-flex items-center gap-1.5"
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
                  <th className="py-2.5 px-3">المندوب</th>
                  <th className="py-2.5 px-3">العميل / رقم الحساب</th>
                  <th className="py-2.5 px-3">الفواتير</th>
                  <th className="py-2.5 px-3">نقدي</th>
                  <th className="py-2.5 px-3">آجل</th>
                  <th className="py-2.5 px-3">تحت التحصيل</th>
                  <th className="py-2.5 px-3">صافي المبيعات</th>
                  <th className="py-2.5 px-3">التحصيل (قبض)</th>
                  <th className="py-2.5 px-3">المتبقي بالذمة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredMatrixRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-8 text-center text-slate-400">
                      لا توجد حركات مطابقة.
                    </td>
                  </tr>
                ) : (
                  filteredMatrixRows.map((m) => (
                    <tr key={`${m.salesRepId}_${m.customerId}`} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-2.5 px-3 font-bold text-teal-700 dark:text-teal-400">{m.salesRepName}</td>
                      <td className="py-2.5 px-3">
                        <div className="font-bold">{m.customerName}</div>
                        {(m.customerAccountNumber || m.customerPhone) && (
                          <div className="text-[11px] font-mono-tabular text-slate-400">
                            {m.customerAccountNumber ? `حساب: ${m.customerAccountNumber}` : ''}
                            {m.customerAccountNumber && m.customerPhone ? ' · ' : ''}
                            {m.customerPhone}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 tabular-nums font-semibold">{m.invoiceCount}</td>
                      <td className="py-2.5 px-3 tabular-nums">{formatMoney(m.cashSales)}</td>
                      <td className="py-2.5 px-3 tabular-nums text-amber-700 dark:text-amber-400">{formatMoney(m.creditSales)}</td>
                      <td className="py-2.5 px-3 tabular-nums text-sky-700 dark:text-sky-400">{formatMoney(m.underCollectionSales)}</td>
                      <td className="py-2.5 px-3 tabular-nums font-bold">{formatMoney(m.netSales)}</td>
                      <td className="py-2.5 px-3 tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                        {formatMoney(m.receiptsCollected)}
                      </td>
                      <td
                        className={`py-2.5 px-3 tabular-nums font-bold ${
                          m.outstandingBalance > 0.001
                            ? 'text-rose-600'
                            : m.outstandingBalance < -0.001
                            ? 'text-sky-700'
                            : 'text-slate-400'
                        }`}
                      >
                        {formatMoney(m.outstandingBalance)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODALS (Add/Edit Rep, Preview Invoice, Preview Voucher, Collect)
         ===================================================================== */}
      {showRepModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 no-print">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm">
                {editingRepId ? 'تعديل بيانات المندوب' : 'تعريف مندوب مبيعات جديد'}
              </h3>
              <button type="button" onClick={() => setShowRepModal(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveRep} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">رمز المندوب *</label>
                  <input
                    type="text"
                    required
                    value={repCode}
                    onChange={(e) => setRepCode(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">
                    اسم شريحة العمولة للمندوب
                  </label>
                  <select
                    value={repSchemeId}
                    onChange={(e) => setRepSchemeId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
                  >
                    <option value="">بدون شريحة (نسبة اختيارية ثابتة على المبيعات)</option>
                    {salesRepCommissionSchemes.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.tiers.length} نطاقات){!s.active ? ' [موقوفة]' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {!repSchemeId ? (
                <div>
                  <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">
                    نسبة العمولة الثابتة الاختيارية (%) — الصفر يعني بدون عمولة
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    placeholder="0"
                    value={repCommission}
                    onChange={(e) => setRepCommission(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
                  />
                </div>
              ) : (() => {
                const chosenScheme = salesRepCommissionSchemes.find((s) => s.id === repSchemeId);
                if (!chosenScheme) return null;
                return (
                  <div className="p-3 rounded-lg bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-bold text-indigo-800 dark:text-indigo-300">
                      <span>معاينة نطاقات «{chosenScheme.name}»</span>
                      <button
                        type="button"
                        onClick={() => {
                          setShowRepModal(false);
                          navigateTo('sales_reps', 'sales_reps_commissions');
                        }}
                        className="underline hover:text-indigo-600"
                      >
                        تعديل الشرائح
                      </button>
                    </div>
                    <div className="text-[11px] text-sky-700 dark:text-sky-300 font-semibold">
                      أساس التحصيل: {formatSchemeCollectionSummary(chosenScheme)}
                    </div>
                    <div className="text-[11px] text-amber-700 dark:text-amber-300 font-semibold">
                      {formatCashInvoicePolicySummary(chosenScheme)}
                    </div>
                    <div className="space-y-1 text-[11px] text-slate-700 dark:text-slate-300">
                      {sortCommissionTiers(chosenScheme.tiers).map((t, i) => (
                        <div key={t.id} className="flex justify-between gap-2 tabular-nums">
                          <span>
                            {t.label || `شريحة ${i + 1}`}: {formatMoney(t.salesFrom)} ←{' '}
                            {t.salesTo === null ? 'فأكثر' : formatMoney(t.salesTo)}
                          </span>
                          <span className="font-bold text-indigo-700 dark:text-indigo-300">
                            {formatTierFormula(t, formatMoney)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              <div className="p-3 rounded-lg bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800 space-y-1.5">
                <label className="block font-bold text-teal-900 dark:text-teal-200">
                  نسبة عمولة تحصيل الأقساط (%)
                </label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  placeholder="0"
                  value={repInstCollectionRate}
                  onChange={(e) => setRepInstCollectionRate(e.target.value)}
                  className="w-full rounded-lg border border-teal-300 dark:border-teal-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums font-bold"
                />
                <p className="text-[11px] text-teal-800/80 dark:text-teal-300/80 leading-relaxed">
                  يُحسب للمندوب تلقائياً: العمولة الثابتة المحددة داخل بطاقة كل منتج يُباع بالتقسيط + هذه النسبة من كل قسط يتم تحصيله خلال الشهر.
                </p>
              </div>
              <div>
                <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">اسم المندوب (بالعربية) *</label>
                <input
                  type="text"
                  required
                  value={repName}
                  onChange={(e) => setRepName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">اسم المندوب (بالإنجليزية)</label>
                <input
                  type="text"
                  dir="ltr"
                  value={repNameEn}
                  onChange={(e) => setRepNameEn(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-left"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">رقم الهاتف</label>
                  <input
                    type="text"
                    value={repPhone}
                    onChange={(e) => setRepPhone(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">الفرع التابع له</label>
                  <select
                    value={repBranchId}
                    onChange={(e) => setRepBranchId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  >
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-1.5">
                <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  النطاق الجغرافي الأساسي للمندوب (اختياري)
                </div>
                <CascadingGeoPicker
                  zones={storeDeliveryZones}
                  hierarchy={currentTenant.settings.deliveryHierarchy}
                  branchId={repBranchId}
                  mode="select"
                  compact
                  value={repGeo}
                  onChange={setRepGeo}
                />
              </div>
              <label className="inline-flex items-center gap-2 font-semibold cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={repActive}
                  onChange={(e) => setRepActive(e.target.checked)}
                />
                <span>مندوب نشط ومتاح في الفواتير والعملاء</span>
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowRepModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800"
                >
                  حفظ بطاقة المندوب
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Commission Scheme Builder Modal */}
      {showSchemeModal && (() => {
        const selectedItemSet = new Set(schemeCollectionItems);
        const isAllChecked = ALL_COLLECTION_ITEMS.every((k) => selectedItemSet.has(k));
        const isAllVouchersChecked = ALL_RECEIPT_VOUCHER_ITEMS.every((k) => selectedItemSet.has(k));
        return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 sm:p-4 no-print">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-4xl max-h-[92dvh] flex flex-col overflow-hidden shadow-xl">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-sm">
                  {editingSchemeId ? 'تعديل شريحة عمولة المناديب' : 'إنشاء شريحة عمولة جديدة للمناديب'}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  نسبة المبيعات ونسبة التحصيل والمبلغ الثابت اختيارية بالكامل — القيمة الفارغة أو الصفر تعني عدم احتساب البند
                </p>
              </div>
              <button type="button" onClick={() => setShowSchemeModal(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveScheme} className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">
                    اسم شريحة العمولة (عربي) *
                  </label>
                  <input
                    type="text"
                    required
                    value={schemeName}
                    onChange={(e) => setSchemeName(e.target.value)}
                    placeholder="مثال: شريحة المبيعات والتحصيل الشهرية"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">
                    الاسم الإنجليزي (اختياري)
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={schemeNameEn}
                    onChange={(e) => setSchemeNameEn(e.target.value)}
                    placeholder="Monthly Sales & Collection Commission Tiers"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-left"
                  />
                </div>
              </div>

              <div>
                <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">وصف / ملاحظات الخطة (اختياري)</label>
                <input
                  type="text"
                  value={schemeDesc}
                  onChange={(e) => setSchemeDesc(e.target.value)}
                  placeholder="شرح مختصر لسياسة الاحتساب والمكافأة..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>

              {/* Explicit Cash Invoice Commission Policy Toggles */}
              <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-950/25 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-amber-950 dark:text-amber-200">
                      خيارات احتساب عمولة الفواتير النقدية
                    </div>
                    <div className="text-[11px] text-amber-800/80 dark:text-amber-300/80">
                      يمكنك تفعيل أحد الخيارين أو كليهما أو إيقافهما بشكل مستقل عن بعضهما البعض
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-900/60 text-amber-900 dark:text-amber-200 text-[11px] font-semibold">
                    {formatCashInvoicePolicySummary({
                      includeCashInSalesCommission: schemeIncludeCashInSales,
                      collectionBasis: deriveCollectionBasis(schemeCollectionItems),
                      collectionItems: schemeCollectionItems,
                    })}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="flex items-start gap-2.5 p-2.5 rounded-lg border border-teal-200 dark:border-teal-800 bg-white dark:bg-slate-900 cursor-pointer">
                    <input
                      type="checkbox"
                      data-testid="scheme-include-cash-sales-checkbox"
                      checked={schemeIncludeCashInSales}
                      onChange={(e) => setSchemeIncludeCashInSales(e.target.checked)}
                      className="mt-0.5"
                    />
                    <div>
                      <div className="font-bold text-slate-900 dark:text-slate-100">
                        احتساب عمولة البيع للفواتير النقدية
                      </div>
                      <div className="text-[11px] text-slate-500">
                        إدخال صافي الفواتير النقدية ضمن وعاء حساب نسبة عمولة المبيعات
                      </div>
                    </div>
                  </label>
                  <label className="flex items-start gap-2.5 p-2.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900 cursor-pointer">
                    <input
                      type="checkbox"
                      data-testid="scheme-include-cash-collection-checkbox"
                      checked={selectedItemSet.has('cash_invoices')}
                      onChange={(e) => toggleCollectionItem('cash_invoices', e.target.checked)}
                      className="mt-0.5"
                    />
                    <div>
                      <div className="font-bold text-slate-900 dark:text-slate-100">
                        احتساب عمولة التحصيل للفواتير النقدية
                      </div>
                      <div className="text-[11px] text-slate-500">
                        إدخال صافي الفواتير النقدية ضمن وعاء حساب نسبة عمولة التحصيل الشهري
                      </div>
                    </div>
                  </label>
                </div>
              </div>

              {/* Separate Collection Basis Checkboxes */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-800 dark:text-slate-200">
                      بنود أساس احتساب التحصيل خلال الشهر (مربعات اختيار منفصلة)
                    </div>
                    <div className="text-[11px] text-slate-500">
                      حدد مصادر التحصيل الداخلة في وعاء عمولة التحصيل الشهري دون تكرار تلقائياً
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 text-[11px] font-semibold">
                    {formatSchemeCollectionSummary({
                      collectionBasis: deriveCollectionBasis(schemeCollectionItems),
                      collectionItems: schemeCollectionItems,
                    })}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="flex items-start gap-2.5 p-2.5 rounded-lg border border-teal-200 dark:border-teal-800 bg-teal-50/60 dark:bg-teal-950/30 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isAllChecked}
                      onChange={(e) => toggleAllCollectionItems(e.target.checked)}
                      className="mt-0.5"
                    />
                    <div>
                      <div className="font-bold text-teal-900 dark:text-teal-200">
                        إجمالي التحصيل خلال الشهر (جميع البنود)
                      </div>
                      <div className="text-[11px] text-teal-700/80 dark:text-teal-400">
                        يشمل الفواتير النقدية المباشرة + إجمالي المحصل من كافة سندات القبض
                      </div>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 p-2.5 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50/60 dark:bg-indigo-950/30 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isAllVouchersChecked}
                      onChange={(e) => toggleReceiptVouchersGroup(e.target.checked)}
                      className="mt-0.5"
                    />
                    <div>
                      <div className="font-bold text-indigo-900 dark:text-indigo-200">
                        إجمالي المحصل من سندات القبض
                      </div>
                      <div className="text-[11px] text-indigo-700/80 dark:text-indigo-400">
                        تحديد كافة سندات القبض (متحصلات الآجل + تحت التحصيل + سندات القبض الأخرى)
                      </div>
                    </div>
                  </label>

                  {ALL_RECEIPT_VOUCHER_ITEMS.map((itemKey) => {
                    const meta = COLLECTION_ITEM_META[itemKey];
                    const checked = selectedItemSet.has(itemKey);
                    return (
                      <label
                        key={itemKey}
                        className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-colors ${
                          checked
                            ? 'border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900'
                            : 'border-slate-200 dark:border-slate-800 bg-white/60 dark:bg-slate-900/40'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => toggleCollectionItem(itemKey, e.target.checked)}
                          className="mt-0.5"
                        />
                        <div>
                          <div className="font-bold text-slate-800 dark:text-slate-200">{meta.label}</div>
                          <div className="text-[11px] text-slate-500">{meta.description}</div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <span className="font-bold">نطاقات شرائح المبيعات والنسب الاختيارية والمبلغ الثابت</span>
                  <button
                    type="button"
                    onClick={handleAddTierRow}
                    className="px-3 py-1.5 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>إضافة نطاق شريحة</span>
                  </button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-right">
                    <thead className="bg-slate-50/70 dark:bg-slate-950/30 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="py-2 px-3">اسم النطاق</th>
                        <th className="py-2 px-3">من مبيعات</th>
                        <th className="py-2 px-3">إلى مبيعات</th>
                        <th className="py-2 px-3">فأكثر</th>
                        <th className="py-2 px-3">نسبة المبيعات % (اختياري)</th>
                        <th className="py-2 px-3">نسبة التحصيل % (اختياري)</th>
                        <th className="py-2 px-3">مبلغ ثابت ({currentTenant.settings.currency}) (اختياري)</th>
                        <th className="py-2 px-3">حذف</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {tierDrafts.map((tier, idx) => {
                        const updateRow = (patch: Partial<TierDraft>) =>
                          setTierDrafts((prev) => prev.map((r) => (r.id === tier.id ? { ...r, ...patch } : r)));
                        return (
                          <tr key={tier.id}>
                            <td className="py-2 px-2 min-w-[130px]">
                              <input
                                type="text"
                                value={tier.label}
                                onChange={(e) => updateRow({ label: e.target.value })}
                                placeholder={`الشريحة ${idx + 1}`}
                                className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5"
                              />
                            </td>
                            <td className="py-2 px-2 min-w-[95px]">
                              <input
                                type="number"
                                step="any"
                                min="0"
                                required
                                value={tier.salesFromStr}
                                onChange={(e) => updateRow({ salesFromStr: e.target.value })}
                                className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 tabular-nums font-semibold"
                              />
                            </td>
                            <td className="py-2 px-2 min-w-[95px]">
                              <input
                                type="number"
                                step="any"
                                min={parseFloat(tier.salesFromStr) || 0}
                                disabled={tier.openEnded}
                                value={tier.openEnded ? '' : tier.salesToStr}
                                placeholder={tier.openEnded ? 'مفتوح' : ''}
                                onChange={(e) => updateRow({ salesToStr: e.target.value })}
                                className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 tabular-nums font-semibold disabled:opacity-45"
                              />
                            </td>
                            <td className="py-2 px-2 text-center">
                              <input
                                type="checkbox"
                                checked={tier.openEnded}
                                onChange={(e) => {
                                  const fromNum = parseFloat(tier.salesFromStr) || 0;
                                  updateRow({
                                    openEnded: e.target.checked,
                                    salesToStr: e.target.checked
                                      ? ''
                                      : tier.salesToStr || String(Number((fromNum + 1000).toFixed(3))),
                                  });
                                }}
                                title="بلا حد أعلى (فأكثر)"
                              />
                            </td>
                            <td className="py-2 px-2 min-w-[100px]">
                              <input
                                type="number"
                                step="any"
                                min="0"
                                placeholder="0 (لا يحتسب)"
                                value={tier.salesRateStr}
                                onChange={(e) => updateRow({ salesRateStr: e.target.value })}
                                className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 tabular-nums font-bold text-teal-700 dark:text-teal-300 placeholder:font-normal placeholder:text-slate-400"
                              />
                            </td>
                            <td className="py-2 px-2 min-w-[100px]">
                              <input
                                type="number"
                                step="any"
                                min="0"
                                placeholder="0 (لا يحتسب)"
                                value={tier.collectionRateStr}
                                onChange={(e) => updateRow({ collectionRateStr: e.target.value })}
                                className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 tabular-nums font-bold text-emerald-700 dark:text-emerald-300 placeholder:font-normal placeholder:text-slate-400"
                              />
                            </td>
                            <td className="py-2 px-2 min-w-[105px]">
                              <input
                                type="number"
                                step="any"
                                min="0"
                                placeholder="0 (لا يحتسب)"
                                value={tier.fixedAmountStr}
                                onChange={(e) => updateRow({ fixedAmountStr: e.target.value })}
                                className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 tabular-nums font-bold text-indigo-700 dark:text-indigo-300 placeholder:font-normal placeholder:text-slate-400"
                              />
                            </td>
                            <td className="py-2 px-2 text-center">
                              <button
                                type="button"
                                disabled={tierDrafts.length <= 1}
                                onClick={() => setTierDrafts((prev) => prev.filter((r) => r.id !== tier.id))}
                                className="text-slate-400 hover:text-rose-600 disabled:opacity-30 p-1"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={schemeActive}
                  onChange={(e) => setSchemeActive(e.target.checked)}
                />
                <span>شريحة عمولة نشطة ومتاحة للاختيار في تعريف بطاقات المناديب</span>
              </label>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowSchemeModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-lg bg-teal-700 text-white font-bold hover:bg-teal-800"
                >
                  حفظ شريحة العمولة
                </button>
              </div>
            </form>
          </div>
        </div>
        );
      })()}

      {/* Commission Payout Modal (سند صرف عمولة المندوب) */}
      {payingRepStat && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 no-print">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md overflow-hidden shadow-xl">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-sm">اعتماد وصرف عمولة المندوب</h3>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  {payingRepStat.name} ({payingRepStat.code}) · شهر {commissionMonth}
                </div>
              </div>
              <button type="button" onClick={() => setPayingRepStat(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const cashAcc = snapshot.accountList.find((a) => a.systemKey === 'cash_main');
                const bankAcc = snapshot.accountList.find((a) => a.systemKey === 'bank_main');
                const expAcc = snapshot.accountList.find((a) => a.systemKey === 'sales_rep_commissions');
                const payableAcc = snapshot.accountList.find(
                  (a) => a.systemKey === 'sales_rep_commissions_payable'
                );
                const sourceAcc = payoutChannel === 'bank' ? bankAcc : cashAcc;
                const repObj = repById.get(payingRepStat.salesRepId);
                const targetBranchId =
                  repObj?.branchId ||
                  (effectiveBranchFilter !== 'all' ? effectiveBranchFilter : currentBranch.id);
                const refNo = `COMM-${commissionMonth}-${payingRepStat.code}`;
                const voucherCreatedAt = payoutDate ? `${payoutDate}T12:00:00` : undefined;

                let lastCreated: AccountingVoucher | null = null;

                if (payingRepStat.remainingAccruedLiability > 0) {
                  lastCreated = addAccountingVoucher({
                    branchId: targetBranchId,
                    voucherNumber: `PV-COMM-${Date.now().toString().slice(-6)}`,
                    type: 'payment',
                    channel: payoutChannel,
                    fromAccountId: sourceAcc?.id,
                    toAccountId: payableAcc?.id,
                    fromAccount:
                      sourceAcc?.name ||
                      (payoutChannel === 'bank' ? 'الحساب البنكي (120201)' : 'الصندوق النقدي الرئيسي (120101)'),
                    toAccount: payableAcc?.name || 'عمولات المناديب المستحقة للدفع',
                    category: 'عمولات المناديب',
                    partyType: 'employee',
                    partyId: payingRepStat.salesRepId,
                    partyName: payingRepStat.name,
                    salesRepId: payingRepStat.salesRepId,
                    salesRepName: payingRepStat.name,
                    amount: payingRepStat.remainingAccruedLiability,
                    referenceNo: refNo,
                    notes:
                      payingRepStat.unaccruedPortion > 0
                        ? `${payoutNotes} (تسوية الرصيد المستحق المسبق)`
                        : payoutNotes,
                    createdAt: voucherCreatedAt,
                  });
                }

                if (payingRepStat.unaccruedPortion > 0) {
                  lastCreated = addAccountingVoucher({
                    branchId: targetBranchId,
                    voucherNumber: `PV-COMM-${(Date.now() + 1).toString().slice(-6)}`,
                    type: 'payment',
                    channel: payoutChannel,
                    fromAccountId: sourceAcc?.id,
                    toAccountId: expAcc?.id,
                    fromAccount:
                      sourceAcc?.name ||
                      (payoutChannel === 'bank' ? 'الحساب البنكي (120201)' : 'الصندوق النقدي الرئيسي (120101)'),
                    toAccount: expAcc?.name || 'عمولات مناديب المبيعات والتحصيل',
                    category: 'عمولات المناديب',
                    partyType: 'employee',
                    partyId: payingRepStat.salesRepId,
                    partyName: payingRepStat.name,
                    salesRepId: payingRepStat.salesRepId,
                    salesRepName: payingRepStat.name,
                    amount: payingRepStat.unaccruedPortion,
                    referenceNo: refNo,
                    notes:
                      payingRepStat.remainingAccruedLiability > 0
                        ? `${payoutNotes} (الجزء الإضافي غير المثبت مسبقاً)`
                        : payoutNotes,
                    createdAt: voucherCreatedAt,
                  });
                }

                if (lastCreated) {
                  setPayingRepStat(null);
                  setPreviewVoucher(lastCreated);
                }
              }}
              className="p-5 space-y-3 text-xs"
            >
              <div className="p-3 rounded-lg bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800 flex justify-between items-center">
                <span className="font-semibold text-indigo-800 dark:text-indigo-300">المبلغ المعتمد للصرف:</span>
                <strong className="text-base tabular-nums text-indigo-900 dark:text-indigo-200">
                  {formatMoney(payingRepStat.amount)}
                </strong>
              </div>
              <div className="text-[11px] text-slate-500 space-y-1">
                {payingRepStat.remainingAccruedLiability > 0 && payingRepStat.unaccruedPortion > 0 ? (
                  <>
                    <div>
                      • تسوية {formatMoney(payingRepStat.remainingAccruedLiability)} من «عمولات المناديب المستحقة للدفع (220202)».
                    </div>
                    <div>
                      • تحميل {formatMoney(payingRepStat.unaccruedPortion)} مباشرة على مصروف «عمولات مناديب المبيعات والتحصيل (510105)».
                    </div>
                  </>
                ) : payingRepStat.remainingAccruedLiability > 0 ? (
                  'سيتم خصم المبلغ من حساب «عمولات المناديب المستحقة للدفع (220202)» تسويةً لقيد الاستحقاق السابق.'
                ) : (
                  'سيتم قيد المبلغ مباشرة على حساب مصروف «عمولات مناديب المبيعات والتحصيل (510105)».'
                )}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1 font-semibold text-slate-500">حساب الصرف</label>
                  <select
                    value={payoutChannel}
                    onChange={(e) => setPayoutChannel(e.target.value as 'cash' | 'bank')}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
                  >
                    <option value="cash">الصندوق النقدي (120101)</option>
                    <option value="bank">الحساب البنكي (120201)</option>
                  </select>
                </div>
                <div>
                  <label className="block mb-1 font-semibold text-slate-500">تاريخ سند الصرف</label>
                  <input
                    type="date"
                    required
                    value={payoutDate}
                    onChange={(e) => setPayoutDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
                  />
                </div>
              </div>
              <div>
                <label className="block mb-1 font-semibold text-slate-500">بيان سند الصرف</label>
                <input
                  type="text"
                  value={payoutNotes}
                  onChange={(e) => setPayoutNotes(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPayingRepStat(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-teal-700 text-white font-bold hover:bg-teal-800"
                >
                  اعتماد وإصدار سند الصرف
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {previewInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 sm:p-4 print-modal-backdrop">
          <div
            className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full flex flex-col max-h-[92dvh] overflow-hidden print-modal-card ${
              previewPaperMode === 'thermal' ? 'max-w-md' : 'max-w-4xl'
            }`}
          >
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 no-print">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-bold text-sm">معاينة الفاتورة {previewInvoice.invoiceNumber}</h3>
                {isMandatoryA4Category(resolveInvoiceCategory(previewInvoice)) && (
                  <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    · الافتراضي: A4
                  </span>
                )}
                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden text-[11px]">
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewFormat('thermal');
                      setPreviewPaperMode('thermal');
                    }}
                    className={`px-2.5 py-1 font-bold ${
                      previewPaperMode === 'thermal' ? 'bg-teal-700 text-white' : 'bg-white dark:bg-slate-950'
                    }`}
                  >
                    حراري
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewFormat('a4');
                      setPreviewPaperMode('a4');
                    }}
                    className={`px-2.5 py-1 font-bold ${
                      previewPaperMode === 'a4' ? 'bg-teal-700 text-white' : 'bg-white dark:bg-slate-950'
                    }`}
                  >
                    A4
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewFormat('a4');
                      setPreviewPaperMode('letter');
                    }}
                    className={`px-2.5 py-1 font-bold ${
                      previewPaperMode === 'letter' ? 'bg-teal-700 text-white' : 'bg-white dark:bg-slate-950'
                    }`}
                  >
                    Letter
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewFormat('a4');
                      setPreviewPaperMode('dot_matrix');
                    }}
                    className={`px-2.5 py-1 font-bold ${
                      previewPaperMode === 'dot_matrix' ? 'bg-teal-700 text-white' : 'bg-white dark:bg-slate-950'
                    }`}
                  >
                    Dot-Matrix
                  </button>
                </div>
              </div>
              <button type="button" onClick={() => setPreviewInvoice(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 sm:p-5 bg-slate-100 dark:bg-slate-950 overflow-x-auto overflow-y-auto print-scroll-area print:bg-white print:p-0">
              <div ref={repInvoicePrintRef}>
                <InvoicePrintDocument
                  invoice={previewInvoice}
                  tenant={currentTenant}
                  branch={branches.find((b) => b.id === previewInvoice.branchId)}
                  customers={customers}
                  salesReps={salesReps}
                  overrideFormat={previewPaperMode === 'thermal' ? 'thermal' : previewFormat}
                  overridePaperSize={
                    previewPaperMode === 'letter' || previewPaperMode === 'dot_matrix' ? 'letter' : 'a4'
                  }
                  dotMatrix={previewPaperMode === 'dot_matrix'}
                />
              </div>
            </div>
            <div className="p-3 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 no-print">
              <button
                type="button"
                onClick={() =>
                  printDocument(`فاتورة-${previewInvoice.invoiceNumber}`, {
                    target: repInvoicePrintRef.current,
                    pageSize:
                      previewPaperMode === 'thermal'
                        ? undefined
                        : previewPaperMode === 'letter' || previewPaperMode === 'dot_matrix'
                        ? 'letter portrait'
                        : 'A4 portrait',
                    pageMargin: previewPaperMode === 'thermal' ? '0mm' : undefined,
                  })
                }
                className="flex-1 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-teal-800"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>طباعة الفاتورة</span>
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

      {previewVoucher && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-md overflow-hidden shadow-2xl">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between no-print">
              <span className="font-bold text-sm">معاينة وطباعة سند القبض</span>
              <button type="button" onClick={() => setPreviewVoucher(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div ref={repVoucherPrintRef} className="p-5 space-y-3 text-xs bg-white text-slate-900">
              <div className="bg-white text-slate-900 rounded-lg p-3">
                <CompanyDocumentHeader
                  tenant={currentTenant}
                  compact
                  branchLine={branches.find((b) => b.id === previewVoucher.branchId)?.name}
                  subtitle="سند قبض تحصيل عملاء / مناديب"
                />
              </div>
              <div className="space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-500">رقم السند:</span>
                  <strong className="font-mono-tabular">{previewVoucher.voucherNumber}</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">التاريخ:</span>
                  <span className="tabular-nums">{formatDateTimeEn(previewVoucher.createdAt)}</span>
                </div>
                {previewVoucher.salesRepName && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">المندوب:</span>
                    <strong>{previewVoucher.salesRepName}</strong>
                  </div>
                )}
                {previewVoucher.partyName && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">العميل:</span>
                    <strong>{previewVoucher.partyName}</strong>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-slate-500">جهة الإيداع:</span>
                  <span>{previewVoucher.toAccount}</span>
                </div>
              </div>
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 flex items-center justify-between">
                <span className="font-bold text-emerald-800 dark:text-emerald-300">المبلغ المحصّل</span>
                <strong className="text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                  {formatMoney(previewVoucher.amount)}
                </strong>
              </div>
              {previewVoucher.notes && (
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300">
                  {previewVoucher.notes}
                </div>
              )}
              <div className="flex flex-col items-center pt-2 border-t border-dashed border-slate-300 dark:border-slate-700">
                <BarcodeSvg value={previewVoucher.voucherNumber} height={36} width={1.4} displayValue />
              </div>
            </div>
            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2 no-print">
              <button
                type="button"
                onClick={() =>
                  printDocument(`سند-قبض-${previewVoucher.voucherNumber}`, {
                    target: repVoucherPrintRef.current,
                    pageSize: 'A4 portrait',
                    pageMargin: '10mm',
                  })
                }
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

      {collectingInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 no-print">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md overflow-hidden shadow-xl">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-sm">تحصيل فاتورة عبر المندوب</h3>
                <div className="text-[11px] text-slate-500 mt-0.5 font-mono-tabular">
                  {collectingInvoice.invoiceNumber} · المندوب: {resolveRepNameForInvoice(collectingInvoice)}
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
              className="p-5 space-y-3 text-xs"
            >
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-500">العميل:</span>
                  <span className="font-bold">{collectingInvoice.customerName || 'عميل نقدي عابر'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">المتبقي للتحصيل:</span>
                  <span className="font-bold tabular-nums text-rose-600">
                    {formatMoney(Math.max(0, collectingInvoice.netTotal - (collectingInvoice.collectedAmount || 0)))}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1 font-semibold text-slate-500">جهة الإيداع</label>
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
                  <label className="block mb-1 font-semibold text-slate-500">تاريخ السند</label>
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
                <label className="block mb-1 font-semibold text-slate-500">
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
                <label className="block mb-1 font-semibold text-slate-500">بيان التحصيل</label>
                <input
                  type="text"
                  value={collectNotes}
                  onChange={(e) => setCollectNotes(e.target.value)}
                  placeholder="ملاحظات التحصيل..."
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
                  <span>اعتماد التحصيل وسند القبض</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
