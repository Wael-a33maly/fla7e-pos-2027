import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Banknote,
  Calendar,
  Check,
  ClipboardList,
  Download,
  Edit3,
  Eye,
  ExternalLink,
  FilePlus2,
  History,
  Lock,
  Minus,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Tag,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { exportCsv, usePos } from '../context/PosContext';
import { Product, ProductVariant, PurchaseInvoice } from '../types/pos';
import { formatDateEn, formatDateTimeEn, formatTimeEn } from '../utils/formatters';
import { isDateInLockedPeriod } from '../utils/accountingCore';
import { computeVoucherSupplierApDelta } from '../utils/partyLedgerHelpers';
import { BarcodeSvg } from './BarcodeSvg';
import { CameraBarcodeModal } from './CameraBarcodeModal';
import { CompanyDocumentHeader } from './CompanyDocumentHeader';
import { printDocument } from '../utils/print';
import { PurchaseOrdersPanel } from './purchases/PurchaseOrdersPanel';
import { PurchaseLabelsPrintModal } from './purchases/PurchaseLabelsPrintModal';
import { ProductScanInput, ProductScanOption } from './ui/ProductScanInput';
import { SearchableOption, SearchablePicker } from './ui/SearchablePicker';
import { PdfShareMenu } from './ui/PdfShareMenu';
import { buildPurchaseShareText } from '../utils/shareDocument';
import { buildConfiguredOrSequentialInvoiceNumber } from '../utils/safeMath';
import { getVariantWarehouseStock, resolveDefaultWarehouseForBranch } from '../utils/warehouseHelpers';
import {
  convertQtyToBase,
  getEffectiveVariantUnits,
  isMultiUnitEnabled,
  isProductStockable,
  NON_STOCKABLE_PURCHASE_ERROR,
  resolveVariantUnitCost,
} from '../utils/variantUnits';

type DraftItem = PurchaseInvoice['items'][number] & {
  barcode?: string;
  sku?: string;
};

interface SearchableVariantOption {
  product: Product;
  variant: ProductVariant;
  stockInBranch: number;
}

const getTodayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const PurchasesView: React.FC = () => {
  const {
    currentTenant,
    branches,
    warehouses,
    currentBranch,
    currentUser,
    isSuperAdmin,
    can,
    canAccessRecord,
    products,
    units,
    suppliers,
    purchases,
    accountingVouchers,
    formatMoney,
    addPurchase,
    updatePurchase,
    deletePurchase,
    notifyToast,
    activeSubTab,
    setActiveSubTab,
    navigateTo,
  } = usePos();

  const canManagePurchases = can('purchases.manage');
  const canDeletePurchases = can('purchases.delete');

  const decimals = currentTenant.settings.decimals;
  const lockedUntilDate = currentTenant.settings.accountingPeriodLockDate || '';

  // Sub-tabs under المشتريات (strictly separated Purchase vs. Return)
  const [activeViewTab, setActiveViewTab] = useState<'create' | 'return' | 'history' | 'orders'>('create');

  const generateRefNo = (docType: 'purchase' | 'purchase_return') =>
    buildConfiguredOrSequentialInvoiceNumber({
      tenantSettings: currentTenant.settings,
      type: docType,
      branchPrefix: currentBranch.code || 'MAIN',
      existingBranchNums: purchases.filter((p) => p.branchId === currentBranch.id).map((p) => p.referenceNo),
      existingAllNums: purchases.map((p) => p.referenceNo),
    }).invoiceNumber;

  // Create / Edit / Return Purchase Form State
  const [editingPurchase, setEditingPurchase] = useState<PurchaseInvoice | null>(null);
  const [returnSourceRef, setReturnSourceRef] = useState<string | null>(null);
  const [purType, setPurType] = useState<'purchase' | 'purchase_return'>('purchase');
  const [purDate, setPurDate] = useState<string>(() => getTodayIso());
  const [purNotes, setPurNotes] = useState<string>('');
  const [purSupplierInvNo, setPurSupplierInvNo] = useState<string>('');
  const [purPaymentMethod, setPurPaymentMethod] = useState<string>('نقدي / الخزينة الرئيسية');
  const [purReferenceNo, setPurReferenceNo] = useState(() => generateRefNo('purchase'));
  const [purBranchId, setPurBranchId] = useState(currentBranch.id);
  const [purWarehouseId, setPurWarehouseId] = useState<string>(
    () => resolveDefaultWarehouseForBranch(warehouses, currentBranch.id)?.id || ''
  );
  const [purSupplierId, setPurSupplierId] = useState(suppliers[0]?.id || '');
  const [draftItems, setDraftItems] = useState<DraftItem[]>([]);
  const [purPaid, setPurPaid] = useState('0');
  const [paidManuallyEdited, setPaidManuallyEdited] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [pendingPrintAfterSave, setPendingPrintAfterSave] = useState(false);
  const printAfterSaveRef = useRef(false);
  const [labelPrintPurchase, setLabelPrintPurchase] = useState<PurchaseInvoice | null>(null);

  // Sync activeViewTab from sidebar / command palette navigation
  useEffect(() => {
    if (
      activeSubTab === 'create' ||
      activeSubTab === 'return' ||
      activeSubTab === 'history' ||
      activeSubTab === 'orders'
    ) {
      setActiveViewTab(activeSubTab);
      if (activeSubTab === 'create' && !editingPurchase) {
        setPurType('purchase');
        setReturnSourceRef(null);
        setPurReferenceNo((prev) => (prev.startsWith('PUR-') ? prev : generateRefNo('purchase')));
      } else if (activeSubTab === 'return' && !editingPurchase) {
        setPurType('purchase_return');
        setPurReferenceNo((prev) => (prev.startsWith('PR-') ? prev : generateRefNo('purchase_return')));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSubTab]);

  // Live computed supplier account balances (matching SuppliersView & Accounting Engine)
  const supplierAccountMap = useMemo(() => {
    const map = new Map<
      string,
      {
        openingBalance: number;
        totalPurchases: number;
        totalReturns: number;
        totalPaid: number;
        currentBalance: number;
      }
    >();
    const scopedPur = purchases.filter((p) => canAccessRecord({ userId: p.userId, branchId: p.branchId }));
    const scopedV = accountingVouchers.filter(
      (v) =>
        v.status !== 'draft' &&
        Boolean(v.partyId) &&
        (v.partyType === 'supplier' || computeVoucherSupplierApDelta(v) !== 0) &&
        canAccessRecord({ userId: v.userId, branchId: v.branchId })
    );
    for (const s of suppliers) {
      const tx = scopedPur.filter((p) => p.supplierId === s.id);
      const vList = scopedV.filter((v) => v.partyId === s.id);
      const totalPurchases = tx.filter((p) => p.type === 'purchase').reduce((sum, p) => sum + p.totalAmount, 0);
      const totalReturns = tx.filter((p) => p.type === 'purchase_return').reduce((sum, p) => sum + p.totalAmount, 0);
      const purchasePaid =
        tx.filter((p) => p.type === 'purchase').reduce((sum, p) => sum + p.paidAmount, 0) -
        tx.filter((p) => p.type === 'purchase_return').reduce((sum, p) => sum + p.paidAmount, 0);
      const netVoucherDelta = vList.reduce((sum, v) => sum + computeVoucherSupplierApDelta(v), 0);
      const totalPaid = purchasePaid - netVoucherDelta;
      const currentBalance = s.openingBalance + totalPurchases - totalReturns - purchasePaid + netVoucherDelta;
      map.set(s.id, { openingBalance: s.openingBalance, totalPurchases, totalReturns, totalPaid, currentBalance });
    }
    return map;
  }, [accountingVouchers, canAccessRecord, purchases, suppliers]);

  const selectedSupplier = useMemo(
    () => suppliers.find((s) => s.id === purSupplierId) || null,
    [purSupplierId, suppliers]
  );

  const selectedSupplierAccount = selectedSupplier ? supplierAccountMap.get(selectedSupplier.id) || null : null;

  const supplierOptions = useMemo<SearchableOption[]>(
    () =>
      suppliers.map((s) => {
        const acc = supplierAccountMap.get(s.id);
        const bal = acc?.currentBalance ?? s.openingBalance;
        return {
          value: s.id,
          label: s.name,
          sublabel: [s.phone ? `هاتف: ${s.phone}` : '', s.taxNumber ? `ضريبي: ${s.taxNumber}` : '']
            .filter(Boolean)
            .join(' · ') || undefined,
          badge: formatMoney(bal),
          keywords: `${s.name} ${s.phone || ''} ${s.taxNumber || ''} ${s.id}`,
        };
      }),
    [formatMoney, supplierAccountMap, suppliers]
  );

  const recentBranchPurchasesForReturn = useMemo(
    () =>
      purchases
        .filter((p) => p.type === 'purchase' && canAccessRecord({ userId: p.userId, branchId: p.branchId }))
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        .slice(0, 40),
    [canAccessRecord, purchases]
  );

  // Modals & row states
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [previewPurchase, setPreviewPurchase] = useState<PurchaseInvoice | null>(null);
  const purchasePrintRef = useRef<HTMLDivElement>(null);
  const [settlePurchase, setSettlePurchase] = useState<PurchaseInvoice | null>(null);
  const [settleAmount, setSettleAmount] = useState('');

  // History Filters & Sorting
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'purchase' | 'purchase_return'>('all');
  const [paymentStatusFilter, setPaymentStatusFilter] = useState<'all' | 'paid' | 'unpaid'>('all');
  const [branchFilter, setBranchFilter] = useState<string>(!isSuperAdmin ? currentBranch.id : 'all');
  const [supplierFilter, setSupplierFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'amount_desc' | 'amount_asc' | 'remaining_desc'>('newest');

  const isDateLocked = useMemo(
    () => Boolean(lockedUntilDate && isDateInLockedPeriod(purDate, lockedUntilDate)),
    [lockedUntilDate, purDate]
  );

  const switchViewTab = (next: 'create' | 'return' | 'history' | 'orders') => {
    if (next === 'create' || next === 'return') {
      const targetType: 'purchase' | 'purchase_return' = next === 'return' ? 'purchase_return' : 'purchase';
      if (editingPurchase && editingPurchase.type !== targetType) {
        resetForm(targetType);
      } else if (!editingPurchase && purType !== targetType) {
        setPurType(targetType);
        setReturnSourceRef(null);
        setPurReferenceNo(generateRefNo(targetType));
        setDraftItems([]);
        setPurPaid('0');
        setPaidManuallyEdited(false);
        setPurNotes('');
      }
    }
    setActiveViewTab(next);
    setActiveSubTab(next);
  };

  const effectiveBranchId = !isSuperAdmin ? currentBranch.id : purBranchId;

  const branchWarehouses = useMemo(
    () => warehouses.filter((w) => w.branchId === effectiveBranchId && w.active),
    [effectiveBranchId, warehouses]
  );

  useEffect(() => {
    if (!branchWarehouses.some((w) => w.id === purWarehouseId)) {
      const def = resolveDefaultWarehouseForBranch(warehouses, effectiveBranchId);
      setPurWarehouseId(def?.id || branchWarehouses[0]?.id || '');
    }
  }, [branchWarehouses, effectiveBranchId, purWarehouseId, warehouses]);

  const effectiveWarehouseId =
    branchWarehouses.some((w) => w.id === purWarehouseId)
      ? purWarehouseId
      : resolveDefaultWarehouseForBranch(warehouses, effectiveBranchId)?.id || '';

  const allVariantOptions = useMemo<SearchableVariantOption[]>(() => {
    const list: SearchableVariantOption[] = [];
    products.forEach((product) => {
      if (!product.branchIds.includes(effectiveBranchId)) return;
      product.variants.forEach((variant) => {
        list.push({
          product,
          variant,
          stockInBranch: getVariantWarehouseStock(variant, effectiveWarehouseId, effectiveBranchId, warehouses),
        });
      });
    });
    return list;
  }, [effectiveBranchId, effectiveWarehouseId, products, warehouses]);

  const scanOptions = useMemo<ProductScanOption[]>(
    () =>
      allVariantOptions.map((opt) => ({
        productId: opt.product.id,
        variantId: opt.variant.id,
        productName: opt.product.name,
        variantName: opt.variant.name,
        barcode: opt.variant.barcode,
        sku: opt.variant.sku,
        pluCode: opt.variant.pluCode,
        priceLabel: formatMoney(opt.variant.cost),
        stockLabel: isProductStockable(opt.product)
          ? `رصيد: ${opt.stockInBranch}`
          : 'غير مخزني — لا يمكن شراؤه',
      })),
    [allVariantOptions, formatMoney]
  );

  const returnSourceOptions = useMemo<SearchableOption[]>(
    () =>
      recentBranchPurchasesForReturn.map((p) => ({
        value: p.id,
        label: `${p.referenceNo} — ${p.supplierName}`,
        sublabel: `${p.invoiceDate || formatDateEn(p.createdAt)}${p.supplierInvoiceNo ? ` · فاتورة مورد: ${p.supplierInvoiceNo}` : ''}`,
        badge: formatMoney(p.totalAmount),
        keywords: `${p.referenceNo} ${p.supplierInvoiceNo || ''} ${p.supplierName}`,
      })),
    [formatMoney, recentBranchPurchasesForReturn]
  );

  const draftTotal = useMemo(() => {
    const raw = draftItems.reduce((sum, it) => sum + it.lineTotal, 0);
    return Number(raw.toFixed(decimals));
  }, [decimals, draftItems]);

  const syncPaidIfAuto = (nextTotal: number) => {
    if (!paidManuallyEdited) {
      setPurPaid(nextTotal.toFixed(decimals));
    }
  };

  const addOrIncrementVariant = (option: SearchableVariantOption) => {
    const { product, variant } = option;
    if (!isProductStockable(product)) {
      notifyToast('error', NON_STOCKABLE_PURCHASE_ERROR);
      return;
    }
    const baseVu = getEffectiveVariantUnits(variant, currentTenant.settings)[0];
    const defaultUnitId = baseVu?.unitId || variant.unitId;
    const defaultUnitName =
      units.find((u) => u.id === defaultUnitId)?.shortName ||
      units.find((u) => u.id === defaultUnitId)?.name ||
      '';
    let nextItems: DraftItem[];
    const existingIdx = draftItems.findIndex(
      (i) => i.productId === product.id && i.variantId === variant.id && (i.unitId || variant.unitId) === defaultUnitId
    );

    if (existingIdx >= 0) {
      nextItems = draftItems.map((it, idx) => {
        if (idx !== existingIdx) return it;
        const nextQty = Number((it.qty + 1).toFixed(3));
        return {
          ...it,
          qty: nextQty,
          qtyBase: convertQtyToBase(nextQty, it.conversionFactor),
          lineTotal: Number((nextQty * it.unitCost).toFixed(decimals)),
        };
      });
    } else {
      const unitCost = variant.cost;
      nextItems = [
        ...draftItems,
        {
          productId: product.id,
          variantId: variant.id,
          productName: product.name,
          variantName: variant.name,
          unitId: defaultUnitId,
          unitName: defaultUnitName || undefined,
          conversionFactor: 1,
          qtyBase: 1,
          qty: 1,
          unitCost,
          lineTotal: Number(unitCost.toFixed(decimals)),
          barcode: variant.barcode,
          sku: variant.sku,
        },
      ];
    }

    setDraftItems(nextItems);
    const nextTotal = Number(nextItems.reduce((s, i) => s + i.lineTotal, 0).toFixed(decimals));
    syncPaidIfAuto(nextTotal);
  };

  const handleCameraBarcodeScan = (code: string): boolean => {
    const clean = code.trim().toLowerCase();
    const matched = allVariantOptions.find(
      ({ variant }) =>
        (variant.barcode || '').toLowerCase() === clean ||
        (variant.sku || '').toLowerCase() === clean ||
        (variant.pluCode || '').toLowerCase() === clean
    );
    if (!matched) {
      notifyToast('warning', `لم يتم العثور على منتج بالباركود "${code}" في هذا الفرع.`);
      return false;
    }
    addOrIncrementVariant(matched);
    notifyToast('success', `تمت إضافة: ${matched.product.name} (${matched.variant.name})`);
    return true;
  };

  const updateLineQty = (idx: number, rawQty: string) => {
    const qty = Math.max(0.001, parseFloat(rawQty) || 0);
    const nextItems = draftItems.map((it, i) =>
      i === idx
        ? {
            ...it,
            qty,
            qtyBase: convertQtyToBase(qty, it.conversionFactor),
            lineTotal: Number((qty * it.unitCost).toFixed(decimals)),
          }
        : it
    );
    setDraftItems(nextItems);
    const nextTotal = Number(nextItems.reduce((s, i) => s + i.lineTotal, 0).toFixed(decimals));
    syncPaidIfAuto(nextTotal);
  };

  const updateLineUnit = (idx: number, nextUnitId: string) => {
    const nextItems = draftItems.map((it, i) => {
      if (i !== idx) return it;
      const opt = allVariantOptions.find(
        (x) => x.product.id === it.productId && x.variant.id === it.variantId
      );
      if (!opt) return it;
      const effUnits = getEffectiveVariantUnits(opt.variant, currentTenant.settings);
      const vu = effUnits.find((u) => u.unitId === nextUnitId);
      if (!vu) return it;
      const uName =
        units.find((u) => u.id === vu.unitId)?.shortName ||
        units.find((u) => u.id === vu.unitId)?.name ||
        '';
      const nextCost = resolveVariantUnitCost(opt.variant, vu, Math.max(2, decimals));
      return {
        ...it,
        unitId: vu.unitId,
        variantUnitId: vu.isBase ? undefined : vu.id,
        unitName: uName || undefined,
        conversionFactor: vu.conversionFactor,
        qtyBase: convertQtyToBase(it.qty, vu.conversionFactor),
        unitCost: nextCost,
        lineTotal: Number((it.qty * nextCost).toFixed(decimals)),
      };
    });
    setDraftItems(nextItems);
    const nextTotal = Number(nextItems.reduce((s, i) => s + i.lineTotal, 0).toFixed(decimals));
    syncPaidIfAuto(nextTotal);
  };

  const updateLineCost = (idx: number, rawCost: string) => {
    const unitCost = Math.max(0, parseFloat(rawCost) || 0);
    const nextItems = draftItems.map((it, i) =>
      i === idx
        ? {
            ...it,
            unitCost,
            lineTotal: Number((it.qty * unitCost).toFixed(decimals)),
          }
        : it
    );
    setDraftItems(nextItems);
    const nextTotal = Number(nextItems.reduce((s, i) => s + i.lineTotal, 0).toFixed(decimals));
    syncPaidIfAuto(nextTotal);
  };

  const removeLineItem = (idx: number) => {
    const nextItems = draftItems.filter((_, i) => i !== idx);
    setDraftItems(nextItems);
    const nextTotal = Number(nextItems.reduce((s, i) => s + i.lineTotal, 0).toFixed(decimals));
    syncPaidIfAuto(nextTotal);
  };

  const resetForm = (type: 'purchase' | 'purchase_return' = activeViewTab === 'return' ? 'purchase_return' : 'purchase') => {
    setEditingPurchase(null);
    setReturnSourceRef(null);
    setPurType(type);
    setPurDate(getTodayIso());
    setPurNotes('');
    setPurSupplierInvNo('');
    setPurPaymentMethod('نقدي / الخزينة الرئيسية');
    setPurReferenceNo(generateRefNo(type));
    setPurBranchId(currentBranch.id);
    setPurSupplierId(suppliers[0]?.id || '');
    setDraftItems([]);
    setPurPaid('0');
    setPaidManuallyEdited(false);
  };

  const handleLoadForEdit = (p: PurchaseInvoice) => {
    if (!canManagePurchases || !canAccessRecord({ userId: p.userId, branchId: p.branchId })) {
      notifyToast('error', 'ليس لديك صلاحية لتعديل هذه الفاتورة.');
      return;
    }
    const effectiveDate = p.invoiceDate || p.createdAt.slice(0, 10);
    if (lockedUntilDate && isDateInLockedPeriod(effectiveDate, lockedUntilDate)) {
      notifyToast('error', `لا يمكن تعديل مستند مؤرخ ضمن الفترة المحاسبية المقفلة (حتى ${lockedUntilDate}).`);
      return;
    }
    setEditingPurchase(p);
    setReturnSourceRef(null);
    setPurType(p.type);
    setPurDate(effectiveDate);
    setPurNotes(p.notes || '');
    setPurSupplierInvNo(p.supplierInvoiceNo || '');
    setPurPaymentMethod(p.paymentMethodName || 'نقدي / الخزينة الرئيسية');
    setPurReferenceNo(p.referenceNo);
    setPurBranchId(!isSuperAdmin ? currentBranch.id : p.branchId);
    setPurWarehouseId(
      p.warehouseId || resolveDefaultWarehouseForBranch(warehouses, !isSuperAdmin ? currentBranch.id : p.branchId)?.id || ''
    );
    setPurSupplierId(p.supplierId);
    setDraftItems(
      p.items.map((it) => {
        const prod = products.find((pr) => pr.id === it.productId);
        const variant = prod?.variants.find((vr) => vr.id === it.variantId);
        return {
          ...it,
          barcode: variant?.barcode,
          sku: variant?.sku,
        };
      })
    );
    setPurPaid(String(p.paidAmount));
    setPaidManuallyEdited(true);
    const nextTab = p.type === 'purchase_return' ? 'return' : 'create';
    setActiveViewTab(nextTab);
    setActiveSubTab(nextTab);
  };

  const handleCreateReturnFromPurchase = (p: PurchaseInvoice) => {
    if (!canManagePurchases || !canAccessRecord({ userId: p.userId, branchId: p.branchId })) {
      notifyToast('error', 'ليس لديك صلاحية لإنشاء مرتجع لهذه الفاتورة.');
      return;
    }
    setEditingPurchase(null);
    setReturnSourceRef(p.referenceNo);
    setPurType('purchase_return');
    setPurDate(getTodayIso());
    setPurNotes(`مرتجع مستند إلى الفاتورة ${p.referenceNo}`);
    setPurSupplierInvNo(p.supplierInvoiceNo || '');
    setPurPaymentMethod(p.paymentMethodName || 'نقدي / الخزينة الرئيسية');
    setPurReferenceNo(generateRefNo('purchase_return'));
    setPurBranchId(!isSuperAdmin ? currentBranch.id : p.branchId);
    setPurWarehouseId(
      p.warehouseId || resolveDefaultWarehouseForBranch(warehouses, !isSuperAdmin ? currentBranch.id : p.branchId)?.id || ''
    );
    setPurSupplierId(p.supplierId);
    setDraftItems(
      p.items.map((it) => {
        const prod = products.find((pr) => pr.id === it.productId);
        const variant = prod?.variants.find((vr) => vr.id === it.variantId);
        return {
          ...it,
          barcode: variant?.barcode,
          sku: variant?.sku,
        };
      })
    );
    setPurPaid(p.totalAmount.toFixed(decimals));
    setPaidManuallyEdited(false);
    setActiveViewTab('return');
    setActiveSubTab('return');
  };

  const exportSingleInvoiceCsv = (inv: {
    referenceNo: string;
    type: 'purchase' | 'purchase_return';
    dateStr: string;
    supplierName: string;
    supplierTax?: string;
    branchName: string;
    warehouseName?: string;
    notes?: string;
    totalAmount: number;
    paidAmount: number;
    items: { productName: string; variantName: string; qty: number; unitCost: number; lineTotal: number }[];
  }) => {
    exportCsv(
      `${inv.type === 'purchase' ? 'purchase' : 'purchase-return'}-${inv.referenceNo}.csv`,
      ['المرجع', 'النوع', 'التاريخ', 'المورد', 'الرقم الضريبي للمورد', 'الفرع', 'المخزن', 'الصنف', 'التباين', 'الكمية', 'التكلفة', 'الإجمالي الفرعي', 'إجمالي الفاتورة', 'المدفوع', 'المتبقي', 'ملاحظات'],
      inv.items.map((it) => [
        inv.referenceNo,
        inv.type === 'purchase' ? 'فاتورة مشتريات' : 'مرتجع مشتريات',
        inv.dateStr,
        inv.supplierName,
        inv.supplierTax || '',
        inv.branchName,
        inv.warehouseName || '',
        it.productName,
        it.variantName,
        it.qty,
        it.unitCost,
        it.lineTotal,
        inv.totalAmount,
        inv.paidAmount,
        Number((inv.totalAmount - inv.paidAmount).toFixed(decimals)),
        inv.notes || '',
      ])
    );
  };

  const handleSubmitInvoice = (e: React.FormEvent) => {
    e.preventDefault();
    const shouldPrint = printAfterSaveRef.current || pendingPrintAfterSave;
    printAfterSaveRef.current = false;
    setPendingPrintAfterSave(false);

    if (!canManagePurchases) {
      notifyToast('error', 'ليس لديك صلاحية لحفظ أو تعديل فواتير المشتريات.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(purDate)) {
      notifyToast('warning', 'يرجى تحديد تاريخ صحيح للفاتورة.');
      return;
    }
    if (isDateLocked) {
      notifyToast('error', `التاريخ ${purDate} يقع ضمن الفترة المحاسبية المقفلة (حتى ${lockedUntilDate}).`);
      return;
    }
    if (draftItems.length === 0) {
      notifyToast('warning', 'يرجى إضافة صنف واحد على الأقل عبر البحث أو مسح الباركود.');
      return;
    }
    const sup = suppliers.find((s) => s.id === purSupplierId);
    if (!sup) {
      notifyToast('warning', 'يرجى البحث عن حساب المورد واختياره أولاً.');
      return;
    }

    const cleanItems: PurchaseInvoice['items'] = draftItems.map(
      ({
        productId,
        variantId,
        productName,
        variantName,
        unitId,
        variantUnitId,
        unitName,
        conversionFactor,
        qtyBase,
        qty,
        unitCost,
        lineTotal,
      }) => {
        const cf = Number(conversionFactor || 1);
        return {
          productId,
          variantId,
          productName,
          variantName,
          ...(unitId ? { unitId } : {}),
          ...(variantUnitId ? { variantUnitId } : {}),
          ...(unitName ? { unitName } : {}),
          ...(cf !== 1 ? { conversionFactor: cf } : {}),
          qtyBase: qtyBase ?? convertQtyToBase(qty, cf),
          qty,
          unitCost,
          lineTotal,
        };
      }
    );

    const activeDocType: 'purchase' | 'purchase_return' = activeViewTab === 'return' ? 'purchase_return' : purType;
    const paidNum = Math.max(0, Math.min(draftTotal, parseFloat(purPaid) || 0));
    const finalRef = purReferenceNo.trim() || generateRefNo(activeDocType);
    const selectedWh = warehouses.find((w) => w.id === effectiveWarehouseId);
    const trimmedNotes = purNotes.trim() || undefined;

    if (editingPurchase) {
      const updatedRecord: PurchaseInvoice = {
        ...editingPurchase,
        branchId: effectiveBranchId,
        warehouseId: selectedWh?.id || effectiveWarehouseId || undefined,
        warehouseName: selectedWh?.name || undefined,
        supplierId: sup.id,
        supplierName: sup.name,
        referenceNo: finalRef,
        supplierInvoiceNo: purSupplierInvNo.trim() || undefined,
        type: activeDocType,
        invoiceDate: purDate,
        paymentMethodName: purPaymentMethod.trim() || undefined,
        notes: trimmedNotes,
        totalAmount: draftTotal,
        paidAmount: paidNum,
        items: cleanItems,
        userName: currentUser.name,
      };
      const ok = updatePurchase(updatedRecord);
      if (ok) {
        if (shouldPrint) setPreviewPurchase(updatedRecord);
        resetForm(activeDocType);
        setActiveViewTab('history');
        setActiveSubTab('history');
      }
      return;
    }

    const newPayload = {
      branchId: effectiveBranchId,
      warehouseId: selectedWh?.id || effectiveWarehouseId || undefined,
      warehouseName: selectedWh?.name || undefined,
      supplierId: sup.id,
      supplierName: sup.name,
      referenceNo: finalRef,
      supplierInvoiceNo: purSupplierInvNo.trim() || undefined,
      type: activeDocType,
      invoiceDate: purDate,
      paymentMethodName: purPaymentMethod.trim() || undefined,
      notes: trimmedNotes,
      totalAmount: draftTotal,
      paidAmount: paidNum,
      items: cleanItems,
      userName: currentUser.name,
    };
    const ok = addPurchase(newPayload);
    if (ok) {
      if (shouldPrint) {
        setPreviewPurchase({
          ...newPayload,
          id: `preview_${Date.now()}`,
          tenantId: currentTenant.id,
          userId: currentUser.id,
          createdAt: `${purDate}T12:00:00.000Z`,
        });
      }
      resetForm(activeDocType);
    }
  };

  const handleConfirmSettle = (e: React.FormEvent) => {
    e.preventDefault();
    if (!settlePurchase) return;
    const remaining = Math.max(0, settlePurchase.totalAmount - settlePurchase.paidAmount);
    const payVal = parseFloat(settleAmount) || 0;
    if (payVal <= 0) {
      notifyToast('warning', 'أدخل مبلغ سداد أكبر من صفر.');
      return;
    }
    const applied = Math.min(remaining, payVal);
    const nextPaid = Number((settlePurchase.paidAmount + applied).toFixed(decimals));
    updatePurchase({
      ...settlePurchase,
      paidAmount: nextPaid,
    });
    setSettlePurchase(null);
    setSettleAmount('');
  };

  // Filtered History
  const filteredPurchases = useMemo(() => {
    const q = search.trim().toLowerCase();
    const fromTime = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
    const toTime = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() : null;

    const effectiveHistoryBranch = isSuperAdmin ? branchFilter : currentBranch.id;

    const list = purchases.filter((p) => {
      if (!canAccessRecord({ userId: p.userId, branchId: p.branchId })) return false;
      if (effectiveHistoryBranch !== 'all' && p.branchId !== effectiveHistoryBranch) return false;
      if (supplierFilter !== 'all' && p.supplierId !== supplierFilter) return false;
      if (typeFilter !== 'all' && p.type !== typeFilter) return false;

      const remaining = p.totalAmount - p.paidAmount;
      if (paymentStatusFilter === 'paid' && remaining > 0.001) return false;
      if (paymentStatusFilter === 'unpaid' && remaining <= 0.001) return false;

      const createdTime = new Date(p.createdAt).getTime();
      if (fromTime !== null && createdTime < fromTime) return false;
      if (toTime !== null && createdTime > toTime) return false;

      if (!q) return true;
      return (
        p.referenceNo.toLowerCase().includes(q) ||
        p.supplierName.toLowerCase().includes(q) ||
        p.userName.toLowerCase().includes(q) ||
        p.items.some((it) => it.productName.toLowerCase().includes(q) || it.variantName.toLowerCase().includes(q))
      );
    });

    return [...list].sort((a, b) => {
      switch (sortBy) {
        case 'oldest':
          return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        case 'amount_desc':
          return b.totalAmount - a.totalAmount;
        case 'amount_asc':
          return a.totalAmount - b.totalAmount;
        case 'remaining_desc':
          return (b.totalAmount - b.paidAmount) - (a.totalAmount - a.paidAmount);
        case 'newest':
        default:
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
    });
  }, [
    branchFilter,
    canAccessRecord,
    currentBranch.id,
    dateFrom,
    dateTo,
    isSuperAdmin,
    paymentStatusFilter,
    purchases,
    search,
    sortBy,
    supplierFilter,
    typeFilter,
  ]);

  const stats = useMemo(() => {
    const purList = filteredPurchases.filter((p) => p.type === 'purchase');
    const retList = filteredPurchases.filter((p) => p.type === 'purchase_return');
    const totalPur = purList.reduce((s, p) => s + p.totalAmount, 0);
    const totalRet = retList.reduce((s, p) => s + p.totalAmount, 0);
    const totalPaid = purList.reduce((s, p) => s + p.paidAmount, 0) - retList.reduce((s, p) => s + p.paidAmount, 0);
    const totalRemaining = totalPur - totalRet - totalPaid;
    return { totalPur, totalRet, totalPaid, totalRemaining };
  }, [filteredPurchases]);

  const draftRemaining = Math.max(0, Number((draftTotal - (parseFloat(purPaid) || 0)).toFixed(decimals)));

  return (
    <div className="space-y-5">
      {/* Report Print Header (only when printing history report, not modal preview) */}
      {!previewPurchase && (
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
              <div className="text-lg font-bold">{currentTenant.name} — سجل فواتير ومرتجعات المشتريات</div>
              <div className="text-slate-600 mt-1 flex flex-wrap gap-4">
                <span>تاريخ الطباعة: {formatDateTimeEn(new Date())}</span>
                <span>عدد الفواتير: {filteredPurchases.length}</span>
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

      {/* Main Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            {activeViewTab === 'create' ? (
              <span className="inline-flex w-9 h-9 rounded-xl bg-teal-700 text-white items-center justify-center shrink-0">
                <FilePlus2 className="w-5 h-5" />
              </span>
            ) : activeViewTab === 'return' ? (
              <span className="inline-flex w-9 h-9 rounded-xl bg-rose-600 text-white items-center justify-center shrink-0">
                <RotateCcw className="w-5 h-5" />
              </span>
            ) : null}
            <span>
              {activeViewTab === 'create'
                ? 'فاتورة مشتريات'
                : activeViewTab === 'return'
                ? 'مرتجع مشتريات'
                : activeViewTab === 'orders'
                ? 'أوامر الشراء والاستلام (PO → GRN)'
                : 'سجل المشتريات والمرتجعات'}
            </span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {activeViewTab === 'create'
              ? 'إضافة مخزون جديد وربط الفاتورة تلقائياً بتاريخها وحساب المورد والنظام المحاسبي'
              : activeViewTab === 'return'
              ? 'إرجاع بضاعة للمورد وخصمها من المخزون وتخفيض ذمة المورد محاسبياً بتاريخ المرتجع'
              : activeViewTab === 'orders'
              ? 'إدارة دورة أوامر الشراء للموردين وتحويلها إلى سند استلام وفاتورة مشتريات بضغطة واحدة'
              : 'استعراض وطباعة وتصدير سجل فواتير المشتريات والمرتجعات مع الفلاتر الزمنية'}
          </p>
        </div>
      </div>

      {activeViewTab === 'orders' && <PurchaseOrdersPanel />}

      {/* =========================================================
          DEDICATED SCREENS: فاتورة مشتريات (create) | مرتجع مشتريات (return)
         ========================================================= */}
      {(activeViewTab === 'create' || activeViewTab === 'return') && (
        <form onSubmit={handleSubmitInvoice} className="space-y-4 no-print">
          {(editingPurchase || returnSourceRef) && (
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs">
              <div className="font-semibold text-amber-900 dark:text-amber-200">
                {editingPurchase
                  ? `وضع تعديل ${editingPurchase.type === 'purchase_return' ? 'مرتجع المشتريات' : 'فاتورة المشتريات'}: ${editingPurchase.referenceNo} — سيتم تحديث المخزون وحساب المورد والقيود المحاسبية تلقائياً.`
                  : `إنشاء مرتجع مشتريات مستند إلى الفاتورة: ${returnSourceRef} — يمكنك تعديل الكميات والأصناف قبل الاعتماد.`}
              </div>
              <button
                type="button"
                onClick={() => resetForm(activeViewTab === 'return' ? 'purchase_return' : 'purchase')}
                className="px-3 py-1.5 rounded-lg border border-amber-400 dark:border-amber-700 bg-white dark:bg-slate-900 text-amber-800 dark:text-amber-200 font-semibold hover:bg-amber-100 dark:hover:bg-slate-800"
              >
                إلغاء والبدء بمستند جديد
              </button>
            </div>
          )}

          {isDateLocked && (
            <div className="flex items-center gap-2 px-4 py-3 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 text-xs font-bold">
              <Lock className="w-4 h-4 shrink-0" />
              <span>
                تنبيه إقفال محاسبي: التاريخ المحدد ({purDate}) يقع ضمن الفترة المقفلة حتى {lockedUntilDate}. يرجى اختيار تاريخ بعد فترة الإقفال لحفظ المستند.
              </span>
            </div>
          )}

          {/* Optional source invoice picker on the dedicated Return screen */}
          {activeViewTab === 'return' && !editingPurchase && recentBranchPurchasesForReturn.length > 0 && (
            <div className="bg-rose-50/60 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900/60 rounded-xl p-3.5 grid grid-cols-1 md:grid-cols-12 gap-3 items-center text-xs">
              <div className="md:col-span-5 font-bold text-rose-800 dark:text-rose-300 flex items-center gap-1.5">
                <RotateCcw className="w-4 h-4 shrink-0" />
                <span>استدعاء بنود من فاتورة شراء سابقة (اختياري):</span>
              </div>
              <div className="md:col-span-7">
                <SearchablePicker
                  options={returnSourceOptions}
                  value=""
                  onChange={(id) => {
                    const found = recentBranchPurchasesForReturn.find((p) => p.id === id);
                    if (found) handleCreateReturnFromPurchase(found);
                  }}
                  placeholder="ابحث برقم الفاتورة أو اسم المورد لتحميل الأصناف..."
                  searchPlaceholder="رقم المرجع / فاتورة المورد / الاسم..."
                  clearable={false}
                />
              </div>
            </div>
          )}

          {/* Invoice Header Metadata: Date, Ref, Supplier Invoice No, Branch, Warehouse, Supplier, Payment Method, Notes */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
              <div className="lg:col-span-2">
                <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">
                  {activeViewTab === 'return' ? 'تاريخ المرتجع *' : 'تاريخ الفاتورة *'}
                </label>
                <input
                  type="date"
                  value={purDate}
                  onChange={(e) => setPurDate(e.target.value)}
                  required
                  className={`w-full rounded-xl border px-3 py-2 bg-white dark:bg-slate-950 tabular-nums ${
                    isDateLocked
                      ? 'border-rose-500 ring-1 ring-rose-500'
                      : 'border-slate-300 dark:border-slate-700'
                  }`}
                />
              </div>

              <div className="lg:col-span-2">
                <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">
                  {activeViewTab === 'return' ? 'رقم سند المرتجع *' : 'رقم المرجع الداخلي *'}
                </label>
                <input
                  type="text"
                  value={purReferenceNo}
                  onChange={(e) => setPurReferenceNo(e.target.value)}
                  required
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular font-semibold"
                />
              </div>

              <div className="lg:col-span-2">
                <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">
                  رقم فاتورة المورد الخارجية
                </label>
                <input
                  type="text"
                  value={purSupplierInvNo}
                  onChange={(e) => setPurSupplierInvNo(e.target.value)}
                  placeholder="اختياري (مثال: INV-904)"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
                />
              </div>

              <div className="lg:col-span-3">
                <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">الفرع *</label>
                <select
                  value={effectiveBranchId}
                  disabled={!isSuperAdmin}
                  onChange={(e) => setPurBranchId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 disabled:opacity-75"
                >
                  {(isSuperAdmin ? branches : branches.filter((b) => b.id === currentBranch.id)).map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="lg:col-span-3">
                <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">
                  {activeViewTab === 'return' ? 'المخزن المخصوم منه *' : 'المخزن المستلم *'}
                </label>
                <select
                  value={effectiveWarehouseId}
                  onChange={(e) => setPurWarehouseId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  {branchWarehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Row 2: Searchable Supplier Picker + Live Account Strip + Payment Channel + Notes */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800 items-start">
              <div className="lg:col-span-5">
                <SearchablePicker
                  label="حساب المورد *"
                  options={supplierOptions}
                  value={purSupplierId}
                  onChange={setPurSupplierId}
                  placeholder="ابحث واختر حساب المورد..."
                  searchPlaceholder="الاسم / الهاتف / الرقم الضريبي..."
                  clearable={false}
                  onQuickAdd={() => navigateTo('suppliers', 'create')}
                  quickAddLabel="مورد جديد"
                />
              </div>

              <div className="lg:col-span-3">
                <label className="block mb-1 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  {activeViewTab === 'return' ? 'قناة استرداد المبلغ' : 'وسيلة الدفع / الصندوق'}
                </label>
                <select
                  value={purPaymentMethod}
                  onChange={(e) => setPurPaymentMethod(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
                >
                  <option value="نقدي / الخزينة الرئيسية">نقدي / الخزينة الرئيسية</option>
                  <option value="تحويل بنكي / شبكة">تحويل بنكي / شبكة</option>
                  <option value="آجل على حساب المورد">آجل على حساب المورد</option>
                </select>
              </div>

              <div className="lg:col-span-4">
                <label className="block mb-1 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  ملاحظات المستند
                </label>
                <input
                  type="text"
                  value={purNotes}
                  onChange={(e) => setPurNotes(e.target.value)}
                  placeholder="بيان الشحنة أو شروط المورد (اختياري)..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
            </div>

            {selectedSupplier && selectedSupplierAccount ? (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span className="inline-flex items-center gap-1.5 font-bold text-slate-800 dark:text-slate-100">
                    <User className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
                    <span>{selectedSupplier.name}</span>
                  </span>
                  {selectedSupplier.taxNumber && (
                    <span className="text-[11px] text-slate-500 tabular-nums">
                      الضريبي: {selectedSupplier.taxNumber}
                    </span>
                  )}
                  <span className="text-[11px] text-slate-500 tabular-nums">
                    مشتريات: {formatMoney(selectedSupplierAccount.totalPurchases)}
                  </span>
                  <span className="text-[11px] text-slate-500 tabular-nums">
                    مرتجعات: {formatMoney(selectedSupplierAccount.totalReturns)}
                  </span>
                  <span className="text-[11px] font-bold tabular-nums">
                    الرصيد الحالي:{' '}
                    <span
                      className={
                        selectedSupplierAccount.currentBalance > 0.001
                          ? 'text-amber-600'
                          : selectedSupplierAccount.currentBalance < -0.001
                          ? 'text-emerald-600'
                          : 'text-slate-500'
                      }
                    >
                      {formatMoney(selectedSupplierAccount.currentBalance)}
                    </span>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => navigateTo('suppliers', 'statement')}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-teal-700 dark:text-teal-400 hover:underline shrink-0"
                >
                  <span>كشف الحساب</span>
                  <ExternalLink className="w-3 h-3" />
                </button>
              </div>
            ) : (
              <div className="px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300">
                يرجى اختيار حساب مورد لربط الفاتورة محاسبياً.
              </div>
            )}
          </div>

          {/* Full-width Invoice Items Table + Single-Field Scan/Search Input (no list underneath) */}
          <div className="space-y-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 shrink-0">
                  <h3 className="font-bold text-sm">بنود الفاتورة ({draftItems.length})</h3>
                  {draftItems.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setDraftItems([]);
                        syncPaidIfAuto(0);
                      }}
                      className="text-xs text-rose-600 hover:underline"
                    >
                      تفريغ الأصناف
                    </button>
                  )}
                </div>
                <div className="flex-1 min-w-[260px] max-w-xl">
                  <ProductScanInput
                    options={scanOptions}
                    onSelect={(opt) => {
                      const found = allVariantOptions.find(
                        (x) => x.product.id === opt.productId && x.variant.id === opt.variantId
                      );
                      if (found) addOrIncrementVariant(found);
                    }}
                    onNotFound={(q) =>
                      notifyToast('warning', `لم يتم العثور على منتج مطابق لـ "${q}" في هذا الفرع.`)
                    }
                    onOpenCamera={() => setCameraOpen(true)}
                  />
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right">
                  <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-2.5 px-3">الصنف والتباين</th>
                      <th className="py-2.5 px-3 text-center">المتوفر بالمخزن</th>
                      <th className="py-2.5 px-3 w-36">الكمية</th>
                      <th className="py-2.5 px-3 w-32">تكلفة الوحدة</th>
                      <th className="py-2.5 px-3">الإجمالي الفرعي</th>
                      <th className="py-2.5 px-3 text-left">حذف</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {draftItems.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-10 text-center text-slate-400">
                          امسح الباركود أو ابحث من الحقل أعلاه لإضافة الأصناف إلى الفاتورة.
                        </td>
                      </tr>
                    ) : (
                      draftItems.map((it, idx) => {
                        const opt = allVariantOptions.find(
                          (x) => x.product.id === it.productId && x.variant.id === it.variantId
                        );
                        const effUnits =
                          opt && isMultiUnitEnabled(currentTenant.settings)
                            ? getEffectiveVariantUnits(opt.variant, currentTenant.settings)
                            : [];
                        return (
                          <tr key={`${it.productId}-${it.variantId}-${it.unitId || idx}`}>
                            <td className="py-2.5 px-3">
                              <div className="font-semibold text-slate-900 dark:text-slate-100">{it.productName}</div>
                              <div className="text-[11px] text-slate-500 font-mono-tabular flex flex-wrap items-center gap-1.5">
                                <span>
                                  {it.variantName}
                                  {it.barcode ? ` · ${it.barcode}` : ''}
                                  {it.sku ? ` · ${it.sku}` : ''}
                                </span>
                                {effUnits.length > 1 && opt && (
                                  <select
                                    data-testid={`purchase-unit-select-${it.variantId}`}
                                    value={it.unitId || opt.variant.unitId}
                                    onChange={(e) => updateLineUnit(idx, e.target.value)}
                                    className="rounded border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200 px-1.5 py-0.5 text-[11px] font-bold"
                                  >
                                    {effUnits.map((vu) => {
                                      const uLabel =
                                        units.find((u) => u.id === vu.unitId)?.shortName ||
                                        units.find((u) => u.id === vu.unitId)?.name ||
                                        vu.unitId;
                                      return (
                                        <option key={vu.id} value={vu.unitId}>
                                          {uLabel}
                                        </option>
                                      );
                                    })}
                                  </select>
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-center tabular-nums font-semibold text-slate-600 dark:text-slate-300">
                              {opt ? opt.stockInBranch : '—'}
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => updateLineQty(idx, String(Math.max(0.01, it.qty - 1)))}
                                  className="w-6 h-7 rounded border border-slate-300 dark:border-slate-700 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800"
                                >
                                  <Minus className="w-3 h-3" />
                                </button>
                                <input
                                  type="number"
                                  step="any"
                                  min="0.01"
                                  value={it.qty}
                                  onChange={(e) => updateLineQty(idx, e.target.value)}
                                  className="w-16 text-center rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-1 tabular-nums font-bold"
                                />
                                <button
                                  type="button"
                                  onClick={() => updateLineQty(idx, String(it.qty + 1))}
                                  className="w-6 h-7 rounded border border-slate-300 dark:border-slate-700 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800"
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                              </div>
                            </td>
                            <td className="py-2.5 px-3">
                              <input
                                type="number"
                                step="any"
                                min="0"
                                value={it.unitCost}
                                onChange={(e) => updateLineCost(idx, e.target.value)}
                                className="w-24 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums"
                              />
                            </td>
                            <td className="py-2.5 px-3 tabular-nums font-bold text-teal-700 dark:text-teal-400">
                              {formatMoney(it.lineTotal)}
                            </td>
                            <td className="py-2.5 px-3 text-left">
                              <button
                                type="button"
                                onClick={() => removeLineItem(idx)}
                                className="text-rose-600 hover:underline p-1"
                                title="إزالة الصنف"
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
            </div>

            {/* Totals & Payment Footer */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-500">إجمالي الفاتورة</div>
                  <div className="text-lg font-bold tabular-nums text-teal-700 dark:text-teal-400 mt-1">
                    {formatMoney(draftTotal)}
                  </div>
                </div>

                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-slate-500">
                      {activeViewTab === 'return' ? 'المبلغ المسترد' : 'المبلغ المدفوع'}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setPaidManuallyEdited(true);
                          setPurPaid(draftTotal.toFixed(decimals));
                        }}
                        className="text-[11px] font-bold text-teal-700 dark:text-teal-400 hover:underline"
                      >
                        سداد كامل
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPaidManuallyEdited(true);
                          setPurPaid('0');
                        }}
                        className="text-[11px] font-bold text-amber-600 hover:underline"
                      >
                        آجل (0)
                      </button>
                    </div>
                  </div>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    max={draftTotal}
                    value={purPaid}
                    onChange={(e) => {
                      setPaidManuallyEdited(true);
                      setPurPaid(e.target.value);
                    }}
                    className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-sm font-bold tabular-nums"
                  />
                </div>

                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-500">المتبقي للمورد (آجل)</div>
                  <div
                    className={`text-lg font-bold tabular-nums mt-1 ${
                      draftRemaining > 0 ? 'text-amber-600' : 'text-emerald-600'
                    }`}
                  >
                    {formatMoney(draftRemaining)}
                  </div>
                </div>
              </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={draftItems.length === 0}
                      onClick={() =>
                        exportSingleInvoiceCsv({
                          referenceNo: purReferenceNo.trim() || generateRefNo(activeViewTab === 'return' ? 'purchase_return' : 'purchase'),
                          type: activeViewTab === 'return' ? 'purchase_return' : 'purchase',
                          dateStr: purDate,
                          supplierName: selectedSupplier?.name || '',
                          supplierTax: selectedSupplier?.taxNumber || '',
                          branchName: branches.find((b) => b.id === effectiveBranchId)?.name || '',
                          warehouseName: warehouses.find((w) => w.id === effectiveWarehouseId)?.name || '',
                          notes: purNotes,
                          totalAmount: draftTotal,
                          paidAmount: Math.max(0, Math.min(draftTotal, parseFloat(purPaid) || 0)),
                          items: draftItems,
                        })
                      }
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>تصدير CSV</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => resetForm(activeViewTab === 'return' ? 'purchase_return' : 'purchase')}
                      className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      إعادة تعيين
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="submit"
                      disabled={isDateLocked}
                      onClick={() => {
                        printAfterSaveRef.current = true;
                        setPendingPrintAfterSave(true);
                      }}
                      className="px-4 py-2.5 rounded-lg border border-teal-700 text-teal-800 dark:text-teal-300 dark:border-teal-600 font-semibold hover:bg-teal-50 dark:hover:bg-teal-950/40 flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Printer className="w-4 h-4" />
                      <span>حفظ وطباعة</span>
                    </button>
                    <button
                      type="submit"
                      disabled={isDateLocked}
                      onClick={() => {
                        printAfterSaveRef.current = false;
                        setPendingPrintAfterSave(false);
                      }}
                      className={`px-6 py-2.5 rounded-lg text-white font-semibold flex items-center gap-2 disabled:opacity-50 ${
                        activeViewTab === 'return'
                          ? 'bg-rose-600 hover:bg-rose-700'
                          : 'bg-teal-700 hover:bg-teal-800'
                      }`}
                    >
                      <Check className="w-4 h-4" />
                      <span>
                        {editingPurchase
                          ? activeViewTab === 'return'
                            ? 'حفظ تعديلات المرتجع'
                            : 'حفظ تعديلات الفاتورة'
                          : activeViewTab === 'return'
                          ? 'اعتماد مرتجع المشتريات'
                          : 'اعتماد فاتورة المشتريات'}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
          </div>
        </form>
      )}

      {/* =========================================================
          TAB 2: سجل فواتير المشتريات
         ========================================================= */}
      {activeViewTab === 'history' && (
        <div className={previewPurchase ? 'space-y-5 no-print' : 'space-y-5'}>
          {/* KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">إجمالي المشتريات</div>
              <div className="text-xl font-bold tabular-nums mt-1 text-teal-700 dark:text-teal-400">
                {formatMoney(stats.totalPur)}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">مرتجعات المشتريات</div>
              <div className="text-xl font-bold tabular-nums mt-1 text-rose-600">{formatMoney(stats.totalRet)}</div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">صافي المبالغ المسددة</div>
              <div className="text-xl font-bold tabular-nums mt-1">{formatMoney(stats.totalPaid)}</div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">الرصيد المتبقي للموردين</div>
              <div className="text-xl font-bold tabular-nums mt-1 text-amber-600">{formatMoney(stats.totalRemaining)}</div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            {/* Toolbar + Enhanced Filters */}
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3 no-print">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-sm">سجل فواتير المشتريات ({filteredPurchases.length})</span>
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
                        `purchases-${currentTenant.slug}.csv`,
                        ['المرجع', 'النوع', 'تاريخ الفاتورة', 'وقت التسجيل', 'المورد', 'الرقم الضريبي للمورد', 'الفرع', 'المخزن', 'الأصناف', 'الإجمالي', 'المدفوع', 'المتبقي', 'ملاحظات', 'المسجل'],
                        filteredPurchases.map((p) => {
                          const supObj = suppliers.find((s) => s.id === p.supplierId);
                          return [
                            p.referenceNo,
                            p.type === 'purchase' ? 'فاتورة شراء' : 'مرتجع مشتريات',
                            p.invoiceDate || p.createdAt.slice(0, 10),
                            formatDateTimeEn(p.createdAt),
                            p.supplierName,
                            supObj?.taxNumber || '',
                            branches.find((b) => b.id === p.branchId)?.name || '',
                            p.warehouseName || warehouses.find((w) => w.id === p.warehouseId)?.name || '',
                            p.items.map((it) => `${it.productName} (${it.variantName}) × ${it.qty}`).join(' | '),
                            p.totalAmount,
                            p.paidAmount,
                            p.totalAmount - p.paidAmount,
                            p.notes || '',
                            p.userName,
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

              {/* Filter Row 1: Search & Date Range (بين تاريخين) */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-2 text-xs">
                <div className="relative md:col-span-5">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="بحث بالمرجع أو المورد أو الصنف أو المسجل..."
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-8 pl-3 py-2"
                  />
                </div>

                <div className="md:col-span-7 flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5 flex-1 min-w-[160px]">
                    <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="text-slate-500 shrink-0">من تاريخ:</span>
                    <input
                      type="date"
                      value={dateFrom}
                      onChange={(e) => setDateFrom(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 tabular-nums"
                    />
                  </div>
                  <div className="flex items-center gap-1.5 flex-1 min-w-[160px]">
                    <span className="text-slate-500 shrink-0">إلى تاريخ:</span>
                    <input
                      type="date"
                      value={dateTo}
                      onChange={(e) => setDateTo(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 tabular-nums"
                    />
                  </div>
                  {(dateFrom || dateTo) && (
                    <button
                      type="button"
                      onClick={() => {
                        setDateFrom('');
                        setDateTo('');
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                    >
                      مسح التاريخ
                    </button>
                  )}
                </div>
              </div>

              {/* Filter Row 2: Type, Payment Status, Supplier, Branch, Sort */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 text-xs">
                <select
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value as 'all' | 'purchase' | 'purchase_return')}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                >
                  <option value="all">كل الحركات</option>
                  <option value="purchase">شراء فقط</option>
                  <option value="purchase_return">مرتجع فقط</option>
                </select>

                <select
                  value={paymentStatusFilter}
                  onChange={(e) => setPaymentStatusFilter(e.target.value as 'all' | 'paid' | 'unpaid')}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                >
                  <option value="all">كل حالات السداد</option>
                  <option value="paid">مسددة بالكامل</option>
                  <option value="unpaid">متبقي سداد (آجل)</option>
                </select>

                <select
                  value={supplierFilter}
                  onChange={(e) => setSupplierFilter(e.target.value)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                >
                  <option value="all">كل الموردين</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>

                {isSuperAdmin && (
                  <select
                    value={branchFilter}
                    onChange={(e) => setBranchFilter(e.target.value)}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                  >
                    <option value="all">جميع الفروع</option>
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                )}

                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                >
                  <option value="newest">الأحدث أولاً</option>
                  <option value="oldest">الأقدم أولاً</option>
                  <option value="amount_desc">الأعلى قيمة</option>
                  <option value="amount_asc">الأقل قيمة</option>
                  <option value="remaining_desc">الأعلى متبقي</option>
                </select>
              </div>
            </div>

            {/* Purchases Log Table with Separated Reference & Date Columns */}
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">المرجع</th>
                    <th className="py-2.5 px-3">التاريخ</th>
                    <th className="py-2.5 px-3">المورد</th>
                    <th className="py-2.5 px-3">الفرع والمسجل</th>
                    <th className="py-2.5 px-3">الأصناف</th>
                    <th className="py-2.5 px-3">الإجمالي</th>
                    <th className="py-2.5 px-3">المدفوع</th>
                    <th className="py-2.5 px-3">المتبقي</th>
                    <th className="py-2.5 px-3 text-left no-print">الإجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredPurchases.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-slate-400">
                        لا توجد فواتير مطابقة لمعايير البحث والتاريخ.
                      </td>
                    </tr>
                  ) : (
                    filteredPurchases.map((p) => {
                      const remaining = Number((p.totalAmount - p.paidAmount).toFixed(decimals));
                      const createdDate = new Date(p.createdAt);
                      return (
                        <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <div className="font-mono-tabular font-bold">{p.referenceNo}</div>
                            <div
                              className={`text-[11px] font-semibold ${
                                p.type === 'purchase_return' ? 'text-rose-600' : 'text-teal-700 dark:text-teal-400'
                              }`}
                            >
                              {p.type === 'purchase' ? 'فاتورة شراء' : 'مرتجع مشتريات'}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap tabular-nums">
                            <div className="font-medium text-slate-800 dark:text-slate-200">
                              {p.invoiceDate || formatDateEn(createdDate)}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {formatTimeEn(createdDate)}
                            </div>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold">{p.supplierName}</div>
                            {p.notes && (
                              <div className="text-[11px] text-slate-500 truncate max-w-[180px]" title={p.notes}>
                                {p.notes}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3">
                            <div>{branches.find((b) => b.id === p.branchId)?.name}</div>
                            {(p.warehouseName || p.warehouseId) && (
                              <div className="text-[11px] text-teal-700 dark:text-teal-400">
                                {p.warehouseName || warehouses.find((w) => w.id === p.warehouseId)?.name}
                              </div>
                            )}
                            <div className="text-[11px] text-slate-400">{p.userName}</div>
                          </td>
                          <td className="py-2.5 px-3 text-[11px] text-slate-600 dark:text-slate-300 max-w-[200px]">
                            {p.items.map((it) => `${it.productName} (${it.variantName}) × ${it.qty}`).join('، ')}
                          </td>
                          <td className="py-2.5 px-3 tabular-nums font-bold">{formatMoney(p.totalAmount)}</td>
                          <td className="py-2.5 px-3 tabular-nums text-emerald-700 dark:text-emerald-400">
                            {formatMoney(p.paidAmount)}
                          </td>
                          <td
                            className={`py-2.5 px-3 tabular-nums font-bold ${
                              remaining > 0 ? 'text-amber-600' : 'text-slate-400'
                            }`}
                          >
                            {formatMoney(remaining)}
                          </td>
                          <td className="py-2.5 px-3 text-left no-print whitespace-nowrap">
                            <div className="inline-flex flex-wrap items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setPreviewPurchase(p)}
                                className="text-teal-700 dark:text-teal-400 font-semibold hover:underline inline-flex items-center gap-1"
                                title="معاينة وطباعة"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>معاينة</span>
                              </button>

                              <button
                                type="button"
                                onClick={() =>
                                  exportSingleInvoiceCsv({
                                    referenceNo: p.referenceNo,
                                    type: p.type,
                                    dateStr: p.invoiceDate || p.createdAt.slice(0, 10),
                                    supplierName: p.supplierName,
                                    supplierTax: suppliers.find((s) => s.id === p.supplierId)?.taxNumber || '',
                                    branchName: branches.find((b) => b.id === p.branchId)?.name || '',
                                    warehouseName: p.warehouseName || warehouses.find((w) => w.id === p.warehouseId)?.name || '',
                                    notes: p.notes,
                                    totalAmount: p.totalAmount,
                                    paidAmount: p.paidAmount,
                                    items: p.items,
                                  })
                                }
                                className="text-slate-600 dark:text-slate-300 font-semibold hover:underline inline-flex items-center gap-1"
                                title="تصدير بنود الفاتورة CSV"
                              >
                                <Download className="w-3.5 h-3.5" />
                                <span>CSV</span>
                              </button>

                              {canManagePurchases && canAccessRecord({ userId: p.userId, branchId: p.branchId }) && (
                                <button
                                  type="button"
                                  onClick={() => handleLoadForEdit(p)}
                                  className="text-sky-700 dark:text-sky-400 font-semibold hover:underline inline-flex items-center gap-1"
                                  title="تعديل الفاتورة"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                  <span>تعديل</span>
                                </button>
                              )}

                              {remaining > 0 && canManagePurchases && canAccessRecord({ userId: p.userId, branchId: p.branchId }) && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSettlePurchase(p);
                                    setSettleAmount(remaining.toFixed(decimals));
                                  }}
                                  className="text-emerald-700 dark:text-emerald-400 font-semibold hover:underline inline-flex items-center gap-1"
                                  title="سداد المتبقي"
                                >
                                  <Banknote className="w-3.5 h-3.5" />
                                  <span>سداد</span>
                                </button>
                              )}

                              {p.type === 'purchase' && canManagePurchases && canAccessRecord({ userId: p.userId, branchId: p.branchId }) && (
                                <button
                                  type="button"
                                  onClick={() => handleCreateReturnFromPurchase(p)}
                                  className="text-amber-700 dark:text-amber-400 font-semibold hover:underline inline-flex items-center gap-1"
                                  title="إنشاء مرتجع من هذه الفاتورة"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  <span>مرتجع</span>
                                </button>
                              )}

                              {canDeletePurchases && canAccessRecord({ userId: p.userId, branchId: p.branchId }) && (confirmDeleteId === p.id ? (
                                <span className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const dStr = p.invoiceDate || p.createdAt.slice(0, 10);
                                      if (lockedUntilDate && isDateInLockedPeriod(dStr, lockedUntilDate)) {
                                        notifyToast(
                                          'error',
                                          `لا يمكن حذف الفاتورة لأن تاريخها (${dStr}) يقع ضمن فترة محاسبية مقفلة حتى ${lockedUntilDate}.`
                                        );
                                        setConfirmDeleteId(null);
                                        return;
                                      }
                                      deletePurchase(p.id);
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
                                  onClick={() => setConfirmDeleteId(p.id)}
                                  className="text-rose-600 font-semibold hover:underline inline-flex items-center gap-1"
                                  title="حذف الفاتورة"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>حذف</span>
                                </button>
                              ))}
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

      {/* Settle Payment Modal */}
      {settlePurchase && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 no-print">
          <form
            onSubmit={handleConfirmSettle}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md overflow-hidden text-xs"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="font-bold text-sm">سداد دفعة للمورد — {settlePurchase.referenceNo}</span>
              <button type="button" onClick={() => setSettlePurchase(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <div className="flex justify-between">
                <span className="text-slate-500">المورد:</span>
                <strong>{settlePurchase.supplierName}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">إجمالي الفاتورة:</span>
                <strong className="tabular-nums">{formatMoney(settlePurchase.totalAmount)}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">المدفوع سابقاً:</span>
                <strong className="tabular-nums text-emerald-700 dark:text-emerald-400">
                  {formatMoney(settlePurchase.paidAmount)}
                </strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">الرصيد المتبقي:</span>
                <strong className="tabular-nums text-amber-600">
                  {formatMoney(Math.max(0, settlePurchase.totalAmount - settlePurchase.paidAmount))}
                </strong>
              </div>
              <div className="pt-2">
                <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-300">مبلغ الدفعة الحالية</label>
                <input
                  type="number"
                  step="any"
                  min="0.01"
                  max={Math.max(0.01, settlePurchase.totalAmount - settlePurchase.paidAmount)}
                  value={settleAmount}
                  onChange={(e) => setSettleAmount(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-bold tabular-nums"
                />
              </div>
            </div>
            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setSettlePurchase(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
              >
                إلغاء
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-lg bg-emerald-700 text-white font-semibold hover:bg-emerald-800"
              >
                تأكيد السداد
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Purchase Invoice Printable Preview Modal */}
      {previewPurchase && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-2.5 sm:p-4 print:static print:bg-transparent print:p-0">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-lg max-h-[92dvh] flex flex-col overflow-hidden print:border-0 print:max-w-none print:max-h-none">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between no-print">
              <span className="font-bold text-sm">
                {previewPurchase.type === 'purchase' ? 'فاتورة مشتريات' : 'إشعار مرتجع مشتريات'} —{' '}
                {previewPurchase.referenceNo}
              </span>
              <button type="button" onClick={() => setPreviewPurchase(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div ref={purchasePrintRef} className="p-4 sm:p-5 bg-white text-slate-900 text-xs space-y-4 overflow-y-auto">
              <CompanyDocumentHeader
                tenant={currentTenant}
                subtitle={previewPurchase.type === 'purchase' ? 'سند استلام ومشتريات' : 'سند مرتجع مشتريات'}
              />
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div>
                  المرجع: <strong className="font-mono-tabular">{previewPurchase.referenceNo}</strong>
                </div>
                <div className="text-left tabular-nums">
                  تاريخ المستند: <strong>{previewPurchase.invoiceDate || formatDateEn(previewPurchase.createdAt)}</strong>
                </div>
                {previewPurchase.supplierInvoiceNo && (
                  <div className="col-span-2">
                    رقم فاتورة المورد الخارجية:{' '}
                    <strong className="font-mono-tabular">{previewPurchase.supplierInvoiceNo}</strong>
                  </div>
                )}
                <div>
                  المورد: <strong>{previewPurchase.supplierName}</strong>
                  {suppliers.find((s) => s.id === previewPurchase.supplierId)?.taxNumber && (
                    <span className="block text-[10px] text-slate-500 tabular-nums">
                      الرقم الضريبي: {suppliers.find((s) => s.id === previewPurchase.supplierId)?.taxNumber}
                    </span>
                  )}
                </div>
                <div className="text-left">
                  الفرع: <strong>{branches.find((b) => b.id === previewPurchase.branchId)?.name}</strong>
                </div>
                <div>
                  المسؤول: {previewPurchase.userName}
                  {previewPurchase.paymentMethodName && (
                    <span className="block text-[10px] text-slate-500">
                      وسيلة الدفع: {previewPurchase.paymentMethodName}
                    </span>
                  )}
                </div>
                <div className="text-left">
                  المخزن:{' '}
                  <strong>
                    {previewPurchase.warehouseName ||
                      warehouses.find((w) => w.id === previewPurchase.warehouseId)?.name ||
                      'المخزن الافتراضي'}
                  </strong>
                </div>
                {previewPurchase.notes && (
                  <div className="col-span-2 p-2 rounded bg-slate-50 border border-slate-200 text-slate-700">
                    ملاحظات: {previewPurchase.notes}
                  </div>
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-y border-slate-200 text-right">
                  <thead className="bg-slate-50 text-slate-500">
                    <tr>
                      <th className="py-2 px-2">الصنف والتباين</th>
                      <th className="py-2 px-2">الكمية</th>
                      <th className="py-2 px-2">التكلفة</th>
                      <th className="py-2 px-2 text-left">الإجمالي</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {previewPurchase.items.map((it, idx) => (
                      <tr key={idx}>
                        <td className="py-2 px-2 font-semibold">
                          {it.productName} ({it.variantName})
                        </td>
                        <td className="py-2 px-2 tabular-nums">{it.qty}</td>
                        <td className="py-2 px-2 tabular-nums">{formatMoney(it.unitCost)}</td>
                        <td className="py-2 px-2 text-left tabular-nums font-bold">{formatMoney(it.lineTotal)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="space-y-1 text-xs">
                <div className="flex justify-between font-bold text-sm">
                  <span>{previewPurchase.type === 'purchase' ? 'إجمالي الفاتورة' : 'إجمالي المرتجع'}</span>
                  <span className="tabular-nums">{formatMoney(previewPurchase.totalAmount)}</span>
                </div>
                <div className="flex justify-between">
                  <span>{previewPurchase.type === 'purchase' ? 'المبلغ المدفوع' : 'المسترد نقداً'}</span>
                  <span className="tabular-nums text-emerald-700">{formatMoney(previewPurchase.paidAmount)}</span>
                </div>
                <div className="flex justify-between font-bold">
                  <span>{previewPurchase.type === 'purchase' ? 'المتبقي للمورد' : 'تخفيض ذمة المورد'}</span>
                  <span className="tabular-nums text-amber-700">
                    {formatMoney(previewPurchase.totalAmount - previewPurchase.paidAmount)}
                  </span>
                </div>
              </div>
              <div className="flex justify-center pt-2">
                <BarcodeSvg value={previewPurchase.referenceNo} height={32} width={1.4} fontSize={10} />
              </div>
            </div>
            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2 no-print">
              <button
                type="button"
                onClick={() => printDocument()}
                className={`flex-1 min-w-[140px] py-2 rounded-lg text-white text-xs font-semibold flex items-center justify-center gap-1.5 ${
                  previewPurchase.type === 'purchase_return' ? 'bg-rose-600' : 'bg-teal-700'
                }`}
              >
                <Printer className="w-3.5 h-3.5" />
                <span>{previewPurchase.type === 'purchase' ? 'طباعة الفاتورة' : 'طباعة إشعار المرتجع'}</span>
              </button>
              <PdfShareMenu
                targetRef={purchasePrintRef}
                filename={`purchase-${previewPurchase.referenceNo}`}
                title={`${previewPurchase.type === 'purchase' ? 'فاتورة مشتريات' : 'مرتجع مشتريات'} ${previewPurchase.referenceNo}`}
                shareText={buildPurchaseShareText({
                  companyName: currentTenant.name,
                  purchase: previewPurchase,
                  formatMoney,
                })}
                phone={suppliers.find((s) => s.id === previewPurchase.supplierId)?.phone}
                format="a4"
                notify={notifyToast}
              />
              {previewPurchase.type === 'purchase' && (
                <button
                  type="button"
                  onClick={() => setLabelPrintPurchase(previewPurchase)}
                  className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white dark:text-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Tag className="w-3.5 h-3.5" />
                  <span>طباعة ملصقات الأصناف ({previewPurchase.items.reduce((s, it) => s + Math.max(0, Math.round(Number(it.qty || 0))), 0)})</span>
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  exportSingleInvoiceCsv({
                    referenceNo: previewPurchase.referenceNo,
                    type: previewPurchase.type,
                    dateStr: previewPurchase.invoiceDate || previewPurchase.createdAt.slice(0, 10),
                    supplierName: previewPurchase.supplierName,
                    supplierTax: suppliers.find((s) => s.id === previewPurchase.supplierId)?.taxNumber || '',
                    branchName: branches.find((b) => b.id === previewPurchase.branchId)?.name || '',
                    warehouseName: previewPurchase.warehouseName || warehouses.find((w) => w.id === previewPurchase.warehouseId)?.name || '',
                    notes: previewPurchase.notes,
                    totalAmount: previewPurchase.totalAmount,
                    paidAmount: previewPurchase.paidAmount,
                    items: previewPurchase.items,
                  })
                }
                className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تصدير CSV</span>
              </button>
              <button
                type="button"
                onClick={() => setPreviewPurchase(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}
      {labelPrintPurchase && (
        <PurchaseLabelsPrintModal
          purchase={labelPrintPurchase}
          onClose={() => setLabelPrintPurchase(null)}
        />
      )}
      {cameraOpen && (
        <CameraBarcodeModal
          onClose={() => setCameraOpen(false)}
          onScan={handleCameraBarcodeScan}
        />
      )}
    </div>
  );
};
