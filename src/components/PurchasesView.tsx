import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Banknote,
  Barcode,
  Calendar,
  Check,
  Download,
  Edit3,
  Eye,
  FilePlus2,
  History,
  Minus,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { exportCsv, usePos } from '../context/PosContext';
import { Product, ProductVariant, PurchaseInvoice } from '../types/pos';
import { formatDateEn, formatDateTimeEn, formatTimeEn } from '../utils/formatters';
import { BarcodeSvg } from './BarcodeSvg';
import { CompanyDocumentHeader } from './CompanyDocumentHeader';
import { printDocument } from '../utils/print';

type DraftItem = PurchaseInvoice['items'][number] & {
  barcode?: string;
  sku?: string;
};

interface SearchableVariantOption {
  product: Product;
  variant: ProductVariant;
  stockInBranch: number;
}

const generateRefNo = (type: 'purchase' | 'purchase_return') =>
  `${type === 'purchase' ? 'PO' : 'PR'}-${Math.floor(10000 + Math.random() * 90000)}`;

import { getVariantWarehouseStock, resolveDefaultWarehouseForBranch } from '../utils/warehouseHelpers';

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
    suppliers,
    purchases,
    formatMoney,
    addPurchase,
    updatePurchase,
    deletePurchase,
    notifyToast,
    activeSubTab,
    setActiveSubTab,
  } = usePos();

  const canManagePurchases = can('purchases.manage');
  const canDeletePurchases = can('purchases.delete');

  const decimals = currentTenant.settings.decimals;

  // Sub-tabs under المشتريات
  const [activeViewTab, setActiveViewTab] = useState<'create' | 'history'>('create');

  useEffect(() => {
    if (activeSubTab === 'create' || activeSubTab === 'history') {
      setActiveViewTab(activeSubTab);
    }
  }, [activeSubTab]);

  const switchViewTab = (next: 'create' | 'history') => {
    setActiveViewTab(next);
    setActiveSubTab(next);
  };

  // Modals & row states
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [previewPurchase, setPreviewPurchase] = useState<PurchaseInvoice | null>(null);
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

  // Create / Edit / Return Purchase Form State
  const [editingPurchase, setEditingPurchase] = useState<PurchaseInvoice | null>(null);
  const [returnSourceRef, setReturnSourceRef] = useState<string | null>(null);
  const [purType, setPurType] = useState<'purchase' | 'purchase_return'>('purchase');
  const [purReferenceNo, setPurReferenceNo] = useState(() => generateRefNo('purchase'));
  const [purBranchId, setPurBranchId] = useState(currentBranch.id);
  const [purWarehouseId, setPurWarehouseId] = useState<string>(
    () => resolveDefaultWarehouseForBranch(warehouses, currentBranch.id)?.id || ''
  );
  const [purSupplierId, setPurSupplierId] = useState(suppliers[0]?.id || '');
  const [draftItems, setDraftItems] = useState<DraftItem[]>([]);
  const [purPaid, setPurPaid] = useState('0');
  const [paidManuallyEdited, setPaidManuallyEdited] = useState(false);

  // Barcode / Product Search state
  const [itemQuery, setItemQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);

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

  const matchingVariantOptions = useMemo(() => {
    const q = itemQuery.trim().toLowerCase();
    if (!q) return allVariantOptions.slice(0, 12);
    return allVariantOptions
      .filter(
        ({ product, variant }) =>
          product.name.toLowerCase().includes(q) ||
          variant.name.toLowerCase().includes(q) ||
          variant.barcode.toLowerCase().includes(q) ||
          variant.sku.toLowerCase().includes(q)
      )
      .slice(0, 18);
  }, [allVariantOptions, itemQuery]);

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
    let nextItems: DraftItem[];
    const existingIdx = draftItems.findIndex(
      (i) => i.productId === product.id && i.variantId === variant.id
    );

    if (existingIdx >= 0) {
      nextItems = draftItems.map((it, idx) => {
        if (idx !== existingIdx) return it;
        const nextQty = Number((it.qty + 1).toFixed(3));
        return {
          ...it,
          qty: nextQty,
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
    setItemQuery('');
    searchInputRef.current?.focus();
  };

  const handleItemSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const q = itemQuery.trim().toLowerCase();
    if (!q) return;

    const exactMatch = allVariantOptions.find(
      ({ variant }) =>
        variant.barcode.toLowerCase() === q || variant.sku.toLowerCase() === q
    );

    if (exactMatch) {
      addOrIncrementVariant(exactMatch);
      notifyToast('success', `تمت إضافة: ${exactMatch.product.name} (${exactMatch.variant.name})`);
      return;
    }

    if (matchingVariantOptions.length === 1) {
      const single = matchingVariantOptions[0];
      addOrIncrementVariant(single);
      notifyToast('success', `تمت إضافة: ${single.product.name} (${single.variant.name})`);
      return;
    }

    if (matchingVariantOptions.length === 0) {
      notifyToast('warning', `لم يتم العثور على منتج بالباركود أو الاسم "${itemQuery.trim()}".`);
    }
  };

  const updateLineQty = (idx: number, rawQty: string) => {
    const qty = Math.max(0.01, parseFloat(rawQty) || 0);
    const nextItems = draftItems.map((it, i) =>
      i === idx
        ? {
            ...it,
            qty,
            lineTotal: Number((qty * it.unitCost).toFixed(decimals)),
          }
        : it
    );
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

  const resetForm = (type: 'purchase' | 'purchase_return' = 'purchase') => {
    setEditingPurchase(null);
    setReturnSourceRef(null);
    setPurType(type);
    setPurReferenceNo(generateRefNo(type));
    setPurBranchId(currentBranch.id);
    setPurSupplierId(suppliers[0]?.id || '');
    setDraftItems([]);
    setPurPaid('0');
    setPaidManuallyEdited(false);
    setItemQuery('');
  };

  const handleLoadForEdit = (p: PurchaseInvoice) => {
    if (!canManagePurchases || !canAccessRecord({ userId: p.userId, branchId: p.branchId })) {
      notifyToast('error', 'ليس لديك صلاحية لتعديل هذه الفاتورة.');
      return;
    }
    setEditingPurchase(p);
    setReturnSourceRef(null);
    setPurType(p.type);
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
    setActiveViewTab('create');
  };

  const handleCreateReturnFromPurchase = (p: PurchaseInvoice) => {
    if (!canManagePurchases || !canAccessRecord({ userId: p.userId, branchId: p.branchId })) {
      notifyToast('error', 'ليس لديك صلاحية لإنشاء مرتجع لهذه الفاتورة.');
      return;
    }
    setEditingPurchase(null);
    setReturnSourceRef(p.referenceNo);
    setPurType('purchase_return');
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
    setActiveViewTab('create');
  };

  const handleSubmitInvoice = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManagePurchases) {
      notifyToast('error', 'ليس لديك صلاحية لحفظ أو تعديل فواتير المشتريات.');
      return;
    }
    if (draftItems.length === 0) {
      notifyToast('warning', 'يرجى إضافة صنف واحد على الأقل عبر البحث أو مسح الباركود.');
      return;
    }
    const sup = suppliers.find((s) => s.id === purSupplierId);
    if (!sup) {
      notifyToast('warning', 'يرجى اختيار المورد.');
      return;
    }

    const cleanItems: PurchaseInvoice['items'] = draftItems.map(
      ({ productId, variantId, productName, variantName, qty, unitCost, lineTotal }) => ({
        productId,
        variantId,
        productName,
        variantName,
        qty,
        unitCost,
        lineTotal,
      })
    );

    const paidNum = Math.max(0, Math.min(draftTotal, parseFloat(purPaid) || 0));
    const finalRef = purReferenceNo.trim() || generateRefNo(purType);

    const selectedWh = warehouses.find((w) => w.id === effectiveWarehouseId);

    if (editingPurchase) {
      updatePurchase({
        ...editingPurchase,
        branchId: effectiveBranchId,
        warehouseId: selectedWh?.id || effectiveWarehouseId || undefined,
        warehouseName: selectedWh?.name || undefined,
        supplierId: sup.id,
        supplierName: sup.name,
        referenceNo: finalRef,
        type: purType,
        totalAmount: draftTotal,
        paidAmount: paidNum,
        items: cleanItems,
        userName: currentUser.name,
      });
      resetForm('purchase');
      setActiveViewTab('history');
      return;
    }

    addPurchase({
      branchId: effectiveBranchId,
      warehouseId: selectedWh?.id || effectiveWarehouseId || undefined,
      warehouseName: selectedWh?.name || undefined,
      supplierId: sup.id,
      supplierName: sup.name,
      referenceNo: finalRef,
      type: purType,
      totalAmount: draftTotal,
      paidAmount: paidNum,
      items: cleanItems,
      userName: currentUser.name,
    });
    resetForm('purchase');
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
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            {activeViewTab === 'create' ? 'تسجيل فاتورة مشتريات / مرتجع' : 'سجل فواتير المشتريات'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {activeViewTab === 'create'
              ? 'تسجيل فواتير ومردودات المشتريات بالباركود وتحديث كميات وأرصدة المخزون'
              : 'استعراض سجل فواتير المشتريات والمرتجعات مع الفلاتر الزمنية وإجراءات الطباعة والتصدير'}
          </p>
        </div>
      </div>

      {/* =========================================================
          TAB 1: تسجيل فاتورة مشتريات / مرتجع
         ========================================================= */}
      {activeViewTab === 'create' && (
        <form onSubmit={handleSubmitInvoice} className="space-y-4 no-print">
          {(editingPurchase || returnSourceRef) && (
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs">
              <div className="font-semibold text-amber-900 dark:text-amber-200">
                {editingPurchase
                  ? `وضع تعديل الفاتورة: ${editingPurchase.referenceNo} — سيتم تحديث المخزون تلقائياً بالفارق عند الحفظ.`
                  : `إنشاء مرتجع مشتريات مستند إلى الفاتورة: ${returnSourceRef} — يمكنك تعديل الكميات والأصناف قبل الاعتماد.`}
              </div>
              <button
                type="button"
                onClick={() => resetForm('purchase')}
                className="px-3 py-1.5 rounded-lg border border-amber-400 dark:border-amber-700 bg-white dark:bg-slate-900 text-amber-800 dark:text-amber-200 font-semibold hover:bg-amber-100 dark:hover:bg-slate-800"
              >
                إلغاء والبدء بفاتورة جديدة
              </button>
            </div>
          )}

          {/* Invoice Header Metadata */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">نوع الحركة</label>
              <select
                value={purType}
                onChange={(e) => {
                  const nextType = e.target.value as 'purchase' | 'purchase_return';
                  setPurType(nextType);
                  if (!editingPurchase) {
                    setPurReferenceNo(generateRefNo(nextType));
                  }
                }}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              >
                <option value="purchase">فاتورة مشتريات (إضافة مخزون)</option>
                <option value="purchase_return">مرتجع مشتريات (خصم مخزون)</option>
              </select>
            </div>

            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">رقم المرجع</label>
              <input
                type="text"
                value={purReferenceNo}
                onChange={(e) => setPurReferenceNo(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
              />
            </div>

            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">الفرع</label>
              <select
                value={effectiveBranchId}
                disabled={!isSuperAdmin}
                onChange={(e) => setPurBranchId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 disabled:opacity-75"
              >
                {(isSuperAdmin ? branches : branches.filter((b) => b.id === currentBranch.id)).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">المخزن المستلم</label>
              <select
                value={effectiveWarehouseId}
                onChange={(e) => setPurWarehouseId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              >
                {branchWarehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">المورد</label>
              <select
                value={purSupplierId}
                onChange={(e) => setPurSupplierId(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              >
                {suppliers.length === 0 && <option value="">لا يوجد موردون</option>}
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left/Right Search & Barcode Picker */}
            <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-sm flex items-center gap-2">
                  <Barcode className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                  <span>إضافة المنتجات بالبحث أو مسح الباركود</span>
                </h3>
                <span className="text-[11px] text-slate-400">Enter للإضافة السريعة</span>
              </div>

              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={itemQuery}
                  onChange={(e) => setItemQuery(e.target.value)}
                  onKeyDown={handleItemSearchKeyDown}
                  placeholder="امسح الباركود أو اكتب اسم الصنف / SKU..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-9 pl-8 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
                {itemQuery && (
                  <button
                    type="button"
                    onClick={() => setItemQuery('')}
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="max-h-[380px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                {matchingVariantOptions.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-400">
                    لا توجد أصناف مطابقة للبحث أو الباركود.
                  </div>
                ) : (
                  matchingVariantOptions.map((opt) => (
                    <button
                      key={`${opt.product.id}-${opt.variant.id}`}
                      type="button"
                      onClick={() => addOrIncrementVariant(opt)}
                      className="w-full text-right px-3 py-2.5 hover:bg-teal-50/70 dark:hover:bg-teal-950/30 transition-colors flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {opt.product.name}{' '}
                          <span className="text-slate-500 font-normal">({opt.variant.name})</span>
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono-tabular mt-0.5 flex flex-wrap gap-2">
                          <span>باركود: {opt.variant.barcode}</span>
                          <span>SKU: {opt.variant.sku}</span>
                          <span>المخزون: {opt.stockInBranch}</span>
                        </div>
                      </div>
                      <div className="shrink-0 flex items-center gap-2">
                        <span className="tabular-nums font-bold text-teal-700 dark:text-teal-400">
                          {formatMoney(opt.variant.cost)}
                        </span>
                        <span className="w-7 h-7 rounded-lg bg-teal-700 text-white flex items-center justify-center">
                          <Plus className="w-3.5 h-3.5" />
                        </span>
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>

            {/* Draft Invoice Items + Payment Settlement */}
            <div className="lg:col-span-7 space-y-4">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <h3 className="font-bold text-sm">أصناف الفاتورة ({draftItems.length})</h3>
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

                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-right">
                    <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="py-2.5 px-3">الصنف والتباين</th>
                        <th className="py-2.5 px-3 w-32">الكمية</th>
                        <th className="py-2.5 px-3 w-28">تكلفة الوحدة</th>
                        <th className="py-2.5 px-3">الإجمالي الفرعي</th>
                        <th className="py-2.5 px-3 text-left">حذف</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {draftItems.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-10 text-center text-slate-400">
                            امسح باركود المنتج أو اختر من القائمة لإضافته إلى الفاتورة.
                          </td>
                        </tr>
                      ) : (
                        draftItems.map((it, idx) => (
                          <tr key={`${it.productId}-${it.variantId}`}>
                            <td className="py-2.5 px-3">
                              <div className="font-semibold">{it.productName}</div>
                              <div className="text-[11px] text-slate-500">
                                {it.variantName}
                                {it.barcode ? ` · ${it.barcode}` : ''}
                              </div>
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
                                  className="w-16 text-center rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-1 tabular-nums"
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
                        ))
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
                      <span className="text-slate-500">المبلغ المدفوع</span>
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

                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => resetForm(purType)}
                    className="px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    إعادة تعيين
                  </button>
                  <button
                    type="submit"
                    className="px-6 py-2.5 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 flex items-center gap-2"
                  >
                    <Check className="w-4 h-4" />
                    <span>
                      {editingPurchase
                        ? 'حفظ التعديلات على الفاتورة'
                        : purType === 'purchase'
                          ? 'اعتماد فاتورة المشتريات'
                          : 'اعتماد مرتجع المشتريات'}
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
                        ['المرجع', 'النوع', 'التاريخ', 'المورد', 'الفرع', 'الأصناف', 'الإجمالي', 'المدفوع', 'المتبقي', 'المسجل'],
                        filteredPurchases.map((p) => [
                          p.referenceNo,
                          p.type === 'purchase' ? 'فاتورة شراء' : 'مرتجع مشتريات',
                          formatDateTimeEn(p.createdAt),
                          p.supplierName,
                          branches.find((b) => b.id === p.branchId)?.name || '',
                          p.items.map((it) => `${it.productName} (${it.variantName}) × ${it.qty}`).join(' | '),
                          p.totalAmount,
                          p.paidAmount,
                          p.totalAmount - p.paidAmount,
                          p.userName,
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
                              {formatDateEn(createdDate)}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {formatTimeEn(createdDate)}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-semibold">{p.supplierName}</td>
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
            <div className="p-4 sm:p-5 bg-white text-slate-900 text-xs space-y-4 overflow-y-auto">
              <CompanyDocumentHeader
                tenant={currentTenant}
                subtitle={previewPurchase.type === 'purchase' ? 'سند استلام ومشتريات' : 'سند مرتجع مشتريات'}
              />
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div>
                  المرجع: <strong className="font-mono-tabular">{previewPurchase.referenceNo}</strong>
                </div>
                <div className="text-left tabular-nums">
                  {formatDateTimeEn(previewPurchase.createdAt)}
                </div>
                <div>
                  المورد: <strong>{previewPurchase.supplierName}</strong>
                </div>
                <div className="text-left">
                  الفرع: <strong>{branches.find((b) => b.id === previewPurchase.branchId)?.name}</strong>
                </div>
                <div>المسؤول: {previewPurchase.userName}</div>
                <div className="text-left">
                  المخزن:{' '}
                  <strong>
                    {previewPurchase.warehouseName ||
                      warehouses.find((w) => w.id === previewPurchase.warehouseId)?.name ||
                      'المخزن الافتراضي'}
                  </strong>
                </div>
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
                  <span>إجمالي الفاتورة</span>
                  <span className="tabular-nums">{formatMoney(previewPurchase.totalAmount)}</span>
                </div>
                <div className="flex justify-between">
                  <span>المبلغ المدفوع</span>
                  <span className="tabular-nums text-emerald-700">{formatMoney(previewPurchase.paidAmount)}</span>
                </div>
                <div className="flex justify-between font-bold">
                  <span>المتبقي للمورد</span>
                  <span className="tabular-nums text-amber-700">
                    {formatMoney(previewPurchase.totalAmount - previewPurchase.paidAmount)}
                  </span>
                </div>
              </div>
              <div className="flex justify-center pt-2">
                <BarcodeSvg value={previewPurchase.referenceNo} height={32} width={1.4} fontSize={10} />
              </div>
            </div>
            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 no-print">
              <button
                type="button"
                onClick={() => printDocument()}
                className="flex-1 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>طباعة الفاتورة</span>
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
    </div>
  );
};
