import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BadgePercent,
  Barcode,
  Calculator,
  CalendarClock,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  CreditCard,
  FileSpreadsheet,
  Gift,
  Info,
  LayoutDashboard,
  LayoutGrid,
  Lock,
  Maximize2,
  Minimize2,
  Monitor,
  Package,
  PauseCircle,
  Plus,
  Printer,
  Receipt,
  RotateCcw,
  Scale,
  Search,
  ShoppingBag,
  ShoppingCart,
  SlidersHorizontal,
  Star,
  Tag,
  Trash2,
  Usb,
  UserPlus,
  Users,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import { usePos } from '../context/PosContext';
import { CascadingGeoPicker } from './ui/CascadingGeoPicker';
import { PdfShareMenu } from './ui/PdfShareMenu';
import { SyncStatusButton } from './SyncStatusButton';
import { ConnectionIndicator } from './ConnectionIndicator';
import { buildInvoiceShareText } from '../utils/shareDocument';
import {
  getInvoiceCategoryLabel,
  isMandatoryA4Category,
  resolveEffectivePrintFormat,
  resolveInvoiceCategory,
} from '../services/printTemplates';
import {
  InstallmentPlan,
  Invoice,
  InvoiceCategory,
  InvoiceItem,
  InvoicePayment,
  InvoicePrintFormat,
  Product,
  ProductVariant,
  Shift,
  StoreOffer,
  StorePaymentStatus,
} from '../types/pos';
import { formatDateTimeEn, formatTimeEn } from '../utils/formatters';
import {
  getComboOriginalTotal,
  isOfferActiveNow,
  STORE_ORDER_STATUS_LABELS,
  STORE_PAYMENT_STATUS_LABELS,
} from '../utils/storeHelpers';
import {
  countProductsInWarehouse,
  getVariantWarehouseStock,
  resolveBestPosWarehouseForBranch,
} from '../utils/warehouseHelpers';
import { isCashStoreOrder, isOrderInDriverCustody, isOrderUnpaidOnline } from '../utils/driverHelpers';
import { ensureSystemCashCustomer, isSystemCashCustomer } from '../utils/cashCustomer';
import { StoreOrderDetailPrintModal } from './store/StoreOrderDetailPrintModal';
import { computeMarginPercent } from '../utils/businessAnalytics';
import { publishCustomerDisplay } from '../utils/customerDisplaySync';
import { InvoicePrintModal } from './InvoicePrintModal';
import { sanitizePrintPreferences } from '../utils/invoicePrintA4';
import type { InvoicePrintModeOption } from '../types/pos';
import { ZReportModal } from './ZReportModal';
import { ZReportPrintPreviewModal } from './ZReportPrintPreviewModal';
import { printDocument } from '../utils/print';
import { CameraBarcodeModal } from './CameraBarcodeModal';
import {
  buildConfiguredOrSequentialInvoiceNumber,
  evaluateSafeArithmetic,
  getNextSequentialInvoiceNumber,
} from '../utils/safeMath';
import { getEffectiveTaxRate } from '../utils/accountingCore';
import { parseEan13ScaleBarcode } from '../utils/productSearch';
import {
  buildInstallmentSchedule,
  getInstallmentSequenceLabel,
  getTodayIsoDate,
  roundMoney,
} from '../utils/installmentsEngine';
import { InstallmentPrintModal } from './installments/InstallmentPrintModal';
import { SearchablePicker } from './ui/SearchablePicker';
import {
  buildScopedStorageKey,
  readStorageJson,
  removeStorageKey,
  writeStorageJson,
} from '../utils/storage';
import { normalizeProductImages } from '../utils/productImage';
import {
  convertQtyToBase,
  findVariantByBarcodeWithUnits,
  getEffectiveVariantUnits,
  isMultiUnitEnabled,
  isProductStockable,
  resolveVariantUnitCost,
  resolveVariantUnitPrice,
  roundStockQty,
} from '../utils/variantUnits';
import type { VariantUnit } from '../types/pos';

const PosProductThumb: React.FC<{
  src?: string;
  alt: string;
  imgClassName?: string;
  fallback: React.ReactNode;
}> = ({ src, alt, imgClassName = 'w-full h-full object-cover', fallback }) => {
  const [imgFailed, setImgFailed] = useState(false);
  const trimmedSrc = (src || '').trim();

  useEffect(() => {
    setImgFailed(false);
  }, [trimmedSrc]);

  if (!trimmedSrc || imgFailed) {
    return <>{fallback}</>;
  }

  return (
    <img
      src={trimmedSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      loading="lazy"
      decoding="async"
      onError={() => setImgFailed(true)}
      className={imgClassName}
    />
  );
};

interface PersistedCartDraft {
  items: Array<{
    productId: string;
    variantId: string;
    qty: number;
    batchId?: string;
    serialIds?: string[];
  }>;
  discountInput: string;
  discountMode: 'amount' | 'percent';
}

interface PendingQuoteDraft {
  quoteId: string;
  quoteNumber: string;
  customerId?: string;
  discount?: number;
  notes?: string;
  openInstallment?: boolean;
  items: Array<{ productId: string; variantId: string; qty: number }>;
}

interface AppliedOfferEntry {
  id: string;
  offerId: string;
  productIds: string[];
  amount: number;
}

interface CartLine {
  product: Product;
  variant: ProductVariant;
  qty: number;
  unitId?: string;
  variantUnitId?: string;
  unitName?: string;
  conversionFactor?: number;
  unitPrice?: number;
  unitCost?: number;
  batchId?: string;
  serialIds?: string[];
}

function getCartLineKey(line: Pick<CartLine, 'variant' | 'unitId'>): string {
  return `${line.variant.id}::${line.unitId || line.variant.unitId}`;
}

function getCartLineUnitPrice(line: CartLine): number {
  return line.unitPrice !== undefined ? line.unitPrice : line.variant.price;
}

function getCartLineUnitCost(line: CartLine): number {
  return line.unitCost !== undefined ? line.unitCost : line.variant.cost;
}

function getCartLineCf(line: CartLine): number {
  const cf = Number(line.conversionFactor);
  return Number.isFinite(cf) && cf > 0 ? cf : 1;
}

const PosTooltip: React.FC<{
  label: string;
  shortcut: string;
  align?: 'center' | 'right' | 'left';
}> = ({ label, shortcut, align = 'center' }) => {
  const alignClass =
    align === 'right'
      ? 'right-0'
      : align === 'left'
      ? 'left-0'
      : 'left-1/2 -translate-x-1/2';
  return (
    <span
      className={`pointer-events-none opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 group-focus-visible:opacity-100 group-focus-visible:translate-y-0 transition-all duration-150 absolute top-full ${alignClass} mt-1.5 z-[60] px-2.5 py-1 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[11px] font-semibold whitespace-nowrap shadow-lg inline-flex items-center gap-1.5`}
    >
      <span>{label}</span>
      <kbd
        dir="ltr"
        className="px-1.5 py-0.5 rounded bg-white/15 dark:bg-slate-900/15 border border-white/25 dark:border-slate-900/20 font-mono-tabular text-[11px] leading-none font-bold"
      >
        {shortcut}
      </kbd>
    </span>
  );
};

export const PosTerminalView: React.FC = () => {
  const {
    currentTenant,
    currentBranch,
    warehouses,
    currentUser,
    categories,
    units,
    products,
    paymentMethods,
    customers,
    salesReps,
    shifts,
    invoices,
    expenses,
    expenseCategories,
    productBatches,
    serialRecords,
    canAccessShift,
    canAccessRecord,
    can,
    isOnline,
    formatMoney,
    openShift,
    completeInvoice,
    createInstallmentPlan,
    holdInvoice,
    resumeHeldInvoice,
    addQuickCustomer,
    addExpense,
    deleteExpense,
    addExpenseCategory,
    notifyToast,
    setActiveTab,
    updateTenantSettings,
    isSuperAdmin,
    storeDeliveryZones,
    storeOrders,
    storeOffers,
    storeDrivers,
    acceptAndCompleteOnlineOrder,
    markOnlineOrderPaid,
    settleDriverCustody,
  } = usePos();

  const [showOnlineOrdersModal, setShowOnlineOrdersModal] = useState(false);
  const [selectedOnlineOrderId, setSelectedOnlineOrderId] = useState<string | null>(null);
  const [onlineOrderPayStatus, setOnlineOrderPayStatus] = useState<Record<string, StorePaymentStatus>>({});
  const [onlineOrderDriverId, setOnlineOrderDriverId] = useState<Record<string, string>>({});

  const canHandleOnlineOrders = isSuperAdmin || can('pos.online_orders');
  const pendingBranchOnlineOrders = useMemo(
    () =>
      storeOrders.filter(
        (o) =>
          o.branchId === currentBranch.id &&
          o.status !== 'cancelled' &&
          ((!o.linkedInvoiceId && o.status !== 'completed') ||
            isOrderUnpaidOnline(o, invoices) ||
            isOrderInDriverCustody(o))
      ),
    [storeOrders, currentBranch.id, invoices]
  );

  const posActiveOffers = useMemo(
    () => storeOffers.filter((o) => o.showInPos && isOfferActiveNow(o, currentBranch.id)),
    [storeOffers, currentBranch.id]
  );

  const barcodeInputRef = useRef<HTMLInputElement | null>(null);
  const [barcodeQuery, setBarcodeQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const POS_GRID_PAGE_SIZE = 96;
  const [visibleVariantLimit, setVisibleVariantLimit] = useState<number>(POS_GRID_PAGE_SIZE);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [discountMode, setDiscountMode] = useState<'amount' | 'percent'>('amount');
  const [discountInput, setDiscountInput] = useState<string>('');
  const [isSubmittingSale, setIsSubmittingSale] = useState(false);
  const [lastCompletedSale, setLastCompletedSale] = useState<{ invoice: Invoice; changeDue: number } | null>(null);
  const [appliedOfferEntries, setAppliedOfferEntries] = useState<AppliedOfferEntry[]>([]);
  const [clearedCartSnapshot, setClearedCartSnapshot] = useState<{
    cart: CartLine[];
    discountInput: string;
    discountMode: 'amount' | 'percent';
    appliedOfferEntries: AppliedOfferEntry[];
  } | null>(null);
  const undoClearTimerRef = useRef<number | null>(null);
  const cartDraftHydratedKeyRef = useRef<string>('');
  const cartDraftKey = useMemo(
    () => buildScopedStorageKey('pos_cart_draft', currentTenant.id, `${currentUser.id}_${currentBranch.id}`),
    [currentBranch.id, currentTenant.id, currentUser.id]
  );
  const cashCustomer = useMemo(
    () => ensureSystemCashCustomer(customers, currentTenant.id).cashCustomer,
    [customers, currentTenant.id]
  );
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const userSelectedWarehouseByBranchRef = useRef<Record<string, boolean>>({});
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<string>(
    () => resolveBestPosWarehouseForBranch(warehouses, currentBranch.id, products)?.id || ''
  );
  const branchWarehouses = useMemo(
    () => warehouses.filter((w) => w.branchId === currentBranch.id && w.active),
    [currentBranch.id, warehouses]
  );
  const warehouseProductCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const w of branchWarehouses) {
      map[w.id] = countProductsInWarehouse(products, currentBranch.id, w.id);
    }
    return map;
  }, [branchWarehouses, currentBranch.id, products]);
  const bestBranchWarehouse = useMemo(
    () => resolveBestPosWarehouseForBranch(warehouses, currentBranch.id, products),
    [currentBranch.id, products, warehouses]
  );
  useEffect(() => {
    const userChose = Boolean(userSelectedWarehouseByBranchRef.current[currentBranch.id]);
    const validCurrent = branchWarehouses.some((w) => w.id === selectedWarehouseId);
    const currentCount = validCurrent ? warehouseProductCounts[selectedWarehouseId] ?? 0 : 0;
    const bestCount = bestBranchWarehouse ? warehouseProductCounts[bestBranchWarehouse.id] ?? 0 : 0;

    if (!validCurrent || (!userChose && currentCount === 0 && bestCount > 0 && bestBranchWarehouse?.id !== selectedWarehouseId)) {
      setSelectedWarehouseId(bestBranchWarehouse?.id || branchWarehouses[0]?.id || '');
    }
  }, [bestBranchWarehouse, branchWarehouses, currentBranch.id, selectedWarehouseId, warehouseProductCounts]);
  const activeWarehouse = useMemo(
    () =>
      branchWarehouses.find((w) => w.id === selectedWarehouseId) ||
      bestBranchWarehouse ||
      branchWarehouses[0],
    [bestBranchWarehouse, branchWarehouses, selectedWarehouseId]
  );
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [posMobilePane, setPosMobilePane] = useState<'products' | 'cart'>('products');
  const [showMobileToolbar, setShowMobileToolbar] = useState(false);
  const [showCategoriesModal, setShowCategoriesModal] = useState(false);
  const [showCheckoutPartyMobile, setShowCheckoutPartyMobile] = useState(false);
  const [showSalesRepModal, setShowSalesRepModal] = useState(false);
  const [salesRepSearch, setSalesRepSearch] = useState('');

  // Electronic Scale State (Web Serial + Scale Barcode + Manual/Preset Weight)
  const [showScalePanel, setShowScalePanel] = useState(false);
  const [scaleWeight, setScaleWeight] = useState<number>(0);
  const [scaleWeightInput, setScaleWeightInput] = useState<string>('0.000');
  const [scaleAutoApply, setScaleAutoApply] = useState<boolean>(true);
  const [scaleSerialConnected, setScaleSerialConnected] = useState<boolean>(false);
  const serialPortRef = useRef<{ close?: () => Promise<void> } | null>(null);

  // Payment allocations state: keyed by paymentMethodId
  const activePaymentMethods = useMemo(
    () => paymentMethods.filter((pm) => pm.active).sort((a, b) => a.sortOrder - b.sortOrder),
    [paymentMethods]
  );
  const nonCreditActiveMethods = useMemo(() => {
    const filtered = activePaymentMethods.filter(
      (pm) => pm.type !== 'credit' && pm.id !== 'pm_under_collection' && !pm.name.includes('تحت التحصيل')
    );
    return filtered.length > 0 ? filtered : activePaymentMethods;
  }, [activePaymentMethods]);
  const [paymentAmounts, setPaymentAmounts] = useState<Record<string, number>>({});
  const [cashTendered, setCashTendered] = useState<string>('');

  // Multi-invoice & print format state
  const isMultiInvoiceMode = currentTenant.settings.invoiceSystemMode === 'multi_invoice';
  const [invoiceCategory, setInvoiceCategory] = useState<InvoiceCategory>('cash');
  const [selectedPrintFormat, setSelectedPrintFormat] = useState<InvoicePrintFormat>(() =>
    resolveEffectivePrintFormat(currentTenant.settings, 'cash')
  );
  const [creditDueDate, setCreditDueDate] = useState<string>('');
  const [invoiceNotes, setInvoiceNotes] = useState<string>('');
  const [invoiceNotesEn, setInvoiceNotesEn] = useState<string>('');
  const [selectedSalesRepId, setSelectedSalesRepId] = useState<string>('');
  const [receiptPreviewFormat, setReceiptPreviewFormat] = useState<InvoicePrintFormat>('thermal');

  // Dedicated Installment checkout modal state (triggered from button under cart)
  const installmentsEnabled = Boolean(currentTenant.settings.installmentsEnabled);
  const [showInstallmentModal, setShowInstallmentModal] = useState(false);
  const [instDownPayment, setInstDownPayment] = useState<string>('0');
  const [instDownPaymentMethodId, setInstDownPaymentMethodId] = useState<string>('');
  const [instFirstDueDate, setInstFirstDueDate] = useState<string>(() => {
    const d = new Date();
    d.setMonth(d.getMonth() + 1);
    return getTodayIsoDate(d);
  });
  const [instCount, setInstCount] = useState<string>('12');
  const [instAmount, setInstAmount] = useState<string>('');
  const [createdInstallmentPlan, setCreatedInstallmentPlan] = useState<InstallmentPlan | null>(null);

  // Modals
  const [openingCashInput, setOpeningCashInput] = useState('0');
  const [zReportMode, setZReportMode] = useState<'view' | 'close' | null>(null);
  const [showCheckoutModal, setShowCheckoutModal] = useState(false);
  const [showCameraScanner, setShowCameraScanner] = useState(false);
  const [lastAddedVariantId, setLastAddedVariantId] = useState<string | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const cartScrollRef = useRef<HTMLDivElement | null>(null);
  const cartItemRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [showCalculator, setShowCalculator] = useState(false);
  const [calcExpr, setCalcExpr] = useState('');
  const [showRecentInvoices, setShowRecentInvoices] = useState(false);
  const [showHeldInvoices, setShowHeldInvoices] = useState(false);
  const [showReturnModal, setShowReturnModal] = useState(false);
  const [returnInvoiceId, setReturnInvoiceId] = useState('');
  const [showAddCustomer, setShowAddCustomer] = useState(false);
  const [newCustName, setNewCustName] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');
  const [newCustAccountNumber, setNewCustAccountNumber] = useState('');
  const [newCustGeo, setNewCustGeo] = useState({
    governorate: '',
    district: '',
    village: '',
    deliveryZoneId: '',
  });
  const [newCustAddress, setNewCustAddress] = useState('');
  const [newCustSalesRepId, setNewCustSalesRepId] = useState('');
  const [showCustomerDisplay, setShowCustomerDisplay] = useState(false);
  const [receiptInvoice, setReceiptInvoice] = useState<Invoice | null>(null);
  const [posQuickPrintOverride, setPosQuickPrintOverride] = useState<InvoicePrintModeOption | 'default'>('default');
  const posReceiptPrintRef = useRef<HTMLDivElement>(null);
  const [showExpenseModal, setShowExpenseModal] = useState(false);
  const [posExpCat, setPosExpCat] = useState(expenseCategories[0] || 'مستلزمات تشغيل');
  const [posExpDesc, setPosExpDesc] = useState('');
  const [posExpAmount, setPosExpAmount] = useState('');
  const [confirmDeleteExpId, setConfirmDeleteExpId] = useState<string | null>(null);
  const [showQuickExpCat, setShowQuickExpCat] = useState(false);
  const [quickExpCatName, setQuickExpCatName] = useState('');
  const [inspectingShift, setInspectingShift] = useState<{ shift: Shift; mode: 'view' | 'close' } | null>(null);
  const [closedShiftPrintPreview, setClosedShiftPrintPreview] = useState<Shift | null>(null);

  // Active shift for current user & branch
  const activeShift = useMemo(
    () => shifts.find((s) => s.branchId === currentBranch.id && s.status === 'open' && s.userId === currentUser.id) || null,
    [currentBranch.id, currentUser.id, shifts]
  );

  const activeShiftExpenses = useMemo(
    () => (activeShift ? expenses.filter((e) => e.shiftId === activeShift.id) : []),
    [activeShift, expenses]
  );

  const resetPosForFreshShift = () => {
    setCart([]);
    setAppliedOfferEntries([]);
    setDiscountInput('');
    setDiscountMode('amount');
    setClearedCartSnapshot(null);
    removeStorageKey(cartDraftKey);
    setSelectedCustomerId('');
    setSelectedSalesRepId('');
    setPaymentAmounts({});
    setCashTendered('');
    setInvoiceCategory('cash');
    setCreditDueDate('');
    setInvoiceNotes('');
    setInvoiceNotesEn('');
    setZReportMode(null);
    setInspectingShift(null);
    setClosedShiftPrintPreview(null);
    setShowCheckoutModal(false);
    setShowCameraScanner(false);
    setShowCalculator(false);
    setShowRecentInvoices(false);
    setShowHeldInvoices(false);
    setShowReturnModal(false);
    setShowAddCustomer(false);
    setShowCustomerDisplay(false);
    setReceiptInvoice(null);
    setShowExpenseModal(false);
    setShowInstallmentModal(false);
    setCreatedInstallmentPlan(null);
    setShowCategoriesModal(false);
    setShowSalesRepModal(false);
    setShowScalePanel(false);
    setShowOnlineOrdersModal(false);
    setShowMobileToolbar(false);
    setPosMobilePane('products');
  };

  // Never let a close-shift screen or print preview from a previous shift linger over a newly opened shift
  useEffect(() => {
    setZReportMode(null);
    setInspectingShift(null);
    if (activeShift?.id) {
      setClosedShiftPrintPreview(null);
    }
  }, [activeShift?.id]);

  useEffect(() => {
    if (expenseCategories.length > 0 && !expenseCategories.includes(posExpCat)) {
      setPosExpCat(expenseCategories[0]);
    }
  }, [expenseCategories, posExpCat]);

  // Products visible in current branch and active warehouse
  const branchProducts = useMemo(() => {
    return products.filter((p) => {
      if (!p.active || !p.branchIds.includes(currentBranch.id)) return false;
      if (activeWarehouse && Array.isArray(p.warehouseIds) && p.warehouseIds.length > 0) {
        if (p.warehouseIds.includes(activeWarehouse.id)) return true;
        return p.variants.some((v) => Math.abs(Number(v.stockByWarehouse?.[activeWarehouse.id] ?? 0)) > 0.0005);
      }
      return true;
    });
  }, [activeWarehouse, currentBranch.id, products]);

  // O(1) lookup index for instant barcode / SKU / PLU / scale-barcode scanning
  const variantLookupIndex = useMemo(() => {
    const byBarcode = new Map<string, { product: Product; variant: ProductVariant }>();
    const bySkuLower = new Map<string, { product: Product; variant: ProductVariant }>();
    const byPlu = new Map<string, { product: Product; variant: ProductVariant }>();
    const byScaleSlice5 = new Map<string, { product: Product; variant: ProductVariant }>();
    for (const product of branchProducts) {
      for (const variant of product.variants) {
        const cleanBarcode = (variant.barcode || '').trim();
        if (cleanBarcode) {
          const barcodeLower = cleanBarcode.toLowerCase();
          if (!byBarcode.has(barcodeLower)) {
            byBarcode.set(barcodeLower, { product, variant });
          }
          if (cleanBarcode.length >= 7) {
            const slice5 = cleanBarcode.slice(2, 7);
            if (!byScaleSlice5.has(slice5)) {
              byScaleSlice5.set(slice5, { product, variant });
            }
          }
        }
        const cleanSku = (variant.sku || '').trim();
        if (cleanSku) {
          const skuLower = cleanSku.toLowerCase();
          if (!bySkuLower.has(skuLower)) {
            bySkuLower.set(skuLower, { product, variant });
          }
        }
        const cleanPlu = (variant.pluCode || '').trim();
        if (cleanPlu) {
          const pluLower = cleanPlu.toLowerCase();
          if (!byPlu.has(pluLower)) {
            byPlu.set(pluLower, { product, variant });
          }
          if (/^\d+$/.test(cleanPlu)) {
            const trimmedKey = String(parseInt(cleanPlu, 10));
            if (!byPlu.has(trimmedKey)) {
              byPlu.set(trimmedKey, { product, variant });
            }
          }
        }
      }
    }
    return { byBarcode, bySkuLower, byPlu, byScaleSlice5 };
  }, [branchProducts]);

  // FEFO Batches & In-Stock Serials for current branch / active warehouse
  const branchBatchesByVariant = useMemo(() => {
    const map = new Map<string, typeof productBatches>();
    const whId = activeWarehouse?.id;
    for (const b of productBatches) {
      if (b.branchId !== currentBranch.id || b.qty <= 0) continue;
      if (whId && b.warehouseId && b.warehouseId !== whId) continue;
      const list = map.get(b.variantId) || [];
      list.push(b);
      map.set(b.variantId, list);
    }
    for (const [key, list] of map.entries()) {
      list.sort((a, b) => (a.expiryDate || '9999-12-31').localeCompare(b.expiryDate || '9999-12-31'));
      map.set(key, list);
    }
    return map;
  }, [activeWarehouse?.id, currentBranch.id, productBatches]);

  const branchInStockSerialsByVariant = useMemo(() => {
    const map = new Map<string, typeof serialRecords>();
    for (const s of serialRecords) {
      if (s.branchId !== currentBranch.id || s.status !== 'in_stock') continue;
      const list = map.get(s.variantId) || [];
      list.push(s);
      map.set(s.variantId, list);
    }
    return map;
  }, [currentBranch.id, serialRecords]);

  // Pinned branch favorites + auto-ranked best sellers for quick strip
  const favoriteVariantIds = useMemo(
    () => new Set(currentTenant.settings.posFavoriteVariantIdsByBranch?.[currentBranch.id] || []),
    [currentBranch.id, currentTenant.settings.posFavoriteVariantIdsByBranch]
  );

  const toggleFavoriteVariant = (variantId: string) => {
    const currentList = currentTenant.settings.posFavoriteVariantIdsByBranch?.[currentBranch.id] || [];
    const nextList = currentList.includes(variantId)
      ? currentList.filter((id) => id !== variantId)
      : [variantId, ...currentList];
    updateTenantSettings({
      ...currentTenant,
      settings: {
        ...currentTenant.settings,
        posFavoriteVariantIdsByBranch: {
          ...(currentTenant.settings.posFavoriteVariantIdsByBranch || {}),
          [currentBranch.id]: nextList,
        },
      },
    });
  };

  const showQuickShortcuts = currentTenant.settings.posShowQuickShortcuts !== false;

  const quickStripVariants = useMemo(() => {
    if (!showQuickShortcuts) return [];
    const variantById = new Map<string, { product: Product; variant: ProductVariant }>();
    for (const product of branchProducts) {
      for (const variant of product.variants) {
        variantById.set(variant.id, { product, variant });
      }
    }
    const result: Array<{ product: Product; variant: ProductVariant; isPinned: boolean }> = [];
    const seen = new Set<string>();

    for (const favId of favoriteVariantIds) {
      const entry = variantById.get(favId);
      if (entry && !seen.has(favId)) {
        seen.add(favId);
        result.push({ ...entry, isPinned: true });
      }
    }

    if (result.length < 10) {
      const salesCountByVariant = new Map<string, number>();
      for (const inv of invoices) {
        if (inv.branchId !== currentBranch.id || inv.type !== 'sale' || inv.status !== 'completed') continue;
        for (const it of inv.items) {
          salesCountByVariant.set(it.variantId, (salesCountByVariant.get(it.variantId) || 0) + Number(it.qty || 0));
        }
      }
      const ranked = Array.from(salesCountByVariant.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([vId]) => variantById.get(vId))
        .filter((x): x is { product: Product; variant: ProductVariant } => Boolean(x));

      for (const entry of ranked) {
        if (result.length >= 10) break;
        if (seen.has(entry.variant.id)) continue;
        seen.add(entry.variant.id);
        result.push({ ...entry, isPinned: false });
      }
    }

    return result.slice(0, 10);
  }, [branchProducts, currentBranch.id, favoriteVariantIds, invoices, showQuickShortcuts]);

  // Hydrate active POS cart draft from scoped localStorage per tenant/user/branch
  useEffect(() => {
    if (cartDraftHydratedKeyRef.current === cartDraftKey) return;
    if (branchProducts.length === 0) return;
    cartDraftHydratedKeyRef.current = cartDraftKey;
    const saved = readStorageJson<PersistedCartDraft | null>(cartDraftKey, null);
    if (!saved || !Array.isArray(saved.items) || saved.items.length === 0) {
      setCart([]);
      setDiscountInput('');
      setDiscountMode('amount');
      setAppliedOfferEntries([]);
      return;
    }
    const hydrated: CartLine[] = [];
    for (const item of saved.items) {
      const prod = branchProducts.find((p) => p.id === item.productId);
      const variant = prod?.variants.find((v) => v.id === item.variantId);
      if (prod && variant && Number(item.qty) > 0) {
        hydrated.push({
          product: prod,
          variant,
          qty: Number(item.qty),
          batchId: item.batchId,
          serialIds: Array.isArray(item.serialIds) ? item.serialIds : undefined,
        });
      }
    }
    setCart(hydrated);
    setDiscountMode(saved.discountMode === 'percent' ? 'percent' : 'amount');
    setDiscountInput(typeof saved.discountInput === 'string' ? saved.discountInput : '');
    setAppliedOfferEntries([]);
  }, [branchProducts, cartDraftKey]);

  // Consume quotation draft forwarded from QuotationsView ("إرسال للـ POS" / "تقسيط")
  const pendingQuoteDraftKey = useMemo(
    () => buildScopedStorageKey('pos_pending_quote_draft', currentTenant.id, currentBranch.id),
    [currentBranch.id, currentTenant.id]
  );
  useEffect(() => {
    if (branchProducts.length === 0) return;
    const pending = readStorageJson<PendingQuoteDraft | null>(pendingQuoteDraftKey, null);
    if (!pending || !Array.isArray(pending.items) || pending.items.length === 0) return;
    removeStorageKey(pendingQuoteDraftKey);
    const nextLines: CartLine[] = [];
    for (const item of pending.items) {
      const prod = branchProducts.find((p) => p.id === item.productId);
      const variant = prod?.variants.find((v) => v.id === item.variantId) || prod?.variants[0];
      if (prod && variant && Number(item.qty) > 0) {
        const defaultBatch = branchBatchesByVariant.get(variant.id)?.[0];
        nextLines.push({
          product: prod,
          variant,
          qty: Number(item.qty),
          batchId: defaultBatch?.id,
        });
      }
    }
    if (nextLines.length === 0) return;
    setCart(nextLines);
    setAppliedOfferEntries([]);
    if (pending.customerId) setSelectedCustomerId(pending.customerId);
    setDiscountMode('amount');
    setDiscountInput(Number(pending.discount || 0) > 0 ? String(pending.discount) : '');
    if (pending.notes) setInvoiceNotes(pending.notes);
    if (pending.openInstallment && currentTenant.settings.installmentsEnabled) {
      setShowInstallmentModal(true);
    }
    notifyToast('success', `تم تحميل أصناف عرض السعر ${pending.quoteNumber} في سلة البيع.`);
  }, [
    branchBatchesByVariant,
    branchProducts,
    currentTenant.settings.installmentsEnabled,
    notifyToast,
    pendingQuoteDraftKey,
  ]);

  // Auto-save active cart draft whenever cart or discount changes
  useEffect(() => {
    if (cartDraftHydratedKeyRef.current !== cartDraftKey) return;
    if (cart.length === 0) {
      removeStorageKey(cartDraftKey);
      return;
    }
    writeStorageJson<PersistedCartDraft>(cartDraftKey, {
      items: cart.map((l) => ({
        productId: l.product.id,
        variantId: l.variant.id,
        qty: l.qty,
        ...(l.batchId ? { batchId: l.batchId } : {}),
        ...(l.serialIds?.length ? { serialIds: l.serialIds } : {}),
      })),
      discountInput,
      discountMode,
    });
  }, [cart, cartDraftKey, discountInput, discountMode]);

  // Automatically remove stuck offer/combo discounts when linked items leave the cart
  useEffect(() => {
    if (appliedOfferEntries.length === 0) return;
    if (cart.length === 0) {
      setAppliedOfferEntries([]);
      setDiscountInput('');
      setDiscountMode('amount');
      return;
    }
    const cartProductIds = new Set(cart.map((l) => l.product.id));
    const removed = appliedOfferEntries.filter(
      (entry) => !entry.productIds.some((pid) => cartProductIds.has(pid))
    );
    if (removed.length === 0) return;
    const removedAmount = removed.reduce((sum, e) => sum + e.amount, 0);
    setAppliedOfferEntries((prev) =>
      prev.filter((entry) => entry.productIds.some((pid) => cartProductIds.has(pid)))
    );
    setDiscountInput((prev) => {
      const currentVal = parseFloat(prev) || 0;
      const nextVal = Math.max(0, Number((currentVal - removedAmount).toFixed(currentTenant.settings.decimals)));
      return nextVal > 0 ? String(nextVal) : '';
    });
  }, [appliedOfferEntries, cart, currentTenant.settings.decimals]);

  // Cleanup undo timer on unmount
  useEffect(() => {
    return () => {
      if (undoClearTimerRef.current !== null) {
        window.clearTimeout(undoClearTimerRef.current);
      }
    };
  }, []);

  // Parent & active subcategory tabs logic
  const parentCategories = useMemo(() => categories.filter((c) => !c.parentId), [categories]);

  const activeParentId = useMemo(() => {
    if (selectedCategoryId === 'all') return 'all';
    const current = categories.find((c) => c.id === selectedCategoryId);
    if (!current) return 'all';
    return current.parentId || current.id;
  }, [categories, selectedCategoryId]);

  const activeSubCategories = useMemo(() => {
    if (activeParentId === 'all') return [];
    return categories.filter((c) => c.parentId === activeParentId);
  }, [activeParentId, categories]);

  // Category tree filtering (including child categories)
  const filteredProducts = useMemo(() => {
    const q = barcodeQuery.trim().toLowerCase();
    const childCatIds =
      selectedCategoryId === 'all'
        ? []
        : categories.filter((c) => c.parentId === selectedCategoryId).map((c) => c.id);

    return branchProducts.filter((p) => {
      const catMatch =
        selectedCategoryId === 'all' || p.categoryId === selectedCategoryId || childCatIds.includes(p.categoryId);
      if (!catMatch) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.variants.some(
          (v) =>
            (v.barcode || '').toLowerCase().includes(q) ||
            (v.sku || '').toLowerCase().includes(q) ||
            (isMultiUnitEnabled(currentTenant.settings) &&
              Array.isArray(v.variantUnits) &&
              v.variantUnits.some((vu) => vu.barcode && vu.barcode.toLowerCase().includes(q)))
        )
      );
    });
  }, [barcodeQuery, branchProducts, categories, currentTenant.settings, selectedCategoryId]);

  useEffect(() => {
    setVisibleVariantLimit(POS_GRID_PAGE_SIZE);
  }, [barcodeQuery, currentBranch.id, selectedCategoryId]);

  const flattenedVariants = useMemo(
    () =>
      filteredProducts.flatMap((product) =>
        product.variants.map((variant) => ({ product, variant }))
      ),
    [filteredProducts]
  );

  const displayedVariants = useMemo(() => {
    const cap = barcodeQuery.trim() ? Math.max(visibleVariantLimit, 120) : visibleVariantLimit;
    return flattenedVariants.slice(0, cap);
  }, [barcodeQuery, flattenedVariants, visibleVariantLimit]);

  const cartQtyByVariantId = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of cart) {
      map.set(line.variant.id, roundStockQty((map.get(line.variant.id) || 0) + line.qty));
    }
    return map;
  }, [cart]);

  const subtotal = useMemo(
    () =>
      Number(
        cart
          .reduce((sum, line) => sum + getCartLineUnitPrice(line) * line.qty, 0)
          .toFixed(currentTenant.settings.decimals)
      ),
    [cart, currentTenant.settings.decimals]
  );
  const totalCartItems = useMemo(
    () => Number(cart.reduce((sum, l) => sum + l.qty, 0).toFixed(3)),
    [cart]
  );
  const canDiscount = can('pos.discount');
  const canScale = can('pos.scale');
  const allowNegativeStock = Boolean(currentTenant.settings.allowNegativeStock);

  const handleDiscountInputChange = (raw: string) => {
    // Normalize Arabic/Persian digits and decimal commas to English digits and dot
    const normalized = raw
      .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
      .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
      .replace(/[٫,]/g, '.')
      .replace(/[^\d.]/g, '');

    if (!normalized) {
      setDiscountInput('');
      setAppliedOfferEntries([]);
      return;
    }

    // Keep only the first decimal point
    const dotIdx = normalized.indexOf('.');
    let cleaned =
      dotIdx === -1
        ? normalized
        : `${normalized.slice(0, dotIdx)}.${normalized.slice(dotIdx + 1).replace(/\./g, '')}`;

    // If user starts typing with ".", prefix with "0."
    if (cleaned.startsWith('.')) {
      cleaned = `0${cleaned}`;
    }

    // Restrict fractional digits to configured currency decimals (min 3 for fils/halala precision)
    const maxDecimals = Math.max(2, currentTenant.settings.decimals);
    if (cleaned.includes('.')) {
      const [intPart, decPart] = cleaned.split('.');
      cleaned = `${intPart}.${decPart.slice(0, maxDecimals)}`;
    } else if (cleaned.length > 1 && cleaned.startsWith('0')) {
      // Collapse extra leading integer zeros like "005" -> "05" -> "5" while preserving single "0"
      cleaned = cleaned.replace(/^0+(?=\d)/, '');
    }

    setDiscountInput(cleaned);
  };

  const numericDiscountInput = useMemo(() => {
    const parsed = parseFloat(discountInput);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }, [discountInput]);

  const effectiveDiscount = useMemo(() => {
    if (!canDiscount || subtotal <= 0) return 0;
    const raw =
      discountMode === 'percent'
        ? (subtotal * Math.min(100, Math.max(0, numericDiscountInput))) / 100
        : Math.max(0, numericDiscountInput);
    return Number(Math.min(subtotal, raw).toFixed(currentTenant.settings.decimals));
  }, [canDiscount, currentTenant.settings.decimals, discountMode, numericDiscountInput, subtotal]);

  const effectiveTaxRate = getEffectiveTaxRate(currentTenant.settings);
  const taxableBase = Math.max(0, Number((subtotal - effectiveDiscount).toFixed(currentTenant.settings.decimals)));
  const tax = Number(((taxableBase * effectiveTaxRate) / 100).toFixed(currentTenant.settings.decimals));
  const netTotal = Number((taxableBase + tax).toFixed(currentTenant.settings.decimals));

  // Broadcast live cart & completed-sale state to standalone ?customerDisplay=1 screen
  useEffect(() => {
    const isCompleted = cart.length === 0 && Boolean(lastCompletedSale);
    publishCustomerDisplay({
      tenantName: currentTenant.name,
      branchName: currentBranch.name,
      logoDataUrl: currentTenant.settings.logoDataUrl,
      currency: currentTenant.settings.currency,
      decimals: currentTenant.settings.decimals,
      status: cart.length > 0 ? 'active' : isCompleted ? 'completed' : 'idle',
      items: cart.map((l) => ({
        id: getCartLineKey(l),
        name: `${l.product.name} (${l.variant.name}${l.unitName ? ` - ${l.unitName}` : ''})`,
        qty: l.qty,
        unitPrice: getCartLineUnitPrice(l),
        lineTotal: Number((getCartLineUnitPrice(l) * l.qty).toFixed(currentTenant.settings.decimals)),
        imageUrl: normalizeProductImages(l.product)[0] || '',
      })),
      subtotal,
      discount: effectiveDiscount,
      tax,
      taxRate: effectiveTaxRate,
      netTotal: isCompleted && lastCompletedSale ? lastCompletedSale.invoice.netTotal : netTotal,
      change: isCompleted && lastCompletedSale ? lastCompletedSale.changeDue : undefined,
      invoiceNumber: isCompleted && lastCompletedSale ? lastCompletedSale.invoice.invoiceNumber : undefined,
      updatedAt: Date.now(),
    });
  }, [
    cart,
    currentBranch.name,
    currentTenant.name,
    currentTenant.settings.currency,
    currentTenant.settings.decimals,
    currentTenant.settings.logoDataUrl,
    effectiveDiscount,
    effectiveTaxRate,
    lastCompletedSale,
    netTotal,
    subtotal,
    tax,
  ]);

  useEffect(() => {
    setSelectedPrintFormat(resolveEffectivePrintFormat(currentTenant.settings, invoiceCategory));
  }, [currentTenant.settings, invoiceCategory]);

  useEffect(() => {
    if (!isMultiInvoiceMode && invoiceCategory !== 'cash') {
      setInvoiceCategory('cash');
    }
  }, [invoiceCategory, isMultiInvoiceMode]);

  useEffect(() => {
    if (!selectedCustomerId) return;
    const cust = customers.find((c) => c.id === selectedCustomerId);
    if (cust?.salesRepId) {
      setSelectedSalesRepId(cust.salesRepId);
    }
  }, [customers, selectedCustomerId]);

  // Auto-fill first payment method with Net Total whenever cart total changes
  useEffect(() => {
    if (nonCreditActiveMethods.length === 0) return;
    const primaryId = nonCreditActiveMethods[0].id;
    if (netTotal <= 0) {
      setPaymentAmounts({});
      setCashTendered('');
      return;
    }
    setPaymentAmounts({ [primaryId]: netTotal });
    setCashTendered(String(netTotal.toFixed(currentTenant.settings.decimals)));
  }, [netTotal, nonCreditActiveMethods, currentTenant.settings.decimals]);

  // Smart Multi-Payment Auto-Rebalancing!
  const handlePaymentInput = (methodId: string, rawVal: string) => {
    const val = Math.max(0, parseFloat(rawVal) || 0);
    if (nonCreditActiveMethods.length === 0) return;
    const primaryId = nonCreditActiveMethods[0].id;

    if (methodId === primaryId) {
      setPaymentAmounts((prev) => ({ ...prev, [primaryId]: val }));
      return;
    }

    const otherSecondarySum = nonCreditActiveMethods
      .filter((m) => m.id !== primaryId && m.id !== methodId)
      .reduce((sum, m) => sum + (paymentAmounts[m.id] || 0), 0);

    const cappedVal = Math.min(val, Math.max(0, netTotal - otherSecondarySum));
    const remainingForPrimary = Math.max(
      0,
      Number((netTotal - otherSecondarySum - cappedVal).toFixed(currentTenant.settings.decimals))
    );

    setPaymentAmounts((prev) => ({
      ...prev,
      [methodId]: cappedVal,
      [primaryId]: remainingForPrimary,
    }));
  };

  const handleSelectPrimaryMethod = (methodId: string) => {
    setPaymentAmounts({ [methodId]: netTotal });
  };

  const updateScaleWeight = (w: number) => {
    const clean = Math.max(0, Number(w.toFixed(3)));
    setScaleWeight(clean);
    setScaleWeightInput(clean.toFixed(3));
  };

  const connectSerialScale = async () => {
    if (!canScale) {
      notifyToast('error', 'ليس لديك صلاحية استخدام الميزان الإلكتروني.');
      return;
    }
    const navSerial = (navigator as Navigator & {
      serial?: { requestPort: () => Promise<{ open: (opts: { baudRate: number }) => Promise<void>; close: () => Promise<void>; readable?: ReadableStream<Uint8Array> }> };
    }).serial;
    if (!navSerial) {
      notifyToast('info', 'منفذ Serial غير متاح في هذا المتصفح — يمكنك إدخال الوزن يدوياً أو مسح باركود الميزان.');
      return;
    }
    try {
      const port = await navSerial.requestPort();
      await port.open({ baudRate: 9600 });
      serialPortRef.current = port;
      setScaleSerialConnected(true);
      notifyToast('success', 'تم ربط الميزان الإلكتروني بنجاح.');
      if (port.readable) {
        const reader = port.readable.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        (async () => {
          try {
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              const lines = buffer.split(/\r?\n/);
              buffer = lines.pop() || '';
              for (const line of lines) {
                const match = line.match(/([0-9]+(?:\.[0-9]+)?)/);
                if (match) {
                  const parsed = parseFloat(match[1]);
                  if (!Number.isNaN(parsed) && parsed >= 0) {
                    updateScaleWeight(parsed);
                  }
                }
              }
            }
          } catch {
            // port closed
          } finally {
            reader.releaseLock();
            setScaleSerialConnected(false);
          }
        })();
      }
    } catch {
      notifyToast('warning', 'لم يتم اختيار منفذ ميزان.');
    }
  };

  const addToCart = (
    product: Product,
    variant: ProductVariant,
    explicitQty?: number,
    preferredUnit?: VariantUnit | null
  ) => {
    const useScaleQty =
      explicitQty !== undefined
        ? explicitQty
        : variant.isWeighable && canScale && scaleAutoApply && scaleWeight > 0
        ? scaleWeight
        : 1;
    const qtyToAdd = Number(Math.max(0.001, useScaleQty).toFixed(3));
    const stockable = isProductStockable(product);
    const availableStock = getVariantWarehouseStock(variant, activeWarehouse?.id, currentBranch.id, warehouses);
    const multiEnabled = isMultiUnitEnabled(currentTenant.settings);
    const effUnits = getEffectiveVariantUnits(variant, currentTenant.settings);
    const selectedVu =
      preferredUnit && multiEnabled
        ? effUnits.find((vu) => vu.id === preferredUnit.id || vu.unitId === preferredUnit.unitId) || effUnits[0]
        : effUnits[0];
    const unitId = selectedVu?.unitId || variant.unitId;
    const unitCf = selectedVu?.conversionFactor || 1;
    const unitName = units.find((u) => u.id === unitId)?.shortName || units.find((u) => u.id === unitId)?.name || 'حبة';
    const unitPrice = resolveVariantUnitPrice(variant, selectedVu, Math.max(2, currentTenant.settings.decimals));
    const unitCost = resolveVariantUnitCost(variant, selectedVu, 4);

    const existingBaseQtyInCart = cart
      .filter((l) => l.variant.id === variant.id)
      .reduce((s, l) => s + convertQtyToBase(l.qty, getCartLineCf(l)), 0);
    const addedBaseQty = convertQtyToBase(qtyToAdd, unitCf);

    if (stockable && !allowNegativeStock && roundStockQty(existingBaseQtyInCart + addedBaseQty) > availableStock + 0.0001) {
      notifyToast(
        'warning',
        `الكمية غير متوفرة في ${activeWarehouse?.name || currentBranch.name} (المتوفر: ${availableStock}). يمكنك تمكين البيع بالسالب من الإعدادات.`
      );
      return;
    }

    const lineKey = `${variant.id}::${unitId}`;
    const defaultFefoBatch = stockable ? branchBatchesByVariant.get(variant.id)?.[0] : undefined;
    setCart((prev) => {
      const idx = prev.findIndex((l) => getCartLineKey(l) === lineKey);
      if (idx >= 0) {
        return prev.map((l, i) =>
          i === idx ? { ...l, qty: Number((l.qty + qtyToAdd).toFixed(3)) } : l
        );
      }
      return [
        ...prev,
        {
          product,
          variant,
          qty: qtyToAdd,
          unitId,
          variantUnitId: selectedVu?.isBase ? undefined : selectedVu?.id,
          unitName,
          conversionFactor: unitCf,
          unitPrice,
          unitCost,
          ...(defaultFefoBatch ? { batchId: defaultFefoBatch.id } : {}),
        },
      ];
    });

    // Trigger soft flash highlight & smooth auto-scroll inside the cart panel
    setLastAddedVariantId(lineKey);
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
    }
    flashTimerRef.current = window.setTimeout(() => {
      setLastAddedVariantId((cur) => (cur === lineKey ? null : cur));
      flashTimerRef.current = null;
    }, 1800);
  };

  useEffect(() => {
    if (!lastAddedVariantId) return;
    const container = cartScrollRef.current;
    const el = cartItemRefs.current[lastAddedVariantId];
    if (container && el) {
      const itemTop = el.offsetTop;
      const itemBottom = itemTop + el.offsetHeight;
      if (itemTop < container.scrollTop) {
        container.scrollTo({ top: itemTop, behavior: 'smooth' });
      } else if (itemBottom > container.scrollTop + container.clientHeight) {
        container.scrollTo({ top: itemBottom - container.clientHeight, behavior: 'smooth' });
      }
    }
  }, [lastAddedVariantId, cart.length]);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
      }
    };
  }, []);

  const parseScaleBarcode = (code: string): { product: Product; variant: ProductVariant; weightKg: number } | null => {
    const parsed = parseEan13ScaleBarcode(code, currentTenant.settings.scaleBarcodePrefixes);
    if (!parsed) return null;
    const { pluRaw, pluTrim, weightKg } = parsed;

    const indexed =
      variantLookupIndex.byPlu.get(pluRaw) ||
      variantLookupIndex.byPlu.get(pluTrim) ||
      variantLookupIndex.byScaleSlice5.get(pluRaw);
    if (indexed) {
      return { ...indexed, weightKg };
    }

    const pluLower = pluRaw.toLowerCase();
    for (const p of branchProducts) {
      const v = p.variants.find((vr) => vr.sku.toLowerCase().includes(pluLower));
      if (v) return { product: p, variant: v, weightKg };
    }
    return null;
  };

  const lookupAndAddBarcode = (rawCode: string): boolean => {
    const code = rawCode.trim();
    if (!code) return false;

    // 1. Check EAN-13 Scale Barcode (PP IIIII WWWWW C)
    const scaleMatch = parseScaleBarcode(code);
    if (scaleMatch) {
      if (!canScale) {
        notifyToast('error', 'ليس لديك صلاحية استخدام باركود الميزان الإلكتروني.');
        return false;
      }
      addToCart(scaleMatch.product, scaleMatch.variant, scaleMatch.weightKg);
      updateScaleWeight(scaleMatch.weightKg);
      notifyToast(
        'success',
        `تمت قراءة الميزان: ${scaleMatch.product.name} (${scaleMatch.weightKg.toFixed(3)} كجم)`
      );
      return true;
    }

    // 2. P9-B: Search variant_units.barcode first when multi-unit is enabled, then base variant barcode
    if (isMultiUnitEnabled(currentTenant.settings)) {
      const vuHit = findVariantByBarcodeWithUnits(branchProducts, code, currentTenant.settings);
      if (vuHit && vuHit.matchedAdditionalUnit && vuHit.variantUnit) {
        addToCart(vuHit.product, vuHit.variant, undefined, vuHit.variantUnit);
        const unitLabel = units.find((u) => u.id === vuHit.variantUnit?.unitId)?.shortName || '';
        notifyToast('success', `تمت إضافة: ${vuHit.product.name}${unitLabel ? ` (${unitLabel})` : ''}`);
        return true;
      }
    }

    // 3. O(1) Standard Variant Barcode / Variant SKU / PLU Lookup (trimmed, case-insensitive)
    const normalizedCode = code.toLowerCase();
    const numericPluKey = /^\d+$/.test(code) ? String(parseInt(code, 10)) : '';
    const found =
      variantLookupIndex.byBarcode.get(normalizedCode) ||
      variantLookupIndex.bySkuLower.get(normalizedCode) ||
      variantLookupIndex.byPlu.get(normalizedCode) ||
      (numericPluKey ? variantLookupIndex.byPlu.get(numericPluKey) : undefined);
    if (found) {
      addToCart(found.product, found.variant);
      notifyToast('success', `تمت إضافة: ${found.product.name}`);
      return true;
    }
    notifyToast('warning', `لم يتم العثور على منتج بهذا الباركود "${code}" في هذا الفرع.`);
    return false;
  };

  const handleBarcodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const matched = lookupAndAddBarcode(barcodeQuery);
    if (matched) {
      setBarcodeQuery('');
    }
  };

  const effectiveCategory: InvoiceCategory = isMultiInvoiceMode ? invoiceCategory : 'cash';
  const effectivePrintFormat = resolveEffectivePrintFormat(
    currentTenant.settings,
    effectiveCategory,
    selectedPrintFormat
  );
  const selectedCheckoutCustomer = customers.find((c) => c.id === selectedCustomerId);
  const effectiveSalesRepId =
    selectedSalesRepId ||
    (isSystemCashCustomer(selectedCheckoutCustomer) ? '' : selectedCheckoutCustomer?.salesRepId || '');
  const requiresCustomerAndRep =
    effectiveCategory === 'credit' || effectiveCategory === 'cash_under_collection';
  const missingCustomerForCategory =
    requiresCustomerAndRep && (!selectedCustomerId || isSystemCashCustomer(selectedCheckoutCustomer));
  const missingSalesRepForCategory = requiresCustomerAndRep && !effectiveSalesRepId;
  const missingPartyMessage = missingCustomerForCategory && missingSalesRepForCategory
    ? 'يجب اختيار العميل والمندوب المسؤول قبل اعتماد أو طباعة الفاتورة.'
    : missingCustomerForCategory
    ? effectiveCategory === 'credit'
      ? 'الفاتورة الآجلة تتطلب اختيار عميل معرف أولاً.'
      : 'فاتورة نقدية تحت التحصيل تتطلب اختيار عميل معرف أولاً.'
    : missingSalesRepForCategory
    ? effectiveCategory === 'credit'
      ? 'الفاتورة الآجلة تتطلب اختيار المندوب المسؤول أولاً.'
      : 'فاتورة نقدية تحت التحصيل تتطلب اختيار المندوب المسؤول أولاً.'
    : '';

  const totalPaid = Object.values(paymentAmounts).reduce((a, b) => a + (b || 0), 0);
  const cashMethod = nonCreditActiveMethods.find((pm) => pm.type === 'cash');
  const cashAllocated = effectiveCategory === 'cash' && cashMethod ? paymentAmounts[cashMethod.id] || 0 : 0;
  const parsedTendered = parseFloat(cashTendered) || 0;
  const changeDue = cashAllocated > 0 && parsedTendered > cashAllocated ? parsedTendered - cashAllocated : 0;

  const installmentPreview = useMemo(() => {
    if (!installmentsEnabled || !showInstallmentModal) return null;
    const dp = parseFloat(instDownPayment) || 0;
    const cnt = parseInt(instCount, 10) || 0;
    const amt = parseFloat(instAmount) || 0;
    return buildInstallmentSchedule({
      totalAmount: netTotal,
      downPayment: dp,
      count: cnt,
      installmentAmount: amt,
      firstDueDate: instFirstDueDate,
      decimals: currentTenant.settings.decimals,
    });
  }, [
    currentTenant.settings.decimals,
    instAmount,
    instCount,
    instDownPayment,
    instFirstDueDate,
    installmentsEnabled,
    netTotal,
    showInstallmentModal,
  ]);

  const openCheckoutModal = () => {
    if (cart.length === 0) {
      notifyToast('warning', 'السلة فارغة.');
      return;
    }
    if (nonCreditActiveMethods.length > 0 && Math.abs(totalPaid - netTotal) > 0.01) {
      setPaymentAmounts({ [nonCreditActiveMethods[0].id]: netTotal });
    }
    setSelectedPrintFormat(resolveEffectivePrintFormat(currentTenant.settings, invoiceCategory));
    setCashTendered(String(netTotal.toFixed(currentTenant.settings.decimals)));
    setShowCheckoutModal(true);
  };

  const openInstallmentModal = () => {
    if (!installmentsEnabled) return;
    if (cart.length === 0) {
      notifyToast('warning', 'السلة فارغة.');
      return;
    }
    if (!activeShift) {
      notifyToast('error', 'لا يمكن البيع قبل فتح وردية.');
      return;
    }
    if (!instDownPaymentMethodId && nonCreditActiveMethods.length > 0) {
      setInstDownPaymentMethodId(nonCreditActiveMethods[0].id);
    }
    const dp = parseFloat(instDownPayment) || 0;
    const cnt = Math.max(1, parseInt(instCount, 10) || 12);
    const rem = Math.max(0, netTotal - dp);
    if ((!instAmount || Number(instAmount) <= 0) && rem > 0) {
      setInstAmount(String(roundMoney(rem / cnt, currentTenant.settings.decimals)));
    }
    setShowInstallmentModal(true);
  };

  const buildInvoiceItemsFromCart = (): InvoiceItem[] =>
    cart.map((line) => {
      const chosenBatch = line.batchId ? productBatches.find((b) => b.id === line.batchId) : undefined;
      const chosenSerials =
        line.serialIds && line.serialIds.length > 0
          ? serialRecords.filter((s) => line.serialIds?.includes(s.id))
          : [];
      const lineUnitId = line.unitId || line.variant.unitId;
      const lineUnitCf = getCartLineCf(line);
      const lineUnitPrice = getCartLineUnitPrice(line);
      const lineUnitCost = getCartLineUnitCost(line);
      const lineUnitName =
        line.unitName || units.find((u) => u.id === lineUnitId)?.shortName || 'حبة';
      const qtyBase = convertQtyToBase(line.qty, lineUnitCf);
      return {
        productId: line.product.id,
        variantId: line.variant.id,
        productName: line.product.name,
        productNameEn: line.product.nameEn || undefined,
        variantName: line.variant.name,
        unitId: lineUnitId,
        ...(line.variantUnitId ? { variantUnitId: line.variantUnitId } : {}),
        unitName: lineUnitName,
        conversionFactor: lineUnitCf,
        qtyBase,
        barcode: line.variant.barcode,
        qty: line.qty,
        unitPrice: lineUnitPrice,
        cost: lineUnitCost,
        isStockable: isProductStockable(line.product),
        lineTotal: Number((lineUnitPrice * line.qty).toFixed(currentTenant.settings.decimals)),
        ...(chosenBatch ? { batchId: chosenBatch.id, batchNumber: chosenBatch.batchNumber } : {}),
        ...(chosenSerials.length > 0
          ? {
              serialIds: chosenSerials.map((s) => s.id),
              serialNumbers: chosenSerials.map((s) => s.serialNumber),
            }
          : {}),
      };
    });

  const executeSaleCompletion = async (opts: {
    category: InvoiceCategory;
    payments: InvoicePayment[];
    printFormat: InvoicePrintFormat;
    changeDue: number;
    dueDate?: string;
  }) => {
    if (isSubmittingSale || !activeShift || cart.length === 0) return;

    const items = buildInvoiceItemsFromCart();
    const rawCust = customers.find((c) => c.id === selectedCustomerId);
    const cust = rawCust || (opts.category === 'cash' ? cashCustomer : undefined);
    const effectiveRepId =
      selectedSalesRepId || (isSystemCashCustomer(rawCust) ? '' : rawCust?.salesRepId || '');
    const repObj = effectiveRepId ? salesReps.find((r) => r.id === effectiveRepId) : undefined;
    const branchPrefix = currentBranch.code.split('-')[0];
    const isDualOffline = !isOnline && !currentTenant.settings.offlineSingleInvoiceNumber;
    const existingBranchNums = invoices
      .filter((i) => i.branchId === currentBranch.id)
      .flatMap((i) => [i.invoiceNumber, i.offlineInvoiceNumber || ''])
      .filter(Boolean);
    const { invoiceNumber: invNum, isConfiguredRule } = buildConfiguredOrSequentialInvoiceNumber({
      tenantSettings: currentTenant.settings,
      type: 'sale',
      invoiceCategory: opts.category,
      branchPrefix,
      existingBranchNums,
      existingAllNums: invoices.map((i) => i.invoiceNumber),
      isOfflineDual: isDualOffline,
    });

    setIsSubmittingSale(true);
    try {
      const created = await completeInvoice({
        branchId: currentBranch.id,
        warehouseId: activeWarehouse?.id,
        warehouseName: activeWarehouse?.name,
        shiftId: activeShift.id,
        userId: currentUser.id,
        userName: currentUser.name,
        customerId: cust?.id || null,
        customerName: cust?.name || null,
        salesRepId: repObj?.id || (effectiveRepId || undefined),
        salesRepName:
          repObj?.name || (isSystemCashCustomer(rawCust) ? undefined : rawCust?.salesRepName) || undefined,
        invoiceNumber: invNum,
        autoAssignNumber: isConfiguredRule,
        ...(isDualOffline ? { offlineInvoiceNumber: invNum } : {}),
        type: 'sale',
        invoiceCategory: opts.category,
        printFormat: opts.printFormat,
        collectionStatus: opts.category === 'cash' ? 'collected' : 'pending',
        collectedAmount: opts.category === 'cash' ? netTotal : 0,
        collectedAt: opts.category === 'cash' ? new Date().toISOString() : undefined,
        dueDate: opts.dueDate,
        invoiceNotes: invoiceNotes.trim() || undefined,
        invoiceNotesEn: invoiceNotesEn.trim() || undefined,
        status: 'completed',
        subtotal,
        discount: effectiveDiscount,
        tax,
        netTotal,
        items,
        payments: opts.payments,
      });

      if (created) {
        setShowCheckoutModal(false);
        setReceiptInvoice(created);
        setLastCompletedSale({ invoice: created, changeDue: opts.changeDue });
        setCart([]);
        setAppliedOfferEntries([]);
        setClearedCartSnapshot(null);
        setDiscountInput('');
        setDiscountMode('amount');
        setSelectedCustomerId('');
        setSelectedSalesRepId('');
        setInvoiceCategory('cash');
        setCreditDueDate('');
        setInvoiceNotes('');
        setInvoiceNotesEn('');
        setPosMobilePane('products');
        removeStorageKey(cartDraftKey);
      }
    } finally {
      setIsSubmittingSale(false);
    }
  };

  const quickCardMethod = useMemo(
    () =>
      nonCreditActiveMethods.find((m) => m.type !== 'cash') || null,
    [nonCreditActiveMethods]
  );

  const handleQuickPay = async (mode: 'cash' | 'card') => {
    if (isSubmittingSale) return;
    if (!activeShift) {
      notifyToast('error', 'لا يمكن البيع قبل فتح وردية.');
      return;
    }
    if (cart.length === 0) {
      notifyToast('warning', 'السلة فارغة.');
      return;
    }
    const targetMethod =
      mode === 'cash'
        ? cashMethod || nonCreditActiveMethods[0]
        : quickCardMethod;
    if (!targetMethod) {
      notifyToast('warning', 'طريقة الدفع المختارة غير متاحة.');
      return;
    }
    const fmt = resolveEffectivePrintFormat(currentTenant.settings, 'cash');
    await executeSaleCompletion({
      category: 'cash',
      printFormat: fmt,
      changeDue: 0,
      payments: [
        {
          paymentMethodId: targetMethod.id,
          methodName: targetMethod.name,
          amount: netTotal,
        },
      ],
    });
  };

  const handleCheckout = async () => {
    if (isSubmittingSale) return;
    if (!activeShift) {
      notifyToast('error', 'لا يمكن البيع قبل فتح وردية.');
      return;
    }
    if (cart.length === 0) {
      notifyToast('warning', 'السلة فارغة.');
      return;
    }
    if (requiresCustomerAndRep && (missingCustomerForCategory || missingSalesRepForCategory)) {
      notifyToast('error', missingPartyMessage || 'يرجى اختيار العميل والمندوب المسؤول أولاً.');
      return;
    }
    if (effectiveCategory === 'cash' && Math.abs(totalPaid - netTotal) > 0.01) {
      notifyToast('error', 'إجمالي المدفوعات يجب أن يطابق صافي الفاتورة.');
      return;
    }

    const creditMethod = paymentMethods.find((m) => m.type === 'credit');
    const payments: InvoicePayment[] =
      effectiveCategory === 'credit'
        ? [
            {
              paymentMethodId: creditMethod?.id || 'pm_credit',
              methodName: creditMethod?.name || 'آجل (ذمة عميل)',
              amount: netTotal,
            },
          ]
        : effectiveCategory === 'cash_under_collection'
        ? [
            {
              paymentMethodId: 'pm_under_collection',
              methodName: 'نقدية تحت التحصيل',
              amount: netTotal,
            },
          ]
        : Object.entries(paymentAmounts)
            .filter(([, amt]) => amt > 0)
            .map(([pmId, amt]) => ({
              paymentMethodId: pmId,
              methodName: paymentMethods.find((m) => m.id === pmId)?.name || pmId,
              amount: amt,
            }));

    await executeSaleCompletion({
      category: effectiveCategory,
      printFormat: effectivePrintFormat,
      changeDue,
      dueDate: effectiveCategory === 'credit' && creditDueDate ? creditDueDate : undefined,
      payments,
    });
  };

  const handleInstallmentCheckout = async () => {
    if (isSubmittingSale) return;
    if (!installmentsEnabled) return;
    if (!activeShift) {
      notifyToast('error', 'لا يمكن البيع قبل فتح وردية.');
      return;
    }
    if (cart.length === 0) {
      notifyToast('warning', 'السلة فارغة.');
      return;
    }
    if (!selectedCustomerId) {
      notifyToast('error', 'يرجى اختيار العميل لإصدار فاتورة بالتقسيط.');
      return;
    }
    if (!installmentPreview || !installmentPreview.valid) {
      notifyToast('error', installmentPreview?.error || 'يرجى التحقق من بيانات خطة التقسيط.');
      return;
    }

    const items = buildInvoiceItemsFromCart();

    const creditMethod = paymentMethods.find((m) => m.type === 'credit');
    const dpAmount = roundMoney(parseFloat(instDownPayment) || 0, currentTenant.settings.decimals);
    const dpPm =
      nonCreditActiveMethods.find((m) => m.id === instDownPaymentMethodId) ||
      nonCreditActiveMethods[0];
    const financedRemaining = roundMoney(netTotal - dpAmount, currentTenant.settings.decimals);

    const payments: InvoicePayment[] = [
      ...(dpAmount > 0 && dpPm
        ? [
            {
              paymentMethodId: dpPm.id,
              methodName: `${dpPm.name} (مقدم تقسيط)`,
              amount: dpAmount,
            },
          ]
        : []),
      ...(financedRemaining > 0
        ? [
            {
              paymentMethodId: creditMethod?.id || 'pm_credit',
              methodName: `${creditMethod?.name || 'آجل'} (تقسيط)`,
              amount: financedRemaining,
            },
          ]
        : []),
    ];

    const cust = customers.find((c) => c.id === selectedCustomerId);
    const effectiveRepId = selectedSalesRepId || cust?.salesRepId || '';
    const repObj = effectiveRepId ? salesReps.find((r) => r.id === effectiveRepId) : undefined;
    const branchPrefix = currentBranch.code.split('-')[0];
    const isDualOffline = !isOnline && !currentTenant.settings.offlineSingleInvoiceNumber;
    const existingBranchNums = invoices
      .filter((i) => i.branchId === currentBranch.id)
      .flatMap((i) => [i.invoiceNumber, i.offlineInvoiceNumber || ''])
      .filter(Boolean);
    const { invoiceNumber: invNum, isConfiguredRule } = buildConfiguredOrSequentialInvoiceNumber({
      tenantSettings: currentTenant.settings,
      type: 'sale',
      invoiceCategory: 'credit',
      branchPrefix,
      existingBranchNums,
      existingAllNums: invoices.map((i) => i.invoiceNumber),
      isOfflineDual: isDualOffline,
    });

    setIsSubmittingSale(true);
    try {
      const created = await completeInvoice({
        branchId: currentBranch.id,
        warehouseId: activeWarehouse?.id,
        warehouseName: activeWarehouse?.name,
        shiftId: activeShift.id,
        userId: currentUser.id,
        userName: currentUser.name,
        customerId: cust?.id || null,
        customerName: cust?.name || null,
        salesRepId: repObj?.id || (effectiveRepId || undefined),
        salesRepName: repObj?.name || cust?.salesRepName || undefined,
        invoiceNumber: invNum,
        autoAssignNumber: isConfiguredRule,
        ...(isDualOffline ? { offlineInvoiceNumber: invNum } : {}),
        type: 'sale',
        invoiceCategory: 'cash',
        isInstallment: true,
        printFormat: 'a4',
        collectionStatus:
          dpAmount >= netTotal - 0.001
            ? 'collected'
            : dpAmount > 0
            ? 'partial'
            : 'pending',
        collectedAmount: dpAmount,
        collectedAt: dpAmount > 0 ? new Date().toISOString() : undefined,
        dueDate: installmentPreview.installments[installmentPreview.installments.length - 1]?.dueDate,
        invoiceNotes: invoiceNotes.trim() || undefined,
        invoiceNotesEn: invoiceNotesEn.trim() || undefined,
        status: 'completed',
        subtotal,
        discount: effectiveDiscount,
        tax,
        netTotal,
        items,
        payments,
      });

      if (created) {
        const createdPlan = createInstallmentPlan({
          invoiceId: created.id,
          invoiceOverride: created,
          downPayment: dpAmount,
          downPaymentMethodId: dpPm?.id,
          downPaymentMethodName: dpPm?.name,
          installmentCount: parseInt(instCount, 10) || 1,
          installmentAmount: parseFloat(instAmount) || 0,
          firstDueDate: instFirstDueDate,
          salesRepId: repObj?.id || effectiveRepId || undefined,
          notes: invoiceNotes.trim() || undefined,
          alreadyPaidDownPayment: true,
        });

        setShowInstallmentModal(false);
        if (createdPlan) {
          setCreatedInstallmentPlan(createdPlan);
        } else {
          setReceiptInvoice(created);
        }
        setLastCompletedSale({ invoice: created, changeDue: 0 });
        setCart([]);
        setAppliedOfferEntries([]);
        setClearedCartSnapshot(null);
        setDiscountInput('');
        setDiscountMode('amount');
        setSelectedCustomerId('');
        setSelectedSalesRepId('');
        setInvoiceCategory('cash');
        setCreditDueDate('');
        setInvoiceNotes('');
        setInvoiceNotesEn('');
        setInstDownPayment('0');
        setInstCount('12');
        setInstAmount('');
        setPosMobilePane('products');
        removeStorageKey(cartDraftKey);
      }
    } finally {
      setIsSubmittingSale(false);
    }
  };

  const handleHoldCurrentCart = () => {
    if (!activeShift || cart.length === 0) return;
    const cust = customers.find((c) => c.id === selectedCustomerId);
    holdInvoice({
      branchId: currentBranch.id,
      shiftId: activeShift.id,
      userId: currentUser.id,
      userName: currentUser.name,
      customerId: cust?.id || null,
      customerName: cust?.name || null,
      invoiceNumber: `HOLD-${Math.floor(100 + Math.random() * 900)}`,
      type: 'sale',
      subtotal,
      discount: effectiveDiscount,
      tax,
      netTotal,
      items: cart.map((line) => {
        const lineUnitId = line.unitId || line.variant.unitId;
        const lineCf = getCartLineCf(line);
        const linePrice = getCartLineUnitPrice(line);
        const lineCost = getCartLineUnitCost(line);
        return {
          productId: line.product.id,
          variantId: line.variant.id,
          productName: line.product.name,
          productNameEn: line.product.nameEn || undefined,
          variantName: line.variant.name,
          unitId: lineUnitId,
          ...(line.variantUnitId ? { variantUnitId: line.variantUnitId } : {}),
          unitName: line.unitName || units.find((u) => u.id === lineUnitId)?.shortName || 'حبة',
          conversionFactor: lineCf,
          qtyBase: convertQtyToBase(line.qty, lineCf),
          barcode: line.variant.barcode,
          qty: line.qty,
          unitPrice: linePrice,
          cost: lineCost,
          isStockable: isProductStockable(line.product),
          lineTotal: Number((linePrice * line.qty).toFixed(currentTenant.settings.decimals)),
        };
      }),
      payments: [],
    });
    setCart([]);
    setAppliedOfferEntries([]);
    setDiscountInput('');
    setDiscountMode('amount');
    removeStorageKey(cartDraftKey);
  };

  const handleClearCartWithUndo = () => {
    if (cart.length === 0) return;
    setClearedCartSnapshot({
      cart,
      discountInput,
      discountMode,
      appliedOfferEntries,
    });
    setCart([]);
    setAppliedOfferEntries([]);
    setDiscountInput('');
    setDiscountMode('amount');
    removeStorageKey(cartDraftKey);
    if (undoClearTimerRef.current !== null) {
      window.clearTimeout(undoClearTimerRef.current);
    }
    undoClearTimerRef.current = window.setTimeout(() => {
      setClearedCartSnapshot(null);
      undoClearTimerRef.current = null;
    }, 6000);
  };

  const handleUndoClearCart = () => {
    if (!clearedCartSnapshot) return;
    if (undoClearTimerRef.current !== null) {
      window.clearTimeout(undoClearTimerRef.current);
      undoClearTimerRef.current = null;
    }
    setCart(clearedCartSnapshot.cart);
    setDiscountMode(clearedCartSnapshot.discountMode);
    setDiscountInput(clearedCartSnapshot.discountInput);
    setAppliedOfferEntries(clearedCartSnapshot.appliedOfferEntries);
    setClearedCartSnapshot(null);
  };

  const heldInvoices = invoices.filter(
    (i) => i.branchId === currentBranch.id && i.status === 'held' && canAccessRecord(i)
  );
  const recentBranchInvoices = invoices
    .filter((i) => i.branchId === currentBranch.id && i.status === 'completed' && canAccessRecord(i))
    .slice(0, 12);
  const latestReprintableInvoice = lastCompletedSale?.invoice || recentBranchInvoices[0] || null;
  const latestChangeDue =
    lastCompletedSale && latestReprintableInvoice?.id === lastCompletedSale.invoice.id
      ? lastCompletedSale.changeDue
      : 0;

  const handleReprintLastInvoice = () => {
    if (!latestReprintableInvoice) {
      notifyToast('warning', 'لا توجد فاتورة مكتملة لإعادة طباعتها في هذا الفرع.');
      return;
    }
    setReceiptInvoice(latestReprintableInvoice);
  };

  // Global cashier keyboard shortcuts matching every POS icon button (uses e.code so Alt shortcuts work on Arabic & English layouts)
  const shortcutsRef = useRef({
    hasActiveModal: false,
    hasActiveShift: false,
    canHold: false,
    canExpenses: false,
    canCloseShift: false,
    canReturn: false,
    canOnlineOrders: false,
    canScale: false,
    cartLength: 0,
    openCheckoutModal,
    handleHoldCurrentCart,
    handleClearCartWithUndo,
    handleReprintLastInvoice,
    toggleFullscreen: () => {},
    goDashboard: () => {},
    closeActiveModal: () => {},
  });
  shortcutsRef.current = {
    hasActiveModal: Boolean(
      showCheckoutModal ||
        showCameraScanner ||
        showCalculator ||
        showRecentInvoices ||
        showHeldInvoices ||
        showReturnModal ||
        showAddCustomer ||
        showCustomerDisplay ||
        showExpenseModal ||
        showOnlineOrdersModal ||
        receiptInvoice ||
        confirmDeleteExpId ||
        showQuickExpCat ||
        zReportMode ||
        inspectingShift
    ),
    hasActiveShift: Boolean(activeShift),
    canHold: can('pos.hold'),
    canExpenses: can('expenses.manage'),
    canCloseShift: can('shift.close'),
    canReturn: can('pos.return'),
    canOnlineOrders: canHandleOnlineOrders,
    canScale,
    cartLength: cart.length,
    openCheckoutModal,
    handleHoldCurrentCart,
    handleClearCartWithUndo,
    handleReprintLastInvoice,
    toggleFullscreen: () => {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen().catch(() => {});
        setIsFullscreen(true);
      } else {
        document.exitFullscreen().catch(() => {});
        setIsFullscreen(false);
      }
    },
    goDashboard: () => setActiveTab('dashboard'),
    closeActiveModal: () => {
      if (showQuickExpCat) return setShowQuickExpCat(false);
      if (confirmDeleteExpId) return setConfirmDeleteExpId(null);
      if (showCheckoutModal) return setShowCheckoutModal(false);
      if (showCameraScanner) return setShowCameraScanner(false);
      if (showCalculator) return setShowCalculator(false);
      if (showRecentInvoices) return setShowRecentInvoices(false);
      if (showHeldInvoices) return setShowHeldInvoices(false);
      if (showReturnModal) return setShowReturnModal(false);
      if (showAddCustomer) return setShowAddCustomer(false);
      if (showCustomerDisplay) return setShowCustomerDisplay(false);
      if (showExpenseModal) return setShowExpenseModal(false);
      if (showOnlineOrdersModal) return setShowOnlineOrdersModal(false);
      if (receiptInvoice) {
        setReceiptInvoice(null);
        setPosMobilePane('products');
        return;
      }
      if (zReportMode) return setZReportMode(null);
      if (inspectingShift) return setInspectingShift(null);
    },
  };

  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const s = shortcutsRef.current;
      if (e.key === 'Escape' && s.hasActiveModal) {
        e.preventDefault();
        s.closeActiveModal();
        return;
      }

      if (!s.hasActiveShift) return;

      // Single Function Keys
      if (e.key === 'F2') {
        e.preventDefault();
        barcodeInputRef.current?.focus();
        barcodeInputRef.current?.select();
        return;
      }
      if (e.key === 'F4' && !s.hasActiveModal && s.cartLength > 0) {
        e.preventDefault();
        s.openCheckoutModal();
        return;
      }
      if (e.key === 'F6' && !s.hasActiveModal) {
        e.preventDefault();
        setShowRecentInvoices((prev) => !prev);
        return;
      }
      if (e.key === 'F7' && s.canReturn && !s.hasActiveModal) {
        e.preventDefault();
        setShowReturnModal((prev) => !prev);
        return;
      }
      if (e.key === 'F8' && !s.hasActiveModal && s.canHold && s.cartLength > 0) {
        e.preventDefault();
        s.handleHoldCurrentCart();
        return;
      }
      if (e.key === 'F9' && s.canHold && !s.hasActiveModal) {
        e.preventDefault();
        setShowHeldInvoices((prev) => !prev);
        return;
      }
      if (e.key === 'F10' && s.canScale && !s.hasActiveModal) {
        e.preventDefault();
        setShowScalePanel((prev) => !prev);
        return;
      }

      // Alt + Key combos (using e.code to remain layout-independent across Arabic/English)
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      if (s.hasActiveModal && e.code !== 'KeyF') return;

      switch (e.code) {
        case 'KeyD':
          e.preventDefault();
          s.goDashboard();
          break;
        case 'KeyZ':
          e.preventDefault();
          setZReportMode('view');
          break;
        case 'KeyE':
          if (s.canExpenses) {
            e.preventDefault();
            setShowExpenseModal(true);
          }
          break;
        case 'KeyL':
          if (s.canCloseShift) {
            e.preventDefault();
            setZReportMode('close');
          }
          break;
        case 'KeyO':
          if (s.canOnlineOrders) {
            e.preventDefault();
            setShowOnlineOrdersModal(true);
          }
          break;
        case 'KeyC':
          e.preventDefault();
          setShowCalculator(true);
          break;
        case 'KeyS':
          e.preventDefault();
          setShowCustomerDisplay(true);
          break;
        case 'KeyF':
          e.preventDefault();
          s.toggleFullscreen();
          break;
        case 'KeyN':
          e.preventDefault();
          setShowAddCustomer(true);
          break;
        case 'KeyB':
          e.preventDefault();
          setShowCameraScanner((prev) => !prev);
          break;
        case 'KeyP':
          e.preventDefault();
          s.handleReprintLastInvoice();
          break;
        case 'Delete':
          if (s.cartLength > 0) {
            e.preventDefault();
            s.handleClearCartWithUndo();
          }
          break;
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const handleResumeHeld = (invId: string) => {
    const held = resumeHeldInvoice(invId);
    if (!held) return;
    const restored: CartLine[] = [];
    for (const item of held.items) {
      const prod = branchProducts.find((p) => p.id === item.productId);
      const variant = prod?.variants.find((v) => v.id === item.variantId);
      if (prod && variant) {
        restored.push({ product: prod, variant, qty: item.qty });
      }
    }
    setCart(restored);
    setDiscountMode('amount');
    setDiscountInput(held.discount > 0 ? held.discount.toFixed(currentTenant.settings.decimals) : '');
    if (held.customerId) setSelectedCustomerId(held.customerId);
    setShowHeldInvoices(false);
  };

  const handleProcessReturn = async (sourceInvId: string) => {
    if (!activeShift) return;
    const orig = invoices.find((i) => i.id === sourceInvId && i.branchId === currentBranch.id);
    if (!orig) return;
    const isDualOffline = !isOnline && !currentTenant.settings.offlineSingleInvoiceNumber;
    const retNum = isDualOffline ? `RET-OFF-${orig.invoiceNumber.replace(/^(INV|OFF)-/, '')}` : `RET-${orig.invoiceNumber}`;
    const origCategory = resolveInvoiceCategory(orig);
    const retPrintFormat = resolveEffectivePrintFormat(
      currentTenant.settings,
      origCategory,
      orig.printFormat
    );
    const retPayments: InvoicePayment[] =
      origCategory === 'credit'
        ? [
            {
              paymentMethodId: paymentMethods.find((m) => m.type === 'credit')?.id || 'pm_credit',
              methodName: paymentMethods.find((m) => m.type === 'credit')?.name || 'آجل (ذمة عميل)',
              amount: orig.netTotal,
            },
          ]
        : origCategory === 'cash_under_collection'
        ? [
            {
              paymentMethodId: 'pm_under_collection',
              methodName: 'نقدية تحت التحصيل',
              amount: orig.netTotal,
            },
          ]
        : [
            {
              paymentMethodId: nonCreditActiveMethods[0]?.id || 'pm_cash',
              methodName: nonCreditActiveMethods[0]?.name || 'نقدي',
              amount: orig.netTotal,
            },
          ];

    const ret = await completeInvoice({
      branchId: currentBranch.id,
      warehouseId: orig.warehouseId || activeWarehouse?.id,
      warehouseName: orig.warehouseName || activeWarehouse?.name,
      shiftId: activeShift.id,
      userId: currentUser.id,
      userName: currentUser.name,
      customerId: orig.customerId,
      customerName: orig.customerName,
      salesRepId: orig.salesRepId,
      salesRepName: orig.salesRepName,
      invoiceNumber: retNum,
      ...(isDualOffline ? { offlineInvoiceNumber: retNum } : {}),
      type: 'return',
      invoiceCategory: origCategory,
      printFormat: retPrintFormat,
      collectionStatus: origCategory === 'cash' ? 'collected' : 'pending',
      collectedAmount: origCategory === 'cash' ? orig.netTotal : 0,
      parentInvoiceId: orig.id,
      status: 'completed',
      subtotal: orig.subtotal,
      discount: orig.discount,
      tax: orig.tax,
      netTotal: orig.netTotal,
      items: orig.items,
      payments: retPayments,
    });
    if (ret) {
      setShowReturnModal(false);
      setReceiptInvoice(ret);
    }
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else {
      document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    }
  };

  // Strict Business Rule: Cannot sell without an open shift! (Sidebar is hidden here too)
  if (!activeShift) {
    return (
      <div className="flex-1 min-h-[75vh] flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-5">
          <div className="flex items-center justify-between">
            <button
              onClick={() => setActiveTab('dashboard')}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-teal-700"
            >
              <ArrowRight className="w-4 h-4" />
              <span>العودة للوحة التحكم</span>
            </button>
            <span className="text-xs font-semibold text-slate-500">{currentBranch.name}</span>
          </div>

          <div className="text-center space-y-2 pt-2">
            <div className="w-14 h-14 rounded-2xl bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 flex items-center justify-center mx-auto">
              <Lock className="w-7 h-7" />
            </div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">فتح وردية جديدة</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              لا يُسمح بإصدار أي فاتورة قبل تحديد الرصيد الافتتاحي لصندوق الكاشير ({currentUser.name}) في فرع {currentBranch.name}.
              {!isOnline && ' (يدعم فتح وردية محلية دون اتصال)'}
            </p>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const opened = await openShift(parseFloat(openingCashInput) || 0);
              if (opened) {
                resetPosForFreshShift();
              }
            }}
            className="space-y-4 text-right"
          >
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                رصيد الصندوق الافتتاحي ({currentTenant.settings.currency}) — يقبل الصفر
              </label>
              <input
                type="number"
                step="any"
                min="0"
                value={openingCashInput}
                onChange={(e) => setOpeningCashInput(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-4 py-3 text-lg font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
                required
              />
              <div className="grid grid-cols-4 gap-2 mt-2">
                {['0', '50', '100', '200'].map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setOpeningCashInput(amt)}
                    className="py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold tabular-nums hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    {amt}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="submit"
              disabled={!can('shift.open')}
              className="w-full py-3 px-4 rounded-xl bg-teal-700 text-white text-sm font-bold hover:bg-teal-800 disabled:opacity-50 transition-colors"
            >
              فتح وردية جديدة لحسابي والبدء بالبيع
            </button>
          </form>
        </div>
        {inspectingShift && (
          <ZReportModal
            shift={inspectingShift.shift}
            mode={inspectingShift.mode}
            onClose={() => setInspectingShift(null)}
            onShiftClosed={(snapshot) => {
              setInspectingShift(null);
              setZReportMode(null);
              setClosedShiftPrintPreview(snapshot);
            }}
          />
        )}
        {closedShiftPrintPreview && (
          <ZReportPrintPreviewModal
            shift={closedShiftPrintPreview}
            mode="close"
            closingCashOverride={closedShiftPrintPreview.closingCash ?? undefined}
            onClose={() => setClosedShiftPrintPreview(null)}
          />
        )}
      </div>
    );
  }

  return (
    <div className="pos-workspace flex-1 lg:h-full lg:min-h-0 flex flex-col gap-2 overflow-x-hidden">
      {/* POS Top Action Toolbar — Compact Collapsible on Mobile/Tablet, Full Row on Desktop */}
      <div className="relative z-20 shrink-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 sm:px-3 py-2">
        {/* Main Single Row */}
        <div className="flex items-center justify-between gap-2">
          {/* Desktop Full Icon Strip */}
          <div className="hidden lg:flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveTab('dashboard')}
              title="لوحة التحكم (Alt+D)"
              aria-label="لوحة التحكم"
              className="relative group inline-flex items-center justify-center w-9 h-9 rounded-lg bg-slate-900 dark:bg-slate-800 text-white hover:bg-slate-800 dark:hover:bg-slate-700 transition-colors"
            >
              <LayoutDashboard className="w-4 h-4" />
              <PosTooltip label="لوحة التحكم" shortcut="Alt+D" align="right" />
            </button>

            <span className="h-5 w-px bg-slate-200 dark:bg-slate-700 mx-1" />

            <button
              type="button"
              onClick={() => setZReportMode('view')}
              title="تفاصيل الوردية (Z-Report) (Alt+Z)"
              aria-label="تفاصيل الوردية (Z-Report)"
              className="relative group inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <FileSpreadsheet className="w-4 h-4 text-teal-700 dark:text-teal-400" />
              <PosTooltip label="تفاصيل الوردية (Z-Report)" shortcut="Alt+Z" />
            </button>

            {can('expenses.manage') && (
              <button
                type="button"
                onClick={() => setShowExpenseModal(true)}
                title={`مصروف وردية${activeShiftExpenses.length > 0 ? ` (${activeShiftExpenses.length})` : ''} (Alt+E)`}
                aria-label={`مصروف وردية${activeShiftExpenses.length > 0 ? ` (${activeShiftExpenses.length})` : ''}`}
                className="relative group inline-flex items-center justify-center w-9 h-9 rounded-lg border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 transition-colors tabular-nums"
              >
                <Wallet className="w-4 h-4" />
                {activeShiftExpenses.length > 0 && (
                  <span className="absolute -top-1.5 -left-1.5 min-w-[16px] h-4 px-1 rounded-full bg-amber-600 text-white text-[11px] font-bold flex items-center justify-center leading-none">
                    {activeShiftExpenses.length}
                  </span>
                )}
                <PosTooltip
                  label={`مصروف وردية${activeShiftExpenses.length > 0 ? ` (${activeShiftExpenses.length})` : ''}`}
                  shortcut="Alt+E"
                />
              </button>
            )}

            {can('shift.close') && (
              <button
                type="button"
                onClick={() => setZReportMode('close')}
                title="إغلاق الوردية (Alt+L)"
                aria-label="إغلاق الوردية"
                className="relative group inline-flex items-center justify-center w-9 h-9 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors"
              >
                <Lock className="w-4 h-4" />
                <PosTooltip label="إغلاق الوردية" shortcut="Alt+L" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowRecentInvoices(true)}
              title="آخر الفواتير (F6)"
              aria-label="آخر الفواتير"
              className="relative group inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <Receipt className="w-4 h-4" />
              <PosTooltip label="آخر الفواتير" shortcut="F6" />
            </button>

            <div className="inline-flex items-center gap-1">
              <select
                data-testid="pos-print-format-select"
                aria-label="نوع الطباعة لهذه الفاتورة"
                value={posQuickPrintOverride}
                onChange={(e) =>
                  setPosQuickPrintOverride(e.target.value as InvoicePrintModeOption | 'default')
                }
                className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 text-[11px] font-bold text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-teal-600"
              >
                {(() => {
                  const p = sanitizePrintPreferences(currentTenant.settings?.printPreferences);
                  const activeCat =
                    invoiceCategory === 'credit'
                      ? 'credit'
                      : invoiceCategory === 'cash_under_collection'
                      ? 'cash_collection'
                      : 'cash';
                  const defMode = p[activeCat];
                  const labels: Record<InvoicePrintModeOption, string> = {
                    thermal: 'حراري',
                    a4: 'A4',
                    letter: 'Letter',
                    dot_matrix: 'Dot-Matrix',
                  };
                  return (
                    <>
                      <option value="default">افتراضي ({labels[defMode]})</option>
                      <option value="thermal">حراري</option>
                      <option value="a4">A4</option>
                      <option value="letter">Letter</option>
                      <option value="dot_matrix">Dot-Matrix</option>
                    </>
                  );
                })()}
              </select>
              <button
                type="button"
                onClick={handleReprintLastInvoice}
                disabled={!latestReprintableInvoice}
                title={
                  latestReprintableInvoice
                    ? `إعادة طباعة آخر فاتورة: ${latestReprintableInvoice.invoiceNumber} — ${formatMoney(latestReprintableInvoice.netTotal)}${latestChangeDue > 0 ? ` · الباقي: ${formatMoney(latestChangeDue)}` : ''} (Alt+P)`
                    : 'إعادة طباعة آخر فاتورة (Alt+P)'
                }
                aria-label="إعادة طباعة آخر فاتورة"
                className="relative group inline-flex items-center justify-center w-9 h-9 rounded-lg border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 disabled:opacity-40 disabled:pointer-events-none transition-colors"
              >
                <Printer className="w-4 h-4" />
                <PosTooltip
                  label={
                    latestReprintableInvoice
                      ? `إعادة طباعة ${latestReprintableInvoice.invoiceNumber} (${formatMoney(latestReprintableInvoice.netTotal)})${latestChangeDue > 0 ? ` · باقي ${formatMoney(latestChangeDue)}` : ''}`
                      : 'إعادة طباعة آخر فاتورة'
                  }
                  shortcut="Alt+P"
                />
              </button>
            </div>

            {can('pos.return') && (
              <button
                type="button"
                onClick={() => setShowReturnModal(true)}
                title="مرتجعات (F7)"
                aria-label="مرتجعات"
                className="relative group inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                <RotateCcw className="w-4 h-4" />
                <PosTooltip label="مرتجعات" shortcut="F7" />
              </button>
            )}

            {can('pos.hold') && (
              <button
                type="button"
                onClick={() => setShowHeldInvoices(true)}
                title={`المعلّقة (${heldInvoices.length}) (F9)`}
                aria-label={`المعلّقة (${heldInvoices.length})`}
                className="relative group inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors tabular-nums"
              >
                <PauseCircle className="w-4 h-4" />
                {heldInvoices.length > 0 && (
                  <span className="absolute -top-1.5 -left-1.5 min-w-[16px] h-4 px-1 rounded-full bg-teal-700 text-white text-[11px] font-bold flex items-center justify-center leading-none">
                    {heldInvoices.length}
                  </span>
                )}
                <PosTooltip label={`المعلّقة (${heldInvoices.length})`} shortcut="F9" />
              </button>
            )}

            {canHandleOnlineOrders && (
              <button
                type="button"
                onClick={() => setShowOnlineOrdersModal(true)}
                title={`طلبات الأونلاين (${pendingBranchOnlineOrders.length}) (Alt+O)`}
                aria-label={`طلبات الأونلاين (${pendingBranchOnlineOrders.length})`}
                className="relative group inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-teal-50 dark:hover:bg-teal-950/40 hover:border-teal-500 transition-colors tabular-nums"
              >
                <ShoppingBag className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                {pendingBranchOnlineOrders.length > 0 && (
                  <span className="absolute -top-1.5 -left-1.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-600 text-white text-[11px] font-bold flex items-center justify-center leading-none">
                    {pendingBranchOnlineOrders.length}
                  </span>
                )}
                <PosTooltip label={`طلبات أونلاين (${pendingBranchOnlineOrders.length})`} shortcut="Alt+O" />
              </button>
            )}

            {canScale && (
              <button
                type="button"
                onClick={() => setShowScalePanel((v) => !v)}
                title={`الميزان${scaleWeight > 0 ? ` (${scaleWeight.toFixed(3)} كجم)` : ''} (F10)`}
                aria-label={`الميزان${scaleWeight > 0 ? ` (${scaleWeight.toFixed(3)} كجم)` : ''}`}
                className={`relative group inline-flex items-center justify-center w-9 h-9 rounded-lg border transition-colors tabular-nums ${
                  showScalePanel || scaleWeight > 0
                    ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <Scale className="w-4 h-4" />
                {scaleWeight > 0 && (
                  <span className="absolute -top-1 -left-1 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-slate-900" />
                )}
                <PosTooltip
                  label={`الميزان${scaleWeight > 0 ? ` (${scaleWeight.toFixed(3)} كجم)` : ''}`}
                  shortcut="F10"
                />
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowCalculator(true)}
              title="حاسبة (Alt+C)"
              aria-label="حاسبة"
              className="relative group inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <Calculator className="w-4 h-4" />
              <PosTooltip label="حاسبة" shortcut="Alt+C" />
            </button>

            <button
              type="button"
              onClick={() => setShowCustomerDisplay(true)}
              title="شاشة العميل (Alt+S)"
              aria-label="شاشة العميل"
              className="relative group inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <Monitor className="w-4 h-4" />
              <PosTooltip label="شاشة العميل" shortcut="Alt+S" />
            </button>
          </div>

          {/* Mobile / Tablet Compact Top Bar (Icons collapsible via button) */}
          <div className="flex lg:hidden items-center gap-1.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setActiveTab('dashboard')}
              aria-label="لوحة التحكم"
              className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-slate-900 dark:bg-slate-800 text-white shrink-0"
            >
              <LayoutDashboard className="w-4 h-4" />
            </button>

            <div className="min-w-0 flex-1 px-1.5 text-[11px] text-slate-500 tabular-nums truncate">
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3 h-3 text-emerald-600 shrink-0" />
                <span>الدرج:</span>
                <strong className="text-teal-700 dark:text-teal-400">{formatMoney(activeShift?.expectedCash ?? 0)}</strong>
              </span>
              <span className="hidden sm:inline mx-1.5 text-slate-300 dark:text-slate-700">|</span>
              <span className="hidden sm:inline">
                مبيعات: <strong className="text-slate-900 dark:text-slate-100">{formatMoney(activeShift?.totalSales ?? 0)}</strong>
              </span>
            </div>

            {(() => {
              const totalAlerts =
                (canHandleOnlineOrders ? pendingBranchOnlineOrders.length : 0) +
                (can('pos.hold') ? heldInvoices.length : 0) +
                (can('expenses.manage') ? activeShiftExpenses.length : 0);
              return (
                <button
                  type="button"
                  onClick={() => setShowMobileToolbar((v) => !v)}
                  aria-expanded={showMobileToolbar}
                  aria-label={showMobileToolbar ? 'إخفاء شريط الأدوات' : 'إظهار شريط الأدوات'}
                  className={`relative inline-flex items-center gap-1 px-2.5 h-9 rounded-lg border text-xs font-bold shrink-0 transition-colors ${
                    showMobileToolbar
                      ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>{showMobileToolbar ? 'إخفاء' : 'الأدوات'}</span>
                  {showMobileToolbar ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                  {!showMobileToolbar && totalAlerts > 0 && (
                    <span className="absolute -top-1.5 -left-1.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums leading-none">
                      {totalAlerts}
                    </span>
                  )}
                </button>
              );
            })()}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden lg:flex items-center gap-1.5">
              <ConnectionIndicator />
              <SyncStatusButton />
            </div>
            <div className="hidden xl:flex items-center gap-3 text-xs text-slate-500 tabular-nums px-2">
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-emerald-600" />
                <span>مبيعات: <strong className="text-slate-900 dark:text-slate-100">{formatMoney(activeShift?.totalSales ?? 0)}</strong></span>
              </span>
              <span>
                مصروفات: <strong className="text-rose-600">{formatMoney(activeShift?.totalExpenses ?? 0)}</strong>
              </span>
              <span>
                بالدرج: <strong className="text-teal-700 dark:text-teal-400">{formatMoney(activeShift?.expectedCash ?? 0)}</strong>
              </span>
            </div>
            <button
              type="button"
              onClick={toggleFullscreen}
              title={`${isFullscreen ? 'إنهاء الملء' : 'ملء الشاشة'} (Alt+F)`}
              aria-label={isFullscreen ? 'إنهاء الملء' : 'ملء الشاشة'}
              className="hidden lg:inline-flex relative group items-center justify-center w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              <PosTooltip label={isFullscreen ? 'إنهاء الملء' : 'ملء الشاشة'} shortcut="Alt+F" align="left" />
            </button>
          </div>
          <div className="lg:hidden flex items-center gap-1 shrink-0">
            <ConnectionIndicator compact />
            <SyncStatusButton compact />
          </div>
        </div>

        {/* Collapsible Mobile / Tablet Labeled Tools Grid */}
        {showMobileToolbar && (
          <div className="lg:hidden mt-2 pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <div className="grid grid-cols-3 gap-1.5 text-[11px] tabular-nums bg-slate-50 dark:bg-slate-950/60 rounded-lg px-2.5 py-1.5">
              <div>
                <span className="text-slate-500">مبيعات: </span>
                <strong className="text-slate-900 dark:text-slate-100">{formatMoney(activeShift?.totalSales ?? 0)}</strong>
              </div>
              <div className="text-center">
                <span className="text-slate-500">مصروف: </span>
                <strong className="text-rose-600">{formatMoney(activeShift?.totalExpenses ?? 0)}</strong>
              </div>
              <div className="text-left">
                <span className="text-slate-500">الدرج: </span>
                <strong className="text-teal-700 dark:text-teal-400">{formatMoney(activeShift?.expectedCash ?? 0)}</strong>
              </div>
            </div>

            {branchWarehouses.length > 0 && (
              <div className="flex items-center gap-2 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-1.5">
                <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300 shrink-0">مخزن البيع:</span>
                <select
                  value={activeWarehouse?.id || ''}
                  onChange={(e) => {
                    userSelectedWarehouseByBranchRef.current[currentBranch.id] = true;
                    setSelectedWarehouseId(e.target.value);
                  }}
                  title="مخزن الصرف والبيع النشط"
                  className="flex-1 min-w-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100"
                >
                  {branchWarehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({warehouseProductCounts[w.id] ?? 0})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-4 sm:grid-cols-6 gap-1.5 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => {
                  setShowMobileToolbar(false);
                  setZReportMode('view');
                }}
                className="flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <FileSpreadsheet className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                <span className="truncate">الوردية</span>
              </button>

              {can('expenses.manage') && (
                <button
                  type="button"
                  onClick={() => {
                    setShowMobileToolbar(false);
                    setShowExpenseModal(true);
                  }}
                  className="relative flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-lg border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300"
                >
                  <Wallet className="w-4 h-4" />
                  <span className="truncate">مصروف</span>
                  {activeShiftExpenses.length > 0 && (
                    <span className="absolute top-1 left-1 min-w-[16px] h-4 px-1 rounded-full bg-amber-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                      {activeShiftExpenses.length}
                    </span>
                  )}
                </button>
              )}

              {can('shift.close') && (
                <button
                  type="button"
                  onClick={() => {
                    setShowMobileToolbar(false);
                    setZReportMode('close');
                  }}
                  className="flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300"
                >
                  <Lock className="w-4 h-4" />
                  <span className="truncate">إغلاق</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setShowMobileToolbar(false);
                  setShowRecentInvoices(true);
                }}
                className="flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-lg border border-slate-200 dark:border-slate-700"
              >
                <Receipt className="w-4 h-4" />
                <span className="truncate">الفواتير</span>
              </button>

              <button
                type="button"
                disabled={!latestReprintableInvoice}
                onClick={() => {
                  setShowMobileToolbar(false);
                  handleReprintLastInvoice();
                }}
                className="flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-lg border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 disabled:opacity-40"
              >
                <Printer className="w-4 h-4" />
                <span className="truncate">طباعة</span>
              </button>

              {can('pos.return') && (
                <button
                  type="button"
                  onClick={() => {
                    setShowMobileToolbar(false);
                    setShowReturnModal(true);
                  }}
                  className="flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span className="truncate">مرتجع</span>
                </button>
              )}

              {can('pos.hold') && (
                <button
                  type="button"
                  onClick={() => {
                    setShowMobileToolbar(false);
                    setShowHeldInvoices(true);
                  }}
                  className="relative flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  <PauseCircle className="w-4 h-4" />
                  <span className="truncate">معلّق</span>
                  {heldInvoices.length > 0 && (
                    <span className="absolute top-1 left-1 min-w-[16px] h-4 px-1 rounded-full bg-teal-700 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                      {heldInvoices.length}
                    </span>
                  )}
                </button>
              )}

              {canHandleOnlineOrders && (
                <button
                  type="button"
                  onClick={() => {
                    setShowMobileToolbar(false);
                    setShowOnlineOrdersModal(true);
                  }}
                  className="relative flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  <ShoppingBag className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                  <span className="truncate">أونلاين</span>
                  {pendingBranchOnlineOrders.length > 0 && (
                    <span className="absolute top-1 left-1 min-w-[16px] h-4 px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                      {pendingBranchOnlineOrders.length}
                    </span>
                  )}
                </button>
              )}

              {canScale && (
                <button
                  type="button"
                  onClick={() => {
                    setShowMobileToolbar(false);
                    setShowScalePanel((v) => !v);
                  }}
                  className={`flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-lg border ${
                    showScalePanel || scaleWeight > 0
                      ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <Scale className="w-4 h-4" />
                  <span className="truncate">الميزان</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setShowMobileToolbar(false);
                  setShowCalculator(true);
                }}
                className="flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-lg border border-slate-200 dark:border-slate-700"
              >
                <Calculator className="w-4 h-4" />
                <span className="truncate">حاسبة</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowMobileToolbar(false);
                  setShowCustomerDisplay(true);
                }}
                className="flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-lg border border-slate-200 dark:border-slate-700"
              >
                <Monitor className="w-4 h-4" />
                <span className="truncate">العميل</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Electronic Scale Live Panel */}
      {showScalePanel && canScale && (
        <div className="shrink-0 bg-white dark:bg-slate-900 border border-teal-200 dark:border-teal-800 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 text-xs shadow-xs">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <div className="w-9 h-9 rounded-lg bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 flex items-center justify-center">
                <Scale className="w-5 h-5" />
              </div>
              <div>
                <div className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <span>شاشة الميزان الإلكتروني</span>
                  {scaleSerialConnected && (
                    <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-bold">● متصل</span>
                  )}
                </div>
                <div className="text-[11px] text-slate-500">
                  يدعم باركود الميزان EAN-13 (بادئات: {(currentTenant.settings.scaleBarcodePrefixes || ['20', '21']).join(', ')}) ومنفذ Serial
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 bg-slate-900 text-emerald-400 px-3 py-1.5 rounded-lg font-mono-tabular">
              <span className="text-lg font-bold">{scaleWeight.toFixed(3)}</span>
              <span className="text-[11px] text-slate-300">kg</span>
            </div>

            <div className="flex items-center gap-1">
              <input
                type="number"
                step="0.001"
                min="0"
                value={scaleWeightInput}
                onChange={(e) => {
                  setScaleWeightInput(e.target.value);
                  setScaleWeight(Math.max(0, Number((parseFloat(e.target.value) || 0).toFixed(3))));
                }}
                placeholder="0.000"
                className="w-24 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 font-mono-tabular font-bold text-left"
              />
              <button
                type="button"
                onClick={() => updateScaleWeight(0)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold"
              >
                تصفير (Tare)
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {[0.25, 0.5, 1.0, 1.5, 2.0].map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => updateScaleWeight(w)}
                className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 font-mono-tabular font-semibold hover:bg-teal-50 dark:hover:bg-teal-950/30 hover:border-teal-600"
              >
                {w.toFixed(3)} kg
              </button>
            ))}
            <label className="inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={scaleAutoApply}
                onChange={(e) => setScaleAutoApply(e.target.checked)}
                className="accent-teal-700"
              />
              <span>اعتماد الوزن تلقائياً لأصناف الميزان</span>
            </label>
            <button
              type="button"
              onClick={connectSerialScale}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 text-white font-semibold hover:bg-slate-800"
            >
              <Usb className="w-3.5 h-3.5" />
              <span>ربط ميزان Serial</span>
            </button>
          </div>
        </div>
      )}

      {/* Mobile / Tablet Pane Switcher (Products vs Cart) */}
      <div className="lg:hidden grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shrink-0">
        <button
          type="button"
          onClick={() => setPosMobilePane('products')}
          className={`py-2 px-3 rounded-lg text-xs font-bold transition-colors ${
            posMobilePane === 'products'
              ? 'bg-teal-700 text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          الأصناف والبحث ({displayedVariants.length})
        </button>
        <button
          type="button"
          onClick={() => setPosMobilePane('cart')}
          className={`py-2 px-3 rounded-lg text-xs font-bold transition-colors tabular-nums ${
            posMobilePane === 'cart'
              ? 'bg-teal-700 text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          السلة والدفع ({totalCartItems})
        </button>
      </div>

      {/* Main 2-Zone Full-Width & Full-Height Ergonomic POS Grid */}
      <div className="lg:flex-1 lg:min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-3 lg:items-stretch">
        {/* Right/Main Zone: Barcode + Horizontal Category Tabs + Product Grid */}
        <div
          className={`${
            posMobilePane === 'products' ? 'flex pb-20 lg:pb-0' : 'hidden lg:flex'
          } lg:col-span-7 xl:col-span-8 2xl:col-span-9 lg:h-full lg:min-h-0 flex-col gap-2.5`}
        >
          {/* Barcode & Search Bar + Active Selling Warehouse */}
          <div className="relative z-10 shrink-0 flex flex-col sm:flex-row gap-2">
            <div className="flex items-stretch gap-1.5 flex-1 min-w-0">
              <form onSubmit={handleBarcodeSubmit} className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  ref={barcodeInputRef}
                  type="text"
                  value={barcodeQuery}
                  onChange={(e) => setBarcodeQuery(e.target.value)}
                  placeholder="باركود أو بحث باسم الصنف / SKU..."
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 pr-9 pl-16 sm:pl-24 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600 shadow-xs"
                />
                {barcodeQuery && (
                  <button
                    type="button"
                    onClick={() => setBarcodeQuery('')}
                    aria-label="مسح البحث"
                    className="absolute left-14 sm:left-20 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="submit"
                  aria-label="مسح أو بحث بالباركود"
                  className="absolute left-1.5 top-1/2 -translate-y-1/2 px-2.5 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-semibold flex items-center gap-1 hover:bg-teal-800"
                >
                  <Barcode className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">مسح</span>
                </button>
              </form>
              <button
                type="button"
                onClick={() => setShowCategoriesModal(true)}
                title="تصفح الفئات"
                aria-label="تصفح الفئات"
                className={`lg:hidden relative inline-flex items-center justify-center w-11 rounded-xl border text-xs font-bold shadow-xs shrink-0 transition-colors ${
                  selectedCategoryId !== 'all'
                    ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <LayoutGrid className="w-4 h-4" />
                {selectedCategoryId !== 'all' && (
                  <span className="absolute top-1.5 left-1.5 w-2 h-2 rounded-full bg-teal-600" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setShowCameraScanner(true)}
                title="مسح باركود بالكاميرا (Alt+B)"
                aria-label="مسح باركود بالكاميرا"
                className="relative group inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold shadow-xs shrink-0 transition-colors"
              >
                <Camera className="w-4 h-4" />
                <span className="hidden md:inline">كاميرا</span>
                <PosTooltip label="مسح باركود بالكاميرا" shortcut="Alt+B" />
              </button>
            </div>
            {branchWarehouses.length > 0 && (
              <select
                value={activeWarehouse?.id || ''}
                onChange={(e) => {
                  userSelectedWarehouseByBranchRef.current[currentBranch.id] = true;
                  setSelectedWarehouseId(e.target.value);
                }}
                title="مخزن الصرف والبيع النشط"
                className="hidden lg:block rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 max-w-[230px] shadow-xs"
              >
                {branchWarehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({warehouseProductCounts[w.id] ?? 0})
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Category Tree Formatted as Clean Horizontal Tabs (Desktop only; Mobile uses popup icon button) */}
          <div className="hidden lg:block shrink-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-2 space-y-2">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              <button
                onClick={() => setSelectedCategoryId('all')}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold whitespace-nowrap transition-colors ${
                  selectedCategoryId === 'all'
                    ? 'bg-teal-700 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                جميع المنتجات ({branchProducts.length})
              </button>
              <button
                onClick={() => setSelectedCategoryId('__offers__')}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold whitespace-nowrap transition-colors inline-flex items-center gap-1.5 ${
                  selectedCategoryId === '__offers__'
                    ? 'bg-rose-600 text-white shadow-xs'
                    : 'text-rose-700 dark:text-rose-400 bg-rose-50/70 dark:bg-rose-950/30 hover:bg-rose-100 dark:hover:bg-rose-950/60'
                }`}
              >
                <BadgePercent className="w-3.5 h-3.5" />
                <span>العروض والخصومات ({posActiveOffers.length})</span>
              </button>
              {parentCategories.map((parent) => {
                const isParentActive = activeParentId === parent.id;
                return (
                  <button
                    key={parent.id}
                    onClick={() => setSelectedCategoryId(parent.id)}
                    className={`px-3.5 py-2 rounded-lg text-xs font-bold whitespace-nowrap transition-colors ${
                      isParentActive
                        ? 'bg-teal-700 text-white shadow-xs'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {parent.name}
                  </button>
                );
              })}
            </div>

            {activeSubCategories.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pt-1.5 border-t border-slate-100 dark:border-slate-800">
                <button
                  onClick={() => setSelectedCategoryId(activeParentId)}
                  className={`px-3 py-1.5 rounded-md text-[11px] font-semibold whitespace-nowrap transition-colors ${
                    selectedCategoryId === activeParentId
                      ? 'bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300 border border-teal-200 dark:border-teal-800'
                      : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  كل {categories.find((c) => c.id === activeParentId)?.name}
                </button>
                {activeSubCategories.map((sub) => (
                  <button
                    key={sub.id}
                    onClick={() => setSelectedCategoryId(sub.id)}
                    className={`px-3 py-1.5 rounded-md text-[11px] font-semibold whitespace-nowrap transition-colors ${
                      selectedCategoryId === sub.id
                        ? 'bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300 border border-teal-200 dark:border-teal-800'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {sub.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Product Cards Grid OR Offers & Combos Cards (fills remaining screen height) */}
          <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto lg:pl-0.5">
            {selectedCategoryId === '__offers__' ? (
              posActiveOffers.length === 0 ? (
                <div className="h-full min-h-[220px] flex items-center justify-center bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center text-xs text-slate-500">
                  لا توجد عروض أو باقات كومبو نشطة لهذا الفرع حالياً. يمكنك إنشاؤها من تبويب المتجر الإلكتروني ← العروض والكومبو.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-3">
                {posActiveOffers.map((offer: StoreOffer) => {
                  const isCombo = offer.type === 'combo';
                  const origTotal = isCombo ? getComboOriginalTotal(offer) : 0;
                  const comboSavings = isCombo ? Math.max(0, origTotal - Number(offer.comboPrice || 0)) : 0;
                  const handleApplyOffer = () => {
                    if (isCombo && offer.comboItems?.length) {
                      let added = 0;
                      const addedProdIds: string[] = [];
                      for (const ci of offer.comboItems) {
                        const prod = branchProducts.find((p) => p.id === ci.productId);
                        const variant = prod?.variants.find((v) => v.id === ci.variantId) || prod?.variants[0];
                        if (prod && variant) {
                          addToCart(prod, variant, ci.qty);
                          addedProdIds.push(prod.id);
                          added += 1;
                        }
                      }
                      if (added === 0) {
                        notifyToast('warning', 'أصناف هذه الباقة غير متاحة في المخزن المحدد حالياً.');
                        return;
                      }
                      if (added > 0 && comboSavings > 0) {
                        const roundedAmt = Number(comboSavings.toFixed(currentTenant.settings.decimals));
                        setDiscountMode('amount');
                        setDiscountInput((prev) => {
                          const prevDisc = parseFloat(prev) || 0;
                          return String(Number((prevDisc + roundedAmt).toFixed(currentTenant.settings.decimals)));
                        });
                        setAppliedOfferEntries((prev) => [
                          ...prev,
                          {
                            id: `${offer.id}_${Date.now()}`,
                            offerId: offer.id,
                            productIds: addedProdIds,
                            amount: roundedAmt,
                          },
                        ]);
                        notifyToast('success', `تمت إضافة باقة "${offer.title}" مع خصم ${formatMoney(roundedAmt)}`);
                      }
                    } else {
                      const targetProducts = branchProducts.filter(
                        (p) =>
                          (offer.productIds || []).includes(p.id) ||
                          Boolean(offer.categoryId && offer.categoryId === p.categoryId)
                      );
                      const firstProd = targetProducts[0];
                      const firstVar = firstProd?.variants[0];
                      if (!firstProd || !firstVar) {
                        notifyToast('warning', 'لا توجد منتجات متاحة في هذا المخزن مرتبطة بهذا العرض.');
                        return;
                      }
                      addToCart(firstProd, firstVar, 1);
                      const dVal = Number(offer.discountValue || 0);
                      if (dVal > 0) {
                        const amt = offer.discountType === 'fixed' ? dVal : (firstVar.price * dVal) / 100;
                        const roundedAmt = Number(amt.toFixed(currentTenant.settings.decimals));
                        setDiscountMode('amount');
                        setDiscountInput((prev) => {
                          const prevDisc = parseFloat(prev) || 0;
                          return String(Number((prevDisc + roundedAmt).toFixed(currentTenant.settings.decimals)));
                        });
                        setAppliedOfferEntries((prev) => [
                          ...prev,
                          {
                            id: `${offer.id}_${Date.now()}`,
                            offerId: offer.id,
                            productIds: [firstProd.id],
                            amount: roundedAmt,
                          },
                        ]);
                        notifyToast('success', `تمت إضافة العرض "${offer.title}" مع خصم ${formatMoney(roundedAmt)}`);
                      }
                    }
                  };

                  return (
                    <button
                      key={offer.id}
                      type="button"
                      onClick={handleApplyOffer}
                      className="group text-right bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-rose-500 overflow-hidden shadow-xs hover:shadow-md transition-colors flex"
                    >
                      <div className="w-24 sm:w-28 shrink-0 bg-slate-100 dark:bg-slate-800 relative">
                        <img
                          src={offer.imageUrl || (isCombo ? '/store/combo-card.jpg' : '/store/hero-combo.jpg')}
                          alt={offer.title}
                          loading="lazy"
                          decoding="async"
                          className="w-full h-full object-cover"
                        />
                        <span className={`absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded text-[11px] font-bold flex items-center gap-0.5 ${isCombo ? 'bg-amber-400 text-slate-950' : 'bg-rose-600 text-white'}`}>
                          {isCombo ? <Gift className="w-2.5 h-2.5" /> : <BadgePercent className="w-2.5 h-2.5" />}
                          {isCombo ? 'كومبو' : offer.discountType === 'fixed' ? `-${formatMoney(offer.discountValue || 0)}` : `-${offer.discountValue || 0}%`}
                        </span>
                      </div>
                      <div className="p-3 flex-1 flex flex-col justify-between min-w-0">
                        <div>
                          <div className="text-xs font-extrabold text-slate-900 dark:text-white line-clamp-1">{offer.title}</div>
                          <div className="text-[11px] text-slate-500 line-clamp-2 mt-0.5">
                            {offer.description || (isCombo ? (offer.comboItems || []).map((ci) => `${ci.qty}× ${ci.productName}`).join(' · ') : '')}
                          </div>
                        </div>
                        <div className="mt-2 flex items-center justify-between gap-2 text-xs">
                          {isCombo ? (
                            <span className="font-extrabold text-teal-700 dark:text-teal-400 tabular-nums">
                              {formatMoney(offer.comboPrice || 0)}
                              {comboSavings > 0 && (
                                <span className="mr-1.5 text-[11px] text-slate-400 line-through font-normal">{formatMoney(origTotal)}</span>
                              )}
                            </span>
                          ) : (
                            <span className="text-[11px] font-bold text-rose-600">اضغط للإضافة للسلة</span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )
          ) : flattenedVariants.length === 0 ? (
            <div className="h-full min-h-[220px] flex flex-col items-center justify-center gap-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs text-slate-500">
              {branchProducts.length === 0 ? (
                <>
                  <div className="font-bold text-slate-800 dark:text-slate-200 text-sm">
                    لا توجد أصناف مرتبطة بالمخزن المحدد حالياً ({activeWarehouse?.name || 'غير محدد'}).
                  </div>
                  {bestBranchWarehouse &&
                    bestBranchWarehouse.id !== activeWarehouse?.id &&
                    (warehouseProductCounts[bestBranchWarehouse.id] ?? 0) > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          userSelectedWarehouseByBranchRef.current[currentBranch.id] = true;
                          setSelectedWarehouseId(bestBranchWarehouse.id);
                        }}
                        className="px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-bold transition-colors"
                      >
                        التبديل إلى {bestBranchWarehouse.name} ({warehouseProductCounts[bestBranchWarehouse.id]} صنف)
                      </button>
                    )}
                </>
              ) : (
                <>
                  <div>لا توجد أصناف مطابقة للبحث أو الفئة المختارة.</div>
                  <button
                    type="button"
                    onClick={() => {
                      setBarcodeQuery('');
                      setSelectedCategoryId('all');
                    }}
                    className="px-3.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold text-slate-700 dark:text-slate-200"
                  >
                    عرض جميع الأصناف ({branchProducts.length})
                  </button>
                </>
              )}
            </div>
          ) : (
            <div className="space-y-2.5 pb-1">
              {showQuickShortcuts && !barcodeQuery.trim() && selectedCategoryId === 'all' && quickStripVariants.length > 0 && (
                <div className="hidden lg:flex bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 py-2 items-center gap-2 overflow-x-auto">
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 dark:text-amber-300 shrink-0 pl-1">
                    <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500" />
                    <span>اختصارات سريعة</span>
                  </span>
                  {quickStripVariants.map(({ product, variant, isPinned }) => (
                    <button
                      key={`quick_${variant.id}`}
                      type="button"
                      onClick={() => addToCart(product, variant)}
                      className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors ${
                        isPinned
                          ? 'border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 text-slate-900 dark:text-slate-100 hover:border-amber-500'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-800 dark:text-slate-200 hover:border-teal-500'
                      }`}
                    >
                      <span className="truncate max-w-[130px]">{product.name}</span>
                      <span className="text-teal-700 dark:text-teal-400 font-bold tabular-nums">
                        {formatMoney(variant.price)}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              <div className="pos-product-grid grid grid-cols-[repeat(auto-fill,minmax(128px,1fr))] sm:grid-cols-[repeat(auto-fill,minmax(142px,1fr))] xl:grid-cols-[repeat(auto-fill,minmax(148px,1fr))] gap-2">
                {displayedVariants.map(({ product, variant }) => {
                  const stock = getVariantWarehouseStock(variant, activeWarehouse?.id, currentBranch.id, warehouses);
                  const inCartQty = cartQtyByVariantId.get(variant.id) || 0;
                  const isFav = favoriteVariantIds.has(variant.id);
                  return (
                    <div
                      key={variant.id}
                      className={`group relative bg-white dark:bg-slate-900 border rounded-lg overflow-hidden text-right transition-colors flex flex-col justify-between hover:shadow-sm ${
                        inCartQty > 0
                          ? 'border-teal-600 ring-1 ring-teal-600/30'
                          : 'border-slate-200 dark:border-slate-800 hover:border-teal-600 dark:hover:border-teal-500'
                      }`}
                    >
                      {showQuickShortcuts && (
                        <button
                          type="button"
                          onClick={() => toggleFavoriteVariant(variant.id)}
                          title={isFav ? 'إزالة من المفضلة' : 'تثبيت في الاختصارات السريعة'}
                          aria-label={isFav ? 'إزالة من المفضلة' : 'تثبيت في المفضلة'}
                          className={`absolute top-1 right-1 z-20 p-1 rounded-md transition-colors ${
                            isFav
                              ? 'bg-amber-400/90 text-slate-950 shadow-xs'
                              : 'bg-white/80 dark:bg-slate-900/80 text-slate-400 hover:text-amber-500 opacity-75 group-hover:opacity-100'
                          }`}
                        >
                          <Star className={`w-3 h-3 ${isFav ? 'fill-slate-950' : ''}`} />
                        </button>
                      )}

                      {inCartQty > 0 && (
                        <span className="pointer-events-none absolute top-1 left-1 z-10 min-w-[20px] h-5 px-1 rounded bg-teal-700 text-white text-[11px] font-bold flex items-center justify-center tabular-nums shadow">
                          {inCartQty}
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={() => addToCart(product, variant)}
                        className="flex-1 flex flex-col justify-between text-right w-full"
                      >
                        <div className="h-16 sm:h-20 w-full bg-slate-100 dark:bg-slate-800 relative overflow-hidden">
                          {variant.isWeighable && (
                            <span className="absolute bottom-1 right-1 z-10 px-1.5 py-0.5 rounded bg-slate-900/80 text-white text-[11px] font-bold inline-flex items-center gap-0.5">
                              <Scale className="w-2.5 h-2.5 text-teal-400" />
                              <span>ميزان</span>
                            </span>
                          )}
                          <PosProductThumb
                            src={normalizeProductImages(product)[0]}
                            alt={product.name}
                            imgClassName="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                            fallback={
                              <div className="w-full h-full flex flex-col items-center justify-center gap-0.5 text-slate-400 text-[11px] font-semibold px-1.5 text-center leading-tight">
                                <Package className="w-4 h-4 opacity-70" />
                                <span className="line-clamp-1">{product.name}</span>
                              </div>
                            }
                          />
                        </div>
                        <div className="p-2 space-y-1 w-full">
                          <div className="text-[11px] font-bold text-slate-900 dark:text-slate-100 line-clamp-1 leading-tight">
                            {product.name}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between gap-1">
                            <span className="truncate">{variant.name}</span>
                            <span
                              className={`tabular-nums shrink-0 ${
                                !isProductStockable(product)
                                  ? 'text-violet-600 dark:text-violet-400 font-semibold text-[10px]'
                                  : stock < 0
                                  ? 'text-rose-600 dark:text-rose-400 font-bold'
                                  : stock === 0
                                  ? 'text-rose-500 font-semibold'
                                  : stock <= variant.lowStockThreshold
                                  ? 'text-amber-600 font-semibold'
                                  : ''
                              }`}
                            >
                              {!isProductStockable(product) ? 'غير مخزني' : stock < 0 ? `سالب: ${stock}` : stock}
                            </span>
                          </div>
                          <div className="pt-0.5 flex items-center justify-between border-t border-slate-100 dark:border-slate-800">
                            <span className="text-xs font-bold text-teal-700 dark:text-teal-400 tabular-nums">
                              {formatMoney(variant.price)}
                            </span>
                            <span className="text-[11px] font-mono-tabular text-slate-400">
                              {variant.pluCode ? `PLU ${variant.pluCode}` : (variant.barcode || variant.sku || '').slice(-4)}
                            </span>
                          </div>
                        </div>
                      </button>
                    </div>
                  );
                })}
              </div>
              {flattenedVariants.length > displayedVariants.length && (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    onClick={() => setVisibleVariantLimit((prev) => prev + POS_GRID_PAGE_SIZE)}
                    className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-bold text-teal-700 dark:text-teal-400"
                  >
                    عرض المزيد من الأصناف (متبقي {flattenedVariants.length - displayedVariants.length})
                  </button>
                </div>
              )}
            </div>
          )}
          </div>
        </div>

        {/* Left Zone: Full-Height Cart & Checkout Trigger */}
        <div
          className={`${
            posMobilePane === 'cart' ? 'flex' : 'hidden lg:flex'
          } lg:col-span-5 xl:col-span-4 2xl:col-span-3 lg:h-full lg:min-h-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex-col overflow-hidden shadow-xs`}
        >
          {/* Cart Header */}
          <div className="relative z-10 shrink-0 p-3 sm:p-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setPosMobilePane('products')}
                className="lg:hidden p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                title="العودة للأصناف"
                aria-label="العودة للأصناف"
              >
                <ArrowRight className="w-4 h-4" />
              </button>
              <ShoppingCart className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
              <span className="text-sm font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap tabular-nums">
                سلة البيع ({totalCartItems})
              </span>
            </div>
            <div className="flex items-center gap-1.5 min-w-0 flex-1 justify-end">
              <select
                data-testid="pos-customer-select"
                value={selectedCustomerId || cashCustomer.id}
                onChange={(e) => {
                  const val = e.target.value;
                  setSelectedCustomerId(val);
                  const cust = customers.find((x) => x.id === val);
                  if (!val || isSystemCashCustomer(cust)) {
                    // Keep the chosen sales rep intact for cash invoices
                    return;
                  }
                  setSelectedSalesRepId(cust?.salesRepId || '');
                  if (salesReps.some((r) => r.active)) {
                    setSalesRepSearch('');
                    setShowSalesRepModal(true);
                  }
                }}
                className="text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 min-w-0 flex-1 max-w-[165px]"
              >
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {isSystemCashCustomer(c) ? `${c.name} (ثابت)` : c.name}
                  </option>
                ))}
              </select>
              {salesReps.some((r) => r.active) && (
                <button
                  type="button"
                  data-testid="pos-select-sales-rep-btn"
                  onClick={() => {
                    setSalesRepSearch('');
                    setShowSalesRepModal(true);
                  }}
                  title="اختيار أو تغيير المندوب"
                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300 text-[11px] font-semibold max-w-[125px] truncate shrink-0 hover:bg-teal-100/70"
                >
                  <Users className="w-3 h-3 shrink-0" />
                  <span className="truncate">
                    {salesReps.find((r) => r.id === selectedSalesRepId)?.name || 'اختر المندوب'}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowAddCustomer(true)}
                title="إضافة عميل سريع (Alt+N)"
                aria-label="إضافة عميل سريع"
                className="relative group p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <PosTooltip label="إضافة عميل سريع" shortcut="Alt+N" align="left" />
              </button>
              <button
                type="button"
                onClick={handleClearCartWithUndo}
                disabled={cart.length === 0}
                title="إفراغ السلة (Alt+Delete)"
                aria-label="إفراغ السلة"
                className="relative group p-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-35 disabled:pointer-events-none shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <PosTooltip label="إفراغ السلة" shortcut="Alt+Del" align="left" />
              </button>
            </div>
          </div>

          {/* Cart Items */}
          <div ref={cartScrollRef} className="relative min-h-[220px] flex-1 lg:min-h-0 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {cart.length === 0 ? (
              <div className="h-full min-h-[220px] flex flex-col items-center justify-center p-8 text-center text-xs text-slate-500 space-y-3">
                <ShoppingCart className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-700" />
                <div>امسح باركوداً أو اضغط على أي صنف لإضافته إلى الفاتورة.</div>
                {clearedCartSnapshot && (
                  <div className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200">
                    <span>تم إفراغ السلة ({clearedCartSnapshot.cart.length} أصناف).</span>
                    <button
                      type="button"
                      onClick={handleUndoClearCart}
                      className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold transition-colors"
                    >
                      تراجع
                    </button>
                  </div>
                )}
              </div>
            ) : (
              cart.map((line) => {
                const lineKey = getCartLineKey(line);
                const lineStockable = isProductStockable(line.product);
                const multiEnabled = isMultiUnitEnabled(currentTenant.settings);
                const effUnits = getEffectiveVariantUnits(line.variant, currentTenant.settings);
                const showUnitSelect = multiEnabled && effUnits.length > 1;
                const lineUnitId = line.unitId || line.variant.unitId;
                const lineCf = getCartLineCf(line);
                const linePrice = getCartLineUnitPrice(line);
                const lineCost = getCartLineUnitCost(line);
                const unitName =
                  line.unitName ||
                  units.find((u) => u.id === lineUnitId)?.shortName ||
                  'حبة';
                const step = line.variant.isWeighable ? 0.25 : 1;
                const branchStock = getVariantWarehouseStock(line.variant, activeWarehouse?.id, currentBranch.id, warehouses);
                const totalVariantBaseInCart = cart
                  .filter((l) => l.variant.id === line.variant.id)
                  .reduce((s, l) => s + convertQtyToBase(l.qty, getCartLineCf(l)), 0);
                const otherBaseInCart = Math.max(0, totalVariantBaseInCart - convertQtyToBase(line.qty, lineCf));
                const projectedAfterSale = roundStockQty(branchStock - totalVariantBaseInCart);
                const isLowAfterSale =
                  lineStockable &&
                  projectedAfterSale >= 0 &&
                  projectedAfterSale <= Math.max(0, line.variant.lowStockThreshold || 0);
                const minMarginThreshold = Number(currentTenant.settings.minMarginPercent ?? 0);
                const itemMarginPct =
                  lineCost > 0 ? computeMarginPercent(linePrice, lineCost) : null;
                const isLowMargin =
                  minMarginThreshold > 0 && itemMarginPct !== null && itemMarginPct < minMarginThreshold;
                const isHighlighted = lastAddedVariantId === lineKey;
                return (
                  <div
                    key={lineKey}
                    ref={(el) => {
                      cartItemRefs.current[lineKey] = el;
                    }}
                    className={`p-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 text-xs transition-colors duration-300 ${
                      isHighlighted
                        ? 'bg-teal-50/95 dark:bg-teal-950/50 ring-2 ring-inset ring-teal-500/80'
                        : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                    }`}
                  >
                    <div className="w-10 h-10 rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 shrink-0 flex items-center justify-center">
                      <PosProductThumb
                        src={normalizeProductImages(line.product)[0]}
                        alt={line.product.name}
                        imgClassName="w-full h-full object-cover"
                        fallback={
                          <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                            {line.product.name.slice(0, 2)}
                          </span>
                        }
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-slate-900 dark:text-slate-100 truncate flex items-center gap-1">
                        {line.variant.isWeighable && <Scale className="w-3 h-3 text-teal-600 shrink-0" />}
                        <span className="truncate">{line.product.name}</span>
                        {!lineStockable && (
                          <span className="shrink-0 px-1.5 py-0.5 rounded bg-violet-100 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300 text-[10px] font-bold">
                            غير مخزني
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums flex flex-wrap items-center gap-1.5">
                        <span>
                          {line.variant.name} · {unitName} · {formatMoney(linePrice)}
                        </span>
                        {showUnitSelect && (
                          <select
                            data-testid={`cart-unit-select-${line.variant.id}`}
                            value={lineUnitId}
                            onChange={(e) => {
                              const nextUnitId = e.target.value;
                              const nextVu = effUnits.find((vu) => vu.unitId === nextUnitId);
                              if (!nextVu) return;
                              const nextUnitName =
                                units.find((u) => u.id === nextVu.unitId)?.shortName ||
                                units.find((u) => u.id === nextVu.unitId)?.name ||
                                'حبة';
                              const nextPrice = resolveVariantUnitPrice(
                                line.variant,
                                nextVu,
                                Math.max(2, currentTenant.settings.decimals)
                              );
                              const nextCost = resolveVariantUnitCost(line.variant, nextVu, 4);
                              const nextKey = `${line.variant.id}::${nextVu.unitId}`;
                              setCart((prev) => {
                                const dupIdx = prev.findIndex((l) => getCartLineKey(l) === nextKey);
                                if (dupIdx >= 0 && getCartLineKey(prev[dupIdx]) !== lineKey) {
                                  return prev
                                    .filter((l) => getCartLineKey(l) !== lineKey)
                                    .map((l) =>
                                      getCartLineKey(l) === nextKey
                                        ? { ...l, qty: Number((l.qty + line.qty).toFixed(3)) }
                                        : l
                                    );
                                }
                                return prev.map((l) =>
                                  getCartLineKey(l) === lineKey
                                    ? {
                                        ...l,
                                        unitId: nextVu.unitId,
                                        variantUnitId: nextVu.isBase ? undefined : nextVu.id,
                                        unitName: nextUnitName,
                                        conversionFactor: nextVu.conversionFactor,
                                        unitPrice: nextPrice,
                                        unitCost: nextCost,
                                      }
                                    : l
                                );
                              });
                            }}
                            className="rounded border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200 px-1.5 py-0.5 text-[11px] font-bold"
                            title="اختر وحدة البيع"
                          >
                            {effUnits.map((vu) => {
                              const uLabel =
                                units.find((u) => u.id === vu.unitId)?.shortName ||
                                units.find((u) => u.id === vu.unitId)?.name ||
                                vu.unitId;
                              const uPrice = resolveVariantUnitPrice(
                                line.variant,
                                vu,
                                Math.max(2, currentTenant.settings.decimals)
                              );
                              return (
                                <option key={vu.id} value={vu.unitId}>
                                  {uLabel} ({formatMoney(uPrice)})
                                </option>
                              );
                            })}
                          </select>
                        )}
                        {lineStockable && projectedAfterSale < 0 ? (
                          <span className="px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-[11px] font-bold">
                            بيع بالسالب (سيصبح {projectedAfterSale})
                          </span>
                        ) : (
                          isLowAfterSale && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[11px] font-bold">
                              {projectedAfterSale === 0
                                ? 'سينفد المخزون بعد البيع'
                                : `قرب النفاد (متبقي ${projectedAfterSale})`}
                            </span>
                          )
                        )}
                        {isLowMargin && itemMarginPct !== null && (
                          <span className="px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-[11px] font-bold">
                            هامش منخفض ({itemMarginPct.toFixed(1)}%)
                          </span>
                        )}
                      </div>
                      {lineStockable && ((branchBatchesByVariant.get(line.variant.id)?.length || 0) > 0 ||
                        (branchInStockSerialsByVariant.get(line.variant.id)?.length || 0) > 0) && (
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          {(branchBatchesByVariant.get(line.variant.id)?.length || 0) > 0 && (
                            <select
                              value={line.batchId || ''}
                              onChange={(e) => {
                                const nextBatchId = e.target.value || undefined;
                                setCart((prev) =>
                                  prev.map((l) =>
                                    getCartLineKey(l) === lineKey ? { ...l, batchId: nextBatchId } : l
                                  )
                                );
                              }}
                              className="max-w-full rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-1.5 py-0.5 text-[11px] font-semibold"
                              title="اختر الدفعة التشغيلية (FEFO)"
                            >
                              <option value="">بدون تحديد دفعة</option>
                              {(branchBatchesByVariant.get(line.variant.id) || []).map((b) => (
                                <option key={b.id} value={b.id}>
                                  دفعة {b.batchNumber} · انتهاء {b.expiryDate} ({b.qty})
                                </option>
                              ))}
                            </select>
                          )}
                          {(branchInStockSerialsByVariant.get(line.variant.id)?.length || 0) > 0 && (
                            <div className="flex flex-wrap items-center gap-1">
                              {(line.serialIds || []).map((sid) => {
                                const rec = serialRecords.find((s) => s.id === sid);
                                if (!rec) return null;
                                return (
                                  <span
                                    key={sid}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 text-[10px] font-mono-tabular font-bold text-teal-800 dark:text-teal-200"
                                  >
                                    {rec.serialNumber}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setCart((prev) =>
                                          prev.map((l) =>
                                            getCartLineKey(l) === lineKey
                                              ? {
                                                  ...l,
                                                  serialIds: (l.serialIds || []).filter((x) => x !== sid),
                                                }
                                              : l
                                          )
                                        )
                                      }
                                      className="text-rose-600 hover:text-rose-800"
                                      title="إزالة السيريال"
                                    >
                                      ×
                                    </button>
                                  </span>
                                );
                              })}
                              {(line.serialIds?.length || 0) < Math.max(1, Math.ceil(line.qty)) && (
                                <select
                                  value=""
                                  onChange={(e) => {
                                    const picked = e.target.value;
                                    if (!picked) return;
                                    setCart((prev) =>
                                      prev.map((l) =>
                                        getCartLineKey(l) === lineKey
                                          ? {
                                              ...l,
                                              serialIds: [...(l.serialIds || []), picked],
                                            }
                                          : l
                                      )
                                    );
                                  }}
                                  className="max-w-full rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-1.5 py-0.5 text-[11px]"
                                  title="ربط رقم تسلسلي / IMEI"
                                >
                                  <option value="">+ اختر سيريال ({line.serialIds?.length || 0}/{Math.max(1, Math.ceil(line.qty))})</option>
                                  {(branchInStockSerialsByVariant.get(line.variant.id) || [])
                                    .filter((s) => !(line.serialIds || []).includes(s.id))
                                    .map((s) => (
                                      <option key={s.id} value={s.id}>
                                        {s.serialNumber}
                                      </option>
                                    ))}
                                </select>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setCart((prev) =>
                            prev
                              .map((l) =>
                                getCartLineKey(l) === lineKey
                                  ? { ...l, qty: Number((l.qty - step).toFixed(3)) }
                                  : l
                              )
                              .filter((l) => l.qty > 0)
                          )
                        }
                        className="w-6 h-7 rounded-lg border border-slate-200 dark:border-slate-700 font-bold hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        -
                      </button>
                      <input
                        type="number"
                        step={line.variant.isWeighable ? '0.001' : '1'}
                        min="0.001"
                        value={line.qty}
                        onChange={(e) => {
                          const val = parseFloat(e.target.value);
                          if (Number.isNaN(val) || val <= 0) return;
                          const rounded = Number(val.toFixed(3));
                          const nextBase = roundStockQty(otherBaseInCart + convertQtyToBase(rounded, lineCf));
                          if (lineStockable && !allowNegativeStock && nextBase > branchStock + 0.0001) {
                            notifyToast('warning', `الحد الأقصى المتوفر في المخزن هو ${branchStock}.`);
                            return;
                          }
                          setCart((prev) =>
                            prev.map((l) =>
                              getCartLineKey(l) === lineKey ? { ...l, qty: rounded } : l
                            )
                          );
                        }}
                        className="w-14 text-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 py-1 font-bold tabular-nums text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const nextQty = Number((line.qty + step).toFixed(3));
                          const nextBase = roundStockQty(otherBaseInCart + convertQtyToBase(nextQty, lineCf));
                          if (lineStockable && !allowNegativeStock && nextBase > branchStock + 0.0001) {
                            notifyToast('warning', `الكمية المطلوبة تتجاوز المتوفر (${branchStock}) في ${currentBranch.name}.`);
                            return;
                          }
                          setCart((prev) =>
                            prev.map((l) =>
                              getCartLineKey(l) === lineKey
                                ? { ...l, qty: nextQty }
                                : l
                            )
                          );
                        }}
                        className="w-6 h-7 rounded-lg border border-slate-200 dark:border-slate-700 font-bold hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        +
                      </button>
                      {canScale && scaleWeight > 0 && (
                        <button
                          type="button"
                          title={`تطبيق وزن الميزان (${scaleWeight.toFixed(3)} كجم)`}
                          onClick={() => {
                            const nextBase = roundStockQty(otherBaseInCart + convertQtyToBase(scaleWeight, lineCf));
                            if (lineStockable && !allowNegativeStock && nextBase > branchStock + 0.0001) {
                              notifyToast('warning', `الوزن (${scaleWeight}) يتجاوز المتوفر (${branchStock}).`);
                              return;
                            }
                            setCart((prev) =>
                              prev.map((l) =>
                                getCartLineKey(l) === lineKey ? { ...l, qty: scaleWeight } : l
                              )
                            );
                          }}
                          className="p-1.5 rounded-lg border border-teal-200 dark:border-teal-800 text-teal-700 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/30"
                        >
                          <Scale className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                    <div className="w-20 text-left font-bold text-slate-900 dark:text-slate-100 tabular-nums shrink-0">
                      {formatMoney(linePrice * line.qty)}
                    </div>
                    <button
                      onClick={() => setCart((prev) => prev.filter((l) => getCartLineKey(l) !== lineKey))}
                      className="text-slate-400 hover:text-rose-600 p-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>

          {/* Totals & Discount */}
          <div className="shrink-0 p-3.5 sm:p-4 bg-slate-50 dark:bg-slate-950/60 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs">
            <div className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>المجموع الفرعي</span>
              <span className="tabular-nums font-semibold">{formatMoney(subtotal)}</span>
            </div>
            {effectiveDiscount > 0 && (
              <div className="flex justify-between text-amber-700 dark:text-amber-400 font-semibold">
                <span>قيمة الخصم المخصومة</span>
                <span className="tabular-nums">-{formatMoney(effectiveDiscount)}</span>
              </div>
            )}
            {effectiveTaxRate > 0 && (
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>الضريبة ({effectiveTaxRate}%)</span>
                <span className="tabular-nums">{formatMoney(tax)}</span>
              </div>
            )}
            <div className="flex justify-between items-center text-lg font-bold text-slate-900 dark:text-slate-100 pt-2.5 border-t border-slate-200 dark:border-slate-800">
              <span>الصافي المستحق</span>
              <span className="tabular-nums text-teal-700 dark:text-teal-400 text-xl">{formatMoney(netTotal)}</span>
            </div>
          </div>

          {/* Checkout Trigger & Quick Cart Actions */}
          <div className="shrink-0 p-3.5 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <button
              onClick={openCheckoutModal}
              disabled={cart.length === 0}
              className="w-full py-3.5 px-4 rounded-xl bg-teal-700 text-white text-sm font-bold hover:bg-teal-800 disabled:opacity-45 flex items-center justify-between transition-colors shadow-xs"
            >
              <span className="flex items-center gap-2">
                <CreditCard className="w-5 h-5" />
                <span>إنهاء الفاتورة والدفع</span>
                <kbd className="hidden sm:inline-block text-[11px] font-mono-tabular px-1.5 py-0.5 rounded bg-white/15 border border-white/25">F4</kbd>
              </span>
              <span className="tabular-nums font-bold">{formatMoney(netTotal)}</span>
            </button>

            <div className={`grid gap-2 ${quickCardMethod ? 'grid-cols-2' : 'grid-cols-1'}`}>
              <button
                type="button"
                onClick={() => void handleQuickPay('cash')}
                disabled={cart.length === 0 || isSubmittingSale || !activeShift}
                className="py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-45 flex items-center justify-center gap-1.5 transition-colors"
                title="إتمام سريع نقداً دون فتح نافذة الدفع"
              >
                <Zap className="w-3.5 h-3.5" />
                <span>دفع نقدي سريع</span>
              </button>
              {quickCardMethod && (
                <button
                  type="button"
                  onClick={() => void handleQuickPay('card')}
                  disabled={cart.length === 0 || isSubmittingSale || !activeShift}
                  className="py-2 px-3 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold disabled:opacity-45 flex items-center justify-center gap-1.5 transition-colors"
                  title={`إتمام سريع عبر ${quickCardMethod.name}`}
                >
                  <CreditCard className="w-3.5 h-3.5" />
                  <span>دفع {quickCardMethod.name}</span>
                </button>
              )}
            </div>

            {installmentsEnabled && (
              <button
                type="button"
                onClick={openInstallmentModal}
                disabled={cart.length === 0}
                className="w-full py-2.5 px-4 rounded-xl border border-teal-600 dark:border-teal-500 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200 text-xs font-extrabold hover:bg-teal-100 dark:hover:bg-teal-900/50 disabled:opacity-45 flex items-center justify-between transition-colors"
              >
                <span className="flex items-center gap-2">
                  <CalendarClock className="w-4 h-4" />
                  <span>بيع بالتقسيط (جدول أقساط)</span>
                </span>
                <span className="tabular-nums font-bold">{formatMoney(netTotal)}</span>
              </button>
            )}

            {can('pos.hold') && (
              <button
                onClick={handleHoldCurrentCart}
                disabled={cart.length === 0}
                title="تعليق الفاتورة (F8)"
                className="w-full py-2 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 flex items-center justify-center gap-1.5"
              >
                <PauseCircle className="w-3.5 h-3.5" />
                <span>تعليق (F8)</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Compact Sticky Mobile/Tablet POS Bottom Bar (when viewing Products Grid) */}
      {posMobilePane === 'products' && (
        <div className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 px-3 py-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] shadow-[0_-4px_16px_rgba(15,23,42,0.08)] flex items-center justify-between gap-2 no-print">
          <button
            type="button"
            onClick={() => setPosMobilePane('cart')}
            className="flex-1 min-w-0 flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-teal-700 text-white text-xs font-bold shadow-xs"
          >
            <span className="flex items-center gap-1.5 truncate">
              <ShoppingCart className="w-4 h-4 shrink-0" />
              <span className="truncate">السلة والدفع ({totalCartItems})</span>
            </span>
            <span className="tabular-nums font-extrabold shrink-0">{formatMoney(netTotal)}</span>
          </button>
          {cart.length > 0 && activeShift && (
            <button
              type="button"
              onClick={() => void handleQuickPay('cash')}
              disabled={isSubmittingSale}
              className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1 shrink-0 disabled:opacity-50"
            >
              <Zap className="w-4 h-4" />
              <span>نقدي</span>
            </button>
          )}
        </div>
      )}

      {/* Dedicated Checkout & Payment Popup Modal */}
      {showCheckoutModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="إنهاء الفاتورة وتحصيل الدفع"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isSubmittingSale) setShowCheckoutModal(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-2.5 sm:p-4"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-lg max-h-[92dvh] flex flex-col overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">إنهاء الفاتورة وتحصيل الدفع</h3>
                <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  عدد الأصناف: {totalCartItems} · العميل: {customers.find((c) => c.id === selectedCustomerId)?.name || cashCustomer.name}
                </div>
              </div>
              <button
                type="button"
                aria-label="إغلاق نافذة الدفع"
                onClick={() => setShowCheckoutModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs max-h-[75vh] overflow-y-auto">
              {/* Total Amount Banner */}
              <div className="p-4 rounded-xl bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 flex items-center justify-between">
                <div>
                  <div className="text-teal-800 dark:text-teal-300 font-semibold">الإجمالي المستحق للدفع</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                    فرعي: {formatMoney(subtotal)} {effectiveDiscount > 0 ? `· خصم: -${formatMoney(effectiveDiscount)}` : ''}{' '}
                    {tax > 0 ? `· ضريبة: ${formatMoney(tax)}` : ''}
                  </div>
                </div>
                <div className="text-2xl font-bold text-teal-700 dark:text-teal-300 tabular-nums">
                  {formatMoney(netTotal)}
                </div>
              </div>

              {/* Invoice-Level Discount Field inside Checkout Modal */}
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-800 dark:text-slate-200">الخصم على إجمالي الفاتورة</span>
                  {canDiscount ? (
                    <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden text-[11px]">
                      <button
                        type="button"
                        onClick={() => setDiscountMode('amount')}
                        className={`px-2.5 py-1 font-bold ${
                          discountMode === 'amount'
                            ? 'bg-teal-700 text-white'
                            : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        مبلغ ({currentTenant.settings.currency})
                      </button>
                      <button
                        type="button"
                        onClick={() => setDiscountMode('percent')}
                        className={`px-2.5 py-1 font-bold ${
                          discountMode === 'percent'
                            ? 'bg-teal-700 text-white'
                            : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        نسبة (%)
                      </button>
                    </div>
                  ) : (
                    <span className="text-[11px] text-amber-600 font-semibold">الخصم غير مصرح به لحسابك</span>
                  )}
                </div>

                {canDiscount && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      {[0, 5, 10, 15].map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          onClick={() => {
                            if (pct === 0) {
                              setDiscountInput('');
                            } else {
                              setDiscountMode('percent');
                              setDiscountInput(String(pct));
                            }
                          }}
                          className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-teal-600 font-semibold tabular-nums"
                        >
                          {pct === 0 ? 'بدون' : `${pct}%`}
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        inputMode="decimal"
                        dir="ltr"
                        value={discountInput}
                        onChange={(e) => handleDiscountInputChange(e.target.value)}
                        placeholder={`0.${'0'.repeat(currentTenant.settings.decimals)}`}
                        className="w-32 text-left rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-sm font-bold font-mono-tabular tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
                      />
                      <span className="text-[11px] text-slate-500 tabular-nums font-semibold">
                        = -{formatMoney(effectiveDiscount)}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* Multi-Invoice Type Selector & Print Format Selector */}
              {isMultiInvoiceMode && (
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-900 dark:text-slate-100">نوع الفاتورة (نظام الفواتير المتعدد)</span>
                    <span className="text-[11px] text-slate-500">
                      {getInvoiceCategoryLabel(effectiveCategory)}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { id: 'cash', label: 'فاتورة نقدية', desc: 'سداد فوري' },
                        { id: 'credit', label: 'فاتورة آجلة', desc: 'ذمة عميل (A4 إجباري)' },
                        { id: 'cash_under_collection', label: 'نقدية تحت التحصيل', desc: 'تحصيل لاحق (A4 إجباري)' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setInvoiceCategory(opt.id)}
                        className={`p-2.5 rounded-xl border text-right transition-colors ${
                          invoiceCategory === opt.id
                            ? 'border-teal-700 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200'
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <div className="font-bold text-xs">{opt.label}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{opt.desc}</div>
                      </button>
                    ))}
                  </div>

                  {/* Print Format Choice BEFORE Completing the Invoice */}
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-800 dark:text-slate-200">نظام الطباعة قبل إتمام الفاتورة</span>
                      {isMandatoryA4Category(effectiveCategory) && (
                        <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          الافتراضي لهذا النوع: A4 (قابل للتغيير)
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedPrintFormat('thermal')}
                        className={`py-2 px-3 rounded-lg border font-bold text-xs flex items-center justify-center gap-1.5 ${
                          selectedPrintFormat === 'thermal'
                            ? 'border-teal-700 bg-teal-700 text-white'
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <Receipt className="w-3.5 h-3.5" />
                        <span>فاتورة حرارية (Thermal)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedPrintFormat('a4')}
                        className={`py-2 px-3 rounded-lg border font-bold text-xs flex items-center justify-center gap-1.5 ${
                          selectedPrintFormat === 'a4'
                            ? 'border-teal-700 bg-teal-700 text-white'
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                        <span>تصميم A4 المعتمد</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Walk-in cash customer hides customer/rep request; defined customer shows read-only summary (rep chosen via popup on main POS screen) */}
              {(() => {
                const selectedCust = customers.find((x) => x.id === selectedCustomerId);
                const selectedRep = salesReps.find((x) => x.id === effectiveSalesRepId);
                const isExpanded = showCheckoutPartyMobile || missingCustomerForCategory || missingSalesRepForCategory;
                return (
                  <div className="space-y-2.5">
                    {(missingCustomerForCategory || missingSalesRepForCategory) && (
                      <div
                        role="alert"
                        className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50/80 dark:bg-rose-950/30 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-800 dark:text-rose-200"
                      >
                        <span className="font-bold">{missingPartyMessage}</span>
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {missingCustomerForCategory && (
                            <button
                              type="button"
                              onClick={() => setShowCheckoutModal(false)}
                              className="px-2.5 py-1 rounded-lg bg-rose-700 text-white font-bold text-[11px] hover:bg-rose-800"
                            >
                              العودة لاختيار العميل
                            </button>
                          )}
                          {salesReps.some((r) => r.active) && missingSalesRepForCategory && (
                            <button
                              type="button"
                              onClick={() => {
                                setSalesRepSearch('');
                                setShowSalesRepModal(true);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-teal-700 text-white font-bold text-[11px] hover:bg-teal-800"
                            >
                              اختيار المندوب
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {(selectedCust || effectiveCategory === 'cash' || salesReps.some((r) => r.active)) && (
                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 min-w-0">
                          <div className="min-w-0 truncate">
                            <span className="text-slate-500">العميل: </span>
                            <strong className="text-slate-900 dark:text-slate-100">
                              {selectedCust?.name || cashCustomer.name}
                            </strong>
                            {selectedCust && !isSystemCashCustomer(selectedCust) && selectedCust.phone && (
                              <span className="text-slate-400 mr-1.5 tabular-nums">({selectedCust.phone})</span>
                            )}
                          </div>
                          {selectedRep && (
                            <div className="min-w-0 truncate">
                              <span className="text-slate-500">المندوب: </span>
                              <strong className="text-teal-700 dark:text-teal-400">{selectedRep.name}</strong>
                            </div>
                          )}
                        </div>
                        {salesReps.some((r) => r.active) && (
                          <button
                            type="button"
                            data-testid="pos-checkout-select-rep-btn"
                            onClick={() => {
                              setSalesRepSearch('');
                              setShowSalesRepModal(true);
                            }}
                            className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-bold text-slate-700 dark:text-slate-200 shrink-0"
                          >
                            {selectedRep ? 'تغيير المندوب' : 'اختيار المندوب'}
                          </button>
                        )}
                      </div>
                    )}

                    {(requiresCustomerAndRep || selectedCust) && (
                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 overflow-hidden">
                        <button
                          type="button"
                          onClick={() => setShowCheckoutPartyMobile((v) => !v)}
                          className="sm:hidden w-full px-3.5 py-2 flex items-center justify-between gap-2 text-right text-xs font-bold text-slate-700 dark:text-slate-200"
                        >
                          <span>{effectiveCategory === 'credit' ? 'تاريخ الاستحقاق والملاحظات' : 'ملاحظات الفاتورة'}</span>
                          {isExpanded ? (
                            <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                          )}
                        </button>
                        <div className={`${isExpanded ? 'block' : 'hidden'} sm:block p-3.5 space-y-2.5 border-t border-slate-200/70 dark:border-slate-800 sm:border-t-0`}>
                          {effectiveCategory === 'credit' && (
                            <div>
                              <label className="block mb-1 text-slate-500">تاريخ الاستحقاق (اختياري)</label>
                              <input
                                type="date"
                                value={creditDueDate}
                                onChange={(e) => setCreditDueDate(e.target.value)}
                                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 tabular-nums"
                              />
                            </div>
                          )}
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <div>
                              <label className="block mb-1 text-slate-500">ملاحظات الفاتورة (بالعربية)</label>
                              <input
                                type="text"
                                value={invoiceNotes}
                                onChange={(e) => setInvoiceNotes(e.target.value)}
                                placeholder="ملاحظات بالعربية..."
                                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5"
                              />
                            </div>
                            <div>
                              <label className="block mb-1 text-slate-500">ملاحظات الفاتورة (بالإنجليزية)</label>
                              <input
                                type="text"
                                dir="ltr"
                                value={invoiceNotesEn}
                                onChange={(e) => setInvoiceNotesEn(e.target.value)}
                                placeholder="English invoice notes..."
                                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-left"
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Multi-Payment Distribution (Cash Invoices Only) */}
              {effectiveCategory === 'cash' ? (
                <>
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-sm text-slate-900 dark:text-slate-100">طرق الدفع (توزيع تلقائي ذكي)</span>
                      <span className="text-[11px] text-slate-500">انقر على الطريقة لاختيارها كاملة أو وزّع المبلغ</span>
                    </div>
                    <div className="space-y-2">
                      {nonCreditActiveMethods.map((pm, idx) => {
                        const activeAmt = paymentAmounts[pm.id] || 0;
                        return (
                          <div
                            key={pm.id}
                            className={`p-2.5 rounded-xl border flex items-center justify-between gap-3 transition-colors ${
                              activeAmt > 0
                                ? 'border-teal-600 bg-teal-50/40 dark:bg-teal-950/20'
                                : 'border-slate-200 dark:border-slate-800'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => handleSelectPrimaryMethod(pm.id)}
                              className="text-right font-bold text-slate-800 dark:text-slate-200 hover:text-teal-700 flex-1"
                            >
                              {pm.name} {idx === 0 ? '(الأساسي)' : ''}
                            </button>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={paymentAmounts[pm.id] ?? ''}
                              onChange={(e) => handlePaymentInput(pm.id, e.target.value)}
                              placeholder="0.000"
                              className="w-32 text-left rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Cash Tendered & Change Calculator */}
                  {cashAllocated > 0 && (
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2.5">
                      <div className="flex items-center justify-between gap-3">
                        <label className="font-semibold text-slate-700 dark:text-slate-300">
                          المبلغ النقدي المستلم من العميل:
                        </label>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={cashTendered}
                          onChange={(e) => setCashTendered(e.target.value)}
                          className="w-32 text-left rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-sm font-bold tabular-nums"
                        />
                      </div>
                      {/* Quick Cash Denomination Buttons */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setCashTendered(cashAllocated.toFixed(currentTenant.settings.decimals))
                          }
                          className="px-2.5 py-1 rounded-lg border border-teal-300 dark:border-teal-700 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300 text-[11px] font-bold hover:bg-teal-100 dark:hover:bg-teal-900/50 transition-colors"
                        >
                          مطابق
                        </button>
                        {[0.25, 0.5, 1, 5, 10, 20].map((denom) => (
                          <button
                            key={denom}
                            type="button"
                            onClick={() =>
                              setCashTendered(denom.toFixed(currentTenant.settings.decimals))
                            }
                            className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-bold tabular-nums hover:border-teal-500 hover:bg-teal-50/50 dark:hover:bg-teal-950/30 transition-colors"
                          >
                            {denom < 1 ? denom.toFixed(3) : denom}
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center justify-between pt-1.5 border-t border-slate-200 dark:border-slate-800">
                        <span className="text-slate-600 dark:text-slate-300 font-semibold">الباقي للعميل (Change)</span>
                        <span className="text-lg font-extrabold text-emerald-700 dark:text-emerald-400 tabular-nums">
                          {formatMoney(changeDue)}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Payment Validation Status */}
                  <div className="flex items-center justify-between px-1 text-xs">
                    <span className="text-slate-500">إجمالي الموزّع على طرق الدفع:</span>
                    <span
                      className={`font-bold tabular-nums ${
                        Math.abs(totalPaid - netTotal) <= 0.01 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600'
                      }`}
                    >
                      {formatMoney(totalPaid)} / {formatMoney(netTotal)}
                    </span>
                  </div>
                </>
              ) : (
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 space-y-1.5 text-xs">
                  <div className="font-bold text-slate-900 dark:text-slate-100">
                    المعالجة المحاسبية والمالية التلقائية
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                    {effectiveCategory === 'credit'
                      ? 'سيتم ترحيل الفاتورة إلى حساب الذمم المدينة للعملاء (120301) ولن تُحتسب ضمن النقدية الفعلية بالصندوق إلا عند السداد بسند قبض.'
                      : 'سيتم ترحيل الفاتورة إلى حساب نقدية تحت التحصيل (120103) ولن تدخل درج الكاشير إلا عند تحصيلها وإصدار سند قبض.'}
                  </p>
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setShowCheckoutModal(false)}
                className="px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                رجوع للسلة
              </button>
              <button
                type="button"
                onClick={handleCheckout}
                disabled={
                  isSubmittingSale ||
                  (effectiveCategory === 'cash' && Math.abs(totalPaid - netTotal) > 0.01) ||
                  missingCustomerForCategory ||
                  missingSalesRepForCategory
                }
                title={missingPartyMessage || undefined}
                className="flex-1 py-2.5 px-4 rounded-xl bg-teal-700 text-white text-sm font-bold hover:bg-teal-800 disabled:opacity-45 disabled:cursor-not-allowed flex items-center justify-center gap-2 transition-colors"
              >
                <Check className="w-4 h-4" />
                <span>
                  {isSubmittingSale
                    ? 'جاري إصدار الفاتورة...'
                    : effectiveCategory === 'credit'
                    ? 'اعتماد الفاتورة الآجلة وطباعة A4'
                    : effectiveCategory === 'cash_under_collection'
                    ? 'إصدار تحت التحصيل وطباعة A4'
                    : effectivePrintFormat === 'a4'
                    ? 'تأكيد الدفع وإصدار الفاتورة (A4)'
                    : 'تأكيد الدفع وإصدار الفاتورة حرارياً'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Dedicated Installment Sale Modal (triggered ONLY from button under cart) */}
      {showInstallmentModal && installmentsEnabled && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="بيع بالتقسيط وإنشاء جدول الأقساط"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isSubmittingSale) setShowInstallmentModal(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-2.5 sm:p-4"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-2xl max-h-[92dvh] flex flex-col overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-teal-50/50 dark:bg-teal-950/25">
              <div>
                <h3 className="font-extrabold text-base text-slate-900 dark:text-slate-100">
                  إتمام البيع بالتقسيط وإنشاء جدول الأقساط
                </h3>
                <div className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 tabular-nums">
                  عدد الأصناف: {totalCartItems} · صافي الفاتورة: {formatMoney(netTotal)}
                </div>
              </div>
              <button
                type="button"
                aria-label="إغلاق نافذة التقسيط"
                onClick={() => setShowInstallmentModal(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs overflow-y-auto flex-1">
              <div className="p-3.5 rounded-xl bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-teal-900 dark:text-teal-200 font-bold">إجمالي الفاتورة للتقسيط</div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums mt-0.5">
                    فرعي: {formatMoney(subtotal)} {effectiveDiscount > 0 ? `· خصم: -${formatMoney(effectiveDiscount)}` : ''}{' '}
                    {tax > 0 ? `· ضريبة: ${formatMoney(tax)}` : ''}
                  </div>
                </div>
                <div className="text-2xl font-extrabold text-teal-700 dark:text-teal-300 tabular-nums">
                  {formatMoney(netTotal)}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <SearchablePicker
                  label="العميل (إلزامي للتقسيط)"
                  required
                  value={selectedCustomerId}
                  onChange={(val) => {
                    setSelectedCustomerId(val);
                    const c = customers.find((x) => x.id === val);
                    if (c?.salesRepId && !selectedSalesRepId) {
                      setSelectedSalesRepId(c.salesRepId);
                    }
                  }}
                  options={customers.map((c) => ({
                    value: c.id,
                    label: c.name,
                    sublabel: c.phone || undefined,
                    badge: c.accountNumber || undefined,
                    keywords: `${c.name} ${c.phone || ''} ${c.accountNumber || ''}`,
                  }))}
                  placeholder="ابحث باسم العميل أو الهاتف أو رقم الحساب..."
                  error={!selectedCustomerId}
                  onQuickAdd={() => setShowAddCustomer(true)}
                  quickAddLabel="إضافة عميل جديد"
                />

                <SearchablePicker
                  label="المندوب المسؤول"
                  value={selectedSalesRepId}
                  onChange={(val) => setSelectedSalesRepId(val)}
                  options={salesReps
                    .filter((r) => r.active)
                    .map((r) => ({
                      value: r.id,
                      label: r.name,
                      badge: r.code,
                      sublabel: r.phone || undefined,
                    }))}
                  placeholder="تلقائي من ملف العميل أو ابحث..."
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block mb-1 font-bold text-slate-700 dark:text-slate-300">
                    المقدم (الدفعة الأولى)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={instDownPayment}
                    onChange={(e) => setInstDownPayment(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-bold tabular-nums"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-bold text-slate-700 dark:text-slate-300">
                    طريقة دفع المقدم
                  </label>
                  <select
                    value={instDownPaymentMethodId}
                    onChange={(e) => setInstDownPaymentMethodId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 font-semibold"
                  >
                    {nonCreditActiveMethods.map((pm) => (
                      <option key={pm.id} value={pm.id}>
                        {pm.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block mb-1 font-bold text-slate-700 dark:text-slate-300">
                    عدد الأقساط
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="120"
                    value={instCount}
                    onChange={(e) => setInstCount(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-bold tabular-nums"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-bold text-slate-700 dark:text-slate-300">
                    قيمة القسط الواحد
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={instAmount}
                    onChange={(e) => setInstAmount(e.target.value)}
                    placeholder="مثال: 100"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-bold tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-end">
                <div>
                  <label className="block mb-1 font-bold text-slate-700 dark:text-slate-300">
                    تاريخ أول قسط *
                  </label>
                  <input
                    type="date"
                    value={instFirstDueDate}
                    onChange={(e) => setInstFirstDueDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-bold tabular-nums"
                  />
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <span className="text-slate-500 font-semibold">المبلغ المتبقي للتقسيط:</span>
                  <span className="font-extrabold text-sm text-teal-700 dark:text-teal-400 tabular-nums">
                    {formatMoney(Math.max(0, netTotal - (parseFloat(instDownPayment) || 0)))}
                  </span>
                </div>
              </div>

              <div>
                <label className="block mb-1 font-bold text-slate-700 dark:text-slate-300">
                  ملاحظات الفاتورة والخطة
                </label>
                <input
                  type="text"
                  value={invoiceNotes}
                  onChange={(e) => setInvoiceNotes(e.target.value)}
                  placeholder="ملاحظات اختيارية تظهر على الفاتورة وجدول الأقساط..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
                />
              </div>

              {installmentPreview && (
                installmentPreview.valid ? (
                  <div className="rounded-xl border border-teal-200 dark:border-teal-800 bg-white dark:bg-slate-950/40 p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="font-extrabold text-slate-800 dark:text-slate-200">
                        معاينة جدول الأقساط ({installmentPreview.installments.length} قسط)
                      </span>
                      <span className="tabular-nums text-slate-600 dark:text-slate-400">
                        {installmentPreview.installments.length > 1
                          ? `${installmentPreview.installments.length - 1} قسط × ${formatMoney(
                              installmentPreview.baseInstallmentAmount
                            )} + الأخير ${formatMoney(installmentPreview.lastInstallmentAmount)}`
                          : `قسط وحيد: ${formatMoney(installmentPreview.lastInstallmentAmount)}`}
                      </span>
                    </div>
                    {installmentPreview.differenceOnLast !== 0 && (
                      <div
                        className={`text-[11px] font-bold px-2.5 py-1.5 rounded-lg ${
                          installmentPreview.differenceOnLast < 0
                            ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                            : 'bg-sky-50 text-sky-800 dark:bg-sky-950/40 dark:text-sky-300'
                        }`}
                      >
                        {installmentPreview.differenceOnLast < 0
                          ? `تم خصم العجز (${formatMoney(Math.abs(installmentPreview.differenceOnLast))}) من القسط الأخير ليصبح ${formatMoney(installmentPreview.lastInstallmentAmount)}.`
                          : `تم إضافة الزيادة (${formatMoney(installmentPreview.differenceOnLast)}) على القسط الأخير ليصبح ${formatMoney(installmentPreview.lastInstallmentAmount)}.`}
                      </div>
                    )}
                    <div className="max-h-44 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                      <table className="w-full text-[11px]">
                        <thead className="bg-slate-50 dark:bg-slate-800 sticky top-0">
                          <tr>
                            <th className="py-1.5 px-2.5 text-right">التسلسل</th>
                            <th className="py-1.5 px-2.5 text-right">الاستحقاق</th>
                            <th className="py-1.5 px-2.5 text-left">القيمة</th>
                          </tr>
                        </thead>
                        <tbody>
                          {installmentPreview.installments.map((it) => (
                            <tr
                              key={it.number}
                              className={`border-t border-slate-100 dark:border-slate-800 ${
                                it.isLastAdjusted ? 'bg-amber-50/70 dark:bg-amber-950/20 font-bold' : ''
                              }`}
                            >
                              <td className="py-1.5 px-2.5">
                                {getInstallmentSequenceLabel(
                                  it.number,
                                  installmentPreview.installments.length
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
                  <div className="text-[11px] font-bold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-lg px-3 py-2">
                    {installmentPreview.error}
                  </div>
                )
              )}

              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                <strong className="text-slate-800 dark:text-slate-200">المعالجة المحاسبية: </strong>
                يُقيّد المقدم ({formatMoney(parseFloat(instDownPayment) || 0)}) فوراً على الخزينة/البنك، ويُرحَّل المتبقي ({formatMoney(Math.max(0, netTotal - (parseFloat(instDownPayment) || 0)))}) إلى ذمم العملاء (120301) وتُخصَم الأقساط منه بسندات قبض عند التحصيل (وتُرحَّل فواتير الوردية لدفتر الأستاذ عند إغلاق الوردية).
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setShowInstallmentModal(false)}
                className="px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                رجوع للسلة
              </button>
              <button
                type="button"
                onClick={handleInstallmentCheckout}
                disabled={isSubmittingSale || !selectedCustomerId || !installmentPreview?.valid}
                className="flex-1 py-2.5 px-4 rounded-xl bg-teal-700 text-white text-sm font-bold hover:bg-teal-800 disabled:opacity-45 flex items-center justify-center gap-2 transition-colors"
              >
                <Check className="w-4 h-4" />
                <span>
                  {isSubmittingSale
                    ? 'جاري إصدار فاتورة التقسيط...'
                    : 'اعتماد فاتورة التقسيط وطباعة الجدول والإيصالات'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Installment Plan Schedule & Receipts Modal after Checkout */}
      {createdInstallmentPlan && (
        <InstallmentPrintModal
          plan={createdInstallmentPlan}
          initialMode="schedule"
          onClose={() => {
            setCreatedInstallmentPlan(null);
            setPosMobilePane('products');
          }}
        />
      )}

      {/* Full Z-Report Modal for Shift Details & Shift Closing */}
      {zReportMode && activeShift && (
        <ZReportModal
          shift={activeShift}
          mode={zReportMode}
          onClose={() => setZReportMode(null)}
          onShiftClosed={(snapshot) => {
            resetPosForFreshShift();
            setClosedShiftPrintPreview(snapshot);
          }}
        />
      )}

      {/* Receipt / A4 / Letter Print Preview Modal */}
      <InvoicePrintModal
        invoice={receiptInvoice}
        defaultMode={posQuickPrintOverride === 'default' ? undefined : posQuickPrintOverride}
        onClose={() => {
          setReceiptInvoice(null);
          setPosQuickPrintOverride('default');
          setPosMobilePane('products');
        }}
      />

      {/* Quick Add Customer Modal */}
      {showAddCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm">إضافة عميل سريع</h3>
              <button onClick={() => setShowAddCustomer(false)}><X className="w-4 h-4" /></button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newCustName.trim()) return;
                const c = addQuickCustomer(newCustName.trim(), newCustPhone.trim(), {
                  accountNumber: newCustAccountNumber.trim() || undefined,
                  governorate: newCustGeo.governorate || undefined,
                  district: newCustGeo.district || undefined,
                  village: newCustGeo.village || undefined,
                  deliveryZoneId: newCustGeo.deliveryZoneId || undefined,
                  address: newCustAddress.trim() || undefined,
                  salesRepId: newCustSalesRepId || undefined,
                });
                setSelectedCustomerId(c.id);
                setSelectedSalesRepId(c.salesRepId || '');
                setNewCustName('');
                setNewCustPhone('');
                setNewCustAccountNumber('');
                setNewCustGeo({ governorate: '', district: '', village: '', deliveryZoneId: '' });
                setNewCustAddress('');
                setNewCustSalesRepId('');
                setShowAddCustomer(false);
                if (salesReps.some((r) => r.active)) {
                  setSalesRepSearch('');
                  setShowSalesRepModal(true);
                }
              }}
              className="space-y-3"
            >
              <input
                type="text"
                placeholder="اسم العميل *"
                value={newCustName}
                onChange={(e) => setNewCustName(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
              <input
                type="text"
                placeholder="رقم الهاتف *"
                value={newCustPhone}
                onChange={(e) => setNewCustPhone(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm tabular-nums"
              />
              <input
                type="text"
                placeholder="رقم الحساب (اختياري)"
                value={newCustAccountNumber}
                onChange={(e) => setNewCustAccountNumber(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono-tabular"
              />
              <CascadingGeoPicker
                zones={storeDeliveryZones}
                hierarchy={currentTenant.settings.deliveryHierarchy}
                activeOnly
                compact
                value={newCustGeo}
                onChange={setNewCustGeo}
              />
              <input
                type="text"
                placeholder="العنوان التفصيلي (الشارع / القطعة / المنزل)"
                value={newCustAddress}
                onChange={(e) => setNewCustAddress(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
              <select
                value={newCustSalesRepId}
                onChange={(e) => setNewCustSalesRepId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="">-- ربط بمندوب (اختياري) --</option>
                {salesReps
                  .filter((r) => r.active)
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.code} · {r.name}
                    </option>
                  ))}
              </select>
              <button type="submit" className="w-full py-2 rounded-lg bg-teal-700 text-white text-sm font-semibold">
                حفظ وربط بالفاتورة
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Calculator Modal */}
      {showCalculator && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="آلة حاسبة سريعة"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowCalculator(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-72 p-4 space-y-3">
            <div className="flex justify-between items-center">
              <span className="text-sm font-bold">آلة حاسبة سريعة</span>
              <button
                type="button"
                aria-label="إغلاق الآلة الحاسبة"
                onClick={() => setShowCalculator(false)}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 rounded-lg bg-slate-100 dark:bg-slate-950 text-left font-mono-tabular text-lg font-bold min-h-[48px]">
              {calcExpr || '0'}
            </div>
            <div className="grid grid-cols-4 gap-1.5 text-sm font-bold">
              {['7', '8', '9', '/', '4', '5', '6', '*', '1', '2', '3', '-', '0', '.', 'C', '+'].map((btn) => (
                <button
                  key={btn}
                  type="button"
                  onClick={() => {
                    if (btn === 'C') setCalcExpr('');
                    else setCalcExpr((prev) => (prev === 'خطأ' ? btn : prev + btn));
                  }}
                  className="py-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700"
                >
                  {btn}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  const res = evaluateSafeArithmetic(calcExpr);
                  setCalcExpr(res === null ? 'خطأ' : String(res));
                }}
                className="col-span-4 py-2.5 rounded-lg bg-teal-700 text-white hover:bg-teal-800"
              >
                =
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Recent Invoices Modal */}
      {showRecentInvoices && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="آخر الفواتير"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowRecentInvoices(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-lg p-5 space-y-3">
            <div className="flex justify-between items-center">
              <h3 className="font-bold text-sm">آخر الفواتير في {currentBranch.name}</h3>
              <button type="button" aria-label="إغلاق آخر الفواتير" onClick={() => setShowRecentInvoices(false)}><X className="w-4 h-4" /></button>
            </div>
            <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {recentBranchInvoices.map((inv) => (
                <div key={inv.id} className="py-2.5 flex items-center justify-between">
                  <div>
                    <div className="font-bold font-mono-tabular flex items-center gap-1.5 flex-wrap">
                      <span>{inv.invoiceNumber}</span>
                      {inv.offlineInvoiceNumber && inv.offlineInvoiceNumber !== inv.invoiceNumber && (
                        <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60">
                          أوفلاين: {inv.offlineInvoiceNumber}
                        </span>
                      )}
                    </div>
                    <div className="text-slate-500">{inv.userName} · {inv.customerName || 'عميل نقدي'}</div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-bold tabular-nums">{formatMoney(inv.netTotal)}</span>
                    <button
                      onClick={() => {
                        setShowRecentInvoices(false);
                        setReceiptInvoice(inv);
                      }}
                      className="text-teal-700 dark:text-teal-400 font-semibold hover:underline"
                    >
                      معاينة / طباعة
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Held Invoices Modal */}
      {showHeldInvoices && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="الفواتير المعلّقة"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowHeldInvoices(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md p-5 space-y-3">
            <div className="flex justify-between items-center">
              <h3 className="font-bold text-sm">الفواتير المعلّقة</h3>
              <button type="button" aria-label="إغلاق الفواتير المعلّقة" onClick={() => setShowHeldInvoices(false)}><X className="w-4 h-4" /></button>
            </div>
            {heldInvoices.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500">لا توجد فواتير معلّقة.</div>
            ) : (
              <div className="space-y-2 text-xs">
                {heldInvoices.map((inv) => (
                  <div key={inv.id} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <div>
                      <div className="font-bold">{inv.invoiceNumber}</div>
                      <div className="text-slate-500 tabular-nums">{inv.items.length} أصناف · {formatMoney(inv.netTotal)}</div>
                    </div>
                    <button
                      onClick={() => handleResumeHeld(inv.id)}
                      className="px-3 py-1.5 rounded-lg bg-teal-700 text-white font-semibold"
                    >
                      استرجاع
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Returns Modal */}
      {showReturnModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="إصدار مرتجع من فاتورة"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowReturnModal(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md p-5 space-y-4">
            <div className="flex justify-between items-center">
              <h3 className="font-bold text-sm">إصدار مرتجع من فاتورة</h3>
              <button type="button" aria-label="إغلاق نافذة المرتجع" onClick={() => setShowReturnModal(false)}><X className="w-4 h-4" /></button>
            </div>
            <select
              value={returnInvoiceId}
              onChange={(e) => setReturnInvoiceId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
            >
              <option value="">اختر الفاتورة المراد استرجاعها...</option>
              {recentBranchInvoices
                .filter((i) => i.type === 'sale')
                .map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.invoiceNumber} — {formatMoney(i.netTotal)} ({i.customerName || 'نقدي'})
                  </option>
                ))}
            </select>
            <button
              disabled={!returnInvoiceId}
              onClick={() => handleProcessReturn(returnInvoiceId)}
              className="w-full py-2.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 disabled:opacity-50"
            >
              إتمام المرتجع ورد النقدية
            </button>
          </div>
        </div>
      )}

      {/* Second Customer Display Simulation */}
      {showCustomerDisplay && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="شاشة العميل المباشرة"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowCustomerDisplay(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4"
        >
          <div className="bg-slate-900 text-white border border-slate-700 rounded-2xl w-full max-w-2xl p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-800 pb-4">
              <div className="flex items-center gap-3">
                {currentTenant.settings.logoDataUrl && (
                  <img
                    src={currentTenant.settings.logoDataUrl}
                    alt={currentTenant.name}
                    className="w-12 h-12 rounded-xl bg-white p-1 object-contain shrink-0"
                  />
                )}
                <div>
                  <div className="text-xl font-bold text-teal-400">{currentTenant.name}</div>
                  <div className="text-xs text-slate-400">شاشة العميل المباشرة · {currentBranch.name}</div>
                </div>
              </div>
              <button
                type="button"
                aria-label="إغلاق شاشة العميل"
                onClick={() => setShowCustomerDisplay(false)}
                className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-64 overflow-y-auto space-y-2">
              {cart.length === 0 ? (
                <div className="py-12 text-center text-slate-400 text-sm">أهلاً بكم! جاهز لاستقبال مشترياتكم</div>
              ) : (
                cart.map((l) => (
                  <div key={getCartLineKey(l)} className="flex items-center justify-between py-2 border-b border-slate-800 text-sm">
                    <span>{l.product.name} ({l.variant.name}{l.unitName ? ` - ${l.unitName}` : ''}) × {l.qty}</span>
                    <span className="font-bold tabular-nums text-teal-300">{formatMoney(getCartLineUnitPrice(l) * l.qty)}</span>
                  </div>
                ))
              )}
            </div>
            <div className="pt-4 border-t border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-lg text-slate-300">الإجمالي المستحق</span>
                <span className="text-3xl font-bold text-teal-400 tabular-nums">{formatMoney(netTotal)}</span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/80 text-xs">
                <span className="text-slate-400 truncate">
                  رابط الشاشة المستقلة للعميل (مزامنة فورية):{' '}
                  <code className="text-teal-300 font-mono">/?customerDisplay=1</code>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const url =
                      typeof window !== 'undefined'
                        ? `${window.location.origin}/?customerDisplay=1`
                        : '/?customerDisplay=1';
                    navigator.clipboard?.writeText(url).then(
                      () => notifyToast('success', 'تم نسخ رابط شاشة العميل المباشرة لفتحه على الشاشة الثانية.'),
                      () => notifyToast('info', url)
                    );
                  }}
                  className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-600 text-white font-semibold shrink-0"
                >
                  نسخ رابط الشاشة الثانية
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Shift Expense Modal */}
      {showExpenseModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-2.5 sm:p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-xl max-h-[92dvh] flex flex-col overflow-hidden shadow-xl">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">تسجيل مصروف من صندوق الوردية</h3>
                <div className="text-xs text-slate-500 mt-0.5">
                  {currentBranch.name} · الكاشير: {currentUser.name} · يُخصم تلقائياً من النقدية المتوقعة بالدرج
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowExpenseModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              {/* Live Drawer Snapshot */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
                <div>
                  <div className="text-slate-500">الرصيد الافتتاحي</div>
                  <div className="font-bold tabular-nums mt-0.5">{formatMoney(activeShift?.openingCash ?? 0)}</div>
                </div>
                <div>
                  <div className="text-slate-500">مبيعات الوردية</div>
                  <div className="font-bold tabular-nums text-teal-700 dark:text-teal-400 mt-0.5">
                    {formatMoney(activeShift?.totalSales ?? 0)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">إجمالي المصروفات</div>
                  <div className="font-bold tabular-nums text-rose-600 mt-0.5">
                    {formatMoney(activeShift?.totalExpenses ?? 0)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">المتوقع بالدرج</div>
                  <div className="font-bold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                    {formatMoney(activeShift?.expectedCash ?? 0)}
                  </div>
                </div>
              </div>

              {/* Add Expense Form */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const amt = parseFloat(posExpAmount) || 0;
                  if (!posExpDesc.trim() || amt <= 0) {
                    notifyToast('warning', 'أدخل البيان ومبلغاً صحيحاً أكبر من الصفر.');
                    return;
                  }
                  const ok = addExpense(
                    posExpCat.trim() || expenseCategories[0] || 'مصروفات',
                    posExpDesc.trim(),
                    amt,
                    activeShift.id
                  );
                  if (ok) {
                    setPosExpDesc('');
                    setPosExpAmount('');
                  }
                }}
                className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <label className="font-bold text-slate-800 dark:text-slate-200">فئة المصروف</label>
                  <button
                    type="button"
                    onClick={() => setShowQuickExpCat((v) => !v)}
                    className="text-teal-700 dark:text-teal-400 font-semibold hover:underline inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{showQuickExpCat ? 'إغلاق' : 'إنشاء فئة جديدة'}</span>
                  </button>
                </div>

                {showQuickExpCat && (
                  <div className="flex items-center gap-2 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <input
                      type="text"
                      value={quickExpCatName}
                      onChange={(e) => setQuickExpCatName(e.target.value)}
                      placeholder="اسم فئة المصروف الجديدة..."
                      className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (!quickExpCatName.trim()) return;
                        const ok = addExpenseCategory(quickExpCatName);
                        if (ok) {
                          setPosExpCat(quickExpCatName.trim());
                          setQuickExpCatName('');
                          setShowQuickExpCat(false);
                        }
                      }}
                      className="px-3 py-1.5 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800"
                    >
                      حفظ الفئة
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap gap-1.5">
                  {expenseCategories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setPosExpCat(cat)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] transition-colors ${
                        posExpCat === cat
                          ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300 font-bold'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="sm:col-span-2">
                    <label className="block mb-1 text-slate-500">البيان / وصف المصروف</label>
                    <input
                      type="text"
                      value={posExpDesc}
                      onChange={(e) => setPosExpDesc(e.target.value)}
                      placeholder="مثال: شراء أكياس تعبئة، فاتورة مياه..."
                      required
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 text-slate-500">المبلغ ({currentTenant.settings.currency})</label>
                    <input
                      type="number"
                      step="any"
                      min="0.01"
                      value={posExpAmount}
                      onChange={(e) => setPosExpAmount(e.target.value)}
                      placeholder="0.000"
                      required
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-bold tabular-nums"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  className="w-full py-2.5 rounded-xl bg-rose-600 text-white font-bold hover:bg-rose-700 transition-colors"
                >
                  خصم المصروف من صندوق الوردية
                </button>
              </form>

              {/* Current Shift Expenses List */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-3.5 py-2.5 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between font-bold">
                  <span>مصروفات هذه الوردية ({activeShiftExpenses.length})</span>
                  <span className="tabular-nums text-rose-600">{formatMoney(activeShift?.totalExpenses ?? 0)}</span>
                </div>
                {activeShiftExpenses.length === 0 ? (
                  <div className="py-6 text-center text-slate-400">لم تُسجّل أي مصروفات في هذه الوردية بعد.</div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-48 overflow-y-auto">
                    {activeShiftExpenses.map((ex) => (
                      <div key={ex.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold text-slate-900 dark:text-slate-100">
                            {ex.category} — <span className="font-normal text-slate-600 dark:text-slate-300">{ex.description}</span>
                          </div>
                          <div className="text-[11px] text-slate-400 tabular-nums">
                            {formatTimeEn(ex.createdAt)}
                          </div>
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0">
                          <span className="font-bold tabular-nums text-rose-600">{formatMoney(ex.amount)}</span>
                          {confirmDeleteExpId === ex.id ? (
                            <span className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  deleteExpense(ex.id);
                                  setConfirmDeleteExpId(null);
                                }}
                                className="px-2 py-0.5 rounded bg-rose-600 text-white text-[11px]"
                              >
                                تأكيد
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteExpId(null)}
                                className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-[11px]"
                              >
                                إلغاء
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteExpId(ex.id)}
                              title="حذف المصروف واسترداده للدرج"
                              className="p-1 text-slate-400 hover:text-rose-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Online Store Orders Acceptance Modal */}
      {showOnlineOrdersModal && canHandleOnlineOrders && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 sm:p-5">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-3xl max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-extrabold text-sm sm:text-base text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <ShoppingBag className="w-5 h-5 text-teal-700" />
                  <span>طلبات المتجر الإلكتروني — {currentBranch.name}</span>
                </h3>
                <p className="text-[11px] text-slate-500">
                  عند قبول وإكمال أي طلب يتم إنشاء فاتورة رسمية وخصم المخزون وإدراجها في ورديتك المفتوحة الحالية.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowOnlineOrdersModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {pendingBranchOnlineOrders.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400 space-y-2">
                  <ShoppingBag className="w-8 h-8 mx-auto text-slate-300" />
                  <p>لا توجد طلبات أونلاين جديدة أو معلّقة لهذا الفرع حالياً.</p>
                </div>
              ) : (
                pendingBranchOnlineOrders.map((o) => {
                  const chosenStatus: StorePaymentStatus = onlineOrderPayStatus[o.id] || o.paymentStatus;
                  const chosenDriver = onlineOrderDriverId[o.id] ?? o.driverId ?? '';
                  const branchDrivers = storeDrivers.filter((d) => d.active && d.branchId === currentBranch.id);
                  const inCustody = isOrderInDriverCustody(o);
                  const isCompletedUnderSettlement = o.status === 'completed' && inCustody;
                  return (
                    <div key={o.id} className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-3 bg-slate-50/50 dark:bg-slate-950/40">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-extrabold text-sm text-teal-700">{o.orderNumber}</span>
                            <span
                              className={`text-[11px] font-bold px-2 py-0.5 rounded ${
                                isCompletedUnderSettlement
                                  ? 'bg-amber-500/20 text-amber-900 dark:text-amber-200'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {isCompletedUnderSettlement
                                ? 'مكتملة تحت التسوية'
                                : STORE_ORDER_STATUS_LABELS[o.status]}
                            </span>
                            {inCustody && o.driverName && (
                              <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-sky-500/15 text-sky-800 dark:text-sky-200">
                                عهدة السائق: {o.driverName} · {isCashStoreOrder(o) ? 'نقدي للتسليم' : 'إلكتروني'}
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                            <strong>{o.customerName}</strong> · <span className="tabular-nums">{o.customerPhone}</span> · {o.fulfillmentType === 'pickup' ? 'استلام من الفرع' : o.zoneName || 'توصيل'}
                          </div>
                          {o.address && <div className="text-[11px] text-slate-400 mt-0.5">{o.address}</div>}
                        </div>
                        <div className="text-left">
                          <div className="text-base font-extrabold text-teal-700 dark:text-teal-400 tabular-nums">{formatMoney(o.netTotal)}</div>
                          <div className="text-[11px] text-slate-500">{o.paymentMethodLabel}</div>
                        </div>
                      </div>

                      <div className="bg-white dark:bg-slate-900 rounded-lg border border-slate-200/80 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                        {o.items.map((it, idx) => (
                          <div key={idx} className="px-3 py-1.5 flex justify-between gap-2">
                            <span>{it.qty} × <strong>{it.name}</strong>{it.variantName ? ` (${it.variantName})` : ''}</span>
                            <span className="tabular-nums font-bold">{formatMoney(it.lineTotal)}</span>
                          </div>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          {!isCompletedUnderSettlement && (
                            <select
                              value={chosenStatus}
                              onChange={(e) =>
                                setOnlineOrderPayStatus((prev) => ({ ...prev, [o.id]: e.target.value as StorePaymentStatus }))
                              }
                              className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
                            >
                              <option value="paid">{STORE_PAYMENT_STATUS_LABELS.paid}</option>
                              <option value="cod">{STORE_PAYMENT_STATUS_LABELS.cod}</option>
                              <option value="pending">{STORE_PAYMENT_STATUS_LABELS.pending}</option>
                            </select>
                          )}
                          {o.fulfillmentType === 'delivery' && branchDrivers.length > 0 && (
                            o.status === 'preparing' ? (
                              <select
                                value={chosenDriver}
                                onChange={(e) =>
                                  setOnlineOrderDriverId((prev) => ({ ...prev, [o.id]: e.target.value }))
                                }
                                className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                              >
                                <option value="">تعيين سائق (التجهيز)...</option>
                                {branchDrivers.map((d) => (
                                  <option key={d.id} value={d.id}>{d.name}</option>
                                ))}
                              </select>
                            ) : o.driverName ? (
                              <span className="inline-flex items-center px-2.5 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-bold text-slate-700 dark:text-slate-300">
                                السائق: {o.driverName}
                              </span>
                            ) : null
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedOnlineOrderId(o.id)}
                            className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold hover:bg-slate-50"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>تفاصيل / طباعة</span>
                          </button>
                          {inCustody && o.driverId ? (
                            <button
                              type="button"
                              onClick={() => {
                                const targetShift =
                                  (o.linkedShiftId
                                    ? shifts.find(
                                        (s) =>
                                          s.id === o.linkedShiftId &&
                                          s.status === 'open' &&
                                          s.branchId === o.branchId
                                      )
                                    : undefined) ||
                                  (o.acceptedByUserId
                                    ? shifts.find(
                                        (s) =>
                                          s.status === 'open' &&
                                          s.branchId === o.branchId &&
                                          s.userId === o.acceptedByUserId
                                      )
                                    : undefined) ||
                                  activeShift;
                                if (!targetShift) {
                                  notifyToast('warning', 'يرجى فتح وردية أولاً لإتمام تسوية عهدة السائق.');
                                  return;
                                }
                                settleDriverCustody(o.driverId!, targetShift.id, [o.id], {
                                  notes: 'تسوية مباشرة من شاشة البيع (الطلبات الأونلاين)',
                                });
                              }}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shadow-xs"
                            >
                              <Check className="w-4 h-4" />
                              <span>
                                {o.status === 'completed'
                                  ? 'تسوية العهدة واستلام المبلغ'
                                  : 'إكمال وتسوية العهدة واستلام المبلغ'}
                              </span>
                            </button>
                          ) : o.linkedInvoiceId ? (
                            <button
                              type="button"
                              onClick={() => markOnlineOrderPaid(o.id, { source: 'admin' })}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shadow-xs"
                            >
                              <Check className="w-4 h-4" />
                              <span>تأكيد الدفع الفعلي</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                const inv = acceptAndCompleteOnlineOrder(o.id, activeShift.id, {
                                  paymentStatus: chosenStatus,
                                  driverId: o.status === 'preparing' ? chosenDriver || undefined : o.driverId,
                                  source: 'admin',
                                });
                                if (inv) {
                                  notifyToast(
                                    'success',
                                    chosenStatus === 'paid'
                                      ? o.driverId || (o.status === 'preparing' && chosenDriver)
                                        ? `تم إكمال الطلب ${o.orderNumber} وترحيله إلى عهدة السائق تحت التسوية.`
                                        : `تم قبول وإكمال الطلب ${o.orderNumber} واحتسابه مالياً في ورديتك (${inv.invoiceNumber})`
                                      : `تم تسجيل الطلب ${o.orderNumber} بالطلبات الأونلاين للوردية — لن يُحتسب مالياً إلا عند الدفع الفعلي.`
                                  );
                                }
                              }}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold shadow-xs"
                            >
                              <Check className="w-4 h-4" />
                              <span>{chosenStatus === 'paid' ? 'قبول واحتساب بالوردية' : 'إدراج كطلب أونلاين بالوردية'}</span>
                            </button>
                          )}
                        </div>
                      </div>
                      {isCompletedUnderSettlement && (
                        <div className="text-[11px] font-semibold text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-lg px-2.5 py-1.5">
                          هذا الطلب مكتمل في عهدة السائق ({o.driverName || 'السائق'}) وتحت التسوية — لن يُدرج في تقرير الوردية (Z-Report) أو الإغلاق حتى تسوية العهدة واستلام المبلغ.
                        </div>
                      )}
                      {!o.linkedInvoiceId && chosenStatus !== 'paid' && !isCompletedUnderSettlement && (
                        <div className="text-[11px] font-semibold text-amber-700 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-lg px-2.5 py-1.5">
                          سيظهر الطلب في بند الطلبات الأونلاين للوردية، ولن يُحتسب مالياً أو بالدرج إلا عند تأكيد الدفع الفعلي.
                        </div>
                      )}
                      {o.linkedInvoiceId && !inCustody && (
                        <div className="text-[11px] font-semibold text-amber-700 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-lg px-2.5 py-1.5">
                          هذا الطلب مدرج بالوردية ولكنه غير مدفوع بعد — يجب تأكيد الدفع قبل إغلاق الوردية.
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {selectedOnlineOrderId && (
        <StoreOrderDetailPrintModal
          orderId={selectedOnlineOrderId}
          onClose={() => setSelectedOnlineOrderId(null)}
        />
      )}

      {/* Mobile Categories Picker Popup Modal */}
      {showCategoriesModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="فئات المنتجات"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowCategoriesModal(false);
          }}
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 no-print"
        >
          <div className="w-full sm:max-w-md max-h-[82vh] bg-white dark:bg-slate-900 rounded-t-2xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-sm text-slate-900 dark:text-slate-100">
                <LayoutGrid className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                <span>فئات الأصناف</span>
              </div>
              <button
                type="button"
                onClick={() => setShowCategoriesModal(false)}
                aria-label="إغلاق"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 overflow-y-auto space-y-2 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCategoryId('all');
                    setShowCategoriesModal(false);
                  }}
                  className={`p-3 rounded-xl border text-right font-bold transition-colors ${
                    selectedCategoryId === 'all'
                      ? 'border-teal-700 bg-teal-700 text-white'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-800 dark:text-slate-100'
                  }`}
                >
                  <div>جميع المنتجات</div>
                  <div className={`text-[11px] mt-0.5 tabular-nums ${selectedCategoryId === 'all' ? 'text-teal-100' : 'text-slate-500'}`}>
                    {branchProducts.length} صنف
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCategoryId('__offers__');
                    setShowCategoriesModal(false);
                  }}
                  className={`p-3 rounded-xl border text-right font-bold transition-colors ${
                    selectedCategoryId === '__offers__'
                      ? 'border-rose-600 bg-rose-600 text-white'
                      : 'border-rose-200 dark:border-rose-900 bg-rose-50/70 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  <div className="inline-flex items-center gap-1">
                    <BadgePercent className="w-3.5 h-3.5" />
                    <span>العروض والخصومات</span>
                  </div>
                  <div className={`text-[11px] mt-0.5 tabular-nums ${selectedCategoryId === '__offers__' ? 'text-rose-100' : 'text-rose-600/80'}`}>
                    {posActiveOffers.length} عرض
                  </div>
                </button>
              </div>

              <div className="space-y-1.5 pt-1">
                {parentCategories.map((parent) => {
                  const subs = categories.filter((c) => c.parentId === parent.id);
                  const isParentSelected = selectedCategoryId === parent.id;
                  return (
                    <div key={parent.id} className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCategoryId(parent.id);
                          setShowCategoriesModal(false);
                        }}
                        className={`w-full px-3 py-2.5 text-right font-bold flex items-center justify-between transition-colors ${
                          isParentSelected
                            ? 'bg-teal-700 text-white'
                            : 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span>{parent.name}</span>
                        <span className={`text-[11px] tabular-nums ${isParentSelected ? 'text-teal-100' : 'text-slate-400'}`}>
                          {branchProducts.filter((p) => p.categoryId === parent.id || subs.some((s) => s.id === p.categoryId)).length}
                        </span>
                      </button>
                      {subs.length > 0 && (
                        <div className="p-2 bg-slate-50/70 dark:bg-slate-950/50 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-1.5">
                          {subs.map((sub) => {
                            const active = selectedCategoryId === sub.id;
                            return (
                              <button
                                key={sub.id}
                                type="button"
                                onClick={() => {
                                  setSelectedCategoryId(sub.id);
                                  setShowCategoriesModal(false);
                                }}
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                                  active
                                    ? 'border-teal-700 bg-teal-700 text-white'
                                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200'
                                }`}
                              >
                                {sub.name}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Sales Rep Picker Popup Modal (triggered after selecting/adding a defined customer on main POS screen) */}
      {showSalesRepModal && (
        <div
          className="fixed inset-0 z-[95] bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4 no-print"
          onClick={() => setShowSalesRepModal(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="اختيار المندوب"
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 flex items-center justify-center text-teal-700 dark:text-teal-400 shrink-0">
                  <Users className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-black text-slate-900 dark:text-slate-100 truncate">
                    اختيار المندوب المسؤول
                  </h3>
                  <p className="text-[11px] text-slate-500 truncate">
                    العميل: {customers.find((x) => x.id === selectedCustomerId)?.name || cashCustomer.name}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowSalesRepModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={salesRepSearch}
                  onChange={(e) => setSalesRepSearch(e.target.value)}
                  placeholder="ابحث باسم المندوب أو الرمز..."
                  className="w-full pr-9 pl-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  autoFocus
                />
              </div>

              <div className="max-h-64 overflow-y-auto space-y-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSalesRepId('');
                    setShowSalesRepModal(false);
                  }}
                  className={`w-full px-3 py-2.5 rounded-xl border text-right flex items-center justify-between transition-colors ${
                    !selectedSalesRepId
                      ? 'border-teal-600 bg-teal-50/70 dark:bg-teal-950/40 text-teal-900 dark:text-teal-200 font-bold'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <span>بدون مندوب محدد</span>
                  {!selectedSalesRepId && <Check className="w-4 h-4 text-teal-700 dark:text-teal-400" />}
                </button>

                {salesReps
                  .filter((r) => r.active)
                  .filter((r) => {
                    const q = salesRepSearch.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      r.name.toLowerCase().includes(q) ||
                      (r.code || '').toLowerCase().includes(q) ||
                      (r.phone || '').toLowerCase().includes(q)
                    );
                  })
                  .map((rep) => {
                    const isSelected = selectedSalesRepId === rep.id;
                    const isCustDefault =
                      customers.find((x) => x.id === selectedCustomerId)?.salesRepId === rep.id;
                    return (
                      <button
                        key={rep.id}
                        type="button"
                        onClick={() => {
                          setSelectedSalesRepId(rep.id);
                          setShowSalesRepModal(false);
                        }}
                        className={`w-full px-3 py-2.5 rounded-xl border text-right flex items-center justify-between gap-2 transition-colors ${
                          isSelected
                            ? 'border-teal-600 bg-teal-50/80 dark:bg-teal-950/40 text-teal-900 dark:text-teal-200 font-bold'
                            : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 truncate">
                            <span className="truncate font-bold">{rep.name}</span>
                            {isCustDefault && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 shrink-0">
                                مندوب العميل
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 tabular-nums">
                            {rep.code}
                            {rep.phone ? ` · ${rep.phone}` : ''}
                          </div>
                        </div>
                        {isSelected && <Check className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />}
                      </button>
                    );
                  })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Cross-Browser Camera Barcode Scanner Modal */}
      {showCameraScanner && (
        <CameraBarcodeModal
          onClose={() => setShowCameraScanner(false)}
          onScan={(code) => lookupAndAddBarcode(code)}
        />
      )}
    </div>
  );
};
