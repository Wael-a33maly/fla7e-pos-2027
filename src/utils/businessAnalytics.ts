import type { Invoice, Product } from '../types/pos';
import { isOnlineInvoicePaid } from './storeHelpers';

export type AbcClass = 'A' | 'B' | 'C' | 'DEAD';

export interface AbcProductRow {
  productId: string;
  productName: string;
  sku: string;
  unitsSold: number;
  revenue: number;
  cost: number;
  profit: number;
  marginPercent: number;
  revenueSharePercent: number;
  cumulativeSharePercent: number;
  abcClass: AbcClass;
  currentStock: number;
}

export interface StockoutForecastRow {
  productId: string;
  variantId: string;
  productName: string;
  variantName: string;
  currentStock: number;
  soldInPeriod: number;
  dailyVelocity: number;
  daysOfCover: number | null; // null when velocity is 0
  suggestedReorderQty: number;
  risk: 'out' | 'critical' | 'warning' | 'healthy' | 'slow';
  lastSaleDate: string | null;
  lastSaleInvoiceNumber: string | null;
}

export interface LowMarginAlertRow {
  productId: string;
  variantId: string;
  productName: string;
  variantName: string;
  price: number;
  cost: number;
  marginPercent: number;
  minMarginPercent: number;
  shortfallPercent: number;
}

/**
 * Classifies products into ABC Pareto tiers (A: top ~80% revenue, B: next ~15%, C: last ~5%, DEAD: zero sales).
 */
export function computeAbcAnalysis(params: {
  products: Product[];
  invoices: Invoice[];
  branchId?: string;
  decimals?: number;
}): {
  rows: AbcProductRow[];
  summary: { countA: number; countB: number; countC: number; countDead: number; totalRevenue: number };
} {
  const { products, invoices, branchId, decimals = 3 } = params;
  const round = (n: number) => Number(n.toFixed(decimals));
  const stats = new Map<string, { units: number; revenue: number; cost: number }>();

  for (const inv of invoices) {
    if (inv.status !== 'completed') continue;
    if (!isOnlineInvoicePaid(inv)) continue;
    if (branchId && branchId !== 'all' && inv.branchId !== branchId) continue;
    const sign = inv.type === 'return' ? -1 : 1;
    for (const item of inv.items || []) {
      const prev = stats.get(item.productId) || { units: 0, revenue: 0, cost: 0 };
      const qty = Number(item.qty || 0) * sign;
      const rev = Number(item.lineTotal || 0) * sign;
      const cost = Number(item.cost || 0) * Number(item.qty || 0) * sign;
      stats.set(item.productId, {
        units: prev.units + qty,
        revenue: prev.revenue + rev,
        cost: prev.cost + cost,
      });
    }
  }

  const rawRows = products
    .filter((p) => p.active && (!branchId || branchId === 'all' || !p.branchIds?.length || p.branchIds.includes(branchId)))
    .map((p) => {
      const s = stats.get(p.id) || { units: 0, revenue: 0, cost: 0 };
      const currentStock = (p.variants || []).reduce((sum, v) => {
        if (branchId && branchId !== 'all') {
          return sum + Number(v.stockByBranch?.[branchId] || 0);
        }
        return sum + Object.values(v.stockByBranch || {}).reduce((a, b) => a + Number(b || 0), 0);
      }, 0);
      const rev = Math.max(0, round(s.revenue));
      const cost = Math.max(0, round(s.cost));
      const profit = round(rev - cost);
      const marginPercent = rev > 0 ? Number(((profit / rev) * 100).toFixed(1)) : 0;
      return {
        productId: p.id,
        productName: p.name,
        sku: p.variants?.[0]?.sku || p.variants?.[0]?.barcode || '—',
        unitsSold: Math.max(0, Number(s.units.toFixed(2))),
        revenue: rev,
        cost,
        profit,
        marginPercent,
        revenueSharePercent: 0,
        cumulativeSharePercent: 0,
        abcClass: 'DEAD' as AbcClass,
        currentStock: Number(currentStock.toFixed(2)),
      };
    })
    .sort((a, b) => b.revenue - a.revenue);

  const totalRevenue = round(rawRows.reduce((s, r) => s + r.revenue, 0));
  let cumulative = 0;
  let countA = 0;
  let countB = 0;
  let countC = 0;
  let countDead = 0;

  const rows: AbcProductRow[] = rawRows.map((row) => {
    if (row.revenue <= 0 || totalRevenue <= 0) {
      countDead += 1;
      return { ...row, abcClass: 'DEAD' };
    }
    const share = (row.revenue / totalRevenue) * 100;
    const prevCum = cumulative;
    cumulative += share;
    let cls: AbcClass;
    if (prevCum < 80) {
      cls = 'A';
      countA += 1;
    } else if (prevCum < 95) {
      cls = 'B';
      countB += 1;
    } else {
      cls = 'C';
      countC += 1;
    }
    return {
      ...row,
      revenueSharePercent: Number(share.toFixed(1)),
      cumulativeSharePercent: Number(Math.min(100, cumulative).toFixed(1)),
      abcClass: cls,
    };
  });

  return {
    rows,
    summary: { countA, countB, countC, countDead, totalRevenue },
  };
}

/**
 * Predicts days of stock remaining based on actual sales velocity over `lookbackDays`
 * and recommends reorder quantities to cover `targetCoverDays`.
 */
export function computeStockoutForecast(params: {
  products: Product[];
  invoices: Invoice[];
  branchId?: string;
  lookbackDays?: number;
  targetCoverDays?: number;
  nowMs?: number;
}): StockoutForecastRow[] {
  const {
    products,
    invoices,
    branchId,
    lookbackDays = 30,
    targetCoverDays = 30,
    nowMs = Date.now(),
  } = params;
  const cutoff = nowMs - Math.max(1, lookbackDays) * 86_400_000;
  const soldByVariant = new Map<string, number>();
  const lastSaleByVariant = new Map<string, { ts: number; date: string; invoiceNumber: string }>();

  for (const inv of invoices) {
    if (inv.status !== 'completed' || inv.type !== 'sale') continue;
    if (!isOnlineInvoicePaid(inv)) continue;
    if (branchId && branchId !== 'all' && inv.branchId !== branchId) continue;
    const ts = new Date(inv.createdAt).getTime();
    if (!Number.isFinite(ts)) continue;
    const isoDate = inv.invoiceDate || inv.createdAt;
    for (const item of inv.items || []) {
      const key = `${item.productId}::${item.variantId}`;
      const prevLast = lastSaleByVariant.get(key);
      if (!prevLast || ts > prevLast.ts) {
        lastSaleByVariant.set(key, {
          ts,
          date: isoDate,
          invoiceNumber: inv.invoiceNumber || '',
        });
      }
      if (ts >= cutoff) {
        soldByVariant.set(key, (soldByVariant.get(key) || 0) + Number(item.qty || 0));
      }
    }
  }

  const rows: StockoutForecastRow[] = [];
  for (const p of products) {
    if (!p.active) continue;
    if (branchId && branchId !== 'all' && p.branchIds?.length && !p.branchIds.includes(branchId)) continue;
    for (const v of p.variants || []) {
      const stock =
        branchId && branchId !== 'all'
          ? Number(v.stockByBranch?.[branchId] || 0)
          : Object.values(v.stockByBranch || {}).reduce((a, b) => a + Number(b || 0), 0);
      const key = `${p.id}::${v.id}`;
      const sold = soldByVariant.get(key) || 0;
      const lastSale = lastSaleByVariant.get(key);
      const dailyVelocity = sold / Math.max(1, lookbackDays);
      const daysOfCover =
        dailyVelocity > 0 ? Math.max(0, Math.floor(Math.max(0, stock) / dailyVelocity)) : null;
      const needed = dailyVelocity > 0 ? Math.ceil(dailyVelocity * targetCoverDays - Math.max(0, stock)) : 0;
      const suggestedReorderQty = Math.max(0, needed);

      let risk: StockoutForecastRow['risk'] = 'healthy';
      if (stock <= 0) risk = 'out';
      else if (daysOfCover === null) risk = 'slow';
      else if (daysOfCover <= 7) risk = 'critical';
      else if (daysOfCover <= 21) risk = 'warning';

      rows.push({
        productId: p.id,
        variantId: v.id,
        productName: p.name,
        variantName: v.name,
        currentStock: Number(stock.toFixed(2)),
        soldInPeriod: Number(sold.toFixed(2)),
        dailyVelocity: Number(dailyVelocity.toFixed(2)),
        daysOfCover,
        suggestedReorderQty,
        risk,
        lastSaleDate: lastSale ? lastSale.date : null,
        lastSaleInvoiceNumber: lastSale ? lastSale.invoiceNumber || null : null,
      });
    }
  }

  const rank: Record<StockoutForecastRow['risk'], number> = {
    out: 0,
    critical: 1,
    warning: 2,
    healthy: 3,
    slow: 4,
  };
  return rows.sort((a, b) => rank[a.risk] - rank[b.risk] || (a.daysOfCover ?? 9999) - (b.daysOfCover ?? 9999));
}

/**
 * Computes gross margin percentage on a selling price vs. unit cost.
 */
export function computeMarginPercent(price: number, cost: number): number {
  const p = Number(price || 0);
  const c = Number(cost || 0);
  if (!Number.isFinite(p) || p <= 0) return 0;
  return Number((((p - c) / p) * 100).toFixed(1));
}

/**
 * Flags active product variants priced below the configured minimum gross margin percentage.
 */
export function findLowMarginVariants(
  products: Product[],
  minMarginPercent: number,
  branchId?: string
): LowMarginAlertRow[] {
  const threshold = Number(minMarginPercent || 0);
  if (!Number.isFinite(threshold) || threshold <= 0) return [];
  const alerts: LowMarginAlertRow[] = [];

  for (const p of products) {
    if (!p.active) continue;
    if (branchId && branchId !== 'all' && p.branchIds?.length && !p.branchIds.includes(branchId)) continue;
    for (const v of p.variants || []) {
      const price = Number(v.price || 0);
      const cost = Number(v.cost || 0);
      if (price <= 0 || cost <= 0) continue;
      const margin = computeMarginPercent(price, cost);
      if (margin < threshold) {
        alerts.push({
          productId: p.id,
          variantId: v.id,
          productName: p.name,
          variantName: v.name,
          price,
          cost,
          marginPercent: margin,
          minMarginPercent: threshold,
          shortfallPercent: Number((threshold - margin).toFixed(1)),
        });
      }
    }
  }
  return alerts.sort((a, b) => a.marginPercent - b.marginPercent);
}

/**
 * Generates collision-free sequential numbers for Quotations (QTN), Purchase Orders (PO), etc.
 */
export function getNextSequentialDocNumber(
  prefix: 'QTN' | 'PO' | 'STK',
  existingNumbers: string[],
  dateStr?: string
): string {
  const d = dateStr && /^\d{4}-\d{2}/.test(dateStr) ? new Date(`${dateStr.slice(0, 10)}T12:00:00`) : new Date();
  const safe = Number.isNaN(d.getTime()) ? new Date() : d;
  const yy = String(safe.getFullYear()).slice(-2);
  const mm = String(safe.getMonth() + 1).padStart(2, '0');
  const period = `${yy}${mm}`;
  const rx = new RegExp(`^${prefix}-${period}-(\\d+)$`);
  let maxSeq = 0;
  for (const raw of existingNumbers) {
    const m = rx.exec(String(raw || '').trim());
    if (m) {
      const n = Number.parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  return `${prefix}-${period}-${String(maxSeq + 1).padStart(4, '0')}`;
}
