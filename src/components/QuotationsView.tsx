import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  CalendarClock,
  Copy,
  FileText,
  Plus,
  Printer,
  ShoppingCart,
  Trash2,
  X,
  MessageCircle,
} from 'lucide-react';
import { usePos } from '../context/PosContext';
import { Quotation, QuotationItem, QuotationStatus } from '../types/pos';
import { getEffectiveTaxRate } from '../utils/accountingCore';
import { getNextSequentialDocNumber } from '../utils/businessAnalytics';
import { buildConfiguredOrSequentialInvoiceNumber } from '../utils/safeMath';
import { sanitizeWhatsAppDigits } from '../utils/storeHelpers';
import {
  getVariantWarehouseStock,
  resolveDefaultWarehouseForBranch,
} from '../utils/warehouseHelpers';
import {
  buildScopedStorageKey,
  readStorageJson,
  writeStorageJson,
} from '../utils/storage';
import { CameraBarcodeModal } from './CameraBarcodeModal';
import { CompanyDocumentHeader } from './CompanyDocumentHeader';
import { printDocument } from '../utils/print';
import { ProductScanInput, ProductScanOption } from './ui/ProductScanInput';
import { SearchableOption, SearchablePicker } from './ui/SearchablePicker';
import { PdfShareMenu } from './ui/PdfShareMenu';

const getTodayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const STATUS_META: Record<QuotationStatus, { label: string; cls: string }> = {
  draft: { label: 'مسودة', cls: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300' },
  sent: { label: 'مرسل', cls: 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300' },
  accepted: { label: 'مقبول', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300' },
  expired: { label: 'منتهي', cls: 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300' },
  converted: { label: 'تحوّل لفاتورة', cls: 'bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300' },
};

export const QuotationsView: React.FC = () => {
  const {
    currentTenant,
    currentBranch,
    currentUser,
    warehouses,
    salesReps,
    products,
    customers,
    paymentMethods,
    shifts,
    invoices,
    completeInvoice,
    formatMoney,
    notifyToast,
    can,
    isSalesRep,
    linkedSalesRepId,
    navigateTo,
    getAuthHeaders,
    isOnline,
  } = usePos();

  const canViewQuotes = can('quotations.view') || can('quotations.manage') || can('invoice.view');
  const canManageQuotes = can('quotations.manage') || (!isSalesRep && can('pos.sell'));
  const canDiscount = can('pos.discount');

  const storageKey = useMemo(
    () => buildScopedStorageKey('quotations_v1', currentTenant.id),
    [currentTenant.id]
  );
  const [quotes, setQuotes] = useState<Quotation[]>(() =>
    readStorageJson<Quotation[]>(storageKey, [])
  );
  const [creating, setCreating] = useState(false);
  const [previewQuote, setPreviewQuote] = useState<Quotation | null>(null);
  const quotePrintRef = useRef<HTMLDivElement>(null);
  const [cameraOpen, setCameraOpen] = useState(false);

  const branchWhs = useMemo(
    () => warehouses.filter((w) => w.branchId === currentBranch.id && w.active),
    [currentBranch.id, warehouses]
  );
  const defaultWh = useMemo(
    () => resolveDefaultWarehouseForBranch(warehouses, currentBranch.id, 'pos') || branchWhs[0],
    [branchWhs, currentBranch.id, warehouses]
  );

  const [quoteNumberInput, setQuoteNumberInput] = useState('');
  const [quoteDate, setQuoteDate] = useState(() => getTodayIso());
  const [warehouseId, setWarehouseId] = useState(() => defaultWh?.id || '');
  const [customerId, setCustomerId] = useState('');
  const [salesRepId, setSalesRepId] = useState(() => linkedSalesRepId || '');
  const [customName, setCustomName] = useState('');
  const [customPhone, setCustomPhone] = useState('');
  const [validUntil, setValidUntil] = useState(() => {
    const d = new Date(Date.now() + 7 * 86_400_000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  const [discountInput, setDiscountInput] = useState('0');
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<Array<{ key: string; productId: string; variantId: string; qty: number; unitPrice: number }>>([]);

  const decimals = currentTenant.settings.decimals ?? 3;
  const taxRate = getEffectiveTaxRate(currentTenant.settings);

  useEffect(() => {
    if (!branchWhs.some((w) => w.id === warehouseId)) {
      setWarehouseId(defaultWh?.id || '');
    }
  }, [branchWhs, defaultWh?.id, warehouseId]);

  useEffect(() => {
    if (!isOnline) return;
    let cancelled = false;
    fetch('/api/v1/quotations', { headers: getAuthHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (cancelled || !json?.success || !Array.isArray(json.data)) return;
        const serverQuotes = json.data as Quotation[];
        if (serverQuotes.length > 0) {
          setQuotes(serverQuotes);
          writeStorageJson(storageKey, serverQuotes);
        } else {
          const localQuotes = readStorageJson<Quotation[]>(storageKey, []);
          if (Array.isArray(localQuotes) && localQuotes.length > 0) {
            fetch('/api/v1/quotations', {
              method: 'PUT',
              headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
              body: JSON.stringify({ quotations: localQuotes }),
            }).catch(() => {});
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [getAuthHeaders, isOnline, storageKey]);

  const saveQuotes = (next: Quotation[]) => {
    setQuotes(next);
    writeStorageJson(storageKey, next);
    if (isOnline) {
      fetch('/api/v1/quotations', {
        method: 'PUT',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ quotations: next }),
      }).catch(() => {});
    }
  };

  const effectiveWarehouseId = warehouseId || defaultWh?.id || '';

  const branchVariantCatalog = useMemo(() => {
    const out: Array<{
      productId: string;
      variantId: string;
      productName: string;
      variantName: string;
      barcode: string;
      sku: string;
      pluCode: string;
      unitPrice: number;
      stock: number;
    }> = [];
    for (const p of products) {
      if (!p.active || (p.branchIds?.length && !p.branchIds.includes(currentBranch.id))) continue;
      for (const v of p.variants) {
        out.push({
          productId: p.id,
          variantId: v.id,
          productName: p.name,
          variantName: v.name,
          barcode: v.barcode || '',
          sku: v.sku || '',
          pluCode: v.pluCode || '',
          unitPrice: Number(v.price || 0),
          stock: getVariantWarehouseStock(v, effectiveWarehouseId, currentBranch.id, warehouses),
        });
      }
    }
    return out;
  }, [currentBranch.id, effectiveWarehouseId, products, warehouses]);

  const scanOptions = useMemo<ProductScanOption[]>(
    () =>
      branchVariantCatalog.map((it) => ({
        productId: it.productId,
        variantId: it.variantId,
        productName: it.productName,
        variantName: it.variantName,
        barcode: it.barcode,
        sku: it.sku,
        pluCode: it.pluCode,
        priceLabel: formatMoney(it.unitPrice),
        stockLabel: `متاح: ${it.stock}`,
      })),
    [branchVariantCatalog, formatMoney]
  );

  const customerPickerOptions = useMemo<SearchableOption[]>(
    () =>
      customers.map((c) => ({
        value: c.id,
        label: `${c.name}${c.accountNumber ? ` (#${c.accountNumber})` : ''}`,
        sublabel: c.phone || undefined,
        keywords: `${c.name} ${c.phone || ''} ${c.accountNumber || ''}`,
      })),
    [customers]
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

  const addOrIncrementVariant = (productId: string, variantId: string, unitPrice: number) => {
    setItems((prev) => {
      const idx = prev.findIndex((r) => r.productId === productId && r.variantId === variantId);
      if (idx >= 0) {
        return prev.map((r, i) => (i === idx ? { ...r, qty: Number((r.qty + 1).toFixed(3)) } : r));
      }
      return [
        ...prev,
        {
          key: `qi_${Date.now()}_${prev.length}`,
          productId,
          variantId,
          qty: 1,
          unitPrice,
        },
      ];
    });
  };

  const handleCameraScan = (code: string): boolean => {
    const clean = code.trim().toLowerCase();
    const matched = branchVariantCatalog.find(
      (it) =>
        it.barcode.toLowerCase() === clean ||
        it.sku.toLowerCase() === clean ||
        it.pluCode.toLowerCase() === clean
    );
    if (!matched) {
      notifyToast('warning', `لم يتم العثور على صنف بالباركود "${code}" في هذا الفرع.`);
      return false;
    }
    addOrIncrementVariant(matched.productId, matched.variantId, matched.unitPrice);
    notifyToast('success', `تمت إضافة: ${matched.productName}`);
    return true;
  };

  const subtotal = useMemo(
    () => Number(items.reduce((s, i) => s + i.qty * i.unitPrice, 0).toFixed(decimals)),
    [decimals, items]
  );
  const discount = canDiscount ? Math.min(subtotal, Math.max(0, Number(discountInput) || 0)) : 0;
  const taxableBase = Math.max(0, subtotal - discount);
  const tax = taxRate > 0 ? Number(((taxableBase * taxRate) / 100).toFixed(decimals)) : 0;
  const netTotal = Number((taxableBase + tax).toFixed(decimals));

  const handleSaveQuote = (e: React.FormEvent) => {
    e.preventDefault();
    if (items.length === 0) {
      notifyToast('error', 'أضف صنفاً واحداً على الأقل في عرض السعر.');
      return;
    }
    const cust = customers.find((c) => c.id === customerId);
    const resolvedName = cust?.name || customName.trim() || 'عميل محتمل';
    const resolvedPhone = cust?.phone || customPhone.trim() || undefined;
    const resolvedWh = warehouses.find((w) => w.id === effectiveWarehouseId);
    const resolvedRep = salesReps.find((r) => r.id === (salesRepId || cust?.salesRepId || ''));
    const qItems: QuotationItem[] = items.map((row) => {
      const p = products.find((x) => x.id === row.productId);
      const v = p?.variants.find((x) => x.id === row.variantId);
      return {
        productId: row.productId,
        variantId: row.variantId,
        productName: p?.name || 'صنف',
        variantName: v?.name || '',
        sku: v?.sku,
        qty: Math.max(0.01, Number(row.qty) || 1),
        unitPrice: Number(row.unitPrice) || 0,
        discount: 0,
        lineTotal: Number((Math.max(0.01, Number(row.qty) || 1) * (Number(row.unitPrice) || 0)).toFixed(decimals)),
      };
    });
    const quoteNumber =
      quoteNumberInput.trim() ||
      getNextSequentialDocNumber(
        'QTN',
        quotes.map((q) => q.quoteNumber)
      );
    const nowIso = new Date().toISOString();
    const record: Quotation = {
      id: `qtn_${Date.now().toString(36)}`,
      tenantId: currentTenant.id,
      branchId: currentBranch.id,
      warehouseId: resolvedWh?.id,
      warehouseName: resolvedWh?.name,
      quoteNumber,
      quoteDate: quoteDate || getTodayIso(),
      customerId: cust?.id || null,
      customerName: resolvedName,
      customerPhone: resolvedPhone,
      salesRepId: resolvedRep?.id || null,
      salesRepName: resolvedRep?.name || null,
      validUntil,
      status: 'sent',
      items: qItems,
      subtotal,
      discount,
      tax,
      netTotal,
      notes: notes.trim() || undefined,
      createdByUserName: currentUser.name,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    saveQuotes([record, ...quotes]);
    setCreating(false);
    setItems([]);
    setQuoteNumberInput('');
    setCustomName('');
    setCustomPhone('');
    setDiscountInput('0');
    setNotes('');
    setPreviewQuote(record);
    notifyToast('success', `تم إصدار عرض السعر ${quoteNumber}.`);
  };

  const handleConvertToInvoice = async (quote: Quotation) => {
    if (quote.status === 'converted') return;
    const openShift = shifts.find((s) => s.branchId === currentBranch.id && s.status === 'open');
    if (!openShift) {
      notifyToast('warning', 'يرجى فتح وردية كاشير في الفرع الحالي قبل تحويل عرض السعر إلى فاتورة.');
      return;
    }
    const defaultPm = paymentMethods.find((p) => p.active) || paymentMethods[0];
    const { invoiceNumber, isConfiguredRule } = buildConfiguredOrSequentialInvoiceNumber({
      tenantSettings: currentTenant.settings,
      type: 'sale',
      invoiceCategory: 'cash',
      branchPrefix: currentBranch.code || 'MAIN',
      existingBranchNums: invoices.filter((i) => i.branchId === currentBranch.id).map((i) => i.invoiceNumber),
      existingAllNums: invoices.map((i) => i.invoiceNumber),
    });
    const created = await completeInvoice({
      branchId: currentBranch.id,
      warehouseId: quote.warehouseId || defaultWh?.id,
      warehouseName: quote.warehouseName || defaultWh?.name,
      shiftId: openShift.id,
      userId: currentUser.id,
      userName: currentUser.name,
      customerId: quote.customerId,
      customerName: quote.customerName,
      salesRepId: quote.salesRepId || null,
      salesRepName: quote.salesRepName || null,
      invoiceNumber,
      autoAssignNumber: isConfiguredRule,
      type: 'sale',
      status: 'completed',
      subtotal: quote.subtotal,
      discount: quote.discount,
      tax: quote.tax,
      netTotal: quote.netTotal,
      invoiceNotes: `محوّل من عرض السعر ${quote.quoteNumber}`,
      items: quote.items.map((it) => {
        const p = products.find((x) => x.id === it.productId);
        const v = p?.variants.find((x) => x.id === it.variantId);
        return {
          productId: it.productId,
          variantId: it.variantId,
          productName: it.productName,
          variantName: it.variantName,
          unitName: v?.unitId || 'حبة',
          barcode: v?.barcode || '',
          qty: it.qty,
          unitPrice: it.unitPrice,
          cost: Number(v?.cost || 0),
          lineTotal: it.lineTotal,
        };
      }),
      payments: defaultPm
        ? [{ paymentMethodId: defaultPm.id, methodName: defaultPm.name, amount: quote.netTotal }]
        : [],
    });
    if (created) {
      saveQuotes(
        quotes.map((q) =>
          q.id === quote.id
            ? {
                ...q,
                status: 'converted',
                convertedInvoiceId: created.id,
                convertedInvoiceNumber: created.invoiceNumber,
                updatedAt: new Date().toISOString(),
              }
            : q
        )
      );
      notifyToast('success', `تم تحويل عرض السعر إلى فاتورة بيع ${created.invoiceNumber}.`);
    }
  };

  const handleSendToPos = (quote: Quotation, openInstallment = false) => {
    if (quote.status === 'converted') return;
    const draftKey = buildScopedStorageKey('pos_pending_quote_draft', currentTenant.id, currentBranch.id);
    writeStorageJson(draftKey, {
      quoteId: quote.id,
      quoteNumber: quote.quoteNumber,
      customerId: quote.customerId || '',
      discount: Number(quote.discount || 0),
      notes: quote.notes || '',
      openInstallment,
      items: quote.items.map((it) => ({
        productId: it.productId,
        variantId: it.variantId,
        qty: Number(it.qty || 1),
      })),
    });
    notifyToast(
      'info',
      openInstallment
        ? `تم إرسال عرض السعر ${quote.quoteNumber} لشاشة البيع مع فتح خطة التقسيط.`
        : `تم إرسال عرض السعر ${quote.quoteNumber} إلى سلة البيع (POS).`
    );
    navigateTo('pos');
  };

  const buildWhatsAppQuoteUrl = (q: Quotation) => {
    const digits = sanitizeWhatsAppDigits(q.customerPhone || '');
    if (!digits) return '';
    const msg = `عرض سعر رقم ${q.quoteNumber} من ${currentTenant.name}\nالإجمالي الصافي: ${formatMoney(q.netTotal)}\nصالح حتى: ${q.validUntil}\nعدد الأصناف: ${q.items.length}`;
    return `https://wa.me/${digits}?text=${encodeURIComponent(msg)}`;
  };

  if (!canViewQuotes) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs text-slate-500">
        ليس لديك صلاحية عرض عروض الأسعار والفواتير المبدئية.
      </div>
    );
  }

  const visibleQuotes = isSalesRep
    ? quotes.filter((q) => {
        if (q.createdByUserName === currentUser.name) return true;
        if (linkedSalesRepId && q.customerId) {
          const cust = customers.find((c) => c.id === q.customerId);
          return cust?.salesRepId === linkedSalesRepId;
        }
        return false;
      })
    : quotes;

  return (
    <div className="space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <FileText className="w-6 h-6 text-teal-700 dark:text-teal-400" />
            <span>عروض الأسعار والفواتير المبدئية</span>
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            أنشئ عروض أسعار رسمية قابلة للطباعة والمشاركة عبر واتساب والتحويل الفوري إلى فاتورة بيع.
          </p>
        </div>
        {canManageQuotes && (
          <button
            type="button"
            onClick={() => {
              const nextOpen = !creating;
              setCreating(nextOpen);
              if (nextOpen && !quoteNumberInput) {
                setQuoteNumberInput(
                  getNextSequentialDocNumber('QTN', quotes.map((q) => q.quoteNumber))
                );
              }
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold"
          >
            <Plus className="w-4 h-4" />
            <span>{creating ? 'إغلاق النموذج' : 'عرض سعر جديد'}</span>
          </button>
        )}
      </div>

      {/* Create Form */}
      {creating && (
        <form
          onSubmit={handleSaveQuote}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4 no-print"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
            <div className="lg:col-span-2">
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">رقم العرض *</label>
              <input
                type="text"
                value={quoteNumberInput}
                onChange={(e) => setQuoteNumberInput(e.target.value)}
                placeholder="تلقائي"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular font-semibold"
              />
            </div>
            <div className="lg:col-span-2">
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">تاريخ العرض *</label>
              <input
                type="date"
                value={quoteDate}
                onChange={(e) => setQuoteDate(e.target.value)}
                required
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
              />
            </div>
            <div className="lg:col-span-2">
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">صالح حتى *</label>
              <input
                type="date"
                value={validUntil}
                onChange={(e) => setValidUntil(e.target.value)}
                required
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
              />
            </div>
            <div className="lg:col-span-3">
              <label className="block mb-1 font-semibold text-slate-600 dark:text-slate-400">الفرع والمخزن</label>
              <select
                value={effectiveWarehouseId}
                onChange={(e) => setWarehouseId(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              >
                {branchWhs.map((w) => (
                  <option key={w.id} value={w.id}>
                    {currentBranch.name} — {w.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="lg:col-span-3">
              <SearchablePicker
                label="المندوب المسؤول (اختياري)"
                options={salesRepPickerOptions}
                value={salesRepId}
                onChange={setSalesRepId}
                placeholder="بدون مندوب محدد"
                searchPlaceholder="ابحث باسم المندوب..."
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="sm:col-span-5">
              <SearchablePicker
                label="عميل مسجّل (اختياري)"
                options={customerPickerOptions}
                value={customerId}
                onChange={(id) => {
                  setCustomerId(id);
                  const found = customers.find((c) => c.id === id);
                  if (found?.salesRepId) setSalesRepId(found.salesRepId);
                }}
                placeholder="عميل غير مسجّل (أدخل الاسم أدناه)..."
                searchPlaceholder="الاسم / الهاتف / رقم الحساب..."
              />
            </div>
            <div className="sm:col-span-4">
              <label className="block mb-1 text-[11px] font-bold text-slate-600 dark:text-slate-300">اسم العميل (للعميل المحتمل)</label>
              <input
                type="text"
                value={customName}
                disabled={Boolean(customerId)}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder="مثال: شركة الأفق للتجارة"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 disabled:opacity-50"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="block mb-1 text-[11px] font-bold text-slate-600 dark:text-slate-300">هاتف العميل (لواتساب)</label>
              <input
                type="tel"
                value={customPhone}
                disabled={Boolean(customerId)}
                onChange={(e) => setCustomPhone(e.target.value)}
                placeholder="+965..."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono-tabular disabled:opacity-50"
              />
            </div>
          </div>

          {/* Single-Field Product Search / Barcode Add + Table (No List Underneath) */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70 dark:bg-slate-950/40">
              <div className="flex items-center gap-2">
                <span className="font-bold text-sm">أصناف العرض ({items.length})</span>
                {items.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setItems([])}
                    className="text-xs text-rose-600 hover:underline"
                  >
                    تفريغ
                  </button>
                )}
              </div>
              <div className="flex-1 min-w-[260px] max-w-xl">
                <ProductScanInput
                  options={scanOptions}
                  onSelect={(opt) => {
                    const found = branchVariantCatalog.find(
                      (x) => x.productId === opt.productId && x.variantId === opt.variantId
                    );
                    if (found) addOrIncrementVariant(found.productId, found.variantId, found.unitPrice);
                  }}
                  onNotFound={(q) =>
                    notifyToast('warning', `لم يتم العثور على صنف مطابق لـ "${q}".`)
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
                    <th className="py-2.5 px-3 text-center">المتاح بالمخزن</th>
                    <th className="py-2.5 px-3 w-28">الكمية</th>
                    <th className="py-2.5 px-3 w-32">سعر الوحدة</th>
                    <th className="py-2.5 px-3">الإجمالي</th>
                    <th className="py-2.5 px-3 text-left">حذف</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {items.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-400">
                        امسح الباركود أو ابحث من الحقل أعلاه لإضافة الأصناف لعرض السعر.
                      </td>
                    </tr>
                  ) : (
                    items.map((row) => {
                      const cat = branchVariantCatalog.find(
                        (x) => x.productId === row.productId && x.variantId === row.variantId
                      );
                      const lineTotal = Number((row.qty * row.unitPrice).toFixed(decimals));
                      return (
                        <tr key={row.key}>
                          <td className="py-2.5 px-3">
                            <div className="font-bold text-slate-900 dark:text-slate-100">
                              {cat?.productName || 'صنف'}
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono-tabular">
                              {cat?.variantName}
                              {cat?.barcode ? ` · ${cat.barcode}` : ''}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-center tabular-nums font-semibold text-slate-600 dark:text-slate-300">
                            {cat ? cat.stock : '—'}
                          </td>
                          <td className="py-2.5 px-3">
                            <input
                              type="number"
                              min="0.01"
                              step="any"
                              value={row.qty}
                              onChange={(e) =>
                                setItems((prev) =>
                                  prev.map((r) =>
                                    r.key === row.key
                                      ? { ...r, qty: Math.max(0.01, Number(e.target.value) || 1) }
                                      : r
                                  )
                                )
                              }
                              className="w-24 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums font-bold"
                            />
                          </td>
                          <td className="py-2.5 px-3">
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={row.unitPrice}
                              onChange={(e) =>
                                setItems((prev) =>
                                  prev.map((r) =>
                                    r.key === row.key
                                      ? { ...r, unitPrice: Math.max(0, Number(e.target.value) || 0) }
                                      : r
                                  )
                                )
                              }
                              className="w-28 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 tabular-nums"
                            />
                          </td>
                          <td className="py-2.5 px-3 tabular-nums font-bold text-teal-700 dark:text-teal-400">
                            {formatMoney(lineTotal)}
                          </td>
                          <td className="py-2.5 px-3 text-left">
                            <button
                              type="button"
                              onClick={() => setItems((prev) => prev.filter((r) => r.key !== row.key))}
                              className="text-slate-400 hover:text-rose-600 p-1"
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

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end pt-2 border-t border-slate-200 dark:border-slate-800">
            <div>
              <label className="block mb-1 text-slate-500">
                خصم ({currentTenant.settings.currency})
                {!canDiscount && (
                  <span className="mr-1 text-[10px] text-amber-600 font-semibold">(غير مصرح)</span>
                )}
              </label>
              <input
                type="number"
                min="0"
                step="any"
                disabled={!canDiscount}
                value={canDiscount ? discountInput : '0'}
                onChange={(e) => {
                  if (!canDiscount) return;
                  setDiscountInput(e.target.value);
                }}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums disabled:opacity-50 disabled:cursor-not-allowed"
              />
            </div>
            <div>
              <label className="block mb-1 text-slate-500">ملاحظات وشروط</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="التسليم خلال 3 أيام عمل..."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
            <div className="rounded-xl bg-teal-50 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800 p-3 flex items-center justify-between">
              <span className="font-bold text-teal-900 dark:text-teal-200">
                الإجمالي الصافي{tax > 0 ? ` (شامل الضريبة ${formatMoney(tax)})` : ''}
              </span>
              <span className="text-lg font-extrabold tabular-nums text-teal-700 dark:text-teal-300">
                {formatMoney(netTotal)}
              </span>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              className="px-6 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold"
            >
              حفظ وإصدار عرض السعر
            </button>
          </div>
        </form>
      )}

      {/* Quotations List */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden no-print">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500">
              <tr>
                <th className="py-2.5 px-3 text-right">رقم العرض</th>
                <th className="py-2.5 px-3 text-right">العميل</th>
                <th className="py-2.5 px-3 text-right">صالح حتى</th>
                <th className="py-2.5 px-3 text-center">الحالة</th>
                <th className="py-2.5 px-3 text-left tabular-nums">الصافي</th>
                <th className="py-2.5 px-3 text-left">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {visibleQuotes.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-400">
                    لا توجد عروض أسعار متاحة حالياً.
                  </td>
                </tr>
              ) : (
                visibleQuotes.map((q) => {
                  const waUrl = buildWhatsAppQuoteUrl(q);
                  return (
                    <tr key={q.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-2.5 px-3 font-mono font-bold whitespace-nowrap">
                        {q.quoteNumber}
                        {q.convertedInvoiceNumber && (
                          <div className="text-[10px] text-teal-700 dark:text-teal-400 font-normal">
                            → {q.convertedInvoiceNumber}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-semibold">{q.customerName}</td>
                      <td className="py-2.5 px-3 tabular-nums whitespace-nowrap">{q.validUntil}</td>
                      <td className="py-2.5 px-3 text-center">
                        <span className={`px-2 py-0.5 rounded font-bold ${STATUS_META[q.status].cls}`}>
                          {STATUS_META[q.status].label}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-left tabular-nums font-bold">{formatMoney(q.netTotal)}</td>
                      <td className="py-2.5 px-3 text-left whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setPreviewQuote(q)}
                            className="text-slate-600 dark:text-slate-300 hover:text-teal-700 font-semibold"
                          >
                            معاينة
                          </button>
                          {q.status !== 'converted' && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleSendToPos(q, false)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-teal-600 text-teal-700 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/40 font-semibold"
                                title="إرسال إلى شاشة البيع (POS)"
                              >
                                <ShoppingCart className="w-3 h-3" />
                                <span>للـ POS</span>
                              </button>
                              {currentTenant.settings.installmentsEnabled && (
                                <button
                                  type="button"
                                  onClick={() => handleSendToPos(q, true)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-indigo-500 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 font-semibold"
                                  title="بيع عرض السعر بالتقسيط في شاشة البيع"
                                >
                                  <CalendarClock className="w-3 h-3" />
                                  <span>تقسيط</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void handleConvertToInvoice(q)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold"
                              >
                                <ArrowLeftRight className="w-3 h-3" />
                                <span>تحويل لفاتورة</span>
                              </button>
                            </>
                          )}
                          {waUrl && (
                            <a
                              href={waUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-emerald-600 hover:text-emerald-700"
                              title="إرسال عبر واتساب"
                            >
                              <MessageCircle className="w-4 h-4" />
                            </a>
                          )}
                          {canManageQuotes && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  const dup: Quotation = {
                                    ...q,
                                    id: `qtn_${Date.now().toString(36)}`,
                                    quoteNumber: getNextSequentialDocNumber('QTN', quotes.map((x) => x.quoteNumber)),
                                    status: 'draft',
                                    convertedInvoiceId: undefined,
                                    convertedInvoiceNumber: undefined,
                                    createdAt: new Date().toISOString(),
                                    updatedAt: new Date().toISOString(),
                                  };
                                  saveQuotes([dup, ...quotes]);
                                  notifyToast('success', `تم نسخ العرض إلى ${dup.quoteNumber}.`);
                                }}
                                className="text-slate-400 hover:text-slate-700"
                                title="نسخ"
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => saveQuotes(quotes.filter((x) => x.id !== q.id))}
                                className="text-slate-400 hover:text-rose-600"
                                title="حذف"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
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

      {/* Printable Preview Modal */}
      {previewQuote && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPreviewQuote(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3"
        >
          <div className="bg-white dark:bg-slate-900 rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden border border-slate-200 dark:border-slate-800">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between no-print">
              <span className="font-bold text-sm">معاينة عرض السعر ({previewQuote.quoteNumber})</span>
              <button
                type="button"
                aria-label="إغلاق"
                onClick={() => setPreviewQuote(null)}
                className="p-1 text-slate-400 hover:bg-slate-100 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div ref={quotePrintRef} className="p-6 space-y-4 bg-white text-slate-900">
              <CompanyDocumentHeader tenant={currentTenant} subtitle={`عرض سعر رسمي رقم ${previewQuote.quoteNumber}`} />
              <div className="grid grid-cols-2 gap-2 text-xs border-y border-slate-200 py-2">
                <div><strong>العميل:</strong> {previewQuote.customerName}</div>
                <div className="text-left tabular-nums">
                  <strong>تاريخ الإصدار:</strong> {previewQuote.quoteDate || previewQuote.createdAt.slice(0, 10)}
                </div>
                {previewQuote.warehouseName && (
                  <div><strong>المخزن:</strong> {previewQuote.warehouseName}</div>
                )}
                {previewQuote.salesRepName && (
                  <div><strong>المندوب:</strong> {previewQuote.salesRepName}</div>
                )}
                <div className="tabular-nums"><strong>صالح حتى:</strong> {previewQuote.validUntil}</div>
              </div>
              <table className="w-full text-xs">
                <thead className="bg-slate-100">
                  <tr>
                    <th className="py-2 px-2 text-right">الصنف</th>
                    <th className="py-2 px-2 text-center">الكمية</th>
                    <th className="py-2 px-2 text-left">السعر</th>
                    <th className="py-2 px-2 text-left">الإجمالي</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {previewQuote.items.map((it, idx) => (
                    <tr key={`${it.variantId}_${idx}`}>
                      <td className="py-2 px-2">{it.productName} {it.variantName ? `— ${it.variantName}` : ''}</td>
                      <td className="py-2 px-2 text-center tabular-nums">{it.qty}</td>
                      <td className="py-2 px-2 text-left tabular-nums">{formatMoney(it.unitPrice)}</td>
                      <td className="py-2 px-2 text-left tabular-nums font-bold">{formatMoney(it.lineTotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="flex flex-col items-end space-y-1 text-xs">
                <div>المجموع الفرعي: <strong className="tabular-nums">{formatMoney(previewQuote.subtotal)}</strong></div>
                {previewQuote.discount > 0 && <div>الخصم: <strong className="tabular-nums text-emerald-700">-{formatMoney(previewQuote.discount)}</strong></div>}
                {previewQuote.tax > 0 && <div>الضريبة: <strong className="tabular-nums">{formatMoney(previewQuote.tax)}</strong></div>}
                <div className="text-base font-extrabold text-teal-800 pt-1">الصافي النهائي: {formatMoney(previewQuote.netTotal)}</div>
              </div>
              {previewQuote.notes && <div className="text-[11px] text-slate-600 border-t border-slate-200 pt-2">ملاحظات: {previewQuote.notes}</div>}
            </div>
            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap justify-end gap-2 no-print">
              <PdfShareMenu
                targetRef={quotePrintRef}
                filename={`quotation-${previewQuote.quoteNumber}`}
                title={`عرض سعر ${previewQuote.quoteNumber}`}
                shareText={[
                  `${currentTenant.name} — عرض سعر رقم ${previewQuote.quoteNumber}`,
                  `العميل: ${previewQuote.customerName}`,
                  `صالح حتى: ${previewQuote.validUntil}`,
                  `الصافي النهائي: ${formatMoney(previewQuote.netTotal)}`,
                ].join('\n')}
                phone={previewQuote.customerPhone}
                format="a4"
                notify={notifyToast}
              />
              <button
                type="button"
                onClick={() => printDocument()}
                className="px-4 py-2 rounded-lg bg-teal-700 text-white font-semibold inline-flex items-center gap-1.5"
              >
                <Printer className="w-4 h-4" />
                <span>طباعة</span>
              </button>
              <button
                type="button"
                onClick={() => setPreviewQuote(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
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
