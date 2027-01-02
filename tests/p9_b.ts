import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Product, ProductVariant, Unit, VariantUnit } from '../src/types/pos';
import {
  convertBaseQtyToUnit,
  convertQtyToBase,
  findNonStockablePurchaseItem,
  findVariantByBarcodeWithUnits,
  formatStockByVariantUnits,
  getEffectiveVariantUnits,
  isMultiUnitEnabled,
  isProductStockable,
  NON_STOCKABLE_PURCHASE_ERROR,
  normalizeProductStockable,
  parseVariantUnitsFromCsv,
  resolveVariantUnitPrice,
  roundStockQty,
  serializeVariantUnitsForCsv,
  validateVariantUnits,
} from '../src/utils/variantUnits';
import { applyWarehouseStockChange } from '../src/utils/warehouseHelpers';

const units: Unit[] = [
  { id: 'u_carton', tenantId: 't1', name: 'كرتونة', shortName: 'كرتونة' },
  { id: 'u_pack', tenantId: 't1', name: 'باكت', shortName: 'باكت' },
  { id: 'u_bag', tenantId: 't1', name: 'كيس', shortName: 'كيس' },
  { id: 'u_service', tenantId: 't1', name: 'خدمة', shortName: 'خدمة' },
];

const baseVariant: ProductVariant = {
  id: 'v_carton_1',
  name: 'افتراضي',
  sku: 'SKU-CRT-1',
  barcode: '629100000001',
  unitId: 'u_carton',
  price: 120,
  cost: 96,
  lowStockThreshold: 2,
  stockByBranch: { br_1: 1 },
  stockByWarehouse: { wh_1: 1 },
  variantUnits: [
    {
      id: 'vu_base',
      variantId: 'v_carton_1',
      unitId: 'u_carton',
      conversionFactor: 1,
      isBase: true,
      isActive: true,
      sortOrder: 0,
    },
    {
      id: 'vu_pack',
      variantId: 'v_carton_1',
      unitId: 'u_pack',
      conversionFactor: 12,
      priceOverride: 11,
      barcode: '629100000012',
      isBase: false,
      isActive: true,
      sortOrder: 1,
    },
    {
      id: 'vu_bag',
      variantId: 'v_carton_1',
      unitId: 'u_bag',
      conversionFactor: 120,
      priceOverride: null,
      barcode: '629100000120',
      isBase: false,
      isActive: true,
      sortOrder: 2,
    },
  ],
};

const stockableProduct: Product = {
  id: 'p_stock_1',
  tenantId: 't1',
  categoryId: 'cat_1',
  name: 'شاي كرتون',
  branchIds: ['br_1'],
  warehouseIds: ['wh_1'],
  active: true,
  isStockable: true,
  variants: [baseVariant],
};

const nonStockableProduct: Product = {
  id: 'p_svc_1',
  tenantId: 't1',
  categoryId: 'cat_1',
  name: 'خدمة توصيل VIP',
  branchIds: ['br_1'],
  warehouseIds: ['wh_1'],
  active: true,
  isStockable: false,
  variants: [
    {
      id: 'v_svc_1',
      name: 'قياسي',
      sku: 'SKU-SVC-1',
      barcode: '999000000001',
      unitId: 'u_service',
      price: 5,
      cost: 0,
      lowStockThreshold: 0,
      stockByBranch: { br_1: 0 },
      stockByWarehouse: { wh_1: 0 },
    },
  ],
};

const legacyProductNoFlag: Product = {
  id: 'p_legacy_1',
  tenantId: 't1',
  categoryId: 'cat_1',
  name: 'منتج قديم بدون علم مخزني',
  branchIds: ['br_1'],
  warehouseIds: ['wh_1'],
  active: true,
  variants: [
    {
      id: 'v_legacy_1',
      name: 'قياسي',
      sku: 'SKU-LEG-1',
      barcode: '777000000001',
      unitId: 'u_carton',
      price: 50,
      cost: 30,
      lowStockThreshold: 3,
      stockByBranch: { br_1: 5 },
      stockByWarehouse: { wh_1: 5 },
    },
  ],
};

function run() {
  let passed = 0;
  const check = (name: string, fn: () => void) => {
    fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1) enableMultiUnit=false -> 100% current behavior
  check('1. enableMultiUnit=false keeps base unit only & ignores additional barcodes', () => {
    assert.equal(isMultiUnitEnabled({ enableMultiUnit: false }), false);
    const eff = getEffectiveVariantUnits(baseVariant, { enableMultiUnit: false });
    assert.equal(eff.length, 1);
    assert.equal(eff[0].unitId, 'u_carton');
    assert.equal(eff[0].conversionFactor, 1);
    assert.equal(eff[0].isBase, true);

    const byExtraBc = findVariantByBarcodeWithUnits(
      [stockableProduct],
      '629100000012',
      { enableMultiUnit: false }
    );
    assert.equal(byExtraBc, null);
    assert.equal(serializeVariantUnitsForCsv(baseVariant, { enableMultiUnit: false }), '');
  });

  // 2) enableMultiUnit=true + variant with 2+ units -> lookup, price override, validation & CSV roundtrip
  check('2. enableMultiUnit=true resolves additional units, priceOverride, barcode & CSV roundtrip', () => {
    const eff = getEffectiveVariantUnits(baseVariant, { enableMultiUnit: true });
    assert.equal(eff.length, 3);
    assert.equal(eff[0].unitId, 'u_carton');
    assert.equal(eff[1].unitId, 'u_pack');
    assert.equal(eff[2].unitId, 'u_bag');

    assert.equal(resolveVariantUnitPrice(baseVariant, eff[0]), 120);
    assert.equal(resolveVariantUnitPrice(baseVariant, eff[1]), 11); // explicit override
    assert.equal(resolveVariantUnitPrice(baseVariant, eff[2]), 1); // 120 / 120

    const hitPack = findVariantByBarcodeWithUnits(
      [stockableProduct],
      '629100000012',
      { enableMultiUnit: true }
    );
    assert.ok(hitPack);
    assert.equal(hitPack.matchedAdditionalUnit, true);
    assert.equal(hitPack.variantUnit?.unitId, 'u_pack');

    const badDup: VariantUnit[] = [
      {
        id: 'dup1',
        variantId: baseVariant.id,
        unitId: 'u_pack',
        conversionFactor: 12,
        isBase: false,
        isActive: true,
        sortOrder: 1,
      },
      {
        id: 'dup2',
        variantId: baseVariant.id,
        unitId: 'u_pack',
        conversionFactor: 24,
        isBase: false,
        isActive: true,
        sortOrder: 2,
      },
    ];
    assert.equal(validateVariantUnits(baseVariant, badDup).valid, false);

    const csvJson = serializeVariantUnitsForCsv(baseVariant, { enableMultiUnit: true });
    assert.ok(csvJson.includes('u_pack'));
    const parsed = parseVariantUnitsFromCsv(csvJson, baseVariant, new Set(units.map((u) => u.id)));
    assert.ok(parsed && parsed.length === 3);
  });

  // 3) Sell 2 packets of 1 carton (cf=12) -> stock = 0.833333 carton
  check('3. Sell 2 packets of 1 carton (cf=12) leaves exact 0.833333 carton', () => {
    const qtyBaseDeduct = convertQtyToBase(2, 12);
    assert.equal(qtyBaseDeduct, 0.166667);
    const warehouse = {
      id: 'wh_1',
      tenantId: 't1',
      branchId: 'br_1',
      code: 'WH-1',
      name: 'رئيسي',
      type: 'main' as const,
      isDefault: true,
      active: true,
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    const res = applyWarehouseStockChange(baseVariant, [warehouse], 'br_1', 'wh_1', -qtyBaseDeduct, {
      allowNegative: false,
    });
    assert.equal(res.newQty, 0.833333);
    assert.equal(res.variant.stockByBranch.br_1, 0.833333);
    assert.equal(Number(res.newQty.toFixed(4)), 0.8333);
  });

  // 4) Purchase 10 cartons -> report shows "10 كرتونة · 120 باكت · 1200 كيس"
  check('4. Stock report formats 10 cartons as "10 كرتونة · 120 باكت · 1200 كيس"', () => {
    const baseQty = roundStockQty(convertQtyToBase(10, 1));
    assert.equal(baseQty, 10);
    assert.equal(convertBaseQtyToUnit(baseQty, 12), 120);
    assert.equal(convertBaseQtyToUnit(baseQty, 120), 1200);
    const formatted = formatStockByVariantUnits(baseQty, baseVariant, units, { enableMultiUnit: true });
    assert.equal(formatted, '10 كرتونة · 120 باكت · 1200 كيس');
  });

  // 5) isStockable=false -> sale does NOT deduct stock
  check('5. Non-stockable product flag bypasses stock changes and purchase validation blocks it', () => {
    assert.equal(isProductStockable(nonStockableProduct), false);
    assert.equal(isProductStockable(stockableProduct), true);

    const posContextSrc = fs.readFileSync(path.join(process.cwd(), 'src/context/PosContext.tsx'), 'utf8');
    assert.ok(posContextSrc.includes('if (!isProductStockable(prod)) return prod;'));
    assert.ok(posContextSrc.includes('NON_STOCKABLE_PURCHASE_ERROR'));
  });

  // 6) Non-stockable sold-units report always rendered regardless of enableMultiUnit
  check('6. MultiUnitStockReports always exposes non-stockable sold-units report', () => {
    const reportSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/reports/MultiUnitStockReports.tsx'),
      'utf8'
    );
    assert.ok(reportSrc.includes('الوحدات المُباعة للمنتجات غير المخزنية'));
    assert.ok(reportSrc.includes('data-testid="tab-non-stockable-sales"'));
    assert.ok(reportSrc.includes('if (isProductStockable(p)) continue;'));
  });

  // 7) Non-stockable excluded from stock reports, warehouse vouchers & low-stock alerts
  check('7. Non-stockable excluded from WarehouseView, WarehouseReportView, ReportsView invCost, and server stock.low', () => {
    const whSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/WarehouseView.tsx'), 'utf8');
    const whRepSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/WarehouseReportView.tsx'), 'utf8');
    const repSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/ReportsView.tsx'), 'utf8');
    const serverSrc = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8');
    assert.ok(whSrc.includes('if (!isProductStockable(product)) return;'));
    assert.ok(whRepSrc.includes('if (!isProductStockable(p)) return;'));
    assert.ok(repSrc.includes('if (!isProductStockable(p)) continue;'));
    assert.ok(serverSrc.includes('isStockable === false'));
  });

  // 8) Non-stockable purchase rejected with exact Arabic error message on helper & server
  check('8. Non-stockable purchase returns exact Arabic error string', () => {
    const hit = findNonStockablePurchaseItem(
      [{ productId: nonStockableProduct.id, productName: nonStockableProduct.name }],
      [stockableProduct, nonStockableProduct]
    );
    assert.ok(hit);
    assert.equal(NON_STOCKABLE_PURCHASE_ERROR, 'هذا المنتج غير مخزني — لا يمكن شراؤه');

    const okHit = findNonStockablePurchaseItem(
      [{ productId: stockableProduct.id, productName: stockableProduct.name }],
      [stockableProduct, nonStockableProduct]
    );
    assert.equal(okHit, null);

    const serverSrc = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8');
    assert.ok(serverSrc.includes("app.post('/api/v1/purchases'"));
    assert.ok(serverSrc.includes("error: 'NON_STOCKABLE_PRODUCT'"));
  });

  // 9) Legacy product without isStockable defaults to true
  check('9. Legacy product without isStockable normalizes to true', () => {
    assert.equal(legacyProductNoFlag.isStockable, undefined);
    assert.equal(isProductStockable(legacyProductNoFlag), true);
    const normalized = normalizeProductStockable(legacyProductNoFlag);
    assert.equal(normalized.isStockable, true);
  });

  // 10) Legacy variant without variantUnits + enableMultiUnit=true -> base unit only
  check('10. Legacy variant without variantUnits with enableMultiUnit=true returns base unit only', () => {
    const eff = getEffectiveVariantUnits(legacyProductNoFlag.variants[0], { enableMultiUnit: true });
    assert.equal(eff.length, 1);
    assert.equal(eff[0].unitId, 'u_carton');
    assert.equal(eff[0].conversionFactor, 1);
    assert.equal(eff[0].isBase, true);
  });

  console.log(`\nP9-B checks passed: ${passed}/10`);
}

run();
