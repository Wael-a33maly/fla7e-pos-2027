import type {
  Product,
  ProductVariant,
  TenantSettings,
  Unit,
  VariantUnit,
} from '../types/pos';
import { fromCents, toCents } from './safeMath';

export const NON_STOCKABLE_PURCHASE_ERROR = 'هذا المنتج غير مخزني — لا يمكن شراؤه';
export const NON_STOCKABLE_WAREHOUSE_MSG = 'منتج غير مخزني — لا ينطبق';
export const BASE_UNIT_CHANGE_WITH_ADDITIONAL_ERROR =
  'لا يمكن تغيير الوحدة الأساسية مع وجود وحدات إضافية. احذف الوحدات أولاً أو أرسل forceDeleteUnits=true.';

export function isMultiUnitEnabled(settings?: Partial<TenantSettings> | null): boolean {
  return Boolean(settings?.enableMultiUnit);
}

/**
 * Product-level stock tracking flag. Defaults to `true` for all legacy products
 * and backups where `isStockable` is omitted.
 */
export function isProductStockable(product?: Pick<Product, 'isStockable'> | null): boolean {
  return product?.isStockable !== false;
}

/**
 * Ensures any normalized product carries an explicit boolean `isStockable`
 * (defaulting to `true` for backward compatibility).
 */
export function normalizeProductStockable(product: Product): Product {
  return {
    ...product,
    isStockable: product.isStockable !== false,
  };
}

/**
 * Builds the effective list of selectable units for a variant.
 * - When `enableMultiUnit` is false OR the variant has no configured `variantUnits`:
 *   returns ONLY the single base unit (`variant.unitId`, `conversionFactor = 1`).
 * - When `enableMultiUnit` is true AND `variant.variantUnits` has entries:
 *   always guarantees the base unit is first (`isBase = true`, `conversionFactor = 1`),
 *   followed by active additional units sorted by `sortOrder`.
 */
export function getEffectiveVariantUnits(
  variant: ProductVariant,
  settings?: Partial<TenantSettings> | null,
  includeInactive = false
): VariantUnit[] {
  const baseUnit: VariantUnit = {
    id: `vu_base_${variant.id}`,
    variantId: variant.id,
    unitId: variant.unitId,
    conversionFactor: 1,
    priceOverride: null,
    barcode: variant.barcode || null,
    isBase: true,
    isActive: true,
    sortOrder: 0,
  };

  if (!isMultiUnitEnabled(settings)) {
    return [baseUnit];
  }

  const raw = Array.isArray(variant.variantUnits) ? variant.variantUnits : [];
  if (raw.length === 0) {
    return [baseUnit];
  }

  const seenUnits = new Set<string>([variant.unitId]);
  const additional: VariantUnit[] = [];

  for (const vu of raw) {
    if (!vu || !vu.unitId) continue;
    if (vu.isBase || vu.unitId === variant.unitId) {
      // Base unit always mirrors variant.unitId / conversionFactor=1 / variant.price / variant.barcode
      baseUnit.id = vu.id || baseUnit.id;
      continue;
    }
    if (!includeInactive && vu.isActive === false) continue;
    if (seenUnits.has(vu.unitId)) continue;
    const cf = Number(vu.conversionFactor);
    if (!Number.isFinite(cf) || cf <= 0) continue;
    seenUnits.add(vu.unitId);
    additional.push({
      id: vu.id || `vu_${variant.id}_${vu.unitId}`,
      variantId: variant.id,
      unitId: vu.unitId,
      conversionFactor: Number(cf.toFixed(6)),
      priceOverride:
        vu.priceOverride !== null && vu.priceOverride !== undefined && Number.isFinite(Number(vu.priceOverride))
          ? Number(vu.priceOverride)
          : null,
      barcode: vu.barcode ? String(vu.barcode).trim() : null,
      isBase: false,
      isActive: vu.isActive !== false,
      sortOrder: Number.isFinite(Number(vu.sortOrder)) ? Number(vu.sortOrder) : additional.length + 1,
    });
  }

  additional.sort((a, b) => a.sortOrder - b.sortOrder);
  return [baseUnit, ...additional];
}

/**
 * Computes unit sale price:
 * - Base unit -> `variant.price`
 * - Additional unit with `priceOverride` -> `priceOverride`
 * - Additional unit without override -> `variant.price / conversionFactor` (integer-cents safe)
 */
export function resolveVariantUnitPrice(
  variant: ProductVariant,
  vu?: Pick<VariantUnit, 'isBase' | 'conversionFactor' | 'priceOverride'> | null,
  decimals = 3
): number {
  const basePrice = Number(variant.price || 0);
  if (!vu || vu.isBase) return basePrice;
  if (
    vu.priceOverride !== null &&
    vu.priceOverride !== undefined &&
    Number.isFinite(Number(vu.priceOverride)) &&
    Number(vu.priceOverride) >= 0
  ) {
    return Number(Number(vu.priceOverride).toFixed(decimals));
  }
  const cf = Number(vu.conversionFactor);
  if (!Number.isFinite(cf) || cf <= 0) return basePrice;
  return Number(fromCents(Math.round(toCents(basePrice) / cf)).toFixed(decimals));
}

/**
 * Computes unit cost proportional to conversionFactor: `variant.cost / conversionFactor`.
 */
export function resolveVariantUnitCost(
  variant: ProductVariant,
  vu?: Pick<VariantUnit, 'isBase' | 'conversionFactor'> | null,
  decimals = 4
): number {
  const baseCost = Number(variant.cost || 0);
  if (!vu || vu.isBase) return baseCost;
  const cf = Number(vu.conversionFactor);
  if (!Number.isFinite(cf) || cf <= 0) return baseCost;
  return Number((baseCost / cf).toFixed(decimals));
}

/**
 * Converts entered quantity in a specific unit back into base units:
 * `qty_base = qty_entered / conversion_factor` (since conversion_factor = units per 1 base unit).
 * Rounded to 6 decimal places to match DECIMAL(18,6) and avoid float drift
 * (e.g., 2 packets of 12/carton = 0.166667 cartons deducted -> 0.833333 remaining).
 */
export function convertQtyToBase(
  qtyEntered: number,
  conversionFactor?: number | null
): number {
  const q = Number(qtyEntered || 0);
  if (!Number.isFinite(q) || q === 0) return 0;
  const cf = Number(conversionFactor);
  if (!Number.isFinite(cf) || cf <= 0 || cf === 1) return Number(q.toFixed(6));
  return Number((q / cf).toFixed(6));
}

/**
 * Converts a base quantity into a specific unit quantity:
 * `qty_in_unit = qty_base * conversion_factor`
 * (e.g., 10 cartons * 12 = 120 packets, 10 cartons * 120 = 1200 bags).
 */
export function convertBaseQtyToUnit(
  qtyBase: number,
  conversionFactor?: number | null
): number {
  const q = Number(qtyBase || 0);
  if (!Number.isFinite(q) || q === 0) return 0;
  const cf = Number(conversionFactor);
  if (!Number.isFinite(cf) || cf <= 0 || cf === 1) return Number(q.toFixed(4));
  return Number((q * cf).toFixed(4));
}

/**
 * Formats base stock across all active variant units for display & reports,
 * e.g. `"10 كرتونة · 120 باكت · 1200 كيس"`.
 */
export function formatStockByVariantUnits(
  baseQty: number,
  variant: ProductVariant,
  units: Unit[],
  settings?: Partial<TenantSettings> | null
): string {
  const unitNameMap = new Map(units.map((u) => [u.id, u.name || u.shortName]));
  const effUnits = getEffectiveVariantUnits(variant, settings);
  return effUnits
    .map((vu) => {
      const val = convertBaseQtyToUnit(baseQty, vu.conversionFactor);
      const formatted = Number.isInteger(val) ? String(val) : String(Number(val.toFixed(4)));
      const label = unitNameMap.get(vu.unitId) || 'وحدة';
      return `${formatted} ${label}`;
    })
    .join(' · ');
}

/**
 * Resolves a scanned barcode against:
 * 1. `variant_units.barcode` first (only when `enableMultiUnit` is true)
 * 2. `variant.barcode` second (base unit)
 */
export function findVariantByBarcodeWithUnits(
  products: Product[],
  rawBarcode: string,
  settings?: Partial<TenantSettings> | null
): {
  product: Product;
  variant: ProductVariant;
  variantUnit: VariantUnit | null;
  matchedAdditionalUnit: boolean;
} | null {
  const clean = String(rawBarcode || '').trim();
  if (!clean) return null;

  if (isMultiUnitEnabled(settings)) {
    for (const product of products) {
      if (!product.active) continue;
      for (const variant of product.variants || []) {
        const effUnits = getEffectiveVariantUnits(variant, settings);
        const match = effUnits.find(
          (vu) => !vu.isBase && vu.barcode && vu.barcode.trim() === clean
        );
        if (match) {
          return { product, variant, variantUnit: match, matchedAdditionalUnit: true };
        }
      }
    }
  }

  for (const product of products) {
    if (!product.active) continue;
    for (const variant of product.variants || []) {
      if (variant.barcode && variant.barcode.trim() === clean) {
        const baseVu = getEffectiveVariantUnits(variant, settings)[0] || null;
        return { product, variant, variantUnit: baseVu, matchedAdditionalUnit: false };
      }
    }
  }

  return null;
}

/**
 * Validates additional units for a variant before saving or importing:
 * - No duplicate `unitId` within a variant (including base `variant.unitId`)
 * - Positive finite `conversionFactor`
 * - No duplicate non-empty `barcode` within a variant
 */
export function validateVariantUnits(
  variant: Pick<ProductVariant, 'id' | 'unitId' | 'barcode'>,
  units: VariantUnit[]
): { valid: boolean; error?: string } {
  const seenUnitIds = new Set<string>([variant.unitId]);
  const seenBarcodes = new Set<string>();
  if (variant.barcode?.trim()) seenBarcodes.add(variant.barcode.trim());

  for (const vu of units) {
    if (vu.isBase) continue;
    if (!vu.unitId) return { valid: false, error: 'يجب اختيار نوع الوحدة لكل صف.' };
    if (vu.unitId === variant.unitId) {
      return {
        valid: false,
        error: 'يوجد صف وحدة إضافية يطابق الوحدة الأساسية الجديدة — احذف الوحدات الإضافية أو أعد ضبطها قبل الحفظ.',
      };
    }
    if (seenUnitIds.has(vu.unitId)) {
      return { valid: false, error: 'لا يمكن تكرار نفس الوحدة لنفس التباين.' };
    }
    seenUnitIds.add(vu.unitId);

    const cf = Number(vu.conversionFactor);
    if (!Number.isFinite(cf) || cf <= 0) {
      return { valid: false, error: 'معامل التحويل يجب أن يكون رقماً أكبر من الصفر.' };
    }

    const bc = vu.barcode?.trim() || '';
    if (bc) {
      if (seenBarcodes.has(bc)) {
        return { valid: false, error: `الباركود "${bc}" مكرر ضمن نفس التباين.` };
      }
      seenBarcodes.add(bc);
    }
  }

  return { valid: true };
}

/**
 * Builds `variant_units_json` string for CSV export (empty when no additional units).
 */
export function serializeVariantUnitsForCsv(
  variant: ProductVariant,
  settings?: Partial<TenantSettings> | null
): string {
  if (!isMultiUnitEnabled(settings)) return '';
  const extra = (variant.variantUnits || []).filter((vu) => !vu.isBase && vu.unitId !== variant.unitId);
  if (extra.length === 0) return '';
  return JSON.stringify(
    extra.map((vu) => ({
      unitId: vu.unitId,
      conversionFactor: vu.conversionFactor,
      priceOverride: vu.priceOverride ?? null,
      barcode: vu.barcode ?? null,
      isActive: vu.isActive !== false,
      sortOrder: vu.sortOrder ?? 0,
    }))
  );
}

/**
 * Parses `variant_units_json` during CSV import safely.
 * Returns `undefined` when column is empty/invalid so legacy CSVs keep base unit only.
 */
export function parseVariantUnitsFromCsv(
  rawJson: string | undefined,
  variant: Pick<ProductVariant, 'id' | 'unitId' | 'barcode'>,
  validUnitIds?: Set<string>
): VariantUnit[] | undefined {
  const trimmed = String(rawJson || '').trim();
  if (!trimmed) return undefined;
  try {
    const parsed = JSON.parse(trimmed);
    if (!Array.isArray(parsed) || parsed.length === 0) return undefined;
    const baseUnit: VariantUnit = {
      id: `vu_base_${variant.id}`,
      variantId: variant.id,
      unitId: variant.unitId,
      conversionFactor: 1,
      priceOverride: null,
      barcode: variant.barcode || null,
      isBase: true,
      isActive: true,
      sortOrder: 0,
    };
    const seenUnits = new Set<string>([variant.unitId]);
    const extras: VariantUnit[] = [];
    for (let i = 0; i < parsed.length; i += 1) {
      const row = parsed[i] as Record<string, unknown>;
      const unitId = String(row?.unitId || row?.unit_id || '').trim();
      const cf = Number(row?.conversionFactor ?? row?.conversion_factor);
      if (!unitId || seenUnits.has(unitId) || !Number.isFinite(cf) || cf <= 0) continue;
      if (validUnitIds && !validUnitIds.has(unitId)) continue;
      seenUnits.add(unitId);
      const poRaw = row?.priceOverride ?? row?.price_override;
      const po = poRaw !== null && poRaw !== undefined && poRaw !== '' && Number.isFinite(Number(poRaw))
        ? Number(poRaw)
        : null;
      const bc = row?.barcode ? String(row.barcode).trim() : null;
      extras.push({
        id: `vu_${variant.id}_${unitId}`,
        variantId: variant.id,
        unitId,
        conversionFactor: Number(cf.toFixed(6)),
        priceOverride: po,
        barcode: bc,
        isBase: false,
        isActive: row?.isActive !== false && row?.is_active !== false,
        sortOrder: Number.isFinite(Number(row?.sortOrder ?? row?.sort_order))
          ? Number(row?.sortOrder ?? row?.sort_order)
          : i + 1,
      });
    }
    return extras.length > 0 ? [baseUnit, ...extras] : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Normalizes a stock delta subtraction rounded to 6 decimal places for fractional base units.
 */
export function roundStockQty(val: number): number {
  const n = Number(val || 0);
  if (!Number.isFinite(n)) return 0;
  return Number(n.toFixed(6));
}

/**
 * Checks whether a purchase invoice contains any non-stockable product.
 */
export function findNonStockablePurchaseItem(
  items: Array<{ productId: string; productName?: string }>,
  products: Product[]
): { productId: string; productName: string } | null {
  const prodMap = new Map(products.map((p) => [p.id, p]));
  for (const it of items) {
    const prod = prodMap.get(it.productId);
    if (prod && !isProductStockable(prod)) {
      return { productId: prod.id, productName: it.productName || prod.name };
    }
  }
  return null;
}

/**
 * Returns true if the variant has one or more non-base additional units.
 */
export function hasAdditionalVariantUnits(
  variant?: Pick<ProductVariant, 'unitId' | 'variantUnits'> | null
): boolean {
  if (!variant || !Array.isArray(variant.variantUnits)) return false;
  return variant.variantUnits.some(
    (vu) => vu && !vu.isBase && Boolean(vu.unitId) && vu.unitId !== variant.unitId
  );
}

/**
 * Counts non-base additional units linked to a variant.
 */
export function countAdditionalVariantUnits(
  variant?: Pick<ProductVariant, 'unitId' | 'variantUnits'> | null
): number {
  if (!variant || !Array.isArray(variant.variantUnits)) return 0;
  return variant.variantUnits.filter(
    (vu) => vu && !vu.isBase && Boolean(vu.unitId) && vu.unitId !== variant.unitId
  ).length;
}

export interface BaseUnitChangeConflict {
  productId: string;
  productName: string;
  variantId: string;
  variantName: string;
  oldUnitId: string;
  newUnitId: string;
  existingExtraCount: number;
  incomingExplicitlyCleared: boolean;
}

/**
 * Detects any variant whose base `unitId` changed while the existing variant
 * had additional `variantUnits`.
 * `incomingExplicitlyCleared` is true only when the client explicitly sent an
 * array containing no non-base rows (e.g. `[]` after confirming deletion).
 */
export function findBaseUnitConflicts(
  existingProducts: Product[],
  incomingProducts: Product[]
): BaseUnitChangeConflict[] {
  const existingMap = new Map<string, { product: Product; variant: ProductVariant }>();
  for (const prod of existingProducts) {
    for (const v of prod.variants || []) {
      existingMap.set(`${prod.id}::${v.id}`, { product: prod, variant: v });
    }
  }

  const conflicts: BaseUnitChangeConflict[] = [];
  for (const prod of incomingProducts) {
    for (const v of prod.variants || []) {
      const prev = existingMap.get(`${prod.id}::${v.id}`);
      if (!prev) continue;
      if (prev.variant.unitId === v.unitId) continue;

      const existingExtraCount = countAdditionalVariantUnits(prev.variant);
      const incomingHasAdditional =
        Array.isArray(v.variantUnits) &&
        v.variantUnits.some((vu) => vu && !vu.isBase && Boolean(vu.unitId));
      const incomingExplicitlyCleared =
        Array.isArray(v.variantUnits) && !incomingHasAdditional;

      if (existingExtraCount > 0 || incomingHasAdditional) {
        conflicts.push({
          productId: prod.id,
          productName: prod.name,
          variantId: v.id,
          variantName: v.name,
          oldUnitId: prev.variant.unitId,
          newUnitId: v.unitId,
          existingExtraCount,
          incomingExplicitlyCleared,
        });
      }
    }
  }
  return conflicts;
}

export interface BarcodeConflict {
  barcode: string;
  conflictLabel: string;
  productId: string;
  variantId: string;
  unitId?: string;
}

/**
 * Checks barcode uniqueness across all `variants.barcode` and non-base
 * `variantUnits.barcode` within a tenant's incoming products list.
 * When `existingProducts` is provided, only flags conflicts where at least one
 * colliding entry was newly added or changed (so pre-existing unchanged legacy
 * duplicates do not break unrelated saves).
 */
export function findBarcodeConflict(
  incomingProducts: Product[],
  existingProducts?: Product[],
  units?: Unit[]
): BarcodeConflict | null {
  const unitNameMap = new Map((units || []).map((u) => [u.id, u.name || u.shortName]));
  const prevBarcodeByOwner = new Map<string, string>();
  if (Array.isArray(existingProducts)) {
    for (const prod of existingProducts) {
      for (const v of prod.variants || []) {
        const vBc = String(v.barcode || '').trim().toLowerCase();
        if (vBc) prevBarcodeByOwner.set(`v:${prod.id}:${v.id}`, vBc);
        (v.variantUnits || []).forEach((vu, vuIdx) => {
          if (!vu || vu.isBase) return;
          const vuBc = String(vu.barcode || '').trim().toLowerCase();
          if (vuBc) {
            prevBarcodeByOwner.set(`vu:${prod.id}:${v.id}:${vu.id || vu.unitId || vuIdx}`, vuBc);
          }
        });
      }
    }
  }

  const seen = new Map<
    string,
    { label: string; ownerKey: string; productId: string; variantId: string; unitId?: string; changed: boolean }
  >();

  const checkEntry = (
    rawBarcode: string | null | undefined,
    uniqueOwnerKey: string,
    prevKey: string,
    label: string,
    productId: string,
    variantId: string,
    unitId?: string
  ): BarcodeConflict | null => {
    const clean = String(rawBarcode || '').trim();
    if (!clean) return null;
    const norm = clean.toLowerCase();
    const changed = !Array.isArray(existingProducts) || prevBarcodeByOwner.get(prevKey) !== norm;
    const existing = seen.get(norm);
    if (existing && existing.ownerKey !== uniqueOwnerKey) {
      if (changed || existing.changed) {
        return {
          barcode: clean,
          conflictLabel: existing.label,
          productId: existing.productId,
          variantId: existing.variantId,
          unitId: existing.unitId,
        };
      }
      return null;
    }
    if (!existing) {
      seen.set(norm, { label, ownerKey: uniqueOwnerKey, productId, variantId, unitId, changed });
    }
    return null;
  };

  for (let pIdx = 0; pIdx < incomingProducts.length; pIdx += 1) {
    const prod = incomingProducts[pIdx];
    const variants = prod.variants || [];
    for (let vIdx = 0; vIdx < variants.length; vIdx += 1) {
      const v = variants[vIdx];
      const baseUnitLabel = unitNameMap.get(v.unitId) || v.unitId || 'الأساسية';
      const variantLabel = v.name || 'افتراضي';
      const baseLabel = `${prod.name} / ${variantLabel} / ${baseUnitLabel}`;
      const baseConflict = checkEntry(
        v.barcode,
        `v:${prod.id}:${v.id}:${pIdx}:${vIdx}`,
        `v:${prod.id}:${v.id}`,
        baseLabel,
        prod.id,
        v.id
      );
      if (baseConflict) return baseConflict;

      const vUnits = v.variantUnits || [];
      for (let vuIdx = 0; vuIdx < vUnits.length; vuIdx += 1) {
        const vu = vUnits[vuIdx];
        if (!vu || vu.isBase) continue;
        const unitLabel = unitNameMap.get(vu.unitId) || vu.unitId || `وحدة ${vuIdx + 1}`;
        const vuLabel = `${prod.name} / ${variantLabel} / ${unitLabel}`;
        const vuConflict = checkEntry(
          vu.barcode,
          `vu:${prod.id}:${v.id}:${pIdx}:${vIdx}:${vuIdx}`,
          `vu:${prod.id}:${v.id}:${vu.id || vu.unitId || vuIdx}`,
          vuLabel,
          prod.id,
          v.id,
          vu.unitId
        );
        if (vuConflict) return vuConflict;
      }
    }
  }

  return null;
}


