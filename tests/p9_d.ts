import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Invoice, InvoiceItem, PaymentMethod, Product, Shift, Unit } from '../src/types/pos';
import { computeAccountingSnapshot } from '../src/utils/accountingEngine';
import {
  BASE_UNIT_CHANGE_WITH_ADDITIONAL_ERROR,
  findBarcodeConflict,
  findBaseUnitConflicts,
  hasAdditionalVariantUnits,
  validateVariantUnits,
} from '../src/utils/variantUnits';

const units: Unit[] = [
  { id: 'u_carton', tenantId: 't1', name: 'كرتونة', shortName: 'كرتونة' },
  { id: 'u_pack', tenantId: 't1', name: 'باكت', shortName: 'باكت' },
  { id: 'u_piece', tenantId: 't1', name: 'حبة', shortName: 'حبة' },
];

const paymentMethods: PaymentMethod[] = [
  {
    id: 'pm_cash',
    tenantId: 't1',
    name: 'نقدي',
    type: 'cash',
    active: true,
    sortOrder: 1,
  },
];

const closedShift: Shift = {
  id: 'sh_1',
  tenantId: 't1',
  branchId: 'br_1',
  userId: 'usr_1',
  userName: 'أحمد',
  openedAt: '2026-01-01T08:00:00.000Z',
  closedAt: '2026-01-01T16:00:00.000Z',
  openingCash: 100,
  closingCash: 225,
  expectedCash: 225,
  totalSales: 125,
  totalReturns: 0,
  totalExpenses: 0,
  invoiceCount: 1,
  status: 'closed',
  events: [],
};

const makeProduct = (id: string, name: string, isStockable: boolean, stockQty: number, barcode: string): Product => ({
  id,
  tenantId: 't1',
  name,
  categoryId: 'cat_1',
  active: true,
  branchIds: ['br_1'],
  isStockable,
  variants: [
    {
      id: `v_${id}`,
      name: 'افتراضي',
      sku: `SKU-${id}`,
      barcode,
      unitId: 'u_carton',
      price: 25,
      cost: 10,
      lowStockThreshold: 2,
      stockByBranch: { br_1: stockQty },
      stockByWarehouse: { wh_1: stockQty },
    },
  ],
});

const makeSaleInvoice = (id: string, items: InvoiceItem[]): Invoice => {
  const subtotal = items.reduce((s, it) => s + it.lineTotal, 0);
  return {
    id,
    uuid: `uuid-inv-${id}`,
    tenantId: 't1',
    branchId: 'br_1',
    shiftId: 'sh_1',
    invoiceNumber: `INV-${id}`,
    createdAt: '2026-01-01T10:00:00.000Z',
    userId: 'usr_1',
    userName: 'أحمد',
    customerId: null,
    customerName: null,
    type: 'sale',
    status: 'completed',
    items,
    subtotal,
    discount: 0,
    tax: 0,
    netTotal: subtotal,
    payments: [{ paymentMethodId: 'pm_cash', methodName: 'نقدي', amount: subtotal }],
    createdOffline: false,
    syncStatus: 'synced',
    deviceId: 'dev_test',
  };
};

// ── Test 1 (N-05): Non-stockable product with cost=10, sell 5 -> COGS=0, inventory=0, grossProfit=netSales
{
  const nonStockProd = makeProduct('p_svc', 'خدمة تركيب', false, 0, '629900000001');
  const inv = makeSaleInvoice('1', [
    {
      productId: nonStockProd.id,
      productName: nonStockProd.name,
      variantId: 'v_p_svc',
      variantName: 'افتراضي',
      unitName: 'كرتونة',
      barcode: '629900000001',
      qty: 5,
      unitPrice: 25,
      cost: 10,
      lineTotal: 125,
      isStockable: false,
    },
  ]);

  const snap = computeAccountingSnapshot({
    branchFilter: 'all',
    shiftClosingMode: 'closed_only',
    invoices: [inv],
    purchases: [],
    expenses: [],
    warehouseInvoices: [],
    accountingVouchers: [],
    paymentMethods,
    suppliers: [],
    products: [nonStockProd],
    shifts: [closedShift],
  });

  assert.equal(snap.netSales, 125, 'netSales should be 125');
  assert.equal(snap.cogs, 0, 'Non-stockable sale must produce COGS = 0');
  assert.equal(snap.grossProfit, snap.netSales, 'Non-stockable grossProfit must equal netSales');
  assert.equal(snap.inventoryCostValue, 0, 'Non-stockable product must NOT appear in inventoryCostValue');
  const cogsLines = snap.generalLedgerLines.filter((l) => l.accountId === 'coa_510101');
  const invCreditLines = snap.generalLedgerLines.filter(
    (l) => l.accountId === 'coa_110401' && l.credit > 0
  );
  assert.equal(cogsLines.length, 0, 'No COGS GL line should be posted for non-stockable product');
  assert.equal(invCreditLines.length, 0, 'No inventory credit GL line should be posted for non-stockable product');
  console.log('PASS 1: N-05 non-stockable sale posts COGS=0, no inventory credit, grossProfit=netSales');
}

// ── Test 2 (N-05): Stockable product with cost=10, sell 5 -> COGS=50, grossProfit=75, inventoryCostValue=100
{
  const stockProd = makeProduct('p_stk', 'شاي أخضر', true, 10, '629900000002');
  const inv = makeSaleInvoice('2', [
    {
      productId: stockProd.id,
      productName: stockProd.name,
      variantId: 'v_p_stk',
      variantName: 'افتراضي',
      unitName: 'كرتونة',
      barcode: '629900000002',
      qty: 5,
      unitPrice: 25,
      cost: 10,
      lineTotal: 125,
      isStockable: true,
    },
  ]);

  const snap = computeAccountingSnapshot({
    branchFilter: 'all',
    shiftClosingMode: 'closed_only',
    invoices: [inv],
    purchases: [],
    expenses: [],
    warehouseInvoices: [],
    accountingVouchers: [],
    paymentMethods,
    suppliers: [],
    products: [stockProd],
    shifts: [closedShift],
  });

  assert.equal(snap.netSales, 125);
  assert.equal(snap.cogs, 50, 'Stockable sale must post COGS = 50');
  assert.equal(snap.grossProfit, 75, 'Stockable grossProfit must be 75');
  assert.equal(snap.inventoryCostValue, 100, 'Stockable inventoryCostValue must be 100');
  console.log('PASS 2: N-05 stockable sale continues posting COGS & inventory normally');
}

// ── Test 3 (N-05): Mixed invoice (stockable + non-stockable) only counts stockable COGS
{
  const stockProd = makeProduct('p_stk', 'شاي أخضر', true, 10, '629900000002');
  const nonStockProd = makeProduct('p_svc', 'خدمة توصيل خاصة', false, 99, '629900000001');
  const inv = makeSaleInvoice('3', [
    {
      productId: stockProd.id,
      productName: stockProd.name,
      variantId: 'v_p_stk',
      variantName: 'افتراضي',
      unitName: 'كرتونة',
      barcode: '629900000002',
      qty: 5,
      unitPrice: 25,
      cost: 10,
      lineTotal: 125,
    },
    {
      productId: nonStockProd.id,
      productName: nonStockProd.name,
      variantId: 'v_p_svc',
      variantName: 'افتراضي',
      unitName: 'كرتونة',
      barcode: '629900000001',
      qty: 5,
      unitPrice: 25,
      cost: 10,
      lineTotal: 125,
      // Intentionally omit snapshot to test fallback via productStockableMap
    },
  ]);

  const snap = computeAccountingSnapshot({
    branchFilter: 'all',
    shiftClosingMode: 'closed_only',
    invoices: [inv],
    purchases: [],
    expenses: [],
    warehouseInvoices: [],
    accountingVouchers: [],
    paymentMethods,
    suppliers: [],
    products: [stockProd, nonStockProd],
    shifts: [closedShift],
  });

  assert.equal(snap.netSales, 250);
  assert.equal(snap.cogs, 50, 'Only stockable item should contribute to COGS even without item snapshot');
  assert.equal(snap.grossProfit, 200);
  assert.equal(snap.inventoryCostValue, 100, 'Non-stockable stock qty must be ignored in inventoryCostValue');
  console.log('PASS 3: N-05 mixed invoice & productStockableMap fallback work correctly');
}

// ── Test 4 (N-02): validateVariantUnits rejects non-base row matching base unitId
{
  const res = validateVariantUnits(
    { id: 'v1', unitId: 'u_pack', barcode: '111' },
    [
      {
        id: 'vu_extra',
        variantId: 'v1',
        unitId: 'u_pack',
        conversionFactor: 12,
        isBase: false,
        isActive: true,
        sortOrder: 1,
      },
    ]
  );
  assert.equal(res.valid, false, 'validateVariantUnits must reject non-base row matching base unitId');
  assert.ok(res.error && res.error.includes('الوحدة الأساسية'), 'Error should explain base unit conflict');
  console.log('PASS 4: N-02 validateVariantUnits rejects non-base row matching base unitId');
}

// ── Test 5 (N-02): hasAdditionalVariantUnits & findBaseUnitConflicts
{
  const existing = makeProduct('p_mu', 'عصير مانجو', true, 10, '629100001111');
  existing.variants[0].variantUnits = [
    {
      id: 'vu_base',
      variantId: 'v_p_mu',
      unitId: 'u_carton',
      conversionFactor: 1,
      isBase: true,
      isActive: true,
      sortOrder: 0,
    },
    {
      id: 'vu_pack',
      variantId: 'v_p_mu',
      unitId: 'u_pack',
      conversionFactor: 12,
      barcode: '629100001112',
      isBase: false,
      isActive: true,
      sortOrder: 1,
    },
  ];
  assert.equal(hasAdditionalVariantUnits(existing.variants[0]), true);

  const incomingWithUnits: Product = structuredClone(existing);
  incomingWithUnits.variants[0].unitId = 'u_piece';
  const conflictsKept = findBaseUnitConflicts([existing], [incomingWithUnits]);
  assert.equal(conflictsKept.length, 1);
  assert.equal(conflictsKept[0].incomingExplicitlyCleared, false);

  const incomingCleared: Product = structuredClone(existing);
  incomingCleared.variants[0].unitId = 'u_piece';
  incomingCleared.variants[0].variantUnits = [];
  const conflictsCleared = findBaseUnitConflicts([existing], [incomingCleared]);
  assert.equal(conflictsCleared.length, 1);
  assert.equal(conflictsCleared[0].incomingExplicitlyCleared, true);

  assert.ok(BASE_UNIT_CHANGE_WITH_ADDITIONAL_ERROR.includes('forceDeleteUnits=true'));
  console.log('PASS 5: N-02 hasAdditionalVariantUnits & findBaseUnitConflicts detect kept vs cleared units');
}

// ── Test 6 (N-04): findBarcodeConflict across variants & variantUnits
{
  const p1 = makeProduct('p1', 'منتج أول', true, 5, '629555000001');
  p1.variants[0].variantUnits = [
    {
      id: 'vu_1',
      variantId: 'v_p1',
      unitId: 'u_pack',
      conversionFactor: 12,
      barcode: '629555000002',
      isBase: false,
      isActive: true,
      sortOrder: 1,
    },
  ];
  const p2 = makeProduct('p2', 'منتج ثاني', true, 5, '629555000002');

  const conflict = findBarcodeConflict([p1, p2], [p1], units);
  assert.ok(conflict, 'Should detect duplicate barcode between p1 variantUnit and p2 variant.barcode');
  assert.equal(conflict.barcode, '629555000002');
  assert.ok(conflict.conflictLabel.includes('منتج أول'), `Unexpected label: ${conflict.conflictLabel}`);
  assert.ok(conflict.conflictLabel.includes('باكت'), `Label should include unit name: ${conflict.conflictLabel}`);

  // Legacy unchanged duplicates must NOT fail when existingProducts already had them
  const legacyNoFail = findBarcodeConflict([p1, p2], [p1, p2], units);
  assert.equal(legacyNoFail, null, 'Unchanged legacy duplicates should not block unrelated saves');

  console.log('PASS 6: N-04 findBarcodeConflict catches cross-variant & variantUnit duplicates while preserving legacy saves');
}

// ── Test 7: Static UI guards (exact Arabic strings, no window.confirm)
{
  const catalogSrc = fs.readFileSync(path.resolve('src/components/CatalogAdminView.tsx'), 'utf8');
  const reportsSrc = fs.readFileSync(path.resolve('src/components/ReportsView.tsx'), 'utf8');

  assert.ok(
    catalogSrc.includes('تكلفة المنتج غير المخزني لا تُستخدم في المخزون. تستخدم فقط لحساب الربح الإجمالي.'),
    'CatalogAdminView must show exact non-stockable cost tooltip/hint'
  );
  assert.ok(
    catalogSrc.includes('يوجد وحدات إضافية مرتبطة بهذا التباين. تغيير الوحدة الأساسية سيحذفها. هل تريد المتابعة؟'),
    'CatalogAdminView must contain exact base-unit change modal prompt'
  );
  assert.ok(
    catalogSrc.includes('حذف الوحدات الإضافية والمتابعة'),
    'CatalogAdminView modal must include confirm button label'
  );
  assert.ok(!catalogSrc.includes('window.confirm('), 'CatalogAdminView must not use window.confirm');
  assert.ok(reportsSrc.includes('stockableMap'), 'ReportsView must filter non-stockable items from COGS');

  console.log('PASS 7: UI tooltip, confirmation modal, no window.confirm, and ReportsView COGS exclusion verified');
}

console.log('\nALL P9-D TESTS PASSED (7/7)');
