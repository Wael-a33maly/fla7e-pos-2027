import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Copy,
  FileText,
  MessageCircle,
  Plus,
  Printer,
  Trash2,
  X,
} from 'lucide-react';
import { usePos } from '../context/PosContext';
import { Quotation, QuotationItem, QuotationStatus } from '../types/pos';
import { getEffectiveTaxRate } from '../utils/accountingCore';
import { getNextSequentialDocNumber } from '../utils/businessAnalytics';
import { getNextSequentialInvoiceNumber } from '../utils/safeMath';
import { sanitizeWhatsAppDigits } from '../utils/storeHelpers';
import {
  buildScopedStorageKey,
  readStorageJson,
  writeStorageJson,
} from '../utils/storage';
import { CompanyDocumentHeader } from './CompanyDocumentHeader';
import { printDocument } from '../utils/print';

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
    getAuthHeaders,
    isOnline,
  } = usePos();

  const canViewQuotes = can('quotations.view') || can('quotations.manage') || can('invoice.view');
  const canManageQuotes = can('quotations.manage') || (!isSalesRep && can('pos.sell'));

  const storageKey = useMemo(
    () => buildScopedStorageKey('quotations_v1', currentTenant.id),
    [currentTenant.id]
  );
  const [quotes, setQuotes] = useState<Quotation[]>(() =>
    readStorageJson<Quotation[]>(storageKey, [])
  );
  const [creating, setCreating] = useState(false);
  const [previewQuote, setPreviewQuote] = useState<Quotation | null>(null);

  const [customerId, setCustomerId] = useState('');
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

  const addItemRow = () => {
    const firstP = products.find((p) => p.active && p.variants.length > 0);
    if (!firstP) return;
    const v = firstP.variants[0];
    setItems((prev) => [
      ...prev,
      {
        key: `qi_${Date.now()}_${prev.length}`,
        productId: firstP.id,
        variantId: v.id,
        qty: 1,
        unitPrice: Number(v.price || 0),
      },
    ]);
  };

  const subtotal = useMemo(
    () => Number(items.reduce((s, i) => s + i.qty * i.unitPrice, 0).toFixed(decimals)),
    [decimals, items]
  );
  const discount = Math.min(subtotal, Math.max(0, Number(discountInput) || 0));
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
    const qItems: QuotationItem[] = items.map((row) => {
      const p = products.find((x) => x.id === row.productId);
      const v = p?.variants.find((x) => x.id === row.variantId);
      return {
        productId: row.productId,
        variantId: row.variantId,
        productName: p?.name || 'صنف',
        variantName: v?.name || '',
        sku: v?.sku,
        qty: Math.max(1, Number(row.qty) || 1),
        unitPrice: Number(row.unitPrice) || 0,
        discount: 0,
        lineTotal: Number((Math.max(1, Number(row.qty) || 1) * (Number(row.unitPrice) || 0)).toFixed(decimals)),
      };
    });
    const quoteNumber = getNextSequentialDocNumber(
      'QTN',
      quotes.map((q) => q.quoteNumber)
    );
    const nowIso = new Date().toISOString();
    const record: Quotation = {
      id: `qtn_${Date.now().toString(36)}`,
      tenantId: currentTenant.id,
      branchId: currentBranch.id,
      quoteNumber,
      customerId: cust?.id || null,
      customerName: resolvedName,
      customerPhone: resolvedPhone,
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
    const invoiceNumber = getNextSequentialInvoiceNumber(
      currentBranch.code || 'MAIN',
      invoices.map((i) => i.invoiceNumber)
    );
    const created = await completeInvoice({
      branchId: currentBranch.id,
      shiftId: openShift.id,
      userId: currentUser.id,
      userName: currentUser.name,
      customerId: quote.customerId,
      customerName: quote.customerName,
      invoiceNumber,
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
              setCreating((v) => !v);
              if (!creating && items.length === 0) addItemRow();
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
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="block mb-1 text-slate-500">عميل مسجّل (اختياري)</label>
              <select
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2"
              >
                <option value="">— عميل غير مسجّل —</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block mb-1 text-slate-500">اسم العميل</label>
              <input
                type="text"
                value={customName}
                disabled={Boolean(customerId)}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder="مثال: شركة الأفق"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 disabled:opacity-50"
              />
            </div>
            <div>
              <label className="block mb-1 text-slate-500">هاتف العميل (لواتساب)</label>
              <input
                type="tel"
                value={customPhone}
                disabled={Boolean(customerId)}
                onChange={(e) => setCustomPhone(e.target.value)}
                placeholder="+965..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 disabled:opacity-50"
              />
            </div>
            <div>
              <label className="block mb-1 text-slate-500">صالح حتى</label>
              <input
                type="date"
                value={validUntil}
                onChange={(e) => setValidUntil(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold">الأصناف</span>
              <button
                type="button"
                onClick={addItemRow}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 font-semibold hover:bg-slate-200 dark:hover:bg-slate-700"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>إضافة صنف</span>
              </button>
            </div>
            {items.map((row) => {
              const p = products.find((x) => x.id === row.productId);
              return (
                <div key={row.key} className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
                  <select
                    value={row.productId}
                    onChange={(e) => {
                      const nextP = products.find((x) => x.id === e.target.value);
                      const nextV = nextP?.variants[0];
                      setItems((prev) =>
                        prev.map((r) =>
                          r.key === row.key
                            ? { ...r, productId: e.target.value, variantId: nextV?.id || '', unitPrice: Number(nextV?.price || 0) }
                            : r
                        )
                      );
                    }}
                    className="md:col-span-5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2"
                  >
                    {products.filter((x) => x.active).map((x) => (
                      <option key={x.id} value={x.id}>{x.name}</option>
                    ))}
                  </select>
                  <select
                    value={row.variantId}
                    onChange={(e) => {
                      const nextV = p?.variants.find((x) => x.id === e.target.value);
                      setItems((prev) =>
                        prev.map((r) =>
                          r.key === row.key
                            ? { ...r, variantId: e.target.value, unitPrice: Number(nextV?.price || 0) }
                            : r
                        )
                      );
                    }}
                    className="md:col-span-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-2"
                  >
                    {(p?.variants || []).map((v) => (
                      <option key={v.id} value={v.id}>{v.name || 'أساسي'}</option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="1"
                    step="any"
                    value={row.qty}
                    onChange={(e) =>
                      setItems((prev) =>
                        prev.map((r) => (r.key === row.key ? { ...r, qty: Math.max(1, Number(e.target.value) || 1) } : r))
                      )
                    }
                    className="md:col-span-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-2 tabular-nums"
                    placeholder="الكمية"
                  />
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={row.unitPrice}
                    onChange={(e) =>
                      setItems((prev) =>
                        prev.map((r) => (r.key === row.key ? { ...r, unitPrice: Math.max(0, Number(e.target.value) || 0) } : r))
                      )
                    }
                    className="md:col-span-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-2 tabular-nums"
                    placeholder="السعر"
                  />
                  <button
                    type="button"
                    onClick={() => setItems((prev) => prev.filter((r) => r.key !== row.key))}
                    className="md:col-span-1 p-2 text-slate-400 hover:text-rose-600 flex justify-center"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end pt-2 border-t border-slate-200 dark:border-slate-800">
            <div>
              <label className="block mb-1 text-slate-500">خصم ({currentTenant.settings.currency})</label>
              <input
                type="number"
                min="0"
                step="any"
                value={discountInput}
                onChange={(e) => setDiscountInput(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 tabular-nums"
              />
            </div>
            <div>
              <label className="block mb-1 text-slate-500">ملاحظات وشروط</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="التسليم خلال 3 أيام عمل..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              />
            </div>
            <div className="rounded-xl bg-teal-50 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800 p-3 flex items-center justify-between">
              <span className="font-bold text-teal-900 dark:text-teal-200">الإجمالي الصافي</span>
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
                            <button
                              type="button"
                              onClick={() => void handleConvertToInvoice(q)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold"
                            >
                              <ArrowLeftRight className="w-3 h-3" />
                              <span>تحويل لفاتورة</span>
                            </button>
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
            <div className="p-6 space-y-4 bg-white text-slate-900">
              <CompanyDocumentHeader tenant={currentTenant} subtitle={`عرض سعر رسمي رقم ${previewQuote.quoteNumber}`} />
              <div className="flex justify-between text-xs border-y border-slate-200 py-2">
                <div><strong>العميل:</strong> {previewQuote.customerName}</div>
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
            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2 no-print">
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
    </div>
  );
};
