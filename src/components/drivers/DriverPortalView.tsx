import React, { useMemo, useState } from 'react';
import {
  Award,
  CheckCircle2,
  MapPin,
  Package,
  Phone,
  Truck,
  Wallet,
} from 'lucide-react';
import { usePos } from '../../context/PosContext';
import {
  computeDriverCommission,
  isCashStoreOrder,
  isOrderInDriverCustody,
} from '../../utils/driverHelpers';
import { STORE_ORDER_STATUS_LABELS, STORE_PAYMENT_STATUS_LABELS } from '../../utils/storeHelpers';
import { StoreOrderDetailPrintModal } from '../store/StoreOrderDetailPrintModal';

export const DriverPortalView: React.FC = () => {
  const {
    currentTenant,
    currentUser,
    storeDrivers,
    storeOrders,
    updateStoreOrderStatus,
    formatMoney,
  } = usePos();

  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [filter, setFilter] = useState<'active' | 'custody' | 'completed'>('active');

  const myDriver = useMemo(
    () =>
      storeDrivers.find((d) => d.userId === currentUser.id) ||
      storeDrivers.find((d) => d.name === currentUser.name),
    [storeDrivers, currentUser.id, currentUser.name]
  );

  const myOrders = useMemo(
    () => (myDriver ? storeOrders.filter((o) => o.driverId === myDriver.id) : []),
    [storeOrders, myDriver]
  );

  const activeOrders = useMemo(
    () =>
      myOrders.filter(
        (o) => o.status === 'preparing' || o.status === 'out_for_delivery' || o.status === 'accepted'
      ),
    [myOrders]
  );

  const custodyOrders = useMemo(
    () => myOrders.filter(isOrderInDriverCustody),
    [myOrders]
  );

  const completedOrders = useMemo(
    () => myOrders.filter((o) => o.status === 'completed'),
    [myOrders]
  );

  const custodyCash = custodyOrders
    .filter(isCashStoreOrder)
    .reduce((s, o) => s + (o.netTotal || 0), 0);
  const custodyTotal = custodyOrders.reduce((s, o) => s + (o.netTotal || 0), 0);

  const monthCommission = useMemo(() => {
    if (!myDriver) return null;
    const now = new Date();
    const startMs = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0).getTime();
    const endMs = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59).getTime();
    return computeDriverCommission(
      myDriver,
      storeOrders,
      startMs,
      endMs,
      currentTenant.settings.decimals
    );
  }, [myDriver, storeOrders, currentTenant.settings.decimals]);

  const todayKey = new Date().toISOString().slice(0, 10);
  const completedToday = useMemo(
    () =>
      completedOrders.filter((o) =>
        (o.completedAt || o.updatedAt || o.createdAt).startsWith(todayKey)
      ).length,
    [completedOrders, todayKey]
  );

  if (!myDriver) {
    return (
      <div className="max-w-lg mx-auto mt-12 ui-surface-card p-8 text-center space-y-2">
        <Truck className="w-10 h-10 mx-auto text-slate-400" />
        <h2 className="text-base font-extrabold">حسابك غير مرتبط ببطاقة سائق بعد</h2>
        <p className="text-xs text-slate-500">
          يرجى من مدير الفرع ربط هذا المستخدم ببطاقة سائق داخل شاشة «نظام السائقين والعهد» لتظهر لك الطلبات المسندة إليك.
        </p>
      </div>
    );
  }

  const displayedOrders =
    filter === 'active'
      ? activeOrders
      : filter === 'custody'
      ? custodyOrders
      : completedOrders;

  const dailyTarget = myDriver.dailyTargetOrders || 0;
  const monthlyTarget = myDriver.monthlyTargetOrders || 0;
  const monthCompleted = monthCommission?.completedCount || 0;

  return (
    <div className="max-w-4xl mx-auto space-y-4">
      {/* Driver Welcome Header */}
      <div className="ui-surface-card p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-extrabold flex items-center gap-2 text-slate-900 dark:text-slate-50">
            <Truck className="w-5 h-5 text-teal-700 dark:text-teal-400" />
            <span>بوابة السائق — {myDriver.name}</span>
          </h1>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {myDriver.phone} {myDriver.vehicleInfo ? `· ${myDriver.vehicleInfo}` : ''}
          </p>
        </div>
        <div className="text-xs font-bold px-3 py-1.5 rounded-xl bg-teal-500/12 text-teal-700 dark:text-teal-300">
          مكتمل اليوم: {completedToday} طلب
        </div>
      </div>

      {/* Live Custody & Commission Tiles */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="ui-stat-tile p-3.5">
          <div className="text-[11px] font-semibold text-slate-500">طلبات قيد التوصيل</div>
          <div className="text-2xl font-bold tabular-nums mt-1 text-sky-600">{activeOrders.length}</div>
        </div>
        <div className="ui-stat-tile p-3.5">
          <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
            <Wallet className="w-3.5 h-3.5 text-amber-600" />
            <span>عهدتي غير المسواة</span>
          </div>
          <div className="text-lg font-bold tabular-nums mt-1 text-amber-600">
            {custodyOrders.length} · {formatMoney(custodyTotal)}
          </div>
          <div className="text-[10px] text-slate-400">نقدي للتسليم: {formatMoney(custodyCash)}</div>
        </div>
        <div className="ui-stat-tile p-3.5">
          <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
            <Award className="w-3.5 h-3.5 text-teal-700" />
            <span>عمولتي هذا الشهر</span>
          </div>
          <div className="text-lg font-bold tabular-nums mt-1 text-teal-700 dark:text-teal-400">
            {formatMoney(monthCommission?.totalCommission || 0)}
          </div>
          <div className="text-[10px] text-slate-400">{monthCompleted} طلب مكتمل</div>
        </div>
        <div className="ui-stat-tile p-3.5 space-y-1.5">
          <div className="text-[11px] font-semibold text-slate-500">تقدم المكافآت</div>
          {dailyTarget > 0 && (
            <div>
              <div className="flex justify-between text-[10px] font-bold">
                <span>اليومي</span>
                <span className="tabular-nums">{completedToday}/{dailyTarget}</span>
              </div>
              <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden mt-0.5">
                <div
                  className="h-full bg-teal-600 transition-all"
                  style={{ width: `${Math.min(100, (completedToday / dailyTarget) * 100)}%` }}
                />
              </div>
            </div>
          )}
          {monthlyTarget > 0 && (
            <div>
              <div className="flex justify-between text-[10px] font-bold">
                <span>الشهري</span>
                <span className="tabular-nums">{monthCompleted}/{monthlyTarget}</span>
              </div>
              <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden mt-0.5">
                <div
                  className="h-full bg-emerald-600 transition-all"
                  style={{ width: `${Math.min(100, (monthCompleted / monthlyTarget) * 100)}%` }}
                />
              </div>
            </div>
          )}
          {dailyTarget === 0 && monthlyTarget === 0 && (
            <div className="text-[11px] text-slate-400">عمولة ثابتة للطلب</div>
          )}
        </div>
      </div>

      {/* Filter Pills */}
      <div className="flex gap-2">
        {[
          { id: 'active' as const, label: `نشطة (${activeOrders.length})` },
          { id: 'custody' as const, label: `في عهدتي (${custodyOrders.length})` },
          { id: 'completed' as const, label: `مكتملة (${completedOrders.length})` },
        ].map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setFilter(f.id)}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-colors ${
              filter === f.id
                ? 'bg-teal-700 text-white'
                : 'ui-surface-card text-slate-600 dark:text-slate-300'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* Order Cards */}
      <div className="space-y-3">
        {displayedOrders.length === 0 ? (
          <div className="ui-surface-card p-10 text-center text-xs text-slate-400">
            لا توجد طلبات ضمن هذا القسم حالياً.
          </div>
        ) : (
          displayedOrders.map((o) => {
            const geo = [o.zoneGovernorate, o.zoneDistrict, o.zoneVillage || o.zoneName]
              .filter(Boolean)
              .join(' — ');
            return (
              <div key={o.id} className="ui-stat-tile p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-extrabold text-sm text-teal-700 dark:text-teal-400">
                        {o.orderNumber}
                      </span>
                      <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800">
                        {STORE_ORDER_STATUS_LABELS[o.status]}
                      </span>
                      {o.driverSettledAt && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                          تمت تسويته
                        </span>
                      )}
                    </div>
                    <div className="text-sm font-bold mt-1">{o.customerName}</div>
                    <div className="text-xs text-slate-500 flex items-center gap-1 mt-0.5">
                      <MapPin className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                      <span>{geo || 'توصيل'}{o.address ? ` · ${o.address}` : ''}</span>
                    </div>
                  </div>
                  <div className="text-left">
                    <div className="text-base font-extrabold text-teal-700 dark:text-teal-400 tabular-nums">
                      {formatMoney(o.netTotal)}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {o.paymentMethodLabel} · {STORE_PAYMENT_STATUS_LABELS[o.paymentStatus]}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800">
                  <a
                    href={`tel:${o.customerPhone}`}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-xs font-bold tabular-nums"
                  >
                    <Phone className="w-3.5 h-3.5 text-teal-700" />
                    <span>اتصال: {o.customerPhone}</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => setSelectedOrderId(o.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Package className="w-3.5 h-3.5" />
                    <span>التفاصيل ({o.items.length})</span>
                  </button>

                  <div className="flex-1" />

                  {o.status === 'preparing' && (
                    <button
                      type="button"
                      onClick={() => updateStoreOrderStatus(o.id, 'out_for_delivery', myDriver.id)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold"
                    >
                      <Truck className="w-3.5 h-3.5" />
                      <span>استلمت الطلب (في الطريق)</span>
                    </button>
                  )}
                  {o.status === 'out_for_delivery' && (
                    <button
                      type="button"
                      onClick={() => updateStoreOrderStatus(o.id, 'completed', myDriver.id)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>تم التسليم والتحصيل</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {selectedOrderId && (
        <StoreOrderDetailPrintModal
          orderId={selectedOrderId}
          mode="driver"
          onClose={() => setSelectedOrderId(null)}
        />
      )}
    </div>
  );
};
