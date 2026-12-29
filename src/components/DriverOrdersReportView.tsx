import React, { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Download,
  Printer,
  RotateCcw,
  Search,
  Truck,
  X,
} from 'lucide-react';
import { exportCsv, usePos } from '../context/PosContext';
import { SearchablePicker, type SearchableOption } from './ui/SearchablePicker';
import { computeDriverCommission, roundMoney } from '../utils/driverHelpers';
import {
  STORE_ORDER_STATUS_LABELS,
  STORE_PAYMENT_METHOD_LABELS,
  STORE_PAYMENT_STATUS_LABELS,
} from '../utils/storeHelpers';
import { formatDateTimeEn } from '../utils/formatters';
import { printDocument } from '../utils/print';
import type { StoreDriver, StoreOrder, StoreOrderStatus, StorePaymentMethodKey } from '../types/pos';

type DatePreset = 'all' | 'today' | 'yesterday' | 'this_week' | 'this_month' | 'custom';
type SortField = 'date' | 'orderNumber' | 'customer' | 'driver' | 'status' | 'netTotal' | 'commission';
type SortDir = 'asc' | 'desc';

function toLocalDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getPresetRange(preset: DatePreset): { from: string; to: string } {
  const now = new Date();
  if (preset === 'today') {
    const t = toLocalDateStr(now);
    return { from: t, to: t };
  }
  if (preset === 'yesterday') {
    const y = new Date(now);
    y.setDate(now.getDate() - 1);
    const s = toLocalDateStr(y);
    return { from: s, to: s };
  }
  if (preset === 'this_week') {
    const start = new Date(now);
    const day = start.getDay(); // 0=Sun
    const diffToSat = (day + 1) % 7;
    start.setDate(start.getDate() - diffToSat);
    return { from: toLocalDateStr(start), to: toLocalDateStr(now) };
  }
  if (preset === 'this_month') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    return { from: toLocalDateStr(start), to: toLocalDateStr(now) };
  }
  return { from: '', to: '' };
}

function statusBadgeClass(status: StoreOrderStatus): string {
  switch (status) {
    case 'completed':
      return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300';
    case 'out_for_delivery':
      return 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300';
    case 'preparing':
      return 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300';
    case 'accepted':
      return 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300';
    case 'cancelled':
      return 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300';
    case 'new':
    default:
      return 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300';
  }
}

interface EnrichedOrderRow {
  order: StoreOrder;
  driver: StoreDriver | undefined;
  driverDisplayName: string;
  zoneDisplayName: string;
  branchDisplayName: string;
  paymentMethodLabel: string;
  statusLabel: string;
  baseCommission: number;
  dateMs: number;
}

export const DriverOrdersReportView: React.FC = () => {
  const {
    currentTenant,
    branches,
    currentBranch,
    isSuperAdmin,
    can,
    storeDrivers,
    storeOrders,
    storeDeliveryZones,
    driverSettlements,
    formatMoney,
    notifyToast,
  } = usePos();

  const decimals = currentTenant.settings.decimals;

  const [datePreset, setDatePreset] = useState<DatePreset>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [branchFilter, setBranchFilter] = useState(isSuperAdmin ? 'all' : currentBranch.id);
  const effectiveBranchFilter = isSuperAdmin ? branchFilter : currentBranch.id;
  const [driverFilter, setDriverFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [zoneFilter, setZoneFilter] = useState('all');
  const [paymentMethodFilter, setPaymentMethodFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [sortField, setSortField] = useState<SortField>('date');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [selectedOrder, setSelectedOrder] = useState<EnrichedOrderRow | null>(null);

  const canView = can('reports.view');

  const driverMap = useMemo(() => {
    const map = new Map<string, StoreDriver>();
    for (const d of storeDrivers) map.set(d.id, d);
    return map;
  }, [storeDrivers]);

  const branchMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of branches) map.set(b.id, b.name);
    return map;
  }, [branches]);

  const settlementMap = useMemo(() => {
    const map = new Map<string, (typeof driverSettlements)[number]>();
    for (const s of driverSettlements) map.set(s.id, s);
    return map;
  }, [driverSettlements]);

  // Searchable dropdown options
  const driverOptions = useMemo<SearchableOption[]>(() => {
    const opts: SearchableOption[] = [
      { value: 'all', label: 'كل السائقين' },
      { value: '__none__', label: 'بدون سائق معيّن' },
    ];
    const seen = new Set<string>();
    for (const d of storeDrivers) {
      if (effectiveBranchFilter !== 'all' && d.branchId !== effectiveBranchFilter) continue;
      seen.add(d.id);
      opts.push({
        value: d.id,
        label: d.name,
        sublabel: d.phone || undefined,
        badge: d.commissionPerOrder ? `${formatMoney(d.commissionPerOrder)}/طلب` : undefined,
        keywords: `${d.name} ${d.phone || ''} ${d.vehicleInfo || ''}`,
      });
    }
    for (const o of storeOrders) {
      if (o.driverId && !seen.has(o.driverId)) {
        seen.add(o.driverId);
        opts.push({
          value: o.driverId,
          label: o.driverName || o.driverId,
          sublabel: 'سائق سابق',
        });
      }
    }
    return opts;
  }, [effectiveBranchFilter, formatMoney, storeDrivers, storeOrders]);

  const branchOptions = useMemo<SearchableOption[]>(
    () => [
      { value: 'all', label: 'جميع الفروع' },
      ...branches.map((b) => ({
        value: b.id,
        label: b.name,
        sublabel: b.code || undefined,
      })),
    ],
    [branches]
  );

  const statusOptions = useMemo<SearchableOption[]>(
    () => [
      { value: 'all', label: 'كل الحالات' },
      ...(Object.keys(STORE_ORDER_STATUS_LABELS) as StoreOrderStatus[]).map((key) => ({
        value: key,
        label: STORE_ORDER_STATUS_LABELS[key],
      })),
    ],
    []
  );

  const zoneOptions = useMemo<SearchableOption[]>(() => {
    const opts: SearchableOption[] = [
      { value: 'all', label: 'كل مناطق التوصيل' },
      { value: '__none__', label: 'بدون منطقة محددة' },
    ];
    const seen = new Set<string>();
    for (const z of storeDeliveryZones) {
      seen.add(z.id);
      opts.push({
        value: z.id,
        label: z.name,
        sublabel: [z.governorate, z.district, z.village].filter(Boolean).join(' · ') || undefined,
        keywords: `${z.name} ${z.governorate || ''} ${z.district || ''} ${z.village || ''}`,
      });
    }
    for (const o of storeOrders) {
      const key = o.zoneId || (o.zoneName ? `name:${o.zoneName}` : '');
      if (key && !seen.has(key)) {
        seen.add(key);
        opts.push({
          value: key,
          label: o.zoneName || key,
        });
      }
    }
    return opts;
  }, [storeDeliveryZones, storeOrders]);

  const paymentMethodOptions = useMemo<SearchableOption[]>(
    () => [
      { value: 'all', label: 'كل طرق الدفع' },
      ...(Object.keys(STORE_PAYMENT_METHOD_LABELS) as StorePaymentMethodKey[]).map((key) => ({
        value: key,
        label: STORE_PAYMENT_METHOD_LABELS[key],
      })),
    ],
    []
  );

  const startMs = useMemo(() => {
    if (!dateFrom) return undefined;
    const ms = new Date(`${dateFrom}T00:00:00`).getTime();
    return Number.isNaN(ms) ? undefined : ms;
  }, [dateFrom]);

  const endMs = useMemo(() => {
    if (!dateTo) return undefined;
    const ms = new Date(`${dateTo}T23:59:59.999`).getTime();
    return Number.isNaN(ms) ? undefined : ms;
  }, [dateTo]);

  const enrichedFilteredRows = useMemo<EnrichedOrderRow[]>(() => {
    const q = search.trim().toLowerCase();

    const rows: EnrichedOrderRow[] = [];
    for (const order of storeOrders) {
      if (effectiveBranchFilter !== 'all' && order.branchId !== effectiveBranchFilter) continue;

      if (driverFilter === '__none__') {
        if (order.driverId) continue;
      } else if (driverFilter !== 'all' && order.driverId !== driverFilter) {
        continue;
      }

      if (statusFilter !== 'all' && order.status !== statusFilter) continue;

      if (zoneFilter === '__none__') {
        if (order.zoneId || order.zoneName) continue;
      } else if (zoneFilter !== 'all') {
        const orderZoneKey = order.zoneId || (order.zoneName ? `name:${order.zoneName}` : '');
        if (orderZoneKey !== zoneFilter) continue;
      }

      if (paymentMethodFilter !== 'all' && order.paymentMethod !== paymentMethodFilter) continue;

      const dateIso = order.completedAt || order.updatedAt || order.createdAt;
      const dateMs = new Date(dateIso).getTime();
      if (typeof startMs === 'number' && !Number.isNaN(dateMs) && dateMs < startMs) continue;
      if (typeof endMs === 'number' && !Number.isNaN(dateMs) && dateMs > endMs) continue;

      const driver = order.driverId ? driverMap.get(order.driverId) : undefined;
      const driverDisplayName = order.driverName || driver?.name || (order.driverId ? order.driverId : 'بدون سائق');
      const zoneDisplayName =
        order.zoneName ||
        [order.zoneGovernorate, order.zoneDistrict, order.zoneVillage].filter(Boolean).join(' / ') ||
        (order.fulfillmentType === 'pickup' ? 'استلام من الفرع' : '—');
      const branchDisplayName = order.branchName || branchMap.get(order.branchId) || '—';
      const paymentMethodLabel =
        order.paymentMethodLabel || STORE_PAYMENT_METHOD_LABELS[order.paymentMethod] || order.paymentMethod;
      const statusLabel = STORE_ORDER_STATUS_LABELS[order.status] || order.status;

      // Exact per-order base commission formula reused from driverHelpers.ts:169,195
      const baseCommission =
        order.status === 'completed' && driver
          ? roundMoney(Math.max(0, Number(driver.commissionPerOrder || 0)), decimals)
          : 0;

      if (q) {
        const hay = `${order.orderNumber} ${order.customerName} ${order.customerPhone} ${driverDisplayName} ${zoneDisplayName} ${order.notes || ''}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }

      rows.push({
        order,
        driver,
        driverDisplayName,
        zoneDisplayName,
        branchDisplayName,
        paymentMethodLabel,
        statusLabel,
        baseCommission,
        dateMs: Number.isNaN(dateMs) ? 0 : dateMs,
      });
    }

    const dir = sortDir === 'asc' ? 1 : -1;
    rows.sort((a, b) => {
      switch (sortField) {
        case 'orderNumber':
          return a.order.orderNumber.localeCompare(b.order.orderNumber, 'ar') * dir;
        case 'customer':
          return a.order.customerName.localeCompare(b.order.customerName, 'ar') * dir;
        case 'driver':
          return a.driverDisplayName.localeCompare(b.driverDisplayName, 'ar') * dir;
        case 'status':
          return a.statusLabel.localeCompare(b.statusLabel, 'ar') * dir;
        case 'netTotal':
          return ((a.order.netTotal || 0) - (b.order.netTotal || 0)) * dir;
        case 'commission':
          return (a.baseCommission - b.baseCommission) * dir;
        case 'date':
        default:
          return (a.dateMs - b.dateMs) * dir;
      }
    });

    return rows;
  }, [
    branchMap,
    decimals,
    driverFilter,
    driverMap,
    effectiveBranchFilter,
    endMs,
    paymentMethodFilter,
    search,
    sortDir,
    sortField,
    startMs,
    statusFilter,
    storeOrders,
    zoneFilter,
  ]);

  // Period-level target bonuses reused verbatim from computeDriverCommission()
  const bonusSummary = useMemo(() => {
    const relevantDriverIds = new Set<string>();
    for (const r of enrichedFilteredRows) {
      if (r.order.driverId && r.order.status === 'completed') {
        relevantDriverIds.add(r.order.driverId);
      }
    }
    let dailyBonusTotal = 0;
    let monthlyBonusTotal = 0;
    const perDriver: Array<{
      driverId: string;
      driverName: string;
      completedCount: number;
      baseCommission: number;
      dailyBonusTotal: number;
      dailyTargetHits: number;
      monthlyBonusTotal: number;
      monthlyTargetHits: number;
      totalCommission: number;
    }> = [];

    for (const dId of relevantDriverIds) {
      const driver = driverMap.get(dId);
      if (!driver) continue;
      const driverScopedOrders = storeOrders.filter((o) => {
        if (effectiveBranchFilter !== 'all' && o.branchId !== effectiveBranchFilter) return false;
        if (zoneFilter === '__none__') {
          if (o.zoneId || o.zoneName) return false;
        } else if (zoneFilter !== 'all') {
          const orderZoneKey = o.zoneId || (o.zoneName ? `name:${o.zoneName}` : '');
          if (orderZoneKey !== zoneFilter) return false;
        }
        if (paymentMethodFilter !== 'all' && o.paymentMethod !== paymentMethodFilter) return false;
        return true;
      });
      const brk = computeDriverCommission(driver, driverScopedOrders, startMs, endMs, decimals);
      dailyBonusTotal = roundMoney(dailyBonusTotal + brk.dailyBonusTotal, decimals);
      monthlyBonusTotal = roundMoney(monthlyBonusTotal + brk.monthlyBonusTotal, decimals);
      if (brk.totalCommission > 0 || brk.completedCount > 0) {
        perDriver.push({
          driverId: driver.id,
          driverName: driver.name,
          completedCount: brk.completedCount,
          baseCommission: brk.baseCommission,
          dailyBonusTotal: brk.dailyBonusTotal,
          dailyTargetHits: brk.dailyTargetHits,
          monthlyBonusTotal: brk.monthlyBonusTotal,
          monthlyTargetHits: brk.monthlyTargetHits,
          totalCommission: brk.totalCommission,
        });
      }
    }

    return {
      dailyBonusTotal,
      monthlyBonusTotal,
      totalBonus: roundMoney(dailyBonusTotal + monthlyBonusTotal, decimals),
      perDriver,
    };
  }, [
    decimals,
    driverMap,
    effectiveBranchFilter,
    endMs,
    enrichedFilteredRows,
    paymentMethodFilter,
    startMs,
    storeOrders,
    zoneFilter,
  ]);

  const totals = useMemo(() => {
    const orderCount = enrichedFilteredRows.length;
    const completedCount = enrichedFilteredRows.filter((r) => r.order.status === 'completed').length;
    const totalOrderValue = roundMoney(
      enrichedFilteredRows.reduce((s, r) => s + (r.order.netTotal || 0), 0),
      decimals
    );
    const totalBaseCommission = roundMoney(
      enrichedFilteredRows.reduce((s, r) => s + r.baseCommission, 0),
      decimals
    );
    const grandTotalCommission = roundMoney(totalBaseCommission + bonusSummary.totalBonus, decimals);
    return { orderCount, completedCount, totalOrderValue, totalBaseCommission, grandTotalCommission };
  }, [bonusSummary.totalBonus, decimals, enrichedFilteredRows]);

  const totalPages = Math.max(1, Math.ceil(enrichedFilteredRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return enrichedFilteredRows.slice(start, start + pageSize);
  }, [enrichedFilteredRows, pageSize, safePage]);

  const hasActiveFilters =
    datePreset !== 'all' ||
    Boolean(dateFrom) ||
    Boolean(dateTo) ||
    (isSuperAdmin && branchFilter !== 'all') ||
    driverFilter !== 'all' ||
    statusFilter !== 'all' ||
    zoneFilter !== 'all' ||
    paymentMethodFilter !== 'all' ||
    Boolean(search.trim());

  const resetFilters = () => {
    setDatePreset('all');
    setDateFrom('');
    setDateTo('');
    if (isSuperAdmin) setBranchFilter('all');
    setDriverFilter('all');
    setStatusFilter('all');
    setZoneFilter('all');
    setPaymentMethodFilter('all');
    setSearch('');
    setPage(1);
  };

  const applyDatePreset = (preset: DatePreset) => {
    setDatePreset(preset);
    if (preset === 'custom') return;
    const r = getPresetRange(preset);
    setDateFrom(r.from);
    setDateTo(r.to);
    setPage(1);
  };

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir(field === 'date' || field === 'netTotal' || field === 'commission' ? 'desc' : 'asc');
    }
    setPage(1);
  };

  const handleExport = () => {
    exportCsv(
      `driver-orders-report-${currentTenant.slug}-${dateFrom || 'all'}-to-${dateTo || 'all'}.csv`,
      [
        'رقم الطلب',
        'التاريخ والوقت',
        'الفرع',
        'اسم العميل',
        'هاتف العميل',
        'السائق',
        'المنطقة',
        'حالة الطلب',
        'طريقة الدفع',
        'حالة الدفع',
        'قيمة الطلب',
        'العمولة الأساسية',
        'ملاحظات',
      ],
      enrichedFilteredRows.map((r) => [
        r.order.orderNumber,
        formatDateTimeEn(r.order.completedAt || r.order.updatedAt || r.order.createdAt),
        r.branchDisplayName,
        r.order.customerName,
        r.order.customerPhone,
        r.driverDisplayName,
        r.zoneDisplayName,
        r.statusLabel,
        r.paymentMethodLabel,
        STORE_PAYMENT_STATUS_LABELS[r.order.paymentStatus] || r.order.paymentStatus,
        r.order.netTotal,
        r.baseCommission,
        r.order.notes || '',
      ])
    );
    notifyToast('success', 'تم تصدير تقرير طلبات السائقين والعمولات بنجاح.');
  };

  if (!canView) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-2">
        <p className="text-base font-bold text-rose-600 dark:text-rose-400">
          ليست لديك صلاحية عرض تقرير طلبات السائقين والعمولات
        </p>
        <p className="text-xs text-slate-500">
          يتطلب هذا التقرير صلاحية استعراض التقارير (reports.view).
        </p>
      </div>
    );
  }

  const renderSortIcon = (field: SortField) => (
    <ArrowUpDown
      className={`w-3 h-3 inline-block mr-1 ${
        sortField === field ? 'text-teal-700 dark:text-teal-400' : 'text-slate-400 opacity-60'
      }`}
    />
  );

  return (
    <div className="space-y-5">
      {/* Print Header */}
      <div className="hidden print:block border-b border-slate-300 pb-3 mb-4 text-xs">
        <div className="text-lg font-bold">{currentTenant.name} — تقرير طلبات السائقين والعمولات</div>
        <div className="text-slate-600 mt-1 space-x-2 space-x-reverse">
          <span>تاريخ الطباعة: {formatDateTimeEn(new Date())}</span>
          <span>· عدد الطلبات: {totals.orderCount}</span>
          <span>· إجمالي القيم: {formatMoney(totals.totalOrderValue)}</span>
          <span>· إجمالي العمولات: {formatMoney(totals.totalBaseCommission)}</span>
          {dateFrom && <span>· من: {dateFrom}</span>}
          {dateTo && <span>· إلى: {dateTo}</span>}
        </div>
      </div>

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Truck className="w-6 h-6 text-teal-700 dark:text-teal-400" />
            <span>تقرير طلبات السائقين والعمولات</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            عرض تفصيلي لجميع طلبات التوصيل المرتبطة بالسائقين مع حساب العمولة الأساسية ومكافآت الأهداف (للقراءة فقط)
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => printDocument('تقرير طلبات السائقين والعمولات')}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>طباعة التقرير</span>
          </button>
          <button
            type="button"
            onClick={handleExport}
            disabled={enrichedFilteredRows.length === 0}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>تصدير Excel</span>
          </button>
        </div>
      </div>

      {/* Filters Panel */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs no-print">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
          {/* Free text search */}
          <div className="relative sm:col-span-2 lg:col-span-2">
            <label className="block mb-1 text-[11px] font-bold text-slate-600 dark:text-slate-300">
              بحث نصي
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="رقم الطلب، اسم العميل، الهاتف، السائق..."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pr-8 pl-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
              />
            </div>
          </div>

          <SearchablePicker
            label="السائق"
            options={driverOptions}
            value={driverFilter}
            onChange={(val) => {
              setDriverFilter(val || 'all');
              setPage(1);
            }}
            placeholder="كل السائقين"
            searchPlaceholder="ابحث باسم أو هاتف السائق..."
            clearable={driverFilter !== 'all'}
          />

          <SearchablePicker
            label="حالة الطلب"
            options={statusOptions}
            value={statusFilter}
            onChange={(val) => {
              setStatusFilter(val || 'all');
              setPage(1);
            }}
            placeholder="كل الحالات"
            searchPlaceholder="ابحث في الحالات..."
            clearable={statusFilter !== 'all'}
          />

          <SearchablePicker
            label="منطقة التوصيل"
            options={zoneOptions}
            value={zoneFilter}
            onChange={(val) => {
              setZoneFilter(val || 'all');
              setPage(1);
            }}
            placeholder="كل المناطق"
            searchPlaceholder="ابحث باسم المنطقة..."
            clearable={zoneFilter !== 'all'}
          />

          <SearchablePicker
            label="طريقة الدفع"
            options={paymentMethodOptions}
            value={paymentMethodFilter}
            onChange={(val) => {
              setPaymentMethodFilter(val || 'all');
              setPage(1);
            }}
            placeholder="كل طرق الدفع"
            searchPlaceholder="ابحث في طرق الدفع..."
            clearable={paymentMethodFilter !== 'all'}
          />
        </div>

        <div className="flex flex-wrap items-end justify-between gap-3 pt-2.5 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-end gap-2.5">
            {isSuperAdmin && (
              <div className="w-44">
                <SearchablePicker
                  label="الفرع"
                  options={branchOptions}
                  value={branchFilter}
                  onChange={(val) => {
                    setBranchFilter(val || 'all');
                    setDriverFilter('all');
                    setPage(1);
                  }}
                  placeholder="جميع الفروع"
                  searchPlaceholder="ابحث باسم الفرع..."
                  clearable={branchFilter !== 'all'}
                />
              </div>
            )}

            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden bg-slate-50 dark:bg-slate-950">
              {(
                [
                  { id: 'all', label: 'الكل' },
                  { id: 'today', label: 'اليوم' },
                  { id: 'yesterday', label: 'أمس' },
                  { id: 'this_week', label: 'هذا الأسبوع' },
                  { id: 'this_month', label: 'هذا الشهر' },
                ] as const
              ).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyDatePreset(preset.id)}
                  className={`px-2.5 py-1.5 font-semibold whitespace-nowrap ${
                    datePreset === preset.id
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="text-slate-500">من:</span>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setDatePreset('custom');
                  setPage(1);
                }}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 tabular-nums"
              />
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-slate-500">إلى:</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setDatePreset('custom');
                  setPage(1);
                }}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 tabular-nums"
              />
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="text-[11px] text-slate-500 tabular-nums">
              {totals.orderCount} طلب
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>مسح الفلاتر</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">عدد الطلبات المعروضة</div>
          <div className="text-xl font-bold tabular-nums mt-1">{totals.orderCount}</div>
          <div className="text-[11px] text-slate-400 tabular-nums mt-0.5">
            المكتملة: {totals.completedCount}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">إجمالي قيم الطلبات</div>
          <div className="text-xl font-bold tabular-nums mt-1">{formatMoney(totals.totalOrderValue)}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">إجمالي العمولات الأساسية</div>
          <div className="text-xl font-bold text-teal-700 dark:text-teal-400 tabular-nums mt-1">
            {formatMoney(totals.totalBaseCommission)}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">حسب عمولة الطلب للطلبات المكتملة</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">إجمالي المستحقات (شامل المكافآت)</div>
          <div className="text-xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums mt-1">
            {formatMoney(totals.grandTotalCommission)}
          </div>
          <div className="text-[11px] text-slate-400 tabular-nums mt-0.5">
            مكافآت الأهداف: {formatMoney(bonusSummary.totalBonus)}
          </div>
        </div>
      </div>

      {/* Orders Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-3 px-3">
                  <button type="button" onClick={() => toggleSort('orderNumber')} className="font-bold hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap">
                    رقم الطلب {renderSortIcon('orderNumber')}
                  </button>
                </th>
                <th className="py-3 px-3">
                  <button type="button" onClick={() => toggleSort('date')} className="font-bold hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap">
                    التاريخ / الوقت {renderSortIcon('date')}
                  </button>
                </th>
                <th className="py-3 px-3">
                  <button type="button" onClick={() => toggleSort('customer')} className="font-bold hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap">
                    العميل {renderSortIcon('customer')}
                  </button>
                </th>
                <th className="py-3 px-3">
                  <button type="button" onClick={() => toggleSort('driver')} className="font-bold hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap">
                    السائق {renderSortIcon('driver')}
                  </button>
                </th>
                <th className="py-3 px-3 whitespace-nowrap">المنطقة</th>
                <th className="py-3 px-3">
                  <button type="button" onClick={() => toggleSort('status')} className="font-bold hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap">
                    حالة الطلب {renderSortIcon('status')}
                  </button>
                </th>
                <th className="py-3 px-3 whitespace-nowrap">الدفع</th>
                <th className="py-3 px-3">
                  <button type="button" onClick={() => toggleSort('netTotal')} className="font-bold hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap">
                    قيمة الطلب {renderSortIcon('netTotal')}
                  </button>
                </th>
                <th className="py-3 px-3">
                  <button type="button" onClick={() => toggleSort('commission')} className="font-bold hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap">
                    العمولة {renderSortIcon('commission')}
                  </button>
                </th>
                <th className="py-3 px-3 whitespace-nowrap">ملاحظات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {paginatedRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-slate-400 font-semibold">
                    لا توجد طلبات مطابقة للفلاتر
                  </td>
                </tr>
              ) : (
                paginatedRows.map((row) => (
                  <tr
                    key={row.order.id}
                    onClick={() => setSelectedOrder(row)}
                    className="hover:bg-teal-50/40 dark:hover:bg-teal-950/20 cursor-pointer transition-colors"
                  >
                    <td className="py-2.5 px-3 font-mono-tabular font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {row.order.orderNumber}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums text-slate-500 whitespace-nowrap">
                      {formatDateTimeEn(row.order.completedAt || row.order.updatedAt || row.order.createdAt)}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-bold text-slate-900 dark:text-slate-100">{row.order.customerName}</div>
                      <div className="text-[11px] text-slate-500 tabular-nums">{row.order.customerPhone}</div>
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                      {row.driverDisplayName}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">
                      {row.zoneDisplayName}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-bold ${statusBadgeClass(row.order.status)}`}>
                        {row.statusLabel}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      <div>{row.paymentMethodLabel}</div>
                      <div className="text-[10px] text-slate-400">
                        {STORE_PAYMENT_STATUS_LABELS[row.order.paymentStatus] || row.order.paymentStatus}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 tabular-nums font-semibold whitespace-nowrap">
                      {formatMoney(row.order.netTotal || 0)}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums font-bold text-teal-700 dark:text-teal-400 whitespace-nowrap">
                      {formatMoney(row.baseCommission)}
                    </td>
                    <td className="py-2.5 px-3 text-slate-500 max-w-[180px] truncate" title={row.order.notes || ''}>
                      {row.order.notes || '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {enrichedFilteredRows.length > 0 && (
              <tfoot className="bg-slate-50 dark:bg-slate-950/70 border-t border-slate-200 dark:border-slate-800 font-bold">
                <tr>
                  <td colSpan={7} className="py-3 px-3 text-slate-700 dark:text-slate-200">
                    الإجمالي ({totals.orderCount} طلب · {totals.completedCount} مكتمل)
                  </td>
                  <td className="py-3 px-3 tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {formatMoney(totals.totalOrderValue)}
                  </td>
                  <td className="py-3 px-3 tabular-nums text-teal-700 dark:text-teal-400 whitespace-nowrap">
                    {formatMoney(totals.totalBaseCommission)}
                  </td>
                  <td className="py-3 px-3 text-[11px] text-slate-500">
                    {bonusSummary.totalBonus > 0 ? `+ ${formatMoney(bonusSummary.totalBonus)} مكافآت` : '—'}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {/* Pagination */}
        {enrichedFilteredRows.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-t border-slate-100 dark:border-slate-800 text-xs no-print">
            <div className="flex items-center gap-2 text-slate-500">
              <span>عرض</span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1"
              >
                <option value={15}>15</option>
                <option value={30}>30</option>
                <option value={50}>50</option>
              </select>
              <span>لكل صفحة · إجمالي {enrichedFilteredRows.length} طلب</span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <ChevronRight className="w-3.5 h-3.5" />
                <span>السابق</span>
              </button>
              <span className="tabular-nums font-semibold">
                {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <span>التالي</span>
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Period Driver Target Bonuses Summary (shown only when drivers have activity) */}
      {bonusSummary.perDriver.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 font-bold text-sm">
            ملخص عمولات ومكافآت الأهداف حسب السائق (وفق شروط بطاقة السائق)
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500">
                <tr>
                  <th className="py-2.5 px-4">السائق</th>
                  <th className="py-2.5 px-4">الطلبات المكتملة</th>
                  <th className="py-2.5 px-4">العمولة الأساسية</th>
                  <th className="py-2.5 px-4">مكافأة الهدف اليومي</th>
                  <th className="py-2.5 px-4">مكافأة الهدف الشهري</th>
                  <th className="py-2.5 px-4">إجمالي المستحقات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {bonusSummary.perDriver.map((d) => (
                  <tr key={d.driverId}>
                    <td className="py-2.5 px-4 font-bold">{d.driverName}</td>
                    <td className="py-2.5 px-4 tabular-nums">{d.completedCount}</td>
                    <td className="py-2.5 px-4 tabular-nums">{formatMoney(d.baseCommission)}</td>
                    <td className="py-2.5 px-4 tabular-nums">
                      {formatMoney(d.dailyBonusTotal)}
                      {d.dailyTargetHits > 0 && (
                        <span className="text-[10px] text-emerald-600 mr-1">({d.dailyTargetHits} يوم)</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 tabular-nums">
                      {formatMoney(d.monthlyBonusTotal)}
                      {d.monthlyTargetHits > 0 && (
                        <span className="text-[10px] text-emerald-600 mr-1">({d.monthlyTargetHits} شهر)</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 tabular-nums font-bold text-teal-700 dark:text-teal-400">
                      {formatMoney(d.totalCommission)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Read-only Order & Commission Details Modal */}
      {selectedOrder && (
        <div
          className="fixed inset-0 z-[100] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 no-print"
          onClick={() => setSelectedOrder(null)}
        >
          <div
            className="w-full max-w-2xl bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="text-base font-extrabold text-slate-900 dark:text-slate-100">
                  تفاصيل الطلب {selectedOrder.order.orderNumber}
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {formatDateTimeEn(selectedOrder.order.createdAt)} · {selectedOrder.branchDisplayName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-100 dark:border-slate-800">
                  <div className="text-[10px] text-slate-500">العميل</div>
                  <div className="font-bold mt-0.5">{selectedOrder.order.customerName}</div>
                  <div className="text-[11px] text-slate-500 tabular-nums">{selectedOrder.order.customerPhone}</div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-100 dark:border-slate-800">
                  <div className="text-[10px] text-slate-500">السائق</div>
                  <div className="font-bold mt-0.5">{selectedOrder.driverDisplayName}</div>
                  <div className="text-[11px] text-slate-500 tabular-nums">
                    {selectedOrder.driver?.phone || '—'}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-100 dark:border-slate-800">
                  <div className="text-[10px] text-slate-500">الحالة</div>
                  <span className={`inline-block mt-1 px-2 py-0.5 rounded-full text-[11px] font-bold ${statusBadgeClass(selectedOrder.order.status)}`}>
                    {selectedOrder.statusLabel}
                  </span>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-100 dark:border-slate-800">
                  <div className="text-[10px] text-slate-500">المنطقة</div>
                  <div className="font-semibold mt-0.5">{selectedOrder.zoneDisplayName}</div>
                  {selectedOrder.order.address && (
                    <div className="text-[10px] text-slate-500 mt-0.5">{selectedOrder.order.address}</div>
                  )}
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-100 dark:border-slate-800">
                  <div className="text-[10px] text-slate-500">الدفع</div>
                  <div className="font-semibold mt-0.5">{selectedOrder.paymentMethodLabel}</div>
                  <div className="text-[10px] text-slate-500">
                    {STORE_PAYMENT_STATUS_LABELS[selectedOrder.order.paymentStatus] || selectedOrder.order.paymentStatus}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800">
                  <div className="text-[10px] text-teal-700 dark:text-teal-300">عمولة الطلب الأساسية</div>
                  <div className="text-base font-extrabold tabular-nums text-teal-800 dark:text-teal-300 mt-0.5">
                    {formatMoney(selectedOrder.baseCommission)}
                  </div>
                  <div className="text-[10px] text-teal-700/80 dark:text-teal-400/80">
                    {selectedOrder.order.status === 'completed'
                      ? `معدل السائق: ${formatMoney(selectedOrder.driver?.commissionPerOrder || 0)}/طلب`
                      : 'تُحتسب فقط عند اكتمال الطلب'}
                  </div>
                </div>
              </div>

              {/* Settlement Status */}
              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-slate-700 dark:text-slate-200">حالة تسوية العهدة: </span>
                  {selectedOrder.order.driverSettledAt ? (
                    <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                      مسوّاة بتاريخ {formatDateTimeEn(selectedOrder.order.driverSettledAt)}
                      {selectedOrder.order.driverSettledByUserName
                        ? ` · بواسطة ${selectedOrder.order.driverSettledByUserName}`
                        : ''}
                    </span>
                  ) : selectedOrder.order.driverId && selectedOrder.order.status !== 'cancelled' ? (
                    <span className="text-amber-700 dark:text-amber-400 font-semibold">غير مسوّاة (في العهدة)</span>
                  ) : (
                    <span className="text-slate-500">—</span>
                  )}
                </div>
                {selectedOrder.order.driverSettlementId && settlementMap.get(selectedOrder.order.driverSettlementId) && (
                  <span className="text-[11px] font-mono-tabular text-slate-500">
                    مرجع التسوية: {selectedOrder.order.driverSettlementId}
                  </span>
                )}
              </div>

              {/* Order Items */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-3 py-2 bg-slate-50 dark:bg-slate-950/60 font-bold text-slate-600 dark:text-slate-300">
                  أصناف الطلب ({selectedOrder.order.items.length})
                </div>
                <table className="w-full text-xs text-right">
                  <thead className="text-[11px] text-slate-500 border-b border-slate-100 dark:border-slate-800">
                    <tr>
                      <th className="py-2 px-3">الصنف</th>
                      <th className="py-2 px-3">الكمية</th>
                      <th className="py-2 px-3">سعر الوحدة</th>
                      <th className="py-2 px-3">الإجمالي</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {selectedOrder.order.items.map((it, idx) => (
                      <tr key={idx}>
                        <td className="py-2 px-3">
                          <span className="font-semibold">{it.name}</span>
                          {it.variantName && <span className="text-slate-500 mr-1">({it.variantName})</span>}
                        </td>
                        <td className="py-2 px-3 tabular-nums">{it.qty}</td>
                        <td className="py-2 px-3 tabular-nums">{formatMoney(it.unitPrice)}</td>
                        <td className="py-2 px-3 tabular-nums font-semibold">{formatMoney(it.lineTotal)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Totals Breakdown */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/60">
                  <div className="text-[10px] text-slate-500">المجموع الفرعي</div>
                  <div className="font-bold tabular-nums">{formatMoney(selectedOrder.order.subtotal || 0)}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/60">
                  <div className="text-[10px] text-slate-500">رسوم التوصيل</div>
                  <div className="font-bold tabular-nums">{formatMoney(selectedOrder.order.deliveryFee || 0)}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/60">
                  <div className="text-[10px] text-slate-500">الضريبة</div>
                  <div className="font-bold tabular-nums">{formatMoney(selectedOrder.order.tax || 0)}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40">
                  <div className="text-[10px] text-emerald-700 dark:text-emerald-300">صافي قيمة الطلب</div>
                  <div className="font-extrabold tabular-nums text-emerald-800 dark:text-emerald-200">
                    {formatMoney(selectedOrder.order.netTotal || 0)}
                  </div>
                </div>
              </div>

              {selectedOrder.order.notes && (
                <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200">
                  <span className="font-bold">ملاحظات: </span>
                  {selectedOrder.order.notes}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
