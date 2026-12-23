import React from 'react';
import { ArrowLeft, CheckCircle2, Clock, Package, Printer, Truck } from 'lucide-react';
import { usePos } from '../../context/PosContext';
import { StoreOrderStatus } from '../../types/pos';
import { printDocument } from '../../utils/print';

const COLUMNS: Array<{
  id: StoreOrderStatus;
  title: string;
  next?: StoreOrderStatus;
  nextLabel?: string;
  icon: React.ComponentType<{ className?: string }>;
  headerCls: string;
}> = [
  { id: 'new', title: 'جديد', next: 'accepted', nextLabel: 'قبول', icon: Clock, headerCls: 'border-amber-400 text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30' },
  { id: 'accepted', title: 'مقبول', next: 'preparing', nextLabel: 'بدء التجهيز', icon: CheckCircle2, headerCls: 'border-sky-400 text-sky-800 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/30' },
  { id: 'preparing', title: 'قيد التجهيز', next: 'out_for_delivery', nextLabel: 'جاهز / للتوصيل', icon: Package, headerCls: 'border-indigo-400 text-indigo-800 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/30' },
  { id: 'out_for_delivery', title: 'في الطريق', next: 'completed', nextLabel: 'إكمال', icon: Truck, headerCls: 'border-teal-400 text-teal-800 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/30' },
  { id: 'completed', title: 'مكتمل', icon: CheckCircle2, headerCls: 'border-emerald-400 text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/30' },
];

export const FulfillmentBoardPanel: React.FC = () => {
  const { storeOrders, updateStoreOrderStatus, formatMoney } = usePos();

  return (
    <div className="space-y-3 text-xs">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="font-bold text-sm">لوحة تجهيز ومتابعة طلبات المتجر (Kanban)</h3>
          <p className="text-[11px] text-slate-500">حرّك كل طلب بين المراحل حتى التسليم بنقرة واحدة.</p>
        </div>
        <button
          type="button"
          onClick={() => printDocument()}
          className="no-print inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
        >
          <Printer className="w-3.5 h-3.5" />
          <span>طباعة اللوحة</span>
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-5 gap-3 items-start">
        {COLUMNS.map((col) => {
          const Icon = col.icon;
          const items = storeOrders.filter((o) => o.status === col.id);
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
              <div className="p-2 space-y-2 max-h-[60vh] overflow-y-auto">
                {items.length === 0 ? (
                  <div className="py-6 text-center text-[11px] text-slate-400">لا توجد طلبات</div>
                ) : (
                  items.map((o) => (
                    <div
                      key={o.id}
                      className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 space-y-2 shadow-2xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold">{o.orderNumber}</span>
                        <span className="font-bold tabular-nums text-teal-700 dark:text-teal-400">
                          {formatMoney(o.netTotal)}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600 dark:text-slate-300">
                        <div className="font-semibold">{o.customerName}</div>
                        <div className="text-slate-400">
                          {o.fulfillmentType === 'delivery' ? `توصيل · ${o.zoneName || ''}` : 'استلام من الفرع'} ·{' '}
                          {o.items.length} صنف
                        </div>
                      </div>
                      {col.next && (
                        <button
                          type="button"
                          onClick={() => updateStoreOrderStatus(o.id, col.next!)}
                          className="no-print w-full inline-flex items-center justify-center gap-1 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-bold"
                        >
                          <span>{col.nextLabel}</span>
                          <ArrowLeft className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
