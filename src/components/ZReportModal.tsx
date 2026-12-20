import React, { useEffect, useMemo, useState } from 'react';
import { Lock, Printer, X } from 'lucide-react';
import { usePos } from '../context/PosContext';
import { Shift } from '../types/pos';
import { formatDateTimeEn, formatTimeEn } from '../utils/formatters';
import { classifyPaymentMethodType } from '../utils/accountingEngine';
import { isOnlineInvoicePaid } from '../utils/storeHelpers';
import { CompanyDocumentHeader } from './CompanyDocumentHeader';
import { printDocument } from '../utils/print';

interface ZReportModalProps {
  shift: Shift;
  mode: 'view' | 'close';
  onClose: () => void;
  onShiftClosed?: () => void;
}

export const ZReportModal: React.FC<ZReportModalProps> = ({ shift, mode, onClose, onShiftClosed }) => {
  const { currentTenant, branches, invoices, paymentMethods, expenses, formatMoney, closeShift } = usePos();
  const [closingCashInput, setClosingCashInput] = useState(
    String(shift.expectedCash.toFixed(currentTenant.settings.decimals))
  );
  const [closingBusy, setClosingBusy] = useState(false);

  // Keep closing cash input synced whenever expectedCash changes (e.g. after recording POS shift expenses)
  useEffect(() => {
    setClosingCashInput(String(shift.expectedCash.toFixed(currentTenant.settings.decimals)));
  }, [shift.id, shift.expectedCash, mode, currentTenant.settings.decimals]);

  const branch = branches.find((b) => b.id === shift.branchId);

  const zStats = useMemo(() => {
    const shiftInvoices = invoices.filter(
      (i) => i.shiftId === shift.id && i.branchId === shift.branchId && i.status === 'completed'
    );
    const saleInvoices = shiftInvoices.filter((i) => i.type === 'sale');
    const financialSaleInvoices = saleInvoices.filter(isOnlineInvoicePaid);
    const returnInvoices = shiftInvoices.filter((i) => i.type === 'return');
    const financialInvoices = [...financialSaleInvoices, ...returnInvoices];

    const grossSales = financialSaleInvoices.reduce((s, i) => s + i.subtotal, 0);
    const totalDiscounts = financialSaleInvoices.reduce((s, i) => s + i.discount, 0);
    const totalTax = financialSaleInvoices.reduce((s, i) => s + i.tax, 0);
    const netSales = financialSaleInvoices.reduce((s, i) => s + i.netTotal, 0);
    const totalReturns = returnInvoices.reduce((s, i) => s + i.netTotal, 0);
    const netAfterReturns = netSales - totalReturns;
    const avgTicket = financialSaleInvoices.length > 0 ? netSales / financialSaleInvoices.length : 0;

    // Payment method breakdown (only financially realized/paid invoices)
    const pmMap = new Map<string, { name: string; sales: number; returns: number; count: number }>();
    for (const pm of paymentMethods) {
      pmMap.set(pm.id, { name: pm.name, sales: 0, returns: 0, count: 0 });
    }
    for (const inv of financialInvoices) {
      for (const p of inv.payments) {
        const entry = pmMap.get(p.paymentMethodId) || { name: p.methodName, sales: 0, returns: 0, count: 0 };
        if (inv.type === 'sale') entry.sales += p.amount;
        else entry.returns += p.amount;
        entry.count += 1;
        pmMap.set(p.paymentMethodId, entry);
      }
    }

    const shiftExpenses = expenses.filter((e) => e.shiftId === shift.id && e.branchId === shift.branchId);
    const shiftExpensesTotal = shiftExpenses.reduce((s, e) => s + e.amount, 0);
    const cashSales = Array.from(pmMap.entries())
      .filter(([pmId, v]) => classifyPaymentMethodType(pmId, v.name, paymentMethods) === 'cash')
      .reduce((s, [, v]) => s + v.sales - v.returns, 0);
    const creditSales = Array.from(pmMap.entries())
      .filter(([pmId, v]) => classifyPaymentMethodType(pmId, v.name, paymentMethods) === 'credit')
      .reduce((s, [, v]) => s + v.sales - v.returns, 0);
    const underCollectionSales = Array.from(pmMap.entries())
      .filter(([pmId, v]) => classifyPaymentMethodType(pmId, v.name, paymentMethods) === 'under_collection')
      .reduce((s, [, v]) => s + v.sales - v.returns, 0);

    // Online store orders breakdown by payment status and method (all appear; only paid counted financially)
    const onlineInvoices = saleInvoices.filter((i) => i.isOnlineOrder);
    const onlineTotal = onlineInvoices.reduce((s, i) => s + i.netTotal, 0);
    const onlinePaidTotal = onlineInvoices
      .filter((i) => i.onlinePaymentStatus === 'paid')
      .reduce((s, i) => s + i.netTotal, 0);
    const onlineUnpaidTotal = onlineTotal - onlinePaidTotal;
    const onlineByStatus: Record<'paid' | 'pending' | 'cod', { count: number; total: number }> = {
      paid: { count: 0, total: 0 },
      pending: { count: 0, total: 0 },
      cod: { count: 0, total: 0 },
    };
    const onlineByMethod = new Map<string, { name: string; count: number; total: number }>();
    for (const inv of onlineInvoices) {
      const st = inv.onlinePaymentStatus || 'cod';
      onlineByStatus[st].count += 1;
      onlineByStatus[st].total += inv.netTotal;
      const mKey = inv.onlinePaymentMethod || inv.payments[0]?.methodName || 'أونلاين';
      const entry = onlineByMethod.get(mKey) || { name: mKey, count: 0, total: 0 };
      entry.count += 1;
      entry.total += inv.netTotal;
      onlineByMethod.set(mKey, entry);
    }

    return {
      saleCount: financialSaleInvoices.length,
      returnCount: returnInvoices.length,
      grossSales,
      totalDiscounts,
      totalTax,
      netSales,
      totalReturns,
      netAfterReturns,
      avgTicket,
      cashSales,
      creditSales,
      underCollectionSales,
      shiftExpenses,
      shiftExpensesTotal,
      paymentBreakdown: Array.from(pmMap.values()).filter((v) => v.count > 0 || v.sales > 0),
      onlineCount: onlineInvoices.length,
      onlineTotal,
      onlinePaidTotal,
      onlineUnpaidTotal,
      onlineInvoices,
      onlineByStatus,
      onlineByMethod: Array.from(onlineByMethod.values()),
    };
  }, [expenses, invoices, paymentMethods, shift.branchId, shift.id]);

  const parsedClosingCash = parseFloat(closingCashInput) || 0;
  const variance =
    mode === 'close'
      ? parsedClosingCash - shift.expectedCash
      : shift.closingCash !== null
      ? shift.closingCash - shift.expectedCash
      : 0;

  const handleConfirmClose = async (e: React.FormEvent) => {
    e.preventDefault();
    setClosingBusy(true);
    const ok = await closeShift(shift.id, parsedClosingCash);
    setClosingBusy(false);
    if (ok) {
      onShiftClosed?.();
      onClose();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-2.5 sm:p-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-2xl max-h-[92dvh] flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between no-print">
          <div>
            <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">
              {mode === 'close' ? 'إغلاق الوردية وإصدار تقرير Z-Report' : 'تقرير تفصيلي للوردية (Z-Report)'}
            </h3>
            <div className="text-xs text-slate-500 mt-0.5">
              {branch?.name} · الكاشير: {shift.userName} · مرجع: {shift.id}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 text-xs">
          <div className="bg-white rounded-xl border border-slate-200 p-3 text-slate-900">
            <CompanyDocumentHeader
              tenant={currentTenant}
              compact
              branchLine={branch?.name}
              subtitle="تقرير Z-Report للوردية"
            />
          </div>

          {/* Z-Report Header Card */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
            <div>
              <div className="text-slate-500">الشركة / الفرع</div>
              <div className="font-bold mt-0.5">{currentTenant.name}</div>
              <div className="text-[11px] text-slate-500">{branch?.name}</div>
            </div>
            <div>
              <div className="text-slate-500">الكاشير</div>
              <div className="font-bold mt-0.5">{shift.userName}</div>
              <div className="text-[11px] text-slate-500">
                الحالة: {shift.status === 'open' ? 'مفتوحة' : 'مغلقة'}
              </div>
            </div>
            <div>
              <div className="text-slate-500">وقت الفتح</div>
              <div className="font-bold tabular-nums mt-0.5">
                {formatDateTimeEn(shift.openedAt)}
              </div>
            </div>
            <div>
              <div className="text-slate-500">وقت الإغلاق</div>
              <div className="font-bold tabular-nums mt-0.5">
                {shift.closedAt ? formatDateTimeEn(shift.closedAt) : 'جارية حتى الآن'}
              </div>
            </div>
          </div>

          {/* Section 1: Sales & Tax Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2">
              <h4 className="font-bold text-sm text-slate-900 dark:text-slate-100 pb-2 border-b border-slate-100 dark:border-slate-800">
                ملخص المبيعات والضرائب
              </h4>
              <div className="flex justify-between">
                <span className="text-slate-500">إجمالي المبيعات ({zStats.saleCount} فاتورة)</span>
                <span className="tabular-nums font-semibold">{formatMoney(zStats.grossSales)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">الخصومات الممنوحة</span>
                <span className="tabular-nums text-amber-700 dark:text-amber-400">-{formatMoney(zStats.totalDiscounts)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">الضريبة المحصلة</span>
                <span className="tabular-nums">{formatMoney(zStats.totalTax)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">المرتجعات ({zStats.returnCount} فاتورة)</span>
                <span className="tabular-nums text-rose-600">-{formatMoney(zStats.totalReturns)}</span>
              </div>
              <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-800 font-bold text-sm">
                <span>صافي المبيعات الفعلي</span>
                <span className="tabular-nums text-teal-700 dark:text-teal-400">{formatMoney(zStats.netAfterReturns)}</span>
              </div>
              <div className="flex justify-between text-[11px] text-slate-500">
                <span>متوسط قيمة الفاتورة</span>
                <span className="tabular-nums">{formatMoney(zStats.avgTicket)}</span>
              </div>
            </div>

            {/* Section 2: Cash Drawer Reconciliation */}
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2">
              <h4 className="font-bold text-sm text-slate-900 dark:text-slate-100 pb-2 border-b border-slate-100 dark:border-slate-800">
                جرد الصندوق النقدي (Cash Drawer)
              </h4>
              <div className="flex justify-between">
                <span className="text-slate-500">الرصيد الافتتاحي</span>
                <span className="tabular-nums font-semibold">{formatMoney(shift.openingCash)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">صافي المبيعات النقدية (بالدرج)</span>
                <span className="tabular-nums text-emerald-700 dark:text-emerald-400">+{formatMoney(zStats.cashSales)}</span>
              </div>
              {zStats.underCollectionSales !== 0 && (
                <div className="flex justify-between">
                  <span className="text-slate-500">نقدية تحت التحصيل (خارج الدرج)</span>
                  <span className="tabular-nums text-sky-700 dark:text-sky-400">{formatMoney(zStats.underCollectionSales)}</span>
                </div>
              )}
              {zStats.creditSales !== 0 && (
                <div className="flex justify-between">
                  <span className="text-slate-500">مبيعات آجلة — ذمم (خارج الدرج)</span>
                  <span className="tabular-nums text-amber-700 dark:text-amber-400">{formatMoney(zStats.creditSales)}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-slate-500">مصروفات الوردية ({zStats.shiftExpenses.length})</span>
                <span className="tabular-nums text-rose-600">-{formatMoney(shift.totalExpenses)}</span>
              </div>
              <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-800 font-bold text-sm">
                <span>النقدية المتوقعة بالدرج</span>
                <span className="tabular-nums">{formatMoney(shift.expectedCash)}</span>
              </div>
              <div className="text-[11px] text-slate-400">
                المعادلة: الافتتاحي + صافي المبيعات النقدية − المصروفات
              </div>
              {(mode === 'close' || shift.closingCash !== null) && (
                <>
                  <div className="flex justify-between pt-1">
                    <span className="text-slate-500">النقدية الفعلية المعدودة</span>
                    <span className="tabular-nums font-bold">
                      {formatMoney(mode === 'close' ? parsedClosingCash : shift.closingCash || 0)}
                    </span>
                  </div>
                  <div className="flex justify-between font-bold">
                    <span>الفارق (العجز / الزيادة)</span>
                    <span
                      className={`tabular-nums ${
                        Math.abs(variance) < 0.001
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : variance < 0
                          ? 'text-rose-600'
                          : 'text-amber-600'
                      }`}
                    >
                      {variance > 0 ? '+' : ''}
                      {formatMoney(variance)}
                    </span>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Section 3: Payment Methods Breakdown */}
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 font-bold">
              تفاصيل التحصيل حسب طريقة الدفع
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-right">
                <thead className="text-slate-500 border-b border-slate-100 dark:border-slate-800">
                  <tr>
                    <th className="py-2 px-4 whitespace-nowrap">طريقة الدفع</th>
                    <th className="py-2 px-4 whitespace-nowrap">عدد العمليات</th>
                    <th className="py-2 px-4 whitespace-nowrap">المتحصلات</th>
                    <th className="py-2 px-4 whitespace-nowrap">المرتجعات</th>
                    <th className="py-2 px-4 whitespace-nowrap">الصافي</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {zStats.paymentBreakdown.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-4 text-center text-slate-400">
                        لا توجد مدفوعات مسجلة في هذه الوردية بعد.
                      </td>
                    </tr>
                  ) : (
                    zStats.paymentBreakdown.map((pm) => (
                      <tr key={pm.name}>
                        <td className="py-2 px-4 font-semibold whitespace-nowrap">{pm.name}</td>
                        <td className="py-2 px-4 tabular-nums">{pm.count}</td>
                        <td className="py-2 px-4 tabular-nums whitespace-nowrap">{formatMoney(pm.sales)}</td>
                        <td className="py-2 px-4 tabular-nums text-rose-600 whitespace-nowrap">{formatMoney(pm.returns)}</td>
                        <td className="py-2 px-4 tabular-nums font-bold whitespace-nowrap">{formatMoney(pm.sales - pm.returns)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Section 3b: Online Store Orders Breakdown */}
          <div className="border border-teal-200 dark:border-teal-900 rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 bg-teal-50/70 dark:bg-teal-950/40 border-b border-teal-200 dark:border-teal-900 font-bold flex flex-wrap items-center justify-between gap-2">
              <span>طلبات أونلاين (المتجر الإلكتروني) — {zStats.onlineCount} طلب</span>
              <div className="flex items-center gap-3 text-[11px]">
                <span className="text-emerald-700 dark:text-emerald-400 tabular-nums">محتسب مالياً: {formatMoney(zStats.onlinePaidTotal)}</span>
                {zStats.onlineUnpaidTotal > 0 && (
                  <span className="text-amber-700 dark:text-amber-400 tabular-nums">غير محتسب (بانتظار الدفع): {formatMoney(zStats.onlineUnpaidTotal)}</span>
                )}
              </div>
            </div>
            <div className="p-3.5 space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <div className="font-bold text-slate-700 dark:text-slate-300">حسب حالة الدفع</div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">مدفوع — محتسب مالياً ({zStats.onlineByStatus.paid.count})</span>
                    <span className="tabular-nums font-bold text-emerald-700">{formatMoney(zStats.onlineByStatus.paid.total)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">عند الاستلام — غير محتسب بعد ({zStats.onlineByStatus.cod.count})</span>
                    <span className="tabular-nums font-bold text-amber-700">{formatMoney(zStats.onlineByStatus.cod.total)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">بانتظار الدفع — غير محتسب بعد ({zStats.onlineByStatus.pending.count})</span>
                    <span className="tabular-nums font-bold text-slate-700 dark:text-slate-200">{formatMoney(zStats.onlineByStatus.pending.total)}</span>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <div className="font-bold text-slate-700 dark:text-slate-300">حسب طريقة الدفع</div>
                  {zStats.onlineByMethod.length === 0 ? (
                    <div className="text-slate-400">لا توجد طلبات أونلاين مرتبطة بهذه الوردية.</div>
                  ) : (
                    zStats.onlineByMethod.map((m) => (
                      <div key={m.name} className="flex justify-between">
                        <span className="text-slate-500">{m.name} ({m.count})</span>
                        <span className="tabular-nums font-bold">{formatMoney(m.total)}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
              {zStats.onlineInvoices.length > 0 && (
                <div className="border-t border-teal-100 dark:border-teal-900/60 pt-2.5 divide-y divide-slate-100 dark:divide-slate-800 max-h-36 overflow-y-auto">
                  {zStats.onlineInvoices.map((inv) => {
                    const paid = inv.onlinePaymentStatus === 'paid';
                    return (
                      <div key={inv.id} className="py-1.5 flex items-center justify-between gap-2 text-[11px]">
                        <div className="min-w-0 truncate">
                          <strong className="font-mono text-teal-700 dark:text-teal-400">{inv.onlineOrderNumber || inv.invoiceNumber}</strong>
                          <span className="text-slate-500"> · {inv.onlinePaymentMethod || 'أونلاين'}</span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className={`px-2 py-0.5 rounded font-bold ${paid ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                            {paid ? 'محتسب مالياً' : 'غير محتسب حتى الدفع'}
                          </span>
                          <span className="tabular-nums font-bold">{formatMoney(inv.netTotal)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Section 4: Shift Expenses & Timeline */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-2">
              <div className="flex items-center justify-between font-bold">
                <span>مصروفات الوردية ({zStats.shiftExpenses.length})</span>
                <span className="tabular-nums text-rose-600">{formatMoney(zStats.shiftExpensesTotal)}</span>
              </div>
              {zStats.shiftExpenses.length === 0 ? (
                <div className="text-slate-400">لا توجد مصروفات مسجلة.</div>
              ) : (
                <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                  {zStats.shiftExpenses.map((ex) => (
                    <div key={ex.id} className="py-1.5 flex justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold truncate">{ex.category} — {ex.description}</div>
                        <div className="text-[10px] text-slate-400 tabular-nums">
                          {formatTimeEn(ex.createdAt)} · {ex.userName}
                        </div>
                      </div>
                      <span className="tabular-nums font-semibold text-rose-600 shrink-0">{formatMoney(ex.amount)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-2">
              <div className="font-bold">سجل أحداث الوردية ({shift.events.length})</div>
              <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                {shift.events.map((ev) => (
                  <div key={ev.id} className="py-1.5 flex justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate">{ev.description}</div>
                      <div className="text-[10px] text-slate-400 tabular-nums">
                        {formatTimeEn(ev.createdAt)}
                      </div>
                    </div>
                    <span className="tabular-nums font-semibold shrink-0">{formatMoney(ev.amount)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Close Shift Form */}
          {mode === 'close' && shift.status === 'open' && (
            <form onSubmit={handleConfirmClose} className="p-4 rounded-xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 space-y-3 no-print">
              <div className="font-bold text-rose-800 dark:text-rose-300">
                تأكيد الإغلاق النهائي للوردية (لا يمكن تعديل الوردية أو فواتيرها بعد الإغلاق)
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex-1 min-w-[160px] w-full sm:w-auto">
                  <label className="block mb-1 font-semibold text-slate-700 dark:text-slate-300">
                    النقدية الفعلية المعدودة في الصندوق ({currentTenant.settings.currency})
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={closingCashInput}
                    onChange={(e) => setClosingCashInput(e.target.value)}
                    required
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-bold tabular-nums"
                  />
                </div>
                <button
                  type="submit"
                  disabled={closingBusy}
                  className="px-5 py-2.5 rounded-lg bg-rose-600 text-white font-bold hover:bg-rose-700 flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Lock className="w-4 h-4" />
                  <span>إغلاق الوردية نهائياً</span>
                </button>
              </div>
            </form>
          )}
        </div>

        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between no-print">
          <button
            type="button"
            onClick={() => printDocument()}
            className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>طباعة Z-Report</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-700 text-white text-xs font-semibold"
          >
            إغلاق النافذة
          </button>
        </div>
      </div>
    </div>
  );
};
