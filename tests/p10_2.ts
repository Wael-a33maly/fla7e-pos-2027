import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { LabelTemplate, Product, ProductVariant, Tenant, Unit, VariantUnit } from '../src/types/pos';
import {
  generateEPL,
  generateEscPos,
  generateTSPL,
  generateZPL,
  LabelDataContext,
  resolveBarcodeValue,
  resolveEffectiveLabelBarcode,
  resolveEffectiveLabelPrice,
  resolveElementText,
} from '../src/services/printEngine';
import { getEffectiveVariantUnits, resolveVariantUnitPrice } from '../src/utils/variantUnits';
import { INITIAL_SEED } from '../src/data/seedData';

const makeTenant = (enableMultiUnit: boolean, decimals: 2 | 3 = 2): Tenant => ({
  ...structuredClone(INITIAL_SEED.tenants[0]),
  id: 't_p10',
  name: 'شركة الميزان',
  settings: {
    ...structuredClone(INITIAL_SEED.tenants[0].settings),
    currency: 'د.ك',
    decimals,
    enableMultiUnit,
  },
});

const units: Unit[] = [
  { id: 'u_carton', tenantId: 't_p10', name: 'كرتونة', shortName: 'كرتونة' },
  { id: 'u_pack', tenantId: 't_p10', name: 'باكت', shortName: 'باكت' },
];

const packetVu: VariantUnit = {
  id: 'vu_pack',
  variantId: 'v_tea',
  unitId: 'u_pack',
  conversionFactor: 12,
  priceOverride: 1.0,
  barcode: '123',
  isBase: false,
  isActive: true,
  sortOrder: 1,
};

const teaVariant: ProductVariant = {
  id: 'v_tea',
  name: 'أحمر فاخر',
  sku: 'TEA-100',
  barcode: '999000',
  unitId: 'u_carton',
  price: 10.0,
  cost: 7.0,
  lowStockThreshold: 2,
  stockByBranch: { br_1: 10 },
  variantUnits: [
    {
      id: 'vu_base',
      variantId: 'v_tea',
      unitId: 'u_carton',
      conversionFactor: 1,
      isBase: true,
      isActive: true,
      sortOrder: 0,
    },
    packetVu,
  ],
};

const teaProduct: Product = {
  id: 'p_tea',
  tenantId: 't_p10',
  name: 'شاي سيلاني',
  categoryId: 'cat_1',
  active: true,
  branchIds: ['br_1'],
  isStockable: true,
  variants: [teaVariant],
};

const template38x25Cols2: LabelTemplate = {
  id: 'tpl_38_2',
  tenantId: 't_p10',
  name: 'ملصق 38×25 عمودين',
  widthMm: 38,
  heightMm: 25,
  columns: 2,
  rows: 1,
  gapXMm: 2,
  gapYMm: 2,
  dpi: 203,
  isDefault: true,
  branchId: 'all',
  categoryId: 'all',
  elements: [
    {
      id: 'el_name',
      label: 'اسم المنتج',
      type: 'dynamic_field',
      dynamicField: 'product_name',
      xMm: 1.5,
      yMm: 1.5,
      wMm: 35,
      hMm: 5,
      fontFamily: 'Cairo',
      fontSizePt: 8,
      fontWeight: 'bold',
      color: '#0f172a',
      align: 'center',
      rotation: 0,
    },
    {
      id: 'el_bc',
      label: 'الباركود',
      type: 'barcode',
      dynamicField: 'barcode',
      barcodeFormat: 'CODE128',
      xMm: 2,
      yMm: 7,
      wMm: 34,
      hMm: 11,
      fontFamily: 'IBM Plex Mono',
      fontSizePt: 7,
      fontWeight: 'normal',
      color: '#0f172a',
      align: 'center',
      rotation: 0,
    },
    {
      id: 'el_price',
      label: 'السعر',
      type: 'dynamic_field',
      dynamicField: 'price',
      xMm: 1.5,
      yMm: 19,
      wMm: 35,
      hMm: 4.5,
      fontFamily: 'Cairo',
      fontSizePt: 9,
      fontWeight: 'bold',
      color: '#0f172a',
      align: 'center',
      rotation: 0,
    },
  ],
};

// ── Test 1: enableMultiUnit=true + packet ("باكت", barcode="123", priceOverride=1.0) -> barcode "123" & price "1.0"
{
  const tenantOn = makeTenant(true, 2);
  const ctxPacket: LabelDataContext = {
    tenant: tenantOn,
    branchName: 'الفرع الرئيسي',
    categoryName: 'مشروبات',
    product: teaProduct,
    variant: teaVariant,
    unit: units[1],
    variantUnit: packetVu,
    unitName: 'باكت',
    unitPrice: resolveVariantUnitPrice(teaVariant, packetVu, 2),
    unitBarcode: packetVu.barcode || undefined,
  };

  assert.equal(resolveEffectiveLabelBarcode(ctxPacket), '123');
  assert.equal(resolveEffectiveLabelPrice(ctxPacket), 1.0);
  assert.equal(resolveBarcodeValue(template38x25Cols2.elements[1], ctxPacket), '123');
  assert.equal(resolveElementText(template38x25Cols2.elements[2], ctxPacket), '1.00 د.ك');

  // Optional unit_name / unit_price / unit_barcode fields also resolve cleanly when added by user
  assert.equal(
    resolveElementText(
      { ...template38x25Cols2.elements[0], dynamicField: 'unit_name' },
      ctxPacket
    ),
    'باكت'
  );
  assert.equal(
    resolveElementText(
      { ...template38x25Cols2.elements[2], dynamicField: 'unit_price' },
      ctxPacket
    ),
    '1.00 د.ك'
  );
  assert.equal(
    resolveElementText(
      { ...template38x25Cols2.elements[1], type: 'dynamic_field', dynamicField: 'unit_barcode' },
      ctxPacket
    ),
    '123'
  );
  console.log('PASS 1: enableMultiUnit=true resolves packet barcode="123", price="1.0", and optional unit_* fields');
}

// ── Test 2: enableMultiUnit=true + variant WITHOUT variant_units -> dropdown options = base only
{
  const tenantOn = makeTenant(true, 3);
  const baseOnlyVariant: ProductVariant = {
    ...structuredClone(teaVariant),
    id: 'v_plain',
    variantUnits: undefined,
  };
  const opts = getEffectiveVariantUnits(baseOnlyVariant, tenantOn.settings);
  assert.equal(opts.length, 1, 'Variant without variantUnits must yield base option only');
  assert.equal(opts[0].isBase, true);
  assert.equal(opts[0].unitId, 'u_carton');
  console.log('PASS 2: enableMultiUnit=true with no variantUnits yields base option only');
}

// ── Test 3: enableMultiUnit=false -> ignores variantUnit & keeps base barcode/price 100%
{
  const tenantOff = makeTenant(false, 2);
  const ctxLegacy: LabelDataContext = {
    tenant: tenantOff,
    branchName: 'الفرع الرئيسي',
    categoryName: 'مشروبات',
    product: teaProduct,
    variant: teaVariant,
    // Even if variantUnit were passed, enableMultiUnit=false MUST enforce base unit values
    variantUnit: packetVu,
    unitName: 'باكت',
    unitPrice: 1.0,
    unitBarcode: '123',
  };
  assert.equal(resolveEffectiveLabelBarcode(ctxLegacy), '999000');
  assert.equal(resolveEffectiveLabelPrice(ctxLegacy), 10.0);
  assert.equal(resolveBarcodeValue(template38x25Cols2.elements[1], ctxLegacy), '999000');
  assert.equal(resolveElementText(template38x25Cols2.elements[2], ctxLegacy), '10.00 د.ك');
  console.log('PASS 3: enableMultiUnit=false enforces base variant barcode & price (100% legacy compatible)');
}

// ── Test 4: ZPL / TSPL / EPL / ESC-POS all emit ^BC & selected unit barcode "123"
{
  const tenantOn = makeTenant(true, 2);
  const ctxPacket: LabelDataContext = {
    tenant: tenantOn,
    branchName: 'الفرع الرئيسي',
    categoryName: 'مشروبات',
    product: teaProduct,
    variant: teaVariant,
    unit: units[1],
    variantUnit: packetVu,
    unitName: 'باكت',
  };

  const zpl = generateZPL(template38x25Cols2, [{ ctx: ctxPacket, copies: 2 }], { multiColumn: true });
  assert.ok(zpl.includes('^BC') && zpl.includes('^FD123^FS'), 'ZPL must emit ^BC with unit barcode 123');
  assert.ok(!zpl.includes('^FD999000^FS'), 'ZPL must not emit base barcode 999000 when packet selected');
  assert.ok(zpl.includes('^FD1.00 د.ك^FS'), 'ZPL must include computed/overridden packet price');

  const tspl = generateTSPL(template38x25Cols2, [{ ctx: ctxPacket, copies: 2 }], { multiColumn: true });
  assert.ok(tspl.includes('BARCODE') && tspl.includes('"123"'), 'TSPL must include unit barcode 123');

  const epl = generateEPL(template38x25Cols2, [{ ctx: ctxPacket, copies: 1 }]);
  assert.ok(epl.includes('"123"'), 'EPL must include unit barcode 123');

  const escpos = generateEscPos(template38x25Cols2, [{ ctx: ctxPacket, copies: 1 }]);
  assert.ok(escpos.includes('123') && escpos.includes('1.00 د.ك'), 'ESC/POS must include unit barcode & price');

  // Also test computed price (priceOverride = null -> 10 / 4 = 2.5)
  const computedVu: VariantUnit = { ...packetVu, priceOverride: null, conversionFactor: 4, barcode: '456' };
  const ctxComputed: LabelDataContext = {
    ...ctxPacket,
    variantUnit: computedVu,
  };
  assert.equal(resolveEffectiveLabelPrice(ctxComputed), 2.5);
  assert.equal(resolveEffectiveLabelBarcode(ctxComputed), '456');
  console.log('PASS 4: ZPL (^BC), TSPL, EPL, ESC/POS & 2-col 38x25mm multi-column emit unit barcode & price');
}

// ── Test 5: Multi-column 38x25mm (2 columns) + additional unit preserves roll_multi layout
{
  const tenantOn = makeTenant(true, 2);
  const ctxPacket: LabelDataContext = {
    tenant: tenantOn,
    branchName: 'الفرع الرئيسي',
    categoryName: 'مشروبات',
    product: teaProduct,
    variant: teaVariant,
    unit: units[1],
    variantUnit: packetVu,
  };
  // 2 copies on 2-col template -> single physical row with 2 slots across 2*38+2 = 78mm width
  const zpl2Col = generateZPL(template38x25Cols2, [{ ctx: ctxPacket, copies: 2 }], { multiColumn: true });
  const expectedPw = Math.round(((2 * 38 + 2) / 25.4) * 203);
  assert.ok(zpl2Col.includes(`^PW${expectedPw}`), `2-col 38x25mm ZPL width should match ^PW${expectedPw}`);
  const fdMatches = zpl2Col.match(/\^FD123\^FS/g) || [];
  assert.equal(fdMatches.length, 2, '2-column row must render both column barcodes');
  console.log('PASS 5: 38x25mm 2-column layout prints additional unit cleanly across both columns');
}

// ── Test 6: Default templates DO NOT contain unit_* fields unless user adds them, and UI guards hold
{
  const defaultUnitFields = INITIAL_SEED.labelTemplates.flatMap((tpl) =>
    tpl.elements.filter((el) =>
      el.dynamicField === 'unit_name' ||
      el.dynamicField === 'unit_price' ||
      el.dynamicField === 'unit_barcode'
    )
  );
  assert.equal(defaultUnitFields.length, 0, 'Default templates must NOT include unit_* fields automatically');

  const designerSrc = fs.readFileSync(path.resolve('src/components/LabelDesignerView.tsx'), 'utf8');
  const purchaseModalSrc = fs.readFileSync(
    path.resolve('src/components/purchases/PurchaseLabelsPrintModal.tsx'),
    'utf8'
  );
  assert.ok(
    designerSrc.includes('{multiUnitOn && ('),
    'LabelDesignerView must gate unit_* palette fields & dropdown on enableMultiUnit'
  );
  assert.ok(
    designerSrc.includes('logPrintJob') && designerSrc.includes('unitId: additionalUnitIds[0]'),
    'LabelDesignerView must record unitId on print_jobs when printing additional unit'
  );
  assert.ok(
    purchaseModalSrc.includes('purchase-label-unit-select-') &&
      purchaseModalSrc.includes('unitId: additionalUnitIds[0]'),
    'PurchaseLabelsPrintModal must expose unit selector and log unitId on print_jobs'
  );
  console.log('PASS 6: Default templates clean of unit_* fields, optional UI gated by enableMultiUnit, print_jobs logs unitId');
}

console.log('\nALL P10-2 TESTS PASSED (6/6)');
