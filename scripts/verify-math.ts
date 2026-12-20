import assert from 'node:assert/strict';
import {
  getBestDiscountForProduct,
  isOfferActiveNow,
  isOnlineInvoicePaid,
  isOrderAlertAudioReady,
  isProductVisibleInStoreBranch,
  sanitizeSocialUrl,
  sanitizeWhatsAppDigits,
  validateCouponCode,
} from '../src/utils/storeHelpers';
import {
  applyWarehouseStockChange,
  getVariantWarehouseStock,
  roundQty,
} from '../src/utils/warehouseHelpers';
import {
  buildScopedStorageKey,
  readStorageJson,
  readStorageString,
} from '../src/utils/storage';
import {
  classifyPaymentMethodType,
  computeAccountingSnapshot,
  mergeChartOfAccounts,
} from '../src/utils/accountingEngine';
import {
  computeTrendPercent,
  evaluateSafeArithmetic,
  getNextSequentialInvoiceNumber,
} from '../src/utils/safeMath';
import { INITIAL_SEED } from '../src/data/seedData';
import type { Product, ProductVariant, StoreCoupon, StoreOffer, Warehouse } from '../src/types/pos';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

const NOW = new Date('2026-06-15T12:00:00Z').getTime();

const baseCoupon: StoreCoupon = {
  id: 'c1',
  tenantId: 't1',
  code: 'SAVE10',
  title: 'خصم 10%',
  discountType: 'percent',
  value: 10,
  minOrderAmount: 20,
  maxDiscountAmount: 5,
  maxUses: 10,
  usedCount: 2,
  active: true,
  createdAt: '2026-01-01T00:00:00Z',
};

test('validateCouponCode: percent with cap', () => {
  const r = validateCouponCode(baseCoupon, 100, NOW);
  assert.equal(r.valid, true);
  assert.equal(r.discount, 5); // 10% of 100 = 10, capped at 5
});

test('validateCouponCode: below minOrderAmount rejected', () => {
  const r = validateCouponCode(baseCoupon, 15, NOW);
  assert.equal(r.valid, false);
  assert.equal(r.discount, 0);
});

test('validateCouponCode: fixed discount clamped to subtotal', () => {
  const r = validateCouponCode({ ...baseCoupon, discountType: 'fixed', value: 50, minOrderAmount: 0, maxDiscountAmount: undefined }, 12.5, NOW);
  assert.equal(r.valid, true);
  assert.equal(r.discount, 12.5);
});

test('validateCouponCode: expired, scheduled, maxUses, inactive', () => {
  assert.equal(validateCouponCode({ ...baseCoupon, active: false }, 50, NOW).valid, false);
  assert.equal(validateCouponCode({ ...baseCoupon, endsAt: '2026-06-01' }, 50, NOW).valid, false);
  assert.equal(validateCouponCode({ ...baseCoupon, startsAt: '2026-07-01' }, 50, NOW).valid, false);
  assert.equal(validateCouponCode({ ...baseCoupon, usedCount: 10 }, 50, NOW).valid, false);
});

const sampleProduct = {
  id: 'p1',
  tenantId: 't1',
  categoryId: 'cat1',
  active: true,
  showInStore: true,
  branchIds: ['b1', 'b2'],
  storeBranchIds: ['b1'],
  variants: [],
} as unknown as Product;

test('isProductVisibleInStoreBranch respects showInStore and storeBranchIds', () => {
  assert.equal(isProductVisibleInStoreBranch(sampleProduct, 'b1'), true);
  assert.equal(isProductVisibleInStoreBranch(sampleProduct, 'b2'), false);
  assert.equal(isProductVisibleInStoreBranch({ ...sampleProduct, showInStore: false }, 'b1'), false);
  assert.equal(isProductVisibleInStoreBranch({ ...sampleProduct, storeBranchIds: [] }, 'b2'), true);
});

test('isOfferActiveNow checks active flag and branch scope', () => {
  const offer: StoreOffer = {
    id: 'o1',
    tenantId: 't1',
    title: 'عرض صيفي',
    description: 'خصم موسمي',
    type: 'discount',
    discountType: 'percent',
    discountValue: 15,
    branchIds: ['b1'],
    productIds: ['p1'],
    showInStore: true,
    showInPos: false,
    active: true,
    startsAt: '2026-06-01',
    endsAt: '2026-06-30',
    createdAt: '2026-01-01T00:00:00Z',
  };
  assert.equal(isOfferActiveNow(offer, 'b1', NOW), true);
  assert.equal(isOfferActiveNow(offer, 'b2', NOW), false);
  assert.equal(isOfferActiveNow({ ...offer, active: false }, 'b1', NOW), false);
});

test('getBestDiscountForProduct selects highest discount amount', () => {
  const offers: StoreOffer[] = [
    {
      id: 'o_pct',
      tenantId: 't1',
      title: '10%',
      description: '',
      type: 'discount',
      discountType: 'percent',
      discountValue: 10,
      branchIds: ['b1'],
      productIds: ['p1'],
      showInStore: true,
      showInPos: false,
      active: true,
      createdAt: '2026-01-01T00:00:00Z',
    },
    {
      id: 'o_fix',
      tenantId: 't1',
      title: '3 ثابت',
      description: '',
      type: 'discount',
      discountType: 'fixed',
      discountValue: 3,
      branchIds: ['b1'],
      productIds: ['p1'],
      showInStore: true,
      showInPos: false,
      active: true,
      createdAt: '2026-01-01T00:00:00Z',
    },
  ];
  const best = getBestDiscountForProduct(sampleProduct, 20, offers, 'b1');
  assert.ok(best);
  assert.equal(best.offer.id, 'o_fix');
  assert.equal(best.discountAmount, 3);
  assert.equal(best.discountedPrice, 17);
});

test('isOnlineInvoicePaid invariant (deferred online orders excluded until paid)', () => {
  assert.equal(isOnlineInvoicePaid({ isOnlineOrder: true, onlinePaymentStatus: 'pending' }), false);
  assert.equal(isOnlineInvoicePaid({ isOnlineOrder: true, onlinePaymentStatus: 'cod' }), false);
  assert.equal(isOnlineInvoicePaid({ isOnlineOrder: true, onlinePaymentStatus: 'paid' }), true);
  assert.equal(isOnlineInvoicePaid({ isOnlineOrder: false }), true);
});

test('warehouse math: roundQty, getVariantWarehouseStock, applyWarehouseStockChange', () => {
  assert.equal(roundQty(1.23456), 1.235);
  assert.equal(roundQty(Number.NaN), 0);

  const whs: Warehouse[] = [
    { id: 'wh1', tenantId: 't1', branchId: 'b1', code: 'W1', name: 'Main', type: 'main', isDefault: true, active: true, createdAt: '' },
    { id: 'wh2', tenantId: 't1', branchId: 'b1', code: 'W2', name: 'Sub', type: 'sub', isDefault: false, active: true, createdAt: '' },
  ];
  const variant = {
    id: 'v1',
    sku: 'SKU1',
    stockByBranch: { b1: 10 },
    stockByWarehouse: { wh1: 7, wh2: 3 },
  } as unknown as ProductVariant;

  assert.equal(getVariantWarehouseStock(variant, 'wh1', 'b1', whs), 7);
  assert.equal(getVariantWarehouseStock(variant, 'wh2', 'b1', whs), 3);

  const dec = applyWarehouseStockChange(variant, whs, 'b1', 'wh1', -10, { allowNegative: false });
  assert.equal(dec.newQty, 0);
  assert.equal(dec.variant.stockByBranch.b1, 3);

  const neg = applyWarehouseStockChange(variant, whs, 'b1', 'wh1', -10, { allowNegative: true });
  assert.equal(neg.newQty, -3);
  assert.equal(neg.variant.stockByBranch.b1, 0);
});

test('sanitizeSocialUrl and sanitizeWhatsAppDigits security checks', () => {
  assert.equal(sanitizeSocialUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeSocialUrl('data:text/html,<script>alert(1)</script>'), '');
  assert.equal(sanitizeSocialUrl('https://instagram.com/a33maly'), 'https://instagram.com/a33maly');
  assert.equal(sanitizeSocialUrl('instagram.com/a33maly'), 'https://instagram.com/a33maly');
  assert.equal(sanitizeWhatsAppDigits('+965 2200-1100'), '96522001100');
});

test('storage helpers and audio readiness work safely outside browser', () => {
  assert.equal(buildScopedStorageKey('sidebar_pins', 't1', 'u1'), 'mizan_sidebar_pins_t1_u1');
  assert.equal(buildScopedStorageKey('mizan_sidebar_pins', 't1', 'u1'), 'mizan_sidebar_pins_t1_u1');
  assert.equal(readStorageString('missing', 'fallback'), 'fallback');
  assert.deepEqual(readStorageJson('missing', [1, 2]), [1, 2]);
  assert.equal(isOrderAlertAudioReady(), false);
});

test('accountingEngine: classifyPaymentMethodType & mergeChartOfAccounts', () => {
  assert.equal(classifyPaymentMethodType('pm_cash', 'نقدي / كاش', []), 'cash');
  assert.equal(classifyPaymentMethodType('pm_knet', 'كي نت', []), 'bank');
  assert.equal(classifyPaymentMethodType('pm_credit', 'آجل على الحساب', []), 'credit');
  assert.equal(classifyPaymentMethodType('pm_under_collection', 'تحت التحصيل', []), 'under_collection');
  const merged = mergeChartOfAccounts([]);
  assert.ok(merged.length >= 15);
  assert.ok(merged.some((a) => a.type === 'asset'));
  assert.ok(merged.some((a) => a.type === 'revenue'));
});

test('accountingEngine: trial balance double-entry invariant on seed tenant', () => {
  const tId = INITIAL_SEED.tenants[0].id;
  const snap = computeAccountingSnapshot({
    branchFilter: 'all',
    branches: INITIAL_SEED.branches.filter((b) => b.tenantId === tId),
    warehouses: (INITIAL_SEED.warehouses || []).filter((w) => w.tenantId === tId),
    customers: INITIAL_SEED.customers.filter((c) => c.tenantId === tId),
    invoices: INITIAL_SEED.invoices.filter((i) => i.tenantId === tId),
    purchases: INITIAL_SEED.purchases.filter((p) => p.tenantId === tId),
    expenses: INITIAL_SEED.expenses.filter((e) => e.tenantId === tId),
    warehouseInvoices: INITIAL_SEED.warehouseInvoices.filter((w) => w.tenantId === tId),
    accountingVouchers: INITIAL_SEED.accountingVouchers.filter((v) => v.tenantId === tId),
    paymentMethods: INITIAL_SEED.paymentMethods.filter((pm) => pm.tenantId === tId),
    suppliers: INITIAL_SEED.suppliers.filter((s) => s.tenantId === tId),
    products: INITIAL_SEED.products.filter((p) => p.tenantId === tId),
    shifts: INITIAL_SEED.shifts.filter((s) => s.tenantId === tId),
    shiftClosingMode: 'closed_only',
    decimals: 3,
  });
  assert.ok(snap.trialBalance.rows.length > 0);
  assert.equal(snap.trialBalance.isBalanced, true);
  assert.ok(
    Math.abs(snap.trialBalance.totalDebit - snap.trialBalance.totalCredit) < 0.01,
    `Unbalanced trial balance: debit=${snap.trialBalance.totalDebit} credit=${snap.trialBalance.totalCredit}`
  );
});

test('safeMath: evaluateSafeArithmetic precedence, parens, unary, and injection safety', () => {
  assert.equal(evaluateSafeArithmetic('2+3*4'), 14);
  assert.equal(evaluateSafeArithmetic('(2+3)*4'), 20);
  assert.equal(evaluateSafeArithmetic('10.5 / 2 - 1.25'), 4);
  assert.equal(evaluateSafeArithmetic('-5 + 12'), 7);
  assert.equal(evaluateSafeArithmetic('10 / 0'), null);
  assert.equal(evaluateSafeArithmetic('alert(1)'), null);
  assert.equal(evaluateSafeArithmetic('function(){return 1}()'), null);
  assert.equal(evaluateSafeArithmetic('(2+3'), null);
  assert.equal(evaluateSafeArithmetic(''), null);
  assert.equal(evaluateSafeArithmetic('1.2.3+1'), null);
});

test('safeMath: getNextSequentialInvoiceNumber increments per branch and mode', () => {
  assert.equal(getNextSequentialInvoiceNumber('RUH', []), 'INV-RUH-1001');
  assert.equal(
    getNextSequentialInvoiceNumber('ruh', ['INV-RUH-1005', 'INV-RUH-1012', 'INV-JED-9999', 'OFF-RUH-5000']),
    'INV-RUH-1013'
  );
  assert.equal(
    getNextSequentialInvoiceNumber('RUH', ['INV-RUH-1012', 'OFF-RUH-1002'], true),
    'OFF-RUH-1003'
  );
});

test('safeMath: computeTrendPercent handles positive, negative, and zero baselines', () => {
  assert.equal(computeTrendPercent(120, 100), 20);
  assert.equal(computeTrendPercent(80, 100), -20);
  assert.equal(computeTrendPercent(0, 0), null);
  assert.equal(computeTrendPercent(50, 0), 100);
  assert.equal(computeTrendPercent(-50, 0), -100);
});

console.log(`\nALL ${passed} TESTS PASSED`);
