import assert from 'node:assert/strict';
import {
  MONEY_SCALE,
  addCents,
  addMoney,
  applyCompoundDiscounts,
  applyPercentCents,
  computeTrendPercent,
  divCents,
  divMoney,
  evaluateSafeArithmetic,
  formatCents,
  fromCents,
  getNextSequentialInvoiceNumber,
  mulCents,
  mulMoney,
  roundMoney,
  subCents,
  subMoney,
  sumMoney,
  toCents,
} from '../src/utils/safeMath';

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

check('MONEY_SCALE is 1000 and toCents/fromCents avoid IEEE-754 drift', () => {
  assert.equal(MONEY_SCALE, 1000);
  assert.equal(toCents(0.1), 100);
  assert.equal(toCents(0.2), 200);
  assert.equal(toCents(1.005), 1005);
  assert.equal(toCents(-1.005), -1005);
  assert.equal(toCents('19.99'), 19990);
  assert.equal(toCents('12.345'), 12345);
  assert.equal(toCents(Number.NaN), 0);
  assert.equal(toCents(Number.POSITIVE_INFINITY), 0);
  assert.equal(Object.is(toCents(-0), 0), true);
  assert.equal(fromCents(300), 0.3);
  assert.equal(formatCents(300), '0.30');
  assert.equal(formatCents(12345, 3), '12.345');
  assert.equal(roundMoney(1.005, 2), 1.01);
});

check('0.1 + 0.2 === 0.3 via integer-cents and evaluateSafeArithmetic', () => {
  const centsSum = addCents(toCents(0.1), toCents(0.2));
  assert.equal(centsSum, 300);
  assert.equal(fromCents(centsSum) === 0.3, true);
  assert.equal(addMoney(0.1, 0.2) === 0.3, true);
  assert.equal(evaluateSafeArithmetic('0.1 + 0.2') === 0.3, true);
  assert.equal(sumMoney(Array(10).fill(0.1)) === 1, true);
  assert.equal(subMoney(0.3, 0.1) === 0.2, true);
  assert.equal(subCents(300, 100), 200);
});

check('Multiplication and division operate on exact scaled integers', () => {
  assert.equal(mulCents(19990, 3), 59970);
  assert.equal(mulCents(10000, 1.15), 11500);
  assert.equal(mulMoney(19.99, 3), 59.97);
  assert.equal(mulMoney(10, 1.15), 11.5);
  assert.equal(divCents(10000, 4), 2500);
  assert.equal(divCents(10000, 0), null);
  assert.equal(divMoney(10, 3), 3.333);
  assert.equal(divMoney(10, 0), null);
  assert.equal(applyPercentCents(100000, 15), 15000);
  assert.equal(applyPercentCents(33330, 10), 3333);
});

check('Invoice with 3 sequential discounts reconciles exactly (percent & mixed)', () => {
  const res1 = applyCompoundDiscounts(100, [10, 5, 2]);
  assert.equal(res1.originalCents, 100000);
  assert.equal(res1.discountsApplied.length, 3);
  assert.equal(res1.discountsApplied[0].discountAmount, 10);
  assert.equal(res1.discountsApplied[1].discountAmount, 4.5);
  assert.equal(res1.discountsApplied[2].discountAmount, 1.71);
  assert.equal(res1.totalDiscount, 16.21);
  assert.equal(res1.finalAmount, 83.79);
  assert.equal(res1.finalFormatted, '83.79');
  assert.equal(res1.totalDiscountCents + res1.finalCents, res1.originalCents);

  // Repeating/tricky cents case: 33.33 with 10%, 10%, 10%
  const res2 = applyCompoundDiscounts(33.33, [10, 10, 10]);
  assert.equal(res2.totalDiscountCents, 9033);
  assert.equal(res2.finalCents, 24297);
  assert.equal(res2.totalDiscountCents + res2.finalCents, res2.originalCents);
  assert.equal(addMoney(res2.totalDiscount, res2.finalAmount) === 33.33, true);

  // Mixed percent + fixed + percent discounts
  const res3 = applyCompoundDiscounts(200, [
    { type: 'percent', value: 10 }, // -20 -> 180
    { type: 'fixed', value: 30 },   // -30 -> 150
    { type: 'percent', value: 5 },  // -7.5 -> 142.5
  ]);
  assert.equal(res3.totalDiscount, 57.5);
  assert.equal(res3.finalAmount, 142.5);
  assert.equal(res3.finalFormatted, '142.50');
  assert.equal(res3.totalDiscountCents + res3.finalCents, res3.originalCents);

  // Over-discount clamped safely to 0
  const res4 = applyCompoundDiscounts(50, [{ type: 'fixed', value: 80 }, { type: 'percent', value: 10 }]);
  assert.equal(res4.finalCents, 0);
  assert.equal(res4.totalDiscountCents, 50000);
});

check('Backward compatibility of existing safeMath exports', () => {
  assert.equal(evaluateSafeArithmetic('2+3*4'), 14);
  assert.equal(evaluateSafeArithmetic('(2+3)*4'), 20);
  assert.equal(evaluateSafeArithmetic('10.5 / 2 - 1.25'), 4);
  assert.equal(evaluateSafeArithmetic('-5 + 12'), 7);
  assert.equal(evaluateSafeArithmetic('10 / 0'), null);
  assert.equal(evaluateSafeArithmetic('alert(1)'), null);
  assert.equal(evaluateSafeArithmetic('1.2.3+1'), null);
  assert.equal(evaluateSafeArithmetic(''), null);
  assert.equal(evaluateSafeArithmetic('1.005 * 100'), 100.5);
  assert.equal(getNextSequentialInvoiceNumber('RUH', ['INV-RUH-1005']), 'INV-RUH-1006');
  assert.equal(computeTrendPercent(120, 100), 20);
  assert.equal(computeTrendPercent(0, 0), null);
});

console.log(`\nALL P8-13 TESTS PASSED: ${passed}/${passed}`);
