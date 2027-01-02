/**
 * Fixed integer scale for monetary calculations (×1000 supports up to 3 decimal places such as KWD fils).
 */
export const MONEY_SCALE = 1000;

function normalizeNumericString(value: number | string): string | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    if (Object.is(value, -0) || value === 0) return '0';
    const raw = String(value);
    if (!/[eE]/.test(raw)) return raw;
    // Expand scientific notation cleanly without floating-point drift
    return value.toFixed(12).replace(/\.?0+$/, '');
  }
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return null;
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(trimmed)) {
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? normalizeNumericString(parsed) : null;
  }
  return trimmed;
}

/**
 * Converts a monetary amount into an exact integer scaled by `scale` (default ×1000).
 * Uses string-based decimal shifting to avoid IEEE-754 bugs like 1.005 * 1000 = 1004.9999999999999.
 */
export function toCents(value: number | string, scale = MONEY_SCALE): number {
  if (scale === 1000 || scale === 100 || scale === 10 || scale === 1) {
    const normalized = normalizeNumericString(value);
    if (normalized === null) return 0;
    const digits = scale === 1000 ? 3 : scale === 100 ? 2 : scale === 10 ? 1 : 0;
    const neg = normalized.startsWith('-');
    const absStr = normalized.replace(/^[+-]/, '');
    const [intPartRaw = '0', fracPartRaw = ''] = absStr.split('.');
    const intPart = intPartRaw || '0';
    const fracPadded = fracPartRaw.padEnd(digits + 1, '0');
    const keptFrac = digits > 0 ? fracPadded.slice(0, digits) : '';
    const nextDigit = Number(fracPadded[digits] || '0');
    let result = Number.parseInt(`${intPart}${keptFrac}` || '0', 10);
    if (nextDigit >= 5) result += 1;
    const signed = neg ? -result : result;
    return signed === 0 ? 0 : signed;
  }
  const num = Number(value);
  if (!Number.isFinite(num) || !Number.isFinite(scale) || scale <= 0) return 0;
  const rounded = Math.round(num * scale);
  return rounded === 0 ? 0 : rounded;
}

/**
 * Converts an integer-cents value (default scale ×1000) back to a clean JavaScript number.
 * Optionally rounds to a specified number of decimals.
 */
export function fromCents(cents: number, scale = MONEY_SCALE, decimals?: number): number {
  if (!Number.isFinite(cents) || !Number.isFinite(scale) || scale <= 0) return 0;
  const value = Math.round(cents) / scale;
  if (typeof decimals === 'number' && Number.isFinite(decimals) && decimals >= 0) {
    const d = Math.min(8, Math.floor(decimals));
    const factor = 10 ** d;
    const rounded = Math.round((value + Math.sign(value) * Number.EPSILON) * factor) / factor;
    return rounded === 0 ? 0 : rounded;
  }
  return value === 0 ? 0 : value;
}

/**
 * Formats an integer-cents value (default scale ×1000) as a fixed decimal string (default toFixed(2)).
 */
export function formatCents(cents: number, decimals = 2, scale = MONEY_SCALE): string {
  const safeDecimals = Number.isFinite(decimals) && decimals >= 0 ? Math.min(8, Math.floor(decimals)) : 2;
  return fromCents(cents, scale, safeDecimals).toFixed(safeDecimals);
}

/** Exact integer addition on scaled amounts. */
export function addCents(a: number, b: number): number {
  const res = Math.round(a) + Math.round(b);
  return res === 0 ? 0 : res;
}

/** Exact integer subtraction on scaled amounts. */
export function subCents(a: number, b: number): number {
  const res = Math.round(a) - Math.round(b);
  return res === 0 ? 0 : res;
}

function parseExactRational(value: number | string): { num: bigint; den: bigint } | null {
  const normalized = normalizeNumericString(value);
  if (normalized === null) return null;
  const neg = normalized.startsWith('-');
  const absStr = normalized.replace(/^[+-]/, '');
  const [intPart = '0', fracPart = ''] = absStr.split('.');
  const digits = `${intPart || '0'}${fracPart}`;
  const raw = BigInt(digits || '0');
  const den = 10n ** BigInt(fracPart.length);
  return { num: neg ? -raw : raw, den };
}

function roundDivBigInt(num: bigint, den: bigint): bigint {
  if (den === 0n) return 0n;
  const neg = (num < 0n) !== (den < 0n);
  const absNum = num < 0n ? -num : num;
  const absDen = den < 0n ? -den : den;
  const q = absNum / absDen;
  const r = absNum % absDen;
  const rounded = r * 2n >= absDen ? q + 1n : q;
  return neg ? -rounded : rounded;
}

/** Multiplies an integer-cents value by a numeric factor (qty, rate, tax multiplier) using exact integer math. */
export function mulCents(cents: number, factor: number | string): number {
  if (!Number.isFinite(cents)) return 0;
  const rat = parseExactRational(factor);
  if (!rat) return 0;
  const res = Number(roundDivBigInt(BigInt(Math.round(cents)) * rat.num, rat.den));
  return res === 0 ? 0 : res;
}

/** Divides an integer-cents value by a divisor using exact integer rounding. Returns null on division by zero. */
export function divCents(cents: number, divisor: number | string): number | null {
  if (!Number.isFinite(cents)) return null;
  const rat = parseExactRational(divisor);
  if (!rat || rat.num === 0n) return null;
  const res = Number(roundDivBigInt(BigInt(Math.round(cents)) * rat.den, rat.num));
  return res === 0 ? 0 : res;
}

/** Adds two monetary amounts using integer-cents arithmetic. */
export function addMoney(a: number, b: number, scale = MONEY_SCALE): number {
  return fromCents(addCents(toCents(a, scale), toCents(b, scale)), scale);
}

/** Subtracts two monetary amounts using integer-cents arithmetic. */
export function subMoney(a: number, b: number, scale = MONEY_SCALE): number {
  return fromCents(subCents(toCents(a, scale), toCents(b, scale)), scale);
}

/** Multiplies a monetary amount by a factor using integer-cents arithmetic. */
export function mulMoney(amount: number, factor: number, scale = MONEY_SCALE): number {
  return fromCents(mulCents(toCents(amount, scale), factor), scale);
}

/** Divides a monetary amount by a divisor using integer-cents arithmetic. Returns null on zero divisor. */
export function divMoney(amount: number, divisor: number, scale = MONEY_SCALE): number | null {
  const res = divCents(toCents(amount, scale), divisor);
  return res === null ? null : fromCents(res, scale);
}

/** Sums an array of monetary amounts using integer-cents arithmetic to eliminate drift. */
export function sumMoney(values: ReadonlyArray<number>, scale = MONEY_SCALE): number {
  let total = 0;
  for (const v of values) {
    total = addCents(total, toCents(v, scale));
  }
  return fromCents(total, scale);
}

/** Rounds a monetary amount safely via integer scaling (default 2 decimals). */
export function roundMoney(value: number, decimals = 2, scale = MONEY_SCALE): number {
  return fromCents(toCents(value, scale), scale, decimals);
}

/** Computes a percentage of an integer-cents value (e.g. applyPercentCents(100000, 15) === 15000). */
export function applyPercentCents(cents: number, percent: number | string): number {
  if (!Number.isFinite(cents)) return 0;
  const rat = parseExactRational(percent);
  if (!rat) return 0;
  const res = Number(roundDivBigInt(BigInt(Math.round(cents)) * rat.num, rat.den * 100n));
  return res === 0 ? 0 : res;
}

export type CompoundDiscountInput =
  | number
  | { type: 'percent' | 'fixed'; value: number };

export interface AppliedDiscountStep {
  discountCents: number;
  discountAmount: number;
  remainingCents: number;
  remainingAmount: number;
}

export interface CompoundDiscountResult {
  originalCents: number;
  originalAmount: number;
  discountsApplied: AppliedDiscountStep[];
  totalDiscountCents: number;
  totalDiscount: number;
  finalCents: number;
  finalAmount: number;
  finalFormatted: string;
}

/**
 * Applies sequential/compound discounts (percentage or fixed) strictly on integer cents.
 * Guarantees totalDiscountCents + finalCents === originalCents.
 */
export function applyCompoundDiscounts(
  amount: number,
  discounts: ReadonlyArray<CompoundDiscountInput>,
  scale = MONEY_SCALE
): CompoundDiscountResult {
  const originalCents = Math.max(0, toCents(amount, scale));
  let remainingCents = originalCents;
  let totalDiscountCents = 0;
  const discountsApplied: AppliedDiscountStep[] = [];

  for (const entry of discounts) {
    const isObj = typeof entry === 'object' && entry !== null;
    const type: 'percent' | 'fixed' = isObj ? entry.type : 'percent';
    const rawValue = isObj ? entry.value : entry;
    const rawDiscountCents =
      type === 'fixed'
        ? Math.max(0, toCents(rawValue, scale))
        : Math.max(0, applyPercentCents(remainingCents, rawValue));
    const appliedCents = Math.min(remainingCents, rawDiscountCents);
    remainingCents = subCents(remainingCents, appliedCents);
    totalDiscountCents = addCents(totalDiscountCents, appliedCents);
    discountsApplied.push({
      discountCents: appliedCents,
      discountAmount: fromCents(appliedCents, scale),
      remainingCents,
      remainingAmount: fromCents(remainingCents, scale),
    });
  }

  return {
    originalCents,
    originalAmount: fromCents(originalCents, scale),
    discountsApplied,
    totalDiscountCents,
    totalDiscount: fromCents(totalDiscountCents, scale),
    finalCents: remainingCents,
    finalAmount: fromCents(remainingCents, scale),
    finalFormatted: formatCents(remainingCents, 2, scale),
  };
}

/**
 * Safe, zero-eval recursive-descent arithmetic evaluator supporting +, -, *, /, unary signs, and parentheses.
 * Uses scaled BigInt integer arithmetic internally (×1,000,000) to avoid floating-point drift (e.g. 0.1 + 0.2 === 0.3).
 * Returns null for invalid expressions, division by zero, or non-finite results.
 */
export function evaluateSafeArithmetic(raw: string): number | null {
  const input = String(raw || '').replace(/\s+/g, '');
  if (!input || !/^[0-9+\-*/().]+$/.test(input)) return null;

  const SCALE_DIGITS = 6;
  const SCALE = 10n ** BigInt(SCALE_DIGITS);
  let pos = 0;

  const parseExpression = (): bigint | null => {
    let left = parseTerm();
    if (left === null) return null;
    while (pos < input.length && (input[pos] === '+' || input[pos] === '-')) {
      const op = input[pos++];
      const right = parseTerm();
      if (right === null) return null;
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (): bigint | null => {
    let left = parseFactor();
    if (left === null) return null;
    while (pos < input.length && (input[pos] === '*' || input[pos] === '/')) {
      const op = input[pos++];
      const right = parseFactor();
      if (right === null) return null;
      if (op === '/') {
        if (right === 0n) return null;
        left = roundDivBigInt(left * SCALE, right);
      } else {
        left = roundDivBigInt(left * right, SCALE);
      }
    }
    return left;
  };

  const parseFactor = (): bigint | null => {
    if (pos >= input.length) return null;
    if (input[pos] === '+') {
      pos += 1;
      return parseFactor();
    }
    if (input[pos] === '-') {
      pos += 1;
      const val = parseFactor();
      return val === null ? null : -val;
    }
    if (input[pos] === '(') {
      pos += 1;
      const val = parseExpression();
      if (val === null || input[pos] !== ')') return null;
      pos += 1;
      return val;
    }
    const start = pos;
    let dots = 0;
    while (pos < input.length && ((input[pos] >= '0' && input[pos] <= '9') || input[pos] === '.')) {
      if (input[pos] === '.') dots += 1;
      if (dots > 1) return null;
      pos += 1;
    }
    if (pos === start) return null;
    const token = input.slice(start, pos);
    const [intPartRaw = '0', fracPartRaw = ''] = token.split('.');
    const intPart = intPartRaw || '0';
    const fracPadded = fracPartRaw.padEnd(SCALE_DIGITS + 1, '0');
    const keptFrac = fracPadded.slice(0, SCALE_DIGITS);
    const nextDigit = Number(fracPadded[SCALE_DIGITS] || '0');
    let scaled = BigInt(`${intPart}${keptFrac}` || '0');
    if (nextDigit >= 5) scaled += 1n;
    return scaled;
  };

  const result = parseExpression();
  if (result === null || pos !== input.length) return null;
  const num = Number(result) / Number(SCALE);
  if (!Number.isFinite(num)) return null;
  return num === 0 ? 0 : num;
}

/**
 * Generates a collision-free sequential invoice number per branch prefix based on existing invoices.
 */
export function getNextSequentialInvoiceNumber(
  branchPrefix: string,
  existingInvoiceNumbers: string[],
  isOfflineDual = false
): string {
  const mode = isOfflineDual ? 'OFF' : 'INV';
  const cleanPrefix = (branchPrefix || 'BR').replace(/[^A-Za-z0-9]/g, '').toUpperCase() || 'BR';
  const escaped = cleanPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`^${mode}-${escaped}-(\\d+)$`);
  let maxSeq = 1000;
  for (const num of existingInvoiceNumbers) {
    const match = pattern.exec(String(num || ''));
    if (match) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > maxSeq) {
        maxSeq = parsed;
      }
    }
  }
  return `${mode}-${cleanPrefix}-${maxSeq + 1}`;
}

import type { InvoiceNumberingType, StoreSettings, TenantSettings } from '../types/pos';
import {
  computeLastUsedNumericForType,
  computeNextCandidateNumber,
  getInvoiceNumberingRuleFromSettings,
  resolveInvoiceTypeForNumbering,
} from './invoiceNumbering';

export function buildConfiguredOrSequentialInvoiceNumber(params: {
  tenantSettings?: Partial<TenantSettings> | null;
  storeSettings?: Partial<StoreSettings> | null;
  type?: 'sale' | 'return' | 'purchase' | 'purchase_return';
  invoiceCategory?: string;
  numberingType?: InvoiceNumberingType;
  branchPrefix: string;
  existingBranchNums: string[];
  existingAllNums?: string[];
  isOfflineDual?: boolean;
}): { invoiceNumber: string; isConfiguredRule: boolean } {
  const numType =
    params.numberingType ||
    resolveInvoiceTypeForNumbering({
      type: params.type,
      invoiceCategory: params.invoiceCategory,
    });
  const { rule, isExplicitlyConfigured } = getInvoiceNumberingRuleFromSettings(
    numType,
    params.tenantSettings,
    params.storeSettings
  );

  if (isExplicitlyConfigured && !params.isOfflineDual) {
    const allNums = params.existingAllNums || params.existingBranchNums;
    const lastUsed = computeLastUsedNumericForType({
      type: numType,
      rule,
      invoices: allNums.map((n) => ({
        invoiceNumber: n,
        type: params.type || 'sale',
        invoiceCategory: params.invoiceCategory,
      })),
      purchases: allNums.map((n) => ({
        referenceNo: n,
        type: params.type || 'purchase',
      })),
    });
    const next = computeNextCandidateNumber({
      rule,
      lastNumber: lastUsed,
      existingNumbers: allNums,
    });
    return { invoiceNumber: next.formatted, isConfiguredRule: true };
  }

  if (numType === 'purchase' || numType === 'purchase_return') {
    const prefix = numType === 'purchase' ? 'PUR-' : 'PR-';
    let maxSeq = 10000;
    for (const num of params.existingAllNums || params.existingBranchNums) {
      if (num.startsWith(prefix)) {
        const tail = Number.parseInt(num.slice(prefix.length).replace(/\D/g, ''), 10);
        if (Number.isFinite(tail) && tail > maxSeq) maxSeq = tail;
      }
    }
    return { invoiceNumber: `${prefix}${maxSeq + 1}`, isConfiguredRule: false };
  }

  return {
    invoiceNumber: getNextSequentialInvoiceNumber(
      params.branchPrefix,
      params.existingBranchNums,
      Boolean(params.isOfflineDual)
    ),
    isConfiguredRule: false,
  };
}

/**
 * Computes percentage change between current and previous metric value safely.
 * Returns null when previous is 0 and current is 0.
 */
export function computeTrendPercent(current: number, previous: number): number | null {
  if (Math.abs(previous) < 0.0001) {
    if (Math.abs(current) < 0.0001) return null;
    return current > 0 ? 100 : -100;
  }
  return Number((((current - previous) / Math.abs(previous)) * 100).toFixed(1));
}
