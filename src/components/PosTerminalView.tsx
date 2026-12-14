import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Barcode,
  Calculator,
  Check,
  Clock,
  CreditCard,
  FileSpreadsheet,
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
  ShoppingCart,
  Tag,
  Trash2,
  Usb,
  UserPlus,
  Wallet,
  X,
} from 'lucide-react';
import { usePos } from '../context/PosContext';
import { Invoice, InvoiceItem, InvoicePayment, Product, ProductVariant } from '../types/pos';
import { formatDateTimeEn, formatTimeEn } from '../utils/formatters';
import { BarcodeSvg } from './BarcodeSvg';
import { ZReportModal } from './ZReportModal';

interface CartLine {
  product: Product;
  variant: ProductVariant;
  qty: number;
}

export const PosTerminalView: React.FC = () => {
  const {
    currentTenant,
    currentBranch,
    currentUser,
    categories,
    units,
    products,
    paymentMethods,
    customers,
    shifts,
    invoices,
    expenses,
    expenseCategories,
    canAccessRecord,
    can,
    isOnline,
    formatMoney,
    openShift,
    completeInvoice,
    holdInvoice,
    resumeHeldInvoice,
    addQuickCustomer,
    addExpense,
    deleteExpense,
    addExpenseCategory,
    notifyToast,
    setActiveTab,
  } = usePos();

  const barcodeInputRef = useRef<HTMLInputElement | null>(null);
  const [barcodeQuery, setBarcodeQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [discountMode, setDiscountMode] = useState<'amount' | 'percent'>('amount');
  const [discountInput, setDiscountInput] = useState<string>('');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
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
  const [paymentAmounts, setPaymentAmounts] = useState<Record<string, number>>({});
  const [cashTendered, setCashTendered] = useState<string>('');

  // Modals
  const [openingCashInput, setOpeningCashInput] = useState('0');
  const [zReportMode, setZReportMode] = useState<'view' | 'close' | null>(null);
  const [showCheckoutModal, setShowCheckoutModal] = useState(false);
  const [showCalculator, setShowCalculator] = useState(false);
  const [calcExpr, setCalcExpr] = useState('');
  const [showRecentInvoices, setShowRecentInvoices] = useState(false);
  const [showHeldInvoices, setShowHeldInvoices] = useState(false);
  const [showReturnModal, setShowReturnModal] = useState(false);
  const [returnInvoiceId, setReturnInvoiceId] = useState('');
  const [showAddCustomer, setShowAddCustomer] = useState(false);
  const [newCustName, setNewCustName] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');
  const [showCustomerDisplay, setShowCustomerDisplay] = useState(false);
  const [receiptInvoice, setReceiptInvoice] = useState<Invoice | null>(null);
  const [showExpenseModal, setShowExpenseModal] = useState(false);
  const [posExpCat, setPosExpCat] = useState(expenseCategories[0] || 'مستلزمات تشغيل');
  const [posExpDesc, setPosExpDesc] = useState('');
  const [posExpAmount, setPosExpAmount] = useState('');
  const [confirmDeleteExpId, setConfirmDeleteExpId] = useState<string | null>(null);
  const [showQuickExpCat, setShowQuickExpCat] = useState(false);
  const [quickExpCatName, setQuickExpCatName] = useState('');

  // Active shift for current user & branch
  const activeShift = useMemo(
    () => shifts.find((s) => s.branchId === currentBranch.id && s.status === 'open' && s.userId === currentUser.id) || null,
    [currentBranch.id, currentUser.id, shifts]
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

  const taxableBase = Math.max(0, Number((subtotal - effectiveDiscount).toFixed(currentTenant.settings.decimals)));
  const tax = Number(((taxableBase * currentTenant.settings.taxRate) / 100).toFixed(currentTenant.settings.decimals));
  const netTotal = Number((taxableBase + tax).toFixed(currentTenant.settings.decimals));

  // Auto-fill first payment method with Net Total whenever cart total changes
  useEffect(() => {
    if (activePaymentMethods.length === 0) return;
    const primaryId = activePaymentMethods[0].id;
    if (netTotal <= 0) {
      setPaymentAmounts({});
      setCashTendered('');
      return;
    }
    setPaymentAmounts({ [primaryId]: netTotal });
    setCashTendered(String(netTotal.toFixed(currentTenant.settings.decimals)));
  }, [netTotal, activePaymentMethods, currentTenant.settings.decimals]);

  // Smart Multi-Payment Auto-Rebalancing!
  const handlePaymentInput = (methodId: string, rawVal: string) => {
    const val = Math.max(0, parseFloat(rawVal) || 0);
    if (activePaymentMethods.length === 0) return;
    const primaryId = activePaymentMethods[0].id;

    if (methodId === primaryId) {
      setPaymentAmounts((prev) => ({ ...prev, [primaryId]: val }));
      return;
    }

    const otherSecondarySum = activePaymentMethods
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
    const availableStock = Number((variant.stockByBranch[currentBranch.id] ?? 0).toFixed(3));
    const currentCartQty = cart.find((l) => l.variant.id === variant.id)?.qty || 0;

    if (!allowNegativeStock && Number((currentCartQty + qtyToAdd).toFixed(3)) > availableStock) {
      notifyToast(
        'warning',
        `الكمية غير متوفرة في مخزن ${currentBranch.name} (المتوفر: ${availableStock}). يمكنك تمكين البيع بالسالب من الإعدادات.`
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
  };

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

  const handleBarcodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const code = barcodeQuery.trim();
    if (!code) return;

    // 1. Check EAN-13 Scale Barcode (PP IIIII WWWWW C)
    const scaleMatch = parseScaleBarcode(code);
    if (scaleMatch) {
      if (!canScale) {
        notifyToast('error', 'ليس لديك صلاحية استخدام باركود الميزان الإلكتروني.');
        return;
      }
      addToCart(scaleMatch.product, scaleMatch.variant, scaleMatch.weightKg);
      updateScaleWeight(scaleMatch.weightKg);
      notifyToast(
        'success',
        `تمت قراءة الميزان: ${scaleMatch.product.name} (${scaleMatch.weightKg.toFixed(3)} كجم)`
      );
      setBarcodeQuery('');
      return;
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
        setBarcodeQuery('');
        return;
      }
    }
    notifyToast('warning', `لم يتم العثور على باركود "${code}" في هذا الفرع.`);
  };

  const totalPaid = Object.values(paymentAmounts).reduce((a, b) => a + (b || 0), 0);
  const cashMethod = activePaymentMethods.find((pm) => pm.type === 'cash');
  const cashAllocated = cashMethod ? paymentAmounts[cashMethod.id] || 0 : 0;
  const parsedTendered = parseFloat(cashTendered) || 0;
  const changeDue = cashAllocated > 0 && parsedTendered > cashAllocated ? parsedTendered - cashAllocated : 0;

  const openCheckoutModal = () => {
    if (cart.length === 0) {
      notifyToast('warning', 'السلة فارغة.');
      return;
    }
    if (activePaymentMethods.length > 0 && Math.abs(totalPaid - netTotal) > 0.01) {
      setPaymentAmounts({ [activePaymentMethods[0].id]: netTotal });
    }
    setCashTendered(String(netTotal.toFixed(currentTenant.settings.decimals)));
    setShowCheckoutModal(true);
  };

  const handleCheckout = async () => {
    if (!activeShift) {
      notifyToast('error', 'لا يمكن البيع قبل فتح وردية.');
      return;
    }
    if (cart.length === 0) {
      notifyToast('warning', 'السلة فارغة.');
      return;
    }
    if (Math.abs(totalPaid - netTotal) > 0.01) {
      notifyToast('error', 'إجمالي المدفوعات يجب أن يطابق صافي الفاتورة.');
      return;
    }

    const items: InvoiceItem[] = cart.map((line) => ({
      productId: line.product.id,
      variantId: line.variant.id,
      productName: line.product.name,
      variantName: line.variant.name,
      unitName: units.find((u) => u.id === line.variant.unitId)?.shortName || 'حبة',
      barcode: line.variant.barcode,
      qty: line.qty,
      unitPrice: line.variant.price,
      cost: line.variant.cost,
      lineTotal: Number((line.variant.price * line.qty).toFixed(currentTenant.settings.decimals)),
    }));

    const payments: InvoicePayment[] = Object.entries(paymentAmounts)
      .filter(([, amt]) => amt > 0)
      .map(([pmId, amt]) => ({
        paymentMethodId: pmId,
        methodName: paymentMethods.find((m) => m.id === pmId)?.name || pmId,
        amount: amt,
      }));

    const cust = customers.find((c) => c.id === selectedCustomerId);
    const invNum = `INV-${currentBranch.code.split('-')[0]}-${Math.floor(1000 + Math.random() * 9000)}`;

    const created = await completeInvoice({
      branchId: currentBranch.id,
      shiftId: activeShift.id,
      userId: currentUser.id,
      userName: currentUser.name,
      customerId: cust?.id || null,
      customerName: cust?.name || null,
      invoiceNumber: invNum,
      type: 'sale',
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
      setCart([]);
      setDiscountInput('');
      setDiscountMode('amount');
      setSelectedCustomerId('');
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
    setDiscountInput('');
    setDiscountMode('amount');
  };

  const handleResumeHeld = (invId: string) => {
    const held = resumeHeldInvoice(invId);
    if (!held) return;
    const restored: CartLine[] = [];
    for (const item of held.items) {
      const prod = products.find((p) => p.id === item.productId);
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
    const orig = invoices.find((i) => i.id === sourceInvId);
    if (!orig) return;
    const ret = await completeInvoice({
      branchId: currentBranch.id,
      shiftId: activeShift.id,
      userId: currentUser.id,
      userName: currentUser.name,
      customerId: orig.customerId,
      customerName: orig.customerName,
      invoiceNumber: `RET-${orig.invoiceNumber}`,
      type: 'return',
      parentInvoiceId: orig.id,
      status: 'completed',
      subtotal: orig.subtotal,
      discount: orig.discount,
      tax: orig.tax,
      netTotal: orig.netTotal,
      items: orig.items,
      payments: [
        {
          paymentMethodId: activePaymentMethods[0]?.id || 'pm_cash',
          methodName: activePaymentMethods[0]?.name || 'نقدي',
          amount: orig.netTotal,
        },
      ],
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

  const heldInvoices = invoices.filter(
    (i) => i.branchId === currentBranch.id && i.status === 'held' && canAccessRecord(i)
  );
  const recentBranchInvoices = invoices
    .filter((i) => i.branchId === currentBranch.id && i.status === 'completed' && canAccessRecord(i))
    .slice(0, 12);

  // Strict Business Rule: Cannot sell without an open shift! (Sidebar is hidden here too)
  if (!activeShift) {
    return (
      <div className="min-h-[75vh] flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-5">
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
              فتح الوردية والبدء بالبيع
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* POS Top Action Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            onClick={() => setActiveTab('dashboard')}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-slate-700"
          >
            <ArrowRight className="w-3.5 h-3.5" />
            <span>لوحة التحكم</span>
          </button>

          <span className="h-5 w-px bg-slate-200 dark:bg-slate-700 mx-1 hidden sm:inline-block" />

          <button
            onClick={() => setZReportMode('view')}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
            <span>تفاصيل الوردية (Z-Report)</span>
          </button>

          {can('expenses.manage') && (
            <button
              onClick={() => setShowExpenseModal(true)}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-xs font-semibold hover:bg-amber-50 dark:hover:bg-amber-950/30 tabular-nums"
            >
              <Wallet className="w-3.5 h-3.5" />
              <span>مصروف وردية{activeShiftExpenses.length > 0 ? ` (${activeShiftExpenses.length})` : ''}</span>
            </button>
          )}

          {can('shift.close') && (
            <button
              onClick={() => setZReportMode('close')}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>إغلاق الوردية</span>
            </button>
          )}

          <button
            onClick={() => setShowRecentInvoices(true)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Receipt className="w-3.5 h-3.5" />
            <span>آخر الفواتير</span>
          </button>

          {can('pos.return') && (
            <button
              onClick={() => setShowReturnModal(true)}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>مرتجعات</span>
            </button>
          )}

          {can('pos.hold') && (
            <button
              onClick={() => setShowHeldInvoices(true)}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 tabular-nums"
            >
              <PauseCircle className="w-3.5 h-3.5" />
              <span>المعلّقة ({heldInvoices.length})</span>
            </button>
          )}

          {canScale && (
            <button
              onClick={() => setShowScalePanel((v) => !v)}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors tabular-nums ${
                showScalePanel || scaleWeight > 0
                  ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300'
                  : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Scale className="w-3.5 h-3.5" />
              <span>الميزان {scaleWeight > 0 ? `(${scaleWeight.toFixed(3)} كجم)` : ''}</span>
            </button>
          )}

          <button
            onClick={() => setShowCalculator(true)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Calculator className="w-3.5 h-3.5" />
            <span>حاسبة</span>
          </button>

          <button
            onClick={() => setShowCustomerDisplay(true)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Monitor className="w-3.5 h-3.5" />
            <span>شاشة العميل</span>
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
            onClick={toggleFullscreen}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            <span>{isFullscreen ? 'إنهاء الملء' : 'ملء الشاشة'}</span>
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
                    <span className="text-[10px] text-emerald-700 dark:text-emerald-400 font-bold">● متصل</span>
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
          {/* Barcode & Search Bar */}
          <form onSubmit={handleBarcodeSubmit} className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
            <input
              ref={barcodeInputRef}
              type="text"
              value={barcodeQuery}
              onChange={(e) => setBarcodeQuery(e.target.value)}
              placeholder="امسح الباركود أو باركود الميزان (20...) أو ابحث بالاسم / SKU / PLU..."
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

          {/* Product Cards Grid */}
          {filteredProducts.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center text-xs text-slate-500">
              لا توجد أصناف مطابقة للبحث أو الفئة المختارة.
            </div>
          ) : (
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 xl:grid-cols-6 gap-2">
              {filteredProducts.map((product) =>
                product.variants.map((variant) => {
                  const stock = variant.stockByBranch[currentBranch.id] ?? 0;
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
                        <span className="absolute top-1 left-1 z-10 min-w-[20px] h-5 px-1 rounded bg-teal-700 text-white text-[10px] font-bold flex items-center justify-center tabular-nums shadow">
                          {inCartQty}
                        </span>
                      )}
                      {variant.isWeighable && (
                        <span className="absolute top-1 right-1 z-10 px-1.5 py-0.5 rounded bg-slate-900/80 text-white text-[9px] font-bold inline-flex items-center gap-0.5">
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
                          <div className="w-full h-full flex items-center justify-center text-slate-400 text-[10px] font-semibold px-1.5 text-center leading-tight">
                            {product.name}
                          </div>
                        )}
                      </div>
                      <div className="p-2 space-y-1 w-full">
                        <div className="text-[11px] font-bold text-slate-900 dark:text-slate-100 line-clamp-1 leading-tight">
                          {product.name}
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center justify-between gap-1">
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
                          <span className="text-[9px] font-mono-tabular text-slate-400">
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
                onClick={() => setShowAddCustomer(true)}
                title="إضافة عميل سريع"
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <UserPlus className="w-3.5 h-3.5" />
              </button>
              {cart.length > 0 && (
                <button
                  onClick={() => {
                    setCart([]);
                    setDiscountInput('');
                    setDiscountMode('amount');
                  }}
                  title="إفراغ السلة"
                  className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Cart Items */}
          <div className="min-h-[220px] max-h-[380px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {cart.length === 0 ? (
              <div className="p-12 text-center text-xs text-slate-500 space-y-2">
                <ShoppingCart className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-700" />
                <div>امسح باركوداً أو اضغط على أي صنف لإضافته إلى الفاتورة.</div>
              </div>
            ) : (
              cart.map((line) => {
                const unitName = units.find((u) => u.id === line.variant.unitId)?.shortName || 'حبة';
                const step = line.variant.isWeighable ? 0.25 : 1;
                const branchStock = Number((line.variant.stockByBranch[currentBranch.id] ?? 0).toFixed(3));
                const projectedAfterSale = Number((branchStock - line.qty).toFixed(3));
                return (
                  <div key={line.variant.id} className="p-3 flex items-center justify-between gap-2 text-xs hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-slate-900 dark:text-slate-100 truncate flex items-center gap-1">
                        {line.variant.isWeighable && <Scale className="w-3 h-3 text-teal-600 shrink-0" />}
                        <span className="truncate">{line.product.name}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums flex flex-wrap items-center gap-1.5">
                        <span>
                          {line.variant.name} · {unitName} · {formatMoney(line.variant.price)}
                        </span>
                        {projectedAfterSale < 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-[10px] font-bold">
                            بيع بالسالب (سيصبح {projectedAfterSale})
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
            {currentTenant.settings.taxRate > 0 && (
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>الضريبة ({currentTenant.settings.taxRate}%)</span>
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
              </span>
              <span className="tabular-nums font-bold">{formatMoney(netTotal)}</span>
            </button>

            <div className="grid grid-cols-2 gap-2">
              {can('pos.hold') && (
                <button
                  onClick={handleHoldCurrentCart}
                  disabled={cart.length === 0}
                  className="py-2 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 flex items-center justify-center gap-1.5"
                >
                  <PauseCircle className="w-3.5 h-3.5" />
                  <span>تعليق الفاتورة</span>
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-2.5 sm:p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-lg max-h-[92dvh] flex flex-col overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">إنهاء الفاتورة وتحصيل الدفع</h3>
                <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  عدد الأصناف: {totalCartItems} · العميل: {customers.find((c) => c.id === selectedCustomerId)?.name || 'عميل نقدي عابر'}
                </div>
              </div>
              <button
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

              {/* Multi-Payment Distribution */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm text-slate-900 dark:text-slate-100">طرق الدفع (توزيع تلقائي ذكي)</span>
                  <span className="text-[11px] text-slate-500">انقر على الطريقة لاختيارها كاملة أو وزّع المبلغ</span>
                </div>
                <div className="space-y-2">
                  {activePaymentMethods.map((pm, idx) => {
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
                  <div className="flex items-center justify-between pt-1 border-t border-slate-200 dark:border-slate-800">
                    <span className="text-slate-500">الباقي للعميل (Change)</span>
                    <span className="text-base font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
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
                disabled={Math.abs(totalPaid - netTotal) > 0.01}
                className="flex-1 py-2.5 px-4 rounded-xl bg-teal-700 text-white text-sm font-bold hover:bg-teal-800 disabled:opacity-45 flex items-center justify-center gap-2 transition-colors"
              >
                <Check className="w-4 h-4" />
                <span>تأكيد الدفع وإصدار الفاتورة حرارياً</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full Z-Report Modal for Shift Details & Shift Closing */}
      {zReportMode && (
        <ZReportModal
          shift={activeShift}
          mode={zReportMode}
          onClose={() => setZReportMode(null)}
        />
      )}

      {/* Thermal Receipt Print Preview Modal */}
      {receiptInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between no-print">
              <span className="font-bold text-sm">معاينة الفاتورة الحرارية ({currentTenant.settings.receiptWidth})</span>
              <button onClick={() => setReceiptInvoice(null)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 bg-white text-slate-900 text-xs space-y-3 max-h-[70vh] overflow-y-auto">
              <div className="text-center space-y-1 border-b border-dashed border-slate-300 pb-3">
                <div className="text-base font-bold">{currentTenant.name}</div>
                <div className="text-[11px] text-slate-600">{currentTenant.settings.receiptHeader}</div>
                <div className="text-[11px] text-slate-600">{currentBranch.name} · {currentBranch.phone}</div>
              </div>
              <div className="grid grid-cols-2 gap-1 text-[11px]">
                <div>رقم الفاتورة: <strong className="font-mono-tabular">{receiptInvoice.invoiceNumber}</strong></div>
                <div className="text-left">الحالة: <strong>{receiptInvoice.createdOffline ? 'أوفلاين (معلّق)' : 'أونلاين'}</strong></div>
                <div>الكاشير: {receiptInvoice.userName}</div>
                <div className="text-left tabular-nums">{formatDateTimeEn(receiptInvoice.createdAt)}</div>
                {receiptInvoice.customerName && <div className="col-span-2">العميل: {receiptInvoice.customerName}</div>}
              </div>
              <table className="w-full border-y border-dashed border-slate-300 text-[11px]">
                <thead>
                  <tr className="border-b border-slate-200">
                    <th className="py-1.5 text-right">الصنف</th>
                    <th className="py-1.5 text-center">الكمية</th>
                    <th className="py-1.5 text-left">الإجمالي</th>
                  </tr>
                </thead>
                <tbody>
                  {receiptInvoice.items.map((it, i) => (
                    <tr key={i} className="border-b border-slate-100">
                      <td className="py-1.5">{it.productName} ({it.variantName})</td>
                      <td className="py-1.5 text-center tabular-nums">{it.qty}</td>
                      <td className="py-1.5 text-left tabular-nums">{formatMoney(it.lineTotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="space-y-1 text-[11px]">
                <div className="flex justify-between text-slate-600">
                  <span>المجموع الفرعي:</span>
                  <span className="tabular-nums">{formatMoney(receiptInvoice.subtotal)}</span>
                </div>
                {receiptInvoice.discount > 0 && (
                  <div className="flex justify-between text-amber-700 font-semibold">
                    <span>الخصم:</span>
                    <span className="tabular-nums">-{formatMoney(receiptInvoice.discount)}</span>
                  </div>
                )}
                {receiptInvoice.tax > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span>الضريبة:</span>
                    <span className="tabular-nums">{formatMoney(receiptInvoice.tax)}</span>
                  </div>
                )}
                <div className="flex justify-between font-bold text-sm pt-1 border-t border-dashed border-slate-300">
                  <span>الصافي:</span>
                  <span className="tabular-nums">{formatMoney(receiptInvoice.netTotal)}</span>
                </div>
                {receiptInvoice.payments.map((p, idx) => (
                  <div key={idx} className="flex justify-between text-slate-600">
                    <span>دفع ({p.methodName}):</span>
                    <span className="tabular-nums">{formatMoney(p.amount)}</span>
                  </div>
                ))}
              </div>
              <div className="flex flex-col items-center pt-2 border-t border-dashed border-slate-300">
                <BarcodeSvg value={receiptInvoice.invoiceNumber} height={36} width={1.4} fontSize={10} />
                <p className="text-[11px] text-slate-600 text-center mt-2">{currentTenant.settings.receiptFooter}</p>
              </div>
            </div>
            <div className="p-3 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 no-print">
              <button
                onClick={() => window.print()}
                className="flex-1 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 flex items-center justify-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>طباعة الإيصال</span>
              </button>
              <button
                onClick={() => {
                  setReceiptInvoice(null);
                  setActiveTab('labels');
                }}
                className="py-2 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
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
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-sm p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm">إضافة عميل سريع</h3>
              <button onClick={() => setShowAddCustomer(false)}><X className="w-4 h-4" /></button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newCustName.trim()) return;
                const c = addQuickCustomer(newCustName.trim(), newCustPhone.trim());
                setSelectedCustomerId(c.id);
                setNewCustName('');
                setNewCustPhone('');
                setShowAddCustomer(false);
              }}
              className="space-y-3"
            >
              <input
                type="text"
                placeholder="اسم العميل"
                value={newCustName}
                onChange={(e) => setNewCustName(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
              <input
                type="text"
                placeholder="رقم الهاتف"
                value={newCustPhone}
                onChange={(e) => setNewCustPhone(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm tabular-nums"
              />
              <button type="submit" className="w-full py-2 rounded-lg bg-teal-700 text-white text-sm font-semibold">
                حفظ وربط بالفاتورة
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Calculator Modal */}
      {showCalculator && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-72 p-4 space-y-3">
            <div className="flex justify-between items-center">
              <span className="text-sm font-bold">آلة حاسبة سريعة</span>
              <button onClick={() => setShowCalculator(false)}><X className="w-4 h-4" /></button>
            </div>
            <div className="p-3 rounded-lg bg-slate-100 dark:bg-slate-950 text-left font-mono-tabular text-lg font-bold min-h-[48px]">
              {calcExpr || '0'}
            </div>
            <div className="grid grid-cols-4 gap-1.5 text-sm font-bold">
              {['7', '8', '9', '/', '4', '5', '6', '*', '1', '2', '3', '-', '0', '.', 'C', '+'].map((btn) => (
                <button
                  key={btn}
                  onClick={() => {
                    if (btn === 'C') setCalcExpr('');
                    else setCalcExpr((prev) => prev + btn);
                  }}
                  className="py-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700"
                >
                  {btn}
                </button>
              ))}
              <button
                onClick={() => {
                  try {
                    const sanitized = calcExpr.replace(/[^0-9+\-*/.]/g, '');
                    const res = Function(`"use strict"; return (${sanitized})`)();
                    setCalcExpr(String(res));
                  } catch {
                    setCalcExpr('خطأ');
                  }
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-lg p-5 space-y-3">
            <div className="flex justify-between items-center">
              <h3 className="font-bold text-sm">آخر الفواتير في {currentBranch.name}</h3>
              <button onClick={() => setShowRecentInvoices(false)}><X className="w-4 h-4" /></button>
            </div>
            <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {recentBranchInvoices.map((inv) => (
                <div key={inv.id} className="py-2.5 flex items-center justify-between">
                  <div>
                    <div className="font-bold font-mono-tabular">{inv.invoiceNumber}</div>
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md p-5 space-y-3">
            <div className="flex justify-between items-center">
              <h3 className="font-bold text-sm">الفواتير المعلّقة</h3>
              <button onClick={() => setShowHeldInvoices(false)}><X className="w-4 h-4" /></button>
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md p-5 space-y-4">
            <div className="flex justify-between items-center">
              <h3 className="font-bold text-sm">إصدار مرتجع من فاتورة</h3>
              <button onClick={() => setShowReturnModal(false)}><X className="w-4 h-4" /></button>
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4">
          <div className="bg-slate-900 text-white border border-slate-700 rounded-2xl w-full max-w-2xl p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-800 pb-4">
              <div>
                <div className="text-xl font-bold text-teal-400">{currentTenant.name}</div>
                <div className="text-xs text-slate-400">شاشة العميل المباشرة · {currentBranch.name}</div>
              </div>
              <button onClick={() => setShowCustomerDisplay(false)} className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700">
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
            <div className="pt-4 border-t border-slate-800 flex items-center justify-between">
              <span className="text-lg text-slate-300">الإجمالي المستحق</span>
              <span className="text-3xl font-bold text-teal-400 tabular-nums">{formatMoney(netTotal)}</span>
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
    </div>
  );
};
