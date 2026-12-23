import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BadgePercent,
  Barcode,
  Calculator,
  CalendarClock,
  Camera,
  Check,
  Clock,
  CreditCard,
  FileSpreadsheet,
  Gift,
  Info,
  LayoutDashboard,
  Lock,
  Maximize2,
  Minimize2,
  Monitor,
  PauseCircle,
  Plus,
  Printer,
  Receipt,
  RotateCcw,
  Scale,
  Search,
  ShoppingBag,
  ShoppingCart,
  Tag,
  Trash2,
  Usb,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { usePos } from '../context/PosContext';
import { CascadingGeoPicker } from './ui/CascadingGeoPicker';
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
import { getVariantWarehouseStock, resolveDefaultWarehouseForBranch } from '../utils/warehouseHelpers';
import { computeMarginPercent } from '../utils/businessAnalytics';
import { publishCustomerDisplay } from '../utils/customerDisplaySync';
import { InvoicePrintDocument } from './InvoicePrintDocument';
import { ZReportModal } from './ZReportModal';
import { printDocument } from '../utils/print';
import { CameraBarcodeModal } from './CameraBarcodeModal';
import { evaluateSafeArithmetic, getNextSequentialInvoiceNumber } from '../utils/safeMath';
import { getEffectiveTaxRate } from '../utils/accountingCore';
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

interface PersistedCartDraft {
  items: Array<{ productId: string; variantId: string; qty: number }>;
  discountInput: string;
  discountMode: 'amount' | 'percent';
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
      className={`pointer-events-none opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 group-focus-visible:opacity-100 group-focus-visible:translate-y-0 transition-all duration-150 absolute top-full ${alignClass} mt-1.5 z-50 px-2.5 py-1 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[11px] font-semibold whitespace-nowrap shadow-lg inline-flex items-center gap-1.5`}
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
    isSuperAdmin,
    storeDeliveryZones,
    storeOrders,
    storeOffers,
    storeDrivers,
    acceptAndCompleteOnlineOrder,
  } = usePos();

  const [showOnlineOrdersModal, setShowOnlineOrdersModal] = useState(false);
  const [onlineOrderPayStatus, setOnlineOrderPayStatus] = useState<Record<string, StorePaymentStatus>>({});
  const [onlineOrderDriverId, setOnlineOrderDriverId] = useState<Record<string, string>>({});

  const canHandleOnlineOrders = isSuperAdmin || can('pos.online_orders');
  const pendingBranchOnlineOrders = useMemo(
    () =>
      storeOrders.filter(
        (o) =>
          o.branchId === currentBranch.id &&
          !o.linkedInvoiceId &&
          o.status !== 'cancelled' &&
          o.status !== 'completed'
      ),
    [storeOrders, currentBranch.id]
  );

  const posActiveOffers = useMemo(
    () => storeOffers.filter((o) => o.showInPos && isOfferActiveNow(o, currentBranch.id)),
    [storeOffers, currentBranch.id]
  );

  const barcodeInputRef = useRef<HTMLInputElement | null>(null);
  const [barcodeQuery, setBarcodeQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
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
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<string>(
    () =>
      resolveDefaultWarehouseForBranch(warehouses, currentBranch.id, 'pos')?.id ||
      resolveDefaultWarehouseForBranch(warehouses, currentBranch.id)?.id ||
      ''
  );
  const branchWarehouses = useMemo(
    () => warehouses.filter((w) => w.branchId === currentBranch.id && w.active),
    [currentBranch.id, warehouses]
  );
  useEffect(() => {
    if (!branchWarehouses.some((w) => w.id === selectedWarehouseId)) {
      const def =
        resolveDefaultWarehouseForBranch(warehouses, currentBranch.id, 'pos') ||
        resolveDefaultWarehouseForBranch(warehouses, currentBranch.id);
      setSelectedWarehouseId(def?.id || branchWarehouses[0]?.id || '');
    }
  }, [branchWarehouses, currentBranch.id, selectedWarehouseId, warehouses]);
  const activeWarehouse = useMemo(
    () =>
      branchWarehouses.find((w) => w.id === selectedWarehouseId) ||
      resolveDefaultWarehouseForBranch(warehouses, currentBranch.id, 'pos') ||
      resolveDefaultWarehouseForBranch(warehouses, currentBranch.id),
    [branchWarehouses, currentBranch.id, selectedWarehouseId, warehouses]
  );
  const [isFullscreen, setIsFullscreen] = useState(false);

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
  const [selectedPrintFormat, setSelectedPrintFormat] = useState<InvoicePrintFormat>(
    () => currentTenant.settings.defaultPrintFormat || 'thermal'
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
  const [showExpenseModal, setShowExpenseModal] = useState(false);
  const [posExpCat, setPosExpCat] = useState(expenseCategories[0] || 'مستلزمات تشغيل');
  const [posExpDesc, setPosExpDesc] = useState('');
  const [posExpAmount, setPosExpAmount] = useState('');
  const [confirmDeleteExpId, setConfirmDeleteExpId] = useState<string | null>(null);
  const [showQuickExpCat, setShowQuickExpCat] = useState(false);
  const [quickExpCatName, setQuickExpCatName] = useState('');
  const [inspectingShift, setInspectingShift] = useState<{ shift: Shift; mode: 'view' | 'close' } | null>(null);

  // Active shift for current user & branch
  const activeShift = useMemo(
    () => shifts.find((s) => s.branchId === currentBranch.id && s.status === 'open' && s.userId === currentUser.id) || null,
    [currentBranch.id, currentUser.id, shifts]
  );

  const branchOtherOpenShifts = useMemo(
    () =>
      shifts.filter(
        (s) =>
          s.branchId === currentBranch.id &&
          s.status === 'open' &&
          s.userId !== currentUser.id &&
          canAccessShift(s)
      ),
    [canAccessShift, currentBranch.id, currentUser.id, shifts]
  );

  const activeShiftExpenses = useMemo(
    () => (activeShift ? expenses.filter((e) => e.shiftId === activeShift.id) : []),
    [activeShift, expenses]
  );

  useEffect(() => {
    if (expenseCategories.length > 0 && !expenseCategories.includes(posExpCat)) {
      setPosExpCat(expenseCategories[0]);
    }
  }, [expenseCategories, posExpCat]);

  // Products visible in current branch
  const branchProducts = useMemo(() => {
    return products.filter((p) => p.active && p.branchIds.includes(currentBranch.id));
  }, [currentBranch.id, products]);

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
        hydrated.push({ product: prod, variant, qty: Number(item.qty) });
      }
    }
    setCart(hydrated);
    setDiscountMode(saved.discountMode === 'percent' ? 'percent' : 'amount');
    setDiscountInput(typeof saved.discountInput === 'string' ? saved.discountInput : '');
    setAppliedOfferEntries([]);
  }, [branchProducts, cartDraftKey]);

  // Auto-save active cart draft whenever cart or discount changes
  useEffect(() => {
    if (cartDraftHydratedKeyRef.current !== cartDraftKey) return;
    if (cart.length === 0) {
      removeStorageKey(cartDraftKey);
      return;
    }
    writeStorageJson<PersistedCartDraft>(cartDraftKey, {
      items: cart.map((l) => ({ productId: l.product.id, variantId: l.variant.id, qty: l.qty })),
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
        p.variants.some((v) => v.barcode.toLowerCase().includes(q) || v.sku.toLowerCase().includes(q))
      );
    });
  }, [barcodeQuery, branchProducts, categories, selectedCategoryId]);

  const subtotal = useMemo(
    () => Number(cart.reduce((sum, line) => sum + line.variant.price * line.qty, 0).toFixed(currentTenant.settings.decimals)),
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
        id: l.variant.id,
        name: `${l.product.name} (${l.variant.name})`,
        qty: l.qty,
        unitPrice: l.variant.price,
        lineTotal: Number((l.variant.price * l.qty).toFixed(currentTenant.settings.decimals)),
        imageUrl: l.product.imageUrl,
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
    setSelectedPrintFormat(currentTenant.settings.defaultPrintFormat || 'thermal');
  }, [currentTenant.settings.defaultPrintFormat]);

  useEffect(() => {
    if (!isMultiInvoiceMode && invoiceCategory !== 'cash') {
      setInvoiceCategory('cash');
    }
  }, [invoiceCategory, isMultiInvoiceMode]);

  useEffect(() => {
    if (receiptInvoice) {
      const cat = resolveInvoiceCategory(receiptInvoice);
      setReceiptPreviewFormat(
        resolveEffectivePrintFormat(currentTenant.settings, cat, receiptInvoice.printFormat)
      );
    }
  }, [currentTenant.settings, receiptInvoice]);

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

  const addToCart = (product: Product, variant: ProductVariant, explicitQty?: number) => {
    const useScaleQty =
      explicitQty !== undefined
        ? explicitQty
        : variant.isWeighable && canScale && scaleAutoApply && scaleWeight > 0
        ? scaleWeight
        : 1;
    const qtyToAdd = Number(Math.max(0.001, useScaleQty).toFixed(3));
    const availableStock = getVariantWarehouseStock(variant, activeWarehouse?.id, currentBranch.id, warehouses);
    const currentCartQty = cart.find((l) => l.variant.id === variant.id)?.qty || 0;

    if (!allowNegativeStock && Number((currentCartQty + qtyToAdd).toFixed(3)) > availableStock) {
      notifyToast(
        'warning',
        `الكمية غير متوفرة في ${activeWarehouse?.name || currentBranch.name} (المتوفر: ${availableStock}). يمكنك تمكين البيع بالسالب من الإعدادات.`
      );
      return;
    }

    setCart((prev) => {
      const idx = prev.findIndex((l) => l.variant.id === variant.id);
      if (idx >= 0) {
        return prev.map((l, i) =>
          i === idx ? { ...l, qty: Number((l.qty + qtyToAdd).toFixed(3)) } : l
        );
      }
      return [...prev, { product, variant, qty: qtyToAdd }];
    });

    // Trigger soft flash highlight & smooth auto-scroll inside the cart panel
    setLastAddedVariantId(variant.id);
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
    }
    flashTimerRef.current = window.setTimeout(() => {
      setLastAddedVariantId((cur) => (cur === variant.id ? null : cur));
      flashTimerRef.current = null;
    }, 1800);
  };

  useEffect(() => {
    if (!lastAddedVariantId) return;
    const el = cartItemRefs.current[lastAddedVariantId];
    if (el) {
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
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
    if (!/^\d{13}$/.test(code)) return null;
    const prefixes = currentTenant.settings.scaleBarcodePrefixes || ['20', '21', '22', '27', '28', '29'];
    const prefix = code.slice(0, 2);
    if (!prefixes.includes(prefix)) return null;
    const pluRaw = code.slice(2, 7);
    const pluTrim = String(parseInt(pluRaw, 10));
    const weightGrams = parseInt(code.slice(7, 12), 10);
    const weightKg = Number((weightGrams / 1000).toFixed(3));
    if (weightKg <= 0) return null;

    for (const p of branchProducts) {
      const v = p.variants.find(
        (vr) =>
          vr.pluCode === pluRaw ||
          vr.pluCode === pluTrim ||
          vr.barcode.slice(2, 7) === pluRaw ||
          vr.sku.toLowerCase().includes(pluRaw.toLowerCase())
      );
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

    // 2. Standard Barcode / SKU / PLU Lookup
    for (const p of branchProducts) {
      const v = p.variants.find(
        (vr) =>
          vr.barcode === code ||
          vr.sku.toLowerCase() === code.toLowerCase() ||
          (vr.pluCode && vr.pluCode === code)
      );
      if (v) {
        addToCart(p, v);
        notifyToast('success', `تمت إضافة: ${p.name}`);
        return true;
      }
    }
    notifyToast('warning', `لم يتم العثور على باركود "${code}" في هذا الفرع.`);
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
    setSelectedPrintFormat(currentTenant.settings.defaultPrintFormat || 'thermal');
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
    if (effectiveCategory === 'credit' && !selectedCustomerId) {
      notifyToast('error', 'يرجى اختيار العميل لإصدار فاتورة مبيعات آجلة.');
      return;
    }
    if (effectiveCategory === 'cash' && Math.abs(totalPaid - netTotal) > 0.01) {
      notifyToast('error', 'إجمالي المدفوعات يجب أن يطابق صافي الفاتورة.');
      return;
    }

    const items: InvoiceItem[] = cart.map((line) => ({
      productId: line.product.id,
      variantId: line.variant.id,
      productName: line.product.name,
      productNameEn: line.product.nameEn || undefined,
      variantName: line.variant.name,
      unitName: units.find((u) => u.id === line.variant.unitId)?.shortName || 'حبة',
      barcode: line.variant.barcode,
      qty: line.qty,
      unitPrice: line.variant.price,
      cost: line.variant.cost,
      lineTotal: Number((line.variant.price * line.qty).toFixed(currentTenant.settings.decimals)),
    }));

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

    const cust = customers.find((c) => c.id === selectedCustomerId);
    const effectiveRepId = selectedSalesRepId || cust?.salesRepId || '';
    const repObj = effectiveRepId ? salesReps.find((r) => r.id === effectiveRepId) : undefined;
    const branchPrefix = currentBranch.code.split('-')[0];
    const isDualOffline = !isOnline && !currentTenant.settings.offlineSingleInvoiceNumber;
    const existingBranchNums = invoices
      .filter((i) => i.branchId === currentBranch.id)
      .flatMap((i) => [i.invoiceNumber, i.offlineInvoiceNumber || ''])
      .filter(Boolean);
    const invNum = getNextSequentialInvoiceNumber(branchPrefix, existingBranchNums, isDualOffline);
    const savedChangeDue = changeDue;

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
        ...(isDualOffline ? { offlineInvoiceNumber: invNum } : {}),
        type: 'sale',
        invoiceCategory: effectiveCategory,
        printFormat: effectivePrintFormat,
        collectionStatus: effectiveCategory === 'cash' ? 'collected' : 'pending',
        collectedAmount: effectiveCategory === 'cash' ? netTotal : 0,
        collectedAt: effectiveCategory === 'cash' ? new Date().toISOString() : undefined,
        dueDate: effectiveCategory === 'credit' && creditDueDate ? creditDueDate : undefined,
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
        setShowCheckoutModal(false);
        setReceiptInvoice(created);
        setLastCompletedSale({ invoice: created, changeDue: savedChangeDue });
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
        removeStorageKey(cartDraftKey);
      }
    } finally {
      setIsSubmittingSale(false);
    }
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

    const items: InvoiceItem[] = cart.map((line) => ({
      productId: line.product.id,
      variantId: line.variant.id,
      productName: line.product.name,
      productNameEn: line.product.nameEn || undefined,
      variantName: line.variant.name,
      unitName: units.find((u) => u.id === line.variant.unitId)?.shortName || 'حبة',
      barcode: line.variant.barcode,
      qty: line.qty,
      unitPrice: line.variant.price,
      cost: line.variant.cost,
      lineTotal: Number((line.variant.price * line.qty).toFixed(currentTenant.settings.decimals)),
    }));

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
    const invNum = getNextSequentialInvoiceNumber(branchPrefix, existingBranchNums, isDualOffline);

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
      items: cart.map((line) => ({
        productId: line.product.id,
        variantId: line.variant.id,
        productName: line.product.name,
        productNameEn: line.product.nameEn || undefined,
        variantName: line.variant.name,
        unitName: units.find((u) => u.id === line.variant.unitId)?.shortName || 'حبة',
        barcode: line.variant.barcode,
        qty: line.qty,
        unitPrice: line.variant.price,
        cost: line.variant.cost,
        lineTotal: line.variant.price * line.qty,
      })),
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
      if (receiptInvoice) return setReceiptInvoice(null);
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
      <div className="min-h-[75vh] flex flex-col items-center justify-center p-4">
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

          {branchOtherOpenShifts.length > 0 && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/25 p-3.5 space-y-2.5 text-right">
              <div className="flex items-start gap-2">
                <Info className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                  <strong>توجد وردية مفتوحة حالياً في هذا الفرع لموظف آخر:</strong> نظراً لنظام فصل المستخدمين وعهدة الصندوق، تظل عهدة كل موظف مستقلة عن حسابك ({currentUser.name})، لذا يطلب النظام رصيدك الافتتاحي الخاص عند البيع من حسابك.
                </div>
              </div>
              <div className="space-y-2">
                {branchOtherOpenShifts.map((other) => (
                  <div
                    key={other.id}
                    className="rounded-lg bg-white/90 dark:bg-slate-900/90 border border-amber-200/80 dark:border-amber-800/50 p-2.5 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400 shrink-0" />
                        <span className="truncate">{other.userName}</span>
                        <span className="text-[11px] font-normal text-slate-500 tabular-nums">
                          (فتحت {formatTimeEn(other.openedAt)})
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums mt-0.5">
                        الافتتاحي: {formatMoney(other.openingCash)} · المتوقع: {formatMoney(other.expectedCash)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setInspectingShift({ shift: other, mode: 'view' })}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        Z-Report
                      </button>
                      {can('shift.close') && (
                        <button
                          type="button"
                          onClick={() => setInspectingShift({ shift: other, mode: 'close' })}
                          className="px-2.5 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-[11px] font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100"
                        >
                          إغلاق ورديته
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await openShift(parseFloat(openingCashInput) || 0);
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
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* POS Top Action Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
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

          <span className="h-5 w-px bg-slate-200 dark:bg-slate-700 mx-1 hidden sm:inline-block" />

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

        <div className="flex items-center gap-2">
          <div className="hidden xl:flex items-center gap-3 text-xs text-slate-500 tabular-nums px-2">
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3.5 h-3.5 text-emerald-600" />
              <span>مبيعات: <strong className="text-slate-900 dark:text-slate-100">{formatMoney(activeShift.totalSales)}</strong></span>
            </span>
            <span>
              مصروفات: <strong className="text-rose-600">{formatMoney(activeShift.totalExpenses)}</strong>
            </span>
            <span>
              بالدرج: <strong className="text-teal-700 dark:text-teal-400">{formatMoney(activeShift.expectedCash)}</strong>
            </span>
          </div>
          <button
            type="button"
            onClick={toggleFullscreen}
            title={`${isFullscreen ? 'إنهاء الملء' : 'ملء الشاشة'} (Alt+F)`}
            aria-label={isFullscreen ? 'إنهاء الملء' : 'ملء الشاشة'}
            className="relative group inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            <PosTooltip label={isFullscreen ? 'إنهاء الملء' : 'ملء الشاشة'} shortcut="Alt+F" align="left" />
          </button>
        </div>
      </div>

      {/* Electronic Scale Live Panel */}
      {showScalePanel && canScale && (
        <div className="bg-white dark:bg-slate-900 border border-teal-200 dark:border-teal-800 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 text-xs shadow-xs">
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

      {/* Main 2-Zone Full-Width Ergonomic POS Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Right/Main Zone: Barcode + Horizontal Category Tabs + Product Grid */}
        <div className="lg:col-span-7 xl:col-span-8 space-y-3">
          {/* Barcode & Search Bar + Active Selling Warehouse */}
          <div className="flex flex-col sm:flex-row gap-2">
            <form onSubmit={handleBarcodeSubmit} className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
              <input
                ref={barcodeInputRef}
                type="text"
                value={barcodeQuery}
                onChange={(e) => setBarcodeQuery(e.target.value)}
                placeholder="امسح الباركود أو باركود الميزان (20...) أو ابحث بالاسم / SKU / PLU... (F2)"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 pr-10 pl-24 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600 shadow-xs"
              />
              {barcodeQuery && (
                <button
                  type="button"
                  onClick={() => setBarcodeQuery('')}
                  className="absolute left-20 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
              <button
                type="submit"
                className="absolute left-2 top-1/2 -translate-y-1/2 px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-semibold flex items-center gap-1 hover:bg-teal-800"
              >
                <Barcode className="w-3.5 h-3.5" />
                <span>مسح</span>
              </button>
            </form>
            <button
              type="button"
              onClick={() => setShowCameraScanner(true)}
              title="مسح باركود بالكاميرا (Alt+B)"
              aria-label="مسح باركود بالكاميرا"
              className="relative group inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold shadow-xs shrink-0 transition-colors"
            >
              <Camera className="w-4 h-4" />
              <span className="sm:hidden md:inline">كاميرا</span>
              <PosTooltip label="مسح باركود بالكاميرا" shortcut="Alt+B" />
            </button>
            {branchWarehouses.length > 0 && (
              <select
                value={activeWarehouse?.id || ''}
                onChange={(e) => setSelectedWarehouseId(e.target.value)}
                title="مخزن الصرف والبيع النشط"
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 sm:max-w-[210px] shadow-xs"
              >
                {branchWarehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Category Tree Formatted as Clean Horizontal Tabs */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-2 space-y-2">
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

          {/* Product Cards Grid OR Offers & Combos Cards */}
          {selectedCategoryId === '__offers__' ? (
            posActiveOffers.length === 0 ? (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center text-xs text-slate-500">
                لا توجد عروض أو باقات كومبو نشطة لهذا الفرع حالياً. يمكنك إنشاؤها من تبويب المتجر الإلكتروني ← العروض والكومبو.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                {posActiveOffers.map((offer: StoreOffer) => {
                  const isCombo = offer.type === 'combo';
                  const origTotal = isCombo ? getComboOriginalTotal(offer) : 0;
                  const comboSavings = isCombo ? Math.max(0, origTotal - Number(offer.comboPrice || 0)) : 0;
                  const handleApplyOffer = () => {
                    if (isCombo && offer.comboItems?.length) {
                      let added = 0;
                      const addedProdIds: string[] = [];
                      for (const ci of offer.comboItems) {
                        const prod = products.find((p) => p.id === ci.productId);
                        const variant = prod?.variants.find((v) => v.id === ci.variantId) || prod?.variants[0];
                        if (prod && variant) {
                          addToCart(prod, variant, ci.qty);
                          addedProdIds.push(prod.id);
                          added += 1;
                        }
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
                      const targetProducts = products.filter(
                        (p) =>
                          (offer.productIds || []).includes(p.id) ||
                          Boolean(offer.categoryId && offer.categoryId === p.categoryId)
                      );
                      const firstProd = targetProducts[0];
                      const firstVar = firstProd?.variants[0];
                      if (!firstProd || !firstVar) {
                        notifyToast('warning', 'لا توجد منتجات مرتبطة بهذا العرض.');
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
                      className="group text-right bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-rose-500 overflow-hidden shadow-xs hover:shadow-md transition-all flex"
                    >
                      <div className="w-24 sm:w-28 shrink-0 bg-slate-100 dark:bg-slate-800 relative">
                        <img
                          src={offer.imageUrl || (isCombo ? '/store/combo-card.jpg' : '/store/hero-combo.jpg')}
                          alt={offer.title}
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
          ) : filteredProducts.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center text-xs text-slate-500">
              لا توجد أصناف مطابقة للبحث أو الفئة المختارة.
            </div>
          ) : (
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 xl:grid-cols-6 gap-2">
              {filteredProducts.map((product) =>
                product.variants.map((variant) => {
                  const stock = getVariantWarehouseStock(variant, activeWarehouse?.id, currentBranch.id, warehouses);
                  const inCartQty = cart.find((l) => l.variant.id === variant.id)?.qty || 0;
                  return (
                    <button
                      key={variant.id}
                      onClick={() => addToCart(product, variant)}
                      className={`group relative bg-white dark:bg-slate-900 border rounded-lg overflow-hidden text-right transition-all flex flex-col justify-between hover:shadow-sm ${
                        inCartQty > 0
                          ? 'border-teal-600 ring-1 ring-teal-600/30'
                          : 'border-slate-200 dark:border-slate-800 hover:border-teal-600 dark:hover:border-teal-500'
                      }`}
                    >
                      {inCartQty > 0 && (
                        <span className="absolute top-1 left-1 z-10 min-w-[20px] h-5 px-1 rounded bg-teal-700 text-white text-[11px] font-bold flex items-center justify-center tabular-nums shadow">
                          {inCartQty}
                        </span>
                      )}
                      {variant.isWeighable && (
                        <span className="absolute top-1 right-1 z-10 px-1.5 py-0.5 rounded bg-slate-900/80 text-white text-[11px] font-bold inline-flex items-center gap-0.5">
                          <Scale className="w-2.5 h-2.5 text-teal-400" />
                          <span>ميزان</span>
                        </span>
                      )}
                      <div className="h-16 sm:h-20 w-full bg-slate-100 dark:bg-slate-800 relative overflow-hidden">
                        {product.imageUrl ? (
                          <img
                            src={product.imageUrl}
                            alt={product.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-slate-400 text-[11px] font-semibold px-1.5 text-center leading-tight">
                            {product.name}
                          </div>
                        )}
                      </div>
                      <div className="p-2 space-y-1 w-full">
                        <div className="text-[11px] font-bold text-slate-900 dark:text-slate-100 line-clamp-1 leading-tight">
                          {product.name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between gap-1">
                          <span className="truncate">{variant.name}</span>
                          <span
                            className={`tabular-nums shrink-0 ${
                              stock < 0
                                ? 'text-rose-600 dark:text-rose-400 font-bold'
                                : stock === 0
                                ? 'text-rose-500 font-semibold'
                                : stock <= variant.lowStockThreshold
                                ? 'text-amber-600 font-semibold'
                                : ''
                            }`}
                          >
                            {stock < 0 ? `سالب: ${stock}` : stock}
                          </span>
                        </div>
                        <div className="pt-0.5 flex items-center justify-between border-t border-slate-100 dark:border-slate-800">
                          <span className="text-xs font-bold text-teal-700 dark:text-teal-400 tabular-nums">
                            {formatMoney(variant.price)}
                          </span>
                          <span className="text-[11px] font-mono-tabular text-slate-400">
                            {variant.pluCode ? `PLU ${variant.pluCode}` : variant.barcode.slice(-4)}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* Left Zone: Spacious Cart & Checkout Trigger */}
        <div className="lg:col-span-5 xl:col-span-4 lg:sticky lg:top-20 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col overflow-hidden shadow-xs">
          {/* Cart Header */}
          <div className="p-3 sm:p-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShoppingCart className="w-4 h-4 text-teal-700 dark:text-teal-400" />
              <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                سلة البيع ({totalCartItems})
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <select
                value={selectedCustomerId}
                onChange={(e) => setSelectedCustomerId(e.target.value)}
                className="text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 max-w-[150px]"
              >
                <option value="">عميل نقدي عابر</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setShowAddCustomer(true)}
                title="إضافة عميل سريع (Alt+N)"
                aria-label="إضافة عميل سريع"
                className="relative group p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <PosTooltip label="إضافة عميل سريع" shortcut="Alt+N" align="left" />
              </button>
              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearCartWithUndo}
                  title="إفراغ السلة (Alt+Delete)"
                  aria-label="إفراغ السلة"
                  className="relative group p-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <PosTooltip label="إفراغ السلة" shortcut="Alt+Del" align="left" />
                </button>
              )}
            </div>
          </div>

          {/* Cart Items */}
          <div className="min-h-[220px] max-h-[380px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {cart.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500 space-y-3">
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
                const unitName = units.find((u) => u.id === line.variant.unitId)?.shortName || 'حبة';
                const step = line.variant.isWeighable ? 0.25 : 1;
                const branchStock = getVariantWarehouseStock(line.variant, activeWarehouse?.id, currentBranch.id, warehouses);
                const projectedAfterSale = Number((branchStock - line.qty).toFixed(3));
                const isLowAfterSale =
                  projectedAfterSale >= 0 &&
                  projectedAfterSale <= Math.max(0, line.variant.lowStockThreshold || 0);
                const minMarginThreshold = Number(currentTenant.settings.minMarginPercent ?? 0);
                const itemMarginPct =
                  line.variant.cost > 0 ? computeMarginPercent(line.variant.price, line.variant.cost) : null;
                const isLowMargin =
                  minMarginThreshold > 0 && itemMarginPct !== null && itemMarginPct < minMarginThreshold;
                const isHighlighted = lastAddedVariantId === line.variant.id;
                return (
                  <div
                    key={line.variant.id}
                    ref={(el) => {
                      cartItemRefs.current[line.variant.id] = el;
                    }}
                    className={`p-3 flex items-center justify-between gap-2 text-xs transition-all duration-500 ${
                      isHighlighted
                        ? 'bg-teal-50/95 dark:bg-teal-950/50 ring-2 ring-inset ring-teal-500/80'
                        : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                    }`}
                  >
                    <div className="w-10 h-10 rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 shrink-0 flex items-center justify-center">
                      {line.product.imageUrl ? (
                        <img
                          src={line.product.imageUrl}
                          alt={line.product.name}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                          {line.product.name.slice(0, 2)}
                        </span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-slate-900 dark:text-slate-100 truncate flex items-center gap-1">
                        {line.variant.isWeighable && <Scale className="w-3 h-3 text-teal-600 shrink-0" />}
                        <span className="truncate">{line.product.name}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums flex flex-wrap items-center gap-1.5">
                        <span>
                          {line.variant.name} · {unitName} · {formatMoney(line.variant.price)}
                        </span>
                        {projectedAfterSale < 0 ? (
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
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setCart((prev) =>
                            prev
                              .map((l) =>
                                l.variant.id === line.variant.id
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
                          if (!allowNegativeStock && rounded > branchStock) {
                            notifyToast('warning', `الحد الأقصى المتوفر في المخزن هو ${branchStock}.`);
                            return;
                          }
                          setCart((prev) =>
                            prev.map((l) =>
                              l.variant.id === line.variant.id ? { ...l, qty: rounded } : l
                            )
                          );
                        }}
                        className="w-14 text-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 py-1 font-bold tabular-nums text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const nextQty = Number((line.qty + step).toFixed(3));
                          if (!allowNegativeStock && nextQty > branchStock) {
                            notifyToast('warning', `الكمية المطلوبة تتجاوز المتوفر (${branchStock}) في ${currentBranch.name}.`);
                            return;
                          }
                          setCart((prev) =>
                            prev.map((l) =>
                              l.variant.id === line.variant.id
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
                            if (!allowNegativeStock && scaleWeight > branchStock) {
                              notifyToast('warning', `الوزن (${scaleWeight}) يتجاوز المتوفر (${branchStock}).`);
                              return;
                            }
                            setCart((prev) =>
                              prev.map((l) =>
                                l.variant.id === line.variant.id ? { ...l, qty: scaleWeight } : l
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
                      {formatMoney(line.variant.price * line.qty)}
                    </div>
                    <button
                      onClick={() => setCart((prev) => prev.filter((l) => l.variant.id !== line.variant.id))}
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
          <div className="p-4 bg-slate-50 dark:bg-slate-950/60 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs">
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
          <div className="p-3.5 border-t border-slate-200 dark:border-slate-800 space-y-2">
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

            <div className="grid grid-cols-2 gap-2">
              {can('pos.hold') && (
                <button
                  onClick={handleHoldCurrentCart}
                  disabled={cart.length === 0}
                  title="تعليق الفاتورة (F8)"
                  className="py-2 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 flex items-center justify-center gap-1.5"
                >
                  <PauseCircle className="w-3.5 h-3.5" />
                  <span>تعليق (F8)</span>
                </button>
              )}
              <button
                onClick={() => setActiveTab('labels')}
                className="py-2 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center gap-1.5"
              >
                <Tag className="w-3.5 h-3.5" />
                <span>طباعة ملصقات</span>
              </button>
            </div>
          </div>
        </div>
      </div>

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
                  عدد الأصناف: {totalCartItems} · العميل: {customers.find((c) => c.id === selectedCustomerId)?.name || 'عميل نقدي عابر'}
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
                        <span className="text-[11px] font-bold text-amber-700 dark:text-amber-400">
                          تصميم A4 المعتمد إجباري لهذا النوع
                        </span>
                      )}
                    </div>

                    {isMandatoryA4Category(effectiveCategory) ? (
                      <div className="p-2.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 text-[11px] font-semibold flex items-center justify-between">
                        <span>
                          سيتم إصدار وطباعة الفاتورة بتصميم A4 المعتمد ({getInvoiceCategoryLabel(effectiveCategory)}).
                        </span>
                        <span className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 font-bold">
                          A4 المعتمد
                        </span>
                      </div>
                    ) : (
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
                    )}
                  </div>

                  {/* Customer, Sales Rep, Due Date & Bilingual Notes */}
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <label className="font-bold text-slate-800 dark:text-slate-200">
                            {effectiveCategory === 'credit' ? 'العميل (إلزامي للآجل) *' : 'العميل (اختياري)'}
                          </label>
                          <button
                            type="button"
                            onClick={() => setShowAddCustomer(true)}
                            className="text-[11px] font-bold text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-1"
                          >
                            <UserPlus className="w-3 h-3" />
                            <span>إضافة عميل</span>
                          </button>
                        </div>
                        <select
                          value={selectedCustomerId}
                          onChange={(e) => setSelectedCustomerId(e.target.value)}
                          className={`w-full rounded-lg border px-3 py-2 bg-white dark:bg-slate-900 font-semibold ${
                            effectiveCategory === 'credit' && !selectedCustomerId
                              ? 'border-rose-400 dark:border-rose-700'
                              : 'border-slate-300 dark:border-slate-700'
                          }`}
                        >
                          <option value="">
                            {effectiveCategory === 'credit' ? '-- اختر العميل --' : 'عميل نقدي عابر'}
                          </option>
                          {customers.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name} {c.accountNumber ? `[${c.accountNumber}]` : c.phone ? `(${c.phone})` : ''}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block mb-1 font-bold text-slate-800 dark:text-slate-200">
                          المندوب المسؤول (Sales Rep)
                        </label>
                        <select
                          value={selectedSalesRepId}
                          onChange={(e) => setSelectedSalesRepId(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 bg-white dark:bg-slate-900 font-semibold"
                        >
                          <option value="">-- بدون مندوب محدد --</option>
                          {salesReps
                            .filter((r) => r.active)
                            .map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.code} · {r.name}
                              </option>
                            ))}
                        </select>
                      </div>
                    </div>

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

              {/* Bilingual Notes & Rep for Single-Cash A4 mode */}
              {!isMultiInvoiceMode && effectivePrintFormat === 'a4' && (
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 space-y-2.5">
                  <div>
                    <label className="block mb-1 font-bold text-slate-800 dark:text-slate-200">
                      المندوب المسؤول (Sales Rep)
                    </label>
                    <select
                      value={selectedSalesRepId}
                      onChange={(e) => setSelectedSalesRepId(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 bg-white dark:bg-slate-900 font-semibold"
                    >
                      <option value="">-- بدون مندوب محدد --</option>
                      {salesReps
                        .filter((r) => r.active)
                        .map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.code} · {r.name}
                          </option>
                        ))}
                    </select>
                  </div>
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
              )}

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
                        {[1, 5, 10, 20, 50].map((denom) => (
                          <button
                            key={denom}
                            type="button"
                            onClick={() =>
                              setCashTendered(denom.toFixed(currentTenant.settings.decimals))
                            }
                            className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-bold tabular-nums hover:border-teal-500 hover:bg-teal-50/50 dark:hover:bg-teal-950/30 transition-colors"
                          >
                            {denom}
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
                  (effectiveCategory === 'credit' && !selectedCustomerId)
                }
                className="flex-1 py-2.5 px-4 rounded-xl bg-teal-700 text-white text-sm font-bold hover:bg-teal-800 disabled:opacity-45 flex items-center justify-center gap-2 transition-colors"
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
          onClose={() => setCreatedInstallmentPlan(null)}
        />
      )}

      {/* Full Z-Report Modal for Shift Details & Shift Closing */}
      {zReportMode && (
        <ZReportModal
          shift={activeShift}
          mode={zReportMode}
          onClose={() => setZReportMode(null)}
        />
      )}

      {/* Receipt / A4 Print Preview Modal */}
      {receiptInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 sm:p-4 print-modal-backdrop">
          <div
            className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full overflow-hidden flex flex-col max-h-[92dvh] print-modal-card ${
              receiptPreviewFormat === 'a4' ? 'max-w-4xl' : 'max-w-md'
            }`}
          >
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 no-print">
              <div className="flex items-center gap-2">
                <span className="font-bold text-sm">
                  {receiptPreviewFormat === 'a4'
                    ? 'معاينة الفاتورة المعتمدة (A4)'
                    : `معاينة الفاتورة الحرارية (${currentTenant.settings.receiptWidth})`}
                </span>
                {isMandatoryA4Category(resolveInvoiceCategory(receiptInvoice)) ? (
                  <span className="text-[11px] font-bold text-amber-700 dark:text-amber-400">
                    · A4 إجباري ({getInvoiceCategoryLabel(resolveInvoiceCategory(receiptInvoice))})
                  </span>
                ) : (
                  <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden text-[11px]">
                    <button
                      type="button"
                      onClick={() => setReceiptPreviewFormat('thermal')}
                      className={`px-2.5 py-1 font-bold ${
                        receiptPreviewFormat === 'thermal'
                          ? 'bg-teal-700 text-white'
                          : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      حرارية
                    </button>
                    <button
                      type="button"
                      onClick={() => setReceiptPreviewFormat('a4')}
                      className={`px-2.5 py-1 font-bold ${
                        receiptPreviewFormat === 'a4'
                          ? 'bg-teal-700 text-white'
                          : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      A4
                    </button>
                  </div>
                )}
              </div>
              <button onClick={() => setReceiptInvoice(null)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 sm:p-5 bg-slate-100 dark:bg-slate-950 overflow-y-auto print-scroll-area print:bg-white print:p-0">
              <InvoicePrintDocument
                invoice={receiptInvoice}
                tenant={currentTenant}
                branch={currentBranch}
                customers={customers}
                salesReps={salesReps}
                overrideFormat={receiptPreviewFormat}
              />
            </div>
            <div className="p-3 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 no-print">
              <button
                onClick={() => printDocument()}
                className="flex-1 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 flex items-center justify-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>{receiptPreviewFormat === 'a4' ? 'طباعة الفاتورة (A4)' : 'طباعة الإيصال الحراري'}</span>
              </button>
              <button
                onClick={() => {
                  setReceiptInvoice(null);
                  setActiveTab('labels');
                }}
                className="py-2 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold whitespace-nowrap shrink-0"
              >
                طباعة ملصقات
              </button>
            </div>
          </div>
        </div>
      )}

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
                if (c.salesRepId) setSelectedSalesRepId(c.salesRepId);
                setNewCustName('');
                setNewCustPhone('');
                setNewCustAccountNumber('');
                setNewCustGeo({ governorate: '', district: '', village: '', deliveryZoneId: '' });
                setNewCustAddress('');
                setNewCustSalesRepId('');
                setShowAddCustomer(false);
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
                  <div key={l.variant.id} className="flex items-center justify-between py-2 border-b border-slate-800 text-sm">
                    <span>{l.product.name} ({l.variant.name}) × {l.qty}</span>
                    <span className="font-bold tabular-nums text-teal-300">{formatMoney(l.variant.price * l.qty)}</span>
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
                  <div className="font-bold tabular-nums mt-0.5">{formatMoney(activeShift.openingCash)}</div>
                </div>
                <div>
                  <div className="text-slate-500">مبيعات الوردية</div>
                  <div className="font-bold tabular-nums text-teal-700 dark:text-teal-400 mt-0.5">
                    {formatMoney(activeShift.totalSales)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">إجمالي المصروفات</div>
                  <div className="font-bold tabular-nums text-rose-600 mt-0.5">
                    {formatMoney(activeShift.totalExpenses)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">المتوقع بالدرج</div>
                  <div className="font-bold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                    {formatMoney(activeShift.expectedCash)}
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
                  <span className="tabular-nums text-rose-600">{formatMoney(activeShift.totalExpenses)}</span>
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
                  return (
                    <div key={o.id} className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-3 bg-slate-50/50 dark:bg-slate-950/40">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-extrabold text-sm text-teal-700">{o.orderNumber}</span>
                            <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-800">
                              {STORE_ORDER_STATUS_LABELS[o.status]}
                            </span>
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
                          {o.fulfillmentType === 'delivery' && branchDrivers.length > 0 && (
                            <select
                              value={chosenDriver}
                              onChange={(e) =>
                                setOnlineOrderDriverId((prev) => ({ ...prev, [o.id]: e.target.value }))
                              }
                              className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                            >
                              <option value="">بدون سائق</option>
                              {branchDrivers.map((d) => (
                                <option key={d.id} value={d.id}>{d.name}</option>
                              ))}
                            </select>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const inv = acceptAndCompleteOnlineOrder(o.id, activeShift.id, {
                              paymentStatus: chosenStatus,
                              driverId: chosenDriver || undefined,
                            });
                            if (inv) {
                              notifyToast(
                                'success',
                                chosenStatus === 'paid'
                                  ? `تم قبول وإكمال الطلب ${o.orderNumber} واحتسابه مالياً في ورديتك (${inv.invoiceNumber})`
                                  : `تم تسجيل الطلب ${o.orderNumber} بالطلبات الأونلاين للوردية — لن يُحتسب مالياً إلا عند الدفع الفعلي.`
                              );
                            }
                          }}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold shadow-xs"
                        >
                          <Check className="w-4 h-4" />
                          <span>{chosenStatus === 'paid' ? 'قبول واحتساب بالوردية' : 'إدراج كطلب أونلاين بالوردية'}</span>
                        </button>
                      </div>
                      {chosenStatus !== 'paid' && (
                        <div className="text-[11px] font-semibold text-amber-700 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-lg px-2.5 py-1.5">
                          سيظهر الطلب في بند الطلبات الأونلاين للوردية، ولن يُحتسب مالياً أو بالدرج إلا عند تأكيد الدفع الفعلي.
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
