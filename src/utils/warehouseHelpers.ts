import { Branch, Product, ProductVariant, Warehouse, WarehouseType } from '../types/pos';

export const WAREHOUSE_TYPE_META: Record<
  WarehouseType,
  { label: string; shortLabel: string; description: string; badgeClass: string }
> = {
  main: {
    label: 'مخزن رئيسي',
    shortLabel: 'رئيسي',
    description: 'المخزن الرئيسي لتخزين واستلام المشتريات وإمداد نقاط البيع',
    badgeClass: 'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-900/30 dark:text-teal-300 dark:border-teal-700',
  },
  pos: {
    label: 'مخزن نقطة بيع / صالة',
    shortLabel: 'نقطة بيع',
    description: 'مخزن الصالة المرتبط مباشرة بالكاشير والمبيعات اليومية',
    badgeClass: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-900/30 dark:text-blue-300 dark:border-blue-700',
  },
  sub: {
    label: 'مخزن فرعي',
    shortLabel: 'فرعي',
    description: 'مخزن مساعد أو مبرد أو منطقة تخزين إضافية داخل الفرع',
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-900/30 dark:text-amber-300 dark:border-amber-700',
  },
  transit: {
    label: 'مخزن تحويل / بضاعة بالطريق',
    shortLabel: 'تحويل',
    description: 'مخزن مؤقت لإدارة الشحنات والتحويلات قيد النقل بين الأفرع',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  },
};

export function roundQty(val: number): number {
  return Number((Number.isFinite(val) ? val : 0).toFixed(3));
}

export function buildDefaultWarehouseForBranch(branch: Branch, suffix = 'main'): Warehouse {
  const codeBase = (branch.code || 'BR').replace(/\s+/g, '').toUpperCase();
  return {
    id: `wh_${branch.id}_${suffix}`,
    tenantId: branch.tenantId,
    branchId: branch.id,
    code: `WH-${codeBase}-01`,
    name: `المخزن الرئيسي - ${branch.name}`,
    nameEn: `Main Warehouse - ${branch.code}`,
    type: 'main',
    isDefault: true,
    address: branch.address || '',
    keeperName: '',
    phone: branch.phone || '',
    active: branch.active,
    createdAt: new Date().toISOString(),
  };
}

/**
 * Ensures every branch has at least one active/default warehouse and clean single-default invariants per branch.
 */
export function normalizeWarehousesForBranches(
  existingWarehouses: Warehouse[] | undefined,
  branches: Branch[]
): { warehouses: Warehouse[]; changed: boolean } {
  let changed = false;
  const list: Warehouse[] = Array.isArray(existingWarehouses)
    ? existingWarehouses.map((w) => ({ ...w }))
    : [];

  if (!Array.isArray(existingWarehouses)) {
    changed = true;
  }

  for (const branch of branches) {
    const branchWhs = list.filter((w) => w.tenantId === branch.tenantId && w.branchId === branch.id);
    if (branchWhs.length === 0) {
      list.push(buildDefaultWarehouseForBranch(branch));
      changed = true;
      continue;
    }

    const defaults = branchWhs.filter((w) => w.isDefault);
    if (defaults.length === 0) {
      const preferred =
        branchWhs.find((w) => w.active && w.type === 'main') ||
        branchWhs.find((w) => w.active) ||
        branchWhs[0];
      preferred.isDefault = true;
      changed = true;
    } else if (defaults.length > 1) {
      // Keep only the first default per branch
      defaults.slice(1).forEach((d) => {
        d.isDefault = false;
        changed = true;
      });
    }
  }

  return { warehouses: list, changed };
}

export function resolveDefaultWarehouseForBranch(
  warehouses: Warehouse[],
  branchId: string,
  preferType?: WarehouseType
): Warehouse | undefined {
  const branchWhs = warehouses.filter((w) => w.branchId === branchId);
  if (!branchWhs.length) return undefined;
  if (preferType) {
    const typed = branchWhs.find((w) => w.active && w.type === preferType);
    if (typed) return typed;
  }
  return (
    branchWhs.find((w) => w.isDefault && w.active) ||
    branchWhs.find((w) => w.isDefault) ||
    branchWhs.find((w) => w.active) ||
    branchWhs[0]
  );
}

/**
 * Counts how many active products belonging to a branch are visible in a specific warehouse
 * (either assigned to it, unassigned to any specific warehouse, or carrying non-zero stock there).
 */
export function countProductsInWarehouse(
  products: Product[],
  branchId: string,
  warehouseId: string
): number {
  let count = 0;
  for (const p of products) {
    if (!p.active || !p.branchIds.includes(branchId)) continue;
    if (!Array.isArray(p.warehouseIds) || p.warehouseIds.length === 0) {
      count += 1;
      continue;
    }
    if (p.warehouseIds.includes(warehouseId)) {
      count += 1;
      continue;
    }
    if (p.variants.some((v) => Math.abs(Number(v.stockByWarehouse?.[warehouseId] ?? 0)) > 0.0005)) {
      count += 1;
    }
  }
  return count;
}

/**
 * Picks the best active selling warehouse for POS in a branch:
 * prefers a 'pos' warehouse ONLY if it actually has products/stock assigned;
 * otherwise falls back to the branch's default/main warehouse or any warehouse with products.
 */
export function resolveBestPosWarehouseForBranch(
  warehouses: Warehouse[],
  branchId: string,
  products: Product[]
): Warehouse | undefined {
  const activeWhs = warehouses.filter((w) => w.branchId === branchId && w.active);
  if (!activeWhs.length) return resolveDefaultWarehouseForBranch(warehouses, branchId, 'pos');

  const posWh = activeWhs.find((w) => w.type === 'pos');
  if (posWh && countProductsInWarehouse(products, branchId, posWh.id) > 0) {
    return posWh;
  }

  const defaultWh = activeWhs.find((w) => w.isDefault);
  if (defaultWh && countProductsInWarehouse(products, branchId, defaultWh.id) > 0) {
    return defaultWh;
  }

  const withProducts = activeWhs.find((w) => countProductsInWarehouse(products, branchId, w.id) > 0);
  if (withProducts) return withProducts;

  return resolveDefaultWarehouseForBranch(warehouses, branchId, 'pos') || activeWhs[0];
}

export function getVariantWarehouseStock(
  variant: ProductVariant,
  warehouseId: string | undefined,
  branchId: string,
  warehouses: Warehouse[]
): number {
  if (warehouseId && variant.stockByWarehouse && variant.stockByWarehouse[warehouseId] !== undefined) {
    return roundQty(variant.stockByWarehouse[warehouseId] || 0);
  }
  if (warehouseId) {
    // If warehouseMap exists and this specific warehouse has no entry, return 0
    if (variant.stockByWarehouse && Object.keys(variant.stockByWarehouse).length > 0) {
      return 0;
    }
    const def = resolveDefaultWarehouseForBranch(warehouses, branchId);
    if (def && def.id === warehouseId) {
      return roundQty(variant.stockByBranch?.[branchId] ?? 0);
    }
    return 0;
  }
  return roundQty(variant.stockByBranch?.[branchId] ?? 0);
}

/**
 * Reconciles stockByWarehouse and stockByBranch so stockByBranch[branchId]
 * ALWAYS equals the sum of stockByWarehouse across all warehouses belonging to that branch.
 */
export function reconcileVariantWarehouseStock(
  variant: ProductVariant,
  warehouses: Warehouse[],
  branches: Branch[],
  productBranchIds: string[],
  productWarehouseIds?: string[]
): { variant: ProductVariant; changed: boolean } {
  let changed = false;
  const stockByBranch: Record<string, number> = { ...(variant.stockByBranch || {}) };
  const stockByWarehouse: Record<string, number> = { ...(variant.stockByWarehouse || {}) };

  const branchIdsSet = new Set<string>([
    ...branches.map((b) => b.id),
    ...productBranchIds,
    ...Object.keys(stockByBranch),
  ]);

  // Move orphan branch quantities into branch's default warehouse if the branch has zero tracked warehouse entries
  for (const brId of branchIdsSet) {
    const brWhs = warehouses.filter((w) => w.branchId === brId);
    if (!brWhs.length) continue;

    const hasAnyWhEntry = brWhs.some((w) => stockByWarehouse[w.id] !== undefined);
    const branchLegacyQty = roundQty(stockByBranch[brId] ?? 0);

    if (!hasAnyWhEntry) {
      const def = resolveDefaultWarehouseForBranch(warehouses, brId);
      const targetWh =
        (productWarehouseIds && brWhs.find((w) => productWarehouseIds.includes(w.id))) || def || brWhs[0];
      if (targetWh) {
        stockByWarehouse[targetWh.id] = branchLegacyQty;
        changed = true;
      }
      for (const w of brWhs) {
        if (stockByWarehouse[w.id] === undefined) {
          stockByWarehouse[w.id] = 0;
        }
      }
    } else {
      // Check if branch stockByBranch sum drifts from stockByWarehouse sum
      const whSum = roundQty(brWhs.reduce((s, w) => s + Number(stockByWarehouse[w.id] || 0), 0));
      if (Math.abs(whSum - branchLegacyQty) > 0.0005) {
        stockByBranch[brId] = whSum;
        changed = true;
      }
    }
  }

  // Ensure every branch sum strictly matches its warehouses
  for (const brId of branchIdsSet) {
    const brWhs = warehouses.filter((w) => w.branchId === brId);
    if (!brWhs.length) continue;
    const sum = roundQty(brWhs.reduce((s, w) => s + Number(stockByWarehouse[w.id] || 0), 0));
    if (stockByBranch[brId] !== sum) {
      stockByBranch[brId] = sum;
      changed = true;
    }
  }

  return {
    variant: changed
      ? { ...variant, stockByBranch, stockByWarehouse }
      : variant,
    changed,
  };
}

export function reconcileProductsWithWarehouses(
  products: Product[],
  warehouses: Warehouse[],
  branches: Branch[]
): { products: Product[]; changed: boolean } {
  let changed = false;

  const updated = products.map((prod) => {
    const tenantWhs = warehouses.filter((w) => w.tenantId === prod.tenantId);
    const tenantBranches = branches.filter((b) => b.tenantId === prod.tenantId);
    let prodChanged = false;

    const validWhIdsSet = new Set(tenantWhs.map((w) => w.id));
    let warehouseIds = Array.isArray(prod.warehouseIds)
      ? prod.warehouseIds.filter((id) => validWhIdsSet.has(id))
      : [];

    if (!Array.isArray(prod.warehouseIds) || warehouseIds.length === 0) {
      const defaults = prod.branchIds
        .map((brId) => resolveDefaultWarehouseForBranch(tenantWhs, brId)?.id)
        .filter((id): id is string => Boolean(id));
      if (defaults.length > 0) {
        warehouseIds = Array.from(new Set(defaults));
        prodChanged = true;
      }
    } else if (warehouseIds.length !== prod.warehouseIds.length) {
      prodChanged = true;
    }

    const nextVariants = prod.variants.map((v) => {
      const res = reconcileVariantWarehouseStock(v, tenantWhs, tenantBranches, prod.branchIds, warehouseIds);
      if (res.changed) prodChanged = true;
      return res.variant;
    });

    if (prodChanged) {
      changed = true;
      return {
        ...prod,
        warehouseIds,
        variants: nextVariants,
      };
    }
    return prod;
  });

  return { products: updated, changed };
}

/**
 * Applies a stock delta to a specific warehouse (resolving branch default if omitted),
 * and immediately recomputes stockByBranch[branchId] as the sum of that branch's warehouses.
 */
export function applyWarehouseStockChange(
  variant: ProductVariant,
  warehouses: Warehouse[],
  branchId: string,
  warehouseId: string | undefined,
  delta: number,
  options?: { allowNegative?: boolean; absoluteQty?: number }
): { variant: ProductVariant; previousQty: number; newQty: number; warehouseId: string } {
  const brWhs = warehouses.filter((w) => w.branchId === branchId);
  const resolvedWh =
    (warehouseId ? warehouses.find((w) => w.id === warehouseId) : undefined) ||
    resolveDefaultWarehouseForBranch(warehouses, branchId);
  const targetWhId = resolvedWh?.id || warehouseId || `wh_${branchId}_main`;

  const stockByWarehouse: Record<string, number> = { ...(variant.stockByWarehouse || {}) };
  const stockByBranch: Record<string, number> = { ...(variant.stockByBranch || {}) };

  // Seed legacy branch stock into default warehouse before applying delta if not yet migrated
  const hasAnyBranchWhEntry = brWhs.some((w) => stockByWarehouse[w.id] !== undefined);
  if (!hasAnyBranchWhEntry && brWhs.length > 0 && stockByBranch[branchId] !== undefined) {
    const def = resolveDefaultWarehouseForBranch(warehouses, branchId) || brWhs[0];
    stockByWarehouse[def.id] = roundQty(stockByBranch[branchId] || 0);
  }

  const prev = roundQty(stockByWarehouse[targetWhId] ?? 0);
  const rawNext =
    options?.absoluteQty !== undefined ? roundQty(options.absoluteQty) : roundQty(prev + delta);
  const newQty =
    options?.allowNegative === false && rawNext < 0 ? 0 : rawNext;

  stockByWarehouse[targetWhId] = newQty;

  // Recompute branch total strictly from all warehouses in that branch
  const allBranchWhIds = new Set<string>(brWhs.map((w) => w.id));
  if (resolvedWh && resolvedWh.branchId === branchId) {
    allBranchWhIds.add(resolvedWh.id);
  } else if (!resolvedWh) {
    allBranchWhIds.add(targetWhId);
  }

  let branchSum = 0;
  for (const wId of allBranchWhIds) {
    branchSum += Number(stockByWarehouse[wId] || 0);
  }
  stockByBranch[branchId] = roundQty(branchSum);

  return {
    variant: {
      ...variant,
      stockByWarehouse,
      stockByBranch,
    },
    previousQty: prev,
    newQty,
    warehouseId: targetWhId,
  };
}
