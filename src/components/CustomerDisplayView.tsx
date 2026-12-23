import React, { useEffect, useState } from 'react';
import { CheckCircle2, ShoppingBag, Sparkles } from 'lucide-react';
import {
  CustomerDisplayState,
  readLastCustomerDisplay,
  subscribeCustomerDisplay,
} from '../utils/customerDisplaySync';

export const CustomerDisplayView: React.FC<{ embedded?: boolean }> = ({ embedded = false }) => {
  const [state, setState] = useState<CustomerDisplayState | null>(() => readLastCustomerDisplay());

  useEffect(() => {
    return subscribeCustomerDisplay((next) => setState(next));
  }, []);

  const fmt = (n: number) =>
    `${Number(n || 0).toFixed(state?.decimals ?? 3)} ${state?.currency || 'د.ك'}`;

  return (
    <div
      className={`${
        embedded ? 'min-h-[420px] rounded-2xl' : 'min-h-screen w-screen'
      } bg-gradient-to-br from-slate-950 via-teal-950 to-slate-900 text-white flex flex-col justify-between p-6 sm:p-10 select-none`}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-4 border-b border-white/10 pb-5">
        <div className="flex items-center gap-4">
          {state?.logoDataUrl ? (
            <img
              src={state.logoDataUrl}
              alt={state.tenantName}
              className="w-14 h-14 rounded-2xl bg-white p-1.5 object-contain shadow-lg"
            />
          ) : (
            <div className="w-14 h-14 rounded-2xl bg-teal-600 flex items-center justify-center shadow-lg">
              <ShoppingBag className="w-7 h-7 text-white" />
            </div>
          )}
          <div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
              {state?.tenantName || 'أهلاً بكم'}
            </h1>
            <p className="text-sm text-teal-200/80 mt-0.5">{state?.branchName || 'شاشة عرض العميل'}</p>
          </div>
        </div>
        <div className="text-left text-xs text-teal-200/70">
          {state?.status === 'completed'
            ? 'اكتملت الفاتورة'
            : state?.items?.length
            ? `${state.items.length} صنف`
            : 'جاهزة للخدمة'}
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 py-6 flex flex-col justify-center">
        {!state || state.status === 'idle' || state.items.length === 0 ? (
          <div className="text-center space-y-4">
            <Sparkles className="w-14 h-14 text-teal-400 mx-auto" />
            <div className="text-3xl sm:text-4xl font-extrabold">أهلاً وسهلاً بكم</div>
            <p className="text-base text-teal-100/70">
              ستظهر هنا تفاصيل مشترياتكم والإجمالي مباشرةً أثناء مسح الأصناف
            </p>
          </div>
        ) : state.status === 'completed' ? (
          <div className="text-center space-y-5 max-w-lg mx-auto">
            <CheckCircle2 className="w-20 h-20 text-emerald-400 mx-auto" />
            <div className="text-3xl sm:text-4xl font-extrabold text-emerald-300">
              شكراً لتسوقكم معنا!
            </div>
            {state.invoiceNumber && (
              <div className="text-sm font-mono text-white/70">رقم الفاتورة: {state.invoiceNumber}</div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              <div className="rounded-2xl bg-white/10 p-5 border border-white/10">
                <div className="text-xs text-teal-200/80">الصافي المدفوع</div>
                <div className="text-2xl font-extrabold tabular-nums mt-1">{fmt(state.netTotal)}</div>
              </div>
              {typeof state.change === 'number' && state.change > 0 && (
                <div className="rounded-2xl bg-emerald-500/20 p-5 border border-emerald-400/40">
                  <div className="text-xs text-emerald-200">الباقي لكم</div>
                  <div className="text-3xl font-extrabold tabular-nums text-emerald-300 mt-1">
                    {fmt(state.change)}
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
            <div className="lg:col-span-2 bg-white/5 rounded-2xl border border-white/10 divide-y divide-white/10 max-h-[55vh] overflow-y-auto">
              {state.items.map((item) => (
                <div key={item.id} className="p-4 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    {item.imageUrl && (
                      <img
                        src={item.imageUrl}
                        alt=""
                        className="w-12 h-12 rounded-xl object-cover bg-white/10 shrink-0"
                      />
                    )}
                    <div className="min-w-0">
                      <div className="font-bold text-base truncate">{item.name}</div>
                      <div className="text-xs text-teal-200/70 tabular-nums">
                        {item.qty} × {fmt(item.unitPrice)}
                      </div>
                    </div>
                  </div>
                  <div className="font-extrabold text-lg tabular-nums shrink-0">
                    {fmt(item.lineTotal)}
                  </div>
                </div>
              ))}
            </div>

            <div className="rounded-2xl bg-white/10 border border-white/15 p-6 space-y-3">
              <div className="flex justify-between text-sm text-white/80 tabular-nums">
                <span>المجموع الفرعي</span>
                <span>{fmt(state.subtotal)}</span>
              </div>
              {state.discount > 0 && (
                <div className="flex justify-between text-sm text-emerald-300 tabular-nums">
                  <span>الخصم</span>
                  <span>-{fmt(state.discount)}</span>
                </div>
              )}
              {state.tax > 0 && (
                <div className="flex justify-between text-sm text-white/80 tabular-nums">
                  <span>الضريبة ({state.taxRate}%)</span>
                  <span>{fmt(state.tax)}</span>
                </div>
              )}
              <div className="pt-4 border-t border-white/20 flex justify-between items-baseline">
                <span className="text-base font-bold">الإجمالي</span>
                <span className="text-3xl font-extrabold tabular-nums text-teal-300">
                  {fmt(state.netTotal)}
                </span>
              </div>
              {typeof state.change === 'number' && state.change > 0 && (
                <div className="mt-3 p-3 rounded-xl bg-emerald-500/20 border border-emerald-400/30 flex justify-between items-center">
                  <span className="text-sm font-bold text-emerald-200">الباقي للعميل</span>
                  <span className="text-xl font-extrabold tabular-nums text-emerald-300">
                    {fmt(state.change)}
                  </span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="border-t border-white/10 pt-4 text-center text-xs text-teal-100/50">
        نسعد بخدمتكم دائماً — عرض مباشر ومتزامن مع نقطة البيع
      </div>
    </div>
  );
};
