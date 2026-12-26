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
  findMatchingOfflineUsers,
  resolveEffectiveUserAuthMode,
  syncOfflineUserCredentialConfig,
} from '../src/services/offlineAuth';
import {
  classifyPaymentMethodType,
  computeAccountingSnapshot,
  mergeChartOfAccounts,
} from '../src/utils/accountingEngine';
import {
  computeInvoiceCashAmount,
  computeInvoiceCreditAmount,
  computeVoucherCustomerArDelta,
  computeVoucherSupplierApDelta,
  getClosedShiftIdSet,
  isInvoiceInClosedShift,
  isInvoicePostedToLedger,
} from '../src/utils/partyLedgerHelpers';
import {
  addMonthsIsoDate,
  applyInstallmentPayment,
  applyManualScheduleEdit,
  buildInstallmentReports,
  buildInstallmentSchedule,
  computeItemsFixedCommission,
  getInstallmentSequenceLabel,
  getInstallmentVoucherNumber,
  getRemainingAfterInstallment,
  hasInstallmentPayments,
  isInstallmentFullyPaid,
  rebuildRemainingSchedule,
} from '../src/utils/installmentsEngine';
import type { InstallmentPlan, PaymentMethod, Shift, User } from '../src/types/pos';
import {
  computeTrendPercent,
  evaluateSafeArithmetic,
  getNextSequentialInvoiceNumber,
} from '../src/utils/safeMath';
import {
  computeAgingBuckets,
  computeBankReconciliation,
  computeCashFlowStatement,
  computeTaxReturnSummary,
  getEffectiveTaxRate,
  getNextSequentialVoucherNumber,
  isDateInLockedPeriod,
  isTaxEnabled,
  validateCompoundJournalLines,
} from '../src/utils/accountingCore';
import {
  computeAbcAnalysis,
  computeMarginPercent,
  computeStockoutForecast,
  findLowMarginVariants,
  getNextSequentialDocNumber,
} from '../src/utils/businessAnalytics';
import {
  buildOverdueWhatsAppUrl,
  calculateEarnedPoints,
  calculateRedeemValue,
  getLoyaltyTier,
} from '../src/utils/loyaltyHelpers';
import {
  inspectBackupPayload,
  shouldRunAutoBackup,
} from '../src/utils/backupHelpers';
import {
  DEFAULT_ROLE_TEMPLATES,
  ROLE_PERMISSIONS,
  hasPermission,
} from '../src/services/permissions';
import {
  buildStyledExcelBuffer,
  readExcelFileRows,
} from '../src/utils/excelExport';
import { INITIAL_SEED } from '../src/data/seedData';
import type {
  AccountingVoucher,
  Invoice,
  Product,
  ProductVariant,
  PurchaseInvoice,
  StoreCoupon,
  StoreOffer,
  Warehouse,
} from '../src/types/pos';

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

test('accountingCore: optional tax toggle (isTaxEnabled & getEffectiveTaxRate)', () => {
  assert.equal(isTaxEnabled({ taxEnabled: false, taxRate: 15 }), false);
  assert.equal(getEffectiveTaxRate({ taxEnabled: false, taxRate: 15 }), 0);
  assert.equal(isTaxEnabled({ taxEnabled: true, taxRate: 15 }), true);
  assert.equal(getEffectiveTaxRate({ taxEnabled: true, taxRate: 15 }), 15);
  // Backwards compatibility when taxEnabled is omitted
  assert.equal(isTaxEnabled({ taxRate: 5 }), true);
  assert.equal(isTaxEnabled({ taxRate: 0 }), false);
  assert.equal(getEffectiveTaxRate({ taxRate: 0 }), 0);
});

test('accountingCore: getNextSequentialVoucherNumber increments per prefix and period', () => {
  assert.equal(getNextSequentialVoucherNumber('receipt', [], '2026-12-15'), 'RCP-2612-0001');
  assert.equal(
    getNextSequentialVoucherNumber('payment', ['PAY-2612-0003', 'PAY-2611-0099', 'RCP-2612-0050'], '2026-12-15'),
    'PAY-2612-0004'
  );
  assert.equal(getNextSequentialVoucherNumber('reversal', ['REV-2612-0001'], '2026-12-15'), 'REV-2612-0002');
});

test('accountingCore: isDateInLockedPeriod enforces period close date', () => {
  assert.equal(isDateInLockedPeriod('2026-11-30', '2026-11-30'), true);
  assert.equal(isDateInLockedPeriod('2026-11-01T12:00:00Z', '2026-11-30'), true);
  assert.equal(isDateInLockedPeriod('2026-12-01', '2026-11-30'), false);
  assert.equal(isDateInLockedPeriod('2026-01-01', ''), false);
});

test('accountingCore: validateCompoundJournalLines enforces strict double-entry', () => {
  const valid = validateCompoundJournalLines([
    { accountId: 'a1', accountName: 'رواتب', debit: 1000, credit: 0 },
    { accountId: 'a2', accountName: 'بدلات', debit: 200, credit: 0 },
    { accountId: 'a3', accountName: 'البنك', debit: 0, credit: 1200 },
  ]);
  assert.equal(valid.valid, true);
  assert.equal(valid.totalDebit, 1200);
  assert.equal(valid.totalCredit, 1200);

  const unbalanced = validateCompoundJournalLines([
    { accountId: 'a1', accountName: 'رواتب', debit: 1000, credit: 0 },
    { accountId: 'a2', accountName: 'البنك', debit: 0, credit: 900 },
  ]);
  assert.equal(unbalanced.valid, false);

  const bothSides = validateCompoundJournalLines([
    { accountId: 'a1', accountName: 'رواتب', debit: 500, credit: 500 },
    { accountId: 'a2', accountName: 'البنك', debit: 0, credit: 0 },
  ]);
  assert.equal(bothSides.valid, false);

  assert.equal(
    validateCompoundJournalLines([{ accountId: 'a1', accountName: 'رواتب', debit: 100, credit: 0 }]).valid,
    false
  );
});

test('accountingCore: computeAgingBuckets assigns 0-30, 31-60, 61-90, and +90 buckets', () => {
  const aging = computeAgingBuckets(
    [
      { id: '1', partyName: 'عميل أ', reference: 'INV-1', dateIso: '2026-12-10', outstandingAmount: 10 },
      { id: '2', partyName: 'عميل أ', reference: 'INV-2', dateIso: '2026-11-01', outstandingAmount: 20 },
      { id: '3', partyName: 'عميل أ', reference: 'INV-3', dateIso: '2026-10-01', outstandingAmount: 30 },
      { id: '4', partyName: 'عميل ب', reference: 'INV-4', dateIso: '2026-08-01', outstandingAmount: 40 },
    ],
    '2026-12-20',
    3
  );
  assert.equal(aging.totals.days0to30, 10);
  assert.equal(aging.totals.days31to60, 20);
  assert.equal(aging.totals.days61to90, 30);
  assert.equal(aging.totals.daysOver90, 40);
  assert.equal(aging.totals.total, 100);
});

test('accountingCore: computeTaxReturnSummary respects optional tax toggle and returns', () => {
  const invoices = [
    { status: 'completed', type: 'sale', subtotal: 100, discount: 0, tax: 15 },
    { status: 'completed', type: 'return', subtotal: 20, discount: 0, tax: 3 },
  ] as unknown as Invoice[];
  const purchases = [
    { type: 'purchase', totalAmount: 115 },
    { type: 'purchase_return', totalAmount: 23 },
  ] as unknown as PurchaseInvoice[];

  const off = computeTaxReturnSummary({
    settings: { taxEnabled: false, taxRate: 15, decimals: 3 },
    invoices,
    purchases,
  });
  assert.equal(off.enabled, false);
  assert.equal(off.netVatPayable, 0);

  const on = computeTaxReturnSummary({
    settings: { taxEnabled: true, taxRate: 15, decimals: 3 },
    invoices,
    purchases,
  });
  assert.equal(on.enabled, true);
  assert.equal(on.netOutputVat, 12);
  assert.equal(on.inputVat, 12);
  assert.equal(on.netVatPayable, 0);
});

test('accountingCore: cash flow and bank reconciliation calculations', () => {
  const cf = computeCashFlowStatement([
    { accountCode: '120101', accountName: 'الصندوق', debit: 500, credit: 0, description: 'مبيعات', module: 'pos_shift', date: '2026-12-01' },
    { accountCode: '120201', accountName: 'البنك', debit: 0, credit: 200, description: 'شراء معدات أصل ثابت', module: 'accounting', date: '2026-12-02' },
    { accountCode: '120201', accountName: 'البنك', debit: 1000, credit: 0, description: 'زيادة رأس المال', module: 'accounting', date: '2026-12-03' },
  ]);
  assert.equal(cf.netOperating, 500);
  assert.equal(cf.netInvesting, -200);
  assert.equal(cf.netFinancing, 1000);
  assert.equal(cf.netChangeInCash, 1300);

  const recon = computeBankReconciliation(
    [
      { id: 'l1', debit: 1000, credit: 0 },
      { id: 'l2', debit: 200, credit: 0 },
    ],
    1000,
    new Set(['l1'])
  );
  assert.equal(recon.bookBalance, 1200);
  assert.equal(recon.unreconciledDeposits, 200);
  assert.equal(recon.isReconciled, true);
});

test('accountingEngine: compound journal and reversal preserve balanced trial balance', () => {
  const tId = INITIAL_SEED.tenants[0].id;
  const branchId = INITIAL_SEED.branches.filter((b) => b.tenantId === tId)[0].id;
  const compoundVoucher: AccountingVoucher = {
    id: 'v_comp_1',
    tenantId: tId,
    branchId,
    voucherNumber: 'JRN-2612-0001',
    type: 'journal',
    channel: 'bank',
    fromAccount: 'عدة حسابات دائنة',
    toAccount: 'عدة حسابات مدينة',
    category: 'استحقاق رواتب مركّب',
    partyType: 'other',
    amount: 300,
    notes: 'اختبار قيد مركّب',
    createdAt: '2026-12-10T10:00:00Z',
    userId: 'u1',
    userName: 'admin',
    status: 'posted',
    lines: [
      { accountId: 'coa_510101', accountCode: '510101', accountName: 'رواتب', debit: 200, credit: 0 },
      { accountId: 'coa_510201', accountCode: '510201', accountName: 'إيجار', debit: 100, credit: 0 },
      { accountId: 'coa_110201', accountCode: '120201', accountName: 'البنك', debit: 0, credit: 300 },
    ],
  };
  const draftVoucher: AccountingVoucher = {
    ...compoundVoucher,
    id: 'v_draft_1',
    voucherNumber: 'JRN-2612-0002',
    status: 'draft',
  };
  const snap = computeAccountingSnapshot({
    branchFilter: 'all',
    branches: INITIAL_SEED.branches.filter((b) => b.tenantId === tId),
    warehouses: (INITIAL_SEED.warehouses || []).filter((w) => w.tenantId === tId),
    customers: INITIAL_SEED.customers.filter((c) => c.tenantId === tId),
    invoices: INITIAL_SEED.invoices.filter((i) => i.tenantId === tId),
    purchases: INITIAL_SEED.purchases.filter((p) => p.tenantId === tId),
    expenses: INITIAL_SEED.expenses.filter((e) => e.tenantId === tId),
    warehouseInvoices: INITIAL_SEED.warehouseInvoices.filter((w) => w.tenantId === tId),
    accountingVouchers: [
      ...INITIAL_SEED.accountingVouchers.filter((v) => v.tenantId === tId),
      compoundVoucher,
      draftVoucher,
    ],
    paymentMethods: INITIAL_SEED.paymentMethods.filter((pm) => pm.tenantId === tId),
    suppliers: INITIAL_SEED.suppliers.filter((s) => s.tenantId === tId),
    products: INITIAL_SEED.products.filter((p) => p.tenantId === tId),
    shifts: INITIAL_SEED.shifts.filter((s) => s.tenantId === tId),
    shiftClosingMode: 'closed_only',
    decimals: 3,
  });
  assert.equal(snap.trialBalance.isBalanced, true);
  assert.ok(snap.generalLedgerLines.some((l) => l.referenceNo === 'JRN-2612-0001'));
  assert.ok(!snap.generalLedgerLines.some((l) => l.referenceNo === 'JRN-2612-0002'));
});

test('businessAnalytics: computeAbcAnalysis Pareto classification (A/B/C/DEAD)', () => {
  const mkProd = (id: string, name: string, stock: number) =>
    ({
      id,
      name,
      active: true,
      variants: [{ id: `v_${id}`, name: 'افتراضي', sku: id, price: 10, cost: 5, stockByBranch: { b1: stock } }],
    }) as unknown as Product;
  const products = [
    mkProd('pA', 'صنف A', 10),
    mkProd('pB', 'صنف B', 5),
    mkProd('pC', 'صنف C', 2),
    mkProd('pDead', 'صنف راكد', 20),
  ];
  const invoices = [
    {
      status: 'completed',
      type: 'sale',
      branchId: 'b1',
      createdAt: '2026-12-10T10:00:00Z',
      items: [
        { productId: 'pA', variantId: 'v_pA', qty: 8, lineTotal: 800, cost: 50 },
        { productId: 'pB', variantId: 'v_pB', qty: 3, lineTotal: 150, cost: 20 },
        { productId: 'pC', variantId: 'v_pC', qty: 1, lineTotal: 50, cost: 10 },
      ],
    },
  ] as unknown as Invoice[];
  const res = computeAbcAnalysis({ products, invoices, branchId: 'b1' });
  assert.equal(res.summary.totalRevenue, 1000);
  assert.equal(res.summary.countA, 1);
  assert.equal(res.summary.countB, 1);
  assert.equal(res.summary.countC, 1);
  assert.equal(res.summary.countDead, 1);
  assert.equal(res.rows.find((r) => r.productId === 'pA')?.abcClass, 'A');
  assert.equal(res.rows.find((r) => r.productId === 'pB')?.abcClass, 'B');
  assert.equal(res.rows.find((r) => r.productId === 'pC')?.abcClass, 'C');
  assert.equal(res.rows.find((r) => r.productId === 'pDead')?.abcClass, 'DEAD');
});

test('businessAnalytics: computeStockoutForecast velocity, daysOfCover, reorder & risk', () => {
  const products = [
    {
      id: 'p1',
      name: 'قهوة',
      active: true,
      variants: [
        { id: 'v_out', name: 'نفد', stockByBranch: { b1: 0 } },
        { id: 'v_crit', name: 'حرج', stockByBranch: { b1: 5 } },
        { id: 'v_slow', name: 'بطيء', stockByBranch: { b1: 40 } },
      ],
    },
  ] as unknown as Product[];
  const invoices = [
    {
      status: 'completed',
      type: 'sale',
      branchId: 'b1',
      createdAt: new Date(NOW - 2 * 86_400_000).toISOString(),
      items: [
        { productId: 'p1', variantId: 'v_crit', qty: 30 }, // 1/day over 30d -> 5 days of cover -> critical
        { productId: 'p1', variantId: 'v_out', qty: 10 },
      ],
    },
  ] as unknown as Invoice[];
  const rows = computeStockoutForecast({
    products,
    invoices,
    branchId: 'b1',
    lookbackDays: 30,
    targetCoverDays: 30,
    nowMs: NOW,
  });
  const outRow = rows.find((r) => r.variantId === 'v_out')!;
  const critRow = rows.find((r) => r.variantId === 'v_crit')!;
  const slowRow = rows.find((r) => r.variantId === 'v_slow')!;
  assert.equal(outRow.risk, 'out');
  assert.equal(critRow.risk, 'critical');
  assert.equal(critRow.daysOfCover, 5);
  assert.equal(critRow.suggestedReorderQty, 25);
  assert.equal(slowRow.risk, 'slow');
  assert.equal(slowRow.daysOfCover, null);
});

test('businessAnalytics: computeMarginPercent, findLowMarginVariants, getNextSequentialDocNumber', () => {
  assert.equal(computeMarginPercent(100, 75), 25);
  assert.equal(computeMarginPercent(0, 10), 0);
  const products = [
    {
      id: 'p1',
      name: 'صنف',
      active: true,
      variants: [
        { id: 'v1', name: 'منخفض', price: 10, cost: 9 }, // 10%
        { id: 'v2', name: 'جيد', price: 10, cost: 6 }, // 40%
      ],
    },
  ] as unknown as Product[];
  const alerts = findLowMarginVariants(products, 20);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].variantId, 'v1');
  assert.equal(alerts[0].shortfallPercent, 10);

  assert.equal(getNextSequentialDocNumber('QTN', [], '2026-12-01'), 'QTN-2612-0001');
  assert.equal(getNextSequentialDocNumber('PO', ['PO-2612-0004', 'PO-2611-0099'], '2026-12-10'), 'PO-2612-0005');
  assert.equal(getNextSequentialDocNumber('STK', ['STK-2612-0010'], '2026-12-10'), 'STK-2612-0011');
});

test('loyaltyHelpers: tiers, earning, capped redemption, and WhatsApp reminder URL', () => {
  assert.equal(getLoyaltyTier(0).tier, 'bronze');
  assert.equal(getLoyaltyTier(250).tier, 'silver');
  assert.equal(getLoyaltyTier(600).tier, 'gold');
  assert.equal(getLoyaltyTier(1200).tier, 'vip');

  assert.equal(calculateEarnedPoints(15.9, 2), 31);
  assert.deepEqual(calculateRedeemValue(100, 80, 0.1, 50, 3), { pointsUsed: 80, discountAmount: 8 });
  assert.deepEqual(calculateRedeemValue(100, 100, 0.5, 10, 3), { pointsUsed: 20, discountAmount: 10 });

  const url = buildOverdueWhatsAppUrl({
    phone: '+965 5555-1234',
    customerName: 'أحمد',
    companyName: 'شركة الميزان',
    balanceFormatted: '25.000 د.ك',
  });
  assert.ok(url.startsWith('https://wa.me/96555551234?text='));
  assert.equal(buildOverdueWhatsAppUrl({ phone: '', customerName: 'أحمد', companyName: 'X', balanceFormatted: '1' }), '');
});

test('backupHelpers: inspectBackupPayload and shouldRunAutoBackup', () => {
  assert.equal(inspectBackupPayload('{bad json').valid, false);
  assert.equal(inspectBackupPayload('{}').valid, false);
  const validJson = JSON.stringify({
    version: '2.0',
    tenantName: 'متجر تجريبي',
    createdAt: '2026-12-01T10:00:00Z',
    data: { products: [{ id: 'p1' }], customers: [{ id: 'c1' }, { id: 'c2' }] },
  });
  const ok = inspectBackupPayload(validJson);
  assert.equal(ok.valid, true);
  assert.equal(ok.summary?.counts.products, 1);
  assert.equal(ok.summary?.counts.customers, 2);

  assert.equal(shouldRunAutoBackup('off', undefined, NOW), false);
  assert.equal(shouldRunAutoBackup('daily', undefined, NOW), true);
  assert.equal(shouldRunAutoBackup('daily', new Date(NOW - 3_600_000).toISOString(), NOW), false);
  assert.equal(shouldRunAutoBackup('daily', new Date(NOW - 2 * 86_400_000).toISOString(), NOW), true);
  assert.equal(shouldRunAutoBackup('weekly', new Date(NOW - 3 * 86_400_000).toISOString(), NOW), false);
  assert.equal(shouldRunAutoBackup('weekly', new Date(NOW - 8 * 86_400_000).toISOString(), NOW), true);
});

test('accountingEngine: custom-dated purchase, purchase_return, and sales return balance and filter by date', () => {
  const tId = INITIAL_SEED.tenants[0].id;
  const branchId = INITIAL_SEED.branches.filter((b) => b.tenantId === tId)[0].id;
  const supplier = INITIAL_SEED.suppliers.filter((s) => s.tenantId === tId)[0];
  const customer = INITIAL_SEED.customers.filter((c) => c.tenantId === tId)[0];
  const prod = INITIAL_SEED.products.filter((p) => p.tenantId === tId)[0];
  const vr = prod.variants[0];

  const datedPur: PurchaseInvoice = {
    id: 'pur_dated_test',
    tenantId: tId,
    branchId,
    supplierId: supplier.id,
    supplierName: supplier.name,
    referenceNo: 'PUR-TEST-DATE',
    type: 'purchase',
    invoiceDate: '2026-05-15',
    totalAmount: 100,
    paidAmount: 40,
    items: [{ productId: prod.id, variantId: vr.id, productName: prod.name, variantName: vr.name, qty: 2, unitCost: 50, lineTotal: 100 }],
    createdAt: '2026-05-15T12:00:00.000Z',
    userName: 'admin',
  };
  const datedPurRet: PurchaseInvoice = {
    ...datedPur,
    id: 'purret_dated_test',
    referenceNo: 'PR-TEST-DATE',
    type: 'purchase_return',
    invoiceDate: '2026-05-18',
    totalAmount: 50,
    paidAmount: 0,
    items: [{ productId: prod.id, variantId: vr.id, productName: prod.name, variantName: vr.name, qty: 1, unitCost: 50, lineTotal: 50 }],
    createdAt: '2026-05-18T12:00:00.000Z',
  };
  const datedSalesRet: Invoice = {
    id: 'inv_sret_test',
    uuid: 'uuid-sret-test',
    tenantId: tId,
    branchId,
    shiftId: 'shift_sret_test',
    userId: 'u1',
    userName: 'admin',
    customerId: customer.id,
    customerName: customer.name,
    invoiceNumber: 'RET-TEST-0001',
    type: 'return',
    invoiceDate: '2026-05-19',
    status: 'completed',
    subtotal: 20,
    discount: 0,
    tax: 0,
    netTotal: 20,
    items: [{ productId: prod.id, variantId: vr.id, productName: prod.name, variantName: vr.name, unitName: 'حبة', barcode: vr.barcode || '', qty: 1, unitPrice: 20, cost: 10, lineTotal: 20 }],
    payments: [{ paymentMethodId: INITIAL_SEED.paymentMethods[0].id, methodName: INITIAL_SEED.paymentMethods[0].name, amount: 20 }],
    createdOffline: false,
    syncStatus: 'synced',
    deviceId: 'test',
    createdAt: '2026-05-19T12:00:00.000Z',
  };

  const inRange = computeAccountingSnapshot({
    branchFilter: 'all',
    branches: INITIAL_SEED.branches.filter((b) => b.tenantId === tId),
    warehouses: (INITIAL_SEED.warehouses || []).filter((w) => w.tenantId === tId),
    customers: INITIAL_SEED.customers.filter((c) => c.tenantId === tId),
    invoices: [datedSalesRet],
    purchases: [datedPur, datedPurRet],
    expenses: [],
    warehouseInvoices: [],
    accountingVouchers: [],
    paymentMethods: INITIAL_SEED.paymentMethods.filter((pm) => pm.tenantId === tId),
    suppliers: INITIAL_SEED.suppliers.filter((s) => s.tenantId === tId),
    products: INITIAL_SEED.products.filter((p) => p.tenantId === tId),
    shifts: [{
      id: 'shift_sret_test',
      tenantId: tId,
      branchId,
      userId: 'u1',
      userName: 'admin',
      openedAt: '2026-05-19T08:00:00.000Z',
      closedAt: '2026-05-19T20:00:00.000Z',
      openingCash: 100,
      closingCash: 80,
      expectedCash: 80,
      totalSales: 0,
      totalReturns: 20,
      totalExpenses: 0,
      invoiceCount: 1,
      status: 'closed',
      events: [],
    }],
    shiftClosingMode: 'closed_only',
    decimals: 3,
    dateFrom: '2026-05-01',
    dateTo: '2026-05-31',
  });
  assert.equal(inRange.trialBalance.isBalanced, true);

  const outOfRange = computeAccountingSnapshot({
    branchFilter: 'all',
    branches: INITIAL_SEED.branches.filter((b) => b.tenantId === tId),
    warehouses: (INITIAL_SEED.warehouses || []).filter((w) => w.tenantId === tId),
    customers: INITIAL_SEED.customers.filter((c) => c.tenantId === tId),
    invoices: [datedSalesRet],
    purchases: [datedPur, datedPurRet],
    expenses: [],
    warehouseInvoices: [],
    accountingVouchers: [],
    paymentMethods: INITIAL_SEED.paymentMethods.filter((pm) => pm.tenantId === tId),
    suppliers: INITIAL_SEED.suppliers.filter((s) => s.tenantId === tId),
    products: INITIAL_SEED.products.filter((p) => p.tenantId === tId),
    shifts: [],
    shiftClosingMode: 'closed_only',
    decimals: 3,
    dateFrom: '2026-06-01',
    dateTo: '2026-06-30',
  });
  assert.equal(outOfRange.trialBalance.isBalanced, true);
  assert.equal(outOfRange.purchaseCashOut, 0);
  assert.equal(outOfRange.salesReturns, 0);
  assert.equal(inRange.purchaseCashOut, 40);
  assert.equal(inRange.salesReturns, 20);
});

test('E2E audit: full sales/purchases/customers/suppliers/reversals/compound cycle reconciles GL and sub-ledgers to 0.000', () => {
  const tId = INITIAL_SEED.tenants[0].id;
  const branch = INITIAL_SEED.branches.filter((b) => b.tenantId === tId)[0];
  const cust = { ...INITIAL_SEED.customers.filter((c) => c.tenantId === tId)[0], id: 'cust_audit' };
  const sup = { ...INITIAL_SEED.suppliers.filter((s) => s.tenantId === tId)[0], id: 'sup_audit', openingBalance: 100 };
  const cashPm = INITIAL_SEED.paymentMethods.find((pm) => pm.tenantId === tId && pm.type === 'cash') || {
    id: 'pm_cash_a',
    tenantId: tId,
    name: 'نقدي',
    type: 'cash' as const,
    active: true,
    sortOrder: 1,
  };
  const creditPm = INITIAL_SEED.paymentMethods.find((pm) => pm.tenantId === tId && pm.type === 'credit') || {
    id: 'pm_cred_a',
    tenantId: tId,
    name: 'آجل',
    type: 'credit' as const,
    active: true,
    sortOrder: 2,
  };
  const pms = [cashPm, creditPm];

  // Verify category overrides for cash vs credit helpers
  assert.equal(
    computeInvoiceCashAmount({ invoiceCategory: 'credit', payments: [{ paymentMethodId: cashPm.id, methodName: cashPm.name, amount: 100 }] }, pms),
    0
  );
  assert.equal(
    computeInvoiceCreditAmount({ invoiceCategory: 'credit', netTotal: 100, payments: [{ paymentMethodId: cashPm.id, methodName: cashPm.name, amount: 100 }] }, pms),
    100
  );

  // Purchases: 200 (paid 50, AP +150) and Return: 40 (paid 0, AP -40)
  const pur1: PurchaseInvoice = {
    id: 'pur_a1', tenantId: tId, branchId: branch.id, supplierId: sup.id, supplierName: sup.name,
    referenceNo: 'PUR-A1', type: 'purchase', invoiceDate: '2026-06-02', totalAmount: 200, paidAmount: 50,
    items: [{ productId: 'p1', variantId: 'v1', productName: 'صنف', variantName: 'عادي', qty: 20, unitCost: 10, lineTotal: 200 }],
    createdAt: '2026-06-02T12:00:00.000Z', userName: 'admin',
  };
  const pret1: PurchaseInvoice = {
    id: 'pret_a1', tenantId: tId, branchId: branch.id, supplierId: sup.id, supplierName: sup.name,
    referenceNo: 'PR-A1', type: 'purchase_return', invoiceDate: '2026-06-03', totalAmount: 40, paidAmount: 0,
    items: [{ productId: 'p1', variantId: 'v1', productName: 'صنف', variantName: 'عادي', qty: 4, unitCost: 10, lineTotal: 40 }],
    createdAt: '2026-06-03T12:00:00.000Z', userName: 'admin',
  };

  // Invoices in a closed shift: Credit Sale 120 (cost 70), Cash Sale 80 (cost 40), Credit Sales Return 30 (cost 18)
  const invSaleCredit: Invoice = {
    id: 'inv_a1', uuid: 'u_a1', tenantId: tId, branchId: branch.id, shiftId: 'shf_audit', userId: 'u1', userName: 'admin',
    customerId: cust.id, customerName: cust.name, invoiceNumber: 'INV-A1', type: 'sale', invoiceCategory: 'credit',
    status: 'completed', subtotal: 120, discount: 0, tax: 0, netTotal: 120,
    items: [{ productId: 'p1', variantId: 'v1', productName: 'صنف', variantName: 'عادي', unitName: 'حبة', barcode: '', qty: 7, unitPrice: 120 / 7, cost: 10, lineTotal: 120 }],
    payments: [{ paymentMethodId: creditPm.id, methodName: creditPm.name, amount: 120 }],
    createdOffline: false, syncStatus: 'synced', deviceId: 't', createdAt: '2026-06-04T10:00:00.000Z',
  };
  const invSaleCash: Invoice = {
    ...invSaleCredit, id: 'inv_a2', uuid: 'u_a2', invoiceNumber: 'INV-A2', invoiceCategory: 'cash',
    subtotal: 80, netTotal: 80,
    items: [{ productId: 'p1', variantId: 'v1', productName: 'صنف', variantName: 'عادي', unitName: 'حبة', barcode: '', qty: 4, unitPrice: 20, cost: 10, lineTotal: 80 }],
    payments: [{ paymentMethodId: cashPm.id, methodName: cashPm.name, amount: 80 }],
  };
  const invRetCredit: Invoice = {
    ...invSaleCredit, id: 'inv_a3', uuid: 'u_a3', invoiceNumber: 'RET-A1', type: 'return', invoiceCategory: 'credit',
    subtotal: 30, netTotal: 30,
    items: [{ productId: 'p1', variantId: 'v1', productName: 'صنف', variantName: 'عادي', unitName: 'حبة', barcode: '', qty: 1.8, unitPrice: 30 / 1.8, cost: 10, lineTotal: 30 }],
    payments: [{ paymentMethodId: creditPm.id, methodName: creditPm.name, amount: 30 }],
  };

  // Vouchers: supplier payment 60, supplier draft payment 999 (ignored), supplier voided 25 + reversal 25 (net 0)
  // customer receipt 50, customer payment refund 10, customer voided receipt 15 + reversal 15 (net 0)
  // compound contra settlement: Debit AP 10 / Credit AR 10 (with partyId tests each separately)
  const vouchers: AccountingVoucher[] = [
    {
      id: 'v_spay', tenantId: tId, branchId: branch.id, voucherNumber: 'PV-1', type: 'payment', channel: 'cash', status: 'posted',
      fromAccountId: 'coa_110101', fromAccount: 'الصندوق الرئيسي', toAccountId: 'coa_210101', toAccount: 'الموردين',
      category: 'سداد مورد', partyType: 'supplier', partyId: sup.id, partyName: sup.name, amount: 60, notes: '',
      userId: 'u1', userName: 'admin', createdAt: '2026-06-05T10:00:00.000Z',
    },
    {
      id: 'v_spay_draft', tenantId: tId, branchId: branch.id, voucherNumber: 'PV-D', type: 'payment', channel: 'cash', status: 'draft',
      fromAccountId: 'coa_110101', fromAccount: 'الصندوق الرئيسي', toAccountId: 'coa_210101', toAccount: 'الموردين',
      category: 'مسودة', partyType: 'supplier', partyId: sup.id, partyName: sup.name, amount: 999, notes: '',
      userId: 'u1', userName: 'admin', createdAt: '2026-06-05T11:00:00.000Z',
    },
    {
      id: 'v_spay_void', tenantId: tId, branchId: branch.id, voucherNumber: 'PV-V', type: 'payment', channel: 'cash', status: 'voided',
      fromAccountId: 'coa_110101', fromAccount: 'الصندوق الرئيسي', toAccountId: 'coa_210101', toAccount: 'الموردين',
      category: 'سداد ملغى', partyType: 'supplier', partyId: sup.id, partyName: sup.name, amount: 25, notes: '',
      userId: 'u1', userName: 'admin', createdAt: '2026-06-05T12:00:00.000Z',
    },
    {
      id: 'v_spay_rev', tenantId: tId, branchId: branch.id, voucherNumber: 'REV-1', type: 'journal', channel: 'cash', status: 'posted',
      fromAccountId: 'coa_210101', fromAccount: 'الموردين', toAccountId: 'coa_110101', toAccount: 'الصندوق الرئيسي',
      category: 'عكس سداد', partyType: 'supplier', partyId: sup.id, partyName: sup.name, amount: 25, reversedVoucherId: 'v_spay_void', notes: '',
      userId: 'u1', userName: 'admin', createdAt: '2026-06-05T12:05:00.000Z',
    },
    {
      id: 'v_crec', tenantId: tId, branchId: branch.id, voucherNumber: 'RV-1', type: 'receipt', channel: 'cash', status: 'posted',
      fromAccountId: 'coa_110301', fromAccount: 'العملاء', toAccountId: 'coa_110101', toAccount: 'الصندوق الرئيسي',
      category: 'تحصيل عميل', partyType: 'customer', partyId: cust.id, partyName: cust.name, amount: 50, notes: '',
      userId: 'u1', userName: 'admin', createdAt: '2026-06-06T10:00:00.000Z',
    },
    {
      id: 'v_cpay', tenantId: tId, branchId: branch.id, voucherNumber: 'PV-C1', type: 'payment', channel: 'cash', status: 'posted',
      fromAccountId: 'coa_110101', fromAccount: 'الصندوق الرئيسي', toAccountId: 'coa_110301', toAccount: 'العملاء',
      category: 'رد رصيد للعميل', partyType: 'customer', partyId: cust.id, partyName: cust.name, amount: 10, notes: '',
      userId: 'u1', userName: 'admin', createdAt: '2026-06-06T11:00:00.000Z',
    },
    {
      id: 'v_crec_void', tenantId: tId, branchId: branch.id, voucherNumber: 'RV-V', type: 'receipt', channel: 'cash', status: 'voided',
      fromAccountId: 'coa_110301', fromAccount: 'العملاء', toAccountId: 'coa_110101', toAccount: 'الصندوق الرئيسي',
      category: 'تحصيل ملغى', partyType: 'customer', partyId: cust.id, partyName: cust.name, amount: 15, notes: '',
      userId: 'u1', userName: 'admin', createdAt: '2026-06-06T12:00:00.000Z',
    },
    {
      id: 'v_crec_rev', tenantId: tId, branchId: branch.id, voucherNumber: 'REV-2', type: 'journal', channel: 'cash', status: 'posted',
      fromAccountId: 'coa_110101', fromAccount: 'الصندوق الرئيسي', toAccountId: 'coa_110301', toAccount: 'العملاء',
      category: 'عكس تحصيل', partyType: 'customer', partyId: cust.id, partyName: cust.name, amount: 15, reversedVoucherId: 'v_crec_void', notes: '',
      userId: 'u1', userName: 'admin', createdAt: '2026-06-06T12:05:00.000Z',
    },
    {
      id: 'v_comp_cust', tenantId: tId, branchId: branch.id, voucherNumber: 'JRN-CC', type: 'journal', channel: 'cash', status: 'posted',
      fromAccount: 'متعدد', toAccount: 'متعدد', category: 'قيد مركب عميل', partyType: 'customer', partyId: cust.id, partyName: cust.name,
      amount: 20, notes: '', userId: 'u1', userName: 'admin', createdAt: '2026-06-07T10:00:00.000Z',
      lines: [
        { accountId: 'coa_110301', accountCode: '120301', accountName: 'العملاء', debit: 20, credit: 0 },
        { accountId: 'coa_110101', accountCode: '120101', accountName: 'الصندوق الرئيسي', debit: 0, credit: 20 },
      ],
    },
    {
      id: 'v_comp_sup', tenantId: tId, branchId: branch.id, voucherNumber: 'JRN-CS', type: 'journal', channel: 'cash', status: 'posted',
      fromAccount: 'متعدد', toAccount: 'متعدد', category: 'قيد مركب مورد', partyType: 'supplier', partyId: sup.id, partyName: sup.name,
      amount: 12, notes: '', userId: 'u1', userName: 'admin', createdAt: '2026-06-07T11:00:00.000Z',
      lines: [
        { accountId: 'coa_210101', accountCode: '220101', accountName: 'الموردين', debit: 12, credit: 0 },
        { accountId: 'coa_110101', accountCode: '120101', accountName: 'الصندوق الرئيسي', debit: 0, credit: 12 },
      ],
    },
  ];

  const snap = computeAccountingSnapshot({
    branchFilter: 'all',
    branches: [branch],
    warehouses: [],
    customers: [cust],
    invoices: [invSaleCredit, invSaleCash, invRetCredit],
    purchases: [pur1, pret1],
    expenses: [],
    warehouseInvoices: [],
    accountingVouchers: vouchers,
    paymentMethods: pms,
    suppliers: [sup],
    products: [],
    shifts: [{
      id: 'shf_audit', tenantId: tId, branchId: branch.id, userId: 'u1', userName: 'admin',
      openedAt: '2026-06-04T08:00:00.000Z', closedAt: '2026-06-04T20:00:00.000Z',
      openingCash: 100, closingCash: 180, expectedCash: 180,
      totalSales: 200, totalReturns: 30, totalExpenses: 0, invoiceCount: 3, status: 'closed', events: [],
    }],
    shiftClosingMode: 'closed_only',
    decimals: 3,
  });

  // 1) Trial Balance & Balance Sheet strictly balanced
  assert.equal(snap.trialBalance.isBalanced, true);
  assert.equal(snap.closingStatements.balanceSheet.isBalanced, true);
  assert.ok(Math.abs(snap.closingStatements.balanceSheet.difference) < 0.001);

  // 2) Customer expected receivable:
  //    Invoices: +120 (credit sale) - 30 (credit return) = +90
  //    Vouchers: -50 (receipt) + 10 (refund payment) - 15 (voided) + 15 (reversal) + 20 (compound debit) = -20
  //    TOTAL = 70.000
  const helperCustBal =
    (120 - 30) + vouchers.reduce((s, v) => s + computeVoucherCustomerArDelta(v), 0);
  const analyticalCustBal = snap.analytical.customers[0].netReceivable;
  assert.equal(helperCustBal, 70);
  assert.equal(analyticalCustBal, 70);
  assert.equal(snap.customerReceivables, 70);

  // 3) Supplier expected payable:
  //    Opening: +100
  //    Purchases: +200 (paid 50 → +150), Return: -40 (paid 0 → -40) ⇒ +110
  //    Vouchers: -60 (payment) - 0 (draft 999 ignored) - 25 (voided) + 25 (reversal) - 12 (compound debit) = -72
  //    TOTAL = 100 + 110 - 72 = 138.000
  const helperSupBal =
    100 + (200 - 40) - (50 - 0) + vouchers.reduce((s, v) => s + computeVoucherSupplierApDelta(v), 0);
  const analyticalSupBal = snap.analytical.suppliers[0].netPayable;
  assert.equal(helperSupBal, 138);
  assert.equal(analyticalSupBal, 138);
  // GL AP control includes supplier opening balance posted on initialization: 100 + 110 - 72 = 138
  assert.equal(snap.supplierPayables, 138);

  // 4) Trading P&L exact math:
  //    Net Sales = 200 - 30 = 170
  //    COGS = 70 + 40 - 18 = 92
  //    Gross Profit = 170 - 92 = 78
  assert.equal(snap.netSales, 170);
  assert.equal(snap.cogs, 92);
  assert.equal(snap.grossProfit, 78);
});

test('open-shift isolation: open shift sales and returns stay strictly outside accounting, ledger, and customer balances until shift closes', () => {
  const tId = INITIAL_SEED.tenants[0].id;
  const branch = INITIAL_SEED.branches.filter((b) => b.tenantId === tId)[0];
  const cust = { ...INITIAL_SEED.customers.filter((c) => c.tenantId === tId)[0], id: 'cust_iso' };
  const cashPm = INITIAL_SEED.paymentMethods.find((pm) => pm.tenantId === tId && pm.type === 'cash') || {
    id: 'pm_cash_i',
    tenantId: tId,
    name: 'نقدي',
    type: 'cash' as const,
    active: true,
    sortOrder: 1,
  };
  const creditPm = INITIAL_SEED.paymentMethods.find((pm) => pm.tenantId === tId && pm.type === 'credit') || {
    id: 'pm_cred_i',
    tenantId: tId,
    name: 'آجل',
    type: 'credit' as const,
    active: true,
    sortOrder: 2,
  };
  const pms = [cashPm, creditPm];

  // Open shift with: Credit Sale 150 (cost 70), Cash Sale 50 (cost 30), Credit Sales Return 40 (cost 10)
  // Expected while OPEN: 0 impact everywhere in accounting, ledger, analytical, customer statement, and AR balance
  // Expected when CLOSED: netSales = 160, customerAR = 110, cogs = 90
  const openShiftInvoices: Invoice[] = [
    {
      id: 'inv_iso_1', uuid: 'u_iso_1', tenantId: tId, branchId: branch.id, shiftId: 'shf_iso_1',
      userId: 'u1', userName: 'cashier', customerId: cust.id, customerName: cust.name,
      invoiceNumber: 'INV-ISO-1', type: 'sale', invoiceCategory: 'credit', status: 'completed',
      subtotal: 150, discount: 0, tax: 0, netTotal: 150,
      items: [{ productId: 'p1', variantId: 'v1', productName: 'صنف', variantName: 'عادي', unitName: 'حبة', barcode: '', qty: 7, unitPrice: 150 / 7, cost: 10, lineTotal: 150 }],
      payments: [{ paymentMethodId: creditPm.id, methodName: creditPm.name, amount: 150 }],
      createdOffline: false, syncStatus: 'synced', deviceId: 't', createdAt: '2026-06-10T10:00:00.000Z',
    },
    {
      id: 'inv_iso_2', uuid: 'u_iso_2', tenantId: tId, branchId: branch.id, shiftId: 'shf_iso_1',
      userId: 'u1', userName: 'cashier', customerId: cust.id, customerName: cust.name,
      invoiceNumber: 'INV-ISO-2', type: 'sale', invoiceCategory: 'cash', status: 'completed',
      subtotal: 50, discount: 0, tax: 0, netTotal: 50,
      items: [{ productId: 'p1', variantId: 'v1', productName: 'صنف', variantName: 'عادي', unitName: 'حبة', barcode: '', qty: 3, unitPrice: 50 / 3, cost: 10, lineTotal: 50 }],
      payments: [{ paymentMethodId: cashPm.id, methodName: cashPm.name, amount: 50 }],
      createdOffline: false, syncStatus: 'synced', deviceId: 't', createdAt: '2026-06-10T11:00:00.000Z',
    },
    {
      id: 'inv_iso_3', uuid: 'u_iso_3', tenantId: tId, branchId: branch.id, shiftId: 'shf_iso_1',
      userId: 'u1', userName: 'cashier', customerId: cust.id, customerName: cust.name,
      invoiceNumber: 'RET-ISO-1', type: 'return', invoiceCategory: 'credit', status: 'completed',
      subtotal: 40, discount: 0, tax: 0, netTotal: 40,
      items: [{ productId: 'p1', variantId: 'v1', productName: 'صنف', variantName: 'عادي', unitName: 'حبة', barcode: '', qty: 1, unitPrice: 40, cost: 10, lineTotal: 40 }],
      payments: [{ paymentMethodId: creditPm.id, methodName: creditPm.name, amount: 40 }],
      createdOffline: false, syncStatus: 'synced', deviceId: 't', createdAt: '2026-06-10T12:00:00.000Z',
    },
  ];

  const baseShift = {
    id: 'shf_iso_1', tenantId: tId, branchId: branch.id, userId: 'u1', userName: 'cashier',
    openedAt: '2026-06-10T08:00:00.000Z', openingCash: 100, expectedCash: 150,
    totalSales: 200, totalReturns: 40, totalExpenses: 0, invoiceCount: 3, events: [],
  };

  // Phase A: Shift is OPEN
  const openShifts = [{ ...baseShift, closedAt: null, closingCash: null, status: 'open' as const }];
  const snapOpen = computeAccountingSnapshot({
    branchFilter: 'all',
    branches: [branch],
    warehouses: [],
    customers: [cust],
    invoices: openShiftInvoices,
    purchases: [],
    expenses: [],
    warehouseInvoices: [],
    accountingVouchers: [],
    paymentMethods: pms,
    suppliers: [],
    products: [],
    shifts: openShifts,
    shiftClosingMode: 'closed_only',
    decimals: 3,
  });

  // No open shift leakage anywhere in accounting engine
  assert.equal(snapOpen.pendingOpenShifts.count, 0);
  assert.equal(snapOpen.ledger.filter((e) => !e.isPostedInLedger || e.shiftStatus === 'open').length, 0);
  assert.equal(snapOpen.generalLedgerLines.filter((l) => !l.isClosedPosted).length, 0);
  assert.equal(snapOpen.analytical.shifts.length, 0);
  assert.equal(snapOpen.analytical.branches.every((b) => b.openShiftCount === 0), true);
  assert.equal(snapOpen.netSales, 0);
  assert.equal(snapOpen.cogs, 0);
  assert.equal(snapOpen.customerReceivables, 0);
  assert.equal(snapOpen.analytical.customers.reduce((s, c) => s + c.netReceivable, 0), 0);
  assert.equal(snapOpen.trialBalance.isBalanced, true);
  assert.equal(snapOpen.closingStatements.balanceSheet.isBalanced, true);

  // Customer statement & SalesReturnView balance helper exclude open-shift invoices
  const openClosedSet = getClosedShiftIdSet(openShifts);
  const openCustBal = openShiftInvoices
    .filter((i) => i.status === 'completed' && isInvoiceInClosedShift(i, openClosedSet))
    .reduce((sum, i) => sum + (i.type === 'return' ? -1 : 1) * computeInvoiceCreditAmount(i, pms), 0);
  assert.equal(openCustBal, 0);

  // Phase B: Shift is CLOSED — exact amounts post cleanly and match 0.000
  const closedShifts = [{ ...baseShift, closedAt: '2026-06-10T20:00:00.000Z', closingCash: 150, status: 'closed' as const }];
  const snapClosed = computeAccountingSnapshot({
    branchFilter: 'all',
    branches: [branch],
    warehouses: [],
    customers: [cust],
    invoices: openShiftInvoices,
    purchases: [],
    expenses: [],
    warehouseInvoices: [],
    accountingVouchers: [],
    paymentMethods: pms,
    suppliers: [],
    products: [],
    shifts: closedShifts,
    shiftClosingMode: 'closed_only',
    decimals: 3,
  });

  assert.equal(snapClosed.analytical.shifts.length, 1);
  assert.equal(snapClosed.analytical.shifts[0].status, 'closed');
  assert.equal(snapClosed.netSales, 160);
  assert.equal(snapClosed.cogs, 90);
  assert.equal(snapClosed.customerReceivables, 110);
  assert.equal(snapClosed.analytical.customers[0].netReceivable, 110);
  assert.equal(snapClosed.trialBalance.isBalanced, true);
  assert.equal(snapClosed.closingStatements.balanceSheet.isBalanced, true);

  const closedSet = getClosedShiftIdSet(closedShifts);
  const closedCustBal = openShiftInvoices
    .filter((i) => i.status === 'completed' && isInvoiceInClosedShift(i, closedSet))
    .reduce((sum, i) => sum + (i.type === 'return' ? -1 : 1) * computeInvoiceCreditAmount(i, pms), 0);
  assert.equal(closedCustBal, 110);
});

test('installments: exact deficit example (1350 - 200 = 1150, 12 x 100 => 11x100 + 50)', () => {
  const res = buildInstallmentSchedule({
    totalAmount: 1350,
    downPayment: 200,
    count: 12,
    installmentAmount: 100,
    firstDueDate: '2026-01-15',
    decimals: 3,
  });
  assert.equal(res.valid, true);
  assert.equal(res.financedAmount, 1150);
  assert.equal(res.baseInstallmentAmount, 100);
  assert.equal(res.lastInstallmentAmount, 50);
  assert.equal(res.differenceOnLast, -50);
  assert.equal(res.installments.length, 12);
  for (let i = 0; i < 11; i++) {
    assert.equal(res.installments[i].amount, 100);
    assert.equal(res.installments[i].number, i + 1);
    assert.equal(res.installments[i].isLastAdjusted, false);
  }
  assert.equal(res.installments[11].amount, 50);
  assert.equal(res.installments[11].number, 12);
  assert.equal(res.installments[11].isLastAdjusted, true);
  assert.equal(res.installments[0].dueDate, '2026-01-15');
  assert.equal(res.installments[11].dueDate, '2026-12-15');
  const sum = res.installments.reduce((s, it) => s + it.amount, 0);
  assert.equal(sum, 1150);
  assert.equal(getInstallmentSequenceLabel(1, 12), 'قسط 1 من 12');
  assert.equal(getInstallmentSequenceLabel(12, 12), 'قسط 12 من 12');
});

test('installments: exact excess example (1350 - 100 = 1250, 12 x 100 => 11x100 + 150)', () => {
  const res = buildInstallmentSchedule({
    totalAmount: 1350,
    downPayment: 100,
    count: 12,
    installmentAmount: 100,
    firstDueDate: '2026-01-31',
    decimals: 3,
  });
  assert.equal(res.valid, true);
  assert.equal(res.financedAmount, 1250);
  assert.equal(res.baseInstallmentAmount, 100);
  assert.equal(res.lastInstallmentAmount, 150);
  assert.equal(res.differenceOnLast, 50);
  assert.equal(res.installments.length, 12);
  for (let i = 0; i < 11; i++) {
    assert.equal(res.installments[i].amount, 100);
  }
  assert.equal(res.installments[11].amount, 150);
  assert.equal(res.installments[11].isLastAdjusted, true);
  // Month-end date clamping check
  assert.equal(res.installments[0].dueDate, '2026-01-31');
  assert.equal(res.installments[1].dueDate, '2026-02-28');
  assert.equal(res.installments[2].dueDate, '2026-03-31');
  assert.equal(addMonthsIsoDate('2024-01-31', 1), '2024-02-29'); // leap year
  const sum = res.installments.reduce((s, it) => s + it.amount, 0);
  assert.equal(sum, 1250);
});

test('installments: validation rejects impossible schedules', () => {
  // First 11 installments = 1100 >= remaining 1000 => invalid
  assert.equal(
    buildInstallmentSchedule({
      totalAmount: 1200,
      downPayment: 200,
      count: 12,
      installmentAmount: 100,
      firstDueDate: '2026-01-01',
    }).valid,
    false
  );
  // Down payment >= total => invalid
  assert.equal(
    buildInstallmentSchedule({
      totalAmount: 500,
      downPayment: 500,
      count: 5,
      installmentAmount: 100,
      firstDueDate: '2026-01-01',
    }).valid,
    false
  );
  // Zero count => invalid
  assert.equal(
    buildInstallmentSchedule({
      totalAmount: 500,
      downPayment: 100,
      count: 0,
      installmentAmount: 100,
      firstDueDate: '2026-01-01',
    }).valid,
    false
  );
});

test('installments: payment lifecycle, remaining balance, and reports (overdue/paid/due_month/rep)', () => {
  const sched = buildInstallmentSchedule({
    totalAmount: 1350,
    downPayment: 200,
    count: 12,
    installmentAmount: 100,
    firstDueDate: '2026-10-15',
    decimals: 3,
  });
  let plan: InstallmentPlan = {
    id: 'p1',
    planNumber: 'INS-0001',
    tenantId: 't1',
    branchId: 'b1',
    invoiceId: 'inv1',
    invoiceNumber: 'INV-1001',
    customerId: 'c1',
    customerName: 'عميل التقسيط',
    salesRepId: 'rep1',
    salesRepName: 'المندوب أحمد',
    totalAmount: 1350,
    downPayment: 200,
    financedAmount: 1150,
    installmentCount: 12,
    baseInstallmentAmount: 100,
    lastInstallmentAmount: 50,
    firstDueDate: '2026-10-15',
    installments: sched.installments,
    totalPaidInstallments: 0,
    remainingBalance: 1150,
    status: 'active',
    createdAt: '2026-10-01T10:00:00Z',
    updatedAt: '2026-10-01T10:00:00Z',
  };

  assert.equal(getRemainingAfterInstallment(plan, 1, 3), 1050);
  assert.equal(getRemainingAfterInstallment(plan, 12, 3), 0);

  // Pay #1 in full (100)
  const p1 = applyInstallmentPayment(plan, 1, 100, {
    channel: 'cash',
    voucherNumber: 'RV-1',
    paidAt: '2026-10-15T12:00:00Z',
    decimals: 3,
  });
  assert.equal(p1.ok, true);
  plan = p1.plan!;
  assert.equal(plan.totalPaidInstallments, 100);
  assert.equal(plan.remainingBalance, 1050);
  assert.equal(plan.installments[0].status, 'paid');

  // Partial pay #2 (40 of 100)
  const p2 = applyInstallmentPayment(plan, 2, 40, {
    channel: 'bank',
    voucherNumber: 'RV-2',
    paidAt: '2026-11-20T12:00:00Z',
    decimals: 3,
  });
  assert.equal(p2.ok, true);
  plan = p2.plan!;
  assert.equal(plan.totalPaidInstallments, 140);
  assert.equal(plan.remainingBalance, 1010);
  assert.equal(plan.installments[1].status, 'partial');

  // Overpayment rejected
  assert.equal(applyInstallmentPayment(plan, 2, 61, { channel: 'cash', decimals: 3 }).ok, false);

  const rep = buildInstallmentReports([plan], {
    todayIso: '2026-12-20',
    month: '2026-12',
    dateFrom: '2026-10-01',
    dateTo: '2026-12-31',
    decimals: 3,
  });
  assert.equal(rep.paidItems.length, 1); // #1 paid
  assert.equal(rep.overdueItems.length, 2); // #2 (remaining 60) + #3 (2026-12-15, remaining 100)
  assert.equal(rep.totals.overdueAmount, 160);
  assert.equal(rep.dueMonthItems.length, 1); // #3 due 2026-12-15
  assert.equal(rep.repSummaries.length, 1);
  assert.equal(rep.repSummaries[0].collectedAmount, 140);
  assert.equal(rep.repSummaries[0].remainingAmount, 1010);
  assert.equal(rep.repCollections.length, 2);
  assert.equal(rep.totals.repCollectionsTotal, 140);
});

test('installments E2E accounting: down payment cash + credit AR + receipt voucher stay balanced', () => {
  const branch = { id: 'b_ins', tenantId: 't_ins', name: 'فرع التقسيط', code: 'INS', phone: '', address: '', printerIp: '', active: true };
  const cust = { id: 'c_ins', tenantId: 't_ins', name: 'عميل تقسيط', phone: '555', loyaltyPoints: 0, openingBalance: 0, totalSpent: 0, createdAt: '2026-12-01T08:00:00Z' };
  const pms: PaymentMethod[] = [
    { id: 'pm_cash', tenantId: 't_ins', name: 'نقدي', type: 'cash', active: true, sortOrder: 1 },
    { id: 'pm_credit', tenantId: 't_ins', name: 'آجل', type: 'credit', active: true, sortOrder: 2 },
  ];
  const shift: Shift = {
    id: 'sh_ins_1',
    tenantId: 't_ins',
    branchId: 'b_ins',
    userId: 'u1',
    userName: 'cashier',
    status: 'closed',
    openingCash: 0,
    expectedCash: 200,
    closingCash: 200,
    totalSales: 1350,
    totalReturns: 0,
    totalExpenses: 0,
    invoiceCount: 1,
    openedAt: '2026-12-01T08:00:00Z',
    closedAt: '2026-12-01T20:00:00Z',
    events: [],
  };
  const inv: Invoice = {
    id: 'inv_ins_1',
    uuid: 'u_ins_1',
    tenantId: 't_ins',
    branchId: 'b_ins',
    shiftId: 'sh_ins_1',
    userId: 'u1',
    userName: 'cashier',
    customerId: 'c_ins',
    customerName: 'عميل تقسيط',
    invoiceNumber: 'INS-INV-1',
    type: 'sale',
    invoiceCategory: 'cash',
    isInstallment: true,
    collectionStatus: 'partial',
    collectedAmount: 300,
    status: 'completed',
    subtotal: 1350,
    discount: 0,
    tax: 0,
    netTotal: 1350,
    items: [
      { productId: 'p1', variantId: 'v1', productName: 'جهاز', variantName: 'قياسي', unitName: 'حبة', barcode: '1', qty: 1, unitPrice: 1350, cost: 900, lineTotal: 1350 },
    ],
    payments: [
      { paymentMethodId: 'pm_cash', methodName: 'نقدي (مقدم تقسيط)', amount: 200 },
      { paymentMethodId: 'pm_credit', methodName: 'آجل (تقسيط)', amount: 1150 },
    ],
    createdOffline: false,
    syncStatus: 'synced',
    deviceId: 'dev1',
    createdAt: '2026-12-01T10:00:00Z',
  };
  const receiptVoucher: AccountingVoucher = {
    id: 'rv_ins_1',
    tenantId: 't_ins',
    branchId: 'b_ins',
    voucherNumber: 'RV-2612-0001',
    type: 'receipt',
    channel: 'cash',
    fromAccountId: 'coa_110301',
    toAccountId: 'coa_110101',
    fromAccount: '120301 · حسابات العملاء (مبيعات آجلة)',
    toAccount: '120101 · الصندوق النقدي الرئيسي (خزينة الورديات)',
    category: 'تحصيل قسط فاتورة',
    partyType: 'customer',
    partyId: 'c_ins',
    partyName: 'عميل تقسيط',
    amount: 100,
    referenceNo: 'INS-INV-1 · قسط 1/12',
    linkedInvoiceId: 'inv_ins_1',
    notes: 'تحصيل قسط 1 من 12',
    userId: 'u1',
    userName: 'admin',
    status: 'posted',
    createdAt: '2026-12-15T12:00:00Z',
  };

  assert.equal(computeInvoiceCashAmount(inv, pms), 200);
  assert.equal(computeInvoiceCreditAmount(inv, pms), 1150);
  assert.equal(computeVoucherCustomerArDelta(receiptVoucher), -100);

  const snap = computeAccountingSnapshot({
    branchFilter: 'all',
    branches: [branch],
    warehouses: [],
    customers: [cust],
    invoices: [inv],
    purchases: [],
    expenses: [],
    warehouseInvoices: [],
    accountingVouchers: [receiptVoucher],
    paymentMethods: pms,
    suppliers: [],
    products: [],
    shifts: [shift],
    shiftClosingMode: 'closed_only',
    decimals: 3,
  });

  // Cash = 200 (down payment) + 100 (installment #1) = 300
  assert.equal(snap.cashBalance, 300);
  // Customer AR = 1150 (remaining financed) - 100 (installment #1) = 1050
  assert.equal(snap.customerReceivables, 1050);
  assert.equal(snap.analytical.customers[0].netReceivable, 1050);
  assert.equal(snap.netSales, 1350);
  assert.equal(snap.cogs, 900);
  assert.equal(snap.trialBalance.isBalanced, true);
  assert.equal(snap.closingStatements.balanceSheet.isBalanced, true);
});

test('standalone installment invoice: posts directly to GL even while an unrelated POS shift is open', () => {
  const branch = { id: 'b_st', tenantId: 't_st', name: 'فرع رئيسي', code: 'ST', phone: '', address: '', printerIp: '', active: true };
  const cust = { id: 'c_st', tenantId: 't_st', name: 'عميل مستقل', phone: '500', loyaltyPoints: 0, openingBalance: 0, totalSpent: 0, createdAt: '2026-12-01T08:00:00Z' };
  const pms: PaymentMethod[] = [
    { id: 'pm_cash', tenantId: 't_st', name: 'نقدي', type: 'cash', active: true, sortOrder: 1 },
    { id: 'pm_credit', tenantId: 't_st', name: 'آجل', type: 'credit', active: true, sortOrder: 2 },
  ];
  const openPosShift: Shift = {
    id: 'sh_open_unrelated',
    tenantId: 't_st',
    branchId: 'b_st',
    userId: 'u1',
    userName: 'cashier',
    status: 'open',
    openingCash: 100,
    expectedCash: 150,
    closingCash: null,
    totalSales: 50,
    totalReturns: 0,
    totalExpenses: 0,
    invoiceCount: 1,
    openedAt: '2026-12-10T08:00:00Z',
    closedAt: null,
    events: [],
  };
  const openPosInvoice: Invoice = {
    id: 'inv_pos_open',
    uuid: 'u_pos_open',
    tenantId: 't_st',
    branchId: 'b_st',
    shiftId: 'sh_open_unrelated',
    userId: 'u1',
    userName: 'cashier',
    customerId: 'c_st',
    customerName: 'عميل مستقل',
    invoiceNumber: 'POS-OPEN-1',
    type: 'sale',
    invoiceCategory: 'cash',
    status: 'completed',
    subtotal: 50,
    discount: 0,
    tax: 0,
    netTotal: 50,
    items: [
      { productId: 'p1', variantId: 'v1', productName: 'صنف وردية', variantName: 'عادي', unitName: 'حبة', barcode: '1', qty: 1, unitPrice: 50, cost: 30, lineTotal: 50 },
    ],
    payments: [{ paymentMethodId: 'pm_cash', methodName: 'نقدي', amount: 50 }],
    createdOffline: false,
    syncStatus: 'synced',
    deviceId: 'dev1',
    createdAt: '2026-12-10T09:00:00Z',
  };
  const standaloneInv: Invoice = {
    id: 'inv_st_ins',
    uuid: 'u_st_ins',
    tenantId: 't_st',
    branchId: 'b_st',
    shiftId: '',
    userId: 'u1',
    userName: 'admin',
    customerId: 'c_st',
    customerName: 'عميل مستقل',
    invoiceNumber: 'INS-ST-1001',
    type: 'sale',
    invoiceCategory: 'cash',
    isInstallment: true,
    collectionStatus: 'partial',
    collectedAmount: 300,
    status: 'completed',
    subtotal: 1350,
    discount: 0,
    tax: 0,
    netTotal: 1350,
    items: [
      { productId: 'p2', variantId: 'v2', productName: 'جهاز تقسيط', variantName: 'قياسي', unitName: 'حبة', barcode: '2', qty: 1, unitPrice: 1350, cost: 900, lineTotal: 1350 },
    ],
    payments: [
      { paymentMethodId: 'pm_cash', methodName: 'نقدي (مقدم تقسيط)', amount: 200 },
      { paymentMethodId: 'pm_credit', methodName: 'آجل (تقسيط)', amount: 1150 },
    ],
    createdOffline: false,
    syncStatus: 'synced',
    deviceId: 'dev1',
    createdAt: '2026-12-10T10:00:00Z',
  };
  const receiptVoucher: AccountingVoucher = {
    id: 'rv_st_1',
    tenantId: 't_st',
    branchId: 'b_st',
    voucherNumber: 'RV-ST-0001',
    type: 'receipt',
    channel: 'cash',
    fromAccountId: 'coa_110301',
    toAccountId: 'coa_110101',
    fromAccount: '120301 · حسابات العملاء (مبيعات آجلة)',
    toAccount: '120101 · الصندوق النقدي الرئيسي (خزينة الورديات)',
    category: 'تحصيل قسط فاتورة',
    partyType: 'customer',
    partyId: 'c_st',
    partyName: 'عميل مستقل',
    amount: 100,
    referenceNo: 'INS-ST-1001 · قسط 1/12',
    linkedInvoiceId: 'inv_st_ins',
    notes: 'قسط 1 من 12',
    userId: 'u1',
    userName: 'admin',
    status: 'posted',
    createdAt: '2026-12-10T12:00:00Z',
  };

  const closedSet = getClosedShiftIdSet([openPosShift]);
  assert.equal(isInvoicePostedToLedger(standaloneInv, closedSet), true);
  assert.equal(isInvoicePostedToLedger(openPosInvoice, closedSet), false);

  const snap = computeAccountingSnapshot({
    branchFilter: 'all',
    branches: [branch],
    warehouses: [],
    customers: [cust],
    invoices: [openPosInvoice, standaloneInv],
    purchases: [],
    expenses: [],
    warehouseInvoices: [],
    accountingVouchers: [receiptVoucher],
    paymentMethods: pms,
    suppliers: [],
    products: [],
    shifts: [openPosShift],
    shiftClosingMode: 'closed_only',
    decimals: 3,
  });

  // Only standalone installment invoice + receipt voucher post; open POS shift stays excluded
  assert.equal(snap.pendingOpenShifts.count, 0);
  assert.equal(snap.netSales, 1350);
  assert.equal(snap.cogs, 900);
  assert.equal(snap.cashBalance, 300); // 200 down payment + 100 installment #1
  assert.equal(snap.customerReceivables, 1050); // 1150 credit - 100 installment #1
  assert.equal(snap.analytical.customers[0].netReceivable, 1050);
  assert.equal(snap.trialBalance.isBalanced, true);
  assert.equal(snap.closingStatements.balanceSheet.isBalanced, true);
  assert.ok(Math.abs(snap.closingStatements.balanceSheet.difference) < 0.001);
});

test('opening balances: customer and supplier fixed & installment schedule modes balance GL and analytical ledgers', () => {
  const branch = { id: 'b_op', tenantId: 't_op', name: 'فرع الأرصدة', code: 'OP', phone: '', address: '', printerIp: '', active: true };
  const custFixed = {
    id: 'c_fixed',
    tenantId: 't_op',
    name: 'عميل مبلغ ثابت',
    phone: '501',
    loyaltyPoints: 0,
    openingBalance: 250,
    openingBalanceMode: 'fixed' as const,
    openingBalanceDate: '2026-01-01',
    totalSpent: 0,
    createdAt: '2026-01-01T00:00:00Z',
  };
  const custInst = {
    id: 'c_inst',
    tenantId: 't_op',
    name: 'عميل جدول أقساط',
    phone: '502',
    loyaltyPoints: 0,
    openingBalance: 999, // ignored when mode === 'installments'
    openingBalanceMode: 'installments' as const,
    openingBalanceDate: '2026-01-01',
    openingBalanceInstallments: [
      { number: 1, amount: 150, dueDate: '2026-02-01', notes: 'قسط 1' },
      { number: 2, amount: 150, dueDate: '2026-03-01', notes: 'قسط 2' },
      { number: 3, amount: 100, dueDate: '2026-04-01', notes: 'دفعة أخيرة' },
    ],
    totalSpent: 0,
    createdAt: '2026-01-01T00:00:00Z',
  };
  const supFixed = {
    id: 's_fixed',
    tenantId: 't_op',
    name: 'مورد مبلغ ثابت',
    phone: '601',
    taxNumber: '',
    openingBalance: 180,
    openingBalanceMode: 'fixed' as const,
    openingBalanceDate: '2026-01-01',
    createdAt: '2026-01-01T00:00:00Z',
  };
  const supInst = {
    id: 's_inst',
    tenantId: 't_op',
    name: 'مورد جدول أقساط',
    phone: '602',
    taxNumber: '',
    openingBalance: 500, // ignored when mode === 'installments'
    openingBalanceMode: 'installments' as const,
    openingBalanceDate: '2026-01-01',
    openingBalanceInstallments: [
      { number: 1, amount: 120, dueDate: '2026-02-15' },
      { number: 2, amount: 200, dueDate: '2026-03-15' },
    ],
    createdAt: '2026-01-01T00:00:00Z',
  };

  const snap = computeAccountingSnapshot({
    branchFilter: 'all',
    branches: [branch],
    warehouses: [],
    customers: [custFixed, custInst],
    invoices: [],
    purchases: [],
    expenses: [],
    warehouseInvoices: [],
    accountingVouchers: [],
    paymentMethods: [],
    suppliers: [supFixed, supInst],
    products: [],
    shifts: [],
    shiftClosingMode: 'closed_only',
    decimals: 3,
  });

  // Customers: 250 + (150 + 150 + 100) = 650
  assert.equal(snap.customerReceivables, 650);
  assert.equal(snap.analytical.customers.find((c) => c.customerId === 'c_fixed')?.netReceivable, 250);
  assert.equal(snap.analytical.customers.find((c) => c.customerId === 'c_inst')?.netReceivable, 400);

  // Suppliers: 180 + (120 + 200) = 500
  assert.equal(snap.supplierPayables, 500);
  assert.equal(snap.analytical.suppliers.find((s) => s.supplierId === 's_fixed')?.netPayable, 180);
  assert.equal(snap.analytical.suppliers.find((s) => s.supplierId === 's_inst')?.netPayable, 320);

  // Trial Balance & Balance Sheet strictly balanced to 0.000
  assert.equal(snap.trialBalance.isBalanced, true);
  assert.equal(snap.closingStatements.balanceSheet.isBalanced, true);
  assert.ok(Math.abs(snap.trialBalance.totalDebit - snap.trialBalance.totalCredit) < 0.001);
  assert.ok(Math.abs(snap.closingStatements.balanceSheet.difference) < 0.001);
});

test('installments editing: protects paid/partial installments while rebuilding or editing remaining unpaid schedule', () => {
  const initial = buildInstallmentSchedule({
    totalAmount: 1350,
    downPayment: 200,
    count: 12,
    installmentAmount: 100,
    firstDueDate: '2026-01-15',
    decimals: 3,
  });
  let plan: InstallmentPlan = {
    id: 'p_edit',
    planNumber: 'INS-EDIT',
    tenantId: 't1',
    branchId: 'b1',
    invoiceId: 'inv_edit',
    invoiceNumber: 'INV-EDIT',
    customerId: 'c1',
    customerName: 'عميل تعديل',
    salesRepId: 'rep1',
    salesRepName: 'أحمد',
    salesRepPhone: '99112233',
    totalAmount: 1350,
    downPayment: 200,
    financedAmount: 1150,
    installmentCount: 12,
    baseInstallmentAmount: 100,
    lastInstallmentAmount: 50,
    firstDueDate: '2026-01-15',
    installments: initial.installments,
    totalPaidInstallments: 0,
    remainingBalance: 1150,
    status: 'active',
    createdAt: '2026-01-01T10:00:00Z',
    updatedAt: '2026-01-01T10:00:00Z',
  };

  // Pay #1 in full (100) and #2 partially (40 of 100)
  plan = applyInstallmentPayment(plan, 1, 100, { channel: 'cash', voucherNumber: 'RV-1', decimals: 3 }).plan!;
  plan = applyInstallmentPayment(plan, 2, 40, { channel: 'bank', voucherNumber: 'RV-2', decimals: 3 }).plan!;

  assert.equal(isInstallmentFullyPaid(plan.installments[0]), true);
  assert.equal(hasInstallmentPayments(plan.installments[1]), true);
  assert.equal(isInstallmentFullyPaid(plan.installments[1]), false);
  assert.equal(hasInstallmentPayments(plan.installments[2]), false);

  // Remaining pool for unpaid rows = 1150 - (100 + 100) = 950
  // Rebuild remaining unpaid rows into 5 installments of 200 => 4 x 200 + 150
  const rebuilt = rebuildRemainingSchedule({
    plan,
    remainingCount: 5,
    baseInstallmentAmount: 200,
    firstRemainingDueDate: '2026-03-15',
    decimals: 3,
  });
  assert.equal(rebuilt.ok, true);
  assert.equal(rebuilt.installments!.length, 7); // 2 protected + 5 new unpaid
  assert.equal(rebuilt.installments![0].amount, 100);
  assert.equal(rebuilt.installments![0].paidAmount, 100);
  assert.equal(rebuilt.installments![1].amount, 100);
  assert.equal(rebuilt.installments![1].paidAmount, 40);
  assert.equal(rebuilt.installments![2].amount, 200);
  assert.equal(rebuilt.installments![6].amount, 150);
  assert.equal(rebuilt.installments![6].isLastAdjusted, true);

  // Applying rebuilt schedule preserves paid/partial payments & updates count/rep phone
  const saved = applyManualScheduleEdit(plan, rebuilt.installments!, {
    salesRepPhone: '99887766',
    decimals: 3,
  });
  assert.equal(saved.ok, true);
  plan = saved.plan!;
  assert.equal(plan.installmentCount, 7);
  assert.equal(plan.totalPaidInstallments, 140);
  assert.equal(plan.remainingBalance, 1010);
  assert.equal(plan.salesRepPhone, '99887766');

  // Reject modifying fully paid row #1
  const badPaidEdit = plan.installments.map((r, i) => (i === 0 ? { ...r, amount: 90 } : r));
  assert.equal(applyManualScheduleEdit(plan, badPaidEdit, { decimals: 3 }).ok, false);

  // Reject deleting partially paid row #2
  const badDelPartial = plan.installments.filter((_, i) => i !== 1);
  assert.equal(applyManualScheduleEdit(plan, badDelPartial, { decimals: 3 }).ok, false);

  // Reject shrinking partially paid row #2 below paidAmount (40)
  const badShrinkPartial = plan.installments.map((r, i) => (i === 1 ? { ...r, amount: 30 } : r));
  assert.equal(applyManualScheduleEdit(plan, badShrinkPartial, { decimals: 3 }).ok, false);

  // Reject sum mismatch
  const badSum = plan.installments.map((r, i) => (i === 6 ? { ...r, amount: 999 } : r));
  assert.equal(applyManualScheduleEdit(plan, badSum, { decimals: 3 }).ok, false);

  // Valid invoice total increase: +100 (total 1450, down 200 => financed 1250), put +100 on last unpaid installment
  const upgradedRows = plan.installments.map((r, i) => (i === 6 ? { ...r, amount: r.amount + 100 } : r));
  const upgraded = applyManualScheduleEdit(plan, upgradedRows, {
    targetTotalAmount: 1450,
    targetDownPayment: 200,
    targetFinancedAmount: 1250,
    decimals: 3,
  });
  assert.equal(upgraded.ok, true);
  assert.equal(upgraded.plan!.financedAmount, 1250);
  assert.equal(upgraded.plan!.remainingBalance, 1110); // 1250 - 140 paid
  assert.equal(upgraded.plan!.installments[6].amount, 250);
});

test('installment fixed product commission + collection commission % with zero double counting', () => {
  const products = [
    {
      id: 'prod_1',
      tenantId: 't1',
      categoryId: 'cat1',
      name: 'منتج 1',
      branchIds: ['b1'],
      variants: [
        {
          id: 'var_1',
          sku: 'SKU-1',
          barcode: '111',
          name: 'حبة',
          unitId: 'u1',
          cost: 120,
          price: 200,
          stockByBranch: { b1: 10 },
          lowStockThreshold: 2,
          salesRepCommission: 10,
        },
      ],
      active: true,
    },
  ] as any;

  const rep = {
    id: 'rep_1',
    tenantId: 't1',
    code: 'REP-01',
    name: 'مندوب 1',
    phone: '555000111',
    branchId: 'b1',
    commissionRate: 5, // regular fallback rate (only applies to non-installment sales)
    installmentCollectionCommissionRate: 10, // 10% on installment collections
    active: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  };

  // Snapshot fallback from variant when item has no salesRepCommission yet
  assert.equal(
    computeItemsFixedCommission(
      [{ productId: 'prod_1', variantId: 'var_1', productName: 'منتج 1', variantName: 'حبة', unitName: 'حبة', barcode: '111', qty: 1, unitPrice: 200, cost: 120, lineTotal: 200 }],
      products,
      3
    ),
    10
  );

  // Snapshot on item overrides variant live edit & scales with qty (edit qty -> 2 => 20)
  assert.equal(
    computeItemsFixedCommission(
      [{ productId: 'prod_1', variantId: 'var_1', productName: 'منتج 1', variantName: 'حبة', unitName: 'حبة', barcode: '111', qty: 2, unitPrice: 200, cost: 120, salesRepCommission: 10, lineTotal: 400 }],
      products,
      3
    ),
    20
  );

  const sched = buildInstallmentSchedule({
    totalAmount: 200,
    downPayment: 0,
    count: 10,
    installmentAmount: 20,
    firstDueDate: '2026-05-01',
    decimals: 3,
  });
  assert.equal(sched.valid, true);

  let plan: InstallmentPlan = {
    id: 'plan_comm_1',
    planNumber: 'INS-COMM-1',
    tenantId: 't1',
    branchId: 'b1',
    invoiceId: 'inv_inst_1',
    invoiceNumber: 'INV-INST-1',
    customerId: 'c1',
    customerName: 'عميل 1',
    salesRepId: 'rep_1',
    salesRepName: 'مندوب 1',
    productFixedCommissionTotal: 10,
    collectionCommissionRateSnapshot: 10,
    totalAmount: 200,
    downPayment: 0,
    financedAmount: 200,
    installmentCount: 10,
    baseInstallmentAmount: 20,
    lastInstallmentAmount: 20,
    firstDueDate: '2026-05-01',
    installments: sched.installments,
    totalPaidInstallments: 0,
    remainingBalance: 200,
    status: 'active',
    createdByUserId: 'u1',
    createdByUserName: 'Admin',
    createdAt: '2026-04-01T10:00:00.000Z',
    updatedAt: '2026-04-01T10:00:00.000Z',
  };

  // Collect 1 installment of 20
  const payRes = applyInstallmentPayment(plan, 1, 20, {
    channel: 'cash',
    voucherId: 'v_inst_1',
    voucherNumber: 'RV-INST-1',
    salesRepId: 'rep_1',
    salesRepName: 'مندوب 1',
    paidAt: '2026-05-05T12:00:00.000Z',
    decimals: 3,
  });
  assert.equal(payRes.ok, true);
  plan = payRes.plan!;

  // 1) Verify installment reports math
  const reports = buildInstallmentReports([plan], {
    todayIso: '2026-05-10',
    month: '2026-05',
    dateFrom: '2026-05-01',
    dateTo: '2026-05-31',
    decimals: 3,
    salesReps: [rep],
  });
  const repSum = reports.repSummaries.find((r) => r.repId === 'rep_1')!;
  assert.equal(repSum.fixedProductCommission, 10);
  assert.equal(repSum.collectionCommissionRate, 10);
  assert.equal(repSum.collectionCommissionEarned, 2); // 10% of 20
  assert.equal(repSum.totalCommissionEarned, 12);
  assert.equal(reports.repCollections.length, 1);
  assert.equal(reports.repCollections[0].commissionRate, 10);
  assert.equal(reports.repCollections[0].commissionAmount, 2);

  // 2) Verify accountingEngine math + ZERO double counting against regular sales
  const paymentMethods: PaymentMethod[] = [
    { id: 'pm_cash', name: 'نقدي', type: 'cash', active: true } as PaymentMethod,
    { id: 'pm_credit', name: 'آجل', type: 'credit', active: true } as PaymentMethod,
  ];
  const invoices = [
    {
      id: 'inv_inst_1',
      uuid: 'inv_inst_1',
      tenantId: 't1',
      branchId: 'b1',
      shiftId: '',
      userId: 'u1',
      userName: 'Admin',
      customerId: 'c1',
      customerName: 'عميل 1',
      salesRepId: 'rep_1',
      salesRepName: 'مندوب 1',
      invoiceNumber: 'INV-INST-1',
      type: 'sale',
      invoiceCategory: 'cash',
      isInstallment: true,
      installmentPlanId: 'plan_comm_1',
      status: 'completed',
      subtotal: 200,
      discount: 0,
      tax: 0,
      netTotal: 200,
      items: [
        {
          productId: 'prod_1',
          variantId: 'var_1',
          productName: 'منتج 1',
          variantName: 'حبة',
          unitName: 'حبة',
          barcode: '111',
          qty: 1,
          unitPrice: 200,
          cost: 120,
          salesRepCommission: 10,
          lineTotal: 200,
        },
      ],
      payments: [{ paymentMethodId: 'pm_credit', methodName: 'آجل (تقسيط)', amount: 200 }],
      createdAt: '2026-05-02T10:00:00.000Z',
    },
    {
      id: 'inv_reg_1',
      uuid: 'inv_reg_1',
      tenantId: 't1',
      branchId: 'b1',
      shiftId: '',
      userId: 'u1',
      userName: 'Admin',
      customerId: 'c1',
      customerName: 'عميل 1',
      salesRepId: 'rep_1',
      salesRepName: 'مندوب 1',
      invoiceNumber: 'INV-REG-1',
      type: 'sale',
      invoiceCategory: 'cash',
      status: 'completed',
      subtotal: 100,
      discount: 0,
      tax: 0,
      netTotal: 100,
      items: [],
      payments: [{ paymentMethodId: 'pm_cash', methodName: 'نقدي', amount: 100 }],
      createdAt: '2026-05-03T10:00:00.000Z',
    },
  ] as any;
  const vouchers = [
    {
      id: 'v_inst_1',
      tenantId: 't1',
      branchId: 'b1',
      voucherNumber: 'RV-INST-1',
      type: 'receipt',
      channel: 'cash',
      category: 'تحصيل قسط فاتورة',
      partyType: 'customer',
      partyId: 'c1',
      partyName: 'عميل 1',
      salesRepId: 'rep_1',
      salesRepName: 'مندوب 1',
      linkedInvoiceId: 'inv_inst_1',
      referenceNo: 'INV-INST-1',
      amount: 20,
      status: 'posted',
      userId: 'u1',
      userName: 'Admin',
      createdAt: '2026-05-05T12:00:00.000Z',
    },
  ] as any;

  const snap = computeAccountingSnapshot({
    branchFilter: 'all',
    dateFrom: '2026-05-01',
    dateTo: '2026-05-31',
    invoices,
    purchases: [],
    expenses: [],
    warehouseInvoices: [],
    accountingVouchers: vouchers,
    paymentMethods,
    suppliers: [],
    products,
    shifts: [],
    salesReps: [rep],
    installmentPlans: [plan],
    decimals: 3,
  });

  const repAnalytic = snap.analytical.salesReps.find((r) => r.salesRepId === 'rep_1')!;
  assert.equal(repAnalytic.installmentProductFixedCommission, 10);
  assert.equal(repAnalytic.installmentCollectionsAmount, 20);
  assert.equal(repAnalytic.installmentCollectionCommissionRate, 10);
  assert.equal(repAnalytic.installmentCollectionCommissionEstimate, 2);
  // Regular fallback 5% applies ONLY to regular 100 cash invoice (= 5), NOT to installment 200 or installment receipt 20!
  assert.equal(repAnalytic.salesCommissionEstimate, 5);
  assert.equal(repAnalytic.commissionEstimate, 17); // 5 regular + 10 fixed + 2 installment collection
  // Gross financial totals remain exact
  assert.equal(repAnalytic.netSales, 300);
  assert.equal(repAnalytic.receiptsCollected, 20);
});

test('partial installment payment reuses same voucher number and bulk sequential vouchers stay unique', () => {
  const sched = buildInstallmentSchedule({
    totalAmount: 300,
    downPayment: 0,
    count: 3,
    installmentAmount: 100,
    firstDueDate: '2026-06-01',
    decimals: 3,
  });
  assert.equal(sched.valid, true);

  let plan: InstallmentPlan = {
    id: 'plan_partial_1',
    planNumber: 'INS-P-001',
    tenantId: 't1',
    branchId: 'b1',
    invoiceId: 'inv_p_1',
    invoiceNumber: 'INV-P-1',
    customerId: 'c1',
    customerName: 'عميل تجريبي',
    totalAmount: 300,
    downPayment: 0,
    financedAmount: 300,
    installmentCount: 3,
    baseInstallmentAmount: 100,
    lastInstallmentAmount: 100,
    firstDueDate: '2026-06-01',
    installments: sched.installments,
    totalPaidInstallments: 0,
    remainingBalance: 300,
    status: 'active',
    createdByUserId: 'u1',
    createdByUserName: 'Admin',
    createdAt: '2026-05-01T10:00:00.000Z',
    updatedAt: '2026-05-01T10:00:00.000Z',
  };

  assert.equal(getInstallmentVoucherNumber(plan.installments[0]), undefined);

  // First partial payment on installment #1: 40 out of 100
  const usedVouchers: string[] = [];
  const v1No = getNextSequentialVoucherNumber('receipt', usedVouchers);
  usedVouchers.push(v1No);
  const p1 = applyInstallmentPayment(plan, 1, 40, {
    channel: 'cash',
    voucherId: 'v_1',
    voucherNumber: v1No,
    paidAt: '2026-06-02T10:00:00.000Z',
    decimals: 3,
  });
  assert.equal(p1.ok, true);
  plan = p1.plan!;
  assert.equal(plan.installments[0].status, 'partial');
  assert.equal(plan.installments[0].paidAmount, 40);
  assert.equal(getInstallmentVoucherNumber(plan.installments[0]), v1No);

  // Reports expose active voucherNumber for partial installment
  const midReport = buildInstallmentReports([plan], { todayIso: '2026-06-05', decimals: 3 });
  const row1Mid = midReport.allRows.find((r) => r.installmentNumber === 1)!;
  assert.equal(row1Mid.voucherNumber, v1No);
  assert.equal(row1Mid.paidAmount, 40);
  assert.equal(row1Mid.remaining, 60);

  // Simulate bulk payment of remaining 60 on installment #1 (reuses v1No) + full 100 on installment #2 (new sequential voucher!)
  const reusedNo = getInstallmentVoucherNumber(plan.installments[0])!;
  assert.equal(reusedNo, v1No);
  const p2 = applyInstallmentPayment(plan, 1, 60, {
    channel: 'bank',
    voucherId: 'v_2',
    voucherNumber: reusedNo,
    paidAt: '2026-06-10T10:00:00.000Z',
    decimals: 3,
  });
  assert.equal(p2.ok, true);
  plan = p2.plan!;

  const v2No = getNextSequentialVoucherNumber('receipt', usedVouchers);
  usedVouchers.push(v2No);
  assert.notEqual(v2No, v1No);
  const p3 = applyInstallmentPayment(plan, 2, 100, {
    channel: 'bank',
    voucherId: 'v_3',
    voucherNumber: v2No,
    paidAt: '2026-06-10T10:00:00.000Z',
    decimals: 3,
  });
  assert.equal(p3.ok, true);
  plan = p3.plan!;

  assert.equal(plan.installments[0].status, 'paid');
  assert.equal(plan.installments[0].paidAmount, 100);
  assert.equal(plan.installments[0].payments.length, 2);
  assert.equal(plan.installments[0].payments[0].voucherNumber, v1No);
  assert.equal(plan.installments[0].payments[1].voucherNumber, v1No);
  assert.equal(getInstallmentVoucherNumber(plan.installments[1]), v2No);
  assert.equal(plan.totalPaidInstallments, 200);
  assert.equal(plan.remainingBalance, 100);
});

test('E2E audit: vat_input (120402) Balance Sheet inclusion + compound cost journal P&L & journalCount', () => {
  const tId = INITIAL_SEED.tenants[0].id;
  const branch = INITIAL_SEED.branches.filter((b) => b.tenantId === tId)[0];
  const vouchers: AccountingVoucher[] = [
    {
      id: 'v_vat_in_1',
      tenantId: tId,
      branchId: branch.id,
      voucherNumber: 'JRN-VAT-1',
      type: 'journal',
      channel: 'bank',
      fromAccount: 'متعدد دائن',
      toAccount: 'متعدد مدين',
      category: 'تسوية ضريبة مدخلات وتكلفة مركبة',
      partyType: 'other',
      amount: 115,
      notes: 'قيد مركب يختبر vat_input و cost',
      createdAt: '2026-06-15T10:00:00Z',
      userId: 'u1',
      userName: 'admin',
      status: 'posted',
      lines: [
        { accountId: 'coa_110402', accountCode: '120402', accountName: 'ضريبة المدخلات', debit: 15, credit: 0 },
        { accountId: 'coa_410101', accountCode: '410101', accountName: 'تكلفة المبيعات', debit: 100, credit: 0 },
        { accountId: 'coa_110201', accountCode: '120201', accountName: 'البنك', debit: 0, credit: 115 },
      ],
    },
  ];
  const snap = computeAccountingSnapshot({
    branchFilter: 'all',
    branches: [branch],
    warehouses: [],
    customers: [],
    invoices: [],
    purchases: [],
    expenses: [],
    warehouseInvoices: [],
    accountingVouchers: vouchers,
    paymentMethods: [],
    suppliers: [],
    products: [],
    shifts: [],
    shiftClosingMode: 'closed_only',
    decimals: 3,
  });

  assert.equal(snap.journalCount, 1);
  assert.equal(snap.journalTotal, 115);
  assert.equal(snap.closingStatements.balanceSheet.assets.currentAssets.vatInput, 15);
  assert.equal(snap.trialBalance.isBalanced, true);
  assert.equal(snap.closingStatements.balanceSheet.isBalanced, true);
  assert.ok(Math.abs(snap.closingStatements.balanceSheet.difference) < 0.001);
  const compEntry = snap.ledger.find((l) => l.referenceNo === 'JRN-VAT-1');
  assert.ok(compEntry);
  assert.equal(compEntry.pnlImpact, -100);
});

test('E2E audit: businessAnalytics excludes unpaid online orders and respects branch scope', () => {
  const prods = [
    {
      id: 'p_b1',
      name: 'صنف فرع 1',
      active: true,
      branchIds: ['b1'],
      variants: [{ id: 'v1', name: 'أساسي', sku: 'S1', price: 10, cost: 9, stockByBranch: { b1: 5 } }],
    },
    {
      id: 'p_b2',
      name: 'صنف فرع 2 فقط',
      active: true,
      branchIds: ['b2'],
      variants: [{ id: 'v2', name: 'أساسي', sku: 'S2', price: 10, cost: 9, stockByBranch: { b2: 20 } }],
    },
  ] as unknown as Product[];

  const invs = [
    {
      status: 'completed',
      type: 'sale',
      branchId: 'b1',
      isOnlineOrder: true,
      onlinePaymentStatus: 'pending',
      createdAt: new Date(NOW - 86_400_000).toISOString(),
      items: [{ productId: 'p_b1', variantId: 'v1', qty: 50, lineTotal: 500, cost: 450 }],
    },
  ] as unknown as Invoice[];

  const abcB1 = computeAbcAnalysis({ products: prods, invoices: invs, branchId: 'b1' });
  assert.equal(abcB1.summary.totalRevenue, 0);
  assert.equal(abcB1.rows.some((r) => r.productId === 'p_b2'), false);

  const fcB1 = computeStockoutForecast({ products: prods, invoices: invs, branchId: 'b1', nowMs: NOW });
  assert.equal(fcB1.some((r) => r.productId === 'p_b2'), false);
  assert.equal(fcB1.find((r) => r.productId === 'p_b1')?.soldInPeriod, 0);

  const lowMarginsB1 = findLowMarginVariants(prods, 20, 'b1');
  assert.equal(lowMarginsB1.length, 1);
  assert.equal(lowMarginsB1[0].productId, 'p_b1');
});

test('E2E audit: multi-warehouse stock transfers, adjustment, waste, and GL balance reconciliation', () => {
  const tId = INITIAL_SEED.tenants[0].id;
  const b1 = INITIAL_SEED.branches.filter((b) => b.tenantId === tId)[0];
  const whs: Warehouse[] = [
    { id: 'wh_m1', tenantId: tId, branchId: b1.id, code: 'W1', name: 'المخزن الرئيسي', type: 'main', isDefault: true, active: true, createdAt: '' },
    { id: 'wh_s1', tenantId: tId, branchId: b1.id, code: 'W2', name: 'مخزن فرعي', type: 'sub', isDefault: false, active: true, createdAt: '' },
  ];
  let variant: ProductVariant = {
    id: 'v_wh', sku: 'WH-1', barcode: '111', name: 'قطعة', unitId: 'u1', cost: 10, price: 20,
    stockByBranch: { [b1.id]: 0 }, stockByWarehouse: { wh_m1: 0, wh_s1: 0 }, lowStockThreshold: 1,
  };
  // Opening 10 -> Transfer 4 to wh_s1 -> Waste 1 -> Purchase 5 -> Sale 3 => Closing expected: 10 - 1 + 5 - 3 = 11 (wh_m1: 7, wh_s1: 4)
  variant = applyWarehouseStockChange(variant, whs, b1.id, 'wh_m1', 10, { allowNegative: false }).variant;
  variant = applyWarehouseStockChange(variant, whs, b1.id, 'wh_m1', -4, { allowNegative: false }).variant;
  variant = applyWarehouseStockChange(variant, whs, b1.id, 'wh_s1', 4, { allowNegative: false }).variant;
  variant = applyWarehouseStockChange(variant, whs, b1.id, 'wh_m1', -1, { allowNegative: false }).variant;
  variant = applyWarehouseStockChange(variant, whs, b1.id, 'wh_m1', 5, { allowNegative: false }).variant;
  variant = applyWarehouseStockChange(variant, whs, b1.id, 'wh_m1', -3, { allowNegative: false }).variant;

  assert.equal(getVariantWarehouseStock(variant, 'wh_m1', b1.id, whs), 7);
  assert.equal(getVariantWarehouseStock(variant, 'wh_s1', b1.id, whs), 4);
  assert.equal(variant.stockByBranch[b1.id], 11);

  const whInvoices: any[] = [
    {
      id: 'wi_open', tenantId: tId, branchId: b1.id, warehouseId: 'wh_m1', warehouseName: 'المخزن الرئيسي', referenceNo: 'OP-1',
      type: 'opening_balance', totalCostImpact: 100, userId: 'u1', userName: 'admin', createdAt: '2026-06-01T08:00:00Z',
      items: [{ productId: 'p_wh', variantId: 'v_wh', productName: 'صنف', variantName: 'قطعة', qty: 10, unitCost: 10, lineTotal: 100 }],
    },
    {
      id: 'wi_xfer', tenantId: tId, branchId: b1.id, warehouseId: 'wh_m1', warehouseName: 'المخزن الرئيسي',
      targetBranchId: b1.id, targetWarehouseId: 'wh_s1', targetWarehouseName: 'مخزن فرعي', referenceNo: 'TR-1',
      type: 'transfer', totalCostImpact: 40, userId: 'u1', userName: 'admin', createdAt: '2026-06-01T12:00:00Z',
      items: [{ productId: 'p_wh', variantId: 'v_wh', productName: 'صنف', variantName: 'قطعة', qty: 4, unitCost: 10, lineTotal: 40 }],
    },
    {
      id: 'wi_waste', tenantId: tId, branchId: b1.id, warehouseId: 'wh_m1', warehouseName: 'المخزن الرئيسي', referenceNo: 'WS-1',
      type: 'waste', totalCostImpact: -10, userId: 'u1', userName: 'admin', createdAt: '2026-06-02T08:00:00Z',
      items: [{ productId: 'p_wh', variantId: 'v_wh', productName: 'صنف', variantName: 'قطعة', qty: 1, unitCost: 10, lineTotal: 10 }],
    },
  ];
  const pur: PurchaseInvoice = {
    id: 'pur_wh', tenantId: tId, branchId: b1.id, supplierId: 'sup1', supplierName: 'مورد',
    referenceNo: 'PUR-WH', type: 'purchase', invoiceDate: '2026-06-03', totalAmount: 50, paidAmount: 50,
    items: [{ productId: 'p_wh', variantId: 'v_wh', productName: 'صنف', variantName: 'قطعة', qty: 5, unitCost: 10, lineTotal: 50 }],
    createdAt: '2026-06-03T08:00:00Z', userName: 'admin',
  };
  const snap = computeAccountingSnapshot({
    branchFilter: 'all',
    branches: [b1],
    warehouses: whs,
    customers: [],
    invoices: [],
    purchases: [pur],
    expenses: [],
    warehouseInvoices: whInvoices,
    accountingVouchers: [],
    paymentMethods: [],
    suppliers: [],
    products: [{ id: 'p_wh', tenantId: tId, categoryId: 'c1', name: 'صنف', branchIds: [b1.id], active: true, variants: [variant] } as unknown as Product],
    shifts: [],
    shiftClosingMode: 'closed_only',
    decimals: 3,
  });

  assert.equal(snap.openingInventoryCost, 100);
  assert.equal(snap.warehouseWasteLoss, 10);
  assert.equal(snap.trialBalance.isBalanced, true);
  assert.equal(snap.closingStatements.balanceSheet.isBalanced, true);
});

test('RBAC permissions: enforces role isolation across all 7 system roles', () => {
  assert.equal(hasPermission('super_admin', 'tenant.super_admin'), true);
  assert.equal(hasPermission('tenant_admin', 'tenant.super_admin'), false);
  assert.equal(hasPermission('cashier', 'pos.sell'), true);
  assert.equal(hasPermission('cashier', 'accounting.coa_manage'), false);
  assert.equal(hasPermission('warehouse', 'warehouse.transfer'), true);
  assert.equal(hasPermission('warehouse', 'pos.sell'), false);
  assert.equal(hasPermission('sales_rep', 'sales_reps.view_own'), true);
  assert.equal(hasPermission('sales_rep', 'installments.collect'), false);
  assert.equal(hasPermission('driver', 'driver.portal'), true);
  assert.equal(hasPermission('driver', 'store.manage'), false);
  assert.ok(DEFAULT_ROLE_TEMPLATES.some((t) => t.id === 'tpl_accountant'));
  assert.equal(ROLE_PERMISSIONS.cashier.includes('users.manage'), false);
});

async function runAsyncAuditTests() {
  // ExcelJS styled export -> re-import round-trip (products & delivery zones)
  const buf = await buildStyledExcelBuffer({
    filename: 'products-roundtrip.xlsx',
    sheets: [
      {
        name: 'الكتالوج',
        title: 'نموذج الكتالوج',
        headers: ['اسم المنتج', 'الباركود', 'التكلفة', 'سعر البيع', 'الكمية'],
        rows: [
          ['قهوة عربية', '6291001001', 2.5, 5.0, 24],
          ['شاي أخضر', '006291001002', 1.25, 3.0, 10],
        ],
      },
    ],
  });
  const parsedRows = await readExcelFileRows(buf, 'products-roundtrip.xlsx');
  assert.equal(parsedRows.length, 2);
  assert.equal(parsedRows[0]['اسم المنتج'], 'قهوة عربية');
  assert.equal(parsedRows[0]['سعر البيع'], 5);
  assert.equal(String(parsedRows[1]['الباركود']), '006291001002');
  passed += 1;
  console.log('PASS: excelExport: ExcelJS buildStyledExcelBuffer -> readExcelFileRows round-trip preserves Arabic text, numbers, and leading-zero barcodes');

  const csvSample = '\uFEFFاسم المنتج,الباركود,سعر البيع\nماء معدني,12345,0.250\n';
  const csvRows = await readExcelFileRows(new TextEncoder().encode(csvSample).buffer, 'catalog.csv');
  assert.equal(csvRows.length, 1);
  assert.equal(csvRows[0]['اسم المنتج'], 'ماء معدني');
  passed += 1;
  console.log('PASS: excelExport: UTF-8 BOM CSV import parser works cleanly');

  // Offline auth modes: PIN, arbitrary Password (1-char, Arabic, symbols, spaces, long), and Both
  const prevStorage = (globalThis as Record<string, unknown>).localStorage;
  const memMap = new Map<string, string>();
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: (k: string) => (memMap.has(k) ? memMap.get(k)! : null),
    setItem: (k: string, v: string) => { memMap.set(k, String(v)); },
    removeItem: (k: string) => { memMap.delete(k); },
    clear: () => { memMap.clear(); },
  };
  try {
    const pwdArabicComplex = 'مفتاح_المتجر!@# 2026 🚀 日本語';
    const pwdSingleChar = 'x';
    const pwdLong = 'A!#9'.repeat(16);

    const uPin: User = {
      id: 'u_off_pin',
      tenantId: 't1',
      branchId: 'b1',
      name: 'Pin User',
      email: 'p@t.com',
      role: 'cashier',
      authMode: 'pin',
      pinCode: '4321',
      hasPin: true,
      active: true,
    };
    const uPass: User = {
      id: 'u_off_pass',
      tenantId: 't1',
      branchId: 'b1',
      name: 'Pass User',
      email: 'w@t.com',
      role: 'branch_manager',
      authMode: 'password',
      pinCode: '',
      password: pwdArabicComplex,
      hasPassword: true,
      active: true,
    };
    const uBoth: User = {
      id: 'u_off_both',
      tenantId: 't1',
      branchId: 'b1',
      name: 'Both User',
      email: 'b@t.com',
      role: 'super_admin',
      authMode: 'both',
      pinCode: '7788',
      hasPin: true,
      password: pwdSingleChar,
      hasPassword: true,
      active: true,
    };
    const uLong: User = {
      id: 'u_off_long',
      tenantId: 't1',
      branchId: 'b1',
      name: 'Long Pass User',
      email: 'l@t.com',
      role: 'cashier',
      authMode: 'password',
      pinCode: '',
      password: pwdLong,
      hasPassword: true,
      active: true,
    };

    await syncOfflineUserCredentialConfig(uPin);
    await syncOfflineUserCredentialConfig(uPass);
    await syncOfflineUserCredentialConfig(uBoth);
    await syncOfflineUserCredentialConfig(uLong);

    // Simulate sanitized runtime users (no plaintext pinCode/password stored in React/IndexedDB)
    const sanitizedRoster: User[] = [uPin, uPass, uBoth, uLong].map((u) => ({
      ...u,
      pinCode: '',
      password: undefined,
    }));

    assert.equal(resolveEffectiveUserAuthMode(uPass), 'password');
    assert.equal(resolveEffectiveUserAuthMode(uBoth), 'both');

    assert.deepEqual((await findMatchingOfflineUsers(sanitizedRoster, '4321')).map((u) => u.id), ['u_off_pin']);
    assert.deepEqual((await findMatchingOfflineUsers(sanitizedRoster, pwdArabicComplex)).map((u) => u.id), ['u_off_pass']);
    assert.deepEqual((await findMatchingOfflineUsers(sanitizedRoster, '7788')).map((u) => u.id), ['u_off_both']);
    assert.deepEqual((await findMatchingOfflineUsers(sanitizedRoster, pwdSingleChar)).map((u) => u.id), ['u_off_both']);
    assert.deepEqual((await findMatchingOfflineUsers(sanitizedRoster, pwdLong)).map((u) => u.id), ['u_off_long']);

    // Mode switch from 'both' -> 'password' must immediately revoke offline PIN '7788'
    await syncOfflineUserCredentialConfig({
      ...uBoth,
      authMode: 'password',
      pinCode: '',
      hasPin: false,
      password: pwdArabicComplex + '_v2',
      hasPassword: true,
    });
    const switchedRoster = sanitizedRoster.map((u) =>
      u.id === 'u_off_both' ? { ...u, authMode: 'password' as const, hasPin: false, hasPassword: true } : u
    );
    assert.equal((await findMatchingOfflineUsers(switchedRoster, '7788')).length, 0);
    assert.deepEqual((await findMatchingOfflineUsers(switchedRoster, pwdArabicComplex + '_v2')).map((u) => u.id), ['u_off_both']);

    passed += 1;
    console.log('PASS: offlineAuth: supports PIN, arbitrary-length/Unicode/symbol password, both mode, and revokes old verifier on mode change');
  } finally {
    if (prevStorage === undefined) {
      delete (globalThis as Record<string, unknown>).localStorage;
    } else {
      (globalThis as Record<string, unknown>).localStorage = prevStorage;
    }
  }
}

runAsyncAuditTests()
  .then(() => {
    console.log(`\nALL ${passed} TESTS PASSED`);
  })
  .catch((err) => {
    console.error('TEST FAILURE:', err);
    process.exit(1);
  });



