import React, { useEffect, useMemo, useState } from 'react';
import { Lock, Printer, X } from 'lucide-react';
import { usePos } from '../context/PosContext';
import { getPendingSyncItems } from '../services/syncEngine';
import { Shift } from '../types/pos';
import { formatDateTimeEn, formatTimeEn } from '../utils/formatters';
import { getShiftCloseBlockers } from '../utils/driverHelpers';
import { evaluateShiftCloseSyncGuard } from '../utils/syncUiHelpers';
import { computeShiftZReportStats } from '../utils/zReportStats';
import { CompanyDocumentHeader } from './CompanyDocumentHeader';
import { ShiftCloseSyncGuardModal } from './ShiftCloseSyncGuardModal';
import { ZReportPrintPreviewModal } from './ZReportPrintPreviewModal';

interface ZReportModalProps {
  shift: Shift;
  mode: 'view' | 'close';
  onClose: () => void;
  onShiftClosed?: (closedShift: Shift) => void;
}

export const ZReportModal: React.FC<ZReportModalProps> = ({ shift, mode, onClose, onShiftClosed }) => {
  const {
    currentTenant,
    branches,
    invoices,
    storeOrders,
    paymentMethods,
    expenses,
    formatMoney,
    closeShift,
    isOnline,
    isSyncing,
    triggerManualSync,
    refreshSyncQueueState,
  } = usePos();
  const [closingCashInput, setClosingCashInput] = useState(
    String(shift.expectedCash.toFixed(currentTenant.settings.decimals))
  );
  const [closingBusy, setClosingBusy] = useState(false);
  const [showPrintPreview, setShowPrintPreview] = useState(false);
  const [closedSnapshot, setClosedSnapshot] = useState<Shift | null>(null);
  const [syncGuardState, setSyncGuardState] = useState<{
    open: boolean;
    pendingCount: number;
    error: string | null;
  } | null>(null);

  // Keep closing cash input synced whenever expectedCash changes (e.g. after recording POS shift expenses)
  useEffect(() => {
    setClosingCashInput(String(shift.expectedCash.toFixed(currentTenant.settings.decimals)));
  }, [shift.id, shift.expectedCash, mode, currentTenant.settings.decimals]);

  const branch = branches.find((b) => b.id === shift.branchId);

  const zStats = useMemo(
    () =>
      computeShiftZReportStats(
        shift.id,
        shift.branchId,
        invoices,
        paymentMethods,
        expenses,
        currentTenant.settings,
        storeOrders
      ),
    [currentTenant.settings, expenses, invoices, paymentMethods, shift.branchId, shift.id, storeOrders]
  );

  const hasEnteredActualCash = closingCashInput.trim() !== '';
  const parsedClosingCash = hasEnteredActualCash ? parseFloat(closingCashInput) || 0 : 0;
  const effectiveActualCash =
    shift.status === 'open'
      ? hasEnteredActualCash
        ? parsedClosingCash
        : null
      : shift.closingCash;
  const variance =
    effectiveActualCash !== null ? effectiveActualCash - shift.expectedCash : 0;

  const closeBlockers = useMemo(
    () =>
      getShiftCloseBlockers(
        shift.branchId,
        shift.id,
        storeOrders,
        invoices,
        currentTenant.settings.decimals
      ),
    [currentTenant.settings.decimals, invoices, shift.branchId, shift.id, storeOrders]
  );

  const executeShiftClose = async () => {
    setClosingBusy(true);
    const ok = await closeShift(shift.id, parsedClosingCash);
    setClosingBusy(false);
    if (ok) {
      const snapshot: Shift = {
        ...shift,
        status: 'closed',
        closingCash: parsedClosingCash,
        closedAt: new Date().toISOString(),
      };
      if (onShiftClosed) {
        onShiftClosed(snapshot);
      } else {
        setClosedSnapshot(snapshot);
        setShowPrintPreview(true);
      }
    }
  };

  const handleConfirmClose = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!closeBlockers.canClose) return;
    await refreshSyncQueueState();
    const pendingItems = await getPendingSyncItems(currentTenant.id);
    const guard = evaluateShiftCloseSyncGuard(pendingItems);
    if (!guard.canClose) {
      setSyncGuardState({
        open: true,
        pendingCount: guard.pendingCount,
        error: null,
      });
      return;
    }
    await executeShiftClose();
  };

  const handleGuardSyncAndProceed = async () => {
    const syncRes = await triggerManualSync({ bypassDebounce: true });
    const remaining = await getPendingSyncItems(currentTenant.id);
    const guard = evaluateShiftCloseSyncGuard(remaining);
    if (!syncRes.ok || !guard.canClose) {
      setSyncGuardState({
        open: true,
        pendingCount: guard.pendingCount || syncRes.pendingCount || 1,
        error:
          syncRes.errorMessage ||
          'تعذر إتمام مزامنة العمليات المعلّقة. يرجى المحاولة مرة أخرى قبل إغلاق الوردية.',
      });
      return;
    }
    setSyncGuardState(null);
    await executeShiftClose();
  };

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-2.5 sm:p-4 ${
        showPrintPreview ? 'print:bg-transparent print:p-0 print:static print:block' : ''
      }`}
    >
      <div
        className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-2xl max-h-[92dvh] flex flex-col overflow-hidden ${
          showPrintPreview ? 'no-print print:hidden' : ''
        }`}
      >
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

          {/* Section 1: Sales Summary & Cash Drawer */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2">
              <h4 className="font-bold text-sm text-slate-900 dark:text-slate-100 pb-2 border-b border-slate-100 dark:border-slate-800">
                {zStats.showTax ? 'ملخص المبيعات والضرائب' : 'ملخص المبيعات'}
              </h4>
              <div className="flex justify-between">
                <span className="text-slate-500">إجمالي المبيعات ({zStats.saleCount} فاتورة)</span>
                <span className="tabular-nums font-semibold">{formatMoney(zStats.grossSales)}</span>
              </div>
              {zStats.totalDiscounts > 0.0001 && (
                <div className="flex justify-between">
                  <span className="text-slate-500">الخصومات الممنوحة</span>
                  <span className="tabular-nums text-amber-700 dark:text-amber-400">-{formatMoney(zStats.totalDiscounts)}</span>
                </div>
              )}
              {zStats.showTax && (
                <div className="flex justify-between">
                  <span className="text-slate-500">الضريبة المحصلة</span>
                  <span className="tabular-nums">{formatMoney(zStats.totalTax)}</span>
                </div>
              )}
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

            {/* Section 2: Cash Drawer Reconciliation + Live Actual Cash Input */}
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2">
              <h4 className="font-bold text-sm text-slate-900 dark:text-slate-100 pb-2 border-b border-slate-100 dark:border-slate-800">
                جرد الصندوق النقدي (Cash Drawer)
              </h4>
              <div className="flex justify-between">
                <span className="text-slate-500">الرصيد الافتتاحي</span>
                <span className="tabular-nums font-semibold">{formatMoney(shift.openingCash)}</span>
              </div>
              {(Math.abs(zStats.cashSales) > 0.0001 || zStats.paymentBreakdown.some((p) => p.methodType === 'cash')) && (
                <div className="flex justify-between">
                  <span className="text-slate-500">صافي المبيعات النقدية (بالدرج)</span>
                  <span className="tabular-nums text-emerald-700 dark:text-emerald-400">+{formatMoney(zStats.cashSales)}</span>
                </div>
              )}
              {zStats.bankSales !== 0 && (
                <div className="flex justify-between">
                  <span className="text-slate-500">مبيعات شبكة / بنك (خارج الدرج)</span>
                  <span className="tabular-nums text-indigo-700 dark:text-indigo-400">{formatMoney(zStats.bankSales)}</span>
                </div>
              )}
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

              {shift.status === 'open' && !closedSnapshot && (
                <div className="pt-2 border-t border-dashed border-slate-200 dark:border-slate-700 space-y-1.5 no-print">
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300">
                    القيمة الفعلية الموجودة بالدرج ({currentTenant.settings.currency})
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={closingCashInput}
                    onChange={(e) => setClosingCashInput(e.target.value)}
                    placeholder={shift.expectedCash.toFixed(currentTenant.settings.decimals)}
                    className="w-full rounded-lg border border-teal-300 dark:border-teal-800 bg-white dark:bg-slate-950 px-3 py-1.5 text-sm font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/30"
                  />
                </div>
              )}

              {effectiveActualCash !== null && (
                <div className="space-y-1 pt-1">
                  <div className="flex justify-between">
                    <span className="text-slate-500">النقدية الفعلية بالدرج</span>
                    <span className="tabular-nums font-bold">{formatMoney(effectiveActualCash)}</span>
                  </div>
                  <div
                    className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg font-extrabold ${
                      Math.abs(variance) < 0.001
                        ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                        : variance < 0
                        ? 'bg-rose-50 text-rose-800 dark:bg-rose-950/40 dark:text-rose-300'
                        : 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                    }`}
                  >
                    <span>
                      {Math.abs(variance) < 0.001
                        ? 'الحالة: متطابق'
                        : variance < 0
                        ? 'الفارق: عجز في الدرج'
                        : 'الفارق: زيادة في الدرج'}
                    </span>
                    <span className="tabular-nums">
                      {variance > 0 ? '+' : ''}
                      {formatMoney(variance)}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Section 2b: Sales Breakdown by Invoice Type (Multi-Invoice System + Installments + Online) */}
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 font-bold flex flex-wrap items-center justify-between gap-2">
              <span>تفصيل المبيعات حسب نوع الفاتورة (نظام الفواتير المتعدد)</span>
              <span className="text-[11px] font-semibold text-slate-500">مفصولة دون دمج</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-right">
                <thead className="text-slate-500 border-b border-slate-100 dark:border-slate-800">
                  <tr>
                    <th className="py-2 px-4 whitespace-nowrap">نوع الفاتورة</th>
                    <th className="py-2 px-3 whitespace-nowrap text-center">مبيعات / مرتجعات</th>
                    <th className="py-2 px-3 whitespace-nowrap">الإجمالي</th>
                    <th className="py-2 px-3 whitespace-nowrap">المرتجعات</th>
                    <th className="py-2 px-3 whitespace-nowrap">الصافي</th>
                    <th className="py-2 px-3 whitespace-nowrap">أثر الصندوق</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {zStats.invoiceTypeBreakdown.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-4 text-center text-slate-400">
                        لا توجد فواتير مسجلة في هذه الوردية بعد.
                      </td>
                    </tr>
                  ) : (
                    zStats.invoiceTypeBreakdown.map((row) => (
                      <tr key={row.key}>
                        <td className="py-2 px-4">
                          <div className="font-bold text-slate-900 dark:text-slate-100">{row.label}</div>
                          <div className="text-[10px] text-slate-500">{row.subtitle}</div>
                        </td>
                        <td className="py-2 px-3 text-center tabular-nums whitespace-nowrap">
                          {row.saleCount} / {row.returnCount}
                        </td>
                        <td className="py-2 px-3 tabular-nums whitespace-nowrap">{formatMoney(row.salesTotal)}</td>
                        <td className="py-2 px-3 tabular-nums text-rose-600 whitespace-nowrap">{formatMoney(row.returnsTotal)}</td>
                        <td className="py-2 px-3 tabular-nums font-bold whitespace-nowrap">{formatMoney(row.netTotal)}</td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                              row.affectsDrawer === 'outside'
                                ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                : 'bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300'
                            }`}
                          >
                            {row.drawerLabel}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                <tfoot className="bg-slate-50/80 dark:bg-slate-950/40 border-t border-slate-200 dark:border-slate-800 font-extrabold">
                  <tr>
                    <td className="py-2 px-4">الإجمالي الكلي المحقق</td>
                    <td className="py-2 px-3 text-center tabular-nums">{zStats.saleCount} / {zStats.returnCount}</td>
                    <td className="py-2 px-3 tabular-nums">{formatMoney(zStats.netSales)}</td>
                    <td className="py-2 px-3 tabular-nums text-rose-600">{formatMoney(zStats.totalReturns)}</td>
                    <td className="py-2 px-3 tabular-nums text-teal-700 dark:text-teal-400">{formatMoney(zStats.netAfterReturns)}</td>
                    <td className="py-2 px-3 text-[10px] text-slate-500 font-normal">مطابق لصافي الوردية</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* Section 3: Payment Methods Breakdown (POS Sales by Method) */}
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 font-bold">
              مبيعات شاشة البيع حسب طريقة الدفع
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-right">
                <thead className="text-slate-500 border-b border-slate-100 dark:border-slate-800">
                  <tr>
                    <th className="py-2 px-4 whitespace-nowrap">طريقة الدفع</th>
                    <th className="py-2 px-3 whitespace-nowrap">الموقع</th>
                    <th className="py-2 px-3 whitespace-nowrap">عدد العمليات</th>
                    <th className="py-2 px-3 whitespace-nowrap">المتحصلات</th>
                    <th className="py-2 px-3 whitespace-nowrap">المرتجعات</th>
                    <th className="py-2 px-3 whitespace-nowrap">الصافي</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {zStats.posPaymentBreakdown.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-4 text-center text-slate-400">
                        لا توجد مبيعات شاشة بيع مسجلة في هذه الوردية بعد.
                      </td>
                    </tr>
                  ) : (
                    zStats.posPaymentBreakdown.map((pm) => (
                      <tr key={pm.paymentMethodId}>
                        <td className="py-2 px-4 font-semibold whitespace-nowrap">{pm.name}</td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          <span className="text-[10px] font-bold text-slate-500">{pm.drawerLabel}</span>
                        </td>
                        <td className="py-2 px-3 tabular-nums">{pm.count}</td>
                        <td className="py-2 px-3 tabular-nums whitespace-nowrap">{formatMoney(pm.sales)}</td>
                        <td className="py-2 px-3 tabular-nums text-rose-600 whitespace-nowrap">{formatMoney(pm.returns)}</td>
                        <td className="py-2 px-3 tabular-nums font-bold whitespace-nowrap">{formatMoney(pm.sales - pm.returns)}</td>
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
                <div className="border-t border-teal-100 dark:border-teal-900/60 pt-2.5 divide-y divide-slate-100 dark:divide-slate-800 max-h-52 overflow-y-auto">
                  {zStats.onlineInvoices.map((inv) => {
                    const paid = inv.onlinePaymentStatus === 'paid';
                    const itemsBrief = inv.items
                      .slice(0, 2)
                      .map((it) => `${it.productName} ×${it.qty}`)
                      .join('، ');
                    const extraCount = inv.items.length > 2 ? ` (+${inv.items.length - 2})` : '';
                    return (
                      <div key={inv.id} className="py-2 flex items-start justify-between gap-2 text-[11px]">
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <strong className="font-mono text-teal-700 dark:text-teal-400">
                              {inv.invoiceNumber}
                            </strong>
                            {inv.customerName && (
                              <span className="font-semibold text-slate-700 dark:text-slate-200">
                                · {inv.customerName}
                              </span>
                            )}
                            {inv.deliveryDriverName && (
                              <span className="text-slate-500">· سائق: {inv.deliveryDriverName}</span>
                            )}
                            <span className="text-slate-500">· {inv.onlinePaymentMethod || 'أونلاين'}</span>
                          </div>
                          {itemsBrief && (
                            <div className="text-[10px] text-slate-500 truncate">
                              {itemsBrief}
                              {extraCount}
                            </div>
                          )}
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
          {mode === 'close' && shift.status === 'open' && !closedSnapshot && (
            <form onSubmit={handleConfirmClose} className="p-4 rounded-xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 space-y-3 no-print">
              <div className="font-bold text-rose-800 dark:text-rose-300">
                تأكيد الإغلاق النهائي للوردية (لا يمكن تعديل الوردية أو فواتيرها بعد الإغلاق)
              </div>
              {!closeBlockers.canClose && (
                <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 p-3 space-y-1 text-xs text-amber-900 dark:text-amber-200">
                  <div className="font-extrabold">⚠ لا يمكن إغلاق الوردية حالياً — توجد التزامات معلّقة:</div>
                  {closeBlockers.unpaidOnlineOrders.length > 0 && (
                    <div>
                      • طلبات أونلاين غير مدفوعة: <strong>{closeBlockers.unpaidOnlineOrders.length}</strong> طلب بقيمة{' '}
                      <strong className="tabular-nums">{formatMoney(closeBlockers.unpaidOnlineTotal)}</strong>
                    </div>
                  )}
                  {closeBlockers.unsettledDriverOrders.length > 0 && (
                    <div>
                      • طلبات في ذمة السائقين: <strong>{closeBlockers.unsettledDriverOrders.length}</strong> طلب بقيمة{' '}
                      <strong className="tabular-nums">{formatMoney(closeBlockers.unsettledDriverTotal)}</strong>
                    </div>
                  )}
                </div>
              )}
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
                  disabled={closingBusy || !closeBlockers.canClose}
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
            onClick={() => setShowPrintPreview(true)}
            className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>معاينة طباعة Z-Report</span>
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

      {showPrintPreview && (
        <ZReportPrintPreviewModal
          shift={closedSnapshot || shift}
          mode={closedSnapshot ? 'close' : mode}
          closingCashOverride={
            closedSnapshot
              ? closedSnapshot.closingCash ?? undefined
              : shift.status === 'open' && hasEnteredActualCash
              ? parsedClosingCash
              : undefined
          }
          onClose={() => {
            setShowPrintPreview(false);
            if (closedSnapshot) {
              onClose();
            }
          }}
        />
      )}

      <ShiftCloseSyncGuardModal
        open={Boolean(syncGuardState?.open)}
        pendingCount={syncGuardState?.pendingCount ?? 0}
        isSyncing={isSyncing}
        isOnline={isOnline}
        syncError={syncGuardState?.error ?? null}
        onSyncAndProceed={handleGuardSyncAndProceed}
        onCancel={() => setSyncGuardState(null)}
      />
    </div>
  );
};
