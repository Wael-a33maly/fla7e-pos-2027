import { DriverSettlement, Invoice, StoreDriver, StoreOrder } from '../types/pos';
import { isOnlineInvoicePaid } from './storeHelpers';

export function roundMoney(n: number, decimals = 3): number {
  const f = Math.pow(10, decimals);
  return Math.round((Number(n) || 0) * f) / f;
}

/** True if the store order is non-cancelled and not yet paid (either directly or via linked invoice). */
export function isOrderUnpaidOnline(order: StoreOrder, invoices: Invoice[]): boolean {
  if (!order || order.status === 'cancelled') return false;
  if (order.paymentStatus !== 'paid') return true;
  if (order.linkedInvoiceId) {
    const inv = invoices.find((i) => i.id === order.linkedInvoiceId);
    if (inv && inv.status !== 'voided' && !inv.driverCustodyPending && !isOnlineInvoicePaid(inv)) {
      return true;
    }
  }
  return false;
}

/** True if the order is assigned to a driver, active/completed, and not yet settled with cashier shift. */
export function isOrderInDriverCustody(order: StoreOrder): boolean {
  if (!order || !order.driverId || order.status === 'cancelled') return false;
  if (order.driverSettledAt) return false;
  return order.status === 'out_for_delivery' || order.status === 'completed';
}

export function isCashStoreOrder(order: StoreOrder): boolean {
  return order.paymentMethod === 'cod';
}

export interface DriverCustodyGroup {
  driverId: string;
  driverName: string;
  orderCount: number;
  totalValue: number;
  cashValue: number;
  electronicValue: number;
  orders: StoreOrder[];
}

export interface ShiftCloseBlockers {
  unpaidOnlineOrders: StoreOrder[];
  unpaidOnlineTotal: number;
  unsettledDriverOrders: StoreOrder[];
  unsettledDriverTotal: number;
  driverCustodySummary: DriverCustodyGroup[];
  canClose: boolean;
}

/**
 * Evaluates whether a branch shift is allowed to close.
 * Blocks closing if:
 * 1) Any non-cancelled online order belonging to this branch/shift is unpaid.
 * 2) Any driver-assigned order belonging to this branch/shift is still unsettled in custody.
 */
export function getShiftCloseBlockers(
  branchId: string,
  shiftId: string | undefined,
  storeOrders: StoreOrder[],
  invoices: Invoice[],
  decimals = 3
): ShiftCloseBlockers {
  const belongsToBranchOrShift = (o: StoreOrder) =>
    o.branchId === branchId || (Boolean(shiftId) && o.linkedShiftId === shiftId);

  const unpaidOnlineOrders = storeOrders.filter(
    (o) => belongsToBranchOrShift(o) && isOrderUnpaidOnline(o, invoices)
  );
  const unpaidOnlineTotal = roundMoney(
    unpaidOnlineOrders.reduce((s, o) => s + (o.netTotal || 0), 0),
    decimals
  );

  const unsettledDriverOrders = storeOrders.filter(
    (o) => belongsToBranchOrShift(o) && isOrderInDriverCustody(o)
  );
  const unsettledDriverTotal = roundMoney(
    unsettledDriverOrders.reduce((s, o) => s + (o.netTotal || 0), 0),
    decimals
  );

  const byDriver = new Map<string, DriverCustodyGroup>();
  for (const o of unsettledDriverOrders) {
    const key = o.driverId!;
    const existing = byDriver.get(key) || {
      driverId: key,
      driverName: o.driverName || 'سائق غير معروف',
      orderCount: 0,
      totalValue: 0,
      cashValue: 0,
      electronicValue: 0,
      orders: [],
    };
    existing.orderCount += 1;
    existing.totalValue = roundMoney(existing.totalValue + (o.netTotal || 0), decimals);
    if (isCashStoreOrder(o)) {
      existing.cashValue = roundMoney(existing.cashValue + (o.netTotal || 0), decimals);
    } else {
      existing.electronicValue = roundMoney(existing.electronicValue + (o.netTotal || 0), decimals);
    }
    existing.orders.push(o);
    byDriver.set(key, existing);
  }

  const driverCustodySummary = Array.from(byDriver.values()).sort((a, b) => b.totalValue - a.totalValue);

  return {
    unpaidOnlineOrders,
    unpaidOnlineTotal,
    unsettledDriverOrders,
    unsettledDriverTotal,
    driverCustodySummary,
    canClose: unpaidOnlineOrders.length === 0 && unsettledDriverOrders.length === 0,
  };
}

export interface DriverCommissionBreakdown {
  completedCount: number;
  basePerOrder: number;
  baseCommission: number;
  dailyTargetOrders: number;
  dailyBonusAmount: number;
  dailyTargetHits: number;
  dailyBonusTotal: number;
  monthlyTargetOrders: number;
  monthlyBonusAmount: number;
  monthlyTargetHits: number;
  monthlyBonusTotal: number;
  totalCommission: number;
  byDay: Array<{ day: string; count: number; targetHit: boolean }>;
  byMonth: Array<{ month: string; count: number; targetHit: boolean }>;
}

/**
 * Computes driver commission with optional daily and monthly threshold bonuses.
 * Uses local-safe YYYY-MM-DD / YYYY-MM bucketing from `completedAt || updatedAt || createdAt`.
 */
export function computeDriverCommission(
  driver: StoreDriver,
  orders: StoreOrder[],
  startMs?: number,
  endMs?: number,
  decimals = 3
): DriverCommissionBreakdown {
  const completed = orders.filter((o) => {
    if (o.driverId !== driver.id || o.status !== 'completed') return false;
    const ts = new Date(o.completedAt || o.updatedAt || o.createdAt).getTime();
    if (Number.isNaN(ts)) return false;
    if (typeof startMs === 'number' && ts < startMs) return false;
    if (typeof endMs === 'number' && ts > endMs) return false;
    return true;
  });

  const dayMap = new Map<string, number>();
  const monthMap = new Map<string, number>();
  for (const o of completed) {
    const dt = new Date(o.completedAt || o.updatedAt || o.createdAt);
    const yyyy = dt.getFullYear();
    const mm = String(dt.getMonth() + 1).padStart(2, '0');
    const dd = String(dt.getDate()).padStart(2, '0');
    const dayKey = `${yyyy}-${mm}-${dd}`;
    const monthKey = `${yyyy}-${mm}`;
    dayMap.set(dayKey, (dayMap.get(dayKey) || 0) + 1);
    monthMap.set(monthKey, (monthMap.get(monthKey) || 0) + 1);
  }

  const basePerOrder = Math.max(0, Number(driver.commissionPerOrder || 0));
  const dailyTargetOrders = Math.max(0, Math.floor(Number(driver.dailyTargetOrders || 0)));
  const dailyBonusAmount = Math.max(0, Number(driver.dailyBonusAmount || 0));
  const monthlyTargetOrders = Math.max(0, Math.floor(Number(driver.monthlyTargetOrders || 0)));
  const monthlyBonusAmount = Math.max(0, Number(driver.monthlyBonusAmount || 0));

  const byDay = Array.from(dayMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, count]) => ({
      day,
      count,
      targetHit: dailyTargetOrders > 0 && count >= dailyTargetOrders,
    }));

  const byMonth = Array.from(monthMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, count]) => ({
      month,
      count,
      targetHit: monthlyTargetOrders > 0 && count >= monthlyTargetOrders,
    }));

  const dailyTargetHits = dailyTargetOrders > 0 && dailyBonusAmount > 0 ? byDay.filter((d) => d.targetHit).length : 0;
  const monthlyTargetHits =
    monthlyTargetOrders > 0 && monthlyBonusAmount > 0 ? byMonth.filter((m) => m.targetHit).length : 0;

  const baseCommission = roundMoney(completed.length * basePerOrder, decimals);
  const dailyBonusTotal = roundMoney(dailyTargetHits * dailyBonusAmount, decimals);
  const monthlyBonusTotal = roundMoney(monthlyTargetHits * monthlyBonusAmount, decimals);
  const totalCommission = roundMoney(baseCommission + dailyBonusTotal + monthlyBonusTotal, decimals);

  return {
    completedCount: completed.length,
    basePerOrder,
    baseCommission,
    dailyTargetOrders,
    dailyBonusAmount,
    dailyTargetHits,
    dailyBonusTotal,
    monthlyTargetOrders,
    monthlyBonusAmount,
    monthlyTargetHits,
    monthlyBonusTotal,
    totalCommission,
    byDay,
    byMonth,
  };
}

export interface DriverReportMetrics {
  driver: StoreDriver;
  totalOrders: number;
  completedOrders: number;
  inTransitOrders: number;
  cancelledOrders: number;
  totalSalesValue: number;
  deliveryFeesValue: number;
  cashCollected: number;
  electronicCollected: number;
  unsettledCustodyCount: number;
  unsettledCustodyValue: number;
  unsettledCashValue: number;
  settledCount: number;
  settledValue: number;
  commission: DriverCommissionBreakdown;
}

export function computeDriverMetrics(
  driver: StoreDriver,
  allOrders: StoreOrder[],
  settlements: DriverSettlement[],
  startMs?: number,
  endMs?: number,
  decimals = 3
): DriverReportMetrics {
  const driverOrders = allOrders.filter((o) => {
    if (o.driverId !== driver.id) return false;
    const ts = new Date(o.createdAt).getTime();
    if (Number.isNaN(ts)) return false;
    if (typeof startMs === 'number' && ts < startMs) return false;
    if (typeof endMs === 'number' && ts > endMs) return false;
    return true;
  });

  const completed = driverOrders.filter((o) => o.status === 'completed');
  const inTransit = driverOrders.filter((o) => o.status === 'out_for_delivery');
  const cancelled = driverOrders.filter((o) => o.status === 'cancelled');

  // Custody is ALWAYS live across all unsettled orders (independent of report date filter)
  const unsettledAll = allOrders.filter((o) => o.driverId === driver.id && isOrderInDriverCustody(o));
  const unsettledCashValue = roundMoney(
    unsettledAll.filter(isCashStoreOrder).reduce((s, o) => s + (o.netTotal || 0), 0),
    decimals
  );

  const driverSettlements = settlements.filter((st) => {
    if (st.driverId !== driver.id) return false;
    const ts = new Date(st.settledAt).getTime();
    if (typeof startMs === 'number' && ts < startMs) return false;
    if (typeof endMs === 'number' && ts > endMs) return false;
    return true;
  });

  const cashCollected = roundMoney(
    completed.filter((o) => o.paymentStatus === 'paid' && isCashStoreOrder(o)).reduce((s, o) => s + (o.netTotal || 0), 0),
    decimals
  );
  const electronicCollected = roundMoney(
    completed.filter((o) => o.paymentStatus === 'paid' && !isCashStoreOrder(o)).reduce((s, o) => s + (o.netTotal || 0), 0),
    decimals
  );

  const commission = computeDriverCommission(driver, allOrders, startMs, endMs, decimals);

  return {
    driver,
    totalOrders: driverOrders.length,
    completedOrders: completed.length,
    inTransitOrders: inTransit.length,
    cancelledOrders: cancelled.length,
    totalSalesValue: roundMoney(completed.reduce((s, o) => s + (o.netTotal || 0), 0), decimals),
    deliveryFeesValue: roundMoney(completed.reduce((s, o) => s + (o.deliveryFee || 0), 0), decimals),
    cashCollected,
    electronicCollected,
    unsettledCustodyCount: unsettledAll.length,
    unsettledCustodyValue: roundMoney(unsettledAll.reduce((s, o) => s + (o.netTotal || 0), 0), decimals),
    unsettledCashValue,
    settledCount: driverSettlements.reduce((s, st) => s + st.orderCount, 0),
    settledValue: roundMoney(driverSettlements.reduce((s, st) => s + st.settledAmount, 0), decimals),
    commission,
  };
}
