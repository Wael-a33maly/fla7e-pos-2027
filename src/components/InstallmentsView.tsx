import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Download,
  FileEdit,
  FilePlus2,
  Layers,
  MapPin,
  Plus,
  Printer,
  Receipt,
  RotateCcw,
  Search,
  Share2,
  Trash2,
  UserCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { exportCsv, usePos } from '../context/PosContext';
import type { Customer, InstallmentPlan, InvoiceItem } from '../types/pos';
import {
  buildInstallmentReports,
  buildInstallmentSchedule,
  getCurrentYearMonth,
  getInstallmentComputedStatus,
  getInstallmentSequenceLabel,
  getInstallmentVoucherNumber,
  getNextUnpaidInstallment,
  getTodayIsoDate,
  roundMoney,
} from '../utils/installmentsEngine';
import { getEffectiveTaxRate } from '../utils/accountingCore';
import { getVariantWarehouseStock, resolveDefaultWarehouseForBranch } from '../utils/warehouseHelpers';
import { formatGeoPath, matchesGeoFilter, resolveEntityGeo } from '../utils/deliveryHelpers';
import { buildWhatsAppShareUrl } from '../utils/shareDocument';
import {
  InstallmentPrintModal,
  InstallmentPrintMode,
} from './installments/InstallmentPrintModal';
import { InstallmentPayModal } from './installments/InstallmentPayModal';
import { InstallmentEditModal } from './installments/InstallmentEditModal';
import {
  BulkInstallmentReceiptsModal,
  BulkReceiptEntry,
} from './installments/BulkInstallmentReceiptsModal';
import { CascadingGeoPicker, CascadingGeoValue } from './ui/CascadingGeoPicker';
import { SearchablePicker } from './ui/SearchablePicker';

type InstallmentsSubPage =
  | 'invoice'
  | 'plans'
  | 'collect'
  | 'create'
  | 'overdue'
  | 'paid'
  | 'due_month'
  | 'rep_summary'
  | 'rep_overdue'
  | 'rep_collections';

const VALID_SUB_PAGES: InstallmentsSubPage[] = [
  'invoice',
  'plans',
  'collect',
  'create',
  'overdue',
  'paid',
  'due_month',
  'rep_summary',
  'rep_overdue',
  'rep_collections',
];

const PAGE_TITLES: Record<InstallmentsSubPage, { title: string; subtitle: string }> = {
  invoice: {
    title: 'فاتورة تقسيط جديدة',
    subtitle: 'إنشاء فاتورة بيع بالتقسيط مستقلة عن شاشة البيع مع البحث الفوري وجدول الأقساط التلقائي والترحيل المحاسبي',
  },
  plans: {
    title: 'خطط وجداول الأقساط',
    subtitle: 'متابعة جميع خطط التقسيط، فتح جدول الأقساط، دفع أي قسط مباشرة كسند قبض، وطباعة الإيصالات المتسلسلة',
  },
  collect: {
    title: 'تحصيل الأقساط (الكل والدفع المجمع)',
    subtitle: 'عرض كل الأقساط لجميع العملاء والمناديب مع الدفع الكلي أو الجزئي بنفس رقم السند والدفع المجمع بإيصالات مستقلة لكل قسط',
  },
  create: {
    title: 'إنشاء خطة تقسيط لفاتورة قائمة',
    subtitle: 'تحويل فاتورة مبيعات آجلة أو غير مسددة بالكامل إلى جدول أقساط مرن (مع معالجة العجز/الزيادة في القسط الأخير)',
  },
  overdue: {
    title: 'تقرير الأقساط المتأخرة وأعمار التأخير',
    subtitle: 'تصنيف الأقساط المتأخرة حسب شرائح التأخير (1–30، 31–60، 61–90، +90 يوم) مع الدفع الفوري والتذكير عبر واتساب',
  },
  paid: {
    title: 'تقرير الأقساط المدفوعة',
    subtitle: 'سجل الأقساط المسددة بالكامل مع تواريخ السداد ومراجع سندات القبض وإمكانية طباعة الإيصال',
  },
  due_month: {
    title: 'تقرير أقساط الشهر المستحقة',
    subtitle: 'الأقساط المستحق تحصيلها خلال الشهر المحدد مع الدفع الفوري كسند قبض لمتابعة السيولة',
  },
  rep_summary: {
    title: 'تقرير المناديب والأقساط',
    subtitle: 'ملخص أداء كل مندوب في خطط التقسيط وإجمالي التمويل والتحصيل والمتأخرات ونسبة السداد',
  },
  rep_overdue: {
    title: 'تقرير الأقساط المتأخرة للمناديب',
    subtitle: 'تفصيل الأقساط المتأخرة موزعة حسب المندوب المسؤول للمتابعة الفورية والدفع المباشر',
  },
  rep_collections: {
    title: 'تقرير التحصيل للمناديب',
    subtitle: 'حركة تحصيلات الأقساط المسجلة حسب المندوب والفترة الزمنية وقناة التحصيل (نقدي / بنكي)',
  },
};

const STATUS_BADGE: Record<
  ReturnType<typeof getInstallmentComputedStatus>['status'],
  { label: string; cls: string }
> = {
  paid: {
    label: 'مدفوع',
    cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
  },
  overdue: {
    label: 'متأخر',
    cls: 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300',
  },
  due_today: {
    label: 'مستحق اليوم',
    cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
  },
  partial: {
    label: 'جزئي',
    cls: 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300',
  },
  upcoming: {
    label: 'قادم',
    cls: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  },
};

export const InstallmentsView: React.FC = () => {
  const {
    currentTenant,
    currentBranch,
    currentUser,
    branches,
    warehouses,
    products,
    units,
    paymentMethods,
    isSuperAdmin,
    activeSubTab,
    navigateTo,
    installmentPlans,
    invoices,
    customers,
    salesReps,
    storeDeliveryZones,
    formatMoney,
    notifyToast,
    can,
    isSalesRep,
    linkedSalesRepId,
    upsertCustomer,
    createInstallmentPlan,
    createStandaloneInstallmentInvoice,
    collectInstallmentPayment,
    collectBulkInstallmentPayments,
    cancelInstallmentPlan,
  } = usePos();

  const page: InstallmentsSubPage =
    activeSubTab && (VALID_SUB_PAGES as string[]).includes(activeSubTab)
      ? (activeSubTab as InstallmentsSubPage)
      : 'plans';

  const decimals = currentTenant.settings.decimals;
  const canCreate = can('installments.manage') || can('installments.create') || can('pos.sell');
  const canCollect = can('installments.manage') || can('installments.collect') || can('accounting.receipt');
  const canBulkCollect =
    can('installments.manage') || can('installments.bulk_collect') || can('installments.collect') || can('accounting.receipt');
  const canCancel =
    !(currentUser.role === 'sales_rep' && !can('installments.cancel')) &&
    (can('installments.manage') || can('installments.cancel'));
  const canDiscount = can('pos.discount');
  const effectiveTaxRate = getEffectiveTaxRate(currentTenant.settings);

  // Shared UI filters
  const [searchQuery, setSearchQuery] = useState('');
  const [geoFilter, setGeoFilter] = useState<CascadingGeoValue>({
    governorate: '',
    district: '',
    village: '',
    deliveryZoneId: '',
  });
  const [planStatusFilter, setPlanStatusFilter] = useState<'all' | 'active' | 'completed' | 'cancelled'>('all');
  const [selectedRepFilter, setSelectedRepFilter] = useState<string>('all');
  const [selectedCustomerFilter, setSelectedCustomerFilter] = useState<string>('all');
  const [selectedMonth, setSelectedMonth] = useState<string>(() => getCurrentYearMonth());
  const [dateFrom, setDateFrom] = useState<string>(() => `${getCurrentYearMonth()}-01`);
  const [dateTo, setDateTo] = useState<string>(() => getTodayIsoDate());
  const [channelFilter, setChannelFilter] = useState<'all' | 'cash' | 'bank'>('all');
  const [agingBucketFilter, setAgingBucketFilter] = useState<'all' | '1-30' | '31-60' | '61-90' | '90+'>('all');

  // Modals: Print Schedule / Receipts & Direct Pay-as-Voucher
  const [printState, setPrintState] = useState<{
    plan: InstallmentPlan;
    mode: InstallmentPrintMode;
    installmentNumber?: number;
  } | null>(null);
  const canEdit =
    !(currentUser.role === 'sales_rep' && !can('installments.edit')) &&
    (can('installments.manage') || can('installments.edit') || can('invoice.edit'));
  const [payModalState, setPayModalState] = useState<{
    plan: InstallmentPlan;
    installmentNumber: number;
  } | null>(null);
  const [editModalPlan, setEditModalPlan] = useState<InstallmentPlan | null>(null);

  // Quick Add Customer Modal (used inside Standalone Installment Invoice page)
  const [showAddCustModal, setShowAddCustModal] = useState(false);
  const [newCustName, setNewCustName] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');
  const [newCustAccNo, setNewCustAccNo] = useState('');
  const [newCustAddress, setNewCustAddress] = useState('');
  const [newCustGeo, setNewCustGeo] = useState<CascadingGeoValue>({
    governorate: '',
    district: '',
    village: '',
    deliveryZoneId: '',
  });

  // Standalone Installment Invoice Form state
  const [invDate, setInvDate] = useState(() => getTodayIsoDate());
  const [invBranchId, setInvBranchId] = useState(currentBranch.id);
  const [invWarehouseId, setInvWarehouseId] = useState(
    () =>
      resolveDefaultWarehouseForBranch(warehouses, currentBranch.id, 'pos')?.id ||
      resolveDefaultWarehouseForBranch(warehouses, currentBranch.id)?.id ||
      ''
  );
  const [invCustomerId, setInvCustomerId] = useState('');
  const [invRepId, setInvRepId] = useState('');
  const [invProductPick, setInvProductPick] = useState('');
  const [invLines, setInvLines] = useState<InvoiceItem[]>([]);
  const [invDiscountMode, setInvDiscountMode] = useState<'amount' | 'percent'>('amount');
  const [invDiscountVal, setInvDiscountVal] = useState('');
  const [invNotes, setInvNotes] = useState('');
  const [invDownPayment, setInvDownPayment] = useState('0');
  const [invDpMethodId, setInvDpMethodId] = useState('');
  const [invFirstDueDate, setInvFirstDueDate] = useState(() => {
    const d = new Date();
    d.setMonth(d.getMonth() + 1);
    return getTodayIsoDate(d);
  });
  const [invCount, setInvCount] = useState('12');
  const [invInstAmount, setInvInstAmount] = useState('');

  // Collect (All-Installments + Bulk + Inline Partial) state
  const [collectChannel, setCollectChannel] = useState<'cash' | 'bank'>('cash');
  const [collectRepId, setCollectRepId] = useState<string>('');
  const [collectDate, setCollectDate] = useState<string>(() => getTodayIsoDate());
  const [collectNotes, setCollectNotes] = useState<string>('');
  const [collectStatusFilter, setCollectStatusFilter] = useState<
    'unpaid_all' | 'all' | 'overdue' | 'due_month' | 'partial' | 'due_today' | 'paid'
  >('unpaid_all');
  const [collectBranchFilter, setCollectBranchFilter] = useState<string>('all');
  const [collectDueFrom, setCollectDueFrom] = useState<string>('');
  const [collectDueTo, setCollectDueTo] = useState<string>('');
  const [collectSelectedKeys, setCollectSelectedKeys] = useState<Record<string, boolean>>({});
  const [collectPayAmounts, setCollectPayAmounts] = useState<Record<string, string>>({});
  const [bulkReceipts, setBulkReceipts] = useState<BulkReceiptEntry[] | null>(null);

  // Create Plan Form state (convert existing unpaid/partial invoice)
  const [createInvoiceId, setCreateInvoiceId] = useState<string>('');
  const [createDownPayment, setCreateDownPayment] = useState<string>('0');
  const [createDpChannel, setCreateDpChannel] = useState<'cash' | 'bank'>('cash');
  const [createFirstDueDate, setCreateFirstDueDate] = useState<string>(() => {
    const d = new Date();
    d.setMonth(d.getMonth() + 1);
    return getTodayIsoDate(d);
  });
  const [createCount, setCreateCount] = useState<string>('12');
  const [createInstAmount, setCreateInstAmount] = useState<string>('');
  const [createRepId, setCreateRepId] = useState<string>('');
  const [createNotes, setCreateNotes] = useState<string>('');

  const nonCreditActiveMethods = useMemo(
    () => paymentMethods.filter((pm) => pm.active && pm.type !== 'credit'),
    [paymentMethods]
  );

  const branchWarehouses = useMemo(
    () => warehouses.filter((w) => w.branchId === invBranchId && w.active !== false),
    [invBranchId, warehouses]
  );

  const scopedPlans = useMemo(() => {
    return installmentPlans.filter((p) => {
      if (p.tenantId !== currentTenant.id) return false;
      if (!isSuperAdmin && p.branchId !== currentBranch.id) return false;
      if (isSalesRep) {
        if (!linkedSalesRepId) return false;
        const cust = customers.find((c) => c.id === p.customerId);
        const repId = p.salesRepId || cust?.salesRepId;
        if (repId !== linkedSalesRepId) return false;
      }
      return true;
    });
  }, [currentBranch.id, currentTenant.id, customers, installmentPlans, isSalesRep, isSuperAdmin, linkedSalesRepId]);

  const resolvePlanGeo = (plan: InstallmentPlan) => {
    const cust = customers.find((c) => c.id === plan.customerId);
    return resolveEntityGeo(
      {
        deliveryZoneId: plan.customerDeliveryZoneId || cust?.deliveryZoneId,
        governorate: plan.customerGovernorate || cust?.governorate,
        district: plan.customerDistrict || cust?.district,
        village: plan.customerVillage || cust?.village,
        address: plan.customerAddress || cust?.address,
      },
      storeDeliveryZones
    );
  };

  const hasGeoFilter = Boolean(
    geoFilter.governorate || geoFilter.district || geoFilter.village || geoFilter.deliveryZoneId
  );

  const geoScopedPlans = useMemo(() => {
    if (!hasGeoFilter) return scopedPlans;
    return scopedPlans.filter((p) => {
      const cust = customers.find((c) => c.id === p.customerId);
      return matchesGeoFilter(
        {
          deliveryZoneId: p.customerDeliveryZoneId || cust?.deliveryZoneId,
          governorate: p.customerGovernorate || cust?.governorate,
          district: p.customerDistrict || cust?.district,
          village: p.customerVillage || cust?.village,
          address: p.customerAddress || cust?.address,
        },
        geoFilter,
        storeDeliveryZones
      );
    });
  }, [customers, geoFilter, hasGeoFilter, scopedPlans, storeDeliveryZones]);

  const reports = useMemo(
    () =>
      buildInstallmentReports(geoScopedPlans, {
        month: selectedMonth,
        dateFrom,
        dateTo,
        decimals,
        salesReps,
      }),
    [dateFrom, dateTo, decimals, geoScopedPlans, salesReps, selectedMonth]
  );

  // Overdue aging buckets
  const agingStats = useMemo(() => {
    const buckets = {
      '1-30': { count: 0, amount: 0 },
      '31-60': { count: 0, amount: 0 },
      '61-90': { count: 0, amount: 0 },
      '90+': { count: 0, amount: 0 },
    };
    for (const r of reports.overdueItems) {
      if (r.daysOverdue <= 30) {
        buckets['1-30'].count += 1;
        buckets['1-30'].amount += r.remaining;
      } else if (r.daysOverdue <= 60) {
        buckets['31-60'].count += 1;
        buckets['31-60'].amount += r.remaining;
      } else if (r.daysOverdue <= 90) {
        buckets['61-90'].count += 1;
        buckets['61-90'].amount += r.remaining;
      } else {
        buckets['90+'].count += 1;
        buckets['90+'].amount += r.remaining;
      }
    }
    return buckets;
  }, [reports.overdueItems]);

  // Searchable options
  const customerFilterOptions = useMemo(
    () => [
      { value: 'all', label: 'كل العملاء' },
      ...customers.map((c) => ({
        value: c.id,
        label: c.name,
        sublabel: c.phone || undefined,
        badge: c.accountNumber || undefined,
      })),
    ],
    [customers]
  );

  const repFilterOptions = useMemo(
    () => [
      { value: 'all', label: 'كل المناديب' },
      ...salesReps.map((r) => ({
        value: r.id,
        label: r.name,
        badge: r.code,
      })),
      { value: '__unassigned__', label: 'بدون مندوب محدد' },
    ],
    [salesReps]
  );

  // Product variant options for Standalone Installment Invoice
  const productVariantOptions = useMemo(() => {
    const out: Array<{
      value: string;
      label: string;
      sublabel: string;
      badge: string;
      keywords: string;
    }> = [];
    for (const p of products) {
      if (!p.active) continue;
      if (!p.branchIds.includes(invBranchId)) continue;
      if (
        invWarehouseId &&
        Array.isArray(p.warehouseIds) &&
        p.warehouseIds.length > 0 &&
        !p.warehouseIds.includes(invWarehouseId) &&
        !p.variants.some((vr) => Math.abs(Number(vr.stockByWarehouse?.[invWarehouseId] ?? 0)) > 0.0005)
      ) {
        continue;
      }
      for (const v of p.variants) {
        const stock = getVariantWarehouseStock(v, invWarehouseId || undefined, invBranchId, warehouses);
        out.push({
          value: `${p.id}::${v.id}`,
          label: `${p.name} — ${v.name}`,
          sublabel: `المتوفر: ${stock} · السعر: ${formatMoney(v.price)}`,
          badge: v.sku || v.barcode || '',
          keywords: `${p.name} ${p.nameEn || ''} ${v.name} ${v.sku} ${v.barcode}`,
        });
      }
    }
    return out;
  }, [formatMoney, invBranchId, invWarehouseId, products, warehouses]);

  // Standalone Installment Invoice totals
  const invSubtotal = useMemo(
    () => roundMoney(invLines.reduce((s, it) => s + it.lineTotal, 0), decimals),
    [decimals, invLines]
  );
  const invDiscount = useMemo(() => {
    const raw = Math.max(0, parseFloat(invDiscountVal) || 0);
    if (!canDiscount || raw <= 0 || invSubtotal <= 0) return 0;
    const calc = invDiscountMode === 'percent' ? (invSubtotal * Math.min(100, raw)) / 100 : raw;
    return roundMoney(Math.min(invSubtotal, calc), decimals);
  }, [canDiscount, decimals, invDiscountMode, invDiscountVal, invSubtotal]);
  const invAfterDiscount = Math.max(0, roundMoney(invSubtotal - invDiscount, decimals));
  const invTax = useMemo(
    () => (effectiveTaxRate > 0 ? roundMoney((invAfterDiscount * effectiveTaxRate) / 100, decimals) : 0),
    [decimals, effectiveTaxRate, invAfterDiscount]
  );
  const invNetTotal = roundMoney(invAfterDiscount + invTax, decimals);

  const invSchedulePreview = useMemo(() => {
    if (invNetTotal <= 0) return null;
    return buildInstallmentSchedule({
      totalAmount: invNetTotal,
      downPayment: parseFloat(invDownPayment) || 0,
      count: parseInt(invCount, 10) || 0,
      installmentAmount: parseFloat(invInstAmount) || 0,
      firstDueDate: invFirstDueDate,
      decimals,
    });
  }, [decimals, invCount, invDownPayment, invFirstDueDate, invInstAmount, invNetTotal]);

  const handleAddProductLine = (compositeKey: string) => {
    if (!compositeKey) return;
    const [prodId, varId] = compositeKey.split('::');
    const prod = products.find((p) => p.id === prodId);
    const variant = prod?.variants.find((v) => v.id === varId);
    if (!prod || !variant) return;
    const unitName = units.find((u) => u.id === variant.unitId)?.shortName || 'حبة';
    setInvLines((prev) => {
      const existing = prev.find((l) => l.productId === prod.id && l.variantId === variant.id);
      if (existing) {
        return prev.map((l) =>
          l.productId === prod.id && l.variantId === variant.id
            ? {
                ...l,
                qty: l.qty + 1,
                lineTotal: roundMoney((l.qty + 1) * l.unitPrice, decimals),
              }
            : l
        );
      }
      return [
        ...prev,
        {
          productId: prod.id,
          variantId: variant.id,
          productName: prod.name,
          productNameEn: prod.nameEn || undefined,
          variantName: variant.name,
          unitName,
          barcode: variant.barcode,
          qty: 1,
          unitPrice: variant.price,
          cost: variant.cost,
          salesRepCommission: Math.max(0, Number(variant.salesRepCommission) || 0),
          lineTotal: roundMoney(variant.price, decimals),
        },
      ];
    });
    setInvProductPick('');
  };

  const updateInvLine = (idx: number, patch: { qty?: number; unitPrice?: number }) => {
    setInvLines((prev) =>
      prev.map((l, i) => {
        if (i !== idx) return l;
        const qty = patch.qty !== undefined ? Math.max(0.001, patch.qty) : l.qty;
        const unitPrice = patch.unitPrice !== undefined ? Math.max(0, patch.unitPrice) : l.unitPrice;
        return {
          ...l,
          qty,
          unitPrice,
          lineTotal: roundMoney(qty * unitPrice, decimals),
        };
      })
    );
  };

  const removeInvLine = (idx: number) => {
    setInvLines((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleQuickAddCustomer = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCustName.trim()) return;
    const id = `cus_${Date.now().toString(36)}`;
    const cust: Customer = {
      id,
      tenantId: currentTenant.id,
      name: newCustName.trim(),
      phone: newCustPhone.trim(),
      accountNumber: newCustAccNo.trim() || undefined,
      deliveryZoneId: newCustGeo.deliveryZoneId || undefined,
      governorate: newCustGeo.governorate || undefined,
      district: newCustGeo.district || undefined,
      village: newCustGeo.village || undefined,
      address: newCustAddress.trim() || undefined,
      loyaltyPoints: 0,
      totalSpent: 0,
      createdAt: new Date().toISOString(),
    };
    upsertCustomer(cust);
    setInvCustomerId(id);
    setNewCustName('');
    setNewCustPhone('');
    setNewCustAccNo('');
    setNewCustAddress('');
    setNewCustGeo({ governorate: '', district: '', village: '', deliveryZoneId: '' });
    setShowAddCustModal(false);
  };

  const handleStandaloneInvoiceSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!invCustomerId) {
      notifyToast('error', 'يرجى اختيار العميل لإصدار فاتورة التقسيط.');
      return;
    }
    if (invLines.length === 0) {
      notifyToast('error', 'يرجى إضافة صنف واحد على الأقل.');
      return;
    }
    if (!invSchedulePreview?.valid) {
      notifyToast('error', invSchedulePreview?.error || 'يرجى التحقق من بيانات جدول الأقساط.');
      return;
    }
    const dpPm =
      nonCreditActiveMethods.find((m) => m.id === invDpMethodId) || nonCreditActiveMethods[0];
    const res = createStandaloneInstallmentInvoice({
      branchId: invBranchId,
      warehouseId: invWarehouseId || undefined,
      invoiceDate: invDate,
      customerId: invCustomerId,
      salesRepId: invRepId || undefined,
      items: invLines,
      subtotal: invSubtotal,
      discount: invDiscount,
      tax: invTax,
      netTotal: invNetTotal,
      downPayment: roundMoney(parseFloat(invDownPayment) || 0, decimals),
      downPaymentMethodId: dpPm?.id,
      downPaymentMethodName: dpPm?.name,
      installmentCount: parseInt(invCount, 10) || 1,
      installmentAmount: parseFloat(invInstAmount) || 0,
      firstDueDate: invFirstDueDate,
      notes: invNotes.trim() || undefined,
    });
    if (res) {
      setInvLines([]);
      setInvCustomerId('');
      setInvRepId('');
      setInvDiscountVal('');
      setInvNotes('');
      setInvDownPayment('0');
      setInvInstAmount('');
      setPrintState({ plan: res.plan, mode: 'schedule' });
    }
  };

  // Fixed bug #3: ONLY include invoices with remaining unpaid balance (> 0.001) to prevent double-collection
  const eligibleInvoices = useMemo(() => {
    const activePlanInvoiceIds = new Set(
      scopedPlans.filter((p) => p.status !== 'cancelled').map((p) => p.invoiceId)
    );
    return invoices.filter((inv) => {
      if (inv.tenantId !== currentTenant.id) return false;
      if (!isSuperAdmin && inv.branchId !== currentBranch.id) return false;
      if (inv.type !== 'sale' || inv.status !== 'completed') return false;
      if (!inv.customerId) return false;
      if (isSalesRep) {
        if (!linkedSalesRepId) return false;
        const cust = customers.find((c) => c.id === inv.customerId);
        const repId = inv.salesRepId || cust?.salesRepId;
        if (repId !== linkedSalesRepId) return false;
      }
      if (activePlanInvoiceIds.has(inv.id)) return false;
      const unpaid = inv.netTotal - Number(inv.collectedAmount || 0);
      if (unpaid <= 0.001) return false;
      return true;
    });
  }, [currentBranch.id, currentTenant.id, customers, invoices, isSalesRep, isSuperAdmin, linkedSalesRepId, scopedPlans]);

  const selectedCreateInvoice = useMemo(
    () => eligibleInvoices.find((i) => i.id === createInvoiceId) || null,
    [createInvoiceId, eligibleInvoices]
  );

  const createPreview = useMemo(() => {
    if (!selectedCreateInvoice) return null;
    return buildInstallmentSchedule({
      totalAmount: selectedCreateInvoice.netTotal,
      downPayment: parseFloat(createDownPayment) || 0,
      count: parseInt(createCount, 10) || 0,
      installmentAmount: parseFloat(createInstAmount) || 0,
      firstDueDate: createFirstDueDate,
      decimals,
    });
  }, [
    createCount,
    createDownPayment,
    createFirstDueDate,
    createInstAmount,
    decimals,
    selectedCreateInvoice,
  ]);

  const filteredPlans = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return geoScopedPlans.filter((p) => {
      if (planStatusFilter !== 'all' && p.status !== planStatusFilter) return false;
      if (selectedCustomerFilter !== 'all' && p.customerId !== selectedCustomerFilter) return false;
      if (selectedRepFilter !== 'all') {
        const key = p.salesRepId || '__unassigned__';
        if (key !== selectedRepFilter) return false;
      }
      if (!q) return true;
      const geo = resolvePlanGeo(p);
      return (
        p.planNumber.toLowerCase().includes(q) ||
        p.invoiceNumber.toLowerCase().includes(q) ||
        p.customerName.toLowerCase().includes(q) ||
        (p.customerPhone || '').toLowerCase().includes(q) ||
        (p.salesRepName || '').toLowerCase().includes(q) ||
        formatGeoPath(geo).toLowerCase().includes(q) ||
        geo.address.toLowerCase().includes(q)
      );
    });
  }, [customers, geoScopedPlans, planStatusFilter, searchQuery, selectedCustomerFilter, selectedRepFilter, storeDeliveryZones]);

  const activePlans = useMemo(
    () => geoScopedPlans.filter((p) => p.status === 'active'),
    [geoScopedPlans]
  );

  // Flattened all-installments rows across ALL plans, customers, and sales reps for Collect screen
  const allCollectRows = useMemo(() => {
    const todayIso = getTodayIsoDate();
    const curMonth = todayIso.slice(0, 7);
    const q = searchQuery.trim().toLowerCase();
    const rows: Array<{
      key: string;
      plan: InstallmentPlan;
      item: InstallmentPlan['installments'][number];
      sequenceLabel: string;
      remaining: number;
      status: ReturnType<typeof getInstallmentComputedStatus>['status'];
      daysOverdue: number;
      voucherNumber?: string;
      repPhone?: string;
      branchName: string;
    }> = [];

    for (const plan of geoScopedPlans) {
      if (plan.status === 'cancelled') continue;
      if (isSuperAdmin && collectBranchFilter !== 'all' && plan.branchId !== collectBranchFilter) {
        continue;
      }
      if (selectedCustomerFilter !== 'all' && plan.customerId !== selectedCustomerFilter) {
        continue;
      }
      if (selectedRepFilter !== 'all') {
        const repKey = plan.salesRepId || '__unassigned__';
        if (repKey !== selectedRepFilter) continue;
      }
      const repObj = plan.salesRepId ? salesReps.find((r) => r.id === plan.salesRepId) : undefined;
      const branchName = branches.find((b) => b.id === plan.branchId)?.name || '';
      const planGeo = resolvePlanGeo(plan);
      const planGeoText = formatGeoPath(planGeo);

      for (const item of plan.installments) {
        const st = getInstallmentComputedStatus(item, todayIso);
        const voucherNumber = getInstallmentVoucherNumber(item);

        if (collectStatusFilter === 'unpaid_all' && st.status === 'paid') continue;
        if (collectStatusFilter === 'overdue' && st.status !== 'overdue') continue;
        if (collectStatusFilter === 'partial' && st.status !== 'partial') continue;
        if (collectStatusFilter === 'due_today' && st.status !== 'due_today') continue;
        if (collectStatusFilter === 'paid' && st.status !== 'paid') continue;
        if (collectStatusFilter === 'due_month') {
          if (!item.dueDate.startsWith(curMonth) || st.status === 'paid') continue;
        }

        if (collectDueFrom && item.dueDate < collectDueFrom) continue;
        if (collectDueTo && item.dueDate > collectDueTo) continue;

        if (q) {
          const hay = [
            plan.customerName,
            plan.customerPhone,
            plan.customerAccountNumber,
            plan.planNumber,
            plan.invoiceNumber,
            plan.salesRepName,
            voucherNumber,
            branchName,
            planGeoText,
            planGeo.address,
            getInstallmentSequenceLabel(item.number, plan.installmentCount),
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) continue;
        }

        rows.push({
          key: `${plan.id}::${item.number}`,
          plan,
          item,
          sequenceLabel: getInstallmentSequenceLabel(item.number, plan.installmentCount),
          remaining: st.remaining,
          status: st.status,
          daysOverdue: st.daysOverdue,
          voucherNumber,
          repPhone: repObj?.phone || plan.salesRepPhone,
          branchName,
        });
      }
    }

    // Sort: overdue first (oldest due first), then due today, partial, upcoming, paid last
    const rank = (s: ReturnType<typeof getInstallmentComputedStatus>['status']) =>
      s === 'overdue' ? 0 : s === 'due_today' ? 1 : s === 'partial' ? 2 : s === 'upcoming' ? 3 : 4;
    rows.sort(
      (a, b) =>
        rank(a.status) - rank(b.status) ||
        a.item.dueDate.localeCompare(b.item.dueDate) ||
        a.plan.planNumber.localeCompare(b.plan.planNumber) ||
        a.item.number - b.item.number
    );
    return rows;
  }, [
    branches,
    collectBranchFilter,
    collectDueFrom,
    collectDueTo,
    collectStatusFilter,
    customers,
    geoScopedPlans,
    isSuperAdmin,
    salesReps,
    searchQuery,
    selectedCustomerFilter,
    selectedRepFilter,
    storeDeliveryZones,
  ]);

  const getRowPayValueStr = (key: string, remaining: number): string => {
    if (collectPayAmounts[key] !== undefined) return collectPayAmounts[key];
    return String(roundMoney(remaining, decimals));
  };

  const getRowPayNumeric = (key: string, remaining: number): number => {
    const raw = getRowPayValueStr(key, remaining);
    const n = parseFloat(raw);
    return Number.isFinite(n) ? roundMoney(n, decimals) : 0;
  };

  const openPayModalFor = (planId: string, installmentNumber?: number) => {
    const plan = scopedPlans.find((p) => p.id === planId);
    if (!plan) return;
    const target =
      (installmentNumber ? plan.installments.find((i) => i.number === installmentNumber) : null) ||
      getNextUnpaidInstallment(plan) ||
      plan.installments[0];
    if (!target) return;
    setPayModalState({ plan, installmentNumber: target.number });
  };

  const handleOpenPrint = (
    planId: string,
    mode: InstallmentPrintMode = 'schedule',
    installmentNumber?: number
  ) => {
    const plan = scopedPlans.find((p) => p.id === planId);
    if (!plan) return;
    setPrintState({ plan, mode, installmentNumber });
  };

  const handleCollectSingleInline = (row: (typeof allCollectRows)[number]) => {
    const amt = getRowPayNumeric(row.key, row.remaining);
    if (amt <= 0 || amt > row.remaining + 0.001) {
      notifyToast(
        'error',
        `يرجى إدخال مبلغ صحيح بين أكبر من صفر والمتبقي (${formatMoney(row.remaining)}).`
      );
      return;
    }
    const now = new Date();
    const todayLocal = getTodayIsoDate(now);
    const paidAt = collectDate === todayLocal ? now.toISOString() : `${collectDate}T12:00:00.000Z`;
    const res = collectInstallmentPayment(row.plan.id, row.item.number, {
      channel: collectChannel,
      amount: amt,
      salesRepId: collectRepId || undefined,
      notes: collectNotes.trim() || undefined,
      paidAt,
    });
    if (res) {
      setCollectPayAmounts((prev) => {
        const next = { ...prev };
        delete next[row.key];
        return next;
      });
      setCollectSelectedKeys((prev) => {
        const next = { ...prev };
        delete next[row.key];
        return next;
      });
      setPrintState({
        plan: res.plan,
        mode: 'single_receipt',
        installmentNumber: row.item.number,
      });
    }
  };

  const handleCollectBulkSubmit = () => {
    const selectedRows = allCollectRows.filter(
      (r) => r.remaining > 0.0009 && collectSelectedKeys[r.key]
    );
    if (selectedRows.length === 0) {
      notifyToast('warning', 'يرجى تحديد قسط واحد على الأقل للتحصيل المجمع.');
      return;
    }
    const invalidRow = selectedRows.find((r) => {
      const amt = getRowPayNumeric(r.key, r.remaining);
      return amt <= 0 || amt > r.remaining + 0.001;
    });
    if (invalidRow) {
      notifyToast(
        'error',
        `تحقق من المبلغ المدخل للعميل ${invalidRow.plan.customerName} (${invalidRow.sequenceLabel}) — يجب أن يكون أكبر من صفر وألا يتجاوز ${formatMoney(invalidRow.remaining)}.`
      );
      return;
    }
    const now = new Date();
    const todayLocal = getTodayIsoDate(now);
    const paidAt = collectDate === todayLocal ? now.toISOString() : `${collectDate}T12:00:00.000Z`;
    const entries = selectedRows.map((r) => ({
      planId: r.plan.id,
      installmentNumber: r.item.number,
      amount: getRowPayNumeric(r.key, r.remaining),
    }));
    const res = collectBulkInstallmentPayments(entries, {
      channel: collectChannel,
      salesRepId: collectRepId || undefined,
      notes: collectNotes.trim() || undefined,
      paidAt,
    });
    if (res && res.results.length > 0) {
      setCollectSelectedKeys({});
      setCollectPayAmounts((prev) => {
        const next = { ...prev };
        selectedRows.forEach((r) => {
          delete next[r.key];
        });
        return next;
      });
      setCollectNotes('');
      setBulkReceipts(res.results);
    }
  };

  const handleCreatePlanSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCreateInvoice) {
      notifyToast('error', 'يرجى اختيار الفاتورة المراد تقسيطها.');
      return;
    }
    const dp = roundMoney(parseFloat(createDownPayment) || 0, decimals);
    const created = createInstallmentPlan({
      invoiceId: selectedCreateInvoice.id,
      downPayment: dp,
      installmentCount: parseInt(createCount, 10) || 1,
      installmentAmount: parseFloat(createInstAmount) || 0,
      firstDueDate: createFirstDueDate,
      salesRepId: createRepId || undefined,
      notes: createNotes.trim() || undefined,
      collectAdditionalDownPaymentChannel: createDpChannel,
      alreadyPaidDownPayment: false,
    });
    if (created) {
      setCreateInvoiceId('');
      setCreateDownPayment('0');
      setCreateInstAmount('');
      setCreateNotes('');
      setPrintState({ plan: created, mode: 'schedule' });
      navigateTo('installments', 'plans');
    }
  };

  if (!currentTenant.settings.installmentsEnabled) {
    return (
      <div className="p-6 max-w-2xl mx-auto">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-4">
          <Wallet className="w-12 h-12 mx-auto text-slate-400" />
          <h2 className="text-lg font-extrabold text-slate-900 dark:text-slate-100">
            موديول التقسيط غير مفعّل حالياً
          </h2>
          <p className="text-sm text-slate-500">
            يمكنك تنشيط موديول التقسيط وإدارة الأقساط في أي وقت من الإعدادات العامة → المبيعات وطرق الدفع والضريبة.
          </p>
          {can('settings.manage') && (
            <button
              type="button"
              onClick={() => navigateTo('settings', 'pos_sales')}
              className="px-5 py-2.5 rounded-xl bg-teal-700 text-white text-sm font-bold hover:bg-teal-800"
            >
              الانتقال إلى الإعدادات للتفعيل
            </button>
          )}
        </div>
      </div>
    );
  }

  const pageMeta = PAGE_TITLES[page];
  const matchesSearch = (vals: (string | undefined)[]) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return vals.some((v) => (v || '').toLowerCase().includes(q));
  };

  return (
    <div className="p-4 sm:p-6 space-y-5 max-w-[1440px] mx-auto">
      {/* Print-Only Formal Header */}
      <div className="hidden print:block border-b-2 border-slate-900 pb-3 mb-4 text-xs">
        <div className="flex items-start justify-between">
          <div>
            <div className="text-lg font-extrabold">{currentTenant.name}</div>
            <div className="font-bold text-slate-700 mt-0.5">{pageMeta.title}</div>
          </div>
          <div className="text-left text-[11px] text-slate-600 tabular-nums">
            <div>الفرع: {isSuperAdmin ? 'كل الفروع' : currentBranch.name}</div>
            <div>تاريخ الطباعة: {getTodayIsoDate()}</div>
          </div>
        </div>
      </div>

      {/* Standalone Page Header (NO internal tabs!) */}
      <div className="flex flex-wrap items-start justify-between gap-3 print:hidden">
        <div>
          <h1 className="text-xl font-extrabold text-slate-900 dark:text-slate-100">
            {pageMeta.title}
          </h1>
          <p className="text-xs text-slate-500 mt-1">{pageMeta.subtitle}</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {page !== 'invoice' && canCreate && (
            <button
              type="button"
              onClick={() => navigateTo('installments', 'invoice')}
              className="px-3.5 py-2 rounded-xl bg-teal-700 text-white text-xs font-bold hover:bg-teal-800 inline-flex items-center gap-1.5"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              <span>فاتورة تقسيط جديدة</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>طباعة</span>
          </button>
        </div>
      </div>

      {/* KPI Strip (hidden on invoice creation page for cleaner workspace) */}
      {page !== 'invoice' && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div className="text-slate-500">خطط التقسيط النشطة</div>
            <div className="text-xl font-extrabold text-slate-900 dark:text-slate-100 tabular-nums mt-1">
              {reports.totals.activePlansCount}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              مكتملة: {reports.totals.completedPlansCount}
            </div>
          </div>
          <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div className="text-slate-500">إجمالي المبالغ المقسّطة</div>
            <div className="text-xl font-extrabold text-teal-700 dark:text-teal-400 tabular-nums mt-1">
              {formatMoney(reports.totals.totalFinanced)}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              المحصّل: {formatMoney(reports.totals.totalCollected)}
            </div>
          </div>
          <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div className="text-slate-500">الأقساط المتأخرة</div>
            <div className="text-xl font-extrabold text-rose-600 tabular-nums mt-1">
              {formatMoney(reports.totals.overdueAmount)}
            </div>
            <div className="text-[11px] text-rose-600/80 mt-0.5">
              عدد الأقساط: {reports.totals.overdueCount}
            </div>
          </div>
          <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div className="text-slate-500">المتبقي للسداد (الإجمالي)</div>
            <div className="text-xl font-extrabold text-slate-900 dark:text-slate-100 tabular-nums mt-1">
              {formatMoney(reports.totals.totalRemaining)}
            </div>
            <div className="text-[11px] text-amber-600 mt-0.5">
              مستحق هذا الشهر: {reports.totals.dueMonthCount} قسط
            </div>
          </div>
        </div>
      )}

      {/* Shared 3-Level Delivery Area Filter (Governorate -> District -> Village) */}
      {page !== 'invoice' && page !== 'create' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl px-4 py-3 flex flex-col lg:flex-row lg:items-center gap-3 print:hidden">
          <div className="flex items-center gap-2 text-xs font-extrabold text-teal-800 dark:text-teal-300 shrink-0">
            <MapPin className="w-4 h-4 text-teal-600 shrink-0" />
            <span>تصفية الأقساط بالمنطقة:</span>
          </div>
          <CascadingGeoPicker
            zones={storeDeliveryZones}
            hierarchy={currentTenant.settings.deliveryHierarchy}
            mode="filter"
            compact
            showLabels={false}
            value={geoFilter}
            onChange={setGeoFilter}
            className="flex-1"
          />
          {hasGeoFilter && (
            <button
              type="button"
              onClick={() =>
                setGeoFilter({ governorate: '', district: '', village: '', deliveryZoneId: '' })
              }
              className="px-3 py-1.5 rounded-xl border border-rose-200 dark:border-rose-800 text-rose-600 text-xs font-bold hover:bg-rose-50 dark:hover:bg-rose-950/30 inline-flex items-center gap-1 shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>كل المناطق</span>
            </button>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* 0. STANDALONE INSTALLMENT INVOICE (Independent from POS!)         */}
      {/* ================================================================= */}
      {page === 'invoice' && (
        <form onSubmit={handleStandaloneInvoiceSubmit} className="space-y-4 text-xs">
          {/* Header Meta Card */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div>
              <label className="block mb-1 font-bold text-slate-700 dark:text-slate-300">
                تاريخ الفاتورة *
              </label>
              <input
                type="date"
                required
                value={invDate}
                onChange={(e) => setInvDate(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-bold tabular-nums"
              />
            </div>

            <SearchablePicker
              label="الفرع"
              required
              value={invBranchId}
              onChange={(val) => {
                if (!val) return;
                setInvBranchId(val);
                const defWh =
                  resolveDefaultWarehouseForBranch(warehouses, val, 'pos')?.id ||
                  resolveDefaultWarehouseForBranch(warehouses, val)?.id ||
                  '';
                setInvWarehouseId(defWh);
              }}
              options={(isSuperAdmin ? branches : branches.filter((b) => b.id === currentBranch.id)).map(
                (b) => ({
                  value: b.id,
                  label: b.name,
                  badge: b.code,
                })
              )}
              placeholder="ابحث عن الفرع..."
              clearable={false}
            />

            <SearchablePicker
              label="المخزن"
              value={invWarehouseId}
              onChange={(val) => setInvWarehouseId(val)}
              options={branchWarehouses.map((w) => ({
                value: w.id,
                label: w.name,
                badge: w.code,
              }))}
              placeholder="ابحث عن المخزن..."
            />

            <SearchablePicker
              label="العميل"
              required
              value={invCustomerId}
              onChange={(val) => {
                setInvCustomerId(val);
                const c = customers.find((x) => x.id === val);
                if (c?.salesRepId && !invRepId) setInvRepId(c.salesRepId);
              }}
              options={customers.map((c) => ({
                value: c.id,
                label: c.name,
                sublabel: c.phone || undefined,
                badge: c.accountNumber || undefined,
                keywords: `${c.name} ${c.phone || ''} ${c.accountNumber || ''}`,
              }))}
              placeholder="ابحث باسم العميل أو الهاتف..."
              error={!invCustomerId}
              onQuickAdd={() => setShowAddCustModal(true)}
              quickAddLabel="عميل جديد"
            />

            <SearchablePicker
              label="المندوب المسؤول"
              value={invRepId}
              onChange={(val) => setInvRepId(val)}
              options={salesReps
                .filter((r) => r.active)
                .map((r) => ({
                  value: r.id,
                  label: r.name,
                  badge: r.code,
                  sublabel: r.phone || undefined,
                }))}
              placeholder="ابحث عن المندوب..."
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* Invoice Lines Section */}
            <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-end gap-2">
                <div className="flex-1 min-w-[240px]">
                  <SearchablePicker
                    label="إضافة صنف / باركود إلى الفاتورة"
                    value={invProductPick}
                    onChange={(val) => handleAddProductLine(val)}
                    options={productVariantOptions}
                    placeholder="ابحث باسم الصنف أو SKU أو الباركود..."
                    clearable={false}
                  />
                </div>
              </div>

              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-2.5 px-3 text-right">الصنف</th>
                      <th className="py-2.5 px-2 text-center w-20">المتوفر</th>
                      <th className="py-2.5 px-2 text-center w-24">الكمية</th>
                      <th className="py-2.5 px-2 text-center w-28">سعر الوحدة</th>
                      <th className="py-2.5 px-3 text-left w-28">الإجمالي</th>
                      <th className="py-2.5 px-2 text-center w-12">حذف</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {invLines.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-10 text-center text-slate-400">
                          استخدم حقل البحث أعلاه لإضافة الأصناف إلى فاتورة التقسيط.
                        </td>
                      </tr>
                    ) : (
                      invLines.map((line, idx) => {
                        const prod = products.find((p) => p.id === line.productId);
                        const variant = prod?.variants.find((v) => v.id === line.variantId);
                        const stock = variant
                          ? getVariantWarehouseStock(
                              variant,
                              invWarehouseId || undefined,
                              invBranchId,
                              warehouses
                            )
                          : 0;
                        const overStock =
                          !currentTenant.settings.allowNegativeStock && line.qty > stock;
                        return (
                          <tr key={`${line.productId}-${line.variantId}`}>
                            <td className="py-2 px-3">
                              <div className="font-bold text-slate-900 dark:text-slate-100">
                                {line.productName}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {line.variantName} · {line.barcode || line.unitName}
                              </div>
                              {(line.salesRepCommission || 0) > 0 && (
                                <div className="text-[10px] font-bold text-indigo-700 dark:text-indigo-300 mt-0.5 tabular-nums">
                                  عمولة مندوب ثابتة: {formatMoney(line.salesRepCommission || 0)} × {line.qty} ={' '}
                                  {formatMoney((line.salesRepCommission || 0) * line.qty)}
                                </div>
                              )}
                            </td>
                            <td className="py-2 px-2 text-center tabular-nums">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                  overStock
                                    ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300'
                                    : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                }`}
                              >
                                {stock}
                              </span>
                            </td>
                            <td className="py-2 px-2">
                              <input
                                type="number"
                                min="0.001"
                                step="any"
                                value={line.qty}
                                onChange={(e) =>
                                  updateInvLine(idx, { qty: parseFloat(e.target.value) || 0 })
                                }
                                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-center font-bold tabular-nums"
                              />
                            </td>
                            <td className="py-2 px-2">
                              <input
                                type="number"
                                min="0"
                                step="any"
                                value={line.unitPrice}
                                onChange={(e) =>
                                  updateInvLine(idx, { unitPrice: parseFloat(e.target.value) || 0 })
                                }
                                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-center font-bold tabular-nums"
                              />
                            </td>
                            <td className="py-2 px-3 text-left font-extrabold tabular-nums">
                              {formatMoney(line.lineTotal)}
                            </td>
                            <td className="py-2 px-2 text-center">
                              <button
                                type="button"
                                onClick={() => removeInvLine(idx)}
                                className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Discount, Tax, Notes & Totals */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                <div className="space-y-2.5">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="font-bold text-slate-700 dark:text-slate-300">الخصم</label>
                      {canDiscount && (
                        <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden text-[10px] font-bold">
                          <button
                            type="button"
                            onClick={() => setInvDiscountMode('amount')}
                            className={`px-2 py-0.5 ${
                              invDiscountMode === 'amount'
                                ? 'bg-teal-700 text-white'
                                : 'text-slate-500'
                            }`}
                          >
                            مبلغ
                          </button>
                          <button
                            type="button"
                            onClick={() => setInvDiscountMode('percent')}
                            className={`px-2 py-0.5 ${
                              invDiscountMode === 'percent'
                                ? 'bg-teal-700 text-white'
                                : 'text-slate-500'
                            }`}
                          >
                            نسبة %
                          </button>
                        </div>
                      )}
                    </div>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      disabled={!canDiscount}
                      value={invDiscountVal}
                      onChange={(e) => setInvDiscountVal(e.target.value)}
                      placeholder={canDiscount ? (invDiscountMode === 'percent' ? '0%' : '0.000') : 'بدون صلاحية خصم'}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-bold tabular-nums disabled:opacity-50"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 font-bold text-slate-700 dark:text-slate-300">
                      ملاحظات الفاتورة والخطة
                    </label>
                    <input
                      type="text"
                      value={invNotes}
                      onChange={(e) => setInvNotes(e.target.value)}
                      placeholder="ملاحظات اختيارية..."
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    />
                  </div>
                </div>

                <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 p-3.5 space-y-1.5">
                  <div className="flex justify-between">
                    <span className="text-slate-500">المجموع الفرعي:</span>
                    <span className="font-bold tabular-nums">{formatMoney(invSubtotal)}</span>
                  </div>
                  {invDiscount > 0 && (
                    <div className="flex justify-between text-amber-700 dark:text-amber-400">
                      <span>الخصم:</span>
                      <span className="font-bold tabular-nums">-{formatMoney(invDiscount)}</span>
                    </div>
                  )}
                  {effectiveTaxRate > 0 && (
                    <div className="flex justify-between">
                      <span className="text-slate-500">الضريبة ({effectiveTaxRate}%):</span>
                      <span className="font-bold tabular-nums">{formatMoney(invTax)}</span>
                    </div>
                  )}
                  <div className="flex justify-between items-center pt-2 border-t border-slate-200 dark:border-slate-800 text-base font-extrabold">
                    <span>صافي الفاتورة:</span>
                    <span className="text-teal-700 dark:text-teal-400 tabular-nums">
                      {formatMoney(invNetTotal)}
                    </span>
                  </div>
                  {(() => {
                    const totalFixedComm = invLines.reduce(
                      (s, l) => s + Math.max(0, Number(l.salesRepCommission) || 0) * l.qty,
                      0
                    );
                    if (totalFixedComm <= 0) return null;
                    return (
                      <div className="flex justify-between items-center pt-1.5 text-[11px] font-bold text-indigo-700 dark:text-indigo-300">
                        <span>عمولة المندوب الثابتة (على المنتجات):</span>
                        <span className="tabular-nums">{formatMoney(totalFixedComm)}</span>
                      </div>
                    );
                  })()}
                </div>
              </div>
            </div>

            {/* Installment Plan Panel */}
            <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3.5">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                <h3 className="font-extrabold text-sm text-teal-800 dark:text-teal-300">
                  إعداد خطة وجدول الأقساط
                </h3>
                <span className="text-[11px] font-bold text-slate-500">ترحيل مباشر للدفتر</span>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block mb-1 font-bold text-slate-700 dark:text-slate-300">
                    المقدم (الدفعة الأولى)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={invDownPayment}
                    onChange={(e) => setInvDownPayment(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-bold tabular-nums"
                  />
                </div>
                <SearchablePicker
                  label="طريقة دفع المقدم"
                  value={invDpMethodId || nonCreditActiveMethods[0]?.id || ''}
                  onChange={(val) => setInvDpMethodId(val)}
                  options={nonCreditActiveMethods.map((pm) => ({
                    value: pm.id,
                    label: pm.name,
                  }))}
                  placeholder="اختر طريقة الدفع..."
                  clearable={false}
                />
                <div>
                  <label className="block mb-1 font-bold text-slate-700 dark:text-slate-300">
                    عدد الأقساط *
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="120"
                    value={invCount}
                    onChange={(e) => setInvCount(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-bold tabular-nums"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-bold text-slate-700 dark:text-slate-300">
                    قيمة القسط الواحد *
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={invInstAmount}
                    onChange={(e) => setInvInstAmount(e.target.value)}
                    placeholder="مثال: 100"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-bold tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 items-end">
                <div>
                  <label className="block mb-1 font-bold text-slate-700 dark:text-slate-300">
                    تاريخ أول قسط *
                  </label>
                  <input
                    type="date"
                    value={invFirstDueDate}
                    onChange={(e) => setInvFirstDueDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-bold tabular-nums"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const cnt = Math.max(1, parseInt(invCount, 10) || 12);
                    const dp = parseFloat(invDownPayment) || 0;
                    const rem = Math.max(0, invNetTotal - dp);
                    setInvInstAmount(String(roundMoney(rem / cnt, decimals)));
                  }}
                  className="py-2 px-3 rounded-xl border border-teal-500 text-teal-700 dark:text-teal-300 font-bold hover:bg-teal-50 dark:hover:bg-teal-950/30"
                >
                  حساب قيمة القسط تلقائياً
                </button>
              </div>

              <div className="rounded-xl bg-teal-50/60 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800 px-3.5 py-2 flex items-center justify-between">
                <span className="font-bold text-teal-900 dark:text-teal-200">المبلغ المتبقي للتقسيط:</span>
                <span className="text-base font-extrabold text-teal-700 dark:text-teal-300 tabular-nums">
                  {formatMoney(Math.max(0, invNetTotal - (parseFloat(invDownPayment) || 0)))}
                </span>
              </div>

              {invSchedulePreview &&
                (invSchedulePreview.valid ? (
                  <div className="space-y-2">
                    {invSchedulePreview.differenceOnLast !== 0 && (
                      <div
                        className={`text-[11px] font-bold px-3 py-1.5 rounded-lg ${
                          invSchedulePreview.differenceOnLast < 0
                            ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                            : 'bg-sky-50 text-sky-800 dark:bg-sky-950/40 dark:text-sky-300'
                        }`}
                      >
                        {invSchedulePreview.differenceOnLast < 0
                          ? `تم خصم العجز (${formatMoney(Math.abs(invSchedulePreview.differenceOnLast))}) من القسط الأخير ليصبح ${formatMoney(invSchedulePreview.lastInstallmentAmount)}.`
                          : `تم إضافة الزيادة (${formatMoney(invSchedulePreview.differenceOnLast)}) على القسط الأخير ليصبح ${formatMoney(invSchedulePreview.lastInstallmentAmount)}.`}
                      </div>
                    )}
                    <div className="max-h-52 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800">
                      <table className="w-full text-[11px]">
                        <thead className="bg-slate-50 dark:bg-slate-800 sticky top-0">
                          <tr>
                            <th className="py-1.5 px-2.5 text-right">التسلسل</th>
                            <th className="py-1.5 px-2.5 text-right">الاستحقاق</th>
                            <th className="py-1.5 px-2.5 text-left">القيمة</th>
                          </tr>
                        </thead>
                        <tbody>
                          {invSchedulePreview.installments.map((it) => (
                            <tr
                              key={it.number}
                              className={`border-t border-slate-100 dark:border-slate-800 ${
                                it.isLastAdjusted ? 'bg-amber-50/70 dark:bg-amber-950/20 font-bold' : ''
                              }`}
                            >
                              <td className="py-1.5 px-2.5">
                                {getInstallmentSequenceLabel(
                                  it.number,
                                  invSchedulePreview.installments.length
                                )}
                                {it.isLastAdjusted ? ' (معدّل)' : ''}
                              </td>
                              <td className="py-1.5 px-2.5 tabular-nums" dir="ltr">
                                {it.dueDate}
                              </td>
                              <td className="py-1.5 px-2.5 text-left font-bold tabular-nums">
                                {formatMoney(it.amount)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : (
                  <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-bold text-[11px]">
                    {invSchedulePreview.error}
                  </div>
                ))}

              <button
                type="submit"
                disabled={invLines.length === 0 || !invCustomerId || !invSchedulePreview?.valid}
                className="w-full py-3 rounded-xl bg-teal-700 text-white font-extrabold text-sm hover:bg-teal-800 disabled:opacity-45 inline-flex items-center justify-center gap-2"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>اعتماد فاتورة التقسيط وطباعة الجدول والإيصالات</span>
              </button>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                تُصدَر هذه الفاتورة بشكل مستقل عن ورديات نقطة البيع، وتُرحَّل مباشرة إلى دفتر الأستاذ العام وكشف حساب العميل وحسابات المبيعات والمخزون.
              </p>
            </div>
          </div>
        </form>
      )}

      {/* ================================================================= */}
      {/* 1. PLANS & SCHEDULES                                              */}
      {/* ================================================================= */}
      {page === 'plans' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end print:hidden">
            <div className="md:col-span-4 relative">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="بحث برقم الخطة، الفاتورة، العميل، الهاتف أو المندوب..."
                className="w-full pr-9 pl-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
            </div>
            <div className="md:col-span-3">
              <SearchablePicker
                value={selectedCustomerFilter}
                onChange={(val) => setSelectedCustomerFilter(val || 'all')}
                options={customerFilterOptions}
                placeholder="تصفية بالعميل..."
                clearable={false}
              />
            </div>
            <div className="md:col-span-2">
              <SearchablePicker
                value={selectedRepFilter}
                onChange={(val) => setSelectedRepFilter(val || 'all')}
                options={repFilterOptions}
                placeholder="تصفية بالمندوب..."
                clearable={false}
              />
            </div>
            <div className="md:col-span-3 flex items-center gap-2 justify-end flex-wrap">
              <select
                value={planStatusFilter}
                onChange={(e) => setPlanStatusFilter(e.target.value as typeof planStatusFilter)}
                className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs font-bold"
              >
                <option value="all">كل الحالات ({scopedPlans.length})</option>
                <option value="active">نشطة</option>
                <option value="completed">مكتملة</option>
                <option value="cancelled">ملغاة</option>
              </select>
              <button
                type="button"
                onClick={() =>
                  exportCsv(
                    'installment-plans.csv',
                    [
                      'رقم الخطة',
                      'رقم الفاتورة',
                      'العميل',
                      'المندوب',
                      'إجمالي الفاتورة',
                      'المقدم',
                      'المقسّط',
                      'عدد الأقساط',
                      'قيمة القسط الأساسي',
                      'القسط الأخير',
                      'المدفوع من الأقساط',
                      'المتبقي',
                      'الحالة',
                    ],
                    filteredPlans.map((p) => [
                      p.planNumber,
                      p.invoiceNumber,
                      p.customerName,
                      p.salesRepName || '',
                      p.totalAmount,
                      p.downPayment,
                      p.financedAmount,
                      p.installmentCount,
                      p.baseInstallmentAmount,
                      p.lastInstallmentAmount,
                      p.totalPaidInstallments,
                      p.remainingBalance,
                      p.status === 'active' ? 'نشطة' : p.status === 'completed' ? 'مكتملة' : 'ملغاة',
                    ])
                  )
                }
                className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                <tr>
                  <th className="py-3 px-3 text-right">الخطة / الفاتورة</th>
                  <th className="py-3 px-3 text-right">العميل / المندوب</th>
                  <th className="py-3 px-3 text-right">الإجمالي / المقدم</th>
                  <th className="py-3 px-3 text-right">التقسيم</th>
                  <th className="py-3 px-3 text-right">المدفوع / المتبقي</th>
                  <th className="py-3 px-3 text-right">التقدم</th>
                  <th className="py-3 px-3 text-right">الحالة</th>
                  <th className="py-3 px-3 text-center print:hidden">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredPlans.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-slate-500">
                      لا توجد خطط تقسيط مطابقة. يمكنك إصدار فاتورة تقسيط مستقلة من زر «فاتورة تقسيط جديدة» أو من زر «بيع بالتقسيط» أسفل سلة شاشة البيع.
                    </td>
                  </tr>
                ) : (
                  filteredPlans.map((p) => {
                    const paidCount = p.installments.filter(
                      (i) => i.paidAmount >= i.amount - 0.0009
                    ).length;
                    const pct =
                      p.financedAmount > 0
                        ? Math.min(100, Math.round((p.totalPaidInstallments / p.financedAmount) * 100))
                        : 100;
                    const nextItem = getNextUnpaidInstallment(p);
                    const planGeo = resolvePlanGeo(p);
                    const planGeoStr = formatGeoPath(planGeo);
                    return (
                      <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-3">
                          <div className="font-extrabold text-slate-900 dark:text-slate-100">
                            {p.planNumber}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            {p.invoiceNumber}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-bold">{p.customerName}</div>
                          <div className="text-[11px] text-slate-500">
                            {p.salesRepName || 'بدون مندوب'}
                          </div>
                          {(planGeoStr || planGeo.address) && (
                            <div className="text-[10.5px] text-teal-700 dark:text-teal-400 truncate max-w-[220px]">
                              {planGeoStr}
                              {planGeoStr && planGeo.address ? ' · ' : ''}
                              {planGeo.address}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 tabular-nums">
                          <div className="font-bold">{formatMoney(p.totalAmount)}</div>
                          <div className="text-[11px] text-slate-500">
                            مقدم: {formatMoney(p.downPayment)}
                          </div>
                        </td>
                        <td className="py-3 px-3 tabular-nums">
                          <div className="font-semibold">
                            {p.installmentCount} قسط (أساسي: {formatMoney(p.baseInstallmentAmount)})
                          </div>
                          <div className="text-[11px] text-amber-700 dark:text-amber-400">
                            الأخير: {formatMoney(p.lastInstallmentAmount)}
                          </div>
                        </td>
                        <td className="py-3 px-3 tabular-nums">
                          <div className="font-bold text-emerald-700 dark:text-emerald-400">
                            {formatMoney(p.totalPaidInstallments)}
                          </div>
                          <div className="text-[11px] font-bold text-rose-600">
                            متبقي: {formatMoney(p.remainingBalance)}
                          </div>
                        </td>
                        <td className="py-3 px-3 min-w-[120px]">
                          <div className="flex items-center justify-between text-[11px] mb-1">
                            <span>
                              {paidCount}/{p.installmentCount}
                            </span>
                            <span className="font-bold tabular-nums">{pct}%</span>
                          </div>
                          <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                            <div
                              className="h-full bg-teal-600 rounded-full transition-all"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          {nextItem && p.status === 'active' && (
                            <div className="text-[10px] text-slate-500 mt-1 tabular-nums">
                              القادم: {nextItem.dueDate}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-bold ${
                              p.status === 'completed'
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                : p.status === 'cancelled'
                                ? 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-400'
                                : 'bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300'
                            }`}
                          >
                            {p.status === 'completed'
                              ? 'مكتملة'
                              : p.status === 'cancelled'
                              ? 'ملغاة'
                              : 'نشطة'}
                          </span>
                        </td>
                        <td className="py-3 px-3 print:hidden">
                          <div className="flex items-center justify-center gap-1 flex-wrap">
                            <button
                              type="button"
                              onClick={() => handleOpenPrint(p.id, 'schedule')}
                              className="px-2.5 py-1 rounded-lg bg-slate-900 dark:bg-slate-700 text-white text-[11px] font-bold hover:bg-slate-800"
                              title="فتح جدول الأقساط ودفع الأقساط"
                            >
                              جدول الأقساط
                            </button>
                            {p.status === 'active' && nextItem && canCollect && (
                              <button
                                type="button"
                                onClick={() => openPayModalFor(p.id, nextItem.number)}
                                className="px-2.5 py-1 rounded-lg bg-teal-700 text-white text-[11px] font-bold hover:bg-teal-800"
                              >
                                دفع قسط {nextItem.number}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleOpenPrint(p.id, 'all_receipts')}
                              className="px-2 py-1 rounded-lg border border-teal-300 dark:border-teal-800 bg-teal-50 dark:bg-teal-950/30 text-teal-800 dark:text-teal-300 text-[11px] font-bold hover:bg-teal-100"
                            >
                              الإيصالات ({p.installmentCount})
                            </button>
                            {p.status !== 'cancelled' && canEdit && (
                              <button
                                type="button"
                                onClick={() => setEditModalPlan(p)}
                                className="px-2 py-1 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 text-[11px] font-bold hover:bg-amber-100 inline-flex items-center gap-1"
                                title="تعديل الفاتورة أو جدول الأقساط المتبقية"
                              >
                                <FileEdit className="w-3 h-3" />
                                <span>تعديل</span>
                              </button>
                            )}
                            {p.status === 'active' &&
                              p.totalPaidInstallments <= 0.001 &&
                              canCancel && (
                                <button
                                  type="button"
                                  onClick={() => cancelInstallmentPlan(p.id, 'إلغاء يدوي')}
                                  className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                                  title="إلغاء الخطة"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              {filteredPlans.length > 0 && (
                <tfoot className="bg-slate-50 dark:bg-slate-950/70 border-t border-slate-200 dark:border-slate-800 font-extrabold">
                  <tr>
                    <td colSpan={2} className="py-2.5 px-3">
                      الإجمالي ({filteredPlans.length} خطة)
                    </td>
                    <td className="py-2.5 px-3 tabular-nums">
                      {formatMoney(filteredPlans.reduce((s, p) => s + p.totalAmount, 0))}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums text-teal-700 dark:text-teal-400">
                      مقسّط: {formatMoney(filteredPlans.reduce((s, p) => s + p.financedAmount, 0))}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums">
                      <div className="text-emerald-700 dark:text-emerald-400">
                        {formatMoney(filteredPlans.reduce((s, p) => s + p.totalPaidInstallments, 0))}
                      </div>
                      <div className="text-rose-600">
                        {formatMoney(filteredPlans.reduce((s, p) => s + p.remainingBalance, 0))}
                      </div>
                    </td>
                    <td colSpan={3} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* 2. COLLECT INSTALLMENTS (All Customers & Reps + Partial + Bulk)   */}
      {/* ================================================================= */}
      {page === 'collect' && (() => {
        const selectableRows = allCollectRows.filter((r) => r.remaining > 0.0009);
        const selectedRows = selectableRows.filter((r) => collectSelectedKeys[r.key]);
        const allVisibleSelected =
          selectableRows.length > 0 && selectedRows.length === selectableRows.length;
        const selectedTotalAmount = roundMoney(
          selectedRows.reduce((s, r) => s + Math.max(0, getRowPayNumeric(r.key, r.remaining)), 0),
          decimals
        );
        const selectedPartialCount = selectedRows.filter((r) => {
          const amt = getRowPayNumeric(r.key, r.remaining);
          return amt > 0 && amt < r.remaining - 0.0009;
        }).length;
        const selectedHasInvalid = selectedRows.some((r) => {
          const amt = getRowPayNumeric(r.key, r.remaining);
          return amt <= 0 || amt > r.remaining + 0.001;
        });

        const totalFilteredRemaining = roundMoney(
          allCollectRows.reduce((s, r) => s + r.remaining, 0),
          decimals
        );
        const overdueFiltered = allCollectRows.filter((r) => r.status === 'overdue');
        const partialFiltered = allCollectRows.filter((r) => r.status === 'partial');

        const toggleSelectAllVisible = () => {
          if (allVisibleSelected) {
            setCollectSelectedKeys((prev) => {
              const next = { ...prev };
              selectableRows.forEach((r) => {
                delete next[r.key];
              });
              return next;
            });
          } else {
            setCollectSelectedKeys((prev) => {
              const next = { ...prev };
              selectableRows.forEach((r) => {
                next[r.key] = true;
              });
              return next;
            });
          }
        };

        const toggleRowKey = (key: string) => {
          setCollectSelectedKeys((prev) => {
            const next = { ...prev };
            if (next[key]) delete next[key];
            else next[key] = true;
            return next;
          });
        };

        return (
          <div className="space-y-4">
            {/* Summary KPIs */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5">
                <div className="text-[11px] font-bold text-slate-500">الأقساط المعروضة</div>
                <div className="text-xl font-black text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                  {allCollectRows.length}
                </div>
                <div className="text-[10px] text-slate-400">
                  قابل للتحصيل: {selectableRows.length}
                </div>
              </div>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5">
                <div className="text-[11px] font-bold text-teal-700 dark:text-teal-400">إجمالي المتبقي المعروض</div>
                <div className="text-xl font-black text-teal-800 dark:text-teal-300 tabular-nums mt-0.5">
                  {formatMoney(totalFilteredRemaining)}
                </div>
                <div className="text-[10px] text-slate-400">عبر كل العملاء والمناديب</div>
              </div>
              <div className="bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-900/50 rounded-2xl p-3.5">
                <div className="text-[11px] font-bold text-rose-600">الأقساط المتأخرة</div>
                <div className="text-xl font-black text-rose-600 tabular-nums mt-0.5">
                  {overdueFiltered.length}
                </div>
                <div className="text-[10px] text-rose-500 tabular-nums">
                  {formatMoney(roundMoney(overdueFiltered.reduce((s, r) => s + r.remaining, 0), decimals))}
                </div>
              </div>
              <div className="bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-900/50 rounded-2xl p-3.5">
                <div className="text-[11px] font-bold text-sky-700 dark:text-sky-400">مدفوعة جزئياً (معلقة)</div>
                <div className="text-xl font-black text-sky-700 dark:text-sky-300 tabular-nums mt-0.5">
                  {partialFiltered.length}
                </div>
                <div className="text-[10px] text-sky-600 dark:text-sky-400 tabular-nums">
                  متبقي: {formatMoney(roundMoney(partialFiltered.reduce((s, r) => s + r.remaining, 0), decimals))}
                </div>
              </div>
            </div>

            {/* Filters Bar */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3 text-xs print:hidden">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 items-end">
                <div className="sm:col-span-2">
                  <label className="block mb-1 font-bold text-slate-600 dark:text-slate-400">بحث شامل</label>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="عميل، هاتف، خطة، فاتورة، مندوب، رقم سند..."
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pr-8 pl-3 py-2 text-xs"
                    />
                  </div>
                </div>

                <div>
                  <SearchablePicker
                    label="العميل"
                    value={selectedCustomerFilter}
                    onChange={(val) => setSelectedCustomerFilter(val || 'all')}
                    options={customerFilterOptions}
                    placeholder="كل العملاء"
                    clearable={false}
                  />
                </div>

                <div>
                  <SearchablePicker
                    label="المندوب"
                    value={selectedRepFilter}
                    onChange={(val) => setSelectedRepFilter(val || 'all')}
                    options={repFilterOptions}
                    placeholder="كل المناديب"
                    clearable={false}
                  />
                </div>

                <div>
                  <label className="block mb-1 font-bold text-slate-600 dark:text-slate-400">حالة القسط</label>
                  <select
                    value={collectStatusFilter}
                    onChange={(e) =>
                      setCollectStatusFilter(e.target.value as typeof collectStatusFilter)
                    }
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs font-bold"
                  >
                    <option value="unpaid_all">غير مدفوعة + جزئية</option>
                    <option value="overdue">متأخرة فقط</option>
                    <option value="due_today">مستحقة اليوم</option>
                    <option value="due_month">مستحقة هذا الشهر</option>
                    <option value="partial">مدفوعة جزئياً فقط</option>
                    <option value="paid">مدفوعة بالكامل</option>
                    <option value="all">الكل</option>
                  </select>
                </div>

                {isSuperAdmin && branches.length > 1 ? (
                  <div>
                    <label className="block mb-1 font-bold text-slate-600 dark:text-slate-400">الفرع</label>
                    <select
                      value={collectBranchFilter}
                      onChange={(e) => setCollectBranchFilter(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs font-bold"
                    >
                      <option value="all">كل الفروع</option>
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div className="flex items-end">
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setSelectedCustomerFilter('all');
                        setSelectedRepFilter('all');
                        setCollectStatusFilter('unpaid_all');
                        setCollectBranchFilter('all');
                        setCollectDueFrom('');
                        setCollectDueTo('');
                      }}
                      className="w-full py-2 px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>مسح الفلاتر</span>
                    </button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-bold text-slate-500">تاريخ الاستحقاق:</span>
                  <input
                    type="date"
                    value={collectDueFrom}
                    onChange={(e) => setCollectDueFrom(e.target.value)}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-[11px] tabular-nums"
                  />
                  <span className="text-slate-400 text-[11px]">إلى</span>
                  <input
                    type="date"
                    value={collectDueTo}
                    onChange={(e) => setCollectDueTo(e.target.value)}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-[11px] tabular-nums"
                  />
                  {(collectDueFrom || collectDueTo) && (
                    <button
                      type="button"
                      onClick={() => {
                        setCollectDueFrom('');
                        setCollectDueTo('');
                      }}
                      className="text-[11px] text-rose-600 font-bold hover:underline"
                    >
                      مسح التاريخ
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {isSuperAdmin && branches.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setSelectedCustomerFilter('all');
                        setSelectedRepFilter('all');
                        setCollectStatusFilter('unpaid_all');
                        setCollectBranchFilter('all');
                        setCollectDueFrom('');
                        setCollectDueTo('');
                      }}
                      className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-bold inline-flex items-center gap-1"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>مسح الفلاتر</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      exportCsv(
                        `installments-collection-${getTodayIsoDate()}.csv`,
                        [
                          'العميل',
                          'هاتف العميل',
                          'المندوب',
                          'رقم الخطة',
                          'الفاتورة',
                          'التسلسل',
                          'تاريخ الاستحقاق',
                          'قيمة القسط',
                          'المدفوع',
                          'المتبقي',
                          'رقم السند',
                          'الحالة',
                        ],
                        allCollectRows.map((r) => [
                          r.plan.customerName,
                          r.plan.customerPhone || '',
                          r.plan.salesRepName || 'بدون مندوب',
                          r.plan.planNumber,
                          r.plan.invoiceNumber,
                          r.sequenceLabel,
                          r.item.dueDate,
                          r.item.amount,
                          r.item.paidAmount,
                          r.remaining,
                          r.voucherNumber || '',
                          STATUS_BADGE[r.status].label,
                        ])
                      )
                    }
                    className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-bold inline-flex items-center gap-1"
                  >
                    <Download className="w-3 h-3" />
                    <span>CSV</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Bulk Payment Toolbar (Always visible for clear payment settings + one-click bulk pay) */}
            {canBulkCollect && (
              <div
                className={`sticky top-2 z-20 rounded-2xl border p-3.5 shadow-sm transition-colors print:hidden ${
                  selectedRows.length > 0
                    ? 'bg-teal-900 text-white border-teal-700 shadow-lg'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100'
                }`}
              >
                <div className="flex flex-wrap items-end justify-between gap-3 text-xs">
                  <div className="flex flex-wrap items-end gap-2.5">
                    <div>
                      <label
                        className={`block text-[10px] font-bold mb-1 ${
                          selectedRows.length > 0 ? 'text-teal-200' : 'text-slate-500'
                        }`}
                      >
                        قناة التحصيل
                      </label>
                      <select
                        value={collectChannel}
                        onChange={(e) => setCollectChannel(e.target.value as 'cash' | 'bank')}
                        className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 px-2.5 py-1.5 text-xs font-bold"
                      >
                        <option value="cash">نقداً (120101)</option>
                        <option value="bank">بنك / شبكة (120201)</option>
                      </select>
                    </div>
                    <div>
                      <label
                        className={`block text-[10px] font-bold mb-1 ${
                          selectedRows.length > 0 ? 'text-teal-200' : 'text-slate-500'
                        }`}
                      >
                        تاريخ السداد
                      </label>
                      <input
                        type="date"
                        value={collectDate}
                        onChange={(e) => setCollectDate(e.target.value)}
                        className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 px-2.5 py-1.5 text-xs tabular-nums"
                      />
                    </div>
                    <div className="min-w-[165px]">
                      <label
                        className={`block text-[10px] font-bold mb-1 ${
                          selectedRows.length > 0 ? 'text-teal-200' : 'text-slate-500'
                        }`}
                      >
                        توحيد المندوب المحصّل (اختياري)
                      </label>
                      <select
                        value={collectRepId}
                        onChange={(e) => setCollectRepId(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 px-2.5 py-1.5 text-xs font-semibold"
                      >
                        <option value="">حسب مندوب كل خطة</option>
                        {salesReps.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="min-w-[160px]">
                      <label
                        className={`block text-[10px] font-bold mb-1 ${
                          selectedRows.length > 0 ? 'text-teal-200' : 'text-slate-500'
                        }`}
                      >
                        ملاحظات (اختياري)
                      </label>
                      <input
                        type="text"
                        value={collectNotes}
                        onChange={(e) => setCollectNotes(e.target.value)}
                        placeholder="بيان السند..."
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 px-2.5 py-1.5 text-xs"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="text-left sm:text-right leading-tight">
                      <div
                        className={`text-[10.5px] font-bold ${
                          selectedRows.length > 0 ? 'text-teal-100' : 'text-slate-500'
                        }`}
                      >
                        المحدد: <span className="tabular-nums font-black">{selectedRows.length}</span> قسط
                        {selectedPartialCount > 0 && (
                          <span className="mr-1.5 px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 text-[10px] font-black">
                            {selectedPartialCount} جزئي
                          </span>
                        )}
                      </div>
                      <div
                        className={`text-base font-black tabular-nums ${
                          selectedRows.length > 0 ? 'text-white' : 'text-teal-700 dark:text-teal-300'
                        }`}
                      >
                        الإجمالي: {formatMoney(selectedTotalAmount)}
                      </div>
                    </div>

                    {selectedRows.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setCollectSelectedKeys({})}
                        className="px-2.5 py-2 rounded-xl border border-teal-400/60 text-teal-100 hover:bg-teal-800 text-[11px] font-bold"
                      >
                        إلغاء التحديد
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={selectedRows.length === 0 || selectedHasInvalid}
                      onClick={handleCollectBulkSubmit}
                      className={`px-4 py-2.5 rounded-xl font-extrabold text-xs inline-flex items-center gap-2 transition-colors ${
                        selectedRows.length > 0 && !selectedHasInvalid
                          ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-md'
                          : 'bg-slate-200 dark:bg-slate-800 text-slate-400 cursor-not-allowed'
                      }`}
                    >
                      <Layers className="w-4 h-4" />
                      <span>
                        دفع مجمع وإصدار {selectedRows.length || 0} إيصال مستقل
                        {selectedRows.length > 0 ? ` (${formatMoney(selectedTotalAmount)})` : ''}
                      </span>
                    </button>
                  </div>
                </div>
                {selectedRows.length > 0 && (
                  <div className="mt-2 pt-2 border-t border-teal-700/70 text-[10.5px] text-teal-100 flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span>• مالياً يصدر سند قبض وإيصال مستقل لكل قسط مختار.</span>
                    <span>• الأقساط المدفوعة جزئياً مسبقاً تستكمل بنفس رقم السند الأصلي تلقائياً.</span>
                  </div>
                )}
              </div>
            )}

            {/* All-Installments Table */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-3 px-2.5 text-center w-10 print:hidden">
                        <input
                          type="checkbox"
                          checked={allVisibleSelected}
                          onChange={toggleSelectAllVisible}
                          disabled={selectableRows.length === 0}
                          aria-label="تحديد جميع الأقساط القابلة للتحصيل"
                          className="w-4 h-4 rounded accent-teal-700 cursor-pointer"
                        />
                      </th>
                      <th className="py-3 px-3 text-right">العميل / الخطة / الفاتورة</th>
                      <th className="py-3 px-3 text-right">المندوب</th>
                      <th className="py-3 px-3 text-right">التسلسل</th>
                      <th className="py-3 px-3 text-right">الاستحقاق</th>
                      <th className="py-3 px-3 text-right">قيمة القسط والمدفوع / المتبقي</th>
                      <th className="py-3 px-3 text-right min-w-[165px]">المبلغ المراد دفعه</th>
                      <th className="py-3 px-3 text-right">الحالة</th>
                      <th className="py-3 px-3 text-center print:hidden">إجراء</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {allCollectRows.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="py-12 text-center text-slate-500">
                          {scopedPlans.length === 0
                            ? 'لا توجد خطط تقسيط مسجلة حالياً.'
                            : 'لا توجد أقساط مطابقة للفلاتر المختارة.'}
                        </td>
                      </tr>
                    ) : (
                      allCollectRows.map((row) => {
                        const isPayable = row.remaining > 0.0009;
                        const isSelected = Boolean(collectSelectedKeys[row.key]);
                        const valStr = getRowPayValueStr(row.key, row.remaining);
                        const numVal = getRowPayNumeric(row.key, row.remaining);
                        const isEdited =
                          isPayable && collectPayAmounts[row.key] !== undefined && Math.abs(numVal - row.remaining) > 0.0009;
                        const isPartialInput =
                          isPayable && numVal > 0 && numVal < row.remaining - 0.0009;
                        const isInvalidInput =
                          isPayable && (numVal <= 0 || numVal > row.remaining + 0.001);
                        const afterThisRem = Math.max(0, roundMoney(row.remaining - numVal, decimals));

                        return (
                          <tr
                            key={row.key}
                            className={`transition-colors ${
                              isSelected
                                ? 'bg-teal-50/75 dark:bg-teal-950/30'
                                : isPartialInput
                                ? 'bg-amber-50/50 dark:bg-amber-950/15'
                                : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                            }`}
                          >
                            <td className="py-2.5 px-2.5 text-center print:hidden">
                              {isPayable ? (
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  onChange={() => toggleRowKey(row.key)}
                                  aria-label={`تحديد ${row.plan.customerName} ${row.sequenceLabel}`}
                                  className="w-4 h-4 rounded accent-teal-700 cursor-pointer"
                                />
                              ) : (
                                <span className="text-emerald-600 font-bold">✓</span>
                              )}
                            </td>

                            <td className="py-2.5 px-3">
                              <div className="font-bold text-slate-900 dark:text-slate-100">
                                {row.plan.customerName}
                              </div>
                              <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-1.5 tabular-nums">
                                <span>{row.plan.planNumber}</span>
                                <span>·</span>
                                <span>{row.plan.invoiceNumber}</span>
                                {row.plan.customerPhone && (
                                  <>
                                    <span>·</span>
                                    <span dir="ltr">{row.plan.customerPhone}</span>
                                  </>
                                )}
                              </div>
                              {isSuperAdmin && row.branchName && (
                                <div className="text-[10px] text-slate-400">{row.branchName}</div>
                              )}
                            </td>

                            <td className="py-2.5 px-3">
                              <div className="font-semibold text-slate-800 dark:text-slate-200">
                                {row.plan.salesRepName || '—'}
                              </div>
                              {row.repPhone && (
                                <div className="text-[10.5px] text-slate-400 tabular-nums" dir="ltr">
                                  {row.repPhone}
                                </div>
                              )}
                            </td>

                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <div className="font-bold">{row.sequenceLabel}</div>
                              {row.item.isLastAdjusted && (
                                <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300 text-[9.5px] font-bold">
                                  قسط أخير معدّل
                                </span>
                              )}
                            </td>

                            <td className="py-2.5 px-3 whitespace-nowrap tabular-nums">
                              <div dir="ltr" className="font-semibold">
                                {row.item.dueDate}
                              </div>
                              {row.daysOverdue > 0 && (
                                <div className="text-[10px] font-bold text-rose-600">
                                  متأخر {row.daysOverdue} يوم
                                </div>
                              )}
                            </td>

                            {/* Installment Amount + Paid & Remaining breakdown underneath */}
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <div className="font-black text-sm text-slate-900 dark:text-slate-100 tabular-nums">
                                {formatMoney(row.item.amount)}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] tabular-nums font-bold">
                                <span className="text-emerald-700 dark:text-emerald-400">
                                  مدفوع: {formatMoney(row.item.paidAmount)}
                                </span>
                                <span className={row.remaining > 0.0009 ? 'text-rose-600' : 'text-slate-400'}>
                                  متبقي: {formatMoney(row.remaining)}
                                </span>
                              </div>
                              {row.voucherNumber && (
                                <div className="mt-0.5 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-sky-800 dark:text-sky-300 font-mono text-[10px] font-bold">
                                  <Receipt className="w-2.5 h-2.5" />
                                  <span>{row.voucherNumber}</span>
                                </div>
                              )}
                            </td>

                            {/* Editable Amount To Pay Now (defaults to full remaining; lower => partial payment) */}
                            <td className="py-2.5 px-3">
                              {isPayable && canCollect ? (
                                <div className="space-y-1">
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="number"
                                      min="0"
                                      max={row.remaining}
                                      step="any"
                                      value={valStr}
                                      onChange={(e) => {
                                        const v = e.target.value;
                                        setCollectPayAmounts((prev) => ({ ...prev, [row.key]: v }));
                                      }}
                                      className={`w-28 rounded-lg border px-2 py-1.5 font-extrabold tabular-nums text-xs focus:outline-none focus:ring-2 ${
                                        isInvalidInput
                                          ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/30 text-rose-700 focus:ring-rose-500'
                                          : isPartialInput
                                          ? 'border-amber-500 bg-amber-50/80 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 focus:ring-amber-500'
                                          : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:ring-teal-600'
                                      }`}
                                    />
                                    {isEdited && (
                                      <button
                                        type="button"
                                        title="استعادة كامل المتبقي"
                                        onClick={() =>
                                          setCollectPayAmounts((prev) => {
                                            const next = { ...prev };
                                            delete next[row.key];
                                            return next;
                                          })
                                        }
                                        className="p-1 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-500 hover:text-slate-800"
                                      >
                                        <RotateCcw className="w-3 h-3" />
                                      </button>
                                    )}
                                  </div>
                                  {isInvalidInput ? (
                                    <div className="text-[10px] font-bold text-rose-600">
                                      الحد الأقصى {formatMoney(row.remaining)}
                                    </div>
                                  ) : isPartialInput ? (
                                    <div className="text-[10px] font-bold text-amber-700 dark:text-amber-300 tabular-nums">
                                      دفع جزئي · يتبقى {formatMoney(afterThisRem)}{' '}
                                      {row.voucherNumber ? `(${row.voucherNumber})` : '(بنفس السند)'}
                                    </div>
                                  ) : (
                                    <div className="text-[10px] text-slate-400">
                                      {row.voucherNumber ? `استكمال سند ${row.voucherNumber}` : 'سداد كامل القسط'}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                                  مسدد بالكامل
                                </span>
                              )}
                            </td>

                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span
                                className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${STATUS_BADGE[row.status].cls}`}
                              >
                                {STATUS_BADGE[row.status].label}
                              </span>
                            </td>

                            <td className="py-2.5 px-3 text-center print:hidden">
                              <div className="flex items-center justify-center gap-1 flex-wrap">
                                {isPayable && canCollect && (
                                  <button
                                    type="button"
                                    disabled={isInvalidInput}
                                    onClick={() => handleCollectSingleInline(row)}
                                    className="px-2.5 py-1 rounded-lg bg-teal-700 text-white text-[10.5px] font-bold hover:bg-teal-800 disabled:opacity-40 whitespace-nowrap"
                                  >
                                    {isPartialInput ? 'دفع جزئي' : 'دفع'}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleOpenPrint(row.plan.id, 'single_receipt', row.item.number)
                                  }
                                  className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-[10.5px] font-bold hover:bg-slate-50 dark:hover:bg-slate-800"
                                >
                                  إيصال
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleOpenPrint(row.plan.id, 'schedule')}
                                  className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-[10.5px] font-bold hover:bg-slate-50 dark:hover:bg-slate-800"
                                >
                                  الجدول
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                  {allCollectRows.length > 0 && (
                    <tfoot className="bg-slate-50 dark:bg-slate-950/70 border-t border-slate-200 dark:border-slate-800 font-extrabold">
                      <tr>
                        <td colSpan={5} className="py-2.5 px-3">
                          الإجمالي المعروض ({allCollectRows.length} قسط · قابل للتحصيل {selectableRows.length})
                        </td>
                        <td className="py-2.5 px-3 tabular-nums">
                          <div className="text-rose-600">متبقي: {formatMoney(totalFilteredRemaining)}</div>
                        </td>
                        <td className="py-2.5 px-3 tabular-nums text-teal-700 dark:text-teal-300">
                          {selectedRows.length > 0
                            ? `المحدد: ${formatMoney(selectedTotalAmount)}`
                            : formatMoney(totalFilteredRemaining)}
                        </td>
                        <td colSpan={2} />
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ================================================================= */}
      {/* 3. CREATE PLAN FROM EXISTING UNPAID/PARTIAL INVOICE               */}
      {/* ================================================================= */}
      {page === 'create' && (
        <form
          onSubmit={handleCreatePlanSubmit}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-5 text-xs max-w-4xl"
        >
          <div>
            <SearchablePicker
              label="اختر فاتورة المبيعات (غير مسددة بالكامل ومرتبطة بعميل)"
              required
              value={createInvoiceId}
              onChange={(id) => {
                setCreateInvoiceId(id);
                const inv = eligibleInvoices.find((x) => x.id === id);
                if (inv) {
                  setCreateDownPayment(String(inv.collectedAmount || 0));
                  const rem = Math.max(0, inv.netTotal - (inv.collectedAmount || 0));
                  setCreateInstAmount(String(roundMoney(rem / 12, decimals)));
                  setCreateRepId(inv.salesRepId || '');
                }
              }}
              options={eligibleInvoices.map((inv) => ({
                value: inv.id,
                label: `${inv.invoiceNumber} — ${inv.customerName || 'عميل'}`,
                sublabel: `الصافي ${formatMoney(inv.netTotal)} · محصّل ${formatMoney(inv.collectedAmount || 0)} · متبقي ${formatMoney(inv.netTotal - Number(inv.collectedAmount || 0))}`,
                badge: (inv.invoiceDate || inv.createdAt).slice(0, 10),
                keywords: `${inv.invoiceNumber} ${inv.customerName || ''}`,
              }))}
              placeholder="ابحث برقم الفاتورة أو اسم العميل..."
            />
            {eligibleInvoices.length === 0 && (
              <p className="text-[11px] text-amber-600 mt-1.5">
                لا توجد فواتير مبيعات آجلة أو مسددة جزئياً بدون خطة تقسيط حالياً. يمكنك إصدار فاتورة تقسيط مباشرة من صفحة «فاتورة تقسيط جديدة».
              </p>
            )}
          </div>

          {selectedCreateInvoice && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block mb-1 font-bold">إجمالي المقدم</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={createDownPayment}
                    onChange={(e) => setCreateDownPayment(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-bold tabular-nums"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-bold">قناة المقدم الإضافي</label>
                  <select
                    value={createDpChannel}
                    onChange={(e) => setCreateDpChannel(e.target.value as 'cash' | 'bank')}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
                  >
                    <option value="cash">نقداً (صندوق 120101)</option>
                    <option value="bank">بنك / شبكة (120201)</option>
                  </select>
                </div>
                <div>
                  <label className="block mb-1 font-bold">عدد الأقساط</label>
                  <input
                    type="number"
                    min="1"
                    max="120"
                    value={createCount}
                    onChange={(e) => setCreateCount(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-bold tabular-nums"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-bold">قيمة القسط الواحد</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={createInstAmount}
                    onChange={(e) => setCreateInstAmount(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-bold tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block mb-1 font-bold">تاريخ أول قسط *</label>
                  <input
                    type="date"
                    value={createFirstDueDate}
                    onChange={(e) => setCreateFirstDueDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
                  />
                </div>
                <SearchablePicker
                  label="المندوب المسؤول"
                  value={createRepId}
                  onChange={(val) => setCreateRepId(val)}
                  options={salesReps.map((r) => ({
                    value: r.id,
                    label: r.name,
                    badge: r.code,
                  }))}
                  placeholder="ابحث عن المندوب..."
                />
                <div>
                  <label className="block mb-1 font-bold">ملاحظات</label>
                  <input
                    type="text"
                    value={createNotes}
                    onChange={(e) => setCreateNotes(e.target.value)}
                    placeholder="ملاحظات اختيارية على الخطة..."
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>
              </div>

              {createPreview &&
                (createPreview.valid ? (
                  <div className="rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50/30 dark:bg-teal-950/20 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-extrabold text-teal-900 dark:text-teal-200">
                        معاينة الجدول — المبلغ المقسّط: {formatMoney(createPreview.financedAmount)}
                      </div>
                      <div className="text-[11px] font-bold tabular-nums text-slate-600 dark:text-slate-300">
                        {createPreview.installments.length > 1
                          ? `${createPreview.installments.length - 1} قسط × ${formatMoney(
                              createPreview.baseInstallmentAmount
                            )} + القسط الأخير ${formatMoney(createPreview.lastInstallmentAmount)}`
                          : `قسط وحيد: ${formatMoney(createPreview.lastInstallmentAmount)}`}
                      </div>
                    </div>
                    {createPreview.differenceOnLast !== 0 && (
                      <div
                        className={`text-xs font-bold px-3 py-2 rounded-lg ${
                          createPreview.differenceOnLast < 0
                            ? 'bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300'
                            : 'bg-sky-100 text-sky-900 dark:bg-sky-950/60 dark:text-sky-300'
                        }`}
                      >
                        {createPreview.differenceOnLast < 0
                          ? `يوجد عجز قدره ${formatMoney(Math.abs(createPreview.differenceOnLast))} تم خصمه من القسط الأخير ليصبح ${formatMoney(createPreview.lastInstallmentAmount)}.`
                          : `توجد زيادة قدرها ${formatMoney(createPreview.differenceOnLast)} تمت إضافتها على القسط الأخير ليصبح ${formatMoney(createPreview.lastInstallmentAmount)}.`}
                      </div>
                    )}
                    <div className="max-h-60 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50 dark:bg-slate-800 sticky top-0">
                          <tr>
                            <th className="py-2 px-3 text-right">تسلسل القسط</th>
                            <th className="py-2 px-3 text-right">تاريخ الاستحقاق</th>
                            <th className="py-2 px-3 text-left">قيمة القسط</th>
                          </tr>
                        </thead>
                        <tbody>
                          {createPreview.installments.map((it) => (
                            <tr
                              key={it.number}
                              className={`border-t border-slate-100 dark:border-slate-800 ${
                                it.isLastAdjusted ? 'bg-amber-50/70 dark:bg-amber-950/20 font-bold' : ''
                              }`}
                            >
                              <td className="py-2 px-3">
                                {getInstallmentSequenceLabel(
                                  it.number,
                                  createPreview.installments.length
                                )}
                                {it.isLastAdjusted ? ' (قسط أخير معدّل)' : ''}
                              </td>
                              <td className="py-2 px-3 tabular-nums" dir="ltr">
                                {it.dueDate}
                              </td>
                              <td className="py-2 px-3 text-left font-bold tabular-nums">
                                {formatMoney(it.amount)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : (
                  <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-bold">
                    {createPreview.error}
                  </div>
                ))}

              <button
                type="submit"
                disabled={!createPreview?.valid}
                className="px-6 py-2.5 rounded-xl bg-teal-700 text-white font-bold text-sm hover:bg-teal-800 disabled:opacity-45"
              >
                اعتماد وإنشاء خطة التقسيط
              </button>
            </>
          )}
        </form>
      )}

      {/* ================================================================= */}
      {/* 4. OVERDUE REPORT WITH AGING BUCKETS                              */}
      {/* ================================================================= */}
      {page === 'overdue' && (() => {
        const rows = reports.overdueItems.filter((r) => {
          if (selectedCustomerFilter !== 'all' && r.customerId !== selectedCustomerFilter) return false;
          if (selectedRepFilter !== 'all') {
            const key = r.salesRepId || '__unassigned__';
            if (key !== selectedRepFilter) return false;
          }
          if (agingBucketFilter === '1-30' && r.daysOverdue > 30) return false;
          if (agingBucketFilter === '31-60' && (r.daysOverdue <= 30 || r.daysOverdue > 60)) return false;
          if (agingBucketFilter === '61-90' && (r.daysOverdue <= 60 || r.daysOverdue > 90)) return false;
          if (agingBucketFilter === '90+' && r.daysOverdue <= 90) return false;
          return matchesSearch([r.customerName, r.invoiceNumber, r.planNumber, r.salesRepName, r.customerPhone]);
        });
        const totalRemaining = rows.reduce((s, r) => s + r.remaining, 0);
        return (
          <div className="space-y-4">
            {/* Aging Bucket Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              {(
                [
                  { key: '1-30', label: 'تأخير 1 – 30 يوم', cls: 'border-amber-200 dark:border-amber-900 bg-amber-50/60 dark:bg-amber-950/20 text-amber-800 dark:text-amber-300' },
                  { key: '31-60', label: 'تأخير 31 – 60 يوم', cls: 'border-orange-200 dark:border-orange-900 bg-orange-50/60 dark:bg-orange-950/20 text-orange-800 dark:text-orange-300' },
                  { key: '61-90', label: 'تأخير 61 – 90 يوم', cls: 'border-rose-200 dark:border-rose-900 bg-rose-50/60 dark:bg-rose-950/20 text-rose-800 dark:text-rose-300' },
                  { key: '90+', label: 'تأخير أكثر من 90 يوم', cls: 'border-red-300 dark:border-red-900 bg-red-100/70 dark:bg-red-950/40 text-red-900 dark:text-red-300' },
                ] as const
              ).map((b) => {
                const active = agingBucketFilter === b.key;
                return (
                  <button
                    key={b.key}
                    type="button"
                    onClick={() => setAgingBucketFilter(active ? 'all' : b.key)}
                    className={`p-3.5 rounded-2xl border text-right transition-all ${b.cls} ${
                      active ? 'ring-2 ring-teal-600' : ''
                    }`}
                  >
                    <div className="font-bold text-[11px]">{b.label}</div>
                    <div className="text-lg font-extrabold tabular-nums mt-1">
                      {formatMoney(agingStats[b.key].amount)}
                    </div>
                    <div className="text-[11px] opacity-80">{agingStats[b.key].count} قسط متأخر</div>
                  </button>
                );
              })}
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
              <div className="p-4 border-b border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end print:hidden">
                <div className="md:col-span-4 relative">
                  <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="بحث بالعميل، الفاتورة أو المندوب..."
                    className="w-full pr-9 pl-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
                <div className="md:col-span-3">
                  <SearchablePicker
                    value={selectedCustomerFilter}
                    onChange={(val) => setSelectedCustomerFilter(val || 'all')}
                    options={customerFilterOptions}
                    placeholder="العميل..."
                    clearable={false}
                  />
                </div>
                <div className="md:col-span-3">
                  <SearchablePicker
                    value={selectedRepFilter}
                    onChange={(val) => setSelectedRepFilter(val || 'all')}
                    options={repFilterOptions}
                    placeholder="المندوب..."
                    clearable={false}
                  />
                </div>
                <div className="md:col-span-2 flex justify-end">
                  <button
                    type="button"
                    onClick={() =>
                      exportCsv(
                        'overdue-installments.csv',
                        ['الخطة', 'الفاتورة', 'العميل', 'الهاتف', 'المندوب', 'القسط', 'الاستحقاق', 'أيام التأخير', 'القيمة', 'المدفوع', 'المتبقي'],
                        rows.map((r) => [r.planNumber, r.invoiceNumber, r.customerName, r.customerPhone || '', r.salesRepName || '', r.sequenceLabel, r.dueDate, r.daysOverdue, r.amount, r.paidAmount, r.remaining])
                      )
                    }
                    className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold inline-flex items-center gap-1"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>تصدير CSV</span>
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-rose-50 dark:bg-rose-950/30 border-b border-rose-200 dark:border-rose-900">
                    <tr>
                      <th className="py-2.5 px-3 text-right">العميل / الفاتورة</th>
                      <th className="py-2.5 px-3 text-right">المندوب</th>
                      <th className="py-2.5 px-3 text-right">التسلسل</th>
                      <th className="py-2.5 px-3 text-right">الاستحقاق</th>
                      <th className="py-2.5 px-3 text-right">التأخير</th>
                      <th className="py-2.5 px-3 text-right">المتبقي</th>
                      <th className="py-2.5 px-3 text-center print:hidden">إجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {rows.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-10 text-center text-slate-500">
                          <AlertTriangle className="w-6 h-6 mx-auto mb-2 text-emerald-500" />
                          لا توجد أقساط متأخرة مطابقة للفلتر!
                        </td>
                      </tr>
                    ) : (
                      rows.map((r) => {
                        const rowPlan = geoScopedPlans.find((p) => p.id === r.planId);
                        const rowGeo = rowPlan ? resolvePlanGeo(rowPlan) : null;
                        const rowGeoStr = rowGeo ? formatGeoPath(rowGeo) : '';
                        return (
                        <tr key={`${r.planId}-${r.installmentNumber}`}>
                          <td className="py-2.5 px-3">
                            <div className="font-bold">{r.customerName}</div>
                            <div className="text-[11px] text-slate-500">
                              {r.planNumber} · {r.invoiceNumber}
                            </div>
                            {rowGeoStr && (
                              <div className="text-[10.5px] text-teal-700 dark:text-teal-400">
                                {rowGeoStr}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3">{r.salesRepName}</td>
                          <td className="py-2.5 px-3 font-bold">{r.sequenceLabel}</td>
                          <td className="py-2.5 px-3 tabular-nums" dir="ltr">
                            {r.dueDate}
                          </td>
                          <td className="py-2.5 px-3 font-bold text-rose-600 tabular-nums">
                            {r.daysOverdue} يوم
                          </td>
                          <td className="py-2.5 px-3 font-extrabold text-rose-600 tabular-nums">
                            {formatMoney(r.remaining)}
                          </td>
                          <td className="py-2.5 px-3 print:hidden">
                            <div className="flex items-center justify-center gap-1 flex-wrap">
                              {canCollect && (
                                <button
                                  type="button"
                                  onClick={() => openPayModalFor(r.planId, r.installmentNumber)}
                                  className="px-2.5 py-1 rounded-lg bg-teal-700 text-white text-[11px] font-bold"
                                >
                                  دفع (سند قبض)
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleOpenPrint(r.planId, 'schedule')}
                                className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-bold"
                              >
                                الجدول
                              </button>
                              <a
                                href={buildWhatsAppShareUrl(
                                  r.customerPhone,
                                  `تذكير ودي من ${currentTenant.name}: القسط المتأخر (${r.sequenceLabel}) لفاتورة ${r.invoiceNumber} بمبلغ ${formatMoney(r.remaining)} كان مستحقاً بتاريخ ${r.dueDate}.`
                                )}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="px-2 py-1 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-700 text-[11px] font-bold inline-flex items-center gap-1"
                              >
                                <Share2 className="w-3 h-3" />
                                <span>واتساب</span>
                              </a>
                            </div>
                          </td>
                        </tr>
                        );
                      })
                    )}
                  </tbody>
                  {rows.length > 0 && (
                    <tfoot className="bg-rose-50/70 dark:bg-rose-950/20 border-t border-rose-200 dark:border-rose-900 font-extrabold">
                      <tr>
                        <td colSpan={5} className="py-2.5 px-3">
                          الإجمالي ({rows.length} قسط متأخر)
                        </td>
                        <td className="py-2.5 px-3 text-rose-700 dark:text-rose-400 tabular-nums">
                          {formatMoney(totalRemaining)}
                        </td>
                        <td className="print:hidden" />
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ================================================================= */}
      {/* 5. PAID INSTALLMENTS REPORT                                       */}
      {/* ================================================================= */}
      {page === 'paid' && (() => {
        const rows = reports.paidItems.filter((r) => {
          if (selectedCustomerFilter !== 'all' && r.customerId !== selectedCustomerFilter) return false;
          if (selectedRepFilter !== 'all') {
            const key = r.salesRepId || '__unassigned__';
            if (key !== selectedRepFilter) return false;
          }
          return matchesSearch([r.customerName, r.invoiceNumber, r.planNumber, r.salesRepName]);
        });
        const totalPaid = rows.reduce((s, r) => s + r.paidAmount, 0);
        return (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end print:hidden">
              <div className="md:col-span-4 relative">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="بحث بالعميل، الفاتورة أو المندوب..."
                  className="w-full pr-9 pl-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
              <div className="md:col-span-3">
                <SearchablePicker
                  value={selectedCustomerFilter}
                  onChange={(val) => setSelectedCustomerFilter(val || 'all')}
                  options={customerFilterOptions}
                  placeholder="العميل..."
                  clearable={false}
                />
              </div>
              <div className="md:col-span-3">
                <SearchablePicker
                  value={selectedRepFilter}
                  onChange={(val) => setSelectedRepFilter(val || 'all')}
                  options={repFilterOptions}
                  placeholder="المندوب..."
                  clearable={false}
                />
              </div>
              <div className="md:col-span-2 flex justify-end">
                <button
                  type="button"
                  onClick={() =>
                    exportCsv(
                      'paid-installments.csv',
                      ['الخطة', 'الفاتورة', 'العميل', 'المندوب', 'القسط', 'الاستحقاق', 'تاريخ السداد', 'المبلغ المدفوع'],
                      rows.map((r) => [r.planNumber, r.invoiceNumber, r.customerName, r.salesRepName || '', r.sequenceLabel, r.dueDate, r.paidAt ? r.paidAt.slice(0, 10) : '', r.paidAmount])
                    )
                  }
                  className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold inline-flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>CSV</span>
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-emerald-50 dark:bg-emerald-950/30 border-b border-emerald-200 dark:border-emerald-900">
                  <tr>
                    <th className="py-2.5 px-3 text-right">العميل / الفاتورة</th>
                    <th className="py-2.5 px-3 text-right">المندوب</th>
                    <th className="py-2.5 px-3 text-right">التسلسل</th>
                    <th className="py-2.5 px-3 text-right">الاستحقاق</th>
                    <th className="py-2.5 px-3 text-right">تاريخ السداد</th>
                    <th className="py-2.5 px-3 text-right">المبلغ المدفوع</th>
                    <th className="py-2.5 px-3 text-center print:hidden">إيصال</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-500">
                        لا توجد أقساط مدفوعة حتى الآن.
                      </td>
                    </tr>
                  ) : (
                    rows.map((r) => (
                      <tr key={`${r.planId}-${r.installmentNumber}`}>
                        <td className="py-2.5 px-3">
                          <div className="font-bold">{r.customerName}</div>
                          <div className="text-[11px] text-slate-500">
                            {r.planNumber} · {r.invoiceNumber}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">{r.salesRepName}</td>
                        <td className="py-2.5 px-3 font-bold">{r.sequenceLabel}</td>
                        <td className="py-2.5 px-3 tabular-nums" dir="ltr">
                          {r.dueDate}
                        </td>
                        <td className="py-2.5 px-3 tabular-nums" dir="ltr">
                          {r.paidAt ? r.paidAt.slice(0, 10) : '—'}
                        </td>
                        <td className="py-2.5 px-3 font-extrabold text-emerald-700 dark:text-emerald-400 tabular-nums">
                          {formatMoney(r.paidAmount)}
                        </td>
                        <td className="py-2.5 px-3 text-center print:hidden">
                          <button
                            type="button"
                            onClick={() =>
                              handleOpenPrint(r.planId, 'single_receipt', r.installmentNumber)
                            }
                            className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-bold"
                          >
                            طباعة الإيصال
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                {rows.length > 0 && (
                  <tfoot className="bg-emerald-50/70 dark:bg-emerald-950/20 border-t border-emerald-200 dark:border-emerald-900 font-extrabold">
                    <tr>
                      <td colSpan={5} className="py-2.5 px-3">
                        الإجمالي المحصّل ({rows.length} قسط مدفوع)
                      </td>
                      <td className="py-2.5 px-3 text-emerald-800 dark:text-emerald-400 tabular-nums">
                        {formatMoney(totalPaid)}
                      </td>
                      <td className="print:hidden" />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        );
      })()}

      {/* ================================================================= */}
      {/* 6. DUE THIS MONTH REPORT                                          */}
      {/* ================================================================= */}
      {page === 'due_month' && (() => {
        const rows = reports.dueMonthItems.filter((r) => {
          if (selectedCustomerFilter !== 'all' && r.customerId !== selectedCustomerFilter) return false;
          if (selectedRepFilter !== 'all') {
            const key = r.salesRepId || '__unassigned__';
            if (key !== selectedRepFilter) return false;
          }
          return matchesSearch([r.customerName, r.invoiceNumber, r.planNumber, r.salesRepName]);
        });
        const totalAmt = rows.reduce((s, r) => s + r.amount, 0);
        const totalRem = rows.reduce((s, r) => s + r.remaining, 0);
        return (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end print:hidden">
              <div className="md:col-span-2 flex items-center gap-1.5">
                <Calendar className="w-4 h-4 text-teal-600 shrink-0" />
                <input
                  type="month"
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-bold tabular-nums"
                />
              </div>
              <div className="md:col-span-3">
                <SearchablePicker
                  value={selectedCustomerFilter}
                  onChange={(val) => setSelectedCustomerFilter(val || 'all')}
                  options={customerFilterOptions}
                  placeholder="العميل..."
                  clearable={false}
                />
              </div>
              <div className="md:col-span-3">
                <SearchablePicker
                  value={selectedRepFilter}
                  onChange={(val) => setSelectedRepFilter(val || 'all')}
                  options={repFilterOptions}
                  placeholder="المندوب..."
                  clearable={false}
                />
              </div>
              <div className="md:col-span-2">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="بحث..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
              <div className="md:col-span-2 flex justify-end">
                <button
                  type="button"
                  onClick={() =>
                    exportCsv(
                      `due-installments-${selectedMonth}.csv`,
                      ['الخطة', 'الفاتورة', 'العميل', 'المندوب', 'القسط', 'الاستحقاق', 'القيمة', 'المدفوع', 'المتبقي', 'الحالة'],
                      rows.map((r) => [r.planNumber, r.invoiceNumber, r.customerName, r.salesRepName || '', r.sequenceLabel, r.dueDate, r.amount, r.paidAmount, r.remaining, STATUS_BADGE[r.computedStatus].label])
                    )
                  }
                  className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold inline-flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>CSV</span>
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3 text-right">العميل / الفاتورة</th>
                    <th className="py-2.5 px-3 text-right">المندوب</th>
                    <th className="py-2.5 px-3 text-right">التسلسل</th>
                    <th className="py-2.5 px-3 text-right">الاستحقاق</th>
                    <th className="py-2.5 px-3 text-right">القيمة</th>
                    <th className="py-2.5 px-3 text-right">المتبقي</th>
                    <th className="py-2.5 px-3 text-right">الحالة</th>
                    <th className="py-2.5 px-3 text-center print:hidden">إجراء</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-slate-500">
                        لا توجد أقساط مستحقة في شهر {selectedMonth}.
                      </td>
                    </tr>
                  ) : (
                    rows.map((r) => (
                      <tr key={`${r.planId}-${r.installmentNumber}`}>
                        <td className="py-2.5 px-3">
                          <div className="font-bold">{r.customerName}</div>
                          <div className="text-[11px] text-slate-500">
                            {r.planNumber} · {r.invoiceNumber}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">{r.salesRepName}</td>
                        <td className="py-2.5 px-3 font-bold">{r.sequenceLabel}</td>
                        <td className="py-2.5 px-3 tabular-nums" dir="ltr">
                          {r.dueDate}
                        </td>
                        <td className="py-2.5 px-3 tabular-nums font-bold">
                          {formatMoney(r.amount)}
                        </td>
                        <td className="py-2.5 px-3 tabular-nums font-bold text-rose-600">
                          {formatMoney(r.remaining)}
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${STATUS_BADGE[r.computedStatus].cls}`}
                          >
                            {STATUS_BADGE[r.computedStatus].label}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-center print:hidden">
                          {r.remaining > 0.0009 && canCollect ? (
                            <button
                              type="button"
                              onClick={() => openPayModalFor(r.planId, r.installmentNumber)}
                              className="px-2.5 py-1 rounded-lg bg-teal-700 text-white text-[11px] font-bold"
                            >
                              دفع (سند قبض)
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                handleOpenPrint(r.planId, 'single_receipt', r.installmentNumber)
                              }
                              className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-bold"
                            >
                              إيصال
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                {rows.length > 0 && (
                  <tfoot className="bg-slate-50 dark:bg-slate-950/70 border-t border-slate-200 dark:border-slate-800 font-extrabold">
                    <tr>
                      <td colSpan={4} className="py-2.5 px-3">
                        الإجمالي ({rows.length} قسط في شهر {selectedMonth})
                      </td>
                      <td className="py-2.5 px-3 tabular-nums">{formatMoney(totalAmt)}</td>
                      <td className="py-2.5 px-3 tabular-nums text-rose-600">{formatMoney(totalRem)}</td>
                      <td colSpan={2} />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        );
      })()}

      {/* ================================================================= */}
      {/* 7. SALES REP SUMMARY REPORT                                       */}
      {/* ================================================================= */}
      {page === 'rep_summary' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between print:hidden">
            <div className="flex items-center gap-2 text-xs font-bold">
              <Users className="w-4 h-4 text-teal-600" />
              <span>ملخص المناديب والأقساط ({reports.repSummaries.length})</span>
            </div>
            <button
              type="button"
              onClick={() =>
                exportCsv(
                  'sales-rep-installments-summary.csv',
                  [
                    'المندوب',
                    'عدد الخطط',
                    'المقدمات',
                    'إجمالي المقسّط',
                    'المحصل',
                    'المتبقي',
                    'المتأخر',
                    'عدد الأقساط المتأخرة',
                    'نسبة التحصيل %',
                    'عمولة بيع المنتجات (ثابتة)',
                    'نسبة عمولة التحصيل %',
                    'عمولة التحصيل',
                    'إجمالي عمولة المندوب',
                  ],
                  reports.repSummaries.map((r) => [
                    r.repName,
                    r.plansCount,
                    r.totalDownPayments,
                    r.totalFinanced,
                    r.collectedAmount,
                    r.remainingAmount,
                    r.overdueAmount,
                    r.overdueInstallmentsCount,
                    r.collectionRate,
                    r.fixedProductCommission,
                    r.collectionCommissionRate,
                    r.collectionCommissionEarned,
                    r.totalCommissionEarned,
                  ])
                )
              }
              className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold inline-flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-3 px-3 text-right">المندوب</th>
                  <th className="py-3 px-3 text-right">الخطط</th>
                  <th className="py-3 px-3 text-right">إجمالي المقسّط</th>
                  <th className="py-3 px-3 text-right">الأقساط المدفوعة</th>
                  <th className="py-3 px-3 text-right">المحصّل</th>
                  <th className="py-3 px-3 text-right">المتبقي</th>
                  <th className="py-3 px-3 text-right">المتأخر</th>
                  <th className="py-3 px-3 text-right">نسبة التحصيل</th>
                  <th className="py-3 px-3 text-right">عمولة بيع المنتجات</th>
                  <th className="py-3 px-3 text-right">عمولة التحصيل</th>
                  <th className="py-3 px-3 text-right">إجمالي العمولة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {reports.repSummaries.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="py-10 text-center text-slate-500">
                      لا توجد بيانات أقساط مرتبطة بمناديب حالياً.
                    </td>
                  </tr>
                ) : (
                  reports.repSummaries.map((r) => (
                    <tr key={r.repKey}>
                      <td className="py-3 px-3 font-bold">{r.repName}</td>
                      <td className="py-3 px-3 tabular-nums">{r.plansCount}</td>
                      <td className="py-3 px-3 tabular-nums font-bold">
                        {formatMoney(r.totalFinanced)}
                      </td>
                      <td className="py-3 px-3 tabular-nums">
                        {r.paidInstallmentsCount} / {r.totalInstallmentsCount}
                      </td>
                      <td className="py-3 px-3 tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                        {formatMoney(r.collectedAmount)}
                      </td>
                      <td className="py-3 px-3 tabular-nums font-bold">
                        {formatMoney(r.remainingAmount)}
                      </td>
                      <td className="py-3 px-3 tabular-nums font-bold text-rose-600">
                        {formatMoney(r.overdueAmount)} ({r.overdueInstallmentsCount})
                      </td>
                      <td className="py-3 px-3 tabular-nums font-extrabold text-teal-700 dark:text-teal-400">
                        {r.collectionRate.toFixed(1)}%
                      </td>
                      <td className="py-3 px-3 tabular-nums font-bold text-indigo-700 dark:text-indigo-300">
                        {formatMoney(r.fixedProductCommission)}
                      </td>
                      <td className="py-3 px-3 tabular-nums font-bold text-teal-700 dark:text-teal-300">
                        {formatMoney(r.collectionCommissionEarned)}
                        <span className="text-[10px] text-slate-400 font-normal mr-1">
                          ({r.collectionCommissionRate}%)
                        </span>
                      </td>
                      <td className="py-3 px-3 tabular-nums font-extrabold text-indigo-800 dark:text-indigo-200">
                        {formatMoney(r.totalCommissionEarned)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {reports.repSummaries.length > 0 && (
                <tfoot className="bg-slate-50 dark:bg-slate-950/70 border-t border-slate-200 dark:border-slate-800 font-extrabold">
                  <tr>
                    <td className="py-2.5 px-3">الإجمالي</td>
                    <td className="py-2.5 px-3 tabular-nums">
                      {reports.repSummaries.reduce((s, r) => s + r.plansCount, 0)}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums">
                      {formatMoney(reports.repSummaries.reduce((s, r) => s + r.totalFinanced, 0))}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums">
                      {reports.repSummaries.reduce((s, r) => s + r.paidInstallmentsCount, 0)} /{' '}
                      {reports.repSummaries.reduce((s, r) => s + r.totalInstallmentsCount, 0)}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatMoney(reports.repSummaries.reduce((s, r) => s + r.collectedAmount, 0))}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums">
                      {formatMoney(reports.repSummaries.reduce((s, r) => s + r.remainingAmount, 0))}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums text-rose-600">
                      {formatMoney(reports.repSummaries.reduce((s, r) => s + r.overdueAmount, 0))}
                    </td>
                    <td />
                    <td className="py-2.5 px-3 tabular-nums text-indigo-700 dark:text-indigo-300">
                      {formatMoney(reports.repSummaries.reduce((s, r) => s + r.fixedProductCommission, 0))}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums text-teal-700 dark:text-teal-300">
                      {formatMoney(reports.repSummaries.reduce((s, r) => s + r.collectionCommissionEarned, 0))}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums text-indigo-800 dark:text-indigo-200">
                      {formatMoney(reports.repSummaries.reduce((s, r) => s + r.totalCommissionEarned, 0))}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* 8. SALES REP OVERDUE REPORT                                       */}
      {/* ================================================================= */}
      {page === 'rep_overdue' && (() => {
        const rows = reports.repOverdueItems.filter((r) => {
          if (selectedRepFilter !== 'all') {
            const key = r.salesRepId || '__unassigned__';
            if (key !== selectedRepFilter) return false;
          }
          if (selectedCustomerFilter !== 'all' && r.customerId !== selectedCustomerFilter) return false;
          return matchesSearch([r.customerName, r.invoiceNumber, r.planNumber, r.salesRepName]);
        });
        return (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end print:hidden">
              <div className="md:col-span-3">
                <SearchablePicker
                  value={selectedRepFilter}
                  onChange={(val) => setSelectedRepFilter(val || 'all')}
                  options={repFilterOptions}
                  placeholder="تصفية بالمندوب..."
                  clearable={false}
                />
              </div>
              <div className="md:col-span-3">
                <SearchablePicker
                  value={selectedCustomerFilter}
                  onChange={(val) => setSelectedCustomerFilter(val || 'all')}
                  options={customerFilterOptions}
                  placeholder="تصفية بالعميل..."
                  clearable={false}
                />
              </div>
              <div className="md:col-span-4">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="بحث..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
              <div className="md:col-span-2 flex justify-end">
                <button
                  type="button"
                  onClick={() =>
                    exportCsv(
                      'sales-rep-overdue-installments.csv',
                      ['المندوب', 'العميل', 'الفاتورة', 'القسط', 'الاستحقاق', 'أيام التأخير', 'المتبقي'],
                      rows.map((r) => [r.salesRepName || '', r.customerName, r.invoiceNumber, r.sequenceLabel, r.dueDate, r.daysOverdue, r.remaining])
                    )
                  }
                  className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold inline-flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>CSV</span>
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-rose-50 dark:bg-rose-950/30 border-b border-rose-200 dark:border-rose-900">
                  <tr>
                    <th className="py-2.5 px-3 text-right">المندوب</th>
                    <th className="py-2.5 px-3 text-right">العميل / الفاتورة</th>
                    <th className="py-2.5 px-3 text-right">القسط</th>
                    <th className="py-2.5 px-3 text-right">الاستحقاق</th>
                    <th className="py-2.5 px-3 text-right">أيام التأخير</th>
                    <th className="py-2.5 px-3 text-right">المبلغ المتأخر</th>
                    <th className="py-2.5 px-3 text-center print:hidden">إجراء</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-500">
                        لا توجد أقساط متأخرة مطابقة للفلتر المحدد.
                      </td>
                    </tr>
                  ) : (
                    rows.map((r) => (
                      <tr key={`${r.planId}-${r.installmentNumber}`}>
                        <td className="py-2.5 px-3 font-bold">{r.salesRepName}</td>
                        <td className="py-2.5 px-3">
                          <div className="font-bold">{r.customerName}</div>
                          <div className="text-[11px] text-slate-500">{r.invoiceNumber}</div>
                        </td>
                        <td className="py-2.5 px-3 font-semibold">{r.sequenceLabel}</td>
                        <td className="py-2.5 px-3 tabular-nums" dir="ltr">
                          {r.dueDate}
                        </td>
                        <td className="py-2.5 px-3 font-bold text-rose-600 tabular-nums">
                          {r.daysOverdue} يوم
                        </td>
                        <td className="py-2.5 px-3 font-extrabold text-rose-600 tabular-nums">
                          {formatMoney(r.remaining)}
                        </td>
                        <td className="py-2.5 px-3 text-center print:hidden">
                          {canCollect && (
                            <button
                              type="button"
                              onClick={() => openPayModalFor(r.planId, r.installmentNumber)}
                              className="px-2.5 py-1 rounded-lg bg-teal-700 text-white text-[11px] font-bold"
                            >
                              دفع (سند قبض)
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                {rows.length > 0 && (
                  <tfoot className="bg-rose-50/70 dark:bg-rose-950/20 border-t border-rose-200 dark:border-rose-900 font-extrabold">
                    <tr>
                      <td colSpan={5} className="py-2.5 px-3">
                        الإجمالي ({rows.length} قسط متأخر)
                      </td>
                      <td className="py-2.5 px-3 text-rose-700 dark:text-rose-400 tabular-nums">
                        {formatMoney(rows.reduce((s, r) => s + r.remaining, 0))}
                      </td>
                      <td className="print:hidden" />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        );
      })()}

      {/* ================================================================= */}
      {/* 9. SALES REP COLLECTIONS REPORT                                   */}
      {/* ================================================================= */}
      {page === 'rep_collections' && (() => {
        const rows = reports.repCollections.filter((r) => {
          if (selectedRepFilter !== 'all') {
            const key = r.salesRepId || '__unassigned__';
            if (key !== selectedRepFilter) return false;
          }
          if (channelFilter !== 'all' && r.channel !== channelFilter) return false;
          return matchesSearch([r.customerName, r.invoiceNumber, r.planNumber, r.salesRepName, r.voucherNumber]);
        });
        const totalCash = rows.filter((r) => r.channel === 'cash').reduce((s, r) => s + r.amount, 0);
        const totalBank = rows.filter((r) => r.channel === 'bank').reduce((s, r) => s + r.amount, 0);
        const totalComm = rows.reduce((s, r) => s + r.commissionAmount, 0);
        return (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 print:hidden">
              <div className="flex items-center gap-2 flex-wrap">
                <UserCheck className="w-4 h-4 text-teal-600" />
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs tabular-nums"
                />
                <span className="text-xs text-slate-400">إلى</span>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs tabular-nums"
                />
                <div className="min-w-[180px]">
                  <SearchablePicker
                    value={selectedRepFilter}
                    onChange={(val) => setSelectedRepFilter(val || 'all')}
                    options={repFilterOptions}
                    placeholder="المندوب..."
                    clearable={false}
                  />
                </div>
                <select
                  value={channelFilter}
                  onChange={(e) => setChannelFilter(e.target.value as typeof channelFilter)}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs font-bold"
                >
                  <option value="all">نقدي + بنكي</option>
                  <option value="cash">نقدي فقط</option>
                  <option value="bank">بنكي فقط</option>
                </select>
              </div>
              <div className="flex items-center gap-3 text-xs font-bold tabular-nums flex-wrap">
                <span className="text-emerald-700 dark:text-emerald-400">
                  نقدي: {formatMoney(totalCash)}
                </span>
                <span className="text-sky-700 dark:text-sky-400">
                  بنكي: {formatMoney(totalBank)}
                </span>
                <span className="text-indigo-700 dark:text-indigo-300">
                  العمولات: {formatMoney(totalComm)}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    exportCsv(
                      `rep-collections-${dateFrom}-to-${dateTo}.csv`,
                      ['التاريخ', 'سند القبض', 'المندوب', 'العميل', 'الفاتورة', 'القسط', 'القناة', 'المبلغ', 'نسبة العمولة %', 'عمولة التحصيل', 'ملاحظات'],
                      rows.map((r) => [r.paidAt.slice(0, 10), r.voucherNumber || '', r.salesRepName, r.customerName, r.invoiceNumber, r.sequenceLabel, r.channel === 'cash' ? 'نقدي' : 'بنكي', r.amount, r.commissionRate, r.commissionAmount, r.notes || ''])
                    )
                  }
                  className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold inline-flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>CSV</span>
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3 text-right">التاريخ</th>
                    <th className="py-2.5 px-3 text-right">سند القبض</th>
                    <th className="py-2.5 px-3 text-right">المندوب</th>
                    <th className="py-2.5 px-3 text-right">العميل / الفاتورة</th>
                    <th className="py-2.5 px-3 text-right">القسط</th>
                    <th className="py-2.5 px-3 text-right">القناة</th>
                    <th className="py-2.5 px-3 text-right">المبلغ المحصّل</th>
                    <th className="py-2.5 px-3 text-right">نسبة العمولة</th>
                    <th className="py-2.5 px-3 text-right">عمولة التحصيل</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-slate-500">
                        لا توجد تحصيلات أقساط خلال الفترة المحددة.
                      </td>
                    </tr>
                  ) : (
                    rows.map((r) => (
                      <tr key={r.paymentId}>
                        <td className="py-2.5 px-3 tabular-nums" dir="ltr">
                          {r.paidAt.slice(0, 10)}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px]">
                          {r.voucherNumber || '—'}
                        </td>
                        <td className="py-2.5 px-3 font-bold">{r.salesRepName}</td>
                        <td className="py-2.5 px-3">
                          <div className="font-bold">{r.customerName}</div>
                          <div className="text-[11px] text-slate-500">{r.invoiceNumber}</div>
                        </td>
                        <td className="py-2.5 px-3 font-semibold">{r.sequenceLabel}</td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              r.channel === 'cash'
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                : 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300'
                            }`}
                          >
                            {r.channel === 'cash' ? 'نقدي' : 'بنكي'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-extrabold text-emerald-700 dark:text-emerald-400 tabular-nums">
                          {formatMoney(r.amount)}
                        </td>
                        <td className="py-2.5 px-3 tabular-nums text-slate-600 dark:text-slate-300">
                          {r.commissionRate > 0 ? `${r.commissionRate}%` : '—'}
                        </td>
                        <td className="py-2.5 px-3 font-extrabold text-indigo-700 dark:text-indigo-300 tabular-nums">
                          {r.commissionAmount > 0 ? formatMoney(r.commissionAmount) : '—'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                {rows.length > 0 && (
                  <tfoot className="bg-slate-50 dark:bg-slate-950/70 border-t border-slate-200 dark:border-slate-800 font-extrabold">
                    <tr>
                      <td colSpan={6} className="py-2.5 px-3">
                        الإجمالي الكلي ({rows.length} سند تحصيل · نقدي {formatMoney(totalCash)} · بنكي {formatMoney(totalBank)})
                      </td>
                      <td className="py-2.5 px-3 text-emerald-800 dark:text-emerald-400 tabular-nums">
                        {formatMoney(totalCash + totalBank)}
                      </td>
                      <td />
                      <td className="py-2.5 px-3 text-indigo-800 dark:text-indigo-300 tabular-nums">
                        {formatMoney(totalComm)}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        );
      })()}

      {/* Quick Add Customer Modal (for Standalone Invoice) */}
      {showAddCustModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
          <form
            onSubmit={handleQuickAddCustomer}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-md p-5 space-y-3 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800">
              <h3 className="font-extrabold text-sm">إضافة عميل جديد</h3>
              <button
                type="button"
                onClick={() => setShowAddCustModal(false)}
                className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block mb-1 font-bold">اسم العميل *</label>
              <input
                type="text"
                required
                value={newCustName}
                onChange={(e) => setNewCustName(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block mb-1 font-bold">الهاتف *</label>
                <input
                  type="text"
                  required
                  value={newCustPhone}
                  onChange={(e) => setNewCustPhone(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
                />
              </div>
              <div>
                <label className="block mb-1 font-bold">رقم الحساب</label>
                <input
                  type="text"
                  value={newCustAccNo}
                  onChange={(e) => setNewCustAccNo(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
                />
              </div>
            </div>
            <div>
              <CascadingGeoPicker
                zones={storeDeliveryZones}
                hierarchy={currentTenant.settings.deliveryHierarchy}
                branchId={invBranchId}
                mode="select"
                compact
                value={newCustGeo}
                onChange={setNewCustGeo}
              />
            </div>
            <div>
              <label className="block mb-1 font-bold">العنوان التفصيلي (الشارع / المعلم)</label>
              <input
                type="text"
                value={newCustAddress}
                onChange={(e) => setNewCustAddress(e.target.value)}
                placeholder="اسم الشارع، رقم المنزل أو أقرب معلم..."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAddCustModal(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-bold"
              >
                إلغاء
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-xl bg-teal-700 text-white font-bold hover:bg-teal-800 inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>حفظ واختيار</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Printable Schedule & Sequential Receipts Modal */}
      {printState && (
        <InstallmentPrintModal
          plan={printState.plan}
          initialMode={printState.mode}
          initialInstallmentNumber={printState.installmentNumber}
          onClose={() => setPrintState(null)}
        />
      )}

      {/* Direct Pay Installment (Receipt Voucher) Modal */}
      {payModalState && (
        <InstallmentPayModal
          plan={payModalState.plan}
          installmentNumber={payModalState.installmentNumber}
          onClose={() => setPayModalState(null)}
          onPaid={() => {
            const { plan, installmentNumber } = payModalState;
            setPayModalState(null);
            setPrintState({
              plan,
              mode: 'single_receipt',
              installmentNumber,
            });
          }}
        />
      )}

      {/* Edit Installment Invoice / Schedule Modal */}
      {editModalPlan && (
        <InstallmentEditModal
          plan={editModalPlan}
          onClose={() => setEditModalPlan(null)}
        />
      )}

      {/* Bulk Receipts Print Modal */}
      {bulkReceipts && (
        <BulkInstallmentReceiptsModal
          entries={bulkReceipts}
          onClose={() => setBulkReceipts(null)}
        />
      )}
    </div>
  );
};
