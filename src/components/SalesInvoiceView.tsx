import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  Clock,
  CreditCard,
  Eye,
  FilePlus2,
  History,
  Lock,
  Plus,
  Printer,
  Search,
  Trash2,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { usePos } from '../context/PosContext';
import type {
  Invoice,
  InvoiceCategory,
  InvoiceItem,
  InvoicePayment,
  InvoicePrintFormat,
  InvoicePrintTemplateKey,
} from '../types/pos';
import { getEffectiveTaxRate, isDateInLockedPeriod } from '../utils/accountingCore';
import {
  getConfiguredTemplateOptions,
  getInvoiceCategoryLabel,
  isMandatoryA4Category,
  resolveEffectivePrintFormat,
  resolvePreferredTemplateKey,
} from '../services/printTemplates';
import { formatDateEn, formatTimeEn } from '../utils/formatters';
import { ensureSystemCashCustomer, isSystemCashCustomer } from '../utils/cashCustomer';
import { buildConfiguredOrSequentialInvoiceNumber } from '../utils/safeMath';
import { numberToArabicTafqeet } from '../utils/tafqeetAr';
import {
  getVariantWarehouseStock,
  resolveDefaultWarehouseForBranch,
} from '../utils/warehouseHelpers';
import { CameraBarcodeModal } from './CameraBarcodeModal';
import { StatementDocPreviewModal } from './StatementDocPreviewModal';
import { ProductScanInput, ProductScanOption } from './ui/ProductScanInput';
import { SearchableOption, SearchablePicker } from './ui/SearchablePicker';

interface SalesDraftLine {
  productId: string;
  variantId: string;
  productName: string;
  productNameEn?: string;
  variantName: string;
  unitName: string;
  barcode: string;
  qty: number;
  unitPrice: number;
  cost: number;
  batchId?: string;
  serialIds?: string[];
}

const getTodayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
};

export const SalesInvoiceView: React.FC = () => {
  const {
    currentTenant,
    branches,
    warehouses,
    currentBranch,
    currentUser,
    isOnline,
    can,
    canAccessRecord,
    products,
    units,
    customers,
    salesReps,
    invoices,
    shifts,
    paymentMethods,
    productBatches,
    serialRecords,
    formatMoney,
    openShift,
    completeInvoice,
    notifyToast,
    activeSubTab,
    setActiveSubTab,
    navigateTo,
  } = usePos();

  const canSell = can('pos.sell');
  const canDiscount = can('pos.discount');
  const decimals = currentTenant.settings.decimals ?? 3;
  const currency = currentTenant.settings.currency || 'د.ك';
  const lockedUntilDate = currentTenant.settings.accountingPeriodLockDate || '';
  const taxRate = getEffectiveTaxRate(currentTenant.settings);
  const allowNegativeStock = Boolean(currentTenant.settings.allowNegativeStock);

  const [viewTab, setViewTab] = useState<'create' | 'history'>('create');
  const [openingCashInput, setOpeningCashInput] = useState<string>('0');
  const [isOpeningShift, setIsOpeningShift] = useState(false);

  // Invoice header state
  const [invoiceDate, setInvoiceDate] = useState<string>(getTodayIso);
  const [dueDate, setDueDate] = useState<string>('');
  const [warehouseId, setWarehouseId] = useState<string>('');
  const [invoiceCategory, setInvoiceCategory] = useState<InvoiceCategory>('cash');
  const [selectedTemplateKey, setSelectedTemplateKey] = useState<InvoicePrintTemplateKey>(() =>
    resolvePreferredTemplateKey(currentTenant.settings, 'cash', 'sale')
  );
  const [selectedDotMatrix, setSelectedDotMatrix] = useState<boolean>(
    () => currentTenant.settings.printPreferences?.cash === 'dot_matrix'
  );
  const [printFormat, setPrintFormat] = useState<InvoicePrintFormat>(() =>
    resolveEffectivePrintFormat(currentTenant.settings, 'cash')
  );
  const configuredTemplates = useMemo(
    () => getConfiguredTemplateOptions(currentTenant.settings),
    [currentTenant.settings]
  );
  const preferredTemplateKeyForCategory = useMemo(
    () => resolvePreferredTemplateKey(currentTenant.settings, invoiceCategory, 'sale'),
    [currentTenant.settings, invoiceCategory]
  );
  const preferredIsDotMatrix = (() => {
    const prefKey =
      invoiceCategory === 'cash_under_collection' ? 'cash_collection' : invoiceCategory;
    return currentTenant.settings.printPreferences?.[prefKey] === 'dot_matrix';
  })();
  const cashCustomer = useMemo(
    () => ensureSystemCashCustomer(customers, currentTenant.id).cashCustomer,
    [customers, currentTenant.id]
  );
  const [customerId, setCustomerId] = useState<string>(() => cashCustomer.id);
  const [salesRepId, setSalesRepId] = useState<string>('');
  const [invoiceNotes, setInvoiceNotes] = useState<string>('');
  const [invoiceNotesEn, setInvoiceNotesEn] = useState<string>('');

  // Lines & discounts
  const [lines, setLines] = useState<SalesDraftLine[]>([]);
  const [discountMode, setDiscountMode] = useState<'amount' | 'percent'>('amount');
  const [discountInput, setDiscountInput] = useState<string>('');

  // Payment splits
  const [paymentRows, setPaymentRows] = useState<{ methodId: string; amount: string }[]>([]);
  const [useCustomSplit, setUseCustomSplit] = useState<boolean>(false);
  const [selectedSingleMethodId, setSelectedSingleMethodId] = useState<string>('');

  // UI helpers
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showCameraModal, setShowCameraModal] = useState(false);
  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);
  const [historySearch, setHistorySearch] = useState('');

  useEffect(() => {
    if (activeSubTab === 'create' || activeSubTab === 'history') {
      setViewTab(activeSubTab);
    }
  }, [activeSubTab]);

  const switchTab = (next: 'create' | 'history') => {
    setViewTab(next);
    setActiveSubTab(next);
  };

  // Current user's own open shift in the active branch (never surfaces other employees' shifts)
  const myOpenShift = useMemo(
    () =>
      shifts.find(
        (s) =>
          s.status === 'open' &&
          s.branchId === currentBranch.id &&
          s.userId === currentUser.id
      ) || null,
    [shifts, currentBranch.id, currentUser.id]
  );

  // Branch warehouses
  const branchWarehouses = useMemo(
    () =>
      warehouses.filter(
        (w) => w.branchId === currentBranch.id && w.active !== false
      ),
    [warehouses, currentBranch.id]
  );

  useEffect(() => {
    if (branchWarehouses.some((w) => w.id === warehouseId)) return;
    const def =
      resolveDefaultWarehouseForBranch(warehouses, currentBranch.id, 'pos') ||
      resolveDefaultWarehouseForBranch(warehouses, currentBranch.id) ||
      branchWarehouses[0];
    setWarehouseId(def?.id || '');
  }, [branchWarehouses, currentBranch.id, warehouseId, warehouses]);

  const activeWarehouse = useMemo(
    () => branchWarehouses.find((w) => w.id === warehouseId) || branchWarehouses[0] || null,
    [branchWarehouses, warehouseId]
  );

  // Default from printPreferences[category], always unlocked for per-invoice override
  const effectiveCategory: InvoiceCategory = invoiceCategory;
  const effectivePrintFormat: InvoicePrintFormat = resolveEffectivePrintFormat(
    currentTenant.settings,
    effectiveCategory,
    printFormat
  );

  const nonCreditMethods = useMemo(
    () =>
      paymentMethods.filter(
        (pm) =>
          pm.active !== false &&
          pm.id !== 'pm_credit' &&
          pm.id !== 'pm_under_collection' &&
          !pm.name.includes('آجل') &&
          !pm.name.includes('تحت التحصيل')
      ),
    [paymentMethods]
  );

  const creditMethod = useMemo(
    () =>
      paymentMethods.find(
        (pm) => pm.id === 'pm_credit' || pm.name.includes('آجل')
      ) || null,
    [paymentMethods]
  );

  const underCollectionMethod = useMemo(
    () =>
      paymentMethods.find(
        (pm) =>
          pm.id === 'pm_under_collection' || pm.name.includes('تحت التحصيل')
      ) || null,
    [paymentMethods]
  );

  useEffect(() => {
    if (!selectedSingleMethodId && nonCreditMethods.length > 0) {
      setSelectedSingleMethodId(nonCreditMethods[0].id);
    }
  }, [nonCreditMethods, selectedSingleMethodId]);

  // Customer & Sales Rep options
  const customerOptions: SearchableOption[] = useMemo(
    () =>
      customers.map((c) => ({
        value: c.id,
        label: c.name,
        sublabel: [c.accountNumber ? `#${c.accountNumber}` : '', c.phone]
          .filter(Boolean)
          .join(' · '),
        keywords: `${c.name} ${c.phone} ${c.accountNumber || ''}`,
      })),
    [customers]
  );

  const salesRepOptions: SearchableOption[] = useMemo(
    () =>
      salesReps
        .filter((r) => r.active !== false)
        .map((r) => ({
          value: r.id,
          label: r.name,
          sublabel: r.code || r.phone,
          keywords: `${r.name} ${r.code} ${r.phone}`,
        })),
    [salesReps]
  );

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === customerId) || null,
    [customerId, customers]
  );

  const effectiveSalesRepId =
    salesRepId || (isSystemCashCustomer(selectedCustomer) ? '' : selectedCustomer?.salesRepId || '');
  const requiresCustomerAndRep =
    effectiveCategory === 'credit' || effectiveCategory === 'cash_under_collection';
  const missingCustomer =
    requiresCustomerAndRep && (!customerId || isSystemCashCustomer(selectedCustomer));
  const missingSalesRep = requiresCustomerAndRep && !effectiveSalesRepId;
  const partyValidationMessage = missingCustomer && missingSalesRep
    ? 'يرجى اختيار العميل والمندوب المسؤول قبل اعتماد أو طباعة الفاتورة.'
    : missingCustomer
    ? effectiveCategory === 'credit'
      ? 'يرجى اختيار العميل لإصدار فاتورة آجلة وإدراجها في كشف حسابه.'
      : 'يرجى اختيار العميل لإصدار فاتورة نقدية تحت التحصيل وإدراجها في كشف حسابه.'
    : missingSalesRep
    ? effectiveCategory === 'credit'
      ? 'يرجى اختيار المندوب المسؤول لإصدار الفاتورة الآجلة.'
      : 'يرجى اختيار المندوب المسؤول لإصدار فاتورة نقدية تحت التحصيل.'
    : '';

  const handleCustomerChange = (nextCustId: string) => {
    setCustomerId(nextCustId);
    if (nextCustId) {
      const found = customers.find((c) => c.id === nextCustId);
      if (found?.salesRepId && !salesRepId) {
        setSalesRepId(found.salesRepId);
      }
    }
  };

  // Next sequential invoice number (respects invoiceNumbering settings or falls back to branch sequence)
  const nextInvoiceNumberPreview = useMemo(() => {
    const branchPrefix = (currentBranch.code || 'BR').split('-')[0];
    const isDualOffline =
      !isOnline && !currentTenant.settings.offlineSingleInvoiceNumber;
    const existingBranchNums = invoices
      .filter((i) => i.branchId === currentBranch.id)
      .flatMap((i) => [i.invoiceNumber, i.offlineInvoiceNumber || ''])
      .filter(Boolean);
    return buildConfiguredOrSequentialInvoiceNumber({
      tenantSettings: currentTenant.settings,
      type: 'sale',
      invoiceCategory,
      branchPrefix,
      existingBranchNums,
      existingAllNums: invoices.map((i) => i.invoiceNumber),
      isOfflineDual: isDualOffline,
    }).invoiceNumber;
  }, [currentBranch.code, currentBranch.id, currentTenant.settings, invoiceCategory, invoices, isOnline]);

  // Product scan options
  const scanOptions: ProductScanOption[] = useMemo(() => {
    const opts: ProductScanOption[] = [];
    for (const p of products) {
      for (const v of p.variants) {
        const stock = getVariantWarehouseStock(
          v,
          activeWarehouse?.id,
          currentBranch.id,
          warehouses
        );
        opts.push({
          productId: p.id,
          variantId: v.id,
          productName: p.name,
          variantName: v.name,
          barcode: v.barcode,
          sku: v.sku,
          pluCode: v.pluCode,
          priceLabel: formatMoney(v.price),
          stockLabel: `متاح: ${stock}`,
        });
      }
    }
    return opts;
  }, [activeWarehouse?.id, currentBranch.id, formatMoney, products, warehouses]);

  const addProductToLines = (productId: string, variantId: string) => {
    const prod = products.find((p) => p.id === productId);
    const variant = prod?.variants.find((v) => v.id === variantId);
    if (!prod || !variant) return;

    const unit = units.find((u) => u.id === variant.unitId);
    const availableBatches = productBatches
      .filter(
        (b) =>
          b.productId === productId &&
          b.variantId === variantId &&
          b.branchId === currentBranch.id &&
          (!activeWarehouse || !b.warehouseId || b.warehouseId === activeWarehouse.id) &&
          b.qty > 0
      )
      .sort((a, b) => (a.expiryDate || '9999').localeCompare(b.expiryDate || '9999'));

    setLines((prev) => {
      const existingIdx = prev.findIndex(
        (l) => l.productId === productId && l.variantId === variantId
      );
      if (existingIdx >= 0) {
        return prev.map((l, idx) =>
          idx === existingIdx ? { ...l, qty: Number((l.qty + 1).toFixed(3)) } : l
        );
      }
      return [
        ...prev,
        {
          productId: prod.id,
          variantId: variant.id,
          productName: prod.name,
          productNameEn: prod.nameEn,
          variantName: variant.name,
          unitName: unit?.name || 'حبة',
          barcode: variant.barcode || variant.sku || '',
          qty: 1,
          unitPrice: Number(variant.price || 0),
          cost: Number(variant.cost || 0),
          batchId: availableBatches[0]?.id,
          serialIds: [],
        },
      ];
    });
  };

  const handleBarcodeMatch = (code: string) => {
    const q = code.trim().toLowerCase();
    if (!q) return false;
    for (const p of products) {
      for (const v of p.variants) {
        if (
          (v.barcode && v.barcode.toLowerCase() === q) ||
          (v.sku && v.sku.toLowerCase() === q) ||
          (v.pluCode && v.pluCode.toLowerCase() === q)
        ) {
          addProductToLines(p.id, v.id);
          return true;
        }
      }
    }
    notifyToast('warning', `لم يتم العثور على صنف بالباركود: ${code}`);
    return false;
  };

  const updateLine = (idx: number, patch: Partial<SalesDraftLine>) => {
    setLines((prev) =>
      prev.map((l, i) => (i === idx ? { ...l, ...patch } : l))
    );
  };

  const removeLine = (idx: number) => {
    setLines((prev) => prev.filter((_, i) => i !== idx));
  };

  // Totals
  const subtotal = useMemo(
    () =>
      Number(
        lines
          .reduce((s, l) => s + Number(l.qty || 0) * Number(l.unitPrice || 0), 0)
          .toFixed(decimals)
      ),
    [decimals, lines]
  );

  const rawDiscount = useMemo(() => {
    if (!canDiscount) return 0;
    const val = parseFloat(discountInput);
    if (!Number.isFinite(val) || val <= 0) return 0;
    if (discountMode === 'percent') {
      return Number(((subtotal * Math.min(100, val)) / 100).toFixed(decimals));
    }
    return Number(Math.min(subtotal, val).toFixed(decimals));
  }, [canDiscount, decimals, discountInput, discountMode, subtotal]);

  const afterDiscount = Math.max(0, Number((subtotal - rawDiscount).toFixed(decimals)));
  const tax = Number((afterDiscount * taxRate).toFixed(decimals));
  const netTotal = Number((afterDiscount + tax).toFixed(decimals));

  // Split payment helper
  const customSplitSum = useMemo(
    () =>
      Number(
        paymentRows
          .reduce((s, r) => s + (parseFloat(r.amount) || 0), 0)
          .toFixed(decimals)
      ),
    [decimals, paymentRows]
  );

  const splitRemaining = Number((netTotal - customSplitSum).toFixed(decimals));

  const initSplitPayments = () => {
    if (paymentRows.length === 0) {
      const m1 = nonCreditMethods[0]?.id || 'pm_cash';
      const m2 = nonCreditMethods[1]?.id || m1;
      setPaymentRows([
        { methodId: m1, amount: netTotal > 0 ? netTotal.toFixed(decimals) : '0' },
        ...(m2 !== m1 ? [{ methodId: m2, amount: '0' }] : []),
      ]);
    }
    setUseCustomSplit(true);
  };

  const handleOpenShiftNow = async () => {
    const val = Math.max(0, parseFloat(openingCashInput) || 0);
    setIsOpeningShift(true);
    try {
      await openShift(val);
    } finally {
      setIsOpeningShift(false);
    }
  };

  const resetForm = () => {
    setLines([]);
    setDiscountInput('');
    setDiscountMode('amount');
    setInvoiceNotes('');
    setInvoiceNotesEn('');
    setDueDate('');
    setCustomerId(invoiceCategory === 'cash' ? cashCustomer.id : '');
    setSalesRepId('');
    setPaymentRows([]);
    setUseCustomSplit(false);
    setInvoiceDate(getTodayIso());
  };

  const handleSubmitInvoice = async () => {
    if (isSubmitting) return;
    if (!canSell) {
      notifyToast('error', 'ليس لديك صلاحية إصدار فواتير المبيعات.');
      return;
    }
    if (!myOpenShift) {
      notifyToast('error', 'يجب فتح وردية خاصة بك أولاً لإصدار فاتورة مبيعات.');
      return;
    }
    if (lockedUntilDate && isDateInLockedPeriod(invoiceDate, lockedUntilDate)) {
      notifyToast('error', `التاريخ ${invoiceDate} يقع ضمن فترة محاسبية مقفلة حتى ${lockedUntilDate}.`);
      return;
    }
    if (lines.length === 0) {
      notifyToast('error', 'أضف صنفاً واحداً على الأقل لإصدار الفاتورة.');
      return;
    }
    if (lines.some((l) => !Number.isFinite(l.qty) || l.qty <= 0)) {
      notifyToast('error', 'تأكد من إدخال كمية صحيحة أكبر من صفر لجميع الأصناف.');
      return;
    }
    if (lines.some((l) => !Number.isFinite(l.unitPrice) || l.unitPrice < 0)) {
      notifyToast('error', 'تأكد من صحة أسعار الوحدات.');
      return;
    }

    // Credit / Cash under collection strictly require both a customer and a sales rep
    if (requiresCustomerAndRep && (!customerId || !effectiveSalesRepId)) {
      notifyToast(
        'error',
        partyValidationMessage || 'يرجى اختيار العميل والمندوب المسؤول قبل اعتماد الفاتورة.'
      );
      return;
    }

    // Build payments array accurately matching PosTerminalView & Accounting Engine
    let payments: InvoicePayment[] = [];
    if (effectiveCategory === 'credit') {
      const creditPm = creditMethod || { id: 'pm_credit', name: 'آجل (على الحساب)' };
      const downPayment = useCustomSplit
        ? paymentRows
            .filter((r) => parseFloat(r.amount) > 0)
            .map((r) => {
              const pm = nonCreditMethods.find((m) => m.id === r.methodId);
              return {
                paymentMethodId: pm?.id || r.methodId,
                methodName: pm?.name || 'نقداً',
                amount: Number((parseFloat(r.amount) || 0).toFixed(decimals)),
              };
            })
        : [];
      const paidNow = Number(
        downPayment.reduce((s, p) => s + p.amount, 0).toFixed(decimals)
      );
      if (paidNow > netTotal + 0.001) {
        notifyToast('error', 'الدفعة المقدمة لا يمكن أن تتجاوز صافي الفاتورة.');
        return;
      }
      const remainingCredit = Number(Math.max(0, netTotal - paidNow).toFixed(decimals));
      payments = [
        ...downPayment,
        ...(remainingCredit > 0
          ? [{ paymentMethodId: creditPm.id, methodName: creditPm.name, amount: remainingCredit }]
          : []),
      ];
      if (payments.length === 0) {
        payments = [{ paymentMethodId: creditPm.id, methodName: creditPm.name, amount: netTotal }];
      }
    } else if (effectiveCategory === 'cash_under_collection') {
      const ucPm = underCollectionMethod || {
        id: 'pm_under_collection',
        name: 'نقدية تحت التحصيل',
      };
      payments = [
        { paymentMethodId: ucPm.id, methodName: ucPm.name, amount: netTotal },
      ];
    } else if (useCustomSplit) {
      const rows = paymentRows
        .filter((r) => parseFloat(r.amount) > 0)
        .map((r) => {
          const pm = nonCreditMethods.find((m) => m.id === r.methodId);
          return {
            paymentMethodId: pm?.id || r.methodId,
            methodName: pm?.name || 'نقداً',
            amount: Number((parseFloat(r.amount) || 0).toFixed(decimals)),
          };
        });
      const sum = Number(rows.reduce((s, p) => s + p.amount, 0).toFixed(decimals));
      if (Math.abs(sum - netTotal) > 0.01) {
        notifyToast(
          'error',
          `إجمالي الدفع المقسّم (${formatMoney(sum)}) يجب أن يطابق صافي الفاتورة (${formatMoney(netTotal)}).`
        );
        return;
      }
      payments = rows;
    } else {
      const pm =
        nonCreditMethods.find((m) => m.id === selectedSingleMethodId) ||
        nonCreditMethods[0] || { id: 'pm_cash', name: 'نقداً' };
      payments = [
        { paymentMethodId: pm.id, methodName: pm.name, amount: netTotal },
      ];
    }

    const builtItems: InvoiceItem[] = lines.map((l) => {
      const chosenBatch = l.batchId
        ? productBatches.find((b) => b.id === l.batchId)
        : undefined;
      const chosenSerials =
        l.serialIds && l.serialIds.length > 0
          ? serialRecords.filter((sr) => l.serialIds!.includes(sr.id))
          : [];
      return {
        productId: l.productId,
        variantId: l.variantId,
        productName: l.productName,
        productNameEn: l.productNameEn,
        variantName: l.variantName,
        unitName: l.unitName,
        barcode: l.barcode,
        qty: Number(l.qty),
        unitPrice: Number(l.unitPrice),
        cost: Number(l.cost),
        lineTotal: Number((Number(l.qty) * Number(l.unitPrice)).toFixed(decimals)),
        ...(chosenBatch
          ? { batchId: chosenBatch.id, batchNumber: chosenBatch.batchNumber }
          : {}),
        ...(chosenSerials.length > 0
          ? {
              serialIds: chosenSerials.map((s) => s.id),
              serialNumbers: chosenSerials.map((s) => s.serialNumber),
            }
          : {}),
      };
    });

    const effectiveCustomerForSave =
      selectedCustomer || (effectiveCategory === 'cash' ? cashCustomer : null);
    const effectiveRepId =
      salesRepId || (isSystemCashCustomer(selectedCustomer) ? '' : selectedCustomer?.salesRepId || '');
    const repObj = effectiveRepId
      ? salesReps.find((r) => r.id === effectiveRepId)
      : undefined;
    const isDualOffline =
      !isOnline && !currentTenant.settings.offlineSingleInvoiceNumber;
    const branchPrefix = (currentBranch.code || 'BR').split('-')[0];
    const existingBranchNums = invoices
      .filter((i) => i.branchId === currentBranch.id)
      .flatMap((i) => [i.invoiceNumber, i.offlineInvoiceNumber || ''])
      .filter(Boolean);
    const { invoiceNumber: invNum, isConfiguredRule } = buildConfiguredOrSequentialInvoiceNumber({
      tenantSettings: currentTenant.settings,
      type: 'sale',
      invoiceCategory,
      branchPrefix,
      existingBranchNums,
      existingAllNums: invoices.map((i) => i.invoiceNumber),
      isOfflineDual: isDualOffline,
    });

    const paidNonCredit = payments
      .filter(
        (p) =>
          p.paymentMethodId !== 'pm_credit' &&
          p.paymentMethodId !== 'pm_under_collection'
      )
      .reduce((s, p) => s + p.amount, 0);

    setIsSubmitting(true);
    try {
      const created = await completeInvoice({
        branchId: currentBranch.id,
        warehouseId: activeWarehouse?.id,
        warehouseName: activeWarehouse?.name,
        shiftId: myOpenShift.id,
        userId: currentUser.id,
        userName: currentUser.name,
        customerId: effectiveCustomerForSave?.id || null,
        customerName: effectiveCustomerForSave?.name || null,
        salesRepId: repObj?.id || effectiveRepId || undefined,
        salesRepName:
          repObj?.name ||
          (isSystemCashCustomer(selectedCustomer) ? undefined : selectedCustomer?.salesRepName) ||
          undefined,
        invoiceNumber: invNum,
        autoAssignNumber: isConfiguredRule,
        ...(isDualOffline ? { offlineInvoiceNumber: invNum } : {}),
        invoiceDate,
        type: 'sale',
        invoiceCategory: effectiveCategory,
        printFormat: effectivePrintFormat,
        collectionStatus:
          effectiveCategory === 'cash'
            ? 'collected'
            : paidNonCredit >= netTotal - 0.001
            ? 'collected'
            : 'pending',
        collectedAmount:
          effectiveCategory === 'cash'
            ? netTotal
            : Number(paidNonCredit.toFixed(decimals)),
        collectedAt:
          effectiveCategory === 'cash' ? new Date().toISOString() : undefined,
        dueDate:
          effectiveCategory !== 'cash' && dueDate ? dueDate : undefined,
        invoiceNotes: invoiceNotes.trim() || undefined,
        invoiceNotesEn: invoiceNotesEn.trim() || undefined,
        status: 'completed',
        subtotal,
        discount: rawDiscount,
        tax,
        netTotal,
        items: builtItems,
        payments,
      });

      if (created) {
        setPreviewInvoice(created);
        resetForm();
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  // History list
  const salesHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return invoices
      .filter(
        (inv) =>
          inv.type === 'sale' &&
          inv.status === 'completed' &&
          canAccessRecord(inv)
      )
      .filter((inv) => {
        if (!q) return true;
        return (
          inv.invoiceNumber.toLowerCase().includes(q) ||
          (inv.customerName || '').toLowerCase().includes(q) ||
          (inv.salesRepName || '').toLowerCase().includes(q)
        );
      })
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      )
      .slice(0, 120);
  }, [canAccessRecord, historySearch, invoices]);

  if (!canSell) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-sm text-slate-500">
        ليس لديك صلاحية الوصول إلى شاشة إنشاء فواتير المبيعات.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Page Header & Sub-Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <FilePlus2 className="w-6 h-6 text-teal-700 dark:text-teal-400" />
            <span>المبيعات — فاتورة مبيعات كاملة</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            إنشاء فواتير مبيعات كاملة خارج نقاط البيع مع ربطها مباشرة بالوردية المفتوحة وكشف حساب العميل والمخازن.
          </p>
        </div>

        <div className="flex items-center gap-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-1 text-xs">
          <button
            type="button"
            onClick={() => switchTab('create')}
            className={`px-3 py-1.5 rounded-lg font-bold inline-flex items-center gap-1.5 transition ${
              viewTab === 'create'
                ? 'bg-teal-700 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>إنشاء فاتورة</span>
          </button>
          <button
            type="button"
            onClick={() => switchTab('history')}
            className={`px-3 py-1.5 rounded-lg font-bold inline-flex items-center gap-1.5 transition ${
              viewTab === 'history'
                ? 'bg-teal-700 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>سجل المبيعات ({salesHistory.length})</span>
          </button>
        </div>
      </div>

      {/* Shift Status Strip / Inline Open Shift Prompt (no other employees' shifts shown) */}
      {!myOpenShift ? (
        <div className="bg-amber-50 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="text-xs">
              <div className="font-bold text-amber-900 dark:text-amber-200">
                لا توجد وردية مفتوحة لحسابك ({currentUser.name}) في فرع {currentBranch.name}
              </div>
              <p className="text-amber-800/90 dark:text-amber-300/80 mt-0.5">
                لربط فاتورة المبيعات بعهدتك وصندوقك، يرجى تحديد الرصيد الافتتاحي وفتح الوردية أولاً.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <input
              type="number"
              min="0"
              step="0.001"
              value={openingCashInput}
              onChange={(e) => setOpeningCashInput(e.target.value)}
              placeholder="الرصيد الافتتاحي"
              className="w-32 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-950 px-3 py-2 font-bold tabular-nums"
            />
            <button
              type="button"
              disabled={isOpeningShift}
              onClick={handleOpenShiftNow}
              className="px-4 py-2 rounded-lg bg-amber-700 hover:bg-amber-800 disabled:opacity-60 text-white font-bold inline-flex items-center gap-1.5"
            >
              <Wallet className="w-4 h-4" />
              <span>{isOpeningShift ? 'جارٍ الفتح...' : 'فتح الوردية الآن'}</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-900/60 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 font-bold text-emerald-800 dark:text-emerald-300">
              <Clock className="w-4 h-4" />
              <span>الوردية المفتوحة: {currentUser.name}</span>
            </span>
            <span className="text-emerald-700/80 dark:text-emerald-400/80 tabular-nums">
              فُتحت {formatTimeEn(myOpenShift.openedAt)}
            </span>
            <span className="text-emerald-800 dark:text-emerald-300 font-semibold tabular-nums">
              مبيعات الوردية: {formatMoney(myOpenShift.totalSales)} ({myOpenShift.invoiceCount} فاتورة)
            </span>
          </div>
          <span className="text-emerald-800 dark:text-emerald-300 font-bold tabular-nums">
            النقد المتوقع بالدرج: {formatMoney(myOpenShift.expectedCash)}
          </span>
        </div>
      )}

      {viewTab === 'create' ? (
        <div className="space-y-4">
          {/* 1. Invoice Pattern & Header Metadata */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4">
            {/* Invoice Category & Print Format */}
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-slate-600 dark:text-slate-300 ml-1">
                  نمط الفاتورة:
                </span>
                {(['cash', 'credit', 'cash_under_collection'] as InvoiceCategory[]).map(
                  (cat) => {
                    const active = invoiceCategory === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => {
                          setInvoiceCategory(cat);
                          if (cat === 'cash' && !customerId) {
                            setCustomerId(cashCustomer.id);
                          } else if (cat !== 'cash' && isSystemCashCustomer(selectedCustomer)) {
                            setCustomerId('');
                          }
                          const prefKey = resolvePreferredTemplateKey(currentTenant.settings, cat, 'sale');
                          const prefProp = cat === 'cash_under_collection' ? 'cash_collection' : cat;
                          const isDmPref = currentTenant.settings.printPreferences?.[prefProp] === 'dot_matrix';
                          setSelectedTemplateKey(prefKey);
                          setSelectedDotMatrix(isDmPref);
                          setPrintFormat(isDmPref ? 'a4' : resolveEffectivePrintFormat(currentTenant.settings, cat));
                          setUseCustomSplit(false);
                        }}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition ${
                          active
                            ? cat === 'credit'
                              ? 'bg-amber-600 text-white border-amber-600'
                              : cat === 'cash_under_collection'
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-teal-700 text-white border-teal-700'
                            : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {getInvoiceCategoryLabel(cat)}
                      </button>
                    );
                  }
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-slate-500 font-semibold">قالب ونوع الطباعة:</span>
                <select
                  data-testid="sales-invoice-print-format-select"
                  value={selectedDotMatrix ? 'dot_matrix' : selectedTemplateKey}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    if (nextVal === 'dot_matrix') {
                      setSelectedDotMatrix(true);
                      setSelectedTemplateKey(
                        resolvePreferredTemplateKey(currentTenant.settings, invoiceCategory, 'sale')
                      );
                      setPrintFormat('a4');
                      return;
                    }
                    setSelectedDotMatrix(false);
                    const nextKey = nextVal as InvoicePrintTemplateKey;
                    setSelectedTemplateKey(nextKey);
                    const picked = configuredTemplates.find((t) => t.key === nextKey);
                    if (picked) {
                      setPrintFormat(picked.paperType);
                    }
                  }}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 font-semibold max-w-[280px]"
                >
                  {configuredTemplates.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {!preferredIsDotMatrix && opt.key === preferredTemplateKeyForCategory
                        ? `★ ${opt.label} — المفضل`
                        : opt.label}
                    </option>
                  ))}
                  <option value="dot_matrix">
                    {preferredIsDotMatrix
                      ? '★ طباعة نقطية — ماتريكس (Letter · Dot-Matrix) — المفضل'
                      : 'طباعة نقطية — ماتريكس (Letter · Dot-Matrix)'}
                  </option>
                </select>
                {isMandatoryA4Category(effectiveCategory) && (
                  <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    (المفضل: ورقي — قابل للتغيير)
                  </span>
                )}
              </div>
            </div>

            {/* Metadata Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  رقم الفاتورة (تلقائي)
                </label>
                <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-950 px-3 py-2 font-mono-tabular font-bold text-slate-800 dark:text-slate-200">
                  {nextInvoiceNumberPreview}
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  تاريخ الفاتورة
                </label>
                <div className="relative">
                  <Calendar className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="date"
                    value={invoiceDate}
                    onChange={(e) => setInvoiceDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 pr-8 pl-3 py-2 tabular-nums font-semibold"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  الفرع
                </label>
                <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-950 px-3 py-2 font-semibold text-slate-700 dark:text-slate-300">
                  {currentBranch.name}
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  المخزن (صرف البضاعة)
                </label>
                <select
                  value={warehouseId}
                  onChange={(e) => setWarehouseId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
                >
                  {branchWarehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <div className="flex items-center justify-between mb-1">
                  <label className="font-semibold text-slate-600 dark:text-slate-400">
                    العميل{' '}
                    {effectiveCategory !== 'cash' ? (
                      <span className="text-rose-600 font-bold">(مطلوب للربط بكشف الحساب)</span>
                    ) : (
                      <span className="text-teal-700 dark:text-teal-400 font-semibold">(العميل النقدي ثابت افتراضياً)</span>
                    )}
                  </label>
                  {selectedCustomer && !isSystemCashCustomer(selectedCustomer) && (
                    <button
                      type="button"
                      onClick={() => navigateTo('accounting', 'analytical_customers')}
                      className="text-[11px] font-bold text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-1"
                    >
                      <UserCheck className="w-3 h-3" />
                      <span>فتح كشف حساب العميل</span>
                    </button>
                  )}
                </div>
                <SearchablePicker
                  options={customerOptions}
                  value={customerId || (effectiveCategory === 'cash' ? cashCustomer.id : '')}
                  onChange={(nextId) => {
                    if (!nextId && effectiveCategory === 'cash') {
                      setCustomerId(cashCustomer.id);
                      return;
                    }
                    handleCustomerChange(nextId);
                  }}
                  placeholder={effectiveCategory === 'cash' ? 'عميل نقدي (ثابت)' : 'اختر العميل...'}
                  clearable={effectiveCategory !== 'cash'}
                />
              </div>

              <div data-testid="sales-invoice-sales-rep-picker">
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  المندوب المسؤول{' '}
                  {requiresCustomerAndRep ? (
                    <span className="text-rose-600 font-bold">(مطلوب)</span>
                  ) : (
                    <span className="text-slate-400 font-normal">(اختياري — يُحتسب في المبيعات والعمولات)</span>
                  )}
                </label>
                <SearchablePicker
                  options={salesRepOptions}
                  value={salesRepId}
                  onChange={setSalesRepId}
                  placeholder={
                    requiresCustomerAndRep
                      ? 'اختر المندوب المسؤول...'
                      : 'اختر المندوب للفاتورة النقدية (اختياري)...'
                  }
                  clearable
                />
              </div>

              {effectiveCategory !== 'cash' && (
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    تاريخ الاستحقاق
                  </label>
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
                  />
                </div>
              )}
            </div>
          </div>

          {/* 2. Product Search & Line Items Table */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-bold text-sm text-slate-900 dark:text-slate-100">
                أصناف الفاتورة ({lines.length})
              </h2>
              <div className="w-full md:w-[480px]">
                <ProductScanInput
                  options={scanOptions}
                  scalePrefixes={currentTenant.settings.scaleBarcodePrefixes}
                  onSelect={(opt) => addProductToLines(opt.productId, opt.variantId)}
                  onNotFound={(q) => handleBarcodeMatch(q)}
                  onOpenCamera={() => setShowCameraModal(true)}
                  placeholder="امسح الباركود أو ابحث باسم الصنف / SKU لإضافته للفاتورة..."
                />
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
              <table className="w-full text-xs text-right border-collapse">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-2.5 w-10 text-center">#</th>
                    <th className="py-2.5 px-2.5">الصنف والمتغير</th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap">الباركود</th>
                    <th className="py-2.5 px-2.5 text-center whitespace-nowrap">المتوفر</th>
                    <th className="py-2.5 px-2.5 w-28 text-center">الكمية</th>
                    <th className="py-2.5 px-2.5 w-32 text-center">سعر الوحدة</th>
                    <th className="py-2.5 px-2.5 text-left whitespace-nowrap">الإجمالي</th>
                    <th className="py-2.5 px-2 w-12 text-center">حذف</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {lines.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-slate-400">
                        استخدم شريط البحث أو ماسح الباركود بالأعلى لإضافة الأصناف إلى الفاتورة.
                      </td>
                    </tr>
                  ) : (
                    lines.map((line, idx) => {
                      const prod = products.find((p) => p.id === line.productId);
                      const variant = prod?.variants.find((v) => v.id === line.variantId);
                      const stock = variant
                        ? getVariantWarehouseStock(
                            variant,
                            activeWarehouse?.id,
                            currentBranch.id,
                            warehouses
                          )
                        : 0;
                      const outOfStock = !allowNegativeStock && line.qty > stock;
                      const availBatches = productBatches.filter(
                        (b) =>
                          b.productId === line.productId &&
                          b.variantId === line.variantId &&
                          b.branchId === currentBranch.id &&
                          (!activeWarehouse || !b.warehouseId || b.warehouseId === activeWarehouse.id) &&
                          b.qty > 0
                      );
                      const lineTotal = Number((line.qty * line.unitPrice).toFixed(decimals));

                      return (
                        <tr key={`${line.productId}_${line.variantId}`} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="py-2.5 px-2.5 text-center tabular-nums text-slate-400">
                            {idx + 1}
                          </td>
                          <td className="py-2.5 px-2.5">
                            <div className="font-bold text-slate-900 dark:text-slate-100">
                              {line.productName}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {line.variantName} · {line.unitName}
                            </div>
                            {availBatches.length > 0 && (
                              <select
                                value={line.batchId || ''}
                                onChange={(e) =>
                                  updateLine(idx, { batchId: e.target.value || undefined })
                                }
                                className="mt-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-0.5 text-[10px]"
                              >
                                <option value="">تلقائي (FEFO)</option>
                                {availBatches.map((b) => (
                                  <option key={b.id} value={b.id}>
                                    تشغيلة {b.batchNumber} ({b.expiryDate}) — متاح {b.qty}
                                  </option>
                                ))}
                              </select>
                            )}
                          </td>
                          <td className="py-2.5 px-2.5 font-mono-tabular text-slate-500 whitespace-nowrap">
                            {line.barcode || '—'}
                          </td>
                          <td
                            className={`py-2.5 px-2.5 text-center font-bold tabular-nums whitespace-nowrap ${
                              outOfStock
                                ? 'text-rose-600'
                                : stock <= 5
                                ? 'text-amber-600'
                                : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {stock}
                          </td>
                          <td className="py-2.5 px-2.5">
                            <input
                              type="number"
                              min="0.001"
                              step="any"
                              value={line.qty}
                              onChange={(e) =>
                                updateLine(idx, {
                                  qty: Math.max(0, parseFloat(e.target.value) || 0),
                                })
                              }
                              className={`w-full rounded-lg border px-2 py-1.5 text-center font-bold tabular-nums bg-white dark:bg-slate-950 ${
                                outOfStock
                                  ? 'border-rose-400 text-rose-700'
                                  : 'border-slate-200 dark:border-slate-700'
                              }`}
                            />
                          </td>
                          <td className="py-2.5 px-2.5">
                            <input
                              type="number"
                              min="0"
                              step="0.001"
                              value={line.unitPrice}
                              onChange={(e) =>
                                updateLine(idx, {
                                  unitPrice: Math.max(0, parseFloat(e.target.value) || 0),
                                })
                              }
                              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-center font-bold tabular-nums"
                            />
                          </td>
                          <td className="py-2.5 px-2.5 text-left font-extrabold tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            {formatMoney(lineTotal)}
                          </td>
                          <td className="py-2.5 px-2 text-center">
                            <button
                              type="button"
                              onClick={() => removeLine(idx)}
                              className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                              title="حذف الصنف"
                            >
                              <Trash2 className="w-4 h-4" />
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

          {/* 3. Notes, Payments & Totals Summary */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Right: Notes & Payment Setup */}
            <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4 text-xs">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2.5">
                <span className="font-bold text-sm inline-flex items-center gap-1.5 text-slate-900 dark:text-slate-100">
                  <CreditCard className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                  <span>طريقة السداد والملاحظات</span>
                </span>
                {effectiveCategory !== 'cash_under_collection' && (
                  <button
                    type="button"
                    onClick={() =>
                      useCustomSplit ? setUseCustomSplit(false) : initSplitPayments()
                    }
                    className="text-teal-700 dark:text-teal-400 font-bold hover:underline"
                  >
                    {useCustomSplit
                      ? effectiveCategory === 'credit'
                        ? 'إلغاء الدفعة المقدمة'
                        : 'العودة لطريقة دفع واحدة'
                      : effectiveCategory === 'credit'
                      ? '+ إضافة دفعة مقدمة'
                      : 'تقسيم الدفع على أكثر من وسيلة'}
                  </button>
                )}
              </div>

              {effectiveCategory === 'cash_under_collection' ? (
                <div className="rounded-lg bg-indigo-50 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-900 p-3 text-indigo-900 dark:text-indigo-200 font-semibold">
                  سيتم قيد كامل مبلغ الفاتورة ({formatMoney(netTotal)}) كـ <strong>نقدية تحت التحصيل</strong> في الوردية المفتوحة وإدراجه في <strong>كشف حساب العميل</strong>.
                </div>
              ) : effectiveCategory === 'credit' && !useCustomSplit ? (
                <div className="rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 p-3 text-amber-900 dark:text-amber-200 font-semibold">
                  سيتم قيد كامل مبلغ الفاتورة ({formatMoney(netTotal)}) <strong>آجل على حساب العميل</strong> وإدراجه مباشرة في <strong>كشف حسابه</strong> وفي مبيعات الوردية المفتوحة.
                </div>
              ) : !useCustomSplit ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {nonCreditMethods.map((pm) => {
                    const active = selectedSingleMethodId === pm.id;
                    return (
                      <button
                        key={pm.id}
                        type="button"
                        onClick={() => setSelectedSingleMethodId(pm.id)}
                        className={`px-3 py-2.5 rounded-lg border font-bold transition ${
                          active
                            ? 'bg-teal-700 text-white border-teal-700'
                            : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100'
                        }`}
                      >
                        {pm.name}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="space-y-2">
                  {paymentRows.map((row, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <select
                        value={row.methodId}
                        onChange={(e) =>
                          setPaymentRows((prev) =>
                            prev.map((r, i) =>
                              i === idx ? { ...r, methodId: e.target.value } : r
                            )
                          )
                        }
                        className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
                      >
                        {nonCreditMethods.map((pm) => (
                          <option key={pm.id} value={pm.id}>
                            {pm.name}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        min="0"
                        step="0.001"
                        value={row.amount}
                        onChange={(e) =>
                          setPaymentRows((prev) =>
                            prev.map((r, i) =>
                              i === idx ? { ...r, amount: e.target.value } : r
                            )
                          )
                        }
                        className="w-36 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-bold tabular-nums"
                      />
                      {paymentRows.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setPaymentRows((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="p-2 text-rose-600 hover:bg-rose-50 rounded-lg"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  ))}
                  <div className="flex items-center justify-between pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        setPaymentRows((prev) => [
                          ...prev,
                          {
                            methodId: nonCreditMethods[0]?.id || 'pm_cash',
                            amount: Math.max(0, splitRemaining).toFixed(decimals),
                          },
                        ])
                      }
                      className="text-teal-700 dark:text-teal-400 font-bold hover:underline"
                    >
                      + إضافة وسيلة دفع أخرى
                    </button>
                    <span className="font-bold tabular-nums text-slate-600 dark:text-slate-300">
                      {effectiveCategory === 'credit'
                        ? `المتبقي آجل على العميل: ${formatMoney(Math.max(0, splitRemaining))}`
                        : `المتبقي: ${formatMoney(splitRemaining)}`}
                    </span>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    ملاحظات الفاتورة (عربي)
                  </label>
                  <textarea
                    rows={2}
                    value={invoiceNotes}
                    onChange={(e) => setInvoiceNotes(e.target.value)}
                    placeholder="شروط تسليم أو ملاحظة تظهر على الفاتورة..."
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    ملاحظات الفاتورة (إنجليزي — اختياري)
                  </label>
                  <textarea
                    rows={2}
                    dir="ltr"
                    value={invoiceNotesEn}
                    onChange={(e) => setInvoiceNotesEn(e.target.value)}
                    placeholder="Optional English invoice notes..."
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                  />
                </div>
              </div>
            </div>

            {/* Left: Totals & Save Action */}
            <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-4 text-xs">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
                  <span>المجموع الفرعي</span>
                  <strong className="tabular-nums text-sm">{formatMoney(subtotal)}</strong>
                </div>

                {/* Discount (strictly gated by pos.discount permission) */}
                {canDiscount ? (
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-600 dark:text-slate-300">الخصم</span>
                      <div className="inline-flex rounded-md border border-slate-200 dark:border-slate-700 overflow-hidden text-[11px]">
                        <button
                          type="button"
                          onClick={() => setDiscountMode('amount')}
                          className={`px-2 py-0.5 font-bold ${
                            discountMode === 'amount'
                              ? 'bg-teal-700 text-white'
                              : 'bg-slate-50 dark:bg-slate-950'
                          }`}
                        >
                          {currency}
                        </button>
                        <button
                          type="button"
                          onClick={() => setDiscountMode('percent')}
                          className={`px-2 py-0.5 font-bold ${
                            discountMode === 'percent'
                              ? 'bg-teal-700 text-white'
                              : 'bg-slate-50 dark:bg-slate-950'
                          }`}
                        >
                          %
                        </button>
                      </div>
                    </div>
                    <input
                      type="number"
                      min="0"
                      step="0.001"
                      value={discountInput}
                      onChange={(e) => setDiscountInput(e.target.value)}
                      placeholder="0"
                      className="w-28 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1 text-left font-bold tabular-nums"
                    />
                  </div>
                ) : (
                  <div className="flex items-center justify-between text-slate-400">
                    <span className="inline-flex items-center gap-1">
                      <Lock className="w-3 h-3" />
                      <span>الخصم (يتطلب صلاحية خصم)</span>
                    </span>
                    <span className="tabular-nums">{formatMoney(0)}</span>
                  </div>
                )}

                {taxRate > 0 && (
                  <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
                    <span>الضريبة ({Math.round(taxRate * 100)}%)</span>
                    <strong className="tabular-nums">{formatMoney(tax)}</strong>
                  </div>
                )}

                <div className="border-t-2 border-slate-800 dark:border-slate-600 pt-3 flex items-center justify-between">
                  <span className="text-sm font-black text-slate-900 dark:text-slate-100">
                    صافي الفاتورة المستحق
                  </span>
                  <span className="text-xl font-black tabular-nums text-teal-800 dark:text-teal-300">
                    {formatMoney(netTotal)}
                  </span>
                </div>

                {netTotal > 0 && (
                  <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-3 py-2 text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                    {numberToArabicTafqeet(netTotal, currency, decimals === 2 ? 2 : 3)}
                  </div>
                )}
              </div>

              {partyValidationMessage && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-[11px] font-bold text-rose-800 dark:text-rose-200"
                >
                  {partyValidationMessage}
                </div>
              )}

              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={resetForm}
                  className="px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  تفريغ
                </button>
                <button
                  type="button"
                  disabled={
                    isSubmitting ||
                    lines.length === 0 ||
                    !myOpenShift ||
                    missingCustomer ||
                    missingSalesRep
                  }
                  title={partyValidationMessage || undefined}
                  onClick={handleSubmitInvoice}
                  className="flex-1 px-4 py-3 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 dark:disabled:bg-slate-700 disabled:cursor-not-allowed text-white font-black text-sm inline-flex items-center justify-center gap-2 shadow-sm transition"
                >
                  <Check className="w-4 h-4" />
                  <span>
                    {isSubmitting ? 'جارٍ اعتماد الفاتورة...' : 'حفظ واعتماد فاتورة المبيعات'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* History Tab */
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-bold text-sm">سجل فواتير المبيعات الأخيرة</h2>
            <div className="relative w-full sm:w-72 text-xs">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="بحث برقم الفاتورة، العميل أو المندوب..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-8 pl-3 py-2"
              />
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
            <table className="w-full text-xs text-right border-collapse">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-3">رقم الفاتورة</th>
                  <th className="py-2.5 px-3">التاريخ</th>
                  <th className="py-2.5 px-3">النمط</th>
                  <th className="py-2.5 px-3">العميل</th>
                  <th className="py-2.5 px-3">الفرع</th>
                  <th className="py-2.5 px-3 text-left">الصافي</th>
                  <th className="py-2.5 px-3 text-center">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {salesHistory.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-400">
                      لا توجد فواتير مبيعات مطابقة للبحث.
                    </td>
                  </tr>
                ) : (
                  salesHistory.map((inv) => (
                    <tr
                      key={inv.id}
                      onClick={() => setPreviewInvoice(inv)}
                      className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50"
                    >
                      <td className="py-2.5 px-3 font-mono-tabular font-bold text-teal-700 dark:text-teal-400">
                        {inv.invoiceNumber}
                      </td>
                      <td className="py-2.5 px-3 tabular-nums whitespace-nowrap">
                        {inv.invoiceDate || formatDateEn(inv.createdAt)}
                      </td>
                      <td className="py-2.5 px-3 font-semibold whitespace-nowrap">
                        {getInvoiceCategoryLabel(inv.invoiceCategory || 'cash')}
                      </td>
                      <td className="py-2.5 px-3">{inv.customerName || 'عميل نقدي عابر'}</td>
                      <td className="py-2.5 px-3 text-slate-500">
                        {branches.find((b) => b.id === inv.branchId)?.name || '—'}
                      </td>
                      <td className="py-2.5 px-3 text-left font-extrabold tabular-nums whitespace-nowrap">
                        {formatMoney(inv.netTotal)}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPreviewInvoice(inv);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showCameraModal && (
        <CameraBarcodeModal
          onScan={(code) => {
            const ok = handleBarcodeMatch(code);
            if (ok) setShowCameraModal(false);
            return ok;
          }}
          onClose={() => setShowCameraModal(false)}
        />
      )}

      <StatementDocPreviewModal
        target={previewInvoice ? { kind: 'invoice', doc: previewInvoice } : null}
        defaultTemplateKey={selectedTemplateKey}
        defaultDotMatrix={selectedDotMatrix}
        onClose={() => setPreviewInvoice(null)}
      />
    </div>
  );
};
