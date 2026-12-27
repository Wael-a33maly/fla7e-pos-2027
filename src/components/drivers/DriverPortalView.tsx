import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  MapPin,
  Package,
  Phone,
  Truck,
  Volume2,
  VolumeX,
  Wallet,
  X,
} from 'lucide-react';
import { usePos } from '../../context/PosContext';
import { StoreOrder } from '../../types/pos';
import {
  computeDriverCommission,
  isCashStoreOrder,
  isOrderInDriverCustody,
} from '../../utils/driverHelpers';
import {
  installOrderAlertAutoUnlock,
  isOrderAlertAudioReady,
  playNewOrderSound,
  STORE_ORDER_STATUS_LABELS,
  STORE_PAYMENT_STATUS_LABELS,
  unlockOrderAlertAudio,
} from '../../utils/storeHelpers';
import { StoreOrderDetailPrintModal } from '../store/StoreOrderDetailPrintModal';

export const DriverPortalView: React.FC = () => {
  const {
    branches,
    users,
    shifts,
    currentTenant,
    currentUser,
    storeDrivers,
    storeOrders,
    storeSettings,
    updateStoreOrderStatus,
    formatMoney,
    notifyToast,
  } = usePos();

  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [filter, setFilter] = useState<'available' | 'active' | 'custody' | 'completed'>('active');
  const [audioReady, setAudioReady] = useState<boolean>(() => isOrderAlertAudioReady());
  const [noShiftBranchAlert, setNoShiftBranchAlert] = useState<{
    branchId: string;
    branchName: string;
    orderNumber?: string;
  } | null>(null);

  const myDriver = useMemo(
    () =>
      storeDrivers.find((d) => d.userId === currentUser.id) ||
      storeDrivers.find((d) => d.name === currentUser.name),
    [storeDrivers, currentUser.id, currentUser.name]
  );

  const myBranch = useMemo(
    () => (myDriver ? branches.find((b) => b.id === myDriver.branchId) : undefined),
    [branches, myDriver]
  );

  const hasOpenShiftForBranch = (branchId: string) =>
    shifts.some((s) => s.status === 'open' && s.branchId === branchId);

  const orderUserHasOpenShift = (o: StoreOrder) => {
    if (o.linkedShiftId) {
      return shifts.some(
        (s) => s.id === o.linkedShiftId && s.status === 'open' && s.branchId === o.branchId
      );
    }
    if (o.acceptedByUserId) {
      return shifts.some(
        (s) =>
          s.status === 'open' &&
          s.branchId === o.branchId &&
          s.userId === o.acceptedByUserId
      );
    }
    return hasOpenShiftForBranch(o.branchId);
  };

  const myBranchHasOpenShift = myDriver ? hasOpenShiftForBranch(myDriver.branchId) : false;

  const availableOrders = useMemo(
    () =>
      myDriver
        ? storeOrders.filter(
            (o) =>
              o.fulfillmentType === 'delivery' &&
              !o.driverId &&
              o.branchId === myDriver.branchId &&
              (o.status === 'new' || o.status === 'accepted' || o.status === 'preparing')
          )
        : [],
    [storeOrders, myDriver]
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

  // Keep browser audio unlocked for drivers (including mobile screens where TopStatusBar button is hidden)
  useEffect(() => {
    installOrderAlertAutoUnlock(storeSettings.customAlertSoundDataUrl);
    const syncAudioState = () => setAudioReady(isOrderAlertAudioReady());
    window.addEventListener('pointerdown', syncAudioState, { passive: true });
    window.addEventListener('touchstart', syncAudioState, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', syncAudioState);
      window.removeEventListener('touchstart', syncAudioState);
    };
  }, [storeSettings.customAlertSoundDataUrl]);

  useEffect(() => {
    const onShowAvailable = () => setFilter('available');
    window.addEventListener('mizan_driver_show_available', onShowAvailable);
    return () => window.removeEventListener('mizan_driver_show_available', onShowAvailable);
  }, []);

  // Play an alert chime whenever a new available or newly assigned delivery order arrives on the driver screen
  const seenDriverOrderIdsRef = useRef<Set<string>>(new Set());
  const seenDriverOrdersInitRef = useRef(false);
  useEffect(() => {
    if (!myDriver) return;
    const relevantIds = [...availableOrders, ...activeOrders].map((o) => o.id);
    if (!seenDriverOrdersInitRef.current) {
      seenDriverOrderIdsRef.current = new Set(relevantIds);
      seenDriverOrdersInitRef.current = true;
      return;
    }
    const newlyArrived = relevantIds.some((id) => !seenDriverOrderIdsRef.current.has(id));
    seenDriverOrderIdsRef.current = new Set(relevantIds);
    if (newlyArrived && storeSettings.soundAlertEnabled) {
      void playNewOrderSound(storeSettings.customAlertSoundDataUrl);
    }
  }, [
    activeOrders,
    availableOrders,
    myDriver,
    storeSettings.customAlertSoundDataUrl,
    storeSettings.soundAlertEnabled,
  ]);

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

  const handleDriverAcceptOrder = (o: StoreOrder) => {
    if (!orderUserHasOpenShift(o)) {
      setNoShiftBranchAlert({
        branchId: o.branchId,
        branchName: o.branchName || myBranch?.name || 'الفرع',
        orderNumber: o.orderNumber,
      });
      return;
    }
    const nextStatus = o.status === 'new' ? 'accepted' : o.status;
    const ok = updateStoreOrderStatus(o.id, nextStatus, myDriver.id, {
      source: 'driver_portal',
    });
    if (ok) {
      setFilter('active');
      if (storeSettings.soundAlertEnabled) {
        setTimeout(() => {
          void playNewOrderSound(storeSettings.customAlertSoundDataUrl).then((played) => {
            if (played || isOrderAlertAudioReady()) setAudioReady(true);
          });
        }, 40);
      }
    }
  };

  const handleDriverCompleteOrder = (o: StoreOrder) => {
    if (!orderUserHasOpenShift(o) && !o.linkedInvoiceId) {
      setNoShiftBranchAlert({
        branchId: o.branchId,
        branchName: o.branchName || myBranch?.name || 'الفرع',
        orderNumber: o.orderNumber,
      });
      return;
    }
    updateStoreOrderStatus(o.id, 'completed', myDriver.id, {
      source: 'driver_portal',
    });
  };

  const displayedOrders =
    filter === 'available'
      ? availableOrders
      : filter === 'active'
      ? activeOrders
      : filter === 'custody'
      ? custodyOrders
      : completedOrders;

  const dailyTarget = myDriver.dailyTargetOrders || 0;
  const monthlyTarget = myDriver.monthlyTargetOrders || 0;
  const monthCompleted = monthCommission?.completedCount || 0;

  const alertBranch = noShiftBranchAlert
    ? branches.find((b) => b.id === noShiftBranchAlert.branchId)
    : undefined;
  const alertBranchStaff = noShiftBranchAlert
    ? users.filter(
        (u) =>
          u.active !== false &&
          u.role !== 'driver' &&
          (u.branchId === noShiftBranchAlert.branchId || u.branchId === 'all')
      )
    : [];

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
            {myBranch ? `${myBranch.name} · ` : ''}
            {myDriver.phone} {myDriver.vehicleInfo ? `· ${myDriver.vehicleInfo}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {storeSettings.soundAlertEnabled && (
            <button
              type="button"
              onClick={async () => {
                const ok = await unlockOrderAlertAudio(storeSettings.customAlertSoundDataUrl);
                setAudioReady(ok || isOrderAlertAudioReady());
                if (ok) notifyToast('success', 'تم تفعيل واختبار صوت تنبيهات الطلبات للسائق بنجاح.');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors ${
                audioReady
                  ? 'border-teal-200 bg-teal-50 text-teal-800 dark:border-teal-800/60 dark:bg-teal-950/40 dark:text-teal-300'
                  : 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200'
              }`}
            >
              {audioReady ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              <span>{audioReady ? 'الصوت جاهز' : 'تفعيل الصوت'}</span>
            </button>
          )}
          <div className="text-xs font-bold px-3 py-1.5 rounded-xl bg-teal-500/12 text-teal-700 dark:text-teal-300">
            مكتمل اليوم: {completedToday} طلب
          </div>
        </div>
      </div>

      {/* No Open Shift Notice */}
      {!myBranchHasOpenShift && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-3.5 text-xs text-amber-900 dark:text-amber-200">
          <div className="flex items-start gap-2 font-bold">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>
              لا توجد وردية مفتوحة حالياً في {myBranch?.name || 'الفرع'} — يرجى الاتصال بمستخدم الفرع لفتح وردية قبل قبول أو إقفال أي طلب.
            </span>
          </div>
          {myBranch?.phone && (
            <a
              href={`tel:${myBranch.phone}`}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold tabular-nums shrink-0"
            >
              <Phone className="w-3.5 h-3.5" />
              <span>اتصال بالفرع: {myBranch.phone}</span>
            </a>
          )}
        </div>
      )}

      {/* Live Custody & Commission Tiles */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="ui-stat-tile p-3.5">
          <div className="text-[11px] font-semibold text-slate-500">طلبات قيد التوصيل</div>
          <div className="text-2xl font-bold tabular-nums mt-1 text-sky-600">{activeOrders.length}</div>
          {availableOrders.length > 0 && (
            <div className="text-[10px] font-bold text-amber-600">
              {availableOrders.length} طلب متاح للقبول
            </div>
          )}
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
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'available' as const, label: `متاحة للقبول (${availableOrders.length})` },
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
            const isAvailable = filter === 'available' && !o.driverId;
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
                      {o.status === 'completed' && o.paymentStatus === 'paid' && !o.driverSettledAt && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300">
                          مكتمل ومدفوع — في العهدة للتسوية
                        </span>
                      )}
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

                  {isAvailable && (
                    <button
                      type="button"
                      onClick={() => handleDriverAcceptOrder(o)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>قبول الطلب وتعييني</span>
                    </button>
                  )}

                  {!isAvailable && o.status === 'accepted' && (
                    <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-sky-500/12 text-sky-700 dark:text-sky-300 text-xs font-bold">
                      تم القبول — بانتظار التجهيز في الفرع
                    </span>
                  )}

                  {!isAvailable && o.status === 'preparing' && (
                    <button
                      type="button"
                      onClick={() => {
                        const ok = updateStoreOrderStatus(o.id, 'out_for_delivery', myDriver.id, {
                          source: 'driver_portal',
                        });
                        if (ok && storeSettings.soundAlertEnabled) {
                          void playNewOrderSound(storeSettings.customAlertSoundDataUrl);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold"
                    >
                      <Truck className="w-3.5 h-3.5" />
                      <span>استلمت الطلب (في الطريق)</span>
                    </button>
                  )}

                  {!isAvailable && o.status === 'out_for_delivery' && (
                    <button
                      type="button"
                      onClick={() => handleDriverCompleteOrder(o)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>تم التسليم والتحصيل (مكتمل ومدفوع)</span>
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

      {noShiftBranchAlert && (
        <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300 flex items-center justify-center">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-slate-50">
                    لا توجد وردية مفتوحة في الفرع
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {noShiftBranchAlert.branchName}
                    {noShiftBranchAlert.orderNumber ? ` · طلب ${noShiftBranchAlert.orderNumber}` : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setNoShiftBranchAlert(null)}
                className="p-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 p-3 text-amber-900 dark:text-amber-200 font-semibold leading-relaxed">
                لا يمكن قبول أو إكمال الطلب حالياً لأن <strong>{noShiftBranchAlert.branchName}</strong> لا يملك وردية مفتوحة. يرجى الاتصال بمستخدم أو مسؤول الفرع لفتح وردية جديدة.
              </div>

              {alertBranch?.phone && (
                <a
                  href={`tel:${alertBranch.phone}`}
                  className="w-full inline-flex items-center justify-center gap-2 h-10 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold tabular-nums"
                >
                  <Phone className="w-4 h-4" />
                  <span>اتصال بفرع {alertBranch.name}: {alertBranch.phone}</span>
                </a>
              )}

              {alertBranchStaff.length > 0 && (
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3 space-y-1">
                  <div className="font-bold text-slate-700 dark:text-slate-300">
                    مستخدمو الفرع المسؤولون عن فتح الوردية:
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {alertBranchStaff.slice(0, 6).map((u) => (
                      <span
                        key={u.id}
                        className="px-2 py-0.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-semibold text-[11px]"
                      >
                        {u.name}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setNoShiftBranchAlert(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-bold hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  إغلاق
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

