import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  FileEdit,
  Lock,
  Minus,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { usePos } from '../../context/PosContext';
import type { InstallmentItem, InstallmentPlan, InvoiceItem } from '../../types/pos';
import {
  addMonthsIsoDate,
  getTodayIsoDate,
  hasInstallmentPayments,
  isInstallmentFullyPaid,
  rebuildRemainingSchedule,
  roundMoney,
} from '../../utils/installmentsEngine';
import { getEffectiveTaxRate } from '../../utils/accountingCore';
import { getVariantWarehouseStock } from '../../utils/warehouseHelpers';
import { SearchablePicker } from '../ui/SearchablePicker';

interface InstallmentEditModalProps {
  plan: InstallmentPlan;
  initialMode?: 'schedule' | 'invoice';
  onClose: () => void;
  onSaved?: (updatedPlan: InstallmentPlan) => void;
}

export const InstallmentEditModal: React.FC<InstallmentEditModalProps> = ({
  plan: initialPlan,
  initialMode = 'schedule',
  onClose,
  onSaved,
}) => {
  const {
    currentTenant,
    branches,
    warehouses,
    products,
    units,
    paymentMethods,
    customers,
    salesReps,
    invoices,
    installmentPlans,
    formatMoney,
    notifyToast,
    can,
    updateInstallmentSchedule,
    updateInstallmentInvoice,
  } = usePos();

  const plan = useMemo(
    () => installmentPlans.find((p) => p.id === initialPlan.id) || initialPlan,
    [initialPlan, installmentPlans]
  );
  const linkedInvoice = useMemo(
    () => invoices.find((i) => i.id === plan.invoiceId),
    [invoices, plan.invoiceId]
  );
  const isStandalone = Boolean(linkedInvoice && !linkedInvoice.shiftId);
  const decimals = currentTenant.settings.decimals;
  const effectiveTaxRate = getEffectiveTaxRate(currentTenant.settings);
  const canDiscount = can('pos.discount');

  const [editMode, setEditMode] = useState<'schedule' | 'invoice'>(
    initialMode === 'invoice' && isStandalone ? 'invoice' : 'schedule'
  );

  // Common metadata state
  const [salesRepId, setSalesRepId] = useState(plan.salesRepId || '');
  const [notes, setNotes] = useState(plan.notes || '');

  // Editable schedule rows (deep copy so edits don't mutate context state)
  const [rows, setRows] = useState<InstallmentItem[]>(() =>
    [...plan.installments]
      .sort((a, b) => a.number - b.number)
      .map((it) => ({ ...it, payments: it.payments ? [...it.payments] : [] }))
  );

  // Smart generator for remaining unpaid installments
  const initialUnpaidRows = useMemo(
    () => plan.installments.filter((it) => !hasInstallmentPayments(it)),
    [plan.installments]
  );
  const [genCount, setGenCount] = useState<number>(Math.max(1, initialUnpaidRows.length || 1));
  const [genAmount, setGenAmount] = useState<string>(() => {
    const firstUnpaid = initialUnpaidRows[0];
    return firstUnpaid ? String(firstUnpaid.amount) : String(plan.baseInstallmentAmount || '');
  });
  const [genStartDate, setGenStartDate] = useState<string>(() => {
    const firstUnpaid = initialUnpaidRows[0];
    if (firstUnpaid?.dueDate) return firstUnpaid.dueDate;
    const last = plan.installments[plan.installments.length - 1];
    return last?.dueDate ? addMonthsIsoDate(last.dueDate, 1) : addMonthsIsoDate(getTodayIsoDate(), 1);
  });

  // Invoice fields (used in 'invoice' mode for standalone invoices)
  const [invDate, setInvDate] = useState<string>(
    (linkedInvoice?.invoiceDate || linkedInvoice?.createdAt || getTodayIsoDate()).slice(0, 10)
  );
  const [invCustomerId, setInvCustomerId] = useState<string>(plan.customerId);
  const [invWarehouseId, setInvWarehouseId] = useState<string>(linkedInvoice?.warehouseId || '');
  const [invItems, setInvItems] = useState<InvoiceItem[]>(() =>
    (linkedInvoice?.items || []).map((it) => ({ ...it }))
  );
  const [addProdValue, setAddProdValue] = useState('');
  const [discountType, setDiscountType] = useState<'fixed' | 'percent'>('fixed');
  const [discountInput, setDiscountInput] = useState<string>(
    String(linkedInvoice?.discount || 0)
  );
  const [applyTax, setApplyTax] = useState<boolean>(
    effectiveTaxRate > 0 && Number(linkedInvoice?.tax || 0) > 0
  );
  const [downPaymentStr, setDownPaymentStr] = useState<string>(String(plan.downPayment || 0));
  const [downPaymentMethodId, setDownPaymentMethodId] = useState<string>(
    plan.downPaymentMethodId ||
      paymentMethods.find((m) => m.active && m.type !== 'credit')?.id ||
      ''
  );

  const branchWarehouses = useMemo(
    () => warehouses.filter((w) => w.branchId === plan.branchId && w.active),
    [plan.branchId, warehouses]
  );

  const nonCreditMethods = useMemo(
    () => paymentMethods.filter((m) => m.active && m.type !== 'credit'),
    [paymentMethods]
  );

  const productOptions = useMemo(() => {
    const out: { value: string; label: string; sublabel: string; badge: string; keywords: string }[] = [];
    for (const p of products) {
      if (!p.active) continue;
      for (const v of p.variants) {
        const stock = getVariantWarehouseStock(v, invWarehouseId || undefined, plan.branchId, warehouses);
        const unitName = units.find((u) => u.id === v.unitId)?.name || 'قطعة';
        out.push({
          value: `${p.id}::${v.id}`,
          label: `${p.name}${v.name && v.name !== 'افتراضي' ? ` — ${v.name}` : ''}`,
          sublabel: `${v.barcode || v.sku || ''} · ${unitName}`,
          badge: `${formatMoney(v.price)} | مخزون: ${stock}`,
          keywords: `${p.name} ${v.name} ${v.barcode || ''} ${v.sku || ''}`,
        });
      }
    }
    return out;
  }, [formatMoney, invWarehouseId, plan.branchId, products, units, warehouses]);

  // Invoice live math
  const invTotals = useMemo(() => {
    if (editMode !== 'invoice' || !isStandalone) {
      return {
        subtotal: plan.totalAmount,
        discount: linkedInvoice?.discount || 0,
        tax: linkedInvoice?.tax || 0,
        netTotal: plan.totalAmount,
        downPayment: plan.downPayment,
        financedAmount: plan.financedAmount,
      };
    }
    const subtotal = roundMoney(
      invItems.reduce((s, it) => s + Number(it.lineTotal || it.qty * it.unitPrice), 0),
      decimals
    );
    const rawDisc = Math.max(0, parseFloat(discountInput) || 0);
    const discount = canDiscount
      ? roundMoney(
          Math.min(subtotal, discountType === 'percent' ? (subtotal * Math.min(100, rawDisc)) / 100 : rawDisc),
          decimals
        )
      : 0;
    const afterDisc = Math.max(0, roundMoney(subtotal - discount, decimals));
    const tax =
      applyTax && effectiveTaxRate > 0
        ? roundMoney((afterDisc * effectiveTaxRate) / 100, decimals)
        : 0;
    const netTotal = roundMoney(afterDisc + tax, decimals);
    const downPayment = roundMoney(Math.max(0, parseFloat(downPaymentStr) || 0), decimals);
    const financedAmount = roundMoney(netTotal - downPayment, decimals);
    return { subtotal, discount, tax, netTotal, downPayment, financedAmount };
  }, [
    applyTax,
    canDiscount,
    decimals,
    discountInput,
    discountType,
    downPaymentStr,
    editMode,
    effectiveTaxRate,
    invItems,
    isStandalone,
    linkedInvoice?.discount,
    linkedInvoice?.tax,
    plan.downPayment,
    plan.financedAmount,
    plan.totalAmount,
  ]);

  // Protected vs editable rows stats
  const protectedRows = useMemo(
    () => rows.filter((r) => hasInstallmentPayments(r)),
    [rows]
  );
  const protectedSum = useMemo(
    () => roundMoney(protectedRows.reduce((s, r) => s + Number(r.amount || 0), 0), decimals),
    [decimals, protectedRows]
  );
  const remainingPoolForUnpaid = useMemo(
    () => roundMoney(invTotals.financedAmount - protectedSum, decimals),
    [decimals, invTotals.financedAmount, protectedSum]
  );
  const currentScheduleSum = useMemo(
    () => roundMoney(rows.reduce((s, r) => s + (Number(r.amount) || 0), 0), decimals),
    [decimals, rows]
  );
  const scheduleDiff = useMemo(
    () => roundMoney(currentScheduleSum - invTotals.financedAmount, decimals),
    [currentScheduleSum, decimals, invTotals.financedAmount]
  );
  const hasLockedPayments = plan.totalPaidInstallments > 0.0009;
  const branchName = branches.find((b) => b.id === plan.branchId)?.name || '';

  const handleAddProduct = (composite: string) => {
    setAddProdValue('');
    if (!composite) return;
    const [pId, vId] = composite.split('::');
    const prod = products.find((p) => p.id === pId);
    const vr = prod?.variants.find((x) => x.id === vId);
    if (!prod || !vr) return;
    const unitName = units.find((u) => u.id === vr.unitId)?.name || 'قطعة';
    setInvItems((prev) => {
      const idx = prev.findIndex((x) => x.productId === pId && x.variantId === vId);
      if (idx >= 0) {
        return prev.map((it, i) => {
          if (i !== idx) return it;
          const nextQty = roundMoney(it.qty + 1, 3);
          return {
            ...it,
            qty: nextQty,
            lineTotal: roundMoney(nextQty * it.unitPrice, decimals),
          };
        });
      }
      return [
        ...prev,
        {
          productId: prod.id,
          variantId: vr.id,
          productName: prod.name,
          variantName: vr.name,
          unitName,
          barcode: vr.barcode || vr.sku || '',
          qty: 1,
          unitPrice: vr.price,
          cost: vr.cost,
          salesRepCommission: Math.max(0, Number(vr.salesRepCommission) || 0),
          lineTotal: roundMoney(vr.price, decimals),
        },
      ];
    });
  };

  const updateInvItem = (index: number, patch: Partial<Pick<InvoiceItem, 'qty' | 'unitPrice'>>) => {
    setInvItems((prev) =>
      prev.map((it, i) => {
        if (i !== index) return it;
        const qty = patch.qty !== undefined ? Math.max(0.001, patch.qty) : it.qty;
        const unitPrice = patch.unitPrice !== undefined ? Math.max(0, patch.unitPrice) : it.unitPrice;
        return {
          ...it,
          qty,
          unitPrice,
          lineTotal: roundMoney(qty * unitPrice, decimals),
        };
      })
    );
  };

  const removeInvItem = (index: number) => {
    setInvItems((prev) => prev.filter((_, i) => i !== index));
  };

  const handleAutoCalcGenAmount = () => {
    const cnt = Math.max(1, Math.floor(genCount));
    if (remainingPoolForUnpaid <= 0) {
      notifyToast('warning', 'لا يوجد مبلغ متبقٍ لتوزيعه على أقساط جديدة.');
      return;
    }
    const equalAmt = roundMoney(remainingPoolForUnpaid / cnt, decimals);
    setGenAmount(String(equalAmt));
  };

  const handleRegenerateRemaining = () => {
    const baseAmt = Number(genAmount) || 0;
    const res = rebuildRemainingSchedule({
      plan: { ...plan, installments: rows },
      remainingCount: genCount,
      baseInstallmentAmount: baseAmt,
      firstRemainingDueDate: genStartDate,
      targetFinancedAmount: invTotals.financedAmount,
      decimals,
    });
    if (!res.ok || !res.installments) {
      notifyToast('error', res.error || 'تعذر إعادة توليد الأقساط المتبقية.');
      return;
    }
    setRows(res.installments);
    notifyToast(
      'success',
      `تم إعادة توليد الأقساط المتبقية (${genCount} قسط) مع الحفاظ الكامل على الأقساط المدفوعة.`
    );
  };

  const handleAddUnpaidRow = () => {
    const last = rows[rows.length - 1];
    const nextDate = last?.dueDate
      ? addMonthsIsoDate(last.dueDate, 1)
      : addMonthsIsoDate(getTodayIsoDate(), 1);
    const defaultAmt =
      scheduleDiff < -0.001
        ? Math.abs(scheduleDiff)
        : Number(genAmount) > 0
        ? roundMoney(Number(genAmount), decimals)
        : plan.baseInstallmentAmount;
    setRows((prev) => [
      ...prev,
      {
        number: prev.length + 1,
        dueDate: nextDate,
        amount: defaultAmt,
        paidAmount: 0,
        status: 'unpaid',
        payments: [],
      },
    ]);
  };

  const handleUpdateRow = (index: number, patch: Partial<Pick<InstallmentItem, 'amount' | 'dueDate'>>) => {
    setRows((prev) =>
      prev.map((row, idx) => {
        if (idx !== index) return row;
        if (isInstallmentFullyPaid(row)) return row;
        const nextAmount =
          patch.amount !== undefined ? Math.max(0, patch.amount) : row.amount;
        return {
          ...row,
          amount: nextAmount,
          dueDate: patch.dueDate !== undefined ? patch.dueDate : row.dueDate,
        };
      })
    );
  };

  const handleDeleteRow = (index: number) => {
    const target = rows[index];
    if (!target) return;
    if (hasInstallmentPayments(target)) {
      notifyToast('error', 'لا يمكن حذف قسط مدفوع أو مدفوع جزئياً.');
      return;
    }
    setRows((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleAutoBalanceLastUnpaid = () => {
    const lastUnpaidIdx = [...rows]
      .map((r, idx) => ({ r, idx }))
      .reverse()
      .find(({ r }) => !isInstallmentFullyPaid(r))?.idx;
    if (lastUnpaidIdx === undefined) {
      notifyToast('error', 'لا يوجد قسط غير مدفوع لضبط الفرق عليه.');
      return;
    }
    const target = rows[lastUnpaidIdx];
    const adjusted = roundMoney(target.amount - scheduleDiff, decimals);
    const minAllowed = hasInstallmentPayments(target) ? target.paidAmount : 0.001;
    if (adjusted < minAllowed - 0.0009) {
      notifyToast(
        'error',
        `لا يمكن تعديل القسط الأخير إلى ${adjusted}. يرجى تقليل عدد الأقساط أو تعديل القيم الأخرى.`
      );
      return;
    }
    handleUpdateRow(lastUnpaidIdx, { amount: adjusted });
    notifyToast('success', 'تم ضبط الفرق في آخر قسط غير مدفوع بنجاح.');
  };

  const handleSave = () => {
    if (editMode === 'invoice' && isStandalone) {
      if (invItems.length === 0) {
        notifyToast('error', 'يرجى إبقاء صنف واحد على الأقل في الفاتورة.');
        return;
      }
      const res = updateInstallmentInvoice(plan.id, {
        invoiceDate: invDate,
        warehouseId: invWarehouseId || undefined,
        customerId: invCustomerId,
        salesRepId: salesRepId || '',
        items: invItems,
        subtotal: invTotals.subtotal,
        discount: invTotals.discount,
        tax: invTotals.tax,
        netTotal: invTotals.netTotal,
        downPayment: invTotals.downPayment,
        downPaymentMethodId,
        notes,
        installments: rows,
      });
      if (res) {
        onSaved?.(res.plan);
        onClose();
      }
      return;
    }

    const updated = updateInstallmentSchedule(plan.id, {
      installments: rows,
      salesRepId: salesRepId || '',
      notes,
    });
    if (updated) {
      onSaved?.(updated);
      onClose();
    }
  };

  const unpaidCountInEditor = rows.filter((r) => !hasInstallmentPayments(r)).length;
  const paidCountInEditor = rows.filter((r) => isInstallmentFullyPaid(r)).length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 backdrop-blur-xs p-2 sm:p-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-5xl max-h-[94vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-extrabold text-sm sm:text-base text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <FileEdit className="w-4 h-4 text-teal-700 dark:text-teal-400" />
              <span>تعديل فاتورة وجدول الأقساط — {plan.planNumber}</span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              فاتورة {plan.invoiceNumber} · {branchName} · العميل: {plan.customerName} ·
              <span className="text-emerald-700 dark:text-emerald-400 font-bold mr-1">
                {paidCountInEditor} مدفوع (محمي)
              </span>
              {' · '}
              <span className="text-teal-700 dark:text-teal-400 font-bold">
                {unpaidCountInEditor} غير مدفوع (قابل للتعديل)
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode bar */}
        <div className="px-4 sm:px-5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setEditMode('schedule')}
              className={`px-3 py-1.5 rounded-lg font-bold border transition-colors ${
                editMode === 'schedule'
                  ? 'bg-teal-700 text-white border-teal-700'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              تعديل جدول الأقساط المتبقية
            </button>
            {isStandalone && (
              <button
                type="button"
                onClick={() => setEditMode('invoice')}
                className={`px-3 py-1.5 rounded-lg font-bold border transition-colors ${
                  editMode === 'invoice'
                    ? 'bg-teal-700 text-white border-teal-700'
                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                تعديل الفاتورة والأصناف والجدول
              </button>
            )}
          </div>
          {!isStandalone && (
            <div className="text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 px-2.5 py-1 rounded-lg flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              <span>فاتورة صادرة من نقطة البيع: الأصناف والإجمالي مرتبطة بالوردية، وتعديل جدول الأقساط متاح بالكامل.</span>
            </div>
          )}
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Metadata (Rep & Notes) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50/70 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
            <SearchablePicker
              label="المندوب المسؤول"
              value={salesRepId}
              onChange={(val) => setSalesRepId(val)}
              options={salesReps
                .filter((r) => r.active)
                .map((r) => ({
                  value: r.id,
                  label: r.name,
                  sublabel: r.phone ? `هاتف: ${r.phone}` : undefined,
                  badge: r.code,
                  keywords: `${r.name} ${r.phone || ''} ${r.code || ''}`,
                }))}
              placeholder="ابحث باسم المندوب أو هاتفه..."
            />
            <div>
              <label className="block mb-1 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                ملاحظات الفاتورة / خطة التقسيط
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="سبب التعديل أو ملاحظة إضافية..."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              />
            </div>
          </div>

          {/* Standalone Invoice Editor */}
          {editMode === 'invoice' && isStandalone && (
            <div className="rounded-xl border border-teal-200 dark:border-teal-900 bg-teal-50/30 dark:bg-teal-950/15 p-3.5 space-y-3.5">
              <div className="font-extrabold text-xs text-teal-900 dark:text-teal-200">
                بيانات فاتورة التقسيط والأصناف
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block mb-1 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                    تاريخ الفاتورة
                  </label>
                  <div className="relative">
                    <Calendar className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="date"
                      value={invDate}
                      onChange={(e) => setInvDate(e.target.value)}
                      className="w-full pr-8 pl-2.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs tabular-nums"
                    />
                  </div>
                </div>
                <SearchablePicker
                  label="المستودع"
                  value={invWarehouseId}
                  onChange={(val) => setInvWarehouseId(val)}
                  options={branchWarehouses.map((w) => ({
                    value: w.id,
                    label: w.name,
                    badge: w.code,
                  }))}
                  placeholder="اختر المستودع..."
                />
                <SearchablePicker
                  label={hasLockedPayments ? 'العميل (مقفل لوجود دفعات)' : 'العميل'}
                  required
                  disabled={hasLockedPayments}
                  value={invCustomerId}
                  onChange={(val) => setInvCustomerId(val)}
                  options={customers.map((c) => ({
                    value: c.id,
                    label: c.name,
                    sublabel: c.phone || undefined,
                    badge: c.accountNumber || undefined,
                    keywords: `${c.name} ${c.phone || ''} ${c.accountNumber || ''}`,
                  }))}
                  placeholder="ابحث عن العميل..."
                  clearable={false}
                />
              </div>

              {/* Add Product Search */}
              <div className="max-w-xl">
                <SearchablePicker
                  label="إضافة صنف إلى الفاتورة"
                  value={addProdValue}
                  onChange={handleAddProduct}
                  options={productOptions}
                  placeholder="ابحث بالاسم أو الباركود أو SKU لإضافة صنف..."
                />
              </div>

              {/* Items Table */}
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
                <table className="w-full text-xs">
                  <thead className="bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                    <tr>
                      <th className="py-2 px-3 text-right">الصنف</th>
                      <th className="py-2 px-2 text-center w-24">الكمية</th>
                      <th className="py-2 px-2 text-center w-28">سعر الوحدة</th>
                      <th className="py-2 px-3 text-left w-28">الإجمالي</th>
                      <th className="py-2 px-2 text-center w-12">حذف</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {invItems.map((it, idx) => (
                      <tr key={`${it.productId}-${it.variantId}-${idx}`}>
                        <td className="py-2 px-3">
                          <div className="font-bold text-slate-900 dark:text-slate-100">
                            {it.productName}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {it.variantName} · {it.unitName}
                          </div>
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="number"
                            min="0.001"
                            step="any"
                            value={it.qty}
                            onChange={(e) =>
                              updateInvItem(idx, { qty: parseFloat(e.target.value) || 0.001 })
                            }
                            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-center font-bold tabular-nums"
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={it.unitPrice}
                            onChange={(e) =>
                              updateInvItem(idx, { unitPrice: parseFloat(e.target.value) || 0 })
                            }
                            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-center font-bold tabular-nums"
                          />
                        </td>
                        <td className="py-2 px-3 text-left font-extrabold tabular-nums">
                          {formatMoney(it.lineTotal)}
                        </td>
                        <td className="py-1.5 px-2 text-center">
                          <button
                            type="button"
                            onClick={() => removeInvItem(idx)}
                            className="p-1 rounded text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                            title="حذف الصنف"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Discount / Tax / Down payment */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 items-end">
                <div>
                  <label className="block mb-1 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                    الخصم
                  </label>
                  <div className="flex gap-1">
                    <input
                      type="number"
                      min="0"
                      step="any"
                      disabled={!canDiscount}
                      value={discountInput}
                      onChange={(e) => setDiscountInput(e.target.value)}
                      className="flex-1 min-w-0 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs tabular-nums"
                    />
                    <select
                      disabled={!canDiscount}
                      value={discountType}
                      onChange={(e) => setDiscountType(e.target.value as 'fixed' | 'percent')}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-1.5 text-[11px] font-bold"
                    >
                      <option value="fixed">مبلغ</option>
                      <option value="percent">%</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block mb-1 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                    الدفعة المقدمة
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={downPaymentStr}
                    onChange={(e) => setDownPaymentStr(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-bold tabular-nums"
                  />
                </div>
                <SearchablePicker
                  label="طريقة المقدم"
                  value={downPaymentMethodId}
                  onChange={(val) => setDownPaymentMethodId(val)}
                  options={nonCreditMethods.map((m) => ({ value: m.id, label: m.name }))}
                  clearable={false}
                />
                {effectiveTaxRate > 0 ? (
                  <label className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200 pb-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={applyTax}
                      onChange={(e) => setApplyTax(e.target.checked)}
                      className="rounded accent-teal-700"
                    />
                    <span>تطبيق الضريبة ({effectiveTaxRate}%)</span>
                  </label>
                ) : (
                  <div className="text-[11px] text-slate-500 pb-2">الضريبة غير مفعلة</div>
                )}
              </div>

              {/* Invoice Totals Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-2">
                  <div className="text-[10px] text-slate-500">المجموع الفرعي</div>
                  <div className="font-bold tabular-nums">{formatMoney(invTotals.subtotal)}</div>
                </div>
                <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-2">
                  <div className="text-[10px] text-slate-500">الخصم / الضريبة</div>
                  <div className="font-bold tabular-nums">
                    -{formatMoney(invTotals.discount)} / +{formatMoney(invTotals.tax)}
                  </div>
                </div>
                <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-2">
                  <div className="text-[10px] text-slate-500">صافي الفاتورة</div>
                  <div className="font-extrabold text-slate-900 dark:text-slate-100 tabular-nums">
                    {formatMoney(invTotals.netTotal)}
                  </div>
                </div>
                <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 p-2">
                  <div className="text-[10px] text-emerald-700 dark:text-emerald-300">المدفوع من الأقساط</div>
                  <div className="font-extrabold text-emerald-800 dark:text-emerald-200 tabular-nums">
                    {formatMoney(plan.totalPaidInstallments)}
                  </div>
                </div>
                <div className="rounded-lg bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 p-2">
                  <div className="text-[10px] text-teal-800 dark:text-teal-300">المبلغ الواجب تقسيطه</div>
                  <div className="font-extrabold text-teal-900 dark:text-teal-100 tabular-nums">
                    {formatMoney(invTotals.financedAmount)}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Smart Generator for Remaining Unpaid Installments */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-extrabold text-xs text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <Wand2 className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                <span>إعادة توزيع الأقساط المتبقية غير المدفوعة (زيادة/إنقاص العدد أو القيمة)</span>
              </div>
              <div className="text-[11px] font-bold text-teal-700 dark:text-teal-400 tabular-nums">
                الرصيد القابل للتوزيع: {formatMoney(remainingPoolForUnpaid)}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
              <div>
                <label className="block mb-1 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  عدد الأقساط المتبقية
                </label>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setGenCount((c) => Math.max(0, c - 1))}
                    className="p-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100"
                    title="إنقاص عدد الأقساط"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <input
                    type="number"
                    min="0"
                    max="120"
                    value={genCount}
                    onChange={(e) => setGenCount(Math.max(0, Math.min(120, parseInt(e.target.value, 10) || 0)))}
                    className="flex-1 min-w-0 text-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs font-extrabold tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={() => setGenCount((c) => Math.min(120, c + 1))}
                    className="p-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100"
                    title="زيادة عدد الأقساط"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div>
                <label className="block mb-1 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  قيمة القسط غير المدفوع
                </label>
                <div className="flex gap-1">
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={genAmount}
                    onChange={(e) => setGenAmount(e.target.value)}
                    placeholder="0.000"
                    className="flex-1 min-w-0 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-bold tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={handleAutoCalcGenAmount}
                    className="px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[10px] font-bold hover:bg-slate-100 whitespace-nowrap"
                    title="توزيع متساوٍ تلقائي"
                  >
                    تقسيم تلقائي
                  </button>
                </div>
              </div>

              <div>
                <label className="block mb-1 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  تاريخ أول قسط متبقٍ
                </label>
                <input
                  type="date"
                  value={genStartDate}
                  onChange={(e) => setGenStartDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs tabular-nums"
                />
              </div>

              <button
                type="button"
                onClick={handleRegenerateRemaining}
                className="w-full py-2 px-3 rounded-lg bg-slate-900 dark:bg-teal-700 text-white text-xs font-bold hover:bg-slate-800 dark:hover:bg-teal-800 inline-flex items-center justify-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>توليد الأقساط المتبقية</span>
              </button>
            </div>
            <p className="text-[11px] text-slate-500">
              الأقساط المدفوعة بالكامل أو جزئياً تبقى ثابتة ومحمية تماماً. عند التوليد، يتحمل القسط الأخير أي عجز أو زيادة لضمان مطابقة المجموع للمبلغ المقسّط بدقة.
            </p>
          </div>

          {/* Schedule Table Editor */}
          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
            <table className="w-full text-xs">
              <thead className="bg-slate-900 text-white">
                <tr>
                  <th className="py-2 px-3 text-right w-24">مسلسل</th>
                  <th className="py-2 px-3 text-right w-40">تاريخ الاستحقاق</th>
                  <th className="py-2 px-3 text-right w-36">قيمة القسط</th>
                  <th className="py-2 px-3 text-right w-28">المدفوع</th>
                  <th className="py-2 px-3 text-right">الحالة والحماية</th>
                  <th className="py-2 px-2 text-center w-14">حذف</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900">
                {rows.map((row, idx) => {
                  const fullyPaid = isInstallmentFullyPaid(row);
                  const hasPay = hasInstallmentPayments(row);
                  return (
                    <tr
                      key={`${hasPay ? row.payments?.[0]?.id || row.number : 'new'}-${idx}`}
                      className={
                        fullyPaid
                          ? 'bg-emerald-50/50 dark:bg-emerald-950/20'
                          : hasPay
                          ? 'bg-sky-50/50 dark:bg-sky-950/20'
                          : ''
                      }
                    >
                      <td className="py-2 px-3 font-extrabold whitespace-nowrap tabular-nums">
                        قسط {idx + 1} من {rows.length}
                      </td>
                      <td className="py-1.5 px-3">
                        <input
                          type="date"
                          disabled={fullyPaid}
                          value={row.dueDate}
                          onChange={(e) => handleUpdateRow(idx, { dueDate: e.target.value })}
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs tabular-nums disabled:opacity-60 disabled:cursor-not-allowed"
                        />
                      </td>
                      <td className="py-1.5 px-3">
                        <input
                          type="number"
                          min={hasPay ? row.paidAmount : 0.001}
                          step="any"
                          disabled={fullyPaid}
                          value={row.amount}
                          onChange={(e) =>
                            handleUpdateRow(idx, {
                              amount: parseFloat(e.target.value) || 0,
                            })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs font-extrabold tabular-nums disabled:opacity-60 disabled:cursor-not-allowed"
                        />
                      </td>
                      <td className="py-2 px-3 font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                        {formatMoney(row.paidAmount)}
                      </td>
                      <td className="py-2 px-3">
                        {fullyPaid ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                            <Lock className="w-3 h-3" />
                            <span>مدفوع بالكامل — مقفل</span>
                          </span>
                        ) : hasPay ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300">
                            <Lock className="w-3 h-3" />
                            <span>مدفوع جزئياً (الحد الأدنى {formatMoney(row.paidAmount)})</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                            قابل للتعديل
                          </span>
                        )}
                      </td>
                      <td className="py-1.5 px-2 text-center">
                        <button
                          type="button"
                          disabled={hasPay}
                          onClick={() => handleDeleteRow(idx)}
                          className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-30 disabled:cursor-not-allowed"
                          title={hasPay ? 'لا يمكن حذف قسط به دفعات مسجلة' : 'حذف القسط'}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="bg-slate-100 dark:bg-slate-800/80 font-extrabold text-xs border-t-2 border-slate-300 dark:border-slate-700">
                <tr>
                  <td colSpan={2} className="py-2.5 px-3">
                    المجموع الحالي ({rows.length} قسط) مقابل المطلوب تقسيطه
                  </td>
                  <td className="py-2.5 px-3 tabular-nums">
                    <div>{formatMoney(currentScheduleSum)}</div>
                    <div className="text-[10px] text-slate-500 font-semibold">
                      المطلوب: {formatMoney(invTotals.financedAmount)}
                    </div>
                  </td>
                  <td colSpan={3} className="py-2.5 px-3">
                    {Math.abs(scheduleDiff) <= 0.001 ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="w-4 h-4" />
                        <span>مطابق تماماً للمبلغ المقسّط</span>
                      </span>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-400">
                          <AlertTriangle className="w-4 h-4" />
                          <span>
                            {scheduleDiff > 0
                              ? `زيادة: ${formatMoney(scheduleDiff)}`
                              : `عجز: ${formatMoney(Math.abs(scheduleDiff))}`}
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={handleAutoBalanceLastUnpaid}
                          className="px-2.5 py-1 rounded-lg bg-amber-600 text-white text-[11px] font-bold hover:bg-amber-700"
                        >
                          ضبط الفرق في آخر قسط غير مدفوع
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          <button
            type="button"
            onClick={handleAddUnpaidRow}
            className="w-full py-2 rounded-xl border border-dashed border-teal-500 text-teal-700 dark:text-teal-300 text-xs font-bold hover:bg-teal-50/50 dark:hover:bg-teal-950/30 inline-flex items-center justify-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة قسط متبقٍ جديد</span>
          </button>
        </div>

        {/* Footer Actions */}
        <div className="px-4 sm:px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11px] text-slate-500">
            لا يتم المساس بأي قسط مدفوع أو سند قبض صادر مسبقاً عند حفظ التعديلات.
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              إلغاء
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={Math.abs(scheduleDiff) > 0.001}
              className="px-5 py-2 rounded-xl bg-teal-700 text-white text-xs font-extrabold hover:bg-teal-800 disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5"
            >
              <Save className="w-4 h-4" />
              <span>
                {editMode === 'invoice' && isStandalone
                  ? 'حفظ تعديلات الفاتورة والجدول'
                  : 'حفظ تعديلات جدول الأقساط'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
