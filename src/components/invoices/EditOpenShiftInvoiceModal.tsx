import React, { useMemo, useState } from 'react';
import { AlertTriangle, Lock, Plus, Save, Trash2, X } from 'lucide-react';
import { usePos } from '../../context/PosContext';
import type { Invoice, InvoiceCategory, InvoiceItem, InvoicePayment } from '../../types/pos';
import { resolveInvoiceCategory } from '../../services/printTemplates';
import { ProductScanInput, type ProductScanOption } from '../ui/ProductScanInput';

interface EditOpenShiftInvoiceModalProps {
  invoice: Invoice;
  onClose: () => void;
  onSaved?: () => void;
}

export const EditOpenShiftInvoiceModal: React.FC<EditOpenShiftInvoiceModalProps> = ({
  invoice,
  onClose,
  onSaved,
}) => {
  const {
    currentTenant,
    shifts,
    products,
    units,
    customers,
    salesReps,
    paymentMethods,
    formatMoney,
    updateInvoice,
    notifyToast,
  } = usePos();

  const decimals = currentTenant.settings.decimals ?? 3;
  const round = (n: number) => Number(n.toFixed(decimals));
  const isReturn = invoice.type === 'return';

  const linkedShift = useMemo(
    () => shifts.find((s) => s.id === invoice.shiftId),
    [invoice.shiftId, shifts]
  );
  const isShiftOpen = linkedShift?.status === 'open';

  const [items, setItems] = useState<InvoiceItem[]>(() =>
    invoice.items.map((it) => ({ ...it }))
  );
  const [discountInput, setDiscountInput] = useState<string>(String(invoice.discount || 0));
  const [taxInput, setTaxInput] = useState<string>(String(invoice.tax || 0));
  const [invoiceCategory, setInvoiceCategory] = useState<InvoiceCategory>(() =>
    resolveInvoiceCategory(invoice)
  );
  const [customerId, setCustomerId] = useState<string>(invoice.customerId || '');
  const [salesRepId, setSalesRepId] = useState<string>(invoice.salesRepId || '');
  const [notes, setNotes] = useState<string>(invoice.invoiceNotes || '');
  const [selectedMethodId, setSelectedMethodId] = useState<string>(
    invoice.payments[0]?.paymentMethodId || paymentMethods[0]?.id || 'pm_cash'
  );
  const [errorMsg, setErrorMsg] = useState<string>('');

  const subtotal = useMemo(
    () => round(items.reduce((sum, it) => sum + round(it.qty * it.unitPrice), 0)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, decimals]
  );

  const discountVal = Math.max(0, Math.min(subtotal, parseFloat(discountInput) || 0));
  const taxVal = Math.max(0, parseFloat(taxInput) || 0);
  const netTotal = round(Math.max(0, subtotal - discountVal + taxVal));

  const { scanOptions, variantMetaMap } = useMemo(() => {
    const list: ProductScanOption[] = [];
    const meta = new Map<string, { price: number; cost: number; unitName: string }>();
    for (const p of products) {
      if (!p.active) continue;
      for (const v of p.variants) {
        const key = `${p.id}::${v.id}`;
        const unitName = units.find((u) => u.id === v.unitId)?.name || 'قطعة';
        meta.set(key, { price: v.price || 0, cost: v.cost || 0, unitName });
        list.push({
          productId: p.id,
          variantId: v.id,
          productName: p.name,
          variantName: v.name,
          barcode: v.barcode,
          sku: v.sku,
          priceLabel: formatMoney(v.price || 0),
        });
      }
    }
    return { scanOptions: list, variantMetaMap: meta };
  }, [formatMoney, products, units]);

  const handleAddOption = (opt: ProductScanOption) => {
    setErrorMsg('');
    const meta = variantMetaMap.get(`${opt.productId}::${opt.variantId}`) || {
      price: 0,
      cost: 0,
      unitName: 'قطعة',
    };
    setItems((prev) => {
      const idx = prev.findIndex(
        (it) => it.productId === opt.productId && it.variantId === opt.variantId
      );
      if (idx >= 0) {
        const next = [...prev];
        const qty = round(next[idx].qty + 1);
        next[idx] = {
          ...next[idx],
          qty,
          lineTotal: round(qty * next[idx].unitPrice),
        };
        return next;
      }
      return [
        ...prev,
        {
          productId: opt.productId,
          variantId: opt.variantId,
          productName: opt.productName,
          variantName: opt.variantName || 'افتراضي',
          unitName: meta.unitName,
          barcode: opt.barcode || '',
          qty: 1,
          unitPrice: meta.price,
          cost: meta.cost,
          lineTotal: round(meta.price),
        },
      ];
    });
  };

  const updateItemField = (index: number, field: 'qty' | 'unitPrice', rawVal: string) => {
    const val = Math.max(0, parseFloat(rawVal) || 0);
    setItems((prev) =>
      prev.map((it, i) => {
        if (i !== index) return it;
        const nextQty = field === 'qty' ? val : it.qty;
        const nextPrice = field === 'unitPrice' ? val : it.unitPrice;
        return {
          ...it,
          qty: nextQty,
          unitPrice: nextPrice,
          lineTotal: round(nextQty * nextPrice),
        };
      })
    );
  };

  const removeItem = (index: number) => {
    setItems((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!isShiftOpen) {
      setErrorMsg('الوردية مغلقة — لا يمكن تعديل هذه الفاتورة.');
      return;
    }
    if (items.length === 0) {
      setErrorMsg('يجب أن تحتوي الفاتورة على صنف واحد على الأقل.');
      return;
    }
    if (items.some((it) => !Number.isFinite(it.qty) || it.qty <= 0)) {
      setErrorMsg('يرجى التأكد من أن كمية كل صنف أكبر من صفر.');
      return;
    }
    if ((invoiceCategory === 'credit' || invoiceCategory === 'cash_under_collection') && !customerId) {
      setErrorMsg('يجب اختيار عميل للفواتير الآجلة أو النقدية تحت التحصيل.');
      return;
    }

    const cust = customerId ? customers.find((c) => c.id === customerId) : undefined;
    const rep = salesRepId ? salesReps.find((r) => r.id === salesRepId) : undefined;
    const method =
      paymentMethods.find((m) => m.id === selectedMethodId) || paymentMethods[0];

    const payments: InvoicePayment[] =
      invoiceCategory === 'cash'
        ? [
            {
              paymentMethodId: method?.id || 'pm_cash',
              methodName: method?.name || 'نقداً',
              amount: netTotal,
            },
          ]
        : invoice.payments.map((p) => ({
            ...p,
            amount: invoice.payments.length === 1 ? netTotal : p.amount,
          }));

    // Ensure normalized lineTotals
    const normalizedItems = items.map((it) => ({
      ...it,
      lineTotal: round(it.qty * it.unitPrice),
    }));

    const res = updateInvoice(invoice.id, {
      items: normalizedItems,
      subtotal,
      discount: round(discountVal),
      tax: round(taxVal),
      netTotal,
      payments,
      changeAmount: 0,
      invoiceCategory,
      customerId: cust?.id ?? undefined,
      customerName:
        cust?.name ||
        (invoiceCategory === 'cash' ? 'عميل نقدي' : invoice.customerName || undefined),
      salesRepId: rep?.id,
      salesRepName: rep?.name,
      invoiceNotes: notes.trim() || undefined,
    });

    if (!res.ok) {
      setErrorMsg(res.error || 'تعذر حفظ التعديلات.');
      return;
    }

    onSaved?.();
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-3 sm:p-4 no-print"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-3xl max-h-[92dvh] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div>
            <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">
              تعديل {isReturn ? 'مرتجع مبيعات' : 'فاتورة مبيعات'} —{' '}
              <span className="font-mono-tabular">{invoice.invoiceNumber}</span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              الوردية: {linkedShift ? (isShiftOpen ? 'مفتوحة — التعديل متاح' : 'مغلقة — مقفل') : 'غير محددة'} ·
              يُعاد حساب المخزون وإجماليات الوردية تلقائياً عند الحفظ
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!isShiftOpen ? (
          <div className="p-8 text-center space-y-3 text-xs">
            <Lock className="w-8 h-8 text-rose-500 mx-auto" />
            <div className="font-bold text-sm text-slate-900 dark:text-slate-100">
              لا يمكن تعديل هذه الفاتورة لأن الوردية مغلقة
            </div>
            <p className="text-slate-500 max-w-md mx-auto">
              لضمان سلامة التقارير اليومية وتطابق تقرير Z-Report، لا يُسمح بتعديل الفواتير أو المرتجعات إلا قبل إغلاق الوردية المرتبطة بها.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mt-2 px-5 py-2 rounded-lg bg-slate-900 dark:bg-slate-700 text-white font-semibold"
            >
              إغلاق
            </button>
          </div>
        ) : (
          <form onSubmit={handleSave} className="flex flex-col flex-1 overflow-hidden">
            <div className="p-4 sm:p-5 overflow-y-auto space-y-4 text-xs">
              {errorMsg && (
                <div className="flex items-start gap-2 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-rose-700 dark:text-rose-300 font-semibold">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {/* Header fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-slate-500 font-semibold mb-1">نظام السداد</label>
                  <select
                    value={invoiceCategory}
                    onChange={(e) => setInvoiceCategory(e.target.value as InvoiceCategory)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 font-semibold"
                  >
                    <option value="cash">نقدي</option>
                    <option value="credit">آجل (ذمم)</option>
                    <option value="cash_under_collection">نقدي تحت التحصيل</option>
                  </select>
                </div>

                {invoiceCategory === 'cash' && (
                  <div>
                    <label className="block text-slate-500 font-semibold mb-1">وسيلة الدفع</label>
                    <select
                      value={selectedMethodId}
                      onChange={(e) => setSelectedMethodId(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2"
                    >
                      {paymentMethods.map((m) => (
                        <option key={m.id} value={m.id}>{m.name}</option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-slate-500 font-semibold mb-1">
                    العميل {invoiceCategory !== 'cash' ? '*' : ''}
                  </label>
                  <select
                    value={customerId}
                    onChange={(e) => setCustomerId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2"
                  >
                    <option value="">عميل نقدي (عام)</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-slate-500 font-semibold mb-1">المندوب</label>
                  <select
                    value={salesRepId}
                    onChange={(e) => setSalesRepId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2"
                  >
                    <option value="">بدون مندوب</option>
                    {salesReps.map((r) => (
                      <option key={r.id} value={r.id}>{r.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Single-field Add Product */}
              <div className="space-y-1">
                <label className="block text-slate-500 font-semibold flex items-center gap-1">
                  <Plus className="w-3.5 h-3.5 text-teal-700" />
                  <span>إضافة صنف بالباركود أو الاسم</span>
                </label>
                <ProductScanInput
                  options={scanOptions}
                  onSelect={(opt) => handleAddOption(opt)}
                  onNotFound={(code) =>
                    notifyToast('error', `لم يتم العثور على صنف مطابق لـ: ${code}`)
                  }
                  placeholder="امسح الباركود أو اكتب اسم الصنف ثم Enter..."
                />
              </div>

              {/* Items Table */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-right">
                    <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="py-2 px-3">الصنف والتباين</th>
                        <th className="py-2 px-3 w-24">الكمية</th>
                        <th className="py-2 px-3 w-32">سعر الوحدة</th>
                        <th className="py-2 px-3 w-28 text-left">الإجمالي</th>
                        <th className="py-2 px-2 w-10" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {items.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-6 text-center text-slate-400">
                            لا توجد أصناف — أضف صنفاً واحداً على الأقل.
                          </td>
                        </tr>
                      ) : (
                        items.map((it, idx) => (
                          <tr key={`${it.variantId}_${idx}`}>
                            <td className="py-2 px-3">
                              <div className="font-bold text-slate-900 dark:text-slate-100">
                                {it.productName}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {it.variantName} · <span className="font-mono-tabular">{it.barcode}</span>
                              </div>
                            </td>
                            <td className="py-2 px-3">
                              <input
                                type="number"
                                step="any"
                                min="0.001"
                                value={it.qty}
                                onChange={(e) => updateItemField(idx, 'qty', e.target.value)}
                                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 tabular-nums font-bold"
                              />
                            </td>
                            <td className="py-2 px-3">
                              <input
                                type="number"
                                step="any"
                                min="0"
                                value={it.unitPrice}
                                onChange={(e) => updateItemField(idx, 'unitPrice', e.target.value)}
                                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 tabular-nums font-bold"
                              />
                            </td>
                            <td className="py-2 px-3 text-left tabular-nums font-bold">
                              {formatMoney(round(it.qty * it.unitPrice))}
                            </td>
                            <td className="py-2 px-2 text-center">
                              <button
                                type="button"
                                onClick={() => removeItem(idx)}
                                className="p-1.5 rounded text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                                title="حذف الصنف"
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

              {/* Totals & Notes */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                <div>
                  <label className="block text-slate-500 font-semibold mb-1">ملاحظات الفاتورة</label>
                  <textarea
                    rows={3}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="سبب التعديل أو ملاحظات إضافية..."
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 resize-none"
                  />
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">المجموع الفرعي:</span>
                    <strong className="tabular-nums">{formatMoney(subtotal)}</strong>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">الخصم:</span>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      max={subtotal}
                      value={discountInput}
                      onChange={(e) => setDiscountInput(e.target.value)}
                      className="w-28 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-left tabular-nums font-semibold"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">الضريبة:</span>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={taxInput}
                      onChange={(e) => setTaxInput(e.target.value)}
                      className="w-28 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-left tabular-nums font-semibold"
                    />
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800 text-sm">
                    <span className="font-bold">الصافي الجديد:</span>
                    <strong className="tabular-nums text-teal-700 dark:text-teal-400">
                      {formatMoney(netTotal)}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span>الصافي السابق: {formatMoney(invoice.netTotal)}</span>
                    <span className="tabular-nums font-semibold">
                      الفرق: {netTotal - invoice.netTotal >= 0 ? '+' : ''}
                      {formatMoney(round(netTotal - invoice.netTotal))}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2 bg-slate-50/50 dark:bg-slate-950/40">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                إلغاء
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Save className="w-3.5 h-3.5" />
                <span>حفظ تعديلات {isReturn ? 'المرتجع' : 'الفاتورة'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
