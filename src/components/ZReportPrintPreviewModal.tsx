import React, { useMemo, useRef, useState } from 'react';
import { Eye, FileText, Printer, Receipt, X } from 'lucide-react';
import { usePos } from '../context/PosContext';
import { Shift } from '../types/pos';
import { formatDateTimeEn, formatTimeEn } from '../utils/formatters';
import { printDocument } from '../utils/print';
import { computeShiftZReportStats } from '../utils/zReportStats';
import { CompanyDocumentHeader } from './CompanyDocumentHeader';

export type ZReportPaperFormat = 'thermal' | 'a4';

interface ZReportPrintPreviewModalProps {
  shift: Shift;
  mode?: 'view' | 'close';
  closingCashOverride?: number;
  initialFormat?: ZReportPaperFormat;
  onClose: () => void;
}

export const ZReportPrintPreviewModal: React.FC<ZReportPrintPreviewModalProps> = ({
  shift,
  mode = 'view',
  closingCashOverride,
  initialFormat = 'thermal',
  onClose,
}) => {
  const { currentTenant, branches, invoices, storeOrders, paymentMethods, expenses, formatMoney } = usePos();
  const [paperFormat, setPaperFormat] = useState<ZReportPaperFormat>(initialFormat);
  const sheetRef = useRef<HTMLDivElement | null>(null);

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

  const effectiveClosingCash =
    typeof closingCashOverride === 'number'
      ? closingCashOverride
      : shift.closingCash !== null
      ? shift.closingCash
      : null;

  const variance = effectiveClosingCash !== null ? effectiveClosingCash - shift.expectedCash : 0;

  return (
    <div className="fixed inset-0 z-[70] flex flex-col bg-white text-slate-900 print-modal-backdrop zreport-preview-surface">
      {/* Preview Toolbar (hidden when printing) */}
      <div className="no-print shrink-0 bg-white border-b border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
            <Eye className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-extrabold text-slate-900">
                معاينة طباعة {mode === 'close' ? 'إغلاق الوردية' : 'تفاصيل الوردية'} (Z-Report)
              </h3>
              <span className="px-2 py-0.5 rounded-lg bg-amber-100 text-amber-900 text-[10px] font-bold">
                معاينة مؤقتة لمراجعة التصميم
              </span>
            </div>
            <p className="text-[11px] text-slate-600 truncate">
              {branch?.name} · الكاشير: {shift.userName} · مرجع: {shift.id}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Paper size toggle */}
          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-0.5 text-xs font-bold">
            <button
              type="button"
              onClick={() => setPaperFormat('thermal')}
              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg transition-colors ${
                paperFormat === 'thermal'
                  ? 'bg-white text-teal-800 shadow-sm'
                  : 'text-slate-600'
              }`}
            >
              <Receipt className="w-3.5 h-3.5" />
              <span>حراري 80مم</span>
            </button>
            <button
              type="button"
              onClick={() => setPaperFormat('a4')}
              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg transition-colors ${
                paperFormat === 'a4'
                  ? 'bg-white text-teal-800 shadow-sm'
                  : 'text-slate-600'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>تقرير A4</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() =>
              printDocument(`Z-Report-${shift.id}`, {
                target: sheetRef.current,
                pageSize: paperFormat === 'thermal' ? undefined : 'A4 portrait',
                pageMargin: paperFormat === 'thermal' ? '0mm' : '10mm',
                onAfterPrint: () => {
                  if (mode === 'close' || shift.status === 'closed') {
                    onClose();
                  }
                },
              })
            }
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold shadow-sm transition-colors"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>تأكيد الطباعة الفعلية</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-800 text-xs font-bold hover:bg-slate-50"
          >
            <X className="w-3.5 h-3.5" />
            <span>إغلاق المعاينة</span>
          </button>
        </div>
      </div>

      {/* Paper Canvas Area (always pure white background regardless of active theme) */}
      <div className="flex-1 overflow-y-auto bg-white p-4 sm:p-8 flex justify-center items-start print-scroll-area zreport-preview-surface">
        <div
          ref={sheetRef}
          dir="rtl"
          data-invoice-paper={paperFormat === 'thermal' ? 'thermal-80mm' : 'a4'}
          className={`zreport-paper-sheet bg-white text-black shadow-md border border-slate-300 print:border-0 print:shadow-none ${
            paperFormat === 'thermal'
              ? 'w-full max-w-[80mm] rounded-md p-2.5 text-[12px] leading-relaxed font-semibold'
              : 'w-full max-w-[820px] rounded-xl p-8 text-xs leading-relaxed'
          }`}
        >
          {/* Header */}
          <div className={paperFormat === 'thermal' ? 'text-center pb-2.5 border-b border-dashed border-slate-400' : 'pb-4 border-b-2 border-slate-900'}>
            <CompanyDocumentHeader
              tenant={currentTenant}
              compact={paperFormat === 'thermal'}
              branchLine={branch?.name}
              subtitle={
                mode === 'close' || shift.status === 'closed'
                  ? 'تقرير إغلاق الوردية (Z-Report)'
                  : 'تقرير تفاصيل الوردية الحالية (X / Z-Report)'
              }
            />
          </div>

          {/* Shift Meta */}
          <div
            className={
              paperFormat === 'thermal'
                ? 'py-2.5 border-b border-dashed border-slate-400 space-y-1'
                : 'grid grid-cols-2 sm:grid-cols-4 gap-3 my-4 p-3.5 rounded-lg bg-white border border-slate-300'
            }
          >
            <div className={paperFormat === 'thermal' ? 'flex justify-between gap-2' : ''}>
              <span className="text-slate-500">المرجع:</span>
              <span className="font-bold font-mono-tabular">{shift.id}</span>
            </div>
            <div className={paperFormat === 'thermal' ? 'flex justify-between gap-2' : ''}>
              <span className="text-slate-500">الفرع / الكاشير:</span>
              <span className="font-bold">
                {branch?.name} — {shift.userName}
              </span>
            </div>
            <div className={paperFormat === 'thermal' ? 'flex justify-between gap-2' : ''}>
              <span className="text-slate-500">وقت الفتح:</span>
              <span className="font-bold tabular-nums">{formatDateTimeEn(shift.openedAt)}</span>
            </div>
            <div className={paperFormat === 'thermal' ? 'flex justify-between gap-2' : ''}>
              <span className="text-slate-500">وقت الإغلاق:</span>
              <span className="font-bold tabular-nums">
                {shift.closedAt ? formatDateTimeEn(shift.closedAt) : mode === 'close' ? 'قيد الإغلاق' : 'مفتوحة'}
              </span>
            </div>
          </div>

          {/* Sales & Cash Drawer */}
          <div className={paperFormat === 'thermal' ? 'space-y-3 py-2.5' : 'grid grid-cols-2 gap-5 my-4'}>
            {/* Sales Summary */}
            <div className={paperFormat === 'thermal' ? 'pb-2.5 border-b border-dashed border-slate-400 space-y-1' : 'border border-slate-300 rounded-lg overflow-hidden bg-white'}>
              <h4
                className={`zreport-section-banner bg-black text-white font-extrabold ${
                  paperFormat === 'thermal' ? 'px-2.5 py-1.5 mb-1.5 rounded-sm' : 'px-4 py-2 border-b border-black'
                }`}
              >
                {zStats.showTax ? 'ملخص المبيعات والضرائب' : 'ملخص المبيعات'}
              </h4>
              <div className={paperFormat === 'thermal' ? 'space-y-1' : 'p-4 space-y-1.5'}>
                <div className="flex justify-between">
                  <span>إجمالي المبيعات ({zStats.saleCount})</span>
                  <span className="tabular-nums font-semibold">{formatMoney(zStats.grossSales)}</span>
                </div>
                {zStats.totalDiscounts > 0.0001 && (
                  <div className="flex justify-between">
                    <span>الخصومات</span>
                    <span className="tabular-nums">-{formatMoney(zStats.totalDiscounts)}</span>
                  </div>
                )}
                {zStats.showTax && (
                  <div className="flex justify-between">
                    <span>الضريبة المحصلة</span>
                    <span className="tabular-nums">{formatMoney(zStats.totalTax)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>المرتجعات ({zStats.returnCount})</span>
                  <span className="tabular-nums">-{formatMoney(zStats.totalReturns)}</span>
                </div>
                <div className="flex justify-between pt-1.5 mt-1 border-t border-slate-900 font-extrabold text-[1.08em]">
                  <span>صافي المبيعات الفعلي</span>
                  <span className="tabular-nums">{formatMoney(zStats.netAfterReturns)}</span>
                </div>
                <div className="flex justify-between text-[0.92em] text-slate-600">
                  <span>متوسط الفاتورة</span>
                  <span className="tabular-nums">{formatMoney(zStats.avgTicket)}</span>
                </div>
              </div>
            </div>

            {/* Cash Drawer */}
            <div className={paperFormat === 'thermal' ? 'pb-2.5 border-b border-dashed border-slate-400 space-y-1' : 'border border-slate-300 rounded-lg overflow-hidden bg-white'}>
              <h4
                className={`zreport-section-banner bg-black text-white font-extrabold ${
                  paperFormat === 'thermal' ? 'px-2.5 py-1.5 mb-1.5 rounded-sm' : 'px-4 py-2 border-b border-black'
                }`}
              >
                جرد الصندوق النقدي
              </h4>
              <div className={paperFormat === 'thermal' ? 'space-y-1' : 'p-4 space-y-1.5'}>
                <div className="flex justify-between">
                  <span>الرصيد الافتتاحي</span>
                  <span className="tabular-nums font-semibold">{formatMoney(shift.openingCash)}</span>
                </div>
                {(Math.abs(zStats.cashSales) > 0.0001 || zStats.paymentBreakdown.some((p) => p.methodType === 'cash')) && (
                  <div className="flex justify-between">
                    <span>صافي المبيعات النقدية</span>
                    <span className="tabular-nums">+{formatMoney(zStats.cashSales)}</span>
                  </div>
                )}
                {zStats.bankSales !== 0 && (
                  <div className="flex justify-between">
                    <span>شبكة / بنك (خارج الدرج)</span>
                    <span className="tabular-nums">{formatMoney(zStats.bankSales)}</span>
                  </div>
                )}
                {zStats.underCollectionSales !== 0 && (
                  <div className="flex justify-between">
                    <span>تحت التحصيل (خارج الدرج)</span>
                    <span className="tabular-nums">{formatMoney(zStats.underCollectionSales)}</span>
                  </div>
                )}
                {zStats.creditSales !== 0 && (
                  <div className="flex justify-between">
                    <span>مبيعات آجلة (خارج الدرج)</span>
                    <span className="tabular-nums">{formatMoney(zStats.creditSales)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>مصروفات الوردية ({zStats.shiftExpenses.length})</span>
                  <span className="tabular-nums">-{formatMoney(shift.totalExpenses)}</span>
                </div>
                <div className="flex justify-between pt-1.5 mt-1 border-t border-slate-900 font-extrabold text-[1.05em]">
                  <span>النقدية المتوقعة بالدرج</span>
                  <span className="tabular-nums">{formatMoney(shift.expectedCash)}</span>
                </div>
                {effectiveClosingCash !== null && (
                  <>
                    <div className="flex justify-between pt-1 font-bold">
                      <span>النقدية الفعلية بالدرج</span>
                      <span className="tabular-nums">{formatMoney(effectiveClosingCash)}</span>
                    </div>
                    <div className="flex justify-between font-extrabold">
                      <span>
                        {Math.abs(variance) < 0.001
                          ? 'الحالة (متطابق)'
                          : variance < 0
                          ? 'الفارق (عجز بالدرج)'
                          : 'الفارق (زيادة بالدرج)'}
                      </span>
                      <span className="tabular-nums">
                        {variance > 0 ? '+' : ''}
                        {formatMoney(variance)}
                      </span>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Sales Breakdown by Invoice Type */}
          <div className={paperFormat === 'thermal' ? 'pb-2.5 mb-2 border-b border-dashed border-slate-400' : 'mb-4 border border-slate-300 rounded-lg overflow-hidden bg-white'}>
            <div
              className={`zreport-section-banner bg-black text-white font-extrabold ${
                paperFormat === 'thermal' ? 'px-2.5 py-1.5 mb-1.5 rounded-sm' : 'px-4 py-2 border-b border-black'
              }`}
            >
              تفصيل المبيعات حسب نوع الفاتورة
            </div>
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className={paperFormat === 'thermal' ? 'border-b border-slate-300 text-slate-600' : 'border-b border-slate-300 bg-slate-50 text-slate-700'}>
                  <th className={paperFormat === 'thermal' ? 'py-1' : 'py-2 px-3'}>النوع</th>
                  <th className={paperFormat === 'thermal' ? 'py-1 text-center' : 'py-2 px-3 text-center'}>عدد</th>
                  {paperFormat === 'a4' && <th className="py-2 px-3">الإجمالي</th>}
                  {paperFormat === 'a4' && <th className="py-2 px-3">المرتجعات</th>}
                  <th className={paperFormat === 'thermal' ? 'py-1 text-left' : 'py-2 px-3 text-left'}>الصافي</th>
                  {paperFormat === 'a4' && <th className="py-2 px-3">أثر الصندوق</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {zStats.invoiceTypeBreakdown.length === 0 ? (
                  <tr>
                    <td colSpan={paperFormat === 'a4' ? 6 : 3} className="py-2.5 text-center text-slate-400">
                      لا توجد فواتير مسجلة.
                    </td>
                  </tr>
                ) : (
                  zStats.invoiceTypeBreakdown.map((row) => (
                    <tr key={row.key}>
                      <td className={paperFormat === 'thermal' ? 'py-1' : 'py-1.5 px-3'}>
                        <div className="font-bold">{row.label}</div>
                        <div className="text-[0.85em] text-slate-500">{row.subtitle}</div>
                      </td>
                      <td className={paperFormat === 'thermal' ? 'py-1 text-center tabular-nums' : 'py-1.5 px-3 text-center tabular-nums'}>
                        {row.saleCount}{row.returnCount > 0 ? `/${row.returnCount}` : ''}
                      </td>
                      {paperFormat === 'a4' && <td className="py-1.5 px-3 tabular-nums">{formatMoney(row.salesTotal)}</td>}
                      {paperFormat === 'a4' && <td className="py-1.5 px-3 tabular-nums">{formatMoney(row.returnsTotal)}</td>}
                      <td className={paperFormat === 'thermal' ? 'py-1 text-left tabular-nums font-bold' : 'py-1.5 px-3 text-left tabular-nums font-bold'}>
                        {formatMoney(row.netTotal)}
                      </td>
                      {paperFormat === 'a4' && <td className="py-1.5 px-3 text-[11px] text-slate-600">{row.drawerLabel}</td>}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* POS Payment Methods Table */}
          <div className={paperFormat === 'thermal' ? 'pb-2.5 border-b border-dashed border-slate-400' : 'mb-4 border border-slate-300 rounded-lg overflow-hidden bg-white'}>
            <div
              className={`zreport-section-banner bg-black text-white font-extrabold ${
                paperFormat === 'thermal' ? 'px-2.5 py-1.5 mb-1.5 rounded-sm' : 'px-4 py-2 border-b border-black'
              }`}
            >
              مبيعات شاشة البيع حسب طريقة الدفع
            </div>
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className={paperFormat === 'thermal' ? 'border-b border-slate-300 text-slate-600' : 'border-b border-slate-300 bg-slate-50 text-slate-700'}>
                  <th className={paperFormat === 'thermal' ? 'py-1' : 'py-2 px-3'}>الطريقة</th>
                  <th className={paperFormat === 'thermal' ? 'py-1 text-center' : 'py-2 px-3 text-center'}>عدد</th>
                  {paperFormat === 'a4' && <th className="py-2 px-3">الموقع</th>}
                  {paperFormat === 'a4' && <th className="py-2 px-3">المتحصلات</th>}
                  {paperFormat === 'a4' && <th className="py-2 px-3">المرتجعات</th>}
                  <th className={paperFormat === 'thermal' ? 'py-1 text-left' : 'py-2 px-3 text-left'}>الصافي</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {zStats.posPaymentBreakdown.length === 0 ? (
                  <tr>
                    <td colSpan={paperFormat === 'a4' ? 6 : 3} className="py-2.5 text-center text-slate-400">
                      لا توجد مبيعات شاشة بيع مسجلة.
                    </td>
                  </tr>
                ) : (
                  zStats.posPaymentBreakdown.map((pm) => (
                    <tr key={pm.paymentMethodId}>
                      <td className={paperFormat === 'thermal' ? 'py-1 font-semibold' : 'py-1.5 px-3 font-semibold'}>{pm.name}</td>
                      <td className={paperFormat === 'thermal' ? 'py-1 text-center tabular-nums' : 'py-1.5 px-3 text-center tabular-nums'}>{pm.count}</td>
                      {paperFormat === 'a4' && <td className="py-1.5 px-3 text-[11px] text-slate-600">{pm.drawerLabel}</td>}
                      {paperFormat === 'a4' && <td className="py-1.5 px-3 tabular-nums">{formatMoney(pm.sales)}</td>}
                      {paperFormat === 'a4' && <td className="py-1.5 px-3 tabular-nums">{formatMoney(pm.returns)}</td>}
                      <td className={paperFormat === 'thermal' ? 'py-1 text-left tabular-nums font-bold' : 'py-1.5 px-3 text-left tabular-nums font-bold'}>
                        {formatMoney(pm.sales - pm.returns)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Online Orders Summary */}
          {zStats.onlineCount > 0 && (
            <div className={paperFormat === 'thermal' ? 'py-2.5 border-b border-dashed border-slate-400 space-y-1' : 'mb-4 border border-slate-300 rounded-lg overflow-hidden'}>
              <div className={paperFormat === 'thermal' ? 'font-extrabold' : 'px-4 py-2 bg-slate-100 border-b border-slate-300 font-extrabold flex justify-between'}>
                <span>طلبات المتجر الإلكتروني ({zStats.onlineCount})</span>
                <span className="tabular-nums">{formatMoney(zStats.onlineTotal)}</span>
              </div>
              <div className={paperFormat === 'thermal' ? 'space-y-0.5' : 'p-3.5 space-y-1.5'}>
                <div className="flex justify-between">
                  <span>محتسب مالياً (مدفوع):</span>
                  <span className="tabular-nums font-bold">{formatMoney(zStats.onlinePaidTotal)}</span>
                </div>
                {zStats.onlineUnpaidTotal > 0 && (
                  <div className="flex justify-between">
                    <span>غير مدفوع (معلّق):</span>
                    <span className="tabular-nums font-bold">{formatMoney(zStats.onlineUnpaidTotal)}</span>
                  </div>
                )}
                {zStats.onlineInvoices.length > 0 && (
                  <div className={paperFormat === 'thermal' ? 'pt-1.5 mt-1 border-t border-dotted border-slate-300 space-y-1' : 'pt-2 mt-2 border-t border-slate-200 divide-y divide-slate-200'}>
                    {zStats.onlineInvoices.map((inv) => {
                      const itemsBrief = inv.items
                        .slice(0, 2)
                        .map((it) => `${it.productName} ×${it.qty}`)
                        .join('، ');
                      return (
                        <div key={inv.id} className={paperFormat === 'thermal' ? 'flex justify-between gap-2 text-[10px]' : 'py-1.5 flex justify-between gap-3 text-[11px]'}>
                          <div className="min-w-0">
                            <span className="font-mono font-bold">{inv.invoiceNumber}</span>
                            {inv.customerName ? ` — ${inv.customerName}` : ''}
                            {inv.deliveryDriverName ? ` (سائق: ${inv.deliveryDriverName})` : ''}
                            {paperFormat === 'a4' && itemsBrief ? (
                              <span className="block text-[10px] text-slate-500">
                                {itemsBrief}{inv.items.length > 2 ? ` (+${inv.items.length - 2})` : ''}
                              </span>
                            ) : null}
                          </div>
                          <span className="tabular-nums font-bold shrink-0">{formatMoney(inv.netTotal)}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Shift Expenses */}
          {zStats.shiftExpenses.length > 0 && (
            <div className={paperFormat === 'thermal' ? 'py-2.5 border-b border-dashed border-slate-400 space-y-1' : 'mb-4 border border-slate-300 rounded-lg overflow-hidden'}>
              <div className={paperFormat === 'thermal' ? 'font-extrabold flex justify-between' : 'px-4 py-2 bg-slate-100 border-b border-slate-300 font-extrabold flex justify-between'}>
                <span>مصروفات الوردية ({zStats.shiftExpenses.length})</span>
                <span className="tabular-nums">{formatMoney(zStats.shiftExpensesTotal)}</span>
              </div>
              <div className={paperFormat === 'thermal' ? 'space-y-1' : 'divide-y divide-slate-200'}>
                {zStats.shiftExpenses.map((ex) => (
                  <div key={ex.id} className={paperFormat === 'thermal' ? 'flex justify-between gap-2' : 'px-4 py-1.5 flex justify-between gap-2'}>
                    <span className="truncate">
                      {ex.category} — {ex.description} <span className="text-slate-500 tabular-nums">({formatTimeEn(ex.createdAt)})</span>
                    </span>
                    <span className="tabular-nums font-semibold shrink-0">{formatMoney(ex.amount)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Signatures / Footer */}
          <div className={paperFormat === 'thermal' ? 'pt-3 text-center space-y-2 text-[10px] text-slate-600' : 'pt-6 mt-4 border-t border-slate-300 grid grid-cols-2 gap-10 text-center'}>
            {paperFormat === 'a4' ? (
              <>
                <div className="space-y-6">
                  <div className="font-bold text-slate-700">توقيع الكاشير ({shift.userName})</div>
                  <div className="border-t border-slate-400 pt-1 text-[10px] text-slate-500">الاسم والتوقيع</div>
                </div>
                <div className="space-y-6">
                  <div className="font-bold text-slate-700">توقيع مدير الفرع / المراجع</div>
                  <div className="border-t border-slate-400 pt-1 text-[10px] text-slate-500">الاسم والتوقيع والختم</div>
                </div>
              </>
            ) : (
              <>
                <div className="pt-2 flex justify-between text-[10px]">
                  <span>توقيع الكاشير: ................</span>
                  <span>المراجع: ................</span>
                </div>
                <div className="tabular-nums">طُبع في: {formatDateTimeEn(new Date().toISOString())}</div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
