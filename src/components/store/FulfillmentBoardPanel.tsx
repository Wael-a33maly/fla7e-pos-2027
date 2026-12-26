import React from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Eye,
  Package,
  Printer,
  Truck,
} from 'lucide-react';
import { usePos } from '../../context/PosContext';
import { StoreOrder, StoreOrderStatus } from '../../types/pos';
import { printDocument } from '../../utils/print';

const COLUMNS: Array<{
  id: StoreOrderStatus;
  title: string;
  next?: StoreOrderStatus;
  nextLabel?: string;
  icon: React.ComponentType<{ className?: string }>;
  headerCls: string;
}> = [
  { id: 'new', title: 'جديد', next: 'accepted', nextLabel: 'قبول الطلب', icon: Clock, headerCls: 'border-amber-400 text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30' },
  { id: 'accepted', title: 'مقبول', next: 'preparing', nextLabel: 'تحويل للتجهيز', icon: CheckCircle2, headerCls: 'border-sky-400 text-sky-800 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/30' },
  { id: 'preparing', title: 'قيد التجهيز', next: 'out_for_delivery', nextLabel: 'إرسال للتوصيل', icon: Package, headerCls: 'border-teal-500 text-teal-800 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/30' },
  { id: 'out_for_delivery', title: 'مع السائق', next: 'completed', nextLabel: 'إكمال وتحصيل', icon: Truck, headerCls: 'border-cyan-500 text-cyan-800 dark:text-cyan-300 bg-cyan-50 dark:bg-cyan-950/30' },
  { id: 'completed', title: 'مكتمل (مدفوع)', icon: CheckCircle2, headerCls: 'border-emerald-500 text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/30' },
];

interface FulfillmentBoardPanelProps {
  orders?: StoreOrder[];
  onSelectOrder?: (order: StoreOrder) => void;
}

export const FulfillmentBoardPanel: React.FC<FulfillmentBoardPanelProps> = ({
  orders,
  onSelectOrder,
}) => {
  const { storeOrders, storeDrivers, updateStoreOrderStatus, formatMoney, notifyToast } = usePos();
  const sourceOrders = orders || storeOrders;

  const handleAdvance = (o: StoreOrder, nextStatus: StoreOrderStatus) => {
    // When dispatching a delivery order from preparing, prompt driver assignment if missing
    if (nextStatus === 'out_for_delivery' && o.fulfillmentType === 'delivery' && !o.driverId) {
      notifyToast('warning', 'يرجى تعيين سائق للطلب أولاً قبل تحويله إلى (مع السائق).');
      onSelectOrder?.(o);
      return;
    }
    updateStoreOrderStatus(o.id, nextStatus, o.driverId);
  };

  return (
    <div className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-slate-500">
          اضغط على أي طلب (خاصة الجديدة) لعرض التفاصيل الكاملة أو طباعة فاتورة غير مكتملة / نهائية وتعيين السائق.
        </p>
        <button
          type="button"
          onClick={() => printDocument()}
          className="no-print inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          <Printer className="w-3.5 h-3.5" />
          <span>طباعة اللوحة</span>
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-5 gap-3 items-start">
        {COLUMNS.map((col) => {
          const Icon = col.icon;
          const items = sourceOrders.filter((o) => o.status === col.id);
          return (
            <div
              key={col.id}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 overflow-hidden"
            >
              <div className={`px-3 py-2 border-b-2 flex items-center justify-between font-bold ${col.headerCls}`}>
                <span className="inline-flex items-center gap-1.5">
                  <Icon className="w-3.5 h-3.5" />
                  <span>{col.title}</span>
                </span>
                <span className="tabular-nums text-[11px] px-1.5 py-0.5 rounded bg-white/70 dark:bg-slate-900/70">
                  {items.length}
                </span>
              </div>
              <div className="p-2 space-y-2 max-h-[65vh] overflow-y-auto">
                {items.length === 0 ? (
                  <div className="py-6 text-center text-[11px] text-slate-400">لا توجد طلبات</div>
                ) : (
                  items.map((o) => {
                    const branchDrivers = storeDrivers.filter(
                      (d) => d.active && d.branchId === o.branchId
                    );
                    const isDraft = !(o.status === 'completed' && o.paymentStatus === 'paid');
                    return (
                      <div
                        key={o.id}
                        className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 space-y-2 shadow-2xs hover:border-teal-500/50 transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => onSelectOrder?.(o)}
                          className="w-full text-right space-y-1 group"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-bold text-teal-700 dark:text-teal-400 group-hover:underline">
                              {o.orderNumber}
                            </span>
                            <span className="font-bold tabular-nums text-slate-900 dark:text-slate-100">
                              {formatMoney(o.netTotal)}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-600 dark:text-slate-300">
                            <div className="font-semibold">{o.customerName}</div>
                            <div className="text-slate-400 truncate">
                              {o.fulfillmentType === 'delivery'
                                ? `توصيل · ${o.zoneVillage || o.zoneName || ''}`
                                : 'استلام من الفرع'}{' '}
                              · {o.items.length} صنف
                            </div>
                          </div>
                        </button>

                        {/* Driver picker right inside preparing / out_for_delivery cards */}
                        {o.fulfillmentType === 'delivery' &&
                          (col.id === 'preparing' || col.id === 'out_for_delivery') && (
                            <select
                              value={o.driverId || ''}
                              onChange={(e) =>
                                updateStoreOrderStatus(o.id, o.status, e.target.value || '')
                              }
                              className="w-full h-7 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[11px] font-semibold"
                            >
                              <option value="">تعيين سائق...</option>
                              {branchDrivers.map((d) => (
                                <option key={d.id} value={d.id}>
                                  {d.name}
                                </option>
                              ))}
                            </select>
                          )}

                        <div className="flex items-center gap-1.5 no-print">
                          <button
                            type="button"
                            onClick={() => onSelectOrder?.(o)}
                            className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-bold shrink-0"
                            title={isDraft ? 'التفاصيل وطباعة فاتورة غير مكتملة' : 'التفاصيل والفاتورة النهائية'}
                          >
                            <Eye className="w-3 h-3" />
                            <span>{col.id === 'preparing' ? 'تفاصيل / طباعة' : 'تفاصيل'}</span>
                          </button>

                          {col.next && (
                            <button
                              type="button"
                              onClick={() =>
                                handleAdvance(
                                  o,
                                  o.fulfillmentType === 'pickup' && col.id === 'preparing'
                                    ? 'completed'
                                    : col.next!
                                )
                              }
                              className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-bold text-[11px]"
                            >
                              <span>
                                {o.fulfillmentType === 'pickup' && col.id === 'preparing'
                                  ? 'إكمال (مدفوع)'
                                  : col.nextLabel}
                              </span>
                              <ArrowLeft className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
