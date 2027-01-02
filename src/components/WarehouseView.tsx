import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownUp,
  ArrowLeftRight,
  Boxes,
  Calendar,
  Check,
  ClipboardCheck,
  ClipboardList,
  Download,
  Eye,
  FilePlus2,
  Hash,
  History,
  Layers,
  Lock,
  Printer,
  Scale,
  ScanBarcode,
  Search,
  Trash2,
  Warehouse,
  X,
} from 'lucide-react';
import { exportCsv, usePos } from '../context/PosContext';
import { Product, ProductVariant, WarehouseInvoice, WarehouseInvoiceType } from '../types/pos';
import { isDateInLockedPeriod } from '../utils/accountingCore';
import { formatDateEn, formatDateTimeEn, formatTimeEn } from '../utils/formatters';
import { getVariantWarehouseStock, resolveDefaultWarehouseForBranch } from '../utils/warehouseHelpers';
import { isProductStockable, NON_STOCKABLE_WAREHOUSE_MSG } from '../utils/variantUnits';
import { BarcodeSvg } from './BarcodeSvg';
import { CameraBarcodeModal } from './CameraBarcodeModal';
import { CompanyDocumentHeader } from './CompanyDocumentHeader';
import { WarehouseManagementPanel } from './WarehouseManagementPanel';
import { InventoryProPanel } from './warehouse/InventoryProPanel';
import { ProductScanInput, ProductScanOption } from './ui/ProductScanInput';
import { PdfShareMenu } from './ui/PdfShareMenu';
import { printDocument } from '../utils/print';

type WarehouseSubTab =
  | 'stock'
  | 'warehouses'
  | 'branches'
  | 'item_card'
  | 'opening'
  | 'adjustment'
  | 'waste'
  | 'transfer'
  | 'history'
  | 'movements'
  | 'stocktake'
  | 'batches'
  | 'serials';

interface DraftWarehouseItem {
  productId: string;
  variantId: string;
  productName: string;
  variantName: string;
  barcode: string;
  sku: string;
  previousQty: number;
  qty: number; // for opening_balance (+qty), waste (+qty to deduct), adjustment (newQty - previousQty)
  newQty: number; // counted stock for adjustment, or computed for others
  unitCost: number;
  lineTotal: number;
}

const getTodayIso = () => new Date().toISOString().slice(0, 10);

const generateWhRef = (type: WarehouseInvoiceType) => {
  const prefix =
    type === 'opening_balance'
      ? 'WH-OB'
      : type === 'stock_adjustment'
      ? 'WH-ADJ'
      : type === 'transfer'
      ? 'WH-TR'
      : 'WH-WST';
  return `${prefix}-${Math.floor(10000 + Math.random() * 90000)}`;
};

const TYPE_META: Record<
  WarehouseInvoiceType,
  { label: string; shortLabel: string; badgeClass: string; desc: string }
> = {
  opening_balance: {
    label: 'فاتورة أول المدة',
    shortLabel: 'أول المدة',
    badgeClass: 'bg-teal-50 text-teal-800 border-teal-200 dark:bg-teal-950/40 dark:text-teal-300 dark:border-teal-800',
    desc: 'إثبات الأرصدة الافتتاحية للمنتجات في المخزن المحدد وزيادة الرصيد المخزني بتكلفتها.',
  },
  stock_adjustment: {
    label: 'فاتورة تسوية الرصيد المخزني',
    shortLabel: 'تسوية مخزون',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800',
    desc: 'مطابقة الرصيد الدفتري مع الجرد الفعلي للمنتجات بالزيادة أو العجز وتسجيل الأثر المالي.',
  },
  waste: {
    label: 'فاتورة توالف (خصم مخزني)',
    shortLabel: 'توالف',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800',
    desc: 'خصم الكميات التالفة أو المنتهية الصلاحية من المخزن المحدد واحتساب خسارة التالف مالياً.',
  },
  transfer: {
    label: 'سند تحويل بين المخازن والأفرع',
    shortLabel: 'تحويل مخزني',
    badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800',
    desc: 'نقل أصناف من مخزن/فرع إلى مخزن/فرع آخر مع تحديث الأرصدة فورياً دون أثر مشوّه على الأرباح والخسائر الموحدة.',
  },
};

export const WarehouseView: React.FC = () => {
  const {
    currentTenant,
    branches,
    warehouses,
    currentBranch,
    isSuperAdmin,
    can,
    canAccessRecord,
    categories,
    units,
    products,
    invoices,
    purchases,
    warehouseInvoices,
    formatMoney,
    addWarehouseInvoice,
    deleteWarehouseInvoice,
    notifyToast,
    activeSubTab,
    setActiveSubTab,
    navigateTo,
  } = usePos();

  const decimals = currentTenant.settings.decimals;

  const canStockCard = can('warehouse.stock_card');
  const canOpening = can('warehouse.opening');
  const canAdjustment = can('warehouse.adjustment');
  const canWaste = can('warehouse.waste');
  const canTransfer = can('warehouse.transfer');
  const canManageWh = can('warehouse.manage') || can('settings.manage');
  const canDeleteWh = can('warehouse.delete');

  const [viewTab, setViewTab] = useState<WarehouseSubTab>('stock');
  const [selectedBranchId, setSelectedBranchId] = useState<string>(currentBranch.id);
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<string>(
    () => resolveDefaultWarehouseForBranch(warehouses, currentBranch.id)?.id || 'all'
  );
  const [targetBranchId, setTargetBranchId] = useState<string>(currentBranch.id);
  const [targetWarehouseId, setTargetWarehouseId] = useState<string>('');

  useEffect(() => {
    if (!isSuperAdmin) {
      setSelectedBranchId(currentBranch.id);
    }
  }, [currentBranch.id, isSuperAdmin]);

  useEffect(() => {
    if (activeSubTab === 'branches') {
      navigateTo('catalog', 'branches');
      return;
    }
    if (
      activeSubTab === 'stock' ||
      activeSubTab === 'warehouses' ||
      activeSubTab === 'item_card' ||
      activeSubTab === 'opening' ||
      activeSubTab === 'adjustment' ||
      activeSubTab === 'waste' ||
      activeSubTab === 'transfer' ||
      activeSubTab === 'history' ||
      activeSubTab === 'movements' ||
      activeSubTab === 'stocktake' ||
      activeSubTab === 'batches' ||
      activeSubTab === 'serials'
    ) {
      setViewTab(activeSubTab);
    }
  }, [activeSubTab, navigateTo]);

  const switchTab = (next: WarehouseSubTab) => {
    setViewTab(next);
    setActiveSubTab(next);
  };

  const activeBranchId = isSuperAdmin ? selectedBranchId : currentBranch.id;
  const activeBranch = branches.find((b) => b.id === activeBranchId) || currentBranch;
  const branchWarehouses = useMemo(
    () => warehouses.filter((w) => w.branchId === activeBranchId),
    [activeBranchId, warehouses]
  );
  const defaultBranchWh = useMemo(
    () => resolveDefaultWarehouseForBranch(warehouses, activeBranchId) || branchWarehouses[0],
    [activeBranchId, branchWarehouses, warehouses]
  );

  // Keep selectedWarehouseId valid for the active branch
  useEffect(() => {
    if (selectedWarehouseId === 'all') return;
    if (!branchWarehouses.some((w) => w.id === selectedWarehouseId)) {
      setSelectedWarehouseId(defaultBranchWh?.id || 'all');
    }
  }, [branchWarehouses, defaultBranchWh?.id, selectedWarehouseId]);

  const isFormTab =
    viewTab === 'opening' || viewTab === 'adjustment' || viewTab === 'waste' || viewTab === 'transfer';

  const activeWarehouseIdForFilter =
    selectedWarehouseId !== 'all' && branchWarehouses.some((w) => w.id === selectedWarehouseId)
      ? selectedWarehouseId
      : isFormTab || viewTab === 'item_card'
      ? defaultBranchWh?.id || ''
      : 'all';

  const activeWarehouse =
    warehouses.find((w) => w.id === activeWarehouseIdForFilter) ||
    (isFormTab ? defaultBranchWh : undefined);

  const targetBranchWarehouses = useMemo(
    () => warehouses.filter((w) => w.branchId === targetBranchId && w.active),
    [targetBranchId, warehouses]
  );

  // Auto-select a valid destination warehouse that differs from source when transferring
  useEffect(() => {
    if (viewTab !== 'transfer') return;
    const srcId = activeWarehouse?.id;
    const currentValid =
      targetWarehouseId &&
      targetWarehouseId !== srcId &&
      warehouses.some((w) => w.id === targetWarehouseId && w.branchId === targetBranchId);
    if (currentValid) return;

    const altInSameBranch = warehouses.find((w) => w.branchId === activeBranchId && w.id !== srcId && w.active);
    if (altInSameBranch) {
      setTargetBranchId(activeBranchId);
      setTargetWarehouseId(altInSameBranch.id);
      return;
    }
    const altAnyBranch = warehouses.find((w) => w.id !== srcId && w.active);
    if (altAnyBranch) {
      setTargetBranchId(altAnyBranch.branchId);
      setTargetWarehouseId(altAnyBranch.id);
    }
  }, [activeBranchId, activeWarehouse?.id, targetBranchId, targetWarehouseId, viewTab, warehouses]);

  // Stock Balances State
  const [stockSearch, setStockSearch] = useState('');
  const [stockCategory, setStockCategory] = useState('all');
  const [stockStatus, setStockStatus] = useState<'all' | 'negative' | 'low' | 'out' | 'healthy'>('all');

  // Voucher Form State (shared between opening, adjustment, waste, transfer)
  const voucherType: WarehouseInvoiceType =
    viewTab === 'opening'
      ? 'opening_balance'
      : viewTab === 'adjustment'
      ? 'stock_adjustment'
      : viewTab === 'transfer'
      ? 'transfer'
      : 'waste';
  const [refNo, setRefNo] = useState(() => generateWhRef('opening_balance'));
  const [voucherDate, setVoucherDate] = useState(getTodayIso);
  const [notes, setNotes] = useState('');
  const [draftItems, setDraftItems] = useState<DraftWarehouseItem[]>([]);
  const [cameraOpen, setCameraOpen] = useState(false);

  const isDateLocked = useMemo(
    () => isDateInLockedPeriod(voucherDate, currentTenant.settings.accountingPeriodLockDate),
    [currentTenant.settings.accountingPeriodLockDate, voucherDate]
  );

  // Reset form when switching between voucher forms or changing source branch/warehouse
  useEffect(() => {
    if (
      viewTab === 'opening' ||
      viewTab === 'adjustment' ||
      viewTab === 'waste' ||
      viewTab === 'transfer'
    ) {
      const nextType: WarehouseInvoiceType =
        viewTab === 'opening'
          ? 'opening_balance'
          : viewTab === 'adjustment'
          ? 'stock_adjustment'
          : viewTab === 'transfer'
          ? 'transfer'
          : 'waste';
      setRefNo(generateWhRef(nextType));
      setVoucherDate(getTodayIso());
      setNotes('');
      setDraftItems([]);
    }
  }, [viewTab, activeBranchId, activeWarehouse?.id]);

  // History & Preview State
  const [historySearch, setHistorySearch] = useState('');
  const [historyTypeFilter, setHistoryTypeFilter] = useState<'all' | WarehouseInvoiceType>('all');
  const [historyDateFrom, setHistoryDateFrom] = useState('');
  const [historyDateTo, setHistoryDateTo] = useState('');
  const [previewWh, setPreviewWh] = useState<WarehouseInvoice | null>(null);
  const whPrintRef = useRef<HTMLDivElement>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Movements Ledger State
  const [movSearch, setMovSearch] = useState('');
  const [movSourceFilter, setMovSourceFilter] = useState<'all' | 'sale' | 'return' | 'purchase' | 'purchase_return' | WarehouseInvoiceType>('all');

  // Item Card (كارت الصنف) State
  const [cardVariantId, setCardVariantId] = useState<string>('');
  const [cardItemQuery, setCardItemQuery] = useState('');
  const [cardDateFrom, setCardDateFrom] = useState('');
  const [cardDateTo, setCardDateTo] = useState('');

  const branchVariantOptions = useMemo(() => {
    const list: { product: Product; variant: ProductVariant; currentStock: number; unitName: string; catName: string }[] = [];
    const targetWhId = activeWarehouseIdForFilter !== 'all' ? activeWarehouseIdForFilter : undefined;

    products.forEach((product) => {
      if (!isProductStockable(product)) return;
      const assignedToBranch = product.branchIds.includes(activeBranchId);
      const assignedToWh = targetWhId
        ? Array.isArray(product.warehouseIds)
          ? product.warehouseIds.includes(targetWhId)
          : assignedToBranch
        : assignedToBranch;
      const catName = categories.find((c) => c.id === product.categoryId)?.name || 'أخرى';

      product.variants.forEach((variant) => {
        const currentStock = targetWhId
          ? getVariantWarehouseStock(variant, targetWhId, activeBranchId, warehouses)
          : Number((variant.stockByBranch[activeBranchId] ?? 0).toFixed(3));
        if (!assignedToWh && Math.abs(currentStock) < 0.0001) return;
        const unitName = units.find((u) => u.id === variant.unitId)?.shortName || 'حبة';
        list.push({
          product,
          variant,
          currentStock,
          unitName,
          catName,
        });
      });
    });
    return list;
  }, [activeBranchId, activeWarehouseIdForFilter, categories, products, units, warehouses]);

  const filteredStockRows = useMemo(() => {
    const q = stockSearch.trim().toLowerCase();
    return branchVariantOptions
      .map((row) => {
        const status: 'negative' | 'out' | 'low' | 'healthy' =
          row.currentStock < 0
            ? 'negative'
            : row.currentStock === 0
            ? 'out'
            : row.currentStock <= row.variant.lowStockThreshold
            ? 'low'
            : 'healthy';
        return {
          ...row,
          status,
          costValue: Number((row.currentStock * row.variant.cost).toFixed(decimals)),
          retailValue: Number((row.currentStock * row.variant.price).toFixed(decimals)),
        };
      })
      .filter((r) => {
        if (stockCategory !== 'all' && r.product.categoryId !== stockCategory) return false;
        if (stockStatus === 'negative' && r.status !== 'negative') return false;
        if (stockStatus === 'low' && r.status !== 'low' && r.status !== 'out' && r.status !== 'negative') return false;
        if (stockStatus === 'out' && r.status !== 'out' && r.status !== 'negative') return false;
        if (stockStatus === 'healthy' && r.status !== 'healthy') return false;
        if (!q) return true;
        return (
          r.product.name.toLowerCase().includes(q) ||
          r.variant.name.toLowerCase().includes(q) ||
          r.variant.barcode.toLowerCase().includes(q) ||
          r.variant.sku.toLowerCase().includes(q) ||
          (r.variant.pluCode || '').includes(q)
        );
      });
  }, [branchVariantOptions, decimals, stockCategory, stockSearch, stockStatus]);

  const stockStats = useMemo(() => {
    const totalQty = filteredStockRows.reduce((s, r) => s + r.currentStock, 0);
    const totalCost = filteredStockRows.reduce((s, r) => s + r.costValue, 0);
    const totalRetail = filteredStockRows.reduce((s, r) => s + r.retailValue, 0);
    const lowCount = filteredStockRows.filter((r) => r.status === 'low' || r.status === 'out' || r.status === 'negative').length;
    return { items: filteredStockRows.length, totalQty, totalCost, totalRetail, lowCount };
  }, [filteredStockRows]);

  const scanOptions: ProductScanOption[] = useMemo(
    () =>
      branchVariantOptions.map((opt) => ({
        productId: opt.product.id,
        variantId: opt.variant.id,
        productName: opt.product.name,
        variantName: opt.variant.name,
        barcode: opt.variant.barcode,
        sku: opt.variant.sku,
        pluCode: opt.variant.pluCode,
        priceLabel: formatMoney(opt.variant.cost),
        stockLabel: `رصيد: ${opt.currentStock}`,
      })),
    [branchVariantOptions, formatMoney]
  );

  const addDraftVariant = (opt: (typeof branchVariantOptions)[number]) => {
    const { product, variant, currentStock } = opt;
    if (!isProductStockable(product)) {
      notifyToast('error', NON_STOCKABLE_WAREHOUSE_MSG);
      return;
    }
    const existingIdx = draftItems.findIndex((i) => i.productId === product.id && i.variantId === variant.id);

    if (existingIdx >= 0) {
      if (voucherType === 'stock_adjustment') {
        notifyToast('info', `${product.name} (${variant.name}) مضاف بالفعل في جدول التسوية.`);
        return;
      }
      const allowNeg = Boolean(currentTenant.settings.allowNegativeStock);
      setDraftItems((prev) =>
        prev.map((it, idx) => {
          if (idx !== existingIdx) return it;
          const nextQty = Number((it.qty + 1).toFixed(3));
          const isOut = voucherType === 'waste' || voucherType === 'transfer';
          const cappedQty = isOut && !allowNeg ? Math.min(Math.max(0, it.previousQty), nextQty) : nextQty;
          const newQty =
            voucherType === 'opening_balance'
              ? Number((it.previousQty + cappedQty).toFixed(3))
              : allowNeg
              ? Number((it.previousQty - cappedQty).toFixed(3))
              : Number(Math.max(0, it.previousQty - cappedQty).toFixed(3));
          const lineTotal =
            voucherType === 'waste'
              ? -Number((cappedQty * it.unitCost).toFixed(decimals))
              : Number((cappedQty * it.unitCost).toFixed(decimals));
          return { ...it, qty: cappedQty, newQty, lineTotal };
        })
      );
    } else {
      const unitCost = variant.cost;
      if (voucherType === 'opening_balance') {
        const qty = 1;
        setDraftItems((prev) => [
          ...prev,
          {
            productId: product.id,
            variantId: variant.id,
            productName: product.name,
            variantName: variant.name,
            barcode: variant.barcode,
            sku: variant.sku,
            previousQty: currentStock,
            qty,
            newQty: Number((currentStock + qty).toFixed(3)),
            unitCost,
            lineTotal: Number((qty * unitCost).toFixed(decimals)),
          },
        ]);
      } else if (voucherType === 'stock_adjustment') {
        setDraftItems((prev) => [
          ...prev,
          {
            productId: product.id,
            variantId: variant.id,
            productName: product.name,
            variantName: variant.name,
            barcode: variant.barcode,
            sku: variant.sku,
            previousQty: currentStock,
            qty: 0,
            newQty: currentStock,
            unitCost,
            lineTotal: 0,
          },
        ]);
      } else {
        const allowNeg = Boolean(currentTenant.settings.allowNegativeStock);
        if (currentStock <= 0) {
          notifyToast('warning', `رصيد "${product.name} (${variant.name})" في هذا المخزن ${currentStock}.`);
        }
        const qty = allowNeg ? 1 : currentStock > 0 ? Math.min(1, currentStock) : 1;
        setDraftItems((prev) => [
          ...prev,
          {
            productId: product.id,
            variantId: variant.id,
            productName: product.name,
            variantName: variant.name,
            barcode: variant.barcode,
            sku: variant.sku,
            previousQty: currentStock,
            qty,
            newQty: allowNeg ? Number((currentStock - qty).toFixed(3)) : Number(Math.max(0, currentStock - qty).toFixed(3)),
            unitCost,
            lineTotal:
              voucherType === 'transfer'
                ? Number((qty * unitCost).toFixed(decimals))
                : -Number((qty * unitCost).toFixed(decimals)),
          },
        ]);
      }
    }
  };

  const handleSelectScanOption = (scanOpt: ProductScanOption) => {
    const match = branchVariantOptions.find((o) => o.variant.id === scanOpt.variantId);
    if (match) addDraftVariant(match);
  };

  const handleCameraScan = (code: string): boolean => {
    const q = code.trim().toLowerCase();
    if (!q) return false;
    const exact = branchVariantOptions.find(
      ({ variant }) =>
        variant.barcode.toLowerCase() === q ||
        variant.sku.toLowerCase() === q ||
        (variant.pluCode || '').toLowerCase() === q
    );
    if (!exact) {
      notifyToast('warning', `لم يتم العثور على صنف مطابق للباركود "${code}" في مخزن هذا الفرع.`);
      return false;
    }
    addDraftVariant(exact);
    setCameraOpen(false);
    return true;
  };

  const handleLoadAllForAdjustment = () => {
    setDraftItems(
      branchVariantOptions.map(({ product, variant, currentStock }) => ({
        productId: product.id,
        variantId: variant.id,
        productName: product.name,
        variantName: variant.name,
        barcode: variant.barcode,
        sku: variant.sku,
        previousQty: currentStock,
        qty: 0,
        newQty: currentStock,
        unitCost: variant.cost,
        lineTotal: 0,
      }))
    );
    notifyToast('info', `تم تحميل ${branchVariantOptions.length} صنفاً للجرد الفعلي.`);
  };

  const updateDraftQty = (idx: number, raw: string) => {
    const val = Math.max(0, parseFloat(raw) || 0);
    setDraftItems((prev) =>
      prev.map((it, i) => {
        if (i !== idx) return it;
        if (voucherType === 'opening_balance') {
          const qty = Number(val.toFixed(3));
          return {
            ...it,
            qty,
            newQty: Number((it.previousQty + qty).toFixed(3)),
            lineTotal: Number((qty * it.unitCost).toFixed(decimals)),
          };
        }
        if (voucherType === 'stock_adjustment') {
          const newQty = Number(val.toFixed(3));
          const diff = Number((newQty - it.previousQty).toFixed(3));
          return {
            ...it,
            qty: diff,
            newQty,
            lineTotal: Number((diff * it.unitCost).toFixed(decimals)),
          };
        }
        const qty = Number(val.toFixed(3));
        const allowNeg = Boolean(currentTenant.settings.allowNegativeStock);
        return {
          ...it,
          qty,
          newQty: allowNeg ? Number((it.previousQty - qty).toFixed(3)) : Number(Math.max(0, it.previousQty - qty).toFixed(3)),
          lineTotal:
            voucherType === 'transfer'
              ? Number((qty * it.unitCost).toFixed(decimals))
              : -Number((qty * it.unitCost).toFixed(decimals)),
        };
      })
    );
  };

  const updateDraftCost = (idx: number, raw: string) => {
    const unitCost = Math.max(0, parseFloat(raw) || 0);
    setDraftItems((prev) =>
      prev.map((it, i) => {
        if (i !== idx) return it;
        const lineTotal =
          voucherType === 'waste'
            ? -Number((it.qty * unitCost).toFixed(decimals))
            : Number((it.qty * unitCost).toFixed(decimals));
        return { ...it, unitCost, lineTotal };
      })
    );
  };

  const draftSummary = useMemo(() => {
    const totalQty = draftItems.reduce((s, it) => s + it.qty, 0);
    const totalValue = Number(draftItems.reduce((s, it) => s + it.lineTotal, 0).toFixed(decimals));
    return { totalQty: Number(totalQty.toFixed(3)), totalValue };
  }, [decimals, draftItems]);

  const handleSubmitVoucher = (e: React.FormEvent) => {
    e.preventDefault();
    if (voucherType === 'opening_balance' && !canOpening) {
      notifyToast('error', 'ليس لديك صلاحية لإنشاء فاتورة أول المدة.');
      return;
    }
    if (voucherType === 'stock_adjustment' && !canAdjustment) {
      notifyToast('error', 'ليس لديك صلاحية لإنشاء فاتورة تسوية المخزون.');
      return;
    }
    if (voucherType === 'waste' && !canWaste) {
      notifyToast('error', 'ليس لديك صلاحية لإنشاء فاتورة توالف.');
      return;
    }
    if (voucherType === 'transfer' && !canTransfer) {
      notifyToast('error', 'ليس لديك صلاحية لتنفيذ تحويل بين المخازن.');
      return;
    }

    const srcWh = activeWarehouse || defaultBranchWh;
    if (!srcWh) {
      notifyToast('error', 'يرجى اختيار المخزن المصدر أولاً.');
      return;
    }

    const targetWh =
      voucherType === 'transfer'
        ? warehouses.find((w) => w.id === targetWarehouseId)
        : undefined;

    if (voucherType === 'transfer') {
      if (!targetWh) {
        notifyToast('warning', 'يرجى اختيار المخزن المستلم للتحويل.');
        return;
      }
      if (targetWh.id === srcWh.id) {
        notifyToast('warning', 'لا يمكن التحويل من المخزن إلى نفسه، اختر مخزناً مستلماً مختلفاً.');
        return;
      }
    }

    const validItems =
      voucherType === 'stock_adjustment'
        ? draftItems.filter((it) => Math.abs(it.qty) > 0.0001)
        : draftItems.filter((it) => it.qty > 0.0001);

    if (validItems.length === 0) {
      notifyToast(
        'warning',
        voucherType === 'stock_adjustment'
          ? 'لا توجد فروقات جردية (الكمية الفعلية مطابقة للدفترية في كل الأصناف).'
          : 'يرجى إضافة صنف واحد على الأقل بكمية أكبر من صفر.'
      );
      return;
    }

    if (isDateLocked) {
      notifyToast(
        'error',
        `تاريخ السند (${voucherDate}) يقع ضمن فترة محاسبية مغلقة حتى ${currentTenant.settings.accountingPeriodLockDate}.`
      );
      return;
    }

    const totalCostImpact = Number(validItems.reduce((s, it) => s + it.lineTotal, 0).toFixed(decimals));

    const created = addWarehouseInvoice({
      branchId: activeBranchId,
      warehouseId: srcWh.id,
      warehouseName: srcWh.name,
      targetBranchId: targetWh?.branchId,
      targetWarehouseId: targetWh?.id,
      targetWarehouseName: targetWh?.name,
      referenceNo: refNo.trim() || generateWhRef(voucherType),
      voucherDate,
      type: voucherType,
      notes: notes.trim() || TYPE_META[voucherType].label,
      totalCostImpact,
      items: validItems.map(({ productId, variantId, productName, variantName, previousQty, qty, newQty, unitCost, lineTotal }) => ({
        productId,
        variantId,
        productName,
        variantName,
        previousQty,
        qty,
        newQty,
        unitCost,
        lineTotal,
      })),
    });

    if (created) {
      setRefNo(generateWhRef(voucherType));
      setVoucherDate(getTodayIso());
      setNotes('');
      setDraftItems([]);
    }
  };

  // Filtered History
  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    const fromTime = historyDateFrom ? new Date(`${historyDateFrom}T00:00:00`).getTime() : null;
    const toTime = historyDateTo ? new Date(`${historyDateTo}T23:59:59.999`).getTime() : null;
    const whFilter = activeWarehouseIdForFilter !== 'all' ? activeWarehouseIdForFilter : undefined;

    return warehouseInvoices
      .filter((w) => {
        const accessSrc = canAccessRecord({ userId: w.userId, branchId: w.branchId });
        const accessTgt = w.targetBranchId ? canAccessRecord({ userId: w.userId, branchId: w.targetBranchId }) : false;
        if (!accessSrc && !accessTgt) return false;

        const matchesBranch = w.branchId === activeBranchId || (w.type === 'transfer' && w.targetBranchId === activeBranchId);
        if (!matchesBranch) return false;

        if (whFilter) {
          const isSrc = w.warehouseId ? w.warehouseId === whFilter : defaultBranchWh?.id === whFilter && w.branchId === activeBranchId;
          const isTgt = w.type === 'transfer' && w.targetWarehouseId === whFilter;
          if (!isSrc && !isTgt) return false;
        }
        if (historyTypeFilter !== 'all' && w.type !== historyTypeFilter) return false;
        const ts = new Date(w.createdAt).getTime();
        if (fromTime !== null && ts < fromTime) return false;
        if (toTime !== null && ts > toTime) return false;
        if (!q) return true;
        return (
          w.referenceNo.toLowerCase().includes(q) ||
          w.notes.toLowerCase().includes(q) ||
          (w.warehouseName || '').toLowerCase().includes(q) ||
          (w.targetWarehouseName || '').toLowerCase().includes(q) ||
          w.userName.toLowerCase().includes(q) ||
          w.items.some((it) => it.productName.toLowerCase().includes(q) || it.variantName.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [activeBranchId, activeWarehouseIdForFilter, canAccessRecord, defaultBranchWh?.id, historyDateFrom, historyDateTo, historySearch, historyTypeFilter, warehouseInvoices]);

  const historyStats = useMemo(() => {
    let opening = 0;
    let adjustment = 0;
    let waste = 0;
    let transfers = 0;
    filteredHistory.forEach((w) => {
      if (w.type === 'opening_balance') opening += w.totalCostImpact;
      else if (w.type === 'stock_adjustment') adjustment += w.totalCostImpact;
      else if (w.type === 'transfer') transfers += Math.abs(w.totalCostImpact);
      else waste += Math.abs(w.totalCostImpact);
    });
    return { count: filteredHistory.length, opening, adjustment, waste, transfers };
  }, [filteredHistory]);

  // Unified Stock Movements Ledger for Active Branch / Warehouse
  const branchMovements = useMemo(() => {
    type MovRow = {
      id: string;
      createdAt: string;
      sourceType: 'sale' | 'return' | 'purchase' | 'purchase_return' | WarehouseInvoiceType;
      sourceLabel: string;
      referenceNo: string;
      warehouseLabel: string;
      productName: string;
      variantName: string;
      qtyDelta: number;
      costImpact: number;
      userName: string;
    };

    const whFilter = activeWarehouseIdForFilter !== 'all' ? activeWarehouseIdForFilter : undefined;
    const list: MovRow[] = [];

    invoices
      .filter((i) => {
        if (i.status !== 'completed' || i.branchId !== activeBranchId || !canAccessRecord(i)) return false;
        if (whFilter) {
          return i.warehouseId ? i.warehouseId === whFilter : defaultBranchWh?.id === whFilter;
        }
        return true;
      })
      .forEach((inv) => {
        const sign = inv.type === 'sale' ? -1 : 1;
        inv.items.forEach((it, idx) => {
          list.push({
            id: `inv_${inv.id}_${idx}`,
            createdAt: inv.createdAt,
            sourceType: inv.type,
            sourceLabel: inv.type === 'sale' ? 'فاتورة بيع' : 'مرتجع مبيعات',
            referenceNo: inv.invoiceNumber,
            warehouseLabel: inv.warehouseName || defaultBranchWh?.name || activeBranch.name,
            productName: it.productName,
            variantName: it.variantName,
            qtyDelta: sign * it.qty,
            costImpact: sign * it.cost * it.qty,
            userName: inv.userName,
          });
        });
      });

    purchases
      .filter((p) => {
        if (p.branchId !== activeBranchId || !canAccessRecord({ userId: p.userId, branchId: p.branchId })) return false;
        if (whFilter) {
          return p.warehouseId ? p.warehouseId === whFilter : defaultBranchWh?.id === whFilter;
        }
        return true;
      })
      .forEach((p) => {
        const sign = p.type === 'purchase' ? 1 : -1;
        p.items.forEach((it, idx) => {
          list.push({
            id: `pur_${p.id}_${idx}`,
            createdAt: p.createdAt,
            sourceType: p.type,
            sourceLabel: p.type === 'purchase' ? 'فاتورة مشتريات' : 'مرتجع مشتريات',
            referenceNo: p.referenceNo,
            warehouseLabel: p.warehouseName || defaultBranchWh?.name || activeBranch.name,
            productName: it.productName,
            variantName: it.variantName,
            qtyDelta: sign * it.qty,
            costImpact: sign * it.lineTotal,
            userName: p.userName,
          });
        });
      });

    warehouseInvoices.forEach((w) => {
      if (w.type === 'transfer') {
        const srcMatches =
          w.branchId === activeBranchId && (!whFilter || (w.warehouseId || defaultBranchWh?.id) === whFilter);
        const tgtMatches =
          w.targetBranchId === activeBranchId && (!whFilter || w.targetWarehouseId === whFilter);
        if (srcMatches && canAccessRecord({ userId: w.userId, branchId: w.branchId })) {
          w.items.forEach((it, idx) => {
            list.push({
              id: `wh_out_${w.id}_${idx}`,
              createdAt: w.createdAt,
              sourceType: 'transfer',
              sourceLabel: 'تحويل صادر',
              referenceNo: w.referenceNo,
              warehouseLabel: `${w.warehouseName || '—'} ← ${w.targetWarehouseName || '—'}`,
              productName: it.productName,
              variantName: it.variantName,
              qtyDelta: -Math.abs(it.qty),
              costImpact: -Math.abs(it.lineTotal),
              userName: w.userName,
            });
          });
        }
        if (tgtMatches && (canAccessRecord({ userId: w.userId, branchId: w.targetBranchId || w.branchId }) || canAccessRecord({ userId: w.userId, branchId: w.branchId }))) {
          w.items.forEach((it, idx) => {
            list.push({
              id: `wh_in_${w.id}_${idx}`,
              createdAt: w.createdAt,
              sourceType: 'transfer',
              sourceLabel: 'تحويل وارد',
              referenceNo: w.referenceNo,
              warehouseLabel: `${w.warehouseName || '—'} ← ${w.targetWarehouseName || '—'}`,
              productName: it.productName,
              variantName: it.variantName,
              qtyDelta: Math.abs(it.qty),
              costImpact: Math.abs(it.lineTotal),
              userName: w.userName,
            });
          });
        }
        return;
      }

      if (w.branchId !== activeBranchId || !canAccessRecord({ userId: w.userId, branchId: w.branchId })) return;
      if (whFilter && (w.warehouseId ? w.warehouseId !== whFilter : defaultBranchWh?.id !== whFilter)) return;
      w.items.forEach((it, idx) => {
        const qtyDelta = w.type === 'waste' ? -Math.abs(it.qty) : it.qty;
        list.push({
          id: `wh_${w.id}_${idx}`,
          createdAt: w.createdAt,
          sourceType: w.type,
          sourceLabel: TYPE_META[w.type].label,
          referenceNo: w.referenceNo,
          warehouseLabel: w.warehouseName || defaultBranchWh?.name || activeBranch.name,
          productName: it.productName,
          variantName: it.variantName,
          qtyDelta,
          costImpact: it.lineTotal,
          userName: w.userName,
        });
      });
    });

    const q = movSearch.trim().toLowerCase();
    return list
      .filter((r) => {
        if (movSourceFilter !== 'all' && r.sourceType !== movSourceFilter) return false;
        if (!q) return true;
        return (
          r.referenceNo.toLowerCase().includes(q) ||
          r.productName.toLowerCase().includes(q) ||
          r.variantName.toLowerCase().includes(q) ||
          r.warehouseLabel.toLowerCase().includes(q) ||
          r.userName.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [activeBranch.name, activeBranchId, activeWarehouseIdForFilter, canAccessRecord, defaultBranchWh?.id, defaultBranchWh?.name, invoices, movSearch, movSourceFilter, purchases, warehouseInvoices]);

  // Item Card (كارت الصنف) Chronological Running-Balance Ledger
  const filteredCardOptions = useMemo(() => {
    const q = cardItemQuery.trim().toLowerCase();
    if (!q) return branchVariantOptions;
    return branchVariantOptions.filter(
      ({ product, variant }) =>
        product.name.toLowerCase().includes(q) ||
        variant.name.toLowerCase().includes(q) ||
        variant.barcode.toLowerCase().includes(q) ||
        variant.sku.toLowerCase().includes(q)
    );
  }, [branchVariantOptions, cardItemQuery]);

  const selectedCardItem = useMemo(() => {
    return (
      branchVariantOptions.find((opt) => opt.variant.id === cardVariantId) ||
      filteredCardOptions[0] ||
      branchVariantOptions[0] ||
      null
    );
  }, [branchVariantOptions, cardVariantId, filteredCardOptions]);

  const itemCardLedger = useMemo(() => {
    if (!selectedCardItem) {
      return {
        rows: [] as {
          id: string;
          createdAt: string;
          sourceLabel: string;
          referenceNo: string;
          notes: string;
          qtyBefore: number;
          inQty: number;
          outQty: number;
          qtyAfter: number;
          unitCost: number;
          unitPrice?: number;
          userName: string;
          isBaseline?: boolean;
        }[],
        openingQty: 0,
        totalIn: 0,
        totalOut: 0,
        closingQty: 0,
      };
    }

    const vId = selectedCardItem.variant.id;
    type RawCardEvent = {
      id: string;
      createdAt: string;
      sourceLabel: string;
      referenceNo: string;
      notes: string;
      inQty: number;
      outQty: number;
      unitCost: number;
      unitPrice?: number;
      userName: string;
    };

    const events: RawCardEvent[] = [];

    const whFilter = activeWarehouseIdForFilter !== 'all' ? activeWarehouseIdForFilter : undefined;

    invoices
      .filter((i) => {
        if (i.status !== 'completed' || i.branchId !== activeBranchId || !canAccessRecord(i)) return false;
        if (whFilter) {
          return i.warehouseId ? i.warehouseId === whFilter : defaultBranchWh?.id === whFilter;
        }
        return true;
      })
      .forEach((inv) => {
        inv.items.forEach((it, idx) => {
          if (it.variantId !== vId) return;
          const isSale = inv.type === 'sale';
          events.push({
            id: `ic_inv_${inv.id}_${idx}`,
            createdAt: inv.createdAt,
            sourceLabel: isSale ? 'فاتورة مبيعات POS' : 'مرتجع مبيعات POS',
            referenceNo: inv.invoiceNumber,
            notes: inv.customerName ? `العميل: ${inv.customerName}` : isSale ? 'بيع نقدي/شبكة' : 'استرداد مرتجع',
            inQty: isSale ? 0 : it.qty,
            outQty: isSale ? it.qty : 0,
            unitCost: it.cost,
            unitPrice: it.unitPrice,
            userName: inv.userName,
          });
        });
      });

    purchases
      .filter((p) => {
        if (p.branchId !== activeBranchId || !canAccessRecord({ userId: p.userId, branchId: p.branchId })) return false;
        if (whFilter) {
          return p.warehouseId ? p.warehouseId === whFilter : defaultBranchWh?.id === whFilter;
        }
        return true;
      })
      .forEach((p) => {
        p.items.forEach((it, idx) => {
          if (it.variantId !== vId) return;
          const isPur = p.type === 'purchase';
          events.push({
            id: `ic_pur_${p.id}_${idx}`,
            createdAt: p.createdAt,
            sourceLabel: isPur ? 'فاتورة مشتريات' : 'مرتجع مشتريات',
            referenceNo: p.referenceNo,
            notes: `المورد: ${p.supplierName}`,
            inQty: isPur ? it.qty : 0,
            outQty: isPur ? 0 : it.qty,
            unitCost: it.unitCost,
            userName: p.userName,
          });
        });
      });

    warehouseInvoices.forEach((w) => {
      if (w.type === 'transfer') {
        const srcMatch =
          w.branchId === activeBranchId && (!whFilter || (w.warehouseId || defaultBranchWh?.id) === whFilter);
        const tgtMatch =
          w.targetBranchId === activeBranchId && (!whFilter || w.targetWarehouseId === whFilter);
        if (srcMatch && canAccessRecord({ userId: w.userId, branchId: w.branchId })) {
          w.items.forEach((it, idx) => {
            if (it.variantId !== vId) return;
            events.push({
              id: `ic_wh_out_${w.id}_${idx}`,
              createdAt: w.createdAt,
              sourceLabel: 'تحويل صادر',
              referenceNo: w.referenceNo,
              notes: `إلى: ${w.targetWarehouseName || w.targetBranchId || '—'}`,
              inQty: 0,
              outQty: Math.abs(it.qty),
              unitCost: it.unitCost,
              userName: w.userName,
            });
          });
        }
        if (tgtMatch) {
          w.items.forEach((it, idx) => {
            if (it.variantId !== vId) return;
            events.push({
              id: `ic_wh_in_${w.id}_${idx}`,
              createdAt: w.createdAt,
              sourceLabel: 'تحويل وارد',
              referenceNo: w.referenceNo,
              notes: `من: ${w.warehouseName || w.branchId}`,
              inQty: Math.abs(it.qty),
              outQty: 0,
              unitCost: it.unitCost,
              userName: w.userName,
            });
          });
        }
        return;
      }

      if (w.branchId !== activeBranchId || !canAccessRecord({ userId: w.userId, branchId: w.branchId })) return;
      if (whFilter && (w.warehouseId ? w.warehouseId !== whFilter : defaultBranchWh?.id !== whFilter)) return;
      w.items.forEach((it, idx) => {
        if (it.variantId !== vId) return;
        const delta = w.type === 'waste' ? -Math.abs(it.qty) : it.qty;
        events.push({
          id: `ic_wh_${w.id}_${idx}`,
          createdAt: w.createdAt,
          sourceLabel: TYPE_META[w.type].label,
          referenceNo: w.referenceNo,
          notes: w.notes || TYPE_META[w.type].shortLabel,
          inQty: delta > 0 ? delta : 0,
          outQty: delta < 0 ? Math.abs(delta) : 0,
          unitCost: it.unitCost,
          userName: w.userName,
        });
      });
    });

    events.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

    const totalRecordedDelta = events.reduce((s, ev) => s + ev.inQty - ev.outQty, 0);
    const baselineQty = Number((selectedCardItem.currentStock - totalRecordedDelta).toFixed(3));

    const allEventsWithBaseline: RawCardEvent[] =
      Math.abs(baselineQty) > 0.0001
        ? [
            {
              id: `ic_base_${vId}`,
              createdAt: events[0]
                ? new Date(new Date(events[0].createdAt).getTime() - 1000).toISOString()
                : new Date(0).toISOString(),
              sourceLabel: 'رصيد تأسيسي أولي (كتالوج)',
              referenceNo: 'INIT-STOCK',
              notes: `الرصيد التأسيسي الأولي للصنف في ${activeBranch.name}`,
              inQty: baselineQty > 0 ? baselineQty : 0,
              outQty: baselineQty < 0 ? Math.abs(baselineQty) : 0,
              unitCost: selectedCardItem.variant.cost,
              userName: 'النظام',
            },
            ...events,
          ]
        : events;

    const fromTs = cardDateFrom ? new Date(`${cardDateFrom}T00:00:00`).getTime() : null;
    const toTs = cardDateTo ? new Date(`${cardDateTo}T23:59:59.999`).getTime() : null;

    let running = 0;
    let carriedBalance = 0;
    const rowsInPeriod: {
      id: string;
      createdAt: string;
      sourceLabel: string;
      referenceNo: string;
      notes: string;
      qtyBefore: number;
      inQty: number;
      outQty: number;
      qtyAfter: number;
      unitCost: number;
      unitPrice?: number;
      userName: string;
      isBaseline?: boolean;
    }[] = [];

    for (const ev of allEventsWithBaseline) {
      const ts = new Date(ev.createdAt).getTime();
      const qtyBefore = Number(running.toFixed(3));
      running = Number((running + ev.inQty - ev.outQty).toFixed(3));
      const qtyAfter = running;

      if (fromTs !== null && ts < fromTs) {
        carriedBalance = qtyAfter;
        continue;
      }
      if (toTs !== null && ts > toTs) {
        continue;
      }

      rowsInPeriod.push({
        ...ev,
        qtyBefore,
        qtyAfter,
        isBaseline: ev.referenceNo === 'INIT-STOCK',
      });
    }

    const totalIn = Number(rowsInPeriod.reduce((s, r) => s + r.inQty, 0).toFixed(3));
    const totalOut = Number(rowsInPeriod.reduce((s, r) => s + r.outQty, 0).toFixed(3));
    const openingQty =
      fromTs !== null
        ? carriedBalance
        : rowsInPeriod.length > 0 && rowsInPeriod[0].isBaseline
        ? rowsInPeriod[0].inQty - rowsInPeriod[0].outQty
        : 0;
    const closingQty =
      rowsInPeriod.length > 0 ? rowsInPeriod[rowsInPeriod.length - 1].qtyAfter : carriedBalance;

    return {
      rows: rowsInPeriod,
      openingQty,
      totalIn,
      totalOut,
      closingQty,
    };
  }, [
    activeBranch.name,
    activeBranchId,
    activeWarehouseIdForFilter,
    canAccessRecord,
    cardDateFrom,
    cardDateTo,
    defaultBranchWh?.id,
    invoices,
    purchases,
    selectedCardItem,
    warehouseInvoices,
  ]);

  const tabItems: { id: WarehouseSubTab; label: string; icon: React.ComponentType<{ className?: string }>; visible: boolean }[] = [
    { id: 'stock', label: 'أرصدة المخازن', icon: Boxes, visible: true },
    { id: 'warehouses', label: 'إدارة المخازن', icon: Warehouse, visible: canManageWh },
    { id: 'item_card', label: 'كارت الصنف', icon: ClipboardList, visible: canStockCard },
    { id: 'opening', label: 'أول المدة', icon: FilePlus2, visible: canOpening },
    { id: 'adjustment', label: 'تسوية رصيد', icon: ClipboardCheck, visible: canAdjustment },
    { id: 'waste', label: 'توالف', icon: AlertTriangle, visible: canWaste },
    { id: 'transfer', label: 'تحويل مخزني', icon: ArrowLeftRight, visible: canTransfer },
    { id: 'history', label: 'سجل السندات', icon: History, visible: true },
    { id: 'movements', label: 'دفتر الحركات', icon: ArrowDownUp, visible: true },
    { id: 'stocktake', label: 'الجرد بالباركود', icon: ScanBarcode, visible: canAdjustment },
    { id: 'batches', label: 'التشغيلات والصلاحية', icon: Calendar, visible: true },
    { id: 'serials', label: 'السيريال والضمان', icon: Hash, visible: true },
  ];

  const isVoucherTab =
    viewTab === 'opening' || viewTab === 'adjustment' || viewTab === 'waste' || viewTab === 'transfer';

  return (
    <div className="space-y-5">
      {/* Print Header */}
      {!previewWh && (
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
                {currentTenant.name} — نظام مخازن الفرع ({activeBranch.name})
              </div>
              <div className="text-slate-600 mt-1">
                تاريخ الطباعة: {formatDateTimeEn(new Date())} · القسم: {tabItems.find((t) => t.id === viewTab)?.label}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Header + Branch & Warehouse Switchers */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Warehouse className="w-6 h-6 text-teal-700 dark:text-teal-400" />
            <span>
              نظام المخازن — {activeBranch.name}
              {activeWarehouse ? ` / ${activeWarehouse.name}` : ''}
            </span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            تعدد المخازن والأفرع، أرصدة أول المدة، تسويات الجرد، التوالف، والتحويلات بين المخازن والأفرع بربط مالي ومحاسبي كامل
          </p>
        </div>

        {viewTab !== 'warehouses' && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {isSuperAdmin ? (
              <div className="flex items-center gap-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-1.5">
                <span className="text-slate-500 font-semibold">الفرع:</span>
                <select
                  value={activeBranchId}
                  onChange={(e) => setSelectedBranchId(e.target.value)}
                  className="bg-transparent font-bold text-teal-700 dark:text-teal-400 focus:outline-none"
                >
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.code})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 font-semibold">
                <Lock className="w-3.5 h-3.5" />
                <span>فرعك المخوّل ({activeBranch.code})</span>
              </span>
            )}

            <div className="flex items-center gap-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-1.5">
              <span className="text-slate-500 font-semibold">المخزن:</span>
              <select
                value={activeWarehouseIdForFilter}
                onChange={(e) => setSelectedWarehouseId(e.target.value)}
                className="bg-transparent font-bold text-teal-700 dark:text-teal-400 focus:outline-none"
              >
                {!isFormTab && viewTab !== 'item_card' && (
                  <option value="all">جميع مخازن الفرع ({branchWarehouses.length})</option>
                )}
                {branchWarehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.code})
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
      </div>

      {/* INVENTORY PRO TABS */}
      {(viewTab === 'stocktake' || viewTab === 'batches' || viewTab === 'serials') && (
        <InventoryProPanel mode={viewTab} />
      )}

      {/* WAREHOUSES MANAGEMENT TAB */}
      {viewTab === 'warehouses' && (
        <WarehouseManagementPanel
          onOpenWarehouseStock={(brId, whId) => {
            if (isSuperAdmin) setSelectedBranchId(brId);
            setSelectedWarehouseId(whId || 'all');
            switchTab('stock');
          }}
        />
      )}

      {/* =========================================================
          TAB 1: أرصدة المخزن المستقل للفرع
         ========================================================= */}
      {viewTab === 'stock' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">الأصناف بالمخزن</div>
              <div className="text-xl font-bold tabular-nums mt-1">{stockStats.items}</div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">إجمالي الكميات</div>
              <div className="text-xl font-bold tabular-nums mt-1">{Number(stockStats.totalQty.toFixed(3))}</div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">التكلفة المخزنية للفرع</div>
              <div className="text-xl font-bold tabular-nums mt-1">{formatMoney(stockStats.totalCost)}</div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">القيمة البيعية للفرع</div>
              <div className="text-xl font-bold tabular-nums mt-1 text-teal-700 dark:text-teal-400">
                {formatMoney(stockStats.totalRetail)}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">أصناف منخفضة / نافدة</div>
              <div className="text-xl font-bold tabular-nums mt-1 text-amber-600">{stockStats.lowCount}</div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs no-print">
              <div className="flex flex-wrap items-center gap-2 flex-1">
                <div className="relative min-w-[220px] flex-1 max-w-sm">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={stockSearch}
                    onChange={(e) => setStockSearch(e.target.value)}
                    placeholder="بحث بالصنف أو الباركود أو PLU..."
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-8 pl-3 py-1.5"
                  />
                </div>
                <select
                  value={stockCategory}
                  onChange={(e) => setStockCategory(e.target.value)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                >
                  <option value="all">كل الفئات</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
                <select
                  value={stockStatus}
                  onChange={(e) => setStockStatus(e.target.value as typeof stockStatus)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                >
                  <option value="all">كل الحالات</option>
                  <option value="negative">رصيد سالب (عجز)</option>
                  <option value="low">تنبيهات النفاد</option>
                  <option value="out">نافد أو سالب (≤ 0)</option>
                  <option value="healthy">رصيد آمن</option>
                </select>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => printDocument()}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold inline-flex items-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>طباعة</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportCsv(
                      `warehouse-stock-${activeBranch.code}.csv`,
                      ['الفرع', 'الفئة', 'المنتج', 'التباين', 'الوحدة', 'الباركود', 'PLU', 'الرصيد', 'التكلفة', 'قيمة التكلفة', 'قيمة البيع'],
                      filteredStockRows.map((r) => [
                        activeBranch.name,
                        r.catName,
                        r.product.name,
                        r.variant.name,
                        r.unitName,
                        r.variant.barcode,
                        r.variant.pluCode || '',
                        r.currentStock,
                        r.variant.cost,
                        r.costValue,
                        r.retailValue,
                      ])
                    )
                  }
                  className="px-3 py-1.5 rounded-lg bg-teal-700 text-white font-semibold inline-flex items-center gap-1 hover:bg-teal-800"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>CSV</span>
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">الفئة</th>
                    <th className="py-2.5 px-3">المنتج والتباين</th>
                    <th className="py-2.5 px-3">الباركود / PLU</th>
                    <th className="py-2.5 px-3">الرصيد الحالي</th>
                    <th className="py-2.5 px-3">حد التنبيه</th>
                    <th className="py-2.5 px-3">تكلفة الوحدة</th>
                    <th className="py-2.5 px-3">القيمة بالتكلفة</th>
                    <th className="py-2.5 px-3">القيمة بالبيع</th>
                    <th className="py-2.5 px-3 text-left no-print">كارت الصنف</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredStockRows.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-slate-400">
                        لا توجد أصناف مطابقة في مخزن هذا الفرع.
                      </td>
                    </tr>
                  ) : (
                    filteredStockRows.map((r) => (
                      <tr key={r.variant.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="py-2.5 px-3 text-slate-500">{r.catName}</td>
                        <td className="py-2.5 px-3">
                          <div className="font-bold text-slate-900 dark:text-slate-100">{r.product.name}</div>
                          <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                            <span>{r.variant.name} · {r.unitName}</span>
                            {r.variant.isWeighable && (
                              <span className="inline-flex items-center gap-0.5 text-teal-700 dark:text-teal-400 font-semibold">
                                <Scale className="w-3 h-3" />
                                <span>ميزان</span>
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono-tabular">
                          <div>{r.variant.barcode}</div>
                          {r.variant.pluCode && (
                            <div className="text-[11px] text-teal-700 dark:text-teal-400">PLU: {r.variant.pluCode}</div>
                          )}
                        </td>
                        <td
                          className={`py-2.5 px-3 tabular-nums font-bold ${
                            r.status === 'negative' || r.status === 'out'
                              ? 'text-rose-600'
                              : r.status === 'low'
                              ? 'text-amber-600'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {r.currentStock < 0 ? `${r.currentStock} (سالب)` : r.currentStock}
                        </td>
                        <td className="py-2.5 px-3 tabular-nums text-slate-500">{r.variant.lowStockThreshold}</td>
                        <td className="py-2.5 px-3 tabular-nums">{formatMoney(r.variant.cost)}</td>
                        <td className="py-2.5 px-3 tabular-nums font-semibold">{formatMoney(r.costValue)}</td>
                        <td className="py-2.5 px-3 tabular-nums font-bold text-teal-700 dark:text-teal-400">
                          {formatMoney(r.retailValue)}
                        </td>
                        <td className="py-2.5 px-3 text-left whitespace-nowrap no-print">
                          {canStockCard && (
                            <button
                              type="button"
                              onClick={() => {
                                setCardVariantId(r.variant.id);
                                switchTab('item_card');
                              }}
                              className="px-2.5 py-1 rounded-lg bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800 font-semibold hover:bg-teal-100 inline-flex items-center gap-1"
                            >
                              <ClipboardList className="w-3.5 h-3.5" />
                              <span>كارت الصنف</span>
                            </button>
                          )}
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
          TAB 1B: كارت الصنف وحركة الرصيد التراكمي
         ========================================================= */}
      {viewTab === 'item_card' && !canStockCard && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs text-slate-500">
          ليس لديك صلاحية استعراض كارت الصنف وحركة المخزون.
        </div>
      )}

      {viewTab === 'item_card' && canStockCard && (
        <div className="space-y-4">
          {/* Selector + Date Range Bar */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs no-print">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={cardItemQuery}
                onChange={(e) => setCardItemQuery(e.target.value)}
                placeholder="تصفية قائمة الأصناف..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-8 pl-3 py-1.5"
              />
            </div>

            <select
              value={selectedCardItem?.variant.id || ''}
              onChange={(e) => setCardVariantId(e.target.value)}
              className="lg:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 font-bold"
            >
              {filteredCardOptions.map((opt) => (
                <option key={opt.variant.id} value={opt.variant.id}>
                  {opt.product.name} — {opt.variant.name} ({opt.variant.barcode}) · رصيد: {opt.currentStock}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1.5">
              <span className="text-slate-500">من:</span>
              <input
                type="date"
                value={cardDateFrom}
                onChange={(e) => setCardDateFrom(e.target.value)}
                className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1.5 tabular-nums"
              />
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-slate-500">إلى:</span>
              <input
                type="date"
                value={cardDateTo}
                onChange={(e) => setCardDateTo(e.target.value)}
                className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1.5 tabular-nums"
              />
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => printDocument()}
                className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>طباعة</span>
              </button>
              <button
                type="button"
                disabled={!selectedCardItem}
                onClick={() => {
                  if (!selectedCardItem) return;
                  exportCsv(
                    `item-card-${selectedCardItem.variant.barcode}-${activeBranch.code}.csv`,
                    ['التاريخ', 'نوع الحركة', 'المرجع', 'البيان', 'قبل الحركة', 'وارد (+)', 'صادر (-)', 'بعد الحركة', 'التكلفة', 'المستخدم'],
                    itemCardLedger.rows.map((r) => [
                      formatDateTimeEn(r.createdAt),
                      r.sourceLabel,
                      r.referenceNo,
                      r.notes,
                      r.qtyBefore,
                      r.inQty,
                      r.outQty,
                      r.qtyAfter,
                      r.unitCost,
                      r.userName,
                    ])
                  );
                }}
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 inline-flex items-center justify-center gap-1 disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
            </div>
          </div>

          {selectedCardItem ? (
            <>
              {/* Item Identity Header Card */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2 py-0.5 rounded bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300 font-bold">
                      كارت الصنف
                    </span>
                    <span className="text-slate-500">{selectedCardItem.catName}</span>
                    <span className="text-slate-400">·</span>
                    <span className="text-slate-500">المخزن: {activeBranch.name}</span>
                  </div>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                    {selectedCardItem.product.name} — {selectedCardItem.variant.name}
                  </h2>
                  <div className="flex flex-wrap items-center gap-4 text-slate-600 dark:text-slate-300 pt-0.5">
                    <span>
                      SKU: <strong className="font-mono-tabular">{selectedCardItem.variant.sku}</strong>
                    </span>
                    <span>
                      الوحدة: <strong>{selectedCardItem.unitName}</strong>
                    </span>
                    <span>
                      التكلفة: <strong className="tabular-nums">{formatMoney(selectedCardItem.variant.cost)}</strong>
                    </span>
                    <span>
                      سعر البيع: <strong className="tabular-nums text-teal-700 dark:text-teal-400">{formatMoney(selectedCardItem.variant.price)}</strong>
                    </span>
                    <span>
                      حد التنبيه: <strong className="tabular-nums">{selectedCardItem.variant.lowStockThreshold}</strong>
                    </span>
                  </div>
                </div>
                <div className="bg-white p-2 rounded-lg border border-slate-200">
                  <BarcodeSvg value={selectedCardItem.variant.barcode} height={34} width={1.3} displayValue />
                </div>
              </div>

              {/* 4 KPI Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
                  <div className="text-xs text-slate-500">
                    {cardDateFrom ? 'الرصيد المنقول قبل الفترة' : 'الرصيد التأسيسي / أول المدة'}
                  </div>
                  <div className="text-xl font-bold tabular-nums mt-1">{itemCardLedger.openingQty}</div>
                </div>
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
                  <div className="text-xs text-slate-500">إجمالي الوارد (+)</div>
                  <div className="text-xl font-bold tabular-nums mt-1 text-emerald-700 dark:text-emerald-400">
                    +{itemCardLedger.totalIn}
                  </div>
                </div>
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
                  <div className="text-xs text-slate-500">إجمالي الصادر (-)</div>
                  <div className="text-xl font-bold tabular-nums mt-1 text-rose-600">
                    -{itemCardLedger.totalOut}
                  </div>
                </div>
                <div className="bg-gradient-to-br from-teal-50 to-white dark:from-teal-950/30 dark:to-slate-900 border border-teal-200 dark:border-teal-800/60 rounded-xl p-4">
                  <div className="text-xs text-teal-800 dark:text-teal-300 font-semibold">
                    الرصيد الفعلي الحالي بالمخزن
                  </div>
                  <div className="text-xl font-bold tabular-nums mt-1 text-teal-700 dark:text-teal-300">
                    {selectedCardItem.currentStock} {selectedCardItem.unitName}
                  </div>
                </div>
              </div>

              {/* Chronological Running Balance Table */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <span className="font-bold text-sm">
                    سجل حركة كارت الصنف التفصيلي ({itemCardLedger.rows.length} حركة)
                  </span>
                  <span className="text-xs text-slate-500">مرتب زمنياً مع الرصيد قبل وبعد كل حركة</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-right">
                    <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="py-2.5 px-3">التاريخ والوقت</th>
                        <th className="py-2.5 px-3">نوع الحركة / المستند</th>
                        <th className="py-2.5 px-3">رقم المرجع</th>
                        <th className="py-2.5 px-3">البيان / الجهة</th>
                        <th className="py-2.5 px-3">قبل الحركة</th>
                        <th className="py-2.5 px-3">وارد (+)</th>
                        <th className="py-2.5 px-3">صادر (-)</th>
                        <th className="py-2.5 px-3">الرصيد بعد</th>
                        <th className="py-2.5 px-3">سعر الوحدة</th>
                        <th className="py-2.5 px-3">المسؤول</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {cardDateFrom && (
                        <tr className="bg-slate-50/70 dark:bg-slate-950/50 font-semibold">
                          <td colSpan={4} className="py-2.5 px-3 text-slate-600 dark:text-slate-300">
                            رصيد منقول من حركات سابقة قبل {cardDateFrom}
                          </td>
                          <td className="py-2.5 px-3 tabular-nums">—</td>
                          <td className="py-2.5 px-3 tabular-nums">—</td>
                          <td className="py-2.5 px-3 tabular-nums">—</td>
                          <td className="py-2.5 px-3 tabular-nums font-bold text-teal-700 dark:text-teal-400">
                            {itemCardLedger.openingQty}
                          </td>
                          <td colSpan={2}></td>
                        </tr>
                      )}
                      {itemCardLedger.rows.length === 0 ? (
                        <tr>
                          <td colSpan={10} className="py-8 text-center text-slate-400">
                            لا توجد حركات مسجلة لهذا الصنف ضمن الفترة المحددة.
                          </td>
                        </tr>
                      ) : (
                        itemCardLedger.rows.map((r) => (
                          <tr
                            key={r.id}
                            className={`hover:bg-slate-50/70 dark:hover:bg-slate-800/30 ${
                              r.isBaseline ? 'bg-teal-50/30 dark:bg-teal-950/10' : ''
                            }`}
                          >
                            <td className="py-2.5 px-3 tabular-nums text-slate-500 whitespace-nowrap">
                              {r.isBaseline ? 'تأسيس أولي' : formatDateTimeEn(r.createdAt)}
                            </td>
                            <td className="py-2.5 px-3 font-semibold whitespace-nowrap">{r.sourceLabel}</td>
                            <td className="py-2.5 px-3 font-mono-tabular whitespace-nowrap">{r.referenceNo}</td>
                            <td className="py-2.5 px-3">{r.notes}</td>
                            <td className="py-2.5 px-3 tabular-nums text-slate-500">{r.qtyBefore}</td>
                            <td className="py-2.5 px-3 tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                              {r.inQty > 0 ? `+${r.inQty}` : '—'}
                            </td>
                            <td className="py-2.5 px-3 tabular-nums font-bold text-rose-600">
                              {r.outQty > 0 ? `-${r.outQty}` : '—'}
                            </td>
                            <td className="py-2.5 px-3 tabular-nums font-bold text-teal-700 dark:text-teal-400">
                              {r.qtyAfter}
                            </td>
                            <td className="py-2.5 px-3 tabular-nums whitespace-nowrap">
                              {r.unitPrice !== undefined ? formatMoney(r.unitPrice) : formatMoney(r.unitCost)}
                            </td>
                            <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap">{r.userName}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          ) : (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs text-slate-400">
              لا توجد أصناف متاحة في مخزن هذا الفرع لعرض كارت الصنف.
            </div>
          )}
        </div>
      )}

      {/* =========================================================
          TABS 2, 3, 4: فواتير المخزن (أول المدة / تسوية / توالف)
         ========================================================= */}
      {isVoucherTab && (
        <form onSubmit={handleSubmitVoucher} className="space-y-4 no-print">
          <div className={`rounded-xl border px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-2 ${TYPE_META[voucherType].badgeClass}`}>
            <div>
              <div className="font-bold text-sm">
                {TYPE_META[voucherType].label} — {activeBranch.name} / {activeWarehouse?.name || defaultBranchWh?.name || '—'}
              </div>
              <div className="mt-0.5 opacity-90">{TYPE_META[voucherType].desc}</div>
            </div>
            {voucherType === 'stock_adjustment' && (
              <button
                type="button"
                onClick={handleLoadAllForAdjustment}
                className="px-3 py-1.5 rounded-lg bg-sky-700 text-white font-semibold hover:bg-sky-800 inline-flex items-center gap-1.5"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>تحميل كل أصناف الفرع للجرد</span>
              </button>
            )}
          </div>

          {isDateLocked && (
            <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-4 py-2.5 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2 font-semibold">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700 dark:text-amber-400" />
              <span>
                التاريخ المحدد ({voucherDate}) يقع ضمن الفترة المحاسبية المغلقة حتى {currentTenant.settings.accountingPeriodLockDate}. يرجى اختيار تاريخ لاحق للاعتماد.
              </span>
            </div>
          )}

          {/* Voucher Header Metadata */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">رقم السند / المرجع</label>
              <input
                type="text"
                value={refNo}
                onChange={(e) => setRefNo(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular"
              />
            </div>

            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">تاريخ السند *</label>
              <input
                type="date"
                value={voucherDate}
                onChange={(e) => setVoucherDate(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
              />
            </div>

            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">
                {voucherType === 'transfer' ? 'الفرع المصدر' : 'الفرع'}
              </label>
              {isSuperAdmin ? (
                <select
                  value={activeBranchId}
                  onChange={(e) => setSelectedBranchId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
                >
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.code})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  readOnly
                  value={`${activeBranch.name} (${activeBranch.code})`}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-semibold"
                />
              )}
            </div>

            <div>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">
                {voucherType === 'transfer' ? 'المخزن المصدر *' : 'المخزن *'}
              </label>
              <select
                value={activeWarehouse?.id || ''}
                onChange={(e) => setSelectedWarehouseId(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
              >
                {branchWarehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.code})
                  </option>
                ))}
              </select>
            </div>

            {voucherType === 'transfer' && (
              <>
                <div>
                  <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">الفرع المستلم *</label>
                  <select
                    value={targetBranchId}
                    onChange={(e) => {
                      const nextBr = e.target.value;
                      setTargetBranchId(nextBr);
                      const firstWh = warehouses.find(
                        (w) => w.branchId === nextBr && w.active && w.id !== activeWarehouse?.id
                      );
                      setTargetWarehouseId(firstWh?.id || '');
                    }}
                    required
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
                  >
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.code})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">المخزن المستلم *</label>
                  <select
                    value={targetWarehouseId}
                    onChange={(e) => setTargetWarehouseId(e.target.value)}
                    required
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
                  >
                    <option value="">اختر المخزن المستلم...</option>
                    {targetBranchWarehouses
                      .filter((w) => w.id !== activeWarehouse?.id)
                      .map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name} ({w.code})
                        </option>
                      ))}
                  </select>
                </div>
              </>
            )}

            <div className={voucherType === 'transfer' ? 'sm:col-span-2' : 'sm:col-span-2 lg:col-span-4'}>
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">
                {voucherType === 'waste' ? 'سبب التلف / الملاحظات *' : 'ملاحظات السند'}
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                required={voucherType === 'waste'}
                placeholder={
                  voucherType === 'opening_balance'
                    ? 'رصيد افتتاحي عند بدء التشغيل...'
                    : voucherType === 'stock_adjustment'
                    ? 'جرد شهري / تسوية فروقات...'
                    : voucherType === 'transfer'
                    ? 'سبب التحويل أو رقم الشحنة الداخلية...'
                    : 'انتهاء صلاحية / تلف تغليف / كسر...'
                }
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
          </div>

          {/* Full-Width Draft Voucher Items Table with Unified Single-Field Product Input */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex items-center justify-between gap-3 shrink-0">
                <span className="font-bold text-sm">بنود السند ({draftItems.length})</span>
                {draftItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setDraftItems([])}
                    className="text-xs text-rose-600 font-semibold hover:underline"
                  >
                    تفريغ البنود
                  </button>
                )}
              </div>

              <div className="flex-1 max-w-2xl">
                <ProductScanInput
                  options={scanOptions}
                  onSelect={handleSelectScanOption}
                  onNotFound={(q) => notifyToast('warning', `لم يتم العثور على صنف مطابق لـ "${q}" في هذا المخزن.`)}
                  onOpenCamera={() => setCameraOpen(true)}
                  placeholder="امسح الباركود أو ابحث بالاسم / SKU / PLU للإضافة مباشرة..."
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">الصنف</th>
                    <th className="py-2.5 px-3">الرصيد الحالي</th>
                    <th className="py-2.5 px-3">
                      {voucherType === 'opening_balance'
                        ? 'كمية أول المدة (+)'
                        : voucherType === 'stock_adjustment'
                        ? 'الرصيد الفعلي (الجرد)'
                        : voucherType === 'transfer'
                        ? 'الكمية المحوّلة'
                        : 'كمية التالف (-)'}
                    </th>
                    <th className="py-2.5 px-3">
                      {voucherType === 'stock_adjustment' ? 'الفرق (+/-)' : 'الرصيد بعد السند'}
                    </th>
                    <th className="py-2.5 px-3">التكلفة</th>
                    <th className="py-2.5 px-3">الأثر المالي</th>
                    <th className="py-2.5 px-3 text-left">حذف</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {draftItems.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400">
                        استخدم حقل البحث أو مسح الباركود أعلاه لإضافة الأصناف إلى {TYPE_META[voucherType].label}.
                      </td>
                    </tr>
                  ) : (
                    draftItems.map((it, idx) => (
                      <tr key={it.variantId}>
                        <td className="py-2 px-3">
                          <div className="font-bold">{it.productName}</div>
                          <div className="text-[11px] text-slate-500">
                            {it.variantName}
                            {it.barcode ? ` · ${it.barcode}` : ''}
                          </div>
                        </td>
                        <td className="py-2 px-3 tabular-nums font-semibold">
                          <span className={it.previousQty < 0 ? 'text-rose-600 font-bold' : ''}>{it.previousQty}</span>
                          {it.previousQty < 0 && voucherType !== 'waste' && (
                            <div className="text-[11px] text-amber-700 dark:text-amber-400 font-semibold">
                              عجز سالب — يُسوّى تلقائياً
                            </div>
                          )}
                        </td>
                        <td className="py-2 px-3">
                          <input
                            type="number"
                            step="any"
                            min="0"
                            value={voucherType === 'stock_adjustment' ? it.newQty : it.qty}
                            onChange={(e) => updateDraftQty(idx, e.target.value)}
                            className="w-24 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums font-bold"
                          />
                        </td>
                        <td className="py-2 px-3 tabular-nums font-bold">
                          {voucherType === 'stock_adjustment' ? (
                            <span
                              className={
                                it.qty > 0
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : it.qty < 0
                                  ? 'text-rose-600'
                                  : 'text-slate-400'
                              }
                            >
                              {it.qty > 0 ? `+${it.qty}` : it.qty}
                            </span>
                          ) : (
                            <span className="text-teal-700 dark:text-teal-400">{it.newQty}</span>
                          )}
                        </td>
                        <td className="py-2 px-3">
                          <input
                            type="number"
                            step="any"
                            min="0"
                            value={it.unitCost}
                            onChange={(e) => updateDraftCost(idx, e.target.value)}
                            className="w-20 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums"
                          />
                        </td>
                        <td
                          className={`py-2 px-3 tabular-nums font-bold ${
                            it.lineTotal < 0
                              ? 'text-rose-600'
                              : it.lineTotal > 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-400'
                          }`}
                        >
                          {formatMoney(it.lineTotal)}
                        </td>
                        <td className="py-2 px-3 text-left">
                          <button
                            type="button"
                            onClick={() => setDraftItems((prev) => prev.filter((_, i) => i !== idx))}
                            className="text-rose-600 hover:underline"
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

            <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="space-y-0.5">
                <div className="text-slate-500">
                  صافي الأثر المخزني المالي:{' '}
                  <strong
                    className={`text-sm tabular-nums ${
                      draftSummary.totalValue < 0 ? 'text-rose-600' : 'text-teal-700 dark:text-teal-400'
                    }`}
                  >
                    {formatMoney(draftSummary.totalValue)}
                  </strong>
                </div>
                <div className="text-[11px] text-slate-400">
                  {voucherType === 'transfer'
                    ? `سيتم الخصم من (${activeWarehouse?.name || defaultBranchWh?.name || '—'}) والإضافة فوراً إلى (${warehouses.find((w) => w.id === targetWarehouseId)?.name || '—'}).`
                    : `سيتم تحديث أرصدة مخزن (${activeWarehouse?.name || defaultBranchWh?.name || activeBranch.name}) وربط الحركة مالياً فور الاعتماد.`}
                </div>
              </div>
              <button
                type="submit"
                disabled={isDateLocked}
                className="px-5 py-2.5 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 disabled:opacity-45 inline-flex items-center gap-1.5"
              >
                <Check className="w-4 h-4" />
                <span>اعتماد وحفظ {TYPE_META[voucherType].shortLabel}</span>
              </button>
            </div>
          </div>
        </form>
      )}

      {/* =========================================================
          TAB 5: سجل فواتير المخزن
         ========================================================= */}
      {viewTab === 'history' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">إجمالي السندات</div>
              <div className="text-xl font-bold tabular-nums mt-1">{historyStats.count}</div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">أرصدة أول المدة</div>
              <div className="text-xl font-bold tabular-nums mt-1 text-teal-700 dark:text-teal-400">
                {formatMoney(historyStats.opening)}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">صافي التسويات الجردية</div>
              <div
                className={`text-xl font-bold tabular-nums mt-1 ${
                  historyStats.adjustment < 0 ? 'text-rose-600' : 'text-sky-700 dark:text-sky-400'
                }`}
              >
                {formatMoney(historyStats.adjustment)}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">التحويلات المخزنية</div>
              <div className="text-xl font-bold tabular-nums mt-1 text-indigo-700 dark:text-indigo-400">
                {formatMoney(historyStats.transfers)}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">إجمالي خسائر التوالف</div>
              <div className="text-xl font-bold tabular-nums mt-1 text-rose-600">
                {formatMoney(historyStats.waste)}
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 space-y-2.5 text-xs no-print">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-sm">سجل فواتير المخزن — {activeBranch.name}</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => printDocument()}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold inline-flex items-center gap-1"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>طباعة</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      exportCsv(
                        `warehouse-vouchers-${activeBranch.code}.csv`,
                        ['المرجع', 'النوع', 'التاريخ', 'الفرع', 'المستخدم', 'الأصناف', 'الأثر المالي', 'ملاحظات'],
                        filteredHistory.map((w) => [
                          w.referenceNo,
                          TYPE_META[w.type].label,
                          formatDateTimeEn(w.createdAt),
                          activeBranch.name,
                          w.userName,
                          w.items.map((it) => `${it.productName} (${it.variantName}): ${it.qty}`).join(' | '),
                          w.totalCostImpact,
                          w.notes,
                        ])
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-teal-700 text-white font-semibold inline-flex items-center gap-1"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>CSV</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={historySearch}
                    onChange={(e) => setHistorySearch(e.target.value)}
                    placeholder="بحث بالمرجع أو الصنف أو الملاحظات..."
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-8 pl-3 py-1.5"
                  />
                </div>
                <select
                  value={historyTypeFilter}
                  onChange={(e) => setHistoryTypeFilter(e.target.value as typeof historyTypeFilter)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                >
                  <option value="all">كل أنواع السندات</option>
                  <option value="opening_balance">فواتير أول المدة</option>
                  <option value="stock_adjustment">فواتير التسوية</option>
                  <option value="waste">فواتير التوالف</option>
                  <option value="transfer">سندات التحويل</option>
                </select>
                <div className="flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <input
                    type="date"
                    value={historyDateFrom}
                    onChange={(e) => setHistoryDateFrom(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1.5 tabular-nums"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-slate-500">إلى:</span>
                  <input
                    type="date"
                    value={historyDateTo}
                    onChange={(e) => setHistoryDateTo(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1.5 tabular-nums"
                  />
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">المرجع والنوع</th>
                    <th className="py-2.5 px-3">التاريخ والوقت</th>
                    <th className="py-2.5 px-3">المسؤول</th>
                    <th className="py-2.5 px-3">الأصناف</th>
                    <th className="py-2.5 px-3">ملاحظات</th>
                    <th className="py-2.5 px-3">الأثر المالي</th>
                    <th className="py-2.5 px-3 text-left no-print">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredHistory.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400">
                        لا توجد فواتير مخزن مسجلة لهذا الفرع.
                      </td>
                    </tr>
                  ) : (
                    filteredHistory.map((w) => (
                      <tr key={w.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="font-mono-tabular font-bold">{w.referenceNo}</div>
                          <div
                            className={`text-[11px] font-semibold ${
                              w.type === 'transfer'
                                ? 'text-indigo-700 dark:text-indigo-400'
                                : w.type === 'waste'
                                ? 'text-rose-600'
                                : 'text-teal-700 dark:text-teal-400'
                            }`}
                          >
                            {TYPE_META[w.type].label}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {w.type === 'transfer'
                              ? `${w.warehouseName || '—'} ← ${w.targetWarehouseName || '—'}`
                              : w.warehouseName || defaultBranchWh?.name || activeBranch.name}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap tabular-nums">
                          <div>{w.voucherDate || formatDateEn(w.createdAt)}</div>
                          <div className="text-[11px] text-slate-400">{formatTimeEn(w.createdAt)}</div>
                        </td>
                        <td className="py-2.5 px-3 font-semibold">{w.userName}</td>
                        <td className="py-2.5 px-3 text-[11px] max-w-[220px]">
                          {w.items.map((it) => `${it.productName} (${it.variantName}): ${it.qty > 0 ? `+${it.qty}` : it.qty}`).join('، ')}
                        </td>
                        <td className="py-2.5 px-3 text-slate-500 max-w-[160px] truncate">{w.notes || '—'}</td>
                        <td
                          className={`py-2.5 px-3 tabular-nums font-bold ${
                            w.totalCostImpact < 0 ? 'text-rose-600' : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {formatMoney(w.totalCostImpact)}
                        </td>
                        <td className="py-2.5 px-3 text-left whitespace-nowrap no-print">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setPreviewWh(w)}
                              className="text-teal-700 dark:text-teal-400 font-semibold hover:underline inline-flex items-center gap-1"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>معاينة</span>
                            </button>
                            {canDeleteWh && canAccessRecord({ userId: w.userId, branchId: w.branchId }) && (
                              confirmDeleteId === w.id ? (
                                <span className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      deleteWarehouseInvoice(w.id);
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
                                  onClick={() => setConfirmDeleteId(w.id)}
                                  className="text-rose-600 font-semibold hover:underline inline-flex items-center gap-1"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>حذف</span>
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
          TAB 6: دفتر حركات المخزن الموحد للفرع
         ========================================================= */}
      {viewTab === 'movements' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs no-print">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <div className="relative min-w-[220px] flex-1 max-w-sm">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={movSearch}
                  onChange={(e) => setMovSearch(e.target.value)}
                  placeholder="بحث بالمرجع أو الصنف أو المستخدم..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-8 pl-3 py-1.5"
                />
              </div>
              <select
                value={movSourceFilter}
                onChange={(e) => setMovSourceFilter(e.target.value as typeof movSourceFilter)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
              >
                <option value="all">جميع الحركات المخزنية</option>
                <option value="opening_balance">فواتير أول المدة</option>
                <option value="stock_adjustment">تسويات الجرد</option>
                <option value="waste">التوالف</option>
                <option value="transfer">التحويلات المخزنية</option>
                <option value="purchase">المشتريات</option>
                <option value="purchase_return">مرتجعات المشتريات</option>
                <option value="sale">المبيعات</option>
                <option value="return">مرتجعات المبيعات</option>
              </select>
            </div>
            <button
              type="button"
              onClick={() =>
                exportCsv(
                  `warehouse-movements-${activeBranch.code}.csv`,
                  ['التاريخ', 'نوع الحركة', 'المرجع', 'الصنف', 'التباين', 'الكمية (+/-)', 'الأثر المالي (التكلفة)', 'المسؤول'],
                  branchMovements.map((m) => [
                    formatDateTimeEn(m.createdAt),
                    m.sourceLabel,
                    m.referenceNo,
                    m.productName,
                    m.variantName,
                    m.qtyDelta,
                    m.costImpact,
                    m.userName,
                  ])
                )
              }
              className="px-3 py-1.5 rounded-lg bg-teal-700 text-white font-semibold inline-flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" />
              <span>تصدير CSV</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-3">التاريخ والوقت</th>
                  <th className="py-2.5 px-3">نوع الحركة</th>
                  <th className="py-2.5 px-3">المرجع</th>
                  <th className="py-2.5 px-3">الصنف والتباين</th>
                  <th className="py-2.5 px-3">التغير بالكمية</th>
                  <th className="py-2.5 px-3">الأثر المالي (بالتكلفة)</th>
                  <th className="py-2.5 px-3">المسؤول</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {branchMovements.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-slate-400">
                      لا توجد حركات مخزنية مسجلة لهذا الفرع.
                    </td>
                  </tr>
                ) : (
                  branchMovements.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-2.5 px-3 tabular-nums whitespace-nowrap text-slate-500">
                        {formatDateTimeEn(m.createdAt)}
                      </td>
                      <td className="py-2.5 px-3 font-semibold">
                        <div>{m.sourceLabel}</div>
                        <div className="text-[11px] font-normal text-slate-400">{m.warehouseLabel}</div>
                      </td>
                      <td className="py-2.5 px-3 font-mono-tabular font-semibold">{m.referenceNo}</td>
                      <td className="py-2.5 px-3">
                        <span className="font-bold">{m.productName}</span>{' '}
                        <span className="text-slate-500">({m.variantName})</span>
                      </td>
                      <td
                        className={`py-2.5 px-3 tabular-nums font-bold ${
                          m.qtyDelta < 0 ? 'text-rose-600' : m.qtyDelta > 0 ? 'text-emerald-700 dark:text-emerald-400' : ''
                        }`}
                      >
                        {m.qtyDelta > 0 ? `+${m.qtyDelta}` : m.qtyDelta}
                      </td>
                      <td
                        className={`py-2.5 px-3 tabular-nums font-semibold ${
                          m.costImpact < 0 ? 'text-rose-600' : 'text-teal-700 dark:text-teal-400'
                        }`}
                      >
                        {formatMoney(m.costImpact)}
                      </td>
                      <td className="py-2.5 px-3 text-slate-500">{m.userName}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Printable Warehouse Invoice Modal */}
      {previewWh && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 print:static print:bg-transparent print:p-0">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-lg max-h-[92dvh] flex flex-col overflow-hidden print:border-0 print:max-w-none">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between no-print">
              <span className="font-bold text-sm">
                {TYPE_META[previewWh.type].label} — {previewWh.referenceNo}
              </span>
              <button type="button" onClick={() => setPreviewWh(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div ref={whPrintRef} className="p-5 bg-white text-slate-900 text-xs space-y-4 overflow-y-auto">
              <CompanyDocumentHeader
                tenant={currentTenant}
                subtitle={TYPE_META[previewWh.type].label}
              />
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div>
                  المرجع: <strong className="font-mono-tabular">{previewWh.referenceNo}</strong>
                </div>
                <div className="text-left tabular-nums">
                  {previewWh.voucherDate
                    ? `${previewWh.voucherDate} · ${formatTimeEn(previewWh.createdAt)}`
                    : formatDateTimeEn(previewWh.createdAt)}
                </div>
                <div>
                  الفرع: <strong>{branches.find((b) => b.id === previewWh.branchId)?.name}</strong>
                </div>
                <div className="text-left">المسؤول: {previewWh.userName}</div>
                <div className="col-span-2">
                  {previewWh.type === 'transfer' ? (
                    <>
                      المسار: <strong>{previewWh.warehouseName || '—'}</strong> ←{' '}
                      <strong>{previewWh.targetWarehouseName || '—'}</strong>{' '}
                      ({branches.find((b) => b.id === previewWh.targetBranchId)?.name || ''})
                    </>
                  ) : (
                    <>
                      المخزن: <strong>{previewWh.warehouseName || 'المخزن الرئيسي'}</strong>
                    </>
                  )}
                </div>
              </div>
              {previewWh.notes && (
                <div className="p-2 rounded bg-slate-50 border border-slate-200 text-[11px]">
                  ملاحظات: {previewWh.notes}
                </div>
              )}
              <table className="w-full border-y border-slate-200 text-right">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="py-2 px-2">الصنف</th>
                    <th className="py-2 px-2">السابق</th>
                    <th className="py-2 px-2">التغيير</th>
                    <th className="py-2 px-2">الجديد</th>
                    <th className="py-2 px-2 text-left">الأثر المالي</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {previewWh.items.map((it, idx) => (
                    <tr key={idx}>
                      <td className="py-2 px-2 font-semibold">
                        {it.productName} ({it.variantName})
                      </td>
                      <td className="py-2 px-2 tabular-nums">{it.previousQty}</td>
                      <td className="py-2 px-2 tabular-nums font-bold">
                        {previewWh.type === 'waste' ? `-${it.qty}` : it.qty > 0 ? `+${it.qty}` : it.qty}
                      </td>
                      <td className="py-2 px-2 tabular-nums">{it.newQty}</td>
                      <td className="py-2 px-2 text-left tabular-nums font-bold">{formatMoney(it.lineTotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="flex justify-between font-bold text-sm">
                <span>صافي الأثر المالي للمخزن</span>
                <span className="tabular-nums">{formatMoney(previewWh.totalCostImpact)}</span>
              </div>
              <div className="flex justify-center pt-2">
                <BarcodeSvg value={previewWh.referenceNo} height={32} width={1.4} fontSize={10} />
              </div>
            </div>
            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2 no-print">
              <button
                type="button"
                onClick={() => printDocument()}
                className="flex-1 min-w-[120px] py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>طباعة السند</span>
              </button>
              <PdfShareMenu
                targetRef={whPrintRef}
                filename={`warehouse-${previewWh.referenceNo}`}
                title={`${TYPE_META[previewWh.type].label} — ${previewWh.referenceNo}`}
                shareText={[
                  `${currentTenant.name} — ${TYPE_META[previewWh.type].label}`,
                  `المرجع: ${previewWh.referenceNo}`,
                  `الفرع: ${branches.find((b) => b.id === previewWh.branchId)?.name || ''}`,
                  `المخزن: ${previewWh.warehouseName || '—'}`,
                  `صافي الأثر المالي: ${formatMoney(previewWh.totalCostImpact)}`,
                ].join('\n')}
                format="a4"
                notify={notifyToast}
              />
              <button
                type="button"
                onClick={() => setPreviewWh(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}

      {cameraOpen && (
        <CameraBarcodeModal
          onClose={() => setCameraOpen(false)}
          onScan={handleCameraScan}
        />
      )}
    </div>
  );
};
