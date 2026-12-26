import React, { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileEdit,
  FileText,
  Phone,
  Printer,
  Share2,
  Wallet,
  X,
} from 'lucide-react';
import { exportCsv, usePos } from '../../context/PosContext';
import type { InstallmentItem, InstallmentPlan } from '../../types/pos';
import {
  getInstallmentComputedStatus,
  getInstallmentSequenceLabel,
  getInstallmentVoucherNumber,
  getNextUnpaidInstallment,
  getRemainingAfterInstallment,
  getTodayIsoDate,
} from '../../utils/installmentsEngine';
import { buildWhatsAppShareUrl, shareOrCopyText } from '../../utils/shareDocument';
import { formatCustomerReceiptLocation } from '../../utils/deliveryHelpers';
import { PdfShareMenu } from '../ui/PdfShareMenu';
import { InstallmentPayModal } from './InstallmentPayModal';
import { InstallmentEditModal } from './InstallmentEditModal';

export type InstallmentPrintMode = 'schedule' | 'single_receipt' | 'all_receipts';

interface InstallmentPrintModalProps {
  plan: InstallmentPlan;
  initialMode?: InstallmentPrintMode;
  initialInstallmentNumber?: number;
  onClose: () => void;
}

const STATUS_BADGE: Record<
  ReturnType<typeof getInstallmentComputedStatus>['status'],
  { label: string; cls: string; printCls: string }
> = {
  paid: {
    label: 'مدفوع',
    cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
    printCls: 'border-emerald-700 bg-emerald-50 text-emerald-900',
  },
  overdue: {
    label: 'متأخر',
    cls: 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300',
    printCls: 'border-rose-700 bg-rose-50 text-rose-900',
  },
  due_today: {
    label: 'مستحق اليوم',
    cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
    printCls: 'border-amber-700 bg-amber-50 text-amber-900',
  },
  partial: {
    label: 'مدفوع جزئياً',
    cls: 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300',
    printCls: 'border-sky-700 bg-sky-50 text-sky-900',
  },
  upcoming: {
    label: 'قادم',
    cls: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
    printCls: 'border-slate-500 bg-slate-50 text-slate-900',
  },
};

export const InstallmentPrintModal: React.FC<InstallmentPrintModalProps> = ({
  plan: initialPlan,
  initialMode = 'schedule',
  initialInstallmentNumber,
  onClose,
}) => {
  const {
    currentTenant,
    branches,
    customers,
    salesReps,
    storeDeliveryZones,
    installmentPlans,
    formatMoney,
    notifyToast,
    can,
  } = usePos();

  const plan = useMemo(
    () => installmentPlans.find((p) => p.id === initialPlan.id) || initialPlan,
    [initialPlan, installmentPlans]
  );

  const canCollect = can('installments.manage') || can('accounting.receipt');
  const canEdit = can('installments.manage') || can('invoice.edit');
  const [payingInstallmentNumber, setPayingInstallmentNumber] = useState<number | null>(null);
  const [showEditModal, setShowEditModal] = useState(false);
  const [mode, setMode] = useState<InstallmentPrintMode>(initialMode);
  const instPrintRef = useRef<HTMLDivElement>(null);
  const [selectedNumber, setSelectedNumber] = useState<number>(
    initialInstallmentNumber ||
      getNextUnpaidInstallment(plan)?.number ||
      plan.installments[0]?.number ||
      1
  );

  const branch = useMemo(
    () => branches.find((b) => b.id === plan.branchId),
    [branches, plan.branchId]
  );

  const customerLoc = useMemo(() => {
    const cust = customers.find((c) => c.id === plan.customerId);
    return formatCustomerReceiptLocation(
      {
        deliveryZoneId: plan.customerDeliveryZoneId || cust?.deliveryZoneId,
        governorate: plan.customerGovernorate || cust?.governorate,
        district: plan.customerDistrict || cust?.district,
        village: plan.customerVillage || cust?.village,
        address: plan.customerAddress || cust?.address,
      },
      storeDeliveryZones
    );
  }, [customers, plan, storeDeliveryZones]);

  const repInfo = useMemo(() => {
    const found = plan.salesRepId ? salesReps.find((r) => r.id === plan.salesRepId) : undefined;
    return {
      name: found?.name || plan.salesRepName || '',
      phone: found?.phone || plan.salesRepPhone || '',
    };
  }, [plan.salesRepId, plan.salesRepName, plan.salesRepPhone, salesReps]);

  const logoUrl = currentTenant.settings.logoDataUrl || '';
  const companyPhone = branch?.phone || currentTenant.settings.companyPhone || '';
  const companyAddress = branch?.address || currentTenant.settings.companyAddress || '';
  const taxNumber = currentTenant.settings.companyTaxNumber || '';
  const decimals = currentTenant.settings.decimals;
  const todayIso = getTodayIsoDate();

  const receiptItems: InstallmentItem[] = useMemo(() => {
    if (mode === 'all_receipts') {
      return [...plan.installments].sort((a, b) => a.number - b.number);
    }
    if (mode === 'single_receipt') {
      const found =
        plan.installments.find((i) => i.number === selectedNumber) ||
        plan.installments[0];
      return found ? [found] : [];
    }
    return [];
  }, [mode, plan.installments, selectedNumber]);

  const paidCount = useMemo(
    () => plan.installments.filter((it) => it.paidAmount >= it.amount - 0.0009).length,
    [plan.installments]
  );

  const handlePrint = () => {
    window.print();
  };

  const handleExportCsv = () => {
    exportCsv(
      `installment-schedule-${plan.planNumber}-${plan.invoiceNumber}.csv`,
      [
        'رقم الخطة',
        'رقم الفاتورة',
        'العميل',
        'هاتف العميل',
        'المندوب',
        'هاتف المندوب',
        'تسلسل القسط',
        'تاريخ الاستحقاق',
        'قيمة القسط',
        'المدفوع',
        'المتبقي',
        'الحالة',
        'تاريخ السداد',
      ],
      plan.installments.map((it) => {
        const st = getInstallmentComputedStatus(it);
        return [
          plan.planNumber,
          plan.invoiceNumber,
          plan.customerName,
          plan.customerPhone || '',
          repInfo.name,
          repInfo.phone,
          getInstallmentSequenceLabel(it.number, plan.installmentCount),
          it.dueDate,
          it.amount,
          it.paidAmount,
          st.remaining,
          STATUS_BADGE[st.status].label,
          it.paidAt ? it.paidAt.slice(0, 10) : '',
        ];
      })
    );
    notifyToast('success', 'تم تصدير جدول الأقساط إلى ملف CSV.');
  };

  const installmentShareText = useMemo(() => {
    const nextItem = getNextUnpaidInstallment(plan);
    return [
      `${currentTenant.name}`,
      `خطة تقسيط: ${plan.planNumber} | فاتورة: ${plan.invoiceNumber}`,
      `العميل: ${plan.customerName}`,
      repInfo.name ? `المندوب: ${repInfo.name}${repInfo.phone ? ` (${repInfo.phone})` : ''}` : '',
      `إجمالي الفاتورة: ${formatMoney(plan.totalAmount)}`,
      `المقدم: ${formatMoney(plan.downPayment)}`,
      `المبلغ المقسط: ${formatMoney(plan.financedAmount)}`,
      `المدفوع من الأقساط: ${formatMoney(plan.totalPaidInstallments)}`,
      `المتبقي الإجمالي: ${formatMoney(plan.remainingBalance)}`,
      nextItem
        ? `القسط القادم: ${getInstallmentSequenceLabel(nextItem.number, plan.installmentCount)} بمبلغ ${formatMoney(
            nextItem.amount - nextItem.paidAmount
          )} بتاريخ ${nextItem.dueDate}`
        : 'تم سداد جميع الأقساط بالكامل.',
    ]
      .filter(Boolean)
      .join('\n');
  }, [currentTenant.name, formatMoney, plan, repInfo.name, repInfo.phone]);

  const handleShare = async () => {
    await shareOrCopyText({
      title: `جدول أقساط ${plan.planNumber}`,
      text: installmentShareText,
      notify: notifyToast,
    });
  };

  const whatsappUrl = useMemo(() => {
    const nextItem = getNextUnpaidInstallment(plan);
    const text = [
      `مرحباً ${plan.customerName}،`,
      `ملخص خطة التقسيط رقم ${plan.planNumber} (فاتورة ${plan.invoiceNumber}):`,
      `المتبقي: ${formatMoney(plan.remainingBalance)} من أصل ${formatMoney(plan.financedAmount)}.`,
      nextItem
        ? `القسط القادم: ${getInstallmentSequenceLabel(
            nextItem.number,
            plan.installmentCount
          )} بقيمة ${formatMoney(nextItem.amount - nextItem.paidAmount)} ويستحق في ${nextItem.dueDate}.`
        : 'تم سداد كامل الأقساط بنجاح، شكراً لتعاملكم معنا.',
      repInfo.name ? `للتواصل مع المندوب ${repInfo.name}: ${repInfo.phone || companyPhone}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    return buildWhatsAppShareUrl(plan.customerPhone, text);
  }, [companyPhone, formatMoney, plan, repInfo.name, repInfo.phone]);

  const renderLogo = (sizeClass: string) => {
    if (logoUrl) {
      return (
        <img
          src={logoUrl}
          alt={currentTenant.name}
          className={`${sizeClass} object-contain shrink-0 rounded-md border border-slate-200 bg-white p-0.5`}
        />
      );
    }
    const initials = (currentTenant.name || 'ش')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0])
      .join('');
    return (
      <div
        className={`${sizeClass} rounded-md flex items-center justify-center text-white font-extrabold text-xs shrink-0 border border-slate-800/20`}
        style={{ backgroundColor: currentTenant.logoSvgColor || '#0f766e' }}
      >
        {initials}
      </div>
    );
  };

  /**
   * Renders a crisp installment receipt sized EXACTLY to:
   * - Width: full A4 width (210mm)
   * - Height: 1/3 A4 height (99mm)
   * When printing all receipts, 3 receipts fit per A4 portrait sheet seamlessly.
   */
  const renderReceiptCard = (item: InstallmentItem, index: number) => {
    const seqLabel = getInstallmentSequenceLabel(item.number, plan.installmentCount);
    const itemStatus = getInstallmentComputedStatus(item, todayIso);
    const nextItem = plan.installments.find((i) => i.number === item.number + 1) || null;
    const remainingAfterThis = getRemainingAfterInstallment(plan, item.number, decimals);
    const lastPayment =
      item.payments && item.payments.length > 0
        ? item.payments[item.payments.length - 1]
        : null;
    const activeVoucherNumber = getInstallmentVoucherNumber(item) || lastPayment?.voucherNumber;
    const isPaid = itemStatus.status === 'paid';
    const paidChannelLabel =
      lastPayment?.channel === 'bank'
        ? 'تحويل/بنكي'
        : lastPayment?.channel === 'cash'
        ? 'نقدي'
        : '';

    const needsPageBreak = mode === 'all_receipts' && index > 0 && index % 3 === 0;

    return (
      <div
        key={item.number}
        dir="rtl"
        className={`installment-receipt-card ${
          mode === 'single_receipt' ? 'installment-receipt-card-single' : ''
        } ${
          needsPageBreak ? 'installment-receipt-page-break' : ''
        } mx-auto w-full max-w-[210mm] min-h-[99mm] bg-white text-slate-900 border border-slate-400 border-b-2 border-b-dashed border-b-slate-600 rounded-lg shadow-sm px-5 py-3 flex flex-col justify-between gap-2 print:text-black`}
      >
        {/* ROW 1: Header (Logo + Company Info | Receipt Title + Sequence + Ref) */}
        <div className="flex items-center justify-between gap-3 border-b-2 border-slate-900 pb-2">
          <div className="flex items-center gap-3 min-w-0">
            {renderLogo('w-14 h-14 print:w-[15mm] print:h-[15mm]')}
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
                {isPaid ? 'إيصال سداد قسط' : 'إيصال استحقاق قسط'}
              </span>
              <span className="px-3 py-1 rounded border-2 border-teal-800 bg-teal-50 text-teal-950 text-[13px] font-black tabular-nums">
                {seqLabel}
              </span>
            </div>
            <div className="text-[11.5px] text-slate-800 font-mono tabular-nums flex items-center gap-2">
              <span>خطة: <strong>{plan.planNumber}</strong></span>
              <span>·</span>
              <span>فاتورة: <strong>{plan.invoiceNumber}</strong></span>
              {activeVoucherNumber && (
                <>
                  <span>·</span>
                  <span>سند: <strong>{activeVoucherNumber}</strong></span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* ROW 2: Structured 3-Column Info Strip (Customer | Invoice Summary | Sales Rep + Phone) */}
        <div className="grid grid-cols-3 gap-2.5 text-[12px] leading-snug">
          {/* Customer Box */}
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

          {/* Invoice & Plan Box */}
          <div className="rounded-md border border-slate-400 bg-slate-50/80 px-3 py-2 flex flex-col justify-center">
            <div className="text-[10.5px] font-bold text-slate-500">بيانات الفاتورة والخطة</div>
            <div className="flex items-center justify-between gap-1 mt-0.5 text-[12.5px]">
              <span className="text-slate-700 font-semibold">إجمالي الفاتورة:</span>
              <span className="font-black text-slate-950 tabular-nums">
                {formatMoney(plan.totalAmount)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-1 text-[11.5px] mt-0.5">
              <span className="text-slate-700 font-semibold">المقدم / المقسّط:</span>
              <span className="font-extrabold text-slate-900 tabular-nums">
                {formatMoney(plan.downPayment)} / {formatMoney(plan.financedAmount)}
              </span>
            </div>
          </div>

          {/* Sales Rep Box (Explicit Name + Phone) */}
          <div className="rounded-md border border-slate-400 bg-slate-50/80 px-3 py-2 flex flex-col justify-center">
            <div className="text-[10.5px] font-bold text-slate-500">المندوب / المحصل المسؤول</div>
            <div className="font-black text-[14px] text-slate-950 truncate mt-0.5">
              {repInfo.name || '—'}
            </div>
            <div className="text-[12.5px] text-slate-900 font-extrabold mt-0.5 flex items-center gap-1.5">
              <Phone className="w-3.5 h-3.5 text-teal-800 shrink-0 print:text-black" />
              <span className="tabular-nums" dir="ltr">
                {repInfo.phone || 'غير مسجل'}
              </span>
            </div>
          </div>
        </div>

        {/* ROW 3: High-Contrast Financial Breakdown (4 Equal Cells) */}
        <div className="grid grid-cols-4 gap-2.5 text-center flex-1 items-stretch">
          <div className="rounded-md border-2 border-slate-900 bg-slate-100/90 px-2.5 py-2 flex flex-col justify-center">
            <div className="text-[11px] font-extrabold text-slate-700">قيمة {seqLabel}</div>
            <div className="text-[21px] font-black text-slate-950 tabular-nums leading-tight mt-0.5">
              {formatMoney(item.amount)}
            </div>
            {item.isLastAdjusted && (
              <div className="text-[10px] font-extrabold text-amber-800 mt-0.5">دفعة أخيرة معدّلة</div>
            )}
          </div>

          <div className="rounded-md border border-slate-400 bg-white px-2.5 py-2 flex flex-col justify-center">
            <div className="text-[11px] font-bold text-slate-600">الحالة والسداد</div>
            <div className="mt-1">
              <span
                className={`inline-block px-2.5 py-0.5 rounded border text-[11.5px] font-black ${STATUS_BADGE[itemStatus.status].printCls}`}
              >
                {isPaid ? 'مدفوع بالكامل' : STATUS_BADGE[itemStatus.status].label}
              </span>
            </div>
            <div className="text-[11px] text-slate-800 tabular-nums mt-1 font-bold leading-snug">
              {isPaid && lastPayment ? (
                `${lastPayment.paidAt.slice(0, 10)}${paidChannelLabel ? ` · ${paidChannelLabel}` : ''}`
              ) : item.paidAmount > 0 ? (
                <>
                  <div className="text-emerald-800">مدفوع: {formatMoney(item.paidAmount)}</div>
                  <div className="text-rose-700">متبقي: {formatMoney(itemStatus.remaining)}</div>
                </>
              ) : (
                `استحقاق: ${item.dueDate}`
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
            <div className="text-[11px] font-extrabold text-teal-900">المتبقي بعد هذا القسط</div>
            <div className="text-[20px] font-black text-teal-950 tabular-nums leading-tight mt-0.5">
              {formatMoney(remainingAfterThis)}
            </div>
            <div className="text-[10.5px] text-teal-900 tabular-nums font-bold mt-0.5">
              الاستحقاق: <span dir="ltr">{item.dueDate}</span>
            </div>
          </div>
        </div>

        {/* ROW 4: Signatures & Tear Line Footer */}
        <div className="grid grid-cols-3 gap-4 pt-2 border-t border-slate-400 items-end text-[11.5px] text-slate-800">
          <div className="leading-snug">
            <div className="font-extrabold text-slate-950">
              {isPaid
                ? 'تم استلام المبلغ بنجاح — إيصال رسمي'
                : 'يُرجى الاحتفاظ بهذا الإيصال عند السداد'}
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
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-3 sm:p-5 print:static print:inset-auto print:bg-white print:p-0 print:block">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-5xl max-h-[93vh] flex flex-col overflow-hidden print:max-w-none print:w-full print:max-h-none print:border-0 print:shadow-none print:rounded-none print:overflow-visible">
        {/* Modal Toolbar (hidden when printing) */}
        <div className="print:hidden px-4 sm:px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50 dark:bg-slate-950/60">
          <div>
            <h3 className="font-extrabold text-sm text-slate-900 dark:text-slate-100">
              خطة وإيصالات الأقساط — {plan.planNumber}
            </h3>
            <p className="text-[11px] text-slate-500">
              فاتورة {plan.invoiceNumber} · العميل: {plan.customerName} · {plan.installmentCount} قسط
              {repInfo.name ? ` · المندوب: ${repInfo.name}${repInfo.phone ? ` (${repInfo.phone})` : ''}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            {canEdit && plan.status !== 'cancelled' && (
              <button
                type="button"
                onClick={() => setShowEditModal(true)}
                className="px-3 py-1.5 rounded-lg border border-amber-400 bg-amber-50 dark:bg-amber-950/40 dark:border-amber-800 text-amber-800 dark:text-amber-200 text-xs font-bold hover:bg-amber-100 inline-flex items-center gap-1.5"
              >
                <FileEdit className="w-3.5 h-3.5" />
                <span>تعديل الفاتورة / الجدول</span>
              </button>
            )}
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1.5 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-xs font-bold hover:bg-emerald-100 inline-flex items-center gap-1"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>واتساب</span>
            </a>
            <PdfShareMenu
              targetRef={instPrintRef}
              filename={`installment-${mode}-${plan.planNumber}${mode === 'single_receipt' ? `-${selectedNumber}` : ''}`}
              title={`خطة وإيصالات الأقساط ${plan.planNumber}`}
              shareText={installmentShareText}
              phone={plan.customerPhone}
              format="a4"
              compact
              notify={notifyToast}
            />
            <button
              type="button"
              onClick={handleShare}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              مشاركة نص
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="px-3.5 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-bold hover:bg-teal-800 inline-flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>
                {mode === 'all_receipts'
                  ? `طباعة الإيصالات (${plan.installmentCount})`
                  : mode === 'single_receipt'
                  ? `طباعة قسط ${selectedNumber}`
                  : 'طباعة الجدول'}
              </span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="إغلاق"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Mode Switcher */}
        <div className="print:hidden px-4 sm:px-5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-slate-900 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setMode('schedule')}
              className={`px-3 py-1.5 rounded-lg font-bold border inline-flex items-center gap-1.5 ${
                mode === 'schedule'
                  ? 'bg-slate-900 dark:bg-teal-700 text-white border-transparent'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>جدول الأقساط الكامل</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('single_receipt')}
              className={`px-3 py-1.5 rounded-lg font-bold border inline-flex items-center gap-1.5 ${
                mode === 'single_receipt'
                  ? 'bg-slate-900 dark:bg-teal-700 text-white border-transparent'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>إيصال قسط مفرد</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('all_receipts')}
              className={`px-3 py-1.5 rounded-lg font-bold border inline-flex items-center gap-1.5 ${
                mode === 'all_receipts'
                  ? 'bg-slate-900 dark:bg-teal-700 text-white border-transparent'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
              }`}
            >
              <Printer className="w-3.5 h-3.5" />
              <span>جميع الإيصالات ({plan.installmentCount})</span>
            </button>

            {mode === 'single_receipt' && (
              <select
                value={selectedNumber}
                onChange={(e) => setSelectedNumber(Number(e.target.value))}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-bold"
              >
                {plan.installments.map((it) => (
                  <option key={it.number} value={it.number}>
                    {getInstallmentSequenceLabel(it.number, plan.installmentCount)} — {it.dueDate} ({formatMoney(it.amount)})
                  </option>
                ))}
              </select>
            )}
          </div>

          {mode !== 'schedule' && (
            <span className="text-[11px] text-slate-500 font-semibold">
              المقاس المضبوط للطباعة: عرض ورقة A4 كامل (210 مم) × ارتفاع ثلث الورقة (99 مم) — 3 إيصالات بكل صفحة
            </span>
          )}
        </div>

        {/* Printable Body */}
        <div
          className={`flex-1 overflow-y-auto p-4 sm:p-6 bg-slate-100/80 dark:bg-slate-950 print:overflow-visible print:bg-white print:p-0 ${
            mode !== 'schedule' ? 'installment-receipt-print-wrap' : ''
          }`}
        >
          {mode === 'schedule' ? (
            <div ref={instPrintRef} className="bg-white text-slate-900 border border-slate-200 rounded-xl p-5 space-y-4 print:border-0 print:rounded-none print:p-0">
              {/* Header with Logo */}
              <div className="flex items-start justify-between gap-4 border-b-2 border-slate-900 pb-3">
                <div className="flex items-center gap-3">
                  {renderLogo('w-14 h-14')}
                  <div>
                    <h2 className="text-lg font-extrabold text-slate-900">{currentTenant.name}</h2>
                    <p className="text-xs text-slate-600 mt-0.5">
                      جدول متابعة الأقساط · {branch?.name || 'الفرع الرئيسي'}
                      {companyPhone ? ` · ${companyPhone}` : ''}
                    </p>
                    {companyAddress && (
                      <p className="text-[11px] text-slate-500">{companyAddress}</p>
                    )}
                  </div>
                </div>
                <div className="text-left text-xs space-y-0.5">
                  <div className="font-extrabold text-teal-800">خطة رقم: {plan.planNumber}</div>
                  <div className="text-slate-600">فاتورة رقم: {plan.invoiceNumber}</div>
                  <div className="text-slate-500 tabular-nums" dir="ltr">
                    {plan.createdAt.slice(0, 10)}
                  </div>
                </div>
              </div>

              {/* Customer & Summary Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
                <div className="col-span-2 sm:col-span-2 p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-[10px] text-slate-500">بيانات العميل والمندوب</div>
                  <div className="font-extrabold text-slate-900 mt-0.5">{plan.customerName}</div>
                  <div className="text-[11px] text-slate-600 tabular-nums">
                    {plan.customerPhone || 'بدون هاتف'}
                    {plan.customerAccountNumber ? ` · حساب: ${plan.customerAccountNumber}` : ''}
                  </div>
                  {(customerLoc.geoPath || customerLoc.address) && (
                    <div className="text-[10.5px] text-slate-700 mt-0.5 font-semibold">
                      {customerLoc.geoPath}
                      {customerLoc.geoPath && customerLoc.address ? ' · ' : ''}
                      {customerLoc.address}
                    </div>
                  )}
                  {repInfo.name && (
                    <div className="text-[11px] text-slate-700 mt-0.5 font-semibold flex items-center gap-1.5 flex-wrap">
                      <span>المندوب: {repInfo.name}</span>
                      {repInfo.phone && (
                        <span className="tabular-nums text-teal-800 font-bold" dir="ltr">
                          ({repInfo.phone})
                        </span>
                      )}
                    </div>
                  )}
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-[10px] text-slate-500">إجمالي الفاتورة</div>
                  <div className="font-extrabold text-sm tabular-nums mt-0.5">
                    {formatMoney(plan.totalAmount)}
                  </div>
                  <div className="text-[10px] text-slate-600 tabular-nums">
                    المقدم: {formatMoney(plan.downPayment)}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200">
                  <div className="text-[10px] text-emerald-700">المدفوع من الأقساط</div>
                  <div className="font-extrabold text-sm text-emerald-800 tabular-nums mt-0.5">
                    {formatMoney(plan.totalPaidInstallments)}
                  </div>
                  <div className="text-[10px] text-emerald-700 tabular-nums">
                    {paidCount} / {plan.installmentCount} قسط مدفوع
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200">
                  <div className="text-[10px] text-rose-700">المتبقي للسداد</div>
                  <div className="font-extrabold text-sm text-rose-800 tabular-nums mt-0.5">
                    {formatMoney(plan.remainingBalance)}
                  </div>
                  <div className="text-[10px] text-rose-700 tabular-nums">
                    أصل المقسّط: {formatMoney(plan.financedAmount)}
                  </div>
                </div>
              </div>

              {/* Schedule Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-900 text-white">
                      <th className="py-2 px-2.5 text-right border border-slate-800">التسلسل</th>
                      <th className="py-2 px-2.5 text-right border border-slate-800">تاريخ الاستحقاق</th>
                      <th className="py-2 px-2.5 text-right border border-slate-800">قيمة القسط</th>
                      <th className="py-2 px-2.5 text-right border border-slate-800">المدفوع</th>
                      <th className="py-2 px-2.5 text-right border border-slate-800">المتبقي</th>
                      <th className="py-2 px-2.5 text-right border border-slate-800">الحالة</th>
                      <th className="py-2 px-2.5 text-right border border-slate-800">تاريخ السداد / سند</th>
                      <th className="print:hidden py-2 px-2.5 text-center border border-slate-800">إجراء</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plan.installments.map((it) => {
                      const st = getInstallmentComputedStatus(it, todayIso);
                      const lastPay = it.payments?.[it.payments.length - 1];
                      const isPaid = st.status === 'paid';
                      return (
                        <tr
                          key={it.number}
                          className={`border-b border-slate-200 ${
                            it.isLastAdjusted ? 'bg-amber-50/60' : 'even:bg-slate-50/50'
                          }`}
                        >
                          <td className="py-2 px-2.5 font-bold border border-slate-200 whitespace-nowrap">
                            {getInstallmentSequenceLabel(it.number, plan.installmentCount)}
                            {it.isLastAdjusted && (
                              <span className="mr-1.5 text-[10px] text-amber-700 font-bold">
                                (معدّل)
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-2.5 tabular-nums border border-slate-200" dir="ltr">
                            {it.dueDate}
                          </td>
                          <td className="py-2 px-2.5 font-bold tabular-nums border border-slate-200">
                            {formatMoney(it.amount)}
                          </td>
                          <td className="py-2 px-2.5 font-bold text-emerald-700 tabular-nums border border-slate-200">
                            {formatMoney(it.paidAmount)}
                          </td>
                          <td className="py-2 px-2.5 font-bold text-rose-700 tabular-nums border border-slate-200">
                            {formatMoney(st.remaining)}
                          </td>
                          <td className="py-2 px-2.5 border border-slate-200">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${STATUS_BADGE[st.status].cls}`}
                            >
                              {STATUS_BADGE[st.status].label}
                              {st.status === 'overdue' ? ` (${st.daysOverdue} يوم)` : ''}
                            </span>
                          </td>
                          <td className="py-2 px-2.5 text-[11px] text-slate-600 border border-slate-200 tabular-nums">
                            {lastPay
                              ? `${lastPay.paidAt.slice(0, 10)}${
                                  lastPay.voucherNumber ? ` · ${lastPay.voucherNumber}` : ''
                                }`
                              : '—'}
                          </td>
                          <td className="print:hidden py-1.5 px-2 border border-slate-200 whitespace-nowrap text-center">
                            <div className="inline-flex items-center gap-1">
                              {!isPaid && canCollect && plan.status !== 'cancelled' && (
                                <button
                                  type="button"
                                  onClick={() => setPayingInstallmentNumber(it.number)}
                                  className="px-2 py-1 rounded-md bg-teal-700 text-white text-[10px] font-bold hover:bg-teal-800 inline-flex items-center gap-1"
                                >
                                  <Wallet className="w-3 h-3" />
                                  <span>دفع القسط</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedNumber(it.number);
                                  setMode('single_receipt');
                                }}
                                className="px-2 py-1 rounded-md border border-slate-300 text-slate-700 text-[10px] font-bold hover:bg-slate-100"
                              >
                                إيصال
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-100 font-extrabold text-slate-900">
                      <td colSpan={2} className="py-2 px-2.5 border border-slate-300">
                        الإجمالي الكلي للأقساط ({plan.installmentCount} قسط)
                      </td>
                      <td className="py-2 px-2.5 tabular-nums border border-slate-300">
                        {formatMoney(plan.financedAmount)}
                      </td>
                      <td className="py-2 px-2.5 text-emerald-800 tabular-nums border border-slate-300">
                        {formatMoney(plan.totalPaidInstallments)}
                      </td>
                      <td className="py-2 px-2.5 text-rose-800 tabular-nums border border-slate-300">
                        {formatMoney(plan.remainingBalance)}
                      </td>
                      <td colSpan={2} className="py-2 px-2.5 border border-slate-300 text-[11px]">
                        قيمة القسط الأساسي: {formatMoney(plan.baseInstallmentAmount)} · القسط الأخير:{' '}
                        {formatMoney(plan.lastInstallmentAmount)}
                      </td>
                      <td className="print:hidden border border-slate-300" />
                    </tr>
                  </tfoot>
                </table>
              </div>

              {plan.notes && (
                <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-2.5">
                  <span className="font-bold text-slate-800">ملاحظات: </span>
                  {plan.notes}
                </div>
              )}

              <div className="grid grid-cols-2 gap-8 pt-6 text-xs text-slate-600">
                <div>
                  <div className="font-bold text-slate-800">توقيع الشركة / المحاسب</div>
                  <div className="mt-6 border-b border-dotted border-slate-400" />
                </div>
                <div>
                  <div className="font-bold text-slate-800">توقيع العميل بالإقرار والاستلام</div>
                  <div className="mt-6 border-b border-dotted border-slate-400" />
                </div>
              </div>
            </div>
          ) : (
            <div ref={instPrintRef} className="space-y-4 print:space-y-0">
              {receiptItems.map((item, idx) => renderReceiptCard(item, idx))}
            </div>
          )}
        </div>
      </div>

      {payingInstallmentNumber !== null && (
        <InstallmentPayModal
          plan={plan}
          installmentNumber={payingInstallmentNumber}
          onClose={() => setPayingInstallmentNumber(null)}
          onPaid={() => {
            setSelectedNumber(payingInstallmentNumber);
            setPayingInstallmentNumber(null);
          }}
        />
      )}

      {showEditModal && (
        <InstallmentEditModal
          plan={plan}
          onClose={() => setShowEditModal(false)}
          onSaved={(updated) => {
            setSelectedNumber((curr) =>
              Math.min(curr, Math.max(1, updated.installmentCount))
            );
          }}
        />
      )}
    </div>
  );
};
