import React, { useMemo, useState } from 'react';
import {
  Award,
  BarChart3,
  CheckCircle2,
  Download,
  ExternalLink,
  HandCoins,
  KeyRound,
  MapPin,
  Pencil,
  Plus,
  Printer,
  Trash2,
  Truck,
  Users,
  Wallet,
} from 'lucide-react';
import { exportCsv, usePos } from '../../context/PosContext';
import { StoreDriver, User } from '../../types/pos';
import { ROLE_PERMISSIONS } from '../../services/permissions';
import {
  computeDriverMetrics,
  isCashStoreOrder,
  isOrderInDriverCustody,
} from '../../utils/driverHelpers';
import { printDocument } from '../../utils/print';
import { CompanyDocumentHeader } from '../CompanyDocumentHeader';

type DriversTab = 'drivers' | 'settlement' | 'reports' | 'zones';

export const DriversSystemView: React.FC = () => {
  const {
    activeSubTab,
    currentTenant,
    branches,
    currentBranch,
    isSuperAdmin,
    users,
    upsertUser,
    storeDrivers,
    upsertStoreDriver,
    deleteStoreDriver,
    storeOrders,
    driverSettlements,
    settleDriverCustody,
    storeDeliveryZones,
    shifts,
    formatMoney,
    can,
    notifyToast,
    navigateTo,
  } = usePos();

  const initialTab: DriversTab =
    activeSubTab === 'settlement' || activeSubTab === 'reports' || activeSubTab === 'zones'
      ? activeSubTab
      : 'drivers';
  const [tab, setTab] = useState<DriversTab>(initialTab);

  React.useEffect(() => {
    if (
      activeSubTab === 'drivers' ||
      activeSubTab === 'settlement' ||
      activeSubTab === 'reports' ||
      activeSubTab === 'zones'
    ) {
      setTab(activeSubTab);
    }
  }, [activeSubTab]);

  // Scoped branches & drivers
  const scopedBranches = useMemo(
    () => (isSuperAdmin ? branches : branches.filter((b) => b.id === currentBranch.id)),
    [branches, currentBranch.id, isSuperAdmin]
  );

  const scopedDrivers = useMemo(
    () =>
      isSuperAdmin
        ? storeDrivers
        : storeDrivers.filter((d) => d.branchId === currentBranch.id),
    [storeDrivers, currentBranch.id, isSuperAdmin]
  );

  // Driver CRUD Form State
  const [editingDriverId, setEditingDriverId] = useState<string | null>(null);
  const [formBranchId, setFormBranchId] = useState<string>(currentBranch.id);
  const [formName, setFormName] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formVehicle, setFormVehicle] = useState('');
  const [formPin, setFormPin] = useState('');
  const [formUsername, setFormUsername] = useState('');
  const [formCreateAccount, setFormCreateAccount] = useState(true);
  const [formCommPerOrder, setFormCommPerOrder] = useState('0');
  const [formDailyTarget, setFormDailyTarget] = useState('0');
  const [formDailyBonus, setFormDailyBonus] = useState('0');
  const [formMonthlyTarget, setFormMonthlyTarget] = useState('0');
  const [formMonthlyBonus, setFormMonthlyBonus] = useState('0');
  const [formNotes, setFormNotes] = useState('');
  const [formActive, setFormActive] = useState(true);

  const resetDriverForm = () => {
    setEditingDriverId(null);
    setFormBranchId(currentBranch.id);
    setFormName('');
    setFormPhone('');
    setFormVehicle('');
    setFormPin('');
    setFormUsername('');
    setFormCreateAccount(true);
    setFormCommPerOrder('0');
    setFormDailyTarget('0');
    setFormDailyBonus('0');
    setFormMonthlyTarget('0');
    setFormMonthlyBonus('0');
    setFormNotes('');
    setFormActive(true);
  };

  const startEditDriver = (d: StoreDriver) => {
    setEditingDriverId(d.id);
    setFormBranchId(d.branchId);
    setFormName(d.name);
    setFormPhone(d.phone);
    setFormVehicle(d.vehicleInfo || '');
    const linked = d.userId ? users.find((u) => u.id === d.userId) : undefined;
    setFormUsername(linked?.email || '');
    setFormPin(linked?.pinCode || '');
    setFormCreateAccount(Boolean(linked));
    setFormCommPerOrder(String(d.commissionPerOrder ?? 0));
    setFormDailyTarget(String(d.dailyTargetOrders ?? 0));
    setFormDailyBonus(String(d.dailyBonusAmount ?? 0));
    setFormMonthlyTarget(String(d.monthlyTargetOrders ?? 0));
    setFormMonthlyBonus(String(d.monthlyBonusAmount ?? 0));
    setFormNotes(d.notes || '');
    setFormActive(d.active);
    setTab('drivers');
  };

  const handleSaveDriver = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim() || !formPhone.trim()) return;
    const effectiveBranchId = isSuperAdmin ? formBranchId : currentBranch.id;
    const existing = editingDriverId ? storeDrivers.find((d) => d.id === editingDriverId) : undefined;
    const driverId = existing?.id || `drv_${Date.now().toString(36)}`;
    let linkedUserId = existing?.userId;

    // Optionally create or update independent driver login account (role: 'driver')
    if (formCreateAccount) {
      const cleanPin = formPin.trim();
      const existingUser = linkedUserId ? users.find((u) => u.id === linkedUserId) : undefined;
      if (!existingUser && (!cleanPin || cleanPin.length < 4)) {
        notifyToast('warning', 'يرجى إدخال رمز دخول PIN للسائق (4 أرقام على الأقل) لإنشاء حسابه المستقل.');
        return;
      }
      const userId = existingUser?.id || `usr_drv_${Date.now().toString(36)}`;
      const preservedMode = existingUser?.authMode || (existingUser?.hasPassword && !existingUser?.hasPin ? 'password' : 'pin');
      const driverUser: User = {
        id: userId,
        tenantId: currentTenant.id,
        branchId: effectiveBranchId,
        name: formName.trim(),
        email: formUsername.trim() || existingUser?.email || `${formPhone.replace(/\D/g, '') || driverId}@driver.local`,
        authMode: cleanPin && preservedMode === 'password' ? 'both' : preservedMode,
        pinCode: cleanPin || existingUser?.pinCode || (existingUser ? '' : '0000'),
        role: 'driver',
        customPermissions: existingUser?.customPermissions || [...ROLE_PERMISSIONS.driver],
        active: formActive,
        hasPin: Boolean(cleanPin || existingUser?.pinCode || existingUser?.hasPin),
        hasPassword: Boolean(existingUser?.hasPassword),
      };
      upsertUser(driverUser);
      linkedUserId = userId;
    }

    upsertStoreDriver({
      id: driverId,
      tenantId: currentTenant.id,
      branchId: effectiveBranchId,
      name: formName.trim(),
      phone: formPhone.trim(),
      vehicleInfo: formVehicle.trim() || undefined,
      userId: linkedUserId,
      commissionPerOrder: Math.max(0, Number(formCommPerOrder) || 0),
      dailyTargetOrders: Math.max(0, Math.floor(Number(formDailyTarget) || 0)),
      dailyBonusAmount: Math.max(0, Number(formDailyBonus) || 0),
      monthlyTargetOrders: Math.max(0, Math.floor(Number(formMonthlyTarget) || 0)),
      monthlyBonusAmount: Math.max(0, Number(formMonthlyBonus) || 0),
      notes: formNotes.trim() || undefined,
      active: formActive,
      totalDelivered: existing?.totalDelivered || 0,
      createdAt: existing?.createdAt || new Date().toISOString(),
    });
    resetDriverForm();
  };

  // Settlement tab state
  const [selectedDriverForSettle, setSelectedDriverForSettle] = useState<string>('');
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [settleShiftId, setSettleShiftId] = useState<string>('');
  const [settleNotes, setSettleNotes] = useState<string>('');

  const openShifts = useMemo(
    () =>
      shifts.filter(
        (s) => s.status === 'open' && (isSuperAdmin || s.branchId === currentBranch.id)
      ),
    [shifts, isSuperAdmin, currentBranch.id]
  );

  const unsettledByDriver = useMemo(() => {
    const map = new Map<string, { count: number; total: number; cash: number; electronic: number }>();
    for (const o of storeOrders) {
      if (!isOrderInDriverCustody(o) || !o.driverId) continue;
      if (!isSuperAdmin && o.branchId !== currentBranch.id) continue;
      const cur = map.get(o.driverId) || { count: 0, total: 0, cash: 0, electronic: 0 };
      cur.count += 1;
      cur.total += o.netTotal || 0;
      if (isCashStoreOrder(o)) cur.cash += o.netTotal || 0;
      else cur.electronic += o.netTotal || 0;
      map.set(o.driverId, cur);
    }
    return map;
  }, [storeOrders, isSuperAdmin, currentBranch.id]);

  const activeSettleDriverId =
    selectedDriverForSettle ||
    scopedDrivers.find((d) => (unsettledByDriver.get(d.id)?.count || 0) > 0)?.id ||
    scopedDrivers[0]?.id ||
    '';

  const activeDriverUnsettledOrders = useMemo(
    () =>
      storeOrders.filter(
        (o) => o.driverId === activeSettleDriverId && isOrderInDriverCustody(o)
      ),
    [storeOrders, activeSettleDriverId]
  );

  const effectiveSelectedOrderIds = useMemo(() => {
    const validIds = new Set(activeDriverUnsettledOrders.map((o) => o.id));
    const filtered = selectedOrderIds.filter((id) => validIds.has(id));
    return filtered.length > 0 ? filtered : activeDriverUnsettledOrders.map((o) => o.id);
  }, [activeDriverUnsettledOrders, selectedOrderIds]);

  const activeSettleShiftId = useMemo(() => {
    if (settleShiftId && openShifts.some((s) => s.id === settleShiftId)) return settleShiftId;
    for (const o of activeDriverUnsettledOrders) {
      if (o.linkedShiftId) {
        const linked = openShifts.find((s) => s.id === o.linkedShiftId);
        if (linked) return linked.id;
      }
      if (o.acceptedByUserId) {
        const acceptorShift = openShifts.find(
          (s) => s.branchId === o.branchId && s.userId === o.acceptedByUserId
        );
        if (acceptorShift) return acceptorShift.id;
      }
    }
    const drv = storeDrivers.find((d) => d.id === activeSettleDriverId);
    const branchMatch = drv ? openShifts.find((s) => s.branchId === drv.branchId) : undefined;
    return branchMatch?.id || openShifts[0]?.id || '';
  }, [settleShiftId, openShifts, activeDriverUnsettledOrders, storeDrivers, activeSettleDriverId]);

  const selectedSettleTotals = useMemo(() => {
    const set = new Set(effectiveSelectedOrderIds);
    const rows = activeDriverUnsettledOrders.filter((o) => set.has(o.id));
    const total = rows.reduce((s, o) => s + (o.netTotal || 0), 0);
    const cash = rows.filter(isCashStoreOrder).reduce((s, o) => s + (o.netTotal || 0), 0);
    const electronic = total - cash;
    return { count: rows.length, total, cash, electronic };
  }, [activeDriverUnsettledOrders, effectiveSelectedOrderIds]);

  const handleSettle = () => {
    if (!activeSettleDriverId) {
      notifyToast('warning', 'اختر سائقاً أولاً.');
      return;
    }
    if (!activeSettleShiftId) {
      notifyToast('error', 'يجب وجود وردية مفتوحة للفرع لتصفية العهدة معها.');
      return;
    }
    const res = settleDriverCustody(activeSettleDriverId, activeSettleShiftId, effectiveSelectedOrderIds, {
      notes: settleNotes,
    });
    if (res) {
      setSelectedOrderIds([]);
      setSettleNotes('');
    }
  };

  // Reports tab state
  const todayIso = new Date().toISOString().slice(0, 10);
  const monthStartIso = `${todayIso.slice(0, 7)}-01`;
  const [reportBranchFilter, setReportBranchFilter] = useState<string>(isSuperAdmin ? 'all' : currentBranch.id);
  const [reportDriverFilter, setReportDriverFilter] = useState<string>('all');
  const [reportStartDate, setReportStartDate] = useState<string>(monthStartIso);
  const [reportEndDate, setReportEndDate] = useState<string>(todayIso);

  const reportRows = useMemo(() => {
    const startMs = reportStartDate ? new Date(`${reportStartDate}T00:00:00`).getTime() : undefined;
    const endMs = reportEndDate ? new Date(`${reportEndDate}T23:59:59.999`).getTime() : undefined;
    return scopedDrivers
      .filter((d) => reportBranchFilter === 'all' || d.branchId === reportBranchFilter)
      .filter((d) => reportDriverFilter === 'all' || d.id === reportDriverFilter)
      .map((d) =>
        computeDriverMetrics(
          d,
          storeOrders,
          driverSettlements,
          startMs,
          endMs,
          currentTenant.settings.decimals
        )
      );
  }, [
    scopedDrivers,
    reportBranchFilter,
    reportDriverFilter,
    reportStartDate,
    reportEndDate,
    storeOrders,
    driverSettlements,
    currentTenant.settings.decimals,
  ]);

  const reportTotals = useMemo(
    () => ({
      totalOrders: reportRows.reduce((s, r) => s + r.totalOrders, 0),
      completed: reportRows.reduce((s, r) => s + r.completedOrders, 0),
      custodyCount: reportRows.reduce((s, r) => s + r.unsettledCustodyCount, 0),
      custodyValue: reportRows.reduce((s, r) => s + r.unsettledCustodyValue, 0),
      settledValue: reportRows.reduce((s, r) => s + r.settledValue, 0),
      totalCommission: reportRows.reduce((s, r) => s + r.commission.totalCommission, 0),
    }),
    [reportRows]
  );

  const handleExportReport = () => {
    exportCsv(
      `drivers-report-${reportStartDate}-to-${reportEndDate}`,
      [
        'السائق',
        'الفرع',
        'الهاتف',
        'إجمالي الطلبات',
        'مكتمل',
        'ملغي',
        'نقدي محصل',
        'إلكتروني',
        'عهدة غير مسواة (عدد)',
        'عهدة غير مسواة (قيمة)',
        'تمت تسويته',
        'عمولة أساسية',
        'مكافأة يومية',
        'مكافأة شهرية',
        'إجمالي المستحقات',
      ],
      reportRows.map((r) => [
        r.driver.name,
        branches.find((b) => b.id === r.driver.branchId)?.name || '',
        r.driver.phone,
        r.totalOrders,
        r.completedOrders,
        r.cancelledOrders,
        r.cashCollected,
        r.electronicCollected,
        r.unsettledCustodyCount,
        r.unsettledCustodyValue,
        r.settledValue,
        r.commission.baseCommission,
        r.commission.dailyBonusTotal,
        r.commission.monthlyBonusTotal,
        r.commission.totalCommission,
      ])
    );
    notifyToast('success', 'تم تصدير تقرير السائقين الشامل بنجاح.');
  };

  // Global Custody summary
  const totalUnsettledOrders = Array.from(unsettledByDriver.values()).reduce((s, v) => s + v.count, 0);
  const totalUnsettledValue = Array.from(unsettledByDriver.values()).reduce((s, v) => s + v.total, 0);

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="ui-surface-card p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div>
          <h1 className="text-lg font-extrabold text-slate-900 dark:text-slate-50 flex items-center gap-2">
            <Truck className="w-5 h-5 text-teal-700 dark:text-teal-400" />
            <span>نظام السائقين والعهد والعمولات</span>
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            إدارة بطاقات السائقين بحسابات مستقلة، تصفية العهد اليومية مع وردية الكاشير، عمولات الأهداف اليومية والشهرية، وتقارير شاملة.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 bg-slate-100/80 dark:bg-slate-800/80 p-1 rounded-xl">
          {[
            { id: 'drivers' as const, label: 'السائقون والبطاقات', icon: Users },
            {
              id: 'settlement' as const,
              label: `تسوية العهد${totalUnsettledOrders > 0 ? ` (${totalUnsettledOrders})` : ''}`,
              icon: HandCoins,
            },
            { id: 'reports' as const, label: 'التقارير والعمولات', icon: BarChart3 },
            { id: 'zones' as const, label: 'المناطق (مرجع)', icon: MapPin },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  active
                    ? 'bg-teal-700 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-900/60'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Unified Live KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 print:hidden">
        <div className="ui-stat-tile p-4">
          <div className="text-xs font-semibold text-slate-500">إجمالي السائقين</div>
          <div className="text-2xl font-bold tabular-nums mt-1 text-slate-900 dark:text-slate-50">
            {scopedDrivers.filter((d) => d.active).length}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">من أصل {scopedDrivers.length} سائق</div>
        </div>
        <div className="ui-stat-tile p-4">
          <div className="text-xs font-semibold text-slate-500">طلبات في ذمة السائقين</div>
          <div className="text-2xl font-bold tabular-nums mt-1 text-amber-600 dark:text-amber-400">
            {totalUnsettledOrders}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">تمنع إغلاق الوردية حتى التسوية</div>
        </div>
        <div className="ui-stat-tile p-4">
          <div className="text-xs font-semibold text-slate-500">إجمالي قيمة العهد المعلقة</div>
          <div className="text-xl font-bold tabular-nums mt-1 text-rose-600 dark:text-rose-400">
            {formatMoney(totalUnsettledValue)}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">قيد التحصيل / التصفية</div>
        </div>
        <div className="ui-stat-tile p-4">
          <div className="text-xs font-semibold text-slate-500">عمولات الفترة المحددة</div>
          <div className="text-xl font-bold tabular-nums mt-1 text-teal-700 dark:text-teal-400">
            {formatMoney(reportTotals.totalCommission)}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">أساسي + مكافآت الأهداف</div>
        </div>
      </div>

      {/* ==================== TAB 1: DRIVERS & CARDS ==================== */}
      {tab === 'drivers' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {(isSuperAdmin || can('drivers.manage')) && (
            <form onSubmit={handleSaveDriver} className="ui-surface-card p-4 space-y-3 h-fit">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-extrabold">
                  {editingDriverId ? 'تعديل بطاقة السائق' : 'إضافة سائق جديد'}
                </h3>
                {editingDriverId && (
                  <button
                    type="button"
                    onClick={resetDriverForm}
                    className="text-[11px] font-bold text-slate-500 hover:text-slate-800"
                  >
                    إلغاء التعديل
                  </button>
                )}
              </div>

              <div className="space-y-2.5 text-xs">
                <div>
                  <label className="font-bold text-slate-600 dark:text-slate-300">الفرع المرتبط</label>
                  <select
                    value={isSuperAdmin ? formBranchId : currentBranch.id}
                    disabled={!isSuperAdmin}
                    onChange={(e) => setFormBranchId(e.target.value)}
                    className="mt-1 w-full h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    {scopedBranches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="font-bold text-slate-600 dark:text-slate-300">اسم السائق *</label>
                    <input
                      type="text"
                      required
                      value={formName}
                      onChange={(e) => setFormName(e.target.value)}
                      className="mt-1 w-full h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-600 dark:text-slate-300">رقم الهاتف *</label>
                    <input
                      type="tel"
                      required
                      value={formPhone}
                      onChange={(e) => setFormPhone(e.target.value)}
                      className="mt-1 w-full h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                </div>

                <div>
                  <label className="font-bold text-slate-600 dark:text-slate-300">المركبة / رقم اللوحة</label>
                  <input
                    type="text"
                    value={formVehicle}
                    onChange={(e) => setFormVehicle(e.target.value)}
                    placeholder="مثال: دراجة نارية / سيارة أبيض 1234"
                    className="mt-1 w-full h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>

                {/* Independent Driver User Account */}
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2">
                  <label className="flex items-center gap-2 font-bold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formCreateAccount}
                      onChange={(e) => setFormCreateAccount(e.target.checked)}
                    />
                    <KeyRound className="w-3.5 h-3.5 text-teal-700" />
                    <span>تفعيل حساب دخول مستقل للسائق</span>
                  </label>
                  {formCreateAccount && (
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={formUsername}
                        onChange={(e) => setFormUsername(e.target.value)}
                        placeholder="بريد / اسم مستخدم (اختياري)"
                        className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                      />
                      <input
                        type="text"
                        inputMode="numeric"
                        value={formPin}
                        onChange={(e) => setFormPin(e.target.value)}
                        placeholder="رمز PIN (4+ أرقام)"
                        className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                      />
                    </div>
                  )}
                </div>

                {/* Commission Rules */}
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2">
                  <div className="font-bold flex items-center gap-1.5 text-slate-800 dark:text-slate-100">
                    <Award className="w-3.5 h-3.5 text-teal-700" />
                    <span>نظام العمولات ومكافآت الأهداف</span>
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-500">عمولة ثابتة لكل طلب مكتمل</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={formCommPerOrder}
                      onChange={(e) => setFormCommPerOrder(e.target.value)}
                      className="mt-0.5 w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 tabular-nums"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[11px] text-slate-500">شرط طلبات يومياً</label>
                      <input
                        type="number"
                        min="0"
                        value={formDailyTarget}
                        onChange={(e) => setFormDailyTarget(e.target.value)}
                        className="mt-0.5 w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-500">مكافأة اليوم</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={formDailyBonus}
                        onChange={(e) => setFormDailyBonus(e.target.value)}
                        className="mt-0.5 w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 tabular-nums"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[11px] text-slate-500">شرط طلبات شهرياً</label>
                      <input
                        type="number"
                        min="0"
                        value={formMonthlyTarget}
                        onChange={(e) => setFormMonthlyTarget(e.target.value)}
                        className="mt-0.5 w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-500">مكافأة الشهر</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={formMonthlyBonus}
                        onChange={(e) => setFormMonthlyBonus(e.target.value)}
                        className="mt-0.5 w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 tabular-nums"
                      />
                    </div>
                  </div>
                </div>

                <label className="flex items-center gap-2 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formActive}
                    onChange={(e) => setFormActive(e.target.checked)}
                  />
                  <span>سائق نشط</span>
                </label>

                <button
                  type="submit"
                  className="w-full h-10 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>{editingDriverId ? 'حفظ التعديلات' : 'إضافة السائق'}</span>
                </button>
              </div>
            </form>
          )}

          <div className={`${isSuperAdmin || can('drivers.manage') ? 'lg:col-span-2' : 'lg:col-span-3'} grid grid-cols-1 md:grid-cols-2 gap-3 h-fit`}>
            {scopedDrivers.length === 0 ? (
              <div className="md:col-span-2 ui-surface-card p-10 text-center text-xs text-slate-400">
                لا يوجد سائقون مسجلون لهذا الفرع بعد. أضف أول سائق مع تفعيل حسابه المستقل ونظام عمولاته.
              </div>
            ) : (
              scopedDrivers.map((d) => {
                const branchName = branches.find((b) => b.id === d.branchId)?.name || '—';
                const linkedUser = d.userId ? users.find((u) => u.id === d.userId) : undefined;
                const custody = unsettledByDriver.get(d.id) || { count: 0, total: 0, cash: 0, electronic: 0 };
                return (
                  <div key={d.id} className="ui-stat-tile p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <h4 className="font-extrabold text-sm text-slate-900 dark:text-slate-50">{d.name}</h4>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              d.active
                                ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                : 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
                            }`}
                          >
                            {d.active ? 'نشط' : 'موقوف'}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {branchName} · <span className="tabular-nums">{d.phone}</span>
                          {d.vehicleInfo ? ` · ${d.vehicleInfo}` : ''}
                        </div>
                      </div>
                      {(isSuperAdmin || can('drivers.manage')) && (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => startEditDriver(d)}
                            className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
                            title="تعديل"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteStoreDriver(d.id)}
                            className="p-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-500"
                            title="حذف"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2">
                        <div className="text-slate-500">العهدة الحالية</div>
                        <div className={`font-extrabold tabular-nums mt-0.5 ${custody.count > 0 ? 'text-amber-600' : 'text-emerald-700'}`}>
                          {custody.count} طلب · {formatMoney(custody.total)}
                        </div>
                      </div>
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2">
                        <div className="text-slate-500">حساب الدخول</div>
                        <div className="font-bold mt-0.5 truncate text-slate-800 dark:text-slate-200">
                          {linkedUser ? `مرتبط (${linkedUser.email || linkedUser.name})` : 'غير مربوط'}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5 text-[10px] font-bold text-slate-600 dark:text-slate-300">
                      <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800">
                        للـطلب: {formatMoney(d.commissionPerOrder || 0)}
                      </span>
                      {(d.dailyTargetOrders || 0) > 0 && (
                        <span className="px-2 py-0.5 rounded bg-teal-500/10 text-teal-700 dark:text-teal-300">
                          هدف يومي: {d.dailyTargetOrders} ← +{formatMoney(d.dailyBonusAmount || 0)}
                        </span>
                      )}
                      {(d.monthlyTargetOrders || 0) > 0 && (
                        <span className="px-2 py-0.5 rounded bg-teal-500/10 text-teal-700 dark:text-teal-300">
                          هدف شهري: {d.monthlyTargetOrders} ← +{formatMoney(d.monthlyBonusAmount || 0)}
                        </span>
                      )}
                    </div>

                    {custody.count > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedDriverForSettle(d.id);
                          setSelectedOrderIds([]);
                          setTab('settlement');
                        }}
                        className="w-full py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 dark:text-amber-300 text-xs font-bold flex items-center justify-center gap-1.5"
                      >
                        <Wallet className="w-3.5 h-3.5" />
                        <span>تسوية العهدة ({custody.count} طلب)</span>
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 2: DAILY CUSTODY SETTLEMENT ==================== */}
      {tab === 'settlement' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 ui-surface-card p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold flex items-center gap-2">
                <HandCoins className="w-4 h-4 text-teal-700" />
                <span>تصفية العهدة اليومية مع كاشير الوردية</span>
              </h3>
              <div className="flex flex-wrap gap-2 text-xs">
                <select
                  value={activeSettleDriverId}
                  onChange={(e) => {
                    setSelectedDriverForSettle(e.target.value);
                    setSelectedOrderIds([]);
                  }}
                  className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold"
                >
                  {scopedDrivers.map((d) => {
                    const c = unsettledByDriver.get(d.id)?.count || 0;
                    return (
                      <option key={d.id} value={d.id}>
                        {d.name} {c > 0 ? `(${c} معلق)` : '(مسوى)'}
                      </option>
                    );
                  })}
                </select>
                <select
                  value={activeSettleShiftId}
                  onChange={(e) => setSettleShiftId(e.target.value)}
                  className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold"
                >
                  {openShifts.length === 0 ? (
                    <option value="">لا توجد وردية مفتوحة</option>
                  ) : (
                    openShifts.map((s) => (
                      <option key={s.id} value={s.id}>
                        وردية {s.userName} ({branches.find((b) => b.id === s.branchId)?.name})
                      </option>
                    ))
                  )}
                </select>
              </div>
            </div>

            {activeDriverUnsettledOrders.length === 0 ? (
              <div className="py-12 text-center text-xs text-emerald-700 dark:text-emerald-400 space-y-1.5">
                <CheckCircle2 className="w-8 h-8 mx-auto" />
                <div className="font-bold">ذمة هذا السائق مسواة بالكامل ولا توجد طلبات معلقة.</div>
              </div>
            ) : (
              <>
                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                  <table className="w-full text-xs text-right min-w-[600px]">
                    <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                      <tr>
                        <th className="px-3 py-2 w-8">
                          <input
                            type="checkbox"
                            checked={effectiveSelectedOrderIds.length === activeDriverUnsettledOrders.length}
                            onChange={(e) =>
                              setSelectedOrderIds(
                                e.target.checked ? activeDriverUnsettledOrders.map((o) => o.id) : []
                              )
                            }
                          />
                        </th>
                        <th className="px-3 py-2 font-bold">رقم الطلب</th>
                        <th className="px-3 py-2 font-bold">العميل</th>
                        <th className="px-3 py-2 font-bold">الدفع</th>
                        <th className="px-3 py-2 font-bold">المبلغ</th>
                        <th className="px-3 py-2 font-bold">النوع</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {activeDriverUnsettledOrders.map((o) => {
                        const checked = effectiveSelectedOrderIds.includes(o.id);
                        return (
                          <tr key={o.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                            <td className="px-3 py-2">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setSelectedOrderIds((prev) => {
                                    const base = prev.length > 0 ? prev : activeDriverUnsettledOrders.map((x) => x.id);
                                    return checked ? base.filter((id) => id !== o.id) : [...base, o.id];
                                  })
                                }
                              />
                            </td>
                            <td className="px-3 py-2 font-mono font-bold text-teal-700">
                              <div>{o.orderNumber}</div>
                              {o.acceptedByUserName && (
                                <div className="font-sans text-[10px] font-normal text-slate-500">
                                  مستلم الطلب: {o.acceptedByUserName}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2 font-semibold">{o.customerName}</td>
                            <td className="px-3 py-2">
                              <div>{o.paymentMethodLabel}</div>
                              <div className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
                                {o.status === 'completed' && o.paymentStatus === 'paid'
                                  ? 'مكتمل ومدفوع'
                                  : o.status === 'out_for_delivery'
                                  ? 'مع السائق'
                                  : 'بانتظار التأكيد'}
                              </div>
                            </td>
                            <td className="px-3 py-2 font-extrabold tabular-nums">{formatMoney(o.netTotal)}</td>
                            <td className="px-3 py-2">
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                  isCashStoreOrder(o)
                                    ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                                    : 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                }`}
                              >
                                {isCashStoreOrder(o) ? 'نقدي مطلوب تسليمه' : 'إلكتروني'}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="grid grid-cols-3 gap-2.5 text-xs">
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
                    <div className="text-slate-500">إجمالي الطلبات المحددة</div>
                    <div className="font-extrabold text-sm tabular-nums mt-0.5">
                      {selectedSettleTotals.count} · {formatMoney(selectedSettleTotals.total)}
                    </div>
                  </div>
                  <div className="rounded-xl bg-amber-500/10 p-3">
                    <div className="text-amber-800 dark:text-amber-300">النقدي المطلوب تسليمه للكاشير</div>
                    <div className="font-extrabold text-sm tabular-nums text-amber-800 dark:text-amber-200 mt-0.5">
                      {formatMoney(selectedSettleTotals.cash)}
                    </div>
                  </div>
                  <div className="rounded-xl bg-sky-500/10 p-3">
                    <div className="text-sky-800 dark:text-sky-300">المدفوع إلكترونياً</div>
                    <div className="font-extrabold text-sm tabular-nums text-sky-800 dark:text-sky-200 mt-0.5">
                      {formatMoney(selectedSettleTotals.electronic)}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={settleNotes}
                    onChange={(e) => setSettleNotes(e.target.value)}
                    placeholder="ملاحظات التسوية (اختياري)..."
                    className="flex-1 min-w-[200px] h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                  <button
                    type="button"
                    disabled={!activeSettleShiftId || selectedSettleTotals.count === 0}
                    onClick={handleSettle}
                    className="h-10 px-5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>اعتماد تصفية العهدة مع الوردية</span>
                  </button>
                </div>
                <div className="text-[11px] text-slate-500">
                  عند اعتماد التسوية، يتم إدراج تفاصيل كل فاتورة وأصنافها ومبالغها تلقائياً داخل وردية المستخدم الذي استلم الطلب.
                </div>
              </>
            )}
          </div>

          {/* Settlement History */}
          <div className="ui-surface-card p-4 space-y-3 h-fit">
            <h3 className="text-sm font-extrabold">سجل التسويات اليومية</h3>
            <div className="space-y-2 max-h-[60vh] overflow-y-auto">
              {driverSettlements
                .filter((st) => isSuperAdmin || st.branchId === currentBranch.id)
                .slice(0, 30)
                .map((st) => (
                  <div
                    key={st.id}
                    className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 p-3 text-xs space-y-1"
                  >
                    <div className="flex justify-between font-bold">
                      <span>{st.driverName}</span>
                      <span className="text-emerald-700 dark:text-emerald-400 tabular-nums">
                        {formatMoney(st.totalOrderValue)}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {st.orderCount} طلب · نقدي: {formatMoney(st.cashCollected)} · إلكتروني: {formatMoney(st.electronicCollected)}
                    </div>
                    <div className="text-[10px] text-slate-400 tabular-nums">
                      كاشير: {st.cashierUserName} · {new Date(st.settledAt).toLocaleString('ar-EG')}
                    </div>
                    {st.notes && <div className="text-[11px] text-slate-500 italic">{st.notes}</div>}
                  </div>
                ))}
              {driverSettlements.length === 0 && (
                <div className="py-8 text-center text-xs text-slate-400">لا توجد تسويات مسجلة بعد.</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 3: COMPREHENSIVE REPORTS ==================== */}
      {tab === 'reports' && (
        <div className="space-y-4">
          <div className="hidden print:block pb-2 border-b border-slate-300">
            <CompanyDocumentHeader
              tenant={currentTenant}
              compact
              subtitle={`تقرير السائقين والعهد والعمولات — من ${reportStartDate} إلى ${reportEndDate}`}
            />
          </div>

          <div className="ui-surface-card p-4 flex flex-wrap items-center justify-between gap-2 print:hidden text-xs">
            <div className="flex flex-wrap items-center gap-2">
              {isSuperAdmin && (
                <select
                  value={reportBranchFilter}
                  onChange={(e) => setReportBranchFilter(e.target.value)}
                  className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                >
                  <option value="all">كل الفروع</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              )}
              <select
                value={reportDriverFilter}
                onChange={(e) => setReportDriverFilter(e.target.value)}
                className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
              >
                <option value="all">كل السائقين</option>
                {scopedDrivers.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
              <input
                type="date"
                value={reportStartDate}
                onChange={(e) => setReportStartDate(e.target.value)}
                className="h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <span className="text-slate-400">إلى</span>
              <input
                type="date"
                value={reportEndDate}
                onChange={(e) => setReportEndDate(e.target.value)}
                className="h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExportReport}
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 font-bold hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تصدير Excel</span>
              </button>
              <button
                type="button"
                onClick={() => printDocument()}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>طباعة التقرير</span>
              </button>
            </div>
          </div>

          <div className="ui-surface-card p-4 overflow-x-auto">
            <table className="w-full text-xs text-right min-w-[980px]">
              <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                <tr>
                  <th className="px-3 py-2.5 font-bold">السائق</th>
                  <th className="px-3 py-2.5 font-bold">الفرع</th>
                  <th className="px-3 py-2.5 font-bold text-center">إجمالي</th>
                  <th className="px-3 py-2.5 font-bold text-center">مكتمل</th>
                  <th className="px-3 py-2.5 font-bold text-center">ملغي</th>
                  <th className="px-3 py-2.5 font-bold">نقدي محصل</th>
                  <th className="px-3 py-2.5 font-bold">إلكتروني</th>
                  <th className="px-3 py-2.5 font-bold">عهدة معلقة</th>
                  <th className="px-3 py-2.5 font-bold">عمولة أساسية</th>
                  <th className="px-3 py-2.5 font-bold">مكافأة يومية</th>
                  <th className="px-3 py-2.5 font-bold">مكافأة شهرية</th>
                  <th className="px-3 py-2.5 font-bold text-left">إجمالي المستحق</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {reportRows.map((r) => (
                  <tr key={r.driver.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-3 py-2.5">
                      <div className="font-bold">{r.driver.name}</div>
                      <div className="text-[10px] text-slate-400 tabular-nums">{r.driver.phone}</div>
                    </td>
                    <td className="px-3 py-2.5">{branches.find((b) => b.id === r.driver.branchId)?.name}</td>
                    <td className="px-3 py-2.5 text-center tabular-nums font-bold">{r.totalOrders}</td>
                    <td className="px-3 py-2.5 text-center tabular-nums font-bold text-emerald-700">{r.completedOrders}</td>
                    <td className="px-3 py-2.5 text-center tabular-nums text-rose-600">{r.cancelledOrders}</td>
                    <td className="px-3 py-2.5 tabular-nums">{formatMoney(r.cashCollected)}</td>
                    <td className="px-3 py-2.5 tabular-nums">{formatMoney(r.electronicCollected)}</td>
                    <td className="px-3 py-2.5 tabular-nums font-bold text-amber-600">
                      {r.unsettledCustodyCount} ({formatMoney(r.unsettledCustodyValue)})
                    </td>
                    <td className="px-3 py-2.5 tabular-nums">{formatMoney(r.commission.baseCommission)}</td>
                    <td className="px-3 py-2.5 tabular-nums">
                      {formatMoney(r.commission.dailyBonusTotal)}
                      {r.commission.dailyTargetHits > 0 && (
                        <span className="text-[10px] text-slate-400 block">
                          ({r.commission.dailyTargetHits} يوم هدف)
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 tabular-nums">
                      {formatMoney(r.commission.monthlyBonusTotal)}
                      {r.commission.monthlyTargetHits > 0 && (
                        <span className="text-[10px] text-slate-400 block">
                          ({r.commission.monthlyTargetHits} شهر هدف)
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-left font-extrabold text-teal-700 dark:text-teal-400 tabular-nums">
                      {formatMoney(r.commission.totalCommission)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-slate-50 dark:bg-slate-800/70 font-extrabold">
                <tr>
                  <td colSpan={2} className="px-3 py-2.5">الإجمالي</td>
                  <td className="px-3 py-2.5 text-center tabular-nums">{reportTotals.totalOrders}</td>
                  <td className="px-3 py-2.5 text-center tabular-nums text-emerald-700">{reportTotals.completed}</td>
                  <td colSpan={3} />
                  <td className="px-3 py-2.5 tabular-nums text-amber-600">
                    {reportTotals.custodyCount} ({formatMoney(reportTotals.custodyValue)})
                  </td>
                  <td colSpan={3} />
                  <td className="px-3 py-2.5 text-left tabular-nums text-teal-700 dark:text-teal-400">
                    {formatMoney(reportTotals.totalCommission)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* ==================== TAB 4: READ-ONLY ZONES REFERENCE ==================== */}
      {tab === 'zones' && (
        <div className="ui-surface-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-extrabold flex items-center gap-2">
                <MapPin className="w-4 h-4 text-teal-700" />
                <span>المناطق الجغرافية المعتمدة (للقراءة فقط)</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                المصدر الوحيد لإضافة وتعديل وحذف المناطق ورسوم التوصيل هو <strong>التعريفات الأساسية</strong> لمنع أي تكرار في البيانات.
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigateTo('catalog', 'delivery_zones')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>إدارة المناطق في التعريفات الأساسية</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
            {storeDeliveryZones
              .filter((z) => isSuperAdmin || z.branchId === currentBranch.id)
              .map((z) => (
                <div
                  key={z.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3 flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="font-bold">{z.village || z.name}</div>
                    <div className="text-[11px] text-slate-500">
                      {[z.governorate, z.district].filter(Boolean).join(' — ') || branches.find((b) => b.id === z.branchId)?.name}
                    </div>
                  </div>
                  <span className="font-extrabold text-teal-700 dark:text-teal-400 tabular-nums shrink-0">
                    {formatMoney(z.fee)}
                  </span>
                </div>
              ))}
          </div>
        </div>
      )}
    </div>
  );
};
