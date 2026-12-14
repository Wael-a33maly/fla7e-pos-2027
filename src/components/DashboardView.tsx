import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  DollarSign,
  Download,
  Eye,
  Lock,
  Receipt,
  RefreshCw,
  ShoppingCart,
  Store,
  TrendingDown,
  TrendingUp,
  User,
  Wallet,
  Warehouse,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { exportCsv, usePos } from '../context/PosContext';
import { Branch, Shift } from '../types/pos';
import { formatDateEn, formatTimeEn } from '../utils/formatters';

export const DashboardView: React.FC = () => {
  const {
    currentTenant,
    branches,
    currentBranch,
    products,
    shifts,
    invoices,
    expenses,
    warehouseInvoices,
    currentUser,
    isSuperAdmin,
    isBranchManager,
    canAccessShift,
    canAccessRecord,
    can,
    formatMoney,
    setActiveTab,
    switchBranch,
    isOnline,
    syncQueueItems,
    syncNow,
    isSyncing,
    notifications,
    pushSubscriptions,
    pushPermission,
    requestPushPermission,
    conflicts,
    resolveConflict,
  } = usePos();

  const [periodFilter, setPeriodFilter] = useState<'today' | 'week' | 'month'>('today');
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'closed'>('all');
  const [selectedShiftForModal, setSelectedShiftForModal] = useState<Shift | null>(null);
  const [selectedBranchForModal, setSelectedBranchForModal] = useState<Branch | null>(null);

  // Strictly restrict branch access: ONLY Super Admin sees all branches
  const scopedBranches = useMemo(() => {
    if (isSuperAdmin) return branches;
    return branches.filter((b) => b.id === currentBranch.id);
  }, [branches, currentBranch.id, isSuperAdmin]);

  // Complete user-level isolation:
  // Super Admin -> all shifts/records; Branch Manager -> branch shifts/records; Regular User -> ONLY their own
  const scopedShifts = useMemo(() => shifts.filter(canAccessShift), [canAccessShift, shifts]);
  const scopedInvoices = useMemo(() => invoices.filter(canAccessRecord), [canAccessRecord, invoices]);
  const scopedExpenses = useMemo(() => expenses.filter(canAccessRecord), [canAccessRecord, expenses]);
  const scopedWarehouseInvoices = useMemo(
    () => warehouseInvoices.filter((w) => canAccessRecord({ userId: w.userId, branchId: w.branchId })),
    [canAccessRecord, warehouseInvoices]
  );

  const openShifts = scopedShifts.filter((s) => s.status === 'open');
  const unreadNotifs = notifications.filter((n) => !n.read).length;

  // Real-time Today metrics
  const todayInvoices = useMemo(() => {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const startMs = startOfDay.getTime();
    return scopedInvoices.filter((i) => {
      const matchDate = new Date(i.createdAt).getTime() >= startMs;
      return matchDate && i.status === 'completed';
    });
  }, [scopedInvoices]);

  const todayGrossSales = useMemo(
    () => todayInvoices.filter((i) => i.type === 'sale').reduce((sum, i) => sum + i.netTotal, 0),
    [todayInvoices]
  );
  const todayReturns = useMemo(
    () => todayInvoices.filter((i) => i.type === 'return').reduce((sum, i) => sum + i.netTotal, 0),
    [todayInvoices]
  );
  const todayDiscounts = useMemo(
    () => todayInvoices.filter((i) => i.type === 'sale').reduce((sum, i) => sum + i.discount, 0),
    [todayInvoices]
  );
  const todayNetSales = todayGrossSales - todayReturns;

  const todayExpenses = useMemo(() => {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const startMs = startOfDay.getTime();
    return scopedExpenses
      .filter((e) => new Date(e.createdAt).getTime() >= startMs)
      .reduce((sum, e) => sum + e.amount, 0);
  }, [scopedExpenses]);

  // Real-time Warehouse metrics across scoped branches & movements
  const warehouseMetrics = useMemo(() => {
    let stockCostValue = 0;
    let totalUnits = 0;
    let lowStockCount = 0;
    scopedBranches.forEach((b) => {
      products.forEach((p) => {
        if (!p.branchIds.includes(b.id)) return;
        p.variants.forEach((v) => {
          const qty = v.stockByBranch[b.id] ?? 0;
          totalUnits += qty;
          stockCostValue += qty * v.cost;
          if (qty <= v.lowStockThreshold) lowStockCount += 1;
        });
      });
    });

    const openingValue = scopedWarehouseInvoices
      .filter((w) => w.type === 'opening_balance')
      .reduce((s, w) => s + w.totalCostImpact, 0);
    const adjustmentNet = scopedWarehouseInvoices
      .filter((w) => w.type === 'stock_adjustment')
      .reduce((s, w) => s + w.totalCostImpact, 0);
    const wasteLoss = scopedWarehouseInvoices
      .filter((w) => w.type === 'waste')
      .reduce((s, w) => s + Math.abs(w.totalCostImpact), 0);

    return {
      stockCostValue,
      totalUnits: Number(totalUnits.toFixed(3)),
      lowStockCount,
      openingValue,
      adjustmentNet,
      wasteLoss,
    };
  }, [products, scopedBranches, scopedWarehouseInvoices]);

  const totalDrawerExpected = useMemo(() => {
    return openShifts.reduce((sum, s) => sum + s.expectedCash, 0);
  }, [openShifts]);

  const filteredSummaryShifts = useMemo(() => {
    const now = Date.now();
    const maxAgeMs =
      periodFilter === 'today'
        ? 24 * 3600 * 1000
        : periodFilter === 'week'
        ? 7 * 24 * 3600 * 1000
        : 30 * 24 * 3600 * 1000;
    return scopedShifts.filter((s) => {
      const age = now - new Date(s.openedAt).getTime();
      const matchPeriod = age <= maxAgeMs;
      const matchStatus = statusFilter === 'all' || s.status === statusFilter;
      return matchPeriod && matchStatus;
    });
  }, [periodFilter, scopedShifts, statusFilter]);

  const handleExportShifts = () => {
    exportCsv(
      `shifts-summary-${currentTenant.slug}.csv`,
      ['المعرف', 'الفرع', 'الكاشير', 'الحالة', 'الرصيد الافتتاحي', 'المبيعات', 'المصروفات', 'الصافي المتوقع', 'عدد الفواتير'],
      filteredSummaryShifts.map((s) => [
        s.id,
        branches.find((b) => b.id === s.branchId)?.name || s.branchId,
        s.userName,
        s.status === 'open' ? 'مفتوحة' : 'مغلقة',
        s.openingCash,
        s.totalSales,
        s.totalExpenses,
        s.expectedCash,
        s.invoiceCount,
      ])
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">لوحة التحكم التشغيلية</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            متابعة حية للورديات المفتوحة وأداء الفروع وحالة المزامنة دون اتصال
          </p>
        </div>
        {can('pos.sell') && (
          <button
            onClick={() => setActiveTab('pos')}
            className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 transition-colors"
          >
            <ShoppingCart className="w-4 h-4" />
            <span>فتح شاشة البيع</span>
          </button>
        )}
      </div>

      {/* Real-Time Financial & Operational Performance Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* Net Sales Card - Emerald */}
        <div className="bg-gradient-to-br from-emerald-50 to-white dark:from-emerald-950/30 dark:to-slate-900 border border-emerald-200 dark:border-emerald-800/60 rounded-xl p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs text-emerald-800 dark:text-emerald-300 font-semibold">
            <span>مبيعات اليوم الصافية</span>
            <div className="p-2 rounded-lg bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300">
              <TrendingUp className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {formatMoney(todayNetSales)}
          </div>
          <div className="mt-2 pt-2 border-t border-emerald-100 dark:border-emerald-900/40 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center justify-between gap-2">
            <span>البيع: <strong className="text-slate-800 dark:text-slate-200 tabular-nums">{formatMoney(todayGrossSales)}</strong></span>
            <span>الخصم: <strong className="text-amber-600 tabular-nums">{formatMoney(todayDiscounts)}</strong></span>
            <span>المرتجع: <strong className="text-rose-600 tabular-nums">-{formatMoney(todayReturns)}</strong></span>
          </div>
        </div>

        {/* Open Shifts Card - Indigo */}
        <div className="bg-gradient-to-br from-indigo-50 to-white dark:from-indigo-950/30 dark:to-slate-900 border border-indigo-200 dark:border-indigo-800/60 rounded-xl p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs text-indigo-800 dark:text-indigo-300 font-semibold">
            <span>الورديات النشطة حالياً</span>
            <div className="p-2 rounded-lg bg-indigo-100 dark:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {openShifts.length} وردية مفتوحة
          </div>
          <div className="mt-2 pt-2 border-t border-indigo-100 dark:border-indigo-900/40 text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between">
            <span>
              نطاق العرض:{' '}
              <strong className="text-slate-800 dark:text-slate-200">
                {isSuperAdmin ? 'كل الفروع (سوبر أدمن)' : isBranchManager ? 'فرعك (المدير)' : 'وردياتك الخاصة فقط'}
              </strong>
            </span>
            <span className="text-indigo-700 dark:text-indigo-400 font-semibold">مباشر الآن</span>
          </div>
        </div>

        {/* Expenses Card - Rose */}
        <div className="bg-gradient-to-br from-rose-50 to-white dark:from-rose-950/30 dark:to-slate-900 border border-rose-200 dark:border-rose-800/60 rounded-xl p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs text-rose-800 dark:text-rose-300 font-semibold">
            <span>مصروفات اليوم</span>
            <div className="p-2 rounded-lg bg-rose-100 dark:bg-rose-900/50 text-rose-700 dark:text-rose-300">
              <Wallet className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-bold text-rose-700 dark:text-rose-400 tabular-nums">
            {formatMoney(todayExpenses)}
          </div>
          <div className="mt-2 pt-2 border-t border-rose-100 dark:border-rose-900/40 text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between">
            <span>فواتير اليوم: <strong className="tabular-nums">{todayInvoices.length}</strong></span>
            <span>نسبة المصروف: <strong className="tabular-nums">{todayGrossSales > 0 ? ((todayExpenses / todayGrossSales) * 100).toFixed(1) : 0}%</strong></span>
          </div>
        </div>

        {/* Drawer Expected Cash Card - Teal */}
        <div className="bg-gradient-to-br from-teal-50 to-white dark:from-teal-950/30 dark:to-slate-900 border border-teal-200 dark:border-teal-800/60 rounded-xl p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs text-teal-800 dark:text-teal-300 font-semibold">
            <span>النقدية المتوقعة بالصناديق</span>
            <div className="p-2 rounded-lg bg-teal-100 dark:bg-teal-900/50 text-teal-700 dark:text-teal-300">
              <DollarSign className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-bold text-teal-700 dark:text-teal-400 tabular-nums">
            {formatMoney(totalDrawerExpected)}
          </div>
          <div className="mt-2 pt-2 border-t border-teal-100 dark:border-teal-900/40 text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between">
            <span>حالة المزامنة: {isOnline ? 'متصل' : 'أوفلاين'}</span>
            <span className="tabular-nums">معلّق: {syncQueueItems.length}</span>
          </div>
        </div>
      </div>

      {/* Real-Time Independent Warehouse & Financial Impact Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>قيمة المخزون الحالي (بالتكلفة)</span>
            <Warehouse className="w-4 h-4 text-teal-700 dark:text-teal-400" />
          </div>
          <div className="mt-2 text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {formatMoney(warehouseMetrics.stockCostValue)}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums flex items-center justify-between">
            <span>الوحدات: {warehouseMetrics.totalUnits}</span>
            <span className="text-amber-600 font-semibold">تنبيهات: {warehouseMetrics.lowStockCount}</span>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">أرصدة فواتير أول المدة</div>
          <div className="mt-2 text-lg font-bold text-teal-700 dark:text-teal-400 tabular-nums">
            {formatMoney(warehouseMetrics.openingValue)}
          </div>
          <div className="mt-1 text-xs text-slate-500">الأرصدة الافتتاحية المعتمدة بالمخزن</div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">صافي تسويات الجرد</div>
          <div
            className={`mt-2 text-lg font-bold tabular-nums ${
              warehouseMetrics.adjustmentNet < 0 ? 'text-rose-600' : 'text-sky-700 dark:text-sky-400'
            }`}
          >
            {formatMoney(warehouseMetrics.adjustmentNet)}
          </div>
          <div className="mt-1 text-xs text-slate-500">فروقات الجرد الفعلي (+/-)</div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">إجمالي خسائر التوالف</div>
          <div className="mt-2 text-lg font-bold text-rose-600 tabular-nums">
            {formatMoney(warehouseMetrics.wasteLoss)}
          </div>
          <div className="mt-1 flex items-center justify-between text-xs text-slate-500">
            <span>مخصومة من المخزون</span>
            {can('warehouse.view') && (
              <button
                type="button"
                onClick={() => setActiveTab('warehouse_report')}
                className="text-teal-700 dark:text-teal-400 font-semibold hover:underline"
              >
                تقرير المخازن
              </button>
            )}
          </div>
        </div>
      </div>

      {/* System Status & Sync / Push Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>حالة الاتصال والخادم</span>
            {isOnline ? <Wifi className="w-4 h-4 text-emerald-600" /> : <WifiOff className="w-4 h-4 text-amber-600" />}
          </div>
          <div className="mt-2 text-lg font-bold text-slate-900 dark:text-slate-100">
            {isOnline ? 'متصل بالخادم' : 'وضع العمل دون اتصال'}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {isOnline ? 'المزامنة الفورية مفعّلة' : 'يتم الحفظ محلياً في IndexedDB'}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>طابور المزامنة المعلّق</span>
            <RefreshCw className={`w-4 h-4 text-slate-400 ${isSyncing ? 'animate-spin' : ''}`} />
          </div>
          <div className="mt-2 text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {syncQueueItems.length} عملية معلّقة
          </div>
          <div className="mt-1 flex items-center justify-between">
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {conflicts.filter((c) => !c.resolved).length > 0
                ? `${conflicts.filter((c) => !c.resolved).length} تعارض يتطلب المراجعة`
                : 'لا توجد تعارضات'}
            </span>
            {syncQueueItems.length > 0 && (
              <button onClick={syncNow} className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline">
                مزامنة الآن
              </button>
            )}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>الإشعارات غير المقروءة</span>
            <Bell className="w-4 h-4 text-slate-400" />
          </div>
          <div className="mt-2 text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {unreadNotifs} تنبيه نشط
          </div>
          <div className="mt-1">
            <button
              onClick={() => setActiveTab('notifications')}
              className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline"
            >
              عرض مركز الإشعارات
            </button>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>اشتراكات Push (VAPID)</span>
            <CheckCircle2 className="w-4 h-4 text-teal-600" />
          </div>
          <div className="mt-2 text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {pushSubscriptions.length} جهاز مشترك
          </div>
          <div className="mt-1 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>إذن المتصفح: {pushPermission === 'granted' ? 'مفعّل' : 'غير مفعّل'}</span>
            {pushPermission !== 'granted' && (
              <button onClick={requestPushPermission} className="font-semibold text-teal-700 dark:text-teal-400 hover:underline">
                تفعيل
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Live Open Shift Cards */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">الورديات المفتوحة الآن</h2>
            <span className="text-xs text-slate-500 dark:text-slate-400">(اضغط على أي وردية لعرض تفاصيلها بالكامل)</span>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {openShifts.length} وردية نشطة
          </span>
        </div>

        {openShifts.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 text-center">
            <p className="text-sm text-slate-600 dark:text-slate-400">لا توجد ورديات مفتوحة حالياً ضمن نطاق صلاحيتك.</p>
            {can('shift.open') && (
              <button
                onClick={() => setActiveTab('pos')}
                className="mt-3 px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800"
              >
                فتح وردية من شاشة البيع
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {openShifts.map((shift) => {
              const branch = branches.find((b) => b.id === shift.branchId);
              return (
                <div
                  key={shift.id}
                  onClick={() => setSelectedShiftForModal(shift)}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-teal-500 dark:hover:border-teal-500 rounded-xl p-5 flex flex-col justify-between gap-4 cursor-pointer transition-all hover:shadow-md group"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="font-bold text-slate-900 dark:text-slate-100 group-hover:text-teal-700 dark:group-hover:text-teal-400 transition-colors">
                          {branch?.name || shift.branchId}
                        </h3>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-1.5">
                          <span>الكاشير: {shift.userName}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">
                            بدأت {formatTimeEn(shift.openedAt)}
                          </span>
                        </div>
                      </div>
                      <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5" />
                        مفتوحة
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2 mt-4 pt-4 border-t border-slate-100 dark:border-slate-800">
                      <div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">الصندوق المتوقع</div>
                        <div className="text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                          {formatMoney(shift.expectedCash)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">مبيعات الوردية</div>
                        <div className="text-sm font-bold text-teal-700 dark:text-teal-400 tabular-nums mt-0.5">
                          {formatMoney(shift.totalSales)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">عدد الفواتير</div>
                        <div className="text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                          {shift.invoiceCount}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedShiftForModal(shift);
                      }}
                      className="flex-1 py-1.5 px-3 rounded-lg bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300 text-xs font-semibold hover:bg-teal-100 flex items-center justify-center gap-1.5"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>عرض تفاصيل الوردية</span>
                    </button>
                    {can('pos.sell') && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (isSuperAdmin) switchBranch(shift.branchId);
                          setActiveTab('pos');
                        }}
                        className="py-1.5 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 flex items-center gap-1"
                      >
                        <span>شاشة البيع</span>
                        <ArrowLeft className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Branch Detail Cards */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">تفاصيل الفروع اليوم</h2>
            <span className="text-xs text-slate-500 dark:text-slate-400">(اضغط على أي فرع لعرض تفاصيل مبيعات كافة وردياته المفتوحة)</span>
          </div>
          {!isSuperAdmin && (
            <span className="text-xs text-amber-700 dark:text-amber-400 font-semibold flex items-center gap-1">
              <Lock className="w-3 h-3" />
              <span>معروض فرعك المحدد فقط</span>
            </span>
          )}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {scopedBranches.map((branch) => {
            const branchInvoices = scopedInvoices.filter((i) => i.branchId === branch.id && i.status === 'completed');
            const branchSales = branchInvoices.reduce(
              (acc, i) => acc + (i.type === 'return' ? -i.netTotal : i.netTotal),
              0
            );
            const branchExpenses = scopedExpenses
              .filter((e) => e.branchId === branch.id)
              .reduce((acc, e) => acc + e.amount, 0);
            const branchOpenShifts = scopedShifts.filter((s) => s.branchId === branch.id && s.status === 'open');
            const branchClosedShifts = scopedShifts.filter((s) => s.branchId === branch.id && s.status === 'closed');
            const expectedNetCash = branchOpenShifts.reduce((acc, s) => acc + s.expectedCash, 0);
            const branchWarehouseValue = products.reduce(
              (acc, p) =>
                p.branchIds.includes(branch.id)
                  ? acc + p.variants.reduce((vs, v) => vs + (v.stockByBranch[branch.id] ?? 0) * v.cost, 0)
                  : acc,
              0
            );
            const hasOpen = branchOpenShifts.length > 0;

            return (
              <div
                key={branch.id}
                onClick={() => setSelectedBranchForModal(branch)}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-teal-500 dark:hover:border-teal-500 rounded-xl p-5 cursor-pointer transition-all hover:shadow-md group"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 rounded-lg bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300">
                      <Store className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="font-bold text-slate-900 dark:text-slate-100 group-hover:text-teal-700 dark:group-hover:text-teal-400 transition-colors">
                        {branch.name}
                      </h3>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {branch.code} · {branch.phone}
                      </div>
                    </div>
                  </div>
                  <span
                    className={`text-xs font-semibold flex items-center gap-1 ${
                      hasOpen ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <span className={`w-2 h-2 rounded-full ${hasOpen ? 'bg-emerald-600' : 'bg-slate-400'}`} />
                    {hasOpen ? 'نشط' : 'مغلق'}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 text-xs">
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">مبيعات اليوم</div>
                    <div className="text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                      {formatMoney(branchSales)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">عدد الفواتير</div>
                    <div className="text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                      {branchInvoices.length}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">المصروفات</div>
                    <div className="text-sm font-bold text-rose-700 dark:text-rose-400 tabular-nums mt-0.5">
                      {formatMoney(branchExpenses)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">صافي النقدية المتوقع</div>
                    <div className="text-sm font-bold text-teal-700 dark:text-teal-400 tabular-nums mt-0.5">
                      {formatMoney(expectedNetCash)}
                    </div>
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                    المخزن: <strong className="text-slate-800 dark:text-slate-200">{formatMoney(branchWarehouseValue)}</strong> · ورديات: <strong className="text-teal-700 dark:text-teal-400 font-bold">{branchOpenShifts.length}</strong>
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="text-teal-700 dark:text-teal-400 font-semibold flex items-center gap-1 group-hover:underline">
                      <Eye className="w-3.5 h-3.5" />
                      <span>عرض المبيعات</span>
                    </span>
                    {isSuperAdmin && can('pos.sell') && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          switchBranch(branch.id);
                          setActiveTab('pos');
                        }}
                        className="px-2 py-1 rounded-md bg-teal-700 text-white text-[11px] font-semibold hover:bg-teal-800"
                      >
                        فتح POS
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Shifts Summary Table */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">ملخص الورديات</h2>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg text-xs">
              {(['today', 'week', 'month'] as const).map((p) => (
                <button
                  key={p}
                  onClick={() => setPeriodFilter(p)}
                  className={`px-2.5 py-1 rounded font-medium transition-colors ${
                    periodFilter === p
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {p === 'today' ? 'اليوم' : p === 'week' ? 'الأسبوع' : 'الشهر'}
                </button>
              ))}
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
              className="text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
            >
              <option value="all">جميع الحالات</option>
              <option value="open">المفتوحة فقط</option>
              <option value="closed">المغلقة فقط</option>
            </select>

            <button
              onClick={handleExportShifts}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Download className="w-3.5 h-3.5" />
              <span>تصدير CSV</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-3 px-4 font-semibold">الفرع</th>
                <th className="py-3 px-4 font-semibold">الكاشير</th>
                <th className="py-3 px-4 font-semibold">الحالة</th>
                <th className="py-3 px-4 font-semibold">الافتتاحي</th>
                <th className="py-3 px-4 font-semibold">المبيعات</th>
                <th className="py-3 px-4 font-semibold">المصروفات</th>
                <th className="py-3 px-4 font-semibold">المتوقع</th>
                <th className="py-3 px-4 font-semibold">الفواتير</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredSummaryShifts.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">
                    {branches.find((b) => b.id === s.branchId)?.name || s.branchId}
                  </td>
                  <td className="py-3 px-4 text-slate-700 dark:text-slate-300">{s.userName}</td>
                  <td className="py-3 px-4">
                    <span className={s.status === 'open' ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-slate-500'}>
                      {s.status === 'open' ? 'مفتوحة' : 'مغلقة'}
                    </span>
                  </td>
                  <td className="py-3 px-4 tabular-nums">{formatMoney(s.openingCash)}</td>
                  <td className="py-3 px-4 tabular-nums font-semibold text-teal-700 dark:text-teal-400">{formatMoney(s.totalSales)}</td>
                  <td className="py-3 px-4 tabular-nums text-rose-700 dark:text-rose-400">{formatMoney(s.totalExpenses)}</td>
                  <td className="py-3 px-4 tabular-nums font-bold">{formatMoney(s.expectedCash)}</td>
                  <td className="py-3 px-4 tabular-nums">{s.invoiceCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Shift Detail Modal */}
      {selectedShiftForModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 sm:p-4 no-print backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-2xl max-h-[92dvh] flex flex-col shadow-2xl overflow-hidden">
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-950/40">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-teal-100 dark:bg-teal-950 text-teal-700 dark:text-teal-300 flex items-center justify-center">
                  <Clock className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">
                      تفاصيل الوردية — {branches.find((b) => b.id === selectedShiftForModal.branchId)?.name || selectedShiftForModal.branchId}
                    </h3>
                    <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                      {selectedShiftForModal.status === 'open' ? 'نشطة حالياً' : 'مغلقة'}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-2">
                    <span>الكاشير: <strong>{selectedShiftForModal.userName}</strong></span>
                    <span>·</span>
                    <span className="tabular-nums">
                      بدأت: {formatTimeEn(selectedShiftForModal.openedAt)} ({formatDateEn(selectedShiftForModal.openedAt)})
                    </span>
                  </div>
                </div>
              </div>
              <button
                onClick={() => setSelectedShiftForModal(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 overflow-y-auto space-y-5 text-xs">
              {/* Financial Summary KPI Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
                  <span className="text-slate-500 block mb-1">الرصيد الافتتاحي</span>
                  <strong className="text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                    {formatMoney(selectedShiftForModal.openingCash)}
                  </strong>
                </div>
                <div className="p-3 rounded-xl bg-emerald-50/50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/40">
                  <span className="text-emerald-700 dark:text-emerald-400 block mb-1">إجمالي المبيعات</span>
                  <strong className="text-sm font-bold text-emerald-800 dark:text-emerald-300 tabular-nums">
                    {formatMoney(selectedShiftForModal.totalSales)}
                  </strong>
                </div>
                <div className="p-3 rounded-xl bg-rose-50/50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/40">
                  <span className="text-rose-700 dark:text-rose-400 block mb-1">مصروفات الوردية</span>
                  <strong className="text-sm font-bold text-rose-800 dark:text-rose-300 tabular-nums">
                    {formatMoney(selectedShiftForModal.totalExpenses)}
                  </strong>
                </div>
                <div className="p-3 rounded-xl bg-teal-50/60 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800/50">
                  <span className="text-teal-700 dark:text-teal-400 block mb-1">الصندوق المتوقع</span>
                  <strong className="text-sm font-bold text-teal-800 dark:text-teal-200 tabular-nums">
                    {formatMoney(selectedShiftForModal.expectedCash)}
                  </strong>
                </div>
              </div>

              {/* Invoices in this Shift */}
              <div>
                <h4 className="font-bold text-slate-900 dark:text-slate-100 mb-2 flex items-center justify-between">
                  <span>فواتير الوردية ({scopedInvoices.filter((i) => i.shiftId === selectedShiftForModal.id).length})</span>
                  <span className="text-[11px] text-slate-400 font-normal">الفواتير المكتملة والمرتجع</span>
                </h4>
                {scopedInvoices.filter((i) => i.shiftId === selectedShiftForModal.id).length === 0 ? (
                  <div className="p-4 text-center text-slate-400 bg-slate-50 dark:bg-slate-950 rounded-xl">
                    لا توجد فواتير مسجلة في هذه الوردية بعد.
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                    <table className="w-full text-right text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          <th className="py-2 px-3">رقم الفاتورة</th>
                          <th className="py-2 px-3">النوع</th>
                          <th className="py-2 px-3">الوقت</th>
                          <th className="py-2 px-3">القيمة الصافية</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {scopedInvoices
                          .filter((i) => i.shiftId === selectedShiftForModal.id)
                          .map((inv) => (
                            <tr key={inv.id}>
                              <td className="py-2 px-3 font-semibold">{inv.invoiceNumber}</td>
                              <td className="py-2 px-3">
                                <span className={inv.type === 'return' ? 'text-rose-600 font-semibold' : 'text-emerald-700 font-semibold'}>
                                  {inv.type === 'return' ? 'مرتجع' : 'بيع'}
                                </span>
                              </td>
                              <td className="py-2 px-3 tabular-nums text-slate-500">
                                {formatTimeEn(inv.createdAt)}
                              </td>
                              <td className="py-2 px-3 font-bold tabular-nums">
                                {formatMoney(inv.netTotal)}
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Shift Events Timeline */}
              <div>
                <h4 className="font-bold text-slate-900 dark:text-slate-100 mb-2">سجل حركات الوردية</h4>
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {selectedShiftForModal.events.map((ev) => (
                    <div
                      key={ev.id}
                      className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800/80 bg-slate-50/50 dark:bg-slate-950/30 flex items-center justify-between"
                    >
                      <div className="flex items-center gap-2">
                        <span className={`w-2 h-2 rounded-full ${ev.type === 'sale' ? 'bg-emerald-500' : ev.type === 'expense' ? 'bg-rose-500' : 'bg-teal-500'}`} />
                        <span className="font-medium text-slate-800 dark:text-slate-200">{ev.description}</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-bold tabular-nums">
                          {formatMoney(Math.abs(ev.amount))}
                        </span>
                        <span className="text-[10px] text-slate-400 tabular-nums">
                          {formatTimeEn(ev.createdAt)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-950/40">
              <button
                onClick={() => setSelectedShiftForModal(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
              >
                إغلاق
              </button>
              {can('pos.sell') && (
                <button
                  onClick={() => {
                    if (isSuperAdmin) switchBranch(selectedShiftForModal.branchId);
                    setSelectedShiftForModal(null);
                    setActiveTab('pos');
                  }}
                  className="px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 flex items-center gap-1.5"
                >
                  <ShoppingCart className="w-4 h-4" />
                  <span>انتقال لشاشة البيع بالوردية</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Branch Detail Modal */}
      {selectedBranchForModal && (() => {
        const branchInvoices = scopedInvoices.filter((i) => i.branchId === selectedBranchForModal.id && i.status === 'completed');
        const branchSales = branchInvoices.reduce(
          (acc, i) => acc + (i.type === 'return' ? -i.netTotal : i.netTotal),
          0
        );
        const branchExpenses = scopedExpenses
          .filter((e) => e.branchId === selectedBranchForModal.id)
          .reduce((acc, e) => acc + e.amount, 0);
        const branchOpenShifts = scopedShifts.filter((s) => s.branchId === selectedBranchForModal.id && s.status === 'open');
        const expectedNetCash = branchOpenShifts.reduce((acc, s) => acc + s.expectedCash, 0);

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 sm:p-4 no-print backdrop-blur-sm">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-3xl max-h-[92dvh] flex flex-col shadow-2xl overflow-hidden">
              {/* Header */}
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-950/40">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-teal-100 dark:bg-teal-950 text-teal-700 dark:text-teal-300 flex items-center justify-center">
                    <Store className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-bold text-base text-slate-900 dark:text-slate-100 flex items-center gap-2">
                      <span>تفاصيل مبيعات ورديات {selectedBranchForModal.name}</span>
                      <span className="text-xs font-normal text-slate-400">({selectedBranchForModal.code})</span>
                    </h3>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {selectedBranchForModal.address} · هاتف: {selectedBranchForModal.phone}
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => setSelectedBranchForModal(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Body */}
              <div className="p-5 overflow-y-auto space-y-5 text-xs">
                {/* Branch KPIs */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
                    <span className="text-slate-500 block mb-1">مبيعات اليوم الصافية</span>
                    <strong className="text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                      {formatMoney(branchSales)}
                    </strong>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
                    <span className="text-slate-500 block mb-1">فواتير اليوم</span>
                    <strong className="text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                      {branchInvoices.length}
                    </strong>
                  </div>
                  <div className="p-3 rounded-xl bg-rose-50/50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/40">
                    <span className="text-rose-700 dark:text-rose-400 block mb-1">المصروفات</span>
                    <strong className="text-sm font-bold text-rose-800 dark:text-rose-300 tabular-nums">
                      {formatMoney(branchExpenses)}
                    </strong>
                  </div>
                  <div className="p-3 rounded-xl bg-teal-50/60 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800/50">
                    <span className="text-teal-700 dark:text-teal-400 block mb-1">صافي النقد المتوقع</span>
                    <strong className="text-sm font-bold text-teal-800 dark:text-teal-200 tabular-nums">
                      {formatMoney(expectedNetCash)}
                    </strong>
                  </div>
                </div>

                {/* Open Shifts in this branch */}
                <div>
                  <h4 className="font-bold text-slate-900 dark:text-slate-100 mb-3 flex items-center justify-between">
                    <span>الورديات المفتوحة في هذا الفرع حالياً ({branchOpenShifts.length})</span>
                    <span className="text-[11px] text-teal-700 dark:text-teal-400 font-semibold">تحديث حي ومباشر</span>
                  </h4>

                  {branchOpenShifts.length === 0 ? (
                    <div className="p-6 text-center text-slate-400 bg-slate-50 dark:bg-slate-950 rounded-xl">
                      لا توجد أي ورديات مفتوحة حالياً في هذا الفرع.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {branchOpenShifts.map((s) => (
                        <div
                          key={s.id}
                          className="p-4 rounded-xl border border-teal-200 dark:border-teal-800/60 bg-teal-50/20 dark:bg-teal-950/10 space-y-3"
                        >
                          <div className="flex items-start justify-between">
                            <div>
                              <div className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                                <User className="w-3.5 h-3.5 text-teal-700" />
                                <span>{s.userName}</span>
                              </div>
                              <div className="text-[11px] text-slate-400 tabular-nums mt-0.5">
                                بدأت: {formatTimeEn(s.openedAt)}
                              </div>
                            </div>
                            <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                              مفتوحة
                            </span>
                          </div>

                          <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200/60 dark:border-slate-800 text-[11px]">
                            <div>
                              <span className="text-slate-400 block">المبيعات</span>
                              <strong className="text-teal-700 dark:text-teal-400 tabular-nums">{formatMoney(s.totalSales)}</strong>
                            </div>
                            <div>
                              <span className="text-slate-400 block">المصروفات</span>
                              <strong className="text-rose-600 tabular-nums">{formatMoney(s.totalExpenses)}</strong>
                            </div>
                            <div>
                              <span className="text-slate-400 block">المتوقع</span>
                              <strong className="tabular-nums">{formatMoney(s.expectedCash)}</strong>
                            </div>
                          </div>

                          <button
                            onClick={() => {
                              setSelectedBranchForModal(null);
                              setSelectedShiftForModal(s);
                            }}
                            className="w-full py-1.5 rounded-lg border border-teal-600/30 text-teal-700 dark:text-teal-300 font-semibold text-center hover:bg-teal-50 dark:hover:bg-teal-950/40 flex items-center justify-center gap-1"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>عرض تفاصيل هذه الوردية</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Recent Invoices in this Branch */}
                <div>
                  <h4 className="font-bold text-slate-900 dark:text-slate-100 mb-2">أحدث فواتير الفرع اليوم</h4>
                  {branchInvoices.length === 0 ? (
                    <div className="p-4 text-center text-slate-400 bg-slate-50 dark:bg-slate-950 rounded-xl">
                      لا توجد فواتير مسجلة اليوم في هذا الفرع.
                    </div>
                  ) : (
                    <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                      <table className="w-full text-right text-xs">
                        <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                          <tr>
                            <th className="py-2 px-3">الفاتورة</th>
                            <th className="py-2 px-3">الكاشير</th>
                            <th className="py-2 px-3">النوع</th>
                            <th className="py-2 px-3">الوقت</th>
                            <th className="py-2 px-3">المبلغ</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {branchInvoices.slice(0, 10).map((inv) => (
                            <tr key={inv.id}>
                              <td className="py-2 px-3 font-semibold">{inv.invoiceNumber}</td>
                              <td className="py-2 px-3 text-slate-500">{inv.userName}</td>
                              <td className="py-2 px-3">
                                <span className={inv.type === 'return' ? 'text-rose-600 font-semibold' : 'text-emerald-700 font-semibold'}>
                                  {inv.type === 'return' ? 'مرتجع' : 'بيع'}
                                </span>
                              </td>
                              <td className="py-2 px-3 tabular-nums text-slate-500">
                                {formatTimeEn(inv.createdAt)}
                              </td>
                              <td className="py-2 px-3 font-bold tabular-nums">
                                {formatMoney(inv.netTotal)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>

              {/* Footer */}
              <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-950/40">
                <button
                  onClick={() => setSelectedBranchForModal(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                >
                  إغلاق
                </button>
                {isSuperAdmin && can('pos.sell') && (
                  <button
                    onClick={() => {
                      switchBranch(selectedBranchForModal.id);
                      setSelectedBranchForModal(null);
                      setActiveTab('pos');
                    }}
                    className="px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 flex items-center gap-1.5"
                  >
                    <ShoppingCart className="w-4 h-4" />
                    <span>فتح شاشة البيع لهذا الفرع</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
