import assert from 'node:assert/strict';
import type { Product, Unit } from '../src/types/pos';
import { findBarcodeConflict } from '../src/utils/variantUnits';

const units: Unit[] = [
  { id: 'u_carton', tenantId: 't1', name: 'كرتونة', shortName: 'كرتونة' },
  { id: 'u_pack', tenantId: 't1', name: 'باكت', shortName: 'باكت' },
  { id: 'u_bag', tenantId: 't1', name: 'كيس', shortName: 'كيس' },
];

const makeBase = (id: string, name: string, barcode: string): Product => ({
  id,
  tenantId: 't1',
  name,
  categoryId: 'cat_1',
  active: true,
  branchIds: ['br_1'],
  isStockable: true,
  variants: [
    {
      id: `v_${id}`,
      name: 'قياس افتراضي',
      sku: `SKU-${id}`,
      barcode,
      unitId: 'u_carton',
      price: 100,
      cost: 80,
      lowStockThreshold: 2,
      stockByBranch: { br_1: 10 },
    },
  ],
});

// Case 1: variant_units[i].barcode === variant.barcode (same variant) -> conflict
{
  const existing = makeBase('p1', 'ماء معدني', '629100000001');
  const incoming = structuredClone(existing);
  incoming.variants[0].variantUnits = [
    {
      id: 'vu_1',
      variantId: 'v_p1',
      unitId: 'u_pack',
      conversionFactor: 12,
      barcode: '629100000001',
      isBase: false,
      isActive: true,
      sortOrder: 1,
    },
  ];
  const conflict = findBarcodeConflict([incoming], [existing], units);
  assert.ok(conflict, 'Case 1: variant_units[i].barcode = variant.barcode must conflict');
  assert.equal(conflict.barcode, '629100000001');
  console.log('PASS P10-1 Case 1: variant_units[i].barcode vs variant.barcode ->', conflict.conflictLabel);
}

// Case 2: variant_units[i].barcode === variant_units[j].barcode (inside same variant) -> conflict
{
  const existing = makeBase('p1', 'ماء معدني', '629100000001');
  const incoming = structuredClone(existing);
  incoming.variants[0].variantUnits = [
    {
      id: 'vu_1',
      variantId: 'v_p1',
      unitId: 'u_pack',
      conversionFactor: 12,
      barcode: '629100000002',
      isBase: false,
      isActive: true,
      sortOrder: 1,
    },
    {
      id: 'vu_2',
      variantId: 'v_p1',
      unitId: 'u_bag',
      conversionFactor: 24,
      barcode: '629100000002',
      isBase: false,
      isActive: true,
      sortOrder: 2,
    },
  ];
  const conflict = findBarcodeConflict([incoming], [existing], units);
  assert.ok(conflict, 'Case 2: variant_units[i].barcode = variant_units[j].barcode must conflict');
  assert.ok(conflict.conflictLabel.includes('باكت'));
  console.log('PASS P10-1 Case 2: variant_units[i].barcode vs variant_units[j].barcode ->', conflict.conflictLabel);
}

// Case 3: variant_units[i].barcode === another_variant.barcode (across variants/products) -> conflict
{
  const p1 = makeBase('p1', 'ماء معدني', '629100000001');
  const p2 = makeBase('p2', 'عصير برتقال', '629100000099');
  const incomingP1 = structuredClone(p1);
  incomingP1.variants[0].variantUnits = [
    {
      id: 'vu_1',
      variantId: 'v_p1',
      unitId: 'u_pack',
      conversionFactor: 12,
      barcode: '629100000099',
      isBase: false,
      isActive: true,
      sortOrder: 1,
    },
  ];
  const conflict = findBarcodeConflict([incomingP1, p2], [p1, p2], units);
  assert.ok(conflict, 'Case 3: variant_units[i].barcode = another_variant.barcode must conflict');
  assert.equal(conflict.barcode, '629100000099');
  console.log('PASS P10-1 Case 3: variant_units[i].barcode vs another_variant.barcode ->', conflict.conflictLabel);
}

// Case 3b: variant_units across two different variants sharing a unit barcode -> conflict
{
  const p1 = makeBase('p1', 'ماء معدني', '629100000001');
  p1.variants[0].variantUnits = [
    {
      id: 'vu_p1',
      variantId: 'v_p1',
      unitId: 'u_pack',
      conversionFactor: 12,
      barcode: '629100000777',
      isBase: false,
      isActive: true,
      sortOrder: 1,
    },
  ];
  const p2 = makeBase('p2', 'عصير برتقال', '629100000099');
  const incomingP2 = structuredClone(p2);
  incomingP2.variants[0].variantUnits = [
    {
      id: 'vu_p2',
      variantId: 'v_p2',
      unitId: 'u_bag',
      conversionFactor: 24,
      barcode: '629100000777',
      isBase: false,
      isActive: true,
      sortOrder: 1,
    },
  ];
  const conflict = findBarcodeConflict([p1, incomingP2], [p1, p2], units);
  assert.ok(conflict, 'Case 3b: variant_units across two different variants must conflict');
  console.log('PASS P10-1 Case 3b: variant_units cross-variant ->', conflict.conflictLabel);
}

// Case 4: Updating product without changing its own barcode (skip-self) -> null (valid)
{
  const p1 = makeBase('p1', 'ماء معدني', '629100000001');
  p1.variants[0].variantUnits = [
    {
      id: 'vu_1',
      variantId: 'v_p1',
      unitId: 'u_pack',
      conversionFactor: 12,
      barcode: '629100000002',
      isBase: false,
      isActive: true,
      sortOrder: 1,
    },
  ];
  const updatedP1 = structuredClone(p1);
  updatedP1.name = 'ماء معدني نقي';
  updatedP1.variants[0].price = 110;
  const conflict = findBarcodeConflict([updatedP1], [p1], units);
  assert.equal(conflict, null, 'Case 4: Updating product without changing barcode must be allowed (skip-self)');
  console.log('PASS P10-1 Case 4: Updating product without changing barcode -> allowed (null)');
}

console.log('\nALL P10-1 UNIT TESTS PASSED (5/5)');
