import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  History,
  Lock,
  Printer,
  RotateCcw,
  Search,
  Share2,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { exportCsv, usePos } from '../context/PosContext';
import type {
  Invoice,
  InvoiceCategory,
  InvoiceItem,
  InvoicePayment,
} from '../types/pos';
import { getEffectiveTaxRate, isDateInLockedPeriod } from '../utils/accountingCore';
import { classifyPaymentMethodType } from '../utils/accountingEngine';
import {
  computeInvoiceCreditAmount,
  computeVoucherCustomerArDelta,
  getClosedShiftIdSet,
  isInvoiceInClosedShift,
} from '../utils/partyLedgerHelpers';
import { formatDateEn, formatTimeEn } from '../utils/formatters';
import { getInvoiceNumberingRuleFromSettings } from '../utils/invoiceNumbering';
import { buildConfiguredOrSequentialInvoiceNumber } from '../utils/safeMath';
import { printDocument } from '../utils/print';
import {
  buildInvoiceShareText,
  buildWhatsAppShareUrl,
  exportSingleSalesInvoiceCsv,
  shareOrCopyText,
} from '../utils/shareDocument';
import { resolveDefaultWarehouseForBranch } from '../utils/warehouseHelpers';
import { CameraBarcodeModal } from './CameraBarcodeModal';
import { StatementDocPreviewModal } from './StatementDocPreviewModal';
import { ProductScanInput, ProductScanOption } from './ui/ProductScanInput';
import { SearchableOption, SearchablePicker } from './ui/SearchablePicker';

interface ReturnDraftItem {
  productId: string;
  variantId: string;
  productName: string;
  variantName: string;
  unitName: string;
  barcode: string;
  qty: number;
  unitPrice: number;
  cost: number;
  maxQty?: number;
}

const getTodayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const SalesReturnView: React.FC = () => {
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
    customers,
    salesReps,
    invoices,
    shifts,
    paymentMethods,
    accountingVouchers,
    formatMoney,
    completeInvoice,
    deleteOrVoidInvoice,
    notifyToast,
    activeSubTab,
    setActiveSubTab,
    navigateTo,
  } = usePos();

  const canReturn = can('pos.return');
  const canDeleteInv = can('invoice.delete');
  const canDiscount = can('pos.discount');
  const decimals = currentTenant.settings.decimals ?? 3;
  const lockedUntilDate = currentTenant.settings.accountingPeriodLockDate || '';
  const taxRate = getEffectiveTaxRate(currentTenant.settings);

  const [viewTab, setViewTab] = useState<'create' | 'history'>('create');

  useEffect(() => {
    if (activeSubTab === 'create' || activeSubTab === 'history') {
      setViewTab(activeSubTab);
    }
  }, [activeSubTab]);

  const switchTab = (next: 'create' | 'history') => {
    setViewTab(next);
    setActiveSubTab(next);
  };

  // Next sequential return number (respects configured return numbering or legacy RET-branch-YYMM-XXXX)
  const returnRuleConfig = getInvoiceNumberingRuleFromSettings('return', currentTenant.settings);
  const generateReturnNo = (dateStr: string) => {
    if (returnRuleConfig.isExplicitlyConfigured) {
      return buildConfiguredOrSequentialInvoiceNumber({
        tenantSettings: currentTenant.settings,
        type: 'return',
        branchPrefix: currentBranch.code || 'BR',
        existingBranchNums: invoices.filter((i) => i.branchId === currentBranch.id).map((i) => i.invoiceNumber),
        existingAllNums: invoices.map((i) => i.invoiceNumber),
      }).invoiceNumber;
    }
    const yy = dateStr.slice(2, 4) || '26';
    const mm = dateStr.slice(5, 7) || '01';
    const prefix = `RET-${currentBranch.code || 'BR'}-${yy}${mm}-`;
    const maxSeq = invoices.reduce((max, inv) => {
      if (!inv.invoiceNumber.startsWith(prefix)) return max;
      const tail = parseInt(inv.invoiceNumber.slice(prefix.length), 10);
      return Number.isFinite(tail) && tail > max ? tail : max;
    }, 0);
    return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
  };

  // Form state
  const [returnDate, setReturnDate] = useState<string>(() => getTodayIso());
  const [returnNumber, setReturnNumber] = useState<string>(() => generateReturnNo(getTodayIso()));
  const [returnBranchId, setReturnBranchId] = useState<string>(currentBranch.id);
  const [returnWarehouseId, setReturnWarehouseId] = useState<string>(
    () => resolveDefaultWarehouseForBranch(warehouses, currentBranch.id, 'pos')?.id || ''
  );
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [selectedSalesRepId, setSelectedSalesRepId] = useState<string>('');

  const [sourceInvoiceId, setSourceInvoiceId] = useState<string>('');
  const [invoiceScanInput, setInvoiceScanInput] = useState<string>('');
  const [invoiceScanError, setInvoiceScanError] = useState<string | null>(null);
  const [paymentMethodId, setPaymentMethodId] = useState<string>(
    () => paymentMethods[0]?.id || ''
  );
  const [discountInput, setDiscountInput] = useState<string>('0');
  const [returnNotes, setReturnNotes] = useState<string>('');
  const [returnNotesEn, setReturnNotesEn] = useState<string>('');
  const [draftItems, setDraftItems] = useState<ReturnDraftItem[]>([]);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  // Preview modal
  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);
  const [confirmVoidId, setConfirmVoidId] = useState<string | null>(null);

  // History filters
  const [histSearch, setHistSearch] = useState('');
  const [histDateFrom, setHistDateFrom] = useState('');
  const [histDateTo, setHistDateTo] = useState('');
  const [histBranchFilter, setHistBranchFilter] = useState<string>(isSuperAdmin ? 'all' : currentBranch.id);

  // Sync default warehouse when branch changes
  useEffect(() => {
    const branchWhs = warehouses.filter((w) => w.branchId === returnBranchId && w.active);
    if (!branchWhs.some((w) => w.id === returnWarehouseId)) {
      const def = resolveDefaultWarehouseForBranch(warehouses, returnBranchId, 'pos');
      setReturnWarehouseId(def?.id || branchWhs[0]?.id || '');
    }
  }, [returnBranchId, returnWarehouseId, warehouses]);

  // Active shift check for selected branch
  const openShift = useMemo(() => {
    return shifts.find(
      (s) =>
        s.status === 'open' &&
        s.branchId === returnBranchId &&
        (isSuperAdmin || s.userId === currentUser.id)
    );
  }, [currentUser.id, isSuperAdmin, returnBranchId, shifts]);

  const isLockedDate = useMemo(
    () => Boolean(lockedUntilDate && isDateInLockedPeriod(returnDate, lockedUntilDate)),
    [lockedUntilDate, returnDate]
  );

  const closedShiftIds = useMemo(() => getClosedShiftIdSet(shifts), [shifts]);

  // Customer account balances strictly from closed shifts + posted vouchers (matching accounting engine)
  const customerAccountMap = useMemo(() => {
    const map = new Map<
      string,
      {
        salesTotal: number;
        returnsTotal: number;
        creditSales: number;
        receipts: number;
        balance: number;
        invoiceCount: number;
      }
    >();
    customers.forEach((c) => {
      map.set(c.id, { salesTotal: 0, returnsTotal: 0, creditSales: 0, receipts: 0, balance: 0, invoiceCount: 0 });
    });

    invoices.forEach((inv) => {
      if (inv.status !== 'completed' || !inv.customerId || !isInvoiceInClosedShift(inv, closedShiftIds)) return;
      const entry = map.get(inv.customerId);
      if (!entry) return;
      const creditPart = computeInvoiceCreditAmount(inv, paymentMethods);
      if (inv.type === 'sale') {
        entry.salesTotal += inv.netTotal;
        entry.invoiceCount += 1;
        entry.creditSales += creditPart;
      } else {
        entry.returnsTotal += inv.netTotal;
        entry.creditSales -= creditPart;
      }
    });

    accountingVouchers.forEach((v) => {
      if (v.status === 'draft' || !v.partyId) return;
      const entry = map.get(v.partyId);
      if (!entry) return;
      const arDelta = computeVoucherCustomerArDelta(v);
      if (arDelta === 0) return;
      // arDelta > 0 increases receivable; arDelta < 0 acts as receipt reducing receivable
      if (arDelta > 0) entry.creditSales += arDelta;
      else entry.receipts += Math.abs(arDelta);
    });

    map.forEach((entry) => {
      entry.salesTotal = Number(entry.salesTotal.toFixed(decimals));
      entry.returnsTotal = Number(entry.returnsTotal.toFixed(decimals));
      entry.creditSales = Number(entry.creditSales.toFixed(decimals));
      entry.receipts = Number(entry.receipts.toFixed(decimals));
      entry.balance = Number((entry.creditSales - entry.receipts).toFixed(decimals));
    });

    return map;
  }, [accountingVouchers, closedShiftIds, customers, decimals, invoices, paymentMethods]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedCustomerId) || null,
    [customers, selectedCustomerId]
  );

  const selectedCustomerStats = selectedCustomer
    ? customerAccountMap.get(selectedCustomer.id)
    : undefined;

  const customerPickerOptions = useMemo<SearchableOption[]>(
    () =>
      customers.map((c) => {
        const st = customerAccountMap.get(c.id);
        const bal = st?.balance || 0;
        return {
          value: c.id,
          label: `${c.name}${c.accountNumber ? ` (#${c.accountNumber})` : ''}`,
          sublabel: c.phone || undefined,
          badge: formatMoney(bal),
          keywords: `${c.name} ${c.phone || ''} ${c.accountNumber || ''} ${c.id}`,
        };
      }),
    [customerAccountMap, customers, formatMoney]
  );

  const salesRepPickerOptions = useMemo<SearchableOption[]>(
    () =>
      salesReps
        .filter((r) => r.active !== false)
        .map((r) => ({
          value: r.id,
          label: r.name,
          sublabel: r.phone || undefined,
          keywords: `${r.name} ${r.phone || ''}`,
        })),
    [salesReps]
  );

  // Sale invoices available to load items from (same branch)
  const candidateSaleInvoices = useMemo(() => {
    return invoices
      .filter((inv) => {
        if (inv.type !== 'sale' || inv.status !== 'completed') return false;
        if (inv.branchId !== returnBranchId) return false;
        if (selectedCustomerId && inv.customerId !== selectedCustomerId) return false;
        return true;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 60);
  }, [invoices, returnBranchId, selectedCustomerId]);

  const sourceInvoiceOptions = useMemo<SearchableOption[]>(
    () =>
      candidateSaleInvoices.map((inv) => ({
        value: inv.id,
        label: `${inv.invoiceNumber} — ${inv.customerName || 'عميل نقدي'}`,
        sublabel: inv.invoiceDate || inv.createdAt.slice(0, 10),
        badge: formatMoney(inv.netTotal),
        keywords: `${inv.invoiceNumber} ${inv.customerName || ''}`,
      })),
    [candidateSaleInvoices, formatMoney]
  );

  const sourceInvoiceSummary = useMemo(() => {
    if (!sourceInvoiceId) return null;
    const inv = invoices.find((x) => x.id === sourceInvoiceId);
    if (!inv) return null;
    const alreadyReturned = new Map<string, number>();
    invoices
      .filter((x) => x.type === 'return' && x.status === 'completed' && x.parentInvoiceId === inv.id)
      .forEach((ret) => {
        ret.items.forEach((it) => {
          const k = `${it.productId}__${it.variantId}`;
          alreadyReturned.set(k, (alreadyReturned.get(k) || 0) + it.qty);
        });
      });
    const rows = inv.items.map((it) => {
      const k = `${it.productId}__${it.variantId}`;
      const returnedQty = Number((alreadyReturned.get(k) || 0).toFixed(3));
      const remainingQty = Math.max(0, Number((it.qty - returnedQty).toFixed(3)));
      return {
        productId: it.productId,
        variantId: it.variantId,
        productName: it.productName,
        variantName: it.variantName,
        soldQty: it.qty,
        returnedQty,
        remainingQty,
      };
    });
    return { inv, rows };
  }, [invoices, sourceInvoiceId]);

  const handleLoadFromSaleInvoice = (inv: Invoice) => {
    setInvoiceScanError(null);
    setSourceInvoiceId(inv.id);
    setInvoiceScanInput(inv.invoiceNumber);
    if (inv.customerId) setSelectedCustomerId(inv.customerId);
    if (inv.salesRepId) setSelectedSalesRepId(inv.salesRepId);
    if (inv.warehouseId) setReturnWarehouseId(inv.warehouseId);
    if (inv.payments?.[0]?.paymentMethodId) {
      setPaymentMethodId(inv.payments[0].paymentMethodId);
    }
    // Calculate already returned quantities for this parent invoice
    const alreadyReturned = new Map<string, number>();
    invoices
      .filter((x) => x.type === 'return' && x.status === 'completed' && x.parentInvoiceId === inv.id)
      .forEach((ret) => {
        ret.items.forEach((it) => {
          const k = `${it.productId}__${it.variantId}`;
          alreadyReturned.set(k, (alreadyReturned.get(k) || 0) + it.qty);
        });
      });

    const loaded: ReturnDraftItem[] = inv.items
      .map((it) => {
        const k = `${it.productId}__${it.variantId}`;
        const remaining = Math.max(0, Number((it.qty - (alreadyReturned.get(k) || 0)).toFixed(3)));
        if (remaining <= 0) return null;
        return {
          productId: it.productId,
          variantId: it.variantId,
          productName: it.productName,
          variantName: it.variantName,
          unitName: it.unitName,
          barcode: it.barcode,
          qty: remaining,
          unitPrice: it.unitPrice,
          cost: it.cost,
          maxQty: remaining,
        };
      })
      .filter(Boolean) as ReturnDraftItem[];

    if (loaded.length === 0) {
      setDraftItems([]);
      const msg = `جميع بنود الفاتورة ${inv.invoiceNumber} تم إرجاعها بالكامل مسبقاً.`;
      setInvoiceScanError(msg);
      notifyToast('warning', msg);
      return;
    }
    setDraftItems(loaded);
    notifyToast('success', `تم استدعاء ${loaded.length} صنف من الفاتورة ${inv.invoiceNumber}.`);
  };

  const handleScanSourceInvoice = (rawQuery: string): boolean => {
    const clean = rawQuery.trim().toLowerCase();
    if (!clean) {
      setInvoiceScanError('يرجى إدخال أو مسح رقم الفاتورة أو الباركود أو UUID.');
      return false;
    }
    const matched = invoices.find(
      (inv) =>
        inv.invoiceNumber.toLowerCase() === clean ||
        inv.id.toLowerCase() === clean ||
        (inv.uuid || '').toLowerCase() === clean
    );
    if (!matched) {
      const msg = `لم يتم العثور على فاتورة مطابقة لـ: ${rawQuery.trim()}`;
      setInvoiceScanError(msg);
      notifyToast('error', msg);
      return false;
    }
    if (matched.type !== 'sale') {
      const msg = `المستند ${matched.invoiceNumber} هو سند مرتجع وليس فاتورة بيع قابلة للإرجاع.`;
      setInvoiceScanError(msg);
      notifyToast('warning', msg);
      return false;
    }
    if (matched.status !== 'completed') {
      const msg = `الفاتورة ${matched.invoiceNumber} ملغاة أو غير مكتملة ولا يمكن عمل مرتجع عليها.`;
      setInvoiceScanError(msg);
      notifyToast('error', msg);
      return false;
    }
    if (!isSuperAdmin && matched.branchId !== returnBranchId) {
      const msg = `الفاتورة ${matched.invoiceNumber} تخص فرعاً آخر ولا يمكنك إرجاعها من هذا الفرع.`;
      setInvoiceScanError(msg);
      notifyToast('error', msg);
      return false;
    }
    if (matched.branchId !== returnBranchId && isSuperAdmin) {
      setReturnBranchId(matched.branchId);
    }
    handleLoadFromSaleInvoice(matched);
    return true;
  };

  // All returnable branch catalog items (fed to single-field ProductScanInput)
  const catalogItems = useMemo(() => {
    const out: Array<{
      productId: string;
      variantId: string;
      productName: string;
      variantName: string;
      unitName: string;
      barcode: string;
      sku: string;
      pluCode: string;
      price: number;
      cost: number;
    }> = [];
    for (const p of products) {
      if (!p.active || !p.branchIds.includes(returnBranchId)) continue;
      if (
        returnWarehouseId &&
        Array.isArray(p.warehouseIds) &&
        p.warehouseIds.length > 0 &&
        !p.warehouseIds.includes(returnWarehouseId) &&
        !p.variants.some((vr) => Math.abs(Number(vr.stockByWarehouse?.[returnWarehouseId] ?? 0)) > 0.0005)
      ) {
        continue;
      }
      for (const v of p.variants) {
        out.push({
          productId: p.id,
          variantId: v.id,
          productName: p.name,
          variantName: v.name,
          unitName: units.find((u) => u.id === v.unitId)?.name || 'حبة',
          barcode: v.barcode || '',
          sku: v.sku || '',
          pluCode: v.pluCode || '',
          price: v.price,
          cost: v.cost,
        });
      }
    }
    return out;
  }, [products, returnBranchId, returnWarehouseId, units]);

  const scanOptions = useMemo<ProductScanOption[]>(
    () =>
      catalogItems.map((it) => ({
        productId: it.productId,
        variantId: it.variantId,
        productName: it.productName,
        variantName: it.variantName,
        barcode: it.barcode,
        sku: it.sku,
        pluCode: it.pluCode,
        priceLabel: formatMoney(it.price),
      })),
    [catalogItems, formatMoney]
  );

  const addItemToDraft = (item: {
    productId: string;
    variantId: string;
    productName: string;
    variantName: string;
    unitName: string;
    barcode: string;
    price: number;
    cost: number;
  }) => {
    setDraftItems((prev) => {
      const idx = prev.findIndex(
        (x) => x.productId === item.productId && x.variantId === item.variantId
      );
      if (idx >= 0) {
        return prev.map((x, i) =>
          i === idx
            ? {
                ...x,
                qty: x.maxQty ? Math.min(x.maxQty, x.qty + 1) : x.qty + 1,
              }
            : x
        );
      }
      return [
        ...prev,
        {
          productId: item.productId,
          variantId: item.variantId,
          productName: item.productName,
          variantName: item.variantName,
          unitName: item.unitName,
          barcode: item.barcode,
          qty: 1,
          unitPrice: item.price,
          cost: item.cost,
        },
      ];
    });
  };

  const handleBarcodeScan = (code: string): boolean => {
    const clean = code.trim().toLowerCase();
    for (const p of products) {
      if (!p.active || !p.branchIds.includes(returnBranchId)) continue;
      for (const v of p.variants) {
        if ((v.barcode || '').toLowerCase() === clean || (v.sku || '').toLowerCase() === clean) {
          addItemToDraft({
            productId: p.id,
            variantId: v.id,
            productName: p.name,
            variantName: v.name,
            unitName: units.find((u) => u.id === v.unitId)?.name || 'حبة',
            barcode: v.barcode || v.sku || '',
            price: v.price,
            cost: v.cost,
          });
          notifyToast('success', `تمت إضافة "${p.name} (${v.name})" للمرتجع.`);
          return true;
        }
      }
    }
    notifyToast('error', `لم يتم العثور على صنف في هذا الفرع بالباركود: ${code}`);
    return false;
  };

  // Totals
  const subtotal = useMemo(
    () =>
      Number(
        draftItems
          .reduce((s, it) => s + Math.max(0, it.qty) * Math.max(0, it.unitPrice), 0)
          .toFixed(decimals)
      ),
    [decimals, draftItems]
  );
  const discount = canDiscount ? Math.min(subtotal, Math.max(0, parseFloat(discountInput) || 0)) : 0;
  const taxableBase = Math.max(0, subtotal - discount);
  const tax = Number(((taxableBase * taxRate) / 100).toFixed(decimals));
  const netTotal = Number((taxableBase + tax).toFixed(decimals));

  const selectedMethod = paymentMethods.find((m) => m.id === paymentMethodId) || paymentMethods[0];
  const selectedMethodType = selectedMethod
    ? classifyPaymentMethodType(selectedMethod.id, selectedMethod.name, paymentMethods)
    : 'cash';

  const resolvedCategory: InvoiceCategory =
    selectedMethodType === 'credit'
      ? 'credit'
      : selectedMethodType === 'under_collection'
      ? 'cash_under_collection'
      : 'cash';

  const resetForm = () => {
    const today = getTodayIso();
    setReturnDate(today);
    setReturnNumber(generateReturnNo(today));
    setSourceInvoiceId('');
    setInvoiceScanInput('');
    setInvoiceScanError(null);
    setSelectedSalesRepId(selectedCustomer?.salesRepId || '');
    setDraftItems([]);
    setDiscountInput('0');
    setReturnNotes('');
    setReturnNotesEn('');
  };

  const resolvedSalesRep = useMemo(() => {
    const repId = selectedSalesRepId || selectedCustomer?.salesRepId || null;
    if (!repId) return { id: null, name: null };
    const found = salesReps.find((r) => r.id === repId);
    return {
      id: repId,
      name: found?.name || selectedCustomer?.salesRepName || null,
    };
  }, [salesReps, selectedCustomer?.salesRepId, selectedCustomer?.salesRepName, selectedSalesRepId]);

  const buildDraftPreviewDoc = (): Invoice => {
    const items: InvoiceItem[] = draftItems.map((it) => ({
      productId: it.productId,
      variantId: it.variantId,
      productName: it.productName,
      variantName: it.variantName,
      unitName: it.unitName,
      barcode: it.barcode,
      qty: it.qty,
      unitPrice: it.unitPrice,
      cost: it.cost,
      lineTotal: Number((it.qty * it.unitPrice).toFixed(decimals)),
    }));
    const payments: InvoicePayment[] = selectedMethod
      ? [{ paymentMethodId: selectedMethod.id, methodName: selectedMethod.name, amount: netTotal }]
      : [];
    const srcInv = invoices.find((x) => x.id === sourceInvoiceId);
    return {
      id: 'draft_preview',
      uuid: 'draft',
      tenantId: currentTenant.id,
      branchId: returnBranchId,
      warehouseId: returnWarehouseId || undefined,
      warehouseName: warehouses.find((w) => w.id === returnWarehouseId)?.name,
      shiftId: openShift?.id || '',
      userId: currentUser.id,
      userName: currentUser.name,
      customerId: selectedCustomer?.id || null,
      customerName: selectedCustomer?.name || null,
      salesRepId: resolvedSalesRep.id,
      salesRepName: resolvedSalesRep.name,
      invoiceNumber: returnNumber.trim() || generateReturnNo(returnDate),
      type: 'return',
      invoiceCategory: resolvedCategory,
      invoiceDate: returnDate,
      parentInvoiceId: srcInv?.id,
      parentInvoiceNumber: srcInv?.invoiceNumber,
      invoiceNotes: returnNotes.trim() || undefined,
      invoiceNotesEn: returnNotesEn.trim() || undefined,
      status: 'completed',
      subtotal,
      discount,
      tax,
      netTotal,
      items,
      payments,
      createdOffline: false,
      syncStatus: 'synced',
      deviceId: 'preview',
      createdAt: `${returnDate}T12:00:00.000Z`,
    };
  };

  const handleSubmit = async (printAfterSave: boolean) => {
    if (!canReturn) {
      notifyToast('error', 'ليس لديك صلاحية إصدار فواتير مرتجع مبيعات.');
      return;
    }
    if (isLockedDate) {
      notifyToast('error', `التاريخ ${returnDate} يقع ضمن فترة محاسبية مقفلة (حتى ${lockedUntilDate}).`);
      return;
    }
    if (!openShift) {
      notifyToast('error', 'يرجى فتح وردية كاشير في هذا الفرع أولاً لربط المرتجع بها وبالتقرير اليومي.');
      return;
    }
    if (draftItems.length === 0) {
      notifyToast('error', 'يرجى إضافة صنف واحد على الأقل إلى فاتورة المرتجع.');
      return;
    }
    if (selectedMethodType === 'credit' && !selectedCustomer) {
      notifyToast('error', 'المرتجع الآجل (خصم من حساب العميل) يتطلب اختيار حساب العميل.');
      return;
    }
    if (!selectedMethod) {
      notifyToast('error', 'يرجى اختيار طريقة رد المبلغ / التسوية.');
      return;
    }
    const invalidQtyItem = draftItems.find(
      (it) => it.qty <= 0 || (it.maxQty !== undefined && it.qty > it.maxQty + 0.0001)
    );
    if (invalidQtyItem) {
      notifyToast(
        'error',
        `الكمية المرتجعة للصنف "${invalidQtyItem.productName}" يجب أن تكون أكبر من صفر وألا تتجاوز المتبقي القابل للإرجاع (${invalidQtyItem.maxQty ?? 'غير محدد'}).`
      );
      return;
    }

    setSaving(true);
    try {
      const srcInv = invoices.find((x) => x.id === sourceInvoiceId);
      const items: InvoiceItem[] = draftItems.map((it) => ({
        productId: it.productId,
        variantId: it.variantId,
        productName: it.productName,
        variantName: it.variantName,
        unitName: it.unitName,
        barcode: it.barcode,
        qty: it.qty,
        unitPrice: it.unitPrice,
        cost: it.cost,
        lineTotal: Number((it.qty * it.unitPrice).toFixed(decimals)),
      }));
      const payments: InvoicePayment[] = [
        { paymentMethodId: selectedMethod.id, methodName: selectedMethod.name, amount: netTotal },
      ];
      const created = await completeInvoice({
        branchId: returnBranchId,
        warehouseId: returnWarehouseId || undefined,
        warehouseName: warehouses.find((w) => w.id === returnWarehouseId)?.name,
        shiftId: openShift.id,
        userId: currentUser.id,
        userName: currentUser.name,
        customerId: selectedCustomer?.id || null,
        customerName: selectedCustomer?.name || null,
        salesRepId: resolvedSalesRep.id,
        salesRepName: resolvedSalesRep.name,
        invoiceNumber: returnNumber.trim() || generateReturnNo(returnDate),
        autoAssignNumber: returnRuleConfig.isExplicitlyConfigured && returnNumber.trim() === generateReturnNo(returnDate),
        type: 'return',
        invoiceCategory: resolvedCategory,
        printFormat: resolvedCategory === 'credit' || resolvedCategory === 'cash_under_collection' ? 'a4' : undefined,
        invoiceDate: returnDate,
        parentInvoiceId: srcInv?.id,
        parentInvoiceNumber: srcInv?.invoiceNumber,
        invoiceNotes: returnNotes.trim() || undefined,
        invoiceNotesEn: returnNotesEn.trim() || undefined,
        status: 'completed',
        subtotal,
        discount,
        tax,
        netTotal,
        items,
        payments,
      });

      if (created) {
        notifyToast('success', `تم اعتماد مرتجع المبيعات ${created.invoiceNumber} وربطه بالمخزون والعميل والمحاسبة.`);
        resetForm();
        if (printAfterSave) {
          setPreviewInvoice(created);
        }
      }
    } finally {
      setSaving(false);
    }
  };

  // Filtered returns history
  const filteredReturns = useMemo(() => {
    const q = histSearch.trim().toLowerCase();
    return invoices
      .filter((inv) => {
        if (inv.type !== 'return') return false;
        if (!canAccessRecord(inv)) return false;
        if (histBranchFilter !== 'all' && inv.branchId !== histBranchFilter) return false;
        const dStr = inv.invoiceDate || inv.createdAt.slice(0, 10);
        if (histDateFrom && dStr < histDateFrom) return false;
        if (histDateTo && dStr > histDateTo) return false;
        if (!q) return true;
        return (
          inv.invoiceNumber.toLowerCase().includes(q) ||
          (inv.parentInvoiceNumber || '').toLowerCase().includes(q) ||
          (inv.customerName || '').toLowerCase().includes(q) ||
          (inv.invoiceNotes || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.invoiceDate || b.createdAt).localeCompare(a.invoiceDate || a.createdAt));
  }, [canAccessRecord, histBranchFilter, histDateFrom, histDateTo, histSearch, invoices]);

  const historySummary = useMemo(() => {
    const active = filteredReturns.filter((i) => i.status === 'completed');
    const total = active.reduce((s, i) => s + i.netTotal, 0);
    const credit = active
      .filter((i) => i.invoiceCategory === 'credit')
      .reduce((s, i) => s + i.netTotal, 0);
    return {
      count: active.length,
      total: Number(total.toFixed(decimals)),
      credit: Number(credit.toFixed(decimals)),
      cashBank: Number((total - credit).toFixed(decimals)),
    };
  }, [decimals, filteredReturns]);

  const exportHistoryCsv = () => {
    const includeTaxColumn =
      taxRate > 0 || filteredReturns.some((r) => Math.abs(Number(r.tax) || 0) > 0.0001);
    exportCsv(
      `sales-returns-${currentTenant.slug}-${getTodayIso()}.csv`,
      [
        'رقم المرتجع',
        'تاريخ المرتجع',
        'الفاتورة الأصلية',
        'العميل',
        'الفرع',
        'المخزن',
        'طريقة التسوية',
        'الخصم',
        ...(includeTaxColumn ? ['الضريبة'] : []),
        'الصافي',
        'الحالة',
        'ملاحظات',
      ],
      filteredReturns.map((r) => [
        r.invoiceNumber,
        r.invoiceDate || r.createdAt.slice(0, 10),
        r.parentInvoiceNumber || '',
        r.customerName || 'عميل نقدي',
        branches.find((b) => b.id === r.branchId)?.name || '',
        r.warehouseName || warehouses.find((w) => w.id === r.warehouseId)?.name || '',
        r.payments.map((p) => p.methodName).join(' + '),
        r.discount,
        ...(includeTaxColumn ? [r.tax] : []),
        r.netTotal,
        r.status === 'voided' ? 'ملغاة' : 'معتمدة',
        r.invoiceNotes || '',
      ])
    );
  };

  return (
    <div className="p-3 sm:p-5 max-w-[1600px] mx-auto space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 flex items-center justify-center shrink-0">
            <RotateCcw className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">
              {viewTab === 'create' ? 'فاتورة مرتجع مبيعات' : 'سجل مرتجعات المبيعات'}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              مرتبطة تلقائياً بالمخازن، حسابات العملاء، الولاء، الورديات، والقيود المحاسبية
            </p>
          </div>
        </div>
      </div>

      {/* =======================================================
          TAB 1: CREATE SALES RETURN
         ======================================================= */}
      {viewTab === 'create' && (
        <div className="space-y-4">
          {!openShift && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/40 dark:border-amber-800 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>لا توجد وردية كاشير مفتوحة في هذا الفرع حالياً. يلزم فتح وردية لاعتماد المرتجع وربطه بتقرير Z-Report.</span>
              </div>
              <button
                type="button"
                onClick={() => navigateTo('pos')}
                className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold"
              >
                الانتقال لشاشة البيع لفتح وردية
              </button>
            </div>
          )}

          {isLockedDate && (
            <div className="rounded-xl border border-rose-300 bg-rose-50 dark:bg-rose-950/40 dark:border-rose-800 px-4 py-3 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2 font-semibold">
              <Lock className="w-4 h-4 shrink-0" />
              <span>التاريخ المحدد ({returnDate}) يقع ضمن فترة محاسبية مقفلة حتى {lockedUntilDate}. يرجى اختيار تاريخ بعد الإقفال.</span>
            </div>
          )}

          {/* Header Fields Card */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 text-xs">
              {/* Return Date */}
              <div className="md:col-span-2">
                <label className="font-bold text-slate-700 dark:text-slate-300 mb-1 flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 text-rose-600" />
                  <span>تاريخ المرتجع</span>
                </label>
                <input
                  type="date"
                  value={returnDate}
                  onChange={(e) => {
                    const next = e.target.value;
                    setReturnDate(next);
                    if (next) setReturnNumber(generateReturnNo(next));
                  }}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums font-semibold"
                />
              </div>

              {/* Return Number */}
              <div className="md:col-span-2">
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  رقم سند المرتجع
                </label>
                <input
                  type="text"
                  value={returnNumber}
                  onChange={(e) => setReturnNumber(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular font-semibold"
                />
              </div>

              {/* Branch */}
              <div className="md:col-span-2">
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  الفرع
                </label>
                <select
                  value={returnBranchId}
                  disabled={!isSuperAdmin}
                  onChange={(e) => setReturnBranchId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 disabled:opacity-60"
                >
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Warehouse (stock restored here) */}
              <div className="md:col-span-3">
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  المخزن المستلم للمرتجع
                </label>
                <select
                  value={returnWarehouseId}
                  onChange={(e) => setReturnWarehouseId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                >
                  {warehouses
                    .filter((w) => w.branchId === returnBranchId && w.active)
                    .map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                </select>
              </div>

              {/* Refund / Payment Method */}
              <div className="md:col-span-3">
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  طريقة رد المبلغ / التسوية
                </label>
                <select
                  value={paymentMethodId}
                  onChange={(e) => setPaymentMethodId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-semibold"
                >
                  {paymentMethods.map((pm) => (
                    <option key={pm.id} value={pm.id}>
                      {pm.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Searchable Customer, Sales Rep & Original Invoice Loader */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 text-xs">
              <div className="lg:col-span-5">
                <SearchablePicker
                  label={`حساب العميل ${selectedMethodType === 'credit' ? '(إلزامي للآجل) *' : '(اختياري — نقدي افتراضياً)'}`}
                  options={customerPickerOptions}
                  value={selectedCustomerId}
                  onChange={(custId) => {
                    setSelectedCustomerId(custId);
                    if (!custId) {
                      setSourceInvoiceId('');
                      setSelectedSalesRepId('');
                    } else {
                      const c = customers.find((x) => x.id === custId);
                      if (c?.salesRepId) setSelectedSalesRepId(c.salesRepId);
                    }
                  }}
                  placeholder="عميل نقدي عام — اضغط للبحث عن عميل..."
                  searchPlaceholder="الاسم / الهاتف / رقم الحساب..."
                  onQuickAdd={() => navigateTo('catalog', 'customers_new')}
                  quickAddLabel="عميل جديد"
                />
              </div>

              <div className="lg:col-span-3">
                <SearchablePicker
                  label="المندوب المسؤول (اختياري)"
                  options={salesRepPickerOptions}
                  value={selectedSalesRepId}
                  onChange={setSelectedSalesRepId}
                  placeholder="بدون مندوب محدد"
                  searchPlaceholder="ابحث باسم المندوب..."
                />
              </div>

              {/* Load Items From Previous Sale Invoice */}
              <div className="lg:col-span-4">
                <SearchablePicker
                  label="استدعاء من فاتورة بيع سابقة (اختياري)"
                  options={sourceInvoiceOptions}
                  value={sourceInvoiceId}
                  onChange={(id) => {
                    if (!id) {
                      setSourceInvoiceId('');
                      setInvoiceScanInput('');
                      setInvoiceScanError(null);
                      return;
                    }
                    const found = invoices.find((x) => x.id === id);
                    if (found) handleLoadFromSaleInvoice(found);
                  }}
                  placeholder="ابحث برقم الفاتورة أو العميل..."
                  searchPlaceholder="رقم الفاتورة / العميل..."
                />
              </div>
            </div>

            {/* Direct Invoice Barcode / Number / UUID Scan Bar */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-end gap-2">
                <div className="flex-1 min-w-[220px]">
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    مسح باركود / رقم / UUID الفاتورة الأصلية
                  </label>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={invoiceScanInput}
                      onChange={(e) => {
                        setInvoiceScanInput(e.target.value);
                        if (invoiceScanError) setInvoiceScanError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleScanSourceInvoice(invoiceScanInput);
                        }
                      }}
                      placeholder="امسح باركود الفاتورة أو اكتب رقمها مثل INV-... ثم اضغط Enter"
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pr-9 pl-3 py-2 font-mono-tabular font-semibold"
                    />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleScanSourceInvoice(invoiceScanInput)}
                  className="px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold inline-flex items-center gap-1.5"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span>استدعاء الفاتورة</span>
                </button>
                {sourceInvoiceId && (
                  <button
                    type="button"
                    onClick={() => {
                      setSourceInvoiceId('');
                      setInvoiceScanInput('');
                      setInvoiceScanError(null);
                    }}
                    className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-semibold hover:bg-white dark:hover:bg-slate-900"
                  >
                    فك الارتباط
                  </button>
                )}
              </div>

              {invoiceScanError && (
                <div className="rounded-lg border border-rose-300 bg-rose-50 dark:bg-rose-950/40 dark:border-rose-800 px-3 py-2 text-rose-700 dark:text-rose-300 font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{invoiceScanError}</span>
                </div>
              )}

              {sourceInvoiceSummary && (
                <div className="rounded-lg border border-teal-200 dark:border-teal-800 bg-white dark:bg-slate-900 overflow-hidden">
                  <div className="px-3 py-2 bg-teal-50/70 dark:bg-teal-950/30 border-b border-teal-200 dark:border-teal-800 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-teal-900 dark:text-teal-200">
                      الفاتورة المرتبطة: {sourceInvoiceSummary.inv.invoiceNumber}
                    </span>
                    <span className="text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                      التاريخ: {sourceInvoiceSummary.inv.invoiceDate || sourceInvoiceSummary.inv.createdAt.slice(0, 10)} · الإجمالي: {formatMoney(sourceInvoiceSummary.inv.netTotal)}
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-[11px] text-right">
                      <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500">
                        <tr>
                          <th className="py-1.5 px-3">الصنف</th>
                          <th className="py-1.5 px-3">المباع</th>
                          <th className="py-1.5 px-3">المرتجع سابقاً</th>
                          <th className="py-1.5 px-3">المتبقي للإرجاع</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {sourceInvoiceSummary.rows.map((r, i) => (
                          <tr key={`${r.productId}_${r.variantId}_${i}`} className={r.remainingQty <= 0 ? 'opacity-55' : ''}>
                            <td className="py-1.5 px-3 font-semibold">
                              {r.productName} <span className="text-slate-500">({r.variantName})</span>
                            </td>
                            <td className="py-1.5 px-3 tabular-nums">{r.soldQty}</td>
                            <td className="py-1.5 px-3 tabular-nums text-amber-700 dark:text-amber-400">{r.returnedQty}</td>
                            <td className="py-1.5 px-3 tabular-nums font-bold">
                              {r.remainingQty > 0 ? (
                                <span className="text-emerald-700 dark:text-emerald-400">{r.remainingQty}</span>
                              ) : (
                                <span className="text-rose-600 dark:text-rose-400">0 (مرتجع بالكامل)</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            {/* Selected Customer Account Summary Strip */}
            {selectedCustomer && selectedCustomerStats && (
              <div className="rounded-xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                  <span className="inline-flex items-center gap-1.5 font-bold text-teal-900 dark:text-teal-200">
                    <UserCheck className="w-4 h-4" />
                    {selectedCustomer.name}
                  </span>
                  <span className="text-slate-600 dark:text-slate-300">
                    مبيعات: <strong className="tabular-nums">{formatMoney(selectedCustomerStats.salesTotal)}</strong>
                  </span>
                  <span className="text-slate-600 dark:text-slate-300">
                    مرتجعات: <strong className="tabular-nums text-rose-600">{formatMoney(selectedCustomerStats.returnsTotal)}</strong>
                  </span>
                  <span className="text-slate-600 dark:text-slate-300">
                    نقاط الولاء: <strong className="tabular-nums text-amber-600">{selectedCustomer.loyaltyPoints}</strong>
                  </span>
                  <span className="text-slate-700 dark:text-slate-200">
                    رصيد الحساب الحالي:{' '}
                    <strong
                      className={`tabular-nums ${
                        selectedCustomerStats.balance > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {formatMoney(selectedCustomerStats.balance)}
                    </strong>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => navigateTo('accounting', 'analytical_customers')}
                  className="text-teal-800 dark:text-teal-300 font-bold hover:underline"
                >
                  فتح كشف حساب العميل ←
                </button>
              </div>
            )}

            {/* Bilingual Notes */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  سبب المرتجع / ملاحظات الفاتورة (عربي)
                </label>
                <input
                  type="text"
                  value={returnNotes}
                  onChange={(e) => setReturnNotes(e.target.value)}
                  placeholder="مثال: استبدال مقاس، صنف تالف، طلب العميل..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  ملاحظات الفاتورة بالإنجليزية (اختياري)
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={returnNotesEn}
                  onChange={(e) => setReturnNotesEn(e.target.value)}
                  placeholder="Sales return notes (optional)..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
            </div>
          </div>

          {/* Add Items + Table (Single-Field Search/Barcode Input — No List Underneath) */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <div className="xl:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-bold text-sm text-slate-800 dark:text-slate-100">
                  الأصناف المرتجعة ({draftItems.length})
                </h3>
                <div className="flex-1 min-w-[260px]">
                  <ProductScanInput
                    options={scanOptions}
                    onSelect={(opt) => {
                      const found = catalogItems.find(
                        (it) => it.productId === opt.productId && it.variantId === opt.variantId
                      );
                      if (found) addItemToDraft(found);
                    }}
                    onNotFound={(q) => handleBarcodeScan(q)}
                    onOpenCamera={() => setCameraOpen(true)}
                  />
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                <table className="w-full text-xs text-right">
                  <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-2.5 px-3">الصنف</th>
                      <th className="py-2.5 px-3">الكمية المرتجعة</th>
                      <th className="py-2.5 px-3">سعر الوحدة</th>
                      <th className="py-2.5 px-3">الإجمالي</th>
                      <th className="py-2.5 px-3 text-center">حذف</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {draftItems.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-10 text-center text-slate-400">
                          أضف الأصناف المرتجعة من البحث/الباركود أو استدعها من فاتورة بيع سابقة.
                        </td>
                      </tr>
                    ) : (
                      draftItems.map((it, idx) => (
                        <tr key={`${it.productId}_${it.variantId}_${idx}`}>
                          <td className="py-2.5 px-3">
                            <div className="font-bold">{it.productName}</div>
                            <div className="text-[11px] text-slate-500">
                              {it.variantName} {it.maxQty ? `· المتبقي للاسترجاع: ${it.maxQty}` : ''}
                            </div>
                          </td>
                          <td className="py-2.5 px-3">
                            <input
                              type="number"
                              min={0.001}
                              max={it.maxQty}
                              step="any"
                              value={it.qty}
                              onChange={(e) => {
                                const raw = Math.max(0, parseFloat(e.target.value) || 0);
                                const val = it.maxQty ? Math.min(it.maxQty, raw) : raw;
                                setDraftItems((prev) =>
                                  prev.map((x, i) => (i === idx ? { ...x, qty: val } : x))
                                );
                              }}
                              className="w-24 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums font-bold"
                            />
                          </td>
                          <td className="py-2.5 px-3">
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={it.unitPrice}
                              onChange={(e) => {
                                const val = Math.max(0, parseFloat(e.target.value) || 0);
                                setDraftItems((prev) =>
                                  prev.map((x, i) => (i === idx ? { ...x, unitPrice: val } : x))
                                );
                              }}
                              className="w-28 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums"
                            />
                          </td>
                          <td className="py-2.5 px-3 tabular-nums font-bold text-rose-700 dark:text-rose-400">
                            {formatMoney(it.qty * it.unitPrice)}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <button
                              type="button"
                              onClick={() => setDraftItems((prev) => prev.filter((_, i) => i !== idx))}
                              className="text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 p-1.5 rounded-lg"
                              aria-label="حذف"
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

            {/* Summary & Actions Card */}
            <div className="xl:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3 h-fit">
              <div className="font-bold text-sm border-b border-slate-200 dark:border-slate-800 pb-2">
                ملخص المرتجع والاعتماد
              </div>

              <div className="space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">المجموع الفرعي</span>
                  <strong className="tabular-nums">{formatMoney(subtotal)}</strong>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">
                    الخصم
                    {!canDiscount && (
                      <span className="block text-[10px] text-amber-600 font-semibold">غير مصرح لحسابك</span>
                    )}
                  </span>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    disabled={!canDiscount}
                    value={canDiscount ? discountInput : '0'}
                    onChange={(e) => {
                      if (!canDiscount) return;
                      setDiscountInput(e.target.value);
                    }}
                    className="w-28 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-left tabular-nums disabled:opacity-50 disabled:cursor-not-allowed"
                  />
                </div>
                {taxRate > 0 && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">الضريبة ({taxRate}%)</span>
                    <strong className="tabular-nums">{formatMoney(tax)}</strong>
                  </div>
                )}
                <div className="flex justify-between items-baseline pt-2 border-t border-slate-200 dark:border-slate-800">
                  <span className="font-bold text-sm">صافي المرتجع</span>
                  <strong className="text-xl font-black tabular-nums text-rose-700 dark:text-rose-400">
                    {formatMoney(netTotal)}
                  </strong>
                </div>
              </div>

              <div className="pt-2 space-y-2 text-xs">
                <button
                  type="button"
                  disabled={saving || isLockedDate || !openShift || draftItems.length === 0}
                  onClick={() => void handleSubmit(false)}
                  className="w-full py-2.5 rounded-xl bg-rose-700 hover:bg-rose-800 disabled:opacity-50 text-white font-bold inline-flex items-center justify-center gap-1.5"
                >
                  <Check className="w-4 h-4" />
                  <span>اعتماد المرتجع</span>
                </button>
                <button
                  type="button"
                  disabled={saving || isLockedDate || !openShift || draftItems.length === 0}
                  onClick={() => void handleSubmit(true)}
                  className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-teal-700 disabled:opacity-50 text-white font-bold inline-flex items-center justify-center gap-1.5"
                >
                  <Printer className="w-4 h-4" />
                  <span>اعتماد وطباعة</span>
                </button>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    disabled={draftItems.length === 0}
                    onClick={() =>
                      exportSingleSalesInvoiceCsv({
                        invoice: buildDraftPreviewDoc(),
                        branchName: branches.find((b) => b.id === returnBranchId)?.name,
                        warehouseName: warehouses.find((w) => w.id === returnWarehouseId)?.name,
                        customerAccountNo: selectedCustomer?.accountNumber,
                        customerPhone: selectedCustomer?.phone,
                      })
                    }
                    className="py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold inline-flex items-center justify-center gap-1 disabled:opacity-40"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>CSV</span>
                  </button>
                  <button
                    type="button"
                    disabled={draftItems.length === 0}
                    onClick={() =>
                      shareOrCopyText({
                        title: `مرتجع مبيعات ${returnNumber}`,
                        text: buildInvoiceShareText({
                          companyName: currentTenant.name,
                          invoice: buildDraftPreviewDoc(),
                          formatMoney,
                        }),
                        notify: notifyToast,
                      })
                    }
                    className="py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold inline-flex items-center justify-center gap-1 disabled:opacity-40"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>مشاركة</span>
                  </button>
                  <button
                    type="button"
                    onClick={resetForm}
                    className="py-2 rounded-xl border border-slate-300 dark:border-slate-700 font-semibold text-slate-600 dark:text-slate-300"
                  >
                    تفريغ
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =======================================================
          TAB 2: SALES RETURNS HISTORY
         ======================================================= */}
      {viewTab === 'history' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
              <div className="text-slate-500">عدد المرتجعات المعتمدة</div>
              <div className="text-xl font-bold tabular-nums mt-1">{historySummary.count}</div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
              <div className="text-slate-500">إجمالي المرتجعات</div>
              <div className="text-xl font-bold tabular-nums text-rose-700 dark:text-rose-400 mt-1">
                {formatMoney(historySummary.total)}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
              <div className="text-slate-500">مسترد نقدي / بنكي</div>
              <div className="text-xl font-bold tabular-nums text-teal-700 dark:text-teal-400 mt-1">
                {formatMoney(historySummary.cashBank)}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
              <div className="text-slate-500">مرتجع آجل (مخصوم من الذمم)</div>
              <div className="text-xl font-bold tabular-nums text-amber-700 dark:text-amber-400 mt-1">
                {formatMoney(historySummary.credit)}
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 no-print">
              <div className="flex flex-wrap items-center gap-2 flex-1 text-xs">
                <div className="relative min-w-[200px] flex-1 max-w-xs">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={histSearch}
                    onChange={(e) => setHistSearch(e.target.value)}
                    placeholder="بحث برقم المرتجع، العميل، أو الفاتورة الأصلية..."
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pr-8 pl-3 py-1.5"
                  />
                </div>
                <input
                  type="date"
                  value={histDateFrom}
                  onChange={(e) => setHistDateFrom(e.target.value)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1.5 tabular-nums"
                />
                <input
                  type="date"
                  value={histDateTo}
                  onChange={(e) => setHistDateTo(e.target.value)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1.5 tabular-nums"
                />
                {isSuperAdmin && (
                  <select
                    value={histBranchFilter}
                    onChange={(e) => setHistBranchFilter(e.target.value)}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                  >
                    <option value="all">جميع الفروع</option>
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={exportHistoryCsv}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold inline-flex items-center gap-1"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>تصدير CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => printDocument('سجل مرتجعات المبيعات')}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-teal-700 text-white font-semibold inline-flex items-center gap-1"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>طباعة السجل</span>
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">رقم المرتجع</th>
                    <th className="py-2.5 px-3">التاريخ</th>
                    <th className="py-2.5 px-3">العميل</th>
                    <th className="py-2.5 px-3">الفرع / المخزن</th>
                    <th className="py-2.5 px-3">التسوية</th>
                    <th className="py-2.5 px-3">الصافي</th>
                    <th className="py-2.5 px-3 text-left no-print">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredReturns.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400">
                        لا توجد فواتير مرتجع مبيعات مطابقة.
                      </td>
                    </tr>
                  ) : (
                    filteredReturns.map((r) => {
                      const dStr = r.invoiceDate || r.createdAt.slice(0, 10);
                      const cust = customers.find((c) => c.id === r.customerId);
                      const shareText = buildInvoiceShareText({
                        companyName: currentTenant.name,
                        invoice: r,
                        formatMoney,
                      });
                      return (
                        <tr key={r.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => setPreviewInvoice(r)}
                              className="font-mono-tabular font-bold text-rose-700 dark:text-rose-400 hover:underline"
                            >
                              {r.invoiceNumber}
                            </button>
                            {r.parentInvoiceNumber && (
                              <div className="text-[10px] text-slate-400 font-mono-tabular">
                                أصل: {r.parentInvoiceNumber}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap tabular-nums">
                            <div className="font-medium">{dStr}</div>
                            <div className="text-[10px] text-slate-400">{formatTimeEn(r.createdAt)}</div>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold">{r.customerName || 'عميل نقدي'}</div>
                            {r.invoiceNotes && (
                              <div className="text-[11px] text-slate-500 truncate max-w-[180px]">{r.invoiceNotes}</div>
                            )}
                          </td>
                          <td className="py-2.5 px-3">
                            <div>{branches.find((b) => b.id === r.branchId)?.name}</div>
                            <div className="text-[11px] text-slate-400">{r.warehouseName || ''}</div>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            {r.payments.map((p) => p.methodName).join(' + ') || '—'}
                          </td>
                          <td className="py-2.5 px-3 tabular-nums font-bold text-rose-700 dark:text-rose-400">
                            {formatMoney(r.netTotal)}
                            {r.status === 'voided' && (
                              <span className="block text-[10px] text-slate-400">ملغاة</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-left no-print whitespace-nowrap">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setPreviewInvoice(r)}
                                className="text-teal-700 dark:text-teal-400 font-semibold hover:underline inline-flex items-center gap-1"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>معاينة</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  exportSingleSalesInvoiceCsv({
                                    invoice: r,
                                    branchName: branches.find((b) => b.id === r.branchId)?.name,
                                    warehouseName: r.warehouseName,
                                    customerAccountNo: cust?.accountNumber,
                                    customerPhone: cust?.phone,
                                  })
                                }
                                className="text-slate-600 dark:text-slate-300 font-semibold hover:underline inline-flex items-center gap-1"
                              >
                                <Download className="w-3.5 h-3.5" />
                                <span>CSV</span>
                              </button>
                              <a
                                href={buildWhatsAppShareUrl(cust?.phone, shareText)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-emerald-700 dark:text-emerald-400 font-semibold hover:underline inline-flex items-center gap-1"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                                <span>واتساب</span>
                              </a>
                              {canDeleteInv && r.status !== 'voided' && (
                                confirmVoidId === r.id ? (
                                  <span className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (lockedUntilDate && isDateInLockedPeriod(dStr, lockedUntilDate)) {
                                          notifyToast('error', `لا يمكن إلغاء مستند ضمن فترة محاسبية مقفلة حتى ${lockedUntilDate}.`);
                                          setConfirmVoidId(null);
                                          return;
                                        }
                                        deleteOrVoidInvoice(r.id);
                                        setConfirmVoidId(null);
                                      }}
                                      className="px-2 py-0.5 rounded bg-rose-600 text-white text-[11px]"
                                    >
                                      تأكيد
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmVoidId(null)}
                                      className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-[11px]"
                                    >
                                      إلغاء
                                    </button>
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmVoidId(r.id)}
                                    className="text-rose-600 font-semibold hover:underline inline-flex items-center gap-1"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    <span>إلغاء</span>
                                  </button>
                                )
                              )}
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

      {cameraOpen && (
        <CameraBarcodeModal
          onClose={() => setCameraOpen(false)}
          onScan={(code) => handleBarcodeScan(code)}
        />
      )}

      <StatementDocPreviewModal
        target={previewInvoice ? { kind: 'invoice', doc: previewInvoice } : null}
        onClose={() => setPreviewInvoice(null)}
      />
    </div>
  );
};
