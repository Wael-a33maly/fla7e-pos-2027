import React, { useEffect, useMemo, useState } from 'react';
import {
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Legend,
  LinearScale,
  Tooltip,
} from 'chart.js';
import { Bar } from 'react-chartjs-2';
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  CreditCard,
  DollarSign,
  Download,
  Eye,
  Layers,
  Lock,
  Package,
  Printer,
  RefreshCw,
  ShoppingBag,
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
import { printDocument } from '../utils/print';
import { computeTrendPercent } from '../utils/safeMath';
import { buildScopedStorageKey, readStorageString, writeStorageString } from '../utils/storage';
import { FONT_FAMILY_STACKS } from '../utils/themeEngine';
import { LiveOperationsCards } from './dashboard/LiveOperationsCards';

ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip, Legend);

type ChartTimeframe = 'daily' | 'weekly' | 'monthly' | 'yearly';
type ProductChartTimeframe = 'daily' | 'weekly' | 'monthly' | 'yearly' | 'all';
type ProductChartMetric = 'revenue' | 'qty';

const BRANCH_BAR_PALETTE = [
  { bg: 'rgba(11, 79, 74, 0.84)', border: 'rgb(11, 79, 74)', chip: 'bg-slate-100/80 text-slate-800 border-slate-200/90 dark:bg-slate-800/70 dark:text-slate-200 dark:border-slate-700' },
  { bg: 'rgba(30, 58, 95, 0.84)', border: 'rgb(30, 58, 95)', chip: 'bg-slate-100/80 text-slate-800 border-slate-200/90 dark:bg-slate-800/70 dark:text-slate-200 dark:border-slate-700' },
  { bg: 'rgba(51, 102, 133, 0.82)', border: 'rgb(51, 102, 133)', chip: 'bg-slate-100/80 text-slate-800 border-slate-200/90 dark:bg-slate-800/70 dark:text-slate-200 dark:border-slate-700' },
  { bg: 'rgba(146, 64, 14, 0.76)', border: 'rgb(146, 64, 14)', chip: 'bg-slate-100/80 text-slate-800 border-slate-200/90 dark:bg-slate-800/70 dark:text-slate-200 dark:border-slate-700' },
  { bg: 'rgba(100, 116, 139, 0.82)', border: 'rgb(100, 116, 139)', chip: 'bg-slate-100/80 text-slate-800 border-slate-200/90 dark:bg-slate-800/70 dark:text-slate-200 dark:border-slate-700' },
  { bg: 'rgba(71, 85, 105, 0.84)', border: 'rgb(71, 85, 105)', chip: 'bg-slate-100/80 text-slate-800 border-slate-200/90 dark:bg-slate-800/70 dark:text-slate-200 dark:border-slate-700' },
];

export const DashboardView: React.FC = () => {
  const {
    currentTenant,
    currentUser,
    branches,
    currentBranch,
    categories,
    products,
    shifts,
    invoices,
    expenses,
    warehouseInvoices,
    paymentMethods,
    isSuperAdmin,
    isBranchManager,
    canAccessShift,
    canAccessRecord,
    can,
    formatMoney,
    setActiveTab,
    navigateTo,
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
    unacceptedNewStoreOrdersCount,
  } = usePos();

  const [chartTimeframe, setChartTimeframe] = useState<ChartTimeframe>('daily');
  const [topSalesTimeframe, setTopSalesTimeframe] = useState<ProductChartTimeframe>('daily');
  const [topSalesMetric, setTopSalesMetric] = useState<ProductChartMetric>('revenue');
  const [topSalesBranchId, setTopSalesBranchId] = useState<string>('all');
  const [selectedShiftForModal, setSelectedShiftForModal] = useState<Shift | null>(null);
  const [selectedBranchForModal, setSelectedBranchForModal] = useState<Branch | null>(null);
  const [showConflictsModal, setShowConflictsModal] = useState(false);
  const activeChartFont =
    FONT_FAMILY_STACKS[currentTenant.settings.uiTheme?.fontFamily || 'ibm_plex'] ||
    FONT_FAMILY_STACKS.ibm_plex;

  // Collapsible sections to reduce dashboard clutter (persisted per user/tenant)
  const openShiftsCollapseKey = buildScopedStorageKey('dash_open_shifts_open', currentTenant.id, currentUser.id);
  const branchesCollapseKey = buildScopedStorageKey('dash_branches_open', currentTenant.id, currentUser.id);
  const [openShiftsExpanded, setOpenShiftsExpanded] = useState<boolean>(
    () => readStorageString(openShiftsCollapseKey, '0') === '1'
  );
  const [branchesExpanded, setBranchesExpanded] = useState<boolean>(
    () => readStorageString(branchesCollapseKey, '0') === '1'
  );

  const toggleOpenShiftsExpanded = () => {
    setOpenShiftsExpanded((prev) => {
      const next = !prev;
      writeStorageString(openShiftsCollapseKey, next ? '1' : '0');
      return next;
    });
  };
  const toggleBranchesExpanded = () => {
    setBranchesExpanded((prev) => {
      const next = !prev;
      writeStorageString(branchesCollapseKey, next ? '1' : '0');
      return next;
    });
  };

  // Auto-roll "today" at midnight when left open on kiosk/monitor screens
  const [dayKey, setDayKey] = useState<string>(() => new Date().toISOString().slice(0, 10));
  useEffect(() => {
    const id = window.setInterval(() => {
      const current = new Date().toISOString().slice(0, 10);
      setDayKey((prev) => (prev === current ? prev : current));
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);

  // Close dashboard modals with Escape key
  useEffect(() => {
    if (!selectedShiftForModal && !selectedBranchForModal && !showConflictsModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedShiftForModal(null);
        setSelectedBranchForModal(null);
        setShowConflictsModal(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedBranchForModal, selectedShiftForModal, showConflictsModal]);

  // Strictly restrict branch access: ONLY Super Admin sees all branches
  const scopedBranches = useMemo(() => {
    if (isSuperAdmin) return branches;
    return branches.filter((b) => b.id === currentBranch.id);
  }, [branches, currentBranch.id, isSuperAdmin]);

  // Complete user-level & branch-level isolation
  const scopedShifts = useMemo(() => shifts.filter(canAccessShift), [canAccessShift, shifts]);
  const scopedInvoices = useMemo(() => invoices.filter(canAccessRecord), [canAccessRecord, invoices]);
  const scopedExpenses = useMemo(() => expenses.filter(canAccessRecord), [canAccessRecord, expenses]);
  const scopedWarehouseInvoices = useMemo(
    () => warehouseInvoices.filter((w) => canAccessRecord({ userId: w.userId, branchId: w.branchId })),
    [canAccessRecord, warehouseInvoices]
  );
  const scopedNotifications = useMemo(
    () => notifications.filter((n) => isSuperAdmin || !n.branchId || n.branchId === 'all' || n.branchId === currentBranch.id),
    [currentBranch.id, isSuperAdmin, notifications]
  );

  const openShifts = useMemo(() => scopedShifts.filter((s) => s.status === 'open'), [scopedShifts]);
  const unreadNotifs = scopedNotifications.filter((n) => !n.read).length;

  const todayStartMs = useMemo(() => {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    return startOfDay.getTime();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dayKey]);

  const yesterdayStartMs = todayStartMs - 86_400_000;

  // Real-time Today metrics
  const todayInvoices = useMemo(() => {
    return scopedInvoices.filter((i) => {
      const matchDate = new Date(i.createdAt).getTime() >= todayStartMs;
      return matchDate && i.status === 'completed';
    });
  }, [scopedInvoices, todayStartMs]);

  const yesterdayInvoices = useMemo(() => {
    return scopedInvoices.filter((i) => {
      const ts = new Date(i.createdAt).getTime();
      return ts >= yesterdayStartMs && ts < todayStartMs && i.status === 'completed';
    });
  }, [scopedInvoices, todayStartMs, yesterdayStartMs]);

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

  const yesterdayNetSales = useMemo(() => {
    const gross = yesterdayInvoices.filter((i) => i.type === 'sale').reduce((sum, i) => sum + i.netTotal, 0);
    const ret = yesterdayInvoices.filter((i) => i.type === 'return').reduce((sum, i) => sum + i.netTotal, 0);
    return gross - ret;
  }, [yesterdayInvoices]);

  const salesTrendPct = useMemo(
    () => computeTrendPercent(todayNetSales, yesterdayNetSales),
    [todayNetSales, yesterdayNetSales]
  );

  const todaySaleCount = useMemo(
    () => todayInvoices.filter((i) => i.type === 'sale').length,
    [todayInvoices]
  );
  const averageOrderValue = todaySaleCount > 0 ? todayGrossSales / todaySaleCount : 0;

  const todayCogs = useMemo(() => {
    return todayInvoices.reduce((sum, inv) => {
      const sign = inv.type === 'return' ? -1 : 1;
      const invCost = inv.items.reduce((s, it) => s + Number(it.cost || 0) * Number(it.qty || 0), 0);
      return sum + sign * invCost;
    }, 0);
  }, [todayInvoices]);

  const todayScopedExpenses = useMemo(
    () => scopedExpenses.filter((e) => new Date(e.createdAt).getTime() >= todayStartMs),
    [scopedExpenses, todayStartMs]
  );

  const todayExpenses = useMemo(
    () => todayScopedExpenses.reduce((sum, e) => sum + e.amount, 0),
    [todayScopedExpenses]
  );

  const estimatedProfitToday = todayNetSales - todayCogs - todayExpenses;

  // Real-time Warehouse metrics across scoped branches & active products only
  const warehouseMetrics = useMemo(() => {
    let stockCostValue = 0;
    let totalUnits = 0;
    let lowStockCount = 0;
    scopedBranches.forEach((b) => {
      products.forEach((p) => {
        if (!p.active || !p.branchIds.includes(b.id)) return;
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

  // Payment method breakdown helper per shift (only methods with a balance)
  const getShiftPaymentBreakdown = (shift: Shift) => {
    const pmMap = new Map<string, { id: string; name: string; net: number; count: number }>();
    for (const pm of paymentMethods.filter((m) => m.active)) {
      pmMap.set(pm.id, { id: pm.id, name: pm.name, net: 0, count: 0 });
    }
    const shiftInvoices = scopedInvoices.filter(
      (i) => i.shiftId === shift.id && i.branchId === shift.branchId && i.status === 'completed'
    );
    for (const inv of shiftInvoices) {
      for (const p of inv.payments) {
        if (!p || Math.abs(Number(p.amount || 0)) <= 0.0001) continue;
        const entry = pmMap.get(p.paymentMethodId) || {
          id: p.paymentMethodId,
          name: p.methodName,
          net: 0,
          count: 0,
        };
        entry.net += inv.type === 'return' ? -p.amount : p.amount;
        entry.count += 1;
        pmMap.set(p.paymentMethodId, entry);
      }
    }
    return Array.from(pmMap.values()).filter((pm) => Math.abs(pm.net) > 0.0001);
  };

  // Aggregated payment method breakdown at branch level (only methods with a balance)
  const getBranchPaymentBreakdown = (branchInvoices: typeof scopedInvoices) => {
    const pmMap = new Map<string, { id: string; name: string; net: number; count: number }>();
    for (const pm of paymentMethods.filter((m) => m.active)) {
      pmMap.set(pm.id, { id: pm.id, name: pm.name, net: 0, count: 0 });
    }
    for (const inv of branchInvoices) {
      for (const p of inv.payments) {
        const entry = pmMap.get(p.paymentMethodId) || {
          id: p.paymentMethodId,
          name: p.methodName,
          net: 0,
          count: 0,
        };
        entry.net += inv.type === 'return' ? -p.amount : p.amount;
        entry.count += 1;
        pmMap.set(p.paymentMethodId, entry);
      }
    }
    return Array.from(pmMap.values()).filter((pm) => Math.abs(pm.net) > 0.0001);
  };

  // Branch Sales Comparison Bar Chart Data (Daily / Weekly / Monthly / Yearly)
  const branchComparisonChart = useMemo(() => {
    const completed = scopedInvoices.filter((i) => i.status === 'completed');
    const now = new Date();
    const dec = currentTenant.settings.decimals;

    interface TimeBucket {
      label: string;
      startMs: number;
      endMs: number;
    }

    const buckets: TimeBucket[] = [];

    if (chartTimeframe === 'daily') {
      // Last 7 days
      for (let d = 6; d >= 0; d -= 1) {
        const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - d);
        const startMs = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, 0, 0, 0).getTime();
        const endMs = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59, 59, 999).getTime();
        const label = day.toLocaleDateString('en-US', { month: '2-digit', day: '2-digit' });
        buckets.push({ label, startMs, endMs });
      }
    } else if (chartTimeframe === 'weekly') {
      // Last 4 weeks (7-day rolling windows ending today)
      for (let w = 3; w >= 0; w -= 1) {
        const endDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() - w * 7);
        const startDay = new Date(endDay.getFullYear(), endDay.getMonth(), endDay.getDate() - 6);
        const startMs = new Date(startDay.getFullYear(), startDay.getMonth(), startDay.getDate(), 0, 0, 0, 0).getTime();
        const endMs = new Date(endDay.getFullYear(), endDay.getMonth(), endDay.getDate(), 23, 59, 59, 999).getTime();
        const sLbl = startDay.toLocaleDateString('en-US', { month: '2-digit', day: '2-digit' });
        const eLbl = endDay.toLocaleDateString('en-US', { month: '2-digit', day: '2-digit' });
        buckets.push({ label: `${sLbl} - ${eLbl}`, startMs, endMs });
      }
    } else if (chartTimeframe === 'monthly') {
      // Last 6 months
      for (let m = 5; m >= 0; m -= 1) {
        const monthStart = new Date(now.getFullYear(), now.getMonth() - m, 1, 0, 0, 0, 0);
        const monthEnd = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 0, 23, 59, 59, 999);
        const label = `${monthStart.getFullYear()}-${String(monthStart.getMonth() + 1).padStart(2, '0')}`;
        buckets.push({ label, startMs: monthStart.getTime(), endMs: monthEnd.getTime() });
      }
    } else {
      // Last 3 years
      for (let y = 2; y >= 0; y -= 1) {
        const year = now.getFullYear() - y;
        const startMs = new Date(year, 0, 1, 0, 0, 0, 0).getTime();
        const endMs = new Date(year, 11, 31, 23, 59, 59, 999).getTime();
        buckets.push({ label: String(year), startMs, endMs });
      }
    }

    const branchTotals = scopedBranches.map((branch, idx) => {
      const palette = BRANCH_BAR_PALETTE[idx % BRANCH_BAR_PALETTE.length];
      const data = buckets.map((bkt) => {
        const sum = completed
          .filter((inv) => {
            if (inv.branchId !== branch.id) return false;
            const ts = new Date(inv.createdAt).getTime();
            return ts >= bkt.startMs && ts <= bkt.endMs;
          })
          .reduce((acc, inv) => acc + (inv.type === 'return' ? -inv.netTotal : inv.netTotal), 0);
        return Number(sum.toFixed(dec));
      });
      const periodTotal = data.reduce((acc, v) => acc + v, 0);
      return {
        branch,
        palette,
        data,
        periodTotal: Number(periodTotal.toFixed(dec)),
      };
    });

    return {
      labels: buckets.map((b) => b.label),
      datasets: branchTotals.map((bt) => ({
        label: bt.branch.name,
        data: bt.data,
        backgroundColor: bt.palette.bg,
        borderColor: bt.palette.border,
        borderWidth: 1.5,
        borderRadius: 6,
        maxBarThickness: 38,
      })),
      branchTotals,
    };
  }, [chartTimeframe, currentTenant.settings.decimals, scopedBranches, scopedInvoices]);

  // Top Sold Products & Categories Chart Data (Timeframe + Metric + Branch filters)
  const topProductsAndCategories = useMemo(() => {
    const now = new Date();
    const dec = currentTenant.settings.decimals;
    let startMs = 0;
    if (topSalesTimeframe === 'daily') {
      startMs = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime();
    } else if (topSalesTimeframe === 'weekly') {
      const startDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6, 0, 0, 0, 0);
      startMs = startDay.getTime();
    } else if (topSalesTimeframe === 'monthly') {
      const startDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29, 0, 0, 0, 0);
      startMs = startDay.getTime();
    } else if (topSalesTimeframe === 'yearly') {
      startMs = new Date(now.getFullYear(), 0, 1, 0, 0, 0, 0).getTime();
    }

    const filtered = scopedInvoices.filter((inv) => {
      if (inv.status !== 'completed') return false;
      if (topSalesBranchId !== 'all' && inv.branchId !== topSalesBranchId) return false;
      if (topSalesTimeframe !== 'all') {
        const ts = new Date(inv.createdAt).getTime();
        if (ts < startMs) return false;
      }
      return true;
    });

    const productLookup = new Map(products.map((p) => [p.id, p]));
    const categoryLookup = new Map(categories.map((c) => [c.id, c]));

    const prodMap = new Map<string, { id: string; name: string; qty: number; revenue: number }>();
    const catMap = new Map<string, { id: string; name: string; qty: number; revenue: number }>();

    for (const inv of filtered) {
      const sign = inv.type === 'return' ? -1 : 1;
      const discountFactor = inv.subtotal > 0 ? Math.max(0, (inv.subtotal - inv.discount) / inv.subtotal) : 1;
      for (const item of inv.items) {
        const signedQty = sign * item.qty;
        const signedRev = sign * item.lineTotal * discountFactor;

        const matchedProd = productLookup.get(item.productId);
        const prodName = matchedProd?.name || item.productName;
        const existingProd = prodMap.get(item.productId) || {
          id: item.productId,
          name: prodName,
          qty: 0,
          revenue: 0,
        };
        existingProd.qty += signedQty;
        existingProd.revenue += signedRev;
        prodMap.set(item.productId, existingProd);

        const catId = matchedProd?.categoryId || 'uncategorized';
        const matchedCat = categoryLookup.get(catId);
        const catName = matchedCat?.name || 'غير مصنف';
        const existingCat = catMap.get(catId) || {
          id: catId,
          name: catName,
          qty: 0,
          revenue: 0,
        };
        existingCat.qty += signedQty;
        existingCat.revenue += signedRev;
        catMap.set(catId, existingCat);
      }
    }

    const sortByMetric = (a: { qty: number; revenue: number }, b: { qty: number; revenue: number }) =>
      topSalesMetric === 'revenue' ? b.revenue - a.revenue : b.qty - a.qty;

    const topProducts = Array.from(prodMap.values())
      .filter((p) => p.revenue > 0 || p.qty > 0)
      .map((p) => ({
        ...p,
        qty: Number(p.qty.toFixed(3)),
        revenue: Number(p.revenue.toFixed(dec)),
      }))
      .sort(sortByMetric)
      .slice(0, 8);

    const topCategories = Array.from(catMap.values())
      .filter((c) => c.revenue > 0 || c.qty > 0)
      .map((c) => ({
        ...c,
        qty: Number(c.qty.toFixed(3)),
        revenue: Number(c.revenue.toFixed(dec)),
      }))
      .sort(sortByMetric)
      .slice(0, 8);

    return {
      topProducts,
      topCategories,
      invoiceCount: filtered.length,
    };
  }, [categories, currentTenant.settings.decimals, products, scopedInvoices, topSalesBranchId, topSalesMetric, topSalesTimeframe]);

  const activeScopeSubscriptions = pushSubscriptions.filter(
    (s) => isSuperAdmin || s.branchId === currentBranch.id
  );

  const handleExportExecutiveSummary = () => {
    const dec = currentTenant.settings.decimals;
    exportCsv(
      `dashboard-summary-${dayKey}.csv`,
      ['المؤشر', 'القيمة'],
      [
        ['التاريخ', dayKey],
        ['صافي مبيعات اليوم', todayNetSales.toFixed(dec)],
        ['إجمالي مبيعات اليوم', todayGrossSales.toFixed(dec)],
        ['المرتجعات', todayReturns.toFixed(dec)],
        ['الخصومات', todayDiscounts.toFixed(dec)],
        ['تكلفة البضاعة المباعة (COGS)', todayCogs.toFixed(dec)],
        ['مصروفات اليوم', todayExpenses.toFixed(dec)],
        ['الربح التقديري اليوم', estimatedProfitToday.toFixed(dec)],
        ['متوسط قيمة الفاتورة', averageOrderValue.toFixed(dec)],
        ['عدد فواتير البيع', todaySaleCount],
        ['الورديات المفتوحة', openShifts.length],
        ['نقدية الصناديق المتوقعة', totalDrawerExpected.toFixed(dec)],
        ['طلبات المتجر بانتظار القبول', unacceptedNewStoreOrdersCount],
        ['قيمة المخزون النشط', warehouseMetrics.stockCostValue.toFixed(dec)],
        ['أصناف منخفضة المخزون', warehouseMetrics.lowStockCount],
      ]
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">لوحة التحكم التشغيلية</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            متابعة حية للمبيعات والأرباح التقديرية والورديات وأداء الفروع ({dayKey})
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => printDocument(`ملخص لوحة التحكم - ${dayKey}`)}
            aria-label="طباعة ملخص اليوم"
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>طباعة</span>
          </button>
          <button
            type="button"
            onClick={handleExportExecutiveSummary}
            aria-label="تصدير ملخص اليوم CSV"
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span>تصدير</span>
          </button>
          {unacceptedNewStoreOrdersCount > 0 && (
            <button
              type="button"
              onClick={() => navigateTo('store_admin', 'orders')}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold hover:bg-amber-400 transition-colors"
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              <span>طلبات جديدة ({unacceptedNewStoreOrdersCount})</span>
            </button>
          )}
          {can('pos.sell') && (
            <button
              type="button"
              onClick={() => setActiveTab('pos')}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 shadow-sm shadow-teal-600/20 transition-all"
            >
              <ShoppingCart className="w-3.5 h-3.5" />
              <span>فتح شاشة البيع</span>
            </button>
          )}
        </div>
      </div>

      <LiveOperationsCards />

      {/* Primary Executive KPI Cards (unified theme-aware tiles) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {/* Net Sales + Trend */}
        <button
          type="button"
          onClick={() => setActiveTab('invoices')}
          className="ui-stat-tile text-right p-4 flex flex-col justify-between gap-2 min-h-[118px]"
        >
          <div className="flex items-center justify-between gap-2 w-full">
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">صافي مبيعات اليوم</span>
            <span className="w-8 h-8 rounded-xl bg-teal-500/12 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0">
              <TrendingUp className="w-4 h-4" />
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2 w-full">
            <span className="text-2xl font-bold text-slate-900 dark:text-slate-50 tabular-nums tracking-tight">
              {formatMoney(todayNetSales)}
            </span>
            {salesTrendPct !== null && (
              <span
                className={`inline-flex items-center gap-0.5 text-[11px] font-bold tabular-nums px-2 py-0.5 rounded-lg border ${
                  salesTrendPct >= 0
                    ? 'bg-emerald-500/12 border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                    : 'bg-rose-500/12 border-rose-500/25 text-rose-700 dark:text-rose-300'
                }`}
              >
                {salesTrendPct >= 0 ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                {salesTrendPct >= 0 ? `+${salesTrendPct}%` : `${salesTrendPct}%`}
              </span>
            )}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200/70 dark:border-slate-800/80 w-full">
            <span>متوسط السلة: {formatMoney(averageOrderValue)}</span>
            <span>{todaySaleCount} فاتورة</span>
          </div>
        </button>

        {/* Estimated Profit Today */}
        <button
          type="button"
          onClick={() => setActiveTab('expenses')}
          className="ui-stat-tile text-right p-4 flex flex-col justify-between gap-2 min-h-[118px]"
        >
          <div className="flex items-center justify-between gap-2 w-full">
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">الربح التقديري لليوم</span>
            <span
              className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                estimatedProfitToday >= 0
                  ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400'
                  : 'bg-rose-500/12 text-rose-600 dark:text-rose-400'
              }`}
            >
              <DollarSign className="w-4 h-4" />
            </span>
          </div>
          <div
            className={`text-2xl font-bold tabular-nums tracking-tight ${
              estimatedProfitToday >= 0
                ? 'text-slate-900 dark:text-slate-50'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {formatMoney(estimatedProfitToday)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums pt-1.5 border-t border-slate-200/70 dark:border-slate-800/80 w-full flex items-center justify-between gap-2">
            <span>مصروف: {formatMoney(todayExpenses)}</span>
            <span>خصم: {formatMoney(todayDiscounts)}</span>
          </div>
        </button>

        {/* Open Shifts & Drawer Cash */}
        <button
          type="button"
          onClick={toggleOpenShiftsExpanded}
          className="ui-stat-tile text-right p-4 flex flex-col justify-between gap-2 min-h-[118px]"
        >
          <div className="flex items-center justify-between gap-2 w-full">
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">الورديات ونقدية الصناديق</span>
            <span className="w-8 h-8 rounded-xl bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0">
              <Clock className="w-4 h-4" />
            </span>
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-slate-50 tabular-nums tracking-tight">
            {formatMoney(totalDrawerExpected)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums pt-1.5 border-t border-slate-200/70 dark:border-slate-800/80 w-full flex items-center justify-between gap-2">
            <span>{openShifts.length} وردية نشطة</span>
            <span>{isSuperAdmin ? 'كل الفروع' : isBranchManager ? 'فرعك' : 'وردياتك'}</span>
          </div>
        </button>

        {/* Warehouse & Online Orders Alert */}
        <button
          type="button"
          onClick={() =>
            unacceptedNewStoreOrdersCount > 0
              ? navigateTo('store_admin', 'orders')
              : setActiveTab('warehouse_report')
          }
          className="ui-stat-tile text-right p-4 flex flex-col justify-between gap-2 min-h-[118px]"
        >
          <div className="flex items-center justify-between gap-2 w-full">
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              {unacceptedNewStoreOrdersCount > 0 ? 'طلبات المتجر الجديدة' : 'قيمة المخزون النشط'}
            </span>
            <span
              className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                unacceptedNewStoreOrdersCount > 0 || warehouseMetrics.lowStockCount > 0
                  ? 'bg-amber-500/14 text-amber-700 dark:text-amber-400'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {unacceptedNewStoreOrdersCount > 0 ? (
                <ShoppingBag className="w-4 h-4" />
              ) : (
                <Warehouse className="w-4 h-4" />
              )}
            </span>
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-slate-50 tabular-nums tracking-tight">
            {unacceptedNewStoreOrdersCount > 0
              ? `${unacceptedNewStoreOrdersCount} طلب`
              : formatMoney(warehouseMetrics.stockCostValue)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums pt-1.5 border-t border-slate-200/70 dark:border-slate-800/80 w-full flex items-center justify-between gap-2">
            <span>{warehouseMetrics.totalUnits} وحدة نشطة</span>
            <span className={warehouseMetrics.lowStockCount > 0 ? 'text-rose-600 dark:text-rose-400 font-bold' : ''}>
              نواقص: {warehouseMetrics.lowStockCount}
            </span>
          </div>
        </button>
      </div>

      {/* Unified Secondary Metrics Strip (clean architectural cards, zero rainbow noise) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <div className="ui-stat-tile p-3">
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400">
            <span className="truncate">إجمالي المبيعات</span>
            <TrendingUp className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          </div>
          <div className="mt-1.5 text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums truncate">
            {formatMoney(todayGrossSales)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
            مرتجع <span className={todayReturns > 0 ? 'text-rose-600 dark:text-rose-400 font-semibold' : ''}>-{formatMoney(todayReturns)}</span>
          </div>
        </div>

        <div className="ui-stat-tile p-3">
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400">
            <span className="truncate">الورديات النشطة</span>
            <Clock className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
          </div>
          <div className="mt-1.5 text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {openShifts.length} وردية
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {isSuperAdmin ? 'كل الفروع' : isBranchManager ? 'فرعك' : 'وردياتك فقط'}
          </div>
        </div>

        <div className="ui-stat-tile p-3">
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400">
            <span className="truncate">مصروفات اليوم</span>
            <Wallet className="w-3.5 h-3.5 text-rose-500 shrink-0" />
          </div>
          <div className="mt-1.5 text-sm font-bold text-rose-700 dark:text-rose-400 tabular-nums truncate">
            {formatMoney(todayExpenses)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
            {todayInvoices.length} فاتورة · {todayGrossSales > 0 ? ((todayExpenses / todayGrossSales) * 100).toFixed(1) : 0}%
          </div>
        </div>

        <div className="ui-stat-tile p-3">
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400">
            <span className="truncate">نقدية الصناديق</span>
            <DollarSign className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
          </div>
          <div className="mt-1.5 text-sm font-bold text-teal-700 dark:text-teal-300 tabular-nums truncate">
            {formatMoney(totalDrawerExpected)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
            البيع: {formatMoney(todayGrossSales)}
          </div>
        </div>

        <div className="ui-stat-tile p-3">
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400">
            <span className="truncate">قيمة المخزون</span>
            <Warehouse className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          </div>
          <div className="mt-1.5 text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums truncate">
            {formatMoney(warehouseMetrics.stockCostValue)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums flex items-center justify-between gap-1">
            <span>{warehouseMetrics.totalUnits} وحدة</span>
            <span className={warehouseMetrics.lowStockCount > 0 ? 'text-amber-700 dark:text-amber-400 font-semibold' : ''}>
              نواقص: {warehouseMetrics.lowStockCount}
            </span>
          </div>
        </div>

        <div className="ui-stat-tile p-3">
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400">
            <span className="truncate">{isOnline ? 'حالة الاتصال: متصل' : 'وضع أوفلاين'}</span>
            {isOnline ? (
              <Wifi className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            ) : (
              <WifiOff className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            )}
          </div>
          <div className="mt-1.5 text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums flex items-center justify-between">
            <span>معلّق: {syncQueueItems.length}</span>
            {syncQueueItems.length > 0 && (
              <button
                onClick={syncNow}
                disabled={isSyncing}
                className="text-[11px] font-semibold text-teal-700 dark:text-teal-300 hover:underline flex items-center gap-0.5"
              >
                <RefreshCw className={`w-3 h-3 ${isSyncing ? 'animate-spin' : ''}`} />
                <span>مزامنة</span>
              </button>
            )}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between truncate tabular-nums">
            <span>تنبيهات: {unreadNotifs}</span>
            <button
              type="button"
              onClick={() => setShowConflictsModal(true)}
              className={`font-semibold hover:underline ${
                conflicts.some((c) => !c.resolved)
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              تعارض: {conflicts.filter((c) => !c.resolved).length}
            </button>
          </div>
        </div>
      </div>

      {/* Unified Operational Summary Bar (replaces 5 rainbow strips with 1 calm panel) */}
      <div className="ui-stat-tile grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 divide-y sm:divide-y-0 lg:divide-x lg:divide-x-reverse divide-slate-200/70 dark:divide-slate-800/80 overflow-hidden">
        <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">أول المدة</span>
          <strong className="text-xs font-bold text-slate-900 dark:text-slate-100 tabular-nums shrink-0">
            {formatMoney(warehouseMetrics.openingValue)}
          </strong>
        </div>

        <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">تسويات الجرد</span>
          <strong
            className={`text-xs font-bold tabular-nums shrink-0 ${
              warehouseMetrics.adjustmentNet < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {formatMoney(warehouseMetrics.adjustmentNet)}
          </strong>
        </div>

        <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">خسائر التوالف</span>
          <div className="flex items-center gap-1.5 shrink-0">
            <strong className="text-xs font-bold text-rose-600 dark:text-rose-400 tabular-nums">
              {formatMoney(warehouseMetrics.wasteLoss)}
            </strong>
            {can('warehouse.view') && (
              <button
                type="button"
                onClick={() => setActiveTab('warehouse_report')}
                className="text-[11px] text-teal-700 dark:text-teal-400 font-semibold hover:underline"
              >
                تقرير
              </button>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setActiveTab('notifications')}
          className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-right hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
        >
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5 truncate">
            <Bell className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400 shrink-0" />
            <span>الإشعارات</span>
          </span>
          <strong className="text-xs font-bold text-teal-700 dark:text-teal-300 tabular-nums shrink-0">
            {unreadNotifs} نشط
          </strong>
        </button>

        <div className="col-span-2 sm:col-span-1 px-3.5 py-2.5 flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5 truncate">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>Push ({activeScopeSubscriptions.length})</span>
          </span>
          {pushPermission !== 'granted' ? (
            <button
              onClick={requestPushPermission}
              className="text-[11px] font-semibold text-teal-700 dark:text-teal-400 hover:underline shrink-0"
            >
              تفعيل
            </button>
          ) : (
            <strong className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 shrink-0">مفعّل</strong>
          )}
        </div>
      </div>

      {/* Live Open Shift Cards (Collapsible to reduce dashboard clutter) */}
      <section className="ui-surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <button
          type="button"
          onClick={toggleOpenShiftsExpanded}
          aria-expanded={openShiftsExpanded}
          className="w-full px-4 py-3 flex flex-wrap items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors text-right"
        >
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
            <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">الورديات المفتوحة الآن</h2>
            <span className="px-2 py-0.5 rounded-full bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 text-[11px] font-bold tabular-nums">
              {openShifts.length} وردية نشطة
            </span>
          </div>
          <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
            <span className="tabular-nums hidden sm:inline">
              إجمالي الصناديق: <strong className="text-slate-800 dark:text-slate-200">{formatMoney(totalDrawerExpected)}</strong>
            </span>
            <span className="inline-flex items-center gap-1 font-semibold text-teal-700 dark:text-teal-400">
              <span>{openShiftsExpanded ? 'طي' : 'عرض'}</span>
              {openShiftsExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </span>
          </div>
        </button>

        {openShiftsExpanded && (
          <div className="p-4 pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
        {openShifts.length === 0 ? (
          <div className="bg-gradient-to-br from-slate-50/80 to-white dark:from-slate-900 dark:to-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-5 text-center shadow-sm">
            <p className="text-xs text-slate-600 dark:text-slate-400">لا توجد ورديات مفتوحة حالياً ضمن نطاق صلاحيتك.</p>
            {!isSuperAdmin && can('shift.open') && (
              <button
                onClick={() => setActiveTab('pos')}
                className="mt-2.5 px-3.5 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800"
              >
                فتح وردية من شاشة البيع
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {openShifts.map((shift) => {
              const branch = branches.find((b) => b.id === shift.branchId);
              const pmBreakdown = getShiftPaymentBreakdown(shift);
              return (
                <div
                  key={shift.id}
                  onClick={() => setSelectedShiftForModal(shift)}
                  className="ui-entity-card p-3.5 flex flex-col justify-between gap-2.5 cursor-pointer group"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 group-hover:text-teal-700 dark:group-hover:text-teal-400 transition-colors truncate">
                          {branch?.name || shift.branchId}
                        </h3>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-1.5 truncate">
                          <span className="font-medium text-slate-700 dark:text-slate-300">{shift.userName}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{formatTimeEn(shift.openedAt)}</span>
                        </div>
                      </div>
                      <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1 shrink-0 bg-emerald-100/70 dark:bg-emerald-950/50 px-2 py-0.5 rounded-md">
                        <Clock className="w-3 h-3" />
                        مفتوحة
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2 mt-2.5 pt-2.5 border-t border-slate-200/60 dark:border-slate-800/80">
                      <div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">الصندوق المتوقع</div>
                        <div className="text-xs font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                          {formatMoney(shift.expectedCash)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">مبيعات الوردية</div>
                        <div className="text-xs font-bold text-teal-700 dark:text-teal-400 tabular-nums mt-0.5">
                          {formatMoney(shift.totalSales)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">الفواتير / المصروف</div>
                        <div className="text-xs font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                          {shift.invoiceCount} <span className="text-rose-600 text-[11px]">({formatMoney(shift.totalExpenses)})</span>
                        </div>
                      </div>
                    </div>

                    {/* Open Shift Payment Methods Breakdown (non-zero balances only) */}
                    <div className="mt-2.5 pt-2 border-t border-slate-200/60 dark:border-slate-800/80">
                      <div className="flex items-center gap-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
                        <CreditCard className="w-3 h-3 text-teal-600" />
                        <span>تفاصيل طرق الدفع للوردية</span>
                      </div>
                      {pmBreakdown.length === 0 ? (
                        <div className="text-[11px] text-slate-400 py-1">
                          لا توجد أرصدة لطرق الدفع بعد.
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                          {pmBreakdown.map((pm) => (
                            <div
                              key={pm.id}
                              className="px-2 py-1 rounded-md bg-white/80 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 text-[11px]"
                            >
                              <div className="text-slate-500 dark:text-slate-400 truncate flex items-center justify-between gap-1">
                                <span className="truncate">{pm.name}</span>
                                <span className="tabular-nums text-[11px] text-slate-400">({pm.count})</span>
                              </div>
                              <div className="font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5 truncate">
                                {formatMoney(pm.net)}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-2 border-t border-slate-200/60 dark:border-slate-800/80">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedShiftForModal(shift);
                      }}
                      className="flex-1 py-1.5 px-2.5 rounded-lg bg-teal-600/10 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300 text-[11px] font-semibold hover:bg-teal-600/20 flex items-center justify-center gap-1 transition-colors"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>عرض تفاصيل الوردية</span>
                    </button>
                    {!isSuperAdmin && can('pos.sell') && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveTab('pos');
                        }}
                        className="py-1.5 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-950/50 text-[11px] font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 flex items-center gap-1 transition-colors"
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
          </div>
        )}
      </section>

      {/* Branch Detail Cards (Collapsible to reduce dashboard clutter) */}
      <section className="ui-surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <button
          type="button"
          onClick={toggleBranchesExpanded}
          aria-expanded={branchesExpanded}
          className="w-full px-4 py-3 flex flex-wrap items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors text-right"
        >
          <div className="flex items-center gap-2">
            <Store className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
            <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">تفاصيل الفروع اليوم</h2>
            <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[11px] font-bold tabular-nums">
              {scopedBranches.length} فرع
            </span>
            {!isSuperAdmin && (
              <span className="text-[11px] text-amber-700 dark:text-amber-400 font-semibold inline-flex items-center gap-1">
                <Lock className="w-3 h-3" />
                <span>فرعك فقط</span>
              </span>
            )}
          </div>
          <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
            <span className="tabular-nums hidden sm:inline">
              صافي اليوم: <strong className="text-slate-800 dark:text-slate-200">{formatMoney(todayNetSales)}</strong>
            </span>
            <span className="inline-flex items-center gap-1 font-semibold text-teal-700 dark:text-teal-400">
              <span>{branchesExpanded ? 'طي' : 'عرض'}</span>
              {branchesExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </span>
          </div>
        </button>

        {branchesExpanded && (
        <div className="p-4 pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {scopedBranches.map((branch) => {
            const branchInvoices = todayInvoices.filter((i) => i.branchId === branch.id);
            const branchSales = branchInvoices.reduce(
              (acc, i) => acc + (i.type === 'return' ? -i.netTotal : i.netTotal),
              0
            );
            const branchExpenses = todayScopedExpenses
              .filter((e) => e.branchId === branch.id)
              .reduce((acc, e) => acc + e.amount, 0);
            const branchOpenShifts = scopedShifts.filter((s) => s.branchId === branch.id && s.status === 'open');
            const expectedNetCash = branchOpenShifts.reduce((acc, s) => acc + s.expectedCash, 0);
            const branchWarehouseValue = products.reduce(
              (acc, p) =>
                p.active && p.branchIds.includes(branch.id)
                  ? acc + p.variants.reduce((vs, v) => vs + (v.stockByBranch[branch.id] ?? 0) * v.cost, 0)
                  : acc,
              0
            );
            const hasOpen = branchOpenShifts.length > 0;
            const branchPmBreakdown = getBranchPaymentBreakdown(branchInvoices);

            return (
              <div
                key={branch.id}
                data-inactive={!hasOpen ? 'true' : 'false'}
                onClick={() => setSelectedBranchForModal(branch)}
                className="ui-entity-card p-5 cursor-pointer group"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 rounded-lg bg-white/80 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300 border border-teal-200/60 dark:border-teal-800/50 shadow-sm">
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
                    className={`text-xs font-semibold flex items-center gap-1 px-2 py-0.5 rounded-md ${
                      hasOpen
                        ? 'text-emerald-700 bg-emerald-100/70 dark:bg-emerald-950/50 dark:text-emerald-400'
                        : 'text-slate-500 bg-slate-100/80 dark:bg-slate-800 dark:text-slate-400'
                    }`}
                  >
                    <span className={`w-2 h-2 rounded-full ${hasOpen ? 'bg-emerald-600' : 'bg-slate-400'}`} />
                    {hasOpen ? 'نشط' : 'مغلق'}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 mt-4 pt-4 border-t border-slate-200/60 dark:border-slate-800/80 text-xs">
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

                {/* Aggregated Branch Payment Methods Breakdown (non-zero balances only) */}
                <div className="mt-3 pt-3 border-t border-slate-200/60 dark:border-slate-800/80">
                  <div className="flex items-center gap-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-2">
                    <CreditCard className="w-3.5 h-3.5 text-teal-600" />
                    <span>مجمع طرق الدفع بالفرع</span>
                  </div>
                  {branchPmBreakdown.length === 0 ? (
                    <div className="text-[11px] text-slate-400 py-0.5">
                      لا توجد أرصدة طرق دفع مسجلة.
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                      {branchPmBreakdown.map((pm) => (
                        <div
                          key={pm.id}
                          className="px-2 py-1.5 rounded-lg bg-white/80 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 text-[11px]"
                        >
                          <div className="text-slate-500 dark:text-slate-400 truncate flex items-center justify-between gap-1">
                            <span className="truncate">{pm.name}</span>
                            <span className="tabular-nums text-[11px] text-slate-400">({pm.count})</span>
                          </div>
                          <div className="font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5 truncate">
                            {formatMoney(pm.net)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="mt-4 pt-3 border-t border-slate-200/60 dark:border-slate-800/80 flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                    المخزن: <strong className="text-slate-800 dark:text-slate-200">{formatMoney(branchWarehouseValue)}</strong> · ورديات: <strong className="text-teal-700 dark:text-teal-400 font-bold">{branchOpenShifts.length}</strong>
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="text-teal-700 dark:text-teal-400 font-semibold flex items-center gap-1 group-hover:underline">
                      <Eye className="w-3.5 h-3.5" />
                      <span>عرض التفاصيل</span>
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
          </div>
        )}
      </section>

      {/* Branch Sales Comparison Bar Chart (Daily / Weekly / Monthly / Yearly) */}
      <section className="ui-surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300">
              <BarChart3 className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                مقارنة مبيعات الفروع ({chartTimeframe === 'daily' ? 'يومي' : chartTimeframe === 'weekly' ? 'أسبوعي' : chartTimeframe === 'monthly' ? 'شهري' : 'سنوي'})
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                مقارنة صافي المبيعات بين الفروع بنمط الأعمدة خلال الفترات الزمنية
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg text-xs">
            {(
              [
                { id: 'daily', label: 'يومي' },
                { id: 'weekly', label: 'أسبوعي' },
                { id: 'monthly', label: 'شهري' },
                { id: 'yearly', label: 'سنوي' },
              ] as const
            ).map((tf) => (
              <button
                key={tf.id}
                type="button"
                onClick={() => setChartTimeframe(tf.id)}
                className={`px-3 py-1.5 rounded-md font-semibold transition-all ${
                  chartTimeframe === tf.id
                    ? 'bg-teal-700 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {tf.label}
              </button>
            ))}
          </div>
        </div>

        {/* Branch Totals Strip for Selected Timeframe */}
        <div className="flex flex-wrap items-center gap-2 mb-4">
          {branchComparisonChart.branchTotals.map(({ branch, palette, periodTotal }) => (
            <div
              key={branch.id}
              className={`px-2.5 py-1 rounded-lg border text-[11px] flex items-center gap-2 ${palette.chip}`}
            >
              <span className="font-semibold">{branch.name}:</span>
              <strong className="tabular-nums">{formatMoney(periodTotal)}</strong>
            </div>
          ))}
        </div>

        <div className="h-72 w-full">
          <Bar
            data={{
              labels: branchComparisonChart.labels,
              datasets: branchComparisonChart.datasets,
            }}
            options={{
              responsive: true,
              maintainAspectRatio: false,
              plugins: {
                legend: {
                  position: 'top',
                  labels: {
                    font: { family: activeChartFont, size: 12 },
                    boxWidth: 14,
                  },
                },
                tooltip: {
                  callbacks: {
                    label: (ctx) => `${ctx.dataset.label}: ${formatMoney(Number(ctx.parsed.y ?? 0))}`,
                  },
                },
              },
              scales: {
                x: {
                  grid: { display: false },
                  ticks: {
                    font: { family: 'IBM Plex Mono, Cairo, sans-serif', size: 11 },
                  },
                },
                y: {
                  beginAtZero: true,
                  ticks: {
                    font: { family: 'IBM Plex Mono, sans-serif', size: 11 },
                    callback: (value) => Number(value).toLocaleString('en-US'),
                  },
                },
              },
            }}
          />
        </div>
      </section>

      {/* Top Sold Products & Categories Comparison Charts with Time Filters */}
      <section className="ui-surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300">
              <TrendingUp className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                مقارنة أفضل المنتجات والفئات المباعة
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                تحليل أعلى المنتجات والفئات مبيعاً حسب الفترة الزمنية ({topProductsAndCategories.invoiceCount} فاتورة مكتملة)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isSuperAdmin && scopedBranches.length > 1 && (
              <select
                value={topSalesBranchId}
                onChange={(e) => setTopSalesBranchId(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-teal-600/50"
              >
                <option value="all">كل الفروع</option>
                {scopedBranches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            )}

            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg text-xs">
              {(
                [
                  { id: 'revenue', label: 'بالقيمة' },
                  { id: 'qty', label: 'بالكمية' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setTopSalesMetric(m.id)}
                  className={`px-2.5 py-1 rounded-md font-semibold transition-all ${
                    topSalesMetric === m.id
                      ? 'bg-teal-700 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg text-xs">
              {(
                [
                  { id: 'daily', label: 'اليوم' },
                  { id: 'weekly', label: 'أسبوعي' },
                  { id: 'monthly', label: 'شهري' },
                  { id: 'yearly', label: 'سنوي' },
                  { id: 'all', label: 'الكل' },
                ] as const
              ).map((tf) => (
                <button
                  key={tf.id}
                  type="button"
                  onClick={() => setTopSalesTimeframe(tf.id)}
                  className={`px-2.5 py-1 rounded-md font-semibold transition-all ${
                    topSalesTimeframe === tf.id
                      ? 'bg-teal-700 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tf.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {/* Top Products Chart */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-slate-950/40 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-slate-100">
                <Package className="w-4 h-4 text-teal-600" />
                <span>أفضل المنتجات المباعة (Top {topProductsAndCategories.topProducts.length})</span>
              </div>
              <span className="text-[11px] text-slate-400">
                {topSalesMetric === 'revenue' ? 'صافي القيمة' : 'الكمية المباعة'}
              </span>
            </div>

            {topProductsAndCategories.topProducts.length === 0 ? (
              <div className="h-60 flex items-center justify-center text-xs text-slate-400">
                لا توجد مبيعات منتجات مسجلة خلال هذه الفترة الزمنية.
              </div>
            ) : (
              <>
                <div className="h-60 w-full">
                  <Bar
                    data={{
                      labels: topProductsAndCategories.topProducts.map((p) => p.name),
                      datasets: [
                        {
                          label: topSalesMetric === 'revenue' ? 'قيمة المبيعات' : 'الكمية المباعة',
                          data: topProductsAndCategories.topProducts.map((p) =>
                            topSalesMetric === 'revenue' ? p.revenue : p.qty
                          ),
                          backgroundColor: topProductsAndCategories.topProducts.map(
                            (_, idx) => BRANCH_BAR_PALETTE[idx % BRANCH_BAR_PALETTE.length].bg
                          ),
                          borderColor: topProductsAndCategories.topProducts.map(
                            (_, idx) => BRANCH_BAR_PALETTE[idx % BRANCH_BAR_PALETTE.length].border
                          ),
                          borderWidth: 1.5,
                          borderRadius: 6,
                          maxBarThickness: 28,
                        },
                      ],
                    }}
                    options={{
                      indexAxis: 'y',
                      responsive: true,
                      maintainAspectRatio: false,
                      plugins: {
                        legend: { display: false },
                        tooltip: {
                          callbacks: {
                            label: (ctx) => {
                              const item = topProductsAndCategories.topProducts[ctx.dataIndex];
                              if (!item) return '';
                              return `القيمة: ${formatMoney(item.revenue)} | الكمية: ${item.qty.toLocaleString('en-US')}`;
                            },
                          },
                        },
                      },
                      scales: {
                        x: {
                          beginAtZero: true,
                          ticks: {
                            font: { family: 'IBM Plex Mono, sans-serif', size: 11 },
                            callback: (value) => Number(value).toLocaleString('en-US'),
                          },
                        },
                        y: {
                          grid: { display: false },
                          ticks: {
                            font: { family: activeChartFont, size: 11 },
                          },
                        },
                      },
                    }}
                  />
                </div>
                <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                  {topProductsAndCategories.topProducts.slice(0, 4).map((p, idx) => (
                    <div
                      key={p.id}
                      className={`px-2 py-1 rounded-md border text-[11px] flex items-center gap-1.5 ${
                        BRANCH_BAR_PALETTE[idx % BRANCH_BAR_PALETTE.length].chip
                      }`}
                    >
                      <span className="font-bold">#{idx + 1}</span>
                      <span className="truncate max-w-[110px] font-semibold">{p.name}</span>
                      <span className="tabular-nums font-bold">
                        {topSalesMetric === 'revenue'
                          ? formatMoney(p.revenue)
                          : `${p.qty.toLocaleString('en-US')}`}
                      </span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>

          {/* Top Categories Chart */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-slate-950/40 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-slate-100">
                <Layers className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                <span>أفضل الفئات المباعة (Top {topProductsAndCategories.topCategories.length})</span>
              </div>
              <span className="text-[11px] text-slate-400">
                {topSalesMetric === 'revenue' ? 'صافي القيمة' : 'الكمية المباعة'}
              </span>
            </div>

            {topProductsAndCategories.topCategories.length === 0 ? (
              <div className="h-60 flex items-center justify-center text-xs text-slate-400">
                لا توجد مبيعات فئات مسجلة خلال هذه الفترة الزمنية.
              </div>
            ) : (
              <>
                <div className="h-60 w-full">
                  <Bar
                    data={{
                      labels: topProductsAndCategories.topCategories.map((c) => c.name),
                      datasets: [
                        {
                          label: topSalesMetric === 'revenue' ? 'قيمة المبيعات' : 'الكمية المباعة',
                          data: topProductsAndCategories.topCategories.map((c) =>
                            topSalesMetric === 'revenue' ? c.revenue : c.qty
                          ),
                          backgroundColor: topProductsAndCategories.topCategories.map(
                            (_, idx) => BRANCH_BAR_PALETTE[(idx + 1) % BRANCH_BAR_PALETTE.length].bg
                          ),
                          borderColor: topProductsAndCategories.topCategories.map(
                            (_, idx) => BRANCH_BAR_PALETTE[(idx + 1) % BRANCH_BAR_PALETTE.length].border
                          ),
                          borderWidth: 1.5,
                          borderRadius: 6,
                          maxBarThickness: 28,
                        },
                      ],
                    }}
                    options={{
                      indexAxis: 'y',
                      responsive: true,
                      maintainAspectRatio: false,
                      plugins: {
                        legend: { display: false },
                        tooltip: {
                          callbacks: {
                            label: (ctx) => {
                              const item = topProductsAndCategories.topCategories[ctx.dataIndex];
                              if (!item) return '';
                              return `القيمة: ${formatMoney(item.revenue)} | الكمية: ${item.qty.toLocaleString('en-US')}`;
                            },
                          },
                        },
                      },
                      scales: {
                        x: {
                          beginAtZero: true,
                          ticks: {
                            font: { family: 'IBM Plex Mono, sans-serif', size: 11 },
                            callback: (value) => Number(value).toLocaleString('en-US'),
                          },
                        },
                        y: {
                          grid: { display: false },
                          ticks: {
                            font: { family: activeChartFont, size: 11 },
                          },
                        },
                      },
                    }}
                  />
                </div>
                <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                  {topProductsAndCategories.topCategories.slice(0, 4).map((c, idx) => (
                    <div
                      key={c.id}
                      className={`px-2 py-1 rounded-md border text-[11px] flex items-center gap-1.5 ${
                        BRANCH_BAR_PALETTE[(idx + 1) % BRANCH_BAR_PALETTE.length].chip
                      }`}
                    >
                      <span className="font-bold">#{idx + 1}</span>
                      <span className="truncate max-w-[110px] font-semibold">{c.name}</span>
                      <span className="tabular-nums font-bold">
                        {topSalesMetric === 'revenue'
                          ? formatMoney(c.revenue)
                          : `${c.qty.toLocaleString('en-US')}`}
                      </span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </section>

      {/* Shift Detail Modal */}
      {selectedShiftForModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="تفاصيل الوردية"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 sm:p-4 no-print backdrop-blur-sm"
          onClick={() => setSelectedShiftForModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="ui-glass-modal bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-2xl max-h-[92dvh] flex flex-col shadow-2xl overflow-hidden"
          >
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
                type="button"
                aria-label="إغلاق تفاصيل الوردية"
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

              {/* Payment Breakdown in Modal (non-zero balances only) */}
              <div>
                <h4 className="font-bold text-slate-900 dark:text-slate-100 mb-2">تفصيل طرق الدفع</h4>
                {getShiftPaymentBreakdown(selectedShiftForModal).length === 0 ? (
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 text-slate-400 text-center">
                    لا توجد أرصدة لطرق الدفع في هذه الوردية بعد.
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {getShiftPaymentBreakdown(selectedShiftForModal).map((pm) => (
                      <div
                        key={pm.id}
                        className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 flex items-center justify-between"
                      >
                        <div>
                          <div className="font-semibold text-slate-800 dark:text-slate-200">{pm.name}</div>
                          <div className="text-[11px] text-slate-400 tabular-nums">{pm.count} عملية</div>
                        </div>
                        <strong className="text-sm font-bold text-teal-700 dark:text-teal-400 tabular-nums">
                          {formatMoney(pm.net)}
                        </strong>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Invoices in this Shift */}
              <div>
                <h4 className="font-bold text-slate-900 dark:text-slate-100 mb-2 flex items-center justify-between">
                  <span>
                    فواتير الوردية (
                    {scopedInvoices.filter((i) => i.shiftId === selectedShiftForModal.id && i.branchId === selectedShiftForModal.branchId).length}
                    )
                  </span>
                  <span className="text-[11px] text-slate-400 font-normal">الفواتير المكتملة والمرتجع</span>
                </h4>
                {scopedInvoices.filter((i) => i.shiftId === selectedShiftForModal.id && i.branchId === selectedShiftForModal.branchId).length === 0 ? (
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
                          .filter((i) => i.shiftId === selectedShiftForModal.id && i.branchId === selectedShiftForModal.branchId)
                          .map((inv) => (
                            <tr key={inv.id}>
                              <td className="py-2 px-3 font-semibold font-mono-tabular">
                                <div>{inv.invoiceNumber}</div>
                                {inv.offlineInvoiceNumber && inv.offlineInvoiceNumber !== inv.invoiceNumber && (
                                  <div className="text-[11px] text-amber-600">أوفلاين: {inv.offlineInvoiceNumber}</div>
                                )}
                              </td>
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
                        <span className="text-[11px] text-slate-400 tabular-nums">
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
              {!isSuperAdmin && can('pos.sell') && (
                <button
                  onClick={() => {
                    setSelectedShiftForModal(null);
                    setActiveTab('pos');
                  }}
                  className="px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 flex items-center gap-1.5"
                >
                  <ShoppingCart className="w-4 h-4" />
                  <span>متابعة البيع في ورديتي</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Branch Detail Modal */}
      {selectedBranchForModal && (() => {
        const branchInvoices = todayInvoices.filter((i) => i.branchId === selectedBranchForModal.id);
        const branchSales = branchInvoices.reduce(
          (acc, i) => acc + (i.type === 'return' ? -i.netTotal : i.netTotal),
          0
        );
        const branchExpenses = todayScopedExpenses
          .filter((e) => e.branchId === selectedBranchForModal.id)
          .reduce((acc, e) => acc + e.amount, 0);
        const branchOpenShifts = scopedShifts.filter((s) => s.branchId === selectedBranchForModal.id && s.status === 'open');
        const expectedNetCash = branchOpenShifts.reduce((acc, s) => acc + s.expectedCash, 0);

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="تفاصيل مبيعات الفرع"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 sm:p-4 no-print backdrop-blur-sm"
            onClick={() => setSelectedBranchForModal(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="ui-glass-modal bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-3xl max-h-[92dvh] flex flex-col shadow-2xl overflow-hidden"
            >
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
                  type="button"
                  aria-label="إغلاق تفاصيل الفرع"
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
                            <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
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
                              <td className="py-2 px-3 font-semibold font-mono-tabular">
                                <div>{inv.invoiceNumber}</div>
                                {inv.offlineInvoiceNumber && inv.offlineInvoiceNumber !== inv.invoiceNumber && (
                                  <div className="text-[11px] text-amber-600">أوفلاين: {inv.offlineInvoiceNumber}</div>
                                )}
                              </td>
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
              <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end bg-slate-50 dark:bg-slate-950/40">
                <button
                  onClick={() => setSelectedBranchForModal(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                >
                  إغلاق
                </button>
              </div>
            </div>
          </div>
        );
      })()}
      {/* Modal: Sync Conflicts Review & Resolution */}
      {showConflictsModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowConflictsModal(false)}
        >
          <div
            className="w-full max-w-2xl bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden max-h-[85vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-950/50">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 flex items-center justify-center">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    سجل تعارضات المزامنة والأوفلاين
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    المفتوحة: {conflicts.filter((c) => !c.resolved).length} · الإجمالي: {conflicts.length}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowConflictsModal(false)}
                className="p-1.5 rounded-lg hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-3 text-xs">
              {conflicts.length === 0 ? (
                <div className="py-10 text-center text-slate-500 dark:text-slate-400">
                  <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto mb-2" />
                  <p className="font-semibold text-slate-700 dark:text-slate-200">لا توجد تعارضات مزامنة مسجلة</p>
                  <p className="text-[11px] mt-1">جميع البيانات المحلية متطابقة مع قاعدة بيانات الخادم.</p>
                </div>
              ) : (
                [...conflicts]
                  .sort((a, b) => Number(a.resolved) - Number(b.resolved) || b.createdAt.localeCompare(a.createdAt))
                  .map((c) => (
                    <div
                      key={c.id}
                      className={`p-3.5 rounded-xl border ${
                        c.resolved
                          ? 'bg-slate-50/70 dark:bg-slate-950/40 border-slate-200 dark:border-slate-800 opacity-80'
                          : 'bg-rose-50/50 dark:bg-rose-950/20 border-rose-200 dark:border-rose-800/60'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                                c.resolved
                                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                                  : 'bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-300'
                              }`}
                            >
                              {c.resolved ? 'تمت المعالجة' : 'يحتاج مراجعة'}
                            </span>
                            <span className="px-2 py-0.5 rounded-md bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[11px] font-semibold">
                              {c.entityType === 'invoice'
                                ? 'فاتورة'
                                : c.entityType === 'shift'
                                ? 'وردية'
                                : c.entityType === 'stock'
                                ? 'مخزون / سيريال'
                                : 'تزامن تعديلات'}
                            </span>
                            <span className="text-[11px] text-slate-500 tabular-nums">
                              {formatDateEn(c.createdAt)} · {formatTimeEn(c.createdAt)}
                            </span>
                          </div>
                          <p className="font-bold text-slate-900 dark:text-slate-100">{c.reason}</p>
                          <div className="grid sm:grid-cols-2 gap-2 pt-1 text-[11px]">
                            <div className="p-2 rounded-lg bg-white/80 dark:bg-slate-900/70 border border-slate-200/70 dark:border-slate-800">
                              <span className="text-slate-400 block mb-0.5">السجل المحلي:</span>
                              <span className="font-medium text-slate-700 dark:text-slate-200">{c.localSummary}</span>
                            </div>
                            <div className="p-2 rounded-lg bg-white/80 dark:bg-slate-900/70 border border-slate-200/70 dark:border-slate-800">
                              <span className="text-slate-400 block mb-0.5">معالجة الخادم:</span>
                              <span className="font-medium text-slate-700 dark:text-slate-200">{c.serverResolution}</span>
                            </div>
                          </div>
                        </div>

                        {!c.resolved && (
                          <button
                            type="button"
                            onClick={() => resolveConflict(c.id)}
                            className="shrink-0 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[11px] font-bold hover:opacity-90"
                          >
                            اعتماد وإغلاق
                          </button>
                        )}
                      </div>
                    </div>
                  ))
              )}
            </div>

            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-950/40">
              <span className="text-[11px] text-slate-500">
                يتم حفظ قرارات التعارض على الخادم وفي القاعدة المحلية فوراً.
              </span>
              <button
                type="button"
                onClick={() => setShowConflictsModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
