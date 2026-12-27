import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  MapPin,
  Package,
  Phone,
  Printer,
  Truck,
  User,
  X,
  XCircle,
} from 'lucide-react';
import { usePos } from '../../context/PosContext';
import { StoreOrder } from '../../types/pos';
import { printDocument } from '../../utils/print';
import { STORE_ORDER_STATUS_LABELS, STORE_PAYMENT_STATUS_LABELS } from '../../utils/storeHelpers';
import { CompanyDocumentHeader } from '../CompanyDocumentHeader';
import { OpenShiftPromptModal } from './OpenShiftPromptModal';

interface StoreOrderDetailPrintModalProps {
  orderId: string;
  onClose: () => void;
  /** Optional read-only driver mode hides cashier/admin transitions */
  mode?: 'admin' | 'driver';
}

export const StoreOrderDetailPrintModal: React.FC<StoreOrderDetailPrintModalProps> = ({
  orderId,
  onClose,
  mode = 'admin',
}) => {
  const {
    currentTenant,
    currentUser,
    storeOrders,
    storeDrivers,
    invoices,
    shifts,
    formatMoney,
    updateStoreOrderStatus,
    acceptAndCompleteOnlineOrder,
    markOnlineOrderPaid,
    notifyToast,
  } = usePos();

  const order: StoreOrder | undefined = useMemo(
    () => storeOrders.find((o) => o.id === orderId),
    [storeOrders, orderId]
  );

  const [selectedDriverId, setSelectedDriverId] = useState<string>(() => order?.driverId || '');
  const [printMode, setPrintMode] = useState<'draft' | 'final'>(() =>
    order && order.status === 'completed' && order.paymentStatus === 'paid' ? 'final' : 'draft'
  );
  const [shiftPromptAction, setShiftPromptAction] = useState<string | null>(null);

  if (!order) return null;

  const branchDrivers = storeDrivers.filter((d) => d.active && d.branchId === order.branchId);
  const effectiveDriverId = selectedDriverId || order.driverId || '';
  const linkedInvoice = order.linkedInvoiceId
    ? invoices.find((i) => i.id === order.linkedInvoiceId)
    : undefined;
  const myOpenShift = shifts.find(
    (s) => s.status === 'open' && s.branchId === order.branchId && s.userId === currentUser.id
  );
  const orderTargetShift =
    (order.linkedShiftId
      ? shifts.find(
          (s) => s.id === order.linkedShiftId && s.status === 'open' && s.branchId === order.branchId
        )
      : undefined) ||
    (order.acceptedByUserId
      ? shifts.find(
          (s) =>
            s.status === 'open' &&
            s.branchId === order.branchId &&
            s.userId === order.acceptedByUserId
        )
      : undefined) ||
    myOpenShift;
  const isFinalPaid = order.status === 'completed' && order.paymentStatus === 'paid';
  const geoLine = [order.zoneGovernorate, order.zoneDistrict, order.zoneVillage || order.zoneName]
    .filter(Boolean)
    .join(' — ');

  const triggerPrint = (targetMode: 'draft' | 'final') => {
    setPrintMode(targetMode);
    setTimeout(() => {
      printDocument();
    }, 60);
  };

  const handleAcceptNewOrder = () => {
    if (!myOpenShift) {
      setShiftPromptAction(`قبول الطلب ${order.orderNumber}`);
      return;
    }
    updateStoreOrderStatus(order.id, 'accepted', undefined, { source: 'admin' });
  };

  const handleAssignDriver = () => {
    if (order.status !== 'preparing') {
      notifyToast('warning', 'يُسمح بتعيين السائق من لوحة الإدارة في مرحلة التجهيز فقط.');
      return;
    }
    if (!effectiveDriverId) {
      notifyToast('warning', 'يرجى اختيار سائق أولاً.');
      return;
    }
    updateStoreOrderStatus(order.id, order.status, effectiveDriverId, { source: 'admin' });
  };

  const handleDispatchWithDriver = () => {
    if (order.fulfillmentType === 'delivery' && !effectiveDriverId) {
      notifyToast('warning', 'يرجى تحديد السائق في مرحلة التجهيز قبل تحويل الطلب إلى (في الطريق / مع السائق).');
      return;
    }
    updateStoreOrderStatus(order.id, 'out_for_delivery', effectiveDriverId || undefined, {
      source: 'admin',
    });
  };

  const handleCompleteAndPay = () => {
    if (order.status === 'new' && !myOpenShift) {
      setShiftPromptAction(`إكمال الطلب ${order.orderNumber}`);
      return;
    }
    if (order.linkedInvoiceId) {
      const ok = updateStoreOrderStatus(order.id, 'completed', order.driverId || undefined, {
        source: 'admin',
      });
      if (!ok && order.paymentStatus !== 'paid') {
        markOnlineOrderPaid(order.id, { source: 'admin' });
      }
      setPrintMode('final');
      return;
    }
    if (!orderTargetShift) {
      setShiftPromptAction(`إكمال الطلب ${order.orderNumber}`);
      return;
    }
    const inv = acceptAndCompleteOnlineOrder(order.id, orderTargetShift.id, {
      paymentStatus: 'paid',
      driverId: order.driverId || undefined,
      source: 'admin',
    });
    if (inv) setPrintMode('final');
  };

  const effectivePrintMode = isFinalPaid ? printMode : 'draft';

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5 print:static print:bg-white print:p-0 print:block">
      <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-2xl w-full max-h-[92dvh] overflow-y-auto shadow-2xl border border-slate-200 dark:border-slate-800 print:shadow-none print:max-w-none print:max-h-none print:overflow-visible print:rounded-none print:border-0 print:text-slate-900">
        {/* Print-Only Header */}
        <div className="hidden print:block p-3 pb-2 border-b border-slate-300">
          <CompanyDocumentHeader
            tenant={currentTenant}
            compact
            branchLine={order.branchName}
            subtitle={
              effectivePrintMode === 'final'
                ? `فاتورة نهائية مكتملة — طلب ${order.orderNumber}`
                : `فاتورة مبدئية (غير مكتملة / قيد التجهيز) — طلب ${order.orderNumber}`
            }
          />
          {effectivePrintMode === 'draft' ? (
            <div className="mt-2 border-2 border-dashed border-slate-800 px-3 py-1.5 text-center text-xs font-extrabold">
              ⚠ فاتورة غير مكتملة — قيد التجهيز / التوصيل (لا تُعد إيصال دفع نهائي)
            </div>
          ) : (
            <div className="mt-2 border border-slate-800 bg-slate-100 px-3 py-1.5 text-center text-xs font-extrabold">
              ✓ فاتورة مكتملة ومدفوعة — طريقة الدفع: {order.paymentMethodLabel}
              {linkedInvoice ? ` · رقم الفاتورة: ${linkedInvoice.invoiceNumber}` : ''}
            </div>
          )}
        </div>

        {/* Screen Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 print:hidden">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-extrabold text-slate-900 dark:text-slate-50">
                طلب <span className="font-mono text-teal-700 dark:text-teal-400">{order.orderNumber}</span>
              </h3>
              <span
                className={`px-2 py-0.5 rounded-lg text-[11px] font-bold ${
                  order.status === 'new'
                    ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                    : order.status === 'completed'
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : order.status === 'cancelled'
                    ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                    : 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                }`}
              >
                {STORE_ORDER_STATUS_LABELS[order.status]}
              </span>
              <span
                className={`px-2 py-0.5 rounded-lg text-[11px] font-bold ${
                  order.paymentStatus === 'paid'
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                }`}
              >
                {STORE_PAYMENT_STATUS_LABELS[order.paymentStatus]}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
              تاريخ الطلب: {new Date(order.createdAt).toLocaleString('ar-EG')} · الفرع: {order.branchName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 print:p-3">
          {/* Customer & Fulfillment Card */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 rounded-xl p-3.5 print:bg-white print:border-slate-300">
            <div className="flex items-start gap-2">
              <User className="w-4 h-4 text-teal-700 shrink-0 mt-0.5 print:hidden" />
              <div>
                <div className="text-[11px] text-slate-500">العميل</div>
                <div className="font-bold text-slate-900 dark:text-slate-100">{order.customerName}</div>
                <a
                  href={`tel:${order.customerPhone}`}
                  className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-400 font-semibold tabular-nums mt-0.5 print:text-slate-900"
                >
                  <Phone className="w-3 h-3 print:hidden" />
                  <span>{order.customerPhone}</span>
                </a>
              </div>
            </div>

            <div className="flex items-start gap-2">
              <MapPin className="w-4 h-4 text-teal-700 shrink-0 mt-0.5 print:hidden" />
              <div>
                <div className="text-[11px] text-slate-500">الاستلام / المنطقة</div>
                <div className="font-bold text-slate-900 dark:text-slate-100">
                  {order.fulfillmentType === 'pickup' ? 'استلام مباشر من الفرع' : geoLine || 'توصيل للمنزل'}
                </div>
                {order.address && <div className="text-slate-600 dark:text-slate-300 mt-0.5">{order.address}</div>}
              </div>
            </div>

            <div>
              <span className="text-slate-500">طريقة الدفع:</span>{' '}
              <strong className="text-slate-900 dark:text-slate-100">
                {order.paymentMethodLabel} ({STORE_PAYMENT_STATUS_LABELS[order.paymentStatus]})
              </strong>
            </div>

            <div>
              <span className="text-slate-500">السائق المعيّن:</span>{' '}
              <strong className="text-slate-900 dark:text-slate-100">
                {order.driverName || (order.fulfillmentType === 'pickup' ? 'لا يلزم' : 'لم يُعيّن بعد')}
              </strong>
            </div>

            {linkedInvoice && (
              <div>
                <span className="text-slate-500">الفاتورة المرحّلة:</span>{' '}
                <strong className="font-mono text-teal-700 dark:text-teal-400">{linkedInvoice.invoiceNumber}</strong>
              </div>
            )}

            {order.driverSettledAt && (
              <div>
                <span className="text-slate-500">حالة عهدة السائق:</span>{' '}
                <strong className="text-emerald-700 dark:text-emerald-400">
                  تمت التسوية ({new Date(order.driverSettledAt).toLocaleDateString('ar-EG')})
                </strong>
              </div>
            )}

            {order.notes && (
              <div className="sm:col-span-2 pt-1.5 border-t border-slate-200/70 dark:border-slate-700/70">
                <span className="text-slate-500">ملاحظات العميل:</span>{' '}
                <strong className="text-slate-900 dark:text-slate-100">{order.notes}</strong>
              </div>
            )}
          </div>

          {/* Items Table */}
          <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl print:border-slate-300">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 print:bg-slate-100">
                <tr>
                  <th className="px-3 py-2 font-bold">المنتج</th>
                  <th className="px-3 py-2 font-bold">التباين</th>
                  <th className="px-3 py-2 font-bold text-center">الكمية</th>
                  <th className="px-3 py-2 font-bold text-center">السعر</th>
                  <th className="px-3 py-2 font-bold text-left">الإجمالي</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {order.items.map((it, idx) => (
                  <tr key={idx}>
                    <td className="px-3 py-2">
                      <div className="font-bold text-slate-900 dark:text-slate-100">{it.name}</div>
                      {it.kind === 'combo' && it.comboItems && it.comboItems.length > 0 && (
                        <div className="text-[11px] text-slate-500 mt-0.5 space-y-0.5">
                          {it.comboItems.map((ci, ciIdx) => (
                            <div key={ciIdx}>
                              • {ci.qty}× {ci.productName}
                              {ci.variantName ? ` (${ci.variantName})` : ''}
                            </div>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{it.variantName || '—'}</td>
                    <td className="px-3 py-2 text-center tabular-nums font-semibold">
                      {it.qty}
                      {it.unitName ? ` ${it.unitName}` : ''}
                    </td>
                    <td className="px-3 py-2 text-center tabular-nums">{formatMoney(it.unitPrice)}</td>
                    <td className="px-3 py-2 text-left font-extrabold tabular-nums">{formatMoney(it.lineTotal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Totals Summary */}
          <div className="space-y-1 text-xs border-t border-slate-200 dark:border-slate-700 pt-3">
            <div className="flex justify-between">
              <span className="text-slate-500">المجموع الفرعي</span>
              <span className="tabular-nums font-semibold">{formatMoney(order.subtotal)}</span>
            </div>
            {order.offerDiscount > 0 && (
              <div className="flex justify-between text-rose-600">
                <span>خصم العروض</span>
                <span className="tabular-nums">-{formatMoney(order.offerDiscount)}</span>
              </div>
            )}
            {order.cartDiscount > 0 && (
              <div className="flex justify-between text-emerald-700">
                <span>خصم السلة</span>
                <span className="tabular-nums">-{formatMoney(order.cartDiscount)}</span>
              </div>
            )}
            {order.couponDiscount > 0 && (
              <div className="flex justify-between text-emerald-700">
                <span>كوبون ({order.couponCode})</span>
                <span className="tabular-nums">-{formatMoney(order.couponDiscount)}</span>
              </div>
            )}
            {order.deliveryFee > 0 && (
              <div className="flex justify-between">
                <span className="text-slate-500">رسوم التوصيل</span>
                <span className="tabular-nums font-semibold">{formatMoney(order.deliveryFee)}</span>
              </div>
            )}
            {order.tax > 0 && (
              <div className="flex justify-between">
                <span className="text-slate-500">الضريبة</span>
                <span className="tabular-nums font-semibold">{formatMoney(order.tax)}</span>
              </div>
            )}
            <div className="flex justify-between text-sm font-extrabold pt-2 border-t border-slate-200 dark:border-slate-700">
              <span>الإجمالي النهائي المطلوب</span>
              <span className="text-teal-700 dark:text-teal-400 tabular-nums">{formatMoney(order.netTotal)}</span>
            </div>
          </div>

          {/* Workflow Banner & Driver Assignment (Admin / Cashier only) */}
          {mode === 'admin' && order.status !== 'cancelled' && (
            <div className="print:hidden space-y-3 border-t border-slate-200 dark:border-slate-800 pt-3">
              {order.fulfillmentType === 'delivery' && order.status === 'preparing' && (
                <div className="flex flex-wrap items-center gap-2 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-xl p-3">
                  <Truck className="w-4 h-4 text-teal-700 shrink-0" />
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                    تعيين السائق (مرحلة التجهيز):
                  </span>
                  <select
                    value={effectiveDriverId}
                    onChange={(e) => setSelectedDriverId(e.target.value)}
                    className="flex-1 min-w-[160px] h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
                  >
                    <option value="">— اختر سائق الفرع —</option>
                    {branchDrivers.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.phone})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleAssignDriver}
                    className="px-3 h-9 rounded-lg border border-teal-700/30 text-teal-800 dark:text-teal-300 bg-teal-500/10 hover:bg-teal-500/20 text-xs font-bold"
                  >
                    حفظ السائق
                  </button>
                </div>
              )}

              {order.fulfillmentType === 'delivery' &&
                (order.status === 'new' || order.status === 'accepted') &&
                !order.driverId && (
                  <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2">
                    لا يتم تعيين السائق من الإدارة إلا في مرحلة <strong>قيد التجهيز</strong> (أو يتعيّن تلقائياً إذا قبل السائق الطلب من بوابة السائق).
                  </div>
                )}

              {!isFinalPaid && (
                <div className="flex items-start gap-2 text-[11px] font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-xl px-3 py-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    هذا الطلب غير مدفوع/غير مكتمل بعد؛ الفاتورة التي تُطبع حالياً ستكون بصيغة <strong>«فاتورة غير مكتملة»</strong> ولن تُغلق الوردية قبل تحصيلها وتسوية عهدة السائق.
                  </span>
                </div>
              )}

              {/* Primary Stage Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {order.status === 'new' && (
                    <>
                      <button
                        type="button"
                        onClick={handleAcceptNewOrder}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>قبول الطلب</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => updateStoreOrderStatus(order.id, 'cancelled', undefined, { source: 'admin' })}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-xs font-bold"
                      >
                        <XCircle className="w-4 h-4" />
                        <span>رفض / إلغاء</span>
                      </button>
                    </>
                  )}

                  {order.status === 'accepted' && (
                    <button
                      type="button"
                      onClick={() => updateStoreOrderStatus(order.id, 'preparing')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold"
                    >
                      <Package className="w-4 h-4" />
                      <span>بدء التجهيز</span>
                    </button>
                  )}

                  {order.status === 'preparing' && (
                    <>
                      {order.fulfillmentType === 'delivery' ? (
                        <button
                          type="button"
                          onClick={handleDispatchWithDriver}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold"
                        >
                          <Truck className="w-4 h-4" />
                          <span>تسليم للسائق (في الطريق)</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={handleCompleteAndPay}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
                        >
                          <Check className="w-4 h-4" />
                          <span>إكمال الطلب وتحويله لمدفوع والوردية</span>
                        </button>
                      )}
                    </>
                  )}

                  {order.status === 'out_for_delivery' && (
                    <button
                      type="button"
                      onClick={handleCompleteAndPay}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
                    >
                      <Check className="w-4 h-4" />
                      <span>إكمال وتحصيل وتحويل للوردية</span>
                    </button>
                  )}

                  {order.status === 'completed' && order.paymentStatus !== 'paid' && (
                    <button
                      type="button"
                      onClick={handleCompleteAndPay}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
                    >
                      <Check className="w-4 h-4" />
                      <span>تأكيد الدفع الفعلي</span>
                    </button>
                  )}
                </div>

                {/* Print Buttons */}
                <div className="flex flex-wrap items-center gap-2">
                  {!isFinalPaid ? (
                    <button
                      type="button"
                      onClick={() => triggerPrint('draft')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-amber-400/70 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100 text-xs font-bold"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>طباعة فاتورة غير مكتملة</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => triggerPrint('final')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 text-xs font-bold"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>طباعة الفاتورة النهائية</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Timeline footer */}
          <div className="print:hidden flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800">
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3 h-3" />
              إنشاء: {new Date(order.createdAt).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}
            </span>
            {order.assignedToDriverAt && (
              <span>إسناد للسائق: {new Date(order.assignedToDriverAt).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}</span>
            )}
            {order.pickedUpAt && (
              <span>خروج للتوصيل: {new Date(order.pickedUpAt).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}</span>
            )}
            {order.completedAt && (
              <span>اكتمال: {new Date(order.completedAt).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}</span>
            )}
          </div>
        </div>
      </div>

      {shiftPromptAction && (
        <OpenShiftPromptModal
          branchId={order.branchId}
          branchName={order.branchName}
          actionLabel={shiftPromptAction}
          onClose={() => setShiftPromptAction(null)}
        />
      )}
    </div>
  );
};
