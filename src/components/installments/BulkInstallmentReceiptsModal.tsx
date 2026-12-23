import React from 'react';
import { CheckCircle2, Phone, Printer, X } from 'lucide-react';
import { usePos } from '../../context/PosContext';
import type { AccountingVoucher, InstallmentPlan } from '../../types/pos';
import {
  getInstallmentSequenceLabel,
  getRemainingAfterInstallment,
  getTodayIsoDate,
  roundMoney,
} from '../../utils/installmentsEngine';
import { formatCustomerReceiptLocation } from '../../utils/deliveryHelpers';

export interface BulkReceiptEntry {
  plan: InstallmentPlan;
  installmentNumber: number;
  voucher: AccountingVoucher;
  amount: number;
  isPartial: boolean;
  remaining: number;
  reusedVoucher: boolean;
}

interface BulkInstallmentReceiptsModalProps {
  entries: BulkReceiptEntry[];
  onClose: () => void;
}

export const BulkInstallmentReceiptsModal: React.FC<BulkInstallmentReceiptsModalProps> = ({
  entries,
  onClose,
}) => {
  const { currentTenant, branches, customers, salesReps, storeDeliveryZones, formatMoney } = usePos();
  const decimals = currentTenant.settings.decimals;
  const logoUrl = currentTenant.settings.logoDataUrl || '';
  const todayIso = getTodayIsoDate();
  const totalAmount = roundMoney(
    entries.reduce((s, e) => s + e.amount, 0),
    decimals
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="طباعة إيصالات التحصيل المجمع"
      className="fixed inset-0 z-[65] bg-black/65 backdrop-blur-xs flex flex-col print:static print:bg-white print:p-0 print:block"
    >
      {/* Top Toolbar */}
      <div className="shrink-0 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex items-center gap-2.5">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          <div>
            <h3 className="font-extrabold text-sm text-slate-900 dark:text-slate-100">
              إيصالات التحصيل المجمع ({entries.length} إيصال مستقل)
            </h3>
            <p className="text-[11px] text-slate-500 tabular-nums">
              إجمالي المقبوضات: <strong className="text-emerald-700 dark:text-emerald-400">{formatMoney(totalAmount)}</strong> · 3 إيصالات في كل ورقة A4
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="px-4 py-2 rounded-xl bg-teal-700 text-white text-xs font-bold hover:bg-teal-800 inline-flex items-center gap-1.5"
          >
            <Printer className="w-4 h-4" />
            <span>طباعة جميع الإيصالات ({entries.length})</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Scrollable Receipt Cards Area */}
      <div className="flex-1 overflow-y-auto bg-slate-100 dark:bg-slate-950 p-4 sm:p-6 space-y-4 print:bg-white print:p-0 print:overflow-visible print:space-y-0">
        {entries.map((entry, index) => {
          const { plan, installmentNumber, voucher, amount, isPartial, remaining, reusedVoucher } = entry;
          const item = plan.installments.find((i) => i.number === installmentNumber);
          const branch = branches.find((b) => b.id === plan.branchId);
          const repObj = voucher.salesRepId
            ? salesReps.find((r) => r.id === voucher.salesRepId)
            : plan.salesRepId
            ? salesReps.find((r) => r.id === plan.salesRepId)
            : undefined;
          const repName = repObj?.name || voucher.salesRepName || plan.salesRepName || '';
          const repPhone = repObj?.phone || plan.salesRepPhone || '';
          const companyPhone = branch?.phone || currentTenant.settings.companyPhone || '';
          const companyAddress = branch?.address || currentTenant.settings.companyAddress || '';
          const taxNumber = currentTenant.settings.companyTaxNumber || '';
          const seqLabel = getInstallmentSequenceLabel(installmentNumber, plan.installmentCount);
          const nextItem = plan.installments.find((i) => i.number === installmentNumber + 1) || null;
          const remainingAfterThis = getRemainingAfterInstallment(plan, installmentNumber, decimals);
          const channelLabel = voucher.channel === 'bank' ? 'تحويل/بنكي' : 'نقدي';
          const needsPageBreak = index > 0 && index % 3 === 0;
          const cust = customers.find((c) => c.id === plan.customerId);
          const customerLoc = formatCustomerReceiptLocation(
            {
              deliveryZoneId: plan.customerDeliveryZoneId || cust?.deliveryZoneId,
              governorate: plan.customerGovernorate || cust?.governorate,
              district: plan.customerDistrict || cust?.district,
              village: plan.customerVillage || cust?.village,
              address: plan.customerAddress || cust?.address,
            },
            storeDeliveryZones
          );

          return (
            <div
              key={voucher.id}
              dir="rtl"
              className={`installment-receipt-card ${
                needsPageBreak ? 'installment-receipt-page-break' : ''
              } mx-auto w-full max-w-[210mm] min-h-[99mm] bg-white text-slate-900 border border-slate-400 border-b-2 border-b-dashed border-b-slate-600 rounded-lg shadow-sm px-5 py-3 flex flex-col justify-between gap-2 print:text-black`}
            >
              {/* ROW 1: Header */}
              <div className="flex items-center justify-between gap-3 border-b-2 border-slate-900 pb-2">
                <div className="flex items-center gap-3 min-w-0">
                  {logoUrl ? (
                    <img
                      src={logoUrl}
                      alt={currentTenant.name}
                      className="w-14 h-14 print:w-[15mm] print:h-[15mm] object-contain rounded border border-slate-300 bg-white shrink-0"
                    />
                  ) : (
                    <div className="w-14 h-14 print:w-[15mm] print:h-[15mm] rounded border border-slate-400 bg-slate-100 flex items-center justify-center font-black text-slate-700 shrink-0 text-sm">
                      {currentTenant.name.slice(0, 2)}
                    </div>
                  )}
                  <div className="min-w-0 leading-tight">
                    <div className="font-black text-[18px] text-slate-950 truncate">
                      {currentTenant.name}
                    </div>
                    <div className="text-[12px] text-slate-800 mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-semibold">
                      {branch?.name && <span>{branch.name}</span>}
                      {companyPhone && (
                        <span className="tabular-nums font-bold" dir="ltr">
                          {companyPhone}
                        </span>
                      )}
                      {taxNumber && (
                        <span className="tabular-nums text-[11px] font-semibold">ضريبي: {taxNumber}</span>
                      )}
                    </div>
                    {companyAddress && (
                      <div className="text-[11px] text-slate-600 truncate mt-0.5">
                        {companyAddress}
                      </div>
                    )}
                  </div>
                </div>

                <div className="text-left shrink-0 flex flex-col items-end gap-1.5">
                  <div className="flex items-center gap-2">
                    <span className="px-3 py-1 rounded bg-slate-900 text-white text-[13px] font-extrabold tracking-wide">
                      {isPartial ? 'إيصال سداد جزئي' : reusedVoucher ? 'إيصال استكمال قسط' : 'إيصال سداد قسط'}
                    </span>
                    <span className="px-3 py-1 rounded border-2 border-teal-800 bg-teal-50 text-teal-950 text-[13px] font-black tabular-nums">
                      {seqLabel}
                    </span>
                  </div>
                  <div className="text-[11.5px] text-slate-800 font-mono tabular-nums flex items-center gap-2">
                    <span>خطة: <strong>{plan.planNumber}</strong></span>
                    <span>·</span>
                    <span>فاتورة: <strong>{plan.invoiceNumber}</strong></span>
                    <span>·</span>
                    <span>سند: <strong>{voucher.voucherNumber}</strong></span>
                  </div>
                </div>
              </div>

              {/* ROW 2: 3-Column Info */}
              <div className="grid grid-cols-3 gap-2.5 text-[12px] leading-snug">
                <div className="rounded-md border border-slate-400 bg-slate-50/80 px-3 py-2 flex flex-col justify-center">
                  <div className="text-[10.5px] font-bold text-slate-500">بيانات العميل</div>
                  <div className="font-black text-[14px] text-slate-950 truncate mt-0.5">
                    {plan.customerName}
                  </div>
                  <div className="text-[12px] text-slate-800 flex items-center gap-2 mt-0.5 flex-wrap">
                    {plan.customerPhone ? (
                      <span className="tabular-nums font-extrabold" dir="ltr">
                        {plan.customerPhone}
                      </span>
                    ) : (
                      <span>بدون هاتف</span>
                    )}
                    {plan.customerAccountNumber && (
                      <span className="text-[11px] text-slate-600 tabular-nums font-semibold">
                        حساب: {plan.customerAccountNumber}
                      </span>
                    )}
                  </div>
                  {(customerLoc.geoPath || customerLoc.address) && (
                    <div className="text-[10px] font-semibold text-slate-700 leading-tight mt-0.5 line-clamp-2">
                      {customerLoc.geoPath && <span>{customerLoc.geoPath}</span>}
                      {customerLoc.geoPath && customerLoc.address && <span> · </span>}
                      {customerLoc.address && <span>{customerLoc.address}</span>}
                    </div>
                  )}
                </div>

                <div className="rounded-md border border-slate-400 bg-slate-50/80 px-3 py-2 flex flex-col justify-center">
                  <div className="text-[10.5px] font-bold text-slate-500">بيانات الفاتورة والخطة</div>
                  <div className="flex items-center justify-between gap-1 mt-0.5 text-[12.5px]">
                    <span className="text-slate-700 font-semibold">قيمة القسط الكاملة:</span>
                    <span className="font-black text-slate-950 tabular-nums">
                      {formatMoney(item?.amount ?? amount)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-1 text-[11.5px] mt-0.5">
                    <span className="text-slate-700 font-semibold">إجمالي الفاتورة:</span>
                    <span className="font-extrabold text-slate-900 tabular-nums">
                      {formatMoney(plan.totalAmount)}
                    </span>
                  </div>
                </div>

                <div className="rounded-md border border-slate-400 bg-slate-50/80 px-3 py-2 flex flex-col justify-center">
                  <div className="text-[10.5px] font-bold text-slate-500">المندوب / المحصل المسؤول</div>
                  <div className="font-black text-[14px] text-slate-950 truncate mt-0.5">
                    {repName || '—'}
                  </div>
                  <div className="text-[12.5px] text-slate-900 font-extrabold mt-0.5 flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5 text-teal-800 shrink-0 print:text-black" />
                    <span className="tabular-nums" dir="ltr">
                      {repPhone || 'غير مسجل'}
                    </span>
                  </div>
                </div>
              </div>

              {/* ROW 3: Financial Breakdown */}
              <div className="grid grid-cols-4 gap-2.5 text-center flex-1 items-stretch">
                <div className="rounded-md border-2 border-slate-900 bg-slate-100/90 px-2.5 py-2 flex flex-col justify-center">
                  <div className="text-[11px] font-extrabold text-slate-700">المبلغ المدفوع بهذا الإيصال</div>
                  <div className="text-[21px] font-black text-slate-950 tabular-nums leading-tight mt-0.5">
                    {formatMoney(amount)}
                  </div>
                  <div className="text-[10px] font-extrabold text-slate-700 mt-0.5">
                    {voucher.createdAt.slice(0, 10)} · {channelLabel}
                  </div>
                </div>

                <div className="rounded-md border border-slate-400 bg-white px-2.5 py-2 flex flex-col justify-center">
                  <div className="text-[11px] font-bold text-slate-600">حالة القسط</div>
                  <div className="mt-1">
                    <span
                      className={`inline-block px-2.5 py-0.5 rounded border text-[11.5px] font-black ${
                        isPartial
                          ? 'border-sky-700 bg-sky-50 text-sky-900'
                          : 'border-emerald-700 bg-emerald-50 text-emerald-900'
                      }`}
                    >
                      {isPartial ? 'مدفوع جزئياً' : 'مدفوع بالكامل'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-800 tabular-nums mt-1 font-bold leading-snug">
                    {isPartial ? (
                      <>
                        <div className="text-emerald-800">المدفوع: {formatMoney(item?.paidAmount ?? amount)}</div>
                        <div className="text-rose-700">متبقي بالقسط: {formatMoney(remaining)}</div>
                      </>
                    ) : (
                      `السند: ${voucher.voucherNumber}`
                    )}
                  </div>
                </div>

                <div className="rounded-md border border-slate-400 bg-white px-2.5 py-2 flex flex-col justify-center">
                  <div className="text-[11px] font-bold text-slate-600">القسط القادم</div>
                  {nextItem ? (
                    <>
                      <div className="text-[17px] font-black text-slate-950 tabular-nums leading-tight mt-0.5">
                        {formatMoney(nextItem.amount)}
                      </div>
                      <div className="text-[10.5px] text-slate-700 tabular-nums mt-0.5 font-bold">
                        {getInstallmentSequenceLabel(nextItem.number, plan.installmentCount)} ·{' '}
                        <span dir="ltr">{nextItem.dueDate}</span>
                      </div>
                    </>
                  ) : (
                    <div className="text-[13px] font-black text-emerald-800 mt-1">
                      القسط الأخير بالخطة
                    </div>
                  )}
                </div>

                <div className="rounded-md border-2 border-teal-800 bg-teal-50/80 px-2.5 py-2 flex flex-col justify-center">
                  <div className="text-[11px] font-extrabold text-teal-900">المتبقي بالخطة</div>
                  <div className="text-[20px] font-black text-teal-950 tabular-nums leading-tight mt-0.5">
                    {formatMoney(remainingAfterThis)}
                  </div>
                  <div className="text-[10.5px] text-teal-900 tabular-nums font-bold mt-0.5">
                    الاستحقاق: <span dir="ltr">{item?.dueDate || '—'}</span>
                  </div>
                </div>
              </div>

              {/* ROW 4: Footer */}
              <div className="grid grid-cols-3 gap-4 pt-2 border-t border-slate-400 items-end text-[11.5px] text-slate-800">
                <div className="leading-snug">
                  <div className="font-extrabold text-slate-950">
                    {isPartial
                      ? `دفعة جزئية — يظل المتبقي معلقاً بنفس السند ${voucher.voucherNumber}`
                      : 'تم استلام المبلغ بنجاح — إيصال رسمي'}
                  </div>
                  <div className="text-[10.5px] text-slate-600 mt-0.5 tabular-nums font-semibold">
                    الطباعة: {todayIso} · عدد الأقساط: {plan.installmentCount}
                  </div>
                </div>
                <div className="text-center">
                  <div className="text-[11px] font-bold text-slate-700">توقيع المستلم / المحصل</div>
                  <div className="mt-5 border-b border-dotted border-slate-600 mx-2" />
                </div>
                <div className="text-center">
                  <div className="text-[11px] font-bold text-slate-700">توقيع العميل</div>
                  <div className="mt-5 border-b border-dotted border-slate-600 mx-2" />
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
